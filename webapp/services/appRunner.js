'use strict';
// Live apps: a web app that needs a server (Next.js, Flask, Streamlit, Express…)
// running in the chat's sandbox, opened in the browser through this server.
//
// Everything of an app lives in the chat's workspace: its code, its database,
// what was installed for it, its log and state (/workspace/.apps/<name>/). The
// container only runs it. When the workspace is deleted, the app is stopped
// first and everything goes with it; nothing about it is kept elsewhere.
//
// The app is untrusted code, so
//   - each runs alone with this server on a Docker network of its own, which has
//     no way out except the egress proxy, and cannot open this server's ports;
//   - it is served on ports of its own (LIVE_APP_PORTS), one app per port, so it
//     is another origin than the chat and the admin app. A page there is still
//     the same *site*, so its requests to those two are refused (guard below);
//   - only a browser that came through the chat (a one-time link) may open it,
//     and the session cookie of this server never reaches it.

const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
const path = require('path');
const Docker = require('dockerode');
const sandbox = require('./sandboxRunner');
const egressProxy = require('./egressProxy');

const docker = new Docker({ socketPath: '/var/run/docker.sock' });
const num = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };
const PORTS = String(process.env.LIVE_APP_PORTS ?? '3010,3011').split(',').map(x => parseInt(x, 10)).filter(n => n > 1023 && n < 65536);
const PROJECT = process.env.COMPOSE_PROJECT_NAME || 'modelserver';
const ROLE = 'live-app';
const RELAY = 8900;                                           // msweb/serve.py passes this port on to the app
const IDLE_MS = num(process.env.LIVE_APP_IDLE_MINUTES, 30) * 60000;
const MAX_MS = num(process.env.LIVE_APP_MAX_HOURS, 12) * 3600000;
const MEMORY = num(process.env.LIVE_APP_MEMORY_MB, 1536) * 1048576;
const MIN_FREE = num(process.env.LIVE_APP_MIN_FREE_MB, 1200) * 1048576;
const BUSY_MS = 3 * 60000;                                    // used this recently: not pushed out by another app
const CHAT_PORTS = [3002, 3001];
const SESSION = 'modelserver.sid';

const slots = PORTS.map(port => ({ port, net: null, app: null, server: null }));
const tickets = new Map();                                    // one-time links
const sessions = new Map();                                   // browser cookie -> app
const appIps = new Set();
let log = () => {}, enabled = false, tls = null;

const keyOf = (owner, bucket, name) => `${owner}/${bucket}/${name}`;
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const nap = (ms) => new Promise(r => setTimeout(r, ms));
const plainIp = (a) => String(a || '').replace(/^::ffff:/i, '');

// ---- files in the workspace ----------------------------------------------
// Written by the app's side as well, so never followed out of the workspace.
const rootOf = (owner, bucket) => path.join('/models/.modelserver/workspaces', owner, bucket);

