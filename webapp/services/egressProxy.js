// Egress proxy — per-tool HTTPS allowlist enforcement.
//
// Tools declare their network policy:
//   'none'      — container launched with --network=none (no DNS, no routes)
//   'allowlist' — container gets HTTP_PROXY/HTTPS_PROXY pointing here with
//                 a unique per-invocation token. The proxy checks the token
//                 against an in-memory grants table, forwards to the
//                 declared hostnames, and rejects everything else.
//   'open'      — container gets normal bridge networking. Rare; only for
//                 trusted tools the operator explicitly marks open.
//
// The proxy speaks two protocols:
//   - HTTPS via the CONNECT method (hostname is exposed in plain text in
//     the CONNECT line; we decide allow/deny there, then blindly pipe
//     bytes if allowed — we do NOT MITM TLS)
//   - HTTP forward-proxy (first line is "GET http://host/path HTTP/1.1";
//     we parse the absolute URL, decide, then forward)
//
// A grant is keyed by an opaque random token that we hand to the tool
// container via Proxy-Authorization: Bearer <token>. Grants have a TTL so
// stale containers (crashed, orphaned) can't reuse credentials.

const http = require('http');
const net = require('net');
const url = require('url');
const crypto = require('crypto');
const dns = require('dns');
const dnsPromises = dns.promises;

// ---------------------------------------------------------------------------
// Private-network blocking — defense against the sandbox calling internal
// services (Docker bridge IPs, host-only nets, loopback, link-local, etc).
// Applied to every request regardless of allowlist tightness; the model
// should never reach the host's intranet via this proxy.
//
// An admin can opt INTO internal access via the Apps tab toggle
// (allowInternalNetwork). When on, the private-network block below is relaxed
// for THIS proxy too — EXCEPT the cloud-metadata range (169.254.0.0/16), which
// stays blocked unconditionally (credential-theft floor). Default: off.
// ---------------------------------------------------------------------------

let allowInternal = false;
function setAllowInternal(v) { allowInternal = !!v; }

/** The IPv4 address an IPv6 one stands for: mapped (::ffff:a.b.c.d or its hex form) or NAT64 (64:ff9b::). */
function embeddedV4(addr) {
    return require('./webRoute').mappedV4(String(addr).replace(/^64:ff9b::(?=.)/i, '::ffff:'));
}

// Cloud-metadata / link-local floor — 169.254.0.0/16 (and its v4-mapped v6
// form). NEVER reachable, even when allowInternal is on.
function isMetadataIp(addr) {
    if (net.isIP(addr) === 4) {
        const p = addr.split('.').map(Number);
        return p[0] === 169 && p[1] === 254;
    }
    if (net.isIP(addr) === 6) {
        const v4 = embeddedV4(addr);
        if (v4) return isMetadataIp(v4);
    }
    return false;
}

function isPrivateOrLocalIp(addr) {
    if (!addr) return true;
    if (net.isIP(addr) === 4) {
        const p = addr.split('.').map(Number);
        if (p.some(n => Number.isNaN(n))) return true;
        if (p[0] === 0)  return true;                              // 0.0.0.0/8
        if (p[0] === 10) return true;                              // 10/8
        if (p[0] === 127) return true;                             // 127/8 loopback
        if (p[0] === 169 && p[1] === 254) return true;             // 169.254/16 link-local
        if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true; // 172.16/12
        if (p[0] === 192 && p[1] === 168) return true;             // 192.168/16
        if (p[0] === 192 && p[1] === 0 && p[2] === 0) return true; // 192.0.0/24 IETF
        if (p[0] === 192 && p[1] === 0 && p[2] === 2) return true; // 192.0.2/24 TEST-NET-1
        if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return true; // 198.18/15 benchmark
        if (p[0] === 198 && p[1] === 51 && p[2] === 100) return true; // TEST-NET-2
        if (p[0] === 203 && p[1] === 0 && p[2] === 113) return true;  // TEST-NET-3
        if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // 100.64/10 CGNAT
        if (p[0] >= 224) return true;                              // 224+ multicast / reserved
        return false;
    }
    if (net.isIP(addr) === 6) {
        const lower = addr.toLowerCase();
        if (lower === '::1' || lower === '::') return true;
        if (/^fe[89a-f][0-9a-f]:/.test(lower)) return true;          // fe80::/10 link-local, fec0::/10 site-local
        if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true;          // fc00::/7 ULA
        if (lower.startsWith('ff')) return true;                     // ff00::/8 multicast
        const v4 = embeddedV4(lower);
        if (v4) return isPrivateOrLocalIp(v4);
        return false;
    }
    return true; // unknown format = treat as private
}

