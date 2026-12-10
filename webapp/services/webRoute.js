'use strict';
// Web traffic routing: Tor first, your own IP as the fallback.
//
// One place decides how an outbound web connection leaves this server:
//   'tor'     through the bundled Tor client (SOCKS5, DNS resolved at the exit)
//   'direct'  straight out of this host (the operator's own IP)
//
// Modes (admin setting `webRoute.mode`, env WEB_ROUTE_MODE):
//   hybrid  Tor first; a site that refuses Tor (bot status, challenge page, Tor
//           connect failure) is remembered and served directly for a while.
//   tor     Tor only, no fallback.
//   direct  Tor off; everything leaves directly (the old behaviour).
//
// Every web layer goes through here: in-process axios (request interceptor +
// these agents), the sandbox/browser-agent egress proxy (connect()), and the
// Python engine, Playwright and curl via the local HTTP proxy on
// 127.0.0.1:WEB_ROUTE_PORT. Internal hosts (containers, RFC1918, localhost) and
// infrastructure hosts (model downloads, package registries, chat delivery
// APIs) are never sent through Tor.

const fs = require('fs');
const path = require('path');
const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');

const SOCKS_PORT = parseInt(process.env.TOR_SOCKS_PORT || '9150', 10);
const PROXY_PORT = parseInt(process.env.WEB_ROUTE_PORT || '3190', 10);
const PROXY_URL = `http://127.0.0.1:${PROXY_PORT}`;
const BLOCK_TTL_MS = parseInt(process.env.WEB_ROUTE_BLOCK_TTL_MS || String(6 * 3600 * 1000), 10);
const FAIL_TTL_MS = parseInt(process.env.WEB_ROUTE_FAIL_TTL_MS || String(30 * 60 * 1000), 10);
const TOR_CONNECT_TIMEOUT_MS = parseInt(process.env.TOR_CONNECT_TIMEOUT_MS || '20000', 10);
const EXIT_NODES = process.env.TOR_EXIT_NODES === undefined ? '{us}' : process.env.TOR_EXIT_NODES;
const BLOCK_STATUSES = new Set([401, 403, 406, 429, 503]);

// Never through Tor: model/package downloads and chat-delivery APIs. They are
// not web reads, they are rate-limited per IP, and Tor would only slow them.
const DIRECT_HOSTS = [
    'huggingface.co', 'hf.co', 'api.telegram.org', 'slack.com', 'docker.io', 'docker.com', 'ghcr.io',
    'pkg-containers.githubusercontent.com', 'pypi.org', 'pythonhosted.org', 'registry.npmjs.org',
    'npmjs.org', 'debian.org', 'ubuntu.com', 'nvidia.com', 'nvidia.github.io',
    ...String(process.env.WEB_ROUTE_DIRECT_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
];

let mode = normalizeMode(process.env.WEB_ROUTE_MODE || 'hybrid');
let dataDir = null;
let torProc = null;
let torReady = false;
let torProgress = 0;
let torLastLine = '';
let torStartedAt = 0;
let torRestarts = 0;
let torWanted = false;
let torReadyWaiters = [];
let exitIp = null;
let exitCheckedAt = 0;

const torRefused = new Map();     // site -> { until, reason, at, kind:'blocked'|'failed' }
const failCounts = new Map();     // site -> consecutive Tor connect failures
const liveTor = new Map();        // site -> Set<socket> (Tor tunnels, closed when the site is marked)
const recent = [];                // ring of { at, host, route, via, note }
const RECENT_MAX = 600;
const stats = { tor: 0, direct: 0, fallback: 0, torFailed: 0, blockedMarked: 0, noFallbackRefused: 0 };

function normalizeMode(m) {
    m = String(m || '').toLowerCase();
    return m === 'tor' || m === 'direct' ? m : 'hybrid';
}

function log(msg) { console.log(`[webRoute] ${msg}`); }

// ---------------------------------------------------------------------------
// Host classification
// ---------------------------------------------------------------------------

function siteOf(host) {
    return String(host || '').toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
}

function isPrivateIp(ip) {
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number);
        return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
    }
    if (net.isIPv6(ip)) {
        const v = ip.toLowerCase();
        return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')
            || v.startsWith('::ffff:') && isPrivateIp(v.slice(7));
    }
    return false;
}