async function readInside(root, rel, max = 200000) {
    const f = path.join(root, rel);
    if (!await sandbox.staysInside(root, f)) return null;
    let h;
    try {
        h = await fsp.open(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        const st = await h.stat();
        if (!st.isFile()) return null;
        const from = Math.max(0, st.size - max), b = Buffer.alloc(Math.min(st.size, max));
        await h.read(b, 0, b.length, from);
        return b.toString('utf8');
    } catch (_) { return null; } finally { if (h) await h.close().catch(() => {}); }
}
async function readJson(root, rel) { try { return JSON.parse(await readInside(root, rel)); } catch (_) { return null; } }
async function writeInside(root, rel, text) {
    const f = path.join(root, rel);
    if (!await sandbox.staysInside(root, path.dirname(f))) throw new Error('the .apps folder of this workspace leads elsewhere');
    await fsp.mkdir(path.dirname(f), { recursive: true });
    const h = await fsp.open(f, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW, 0o644);
    try { await h.writeFile(text); } finally { await h.close(); }
}

// ---- networks -------------------------------------------------------------
/** The slot's own network: this server and one app, nothing else, no way out. */
async function slotNet(slot) {
    if (slot.net) return slot.net;
    const name = `${PROJECT}_app${slot.port}`;
    const have = (await docker.listNetworks({ filters: JSON.stringify({ name: [name] }) })).find(n => n.Name === name);
    if (have && !have.Internal) throw new Error(`Docker network ${name} exists but is not internal`);
    if (!have) {
        const base = { Name: name, Driver: 'bridge', Internal: true, CheckDuplicate: true, Labels: { 'modelserver.role': 'live-app-net' } };
        // "isolated": the host itself has no address on it either (Docker 28+)
        try { await docker.createNetwork({ ...base, Options: { 'com.docker.network.bridge.gateway_mode_ipv4': 'isolated' } }); }
        catch (_) { await docker.createNetwork(base); }
    }
    const self = os.hostname();
    const mine = async () => (await docker.getContainer(self).inspect()).NetworkSettings.Networks[name]?.IPAddress || '';
    let ip = await mine();
    if (!ip) {
        await docker.getNetwork(name).connect({ Container: self }).catch(e => { if (!/already/i.test(e.message)) throw e; });
        for (let i = 0; i < 30 && !ip; i++) { ip = await mine(); if (!ip) await nap(100); }
        if (!ip) throw new Error(`this server could not join ${name}`);
    }
    slot.net = { name, ip };
    return slot.net;
}

/** An app may talk to the egress proxy only: its connections to other servers of this process end here. */
function protect(server) { if (server) server.on('connection', (s) => { if (appIps.has(plainIp(s.remoteAddress))) s.destroy(); }); }

/**
 * A page of a live app is the same site as the chat (same host, another port),
 * so browsers send it the session cookie. Its requests are turned away:
 * nothing but this server's own pages calls its API with a cookie.
 */
function guard(req, res, next) {
    const site = req.headers['sec-fetch-site'];
    if ((site === 'same-site' || site === 'cross-site') && String(req.headers.cookie || '').includes(SESSION + '=')
        && !(req.headers['sec-fetch-mode'] === 'navigate' && req.method === 'GET' && req.headers['sec-fetch-dest'] === 'document')) {
        return res.status(403).json({ error: 'Requests from other sites are not allowed' });
    }
    next();
}

// ---- running --------------------------------------------------------------
async function freeMemory() {
    try { return parseInt(/MemAvailable:\s+(\d+)/.exec(await fsp.readFile('/proc/meminfo', 'utf8'))[1], 10) * 1024; } catch (_) { return Infinity; }
}

async function pickSlot(owner, key, last) {
    const free = slots.filter(s => !s.app);
    if (free.length) return free.find(s => s.port === last) || free[0];
    // Full: the app of the same person that was not looked at for longest makes room.
    const old = slots.filter(s => s.app.owner === owner && Date.now() - s.app.lastUse > BUSY_MS).sort((a, b) => a.app.lastUse - b.app.lastUse)[0];
    if (!old) {
        const e = new Error(`${slots.length} live apps are running already (${slots.map(s => (s.app.owner === owner ? s.app.name : 'one of another user')).join(', ')}). Stop one first.`);
        e.code = 'FULL';
        throw e;
    }
    await stopSlot(old, `stopped to make room for ${key.split('/').pop()}`);
    return old;
}

const starting = new Map();
/** Starts (or restarts) an app; resolves when its container runs, not yet the app. */
async function start(o) {
    if (!enabled) throw new Error('Live apps are switched off on this server (LIVE_APP_PORTS).');
    const key = keyOf(o.owner, o.bucket, o.name);
    while (starting.has(key)) await starting.get(key).catch(() => {});
    const p = startNow(o, key).finally(() => starting.delete(key));
    starting.set(key, p);
    return p;
}

async function startNow({ owner, bucket, name, userId, conversationId, path: appPath, command, port, title }, key) {
    const root = rootOf(owner, bucket);
    const known = await readJson(root, `.apps/${name}/app.json`) || {};
    const def = { name, title: title || known.title || name, path: appPath || known.path, command: command ?? known.command ?? '', port: port ?? known.port ?? 0, createdAt: known.createdAt || Date.now(), slot: known.slot };
    if (!def.path) throw new Error(`There is no app "${name}" in this chat.`);
    const running = slots.find(s => s.app && s.app.key === key);
    if (running) await stopSlot(running, 'restarted');
    if (await freeMemory() < MIN_FREE) throw new Error('This server has too little free memory for another app right now.');
    const slot = running || await pickSlot(owner, key, def.slot);
    if (slot.app) throw new Error('Another app took this place, try again.');
    const app = slot.app = { key, owner, bucket, name, title: def.title, userId, conversationId, startedAt: Date.now(), lastUse: Date.now(), lastRequest: Date.now(), container: null, ip: '', id: crypto.randomBytes(6).toString('hex') };
    try {
        def.slot = slot.port;
        await writeInside(root, `.apps/${name}/app.json`, JSON.stringify(def, null, 1));
        await writeInside(root, `.apps/${name}/state.json`, JSON.stringify({ state: 'starting', at: Date.now() / 1000 }));
        const [nw, ws, runsc] = await Promise.all([slotNet(slot), sandbox.ensureWorkspace(userId ?? null, conversationId, bucket), sandbox.runscAvailable()]);
        app.token = egressProxy.issueGrant({ allowlist: ['*'], toolName: 'run_app', userId, ttlMs: MAX_MS + 60000 });
        const proxy = `http://${nw.ip}:${egressProxy.PROXY_PORT || 3180}`;
        const c = await docker.createContainer({
            name: `${PROJECT}-app-${slot.port}-${app.id}`,
            Image: sandbox.SANDBOX_IMAGE,
            Cmd: ['python3', '-m', 'msweb.serve', JSON.stringify({ path: def.path, name, command: def.command, port: def.port })],
            WorkingDir: '/tmp',
            User: runsc ? '0:0' : undefined,
            Labels: { 'modelserver.role': ROLE, 'modelserver.project': PROJECT, 'modelserver.workspace': `${owner}/${bucket}` },
            Env: [`TZ=${process.env.TZ || 'UTC'}`, `HTTP_PROXY=${proxy}`, `HTTPS_PROXY=${proxy}`, `http_proxy=${proxy}`, `https_proxy=${proxy}`,
                'NO_PROXY=localhost,127.0.0.1,::1', 'no_proxy=localhost,127.0.0.1,::1', 'NODE_USE_ENV_PROXY=1', 'NODE_OPTIONS=--disable-warning=UNDICI-EHPA'],
            HostConfig: {
                NetworkMode: nw.name, Runtime: runsc ? 'runsc' : undefined, ReadonlyRootfs: true, Init: false,
                Memory: MEMORY, NanoCpus: 2e9, PidsLimit: 512, CapDrop: ['ALL'], CapAdd: runsc ? ['DAC_OVERRIDE', 'DAC_READ_SEARCH'] : [],
                SecurityOpt: ['no-new-privileges'], LogConfig: { Type: 'none', Config: {} },
                Binds: [`${ws.hostMount}:/workspace:rw`], Tmpfs: { '/tmp': 'rw,size=64m,mode=1777' },
            },
        });
        app.container = c;
        if (app.gone) throw new Error('stopped');
        await c.start();
        for (let i = 0; i < 80 && !app.ip; i++) {
            const info = await c.inspect();
            app.ip = info.NetworkSettings.Networks[nw.name]?.IPAddress || '';
            if (!app.ip) { if (!info.State.Running && i > 5) break; await nap(50); }
        }
        if (!app.ip) throw new Error('the container got no address');
        appIps.add(app.ip);
        egressProxy.bindGrantToIp(app.token, app.ip);
        c.wait().then(() => { if (slot.app === app && !app.gone) return endedByItself(slot, app, c); }).catch(() => {});
        log(`"${name}" started on port ${slot.port}`, userId);
        return { port: slot.port, name };
    } catch (e) {
        if (slot.app === app) await stopSlot(slot, app.gone || `could not start: ${e.message}`);
        throw e;
    }
}

/** The container went away without being asked: the launcher noted why, unless the whole container was killed. */
async function endedByItself(slot, app, c) {
    const { State = {} } = await c.inspect().catch(() => ({}));
    const root = rootOf(app.owner, app.bucket), rel = `.apps/${app.name}/state.json`, st = await readJson(root, rel) || {};
    if (st.state !== 'failed' && !app.gone) {
        const error = State.OOMKilled || State.ExitCode === 137 ? `The app needed more than the ${Math.round(MEMORY / 1048576)} MB of memory an app may use.` : 'The app ended unexpectedly.';
        await writeInside(root, rel, JSON.stringify({ ...st, state: 'failed', error, at: Date.now() / 1000 })).catch(() => {});
    }
    if (slot.app === app && !app.gone) await stopSlot(slot, '');
}

/** Ends the app of a slot. `why` '' = it ended by itself and has written its reason. */
async function stopSlot(slot, why) {
    const app = slot.app;
    if (!app) return;
    app.gone = why || 'ended';
    if (app.container) await app.container.remove({ force: true, v: true }).catch(() => {});
    if (app.token) egressProxy.revokeGrant(app.token);
    appIps.delete(app.ip);
    for (const [k, s] of sessions) if (s.key === app.key && why && why !== 'restarted') sessions.delete(k);
    if (slot.app === app) slot.app = null;
    if (why && why !== 'deleted') {
        const root = rootOf(app.owner, app.bucket), old = await readJson(root, `.apps/${app.name}/state.json`) || {};
        await writeInside(root, `.apps/${app.name}/state.json`, JSON.stringify({ ...old, state: 'stopped', reason: why, at: Date.now() / 1000 })).catch(() => {});
    }
    if (why !== 'restarted') log(`"${app.name}" ${why || 'ended'}`, app.userId);
}

const slotOf = (owner, bucket, name) => slots.find(s => s.app && s.app.key === keyOf(owner, bucket, name));
async function stop(owner, bucket, name) { const s = slotOf(owner, bucket, name); if (s) await stopSlot(s, 'stopped'); return !!s; }

/** Before a workspace is deleted: its apps end, so nothing writes into it any more. */
async function stopWorkspace(owner, bucket) {
    for (const s of slots) if (s.app && s.app.owner === owner && s.app.bucket === bucket) await stopSlot(s, 'deleted');
}

const publicState = (def, st, slot) => ({
    name: def.name, title: def.title, path: def.path, command: st.command || def.command || '', kind: st.kind || '',
    // A container that is gone cannot be running, whatever its last note says.
    state: slot ? (st.state === 'stopped' ? 'starting' : st.state || 'starting') : st.state === 'failed' ? 'failed' : 'stopped',
    step: slot ? st.step || '' : '', error: st.error || '', reason: slot ? '' : st.reason || '',
    port: slot ? slot.port : null, appPort: st.port || null, installed: st.installed || [], startedAt: slot ? slot.app.startedAt : null,
});

async function get(owner, bucket, name) {
    const root = rootOf(owner, bucket);
    const [def, st] = await Promise.all([readJson(root, `.apps/${name}/app.json`), readJson(root, `.apps/${name}/state.json`)]);
    return def && def.name === name ? publicState(def, st || {}, slotOf(owner, bucket, name)) : null;
}
async function list(owner, bucket) {
    const root = rootOf(owner, bucket), dir = path.join(root, '.apps');
    if (!await sandbox.staysInside(root, dir)) return [];
    const names = (await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory() && e.name === slug(e.name)).map(e => e.name).slice(0, 50);
    return (await Promise.all(names.map(n => get(owner, bucket, n)))).filter(Boolean);
}
async function output(owner, bucket, name, chars = 6000) {
    const t = await readInside(rootOf(owner, bucket), `.apps/${name}/log.txt`, chars) || '';
    return t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[^\x20-\x7e\n\t\u00a0-\uffff]/g, '');
}

