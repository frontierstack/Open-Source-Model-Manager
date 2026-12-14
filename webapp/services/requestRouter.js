'use strict';
// Request router + load balancer for the loaded model instances.
//
// Every request that can run on more than one instance — a chat turn on a
// model loaded once per GPU ("Qwen4-35B-A3B", "-2", "-3"), a /v1 call, a
// background agent job — is sent to the instance where it will FINISH
// soonest, not the first one in the list. For each candidate the router
// estimates
//
//   cost = queue wait            (no free slot: wait for one to free up)
//        + prompt read time      (prompt tokens ÷ prefill speed; ~free when
//                                 this conversation's prefix is already
//                                 cached on that instance)
//        + generation time       (a reference reply ÷ the per-stream decode
//                                 speed once this request joins the others:
//                                 speed ÷ (1 + 0.45·busy), measured
//                                 continuous-batching contention)
//
// scaled up for an instance that has been failing (error rate, a short
// circuit-breaker after repeated failures) and excluding one whose per-request
// context cannot hold the prompt. Speeds are live (EWMA of real traffic per
// instance); an instance with no measurement yet counts as the median.
//
// Affinity: a conversation (or an API client's session) remembers the
// instance that served it, because its KV / prefix cache lives there —
// moving it costs a full prompt re-read. The cost model decides when that is
// still worth it (a busy instance vs an idle copy).
//
// Background housekeeping (kind 'background') never takes the last free slot
// in the fleet, so a user's next message does not queue behind it.
//
// Pure: no I/O. server.js feeds it the live capacity rows.

const CONTENTION = 0.45;              // k-th concurrent stream costs 1 + 0.45·(k−1)
const REF_OUTPUT_TOKENS = 600;        // a typical reply, for comparing instances
const DEFAULT_PREFILL_TPS = 1500;     // until an instance reports its own
const CACHED_PREFIX_SHARE = 0.9;      // share of the prompt a warm prefix skips
const AFFINITY_TTL_MS = 45 * 60 * 1000;
const AFFINITY_MAX = 4000;
const FAIL_WINDOW_MS = 2 * 60 * 1000;
const BREAKER_FAILS = 3;              // consecutive failures → circuit open
const BREAKER_OPEN_MS = 30 * 1000;
const DECISIONS_KEPT = 60;

// Two instances of one model: the same name, or the same name with a "-N"
// copy suffix ("Qwen4-35B-A3B" and "Qwen4-35B-A3B-2").
function baseName(n) { return String(n || '').replace(/-\d+$/, ''); }
function sameBase(a, b) { return !!a && !!b && baseName(a) === baseName(b); }

