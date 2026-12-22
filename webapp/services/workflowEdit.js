// Patch-based "Edit with AI" for automations.
//
// The old edit path asked the model to echo the WHOLE workflow back as JSON and
// then tried to line its output up with the original. Every untouched field was
// at the model's mercy, and it lost things silently: credentials blanked (the
// builder prompt says "leave credentials empty"), the editor's own schedule
// fields dropped, edges to steps it did not mention removed. A preview looked
// plausible and applying it broke a working automation.
//
// Here the model only describes the CHANGE as a short list of operations, and
// this module applies them to the stored workflow. Nodes the change does not
// name come through byte-identical, secrets never leave the server (the model
// sees "<set>"), and a request that needs no change comes back as no change.
//
// Pure module (no I/O) so it can be unit-tested; server.js owns the model call.

const engine = require('./automationEngine');

const COSMETIC = new Set(['label', 'artifactName', 'delivered', 'chips']);
const SECRET_KEY_RE = /^(botToken|webhookUrl|apiKey|api_key|token|accessToken|secret|password|authorization|bearer)$/i;
const LONG_TEXT = 400;           // longer string fields are shown truncated
const MAX_OPS = 40;

function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

function builtinMaps() {
    const byKey = new Map(), byType = new Map(), byTool = new Map();
    for (const b of engine.BUILTIN_NODE_TYPES) {
        byKey.set(b.key, b);
        if (!byType.has(b.type)) byType.set(b.type, b);
        if (b.defaults && b.defaults.tool) byTool.set(b.defaults.tool, b);
    }
    return { byKey, byType, byTool };
}

// The palette name of a stored node: tool-backed nodes share type 'tool' and are
// told apart by data.tool (parse_rss, html_to_pdf …).
function kindOf(node) {
    const { byTool } = builtinMaps();
    if (node.type === 'tool') {
        const t = node.data && node.data.tool;
        const b = t && byTool.get(t);
        return b ? b.key : 'tool';
    }
    return node.type;
}

function resolveBuiltin(kind) {
    const { byKey, byType, byTool } = builtinMaps();
    const k = String(kind || '').trim();
    if (!k) return null;
    const alias = engine.NODE_TYPE_ALIASES.get(k.toLowerCase());
    return byKey.get(k) || byType.get(k) || byTool.get(k)
        || (alias ? (byKey.get(alias) || byType.get(alias)) : null)
        || byKey.get(k.toLowerCase()) || null;
}

function isSecretKey(k) { return SECRET_KEY_RE.test(String(k)); }

// What the model sees of one data value.
function viewValue(key, v) {
    if (isSecretKey(key)) return (v == null || v === '') ? '' : '<set>';
    if (typeof v === 'string' && v.length > LONG_TEXT) {
        return `${v.slice(0, LONG_TEXT)}…[${v.length - LONG_TEXT} more chars — edit with replace_text]`;
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
        const out = {};
        for (const k of Object.keys(v)) out[k] = viewValue(k, v[k]);
        return out;
    }
    if (Array.isArray(v)) {
        const s = JSON.stringify(v);
        if (s.length > LONG_TEXT * 2) return `${s.slice(0, LONG_TEXT)}…[array of ${v.length}]`;
    }
    return v;
}

// Compact, model-facing description of the workflow: one block per step plus
// the wiring as "a -> b" lines. Small enough for any workflow.
function describeWorkflow(wf) {
    const nodes = (wf.nodes || []).map(n => {
        const data = {};
        for (const k of Object.keys(n.data || {})) {
            if (COSMETIC.has(k)) continue;
            if (n.type === 'tool' && k === 'tool') continue;
            const v = n.data[k];
            if (v === '' || v == null || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)) continue;
            data[k] = viewValue(k, v);
        }
        const out = { id: n.id, kind: kindOf(n), label: (n.data && n.data.label) || '' };
        if (n.data && n.data.disabled) out.disabled = true;
        out.data = data;
        return out;
    });
    const edges = (wf.edges || []).map(e => `${e.source} -> ${e.target}${e.sourceHandle ? ` [${e.sourceHandle}]` : ''}`);
    return { name: wf.name || '', nodes, edges };
}

