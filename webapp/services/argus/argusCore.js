/**
 * Argus — the rules, with no I/O.
 *
 * Argus is the background agent that replaced the automation engine: a job is a
 * goal broken into a few steps, every step is one full agent turn with tools,
 * and the user's permissions decide where it stops to ask.
 *
 * Everything here is a pure function of its arguments, so the engine
 * (./index.js) and the tests agree on one definition of: what kind of action a
 * tool call is, which tools a step may use, when a step waits for approval,
 * what a plan looks like, when a schedule is due, and when a chat message is a
 * hand-over to Argus.
 */
'use strict';

// ── kinds of action ───────────────────────────────────────────────────────
// Ordered as shown on the Permissions screen.
const KINDS = [
    { k: 'look', label: 'Look things up', hint: 'Search the web, read pages, files and your chats.' },
    { k: 'draft', label: 'Write files and reports', hint: 'Create documents, charts and pictures in its own workspace.' },
    { k: 'code', label: 'Run code', hint: 'Run scripts and build programs inside the sandbox.' },
    { k: 'act', label: 'Act on websites', hint: 'Fill in forms, click and download through a real browser.' },
    { k: 'msg', label: 'Send or post to others', hint: 'Messages, uploads and requests that change something outside this server.' },
];
const KIND_KEYS = KINDS.map(x => x.k);
const KIND_LABEL = Object.fromEntries(KINDS.map(x => [x.k, x.label]));
const RULE_VALUES = ['do', 'tell', 'ask'];
const DEFAULT_RULES = { look: 'do', draft: 'do', code: 'tell', act: 'ask', msg: 'ask' };
const DEFAULT_ACCESS = { chats: 'read', web: 'act', files: 'act', telegram: 'off', slack: 'off' };
const STATUS_LABEL = { plan: 'Not started', you: 'Needs approval', work: 'In progress', wait: 'Waiting', stuck: 'Blocked', done: 'Done', off: 'Paused' };

function cleanRules(input, base = DEFAULT_RULES) {
    const out = { ...DEFAULT_RULES, ...(base || {}) };
    for (const k of KIND_KEYS) {
        const v = input && input[k];
        if (RULE_VALUES.includes(v)) out[k] = v;
    }
    return out;
}

// ── which kind is this tool call? ─────────────────────────────────────────
const WEB_TOOL_RE = /^(web|web_search|fetch_url|fetch_timeseries|scrapling_fetch|playwright_(fetch|interact)|crawl_pages|browser_agent|find_(image|video)|sniff_media_streams|take_screenshot|count_entries|download_(file|video|html|vsix)|http_request|dns_lookup|virustotal_lookup|parse_rss|parse_html|git_clone_shallow|check_port|ping_host)$/;
const ACT_TOOL_RE = /^(browser_agent|playwright_interact)$/;
const MSG_TOOL_RE = /^(send_file|send_(email|message|sms)|post_\w+|telegram\w*|slack\w*)$/;
const CODE_TOOL_RE = /^(run_\w+|compile_code|gdb_batch|start_process|kill_process|build_web_app|create_tool|update_tool|save_tool|set_registry_value)$/;
const DRAFT_TOOL_RE = /^(page_from_template|create_\w+|append_to_file|write_\w+|replace_lines|search_replace_file|edit_\w+|make_downloadable|generate_image|transform_image|convert_\w+|html_to_pdf|markdown_to_\w+|update_report|fill_template|move_file|copy_file|delete_file|rename_file|render_html|chart_plot|todo_(add|update|complete|remove))$/;
// Tools that only read what is already in the sandbox.
const FILE_READ_RE = /^(read_\w+|list_directory|search_files|grep_code|outline_file|scan_source_files|head_file|tail_file|get_file_metadata|extract_archive|unzip_file|tar_extract|extract_strings|hex_dump|binary_info|decompile|disassemble|unpack_\w+|inspect_msi|query_sqlite|spreadsheet_query|csv_describe|ocr_image|transcribe_audio|analyze_video|preview_html|git_(log|show_commit|file_history|blame|status|diff|branch)|track_changes|query_document)$/;

function methodOf(args) {
    const m = args && typeof args === 'object' ? String(args.method || '').toUpperCase() : '';
    return m || 'GET';
}

/** look | draft | code | act | msg. `effective` = the inner op of the `web` tool. */
function kindOfTool(name, args = null, effective = null) {
    const n = String(effective || name || '');
    if (ACT_TOOL_RE.test(n) || ACT_TOOL_RE.test(String(name || ''))) return 'act';
    // The one `web` tool reads AND acts: what the call asks for decides.
    if (String(name || '') === 'web' && args && typeof args === 'object') {
        const acts = Array.isArray(args.actions) ? args.actions.length : (args.actions ? 1 : 0);
        if (String(args.mode || '').toLowerCase() === 'interact' || acts) return 'act';
    }
    if (MSG_TOOL_RE.test(n)) return 'msg';
    if (n === 'http_request' && !['GET', 'HEAD', 'OPTIONS'].includes(methodOf(args))) return 'msg';
    if (CODE_TOOL_RE.test(n)) return 'code';
    if (DRAFT_TOOL_RE.test(n)) return 'draft';
    return 'look';
}

const isWebTool = n => WEB_TOOL_RE.test(String(n || ''));
const isFileTool = n => FILE_READ_RE.test(String(n || '')) || DRAFT_TOOL_RE.test(String(n || '')) || CODE_TOOL_RE.test(String(n || ''));

/**
 * What one turn may do.
 * @param {object} o
 * @param {object} o.rules    {look,draft,code,act,msg} → do|tell|ask
 * @param {object} o.access   {chats, web, files}
 * @param {string|null} o.stepKind  the kind of the step being run (it was approved if its rule asks); null in the chat
 * @returns {{kinds:Set<string>, reasons:object}}
 */
function allowance({ rules, access, stepKind = null }) {
    const r = cleanRules(rules);
    const a = { ...DEFAULT_ACCESS, ...(access || {}) };
    const kinds = new Set();
    const reasons = {};
    for (const k of KIND_KEYS) {
        if (r[k] === 'ask' && k !== stepKind) { reasons[k] = 'approval'; continue; }
        kinds.add(k);
    }
    if (a.web !== 'act' && kinds.has('act')) { kinds.delete('act'); reasons.act = 'connection'; }
    if (a.files === 'off') { for (const k of ['draft', 'code']) if (kinds.delete(k)) reasons[k] = 'connection'; }
    if (a.files === 'read' && kinds.delete('code')) reasons.code = 'connection';
    return { kinds, reasons, web: a.web, files: a.files, chats: a.chats };
}

/**
 * Why a tool call is not allowed in this turn, or null.
 * `al` = allowance(); `effective` = the `web` tool's inner op when known.
 */
