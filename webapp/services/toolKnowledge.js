'use strict';
/**
 * What core memory KNOWS about tools, measured — not written by a model.
 *
 * The playbook is prose a model rewrites every few tasks; it reads well and
 * says little ("stop once you have a confident answer"). The numbers below
 * come straight from the account's own logged tasks and change with every
 * task, with no model call and nothing to wait for:
 *
 *   budget   — how many tool calls a task of this theme takes when it goes
 *              well (median, leanest quarter, and the point past which the
 *              theme's tasks were going in circles). Shown to the model up
 *              front and enforced as one reminder mid-turn.
 *   tools    — per tool in this theme: share of calls that fail, typical
 *              time per call. Only what is notable is shown.
 *   fixes    — a failed call and the change that made it work (an argument
 *              switched, another tool used), counted across tasks.
 *   holdout  — a controlled test: a fixed share of eligible turns runs
 *              WITHOUT memory. Comparing them with the turns that got it
 *              (same theme, same model, same period) says whether the memory
 *              itself helps, which a before/after trend cannot.
 *
 * Pure: no I/O.
 */

const crypto = require('crypto');

const BUDGET_MIN_TASKS = parseInt(process.env.CORE_MEMORY_BUDGET_MIN_TASKS, 10) || 5;
const BUDGET_WINDOW = 40;
const TOOL_WINDOW = 60;
const HOLDOUT_RATE = (() => { const v = parseFloat(process.env.CORE_MEMORY_HOLDOUT ?? '0.2'); return Number.isFinite(v) && v >= 0 && v <= 0.5 ? v : 0.2; })();
const HOLDOUT_MIN_RUNS = parseInt(process.env.CORE_MEMORY_HOLDOUT_MIN_RUNS, 10) || 8;
const MAX_FIXES = 10;

const base = (m) => String(m || '').replace(/-\d+$/, '');
const quant = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))] : null);
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

/** Rows of one theme that finished properly (the size of real work, not of flailing). */
function goodRows(rows, theme, model) {
    let list = (Array.isArray(rows) ? rows : []).filter(r => r && r.th === theme && r.ok !== false && !r.rough && Number.isFinite(r.c) && (r.c + (r.f || 0)) > 0);
    if (model) {
        const same = list.filter(r => !r.m || base(r.m) === base(model));
        if (same.length >= BUDGET_MIN_TASKS) list = same;
    }
    return list.slice(-BUDGET_WINDOW);
}

/**
 * The theme's call budget, or null with too little history.
 *   median — typical task; lean — leanest quarter; advise — "past this you are
 *   usually going in circles" (upper quartile + a third, never under 5).
 */
function budgetFrom(rows, { theme, model = null } = {}) {
    const list = goodRows(rows, theme, model);
    if (list.length < BUDGET_MIN_TASKS) return null;
    const sizes = list.map(r => r.c + (r.f || 0)).sort((a, b) => a - b);
    const med = quant(sizes, 0.5), lean = quant(sizes, 0.25), p75 = quant(sizes, 0.75);
    const secs = list.map(r => r.s).filter(Number.isFinite);
    return {
        n: list.length, median: med, lean, p75,
        // Past the upper quartile plus a third — but never more than about
        // twice the typical task: a theme that mixes quick lookups with a few
        // long hunts would otherwise never be reminded at all.
        advise: Math.max(4, Math.min(Math.ceil(p75 * 1.34) + 1, med * 2 + 3)),
        seconds: secs.length >= 3 ? Math.round(median(secs)) : null,
    };
}

/** Per-tool use in a theme over its recent tasks: [{tool, calls, failed, failRate, avgMs, tasks}]. */
function toolFactsFrom(rows, { theme } = {}) {
    const list = (Array.isArray(rows) ? rows : []).filter(r => r && r.th === theme && r.tu && typeof r.tu === 'object').slice(-TOOL_WINDOW);
    const agg = new Map();
    for (const r of list) for (const [name, v] of Object.entries(r.tu)) {
        if (!Array.isArray(v)) continue;
        const a = agg.get(name) || { tool: name, calls: 0, failed: 0, ms: 0, timed: 0, tasks: 0 };
        a.calls += v[0] || 0; a.failed += v[1] || 0; a.ms += v[2] || 0; a.timed += v[3] || 0; a.tasks += 1;
        agg.set(name, a);
    }
    return [...agg.values()].map(a => ({ ...a, failRate: a.calls ? a.failed / a.calls : 0, avgMs: a.timed ? Math.round(a.ms / a.timed) : null }))
        .sort((a, b) => b.calls - a.calls);
}

