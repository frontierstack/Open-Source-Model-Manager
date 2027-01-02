import { create } from 'zustand';

/**
 * Argus, the agent that works in the background: one store for the whole app.
 * The nav badge, the cards inside chats, the notices and the Argus view all
 * read it, and one event stream keeps it current.
 *
 * Server contract: GET /api/argus is the whole picture, /api/argus/events says
 * what changed. Nothing here is the source of truth; after a reconnect the
 * picture is fetched again.
 */

export const STATUS_LABEL = {
    plan: 'Not started', work: 'In progress', you: 'Needs approval', wait: 'Waiting',
    stuck: 'Blocked', done: 'Done', off: 'Paused',
};
export const KIND_LABEL = {
    look: 'Look things up', draft: 'Write files and reports', code: 'Run code',
    act: 'Act on websites', msg: 'Send messages',
};
export const isOpen = (j) => !!j && j.status !== 'done';
export const isLive = (j) => !!j && /^(work|wait|you|plan)$/.test(j.status);

const SKIN_KEY = 'argus-skin';
const PERSIST_KEY = 'argus-persist';
const readPersist = () => { try { return localStorage.getItem(PERSIST_KEY) === '1'; } catch (_) { return false; } };
const QUEUE_KEY = 'argus-chat-queue';
const readQueue = () => {
    try {
        const q = JSON.parse(sessionStorage.getItem(QUEUE_KEY) || '[]');
        return Array.isArray(q) ? q.filter(x => x && x.id && typeof x.text === 'string') : [];
    } catch (_) { return []; }
};
const readSkin = () => { try { return localStorage.getItem(SKIN_KEY) === 'argus' ? 'argus' : 'theme'; } catch (_) { return 'theme'; } };