/** True for a host that is on the public internet (eligible for Tor). */
function isPublicHost(host) {
    const h = siteOf(host).replace(/^\[|\]$/g, '');
    if (!h) return false;
    if (net.isIP(h)) return !isPrivateIp(h);
    if (!h.includes('.')) return false;                                  // container names, localhost
    // A public name ends in a real top-level label (letters, or IDN xn--).
    // Container names can contain dots ("strata-Qwen3.8-Flash-Next") and must
    // never be mistaken for internet hosts.
    const tld = h.slice(h.lastIndexOf('.') + 1);
    if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) return false;
    if (/\.(local|internal|lan|home|localdomain|localhost|onion)$/.test(h)) return false;
    return true;
}

function isDirectHost(host) {
    const h = siteOf(host);
    return DIRECT_HOSTS.some(d => h === d || h.endsWith('.' + d));
}

function refusedEntry(host) {
    const s = siteOf(host);
    const e = torRefused.get(s);
    if (!e) return null;
    if (e.until <= Date.now()) { torRefused.delete(s); return null; }
    return e;
}

// ---------------------------------------------------------------------------
// No-fallback list: sites (domains, IPs, IPv4 CIDRs) that must never be reached
// from this host's own IP. They go through Tor only; when Tor refuses or fails,
// or Tor is off, the connection fails instead of falling back.
// ---------------------------------------------------------------------------
let noFallback = { entries: [], domains: [], ips: new Set(), cidrs: [] };

function ipv4ToInt(ip) { return ip.split('.').reduce((a, b) => (a * 256) + Number(b), 0) >>> 0; }

/** One list entry → { kind, value } or null when it is not a domain/IP/CIDR. */
function parseNoFallbackEntry(raw) {
    let v = String(raw || '').trim().toLowerCase();
    if (!v || v.startsWith('#')) return null;
    v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, (m) => (/^\/\d{1,2}$/.test(m) ? m : ''));
    v = v.replace(/^\*\./, '').replace(/^\./, '').replace(/\.$/, '');
    const cidr = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(v);
    if (cidr && net.isIPv4(cidr[1]) && Number(cidr[2]) <= 32) return { kind: 'cidr', value: `${cidr[1]}/${cidr[2]}` };
    const bare = v.replace(/^\[|\]$/g, '').replace(/:\d+$/, (m) => (net.isIPv6(v.replace(/^\[|\]$/g, '')) ? m : ''));
    if (net.isIP(v.replace(/^\[|\]$/g, ''))) return { kind: 'ip', value: v.replace(/^\[|\]$/g, '') };
    if (net.isIP(bare)) return { kind: 'ip', value: bare };
    const host = v.replace(/:\d+$/, '');
    if (/^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(host)) return { kind: 'domain', value: host.replace(/^www\./, '') };
    return null;
}

/** Replace the list. Returns { entries, invalid }. */
function setNoFallback(list) {
    const entries = [], invalid = [];
    const domains = [], ips = new Set(), cidrs = [];
    for (const raw of (Array.isArray(list) ? list : String(list || '').split(/[\n,]+/))) {
        const t = String(raw || '').trim();
        if (!t || t.startsWith('#')) continue;
        const e = parseNoFallbackEntry(raw);
        if (!e) { invalid.push(String(raw).trim()); continue; }
        if (entries.includes(e.value)) continue;
        entries.push(e.value);
        if (e.kind === 'domain') domains.push(e.value);
        else if (e.kind === 'ip') ips.add(e.value);
        else { const [b, m] = e.value.split('/'); const bits = Number(m); const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0; cidrs.push({ base: (ipv4ToInt(b) & mask) >>> 0, mask }); }
    }
    noFallback = { entries, domains, ips, cidrs };
    // Sites on the list leave the fallback memo: they are Tor-only from now on.
    for (const site of [...torRefused.keys()]) if (isNoFallbackHost(site)) torRefused.delete(site);
    if (entries.length) log(`no-fallback list: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} (Tor only, never this host's own IP)`);
    return { entries, invalid };
}

function ipOnNoFallback(ip) {
    if (!ip) return false;
    const v = String(ip).toLowerCase().replace(/^::ffff:/, '');
    if (noFallback.ips.has(v)) return true;
    if (net.isIPv4(v) && noFallback.cidrs.length) {
        const n = ipv4ToInt(v);
        return noFallback.cidrs.some(c => ((n & c.mask) >>> 0) === c.base);
    }
    return false;
}

