'use strict';
// Model ROLES for a two-model setup.
//
// PRIMARY = the everyday model. It answers every turn on its own, so a quick
// question stays quick — this is normally the SMALLER, FASTER model.
// SECONDARY = the stronger, slower model. It stays out of the way until the
// turn is worth it, then TAKES THE LEAD and writes the answer itself.
//
//   user ask
//      ↓
//   PRIMARY (fast)   answers it — unless the ask is substantial, in which case
//      ↓             it does a quick first pass and hands over a brief
//   SECONDARY (strong) writes the real answer
//      ├─→ "find me the canvas API docs"  ─┐
//      │                                   ├─ the PRIMARY runs these
//      ├─→ "run the file and report back"  ─┘  CONCURRENTLY
//      └─→ results arrive mid-turn, it keeps writing
//      ↓
//   final answer
//
// Knobs:
//   • mode        — when the secondary takes over: 'off' | 'auto' (substantial
//                   work only — the default, and what keeps trivial turns on
//                   the fast model) | 'always'.
//   • firstPass   — the primary prepares a brief before the secondary starts.
//   • legwork     — the secondary hands background jobs BACK to the primary
//                   (`ask_assistant`), which run CONCURRENTLY on the primary's
//                   own GPU. The secondary never waits.
//   • review      — on a turn the PRIMARY answered alone, the secondary can
//                   append a note or hand back a corrected version.
//   • checkWorkers— the secondary reviews parallel worker-agent reports.
//
// NAMING HISTORY (both directions are migrated by `migrateLegacyRoles`):
//   gen 1  { primary: fast, checker: strong }   — the original
//   gen 2  { primary: strong, helper: fast }    — a brief swap, reverted
//                                                 because it sent trivial
//                                                 questions to the slow model
//   gen 3  { primary: fast, secondary: strong } — current
//
// Pure helpers only — server.js owns the wiring.

const ROLE_KEYS = ['rolePrimaryModel', 'roleSecondaryModel', 'roleMode', 'roleFirstPass', 'roleLegwork', 'roleReview', 'roleCheckWorkers', 'roleAutoPair', 'roleSelfAgents', 'roleSpread', 'rolePlacement'];
const REVIEW_MODES = ['off', 'note', 'edit'];
const CHECK_MODES = REVIEW_MODES;          // back-compat alias
const MODES = ['off', 'auto', 'always'];
const HANDOFF_MODES = MODES;               // back-compat alias

const clean = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
const bool = (v, dflt) => (typeof v === 'boolean' ? v : (v === 'true' ? true : v === 'false' ? false : dflt));
const workMode = (v, dflt) => {
    if (typeof v === 'boolean') return v ? 'auto' : 'off';
    if (typeof v === 'string' && MODES.includes(v.trim().toLowerCase())) return v.trim().toLowerCase();
    if (v === 'true') return 'auto';
    if (v === 'false') return 'off';
    return dflt;
};
const reviewMode = (v, dflt) => {
    if (typeof v === 'boolean') return v ? 'note' : 'off';
    if (typeof v === 'string' && REVIEW_MODES.includes(v.trim().toLowerCase())) return v.trim().toLowerCase();
    if (v === 'true') return 'note';
    if (v === 'false') return 'off';
    return dflt;
};

/**
 * Map a stored config of either older generation onto the current names.
 * The STRONG model is whichever slot held it: `checker` in gen 1, `primary` in
 * gen 2. It becomes `secondary`; the fast model becomes `primary`.
 */
function migrateLegacyRoles(input) {
    const o = input && typeof input === 'object' ? input : {};
    const out = { ...o };
    if ('helper' in o) {
        // gen 2: primary held the STRONG model, helper the fast one.
        out.primary = clean(o.helper);
        out.secondary = clean(o.secondary) || clean(o.primary);
        delete out.helper;
    } else if ('checker' in o) {
        // gen 1: primary was already the fast model.
        out.primary = clean(o.primary);
        out.secondary = clean(o.secondary) || clean(o.checker);
        delete out.checker;
    }
    if ('checkFinal' in o && o.review === undefined) out.review = o.checkFinal;
    if ('handoff' in o && o.mode === undefined) out.mode = o.handoff;
    // gen 1's `consult` let the fast model ask the strong one a question; the
    // modern equivalent is the strong one handing work back, so it carries to
    // `legwork`.
    if ('consult' in o && o.legwork === undefined) out.legwork = o.consult;
    delete out.checkFinal; delete out.handoff; delete out.consult;
    return out;
}