function refusalFor(al, name, args = null, effective = null) {
    const n = String(name || '');
    // Argus's own tools are judged by their own gates.
    if (/^(chats|tasks|plan_job|job_result|notify_user|add_step|only_new)$/.test(n)) return null;
    if (al.web === 'off' && (isWebTool(n) || isWebTool(effective))) {
        return 'The web is turned off for Argus (Connections). Do this step without it, or say that it needs the web.';
    }
    if (al.files === 'off' && isFileTool(n)) {
        return 'Files and code are turned off for Argus (Connections). Answer in text only.';
    }
    const k = kindOfTool(n, args, effective);
    if (al.kinds.has(k)) return null;
    const what = KIND_LABEL[k].toLowerCase();
    if (al.reasons[k] === 'connection') {
        return `Not available: "${what}" is switched off in the user's Connections. Finish without it and say so in your result.`;
    }
    return `Not allowed in this step: "${what}" needs the user's approval first. Do not try another way round it. `
        + 'If the task cannot be finished without it, call add_step with that action as its own step (the user will be asked), then finish this step.';
}

/** Can this tool NAME never be used in this turn (so it is not even offered)? */
function nameBanned(al, name) {
    const n = String(name || '');
    if (n === 'web') return al.web === 'off';
    if (n === 'http_request') return al.web === 'off';
    return !!refusalFor(al, n, null, null);
}

// ── approvals ─────────────────────────────────────────────────────────────
/** Does this step stop for the user before it runs? */
function needsApproval(step, rules) {
    if (!step || step.ok) return false;
    if (step.status && step.status !== 'todo' && step.status !== 'failed') return false;
    if (step.hold != null) return !!step.hold;
    return cleanRules(rules)[step.k] === 'ask';
}

function approvalFor(job, rules) {
    const s = job.steps[job.at];
    if (!s) return null;
    const facts = [['Task', job.short || job.title], ['Step', `${job.at + 1} of ${job.steps.length}`], ['This allows', KIND_LABEL[s.k] || s.k]];
    if (job.source && job.source.conversationTitle) facts.push(['From chat', job.source.conversationTitle]);
    return { q: s.ask || (/[?]$/.test(s.t) ? s.t : `${s.t}?`), facts };
}

