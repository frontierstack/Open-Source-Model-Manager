'use strict';
// Which inference engine should run this model on this machine?
//
// Pure: it takes facts about the model, the hardware and past measurements and
// returns a ranked list with the reasons, so the same answer drives the load
// route, the UI and the tests. Nothing here touches Docker or the network.
//
// The scores are an ORDER, not a benchmark. A real measurement of the model on
// an engine (see `measured`) outranks every static rule.

const ENGINE_IDS = ['llamacpp', 'sglang', 'vllm', 'strata'];

const ENGINES = {
    llamacpp: {
        id: 'llamacpp', label: 'llama.cpp', formats: ['gguf'],
        summary: 'GGUF on any GPU, CPU offload, speculative decoding. Best for one or two users on consumer cards.',
    },
    sglang: {
        id: 'sglang', label: 'SGLang', formats: ['safetensors'], minCompute: 7.5,
        summary: 'Hugging Face weights with shared-prefix caching and native tool parsers. Best for concurrent requests.',
    },
    vllm: {
        id: 'vllm', label: 'vLLM', formats: ['safetensors'], minCompute: 7.5,
        summary: 'Widest Hugging Face architecture coverage and the most complete compressed-tensors support.',
    },
    strata: {
        id: 'strata', label: 'Strata', formats: ['gguf'], minCompute: 7.5, minDriver: 580,
        summary: 'Very large MoE models on consumer hardware: frequently used experts on the GPU, the rest in RAM.',
    },
};

// Families the installed Strata has an engine for (strata_control/*_family.py
// in its image; Mistral 5 Nano and the four after it arrived with 0.2.35-0.2.45).
//   re       matches a repo or folder name of the family
//   search   Hub queries that find its repos (Discover with no query typed)
//   aliases  words people type for it ("mistral" finds NemoChonk-Nano)
//   gguf     its GGUF repos are listed for Strata in Discover. Without it only
//            repos that say "strata" are: this app starts those families from a
//            .strata build, and Strata itself refuses most of their GGUFs.
//   ggufRe / ggufSearch   the GGUF repos of such a family that Strata does run
//            (Mistral 5 Nano: the GSQ-RCO builds) and the query that finds them
//   launch   what a .strata build of the family in the models folder needs at
//            a start. Strata reads most families from the pack's header; this
//            one it refuses ("model type is not supported") unless the family
//            and a build are named (checked with `strata launch --plan`,
//            0.2.45). kv / maxParallel: what its engine takes.
const STRATA_FAMILIES = [
    { id: 'qwen3.8-flash-next', label: 'Qwen3.8-Flash-Next', re: /qwen[-_ ]?3\.?8[-_ ]?(flash[-_ ]?next|next[-_ ]?flash)/i, strataFamily: 'qwen', search: ['Qwen3.8-Flash-Next'], aliases: ['qwen', 'flash-next'], gguf: true },
    { id: 'qwen4-35b-a3b', label: 'Qwen4-35B-A3B', re: /qwen[-_ ]?4[-_ ]?35b[-_ ]?a3b/i, strataFamily: 'qwen4-35b-a3b', search: ['Qwen4-35B-A3B'], aliases: ['qwen', 'qwen4'], gguf: true },
    { id: 'qwen3.6-35b-a3b', label: 'Qwen3.6-35B-A3B', re: /qwen[-_ ]?3\.?6[-_ ]?35b[-_ ]?a3b/i, strataFamily: 'unsloth', search: ['Qwen3.6-35B-A3B'], aliases: ['qwen'], gguf: true },
    { id: 'deepseek-v4.1-flash', label: 'DeepSeek-V4.1-Flash', re: /deepseek[-_ ]?v?4\.?1[-_ ]?flash/i, strataFamily: 'deepseek41', search: ['DeepSeek-V4.1-Flash'], aliases: ['deepseek'], gguf: true },
    // NemoChonk-Flash (422B) is another model and has no Strata engine.
    { id: 'nemochonk-nano', label: 'Mistral 5 Nano (NemoChonk-Nano-95B-A7B)', re: /nemo[-_ ]?chonk[-_ ]?(nano|95b)|mistral[-_ ]?5[-_ ]?(nemo[-_ ]?chonk[-_ ]?)?nano/i, strataFamily: 'nemochonk', search: ['NemoChonk-Nano', 'Mistral-5-Nano'], aliases: ['mistral', 'mistral5', 'nemochonk', 'chonk'],
        ggufRe: /gsq[-_ ]?rco/i, ggufSearch: ['NemoChonk-Nano GSQ-RCO'],
        // builds: Strata's names for its .strata packs; a GSQ-RCO GGUF is "GSQ-RCO-<quant>".
        launch: { family: 'nemochonk', builds: ['Ultra', 'Compact'], defaultBuild: 'Compact', ggufBuilds: ['IQ3_S', 'IQ3_XXS', 'IQ2_S', 'IQ2_XS', 'IQ2_XXS'], ggufPrefix: 'GSQ-RCO-',
            kv: ['bf16', 'q8_0', 'q4_0'], defaultKv: 'bf16', maxParallel: 1, maxGpus: 2, defaultContext: 131072, drafting: 'mtp' } },
    { id: 'muse-glimmer-1.5', label: 'Muse-Glimmer 1.5 30B', re: /muse[-_ ]?glimmer/i, strataFamily: 'glimmer', search: ['Muse-Glimmer'], aliases: ['glimmer', 'muse', 'meta'] },
    { id: 'hy4-flash', label: 'Hy4.1-Flash', re: /hy[-_ ]?4(\.\d)?[-_ ]?flash/i, strataFamily: 'hy4-flash', search: ['Hy4'], aliases: ['hy4', 'hunyuan', 'tencent'] },
    { id: 'inkling-2-mini', label: 'Inkling-2-Mini', re: /inkling[-_ ]?2[-_ ]?mini/i, strataFamily: 'inkling-2-mini', search: ['Inkling-2-Mini'], aliases: ['inkling'] },
    { id: 'ling-3.2-air', label: 'Ling-3.2-Air', re: /(^|[^a-z])ling[-_ ]?3\.?2[-_ ]?air/i, strataFamily: 'ling-3.2-air', search: ['Ling-3.2-Air'], aliases: ['ling', 'inclusionai'] },
];
const STRATA_FAMILY_LABELS = STRATA_FAMILIES.map(f => f.label);

