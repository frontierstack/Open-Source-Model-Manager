'use strict';
// Team board for one turn's agents (the lead + its background jobs).
//
// Before this, agents only met through FINISHED reports: a job saw what its
// siblings found only if they had already finished when it started, and the
// lead saw nothing until a whole job ended. Two agents reading the same page
// fetched it twice, and an agent re-read a file a teammate had just read.
//
// The board fixes both without anyone waiting on anyone:
// - every tool result an agent gets is posted (who, tool, target, a short head);
// - before each round, an agent is shown what its TEAMMATES posted since its
//   last round (never its own posts), so it builds on them;
// - identical read-only calls are shared: the first agent fetches, the others
//   join the same in-flight promise or reuse the result (single flight).
// Pure: no server state; server.js owns one board per turn.

const MAX_ENTRIES = 240;
const ENTRY_CHARS = 260;
const CACHE_TTL_MS = Number(process.env.SWARM_CACHE_TTL_MS) || 10 * 60 * 1000;

// Read-only tools whose result depends only on their arguments (for the turn).
// web: only searches and plain reads (no interaction steps).
const WEB_READ_TOOLS = new Set(['web', 'fetch_url', 'web_search', 'dns_lookup', 'virustotal_lookup', 'count_entries']);
const FILE_READ_TOOLS = new Set([
    'read_file', 'head_file', 'tail_file', 'outline_file', 'list_directory', 'grep_code', 'scan_source_files',
    'extract_strings', 'hex_dump', 'binary_info', 'inspect_msi', 'read_pdf', 'read_xlsx', 'get_file_metadata',
    'git_log', 'git_show_commit', 'git_file_history', 'git_blame', 'disassemble', 'decompile', 'csv_describe',
    'read_email_file', 'ocr_image',
]);
// Calls that change files: after one, cached file reads are stale.
const MUTATING_RE = /^(create_file|append_to_file|replace_lines|move_file|copy_file|delete_file|extract_archive|tar_extract|unzip_file|run_python|run_node|run_npm|compile_code|build_web_app|run_app|sandbox_bash|download_file|download_html|download_video|download_vsix|git_clone_shallow|create_pdf|html_to_pdf|create_docx|create_xlsx|create_report|update_report|transform_image|unpack_upx|unpack_binary|query_sqlite|workspace_db|make_downloadable)$/;
const VOLATILE_ARGS = new Set(['purpose', 'timeoutSeconds']);

