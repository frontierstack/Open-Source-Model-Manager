'use strict';
// Proton VPN as a web route (services/webRoute.js uses it between Tor and this
// host's own IP).
//
// The tunnel is WireGuard in user space: `wireproxy` holds the tunnel and
// offers it as a SOCKS5 port on 127.0.0.1, so only connections that
// webRoute sends there use the VPN — the container's own network is untouched
// and needs no extra privileges.
//
// Two ways to set it up (admin, Apps tab):
//   account  email + password (+ two-factor code): signs in to Proton, registers
//            a WireGuard key on the account and picks a server. The password is
//            used once and never stored; the session and key are kept encrypted.
//   config   a WireGuard configuration downloaded from the Proton account page.
//
// State: <dataDir>/proton-vpn.json (encrypted with utils/encryption, 0600),
// server list cache <dataDir>/proton-servers.json. Neither is in the repo.

const fs = require('fs');
const path = require('path');
const net = require('net');
const tls = require('tls');
const { spawn } = require('child_process');
const api = require('./protonApi');

const SOCKS_PORT = parseInt(process.env.PROTON_SOCKS_PORT || '9160', 10);
const WG_PORT = parseInt(process.env.PROTON_WG_PORT || '51820', 10);
const READY_TIMEOUT_MS = parseInt(process.env.PROTON_READY_TIMEOUT_MS || '25000', 10);
const HEALTH_MS = parseInt(process.env.PROTON_HEALTH_MS || '90000', 10);
const SERVERS_TTL_MS = 24 * 3600 * 1000;
const FEATURE_SECURE_CORE = 1, FEATURE_TOR = 2;

let dataDir = null;
let acct = null;            // decrypted state, see save()
let servers = null;         // { at, list:[{name,country,city,tier,load,features,entryIp,publicKey}] }
let wanted = false;
let proc = null;
let ready = false;
let starting = false;
let startAgain = false;     // the setup changed (or was switched on again) during a start
let lastError = '';
let lastLine = '';
let current = null;         // server in use
let exitIp = null;
let exitCheckedAt = 0;
let connectedAt = 0;
let restarts = 0;
let healthFails = 0;
let healthTimer = null;
let restartTimer = null;
let pendingLogin = null;    // { session, username, at } while a two-factor code is awaited
const badServers = new Map(); // name -> until

function log(msg) { console.log(`[Proton VPN] ${msg}`); }

function enc() { return require('../utils/encryption'); }

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

function stateFile() { return path.join(dataDir || '/tmp', 'proton-vpn.json'); }
function serversFile() { return path.join(dataDir || '/tmp', 'proton-servers.json'); }

function load() {
    acct = null; servers = null;
    try {
        const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
        if (raw && raw.data) acct = JSON.parse(enc().decrypt(raw.data));
    } catch (e) { if (e.code !== 'ENOENT') log(`saved setup could not be read: ${e.message}`); }
    try { servers = JSON.parse(fs.readFileSync(serversFile(), 'utf8')); } catch (_) { /* fetched on demand */ }
}

function save() {
    if (!acct) { try { fs.unlinkSync(stateFile()); } catch (_) {} return; }
    const tmp = stateFile() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, data: enc().encrypt(JSON.stringify(acct)) }), { mode: 0o600 });
    fs.renameSync(tmp, stateFile());
}

function saveServers() {
    try {
        const tmp = serversFile() + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(servers), { mode: 0o600 });
        fs.renameSync(tmp, serversFile());
    } catch (e) { log(`server list not saved: ${e.message}`); }
}

// ---------------------------------------------------------------------------
// Proton API with one token refresh
// ---------------------------------------------------------------------------

async function withSession(fn) {
    if (!acct || !acct.session) throw new api.ProtonError('Not signed in to Proton.');
    try { return await fn(acct.session); }
    catch (e) {
        if (!(e instanceof api.ProtonError) || e.status !== 401) throw e;
        try {
            acct.session = await api.refresh(acct.session);
            acct.needsSignIn = false;
            save();
        } catch (e2) {
            acct.needsSignIn = true; save();
            throw new api.ProtonError('The Proton session has ended. Sign in again.', { status: 401 });
        }
        return fn(acct.session);
    }
}