// GiB of weights each published Flash-Next size needs across RAM + VRAM, and the
// expert share that has to reside somewhere (Strata docs/MODELS.md, v0.2.13).
const FLASH_NEXT_SIZES = {
    q2_0: { label: 'Q2_0', totalGiB: 37.6, expertsGiB: 34, downloadGiB: 68.5 },
    iq2_xs: { label: 'IQ2_XS', totalGiB: 39.2, expertsGiB: 35.5, downloadGiB: 76 },
    iq3_xxs: { label: 'IQ3_XXS', totalGiB: 47, expertsGiB: 43, downloadGiB: 84 },
    iq3_s: { label: 'IQ3_S', totalGiB: 54.8, expertsGiB: 50, downloadGiB: 92 },
    // Unsloth Dynamic v3.1 (unsloth/Qwen3.8-Flash-Next-GGUF); its own Strata preset.
    ud_q2_0: { label: 'UD-Q2_0', totalGiB: 41.7, expertsGiB: 37.4, downloadGiB: 70.5, family: 'unsloth', preset: 'docker-ud-q2_0', name: 'Qwen3.8-Flash-Next-UD-Q2_0' },
    // Refusal-removed GSQ-RCO Q2_0 (SC117/Qwen3.8-Flash-Next-GSQ-RCO-abliterated-GGUF):
    // shard 2 (n-gram table) is byte-identical to the official one. Own preset
    // and folder; `model` is the Strata custom-build id made once with
    // `strata launch --model-path … --custom-label "Flash-Next Abliterated"` (own pack).
    abliterated_q2_0: { label: 'Abliterated Q2_0', model: 'qwen-custom-flash-next-abliterated', totalGiB: 38, expertsGiB: 34.4, downloadGiB: 38, family: 'qwen', preset: 'docker-abliterated-q2_0', name: 'Qwen3.8-Flash-Next-Abliterated', localDir: 'Qwen3.8-Flash-Next-Abliterated-Q2_0' },
    coder: { label: 'Coder IQ1_M', totalGiB: 27, expertsGiB: 23, downloadGiB: 60, family: 'coder' },
    // Qwen4-35B-A3B in Strata's own .strata format (strata-engine/Qwen4-35B-A3B-Strata):
    // the Compact build (11.5 GB, for a 12-16 GB card) + the PLE n-gram table
    // (Q8_0, 21.8 GB, read from RAM) + MTP / Loop / Vision files, downloaded to
    // models/Qwen4-35B-A3B-Strata. Its engine (strata-q4-lite) runs on ONE card.
    qwen4_compact: { label: 'Qwen4-35B-A3B Compact', model: 'Compact', family: 'qwen4-35b-a3b', totalGiB: 11.5, expertsGiB: 8, downloadGiB: 35, preset: 'docker-qwen4-compact', name: 'Qwen4-35B-A3B', localDir: 'Qwen4-35B-A3B-Strata', singleCard: true, defaultKv: 'int8' },
};

