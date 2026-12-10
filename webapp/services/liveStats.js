'use strict';
// Live statistics of the loaded models for the Running cards on My Models.
//
// Every finished request is recorded per model: prompt size, how much of it the
// cache reused, prefill and decode speed, speculative-draft acceptance. Two
// sources feed it:
//   - llama.cpp returns `timings` on its completions (the chat stream, /v1 and
//     internal calls pass them to recordTimings);
//   - Strata reports every request in its engine log ("strata serve: prompt N
//     tokens = R reused + … read in X ms (P tok/s), G generated in Y ms (D tok/s),
//     drafts accepted A of T"), read incrementally from the models volume.
// On top of that, for llama.cpp the /slots endpoint gives the tokens decoded so
// far by a request still running, so "generating now at N tok/s" is live.

const fs = require('fs');
const path = require('path');

const KEEP = 60;
const STRATA_LOG_DIR = '/models/.strata-data/state/strata/launch';
const STRATA_LINE_RE = /strata serve: prompt (\d+) tokens = (\d+) reused \+ (\d+) read in (\d+) ms \(([\d.]+) tok\/s\), (\d+) generated in (\d+) ms \(([\d.]+) tok\/s\)(?:, drafts accepted (\d+) of (\d+))?/;

function parseStrataLine(line) {
    const m = STRATA_LINE_RE.exec(line);
    if (!m) return null;
    const n = (i) => Number(m[i]);
    return {
        promptTokens: n(1), reusedTokens: n(2), promptMs: n(4), promptTps: n(5),
        genTokens: n(6), genMs: n(7), decodeTps: n(8),
        draftAccepted: m[9] != null ? n(9) : null, draftTotal: m[10] != null ? n(10) : null,
    };
}

function fromTimings(t) {
    if (!t) return null;
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const promptN = num(t.prompt_n), cacheN = num(t.cache_n);
    const rec = {
        promptTokens: promptN != null ? promptN + (cacheN || 0) : null,
        reusedTokens: cacheN,
        promptMs: num(t.prompt_ms), promptTps: num(t.prompt_per_second),
        genTokens: num(t.predicted_n), genMs: num(t.predicted_ms), decodeTps: num(t.predicted_per_second),
        draftAccepted: num(t.draft_n_accepted), draftTotal: num(t.draft_n),
    };
    return rec.genTokens || rec.promptTokens ? rec : null;
}

