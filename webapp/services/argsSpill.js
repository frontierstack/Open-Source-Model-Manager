'use strict';
// Tool-call arguments that spill into the reply text.
//
// Some models close a call's JSON too early when an argument holds several
// long strings: {"parts": {"s3": "…"}, "s4": "…"} — the object ends after the
// second value, the engine ends the call there, and what the model writes
// next (, "s5": "…"}, "format": "html"}) arrives as ordinary TEXT. The reader
// saw raw escaped HTML in the reply and the tool never received those values.
//
// makeCatcher() watches the text that follows a tool call inside one model
// answer: text that continues a JSON object is held back instead of shown.
// merge() puts the values it carried back into the call's arguments.
const { jsonrepair } = require('jsonrepair');

// How much text is looked at before deciding what it is.
const DECIDE_CHARS = 3;
const SPILL_START_RE = /^(?:["']?\s*\}+\s*)?,\s*"/;

function makeCatcher() {
    let mode = 'open';      // open → spill | text
    let held = '';
    return {
        // Text that arrived after a tool call of this answer. Returns what may
        // be shown (nothing while undecided or once it is a spill).
        take(text) {
            if (!text) return '';
            if (mode === 'text') return text;
            held += text;
            if (mode === 'spill') return '';
            const t = held.replace(/^\s+/, '');
            if (t.length < DECIDE_CHARS && !/^[^\s,"'}]/.test(t)) return '';
            if (SPILL_START_RE.test(t) || /^,\s*$/.test(t)) {
                if (/^,\s*$/.test(t)) return '';     // a comma alone: wait for the next piece
                mode = 'spill';
                return '';
            }
            mode = 'text';
            const out = held; held = '';
            return out;
        },
        // At the end of the answer: text still held undecided is shown.
        flush() {
            if (mode === 'open' && held) { const out = held; held = ''; mode = 'text'; return out; }
            return '';
        },
        spilled() { return mode === 'spill' ? held : ''; },
    };
}

// One JSON value starting at s[i]: its end index (exclusive), or -1.
function valueEnd(s, i) {
    const c = s[i];
    if (c === '"') {
        for (let j = i + 1; j < s.length; j++) {
            if (s[j] === '\\') { j++; continue; }
            if (s[j] === '"') return j + 1;
        }
        return -1;
    }
    if (c === '{' || c === '[') {
        let depth = 0;
        for (let j = i; j < s.length; j++) {
            const d = s[j];
            if (d === '"') { const e = valueEnd(s, j); if (e < 0) return -1; j = e - 1; continue; }
            if (d === '{' || d === '[') depth++;
            else if (d === '}' || d === ']') { depth--; if (depth === 0) return j + 1; }
        }
        return -1;
    }
    const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(s.slice(i, i + 40));
    return m ? i + m[0].length : -1;
}

// The "key": value pairs a spill carries, in order. A last value that was cut
// off (the answer ended inside it) is left out.
function pairs(spill) {
    const s = String(spill || '');
    const out = [];
    const keyRe = /"([\w.-]{1,60})"\s*:\s*/g;
    let m;
    while ((m = keyRe.exec(s)) !== null) {
        const at = m.index + m[0].length;
        const end = valueEnd(s, at);
        if (end < 0) break;
        let value;
        try { value = JSON.parse(s.slice(at, end)); } catch (_) { keyRe.lastIndex = at; continue; }
        out.push([m[1], value]);
        keyRe.lastIndex = end;
    }
    return out;
}

function parseLoose(raw) {
    const text = String(raw || '').trim();
    if (!text) return {};
    try { return JSON.parse(text); } catch (_) { /* repaired below */ }
    try { return JSON.parse(jsonrepair(text)); } catch (_) { return null; }
}

// The call's arguments with the spilled values put back. A value goes beside
// its siblings: when the arguments hold exactly one object whose keys look
// like the spilled ones (parts: {s1, s2} and a spilled s3), it goes in there.
// Returns { arguments, added[] } or null when nothing could be used.
function merge(rawArgs, spill) {
    const found = pairs(spill);
    if (!found.length) return null;
    const args = parseLoose(rawArgs);
    if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
    const shape = (k) => String(k).replace(/\d+/g, '#');
    const homes = Object.entries(args).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v));
    const added = [];
    for (const [k, v] of found) {
        const home = homes.find(([, o]) => Object.keys(o).some(x => shape(x) === shape(k)) && !(k in o));
        // Siblings that were left at the top level by the same slip move in too.
        if (home && typeof v === 'string') { home[1][k] = v; added.push(k); continue; }
        if (homes.some(([, o]) => k in o) || k in args) continue;
        args[k] = v; added.push(k);
    }
    if (!added.length) return null;
    return { arguments: JSON.stringify(args), added };
}

// Arguments that do not parse, repaired once so that everything after this
// point (the chip, the purpose line, the history copy) reads the same thing
// the tool will receive. Returns the repaired JSON text, or null.
function repaired(rawArgs) {
    const text = String(rawArgs || '');
    if (!text.trim()) return null;
    try { JSON.parse(text); return null; } catch (_) { /* needs repair */ }
    const o = lenientParse(text);
    return o && typeof o === 'object' ? JSON.stringify(o) : null;
}

// jsonrepair gives up on two slips models make inside long argument lists: a
// key written with `=` instead of `:`, and a key with no value at all
// ("status"} or "b", ). Each is put right where the parser stopped (`=` → `:`;
// a key without a value is dropped, so the tool reports the missing field by
// name instead of "arguments are not valid JSON") and the repair is tried again.
function lenientParse(input) {
    let text = String(input || '');
    // `"key" = value`: a string that closes and is followed by `=` is never
    // valid JSON, and jsonrepair reads it as a key with no value.
    {
        let out = '';
        let inStr = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            out += ch;
            if (inStr) { if (ch === '\\') { out += text[++i] ?? ''; } else if (ch === '"') {
                inStr = false;
                let j = i + 1;
                while (j < text.length && /\s/.test(text[j])) j++;
                if (text[j] === '=') { out += ':'; i = j + (text[j + 1] === '>' ? 1 : 0); }
            } } else if (ch === '"') inStr = true;
        }
        text = out;
    }
    for (let i = 0; i < 12; i++) {
        try { return JSON.parse(jsonrepair(text)); } catch (e) {
            const m = /Colon expected at position (\d+)/.exec(String(e && e.message));
            if (!m) return null;
            let at = Number(m[1]);
            while (at < text.length && /\s/.test(text[at])) at++;
            if (text[at] === '=') {
                text = text.slice(0, at) + ':' + text.slice(at + (text[at + 1] === '>' ? 2 : 1));
                continue;
            }
            // The key is the string that ends just before `at`.
            let end = at - 1;
            while (end >= 0 && /\s/.test(text[end])) end--;
            if (text[end] !== '"') return null;
            let start = end - 1;
            while (start >= 0 && !(text[start] === '"' && text[start - 1] !== '\\')) start--;
            if (start < 0) return null;
            let cut = start;
            let before = cut - 1;
            while (before >= 0 && /\s/.test(text[before])) before--;
            if (text[before] === ',') cut = before;                       // drop the comma that led to it
            let rest = at;
            if (cut === start && text[rest] === ',') rest++;               // first key of the object: drop the comma after it
            text = text.slice(0, cut) + text.slice(rest);
        }
    }
    return null;
}

// The same repair for a client that reads the model's stream itself (omp
// through /v1): the proxy holds every line from the first tool-call chunk to
// the end of the reply. Given those lines, returns them with the last call's
// arguments made whole — the spilled text taken out of the reply and put into
// the call, arguments that do not parse repaired — or null when the reply is
// fine as it stands.
function fixHeldSse(rawLines) {
    const rows = rawLines.map((raw) => {
        const line = String(raw).trimEnd();
        if (!line.startsWith('data:')) return { raw };
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') return { raw };
        try { return { raw, obj: JSON.parse(payload) }; } catch (_) { return { raw }; }
    });
    const deltaOf = (r) => r.obj && r.obj.choices && r.obj.choices[0] && r.obj.choices[0].delta;
    const calls = new Map();          // index → { id, type, name, args, first }
    let lastIdx = null;
    const catcher = makeCatcher();
    const textRows = [];              // rows whose content came after a call
    rows.forEach((r, i) => {
        const d = deltaOf(r);
        if (!d) return;
        if (Array.isArray(d.tool_calls)) for (const tc of d.tool_calls) {
            const idx = tc.index ?? 0;
            const c = calls.get(idx) || { id: '', type: 'function', name: '', args: '', first: i };
            if (tc.id) c.id = tc.id;
            if (tc.type) c.type = tc.type;
            if (tc.function && tc.function.name) c.name = tc.function.name;
            if (tc.function && typeof tc.function.arguments === 'string') c.args += tc.function.arguments;
            calls.set(idx, c); lastIdx = idx;
        }
        if (typeof d.content === 'string' && d.content && calls.size) { catcher.take(d.content); textRows.push(i); }
    });
    if (lastIdx === null) return null;
    const call = calls.get(lastIdx);
    const spill = catcher.spilled();
    const merged = spill ? merge(call.args, spill) : null;
    const fixedArgs = merged ? merged.arguments : repaired(call.args);
    // Earlier calls of the same reply (several tools in one step) get the same repair.
    const fixes = new Map();
    if (fixedArgs) fixes.set(lastIdx, fixedArgs);
    for (const [idx, c] of calls) if (idx !== lastIdx) { const f = repaired(c.args); if (f) fixes.set(idx, f); }
    if (!spill && !fixes.size) return null;
    const out = [];
    rows.forEach((r, i) => {
        const d = deltaOf(r);
        if (!d) { out.push(r.raw); return; }
        const obj = JSON.parse(JSON.stringify(r.obj));
        const dd = obj.choices[0].delta;
        if (spill && textRows.includes(i)) delete dd.content;
        if (fixes.size && Array.isArray(dd.tool_calls)) {
            dd.tool_calls = dd.tool_calls.filter(tc => !fixes.has(tc.index ?? 0));
            for (const [idx, args] of fixes) {
                const c = calls.get(idx);
                if (i === c.first) dd.tool_calls.push({ index: idx, id: c.id || undefined, type: c.type, function: { name: c.name, arguments: args } });
            }
            if (!dd.tool_calls.length) delete dd.tool_calls;
        }
        // A reply that carries a call ends as a call.
        if (obj.choices[0].finish_reason === 'stop') obj.choices[0].finish_reason = 'tool_calls';
        const empty = !Object.keys(dd).length && !obj.choices[0].finish_reason && !obj.usage && !obj.timings;
        if (!empty) out.push(`data: ${JSON.stringify(obj)}\n`);
        else out.push('\n');
    });
    return { lines: out, name: [...fixes.keys()].map(i => calls.get(i).name).filter(Boolean).join(', ') || call.name, spillChars: spill.length, added: merged ? merged.added : [], repaired: !merged && fixes.size > 0 };
}

module.exports = { makeCatcher, pairs, merge, repaired, lenientParse, fixHeldSse };