export async function api(method, path, body) {
    const res = await fetch(`/api/argus${path}`, {
        method,
        credentials: 'include',
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* no body */ }
    if (!res.ok) {
        const err = new Error((data && data.error) || (res.status === 404 ? 'Argus is not available on this server yet.' : `That did not work (${res.status}).`));
        err.status = res.status;
        err.data = data;
        throw err;
    }
    return data || {};
}

const countsOf = (jobs) => ({
    approvals: jobs.filter(j => j.status === 'you').length,
    running: jobs.filter(j => j.status === 'work').length,
    waiting: jobs.filter(j => j.status === 'wait').length,
    stuck: jobs.filter(j => j.status === 'stuck').length,
});

export const useArgus = create((set, get) => ({
    // 'idle' | 'loading' | 'ready' | 'error'
    status: 'idle',
    error: '',
    snap: null,
    summary: { approvals: 0, running: 0, waiting: 0, stuck: 0 },
    skin: readSkin(),
    // The reply Argus is writing in its own chat: { text, tools }.
    live: null,
    // Jobs with everything in them, by id: { job, at }.
    full: {},
    // Where the view is.
    screen: 'overview',
    // Keep working until the task is really finished (remembered on this device).
    persist: readPersist(),
    jobId: null,
    // A text put into the chat box from elsewhere ("Ask about this job").
    draft: '',
    // Messages written while Argus was answering, sent one after the other:
    // { id, text, context?, persist?, about?, failed? }.
    queue: readQueue(),

    // Where a task page was opened from, and how far down that screen was:
    // Back returns there, not always to Tasks.
    from: null,
    go: (screen, jobId = null) => set((st) => {
        const next = { screen, jobId: screen === 'job' ? jobId : null };
        if (screen === 'job' && st.screen !== 'job') {
            let top = 0;
            try { const m = document.querySelector('.ag-app .ag-main'); top = m ? m.scrollTop : 0; } catch (_) { /* no page */ }
            next.from = { screen: st.screen, top };
        } else if (screen !== 'job') next.from = null;
        return next;
    }),
    back: () => set((st) => {
        const f = st.from || { screen: 'tasks', top: 0 };
        return { screen: f.screen, jobId: null, from: null, restoreTop: { top: f.top || 0, n: Date.now() } };
    }),
    restoreTop: null,
    setDraft: (draft) => set({ draft }),
    setPersistWanted: (on) => { try { localStorage.setItem(PERSIST_KEY, on ? '1' : '0'); } catch (_) { /* private mode */ } set({ persist: !!on }); },
}));

const patchSnap = (fn) => useArgus.setState((s) => (s.snap ? { snap: fn(s.snap) } : {}));

// ---- loading ---------------------------------------------------------------

let snapWanted = false;      // the view is open: keep the whole picture
let snapRun = null;
export function loadSnapshot() {
    if (snapRun) return snapRun;
    const first = !useArgus.getState().snap;
    if (first) useArgus.setState({ status: 'loading', error: '' });
    snapRun = api('GET', '')
        .then((snap) => {
            const jobs = Array.isArray(snap.jobs) ? snap.jobs : [];
            const skin = snap.prefs && snap.prefs.skin === 'argus' ? 'argus' : 'theme';
            try { localStorage.setItem(SKIN_KEY, skin); } catch (_) { /* private mode */ }
            useArgus.setState((s) => ({
                status: 'ready', error: '', skin,
                snap: { ...snap, jobs },
                summary: snap.summary || countsOf(jobs),
                // A reply that was being written when the page loaded.
                live: snap.chat && snap.chat.busy
                    ? { text: (snap.chat.live && snap.chat.live.text) || (s.live && s.live.text) || '', tools: (snap.chat.live && snap.chat.live.tools) || [] }
                    : null,
            }));
            pumpSoon();
        })
        .catch((e) => {
            useArgus.setState((s) => (s.snap ? {} : { status: 'error', error: e.message }));
        })
        .finally(() => { snapRun = null; });
    return snapRun;
}

export function loadSummary() {
    return api('GET', '/summary')
        .then((s) => useArgus.setState({ summary: { approvals: 0, running: 0, waiting: 0, stuck: 0, ...s } }))
        .catch(() => { /* the badge simply stays as it was */ });
}

export function loadJob(id) {
    return api('GET', `/jobs/${encodeURIComponent(id)}`).then(({ job }) => {
        if (job) useArgus.setState((s) => ({ full: { ...s.full, [job.id]: { job, at: Date.now() } } }));
        return job;
    }).catch((e) => {
        if (e.status === 404) useArgus.setState((s) => ({ full: { ...s.full, [id]: { job: null, gone: true, at: Date.now() } } }));
        throw e;
    });
}

let syncTimer = null;
function refreshSoon() {
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
        syncTimer = null;
        if (snapWanted) loadSnapshot(); else loadSummary();
    }, 150);
}

/** The Argus view is on screen: keep the full picture, and refresh it now. */
export function wantSnapshot(on) {
    snapWanted = !!on;
    if (on) loadSnapshot();
}

// ---- events ----------------------------------------------------------------

const noticeListeners = new Set();
/** Notices are for the person: "needs your approval", "finished". */
export function onNotice(fn) { noticeListeners.add(fn); return () => noticeListeners.delete(fn); }

function applyJob(job) {
    if (!job || !job.id) return;
    useArgus.setState((s) => {
        const out = {};
        if (s.snap) {
            const has = s.snap.jobs.some(j => j.id === job.id);
            const { live: _live, ...lite } = job;
            const jobs = has ? s.snap.jobs.map(j => (j.id === job.id ? { ...j, ...lite } : j)) : [lite, ...s.snap.jobs];
            out.snap = { ...s.snap, jobs };
            out.summary = countsOf(jobs);
        }
        const held = s.full[job.id];
        if (held && held.job) {
            // The full copy keeps its results; its steps take the new states.
            const steps = Array.isArray(job.steps)
                ? job.steps.map((st, i) => ({ ...(held.job.steps && held.job.steps[i] && held.job.steps[i].t === st.t ? held.job.steps[i] : {}), ...st }))
                : held.job.steps;
            out.full = { ...s.full, [job.id]: { ...held, job: { ...held.job, ...job, steps, live: job.live || null } } };
        }
        return out;
    });
    if (!useArgus.getState().snap) refreshSoon();
}

