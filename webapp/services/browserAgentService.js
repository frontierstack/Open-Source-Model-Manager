'use strict';
// Browser agent: runs one browser-use (https://github.com/browser-use/browser-use)
// task in a throwaway container and streams its steps back.
//
// browser-use 1.0 has the model write Python against a real Chromium, and that
// Python can read any file the process can. So it never runs in the webapp
// container (Docker socket, encryption keys, user data): each task gets its own
// container from the webapp image with no volumes, all capabilities dropped and
// a read-only root. Its web traffic goes through the egress proxy (private
// addresses blocked unless the admin allows them, cloud metadata always), and
// it reaches the model only through a relay here, one random token per run, so
// an engine's API key (Strata) never enters the container.
//
// Events from services/browser_agent_runner.py (JSON lines on stdout):
//   start · step {n, action, code, output, error, url, title, shot} · done

const http = require('http');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { PassThrough } = require('stream');
const axios = require('axios');
const Docker = require('dockerode');
const egressProxy = require('./egressProxy');

const docker = new Docker({ socketPath: '/var/run/docker.sock' });
const VENV_PYTHON = process.env.BROWSER_AGENT_PYTHON || '/opt/browser-use/bin/python';
const RUNNER = path.join(__dirname, 'browser_agent_runner.py');
const HELPERS = path.join(__dirname, 'browser_agent_helpers.py');
const NETWORK = process.env.COMPOSE_PROJECT_NAME ? `${process.env.COMPOSE_PROJECT_NAME}_default` : 'modelserver_default';
const MAX_CONCURRENT = Math.max(1, parseInt(process.env.BROWSER_AGENT_MAX_CONCURRENT || '2', 10));
const MEMORY_BYTES = Math.max(1, parseFloat(process.env.BROWSER_AGENT_MEMORY_GB || '3')) * 1024 ** 3;
const SHOT_RETENTION_MS = 14 * 24 * 3600 * 1000;
// Files the agent downloads stream out of its container (base64 chunks on
// stdout) into <run dir>/files; the tool copies them into the workspace.
const MAX_DOWNLOAD_BYTES = Math.max(1, parseFloat(process.env.BROWSER_AGENT_MAX_DOWNLOAD_MB || '1024')) * 1024 * 1024;

function safeFileName(name) {
    const base = String(name || '').split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/^\.+/, '').trim().slice(0, 180);
    return base || 'download';
}

let shotRoot = null;     // /models/.modelserver/browser-agent
let selfInfo = null;     // { image, ip }
let relay = null;        // { server, port }
const relayTokens = new Map(); // token -> { base, model, expiresAt }
let running = 0;

function init({ dataDir }) {
    shotRoot = path.join(dataDir, 'browser-agent');
    fs.mkdirSync(shotRoot, { recursive: true });
    const sweep = () => sweepOldRuns().catch(() => {});
    setTimeout(sweep, 60_000).unref();
    setInterval(sweep, 12 * 3600 * 1000).unref();
    // Containers a webapp restart left behind would otherwise run on.
    setTimeout(() => removeStrayContainers().catch(() => {}), 5_000).unref();
}

/** True when the browser-use environment is installed in this image. */
function available() {
    try { return fs.existsSync(VENV_PYTHON) && fs.existsSync(RUNNER); } catch (_) { return false; }
}

async function getSelf() {
    if (selfInfo) return selfInfo;
    const c = await docker.getContainer(os.hostname()).inspect();
    const net = c.NetworkSettings && c.NetworkSettings.Networks && c.NetworkSettings.Networks[NETWORK];
    if (!net || !net.IPAddress) throw new Error(`the webapp container is not on the ${NETWORK} network`);
    selfInfo = { image: process.env.BROWSER_AGENT_IMAGE || c.Image, ip: net.IPAddress };
    return selfInfo;
}

