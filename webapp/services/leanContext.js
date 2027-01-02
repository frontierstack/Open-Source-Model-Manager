'use strict';
/**
 * Keep a multi-step tool turn light on an engine with no prompt cache.
 *
 * Such an engine reads the WHOLE prompt again on every round (about 2.3k
 * tokens/s here), so everything left in the conversation is paid for again on
 * each later round: a research turn that read four pages reached 25k tokens
 * and its last round spent 11 s reading before the first word.
 *
 * Two things, both for WEB results only (a page can be read again; a file
 * analysis result is evidence and is left whole):
 *   focusExcerpt  — the parts of a page that bear on the question, in order.
 *   condenseOldWebResults — once a web result is more than `keepRounds` tool
 *       rounds old the model has already read and acted on it; it is replaced
 *       by its focused excerpt with a note saying how to get the rest.
 *
 * Pure: no I/O.
 */

const STOP = new Set(('the a an and or of to in on for with from by at as is are was were be been it this that these those what which who when where why how ' +
    'do does did can could would should will has have had not no yes all any some each every into out up down over under about than then there here ' +
    'please tell me give show find look latest current new now today page site web search').split(' '));

function terms(text) {
    const out = new Set();
    for (const w of String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9.+#_-]{1,}/g) || []) {
        const k = w.replace(/[.+_-]+$/, '');
        if (k.length < 2 || STOP.has(k)) continue;
        out.add(k.length > 5 ? k.replace(/(?:ing|ers?|ed|es|s)$/, '') : k);
    }
    return out;
}

/**
 * The parts of `text` that bear on `query`, in their original order, within
 * `max` chars. The opening of the page is always kept (title, date, lede);
 * lines carrying numbers, versions or dates score higher because those are
 * what an answer quotes. A text already within `max` is returned unchanged.
 */
function focusExcerpt(text, query, max = 2500) {
    const src = String(text || '');
    if (src.length <= max) return src;
    const q = terms(query);
    const headLen = Math.min(Math.round(max * 0.22), 600);
    const head = src.slice(0, headLen);
    const rest = src.slice(headLen);
    // Units: lines, and long lines split into sentences.
    const units = [];
    let pos = 0;
    for (const line of rest.split('\n')) {
        const start = pos; pos += line.length + 1;
        const t = line.trim();
        if (!t) continue;
        if (t.length <= 420) { units.push({ at: start, text: t }); continue; }
        let off = 0;
        for (const s of t.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/)) { if (s.trim()) units.push({ at: start + off, text: s.trim().slice(0, 600) }); off += s.length + 1; }
    }
    const scored = units.map((u, i) => {
        let hit = 0;
        if (q.size) { const ut = terms(u.text); for (const k of q) if (ut.has(k)) hit += 1; }
        const facty = /\d/.test(u.text) ? 0.6 : 0;
        const link = /https?:\/\//.test(u.text) ? 0.2 : 0;
        return { i, u, score: hit * 2 + (hit ? facty + link : facty * 0.3) - Math.min(0.4, u.text.length / 2000) };
    });
    const budget = max - head.length - 80;
    const pick = new Set();
    let used = 0;
    for (const s of scored.slice().sort((a, b) => b.score - a.score || a.i - b.i)) {
        if (s.score <= 0 && pick.size >= 3) break;
        if (used + s.u.text.length + 1 > budget) continue;
        pick.add(s.i); used += s.u.text.length + 1;
        if (used >= budget * 0.97) break;
    }
    const parts = [];
    let prev = -1;
    for (const s of scored) {
        if (!pick.has(s.i)) continue;
        if (prev >= 0 && s.i !== prev + 1) parts.push('[…]');
        parts.push(s.u.text); prev = s.i;
    }
    return `${head.trimEnd()}\n[…]\n${parts.join('\n')}`.slice(0, max);
}

const WEB_NAMES = new Set(['web', 'fetch_url', 'web_search', 'scrapling_fetch', 'playwright_fetch']);

