// Per-user persistent store for automation (workflow) run history.
//
// Layout (mirrors the conversations + attachment stores):
//   /models/.modelserver/workflow-runs/<userIdSafe>/
//       index.json        — array of run summaries, newest first
//       <runId>.json      — the full run record (node timeline + outputs)
//
// Ownership is enforced by path: a caller only ever sees their own
// <userIdSafe> bucket. Run records are plain JSON (no base64 wrapping —
// unlike conversations, these aren't user content that needs obfuscating).
//
// runId is a crypto-random 32-hex id the caller cannot influence; the read
// path validates /^[a-f0-9]{32}$/ to keep paths well-formed. To bound disk
// growth, each user's index is capped at MAX_RUNS_PER_USER — older run files
// are deleted as new ones land.

const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

const ROOT = '/models/.modelserver/workflow-runs';
const MAX_RUNS_PER_USER = 200;

function userIdSafe(userId) {
    return String(userId == null ? 'anon' : userId).replace(/[^a-zA-Z0-9_-]/g, '_') || 'anon';
}

function isValidId(id) {
    return typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
}

function userDir(userId) {
    return path.join(ROOT, userIdSafe(userId));
}

function indexPath(userId) {
    return path.join(userDir(userId), 'index.json');
}

function runPath(userId, runId) {
    return path.join(userDir(userId), `${runId}.json`);
}

// Persistent artifacts for a run (copied here at run-finish so they outlive the
// 1-hour sandbox sweep). Deleted when the run record is removed.
function runArtifactDir(userId, runId) {
    return path.join(userDir(userId), 'artifacts', runId);
}

async function dropRunFiles(userId, runId) {
    try { await fs.unlink(runPath(userId, runId)); } catch (_) { /* already gone */ }
    try { await fs.rm(runArtifactDir(userId, runId), { recursive: true, force: true }); } catch (_) { /* none */ }
}

function newRunId() {
    return crypto.randomBytes(16).toString('hex');
}

async function ensureUserDir(userId) {
    await fs.mkdir(userDir(userId), { recursive: true });
}

// Runs start and finish concurrently, and every index change is read → modify
// → write: one queue per user, or two runs ending together lose one's result.
const queues = new Map();
function serial(userId, fn) {
    const key = userIdSafe(userId);
    const run = (queues.get(key) || Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => {});
    queues.set(key, tail);
    tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
    return run;
}

// Temp + rename: a reader (or a restart) mid-write must never see half a file —
// readIndex would answer [] and the next write would drop the whole history.
async function writeJson(file, value) {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
        await fs.writeFile(tmp, JSON.stringify(value, null, 2));
        await fs.rename(tmp, file);
    } catch (e) {
        await fs.unlink(tmp).catch(() => {});
        throw e;
    }
}