/** Server-wide default roles (system-settings.json) — sanitized + migrated. */
function sanitizeSystemRoles(input) {
    const o = migrateLegacyRoles(input);
    return {
        primary: clean(o.primary),
        secondary: clean(o.secondary),
        mode: workMode(o.mode, 'auto'),
        firstPass: bool(o.firstPass, true),
        legwork: bool(o.legwork, true),
        review: reviewMode(o.review, 'off'),
        checkWorkers: bool(o.checkWorkers, false),
        autoPair: bool(o.autoPair, true),
        selfAgents: bool(o.selfAgents, true),
        spread: bool(o.spread, true),
        placement: o.placement === 'pool' ? 'pool' : 'assistant',
    };
}

/** Account chat prefs of any generation → the current key names. */
function migrateLegacyPrefs(p) {
    const o = p && typeof p === 'object' ? p : {};
    const out = { ...o };
    if (o.roleHelperModel !== undefined && out.roleSecondaryModel === undefined) {
        // gen 2 prefs: rolePrimaryModel held the STRONG model.
        out.roleSecondaryModel = o.rolePrimaryModel;
        out.rolePrimaryModel = o.roleHelperModel;
    } else if (o.roleCheckerModel !== undefined && out.roleSecondaryModel === undefined) {
        out.roleSecondaryModel = o.roleCheckerModel;
    }
    if (o.roleCheckFinal !== undefined && out.roleReview === undefined) out.roleReview = o.roleCheckFinal;
    if (o.roleHandoff !== undefined && out.roleMode === undefined) out.roleMode = o.roleHandoff;
    if (o.roleConsult !== undefined && out.roleLegwork === undefined) out.roleLegwork = o.roleConsult;
    return out;
}

/**
 * Resolve the roles for one turn: request body → the account's chat prefs →
 * the server-wide default. A role naming a model that is not running is
 * dropped, and a secondary that IS the primary is dropped too — one model
 * cannot hand work to itself.
 */
function resolveModelRoles({ body, prefs, system, running, runningInfo, targetModel } = {}) {
    const runningSet = Array.isArray(running) ? new Set(running) : null;
    const fromBody = body && body.modelRoles && typeof body.modelRoles === 'object'
        ? migrateLegacyRoles(body.modelRoles) : null;
    const p = migrateLegacyPrefs(prefs);
    const sys = system && typeof system === 'object' ? system : {};
    const has = (v) => v !== undefined && v !== null && v !== '';
    const pick = (bodyKey, prefKey, sysKey) => {
        if (fromBody && has(fromBody[bodyKey])) return fromBody[bodyKey];
        if (has(p[prefKey])) return p[prefKey];
        return sys[sysKey];
    };
    // Model picks and quality checks are no longer per-user settings (the
    // chat Settings only offer the profiles): a stale pick in someone's prefs
    // would silently pin a model and defeat the router.
    const pickNoPrefs = (bodyKey, sysKey) => ((fromBody && has(fromBody[bodyKey])) ? fromBody[bodyKey] : sys[sysKey]);
    let primary = clean(pickNoPrefs('primary', 'primary'));
    let secondary = clean(pickNoPrefs('secondary', 'secondary'));
    const mode = workMode(pick('mode', 'roleMode', 'mode'), 'auto');
    const firstPass = bool(pick('firstPass', 'roleFirstPass', 'firstPass'), true);
    const legwork = bool(pick('legwork', 'roleLegwork', 'legwork'), true);
    const review = reviewMode(pickNoPrefs('review', 'review'), 'off');
    const checkWorkers = bool(pickNoPrefs('checkWorkers', 'checkWorkers'), false);
    const autoPair = bool(pick('autoPair', 'roleAutoPair', 'autoPair'), true);
    const selfAgents = bool(pick('selfAgents', 'roleSelfAgents', 'selfAgents'), true);
    const spread = bool(pick('spread', 'roleSpread', 'spread'), true);
    // 'pool' (the Collab preset): every free slot on every loaded model is one
    // shared pool, and each job goes to whichever is freest and fastest.
    const placement = pick('placement', 'rolePlacement', 'placement') === 'pool' ? 'pool' : 'assistant';
    if (runningSet) {
        if (primary && !runningSet.has(primary)) primary = '';
        if (secondary && !runningSet.has(secondary)) secondary = '';
    }
    // The pair exists for TWO DIFFERENT models. One model (even with several
    // parallel slots) handing work to itself is pure added latency.
    // Nothing configured and two or more different models loaded: pick the
    // pair from what is running (the strongest leads, the fastest assists).
    let auto = false;
    if (!primary && !secondary && autoPair && mode !== 'off' && Array.isArray(runningInfo)) {
        const pair = suggestPair(runningInfo);
        if (pair) { primary = pair.primary; secondary = pair.secondary; auto = true; }
    }
    // Collab with two copies of the same model (one per card): the less busy
    // copy leads this turn, the other assists.
    if (placement === 'pool' && primary && secondary && primary !== secondary && sameBaseModel(primary, secondary) && Array.isArray(runningInfo)) {
        const b = (n) => { const m = runningInfo.find(x => x.name === n); return m ? (m.busy || 0) / Math.max(1, m.slots || 1) : 1; };
        if (b(primary) < b(secondary)) { const t = primary; primary = secondary; secondary = t; }
    }
    const effectivePrimary = primary || clean(targetModel) || '';
    let sameModel = false;
    if (secondary && effectivePrimary && secondary === effectivePrimary) { secondary = ''; sameModel = true; }
    const source = (fromBody && (has(fromBody.primary) || has(fromBody.secondary))) ? 'request'
        : (has(sys.primary) || has(sys.secondary)) ? 'system' : 'none';
    return {
        primary: primary || null,
        secondary: secondary || null,
        mode,
        firstPass,
        legwork,
        review,
        checkWorkers,
        autoPair,
        selfAgents,
        spread,
        placement,
        source: auto ? 'auto' : source,
        sameModel,
    };
}

