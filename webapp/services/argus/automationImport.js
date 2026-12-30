/**
 * Old automations → Argus schedules.
 *
 * An automation was a graph of steps. What it did stood in the steps — the
 * feeds it read, the instructions its model was given, the file it made,
 * where the result went — and not in its one-line description (which the
 * builder stored cut short). convert() reads the graph and writes all of that
 * down as the details of a schedule, so the task Argus runs is the task the
 * automation ran.
 *
 * Pure: no files, no network. Keys and tokens never go into the text.
 */
'use strict';

const clip = (s, n) => { const t = String(s == null ? '' : s); return t.length > n ? `${t.slice(0, Math.max(0, n - 1)).trimEnd()}…` : t; };
const oneLine = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const MAX_DETAILS = 12000;
const MAX_BLOCK = 6000;

// ── nothing secret leaves the automation ──────────────────────────────────
const SECRET_KEY_RE = /(token|secret|passw(?:or)?d|api[-_ ]?key|apikey|authori[sz]ation|bearer|cookie|credential|private[-_ ]?key|webhook|chat[-_ ]?id|session[-_ ]?id)/i;
const SECRET_VALUE_RES = [
    /\b\d{6,}:[A-Za-z0-9_-]{12,}/g,                                   // a Telegram bot token, whole or cut short
    /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g,
    /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g,
    /(https:\/\/api\.telegram\.org\/bot)[^/\s"']+/g,
];
const SECRET_QUERY_RE = /([?&](?:api[-_]?key|apikey|key|token|access_token|auth|secret|sig|signature|password)=)(?!\[left out\])[^&\s"'#]+/gi;
const LEFT_OUT = '[left out]';

/** Text with everything that looks like a credential taken out. */
function scrub(text) {
    let t = String(text == null ? '' : text);
    for (const re of SECRET_VALUE_RES) t = t.replace(re, (m, keep) => (typeof keep === 'string' && m.startsWith(keep) ? `${keep}${LEFT_OUT}` : LEFT_OUT));
    return t.replace(SECRET_QUERY_RE, `$1${LEFT_OUT}`);
}
/** Lines of prose that hand over a key ("Key: 123:ABC", "my bot token is …") are dropped whole. */
function dropSecretLines(text) {
    return String(text == null ? '' : text).split('\n')
        .filter(l => !/\b(key|token|secret|password|chat ?id|bot)\b[^a-z]{0,6}[:=]?\s*\S*\d{5,}/i.test(l) && !/\d{6,}:[A-Za-z0-9_-]{12,}/.test(l))
        .join('\n');
}
/** A tool's arguments without anything secret: [clean object, how many values were left out]. */
function safeArgs(args) {
    let left = 0;
    const walk = (v, key = '') => {
        if (v == null) return v;
        if (key && SECRET_KEY_RE.test(key)) { left++; return undefined; }
        if (typeof v === 'string') { const s = scrub(v); if (s !== v) left++; return s; }
        if (Array.isArray(v)) return v.map(x => walk(x)).filter(x => x !== undefined);
        if (typeof v === 'object') {
            const o = {};
            for (const [k, x] of Object.entries(v)) { const c = walk(x, k); if (c !== undefined) o[k] = c; }
            return o;
        }
        return v;
    };
    return [walk(args) || {}, left];
}

// ── reading the graph ─────────────────────────────────────────────────────
const isTrigger = n => /^trigger\./.test(String(n && n.type));
const dataOf = n => (n && n.data && typeof n.data === 'object' ? n.data : {});
const NODE_WORDS = {
    model: 'the model step', tool: 'a tool step', web_search: 'the web search', fetch_url: 'the page read', db_store: 'the remembered items',
    db_query: 'the stored items', track_changes: 'the comparison with the last run', parse_json: 'the parsed data', render_html: 'the page', export_file: 'the file',
    merge: 'the merged results', map: 'the per-item step', set: 'a value', telegram_get: 'the Telegram messages',
};
const labelOf = n => oneLine(dataOf(n).label) || NODE_WORDS[n.type] || String(n.type || 'a step');

/** The steps in the order they ran: triggers first, then along the connections. */
function ordered(nodes, edges) {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const indeg = new Map(nodes.map(n => [n.id, 0]));
    const next = new Map(nodes.map(n => [n.id, []]));
    for (const e of Array.isArray(edges) ? edges : []) {
        if (!e || !byId.has(e.source) || !byId.has(e.target) || e.source === e.target) continue;
        next.get(e.source).push(e.target); indeg.set(e.target, indeg.get(e.target) + 1);
    }
    const idx = new Map(nodes.map((n, i) => [n.id, i]));
    const cmp = (a, b) => (isTrigger(b) - isTrigger(a)) || idx.get(a.id) - idx.get(b.id);
    const ready = nodes.filter(n => indeg.get(n.id) === 0).sort(cmp);
    const out = [], seen = new Set();
    while (ready.length) {
        const n = ready.shift();
        if (seen.has(n.id)) continue;
        seen.add(n.id); out.push(n);
        const more = [];
        for (const t of next.get(n.id)) { indeg.set(t, indeg.get(t) - 1); if (indeg.get(t) <= 0 && !seen.has(t)) more.push(byId.get(t)); }
        ready.push(...more.sort(cmp));
    }
    for (const n of nodes) if (!seen.has(n.id)) out.push(n);        // a loop in the graph: the rest in file order
    return out;
}

/** {{nodes.n3.title}} → words a person (and a model) can read. */
function refWords(expr, labels, types = null) {
    const e = String(expr || '').trim();
    let m = /^nodes\.([A-Za-z0-9_-]+)(?:\.(.+))?$/.exec(e);
    if (m) {
        const label = labels.get(m[1]) || 'an earlier step';
        const type = (types && types.get(m[1])) || '';
        const f = String(m[2] || '').replace(/\.\*\./g, ' of each ').replace(/\.\*$/, '').replace(/\[(\d+)\]/g, ' $1').replace(/[._]/g, ' ').trim();
        if (type === 'db_store') return /^new\b/i.test(f) || !f ? '[the new items]' : `[${f} of the remembered items]`;
        if (type === 'track_changes') return /^(changed|diff|changes|added)\b/i.test(f) ? '[what changed since the run before]' : '[the comparison with the run before]';
        if (!f || /^(output|result|results|text|content|data|answer|items)$/i.test(f)) return `[the result of “${label}”]`;
        if (/^new$/i.test(f)) return `[the new items from “${label}”]`;
        return `[${f} from “${label}”]`;
    }
    m = /^item(?:\.(.+))?$/.exec(e);
    if (m) return m[1] ? `[each item's ${m[1].replace(/[._]/g, ' ')}]` : '[each item]';
    if (/^last\b/i.test(e)) return '[the result of the step before]';
    if (/^(trigger|input|payload|message)\b/i.test(e)) return '[what started the run]';
    if (/^(date|today|now|time)\b/i.test(e)) return '[today\'s date]';
    return `[${e}]`;
}
const human = (text, labels, types = null) => String(text == null ? '' : text).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, x) => refWords(x, labels, types));