/** Is this host (domain or IP) on the no-fallback list? Subdomains match. */
function isNoFallbackHost(host) {
    const h = siteOf(host).replace(/^\[|\]$/g, '');
    if (!h) return false;
    if (net.isIP(h)) return ipOnNoFallback(h);
    return noFallback.domains.some(d => h === d || h.endsWith('.' + d));
}

function noFallbackError(host, why) {
    const e = new Error(`${siteOf(host)} is on the no-fallback list: ${why}; it is never reached from this server's own IP`);
    e.code = 'ENOFALLBACK';
    return e;
}

/** How a connection to `host` leaves right now: 'tor', 'direct' or 'refused'. */
function routeFor(host) {
    if (isNoFallbackHost(host) && isPublicHost(host)) return mode === 'direct' ? 'refused' : 'tor';
    if (mode === 'direct') return 'direct';
    if (!isPublicHost(host) || isDirectHost(host)) return 'direct';
    if (mode === 'tor') return 'tor';
    if (refusedEntry(host)) return 'direct';
    if (!torReady) return 'direct';                                      // hybrid: Tor still starting
    return 'tor';
}

/** Is this host part of the Tor routing at all (public, not infrastructure)? */
function routable(host) {
    return isPublicHost(host) && (!isDirectHost(host) || isNoFallbackHost(host));
}

function hostOfUrl(u) {
    try { return new URL(u).hostname; } catch { return ''; }
}

function record(host, route, via, note) {
    const e = { at: Date.now(), host: siteOf(host), route, via: via || '', note: note || '' };
    recent.push(e);
    if (recent.length > RECENT_MAX) recent.splice(0, recent.length - RECENT_MAX);
    if (route === 'tor') stats.tor++; else if (route === 'direct') stats.direct++;
}

/**
 * A site refused Tor (bot status, challenge page). In hybrid mode it is served
 * from this host's own IP for BLOCK_TTL_MS, and its open Tor tunnels are closed
 * so a browser does not keep reusing them. Returns true when the route changed.
 */
function noteBlocked(urlOrHost, reason) {
    if (mode !== 'hybrid') return false;
    const host = /^[a-z]+:\/\//i.test(String(urlOrHost)) ? hostOfUrl(urlOrHost) : String(urlOrHost || '');
    if (!routable(host)) return false;
    if (isNoFallbackHost(host)) {
        log(`${siteOf(host)} refused Tor (${String(reason || 'blocked').slice(0, 80)}) — on the no-fallback list, not retrying from this host's own IP`);
        return false;
    }
    const s = siteOf(host);
    const had = refusedEntry(s);
    torRefused.set(s, { until: Date.now() + BLOCK_TTL_MS, reason: String(reason || 'blocked').slice(0, 120), at: Date.now(), kind: 'blocked' });
    const live = liveTor.get(s);
    if (live) { for (const sock of live) { try { sock.destroy(); } catch (_) {} } liveTor.delete(s); }
    if (!had) {
        stats.blockedMarked++;
        log(`${s} refused Tor (${String(reason || 'blocked').slice(0, 80)}) → using this host's own IP for ${Math.round(BLOCK_TTL_MS / 60000)} min`);
    }
    return !had;
}

/**
 * noteBlocked for any process: in the server it is the same call; in another
 * process (a worker, a test script) the mark is sent to the server's proxy so
 * the routing that actually carries the traffic learns it.
 */