function handle(ev) {
    if (!ev || typeof ev !== 'object') return;
    switch (ev.type) {
        case 'hello': refreshSoon(); break;
        case 'sync': refreshSoon(); break;
        case 'job': applyJob(ev.job); break;
        case 'chat_start':
            useArgus.setState({ live: { text: '', tools: [] } });
            patchSnap(sn => ({ ...sn, chat: { ...(sn.chat || { messages: [] }), busy: true } }));
            break;
        case 'chat_delta':
            useArgus.setState((s) => ({ live: { text: ((s.live && s.live.text) || '') + String(ev.t || ''), tools: (s.live && s.live.tools) || [] } }));
            break;
        case 'chat_rewind':
            useArgus.setState((s) => ({ live: { text: String(ev.text || ''), tools: (s.live && s.live.tools) || [] } }));
            break;
        case 'chat_tool': {
            const tool = ev.tool;
            if (!tool || !tool.id) break;
            useArgus.setState((s) => {
                const tools = (s.live && s.live.tools) || [];
                const next = tools.some(t => t.id === tool.id) ? tools.map(t => (t.id === tool.id ? { ...t, ...tool } : t)) : [...tools, tool];
                return { live: { text: (s.live && s.live.text) || '', tools: next } };
            });
            break;
        }
        case 'chat_done':
            useArgus.setState({ live: null });
            patchSnap(sn => {
                const chat = sn.chat || { messages: [] };
                const msg = ev.message;
                const messages = msg && msg.id
                    ? (chat.messages.some(m => m.id === msg.id) ? chat.messages.map(m => (m.id === msg.id ? msg : m)) : [...chat.messages, msg])
                    : chat.messages;
                return { ...sn, chat: { ...chat, messages, busy: false, live: undefined } };
            });
            pumpSoon(250);
            break;
        case 'notice':
            noticeListeners.forEach((fn) => { try { fn(ev); } catch (_) { /* a listener's own problem */ } });
            refreshSoon();
            break;
        default: break;
    }
}

let source = null;
let retry = null;
let wait = 1000;
let poll = null;
let started = false;
let bound = false;

function connect() {
    if (source || typeof EventSource === 'undefined') return;
    let es;
    try { es = new EventSource('/api/argus/events', { withCredentials: true }); } catch (_) { return; }
    source = es;
    es.onopen = () => { wait = 1000; };
    es.onmessage = (m) => { try { handle(JSON.parse(m.data)); } catch (_) { /* a keepalive or half a frame */ } };
    es.onerror = () => {
        // Closed and opened again by us: the browser would retry a missing
        // route every three seconds for good.
        es.close();
        if (source === es) source = null;
        clearTimeout(retry);
        if (started) retry = setTimeout(connect, wait);
        wait = Math.min(wait * 2, 30000);
    };
}

/** Called once somebody is signed in. */
export function startArgus() {
    if (started) return;
    started = true;
    connect();
    loadSummary();
    poll = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        if (snapWanted) loadSnapshot(); else loadSummary();
    }, 30000);
    if (bound) return;
    bound = true;
    // Back on the tab, or back online: reconnect now instead of at the next retry.
    document.addEventListener('visibilitychange', () => {
        if (document.hidden || !started) return;
        if (!source) { clearTimeout(retry); wait = 1000; connect(); }
        refreshSoon();
    });
    window.addEventListener('online', () => { if (started && !source) { clearTimeout(retry); wait = 1000; connect(); } });
}