function create({ modelInstances, docker, instanceHost, axios, busyOf, slotsOf }) {
    const perModel = new Map();   // name -> { recent: [], totals, since }
    const startedAt = new Map();  // containerId -> ms
    const slotState = new Map();  // name -> { at, decoded: Map(slotId -> n) }
    const strataCursors = new Map();   // instance name → { file, offset }

    function bucket(name) {
        let b = perModel.get(name);
        if (!b) {
            b = { recent: [], totals: { requests: 0, genTokens: 0, promptTokens: 0, reusedTokens: 0 }, since: Date.now() };
            perModel.set(name, b);
        }
        return b;
    }
    function record(name, rec, at = Date.now()) {
        if (!name || !rec) return;
        const b = bucket(name);
        b.recent.push({ ...rec, at });
        if (b.recent.length > KEEP) b.recent.splice(0, b.recent.length - KEEP);
        b.totals.requests += 1;
        b.totals.genTokens += rec.genTokens || 0;
        b.totals.promptTokens += rec.promptTokens || 0;
        b.totals.reusedTokens += rec.reusedTokens || 0;
    }
    function recordTimings(name, timings) { record(name, fromTimings(timings)); }

    // ---- Strata: read new engine-log lines --------------------------------
    function newestStrataLog() {
        try {
            const files = fs.readdirSync(STRATA_LOG_DIR).filter(f => f.endsWith('.engine.log'))
                .map(f => { const p = path.join(STRATA_LOG_DIR, f); return { p, m: fs.statSync(p).mtimeMs }; })
                .sort((a, b) => b.m - a.m);
            return files[0] || null;
        } catch (_) { return null; }
    }
    function strataLogFor(inst) {
        const preset = inst && inst.config && inst.config.strataPreset;
        if (preset) {
            const p = path.join(STRATA_LOG_DIR, `${preset}.engine.log`);
            try { return { p, m: fs.statSync(p).mtimeMs }; } catch (_) { /* not written yet */ }
        }
        return null;
    }
    function pollStrata() {
        const all = [...modelInstances.entries()].filter(([, i]) => i.backend === 'strata' && i.status === 'running');
        // Each instance reads its own preset's log; one instance with no
        // preset known (adopted from an old container) reads the newest log.
        for (const [name, inst] of all) {
            const log = strataLogFor(inst) || (all.length === 1 ? newestStrataLog() : null);
            if (log) pollStrataLog(name, log);
        }
    }
    function pollStrataLog(name, log) {
        const strataCursor = strataCursors.get(name) || { file: null, offset: 0 };
        strataCursors.set(name, strataCursor);
        let size;
        try { size = fs.statSync(log.p).size; } catch (_) { return; }
        const first = strataCursor.file !== log.p || size < strataCursor.offset;
        // First look (or a new / rotated log): the last part is history.
        const from = first ? Math.max(0, size - 256 * 1024) : strataCursor.offset;
        if (size <= from) { strataCursor.file = log.p; strataCursor.offset = size; return; }
        let text = '';
        try {
            const fd = fs.openSync(log.p, 'r');
            const buf = Buffer.alloc(Math.min(size - from, 2 * 1024 * 1024));
            fs.readSync(fd, buf, 0, buf.length, from);
            fs.closeSync(fd);
            text = buf.toString('utf8');
        } catch (_) { return; }
        strataCursor.file = log.p; strataCursor.offset = from + Buffer.byteLength(text);
        const lines = text.split('\n');
        if (first && from > 0) lines.shift();   // a partial first line
        const recs = lines.map(parseStrataLine).filter(Boolean);
        // History lines have no time of their own: the newest is placed at the
        // log's mtime, earlier ones are left undated.
        recs.forEach((r, i) => record(name, r, first ? (i === recs.length - 1 ? log.m : null) : Date.now()));
    }

    // ---- llama.cpp: tokens decoded by requests still running ---------------
    async function pollSlots(name, inst) {
        try {
            const host = instanceHost(inst);
            const port = inst.internalPort || inst.port;
            const { data } = await axios.get(`http://${host}:${port}/slots`, { timeout: 1500 });
            if (!Array.isArray(data)) return null;
            const now = Date.now();
            const prev = slotState.get(name);
            const decoded = new Map();
            let live = 0, processing = 0, ctxUsed = 0, ctxSlot = 0;
            for (const s of data) {
                const n = Number(s.next_token?.[0]?.n_decoded ?? s.next_token?.n_decoded ?? s.n_decoded ?? 0) || 0;
                decoded.set(s.id, n);
                ctxSlot = Math.max(ctxSlot, Number(s.n_ctx) || 0);
                if (s.is_processing) {
                    processing += 1;
                    const before = prev?.decoded.get(s.id);
                    if (prev && before != null && n > before) live += (n - before) / ((now - prev.at) / 1000);
                    ctxUsed = Math.max(ctxUsed, Number(s.n_past ?? s.n_prompt_tokens ?? 0) + n);
                }
            }
            slotState.set(name, { at: now, decoded });
            return { processing, slots: data.length, liveTps: live > 0 ? live : null, ctxSlot: ctxSlot || null, ctxUsed: ctxUsed || null };
        } catch (_) { return null; }
    }

    async function uptimeOf(inst) {
        if (!inst.containerId) return null;
        if (!startedAt.has(inst.containerId)) {
            try {
                const info = await docker.getContainer(inst.containerId).inspect();
                startedAt.set(inst.containerId, Date.parse(info.State.StartedAt) || null);
            } catch (_) { startedAt.set(inst.containerId, null); }
        }
        const t = startedAt.get(inst.containerId);
        return t ? Date.now() - t : null;
    }

    function summarize(b) {
        if (!b || !b.recent.length) return null;
        const recent = b.recent;
        const last = recent[recent.length - 1];
        const lastN = recent.slice(-10);
        const avg = (k) => {
            const v = lastN.map(r => r[k]).filter(x => Number.isFinite(x) && x > 0);
            return v.length ? v.reduce((a, c) => a + c, 0) / v.length : null;
        };
        const drafts = lastN.filter(r => r.draftTotal > 0);
        const acc = drafts.reduce((a, r) => a + r.draftAccepted, 0), tot = drafts.reduce((a, r) => a + r.draftTotal, 0);
        const reusedPrompt = lastN.reduce((a, r) => a + (r.reusedTokens || 0), 0);
        const allPrompt = lastN.reduce((a, r) => a + (r.promptTokens || 0), 0);
        return {
            last,
            avgDecodeTps: avg('decodeTps'), avgPromptTps: avg('promptTps'),
            peakDecodeTps: Math.max(...recent.map(r => r.decodeTps || 0)) || null,
            draftAcceptance: tot > 0 ? acc / tot : null,
            cacheHitRate: allPrompt > 0 ? reusedPrompt / allPrompt : null,
            history: recent.slice(-30).map(r => ({ at: r.at, decodeTps: r.decodeTps, promptTps: r.promptTps, genTokens: r.genTokens, promptTokens: r.promptTokens })),
            totals: b.totals, since: b.since,
        };
    }

    async function snapshot() {
        pollStrata();
        const out = {};
        await Promise.all([...modelInstances.entries()].map(async ([name, inst]) => {
            const live = inst.backend === 'llamacpp' && inst.status === 'running' ? await pollSlots(name, inst) : null;
            out[name] = {
                backend: inst.backend, status: inst.status,
                busy: busyOf(name), slots: slotsOf(inst),
                uptimeMs: await uptimeOf(inst),
                contextSize: inst.config?.contextSize || inst.config?.maxModelLen || null,
                live,
                ...(summarize(perModel.get(name)) || {}),
            };
        }));
        return { at: Date.now(), models: out };
    }

    return { record, recordTimings, snapshot, pollStrata };
}

module.exports = { create, parseStrataLine, fromTimings };