function noteBlockedAsync(urlOrHost, reason) {
    if (server) return Promise.resolve(noteBlocked(urlOrHost, reason));
    return new Promise((resolve) => {
        const q = new URLSearchParams({ url: String(urlOrHost || ''), reason: String(reason || 'blocked') });
        const req = http.get({ host: '127.0.0.1', port: PROXY_PORT, path: `/__route/blocked?${q}`, timeout: 3000 }, (res) => {
            let b = ''; res.on('data', d => { b += d; });
            res.on('end', () => { try { resolve(!!JSON.parse(b).changed); } catch { resolve(false); } });
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => { req.destroy(); resolve(false); });
    });
}

/** True when the last connection to this host this call went out through Tor. */
function lastRouteFor(host, sinceMs = 0) {
    const s = siteOf(host);
    for (let i = recent.length - 1; i >= 0; i--) {
        const e = recent[i];
        if (e.at < sinceMs) break;
        if (e.host === s) return e.route;
    }
    return null;
}

/** Sites connected to since `sinceMs` (optionally only through `via`, only one `route`). */
function hostsSince(sinceMs, { via = null, route = null } = {}) {
    const out = new Set();
    for (let i = recent.length - 1; i >= 0; i--) {
        const e = recent[i];
        if (e.at < sinceMs) break;
        if (via && e.via !== via) continue;
        if (route && e.route !== route) continue;
        out.add(e.host);
    }
    return [...out];
}

/**
 * Routes used for `hosts` since `sinceMs` → { route: 'tor'|'direct'|'mixed'|null,
 * fellBack, hosts:[{host, routes, fellBack, reason}] }. The web tool puts this on
 * its chip.
 */
function summarize(hosts, sinceMs) {
    const want = new Set((hosts || []).map(siteOf).filter(Boolean));
    const per = new Map();
    for (const e of recent) {
        if (e.at < sinceMs || !want.has(e.host)) continue;
        let p = per.get(e.host);
        if (!p) { p = { host: e.host, routes: [] }; per.set(e.host, p); }
        if (p.routes[p.routes.length - 1] !== e.route) p.routes.push(e.route);
    }
    const list = [...per.values()].map(p => {
        const fellBack = p.routes[0] === 'tor' && p.routes.includes('direct');
        const ref = refusedEntry(p.host);
        return { host: p.host, routes: p.routes, fellBack, reason: (fellBack || (ref && p.routes.includes('direct'))) && ref ? ref.reason : undefined,
                 final: p.routes[p.routes.length - 1] };
    });
    if (!list.length) return { route: null, mode, hosts: [] };
    const finals = new Set(list.map(h => h.final));
    const route = finals.size > 1 ? 'mixed' : [...finals][0];
    return { route, mode, fellBack: list.some(h => h.fellBack), hosts: list.slice(0, 8) };
}

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------

function socksConnect(host, port, timeoutMs = TOR_CONNECT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
        const sock = net.connect(SOCKS_PORT, '127.0.0.1');
        let stage = 0;
        let buf = Buffer.alloc(0);
        const timer = setTimeout(() => fail(new Error(`Tor connect to ${host}:${port} timed out`)), timeoutMs);
        function fail(err) { clearTimeout(timer); sock.destroy(); reject(err); }
        sock.once('error', fail);
        sock.on('connect', () => sock.write(Buffer.from([5, 1, 0])));
        sock.on('data', function onData(chunk) {
            buf = Buffer.concat([buf, chunk]);
            if (stage === 0) {
                if (buf.length < 2) return;
                if (buf[0] !== 5 || buf[1] !== 0) return fail(new Error('Tor SOCKS handshake refused'));
                buf = buf.slice(2);
                stage = 1;
                const isIp = net.isIP(host);
                let addr;
                if (isIp === 4) addr = Buffer.concat([Buffer.from([1]), Buffer.from(host.split('.').map(Number))]);
                else {
                    const name = Buffer.from(String(host));
                    addr = Buffer.concat([Buffer.from([3, name.length]), name]);
                }
                const p = Buffer.alloc(2); p.writeUInt16BE(port);
                sock.write(Buffer.concat([Buffer.from([5, 1, 0]), addr, p]));
                return;
            }
            if (stage === 1) {
                if (buf.length < 5) return;
                if (buf[1] !== 0) {
                    const why = ['', 'general failure', 'not allowed', 'network unreachable', 'host unreachable', 'connection refused', 'TTL expired', 'command not supported', 'address type not supported'][buf[1]] || `code ${buf[1]}`;
                    return fail(new Error(`Tor could not reach ${host}:${port} (${why})`));
                }
                const atyp = buf[3];
                const need = atyp === 1 ? 10 : atyp === 4 ? 22 : 7 + buf[4];
                if (buf.length < need) return;
                const rest = buf.slice(need);
                clearTimeout(timer);
                sock.removeListener('data', onData);
                sock.removeListener('error', fail);
                if (rest.length) sock.unshift(rest);
                resolve(sock);
            }
        });
    });
}