export function stopArgus() {
    started = false;
    clearInterval(poll); clearTimeout(retry);
    if (source) { source.close(); source = null; }
    useArgus.setState({ status: 'idle', snap: null, full: {}, live: null, summary: { approvals: 0, running: 0, waiting: 0, stuck: 0 } });
}

// ---- actions ---------------------------------------------------------------
// Each returns a promise that rejects with a sentence for the person.

const takeJob = ({ job }) => { applyJob(job); return job; };
const jobCall = (id, what, body) => api('POST', `/jobs/${encodeURIComponent(id)}/${what}`, body).then(takeJob);

export const approveJob = (id) => jobCall(id, 'approve');
export const setPersist = (id, on) => jobCall(id, 'persist', { on: !!on });
export const declineJob = (id) => jobCall(id, 'decline');
export const pauseJob = (id) => jobCall(id, 'pause');
export const resumeJob = (id) => jobCall(id, 'resume');
export const retryJob = (id) => jobCall(id, 'retry');
export const skipStep = (id) => jobCall(id, 'skip');
/** What Argus needs to go on, said to a blocked task; `keep` adds it to the schedule the task came from. */
export const fixJob = (id, apply = true) => jobCall(id, 'fix', { apply: apply !== false }).then((j) => { loadJob(id).catch(() => {}); return j; });
export const replyJob = (id, text, keep) => jobCall(id, 'reply', { text, keep: !!keep }).then((j) => { loadJob(id).catch(() => {}); return j; });
export const addStep = (id, text) => jobCall(id, 'steps', { text }).then((j) => { loadJob(id).catch(() => {}); return j; });
export const holdStep = (id, i, hold) => jobCall(id, `steps/${i}/hold`, { hold });
export const dropStep = (id, i) => api('DELETE', `/jobs/${encodeURIComponent(id)}/steps/${i}`).then(takeJob).then((j) => { loadJob(id).catch(() => {}); return j; });
export const endJob = (id) => api('DELETE', `/jobs/${encodeURIComponent(id)}`).then(() => {
    useArgus.setState((s) => {
        const full = { ...s.full }; delete full[id];
        if (!s.snap) return { full };
        const jobs = s.snap.jobs.filter(j => j.id !== id);
        return { full, snap: { ...s.snap, jobs }, summary: countsOf(jobs) };
    });
});
export const clearDone = () => api('DELETE', '/jobs?done=1').then((r) => { loadSnapshot(); return r; });
export const newJob = (body) => api('POST', '/jobs', body).then(takeJob);

/** Changed at once on screen; put back if the server says no. */
function optimistic(change, call, take) {
    const before = useArgus.getState().snap;
    if (before) useArgus.setState({ snap: change(before) });
    return call().then((r) => { if (take) patchSnap(sn => take(sn, r)); return r; })
        .catch((e) => { if (before) useArgus.setState((s) => (s.snap ? { snap: { ...s.snap, ...pick(before, change) } } : {})); throw e; });
}
// The parts `change` touches, as they were before.
function pick(before, change) {
    const after = change(before);
    const out = {};
    for (const k of Object.keys(after)) if (after[k] !== before[k]) out[k] = before[k];
    return out;
}

export const setRule = (k, v) => optimistic(
    sn => ({ ...sn, rules: { ...sn.rules, [k]: v } }),
    () => api('PUT', '/rules', { [k]: v }),
    (sn, r) => ({ ...sn, rules: r.rules || sn.rules, willAsk: typeof r.willAsk === 'number' ? r.willAsk : sn.willAsk }),
);

export const setAccess = (id, body) => {
    const call = () => api('PUT', `/access/${encodeURIComponent(id)}`, body);
    const take = (sn, r) => (Array.isArray(r.access) ? { ...sn, access: r.access } : sn);
    if (body.mode === undefined) return call().then((r) => { patchSnap(sn => take(sn, r)); return r; });
    return optimistic(sn => ({ ...sn, access: sn.access.map(a => (a.id === id ? { ...a, mode: body.mode } : a)) }), call, take);
};
export const testAccess = (id) => api('POST', `/access/${encodeURIComponent(id)}/test`);