// ---- model relay -----------------------------------------------------------
// /r/<token>/v1/<path> → http://<instance>/v1/<path>. axios carries the
// engine key (engineManager's interceptor) and Strata's four-stop cap.
// Request policy for the agent's model turns. Each turn is a short Python cell,
// not prose: a reasoning trace before every cell is most of the wall time on a
// thinking model, and an uncapped turn can run away for thousands of tokens.
// BROWSER_AGENT_THINKING=1 keeps thinking on; BROWSER_AGENT_MAX_TOKENS caps a turn.
function applyAgentRequestPolicy(data, entry) {
    if (process.env.BROWSER_AGENT_THINKING !== '1' && !entry.thinking) {
        data.chat_template_kwargs = { ...(data.chat_template_kwargs || {}), enable_thinking: false };
    }
    const cap = Number(process.env.BROWSER_AGENT_MAX_TOKENS || 3072);
    if (cap > 0) {
        for (const k of ['max_tokens', 'max_completion_tokens']) {
            if (data[k] != null && Number(data[k]) > cap) data[k] = cap;
        }
        if (data.max_tokens == null && data.max_completion_tokens == null) data.max_tokens = cap;
    }
}

function relayStats(entry) {
    const calls = (entry && entry.calls) || [];
    if (!calls.length) return null;
    const sum = (k) => calls.reduce((a, c) => a + (c[k] || 0), 0);
    return {
        modelCalls: calls.length,
        modelMs: sum('ms'),
        promptTokens: sum('promptTokens'),
        completionTokens: sum('completionTokens'),
        reasoningChars: sum('reasoningChars'),
        maxPromptTokens: Math.max(...calls.map(c => c.promptTokens || 0)),
    };
}

function ensureRelay() {
    if (relay) return relay;
    const server = http.createServer((req, res) => {
        const m = /^\/r\/([A-Za-z0-9_-]{20,})\/v1(\/[^?]*)?(\?.*)?$/.exec(req.url || '');
        const entry = m && relayTokens.get(m[1]);
        if (!entry || entry.expiresAt < Date.now()) { res.writeHead(404); res.end(); return; }
        const chunks = [];
        let size = 0;
        req.on('data', c => { size += c.length; if (size > 64 * 1024 * 1024) req.destroy(); else chunks.push(c); });
        req.on('end', async () => {
            let data;
            const raw = Buffer.concat(chunks);
            if (raw.length) {
                try { data = JSON.parse(raw.toString('utf8')); } catch (_) { data = raw; }
                if (data && typeof data === 'object' && !Buffer.isBuffer(data) && entry.model) data.model = entry.model;
            }
            const t0 = Date.now();
            // The agent is gone (stopped, timed out): end its model call too,
            // or the engine writes the whole answer for nobody.
            const gone = new AbortController();
            res.on('close', () => { if (!res.writableFinished) gone.abort(); });
            if (data && typeof data === 'object' && !Buffer.isBuffer(data) && Array.isArray(data.messages)) {
                applyAgentRequestPolicy(data, entry);
            }
            try {
                const up = await axios({
                    method: req.method,
                    url: `${entry.base}/v1${m[2] || ''}${m[3] || ''}`,
                    data,
                    headers: { 'Content-Type': 'application/json', Accept: req.headers.accept || '*/*' },
                    responseType: 'stream',
                    signal: gone.signal,
                    timeout: 0,
                    validateStatus: () => true,
                    maxBodyLength: Infinity,
                    maxContentLength: Infinity,
                });
                entry.requests = (entry.requests || 0) + 1;
                if (up.status >= 400) {
                    // Read the error body for the log, then answer with it.
                    const parts = [];
                    for await (const c of up.data) parts.push(c);
                    const text = Buffer.concat(parts).toString('utf8');
                    console.warn(`[browser_agent] model relay: HTTP ${up.status} from ${entry.base}: ${text.slice(0, 300)}`);
                    res.writeHead(up.status, { 'Content-Type': up.headers['content-type'] || 'application/json' });
                    res.end(text);
                    return;
                }
                const headers = {};
                for (const h of ['content-type', 'cache-control']) if (up.headers[h]) headers[h] = up.headers[h];
                res.writeHead(up.status, headers);
                // Per-request accounting (prompt size, tokens, time) for the run's
                // summary line: the model turns are where an agent run spends its time.
                const isJson = /json/.test(up.headers['content-type'] || '') && !(data && data.stream);
                if (isJson) {
                    const parts = [];
                    for await (const c of up.data) parts.push(c);
                    const body = Buffer.concat(parts);
                    res.end(body);
                    try {
                        const j = JSON.parse(body.toString('utf8'));
                        const u = j.usage || {};
                        const msg = (j.choices && j.choices[0] && j.choices[0].message) || {};
                        (entry.calls = entry.calls || []).push({
                            ms: Date.now() - t0,
                            promptTokens: u.prompt_tokens || 0,
                            completionTokens: u.completion_tokens || 0,
                            reasoningChars: String(msg.reasoning_content || msg.reasoning || '').length,
                            contentChars: String(msg.content || '').length + JSON.stringify(msg.tool_calls || '').length,
                        });
                    } catch (_) {}
                    return;
                }
                up.data.on('error', () => res.destroy());   // the engine went away mid-answer
                up.data.pipe(res);
                res.on('close', () => { try { up.data.destroy(); } catch (_) {} });
            } catch (e) {
                if (res.headersSent) { res.destroy(); return; }
                res.writeHead(502, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: { message: `model relay: ${e.message}` } }));
            }
        });
    });
    server.listen(0, '0.0.0.0');
    relay = { server, get port() { return server.address() && server.address().port; } };
    return relay;
}