function isInternalLookingHost(host) {
    host = String(host || '').toLowerCase().trim();
    if (!host) return true;
    // Single-label hostnames map to Docker-internal services ("webapp",
    // "chat", or arbitrary user containers); no public DNS root for them.
    if (!host.includes('.')) return true;
    // Reserved/internal TLDs that should never leak out.
    if (/\.(local|internal|localhost|home|lan|corp|intranet|alt|home\.arpa)$/i.test(host)) return true;
    return false;
}

/** Resolve `host` and return true only if the destination is permitted.
 *  By default that means every resolved address must be publicly routable.
 *  When the admin has enabled allowInternal, private/internal addresses are
 *  permitted too — EXCEPT the metadata range (isMetadataIp), which is always
 *  denied. Literal IPs are checked directly; DNS failures deny by default. */
async function resolvesPublicly(host) {
    host = String(host || '').toLowerCase().trim();
    if (!host) return false;
    if (net.isIP(host)) {
        if (isMetadataIp(host)) return false;          // metadata floor — always blocked
        if (allowInternal) return true;                // admin opted into internal access
        return !isPrivateOrLocalIp(host);
    }
    // Single-label / reserved-TLD hosts are internal-only; permit when the
    // admin opted in, otherwise deny.
    if (!allowInternal && isInternalLookingHost(host)) return false;
    // A host that leaves through Tor or Proton VPN is resolved at the far end
    // of that tunnel, where this network's private addresses do not exist —
    // looking it up here first would only tell the local resolver which site
    // is about to be visited. Should the connection fall back to this host's
    // own address, addressAllowed() is applied to the addresses it then uses.
    if (leavesPrivately(host)) return true;
    try {
        const addrs = await dnsPromises.lookup(host, { all: true, verbatim: true });
        if (!addrs || addrs.length === 0) return false;
        for (const a of addrs) {
            if (isMetadataIp(a.address)) return false;             // metadata floor
            if (!allowInternal && isPrivateOrLocalIp(a.address)) return false;
        }
        return true;
    } catch {
        return false;
    }
}

/** Does the web routing send this host out through Tor or Proton VPN first? */
function leavesPrivately(host) {
    try {
        const webRoute = require('./webRoute');
        return webRoute.isPrivateRoute(webRoute.routeFor(host));
    } catch (_) { return false; }
}

/** The rule for an address a sandbox connection may use from this host. */
function addressAllowed(ip) {
    if (isMetadataIp(ip)) return false;
    return allowInternal || !isPrivateOrLocalIp(ip);
}

/** True when `host` is a private/internal (non-metadata) destination.
 *  Used ONLY when the admin has opted into internal access, to let a
 *  narrow-allowlist tool (git_clone_shallow, web_search, …) reach an
 *  INTERNAL host that isn't on its per-tool allowlist — the whole point of
 *  the toggle is "let tools reach the intranet." A single-label / reserved-TLD
 *  host is internal by definition. A DNS host is treated as internal only when
 *  EVERY resolved address is private and none is metadata — a host that
 *  resolves to a mix of public + private addresses is NOT trusted as internal
 *  (defense against a rebinding trick that smuggles a public target past the
 *  allowlist). Metadata never counts as internal (it has its own floor). */
