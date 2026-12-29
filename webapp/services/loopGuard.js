// Loop-guard primitives for /api/chat/stream.
//
// The chat stream's tool loop already carries a family of SHAPE-specific
// guards (identical-args repeat, re-read cap, resolve-thrash, unproductive
// and stalled outcomes, runner-wrapper …). Every one of them is keyed on
// something about the call — its fingerprint, its path, its outcome
// signature — so a loop whose calls keep CHANGING in the keyed dimension
// escapes all of them and ran to MAX_TOOL_ITERATIONS. The live cases were
// always the same shape: the model tries a new variant every round (a new
// path, a new URL, a new script) and every variant FAILS or returns nothing —
// each failure text differs, so no signature repeats, so nothing fires for
// 50 rounds.
//
// This module adds the shape-AGNOSTIC layer:
//
//   - canonicalArgs()        fingerprints that survive key-order / whitespace
//                            differences in the model's JSON.
//   - makeProgressLedger()   "did this turn learn anything recently?" — a
//                            weighted count of consecutive calls that produced
//                            no NEW information (failed, empty, byte-identical
//                            to an earlier result, or refused by a guard).
//                            Advisory → checkpoint → synthesis thresholds.
//   - makeRepetitionDetector / makeReasoningLoopDetector /
//     makeContentLoopDetector — verbatim-repetition detection over a streamed
//                            buffer, incl. a GLOBAL recurrence check (the tail
//                            re-uses sentences from earlier in the same round)
//                            that the tail-only checks could not see, and a
//                            cut offset so a looping CONTENT stream can be
//                            rewound to where the repetition began.
//
// Everything here is pure (no I/O, no server state) so it can be unit-tested
// on its own; server.js owns the wiring and the messages to the model.

'use strict';

// ---------------------------------------------------------------------------
// Canonical tool-call arguments
// ---------------------------------------------------------------------------

function stableStringify(v) {
    if (v === null || typeof v !== 'object') {
        // JSON.stringify(undefined) is undefined; inside arrays JSON maps it to
        // null — mirror that so the output is always a string.
        const s = JSON.stringify(v);
        return s === undefined ? 'null' : s;
    }
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    const keys = Object.keys(v).filter(k => v[k] !== undefined).sort();
    return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}

/**
 * Canonical form of a tool call's `arguments` JSON string: keys sorted, no
 * insignificant whitespace. Two calls that differ only in key order or
 * formatting fingerprint identically (the fp-keyed guards used the raw string,
 * so `{"path":"a"}` and `{ "path": "a" }` were two different calls). Unparseable
 * input is returned trimmed, unchanged in meaning.
 */
function canonicalArgs(raw) {
    if (raw == null) return '';
    const s = String(raw).trim();
    if (!s) return '';
    try { return stableStringify(JSON.parse(s)); } catch (_) { return s; }
}

// Bigram-Dice similarity of two argument strings (0..1). Used to tell a model
// RETRYING VARIANTS of one thing (a garbled path re-typed five ways — high
// similarity) from a model trying genuinely DIFFERENT things (six distinct
// grep patterns — low similarity): the former is flailing after three empty
// results, the latter is an audit reporting negatives and deserves a longer
// leash.
function argsSimilarity(a, b) {
    const s1 = String(a || ''), s2 = String(b || '');
    if (s1 === s2) return 1;
    if (s1.length < 2 || s2.length < 2) return 0;
    const grams = (s) => { const m = new Map(); for (let i = 0; i + 1 < s.length; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
    const g1 = grams(s1), g2 = grams(s2);
    let inter = 0;
    for (const [g, c] of g1) if (g2.has(g)) inter += Math.min(c, g2.get(g));
    return (2 * inter) / ((s1.length - 1) + (s2.length - 1));
}

/**
 * Similarity of two CANONICAL argument strings computed over the values that
 * DIFFER between them. Two grep calls share `directory` and `regex` and differ
 * only in `pattern`; comparing the whole strings would make every pair look
 * ~95% alike, so only the differing values are compared. Unparseable input
 * falls back to whole-string similarity; identical args score 1.
 */
function argsDiffSimilarity(aCanon, bCanon) {
    const a = String(aCanon || ''), b = String(bCanon || '');
    if (a === b) return 1;
    let ao, bo;
    try { ao = JSON.parse(a); bo = JSON.parse(b); } catch (_) { return argsSimilarity(a, b); }
    if (!ao || !bo || typeof ao !== 'object' || typeof bo !== 'object' || Array.isArray(ao) || Array.isArray(bo)) {
        return argsSimilarity(a, b);
    }
    const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
    const da = [], db = [];
    for (const k of [...keys].sort()) {
        const va = ao[k] === undefined ? '' : stableStringify(ao[k]);
        const vb = bo[k] === undefined ? '' : stableStringify(bo[k]);
        if (va !== vb) { da.push(va); db.push(vb); }
    }
    if (!da.length) return 1;
    return argsSimilarity(da.join('\n'), db.join('\n'));
}

/** True when EVERY pair in `list` (canonical arg strings) is below `threshold`. */
function allPairsDissimilar(list, threshold = 0.6) {
    for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
            if (argsDiffSimilarity(list[i], list[j]) >= threshold) return false;
        }
    }
    return list.length > 1;
}

// ---------------------------------------------------------------------------
// Progress ledger
// ---------------------------------------------------------------------------

function envInt(name, dflt) {
    const v = parseInt(process.env[name], 10);
    return Number.isFinite(v) && v >= 0 ? v : dflt;
}
function envFloat(name, dflt) {
    const v = parseFloat(process.env[name]);
    return Number.isFinite(v) ? v : dflt;
}

// Points per non-progress call. A refusal (the model re-issued something a
// guard already flagged) and a byte-identical repeat of an earlier result
// (nothing new could possibly have been learned) weigh double; a fresh
// attempt that merely failed or came back empty weighs one — a model working
// through a list of lookups that legitimately come back negative should not
// hit the checkpoint as fast as one ignoring the guards.
const WEIGHT_FRESH = 1;
const WEIGHT_REPEAT = 2;
const WEIGHT_REFUSED = 2;

/**
 * Turn-scoped progress ledger.
 *
 * "Progress" = a call that succeeded, returned a non-empty result, AND whose
 * result bytes have not been seen earlier in this turn. Everything else is
 * non-progress and accumulates weighted points; any progress call resets the
 * streak. The caller reads `shouldAdvise()` (attach a warning to the tool
 * result, non-blocking) and `shouldCheckpoint()` (restate the task; the
 * second checkpoint-level hit forces synthesis), then `reset()` after acting.
 *
 * The byte-identical test uses the FULL result hash on purpose (not the
 * VOLATILE-stripped outcome signature): stripping echoed fields makes a
 * download of ten different URLs look like ten identical receipts — fine for
 * an "unproductive" check that also requires the outcome to be empty, wrong
 * for a progress test, which must stay conservative.
 */
function makeProgressLedger(opts = {}) {
    const adviseAfter = opts.adviseAfter ?? envInt('LOOP_STAGNATION_ADVISE', 5);
    const checkpointAfter = opts.checkpointAfter ?? envInt('LOOP_STAGNATION_CHECKPOINT', 8);
    const seenResults = new Set();
    let stale = 0;          // weighted points since the last progress call
    let staleCalls = 0;     // raw number of calls since the last progress call
    let totalCalls = 0;     // executed + refused, whole turn
    let progressCalls = 0;
    let resets = 0;
    let lastAdviseAt = -1;  // staleCalls value at the last advisory
    let tally = freshTally();

    function freshTally() {
        return { failed: 0, empty: 0, repeated: 0, refused: 0, byTool: new Map() };
    }
    function bump(kind, toolName, weight) {
        stale += weight;
        staleCalls++;
        tally[kind]++;
        const t = tally.byTool.get(toolName) || { failed: 0, empty: 0, repeated: 0, refused: 0, total: 0 };
        t[kind]++;
        t.total++;
        tally.byTool.set(toolName, t);
    }

    return {
        get adviseAfter() { return adviseAfter; },
        get checkpointAfter() { return checkpointAfter; },
        get stale() { return stale; },
        get staleCalls() { return staleCalls; },
        get totalCalls() { return totalCalls; },
        get progressCalls() { return progressCalls; },
        get resets() { return resets; },

        /**
         * Record an EXECUTED call. Returns { progress, kind } where kind is
         * 'progress' | 'failed' | 'empty' | 'repeated'.
         */
        record({ toolName, resultHash, failed, empty, edit }) {
            totalCalls++;
            const name = toolName || 'tool';
            // `edit`: what a successful edit changed. Its receipt is the same every
            // time ("Replaced 1 occurrences"), so eight edits read as going in circles.
            const hash = String(resultHash || '') + (edit && resultHash ? '|' + edit : '');
            const seen = hash ? seenResults.has(hash) : false;
            if (hash) seenResults.add(hash);
            if (failed) { bump('failed', name, seen ? WEIGHT_REPEAT : WEIGHT_FRESH); return { progress: false, kind: 'failed' }; }
            if (empty) { bump('empty', name, seen ? WEIGHT_REPEAT : WEIGHT_FRESH); return { progress: false, kind: 'empty' }; }
            if (seen) { bump('repeated', name, WEIGHT_REPEAT); return { progress: false, kind: 'repeated' }; }
            stale = 0;
            staleCalls = 0;
            lastAdviseAt = -1;
            tally = freshTally();
            progressCalls++;
            return { progress: true, kind: 'progress' };
        },

        /** Record a call a guard REFUSED to run (nudge, quarantine, prohibition). */
        noteRefused(toolName) {
            totalCalls++;
            bump('refused', toolName || 'tool', WEIGHT_REFUSED);
        },

        /**
         * Advisory cadence: first at `adviseAfter` non-progress calls, then
         * every other call, so a stagnating turn is warned repeatedly but
         * the tool results are not spammed on every call.
         */
        shouldAdvise() {
            if (staleCalls < adviseAfter) return false;
            if (lastAdviseAt < 0) return true;
            return staleCalls - lastAdviseAt >= 2;
        },
        markAdvised() { lastAdviseAt = staleCalls; },

        shouldCheckpoint() { return stale >= checkpointAfter; },

        /** After a checkpoint: fresh streak, memory of results kept. */
        reset() {
            stale = 0;
            staleCalls = 0;
            lastAdviseAt = -1;
            tally = freshTally();
            resets++;
        },

        /** Snapshot of the current non-progress streak for messages/logs. */
        summary() {
            const parts = [];
            if (tally.failed) parts.push(`${tally.failed} failed`);
            if (tally.empty) parts.push(`${tally.empty} returned nothing`);
            if (tally.repeated) parts.push(`${tally.repeated} repeated an earlier result byte-for-byte`);
            if (tally.refused) parts.push(`${tally.refused} refused by the loop guard`);
            const byTool = [...tally.byTool.entries()]
                .sort((a, b) => b[1].total - a[1].total)
                .map(([n, t]) => `${n}×${t.total}`);
            return {
                staleCalls,
                stale,
                text: parts.join(', ') || 'no new information',
                byToolText: byTool.join(', '),
                worstTool: byTool.length ? [...tally.byTool.entries()].sort((a, b) => b[1].total - a[1].total)[0][0] : null,
            };
        },
    };
}