const takeSchedules = (sn, r) => (Array.isArray(r.schedules) ? { ...sn, schedules: r.schedules } : sn);
export const addSchedule = (body) => api('POST', '/schedules', body).then((r) => { patchSnap(sn => takeSchedules(sn, r)); return r; });
export const updateSchedule = (id, patch) => optimistic(
    sn => ({ ...sn, schedules: sn.schedules.map(s => (s.id === id ? { ...s, ...patch } : s)) }),
    () => api('PUT', `/schedules/${encodeURIComponent(id)}`, patch), takeSchedules,
);
/** The task, its details, its design template. Not shown before the server has it: a template is checked there. */
export const saveSchedule = (id, body) => api('PUT', `/schedules/${encodeURIComponent(id)}`, body).then((r) => { patchSnap(sn => takeSchedules(sn, r)); return r; });
export const loadTemplate = (id) => api('GET', `/schedules/${encodeURIComponent(id)}/template`);
export const deleteSchedule = (id) => api('DELETE', `/schedules/${encodeURIComponent(id)}`).then((r) => { patchSnap(sn => takeSchedules(sn, r)); return r; });
export const runSchedule = (id) => api('POST', `/schedules/${encodeURIComponent(id)}/run`).then(takeJob);

export const setPrefs = (patch) => {
    if (patch.skin) {
        try { localStorage.setItem(SKIN_KEY, patch.skin); } catch (_) { /* private mode */ }
        useArgus.setState({ skin: patch.skin === 'argus' ? 'argus' : 'theme' });
    }
    return optimistic(
        sn => ({ ...sn, prefs: { ...sn.prefs, ...patch }, me: patch.name !== undefined ? { ...sn.me, name: patch.name || sn.me.username || sn.me.name } : sn.me }),
        () => api('PUT', '/prefs', patch),
        (sn, r) => ({ ...sn, prefs: r.prefs || sn.prefs, me: r.me || sn.me }),
    );
};

// ---- the chat with Argus ---------------------------------------------------

/** Argus is answering, as far as this page knows. */
export const chatBusy = (s = useArgus.getState()) => !!s.live || !!(s.snap && s.snap.chat && s.snap.chat.busy);

const setQueue = (fn) => useArgus.setState((s) => {
    const queue = fn(s.queue || []);
    try { sessionStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); } catch (_) { /* private mode */ }
    return { queue };
});

/** One message to the server, shown at once. Rejects with the server's answer. */
function postChat({ text, context, persist, about }) {
    const mine = { id: `mine-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, r: 'me', t: text, ts: Date.now(), ...(context ? { context } : {}), ...(about && about.title ? { about: { kind: about.scheduleId ? 'schedule' : 'job', title: about.title } } : {}) };
    patchSnap(sn => {
        const chat = sn.chat || { messages: [] };
        return { ...sn, chat: { ...chat, messages: [...chat.messages, mine], busy: true } };
    });
    useArgus.setState({ live: { text: '', tools: [] } });
    return api('POST', '/chat', { text, ...(context ? { conversationId: context.conversationId } : {}), ...(persist ? { persist: true } : {}), ...(about ? { about: { ...(about.scheduleId ? { scheduleId: about.scheduleId } : {}), ...(about.jobId ? { jobId: about.jobId } : {}) } } : {}) }).catch((e) => {
        useArgus.setState({ live: null });
        patchSnap(sn => ({ ...sn, chat: { ...sn.chat, messages: sn.chat.messages.filter(m => m.id !== mine.id), busy: !!(e.data && e.data.busy) } }));
        throw e;
    });
}

let posting = false;      // a message of ours is on its way to the server
let pumpTimer = null;
function pumpSoon(ms = 0) {
    clearTimeout(pumpTimer);
    pumpTimer = setTimeout(pumpQueue, ms);
}

/** Send it; "Argus is busy" puts it back at the head of the queue instead of failing. */
function deliver(item) {
    posting = true;
    return postChat(item).then((r) => r, (e) => {
        if (e.status === 409 && e.data && e.data.busy) {
            const { failed: _failed, ...clean } = item;
            setQueue(q => [clean, ...q.filter(x => x.id !== item.id)]);
            // The turn that is in the way ends with an event; this is for a missed one.
            refreshSoon();
            setTimeout(() => pumpSoon(), 4000);
            return { queued: true };
        }
        throw e;
    }).finally(() => { posting = false; pumpSoon(300); });
}

/** The next waiting message goes out once Argus is free. */
function pumpQueue() {
    const s = useArgus.getState();
    if (posting || chatBusy(s)) return;
    const item = (s.queue || []).find(q => !q.failed);
    if (!item) return;
    setQueue(q => q.filter(x => x.id !== item.id));
    deliver(item).catch((e) => {
        // Kept, and said on its row: nobody is waiting on this promise.
        setQueue(q => [{ ...item, failed: (e && e.message) || 'That did not work.' }, ...q]);
    });
}

const queueItem = (text, context, persist, about) => ({
    id: `q-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, text,
    ...(context ? { context } : {}), ...(persist ? { persist: true } : {}), ...(about ? { about } : {}),
});