function trimServers(json) {
    const list = [];
    for (const l of (json.LogicalServers || [])) {
        if (l.Status !== 1) continue;
        const phys = (l.Servers || []).find(s => s.Status === 1 && s.X25519PublicKey && s.EntryIP);
        if (!phys) continue;
        list.push({
            name: l.Name, country: l.ExitCountry, entryCountry: l.EntryCountry, city: l.City || '', tier: l.Tier,
            load: l.Load, features: l.Features || 0, entryIp: phys.EntryIP, publicKey: phys.X25519PublicKey,
        });
    }
    return { at: Date.now(), list };
}

async function refreshServers(force) {
    if (!acct || acct.source !== 'account') return servers;
    if (!force && servers && servers.list && servers.list.length && Date.now() - servers.at < SERVERS_TTL_MS) return servers;
    const json = await withSession(s => api.logicals(s));
    const next = trimServers(json);
    if (next.list.length) { servers = next; saveServers(); log(`server list: ${next.list.length} servers`); }
    return servers;
}

function usableServers() {
    if (!acct || !servers || !servers.list) return [];
    const maxTier = Number.isFinite(acct.maxTier) ? acct.maxTier : 0;
    const now = Date.now();
    return servers.list.filter(s => s.tier <= maxTier
        && !(s.features & (FEATURE_SECURE_CORE | FEATURE_TOR))
        && !(badServers.get(s.name) > now)
        // A free plan may only use the free servers; a paid one skips them (they are crowded).
        && (maxTier === 0 ? s.tier === 0 : s.tier > 0));
}

function pickServer() {
    let list = usableServers();
    const cc = acct && acct.country ? String(acct.country).toUpperCase() : '';
    if (cc) {
        const inCountry = list.filter(s => s.country === cc);
        if (inCountry.length) list = inCountry;
    }
    if (!list.length) return null;
    list = list.slice().sort((a, b) => a.load - b.load);
    const top = list.slice(0, Math.min(4, list.length));
    return top[Math.floor(Math.random() * top.length)];
}

function countries() {
    const counts = new Map();
    for (const s of usableServers()) counts.set(s.country, (counts.get(s.country) || 0) + 1);
    return [...counts.entries()].map(([code, n]) => ({ code, servers: n })).sort((a, b) => a.code.localeCompare(b.code));
}

// ---------------------------------------------------------------------------
// Setup: account sign-in
// ---------------------------------------------------------------------------

async function finishLogin(session, username) {
    const info = await api.vpnInfo(session);
    const vpn = info.VPN || {};
    const key = api.newWireguardKey();
    const deviceName = `Model server ${new Date().toISOString().slice(0, 10)}`;
    let cert, mode = 'persistent';
    try { cert = await api.registerKey(session, { publicKeyPem: key.publicKeyPem, deviceName, persistent: true }); }
    catch (e) {
        mode = 'session';
        cert = await api.registerKey(session, { publicKeyPem: key.publicKeyPem, persistent: false });
    }
    const keep = acct && acct.source === 'account' && acct.username === username ? { country: acct.country } : {};
    acct = {
        source: 'account', username, session,
        plan: vpn.PlanTitle || vpn.PlanName || 'Proton VPN', maxTier: Number.isFinite(vpn.MaxTier) ? vpn.MaxTier : 0,
        key: { privateKey: key.wireguardPrivateKey, publicKeyPem: key.publicKeyPem },
        cert: { mode, deviceName, expires: (cert.ExpirationTime || 0) * 1000, refreshAt: (cert.RefreshTime || 0) * 1000, serial: cert.SerialNumber || '' },
        country: keep.country || '', needsSignIn: false, savedAt: Date.now(),
    };
    save();
    servers = null;
    try { await refreshServers(true); } catch (e) { log(`server list: ${e.message}`); }
    log(`signed in (${acct.plan}); WireGuard key registered (${mode})`);
    lastError = '';
    restartSoon(0);
    return status();
}

async function login({ username, password, twoFactorCode, humanVerification }) {
    const r = await api.login({ username, password, twoFactorCode, humanVerification });
    if (r.needsTwoFactor) {
        pendingLogin = { session: r.session, username: String(username).trim(), at: Date.now() };
        return { needsTwoFactor: true, ...status() };
    }
    pendingLogin = null;
    return finishLogin(r.session, String(username).trim());
}

