/**
 * Argus — what is kept on disk.
 *
 *   <data>/argus/<account>/state.json        rules, connections, schedules, notes,
 *                                            preferences, the chat with Argus, activity log
 *   <data>/argus/<account>/jobs/<id>.json    one job, with every step's result
 *
 * Everything lives in memory once an account is loaded; writes are temp +
 * rename, one after the other per file. Secrets (bot token, webhook address)
 * are stored encrypted when an encrypt function is given.
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const core = require('./argusCore');

const MAX_JOBS = Math.max(20, parseInt(process.env.ARGUS_MAX_JOBS || '150', 10) || 150);
const MAX_RUNS_PER_SCHEDULE = Math.max(3, parseInt(process.env.ARGUS_RUNS_PER_SCHEDULE || '12', 10) || 12);
const MAX_LOG = 600;
const MAX_CHAT = 80;

const safe = id => String(id == null ? 'anon' : id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) || 'anon';
const newId = (n = 6) => crypto.randomBytes(n).toString('hex');

function blankState(uid, username = '') {
    return {
        v: 1,
        uid: String(uid),
        username: username || '',
        name: '',
        convOwner: null,
        rules: { ...core.DEFAULT_RULES },
        access: { ...core.DEFAULT_ACCESS },
        telegram: { botToken: '', chatId: '' },
        slack: { webhookUrl: '' },
        schedules: [],
        notes: [],
        prefs: { voice: 'brief', ping: 'done', quietFrom: '22:00', quietTo: '07:30', model: '', effort: '', skin: 'theme', repair: true, repairAsk: true },
        chat: [],
        log: [],
        usage: { month: '', jobs: 0, steps: 0, seconds: 0, approvals: 0, since: 0 },
        pendingPush: [],
        imported: false,
        createdAt: Date.now(),
    };
}

function create({ dataDir, encrypt = null, decrypt = null, log = console } = {}) {
    const root = path.join(dataDir, 'argus');
    const accounts = new Map();          // uid -> { state, jobs: Map, dir }
    const loading = new Map();
    const queues = new Map();            // file -> promise chain
    const timers = new Map();            // file -> debounce timer

    const enc = v => { if (!v) return ''; try { return encrypt ? `enc:${encrypt(String(v))}` : String(v); } catch (_) { return String(v); } };
    const dec = v => {
        if (!v) return '';
        const s = String(v);
        if (!s.startsWith('enc:')) return s;
        try { return decrypt ? String(decrypt(s.slice(4)) || '') : ''; } catch (_) { return ''; }
    };

    function writeFile(file, text) {
        const prev = queues.get(file) || Promise.resolve();
        const next = prev.catch(() => {}).then(async () => {
            await fsp.mkdir(path.dirname(file), { recursive: true });
            const tmp = `${file}.${process.pid}.${newId(3)}.tmp`;
            await fsp.writeFile(tmp, text, { mode: 0o600 });
            await fsp.rename(tmp, file);
        });
        queues.set(file, next);
        next.catch(e => log.warn(`[Argus] could not write ${path.basename(file)}: ${e.message}`)).finally(() => { if (queues.get(file) === next) queues.delete(file); });
        return next;
    }
    function later(file, make, ms = 250) {
        clearTimeout(timers.get(file));
        const t = setTimeout(() => { timers.delete(file); writeFile(file, make()); }, ms);
        if (t.unref) t.unref();
        timers.set(file, t);
    }

    function onDisk(state) {
        return JSON.stringify({
            ...state,
            telegram: { ...state.telegram, botToken: enc(state.telegram && state.telegram.botToken) },
            slack: { ...state.slack, webhookUrl: enc(state.slack && state.slack.webhookUrl) },
        });
    }
    function fromDisk(uid, raw) {
        const base = blankState(uid);
        const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
        s.uid = String(uid);
        s.rules = core.cleanRules(s.rules);
        s.access = { ...core.DEFAULT_ACCESS, ...(s.access || {}) };
        s.telegram = { botToken: dec(s.telegram && s.telegram.botToken), chatId: String((s.telegram && s.telegram.chatId) || '') };
        s.slack = { webhookUrl: dec(s.slack && s.slack.webhookUrl) };
        s.prefs = { ...base.prefs, ...(s.prefs || {}) };
        for (const k of ['schedules', 'notes', 'chat', 'log', 'pendingPush']) if (!Array.isArray(s[k])) s[k] = [];
        s.usage = { ...base.usage, ...(s.usage || {}) };
        return s;
    }

    async function load(uid, { username = '' } = {}) {
        const key = String(uid);
        const have = accounts.get(key);
        if (have) { if (username && !have.state.username) have.state.username = username; return have; }
        if (loading.has(key)) return loading.get(key);
        const p = (async () => {
            const dir = path.join(root, safe(key));
            let state = null;
            try { state = fromDisk(key, JSON.parse(await fsp.readFile(path.join(dir, 'state.json'), 'utf8'))); }
            catch (e) {
                if (e.code !== 'ENOENT') log.warn(`[Argus] state of ${safe(key)} unreadable (${e.message}); starting clean, the old file is kept as state.json.bad`);
                if (e.code !== 'ENOENT') { try { await fsp.rename(path.join(dir, 'state.json'), path.join(dir, `state.json.bad-${Date.now()}`)); } catch (_) { /* nothing to keep */ } }
                state = blankState(key, username);
            }
            if (username && !state.username) state.username = username;
            const jobs = new Map();
            try {
                for (const f of await fsp.readdir(path.join(dir, 'jobs'))) {
                    if (!f.endsWith('.json')) continue;
                    try {
                        const j = JSON.parse(await fsp.readFile(path.join(dir, 'jobs', f), 'utf8'));
                        if (j && j.id && Array.isArray(j.steps)) jobs.set(j.id, j);
                    } catch (_) { /* a broken job file is skipped */ }
                }
            } catch (_) { /* no jobs yet */ }
            const acct = { uid: key, state, jobs, dir };
            accounts.set(key, acct);
            return acct;
        })();
        loading.set(key, p);
        try { return await p; } finally { loading.delete(key); }
    }

    /** Every account that has Argus data, loaded (for the scheduler). */
    async function loadAll() {
        let names = [];
        try { names = await fsp.readdir(root); } catch (_) { return []; }
        const out = [];
        for (const n of names) {
            try {
                const raw = JSON.parse(await fsp.readFile(path.join(root, n, 'state.json'), 'utf8'));
                if (raw && raw.uid) out.push(await load(raw.uid));
            } catch (_) { /* not an account folder */ }
        }
        return out;
    }

    const saveState = (acct, { now = false } = {}) => {
        const file = path.join(acct.dir, 'state.json');
        if (now) { clearTimeout(timers.get(file)); timers.delete(file); return writeFile(file, onDisk(acct.state)); }
        later(file, () => onDisk(acct.state));
        return Promise.resolve();
    };

    const jobFile = (acct, id) => path.join(acct.dir, 'jobs', `${safe(id)}.json`);
    function saveJob(acct, job, { now = false } = {}) {
        job.updatedAt = Date.now();
        acct.jobs.set(job.id, job);
        // What a step is doing right now is never written: a restart cannot resume it.
        const make = () => JSON.stringify({ ...job, live: undefined });
        const file = jobFile(acct, job.id);
        if (now) { clearTimeout(timers.get(file)); timers.delete(file); return writeFile(file, make()); }
        later(file, make, 400);
        return Promise.resolve();
    }
    async function removeJob(acct, id) {
        acct.jobs.delete(id);
        const file = jobFile(acct, id);
        clearTimeout(timers.get(file)); timers.delete(file);
        await (queues.get(file) || Promise.resolve()).catch(() => {});
        await fsp.rm(file, { force: true }).catch(() => {});
    }

    /** Jobs past the caps, oldest finished first. The caller removes them (and their files). */
    function overflow(acct) {
        const done = [...acct.jobs.values()].filter(j => j.status === 'done' || (j.status === 'stuck' && Date.now() - (j.updatedAt || 0) > 14 * 86400000));
        const out = [];
        const bySchedule = new Map();
        for (const j of done) {
            const sid = j.source && j.source.scheduleId;
            if (!sid) continue;
            if (!bySchedule.has(sid)) bySchedule.set(sid, []);
            bySchedule.get(sid).push(j);
        }
        for (const list of bySchedule.values()) {
            list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            out.push(...list.slice(MAX_RUNS_PER_SCHEDULE));
        }
        const rest = done.filter(j => !out.includes(j)).sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
        const over = acct.jobs.size - out.length - MAX_JOBS;
        if (over > 0) out.push(...rest.slice(0, over));
        return out;
    }

    function addLog(acct, entry) {
        const e = { id: newId(5), ts: Date.now(), ...entry };
        acct.state.log.unshift(e);
        if (acct.state.log.length > MAX_LOG) acct.state.log.length = MAX_LOG;
        saveState(acct);
        return e;
    }

    function addChat(acct, msg) {
        const m = { id: newId(6), ts: Date.now(), ...msg };
        acct.state.chat.push(m);
        if (acct.state.chat.length > MAX_CHAT) acct.state.chat.splice(0, acct.state.chat.length - MAX_CHAT);
        saveState(acct);
        return m;
    }

    function bumpUsage(acct, add) {
        const now = new Date();
        const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const u = acct.state.usage;
        if (u.month !== month) Object.assign(u, { month, jobs: 0, steps: 0, seconds: 0, approvals: 0, since: new Date(now.getFullYear(), now.getMonth(), 1).getTime() });
        for (const k of ['jobs', 'steps', 'seconds', 'approvals']) if (add && add[k]) u[k] += add[k];
        saveState(acct);
        return u;
    }

    async function erase(acct) {
        accounts.delete(acct.uid);
        for (const [file, t] of timers) if (file.startsWith(acct.dir + path.sep)) { clearTimeout(t); timers.delete(file); }
        await Promise.all([...queues.entries()].filter(([f]) => f.startsWith(acct.dir + path.sep)).map(([, p]) => p.catch(() => {})));
        await fsp.rm(acct.dir, { recursive: true, force: true }).catch(() => {});
    }

    /** Write everything that is still waiting (shutdown). */
    async function flush() {
        for (const acct of accounts.values()) {
            const file = path.join(acct.dir, 'state.json');
            if (timers.has(file)) { clearTimeout(timers.get(file)); timers.delete(file); writeFile(file, onDisk(acct.state)); }
            for (const job of acct.jobs.values()) {
                const jf = jobFile(acct, job.id);
                if (timers.has(jf)) { clearTimeout(timers.get(jf)); timers.delete(jf); writeFile(jf, JSON.stringify({ ...job, live: undefined })); }
            }
        }
        await Promise.all([...queues.values()].map(p => p.catch(() => {})));
    }

    return { root, load, loadAll, saveState, saveJob, removeJob, overflow, addLog, addChat, bumpUsage, erase, flush, accounts, newId, safe };
}

module.exports = { create, blankState, newId, safe, MAX_JOBS };