/** Put a message in line behind the answer Argus is writing. */
export function queueChat(text, context, persist, about) {
    const item = queueItem(text, context, persist, about);
    setQueue(q => [...q, item]);
    pumpSoon();
    return item;
}
export const dropQueued = (id) => setQueue(q => q.filter(x => x.id !== id));
export const clearQueue = () => setQueue(() => []);
/** This waiting message first: what Argus is doing now is stopped for it. */
export function sendQueuedNow(id) {
    setQueue(q => {
        const it = q.find(x => x.id === id);
        if (!it) return q;
        const { failed: _failed, ...clean } = it;
        return [clean, ...q.filter(x => x.id !== id)];
    });
    if (!chatBusy()) { pumpSoon(); return Promise.resolve(); }
    return stopChat().then(() => { pumpSoon(600); loadSnapshot(); });
}

/**
 * Say something to Argus. While it is answering, the message waits its turn
 * and the promise resolves with { queued: true }.
 */
export function sendChat(text, context, persist, about) {
    const s = useArgus.getState();
    if (posting || chatBusy(s) || (s.queue || []).some(q => !q.failed)) {
        queueChat(text, context, persist, about);
        return Promise.resolve({ queued: true });
    }
    return deliver(queueItem(text, context, persist, about));
}
export const stopChat = () => api('POST', '/chat/stop');
export const clearChat = () => api('DELETE', '/chat').then(() => {
    useArgus.setState({ live: null });
    patchSnap(sn => ({ ...sn, chat: { messages: [], busy: false } }));
});
export const startPlan = (msgId, opts) => api('POST', `/plans/${encodeURIComponent(msgId)}/start`, opts || undefined).then((r) => {
    if (r.job) applyJob(r.job);
    patchSnap(sn => ({
        ...sn,
        schedules: r.schedule && !sn.schedules.some(s => s.id === r.schedule.id) ? [...sn.schedules, r.schedule] : sn.schedules,
        chat: { ...sn.chat, messages: sn.chat.messages.map(m => (m.id === msgId && m.plan ? { ...m, plan: { ...m.plan, on: r.job ? r.job.id : m.plan.on, scheduleId: r.schedule ? r.schedule.id : m.plan.scheduleId } } : m)) },
    }));
    return r;
});
export const discardPlan = (msgId) => api('POST', `/plans/${encodeURIComponent(msgId)}/discard`).then((r) => {
    patchSnap(sn => ({ ...sn, chat: { ...sn.chat, messages: sn.chat.messages.map(m => (m.id === msgId && m.plan ? { ...m, plan: { ...m.plan, dropped: true } } : m)) } }));
    return r;
});