function stableStringify(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
    return `{${Object.keys(v).filter(k => !VOLATILE_ARGS.has(k) && v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

function parseArgs(args) {
    if (args && typeof args === 'object') return args;
    try { const o = JSON.parse(args || '{}'); return o && typeof o === 'object' ? o : {}; } catch (_) { return null; }
}

// Which cache family a call belongs to, or null when it is not shareable.
function cacheKind(name, args) {
    const a = parseArgs(args);
    if (!a) return null;
    if (name === 'web') {
        if (Array.isArray(a.actions) && a.actions.length) return null;
        if (a.mode === 'interact' || a.mode === 'crawl') return null;
        return (a.url || a.urls || a.query) ? 'web' : null;
    }
    if (WEB_READ_TOOLS.has(name)) return 'web';
    if (FILE_READ_TOOLS.has(name)) return 'file';
    return null;
}

// Arguments that do not change what a read returns are dropped from the key:
// `mode:"read"` next to a url, `mode:"search"` next to a query (a follow-up
// re-read the same page with mode:"read" added and missed the cache).
function normalizeForKey(name, a) {
    const o = { ...a };
    if (name === 'web') {
        const m = String(o.mode || '').toLowerCase();
        if (!m || m === 'auto' || (m === 'read' && (o.url || o.urls)) || (m === 'search' && o.query)) delete o.mode;
        if (typeof o.url === 'string') o.url = o.url.trim().replace(/#.*$/, '').replace(/\/$/, '');
        if (o.want === 'text') delete o.want;
    }
    return o;
}
function cacheKey(name, args) {
    const kind = cacheKind(name, args);
    if (!kind) return null;
    return `${name} ${stableStringify(normalizeForKey(name, parseArgs(args)))}`;
}

function isMutating(name) { return MUTATING_RE.test(String(name || '')); }

// The thing a call works on, for "X read <target>" lines.
function targetOf(name, args) {
    const a = parseArgs(args) || {};
    const pick = a.url || (Array.isArray(a.urls) && a.urls.join(', ')) || a.query || a.filePath || a.path || a.directory
        || a.dirPath || a.repoPath || a.imagePath || a.domain || a.pattern || a.archiveId || '';
    let t = String(pick || '');
    if (name === 'grep_code' && a.pattern) t = `"${a.pattern}"${a.directory ? ` in ${a.directory}` : ''}`;
    if ((name === 'read_file' || name === 'head_file' || name === 'tail_file') && (a.startLine || a.endLine)) t += ` lines ${a.startLine || 1}-${a.endLine || 'end'}`;
    return t.replace(/\s+/g, ' ').slice(0, 140);
}

// A short readable head of a tool result (JSON or text).
function summarizeResult(content, max = ENTRY_CHARS) {
    const s = typeof content === 'string' ? content : (() => { try { return JSON.stringify(content); } catch (_) { return String(content); } })();
    let o = null;
    if (/^\s*[[{]/.test(s)) { try { o = JSON.parse(s); } catch (_) { o = null; } }
    let text = '';
    if (o && typeof o === 'object' && !Array.isArray(o)) {
        if (o.success === false || o.error) text = `FAILED: ${o.error || o.message || 'error'}${o.message && o.error ? ` — ${o.message}` : ''}`;
        else if (Array.isArray(o.results) && o.results.length) {
            text = o.results.slice(0, 4).map(r => (r && (r.title || r.url || r.name)) || '').filter(Boolean).join(' | ');
            if (o.results[0] && o.results[0].content) text = `${String(o.results[0].content).slice(0, 160)} … ${text}`;
        } else if (Array.isArray(o.hits)) text = `${o.count != null ? o.count : o.hits.length} hits: ${o.hits.slice(0, 3).map(h => `${h.path}:${h.line} ${String(h.text || '').trim()}`).join(' | ')}`;
        else {
            const body = o.content || o.text || o.stdout || o.summary || o.answer || o.data;
            text = `${o.title ? `${o.title}: ` : ''}${typeof body === 'string' ? body : body ? JSON.stringify(body) : JSON.stringify(o)}`;
        }
    } else text = s;
    text = String(text).replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function createBoard({ id = null, ttlMs = CACHE_TTL_MS } = {}) {
    const entries = [];
    let seq = 0;
    const cache = new Map(); // key -> { kind, promise, by, at, done }
    const stats = { posts: 0, sharedHits: 0, sharedJoins: 0, discoveries: 0, agents: new Set() };
    const cursors = new Map(); // agent -> last seq shown

    function post({ from, kind = 'finding', tool = '', target = '', text = '', detail = '' }) {
        if (!from) return null;
        const flat = String(text || '').replace(/\s+/g, ' ').trim();
        const e = { seq: ++seq, at: Date.now(), from: String(from).slice(0, 60), kind, tool: String(tool || ''), target: String(target || '').slice(0, 160), text: flat.slice(0, kind === 'report' ? 900 : kind === 'discovery' ? 600 : kind === 'message' ? 900 : ENTRY_CHARS), detail: String(detail || flat).slice(0, 2500) };
        if (kind === 'discovery') stats.discoveries += 1;
        entries.push(e);
        if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
        stats.posts += 1;
        stats.agents.add(e.from);
        return e;
    }

    function since(cursor, { exclude = null } = {}) {
        return entries.filter(e => e.seq > (cursor || 0) && (!exclude || e.from !== exclude));
    }

    const forMe = (e, agent) => e.kind !== 'message' || e.to === agent || e.to === 'all';
    // New entries for `agent` since it last looked; advances its cursor.
    // A message between two others is not its business.
    function takeFor(agent) {
        const cur = cursors.get(agent) || 0;
        const list = since(cur, { exclude: agent }).filter(e => forMe(e, agent));
        cursors.set(agent, seq);
        return list;
    }

    // ── Direct messages ──────────────────────────────────────────────────
    // One agent to another, to the lead, or to everyone. A question stays
    // open — and is shown to its recipient at every step — until the recipient
    // writes back or finishes (then its report answers it).
    const questions = [];
    function send({ from, to, text, question = false }) {
        const body = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 900);
        if (!from || !to || body.length < 2) return null;
        const open = questions.filter(q => !q.answered && q.to === from && (q.from === to || to === 'all'));
        open.forEach((q) => { q.answered = true; });
        const e = post({ from, kind: 'message', text: body });
        if (!e) return null;
        e.to = String(to).slice(0, 60); e.text = body;
        if (open.length) e.reply = true;
        stats.messages = (stats.messages || 0) + 1;
        // A reply is not itself a question, however it is worded.
        if (question && !open.length && to !== 'all') { e.question = true; questions.push({ from, to: e.to, text: body, at: e.at, answered: false }); }
        return e;
    }
    const openQuestions = (agent) => questions.filter(q => !q.answered && q.to === agent);
    // `agent` is done: whoever still waits for its answer gets its report.
    function closeQuestions(agent, report) {
        const list = openQuestions(agent);
        for (const q of list) {
            q.answered = true;
            const e = post({ from: agent, kind: 'message', text: report ? `(finished — from its report) ${String(report).replace(/\s+/g, ' ').trim().slice(0, 700)}` : 'finished without an answer to your question' });
            if (e) { e.to = q.from; e.reply = true; e.text = e.text.slice(0, 800); }
        }
        return list.length;
    }

    // Single flight: the first caller runs fn; identical calls while it runs
    // join it; later identical calls reuse the result until a mutation or the
    // TTL. A failed result is never kept (the next caller tries again).
    function shared(key, kind, by, fn) {
        if (!key) return { promise: fn(), hit: null };
        const now = Date.now();
        const hit = cache.get(key);
        if (hit && now - hit.at < ttlMs) {
            if (hit.done) stats.sharedHits += 1; else stats.sharedJoins += 1;
            return { promise: hit.promise, hit: { by: hit.by, done: hit.done, ageMs: now - hit.at } };
        }
        const entry = { kind, by, at: now, done: false, promise: null };
        entry.promise = Promise.resolve().then(fn).then((r) => {
            entry.done = true;
            const body = r && typeof r.content === 'string' ? r.content : '';
            if (!body || /^\s*\{\s*"(?:success"\s*:\s*false|error")/.test(body)) cache.delete(key);
            return r;
        }, (e) => { cache.delete(key); throw e; });
        cache.set(key, entry);
        return { promise: entry.promise, hit: null };
    }

    // ── Goals: the team's shared task list ───────────────────────────────
    // open (nobody on it) → claimed (an agent is working on it) → done
    // (crossed off, with a one-line result) | dropped. Any agent may add,
    // finish or drop a goal; an open goal is picked up by the next free agent.
    const tasks = new Map();
    let taskSeq = 0;
    let taskRev = 0;
    const taskListeners = [];
    const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    function findTask(ref) {
        if (!ref) return null;
        if (tasks.has(ref)) return tasks.get(ref);
        // "g5 Hosting tiers" / "goal g5" — the id a model copied with the title.
        const id = (String(ref).match(/\bg\d+\b/) || [])[0];
        if (id && tasks.has(id)) return tasks.get(id);
        const n = norm(ref);
        for (const t of tasks.values()) if (norm(t.title) === n) return t;
        for (const t of tasks.values()) if (n.length >= 6 && norm(t.title).includes(n)) return t;
        return null;
    }
    function touch(t, what, by) {
        taskRev += 1;
        post({ from: by || t.by || 'team', kind: 'task', text: `${what}: ${t.title}${t.result && what === 'completed goal' ? ` — ${t.result}` : ''}` });
        for (const fn of taskListeners) { try { fn(t, what); } catch (_) { /* listener errors never break the board */ } }
    }
    function addTask({ title, detail = '', by = 'team', owner = null, jobId = null } = {}) {
        const ttl = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (ttl.length < 3) return null;
        const dup = findTask(ttl);
        if (dup && dup.status !== 'dropped') return dup;
        const t = { id: `g${++taskSeq}`, title: ttl, detail: String(detail || '').trim().slice(0, 1500), by: String(by).slice(0, 60),
            owner: owner ? String(owner).slice(0, 60) : null, jobId, status: owner ? 'claimed' : 'open', result: '', attempts: owner ? 1 : 0, createdAt: Date.now(), claimedAt: owner ? Date.now() : null, doneAt: null };
        tasks.set(t.id, t);
        touch(t, 'added goal', by);
        return t;
    }
    function claimTask(ref, owner, jobId = null) {
        const t = findTask(ref);
        if (!t || t.status === 'done' || t.status === 'dropped') return null;
        t.owner = String(owner || '').slice(0, 60); t.jobId = jobId; t.status = 'claimed'; t.attempts += 1; t.claimedAt = Date.now();
        touch(t, 'took goal', owner);
        return t;
    }
    function completeTask(ref, { by = null, result = '' } = {}) {
        const t = findTask(ref);
        if (!t || t.status === 'done') return t || null;
        t.status = 'done'; t.doneAt = Date.now();
        t.result = String(result || '').replace(/\s+/g, ' ').trim().slice(0, 240);
        if (by && !t.owner) t.owner = String(by).slice(0, 60);
        touch(t, 'completed goal', by || t.owner);
        return t;
    }
    function reopenTask(ref, why = '') {
        const t = findTask(ref);
        if (!t || t.status === 'done' || t.status === 'dropped') return t || null;
        t.status = 'open'; t.owner = null; t.jobId = null;
        if (why) t.result = String(why).slice(0, 200);
        touch(t, 'reopened goal');
        return t;
    }
    function dropTask(ref, { by = null, why = '' } = {}) {
        const t = findTask(ref);
        if (!t || t.status === 'done' || t.status === 'dropped') return t || null;
        t.status = 'dropped'; t.doneAt = Date.now(); t.result = String(why || 'dropped').slice(0, 200);
        touch(t, 'dropped goal', by);
        return t;
    }
    function taskList({ since = 0 } = {}) {
        return [...tasks.values()].filter(t => t.createdAt >= since || t.status === 'open' || t.status === 'claimed')
            .map(t => ({ id: t.id, title: t.title, status: t.status, by: t.by, owner: t.owner, result: t.result, jobId: t.jobId || null, createdAt: t.createdAt, claimedAt: t.claimedAt || null, doneAt: t.doneAt || null }));
    }
    function openTasks() { return [...tasks.values()].filter(t => t.status === 'open'); }
    function activeTasks() { return [...tasks.values()].filter(t => t.status === 'open' || t.status === 'claimed'); }
    function onTask(fn) { taskListeners.push(fn); return () => { const i = taskListeners.indexOf(fn); if (i >= 0) taskListeners.splice(i, 1); }; }

    function invalidate(kind = 'file') {
        for (const [k, v] of cache) if (v.kind === kind) cache.delete(k);
    }

    function snapshot() {
        return {
            id, posts: stats.posts, sharedHits: stats.sharedHits, sharedJoins: stats.sharedJoins, discoveries: stats.discoveries, messages: stats.messages || 0,
            agents: [...stats.agents], cached: cache.size, lastAt: entries.length ? entries[entries.length - 1].at : null,
            goals: { total: tasks.size, done: [...tasks.values()].filter(t => t.status === 'done').length, open: [...tasks.values()].filter(t => t.status === 'open' || t.status === 'claimed').length },
        };
    }

    return {
        id, post, since, takeFor, send, openQuestions, closeQuestions, shared, invalidate, snapshot, entries: () => entries.slice(), get seq() { return seq; },
        addTask, claimTask, completeTask, reopenTask, dropTask, findTask, taskList, openTasks, activeTasks, onTask, get taskRev() { return taskRev; },
    };
}

function entryLine(e) {
    if (e.kind === 'task') return `- ${e.from} ${e.text}`;
    if (e.kind === 'discovery') return `- ‼ ${e.from} FOUND (team priority): ${e.text}`;
    if (e.kind === 'report') return `- ${e.from} FINISHED: ${e.text}`;
    if (e.kind === 'message') return `- ✉ ${e.from}${e.to === 'all' ? ' to everyone' : ''}${e.question ? ' ASKS' : e.reply ? ' REPLIES' : ''}: ${e.text}`;
    if (e.kind === 'note') return `- ${e.from}: ${e.text}`;
    return `- ${e.from} ran ${e.tool}${e.target ? ` on ${e.target}` : ''} → ${e.text || '(no output)'}`;
}

function fitLines(list, maxChars) {
    // Discoveries always make it in, first; the other entries fill the rest
    // of the budget newest-first and are shown in time order.
    const disc = list.filter(e => e.kind === 'discovery');
    const rest = list.filter(e => e.kind !== 'discovery' && e.kind !== 'message');
    const top = disc.map(entryLine);
    let used = top.reduce((a, l) => a + l.length + 1, 0);
    const kept = [];
    let dropped = 0;
    for (let i = rest.length - 1; i >= 0; i--) {
        const l = entryLine(rest[i]);
        if (used + l.length + 1 > maxChars) { dropped += 1; continue; }
        kept.unshift(l);
        used += l.length + 1;
    }
    return { lines: [...top, ...kept], dropped };
}

// The goal list as a checklist ([x] done, [~] someone on it, [ ] open).
function renderGoals(list, { max = 14, me = null } = {}) {
    const items = (list || []).filter(t => t.status !== 'dropped');
    if (!items.length) return '';
    const mark = (t) => (t.status === 'done' ? '[x]' : t.status === 'claimed' ? '[~]' : '[ ]');
    const lines = items.slice(-max).map(t => `${mark(t)} ${t.id} ${t.title}${t.status === 'claimed' && t.owner ? ` — ${t.owner === me ? 'YOU' : t.owner}` : ''}${t.status === 'done' && t.result ? ` — ${t.result}` : ''}`);
    const left = items.filter(t => t.status !== 'done').length;
    return `TEAM GOALS (${items.length - left}/${items.length} done${left ? `, ${left} left` : ''}):\n${lines.join('\n')}`;
}

// What changed on the goal list since an agent's last look ("completed",
// "added", "took"), so a finished or new goal is news, not a silent tick.
function goalUpdateLines(list, me) {
    return (list || []).filter(e => e && e.kind === 'task').slice(-8).map((e) => {
        const who = e.from === me ? 'You' : (e.from === 'lead' ? 'The lead' : e.from);
        return `- ${who} ${String(e.text || '').replace(/^\s+/, '')}`;
    });
}
function nextGoalLine(goals, me) {
    const items = (goals || []).filter(t => t.status !== 'dropped');
    if (!items.length) return '';
    const mine = items.find(t => t.status === 'claimed' && t.owner === me);
    const open = items.filter(t => t.status === 'open');
    const left = items.filter(t => t.status !== 'done').length;
    if (!left) return 'All goals are done: finish your report now.';
    if (mine) return `Your goal is ${mine.id} "${mine.title}". When it is done, end with your report — it is crossed off automatically${open.length ? ` and a free agent takes the next open goal (${open.map(t => t.id).join(', ')})` : ''}.`;
    return open.length ? `Open goals waiting for an agent: ${open.map(t => t.id).join(', ')}.` : '';
}

// Messages addressed to this agent, and the questions it still owes an answer.
function messageLines(list, open, me) {
    const fresh = (list || []).filter(e => e.kind === 'message');
    const owed = (open || []).filter(q => !fresh.some(e => e.from === q.from && e.text === q.text));
    if (!fresh.length && !owed.length) return [];
    const asks = [...new Set([...fresh.filter(e => e.question).map(e => e.from), ...owed.map(q => q.from)])];
    return [
        'MESSAGES TO YOU:',
        ...fresh.map(entryLine),
        ...owed.map(q => `- ✉ ${q.from} is still waiting for your answer: ${q.text}`),
        ...(asks.length ? [`Answer ${asks.map(a => `"${a}"`).join(' and ')} with message_teammate in this step, next to your own tool calls (one short message; say so if you do not know).`] : []),
        ...(fresh.some(e => e.from === 'lead') && me !== 'lead' ? ['The lead directs the team: what it asks for replaces your brief where the two differ.'] : []),
    ];
}
// "Teammates now" — who is doing what at this moment.
function statusLines(team, me) {
    const rows = (team || []).filter(t => t && t.name && t.name !== me && t.status !== 'cancelled').slice(0, 8);
    if (!rows.length) return [];
    return [`TEAMMATES NOW: ${rows.map(t => `${t.name} — ${t.status === 'running' ? (t.doing ? `working: ${String(t.doing).slice(0, 90)}` : 'working') : t.status === 'queued' ? (t.waitsFor ? `waiting for ${t.waitsFor}` : 'waiting to start') : t.status === 'done' ? 'finished' : t.status}`).join('; ')}.`];
}

// For a background job, before its next round.
function renderForAgent(list, { maxChars = 1800, goals = null, me = null, questions = [], team = [] } = {}) {
    const mail = messageLines(list, questions, me);
    if ((!list || !list.length) && !mail.length) return '';
    const { lines, dropped } = fitLines((list || []).filter(e => e.kind !== 'task'), maxChars);
    const updates = goalUpdateLines(list, me);
    const g = goals ? renderGoals(goals, { me }) : '';
    const next = goals ? nextGoalLine(goals, me) : '';
    if (!lines.length && !updates.length && !mail.length) return '';
    return [
        ...mail,
        ...(g ? [g] : []),
        ...statusLines(team, me),
        ...(updates.length ? ['Goal updates since your last step:', ...updates] : []),
        ...(next ? [next] : []),
        '',
        ...(lines.length ? [
            '[TEAM BOARD — your teammates are working on the same request at the same time. What they found since your last step:',
            ...lines,
            ...(dropped ? [`(+${dropped} older entries not shown)`] : []),
        ] : ['[TEAM BOARD — no new findings from teammates since your last step.']),
        'Build on this: do not repeat a read or search listed here (an identical call returns the shared result instantly anyway), skip anything a teammate already covered or a goal marked [x], and keep to YOUR goal — unless a ‼ FOUND entry changes what matters: then follow it where it touches your part. When YOU find something the whole team should act on, call share_finding; when ONE teammate has or needs something, write to it with message_teammate (next to your other calls, never instead of working). When you spot work that still needs doing and nobody has it, add it with team_board (action "add") — a free agent will take it.]',
    ].join('\n');
}

// For the lead, while jobs are still running.
function renderForLead(list, { maxChars = 2400, running = 0, goals = null, questions = [], team = [] } = {}) {
    const mail = messageLines(list, questions, 'lead');
    if ((!list || !list.length) && !mail.length) return '';
    const { lines, dropped } = fitLines((list || []).filter(e => e.kind !== 'report' && e.kind !== 'task'), maxChars);
    const updates = goalUpdateLines(list, 'lead');
    const g = goals ? renderGoals(goals) : '';
    if (!lines.length && !updates.length && !mail.length) return '';
    return [
        ...mail,
        ...(g ? [g] : []),
        ...statusLines(team, 'lead'),
        ...(updates.length ? ['Goal updates since your last step:', ...updates] : []),
        '',
        `[LIVE FROM YOUR AGENTS — ${running ? `${running} still working; ` : ''}what they have found so far (their full reports arrive when they finish):`,
        ...lines,
        ...(dropped ? [`(+${dropped} older entries not shown)`] : []),
        'Use these now — keep working and writing, do not wait for them, and do not re-read pages or files listed here. When a finding changes what an agent should do (a wrong candidate, a better source, work already done), tell it at once with message_teammate. A ‼ FOUND entry is a lead worth the team\'s attention: if it changes the picture, add it as a goal with team_board. Open goals are picked up by free agents; your answer is final once the goals are done.]',
    ].join('\n');
}

// ── Splitting ONE thing across agents ──────────────────────────────────────
const SPLIT_INTENT_RE = /\b(review|audit|analy[sz]e|analysis|inspect|examine|go through|check (?:it|this|the|for)|look for|find (?:all |any )?(?:bugs?|issues?|problems?|errors?|vulnerabilit|secrets?|mistakes?|iocs?)|security|vulnerab|code review|fact[- ]?check|verify|critique|assess)\b/i;

function wantsSplit(text) { return SPLIT_INTENT_RE.test(String(text || '')); }

// Line-range shards for one large file: contiguous, a little overlap so a
// function cut at a boundary is seen whole by one of the two agents.
function fileShards({ path, lines, lanes, minLines = 250, overlap = 15, maxShards = 6 }) {
    const n = Math.min(maxShards, Math.max(0, lanes | 0), Math.floor((lines || 0) / Math.max(80, Math.floor(minLines / 2))));
    if (!path || !lines || lines < minLines || n < 2) return [];
    const size = Math.ceil(lines / n);
    const out = [];
    for (let i = 0; i < n; i++) {
        const start = i * size + 1;
        const end = Math.min(lines, (i + 1) * size + (i < n - 1 ? overlap : 0));
        if (start > lines) break;
        out.push({ start, end });
    }
    return out;
}

function buildShardJobs({ path, shards, ask, lines }) {
    const base = String(path).split('/').pop();
    return shards.map((s, i) => ({
        name: `${base} part ${i + 1}/${shards.length}`,
        effort: 'low',
        task: `Review lines ${s.start}-${s.end} of ${path} (${lines} lines in all; teammates cover the other parts) for what the user asked: ${String(ask || '').replace(/\s+/g, ' ').trim().slice(0, 400)}. Read ONLY your range with read_file (startLine ${s.start}, endLine ${s.end}); use grep_code across the file only to follow a name defined elsewhere. Report each finding with its EXACT line number as read_file shows it, the line's code, and a one-line reason.`,
    }));
}

