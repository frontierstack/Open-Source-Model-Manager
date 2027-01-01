// Sandbox runner — executes untrusted Python code inside a short-lived
// gVisor-isolated container for each invocation.
//
// Lifecycle per run:
//   1. Create a scratch dir under /models/.modelserver/sandbox/<uuid>/
//      containing skill.py (RO), params.json (RO), artifacts/ (RW).
//   2. `docker run --rm --runtime=runsc --read-only --tmpfs /tmp
//       --network=<tier> -v <scratch>:/work:ro -v <artifacts>:/artifacts:rw
//       modelserver-sandbox-python python3 /work/skill.py`
//   3. Capture stdout/stderr (10MB cap), parse JSON.
//   4. Collect artifact file list for the UI; keep the scratch dir around
//      long enough for the chat handler to serve them (caller's job to
//      clean up via cleanupRun()).
//
// Network tiers:
//   'none'      → --network=none, no DNS, no routing
//   'allowlist' → --network=modelserver_default, HTTPS_PROXY pointing to
//                  webapp:3180 with a per-run token grant issued to the
//                  egress proxy for the tool's declared hostnames
//   'open'      → --network=bridge (rare; caller must explicitly request)
//
// Falls back to runc (default runtime) when runsc isn't available so the
// system still works in dev environments without gVisor. A log warning
// makes the degraded state visible.

const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PassThrough } = require('stream');
const Docker = require('dockerode');
const egressProxy = require('./egressProxy');

const docker = new Docker();

// Base dir (inside webapp container). The corresponding host path is needed
// for sibling --volume mounts.
const SANDBOX_DIR_IN_CONTAINER = '/models/.modelserver/sandbox';
// Resolved once at first use from the webapp's detected host models path.
let sandboxHostBase = null;

const SANDBOX_IMAGE = process.env.SANDBOX_IMAGE || 'modelserver-sandbox-python:latest';
// Public DNS FALLBACKS, appended after the network's own resolvers in the
// sandbox resolv.conf (see the dns block in runPythonSkill). The network/host
// resolvers are preferred so corporate/LAN names resolve and networks that
// block public DNS still work; these are the safety net. Override with
// SANDBOX_DNS=1.1.1.1,9.9.9.9.
const SANDBOX_DNS = (process.env.SANDBOX_DNS || '8.8.8.8,1.1.1.1')
    .split(',').map(s => s.trim()).filter(Boolean);
const DEFAULT_TIMEOUT_MS = 30_000;
// A run past its time limit keeps going while data arrives; it is stopped when
// nothing has for this long.
const STALL_MS = (parseInt(process.env.SKILL_STALL_SECONDS, 10) || 25) * 1000;
const STALL_CHECK_MS = 5_000;
const STALL_MIN_BYTES = 4096;
const MAX_OUTPUT = 10 * 1024 * 1024;
const DEFAULT_MEMORY = '512m';
const DEFAULT_CPUS = '1.0';
const DEFAULT_NETWORK_NAME = process.env.COMPOSE_PROJECT_NAME
    ? `${process.env.COMPOSE_PROJECT_NAME}_default`
    : 'modelserver_default';

function ensureBaseDir() {
    if (!fsSync.existsSync(SANDBOX_DIR_IN_CONTAINER)) {
        fsSync.mkdirSync(SANDBOX_DIR_IN_CONTAINER, { recursive: true, mode: 0o755 });
    }
    // Workspaces dir created lazily in ensureWorkspace — same parent though.
    const wsBase = '/models/.modelserver/workspaces';
    if (!fsSync.existsSync(wsBase)) {
        fsSync.mkdirSync(wsBase, { recursive: true, mode: 0o755 });
    }
}
ensureBaseDir();

/** Set once by server.js after it detects the host path. The in-container
 *  path is /models/... so the host path is <hostModelsPath>/.modelserver/sandbox. */
function setHostBase(hostModelsPath) {
    if (hostModelsPath) {
        sandboxHostBase = path.posix.join(hostModelsPath, '.modelserver/sandbox');
    }
    // Warm the host-resolver cache so the first networked sandbox run doesn't
    // pay the discovery probe latency. Best-effort.
    getHostResolvers().catch(() => {});
}

// Discover the host's real upstream DNS resolvers, once, and cache. On a
// user-defined Docker network the container's resolv.conf only lists Docker's
// embedded resolver 127.0.0.11, which gVisor can't reach — but the actual
// upstreams are exactly what Docker writes into a DEFAULT-bridge container's
// resolv.conf (loopback entries filtered out). Read them from a throwaway
// bridge container so the sandbox can PREFER the network's own DNS (corporate /
// LAN names, environments that block public DNS), keeping 8.8.8.8/1.1.1.1 only
// as a fallback. Returns [] on any failure (caller then uses the fallbacks).
let _hostResolversPromise = null;
async function discoverHostResolvers() {
    let c = null;
    try {
        c = await docker.createContainer({
            Image: SANDBOX_IMAGE,
            Cmd: ['cat', '/etc/resolv.conf'],
            HostConfig: { NetworkMode: 'bridge', AutoRemove: false },
            AttachStdout: true, AttachStderr: true,
        });
        let out = '';
        const stream = await c.attach({ stream: true, stdout: true, stderr: true });
        const pt = new PassThrough();
        pt.on('data', b => { out += b.toString('utf8'); });
        c.modem.demuxStream(stream, pt, pt);
        await c.start();
        await Promise.race([
            c.wait(),
            new Promise(r => setTimeout(r, 8000)),
        ]);
        const servers = [];
        for (const line of out.split('\n')) {
            const m = line.match(/^\s*nameserver\s+(\d{1,3}(?:\.\d{1,3}){3})\b/);
            // Skip loopback stubs (127.0.0.11 embedded resolver, 127.0.0.53
            // systemd-resolved) — unreachable from the gVisor sandbox.
            if (m && !m[1].startsWith('127.')) servers.push(m[1]);
        }
        return servers;
    } catch (e) {
        console.warn('[sandboxRunner] host DNS discovery failed:', e.message);
        return [];
    } finally {
        if (c) { try { await c.remove({ force: true }); } catch (_) {} }
    }
}
function getHostResolvers() {
    if (!_hostResolversPromise) _hostResolversPromise = discoverHostResolvers();
    return _hostResolversPromise;
}

/** True when runsc is available on the Docker daemon. Computed once. */
let _runscAvailable = null;
async function runscAvailable() {
    if (_runscAvailable != null) return _runscAvailable;
    try {
        const info = await docker.info();
        _runscAvailable = !!(info?.Runtimes && info.Runtimes.runsc);
    } catch (e) {
        console.warn('[sandboxRunner] runsc detection failed:', e.message);
        _runscAvailable = false;
    }
    if (!_runscAvailable) {
        console.warn('[sandboxRunner] gVisor (runsc) not registered — tool execution will use the default runtime. Run ./build.sh to install it for isolation.');
    }
    return _runscAvailable;
}

// ---------------------------------------------------------------------------
// Core API
// ---------------------------------------------------------------------------

/**
 * Run a Python skill in a sandboxed container.
 *
 * @param {object} opts
 * @param {string} opts.code          — Python source. Must define execute(params).
 * @param {object} opts.params        — Arguments passed as JSON to execute().
 * @param {'none'|'allowlist'|'open'} [opts.network]  — default 'none'
 * @param {string[]} [opts.allowlist] — hosts/patterns for network=allowlist
 * @param {boolean}  [opts.workspace] — mount the user's per-user workspace
 *                                     directory read-write at /workspace, and
 *                                     normalize any path-shaped params (see
 *                                     PATH_ARG_NAMES) to paths under it.
 *                                     Enables file-op skills without giving
 *                                     them access to the host filesystem.
 * @param {number}   [opts.timeoutMs]
 * @param {AbortSignal} [opts.signal] — kills the run when aborted
 * @param {string}   [opts.memory]    — Docker memory limit (e.g. "256m")
 * @param {string}   [opts.cpus]      — Docker cpu limit (e.g. "0.5")
 * @param {string}   [opts.toolName]  — for logging / egress grants
 * @param {string}   [opts.userId]
 * @returns {Promise<{ stdout, stderr, exitCode, result?, artifacts, runId, scratchDir }>}
 *          `result` is the parsed JSON from stdout if parse succeeded.
 *          Caller must invoke cleanupRun(runId) after consuming artifacts.
 */
