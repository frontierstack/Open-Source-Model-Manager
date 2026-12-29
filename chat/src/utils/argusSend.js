import { useChatStore } from '../stores/useChatStore';
import { sendToArgus } from './argus';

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
