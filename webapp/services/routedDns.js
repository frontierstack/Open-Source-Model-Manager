'use strict';
// DNS lookups that leave the way web traffic does: Tor first, then Proton VPN,
// this server's own resolver as the last resort (services/webRoute.js holds
// the switches and the no-fallback list).
//
// A lookup over a private route is DNS-over-HTTPS (RFC 8484, wire format) to a
// public resolver, on a TLS connection opened through that route's SOCKS
// tunnel, so neither the local resolver nor the network of this server sees
// the name. Names that are not on the public internet (container names,
// *.local, reverse lookups of private addresses) go to the system resolver,
// which is the only one that knows them.
//
//   exchange(query)        raw DNS message in, raw answer out (the sandbox forwarder)
//   resolve(name, type)    parsed answer for one record type (the dns_lookup tool)
//   lookup(host)           A + AAAA addresses (the sandbox proxy's address checks)

const net = require('net');
const tls = require('tls');
const dns = require('dns');
const dgram = require('dgram');
const https = require('https');
const crypto = require('crypto');
const wire = require('./dnsWire');
const webRoute = require('./webRoute');

const HEDGE_MS = parseInt(process.env.ROUTED_DNS_HEDGE_MS || '1200', 10);
const ROUTE_TIMEOUT_MS = parseInt(process.env.ROUTED_DNS_ROUTE_TIMEOUT_MS || '9000', 10);
const SYSTEM_TIMEOUT_MS = parseInt(process.env.ROUTED_DNS_SYSTEM_TIMEOUT_MS || '3000', 10);
const STRICT_WAIT_MS = parseInt(process.env.ROUTED_DNS_STRICT_WAIT_MS || '20000', 10);
const CACHE_MAX = parseInt(process.env.ROUTED_DNS_CACHE_MAX || '4000', 10);
const TTL_MIN_S = 10, TTL_MAX_S = 300, NEG_TTL_S = 30;
const RESOLVER_PENALTY_MS = 120000;
// A tunnel to a resolver takes a second or more to build through Tor and a
// fraction of that once it is open. While lookups are being made, one tunnel
// per private route is kept open with a small query now and then; after
// KEEP_WARM_FOR_MS without a real lookup the keeping stops.
const IDLE_TUNNEL_MS = 150000;
const KEEP_WARM_EVERY_MS = 50000;
const KEEP_WARM_FOR_MS = parseInt(process.env.ROUTED_DNS_KEEP_WARM_MS || String(15 * 60 * 1000), 10);

// Public DoH resolvers, addressed by IP so reaching them needs no lookup of
// its own. ROUTED_DNS_RESOLVERS="ip|tls-name|path,…" replaces the list.
const DEFAULT_RESOLVERS = [
    { label: 'Cloudflare', host: '1.1.1.1', servername: 'cloudflare-dns.com', path: '/dns-query' },
    { label: 'Google', host: '8.8.8.8', servername: 'dns.google', path: '/dns-query' },
    { label: 'Quad9', host: '9.9.9.9', servername: 'dns.quad9.net', path: '/dns-query' },
    { label: 'Cloudflare', host: '1.0.0.1', servername: 'cloudflare-dns.com', path: '/dns-query' },
    { label: 'Google', host: '8.8.4.4', servername: 'dns.google', path: '/dns-query' },
];
const RESOLVERS = (() => {
    const raw = String(process.env.ROUTED_DNS_RESOLVERS || '').trim();
    if (!raw) return DEFAULT_RESOLVERS;
    const list = raw.split(',').map(s => s.trim()).filter(Boolean).map(s => {
        const [host, servername, path] = s.split('|');
        return net.isIP(host) && servername ? { label: servername, host, servername, path: path || '/dns-query' } : null;
    }).filter(Boolean);
    return list.length ? list : DEFAULT_RESOLVERS;
})();

const stats = { tor: 0, proton: 0, direct: 0, cached: 0, failed: 0, refused: 0 };
const recent = [];                       // { at, name, type, route, resolver, ms, rcode }
const RECENT_MAX = 80;
const cache = new Map();                 // key -> { response, expires, route, resolver }
const inflight = new Map();              // key -> Promise
const resolverHealth = new Map();        // "route|ip" -> { ms, badUntil }
let lastFailLogAt = 0;