async function runPythonSkill(opts) {
    if (!sandboxHostBase) {
        throw new Error('sandboxRunner: host base path not set — call setHostBase() first');
    }
    const {
        code, params = {},
        network = 'none',
        allowlist = [],
        workspace = false,
        timeoutMs = DEFAULT_TIMEOUT_MS,
        // The longest the run may last when it is still receiving data at
        // timeoutMs (see the kill timer). Unset = timeoutMs is final.
        maxTimeoutMs = 0,
        signal = null,
        memory = DEFAULT_MEMORY,
        cpus = DEFAULT_CPUS,
        toolName = 'anonymous',
        userId = null,
        // Per-chat scope so all skills firing in the same conversation
        // share a workspace bucket that can be wiped on conv delete.
        conversationId = null,
        // Explicit bucket override. When set (e.g. 'agent-<apiKeyId>' for Pi /
        // bearer-key callers) it wins over conversationId/global so a single
        // agent gets one persistent, manageable workspace across every turn.
        workspaceBucket = null,
    } = opts;

    if (typeof code !== 'string' || !code.trim()) {
        throw new Error('sandboxRunner: code is required');
    }

    const runId = crypto.randomBytes(12).toString('hex');
    const scratchIn = path.join(SANDBOX_DIR_IN_CONTAINER, runId);
    const scratchHost = path.posix.join(sandboxHostBase, runId);
    const artifactsIn = path.join(scratchIn, 'artifacts');
    const artifactsHost = path.posix.join(scratchHost, 'artifacts');

    // 1. Stage input on disk. umask may strip the mkdir mode bits, so
    // chmod explicitly after create — the artifacts dir MUST be writable
    // by the container's unprivileged user (uid 1000 in our image).
    await fs.mkdir(scratchIn, { recursive: true, mode: 0o755 });
    await fs.mkdir(artifactsIn, { recursive: true });
    await fs.chmod(artifactsIn, 0o777);

    // If the tool requests workspace access, stage a per-user workspace dir
    // that will get mounted read-write at /workspace inside the sandbox, and
    // rewrite any path-shaped params to land under it. Workspace paths are
    // bind-mounted — they persist across runs (unlike /artifacts, which is
    // per-run).
    //
    // Path validation failures are returned as a structured result (same as
    // a skill's own runtime error), NOT thrown — so the caller sees
    // `{ success: false, error: "path escapes workspace: ..." }` instead of
    // a generic "Skill execution failed".
    // Optional per-skill escape hatch. File-op skills benefit from the
    // automatic path-rewriting (any `path` / `filePath` gets rerouted
    // under /workspace), but skills that use param names like `path`
    // for non-filesystem values — e.g. git_log's repo-relative path
    // filter — need to opt out. Default stays on to preserve the
    // existing hardening for every built-in that relied on it.
    const pathNormalize = opts.pathNormalize !== false;
    let workspaceInfo = null;
    let resolvedParams = params;
    let pathResolutions = [];
    if (workspace) {
        workspaceInfo = await ensureWorkspace(userId, conversationId, workspaceBucket);
        try {
            if (pathNormalize) {
                resolvedParams = normalizePathArgs(params, workspaceInfo.containerMount);
                // A read-only path arg pointing at a file that isn't there is
                // almost always a name the model could not transcribe, not a
                // genuinely absent file. Recover it here — before the skill
                // runs — so every file-reading skill gets the same second
                // chance instead of each one growing its own handler.
                const recovered = await resolveMissingReadPaths(
                    toolName, resolvedParams, workspaceInfo, workspaceInfo.containerMount,
                );
                resolvedParams = recovered.params;
                pathResolutions = recovered.resolutions;
                if (pathResolutions.length) {
                    console.log('[sandboxRunner] path recovery:', toolName,
                        pathResolutions.map(r => `${r.from} -> ${r.to}`).join(', '));
                }
                // Code-execution tools carry their input paths as LITERALS in
                // the source, which the arg resolver above cannot reach. Fix a
                // mangled upload/archive path in the code itself, for both the
                // inline `code` arg and a `codeFile` on disk.
                if (toolName === 'run_python' || toolName === 'run_node') {
                    try {
                        const codeResolutions = [];
                        if (typeof resolvedParams.code === 'string' && resolvedParams.code) {
                            const r = await resolveCodePathLiterals(resolvedParams.code, workspaceInfo, workspaceInfo.containerMount);
                            if (r.resolutions.length) {
                                if (resolvedParams === params) resolvedParams = { ...params };
                                resolvedParams.code = r.code;
                                codeResolutions.push(...r.resolutions);
                            }
                        }
                        const cf = resolvedParams.codeFile;
                        if (typeof cf === 'string' && cf && (cf === workspaceInfo.containerMount || cf.startsWith(workspaceInfo.containerMount + '/'))) {
                            const cfLocal = path.join(workspaceInfo.localInContainer, cf.slice(workspaceInfo.containerMount.length + 1));
                            if (await staysInside(workspaceInfo.localInContainer, cfLocal)) {
                                const original = await fs.readFile(cfLocal, 'utf8').catch(() => null);
                                if (original != null) {
                                    const r = await resolveCodePathLiterals(original, workspaceInfo, workspaceInfo.containerMount);
                                    if (r.resolutions.length && r.code !== original) {
                                        await fs.writeFile(cfLocal, r.code);
                                        codeResolutions.push(...r.resolutions);
                                    }
                                }
                            }
                        }
                        if (codeResolutions.length) {
                            pathResolutions = pathResolutions.concat(codeResolutions);
                            console.log('[sandboxRunner] code-path recovery:', toolName,
                                codeResolutions.map(r => `${r.from} -> ${r.to}`).join(', '));
                        }
                    } catch (e) {
                        console.warn('[sandboxRunner] code-path recovery skipped:', e.message);
                    }
                }
            }
        } catch (pathErr) {
            await cleanupRun(runId).catch(() => {});
            return {
                runId,
                scratchDir: scratchIn,
                artifactsDir: artifactsIn,
                stdout: '',
                stderr: '',
                exitCode: 0,
                timedOut: false,
                durationMs: 0,
                result: { success: false, error: pathErr.message || String(pathErr) },
                parseError: null,
                artifacts: [],
                network,
                sandboxed: await runscAvailable(),
            };
        }
    }
    await fs.writeFile(path.join(scratchIn, 'params.json'), JSON.stringify(resolvedParams));

    // A small harness wraps the user's code so we control stdout framing.
    // `execute(params)` is the convention the existing skill catalog already
    // uses, so dropping in existing skill code works unchanged.
    const harness = `
import json, sys, os, traceback

try:
    with open('/work/params.json') as f:
        _params = json.load(f)
except Exception as e:
    print(json.dumps({"success": False, "error": f"failed to load params: {e}"}))
    sys.exit(1)

# --- user skill code starts ---
${code}
# --- user skill code ends ---

try:
    _result = execute(_params)  # convention
    if not isinstance(_result, dict):
        _result = {"success": False, "error": "skill must return a dict"}
    print(json.dumps(_result))
except Exception as _e:
    print(json.dumps({
        "success": False,
        "error": str(_e),
        "traceback": traceback.format_exc(limit=10),
    }))
    sys.exit(1)
`;
    if (opts.cmd) {
        // Generic exec mode (non-Python languages, e.g. Java). The caller
        // supplies an explicit container command and the source files to
        // stage under /work; the Python `skill.py` harness/`execute()`
        // convention is skipped entirely. The caller reads raw
        // stdout/stderr/exitCode from the result (no JSON result envelope).
        for (const [name, content] of Object.entries(opts.files || {})) {
            const safe = path.basename(name);
            if (!safe || safe.startsWith('.') || safe.includes('..')) continue;
            await fs.writeFile(path.join(scratchIn, safe), content);
        }
    } else {
        await fs.writeFile(path.join(scratchIn, 'skill.py'), harness);
    }

    // 2. Build container config
    const useRunsc = await runscAvailable();
    const env = [];
    let networkMode = 'none';
    let egressToken = null;
    let isolatedNet = null;

    if (network === 'none') {
        networkMode = 'none';
    } else if (network === 'allowlist') {
        if (!allowlist.length) {
            await cleanupRun(runId).catch(() => {});
            throw new Error('sandboxRunner: network=allowlist requires non-empty allowlist');
        }
        // While Tor or Proton VPN is on, the container joins the sandbox
        // network, which has no route to the internet: only the egress proxy
        // and the DNS forwarder of this server are reachable from it, so a raw
        // socket or a lookup cannot leave from this server's own address
        // (services/sandboxNet.js). Otherwise the project network, as before.
        isolatedNet = await require('./sandboxNet').current().catch(() => null);
        networkMode = isolatedNet ? isolatedNet.name : DEFAULT_NETWORK_NAME;
        // Its lookups go through a tunnel; have one open by the time it asks.
        if (isolatedNet) { try { require('./routedDns').warm(); } catch (_) {} }
        egressToken = egressProxy.issueGrant({
            allowlist, toolName, userId,
            ttlMs: timeoutMs + 5_000,          // extended while the run is kept going for arriving data
        });
        const host = process.env.EGRESS_HOST || 'webapp';
        const port = egressProxy.PROXY_PORT || 3180;
        // Pre-resolve the proxy host. runsc's in-kernel DNS resolver
        // doesn't always see docker-network hostnames like "webapp"; by
        // resolving at grant time we give the sandbox a literal IP that
        // works whether it's using runc or runsc.
        let proxyHost = host;
        if (isolatedNet) proxyHost = isolatedNet.selfIp;
        else {
            try {
                const { resolve4 } = require('dns').promises;
                const addrs = await resolve4(host);
                if (addrs && addrs.length) proxyHost = addrs[0];
            } catch { /* fall back to the hostname — may still work under runc */ }
        }
        // Embed the token as Basic-auth credentials in the proxy URL so any
        // HTTP client that reads HTTPS_PROXY picks it up automatically
        // (git, curl, wget). Skills that use Python `requests` still see
        // SANDBOX_EGRESS_TOKEN for explicit Bearer use if they prefer.
        const proxyBase = `http://:${egressToken}@${proxyHost}:${port}`;
        env.push(
            `HTTP_PROXY=${proxyBase}`,
            `HTTPS_PROXY=${proxyBase}`,
            `http_proxy=${proxyBase}`,
            `https_proxy=${proxyBase}`,
            // Node's http/https/fetch follow HTTP(S)_PROXY only with this
            // (Node 22.21+): without it run_node / npm scripts went out
            // directly on the Docker bridge, around the proxy and Tor.
            'NODE_USE_ENV_PROXY=1',
            'NODE_OPTIONS=--disable-warning=UNDICI-EHPA',
            `SANDBOX_EGRESS_TOKEN=${egressToken}`,
            `SANDBOX_EGRESS_HOST=${proxyHost}`,
            `SANDBOX_EGRESS_PORT=${port}`,
        );
        if (isolatedNet) env.push('SANDBOX_NET_ISOLATED=1');
    } else if (network === 'open') {
        networkMode = 'bridge';
    } else {
        await cleanupRun(runId).catch(() => {});
        throw new Error(`sandboxRunner: unknown network tier "${network}"`);
    }

    if (workspaceInfo) {
        env.push(`USER_WORKSPACE=${workspaceInfo.containerMount}`);
        // Auto-persist pip installs across runs without the model needing to
        // know about /workspace at all. Plain `pip install yt-dlp` honors
        // PIP_TARGET as the default --target, so the install lands under
        // /workspace/.deps (per-conversation, persistent). PYTHONPATH then
        // makes the installed package importable in this and every future
        // call without `sys.path.insert` boilerplate. The model was
        // re-installing to /tmp on every turn because plain `pip install`
        // appeared to "just work" but evaporated under the read-only rootfs;
        // this makes it actually work.
        const depsDir = `${workspaceInfo.containerMount}/.deps`;
        env.push(
            `PIP_TARGET=${depsDir}`,
            // Pip otherwise complains "Target path exists but is not a
            // directory" if the user previously created /workspace/.deps
            // as a file by accident; --upgrade flag is the workaround pip
            // documents. Setting it here keeps `pip install <pkg>` idempotent.
            `PIP_DISABLE_PIP_VERSION_CHECK=1`,
            `PYTHONPATH=${depsDir}`,
        );
    }

    // DNS fix for gVisor (runsc). On a user-defined Docker network the
    // container's /etc/resolv.conf points at Docker's embedded resolver
    // 127.0.0.11, which gVisor's userspace netstack can't reach (it depends on
    // host iptables NAT that gVisor bypasses) — so EVERY hostname lookup fails
    // with "Temporary failure in name resolution" even though the path to a
    // real resolver works. `--dns` doesn't help: on user networks Docker keeps
    // 127.0.0.11 and only repoints its upstream. Bind a resolv.conf that lists
    // the network's OWN resolvers first (so corporate/LAN names resolve and
    // environments that block public DNS still work), with 8.8.8.8/1.1.1.1 as
    // fallbacks. Only for runsc + networked tiers ('none' has no network; under
    // runc 127.0.0.11 is reachable so we leave it alone). Well-behaved HTTP
    // clients still honor HTTP(S)_PROXY, so the allowlist/private-IP checks at
    // the egress proxy continue to apply to proxied traffic on the allowlist tier.
    const dnsBinds = [];
    if (isolatedNet) {
        // On the sandbox network the only resolver is this server's DNS
        // forwarder, which answers through the web routing (Tor / Proton VPN).
        try {
            await fs.writeFile(path.join(scratchIn, 'resolv.conf'), `nameserver ${isolatedNet.selfIp}\noptions timeout:5 attempts:2\n`);
            dnsBinds.push(`${path.posix.join(scratchHost, 'resolv.conf')}:/etc/resolv.conf:ro`);
        } catch (_) { /* without it names do not resolve in the container; proxied HTTP still works */ }
    } else if (useRunsc && networkMode !== 'none') {
        const hostResolvers = await getHostResolvers();
        // Network DNS first, public fallbacks after; dedupe. glibc reads at most
        // MAXNS (3) nameservers, so cap the list.
        const servers = [...new Set([...hostResolvers, ...SANDBOX_DNS])].slice(0, 3);
        if (servers.length) {
            // timeout:2 attempts:1 — if the primary (network) resolver is slow or
            // down, glibc moves to the next entry (the public fallback) quickly.
            const resolvConf = servers.map(s => `nameserver ${s}`).join('\n') + '\noptions timeout:2 attempts:1\n';
            try {
                await fs.writeFile(path.join(scratchIn, 'resolv.conf'), resolvConf);
                dnsBinds.push(`${path.posix.join(scratchHost, 'resolv.conf')}:/etc/resolv.conf:ro`);
            } catch (_) { /* fall back to the default resolv.conf — DNS may fail under gVisor */ }
        }
    }

    const memoryBytes = parseMemory(memory);
    const nanoCpus = Math.round(parseFloat(cpus) * 1e9);

    // Run the sandbox as root so analysis/file tools can read and traverse the
    // workspace regardless of what uid/mode an earlier extraction or carve left
    // behind. The uid-1000 default hit EACCES on a root-owned 0600 carved PE
    // (and on files chowned to another uid, or inside a 0700 dir) — the
    // recurring "permission denied" in binary/malware analysis. gVisor (runsc)
    // stays the security boundary regardless of in-container uid, so root here
    // is still confined; DAC_OVERRIDE/DAC_READ_SEARCH restore root's normal
    // permission bypass despite CapDrop:['ALL']. Only under gVisor: with the
    // runc dev-fallback, in-container root is host-adjacent, so we keep uid 1000
    // there. SANDBOX_RUN_AS_ROOT=0 opts out.
    const runAsRoot = useRunsc && process.env.SANDBOX_RUN_AS_ROOT !== '0';
    // Writable rootfs + install capabilities so apt-get/dpkg (and other tools
    // that must write outside /tmp and /workspace) can run. Opt-in: it drops the
    // immutable-rootfs guarantee for the run, so enable only on a trusted host
    // (SANDBOX_WRITABLE_ROOT=1) or per skill (opts.writableRoot). apt also needs
    // a network tier (allowlist/open) with the package repos reachable.
    const writableRoot = process.env.SANDBOX_WRITABLE_ROOT === '1' || !!opts.writableRoot;
    const sandboxCaps = runAsRoot
        ? ['DAC_OVERRIDE', 'DAC_READ_SEARCH', ...(writableRoot ? ['CHOWN', 'FOWNER', 'SETUID', 'SETGID'] : [])]
        : [];

    // 3. Create + start + wait with timeout
    const start = Date.now();
    let container, stdout = '', stderr = '', exitCode = -1, timedOut = false;
    let timeoutReason = '', extendedByData = false, netBytes = 0, slowHandover = null;
    try {
        container = await docker.createContainer({
            Image: SANDBOX_IMAGE,
            Cmd: opts.cmd || ['python3', '/work/skill.py'],
            WorkingDir: '/work',
            Env: env,
            User: runAsRoot ? '0:0' : undefined, // root under gVisor (see note above); image default (uid 1000) otherwise
            AttachStdout: true,
            AttachStderr: true,
            HostConfig: {
                AutoRemove: false, // we remove explicitly so we can inspect first
                ReadonlyRootfs: !writableRoot,
                Runtime: useRunsc ? 'runsc' : undefined,
                Memory: memoryBytes,
                NanoCpus: nanoCpus,
                PidsLimit: 256,
                CapDrop: ['ALL'],
                CapAdd: sandboxCaps,
                SecurityOpt: ['no-new-privileges'],
                // Output is read from the attached stream; Docker's own copy on
                // disk has no size limit (a print loop writes 100+ MB/s of it).
                LogConfig: { Type: 'none', Config: {} },
                NetworkMode: networkMode,
                Binds: [
                    `${scratchHost}:/work:ro`,
                    `${artifactsHost}:/artifacts:rw`,
                    ...(workspaceInfo ? [`${workspaceInfo.hostMount}:/workspace:rw`] : []),
                    ...dnsBinds,
                ],
                Tmpfs: { '/tmp': 'rw,size=64m,mode=1777' },
            },
        });

        // Attach stdout/stderr stream before starting
        const logStream = await container.attach({
            stream: true, stdout: true, stderr: true,
        });
        const outS = new PassThrough();
        const errS = new PassThrough();
        // Capped while it arrives: a script printing in a loop would otherwise
        // fill this server's memory until its time limit.
        outS.setEncoding('utf8').on('data', c => { if (stdout.length <= MAX_OUTPUT) stdout += c; });
        errS.setEncoding('utf8').on('data', c => { if (stderr.length <= MAX_OUTPUT) stderr += c; });
        container.modem.demuxStream(logStream, outS, errS);
        // Docker closes the attach stream once the container exits and all of
        // its output has been delivered, so "the stream ended" is the precise
        // signal that stdout/stderr are complete. Resolving on it lets the
        // common case (a few KB of JSON) proceed immediately instead of always
        // sleeping out a fixed flush budget.
        let logStreamEnded = false;
        const logStreamDone = new Promise(resolve => {
            const done = () => { logStreamEnded = true; resolve(); };
            logStream.once('end', done);
            logStream.once('close', done);
            logStream.once('error', done);
        });

        await container.start();
        // The time limit counts from here; the grant was issued before the
        // container was created, which can take a while on a busy host.
        if (egressToken) egressProxy.extendGrant(egressToken, timeoutMs + 5_000);

        // Bind the egress grant to this container's bridge IP so clients
        // that don't forward proxy URL userinfo on CONNECT (Python's
        // urllib stack — pip, requests, urllib.request) authenticate by
        // source IP. curl/git keep working through Proxy-Authorization;
        // either path applies the same allowlist + private-network checks.
        //
        // Under runsc (gVisor) the IP is NOT always populated in the first
        // inspect right after start() — gVisor attaches its netstack a beat
        // later, so a single read often returned "" and bindGrantToIp was
        // skipped, leaving the WHOLE run getting 407 from the egress proxy.
        // Poll briefly until the IP appears (or the container exits) instead of
        // giving up after one read. The window is small — the IP normally shows
        // within tens of ms, well before the Python workload finishes booting
        // under gVisor and issues its first request.
        if (egressToken) {
            const deadline = Date.now() + 1500;
            let bound = false;
            while (!bound && Date.now() < deadline) {
                try {
                    const info = await container.inspect();
                    const nets = info && info.NetworkSettings && info.NetworkSettings.Networks;
                    const netInfo = nets && (nets[networkMode] || nets[DEFAULT_NETWORK_NAME]);
                    const ip = netInfo && netInfo.IPAddress;
                    if (ip) {
                        egressProxy.bindGrantToIp(egressToken, ip);
                        bound = true;
                        break;
                    }
                    // Container finished before an IP ever appeared (fast skill
                    // with no network use) — nothing to bind, stop polling.
                    const st = info && info.State;
                    if (st && st.Running === false && st.Status === 'exited') break;
                } catch (_) { /* mid-setup or already gone — retry until deadline */ }
                await new Promise(r => setTimeout(r, 25));
            }
            // curl/git still authenticate via the Basic-auth proxy URL even if
            // the IP never bound, so a miss here is degraded, not broken.
        }

        // The kill timer MUST be cleared once the container exits on its own.
        // Losing the handle left one pending timer per skill call — each holding
        // the container object alive for the whole timeout (30s by default, up to
        // several minutes for the long-running skills) and then firing a doomed
        // `container.kill()` against a container that had already been removed.
        let killTimer, onAbort;
        try {
            const waitResult = await Promise.race([
                container.wait(),
                new Promise(resolve => {
                    if (!signal) return;
                    onAbort = async () => {
                        try { await container.kill({ signal: 'SIGKILL' }); } catch (_) {}
                        resolve({ StatusCode: 137 });
                    };
                    if (signal.aborted) onAbort();
                    else signal.addEventListener('abort', onAbort, { once: true });
                }),
                new Promise(resolve => {
                    const runStartedAt = Date.now();
                    // The time limit. A run that is still RECEIVING DATA when
                    // it is reached (a download, a large API answer, a slow
                    // route) is not stopped: it goes on for as long as bytes
                    // keep arriving through the egress proxy, and ends when
                    // none have for STALL_MS, or at the ceiling maxTimeoutMs.
                    const ceilingMs = Math.max(timeoutMs, Number(maxTimeoutMs) || 0);
                    const stop = async (reason) => {
                        timedOut = true;
                        timeoutReason = reason;
                        try { await container.kill({ signal: 'SIGKILL' }); } catch (_) {}
                        resolve({ StatusCode: 137 });
                    };
                    const check = () => {
                        const ran = Date.now() - runStartedAt;
                        if (ran >= ceilingMs) return stop(extendedByData ? 'ceiling' : 'limit');
                        const act = egressToken ? egressProxy.grantActivity(egressToken) : null;
                        const flowing = !!(act && act.lastDataAt && Date.now() - act.lastDataAt < STALL_MS && act.bytesIn + act.bytesOut >= STALL_MIN_BYTES);
                        if (!flowing) return stop(extendedByData ? 'stalled' : 'limit');
                        if (!extendedByData) {
                            extendedByData = true;
                            console.log(`[sandboxRunner] ${toolName || 'skill'}: time limit of ${Math.round(timeoutMs / 1000)} s reached while data is still arriving (${Math.round(act.bytesIn / 1024)} KB so far) — letting it run`);
                        }
                        netBytes = act.bytesIn;
                        egressProxy.extendGrant(egressToken, STALL_MS + 30_000);
                        killTimer = setTimeout(check, Math.min(STALL_CHECK_MS, ceilingMs - ran));
                    };
                    killTimer = setTimeout(check, timeoutMs);
                }),
            ]);
            exitCode = waitResult.StatusCode;
        } finally {
            clearTimeout(killTimer);
            if (signal && onAbort) signal.removeEventListener('abort', onAbort);
        }

        // Wait for the last bytes, but only as long as they actually take.
        // Bounded by the same 80ms the blind sleep used, so a stream that never
        // closes (killed container) can't hold the call open.
        if (!logStreamEnded) {
            let flushTimer;
            await Promise.race([
                logStreamDone,
                new Promise(r => { flushTimer = setTimeout(r, 80); }),
            ]);
            clearTimeout(flushTimer);
        }
    } catch (err) {
        stderr = (stderr || '') + `\n[sandboxRunner error: ${err.message}]`;
        exitCode = -1;
    } finally {
        if (container) {
            // Fire-and-forget. The container has already exited and its output is
            // fully captured, so removal is pure cleanup that the caller has no
            // reason to wait for — yet awaiting it added a measured 170-230ms to
            // EVERY skill tool call on this host (`docker rm -f` timed directly).
            // The bind-mounted scratch/workspace dirs live on the host and are
            // unmounted the moment the container stops, so `cleanupRun()` deleting
            // them later cannot race this. Errors were already swallowed.
            container.remove({ force: true }).catch(() => {});
        }
        if (egressToken) {
            const act = egressProxy.grantActivity(egressToken);
            if (act) { netBytes = Math.max(netBytes, act.bytesIn); slowHandover = act.slowHandover || null; }
            egressProxy.revokeGrant(egressToken);
        }
    }

    const durationMs = Date.now() - start;

    // Cap captured output sizes
    if (stdout.length > MAX_OUTPUT) stdout = stdout.slice(0, MAX_OUTPUT) + '\n[stdout truncated]';
    if (stderr.length > MAX_OUTPUT) stderr = stderr.slice(0, MAX_OUTPUT) + '\n[stderr truncated]';

    // 5. Parse stdout as JSON (skill convention).
    //
    // The harness writes a single-line `json.dumps(_result)` as the last
    // thing on stdout, but many third-party libraries (yt-dlp's progress
    // bar, tqdm, requests verbose mode, ML training spinners) print to
    // stdout too. A strict whole-stdout parse fails the moment any of
    // those leak through, even when the skill ran perfectly. Try the
    // whole buffer first; if that fails, walk back from the end looking
    // for a parseable JSON line.
    let result = null;
    let parseError = null;
    const trimmed = stdout.trim() || 'null';
    try {
        result = JSON.parse(trimmed);
    } catch (e) {
        parseError = e.message;
        // Treat \r as a line separator too. Progress bars (yt-dlp, tqdm,
        // wget) rewrite a single terminal line using bare \r, so they
        // arrive as one long "line" if you only split on \n.
        const lines = trimmed.split(/\r\n|\r|\n/);
        for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i].trim();
            if (!line) continue;
            // Cheap shape filter so we don't burn cycles JSON-parsing
            // every progress line. The harness output is always a top-
            // level JSON object — array results are wrapped in a dict.
            if (!line.startsWith('{') || !line.endsWith('}')) continue;
            try {
                result = JSON.parse(line);
                parseError = null;
                break;
            } catch { /* keep walking */ }
        }
    }

    // 6. Collect artifact file list
    let artifacts = [];
    try {
        const entries = await fs.readdir(artifactsIn, { withFileTypes: true });
        for (const e of entries) {
            if (!e.isFile()) continue;
            const stat = await fs.stat(path.join(artifactsIn, e.name));
            artifacts.push({
                name: e.name,
                size: stat.size,
                containerPath: path.join(artifactsIn, e.name),
            });
        }
    } catch (_) { /* no artifacts */ }

    // 6b. Also promote files written to /workspace/artifacts/ during this
    // run. The chat model's natural instinct when asked to "download" a
    // file is to put it under /workspace/artifacts/ — but only the per-run
    // /artifacts/ mount is what surfaces as a download. Without this
    // promotion step, a file created by run_python and then copy_file'd
    // into /workspace/artifacts/ silently never appears.
    //
    // We use Math.max(mtime, ctime) against `start` so files left over
    // from prior turns don't re-surface every time. ctime is critical
    // because copy_file/shutil.copy2 (Python convention used by the
    // copy_file skill) preserves the SOURCE's mtime on the destination —
    // so a file copied into /workspace/artifacts/ during this run has an
    // mtime older than start and would be falsely skipped if we only
    // checked mtime. ctime ('change time') updates whenever the inode is
    // created or its metadata changes, so a freshly-copied file's ctime
    // is always within the run window. Skip dotfiles / `..` names since
    // the artifact endpoint would reject them anyway.
    if (workspaceInfo) {
        const wsArtifactsDir = path.join(workspaceInfo.localInContainer, 'artifacts');
        await dropOutwardLinks(workspaceInfo.localInContainer, { entries: true });
        try {
            const wsEntries = await fs.readdir(wsArtifactsDir, { withFileTypes: true });
            const seen = new Set(artifacts.map(a => a.name));
            for (const e of wsEntries) {
                if (!e.isFile()) continue;
                if (e.name.startsWith('.') || e.name.includes('..')) continue;
                if (seen.has(e.name)) continue;
                const srcPath = path.join(wsArtifactsDir, e.name);
                let stat;
                try { stat = await fs.stat(srcPath); } catch { continue; }
                const newest = Math.max(stat.mtimeMs, stat.ctimeMs);
                if (!stat.isFile() || newest < start) continue;
                const destPath = path.join(artifactsIn, e.name);
                try {
                    await fs.copyFile(srcPath, destPath);
                } catch (copyErr) {
                    console.warn(
                        '[sandboxRunner] failed to promote workspace artifact:',
                        e.name, copyErr.message,
                    );
                    continue;
                }
                seen.add(e.name);
                artifacts.push({
                    name: e.name,
                    size: stat.size,
                    containerPath: destPath,
                });
            }
        } catch { /* no /workspace/artifacts/ — nothing to promote */ }
    }

    // 6c. Tell the model which path actually got read. Without this it keeps
    // re-typing the name it invented on every follow-up call (and each variant
    // is a fresh fingerprint, so the arg-repeat loop guard never catches it).
    if (pathResolutions.length && result && typeof result === 'object' && !Array.isArray(result)) {
        result.resolvedPaths = pathResolutions;
        if (result.success !== false) {
            const pairs = pathResolutions
                .map(r => `'${r.from}' -> '${r.to}'`).join('; ');
            const note = `Auto-resolved a path that does not exist as given: ${pairs}. `
                + 'The second path is the real one — use it verbatim from now on; '
                + 'do not retype or reconstruct the original.';
            result.note = result.note ? `${result.note} ${note}` : note;
        }
    }

    return {
        runId,
        scratchDir: scratchIn,
        artifactsDir: artifactsIn,
        stdout,
        stderr,
        exitCode,
        timedOut,
        durationMs,
        result,
        parseError,
        artifacts,
        network,
        // How a time-limited run ended: 'limit' (its time was up), 'stalled'
        // (it had been given more time for arriving data, which then stopped),
        // 'ceiling' (still receiving at the longest a run may last).
        timeoutReason: timedOut ? timeoutReason : '',
        extendedByData,
        netBytes,
        // Set when the proxy closed a crawling transfer so it is made again on a faster route.
        slowHandover,
        isolatedNet: !!isolatedNet,
        sandboxed: useRunsc,
        pathResolutions,
    };
}

