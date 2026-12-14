'use strict';
/**
 * Work a reply CLAIMS versus work the turn actually DID.
 *
 * Measured: four follow-ups in a row ("deobfuscate it", "give me the full
 * script", …) each made ZERO tool calls and answered "Let me read the real
 * script… The de-obfuscation is complete… the file /workspace/artifacts/x.wsf
 * (233KB) is now downloadable via make_downloadable" — nothing was read,
 * decoded or written, and the "decoded script" was invented. The older nets
 * looked only at short replies or a few phrasings and all missed it.
 *
 * `assess` is deterministic:
 *   announced   — "Let me read / I'll decode / I will now build…" in a turn
 *                 that ran no tool: the announced step never happened.
 *   claimed     — "is now complete / has been updated / I've now decoded…"
 *                 about a file, artifact, report or tool, with no tool run.
 *   toolNamed   — "via make_downloadable", "using run_python" for a tool that
 *                 was not called this turn.
 *   missingFile — a /workspace path the reply presents that is not on disk.
 * Pure apart from the `exists(path)` callback.
 */

const WORK_VERB = '(?:read|re-?read|open|examine|inspect|look at|check|scan|search|fetch|download|extract|decode|de-?obfuscate|deobfuscate|decrypt|unpack|decompile|parse|analy[sz]e|run|execute|compute|calculate|build|write|create|generate|produce|reconstruct|update|save|export|convert|render|compile|test|verify|grep|dump|list|count|pull|retrieve|gather)';
const ANNOUNCE_RE = new RegExp(`\\b(?:let me|let'?s|i'?ll|i will|i am going to|i'?m going to|now i'?ll|i'?ll now|first,? i'?ll)\\s+(?:actually\\s+|now\\s+|first\\s+|just\\s+|go ahead and\\s+)*${WORK_VERB}\\b`, 'i');
const DONE_WORD = '(?:complete|completed|done|finished|decoded|de-?obfuscated|deobfuscated|decrypted|extracted|reconstructed|updated|saved|written|delivered|downloadable|available(?: for download)?|generated|created|built|exported|uploaded|attached|ready)';
const NOW_CLAIM_RE = new RegExp(`\\b(?:is|are|has been|have been|was|were)\\s+(?:now|finally|fully|already)\\s+(?:fully\\s+|finally\\s+)?${DONE_WORD}\\b|\\b(?:i'?ve|i have|i)\\s+(?:now|just|finally)\\s+${WORK_VERB}`, 'i');
const OBJECT_RE = /\/workspace\/|\b(?:file|script|artifact|report|document|pdf|docx|html|archive|payload|strings?|output|result|download)\b/i;
const PATH_RE = /\/workspace\/[A-Za-z0-9._\/\- ]*[A-Za-z0-9_\-]\.[A-Za-z0-9]{1,6}\b/g;

function sentences(text) {
    return String(text || '').replace(/```[\s\S]*?```/g, ' ').split(/(?<=[.!?:])\s+|\n+/).map(s => s.trim()).filter(Boolean);
}

/**
 * @param text            the reply (this turn only)
 * @param opts.calls      tool names actually executed this turn
 * @param opts.toolNames  names of the tools the turn could call
 * @param opts.exists     (path) => boolean | null (null/absent = unknown)
 * @returns {{ unbacked: boolean, reasons: string[], quotes: string[], missing: string[] }}
 */
function assess(text, { calls = [], toolNames = [], exists = null } = {}) {
    const reasons = [], quotes = [], missing = [];
    const ran = new Set((Array.isArray(calls) ? calls : []).filter(Boolean));
    const body = String(text || '');
    const quote = (s) => { const q = s.replace(/\s+/g, ' ').slice(0, 140); if (q && !quotes.includes(q) && quotes.length < 3) quotes.push(q); };
    if (!ran.size) {
        for (const s of sentences(body)) {
            if (ANNOUNCE_RE.test(s)) { if (!reasons.includes('announced')) reasons.push('announced'); quote(s); }
            else if (NOW_CLAIM_RE.test(s) && OBJECT_RE.test(s)) { if (!reasons.includes('claimed')) reasons.push('claimed'); quote(s); }
        }
    }
    for (const name of Array.isArray(toolNames) ? toolNames : []) {
        if (!name || name.length < 5 || ran.has(name)) continue;
        const re = new RegExp(`\\b(?:via|using|with|through|by calling|called|ran|used)\\s+(?:the\\s+)?\`?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\`?\\b`, 'i');
        const m = re.exec(body);
        if (m) { if (!reasons.includes('toolNamed')) reasons.push('toolNamed'); quote(body.slice(Math.max(0, m.index - 60), m.index + m[0].length + 20)); }
    }
    if (typeof exists === 'function') {
        for (const p of new Set(body.match(PATH_RE) || [])) {
            let ok = null;
            try { ok = exists(p); } catch (_) { ok = null; }
            if (ok === false) { missing.push(p); if (!reasons.includes('missingFile')) reasons.push('missingFile'); }
        }
    }
    return { unbacked: reasons.length > 0, reasons, quotes, missing };
}

/** The message that replaces a dropped reply's place in the conversation. */
function nudge(a, { ask = '', hasInterpreter = true, attempt = 1 } = {}) {
    const parts = [];
    parts.push('Your last reply was REMOVED: it described work that did not happen.');
    if (a.reasons.includes('announced') || a.reasons.includes('claimed') || a.reasons.includes('toolNamed')) {
        parts.push(`You made NO tool call in this turn, so nothing was read, decoded, computed, written or delivered — yet you wrote: ${a.quotes.map(q => `"${q}"`).join(' / ')}.`);
    }
    if (a.missing.length) parts.push(`These files do not exist: ${a.missing.join(', ')} — no tool created them.`);
    parts.push(`The user asked: "${String(ask).slice(0, 600)}".`);
    parts.push('Do the work NOW with real tool calls, then answer from their actual output:' +
        ' to read a file call read_file;' +
        (hasInterpreter ? ' to decode, de-obfuscate, decrypt or transform a file, write the routine as a script and RUN it with run_python on the real file (print or save the real output) — a decoded result can only come from running the decoding, never from reading the obfuscated text and guessing;' : '') +
        ' to deliver a file, write it and call make_downloadable.' +
        ' When the user wants content shown in the chat, paste the tool\'s real output (if it is too long for one message, show the first part, say how long the whole is, and deliver the full file).');
    parts.push('If a part truly cannot be done, say which part and why in one plain sentence. Never write that something is done, decoded, updated or downloadable unless a tool call in this turn did it.');
    if (attempt > 1) parts.push('This is the second time. Your next message must START with a tool call, not with text.');
    return parts.join(' ');
}

const RUNTIME_NOTE = '\n\n> **Note from the server:** no tool ran in this turn, so nothing described above was actually read, decoded, written or delivered by the model in this reply. Treat any "result" in it as unverified, and ask again (for example: "run the decoding with a script and show the real output").';

module.exports = { assess, nudge, RUNTIME_NOTE, ANNOUNCE_RE, NOW_CLAIM_RE };