// ---------------------------------------------------------------------------
// Cross-round narration repetition
// ---------------------------------------------------------------------------
// The content-loop detector above works INSIDE one round: it sees the answer
// repeat within a single generation. A tool-using turn has another axis: the
// one-paragraph status line the model writes BEFORE each tool call. Live
// (2026-09-09, "what's in the new tech policy"): the model wrote "I have the
// full parent policy (524.0). The 524.0G guidelines page is a separate
// document that isn't directly indexed. Let me try the exact URL pattern one
// more time." on ELEVEN consecutive rounds, verbatim, each followed by a
// search whose results the ledger scored as fresh bytes. Nothing keyed on the
// call could see it — the model itself was announcing that it had no new
// plan, and that announcement is the signal.
//
// makeNarrationTracker() is fed each round's narration (the text between the
// previous tool results and this round's tool calls). A near-verbatim repeat
// of the previous round's narration (char-bigram Dice ≥ NARRATION_DUP_SIM
// after markdown/punctuation normalization) is a `duplicate`; `repeats` counts
// how many rounds in a row have now said the same thing (1 = fresh). The
// caller hides duplicates from the transcript, advises the model at
// NARRATION_REPEAT_ADVISE and spends the shared checkpoint at
// NARRATION_REPEAT_CHECKPOINT. Narrations under NARRATION_MIN_CHARS ("Done.")
// are ignored — a short repeated status line is normal and harmless.
const NARRATION_MIN_CHARS = envInt('NARRATION_MIN_CHARS', 24);
const NARRATION_DUP_SIM = envFloat('NARRATION_DUP_SIM', 0.9);
const NARRATION_REPEAT_ADVISE = envInt('NARRATION_REPEAT_ADVISE', 3);
const NARRATION_REPEAT_CHECKPOINT = envInt('NARRATION_REPEAT_CHECKPOINT', 5);

