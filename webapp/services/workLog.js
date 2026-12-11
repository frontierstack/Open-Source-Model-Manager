'use strict';
// What a conversation's earlier turns already DID — every read, search, run
// and agent report, with a head of what it returned — so a follow-up builds on
// it instead of redoing it.
//
// Why: the chat client re-sends only message TEXT. Tool results live in the UI
// as chips and never reach the model again, so on "and what about X?" the
// model saw its own summary but none of the pages, files or data behind it,
// and fetched them all again. The log is written at the end of each turn and
// rendered into the next turn's latest user message.

const fs = require('fs').promises;
const path = require('path');

const ROOT = process.env.WORK_LOG_DIR || '/models/.modelserver/work-log';
const MAX_TURNS = 12;
const MAX_ENTRIES_PER_TURN = 40;
const DETAIL_CHARS = 1500;
const REPORT_CHARS = 2500;

const safe = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
function fileFor(owner, conversationId) {
    if (!owner || !conversationId) return null;
    return path.join(ROOT, safe(owner), `${safe(conversationId)}.json`);
}

async function load(owner, conversationId) {
    const f = fileFor(owner, conversationId);
    if (!f) return { turns: [] };
    try {
        const j = JSON.parse(await fs.readFile(f, 'utf8'));
        return j && Array.isArray(j.turns) ? j : { turns: [] };
    } catch (_) { return { turns: [] }; }
}

const writes = new Map(); // file -> promise chain (serialize per conversation)
async function recordTurn(owner, conversationId, { ask = '', entries = [], at = Date.now() } = {}) {
    const f = fileFor(owner, conversationId);
    if (!f) return false;
    const work = (entries || [])
        .filter(e => e && e.from && (e.kind === 'report' || e.kind === 'discovery' || e.tool))
        .slice(-MAX_ENTRIES_PER_TURN)
        .map(e => ({
            from: String(e.from).slice(0, 60), kind: e.kind || 'finding', tool: e.tool || '', target: String(e.target || '').slice(0, 200),
            text: String(e.detail || e.text || '').slice(0, e.kind === 'report' ? REPORT_CHARS : DETAIL_CHARS),
        }));
    if (!work.length) return false;
    const prev = writes.get(f) || Promise.resolve();
    const next = prev.then(async () => {
        const log = await load(owner, conversationId);
        log.turns.push({ at, ask: String(ask || '').replace(/\s+/g, ' ').trim().slice(0, 300), work });
        if (log.turns.length > MAX_TURNS) log.turns.splice(0, log.turns.length - MAX_TURNS);
        await fs.mkdir(path.dirname(f), { recursive: true });
        const tmp = `${f}.${process.pid}.tmp`;
        await fs.writeFile(tmp, JSON.stringify(log));
        await fs.rename(tmp, f);
    }).catch((e) => { console.warn('[workLog] write failed:', e.message); });
    writes.set(f, next);
    await next;
    return true;
}

async function remove(owner, conversationId) {
    const f = fileFor(owner, conversationId);
    if (f) await fs.rm(f, { force: true }).catch(() => {});
}

function line(w, room) {
    const who = w.from === 'lead' ? 'you' : `agent "${w.from}"`;
    const body = String(w.text || '').replace(/\s+/g, ' ').trim();
    const cut = (s) => (s.length > room ? `${s.slice(0, room - 1)}…` : s);
    if (w.kind === 'report') return `- ${who} reported: ${cut(body)}`;
    if (w.kind === 'discovery') return `- ${who} FOUND: ${cut(body)}`;
    return `- ${who}: ${w.tool}${w.target ? ` ${w.target}` : ''} → ${cut(body || '(no output)')}`;
}

// The note for the next turn. Newest turns first get the room; reports and
// discoveries before raw tool heads. Returns '' when nothing was logged.
function renderNote(log, { maxChars = 6000 } = {}) {
    const turns = (log && log.turns) || [];
    if (!turns.length) return '';
    const head = '[SYSTEM: WORK ALREADY DONE IN THIS CONVERSATION — your earlier turns (and their agents) already ran these calls; what each returned is summarised here. Your previous answers are above. For a follow-up, build on this: answer from it when it covers the question and call a tool ONLY for something that is not here (a new page, a detail this summary cut off, a newer fact). Repeating one of these calls returns the earlier result. Do not redo the earlier work.';
    const blocks = [];
    let used = head.length + 2;
    for (let i = turns.length - 1; i >= 0 && used < maxChars; i--) {
        const t = turns[i];
        const label = `Turn asking "${t.ask.slice(0, 140)}":`;
        const ordered = [...t.work.filter(w => w.kind === 'report' || w.kind === 'discovery'), ...t.work.filter(w => w.kind !== 'report' && w.kind !== 'discovery')];
        const lines = [label];
        let blockLen = label.length + 1;
        for (const w of ordered) {
            const room = w.kind === 'report' ? 700 : 300;
            const l = line(w, room);
            if (used + blockLen + l.length + 1 > maxChars) break;
            lines.push(l);
            blockLen += l.length + 1;
        }
        if (lines.length > 1) { blocks.push(lines.join('\n')); used += blockLen; }
    }
    if (!blocks.length) return '';
    return `${head}\n${blocks.join('\n')}]`;
}

// One line per earlier call, for the job proposers ("never propose these").
function doneList(log, max = 20) {
    const out = [];
    for (const t of ((log && log.turns) || []).slice().reverse()) {
        for (const w of t.work) {
            if (w.kind === 'report') out.push(`job "${w.from}" (reported)`);
            else if (w.tool) out.push(`${w.tool} ${w.target}`.trim());
            if (out.length >= max) return out;
        }
    }
    return out;
}

module.exports = { load, recordTurn, remove, renderNote, doneList, fileFor };