// ---- screenshots -----------------------------------------------------------
function safeOwner(userId) {
    return String(userId || 'anon').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'anon';
}

function shotDir(userId, runId) {
    return path.join(shotRoot, safeOwner(userId), runId);
}

/** Absolute path of one saved screenshot, owner-scoped; null when invalid. */
function shotPath(userId, runId, file) {
    if (!shotRoot || !/^[a-f0-9]{16}$/.test(String(runId)) || !/^step-\d{1,4}\.jpg$/.test(String(file))) return null;
    return path.join(shotDir(userId, runId), file);
}

async function sweepOldRuns() {
    if (!shotRoot) return;
    const now = Date.now();
    for (const owner of await fsp.readdir(shotRoot).catch(() => [])) {
        const dir = path.join(shotRoot, owner);
        for (const run of await fsp.readdir(dir).catch(() => [])) {
            const st = await fsp.stat(path.join(dir, run)).catch(() => null);
            if (st && now - st.mtimeMs > SHOT_RETENTION_MS) await fsp.rm(path.join(dir, run), { recursive: true, force: true }).catch(() => {});
        }
    }
}

async function removeStrayContainers() {
    const list = await docker.listContainers({ all: true, filters: { label: ['modelserver.role=browser-agent'] } });
    for (const c of list) await docker.getContainer(c.Id).remove({ force: true }).catch(() => {});
}

// Cookie-consent rules shared with the Playwright layer (pageObstacles), so the
// agent's dismiss_popups() clicks the same buttons the web tool does.
function browserTimeZone() {
    const tz = process.env.BROWSER_AGENT_TZ || process.env.TZ
        || (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (_) { return ''; } })();
    return /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(String(tz || '')) ? tz : 'UTC';
}

let _helperConfig = null;
function helperConfig() {
    if (_helperConfig) return _helperConfig;
    try {
        const po = require('./pageObstacles');
        _helperConfig = {
            consentRe: po.CONSENT_BUTTON_RE ? po.CONSENT_BUTTON_RE.source : undefined,
            // querySelector-compatible ones only (Playwright :has-text() etc. would throw)
            consentSelectors: (po.CONSENT_SELECTORS || []).filter(x => typeof x === 'string' && !/:has|:text|>>/.test(x)),
        };
    } catch (_) { _helperConfig = {}; }
    return _helperConfig;
}

// ---- run -------------------------------------------------------------------
/**
 * Run one task. target = { host, port, model } of the model instance.
 * onEvent(ev) gets each runner event; step events carry `shot` = the saved
 * file name (the base64 image is written to disk, not passed on).
 * Resolves { ok, runId, done, steps, error, stderrTail }.
 */
// A run that ended blocked while a site was going over Tor or the VPN is run
// again: the block marked the site (services/webRoute.js), so the next run
// reaches it through the next route (Proton VPN, then this host's own IP).
async function run(opts) {
    let r = await runOnce(opts);
    // A read (no model, one page) comes after the readers already tried every
    // route with the same browser; repeating it only shows the user more
    // "blocked" panels.
    for (let hop = 0; hop < (opts.readUrl ? 0 : 2); hop++) {
        if (!(r && r.routeChanged && r.done && r.done.status === 'blocked' && !r.aborted && !(opts.signal && opts.signal.aborted))) break;
        console.log(`[browser_agent] ${r.runId}: blocked on its route — running again on the next one`);
        try { opts.onEvent && opts.onEvent({ type: 'note', text: 'The site refused this network route; retrying on the next one' }, { runId: r.runId }); } catch (_) {}
        r = { ...(await runOnce(opts)), rerouted: true };
    }
    return r;
}