async function readIndex(userId) {
    try {
        const raw = await fs.readFile(indexPath(userId), 'utf8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
        if (err.code === 'ENOENT') return [];
        console.error('[workflowRunStore] readIndex failed:', err.message);
        // Unreadable JSON starts over; any other failure (too many open files,
        // an I/O error) must not — the caller would write the empty list back.
        if (!(err instanceof SyntaxError)) throw err;
        return [];
    }
}

async function writeIndex(userId, index) {
    await ensureUserDir(userId);
    await writeJson(indexPath(userId), index);
}

// Create a new run record (status 'running') and prepend its summary to the
// user's index. Returns the runId.
async function createRun(userId, { workflowId, workflowName, trigger }) {
    await ensureUserDir(userId);
    const runId = newRunId();
    const startedAt = new Date().toISOString();
    const record = {
        id: runId,
        workflowId: workflowId || null,
        workflowName: workflowName || '',
        trigger: trigger || 'manual',
        status: 'running',
        startedAt,
        finishedAt: null,
        durationMs: null,
        error: null,
        nodes: [],     // [{ nodeId, type, status, startedAt, finishedAt, output?, error? }]
        result: null,
    };
    await writeJson(runPath(userId, runId), record);

    await serial(userId, async () => {
        const index = await readIndex(userId);
        index.unshift(summaryOf(record));

        // Cap retained runs — delete the overflow files so disk doesn't grow without bound.
        const overflow = index.splice(MAX_RUNS_PER_USER);
        for (const old of overflow) {
            await dropRunFiles(userId, old.id);
        }
        await writeIndex(userId, index);
    });
    return runId;
}

function summaryOf(record) {
    return {
        id: record.id,
        workflowId: record.workflowId,
        workflowName: record.workflowName,
        trigger: record.trigger,
        status: record.status,
        startedAt: record.startedAt,
        finishedAt: record.finishedAt,
        durationMs: record.durationMs,
        error: record.error,
        // A run can finish 'completed' and still have done nothing useful — a
        // monitor whose source broke, a store that saved zero rows, a delivery
        // step that never ran. Without this the index shows an unbroken column of
        // green and the only symptom the user ever sees is silence.
        health: record.health
            ? {
                ok: record.health.ok,
                issueCount: (record.health.issues || []).length,
                summary: (record.health.issues || [])[0]
                    ? `${record.health.issues[0].nodeId}: ${String(record.health.issues[0].detail).slice(0, 160)}`
                    : '',
            }
            : undefined,
    };
}

async function getRun(userId, runId) {
    if (!isValidId(runId)) return null;
    try {
        const raw = await fs.readFile(runPath(userId, runId), 'utf8');
        return JSON.parse(raw);
    } catch (err) {
        if (err.code === 'ENOENT') return null;
        console.error('[workflowRunStore] getRun failed:', err.message);
        return null;
    }
}

// Persist a (possibly partial) update to a run record and refresh its index
// summary. `patch` is shallow-merged; `nodes` is replaced wholesale by the
// caller (the engine owns the node timeline).
async function updateRun(userId, runId, patch) {
    if (!isValidId(runId)) return null;
    return serial(userId, () => updateRunLocked(userId, runId, patch));
}

async function updateRunLocked(userId, runId, patch) {
    const record = await getRun(userId, runId);
    if (!record) return null;
    const next = { ...record, ...patch };
    if (next.status !== 'running' && next.finishedAt && next.startedAt && next.durationMs == null) {
        next.durationMs = new Date(next.finishedAt).getTime() - new Date(next.startedAt).getTime();
    }
    await writeJson(runPath(userId, runId), next);

    const index = await readIndex(userId);
    const i = index.findIndex(r => r.id === runId);
    if (i !== -1) {
        index[i] = summaryOf(next);
        await writeIndex(userId, index);
    }
    return next;
}

// List run summaries for a user, optionally filtered to one workflow.
async function listRuns(userId, { workflowId = null, limit = 50 } = {}) {
    let index = await readIndex(userId);
    if (workflowId) index = index.filter(r => r.workflowId === workflowId);
    return index.slice(0, limit);
}

// Drop every run belonging to a workflow (called when a workflow is deleted).
async function deleteRunsForWorkflow(userId, workflowId) {
    return serial(userId, async () => {
        const index = await readIndex(userId);
        const keep = [];
        for (const r of index) {
            if (r.workflowId === workflowId) {
                await dropRunFiles(userId, r.id);
            } else {
                keep.push(r);
            }
        }
        if (keep.length !== index.length) await writeIndex(userId, keep);
    });
}

// At boot nothing is running: a record still marked 'running' belongs to a run
// the previous process never finished, and would show as running forever.
// `before` leaves out runs this process started while it was still booting.
const INTERRUPTED = 'Interrupted by a server restart';
async function reconcileInterrupted({ before = Date.now() } = {}) {
    let fixed = 0;
    let dirs = [];
    try { dirs = await fs.readdir(ROOT, { withFileTypes: true }); } catch (_) { return 0; }
    for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const stuck = (await readIndex(d.name)).filter(r => r && r.status === 'running' && !(Date.parse(r.startedAt) >= before));
        for (const r of stuck) {
            await updateRun(d.name, r.id, {
                status: 'failed',
                finishedAt: new Date().toISOString(),
                error: INTERRUPTED,
            });
            fixed++;
        }
    }
    return fixed;
}

module.exports = {
    createRun,
    getRun,
    updateRun,
    listRuns,
    deleteRunsForWorkflow,
    reconcileInterrupted,
    INTERRUPTED,
    userIdSafe,
    isValidId,
};
