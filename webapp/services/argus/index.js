/**
 * Argus — the engine.
 *
 * A job is a goal with a short plan. Every step is ONE full chat turn run
 * in-process through the same pipeline a chat message takes (router, tools,
 * guards), in the job's own sandbox folder. Between steps the user's rules
 * decide whether Argus goes on, tells, or stops and asks; inside a step the
 * same rules decide which tools exist at all (server.js reads `req.argus.al`).
 *
 * Also here: the chat with Argus, schedules, the hand-over from a normal chat
 * ("send this to Argus"), Argus's own tools, Telegram / Slack delivery, and the
 * routes. State lives in ./argusStore.js, every rule in ./argusCore.js.
 */
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const crypto = require('crypto');
const core = require('./argusCore');
const storeLib = require('./argusStore');
const automations = require('./automationImport');
const pageTemplate = require('../pageTemplate');

const num = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };
const MAX_PARALLEL = num(process.env.ARGUS_MAX_PARALLEL, 2);
const STEP_TIMEOUT_MS = num(process.env.ARGUS_STEP_TIMEOUT_MS, 25 * 60 * 1000);
const CHAT_TIMEOUT_MS = num(process.env.ARGUS_CHAT_TIMEOUT_MS, 15 * 60 * 1000);
const PLAN_TIMEOUT_MS = num(process.env.ARGUS_PLAN_TIMEOUT_MS, 45 * 1000);
const TICK_MS = num(process.env.ARGUS_TICK_MS, 20 * 1000);
const RESULT_CHARS = 60000;
// Persistent mode: how many check-and-fix rounds before Argus stops and asks.
const PERSIST_ROUNDS = num(process.env.ARGUS_PERSIST_ROUNDS, 8);
// Carried-over automations: 2 = their steps are read (sources, instructions,
// design template), not only their one-line description; 3 = details nobody
// has changed are written again when the way they are written got better
// (count it up whenever automationImport's wording changes).
const IMPORT_VERSION = 4;
const MAX_TEMPLATE_CHARS = 600 * 1024;
// Pages a step read are kept as files for the steps after it.
const KEEP_READS = process.env.ARGUS_KEEP_READS !== '0';
const SEEN_MAX = num(process.env.ARGUS_SEEN_MAX, 20000);
const TRANSIENT_RE = /no running models|not running|ECONNREFUSED|ECONNRESET|socket hang up|EAI_AGAIN|HTTP 50[234]|model .* is loading|no free model slot/i;