export const searchChats = (q) => api('GET', `/chats?q=${encodeURIComponent(q || '')}`).then(r => (Array.isArray(r.chats) ? r.chats : []));
export const eraseAll = () => api('DELETE', '').then(() => { clearQueue(); useArgus.setState({ full: {}, live: null }); return loadSnapshot(); });

/** A message of a normal chat, handed to Argus with the chat as its context. */
export const sendToArgus = ({ conversationId, messageId, text }) => api('POST', '/send', { conversationId, ...(messageId ? { messageId } : {}), ...(text ? { text } : {}) })
    .then((r) => { if (r.job) applyJob(r.job); refreshSoon(); return r; });

// ---- small helpers the screens share ----------------------------------------

export const clock = (ts) => (ts ? new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
export const T12 = (t) => {
    const [h, m] = String(t || '00:00').split(':').map(Number);
    if (!Number.isFinite(h)) return String(t || '');
    return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const dayStart = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const daysAgo = (ts) => Math.round((dayStart(Date.now()) - dayStart(ts)) / 86400000);
export const dayLabel = (ts) => {
    const n = daysAgo(ts);
    if (n === 0) return 'Today';
    if (n === 1) return 'Yesterday';
    return new Date(ts).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
};
/** Short, for a narrow column: the time today, the weekday this week, else the date. */
export const when = (ts) => {
    if (!ts) return '';
    const n = daysAgo(ts);
    if (n === 0) return clock(ts);
    if (n > 0 && n < 7) return new Date(ts).toLocaleDateString([], { weekday: 'short' });
    return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
};
export const span = (seconds) => {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60 ? `${s % 60}s` : ''}`.trim();
    const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    return m ? `${h}h ${m}m` : `${h}h`;
};
export const everyLabel = (min) => {
    const n = Number(min) || 0;
    if (!n) return '';
    if (n < 60) return `Every ${n} min`;
    return n === 60 ? 'Every hour' : `Every ${n / 60 % 1 ? (n / 60).toFixed(1) : n / 60} hours`;
};
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const daysLabel = (days) => {
    const d = [...new Set(Array.isArray(days) ? days : [])].sort();
    if (d.length === 7 || d.length === 0) return 'every day';
    if (d.join() === '1,2,3,4,5') return 'on weekdays';
    if (d.join() === '0,6') return 'on weekends';
    return `on ${d.map(i => DAY[i]).join(', ')}`;
};
export const scheduleLine = (s) => {
    if (!s) return '';
    return s.every ? `${everyLabel(s.every)}, ${daysLabel(s.days)}` : `At ${T12(s.time)}, ${daysLabel(s.days)}`;
};

// ---- from Argus into a normal chat ---------------------------------------------

/**
 * Open a new chat that starts with what Argus produced, so the conversation can
 * go on there. Returns the new chat's id.
 */
export async function moveToChat({ title, ask, answer, files }) {
    const id = (crypto.randomUUID && crypto.randomUUID()) || `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const send = async (method, path, body) => {
        const res = await fetch(path, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!res.ok) throw new Error('The chat could not be created.');
    };
    const list = Array.isArray(files) && files.length ? `\n\nFiles from Argus:\n${files.map(f => `- [${f.name}](${f.url})`).join('\n')}` : '';
    const now = Date.now();
    await send('PUT', `/api/conversations/${id}`, { title: String(title || 'From Argus').slice(0, 80) });
    await send('POST', `/api/conversations/${id}/messages`, {
        messages: [
            { id: `${id}-1`, role: 'user', content: String(ask || title || ''), timestamp: new Date(now - 1000).toISOString() },
            { id: `${id}-2`, role: 'assistant', content: `${String(answer || '').trim()}${list}`, timestamp: new Date(now).toISOString(), fromArgus: true },
        ],
    });
    return id;
}