/** The facts worth a line in the prompt: unreliable or slow tools. */
function notableTools(facts) {
    const out = [];
    const timed = facts.filter(f => f.avgMs != null && f.timed >= 3);
    const fastest = timed.length ? Math.min(...timed.map(f => f.avgMs)) : null;
    for (const f of facts) {
        if (f.calls >= 6 && f.failed >= 2 && f.failRate >= 0.25) out.push({ tool: f.tool, kind: 'fails', failRate: f.failRate, calls: f.calls, failed: f.failed });
        else if (f.avgMs != null && f.timed >= 3 && f.avgMs >= 15000 && fastest != null && f.avgMs >= fastest * 4) out.push({ tool: f.tool, kind: 'slow', avgMs: f.avgMs, calls: f.calls });
    }
    return out.slice(0, 4);
}

// ---------------------------------------------------------------------------
// Fixes: failed call → the change that made it work
// ---------------------------------------------------------------------------

const CONTENT_KEYS = new Set(['code', 'content', 'html', 'markdown', 'text', 'newContent', 'data', 'body', 'script', 'command', 'task', 'tasks', 'purpose', 'prompt']);
const TARGET_KEYS = ['path', 'filePath', 'file', 'directory', 'dirPath', 'url', 'urls', 'query', 'pattern', 'archiveId', 'repoPath', 'selector'];
const argsOf = (c) => { const a = c && (c.args || c.arguments); if (a && typeof a === 'object') return a; if (typeof a === 'string') { try { const o = JSON.parse(a); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; } } return {}; };
const nameOf = (c) => (c && (c.label || c.name)) || '';
const isEnumish = (v) => typeof v === 'boolean' || (typeof v === 'number' && Math.abs(v) <= 100000) || (typeof v === 'string' && v.length <= 18 && /^[A-Za-z][A-Za-z0-9_-]*$/.test(v));
function targetOf(c) {
    const a = argsOf(c);
    for (const k of TARGET_KEYS) { const v = Array.isArray(a[k]) ? a[k][0] : a[k]; if (typeof v === 'string' && v.trim()) return (v.trim().toLowerCase().split(/[\\/]/).filter(Boolean).pop() || '').slice(0, 60); }
    return '';
}

/** How the working call differs from the failed one, in argument terms. '' = nothing worth keeping. */
function describeArgChange(failed, fixed) {
    const a = argsOf(failed), b = argsOf(fixed);
    const parts = [];
    for (const k of Object.keys(b)) {
        if (CONTENT_KEYS.has(k)) continue;
        const va = a[k], vb = b[k];
        if (JSON.stringify(va) === JSON.stringify(vb)) continue;
        if (isEnumish(vb)) parts.push(`${k}=${vb}`);
        else if (va === undefined) parts.push(`adding ${k}`);
        else if (TARGET_KEYS.includes(k)) parts.push(`a different ${k}`);
    }
    for (const k of Object.keys(a)) if (!(k in b) && !CONTENT_KEYS.has(k)) parts.push(`without ${k}`);
    return parts.slice(0, 3).join(', ');
}

/**
 * Fixes seen in one turn's chips: [{ tool, err, fix }] — a failed call and the
 * next successful call that plausibly repaired it (same tool, or the same
 * target with another tool, within the next two successes).
 */