// ── Agent setup ─────────────────────────────────────────────────────────────
// Parameter count from a model name ("Qwen4-35B-A3B" → 35, "Qwen3.8-27B" → 27,
// "Flash-Next" → null). The TOTAL size, not the active experts.
function paramsOf(name) {
    const m = String(name || '').match(/(?:^|[-_.\s])(\d+(?:\.\d+)?)[bB](?![a-z])/);
    return m ? parseFloat(m[1]) : null;
}

// Which loaded model is the strong one and which the fast one. Size from the
// name when both have one, else measured speed (slower = bigger), else slots
// (more parallel slots = the everyday model).
function rankStrength(models) {
    return [...models].sort((a, b) => {
        const pa = paramsOf(a.name), pb = paramsOf(b.name);
        if (pa != null && pb != null && pa !== pb) return pb - pa;
        const sa = Number(a.tokensPerSecond) || 0, sb = Number(b.tokensPerSecond) || 0;
        if (sa && sb && Math.abs(sa - sb) / Math.max(sa, sb) > 0.15) return sa - sb;
        return (a.slots || 1) - (b.slots || 1) || String(a.name).localeCompare(String(b.name));
    });
}

/** The pair to use when none is configured: strongest leads, the fastest of the rest assists. */
function suggestPair(models) {
    const list = (Array.isArray(models) ? models : []).filter(m => m && m.name);
    // Copies of one model ("X", "X-2", "X-3", one per GPU) are ONE model: they
    // form a single pool, never a pair — the request router balances each
    // turn across them. Represent each family by its first copy.
    const fam = new Map();
    for (const m of list) { const b = String(m.name).replace(/-\d+$/, ''); if (!fam.has(b)) fam.set(b, m); }
    const uniq = [...fam.values()];
    if (uniq.length < 2) return null;
    const ranked = rankStrength(uniq);
    const secondary = ranked[0].name;
    const rest = ranked.slice(1).sort((a, b) => (Number(b.tokensPerSecond) || 0) - (Number(a.tokensPerSecond) || 0)
        || (paramsOf(a.name) ?? 999) - (paramsOf(b.name) ?? 999));
    return { primary: rest[0].name, secondary };
}

/**
 * Lanes for background jobs: the assistant's slots first, then (spread) the
 * spare slots of every other loaded model, the lead's own last. The lead keeps
 * one slot for itself. `models` = [{name, slots, tokensPerSecond, ctx?}].
 */