function log(msg) { console.log(`[dns] ${msg}`); }

// ---------------------------------------------------------------------------
// Which routes may carry a lookup of this name
// ---------------------------------------------------------------------------

/** The IP a reverse-lookup name stands for, or ''. */
function ipOfPtrName(name) {
    const n = String(name || '').toLowerCase().replace(/\.$/, '');
    let m = /^((?:\d{1,3}\.){4})in-addr\.arpa$/.exec(n);
    if (m) return m[1].replace(/\.$/, '').split('.').reverse().join('.');
    m = /^((?:[0-9a-f]\.){32})ip6\.arpa$/.exec(n);
    if (m) {
        const hex = m[1].replace(/\./g, '').split('').reverse().join('');
        return hex.match(/.{4}/g).join(':');
    }
    return '';
}

/** Is this a name of the public internet (as opposed to one only this network knows)? */
function isPublicName(name) {
    const ip = ipOfPtrName(name);
    if (ip) return !webRoute.isPrivateIp(ip);
    if (/\.arpa$/i.test(name)) return true;
    // Service labels (_dmarc, _sip._tcp) sit in front of an ordinary domain.
    return webRoute.isPublicHost(String(name || '').replace(/^(?:[_*][^.]*\.)+/, ''));
}

/**
 * The routes for a lookup of `name`, in order: [] = it may not be looked up at
 * all (a no-fallback site while Tor and Proton VPN are both off).
 */
function routesFor(name) {
    if (!isPublicName(name)) return ['direct'];
    const subject = ipOfPtrName(name) || String(name).replace(/^(?:[_*][^.]*\.)+/, '');
    const noFb = webRoute.isNoFallbackHost(subject);
    const priv = webRoute.privateRoutes();
    if (!priv.length) return noFb ? [] : ['direct'];
    return (webRoute.directFallback && !noFb) ? [...priv, 'direct'] : priv;
}

// ---------------------------------------------------------------------------
// DNS-over-HTTPS through one route
// ---------------------------------------------------------------------------

class DohAgent extends https.Agent {
    constructor(route, resolver) {
        super({ keepAlive: true, maxSockets: 6, maxFreeSockets: 2, keepAliveMsecs: 15000 });
        this.route = route;
        this.resolver = resolver;
    }
    createConnection(options, cb) {
        // Through Tor the resolver is named, not numbered: the exit looks the
        // name up, and Tor does not warn about a client that hands it bare IPs.
        const target = this.route === 'tor' ? this.resolver.servername : this.resolver.host;
        webRoute.connectVia(this.route, target, 443, { timeoutMs: ROUTE_TIMEOUT_MS }).then((socket) => {
            const t = tls.connect({ socket, servername: this.resolver.servername, ALPNProtocols: ['http/1.1'] });
            let done = false;
            t.once('secureConnect', () => { done = true; cb(null, t); });
            t.once('error', (e) => { if (!done) { done = true; cb(e); } });
            // An idle tunnel is closed after a while; the next lookup opens a new one.
            t.setTimeout(IDLE_TUNNEL_MS, () => t.destroy());
        }, cb);
    }
}
const agents = new Map();
function agentFor(route, resolver) {
    const k = `${route}|${resolver.host}`;
    let a = agents.get(k);
    if (!a) { a = new DohAgent(route, resolver); agents.set(k, a); }
    return a;
}