function buildEditSystemPrompt() {
    // Reuse the builder's node catalog + rules so new steps are configured right,
    // then describe the patch format.
    return [
        engine.buildBuilderSystemPrompt(),
        '',
        '=================================================================',
        'YOU ARE NOW EDITING AN EXISTING AUTOMATION — IGNORE the "output the whole workflow" shape above.',
        'Reply with ONE JSON object: {"summary":"<one plain sentence: what you changed, or why nothing needed changing>","ops":[ … ]}',
        'Only list what must change. Everything you do not mention stays exactly as it is — never restate unchanged steps.',
        '',
        'Operations:',
        '- {"op":"set","node":"<id>","fields":{"<field>":<value>,"args.url":"…"}} — change fields of a step. Dotted names reach into objects (args.url, condition.op). null removes a field.',
        '- {"op":"replace_text","node":"<id>","field":"prompt","find":"<exact text>","replace":"<new text>"} — edit part of a long text field (prompt, systemPrompt, args.code, args.content). "find" must be copied exactly from the current value.',
        '- {"op":"add","id":"new1","kind":"<node type key from the catalog>","label":"<short label>","data":{…},"after":"<id>","before":"<id>"} — add a step. "after": the step(s) that feed it (id or list). "before": the step(s) it feeds. Giving both a connected pair inserts it between them. New ids must start with "new"; other ops and {{nodes.new1}} templates may refer to them.',
        '- {"op":"remove","node":"<id>"} — delete a step; its inputs are reconnected to its outputs.',
        '- {"op":"connect","from":"<id>","to":"<id>","branch":"true|false|<case>"} — wire two steps (branch only when "from" is a gate).',
        '- {"op":"disconnect","from":"<id>","to":"<id>"}',
        '- {"op":"schedule","every":"15m"} | {"op":"schedule","at":"07:00","days":["mon","tue","wed","thu","fri"]} | {"op":"schedule","at":"09:30"} (daily) | {"op":"schedule","cron":"0 */6 * * *"} | {"op":"schedule","crons":["0 9 * * 1","0 14 * * 4"]} — change WHEN a schedule trigger runs. Always use this for timing changes, never "set" on schedule fields. "every" takes s/m/h/d units.',
        '- {"op":"rename","name":"<new automation name>"}',
        '- {"op":"enable","node":"<id>"} / {"op":"disable","node":"<id>"} — switch a step on/off without deleting it.',
        '',
        'Editing rules:',
        '- Fields shown as "<set>" hold a saved credential. Leave them alone unless the user gives a new value. A new Telegram/Slack step with blank credentials gets them copied from an existing one automatically.',
        '- Text ending in "…[N more chars — edit with replace_text]" is truncated in this view: change it with replace_text, never with set (set would throw away the hidden part).',
        '- If the automation already does what is asked, return "ops": [] and say so in the summary.',
        '- When you add a step that consumes data, wire it AND point its fields at the right upstream step ({{nodes.<id>}}).',
        '- To keep only SOME items or limit how many ("only jobs that mention X", "only the top 5 stories", "skip posts older than a week"), change the instructions of the model step that processes the list — e.g. {"op":"replace_text","node":"<model id>","field":"prompt","find":"<a sentence from its prompt>","replace":"<that sentence> Include only the 5 most important stories."}. A gate.if / gate.filter passes or stops the WHOLE run; it never filters or limits items, so do not add one for this.',
        '- Changing what a model step writes (shorter, another language, different tone or format) is a replace_text on its prompt / systemPrompt, not a new step.',
        '- Respond with ONLY the JSON object.',
    ].join('\n');
}

function buildEditUserMessage(wf, prompt) {
    return `Current automation:\n${JSON.stringify(describeWorkflow(wf), null, 1)}\n\nChange requested by the user: "${String(prompt).trim()}"\n\nReturn {"summary": …, "ops": [ … ]}.`;
}