async function isInternalDestination(host) {
    host = String(host || '').toLowerCase().trim();
    if (!host) return false;
    if (net.isIP(host)) {
        if (isMetadataIp(host)) return false;
        return isPrivateOrLocalIp(host);
    }
    if (isInternalLookingHost(host)) return true;
    // A name that exists on the public internet is not an intranet host. Ask
    // through the routed lookup (Tor / Proton VPN) first, so a public site an
    // off-allowlist tool asked for is not shown to the local resolver; only a
    // name the public internet does not know is then asked locally.
    if (leavesPrivately(host)) {
        try {
            const pub = await require('./routedDns').lookup(host);
            if (pub.addresses.some(a => !isPrivateOrLocalIp(a.address))) return false;
        } catch (e) {
            if (e && e.code === 'ENOROUTE') return false;       // never looked up from here
        }
        try { if (require('./webRoute').isNoFallbackHost(host)) return false; } catch (_) {}
    }
    try {
        const addrs = await dnsPromises.lookup(host, { all: true, verbatim: true });
        if (!addrs || addrs.length === 0) return false;
        return addrs.every(a => !isMetadataIp(a.address) && isPrivateOrLocalIp(a.address));
    } catch {
        return false;
    }
}

/** Allowlist gate with the internal-access carve-out folded in. A host passes
 *  if it matches the tool's per-tool allowlist, OR — when the admin has enabled
 *  internal access — if it's a private/internal destination (so narrow-allowlist
 *  tools can reach the intranet, exactly what the toggle promises). Public
 *  off-allowlist hosts remain blocked either way; the metadata floor is enforced
 *  separately by the resolvesPublicly() check that follows every call site. */
async function hostPermitted(host, allow) {
    if (hostMatches(host, allow)) return true;
    if (allowInternal && await isInternalDestination(host)) return true;
    return false;
}

const PROXY_PORT = parseInt(process.env.EGRESS_PROXY_PORT || '3180', 10);

// grants: token -> { allow:Set<string>, expiresAt:number, toolName, userId, ip }
const grants = new Map();
// grantsByIp: sandbox container bridge IP -> token. Lets us authenticate
// clients that don't forward proxy URL userinfo on CONNECT (Python
// urllib/urllib3/pip — every CONNECT lands as 407 even when HTTPS_PROXY
// has the creds in the URL). The sandbox bridge network is itself the
// security boundary: only sandbox containers can reach this listener,
// each gets a unique IP, and the bound grant carries the same per-tool
// allowlist + private-network blocking as the token path.
const grantsByIp = new Map();
const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes — longer than any tool

// Stats for debugging / future dashboards.
const stats = {
    granted: 0,
    revoked: 0,
    allowed: 0,
    rejectedNoToken: 0,
    rejectedBadToken: 0,
    rejectedExpired: 0,
    rejectedNotOnAllowlist: 0,
    rejectedPrivateHost: 0,
    allowedByIp: 0,
};

// ---------------------------------------------------------------------------
// Grant API — called by the tool runner when spawning a container
// ---------------------------------------------------------------------------

function issueGrant({ allowlist, toolName, userId, ttlMs = DEFAULT_TTL_MS }) {
    const token = crypto.randomBytes(24).toString('base64url');
    const allow = new Set((allowlist || []).map(d => String(d).toLowerCase().trim()).filter(Boolean));
    grants.set(token, {
        allow,
        expiresAt: Date.now() + ttlMs,
        toolName: toolName || 'unknown',
        userId: userId || null,
        // Traffic of this run: the sandbox reads it to tell a run that is
        // still receiving data from one that is stuck.
        bytesIn: 0, bytesOut: 0, lastDataAt: 0, streams: 0, slowHandover: null,
    });
    stats.granted++;
    return token;
}

// A site's check server goes the way of the page it belongs to: in a browser
// agent's run that is the site opened last (see webRoute.planFor).
function pageOfGrant(grant, host) {
    if (!require('./webRoute').CHECK_HOST_RE.test(host)) { grant.page = { host, at: Date.now() }; return ''; }
    return grant.page && Date.now() - grant.page.at < 30000 ? grant.page.host : '';
}

