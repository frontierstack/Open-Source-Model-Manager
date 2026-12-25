'use strict';
// Web traffic routing: Tor first, then Proton VPN, your own IP as the last resort.
//
// One place decides how an outbound web connection leaves this server:
//   'tor'     through the bundled Tor client (SOCKS5, DNS resolved at the exit)
//   'proton'  through the Proton VPN tunnel (services/protonVpn.js, SOCKS5)
//   'direct'  straight out of this host (the operator's own IP)
//
// Three switches (admin, Apps tab): Tor, Proton VPN, and "fall back to this
// server's own IP". The order is fixed: Tor -> Proton VPN -> own IP, each one
// only when it is switched on. A site moves to the next route only after the
// current one failed or was refused (bot status, challenge page, connect
// failure); that is remembered per site and per route for a while.
//
// `mode` is the short form used by callers: 'direct' = no private route is on,
// 'hybrid' = private routes with the own-IP fallback, 'tor' = private routes
// only (strict, no fallback to the own IP).
//
// Every web layer goes through here: in-process axios (request interceptor +
// these agents), the sandbox/browser-agent egress proxy (connect()), and the
// Python engine, Playwright and curl via the local HTTP proxy on
// 127.0.0.1:WEB_ROUTE_PORT. Internal hosts (containers, RFC1918, localhost) and
// infrastructure hosts (model downloads, package registries) are never sent
// through Tor or the VPN. What is not HTTP follows the same order elsewhere:
// DNS lookups (services/routedDns.js), port checks (services/netTools.js), and
// tool containers, which have no way out except the proxy while a private
// route is on (services/sandboxNet.js).

const fs = require('fs');
const path = require('path');
const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const protonVpn = require('./protonVpn');
const { AsyncLocalStorage } = require('async_hooks');

// Per-call routing context. `keepOwnIpLast: true` (the page-read cascade sets
// it for its early layers): a block seen by the plain Node HTTP client on
// Proton VPN does not move the site on to this host's own IP. Such a block is
// usually about the client's fingerprint, not the address, and the
// browser-grade layers still get their turn on the VPN; only their refusal
// brings the own IP in.
const routeCtx = new AsyncLocalStorage();
function withRouteContext(ctx, fn) { return routeCtx.run(ctx || {}, fn); }

const SOCKS_PORT = parseInt(process.env.TOR_SOCKS_PORT || '9150', 10);
const PROXY_PORT = parseInt(process.env.WEB_ROUTE_PORT || '3190', 10);
const PROXY_URL = `http://127.0.0.1:${PROXY_PORT}`;
const BLOCK_TTL_MS = parseInt(process.env.WEB_ROUTE_BLOCK_TTL_MS || String(6 * 3600 * 1000), 10);
const FAIL_TTL_MS = parseInt(process.env.WEB_ROUTE_FAIL_TTL_MS || String(30 * 60 * 1000), 10);
const SLOW_TTL_MS = parseInt(process.env.WEB_ROUTE_SLOW_TTL_MS || String(2 * 3600 * 1000), 10);
const TOR_HANDOVER_MS = parseInt(process.env.TOR_HANDOVER_MS || '6000', 10);
const TOR_CONNECT_TIMEOUT_MS = parseInt(process.env.TOR_CONNECT_TIMEOUT_MS || '20000', 10);
const TLS_HANDSHAKE_TIMEOUT_MS = parseInt(process.env.WEB_ROUTE_TLS_TIMEOUT_MS || '30000', 10);
const EXIT_NODES = process.env.TOR_EXIT_NODES === undefined ? '{us}' : process.env.TOR_EXIT_NODES;
const BLOCK_STATUSES = new Set([401, 403, 406, 429, 503]);

