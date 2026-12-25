/**
 * A reply the user stopped, as it is stored: the text and the thinking so far,
 * the finished tool calls with their files, and the calls that were still
 * running, marked as stopped (chat: utils/toolState.js). It is built from the
 * running job, so it is the same whether the page that asked for the reply is
 * still open, was reloaded, or the stop comes from another device.
 */
const crypto = require('crypto');

const STOPPED = { status: 'failed', refusal: 'stopped', error: 'Stopped before it finished' };
const isOpen = (status) => status === 'running' || status === 'partial';

function readArguments(raw) {
    const text = String(raw || '');
    try {
        const args = JSON.parse(text || '{}');
        const query = Object.entries(args).map(([k, v]) => {
            const s = typeof v === 'string' ? v : JSON.stringify(v);
            return `${k}: ${s && s.length > 60 ? s.slice(0, 60) + '…' : s}`;
        }).join(', ');
        return { args, query };
    } catch (_) {
        return { args: null, query: text.length > 80 ? text.slice(0, 80) + '…' : text };
    }
}

/** A call that was running, from the job's record of it. */
function stoppedCall(call, now) {
    return {
        type: 'native_tool_call',
        label: call.name || 'tool',
        purpose: call.purpose,
        contentOffset: call.contentOffset,
        model: call.model,
        toolCallId: call.tool_call_id,
        ...readArguments(call.arguments),
        durationMs: call.startedAt ? Math.max(0, now - call.startedAt) : undefined,
        ...STOPPED,
        browserAgent: call.browserAgent ? { ...call.browserAgent, status: 'stopped' } : undefined,
        sandboxed: call.sandboxed,
        sandboxSource: call.source,
    };
}

/** A call of the list; one that waited for agents ends with them. */
function settled(chip, now) {
    const c = { ...chip };
    if (isOpen(c.status)) Object.assign(c, STOPPED, c._startedAt ? { durationMs: Math.max(0, now - c._startedAt) } : {});
    if (Array.isArray(c.assistantJobs)) c.assistantJobs = c.assistantJobs.map(j => (j && (j.status === 'running' || j.status === 'queued') ? { ...j, status: 'cancelled' } : j));
    if (Array.isArray(c.teamGoals)) c.teamGoals = c.teamGoals.map(g => (g && (g.status === 'claimed' || g.status === 'open') ? { ...g, status: 'dropped' } : g));
    return c;
}

/**
 * The message for a stopped job, or null when the reply had not begun. Call it
 * before the job is aborted: calls that are ended report as failed.
 * job.decorateChips adds what agents did to the calls that started them,
 * job.replyFacts who wrote the reply, how long it took and so on.
 */
function build(job, now = Date.now()) {
    const chips = (Array.isArray(job.toolChips) ? job.toolChips : []).filter(Boolean).map(c => ({ ...c }));
    try { if (job.decorateChips) job.decorateChips(chips); } catch (_) { /* the calls count, not what is added to them */ }
    const calls = [
        ...chips.map(c => settled(c, now)),
        ...[...(job.runningToolCalls ? job.runningToolCalls.values() : [])].map(c => stoppedCall(c, now)),
    ];
    const content = job.content || '';
    if (!content.trim() && !calls.length && !(job.reasoning || '').trim()) return null;
    let facts = {};
    try { facts = (job.replyFacts && job.replyFacts()) || {}; } catch (_) { /* stopped while the turn was being prepared */ }
    return {
        id: crypto.randomUUID(),
        role: 'assistant',
        content,
        reasoning: job.reasoning || undefined,
        timestamp: new Date(now).toISOString(),
        responseTime: now - (job.startTime || now),
        ...facts,
        toolCalls: calls.length ? calls : undefined,
        stoppedByUser: true,
    };
}

module.exports = { build };