// GPU memory Strata needs beyond the experts: the non-expert weights, about
// 4 GiB for the KV cache and draft layer, and 1.5 GiB of prompt buffers on every
// card (docs/MULTI_GPU.md).
function strataVramNeedGiB(size, gpuCount) {
    return size.expertsGiB + (size.totalGiB - size.expertsGiB) + 4 + 1.5 * Math.max(1, gpuCount);
}

function modelFamily(name) {
    const text = String(name || '');
    return STRATA_FAMILIES.find(f => f.re.test(text)) || null;
}

function detectQuant(text) {
    const s = String(text || '');
    const m = s.match(/\b(NVFP4|MXFP4|FP4|FP8|AWQ|GPTQ|BF16|F16)\b/i);
    if (m) return m[1].toUpperCase();
    const g = s.match(/\b(U?D?-?I?Q\d(?:_[A-Z0-9]+)*)\b/i);
    return g ? g[1].toUpperCase() : null;
}

// Facts about a model from its name and the files it has.
function describeModel({ name, files = [], weightBytes = 0, format = null, hfRepoId = null } = {}) {
    const list = (files || []).map(f => String(f).toLowerCase());
    const hasGguf = format === 'gguf' || list.some(f => f.endsWith('.gguf')) || /gguf/i.test(name || '');
    const hasSafetensors = format === 'safetensors' || list.some(f => f.endsWith('.safetensors'))
        || (!!hfRepoId && !/gguf/i.test(hfRepoId));
    const family = modelFamily(`${name || ''} ${hfRepoId || ''}`);
    return {
        name: name || hfRepoId || '',
        hfRepoId,
        weightGiB: weightBytes > 0 ? weightBytes / (1024 ** 3) : null,
        formats: { gguf: hasGguf, safetensors: hasSafetensors },
        family: family ? family.id : null,
        strataFamily: family ? family.strataFamily : null,
        quant: detectQuant(`${name || ''} ${hfRepoId || ''}`),
        mixedPrecision: /nvfp4-fast|mixed[-_ ]?precision/i.test(`${name || ''} ${hfRepoId || ''}`),
    };
}

function vramTotals(hardware) {
    const gpus = (hardware && hardware.gpus) || [];
    const totalGiB = gpus.reduce((s, g) => s + (g.memoryTotalMiB || 0), 0) / 1024;
    const freeGiB = gpus.reduce((s, g) => s + (g.memoryFreeMiB || 0), 0) / 1024;
    return { count: gpus.length, totalGiB, freeGiB };
}

function pushIf(arr, cond, text) { if (cond) arr.push(text); }