async function twoFactor(code) {
    if (!pendingLogin || Date.now() - pendingLogin.at > 10 * 60000) { pendingLogin = null; throw new api.ProtonError('That sign-in has expired. Enter the email and password again.'); }
    await api.submitTwoFactor(pendingLogin.session, code);
    const p = pendingLogin; pendingLogin = null;
    return finishLogin(p.session, p.username);
}

// ---------------------------------------------------------------------------
// Setup: pasted WireGuard configuration
// ---------------------------------------------------------------------------

function parseWireguardConfig(text) {
    const out = { iface: {}, peer: {} };
    let section = '';
    let name = '';
    for (const rawLine of String(text || '').split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('#')) {
            const m = /^#\s*(?:Server|Name)\s*[=:]\s*(.+)$/i.exec(line) || (section === 'peer' && /^#\s*([A-Za-z]{2}[A-Za-z0-9-]*#\d+)\s*$/.exec(line));
            if (m && !name) name = m[1].trim();
            continue;
        }
        const sec = /^\[(\w+)\]$/.exec(line);
        if (sec) { section = sec[1].toLowerCase(); continue; }
        const kv = /^([A-Za-z0-9]+)\s*=\s*(.+)$/.exec(line);
        if (!kv) continue;
        const k = kv[1].toLowerCase(), v = kv[2].trim();
        if (section === 'interface') out.iface[k] = v;
        else if (section === 'peer') out.peer[k] = v;
    }
    const isKey = v => /^[A-Za-z0-9+/]{43}=$/.test(String(v || ''));
    if (!isKey(out.iface.privatekey)) throw new api.ProtonError('That is not a WireGuard configuration: [Interface] PrivateKey is missing.');
    if (!isKey(out.peer.publickey)) throw new api.ProtonError('That is not a WireGuard configuration: [Peer] PublicKey is missing.');
    const ep = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/.exec(out.peer.endpoint || '');
    if (!ep) throw new api.ProtonError('That is not a WireGuard configuration: [Peer] Endpoint is missing.');
    const addresses = String(out.iface.address || '10.2.0.2/32').split(',').map(s => s.trim()).filter(a => /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(a));
    const dns = String(out.iface.dns || '10.2.0.1').split(',').map(s => s.trim()).filter(a => net.isIPv4(a));
    return {
        privateKey: out.iface.privatekey,
        address: addresses[0] || '10.2.0.2/32',
        dns: dns[0] || '10.2.0.1',
        publicKey: out.peer.publickey,
        presharedKey: isKey(out.peer.presharedkey) ? out.peer.presharedkey : '',
        endpoint: `${ep[1]}:${ep[2]}`,
        name: name || ep[1],
    };
}

function setConfig(text) {
    const cfg = parseWireguardConfig(text);
    acct = { source: 'config', config: cfg, plan: 'WireGuard configuration', savedAt: Date.now() };
    save();
    pendingLogin = null;
    lastError = '';
    log(`WireGuard configuration saved (${cfg.name})`);
    restartSoon(0);
    return status();
}

// ---------------------------------------------------------------------------
// Tunnel
// ---------------------------------------------------------------------------

function wireproxyBinary() {
    for (const p of [process.env.WIREPROXY_BIN, '/usr/local/bin/wireproxy', '/usr/bin/wireproxy']) if (p && fs.existsSync(p)) return p;
    return null;
}