// Two instances of one model ("Qwen4-35B-A3B" and "Qwen4-35B-A3B-2").
function sameBaseModel(a, b) {
    const base = (n) => String(n || '').replace(/-\d+$/, '');
    return !!a && !!b && base(a) === base(b);
}

/**
 * Collab placement: the model a new job should start on — of the pool models
 * with a free lane, the one where it runs fastest right now. A model's speed is
 * shared by the jobs already on it (continuous batching: the k-th job costs
 * about 1 + 0.45·(k−1) of one, measured on llama.cpp), and an unmeasured model
 * counts as the median speed. `used(name)` = slots in use (incl. the lead's).
 */
function pickFreestFastest({ pool, models, used }) {
    const list = (Array.isArray(models) ? models : []);
    const speeds = list.map(m => Number(m.tokensPerSecond) || 0).filter(v => v > 0).sort((a, b) => a - b);
    const median = speeds.length ? speeds[Math.floor(speeds.length / 2)] : 1;
    let best = null;
    for (const p of (Array.isArray(pool) ? pool : [])) {
        const m = list.find(x => x.name === p.name);
        if (!m) continue;
        const u = Math.max(0, Number(used(p.name)) || 0);
        if (u >= (m.slots || 1)) continue;
        const speed = Number(m.tokensPerSecond) || median;
        const score = speed / (1 + CONTENTION * u);
        if (!best || score > best.score + 1e-9) best = { name: p.name, score };
    }
    return best ? best.name : null;
}

function assistantPool({ assistant, lead, models, spread = true, minContext = 0, placement = 'assistant' } = {}) {
    const list = (Array.isArray(models) ? models : []).filter(m => m && m.name);
    const by = new Map(list.map(m => [m.name, m]));
    const lanesOf = (m) => Math.max(0, (m.slots || 1) - (m.name === lead ? 1 : 0));
    const okCtx = (m) => !minContext || !m.ctx || m.ctx >= minContext;
    const out = [];
    if (placement === 'pool') {
        // One shared pool: every model with a spare lane, the lead's included.
        for (const m of list) if (okCtx(m) && lanesOf(m) > 0) out.push({ name: m.name, lanes: lanesOf(m) });
        return out;
    }
    const a = by.get(assistant);
    if (a && lanesOf(a) > 0) out.push({ name: a.name, lanes: lanesOf(a) });
    if (spread) {
        const others = list.filter(m => m.name !== assistant && m.name !== lead && okCtx(m) && lanesOf(m) > 0)
            .sort((x, y) => (Number(y.tokensPerSecond) || 0) - (Number(x.tokensPerSecond) || 0));
        for (const m of others) out.push({ name: m.name, lanes: lanesOf(m) });
        const l = by.get(lead);
        if (l && lead !== assistant && okCtx(l) && lanesOf(l) > 0) out.push({ name: l.name, lanes: lanesOf(l) });
    }
    return out;
}

/**
 * What the loaded models will do, for the Models page card and the logs.
 * kind: none | solo | self | pair | multi.
 */