// ---------------------------------------------------------------------------
// Workspace helpers
// ---------------------------------------------------------------------------

// Per-user workspace root inside the webapp container. The sibling host path
// is derived from hostModelsPath (set once at boot via setHostBase).
const WORKSPACE_DIR_IN_CONTAINER = '/models/.modelserver/workspaces';
const CONTAINER_MOUNT = '/workspace';

// Param names treated as paths — rewritten to land under /workspace and
// rejected if they attempt traversal out of it. Covers the naming used by
// the default skill catalog (filePath, dirPath, sourcePath, destPath, path,
// directory). Skill authors who want a path arg under a custom name can
// call normalizePathArgs themselves in skill.py.
const PATH_ARG_NAMES = [
    'filePath', 'dirPath', 'sourcePath', 'destPath',
    'path', 'directory', 'src', 'dest', 'target',
    'from', 'to', 'output', 'input',
    // download_file / screenshot use `savePath`; tar_extract / unzip_file
    // use `tarPath` / `zipPath` / `extractPath`. Without these, the model's
    // very natural `/tmp/foo.tgz` never gets rewritten to `/workspace/foo.tgz`
    // and the file disappears between calls.
    'savePath', 'tarPath', 'zipPath', 'extractPath',
    // convert_image (Pillow) reads `inputPath` and writes `outputPath`; without
    // rewriting these, a bare/`/tmp` path isn't routed under /workspace and the
    // in/out files don't line up with the mounted bucket.
    'inputPath', 'outputPath',
    // run_python/run_node's large-script escape hatch: a /workspace .py/.js path
    // passed instead of inline `code` (which truncates at the tool-call arg token
    // cap). Rewriting it lets the model pass `script.py` or `/workspace/script.py`
    // interchangeably and still have the runner find it inside the sandbox.
    'codeFile',
    // create_xlsx's large-dataset escape hatch: a /workspace JSON path of rows.
    'rowsFile',
    // create_pdf / create_docx large-body escape hatch: a /workspace path of
    // markdown written via create_file/append_to_file. The WRITER (create_file)
    // already routes a bare/`/tmp` path under /workspace via these same rules,
    // so the READER must too — otherwise the model writes to
    // `/workspace/tmp/report.md` but create_pdf reads `/tmp/report.md` literally
    // and 404s ("contentFile not found"). Mirrors rowsFile above.
    'contentFile', 'content_file',
    // Path params of skills migrated into the workspace sandbox after the
    // ocr_image ENOENT incident (each ran in-process — where /workspace does
    // not exist — because its name was missing from WORKSPACE_SANDBOX_DEFAULTS):
    //   imagePath  — ocr_image;      videoPath/outputDir — analyze_video
    //   emailPath  — read_email_file; mdPath — markdown_to_html
    //   htmlPath   — html_to_pdf;     path2 — spreadsheet_query's second file
    // Without these a bare filename ("image.png") is never rerouted under
    // /workspace and the skill 404s even though the upload is right there.
    // (git_* repoPath is deliberately NOT listed — those skills declare
    // pathNormalize:false because their path args are repo-relative filters.)
    'imagePath', 'videoPath', 'outputDir', 'emailPath', 'mdPath', 'htmlPath',
    'path2',
];