// Direct connections try IPv4 addresses first, one at a time with a short
// timeout: DNS often lists an IPv6 address first and this host has no working
// IPv6, so a plain net.connect could hang on it until the caller gave up.
const dns = require('dns');
function connectOne(address, port, timeoutMs) {
    return new Promise((resolve, reject) => {
        const sock = net.connect({ host: address, port });
        const timer = setTimeout(() => { sock.destroy(); reject(new Error(`connect to ${address}:${port} timed out`)); }, timeoutMs);
        sock.once('connect', () => { clearTimeout(timer); sock.removeListener('error', onErr); resolve(sock); });
        function onErr(e) { clearTimeout(timer); reject(e); }
        sock.once('error', onErr);
    });
}
async function directConnect(host, port) {
    let addrs;
    if (net.isIP(host)) addrs = [{ address: host, family: net.isIP(host) }];
    else addrs = await dns.promises.lookup(host, { all: true });
    addrs.sort((a, b) => a.family - b.family);
    // A name that resolves to a listed IP is that site: never reach it directly.
    const listed = addrs.find(a => ipOnNoFallback(a.address));
    if (listed) throw noFallbackError(host, `it resolves to ${listed.address}`);
    let last;
    for (const a of addrs.slice(0, 6)) {
        try { return await connectOne(a.address, port, a.family === 4 ? 6000 : 3000); }
        catch (e) { last = e; }
    }
    throw last || new Error(`no address for ${host}`);
}

function trackTor(host, sock) {
    const s = siteOf(host);
    let set = liveTor.get(s);
    if (!set) { set = new Set(); liveTor.set(s, set); }
    set.add(sock);
    sock.once('close', () => { set.delete(sock); if (!set.size) liveTor.delete(s); });
}

/**
 * Open a TCP connection to host:port the way the routing says. Resolves
 * { socket, route }. In hybrid mode a Tor failure falls back to a direct
 * connection (and two failures in a row send the site direct for a while).
 */
async function connect(host, port, { via = '' } = {}) {
    let route = routeFor(host);
    if (route === 'refused') { stats.noFallbackRefused++; record(host, 'refused', via, 'Tor is off'); throw noFallbackError(host, 'Tor is turned off'); }
    const torOnly = route === 'tor' && isNoFallbackHost(host);
    if (route === 'tor' && (mode === 'tor' || torOnly) && !torReady) {
        if (!(await waitForTor(30000)) && torOnly) { stats.noFallbackRefused++; record(host, 'refused', via, 'Tor not ready'); throw noFallbackError(host, 'Tor is not connected'); }
    }
    if (route === 'tor') {
        try {
            const sock = await socksConnect(host, port);
            failCounts.delete(siteOf(host));
            trackTor(host, sock);
            record(host, 'tor', via);
            return { socket: sock, route: 'tor' };
        } catch (e) {
            stats.torFailed++;
            if (torOnly) { stats.noFallbackRefused++; record(host, 'refused', via, 'Tor failed'); throw noFallbackError(host, `Tor could not reach it (${e.message.slice(0, 80)})`); }
            if (mode !== 'hybrid') throw e;
            const s = siteOf(host);
            const n = (failCounts.get(s) || 0) + 1;
            failCounts.set(s, n);
            if (n >= 2) {
                torRefused.set(s, { until: Date.now() + FAIL_TTL_MS, reason: e.message.slice(0, 120), at: Date.now(), kind: 'failed' });
                failCounts.delete(s);
                log(`${s}: Tor failed twice (${e.message.slice(0, 80)}) → this host's own IP for ${Math.round(FAIL_TTL_MS / 60000)} min`);
            }
            stats.fallback++;
            const sock = await directConnect(host, port);
            record(host, 'direct', via, 'tor failed');
            return { socket: sock, route: 'direct' };
        }
    }
    const sock = await directConnect(host, port);
    if (routable(host)) record(host, 'direct', via);
    return { socket: sock, route: 'direct' };
}

// Node agents that open every connection through connect(). keepAlive off so a
// route change (site marked) takes effect on the next request.
class RouteHttpAgent extends http.Agent {
    createConnection(options, cb) {
        connect(options.host || options.hostname, Number(options.port) || 80, { via: 'node' })
            .then(({ socket }) => cb(null, socket), cb);
    }
}
class RouteHttpsAgent extends https.Agent {
    createConnection(options, cb) {
        const host = options.host || options.hostname;
        connect(host, Number(options.port) || 443, { via: 'node' }).then(({ socket }) => {
            const t = tls.connect({
                socket,
                servername: options.servername || (net.isIP(host) ? undefined : host),
                rejectUnauthorized: options.rejectUnauthorized !== undefined ? options.rejectUnauthorized
                    : process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
                ALPNProtocols: ['http/1.1'],
            });
            let done = false;
            t.once('secureConnect', () => { done = true; cb(null, t); });
            t.once('error', e => { if (!done) { done = true; cb(e); } });
        }, cb);
    }
}
const httpAgent = new RouteHttpAgent({ keepAlive: false });
const httpsAgent = new RouteHttpsAgent({ keepAlive: false });
const httpsAgentInsecure = new RouteHttpsAgent({ keepAlive: false, rejectUnauthorized: false });

