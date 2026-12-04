'use strict';
// ---------------------------------------------------------------------------
// N-gram table offloading for llama.cpp.
//
// Some models carry a large per-layer n-gram embedding table next to their
// weights — Qwen4's "engram", `per_layer_token_embd.weight`, 11.5-41 GB
// depending on its precision. It is a LOOKUP table: every token reads a few
// 128-wide rows from it, so it does not have to sit in VRAM. llama.cpp gives
// three places for it:
//
//   gpu   VRAM, like any other weight. Only sensible when the whole model, the
//         table and the context fit on the cards with room to spare.
//   ram   system RAM, resident (`-ot per_layer_token_embd=CPU`, lazy mode off).
//   disk  left on the SSD and read row by row on demand
//         (`-ot per_layer_token_embd=CPU`, `--lazy-mode on`, needs mmap). The
//         OS page cache keeps the hot rows, so it costs almost nothing while
//         RAM is free, and nothing is lost when RAM is short.
//
// planNgramOffload() picks one for 'auto'; ngramOffloadEnv() turns a placement
// into llama-server's own env bindings (LLAMA_ARG_*), which work on the
// current image without an entrypoint change.
// ---------------------------------------------------------------------------

const MODES = ['auto', 'gpu', 'ram', 'disk'];
const GIB = 1024 ** 3;

// Host RAM kept free for the OS, the webapp, Docker and the page cache that
// serves mmap'd weights.
const HOST_RESERVE_BYTES = 6 * GIB;
// VRAM a card keeps for the CUDA context and compute buffers beyond the
// estimated weights + KV.
const VRAM_RESERVE_PER_GPU = 1.2 * GIB;

function normalizeNgramOffload(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return 'auto';
    if (s === 'vram' || s === 'cuda') return 'gpu';
    if (s === 'cpu' || s === 'memory' || s === 'system') return 'ram';
    if (s === 'ssd' || s === 'lazy' || s === 'mmap') return 'disk';
    return MODES.includes(s) ? s : null;
}

/**
 * Decide where the n-gram table goes.
 * @param {object} o
 * @param {string} [o.mode='auto']         'auto'|'gpu'|'ram'|'disk'
 * @param {number} o.tableBytes            size of the table being loaded
 * @param {number} [o.weightBytes=0]       everything else that goes on the GPUs
 * @param {number} [o.kvBytes=0]           KV/state estimate for the chosen context
 * @param {number[]} [o.gpuFreeBytes=[]]   free VRAM per card the instance will use
 * @param {number} [o.hostAvailableBytes]  MemAvailable now (null = unknown)
 * @param {number} [o.hostCommittedBytes=0] RAM other loads will still take (prompt caches, this load's own cache-ram)
 * @param {boolean} [o.mmap=true]          disk needs mmap
 * @returns {{placement:'gpu'|'ram'|'disk'|null, mode, reason, fitsVram, fitsRam, vramSpare, ramSpare}}
 */