function hostOf(url) {
    const m = /^[a-z]+:\/\/([^/?#\s]+)/i.exec(String(url || ''));
    return m ? m[1].replace(/^www\./, '') : '';
}
const GENERIC_LABEL_RE = /^(tool|a tool step|http(?:s)? ?request|fetch(?: url| page)?|web search|the web search|the page read|search|rss|feed|read page|request|api call|get|download)$/i;
/** "SecurityWeek (RSS)" → "SecurityWeek"; a label that names nothing → the site. */
function sourceName(label, url) {
    const l = oneLine(label).replace(/\((?:[^)]*\b(?:rss|feed|atom|fallback|api|json|page|site|http)\b[^)]*)\)/gi, ' ')
        .replace(/\b(?:rss|atom)(?:\s+feed)?\b/gi, ' ').replace(/\bfallback\b/gi, ' ').replace(/\s+/g, ' ').replace(/[\s·:–—-]+$/g, '').trim();
    return (!l || GENERIC_LABEL_RE.test(l)) ? (hostOf(url) || l || 'Source') : l;
}

// ── a design template inside a model's instructions ───────────────────────
/**
 * Instructions that carry a whole HTML page ("…follow this template:
 * <!DOCTYPE html>…</html>"): the page and the words around it.
 * The LAST complete page counts (people paste a newer one under an older
 * head); notes that stood in comments before it are kept as words.
 * @returns {null | {before:string, after:string, code:string, notes:string, title:string}}
 */