// "Go find X in this" — the request is a search, not a review.
const SEARCH_INTENT_RE = /\b(find|locate|search|look (?:through|into|up|at)|dig (?:into|through)|track down|trace|hunt|figure out|work out|investigate|identify|spot|pinpoint|where (?:is|are|was|were|does|did|do)|when (?:did|does|was|were|is)|which (?:line|lines|part|entry|entries|request|user|host|file)|what (?:caused|happened|went wrong|changed|is causing|broke)|why (?:did|does|is|was|are|were)|root cause|first (?:time|occurrence|error|failure))\b/i;
function wantsSearch(text) { return SEARCH_INTENT_RE.test(String(text || '')); }

// A file too long to read in line ranges: n contiguous parts, each searched.
function searchParts({ lines, n }) {
    const k = Math.max(2, Math.min(n | 0, Math.floor((lines || 0) / 200)));
    if (!lines || k < 2) return [];
    const size = Math.ceil(lines / k);
    const out = [];
    for (let i = 0; i < k; i++) { const start = i * size + 1; if (start > lines) break; out.push({ start, end: Math.min(lines, (i + 1) * size) }); }
    return out;
}
// One part as its own file: every line keeps its number in the ORIGINAL file
// in front ("8437| …"), so a hit found in the part is cited correctly without
// arithmetic, and a search of the part never returns a teammate's lines.
function numberedPart(allLines, start, end) {
    const out = [];
    for (let i = start; i <= end && i <= allLines.length; i++) out.push(`${i}| ${allLines[i - 1]}`);
    return out.join('\n') + '\n';
}
function buildSearchJobs({ path, parts, ask, lines }) {
    const base = String(path).split('/').pop();
    return parts.map((p, i) => ({
        name: `${base} lines ${p.start}-${p.end}`,
        effort: 'low',
        task: `Search lines ${p.start}-${p.end} of ${path} (${lines} lines in all; teammates search the other parts at the same time) for what the user asked: ${String(ask || '').replace(/\s+/g, ' ').trim().slice(0, 400)}. `
            + `Your part is saved as its own file: ${p.file} — every line starts with its line number in the original file and "| ". It is too long to read whole: `
            + `run grep_code on YOUR PART FILE (directory = that file) with several patterns that fit the request — the names and words in it, errors and failures, changes of state — then read_file a few lines around the hits that matter. `
            + `The MOMENT you find something that answers the request, or a lead the others should follow in their parts (an id, a name, a time, a value that changed), post it with share_finding (important=true for the cause or the first occurrence) — do not wait for your report. `
            + `Check TEAM FINDINGS at each step: when a teammate posts a lead, search your part for it. `
            + `Report: the exact lines that answer the request (with the original line numbers in front of them), what they show, and what you checked and ruled out. If your part holds nothing relevant, say so in one line.`,
    }));
}