/** What has moved through the proxy for this grant: { bytesIn, bytesOut, lastDataAt, streams } or null. */
function grantActivity(token) {
    const g = grants.get(token);
    if (!g) return null;
    return { bytesIn: g.bytesIn, bytesOut: g.bytesOut, lastDataAt: g.lastDataAt, streams: g.streams, slowHandover: g.slowHandover };
}

/** Keep a grant valid for at least `ms` more (a run that was given more time). */
function extendGrant(token, ms) {
    const g = grants.get(token);
    if (g) g.expiresAt = Math.max(g.expiresAt, Date.now() + ms);
}

// A bulk transfer that crawls on one private route while another one is
// connected is moved over: the tunnel is closed, the site is remembered as
// slow on that route, and the tool's request is made again (server.js re-runs
// a skill whose connection was dropped this way). Only ever from one private
// route to the next, never to this host's own address, and not for the
// browser agent (a page in mid-load cannot simply be started again).
const SLOW_AFTER_MS = parseInt(process.env.EGRESS_SLOW_AFTER_MS || '15000', 10);
const SLOW_MIN_BYTES = parseInt(process.env.EGRESS_SLOW_MIN_BYTES || String(256 * 1024), 10);
const SLOW_RATE_BPS = parseInt(process.env.EGRESS_SLOW_RATE_BPS || String(150 * 1024), 10);
// A transfer of known size that would finish within this time anyway is left alone.
const SLOW_REMAINING_MS = parseInt(process.env.EGRESS_SLOW_REMAINING_MS || '45000', 10);

/**
 * Per-connection traffic meter. `onData(n, inbound)` is called for every chunk;
 * it returns true once when the transfer should be dropped for a faster route.
 */
function meter(grant, { host, route, contentLength = 0 }) {
    const st = { firstAt: 0, bytes: 0, done: false };
    grant.streams++;
    return {
        onData(n, inbound) {
            const now = Date.now();
            grant.lastDataAt = now;
            if (inbound) grant.bytesIn += n; else { grant.bytesOut += n; return false; }
            if (!st.firstAt) st.firstAt = now;
            st.bytes += n;
            if (st.done || SLOW_RATE_BPS <= 0 || route === 'direct' || grant.toolName === 'browser_agent') return false;
            const ms = now - st.firstAt;
            if (ms < SLOW_AFTER_MS || st.bytes < SLOW_MIN_BYTES) return false;
            const rate = st.bytes / (ms / 1000);
            if (rate >= SLOW_RATE_BPS) return false;
            // A known size that is nearly complete is left to finish.
            if (contentLength > 0 && ((contentLength - st.bytes) / rate) * 1000 < SLOW_REMAINING_MS) return false;
            st.done = true;                                           // one decision per connection
            let moved = false;
            try { moved = require('./webRoute').noteSlow(host, route, `${Math.round(rate / 1024)} KB/s`); } catch (_) {}
            if (moved) grant.slowHandover = { host, route, rate: Math.round(rate), at: now };
            return moved;
        },
        close() { grant.streams = Math.max(0, grant.streams - 1); },
    };
}

function revokeGrant(token) {
    const g = grants.get(token);
    if (g && g.ip && grantsByIp.get(g.ip) === token) grantsByIp.delete(g.ip);
    if (grants.delete(token)) stats.revoked++;
}

/** Bind an issued grant to the sandbox container's bridge IP. The proxy
 *  will then accept requests from that IP without requiring
 *  Proxy-Authorization (lets pip / urllib / requests work — they don't
 *  forward proxy URL userinfo on CONNECT). Idempotent; called from
 *  sandboxRunner once `container.inspect()` returns the network settings. */
function bindGrantToIp(token, ip) {
    if (!token || !ip) return;
    const g = grants.get(token);
    if (!g) return;
    // If a previous grant was bound to this IP (orphaned, not yet swept),
    // overwrite — the new container is the legitimate owner.
    g.ip = ip;
    grantsByIp.set(ip, token);
}

