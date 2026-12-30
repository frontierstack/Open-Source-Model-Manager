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
    try { const o = JSON.parse(jsonrepair(text)); return o && typeof o === 'object' ? JSON.stringify(o) : null; } catch (_) { return null; }
}

module.exports = { makeCatcher, pairs, merge, repaired };