function describeAgentSetup({ roles, models } = {}) {
    const r = roles || {};
    const list = (Array.isArray(models) ? models : []).filter(m => m && m.name);
    const totalSlots = list.reduce((a, m) => a + (m.slots || 1), 0);
    const workerLanes = list.reduce((a, m) => a + (m.slots || 1), 0);
    if (!list.length) return { kind: 'none', models: [], totalSlots: 0, workerLanes: 0, jobLanes: 0, lead: null, assistant: null, pool: [] };
    const names = new Set(list.map(m => m.name));
    let primary = r.primary && names.has(r.primary) ? r.primary : null;
    let secondary = r.secondary && names.has(r.secondary) ? r.secondary : null;
    let auto = false;
    if (!primary && !secondary && r.autoPair !== false && r.mode !== 'off') {
        const pair = suggestPair(list);
        if (pair) { primary = pair.primary; secondary = pair.secondary; auto = true; }
    }
    const pairOn = !!(primary && secondary && primary !== secondary && r.mode !== 'off');
    if (pairOn) {
        const pool = assistantPool({ assistant: primary, lead: secondary, models: list, spread: r.spread !== false, placement: r.placement });
        const jobLanes = pool.reduce((a, p) => a + p.lanes, 0);
        return {
            kind: list.length > 2 ? 'multi' : 'pair', auto, models: list, totalSlots, workerLanes, collab: r.placement === 'pool',
            lead: secondary, assistant: primary, everyday: primary, pool, jobLanes,
        };
    }
    // One model in play: it can still run its own background jobs in spare slots.
    const solo = primary || (list.length === 1 ? list[0].name : rankStrength(list)[0].name);
    const m = list.find(x => x.name === solo) || list[0];
    // Copies of one model are one team: three 1-slot copies = three lanes.
    const famSlots = list.filter(x => x.name === m.name || sameBaseModel(x.name, m.name)).reduce((a, x) => a + (x.slots || 1), 0);
    const selfOn = r.selfAgents !== false && r.mode !== 'off' && famSlots >= 2;
    if (selfOn) {
        const pool = assistantPool({ assistant: m.name, lead: m.name, models: list, spread: r.spread !== false, placement: r.placement });
        return { kind: 'self', collab: r.placement === 'pool', auto: false, models: list, totalSlots, workerLanes, lead: m.name, assistant: m.name, everyday: m.name, pool, jobLanes: pool.reduce((a, p) => a + p.lanes, 0) };
    }
    return { kind: 'solo', auto: false, models: list, totalSlots, workerLanes, lead: m.name, assistant: null, everyday: m.name, pool: [], jobLanes: 0,
        why: r.mode === 'off' ? 'off' : famSlots < 2 ? 'one_slot' : 'self_off' };
}

const REVIEW_FORMAT =
    'Respond with ONLY a JSON object, no prose, no markdown fence:\n' +
    '{"verdict":"pass"|"issues","summary":"one sentence","issues":[{"claim":"the exact statement or value that is wrong or unsupported","problem":"what is wrong and how you know","fix":"the corrected statement, or what must be re-checked"}],"confidence":0.0-1.0}\n' +
    'Rules: only flag REAL problems — factual errors, numbers/dates/names/URLs that contradict the evidence or each other, claims presented as verified without evidence, the task not actually answered, or missing parts of the task. Do not flag style, length or formatting. If you find nothing wrong, verdict is "pass" with an empty issues list.';

const EDIT_FORMAT =
    'Respond with ONLY a JSON object, no prose, no markdown fence:\n' +
    '{"verdict":"pass"|"issues","summary":"one sentence","issues":[{"claim":"…","problem":"…","fix":"…"}],"revised":"the FULL corrected text (same format and language as the original, same markdown, every correct part kept verbatim, only the flagged parts fixed, no commentary about the review) — empty string when verdict is pass","confidence":0.0-1.0}\n' +
    'Rules: only flag and fix REAL problems — factual errors, numbers/dates/names/URLs that contradict the evidence or each other, unsupported claims presented as verified, the task not actually answered, or missing parts. Do not rewrite for style. If nothing is wrong, verdict is "pass", issues is [] and revised is "".';

/** Messages for reviewing one delegated worker's report against its task. */
function buildWorkerReviewMessages({ task, report, label, mode }) {
    return [
        { role: 'system', content: 'You are a strict, fair reviewer checking the work of a faster model. You see the task it was given and the report it wrote. Verify the report against the task: is every part of the task addressed, are the facts internally consistent, is anything asserted that the report does not support with a source, value or path? Be concrete.\n' + (mode === 'edit' ? EDIT_FORMAT : REVIEW_FORMAT) },
        { role: 'user', content: `WORKER: ${label || 'worker'}\n\nTASK GIVEN TO THE WORKER:\n${String(task || '').slice(0, 12000)}\n\nWORKER'S REPORT:\n${String(report || '').slice(0, 20000)}` },
    ];
}

/** Messages for reviewing the final answer of a chat turn. */
function buildFinalReviewMessages({ userAsk, answer, toolSummary, mode }) {
    return [
        { role: 'system', content: 'You are a strict, fair reviewer checking the final answer a faster model gave a user. You see the user\'s request, a summary of the tools the model ran, and the answer. Check that the answer addresses the request, that its facts, numbers, dates, names, paths and URLs are consistent with the tool evidence summary and with each other, and that nothing is asserted as verified without support. Be concrete and brief.\n' + (mode === 'edit' ? EDIT_FORMAT : REVIEW_FORMAT) },
        { role: 'user', content: `USER'S REQUEST:\n${String(userAsk || '').slice(0, 8000)}\n\nTOOLS THE MODEL RAN (with their results):\n${String(toolSummary || '(none)').slice(0, 40000)}\n\nMODEL'S ANSWER:\n${String(answer || '').slice(0, 24000)}` },
    ];
}