function rankLlamacpp(model, hw, vram) {
    const out = { score: 0, viable: !!model.formats.gguf, reasons: [], warnings: [] };
    if (!out.viable) { out.reasons.push('llama.cpp needs a GGUF file and this model has none.'); return out; }
    out.score = 72;
    out.reasons.push('Runs GGUF directly and supports speculative decoding and CPU offload.');
    if (model.weightGiB && vram.totalGiB && model.weightGiB <= vram.totalGiB * 0.92) {
        out.score += 8;
        out.reasons.push(`The ${model.weightGiB.toFixed(1)} GB of weights fit entirely on the GPUs.`);
    } else if (model.weightGiB && vram.totalGiB) {
        out.score -= hw.cpu && hw.cpu.avx2 ? 22 : 48;
        out.warnings.push(`The weights (${model.weightGiB.toFixed(1)} GB) are larger than the GPUs (${vram.totalGiB.toFixed(0)} GB), so part of the model would run on the CPU${hw.cpu && !hw.cpu.avx2 ? ', which has no AVX2 here and would be very slow' : ''}.`);
    }
    if (hw.gpus && hw.gpus.length && hw.gpus.every(g => (g.computeCap || 9) < 7.5)) {
        out.score += 20;
        out.reasons.push('These GPUs are too old for the other engines.');
    }
    return out;
}

function rankHfEngine(engine, model, hw, vram) {
    const out = { score: 0, viable: !!model.formats.safetensors, reasons: [], warnings: [] };
    const label = ENGINES[engine].label;
    if (!out.viable) { out.reasons.push(`${label} needs Hugging Face weights and this model is only a GGUF.`); return out; }
    if (hw.gpus && hw.gpus.length && hw.gpus.some(g => (g.computeCap || 9) < 7.5)) {
        out.viable = false;
        out.reasons.push(`${label} needs an RTX 20 series GPU or newer.`);
        return out;
    }
    out.score = engine === 'sglang' ? 78 : 66;
    if (engine === 'sglang') out.reasons.push('Best throughput for Hugging Face weights, with prefix caching and a native tool parser.');
    else out.reasons.push('Widest Hugging Face architecture support.');
    if (engine === 'vllm' && model.mixedPrecision) {
        out.score += 16;
        out.reasons.push('This is a mixed-precision checkpoint, which vLLM loads natively.');
    }
    if (engine === 'sglang' && model.quant === 'NVFP4') out.warnings.push('NVFP4 needs an RTX 50 series GPU and the patched SGLang image; verify with a code-writing prompt.');
    if (model.weightGiB && vram.totalGiB && model.weightGiB > vram.totalGiB * 0.92) {
        out.viable = false;
        out.reasons.push(`The weights (${model.weightGiB.toFixed(1)} GB) do not fit in ${vram.totalGiB.toFixed(0)} GB of GPU memory and ${label} cannot offload to the CPU.`);
    }
    return out;
}

