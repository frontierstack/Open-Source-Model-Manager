'use strict';
// Image-generation engine.
//
// Diffusion image models (Qwen-Image and the like) are not language models:
// no text engine can load them. Each loaded image model runs in its own
// container from `modelserver-image` (image-engine/: Diffusers behind a small
// HTTP API). These instances are kept OUT of `modelInstances` on purpose: that
// map is what chat, /v1 and the request router treat as language models.
//
// A model file is only the diffusion transformer. The text encoder, VAE,
// processor and scheduler ("base components") and the few-step adapters come
// from the family's base repository and are downloaded once into
// /models/.modelserver/image-engine/, outside the Library.

const crypto = require('crypto');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const axios = require('axios');
const ggufInspect = require('./ggufInspect');

const IMAGE_REF = 'modelserver-image:latest';
const SRC_DIR = path.join(__dirname, '..', 'image-engine');
const DATA_DIR = '/models/.modelserver/image-engine';
const CONTAINER_PREFIX = 'imagegen-';
const INTERNAL_PORT = 8001;
const ROLE_LABEL = 'image-engine';
const GENERATE_TIMEOUT_MS = parseInt(process.env.IMAGE_GENERATE_TIMEOUT_MS, 10) || 15 * 60 * 1000;

// What each supported family needs besides the model file. `files` are paths
// in the base repository; `modes` are the ways to sample (an adapter makes a
// few-step mode). Sizes are for the plan shown before a load.
const FAMILIES = {
    qwen_image21: {
        label: 'Qwen-Image 2.1',
        edit: true,
        base: {
            repo: 'Qwen/Qwen-Image-2.1', dir: 'Qwen-Image-2.1',
            include: /^(model_index\.json|processor\/|scheduler\/|text_encoder\/|vae\/|transformer\/config\.json)/,
            approxBytes: 18.9e9,
        },
        adapters: {
            turbo8: { repo: 'chatrlabs/Qwen-Image-2.1-Uncensored-Omni-LoRA-v0.1', file: 'chatrlabs-omni-turbo-8step-fp32.safetensors', approxBytes: 0.67e9 },
            turbo4: { repo: 'chatrlabs/Qwen-Image-2.1-Uncensored-Omni-LoRA-v0.1', file: 'chatrlabs-omni-turbo-4step-fp32.safetensors', approxBytes: 0.67e9 },
        },
        modes: {
            turbo8: { label: 'Fast (8 steps)', steps: 8, cfg: 1.0, adapter: 'turbo8' },
            turbo4: { label: 'Fastest (4 steps)', steps: 4, cfg: 1.0, adapter: 'turbo4' },
            quality: { label: 'Best quality (35 steps)', steps: 35, cfg: 5.0, negative: ' ' },
        },
        defaultMode: 'turbo8',
        textEncoderGiB: 17.5,
        // Measured (Q8_0, 1024x1024): the denoising card peaks 1.3 GiB above
        // the weights (adapters + activations); decoding the finished image
        // needs about 6.6 GiB for a moment plus 1.1 for the VAE, on another card.
        overheadGiB: 2.5,
        decodeGiB: 8,
        // The engine caps the output by the free memory on the decode card
        // (1536x1536 ran out on a card shared with the text encoder and took
        // over five minutes on the CPU); this is only the ceiling above that.
        maxPixels: 2048 * 2048,
        // Larger pictures (up to 4K) are made at the size that fits and then
        // enlarged with this model, in tiles.
        upscaler: { url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth', file: 'RealESRGAN_x4plus.pth', bytes: 67040989 },
    },
};

const SIZE_PRESETS = {
    square: [1024, 1024], portrait: [768, 1152], landscape: [1152, 768], tall: [768, 1344], wide: [1344, 768],
};

function containerNameFor(model) { return `${CONTAINER_PREFIX}${model}`; }

function sourceHash() {
    const h = crypto.createHash('sha1');
    for (const f of ['Dockerfile', 'Dockerfile.app', 'server.py']) {
        try { h.update(fsSync.readFileSync(path.join(SRC_DIR, f))); } catch (_) { h.update(`missing:${f}`); }
    }
    return h.digest('hex').slice(0, 16);
}

// The libraries live in their own TAGGED image, named after the Dockerfile
// that installs them. Docker's layer cache for this kind of build is a chain of
// untagged images, which any cleanup of dangling images removes: every rebuild
// after an update then re-installed ~6 GB of libraries (about ten minutes).
const BASE_REPO = 'modelserver-image-base';
function baseRef() {
    const h = crypto.createHash('sha1');
    try { h.update(fsSync.readFileSync(path.join(SRC_DIR, 'Dockerfile'))); } catch (_) { h.update('missing'); }
    return `${BASE_REPO}:${h.digest('hex').slice(0, 12)}`;
}

// "1024x768", "portrait", {width,height} -> [w, h] or null.
function parseSize(size, width, height) {
    if (width && height) return [parseInt(width, 10), parseInt(height, 10)];
    const s = String(size || '').trim().toLowerCase();
    if (!s) return null;
    if (SIZE_PRESETS[s]) return SIZE_PRESETS[s];
    const m = s.match(/^(\d{3,4})\s*[x×*]\s*(\d{3,4})$/);
    if (m) return [parseInt(m[1], 10), parseInt(m[2], 10)];
    const r = s.match(/^(\d{1,2})\s*[:/]\s*(\d{1,2})$/);
    if (r) {
        const a = parseInt(r[1], 10) / parseInt(r[2], 10);
        if (a > 0.3 && a < 3.4) {
            const area = 1024 * 1024;
            const w = Math.round(Math.sqrt(area * a) / 16) * 16;
            return [w, Math.round(area / w / 16) * 16];
        }
    }
    return null;
}

function create(deps) {
    const {
        docker, broadcast, instanceNetAlias, instanceNetworkingConfig, gpuDeviceRequests, gpuDevicesEnv,
        getNvidiaDeviceCgroupRules, getGpuCount, normalizeGpuDevices, removeStaleContainerByName,
        isValidModelName, getModelsVolumeBind, execPromise,
    } = deps;

    // name -> { name, model, file, family, containerName, containerId, host, status, stage, error, config, health, startedAt }
    const instances = new Map();
    const downloads = new Map();    // key -> { key, label, totalBytes, doneBytes, status, error, promise }
    let build = null;               // { status: 'building'|'failed'|'done', startedAt, lines: [], error }

    const logLine = (message, level = 'info') => broadcast({ type: 'log', level, message: `[Image] ${message}` });

    // ---- Which Library folders hold image models ---------------------------
    async function describeFolder(modelName) {
        if (!isValidModelName(modelName)) return null;
        const dir = `/models/${modelName}`;
        const files = await fs.readdir(dir, { recursive: true }).catch(() => []);
        const ggufs = files.filter(f => /\.gguf$/i.test(f) && !/mmproj/i.test(f));
        const found = [];
        for (const f of ggufs) {
            const k = await ggufInspect.modelKind(path.join(dir, f));
            if (k.kind !== 'image') continue;
            const st = await fs.stat(path.join(dir, f)).catch(() => null);
            found.push({ file: f, architecture: k.architecture, bytes: st ? st.size : 0 });
        }
        if (!found.length) return null;
        found.sort((a, b) => b.bytes - a.bytes);
        const architecture = found[0].architecture;
        const family = FAMILIES[architecture] ? architecture : null;
        return { model: modelName, files: found, architecture, family, familyLabel: family ? FAMILIES[family].label : architecture, supported: !!family };
    }
    async function isImageModel(modelName) { return !!(await describeFolder(modelName).catch(() => null)); }

    // ---- The engine's own image ------------------------------------------
    async function imageStatus() {
        const want = sourceHash();
        try {
            const inspect = await docker.getImage(IMAGE_REF).inspect();
            const labels = inspect.Config?.Labels || {};
            return {
                installed: true, ref: IMAGE_REF, id: inspect.Id, size: inspect.Size || 0,
                version: labels['modelserver.engine.version'] || null,
                source: labels['modelserver.image.src'] || null,
                current: labels['modelserver.image.src'] === want,
                created: inspect.Created,
            };
        } catch (_) { return { installed: false, ref: IMAGE_REF, current: false }; }
    }

    // Builds modelserver-image from image-engine/. The dependency layer is the
    // long part (a few GB of wheels) and lives in its own tagged image, so a rebuild after a change
    // to server.py takes seconds.
    function buildImage() {
        if (build && build.status === 'building') return build;
        const state = { status: 'building', startedAt: Date.now(), lines: [], error: null };
        build = state;
        logLine('building the image engine');
        const note = (text) => {
            const t = String(text || '').trim();
            if (!t) return;
            state.lines.push(t.slice(0, 300));
            if (state.lines.length > 200) state.lines.shift();
            if (/^Step \d+\/\d+|Successfully|error|ERROR/.test(t)) logLine(`build: ${t.slice(0, 200)}`);
        };
        state.promise = (async () => {
            const run = async (src, options) => {
                const stream = await docker.buildImage({ context: SRC_DIR, src }, { rm: true, forcerm: true, ...options });
                await new Promise((resolve, reject) => {
                    docker.modem.followProgress(stream, (err, out) => {
                        if (err) return reject(err);
                        const bad = (out || []).find(o => o && (o.error || o.errorDetail));
                        if (bad) return reject(new Error(bad.error || bad.errorDetail?.message || 'build failed'));
                        resolve();
                    }, (ev) => note(ev && (ev.stream || ev.status || ev.error)));
                });
            };
            const base = baseRef();
            const haveBase = await docker.getImage(base).inspect().then(() => true, () => false);
            if (!haveBase) {
                logLine('installing the image engine\'s libraries (a few GB, about ten minutes; kept for later rebuilds)');
                await run(['Dockerfile'], { t: base, dockerfile: 'Dockerfile' });
            }
            await run(['Dockerfile.app', 'server.py'], {
                t: IMAGE_REF, dockerfile: 'Dockerfile.app', buildargs: { BASE: base }, labels: { 'modelserver.image.src': sourceHash() },
            });
            // Library images of earlier Dockerfile versions are no longer needed.
            try {
                for (const im of await docker.listImages({ filters: { reference: [BASE_REPO] } })) {
                    for (const tag of im.RepoTags || []) if (tag.startsWith(`${BASE_REPO}:`) && tag !== base) await docker.getImage(tag).remove().catch(() => {});
                }
            } catch (_) { /* cleanup only */ }
            state.status = 'done';
            logLine(`image engine installed${haveBase ? '' : ' (libraries kept as ' + base + ')'}`, 'success');
            await reloadIdleInstances();
        })().catch((e) => {
            state.status = 'failed';
            state.error = e.message;
            logLine(`image engine build failed: ${e.message}`, 'error');
        });
        return state;
    }

    // After an update of the webapp the engine's sources may be newer than its
    // image: rebuild it (the libraries are cached, so this takes seconds).
    // A loaded model keeps running on the image it was started from: once the
    // new one is built, restart it with the same settings unless it is busy.
    async function reloadIdleInstances() {
        const st = await imageStatus();
        for (const inst of [...instances.values()]) {
            if (inst.status !== 'running' || !inst.containerId) continue;
            try {
                const c = await docker.getContainer(inst.containerId).inspect();
                if (c.Image === st.id) continue;
                const p = await progress(inst.name);
                if (p && p.running) { logLine(`${inst.name} is generating: it keeps the earlier engine build until it is reloaded`, 'warning'); continue; }
                const opts = { model: inst.name, file: inst.file, gpuDevices: inst.config.gpuDevices, defaultMode: inst.config.defaultMode };
                logLine(`reloading ${inst.name} on the new engine build`);
                await stop(inst.name);
                await load(opts);
            } catch (e) { logLine(`${inst.name} was not reloaded on the new engine build: ${e.message}`, 'warning'); }
        }
    }
    async function refreshIfStale() {
        const st = await imageStatus();
        if (!st.installed || st.current || (build && build.status === 'building')) return false;
        logLine('the image engine sources changed: rebuilding it');
        buildImage();
        return true;
    }

    // ---- Base components and adapters -----------------------------------
    async function repoFiles(repo) {
        const { data } = await axios.get(`https://huggingface.co/api/models/${repo}?blobs=true`, {
            timeout: 30000, headers: hfHeaders(),
        });
        return (data.siblings || []).map(s => ({ path: s.rfilename, size: s.size || 0 }));
    }
    function hfHeaders() {
        const t = process.env.HUGGING_FACE_HUB_TOKEN || process.env.HF_TOKEN;
        return t ? { Authorization: `Bearer ${t}` } : {};
    }
    const baseDir = (family) => path.join(DATA_DIR, 'base', FAMILIES[family].base.dir);
    const adapterPath = (family, key) => path.join(DATA_DIR, 'loras', FAMILIES[family].adapters[key].file);
    const upscalerPath = (family) => path.join(DATA_DIR, 'upscalers', FAMILIES[family].upscaler.file);
    const manifestPath = (family) => path.join(baseDir(family), '.manifest.json');

    // The list of base files with sizes, kept beside them so a later check
    // needs no network.
    async function baseManifest(family, { fetch = false } = {}) {
        try { return JSON.parse(await fs.readFile(manifestPath(family), 'utf8')); } catch (_) { /* not yet */ }
        if (!fetch) return null;
        const fam = FAMILIES[family];
        const files = (await repoFiles(fam.base.repo)).filter(f => fam.base.include.test(f.path));
        if (!files.length) throw new Error(`No component files found in ${fam.base.repo}`);
        await fs.mkdir(baseDir(family), { recursive: true });
        await fs.writeFile(manifestPath(family), JSON.stringify({ repo: fam.base.repo, files }, null, 1));
        return { repo: fam.base.repo, files };
    }
    async function sizeOf(p) { const st = await fs.stat(p).catch(() => null); return st && st.isFile() ? st.size : -1; }

    // What is still missing for a family: base files and adapters.
    async function missingComponents(family) {
        const fam = FAMILIES[family];
        const out = [];
        const manifest = await baseManifest(family, { fetch: true }).catch(() => null);
        if (!manifest) out.push({ kind: 'base', label: `${fam.label} text encoder and VAE`, bytes: fam.base.approxBytes, all: true });
        else {
            for (const f of manifest.files) {
                const have = await sizeOf(path.join(baseDir(family), f.path));
                if (have !== f.size) out.push({ kind: 'base', repo: manifest.repo, path: f.path, dest: path.join(baseDir(family), f.path), bytes: f.size, have: Math.max(0, have) });
            }
        }
        if (fam.upscaler) {
            const have = await sizeOf(upscalerPath(family));
            if (have !== fam.upscaler.bytes) out.push({ kind: 'upscaler', url: fam.upscaler.url, path: fam.upscaler.file, dest: upscalerPath(family), bytes: fam.upscaler.bytes, have: Math.max(0, have), exact: true });
        }
        for (const [key, a] of Object.entries(fam.adapters || {})) {
            const have = await sizeOf(adapterPath(family, key));
            if (have < a.approxBytes * 0.9) out.push({ kind: 'adapter', key, repo: a.repo, path: a.file, dest: adapterPath(family, key), bytes: a.approxBytes, have: Math.max(0, have) });
        }
        return out;
    }

    async function downloadFile(repo, file, dest, expected, onBytes, directUrl) {
        await fs.mkdir(path.dirname(dest), { recursive: true });
        const url = directUrl || `https://huggingface.co/${repo}/resolve/main/${file.split('/').map(encodeURIComponent).join('/')}`;
        for (let attempt = 0; ; attempt++) {
            let have = Math.max(0, await sizeOf(dest));
            if (expected && have === expected) return;
            if (expected && have > expected) { await fs.unlink(dest).catch(() => {}); have = 0; }
            try {
                const resp = await axios.get(url, {
                    responseType: 'stream', timeout: 60000, maxRedirects: 5,
                    headers: { ...(directUrl ? {} : hfHeaders()), ...(have ? { Range: `bytes=${have}-` } : {}) },
                    validateStatus: s => s === 200 || s === 206,
                });
                const append = resp.status === 206 && have > 0;
                if (!append) have = 0;
                await new Promise((resolve, reject) => {
                    const out = fsSync.createWriteStream(dest, { flags: append ? 'a' : 'w' });
                    resp.data.on('data', (c) => onBytes(c.length));
                    resp.data.on('error', reject);
                    out.on('error', reject);
                    out.on('finish', resolve);
                    resp.data.pipe(out);
                });
                const got = await sizeOf(dest);
                if (expected && got !== expected) throw new Error(`size ${got} of ${expected}`);
                return;
            } catch (e) {
                if (attempt >= 6) throw new Error(`${file}: ${e.message}`);
                await new Promise(r => setTimeout(r, 4000 * (attempt + 1)));
            }
        }
    }

    // Downloads whatever a family still lacks. One run per family at a time;
    // callers share the same promise.
    function ensureComponents(family) {
        const running = downloads.get(family);
        if (running && running.status === 'downloading') return running;
        const fam = FAMILIES[family];
        const state = { key: family, label: fam.label, status: 'downloading', totalBytes: 0, doneBytes: 0, startedAt: Date.now(), error: null };
        downloads.set(family, state);
        state.promise = (async () => {
            await baseManifest(family, { fetch: true });
            const missing = await missingComponents(family);
            if (!missing.length) { state.status = 'done'; return; }
            state.totalBytes = missing.reduce((a, m) => a + m.bytes, 0);
            state.doneBytes = missing.reduce((a, m) => a + (m.have || 0), 0);
            logLine(`downloading ${fam.label} components: ${missing.length} file${missing.length === 1 ? '' : 's'}, ${((state.totalBytes - state.doneBytes) / 1e9).toFixed(1)} GB`);
            let lastLog = Date.now();
            const onBytes = (n) => {
                state.doneBytes += n;
                if (Date.now() - lastLog > 30000) {
                    lastLog = Date.now();
                    logLine(`components ${(state.doneBytes / 1e9).toFixed(1)} of ${(state.totalBytes / 1e9).toFixed(1)} GB (${Math.round(100 * state.doneBytes / state.totalBytes)}%)`);
                }
            };
            // Four at a time: the link is the limit, not the connection count.
            const queue = missing.slice().sort((a, b) => a.bytes - b.bytes);
            await Promise.all(Array.from({ length: 4 }, async () => {
                for (let m = queue.shift(); m; m = queue.shift()) {
                    await downloadFile(m.repo, m.path, m.dest, (m.kind === 'base' || m.exact) ? m.bytes : 0, onBytes, m.url);
                }
            }));
            state.status = 'done';
            logLine(`${fam.label} components downloaded`, 'success');
        })().catch((e) => {
            state.status = 'failed';
            state.error = e.message;
            logLine(`component download failed: ${e.message}`, 'error');
            throw e;
        });
        state.promise.catch(() => {});
        return state;
    }

    // ---- Placement ----------------------------------------------------------
    async function gpus() {
        try {
            const { stdout } = await execPromise('nvidia-smi --query-gpu=index,name,memory.total,memory.free,pcie.link.width.current --format=csv,noheader,nounits');
            return stdout.trim().split('\n').map((l) => {
                const [index, name, total, free, pcie] = l.split(',').map(s => s.trim());
                return { index: parseInt(index, 10), name, totalGiB: parseInt(total, 10) / 1024, freeGiB: parseInt(free, 10) / 1024, pcieWidth: parseInt(pcie, 10) || 0 };
            }).filter(g => g.name);
        } catch (_) { return []; }
    }

    // Cards for a load. First = the denoising card (needs the weights plus
    // working room), the rest take the text encoder. With nothing asked for:
    // the roomiest free card first, then free cards until the encoder fits.
    async function planPlacement(family, weightBytes, requested) {
        const fam = FAMILIES[family];
        const all = await gpus();
        const mainNeed = weightBytes / (1024 ** 3) + fam.overheadGiB;
        const notes = [];
        let chosen;
        if (Array.isArray(requested) && requested.length) {
            chosen = requested.map(i => all.find(g => g.index === i)).filter(Boolean);
            // The roomiest of the chosen cards does the denoising.
            chosen.sort((a, b) => b.freeGiB - a.freeGiB);
        } else {
            const free = all.filter(g => g.freeGiB >= 4).sort((a, b) => (b.freeGiB - a.freeGiB) || (b.pcieWidth - a.pcieWidth));
            chosen = free.slice(0, 1);
            let encoderRoom = 0;
            for (const g of free.slice(1)) {
                if (encoderRoom >= fam.textEncoderGiB + fam.decodeGiB) break;
                if (g.freeGiB < 6) continue;
                chosen.push(g);
                encoderRoom += g.freeGiB - 1.2;
            }
        }
        if (!chosen.length) return { ok: false, error: 'No GPU has free memory for an image model. Unload a model first.', gpus: all };
        const main = chosen[0];
        if (main.freeGiB < mainNeed) {
            return { ok: false, gpus: all, error: `The image model needs about ${mainNeed.toFixed(0)} GB free on one GPU; the freest${requested ? ' of the chosen cards' : ''} (GPU ${main.index}) has ${main.freeGiB.toFixed(1)} GB. Unload a model first.` };
        }
        const encoderRoom = chosen.slice(1).reduce((a, g) => a + Math.max(0, g.freeGiB - 1.2), 0) + Math.max(0, main.freeGiB - mainNeed - 1.5);
        if (encoderRoom >= fam.textEncoderGiB && encoderRoom < fam.textEncoderGiB + fam.decodeGiB) {
            notes.push(`These cards hold the model and its text encoder but leave too little room to finish (decode) an image on a GPU, so that last step runs on the CPU and adds tens of seconds per image. A third card with ${fam.decodeGiB} GB free avoids it.`);
        }
        if (encoderRoom < fam.textEncoderGiB) {
            notes.push(`The text encoder (${fam.textEncoderGiB} GB) only partly fits on the GPUs (${encoderRoom.toFixed(0)} GB free for it), so part of it runs on the CPU and each prompt takes longer to read. Generation speed itself is unchanged.`);
        }
        return { ok: true, devices: chosen.map(g => g.index), main: main.index, mainNeedGiB: mainNeed, encoderRoomGiB: encoderRoom, notes, gpus: all };
    }

    // ---- Instances ------------------------------------------------------
    function publicInstance(inst) {
        const { name, model, file, family, containerName, status, stage, error, config, health, startedAt, readyAt, lastImageAt, generated } = inst;
        const fam = FAMILIES[family] || {};
        const dl = downloads.get(family);
        return {
            name, model, file, family, familyLabel: fam.label || family, backend: 'image', containerName, status, stage, error,
            config, startedAt, readyAt: readyAt || null, generated: generated || 0, lastImageAt: lastImageAt || null,
            modes: (health && health.modes) || {}, defaultMode: (health && health.defaultMode) || config?.defaultMode || null,
            supportsEdit: !!(health && health.supportsEdit), maxPixels: (health && health.maxPixels) || null, upscaler: (health && health.upscaler) || null, upscaleMaxSide: (health && health.upscaleMaxSide) || null, devices: (health && health.devices) || [], placement: (health && health.placement) || null,
            busy: !!(health && health.busy), lastSeconds: (health && health.lastSeconds) || null,
            download: status === 'downloading' && dl ? { totalBytes: dl.totalBytes, doneBytes: dl.doneBytes } : null,
        };
    }
    const baseUrl = (inst) => `http://${inst.host}:${INTERNAL_PORT}`;

    function setStatus(inst, status, extra = {}) {
        Object.assign(inst, { status }, extra);
        broadcast({ type: 'status', modelName: inst.name, status, backend: 'image' });
    }

    async function lastLogLines(containerId, n = 40) {
        try {
            const buf = await docker.getContainer(containerId).logs({ stdout: true, stderr: true, tail: n });
            return buf.toString('utf8').split('\n').map(l => l.replace(/[\x00-\x08]/g, '').replace(/^[^\x20-\x7e]+/, '').trim()).filter(Boolean);
        } catch (_) { return []; }
    }

    async function followLogs(inst) {
        try {
            const stream = await docker.getContainer(inst.containerId).logs({ follow: true, stdout: true, stderr: true, tail: 0 });
            stream.on('data', (chunk) => {
                for (const raw of chunk.toString('utf8').split('\n')) {
                    const line = raw.replace(/[\x00-\x08]/g, '').replace(/^[^\x20-\x7e]+/, '').trim();
                    const m = line.match(/\[image\]\s*(.*)$/);
                    if (m) logLine(`${inst.name}: ${m[1]}`, /ERROR/.test(m[1]) ? 'error' : 'info');
                }
            });
            stream.on('error', () => {});
        } catch (_) { /* the health watch still reports the outcome */ }
    }

    // Watches one instance from start to exit: the load stage while it loads,
    // a slow heartbeat once it is ready, and the reason when the container dies.
    function watch(inst) {
        const tick = async () => {
            if (instances.get(inst.name) !== inst || inst.stopping) return;
            let running = false;
            try { running = (await docker.getContainer(inst.containerId).inspect()).State.Running === true; } catch (_) { /* gone */ }
            if (!running) {
                const lines = await lastLogLines(inst.containerId);
                const err = [...lines].reverse().find(l => /ERROR|Error|error:|out of memory/i.test(l)) || lines[lines.length - 1] || 'the container exited';
                const text = err.replace(/^.*\[image\]\s*/, '').slice(0, 400);
                await docker.getContainer(inst.containerId).remove({ force: true }).catch(() => {});
                setStatus(inst, 'failed', { error: text, stage: 'stopped' });
                logLine(`${inst.name} stopped: ${text}`, 'error');
                return;
            }
            try {
                const { data } = await axios.get(`${baseUrl(inst)}/health`, { timeout: 5000 });
                inst.health = data;
                inst.stage = data.stage;
                if (data.status === 'ready' && inst.status !== 'running') {
                    setStatus(inst, 'running', { readyAt: Date.now(), error: null });
                    logLine(`${inst.name} is ready (${Object.values(data.modes || {}).map(m => m.label).join(', ')})`, 'success');
                } else if (data.status === 'error') {
                    inst.error = data.error;
                }
            } catch (_) { /* still starting */ }
            inst.timer = setTimeout(tick, inst.status === 'running' ? 10000 : 2500);
            inst.timer.unref?.();
        };
        inst.timer = setTimeout(tick, 1500);
        inst.timer.unref?.();
    }

    async function startContainer(inst, placement) {
        const fam = FAMILIES[inst.family];
        const modes = {};
        for (const [key, m] of Object.entries(fam.modes)) {
            if (m.adapter && (await sizeOf(adapterPath(inst.family, m.adapter))) <= 0) continue;
            modes[key] = { label: m.label, steps: m.steps, cfg: m.cfg, negative: m.negative || null, lora: m.adapter ? adapterPath(inst.family, m.adapter) : null };
        }
        const defaultMode = modes[inst.config.defaultMode] ? inst.config.defaultMode : (modes[fam.defaultMode] ? fam.defaultMode : Object.keys(modes)[0]);
        inst.config.defaultMode = defaultMode;
        const env = [
            `PORT=${INTERNAL_PORT}`,
            `IMAGE_MODEL=/models/${inst.model}/${inst.file}`,
            `IMAGE_BASE=${baseDir(inst.family)}`,
            `IMAGE_FAMILY=${inst.family}`,
            `IMAGE_MODES=${JSON.stringify(modes)}`,
            `IMAGE_DEFAULT_MODE=${defaultMode}`,
            `IMAGE_MAIN_RESERVE_GIB=${fam.overheadGiB}`,
            ...(fam.upscaler && (await sizeOf(upscalerPath(inst.family))) > 0 ? [`IMAGE_UPSCALER=${upscalerPath(inst.family)}`] : []),
            `IMAGE_MAX_PIXELS=${process.env.IMAGE_MAX_PIXELS || fam.maxPixels || 2048 * 2048}`,
            // Everything it reads is local: no hub access, and no optional compiled
            // kernels fetched from the hub at start.
            'HF_HUB_OFFLINE=1', 'USE_HUB_KERNELS=NO',
            `MODELSERVER_IMAGE_MODEL=${inst.model}`,
            `MODELSERVER_IMAGE_FILE=${inst.file}`,
            ...gpuDevicesEnv(placement.devices),
        ];
        await removeStaleContainerByName(inst.containerName);
        const container = await docker.createContainer({
            Image: IMAGE_REF, name: inst.containerName, Env: env,
            Labels: { 'modelserver.role': ROLE_LABEL },
            StopTimeout: 20,
            NetworkingConfig: instanceNetworkingConfig(inst.containerName),
            HostConfig: {
                Runtime: 'nvidia',
                Binds: [getModelsVolumeBind()],
                DeviceRequests: gpuDeviceRequests(placement.devices),
                DeviceCgroupRules: getNvidiaDeviceCgroupRules(),
                NetworkMode: 'modelserver_default',
                ShmSize: 2 * 1024 * 1024 * 1024,
            },
        });
        await container.start();
        inst.containerId = container.id;
        inst.host = instanceNetAlias(inst.containerName);
        inst.config.gpuDevices = placement.devices;
        setStatus(inst, 'loading', { stage: 'starting', error: null });
        followLogs(inst);
        watch(inst);
    }

    // Load an image model from a Library folder.
    async function load(opts = {}) {
        const model = String(opts.model || opts.modelName || '');
        const info = await describeFolder(model);
        const fail = (code, message) => { const e = new Error(message); e.statusCode = code; return e; };
        if (!info) throw fail(400, `${model} is not an image model.`);
        if (!info.supported) throw fail(400, `The image engine has no loader for '${info.architecture}' models yet (supported: ${Object.values(FAMILIES).map(f => f.label).join(', ')}).`);
        const img = await imageStatus();
        if (!img.installed) throw fail(409, 'The image engine is not installed yet. Install it from the Inference engines section (My Models).');
        const existing = instances.get(model);
        if (existing && ['downloading', 'loading', 'running'].includes(existing.status)) throw fail(400, `${model} is already ${existing.status === 'running' ? 'loaded' : 'loading'}.`);
        const pick = opts.file ? info.files.find(f => f.file === opts.file) : info.files[0];
        if (!pick) throw fail(400, `File ${opts.file} is not an image model in ${model}.`);
        const detected = await getGpuCount();
        // Every card chosen by hand means "use them all" (a card to itself for
        // decoding = larger pictures), not the automatic three.
        const asked = Array.isArray(opts.gpuDevices) ? [...new Set(opts.gpuDevices.map(Number).filter(Number.isInteger))] : [];
        const requested = detected > 0 && asked.length >= detected ? Array.from({ length: detected }, (_, i) => i) : normalizeGpuDevices(opts.gpuDevices, detected);
        const placement = await planPlacement(info.family, pick.bytes, requested);
        if (!placement.ok) throw fail(409, placement.error);

        const inst = {
            name: model, model, file: pick.file, family: info.family, containerName: containerNameFor(model),
            status: 'starting', stage: 'preparing', error: null, startedAt: Date.now(), health: null, generated: 0,
            config: { gpuDevices: placement.devices, defaultMode: opts.defaultMode || FAMILIES[info.family].defaultMode, notes: placement.notes },
        };
        instances.set(model, inst);
        const missing = await missingComponents(info.family);
        const go = async () => {
            if (missing.length) {
                setStatus(inst, 'downloading', { stage: 'downloading the text encoder and VAE' });
                await ensureComponents(info.family).promise;
                if (instances.get(model) !== inst || inst.stopping) return;
            }
            // The cards may have filled up while the files came down.
            const p = missing.length ? await planPlacement(info.family, pick.bytes, requested) : placement;
            if (!p.ok) throw new Error(p.error);
            await startContainer(inst, p);
        };
        go().catch((e) => {
            if (instances.get(model) !== inst) return;
            setStatus(inst, 'failed', { error: e.message, stage: 'stopped' });
            logLine(`${model} could not start: ${e.message}`, 'error');
        });
        logLine(`loading ${model} (${info.familyLabel}, ${pick.file}) on GPU ${placement.devices.join(', ')}${missing.length ? '; its text encoder and VAE are downloaded first' : ''}`);
        for (const n of placement.notes) logLine(n, 'warning');
        return { name: model, backend: 'image', containerName: inst.containerName, gpuDevices: placement.devices, downloading: missing.length > 0, notes: placement.notes };
    }

    async function stop(name) {
        const inst = instances.get(name);
        if (!inst) return false;
        inst.stopping = true;
        if (inst.timer) clearTimeout(inst.timer);
        if (inst.containerId) {
            const c = docker.getContainer(inst.containerId);
            await c.stop({ t: 10 }).catch(() => {});
            await c.remove({ force: true }).catch(() => {});
        }
        instances.delete(name);
        broadcast({ type: 'status', modelName: name, status: 'stopped', backend: 'image' });
        logLine(`${name} unloaded`);
        return true;
    }

    // Containers that outlived a webapp restart.
    async function adopt() {
        let list = [];
        try { list = await docker.listContainers({ all: true, filters: { label: [`modelserver.role=${ROLE_LABEL}`] } }); } catch (_) { return; }
        for (const c of list) {
            const containerName = (c.Names[0] || '').replace(/^\//, '');
            if (!containerName.startsWith(CONTAINER_PREFIX)) continue;
            if (c.State !== 'running') { await docker.getContainer(c.Id).remove({ force: true }).catch(() => {}); continue; }
            try {
                const inspect = await docker.getContainer(c.Id).inspect();
                const env = inspect.Config.Env || [];
                const get = (k) => { const hit = env.find(e => e.startsWith(`${k}=`)); return hit ? hit.slice(k.length + 1) : null; };
                const model = get('MODELSERVER_IMAGE_MODEL');
                if (!model || instances.has(model)) continue;
                const devices = (get('MODELSERVER_GPU_DEVICES') || '').split(',').filter(Boolean).map(Number).filter(Number.isInteger);
                const inst = {
                    name: model, model, file: get('MODELSERVER_IMAGE_FILE'), family: get('IMAGE_FAMILY'), containerName, containerId: c.Id,
                    host: instanceNetAlias(containerName), status: 'loading', stage: 'starting', error: null,
                    startedAt: Date.parse(inspect.State.StartedAt) || Date.now(), health: null, generated: 0,
                    config: { gpuDevices: devices.length ? devices : null, defaultMode: get('IMAGE_DEFAULT_MODE'), notes: [] },
                };
                instances.set(model, inst);
                followLogs(inst);
                watch(inst);
                console.log(`[Image] adopted ${containerName}`);
            } catch (e) { console.warn(`[Image] could not adopt ${containerName}: ${e.message}`); }
        }
    }

    // ---- Generation ---------------------------------------------------------
    // The Library card's status for a folder, or null when nothing is going on.
    function libraryStatus(model) {
        const inst = instances.get(model);
        if (!inst) return null;
        const dl = downloads.get(inst.family);
        const label = inst.status === 'running' ? 'Loaded in Image engine'
            : inst.status === 'downloading' ? `Downloading components${dl && dl.totalBytes ? ` ${Math.round(100 * dl.doneBytes / dl.totalBytes)}%` : ''}...`
            : inst.status === 'failed' ? `Failed: ${String(inst.error || 'see Logs').slice(0, 120)}`
            : `Loading model... (${inst.stage || 'starting'})`;
        return { status: inst.status, label };
    }

    function readyInstances() { return [...instances.values()].filter(i => i.status === 'running'); }
    function pickInstance(name) {
        const ready = readyInstances();
        if (name) {
            const want = String(name).toLowerCase();
            const hit = ready.find(i => i.name.toLowerCase() === want) || ready.find(i => i.name.toLowerCase().includes(want) || want.includes(i.name.toLowerCase()));
            if (hit) return hit;
        }
        // The one that is not busy, else the first.
        return ready.find(i => !(i.health && i.health.busy)) || ready[0] || null;
    }
    function available() { return readyInstances().length > 0; }

    // opts: { prompt, model?, mode?, size?|width,height, steps?, cfg?, seed?, n?, negativePrompt?, images?: Buffer[]|base64[], signal? }
    // -> { images: [{ buffer, seed, width, height }], seconds, mode, steps, model }
    async function generate(opts = {}) {
        const inst = pickInstance(opts.model);
        const fail = (code, message) => { const e = new Error(message); e.statusCode = code; return e; };
        if (!inst) {
            const loading = [...instances.values()].find(i => ['downloading', 'loading', 'starting'].includes(i.status));
            throw fail(503, loading ? `The image model ${loading.name} is still loading (${loading.stage}).` : 'No image model is loaded. Load one from My Models.');
        }
        const prompt = String(opts.prompt || '').trim();
        if (!prompt && !opts.upscaleOnly) throw fail(400, 'prompt is required');
        const modes = (inst.health && inst.health.modes) || {};
        let mode = opts.mode ? String(opts.mode).toLowerCase() : null;
        if (mode && !modes[mode]) {
            // Plain words for the modes a model offers.
            const alias = { fast: ['turbo8', 'turbo4'], fastest: ['turbo4', 'turbo8'], turbo: ['turbo8', 'turbo4'], draft: ['turbo4', 'turbo8'], quality: ['quality'], best: ['quality'], high: ['quality'], hd: ['quality'], standard: ['turbo8'] }[mode] || [];
            mode = alias.find(a => modes[a]) || null;
        }
        const size = parseSize(opts.size, opts.width, opts.height);
        const images = (opts.images || []).map(b => (Buffer.isBuffer(b) ? b.toString('base64') : String(b)));
        // Names this request, so stopping it leaves everybody else's alone.
        const requestId = crypto.randomBytes(8).toString('hex');
        const body = {
            request_id: requestId, prompt, mode: mode || undefined, steps: opts.steps || undefined, cfg: opts.cfg ?? undefined, seed: opts.seed ?? undefined,
            upscale: opts.upscale === false ? false : undefined,
            upscale_only: opts.upscaleOnly ? true : undefined, upscale_long: opts.upscaleLong || undefined, match_source: opts.matchSource ? true : undefined,
            n: opts.n || 1, negative_prompt: opts.negativePrompt || undefined, images: images.length ? images : undefined,
            ...(size ? { width: size[0], height: size[1] } : {}),
        };
        const onAbort = () => { axios.post(`${baseUrl(inst)}/cancel`, { id: requestId }, { timeout: 5000 }).catch(() => {}); };
        if (opts.signal) {
            if (opts.signal.aborted) throw fail(499, 'Cancelled.');
            opts.signal.addEventListener('abort', onAbort, { once: true });
        }
        try {
            const { data, status } = await axios.post(`${baseUrl(inst)}/generate`, body, {
                timeout: GENERATE_TIMEOUT_MS, maxContentLength: Infinity, maxBodyLength: Infinity, validateStatus: () => true,
            });
            if (!data || !Array.isArray(data.images)) throw fail(data && data.cancelled ? 499 : ([400, 503].includes(status) ? status : 502), (data && data.error) || 'The image engine returned no image.');
            inst.generated = (inst.generated || 0) + data.images.length;
            inst.lastImageAt = Date.now();
            return {
                model: inst.name, mode: data.mode, modeLabel: (modes[data.mode] || {}).label || data.mode, steps: data.steps, cfg: data.cfg,
                seconds: data.seconds, edit: !!data.edit, upscaledFrom: data.upscaledFrom || null, upscaleOnly: !!data.upscaleOnly,
                images: data.images.map(i => ({ buffer: Buffer.from(i.b64, 'base64'), seed: i.seed, width: i.width, height: i.height })),
            };
        } finally {
            if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
        }
    }
    async function progress(name) {
        const inst = pickInstance(name);
        if (!inst) return null;
        try { return (await axios.get(`${baseUrl(inst)}/progress`, { timeout: 3000 })).data; } catch (_) { return null; }
    }

    // ---- Engines card entry -------------------------------------------------
    async function engineEntry() {
        const img = await imageStatus();
        const state = build && build.status === 'building' ? 'building' : null;
        return {
            id: 'image', label: 'Image engine', kind: 'image',
            summary: 'Image generation and editing with diffusion models (Qwen-Image). Runs beside the text engines and gives the chat a generate_image tool.',
            formats: ['image'], installed: img.installed, image: IMAGE_REF, version: img.version, latest: null,
            updateAvailable: false, needsRebuild: img.installed && !img.current, building: state === 'building',
            buildError: build && build.status === 'failed' ? build.error : null,
            buildLog: build && build.status !== 'done' ? build.lines.slice(-6) : [],
            running: [...instances.keys()], enabled: true, source: 'build',
            images: img.installed ? [{ ref: IMAGE_REF, tag: 'latest', id: img.id, size: img.size, created: Date.parse(img.created) || 0, current: true, kind: 'current', inUse: instances.size > 0, version: img.version }] : [],
            diskBytes: img.size || 0,
            families: Object.entries(FAMILIES).map(([id, f]) => ({ id, label: f.label })),
        };
    }

    // ---- Routes -------------------------------------------------------------
    function registerRoutes(app, { requireAuth, checkPermission, callerIsAdmin }) {
        const needs = (perm) => (req, res, next) => (
            checkPermission(req.apiKeyData, perm) ? next() : res.status(403).json({ error: `${perm} permission required` })
        );
        const send = (res, e) => res.status(e.statusCode || 500).json({ error: e.message });

        app.get('/api/image/status', requireAuth, async (req, res) => {
            try {
                res.json({
                    engine: await engineEntry(),
                    instances: [...instances.values()].map(publicInstance),
                    sizes: SIZE_PRESETS,
                    available: available(),
                });
            } catch (e) { send(res, e); }
        });

        // What loading one Library folder as an image model would take.
        app.get('/api/image/models/:modelName', requireAuth, needs('models'), async (req, res) => {
            try {
                const info = await describeFolder(String(req.params.modelName || ''));
                if (!info) return res.status(404).json({ error: 'Not an image model' });
                const out = { ...info, gpus: await gpus(), engine: await imageStatus() };
                if (info.supported) {
                    const fam = FAMILIES[info.family];
                    const missing = await missingComponents(info.family);
                    out.modes = Object.entries(fam.modes).map(([id, m]) => ({ id, label: m.label, steps: m.steps }));
                    out.defaultMode = fam.defaultMode;
                    out.supportsEdit = !!fam.edit;
                    out.missingBytes = missing.reduce((a, m) => a + Math.max(0, m.bytes - (m.have || 0)), 0);
                    out.baseRepo = fam.base.repo;
                    out.placement = await planPlacement(info.family, info.files[0].bytes, null);
                }
                res.json(out);
            } catch (e) { send(res, e); }
        });

        // The load dialog's engine picker, for a folder that holds an image
        // model: only the image engine can run it, and the text engines say why.
        app.get('/api/models/:modelName/engines', requireAuth, async (req, res, next) => {
            try {
                const info = await describeFolder(String(req.params.modelName || ''));
                if (!info) return next();
                const img = await imageStatus();
                const fam = info.supported ? FAMILIES[info.family] : null;
                const missing = fam ? await missingComponents(info.family) : [];
                const placement = fam ? await planPlacement(info.family, info.files[0].bytes, null) : null;
                const running = instances.get(info.model);
                let reason = null;
                if (!info.supported) reason = `The image engine has no loader for '${info.architecture}' models yet.`;
                else if (!img.installed) reason = 'The image engine is not installed yet (Inference engines section).';
                else if (running && ['downloading', 'loading', 'running'].includes(running.status)) reason = 'This model is already loaded or loading.';
                else if (placement && !placement.ok) reason = placement.error;
                const why = `This is an image-generation model (${info.familyLabel}), not a language model.`;
                const text = (id, label) => ({ id, label, viable: false, installed: true, off: false, reason: why, summary: '', warnings: [], score: 0 });
                res.json({
                    model: info.model, kind: 'image', recommended: reason ? null : 'image',
                    engines: [
                        {
                            id: 'image', label: 'Image engine', viable: !reason, installed: img.installed, off: false, reason, score: 100,
                            summary: `Runs ${info.familyLabel} for image generation${fam && fam.edit ? ' and editing' : ''}. The chat gets a generate_image tool while it is loaded.`,
                            warnings: placement && placement.ok ? placement.notes : [],
                            image: fam ? {
                                family: info.family, familyLabel: info.familyLabel, files: info.files,
                                modes: Object.entries(fam.modes).map(([id, m]) => ({ id, label: m.label })), defaultMode: fam.defaultMode,
                                missingBytes: missing.reduce((a, m) => a + Math.max(0, m.bytes - (m.have || 0)), 0), baseRepo: fam.base.repo,
                                placement: placement && placement.ok ? { devices: placement.devices, main: placement.main } : null,
                            } : null,
                        },
                        text('llamacpp', 'llama.cpp'), text('sglang', 'SGLang'), text('strata', 'Strata'), text('vllm', 'vLLM'),
                    ],
                    gpus: (await gpus()).map(g => ({ index: g.index, name: g.name, memoryTotalMiB: Math.round(g.totalGiB * 1024), memoryFreeMiB: Math.round(g.freeGiB * 1024), pcieWidth: g.pcieWidth })),
                });
            } catch (e) { send(res, e); }
        });

        app.post('/api/image/load', requireAuth, needs('models'), async (req, res) => {
            try { res.json({ message: 'Loading', ...(await load(req.body || {})) }); } catch (e) { send(res, e); }
        });

        app.delete('/api/image/instances/:name', requireAuth, needs('instances'), async (req, res) => {
            try {
                if (!(await stop(String(req.params.name)))) return res.status(404).json({ error: 'Instance not found' });
                res.json({ message: `Stopped ${req.params.name}` });
            } catch (e) { send(res, e); }
        });

        app.post('/api/image/install', requireAuth, async (req, res) => {
            if (!callerIsAdmin(req)) return res.status(403).json({ error: 'Admin only' });
            buildImage();
            res.status(202).json({ message: 'Building the image engine. Progress appears in Logs.' });
        });

        app.delete('/api/image/engine', requireAuth, async (req, res) => {
            if (!callerIsAdmin(req)) return res.status(403).json({ error: 'Admin only' });
            if (instances.size) return res.status(409).json({ error: 'Unload the running image model first.' });
            try {
                await docker.getImage(IMAGE_REF).remove({ force: true });
                for (const im of await docker.listImages({ filters: { reference: [BASE_REPO] } }).catch(() => [])) {
                    for (const tag of im.RepoTags || []) if (tag.startsWith(`${BASE_REPO}:`)) await docker.getImage(tag).remove({ force: true }).catch(() => {});
                }
                logLine('image engine removed');
                res.json({ message: 'Image engine removed.' });
            } catch (e) { res.status(e.statusCode === 404 ? 404 : 500).json({ error: e.json?.message || e.message }); }
        });

        app.get('/api/image/progress', requireAuth, async (req, res) => {
            res.json((await progress(req.query.model)) || { running: false });
        });

        // Generate from the console or a script: images come back as base64.
        app.post('/api/image/generate', requireAuth, needs('query'), async (req, res) => {
            const ac = new AbortController();
            res.on('close', () => { if (!res.writableEnded) ac.abort(); });
            try {
                const b = req.body || {};
                const out = await generate({ ...b, negativePrompt: b.negativePrompt || b.negative_prompt, signal: ac.signal });
                res.json({ ...out, images: out.images.map(i => ({ b64: i.buffer.toString('base64'), seed: i.seed, width: i.width, height: i.height })) });
            } catch (e) { if (!res.headersSent) send(res, e); }
        });

        // OpenAI-compatible image generation.
        app.post('/v1/images/generations', requireAuth, needs('query'), async (req, res) => {
            const ac = new AbortController();
            res.on('close', () => { if (!res.writableEnded) ac.abort(); });
            try {
                const b = req.body || {};
                const out = await generate({
                    prompt: b.prompt, model: b.model, size: b.size, n: b.n, seed: b.seed,
                    mode: b.quality === 'hd' || b.quality === 'high' ? 'quality' : (b.mode || undefined),
                    negativePrompt: b.negative_prompt, signal: ac.signal,
                });
                res.json({ created: Math.floor(Date.now() / 1000), model: out.model, data: out.images.map(i => ({ b64_json: i.buffer.toString('base64'), seed: i.seed })) });
            } catch (e) {
                if (!res.headersSent) res.status(e.statusCode || 500).json({ error: { message: e.message, type: e.statusCode === 400 ? 'invalid_request_error' : 'server_error' } });
            }
        });
    }

    return {
        FAMILIES, SIZE_PRESETS, IMAGE_REF, describeFolder, isImageModel, imageStatus, buildImage, refreshIfStale, ensureComponents, missingComponents,
        load, stop, adopt, libraryStatus, generate, progress, available, readyInstances, instances, publicInstance, engineEntry, registerRoutes, planPlacement,
    };
}

module.exports = { create, parseSize, sourceHash, FAMILIES, SIZE_PRESETS };