function writeTunnelConfig() {
    let iface, peer;
    if (acct.source === 'config') {
        const c = acct.config;
        iface = { privateKey: c.privateKey, address: c.address, dns: c.dns };
        peer = { publicKey: c.publicKey, endpoint: c.endpoint, presharedKey: c.presharedKey };
        current = { name: c.name, country: '', city: '', load: null, entryIp: c.endpoint.replace(/:\d+$/, '') };
    } else {
        const s = pickServer();
        if (!s) throw new Error(servers && servers.list && servers.list.length ? 'No Proton server is available for this plan right now' : 'The Proton server list is not loaded yet');
        iface = { privateKey: acct.key.privateKey, address: '10.2.0.2/32', dns: '10.2.0.1' };
        peer = { publicKey: s.publicKey, endpoint: `${s.entryIp}:${WG_PORT}` };
        current = { name: s.name, country: s.country, city: s.city, load: s.load, entryIp: s.entryIp };
    }
    const dir = path.join(dataDir || '/tmp', 'proton');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const lines = [
        '[Interface]', `PrivateKey = ${iface.privateKey}`, `Address = ${iface.address}`, `DNS = ${iface.dns}`, '',
        '[Peer]', `PublicKey = ${peer.publicKey}`,
        ...(peer.presharedKey ? [`PresharedKey = ${peer.presharedKey}`] : []),
        'AllowedIPs = 0.0.0.0/0', `Endpoint = ${peer.endpoint}`, 'PersistentKeepalive = 25', '',
        '[Socks5]', `BindAddress = 127.0.0.1:${SOCKS_PORT}`, '',
    ];
    const file = path.join(dir, 'wireproxy.conf');
    fs.writeFileSync(file, lines.join('\n'), { mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch (_) {}
    return file;
}

/** SOCKS5 CONNECT through the tunnel. */
function socksConnect(host, port, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
        const sock = net.connect(SOCKS_PORT, '127.0.0.1');
        let stage = 0, buf = Buffer.alloc(0);
        const timer = setTimeout(() => fail(new Error(`Proton VPN connect to ${host}:${port} timed out`)), timeoutMs);
        function fail(err) { clearTimeout(timer); sock.destroy(); reject(err); }
        sock.once('error', fail);
        sock.on('connect', () => sock.write(Buffer.from([5, 1, 0])));
        sock.on('data', function onData(chunk) {
            buf = Buffer.concat([buf, chunk]);
            if (stage === 0) {
                if (buf.length < 2) return;
                if (buf[0] !== 5 || buf[1] !== 0) return fail(new Error('Proton VPN SOCKS handshake refused'));
                buf = buf.slice(2); stage = 1;
                let addr;
                if (net.isIP(host) === 4) addr = Buffer.concat([Buffer.from([1]), Buffer.from(host.split('.').map(Number))]);
                else { const name = Buffer.from(String(host)); addr = Buffer.concat([Buffer.from([3, name.length]), name]); }
                const p = Buffer.alloc(2); p.writeUInt16BE(port);
                sock.write(Buffer.concat([Buffer.from([5, 1, 0]), addr, p]));
                return;
            }
            if (buf.length < 5) return;
            if (buf[1] !== 0) {
                const err = new Error(`Proton VPN could not reach ${host}:${port} (SOCKS code ${buf[1]})`);
                err.socksCode = buf[1];
                return fail(err);
            }
            const need = buf[3] === 1 ? 10 : buf[3] === 4 ? 22 : 7 + buf[4];
            if (buf.length < need) return;
            const rest = buf.slice(need);
            clearTimeout(timer);
            sock.removeListener('data', onData);
            sock.removeListener('error', fail);
            if (rest.length) sock.unshift(rest);
            resolve(sock);
        });
    });
}

/** Does a connection come back through the tunnel? (the readiness test) */
async function probe(timeoutMs = 8000) {
    const s = await socksConnect('1.1.1.1', 443, timeoutMs);
    s.destroy();
    return true;
}

const IP_ECHO = [['ifconfig.me', '/ip'], ['api.ipify.org', '/'], ['icanhazip.com', '/']];

function ipFrom(host, urlPath, timeoutMs) {
    return socksConnect(host, 443, timeoutMs).then(sock => new Promise((resolve, reject) => {
        const t = tls.connect({ socket: sock, servername: host }, () => {
            t.write(`GET ${urlPath} HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: curl/8\r\nAccept: */*\r\nConnection: close\r\n\r\n`);
        });
        let out = '';
        const timer = setTimeout(() => { t.destroy(); reject(new Error('timeout')); }, timeoutMs);
        t.on('data', d => { out += d; });
        t.on('end', () => { clearTimeout(timer); const m = /\r\n\r\n[\s\S]*?(\d{1,3}(?:\.\d{1,3}){3})/.exec(out); m ? resolve(m[1]) : reject(new Error('no address in the answer')); });
        t.on('error', e => { clearTimeout(timer); reject(e); });
    }));
}

/** The IP our traffic leaves from through the tunnel (shown on the card). */
async function checkExitIp(timeoutMs = 10000) {
    let last;
    for (const [host, urlPath] of IP_ECHO) {
        try { exitIp = await ipFrom(host, urlPath, timeoutMs); exitCheckedAt = Date.now(); return exitIp; }
        catch (e) { last = e; }
    }
    throw last || new Error('exit IP lookup failed');
}