// ── text helpers ──────────────────────────────────────────────────────────
const cap = s => { const t = String(s || '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; };
function clip(s, n) { const t = String(s == null ? '' : s); return t.length > n ? `${t.slice(0, Math.max(0, n - 1)).trimEnd()}…` : t; }

/** Guess a step's kind from its words (steps the user types by hand). */
function guessKind(text) {
    const t = String(text || '').toLowerCase();
    if (/\b(send|message|e-?mail|text|post|publish|tweet|upload|submit to|reply to|notify (?!me\b)|tell (?!me\b)\w+)\b/.test(t)) return 'msg';
    if (/\b(fill (in|out)|sign up|log ?in|book|reserve|order|buy|purchase|click|check ?out|register|apply (on|at|for)|download (it |them )?(from|through) the (site|page|browser))\b/.test(t)) return 'act';
    if (/\b(run|execute|compile|build|script|program|code|install|test (it|the)|benchmark)\b/.test(t)) return 'code';
    if (/\b(write|draft|create|make|generate|prepare|compose|summari[sz]e (it |them )?(in|into|as)|report|pdf|document|spreadsheet|chart|slide|table|save)\b/.test(t)) return 'draft';
    return 'look';
}

/** First sentence of a result, as the one-line outcome of a step. */
function noteOf(text, max = 180) {
    const lines = String(text || '').replace(/```[\s\S]*?```/g, ' ').split('\n').map(l => l.trim()).filter(l => l && !/^[-=*_]{3,}$/.test(l) && !/^\|?[\s:|-]+\|?$/.test(l));
    // A heading says what the text is about, not what was found.
    const body = lines.filter(l => !/^#{1,6}\s/.test(l) && !/^\*\*[^*]+\*\*:?$/.test(l));
    // "Here is what I found:" introduces the finding; the finding is the next line.
    const lead = body.length > 1 && /:\s*$/.test(body[0]) ? 1 : 0;
    let t = (body[lead] || body[0] || lines[0] || '').replace(/^#+\s*/, '').replace(/[*_`>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    t = t.replace(/^[-•\d.)\s]+/, '').replace(/^BLOCKED:\s*/i, '');
    const m = t.match(/^(.{20,}?[.!?])(\s|$)/);
    return clip(m ? m[1] : t, max);
}

function shortTitle(title) {
    const words = String(title || '').trim().split(/\s+/);
    const s = words.slice(0, 4).join(' ');
    return s.length < String(title || '').trim().length ? s.replace(/[,:;.-]+$/, '') : String(title || '').trim();
}

// ── plans ─────────────────────────────────────────────────────────────────
const MAX_STEPS = 6;
const MAX_JOB_STEPS = 10;

function planPrompt({ request, context = '', details = '', design = false, scheduled = false, name = 'the user', notes = [], today = new Date(), connections = '' }) {
    const noteText = notes.length ? `\nKnown about ${name}: ${notes.slice(0, 12).map(n => n.t).join(' | ')}` : '';
    return [
        `You plan tasks for Argus, a background agent that works for ${name} on their own server. Argus has real tools: web search and page reading, a browser it can drive, a sandbox for files, reports, charts and code, the user's saved chats, and (when connected) Telegram or Slack to tell the user things.`,
        `Break the request into 1 to 5 steps. One step is one piece of work an agent with tools finishes in one go — several searches and page reads are ONE step, not five. A simple question is ONE step. The last step produces exactly what was asked for. Add no step nobody asked for (no "verify", no "notify" unless the request says so).`,
        'Each step has a kind:',
        '- look: find out — search, read pages and files, read the user\'s chats, compare, check whether something changed',
        '- draft: write a file, report, document, chart or picture',
        '- code: run or build code',
        '- act: do something ON a website through a browser — fill in a form, sign up, order, click through, download from behind a button',
        '- msg: send or post something to someone else, or change something outside this server',
        'Telling the USER the result is never a step of its own: Argus reports back by itself.',
        'For act and msg steps add "ask": the yes/no question to put to the user before doing it, with the concrete detail ("Submit the cancellation form on gym.example?").',
        'If the request is to do something REPEATEDLY or to keep watching ("every morning", "each hour", "monitor", "keep an eye on", "tell me when"), add "schedule": {"time":"HH:MM" (24h, local; 08:00 when no time is given), "days":[0-6 with 0=Sunday; all seven for every day, 1-5 for weekdays], "every": minutes between runs for something checked many times a day, else 0}. Otherwise "schedule" is null.',
        `Today is ${today.toDateString()}.${connections ? ` ${connections}` : ''}${noteText}`,
        context ? `\nWhat the request refers to (from the user's chat):\n${context}` : '',
        details ? `\nThe details of this task (part of the request: the plan has to cover them, and each step is given them in full):\n${details}` : '',
        scheduled ? 'This task runs again and again on a schedule. Plan ONE run of it; "schedule" stays null. Argus remembers between runs what was already handled, so "only what is new" needs no step of its own: it belongs to the step that gathers.' : '',
        design ? 'The finished document is built into the user\'s own design template: writing its content, building the page and making the PDF are ONE draft step, the last one. Do not plan a separate step for the PDF.' : '',
        `\nThe request:\n${request}`,
        '\nReply with JSON only, no other text:\n{"title": "the task in at most 70 characters, as the user would say it", "short": "2 to 4 words", "steps": [{"text": "starts with a verb, at most 90 characters", "kind": "look|draft|code|act|msg", "ask": "only for act and msg"}], "schedule": null}',
    ].filter(Boolean).join('\n');
}

function cleanSchedule(s) {
    if (!s || typeof s !== 'object') return null;
    const m = String(s.time || '').match(/^(\d{1,2}):(\d{1,2})/);
    const hh = m ? Math.min(23, parseInt(m[1], 10)) : 8, mm = m ? Math.min(59, parseInt(m[2], 10)) : 0;
    let days = Array.isArray(s.days) ? [...new Set(s.days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
    if (!days.length) days = [0, 1, 2, 3, 4, 5, 6];
    let every = Math.round(Number(s.every) || 0);
    if (!(every > 0)) every = 0;
    else every = Math.max(5, Math.min(every, 24 * 60));
    return { time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, days, every };
}

function cleanSteps(list, max = MAX_STEPS) {
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
        const o = typeof raw === 'string' ? { text: raw } : (raw && typeof raw === 'object' ? raw : null);
        if (!o) continue;
        const t = cap(clip(String(o.text || o.t || o.step || o.title || '').replace(/\s+/g, ' ').replace(/^\d+[.)]\s*/, ''), 110));
        if (t.length < 3) continue;
        const kRaw = String(o.kind || o.k || '').toLowerCase();
        const k = KIND_KEYS.includes(kRaw) ? kRaw : guessKind(t);
        const step = { t, k };
        const ask = String(o.ask || o.q || '').replace(/\s+/g, ' ').trim();
        if (ask && (k === 'act' || k === 'msg')) step.ask = clip(ask, 160);
        out.push(step);
        if (out.length >= max) break;
    }
    return out;
}

/** The outermost JSON object in a model reply. */
function jsonIn(text) {
    const s = String(text || '').replace(/```(?:json)?/gi, '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    return a >= 0 && b > a ? s.slice(a, b + 1) : null;
}

/** A model's plan reply → {title, short, steps, schedule}; null when unusable. */
function parsePlan(raw, { request = '', repair = null } = {}) {
    const body = jsonIn(raw);
    if (!body) return null;
    let v = null;
    try { v = JSON.parse(body); } catch (_) {
        if (typeof repair === 'function') { try { v = JSON.parse(repair(body)); } catch (_e) { v = null; } }
    }
    if (!v || typeof v !== 'object') return null;
    const steps = cleanSteps(v.steps);
    if (!steps.length) return null;
    const title = cap(clip(String(v.title || request).replace(/\s+/g, ' ').replace(/[.!]+$/, ''), 90)) || 'Task';
    const short = clip(String(v.short || '').replace(/\s+/g, ' ').trim(), 32) || shortTitle(title);
    return { title, short, steps, schedule: cleanSchedule(v.schedule) };
}

// "Send the summary to Telegram" as a step of its own. A scheduled run's
// result goes to the user's phone by itself when it ends, so such a step only
// sends it twice — or, when its kind asks first, stops every run for approval.
const DELIVERY_STEP_RE = /^(?:then\s+|finally\s+)?(?:send|post|push|deliver|forward|share|notify|message|report|tell)\b[^.]{0,90}\b(?:telegram|slack|(?:my|the|their)\s+phone|the user|me|them)\b/i;
const OTHER_PEOPLE_RE = /\b(?:to|for|with)\s+(?:the\s+|my\s+|our\s+)?(?:team|customers?|clients?|provider|support|vendor|landlord|group|channel\b|#\w)/i;
/** A plan's steps without the ones that only hand the result to the user. Never leaves a plan empty. */
function withoutDelivery(steps) {
    const list = Array.isArray(steps) ? steps : [];
    const kept = list.filter(s => !(s && DELIVERY_STEP_RE.test(String(s.t || s.text || '')) && !OTHER_PEOPLE_RE.test(String(s.t || s.text || ''))));
    return kept.length ? kept : list;
}

/** A plan when the model gave none: the request itself, as one or two steps. */
function fallbackPlan(request) {
    const text = String(request || '').replace(/\s+/g, ' ').trim();
    const title = cap(clip(text.replace(/[.!]+$/, ''), 90)) || 'Task';
    const k = guessKind(text);
    const steps = k === 'look' || k === 'draft'
        ? [{ t: clip(cap(text), 110), k }]
        : [{ t: 'Find out what it takes', k: 'look' }, { t: clip(cap(text), 110), k }];
    return { title, short: shortTitle(title), steps, schedule: scheduleFromText(text) };
}

// ── schedules ─────────────────────────────────────────────────────────────
const DAY_WORDS = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };

/** A schedule read from plain words ("every weekday at 7:30am", "every 2 hours"), or null. */
function scheduleFromText(text) {
    const t = String(text || '').toLowerCase();
    const recurring = /\b(every|each|daily|hourly|weekly|nightly|monitor|keep an eye|tell me when|notify me when|alert me when|let me know when)\b/.test(t);
    if (!recurring) return null;
    let every = 0;
    const iv = t.match(/\bevery\s+(\d+)?\s*(min(?:ute)?s?|hours?|hrs?)\b/);
    if (iv) every = (parseInt(iv[1] || '1', 10) || 1) * (/^h/.test(iv[2]) ? 60 : 1);
    else if (/\bhourly\b|\bevery hour\b|\beach hour\b/.test(t)) every = 60;
    else if (/\b(monitor|keep an eye|tell me when|notify me when|alert me when|let me know when)\b/.test(t) && !/\b(every|each) (day|morning|evening|night|week)|daily|weekly\b/.test(t)) every = 60;
    let time = '08:00';
    const at = t.match(/\b(?:at|@)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
    if (at) {
        let h = parseInt(at[1], 10); const m = parseInt(at[2] || '0', 10);
        if (at[3] === 'pm' && h < 12) h += 12;
        if (at[3] === 'am' && h === 12) h = 0;
        if (h <= 23 && m <= 59) time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    } else if (/\b(evening|night|nightly)\b/.test(t)) time = '20:00';
    else if (/\bafternoon\b/.test(t)) time = '14:00';
    else if (/\bnoon\b/.test(t)) time = '12:00';
    let days = [0, 1, 2, 3, 4, 5, 6];
    if (/\bweekdays?\b|\bwork ?days?\b/.test(t)) days = [1, 2, 3, 4, 5];
    else if (/\bweekends?\b/.test(t)) days = [0, 6];
    else {
        const named = Object.keys(DAY_WORDS).filter(d => new RegExp(`\\b${d}s?\\b`).test(t)).map(d => DAY_WORDS[d]);
        if (named.length) days = named.sort();
    }
    return cleanSchedule({ time, days, every });
}

const minutesOf = hhmm => { const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/); return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 8 * 60; };
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Should this schedule start a run now? `s.lastRunAt` = ms of its last start. */
function scheduleDue(s, now = new Date(), { catchUpMs = 6 * 3600 * 1000 } = {}) {
    if (!s || !s.on) return false;
    const days = Array.isArray(s.days) && s.days.length ? s.days : [0, 1, 2, 3, 4, 5, 6];
    if (!days.includes(now.getDay())) return false;
    const last = Number(s.lastRunAt) || 0;
    if (s.every > 0) {
        if (!last) return true;
        return now.getTime() - last >= s.every * 60000 - 5000;
    }
    const at = new Date(now); at.setHours(0, 0, 0, 0); at.setMinutes(minutesOf(s.time));
    if (now < at) return false;
    if (now.getTime() - at.getTime() > catchUpMs) return false;       // long past: wait for tomorrow
    if (last && dayKey(new Date(last)) === dayKey(now) && last >= at.getTime() - 60000) return false;
    // A schedule made after today's time starts tomorrow.
    if (s.createdAt && s.createdAt > at.getTime()) return false;
    return true;
}

/** ms of the next start, for the list. */
function nextRun(s, now = new Date()) {
    if (!s || !s.on) return null;
    const days = Array.isArray(s.days) && s.days.length ? s.days : [0, 1, 2, 3, 4, 5, 6];
    if (s.every > 0) {
        const last = Number(s.lastRunAt) || 0;
        let t = last ? last + s.every * 60000 : now.getTime();
        if (t < now.getTime()) t = now.getTime();
        const d = new Date(t);
        for (let i = 0; i < 8 && !days.includes(d.getDay()); i++) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); }
        return d.getTime();
    }
    for (let i = 0; i < 8; i++) {
        const d = new Date(now); d.setDate(d.getDate() + i); d.setHours(0, 0, 0, 0); d.setMinutes(minutesOf(s.time));
        if (!days.includes(d.getDay())) continue;
        if (i === 0 && !scheduleDue({ ...s, lastRunAt: s.lastRunAt }, now) && d <= now) continue;
        return Math.max(d.getTime(), now.getTime());
    }
    return null;
}

function scheduleWords(s) {
    if (!s) return '';
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const d = (s.days || []).length === 7 ? 'every day' : (s.days || []).join() === '1,2,3,4,5' ? 'on weekdays' : (s.days || []).join() === '0,6' ? 'on weekends' : `on ${(s.days || []).map(x => names[x]).join(', ')}`;
    if (s.every > 0) return `every ${s.every >= 60 && s.every % 60 === 0 ? `${s.every / 60 === 1 ? 'hour' : `${s.every / 60} hours`}` : `${s.every} minutes`}, ${d}`;
    const [h, m] = String(s.time || '08:00').split(':').map(Number);
    return `at ${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}, ${d}`;
}

/** Is `now` inside the quiet hours (which may wrap midnight)? */
function inQuietHours(prefs, now = new Date()) {
    if (!prefs || !prefs.quietFrom || !prefs.quietTo) return false;
    const a = minutesOf(prefs.quietFrom), b = minutesOf(prefs.quietTo), n = now.getHours() * 60 + now.getMinutes();
    if (a === b) return false;
    return a < b ? (n >= a && n < b) : (n >= a || n < b);
}

// ── "send this to Argus" inside a normal chat ─────────────────────────────
const NAME = '(?:argus|(?:the|my|your|our|an?)\\s+(?:ai\\s+|background\\s+|personal\\s+)?agent|agent)';
const GIVE = '(?:send|hand|pass|give|forward|delegate|assign|route|push|move|ship|kick|throw|shoot|punt|escalate|transfer|offload|off-?load|queue|drop)';
const OBJ = '(?:\\s+(?:this|that|it|these|those|them|all (?:of )?(?:this|that)|everything|the (?:above|rest|task|job|request|work|whole thing|conversation|chat)|this (?:task|job|request|chat|conversation|one)|that (?:task|job|one)))?';
const HANDOFF_RES = [
    // "send this to Argus", "hand it off to the agent", "pass that over to my agent"
    new RegExp(`\\b${GIVE}${OBJ}(?:\\s+(?:off|over|along|on))?\\s+to\\s+${NAME}\\b`, 'i'),
    // "send to Argus: research X"
    new RegExp(`^\\s*(?:please\\s+)?${GIVE}\\s+(?:off\\s+|over\\s+)?to\\s+${NAME}\\b`, 'i'),
    // "have Argus do this", "let Argus handle it", "ask Argus to …", "get Argus on this"
    /\b(?:have|let|ask|get|tell|make)\s+argus\b/i,
    // "Argus, find me …", "@argus …", "hey Argus …"
    /^\s*(?:hey\s+|ok(?:ay)?\s+|hi\s+)?@?argus\s*[,:—-]\s*\S/i,
    /^\s*@argus\b/i,
    // "Argus can take this", "this is one for Argus", "put Argus on it"
    /\b(?:one|job|task|work)\s+for\s+argus\b/i,
    /\bput\s+argus\s+on\b/i,
    /\bargus\s+(?:can|should|could|will)\s+(?:take|handle|do|run|finish|pick)\b/i,
];
// Talk ABOUT Argus is not a hand-over.
const NOT_HANDOFF_RE = /\b(?:what|who|how|why|where|when)\b[^.?!\n]{0,40}\bargus\b[^.?!\n]*\?|^\s*(?:is|are|does|did|do|can|could|should|will|has|was)\s+argus\b|\b(?:don'?t|do not|never|not|without|instead of|rather than|stop)\s+(?:\w+\s+){0,3}(?:send|hand|pass|give|forward|delegate|ask|use|have|let|tell)\b[^.!?\n]{0,30}\b(?:argus|agent)\b/i;

/**
 * Is this chat message a hand-over to Argus?
 * @returns {null | {task:string, bare:boolean}}  task = the words that describe
 *   the work once the hand-over phrase is taken out; bare = nothing but the phrase.
 */
function detectHandoff(text) {
    const raw = String(text || '').trim();
    if (!raw || raw.length > 6000) return null;
    // Only the user's own closing words decide: a pasted document that mentions
    // an agent does not.
    const head = raw.length > 900 ? `${raw.slice(0, 300)}\n${raw.slice(-500)}` : raw;
    if (!HANDOFF_RES.some(re => re.test(head))) return null;
    if (NOT_HANDOFF_RE.test(head)) return null;
    // "an agent" / "agents" alone is the parallel-workers feature, not Argus.
    if (!/\bargus\b/i.test(head) && !new RegExp(`\\b${GIVE}\\b`, 'i').test(head)) return null;
    let task = raw;
    const cut = [
        new RegExp(`\\b(?:please\\s+|can you\\s+|could you\\s+|just\\s+|now\\s+|ok(?:ay)?,?\\s+|and\\s+|then\\s+)*${GIVE}${OBJ}(?:\\s+(?:off|over|along|on))?\\s+to\\s+${NAME}\\b(?:\\s+(?:to|and|so (?:that )?(?:it|he|she|they) can)\\b)?[\\s,:;.!—-]*`, 'ig'),
        /\b(?:please\s+|can you\s+|could you\s+|just\s+)*(?:have|let|ask|get|tell|make)\s+argus\s+(?:to\s+|on\s+(?:this|that|it)\b[\s,:;.!—-]*)?/ig,
        /^\s*(?:hey\s+|ok(?:ay)?\s+|hi\s+)?@?argus\s*[,:—-]?\s*/i,
        /\b(?:this is |that'?s |it'?s )?(?:a |one |a job |a task )for argus\b[\s,:;.!—-]*/ig,
        /\bput\s+argus\s+on\s+(?:this|that|it)\b[\s,:;.!—-]*/ig,
        /\b(?:in the background|when you(?:'re| are) done|for me|please|thanks|thank you)\b[\s,.!]*$/i,
    ];
    for (const re of cut) task = task.replace(re, ' ');
    // "…and have it find three plans" → "find three plans"
    task = task.replace(/^[\s,:;.!?—-]*(?:and\s+|then\s+|to\s+)*(?:(?:have|let|ask|get|tell|make)\s+(?:it|him|her|them)\s+(?:to\s+)?)?/i, '');
    task = task.replace(/\s+/g, ' ').replace(/^[\s,:;.!?—-]+|[\s,:;—-]+$/g, '').trim();
    // What is left has to say something to do.
    const words = task.split(/\s+/).filter(w => /[a-z0-9]{2,}/i.test(w));
    const filler = /^(?:it|this|that|them|these|those|all|everything|the|whole|thing|task|job|request|chat|conversation|above|rest|now|then|and|so|ok|okay|yes|yeah|sure|go|ahead|do|handle|take|care|of|on|over|can|you|just|please|to|finish|continue|with|for|me|up)$/i;
    const meaningful = words.filter(w => !filler.test(w.replace(/[^a-z0-9]/gi, '')));
    const bare = meaningful.length < 2;
    return { task: bare ? '' : task, bare };
}

// ── is this message a job, or just a question? ────────────────────────────
const POLITE_RE = /^\s*(?:(?:hey|hi|ok(?:ay)?|so|and|also|now|then|argus)[,\s]+)*(?:please\s+)?(?:(?:can|could|would|will) you\s+(?:please\s+)?|i(?:'d| would) like you to\s+|i (?:need|want) you to\s+|i (?:need|want)\s+(?=a |an |the |you )|go (?:and |ahead and )?|help me\s+(?:to\s+)?)?/i;
const JOB_VERB_RE = /^(?:research|investigate|look into|compare|write|draft|create|make|build|generate|prepare|put together|compile|analy[sz]e|audit|review|monitor|watch|track|keep an eye|collect|gather|scrape|book|reserve|order|buy|sign (?:me )?up|register|cancel|renew|apply|send|e-?mail|post|publish|download|plan|organi[sz]e|schedule|remind|set up|find (?:me )?(?:the |a |an |some |\d+|two|three|four|five|all|every|out)|check|summari[sz]e|digest|translate|convert|clean up|update|fix|test|every|each)\b/i;
const ABOUT_ARGUS_RE = /\b(?:what|which|how|why|when|where|who)\b[^.!\n]{0,60}\b(?:you|your|job|jobs|schedule|schedules|plan|approval|needs me|waiting|status|going|doing|done|found|find out)\b|^\s*(?:status|what needs me|how is|how are|did you|have you|are you|is it|is the|show me (?:the|my) (?:jobs?|schedules?|plan))/i;

/**
 * In the chat with Argus: does this message ask for WORK (plan it at once), as
 * opposed to a question or small talk (answer it)? Deliberately strict: a wrong
 * "yes" shows a plan card to someone who asked a question.
 */
function jobShaped(text) {
    const raw = String(text || '').trim();
    if (raw.length < 12 || raw.length > 4000) return false;
    if (ABOUT_ARGUS_RE.test(raw)) return false;
    const body = raw.replace(POLITE_RE, '');
    const words = body.split(/\s+/).filter(Boolean);
    if (words.length < 4) return false;
    if (scheduleFromText(raw) && /\b(every|each|daily|hourly|weekly|nightly)\b/i.test(raw)) return true;
    // A plain question stays a question, however it is worded.
    if (/^(?:what|who|whom|whose|when|where|why|how|which|is|are|was|were|do|does|did|has|have|had|am|should|shall|may|might)\b/i.test(body)) return false;
    return JOB_VERB_RE.test(body);
}

// A message about something that already exists: "fix the news report task",
// "pause that schedule", "why did the digest fail", "run the commit monitor
// now". Planned as a NEW task it starts in an empty folder and is blocked at
// once ("/workspace is empty and no news site URLs were provided"): it has to
// reach the existing automation or task instead.
const MANAGE_VERB_RE = /\b(?:fix|repair|debug|troubleshoot|change|edit|modify|update|adjust|tweak|improve|rename|reschedule|pause|resume|stop|disable|enable|turn (?:it |that |this )?(?:on|off)|switch (?:it |that |this )?(?:on|off)|delete|remove|re-?run|run|test|retry|restart|unblock|continue|look at|check on|why (?:did|is|does|has|was|are|were))\b/i;
const EXISTING_NOUN_RE = /\b(?:the|my|that|this|our|existing|current|last|latest|previous|blocked|failed|stuck)\b[^.!?\n]{0,70}\b(?:tasks?|schedules?|automations?|jobs?|runs?)\b/i;
const GENERIC_WORDS = new Set('the a an and or to of for in on at my me it is with from this that task tasks schedule automation job run report reports test fix check new every day daily'.split(' '));
const wordsOf = (t) => (String(t || '').toLowerCase().match(/[a-z0-9][a-z0-9.-]{2,}/g) || []).map(w => (w.length > 4 ? w.replace(/(?:es|s)$/, '') : w));
function refersToExisting(text, { schedules = [], jobs = [] } = {}) {
    const raw = String(text || '').trim();
    if (raw.length < 6 || raw.length > 3000) return null;
    if (!schedules.length && !jobs.length) return null;
    if (!MANAGE_VERB_RE.test(raw)) return null;
    const mine = new Set(wordsOf(raw).filter(w => !GENERIC_WORDS.has(w)));
    const score = (t) => { const seen = new Set(); let n = 0; for (const w of wordsOf(t)) { if (!GENERIC_WORDS.has(w) && mine.has(w) && !seen.has(w)) { seen.add(w); n += 1; } } return n; };
    let best = null;
    for (const sc of schedules) { const n = score(`${sc.text} ${(sc.plan && sc.plan.title) || ''} ${(sc.output && sc.output.name) || ''}`); if (n && (!best || n > best.n)) best = { kind: 'schedule', id: sc.id, n }; }
    for (const j of jobs.slice(0, 40)) { const n = score(`${j.title} ${j.short || ''}`); if (n && (!best || n > best.n)) best = { kind: 'job', id: j.id, n }; }
    const named = EXISTING_NOUN_RE.test(raw);
    if (!named && !(best && best.n >= 2)) return null;
    return best || { kind: null, id: null, n: 0 };
}

// ── Self-repair: a blocked task is looked at before the person is asked ──
function repairPrompt({ job, details = '', why = '', result = '', scheduled = false, tried = [] }) {
    const steps = (job.steps || []).map((x, i) => `${i + 1}. [${x.status || 'todo'}] ${clip(x.t, 160)}${x.note ? ` — ${clip(x.note, 220)}` : ''}${x.error ? ` — ERROR: ${clip(x.error, 220)}` : ''}`).join('\n');
    return [
        'You are Argus, a background agent. One of your own tasks is BLOCKED. Work out why and what gets it going again.',
        `TASK: ${clip(job.goal || job.title, 900)}`,
        scheduled ? 'It is a run of an automation (it repeats on a schedule).' : 'It is a one-time task.',
        details ? `ITS DETAILS (the instructions every step is given):\n${clip(details, 5000)}` : 'It has no further details.',
        `STEPS SO FAR:\n${steps}`,
        `WHY IT STOPPED: ${clip(why, 600)}`,
        result ? `WHAT THE BLOCKED STEP WROTE (end of it):\n${String(result).slice(-2500)}` : '',
        tried.length ? `ALREADY TRIED, do not suggest the same again:\n${tried.map(t => `- ${clip(t, 200)}`).join('\n')}` : '',
        '',
        'Choose ONE action:',
        '- "retry": the failure was passing (a time-out, a busy model, a site that did not answer once, a tool that failed by chance). Nothing needs to change.',
        '- "instruct": the step went about it the wrong way or lacked an instruction YOU can give from what is written above (another source for the same thing, a different tool or route, a value that is already in the details, a clearer order of work). Write that instruction in "text" as plain orders to yourself, 1 to 5 sentences, concrete. Never invent facts, addresses, names, credentials or files that are not above.',
        '- "needs_user": only the person can supply what is missing (a sign-in, a key, a choice between options, a file or address that is nowhere above). Put the exact question in "text".',
        '- "none": it cannot be done at all as asked. Say why in "cause".',
        scheduled ? 'For "instruct", set "keep": true when later runs of the automation need the same instruction, false when it only concerns this run.' : '',
        '',
        'Reply with JSON only: {"cause": "one sentence, plain words", "action": "retry|instruct|needs_user|none", "text": "...", "keep": true|false, "say": "one sentence for the person: what you will do or what you need"}',
    ].filter(x => x !== '').join('\n');
}
function parseRepair(raw) {
    const body = jsonIn(raw);
    if (!body) return null;
    let o = null;
    try { o = JSON.parse(body); } catch (_) { try { o = JSON.parse(require('jsonrepair').jsonrepair(body)); } catch (__) { return null; } }
    if (!o || typeof o !== 'object') return null;
    const action = String(o.action || '').toLowerCase().replace(/[^a-z_]/g, '');
    if (!['retry', 'instruct', 'needs_user', 'none'].includes(action)) return null;
    const text = clip(String(o.text || '').trim(), 1200);
    if (action === 'instruct' && text.length < 12) return null;
    return { action, text, keep: o.keep === true, cause: clip(String(o.cause || '').trim(), 300), say: clip(String(o.say || o.cause || '').trim(), 300) };
}

/** A plan worth showing before it runs (anything more than one plain lookup). */
function planWorthShowing(plan, rules) {
    if (!plan || !Array.isArray(plan.steps) || !plan.steps.length) return false;
    if (plan.schedule || plan.persist) return true;
    if (plan.steps.length > 1) return true;
    const s = plan.steps[0];
    return s.k !== 'look' || needsApproval({ ...s, status: 'todo' }, rules);
}

function planSentence(plan, rules) {
    const n = plan.steps.filter(s => needsApproval({ ...s, status: 'todo' }, rules)).length;
    const when = (plan.schedule ? ` It runs ${scheduleWords(plan.schedule)}, and once right away.` : '')
        + (plan.persist ? ' Persistent mode is on: after the plan I test the result and keep fixing until it works.' : '');
    return (n ? `Here is the plan. I\u2019ll ask for your approval ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`} along the way.` : 'Here is the plan. With your current permissions I won\u2019t need to ask.') + when;
}

// ── prompts ───────────────────────────────────────────────────────────────
function persona({ name = 'the user', voice = 'brief', notes = [], today = new Date() } = {}) {
    const lines = [
        `You are Argus, ${name}'s personal agent on their own model server. You take work off their hands: you plan it, do it with your tools, and report back plainly.`,
        `Voice: ${voice === 'warm' ? 'friendly and conversational, a sentence or two of context is welcome' : 'short and plain, the fact first'}. Everyday words. Exact names, times, amounts, links and file paths. No exclamation marks, no filler, no praise.`,
        'Say only what a tool result in this turn or the notes below support. Never say something was sent, booked, changed or found unless it was. When something could not be done, say what stopped it and the nearest thing you can do instead.',
        `Today is ${today.toDateString()}.`,
    ];
    const known = (notes || []).filter(n => n && n.t).slice(0, 30);
    if (known.length) {
        lines.push(`What you remember about ${name} (their own notes come first; "unconfirmed" ones are your guesses — use them carefully):`);
        for (const n of known) lines.push(`- ${n.t}${n.guess ? ' (unconfirmed)' : ''}`);
    }
    return lines.join('\n');
}

function allowedLine(al) {
    const yes = KINDS.filter(x => al.kinds.has(x.k)).map(x => x.label.toLowerCase());
    const no = KINDS.filter(x => !al.kinds.has(x.k)).map(x => x.label.toLowerCase());
    return `Allowed now: ${yes.join('; ') || 'nothing but answering'}.${no.length ? ` Not allowed now: ${no.join('; ')}.` : ''}`;
}

// ── persistent mode: work, check for real, fix, check again ───────────────
const PERSIST_RE = /\b(?:until (?:it(?:'s| is)?|everything(?:'s| is)?|all (?:of it )?is|the (?:task|job|work|build|tests?) (?:is|are|pass(?:es)?))?\s*(?:done|finished|complete(?:d)?|working|works|passing|pass|right|perfect|fully (?:working|done))|keep (?:going|working|at it|trying|iterating)|do(?:n'?t| not) stop|persistent(?:ly)?|persist mode|no matter how (?:long|many)|as long as it takes|iterate until|end[- ]to[- ]end until)\b/i;
/** Did the person ask Argus to keep at it until the work is really finished? */
const wantsPersist = text => PERSIST_RE.test(String(text || ''));

const CHECK_STEP = 'Check the work against what was asked';
const FIX_STEP = 'Fix what the check found';

/**
 * What a check step concluded. The first line decides; anything unclear counts
 * as not complete (stopping early is the expensive mistake here).
 * @returns {{complete:boolean, report:string, issues:string}}
 */
function parseCheck(text) {
    const raw = String(text || '').trim();
    const lines = raw.split('\n');
    const first = (lines.find(l => l.trim()) || '').replace(/[*_`#>]/g, '').trim();
    const rest = lines.slice(lines.findIndex(l => l.trim()) + 1).join('\n').trim();
    if (/^not\s+complete\b|^incomplete\b/i.test(first)) return { complete: false, report: '', issues: rest || first.replace(/^not\s+complete[:.\s-]*/i, '') };
    if (/^complete\b/i.test(first) && !/\bnot\b/i.test(first.slice(0, 24))) return { complete: true, report: rest || raw, issues: '' };
    // No verdict line: read the text.
    if (/\b(not complete|still (?:missing|broken|failing|fails)|does not (?:work|run|build|load)|doesn'?t (?:work|run|build|load)|errors? remain|failed to)\b/i.test(raw)) return { complete: false, report: '', issues: raw };
    return { complete: false, report: '', issues: `The check gave no clear verdict. Its report:\n${clip(raw, 1200)}` };
}

/** The step a fix belongs to: the strongest kind of work this task has done so far (never act or msg). */
function workKind(job) {
    const kinds = (job.steps || []).filter(s => !s.check).map(s => s.k);
    return kinds.includes('code') ? 'code' : kinds.includes('draft') ? 'draft' : 'code';
}

const MAX_DETAILS = 12000;
/** The longer part of a task: sources, instructions, how the result should look. */
function cleanDetails(text) {
    return clip(String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{4,}/g, '\n\n\n').trim(), MAX_DETAILS);
}

/**
 * "NOTHING NEW: no commit since the last run" — a step that found the task has
 * nothing to do this time. Only the first line counts.
 * @returns {null | string}  what it said, or null
 */
function parseNothingNew(text) {
    const first = (String(text || '').split('\n').find(l => l.trim()) || '').replace(/[*_`#>]/g, '').trim();
    const m = /^nothing\s+(?:is\s+)?new\b[\s:.,—–-]*(.*)$/i.exec(first);
    if (!m) return null;
    return m[1].trim() || 'Nothing new since the last run.';
}

/** What a step is told about the user's design template. */
function designBlock(design) {
    if (!design || !design.sample) return '';
    const out = design.out || {};
    const fmts = (out.formats && out.formats.length ? out.formats : ['pdf']).map(f => String(f).toUpperCase()).join(' and ');
    return [
        `\nTHE DESIGN: the result is a page in the user's own HTML template${design.title ? ` ("${design.title}")` : ''}. Its <head>, fonts and CSS are kept exactly as they are — you never write or copy them.`,
        'You write ONLY the page body and hand it to page_from_template (body, or bodyFile for a body you saved under /workspace). The server puts it into the template, checks it, makes the ' + fmts + ` and hands it over${out.name ? ` as the file "${out.name}" (that is the file's name, given by the server — not a title or a heading for the page)` : ''}. Do not build the page any other way (no create_file of a whole page, no html_to_pdf, no create_report).`,
        `Follow the template body below: the same outer element${design.roots && design.roots.length ? ` (${design.roots.join(', ')})` : ''}, the same structure and the same class names; repeat or leave out a block to fit the real content. Replace every sample text and every [bracketed note] with the real thing — nothing of the sample may remain.`,
        'The template body:',
        '```html',
        design.sample,
        '```',
    ].join('\n');
}

/** The pages earlier steps read, kept as files: the text itself is there, not only what a result said about it. */
function keptLines(job, index) {
    const list = (Array.isArray(job.reads) ? job.reads : []).filter(r => r && r.file && r.step <= index);
    if (!list.length) return '';
    const shown = list.slice(-30);
    return [
        `\nThe pages earlier steps read are kept in full as files${list.length > shown.length ? ` (the latest ${shown.length} of ${list.length})` : ''} — open the ones you need with read_file instead of reading the web again:`,
        ...shown.map(r => `- /workspace/read/${r.file}${r.title ? ` — ${r.title}` : ''}${r.chars ? ` (${Number(r.chars).toLocaleString('en-US')} characters)` : ''}`),
    ].join('\n');
}

/** The user-slot message for one step of a job. */
function stepPrompt({ job, index, al, name = 'the user', canNotify = false, resultChars = 1800, design = null, scheduled = false }) {
    const step = job.steps[index];
    const persist = !!(job.persist && job.persist.on);
    const last = index === job.steps.length - 1 && !persist;
    const plan = job.steps.map((s, i) => {
        const tag = i < index ? (s.status === 'skipped' ? 'skipped' : 'done') : i === index ? 'NOW' : 'later';
        return `${i + 1}. [${tag}] ${s.t}${i < index && s.note ? ` — ${s.note}` : ''}`;
    }).join('\n');
    // Only the latest results in full: a long task would otherwise carry every
    // earlier report into every step (the one-line outcomes stay in the plan above).
    const earlier = job.steps.slice(0, index).filter(s => s.status === 'done' && s.result).slice(-3);
    const results = earlier.map((s, i) => {
        const isPrev = i === earlier.length - 1;
        return `--- Result of "${s.t}" ---\n${clip(s.result, isPrev ? resultChars * 3 : resultChars)}`;
    }).join('\n\n');
    const head = [
        `[ARGUS JOB] ${job.title}`,
        `What ${name} asked for: ${job.goal}`,
        job.context ? `\nBackground from the chat this came from${job.source && job.source.conversationTitle ? ` ("${job.source.conversationTitle}")` : ''}:\n${job.context}` : '',
        job.brief ? `\nThe details of this task (they are part of what ${name} asked for — follow them):\n${job.brief}` : '',
        Array.isArray(job.replies) && job.replies.length ? `\nWhat ${name} added when this task was blocked (it settles what was missing):\n${job.replies.slice(-6).map(r => `- ${clip(r.t, 1500)}`).join('\n')}` : '',
        `\nThe plan:\n${plan}`,
        results ? `\nWhat the latest steps produced:\n${results}` : '',
        index > 0 ? '\nFiles written by earlier steps are still in /workspace.' : '',
        keptLines(job, index),
    ];
    if (step.check) {
        return [...head,
            `\nDo step ${index + 1} now: check the WHOLE task against what ${name} asked for. This task runs until it is really finished, and you decide whether it is.`,
            'Do not trust the earlier reports. Look at the real thing with your tools: run the script and read its output, build the project, open the page with preview_html and read its errors, read the file that was written, try the edge cases the request names. Something you did not test does not count as working.',
            allowedLine(al),
            'Your reply is the report. Do not also write a report document about your own work (create_report, a summary page or PDF) unless the task itself asks for a document; hand over only the files the task is about.',
            'Then reply in exactly this form.',
            `When everything asked for exists and works: first line "COMPLETE", then the final report for ${name} in markdown — what was made, how to use or run it, and the /workspace path of every file (hand over the deliverables with make_downloadable).`,
            'When anything is missing, broken, untested or only partly done: first line "NOT COMPLETE", then a numbered list (at most 5) of exactly what is wrong — the file, the error text, what was expected. No praise, no summary of what works.',
        ].filter(Boolean).join('\n');
    }
    if (step.fix) {
        return [...head,
            `\nDo step ${index + 1} now: fix what the last check found.\n${step.detail || 'See the result of the check above.'}`,
            'Change the real files in /workspace (edit them in place; do not start over unless the check says the approach is wrong), then run or test what you changed and fix what that shows too.',
            allowedLine(al),
            designBlock(design),
            'Your reply is the report. Do not also write a report document about your own work (create_report, a summary page or PDF) unless the task itself asks for a document; hand over only the files the task is about.',
            'End with a short result: what you changed, in which files, and what the test showed. Another check follows.',
            'If it cannot be fixed at all, begin your reply with "BLOCKED:" and say why in one sentence.',
        ].filter(Boolean).join('\n');
    }
    const writes = step.k === 'draft' || step.k === 'code';
    return [...head,
        `\nDo step ${index + 1} now: "${step.t}". Do this step only${last ? '' : ' — the later steps are not yours yet'}.`,
        allowedLine(al),
        scheduled && step.k !== 'draft' ? 'This task runs on a schedule, and /workspace is the same folder on every run. When only what is NEW since the last run counts, call only_new right after reading the feeds or the data: it takes what those calls returned, gives back the items no earlier run has handled and keeps that list as a file (they count as handled when this run finishes). If then nothing is new and there is nothing to report, begin your reply with "NOTHING NEW:" and one sentence — the rest of the plan is skipped and the user is not disturbed.' : '',
        !last ? `The later steps get your result, not what your tools returned. What they need in full is kept for them without your doing: every page you read with the web tool becomes a file (its result says where)${scheduled ? ', and so does a list from only_new' : ''}. Never type what a tool returned into a file or into your result — name the file.` : '',
        writes ? designBlock(design) : (design && design.sample ? 'A later step builds the result into the user\'s design template; your step only has to deliver what this step is about.' : ''),
        al.kinds.size < KIND_KEYS.length ? 'If this task cannot be finished without something that is not allowed now, call add_step to put it into the plan as its own step and finish yours.' : '',
        canNotify ? `You may tell ${name} something right away with notify_user (their phone) — only when the task says to, or when it cannot wait.` : '',
        'Your reply is the report. Do not also write a report document about your own work (create_report, a summary page or PDF) unless the task itself asks for a document; hand over only the files the task is about.',
        persist ? 'This task runs until it is really finished: after the plan, the result is checked by running it, and whatever is broken comes back to be fixed. Build it to work, and test your own step before you report.' : '',
        last && job.asMessage
            ? `This is the last step: your reply is sent to ${name} as a message, exactly as you write it. Write only the message itself, in the form the details ask for — no introduction, no markdown they did not ask for, nothing about your steps.`
            : last
            ? `This is the last step: your reply is what ${name} reads as the result of the whole task. Write the finished answer in markdown — the findings themselves, with links and the /workspace path of every file you made — not a status note about your steps.`
            : 'End with a short result of this step: what you found or made, with the exact values, links and /workspace paths the next step needs.',
        'If the step cannot be done at all, begin your reply with "BLOCKED:" and say why in one sentence.',
    ].filter(Boolean).join('\n');
}

/** Extra system text for the chat with Argus. */
function chatBrief({ name = 'the user', jobs = [], rules, al, schedules = [], canNotify = false }) {
    const open = jobs.filter(j => !['done'].includes(j.status)).slice(0, 12)
        .map(j => `- ${j.short || j.title} [${j.id}]: ${STATUS_LABEL[j.status] || j.status}${j.status === 'you' ? ` — waiting for ${name} to approve "${(j.steps[j.at] || {}).t || ''}"` : j.status === 'stuck' ? ` — ${j.stuck || ''}` : ` — step ${Math.min(j.at + 1, j.steps.length)} of ${j.steps.length}`}`);
    const done = jobs.filter(j => j.status === 'done').slice(0, 6).map(j => `- ${j.short || j.title} [${j.id}]: done${j.resultNote ? ` — ${j.resultNote}` : ''}`);
    return [
        `You are talking with ${name} in the Argus tab.`,
        'A question, or something one or two lookups settle: do it and answer here.',
        'Real work — a report or any file, research across several sources, anything with stages, anything that takes minutes, anything that needs an approval, anything to repeat on a schedule — is a JOB, and you do NOT do it in this reply: your first and only action is plan_job, once, with the request in full (every detail from this conversation the task needs: names, links, amounts, where the result should go). The plan is shown to the user with Start and Discard buttons; you do not start it and you do not describe the steps yourself — add one sentence at most.',
        'To use what was said in the user\'s other chats call chats (list, search, read). To look into a task\'s outcome call job_result.',
        allowedLine(al),
        open.length ? `\nOpen tasks right now:\n${open.join('\n')}` : '\nNo task is open right now.',
        done.length ? `Recently finished:\n${done.join('\n')}` : '',
        schedules.length ? `\nAutomations (tasks that repeat on a schedule):\n${schedules.slice(0, 20).map(s => `- ${clip(s.text, 110)} [${s.id}]: ${scheduleWords(s)}, ${s.on ? 'on' : 'OFF'}${s.lastState ? ` — last run: ${s.lastState}` : ''}`).join('\n')}` : '',
        'To look at, fix, change, pause, test or re-run an automation or task that ALREADY EXISTS, use the tasks tool (read it first, then change / run / retry / reply). Never plan a new task for that: a new task starts in an empty folder and knows nothing of the existing one. Change ONLY what the user asked for, or what the cause of a blocked run requires: never take out or rewrite other parts of an automation (where its result is sent, its sources, its format) on your own judgment; if you think such a part is wrong, say so and ask. After a change, say exactly what you changed (the old wording and the new), run it once as the test, and say that the run has started and where to watch it.',
    ].filter(Boolean).join('\n');
}

module.exports = {
    KINDS, KIND_KEYS, KIND_LABEL, RULE_VALUES, DEFAULT_RULES, DEFAULT_ACCESS, STATUS_LABEL, MAX_STEPS, MAX_JOB_STEPS,
    cleanRules, kindOfTool, isWebTool, isFileTool, allowance, refusalFor, nameBanned,
    needsApproval, approvalFor,
    cap, clip, guessKind, noteOf, shortTitle,
    planPrompt, parsePlan, fallbackPlan, cleanSteps, cleanSchedule, jsonIn,
    scheduleFromText, scheduleDue, nextRun, scheduleWords, inQuietHours, minutesOf,
    repairPrompt, parseRepair,
    detectHandoff, jobShaped, refersToExisting, planWorthShowing, planSentence,
    wantsPersist, parseCheck, workKind, CHECK_STEP, FIX_STEP,
    persona, stepPrompt, chatBrief, allowedLine,
    cleanDetails, parseNothingNew, designBlock, MAX_DETAILS, withoutDelivery,
};
