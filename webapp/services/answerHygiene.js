// Removes a PROCESS preamble from the start of a finished answer: the
// sentence a model writes between its last tool round and the answer itself —
// "I have all the data. Let me compile the comparison." / "All three reports
// have arrived. I will now compile the final answer…" / "I know the answer to
// this classic literary question." Measured on the 27B lead: 5 of 11 test
// answers opened like that, and the prompt rule against it (system prompt AND
// the latest user message) still left 2 of 5 tool-using answers with one.
//
// Deliberately narrow: only WHOLE leading sentences that match PROCESS are
// removed, each at most 200 characters, at most 400 in total, and only when a
// substantive answer follows. A normal lead-in ("Here is the comparison:"),
// an answer that happens to start with "I" ("I recommend Go for…") and
// anything inside the answer body are never touched.

const LEAD_IN = '(?:(?:great|perfect|excellent|okay|ok|alright|good|done|right)[,!.]?\\s+)?';
const PROCESS_SENTENCES = [
    // "I have all the data", "I now have the pricing for all three", "I've gathered everything"
    /^(?:now,? )?i(?: now)?(?:'ve| have)(?: now)? (?:all|everything|enough|the|what|verified|confirmed|current|complete|full|up-to-date|official|comprehensive|detailed|sufficient|solid|thorough|reliable|relevant|accurate|clear|good|plenty of|multiple|several|\w+ed\b)\b.{0,90}\b(?:data|information|info|results?|reports?|details|numbers|facts|figures|pricing|prices|versions|sources|findings|answers?|everything|need(?:ed)?|items|news|updates|articles)\b.{0,80}$/i,
    /^i(?:'ve| have) (?:now )?(?:got|gathered|collected|compiled|received)\b.{0,120}$/i,
    /^now (?:that )?i(?:'ve| have) (?:all|everything|enough|the|got)\b.{0,120}$/i,
    // "All three reports have arrived", "The verification jobs have completed"
    /^(?:all|both)(?: (?:three|two|four|five|\d+))?(?: of)?(?: the| my)?(?: \w+){0,2} (?:reports?|results?|jobs?|lookups?|searches|research|data)\b.{0,40}?\b(?:(?:arrived|completed|complete|finished|done|landed|returned|ready|came back|come back)\b.{0,60}|(?:in|back)[.!;:]?)$/i,
    /^the(?: \w+){0,3} (?:jobs?|reports?|results?|research|searches|lookups?|background work)\b.{0,30}?\b(?:(?:have|has|are|is)\b.{0,15}?\b)?(?:(?:arrived|completed|complete|finished|done|landed|returned|ready|came back|come back)\b.{0,60}|(?:in|back)[.!;:]?)$/i,
    // "All three runtimes have been researched", "Everything has been checked"
    /^(?:all|both|each|everything|every \w+)(?: (?:three|two|four|five|\d+))?(?: of)?(?: the)?(?: \w+){0,2} (?:have|has) (?:now )?been (?:researched|checked|looked up|verified|gathered|collected|covered|found|confirmed)\b.{0,60}$/i,
    // "...the benchmarks are still running"
    /^.{0,120}\b(?:jobs?|reports?|benchmarks?|results?|research|searches|lookups?)\b.{0,20}\b(?:is|are) still (?:running|in progress|pending|coming)\b.{0,80}$/i,
    // "Let me compile the comparison", "I'll now put together the final answer", "Now I will write it up"
    // — only when the object is the answer itself, never "I'll create a chart"
    /^(?:now,? )?(?:let me|i'll|i will|i'm going to|i am going to|time to)(?: now)? (?:compile|put together|write(?: up)?|summari[sz]e|present|format|assemble|draft|organi[sz]e|combine|pull together|lay out)\b.{0,70}\b(?:answer|comparison|summary|table|response|results|findings|overview|everything|it all|it|this|them|release notes|report|data|items|points|key points|highlights|news(?: items)?|list)\b.{0,60}$/i,
    // A reaction to a runtime note: "The system indicates that the Node.js research is already done…"
    /^the system (?:indicates|says|reports|shows|notes|tells me)\b.{0,140}$/i,
    // "Based on the research completed by my assistant:" — a lead-in that only names the process
    /^based on (?:the|my|all the|all of the) (?:research|results?|reports?|findings|lookups?|jobs?|work|data)\b.{0,50}\b(?:assistant|jobs?|workers?|reports?|lookups?|searches|research)[.:]?$/i,
    // "Let me proceed." / "Let me proceed with the answer."
    /^(?:now,? )?let me (?:proceed|continue|get started|begin)(?: (?:with|to) (?:the|my|an) (?:answer|response|summary|comparison|write-up))?[.!:]?$/i,
    // "The calculation is complete." / "The search is done."
    /^the (?:calculation|computation|search|lookup|analysis|research|check|conversion)s? (?:is|are|was|were|has been|have been) (?:now )?(?:complete|completed|done|finished|ready)[.!]?$/i,
    // "I know the answer to this classic question"
    /^i know (?:the answer|this one)\b.{0,90}$/i,
];
const LEAD_IN_RE = new RegExp(`^${LEAD_IN}`, 'i');
const SOLO_INTERJECTION = /^(?:great|perfect|excellent|okay|ok|alright|good|done|right)[!.]?$/i;

function isProcessSentence(sentence) {
    const s = String(sentence || '').trim().replace(/\*\*/g, '');
    if (!s || s.length > 200) return false;
    const body = s.replace(LEAD_IN_RE, '');
    return PROCESS_SENTENCES.some(re => re.test(body));
}
const isInterjection = (sentence) => SOLO_INTERJECTION.test(String(sentence || '').trim().replace(/\*\*/g, ''));

// `text` is the ANSWER segment only (after the last tool call). Returns
// { text, removed } — `removed` is the stripped preamble ('' when none).
function stripProcessPreamble(text, { maxRemoved = 400, minRemaining = 40 } = {}) {
    const src = String(text || '');
    const lead = (src.match(/^\s*/) || [''])[0];
    let rest = src.slice(lead.length);
    let removed = '';
    // A lone "Done." / "Perfect!" is kept unless a real process sentence
    // follows it: for "create the file", "Done." is part of the answer.
    let pending = '';
    let pendingRest = null;
    for (let guard = 0; guard < 5; guard++) {
        // The next clause ends at . ! ? : or ; followed by whitespace, or at
        // a line break — a preamble never spans a paragraph.
        const m = rest.match(/^([^\n]*?[.!?:;])(?=\s|$)|^([^\n]+)(?=\n)/);
        if (!m) break;
        const sentence = m[1] || m[2];
        const next = rest.slice(sentence.length).replace(/^\s+/, '');
        if (!pending && !removed && isInterjection(sentence)) {
            pending = sentence.trim();
            pendingRest = rest;
            rest = next;
            continue;
        }
        if (!isProcessSentence(sentence)) break;
        if (removed.length + pending.length + sentence.length > maxRemoved) break;
        if (next.replace(/\s+/g, ' ').length < minRemaining) break;
        removed += (removed ? ' ' : '') + (pending ? `${pending} ` : '') + sentence.trim();
        pending = '';
        pendingRest = null;
        rest = next;
    }
    if (pending) rest = pendingRest;
    if (!removed) return { text: src, removed: '' };
    return { text: lead + rest, removed };
}

// Links in an answer that point at a file no tool delivered this turn.
// A model whose download / publish step FAILED still wrote "Here's your
// download link: [x.mp4](/workspace/artifacts/x.mp4)" (measured: the
// make_downloadable error was in its context, the file never existed). Only
// a link is judged, never prose, and only when it is plainly undelivered:
// a /workspace path (never a working URL in the chat) or a link whose file
// name a FAILED tool call this turn was working on. A name that a tool did
// deliver as an artifact this turn is never flagged.
const FILE_LINK_RE = /\]\(\s*<?((?:\/workspace\/|sandbox:\/|\/api\/tool-artifacts\/|\.?\/?artifacts\/)[^)>\s]+)>?\s*\)/gi;

function linkBaseName(target) {
    let t = String(target || '').split(/[?#]/)[0];
    try { t = decodeURIComponent(t); } catch (_) { /* keep raw */ }
    return t.split('/').filter(Boolean).pop() || '';
}

function findUndeliveredFileLinks(answer, chips) {
    const text = String(answer || '');
    const list = Array.isArray(chips) ? chips : [];
    const delivered = new Set();
    for (const c of list) {
        for (const a of (c && Array.isArray(c.artifacts) ? c.artifacts : [])) {
            if (a && a.name) delivered.add(String(a.name).toLowerCase());
        }
    }
    const failed = list.filter(c => c && c.status === 'failed' && !c.refusal);
    const out = [];
    const seen = new Set();
    let m;
    FILE_LINK_RE.lastIndex = 0;
    while ((m = FILE_LINK_RE.exec(text))) {
        const target = m[1];
        const name = linkBaseName(target);
        const key = name.toLowerCase();
        if (!name || seen.has(key) || delivered.has(key)) continue;
        seen.add(key);
        const failedTool = failed.find(c => {
            const hay = (JSON.stringify(c.args || {}) + ' ' + (c.error || '')).toLowerCase();
            return hay.includes(key);
        });
        const unclickable = /^(\/workspace\/|sandbox:)/i.test(target);
        if (failedTool || unclickable) {
            out.push({
                target,
                name,
                failedTool: failedTool ? failedTool.label : null,
                error: failedTool ? String(failedTool.error || '').slice(0, 200) : null,
            });
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Repeated text in a finished turn
// ---------------------------------------------------------------------------
// Seen in a real turn: one status paragraph ("The script shows 39 payloads…
// Let me now search differently…") written about twenty times across the
// rounds, glued together with no line breaks, and then the final answer
// written three times in slightly different words. The per-round guards cut a
// loop while it streams but leave what was already written; this pass runs
// once, when the turn is over, on the whole text.

const norm = (s) => String(s || '').toLowerCase().replace(/[`*_#>|~\-]+/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter(w => w.length > 2 || /\d/.test(w)));
function jaccard(a, b) { if (!a.size || !b.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / (a.size + b.size - n); }

/** Paragraph-like units; code fences stay whole; a sentence glued to the next ("…them.The script") is split. */
function unitsOf(text) {
    const out = [];
    const parts = String(text || '').split(/(```[\s\S]*?(?:```|$))/);
    for (const part of parts) {
        if (!part) continue;
        if (part.startsWith('```')) { out.push({ text: part.trim(), code: true }); continue; }
        for (const para of part.split(/\n{2,}/)) {
            if (!para.trim()) continue;
            // Lists and tables are kept as one unit.
            if (/^\s*(?:[-*+]|\d+[.)]|\|)/m.test(para) && para.includes('\n')) { for (const p of para.split(/(?<=[a-z0-9)\]*`"'][.!?:])(?=[A-Z][a-z]+ [a-z])/)) if (p.trim()) out.push({ text: p.trim() }); continue; }
            for (const p of para.split(/(?<=[a-z0-9)\]*`"'][.!?:])(?=[A-Z][a-z']+ [a-zA-Z])/)) if (p.trim()) out.push({ text: p.trim() });
        }
    }
    return out;
}

/** Drop units already written earlier in the turn (`seen` is shared across segments). */
function dropRepeats(text, seen, { minChars = 60 } = {}) {
    const kept = [];
    let removed = 0;
    for (const u of unitsOf(text)) {
        const key = norm(u.text);
        if (key.length >= minChars) {
            if (seen.has(key)) { removed += u.text.length; continue; }
            seen.add(key);
        }
        kept.push(u.text);
    }
    return { text: kept.join('\n\n'), removed };
}

/**
 * An answer written more than once: when the tail of the text is a re-statement
 * of what came before it (most of its units closely match earlier units), the
 * LAST version is kept — it is the one the model settled on.
 */
function keepLastRestatement(text, { minUnits = 3, minChars = 400 } = {}) {
    let units = unitsOf(text);
    let dropped = 0;
    for (let pass = 0; pass < 3; pass++) {
        if (units.length < minUnits * 2) break;
        const sets = units.map(u => words(u.text));
        let cut = -1;
        // The latest start j whose tail [j..] mostly repeats [0..j).
        for (let j = units.length - minUnits; j >= minUnits; j--) {
            const tail = units.slice(j);
            const tailChars = tail.reduce((a, u) => a + u.text.length, 0);
            if (tailChars < minChars) continue;
            let hit = 0, big = 0, inOrder = 0, lastAt = -1, hitChars = 0, bigChars = 0;
            for (let k = j; k < units.length; k++) {
                if (units[k].text.length < 40) continue;
                big += 1; bigChars += units[k].text.length;
                for (let e = 0; e < j; e++) {
                    if (units[e].text.length >= 40 && jaccard(sets[k], sets[e]) >= 0.8) { hit += 1; hitChars += units[k].text.length; if (e >= lastAt) inOrder += 1; lastAt = e; break; }
                }
            }
            // Most of the tail (by length) matches earlier units, in the same
            // order — a version written again, not a list of similar items.
            if (big >= minUnits && hit >= 2 && hitChars / bigChars >= 0.6 && inOrder >= hit * 0.8) cut = j; else if (cut >= 0) break;
        }
        if (cut < 0) break;
        // Start of the earlier version = the first earlier unit that the tail's units match.
        const tailSets = sets.slice(cut);
        let first = cut;
        for (let e = 0; e < cut; e++) { if (units[e].text.length >= 40 && tailSets.some(t => jaccard(t, sets[e]) >= 0.8)) { first = e; break; } }
        // The earlier version's own lead-in ("Here's the full picture:") goes with it.
        while (first > 0 && units[first - 1].text.length < 140 && /[:—-]\s*$|^#{1,4}\s/.test(units[first - 1].text)) first -= 1;
        const gone = units.slice(first, cut);
        dropped += gone.reduce((a, u) => a + u.text.length, 0);
        units = [...units.slice(0, first), ...units.slice(cut)];
    }
    return { text: dropped ? units.map(u => u.text).join('\n\n') : String(text || ''), removed: dropped };
}

/**
 * Tidy a finished turn. `offsets` = the content offsets of its tool calls
 * (narration before each, the answer after the last). Returns the new text,
 * the same offsets mapped onto it, and how much was removed.
 */
function tidyTurnText(full, offsets = [], { minRemoved = 200 } = {}) {
    const text = String(full || '');
    const cuts = [...new Set((Array.isArray(offsets) ? offsets : []).filter(Number.isFinite).map(o => Math.max(0, Math.min(text.length, Math.floor(o)))))].sort((a, b) => a - b);
    const seen = new Set();
    const map = new Map();
    let out = '', prev = 0, removed = 0;
    for (const c of cuts) {
        const seg = text.slice(prev, c);
        const r = seg.trim() ? dropRepeats(seg, seen) : { text: '', removed: 0 };
        removed += r.removed;
        if (r.text) out += (out && !out.endsWith('\n') ? '\n\n' : '') + r.text + '\n\n';
        map.set(c, out.length);
        prev = c;
    }
    const answerRaw = text.slice(prev);
    const a1 = keepLastRestatement(answerRaw);
    const a2 = dropRepeats(a1.text, new Set(), { minChars: 80 });
    removed += a1.removed + a2.removed;
    if (removed < minRemoved) return { text, offsets: new Map(cuts.map(c => [c, c])), removed: 0, answerStart: prev };
    const answerStart = out.length;
    return { text: out + a2.text.replace(/^\s+/, ''), offsets: map, removed, answerStart };
}

/** The same clean-up for a reasoning trace (no offsets). */
function tidyReasoning(text) {
    const r = dropRepeats(String(text || ''), new Set(), { minChars: 60 });
    return r.removed >= 200 ? r.text : String(text || '');
}

// ── Values cut short ─────────────────────────────────────────────────────────
// A heavily compressed model can end its turn in the middle of copying a long
// value: "sha256 of hello, just the hash" came back as "`2cf24dba5fb0a30e26e83"
// in 10 of 24 runs, and the engine reported a normal stop. A short hash reads
// as a whole one, so the answer is silently wrong.

// A generated-looking run: long, letters and digits mixed, no path or URL.
const OPAQUE_RE = /[A-Za-z0-9_+-]{20,}={0,2}/g;
function opaqueValues(text) {
    const out = new Set();
    for (const v of String(text || '').match(OPAQUE_RE) || []) {
        // Letters and digits run into each other; "desktop-client-for-windows-2026"
        // is words and a year.
        const switches = (v.match(/[A-Za-z](?=\d)|\d(?=[A-Za-z])/g) || []).length;
        if (switches >= 4) out.add(v);
    }
    return [...out];
}

/** Does a round's (short) tool output hold a value the answer will have to copy exactly? */
function holdsLongValue(texts, maxChars = 4000) {
    return texts.some((t) => typeof t === 'string' && t.length <= maxChars && opaqueValues(t).length > 0);
}

/**
 * The missing end of a value the answer stops inside of, taken from this turn's
 * own sources (tool results, the user's message). Returns {append, value} or
 * null. Only for an answer that ends mid-value: an unclosed code span, or a
 * clear prefix of exactly one known value. A short commit id is left alone.
 */
function completeCutValue(answer, sources) {
    const text = String(answer || '').replace(/\s+$/, '');
    if (!text) return null;
    const fenced = (text.match(/^[ \t]*```/gm) || []).length % 2 === 1;
    const lastLine = text.slice(text.lastIndexOf('\n') + 1);
    const inline = !fenced && (lastLine.match(/`/g) || []).length % 2 === 1;
    const open = fenced || inline;
    const tail = (/[A-Za-z0-9_+-]*={0,2}$/.exec(text) || [''])[0];
    if (!open && tail.length < 8) return null;
    const before = text.slice(0, text.length - tail.length);
    // Nothing of the value written yet: only straight after the opening mark.
    if (!tail && !(inline ? /`$/.test(before) : /```[a-z]*$/i.test(before))) return null;
    const known = [...new Set(sources.flatMap(opaqueValues))];
    if (known.includes(tail)) return null;
    const hits = known.filter((v) => v.length > tail.length && v.startsWith(tail) && !before.includes(v));
    if (hits.length !== 1) return null;
    const value = hits[0];
    // "fixed in d6461ea": the usual short form of a 40-character commit id.
    if (!open && /^[0-9a-f]{40}$/.test(value) && tail.length <= 12) return null;
    const lead = tail || inline ? '' : '\n';
    return { append: lead + value.slice(tail.length) + (inline ? '`' : fenced ? '\n```' : ''), value };
}

module.exports = { tidyTurnText, tidyReasoning, keepLastRestatement, dropRepeats, unitsOf, stripProcessPreamble, isProcessSentence, findUndeliveredFileLinks, opaqueValues, holdsLongValue, completeCutValue };