// ---------------------------------------------------------------------------
// Missing-file recovery for READ-ONLY path args
// ---------------------------------------------------------------------------
//
// Models cannot transcribe an awkward filename. This is the same failure class
// already fixed for archive ids (_closestArchiveRef) and clone dirs
// (git_clone_shallow's legible dir names + _auto_resolve_dir): the model
// "normalizes" what it reads, and every mangled retry is a NEW string, so the
// arg-repeat loop guard never fires and it spirals.
//
// Live case (2026-08-12): a paste-as-file upload landed at
//   /workspace/uploads/pasted-text-2026-08-12T19-03-14.txt
// and the model asked for `...T19:03:14.txt` — it restored the ISO-8601 colons
// it "knew" belonged there. read_file's recovery matched basenames EXACTLY, so
// there was no way back; the turn burned 8 tool calls (read_file x4 incl. a
// loop_detected clamp, list_directory, 3 unrelated web searches) and never read
// the file. list_directory had ALREADY printed the true name — re-reading it
// did not help, because the name itself is what the model cannot reproduce.
//
// So resolution belongs at the choke point every skill passes through, not in
// one skill's error handler. This runs right after normalizePathArgs: if a
// read-only path arg does not exist on disk, fuzzy-match it against the real
// workspace and rewrite the arg before the skill ever runs.
//
// STRICTLY read-intent args only, and only where a wrong pick comes straight
// back to the model as content it can see is wrong. Three categories are
// deliberately EXCLUDED — adding them would trade a loud 404 for a silent
// wrong answer:
//   1. WRITE targets (create_file, append_to_file, replace_lines,
//      query_sqlite(readonly:false), and every outputPath / savePath /
//      extractPath / outputDir). Resolving these points a write at an existing
//      similar file and corrupts it.
//   2. Args with a documented INLINE FALLBACK — create_pdf/create_docx
//      `contentFile`, create_xlsx `rowsFile`, html_to_pdf `htmlPath`,
//      run_python/run_node `codeFile`. Those skills deliberately fall back to
//      the inline `content`/`code` when the path is missing (7a8d84a: "a model
//      passing BOTH must never fail on the bogus path"). Resolving the bogus
//      path would feed the WRONG source into the document — or, for
//      run_python/run_node, EXECUTE the wrong program.
//   3. Args whose result leaves the machine or becomes a deliverable —
//      `send_file` (posts to Telegram/Slack: sending the wrong file is
//      outward-facing and irreversible) and `make_downloadable` (publishing the
//      wrong artifact; its missing-source error is tuned guidance that names
//      the right creator skills, and must keep firing).
const RESOLVABLE_READ_PATH_ARGS = {
    read_file: ['filePath'],
    head_file: ['filePath'],
    tail_file: ['filePath'],
    outline_file: ['filePath'],
    get_file_metadata: ['filePath'],
    read_pdf: ['filePath'],
    pdf_page_count: ['filePath'],
    pdf_to_images: ['filePath'],
    read_email_file: ['emailPath'],
    read_xlsx: ['path'],
    csv_describe: ['path'],
    spreadsheet_query: ['path', 'path2'],
    extract_strings: ['path'],
    // Binary analysis reads the file and returns what it is: a wrong pick
    // shows up in the result (name, hash), it cannot overwrite anything.
    binary_info: ['path'],
    decompile: ['path'],
    disassemble: ['path'],
    hex_dump: ['path'],
    gdb_batch: ['path'],
    unpack_binary: ['path'],
    deobfuscate_script: ['path'],
    capabilities: ['path'],
    emulate: ['path'],
    unpack_upx: ['path'],
    inspect_msi: ['path'],
    // Reads the source, writes only its build output.
    compile_code: ['path'],
    build_web_app: ['path'],
    chart_plot: ['path'],
    ocr_image: ['imagePath'],
    transcribe_audio: ['path'],
    analyze_video: ['videoPath'],
    markdown_to_html: ['mdPath'],
    transform_image: ['sourcePath'],
    convert_image: ['inputPath'],
    diff_files: ['file1', 'file2'],
    tar_extract: ['tarPath'],
    unzip_file: ['zipPath'],
};