/** Waits until the app answers, failed, or the time is over. */
async function ready(owner, bucket, name, ms, signal) {
    const end = Date.now() + ms;
    for (;;) {
        const s = await get(owner, bucket, name);
        if (!s || !['starting', 'installing'].includes(s.state) || Date.now() > end || signal?.aborted) return s;
        await nap(300);
    }
}

// ---- the browser's side ---------------------------------------------------
/** A one-time link for the person who owns the chat. */
function ticket(owner, bucket, name, to = '/') {
    const s = slotOf(owner, bucket, name);
    if (!s) return null;
    const t = crypto.randomBytes(24).toString('base64url');
    tickets.set(t, { key: s.app.key, port: s.port, until: Date.now() + 60000 });
    s.app.lastUse = Date.now();
    const at = /^\/(?![/\\])/.test(to) ? to : '/';
    return { port: s.port, path: `/__ms/open?t=${t}&to=${encodeURIComponent(at)}` };
}

const cookiesOf = (req) => Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).filter(Boolean).map(x => { const i = x.indexOf('='); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1)]; }));
const OURS = /^(?:modelserver\.sid|msapp_\w+)$/;
const allowed = (slot, req) => { const s = sessions.get(cookiesOf(req)[`msapp_${slot.port}`]); return !!(s && slot.app && s.key === slot.app.key && s.until > Date.now()); };