/** Parse the checker's JSON (tolerant: fences, prose around it, jsonrepair when available). */
function parseReview(text) {
    const raw = String(text || '').trim();
    const empty = { verdict: 'unknown', summary: '', issues: [], confidence: null, raw: raw.slice(0, 2000) };
    if (!raw) return empty;
    let slice = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const a = slice.indexOf('{'), b = slice.lastIndexOf('}');
    if (a >= 0 && b > a) slice = slice.slice(a, b + 1);
    let obj = null;
    try { obj = JSON.parse(slice); } catch (_) {
        try { obj = JSON.parse(require('jsonrepair').jsonrepair(slice)); } catch (_) { obj = null; }
    }
    if (!obj || typeof obj !== 'object') {
        // Prose fallback — a plain "looks correct" still counts as a pass.
        if (/^(pass|looks? (correct|good|fine)|no (issues?|problems?)( found)?)\b/i.test(raw)) return { ...empty, verdict: 'pass', summary: raw.slice(0, 300) };
        return empty;
    }
    const issues = (Array.isArray(obj.issues) ? obj.issues : [])
        .map(i => (i && typeof i === 'object')
            ? { claim: clean2(i.claim), problem: clean2(i.problem), fix: clean2(i.fix) }
            : (typeof i === 'string' ? { claim: '', problem: clean2(i), fix: '' } : null))
        .filter(i => i && (i.claim || i.problem || i.fix))
        .slice(0, 10);
    let verdict = String(obj.verdict || '').toLowerCase();
    if (verdict !== 'pass' && verdict !== 'issues') verdict = issues.length ? 'issues' : (verdict ? 'pass' : 'unknown');
    if (verdict === 'issues' && !issues.length) verdict = 'pass';
    const confidence = Number.isFinite(Number(obj.confidence)) ? Math.max(0, Math.min(1, Number(obj.confidence))) : null;
    const revisedRaw = typeof obj.revised === 'string' ? obj.revised : (typeof obj.revised_answer === 'string' ? obj.revised_answer : (typeof obj.revised_report === 'string' ? obj.revised_report : ''));
    const revised = verdict === 'issues' && revisedRaw.trim().length >= 20 ? revisedRaw.trim() : '';
    return { verdict, summary: clean2(obj.summary), issues, confidence, revised, raw: raw.slice(0, 2000) };
}
function clean2(v) { return typeof v === 'string' ? v.trim().slice(0, 600) : (v == null ? '' : String(v).slice(0, 600)); }

/** Task text for the worker's one revision round after the checker flagged issues. */
function buildFixRoundTask({ task, report, review }) {
    const lines = (review && review.issues || []).map((i, n) =>
        `${n + 1}. ${i.claim ? `Claim: ${i.claim}\n   ` : ''}Problem: ${i.problem || '(unspecified)'}${i.fix ? `\n   Fix: ${i.fix}` : ''}`);
    return `${task}\n\n--- REVISION ROUND ---\nYour previous report was reviewed by a checker model, which found these problems:\n${lines.join('\n') || review && review.summary || '(see summary)'}\n${review && review.summary ? `Checker summary: ${review.summary}\n` : ''}\nRe-verify the flagged points with your tools (re-read the source, re-run the computation) and write the CORRECTED full report. Keep everything that was right. If a flagged point was actually correct, keep it and say what evidence supports it.\n\nYOUR PREVIOUS REPORT:\n${String(report || '').slice(0, 16000)}`;
}

/** Whether a final answer is worth a checker pass (skip trivial chat). */
function shouldCheckFinal({ answer, toolCalls, minChars = 300 } = {}) {
    const len = String(answer || '').trim().length;
    if (!len) return false;
    if ((toolCalls || 0) > 0) return true;
    return len >= minChars;
}