// Never through Tor: model and package downloads. They are not web reads, they
// are rate-limited per IP, and Tor would only slow them.
const DIRECT_HOSTS = [
    'huggingface.co', 'hf.co', 'docker.io', 'docker.com', 'ghcr.io',
    'pkg-containers.githubusercontent.com', 'pypi.org', 'pythonhosted.org', 'registry.npmjs.org',
    'npmjs.org', 'debian.org', 'ubuntu.com', 'proxy.golang.org', 'sum.golang.org', 'crates.io', 'nuget.org', 'nvidia.com', 'nvidia.github.io',
    ...String(process.env.WEB_ROUTE_DIRECT_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
];

// Message-delivery APIs (automation Telegram / Slack steps and triggers) are
// routed like everything else. Their 401 / 403 / 429 answers are about the
// request — a wrong token, a bot removed from a chat, flood control — never
// about the address it came from, so such an answer does not move them on to
// the next route. A route that cannot connect to them still hands over.
const API_HOSTS = [
    'api.telegram.org', 'slack.com',
    ...String(process.env.WEB_ROUTE_API_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
];

const ROUTE_ERROR_HEADER = 'x-web-route-error';
const ROUTE_LABEL = { tor: 'Tor', proton: 'Proton VPN', direct: "this host's own IP" };
const isPrivateRoute = r => r === 'tor' || r === 'proton';

let torOn = normalizeMode(process.env.WEB_ROUTE_MODE || 'hybrid') !== 'direct';
let protonOn = false;
let directFallback = normalizeMode(process.env.WEB_ROUTE_MODE || 'hybrid') !== 'tor';
let mode = computeMode();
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

const torRefused = new Map();     // "route|site" -> { until, reason, at, kind:'blocked'|'failed', route, site }
const failCounts = new Map();     // "route|site" -> consecutive connect failures on that route
const liveTor = new Map();        // "route|site" -> Set<socket> (tunnels, closed when the site is marked)
const recent = [];                // ring of { at, host, route, via, note }
const RECENT_MAX = 600;
const stats = { tor: 0, proton: 0, direct: 0, fallback: 0, torFailed: 0, protonFailed: 0, blockedMarked: 0, noFallbackRefused: 0 };
const rkey = (route, host) => `${route}|${siteOf(host)}`;

function normalizeMode(m) {
    m = String(m || '').toLowerCase();
    return m === 'tor' || m === 'direct' ? m : 'hybrid';
}

function computeMode() {
    if (!torOn && !protonOn) return 'direct';
    return directFallback ? 'hybrid' : 'tor';
}

function log(msg) { console.log(`[webRoute] ${msg}`); }

// ---------------------------------------------------------------------------
// Host classification
// ---------------------------------------------------------------------------

function siteOf(host) {
    return String(host || '').toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
}

/** The IPv4 address inside an IPv4-mapped IPv6 one (::ffff:10.0.0.1 or ::ffff:a00:1), or ''. */
function mappedV4(ip) {
    const m = /^(?:0{1,4}:){0,5}:{0,2}ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(String(ip || ''));
    if (!m) return '';
    if (m[1]) return net.isIPv4(m[1]) ? m[1] : '';
    const hi = parseInt(m[2], 16), lo = parseInt(m[3], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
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
            || !!mappedV4(v) && isPrivateIp(mappedV4(v));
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

function isApiHost(host) {
    const h = siteOf(host);
    return API_HOSTS.some(d => h === d || h.endsWith('.' + d));
}

/** The live "this site refused this route" entry, or null. */
function refusedEntry(host, route = 'tor') {
    const k = rkey(route, host);
    const e = torRefused.get(k);
    if (!e) return null;
    if (e.until <= Date.now()) { torRefused.delete(k); return null; }
    return e;
}

function privateRoutes() {
    const r = [];
    if (torOn) r.push('tor');
    if (protonOn) r.push('proton');
    return r;
}

function routeReady(route) {
    return route === 'tor' ? torReady : route === 'proton' ? protonVpn.isReady() : true;
}

// ---------------------------------------------------------------------------
// No-fallback list: sites (domains, IPs, IPv4 CIDRs) that must never be reached
// from this host's own IP. They go through Tor (then Proton VPN, when on) only;
// when those refuse or fail, or are off, the connection fails instead of
// falling back.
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
    // Sites on the list start again from the first private route.
    for (const [k, e] of [...torRefused.entries()]) if (isNoFallbackHost(e.site)) torRefused.delete(k);
    if (entries.length) log(`no-fallback list: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} (Tor / Proton VPN only, never this host's own IP)`);
    return { entries, invalid };
}

function ipOnNoFallback(ip) {
    if (!ip) return false;
    const v = mappedV4(ip) || String(ip).toLowerCase();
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

/**
 * The routes to try for `host`, in order. Empty = it may not be contacted at
 * all (a no-fallback site while every private route is off).
 */
function plan(host) {
    const priv = privateRoutes();
    const pub = isPublicHost(host);
    if (pub && isNoFallbackHost(host)) {
        if (!priv.length) return [];
        const open = priv.filter(r => !refusedEntry(host, r));
        return open.length ? open : priv;                                 // never the own IP
    }
    if (!priv.length || !pub || isDirectHost(host)) return ['direct'];
    const open = priv.filter(r => !refusedEntry(host, r));
    if (!directFallback) return open.length ? open : priv;                // strict: private routes only
    // With the own-IP fallback a route that is still starting is skipped.
    return [...open.filter(routeReady), 'direct'];
}

/**
 * The routes for a host that a web page asked for. What a page loads goes the
 * way the page itself went: a site's check is run by a server of its own
 * (captcha-delivery.com, challenges.cloudflare.com), and one passed from
 * another address than the page's does not count. Routed one by one, yelp.com
 * went over the VPN and its check over Tor, and it never opened.
 * On the server's own IP only the check servers follow; everything else a page
 * embeds keeps its private route.
 */
const CHECK_HOST_RE = /(?:^|\.)(?:captcha-delivery\.com|datadome\.co|challenges\.cloudflare\.com|hcaptcha\.com|recaptcha\.net|perimeterx\.net|px-cdn\.net|px-cloud\.net|px-client\.net|awswaf\.com|kasada\.io|queue-it\.net|arkoselabs\.com|funcaptcha\.com|geetest\.com|incapsula\.com|imperva\.com)$/i;
function planFor(host, page) {
    const list = plan(host);
    if (!page || list.length < 2 || siteOf(page) === siteOf(host)) return list;
    let r = lastRouteFor(page, Date.now() - 2 * 60000);
    if (!r || (isPrivateRoute(r) && refusedEntry(siteOf(page), r))) r = routeFor(page);
    if (!list.includes(r) || (r === 'direct' && !CHECK_HOST_RE.test(siteOf(host)))) return list;
    return [r, ...list.filter((x) => x !== r)];
}

/** How a connection to `host` leaves right now: 'tor', 'proton', 'direct' or 'refused'. */
function routeFor(host) {
    return plan(host)[0] || 'refused';
}

/** Is this host part of the private routing at all (public, not infrastructure)? */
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
    if (torRefused.size > 1000) for (const [k, r] of torRefused) if (r.until <= e.at) torRefused.delete(k);
    if (failCounts.size > 1000) failCounts.clear();
    if (route === 'tor') stats.tor++; else if (route === 'proton') stats.proton++; else if (route === 'direct') stats.direct++;
}

/**
 * A site refused the route it was reached through (bot status, challenge
 * page). The site moves to the next route in the order Tor -> Proton VPN -> own
 * IP for BLOCK_TTL_MS, and its open tunnels on the refused route are closed so
 * a browser does not keep reusing them. `route` says which route was refused;
 * without it, the one last used for the site. Returns true when the site now
 * leaves through a different route (worth one more try).
 */
function noteBlocked(urlOrHost, reason, route) {
    const host = /^[a-z]+:\/\//i.test(String(urlOrHost)) ? hostOfUrl(urlOrHost) : String(urlOrHost || '');
    if (!routable(host) || isApiHost(host)) return false;
    let r = isPrivateRoute(route) ? route : lastRouteFor(host, Date.now() - 10 * 60000);
    if (!isPrivateRoute(r)) r = routeFor(host);
    if (!isPrivateRoute(r) || !privateRoutes().includes(r)) return false;
    const s = siteOf(host);
    const k = rkey(r, s);
    const why = String(reason || 'blocked').slice(0, 120);
    const had = refusedEntry(s, r);
    torRefused.set(k, { until: Date.now() + BLOCK_TTL_MS, reason: why, at: Date.now(), kind: 'blocked', route: r, site: s });
    const next = routeFor(host);
    if (next === r || next === 'refused' || (isPrivateRoute(next) && refusedEntry(s, next))) {
        // Nothing else may carry this site (strict mode / no-fallback list).
        if (had) torRefused.set(k, had); else torRefused.delete(k);
        log(`${s} refused ${ROUTE_LABEL[r]} (${why.slice(0, 80)}) — ${isNoFallbackHost(host) ? 'on the no-fallback list' : 'no other route is on'}, not retrying from this host's own IP`);
        return false;
    }
    const live = liveTor.get(k);
    if (live) { for (const sock of live) { try { sock.destroy(); } catch (_) {} } liveTor.delete(k); }
    if (!had) {
        stats.blockedMarked++;
        log(`${s} refused ${ROUTE_LABEL[r]} (${why.slice(0, 80)}) → using ${ROUTE_LABEL[next]} for ${Math.round(BLOCK_TTL_MS / 60000)} min`);
    }
    return true;
}

/**
 * A bulk transfer crawls on `route` while another PRIVATE route is connected:
 * the site uses that one for SLOW_TTL_MS, and its open tunnels on the slow
 * route are closed so the transfer is made again there. Never hands a site to
 * this host's own address — slowness is no reason to leave the private routes.
 * Returns true when the site was moved.
 */
function noteSlow(host, route, why) {
    if (!routable(host) || !isPrivateRoute(route) || !privateRoutes().includes(route)) return false;
    const s = siteOf(host);
    const others = privateRoutes().filter(r => r !== route && routeReady(r) && !refusedEntry(s, r));
    if (!others.length) return false;
    const k = rkey(route, s);
    if (refusedEntry(s, route)) return false;
    torRefused.set(k, { until: Date.now() + SLOW_TTL_MS, reason: `slow transfer (${String(why || '').slice(0, 40)})`, at: Date.now(), kind: 'slow', route, site: s });
    stats.slowMoved = (stats.slowMoved || 0) + 1;
    log(`${s}: transfer through ${ROUTE_LABEL[route]} is slow (${why}) → using ${ROUTE_LABEL[others[0]]} for ${Math.round(SLOW_TTL_MS / 60000)} min`);
    const live = liveTor.get(k);
    if (live) { for (const sock of live) { try { sock.destroy(); } catch (_) {} } liveTor.delete(k); }
    return true;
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

/* Would marking this route leave the site only the server's own IP, while the
   VPN is what it uses now? The quick readers are refused for what they are (not
   a browser), on every route. If they moved the site on, the browser that
   follows could only use the own IP: Yelp opens in Chrome over the VPN, but was
   left with the one address it had already flagged. */
function lastPrivateRoute(host, route) {
    if (route !== 'proton') return false;
    const list = plan(host);
    return list[list.indexOf('proton') + 1] === 'direct';
}

/** The route of the last connection to this host ('tor' | 'proton' | 'direct' | null). */
function lastRouteFor(host, sinceMs = 0) {
    const s = siteOf(host);
    for (let i = recent.length - 1; i >= 0; i--) {
        const e = recent[i];
        if (e.at < sinceMs) break;
        if (e.host === s && e.route !== 'refused') return e.route;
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
 * Routes used for `hosts` since `sinceMs` → { route: 'tor'|'proton'|'direct'|'mixed'|null,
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
        const routes = p.routes;
        const final = routes[routes.length - 1];
        const fellBack = isPrivateRoute(routes[0]) && final !== routes[0] && final !== 'refused';
        // Why it is not on the first private route: that route's refusal.
        const first = privateRoutes()[0];
        const ref = first && final !== first ? refusedEntry(p.host, first) : null;
        return { host: p.host, routes, fellBack, reason: ref ? ref.reason : undefined, final };
    });
    if (!list.length) return { route: null, mode, hosts: [] };
    const finals = new Set(list.map(h => h.final));
    const route = finals.size > 1 ? 'mixed' : [...finals][0];
    return { route, mode, fellBack: list.some(h => h.fellBack), hosts: list.slice(0, 8) };
}

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------

function socksConnect(host, port, timeoutMs = TOR_CONNECT_TIMEOUT_MS, route = 'tor') {
    // SOCKS carries the name's length in one byte: a longer name would be cut
    // into another name, port and payload.
    if (Buffer.byteLength(String(host)) > 255) return Promise.reject(new Error('host name too long'));
    if (route === 'proton') return protonVpn.socksConnect(host, port, timeoutMs);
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
                    const err = new Error(`Tor could not reach ${host}:${port} (${why})`);
                    err.socksCode = buf[1];
                    return fail(err);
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
async function directConnect(host, port, { addressGuard = null, timeoutMs = 0 } = {}) {
    let addrs;
    if (net.isIP(host)) addrs = [{ address: host, family: net.isIP(host) }];
    else addrs = await dns.promises.lookup(host, { all: true });
    addrs.sort((a, b) => a.family - b.family);
    // A name that resolves to a listed IP is that site: never reach it directly.
    const listed = addrs.find(a => ipOnNoFallback(a.address));
    if (listed) throw noFallbackError(host, `it resolves to ${listed.address}`);
    // The caller's rule for the addresses this host may connect to from here
    // (the sandbox proxy: no private or metadata address). Checked on the
    // addresses actually used, so the answer cannot change between a check
    // and the connection.
    if (addressGuard) {
        const bad = addrs.find(a => !addressGuard(a.address));
        if (bad) {
            const e = new Error(`${siteOf(host)} resolves to ${bad.address}, which may not be reached from here`);
            e.code = 'EADDRBLOCKED';
            throw e;
        }
    }
    let last;
    for (const a of addrs.slice(0, 6)) {
        try { return await connectOne(a.address, port, timeoutMs || (a.family === 4 ? 6000 : 3000)); }
        catch (e) { last = e; }
    }
    throw last || new Error(`no address for ${host}`);
}

function trackTor(host, sock, route = 'tor') {
    const k = rkey(route, host);
    let set = liveTor.get(k);
    if (!set) { set = new Set(); liveTor.set(k, set); }
    set.add(sock);
    sock.once('close', () => { set.delete(sock); if (!set.size) liveTor.delete(k); });
}

function waitForRoute(route, ms) {
    if (route === 'tor') return waitForTor(ms);
    if (routeReady(route)) return Promise.resolve(true);
    return new Promise(resolve => {
        const until = Date.now() + ms;
        const t = setInterval(() => {
            if (routeReady(route)) { clearInterval(t); resolve(true); }
            else if (Date.now() > until) { clearInterval(t); resolve(false); }
        }, 400);
    });
}

/**
 * Open a TCP connection to host:port the way the routing says. Resolves
 * { socket, route }. A route that cannot connect hands over to the next one
 * (Tor -> Proton VPN -> own IP, as far as they are on and allowed for the
 * site); two failures in a row park the site on the next route for a while.
 */
async function connect(host, port, { via = '', addressGuard = null, page = '' } = {}) {
    const list = planFor(host, page);
    const noFb = isPublicHost(host) && isNoFallbackHost(host);
    if (!list.length) {
        stats.noFallbackRefused++; record(host, 'refused', via, 'private routes are off');
        throw noFallbackError(host, 'Tor and Proton VPN are turned off');
    }
    let lastErr = null, failedRoute = '';
    for (let i = 0; i < list.length; i++) {
        const r = list[i];
        const later = list.slice(i + 1);
        if (r === 'direct') {
            const sock = await directConnect(host, port, { addressGuard });
            if (routable(host)) record(host, 'direct', via, failedRoute ? `${failedRoute} failed` : '');
            return { socket: sock, route: 'direct' };
        }
        if (!routeReady(r)) {
            // Strict lists only (with the own-IP fallback, plan() left it out).
            if (later.some(routeReady)) continue;
            if (!(await waitForRoute(r, 30000))) { lastErr = new Error(`${ROUTE_LABEL[r]} is not connected`); failedRoute = r; continue; }
        }
        try {
            // A Tor circuit that hangs hands over early when the VPN is up.
            const wait = r === 'tor' && later.some((x) => isPrivateRoute(x) && routeReady(x)) ? Math.min(TOR_HANDOVER_MS, TOR_CONNECT_TIMEOUT_MS) : TOR_CONNECT_TIMEOUT_MS;
            const sock = await socksConnect(host, port, wait, r);
            failCounts.delete(rkey(r, host));
            trackTor(host, sock, r);
            record(host, r, via, failedRoute ? `${failedRoute} failed` : '');
            return { socket: sock, route: r };
        } catch (e) {
            stats[`${r}Failed`]++;
            lastErr = e; failedRoute = r;
            if (!later.length) break;
            const k = rkey(r, host);
            const n = (failCounts.get(k) || 0) + 1;
            failCounts.set(k, n);
            if (n >= 2) {
                torRefused.set(k, { until: Date.now() + FAIL_TTL_MS, reason: e.message.slice(0, 120), at: Date.now(), kind: 'failed', route: r, site: siteOf(host) });
                failCounts.delete(k);
                log(`${siteOf(host)}: ${ROUTE_LABEL[r]} failed twice (${e.message.slice(0, 80)}) → ${ROUTE_LABEL[later[0]]} for ${Math.round(FAIL_TTL_MS / 60000)} min`);
            }
            stats.fallback++;
        }
    }
    if (noFb) {
        stats.noFallbackRefused++; record(host, 'refused', via, `${failedRoute || 'private route'} failed`);
        throw noFallbackError(host, `${ROUTE_LABEL[failedRoute] || 'the private routes'} could not reach it (${String(lastErr && lastErr.message || 'not connected').slice(0, 80)})`);
    }
    throw lastErr || new Error(`no route to ${host}`);
}

/**
 * Open a TCP connection through ONE named route, with no fallback and nothing
 * remembered about the site. For callers that walk the routes themselves
 * (DNS lookups, port checks): they decide what a failure on a route means.
 */
function connectVia(route, host, port, { timeoutMs = 0, addressGuard = null } = {}) {
    if (route === 'direct') return directConnect(host, port, { addressGuard, timeoutMs });
    if (!isPrivateRoute(route)) return Promise.reject(new Error(`unknown route "${route}"`));
    if (!routeReady(route)) return Promise.reject(new Error(`${ROUTE_LABEL[route]} is not connected`));
    return socksConnect(host, port, timeoutMs || TOR_CONNECT_TIMEOUT_MS, route);
}

// The address rule of the sandbox proxy, for web reads too: the URL a tool was
// given has been checked, but a page's own requests and redirects have not.
// They may not reach this network unless the admin allowed it (and the
// metadata address never).
const addressGuard = (ip) => require('./egressProxy').addressAllowed(ip);

// Node agents that open every connection through connect(). keepAlive off so a
// route change (site marked) takes effect on the next request.
class RouteHttpAgent extends http.Agent {
    createConnection(options, cb) {
        connect(options.host || options.hostname, Number(options.port) || 80, { via: 'node', addressGuard })
            .then(({ socket }) => cb(null, socket), cb);
    }
}
class RouteHttpsAgent extends https.Agent {
    createConnection(options, cb) {
        const host = options.host || options.hostname;
        connect(host, Number(options.port) || 443, { via: 'node', addressGuard }).then(({ socket }) => {
            const t = tls.connect({
                socket,
                servername: options.servername || (net.isIP(host) ? undefined : host),
                rejectUnauthorized: options.rejectUnauthorized !== undefined ? options.rejectUnauthorized
                    : process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
                ALPNProtocols: ['http/1.1'],
            });
            let done = false;
            // A far end that accepts and then says nothing would hold the tunnel
            // open for good: the request's own timeout does not reach this socket.
            const timer = setTimeout(() => t.destroy(Object.assign(new Error(`TLS handshake with ${host} timed out`), { code: 'ETIMEDOUT' })), TLS_HANDSHAKE_TIMEOUT_MS);
            t.once('secureConnect', () => { clearTimeout(timer); done = true; cb(null, t); });
            t.once('error', e => { clearTimeout(timer); if (!done) { done = true; cb(e); } });
        }, cb);
    }
}
const httpAgent = new RouteHttpAgent({ keepAlive: false });
const httpsAgent = new RouteHttpsAgent({ keepAlive: false });
const httpsAgentInsecure = new RouteHttpsAgent({ keepAlive: false, rejectUnauthorized: false });

// ---------------------------------------------------------------------------
// axios integration: every request to a routable host goes through the agents;
// an answer that looks like a block is retried on the next route.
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
        if (config.directRoute || config.socketPath) return config;
        let full;
        try { full = new URL(config.url, config.baseURL || undefined); } catch { return config; }
        if (!/^https?:$/.test(full.protocol) || !routable(full.hostname)) return config;
        config._msHost = full.hostname;
        config._msRoute = routeFor(full.hostname);
        if (!config._msOrigAgents) config._msOrigAgents = { httpAgent: config.httpAgent, httpsAgent: config.httpsAgent, proxy: config.proxy };
        const orig = config._msOrigAgents.httpsAgent;
        const insecure = orig && orig.options && orig.options.rejectUnauthorized === false;
        config.httpAgent = httpAgent;
        config.httpsAgent = insecure ? httpsAgentInsecure : httpsAgent;
        config.proxy = false;
        return config;
    });
    // The route the request used refused it: mark it and send the request
    // again, which now takes the next route (Proton VPN, then the own IP).
    // Null when no other route may carry the site.
    const reroute = (config, reason) => {
        const ctx = routeCtx.getStore();
        if (ctx && ctx.keepOwnIpLast && lastPrivateRoute(config._msHost, config._msRoute)) return null;
        noteBlocked(config._msHost, reason, config._msRoute);
        const next = routeFor(config._msHost);
        if (next === config._msRoute || next === 'refused') return null;
        return axios.request({ ...config, _msRetries: (config._msRetries || 0) + 1 });
    };
    const canReroute = c => c && isPrivateRoute(c._msRoute) && (c._msRetries || 0) < 2;
    axios.interceptors.response.use(resp => {
        const c = resp && resp.config;
        if (canReroute(c) && (BLOCK_STATUSES.has(resp.status) || looksBlockedBody(resp.data))) {
            const again = reroute(c, BLOCK_STATUSES.has(resp.status) ? `HTTP ${resp.status}` : 'challenge page');
            if (again) return again;
        }
        return resp;
    }, err => {
        const c = err && err.config;
        if (canReroute(c)) {
            const st = err.response && err.response.status;
            if (st ? BLOCK_STATUSES.has(st) : /Tor |Proton |ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|timeout|ECONNABORTED/i.test(`${err.code} ${err.message}`)) {
                const again = reroute(c, st ? `HTTP ${st}` : (err.code || err.message || 'error'));
                if (again) return again;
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
        const h = hostOfUrl(u.searchParams.get('url') || '');
        if (u.searchParams.get('keepOwnIp') && h && lastPrivateRoute(h, lastRouteFor(h, Date.now() - 10 * 60000) || routeFor(h))) return res.end(JSON.stringify({ ok: true, changed: false, kept: true }));
        const changed = noteBlocked(u.searchParams.get('url') || u.searchParams.get('host') || '', u.searchParams.get('reason') || 'blocked', u.searchParams.get('route') || undefined);
        return res.end(JSON.stringify({ ok: true, changed }));
    }
    if (u.pathname === '/__route/route') {
        return res.end(JSON.stringify({ route: routeFor(u.searchParams.get('host') || '') }));
    }
    if (u.pathname === '/__route/status') return res.end(JSON.stringify(status()));
    res.statusCode = 404; res.end('{}');
}

// Readers on the shared port do not say which page they are on: a check server
// belongs to the page asked for last.
let sharedPage = { host: '', at: 0 };
function pageOf(host, page) {
    if (page) return page;
    if (CHECK_HOST_RE.test(siteOf(host))) return Date.now() - sharedPage.at < 20000 ? sharedPage.host : '';
    sharedPage = { host, at: Date.now() };
    return '';
}

// A proxy address of its own per site, so that a browser page's requests can be
// told apart from those of the pages open next to it.
const pageProxies = new Map();    // site -> { server, url, used }
function proxyFor(url) {
    const page = hostOfUrl(url);
    const site = siteOf(page);
    if (!server || !routable(page)) return Promise.resolve(PROXY_URL);
    const now = Date.now();
    for (const [k, e] of pageProxies) if (k !== site && now - e.used > 10 * 60000) { pageProxies.delete(k); e.ready.then(() => e.server.close(), () => {}); }
    let e = pageProxies.get(site);
    if (!e) {
        const srv = http.createServer((q, s) => onProxyRequest(q, s, page));
        srv.on('connect', (q, c, h) => { e.used = Date.now(); onProxyConnect(q, c, h, page); });
        srv.on('clientError', (_, sock) => { try { sock.destroy(); } catch (_) {} });
        e = { server: srv, used: now, ready: new Promise((ok, no) => { srv.once('error', no); srv.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${srv.address().port}`)); }) };
        srv.unref();
        pageProxies.set(site, e);
    }
    e.used = now;
    return e.ready.catch(() => { pageProxies.delete(site); return PROXY_URL; });
}

async function onProxyRequest(req, res, page = '') {
    if (!/^https?:\/\//i.test(req.url || '')) return controlRequest(req, res);
    let target;
    try { target = new URL(req.url); } catch { res.writeHead(400); return res.end('bad url'); }
    const headers = { ...req.headers };
    delete headers['proxy-connection']; delete headers['proxy-authorization'];
    const preq = http.request({
        host: target.hostname, port: target.port || 80, method: req.method,
        path: target.pathname + target.search, headers,
        createConnection: (opts, cb) => { connect(target.hostname, Number(target.port) || 80, { via: 'proxy', addressGuard, page: pageOf(target.hostname, page) }).then(({ socket }) => cb(null, socket), cb); },
    }, pres => {
        res.writeHead(pres.statusCode || 502, pres.headers);
        // Cut off before the end: cut the client off too, or it waits for the rest.
        pres.once('close', () => { if (!pres.complete) res.destroy(); });
        pres.pipe(res);
    });
    res.once('close', () => { if (!res.writableFinished) preq.destroy(); });
    // The site could not be reached on any route. This 502 is ours, not the
    // site's: the header lets callers say "could not connect" instead of
    // reporting an HTTP 502 the site never sent.
    preq.on('error', e => {
        if (res.headersSent) return res.destroy();
        try {
            const why = String(e.message || 'connection failed').replace(/[\r\n]+/g, ' ').slice(0, 200);
            res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', [ROUTE_ERROR_HEADER]: why });
            res.end(`Could not connect to ${target.hostname}: ${why}`);
        } catch (_) {}
    });
    req.pipe(preq);
}

async function onProxyConnect(req, client, head, page = '') {
    const [h, p] = String(req.url || '').split(':');
    client.on('error', () => {});
    try {
        const { socket } = await connect(h, parseInt(p || '443', 10), { via: 'proxy', addressGuard, page: pageOf(h, page) });
        // The client left while the route was being opened: nobody would close the tunnel.
        if (client.destroyed) return socket.destroy();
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
    server = http.createServer((q, s) => onProxyRequest(q, s));
    server.on('connect', (q, c, h) => onProxyConnect(q, c, h));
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

// While its relays are unreachable Tor repeats the same few warnings with other
// counts and relay names, hundreds of lines an hour. Each kind is logged once,
// then counted and summed up once per window.
const TOR_WARN_WINDOW_MS = parseInt(process.env.TOR_WARN_WINDOW_MS || String(30 * 60 * 1000), 10);
const torWarnings = new Map();    // kind -> { n, last }
function logTorWarning(text) {
    if (/\d+ connections have failed:\s*$/.test(text)) return;        // heading of the "died in state" lines
    const kind = text.replace(/\(.*$/, '').replace(/\d+/g, 'N').trim();
    const seen = torWarnings.get(kind);
    if (seen) { seen.n++; seen.last = text; return; }
    log(`tor: ${text}`);
    const e = { n: 0, last: text };
    torWarnings.set(kind, e);
    setTimeout(() => {
        torWarnings.delete(kind);
        if (e.n) log(`tor: repeated ${e.n} more time${e.n === 1 ? '' : 's'} in ${Math.round(TOR_WARN_WINDOW_MS / 60000)} min, last: ${e.last}`);
    }, TOR_WARN_WINDOW_MS).unref();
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
        // Port checks and reads of IP-address URLs hand Tor a bare address on purpose.
        if (/\[(warn|err)\]/.test(line) && !/running Tor as root|giving Tor only an IP address/.test(line)) logTorWarning(torLastLine);
    };
    let pending = '';
    const feed = d => { pending += d.toString(); const parts = pending.split('\n'); pending = parts.pop(); parts.forEach(onLine); };
    proc.stdout.on('data', feed);
    proc.stderr.on('data', feed);
    proc.on('error', e => {                                           // could not be started ('exit' does not follow)
        if (torProc !== proc) return;
        torProc = null;
        torLastLine = `tor: ${e.message}`; log(torLastLine);
        if (torWanted) setTimeout(startTor, 60000).unref();
    });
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
    for (const [k, set] of [...liveTor.entries()]) {
        if (!k.startsWith('tor|')) continue;
        for (const s of set) { try { s.destroy(); } catch (_) {} }
        liveTor.delete(k);
    }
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

function init({ dataDir: dir, mode: m, tor, proton, directFallback: fb } = {}) {
    dataDir = dir || dataDir;
    try { protonVpn.init({ dataDir }); } catch (e) { log(`Proton VPN setup not loaded: ${e.message}`); }
    startProxy();
    if (tor === undefined && proton === undefined && fb === undefined) setMode(m || mode);
    else configure({ tor: tor === undefined ? torOn : tor, proton, directFallback: fb });
}

/** Set the three switches. Anything left undefined keeps its value. */
function configure({ tor, proton, directFallback: fb } = {}) {
    const before = `${torOn}|${protonOn}|${directFallback}`;
    if (tor !== undefined) torOn = !!tor;
    if (proton !== undefined) protonOn = !!proton;
    if (fb !== undefined) directFallback = !!fb;
    mode = computeMode();
    if (!torOn) { if (torProc) log('Tor turned off'); stopTor(); }
    else { torWanted = true; startTor(); }
    try { protonVpn.setWanted(protonOn); } catch (e) { log(`Proton VPN: ${e.message}`); }
    if (before !== `${torOn}|${protonOn}|${directFallback}`) {
        const chain = [...privateRoutes().map(r => ROUTE_LABEL[r]), ...(directFallback || !privateRoutes().length ? [ROUTE_LABEL.direct] : [])];
        log(`route order → ${chain.join(' → ')}`);
    }
    return settings();
}

/** The older single setting: hybrid = Tor + own-IP fallback, tor = Tor only, direct = Tor off. */
function setMode(m) {
    const next = normalizeMode(m);
    configure(next === 'direct' ? { tor: false } : { tor: true, directFallback: next === 'hybrid' });
    return mode;
}

function getMode() { return mode; }
function settings() { return { tor: torOn, proton: protonOn, directFallback, mode }; }

function status() {
    const now = Date.now();
    const refused = [...torRefused.values()].filter(e => e.until > now)
        .map(e => ({ site: e.site, route: e.route, reason: e.reason, kind: e.kind, since: e.at, until: e.until }))
        .sort((a, b) => b.since - a.since);
    const order = [...privateRoutes(), ...(directFallback || !privateRoutes().length ? ['direct'] : [])];
    return {
        mode,
        order,
        directFallback,
        tor: {
            enabled: torOn,
            installed: !!torBinary(), running: !!torProc, ready: torReady, bootstrap: torProgress,
            lastLine: torLastLine, socks: `127.0.0.1:${SOCKS_PORT}`, exitNodes: EXIT_NODES || 'any',
            exitIp: exitIp && exitIp.ip, exitIsTor: exitIp ? exitIp.isTor : null, exitCheckedAt: exitCheckedAt || null,
        },
        proton: { ...protonVpn.status(), enabled: protonOn },
        proxy: PROXY_URL,
        noFallback: noFallback.entries.slice(),
        stats: { ...stats },
        refused: refused.slice(0, 100),
        recent: recent.slice(-60).reverse(),
    };
}

/** Clear the fallback list (sites start again from the first route). */
function clearRefused(site) {
    if (!site) return torRefused.clear();
    for (const r of ['tor', 'proton']) torRefused.delete(rkey(r, site));
}

module.exports = {
    init, setMode, getMode, configure, withRouteContext, ROUTE_ERROR_HEADER, settings, status, clearRefused, checkExitIp, isPrivateRoute, ROUTE_LABEL, protonVpn,
    routeFor, routesFor: plan, proxyFor, CHECK_HOST_RE, connectVia, noteSlow, privateRoutes, routeReady, waitForRoute, isPrivateIp, isDirectHost, routable, isPublicHost, mappedV4, noteBlocked, noteBlockedAsync, lastRouteFor, hostsSince, setNoFallback, isNoFallbackHost, parseNoFallbackEntry, summarize, connect,
    installAxios, httpAgent, httpsAgent, PROXY_URL, PROXY_PORT, BLOCK_STATUSES, siteOf, hostOfUrl,
    get directFallback() { return directFallback; },
    _internals: { planFor, record, controlRequest, lastPrivateRoute, plan, setTorReadyForTest: (v) => { torReady = !!v; }, setSwitchesForTest: (t, p, f) => { torOn = !!t; protonOn = !!p; directFallback = !!f; mode = computeMode(); } },
};