function dohPostOnce(route, resolver, query, timeoutMs) {
    return new Promise((resolve, reject) => {
        const body = Buffer.from(query);
        body.writeUInt16BE(0, 0);                                    // RFC 8484: id 0
        let settled = false;
        const finish = (err, val) => { if (settled) return; settled = true; clearTimeout(timer); err ? reject(err) : resolve(val); };
        const req = https.request({
            agent: agentFor(route, resolver),
            host: resolver.host, port: 443, method: 'POST', path: resolver.path,
            headers: {
                Host: resolver.servername,
                'Content-Type': 'application/dns-message',
                Accept: 'application/dns-message',
                'Content-Length': body.length,
            },
        }, (res) => {
            const chunks = [];
            let size = 0;
            res.on('data', (c) => { size += c.length; if (size <= 70000) chunks.push(c); });
            res.on('end', () => {
                if (res.statusCode !== 200) return finish(new Error(`${resolver.label} answered HTTP ${res.statusCode}`));
                const out = Buffer.concat(chunks);
                if (out.length < 12 || !(out[2] & 0x80)) return finish(new Error(`${resolver.label} did not send a DNS answer`));
                finish(null, out);
            });
            res.on('error', finish);
        });
        const timer = setTimeout(() => { const e = new Error(`${resolver.label} did not answer in ${Math.round(timeoutMs / 1000)} s`); e.code = 'ETIMEDOUT'; req.destroy(e); finish(e); }, timeoutMs);
        req.on('error', (e) => { e.reusedSocket = req.reusedSocket; finish(e); });
        req.end(body);
    });
}

// A kept-open tunnel can have been closed at the far end: one fresh attempt.
async function dohPost(route, resolver, query, timeoutMs) {
    try { return await dohPostOnce(route, resolver, query, timeoutMs); }
    catch (e) {
        if (e && e.reusedSocket && e.code !== 'ETIMEDOUT') return dohPostOnce(route, resolver, query, timeoutMs);
        throw e;
    }
}

function orderedResolvers(route) {
    const now = Date.now();
    // By name (Tor) the second address of a resolver is the same resolver.
    const list = route === 'tor' ? RESOLVERS.filter((r, i) => RESOLVERS.findIndex(x => x.servername === r.servername) === i) : RESOLVERS;
    return list.map((r, i) => {
        const h = resolverHealth.get(`${route}|${r.host}`);
        const bad = h && h.badUntil > now;
        return { r, score: (bad ? 1e9 : 0) + (h && h.ms ? h.ms : 600) + i };
    }).sort((a, b) => a.score - b.score).map(x => x.r);
}

/**
 * One lookup over one private route: the resolvers are asked one after the
 * other, the next starting when the one before has not answered within
 * HEDGE_MS; the first usable answer wins. A SERVFAIL counts only when no
 * resolver gives anything better.
 */
function viaPrivateRoute(route, query) {
    return new Promise((resolve, reject) => {
        const list = orderedResolvers(route).slice(0, 4);
        const started = Date.now();
        let next = 0, running = 0, done = false, servfail = null, lastErr = null;
        let hedge = null;
        const overall = setTimeout(() => end(lastErr || new Error(`no DNS answer through ${webRoute.ROUTE_LABEL[route]} in ${Math.round(ROUTE_TIMEOUT_MS / 1000)} s`)), ROUTE_TIMEOUT_MS + 500);
        function end(err, val) {
            if (done) return;
            done = true;
            clearTimeout(overall); clearTimeout(hedge);
            if (!err) return resolve(val);
            if (servfail) return resolve(servfail);
            reject(err);
        }
        function launch() {
            if (done || next >= list.length) return;
            const resolver = list[next++];
            const key = `${route}|${resolver.host}`;
            const t0 = Date.now();
            running++;
            clearTimeout(hedge);
            hedge = setTimeout(launch, HEDGE_MS);
            dohPost(route, resolver, query, Math.max(1500, ROUTE_TIMEOUT_MS - (Date.now() - started))).then((response) => {
                running--;
                const prev = resolverHealth.get(key);
                const ms = Date.now() - t0;
                resolverHealth.set(key, { ms: prev && prev.ms ? Math.round(prev.ms * 0.6 + ms * 0.4) : ms, badUntil: 0 });
                const rcode = response[3] & 0x0f;
                if (rcode === 2 || rcode === 5) {                     // SERVFAIL / REFUSED: another resolver may do better
                    servfail = servfail || { response, resolver };
                    if (next < list.length) return launch();
                    if (!running) end(null, servfail);
                    return;
                }
                end(null, { response, resolver });
            }, (e) => {
                running--;
                lastErr = e;
                const prev = resolverHealth.get(key) || {};
                resolverHealth.set(key, { ms: prev.ms || 0, badUntil: Date.now() + RESOLVER_PENALTY_MS });
                if (next < list.length) return launch();
                if (!running) end(e);
            });
        }
        launch();
    });
}