function rankStrata(model, hw, vram, opts = {}) {
    const out = { score: 0, viable: !!model.family, reasons: [], warnings: [], requires: [] };
    if (!model.family) { out.reasons.push('Strata only loads the model families it has packs for.'); return out; }
    if (hw.driverMajor && hw.driverMajor < ENGINES.strata.minDriver) {
        out.viable = false;
        out.reasons.push(`Strata needs NVIDIA driver ${ENGINES.strata.minDriver} or newer (this host has ${hw.driverMajor}).`);
        return out;
    }
    // A size key, or the facts of a build found in the models folder.
    const size = (opts.size && typeof opts.size === 'object') ? opts.size : (FLASH_NEXT_SIZES[opts.size || 'q2_0'] || FLASH_NEXT_SIZES.q2_0);
    const ramGiB = hw.ramGiB || 0;
    const vramNeedGiB = strataVramNeedGiB(size, vram.count);
    const allExpertsOnGpu = vram.totalGiB >= vramNeedGiB;
    const expertsInRam = ramGiB >= size.expertsGiB + 10;
    out.score = 92;
    out.reasons.push('Purpose-built for this model family: it does not need the whole model in GPU memory.');
    if (hw.cpu && !hw.cpu.avx2) {
        out.requires.push('sse42-build');
        out.score -= 14;
        out.warnings.push('This CPU has no AVX2, so Strata must use the SSE4.2 engine built from source (experimental upstream). Any expert not held on a GPU runs very slowly on this CPU.');
        if (!allExpertsOnGpu) {
            out.viable = false;
            out.reasons.push(`Without AVX2 the experts must fit on the GPUs (${size.label}: about ${vramNeedGiB.toFixed(0)} GB; this host has ${vram.totalGiB.toFixed(0)} GB).`);
            return out;
        }
    } else if (!allExpertsOnGpu && !expertsInRam) {
        out.score -= 18;
        out.warnings.push(`${size.label} needs about ${(size.expertsGiB + 10).toFixed(0)} GB of RAM to hold its experts; this host has ${ramGiB.toFixed(0)} GB, so it reads them from the SSD and is much slower.`);
    }
    if (!expertsInRam) out.warnings.push(`Only ${ramGiB.toFixed(0)} GB of RAM: it runs in low-RAM mode, with experts mapped from the model files.`);
    // Disk: a model already in the Library needs no download, and a pack Strata already prepared needs no room either.
    const diskNeedGiB = opts.onDisk ? (opts.packReady ? 0 : size.expertsGiB + 5) : size.downloadGiB + 40;
    if (diskNeedGiB > 0 && hw.diskFreeGiB != null && hw.diskFreeGiB < diskNeedGiB) {
        out.warnings.push(opts.onDisk
            ? `Strata prepares its pack on first load and needs about ${diskNeedGiB.toFixed(0)} GB free for it; ${hw.diskFreeGiB.toFixed(0)} GB is free now.`
            : `Needs about ${diskNeedGiB.toFixed(0)} GB free for the download and prepared pack; ${hw.diskFreeGiB.toFixed(0)} GB is free now.`);
    }
    // Strata streams whatever does not fit, so a size larger than every card
    // together still loads on idle GPUs. "Occupied" means other models hold the
    // memory: free short of what this size would use, capped at 90% of the total.
    if (vram.totalGiB && vram.freeGiB < Math.min(vramNeedGiB, vram.totalGiB * 0.9)) {
        out.requires.push('free-gpus');
        out.warnings.push('The GPUs are occupied by other loaded models, which must be unloaded first.');
    }
    return out;
}

// measured: { engine: { tokensPerSecond, samples } } for THIS model.
function applyMeasured(ranked, measured) {
    if (!measured) return ranked;
    const withSpeed = ranked.filter(r => r.viable && measured[r.engine] && measured[r.engine].tokensPerSecond > 0);
    if (withSpeed.length === 0) return ranked;
    for (const r of withSpeed) {
        r.tokensPerSecond = measured[r.engine].tokensPerSecond;
        r.reasons.unshift(`Measured on this host: ${r.tokensPerSecond.toFixed(1)} tok/s.`);
    }
    if (withSpeed.length < 2) return ranked;
    const best = withSpeed.reduce((a, b) => (b.tokensPerSecond > a.tokensPerSecond ? b : a));
    const runnerUp = Math.max(...withSpeed.filter(r => r !== best).map(r => r.tokensPerSecond));
    // A small difference is noise; do not let it override the static order.
    if (best.tokensPerSecond >= runnerUp * 1.15) best.score += 40;
    return ranked;
}

// off: engines turned off in the console. They are never picked automatically.
function rankEngines({ model, hardware = {}, measured = null, installed = null, size = null, off = null, onDisk = false, packReady = false } = {}) {
    const vram = vramTotals(hardware);
    const offSet = new Set(off || []);
    const results = ENGINE_IDS.map((engine) => {
        let r;
        if (engine === 'llamacpp') r = rankLlamacpp(model, hardware, vram);
        else if (engine === 'strata') r = rankStrata(model, hardware, vram, { size, onDisk, packReady });
        else r = rankHfEngine(engine, model, hardware, vram);
        if (offSet.has(engine) && r.viable) {
            r.viable = false;
            r.off = true;
            r.reasons.push(`${ENGINES[engine].label} is turned off on this server.`);
        }
        const isInstalled = !installed || installed[engine] !== false;
        if (r.viable && !isInstalled) {
            r.score -= 6;
            r.warnings.push(`${ENGINES[engine].label} is not installed on this server yet.`);
        }
        return { engine, label: ENGINES[engine].label, installed: isInstalled, requires: [], ...r };
    });
    applyMeasured(results, measured);
    results.sort((a, b) => (b.viable - a.viable) || (b.score - a.score));
    const best = results.find(r => r.viable) || null;
    return { recommended: best ? best.engine : null, label: best ? best.label : null, ranked: results };
}