async function runOnce({ task, target, userId, maxSteps = 20, timeoutS = 300, allowInternal = false, signal, onEvent, extraSystem, stopOnBlock = false, readUrl = null, preferPlatform = null }) {
    if (!available()) return { ok: false, error: 'browser-use is not installed in this image (rebuild the webapp image)' };
    if (running >= MAX_CONCURRENT) return { ok: false, error: `${running} browser agents are already running; wait for one to finish` };
    running++;
    const runId = crypto.randomBytes(8).toString('hex');
    const token = crypto.randomBytes(24).toString('base64url');
    const ttlMs = (timeoutS + 180) * 1000;
    let container = null, grant = null, killTimer = null, onAbort = null;
    const steps = [];
    const files = [];
    let done = null, stderr = '', buf = '';
    let routeChanged = false;
    const webRoute = require('./webRoute');
    try {
        const base = await getSelf();
        // While Tor or Proton VPN is on, the agent's container joins the
        // sandbox network (no route to the internet): its browser and its
        // Python cells can reach only this server's proxy and model relay, so
        // nothing in it can leave from this server's own address.
        const isolated = await require('./sandboxNet').current().catch(() => null);
        const self = isolated ? { image: base.image, ip: isolated.selfIp } : base;
        const agentNetwork = isolated ? isolated.name : NETWORK;
        const r = ensureRelay();
        if (!r.port) await new Promise(res => r.server.once('listening', res));
        relayTokens.set(token, { base: `http://${target.host}:${target.port}`, model: target.model, expiresAt: Date.now() + ttlMs,
            // test switch: a file keeps the model's thinking on for A/B runs
            thinking: fs.existsSync('/tmp/browser-agent-thinking') });
        grant = egressProxy.issueGrant({ allowlist: ['*'], toolName: 'browser_agent', userId, ttlMs });
        const proxyUrl = `http://${self.ip}:${egressProxy.PROXY_PORT || 3180}`;
        const dir = shotDir(userId, runId);
        await fsp.mkdir(dir, { recursive: true });

        const job = {
            task, maxSteps, timeoutS, allowInternal,
            // IP-address URLs are allowed: the egress proxy already blocks private
            // and metadata addresses. Only the hosts in NO_PROXY skip the proxy,
            // so those are the ones the browser must not open on its own.
            blockHosts: allowInternal ? [] : [self.ip, 'localhost', '127.0.0.1'],
            model: target.model,
            baseUrl: `http://${self.ip}:${r.port}/r/${token}/v1`,
            apiKey: 'relay',
            extraSystem,
            shotMaxDim: 1024,
            maxDownloadBytes: MAX_DOWNLOAD_BYTES,
            autoCaptcha: process.env.BROWSER_AGENT_AUTO_CAPTCHA !== '0',
            helperConfig: { ...helperConfig(), preferPlatform: preferPlatform || undefined },
            stopOnBlock: !!stopOnBlock,
            // Read mode: open one page and report it with no model turns.
            readUrl: readUrl || undefined,
        };
        container = await docker.createContainer({
            name: `bagent-${runId}`,
            Image: self.image,
            // The runner travels with this process (BU_RUNNER) so the image needs
            // only the venv, and the container always runs this server's copy.
            Entrypoint: [VENV_PYTHON],
            Cmd: ['-c', 'import base64,os;exec(compile(base64.b64decode(os.environ["BU_RUNNER"]),"browser_agent_runner.py","exec"))'],
            WorkingDir: '/tmp',
            User: '0:0',
            Labels: { 'modelserver.role': 'browser-agent', 'modelserver.run': runId },
            Env: [
                `BU_JOB=${Buffer.from(JSON.stringify(job)).toString('base64')}`,
                `BU_RUNNER=${(await fsp.readFile(RUNNER)).toString('base64')}`,
                `BU_HELPERS=${(await fsp.readFile(HELPERS).catch(() => Buffer.alloc(0))).toString('base64')}`,
                // The browser's clock zone must match where its traffic comes
                // from: a UTC browser on a US home IP is a bot signal (Realtor's
                // Kasada check refused UTC and passed America/Chicago, all else equal).
                `TZ=${browserTimeZone()}`,
                'HOME=/tmp/home', 'XDG_RUNTIME_DIR=/tmp/run', 'XDG_CONFIG_HOME=/tmp/home/.config', 'XDG_CACHE_HOME=/tmp/home/.cache',
                'ANONYMIZED_TELEMETRY=false', 'BH_TELEMETRY=0', 'PYTHONDONTWRITEBYTECODE=1', 'PYTHONUNBUFFERED=1',
                `HTTP_PROXY=${proxyUrl}`, `HTTPS_PROXY=${proxyUrl}`, `http_proxy=${proxyUrl}`, `https_proxy=${proxyUrl}`,
                `NO_PROXY=${self.ip},localhost,127.0.0.1`, `no_proxy=${self.ip},localhost,127.0.0.1`,
            ],
            AttachStdout: true,
            AttachStderr: true,
            HostConfig: {
                AutoRemove: false,
                NetworkMode: agentNetwork,
                ReadonlyRootfs: true,
                Tmpfs: { '/tmp': 'rw,size=1536m,mode=1777', '/dev/shm': 'rw,size=512m' },
                Memory: MEMORY_BYTES,
                NanoCpus: 2e9,
                PidsLimit: 512,
                CapDrop: ['ALL'],
                SecurityOpt: ['no-new-privileges'],
                // Output is read from the attached stream; Docker's own copy on
                // disk has no size limit (a print loop writes 100+ MB/s of it).
                LogConfig: { Type: 'none', Config: {} },
            },
        });
        const stream = await container.attach({ stream: true, stdout: true, stderr: true });
        const out = new PassThrough(), err = new PassThrough();
        container.modem.demuxStream(stream, out, err);
        err.on('data', c => { stderr = (stderr + c.toString('utf8')).slice(-20000); });
        // One at a time, in order: a file's chunks are appended as they come.
        let chain = Promise.resolve();
        // The events are trusted for their text only: what runs in there may
        // have been steered by a web page.
        let fileBytes = 0;
        const enqueue = (line) => { chain = chain.then(() => handle(line)).catch(() => {}); };
        const handle = async (line) => {
            let ev;
            try { ev = JSON.parse(line); } catch (_) { return; }
            if (ev.type === 'step') {
                let shot = null;
                if (ev.shot && Number.isInteger(ev.n) && ev.n >= 0 && ev.n < 10000) {
                    shot = `step-${ev.n}.jpg`;
                    await fsp.writeFile(path.join(dir, shot), Buffer.from(ev.shot, 'base64')).catch(() => { shot = null; });
                }
                ev = { ...ev, shot };
                steps.push(ev);
                if (ev.blocked && (ev.blocked.host || ev.url)) {
                    const h = ev.blocked.host || webRoute.hostOfUrl(ev.url);
                    if (webRoute.isPrivateRoute(webRoute.lastRouteFor(h)) && webRoute.noteBlocked(h, 'browser agent: blocked')) routeChanged = true;
                }
            } else if (ev.type === 'file') {
                // Chunks of one file arrive in order (seq 0..n, last:true).
                const fdir = path.join(dir, 'files');
                const fname = safeFileName(ev.name);
                const fpath = path.join(fdir, fname);
                if (ev.skipped) {
                    files.push({ name: fname, size: Number(ev.size) || 0, skipped: String(ev.skipped), url: ev.url || undefined });
                } else {
                    try {
                        await fsp.mkdir(fdir, { recursive: true });
                        const buf = Buffer.from(String(ev.data || ''), 'base64');
                        fileBytes += buf.length;
                        if (fileBytes > 2 * MAX_DOWNLOAD_BYTES) { console.warn(`[browser_agent] ${runId}: stopped, it sent more than twice the download limit`); container.kill().catch(() => {}); return; }
                        if (ev.seq === 0) await fsp.writeFile(fpath, buf); else await fsp.appendFile(fpath, buf);
                    } catch (e) { console.warn(`[browser_agent] ${runId}: saving ${fname} failed: ${e.message}`); }
                }
                if (!ev.last) return;   // only a finished file is reported
                if (!ev.skipped) {
                    const st = await fsp.stat(fpath).catch(() => null);
                    files.push({ name: fname, size: st ? st.size : 0, path: fpath, sha256: ev.sha256 || undefined, url: ev.url || undefined });
                }
                ev = { type: 'file', name: fname, size: Number(ev.size) || 0, url: ev.url || undefined, sha256: ev.sha256 || undefined, skipped: ev.skipped || undefined };
            } else if (ev.type === 'done') {
                done = ev;
                if (ev.status === 'blocked') {
                    const u = (String(ev.result || '').match(/https?:\/\/\S+/) || [readUrl || ''])[0];
                    const h = webRoute.hostOfUrl(u);
                    if (h && webRoute.isPrivateRoute(webRoute.lastRouteFor(h)) && webRoute.noteBlocked(h, 'browser agent: blocked')) routeChanged = true;
                }
            }
            try { onEvent && onEvent(ev, { runId }); } catch (_) {}
        };
        out.setEncoding('utf8');   // a character split between two chunks stays whole
        out.on('data', c => {
            buf += c;
            if (buf.length > 64 * 1024 * 1024) { buf = ''; container.kill().catch(() => {}); return; }   // no event is that long
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i).trim();
                buf = buf.slice(i + 1);
                if (line) enqueue(line);
            }
        });
        const ended = new Promise(res => { stream.once('end', res); stream.once('close', res); stream.once('error', res); });

        await container.start();
        // The proxy authorizes this container by its bridge IP (Chromium cannot
        // send proxy credentials from a URL).
        for (let t = Date.now(); Date.now() - t < 3000;) {
            const info = await container.inspect().catch(() => null);
            const nets = info && info.NetworkSettings && info.NetworkSettings.Networks;
            const ip = nets && nets[agentNetwork] && nets[agentNetwork].IPAddress;
            if (ip) { egressProxy.bindGrantToIp(grant, ip); break; }
            if (info && info.State && info.State.Running === false) break;
            await new Promise(res => setTimeout(res, 50));
        }
        const kill = () => { container.kill().catch(() => {}); };
        killTimer = setTimeout(kill, (timeoutS + 120) * 1000);
        if (signal) {
            if (signal.aborted) kill();
            onAbort = kill;
            signal.addEventListener('abort', onAbort, { once: true });
        }
        await container.wait().catch(() => {});
        await Promise.race([ended, new Promise(res => setTimeout(res, 2000))]);
        if (buf.trim()) enqueue(buf.trim());
        await chain;
        const aborted = !!(signal && signal.aborted);
        const stats = relayStats(relayTokens.get(token));
        if (stats) console.log(`[browser_agent] ${runId}: ${steps.length} steps, ${stats.modelCalls} model calls in ${(stats.modelMs / 1000).toFixed(1)}s, prompt ${stats.promptTokens} tok (max ${stats.maxPromptTokens}), out ${stats.completionTokens} tok, reasoning ${stats.reasoningChars} chars, total ${done && done.durationS}s`);
        const warnings = stderr.split('\n').filter(l => /^(WARNING|ERROR)\b/.test(l)).slice(-6);
        if (warnings.length) console.warn(`[browser_agent] ${runId}: ${warnings.join(' | ').slice(0, 900)}`);
        return {
            ok: !!done && !aborted,
            runId, done, steps, files,
            aborted,
            error: aborted ? 'stopped by the user' : done ? null : `the browser agent exited without a result${stderr ? `: ${stderr.trim().split('\n').slice(-3).join(' | ').slice(0, 400)}` : ''}`,
            stderrTail: stderr.slice(-4000),
            modelStats: stats,
            routeChanged,
        };
    } catch (e) {
        return { ok: false, runId, steps, files, done, error: e.message, stderrTail: stderr.slice(-4000) };
    } finally {
        running--;
        if (killTimer) clearTimeout(killTimer);
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
        relayTokens.delete(token);
        if (grant) egressProxy.revokeGrant(grant);
        if (container) container.remove({ force: true }).catch(() => {});
    }
}

module.exports = { init, available, run, shotPath, safeOwner };
