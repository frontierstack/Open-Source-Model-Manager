// Messages sent while a reply runs. The server hands them to the model at its
// next step, or stops the reply for them (webapp/services/steering.js).
import { filesForServer } from './outgoing';

const NOTES = {
    redirect: 'Changing direction',
    adjust: 'Passed on to the model',
    add: 'Noted, comes after the current work',
};
export const steerNote = ({ kind, urgent }) => (urgent && kind !== 'redirect' ? 'Read as soon as possible' : NOTES[kind]);

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const call = async (method, path, body) => {
    try {
        const r = await fetch(`/api/conversations/${path}`, {
            method,
            credentials: 'include',
            ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
        });
        return { status: r.status, ...(await r.json().catch(() => ({}))) };
    } catch {
        return { status: 0 };
    }
};

/**
 * Hand a message to the running reply.
 * now: interrupt the reply for it. running(): is the reply still going?
 * → { accepted: true, kind, urgent } or { accepted: false, route: 'parallel' | 'queue' }
 */
export async function steerReply(conversationId, message, files, { now = false, running = () => true } = {}) {
    for (let tries = 0; ; tries++) {
        const r = await call('POST', `${conversationId}/steer`, { message, now, attachments: files && files.length ? filesForServer(files) : undefined });
        if (r.accepted) return r;
        // The reply was asked for a moment ago and has not begun on the server.
        if (r.reason === 'no_running_reply' && tries < 6 && running()) { await wait(400); continue; }
        return { accepted: false, route: r.route || 'queue', reason: r.reason };
    }
}

/** Interrupt the reply for a message that is waiting to be read. */
export const steerNow = (conversationId, id) => call('POST', `${conversationId}/steer/${id}/now`, {});

/**
 * Take a waiting message back.
 * 'mine'     it was not read and is ours to send
 * 'taken'    the reply has read it, or another page has taken it back
 * 'unknown'  the server does not know it (any more)
 */
export async function takeSteerBack(conversationId, id) {
    const r = await call('DELETE', `${conversationId}/steer/${id}`);
    return r.removed ? 'mine' : r.taken ? 'taken' : 'unknown';
}