function page(res, status, title, text, again) {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${again ? '<meta http-equiv="refresh" content="2">' : ''}<title>${title}</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;font:16px/1.5 system-ui;padding:24px}p{opacity:.7;margin:6px 0 0;max-width:42ch}</style><b>${title}</b><p>${text}</p>`);
}

function open(slot, req, res, url) {
    const t = tickets.get(url.searchParams.get('t'));
    tickets.delete(url.searchParams.get('t'));
    let to = url.searchParams.get('to') || '/';
    if (!/^\/(?![/\\])/.test(to)) to = '/';
    if (!t || t.port !== slot.port || t.until < Date.now() || !slot.app || slot.app.key !== t.key) {
        if (allowed(slot, req)) { res.writeHead(302, { location: to }); return res.end(); }          // the link again, e.g. after a reload
        return page(res, 403, 'This link has expired', 'Open the app from the chat again.');
    }
    const id = crypto.randomBytes(24).toString('base64url'), had = cookiesOf(req), mark = crypto.createHash('sha256').update(t.key).digest('hex').slice(0, 16);
    sessions.set(id, { key: t.key, until: Date.now() + MAX_MS });
    const flags = `Path=/; HttpOnly; SameSite=Lax${tls ? '; Secure' : ''}`;
    const headers = { location: to, 'cache-control': 'no-store', 'set-cookie': [`msapp_${slot.port}=${id}; ${flags}`, `msapp_last${slot.port}=${mark}; Max-Age=31536000; ${flags}`] };
    if (had[`msapp_last${slot.port}`] && had[`msapp_last${slot.port}`] !== mark) {
        // Another app had this address before: what it kept in the browser goes.
        headers['clear-site-data'] = '"storage"';
        for (const n of slot.cookieNames || []) headers['set-cookie'].push(`${n}=; Path=/; Max-Age=0`);
        slot.cookieNames = new Set();
    }
    res.writeHead(302, headers);
    res.end();
}

/** The request as the app expects it: it believes it runs on localhost. */
function inward(slot, req, appPort) {
    const h = { ...req.headers }, me = `localhost:${appPort}`, mine = `${tls ? 'https' : 'http'}://${req.headers.host}`;
    for (const k of Object.keys(h)) if (/^(?:x-forwarded-|forwarded$|x-real-ip$)/.test(k)) delete h[k];
    h.host = me;
    if (h.origin === mine) h.origin = `http://${me}`;
    if (h.referer && h.referer.startsWith(mine)) h.referer = `http://${me}` + h.referer.slice(mine.length);
    const own = String(h.cookie || '').split(/;\s*/).filter(x => x && !OURS.test(x.split('=')[0]));
    if (own.length) h.cookie = own.join('; '); else delete h.cookie;
    return h;
}