function normalizeRemoteAddr(addr) {
    if (!addr) return '';
    // strip IPv4-mapped IPv6 prefix; bridge networks deliver as ::ffff:172.x.x.x
    return String(addr).replace(/^::ffff:/i, '');
}

/** Resolve the grant for a request: prefer Proxy-Authorization (curl,
 *  git, wget — clients that forward URL userinfo); fall back to source-IP
 *  binding for clients that don't (Python's urllib stack). Either path
 *  yields the same grant object, so allowlist + private-network checks
 *  are identical from there on. */
function resolveGrant(req, remoteAddr) {
    const tok = extractToken(req);
    if (tok) {
        const c = checkGrant(tok);
        if (c.ok) return { ok: true, grant: c.grant, via: 'token', token: tok };
        // If the header was present but invalid/expired, fall through to
        // the IP path — a stale Proxy-Authorization shouldn't lock out a
        // request that would otherwise succeed by source IP.
    }
    const ip = normalizeRemoteAddr(remoteAddr);
    if (ip && grantsByIp.has(ip)) {
        const ipTok = grantsByIp.get(ip);
        const c = checkGrant(ipTok);
        if (c.ok) {
            stats.allowedByIp++;
            return { ok: true, grant: c.grant, via: 'ip', token: ipTok };
        }
        // Expired/cleared — drop the IP binding so we don't keep checking it.
        grantsByIp.delete(ip);
    }
    if (tok) return { ok: false, reason: 'bad_token' };
    return { ok: false, reason: 'no_token' };
}

/** Return true if `host` (case-insensitive) matches any pattern on allowlist.
 *  Patterns may be exact ("example.com"), subdomain wildcards
 *  ("*.example.com" which matches foo.example.com, a.b.example.com), or
 *  the bare wildcard "*" (any public host — private/internal IPs still
 *  blocked by the resolvesPublicly check applied separately). */
function hostMatches(host, allow) {
    host = String(host).toLowerCase();
    if (allow.has('*')) return true;
    if (allow.has(host)) return true;
    for (const pat of allow) {
        if (pat.startsWith('*.')) {
            const suffix = pat.slice(1); // ".example.com"
            if (host.endsWith(suffix)) return true;
        }
    }
    return false;
}

function extractToken(req) {
    const hdr = req.headers['proxy-authorization'];
    if (!hdr || typeof hdr !== 'string') return null;
    // Preferred form — skills that control their own HTTP client (Python
    // `requests`, Node `https`) attach Bearer explicitly.
    const bearer = hdr.match(/^Bearer\s+(.+)$/i);
    if (bearer) return bearer[1].trim();
    // Fallback: Basic auth from the proxy URL (git, curl, wget, and any
    // HTTP client that reads HTTPS_PROXY will encode as Basic). Accept
    // the token as either username or password — callers use
    //   HTTPS_PROXY=http://TOKEN@host:port          (user form)
    //   HTTPS_PROXY=http://:TOKEN@host:port         (password form)
    const basic = hdr.match(/^Basic\s+(.+)$/i);
    if (basic) {
        try {
            const decoded = Buffer.from(basic[1].trim(), 'base64').toString('utf8');
            const idx = decoded.indexOf(':');
            if (idx < 0) return decoded.trim() || null;
            const user = decoded.slice(0, idx);
            const pass = decoded.slice(idx + 1);
            return (pass || user || '').trim() || null;
        } catch {
            return null;
        }
    }
    return null;
}

function checkGrant(token) {
    if (!token) return { ok: false, reason: 'no_token' };
    const g = grants.get(token);
    if (!g) return { ok: false, reason: 'bad_token' };
    if (g.expiresAt < Date.now()) {
        grants.delete(token);
        return { ok: false, reason: 'expired' };
    }
    return { ok: true, grant: g };
}

function deny(res, status, reason, detail) {
    try {
        res.writeHead(status, { 'Content-Type': 'text/plain', 'Connection': 'close' });
        res.end(`egress proxy: ${reason}${detail ? ' (' + detail + ')' : ''}\n`);
    } catch (_) { /* client gone */ }
}