/** Condense one web tool result (a JSON string). Returns the new string, or null to leave it. */
function condenseWebResult(content, query, { max = 2500, minChars = 3600 } = {}) {
    if (typeof content !== 'string' || content.length < minChars) return null;
    let obj;
    try { obj = JSON.parse(content); } catch (_) { return null; }
    if (!obj || typeof obj !== 'object' || obj._condensed) return null;
    const noteFor = (len, url) => `condensed from ${len} chars to save time on later steps — you already read this result. Need more of it? Read ${url ? 'the url' : 'it'} again (use find:"<term>" for one detail).`;
    let changed = false;
    const shrink = (o) => {
        if (!o || typeof o !== 'object') return;
        if (typeof o.content === 'string' && o.content.length > max + 400) {
            const len = o.content.length;
            o.content = focusExcerpt(o.content, query, max);
            o._condensed = noteFor(len, o.url);
            changed = true;
        }
    };
    if (Array.isArray(obj.results)) {
        // A search (or a batch read): each result keeps its title/url/snippet; page text is cut.
        const per = Math.max(500, Math.round(max / Math.max(1, obj.results.filter(r => r && typeof r.content === 'string').length)));
        for (const r of obj.results) {
            if (r && typeof r.content === 'string' && r.content.length > per + 200) {
                const len = r.content.length;
                r.content = focusExcerpt(r.content, query, per);
                r._condensed = `from ${len} chars; read the url for the full page`;
                changed = true;
            }
        }
    }
    if (Array.isArray(obj.pages)) for (const p of obj.pages) shrink(p);
    shrink(obj);
    if (!changed) return null;
    for (const k of ['links', 'images', 'videos', 'structured', 'apiJson']) if (Array.isArray(obj[k]) && obj[k].length > 12) obj[k] = obj[k].slice(0, 12);
    obj._condensed = obj._condensed || 'older result, page text shortened to its relevant parts';
    const out = JSON.stringify(obj);
    return out.length < content.length * 0.8 ? out : null;
}

/**
 * Condense web results older than the last `keepRounds` tool rounds.
 * `messages` is the OpenAI-shaped list of the turn; returns { messages, condensed, savedChars }
 * (the same array when nothing changed). Never touches non-web tools.
 */
function condenseOldWebResults(messages, { query = '', keepRounds = 1, max = 2500 } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    // Tool rounds = assistant messages carrying tool_calls, newest last.
    const roundIdx = [];
    const nameOf = new Map();
    list.forEach((m, i) => {
        if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
            roundIdx.push(i);
            for (const tc of m.tool_calls) if (tc && tc.id) nameOf.set(tc.id, tc.function && tc.function.name);
        }
    });
    if (roundIdx.length <= keepRounds) return { messages: list, condensed: 0, savedChars: 0 };
    const cutoff = roundIdx[roundIdx.length - keepRounds];   // messages before this index are "old"
    let out = null, n = 0, saved = 0;
    for (let i = 0; i < cutoff; i++) {
        const m = list[i];
        if (!m || m.role !== 'tool' || typeof m.content !== 'string') continue;
        const name = m.name || nameOf.get(m.tool_call_id);
        if (!WEB_NAMES.has(name)) continue;
        const c = condenseWebResult(m.content, query, { max });
        if (!c) continue;
        if (!out) out = list.slice();
        out[i] = { ...m, content: c };
        n += 1; saved += m.content.length - c.length;
    }
    return { messages: out || list, condensed: n, savedChars: saved };
}

// ---------------------------------------------------------------------------
// Large file/analysis results under context pressure
// ---------------------------------------------------------------------------
// Measured: a 233 KB script read in four 40k-char chunks plus a strings dump
// put the lead at 100k of 102k tokens by round 5 — 45 s of re-reading per round
// and 1,794 tokens left, so the decode script it then wrote was cut off. The
// file is still on disk: once such a result is a few rounds old it is cut to
// its head and tail with the way back named.
const BIG_READ_TOOLS = new Set(['read_file', 'head_file', 'tail_file', 'extract_strings', 'hex_dump', 'scan_source_files', 'grep_code',
    'search_files', 'list_directory', 'outline_file', 'read_pdf', 'read_xlsx', 'binary_info', 'disassemble', 'decompile', 'inspect_msi', 'extract_archive']);
const STRING_FIELDS = ['content', 'text', 'stdout', 'strings', 'output', 'dump', 'data', 'hex'];

/** Cut the dominant string field of a JSON result (or the raw text) to head + tail. */
function cutBigResult(content, { keepHead = 2200, keepTail = 800, note = '' } = {}) {
    const cut = (str) => `${str.slice(0, keepHead)}\n[… ${str.length - keepHead - keepTail} characters left out …]\n${str.slice(-keepTail)}`;
    try {
        const obj = JSON.parse(content);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            let field = null, len = 0;
            for (const f of STRING_FIELDS) if (typeof obj[f] === 'string' && obj[f].length > len) { field = f; len = obj[f].length; }
            if (field && len > keepHead + keepTail + 400) {
                const out = { ...obj, [field]: cut(obj[field]), _shortened: note || true };
                return JSON.stringify(out);
            }
            // A list-shaped result: keep the first elements that fit.
            for (const f of Object.keys(obj)) {
                if (!Array.isArray(obj[f]) || obj[f].length < 4) continue;
                const arr = obj[f]; const kept = []; let used = 0;
                for (const el of arr) { const l = JSON.stringify(el).length; if (used + l > keepHead + keepTail) break; kept.push(el); used += l; }
                if (kept.length < arr.length) return JSON.stringify({ ...obj, [f]: kept, _shortened: `${note || 'shortened'} (${kept.length} of ${arr.length} ${f} kept)` });
            }
        }
    } catch (_) { /* raw text below */ }
    if (content.length <= keepHead + keepTail + 400) return null;
    return `${cut(content)}\n[${note || 'shortened'}]`;
}