function create(deps) {
    const {
        dataDir, chatStreamHandler, requestModelCompletion, loadConversationsIndex, loadConversationMessages, saveConversationMessages,
        chatCapacity, sandbox, axios, encrypt, decrypt, accountActive, turnStreamingJobs, memAccountId, cleanAsk, repairJson, logActivity,
        playwright = null, runSkill = null,
    } = deps;
    const log = deps.log || console;
    const store = storeLib.create({ dataDir, encrypt, decrypt, log });

    // ── live events ───────────────────────────────────────────────────────
    const listeners = new Map();          // uid -> Set<res>
    function emit(uid, evt) {
        const set = listeners.get(String(uid));
        if (!set || !set.size) return;
        const line = `data: ${JSON.stringify(evt)}\n\n`;
        for (const res of set) { try { res.write(line); if (res.flush) res.flush(); } catch (_) { /* gone */ } }
    }
    const syncWait = new Map();
    function sync(uid, ...parts) {
        const key = String(uid);
        const cur = syncWait.get(key);
        if (cur) { parts.forEach(p => cur.parts.add(p)); return; }
        const entry = { parts: new Set(parts) };
        syncWait.set(key, entry);
        const t = setTimeout(() => { syncWait.delete(key); emit(key, { type: 'sync', parts: [...entry.parts] }); }, 80);
        if (t.unref) t.unref();
    }
    function notice(acct, kind, t, jobId = null) {
        emit(acct.uid, { type: 'notice', kind, t, ...(jobId ? { jobId } : {}) });
    }

    // ── views ─────────────────────────────────────────────────────────────
    const fileUrl = (key, name) => `/api/argus/files/${encodeURIComponent(key)}/${encodeURIComponent(name)}`;

    function stepLite(job, s, i, rules) {
        const waiting = job.status === 'you' && i === job.at;
        return {
            t: s.t, k: s.k, status: s.status || 'todo',
            q: waiting || (i >= job.at && (s.status || 'todo') === 'todo' && core.needsApproval(s, rules)),
            ...(s.hold != null ? { hold: !!s.hold } : {}), ...(s.ok ? { ok: true } : {}),
            ...(s.seconds != null ? { seconds: s.seconds } : {}), ...(s.calls != null ? { calls: s.calls } : {}),
            ...(s.error ? { error: s.error } : {}), ...(s.note ? { note: s.note } : {}),
            ...(s.check ? { check: true } : {}), ...(s.fix ? { fix: true, detail: core.clip(s.detail || '', 900) } : {}),
        };
    }
    function jobLite(acct, job, { live = false } = {}) {
        const rules = acct.state.rules;
        const out = {
            id: job.id, title: job.title, short: job.short, status: job.status, at: job.at,
            steps: job.steps.map((s, i) => stepLite(job, s, i, rules)),
            why: job.why || '', source: job.source || { type: 'argus' },
            ...(job.source && job.source.type === 'schedule' && acct.state.schedules.some(x => x.id === job.source.scheduleId) ? { scheduleOn: true } : {}),
            ...(job.wait ? { wait: job.wait } : {}), ...(job.stuck ? { stuck: job.stuck } : {}), ...(job.was ? { was: job.was } : {}),
            ...(job.status === 'you' ? { approval: core.approvalFor(job, rules) } : {}),
            ...(job.resultNote ? { resultPreview: core.clip(job.resultNote, 240) } : {}),
            ...(job.status === 'stuck' && job.suggest ? { suggest: { action: job.suggest.action, cause: job.suggest.cause, say: job.suggest.say, text: job.suggest.text, keep: !!job.suggest.keep } } : {}),
            ...(Array.isArray(job.fixes) && job.fixes.length ? { fixes: job.fixes.slice(-4) } : {}),
            ...(job.persist ? { persist: { on: !!job.persist.on, round: job.persist.round || 0, max: job.persist.max || PERSIST_ROUNDS, done: !!job.persist.done } } : {}),
            artifactCount: (job.artifacts || []).length,
            createdAt: job.createdAt, updatedAt: job.updatedAt, ...(job.startedAt ? { startedAt: job.startedAt } : {}), ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
            ...(job.model ? { model: job.model } : {}),
        };
        if (live && job.live) out.live = { text: job.live.text.slice(-6000), tools: job.live.tools.slice(-12) };
        return out;
    }
    function jobFull(acct, job) {
        const lite = jobLite(acct, job, { live: true });
        lite.steps = job.steps.map((s, i) => ({
            ...lite.steps[i],
            ...(s.result ? { result: s.result } : {}), ...(s.chips && s.chips.length ? { chips: s.chips } : {}),
            ...(s.artifacts && s.artifacts.length ? { artifacts: s.artifacts } : {}),
            ...(s.startedAt ? { startedAt: s.startedAt } : {}), ...(s.finishedAt ? { finishedAt: s.finishedAt } : {}),
        }));
        return {
            ...lite, goal: job.goal, ...(job.context ? { context: core.clip(job.context, 6000) } : {}),
            ...(job.brief ? { brief: job.brief } : {}), ...(Array.isArray(job.replies) && job.replies.length ? { replies: job.replies.slice(-6) } : {}),
            ...(job.result ? { result: job.result } : {}), artifacts: job.artifacts || [],
            log: acct.state.log.filter(l => l.j === job.id).slice(0, 40),
        };
    }
    function accessView(state) {
        const a = state.access;
        return [
            { id: 'chats', label: 'Your chats', desc: 'Reads your saved conversations when a task needs what was said there.', mode: a.chats === 'off' ? 'off' : 'read', modes: [['off', 'Off'], ['read', 'Read only']] },
            { id: 'web', label: 'The web', desc: 'Searches and reads pages. With "Read and act" it can also fill in forms and download through a browser.', mode: a.web, modes: [['off', 'Off'], ['read', 'Read only'], ['act', 'Read and act']] },
            { id: 'files', label: 'Files and code', desc: 'Its own sandbox on this server: writes files and reports, and runs scripts there.', mode: a.files, modes: [['off', 'Off'], ['read', 'Files only'], ['act', 'Files and code']] },
            {
                id: 'telegram', label: 'Telegram', desc: 'Sends you results and approval requests, with Approve and Decline buttons.', mode: a.telegram === 'off' ? 'off' : 'act', modes: [['off', 'Off'], ['act', 'On']],
                fields: [
                    { k: 'botToken', label: 'Bot token', type: 'password', value: '', set: !!state.telegram.botToken, placeholder: '123456:ABC…' },
                    { k: 'chatId', label: 'Chat ID', type: 'text', value: state.telegram.chatId || '', placeholder: 'Your chat or group ID' },
                ], canTest: true,
            },
            {
                id: 'slack', label: 'Slack', desc: 'Posts results to a channel through an incoming webhook.', mode: a.slack === 'off' ? 'off' : 'act', modes: [['off', 'Off'], ['act', 'On']],
                fields: [{ k: 'webhookUrl', label: 'Webhook address', type: 'password', value: '', set: !!state.slack.webhookUrl, placeholder: 'https://hooks.slack.com/services/…' }], canTest: true,
            },
        ];
    }
    const openJob = j => !['done', 'off', 'plan'].includes(j.status);
    function summaryOf(acct) {
        const s = { approvals: 0, running: 0, waiting: 0, stuck: 0 };
        for (const j of acct.jobs.values()) {
            if (j.status === 'you') s.approvals++; else if (j.status === 'work') s.running++; else if (j.status === 'wait') s.waiting++; else if (j.status === 'stuck') s.stuck++;
        }
        return s;
    }
    const willAsk = acct => [...acct.jobs.values()].filter(j => openJob(j) && j.steps.slice(j.at).some(s => (s.status || 'todo') === 'todo' && core.needsApproval(s, acct.state.rules))).length;
    function modelNames() {
        try {
            const names = (chatCapacity().models || []).map(m => m.name).filter(Boolean);
            const set = new Set(names);
            return names.filter(n => { const base = String(n).replace(/-\d+$/, ''); return base === n || !set.has(base); });
        } catch (_) { return []; }
    }
    /** The runs of one automation, newest first: what the list and Argus itself go by. */
    function runsOf(acct, s, max = 10) {
        if (!acct || !acct.jobs) return [];
        return [...acct.jobs.values()].filter(j => j.source && j.source.scheduleId === s.id)
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, max)
            .map(j => ({
                id: j.id, at: j.createdAt || j.updatedAt || 0, status: j.status,
                state: j.status === 'done' ? (j.nothingNew ? 'quiet' : 'done') : j.status === 'stuck' ? 'stuck' : j.status === 'you' ? 'you' : 'open',
                ...(j.status === 'done' && j.updatedAt && j.createdAt ? { seconds: Math.max(1, Math.round((j.updatedAt - j.createdAt) / 1000)) } : {}),
                ...(j.status === 'stuck' && j.stuck ? { note: core.clip(j.stuck, 220) } : j.resultNote ? { note: core.clip(j.resultNote, 220) } : {}),
            }));
    }
    const RUN_WORDS = { done: 'finished', quiet: 'nothing new', stuck: 'BLOCKED', you: 'waiting for approval', open: 'running' };
    const scheduleView = (s, acct = null) => ({
        ...(acct && acct.jobs ? { runs: runsOf(acct, s) } : {}),
        ...(s.plan && Array.isArray(s.plan.steps) && s.plan.steps.length ? { steps: s.plan.steps.map(x => ({ t: x.t, k: x.k })) } : {}),
        id: s.id, text: s.text, time: s.time, days: s.days, every: s.every || 0, on: !!s.on, auto: !!s.auto,
        ...(s.lastRunAt ? { lastRunAt: s.lastRunAt } : {}), ...(s.lastJobId ? { lastJobId: s.lastJobId } : {}), nextAt: core.nextRun(s) || undefined,
        ...(s.from ? { from: s.from } : {}),
        ...(s.details ? { details: s.details } : {}),
        ...(s.template && s.template.code ? { template: { name: s.template.name || 'template.html', chars: s.template.code.length } } : {}),
        ...(s.output && s.output.name ? { output: s.output } : {}),
    });
    function chatView(acct) {
        const run = chatRuns.get(acct.uid);
        return {
            messages: acct.state.chat.map(m => ({ ...m, ...(m.plan ? { plan: planView(acct, m.plan) } : {}) })),
            busy: !!run,
            ...(run ? { live: { text: run.text, tools: run.tools.slice(-12) } } : {}),
        };
    }
    const planView = (acct, p) => ({ ...p, steps: (p.steps || []).map(s => ({ t: s.t, k: s.k, q: core.needsApproval({ ...s, status: 'todo' }, acct.state.rules) })) });
    function snapshot(acct) {
        const st = acct.state;
        store.bumpUsage(acct, null);
        const jobs = [...acct.jobs.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 100).map(j => jobLite(acct, j, { live: true }));
        return {
            me: { name: st.name || st.username || 'there', username: st.username || '' },
            summary: summaryOf(acct), jobs, rules: st.rules, kinds: core.KINDS, willAsk: willAsk(acct),
            access: accessView(st), schedules: st.schedules.map(x => scheduleView(x, acct)), log: st.log.slice(0, 400),
            prefs: st.prefs, models: modelNames(), chat: chatView(acct),
            usage: { jobs: st.usage.jobs, steps: st.usage.steps, seconds: st.usage.seconds, approvals: st.usage.approvals, since: st.usage.since },
        };
    }

    // ── a turn through the chat pipeline ──────────────────────────────────
    function trimChip(chip) {
        const c = { ...chip };
        if (c.args && typeof c.args === 'object') {
            const a = {};
            for (const [k, v] of Object.entries(c.args)) a[k] = typeof v === 'string' && v.length > 3000 ? `${v.slice(0, 3000)}…` : v;
            c.args = a;
        }
        try { if (c.imageSpec && JSON.stringify(c.imageSpec).length > 400000) delete c.imageSpec; } catch (_) { delete c.imageSpec; }
        return c;
    }

    /**
     * One model turn with tools, in-process. Never throws.
     * @returns {{content, chips, error, aborted, seconds, calls, failedCalls}}
     */
    async function runTurn(acct, { messages, bucket, fileKey, argus, signal = null, model = '', effort = '', timeoutMs = STEP_TIMEOUT_MS, onText = null, onTool = null }) {
        const st = acct.state;
        const ctl = new AbortController();
        const stop = () => ctl.abort();
        if (signal) { if (signal.aborted) ctl.abort(); else signal.addEventListener('abort', stop, { once: true }); }
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
        const startedAt = Date.now();
        const body = {
            messages,
            ...(model ? { model } : {}),
            ...(effort ? { reasoningEffort: effort } : {}),
            modelRoles: { mode: 'off' },
            recordMemory: false,
        };
        const req = {
            body,
            user: { id: acct.uid, username: st.username || 'user' },
            userId: acct.uid,
            apiKeyData: null,
            headers: {}, socket: null, setTimeout() {}, on() {}, once() {},
            sidecar: { workspaceBucket: bucket, signal: ctl.signal },
            argus,
        };
        let content = '', error = null, finished = false, buffer = '';
        // Where the text after the latest tool call starts: what comes before is
        // the agent talking to itself ("let me search…"), not the result.
        let answerFrom = 0;
        const chips = [];
        const running = new Map();
        let resolveDone;
        const done = new Promise((r) => { resolveDone = r; });
        const finish = () => { if (!finished) { finished = true; resolveDone(); } };
        const handle = (ev) => {
            if (!ev || typeof ev !== 'object') return;
            if (ev.type === 'content_rewind' && typeof ev.content === 'string') {
                content = ev.content;
                answerFrom = typeof ev.answerStart === 'number' ? Math.min(ev.answerStart, content.length) : Math.min(answerFrom, content.length);
                if (onText) onText(content, true);
                return;
            }
            if (ev.type === 'tool_executing') {
                answerFrom = content.length;
                let args = null;
                try { args = typeof ev.arguments === 'string' ? JSON.parse(ev.arguments) : (ev.arguments || null); } catch (_) { args = null; }
                running.set(ev.tool_call_id, { name: ev.name, purpose: ev.purpose || '', startedAt: Date.now(), args, contentOffset: ev.contentOffset });
                if (onTool) onTool({ id: ev.tool_call_id, name: ev.name, purpose: ev.purpose || '', status: 'running' });
                return;
            }
            if (ev.type === 'tool_result') {
                const r = running.get(ev.tool_call_id);
                running.delete(ev.tool_call_id);
                const result = ev.result;
                const failed = !!(result && typeof result === 'object' && (result.error || result.success === false));
                const args = (r && r.args) || null;
                const preview = args && typeof args === 'object'
                    ? Object.entries(args).filter(([k]) => k !== 'purpose').map(([k, v]) => `${k}: ${typeof v === 'string' ? v.slice(0, 120) : JSON.stringify(v).slice(0, 120)}`).join(', ').slice(0, 240) : '';
                const arts = (result && Array.isArray(result._artifacts) ? result._artifacts : [])
                    .filter(a => a && typeof a.name === 'string').map(a => ({ name: a.name, size: a.size, url: fileKey ? fileUrl(fileKey, a.name) : a.url }));
                chips.push(trimChip({
                    type: 'native_tool_call', label: ev.name || 'tool', purpose: (r && r.purpose) || undefined, query: preview, args: args || undefined,
                    status: failed ? 'failed' : 'success',
                    error: failed ? String((result && (result.error || result.stderr)) || 'failed').slice(0, 300) : undefined,
                    preview: String(ev.preview || '').slice(0, 240),
                    chartSpec: (result && result.chartSpec) || undefined,
                    chartSummary: (result && typeof result.summary === 'string') ? result.summary : undefined,
                    imageSpec: (result && result.imageSpec) || undefined, videoSpec: (result && result.videoSpec) || undefined,
                    artifacts: arts.length ? arts : undefined,
                    sources: (!failed && ev.sources) || undefined, webRoute: ev.webRoute || undefined,
                    contentOffset: r && typeof r.contentOffset === 'number' ? r.contentOffset : undefined,
                    startedAt: r ? r.startedAt : undefined, durationMs: r ? Date.now() - r.startedAt : undefined,
                }));
                if (onTool) onTool({ id: ev.tool_call_id, name: ev.name, purpose: (r && r.purpose) || '', status: failed ? 'failed' : 'ok' });
                return;
            }
            if (ev.error && ev.done) { error = String(ev.error.message || ev.error); finish(); return; }
            const delta = ev.choices && ev.choices[0] && ev.choices[0].delta;
            if (delta && typeof delta.content === 'string' && delta.content) { content += delta.content; if (onText) onText(delta.content, false); }
            if (ev.done) finish();
        };
        const consume = (chunk) => {
            buffer += typeof chunk === 'string' ? chunk : String(chunk || '');
            let idx;
            while ((idx = buffer.indexOf('\n\n')) >= 0) {
                const frame = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
                for (const line of frame.split('\n')) {
                    if (!line.startsWith('data: ')) continue;
                    try { handle(JSON.parse(line.slice(6))); } catch (_) { /* heartbeat or the closing marker */ }
                }
            }
        };
        const res = {
            writableEnded: false, headersSent: false, statusCode: 200,
            setHeader() {}, flushHeaders() { this.headersSent = true; }, setTimeout() {}, on() {}, once() {},
            status(code) { this.statusCode = code; return this; },
            json(obj) { error = (obj && (obj.error || obj.message)) || `HTTP ${this.statusCode}`; if (typeof error !== 'string') error = JSON.stringify(error); this.writableEnded = true; finish(); return this; },
            send(obj) { return this.json(typeof obj === 'string' ? { error: obj } : obj); },
            write(chunk) { this.headersSent = true; consume(chunk); return true; },
            end() { this.writableEnded = true; finish(); },
        };
        try { await chatStreamHandler(req, res); } catch (e) { error = error || `the turn crashed: ${e && e.message ? e.message : String(e)}`; finish(); }
        await done;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', stop);
        const aborted = ctl.signal.aborted;
        if (timedOut) error = `It ran past the time limit of ${Math.round(timeoutMs / 60000)} minutes.`;
        const whole = String(content || '').trim();
        const tail = String(content || '').slice(answerFrom).trim();
        return {
            content: whole, answer: tail.length >= 30 || !whole ? tail : whole, chips, error, aborted: aborted && !timedOut, timedOut,
            seconds: Math.round((Date.now() - startedAt) / 100) / 10,
            calls: chips.length, failedCalls: chips.filter(c => c.status === 'failed').length,
        };
    }

    // ── planning ──────────────────────────────────────────────────────────
    function connectionsLine(st) {
        const on = [];
        if (st.access.telegram !== 'off' && st.telegram.botToken && st.telegram.chatId) on.push('Telegram');
        if (st.access.slack !== 'off' && st.slack.webhookUrl) on.push('Slack');
        return on.length ? `Connected for telling the user: ${on.join(' and ')}.` : 'No phone notification is connected; results are shown in the Argus tab.';
    }
    async function makePlan(acct, request, context = '', { details = '', design = false, scheduled = false } = {}) {
        const st = acct.state;
        const text = String(request || '').trim();
        const prompt = core.planPrompt({
            request: core.clip(text, 4000), context: core.clip(context, 5000), details: core.clip(details, 7000), design, scheduled,
            name: st.name || st.username || 'the user', notes: st.notes, connections: connectionsLine(st),
        });
        let plan = null;
        for (let i = 0; i < 2 && !plan; i++) {
            try {
                const r = await Promise.race([
                    requestModelCompletion({ messages: [{ role: 'user', content: prompt }], model: st.prefs.model || undefined, temperature: i ? 0.5 : 0.2, maxTokens: 900, disableThinking: true, preferFree: true, waitMs: 20000 }),
                    new Promise((_, rej) => { const t = setTimeout(() => rej(new Error('planning took too long')), PLAN_TIMEOUT_MS); if (t.unref) t.unref(); }),
                ]);
                plan = core.parsePlan(r && r.content, { request: text, repair: repairJson });
            } catch (e) { log.warn(`[Argus] plan attempt ${i + 1} failed: ${e.message}`); if (/no running models/i.test(e.message)) break; }
        }
        if (!plan) plan = core.fallbackPlan(text);
        // A schedule's result reaches the user by itself: no step for it.
        if (scheduled) { plan.schedule = null; plan.steps = core.withoutDelivery(plan.steps); }
        else if (!plan.schedule && /\b(every|each|daily|hourly|weekly|nightly)\b/i.test(text)) plan.schedule = core.scheduleFromText(text);
        return plan;
    }

    // ── jobs ──────────────────────────────────────────────────────────────
    const active = new Map();             // jobId -> { uid, ctl, cancelled }
    const waiting = [];                   // jobIds waiting for a free model, oldest first
    const jobEmitAt = new Map();

    function emitJob(acct, job, { force = true } = {}) {
        if (!force) {
            const last = jobEmitAt.get(job.id) || 0;
            if (Date.now() - last < 450) return;
        }
        jobEmitAt.set(job.id, Date.now());
        emit(acct.uid, { type: 'job', job: jobLite(acct, job, { live: true }) });
    }
    function addLog(acct, t, w, job = null) {
        const e = store.addLog(acct, { t: core.clip(t, 220), w, ...(job ? { j: job.id, jt: job.short || job.title } : {}) });
        sync(acct.uid, 'log');
        return e;
    }

    function newJob(acct, { goal, plan, context = '', source = { type: 'argus' }, why = '', bucket = null, auto = false, persist = false, brief = '', asMessage = false, tools = null }) {
        const id = store.newId(6);
        const job = {
            id, title: plan.title, short: plan.short || core.shortTitle(plan.title), goal: String(goal || plan.title),
            context: context ? core.clip(context, 9000) : '',
            ...(brief ? { brief: core.cleanDetails(brief) } : {}),
            ...(asMessage ? { asMessage: true } : {}),
            ...(Array.isArray(tools) && tools.length ? { tools: tools.slice(0, 12) } : {}),
            status: 'plan', at: 0,
            steps: plan.steps.slice(0, core.MAX_JOB_STEPS).map(s => ({ t: s.t, k: s.k, ...(s.ask ? { ask: s.ask } : {}), status: 'todo', ...(auto ? { hold: false } : {}) })),
            source, why, bucket: bucket || `argus-${id}`, ownBucket: !bucket,
            createdAt: Date.now(), updatedAt: Date.now(), artifacts: [],
            ...(persist ? { persist: { on: true, round: 0, max: PERSIST_ROUNDS } } : {}),
        };
        acct.jobs.set(id, job);
        store.saveJob(acct, job, { now: true });
        return job;
    }

    function capacity(acct) {
        let models = [];
        try { models = chatCapacity().models || []; } catch (_) { models = []; }
        if (!models.length) return { ok: false, why: 'No model is loaded. The task starts when one is.' };
        const want = acct.state.prefs.model;
        const pool = want ? models.filter(m => m.name === want || String(m.name).replace(/-\d+$/, '') === want) : models;
        const use = pool.length ? pool : models;
        if (active.size >= MAX_PARALLEL) return { ok: false, why: 'Waiting for another Argus task to finish its step.' };
        if (!use.some(m => (Number(m.free) || 0) > 0)) return { ok: false, why: 'Waiting for a free model. It starts when the model is no longer busy.' };
        return { ok: true };
    }

    function kick(acct, job) {
        setImmediate(() => advance(acct, job).catch(e => {
            log.error(`[Argus] task ${job.id} stopped on an internal error: ${e.stack || e.message}`);
            active.delete(job.id);
            if (acct.jobs.has(job.id) && job.status !== 'done') { job.status = 'stuck'; job.stuck = `Something went wrong inside Argus: ${e.message}`; job.live = null; store.saveJob(acct, job); emitJob(acct, job); }
        }));
    }
    function pump() {
        for (let i = 0; i < waiting.length;) {
            const id = waiting[i];
            let found = null;
            for (const acct of store.accounts.values()) { const j = acct.jobs.get(id); if (j) { found = [acct, j]; break; } }
            if (!found || found[1].status !== 'wait') { waiting.splice(i, 1); continue; }
            if (!capacity(found[0]).ok) { i++; continue; }
            waiting.splice(i, 1);
            found[1].status = 'work';
            kick(found[0], found[1]);
            return;        // one at a time: the next pump sees the new load
        }
    }

    async function advance(acct, job) {
        if (active.has(job.id)) return;
        for (;;) {
            if (!acct.jobs.has(job.id) || job.status !== 'work') return;
            if (job.at >= job.steps.length) {
                // Persistent: the plan running out is not the end. The work is
                // checked for real, and what the check finds comes back as a step.
                if (job.persist && job.persist.on && !job.persist.done && job.steps.some(s => s.status === 'done')) {
                    job.steps.push({ t: core.CHECK_STEP, k: 'look', status: 'todo', hold: false, check: true });
                    store.saveJob(acct, job); emitJob(acct, job);
                    continue;
                }
                finishJob(acct, job); return;
            }
            const step = job.steps[job.at];
            if (step.status === 'done' || step.status === 'skipped') { job.at++; continue; }
            if (core.needsApproval(step, acct.state.rules)) { askApproval(acct, job, step); return; }
            const cap = capacity(acct);
            if (!cap.ok) {
                job.status = 'wait'; job.wait = cap.why;
                if (!waiting.includes(job.id)) waiting.push(job.id);
                store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs');
                return;
            }
            const went = await runStep(acct, job, step);
            if (!went) return;
        }
    }

    // ── what a schedule gives its runs ────────────────────────────────────
    const scheduleOf = (acct, job) => (job && job.source && job.source.type === 'schedule'
        ? acct.state.schedules.find(x => x.id === job.source.scheduleId) || null : null);
    const designCache = new Map();        // hash of a template -> what it is made of
    /** A schedule's design template, read once; null when it has none (or it is not a page). */
    function designOf(s) {
        const code = s && s.template && typeof s.template.code === 'string' ? s.template.code : '';
        if (!code) return null;
        const key = crypto.createHash('sha1').update(code).digest('hex');
        let hit = designCache.get(key);
        if (hit === undefined) {
            let info = null;
            try { info = pageTemplate.inspect(code); } catch (e) { log.warn(`[Argus] design template unreadable: ${e.message}`); }
            hit = info ? { info, sample: pageTemplate.sample(info), roots: info.roots.map(r => r.open), title: info.title } : null;
            if (designCache.size > 40) designCache.clear();
            designCache.set(key, hit);
        }
        if (!hit) return null;
        const formats = ((s.output && s.output.formats) || []).filter(f => /^(pdf|html)$/.test(f));
        return { ...hit, out: { name: (s.output && s.output.name) || hit.title || core.shortTitle(s.text || 'Report'), formats: formats.length ? formats : ['pdf'] } };
    }

    // ── "only what is new": what earlier runs of a schedule already handled ─
    const seenFile = (acct, sid) => path.join(acct.dir, 'seen', `${String(sid).replace(/[^A-Za-z0-9_-]/g, '')}.json`);
    async function readSeen(acct, sid) {
        try { const v = JSON.parse(await fsp.readFile(seenFile(acct, sid), 'utf8')); return v && typeof v === 'object' && v.lists && typeof v.lists === 'object' ? v : { lists: {} }; }
        catch (_) { return { lists: {} }; }
    }
    const listKey = n => String(n || 'items').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'items';
    /** What makes an item the same item next time: its link without the tracking tail, or its id as given. */
    function itemId(it) {
        let v = it;
        if (it && typeof it === 'object') v = [it.link, it.url, it.html_url, it.href, it.id, it.guid, it.sha, it.key, it.title, it.name].find(x => x != null && x !== '');
        if (v == null || typeof v === 'object') return '';
        let t = String(v).trim();
        if (/^https?:\/\//i.test(t)) {
            try {
                const u = new URL(t);
                u.hash = '';
                for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_[ce]id$|ref$|ref_src$|source$|cmpid$|ocid$)/i.test(k)) u.searchParams.delete(k);
                t = `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}${u.search}`;
            } catch (_) { /* as written */ }
        }
        return t.length > 300 ? crypto.createHash('sha1').update(t).digest('hex') : t;
    }
    // What the feeds and data requests of a run returned, as plain items. A
    // model asked to pass 75 links on (or to "save them for the next step")
    // types every one of them out again; this way it never has to.
    const foundByJob = new Map();          // jobId -> items (memory only)
    const hostOfUrl = u => { const m = /^[a-z]+:\/\/([^/?#\s]+)/i.exec(String(u || '')); return m ? m[1].replace(/^www\./, '') : ''; };
    const pickStr = (o, keys) => {
        for (const k of keys) {
            const v = k.split('.').reduce((x, part) => (x && typeof x === 'object' ? x[part] : undefined), o);
            if (typeof v === 'string' && v.trim()) return v.trim();
            if (typeof v === 'number') return String(v);
        }
        return '';
    };
    function slimItem(x, source) {
        return {
            title: core.clip(pickStr(x, ['title', 'name', 'commit.message', 'subject', 'headline', 'summary']).split('\n')[0].replace(/\s+/g, ' '), 200),
            link: pickStr(x, ['link', 'html_url', 'url', 'href', 'permalink']),
            id: pickStr(x, ['sha', 'guid', 'id', 'key']),
            date: pickStr(x, ['published', 'pubDate', 'date', 'updated', 'created_at', 'published_at', 'commit.author.date', 'commit.committer.date']),
            by: pickStr(x, ['author', 'creator', 'commit.author.name', 'author.login', 'user.login']),
            summary: core.clip(pickStr(x, ['summary', 'description', 'content', 'commit.message', 'body']).replace(/\s+/g, ' '), 500),
            source,
        };
    }
    function itemsOf(tool, argsRaw, raw) {
        if (!/^(parse_rss|http_request)$/.test(String(tool)) || typeof raw !== 'string' || raw.length > 3000000) return [];
        let r;
        try { r = JSON.parse(raw); } catch (_) { return []; }
        if (!r || typeof r !== 'object' || r.success === false || r.error) return [];
        let args = {};
        try { args = typeof argsRaw === 'string' ? JSON.parse(argsRaw) : (argsRaw || {}); } catch (_) { args = {}; }
        let list = null;
        if (tool === 'parse_rss') list = r.items;
        else {
            const d = r.data;
            list = Array.isArray(d) ? d : (d && typeof d === 'object' ? ['items', 'results', 'entries', 'data', 'commits', 'releases', 'posts', 'articles'].map(k => d[k]).find(Array.isArray) : null);
        }
        if (!Array.isArray(list)) return [];
        const source = String(r.feedTitle || '').replace(/\s+/g, ' ').trim() || hostOfUrl((args && args.url) || r.url || '');
        return list.filter(x => x && typeof x === 'object' && !Array.isArray(x)).slice(0, 400).map(x => slimItem(x, source)).filter(x => x.link || x.id || x.title);
    }
    function noteFound(job, tool, argsRaw, raw) {
        const got = itemsOf(tool, argsRaw, raw);
        if (!got.length) return;
        const all = foundByJob.get(job.id) || [];
        const have = new Set(all.map(itemId));
        for (const it of got) { const id = itemId(it); if (id && !have.has(id)) { have.add(id); all.push(it); } }
        foundByJob.set(job.id, all.slice(-2000));
    }

    /**
     * The items no earlier run has handled. `items` = links or ids the step
     * passes; left out, everything its feeds and data requests returned.
     * What comes back as new waits on the job until the run finishes, and is
     * kept as a file for the steps after this one.
     */
    async function onlyNew(acct, job, listName, items) {
        const list = listKey(listName);
        const given = Array.isArray(items) && items.length ? items : null;
        const pool = given || foundByJob.get(job.id) || [];
        if (!pool.length) return { empty: true, fresh: [], known: 0, first: false };
        const have = ((await readSeen(acct, job.source.scheduleId)).lists[list]) || {};
        if (!job.seen) job.seen = {};
        const mine = new Set(job.seen[list] || []);
        const fresh = [], dup = new Set();
        let known = 0;
        for (const it of pool) {
            const id = itemId(it);
            if (!id || dup.has(id)) continue;
            dup.add(id);
            if (have[id]) known++; else { fresh.push(it); mine.add(id); }
        }
        job.seen[list] = [...mine].slice(-5000);
        store.saveJob(acct, job);
        // The whole list, with what each item is about, for whoever works on it next.
        let savedTo = '';
        if (fresh.length && fresh.some(x => x && typeof x === 'object')) {
            try {
                const ws = await sandbox.ensureWorkspace(acct.uid, null, job.bucket);
                const dir = path.join(ws.localInContainer, 'new');
                await fsp.mkdir(dir, { recursive: true });
                const lines = [`# New since the last run: ${list} (${fresh.length})`, ''];
                fresh.forEach((x, i) => {
                    if (!x || typeof x !== 'object') { lines.push(`${i + 1}. ${String(x)}`, ''); return; }
                    lines.push(`${i + 1}. ${x.title || x.link || x.id}`, `   ${[x.source, x.date, x.by].filter(Boolean).join(' · ')}`, ...(x.link ? [`   ${x.link}`] : []), ...(x.id && x.id !== x.link ? [`   id: ${x.id}`] : []), ...(x.summary ? [`   ${x.summary}`] : []), '');
                });
                await fsp.writeFile(path.join(dir, `${list}.md`), lines.join('\n'));
                savedTo = `/workspace/new/${list}.md`;
            } catch (e) { log.warn(`[Argus] ${job.short}: the list of new items could not be kept as a file: ${e.message}`); }
        }
        return { fresh, known, first: !Object.keys(have).length, savedTo, fromCalls: !given };
    }
    /** A finished run's items count as handled for every run after it. */
    async function commitSeen(acct, job) {
        if (!job.seen || !job.source || !job.source.scheduleId) return;
        const lists = Object.entries(job.seen).filter(([, ids]) => Array.isArray(ids) && ids.length);
        delete job.seen;
        if (!lists.length) return;
        const file = seenFile(acct, job.source.scheduleId);
        const data = await readSeen(acct, job.source.scheduleId);
        const now = Date.now();
        for (const [list, ids] of lists) {
            const have = data.lists[list] || (data.lists[list] = {});
            for (const id of ids) if (!have[id]) have[id] = now;
            const all = Object.entries(have);
            if (all.length > SEEN_MAX) data.lists[list] = Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX));
        }
        await fsp.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(data));
        await fsp.rename(tmp, file);
    }

    // ── pages a step read stay as files for the steps after it ────────────
    // Every step is its own turn and hands on only a short result: the pages
    // it read would otherwise have to be read again, or be written from memory.
    const slugOf = t => String(t || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';
    async function keepReads(acct, job, stepNo, name, raw) {
        if (!KEEP_READS || !/^(web|fetch_url|scrapling_fetch|playwright_fetch)$/.test(String(name))) return null;
        if (typeof raw !== 'string' || raw.length < 600 || raw.length > 2000000) return null;
        let r;
        try { r = JSON.parse(raw); } catch (_) { return null; }
        if (!r || typeof r !== 'object') return null;
        const pages = [];
        const take = (x) => { if (x && typeof x === 'object' && typeof x.content === 'string' && x.content.length >= 500 && /^https?:/i.test(String(x.url || ''))) pages.push(x); };
        take(r);
        for (const k of ['results', 'pages']) for (const x of Array.isArray(r[k]) ? r[k] : []) take(x);
        if (!pages.length) return null;
        const ws = await sandbox.ensureWorkspace(acct.uid, null, job.bucket);
        const dir = path.join(ws.localInContainer, 'read');
        await fsp.mkdir(dir, { recursive: true });
        if (!Array.isArray(job.reads)) job.reads = [];
        const out = [];
        for (const pg of pages.slice(0, 6)) {
            const title = String(pg.title || '').replace(/\s+/g, ' ').trim();
            let rec = job.reads.find(k => k.url === pg.url);
            if (!rec) { rec = { url: pg.url, file: `${String(stepNo).padStart(2, '0')}-${String(job.reads.length + 1).padStart(2, '0')}-${slugOf(title || pg.url)}.md`, title: core.clip(title, 120), step: stepNo }; job.reads.push(rec); }
            if (rec.chars && rec.chars >= pg.content.length) { out.push(`/workspace/read/${rec.file}`); continue; }      // the fuller copy stays
            rec.chars = pg.content.length;
            await fsp.writeFile(path.join(dir, rec.file), `# ${title || pg.url}\nSource: ${pg.url}${pg.published ? `\nPublished: ${pg.published}` : ''}\n\n${pg.content}\n`);
            out.push(`/workspace/read/${rec.file}`);
        }
        if (job.reads.length > 80) job.reads = job.reads.slice(-80);
        return out.length ? { keptAs: out.length === 1 ? out[0] : out } : null;
    }

    // ── the user's design template, filled ────────────────────────────────
    const fileBase = name => String(name || 'Report').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Report';
    const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    async function buildPage(acct, job, design, args, state) {
        const ws = await sandbox.ensureWorkspace(acct.uid, null, job.bucket);
        const root = ws.localInContainer;
        const a = args && typeof args === 'object' ? args : {};
        let body = typeof a.body === 'string' ? a.body : (typeof a.html === 'string' ? a.html : (typeof a.content === 'string' ? a.content : ''));
        const from = String(a.bodyFile || a.file || a.path || '').trim();
        if (!body.trim() && from) {
            const rel = from.replace(/^\/?workspace\//, '').replace(/^\/+/, '');
            const file = path.resolve(root, rel);
            if (!file.startsWith(root + path.sep)) return { success: false, error: 'bodyFile has to be a file under /workspace.' };
            try { body = await fsp.readFile(file, 'utf8'); }
            catch (_) { return { success: false, error: `There is no file at /workspace/${rel}. Send the body itself ("body"), or write that file first.` }; }
        }
        if (!body.trim()) return { success: false, error: 'Nothing to build: send the page body as "body" (the HTML that goes between <body> and </body>), or "bodyFile" (a /workspace file that holds it).' };
        const chk = pageTemplate.check(design.info, body);
        const hard = chk.problems.some(x => x.code === 'empty');
        if (chk.problems.length && (hard || state.rejects < 2)) {
            state.rejects++;
            log.log(`[Argus] ${job.short}: the page body was sent back (${state.rejects}): ${chk.problems.map(x => `${x.code}: ${x.msg}`).join(' | ').slice(0, 600)}`);
            // The body is kept where the step can correct the one place that is
            // wrong: typing ten thousand characters again takes a minute and a half.
            let draft = '';
            if (chk.body && chk.body.length > 1500) {
                try {
                    const dir = path.join(root, 'drafts');
                    await fsp.mkdir(dir, { recursive: true });
                    const file = path.join(dir, 'page-body.html');
                    await fsp.writeFile(file, `${chk.body}\n`);
                    const owner = parseInt(process.env.SANDBOX_UID || '1000', 10), group = parseInt(process.env.SANDBOX_GID || '1000', 10);
                    await fsp.chown(dir, owner, group).catch(() => {});
                    await fsp.chown(file, owner, group).catch(() => {});
                    draft = '/workspace/drafts/page-body.html';
                } catch (_) { draft = ''; }
            }
            return {
                success: false, error: 'the_page_needs_fixing',
                problems: chk.problems.map(x => x.msg),
                ...(chk.warnings.length ? { warnings: chk.warnings } : {}),
                ...(draft ? { draft } : {}),
                note: draft
                    ? `Nothing was built. Your body is kept at ${draft}: correct the places named above in that file (search_replace_file or replace_lines) and call page_from_template with bodyFile "${draft}" — or send the whole corrected body again.`
                    : 'Nothing was built. Put these right and call page_from_template again with the whole corrected body.',
            };
        }
        const want = (Array.isArray(a.formats) ? a.formats : String(a.formats || a.format || '').split(/[\s,]+/)).map(f => String(f).toLowerCase()).filter(f => /^(pdf|html)$/.test(f));
        const formats = want.length ? [...new Set(want)] : design.out.formats;
        let base = fileBase(a.name || a.filename || design.out.name);
        const art = n => path.join(root, 'artifacts', n);
        await fsp.mkdir(path.join(root, 'artifacts'), { recursive: true });
        // A schedule's runs share one folder: each run's file keeps its own
        // name — the day, and a number when another run already made one today.
        if (job.source && job.source.type === 'schedule') {
            if (!/\d{4}-\d{2}-\d{2}/.test(base)) base = `${base} ${localDay()}`;
            if (!Array.isArray(job.built)) job.built = [];
            if (!job.built.includes(base)) {
                const taken = async (b) => !job.built.includes(b) && !!(await fsp.stat(art(`${b}.pdf`)).catch(() => null) || await fsp.stat(art(`${b}.html`)).catch(() => null));
                const first = base;
                for (let n = 2; n < 50 && await taken(base); n++) base = `${first} (${n})`;
                job.built.push(base);
            }
        }
        const htmlFile = art(`${base}.html`);
        await fsp.writeFile(htmlFile, pageTemplate.assemble(design.info, chk.body, { title: core.clip(String(a.title || '').replace(/\s+/g, ' ').trim(), 160) }));
        const made = [], failed = [], warnings = [...chk.warnings];
        if (chk.problems.length) warnings.push(`built although this was not put right: ${chk.problems.map(x => x.msg).join(' | ')}`);
        let shown = '';
        if (formats.includes('pdf')) {
            let done = false;
            if (playwright && typeof playwright.renderDocument === 'function') {
                try {
                    const d = await playwright.renderDocument({ filePath: htmlFile, pdf: true, waitMs: 400 });
                    if (d && d.pdf) { await fsp.writeFile(art(`${base}.pdf`), d.pdf); done = true; shown = d.text || ''; }
                } catch (e) { failed.push(`browser: ${e.message}`); }
            }
            if (!done && typeof runSkill === 'function') {
                try {
                    const r = await runSkill('html_to_pdf', { htmlPath: `/workspace/artifacts/${base}.html`, outputName: `${base}.pdf` }, { userId: acct.uid, workspaceBucket: job.bucket });
                    const res = (r && r.result) || r || {};
                    if (res.success !== false && (await fsp.stat(art(`${base}.pdf`)).catch(() => null))) done = true; else failed.push(`html_to_pdf: ${res.error || 'no file'}`);
                } catch (e) { failed.push(`html_to_pdf: ${e.message}`); }
            }
            if (done) made.push(`${base}.pdf`);
            else if (!failed.length) failed.push('no PDF renderer is available');
        }
        // The page is what the PDF was made from: handed over when asked for, or when there is nothing else.
        if (formats.includes('html') || !made.length) made.unshift(`${base}.html`);
        const artifacts = [];
        for (const n of made) { const st = await fsp.stat(art(n)).catch(() => null); if (st) artifacts.push({ name: n, size: st.size, url: fileUrl(job.id, n) }); }
        log.log(`[Argus] ${job.short}: page built from the design template → ${artifacts.map(x => x.name).join(', ')} (${chk.textChars} chars of text${warnings.length ? `, ${warnings.length} warning(s)` : ''}${failed.length ? `; ${failed.join('; ')}` : ''})`);
        const pdfMissing = formats.includes('pdf') && !made.some(n => n.endsWith('.pdf'));
        return {
            success: true,
            files: made.map(n => `/workspace/artifacts/${n}`),
            design: 'the template\'s head, fonts and CSS are in the page unchanged',
            ...(warnings.length ? { warnings } : {}),
            ...(shown ? { pageShows: shown.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').slice(0, 1500) } : {}),
            note: `${pdfMissing ? `The PDF could not be made (${failed.join('; ')}); the HTML page is handed over instead. ` : ''}Built and handed over: the user has the file. Do not build it again, preview it, or publish it with make_downloadable. To change something, call page_from_template again with the whole corrected body.`,
            _artifacts: artifacts,
        };
    }

    // What a running step wants to know about each tool result, by the folder
    // it works in: the step's own turn and any turn started for it share it.
    const resultHooks = new Map();         // `${uid}|${bucket}` -> fn(tool, args, raw)
    function resultHookFor(req) {
        if (!req) return null;
        const bucket = (req.sidecar && req.sidecar.workspaceBucket) || (req.delegate && req.delegate.workspaceBucket) || '';
        if (!bucket || !/^argus-/.test(String(bucket))) return null;
        return resultHooks.get(`${req.userId != null ? req.userId : ''}|${bucket}`) || null;
    }

    async function runStep(acct, job, step) {
        const st = acct.state;
        const entry = { uid: acct.uid, ctl: new AbortController(), cancelled: false };
        active.set(job.id, entry);
        const index = job.at;
        job.status = 'work'; delete job.wait; delete job.stuck;
        step.status = 'run'; step.startedAt = Date.now(); delete step.error;
        job.startedAt = job.startedAt || Date.now();
        job.live = { text: '', tools: [] };
        store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs');

        const al = core.allowance({ rules: st.rules, access: st.access, stepKind: step.k });
        const name = st.name || st.username || 'the user';
        const canNotify = !!pushChannels(st).length;
        const added = { n: 0 };
        const sched = scheduleOf(acct, job);
        const scheduled = !!(job.source && job.source.type === 'schedule');
        const design = sched ? designOf(sched) : null;
        const canBuild = !!design && al.kinds.has('draft') && al.files !== 'off';
        const pageState = { rejects: 0 };
        // A schedule's runs share one folder: the pages of the run before are not this run's.
        if (scheduled && index === 0 && !Array.isArray(job.reads)) {
            job.reads = [];
            try { const ws = await sandbox.ensureWorkspace(acct.uid, null, job.bucket); await fsp.rm(path.join(ws.localInContainer, 'read'), { recursive: true, force: true }); } catch (_) { /* nothing kept yet */ }
        }
        const argus = {
            mode: 'job', al, label: `Argus · ${job.short}`,
            force: ['add_step', 'job_result', ...(al.chats !== 'off' ? ['chats'] : []), ...(canNotify ? ['notify_user'] : []),
                ...(scheduled ? ['only_new'] : []), ...(canBuild ? ['page_from_template'] : []),
                // What the automation used is at hand — but not its own way to a PDF when the design template makes it.
                ...(Array.isArray(job.tools) ? job.tools.filter(t => !(canBuild && /^(html_to_pdf|create_pdf|create_report|render_html|export_file)$/.test(t))) : [])],
            uid: acct.uid, jobId: job.id,
            onlyNew: scheduled ? (list, items) => onlyNew(acct, job, list, items) : null,
            page: canBuild ? (args) => buildPage(acct, job, design, args, pageState) : null,

            addStep: (s) => {
                if (job.steps.length >= core.MAX_JOB_STEPS || added.n >= 3) return { ok: false, why: 'The plan is already as long as it may get. Say what is still needed in your result instead.' };
                const [clean] = core.cleanSteps([s], 1);
                if (!clean) return { ok: false, why: 'The step needs a short text that starts with a verb.' };
                job.steps.splice(index + 1 + added.n, 0, { ...clean, status: 'todo', addedBy: 'argus' });
                added.n++;
                store.saveJob(acct, job); emitJob(acct, job);
                addLog(acct, `Added a step: ${clean.t}`, 'own', job);
                return { ok: true, asks: core.needsApproval({ ...clean, status: 'todo' }, st.rules) };
            },
            notify: (message, file) => pushText(acct, `${job.short}: ${message}`, { job, file, force: true }),
        };
        const messages = [
            { role: 'system', content: core.persona({ name, voice: st.prefs.voice, notes: st.notes }) },
            { role: 'user', content: core.stepPrompt({ job, index, al, name, canNotify, design: canBuild ? design : null, scheduled }) },
        ];
        const hookKey = `${acct.uid}|${job.bucket}`;
        resultHooks.set(hookKey, (tool, args, raw) => { if (scheduled) noteFound(job, tool, args, raw); return keepReads(acct, job, index + 1, tool, raw); });
        const r = await runTurn(acct, {
            messages, bucket: job.bucket, fileKey: job.id, argus, signal: entry.ctl.signal,
            model: st.prefs.model || '', effort: st.prefs.effort || '',
            onText: (t, replace) => { if (!job.live) return; job.live.text = replace ? t : job.live.text + t; emitJob(acct, job, { force: false }); },
            onTool: (tool) => {
                if (!job.live) return;
                const i = job.live.tools.findIndex(x => x.id === tool.id);
                if (i >= 0) job.live.tools[i] = tool; else job.live.tools.push(tool);
                emitJob(acct, job);
            },
        });
        active.delete(job.id);
        resultHooks.delete(hookKey);
        setTimeout(pump, 500).unref?.();
        job.live = null;

        // Paused, ended or removed while it ran: nothing of this run counts.
        if (entry.cancelled || !acct.jobs.has(job.id)) {
            if (acct.jobs.has(job.id)) { step.status = 'todo'; delete step.startedAt; store.saveJob(acct, job); emitJob(acct, job); }
            return false;
        }
        step.finishedAt = Date.now();
        step.seconds = r.seconds; step.calls = r.calls;
        store.bumpUsage(acct, { steps: 1, seconds: Math.round(r.seconds) });

        const out = r.answer || r.content;
        const blocked = /^\s*(\*\*)?BLOCKED:?(\*\*)?:?/i.test(out);
        if (r.error && TRANSIENT_RE.test(r.error) && (step.tries || 0) < 3) {
            // The model went away under it: the step waits and starts again.
            step.tries = (step.tries || 0) + 1; step.status = 'todo';
            job.status = 'wait'; job.wait = 'The model was not reachable. The step starts again when it is.';
            if (!waiting.includes(job.id)) waiting.push(job.id);
            store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs');
            return false;
        }
        const nothing = scheduled && !r.error && !blocked && !step.check && !step.fix ? core.parseNothingNew(out) : null;
        if (nothing) {
            step.status = 'done'; step.result = core.clip(out, RESULT_CHARS); step.note = core.clip(nothing, 180);
            step.chips = r.chips.slice(-40);
            for (const later of job.steps.slice(index + 1)) if ((later.status || 'todo') === 'todo') { later.status = 'skipped'; later.note = 'Skipped: nothing new this time.'; }
            job.at = job.steps.length; job.nothingNew = true;
            if (job.persist) job.persist.done = true;
            addLog(acct, `Nothing new: ${job.title}`, 'own', job);
            store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs', 'usage');
            return true;
        }
        if (r.error || !out || blocked) {
            const why = blocked ? core.clip(out.replace(/^\s*(\*\*)?BLOCKED:?(\*\*)?:?\s*/i, '').split('\n')[0], 300)
                : r.error ? core.clip(String(r.error), 300) : 'The step ended without a result.';
            step.status = 'failed'; step.error = why;
            if (out) step.result = core.clip(out, RESULT_CHARS);
            if (r.chips.length) step.chips = r.chips.slice(-40);
            job.status = 'stuck'; job.stuck = why;
            store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs');
            addLog(acct, `Stopped at "${step.t}": ${why}`, 'own', job);
            // Argus looks at its own blocked task first; the person hears of it
            // with the fix (or the question) instead of a bare "Blocked".
            if (canRepair(acct, job)) repairJob(acct, job).catch(e => { log.warn(`[Argus] ${job.short}: self-repair failed (${e.message})`); tellBlocked(acct, job); });
            else tellBlocked(acct, job);
            return false;
        }
        step.status = 'done';
        step.result = core.clip(out, RESULT_CHARS);
        step.note = core.noteOf(out);
        step.chips = r.chips.slice(-40);
        const arts = new Map();
        for (const c of r.chips) for (const a of (c.artifacts || [])) arts.set(a.name, a);
        step.artifacts = [...arts.values()];
        const all = new Map((job.artifacts || []).map(a => [a.name, a]));
        for (const a of step.artifacts) all.set(a.name, a);
        job.artifacts = [...all.values()];
        const how = step.ok ? 'you' : st.rules[step.k] === 'tell' ? 'told' : 'own';
        addLog(acct, step.t, how, job);
        if (how === 'told' || st.prefs.ping === 'all') {
            notice(acct, 'info', `${job.short}: ${step.note || step.t}`, job.id);
            if (st.prefs.ping === 'all') pushText(acct, `${job.short} — ${step.t}\n${step.note || ''}`, { job });
        }
        job.at = index + 1;
        if (step.check && job.persist) {
            const v = core.parseCheck(out);
            if (v.complete) {
                job.persist.done = true;
                step.note = 'Complete: everything asked for is there and works.';
                step.result = core.clip(v.report, RESULT_CHARS);
            } else {
                job.persist.round = (job.persist.round || 0) + 1;
                step.note = `Not complete yet: ${core.noteOf(v.issues) || 'something is still missing or broken.'}`;
                if (job.persist.round >= (job.persist.max || PERSIST_ROUNDS)) {
                    // Out of rounds: stop and say what is still open. "Retry" buys more rounds.
                    job.status = 'stuck';
                    job.stuck = `Not finished after ${job.persist.round} rounds of checking and fixing. Still open: ${core.clip(core.noteOf(v.issues, 260), 300)}`;
                    job.persist.issues = core.clip(v.issues, 2400);
                    store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs', 'usage');
                    addLog(acct, `Stopped after ${job.persist.round} rounds: ${job.title}`, 'own', job);
                    notice(acct, 'stuck', `"${job.short}" is not finished after ${job.persist.round} rounds. Open it to keep going or end it.`, job.id);
                    pushText(acct, `Not finished — ${job.title}\n${job.stuck}`, { job });
                    return false;
                }
                const k = core.workKind(job);
                job.steps.push({
                    t: core.FIX_STEP, k, status: 'todo', fix: true, detail: core.clip(v.issues, 2400),
                    // A kind the person already approved for this task stays approved for its fixes.
                    ...(job.steps.some(s => s.k === k && s.ok) ? { ok: true } : {}),
                });
                addLog(acct, `Round ${job.persist.round}: ${core.noteOf(v.issues) || 'more work needed'}`, 'own', job);
            }
        }
        store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs', 'usage');
        return true;
    }

    // ── Self-repair ───────────────────────────────────────────────────────
    const REPAIR_TRIES = Math.max(0, Number(process.env.ARGUS_REPAIR_TRIES) || 2);
    function tellBlocked(acct, job) {
        if (!acct.jobs.has(job.id) || job.status !== 'stuck') return;
        const extra = job.suggest && job.suggest.say ? ` ${job.suggest.say}` : '';
        notice(acct, 'stuck', `"${job.short}" is blocked: ${job.stuck}${extra}`, job.id);
        pushText(acct, `Blocked — ${job.title}\n${job.stuck}${extra ? `\n${extra.trim()}` : ''}`, { job });
    }
    const canRepair = (acct, job) => acct.state.prefs.repair !== false && REPAIR_TRIES > 0 && (job.repairTries || 0) < REPAIR_TRIES
        && !(job.persist && job.at >= job.steps.length) && !((job.steps[job.at] || {}).declined);
    /** Carry out what a diagnosis found. Returns false when there was nothing to carry out. */
    function applyFix(acct, job, fix, by = 'own') {
        if (!fix || job.status !== 'stuck' || !/^(retry|instruct)$/.test(fix.action)) return false;
        job.repairTries = (job.repairTries || 0) + 1;
        if (!Array.isArray(job.fixes)) job.fixes = [];
        job.fixes.push({ t: fix.action === 'retry' ? 'Tried the step again.' : fix.text, say: fix.say || '', ts: Date.now(), by });
        if (job.fixes.length > 8) job.fixes = job.fixes.slice(-8);
        delete job.suggest;
        addLog(acct, `${by === 'you' ? 'You applied the fix Argus suggested' : 'Argus corrected its own task'}: ${core.clip(fix.say || fix.text || 'tried again', 160)}`, by === 'you' ? 'you' : 'told', job);
        if (fix.action === 'retry') actions.retry(acct, job);
        else actions.reply(acct, job, fix.text, { keep: !!fix.keep, by: 'argus' });
        return true;
    }
    async function repairJob(acct, job) {
        const st = acct.state;
        const step = job.steps[job.at] || {};
        const sched = scheduleOf(acct, job);
        job.live = { text: 'Looking into why this is blocked.', tools: [] };
        emitJob(acct, job);
        let fix = null;
        try {
            const r = await requestModelCompletion({
                messages: [{ role: 'user', content: core.repairPrompt({ job, details: job.brief || (sched && sched.details) || '', why: job.stuck || step.error || '', result: step.result || '', scheduled: !!sched, tried: (job.fixes || []).map(f => f.t) }) }],
                model: st.prefs.model || undefined, temperature: 0.2, maxTokens: 500, disableThinking: true, preferFree: true, waitMs: 30000,
            });
            fix = core.parseRepair(r && r.content);
        } finally { job.live = null; }
        if (!acct.jobs.has(job.id) || job.status !== 'stuck') return;
        if (!fix) { emitJob(acct, job); tellBlocked(acct, job); return; }
        job.suggest = { ...fix, at: Date.now() };
        const fixable = /^(retry|instruct)$/.test(fix.action);
        if (fixable && st.prefs.repairAsk === false) {
            const say = fix.say || fix.cause;
            if (applyFix(acct, job, fix, 'own')) { notice(acct, 'fix', `"${job.short}" was blocked. Argus is correcting it: ${say}`, job.id); return; }
        }
        store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs');
        if (fixable) {
            notice(acct, 'stuck', `"${job.short}" is blocked. Argus suggests a fix: ${fix.say || fix.text}`, job.id);
            pushText(acct, `Blocked — ${job.title}\n${job.stuck}\nSuggested fix: ${fix.say || fix.text}\nOpen the task to apply it.`, { job });
        } else tellBlocked(acct, job);
    }

    function askApproval(acct, job, step) {
        job.status = 'you'; delete job.wait;
        const first = !step.askedAt;
        step.askedAt = step.askedAt || Date.now();
        store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs');
        if (!first) return;
        const ap = core.approvalFor(job, acct.state.rules);
        addLog(acct, `Asked for approval: ${step.t}`, 'own', job);
        notice(acct, 'approval', `"${job.short}" needs your approval: ${ap.q}`, job.id);
        pushApproval(acct, job, ap);
    }

    /**
     * A result as it reads on a phone. It was written as markdown for the
     * Argus tab: links into this server open nothing there, sandbox paths mean
     * nothing, and Telegram shows the marks as they are typed.
     */
    function phoneText(md) {
        return String(md || '')
            .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
            .replace(/\[([^\]]+)\]\((?:\/api\/|\/workspace\/|sandbox:)[^)]*\)/g, '$1')
            .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (m, t, u) => (t.trim() === u ? u : `${t} (${u})`))
            .split('\n')
            .filter(l => !/^\s*(?:[-*•]\s*)?(?:\*\*)?(?:path|file path|page body used|saved (?:to|at|as)|workspace)\b[^\n]*\/workspace\//i.test(l) && !/^\s*(?:[-*•]\s*)?`?\/workspace\/[^\s`]+`?\s*$/.test(l))
            .join('\n')
            .replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1').replace(/^#{1,6}\s+/gm, '')
            .replace(/\n{3,}/g, '\n\n').trim();
    }

    /** The files of the step that made the result (earlier steps' files are working files). */
    function resultFiles(job) {
        const made = (job.steps || []).filter(x => x.status === 'done' && Array.isArray(x.artifacts) && x.artifacts.length);
        return made.length ? made[made.length - 1].artifacts : (job.artifacts || []);
    }
    /** What goes to the phone: of a page and the PDF made from it, the PDF. */
    function deliverables(artifacts) {
        const list = Array.isArray(artifacts) ? artifacts : [];
        const pdfs = new Set(list.filter(a => /\.pdf$/i.test(a.name)).map(a => a.name.replace(/\.pdf$/i, '').toLowerCase()));
        return list.filter(a => !(/\.html?$/i.test(a.name) && pdfs.has(a.name.replace(/\.html?$/i, '').toLowerCase())));
    }

    function finishJob(acct, job) {
        const done = job.steps.filter(s => s.status === 'done');
        const last = done[done.length - 1];
        if (job.persist) job.persist.done = true;
        job.status = 'done'; job.finishedAt = Date.now(); job.live = null; delete job.wait; delete job.stuck;
        job.result = last ? last.result : '';
        job.resultNote = last ? ((last.check ? '' : last.note) || core.noteOf(last.result)) : 'Nothing was left to do.';
        store.bumpUsage(acct, { jobs: 1 });
        store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs', 'usage');
        addLog(acct, `Finished: ${job.title}`, 'told', job);
        foundByJob.delete(job.id);
        commitSeen(acct, job).catch(e => log.warn(`[Argus] ${job.short}: what this run handled could not be remembered: ${e.message}`));
        // A scheduled run that found nothing new stays quiet.
        const quiet = job.source && job.source.type === 'schedule' && (job.nothingNew || /^\s*(\*\*)?(nothing new|no change|nothing changed|no new|nothing to report)/i.test(job.result || ''));
        if (!quiet) notice(acct, 'done', `Argus finished "${job.short}". ${job.resultNote}`, job.id);
        if (!quiet && (acct.state.prefs.ping !== 'ask' || (job.source && job.source.type === 'schedule'))) {
            // A task whose result IS the message (a carried-over "send this text") goes out as written.
            const text = job.asMessage && job.result ? core.clip(job.result, 3800) : `Done — ${job.title}\n\n${core.clip(phoneText(job.result) || job.resultNote, 3200)}`;
            pushText(acct, text, { job, files: deliverables(resultFiles(job)) });
        }
        for (const old of store.overflow(acct)) removeJob(acct, old).catch(() => {});
    }

    async function removeJob(acct, job) {
        const entry = active.get(job.id);
        if (entry) { entry.cancelled = true; entry.ctl.abort(); }
        const i = waiting.indexOf(job.id); if (i >= 0) waiting.splice(i, 1);
        await store.removeJob(acct, job.id);
        jobEmitAt.delete(job.id);
        if (job.ownBucket && job.bucket) {
            try { await sandbox.deleteWorkspaceBucketByOwner(sandbox.workspaceOwnerDir(acct.uid), job.bucket); } catch (_) { /* the folder may never have been made */ }
        }
    }

    function start(acct, job) {
        if (job.status === 'done') return;
        job.status = 'work';
        store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs');
        kick(acct, job);
    }

    const actions = {
        persist(acct, job, on) {
            if (job.status === 'done') return;
            if (!job.persist) job.persist = { on: false, round: 0, max: PERSIST_ROUNDS };
            job.persist.on = !!on;
            if (on) { job.persist.done = false; job.persist.max = Math.max(job.persist.max || 0, (job.persist.round || 0) + PERSIST_ROUNDS); }
            addLog(acct, `Persistent mode ${on ? 'on' : 'off'}: ${job.title}`, 'you', job);
            store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs');
        },
        approve(acct, job, by = 'you') {
            if (job.status !== 'you') return;
            const step = job.steps[job.at];
            step.ok = true; step.approvedAt = Date.now(); delete step.hold;
            store.bumpUsage(acct, { approvals: 1 });
            addLog(acct, `Approved${by === 'telegram' ? ' from Telegram' : ''}: ${step.t}`, 'you', job);
            start(acct, job);
        },
        decline(acct, job, by = 'you') {
            if (job.status !== 'you') return;
            const step = job.steps[job.at];
            step.declined = true;
            job.status = 'stuck'; job.stuck = `You declined this step: ${step.t}.`;
            addLog(acct, `Declined${by === 'telegram' ? ' from Telegram' : ''}: ${step.t}`, 'you', job);
            store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs');
        },
        pause(acct, job) {
            if (['done', 'off', 'plan'].includes(job.status)) return;
            const entry = active.get(job.id);
            if (entry) { entry.cancelled = true; entry.ctl.abort(); }
            job.was = job.status === 'wait' ? 'work' : job.status; job.status = 'off'; job.live = null;
            addLog(acct, `Paused: ${job.title}`, 'you', job);
            store.saveJob(acct, job, { now: true }); emitJob(acct, job); sync(acct.uid, 'jobs');
        },
        resume(acct, job) {
            if (job.status !== 'off' && job.status !== 'plan') return;
            const was = job.was; delete job.was;
            addLog(acct, `${job.status === 'plan' ? 'Started' : 'Resumed'}: ${job.title}`, 'you', job);
            if (was === 'stuck') { job.status = 'stuck'; store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs'); return; }
            start(acct, job);
        },
        retry(acct, job) {
            if (job.status !== 'stuck') return;
            if (job.persist && job.persist.on && job.at >= job.steps.length && job.persist.issues) {
                job.persist.max = (job.persist.round || 0) + PERSIST_ROUNDS;
                const k = core.workKind(job);
                job.steps.push({ t: core.FIX_STEP, k, status: 'todo', fix: true, detail: job.persist.issues, ...(job.steps.some(s => s.k === k && s.ok) ? { ok: true } : {}) });
                delete job.persist.issues; delete job.stuck;
                addLog(acct, `Kept going: ${job.title}`, 'you', job);
                start(acct, job);
                return;
            }
            const step = job.steps[job.at];
            if (step) { step.status = 'todo'; delete step.error; delete step.tries; if (step.declined) { delete step.declined; delete step.ok; delete step.askedAt; } }
            delete job.stuck;
            addLog(acct, `Tried again: ${step ? step.t : job.title}`, 'you', job);
            // Nothing of the old plan was done and the task has since learned more: plan it again first.
            if (job.replan && !job.steps.some(x => x.status === 'done')) {
                delete job.replan;
                job.status = 'work'; job.live = { text: 'Planning the task again with its details.', tools: [] };
                store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs');
                const sched = scheduleOf(acct, job);
                makePlan(acct, job.goal, job.context || '', { details: job.brief || '', design: !!(sched && designOf(sched)), scheduled: !!sched })
                    .then((plan) => {
                        if (!acct.jobs.has(job.id) || job.status !== 'work') return;
                        job.title = plan.title; job.short = plan.short || core.shortTitle(plan.title);
                        job.steps = plan.steps.slice(0, core.MAX_JOB_STEPS).map(x => ({ t: x.t, k: x.k, ...(x.ask ? { ask: x.ask } : {}), status: 'todo', ...(sched && sched.auto ? { hold: false } : {}) }));
                        job.at = 0;
                        if (sched && !sched.plan) { sched.plan = { title: plan.title, short: plan.short, steps: plan.steps }; store.saveState(acct); }
                    })
                    .catch(e => log.warn(`[Argus] ${job.short}: could not be planned again (${e.message}); the old plan is used`))
                    .finally(() => { job.live = null; if (acct.jobs.has(job.id) && job.status === 'work') start(acct, job); });
                return;
            }
            delete job.replan;
            start(acct, job);
        },
        /** What the person answers when a task is blocked: kept with the task, and the step runs again. */
        reply(acct, job, text, { keep = false, by = 'you' } = {}) {
            if (job.status !== 'stuck') return false;
            const t = core.clip(String(text || '').trim(), 4000);
            if (t.length < 2) return false;
            if (!Array.isArray(job.replies)) job.replies = [];
            job.replies.push({ t, ts: Date.now(), ...(by === 'argus' ? { by: 'argus' } : {}) });
            if (job.replies.length > 12) job.replies = job.replies.slice(-12);
            if (by !== 'argus') addLog(acct, `You answered: ${core.clip(t.replace(/\s+/g, ' '), 140)}`, 'you', job);
            delete job.suggest;
            // On a schedule the answer is needed by every run after this one too.
            const sched = keep ? scheduleOf(acct, job) : null;
            if (sched) {
                sched.details = core.cleanDetails(`${sched.details ? `${sched.details}\n\n` : ''}ADDED ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}\n${t}`);
                job.brief = sched.details;
                job.replies.pop();                 // it is in the details now
                delete sched.plan;
                if (!job.steps.some(x => x.status === 'done')) job.replan = true;
                store.saveState(acct, { now: true });
                sync(acct.uid, 'schedules');
            }
            actions.retry(acct, job);
            return true;
        },
        skip(acct, job) {
            if (job.status !== 'stuck') return;
            if (job.persist && job.at >= job.steps.length) {
                job.persist.on = false; delete job.persist.issues; delete job.stuck;
                addLog(acct, `Accepted as it is: ${job.title}`, 'you', job);
                start(acct, job);
                return;
            }
            const step = job.steps[job.at];
            if (step) { step.status = 'skipped'; step.note = step.declined ? 'Skipped: you declined it.' : 'Skipped.'; }
            delete job.stuck;
            job.at = Math.min(job.at + 1, job.steps.length);
            addLog(acct, `Skipped: ${step ? step.t : ''}`, 'you', job);
            start(acct, job);
        },
    };

    // ── telling the user (Telegram, Slack) ────────────────────────────────
    function pushChannels(st) {
        const out = [];
        if (st.access.telegram !== 'off' && st.telegram.botToken && st.telegram.chatId) out.push('telegram');
        if (st.access.slack !== 'off' && st.slack.webhookUrl) out.push('slack');
        return out;
    }
    const tgCall = (st, method, body, opts = {}) => axios.post(`https://api.telegram.org/bot${st.telegram.botToken}/${method}`, body, { timeout: 20000, ...opts }).then(r => r.data);
    const tgText = t => core.clip(String(t || ''), 3900);
    async function tgSendFile(acct, job, a) {
        const st = acct.state;
        try {
            const ws = await sandbox.ensureWorkspace(acct.uid, null, job.bucket);
            const file = path.join(ws.localInContainer, 'artifacts', path.basename(a.name));
            const stat = await fsp.stat(file);
            if (stat.size > 45 * 1024 * 1024) return;
            const form = new FormData();
            form.append('chat_id', String(st.telegram.chatId));
            form.append('document', new Blob([await fsp.readFile(file)]), path.basename(a.name));
            await axios.post(`https://api.telegram.org/bot${st.telegram.botToken}/sendDocument`, form, { timeout: 120000, maxBodyLength: Infinity });
        } catch (e) { log.warn(`[Argus] file not sent to Telegram (${a.name}): ${e.message}`); }
    }
    /** Returns the channels the text went to. `force`: Argus was told to notify; quiet hours do not hold it. */
    async function pushText(acct, text, { job = null, file = null, files = null, force = false } = {}) {
        const st = acct.state;
        const channels = pushChannels(st);
        if (!channels.length) return [];
        if (!force && core.inQuietHours(st.prefs)) {
            st.pendingPush.push({ text: core.clip(text, 1200), ts: Date.now() });
            if (st.pendingPush.length > 20) st.pendingPush.shift();
            store.saveState(acct);
            return [];
        }
        const sent = [];
        if (channels.includes('telegram')) {
            try {
                await tgCall(st, 'sendMessage', { chat_id: st.telegram.chatId, text: tgText(text), disable_web_page_preview: true });
                sent.push('telegram');
                const list = [...(files || []), ...(file ? [{ name: file }] : [])].slice(0, 4);
                if (job) for (const a of list) await tgSendFile(acct, job, a);
            } catch (e) { log.warn(`[Argus] Telegram message not sent: ${telegramError(e)}`); }
        }
        if (channels.includes('slack')) {
            try { await axios.post(st.slack.webhookUrl, { text: core.clip(text, 3500) }, { timeout: 20000 }); sent.push('slack'); }
            catch (e) { log.warn(`[Argus] Slack message not sent: ${e.message}`); }
        }
        return sent;
    }
    const telegramError = e => (e && e.response && e.response.data && e.response.data.description) || (e && e.message) || 'failed';
    async function pushApproval(acct, job, ap) {
        const st = acct.state;
        const step = job.steps[job.at];
        const text = `Needs your approval — ${job.title}\n\n${ap.q}\n${ap.facts.map(f => `${f[0]}: ${f[1]}`).join('\n')}`;
        if (core.inQuietHours(st.prefs)) {
            st.pendingPush.push({ text: core.clip(text, 1200), ts: Date.now(), approval: { jobId: job.id, at: job.at } });
            store.saveState(acct);
            return;
        }
        if (st.access.telegram !== 'off' && st.telegram.botToken && st.telegram.chatId) {
            try {
                const key = `${job.id}:${job.at}`;
                const r = await tgCall(st, 'sendMessage', {
                    chat_id: st.telegram.chatId, text: tgText(text), disable_web_page_preview: true,
                    reply_markup: { inline_keyboard: [[{ text: 'Approve', callback_data: `a:${key}` }, { text: 'Decline', callback_data: `d:${key}` }]] },
                });
                step.pushed = { at: Date.now(), messageId: r && r.result && r.result.message_id };
                store.saveJob(acct, job);
            } catch (e) { log.warn(`[Argus] approval request not sent to Telegram: ${telegramError(e)}`); }
        }
        if (st.access.slack !== 'off' && st.slack.webhookUrl) {
            axios.post(st.slack.webhookUrl, { text: `${text}\n(Open the Argus tab to answer.)` }, { timeout: 20000 }).catch(() => {});
        }
    }

    // Approve / Decline pressed in Telegram. Only polled while an approval that
    // was sent there is still open.
    const tgState = new Map();            // botToken -> { offset, pausedUntil }
    let tgBusy = false;
    async function telegramTick() {
        if (tgBusy) return;
        tgBusy = true;
        try {
            for (const acct of store.accounts.values()) {
                const st = acct.state;
                if (st.access.telegram === 'off' || !st.telegram.botToken || !st.telegram.chatId) continue;
                const pending = [...acct.jobs.values()].filter(j => j.status === 'you' && j.steps[j.at] && j.steps[j.at].pushed);
                if (!pending.length) continue;
                const s = tgState.get(st.telegram.botToken) || { offset: 0, pausedUntil: 0 };
                tgState.set(st.telegram.botToken, s);
                if (Date.now() < s.pausedUntil) continue;
                let updates = [];
                try {
                    const r = await tgCall(st, 'getUpdates', { offset: s.offset || undefined, timeout: 0, allowed_updates: ['callback_query'] });
                    updates = (r && r.result) || [];
                } catch (e) {
                    // Another program reads this bot's updates: leave it alone for a while.
                    s.pausedUntil = Date.now() + ((e.response && e.response.status === 409) ? 10 * 60000 : 60000);
                    continue;
                }
                for (const u of updates) {
                    s.offset = Math.max(s.offset || 0, u.update_id + 1);
                    const cq = u.callback_query;
                    if (!cq || !cq.data) continue;
                    const m = String(cq.data).match(/^([ad]):([0-9a-f]+):(\d+)$/);
                    const chat = cq.message && cq.message.chat && String(cq.message.chat.id);
                    if (!m || chat !== String(st.telegram.chatId)) continue;
                    const job = acct.jobs.get(m[2]);
                    let answer = 'This request is no longer open.';
                    if (job && job.status === 'you' && job.at === Number(m[3])) {
                        if (m[1] === 'a') { actions.approve(acct, job, 'telegram'); answer = 'Approved.'; } else { actions.decline(acct, job, 'telegram'); answer = 'Declined.'; }
                    }
                    tgCall(st, 'answerCallbackQuery', { callback_query_id: cq.id, text: answer }).catch(() => {});
                    if (cq.message) tgCall(st, 'editMessageReplyMarkup', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
                    if (cq.message) tgCall(st, 'sendMessage', { chat_id: cq.message.chat.id, text: `${answer} ${job ? job.title : ''}`.trim(), reply_to_message_id: cq.message.message_id }).catch(() => {});
                }
            }
        } finally { tgBusy = false; }
    }

    // ── schedules ─────────────────────────────────────────────────────────
    const planning = new Set();
    async function runSchedule(acct, s, { manual = false } = {}) {
        if (planning.has(s.id)) return null;
        planning.add(s.id);
        try {
            s.lastRunAt = Date.now();
            store.saveState(acct);
            if (!s.plan || !Array.isArray(s.plan.steps) || !s.plan.steps.length) {
                const p = await makePlan(acct, s.text, '', { details: s.details || '', design: !!designOf(s), scheduled: true });
                s.plan = { title: p.title, short: p.short, steps: p.steps };
            }
            // (a plan stored before delivery steps were left out)
            s.plan.steps = core.withoutDelivery(s.plan.steps);
            const job = newJob(acct, {
                goal: s.text, plan: s.plan, source: { type: 'schedule', scheduleId: s.id },
                brief: s.details || '', asMessage: !!s.asMessage, tools: s.tools || null,
                why: manual ? 'You ran this schedule by hand.' : `Runs ${core.scheduleWords(s)}.`, bucket: `argus-s-${s.id}`, auto: !!s.auto,
            });
            s.lastJobId = job.id;
            store.saveState(acct, { now: true });
            addLog(acct, `Started on schedule: ${job.title}`, 'own', job);
            start(acct, job);
            sync(acct.uid, 'schedules', 'jobs');
            return job;
        } finally { planning.delete(s.id); }
    }
    async function tick() {
        const now = new Date();
        for (const acct of store.accounts.values()) {
            const st = acct.state;
            // Messages held back during the quiet hours go out once they are over.
            if (st.pendingPush.length && !core.inQuietHours(st.prefs, now)) {
                const held = st.pendingPush.splice(0);
                store.saveState(acct);
                const approvals = held.filter(h => h.approval);
                for (const h of approvals) {
                    const job = acct.jobs.get(h.approval.jobId);
                    if (job && job.status === 'you' && job.at === h.approval.at) pushApproval(acct, job, core.approvalFor(job, st.rules)).catch(() => {});
                }
                const rest = held.filter(h => !h.approval);
                if (rest.length) pushText(acct, `While you were away:\n\n${rest.map(h => `• ${h.text}`).join('\n\n')}`).catch(() => {});
            }
            for (const s of st.schedules) {
                if (!core.scheduleDue(s, now)) continue;
                // The run before this one is still going.
                const last = s.lastJobId && acct.jobs.get(s.lastJobId);
                if (last && openJob(last) && last.status !== 'stuck') continue;
                try { if (accountActive && !(await accountActive(acct.uid))) continue; } catch (_) { /* unknown account: run */ }
                runSchedule(acct, s).catch(e => log.warn(`[Argus] schedule "${s.text}" did not start: ${e.message}`));
            }
        }
        pump();
    }

    // ── the user's chats ──────────────────────────────────────────────────
    const convOwnerOf = acct => acct.state.convOwner || acct.uid;
    function messageText(m) {
        if (!m) return '';
        let t = typeof m.content === 'string' ? m.content
            : Array.isArray(m.content) ? m.content.filter(p => p && p.type === 'text').map(p => p.text || '').join('\n') : '';
        t = t.replace(/===\s*FILE \d+[\s\S]*?===\s*END FILE \d+\s*===/g, '[attached file]').replace(/\[SYSTEM:[\s\S]*?\]\n/g, '');
        return t.trim();
    }
    /** The end of a conversation as plain text, newest last, within a budget. */
    function transcript(messages, { maxChars = 8000, perMessage = 1800, upto = null } = {}) {
        const list = (Array.isArray(messages) ? messages : []).filter(m => m && (m.role === 'user' || m.role === 'assistant') && !m.isError);
        const end = upto == null ? list.length : Math.max(0, Math.min(upto, list.length));
        const out = [];
        let used = 0;
        for (let i = end - 1; i >= 0; i--) {
            const text = messageText(list[i]);
            if (!text) continue;
            const line = `${list[i].role === 'user' ? 'User' : 'Assistant'}: ${core.clip(text, perMessage)}`;
            if (used + line.length > maxChars && out.length) break;
            out.unshift(line); used += line.length + 2;
        }
        return out.join('\n\n');
    }
    async function conversationOf(acct, conversationId) {
        const id = String(conversationId || '');
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
        const owner = convOwnerOf(acct);
        let title = '';
        try { const idx = await loadConversationsIndex(owner); const c = (idx || []).find(x => x && x.id === id); if (!c) return null; title = c.title || 'Untitled chat'; } catch (_) { return null; }
        const messages = await loadConversationMessages(owner, id).catch(() => []);
        return { id, title, messages };
    }

    // ── hand-over from a normal chat ──────────────────────────────────────
    /**
     * Turn "send this to Argus" into a job (or a schedule).
     * @param {object} o  conversationId, title, messages (the chat so far, WITHOUT the hand-over message), task (may be ''), messageId
     */
    async function takeFromChat(acct, { conversationId = null, title = '', messages = [], task = '', picked = null }) {
        const st = acct.state;
        const list = (Array.isArray(messages) ? messages : []).filter(m => m && (m.role === 'user' || m.role === 'assistant') && !m.isError);
        let goal = String(task || '').trim();
        const clean = t => (typeof cleanAsk === 'function' ? cleanAsk(t) : t);
        if (picked) {
            const text = clean(messageText(picked));
            if (picked.role === 'user') goal = goal ? `${goal}\n\nIt is about this request: ${core.clip(text, 1500)}` : core.clip(text, 2000);
            else goal = goal || 'Take over from this reply and finish what was being worked on in the chat.';
        }
        if (!goal) {
            // "Send this to Argus": the work is whatever the chat was about — the
            // last real request, not a "thanks" or a one-word nudge.
            const asks = list.filter(m => m.role === 'user').map(m => clean(messageText(m))).filter(Boolean);
            const real = [...asks].reverse().find(t => t.length >= 25 && !core.detectHandoff(t)) || asks[asks.length - 1] || '';
            goal = real ? core.clip(real, 2000) : 'Carry on with what this chat was about and finish it.';
        }
        const context = transcript(list, { maxChars: 7000, perMessage: 1600 });
        const plan = await makePlan(acct, goal, context);
        const source = { type: 'chat', ...(conversationId ? { conversationId: String(conversationId) } : {}), ...(title ? { conversationTitle: core.clip(title, 80) } : {}) };
        const why = `You sent this from the chat${title ? ` "${core.clip(title, 60)}"` : ''}.`;
        let schedule = null;
        if (plan.schedule) {
            schedule = { id: store.newId(5), text: goal, ...plan.schedule, on: true, auto: false, createdAt: Date.now(), plan: { title: plan.title, short: plan.short, steps: plan.steps }, context: core.clip(context, 3000) };
            st.schedules.push(schedule);
            store.saveState(acct, { now: true });
            addLog(acct, `New schedule from a chat: ${plan.title} (${core.scheduleWords(schedule)})`, 'you');
        }
        const job = newJob(acct, {
            goal, plan, context, source: schedule ? { ...source, scheduleId: schedule.id } : source,
            why: schedule ? `${why} First run of a new schedule.` : why, bucket: schedule ? `argus-s-${schedule.id}` : null,
            persist: core.wantsPersist(`${task} ${goal}`),
        });
        if (schedule) { schedule.lastJobId = job.id; schedule.lastRunAt = Date.now(); store.saveState(acct); }
        addLog(acct, `Took on from a chat: ${job.title}`, 'you', job);
        start(acct, job);
        sync(acct.uid, 'jobs', 'schedules');
        return { job, schedule, argusSpec: specOf(acct, job, schedule) };
    }
    function specOf(acct, job, schedule = null) {
        const lite = jobLite(acct, job);
        return {
            jobId: job.id, ...(schedule ? { scheduleId: schedule.id, scheduled: { time: schedule.time, days: schedule.days, every: schedule.every || 0 } } : {}),
            title: job.title, steps: lite.steps.map(s => ({ t: s.t, k: s.k, q: s.q })), status: job.status === 'plan' ? 'work' : job.status,
            asks: lite.steps.filter(s => s.q).length, ...(job.persist && job.persist.on ? { persist: true } : {}),
        };
    }
    function handoffSentence(spec) {
        const n = spec.steps.length;
        const asks = spec.asks;
        const plan = `${n} ${n === 1 ? 'step' : 'steps'}`;
        const ask = asks ? ` It will stop for your approval ${asks === 1 ? 'once' : asks === 2 ? 'twice' : `${asks} times`}.` : ' Nothing in it needs your approval.';
        const when = spec.scheduled ? ` It also runs ${core.scheduleWords(spec.scheduled)} from now on; the first run has started.` : '';
        return `Sent to Argus: **${spec.title}** — ${plan}.${ask}${when} You can keep chatting; the card here follows it.`;
    }

    /**
     * A chat message that hands the work to Argus is answered here, without the
     * chat model: one tool chip, the live card, one sentence. Returns false when
     * the message is not a hand-over (the normal turn goes on).
     */
    async function handoffTurn(req, res) {
        if (req.delegate || req.sidecar || req.argus) return false;
        const body = req.body || {};
        const all = Array.isArray(body.messages) && body.messages.length ? body.messages : (body.message ? [{ role: 'user', content: body.message }] : []);
        const lastIdx = all.map(m => m && m.role).lastIndexOf('user');
        if (lastIdx < 0) return false;
        const text = (typeof cleanAsk === 'function' ? cleanAsk(messageText(all[lastIdx])) : messageText(all[lastIdx])).trim();
        const hit = core.detectHandoff(text);
        if (!hit) return false;
        const uid = req.userId || (req.apiKeyData && req.apiKeyData.id);
        if (!uid) return false;
        const acct = await accountOf(req);
        const conversationId = body.conversationId ? String(body.conversationId) : null;

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        if (typeof res.flushHeaders === 'function') res.flushHeaders();
        let open = true;
        const startedAt = Date.now();
        const ownerId = (req.user && req.user.id) || (req.apiKeyData && req.apiKeyData.id) || 'default';
        const jobs = turnStreamingJobs(req);
        const chips = [];
        const turn = { userId: ownerId, memoryUserId: memAccountId(req), content: '', reasoning: '', startTime: startedAt, model: 'argus', clientConnected: true, phase: 'generating', events: [], toolChips: chips, runningToolCalls: new Map(), toolRev: 0, abortController: new AbortController() };
        if (conversationId) jobs.set(conversationId, turn);
        res.on('close', () => { open = false; turn.clientConnected = false; });
        const send = (obj) => { if (!open) return; try { res.write(`data: ${JSON.stringify(obj)}\n\n`); if (res.flush) res.flush(); } catch (_) { open = false; } };
        let said = '';
        const say = (t) => { said += t; turn.content = said; send({ token: t, choices: [{ delta: { content: t }, index: 0 }] }); };
        const callId = `argus_${Date.now().toString(36)}`;
        const args = { task: hit.task || 'this conversation' };
        const purpose = 'Sending this to Argus';
        send({ type: 'tool_executing', tool_call_id: callId, name: 'send_to_argus', arguments: JSON.stringify(args), purpose, contentOffset: 0 });
        turn.runningToolCalls.set(callId, { tool_call_id: callId, name: 'send_to_argus', arguments: JSON.stringify(args), purpose, contentOffset: 0, startedAt });
        turn.toolRev = 1;
        try {
            let title = '';
            if (conversationId) { try { const idx = await loadConversationsIndex(ownerId); title = ((idx || []).find(c => c && c.id === conversationId) || {}).title || ''; } catch (_) { /* untitled */ } }
            const out = await takeFromChat(acct, { conversationId, title, messages: all.slice(0, lastIdx), task: hit.task });
            const result = { success: true, argusSpec: out.argusSpec };
            send({ type: 'tool_result', tool_call_id: callId, name: 'send_to_argus', preview: out.job.title, result, durationMs: Date.now() - startedAt });
            chips.push({ type: 'native_tool_call', label: 'send_to_argus', purpose: 'Sent to Argus', contentOffset: 0, query: core.clip(args.task, 200), args, status: 'success', preview: out.job.title, argusSpec: out.argusSpec, startedAt, durationMs: Date.now() - startedAt });
            say(handoffSentence(out.argusSpec));
            log.log(`[Argus] chat hand-over from ${acct.state.username || acct.uid}: "${out.job.title}" (${out.job.steps.length} steps${out.schedule ? ', scheduled' : ''})`);
        } catch (e) {
            send({ type: 'tool_result', tool_call_id: callId, name: 'send_to_argus', preview: 'failed', result: { success: false, error: e.message }, durationMs: Date.now() - startedAt });
            chips.push({ type: 'native_tool_call', label: 'send_to_argus', purpose, contentOffset: 0, args, status: 'failed', error: String(e.message).slice(0, 300), startedAt, durationMs: Date.now() - startedAt });
            say(`Argus could not take this on: ${e.message}`);
            log.warn(`[Argus] chat hand-over failed: ${e.message}`);
        }
        turn.runningToolCalls.delete(callId);
        turn.toolRev = 2;
        if (conversationId && said) {
            turn.finishing = true;
            try {
                const msgs = await loadConversationMessages(ownerId, conversationId);
                msgs.push({ id: crypto.randomUUID(), role: 'assistant', content: said, timestamp: new Date().toISOString(), responseTime: Date.now() - startedAt, toolCalls: chips, backgroundCompleted: !open });
                await saveConversationMessages(ownerId, conversationId, msgs, { memoryUserId: turn.memoryUserId, turn });
            } catch (e) { log.warn(`[Argus] hand-over reply not saved: ${e.message}`); }
        }
        if (conversationId) jobs.delete(conversationId);
        send({ done: true, choices: [{ delta: {}, index: 0, finish_reason: 'stop' }], model: 'argus' });
        try { res.write('data: [DONE]\n\n'); res.end(); } catch (_) { /* gone */ }
        return true;
    }

    /**
     * For a normal chat turn: the jobs this conversation handed to Argus and
     * what came of them, as one note for the model. '' when there are none.
     * Never loads an account that has no Argus data.
     */
    async function chatNote(req, conversationId, { maxChars = 3000 } = {}) {
        const uid = req.userId || (req.apiKeyData && req.apiKeyData.id);
        if (!uid || !conversationId) return '';
        const acct = store.accounts.get(String(uid));
        if (!acct) return '';
        const mine = [...acct.jobs.values()].filter(j => j.source && j.source.conversationId === String(conversationId))
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 4);
        if (!mine.length) return '';
        const per = Math.max(300, Math.floor(maxChars / mine.length) - 160);
        const lines = mine.map((j) => {
            const state = j.status === 'done' ? 'finished' : j.status === 'you' ? `waiting for the user's approval of "${(j.steps[j.at] || {}).t || ''}"` : j.status === 'stuck' ? `blocked: ${j.stuck || ''}` : j.status === 'off' ? 'paused' : `still working, step ${Math.min(j.at + 1, j.steps.length)} of ${j.steps.length}`;
            const files = (j.artifacts || []).map(a => a.name).slice(0, 6).join(', ');
            return `- "${j.title}" — ${state}.${j.status === 'done' && j.result ? `\n  Its result:\n${core.clip(j.result, per).split('\n').map(l => `  ${l}`).join('\n')}` : ''}${files ? `\n  Files it made (the user opens them in the Argus tab): ${files}` : ''}`;
        });
        return `[SYSTEM: Tasks this chat handed to Argus, the background agent. Use this when the user asks about them; do not redo finished work, and never claim a task that is still working has finished.\n${lines.join('\n')}]`;
    }

    // ── the chat with Argus ───────────────────────────────────────────────
    const chatRuns = new Map();           // uid -> { ctl, text, tools }
    // A plan made while chatting starts by itself: the conversation goes on,
    // the task runs beside it and stops only where the permissions say so.
    // (ARGUS_AUTO_START=0 brings back the Start button.)
    async function startFromChat(acct, msg) {
        if (process.env.ARGUS_AUTO_START === '0' || !msg || !msg.plan || msg.plan.on) return;
        try {
            const { job, schedule } = await startPlan(acct, msg);
            const asks = (msg.plan.steps || []).some(x => core.needsApproval({ ...x, status: 'todo' }, acct.state.rules));
            msg.t = schedule
                ? `Added the automation "${msg.plan.title}" (${core.scheduleWords(schedule)}) and started its first run.`
                : `Started "${job.title}": ${job.steps.length} step${job.steps.length === 1 ? '' : 's'}.${asks ? ' It will ask you before the steps that need your approval.' : ''}`;
            store.saveState(acct);
        } catch (e) { log.warn(`[Argus] a plan from the chat could not be started: ${e.message}`); }
    }
    function lastStateOf(acct, s) {
        const r = runsOf(acct, s, 1)[0];
        return r ? `${RUN_WORDS[r.state] || r.state}${r.note && r.state === 'stuck' ? ` (${core.clip(r.note, 140)})` : ''}` : '';
    }
    async function chatTurn(acct, text, conversationId = null, { persist = false, about = null } = {}) {
        const keepGoing = !!persist || core.wantsPersist(text);
        const st = acct.state;
        let attached = null;
        if (conversationId && st.access.chats !== 'off') attached = await conversationOf(acct, conversationId).catch(() => null);
        // What the message is about: named by the page (the box on an automation
        // or a task), else read from the words.
        let focus = null;
        if (about && about.scheduleId) { const sc = st.schedules.find(x => x.id === String(about.scheduleId)); if (sc) focus = { kind: 'schedule', id: sc.id, title: sc.text, named: true }; }
        else if (about && about.jobId) { const j = acct.jobs.get(String(about.jobId)); if (j) focus = { kind: 'job', id: j.id, title: j.title, named: true }; }
        if (!focus) {
            const hit = core.refersToExisting(text, { schedules: st.schedules, jobs: [...acct.jobs.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) });
            if (hit) focus = { kind: hit.kind, id: hit.id, title: hit.kind === 'schedule' ? (st.schedules.find(x => x.id === hit.id) || {}).text : hit.kind === 'job' ? (acct.jobs.get(hit.id) || {}).title : '' };
        }
        store.addChat(acct, { r: 'me', t: text, ...(attached ? { context: { conversationId: attached.id, title: attached.title } } : {}), ...(focus && focus.named ? { about: { kind: focus.kind, id: focus.id, title: core.clip(focus.title || '', 90) } } : {}) });
        const run = { ctl: new AbortController(), text: '', tools: [], plan: null };
        chatRuns.set(acct.uid, run);
        sync(acct.uid, 'chat');
        emit(acct.uid, { type: 'chat_start' });

        // Work, not a question: the plan is on screen in a second or two, without
        // a model turn deciding whether to plan (it tended to just do the work).
        if (process.env.ARGUS_QUICK_PLAN !== '0' && !focus && core.jobShaped(text)) {
            try {
                const p = await makePlan(acct, text, attached ? transcript(attached.messages, { maxChars: 5000 }) : '');
                if (keepGoing) p.persist = true;
                if (!run.ctl.signal.aborted && core.planWorthShowing(p, st.rules)) {
                    const plan = { id: store.newId(5), title: p.title, short: p.short, goal: text, steps: p.steps, ...(p.schedule ? { schedule: p.schedule } : {}), ...(keepGoing ? { persist: true } : {}), ...(attached ? { conversationId: attached.id } : {}) };
                    chatRuns.delete(acct.uid);
                    const msg = store.addChat(acct, { r: 'it', t: core.planSentence(plan, st.rules), plan });
                    await startFromChat(acct, msg);
                    emit(acct.uid, { type: 'chat_done', message: { ...msg, plan: planView(acct, msg.plan) } });
                    sync(acct.uid, 'chat');
                    return;
                }
            } catch (e) { log.warn(`[Argus] quick plan failed, answering in chat instead: ${e.message}`); }
        }

        const al = core.allowance({ rules: st.rules, access: st.access, stepKind: null });
        const name = st.name || st.username || 'the user';
        const jobs = [...acct.jobs.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        const system = `${core.persona({ name, voice: st.prefs.voice, notes: st.notes })}\n\n${core.chatBrief({ name, jobs, rules: st.rules, al, schedules: st.schedules.map(x => ({ ...x, lastState: lastStateOf(acct, x) })) })}`;
        const history = st.chat.slice(-15, -1).map(m => ({
            role: m.r === 'me' ? 'user' : 'assistant',
            content: core.clip(`${m.t || ''}${m.plan ? `\n[You showed a plan: "${m.plan.title}" — ${m.plan.on ? 'the user started it' : m.plan.dropped ? 'the user discarded it' : 'waiting for the user to press Start'}]` : ''}`, 3000) || '(no text)',
        }));
        // Roles must alternate for strict templates.
        const turns = [];
        for (const m of history) { if (turns.length && turns[turns.length - 1].role === m.role) turns[turns.length - 1].content += `\n\n${m.content}`; else turns.push({ ...m }); }
        if (turns.length && turns[0].role === 'assistant') turns.shift();
        if (turns.length && turns[turns.length - 1].role === 'user') turns.pop();
        const focusNote = focus && focus.id
            ? `\n\n[${focus.named ? 'The user wrote this on the page of' : 'This reads as being about'} the existing ${focus.kind === 'schedule' ? 'automation' : 'task'} "${core.clip(focus.title || '', 120)}" (id ${focus.id}). Start with tasks(action="read", id="${focus.id}"), then do what was asked to THAT ${focus.kind === 'schedule' ? 'automation' : 'task'} with the tasks tool. Do not plan a new task for it.${focus.named ? '' : ' If the user clearly means something else, follow the user.'}]`
            : focus ? '\n\n[This reads as being about an automation or task that already exists: call tasks(action="list") to find it, then work on it with the tasks tool. Do not plan a new task for it.]' : '';
        const ask = attached
            ? `${text}${focusNote}\n\n[The user attached their chat "${attached.title}" (id ${attached.id}). Its latest messages, newest last — call chats with action "read" and this id for more:]\n${transcript(attached.messages, { maxChars: 9000 })}`
            : `${text}${focusNote}`;
        const argus = {
            mode: 'chat', al, label: 'Argus tasks', uid: acct.uid, persist: keepGoing,
            force: ['tasks', 'plan_job', 'job_result', ...(al.chats !== 'off' ? ['chats'] : [])],
            setPlan: (p) => { run.plan = p; },
            attached: attached ? { conversationId: attached.id, title: attached.title } : null,
        };
        const r = await runTurn(acct, {
            messages: [{ role: 'system', content: system }, ...turns, { role: 'user', content: ask }],
            bucket: 'argus-chat', fileKey: 'chat', argus, signal: run.ctl.signal, timeoutMs: CHAT_TIMEOUT_MS,
            model: st.prefs.model || '', effort: st.prefs.effort || '',
            onText: (t, replace) => { if (replace) { run.text = t; emit(acct.uid, { type: 'chat_rewind', text: t }); } else { run.text += t; emit(acct.uid, { type: 'chat_delta', t }); } },
            onTool: (tool) => { const i = run.tools.findIndex(x => x.id === tool.id); if (i >= 0) run.tools[i] = tool; else run.tools.push(tool); emit(acct.uid, { type: 'chat_tool', tool }); },
        });
        chatRuns.delete(acct.uid);
        let t = r.answer || r.content;
        let error = false;
        if (!t && run.plan) t = 'Here is the plan.';
        if (!t) { error = true; t = r.aborted ? 'Stopped.' : r.error ? `That did not work: ${r.error}` : 'No answer came back. Try again.'; }
        const msg = store.addChat(acct, {
            r: 'it', t, ...(r.chips.length ? { chips: r.chips.slice(-24) } : {}), ...(run.plan ? { plan: run.plan } : {}), ...(error && !r.aborted ? { error: true } : {}),
        });
        if (run.plan && !r.aborted) await startFromChat(acct, msg);
        emit(acct.uid, { type: 'chat_done', message: { ...msg, ...(msg.plan ? { plan: planView(acct, msg.plan) } : {}) } });
        sync(acct.uid, 'chat');
    }

    async function startPlan(acct, msg) {
        const p = msg.plan;
        const st = acct.state;
        const context = p.conversationId ? await conversationOf(acct, p.conversationId).then(c => (c ? { title: c.title, text: transcript(c.messages, { maxChars: 7000 }) } : null)).catch(() => null) : null;
        let schedule = null;
        if (p.schedule) {
            schedule = { id: store.newId(5), text: p.goal || p.title, ...p.schedule, on: true, auto: false, createdAt: Date.now(), plan: { title: p.title, short: p.short, steps: p.steps } };
            st.schedules.push(schedule);
            addLog(acct, `New schedule: ${p.title} (${core.scheduleWords(schedule)})`, 'you');
        }
        const job = newJob(acct, {
            goal: p.goal || p.title, plan: p, context: context ? context.text : '',
            source: { type: context ? 'chat' : 'argus', ...(context ? { conversationId: p.conversationId, conversationTitle: context.title } : {}), ...(schedule ? { scheduleId: schedule.id } : {}) },
            why: schedule ? 'First run of a new schedule you set up.' : 'You gave Argus this task.', bucket: schedule ? `argus-s-${schedule.id}` : null,
            persist: !!p.persist,
        });
        if (schedule) { schedule.lastJobId = job.id; schedule.lastRunAt = Date.now(); }
        p.on = job.id; if (schedule) p.scheduleId = schedule.id;
        store.saveState(acct, { now: true });
        addLog(acct, `Took on: ${job.title}`, 'you', job);
        start(acct, job);
        sync(acct.uid, 'chat', 'jobs', 'schedules');
        return { job, schedule };
    }

    // ── accounts ──────────────────────────────────────────────────────────
    async function accountOf(req) {
        const uid = req.userId || (req.apiKeyData && req.apiKeyData.id);
        if (!uid) { const e = new Error('Sign in to use Argus.'); e.status = 401; throw e; }
        const username = (req.user && req.user.username) || (req.apiKeyData && req.apiKeyData.name) || '';
        const acct = await store.load(uid, { username });
        const owner = (req.user && req.user.id) || (req.apiKeyData && req.apiKeyData.id) || uid;
        if (acct.state.convOwner !== owner) { acct.state.convOwner = owner; store.saveState(acct); }
        if (!acct.state.imported) await importAutomations(acct).catch(e => log.warn(`[Argus] automations not carried over: ${e.message}`));
        else if ((acct.state.importVersion || 1) < 2) await repairImported(acct).catch(e => log.warn(`[Argus] carried-over schedules not repaired: ${e.message}`));
        else if (acct.state.importVersion < IMPORT_VERSION) await refreshCarried(acct).catch(e => log.warn(`[Argus] carried-over details not refreshed: ${e.message}`));
        return acct;
    }

    /** The account's old automations, as they stand in their file (which is left as it is). */
    async function automationsOf(acct) {
        let list = [];
        try { list = JSON.parse(await fsp.readFile(path.join(dataDir, 'workflows.json'), 'utf8')); } catch (_) { list = []; }
        return (Array.isArray(list) ? list : []).filter(w => w && !w.archived && String(w.userId || '') === String(acct.uid));
    }
    /** What a carried-over automation gives its schedule (never the time, the switch or the approvals the person set). */
    function carryOver(s, c) {
        s.wf = c.wf;
        // detailsAuto: written by the carry-over and not touched since (so a better wording may replace them).
        if (c.details) { s.details = c.details; s.detailsAuto = true; }
        if (c.template) s.template = c.template;
        if (c.output) s.output = c.output;
        if (c.asMessage) s.asMessage = true;
        if (c.tools.length) s.tools = c.tools;
    }
    function keepConnections(st, c) {
        if (c.telegram && !st.telegram.botToken) st.telegram = { botToken: c.telegram.botToken, chatId: c.telegram.chatId };
        if (c.slack && !st.slack.webhookUrl) st.slack = { webhookUrl: c.slack.webhookUrl };
    }

    /**
     * Once per account: the old automations become paused schedules.
     * What an automation did stood in its steps, so those are read: where it
     * looked, what its model was told, the design it used, what it made.
     */
    async function importAutomations(acct) {
        const st = acct.state;
        st.imported = true;
        st.importVersion = IMPORT_VERSION;
        let n = 0;
        for (const w of await automationsOf(acct)) {
            let c;
            try { c = automations.convert(w); } catch (e) { log.warn(`[Argus] automation "${w.name}" could not be read: ${e.message}`); continue; }
            const s = { id: store.newId(5), text: core.clip(c.text, 400), time: c.time, days: c.days, every: c.every, on: false, auto: false, createdAt: Date.now(), from: 'automation' };
            carryOver(s, c);
            st.schedules.push(s);
            keepConnections(st, c);
            n++;
        }
        if (n) store.addLog(acct, { t: `Carried over ${n} automation${n === 1 ? '' : 's'} as paused schedules, with what each one did. Switch one on to use it.`, w: 'told' });
        await store.saveState(acct, { now: true });
        return n;
    }

    /**
     * Accounts carried over by the first version got only each automation's
     * one-line description — cut short by the old builder ("…from these sites.
     * https") — and none of its steps. Their schedules get the rest now.
     */
    async function repairImported(acct) {
        const st = acct.state;
        st.importVersion = IMPORT_VERSION;
        const mine = await automationsOf(acct);
        const used = new Set(st.schedules.map(s => s.wf).filter(Boolean));
        const done = [];
        for (const s of st.schedules) {
            if (s.from !== 'automation' || s.wf) continue;
            const open = mine.filter(w => !used.has(String(w.id)));
            // Found by the line the first carry-over wrote; a line the person changed, by its time.
            let w = open.find(x => automations.legacyText(x) === s.text) || null;
            let c = null;
            if (!w) {
                const fits = open.map(x => { try { return [x, automations.convert(x)]; } catch (_) { return null; } })
                    .filter(v => v && v[1].timed && v[1].time === s.time && (v[1].every || 0) === (s.every || 0));
                if (fits.length === 1) [w, c] = fits[0];
            }
            if (!w) continue;
            try { c = c || automations.convert(w); } catch (e) { log.warn(`[Argus] automation "${w.name}" could not be read: ${e.message}`); continue; }
            used.add(String(w.id));
            const untouched = s.text === automations.legacyText(w);
            const had = { details: s.details, template: s.template, output: s.output };
            carryOver(s, c);
            // What the person wrote there since stays theirs.
            if (had.details) { s.details = had.details; delete s.detailsAuto; }
            if (had.template) s.template = had.template;
            if (had.output) s.output = had.output;
            if (untouched) s.text = core.clip(c.text, 400);
            delete s.plan;
            keepConnections(st, c);
            done.push(s);
            // Its runs that are still open were planned on the short line: they get the details too.
            for (const job of acct.jobs.values()) {
                if (!job.source || job.source.scheduleId !== s.id || job.status === 'done') continue;
                job.brief = core.cleanDetails(s.details || '');
                if (untouched) job.goal = s.text;
                if (s.asMessage) job.asMessage = true;
                if (s.tools) job.tools = s.tools.slice(0, 12);
                if (!job.steps.some(x => x.status === 'done')) job.replan = true;
                if (job.status === 'stuck' && job.at < job.steps.length) job.stuck = 'This task was started before the details of its automation were carried over. They are here now: press Retry step.';
                store.saveJob(acct, job);
            }
        }
        if (done.length) {
            const what = done.some(s => s.template) ? 'where it looked, its instructions and its design template' : 'where it looked and its instructions';
            store.addLog(acct, { t: `Restored what ${done.length === 1 ? 'a carried-over automation' : `${done.length} carried-over automations`} did (${what}). The first carry-over had kept only a one-line description.`, w: 'told' });
            log.log(`[Argus] ${acct.state.username || acct.uid}: ${done.length} carried-over schedule(s) got the details of their automations`);
        }
        await store.saveState(acct, { now: true });
        return done.length;
    }

    /**
     * The details of a carried-over schedule are written by automationImport.
     * When that wording improves, schedules whose details nobody has changed
     * get it; what the person wrote, or added from a blocked task, stays.
     */
    async function refreshCarried(acct) {
        const st = acct.state;
        st.importVersion = IMPORT_VERSION;
        const mine = new Map((await automationsOf(acct)).map(w => [String(w.id), w]));
        let n = 0;
        for (const s of st.schedules) {
            if (!s.wf || !s.details || !mine.has(String(s.wf))) continue;
            // Before the mark existed: carried-over details still begin the way they were written.
            const auto = s.detailsAuto === true || (s.detailsAuto === undefined && /^Carried over from the automation “/.test(s.details));
            if (!auto) continue;
            let c;
            try { c = automations.convert(mine.get(String(s.wf))); } catch (_) { continue; }
            if (!c.details) continue;
            const at = s.details.indexOf('\n\nADDED ');
            const next = core.cleanDetails(at >= 0 ? `${c.details}${s.details.slice(at)}` : c.details);
            s.detailsAuto = true;
            if (c.tools.length) s.tools = c.tools;
            if (next === s.details) continue;
            s.details = next;
            delete s.plan;
            n++;
            for (const job of acct.jobs.values()) {
                if (!job.source || job.source.scheduleId !== s.id || job.status === 'done') continue;
                job.brief = s.details;
                if (!job.steps.some(x => x.status === 'done')) job.replan = true;
                store.saveJob(acct, job);
            }
        }
        if (n) log.log(`[Argus] ${st.username || acct.uid}: the details of ${n} carried-over schedule(s) were written again`);
        await store.saveState(acct, { now: true });
        return n;
    }

    // ── Argus's own tools ─────────────────────────────────────────────────
    const A = ctx => (ctx && ctx._req && ctx._req.argus) || null;
    let changeSchedule = () => { throw new Error('Argus is still starting.'); };   // set with the routes
    const acctOfCtx = async (ctx) => { const a = A(ctx); return a ? store.load(a.uid) : null; };

    function registerTools(tools) {
        tools.registerTool({
            name: 'chats',
            build(ctx) {
                const a = A(ctx);
                if (!a || a.al.chats === 'off') return null;
                return {
                    type: 'function',
                    function: {
                        name: 'chats',
                        description: 'Look into the user\'s saved chats: list the recent ones, search all of them for words, or read one. Use it whenever the request refers to something said in a chat.\n\n'
                            + 'action "list" = the most recent chats (id, title, date). action "search" + query = chats whose title or messages contain the words, with the matching lines. action "read" + id (or title) = that chat\'s messages, newest last; "last" = how many messages (default 30).',
                        parameters: {
                            type: 'object',
                            properties: {
                                action: { type: 'string', enum: ['list', 'search', 'read'], description: 'list, search or read.' },
                                query: { type: 'string', description: 'Words to look for (search).' },
                                id: { type: 'string', description: 'The chat\'s id (read).' },
                                title: { type: 'string', description: 'The chat\'s title, when the id is not known (read).' },
                                last: { type: 'number', description: 'How many of the latest messages to read. Default 30.' },
                            },
                            required: ['action'],
                        },
                    },
                };
            },
            async execute(args, ctx) {
                const acct = await acctOfCtx(ctx);
                if (!acct) return { error: 'chats is only available to Argus.' };
                if (acct.state.access.chats === 'off') return { success: false, error: 'Reading chats is switched off in Connections.' };
                const owner = convOwnerOf(acct);
                const action = String((args && args.action) || (args && args.query ? 'search' : args && (args.id || args.title) ? 'read' : 'list')).toLowerCase();
                let index = [];
                try { index = (await loadConversationsIndex(owner)) || []; } catch (e) { return { success: false, error: `The chats could not be listed: ${e.message}` }; }
                index = index.filter(c => c && c.id).sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
                const row = c => ({ id: c.id, title: c.title || 'Untitled chat', updated: c.updatedAt || c.createdAt || null, messages: c.messageCount });
                if (action === 'list') return { success: true, total: index.length, chats: index.slice(0, 40).map(row) };
                if (action === 'search') {
                    const words = String((args && args.query) || '').toLowerCase().split(/\s+/).filter(w => w.length > 1).slice(0, 8);
                    if (!words.length) return { success: false, error: 'search needs a query.' };
                    const hits = [];
                    for (const c of index.slice(0, 200)) {
                        const titleHit = words.every(w => String(c.title || '').toLowerCase().includes(w));
                        let lines = [];
                        try {
                            const msgs = await loadConversationMessages(owner, c.id);
                            for (const m of msgs) {
                                const t = messageText(m); const low = t.toLowerCase();
                                if (!words.every(w => low.includes(w))) continue;
                                const at = Math.max(0, low.indexOf(words[0]) - 120);
                                lines.push(`${m.role === 'user' ? 'User' : 'Assistant'}: …${t.slice(at, at + 320).replace(/\s+/g, ' ')}…`);
                                if (lines.length >= 3) break;
                            }
                        } catch (_) { lines = []; }
                        if (titleHit || lines.length) hits.push({ ...row(c), matches: lines });
                        if (hits.length >= 12) break;
                    }
                    return { success: true, query: words.join(' '), found: hits.length, chats: hits, ...(hits.length ? {} : { note: 'No chat contains all of these words. Try fewer or other words, or list the chats.' }) };
                }
                // read
                let c = args && args.id ? index.find(x => x.id === String(args.id).trim()) : null;
                if (!c && args && (args.title || args.id)) {
                    const want = String(args.title || args.id).toLowerCase().trim();
                    const named = index.filter(x => String(x.title || '').toLowerCase().includes(want));
                    if (named.length > 1 && !named.some(x => String(x.title || '').toLowerCase() === want)) return { success: false, error: 'More than one chat has that in its title.', chats: named.slice(0, 8).map(row) };
                    c = named.find(x => String(x.title || '').toLowerCase() === want) || named[0] || null;
                }
                if (!c && ctx._req.argus.attached) c = index.find(x => x.id === ctx._req.argus.attached.conversationId) || null;
                if (!c) return { success: false, error: 'No such chat. Call chats with action "list" or "search" first and use the id it gives.', recent: index.slice(0, 8).map(row) };
                const msgs = (await loadConversationMessages(owner, c.id).catch(() => [])).filter(m => m && (m.role === 'user' || m.role === 'assistant') && !m.isError);
                const last = Math.max(1, Math.min(parseInt(args && args.last, 10) || 30, 200));
                const budget = Math.max(6000, Math.min((ctx && ctx.resultBudgetChars) || 14000, 40000));
                const per = Math.max(600, Math.floor(budget / Math.min(last, Math.max(1, msgs.length))));
                return { success: true, ...row(c), totalMessages: msgs.length, shown: Math.min(last, msgs.length), transcript: transcript(msgs.slice(-last), { maxChars: budget, perMessage: Math.min(per, 4000) }) };
            },
        });

        tools.registerTool({
            name: 'plan_job',
            build(ctx) {
                const a = A(ctx);
                if (!a || a.mode !== 'chat') return null;
                return {
                    type: 'function',
                    function: {
                        name: 'plan_job',
                        description: 'Turn what the user wants done into a task plan they can start: for work with several stages, work that takes minutes, anything that needs their approval, and anything to repeat on a schedule.\n\n'
                            + 'Pass the whole request in "request", with every detail the task needs (names, links, amounts, where the result goes, how often). The plan is shown with Start and Discard buttons. Do not do the work yourself after calling this.',
                        parameters: {
                            type: 'object',
                            properties: {
                                request: { type: 'string', description: 'The task in full, in the user\'s words plus the details from this conversation.' },
                                chat_id: { type: 'string', description: 'Id of the user\'s chat the task is about, when there is one.' },
                            },
                            required: ['request'],
                        },
                    },
                };
            },
            async execute(args, ctx) {
                const a = A(ctx);
                const acct = await acctOfCtx(ctx);
                if (!a || !acct || a.mode !== 'chat') return { error: 'plan_job is only available in the chat with Argus.' };
                const request = String((args && (args.request || args.task || args.goal)) || '').trim();
                if (request.length < 8) return { success: false, error: 'request is empty — say what the task is.' };
                let conversationId = args && args.chat_id ? String(args.chat_id) : (a.attached && a.attached.conversationId) || null;
                let context = '';
                if (conversationId) {
                    const c = await conversationOf(acct, conversationId).catch(() => null);
                    if (c) context = transcript(c.messages, { maxChars: 5000 }); else conversationId = null;
                }
                const p = await makePlan(acct, request, context);
                const keep = !!a.persist || core.wantsPersist(request);
                const plan = { id: store.newId(5), title: p.title, short: p.short, goal: request, steps: p.steps, ...(p.schedule ? { schedule: p.schedule } : {}), ...(keep ? { persist: true } : {}), ...(conversationId ? { conversationId } : {}) };
                a.setPlan(plan);
                const asks = plan.steps.filter(s => core.needsApproval({ ...s, status: 'todo' }, acct.state.rules)).length;
                return {
                    success: true, shownToUser: true, title: plan.title, steps: plan.steps.map(s => s.t), approvalsNeeded: asks,
                    ...(plan.schedule ? { schedule: core.scheduleWords(plan.schedule) } : {}),
                    note: 'The plan is on screen with Start and Discard buttons. Reply with ONE short sentence (for example how often it will ask for approval). Do not list the steps and do not start the work.',
                };
            },
        });

        // The automations and tasks that already exist, for Argus to look at and
        // put right when the user asks in words ("fix the news report task").
        tools.registerTool({
            name: 'tasks',
            build(ctx) {
                const a = A(ctx);
                if (!a || a.mode !== 'chat') return null;
                return {
                    type: 'function',
                    function: {
                        name: 'tasks',
                        description: 'Look at, change, test and unblock the user\'s EXISTING Argus automations (tasks that repeat on a schedule) and tasks. Use it whenever the user talks about one that is already there: fix it, change what it does or when it runs, pause it, run it now, find out why it is blocked.\n\naction "list": every automation and the recent tasks with ids and state. "read" (id): an automation\'s task line, details (its full instructions), schedule, steps and last runs with what blocked them; or a task\'s steps and outcomes. "change" (id of an automation): set any of text, details (whole new text), edits [{find, replace}] inside the details, append (added to the details), time "HH:MM", days [0-6, 0 = Sunday], every (minutes, 0 = once a day), on, auto (run without asking), output_name, formats ["pdf","html"]. "run" (id of an automation): start one run now, the way to test a change. "retry" (id of a blocked task): run its blocked step again. "reply" (id of a blocked task, text): give it the answer it asked for and continue; keep true also adds the answer to its automation for later runs. "pause" / "resume" (id). Deleting is the user\'s: say where (Automations, the bin icon).',
                        parameters: {
                            type: 'object',
                            properties: {
                                action: { type: 'string', enum: ['list', 'read', 'change', 'run', 'retry', 'reply', 'pause', 'resume'] },
                                id: { type: 'string', description: 'Id of the automation or task (from list), or words from its name.' },
                                text: { type: 'string', description: 'change: the new one-line task. reply: the answer for the blocked task.' },
                                details: { type: 'string', description: 'change: the complete new details.' },
                                edits: { type: 'array', items: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } } }, description: 'change: exact pieces of the details to replace.' },
                                append: { type: 'string', description: 'change: text added at the end of the details.' },
                                time: { type: 'string' }, days: { type: 'array', items: { type: 'number' } }, every: { type: 'number' },
                                on: { type: 'boolean' }, auto: { type: 'boolean' }, keep: { type: 'boolean' },
                                output_name: { type: 'string' }, formats: { type: 'array', items: { type: 'string' } },
                            },
                            required: ['action'],
                        },
                    },
                };
            },
            async execute(args, ctx) {
                const acct = await acctOfCtx(ctx);
                if (!acct) return { error: 'tasks is only available to Argus.' };
                const st = acct.state;
                const a = args || {};
                const action = String(a.action || (a.id ? 'read' : 'list')).toLowerCase();
                const jobsByAge = [...acct.jobs.values()].sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));
                const schedLine = (s) => ({ id: s.id, kind: 'automation', task: core.clip(s.text, 160), runs: core.scheduleWords(s), on: !!s.on, asksFirst: !s.auto, ...(lastStateOf(acct, s) ? { lastRun: lastStateOf(acct, s) } : { lastRun: 'has not run yet' }) });
                const jobLine = (j) => ({ id: j.id, kind: 'task', title: core.clip(j.title, 120), status: core.STATUS_LABEL[j.status] || j.status, ...(j.source && j.source.scheduleId ? { ofAutomation: j.source.scheduleId } : {}), ...(j.status === 'stuck' && j.stuck ? { blockedBecause: core.clip(j.stuck, 300) } : {}) });
                const listing = () => ({ automations: st.schedules.map(schedLine), tasks: jobsByAge.slice(0, 14).map(jobLine) });
                if (action === 'list') return { success: true, ...listing() };
                const want = String(a.id || a.name || a.title || '').trim();
                const low = want.toLowerCase();
                const words = low.split(/\s+/).filter(w => w.length > 2);
                const fuzzy = (t) => { const x = String(t || '').toLowerCase(); return words.length ? words.filter(w => x.includes(w)).length / words.length : 0; };
                let sched = st.schedules.find(x => x.id === want) || null;
                let job = sched ? null : (acct.jobs.get(want) || null);
                if (!sched && !job && words.length) {
                    const sc = st.schedules.map(x => ({ x, f: fuzzy(`${x.text} ${(x.output && x.output.name) || ''}`) })).sort((p, q) => q.f - p.f)[0];
                    const jb = jobsByAge.map(x => ({ x, f: fuzzy(`${x.title} ${x.short || ''}`) })).sort((p, q) => q.f - p.f)[0];
                    const wantsJob = /^(retry|reply)$/.test(action);
                    if (!wantsJob && sc && sc.f >= 0.5 && (!jb || sc.f >= jb.f)) sched = sc.x;
                    else if (jb && jb.f >= 0.5) job = jb.x;
                    else if (sc && sc.f >= 0.5) sched = sc.x;
                }
                if (!sched && !job) return { success: false, error: want ? `Nothing here is called "${core.clip(want, 80)}". Use an id from this list.` : 'Say which one: pass an id from this list.', ...listing() };
                // A blocked run stands for its automation when the automation is what gets changed.
                if (job && !sched && /^(change|run|pause|resume)$/.test(action) && job.source && job.source.scheduleId) sched = st.schedules.find(x => x.id === job.source.scheduleId) || null;
                if (sched && !job && /^(retry|reply)$/.test(action)) job = jobsByAge.find(j => j.source && j.source.scheduleId === sched.id && j.status === 'stuck') || null;
                const budget = Math.max(4000, Math.min((ctx && ctx.resultBudgetChars) || 12000, 24000));
                const readSched = (s) => {
                    const runs = runsOf(acct, s, 5);
                    const lastJob = runs[0] ? acct.jobs.get(runs[0].id) : null;
                    return {
                        success: true, kind: 'automation', id: s.id, task: s.text, runs: core.scheduleWords(s), time: s.time, days: s.days, every: s.every || 0, on: !!s.on, asksFirst: !s.auto,
                        ...(s.details ? { details: core.clip(s.details, budget) } : { details: '(none: the one-line task is all it has)' }),
                        ...(s.template && s.template.code ? { designTemplate: `${s.template.name || 'template.html'} (${Math.round(s.template.code.length / 1024)} KB; its look is kept, changed only by the user)` } : {}),
                        ...(s.output && s.output.name ? { resultFile: `${s.output.name} as ${(s.output.formats || ['pdf']).join(' + ')}` } : {}),
                        ...(s.plan && Array.isArray(s.plan.steps) ? { steps: s.plan.steps.map((x, i) => `${i + 1}. ${x.t}`) } : { steps: '(planned at the next run)' }),
                        lastRuns: runs.map(r => ({ task: r.id, when: new Date(r.at).toISOString().slice(0, 16).replace('T', ' '), outcome: RUN_WORDS[r.state] || r.state, ...(r.note ? { note: r.note } : {}) })),
                        ...(lastJob ? { lastRunSteps: lastJob.steps.map((x, i) => ({ step: i + 1, text: core.clip(x.t, 140), status: x.status || 'todo', ...(x.note ? { outcome: core.clip(x.note, 300) } : {}), ...(x.error ? { error: core.clip(x.error, 300) } : {}) })) } : {}),
                        workFolder: `argus-s-${s.id} (kept between runs)`,
                        next: 'change what is wrong (action "change"), then action "run" to test it; job_result reads a run in full.',
                    };
                };
                const readJob = (j) => ({
                    success: true, kind: 'task', id: j.id, title: j.title, status: core.STATUS_LABEL[j.status] || j.status, asked: core.clip(j.goal, 800),
                    ...(j.source && j.source.scheduleId ? { ofAutomation: j.source.scheduleId } : {}),
                    ...(j.stuck ? { blockedBecause: j.stuck } : {}),
                    ...(j.suggest ? { ownDiagnosis: { cause: j.suggest.cause, suggested: j.suggest.action, text: j.suggest.text } } : {}),
                    steps: j.steps.map((x, i) => ({ step: i + 1, text: core.clip(x.t, 160), status: x.status || 'todo', ...(x.note ? { outcome: core.clip(x.note, 400) } : {}), ...(x.error ? { error: core.clip(x.error, 300) } : {}) })),
                    ...(j.status === 'stuck' ? { next: j.source && j.source.scheduleId ? 'A run of an automation: change the automation (action "change" with its id) and start a new run, or reply / retry this one.' : 'reply with what it needs (action "reply"), or retry.' } : {}),
                });
                try {
                    if (action === 'read') return sched ? readSched(sched) : readJob(job);
                    if (action === 'change') {
                        if (!sched) return { success: false, error: 'Only an automation can be changed this way. For a single task: reply (give it what it needs) or retry.', ...(job ? { task: jobLine(job) } : {}) };
                        const b = {};
                        if (typeof a.text === 'string' && a.text.trim()) b.text = a.text;
                        let details = typeof a.details === 'string' ? a.details : null;
                        const missed = [];
                        if (Array.isArray(a.edits) && a.edits.length) {
                            let d = details != null ? details : (sched.details || '');
                            for (const e of a.edits.slice(0, 20)) {
                                const find = String((e && e.find) || '');
                                if (!find) continue;
                                if (d.includes(find)) d = d.split(find).join(String((e && e.replace) || '')); else missed.push(core.clip(find, 80));
                            }
                            details = d;
                        }
                        if (typeof a.append === 'string' && a.append.trim()) details = `${details != null ? details : (sched.details || '')}\n\n${a.append.trim()}`.trim();
                        if (missed.length && details === (sched.details || '')) return { success: false, error: `These pieces are not in the details, so nothing was changed: ${missed.map(m => `"${m}"`).join(', ')}. Read the automation and copy the text exactly.` };
                        if (details != null) b.details = details;
                        for (const k of ['time', 'days', 'every', 'on', 'auto']) if (a[k] != null) b[k] = a[k];
                        if (a.output_name || a.formats) b.output = { name: a.output_name || (sched.output && sched.output.name) || '', formats: a.formats || (sched.output && sched.output.formats) || ['pdf'] };
                        if (!Object.keys(b).length) return { success: false, error: 'Nothing to change was given. Pass text, details, edits, append, time, days, every, on, auto, output_name or formats.' };
                        const before = { text: sched.text, details: sched.details || '', when: core.scheduleWords(sched), on: !!sched.on, auto: !!sched.auto };
                        changeSchedule(acct, sched, b);
                        const changed = [];
                        if (sched.text !== before.text) changed.push('task line');
                        if ((sched.details || '') !== before.details) changed.push(`details (${before.details.length} → ${(sched.details || '').length} characters)`);
                        if (core.scheduleWords(sched) !== before.when) changed.push(`schedule: ${core.scheduleWords(sched)}`);
                        if (!!sched.on !== before.on) changed.push(sched.on ? 'switched on' : 'paused');
                        if (!!sched.auto !== before.auto) changed.push(sched.auto ? 'runs without asking' : 'asks first');
                        if (b.output) changed.push('result file');
                        if (!changed.length) return { success: true, changed: [], note: 'It already was like that; nothing changed.' };
                        addLog(acct, `Argus changed the automation "${core.clip(sched.text, 80)}" as you asked: ${changed.join(', ')}`, 'told');
                        return { success: true, id: sched.id, changed, ...(missed.length ? { notFound: missed } : {}), next: 'Tell the user exactly what you changed (old wording → new). action "run" starts one run now as the test.' };
                    }
                    if (action === 'pause' || action === 'resume') {
                        if (sched) { changeSchedule(acct, sched, { on: action === 'resume' }); addLog(acct, `Argus ${action === 'resume' ? 'switched on' : 'paused'} the automation "${core.clip(sched.text, 80)}" as you asked`, 'told'); return { success: true, id: sched.id, on: !!sched.on }; }
                        if (job.status === 'done') return { success: false, error: 'That task is finished.' };
                        actions[action](acct, job); emitJob(acct, job);
                        return { success: true, id: job.id, status: core.STATUS_LABEL[job.status] || job.status };
                    }
                    if (action === 'run') {
                        if (!sched) return { success: false, error: 'Only an automation can be run again. For a blocked task use retry or reply.' };
                        const open = jobsByAge.find(j => j.source && j.source.scheduleId === sched.id && /^(work|wait|plan)$/.test(j.status));
                        if (open) return { success: false, error: `A run of it is still going (task ${open.id}).`, task: jobLine(open) };
                        const made = await runSchedule(acct, sched, { manual: true });
                        if (!made) return { success: false, error: 'It is already starting.' };
                        return { success: true, started: made.id, title: made.title, steps: made.steps.map((x, i) => `${i + 1}. ${x.t}`), note: `The run has started as task ${made.id}; it takes minutes and shows under Tasks. Tell the user it is running and stop here: do not wait for it.${sched.auto ? '' : ' Steps that need approval will ask the user first.'}` };
                    }
                    if (action === 'retry' || action === 'reply') {
                        if (!job) return { success: false, error: 'No blocked task was found for that. List the tasks first.' };
                        if (job.status !== 'stuck') return { success: false, error: `That task is not blocked (it is ${core.STATUS_LABEL[job.status] || job.status}).` };
                        if (action === 'reply') {
                            const text = String(a.text || '').trim();
                            if (text.length < 2) return { success: false, error: 'Pass text: what the task asked for.' };
                            actions.reply(acct, job, text, { keep: !!a.keep });
                        } else actions.retry(acct, job);
                        emitJob(acct, job);
                        return { success: true, id: job.id, status: core.STATUS_LABEL[job.status] || job.status, note: 'It is running again and shows under Tasks. Tell the user and stop here.' };
                    }
                    return { success: false, error: 'action must be list, read, change, run, retry, reply, pause or resume.' };
                } catch (e) {
                    return { success: false, error: e.message };
                }
            },
        });

        tools.registerTool({
            name: 'job_result',
            build(ctx) {
                if (!A(ctx)) return null;
                return {
                    type: 'function',
                    function: {
                        name: 'job_result',
                        description: 'Read what one of the user\'s Argus tasks did: every step with its outcome and the final result. Use it when the user asks about a task, or to build on an earlier task.\n\nPass the task id from the list of tasks, or a few words of its title.',
                        parameters: { type: 'object', properties: { job: { type: 'string', description: 'Task id, or words from its title.' } }, required: ['job'] },
                    },
                };
            },
            async execute(args, ctx) {
                const acct = await acctOfCtx(ctx);
                if (!acct) return { error: 'job_result is only available to Argus.' };
                const want = String((args && (args.job || args.id || args.title)) || '').trim().toLowerCase();
                const all = [...acct.jobs.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
                const job = acct.jobs.get(want) || all.find(j => `${j.title} ${j.short}`.toLowerCase().includes(want));
                if (!job) return { success: false, error: 'No such task.', jobs: all.slice(0, 12).map(j => ({ id: j.id, title: j.title, status: core.STATUS_LABEL[j.status] })) };
                const budget = Math.max(4000, Math.min((ctx && ctx.resultBudgetChars) || 12000, 30000));
                return {
                    success: true, id: job.id, title: job.title, status: core.STATUS_LABEL[job.status], asked: core.clip(job.goal, 600),
                    ...(job.stuck ? { blockedBecause: job.stuck } : {}),
                    steps: job.steps.map((s, i) => ({ step: i + 1, text: s.t, status: s.status || 'todo', ...(s.note ? { outcome: s.note } : {}), ...(s.error ? { error: s.error } : {}) })),
                    ...(job.result ? { result: core.clip(job.result, budget) } : {}),
                    files: (job.artifacts || []).map(f => f.name),
                };
            },
        });

        tools.registerTool({
            name: 'notify_user',
            build(ctx) {
                const a = A(ctx);
                if (!a || a.mode !== 'job' || typeof a.notify !== 'function') return null;
                return {
                    type: 'function',
                    function: {
                        name: 'notify_user',
                        description: 'Send the user a short message on their phone right now (Telegram or Slack, whichever they connected): only when the task says to tell them, or when something cannot wait for the end of the task.\n\n'
                            + 'The finished result of a task reaches the user by itself — do not repeat it with this. "file" may name one file under /workspace/artifacts to attach.',
                        parameters: {
                            type: 'object',
                            properties: {
                                message: { type: 'string', description: 'What to tell them, complete in itself, at most a few lines.' },
                                file: { type: 'string', description: 'Optional: name of a file in /workspace/artifacts to attach.' },
                            },
                            required: ['message'],
                        },
                    },
                };
            },
            async execute(args, ctx) {
                const a = A(ctx);
                if (!a || typeof a.notify !== 'function') return { error: 'notify_user is only available inside an Argus task.' };
                const message = String((args && (args.message || args.text)) || '').trim();
                if (message.length < 3) return { success: false, error: 'message is empty.' };
                const sent = await a.notify(core.clip(message, 3000), args && args.file ? path.basename(String(args.file)) : null);
                return sent.length ? { success: true, sentTo: sent } : { success: false, error: 'No message could be sent: no phone notification is connected, or the service refused it. Put it in your result instead.' };
            },
        });

        tools.registerTool({
            name: 'only_new',
            build(ctx) {
                const a = A(ctx);
                if (!a || a.mode !== 'job' || typeof a.onlyNew !== 'function') return null;
                return {
                    type: 'function',
                    function: {
                        name: 'only_new',
                        description: 'Of what you found, keep only the items no earlier run of this scheduled task has handled. Call it after reading the feeds or the data: with no arguments it takes every item those calls returned.\n\n'
                            + 'Use it whenever the task is about what is NEW since the last run (articles, commits, releases, listings). It gives back the new items (title, link, source, date) and keeps the whole list as a file for the later steps — never type the items out yourself. They count as handled once this run finishes; on the very first run everything is new. When nothing is new and the task has nothing else to report, begin your reply with "NOTHING NEW:".',
                        parameters: {
                            type: 'object',
                            properties: {
                                list: { type: 'string', description: 'A short name for this kind of item (articles, commits). Default "items".' },
                                items: { type: 'array', items: { type: 'string' }, description: 'Only when the items did not come from a feed or a data request of this step: their links or ids.' },
                            },
                        },
                    },
                };
            },
            async execute(args, ctx) {
                const a = A(ctx);
                if (!a || typeof a.onlyNew !== 'function') return { error: 'only_new is only available in a task that runs on a schedule.' };
                let items = args && (args.items ?? args.ids ?? args.links ?? args.urls);
                if (typeof items === 'string') { try { items = JSON.parse(items); } catch (_) { items = items.split(/[\s,]+/).filter(Boolean); } }
                const r = await a.onlyNew((args && (args.list || args.name)) || 'items', Array.isArray(items) ? items.slice(0, 2000) : null);
                if (r.empty) return { success: false, error: 'There is nothing to check yet: read the feeds or the data first (parse_rss, http_request), or pass the links or ids as "items".' };
                const total = r.fresh.length + r.known;
                const SHOW = 60;
                const shown = r.fresh.slice(0, SHOW).map(x => (x && typeof x === 'object' ? { title: x.title, link: x.link || undefined, id: x.link ? undefined : (x.id || undefined), source: x.source || undefined, date: x.date || undefined } : x));
                return {
                    success: true, newCount: r.fresh.length, handledBefore: r.known,
                    ...(r.first ? { firstRun: true } : {}),
                    new: shown,
                    ...(r.fresh.length > SHOW ? { notShown: r.fresh.length - SHOW } : {}),
                    ...(r.savedTo ? { savedTo: r.savedTo } : {}),
                    note: r.fresh.length
                        ? `${r.fresh.length} of ${total} ${r.fresh.length === 1 ? 'is' : 'are'} new${r.first ? ' (the first run: nothing was handled before)' : ''}. Work only with these.${r.savedTo ? ` The whole list, with each item's summary, is kept at ${r.savedTo} for you and the later steps: name that file in your result, do not copy the items anywhere.` : ''}`
                        : `Nothing is new: all ${total} were handled by an earlier run. If the task has nothing else to report, begin your reply with "NOTHING NEW:" and one sentence.`,
                };
            },
        });

        tools.registerTool({
            name: 'page_from_template',
            build(ctx) {
                const a = A(ctx);
                if (!a || a.mode !== 'job' || typeof a.page !== 'function') return null;
                return {
                    type: 'function',
                    function: {
                        name: 'page_from_template',
                        description: 'Build the finished document in the user\'s own design template: you send only the page BODY, the server puts it into the template, checks it, makes the PDF and hands the file over.\n\n'
                            + 'The template\'s <head>, fonts and CSS are kept as they are — never send them. body = the HTML that goes between <body> and </body>, with the structure and class names of the template body shown in your task and every sample text and [bracketed note] replaced. A body with a problem (a note left in, a tag not closed) comes back with what to put right.',
                        parameters: {
                            type: 'object',
                            properties: {
                                body: { type: 'string', description: 'The whole page body as HTML, starting with the template\'s outer element.' },
                                bodyFile: { type: 'string', description: 'Instead of body: a file under /workspace that holds it.' },
                                title: { type: 'string', description: 'Optional: the page title shown in a browser tab.' },
                            },
                        },
                    },
                };
            },
            async execute(args, ctx) {
                const a = A(ctx);
                if (!a || typeof a.page !== 'function') return { error: 'page_from_template is only available in a task that has a design template.' };
                try { return await a.page(args || {}); }
                catch (e) { return { success: false, error: `The page could not be built: ${e.message}` }; }
            },
        });

        tools.registerTool({
            name: 'add_step',
            build(ctx) {
                const a = A(ctx);
                if (!a || a.mode !== 'job' || typeof a.addStep !== 'function') return null;
                return {
                    type: 'function',
                    function: {
                        name: 'add_step',
                        description: 'Add one step to this task\'s plan, right after the step you are on: when the work turns out to need something that is not allowed in your step, or something the plan missed.\n\n'
                            + 'kind: look (find out), draft (write a file or report), code (run code), act (do something on a website through a browser), msg (send or post to someone else). The user is asked first where their rules say so. Then finish your own step.',
                        parameters: {
                            type: 'object',
                            properties: {
                                text: { type: 'string', description: 'The step, starting with a verb, at most 90 characters.' },
                                kind: { type: 'string', enum: core.KIND_KEYS, description: 'What kind of action it is.' },
                                ask: { type: 'string', description: 'For act and msg: the yes/no question to put to the user, with the concrete detail.' },
                            },
                            required: ['text', 'kind'],
                        },
                    },
                };
            },
            async execute(args, ctx) {
                const a = A(ctx);
                if (!a || typeof a.addStep !== 'function') return { error: 'add_step is only available inside an Argus task.' };
                const r = a.addStep({ text: args && (args.text || args.step), kind: args && args.kind, ask: args && args.ask });
                return r.ok ? { success: true, added: true, note: r.asks ? 'Added. The user will be asked before it runs. Finish your own step now.' : 'Added. It runs after your step. Finish your own step now.' } : { success: false, error: r.why };
            },
        });

        // In a NORMAL chat: hand the work to Argus (also reached without the model,
        // see handoffTurn, when the user says "send this to Argus").
        tools.registerTool({
            name: 'send_to_argus',
            build(ctx) {
                if (!ctx || !ctx._req || ctx._req.argus || ctx._req.delegate || ctx._req.sidecar) return null;
                if (!(ctx._req.userId || (ctx._req.apiKeyData && ctx._req.apiKeyData.id))) return null;
                return {
                    type: 'function',
                    function: {
                        name: 'send_to_argus',
                        description: 'Hand a task to Argus, this server\'s background agent: for anything to repeat or keep watching ("every morning", "tell me when", "monitor this page"), and for long work the user wants done in the background. Never suggest cron or a script instead.\n\n'
                            + 'Argus plans the task into steps, works on it with the same tools while the user keeps chatting, asks for approval where the user\'s rules say so, and can run it on a schedule. Pass the task in full in "task": what to do, the sources or links, how often and when, and where the result should go. The user sees a live card for it in this chat.',
                        parameters: {
                            type: 'object',
                            properties: { task: { type: 'string', description: 'The task in full, including any schedule ("every weekday at 8am") and the details from this chat that it needs.' } },
                            required: ['task'],
                        },
                    },
                };
            },
            async execute(args, ctx) {
                const req = ctx && ctx._req;
                if (!req || req.argus) return { error: 'send_to_argus is only available in a chat.' };
                const task = String((args && (args.task || args.description || args.request)) || '').trim();
                if (task.length < 8) return { success: false, error: 'task is empty — describe what Argus should do.' };
                try {
                    const acct = await accountOf(req);
                    const body = req.body || {};
                    const all = Array.isArray(body.messages) ? body.messages : [];
                    const conversationId = ctx.conversationId || null;
                    let title = '';
                    if (conversationId) { try { const idx = await loadConversationsIndex(convOwnerOf(acct)); title = ((idx || []).find(c => c && c.id === conversationId) || {}).title || ''; } catch (_) { /* untitled */ } }
                    const out = await takeFromChat(acct, { conversationId, title, messages: all, task });
                    return {
                        success: true, argusSpec: out.argusSpec, title: out.job.title, steps: out.job.steps.map(s => s.t),
                        ...(out.schedule ? { schedule: core.scheduleWords(out.schedule) } : {}),
                        note: 'Argus has it and has started. A live card for the task is shown to the user in this chat. Tell them in one sentence that it is with Argus; do not do the task yourself.',
                    };
                } catch (e) { return { success: false, error: `Argus could not take it: ${e.message}` }; }
            },
        });
    }

    // ── routes ────────────────────────────────────────────────────────────
    function registerRoutes(app, { requireAuth }) {
        const wrap = fn => async (req, res) => {
            try { const acct = await accountOf(req); await fn(req, res, acct); }
            catch (e) { if (!res.headersSent) res.status(e.status || 500).json({ error: e.status ? e.message : `Argus ran into a problem: ${e.message}` }); if (!e.status) log.error(`[Argus] ${req.method} ${req.path}: ${e.stack || e.message}`); }
        };
        const bad = (msg, status = 400) => { const e = new Error(msg); e.status = status; return e; };
        const jobOf = (acct, req) => { const j = acct.jobs.get(String(req.params.id)); if (!j) throw bad('This task is no longer here.', 404); return j; };

        app.get('/api/argus', requireAuth, wrap((req, res, acct) => res.json(snapshot(acct))));
        app.get('/api/argus/summary', requireAuth, wrap((req, res, acct) => res.json(summaryOf(acct))));
        app.get('/api/argus/events', requireAuth, wrap((req, res, acct) => {
            res.setHeader('Content-Type', 'text/event-stream');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            if (typeof res.flushHeaders === 'function') res.flushHeaders();
            if (!listeners.has(acct.uid)) listeners.set(acct.uid, new Set());
            listeners.get(acct.uid).add(res);
            try { res.write(`data: ${JSON.stringify({ type: 'hello' })}\n\n`); } catch (_) { /* gone */ }
            const keep = setInterval(() => { try { res.write(': keepalive\n\n'); } catch (_) { /* gone */ } }, 25000);
            req.on('close', () => { clearInterval(keep); const s = listeners.get(acct.uid); if (s) { s.delete(res); if (!s.size) listeners.delete(acct.uid); } });
        }));

        // jobs
        app.get('/api/argus/jobs/:id', requireAuth, wrap((req, res, acct) => res.json({ job: jobFull(acct, jobOf(acct, req)) })));
        app.post('/api/argus/jobs', requireAuth, wrap(async (req, res, acct) => {
            const goal = String((req.body && req.body.goal) || '').trim();
            if (goal.length < 4) throw bad('Say what the task is.');
            const given = req.body && req.body.plan;
            let context = '', source = { type: 'argus' };
            if (req.body && req.body.conversationId) {
                const c = await conversationOf(acct, req.body.conversationId);
                if (c) { context = transcript(c.messages, { maxChars: 7000 }); source = { type: 'chat', conversationId: c.id, conversationTitle: c.title }; }
            }
            let plan = null;
            if (given && Array.isArray(given.steps)) {
                const steps = core.cleanSteps(given.steps.map(s => ({ text: s.t || s.text, kind: s.k || s.kind, ask: s.ask })), core.MAX_JOB_STEPS);
                if (steps.length) plan = { title: core.cap(core.clip(String(given.title || goal), 90)), short: core.shortTitle(String(given.title || goal)), steps };
            }
            if (!plan) plan = await makePlan(acct, goal, context);
            const job = newJob(acct, { goal, plan, context, source, why: 'You added this task.', persist: !!(req.body && req.body.persist) || core.wantsPersist(goal) });
            addLog(acct, `Took on: ${job.title}`, 'you', job);
            if (req.body && req.body.start !== false) start(acct, job);
            sync(acct.uid, 'jobs');
            res.json({ job: jobLite(acct, job) });
        }));
        for (const act of ['approve', 'decline', 'pause', 'resume', 'retry', 'skip']) {
            app.post(`/api/argus/jobs/:id/${act}`, requireAuth, wrap((req, res, acct) => {
                const job = jobOf(acct, req);
                actions[act](acct, job);
                res.json({ job: jobLite(acct, job, { live: true }) });
            }));
        }
        // The fix Argus suggested for a blocked task: carry it out, or put it aside.
        app.post('/api/argus/jobs/:id/fix', requireAuth, wrap((req, res, acct) => {
            const job = jobOf(acct, req);
            if (!job.suggest) throw bad('There is no suggested fix for this task.', 409);
            if (req.body && req.body.apply === false) { delete job.suggest; store.saveJob(acct, job, { now: true }); emitJob(acct, job); }
            else if (!applyFix(acct, job, job.suggest, 'you')) throw bad('This suggestion cannot be applied by itself. Answer the question in the box instead.', 409);
            res.json({ job: jobLite(acct, job) });
        }));
        app.post('/api/argus/jobs/:id/reply', requireAuth, wrap((req, res, acct) => {
            const job = jobOf(acct, req);
            const b = req.body || {};
            if (job.status !== 'stuck') throw bad('This task is not waiting for an answer.');
            if (String(b.text || '').trim().length < 2) throw bad('Write what Argus needs to go on.');
            actions.reply(acct, job, b.text, { keep: !!b.keep });
            res.json({ job: jobLite(acct, job, { live: true }) });
        }));
        app.post('/api/argus/jobs/:id/persist', requireAuth, wrap((req, res, acct) => {
            const job = jobOf(acct, req);
            if (job.status === 'done') throw bad('This task is finished.');
            actions.persist(acct, job, !!(req.body && req.body.on));
            res.json({ job: jobLite(acct, job, { live: true }) });
        }));
        app.delete('/api/argus/jobs/:id', requireAuth, wrap(async (req, res, acct) => {
            const job = jobOf(acct, req);
            const was = job.status;
            await removeJob(acct, job);
            addLog(acct, `${was === 'done' ? 'Removed' : 'You ended'}: ${job.title}`, 'you');
            sync(acct.uid, 'jobs');
            res.json({ ok: true });
        }));
        app.delete('/api/argus/jobs', requireAuth, wrap(async (req, res, acct) => {
            const done = [...acct.jobs.values()].filter(j => j.status === 'done');
            for (const j of done) await removeJob(acct, j);
            if (done.length) addLog(acct, `Cleared ${done.length} finished task${done.length === 1 ? '' : 's'}`, 'you');
            sync(acct.uid, 'jobs');
            res.json({ removed: done.length });
        }));
        app.post('/api/argus/jobs/:id/steps', requireAuth, wrap((req, res, acct) => {
            const job = jobOf(acct, req);
            if (job.status === 'done') throw bad('This task is finished.');
            if (job.steps.length >= core.MAX_JOB_STEPS) throw bad(`A task has at most ${core.MAX_JOB_STEPS} steps.`);
            const [step] = core.cleanSteps([{ text: req.body && req.body.text, kind: req.body && req.body.kind }], 1);
            if (!step) throw bad('Write what the step should do.');
            job.steps.push({ ...step, status: 'todo', addedBy: 'you' });
            addLog(acct, `You added a step: ${step.t}`, 'you', job);
            store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs');
            res.json({ job: jobLite(acct, job, { live: true }) });
        }));
        const stepOf = (job, req) => {
            const i = parseInt(req.params.i, 10);
            const s = job.steps[i];
            if (!s) throw bad('No such step.', 404);
            if (i < job.at || (s.status && s.status !== 'todo') ) throw bad('This step has already started.');
            if (i === job.at && job.status === 'work' && active.has(job.id)) throw bad('This step is running.');
            return [s, i];
        };
        app.delete('/api/argus/jobs/:id/steps/:i', requireAuth, wrap((req, res, acct) => {
            const job = jobOf(acct, req);
            const [s, i] = stepOf(job, req);
            if (job.steps.length <= 1) throw bad('A task needs at least one step. End the task instead.');
            job.steps.splice(i, 1);
            addLog(acct, `You removed a step: ${s.t}`, 'you', job);
            store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs');
            // The step it was waiting on is gone: go on.
            if (job.status === 'you' && i === job.at) start(acct, job);
            res.json({ job: jobLite(acct, job, { live: true }) });
        }));
        app.post('/api/argus/jobs/:id/steps/:i/hold', requireAuth, wrap((req, res, acct) => {
            const job = jobOf(acct, req);
            const [s, i] = stepOf(job, req);
            s.hold = !!(req.body && req.body.hold);
            delete s.ok;
            store.saveJob(acct, job); emitJob(acct, job); sync(acct.uid, 'jobs');
            if (job.status === 'you' && i === job.at && !s.hold) { addLog(acct, `Approval removed: ${s.t}`, 'you', job); start(acct, job); }
            res.json({ job: jobLite(acct, job, { live: true }) });
        }));
        app.get('/api/argus/files/:key/:name', requireAuth, wrap(async (req, res, acct) => {
            const key = String(req.params.key);
            const job = key === 'chat' ? null : acct.jobs.get(key);
            if (key !== 'chat' && !job) throw bad('This file belongs to a task that is no longer here.', 404);
            const name = path.basename(String(req.params.name));
            const ws = await sandbox.ensureWorkspace(acct.uid, null, job ? job.bucket : 'argus-chat');
            const base = path.join(ws.localInContainer, 'artifacts');
            const file = path.join(base, name);
            if (!file.startsWith(base + path.sep)) throw bad('No such file.', 404);
            try { await fsp.access(file); } catch (_) { throw bad('This file is no longer in the task\'s folder.', 404); }
            const inline = /\.(png|jpe?g|gif|webp|avif|svg|pdf|txt|md|json|csv|html?)$/i.test(name) && !req.query.download;
            // Pages a model wrote open without access to this site.
            if (/\.(html?|svg)$/i.test(name)) res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-popups allow-forms');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            if (inline) { res.setHeader('Content-Disposition', `inline; filename="${name.replace(/"/g, '')}"`); res.sendFile(file); } else res.download(file, name);
        }));

        // rules, connections
        app.put('/api/argus/rules', requireAuth, wrap((req, res, acct) => {
            acct.state.rules = core.cleanRules(req.body || {}, acct.state.rules);
            store.saveState(acct);
            addLog(acct, 'You changed the permissions', 'you');
            // A job that was waiting for a rule that no longer asks goes on.
            for (const j of acct.jobs.values()) if (j.status === 'you' && !core.needsApproval(j.steps[j.at], acct.state.rules)) start(acct, j);
            sync(acct.uid, 'rules', 'jobs');
            res.json({ rules: acct.state.rules, willAsk: willAsk(acct) });
        }));
        app.put('/api/argus/access/:id', requireAuth, wrap((req, res, acct) => {
            const st = acct.state;
            const id = String(req.params.id);
            const view = accessView(st).find(a => a.id === id);
            if (!view) throw bad('No such connection.', 404);
            const f = (req.body && req.body.fields) || {};
            if (id === 'telegram') {
                if (typeof f.botToken === 'string' && f.botToken.trim()) st.telegram.botToken = f.botToken.trim();
                if (typeof f.chatId === 'string') st.telegram.chatId = f.chatId.trim();
            }
            if (id === 'slack' && typeof f.webhookUrl === 'string' && f.webhookUrl.trim()) {
                if (!/^https:\/\/hooks\.slack\.com\//.test(f.webhookUrl.trim())) throw bad('A Slack webhook address starts with https://hooks.slack.com/.');
                st.slack.webhookUrl = f.webhookUrl.trim();
            }
            const mode = req.body && req.body.mode;
            if (mode != null) {
                if (!view.modes.some(m => m[0] === mode)) throw bad('That setting does not exist for this connection.');
                if (id === 'telegram' && mode !== 'off' && !(st.telegram.botToken && st.telegram.chatId)) throw bad('Enter the bot token and the chat ID first.');
                if (id === 'slack' && mode !== 'off' && !st.slack.webhookUrl) throw bad('Enter the webhook address first.');
                if (st.access[id] !== mode) addLog(acct, `You changed access to ${view.label.toLowerCase()}: ${view.modes.find(m => m[0] === mode)[1]}`, 'you');
                st.access[id] = mode;
            }
            store.saveState(acct, { now: true });
            sync(acct.uid, 'access');
            res.json({ access: accessView(st) });
        }));
        app.post('/api/argus/access/:id/test', requireAuth, wrap(async (req, res, acct) => {
            const st = acct.state;
            const id = String(req.params.id);
            try {
                if (id === 'telegram') {
                    if (!(st.telegram.botToken && st.telegram.chatId)) throw new Error('Enter the bot token and the chat ID first.');
                    await tgCall(st, 'sendMessage', { chat_id: st.telegram.chatId, text: 'Argus is connected. Approval requests and results will arrive here.' });
                } else if (id === 'slack') {
                    if (!st.slack.webhookUrl) throw new Error('Enter the webhook address first.');
                    await axios.post(st.slack.webhookUrl, { text: 'Argus is connected. Results will arrive here.' }, { timeout: 20000 });
                } else throw new Error('This connection has no test.');
                res.json({ ok: true, message: 'Sent. Check that it arrived.' });
            } catch (e) { res.json({ ok: false, message: `It did not go through: ${telegramError(e)}` }); }
        }));

        // schedules
        const cleanSched = (b, base = {}) => {
            const s = core.cleanSchedule({ time: b.time != null ? b.time : base.time, days: b.days != null ? b.days : base.days, every: b.every != null ? b.every : base.every });
            const text = b.text != null ? core.clip(String(b.text).replace(/\s+/g, ' ').trim(), 400) : base.text;
            return { ...s, text };
        };
        /** A design template as it is kept: an HTML page with a body, or an error the person can act on. */
        const cleanTemplate = (t) => {
            const code = String((t && t.code) || '');
            if (!code.trim()) throw bad('The template is empty.');
            if (code.length > MAX_TEMPLATE_CHARS) throw bad(`The template is larger than ${Math.round(MAX_TEMPLATE_CHARS / 1024)} KB.`);
            if (!pageTemplate.inspect(code)) throw bad('This is not an HTML page with a <body>. A design template is a finished page whose look is kept.');
            return { name: core.clip(String((t && t.name) || 'template.html').replace(/[\\/]+/g, ' ').trim(), 120) || 'template.html', code };
        };
        const cleanOutput = (o) => {
            const name = core.clip(String((o && o.name) || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(), 80);
            const formats = (Array.isArray(o && o.formats) ? o.formats : []).map(f => String(f).toLowerCase()).filter(f => /^(pdf|html)$/.test(f));
            return name ? { name, formats: formats.length ? [...new Set(formats)] : ['pdf'] } : null;
        };
        app.post('/api/argus/schedules', requireAuth, wrap((req, res, acct) => {
            const b = req.body || {};
            const s = cleanSched({ ...b, days: b.days || [1, 2, 3, 4, 5] });
            if (!s.text || s.text.length < 4) throw bad('Say what the task is.');
            if (acct.state.schedules.length >= 60) throw bad('That is a lot of schedules. Remove one first.');
            const made = { id: store.newId(5), ...s, on: b.on !== false, auto: !!b.auto, createdAt: Date.now() };
            if (b.details) made.details = core.cleanDetails(b.details);
            if (b.template) made.template = cleanTemplate(b.template);
            acct.state.schedules.push(made);
            store.saveState(acct, { now: true });
            addLog(acct, `New schedule: ${made.text} (${core.scheduleWords(made)})`, 'you');
            sync(acct.uid, 'schedules');
            res.json({ schedules: acct.state.schedules.map(x => scheduleView(x, acct)) });
        }));
        changeSchedule = (acct, s, b) => {
            const c = cleanSched(b, s);
            if (b.text != null && c.text !== s.text) { if (!c.text || c.text.length < 4) throw bad('Say what the task is.'); delete s.plan; }
            Object.assign(s, c);
            // What the task is about changed: the next run is planned anew.
            if (b.details != null) {
                const d = core.cleanDetails(b.details);
                if (d !== (s.details || '')) { if (d) s.details = d; else delete s.details; delete s.detailsAuto; delete s.plan; }
            }
            if (b.template !== undefined) {
                if (b.template === null) { if (s.template) { delete s.template; delete s.plan; } } else { s.template = cleanTemplate(b.template); delete s.plan; }
            }
            if (b.output !== undefined) { const o = cleanOutput(b.output); if (o) s.output = o; else delete s.output; }
            if (b.on != null) { s.on = !!b.on; if (s.on) s.createdAt = Date.now(); }
            if (b.auto != null) s.auto = !!b.auto;
            if (b.replan) delete s.plan;
            store.saveState(acct, { now: true });
            sync(acct.uid, 'schedules');
            return s;
        };
        const schedOf = (acct, req) => { const s = acct.state.schedules.find(x => x.id === String(req.params.id)); if (!s) throw bad('This schedule is no longer here.', 404); return s; };
        app.put('/api/argus/schedules/:id', requireAuth, wrap((req, res, acct) => {
            const s = schedOf(acct, req);
            changeSchedule(acct, s, req.body || {});
            res.json({ schedules: acct.state.schedules.map(x => scheduleView(x, acct)) });
        }));
        // The design template itself, to look at or keep (the list carries only its name and size).
        app.get('/api/argus/schedules/:id/template', requireAuth, wrap((req, res, acct) => {
            const s = schedOf(acct, req);
            if (!s.template || !s.template.code) throw bad('This schedule has no design template.', 404);
            res.json({ name: s.template.name || 'template.html', code: s.template.code });
        }));
        app.delete('/api/argus/schedules/:id', requireAuth, wrap(async (req, res, acct) => {
            const s = schedOf(acct, req);
            acct.state.schedules = acct.state.schedules.filter(x => x !== s);
            fsp.rm(seenFile(acct, s.id), { force: true }).catch(() => {});
            store.saveState(acct, { now: true });
            addLog(acct, `You removed the schedule: ${s.text}`, 'you');
            // Its runs keep their results until they are removed; the shared folder goes with the last of them.
            const runs = [...acct.jobs.values()].filter(j => j.source && j.source.scheduleId === s.id);
            if (!runs.length) { try { await sandbox.deleteWorkspaceBucketByOwner(sandbox.workspaceOwnerDir(acct.uid), `argus-s-${s.id}`); } catch (_) { /* never made */ } }
            sync(acct.uid, 'schedules');
            res.json({ schedules: acct.state.schedules.map(x => scheduleView(x, acct)) });
        }));
        app.post('/api/argus/schedules/:id/run', requireAuth, wrap(async (req, res, acct) => {
            const s = schedOf(acct, req);
            const job = await runSchedule(acct, s, { manual: true });
            if (!job) throw bad('This schedule is already starting.', 409);
            res.json({ job: jobLite(acct, job) });
        }));

        // preferences
        app.put('/api/argus/prefs', requireAuth, wrap((req, res, acct) => {
            const b = req.body || {}; const st = acct.state; const p = st.prefs;
            if (typeof b.name === 'string') st.name = core.clip(b.name.replace(/\s+/g, ' ').trim(), 30);
            if (['brief', 'warm'].includes(b.voice)) p.voice = b.voice;
            if (['ask', 'done', 'all'].includes(b.ping)) p.ping = b.ping;
            if (/^\d{1,2}:\d{2}$/.test(b.quietFrom || '')) p.quietFrom = b.quietFrom;
            if (/^\d{1,2}:\d{2}$/.test(b.quietTo || '')) p.quietTo = b.quietTo;
            if (typeof b.model === 'string') p.model = b.model && modelNames().includes(b.model) ? b.model : '';
            if (['', 'off', 'low', 'medium', 'high', 'xhigh'].includes(b.effort)) p.effort = b.effort;
            if (['theme', 'argus'].includes(b.skin)) p.skin = b.skin;
            if (typeof b.repair === 'boolean') p.repair = b.repair;
            if (typeof b.repairAsk === 'boolean') p.repairAsk = b.repairAsk;
            store.saveState(acct);
            sync(acct.uid, 'prefs');
            res.json({ prefs: p, me: { name: st.name || st.username || 'there', username: st.username || '' } });
        }));

        // the chat with Argus
        app.post('/api/argus/chat', requireAuth, wrap((req, res, acct) => {
            const text = String((req.body && req.body.text) || '').trim();
            if (!text) throw bad('Write a message.');
            if (text.length > 20000) throw bad('That message is too long. Attach the chat or a file instead.');
            if (chatRuns.has(acct.uid)) return res.status(409).json({ busy: true, error: 'Argus is still answering.' });
            chatTurn(acct, text, req.body && req.body.conversationId ? String(req.body.conversationId) : null, { persist: !!(req.body && req.body.persist), about: (req.body && req.body.about) || null }).catch((e) => {
                chatRuns.delete(acct.uid);
                log.error(`[Argus] chat turn failed: ${e.stack || e.message}`);
                const msg = store.addChat(acct, { r: 'it', t: `That did not work: ${e.message}`, error: true });
                emit(acct.uid, { type: 'chat_done', message: msg });
            });
            res.status(202).json({ ok: true });
        }));
        app.post('/api/argus/chat/stop', requireAuth, wrap((req, res, acct) => { const run = chatRuns.get(acct.uid); if (run) run.ctl.abort(); res.json({ ok: true }); }));
        app.delete('/api/argus/chat', requireAuth, wrap((req, res, acct) => {
            const run = chatRuns.get(acct.uid); if (run) run.ctl.abort();
            acct.state.chat = [];
            store.saveState(acct, { now: true });
            sync(acct.uid, 'chat');
            res.json({ ok: true });
        }));
        const planMsg = (acct, req) => { const m = acct.state.chat.find(x => x.id === String(req.params.msgId) && x.plan); if (!m) throw bad('This plan is no longer here.', 404); return m; };
        app.post('/api/argus/plans/:msgId/start', requireAuth, wrap(async (req, res, acct) => {
            const m = planMsg(acct, req);
            if (m.plan.on && acct.jobs.has(m.plan.on)) return res.json({ job: jobLite(acct, acct.jobs.get(m.plan.on)) });
            if (m.plan.dropped) throw bad('This plan was discarded.');
            if (req.body && req.body.persist != null) { if (req.body.persist) m.plan.persist = true; else delete m.plan.persist; }
            const out = await startPlan(acct, m);
            res.json({ job: jobLite(acct, out.job), ...(out.schedule ? { schedule: scheduleView(out.schedule) } : {}) });
        }));
        app.post('/api/argus/plans/:msgId/discard', requireAuth, wrap((req, res, acct) => {
            const m = planMsg(acct, req);
            if (!m.plan.on) m.plan.dropped = true;
            store.saveState(acct);
            sync(acct.uid, 'chat');
            res.json({ ok: true });
        }));

        // from a normal chat
        app.post('/api/argus/send', requireAuth, wrap(async (req, res, acct) => {
            const b = req.body || {};
            const c = await conversationOf(acct, b.conversationId);
            if (!c) throw bad('This chat could not be found.', 404);
            let upto = null, picked = null;
            if (b.messageId) {
                const all = c.messages.filter(m => m && (m.role === 'user' || m.role === 'assistant') && !m.isError);
                const i = all.findIndex(m => m.id === String(b.messageId));
                if (i >= 0) { picked = all[i]; upto = i + 1; }
            }
            const list = c.messages.filter(m => m && (m.role === 'user' || m.role === 'assistant') && !m.isError);
            const out = await takeFromChat(acct, { conversationId: c.id, title: c.title, messages: upto == null ? list : list.slice(0, upto), task: String(b.text || '').trim(), picked });
            res.json({ job: jobLite(acct, out.job), argusSpec: out.argusSpec });
        }));
        app.get('/api/argus/chats', requireAuth, wrap(async (req, res, acct) => {
            if (acct.state.access.chats === 'off') return res.json({ chats: [], off: true });
            const q = String(req.query.q || '').toLowerCase().trim();
            let index = [];
            try { index = (await loadConversationsIndex(convOwnerOf(acct))) || []; } catch (_) { index = []; }
            const chats = index.filter(c => c && c.id && (!q || String(c.title || '').toLowerCase().includes(q)))
                .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0)).slice(0, 40)
                .map(c => ({ id: c.id, title: c.title || 'Untitled chat', updatedAt: c.updatedAt || c.createdAt || null, messageCount: c.messageCount || 0 }));
            res.json({ chats });
        }));

        app.delete('/api/argus', requireAuth, wrap(async (req, res, acct) => {
            for (const j of [...acct.jobs.values()]) await removeJob(acct, j);
            const run = chatRuns.get(acct.uid); if (run) run.ctl.abort();
            for (const s of acct.state.schedules) { try { await sandbox.deleteWorkspaceBucketByOwner(sandbox.workspaceOwnerDir(acct.uid), `argus-s-${s.id}`); } catch (_) { /* never made */ } }
            try { await sandbox.deleteWorkspaceBucketByOwner(sandbox.workspaceOwnerDir(acct.uid), 'argus-chat'); } catch (_) { /* never made */ }
            await store.erase(acct);
            // A fresh, empty account; the old automations are not carried over a second time.
            const fresh = await store.load(acct.uid, { username: acct.state.username });
            fresh.state.imported = true; fresh.state.convOwner = acct.state.convOwner;
            await store.saveState(fresh, { now: true });
            sync(acct.uid, 'jobs', 'rules', 'access', 'schedules', 'notes', 'log', 'prefs', 'chat', 'usage');
            res.json({ ok: true });
        }));
    }

    // ── start ─────────────────────────────────────────────────────────────
    let started = false;
    async function boot() {
        if (started) return;
        started = true;
        const accts = await store.loadAll().catch((e) => { log.warn(`[Argus] could not read saved state: ${e.message}`); return []; });
        let resumed = 0;
        for (const acct of accts) {
            for (const job of acct.jobs.values()) {
                job.live = null;
                // Cut off by the restart: the step starts again.
                for (const s of job.steps) if (s.status === 'run') { s.status = 'todo'; delete s.startedAt; }
                if (job.status === 'work' || job.status === 'wait') { job.status = 'wait'; job.wait = 'The server restarted. The step starts again in a moment.'; waiting.push(job.id); resumed++; store.saveJob(acct, job); }
            }
        }
        const jobs = accts.reduce((n, a) => n + a.jobs.size, 0);
        if (accts.length) log.log(`[Argus] ${accts.length} account(s), ${jobs} task(s)${resumed ? `, ${resumed} picking up where the restart cut them off` : ''}`);
        setInterval(() => tick().catch(e => log.warn(`[Argus] tick failed: ${e.message}`)), TICK_MS).unref();
        setInterval(() => telegramTick().catch(() => {}), 5000).unref();
    }

    return { registerRoutes, registerTools, boot, handoffTurn, chatNote, resultHookFor, store, _test: { runTurn, makePlan, takeFromChat, transcript, snapshot, jobLite, actions, newJob, start, advance, tick, runSchedule, importAutomations, repairImported, refreshCarried, onlyNew, commitSeen, keepReads, buildPage, designOf, deliverables, resultFiles, itemsOf, phoneText } };
}

module.exports = { create };