const RESOLVE_WALK_MAX_FILES = 4000;
const RESOLVE_WALK_MAX_DEPTH = 8;
const RESOLVE_SKIP_DIRS = new Set([
    '.git', 'node_modules', '__pycache__', '.venv', '.deps', '.cache', '.npm',
]);
// Tier-1 (similarity) acceptance. Below MIN we refuse rather than guess; the
// MARGIN keeps us from picking between two near-identical names (chunk-01 vs
// chunk-02), where a wrong pick is worse than the skill's own not-found error.
const RESOLVE_MIN_SIMILARITY = 0.72;
const RESOLVE_MIN_MARGIN = 0.08;

/** Case- and punctuation-insensitive form. `a-b_c.TXT` and `a:b c.txt` both
 *  collapse to `abctxt`, which is exactly the difference between what the
 *  model typed and what is on disk in the reported case. */
function normalizeNameForMatch(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Dice coefficient over character bigrams — cheap, no dependency, and stable
 *  for filename-shaped strings (order-sensitive enough to separate
 *  `report-2026-08.csv` from `report-2025-08.csv`). */
function diceSimilarity(a, b) {
    const A = normalizeNameForMatch(a);
    const B = normalizeNameForMatch(b);
    if (!A || !B) return 0;
    if (A === B) return 1;
    if (A.length < 2 || B.length < 2) return A === B ? 1 : 0;
    const counts = new Map();
    for (let i = 0; i < A.length - 1; i++) {
        const g = A.slice(i, i + 2);
        counts.set(g, (counts.get(g) || 0) + 1);
    }
    let hits = 0;
    for (let i = 0; i < B.length - 1; i++) {
        const g = B.slice(i, i + 2);
        const c = counts.get(g) || 0;
        if (c > 0) { counts.set(g, c - 1); hits++; }
    }
    return (2 * hits) / (A.length - 1 + B.length - 1);
}

/** Files directly inside `dir` (no recursion). */
async function listFilesShallow(dir) {
    const out = [];
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
        if (!e.isFile()) continue;
        out.push({ name: e.name, full: path.join(dir, e.name) });
    }
    return out;
}

/** Bounded recursive walk of the workspace. */
async function listFilesDeep(root) {
    const out = [];
    const queue = [{ dir: root, depth: 0 }];
    while (queue.length && out.length < RESOLVE_WALK_MAX_FILES) {
        const { dir, depth } = queue.shift();
        let entries;
        try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
            if (out.length >= RESOLVE_WALK_MAX_FILES) break;
            if (e.isDirectory()) {
                if (depth >= RESOLVE_WALK_MAX_DEPTH) continue;
                if (RESOLVE_SKIP_DIRS.has(e.name)) continue;
                queue.push({ dir: path.join(dir, e.name), depth: depth + 1 });
            } else if (e.isFile()) {
                out.push({ name: e.name, full: path.join(dir, e.name) });
            }
        }
    }
    return out;
}

/** Pick the one file `wanted` most plausibly meant, or null when the answer is
 *  not obvious. Tiers are tried highest-first and never mixed:
 *    3 — equal ignoring case/punctuation  (`...T19:03:14.txt` = `...T19-03-14.txt`)
 *    2 — one stem is a prefix of the other (the model truncated the name)
 *    1 — bigram similarity above the floor, with a clear margin
 *  Ambiguity at the winning tier returns null: the skill's own not-found error
 *  (which now lists the directory) beats opening the wrong file. */
function pickBestFileMatch(wanted, candidates) {
    if (!candidates.length) return null;
    const wantNorm = normalizeNameForMatch(wanted);
    if (!wantNorm) return null;
    const stemOf = (n) => normalizeNameForMatch(n.replace(/\.[^.]*$/, ''));
    const wantStem = stemOf(wanted);

    const scored = candidates.map(c => {
        const nameNorm = normalizeNameForMatch(c.name);
        const stem = stemOf(c.name);
        let tier = 0;
        if (nameNorm === wantNorm) tier = 3;
        else if (
            wantStem.length >= 6 && stem.length >= 6 &&
            (stem.startsWith(wantStem) || wantStem.startsWith(stem))
        ) tier = 2;
        return { ...c, tier, score: diceSimilarity(wanted, c.name) };
    });

    const bestTier = Math.max(...scored.map(s => s.tier));
    if (bestTier === 0) {
        const ranked = scored.sort((a, b) => b.score - a.score);
        if (ranked[0].score < RESOLVE_MIN_SIMILARITY) return null;
        if (ranked.length > 1 && ranked[0].score - ranked[1].score < RESOLVE_MIN_MARGIN) return null;
        return ranked[0];
    }
    const top = scored.filter(s => s.tier === bestTier).sort((a, b) => b.score - a.score);
    if (top.length > 1 && top[0].score - top[1].score < RESOLVE_MIN_MARGIN) return null;
    return top[0];
}

// Input-only directories: a mangled path literal under one of these is
// unambiguously a READ of something already on disk (an upload, an extracted
// archive), never a file the script is about to WRITE (outputs go to
// artifacts/). Restricting the code-literal resolver to these means it can
// never silently redirect a write and corrupt a different file.
const CODE_INPUT_DIRS = ['uploads', 'archives'];