/**
 * Under context pressure, shorten big file/analysis results older than the
 * last `keepRounds` tool rounds. `estTokens`/`ctxTokens` decide whether there
 * is pressure at all (below `pressure` nothing is touched).
 */
function condenseOldBigResults(messages, { estTokens = 0, ctxTokens = 0, pressure = 0.4, keepRounds = 2, minChars = 8000 } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    if (!(ctxTokens > 0) || estTokens < ctxTokens * pressure) return { messages: list, condensed: 0, savedChars: 0 };
    const roundIdx = [];
    const nameOf = new Map();
    list.forEach((m, i) => {
        if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
            roundIdx.push(i);
            for (const tc of m.tool_calls) if (tc && tc.id) nameOf.set(tc.id, tc.function && tc.function.name);
        }
    });
    if (roundIdx.length <= keepRounds) return { messages: list, condensed: 0, savedChars: 0 };
    const cutoff = roundIdx[roundIdx.length - keepRounds];
    let out = null, n = 0, saved = 0;
    for (let i = 0; i < cutoff; i++) {
        const m = list[i];
        if (!m || m.role !== 'tool' || typeof m.content !== 'string' || m.content.length < minChars) continue;
        const name = m.name || nameOf.get(m.tool_call_id);
        if (!BIG_READ_TOOLS.has(name) || m.content.includes('"_shortened"')) continue;
        const c = cutBigResult(m.content, { note: `shortened from ${m.content.length} characters to keep each step fast — you read this result some steps ago and the file is still on disk. To use it again: read only the lines you need (read_file with startLine/endLine), search it (grep_code), or process the whole file with run_python, which reads it from disk` });
        if (!c || c.length > m.content.length * 0.7) continue;
        if (!out) out = list.slice();
        out[i] = { ...m, content: c };
        n += 1; saved += m.content.length - c.length;
    }
    return { messages: out || list, condensed: n, savedChars: saved };
}

// ---------------------------------------------------------------------------
// Context hand-off: a teammate writes the notes, the turn continues fresh
// ---------------------------------------------------------------------------
// Every loaded copy has its own full window. When the agent doing the work has
// used a good part of its own, a FREE copy writes working notes of the steps
// so far while the busy one carries on with its current step; when the notes
// are ready the raw steps they cover are replaced by them, and the work goes
// on with a nearly empty context instead of running into the wall.

const HANDOFF_PROMPT = [
    'You are a teammate of an AI agent that is in the middle of a task and running out of context. Write the WORKING NOTES it will continue from: after this, the raw tool results below are dropped and these notes are all it has of them.',
    'Rules: (1) copy every concrete value that may be needed again EXACTLY — file paths, line numbers, function and variable names, keys, constants, byte arrays, hashes, URLs, versions, numbers, error messages; (2) say what each step FOUND, not just that it ran; (3) say what was tried and failed, and why; (4) never add a finding that is not in the results, and mark anything uncertain as unverified; (5) no advice, no praise, no preamble.',
    'Format, in this order: GOAL (one or two lines) · FILES AND SOURCES (paths/URLs with one line each) · FINDINGS SO FAR (bullets with the exact values) · FAILED OR RULED OUT · NOT DONE YET (what remains to answer the user).',
].join('\n');

function textOf(c) { return typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => (p && typeof p.text === 'string') ? p.text : '').join('\n') : ''; }

/**
 * What a hand-off would cover: every tool round except the newest `keepRounds`.
 * Returns null when there is too little to gain.
 *   { ids: [first tool_call id of each covered round], rounds, chars, transcript }
 */
