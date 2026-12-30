import { useChatStore } from '../stores/useChatStore';
import { newJob, sendToArgus } from './argus';

/**
 * Hands one message of the open chat to Argus, with the chat as its context,
 * and says so with a way to go and look.
 */
export function sendMessageToArgus(messageId, toast) {
    const conversationId = useChatStore.getState().activeConversationId;
    if (!conversationId) {
        toast.show('This chat is not saved yet. Send a message first, then hand it over.', 'info');
        return Promise.resolve(null);
    }
    return sendToArgus({ conversationId, messageId })
        .then((r) => {
            const job = r && r.job;
            const spec = r && r.argusSpec;
            const title = (job && (job.short || job.title)) || (spec && spec.title) || '';
            toast.show(`Sent to Argus${title ? `: ${title}` : ''}`, 'success', undefined, {
                label: 'View',
                onClick: () => useChatStore.getState().openArgus(job && job.id ? { jobId: job.id } : { screen: spec && spec.scheduleId ? 'schedules' : 'overview' }),
            });
            return r;
        })
        .catch((e) => { toast.show(e.message || 'That could not be sent to Argus.', 'error'); return null; });
}

const sentToast = (toast, r) => {
    const job = r && r.job;
    const spec = r && r.argusSpec;
    const title = (job && (job.short || job.title)) || (spec && spec.title) || '';
    toast.show(`Sent to Argus${title ? `: ${title}` : ''}`, 'success', undefined, {
        label: 'View',
        onClick: () => useChatStore.getState().openArgus(job && job.id ? { jobId: job.id } : { screen: spec && spec.scheduleId ? 'schedules' : 'overview' }),
    });
    return r;
};

/**
 * Hands what is typed in the chat box to Argus. In a saved chat the chat goes
 * along as context (with nothing typed, the chat itself is handed over); in a
 * new chat the text becomes a task of its own.
 */
export function sendTextToArgus(text, toast) {
    const task = String(text || '').trim();
    const conversationId = useChatStore.getState().activeConversationId;
    const alone = () => (task.length >= 4 ? newJob({ goal: task }).then((job) => ({ job })) : Promise.reject(new Error('Write what Argus should do first.')));
    const call = conversationId
        // A chat that was opened but never sent to has nothing on the server yet.
        ? sendToArgus({ conversationId, text: task }).catch((e) => { if (e && e.status === 404 && task) return alone(); throw e; })
        : alone();
    return call.then((r) => sentToast(toast, r))
        .catch((e) => { toast.show(e.message || 'That could not be sent to Argus.', 'error'); return null; });
}