/** Markdown addendum appended to a checked final answer. */
function formatReviewAddendum(review, checkerModel) {
    const who = checkerModel ? `\`${checkerModel}\`` : 'the checker model';
    if (review && typeof review.summary === 'string') review = { ...review, summary: review.summary.replace(/[.\s]+$/, '') };
    if (!review || review.verdict === 'unknown') {
        return `\n\n---\n*Checker (${who}): review could not be completed${review && review.raw ? ` — ${review.raw.slice(0, 160).replace(/\s+/g, ' ')}` : ''}.*`;
    }
    if (review.verdict === 'pass') {
        return `\n\n---\n*✓ Checked by ${who}${review.summary ? ` — ${review.summary}` : ' — no issues found'}.*`;
    }
    if (review.edited) {
        const items = review.issues.map(i => `- ${i.claim ? `**${i.claim}** — ` : ''}${i.fix || i.problem || ''}`);
        return `\n\n---\n*✎ Edited by ${who}${review.summary ? ` — ${review.summary}` : ''}. Changes:*\n${items.join('\n')}`;
    }
    const items = review.issues.map(i => {
        const head = i.claim ? `**${i.claim}** — ` : '';
        return `- ${head}${i.problem || ''}${i.fix ? ` *Fix:* ${i.fix}` : ''}`;
    });
    return `\n\n---\n**⚠ Checker (${who}) found ${review.issues.length} issue${review.issues.length === 1 ? '' : 's'}${review.summary ? ` — ${review.summary}` : ''}:**\n${items.join('\n')}`;
}

/** Compact one-line-per-call summary of a turn's tool chips for the final review. */
function summarizeToolChips(chips) {
    if (!Array.isArray(chips) || !chips.length) return '';
    return chips.slice(0, 40).map((c) => {
        const name = c.label || c.name || (c.function && c.function.name) || 'tool';
        const status = c.status === 'failed' || c.error ? 'FAILED' : 'ok';
        const purpose = c.purpose ? ` — ${String(c.purpose).slice(0, 120)}` : '';
        let preview = '';
        const src = c.preview || (c.result && typeof c.result === 'object' ? JSON.stringify(c.result) : c.result);
        if (src) preview = ` → ${String(src).replace(/\s+/g, ' ').slice(0, 240)}`;
        return `${name} [${status}]${purpose}${preview}`;
    }).join('\n');
}

/** Messages for the primary model asking the stronger model for help. */
function buildConsultMessages({ question, context, attempt, primaryModel }) {
    return [
        { role: 'system', content: `You are the stronger expert model on this server. A smaller, faster model${primaryModel ? ` (${primaryModel})` : ''} is doing the user's task and is consulting you on a specific point it is stuck on or unsure about. Answer the question directly and completely: give the reasoning, the correct result, corrected code or the exact next steps. Be precise; do not pad. If the question is under-specified, state the assumption you make and answer anyway. You have no tools — say so if a step needs one and tell the smaller model exactly what to run or look up.` },
        { role: 'user', content: `QUESTION:\n${String(question || '').slice(0, 8000)}${context ? `\n\nCONTEXT (task, evidence, files so far):\n${String(context).slice(0, 16000)}` : ''}${attempt ? `\n\nWHAT I TRIED / MY CURRENT ANSWER:\n${String(attempt).slice(0, 8000)}` : ''}` },
    ];
}

// ── Spreading worker agents across loaded models ─────────────────────────────
// `delegate` used to run EVERY worker on one model (the primary), so two
// workers shared that model's slots and the second loaded model sat idle —
// measured 58 s for a 2-worker turn against 33 s for the same task done by one
// agent. Assignment now fans out across every loaded model that has capacity.
//
// Rules, in order:
//   1. A model needs an effective context window big enough for a worker turn
//      (prelude + tool catalog + the task). Below `minContext` it is skipped.
//   2. Models with an IDLE slot come before models where every slot is busy;
//      within each group, more free slots first, then more context, then name
//      (stable, so the same fleet always assigns the same way).
//   3. One worker per model first (true parallelism), then a second round over
//      models that still have a free slot, then the preferred model absorbs the
//      remainder (they queue at that backend, exactly as before).
//
// `capacity` is chatCapacity(): { models: [{ name, slots, busy, free }] }.
// `contextOf` maps a model name to its per-slot context (null = unknown, which
// is treated as acceptable). `preferred` is the primary/composer model, which
// keeps its place at the head of the list so a single-model host is unchanged.
// Cost model for placing workers. llama.cpp's continuous batching means two
// concurrent decodes on one model do NOT cost 2× — measured on this host, a
// second stream slows each by ~45% (one 9B worker turn 38 s, two together
// ~55 s). So the k-th worker on a model costs (1 + 0.45·(k−1)) work units.
const CONTENTION = 0.45;
function slotCost(k) { return 1 + CONTENTION * Math.max(0, k - 1); }