function normalizeNarration(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')   // markdown links → their label
        .replace(/[`*_~#>|]+/g, ' ')                // markdown decoration
        .replace(/[^\p{L}\p{N}\s./:-]/gu, ' ')      // punctuation (keep url-ish chars)
        .replace(/\s+/g, ' ')
        .trim();
}

function makeNarrationTracker(opts = {}) {
    const minChars = opts.minChars ?? NARRATION_MIN_CHARS;
    const dupSim = opts.dupSim ?? NARRATION_DUP_SIM;
    let prev = null;
    let streak = 0;        // consecutive duplicates so far (0 = the current one is fresh)
    let totalDuplicates = 0;
    return {
        get repeats() { return streak + 1; },
        get totalDuplicates() { return totalDuplicates; },
        /** Feed one round's narration. Returns { duplicate, similarity, repeats, totalDuplicates }. */
        note(text) {
            const norm = normalizeNarration(text);
            if (norm.length < minChars) {
                prev = null; streak = 0;
                return { duplicate: false, similarity: 0, repeats: 1, totalDuplicates };
            }
            const similarity = prev ? (norm === prev ? 1 : argsSimilarity(prev, norm)) : 0;
            const duplicate = !!prev && similarity >= dupSim;
            streak = duplicate ? streak + 1 : 0;
            if (duplicate) totalDuplicates++;
            prev = norm;
            return { duplicate, similarity, repeats: streak + 1, totalDuplicates };
        },
        /** After a checkpoint: give the model a fresh run before the next escalation. */
        resetStreak() { streak = 0; },
    };
}

// ---------------------------------------------------------------------------
// Prior-answer repeat (cross-TURN)
// ---------------------------------------------------------------------------
// Every detector above compares the model with itself WITHIN a turn. Live
// (2026-09-22): a follow-up question ("should I lower it to 5%?") was answered
// with the PREVIOUS turn's whole message — narration and all — regenerated
// nearly verbatim, three turns in a row (turns 3 and 4 byte-identical 694-token
// samples at temperature 0.7: once the model is copying from its own context
// the distribution is peaked enough to be deterministic). Nothing looked at
// the earlier assistant messages, so the copy streamed to the end, the drain
// asked for revisions ("NO CHANGES"), and it was saved and re-sent as history,
// making the next turn's copy MORE likely. This detector compares the text the
// model is producing now with every earlier assistant message of the
// conversation: the new text is split into consecutive PRIOR_ANSWER_WINDOW-char
// windows (after markdown/punctuation normalization) and a window is "copied"
// when it appears verbatim inside one earlier message. Two or more windows with
// PRIOR_ANSWER_COVERAGE of them copied from ONE message is a repeat. A
// legitimately re-quoted table plus new prose stays below the coverage bar,
// and the caller exempts asks that literally request a repeat
// (userAsksForRepeat). `check` throttles itself to every
// PRIOR_ANSWER_STEP normalized chars of growth so it is cheap to call per delta.
const PRIOR_ANSWER_WINDOW = envInt('PRIOR_ANSWER_WINDOW', 240);
const PRIOR_ANSWER_MIN_CHARS = envInt('PRIOR_ANSWER_MIN_CHARS', 520);
const PRIOR_ANSWER_COVERAGE = envFloat('PRIOR_ANSWER_COVERAGE', 0.66);
const PRIOR_ANSWER_STEP = envInt('PRIOR_ANSWER_STEP', 160);
const REPEAT_ASK_RE = /\b(again|repeat|re-?send|re-?post|re-?print|once more|verbatim|word for word|same (?:answer|table|reply|response|thing|text)|show (?:me )?(?:that|it|this|the [\w\s-]{0,24}) again|copy (?:that|it|this|the))\b/i;

function userAsksForRepeat(text) {
    return REPEAT_ASK_RE.test(String(text || ''));
}

function priorAnswerRepeat(text, priorNorms, opts = {}) {
    const window = opts.window ?? PRIOR_ANSWER_WINDOW;
    const minChars = opts.minChars ?? PRIOR_ANSWER_MIN_CHARS;
    const coverage = opts.coverage ?? PRIOR_ANSWER_COVERAGE;
    const norm = normalizeNarration(text);
    if (norm.length < minChars) return null;
    const windows = [];
    for (let i = 0; i + window <= norm.length; i += window) windows.push(norm.slice(i, i + window));
    if (windows.length < 2) return null;
    // Which earlier messages hold a window never changes, so a streamed reply
    // (checked every PRIOR_ANSWER_STEP chars) searches each window once.
    const cache = opts.windowCache || new Map();
    const held = windows.map((w) => {
        let h = cache.get(w);
        if (!h) { h = (priorNorms || []).map(p => !!p && p.includes(w)); cache.set(w, h); }
        return h;
    });
    let best = null;
    (priorNorms || []).forEach((p, idx) => {
        if (!p || p.length < window * 2) return;
        let hits = 0, trailing = 0;
        for (const h of held) {
            if (h[idx]) { hits++; trailing++; } else trailing = 0;
        }
        const cov = hits / windows.length;
        // The opener usually varies ("I have the full CSV…" vs "I have the full
        // CSV in front of me…"), so the first window misses; require the copy
        // to be CURRENT (the last two windows both copied) plus overall
        // coverage, and the detector fires around the third window instead
        // of waiting for the whole reply.
        if (cov >= coverage && trailing >= 2 && (!best || cov > best.coverage)) best = { priorIndex: idx, coverage: cov, windows: windows.length, hits };
    });
    // A reply stitched from SEVERAL earlier answers (one turn's opening
    // narration + another turn's answer) is just as much a copy, but no
    // single message reaches the bar — measured 2026-10-05: a correction turn
    // replayed turn 3's narration and turn 5's answer word for word, 1/2
    // windows each, and the user got the old chart summary a third time.
    // So also count a window as copied when ANY earlier message holds it.
    if (!best) {
        const pool = (priorNorms || []).filter(p => p && p.length >= window);
        if (pool.length > 1) {
            let hits = 0, trailing = 0;
            for (const h of held) {
                if (h.some(Boolean)) { hits++; trailing++; } else trailing = 0;
            }
            const cov = hits / windows.length;
            if (cov >= coverage && trailing >= 2) best = { priorIndex: -1, coverage: cov, windows: windows.length, hits, stitched: true };
        }
    }
    if (!best) return null;
    return {
        ...best,
        chars: text.length,
        reason: `${Math.round(best.coverage * 100)}% of the reply so far (${best.hits}/${best.windows} ${window}-char windows) is copied verbatim from ${best.stitched ? 'earlier assistant messages' : 'an earlier assistant message'}`,
    };
}

function makePriorAnswerDetector(priorTexts, opts = {}) {
    const priorNorms = (priorTexts || []).map(t => normalizeNarration(t)).filter(Boolean);
    const step = opts.step ?? PRIOR_ANSWER_STEP;
    const exempt = !!opts.exempt;
    const windowCache = new Map();
    let lastCheckedLen = 0;
    return {
        get enabled() { return !exempt && priorNorms.length > 0; },
        /** Feed the round's content so far. Returns a hit object or null. `final` bypasses the growth throttle. */
        check(text, final = false) {
            if (exempt || !priorNorms.length) return null;
            const len = String(text || '').length;
            if (!final && len - lastCheckedLen < step) return null;
            lastCheckedLen = len;
            return priorAnswerRepeat(text, priorNorms, { ...opts, windowCache });
        },
        reset() { lastCheckedLen = 0; },
    };
}

// ---------------------------------------------------------------------------
// Search novelty
// ---------------------------------------------------------------------------
// Eight consecutive searches in the same incident each returned five results —
// non-empty, successful, byte-different (the queries differed) — so every
// outcome guard and the ledger scored them as progress. Almost all of the
// pages had already come back from an EARLIER search that turn, and the model
// had read none of them. A search whose result URLs are mostly ones the turn
// has already seen from searching (≥ WEB_SEARCH_STALE_RATIO of ≥ minResults)
// is `stale`: the engine has nothing more on this subject. `unread` is what
// the model should do instead of searching again.
const WEB_SEARCH_STALE_RATIO = envFloat('WEB_SEARCH_STALE_RATIO', 0.6);
const WEB_SEARCH_STALE_MAX = envInt('WEB_SEARCH_STALE_MAX', 3);

function normalizeSearchUrl(u) {
    return String(u || '').trim().toLowerCase()
        .replace(/^https?:\/\//, '').replace(/^www\./, '')
        .replace(/#.*$/, '').replace(/\/+$/, '');
}

function searchNovelty(urls, priorSearchUrls, readUrls, opts = {}) {
    const ratio = opts.staleRatio ?? WEB_SEARCH_STALE_RATIO;
    const minResults = opts.minResults ?? 3;
    const prior = priorSearchUrls || new Set();
    const read = readUrls || new Set();
    const seen = new Set();
    const list = [];
    for (const u of urls || []) {
        const s = String(u || '').trim();
        const n = normalizeSearchUrl(s);
        if (!n || seen.has(n)) continue;
        seen.add(n);
        list.push({ url: s, norm: n });
    }
    const already = list.filter(x => prior.has(x.norm)).map(x => x.url);
    const fresh = list.filter(x => !prior.has(x.norm)).map(x => x.url);
    const unread = list.filter(x => !read.has(x.norm)).map(x => x.url);
    const stale = list.length >= minResults && already.length / list.length >= ratio;
    return { stale, already, fresh, unread, total: list.length };
}

// Same-subject search repeats. The novelty rule above needs the RESULTS to
// repeat; a search engine that keeps mixing in fresh off-topic pages (PDFs
// from other districts, bullying pages) defeats it while the two on-topic
// pages come back every time. The QUERY is the other signal: eight queries
// in the incident all carried "ahschools.us 524.0G" — the same subject,
// re-phrased. Token Jaccard ≥ WEB_SEARCH_SUBJECT_SIM against an earlier
// query of the turn marks a subject repeat; from WEB_SEARCH_SUBJECT_REPEATS
// on, a search is treated as stale even when it surfaced fresh junk.
const WEB_SEARCH_SUBJECT_SIM = envFloat('WEB_SEARCH_SUBJECT_SIM', 0.5);
const WEB_SEARCH_SUBJECT_REPEATS = envInt('WEB_SEARCH_SUBJECT_REPEATS', 3);
const QUERY_STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'who', 'how', 'why', 'when', 'where',
    'are', 'was', 'were', 'has', 'have', 'does', 'did', 'not', 'any', 'all', 'about', 'into', 'over', 'site', 'www', 'http', 'https',
    'com', 'org', 'net', 'edu', 'gov', 'page', 'text', 'full', 'official', 'latest', 'new', 'find', 'get', 'list']);
function queryTokens(q) {
    const s = String(q || '').toLowerCase()
        .replace(/\b(site|inurl|intitle|intext|filetype|ext):/g, ' ')
        .replace(/[^\p{L}\p{N}.]+/gu, ' ');
    const out = new Set();
    for (const raw of s.split(' ')) {
        const t = raw.replace(/^\.+|\.+$/g, '');
        if (t.length < 3 || QUERY_STOP.has(t)) continue;
        out.add(t);
    }
    return out;
}
function querySubjectSimilarity(a, b) {
    const ta = a instanceof Set ? a : queryTokens(a);
    const tb = b instanceof Set ? b : queryTokens(b);
    if (!ta.size || !tb.size) return 0;
    let inter = 0;
    for (const t of ta) if (tb.has(t)) inter++;
    return inter / (ta.size + tb.size - inter);
}

// URL-guess budget. A URL the model reads that appeared NOWHERE this turn —
// not in the user's message, a search result, a page it read, a link list —
// is a guess assembled from a name or a number. Guesses are usually 404s,
// and every guess is a new string, so no repeat guard can see the run (the
// real-model reproduction of the incident guessed twelve distinct policy
// URLs on one host). After WEB_GUESS_404_MAX unseen URLs on one host have
// come back 404, further unseen URLs on that host are refused with the real
// way to get links (find / search). Standard discovery paths are exempt.
const WEB_GUESS_404_MAX = envInt('WEB_GUESS_404_MAX', 3);
const DISCOVERY_PATH_RE = /\/(?:sitemap[^/]*\.xml|sitemap\/?|robots\.txt|search\/?(?:\?|$)|\?s=|\?q=)/i;
function isDiscoveryUrl(u) { return DISCOVERY_PATH_RE.test(String(u || '')); }

// Specific identifiers in a search query — a policy number (524.0G), a CVE
// id, a version, a part/docket number: a token with a digit AND a letter or
// a dot, not a bare year. When none of a search's results is a page ABOUT
// that identifier (title/url), the item is most likely an ENTRY inside one
// of the index/listing pages returned, and the right next step is to read
// that page with find:"<id>" — not to settle for a similarly-numbered page.
function specificIdentifiers(query) {
    const out = [];
    for (const raw of String(query || '').split(/\s+/)) {
        const t = raw.replace(/^["'(]+|["'),.:;]+$/g, '');
        if (t.length < 4 || t.length > 40) continue;
        if (!/\d/.test(t) || !/[A-Za-z.]/.test(t)) continue;
        if (/^(19|20)\d\d$/.test(t)) continue;
        if (/^\d+(\.\d+)?$/.test(t)) continue;               // plain number
        if (/^[a-z]+:/i.test(t) || /\//.test(t) || /^[\w.-]+\.[a-z]{2,}$/i.test(t)) continue;  // operators, paths, domains
        if (!out.includes(t)) out.push(t);
    }
    return out.slice(0, 3);
}
function identifierKey(id) { return String(id || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

// ---------------------------------------------------------------------------
// Repetition detectors
// ---------------------------------------------------------------------------

// Unique word-trigram ratio over a text window. Looping text reuses the same
// trigrams (low ratio); progressing text keeps minting new ones (high ratio).
function uniqueTrigramRatio(text) {
    const words = String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    if (words.length < 3) return 1; // too little to judge — treat as diverse
    const seen = new Set();
    let total = 0;
    for (let i = 0; i + 2 < words.length; i++) {
        seen.add(words[i] + ' ' + words[i + 1] + ' ' + words[i + 2]);
        total++;
    }
    return total ? seen.size / total : 1;
}

// Split a buffer into sentence/line segments, keeping the RAW offset of each
// segment so a detector can hand back a cut position in the original text.
// Segments shorter than minLen (after whitespace collapse) are dropped — they
// are structural noise (list bullets, "}", short labels) that legitimately
// repeats.
function segmentize(text, startOffset, minLen) {
    const out = [];
    const re = /[^\n.!?]+/g;
    re.lastIndex = startOffset;
    let m;
    while ((m = re.exec(text)) !== null) {
        const raw = m[0];
        const norm = raw.trim().toLowerCase().replace(/\s+/g, ' ');
        if (norm.length >= minLen) {
            // Offset of the first non-space char of the raw segment.
            const lead = raw.length - raw.trimStart().length;
            out.push({ norm, idx: m.index + lead });
        }
        if (m[0].length === 0) re.lastIndex++;
    }
    return out;
}

/**
 * Generic verbatim-repetition detector over a streamed buffer. Returns a
 * function `detect(buffer, startOffset)` → `{ reason, cutAt } | null`.
 *
 * cfg:
 *   granularity     re-scan only after this many new chars (SSE hot path)
 *   tailChars       window for the tail-only checks
 *   phrases         [{pattern, name}] known loop phrases (tail, ≥ phraseMin)
 *   phraseMin
 *   segMinLen       min normalized segment length to count
 *   segMinRepeat    one segment repeated at least this many times in the tail…
 *   segRatio        …and making up at least this share of the tail's segments
 *   recurrenceWindow / recurrenceRatio — GLOBAL check: of the last N segments
 *                   of the round, this share already occurred EARLIER in the
 *                   round. Catches "A B C D A B C D …" cycles where no single
 *                   segment dominates the tail (each is 1/N of it) and the
 *                   trigram diversity stays high inside any 4k window.
 *   hardCap/lowDiversity, absCap/absDiversity — length caps gated on trigram
 *                   diversity (0 disables a cap).
 *
 * `cutAt` is the absolute offset where the repetition BEGAN (the second
 * occurrence of the first repeated segment), so a caller can keep the good
 * prefix and discard the loop. null when it cannot be located.
 */
// --- Short-unit run (token-level degeneration) -----------------------------
// A model can lock onto a SHORT unit and emit it forever on ONE line:
// live-observed 2026-09-03, a run_python regex alternation that ended in
// `|lat|lat|lat|lat|…` for thousands of characters while the user watched.
// Nothing above sees it: the segment detectors need sentence-length units
// (≥ 24 chars, split on punctuation/newlines) and the argument detector
// works per LINE — a single ever-growing line is invisible to both until
// max_tokens. This finds the smallest period p (1..maxPeriod) for which the
// tail of the text is a run of the same p-char unit, and fires when the run
// is long enough in BOTH chars and repeats (a `=====` rule or a hex dump of
// zeros is a short run; 500+ chars of `|lat` is not something anyone wrote).
// Returns { unit, period, repeats, runChars, runStart } or null.
const SHORT_RUN_MIN_CHARS = envInt('SHORT_RUN_MIN_CHARS', 500);
const SHORT_RUN_MIN_REPEATS = envInt('SHORT_RUN_MIN_REPEATS', 30);
const SHORT_RUN_MAX_PERIOD = envInt('SHORT_RUN_MAX_PERIOD', 48);
function shortRunReason(text, opts = {}) {
    const minChars = opts.minChars ?? SHORT_RUN_MIN_CHARS;
    const minRepeats = opts.minRepeats ?? SHORT_RUN_MIN_REPEATS;
    const maxPeriod = opts.maxPeriod ?? SHORT_RUN_MAX_PERIOD;
    const s = String(text || '');
    if (s.length < minChars) return null;
    // Only the tail can be the live run; bound the scan.
    const window = Math.min(s.length, Math.max(minChars * 4, 4000));
    const base = s.length - window;
    const t = s.slice(base);
    const n = t.length;
    for (let p = 1; p <= maxPeriod && p * 2 <= n; p++) {
        // Walk back from the end while t[i] === t[i - p].
        let i = n - 1;
        while (i - p >= 0 && t[i] === t[i - p]) i--;
        const runChars = (n - 1 - i) + p;          // the matched span plus one unit
        if (runChars < minChars) continue;
        const repeats = Math.floor(runChars / p);
        if (repeats < minRepeats) continue;
        const unit = t.slice(n - p);
        // A unit that is only whitespace is padding, not a loop (and a
        // trailing newline run is how some templates end a message).
        if (!unit.trim()) continue;
        return {
            unit, period: p, repeats, runChars,
            runStart: base + (n - runChars),
        };
    }
    return null;
}

function makeRepetitionDetector(cfg) {
    const granularity = cfg.granularity ?? 1500;
    const tailChars = cfg.tailChars ?? 4000;
    const phrases = cfg.phrases || [];
    const phraseMin = cfg.phraseMin ?? 8;
    const segMinLen = cfg.segMinLen ?? 20;
    const segMinRepeat = cfg.segMinRepeat ?? 6;
    const segRatio = cfg.segRatio ?? 0.40;
    const recurrenceWindow = cfg.recurrenceWindow ?? 0;
    const recurrenceRatio = cfg.recurrenceRatio ?? 0.6;
    const hardCap = cfg.hardCap ?? 0;
    const lowDiversity = cfg.lowDiversity ?? 0.40;
    const absCap = cfg.absCap ?? 0;
    const absDiversity = cfg.absDiversity ?? 0.55;

    let lastCheckAt = 0;

    // Offset of the SECOND occurrence of `norm` among segs (the point where
    // the repetition started), or null.
    const secondOccurrence = (segs, norm) => {
        let seenOnce = false;
        for (const s of segs) {
            if (s.norm !== norm) continue;
            if (seenOnce) return s.idx;
            seenOnce = true;
        }
        return null;
    };

    return function detect(buffer, startOffset = 0) {
        const text = String(buffer || '');
        const len = text.length - startOffset;
        if (len - lastCheckAt < granularity) return null;
        lastCheckAt = len;
        const tailStart = Math.max(startOffset, text.length - tailChars);
        const tail = text.slice(tailStart);

        // 0. Token-level run: one short unit repeated on and on (see
        //    shortRunReason). Cut at the start of the run so the recovery
        //    keeps everything written before it.
        if (cfg.shortRun !== false) {
            const run = shortRunReason(text.slice(startOffset));
            if (run) {
                return {
                    reason: `the unit "${run.unit.slice(0, 24)}" repeated ${run.repeats}x in a row (${run.runChars} chars)`,
                    cutAt: startOffset + run.runStart,
                };
            }
        }

        // 1. Known loop phrases in the tail.
        for (const { pattern, name } of phrases) {
            pattern.lastIndex = 0;
            const matches = tail.match(pattern);
            if (matches && matches.length >= phraseMin) {
                return { reason: `"${name}" repeated ${matches.length}x in recent output`, cutAt: null };
            }
        }

        // 2. Verbatim-segment repetition inside the tail.
        const tailSegs = segmentize(text, tailStart, segMinLen);
        if (tailSegs.length >= segMinRepeat) {
            const counts = new Map();
            let top = 0, topSeg = '';
            for (const s of tailSegs) {
                const c = (counts.get(s.norm) || 0) + 1;
                counts.set(s.norm, c);
                if (c > top) { top = c; topSeg = s.norm; }
            }
            if (top >= segMinRepeat && top / tailSegs.length >= segRatio) {
                // Locate the cut in the WHOLE round (the first repeat may be
                // before the tail window).
                const allSegs = segmentize(text, startOffset, segMinLen);
                return {
                    reason: `the same segment repeated ${top}x ("${topSeg.slice(0, 40)}…")`,
                    cutAt: secondOccurrence(allSegs, topSeg),
                };
            }
        }

        // 3. Global recurrence: the recent segments are re-runs of earlier ones.
        if (recurrenceWindow > 0) {
            const allSegs = segmentize(text, startOffset, segMinLen);
            if (allSegs.length >= recurrenceWindow * 2) {
                const cut = allSegs.length - recurrenceWindow;
                const earlier = new Set();
                for (let i = 0; i < cut; i++) earlier.add(allSegs[i].norm);
                let hits = 0;
                for (let i = cut; i < allSegs.length; i++) if (earlier.has(allSegs[i].norm)) hits++;
                if (hits / recurrenceWindow >= recurrenceRatio) {
                    // Cut where the FIRST recurring segment of the whole round
                    // re-appears — i.e. the earliest second occurrence.
                    let cutAt = null;
                    const seen = new Set();
                    for (const s of allSegs) {
                        if (seen.has(s.norm)) { cutAt = s.idx; break; }
                        seen.add(s.norm);
                    }
                    return {
                        reason: `${hits} of the last ${recurrenceWindow} segments repeat earlier ones (cycling without progress)`,
                        cutAt,
                    };
                }
            }
        }

        // 4/5. Length caps, diversity-gated (a genuinely diverse long trace
        // never trips — only low-entropy rambling does).
        if (hardCap > 0 && len > hardCap) {
            const ratio = uniqueTrigramRatio(tail);
            if (absCap > 0 && len > absCap && ratio < absDiversity) {
                return { reason: `absolute cap (${absCap}+ chars, low-diversity tail ${ratio.toFixed(2)})`, cutAt: null };
            }
            if (ratio < lowDiversity) {
                return { reason: `${hardCap}+ chars of low-diversity output (trigram diversity ${ratio.toFixed(2)})`, cutAt: null };
            }
        }
        return null;
    };
}

// --- Reasoning stream ------------------------------------------------------
// Env-tunable (no rebuild); recovery is graceful (nudge + re-stream, then
// synthesis), so these can be tuned per deployment without risking a
// dead-stopped turn.
const REASONING_HARD_CAP = envInt('REASONING_HARD_CAP', 15000);
const REASONING_ABSOLUTE_CAP = envInt('REASONING_ABSOLUTE_CAP', 40000);
const REASONING_LOOP_MAX_RETRIES = envInt('REASONING_LOOP_MAX_RETRIES', 2);
const REASONING_CHECK_GRANULARITY = 1500;
const REASONING_LOW_DIVERSITY = 0.40;        // soft-cap diversity gate (strict)
const REASONING_ABSOLUTE_DIVERSITY = 0.55;   // absolute-cap diversity gate (looser)
const REASONING_REPEAT_MIN = 6;
const REASONING_REPEAT_MIN_LEN = 20;
const REASONING_REPEAT_RATIO = 0.40;
const REASONING_RECURRENCE_WINDOW = envInt('REASONING_RECURRENCE_WINDOW', 24);
const REASONING_RECURRENCE_RATIO = envFloat('REASONING_RECURRENCE_RATIO', 0.6);
const REASONING_LOOP_PHRASES = [
    { pattern: /\bWait,\s*I\s+will\b/gi, name: 'Wait, I will' },
    { pattern: /\bLet'?s\s+(go|start)\b/gi, name: "Let's go/start" },
    { pattern: /\bOkay,?\s+let'?s\b/gi, name: "Okay, let's" },
];

/**
 * Reasoning-stream loop detector (one per ROUND — the granularity cursor
 * resets). Returns a reason STRING or null, the contract the stream handler
 * has always used. Signals: known loop phrases; one step restated 6+ times
 * and ≥40% of the tail; the last 24 steps mostly re-runs of earlier steps
 * (cycling); diversity-gated length caps.
 */
function makeReasoningLoopDetector() {
    const detect = makeRepetitionDetector({
        granularity: REASONING_CHECK_GRANULARITY,
        tailChars: 4000,
        phrases: REASONING_LOOP_PHRASES,
        phraseMin: 8,
        segMinLen: REASONING_REPEAT_MIN_LEN,
        segMinRepeat: REASONING_REPEAT_MIN,
        segRatio: REASONING_REPEAT_RATIO,
        recurrenceWindow: REASONING_RECURRENCE_WINDOW,
        recurrenceRatio: REASONING_RECURRENCE_RATIO,
        hardCap: REASONING_HARD_CAP,
        lowDiversity: REASONING_LOW_DIVERSITY,
        absCap: REASONING_ABSOLUTE_CAP,
        absDiversity: REASONING_ABSOLUTE_DIVERSITY,
    });
    return function (reasoningBuffer, startOffset = 0) {
        const hit = detect(reasoningBuffer, startOffset);
        return hit ? hit.reason : null;
    };
}

// --- Content stream --------------------------------------------------------
// Visible output. Stricter than reasoning: real answers legitimately carry
// repeated structure (table rows, list prefixes, code), so a segment must be
// longer, repeat more, and dominate the tail harder before it counts. No
// phrase list and no length caps — a long diverse answer is never clipped;
// only verbatim repetition fires.
const CONTENT_LOOP_MIN_REPEAT = envInt('CONTENT_LOOP_MIN_REPEAT', 8);
const CONTENT_LOOP_RATIO = envFloat('CONTENT_LOOP_RATIO', 0.5);
const CONTENT_LOOP_MIN_LEN = envInt('CONTENT_LOOP_MIN_LEN', 24);
const CONTENT_LOOP_RECURRENCE_WINDOW = envInt('CONTENT_LOOP_RECURRENCE_WINDOW', 24);
const CONTENT_LOOP_RECURRENCE_RATIO = envFloat('CONTENT_LOOP_RECURRENCE_RATIO', 0.75);

/**
 * Content-stream loop detector (one per round). Returns `{reason, cutAt}` or
 * null; cutAt is where the repetition began so the caller can rewind the
 * visible answer to its last good character.
 */
function makeContentLoopDetector() {
    return makeRepetitionDetector({
        granularity: 1200,
        tailChars: 4000,
        phrases: [],
        segMinLen: CONTENT_LOOP_MIN_LEN,
        segMinRepeat: CONTENT_LOOP_MIN_REPEAT,
        segRatio: CONTENT_LOOP_RATIO,
        recurrenceWindow: CONTENT_LOOP_RECURRENCE_WINDOW,
        recurrenceRatio: CONTENT_LOOP_RECURRENCE_RATIO,
        hardCap: 0,
        absCap: 0,
    });
}


// --- Tool-call ARGUMENT stream ---------------------------------------------
// The third place a model can loop, and the one nothing bounded: the JSON
// arguments of a tool call it is still emitting. Live incident (an OSINT turn,
// 2026-08-27): a run_python `code` argument grew to 125k chars / 1873 lines of
// `print("RUST:", len(re.findall(r'\brust\b', html)))` — every line a NEW
// keyword, so no verbatim-segment detector fires and the word-trigram
// diversity stays high — until the round hit TOOL_ROUND_MAX_TOKENS (~21 min at
// local speeds), was EXECUTED (SyntaxError), and then happened AGAIN. Two such
// rounds put ~64k tokens of garbage into the context and left 1026 tokens of
// output budget. The user stopped the turn after 50 minutes with no answer.
//
// The signal that survives a varying keyword is the SHAPE of the lines: with
// string/number/identifier literals normalized away, the loop is one shape
// repeated forever. Legit code has bounded runs of same-shape statements, and
// DATA rows (a chart array, a CSV, a dict literal) are excluded from the
// shape test — only STATEMENT lines (identifier-led) count — so an inline
// dataset never trips it. Three checks, cheapest first, all gated on a
// minimum size so short calls are never examined:
//   1. absolute size (TOOL_ARGS_MAX_CHARS) — no chat tool argument is
//      legitimately this big; the skill prompts say to chunk via
//      create_file + append_to_file / codeFile;
//   2. one normalized line verbatim-repeated across most of the tail;
//   3. the last TOOL_ARGS_SHAPE_WINDOW statement lines collapse to
//      ≤ TOOL_ARGS_SHAPE_MAX_DISTINCT shapes.
const TOOL_ARGS_LOOP_MIN_CHARS = envInt('TOOL_ARGS_LOOP_MIN_CHARS', 6000);
const TOOL_ARGS_MAX_CHARS = envInt('TOOL_ARGS_MAX_CHARS', 80000);
const TOOL_ARGS_SHAPE_WINDOW = envInt('TOOL_ARGS_SHAPE_WINDOW', 60);
const TOOL_ARGS_SHAPE_MAX_DISTINCT = envInt('TOOL_ARGS_SHAPE_MAX_DISTINCT', 2);
const TOOL_ARGS_CHECK_GRANULARITY = 1500;
const TOOL_ARGS_VERBATIM_MIN = 12;
const TOOL_ARGS_VERBATIM_RATIO = 0.5;

// Normalize a code/text line to its structural shape: string literals → S,
// numbers → N, identifiers → I (keywords kept so `print(S, len(I(I, I)))` and
// `x = foo(S)` differ), whitespace collapsed. Returns null for a line that is
// not statement-shaped (data rows, brackets, comments, blank) so the shape
// window only ever counts statements.
const SHAPE_KEYWORDS = new Set(['print', 'len', 're', 'findall', 'search', 'match', 'sub', 'return', 'if', 'else', 'elif',
    'for', 'while', 'in', 'and', 'or', 'not', 'import', 'from', 'def', 'class', 'try', 'except', 'with', 'as',
    'const', 'let', 'var', 'function', 'await', 'async', 'console', 'log', 'require', 'json', 'str', 'int', 'float',
    'list', 'dict', 'set', 'open', 'read', 'write', 'append', 'push', 'map', 'filter', 'join', 'split', 'strip']);
function lineShape(line) {
    const t = String(line || '').trim();
    if (!t || t.length < 8) return null;
    if (/^(#|\/\/|\/\*|\*|["'`{}\[\]()0-9,.-])/.test(t)) return null;   // comment / data / bracket line
    // statement: `x = …`, `f(…)`, `obj.m…`, `kw expr`, or a shell command
    // with flags (`grep -c …`).
    if (!/^[A-Za-z_$][\w$.]*\s*[(=:.\[]/.test(t) && !/^[A-Za-z_$][\w$.]*\s+[A-Za-z_$(]/.test(t)
        && !/^[A-Za-z_][\w.-]*\s+--?[A-Za-z]/.test(t)) return null;
    let s = t
        .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, 'S')
        .replace(/\b\d+(?:\.\d+)?\b/g, 'N')
        .replace(/\b[A-Za-z_$][\w$]*\b/g, (w) => (SHAPE_KEYWORDS.has(w.toLowerCase()) ? w.toLowerCase() : 'I'))
        .replace(/\s+/g, '');
    return s;
}

// Examine an argument string (or a code body) for degeneration. Returns a
// reason string or null. Pure; safe on any input size (line-bounded work).
function toolArgsDegenerationReason(text, opts = {}) {
    const minChars = opts.minChars ?? TOOL_ARGS_LOOP_MIN_CHARS;
    const maxChars = opts.maxChars ?? TOOL_ARGS_MAX_CHARS;
    const window = opts.shapeWindow ?? TOOL_ARGS_SHAPE_WINDOW;
    const maxDistinct = opts.shapeMaxDistinct ?? TOOL_ARGS_SHAPE_MAX_DISTINCT;
    const s = String(text || '');
    if (maxChars > 0 && s.length > maxChars) {
        return `${s.length} characters of arguments — far beyond what any tool call needs (limit ${maxChars})`;
    }
    // Token-level run inside the argument (a regex alternation or list that
    // degenerated into `|lat|lat|lat…`). Not gated on minChars: the run
    // itself is the size signal.
    const run = shortRunReason(s);
    if (run) {
        return `the unit "${run.unit.slice(0, 24)}" repeated ${run.repeats}x in a row (${run.runChars} chars) — the argument is degenerating`;
    }
    if (s.length < minChars) return null;
    // Work on the tail only: the loop is at the end, and this runs on the SSE
    // hot path. Streamed JSON args carry "\n" as an escape — unescape so the
    // line structure is visible while the call is still being emitted.
    const tail = s.slice(-24000).replace(/\\n/g, '\n').replace(/\\"/g, '"');
    const lines = tail.split('\n');
    // 2. Verbatim: one normalized line dominating the last 60 lines.
    const recent = lines.slice(-60).map(l => l.trim().replace(/\s+/g, ' ')).filter(l => l.length >= 16);
    if (recent.length >= TOOL_ARGS_VERBATIM_MIN) {
        const counts = new Map();
        let top = 0, topLine = '';
        for (const l of recent) { const c = (counts.get(l) || 0) + 1; counts.set(l, c); if (c > top) { top = c; topLine = l; } }
        if (top >= TOOL_ARGS_VERBATIM_MIN && top / recent.length >= TOOL_ARGS_VERBATIM_RATIO) {
            return `the same line repeated ${top}x ("${topLine.slice(0, 50)}…")`;
        }
    }
    // 3. Shape: the last `window` STATEMENT lines are near-identical in structure.
    const shapes = [];
    for (let i = lines.length - 1; i >= 0 && shapes.length < window; i--) {
        const sh = lineShape(lines[i]);
        if (sh) shapes.push(sh);
    }
    if (shapes.length >= window) {
        const distinct = new Set(shapes).size;
        if (distinct <= maxDistinct) {
            return `${window} consecutive statements of the same shape (${distinct} distinct pattern${distinct === 1 ? '' : 's'}) — a keyword-enumeration loop, not a program`;
        }
    }
    return null;
}

/**
 * Per-round detector over STREAMING tool-call arguments. `detect(index,
 * name, argsSoFar)` re-examines a call only after TOOL_ARGS_CHECK_GRANULARITY
 * new chars (per index) and returns `{ reason, name, chars }` or null.
 */
// opts: passed to toolArgsDegenerationReason (the /v1 proxy sets maxChars 0 —
// an omp `write` of a big file is legitimate there).
// Shape defaults 60 / ≤2 (2026-12-11): 40 / ≤3 flagged 9 of 370 real-file
// chunks of this repo (CSS, import blocks, theme tables); 60 / ≤2 flagged
// none and still caught Python, JS, shell and verbatim loops at 6k chars.
function makeToolArgsLoopDetector(opts = {}) {
    const lastCheck = new Map();
    return function detect(index, name, args) {
        const len = String(args || '').length;
        const prev = lastCheck.get(index) || 0;
        if (len - prev < TOOL_ARGS_CHECK_GRANULARITY) return null;
        lastCheck.set(index, len);
        const reason = toolArgsDegenerationReason(args, opts);
        return reason ? { reason, name: name || 'tool', chars: len } : null;
    };
}

// --- Interpreter usage classifiers ----------------------------------------
// Does a run_python / run_node program make its own network requests? Used to
// steer the model to the purpose-built retrieval tools (web / http_request /
// dns_lookup) instead of hand-rolling HTTP in a sandbox script — the OSINT
// turn wrote 24 such scripts in a row, each a fresh urllib client with
// hand-built headers, where one `web` call reads the same page (with TLS,
// bot-wall and JS handling the script cannot have).
const NET_CODE_RE = /\b(urllib\.request|urllib\.parse\.urlencode|urlopen\(|http\.client|\brequests\.(get|post|head|put|delete|request|Session)\b|\bhttpx\b|\baiohttp\b|socket\.(create_connection|getaddrinfo|gethostbyname|connect)|ssl\.(create_default_context|_create_unverified_context)|dns\.resolver|\bfetch\s*\(\s*['"`]?https?:|\baxios\b|\bhttps?\.(get|request)\s*\(|require\(['"]node-fetch['"]\)|\bgot\s*\(\s*['"]https?:|\bcurl\s+-|subprocess\.[a-z_]+\([^)]*\b(curl|wget|dig|nslookup|whois)\b|\bwhois\b|\bnslookup\b)/;
function codeMakesNetworkRequests(code) {
    const s = String(code || '');
    if (!s) return false;
    return NET_CODE_RE.test(s);
}
// URLs / hostnames a network script targets (for the "use the web tool on
// these instead" hint). Bounded and de-duplicated.
function codeNetworkTargets(code, cap = 8) {
    const s = String(code || '');
    const out = [];
    const seen = new Set();
    const push = (v) => { if (v && !seen.has(v) && out.length < cap) { seen.add(v); out.push(v); } };
    for (const m of s.matchAll(/https?:\/\/[^\s"'`<>)\]},{]+/g)) push(m[0].replace(/[.,;:]+$/, ''));
    for (const m of s.matchAll(/\b(?:host|hostname|domain)\s*=\s*["']([a-z0-9.-]+\.[a-z]{2,})["']/gi)) push(m[1]);
    return out;
}


// ---------------------------------------------------------------------------
// Browser-in-sandbox detection
// ---------------------------------------------------------------------------
// The sandbox has NO browser and cannot get one: no Chromium/Firefox in the
// image, no system libs, /tmp is a 64 MB tmpfs (a Playwright browser download
// unpacks ~150 MB there and dies ENOSPC), and gVisor. Live-observed: "test it
// in playwright" -> 17 run_node + 3 run_npm calls trying to npm-install
// playwright and download chromium, ENOSPC five times, no answer. A script
// that requires/launches/installs a browser is refused at dispatch and steered
// to the server-side browser tools (preview_html for a page the model wrote,
// web / find_image for a public URL).
const BROWSER_CODE_RE = /require\(\s*['"](?:[^'"]*\/node_modules\/)?(playwright(?:-core|-chromium|-firefox|-webkit)?|puppeteer(?:-core)?|selenium-webdriver|chromedriver|@playwright\/test)['"]\s*\)|\bfrom\s+['"](playwright|puppeteer(?:-core)?)['"]|\bfrom\s+playwright(?:\.\w+)*\s+import\b|\bimport\s+playwright\b|\bfrom\s+selenium\b|\bimport\s+selenium\b|\bfrom\s+pyppeteer\b|\b(chromium|firefox|webkit)\.launch(?:_persistent_context)?\s*\(|\bpuppeteer\.launch\s*\(|\bsync_playwright\s*\(|\basync_playwright\s*\(|\bwebdriver\.(Chrome|Firefox|Edge|Safari)\s*\(|\b(?:npx\s+)?playwright(?:-core)?\s+install\b|\bpip3?\s+install\b[^\n;&|]*\b(playwright|selenium|pyppeteer)\b|\bnpm\s+(?:i|install|add)\b[^\n;&|]*\b(playwright(?:-core)?|puppeteer(?:-core)?|selenium-webdriver)\b|\bapt(?:-get)?\s+install\b[^\n;&|]*\b(chromium|chromium-browser|google-chrome|firefox)\b|['"](?:pip3?|npm|npx)['"]\s*,\s*['"](?:install|i|add|exec)['"][^\]\n]*['"](playwright(?:-core)?|puppeteer(?:-core)?|selenium(?:-webdriver)?|pyppeteer|@playwright\/test)['"]/;
function codeNeedsBrowser(code) {
    return BROWSER_CODE_RE.test(String(code || ''));
}
// run_npm / pip-style install commands (the bare sub-command, no interpreter).
const BROWSER_PKG_RE = /(^|\s)(playwright(?:-core|-chromium|-firefox|-webkit)?|@playwright\/test|puppeteer(?:-core)?|selenium-webdriver|chromedriver|pyppeteer|selenium)(@[^\s]*)?(\s|$)/i;
function commandInstallsBrowser(command) {
    const c = String(command || '').trim();
    if (!/^(npm\s+)?(i|install|add|in|isntall|pip3?\s+install|exec|x)\b/i.test(c) && !/^playwright(?:-core)?\s+install\b/i.test(c)) return false;
    return BROWSER_PKG_RE.test(c) || /\bplaywright(?:-core)?\s+install\b/i.test(c);
}

// ---------------------------------------------------------------------------
// Interpreter code that duplicates a faster, dedicated tool
// ---------------------------------------------------------------------------
// The model reaches for run_python/run_node to hand-roll a job a purpose-built
// skill already does in one faster call (measured: a conversation literally
// titled "Extract strings from .exe files" used run_python and LOOPED, where
// extract_strings exists; malware turns hand-parse PEs with pefile/struct when
// binary_info/disassemble/inspect_msi are advertised). This classifier maps
// such code to the tool that replaces it. It is used ONLY to attach a
// NON-BLOCKING advisory (never to refuse) — a false positive there just adds a
// hint the model can ignore, whereas a false refusal would break legitimate
// custom work. Signals therefore require the library IMPORT or the subprocess
// INVOCATION itself, not a mere filename mention, and deliberately DO NOT cover
// jobs that legitimately belong in the interpreter and have no dedicated tool:
// pcap/dpkt, evtx, scapy, numpy/pandas computation, or custom crypto/decrypt.
// `git <sub>` as a shell string or a subprocess argument list, with any
// global options (-C path, --no-pager, -c k=v) in between. `tail` must
// follow the subcommand within the same command.
function gitSub(sub, tail = '') {
    const shell = `(?:^|["'\`]\\s*|&&\\s*|;\\s*|\\|\\s*|\\$\\(\\s*)git(?:\\s+(?:-C\\s+\\S+|--no-pager|-c\\s+\\S+|--git-dir[= ]\\S+))*\\s+${sub}\\b${tail}`;
    const list = `["']git["'](?:\\s*,\\s*(?:["'][^"'\\n]*["']|[\\w.]+))*?\\s*,\\s*["']${sub}["']${tail}`;
    return new RegExp(`${shell}|${list}`);
}
const DUP_TOOL_RULES = [
    // Building a program step by step: compile_code runs the project's own build
    // on four cores and lists the errors by file and line.
    [/\b(?:run|Popen|call|check_call|check_output|system|spawn|spawnSync|execSync|execFileSync)\s*\(\s*\[?\s*(?:["'](?:\/bin\/)?(?:ba)?sh["']\s*,\s*(?:["']-l?c["']\s*,\s*)?)?f?["'`](?:cd [^"'`\n]*&&\s*)?(?:\.\/configure|make|cmake|ninja|gcc|g\+\+|clang(?:\+\+)?|cargo|rustc|javac|nasm|\w+-w64-mingw32-g(?:cc|\+\+))(?=["'`\s])/, 'compile_code',
        'build a program from source (give it the project folder; add the exact steps as command if it needs its own)'],
    // Documents written by script (python-docx, python-pptx, reportlab, fpdf,
    // WeasyPrint, pandoc) or a whole HTML page assembled in a string.
    [/\b(?:from|import)\s+(?:docx|pptx|reportlab|fpdf|weasyprint|markdown2?|pypandoc|docxtpl|mistune)\b|\brequire\(\s*['"](?:docx|pptxgenjs|pdfkit|jspdf|marked|markdown-it)['"]\s*\)|\bpandoc\b|<!DOCTYPE html[\s\S]{1500,}<\/html>/i, 'create_report',
        'build a report or document'],
    // OCR
    [/\bpytesseract\b|\bimage_to_(?:string|data|osd)\s*\(/, 'ocr_image',
        'read text out of an image (OCR)'],
    // Binary structure (PE/ELF/Mach-O headers, sections, imports)
    [/\b(?:import|from)\s+pefile\b|\bpefile\.PE\s*\(|\b(?:import|from)\s+lief\b|\blief\.parse\s*\(/, 'binary_info',
        "read a compiled binary's format, sections, imports and entropy"],
    // Disassembly
    [/\b(?:import|from)\s+capstone\b|\bcapstone\.Cs\s*\(|\bCs\s*\(\s*CS_ARCH_|subprocess\.[a-z_]+\([^)]*\bobjdump\b|["']objdump["']\s*,/, 'disassemble',
        'disassemble machine code'],
    // Decompilation / scripted radare2
    [/\b(?:import|from)\s+r2pipe\b|\br2pipe\.open\s*\(|\br2ghidra\b|["'](?:r2|radare2|rabin2|rasm2)["']\s*,|\b(?:r2|radare2)\s+-[A-Za-z0-9]+\b|\bpdg\b[^\n]{0,40}["']/, 'decompile',
        'analyze a binary with radare2 (decompile and disassemble do this directly, find functions in stripped and Go files, and cache the analysis; a hand-run `r2 -A` on a large file times out)'],
    // Managed-code decompilers and bytecode
    [/["'](?:jadx|ilspycmd|pycdc|pycdas|cfr|procyon|uncompyle6|decompyle3|monodis|apktool|dex2jar|d2j-dex2jar)["']\s*,|\b(?:jadx|ilspycmd|pycdc|uncompyle6|decompyle3)\s+[-\/\w]|\b(?:import|from)\s+(?:uncompyle6|decompyle3|xdis|dnfile|androguard)\b/, 'decompile',
        'decompile .NET / Java / Android / Python bytecode (decompile picks the engine from the file and returns source)'],
    // Packed / bundled executables
    [/subprocess\.[a-z_]+\([^)]*\bupx\b|["']upx["']\s*,\s*["']-d["']|\bupx\s+-d\b|\bpyinstxtractor\b|\bpyi-archive_viewer\b|\bautoit[-_]?ripper\b/, 'unpack_binary',
        'unpack a packed or bundled executable (UPX incl. altered headers, PyInstaller, AutoIt, appended payloads)'],
    // Raw byte views
    [/["'](?:xxd|hexdump)["']\s*,|\b(?:xxd|hexdump)\s+-|\bbinascii\.hexlify\s*\(\s*(?:open|data|buf|f\.read)/, 'hex_dump',
        'show the bytes of a file (hex_dump reads by file offset or by memory address)'],
    // Header / symbol inspection from the shell
    [/["'](?:readelf|nm)["']\s*,\s*["']-|\b(?:readelf|rabin2)\s+-[A-Za-z]+\b/, 'binary_info',
        "read a compiled binary's format, sections, imports and packer"],
    // PDF text extraction
    [/\b(?:import|from)\s+(?:PyPDF2|pypdf|pdfplumber)\b|\bPdfReader\s*\(|\bPdfFileReader\s*\(|\bpdfplumber\.open\s*\(|\b(?:import|from)\s+fitz\b/, 'read_pdf',
        'extract text from a PDF'],
    // Spreadsheet reading
    [/\b(?:import|from)\s+openpyxl\b|\bload_workbook\s*\(|\b(?:pd|pandas)\.read_excel\s*\(|\b(?:import|from)\s+xlrd\b/, 'read_xlsx',
        'read an .xlsx/.xls spreadsheet'],
    // SQLite
    [/\b(?:import\s+sqlite3\b|sqlite3\.connect\s*\()/, 'query_sqlite',
        'query a SQLite database (query_sqlite is read-only by default)'],
    // Archive extraction (uploaded/downloaded archives)
    [/\b(?:import\s+(?:tarfile|zipfile|py7zr|rarfile)\b|tarfile\.open\s*\(|zipfile\.ZipFile\s*\(|py7zr\.SevenZipFile\s*\(|rarfile\.RarFile\s*\()|subprocess\.[a-z_]+\([^)]*\b(?:7z|7za|unzip|unrar|bsdtar)\b|["'](?:7z|7za|unzip|unrar|bsdtar)["']\s*,/, 'extract_archive',
        'unpack an archive'],
    // Git clone
    [/\bgit\s+clone\b|["']clone["']\s*,\s*["']https?:/, 'git_clone_shallow',
        'clone a git repository'],
    // Git history/inspection. Shell form ("git -C repo log …") and list form
    // (["git", "-C", repo, "log", …]). --follow / a path filter is the
    // per-file history tool; plain log is git_log.
    [gitSub('log', '[^\\n]{0,200}?(?:--follow\\b)'), 'git_file_history',
        'list the commits that touched a file'],
    [gitSub('log'), 'git_log',
        'read the commit history'],
    [gitSub('show'), 'git_show_commit',
        'show a commit and its diff'],
    [gitSub('blame'), 'git_blame',
        'see who changed each line'],
    [gitSub('diff'), 'git_diff',
        'diff the working tree'],
    [gitSub('ls-tree'), 'git_list_tree',
        'list the files in a commit'],
    [gitSub('(?:branch|status)'), 'git_status',
        'check the repository status'],
    // strings(1)-style extraction
    [/\bre\.(?:findall|finditer)\s*\(\s*(?:rb?|b)["']\[[\\]?x?20|subprocess\.[a-z_]+\([^)]*\bstrings\b|["']strings["']\s*,/, 'extract_strings',
        'pull printable strings out of a binary'],
    // Manual hex dump via an external tool
    [/subprocess\.[a-z_]+\([^)]*\b(?:xxd|hexdump)\b|["'](?:xxd|hexdump)["']\s*,/, 'hex_dump',
        'produce a hex dump'],
];
// Returns { tool, reason } for the first dedicated tool a run_python/run_node
// program duplicates, or null. Conservative by design (see comment above).
// A script that calls localhost without having started anything there: a live app
// runs in a container of its own, so it finds nothing (or the sandbox proxy).
function callsLocalhost(code) {
    const s = String(code || '');
    return /https?:\/\/(?:localhost|127\.0\.0\.1):\d{2,5}/.test(s) && /\b(?:requests|urllib|urlopen|httpx|aiohttp|fetch|axios|curl|http\.(?:get|request)|websockets?)\b/.test(s)
        && !/\bPopen\b|\bspawn\(|\.listen\(|serve_forever|app\.run\(|uvicorn|TestServer|createServer/.test(s);
}

function codeDuplicatesTool(code) {
    const s = String(code || '');
    if (s.length < 12) return null;
    // The source of an app, written to its folder: no report, whatever markup it holds.
    const appSource = /\/workspace\/web\//.test(s);
    for (const [re, tool, reason] of DUP_TOOL_RULES) {
        if (appSource && tool === 'create_report') continue;
        if (re.test(s)) return { tool, reason };
    }
    return null;
}

// ---------------------------------------------------------------------------
// Pasted earlier output
// ---------------------------------------------------------------------------
// A script that embeds a big string literal copied from an earlier tool
// result: the model retyped data it already had (5-8k generated tokens per
// script on the Appstats turn, and one paste broke Python's quoting).
// Returns { chars, source } for the largest such literal, or null. `priors`
// are earlier tool results as text; `source` is the stdoutFile one of them
// named, when it did.
const PASTE_MIN_CHARS = parseInt(process.env.PASTE_MIN_CHARS, 10) || 1200;
function normPaste(t) { return String(t || '').replace(/\\[nrt"'\\]/g, '').replace(/[\s"'`\\]/g, ''); }
function pastedPriorOutput(code, priors) {
    const n = normPaste(code);
    if (n.length < PASTE_MIN_CHARS * 0.6 || !Array.isArray(priors) || !priors.length) return null;
    // Whole script, not only string literals: data comes back pasted as a JSON
    // string, a Python dict or a JS object literal alike. 80-char windows at a
    // 100-char stride; the share found verbatim in ONE earlier result is the
    // pasted part. Bounded: the last 8 results, 200k chars each.
    const W = 80, STRIDE = 100;
    let best = null;
    for (const raw of priors.slice(-8)) {
        const p = normPaste(String(raw || '').slice(0, 200000));
        if (p.length < 400) continue;
        let hit = 0;
        for (let k = 0; k + W <= n.length; k += STRIDE) if (p.includes(n.slice(k, k + W))) hit++;
        const chars = hit * STRIDE;
        if (chars >= PASTE_MIN_CHARS && (!best || chars > best.chars)) {
            const sf = /"stdoutFile"\s*:\s*"([^"]+)"/.exec(String(raw));
            best = { chars, source: sf ? sf[1] : null };
        }
    }
    return best;
}

// ---------------------------------------------------------------------------
// Error-class signature + same-error streak
// ---------------------------------------------------------------------------
// The progress ledger scores a call as progress when it succeeded, was
// non-empty and its bytes are new. A script whose stderr says ENOSPC for the
// fifth time passes all three (run_node reports success:true when the script
// itself caught the error, and the bytes differ by an npm notice or a
// timestamp). The environment is telling the model the same thing every
// call; this extracts the CLASS of that message so a streak of identical
// failures under different args is visible.
const ERROR_SIG_RULES = [
    [/\b(E[A-Z]{4,}|ERR_[A-Z_]{3,})\b/, (m) => m[1]],
    [/Cannot find module '([^']+)'/, (m) => `module-not-found:${m[1].split('/').slice(0, m[1].startsWith('@') ? 2 : 1).join('/')}`],
    [/ModuleNotFoundError: No module named '([^'.]+)/, (m) => `module-not-found:${m[1]}`],
    [/ImportError: (?:cannot import name '[^']+' from '([^']+)'|No module named '([^']+)')/, (m) => `import-error:${m[1] || m[2]}`],
    [/\bcommand not found\b|\bnot found in this environment\b|\bnpm not found\b|\bnode not found\b/, () => 'command-not-found'],
    [/\b(Authentication failure|Permission denied|EACCES|Operation not permitted)\b/, () => 'permission-denied'],
    [/\bno space left on device\b/i, () => 'ENOSPC'],
    [/\b(TimeoutExpired|timed out after|ETIMEDOUT|Timeout \d+ms exceeded)\b/, () => 'timeout'],
    [/\bHTTP (4\d\d|5\d\d)\b|\bstatus code (4\d\d|5\d\d)\b|\bResponse code (4\d\d|5\d\d)\b/, (m) => `http-${m[1] || m[2] || m[3]}`],
    [/\b(SyntaxError|TypeError|ReferenceError|RangeError|KeyError|ValueError|AttributeError|IndexError|NameError|ZeroDivisionError|FileNotFoundError|IsADirectoryError|NotADirectoryError|UnicodeDecodeError|JSONDecodeError|OSError|IOError)\b(?::\s*([^\n]{0,60}))?/, (m) => m[1] + (m[2] ? ':' + m[2].replace(/['"`].*$/, '').replace(/\d+/g, '#').trim().slice(0, 40) : '')],
];
function errorSignature(resultText) {
    let text = resultText;
    if (text == null) return null;
    if (typeof text !== 'string') { try { text = JSON.stringify(text); } catch (_) { return null; } }
    if (!text || text.length > 400000) return null;
    // Prefer the error-bearing fields when the result is JSON so a legit
    // stdout mentioning "ENOENT" in prose is not mistaken for a failure.
    let hay = text;
    try {
        const o = JSON.parse(text);
        if (o && typeof o === 'object') {
            const parts = [];
            for (const k of ['error', 'stderr', 'message', 'detail', 'hint', 'traceback']) if (typeof o[k] === 'string' && o[k]) parts.push(o[k]);
            if (o.success === false || (typeof o.returncode === 'number' && o.returncode !== 0) || (typeof o.exitCode === 'number' && o.exitCode !== 0)) {
                if (typeof o.stdout === 'string' && o.stdout) parts.push(o.stdout.slice(-2000));
            }
            hay = parts.join('\n');
            if (!hay) return null;
        }
    } catch (_) { /* plain text — scan as-is */ }
    // Unescape the common JSON-in-string case ("stderr":"...\n...").
    hay = hay.replace(/\\n/g, '\n').replace(/\\"/g, '"');
    for (const [re, fn] of ERROR_SIG_RULES) {
        const m = hay.match(re);
        if (m) return fn(m);
    }
    return null;
}

/**
 * Per-tool consecutive same-error tracker. record() returns the current
 * streak length for that tool (1 = first occurrence, 0 = no error / streak
 * broken). A call with no error signature breaks the tool's streak; a call
 * with a DIFFERENT signature starts a new one. The caller treats a streak of
 * ≥2 as non-progress and ≥`adviseAt` as advisory-worthy.
 */
function makeErrorStreakTracker(opts = {}) {
    const adviseAt = opts.adviseAt ?? envInt('LOOP_SAME_ERROR_STREAK', 3);
    const byTool = new Map(); // tool -> { sig, count, lastAdvisedAt }
    return {
        get adviseAt() { return adviseAt; },
        record(toolName, sig) {
            const name = toolName || 'tool';
            if (!sig) { byTool.delete(name); return { streak: 0, sig: null, advise: false }; }
            const cur = byTool.get(name);
            let entry;
            if (cur && cur.sig === sig) { cur.count++; entry = cur; }
            else { entry = { sig, count: 1, lastAdvisedAt: 0 }; byTool.set(name, entry); }
            let advise = false;
            if (entry.count >= adviseAt && (entry.lastAdvisedAt === 0 || entry.count - entry.lastAdvisedAt >= 2)) {
                entry.lastAdvisedAt = entry.count;
                advise = true;
            }
            return { streak: entry.count, sig, advise };
        },
        streakFor(toolName) { const e = byTool.get(toolName || 'tool'); return e ? { sig: e.sig, count: e.count } : { sig: null, count: 0 }; },
    };
}

// Tools whose answer depends on files in the workspace: the same call after an
// edit is a new test, not a repeat.
const RUNS_FILES_RE = /^(run_python|run_node|run_npm|run_bash|compile_code|build_web_app|run_app|preview_html|gdb_batch)$/;

/** Whether `ran` (a script, or the sources and folders of a build) covers the
 *  file `target`; both may be written with or without /workspace/. */
function ranFile(ran, target) {
    const plain = (p) => String(p || '').replace(/^\/?workspace\//, '').replace(/^\.\//, '').replace(/\/+$/, '');
    const t = plain(target);
    return !!t && [].concat(ran || []).map(plain).some(p => p && (t === p || t.startsWith(p + '/')));
}

module.exports = {
    RUNS_FILES_RE,
    ranFile,
    pastedPriorOutput,
    canonicalArgs,
    stableStringify,
    argsSimilarity,
    argsDiffSimilarity,
    allPairsDissimilar,
    makeProgressLedger,
    uniqueTrigramRatio,
    segmentize,
    makeRepetitionDetector,
    shortRunReason,
    makeReasoningLoopDetector,
    makeContentLoopDetector,
    makeToolArgsLoopDetector,
    toolArgsDegenerationReason,
    lineShape,
    codeMakesNetworkRequests,
    codeNetworkTargets,
    codeNeedsBrowser,
    commandInstallsBrowser,
    codeDuplicatesTool,
    callsLocalhost,
    errorSignature,
    makeErrorStreakTracker,
    normalizeNarration,
    makeNarrationTracker,
    priorAnswerRepeat,
    makePriorAnswerDetector,
    userAsksForRepeat,
    PRIOR_ANSWER_MIN_CHARS,
    NARRATION_REPEAT_ADVISE,
    NARRATION_REPEAT_CHECKPOINT,
    normalizeSearchUrl,
    searchNovelty,
    WEB_SEARCH_STALE_MAX,
    queryTokens,
    querySubjectSimilarity,
    WEB_SEARCH_SUBJECT_REPEATS,
    WEB_SEARCH_SUBJECT_SIM,
    WEB_GUESS_404_MAX,
    isDiscoveryUrl,
    specificIdentifiers,
    identifierKey,
    TOOL_ARGS_MAX_CHARS,
    TOOL_ARGS_LOOP_MIN_CHARS,
    REASONING_HARD_CAP,
    REASONING_ABSOLUTE_CAP,
    REASONING_LOOP_MAX_RETRIES,
    REASONING_LOOP_PHRASES,
    WEIGHT_FRESH,
    WEIGHT_REPEAT,
    WEIGHT_REFUSED,
};