function outward(slot, headers, req) {
    const h = { ...headers }, host = String(req.headers.host || '').replace(/:\d+$/, '');
    delete h['strict-transport-security'];              // would lock the browser out of this host's own certificate
    delete h['clear-site-data'];                        // could sign the user out here
    delete h['x-frame-options'];
    delete h['alt-svc'];
    if (h.location) h.location = String(h.location).replace(/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?=\/|$)/i, '') || '/';
    if (h['set-cookie']) {
        const list = [].concat(h['set-cookie']).filter(c => !OURS.test(String(c).split('=')[0].trim())).map(c => String(c).replace(/;\s*domain=[^;]*/i, ''));
        slot.cookieNames = slot.cookieNames || new Set();
        for (const c of list) if (slot.cookieNames.size < 100) slot.cookieNames.add(c.split('=')[0].trim());
        if (list.length) h['set-cookie'] = list; else delete h['set-cookie'];
    }
    const csp = [].concat(h['content-security-policy'] || []).map(c => String(c).split(';').filter(d => !/^\s*(?:frame-ancestors|upgrade-insecure-requests)\b/i.test(d)).join(';')).filter(c => c.trim());
    csp.push(`frame-ancestors 'self' ${CHAT_PORTS.map(p => `https://${host}:${p} http://${host}:${p}`).join(' ')}`);
    h['content-security-policy'] = csp;
    return h;
}