// ---------------------------------------------------------------------------
// axios integration: every request to a routable host goes through the agents;
// a Tor answer that looks like a block is retried once from this host's IP.
// ---------------------------------------------------------------------------

const CHALLENGE_RE = /Just a moment\.\.\.|cf-chl-|__cf_chl_|Attention Required! \| Cloudflare|cf-browser-verification|captcha-delivery\.com|geo\.captcha-delivery|_Incapsula_Resource|Request unsuccessful\. Incapsula|px-captcha|Access Denied<\/title>|Reference #\d+\.[0-9a-f]+/i;

function looksBlockedBody(data) {
    if (typeof data !== 'string' || data.length > 300000) return false;
    return data.length < 40000 && CHALLENGE_RE.test(data);
}

function installAxios(axios) {
    if (!axios || axios.__webRouteInstalled) return;
    axios.__webRouteInstalled = true;
    axios.interceptors.request.use(config => {
        if (config.directRoute || config.socketPath || config._msRetried) return config;
        let full;
        try { full = new URL(config.url, config.baseURL || undefined); } catch { return config; }
        if (!/^https?:$/.test(full.protocol) || !routable(full.hostname)) return config;
        config._msHost = full.hostname;
        config._msRoute = routeFor(full.hostname);
        config._msOrigAgents = { httpAgent: config.httpAgent, httpsAgent: config.httpsAgent, proxy: config.proxy };
        const insecure = config.httpsAgent && config.httpsAgent.options && config.httpsAgent.options.rejectUnauthorized === false;
        config.httpAgent = httpAgent;
        config.httpsAgent = insecure ? httpsAgentInsecure : httpsAgent;
        config.proxy = false;
        return config;
    });
    const retryDirect = (config, reason) => {
        noteBlocked(config._msHost, reason);
        const c = { ...config, _msRetried: true };
        const o = config._msOrigAgents || {};
        c.httpAgent = o.httpAgent; c.httpsAgent = o.httpsAgent; c.proxy = o.proxy;
        record(config._msHost, 'direct', 'node', 'retry after Tor refusal');
        return axios.request(c);
    };
    axios.interceptors.response.use(resp => {
        const c = resp && resp.config;
        if (c && c._msRoute === 'tor' && !c._msRetried && mode === 'hybrid' && !isNoFallbackHost(c._msHost)
            && (BLOCK_STATUSES.has(resp.status) || looksBlockedBody(resp.data))) {
            return retryDirect(c, BLOCK_STATUSES.has(resp.status) ? `HTTP ${resp.status}` : 'challenge page');
        }
        return resp;
    }, err => {
        const c = err && err.config;
        if (c && c._msRoute === 'tor' && !c._msRetried && mode === 'hybrid' && !isNoFallbackHost(c._msHost)) {
            const st = err.response && err.response.status;
            if (st ? BLOCK_STATUSES.has(st) : /Tor |ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|timeout|ECONNABORTED/i.test(`${err.code} ${err.message}`)) {
                return retryDirect(c, st ? `HTTP ${st}` : (err.code || err.message || 'error'));
            }
        }
        return Promise.reject(err);
    });
}

// ---------------------------------------------------------------------------
// Local HTTP proxy (127.0.0.1:PROXY_PORT) for the engine, Playwright and curl.
// GET /__route/blocked?url=…&reason=… marks a site; GET /__route/status reports.
// ---------------------------------------------------------------------------

let server = null;

function controlRequest(req, res) {
    const u = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    if (u.pathname === '/__route/blocked') {
        const changed = noteBlocked(u.searchParams.get('url') || u.searchParams.get('host') || '', u.searchParams.get('reason') || 'blocked');
        return res.end(JSON.stringify({ ok: true, changed }));
    }
    if (u.pathname === '/__route/route') {
        return res.end(JSON.stringify({ route: routeFor(u.searchParams.get('host') || '') }));
    }
    if (u.pathname === '/__route/status') return res.end(JSON.stringify(status()));
    res.statusCode = 404; res.end('{}');
}