function stopProcess() {
    ready = false;
    if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
    if (proc) { const p = proc; proc = null; try { p.kill('SIGTERM'); } catch (_) {} setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} }, 3000).unref(); }
}

function restartSoon(ms) {
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = setTimeout(() => { restartTimer = null; start().catch(() => {}); }, ms);
    if (restartTimer.unref) restartTimer.unref();
}

async function start() {
    stopProcess();
    // A start still in progress ends on its own now that its process is gone;
    // it then begins again with the current setup.
    if (starting) { startAgain = true; return; }
    if (!wanted || !acct) return;
    starting = true;
    try {
        const bin = wireproxyBinary();
        if (!bin) { lastError = 'wireproxy is not installed in this image — rebuild the webapp image'; log(lastError); return; }
        if (acct.source === 'account') {
            try { await ensureCert(); } catch (e) { log(`key check: ${e.message}`); }
            try { await refreshServers(false); } catch (e) { if (!servers) { lastError = e.message; log(`server list: ${e.message}`); } }
        }
        if (!wanted || !acct || startAgain) return;          // switched off or changed meanwhile
        let conf;
        try { conf = writeTunnelConfig(); } catch (e) { lastError = e.message; log(lastError); restartSoon(60000); return; }
        const p = spawn(bin, ['-c', conf], { stdio: ['ignore', 'pipe', 'pipe'] });
        proc = p;
        exitIp = null;
        log(`connecting to ${current.name}${current.country ? ` (${current.country})` : ''}`);
        let pending = '';
        const feed = d => {
            pending += d.toString();
            const parts = pending.split('\n'); pending = parts.pop();
            for (const l of parts) { const t = l.trim(); if (t) lastLine = t.replace(/^(DEBUG|ERROR|INFO): \d{4}\/\d\d\/\d\d [\d:.]+ /, '').slice(0, 200); }
        };
        p.stdout.on('data', feed); p.stderr.on('data', feed);
        p.on('error', e => { lastError = `wireproxy: ${e.message}`; });
        p.on('exit', (code, sig) => {
            if (proc !== p) return;
            proc = null; ready = false;
            log(`tunnel process ended (${sig || code})${lastLine ? `: ${lastLine}` : ''}`);
            if (wanted && acct) { restarts++; restartSoon(Math.min(120000, 3000 * Math.pow(2, Math.min(restarts, 5)))); }
        });
        // Ready when a request actually comes back through the tunnel.
        const deadline = Date.now() + READY_TIMEOUT_MS;
        await new Promise(r => setTimeout(r, 700));
        let ok = false, why = '';
        while (proc === p && Date.now() < deadline) {
            try { await probe(Math.max(3000, Math.min(8000, deadline - Date.now()))); ok = true; break; }
            catch (e) { why = e.message; await new Promise(r => setTimeout(r, 1200)); }
        }
        if (proc !== p) return;
        if (!ok) {
            lastError = `${current.name} did not answer (${why || 'no handshake'})`;
            log(lastError);
            if (acct.source === 'account') badServers.set(current.name, Date.now() + 30 * 60000);
            stopProcess();
            restarts++;
            if (wanted) restartSoon(Math.min(120000, 2000 * Math.pow(2, Math.min(restarts, 5))));
            return;
        }
        ready = true; lastError = ''; restarts = 0; healthFails = 0; connectedAt = Date.now();
        log(`connected through ${current.name}`);
        checkExitIp().then(ip => { if (proc === p) log(`exit IP ${ip}`); }, () => {});
        healthTimer = setInterval(health, HEALTH_MS);
        if (healthTimer.unref) healthTimer.unref();
    } finally {
        starting = false;
        if (startAgain) { startAgain = false; restartSoon(0); }
    }
}

async function health() {
    if (!proc || !ready) return;
    try {
        await probe(10000);
        healthFails = 0;
    } catch (e) {
        if (++healthFails < 2) return;
        log(`tunnel stopped answering (${e.message}) — reconnecting`);
        lastError = 'The tunnel stopped answering; reconnecting';
        if (acct && acct.source === 'account' && current) badServers.set(current.name, Date.now() + 15 * 60000);
        restartSoon(0);
    }
}