// ---------- applying ----------

function setPath(obj, path, value) {
    const parts = String(path).split('.').filter(Boolean);
    if (!parts.length || parts.includes('__proto__')) return;
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object' || Array.isArray(cur[parts[i]])) cur[parts[i]] = {};
        cur = cur[parts[i]];
    }
    const last = parts[parts.length - 1];
    if (value === null) delete cur[last]; else cur[last] = value;
}
function getPath(obj, path) {
    let cur = obj;
    for (const p of String(path).split('.').filter(Boolean)) { if (cur == null) return undefined; cur = cur[p]; }
    return cur;
}

const TRUNC_MARK_RE = /…\[\d+ more chars[^\]]*\]$/;
const PLACEHOLDER_SECRET_RE = /^(<set>|<[^>]+>|\*+|x{4,}|your[_ -]|placeholder|changeme|token_here)/i;

// A secret may only be written when the user supplied it in their message.
function secretAllowed(value, prompt) {
    if (value == null || value === '') return false;
    const s = String(value).trim();
    if (PLACEHOLDER_SECRET_RE.test(s)) return false;
    return String(prompt || '').includes(s);
}

const DOW = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const SCHEDULE_FIELDS = ['intervalMs', 'anchorMs', 'cron', 'crons', 'runAt', 'weeklyTimes', 'scheduleMode', 'scheduleTime', 'scheduleDow', 'scheduleDom', 'scheduleMonths'];