async function onProxyRequest(req, res) {
    if (!/^https?:\/\//i.test(req.url || '')) return controlRequest(req, res);
    let target;
    try { target = new URL(req.url); } catch { res.writeHead(400); return res.end('bad url'); }
    const headers = { ...req.headers };
    delete headers['proxy-connection']; delete headers['proxy-authorization'];
    const preq = http.request({
        host: target.hostname, port: target.port || 80, method: req.method,
        path: target.pathname + target.search, headers,
        createConnection: (opts, cb) => { connect(target.hostname, Number(target.port) || 80, { via: 'proxy' }).then(({ socket }) => cb(null, socket), cb); },
    }, pres => { res.writeHead(pres.statusCode || 502, pres.headers); pres.pipe(res); });
    preq.on('error', e => { try { res.writeHead(502); res.end(`route proxy: ${e.message}`); } catch (_) {} });
    req.pipe(preq);
}

async function onProxyConnect(req, client, head) {
    const [h, p] = String(req.url || '').split(':');
    client.on('error', () => {});
    try {
        const { socket } = await connect(h, parseInt(p || '443', 10), { via: 'proxy' });
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length) socket.write(head);
        socket.on('error', () => client.destroy());
        client.on('error', () => socket.destroy());
        socket.on('close', () => client.destroy());
        client.on('close', () => socket.destroy());
        socket.pipe(client); client.pipe(socket);
    } catch (e) {
        try { client.end(`HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\nroute proxy: ${e.message}\n`); } catch (_) {}
    }
}

function startProxy() {
    if (server) return server;
    server = http.createServer(onProxyRequest);
    server.on('connect', onProxyConnect);
    server.on('clientError', (e, sock) => { try { sock.destroy(); } catch (_) {} });
    server.listen(PROXY_PORT, '127.0.0.1', () => log(`route proxy listening on ${PROXY_URL} (mode ${mode})`));
    server.on('error', e => log(`route proxy error: ${e.message}`));
    return server;
}

// ---------------------------------------------------------------------------
// Tor process
// ---------------------------------------------------------------------------

function torBinary() {
    for (const p of ['/usr/sbin/tor', '/usr/bin/tor', '/usr/local/bin/tor']) if (fs.existsSync(p)) return p;
    return null;
}

function writeTorrc() {
    const dir = path.join(dataDir || '/tmp', 'tor');
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true, mode: 0o700 });
    try { fs.chmodSync(path.join(dir, 'data'), 0o700); } catch (_) {}
    const lines = [
        `SocksPort 127.0.0.1:${SOCKS_PORT}`,
        `DataDirectory ${path.join(dir, 'data')}`,
        'Log notice stdout',
        'AvoidDiskWrites 1',
        'ClientOnly 1',
        'SafeSocks 0',
        'CircuitBuildTimeout 15',
        'MaxCircuitDirtiness 600',
    ];
    if (EXIT_NODES) lines.push(`ExitNodes ${EXIT_NODES}`, 'StrictNodes 0');
    const rc = path.join(dir, 'torrc');
    fs.writeFileSync(rc, lines.join('\n') + '\n');
    return rc;
}

function startTor() {
    if (torProc || !torWanted) return;
    const bin = torBinary();
    if (!bin) { torLastLine = 'tor is not installed in this image'; log(torLastLine); return; }
    let rc;
    try { rc = writeTorrc(); } catch (e) { torLastLine = `torrc: ${e.message}`; log(torLastLine); return; }
    torReady = false; torProgress = 0; torStartedAt = Date.now();
    const proc = spawn(bin, ['-f', rc], { stdio: ['ignore', 'pipe', 'pipe'] });
    torProc = proc;
    log(`starting Tor (${bin}, SOCKS 127.0.0.1:${SOCKS_PORT}${EXIT_NODES ? `, exits ${EXIT_NODES}` : ''})`);
    const onLine = line => {
        line = line.trim();
        if (!line) return;
        torLastLine = line.replace(/^\w{3} \d+ [\d:.]+ /, '').slice(0, 200);
        const m = /Bootstrapped (\d+)%/.exec(line);
        if (m) {
            torProgress = parseInt(m[1], 10);
            if (torProgress === 100 && !torReady) {
                torReady = true;
                log(`Tor ready after ${Math.round((Date.now() - torStartedAt) / 1000)} s`);
                torReadyWaiters.splice(0).forEach(fn => fn(true));
                checkExitIp().catch(() => {});
            }
        }
        if (/\[(warn|err)\]/.test(line) && !/running Tor as root/.test(line)) log(`tor: ${torLastLine}`);
    };
    let pending = '';
    const feed = d => { pending += d.toString(); const parts = pending.split('\n'); pending = parts.pop(); parts.forEach(onLine); };
    proc.stdout.on('data', feed);
    proc.stderr.on('data', feed);
    proc.on('exit', (code, sig) => {
        if (torProc === proc) torProc = null;
        torReady = false;
        log(`Tor exited (${sig || code})`);
        if (torWanted) {
            torRestarts++;
            const wait = Math.min(60000, 2000 * Math.pow(2, Math.min(torRestarts, 5)));
            setTimeout(startTor, wait).unref();
        }
    });
}