// ---------------------------------------------------------------------------
// The system resolver (plain DNS to the servers this host is configured with)
// ---------------------------------------------------------------------------

function systemServers() {
    try {
        return dns.getServers().map((s) => {
            const m = /^\[(.+)\]:(\d+)$/.exec(s) || /^([^:]+):(\d+)$/.exec(s);
            return m ? { address: m[1], port: Number(m[2]) } : { address: s, port: 53 };
        }).slice(0, 3);
    } catch (_) { return []; }
}

function udpQuery(server, query, timeoutMs) {
    return new Promise((resolve, reject) => {
        const sock = dgram.createSocket(net.isIPv6(server.address) ? 'udp6' : 'udp4');
        const timer = setTimeout(() => { try { sock.close(); } catch (_) {} reject(new Error(`resolver ${server.address} did not answer`)); }, timeoutMs);
        sock.once('error', (e) => { clearTimeout(timer); try { sock.close(); } catch (_) {} reject(e); });
        sock.on('message', (msg) => {
            if (msg.length < 12 || msg.readUInt16BE(0) !== query.readUInt16BE(0)) return;
            clearTimeout(timer);
            try { sock.close(); } catch (_) {}
            resolve(msg);
        });
        sock.send(query, server.port, server.address, (e) => { if (e) { clearTimeout(timer); try { sock.close(); } catch (_) {} reject(e); } });
    });
}

function tcpQuery(server, query, timeoutMs) {
    return new Promise((resolve, reject) => {
        const sock = net.connect({ host: server.address, port: server.port });
        let buf = Buffer.alloc(0);
        const timer = setTimeout(() => { sock.destroy(); reject(new Error(`resolver ${server.address} did not answer over TCP`)); }, timeoutMs);
        sock.once('error', (e) => { clearTimeout(timer); reject(e); });
        sock.on('connect', () => { const len = Buffer.alloc(2); len.writeUInt16BE(query.length); sock.write(Buffer.concat([len, query])); });
        sock.on('data', (c) => {
            buf = Buffer.concat([buf, c]);
            if (buf.length >= 2 && buf.length >= 2 + buf.readUInt16BE(0)) {
                clearTimeout(timer);
                sock.destroy();
                resolve(buf.slice(2, 2 + buf.readUInt16BE(0)));
            }
        });
    });
}

