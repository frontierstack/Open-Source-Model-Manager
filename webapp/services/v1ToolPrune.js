'use strict';
/**
 * Trim the tool list of a terminal-agent (/v1) request.
 *
 * The agent sends its whole catalog on every request: its own tools plus every
 * server skill the extension registered (~90 skills, ~63 KB of schema, ~17k
 * tokens). On an engine that keeps no prompt cache between requests all of it
 * is read again on every step — about 7 s per step on the single-card Strata
 * engine. Most of those skills are never used in a given session.
 *
 * Kept, always: every tool that is NOT a server skill (the agent's own tools
 * and the extension's local ones), a small core, every skill the session has
 * already called, every skill a user message names, and the skills whose name
 * or description best match what the user has asked for in this session.
 * The choice depends only on the user's messages and the calls made so far, so
 * it only grows within a session.
 *
 * Pure: no I/O. `skillNames` = names of the server's skills.
 */

const RENAMES = { run_bash: 'sandbox_bash', run_powershell: 'sandbox_powershell', run_cmd: 'sandbox_cmd', run_python: 'sandbox_python', run_node: 'sandbox_node', run_npm: 'sandbox_npm' };
const CORE = new Set(['fetch_url', 'web_search', 'http_request', 'download_file', 'sandbox_python', 'sandbox_bash', 'run_python',
    'workspace_get', 'workspace_put', 'workspace_list', 'ask_assistant', 'await_assistant']);
const STOP = new Set(('the a an and or of to in on for with from by at as is are was were be been it this that these those my your our their me you we they i ' +
    'please can could would should will do does did make get use using have has had not no yes all any some each every into out up down over under ' +
    'file files tool tools data text content path name value result results output input run call calls what which how when where why').split(' '));

function tokens(s) {
    return String(s || '').toLowerCase().replace(/[_\-./]+/g, ' ').match(/[a-z][a-z0-9]{2,}/g) || [];
}
function stem(w) { return w.length > 5 ? w.replace(/(?:ing|ers?|ed|es|s)$/, '') : w; }

function toolName(t) { return (t && t.function && t.function.name) || (t && t.name) || ''; }
function toolDesc(t) { return (t && t.function && t.function.description) || (t && t.description) || ''; }
function textOf(c) {
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map(p => (p && typeof p.text === 'string') ? p.text : '').join('\n');
    return '';
}

const INDEX_MARKER = '[MODEL SERVER TOOL INDEX]';
function indexLine(t) {
    const n = toolName(t);
    const fn = (t && t.function) || t || {};
    const props = (fn.parameters && fn.parameters.properties) || {};
    const req = new Set(Array.isArray(fn.parameters && fn.parameters.required) ? fn.parameters.required : []);
    const params = Object.keys(props).filter(k => k !== 'purpose').slice(0, 8).map(k => (req.has(k) ? k : `${k}?`)).join(', ');
    const d = String(toolDesc(t)).replace(/\s+/g, ' ').trim();
    const first = (d.match(/^.{12,110}?[.!?](?=\s|$)/) || [d.slice(0, 110)])[0];
    return `- ${n}(${params}) — ${first}`;
}

function isSkillTool(name, skillNames) {
    if (!name) return false;
    if (skillNames.has(name)) return true;
    for (const [from, to] of Object.entries(RENAMES)) if (to === name && skillNames.has(from)) return true;
    return false;
}

/**
 * @returns {{ tools, kept, dropped: string[], savedChars } | null} null = leave the request alone.
 */
function pruneTools(body, { skillNames, keepTop = 10, minDrop = 8, stripText = (s) => s } = {}) {
    const tools = body && Array.isArray(body.tools) ? body.tools : null;
    if (!tools || tools.length < 30 || !(skillNames instanceof Set) || !skillNames.size) return null;
    // A forced tool must stay callable.
    const forced = body.tool_choice && typeof body.tool_choice === 'object' ? toolName(body.tool_choice) : '';
    const messages = Array.isArray(body.messages) ? body.messages : [];

    const used = new Set();
    const userWords = new Map();   // stem -> weight
    let userTextAll = '';
    for (const m of messages) {
        if (!m) continue;
        if (m.role === 'assistant' && Array.isArray(m.tool_calls)) for (const tc of m.tool_calls) { const n = tc && tc.function && tc.function.name; if (n) used.add(n); }
        if (m.role === 'tool' && m.name) used.add(m.name);
        if (m.role === 'user') {
            const t = stripText(textOf(m.content));
            userTextAll += '\n' + t;
            for (const w of tokens(t)) { if (STOP.has(w)) continue; const k = stem(w); userWords.set(k, (userWords.get(k) || 0) + 1); }
        }
    }
    const lowAll = userTextAll.toLowerCase();

    const keep = new Set();
    const candidates = [];
    for (const t of tools) {
        const n = toolName(t);
        if (!isSkillTool(n, skillNames) || CORE.has(n) || used.has(n) || n === forced) { keep.add(n); continue; }
        // Named by the user ("use dns_lookup", "dns lookup").
        if (lowAll.includes(n.toLowerCase()) || (n.includes('_') && lowAll.includes(n.toLowerCase().replace(/_/g, ' ')))) { keep.add(n); continue; }
        candidates.push(t);
    }
    if (candidates.length < minDrop) return null;

    const scored = candidates.map((t) => {
        const n = toolName(t);
        const nameToks = new Set(tokens(n).map(stem));
        const descToks = new Set(tokens(String(toolDesc(t)).slice(0, 260)).filter(w => !STOP.has(w)).map(stem));
        let score = 0;
        for (const [w, c] of userWords) {
            if (nameToks.has(w)) score += 3 * Math.min(2, c);
            else if (descToks.has(w)) score += 1 * Math.min(2, c);
        }
        return { n, score };
    }).filter(x => x.score >= 2).sort((a, b) => b.score - a.score || a.n.localeCompare(b.n));
    for (const x of scored.slice(0, keepTop)) keep.add(x.n);

    const out = [], dropped = [], lines = [];
    let saved = 0;
    for (const t of tools) {
        const n = toolName(t);
        if (keep.has(n)) { out.push(t); continue; }
        dropped.push(n); saved += JSON.stringify(t).length;
        lines.push(indexLine(t));
    }
    if (dropped.length < minDrop) return null;
    // Nothing is taken away: every trimmed skill stays listed by name with its
    // parameters and stays callable (the agent still has it registered). The
    // first call brings its full definition back for the rest of the session.
    const index = `${INDEX_MARKER}\nMORE SERVER TOOLS — all available, listed here in short form to keep each step fast. Call any of them by name like any other tool (parameters in brackets; "?" = optional). After the first call its full definition is included.\n${lines.join('\n')}`;
    saved -= index.length;
    return { tools: out, kept: out.length, dropped, savedChars: Math.max(0, saved), index };
}

/** A call to a tool that was trimmed away: the names to restore for the session. */
function calledTrimmed(messages, trimmed) {
    const out = [];
    for (const m of Array.isArray(messages) ? messages : []) {
        if (m && m.role === 'assistant' && Array.isArray(m.tool_calls)) for (const tc of m.tool_calls) {
            const n = tc && tc.function && tc.function.name;
            if (n && trimmed.has(n)) out.push(n);
        }
    }
    return out;
}

module.exports = { pruneTools, calledTrimmed, isSkillTool, indexLine, INDEX_MARKER, CORE, RENAMES };