// Keep to engines the caller can actually start for this load path.
function pickEngine(plan, allowed) {
    const row = plan.ranked.find(r => r.viable && r.installed && (!allowed || allowed.includes(r.engine)));
    return row ? row.engine : null;
}

// ---- Which engines can run a Hugging Face download (Discover) -------------
// Formats are the ones the search route detects (tags + name). GGUF goes to
// llama.cpp (SGLang's GGUF path is experimental and never routed to);
// Hugging Face weight formats to SGLang and vLLM; Strata loads only the model
// families it publishes packs or recipes for, in GGUF or its own .strata form.
const HF_WEIGHT_FORMATS = ['safetensors', 'awq', 'gptq', 'fp8', 'nvfp4', 'bnb', 'compressed-tensors'];
const ENGINE_FORMATS = {
    llamacpp: ['gguf'],
    sglang: HF_WEIGHT_FORMATS,
    vllm: HF_WEIGHT_FORMATS,
    strata: ['gguf', 'strata', 'unknown'],
};
function engineSupports(engine, { format, name = '', tags = [] } = {}) {
    const fmt = String(format || 'unknown').toLowerCase();
    if (engine === 'strata') {
        const text = `${name} ${(tags || []).join(' ')}`;
        const family = modelFamily(text);
        if (!family) return false;
        const saysStrata = /strata/i.test(text);
        if (family.gguf) return ENGINE_FORMATS.strata.includes(fmt) || saysStrata;
        return saysStrata || (fmt === 'gguf' && !!family.ggufRe && family.ggufRe.test(name));
    }
    return (ENGINE_FORMATS[engine] || []).includes(fmt);
}

// Hub queries for the Strata filter of Discover. Strata runs a handful of
// families, and the Hub counts no downloads for .strata files, so a build never
// reaches the top of an ordinary search: each family is looked up by name.
// No query: every family. A query: the families it names ("mistral", "qwen").
// Each entry: { search, gguf, plainOnly, rest } (gguf: also search the family's
// GGUF repos; plainOnly: only those; rest: the other words of the query, which
// a result has to contain).
function strataSearches(query) {
    const q = String(query || '').toLowerCase().trim();
    const words = q.split(/[^a-z0-9.]+/).filter(w => w.length >= 3);
    const aliasHit = (f, w) => (f.aliases || []).some(a => w === a || (w.length >= 4 && a.startsWith(w)));
    const out = [];
    for (const f of STRATA_FAMILIES) {
        if (q && !f.re.test(q) && !words.some(w => aliasHit(f, w))) continue;
        const own = `${f.label} ${f.search.join(' ')}`.toLowerCase();
        const rest = words.filter(w => !aliasHit(f, w) && !own.includes(w));
        for (const s of f.search) out.push({ search: s, gguf: !!f.gguf, family: f.id, rest });
        for (const s of f.ggufSearch || []) out.push({ search: s, gguf: true, plainOnly: true, family: f.id, rest });
    }
    return out;
}
function enginesFor(model) { return ENGINE_IDS.filter(id => engineSupports(id, model)); }

// The Strata size a local model folder holds (its pack's own folder name, or
// the default "Qwen3.8-Flash-Next-<label>"), or null.
function strataSizeForFolder(folder) {
    const f = String(folder || '');
    for (const [key, v] of Object.entries(FLASH_NEXT_SIZES)) {
        const dir = v.localDir || `Qwen3.8-Flash-Next-${String(v.label).replace(/\s+/g, '-')}`;
        if (dir === f) return key;
    }
    return null;
}

module.exports = {
    strataSizeForFolder,
    ENGINES, ENGINE_IDS, FLASH_NEXT_SIZES, describeModel, modelFamily, detectQuant, rankEngines, pickEngine,
    ENGINE_FORMATS, engineSupports, enginesFor, strataSearches, STRATA_FAMILY_LABELS,
};