function assignWorkerModels({ count, capacity, preferred, contextOf, speedOf, minContext = 8192, exclude } = {}) {
    const n = Math.max(0, Math.trunc(count) || 0);
    if (n === 0) return [];
    const fallback = preferred || null;
    const all = (capacity && Array.isArray(capacity.models)) ? capacity.models : [];
    const skip = new Set(Array.isArray(exclude) ? exclude : (exclude ? [exclude] : []));
    const numOrNull = (fn, name) => {
        if (typeof fn !== 'function') return null;
        const v = Number(fn(name));
        return Number.isFinite(v) && v > 0 ? v : null;
    };
    const usable = all
        .filter(m => m && m.name && !skip.has(m.name))
        .filter(m => { const c = numOrNull(contextOf, m.name); return c === null || c >= minContext; })
        .map(m => ({
            name: m.name,
            free: Math.max(0, Math.trunc(Number(m.free)) || 0),
            slots: Math.max(1, Math.trunc(Number(m.slots)) || 1),
            ctx: numOrNull(contextOf, m.name) || 0,
            speed: numOrNull(speedOf, m.name),
        }));
    if (usable.length === 0) return Array.from({ length: n }, () => fallback);

    // Without measured speeds every model looks equally good, so fall back to a
    // stable preference order (the turn's own model first, then most free slots
    // / biggest context / name).
    const anySpeed = usable.some(m => m.speed);
    const median = (() => {
        const v = usable.map(m => m.speed).filter(Boolean).sort((a, b) => a - b);
        return v.length ? v[Math.floor(v.length / 2)] : 1;
    })();
    for (const m of usable) if (!m.speed) m.speed = median;

    usable.sort((a, b) => {
        if (a.name === preferred && b.name !== preferred) return -1;
        if (b.name === preferred && a.name !== preferred) return 1;
        if (anySpeed && a.speed !== b.speed) return b.speed - a.speed;
        const aIdle = a.free > 0 ? 1 : 0, bIdle = b.free > 0 ? 1 : 0;
        if (aIdle !== bIdle) return bIdle - aIdle;
        if (a.free !== b.free) return b.free - a.free;
        if (a.ctx !== b.ctx) return b.ctx - a.ctx;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });

    // Greedy makespan: give each task to whichever model would finish it
    // soonest given what it already holds. A model 2.8× slower only earns a
    // worker once piling another one on the fast model would cost more — which
    // is why a fast 9B + a slow 27B keeps BOTH workers on the 9B (measured: the
    // naive one-each split made the turn 85 s against 58 s stacked).
    const held = new Map(usable.map(m => [m.name, 0]));
    const out = [];
    for (let i = 0; i < n; i++) {
        let best = null, bestCost = Infinity;
        for (const m of usable) {
            const k = held.get(m.name) + 1;
            // Past its free slots the work queues at the backend: the new
            // worker waits for a slot, so its finish time stacks.
            const queued = Math.max(0, k - Math.max(1, m.free));
            const cost = (slotCost(Math.min(k, Math.max(1, m.free))) + queued) / m.speed;
            if (cost < bestCost - 1e-9) { best = m; bestCost = cost; }
        }
        if (!best) break;
        held.set(best.name, held.get(best.name) + 1);
        out.push(best.name);
    }
    const spill = usable.some(m => m.name === fallback) ? fallback : usable[0].name;
    while (out.length < n) out.push(spill);
    return out;
}

module.exports = {
    ROLE_KEYS,
    REVIEW_MODES,
    CHECK_MODES,
    MODES,
    HANDOFF_MODES,
    migrateLegacyRoles,
    migrateLegacyPrefs,
    sanitizeSystemRoles,
    buildConsultMessages,
    resolveModelRoles,
    buildWorkerReviewMessages,
    buildFinalReviewMessages,
    parseReview,
    buildFixRoundTask,
    shouldCheckFinal,
    formatReviewAddendum,
    summarizeToolChips,
    assignWorkerModels,
    paramsOf,
    rankStrength,
    suggestPair,
    assistantPool,
    describeAgentSetup,
    pickFreestFastest,
    sameBaseModel,
};