// ---------------------------------------------------------------------------
// HTTP forward-proxy handler (plain HTTP)
// ---------------------------------------------------------------------------

async function onHttpRequest(req, res) {
    // Only absolute-form URLs are valid forward-proxy requests.
    let target;
    try { target = new url.URL(req.url); } catch { /* relative */ }
    if (!target || !target.host) {
        return deny(res, 400, 'bad_request', 'expected absolute URL');
    }

    const check = resolveGrant(req, req.socket && req.socket.remoteAddress);
    if (!check.ok) {
        stats[`rejected${check.reason === 'no_token' ? 'NoToken'
               : check.reason === 'bad_token' ? 'BadToken'
               : 'Expired'}`]++;
        return deny(res, 407, 'denied', check.reason);
    }
    const hostname = target.hostname;
    if (!(await hostPermitted(hostname, check.grant.allow))) {
        stats.rejectedNotOnAllowlist++;
        return deny(res, 403, 'denied', `${hostname} not on allowlist`);
    }
    // Block private/internal targets (Docker-bridge IPs, RFC1918, link-local,
    // single-label hostnames, .local/.internal). Applies even on narrow
    // allowlists — defense in depth against DNS-rebinding or operator typos.
    if (!(await resolvesPublicly(hostname))) {
        stats.rejectedPrivateHost++;
        return deny(res, 403, 'denied', `${hostname} resolves to a private/internal address`);
    }

    if (req.socket.destroyed) return;                // the client left during the checks above

    // Strip Proxy-Authorization before forwarding.
    const headers = { ...req.headers };
    delete headers['proxy-authorization'];
    delete headers['proxy-connection'];

    const options = {
        host: hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        method: req.method,
        path: target.pathname + target.search,
        headers,
        // Tor first / this host's IP as fallback (services/webRoute.js).
        createConnection: (opts, cb) => {
            require('./webRoute').connect(hostname, Number(target.port) || 80, { via: 'egress', addressGuard: addressAllowed })
                .then(({ socket, route }) => { usedRoute = route; cb(null, socket); }, cb);
        },
    };

    stats.allowed++;
    let usedRoute = 'direct';
    let m = null;
    const proxyReq = http.request(options, proxyRes => {
        m = meter(check.grant, { host: hostname, route: usedRoute, contentLength: parseInt(proxyRes.headers['content-length'], 10) || 0 });
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.on('data', (c) => {
            if (m.onData(c.length, true)) { proxyReq.destroy(); res.destroy(); }
        });
        // Cut off before the end: cut the client off too, or it waits for the rest.
        proxyRes.once('close', () => { m.close(); if (!proxyRes.complete) res.destroy(); });
        proxyRes.pipe(res);
    });
    proxyReq.on('error', err => {
        if (res.headersSent) return res.destroy();
        deny(res, 502, 'upstream_error', err.message);
    });
    res.once('close', () => { if (!res.writableFinished) proxyReq.destroy(); });
    req.on('data', (c) => { check.grant.bytesOut += c.length; check.grant.lastDataAt = Date.now(); });
    req.pipe(proxyReq);
}

// ---------------------------------------------------------------------------
// HTTPS CONNECT handler (tunnel)
// ---------------------------------------------------------------------------