function planContextHandoff(messages, { keepRounds = 2, minRounds = 2, minChars = 24000, perResultChars = 7000, maxTranscriptChars = 110000, ask = '' } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const rounds = [];
    list.forEach((m, i) => { if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) rounds.push(i); });
    if (rounds.length < keepRounds + minRounds) return null;
    const covered = rounds.slice(0, rounds.length - keepRounds);
    const end = rounds[rounds.length - keepRounds];
    const start = covered[0];
    let chars = 0;
    for (let i = start; i < end; i++) chars += textOf(list[i] && list[i].content).length;
    if (chars < minChars) return null;
    const nameOf = new Map();
    const parts = [];
    let step = 0;
    for (let i = start; i < end; i++) {
        const m = list[i];
        if (!m) continue;
        if (m.role === 'assistant') {
            const said = textOf(m.content).trim();
            if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
                step += 1;
                for (const tc of m.tool_calls) if (tc && tc.id) nameOf.set(tc.id, tc.function && tc.function.name);
                parts.push(`--- STEP ${step}${said ? ` — the agent wrote: ${said.slice(0, 700)}` : ''}\n` + m.tool_calls.map(tc => `CALL ${tc.function && tc.function.name}(${String((tc.function && tc.function.arguments) || '').slice(0, 500)})`).join('\n'));
            } else if (said) parts.push(`The agent wrote: ${said.slice(0, 1500)}`);
        } else if (m.role === 'tool') {
            const c = textOf(m.content);
            const body = c.length > perResultChars ? `${c.slice(0, Math.round(perResultChars * 0.75))}\n[… ${c.length - perResultChars} chars left out …]\n${c.slice(-Math.round(perResultChars * 0.25))}` : c;
            parts.push(`RESULT of ${m.name || nameOf.get(m.tool_call_id) || 'tool'}:\n${body}`);
        } else if (m.role === 'system' || m.role === 'user') {
            const c = textOf(m.content).trim();
            if (c) parts.push(`NOTE the agent received: ${c.slice(0, 600)}`);
        }
    }
    let transcript = parts.join('\n\n');
    if (transcript.length > maxTranscriptChars) {
        // Keep the beginning (how the work started) and the most recent covered steps.
        transcript = `${transcript.slice(0, Math.round(maxTranscriptChars * 0.35))}\n\n[… middle steps left out for length …]\n\n${transcript.slice(-Math.round(maxTranscriptChars * 0.65))}`;
    }
    return {
        ids: covered.map(i => (list[i].tool_calls[0] || {}).id).filter(Boolean),
        rounds: covered.length, chars,
        transcript: `THE USER ASKED:\n${String(ask).slice(0, 1500)}\n\nTHE AGENT'S STEPS SO FAR (${covered.length}):\n\n${transcript}`,
    };
}

/**
 * Replace the covered rounds by the notes. Finds them by tool-call id, so it
 * still applies after other rounds were appended or shortened in the meantime;
 * returns null when they are no longer all there (e.g. some were trimmed away).
 */