// The same step, tried again and again: the purposes the model gave its last
// script runs keep naming the same thing ("Decode rotated string table",
// "Recover final rotated strings", "Decode rotation with corrected indices").
// Outputs need not repeat — each attempt fails in its own way — so the
// outcome guards never see it; the wording does.
const STEP_FILLER = new Set(['with', 'from', 'into', 'that', 'this', 'using', 'exact', 'exactly', 'again', 'after', 'before', 'then', 'only', 'correct', 'corrected', 'fixed', 'final', 'complete', 'full', 'real', 'actual', 'value', 'values', 'data', 'file', 'files', 'script', 'code', 'output', 'result', 'results', 'read', 'check', 'verify', 'inspect', 'find', 'locate', 'extract', 'recover', 'reproduce', 'compute', 'parse']);
const stepStems = (t) => new Set((String(t || '').toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || []).filter(w => !STEP_FILLER.has(w)).map(w => w.slice(0, 5)));
function sameStepRetried(attempts, { min = 4, window = 7, share = 2 } = {}) {
    const list = (Array.isArray(attempts) ? attempts : []).filter(a => a && a.purpose).slice(-window);
    if (list.length < min) return null;
    const last = stepStems(list[list.length - 1].purpose);
    if (last.size < 2) return null;
    const like = list.filter((a) => { let n = 0; for (const x of stepStems(a.purpose)) if (last.has(x)) n += 1; return n >= share; });
    return like.length >= min ? { attempts: like.length, steps: like.slice(-4) } : null;
}