function parseEvery(v) {
    if (typeof v === 'number' && v > 0) return v;
    const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)?\s*$/i.exec(String(v || ''));
    if (!m) return 0;
    const n = parseFloat(m[1]);
    const u = (m[2] || 'm').toLowerCase();
    const mult = u === 'ms' ? 1 : u.startsWith('s') ? 1000 : u.startsWith('m') ? 60000 : u.startsWith('h') ? 3600000 : u.startsWith('d') ? 86400000 : 604800000;
    return Math.round(n * mult);
}
function parseAt(v) {
    const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(String(v || ''));
    if (!m) return null;
    let h = parseInt(m[1], 10); const mi = parseInt(m[2] || '0', 10);
    const ap = (m[3] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (h > 23 || mi > 59) return null;
    return [h, mi];
}
function parseDays(days) {
    if (days == null) return null;
    const list = Array.isArray(days) ? days : String(days).split(/[\s,]+/);
    const out = new Set();
    for (const d of list) {
        if (typeof d === 'number' && d >= 0 && d <= 7) { out.add(d % 7); continue; }
        const s = String(d).toLowerCase().trim();
        if (!s) continue;
        if (s === 'weekdays' || s === 'weekday') { [1, 2, 3, 4, 5].forEach(x => out.add(x)); continue; }
        if (s === 'weekends' || s === 'weekend') { out.add(0); out.add(6); continue; }
        if (s === 'daily' || s === 'everyday' || s === 'every day') { [0, 1, 2, 3, 4, 5, 6].forEach(x => out.add(x)); continue; }
        const r = /^([a-z]+)-([a-z]+)$/.exec(s);
        if (r && DOW[r[1]] != null && DOW[r[2]] != null) { for (let i = DOW[r[1]]; ; i = (i + 1) % 7) { out.add(i); if (i === DOW[r[2]]) break; } continue; }
        if (DOW[s] != null) out.add(DOW[s]);
        else if (/^\d$/.test(s)) out.add(parseInt(s, 10) % 7);
    }
    return [...out].sort((a, b) => a - b);
}
const CRON_RE = /^\s*\S+\s+\S+\s+\S+\s+\S+\s+\S+\s*$/;

// Translate a schedule op into the editor's own field layout (the same fields
// the schedule chips write), replacing every schedule field so no stale form
// is left behind for the scheduler or the editor to misread.
function scheduleData(op, now = Date.now()) {
    const d = {};
    const every = op.every != null ? parseEvery(op.every) : (op.intervalMs ? Number(op.intervalMs) : 0);
    if (every) {
        Object.assign(d, { scheduleMode: 'interval', intervalMs: Math.max(5000, every), anchorMs: now, cron: '', crons: [], runAt: [], weeklyTimes: {} });
        return d;
    }
    if (op.at) {
        const t = parseAt(op.at);
        if (!t) throw new Error(`schedule: cannot read the time "${op.at}"`);
        const [h, m] = t;
        const time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        const days = parseDays(op.days);
        const weekly = days && days.length && days.length < 7;
        const cron = `${m} ${h} * * ${weekly ? days.join(',') : '*'}`;
        Object.assign(d, { scheduleMode: weekly ? 'weekly' : 'daily', scheduleTime: time, scheduleDow: weekly ? days : [], scheduleDom: [], scheduleMonths: [], cron, crons: [], runAt: [], weeklyTimes: {}, intervalMs: 0 });
        return d;
    }
    if (op.cron) {
        if (!CRON_RE.test(op.cron)) throw new Error(`schedule: "${op.cron}" is not a 5-field cron`);
        Object.assign(d, { scheduleMode: 'cron', cron: String(op.cron).trim(), crons: [], runAt: [], weeklyTimes: {}, intervalMs: 0 });
        return d;
    }
    const crons = Array.isArray(op.crons) ? op.crons.filter(c => CRON_RE.test(String(c))) : [];
    const runAt = Array.isArray(op.runAt) ? op.runAt.filter(Boolean).map(String) : [];
    if (crons.length || runAt.length) {
        Object.assign(d, { scheduleMode: 'calendar', crons, runAt, cron: '', weeklyTimes: {}, intervalMs: 0 });
        return d;
    }
    throw new Error('schedule: give "every", "at" (+ optional "days"), "cron", "crons" or "runAt"');
}

const CRED_FIELDS = { telegram: ['botToken', 'chatId'], 'trigger.telegram': ['botToken', 'chatId'], telegram_get: ['botToken'], slack: ['webhookUrl', 'botToken', 'channel'], 'trigger.slack': ['botToken', 'channel'] };
const CRED_FAMILY = { telegram: 'telegram', 'trigger.telegram': 'telegram', telegram_get: 'telegram', slack: 'slack', 'trigger.slack': 'slack' };

// Fill a new delivery step's blank credentials from an existing step of the same
// service, so "also send it to my Telegram" works without re-entering the token.
function inheritCredentials(node, nodes) {
    const fam = CRED_FAMILY[node.type];
    if (!fam) return [];
    const filled = [];
    for (const f of (CRED_FIELDS[node.type] || [])) {
        if (node.data[f]) continue;
        const donor = nodes.find(n => n !== node && CRED_FAMILY[n.type] === fam && n.data && n.data[f]);
        if (donor) { node.data[f] = donor.data[f]; filled.push(f); }
    }
    return filled;
}

function nextNodeId(used) {
    let i = 1;
    for (const id of used) { const m = /^n(\d+)$/.exec(id); if (m) i = Math.max(i, parseInt(m[1], 10) + 1); }
    while (used.has(`n${i}`)) i++;
    return `n${i}`;
}
function nextEdgeId(edges) {
    let i = 0;
    for (const e of edges) { const m = /^e(\d+)$/.exec(e.id || ''); if (m) i = Math.max(i, parseInt(m[1], 10)); }
    return () => `e${++i}`;
}

function asList(v) { return v == null ? [] : (Array.isArray(v) ? v : [v]).map(String).filter(Boolean); }

// Pull the op list out of whatever the model returned.
function normalizeOps(spec) {
    if (!spec || typeof spec !== 'object') return null;
    let ops = Array.isArray(spec) ? spec : (spec.ops || spec.operations || spec.changes || spec.edits);
    if (!Array.isArray(ops)) return null;
    ops = ops.filter(o => o && typeof o === 'object').slice(0, MAX_OPS).map(o => {
        const op = String(o.op || o.action || o.type || '').toLowerCase().replace(/[\s-]+/g, '_');
        const map = { update: 'set', set_fields: 'set', modify: 'set', edit: 'set', change: 'set', add_node: 'add', insert: 'add', create: 'add', delete: 'remove', remove_node: 'remove', delete_node: 'remove', link: 'connect', wire: 'connect', add_edge: 'connect', unlink: 'disconnect', remove_edge: 'disconnect', set_schedule: 'schedule', reschedule: 'schedule', rename_automation: 'rename', set_name: 'rename', replace: 'replace_text', edit_text: 'replace_text' };
        return { ...o, op: map[op] || op };
    });
    return ops;
}

// Apply ops to a COPY of the workflow. Returns { name, nodes, edges, applied[],
// skipped[], notes[], unknownTypes[] }. An op that cannot be applied is skipped
// with a reason rather than failing the whole edit, unless nothing applies.
function applyEditOps(wf, ops, { prompt = '', now = Date.now() } = {}) {
    const nodes = clone(wf.nodes || []);
    const edges = clone(wf.edges || []);
    let name = wf.name || '';
    const applied = [], skipped = [], notes = [], unknownTypes = [];
    const byId = () => new Map(nodes.map(n => [String(n.id), n]));
    const used = new Set(nodes.map(n => String(n.id)));
    const newIds = new Map();               // model's "new1" → real id
    const touched = new Set();
    const newEdgeId = nextEdgeId(edges);
    const resolveId = (id) => {
        if (id == null) return null;
        const s = String(id).trim();
        if (newIds.has(s)) return newIds.get(s);
        if (used.has(s)) return s;
        // tolerate the model naming a step by its label
        const hit = nodes.find(n => n.data && n.data.label && n.data.label.toLowerCase() === s.toLowerCase());
        return hit ? String(hit.id) : null;
    };
    const hasEdge = (s, t, h) => edges.some(e => e.source === s && e.target === t && (h == null || (e.sourceHandle || null) === h));
    const addEdge = (s, t, h) => {
        if (s === t || hasEdge(s, t, h || null)) return false;
        const n = byId().get(s);
        const e = { id: newEdgeId(), source: s, target: t };
        if (h && n && /^gate\./.test(n.type)) e.sourceHandle = String(h);
        edges.push(e); return true;
    };
    const writeField = (node, key, value) => {
        const leaf = String(key).split('.').pop();
        if (isSecretKey(leaf) && value !== null && !secretAllowed(value, prompt)) {
            const had = getPath(node.data, key);
            if (had) notes.push(`Kept the saved ${leaf} of “${node.data.label || node.id}” (the change did not include a new one).`);
            return false;
        }
        if (typeof value === 'string' && TRUNC_MARK_RE.test(value)) {
            notes.push(`Ignored a truncated copy of ${key} on “${node.data.label || node.id}”.`);
            return false;
        }
        setPath(node.data, key, value);
        return true;
    };
    const remapNew = (v) => {
        if (!newIds.size) return v;
        return engine.remapTemplateIds(v, newIds);
    };

    // Allocate ids for every added node first so ops can reference each other in
    // any order.
    for (const op of ops) {
        if (op.op !== 'add') continue;
        const raw = String(op.id || op.node || '').trim() || `new${newIds.size + 1}`;
        const real = nextNodeId(used);
        used.add(real);
        newIds.set(raw, real);
        op._realId = real;
    }

    for (const op of ops) {
        const tag = op.op;
        try {
            if (tag === 'rename') {
                const nm = String(op.name || op.value || '').trim();
                if (!nm) throw new Error('no name');
                name = nm.slice(0, 80); applied.push(op); continue;
            }
            if (tag === 'add') {
                const b = resolveBuiltin(op.kind || op.nodeType || op.type_key || op.type || (op.data && op.data.tool));
                if (!b) { unknownTypes.push(String(op.kind || op.type || '?')); throw new Error(`unknown step type "${op.kind || op.type}"`); }
                const data = { ...(b.defaults || {}) };
                const given = (op.data && typeof op.data === 'object') ? remapNew(clone(op.data)) : {};
                const node = { id: op._realId, type: b.type, position: null, data };
                data.label = String(op.label || (op.data && op.data.label) || b.label).slice(0, 80);
                for (const k of Object.keys(given)) writeField(node, k, given[k]);
                if (op.fields && typeof op.fields === 'object') for (const k of Object.keys(op.fields)) writeField(node, k, remapNew(op.fields[k]));
                if (b.defaults && b.defaults.tool) data.tool = b.defaults.tool;
                data.label = String(op.label || given.label || b.label).slice(0, 80);
                engine.normalizeNodeData && engine.normalizeNodeData(b.type, data);
                nodes.push(node);
                const filled = inheritCredentials(node, nodes);
                if (filled.length) notes.push(`“${data.label}” uses the ${filled.join(' and ')} already saved on your other ${CRED_FAMILY[node.type] === 'slack' ? 'Slack' : 'Telegram'} step.`);
                const after = asList(op.after || op.from || op.source).map(resolveId).filter(Boolean);
                const before = asList(op.before || op.to || op.target).map(resolveId).filter(Boolean);
                for (const a of after) for (const bf of before) {
                    // inserting between a connected pair: drop the direct link
                    const i = edges.findIndex(e => e.source === a && e.target === bf);
                    if (i !== -1) {
                        const h = edges[i].sourceHandle;
                        edges.splice(i, 1);
                        addEdge(a, node.id, h);
                    }
                }
                for (const a of after) if (!hasEdge(a, node.id)) addEdge(a, node.id, op.branch || null);
                for (const bf of before) addEdge(node.id, bf, null);
                touched.add(node.id);
                applied.push(op); continue;
            }
            const nodeId = resolveId(op.node || op.id || op.target_node);
            if (tag === 'set') {
                const n = nodeId && byId().get(nodeId);
                if (!n) throw new Error(`no step "${op.node || op.id}"`);
                const fields = op.fields || op.data || op.set || op.values;
                if (!fields || typeof fields !== 'object') throw new Error('no fields');
                let any = false;
                for (const k of Object.keys(fields)) {
                    if (k === 'id' || k === 'type') continue;
                    if (n.type === 'trigger.schedule' && SCHEDULE_FIELDS.includes(k)) {
                        // a raw schedule field — route it through the schedule translator
                        const sOp = k === 'intervalMs' ? { every: Number(fields[k]) } : k === 'cron' ? { cron: fields[k] } : k === 'crons' ? { crons: fields[k] } : k === 'runAt' ? { runAt: fields[k] } : null;
                        if (sOp) { Object.assign(n.data, scheduleData(sOp, now)); any = true; }
                        continue;
                    }
                    let v = remapNew(fields[k]);
                    if (k === 'label') { n.data.label = String(v || '').slice(0, 80) || n.data.label; any = true; continue; }
                    if (writeField(n, k, v)) any = true;
                }
                if (!any) throw new Error('nothing to change');
                engine.normalizeNodeData && engine.normalizeNodeData(n.type, n.data);
                touched.add(n.id); applied.push(op); continue;
            }
            if (tag === 'replace_text') {
                const n = nodeId && byId().get(nodeId);
                if (!n) throw new Error(`no step "${op.node}"`);
                const field = String(op.field || op.path || 'prompt');
                const cur = getPath(n.data, field);
                if (typeof cur !== 'string') throw new Error(`“${n.data.label || n.id}” has no text field ${field}`);
                const find = String(op.find ?? op.search ?? op.old ?? '');
                const rep = String(remapNew(op.replace ?? op.with ?? op.new ?? ''));
                let next = null;
                if (find && cur.includes(find)) next = cur.split(find).join(rep);
                else if (find) {
                    // whitespace-tolerant match
                    const esc = find.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
                    const re = new RegExp(esc);
                    if (esc && re.test(cur)) next = cur.replace(re, () => rep);
                } else if (op.append) next = cur + String(op.append);
                if (next == null) throw new Error(`could not find the text to replace in ${field}`);
                setPath(n.data, field, next);
                touched.add(n.id); applied.push(op); continue;
            }
            if (tag === 'remove') {
                const n = nodeId && byId().get(nodeId);
                if (!n) throw new Error(`no step "${op.node || op.id}"`);
                const ins = edges.filter(e => e.target === n.id);
                const outs = edges.filter(e => e.source === n.id);
                for (let i = edges.length - 1; i >= 0; i--) if (edges[i].source === n.id || edges[i].target === n.id) edges.splice(i, 1);
                nodes.splice(nodes.indexOf(n), 1);
                if (op.rewire !== false) for (const a of ins) for (const b of outs) {
                    // only reconnect when the target has no other input left
                    if (!edges.some(e => e.target === b.target)) addEdge(a.source, b.target, a.sourceHandle || null);
                }
                // templates pointing at the removed step now dangle — the validator reports them
                applied.push(op); continue;
            }
            if (tag === 'connect' || tag === 'disconnect') {
                const s = resolveId(op.from || op.source), t = resolveId(op.to || op.target);
                if (!s || !t) throw new Error(`unknown step in ${tag}`);
                if (tag === 'connect') {
                    if (!addEdge(s, t, op.branch || op.sourceHandle || op.handle || null)) throw new Error('already connected');
                } else {
                    const before = edges.length;
                    for (let i = edges.length - 1; i >= 0; i--) if (edges[i].source === s && edges[i].target === t) edges.splice(i, 1);
                    if (edges.length === before) throw new Error('not connected');
                }
                applied.push(op); continue;
            }
            if (tag === 'schedule') {
                let n = nodeId && byId().get(nodeId);
                if (!n || n.type !== 'trigger.schedule') n = nodes.find(x => x.type === 'trigger.schedule');
                if (!n) {
                    // switch a manual trigger to a schedule
                    const man = nodes.find(x => x.type === 'trigger.manual');
                    if (!man) throw new Error('this automation has no schedule trigger');
                    man.type = 'trigger.schedule';
                    man.data = { label: 'Schedule' };
                    n = man;
                }
                const keep = {};
                for (const k of Object.keys(n.data)) if (!SCHEDULE_FIELDS.includes(k)) keep[k] = n.data[k];
                n.data = { ...keep, ...scheduleData(op, now) };
                touched.add(n.id); applied.push(op); continue;
            }
            if (tag === 'enable' || tag === 'disable') {
                const n = nodeId && byId().get(nodeId);
                if (!n) throw new Error(`no step "${op.node}"`);
                if (tag === 'disable') n.data.disabled = true; else delete n.data.disabled;
                touched.add(n.id); applied.push(op); continue;
            }
            throw new Error(`unknown operation "${op.op}"`);
        } catch (e) {
            skipped.push({ op, reason: e.message });
        }
    }

    engine.sanitizeEdgeHandles && engine.sanitizeEdgeHandles(nodes, edges);
    placeNewNodes(nodes, edges);
    return { name, nodes, edges, applied, skipped, notes, unknownTypes, touched: [...touched] };
}

// Give new nodes a position next to what feeds them, nudged clear of overlaps.
function placeNewNodes(nodes, edges) {
    const placed = nodes.filter(n => n.position && typeof n.position.x === 'number');
    let maxX = 0; for (const n of placed) maxX = Math.max(maxX, n.position.x);
    const taken = (x, y) => placed.some(p => Math.abs(p.position.x - x) < 180 && Math.abs(p.position.y - y) < 70);
    for (const n of nodes) {
        if (n.position && typeof n.position.x === 'number') continue;
        const inc = edges.find(e => e.target === n.id && nodes.find(x => x.id === e.source && x.position));
        const src = inc && nodes.find(x => x.id === inc.source);
        let x = src ? src.position.x + 240 : maxX + 240;
        let y = src ? src.position.y : 100;
        let guard = 0;
        while (taken(x, y) && guard++ < 20) y += 90;
        n.position = { x, y };
        placed.push(n);
    }
}

const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function fmtEvery(ms) {
    const units = [[604800000, 'week'], [86400000, 'day'], [3600000, 'hour'], [60000, 'minute'], [1000, 'second']];
    for (const [u, n] of units) if (ms >= u && ms % u === 0) { const k = ms / u; return k === 1 ? `every ${n}` : `every ${k} ${n}s`; }
    return `every ${Math.round(ms / 1000)} seconds`;
}
function fmtDays(list) {
    const s = [...list].sort((a, b) => a - b).join(',');
    if (s === '1,2,3,4,5') return 'weekdays';
    if (s === '0,6') return 'weekends';
    if (s === '0,1,2,3,4,5,6') return 'every day';
    return list.map(d => DOW_NAMES[d] || d).join(', ');
}
function fmtCron(c) {
    const m = /^(\d+)\s+(\d+)\s+\*\s+\*\s+(\S+)$/.exec(String(c || '').trim());
    if (m) {
        const time = `${m[2].padStart(2, '0')}:${m[1].padStart(2, '0')}`;
        if (m[3] === '*') return `daily at ${time}`;
        const days = parseDays(m[3].split(',').flatMap(x => { const r = /^(\d)-(\d)$/.exec(x); if (!r) return [x]; const o = []; for (let i = +r[1]; i <= +r[2]; i++) o.push(i); return o; }).map(x => /^\d$/.test(x) ? Number(x) : x));
        return `${fmtDays(days)} at ${time}`;
    }
    const h = /^0\s+\*\/(\d+)\s+\*\s+\*\s+\*$/.exec(String(c || '').trim());
    if (h) return `every ${h[1]} hours`;
    return `cron “${c}”`;
}
// Plain-English description of a schedule trigger's timing.
function describeSchedule(d) {
    d = d || {};
    const crons = Array.isArray(d.crons) ? d.crons.filter(Boolean) : [];
    const runAt = Array.isArray(d.runAt) ? d.runAt.filter(Boolean) : [];
    if (d.cron && String(d.cron).trim()) return fmtCron(d.cron);
    if (crons.length || runAt.length) return [...crons.map(fmtCron), ...runAt.map(r => `once on ${r}`)].join('; ');
    if (Number(d.intervalMs) > 0) return fmtEvery(Number(d.intervalMs));
    return 'no schedule set';
}

// Delivery steps added by the edit that still lack what they need to send.
function missingCredentialNotes(proposed, saved) {
    const had = new Set(((saved && saved.nodes) || []).map(n => String(n.id)));
    const out = [];
    for (const n of (proposed.nodes || [])) {
        if (had.has(String(n.id))) continue;
        const d = n.data || {};
        const label = d.label || n.id;
        if (n.type === 'telegram' || n.type === 'trigger.telegram') {
            const miss = ['botToken', 'chatId'].filter(f => !d[f]);
            if (miss.length) out.push(`“${label}” needs its ${miss.join(' and ')} — add ${miss.length > 1 ? 'them' : 'it'} in the step's settings.`);
        } else if (n.type === 'slack') {
            if (!d.webhookUrl && !(d.botToken && d.channel)) out.push(`“${label}” needs a Slack webhook URL (or a bot token and channel) — add it in the step's settings.`);
        } else if (n.type === 'trigger.slack' && !(d.botToken && d.channel)) {
            out.push(`“${label}” needs a Slack bot token and channel — add them in the step's settings.`);
        }
    }
    return out;
}

module.exports = {
    missingCredentialNotes,
    describeSchedule,
    describeWorkflow,
    buildEditSystemPrompt,
    buildEditUserMessage,
    normalizeOps,
    applyEditOps,
    scheduleData,
    kindOf,
    resolveBuiltin,
    secretAllowed,
};