async function onConnect(req, clientSocket, head) {
    // Node takes its own error handler off the socket before 'connect': a
    // client that resets during the awaits below would be an uncaught error.
    clientSocket.on('error', () => clientSocket.destroy());
    const check = resolveGrant(req, clientSocket && clientSocket.remoteAddress);
    if (!check.ok) {
        stats[`rejected${check.reason === 'no_token' ? 'NoToken'
               : check.reason === 'bad_token' ? 'BadToken'
               : 'Expired'}`]++;
        // Include Proxy-Authenticate so clients (git, curl, wget) retry
        // with Basic creds pulled from the proxy URL. Without this they
        // give up immediately and never send Proxy-Authorization.
        clientSocket.write(
            'HTTP/1.1 407 Proxy Authentication Required\r\n' +
            'Proxy-Authenticate: Basic realm="sandbox-egress"\r\n' +
            'Connection: close\r\n\r\n',
        );
        clientSocket.destroy();
        return;
    }
    const [rawHost, rawPort] = String(req.url || '').split(':');
    const hostname = (rawHost || '').toLowerCase();
    const port = parseInt(rawPort || '443', 10);
    if (!hostname) {
        clientSocket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        clientSocket.destroy();
        return;
    }
    if (!(await hostPermitted(hostname, check.grant.allow))) {
        stats.rejectedNotOnAllowlist++;
        clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        clientSocket.destroy();
        return;
    }
    // Resolve + private-network check. Done after the allowlist check so
    // a narrow allowlist still gets the protection (defense in depth) and
    // before we open a socket to the target — never even establish a TCP
    // connection to a private IP.
    if (!(await resolvesPublicly(hostname))) {
        stats.rejectedPrivateHost++;
        clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n' +
            `egress proxy: ${hostname} resolves to a private/internal address\n`);
        clientSocket.destroy();
        return;
    }
    stats.allowed++;
    // Tor first / this host's IP as fallback (services/webRoute.js).
    let upstream, usedRoute = 'direct';
    try {
        ({ socket: upstream, route: usedRoute } = await require('./webRoute').connect(hostname, port, { via: 'egress', addressGuard: addressAllowed, page: pageOfGrant(check.grant, hostname) }));
    } catch (err) {
        try { clientSocket.write(`HTTP/1.1 502 Bad Gateway\r\n\r\n${err.message}`); } catch (_) {}
        clientSocket.destroy();
        return;
    }
    // The client left while the route was being opened: nobody would close the tunnel.
    if (clientSocket.destroyed) { upstream.destroy(); return; }
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) upstream.write(head);
    const m = meter(check.grant, { host: hostname, route: usedRoute });
    upstream.on('data', (c) => {
        if (m.onData(c.length, true)) { upstream.destroy(); clientSocket.destroy(); }
    });
    clientSocket.on('data', (c) => { m.onData(c.length, false); });
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
    upstream.on('error', () => clientSocket.destroy());
    upstream.on('close', () => { m.close(); clientSocket.destroy(); });
    clientSocket.on('close', () => upstream.destroy());
}

// ---------------------------------------------------------------------------
// Server lifecycle
// ---------------------------------------------------------------------------

let server = null;

function start() {
    if (server) return server;
    server = http.createServer(onHttpRequest);
    server.on('connect', onConnect);
    server.listen(PROXY_PORT, '0.0.0.0', () => {
        console.log(`[egressProxy] listening on 0.0.0.0:${PROXY_PORT}`);
    });

    // Periodically sweep expired grants so the map doesn't leak on long
    // uptimes where some tool runs never clean up (crashes, timeouts).
    setInterval(() => {
        const now = Date.now();
        for (const [tok, g] of grants) {
            if (g.expiresAt < now) {
                if (g.ip && grantsByIp.get(g.ip) === tok) grantsByIp.delete(g.ip);
                grants.delete(tok);
            }
        }
    }, 60_000).unref();

    return server;
}

function getStats() {
    return {
        ...stats,
        activeGrants: grants.size,
        ipBoundGrants: grantsByIp.size,
        listening: !!server,
        port: PROXY_PORT,
    };
}

module.exports = {
    start,
    setAllowInternal,       // admin toggle: relax private-network block (metadata still blocked)
    issueGrant,
    revokeGrant,
    bindGrantToIp,
    getStats,
    hostMatches,            // exported for tests
    hostPermitted,          // exported for tests — allowlist + internal carve-out
    isPrivateOrLocalIp,     // exported for tests + reuse
    isInternalLookingHost,  // exported for tests
    isInternalDestination,  // exported for tests
    resolvesPublicly,       // exported for tests
    addressAllowed,
    grantActivity,
    extendGrant,
    PROXY_PORT,
};