/** Renew the registered key before it runs out (account setups). */
async function ensureCert() {
    if (!acct || acct.source !== 'account' || !acct.cert) return;
    const c = acct.cert;
    const due = c.refreshAt ? Date.now() > c.refreshAt : (c.expires && c.expires - Date.now() < 24 * 3600 * 1000);
    if (!due) return;
    const cert = await withSession(s => api.registerKey(s, { publicKeyPem: acct.key.publicKeyPem, deviceName: c.deviceName, persistent: c.mode === 'persistent' }));
    acct.cert = { ...c, expires: (cert.ExpirationTime || 0) * 1000, refreshAt: (cert.RefreshTime || 0) * 1000, serial: cert.SerialNumber || c.serial };
    save();
    log('WireGuard key renewed');
}

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

function init({ dataDir: dir } = {}) {
    dataDir = dir || dataDir;
    load();
    const t = setInterval(() => {
        if (!wanted || !acct || acct.source !== 'account') return;
        ensureCert().catch(e => log(`key renewal: ${e.message}`));
        refreshServers(false).catch(() => {});
    }, 6 * 3600 * 1000);
    if (t.unref) t.unref();
}

function setWanted(on) {
    on = !!on;
    if (on === wanted) return;
    wanted = on;
    if (on) { restarts = 0; restartSoon(0); }
    else { if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; } stopProcess(); log('turned off'); }
}

function isConfigured() { return !!acct; }
function isReady() { return wanted && ready && !!proc; }

async function setCountry(code) {
    if (!acct || acct.source !== 'account') throw new api.ProtonError('Choosing a country needs a signed-in Proton account.');
    code = String(code || '').toUpperCase();
    if (code && !/^[A-Z]{2}$/.test(code)) throw new api.ProtonError('Country must be a two-letter code.');
    acct.country = code; save();
    if (wanted) restartSoon(0);
    return status();
}

function reconnect() {
    if (current && acct && acct.source === 'account') badServers.set(current.name, Date.now() + 5 * 60000);
    restarts = 0;
    if (wanted) restartSoon(0);
    return status();
}

async function signOut() {
    const old = acct;
    acct = null; servers = null; pendingLogin = null; current = null; exitIp = null; lastError = '';
    stopProcess();
    save();
    for (const f of [serversFile(), path.join(dataDir || '/tmp', 'proton', 'wireproxy.conf')]) { try { fs.unlinkSync(f); } catch (_) {} }
    if (old && old.source === 'account' && old.session) await api.logout(old.session);
    log('setup removed');
    return status();
}

function maskUser(u) {
    const s = String(u || '');
    const at = s.indexOf('@');
    if (at <= 1) return s ? s[0] + '***' : '';
    return `${s.slice(0, Math.min(2, at))}***${s.slice(at)}`;
}

/** Everything the admin card shows. Never includes keys, tokens or the password. */
function status() {
    return {
        installed: !!wireproxyBinary(),
        configured: !!acct,
        source: acct ? acct.source : null,
        account: acct && acct.source === 'account' ? maskUser(acct.username) : null,
        plan: acct ? acct.plan : null,
        needsSignIn: !!(acct && acct.needsSignIn),
        awaitingTwoFactor: !!pendingLogin,
        enabled: wanted,
        running: !!proc,
        ready: isReady(),
        connecting: wanted && !!acct && !ready && (starting || !!proc || !!restartTimer),
        server: current && (ready || proc) ? { ...current } : null,
        country: acct && acct.country ? acct.country : '',
        countries: acct && acct.source === 'account' ? countries() : [],
        exitIp: ready ? exitIp : null,
        exitCheckedAt: exitCheckedAt || null,
        connectedAt: ready ? connectedAt : null,
        keyExpires: acct && acct.cert && acct.cert.expires ? acct.cert.expires : null,
        lastError,
        socks: `127.0.0.1:${SOCKS_PORT}`,
    };
}

module.exports = {
    init, status, login, twoFactor, setConfig, signOut, setWanted, setCountry, reconnect, checkExitIp,
    isReady, isConfigured, socksConnect, SOCKS_PORT, parseWireguardConfig,
    _internals: { trimServers, pickServer, usableServers },
};