function planNgramOffload(o = {}) {
    const mode = normalizeNgramOffload(o.mode) || 'auto';
    const table = Math.max(0, Number(o.tableBytes) || 0);
    const out = { placement: null, mode, reason: '', fitsVram: false, fitsRam: false, vramSpare: null, ramSpare: null };
    if (!table) { out.reason = 'model has no n-gram table'; return out; }

    const gpus = (Array.isArray(o.gpuFreeBytes) ? o.gpuFreeBytes : []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const vramFree = gpus.reduce((a, b) => a + b, 0);
    const vramNeed = (Number(o.weightBytes) || 0) + (Number(o.kvBytes) || 0) + gpus.length * VRAM_RESERVE_PER_GPU;
    // The table is added to one card as a whole tensor, so it must also fit
    // on the roomiest card after that card's share of the rest.
    const perCardShare = gpus.length ? vramNeed / gpus.length : Infinity;
    const roomiest = gpus.length ? Math.max(...gpus) : 0;
    out.vramSpare = gpus.length ? vramFree - vramNeed - table : null;
    out.fitsVram = gpus.length > 0 && out.vramSpare > 0.1 * vramFree && roomiest - perCardShare > table;

    const avail = o.hostAvailableBytes == null ? null : Number(o.hostAvailableBytes);
    const committed = Math.max(0, Number(o.hostCommittedBytes) || 0);
    if (avail != null && Number.isFinite(avail)) {
        out.ramSpare = avail - committed - HOST_RESERVE_BYTES - table;
        out.fitsRam = out.ramSpare > 0;
    }
    const mmap = o.mmap !== false;

    const gb = (n) => `${(n / 1e9).toFixed(1)} GB`;
    if (mode === 'gpu') { out.placement = 'gpu'; out.reason = out.fitsVram ? 'GPU (chosen)' : `GPU (chosen) — the ${gb(table)} table probably does not fit next to the weights`; return out; }
    if (mode === 'ram') { out.placement = 'ram'; out.reason = out.fitsRam || avail == null ? 'system RAM (chosen)' : `system RAM (chosen) — only ${gb(Math.max(0, avail - committed))} of RAM is free for a ${gb(table)} table`; return out; }
    if (mode === 'disk') {
        if (!mmap) { out.placement = 'ram'; out.reason = 'disk needs memory-mapped weights; mmap is off, so the table is kept in RAM'; return out; }
        out.placement = 'disk'; out.reason = 'SSD, read on demand (chosen)'; return out;
    }

    // auto. VRAM is the scarce resource here (context and a second model want
    // it) and a lookup table gains little from it, so the GPU is used only
    // when everything fits with room left over; then RAM when it is free;
    // else the SSD.
    if (out.fitsVram) { out.placement = 'gpu'; out.reason = `the whole model, the ${gb(table)} table and the context fit in VRAM with ${gb(out.vramSpare)} to spare`; return out; }
    if (out.fitsRam) { out.placement = 'ram'; out.reason = `the ${gb(table)} table fits in free RAM (${gb(out.ramSpare)} left after it)`; return out; }
    if (!mmap) { out.placement = 'ram'; out.reason = `RAM is short for the ${gb(table)} table but mmap is off, so it cannot be read from disk — expect swapping`; return out; }
    out.placement = 'disk';
    out.reason = avail == null
        ? `free RAM is unknown — the ${gb(table)} table stays on the SSD and is read on demand`
        : `the ${gb(table)} table does not fit in free RAM (${gb(Math.max(0, avail - committed - HOST_RESERVE_BYTES))} usable) — it stays on the SSD and is read on demand`;
    return out;
}

/**
 * llama-server env bindings for a placement.
 * @param {'gpu'|'ram'|'disk'} placement
 * @param {object} [o]
 * @param {number} [o.gpuIndex]   container-visible card for 'gpu' (default: llama.cpp chooses)
 * @param {string} [o.pleFile]    replacement table file (--ple / --shard)
 */
function ngramOffloadEnv(placement, o = {}) {
    const env = [];
    if (placement === 'ram') env.push('LLAMA_ARG_OVERRIDE_TENSOR=per_layer_token_embd=CPU', 'LLAMA_ARG_LAZY_MODE=off');
    else if (placement === 'disk') env.push('LLAMA_ARG_OVERRIDE_TENSOR=per_layer_token_embd=CPU', 'LLAMA_ARG_LAZY_MODE=on');
    else if (placement === 'gpu') {
        if (Number.isInteger(o.gpuIndex) && o.gpuIndex >= 0) env.push(`LLAMA_ARG_OVERRIDE_TENSOR=per_layer_token_embd=CUDA${o.gpuIndex}`);
        env.push('LLAMA_ARG_LAZY_MODE=off');
    }
    if (placement) env.push(`MODELSERVER_NGRAM_OFFLOAD=${placement}`);
    if (o.pleFile) env.push(`LLAMA_ARG_SHARD=${o.pleFile}`, `MODELSERVER_NGRAM_TABLE=${o.pleFile}`);
    return env;
}

// Read a placement back from a running container's env (boot adoption).
function ngramOffloadFromEnv(envList) {
    const get = (k) => { const e = (envList || []).find((x) => String(x).startsWith(k + '=')); return e ? String(e).slice(k.length + 1) : null; };
    const placement = get('MODELSERVER_NGRAM_OFFLOAD');
    return { ngramOffload: placement || null, ngramTable: get('MODELSERVER_NGRAM_TABLE') || '' };
}

module.exports = { MODES, normalizeNgramOffload, planNgramOffload, ngramOffloadEnv, ngramOffloadFromEnv, HOST_RESERVE_BYTES, VRAM_RESERVE_PER_GPU };