// A path literal that is NOT a plain read — a template the script fills in at
// run time, or a WRITE target. The input-dir scope above assumed a script only
// ever READS from uploads/, but a model routinely writes derived files right
// next to the input (`<upload>_big.png`, `crop_%s.png`) — and rewriting THAT
// literal to the upload it was derived from made `im.save()` overwrite the
// user's original file (live: a 13 KB screenshot became an 8 MB upscale).
const CODE_LITERAL_TEMPLATE_RE = /[{}%$*?<>|]/;
// Method/function calls whose FIRST argument is a destination.
const WRITE_CALL_RE = /(?:\.(?:save|savefig|to_csv|to_excel|to_json|to_parquet|to_pickle|to_hdf|to_feather|to_html|to_sql|write_text|write_bytes|write_image|imwrite|imsave|writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|mkdir|mkdirSync|mkdirp|makedirs|touch|unlink|unlinkSync|remove|rm|rmSync|rmdir|rmtree|truncate)|\b(?:imwrite|imsave|savefig|makedirs|mkdir|unlink|remove|rmtree|writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|touch))\s*\(\s*(?:f|r|b|u|rb|br)?['"`]?TOKEN/;
// Calls whose SECOND argument is a destination (copy/move/rename/link).
const WRITE_SECOND_ARG_RE = /\b(?:copy|copy2|copyfile|copytree|move|rename|renames|replace|link|symlink|copyFile|copyFileSync|renameSync|cp|cpSync)\s*\([^()]*?,\s*(?:f|r|b|u)?['"`]?TOKEN/;
// open(path, 'w'/'a'/'x'/'wb'…) — a write mode in the second position.
const OPEN_WRITE_RE = /\bopen\s*\(\s*(?:f|r|b|u)?['"`]TOKEN['"`]\s*,\s*(?:mode\s*=\s*)?['"][wax]/;
// Path(TOKEN).write_*/mkdir/touch/unlink
const PATHLIB_WRITE_RE = /\bPath\s*\(\s*(?:f|r|b|u)?['"`]TOKEN['"`]\s*\)\s*\.(?:write_text|write_bytes|mkdir|touch|unlink|rmdir|rename|replace)/;
// Assigned to an output-named variable, a shell redirect, or an -o/--output flag.
const OUTPUT_VAR_RE = /\b(?:out|output|dest|dst|target|save|result|export|artifact|report|final|new|tmp|temp)[A-Za-z0-9_]*\s*[:=]\s*(?:f|r|b|u)?['"`]TOKEN/i;
const SHELL_OUT_RE = /(?:>>?|\s-o|--out(?:put)?(?:=|\s))\s*['"`]?TOKEN/;

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** True when ANY occurrence of `token` in `code` sits in a write/delete
 *  position. Conservative on purpose: a miss means one mangled input path goes
 *  unrecovered (the skill's ENOENT hint still fires); a false negative here
 *  means a script writes over a user's file. */
function isWriteContextLiteral(code, token) {
    const tok = escapeRe(token);
    const patterns = [WRITE_CALL_RE, WRITE_SECOND_ARG_RE, OPEN_WRITE_RE, PATHLIB_WRITE_RE, OUTPUT_VAR_RE, SHELL_OUT_RE]
        .map(re => new RegExp(re.source.replace(/TOKEN/g, tok), re.flags));
    let idx = code.indexOf(token);
    while (idx !== -1) {
        const win = code.slice(Math.max(0, idx - 240), idx + token.length + 64);
        if (patterns.some(re => re.test(win))) return true;
        idx = code.indexOf(token, idx + token.length);
    }
    return false;
}

/** `<real-stem><suffix>` / `<prefix><real-stem>` with the requested name LONGER
 *  than the file it would resolve to: the model DERIVED a new name from the
 *  input (`x_big.png`, `crop_x.png`, `x_gray.jpg`), it did not truncate one.
 *  Never resolve those — they are outputs. */
function isDerivedName(wanted, hitName) {
    const stemOf = (n) => String(n).replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const w = stemOf(wanted), h = stemOf(hitName);
    if (!w || !h || h.length < 6 || w.length <= h.length) return false;
    return w.startsWith(h) || w.endsWith(h);
}

/** Resolve mangled `/workspace/...` path LITERALS inside run_python / run_node
 *  code. The arg-path resolver (resolveMissingReadPaths) can't reach these —
 *  a path baked into the source is a string literal, not a tool argument — so
 *  a model that hardcodes an upload's name from memory (wrong date, wrong
 *  extension, truncated) hits FileNotFoundError deep in its own script and,
 *  because it cannot re-transcribe the name any better on the retry, rewrites
 *  the whole script in a loop (live-observed on a .pcap upload 2026-08-13:
 *  `/workspace/uploads/2026-08-15-...pcapng` for a real
 *  `/workspace/uploads/2026-08-12-...pcap`). Scoped to INPUT dirs so it only
 *  ever fixes a read. Returns the rewritten text + what changed; never throws. */
async function resolveCodePathLiterals(codeText, workspaceInfo, mount = CONTAINER_MOUNT) {
    if (typeof codeText !== 'string' || !codeText || !workspaceInfo) {
        return { code: codeText, resolutions: [] };
    }
    const root = workspaceInfo.localInContainer;
    const resolutions = [];
    // Path-shaped tokens under the mount. Stop at whitespace, quotes, and the
    // shell/format punctuation that commonly abuts a path literal.
    const escMount = mount.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`${escMount}/[^\\s'"\`,);:]+`, 'g');
    // A path INSIDE a string literal may legitimately contain spaces —
    // "Windows PowerShell.evtx" is a real upload name. The bare-token scan
    // above stops at the space, "recovers" the fragment
    // `/workspace/uploads/Windows` to the real file and splices the full
    // name over the fragment, leaving the literal's own tail behind:
    // `/workspace/uploads/Windows PowerShell.evtx PowerShell.evtx` — on
    // every call, so the model concluded the platform was mangling its
    // paths (live, 2026-09-13). Quoted literals are therefore scanned
    // FIRST, whole, and a bare fragment that is merely the head of a
    // literal already present in the code is never touched.
    const quotedRe = new RegExp(`(['"\`])(${escMount}/[^'"\`\\n]+?)\\1`, 'g');
    const seen = new Set();
    const dirCache = new Map();
    let out = codeText;
    const quoted = [];
    for (const m of codeText.matchAll(quotedRe)) quoted.push(m[2]);
    const matches = [...quoted, ...(codeText.match(re) || [])];
    for (let token of matches) {
        // Trim a trailing dot the regex may have caught from prose.
        token = token.replace(/\.$/, '');
        if (seen.has(token)) continue;
        seen.add(token);
        // The head of a longer literal that is already in the code (a name
        // with a space, cut at the space by the bare-token scan).
        if (quoted.some(q => q !== token && q.startsWith(token) && /\s/.test(q.slice(token.length, token.length + 1)))) continue;
        const rel = token.slice(mount.length + 1);
        if (!rel || rel.includes('..')) continue;
        const topDir = rel.split('/')[0];
        if (!CODE_INPUT_DIRS.includes(topDir)) continue;   // input-only scope
        if (CODE_LITERAL_TEMPLATE_RE.test(rel)) continue;   // `crop_%s.png`, `{name}` — filled in at run time
        if (isWriteContextLiteral(codeText, token)) continue; // a destination, never a mangled input
        const local = path.join(root, rel);
        try {
            const st = await fs.stat(local);
            if (st.isFile() || st.isDirectory()) continue;  // real — leave it
        } catch { /* ENOENT — the case we recover */ }
        try {
            const parentLocal = path.dirname(local);
            if (!parentLocal.startsWith(root)) continue;
            let files = dirCache.get(parentLocal);
            if (!files) { files = await listFilesShallow(parentLocal); dirCache.set(parentLocal, files); }
            if (!files.length) continue;
            const wantedBase = path.basename(rel);
            // A single file in an input dir IS the file the model meant, even
            // when the mangled name scores below the fuzzy floor.
            let hit = files.length === 1 ? files[0] : pickBestFileMatch(wantedBase, files);
            if (!hit) continue;
            if (isDerivedName(wantedBase, hit.name)) continue;  // `<upload>_big.png` is an OUTPUT
            const resolved = path.posix.join(mount, path.relative(root, hit.full).split(path.sep).join('/'));
            if (resolved === token) continue;
            // The real path is already spelled out somewhere in the code and
            // this token is a fragment of it: splicing would duplicate the tail.
            if (resolved.startsWith(token) && out.includes(resolved)) continue;
            // Replace every occurrence of this exact literal.
            out = out.split(token).join(resolved);
            resolutions.push({ from: token, to: resolved });
        } catch (e) {
            console.warn('[sandboxRunner] code-path recovery failed:', e.message);
        }
    }
    return { code: out, resolutions };
}

/** Rewrite read-only path args that point at a file which is not there.
 *  Returns the (possibly unchanged) params plus a list of what was rewritten.
 *  Never throws — on any surprise we leave the arg alone and let the skill
 *  produce its own error. */
// A path under gh-clones/ that does not exist is almost always a REMEMBERED
// clone layout: the model writes `gh-clones/<some hash>/<owner>/<repo>/README.md`
// (the old hash-named layout, or the github URL shape) while the clone really
// sits at `gh-clones/<owner>-<repo>[-<ref>]/README.md`. Basename fuzzy matching
// cannot help (every repo has a README.md), so match the CLONE DIR instead:
// for every split of the requested path into <prefix>/<remainder>, a clone
// whose name carries the prefix's words and holds <remainder> wins. Returns the
// workspace-relative path, or null when nothing (or more than one) fits.
async function resolveCloneRelPath(root, rel) {
    const segs = rel.split('/').filter(Boolean);
    if (segs[0] !== 'gh-clones' || segs.length < 3) return null;
    let clones;
    try {
        clones = (await fs.readdir(path.join(root, 'gh-clones'), { withFileTypes: true }))
            .filter(e => e.isDirectory()).map(e => e.name);
    } catch { return null; }
    if (!clones.length) return null;
    const words = s => String(s).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2);
    const tail = segs.slice(1);
    const hits = [];
    for (const clone of clones) {
        const cloneWords = new Set(words(clone));
        for (let k = 0; k < tail.length; k++) {
            const remainder = tail.slice(k);
            const full = path.join(root, 'gh-clones', clone, ...remainder);
            let ok = false;
            try { ok = (await fs.stat(full)).isFile(); } catch { /* missing */ }
            if (!ok) continue;
            const prefixWords = words(tail.slice(0, k).join(' '));
            const score = prefixWords.filter(w => cloneWords.has(w)).length;
            // A prefix that names nothing of this clone only counts when it is
            // the ONLY clone (then there is nothing else it could mean).
            if (score === 0 && clones.length > 1) continue;
            hits.push({ rel: ['gh-clones', clone, ...remainder].join('/'), score, depth: remainder.length });
            break; // longest remainder for this clone is the most specific
        }
    }
    if (!hits.length) return null;
    hits.sort((a, b) => b.score - a.score || b.depth - a.depth);
    if (hits.length > 1 && hits[0].score === hits[1].score && hits[0].depth === hits[1].depth) return null;
    return hits[0].rel;
}

async function resolveMissingReadPaths(toolName, params, workspaceInfo, mount = CONTAINER_MOUNT) {
    const argNames = RESOLVABLE_READ_PATH_ARGS[toolName];
    if (!argNames || !params || typeof params !== 'object' || !workspaceInfo) {
        return { params, resolutions: [] };
    }
    const root = workspaceInfo.localInContainer;
    const resolutions = [];
    let out = params;
    let deepCache = null;

    for (const arg of argNames) {
        const value = params[arg];
        if (typeof value !== 'string' || !value) continue;
        // Only paths the normalizer already routed under the mount.
        if (value !== mount && !value.startsWith(mount + '/')) continue;
        const rel = value.slice(mount.length + 1);
        if (!rel) continue;
        const local = path.join(root, rel);
        try {
            const st = await fs.stat(local);
            if (st.isFile()) continue;        // it exists — nothing to do
            if (st.isDirectory()) continue;   // a dir where a file was wanted: the skill explains that better
        } catch { /* ENOENT — this is the case we recover */ }

        try {
            const cloneRel = await resolveCloneRelPath(root, rel);
            if (cloneRel) {
                const resolved = path.posix.join(mount, cloneRel);
                if (out === params) out = { ...params };
                out[arg] = resolved;
                resolutions.push({ arg, from: value, to: resolved });
                continue;
            }
        } catch (e) {
            console.warn('[sandboxRunner] clone path recovery failed for', toolName, arg, e.message);
        }
        try {
            const wantedBase = path.basename(rel);
            const parentLocal = path.dirname(local);
            // Prefer the directory the model aimed at (the reported case: the
            // right dir, a mangled name). Only widen when that fails.
            let hit = null;
            if (parentLocal.startsWith(root)) {
                hit = pickBestFileMatch(wantedBase, await listFilesShallow(parentLocal));
            }
            if (!hit) {
                if (deepCache === null) deepCache = await listFilesDeep(root);
                hit = pickBestFileMatch(wantedBase, deepCache);
            }
            if (!hit) continue;
            const resolved = path.posix.join(mount, path.relative(root, hit.full).split(path.sep).join('/'));
            if (resolved === value) continue;
            if (out === params) out = { ...params };
            out[arg] = resolved;
            resolutions.push({ arg, from: value, to: resolved });
        } catch (e) {
            console.warn('[sandboxRunner] path recovery failed for', toolName, arg, e.message);
        }
    }
    return { params: out, resolutions };
}

// ---------------------------------------------------------------------------
// Symbolic links made by sandboxed code. Inside the container a link to
// /models/.modelserver/… points nowhere, but this server runs as root and has
// that path: following such a link would hand out or overwrite its own files.
// ---------------------------------------------------------------------------

// Folders of a workspace this server itself reads from and writes into.
const SERVER_DIRS = ['artifacts', 'uploads', 'archives', 'reports', 'outputs', 'downloads', 'gh-clones'];

const within = (root, p) => p === root || p.startsWith(root + path.sep);

/** Does `p` (existing or about to be written) really lie inside `root`, links followed? */
async function staysInside(root, p) {
    try {
        const realRoot = await fs.realpath(root);
        for (let cur = path.resolve(p); within(path.resolve(root), cur); cur = path.dirname(cur)) {
            try { return within(realRoot, await fs.realpath(cur)); }
            catch (e) {
                if (e.code !== 'ENOENT') return false;
                // There, but its target is not: writing would create the target.
                if (await fs.lstat(cur).then(() => true, () => false)) return false;
            }
        }
    } catch (_) { /* no workspace */ }
    return false;
}

async function dropIfOutward(root, link) {
    try {
        const t = await fs.readlink(link);
        const target = within(CONTAINER_MOUNT, t) ? path.join(root, t.slice(CONTAINER_MOUNT.length)) : path.resolve(path.dirname(link), t);
        const real = await fs.realpath(link).catch(() => null);
        if (within(root, target) && (!real || within(await fs.realpath(root), real))) return false;
        await fs.unlink(link);
        console.warn(`[sandboxRunner] removed a link that leaves the workspace: ${path.relative(root, link)} -> ${t.slice(0, 200)}`);
        return true;
    } catch (_) { return false; }                                    // not a link, or gone
}

/** Remove links out of the workspace from the folders this server uses (and, with `entries`, from directly inside them). */
async function dropOutwardLinks(root, { entries = false } = {}) {
    for (const d of SERVER_DIRS) {
        const dir = path.join(root, d);
        const st = await fs.lstat(dir).catch(() => null);
        if (!st) continue;
        if (st.isSymbolicLink() && await dropIfOutward(root, dir)) continue;
        if (!entries) continue;
        for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
            if (e.isSymbolicLink()) await dropIfOutward(root, path.join(dir, e.name));
        }
    }
}

/** Create (if needed) + chmod the per-(user, conversation) workspace.
 *  Returns both the in-container path and the host path for the bind mount.
 *
 *  Bucket layout:
 *    <base>/workspaces/<userId>/agent-<apiKeyId>/        (bearer-key / Pi caller)
 *    <base>/workspaces/<userId>/conv-<conversationId>/   (chat turn with a conv)
 *    <base>/workspaces/<userId>/global/                  (other non-chat callers)
 *
 *  Per-conv scoping lets us wipe everything a chat produced (git clones,
 *  files, downloads) when the conversation is deleted — clean cleanup semantics
 *  with no cross-conversation leakage. A `bucketOverride` (e.g. agent-<keyId>)
 *  pins one persistent, user-manageable workspace to a single bearer key/agent
 *  across all of its turns. Other non-chat callers still get `global/`. */
async function ensureWorkspace(userId, conversationId = null, bucketOverride = null) {
    if (!sandboxHostBase) {
        throw new Error('sandboxRunner: hostBase not set — workspace unavailable');
    }
    const owner = userId == null ? 'global' : String(userId).replace(/[^A-Za-z0-9_-]/g, '_');
    const bucket = bucketOverride
        ? String(bucketOverride).replace(/[^A-Za-z0-9_-]/g, '_')
        : conversationId
            ? 'conv-' + String(conversationId).replace(/[^A-Za-z0-9_-]/g, '_')
            : 'global';
    const userDirIn = path.join(WORKSPACE_DIR_IN_CONTAINER, owner, bucket);
    // Host workspace base lives next to the sandbox base.
    const workspaceHostBase = path.posix.join(
        path.posix.dirname(sandboxHostBase),
        'workspaces',
    );
    const userDirHost = path.posix.join(workspaceHostBase, owner, bucket);

    await fs.mkdir(userDirIn, { recursive: true });
    // umask may strip bits; be explicit.
    await fs.chmod(userDirIn, 0o777);
    await dropOutwardLinks(userDirIn);
    return {
        containerMount: CONTAINER_MOUNT,   // what the skill sees
        hostMount: userDirHost,             // what Docker binds
        localInContainer: userDirIn,        // where webapp reads/writes
        bucket,                             // 'global' or 'conv-<id>'
        owner,
    };
}

const deleteHooks = [];
/** `fn(owner, bucket)` runs before a workspace is deleted (live apps end there). */
function onWorkspaceDelete(fn) { deleteHooks.push(fn); }
async function beforeDelete(owner, bucket) {
    for (const fn of deleteHooks) await Promise.resolve(fn(owner, bucket)).catch(e => console.warn(`[sandboxRunner] before deleting ${owner}/${bucket}: ${e.message}`));
}

/** Delete a conversation-scoped workspace bucket. Called from the
 *  conversation-delete handler to wipe every sandboxed artifact that
 *  chat produced. Returns { deleted, byteCount } for audit logging.
 *  Silently no-ops if the bucket never existed.
 */
async function deleteConversationWorkspace(userId, conversationId) {
    if (!conversationId) return { deleted: false };
    // Owner resolution must match ensureWorkspace exactly — null/undefined
    // userId buckets under 'global' there, so it must here. Otherwise the
    // deletion points at a non-existent dir (e.g. /workspaces/<apiKeyId>/)
    // while the real data sits under /workspaces/global/.
    const owner = userId == null ? 'global' : String(userId).replace(/[^A-Za-z0-9_-]/g, '_');
    const bucket = 'conv-' + String(conversationId).replace(/[^A-Za-z0-9_-]/g, '_');
    const dirIn = path.join(WORKSPACE_DIR_IN_CONTAINER, owner, bucket);
    await beforeDelete(owner, bucket);
    let byteCount = 0;
    let fileCount = 0;
    try {
        for await (const entry of walkFiles(dirIn)) {
            try {
                const st = await fs.stat(entry);
                byteCount += st.size;
                fileCount += 1;
            } catch { /* ignore */ }
        }
        await fs.rm(dirIn, { recursive: true, force: true });
    } catch (e) {
        return { deleted: false, error: e.message };
    }
    return { deleted: true, path: dirIn, byteCount, fileCount };
}

async function* walkFiles(dir) {
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            yield* walkFiles(p);
        } else {
            yield p;
        }
    }
}

/** Map a userId to its on-disk owner dir name (null → 'global'). */
function workspaceOwnerDir(userId) {
    return userId == null ? 'global' : String(userId).replace(/[^A-Za-z0-9_-]/g, '_');
}

// Dirs that add noise, not signal, to a workspace inventory.
const WORKSPACE_SUMMARY_NOISE = new Set([
    '.git', 'node_modules', '__pycache__', '.venv', 'venv',
    'dist', 'build', '.cache', '.DS_Store', '.apps', '.next',
]);

/** Read-only inventory of ONE workspace bucket, for context injection (the
 *  chat stream's follow-up pre-flight and Pi's per-turn sandbox-state block).
 *  Never creates the directory — owner/bucket resolution must match
 *  ensureWorkspace exactly so we describe the same bucket skills actually write
 *  to. Bounded (depth ≤ 2, ≤ maxEntries listed; deeper subtrees summarized as
 *  file counts) so a big clone or extracted archive can't stall the turn or
 *  flood the prompt. Repos under gh-clones/ are summarized as origin URL + ref,
 *  never walked. Returns null when the bucket doesn't exist or holds no files. */
async function describeWorkspaceBucket(userId, bucket, { maxEntries = 20 } = {}) {
    if (!bucket) return null;
    const owner = workspaceOwnerDir(userId);
    const base = path.join(WORKSPACE_DIR_IN_CONTAINER, owner, bucket);

    const readdirSafe = async (p) => {
        try { return await fs.readdir(p, { withFileTypes: true }); } catch { return null; }
    };
    const top = await readdirSafe(base);
    if (!top || !top.length) return null;

    // Bounded recursive file count for subtrees we don't enumerate.
    const COUNT_CAP = 500;
    const countFiles = async (start) => {
        let n = 0;
        const stack = [start];
        while (stack.length && n < COUNT_CAP) {
            const dir = stack.pop();
            const ents = await readdirSafe(dir);
            if (!ents) continue;
            for (const e of ents) {
                if (WORKSPACE_SUMMARY_NOISE.has(e.name)) continue;
                if (e.isDirectory()) stack.push(path.join(dir, e.name));
                else n++;
                if (n >= COUNT_CAP) break;
            }
        }
        return n;
    };

    const repos = [];   // { path: 'gh-clones/<hash>', url, ref }
    const files = [];   // { rel, size }
    const dirs = [];    // { rel, fileCount, capped }
    let truncated = false;
    const budgetLeft = () => files.length + dirs.length < maxEntries;

    for (const e of top) {
        if (WORKSPACE_SUMMARY_NOISE.has(e.name)) continue;
        const abs = path.join(base, e.name);

        if (e.isDirectory() && e.name === 'gh-clones') {
            for (const c of (await readdirSafe(abs)) || []) {
                if (!c.isDirectory()) continue;
                const repoDir = path.join(abs, c.name);
                const info = { path: `gh-clones/${c.name}`, url: null, ref: null };
                const own = (f) => staysInside(base, path.join(repoDir, '.git', f));
                if (!(await own('config')) || !(await own('HEAD'))) { repos.push(info); continue; }
                try {
                    const cfg = await fs.readFile(path.join(repoDir, '.git', 'config'), 'utf8');
                    const m = cfg.match(/\[remote "origin"\][\s\S]*?url\s*=\s*(\S+)/);
                    if (m) info.url = m[1];
                } catch { /* not a git dir or unreadable — still list the path */ }
                try {
                    const head = (await fs.readFile(path.join(repoDir, '.git', 'HEAD'), 'utf8')).trim();
                    info.ref = head.startsWith('ref:')
                        ? head.replace(/^ref:\s*refs\/heads\//, '')
                        : head.slice(0, 12);
                } catch { /* detached/absent HEAD */ }
                repos.push(info);
            }
            continue;
        }

        if (e.isDirectory()) {
            const children = (await readdirSafe(abs)) || [];
            for (const c of children) {
                if (WORKSPACE_SUMMARY_NOISE.has(c.name)) continue;
                if (!budgetLeft()) { truncated = true; break; }
                const childAbs = path.join(abs, c.name);
                const rel = `${e.name}/${c.name}`;
                if (c.isDirectory()) {
                    const n = await countFiles(childAbs);
                    if (n > 0) dirs.push({ rel, fileCount: n, capped: n >= COUNT_CAP });
                } else {
                    let size = null;
                    try { size = (await fs.stat(childAbs)).size; } catch { /* race */ }
                    files.push({ rel, size });
                }
            }
            if (truncated) break;
        } else if (e.isFile()) {
            if (!budgetLeft()) { truncated = true; break; }
            let size = null;
            try { size = (await fs.stat(abs)).size; } catch { /* race */ }
            files.push({ rel: e.name, size });
        }
    }

    if (!repos.length && !files.length && !dirs.length) return null;
    return { repos, files, dirs, truncated, bucket };
}

/** Inventory a chat conversation's bucket (`conv-<id>`). */
async function describeConversationWorkspace(userId, conversationId, opts = {}) {
    if (!conversationId) return null;
    const bucket = 'conv-' + String(conversationId).replace(/[^A-Za-z0-9_-]/g, '_');
    return describeWorkspaceBucket(userId, bucket, opts);
}

/** Inventory an API-key agent's bucket (`agent-<apiKeyId>`) — the workspace a
 *  Pi session works out of. Same bucket ensureWorkspace hands to skill calls
 *  made with that key, so the inventory is exactly what the agent's next tool
 *  call will see mounted at /workspace. */
async function describeAgentWorkspace(userId, apiKeyId, opts = {}) {
    if (!apiKeyId) return null;
    const bucket = 'agent-' + String(apiKeyId).replace(/[^A-Za-z0-9_-]/g, '_');
    return describeWorkspaceBucket(userId, bucket, opts);
}

/** Breadth-first listing of the FILES in a bucket (workspace-relative paths +
 *  sizes), bounded. Used to hand the assistant model a concrete inventory when
 *  it plans analysis jobs over files the user supplied — describeWorkspaceBucket
 *  stops at depth 2, which for an archive-in-an-archive is only the folder names. */
/** Host path of a bucket (inside the webapp container). */
function workspaceBucketDir(userId, bucket) {
    if (!bucket || /[\/]|\.\./.test(bucket)) return null;
    return path.join(WORKSPACE_DIR_IN_CONTAINER, workspaceOwnerDir(userId), bucket);
}

async function listWorkspaceFiles(userId, bucket, { maxFiles = 150, maxDepth = 7 } = {}) {
    if (!bucket) return { files: [], total: 0 };
    const base = path.join(WORKSPACE_DIR_IN_CONTAINER, workspaceOwnerDir(userId), bucket);
    const files = [];
    let total = 0;
    const queue = [{ dir: base, depth: 0 }];
    while (queue.length) {
        const { dir, depth } = queue.shift();
        let ents;
        try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { continue; }
        ents.sort((a, b) => a.name.localeCompare(b.name));
        for (const e of ents) {
            if (WORKSPACE_SUMMARY_NOISE.has(e.name) || e.name === '.git' || e.name === '.deps') continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) { if (depth < maxDepth) queue.push({ dir: full, depth: depth + 1 }); continue; }
            if (!e.isFile()) continue;
            total += 1;
            if (files.length < maxFiles) {
                let size = null;
                try { size = (await fs.stat(full)).size; } catch { /* */ }
                files.push({ rel: path.relative(base, full), size });
            }
        }
        if (total > 5000) break;
    }
    return { files, total };
}

/** Names of the folders under a bucket's archives/ (one per extracted
 *  archive, named after it) — lets the assistant's job screen recognise a
 *  job that asks to extract an archive that is already extracted. */
async function listArchiveDirs(userId, bucket) {
    if (!bucket) return [];
    const dir = path.join(WORKSPACE_DIR_IN_CONTAINER, workspaceOwnerDir(userId), bucket, 'archives');
    try { return (await fs.readdir(dir, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; }
}

/** Classify a bucket dir name for the management UI. */
function classifyBucket(name) {
    return name.startsWith('agent-') ? 'agent'
        : name.startsWith('conv-') ? 'conversation'
        : name === 'global' ? 'global'
        : 'other';
}

/** Stat one owner's buckets. `owner` is the literal on-disk dir name. Returns
 *  [{ owner, bucket, type, sizeBytes, fileCount, mtimeMs }]; empty when none. */
async function listWorkspacesForOwner(owner) {
    const ownerDir = path.join(WORKSPACE_DIR_IN_CONTAINER, owner);
    let entries;
    try {
        entries = await fs.readdir(ownerDir, { withFileTypes: true });
    } catch {
        return [];
    }
    const out = [];
    for (const b of entries) {
        if (!b.isDirectory()) continue;
        const bucketDir = path.join(ownerDir, b.name);
        let sizeBytes = 0, fileCount = 0, mtimeMs = 0;
        for await (const f of walkFiles(bucketDir)) {
            try {
                const st = await fs.stat(f);
                sizeBytes += st.size;
                fileCount += 1;
                if (st.mtimeMs > mtimeMs) mtimeMs = st.mtimeMs;
            } catch { /* ignore */ }
        }
        if (!mtimeMs) {
            try { mtimeMs = (await fs.stat(bucketDir)).mtimeMs; } catch { /* ignore */ }
        }
        out.push({ owner, bucket: b.name, type: classifyBucket(b.name), sizeBytes, fileCount, mtimeMs });
    }
    return out;
}

/** One owner's workspace buckets (by userId) — self-scoped management view. */
async function listWorkspaces(userId) {
    return listWorkspacesForOwner(workspaceOwnerDir(userId));
}

/** Every owner's workspace buckets — admin-wide management view. Each entry
 *  carries its `owner` (the on-disk dir name) so the UI/route can resolve it
 *  back to a username and authorize deletes. */
async function listAllWorkspaces() {
    let owners;
    try {
        owners = await fs.readdir(WORKSPACE_DIR_IN_CONTAINER, { withFileTypes: true });
    } catch {
        return [];
    }
    const out = [];
    for (const o of owners) {
        if (!o.isDirectory()) continue;
        const list = await listWorkspacesForOwner(o.name);
        for (const w of list) out.push(w);
    }
    return out;
}

/** Delete a bucket given the literal owner dir name + bucket name. Both are
 *  re-sanitized defensively (the route validates + authorizes too). Returns
 *  { deleted, byteCount, fileCount } for audit logging. */
async function deleteWorkspaceBucketByOwner(owner, bucket) {
    const safeOwner = String(owner || '').replace(/[^A-Za-z0-9_-]/g, '_');
    const safeBucket = String(bucket || '').replace(/[^A-Za-z0-9_-]/g, '_');
    if (!safeOwner || !safeBucket) return { deleted: false, error: 'bad owner/bucket' };
    const dirIn = path.join(WORKSPACE_DIR_IN_CONTAINER, safeOwner, safeBucket);
    await beforeDelete(safeOwner, safeBucket);
    let byteCount = 0, fileCount = 0;
    try {
        for await (const f of walkFiles(dirIn)) {
            try {
                const st = await fs.stat(f);
                byteCount += st.size;
                fileCount += 1;
            } catch { /* ignore */ }
        }
        await fs.rm(dirIn, { recursive: true, force: true });
    } catch (e) {
        return { deleted: false, error: e.message };
    }
    return { deleted: true, path: dirIn, byteCount, fileCount };
}

/** One-shot migration: any legacy per-user workspace whose contents sit
 *  directly under <userId>/ (pre-bucketing scheme) is shuffled into
 *  <userId>/global/ so the new code can find them. Idempotent — if the
 *  user dir already has bucket subdirs (conv-* or global), we skip. */
async function migrateLegacyWorkspaces() {
    if (!sandboxHostBase) return;
    let ownerDirs;
    try {
        ownerDirs = await fs.readdir(WORKSPACE_DIR_IN_CONTAINER, { withFileTypes: true });
    } catch {
        return;
    }
    let migrated = 0;
    for (const od of ownerDirs) {
        if (!od.isDirectory()) continue;
        const ownerPath = path.join(WORKSPACE_DIR_IN_CONTAINER, od.name);
        let contents;
        try {
            contents = await fs.readdir(ownerPath, { withFileTypes: true });
        } catch { continue; }
        // If every child is already a bucket dir (global / conv-*), nothing to do.
        const looseChildren = contents.filter(c => !(c.isDirectory() && (c.name === 'global' || c.name.startsWith('conv-'))));
        if (!looseChildren.length) continue;
        const globalDir = path.join(ownerPath, 'global');
        try {
            await fs.mkdir(globalDir, { recursive: true });
            await fs.chmod(globalDir, 0o777);
        } catch { continue; }
        for (const child of looseChildren) {
            const from = path.join(ownerPath, child.name);
            const to = path.join(globalDir, child.name);
            try {
                await fs.rename(from, to);
                migrated++;
            } catch { /* ignore — already moved / permissions */ }
        }
    }
    if (migrated) {
        console.log(`[workspace-migration] moved ${migrated} legacy item(s) into global/ bucket`);
    }
}

/** Resolve `input` against `/workspace` inside the sandbox. Any traversal
 *  that escapes the workspace root raises an Error. Absolute paths outside
 *  /workspace are rerouted to their basename under /workspace. */
function resolveInWorkspace(input, mount = CONTAINER_MOUNT) {
    if (typeof input !== 'string' || !input) return input;
    // Strip leading workspace prefix if the caller already normalized.
    let trimmed = input;
    if (trimmed.startsWith(mount + '/')) trimmed = trimmed.slice(mount.length + 1);
    else if (trimmed === mount) trimmed = '';
    else {
        // A RELATIVE path that begins with the mount's basename — the model
        // frequently drops the leading slash and passes "workspace/artifacts"
        // instead of "/workspace/artifacts". Treat that leading segment as the
        // mount so it doesn't join to "/workspace/workspace/artifacts" (a real
        // failure seen in the wild). Single leading segment only, so a genuine
        // subdir named "workspace" deeper in the tree is untouched.
        const mountBase = mount.replace(/^\/+/, '');
        if (trimmed === mountBase) trimmed = '';
        else if (trimmed.startsWith(mountBase + '/')) trimmed = trimmed.slice(mountBase.length + 1);
    }
    // An absolute path that points outside /workspace — typically one the model
    // invented (a stale extract dir, a bare /tmp/pkg/index.js, a host path that
    // doesn't exist here). PRESERVE the directory structure under /workspace
    // (strip only the leading slash) instead of collapsing to the basename.
    // Collapsing throws away the very segments a skill's not-found recovery
    // needs to disambiguate a common filename — a package tree has dozens of
    // index.js / package.json, so a basename-only path is unrecoverable and the
    // model burns extra tool calls guessing. The real workspace-relative path is
    // a suffix of what we keep, so read_file's trailing-segment matcher can
    // still locate (and auto-read) the file. Traversal is still rejected below.
    if (trimmed.startsWith('/')) {
        trimmed = trimmed.replace(/^\/+/, '');
    }
    // Normalize and reject traversal.
    const joined = path.posix.normalize(path.posix.join(mount, trimmed));
    if (!joined.startsWith(mount + '/') && joined !== mount) {
        throw new Error(`path escapes workspace: ${input}`);
    }
    return joined;
}

/** Produce a shallow-copy of params where any key in PATH_ARG_NAMES is
 *  rewritten to its workspace-safe form. Non-string values pass through
 *  unchanged. Throws if any rewrite fails (propagated to the skill as
 *  a failure). */
function normalizePathArgs(params, mount = CONTAINER_MOUNT) {
    if (!params || typeof params !== 'object') return params;
    const out = { ...params };
    for (const k of PATH_ARG_NAMES) {
        if (typeof out[k] === 'string') {
            out[k] = resolveInWorkspace(out[k], mount);
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** Convert "512m", "1g", "256" (bytes) to an integer byte count.
 *  dockerode's HostConfig.Memory takes bytes. */
function parseMemory(spec) {
    if (typeof spec === 'number') return spec;
    const m = String(spec).trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*([kmgt]?)b?$/);
    if (!m) throw new Error(`sandboxRunner: invalid memory spec "${spec}"`);
    const n = parseFloat(m[1]);
    const unit = m[2] || '';
    const mul = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 }[unit];
    return Math.round(n * mul);
}

async function cleanupRun(runId) {
    if (!runId) return;
    const dir = path.join(SANDBOX_DIR_IN_CONTAINER, runId);
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

module.exports = {
    runPythonSkill,
    cleanupRun,
    setHostBase,
    deleteConversationWorkspace,
    describeConversationWorkspace,
    describeAgentWorkspace,
    describeWorkspaceBucket,
    listWorkspaces,
    listAllWorkspaces,
    deleteWorkspaceBucketByOwner,
    onWorkspaceDelete,
    runscAvailable,
    migrateLegacyWorkspaces,
    ensureWorkspace,
    workspaceOwnerDir,
    listWorkspaceFiles,
    workspaceBucketDir,
    staysInside,
    listArchiveDirs,
    resolveInWorkspace,
    normalizePathArgs,
    resolveMissingReadPaths,
    resolveCloneRelPath,
    resolveCodePathLiterals,
    isWriteContextLiteral,
    isDerivedName,
    pickBestFileMatch,
    PATH_ARG_NAMES,
    RESOLVABLE_READ_PATH_ARGS,
    SANDBOX_IMAGE,
    DEFAULT_TIMEOUT_MS,
};