const appPorts = new Map();
async function appPortOf(app) {
    const known = appPorts.get(app);
    if (known) return known;
    const st = await readJson(rootOf(app.owner, app.bucket), `.apps/${app.name}/state.json`);
    if (st && st.state === 'running' && st.port) { appPorts.set(app, st.port); app.container && setImmediate(() => { for (const a of appPorts.keys()) if (a.gone) appPorts.delete(a); }); return st.port; }
    return null;
}

async function onRequest(slot, req, res) {
    try {
        const url = new URL(req.url, 'http://x');
        if (url.pathname === '/__ms/open') return open(slot, req, res, url);
        const app = slot.app;
        if (!app) return page(res, 410, 'This app is not running', 'Start it again from the chat.');
        if (!allowed(slot, req)) return page(res, 403, 'Not open here', 'Open the app from the chat it belongs to.');
        app.lastUse = app.lastRequest = Date.now();
        const port = await appPortOf(app);
        if (!port) return page(res, 503, 'The app is starting', 'This page opens by itself in a moment.', true);
        const up = http.request({ host: app.ip, port: RELAY, method: req.method, path: req.url, headers: inward(slot, req, port), agent: false }, (r) => {
            res.writeHead(r.statusCode, outward(slot, r.headers, req));
            r.pipe(res);
            r.on('error', () => res.destroy());
        });
        up.on('error', (e) => { if (res.headersSent) res.destroy(); else page(res, 502, 'The app does not answer', String(e.code || 'It may have stopped.').replace(/[<&]/g, ''), true); });
        res.on('close', () => { if (!res.writableFinished) up.destroy(); });
        req.on('data', () => { app.lastUse = Date.now(); });
        req.pipe(up);
    } catch (e) { if (!res.headersSent) page(res, 400, 'Bad request', ''); else res.destroy(); }
}