function createRequestRouter({ now = () => Date.now() } = {}) {
    const affinity = new Map();      // key -> { name, at }
    const stats = new Map();         // name -> { decode, prefill, ttftMs, ok, fail, streak, openUntil, lastFailAt, served }
    const decisions = [];

    const st = (name) => {
        let s = stats.get(name);
        if (!s) { s = { decode: 0, prefill: 0, ttftMs: 0, ok: 0, fail: 0, streak: 0, openUntil: 0, lastFailAt: 0, served: 0, errRate: 0 }; stats.set(name, s); }
        return s;
    };
    const ewma = (old, v, a = 0.3) => (old > 0 ? old * (1 - a) + v * a : v);

    /** A finished (or failed) request on an instance: live speeds + health. */
    function noteOutcome(name, { ok = true, decodeTps, prefillTps, ttftMs, promptTokens, warm = false, idle = false } = {}) {
        if (!name) return;
        const s = st(name);
        const t = now();
        if (ok) {
            s.ok++; s.streak = 0;
            s.errRate = ewma(s.errRate, 0, 0.2);
            if (decodeTps > 0) s.decode = ewma(s.decode, decodeTps);
            if (prefillTps > 0) s.prefill = ewma(s.prefill, prefillTps);
            if (ttftMs > 0) s.ttftMs = ewma(s.ttftMs, ttftMs);
            // Learn from time-to-first-token on an idle instance (a busy one
            // would measure the queue): a cold request gives its real prompt
            // read speed; a warm one (same conversation again) shows how much
            // of the prompt its cache really skipped — some engines cache
            // nothing, and then stickiness is worth nothing.
            if (idle && ttftMs > 0 && promptTokens >= 2000) {
                const secs = ttftMs / 1000;
                if (!warm) s.prefill = ewma(s.prefill, promptTokens / secs, 0.4);
                else if (s.prefill > 0) {
                    const coldSecs = promptTokens / s.prefill;
                    const share = Math.max(0, Math.min(0.95, 1 - secs / coldSecs));
                    s.warmShare = s.warmSamples ? ewma(s.warmShare, share, 0.4) : share;
                    s.warmSamples = (s.warmSamples || 0) + 1;
                }
            }
        } else {
            s.fail++; s.streak++; s.lastFailAt = t;
            s.errRate = ewma(s.errRate, 1, 0.3);
            if (s.streak >= BREAKER_FAILS) s.openUntil = t + BREAKER_OPEN_MS;
        }
    }

    function noteServed(key, name) {
        if (!name) return;
        st(name).served++;
        if (!key) return;
        affinity.delete(key);
        affinity.set(key, { name, at: now() });
        while (affinity.size > AFFINITY_MAX) affinity.delete(affinity.keys().next().value);
    }

    function affinityOf(key) {
        if (!key) return null;
        const a = affinity.get(key);
        if (!a) return null;
        if (now() - a.at > AFFINITY_TTL_MS) { affinity.delete(key); return null; }
        return a.name;
    }

    /**
     * Estimated seconds until a request of `promptTokens` finishes a reference
     * reply on candidate `c` ({name, slots, busy, ctx, tokensPerSecond}).
     */
    function estimate(c, { promptTokens = 0, warm = false, medianDecode = 30, outputTokens = REF_OUTPUT_TOKENS } = {}) {
        const s = stats.get(c.name);
        const slots = Math.max(1, Number(c.slots) || 1);
        const busy = Math.max(0, Number(c.busy) || 0);
        // `speed` = a figure the caller already smoothed; else the router's
        // own measurement; else the advertised one.
        const decode = Number(c.speed) || (s && s.decode) || Number(c.tokensPerSecond) || medianDecode;
        const prefill = (s && s.prefill) || Number(c.prefillTps) || DEFAULT_PREFILL_TPS;
        // Joining `busy` streams already running (capped at the slot count:
        // past it the request waits instead of sharing).
        const sharing = Math.min(busy, slots - 1);
        const perStream = decode / (1 + CONTENTION * sharing);
        const genSec = outputTokens / Math.max(0.1, perStream);
        // No free slot: wait for the queue ahead of us to drain. One turn on a
        // slot takes about a reference reply at the shared speed.
        const queued = Math.max(0, busy - slots + 1);
        // A warm prefix skips what this instance has been MEASURED to skip;
        // unmeasured, what its engine is known to do (`cacheShare`), else
        // most of it (llama.cpp/SGLang/vLLM all cache) — but never on trust
        // for a copy with no free slot: an assumed cache hit sent agent after
        // agent to a busy copy while idle ones sat beside it (measured: 10 s
        // of queueing per request on an engine that caches nothing).
        const measured = !!(s && s.warmSamples);
        const hinted = Number.isFinite(c.cacheShare) ? Math.max(0, Math.min(0.95, c.cacheShare)) : null;
        const share = measured ? s.warmShare : hinted != null ? hinted : (queued > 0 ? 0 : CACHED_PREFIX_SHARE);
        // The request ahead of us still has to read its own prompt (taken to
        // be about this size) and write its reply.
        const aheadRead = (Math.max(0, Number(promptTokens) || 0) * (1 - (measured ? s.warmShare : hinted != null ? hinted : 0))) / Math.max(1, prefill);
        const turnSec = outputTokens / Math.max(0.1, decode / (1 + CONTENTION * (slots - 1))) + aheadRead * 0.6;
        const waitSec = queued > 0 ? (queued / slots) * turnSec : 0;
        const toRead = Math.max(0, Number(promptTokens) || 0) * (warm ? 1 - share : 1);
        // Prefill is shared with whatever else is being prefilled/decoded.
        const readSec = toRead / Math.max(1, prefill / (1 + CONTENTION * sharing * 0.5));
        let cost = waitSec + readSec + genSec;
        // Health: recent errors make an instance look slower; an open breaker
        // takes it out unless nothing else is left.
        if (s) {
            if (s.errRate > 0.05) cost *= 1 + 3 * s.errRate;
        }
        return { cost, waitSec, readSec, genSec, perStream, queued };
    }

    /**
     * Pick the instance for one request.
     *   candidates: [{name, slots, busy, ctx, tokensPerSecond}]
     *   kind: 'turn' (a user is waiting) | 'job' (agent work inside a turn)
     *         | 'background' (housekeeping — never takes the fleet's last free slot)
     *   affinityKey: conversation / session id (prefix-cache stickiness)
     *   promptTokens: estimated prompt size
     *   busyOf(name): optional override of the busy count (counts a turn's
     *                 own queued jobs that have not reached the backend yet)
     * Returns { name, reason, warm, ranked } or null.
     */
    function pick({ candidates, kind = 'turn', affinityKey = null, promptTokens = 0, busyOf = null, exclude = null, record = true } = {}) {
        const list = (Array.isArray(candidates) ? candidates : []).filter(c => c && c.name && !(exclude && exclude.has && exclude.has(c.name)));
        if (!list.length) return null;
        const t = now();
        const rows = list.map(c => ({ ...c, busy: typeof busyOf === 'function' ? Math.max(Number(busyOf(c.name)) || 0, 0) : (Number(c.busy) || 0) }));
        const speeds = rows.map(c => Number(c.speed) || (stats.get(c.name) && stats.get(c.name).decode) || Number(c.tokensPerSecond) || 0).filter(v => v > 0).sort((a, b) => a - b);
        const medianDecode = speeds.length ? speeds[Math.floor(speeds.length / 2)] : 30;
        const sticky = affinityOf(affinityKey);
        const fleetFree = rows.reduce((a, c) => a + Math.max(0, (c.slots || 1) - c.busy), 0);
        const scored = rows.map(c => {
            const s = stats.get(c.name);
            const open = !!(s && s.openUntil > t);
            const fits = !(c.ctx > 0 && promptTokens > 0 && promptTokens + 1024 > c.ctx);
            const warm = sticky === c.name;
            const e = estimate(c, { promptTokens, warm, medianDecode });
            let cost = e.cost;
            const free = Math.max(0, (c.slots || 1) - c.busy);
            if (kind === 'background') {
                // Leave the fleet's last free slot for a person.
                if (free <= 0) cost += 1e5;
                else if (fleetFree <= 1) cost += 1e4;
                // Spread housekeeping toward the emptiest instance.
                cost *= 1 + c.busy / Math.max(1, c.slots || 1);
            }
            return { name: c.name, cost, free, warm, open, fits, est: e };
        });
        const usable = scored.filter(r => !r.open && r.fits);
        const pool = usable.length ? usable : scored.filter(r => r.fits).length ? scored.filter(r => r.fits) : scored;
        pool.sort((a, b) => a.cost - b.cost || (b.warm - a.warm) || (b.free - a.free) || String(a.name).localeCompare(String(b.name)));
        const best = pool[0];
        let reason;
        if (pool.length === 1 && scored.length === 1) reason = 'only instance';
        else if (best.warm) reason = 'cached conversation, still the fastest';
        else if (sticky && scored.some(r => r.name === sticky)) {
            const st0 = scored.find(r => r.name === sticky);
            reason = st0.open ? `moved: ${sticky} is failing` : !st0.fits ? `moved: prompt does not fit ${sticky}` : `moved from ${sticky}: ${st0.free <= 0 ? 'no free slot there' : 'busier'} (est ${st0.cost.toFixed(1)}s vs ${best.cost.toFixed(1)}s)`;
        } else if (best.free > 0) reason = scored.length > 1 ? 'least loaded / fastest free slot' : 'free slot';
        else reason = 'every slot busy — shortest queue';
        const out = {
            name: best.name, reason, warm: best.warm,
            ranked: pool.map(r => ({ name: r.name, cost: Math.round(r.cost * 10) / 10, free: r.free, warm: r.warm })),
        };
        if (record) {
            decisions.push({ at: t, kind, name: best.name, reason, options: scored.length, promptTokens: Math.round(promptTokens || 0) });
            while (decisions.length > DECISIONS_KEPT) decisions.shift();
            noteServed(affinityKey, best.name);
        }
        return out;
    }

    function snapshot() {
        const t = now();
        const inst = {};
        for (const [name, s] of stats) {
            inst[name] = {
                decodeTps: s.decode ? Math.round(s.decode * 10) / 10 : null,
                prefillTps: s.prefill ? Math.round(s.prefill) : null,
                served: s.served, ok: s.ok, failed: s.fail,
                errorRate: Math.round(s.errRate * 100) / 100,
                prefixCacheSaves: s.warmSamples ? Math.round(s.warmShare * 100) / 100 : null,
                circuitOpen: s.openUntil > t,
            };
        }
        const sticky = {};
        for (const [, a] of affinity) if (t - a.at <= AFFINITY_TTL_MS) sticky[a.name] = (sticky[a.name] || 0) + 1;
        return { instances: inst, stickyConversations: sticky, decisions: decisions.slice(-20).reverse() };
    }

    return { pick, estimate, noteOutcome, noteServed, affinityOf, snapshot, _stats: stats, _affinity: affinity };
}

module.exports = { createRequestRouter, baseName, sameBase, CONTENTION, REF_OUTPUT_TOKENS };