function splitTemplate(text) {
    const s = String(text || '');
    const end = /<\/html\s*>/gi;
    let endAt = -1, m;
    while ((m = end.exec(s))) endAt = m.index + m[0].length;
    if (endAt < 0) return null;
    const starts = [];
    const start = /<!DOCTYPE\s+html[^>]*>|<html[\s>]/gi;
    while ((m = start.exec(s)) && m.index < endAt) {
        // "<html" right behind its own doctype is the same page.
        const prev = starts[starts.length - 1];
        if (prev != null && /^<html/i.test(m[0]) && /^<!DOCTYPE[^>]*>\s*$/i.test(s.slice(prev, m.index))) continue;
        starts.push(m.index);
    }
    if (!starts.length) return null;
    let from = -1;
    for (let i = starts.length - 1; i >= 0; i--) { if (/<body[\s>]/i.test(s.slice(starts[i], endAt)) && /<\/body\s*>/i.test(s.slice(starts[i], endAt))) { from = starts[i]; break; } }
    if (from < 0) return null;
    const code = s.slice(from, endAt).trim();
    if (code.length < 400) return null;
    // What stood between the first page marker and the page that counts.
    const lead = s.slice(starts[0], from);
    const flat = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const said = ` ${flat(s.slice(0, starts[0]))} `;
    const lines = [...lead.matchAll(/<!--([\s\S]*?)-->/g)].map(x => x[1]).join('\n').split('\n')
        .map(l => l.replace(/^\s+|\s+$/g, '')).filter(l => l && !/^[=*#_-]{3,}$/.test(l))
        .filter(l => /:$/.test(l) || !said.includes(` ${flat(l)} `));
    // A heading with nothing left under it says nothing.
    const notes = lines.filter((l, i) => !/:$/.test(l) || (lines[i + 1] && !/:$/.test(lines[i + 1]))).join('\n');
    const title = oneLine((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(code) || [])[1] || '').replace(/&amp;/g, '&').replace(/&mdash;|&#8212;/g, '—');
    return { before: s.slice(0, starts[0]).trimEnd(), after: s.slice(endAt).trim(), code, notes: notes.trim(), title };
}
const fileSlug = s => (oneLine(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'template');

// ── what each kind of step was ────────────────────────────────────────────
const PAGE_TOOLS = /^(fetch_url|scrapling_fetch|playwright_fetch|download_html|web)$/;
const FILE_MAKERS = /^(html_to_pdf|create_pdf|create_docx|create_xlsx|create_pptx|create_file|create_report|export_file|render_html|chart_plot|markdown_to_\w+|convert_\w+|make_downloadable)$/;
// What a tool of the automation is called now (the six old web tools are one).
const TOOL_NOW = { fetch_url: 'web', web_search: 'web', scrapling_fetch: 'web', playwright_fetch: 'web', playwright_interact: 'web', crawl_pages: 'web' };
const OP_WORDS = {
    '==': 'is', '!=': 'is not', '>': 'is more than', '<': 'is less than', '>=': 'is at least', '<=': 'is at most',
    contains: 'contains', not_contains: 'does not contain', startsWith: 'starts with', endsWith: 'ends with', matches: 'matches the pattern',
    empty: 'is empty', not_empty: 'is not empty', truthy: 'is not empty',
};
const extOf = name => (/\.([a-z0-9]{2,5})$/i.exec(String(name || '')) || [])[1] || '';
const hasRef = v => /\{\{[\s\S]*?\}\}/.test(String(v || ''));

function compactArgs(args, labels, types = null) {
    const parts = [];
    for (const [k, v] of Object.entries(args || {})) {
        if (v == null || v === '' || k === 'purpose') continue;
        const s = typeof v === 'string' ? human(v, labels, types) : JSON.stringify(v);
        parts.push(`${k}: ${clip(oneLine(s), 160)}`);
        if (parts.length >= 6) break;
    }
    return parts.join('; ');
}

/**
 * One automation as a schedule.
 * @param {object} w   {id, name, description, nodes:[{id,type,data}], edges:[{source,target}]}
 * @returns {{
 *   wf:string, name:string, text:string, details:string, template:null|{name:string,code:string},
 *   output:null|{name:string,formats:string[]}, asMessage:boolean, tools:string[],
 *   time:string, days:number[], every:number, timed:boolean,
 *   telegram:null|{botToken:string,chatId:string}, slack:null|{webhookUrl:string}, leftOut:number }}
 */
function convert(w) {
    const nodes = (Array.isArray(w && w.nodes) ? w.nodes : []).filter(n => n && n.id && n.type);
    const labels = new Map(nodes.map(n => [n.id, labelOf(n)]));
    const types = new Map(nodes.map(n => [n.id, String(n.type)]));
    const flow = ordered(nodes, w && w.edges);
    const name = oneLine(w && w.name) || 'Automation';
    const H = t => human(scrub(t), labels, types);

    const sources = [], fresh = [], reads = [], writes = [], did = [], results = [], goes = [], notes = [];
    const tools = new Set();
    let template = null, output = null, asMessage = false, leftOut = 0, stopsWhenNothing = false;
    let telegram = null, slack = null;
    const seenSource = new Set();
    const freshNodes = new Set();          // steps whose ".new" / ".changed" a later gate reads
    const modelNodes = new Set(nodes.filter(n => n.type === 'model').map(n => n.id));
    const addSource = (how, target, label) => {
        const t = oneLine(target);
        if (!t) return;
        const key = `${how}|${t.toLowerCase().replace(/\/+$/, '')}`;
        if (seenSource.has(key)) return;
        seenSource.add(key);
        sources.push({ how, target: t, name: how === 'search' ? '' : sourceName(label, t) });
    };
    const addResult = (file, what = '') => {
        const f = oneLine(file);
        if (!f && !what) return;
        if (f && results.some(r => r.file.toLowerCase() === f.toLowerCase())) return;
        results.push({ file: f, what });
        const ext = extOf(f).toLowerCase();
        if (f && /^(pdf|html?|docx|xlsx|pptx|md|txt|csv|json|png)$/.test(ext)) {
            const base = f.replace(/\.[a-z0-9]{2,5}$/i, '');
            if (!output) output = { name: base, formats: [] };
            const fmt = ext === 'htm' ? 'html' : ext;
            if (output.name === base && !output.formats.includes(fmt)) output.formats.push(fmt);
        }
    };
    const modelBlock = (label, d, each = false) => {
        let system = scrub(String(d.systemPrompt || '')), prompt = scrub(String(d.prompt || ''));
        for (const which of ['system', 'prompt']) {
            const cut = splitTemplate(which === 'system' ? system : prompt);
            if (!cut) continue;
            if (!template) template = { name: `${fileSlug(cut.title || name)}.html`, code: cut.code, title: cut.title };
            const kept = [cut.before, cut.notes ? `Notes that stood in the template:\n${cut.notes}` : '', cut.after].filter(Boolean).join('\n\n').trim();
            if (which === 'system') system = kept; else prompt = kept;
        }
        writes.push({ label, system: human(system, labels, types).trim(), prompt: human(prompt, labels, types).trim(), each });
    };
    const toolStep = (n, toolName, rawArgs, label) => {
        const [args, left] = safeArgs(rawArgs);
        leftOut += left;
        const t = String(toolName || '');
        tools.add(TOOL_NOW[t] || t);
        const url = args.url || args.link || args.href || '';
        if (t === 'parse_rss') { addSource('RSS feed', url, label); return; }
        if (t === 'web_search' || (t === 'web' && args.query && !url)) { addSource('search', H(args.query || args.q || ''), label); return; }
        if (PAGE_TOOLS.test(t) && url) {
            if (hasRef(url)) reads.push(`Read the page at ${H(url)}${args.maxLength ? ` (up to ${Number(args.maxLength).toLocaleString('en-US')} characters)` : ''}.`);
            else addSource('page', url, label);
            return;
        }
        if (t === 'crawl_pages' && url) { addSource('site, several pages', url, label); return; }
        if (t === 'count_entries' && url) { addSource('page', url, label); did.push(`Counted the dated entries on ${hostOf(url) || 'that page'}${args.groupBy ? ` per ${args.groupBy}` : ''}.`); return; }
        if (t === 'http_request') {
            const method = String(args.method || 'GET').toUpperCase();
            if (['GET', 'HEAD'].includes(method) && url && !hasRef(url)) { addSource('data request', url, label); return; }
            did.push(`Sent a ${method} request to ${H(url) || 'an address'}${args.body ? ` with ${clip(oneLine(H(typeof args.body === 'string' ? args.body : JSON.stringify(args.body))), 200)}` : ''}.`);
            return;
        }
        if (t === 'track_changes') { freshNodes.add(n.id); fresh.push(`It compared ${url ? hostOf(url) || 'the page' : 'what it had read'} with the run before (track_changes keeps the earlier copy) and went on only when something had changed.`); return; }
        if (t === 'send_file' || /^telegram|^slack/.test(t)) { goes.push({ where: /slack/i.test(`${t} ${args.to || ''}`) ? 'Slack' : 'Telegram', file: oneLine(args.path || args.file || ''), text: H(args.caption || args.text || '') }); return; }
        if (FILE_MAKERS.test(t)) {
            const file = args.outputName || args.filename || args.fileName || args.name || args.savePath || args.filePath || args.path || '';
            addResult(String(file).split('/').pop(), t === 'html_to_pdf' ? 'made from the HTML page' : '');
            return;
        }
        if (t === 'download_file' && url) { did.push(`Downloaded ${H(url)}${args.savePath ? ` (kept as ${args.savePath})` : ''}.`); return; }
        const shown = compactArgs(args, labels, types);
        did.push(`${label && !GENERIC_LABEL_RE.test(label) ? `${label}: ` : ''}used ${t}${shown ? ` (${shown})` : ''}.`);
    };

    let timed = false, time = '08:00', every = 0, days = [0, 1, 2, 3, 4, 5, 6], startedBy = '';
    for (const n of flow) {
        const d = dataOf(n), label = labelOf(n), type = String(n.type);
        // A file a step handed over ("deliver this as Cyber News.pdf").
        if (d.artifactName && typeof d.artifactName === 'string' && !/^(telegram|slack|send_file)$/.test(type)) addResult(d.artifactName);
        if (isTrigger(n)) {
            if (type === 'trigger.schedule') {
                const cron = oneLine(d.cron || (Array.isArray(d.crons) && d.crons[0]) || '').split(/\s+/);
                if (cron.length === 5 && /^\d+$/.test(cron[0]) && /^\d+$/.test(cron[1])) {
                    timed = true;
                    time = `${cron[1].padStart(2, '0')}:${cron[0].padStart(2, '0')}`;
                    if (/^[0-6](,[0-6])*$/.test(cron[4])) days = cron[4].split(',').map(Number);
                    else if (cron[4] === '1-5') days = [1, 2, 3, 4, 5];
                } else if (Number(d.intervalMs) > 0) { timed = true; every = Math.max(5, Math.min(24 * 60, Math.round(Number(d.intervalMs) / 60000))); }
            } else startedBy = type === 'trigger.webhook' ? 'a call to its web address' : type === 'trigger.telegram' ? 'a Telegram message' : type === 'trigger.slack' ? 'a Slack message' : 'hand';
            continue;
        }
        if (type === 'tool' || type === 'web_search' || type === 'fetch_url') {
            if (type === 'web_search') toolStep(n, 'web_search', { query: d.query, limit: d.limit }, label);
            else if (type === 'fetch_url') toolStep(n, 'fetch_url', { url: d.url, maxLength: d.maxLength }, label);
            else if (d.tool) toolStep(n, d.tool, (d.args && typeof d.args === 'object') ? d.args : {}, label);
            continue;
        }
        if (type === 'model') { modelBlock(label, d); continue; }
        if (type === 'map') {
            const items = H(d.items || '');
            if (String(d.action || '') === 'model' || (!d.tool && (d.prompt || d.systemPrompt))) { modelBlock(label, d, true); continue; }
            const [args] = safeArgs((d.args && typeof d.args === 'object') ? d.args : {});
            const t = String(d.tool || '');
            tools.add(TOOL_NOW[t] || t);
            const url = args.url || '';
            const ofWhat = (items || 'the items').replace(/^\[(.*)\]$/, '$1');
            const own = /^\s*\{\{\s*item\.(link|url|href|permalink)\s*\}\}\s*$/i.test(String(url));
            if (PAGE_TOOLS.test(t) && url) reads.push(`For each of ${ofWhat} it read the page ${own ? 'behind the item\'s link' : `at ${H(url)}`}.`);
            else if (t) reads.push(`For each of ${ofWhat} it used ${t}${compactArgs(args, labels, types) ? ` (${compactArgs(args, labels, types)})` : ''}.`);
            continue;
        }
        if (type === 'db_store') {
            freshNodes.add(n.id);
            const keys = oneLine(d.key || '').split(/[\s,]+/).filter(Boolean);
            fresh.push(`It remembered what it had already handled${d.table ? ` (list “${oneLine(d.table)}”)` : ''}${keys.length ? `, telling items apart by their ${keys.join(' or ')}` : ''}, and went on only with the items that were new.`);
            continue;
        }
        if (type === 'track_changes') {
            freshNodes.add(n.id);
            fresh.push(`It compared ${d.url ? hostOf(d.url) || 'the page' : 'what it had read'} with the run before and went on only when something had changed (track_changes keeps the earlier copy).`);
            tools.add('track_changes');
            continue;
        }
        if (type === 'gate.if' || type === 'gate.filter') {
            const c = (d.condition && typeof d.condition === 'object') ? d.condition : {};
            const refs = [...String(`${c.left || ''} ${c.right || ''}`).matchAll(/\{\{\s*nodes\.([A-Za-z0-9_-]+)/g)].map(x => x[1]);
            if (type === 'gate.if' && refs.some(id => freshNodes.has(id)) && /^(not_empty|truthy|==|!=|>|contains)$/.test(String(c.op || ''))) { stopsWhenNothing = true; continue; }
            const words = `${H(c.left || '')} ${OP_WORDS[c.op] || c.op || 'is set'}${c.right != null && c.right !== '' ? ` ${H(c.right)}` : ''}`.trim();
            did.push(type === 'gate.filter' ? `Kept only the items where ${words}.` : `Went on only if ${words}.`);
            continue;
        }
        if (type === 'gate.switch') { did.push(`Chose what to do next from ${H(d.value || d.on || 'a value')}.`); continue; }
        if (type === 'db_query') { did.push(`Looked up what it had stored before${d.table ? ` (list “${oneLine(d.table)}”)` : ''}.`); continue; }
        if (type === 'render_html') { addResult('', 'an HTML page'); continue; }
        if (type === 'export_file') { addResult(d.filename ? `${String(d.filename).replace(/\.[a-z0-9]{2,5}$/i, '')}.${String(d.format || extOf(d.filename) || 'txt').toLowerCase()}` : '', d.format ? `a ${String(d.format).toUpperCase()} file` : 'a file'); continue; }
        if (type === 'telegram' || type === 'slack' || type === 'send_file') {
            const where = type === 'slack' || /slack/i.test(String(d.to || d.channel || '')) ? 'Slack' : 'Telegram';
            if (where === 'Telegram' && d.botToken && d.chatId && !telegram) telegram = { botToken: String(d.botToken), chatId: String(d.chatId) };
            if (where === 'Slack' && d.webhookUrl && !slack) slack = { webhookUrl: String(d.webhookUrl) };
            const rawText = String(d.text || d.caption || '');
            // The message WAS a model's reply: that reply is what gets sent.
            const only = /^\s*\{\{\s*nodes\.([A-Za-z0-9_-]+)(?:\.(?:output|text|content|result|answer))?\s*\}\}\s*$/.exec(rawText);
            if (only && modelNodes.has(only[1])) asMessage = true;
            goes.push({ where, file: oneLine(d.artifactName || d.attachFile || d.path || ''), text: only ? '' : H(rawText), model: !!only });
            continue;
        }
        if (type === 'telegram_get') { notes.push('It read the latest messages sent to its Telegram bot. Argus does not read a bot\'s inbox; give it what it needs in these details instead.'); continue; }
        if (type === 'note' && (d.text || d.content)) { notes.push(clip(oneLine(scrub(d.text || d.content)), 400)); continue; }
        // merge, parse_json, set, delay, output: plumbing between steps, nothing to carry over.
    }

    // ── the task in one line: the person's own words where they are usable ─
    const text = taskLine(w);

    // ── the details ───────────────────────────────────────────────────────
    const L = [`Carried over from the automation “${name}”. This is what it did; do the same.`];
    if (sources.length) {
        L.push('', 'WHERE TO LOOK');
        for (const s of sources) L.push(s.how === 'search' ? `- Web search for: ${s.target}` : `- ${s.name} (${s.how}): ${s.target}`);
        if (sources.some(s => s.how === 'RSS feed')) L.push('A feed lists its newest items first; the latest 20 or so of each are enough for one run.');
    }
    if (fresh.length) {
        L.push('', 'ONLY WHAT IS NEW', ...fresh);
        if (stopsWhenNothing) L.push('When nothing was new it stopped there and produced nothing.');
    }
    if (reads.length) L.push('', 'THEN READ', ...reads, 'When there are many new items, read the ones that go into the result, not all of them — and read those in full.');
    if (did.length) L.push('', 'ALSO', ...did.map(x => `- ${x}`));
    if (writes.length) {
        L.push('', 'WHAT TO WRITE');
        for (const b of writes) {
            const head = writes.length > 1 || b.each ? `${b.label}${b.each ? ' (once for each item)' : ''}: ` : '';
            if (b.system) L.push(`${head}The instructions its model was given:`, clip(b.system, MAX_BLOCK));
            if (b.prompt) L.push(b.system ? `What it then asked the model: ${clip(b.prompt, 1500)}` : `${head}What its model was asked:`, ...(b.system ? [] : [clip(b.prompt, MAX_BLOCK)]));
        }
    }
    if (template) {
        L.push('', 'DESIGN',
            `The page keeps the look of the HTML template${template.title ? ` “${template.title}”` : ''} that is attached to this schedule (its styling is used as it is).`,
            'The instructions above were written for a model whose whole reply was the finished page. Here the page is built into the template, so what they say about tone, content and layout applies to the page, and the reply to the task stays a short report.');
    }
    if (results.length) {
        L.push('', 'RESULT');
        for (const r of results) L.push(`- ${r.file ? `“${r.file}”` : r.what}${r.file && r.what ? ` (${r.what})` : ''}`);
    }
    if (goes.length) {
        L.push('', 'WHERE IT GOES');
        const seen = new Set();
        for (const g of goes) {
            const line = `${g.where}${g.file ? `: the file “${g.file}”` : g.model ? ': the text the model wrote, as it is' : g.text ? `: ${clip(oneLine(g.text), 600)}` : ''}`;
            if (seen.has(line)) continue;
            seen.add(line); L.push(`- ${line}`);
        }
        L.push(asMessage
            ? 'Argus sends the result there by itself when the task is done: the reply of the last step IS the message, so write it exactly as it should arrive and nothing else.'
            : 'Argus sends the finished result and its files there by itself when the task is done; nothing has to be sent by hand.');
    }
    if (startedBy) notes.push(`It was started by ${startedBy}, not by a timer. Give this schedule the time it should run, or start it with Run now.`);
    if (leftOut) notes.push(`${leftOut === 1 ? 'A key or password' : `${leftOut} keys or passwords`} stored in the automation ${leftOut === 1 ? 'was' : 'were'} left out. If a step still needs ${leftOut === 1 ? 'it' : 'one'}, add it here.`);
    if (notes.length) L.push('', 'NOTES', ...notes.map(x => `- ${x}`));
    // An automation with nothing but a trigger has nothing to carry over.
    const substance = sources.length + fresh.length + reads.length + did.length + writes.length + results.length + goes.length;
    const details = substance ? clip(L.join('\n').replace(/\n{3,}/g, '\n\n').trim(), MAX_DETAILS) : '';

    if (output && !output.formats.length) output = null;
    return {
        wf: String((w && w.id) || ''), name, text, details,
        template: template ? { name: template.name, code: template.code } : null,
        output, asMessage,
        tools: [...tools].filter(t => t && /^[a-z][a-z0-9_]{1,40}$/.test(t)),
        time, days, every, timed,
        telegram, slack, leftOut,
    };
}

/** The request as the person wrote it, without keys and without the tail the builder cut off. */
function taskLine(w) {
    const name = oneLine(w && w.name);
    let said = oneLine(scrub(dropSecretLines(String((w && w.description) || '').replace(/^Built with LLM\s*[—-]\s*/i, ''))));
    for (let i = 0; i < 3; i++) {
        said = said
            .replace(/\s*\b(?:https?|ftp)(?::\/{0,2})?\s*$/i, '')                                             // "…newspaper styled. https"
            .replace(/[\s,;:(]*\b(?:and\s+)?(?:here\s+(?:is|are)\s+)?my\s+(?:telegram|slack|bot|api)\b[^.!?]{0,60}$/i, '')
            .replace(/[\s,;:(—–-]+$/g, '');
    }
    const usable = said.length > 20 && !/\[left out\]/.test(said);
    return clip(usable ? said : (name || said || 'Imported automation'), 300);
}

/** The line the first carry-over wrote for an automation (to find its schedule again). */
function legacyText(w) {
    const said = String((w && w.description) || '').replace(/^Built with LLM\s*[—-]\s*/i, '').split('\n')
        .filter(l => !/\b(key|token|secret|password|chat ?id|bot)\b[^a-z]{0,6}[:=]?\s*\S*\d{5,}/i.test(l) && !/\d{8,}:[A-Za-z0-9_-]{20,}/.test(l)).join(' ').replace(/\s+/g, ' ').trim();
    const tidy = said.replace(/\b(and\s+)?(here (is|are)\s+)?my (telegram|slack)[^.]{0,40}$/i, '').replace(/[\s,;:—-]+$/, '').trim();
    return clip(tidy.length > 20 ? tidy : String((w && w.name) || 'Imported automation'), 400);
}

module.exports = { convert, taskLine, legacyText, splitTemplate, scrub, safeArgs, ordered, MAX_DETAILS };