async function viaSystem(query) {
    const servers = systemServers();
    if (!servers.length) throw new Error('this host has no DNS resolver configured');
    let lastErr = null;
    for (const server of servers) {
        try {
            let response = await udpQuery(server, query, SYSTEM_TIMEOUT_MS);
            if (response[2] & 0x02) response = await tcpQuery(server, query, SYSTEM_TIMEOUT_MS + 1000).catch(() => response);
            return { response, resolver: { label: 'this server\'s resolver', host: server.address } };
        } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('no DNS answer from this host\'s resolver');
}

// ---------------------------------------------------------------------------
// exchange: one question, the routing order, a small cache
// ---------------------------------------------------------------------------

function cacheTtlMs(response) {
    try {
        const m = wire.decodeMessage(response);
        if (m.rcode === 2 || m.rcode === 5) return 0;
        if (m.answers.length) {
            const ttl = Math.min(...m.answers.map(a => a.ttl));
            return Math.max(TTL_MIN_S, Math.min(TTL_MAX_S, ttl)) * 1000;
        }
        const soa = m.authority.find(a => a.type === 'SOA');
        return Math.max(5, Math.min(NEG_TTL_S, soa && soa.minimum ? soa.minimum : NEG_TTL_S)) * 1000;
    } catch (_) { return 0; }
}

function note(entry) {
    recent.push(entry);
    if (recent.length > RECENT_MAX) recent.splice(0, recent.length - RECENT_MAX);
}

function noRouteError(name, why) {
    const e = new Error(why);
    e.code = 'ENOROUTE';
    e.dnsName = name;
    return e;
}

async function exchangeUncached(query, q, opts) {
    const routes = opts.routes || routesFor(q.name);
    const subject = q.name.replace(/\.$/, '');
    if (!routes.length) {
        stats.refused++;
        throw noRouteError(subject, `${subject} is on the no-fallback list and Tor and Proton VPN are turned off: it is never looked up from this server's own IP`);
    }
    const started = Date.now();
    let lastErr = null;
    for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        const later = routes.slice(i + 1);
        try {
            let got;
            if (route === 'direct') got = await viaSystem(query);
            else {
                warm();
                if (!webRoute.routeReady(route)) {
                    // A route that is still starting is skipped while another one
                    // can answer; with private routes only, it is waited for.
                    if (later.length) continue;
                    if (!(await webRoute.waitForRoute(route, STRICT_WAIT_MS))) { lastErr = new Error(`${webRoute.ROUTE_LABEL[route]} is not connected`); continue; }
                }
                got = await viaPrivateRoute(route, query);
            }
            stats[route]++;
            const response = Buffer.from(got.response);
            query.copy(response, 0, 0, 2);                           // the caller's id
            note({ at: started, name: subject, type: q.type, route, resolver: got.resolver.label, ms: Date.now() - started, rcode: wire.RCODES[response[3] & 0x0f] || String(response[3] & 0x0f) });
            return { response, route, resolver: got.resolver.label, cached: false, ms: Date.now() - started };
        } catch (e) {
            lastErr = e;
            if (Date.now() - lastFailLogAt > 15000) {
                lastFailLogAt = Date.now();
                log(`${subject} (${q.type}): no answer through ${webRoute.ROUTE_LABEL[route] || route} (${String(e.message).slice(0, 100)})${later.length ? ` — trying ${webRoute.ROUTE_LABEL[later[0]] || later[0]}` : ''}`);
            }
        }
    }
    stats.failed++;
    const strict = !routes.includes('direct');
    const err = strict
        ? noRouteError(subject, `${subject} could not be looked up through ${routes.map(r => webRoute.ROUTE_LABEL[r]).join(' or ')} (${String(lastErr && lastErr.message || 'not connected').slice(0, 120)}); it is not looked up from this server's own IP`)
        : (lastErr || new Error(`no DNS answer for ${subject}`));
    throw err;
}

/**
 * Send one DNS query (wire format) the way the routing says and return the
 * raw answer: { response, route, resolver, cached, ms }. `routes` overrides
 * the order (tests, callers with their own rule).
 */
function exchange(query, opts = {}) {
    const q = wire.questionOf(query);
    if (!q) return Promise.reject(new Error('not a DNS query'));
    // Everything but the id identifies the question (flags and EDNS included).
    const key = (opts.routes ? opts.routes.join('>') + '|' : '') + crypto.createHash('sha1').update(query.slice(2)).digest('base64');
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now() && !opts.fresh) {
        stats.cached++;
        const response = Buffer.from(hit.response);
        query.copy(response, 0, 0, 2);
        return Promise.resolve({ response, route: hit.route, resolver: hit.resolver, cached: true, ms: 0 });
    }
    const running = inflight.get(key);
    if (running) {
        return running.then((r) => {
            const response = Buffer.from(r.response);
            query.copy(response, 0, 0, 2);
            return { ...r, response };
        });
    }
    const p = exchangeUncached(query, q, opts).then((r) => {
        const ttl = cacheTtlMs(r.response);
        if (ttl > 0) {
            if (cache.size >= CACHE_MAX) { const now = Date.now(); for (const [k, v] of cache) { if (v.expires <= now || cache.size >= CACHE_MAX) cache.delete(k); if (cache.size < CACHE_MAX * 0.9) break; } }
            cache.set(key, { response: r.response, expires: Date.now() + ttl, route: r.route, resolver: r.resolver });
        }
        return r;
    });
    inflight.set(key, p);
    const clear = () => { if (inflight.get(key) === p) inflight.delete(key); };
    p.then(clear, clear);
    return p;
}

