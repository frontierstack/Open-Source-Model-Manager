'use strict';
// Lifecycle of the inference engines beyond the two original ones (Strata and
// vLLM), plus the engine catalog, hardware profile and routing endpoints.
//
// Each instance is a Docker container in the same shape as llama.cpp/SGLang
// instances (a modelInstances entry, an alias on modelserver_default, bound to
// 127.0.0.1), so chat, /v1, health and speed tracking treat it the same way.

const crypto = require('crypto');
const fs = require('fs').promises;
const fsSync = require('fs');
const os = require('os');
const axios = require('axios');
const router = require('./engineRouter');
const strataFiles = require('./strataFiles');
const strataTuning = require('./strataTuning');

// Versions: the checkout's pins (engineVersions.json), unless an upgrade from
// the console / scripts/engine-upgrade.sh promoted a newer one (recorded in
// versions.json next to the upgrade status; read on every call so a promotion
// takes effect without a restart). Same rule in scripts/engines.sh.
const ENGINE_PINS = require('./engineVersions.json');
const VERSIONS_OVERRIDE_FILE = '/models/.modelserver/engine-upgrade/versions.json';
function versionGt(a, b) {
    const pa = String(a || '').replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0);
    const pb = String(b || '').replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
    return false;
}
let overrideCache = { at: 0, data: {} };
function engineVersion(id) {
    if (Date.now() - overrideCache.at > 3000) {
        let data = {};
        try { data = JSON.parse(require('fs').readFileSync(VERSIONS_OVERRIDE_FILE, 'utf8')) || {}; } catch (_) { /* none */ }
        overrideCache = { at: Date.now(), data };
    }
    const pin = ENGINE_PINS[id], over = overrideCache.data[id];
    return over && versionGt(over, pin) ? over : pin;
}
const strataPublishedImage = () => `ghcr.io/niko1221/strata:${String(engineVersion('strata')).replace(/^v/, '')}-cuda13`;
const vllmImage = () => `vllm/vllm-openai:${engineVersion('vllm')}`;
const STRATA_SSE_IMAGE = 'modelserver-strata:latest';
const HF_VOLUME = 'modelserver_hf_cache';
const STRATA_INTERNAL_DEFAULTS = { context: 262144, parallel: 1, kv: 'q4_0' };
const STRATA_KV_MODES = ['q4_0', 'int8', 'k8v4', 'fp16'];   // Strata's KV_MODES (strata_cli/launch/settings.py)
// What the instance card says about the measured speed settings of a load:
// the keys that came from the measurement and one plain sentence for them.
function tuningView(settings, tunedKeys) {
    const keys = Array.isArray(tunedKeys) ? tunedKeys : [];
    if (!keys.length) return {};
    const map = Object.fromEntries((settings || []).map(x => String(x).split('=')).filter(p => p.length === 2 && keys.includes(p[0])));
    return { tunedSettings: keys, tuningSummary: strataTuning.describe(map) };
}

const UPSTREAM = {
    llamacpp: 'ggml-org/llama.cpp', sglang: 'sgl-project/sglang', vllm: 'vllm-project/vllm', strata: 'Niko1221/Strata',
};
const BENCH_FILE = '/models/.modelserver/engine-benchmarks.json';
// Engines turned off in the console: {"off": ["vllm"], "changedAt": ms}. The
// shell scripts read the same file (scripts/lib/engineswitch.sh): an engine
// that is off gets no rebuild or upgrade from update.sh / build.sh /
// engines.sh refresh / engine-upgrade.sh upgrade-all, and the router never
// picks it on its own.
const ENGINE_SWITCH_FILE = (process.env.ENGINE_SWITCH_FILE || '/models/.modelserver/engine-upgrade/engines.json');
const UPGRADE_HELPER = 'modelserver-engine-upgrade';
// Every image tag that belongs to an engine (current, :next, rollback points).
const ENGINE_IMAGE_REPOS = {
    llamacpp: ['modelserver-llamacpp'],
    sglang: ['modelserver-sglang'],
    strata: ['ghcr.io/niko1221/strata', 'modelserver-strata'],
    vllm: ['vllm/vllm-openai'],
};
function readEngineSwitch() {
    try {
        const j = JSON.parse(fsSync.readFileSync(ENGINE_SWITCH_FILE, 'utf8'));
        return { off: Array.isArray(j.off) ? j.off.filter(id => router.ENGINE_IDS.includes(id)) : [], changedAt: j.changedAt || null };
    } catch (_) { return { off: [], changedAt: null }; }
}
function offEngines() { return readEngineSwitch().off; }
function writeEngineSwitch(off) {
    const data = { off: [...new Set(off)].filter(id => router.ENGINE_IDS.includes(id)).sort(), changedAt: Date.now() };
    fsSync.mkdirSync(require('path').dirname(ENGINE_SWITCH_FILE), { recursive: true });
    const tmp = `${ENGINE_SWITCH_FILE}.${process.pid}.tmp`;
    fsSync.writeFileSync(tmp, JSON.stringify(data, null, 1) + '\n');
    fsSync.renameSync(tmp, ENGINE_SWITCH_FILE);
    return data;
}
const GITHUB_CHECK_TTL_MS = 12 * 3600 * 1000;

