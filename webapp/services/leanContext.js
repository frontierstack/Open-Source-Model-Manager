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

module.exports = { focusExcerpt, condenseWebResult, condenseOldWebResults, terms, WEB_NAMES };