function stopTor() {
    torWanted = false;
    torReady = false;
    torProgress = 0;
    if (torProc) { try { torProc.kill('SIGTERM'); } catch (_) {} torProc = null; }
    for (const set of liveTor.values()) for (const s of set) { try { s.destroy(); } catch (_) {} }
    liveTor.clear();
}

function waitForTor(ms) {
    if (torReady) return Promise.resolve(true);
    return new Promise(resolve => {
        const t = setTimeout(() => { torReadyWaiters = torReadyWaiters.filter(f => f !== done); resolve(false); }, ms);
        function done(v) { clearTimeout(t); resolve(v); }
        torReadyWaiters.push(done);
    });
}

/** Ask the Tor Project which IP our Tor traffic exits from. */
async function checkExitIp() {
    if (!torReady) return null;
    const sock = await socksConnect('check.torproject.org', 443, 20000);
    const body = await new Promise((resolve, reject) => {
        const t = tls.connect({ socket: sock, servername: 'check.torproject.org' }, () => {
            t.write('GET /api/ip HTTP/1.1\r\nHost: check.torproject.org\r\nUser-Agent: curl/8\r\nConnection: close\r\n\r\n');
        });
        let out = '';
        t.on('data', d => { out += d; });
        t.on('end', () => resolve(out));
        t.on('error', reject);
        setTimeout(() => { t.destroy(); reject(new Error('timeout')); }, 20000).unref();
    });
    const m = /\{[^}]*\}/.exec(body);
    if (m) { try { const j = JSON.parse(m[0]); exitIp = { ip: j.IP, isTor: !!j.IsTor }; exitCheckedAt = Date.now(); } catch (_) {} }
    return exitIp;
}

// ---------------------------------------------------------------------------
// Lifecycle / settings
// ---------------------------------------------------------------------------

function init({ dataDir: dir, mode: m } = {}) {
    dataDir = dir || dataDir;
    if (m) mode = normalizeMode(m);
    startProxy();
    setMode(mode);
}

function setMode(m) {
    const next = normalizeMode(m);
    const changed = next !== mode;
    mode = next;
    if (mode === 'direct') { if (torProc) log('Tor turned off — web traffic leaves from this host directly'); stopTor(); }
    else { torWanted = true; startTor(); }
    if (changed) log(`mode → ${mode}`);
    return mode;
}

function getMode() { return mode; }

function status() {
    const now = Date.now();
    const refused = [...torRefused.entries()].filter(([, e]) => e.until > now)
        .map(([site, e]) => ({ site, reason: e.reason, kind: e.kind, since: e.at, until: e.until }))
        .sort((a, b) => b.since - a.since);
    return {
        mode,
        tor: {
            installed: !!torBinary(), running: !!torProc, ready: torReady, bootstrap: torProgress,
            lastLine: torLastLine, socks: `127.0.0.1:${SOCKS_PORT}`, exitNodes: EXIT_NODES || 'any',
            exitIp: exitIp && exitIp.ip, exitIsTor: exitIp ? exitIp.isTor : null, exitCheckedAt: exitCheckedAt || null,
        },
        proxy: PROXY_URL,
        noFallback: noFallback.entries.slice(),
        stats: { ...stats },
        refused: refused.slice(0, 100),
        recent: recent.slice(-60).reverse(),
    };
}

/** Clear the fallback list (sites go back to Tor). */
function clearRefused(site) {
    if (site) torRefused.delete(siteOf(site)); else torRefused.clear();
}

module.exports = {
    init, setMode, getMode, status, clearRefused, checkExitIp,
    routeFor, routable, isPublicHost, noteBlocked, noteBlockedAsync, lastRouteFor, hostsSince, setNoFallback, isNoFallbackHost, parseNoFallbackEntry, summarize, connect,
    installAxios, httpAgent, httpsAgent, PROXY_URL, PROXY_PORT, BLOCK_STATUSES, siteOf, hostOfUrl,
};
