'use strict';
// Speed settings measured on THIS machine for one Strata model on one set of
// cards, kept with the other server data so they follow the install.
//
// Strata's defaults are chosen for a single card. A model split over several
// cards has different costs (a prompt chunk crosses every card in turn, the
// RAM copy of the experts is dead weight once the cards hold them all), and
// the right values differ from rig to rig by an order of magnitude, so they
// are measured (docs: CLAUDE.md, "Strata speed tuning") and recorded here
// instead of being guessed in code. No entry = Strata's own defaults.
//
// File: { version: 1, entries: { "<sizeKey>|<cards>": { settings: {k: v},
//         measuredAt, engine, note } } }

const fs = require('fs');
const path = require('path');

const FILE = process.env.STRATA_TUNING_FILE || '/models/.modelserver/strata-tuning.json';
// Same shapes the load route accepts for engineSettings.
const KEY_RE = /^([a-z][a-z0-9-]{1,40}|STRATA_[A-Z0-9_]{1,40})$/;
const VAL_RE = /^[\w.:,-]{1,40}$/;

let cache = { at: 0, mtimeMs: -1, data: null };

function keyFor(sizeKey, cards) {
    return `${String(sizeKey || '').toLowerCase()}|${Math.max(1, parseInt(cards, 10) || 1)}`;
}

function clean(settings) {
    const out = {};
    for (const [k, v] of Object.entries(settings && typeof settings === 'object' ? settings : {})) {
        if (KEY_RE.test(k) && VAL_RE.test(String(v))) out[k] = String(v);
    }
    return out;
}

function read() {
    const now = Date.now();
    if (cache.data && now - cache.at < 3000) return cache.data;
    let data = { version: 1, entries: {} };
    try {
        const st = fs.statSync(FILE);
        if (cache.data && st.mtimeMs === cache.mtimeMs) { cache.at = now; return cache.data; }
        const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        if (parsed && typeof parsed.entries === 'object' && parsed.entries) data = { version: 1, entries: parsed.entries };
        cache.mtimeMs = st.mtimeMs;
    } catch (_) { cache.mtimeMs = -1; }
    cache = { ...cache, at: now, data };
    return data;
}

/** The measured entry for this model on this many cards, or null. */
function entryFor(sizeKey, cards) {
    const e = read().entries[keyFor(sizeKey, cards)];
    if (!e || typeof e !== 'object') return null;
    return { ...e, settings: clean(e.settings) };
}

/**
 * The engine settings of a load: what the caller asked for, then the measured
 * ones for keys the caller did not name. A caller's value of "default" for a
 * key leaves that key at Strata's own default (neither value is sent).
 * @returns {{settings: Object, tuned: string[]}} tuned = keys taken from the measurement
 */
function merge(explicit, measured) {
    const mine = clean(explicit);
    const out = {};
    const tuned = [];
    for (const [k, v] of Object.entries(mine)) { if (v !== 'default') out[k] = v; }
    for (const [k, v] of Object.entries(clean(measured))) {
        if (k in mine) continue;
        out[k] = v; tuned.push(k);
    }
    return { settings: out, tuned };
}

function save(sizeKey, cards, entry) {
    const data = read();
    const entries = { ...data.entries };
    const key = keyFor(sizeKey, cards);
    if (entry === null) delete entries[key];
    else {
        entries[key] = {
            settings: clean(entry.settings),
            ...(['mtp', 'dflash2', 'off'].includes(String(entry.drafting || '').toLowerCase()) ? { drafting: String(entry.drafting).toLowerCase() } : {}),
            measuredAt: entry.measuredAt || new Date().toISOString().slice(0, 10),
            ...(entry.engine ? { engine: String(entry.engine).slice(0, 40) } : {}),
            ...(entry.note ? { note: String(entry.note).slice(0, 600) } : {}),
        };
    }
    const next = { version: 1, entries };
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, FILE);
    cache = { at: 0, mtimeMs: -1, data: null };
    return next;
}

/** One line for the instance card: what the measured settings do, in plain words. */
function describe(settings) {
    const s = clean(settings);
    const parts = [];
    if (s['prefill-pipe'] && s['prefill-pipe'] !== '0') parts.push('prompts read on all cards at once');
    if (s['resident-experts'] === 'on') parts.push('no RAM copy of what the cards hold');
    if (s['conversation-cache-mib']) parts.push(`${Math.round(Number(s['conversation-cache-mib']) / 1024)} GB for parked conversations`);
    if (s['ple-io'] === 'ram' || s['ple-io'] === 'mmap') parts.push('lookup table in RAM');
    if (s['draft-conf']) parts.push(`draft confidence ${s['draft-conf']}`);
    return parts.join(', ');
}

module.exports = { FILE, keyFor, clean, read, entryFor, merge, save, describe };