// The calls of the covered steps, one line per tool and target. Working
// notes record what was FOUND; without the list of what was RUN the agent
// checked the same file again after every hand-off (binary_info and read_pdf
// on one PDF three times each in one turn, 2027-01-01).
const CALL_TARGET_KEYS = ['path', 'filePath', 'file', 'url', 'urls', 'query', 'domain', 'resource', 'directory', 'archiveId', 'sourcePath', 'pattern', 'text'];
function callsMade(span, { max = 40 } = {}) {
    const failed = new Set();
    for (const m of span) {
        if (m && m.role === 'tool' && typeof m.content === 'string' && m.tool_call_id && (/"success"\s*:\s*false/.test(m.content.slice(0, 400)) || /^\s*\{\s*"error"/.test(m.content))) failed.add(m.tool_call_id);
    }
    const seen = new Map();
    for (const m of span) {
        if (!m || m.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue;
        for (const c of m.tool_calls) {
            const fn = c && c.function; if (!fn || !fn.name) continue;
            if (/^(ask|await)_assistant$|^fill_template$|^context_handoff$/.test(fn.name)) continue;
            let args = {}; try { args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments) : (fn.arguments || {}); } catch (_) { args = {}; }
            const parts = [];
            for (const k of CALL_TARGET_KEYS) {
                const v = args[k]; if (v == null || v === '') continue;
                parts.push(`${k}=${String(Array.isArray(v) ? v.join(',') : v).replace(/\s+/g, ' ').slice(0, 110)}`);
                if (parts.length >= 2) break;
            }
            for (const k of ['startLine', 'endLine', 'address', 'offset', 'functions', 'filter', 'uses', 'decode']) {
                if (args[k] != null && args[k] !== '' && parts.length < 4) parts.push(`${k}=${String(Array.isArray(args[k]) ? args[k].join(',') : args[k]).slice(0, 60)}`);
            }
            if (!parts.length && args.code) parts.push(`script: ${String(args.purpose || args.code).replace(/\s+/g, ' ').slice(0, 90)}`);
            const line = `${fn.name}(${parts.join(', ')})`;
            const e = seen.get(line) || { n: 0, failed: 0 };
            e.n += 1; if (failed.has(c.id)) e.failed += 1;
            seen.set(line, e);
        }
    }
    const lines = [...seen.entries()].map(([line, e]) => `- ${line}${e.n > 1 ? ` ×${e.n}` : ''}${e.failed === e.n ? ' — FAILED' : ''}`);
    if (!lines.length) return '';
    return lines.length > max ? [...lines.slice(0, max), `- … and ${lines.length - max} more`].join('\n') : lines.join('\n');
}

function applyContextHandoff(messages, plan, notes, { writer = 'a teammate agent' } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const text = String(notes || '').trim();
    if (!plan || !Array.isArray(plan.ids) || !plan.ids.length || text.length < 200) return null;
    const want = new Set(plan.ids);
    let first = -1, last = -1, found = 0;
    list.forEach((m, i) => {
        if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls[0] && want.has(m.tool_calls[0].id)) { if (first < 0) first = i; last = i; found += 1; }
    });
    if (found !== plan.ids.length) return null;
    // The span ends where the next uncovered tool round begins.
    let end = list.length;
    for (let i = last + 1; i < list.length; i++) {
        const m = list[i];
        if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) { end = i; break; }
    }
    let dropped = 0;
    for (let i = first; i < end; i++) dropped += textOf(list[i] && list[i].content).length;
    const ran = callsMade(list.slice(first, end));
    const note = {
        role: 'system',
        content: `[CONTEXT HAND-OFF — your context was filling up, so ${writer} wrote these working notes of your first ${plan.rounds} step(s) and the raw results of those steps were dropped to free room. The notes are your record of that work: continue from them, do NOT redo those steps, and do not re-read a whole file you already went through — files are still on disk, so fetch only the exact lines you need (read_file with startLine/endLine, grep_code) or process a file with run_python. If something you need is not in the notes, get just that.]\n\n${text}${ran ? `\n\nCALLS ALREADY MADE in those steps (their results are what the notes were written from; the same call again returns the same thing):\n${ran}` : ''}`,
    };
    return { messages: [...list.slice(0, first), note, ...list.slice(end)], droppedChars: dropped, noteChars: note.content.length, rounds: plan.rounds };
}

// What the agents reported, kept in full beside the working notes. A report
// is the distilled result of a whole job; in the transcript the notes are
// written from it was one "note the agent received", cut to 600 characters,
// and the lead then asked its teammates for reports it had already been given.
const REPORTS_HEAD = 'REPORTS FROM YOUR AGENTS (kept in full — they are finished; do not ask for them again):';
function teamReportsBlock(reports, { perReport = 3500, total = 14000 } = {}) {
    const list = (Array.isArray(reports) ? reports : []).filter(r => r && String(r.answer || '').trim());
    if (!list.length) return '';
    const each = Math.max(600, Math.min(perReport, Math.floor(total / list.length)));
    const clip = (t) => { const x = String(t).trim(); return x.length > each ? `${x.slice(0, Math.round(each * 0.8))}\n[…]\n${x.slice(-Math.round(each * 0.2))}` : x; };
    return `${REPORTS_HEAD}\n\n${list.map(r => `### ${r.name}\n${clip(r.answer)}`).join('\n\n')}`;
}
// Puts the block on the newest hand-off note and takes it off older ones.
function attachTeamReports(messages, reports, opts) {
    const block = teamReportsBlock(reports, opts);
    if (!block || !Array.isArray(messages)) return messages;
    const isNote = (m) => m && m.role === 'system' && typeof m.content === 'string' && m.content.startsWith('[CONTEXT HAND-OFF');
    let last = -1;
    messages.forEach((m, i) => { if (isNote(m)) last = i; });
    if (last < 0) return messages;
    return messages.map((m, i) => {
        if (!isNote(m)) return m;
        const at = m.content.indexOf(`\n\n${REPORTS_HEAD}`);
        const base = at >= 0 ? m.content.slice(0, at) : m.content;
        return i === last ? { ...m, content: `${base}\n\n${block}` } : (at >= 0 ? { ...m, content: base } : m);
    });
}

module.exports = {
    callsMade, teamReportsBlock, attachTeamReports, HANDOFF_PROMPT, planContextHandoff, applyContextHandoff, cutBigResult, condenseOldBigResults, BIG_READ_TOOLS, focusExcerpt, condenseWebResult, condenseOldWebResults, terms, WEB_NAMES };