// The lead keeps getting the same result from one tool: a teammate with a
// clean context takes the sub-problem and solves it another way.
function buildFreshEyesJob({ tool, steps = [], goal = '', why = '' }) {
    const clip = (t, n) => { const x = String(t || '').replace(/\s+\n/g, '\n').trim(); return x.length > n ? `${x.slice(0, n)} …` : x; };
    const tried = steps.map((st, i) => `${i + 1}. ${st.purpose || `${st.tool}(${st.target || ''})`}`).join('\n');
    const last = steps[steps.length - 1] || {};
    const targets = [...new Set(steps.map(st => st.target).filter(t => t && /^\/workspace\//.test(t)))];
    const what = clip(([...steps].reverse().find(st => st.purpose) || {}).purpose || `${tool} step`, 60).replace(/\.$/, '');
    return {
        name: `Fresh look: ${what}`,
        effort: 'low',
        deep: true,
        task: [
            `A teammate is stuck on ONE step of a larger task and needs a second pair of eyes. Solve that step yourself, independently, with a DIFFERENT approach — do not repeat what was tried.`,
            goal ? `\nThe overall task (context only — do not do all of it): ${clip(goal, 500)}` : '',
            `\nWhat the teammate tried with ${tool}${why ? ` (${why})` : ''}:\n${tried || '(not recorded)'}`,
            last.head ? `\nWhat the last attempt returned:\n${clip(last.head, 700)}` : '',
            targets.length ? `\nFiles involved: ${targets.join(', ')}` : '',
            `\nStart by reading the real input yourself (read_file / grep_code on the files above) instead of trusting the teammate's reading of it: the usual cause is a wrong assumption about the input, the algorithm or its state between items. Test your result. The moment it works, post the key result with share_finding (important=true). Report: the result itself (exact values), the working code or method in full, and the one thing the earlier attempts got wrong.`,
        ].filter(Boolean).join('\n'),
    };
}

// Model prompt: split one page / repo / document by PART or ANGLE.
function buildSplitTask({ ask, target, lanes, context = '', instructions = '' }) {
    return [
        `Several agents will work on the request below AT THE SAME TIME, each taking one part. Split it into at most ${lanes} jobs that do NOT overlap.`,
        'You have NO tools in this step and must not answer the request.',
        ...(context ? ['', 'CONVERSATION SO FAR (context only):', String(context).slice(0, 1200)] : []),
        // What kind of work this is often stands only in the user's standing
        // instructions: "analyze <url>" under a malware-analyst persona was split
        // into visual design, messaging and usability.
        ...(String(instructions || '').trim() ? ['', 'THE USER\'S STANDING INSTRUCTIONS — they say what kind of work this is; split THAT work:', String(instructions).trim().slice(0, 2500)] : []),
        '', 'THE REQUEST:', String(ask || '').slice(0, 2500),
        '', `THE THING TO WORK ON: ${target}`,
        '',
        'Split by PART when the thing has parts (sections of a page, folders of a repo, chapters of a document, groups of files), otherwise by ANGLE (e.g. correctness, security, performance, sources of each claim). Every job names exactly which part or angle it covers. The page/file is fetched once and shared, so every job may read the whole thing — but each REPORTS only on its own part.',
        'Reply with ONLY this section:',
        'LEGWORK',
        '- <short name>: <which part or angle, and what to report>',
        'If splitting would not help, reply exactly: LEGWORK\n- none',
    ].join('\n');
}

// ── A report written by the team ────────────────────────────────────────────
// The parts of a template report, in order, cut into n runs of about the same
// size (at least two parts each): one run per agent.
function splitParts(parts, n) {
    const list = (Array.isArray(parts) ? parts : []).filter(p => p && p.id);
    if (!list.length) return [];
    const k = Math.max(1, Math.min(n | 0, Math.floor(list.length / 2) || 1));
    const size = (p) => Math.max(400, p.chars || 1000);
    const total = list.reduce((a, p) => a + size(p), 0);
    const out = [];
    let cur = [], acc = 0;
    list.forEach((p, i) => {
        cur.push(p); acc += size(p);
        const left = list.length - i - 1;
        const open = k - out.length - 1;              // runs still to start after this one
        if (open > 0 && cur.length >= 2 && (acc >= (total / k) * (out.length + 1) || left <= open * 2)) { out.push(cur); cur = []; }
    });
    if (cur.length) out.push(cur);
    return out;
}
// What one agent is told: its parts, how to fill them, and the findings that
// are the ONLY source for what it writes.
// The investigation as it was actually done, from the turn's tool record: one
// line per step, in order, failures included. A report part that says how the
// findings were reached is written from this, so it cannot drift into steps
// that never ran or leave out the attempts that failed.
const TRAIL_SKIP = new Set(['first_pass', 'await_assistant', 'fill_template', 'context_handoff', 'team_board', 'share_finding', 'message_teammate', 'find_tools', 'escalate']);
function stepTrail(chips, { max = 70 } = {}) {
    const lines = [];
    const short = (v, n) => { const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
    for (const c of Array.isArray(chips) ? chips : []) {
        if (!c || !c.label || TRAIL_SKIP.has(c.label)) continue;
        const a = (c.args && typeof c.args === 'object') ? c.args : {};
        if (c.label === 'ask_assistant') {
            if (a.teamFill) continue;
            const names = (Array.isArray(a.requests) ? a.requests : []).map(r => r && r.name).filter(Boolean);
            lines.push(`teammate job${names.length === 1 ? '' : 's'}: ${short(names.join('; ') || c.purpose, 160)}${a.pivot ? ' (following addresses found in the material)' : a.freshEyes ? ' (a second, independent attempt at a step that kept failing)' : ''}`);
            continue;
        }
        const target = a.path || a.filePath || a.url || a.directory || a.dirPath || a.codeFile || a.resource || a.domain || a.query || a.pattern || a.archiveId || (Array.isArray(a.urls) ? a.urls[0] : '') || '';
        const crashed = /^run_(?:python|node)$/.test(c.label) && /Traceback \(most recent|"returncode":\s*[1-9]|SyntaxError|NameError/.test(String(c.preview || ''));
        const failed = c.status === 'failed' || c.status === 'error' || !!c.error || crashed;
        const secs = typeof c.durationMs === 'number' && c.durationMs >= 1000 ? `, ${Math.round(c.durationMs / 1000)} s` : '';
        lines.push(`${c.label}${target ? ` on ${short(target, 110)}` : ''}${c.purpose ? ` — ${short(c.purpose, 140)}` : ''} [${failed ? `FAILED${c.error ? `: ${short(c.error, 90)}` : ''}` : 'ok'}${secs}]`);
    }
    // Runs of the same tool on the same thing (ten tries at one decoder) fold into one line.
    const folded = [];
    for (const l of lines) {
        const key = l.replace(/ — .*$/, '').replace(/ \[.*$/, '');
        const last = folded[folded.length - 1];
        if (last && last.key === key) { last.n += 1; last.fail += /\[FAILED/.test(l) ? 1 : 0; last.line = l; } else folded.push({ key, n: 1, fail: /\[FAILED/.test(l) ? 1 : 0, line: l });
    }
    const out = folded.map(f => (f.n > 1 ? `${f.line} (${f.n} attempts in a row${f.fail ? `, ${f.fail} failed` : ''})` : f.line));
    const kept = out.length > max ? [...out.slice(0, Math.floor(max * 0.6)), `… ${out.length - max} steps left out …`, ...out.slice(-(max - Math.floor(max * 0.6)))] : out;
    return kept.map((l, i) => `${i + 1}. ${l}`);
}

function buildFillJob({ title = '', ids = [], labels = {}, findings = '', teamReports = '', agents = 1, steps = [] }) {
    return [
        `[REPORT JOB — you write ${ids.length} part${ids.length === 1 ? '' : 's'} of one report from the user's HTML template${agents > 1 ? '; teammates write the other parts at the same time' : ''}.]`,
        `Report: ${title || 'the report'}`,
        `YOUR PARTS: ${ids.map(id => (labels[id] && labels[id] !== id ? `${id} (${labels[id]})` : id)).join(', ')}`,
        '',
        'HOW',
        '1. Call fill_template with no arguments: it returns the template HTML of your parts under "next" (a few at a time).',
        '2. Send them back filled, several in one call: fill_template with parts = {"<id>": "<html>", …}. Replace every {{placeholder}} and every sample value with what the FINDINGS below say; repeat or delete sample rows to fit the real data; set the numbers the markup carries (data-count, --score, --w …). Keep every element, class, id, heading and table column exactly as it is. Text taken from files is HTML-escaped (&lt; &gt; &amp;).',
        '3. A part that comes back under "rejected": put right exactly the points listed (edits: [{part, find, replace}] for a small slip, else send the part again), nothing else.',
        '4. Use ONLY the findings below. What they do not cover is written as "Not observed" or "Not performed" — never an invented value, date, hash, name or address.',
        '5. When every one of your parts is accepted, reply with one short line per part saying what you put in it. Nothing else.',
        '',
        'FINDINGS (everything the report rests on):',
        String(findings || '').trim(),
        ...(steps && steps.length ? ['', 'STEPS TAKEN, IN ORDER (the tool record of this investigation; the purpose after each dash is the analyst\'s own note). A part that describes HOW the findings were reached — the path, method or trail of the investigation — is written from this list together with the findings: what was examined, with which technique, what it showed, and what that led to next. Say it in analyst terms (unpacked the installer, decoded the string table, decrypted the payload), name failed attempts as such, and never add a step that is not in this list.', ...steps] : []),
        ...(teamReports ? ['', teamReports] : []),
    ].join('\n');
}

// Model prompt: strands of ONE task that agents can start on at once, beside
// the lead (Swarm profile; the lookup planner had nothing to hand out).
function buildTeamTask({ ask, lanes, material = [], context = '', instructions = '' }) {
    return [
        `A lead is about to work on the request below and does the MAIN LINE itself: opening, reading and analysing the material, and writing the answer. Up to ${lanes} agents can do SIDE WORK at the same time, starting right now. Name that side work, if there is any.`,
        'You have NO tools in this step and must not answer the request.',
        ...(context ? ['', 'CONVERSATION SO FAR (context only):', String(context).slice(0, 1200)] : []),
        ...(String(instructions || '').trim() ? ['', 'THE USER\'S STANDING INSTRUCTIONS — they say what kind of work this is and which steps it has; side work is one of THOSE steps:', String(instructions).trim().slice(0, 3000)] : []),
        '', 'THE REQUEST:', String(ask || '').slice(0, 2500),
        ...(material.length ? ['', 'MATERIAL ON HAND (paths on the server):', ...material.slice(0, 24).map(m => `- ${m}`)] : []),
        '',
        'Rules:',
        '- Side work is a step that does not depend on the lead\'s own analysis: working through a clearly SEPARATE part of large material (one of several files, archives or pages), or finding out what OUTSIDE sources say about something the REQUEST ITSELF names in words (a product, a version, a vulnerability id, a package, a company).',
        '- A file, sample or link that nobody has opened yet is NOT something to research: no job that searches the web for its file name, its hash or its download address, and none that downloads it a second time. What is inside it decides what is worth looking up; addresses and names found during the analysis are followed then, automatically.',
        '- Never the main line: no job that opens and analyses the same material the lead analyses, none that repeats the request in other words, none that re-checks another job, none that writes the report or the answer.',
        '- Only work an agent can really do on the server with tools (read and unpack files under /workspace, run scripts, search and read the web). It cannot run or install the material on a real machine or watch it execute.',
        '- Each job line stands alone: copy into it the exact path, address or value it works on, and anything needed to open it (a password the user gave).',
        `- At most ${lanes} jobs. Most requests about one small file, project or page have NO side work — then give none; a made-up job only slows the lead down.`,
        'Reply with ONLY this section:',
        'LEGWORK',
        '- <short name>: <what to work on, how, and what to report>',
        'or exactly: LEGWORK\n- none',
    ].join('\n');
}

const bare = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
// Does `ref` (a name or id a model wrote) mean this job?
const sameName = (ref, job) => !!job && (bare(ref) === bare(job.name) || bare(ref) === bare(job.id));
// The teammate a model means: exact name, else the one name that contains it
// or shares most of its words.
function findTeammate(ref, people) {
    const n = bare(String(ref || '').replace(/\b(?:agent|the|job)\b/gi, ''));
    if (!n) return null;
    if (/^(?:main(?:model)?|leader|lead)$/.test(n)) return people.find(p => p.name === 'lead') || null;
    const exact = people.find(p => bare(p.name) === n);
    if (exact) return exact;
    const part = people.filter(p => { const b = bare(p.name); return b.length > 2 && (b.includes(n) || n.includes(b)); });
    if (part.length === 1) return part[0];
    const w = new Set(String(ref).toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length > 2));
    const scored = people.map(p => ({ p, s: String(p.name).toLowerCase().split(/[^a-z0-9]+/).filter(x => w.has(x)).length })).filter(x => x.s).sort((a, b) => b.s - a.s);
    return scored.length && (scored.length === 1 || scored[0].s > scored[1].s) ? scored[0].p : null;
}

module.exports = {
    sameName, findTeammate,
    createBoard, cacheKey, cacheKind, isMutating, targetOf, summarizeResult, stableStringify,
    renderForAgent, renderForLead, renderGoals, wantsSplit, fileShards, buildShardJobs, buildSplitTask,
    wantsSearch, searchParts, numberedPart, buildSearchJobs, buildFreshEyesJob, buildTeamTask, stepTrail, sameStepRetried, splitParts, buildFillJob,
};