function create(deps) {
    const {
        docker, modelInstances, broadcast, execPromise, allocatePort, instanceNetAlias, instanceNetworkingConfig,
        instanceHost, gpuDeviceRequests, gpuDevicesEnv, getNvidiaDeviceCgroupRules, getGpuCount, normalizeGpuDevices,
        removeStaleContainerByName, streamContainerLogs, monitorContainerHealth, startSystemMonitoring, stopSystemMonitoring,
        isValidModelName, isValidHfRepoId, getModelsVolumeBind,
    } = deps;

    // Strata refuses requests without a key, so each instance gets its own.
    // Kept out of the instance record so no route that serializes an instance
    // can hand it to a browser.
    const engineKeys = new Map();
    // URL parsing lowercases the hostname, and model names are mixed-case.
    const keyId = (host, port) => `${String(host).toLowerCase()}:${port}`;
    const keyFor = (host, port) => engineKeys.get(keyId(host, port));
    const setKey = (host, port, key) => { engineKeys.set(keyId(host, port), key); };

    axios.interceptors.request.use((config) => {
        if (engineKeys.size === 0 || !config.url) return config;
        try {
            const u = new URL(config.url);
            const key = keyFor(u.hostname, u.port);
            if (key) {
                config.headers = { ...(config.headers || {}), Authorization: `Bearer ${key}` };
                // Strata follows the OpenAI limit of four stop strings; our
                // default list is longer and its first four cover ChatML.
                if (config.data && Array.isArray(config.data.stop) && config.data.stop.length > 4) {
                    config.data = { ...config.data, stop: config.data.stop.slice(0, 4) };
                }
                // Requests carry our instance name (Qwen3.8-Flash-Next-UD-Q2_0), but
                // Strata serves its own id (qwen3.8-flash-next-unsloth-ud-q2_0) and
                // rejects other Strata-looking names with a 404. Each container
                // serves exactly one model, so leave the name out and let it answer.
                if (config.data && typeof config.data === 'object' && typeof config.data.model === 'string') {
                    const { model: _instanceName, ...rest } = config.data;
                    config.data = rest;
                }
            }
        } catch (_) { /* relative URL: not an engine */ }
        return config;
    });

    // ---- Hardware ----------------------------------------------------------
    let hwCache = null;
    async function hardwareProfile() {
        if (hwCache && Date.now() - hwCache.at < 20000) return hwCache.value;
        let flags = new Set();
        try {
            const m = fsSync.readFileSync('/proc/cpuinfo', 'utf8').match(/^flags\s*:\s*(.*)$/m);
            if (m) flags = new Set(m[1].split(/\s+/));
        } catch (_) { /* unknown CPU: flags stay empty */ }
        const gpus = [];
        let driverMajor = null;
        try {
            const { stdout } = await execPromise('nvidia-smi --query-gpu=index,name,memory.total,memory.free,driver_version,pcie.link.width.current,compute_cap --format=csv,noheader,nounits');
            for (const line of stdout.trim().split('\n')) {
                const [index, name, total, free, driver, pcie, cap] = line.split(',').map(s => s.trim());
                if (!name) continue;
                driverMajor = parseInt(driver, 10) || driverMajor;
                gpus.push({
                    index: parseInt(index, 10), name, memoryTotalMiB: parseInt(total, 10), memoryFreeMiB: parseInt(free, 10),
                    pcieWidth: parseInt(pcie, 10) || null, computeCap: parseFloat(cap) || null,
                });
            }
        } catch (_) { /* no GPUs visible */ }
        let diskFreeGiB = null;
        try {
            const s = await fs.statfs('/models');
            diskFreeGiB = (s.bavail * s.bsize) / (1024 ** 3);
        } catch (_) { /* unknown */ }
        const value = {
            cpu: { avx2: flags.has('avx2'), avx: flags.has('avx'), sse42: flags.has('sse4_2'), cores: os.cpus().length, model: os.cpus()[0]?.model || '' },
            ramGiB: os.totalmem() / (1024 ** 3), driverMajor, diskFreeGiB, gpus,
        };
        hwCache = { at: Date.now(), value };
        return value;
    }

    // ---- Installed images and versions -------------------------------------
    async function imageInfo(ref) {
        try {
            const inspect = await docker.getImage(ref).inspect();
            return { present: true, id: inspect.Id, labels: inspect.Config?.Labels || {} };
        } catch (_) { return { present: false }; }
    }
    async function strataImage(hw) {
        const profile = hw || await hardwareProfile();
        if (!profile.cpu.avx2) {
            const tagged = `modelserver-strata:${String(engineVersion('strata')).replace(/^v/, '')}`;
            return (await imageInfo(tagged)).present ? tagged : STRATA_SSE_IMAGE;
        }
        return strataPublishedImage();
    }
    async function installedEngines() {
        const hw = await hardwareProfile();
        const refs = {
            llamacpp: 'modelserver-llamacpp:latest', sglang: 'modelserver-sglang:latest',
            vllm: vllmImage(), strata: await strataImage(hw),
        };
        const out = {};
        await Promise.all(Object.entries(refs).map(async ([id, ref]) => { out[id] = { ref, ...(await imageInfo(ref)) }; }));
        return out;
    }

    // Every image of an engine on this host: the one in use, test builds and
    // rollback points. `size` is the image's own figure (layers shared between
    // two versions are counted in both, so `diskBytes` is an upper bound).
    async function engineImages(id, currentRef) {
        const repos = ENGINE_IMAGE_REPOS[id] || [];
        const [list, containers] = await Promise.all([
            docker.listImages().catch(() => []),
            docker.listContainers({ all: true }).catch(() => []),
        ]);
        const runningIds = new Set(containers.filter(c => c.State === 'running').map(c => c.ImageID));
        const out = [];
        for (const img of list) {
            for (const tag of img.RepoTags || []) {
                const at = tag.lastIndexOf(':');
                const repo = at > 0 ? tag.slice(0, at) : tag;
                if (!repos.includes(repo)) continue;
                const t = tag.slice(at + 1);
                out.push({
                    ref: tag, tag: t, id: img.Id, size: img.Size || 0, created: (img.Created || 0) * 1000,
                    current: tag === currentRef,
                    kind: tag === currentRef ? 'current' : t === 'next' ? 'test-build' : /^pre-/.test(t) ? 'rollback' : 'other-version',
                    inUse: runningIds.has(img.Id),
                    version: img.Labels?.['modelserver.engine.version'] || (/^\d|^v\d/.test(t) ? t.replace(/-cuda\d+$/, '') : null),
                });
            }
        }
        out.sort((a, b) => (b.current - a.current) || (b.created - a.created));
        const unique = new Map(out.map(i => [i.id, i.size]));
        return { images: out, diskBytes: [...unique.values()].reduce((a, b) => a + b, 0) };
    }

    async function upgradeHelperRunning() {
        try { return (await docker.getContainer(UPGRADE_HELPER).inspect()).State.Running === true; } catch (_) { return false; }
    }

    // scope 'old': every image but the one in use (and any a running container
    // uses). scope 'all': uninstall: every image, and the engine is turned off
    // so update.sh / build.sh do not build or pull it again.
    async function removeEngineImages(id, scope) {
        const images = await installedEngines();
        const currentRef = images[id]?.ref;
        const { images: list } = await engineImages(id, currentRef);
        const running = [...modelInstances.entries()].filter(([, i]) => i.backend === id).map(([n]) => n);
        if (scope === 'all' && running.length) {
            const e = new Error(`Unload ${running.join(', ')} first: ${router.ENGINES[id].label} is running ${running.length > 1 ? 'them' : 'it'}.`);
            e.statusCode = 409; e.running = running; throw e;
        }
        if (await upgradeHelperRunning()) { const e = new Error('An engine upgrade is running; try again when it finishes.'); e.statusCode = 409; throw e; }
        const keepIds = new Set(list.filter(i => i.inUse || (scope !== 'all' && i.current)).map(i => i.id));
        const targets = list.filter(i => !(scope !== 'all' && i.current) && !i.inUse);
        const removed = [], failed = [], skipped = list.filter(i => i.inUse && !(scope !== 'all' && i.current)).map(i => i.ref);
        const freed = new Map();
        for (const img of targets) {
            try {
                await docker.getImage(img.ref).remove({ force: true });
                removed.push(img.ref);
                if (!keepIds.has(img.id)) freed.set(img.id, img.size);
            } catch (e) { failed.push({ ref: img.ref, error: e.json?.message || e.message }); }
        }
        let off = offEngines();
        if (scope === 'all' && !off.includes(id)) off = writeEngineSwitch([...off, id]).off;
        const freedBytes = [...freed.values()].reduce((a, b) => a + b, 0);
        broadcast({ type: 'log', level: failed.length ? 'warning' : 'success', message: `[Engines] ${router.ENGINES[id].label}: removed ${removed.length} image${removed.length === 1 ? '' : 's'}${failed.length ? `, ${failed.length} could not be removed` : ''}${scope === 'all' ? ' (uninstalled and turned off)' : ''}` });
        return { removed, failed, skipped, freedBytes, off: off.includes(id) };
    }

    let upstreamCache = { at: 0, tags: {} };
    async function upstreamVersions() {
        if (Date.now() - upstreamCache.at < GITHUB_CHECK_TTL_MS) return upstreamCache.tags;
        const tags = {};
        await Promise.all(Object.entries(UPSTREAM).map(async ([id, repo]) => {
            try {
                const { data } = await axios.get(`https://api.github.com/repos/${repo}/releases/latest`, { timeout: 8000, headers: { 'User-Agent': 'modelserver' } });
                if (data && data.tag_name) tags[id] = data.tag_name;
            } catch (_) { /* offline or rate-limited: no update hint */ }
        }));
        upstreamCache = { at: Date.now(), tags: Object.keys(tags).length ? tags : upstreamCache.tags };
        return upstreamCache.tags;
    }
    function normalizeVersion(v) { return String(v || '').replace(/^v/, ''); }

    // ---- Measurements ------------------------------------------------------
    let benchmarks = null;
    function loadBenchmarks() {
        if (benchmarks) return benchmarks;
        try { benchmarks = JSON.parse(fsSync.readFileSync(BENCH_FILE, 'utf8')); } catch (_) { benchmarks = {}; }
        return benchmarks;
    }
    let benchWriteTimer = null;
    function noteSpeed(modelName, engine, tokensPerSecond) {
        if (!modelName || !engine || !(tokensPerSecond > 0)) return;
        const all = loadBenchmarks();
        const rec = all[modelName] || (all[modelName] = {});
        const prev = rec[engine];
        rec[engine] = {
            tokensPerSecond: prev ? prev.tokensPerSecond * 0.7 + tokensPerSecond * 0.3 : tokensPerSecond,
            samples: (prev ? prev.samples : 0) + 1, at: Date.now(),
        };
        if (benchWriteTimer) return;
        benchWriteTimer = setTimeout(() => {
            benchWriteTimer = null;
            const tmp = `${BENCH_FILE}.${process.pid}.tmp`;
            fs.writeFile(tmp, JSON.stringify(all)).then(() => fs.rename(tmp, BENCH_FILE)).catch(() => {});
        }, 15000);
        benchWriteTimer.unref?.();
    }

    async function planFor({ modelName, hfRepoId, format, weightBytes, files, size, onDisk = false, packReady = false }) {
        const [hardware, images] = await Promise.all([hardwareProfile(), installedEngines()]);
        const name = modelName || hfRepoId;
        const model = router.describeModel({ name, hfRepoId, format, weightBytes, files });
        const installed = Object.fromEntries(Object.entries(images).map(([k, v]) => [k, v.present]));
        const plan = router.rankEngines({ model, hardware, measured: loadBenchmarks()[name] || null, installed, size, off: offEngines(), onDisk, packReady });
        return { model, hardware, plan };
    }

    // The card with the widest PCIe link runs the output head and draft layer,
    // which is what the decode loop waits on. Strata's own default (highest
    // index among equal cards) is the x2 slot on this host.
    function strataGpuRoles(gpus, devices) {
        const list = gpus.filter(g => !devices || devices.includes(g.index));
        if (list.length < 2) return null;
        const main = [...list].sort((a, b) => (b.pcieWidth || 0) - (a.pcieWidth || 0) || a.index - b.index)[0];
        // Inside the container the visible cards are renumbered from 0.
        const pos = (g) => (devices ? devices.indexOf(g.index) : g.index);
        return list.map(g => `${pos(g)}=${g === main ? 'main' : 'helper'}`).join(',');
    }

    async function registerInstance(modelName, container, { containerName, port, config, backend }) {
        modelInstances.set(modelName, {
            containerId: container.id, containerName, netHost: instanceNetAlias(containerName),
            port, internalPort: port, status: 'starting', modelName, config, backend,
        });
        startSystemMonitoring();
        broadcast({ type: 'status', modelName, status: 'starting', port });
        streamContainerLogs(container, modelName);
        monitorContainerHealth(container, modelName, port);
    }

    async function assertNameFree(name) {
        if (modelInstances.has(name)) {
            const existing = modelInstances.get(name);
            if (existing.status === 'running' || existing.status === 'starting' || existing.status === 'loading') {
                const e = new Error(`Instance for ${name} already running`); e.statusCode = 400; throw e;
            }
            modelInstances.delete(name);
            await removeStaleContainerByName(existing.containerName);
        }
    }

    // ---- Strata builds found in the models folder ----------------------------
    // FLASH_NEXT_SIZES lists the builds with a tuned recipe. Any other folder
    // holding a .strata pack (a fine-tune or uncensored build from Discover) is
    // described from its files: key "local:<folder>/<pack>". Strata reads what it
    // is from the pack's header and keeps it as a custom build of its own.
    async function listFolder(folder) {
        const out = [];
        const walk = async (rel, depth) => {
            for (const e of await fs.readdir(`/models/${folder}${rel ? `/${rel}` : ''}`, { withFileTypes: true }).catch(() => [])) {
                if (e.name.startsWith('.')) continue;
                const p = rel ? `${rel}/${e.name}` : e.name;
                if (e.isDirectory()) { if (depth < 2) await walk(p, depth + 1); }
                else { const st = await fs.stat(`/models/${folder}/${p}`).catch(() => null); if (st) out.push({ path: p, size: st.size }); }
            }
        };
        await walk('', 0);
        return out;
    }
    const slugOf = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    function localSize(folder, files, packPath) {
        const pack = files.find(f => f.path === packPath && strataFiles.roleOf(f.path) === 'pack');
        if (!pack) return null;
        const several = strataFiles.packsIn(files).length > 1;
        const base = folder.replace(/[-_.]strata([-_.]gguf)?$/i, '').replace(/[-_.]gguf$/i, '');
        const label = strataFiles.packLabel(pack.path);
        const name = several ? `${base}-${label}` : base;
        const totalGiB = Math.round(pack.size / strataFiles.GIB * 10) / 10;
        // A family Strata does not read from the header (Mistral 5 Nano): its
        // name and the build this pack is, plus what its engine takes.
        const fam = router.modelFamily(`${folder} ${pack.path}`);
        const launch = fam && fam.launch ? fam.launch : null;
        const named = (list) => list.find(b => new RegExp(`(^|[-_.])${b}([-_.]|$)`, 'i').test(pack.path));
        const build = !launch ? null
            : /\.gguf$/i.test(pack.path) ? `${launch.ggufPrefix}${named(launch.ggufBuilds || []) || launch.ggufBuilds[0]}`
                : (named(launch.builds) || launch.defaultBuild);
        return {
            key: `local:${folder}/${pack.path}`, label: `${name} ${several ? '' : label}`.trim(), name, local: true,
            localDir: folder, pack: pack.path, totalGiB, expertsGiB: Math.round(totalGiB * 0.7 * 10) / 10, downloadGiB: 0,
            // Strata cuts a preset's name at 50 characters: a long one gets a
            // short hash instead of its tail, so two builds (and "-2", the
            // second copy) never share a preset and its log.
            singleCard: true, defaultKv: launch ? launch.defaultKv : 'int8',
            preset: slugOf(name).length <= 32 ? `docker-local-${slugOf(name)}` : `docker-local-${slugOf(name).slice(0, 24)}-${crypto.createHash('sha1').update(`${folder}/${pack.path}`).digest('hex').slice(0, 6)}`,
            // The family's own draft layer, when it is in the folder: named at
            // the start, or a later start of the same preset can come up without it.
            ...(launch && launch.drafting && files.some(f => strataFiles.roleOf(f.path) === 'mtp') ? { drafting: launch.drafting } : {}),
            ...(launch ? { launchFamily: launch.family, launchModel: build, kvModes: launch.kv, maxParallel: launch.maxParallel, maxGpus: launch.maxGpus || 1, defaultContext: launch.defaultContext } : {}),
        };
    }
    async function strataSizeOf(key) {
        if (router.FLASH_NEXT_SIZES[key]) return router.FLASH_NEXT_SIZES[key];
        const m = String(key || '').match(/^local:([^/]+)\/(.+)$/);
        if (!m || !isValidModelName(m[1]) || m[2].split('/').includes('..')) return null;
        return localSize(m[1], await listFolder(m[1]), m[2]);
    }
    // The size a folder loads as: its recipe, else the pack in it that suits
    // this machine. { key, size, missing } or null when it is no Strata model.
    async function strataForFolder(folder) {
        const recipe = router.strataSizeForFolder(folder);
        const files = await listFolder(folder);
        const found = strataFiles.inspectFolder(files);
        if (recipe) {
            const r = router.FLASH_NEXT_SIZES[recipe];
            // Another build (Balanced, v3…) downloaded into the recipe's folder.
            const stock = !r.singleCard || !found || !found.packs.length || found.packs.some(p => strataFiles.packLabel(p.path) === r.model);
            if (stock) return { key: recipe, size: r, missing: found ? found.missing : [] };
        }
        if (!found) return null;
        if (!found.packs.length) return { key: null, size: null, missing: found.missing };
        const hw = await hardwareProfile();
        const cardsGiB = hw.gpus.map(g => (g.memoryTotalMiB || 0) / 1024);
        const pack = strataFiles.bestPack(found.packs, { gpuGiB: Math.max(0, ...cardsGiB), cardsGiB, ramGiB: hw.ramGiB });
        const size = localSize(folder, files, pack.path);
        return { key: size.key, size, missing: found.missing };
    }
    // Every loadable local build, keyed like FLASH_NEXT_SIZES.
    async function localSizes() {
        const out = {};
        for (const d of await fs.readdir('/models', { withFileTypes: true }).catch(() => [])) {
            if (!d.isDirectory() || d.name.startsWith('.') || d.name.startsWith('models--')) continue;
            const files = await listFolder(d.name);
            const found = strataFiles.inspectFolder(files);
            if (!found || !found.complete) continue;
            const recipe = router.strataSizeForFolder(d.name);
            for (const p of found.packs) {
                if (recipe && strataFiles.packLabel(p.path) === router.FLASH_NEXT_SIZES[recipe].model) continue;
                const size = localSize(d.name, files, p.path);
                out[size.key] = size;
            }
        }
        return out;
    }

    // The size key of a running instance (its config keeps the size LABEL).
    function sizeKeyForLabel(label) {
        const l = String(label || '').toLowerCase();
        return Object.keys(router.FLASH_NEXT_SIZES).find(k => String(router.FLASH_NEXT_SIZES[k].label || '').toLowerCase() === l
            || String(router.FLASH_NEXT_SIZES[k].model || '').toLowerCase() === l) || null;
    }

    // Free GPU memory a single-card build needs. One larger than every card
    // still runs: Strata keeps the experts that do not fit in RAM (slower), so
    // it needs a card that is nearly empty.
    function cardNeedMiB(size, hw) {
        const full = Math.round((size.totalGiB + 1.5) * 1024);
        const largest = Math.max(0, ...hw.gpus.map(g => g.memoryTotalMiB || 0));
        return size.local && largest ? Math.min(full, Math.round(largest * 0.9)) : full;
    }

    // Has Strata already prepared its pack for this build? (Strata-data/packs/<build>: q2_0, unsloth-ud-q2_0, a custom
    // build's id.) Only used to word the disk warning in the load dialog.
    async function strataPackPrepared(key, size) {
        // A build Strata runs from its own file needs no prepared pack.
        if (size && size.launchFamily) return true;
        const names = await fs.readdir('/models/.strata-data/Strata-data/packs').catch(() => []);
        if (!names.length) return false;
        const k = String(key || '').toLowerCase();
        const cands = [k, `unsloth-${k}`, size && size.model ? String(size.model).toLowerCase() : null].filter(Boolean);
        return names.some(n => cands.includes(n.toLowerCase()) || (k.startsWith('local:') && n.startsWith('qwen4-35b-a3b-custom-')));
    }

    async function createStrataInstance(opts = {}) {
        // "Run another copy" of a running single-card instance: same settings,
        // next free card.
        if (opts.copyOf) {
            const src = modelInstances.get(String(opts.copyOf));
            if (!src || src.backend !== 'strata') { const e = new Error(`No running Strata instance named ${opts.copyOf}`); e.statusCode = 404; throw e; }
            const c = src.config || {};
            const key = c.strataKey || sizeKeyForLabel(c.strataSize);
            const srcSize = key ? await strataSizeOf(key) : null;
            if (!srcSize || !srcSize.singleCard) { const e = new Error(`${opts.copyOf} uses every GPU, so a second copy cannot run beside it.`); e.statusCode = 400; throw e; }
            // Settings default to the running copy's; any given here win
            // (the Library's copy dialog: context, KV, requests, GPU, …).
            const pickOpt = (k, d) => (opts[k] !== undefined && opts[k] !== null && opts[k] !== '' ? opts[k] : d);
            opts = {
                size: key,
                context: pickOpt('context', c.contextSize),
                parallel: pickOpt('parallel', c.parallelSlots),
                kv: pickOpt('kv', c.kv),
                contextShift: typeof opts.contextShift === 'boolean' ? opts.contextShift : c.contextShift !== false,
                compressMemory: typeof opts.compressMemory === 'boolean' ? opts.compressMemory : c.compressMemory === true,
                ...(Array.isArray(opts.gpuDevices) && opts.gpuDevices.length ? { gpuDevices: opts.gpuDevices } : {}),
            };
        }
        const askedSize = String(opts.size || 'q2_0');
        const sizeKey = askedSize.startsWith('local:') ? askedSize : askedSize.toLowerCase();
        const size = await strataSizeOf(sizeKey);
        if (!size) { const e = new Error(`Unknown size: ${opts.size}`); e.statusCode = 400; throw e; }
        if (size.local) {
            const found = strataFiles.inspectFolder(await listFolder(size.localDir));
            if (found.missing.length) { const e = new Error(`${size.localDir} is missing ${strataFiles.missingWords(found.missing)}. Use "Get missing files" on the model in the Library.`); e.statusCode = 409; throw e; }
        }
        const baseName = opts.name || size.name || 'Qwen3.8-Flash-Next';
        // A single-card model can run once per card: a second load of the same
        // model becomes "<name>-2" on the next free card (more parallel
        // agents), with its own Strata preset so the copies do not share
        // launch settings or logs.
        const live = (n) => { const i = modelInstances.get(n); return !!(i && ['running', 'starting', 'loading'].includes(i.status)); };
        let name = baseName;
        let copy = 1;
        if (size.singleCard && !opts.name && live(baseName)) {
            copy = 2;
            while (live(`${baseName}-${copy}`)) copy++;
            name = `${baseName}-${copy}`;
        }
        if (!isValidModelName(name)) { const e = new Error('Invalid model name'); e.statusCode = 400; throw e; }
        await assertNameFree(name);
        const hw = await hardwareProfile();
        const image = await strataImage(hw);
        const info = await imageInfo(image);
        if (!info.present) {
            const e = new Error(hw.cpu.avx2
                ? `The Strata image is not installed. Install it from the Engines card (docker pull ${image}).`
                : 'This CPU has no AVX2, so Strata needs its SSE4.2 build. Run: docker build -t modelserver-strata:latest strata');
            e.statusCode = 409; throw e;
        }
        const detected = await getGpuCount();
        let gpuDevices = normalizeGpuDevices(opts.gpuDevices, detected);
        // A single-card model goes on ONE card and the container sees only that
        // card: the widest PCIe link among the cards with room for it (cards
        // another model already fills are skipped).
        // (A family whose engine takes two cards gets up to two: what does
        // not fit in GPU memory runs from RAM, which is far slower.)
        const maxCards = size.singleCard ? Math.max(1, size.maxGpus || 1) : 0;
        if (size.singleCard && gpuDevices) {
            // Cards the user picked: each with room for its share of the model.
            const needMiB = cardNeedMiB(size, hw);
            if (gpuDevices.length > maxCards) { const e = new Error(maxCards > 1 ? `${baseName} runs on at most ${maxCards} GPUs — pick ${maxCards} or fewer.` : `${baseName} runs on exactly one GPU — pick one card.`); e.statusCode = 400; throw e; }
            for (const idx of gpuDevices) {
                const g = hw.gpus.find(x => x.index === idx);
                if (!g || (g.memoryFreeMiB || 0) < needMiB) {
                    const e = new Error(`GPU ${idx} has ${g ? Math.round((g.memoryFreeMiB || 0) / 1024) : 0} GB free; ${baseName} needs about ${Math.round(needMiB / 1024)} GB.`);
                    e.statusCode = 409; throw e;
                }
            }
        }
        if (size.singleCard && !gpuDevices) {
            const needMiB = cardNeedMiB(size, hw);
            const free = hw.gpus.filter(g => (g.memoryFreeMiB || 0) >= needMiB);
            if (!free.length) {
                const e = new Error(`No GPU has ${Math.round(needMiB / 1024)} GB free for ${baseName}${copy > 1 ? ' (another copy is already running)' : ''}. Free a card first.`);
                e.statusCode = 409; throw e;
            }
            const best = [...free].sort((a, b) => (b.pcieWidth || 0) - (a.pcieWidth || 0) || (b.memoryFreeMiB || 0) - (a.memoryFreeMiB || 0) || a.index - b.index);
            gpuDevices = best.slice(0, maxCards).map(g => g.index).sort((a, b) => a - b);
        }
        const context = Number(opts.context) || size.defaultContext || STRATA_INTERNAL_DEFAULTS.context;
        // An engine that answers one request at a time is registered with one
        // slot, whatever was asked: the slot count is what the chat plans by.
        const parallel = Math.max(1, Math.min(Number(opts.parallel) || STRATA_INTERNAL_DEFAULTS.parallel, size.maxParallel || 8));
        // A family with its own KV formats: one of those, else its default
        // (the dialogs offer the Qwen engines' list).
        const kvModes = size.kvModes || STRATA_KV_MODES;
        let kv = opts.kv || size.defaultKv || STRATA_INTERNAL_DEFAULTS.kv;
        if (size.kvModes && !kvModes.includes(kv) && STRATA_KV_MODES.includes(kv)) kv = size.defaultKv;
        if (!kvModes.includes(kv)) { const e = new Error(`kv must be one of ${kvModes.join(', ')}`); e.statusCode = 400; throw e; }
        const family = size.launchFamily || size.family || 'qwen';
        const model = size.launchModel || (size.family === 'coder' ? 'IQ1_M' : (size.model || size.label));
        const port = allocatePort();
        const containerName = `strata-${name}`;
        const apiKey = crypto.randomBytes(24).toString('hex');
        // A single-card engine (Qwen4 .strata) runs on the card with the widest
        // PCIe link; the others take the GPU-roles split.
        let roles = null, singleGpu = null;
        if (size.singleCard && !(gpuDevices && gpuDevices.length > 1)) {
            const list = hw.gpus.filter(g => !gpuDevices || gpuDevices.includes(g.index));
            const main = [...list].sort((a, b) => (b.pcieWidth || 0) - (a.pcieWidth || 0) || a.index - b.index)[0];
            if (main) singleGpu = gpuDevices ? gpuDevices.indexOf(main.index) : main.index;
        } else if (size.launchFamily && gpuDevices && gpuDevices.length === 2) {
            // Mistral 5 Nano on two cards. Strata 0.2.45 hands the engine the
            // MAIN card's position as its second ("peer") card: with the main
            // card first that is the card itself, the engine says "peer device
            // 0 is not a second visible CUDA device" and runs on one card with
            // more than half of the model in RAM. Main second, and both are used.
            roles = '1=main,0=helper';
        } else roles = strataGpuRoles(hw.gpus, gpuDevices);
        if (!kvModes.includes(kv)) { const e = new Error(`Unknown KV format: ${kv}`); e.statusCode = 400; throw e; }
        // Strata's own tuner measures settings on this machine and keeps only
        // the ones whose answers are byte-identical to the standard setup; the
        // result is saved in the preset, so it runs once (retune: again).
        const tune = ['quick', 'thorough'].includes(opts.tune) ? opts.tune : 'skip';
        // Advanced engine settings (`strata launch --set KEY=VALUE`), e.g.
        // { "kv-resident": 65536 }.
        const settings = [];
        for (const [k, v] of Object.entries(opts.engineSettings || {})) {
            if (!/^([a-z][a-z0-9-]{1,40}|STRATA_[A-Z0-9_]{1,40})$/.test(k) || !/^[\w.:,-]{1,40}$/.test(String(v))) {
                const e = new Error(`Invalid engine setting: ${k}`); e.statusCode = 400; throw e;
            }
        }
        // Settings measured on this machine for this model on this many cards
        // (services/strataTuning.js) fill in what the caller did not name:
        // a model split over several cards wants other values than Strata's
        // single-card defaults. `tuned: false` loads with Strata's own; a
        // value of "default" for one key takes that key back out of the
        // saved preset (Strata's `--set KEY=off`).
        const cardsUsed = gpuDevices ? gpuDevices.length : detected;
        const measured = (size.singleCard || opts.tuned === false) ? null : strataTuning.entryFor(sizeKey, cardsUsed);
        const merged = strataTuning.merge(opts.engineSettings, measured ? measured.settings : null);
        for (const [k, v] of Object.entries(merged.settings)) settings.push(`${k}=${v}`);
        for (const [k, v] of Object.entries(opts.engineSettings || {})) { if (String(v) === 'default') settings.push(`${k}=off`); }
        const tunedKeys = merged.tuned;
        // Which drafter guesses ahead (Strata's DRAFTING): the caller's, else
        // the measured one, else Strata's own choice.
        const draftingAsked = opts.drafting != null && opts.drafting !== '' ? String(opts.drafting).toLowerCase() : (measured && measured.drafting ? String(measured.drafting).toLowerCase() : null);
        if (draftingAsked && !['auto', 'mtp', 'dflash2', 'off'].includes(draftingAsked)) { const e = new Error('drafting must be auto, mtp, dflash2 or off'); e.statusCode = 400; throw e; }
        const drafting = size.singleCard ? (size.drafting && draftingAsked !== 'off' ? size.drafting : null) : draftingAsked;
        // Strata keeps every --set in its saved preset and merges new ones on
        // top, so a value set once (kv-resident from an A/B test) would stick
        // on every later start. State the engine default unless asked.
        // (Flash-Next engine settings; the single-card Qwen4 engine has neither.)
        for (const [k, v] of (size.singleCard ? [] : [['kv-resident', '0'], ['host-core', 'first']])) {
            if (!settings.some(x => x.startsWith(`${k}=`))) settings.push(`${k}=${v}`);
        }
        // A two-card NemoChonk build: at 128K Strata keeps only 32,768 tokens
        // of the conversation's KV on the card by itself ("auto-engaged on
        // tight VRAM") and streams the rest from RAM. Measured 2027-01-01
        // (IQ2_XXS, 131K): decode 105 tok/s up to 30k tokens of context, then
        // 45 at 33k, 30 at 42k, 23 at 67k, 16 at 103k. With the whole KV on
        // the card (it fits: 15.0 of 16.3 GB at a 128k-token prompt) decode is
        // 92-105 tok/s at every size. A long tool turn lives at 40-100k.
        if (size.launchFamily === 'nemochonk' && gpuDevices && gpuDevices.length === 2 && !settings.some(x => x.startsWith('kv-resident='))) settings.push('kv-resident=0');
        const env = [
            // A local build names only its file: Strata identifies it from the
            // header (naming a stock model here makes it look for stock files).
            // A family it cannot identify that way is named with its build.
            ...(size.local && !size.launchFamily ? [] : [`FAMILY=${family}`, `MODEL=${model}`]), `CONTEXT=${context}`, `PARALLEL=${parallel}`, `KV=${kv}`, 'VISION=off', `MODELSERVER_CTX_SHIFT=${opts.contextShift !== false}`, `MODELSERVER_COMPRESS_MEMORY=${opts.compressMemory === true}`,
            `MODELSERVER_STRATA_SIZE=${size.label}`, `MODELSERVER_STRATA_KEY=${sizeKey}`, `API_KEY=${apiKey}`, `PORT=${port}`, 'STRATA_BIND=0.0.0.0', `STRATA_PORT=${port}`, `TUNE=${tune}`,
            ...(size.preset ? [`PRESET=${copy > 1 ? `${size.preset}-${copy}` : size.preset}`] : []),
            ...(opts.retune === true ? ['RETUNE=1'] : []),
            ...(settings.length ? [`STRATA_SET=${settings.join(' ')}`] : []),
            ...(tunedKeys.length ? [`MODELSERVER_STRATA_TUNED=${tunedKeys.join(',')}`] : []),
            ...(drafting && drafting !== 'auto' ? [`DRAFTING=${drafting}`] : []),
            ...gpuDevicesEnv(gpuDevices),
        ];
        if (roles) env.push(`GPU_ROLES=${roles}`);
        if (singleGpu != null) env.push(`GPU=${singleGpu}`);
        // Reuse GGUF files already in the models folder instead of downloading
        // them into the Strata volume.
        const localDir = size.localDir || `Qwen3.8-Flash-Next-${size.label.replace(/\s+/g, '-')}`;
        const localFiles = await fs.readdir(`/models/${localDir}`).catch(() => []);
        // Two or more model files (GGUF shards, or a .strata build + its table).
        const haveLocal = size.local || localFiles.filter(f => /\.(gguf|strata)$/.test(f)).length >= 2;
        let pleOnly = null;
        if (size.local) {
            env.push(`MODEL_PATH=/models/${localDir}/${size.pack}`);
            const files = await listFolder(localDir);
            for (const l of strataFiles.linksFor(files, size.pack)) {
                await fs.mkdir(`/models/${localDir}/${l.to}`.replace(/\/[^/]+$/, ''), { recursive: true });
                await fs.link(`/models/${localDir}/${l.from}`, `/models/${localDir}/${l.to}`).catch((e) => { if (e.code !== 'EEXIST') throw e; });
            }
            const kinds = [...new Set(files.filter(f => strataFiles.roleOf(f.path) === 'ple').map(f => strataFiles.pleKind(f.path)))];
            if (kinds.length === 1) pleOnly = kinds[0];
        } else if (haveLocal) env.push(`MODEL_PATH=/models/${localDir}`);
        // Newer Strata converts a single-card build once, into a "main" folder
        // beside it. The models stay read-only: that one folder is mounted
        // writable from Strata's own data.
        const convertBind = [];
        if (size.singleCard && haveLocal && !size.launchFamily) {
            const made = `.strata-data/converted/${localDir}`;
            await fs.mkdir(`/models/${made}`, { recursive: true });
            await fs.mkdir(`/models/${localDir}/main`, { recursive: true });
            convertBind.push(`${getModelsVolumeBind().split(':')[0]}/${made}:/models/${localDir}/main`);
        }
        await removeStaleContainerByName(containerName);
        const container = await docker.createContainer({
            Image: image, name: containerName, Env: env,
            // Strata picks the lookup table by RAM and stops when that one is not
            // in the folder. The image has no setting for it, so name the table
            // that is there (an entrypoint without this line runs unchanged).
            ...(pleOnly ? { Entrypoint: ['sh', '-c', `sed 's|^set -- launch --no-tui |&--ple ${pleOnly} |' /opt/strata/entrypoint.sh > /run/strata-entrypoint.sh && exec sh /run/strata-entrypoint.sh`] } : {}),
            StopTimeout: 120,
            ExposedPorts: { [`${port}/tcp`]: {} },
            NetworkingConfig: instanceNetworkingConfig(containerName),
            HostConfig: {
                Runtime: 'nvidia',
                // Kept with the models so it follows them onto fast storage: Strata
                // reads its experts and lookup table from here on every token.
                Binds: [`${getModelsVolumeBind().split(':')[0]}/.strata-data:/data`, ...(haveLocal ? [getModelsVolumeBind()] : []), ...convertBind],
                PortBindings: { [`${port}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: `${port}` }] },
                DeviceRequests: gpuDeviceRequests(gpuDevices),
                DeviceCgroupRules: getNvidiaDeviceCgroupRules(),
                NetworkMode: 'modelserver_default',
                ShmSize: 2 * 1024 * 1024 * 1024,
                Ulimits: [{ Name: 'memlock', Soft: -1, Hard: -1 }],
            },
        });
        await container.start();
        const config = { contextSize: context, parallelSlots: parallel, gpuDevices, singleCard: !!size.singleCard, strataPreset: size.preset ? (copy > 1 ? `${size.preset}-${copy}` : size.preset) : 'docker', strataSize: size.label, strataKey: sizeKey, modelFolder: haveLocal ? localDir : null, strataFamily: size.local && !size.launchFamily ? null : family, kv, tune, engineSettings: settings, ...tuningView(settings, tunedKeys), ...(drafting && drafting !== 'auto' ? { drafting } : {}), contextShift: opts.contextShift !== false, compressMemory: opts.compressMemory === true };
        setKey(instanceNetAlias(containerName), port, apiKey);
        await registerInstance(name, container, { containerName, port, config, backend: 'strata' });
        broadcast({ type: 'log', message: `[Strata] starting ${name} (${size.label}, ${context} context) on port ${port}. ${size.local || haveLocal ? 'The first start checks the files, which takes a few minutes.' : `The first start downloads about ${size.downloadGiB} GB and prepares the model, which can take a long time.`}` });
        return { containerId: container.id, port, containerName, name };
    }

    function vllmToolParser(repoId) {
        const s = String(repoId).toLowerCase();
        if (/qwen3[._-]?[5-9]|qwen4/.test(s)) return 'qwen3_coder';
        if (/qwen/.test(s)) return 'hermes';
        if (/llama-?3/.test(s)) return 'llama3_json';
        if (/mistral|devstral/.test(s)) return 'mistral';
        if (/deepseek-?v3/.test(s)) return 'deepseek_v3';
        return null;
    }
    function vllmReasoningParser(repoId) {
        const s = String(repoId).toLowerCase();
        if (/qwen3|qwq/.test(s)) return 'qwen3';
        if (/deepseek-?r1/.test(s)) return 'deepseek_r1';
        return null;
    }

    async function createVllmInstance(opts = {}) {
        const { repoId } = opts;
        if (!isValidHfRepoId(repoId)) { const e = new Error('Invalid HuggingFace repo id (expected "owner/name")'); e.statusCode = 400; throw e; }
        await assertNameFree(repoId);
        const VLLM_IMAGE = vllmImage();
        const info = await imageInfo(VLLM_IMAGE);
        if (!info.present) { const e = new Error(`vLLM is not installed. Install it from the Engines card (docker pull ${VLLM_IMAGE}).`); e.statusCode = 409; throw e; }
        const detected = await getGpuCount();
        let gpuDevices = normalizeGpuDevices(opts.gpuDevices, detected);
        const visible = gpuDevices ? gpuDevices.length : detected;
        const maxModelLen = Number(opts.maxModelLen) || 16384;
        const memUtil = Math.min(0.97, Math.max(0.1, Number(opts.gpuMemoryUtilization) || 0.9));
        const tp = Math.max(1, Math.min(Number(opts.tensorParallelSize) || 1, visible));
        const toolParser = opts.toolCallParser ?? vllmToolParser(repoId);
        const reasoningParser = opts.reasoningParser ?? vllmReasoningParser(repoId);
        const port = allocatePort();
        const containerName = `vllm-hf-${repoId.replace(/\//g, '--')}`;
        const args = [
            '--model', repoId, '--host', '0.0.0.0', '--port', String(port), '--served-model-name', repoId,
            '--max-model-len', String(maxModelLen), '--gpu-memory-utilization', String(memUtil),
            '--tensor-parallel-size', String(tp), '--trust-remote-code',
        ];
        if (toolParser) args.push('--enable-auto-tool-choice', '--tool-call-parser', toolParser);
        if (reasoningParser) args.push('--reasoning-parser', reasoningParser);
        if (typeof opts.extraArgs === 'string' && opts.extraArgs.trim()) args.push(...opts.extraArgs.trim().split(/\s+/));
        await removeStaleContainerByName(containerName);
        const container = await docker.createContainer({
            Image: VLLM_IMAGE, name: containerName, Cmd: args,
            Env: [`VLLM_PORT=${port}`, `VLLM_MODEL=${repoId}`, `VLLM_MAX_LEN=${maxModelLen}`, `MODELSERVER_CTX_SHIFT=${opts.contextShift !== false}`, `MODELSERVER_COMPRESS_MEMORY=${opts.compressMemory === true}`, `HF_TOKEN=${process.env.HUGGING_FACE_HUB_TOKEN || ''}`, ...gpuDevicesEnv(gpuDevices)],
            ExposedPorts: { [`${port}/tcp`]: {} },
            NetworkingConfig: instanceNetworkingConfig(containerName),
            HostConfig: {
                Runtime: 'nvidia',
                Binds: [`${HF_VOLUME}:/root/.cache/huggingface`],
                PortBindings: { [`${port}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: `${port}` }] },
                DeviceRequests: gpuDeviceRequests(gpuDevices),
                DeviceCgroupRules: getNvidiaDeviceCgroupRules(),
                NetworkMode: 'modelserver_default',
                ShmSize: 8 * 1024 * 1024 * 1024,
            },
        });
        await container.start();
        const config = { contextSize: maxModelLen, maxModelLen, parallelSlots: 4, gpuDevices, hfRepoId: repoId, toolCallParser: toolParser, reasoningParser, contextShift: opts.contextShift !== false, compressMemory: opts.compressMemory === true };
        await registerInstance(repoId, container, { containerName, port, config, backend: 'vllm' });
        broadcast({ type: 'log', message: `[vLLM] starting ${repoId} on port ${port}` });
        return { containerId: container.id, port, containerName, name: repoId };
    }

    // ---- Adoption after a webapp restart ------------------------------------
    function classifyContainer(name) {
        if (name.startsWith('strata-')) return { backend: 'strata', modelName: name.slice('strata-'.length) };
        if (name.startsWith('vllm-hf-')) return { backend: 'vllm', modelName: name.slice('vllm-hf-'.length).replace('--', '/') };
        return null;
    }
    function adoptConfig(backend, containerName, env) {
        const get = (k) => { const hit = env.find(e => e.startsWith(`${k}=`)); return hit ? hit.slice(k.length + 1) : null; };
        // No marker = every card. (Number('') is 0: splitting an empty marker
        // used to read as "pinned to GPU 0", and the instance card then showed
        // only that one card after every webapp restart.)
        const devices = (get('MODELSERVER_GPU_DEVICES') || '').split(',').map(x => x.trim()).filter(x => /^\d+$/.test(x)).map(Number);
        const gpuDevices = devices.length ? devices : null;
        if (backend === 'strata') {
            const port = parseInt(get('STRATA_PORT') || get('PORT') || '8080', 10);
            const key = get('API_KEY');
            if (key) setKey(instanceNetAlias(containerName), port, key);
            return { port, config: { contextSize: parseInt(get('CONTEXT'), 10) || 65536, parallelSlots: parseInt(get('PARALLEL'), 10) || 1, gpuDevices, strataSize: get('MODELSERVER_STRATA_SIZE') || get('MODEL'), strataPreset: get('PRESET') || 'docker', strataKey: get('MODELSERVER_STRATA_KEY') || sizeKeyForLabel(get('MODELSERVER_STRATA_SIZE') || get('MODEL')), modelFolder: ((get('MODEL_PATH') || '').match(/^\/models\/([^/]+)/) || [])[1] || null, singleCard: String(get('MODELSERVER_STRATA_KEY') || '').startsWith('local:') || !!((router.FLASH_NEXT_SIZES[sizeKeyForLabel(get('MODELSERVER_STRATA_SIZE') || get('MODEL'))] || {}).singleCard), strataFamily: get('FAMILY'), kv: get('KV'), tune: get('TUNE'), engineSettings: (get('STRATA_SET') || '').split(' ').filter(Boolean), ...tuningView((get('STRATA_SET') || '').split(' ').filter(Boolean), (get('MODELSERVER_STRATA_TUNED') || '').split(',').filter(Boolean)), ...(get('DRAFTING') ? { drafting: get('DRAFTING') } : {}), contextShift: get('MODELSERVER_CTX_SHIFT') !== 'false', compressMemory: get('MODELSERVER_COMPRESS_MEMORY') === 'true' } };
        }
        const port = parseInt(get('VLLM_PORT') || '8000', 10);
        const len = parseInt(get('VLLM_MAX_LEN'), 10) || 16384;
        return { port, config: { contextSize: len, maxModelLen: len, parallelSlots: 4, gpuDevices, hfRepoId: get('VLLM_MODEL'), contextShift: get('MODELSERVER_CTX_SHIFT') !== 'false', compressMemory: get('MODELSERVER_COMPRESS_MEMORY') === 'true' } };
    }

    function publicInstance(name, info) {
        const { containerId, containerName, netHost, port, internalPort, status, config, backend } = info;
        return { name, containerId, containerName, netHost, port, internalPort, status, config, backend };
    }

    async function stopInstance(name) {
        const inst = modelInstances.get(name);
        if (!inst) return;
        const c = docker.getContainer(inst.containerId);
        await c.stop({ t: 120 }).catch(() => {});
        await c.remove({ force: true, v: false }).catch(() => {});
        modelInstances.delete(name);
        if (modelInstances.size === 0) stopSystemMonitoring();
        broadcast({ type: 'status', modelName: name, status: 'stopped' });
    }

    // ---- Routes -------------------------------------------------------------
    function registerRoutes(app, { requireAuth, checkPermission, callerIsAdmin }) {
        const needs = (perm) => (req, res, next) => (
            checkPermission(req.apiKeyData, perm) ? next() : res.status(403).json({ error: `${perm} permission required` })
        );

        app.get('/api/engines', requireAuth, needs('models'), async (req, res) => {
            try {
                // "Check for updates" in the console asks GitHub again now.
                if (req.query.refresh === '1' && callerIsAdmin(req)) upstreamCache.at = 0;
                const [hardware, images, tags] = await Promise.all([hardwareProfile(), installedEngines(), upstreamVersions()]);
                const running = {};
                for (const [name, inst] of modelInstances.entries()) (running[inst.backend] = running[inst.backend] || []).push(name);
                const pinned = { llamacpp: images.llamacpp.labels?.['modelserver.engine.version'], sglang: images.sglang.labels?.['modelserver.engine.version'], vllm: engineVersion('vllm'), strata: engineVersion('strata') };
                const off = offEngines();
                const inventory = await Promise.all(router.ENGINE_IDS.map(id => engineImages(id, images[id].ref)));
                const engines = router.ENGINE_IDS.map((id, n) => {
                    const version = pinned[id] || null;
                    const latest = tags[id] || null;
                    return {
                        ...router.ENGINES[id], installed: images[id].present, image: images[id].ref, version, latest,
                        updateAvailable: !!(version && latest && !/rc|alpha|beta/i.test(latest) && normalizeVersion(version) !== normalizeVersion(latest)),
                        running: running[id] || [],
                        enabled: !off.includes(id),
                        // Installed from a published image (a pull) or built on this server.
                        source: id === 'vllm' || (id === 'strata' && hardware.cpu.avx2) ? 'pull' : 'build',
                        formats: router.ENGINE_FORMATS[id],
                        images: inventory[n].images, diskBytes: inventory[n].diskBytes,
                    };
                });
                if (deps.extraEngines) engines.push(...await deps.extraEngines().catch(() => []));
                res.json({ engines, hardware, flashNextSizes: { ...router.FLASH_NEXT_SIZES, ...await localSizes() }, checkedAt: upstreamCache.at || null });
            } catch (error) { res.status(500).json({ error: error.message }); }
        });

        // Turn an engine on or off. Off: no automatic upgrades or rebuilds and
        // the router never picks it; models can still be loaded on it by hand.
        app.put('/api/engines/:id', requireAuth, async (req, res) => {
            if (!callerIsAdmin(req)) return res.status(403).json({ error: 'Admin only' });
            const { id } = req.params;
            if (!router.ENGINE_IDS.includes(id)) return res.status(404).json({ error: 'Unknown engine' });
            const { enabled } = req.body || {};
            if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled (true or false) is required' });
            try {
                const cur = offEngines();
                const data = writeEngineSwitch(enabled ? cur.filter(e => e !== id) : [...cur, id]);
                const label = router.ENGINES[id].label;
                broadcast({ type: 'log', level: 'info', message: `[Engines] ${label} turned ${enabled ? 'on' : 'off'}${enabled ? '' : ': update.sh and Upgrade all leave it alone, and models are not routed to it automatically'}` });
                res.json({ id, enabled, off: data.off, message: enabled ? `${label} is on. update.sh keeps it up to date again.` : `${label} is off. update.sh will not upgrade or rebuild it.` });
            } catch (error) { res.status(500).json({ error: error.message }); }
        });

        // Remove an engine's images: ?scope=old (keep the one in use) or all.
        app.delete('/api/engines/:id', requireAuth, async (req, res) => {
            if (!callerIsAdmin(req)) return res.status(403).json({ error: 'Admin only' });
            const { id } = req.params;
            if (!router.ENGINE_IDS.includes(id)) return res.status(404).json({ error: 'Unknown engine' });
            const scope = (req.query.scope || req.body?.scope) === 'all' ? 'all' : 'old';
            try {
                const r = await removeEngineImages(id, scope);
                const gb = (r.freedBytes / 1e9).toFixed(1);
                const label = router.ENGINES[id].label;
                const message = scope === 'all'
                    ? `${label} removed (${gb} GB freed). It is turned off so update.sh will not install it again; turn it on and install it to bring it back.`
                    : r.removed.length ? `Removed ${r.removed.length} older ${label} image${r.removed.length === 1 ? '' : 's'} (${gb} GB freed).` : `No older ${label} images to remove.`;
                res.status(r.failed.length && !r.removed.length ? 500 : 200).json({ ...r, scope, message: r.failed.length ? `${message} Could not remove: ${r.failed.map(f => f.ref).join(', ')}.` : message });
            } catch (error) { res.status(error.statusCode || 500).json({ error: error.message, running: error.running }); }
        });

        app.post('/api/engines/plan', requireAuth, needs('models'), async (req, res) => {
            try {
                const { modelName, hfRepoId, format, weightBytes, size } = req.body || {};
                if (!modelName && !hfRepoId) return res.status(400).json({ error: 'modelName or hfRepoId is required' });
                let files = [];
                if (modelName && isValidModelName(modelName)) {
                    files = await fs.readdir(`/models/${modelName}`, { recursive: true }).catch(() => []);
                }
                const local = String(size || '').startsWith('local:') ? await strataSizeOf(size) : null;
                res.json(await planFor({ modelName, hfRepoId, format, weightBytes, files, size: local || size }));
            } catch (error) { res.status(500).json({ error: error.message }); }
        });

        app.get('/api/engines/instances', requireAuth, needs('instances'), (req, res) => {
            res.json([...modelInstances.entries()].filter(([, i]) => i.backend === 'strata' || i.backend === 'vllm').map(([n, i]) => publicInstance(n, i)));
        });

        app.delete('/api/engines/instances/:name', requireAuth, needs('instances'), async (req, res) => {
            const { name } = req.params;
            const inst = modelInstances.get(name);
            if (!inst) return res.status(404).json({ error: 'Instance not found' });
            if (inst.backend !== 'strata' && inst.backend !== 'vllm') return res.status(400).json({ error: 'Use the route for this engine' });
            try {
                await stopInstance(name);
                res.json({ message: `Stopped ${name}` });
            } catch (error) { res.status(500).json({ error: error.message }); }
        });

        // Which engines can run one Library model (a /models/<name> folder),
        // for the load dialog's engine picker.
        app.get('/api/models/:modelName/engines', requireAuth, async (req, res) => {
            try {
                const name = String(req.params.modelName || '');
                if (!isValidModelName(name)) return res.status(400).json({ error: 'Invalid model name' });
                const dir = `/models/${name}`;
                const walk = async (d, depth = 0) => {
                    const out = [];
                    for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
                        const p = `${d}/${e.name}`;
                        if (e.isDirectory() && depth < 2) out.push(...await walk(p, depth + 1));
                        else if (e.isFile()) { const st = await fs.stat(p).catch(() => null); out.push({ name: e.name, size: st ? st.size : 0 }); }
                    }
                    return out;
                };
                const files = await walk(dir);
                const gguf = files.filter(f => /\.gguf$/i.test(f.name) && !/mmproj|engram|ple-/i.test(f.name));
                const weightBytes = gguf.reduce((a, f) => a + f.size, 0);
                const strata = await strataForFolder(name);
                const strataSize = strata && !strata.missing.length ? strata.key : null;
                const packReady = strata ? await strataPackPrepared(strata.key, strata.size) : false;
                const { plan } = await planFor({ modelName: name, files: files.map(f => f.name), weightBytes: weightBytes || undefined, size: strata?.size || undefined,
                    onDisk: !!(strata && !strata.missing.length), packReady });
                const byId = Object.fromEntries((plan.ranked || []).map(r => [r.engine, r]));
                const installed = await installedEngines();
                const off = offEngines();
                const isInstalled = (id) => !!(installed[id] && installed[id].present);
                const opts = [];
                const add = (id, label, viable, reasons, warnings = [], extra = {}) => opts.push({
                    id, label, viable: viable && isInstalled(id) && !off.includes(id),
                    installed: isInstalled(id), off: off.includes(id),
                    reason: !isInstalled(id) ? `${label} is not installed (Engines card).` : off.includes(id) ? `${label} is turned off (Engines card).` : (viable ? null : (reasons[reasons.length - 1] || 'Cannot run this model.')),
                    summary: reasons[0] || '', warnings, score: (byId[id] && byId[id].score) || 0, ...extra,
                });
                const lc = byId.llamacpp || { viable: false, reasons: ['llama.cpp needs a GGUF file.'] };
                add('llamacpp', 'llama.cpp', !!gguf.length && lc.viable !== false, gguf.length ? lc.reasons : ['llama.cpp needs a GGUF file and this folder has none.'], lc.warnings || []);
                // SGLang loads a local GGUF itself (its own GGUF reader), with
                // narrower architecture support than llama.cpp.
                add('sglang', 'SGLang', !!gguf.length, gguf.length ? ['Loads the GGUF with SGLang: high concurrency and prefix caching.'] : ['SGLang needs a GGUF file here (Hugging Face weights load from Discover).'],
                    gguf.length ? ['SGLang reads only some GGUF architectures (no Qwen3.5/3.6 MoE GGUF); if it fails to start, use llama.cpp or Strata.'] : []);
                const st = byId.strata || { viable: false, reasons: [] };
                const sz = strataSize ? strata.size : null;
                if (sz && sz.local) {
                    const cards = ((await hardwareProfile()).gpus || []).map(g => (g.memoryTotalMiB || 0) / 1024);
                    const n = Math.max(1, Math.min(sz.maxGpus || 1, cards.length || 1));
                    const room = strataFiles.gpuRoomGiB({ cardsGiB: cards, gpuGiB: Math.max(0, ...cards) }, n);
                    if (sz.totalGiB + (n > 1 ? 2 * n : 1.5) > room) {
                        (st.warnings = st.warnings || []).push(n > 1
                            ? `This build (${sz.totalGiB} GB) is larger than the ${n} GPUs its engine uses, so part of it runs from RAM and is slower.`
                            : `This build (${sz.totalGiB} GB) is larger than one GPU, so part of it runs from RAM and is slower.`);
                    }
                }
                add('strata', 'Strata', !!strataSize && st.viable !== false,
                    strataSize ? st.reasons : strata ? [`This is a Strata model, but ${strataFiles.missingWords(strata.missing)} ${strata.missing.length > 1 || strata.missing[0] !== 'table' ? 'are' : 'is'} missing. Use "Get missing files" on the model in the Library.`] : [`Strata runs its own builds (.strata) of ${router.STRATA_FAMILY_LABELS.join(', ')}; this folder is not one of them.`],
                    strataSize ? (st.warnings || []) : [],
                    strataSize ? { strataSize, sizeLabel: sz.label, singleCard: !!sz.singleCard, defaultKv: sz.defaultKv || null, ...(sz.kvModes ? { kvModes: sz.kvModes } : {}), ...(sz.maxParallel ? { maxParallel: sz.maxParallel } : {}), ...(sz.maxGpus > 1 ? { maxGpus: sz.maxGpus } : {}), requiresFreeGpus: (st.requires || []).includes('free-gpus') && !sz.singleCard } : {});
                add('vllm', 'vLLM', false, ['vLLM loads Hugging Face repos — load it from Discover instead.']);
                const viable = opts.filter(o => o.viable).sort((a, b) => b.score - a.score);
                res.json({ model: name, engines: opts, recommended: viable[0] ? viable[0].id : null, gpus: (await hardwareProfile()).gpus || [] });
            } catch (e) { res.status(500).json({ error: e.message }); }
        });

        app.post('/api/engines/strata/load', requireAuth, needs('models'), async (req, res) => {
            try {
                const result = await createStrataInstance(req.body || {});
                res.json({ message: 'Instance created', backend: 'strata', ...result });
            } catch (error) { res.status(error.statusCode || 500).json({ error: error.message }); }
        });

        // Speed settings measured on this machine, per model and card count.
        app.get('/api/engines/strata/tuning', requireAuth, needs('models'), (req, res) => {
            res.json({ file: strataTuning.FILE, ...strataTuning.read() });
        });
        app.put('/api/engines/strata/tuning', requireAuth, async (req, res) => {
            if (!callerIsAdmin(req)) return res.status(403).json({ error: 'Admin only' });
            const b = req.body || {};
            const sizeKey = String(b.size || '').toLowerCase();
            const cards = parseInt(b.cards, 10);
            if (!(await strataSizeOf(sizeKey)) || !(cards >= 1 && cards <= 16)) return res.status(400).json({ error: 'size (a Strata model size) and cards (1-16) are required' });
            if (b.settings !== null && (typeof b.settings !== 'object' || Array.isArray(b.settings))) return res.status(400).json({ error: 'settings must be an object of engine settings, or null to remove the entry' });
            const bad = b.settings ? Object.keys(b.settings).filter(k => !(k in strataTuning.clean({ [k]: b.settings[k] }))) : [];
            if (bad.length) return res.status(400).json({ error: `Invalid engine setting: ${bad[0]}` });
            try {
                const next = strataTuning.save(sizeKey, cards, b.settings === null ? null : { settings: b.settings, drafting: b.drafting, note: b.note, engine: b.engine, measuredAt: b.measuredAt });
                res.json({ ok: true, ...next });
            } catch (e) { res.status(500).json({ error: e.message }); }
        });

        app.post('/api/engines/vllm/load', requireAuth, needs('models'), async (req, res) => {
            try {
                const result = await createVllmInstance(req.body || {});
                res.json({ message: 'Instance created', backend: 'vllm', ...result });
            } catch (error) { res.status(error.statusCode || 500).json({ error: error.message }); }
        });

        // Pulls a published engine image. Build-from-source engines (llama.cpp,
        // SGLang, the SSE4.2 Strata) stay in the build scripts.
        app.post('/api/engines/:id/install', requireAuth, async (req, res) => {
            if (!callerIsAdmin(req)) return res.status(403).json({ error: 'Admin only' });
            const hw = await hardwareProfile();
            const ref = req.params.id === 'vllm' ? vllmImage() : (req.params.id === 'strata' && hw.cpu.avx2 ? strataPublishedImage() : null);
            if (!ref) return res.status(400).json({ error: 'This engine is built on this server: install it with its Install button (a build) or ./build.sh.' });
            // Installing is a clear sign it is wanted: turn it back on.
            if (offEngines().includes(req.params.id)) writeEngineSwitch(offEngines().filter(e => e !== req.params.id));
            res.status(202).json({ message: `Downloading ${ref}. Progress appears in Logs.` });
            docker.pull(ref, (err, stream) => {
                if (err) { broadcast({ type: 'log', level: 'error', message: `[Engines] pull failed: ${err.message}` }); return; }
                docker.modem.followProgress(stream, (e) => {
                    broadcast({ type: 'log', level: e ? 'error' : 'success', message: e ? `[Engines] pull failed: ${e.message}` : `[Engines] ${ref} installed` });
                });
            });
        });
    }

    return { offEngines, installedEngines, stopInstance, engineVersion, hardwareProfile, planFor, noteSpeed, classifyContainer, adoptConfig, registerRoutes, createStrataInstance, createVllmInstance, publicInstance };
}

module.exports = { create };
