'use strict';
// Network tools that do not speak HTTP, so no proxy setting can route them:
// dns_lookup, check_port, ping_host. They run here, in the server, and leave
// the way web traffic does — Tor first, then Proton VPN, this server's own
// address as the last resort (services/webRoute.js, services/routedDns.js).
// Hosts of the local network are reached directly, as before.

const net = require('net');
const tls = require('tls');
const wire = require('./dnsWire');
const routedDns = require('./routedDns');
const webRoute = require('./webRoute');

const LABEL = webRoute.ROUTE_LABEL;
const ALL_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SOA', 'CAA'];
const MAX_TYPES = 10;

function networkBadge(host, routes) {
    const seen = [];
    for (const r of routes) if (r && seen[seen.length - 1] !== r) seen.push(r);
    if (!seen.length) return undefined;
    const final = seen[seen.length - 1];
    const fellBack = webRoute.isPrivateRoute(seen[0]) && final !== seen[0] && final !== 'refused';
    return { route: final, mode: webRoute.getMode(), fellBack, hosts: [{ host, routes: seen, final, fellBack }] };
}

function first(params, names) {
    for (const n of names) {
        const v = params[n];
        if (v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
    return undefined;
}

// ---------------------------------------------------------------------------
// dns_lookup
// ---------------------------------------------------------------------------

function wantedTypes(raw, isIp) {
    if (raw === undefined || raw === null || raw === '') return { list: isIp ? ['PTR'] : ['A', 'AAAA'], unknown: [] };
    const list = (Array.isArray(raw) ? raw : String(raw).split(/[\s,;|/+]+/)).map(s => String(s).trim().toUpperCase()).filter(Boolean);
    const out = [];
    const unknown = [];
    for (const t of list) {
        if (t === 'ANY' || t === 'ALL' || t === '*') { for (const x of ALL_TYPES) if (!out.includes(x)) out.push(x); continue; }
        if (t === 'IPV4') { if (!out.includes('A')) out.push('A'); continue; }
        if (t === 'IPV6') { if (!out.includes('AAAA')) out.push('AAAA'); continue; }
        if (t === 'REVERSE' || t === 'RDNS') { if (!out.includes('PTR')) out.push('PTR'); continue; }
        if (!wire.typeCode(t)) { unknown.push(t); continue; }
        const name = wire.typeName(wire.typeCode(t));
        if (!out.includes(name)) out.push(name);
    }
    return { list: out.slice(0, MAX_TYPES), unknown };
}

async function dnsLookup(params = {}) {
    const rawName = first(params, ['domain', 'host', 'hostname', 'name', 'query', 'ip', 'address', 'target', 'url']);
    if (rawName === undefined) return { success: false, error: 'domain parameter is required (a domain name, or an IP address for a reverse lookup)' };
    const name = wire.cleanName(rawName);
    if (!name) return { success: false, error: `"${String(rawName).slice(0, 120)}" is not a domain name or an IP address` };
    const isIp = !!net.isIP(name);
    const { list: types, unknown } = wantedTypes(first(params, ['type', 'types', 'recordType', 'record_type', 'recordTypes', 'record', 'records', 'rrtype', 'qtype']), isIp);
    if (!types.length) return { success: false, error: `Unknown record type ${unknown.map(t => `"${t}"`).join(', ')}. Use A, AAAA, CNAME, MX, NS, TXT, SOA, CAA, SRV, PTR, or ANY for the common ones.` };

    const started = Date.now();
    const jobs = types.map((type) => {
        // A reverse lookup asks about the address's own name; every other type about the name as given.
        const qname = type === 'PTR' && isIp ? wire.ptrName(name) : name;
        if (isIp && type !== 'PTR') return Promise.reject(Object.assign(new Error(`${type} records belong to a domain name, not an IP address`), { skip: true }));
        return routedDns.resolve(qname, type);
    });
    const settled = await Promise.allSettled(jobs);

    const records = {};
    const ttl = {};
    const errors = [];
    const routes = [];
    const resolvers = new Set();
    let anyAnswer = false, nxdomain = false, refused = null, authenticated = true, cname = null;
    settled.forEach((s, i) => {
        const type = types[i];
        if (s.status === 'rejected') {
            if (s.reason && s.reason.code === 'ENOROUTE') refused = s.reason;
            if (!(s.reason && s.reason.skip)) errors.push(`${type}: ${String(s.reason && s.reason.message || s.reason).slice(0, 200)}`);
            return;
        }
        const r = s.value;
        anyAnswer = true;
        routes.push(r.route);
        resolvers.add(r.resolver);
        if (!r.authenticated) authenticated = false;
        if (r.rcode === 3) { nxdomain = true; return; }
        if (r.rcode !== 0) { errors.push(`${type}: the resolver answered ${r.rcodeName}`); return; }
        for (const a of r.answers) {
            if (a.type === 'CNAME' && type !== 'CNAME') { cname = cname || a.data; continue; }
            if (a.type !== type) continue;
            (records[type] = records[type] || []).push(a.data);
            ttl[type] = ttl[type] === undefined ? a.ttl : Math.min(ttl[type], a.ttl);
        }
        if (type === 'CNAME') for (const a of r.answers) if (a.type === 'CNAME') cname = cname || a.data;
    });

    if (!anyAnswer) {
        const out = { success: false, [isIp ? 'ip' : 'domain']: name, error: refused ? refused.message : `DNS lookup failed: ${errors[0] || 'no answer'}` };
        if (refused) { out.refused = true; out.network = networkBadge(name, ['refused']); }
        return out;
    }

    const route = routes[0];
    const via = route === 'direct' ? "this server's own resolver" : LABEL[route];
    const out = { success: true };
    if (isIp) out.ip = name; else out.domain = name;
    out.exists = !nxdomain;
    if (nxdomain) {
        out.status = 'NXDOMAIN';
        out.note = isIp ? `No name is registered for ${name} (no reverse record).` : `${name} does not exist in DNS (NXDOMAIN). This is the answer, not a failed lookup.`;
    } else {
        const a = records.A || [], aaaa = records.AAAA || [];
        if (a.length) out.ipv4 = a[0];
        if (a.length || aaaa.length) out.addresses = [...a, ...aaaa];
        if (aaaa.length) out.ipv6 = aaaa;
        if (records.PTR && isIp) out.hostnames = records.PTR;
        if (cname) out.cname = cname;
        out.records = records;
        if (Object.keys(ttl).length) out.ttl = ttl;
        const empty = types.filter(t => !(records[t] && records[t].length));
        if (empty.length && !errors.length) out.noRecords = empty;
        if (!Object.keys(records).length) out.note = `${name} exists but has no ${types.join(' / ')} record${types.length > 1 ? 's' : ''}.`;
    }
    out.lookedUp = types;
    out.via = via;
    out.resolver = [...resolvers].join(', ');
    if (authenticated && !nxdomain && route !== 'direct' && Object.keys(records).length) out.dnssec = true;
    if (errors.length) out.partialErrors = errors;
    if (unknown.length) out.ignoredTypes = unknown;
    out.ms = Date.now() - started;
    out.network = networkBadge(name, routes);
    return out;
}

// ---------------------------------------------------------------------------
// check_port / ping_host: a TCP connection through the routing
// ---------------------------------------------------------------------------

function cleanHost(raw) {
    const h = wire.cleanName(raw);
    return h || '';
}

// Ports where the client speaks first with a TLS hello.
const TLS_PORTS = new Set([443, 465, 563, 636, 853, 989, 990, 992, 993, 995, 2083, 2087, 2096, 5061, 6697, 8443, 9443]);

/**
 * Proton VPN completes every TCP handshake at its own end (its accelerator
 * answers for the far host), so "connected" says nothing there: a closed and
 * a filtered port connect just the same. What does count is the service
 * answering. Wait for a greeting; if none comes, say hello the way the port
 * expects (a TLS hello, else a one-line HTTP request) and wait for any reply.
 * Resolves 'open' (it answered), 'closed' (the connection was dropped before
 * anything was sent) or 'unknown'.
 */
function confirmThroughProxy(sock, host, port, budgetMs) {
    return new Promise((resolve) => {
        let done = false, sent = false, tlsSock = null;
        const t0 = Date.now();
        const finish = (state) => {
            if (done) return;
            done = true;
            clearTimeout(greetTimer); clearTimeout(endTimer);
            try { (tlsSock || sock).destroy(); } catch (_) {}
            try { sock.destroy(); } catch (_) {}
            resolve({ state, ms: Date.now() - t0 });
        };
        const greetMs = Math.min(1500, Math.max(400, Math.round(budgetMs * 0.35)));
        const endTimer = setTimeout(() => finish('unknown'), budgetMs);
        sock.once('data', () => finish('open'));
        sock.once('error', () => finish(sent ? 'unknown' : 'closed'));
        sock.once('close', () => finish(sent ? 'unknown' : 'closed'));
        const greetTimer = setTimeout(() => {
            if (done) return;
            sent = true;
            if (TLS_PORTS.has(port)) {
                sock.removeAllListeners('data');
                tlsSock = tls.connect({ socket: sock, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false });
                tlsSock.once('secureConnect', () => finish('open'));
                // A TLS alert is an answer too: something on the far side spoke.
                tlsSock.once('error', (e) => finish(/alert|wrong version|unknown protocol|unsupported|handshake failure/i.test(String(e && e.message)) ? 'open' : 'unknown'));
            } else {
                try { sock.write(`HEAD / HTTP/1.0\r\nHost: ${host}\r\n\r\n`); } catch (_) { finish('unknown'); }
            }
        }, greetMs);
    });
}

/**
 * Try one TCP connection to host:port, route by route. Resolves
 * { open, route, ms, tried:[{route, result, ms, detail}], refused?, inconclusive? }.
 * A "connection refused" that comes back from the far end is the answer
 * (closed) and ends the walk; a timeout, a route that will not carry the port
 * or one that cannot tell moves on to the next route, as far as the routing
 * allows. `timeoutMs` is the caller's patience for a direct connection; a
 * private route gets at least PRIVATE_ROUTE_MIN_MS (a tunnel takes a moment).
 */
const PRIVATE_ROUTE_MIN_MS = 8000;
async function tcpProbe(host, port, timeoutMs) {
    const routes = webRoute.routesFor(host);
    const tried = [];
    if (!routes.length) return { open: false, refused: true, tried, reason: `${host} is on the no-fallback list and Tor and Proton VPN are turned off` };
    for (const route of routes) {
        const t0 = Date.now();
        const patience = webRoute.isPrivateRoute(route) ? Math.max(timeoutMs, PRIVATE_ROUTE_MIN_MS) : timeoutMs;
        try {
            const sock = await webRoute.connectVia(route, host, port, { timeoutMs: patience });
            if (route === 'proton') {
                const c = await confirmThroughProxy(sock, host, port, Math.min(4500, patience));
                const ms = Date.now() - t0;
                if (c.state === 'open') { tried.push({ route, result: 'open', ms }); return { open: true, route, ms, tried }; }
                if (c.state === 'closed') { tried.push({ route, result: 'closed', ms }); return { open: false, route, ms, tried }; }
                tried.push({ route, result: 'cannot tell', ms, detail: 'Proton VPN accepts every connection at its own end; the service did not answer' });
                continue;
            }
            try { sock.destroy(); } catch (_) {}
            tried.push({ route, result: 'open', ms: Date.now() - t0 });
            return { open: true, route, ms: Date.now() - t0, tried };
        } catch (e) {
            const ms = Date.now() - t0;
            const msg = String(e && e.message || e);
            if (e && e.code === 'ENOFALLBACK') { tried.push({ route, result: 'not allowed', ms, detail: msg.slice(0, 160) }); continue; }
            // SOCKS reply 5 / ECONNREFUSED: the host itself said no.
            if ((e && e.socksCode === 5) || (e && e.code === 'ECONNREFUSED')) {
                tried.push({ route, result: 'closed', ms });
                return { open: false, route, ms, tried };
            }
            if (e && (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN')) {
                tried.push({ route, result: 'name not found', ms });
                return { open: false, route, ms, tried, notFound: true };
            }
            tried.push({ route, result: /timed out|ETIMEDOUT/i.test(msg) ? 'no answer' : 'not reachable', ms, detail: msg.slice(0, 160) });
        }
    }
    const privateOnly = !routes.includes('direct');
    return { open: false, inconclusive: true, privateOnly, tried, route: tried.length ? tried[tried.length - 1].route : null };
}

/**
 * A public host name that does not exist is answered from the routed lookup:
 * walking the routes with it would end at this server's own resolver.
 */
async function nameMissing(host) {
    if (net.isIP(host) || !webRoute.routable(host)) return false;
    try {
        const r = await routedDns.lookup(host);
        return !r.addresses.length;
    } catch (_) { return false; }
}

function triedText(tried) {
    return tried.map(t => `${LABEL[t.route] || t.route}: ${t.result}`).join('; ');
}

async function checkPort(params = {}) {
    const rawHost = first(params, ['host', 'hostname', 'domain', 'ip', 'address', 'target']);
    const rawPort = first(params, ['port']);
    if (rawHost === undefined || rawPort === undefined) return { success: false, error: 'host and port parameters are required' };
    const host = cleanHost(rawHost);
    const port = parseInt(rawPort, 10);
    if (!host) return { success: false, error: `"${String(rawHost).slice(0, 120)}" is not a host name or an IP address` };
    if (!(port >= 1 && port <= 65535)) return { success: false, error: 'port must be a number from 1 to 65535' };
    let timeoutS = Number(first(params, ['timeout', 'timeoutSeconds']));
    if (!(timeoutS > 0)) timeoutS = 5;
    const timeoutMs = Math.min(30, Math.max(1, timeoutS)) * 1000;

    if (await nameMissing(host)) return { success: true, host, port, open: false, hostFound: false, message: 'Host name not found (it has no address in DNS)' };
    const r = await tcpProbe(host, port, timeoutMs);
    const routes = r.tried.map(t => t.route);
    const out = { success: true, host, port, open: !!r.open };
    if (r.refused) {
        return { success: false, host, port, refused: true, error: `${r.reason}: it is never contacted from this server's own IP`, network: networkBadge(host, ['refused']) };
    }
    if (r.open) out.message = 'Port is open';
    else if (r.notFound) { out.message = 'Host name not found'; out.hostFound = false; }
    else if (r.inconclusive) {
        out.inconclusive = true;
        out.message = `No connection could be made (${triedText(r.tried)}).`;
        out.note = r.tried.some(t => webRoute.isPrivateRoute(t.route))
            ? `The port is filtered by a firewall, the host is down, or the private route does not carry this port (Tor exits refuse some, mail ports in particular; Proton VPN can only confirm a port whose service answers).${r.privateOnly ? ' This host is only ever contacted through the private routes.' : ''}`
            : 'The port is filtered by a firewall or the host is down.';
    } else out.message = 'Port is closed (connection refused)';
    if (r.route) out.via = r.route === 'direct' ? "this server's own address" : LABEL[r.route];
    if (r.ms !== undefined) out.ms = r.ms;
    if (webRoute.routable(host)) out.network = networkBadge(host, routes);
    return out;
}

/**
 * ping_host: reachability as a TCP handshake time. ICMP cannot travel through
 * Tor or a SOCKS tunnel, so a real ping would leave from this server's own
 * address — and this image carries no ping binary anyway.
 */
async function pingHost(params = {}) {
    const rawHost = first(params, ['host', 'hostname', 'domain', 'ip', 'address', 'target']);
    if (rawHost === undefined) return { success: false, error: 'host parameter is required' };
    const host = cleanHost(rawHost);
    if (!host) return { success: false, error: `"${String(rawHost).slice(0, 120)}" is not a host name or an IP address` };
    const count = Math.min(5, Math.max(1, parseInt(first(params, ['count']) || 3, 10) || 3));
    const givenPort = parseInt(first(params, ['port']), 10);
    const ports = givenPort >= 1 && givenPort <= 65535 ? [givenPort] : [443, 80];
    const publicHost = webRoute.routable(host);
    const timeoutMs = 3000;

    if (await nameMissing(host)) return { success: true, host, reachable: false, hostFound: false, message: 'Host name not found (it has no address in DNS)' };
    let found = null, last = null;
    const routes = [];
    for (const port of ports) {
        const r = await tcpProbe(host, port, timeoutMs);
        last = r;
        routes.push(...r.tried.map(t => t.route));
        if (r.refused) return { success: false, host, refused: true, error: `${r.reason}: it is never contacted from this server's own IP`, network: networkBadge(host, ['refused']) };
        if (r.notFound) return { success: true, host, reachable: false, hostFound: false, message: 'Host name not found', network: publicHost ? networkBadge(host, routes) : undefined };
        // Open, or refused by the host itself: either way the host answered.
        if (r.open || (!r.inconclusive && r.route)) { found = { port, r }; break; }
    }
    const out = { success: true, host, method: 'tcp', count };
    if (!found) {
        out.reachable = false;
        out.message = `No answer on port${ports.length > 1 ? 's' : ''} ${ports.join(', ')} (${triedText(last ? last.tried : [])}).`;
        out.note = 'This is a TCP check, not an ICMP ping: a host that answers pings but has none of these ports reachable reads as unreachable. Give a port the host is known to serve.';
        if (publicHost) out.network = networkBadge(host, routes);
        return out;
    }
    const route = found.r.route;
    const times = [found.r.ms];
    for (let i = 1; i < count; i++) {
        const t0 = Date.now();
        try {
            const s = await webRoute.connectVia(route, host, found.port, { timeoutMs: Math.max(timeoutMs, webRoute.isPrivateRoute(route) ? PRIVATE_ROUTE_MIN_MS : 0) });
            if (route === 'proton') { const c = await confirmThroughProxy(s, host, found.port, 4500); if (c.state === 'unknown') continue; }
            else { try { s.destroy(); } catch (_) {} }
            times.push(Date.now() - t0);
        } catch (e) { if ((e && e.socksCode === 5) || (e && e.code === 'ECONNREFUSED')) times.push(Date.now() - t0); }
    }
    out.reachable = true;
    out.port = found.port;
    out.portOpen = !!found.r.open;
    out.timesMs = times;
    out.minMs = Math.min(...times);
    out.avgMs = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
    out.maxMs = Math.max(...times);
    out.via = route === 'direct' ? "this server's own address" : LABEL[route];
    out.message = `${host} answered on port ${found.port} (${found.r.open ? 'open' : 'closed, but the host replied'}) in ${out.avgMs} ms on average`;
    out.note = route === 'proton'
        ? 'Measured through Proton VPN as the time until the service answered (ICMP ping cannot travel through it, and the VPN completes the bare handshake itself): the time includes the tunnel and the service, not only the host.'
        : webRoute.isPrivateRoute(route)
            ? `Measured as a TCP handshake through ${LABEL[route]} (ICMP ping cannot travel through it): the time includes the tunnel, not only the host.`
            : 'Measured as a TCP handshake, not an ICMP ping.';
    if (publicHost) out.network = networkBadge(host, routes);
    return out;
}

const HANDLERS = { dns_lookup: dnsLookup, check_port: checkPort, ping_host: pingHost };

/** The server-side handler of a built-in network skill, or null. */
function handlerFor(skillName) { return HANDLERS[skillName] || null; }

module.exports = { dnsLookup, checkPort, pingHost, tcpProbe, handlerFor, wantedTypes, networkBadge, _internals: { confirmThroughProxy } };