/** One record type for one name → the parsed answer plus how it was looked up. */
async function resolve(name, type = 'A', opts = {}) {
    const query = wire.encodeQuery(name, type, { id: crypto.randomInt(1, 65535) });
    const r = await exchange(query, opts);
    const m = wire.decodeMessage(r.response);
    return {
        name, type: wire.typeName(wire.typeCode(type)),
        rcode: m.rcode, rcodeName: m.rcodeName, authenticated: m.authenticated,
        answers: m.answers, authority: m.authority,
        route: r.route, resolver: r.resolver, cached: r.cached, ms: r.ms,
    };
}

/**
 * The addresses of a host: [{ address, family }] (A and AAAA together), with
 * the route the lookup took. A literal IP is returned as it is.
 */
async function lookup(host, opts = {}) {
    const h = String(host || '').toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
    if (net.isIP(h)) return { addresses: [{ address: h, family: net.isIP(h) }], route: null, rcodeName: 'NOERROR' };
    const [a, aaaa] = await Promise.allSettled([resolve(h, 'A', opts), resolve(h, 'AAAA', opts)]);
    if (a.status === 'rejected' && aaaa.status === 'rejected') throw a.reason;
    const addresses = [];
    for (const r of [a, aaaa]) {
        if (r.status !== 'fulfilled') continue;
        for (const ans of r.value.answers) {
            if (ans.type === 'A') addresses.push({ address: ans.data, family: 4 });
            else if (ans.type === 'AAAA') addresses.push({ address: ans.data, family: 6 });
        }
    }
    const first = a.status === 'fulfilled' ? a.value : aaaa.value;
    return { addresses, route: first.route, resolver: first.resolver, rcodeName: first.rcodeName };
}

// ---------------------------------------------------------------------------
// Keeping a tunnel open while lookups are in use
// ---------------------------------------------------------------------------

let lastUseAt = 0;
let warmTimer = null;
let warming = false;

async function warmOnce() {
    if (warming) return;
    warming = true;
    try {
        const query = wire.encodeQuery('.', 'NS', { id: 1 });
        await Promise.all(webRoute.privateRoutes().filter(r => webRoute.routeReady(r)).map(async (route) => {
            const resolver = orderedResolvers(route)[0];
            const key = `${route}|${resolver.host}`;
            const t0 = Date.now();
            try {
                await dohPost(route, resolver, query, ROUTE_TIMEOUT_MS);
                const prev = resolverHealth.get(key);
                const ms = Date.now() - t0;
                // A first connection is not the resolver's usual speed: only an existing figure is updated.
                if (prev && prev.ms) resolverHealth.set(key, { ms: Math.round(prev.ms * 0.7 + ms * 0.3), badUntil: 0 });
            } catch (_) {
                const prev = resolverHealth.get(key) || {};
                resolverHealth.set(key, { ms: prev.ms || 0, badUntil: Date.now() + RESOLVER_PENALTY_MS });
            }
        }));
    } finally { warming = false; }
}

/**
 * Lookups are about to be made (a tool container is starting, a lookup just
 * ran): open a tunnel to a resolver now and keep it open for a while.
 */
function warm() {
    lastUseAt = Date.now();
    if (!warmTimer) {
        warmTimer = setInterval(() => {
            if (Date.now() - lastUseAt > KEEP_WARM_FOR_MS) { clearInterval(warmTimer); warmTimer = null; return; }
            warmOnce().catch(() => {});
        }, KEEP_WARM_EVERY_MS);
        if (warmTimer.unref) warmTimer.unref();
        warmOnce().catch(() => {});
    }
}

function status() {
    return {
        resolvers: RESOLVERS.map(r => `${r.label} (${r.host})`),
        stats: { ...stats },
        cached: cache.size,
        recent: recent.slice(-30).reverse(),
    };
}

function clearCache() { cache.clear(); }

module.exports = { exchange, resolve, lookup, warm, routesFor, isPublicName, ipOfPtrName, status, clearCache, RESOLVERS, _internals: { viaPrivateRoute, viaSystem, cacheTtlMs } };