async function onUpgrade(slot, req, socket, head) {
    socket.on('error', () => {});
    const app = slot.app;
    let from = '';
    try { from = new URL(req.headers.origin).host; } catch (_) { /* none */ }
    const port = app && allowed(slot, req) && from === req.headers.host ? await appPortOf(app) : null;
    if (!port) return socket.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n');
    const up = net.connect(RELAY, app.ip, () => {
        const h = inward(slot, req, port);
        up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(h).flatMap(([k, v]) => [].concat(v).map(x => `${k}: ${x}`)).join('\r\n')}\r\n\r\n`);
        if (head && head.length) up.write(head);
        socket.on('data', () => { app.lastUse = Date.now(); });
        socket.pipe(up); up.pipe(socket);
    });
    const end = () => { up.destroy(); socket.destroy(); };
    up.on('error', end); up.on('close', end); socket.on('close', end);
}

// ---- life of the service --------------------------------------------------
async function removeStray() {
    for (const c of await docker.listContainers({ all: true, filters: JSON.stringify({ label: [`modelserver.role=${ROLE}`, `modelserver.project=${PROJECT}`] }) })) {
        if (!slots.some(s => s.app && s.app.container && s.app.container.id === c.Id)) await docker.getContainer(c.Id).remove({ force: true, v: true }).catch(() => {});
    }
}

async function sweep() {
    const now = Date.now();
    for (const [k, t] of tickets) if (t.until < now) tickets.delete(k);
    for (const [k, s] of sessions) if (s.until < now) sessions.delete(k);
    for (const s of slots) {
        const a = s.app;
        if (!a || !a.ip) continue;
        // An open tab keeps a dev server's socket talking for ever: after two hours only real requests count.
        const idle = now - a.lastUse > IDLE_MS || now - a.lastRequest > Math.max(IDLE_MS, 2 * 3600000);
        if (now - a.startedAt > MAX_MS) await stopSlot(s, `stopped after ${Math.round(MAX_MS / 3600000)} hours`);
        else if (idle) await stopSlot(s, 'stopped because nobody used it');
        else if (!fs.existsSync(rootOf(a.owner, a.bucket))) await stopSlot(s, 'deleted');
    }
}

function init({ sslOptions, onLog, servers = [] } = {}) {
    if (!PORTS.length) return;
    log = onLog || log;
    tls = sslOptions || null;
    servers.forEach(protect);
    sandbox.onWorkspaceDelete(stopWorkspace);
    for (const slot of slots) {
        const handler = (q, s) => { onRequest(slot, q, s); };
        slot.server = tls ? https.createServer(tls, handler) : http.createServer(handler);
        slot.server.requestTimeout = 0;
        protect(slot.server);
        slot.server.on('upgrade', (q, s, h) => { onUpgrade(slot, q, s, h).catch(() => s.destroy()); });
        slot.server.on('clientError', (e, s) => s.destroy());
        slot.server.on('error', (e) => console.warn(`[live-app] port ${slot.port}: ${e.message}`));
        slot.server.listen(slot.port, '0.0.0.0');
    }
    enabled = true;
    setTimeout(() => removeStray().catch(() => {}), 4000).unref();
    setInterval(() => sweep().catch(() => {}), 60000).unref();
    console.log(`[live-app] ports ${PORTS.join(', ')}`);
}

/** For this server's own browser check: the page as a visitor sees it. */
const localUrl = (t) => `${tls ? 'https' : 'http'}://127.0.0.1:${t.port}${t.path}`;
/** A plain request to the app, for the model's API checks. */
async function request(owner, bucket, name, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
    const s = slotOf(owner, bucket, name), port = s && await appPortOf(s.app);
    if (!port) throw new Error('the app is not running');
    s.app.lastUse = s.app.lastRequest = Date.now();
    const data = body === undefined || body === null || body === '' ? null : typeof body === 'string' ? body : JSON.stringify(body);
    return new Promise((ok, fail) => {
        const r = http.request({ host: s.app.ip, port: RELAY, method, path: /^\//.test(p) ? p : '/' + p, agent: false, timeout: 30000, headers: { ...(data && typeof body !== 'string' ? { 'content-type': 'application/json' } : {}), ...headers, host: `localhost:${port}`, ...(data ? { 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
            const parts = []; let n = 0;
            res.on('data', (d) => { n += d.length; if (n < 200000) parts.push(d); });
            res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString('utf8') }));
            res.on('error', fail);
        });
        r.on('timeout', () => r.destroy(new Error('no answer within 30 s')));
        r.on('error', fail);
        r.end(data || undefined);
    });
}

module.exports = { init, start, stop, get, list, output, ready, ticket, request, stopWorkspace, guard, localUrl, slug, enabled: () => enabled, ports: PORTS, _test: { inward, outward, slots, sessions } };