function extractFixes(chips, { errorSignature = null } = {}) {
    const list = (Array.isArray(chips) ? chips : []).filter(c => c && !c.refusal && nameOf(c));
    const out = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.status === 'success') continue;
        const tool = nameOf(c);
        const raw = c.error || (typeof c.preview === 'string' && /"error"|"success":\s*false/.test(c.preview) ? c.preview : '');
        let err = '';
        try { err = (typeof errorSignature === 'function' && raw && errorSignature(raw)) || ''; } catch (_) { err = ''; }
        if (!err) continue;                       // an unclassified failure teaches nothing reusable
        const after = [];
        for (let j = i + 1; j < list.length && after.length < 2; j++) if (list[j].status === 'success') after.push(list[j]);
        const tgt = targetOf(c);
        const same = after.find(n => nameOf(n) === tool);
        const other = !same && tgt ? after.find(n => targetOf(n) === tgt) : null;
        let fix = '';
        if (same) { const d = describeArgChange(c, same); if (d && !/^a different \w+$/.test(d)) fix = `retry with ${d}`; }
        else if (other) fix = `use ${nameOf(other)}`;
        if (!fix) continue;
        const key = `${tool}|${err}|${fix}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ tool, err: String(err).slice(0, 60), fix: fix.slice(0, 90) });
    }
    return out.slice(0, 4);
}

/** Fold a turn's fixes into the stored list (counted, newest last, capped). */
function mergeFixes(stored, fresh, at) {
    const list = Array.isArray(stored) ? stored.slice() : [];
    for (const f of Array.isArray(fresh) ? fresh : []) {
        if (!f || !f.tool || !f.fix) continue;
        const i = list.findIndex(x => x.tool === f.tool && x.err === f.err && x.fix === f.fix);
        if (i >= 0) { const [x] = list.splice(i, 1); list.push({ ...x, n: (x.n || 1) + 1, at }); }
        else list.push({ tool: f.tool, err: f.err, fix: f.fix, n: 1, at });
    }
    // Keep the ones seen most; drop single sightings first.
    while (list.length > MAX_FIXES) { const i = list.findIndex(x => (x.n || 1) <= 1); list.splice(i >= 0 ? i : 0, 1); }
    return list;
}

const fixLine = (f) => `${f.tool} failing with ${f.err} → ${f.fix}${(f.n || 1) > 1 ? ` (worked ${f.n}×)` : ''}`;

/**
 * The measured lines for the prompt ('' when there is nothing to say).
 * `fixes` shown from the second sighting, or at once when the tool is one of
 * the theme's unreliable ones.
 */
function render({ budget = null, facts = [], fixes = [], label = 'this kind of work' } = {}) {
    const lines = [];
    if (budget) {
        lines.push(`• Size: your ${budget.n} recent tasks of this kind that went well took ${budget.median} tool call${budget.median === 1 ? '' : 's'} (typical; the leanest ${budget.lean}). Plan for about that many. A bigger job may need more, but past ${budget.advise} calls check yourself: answer with what you have, or make ONE call for the single missing fact.`);
    }
    const notable = notableTools(facts);
    const flaky = new Set(notable.filter(n => n.kind === 'fails').map(n => n.tool));
    for (const n of notable) {
        if (n.kind === 'fails') lines.push(`• ${n.tool} failed ${n.failed} of its last ${n.calls} calls here (${Math.round(n.failRate * 100)}%): check its arguments before sending, and after ONE failure change the route instead of retrying it.`);
        else lines.push(`• ${n.tool} takes about ${Math.round(n.avgMs / 1000)} s per call here: use it only when a faster tool cannot do the step.`);
    }
    const shown = (Array.isArray(fixes) ? fixes : []).filter(f => (f.n || 1) >= 2 || flaky.has(f.tool)).slice(-4).reverse();
    if (shown.length) lines.push('• Fixes that worked before: ' + shown.map(fixLine).join('; ') + '.');
    if (!lines.length) return '';
    return `Measured on your own past tasks of this kind (${label}) — numbers, not advice:\n${lines.join('\n')}`;
}

/** The one mid-turn reminder, when a turn passes the theme's budget. */
function budgetAdvisory(budget, calls) {
    if (!budget || !Number.isFinite(calls)) return null;
    if (calls !== budget.advise && calls !== budget.advise * 2) return null;
    return `Memory — call budget: this is tool call ${calls} of the turn. Your past tasks of this kind that went well took ${budget.median} (the leanest ${budget.lean}). ` +
        'If you can answer now, STOP calling tools and write the full answer. If not, name in one line the ONE fact still missing and get it with a single call.';
}

// ---------------------------------------------------------------------------
// Controlled test (holdout)
// ---------------------------------------------------------------------------

/** Deterministic: the same task key always lands on the same side. */
function isHoldout(key, { runs = 0, rate = HOLDOUT_RATE, minRuns = HOLDOUT_MIN_RUNS } = {}) {
    if (!key || !(rate > 0) || runs < minRuns) return false;
    const h = crypto.createHash('sha1').update(String(key)).digest();
    return (h.readUInt16BE(0) % 1000) < Math.round(rate * 1000);
}

module.exports = {
    budgetFrom, toolFactsFrom, notableTools, extractFixes, mergeFixes, describeArgChange, render, budgetAdvisory, fixLine,
    isHoldout, HOLDOUT_RATE, HOLDOUT_MIN_RUNS, BUDGET_MIN_TASKS,
};
