// A call the server ended because the user sent a message that changes the work.
// It arrives as a failed one, but nothing went wrong: it is shown as stopped
// and left out of every count of failures.
const STOPPED = 'Stopped for a message of the user';
const isBad = (tc) => !!tc && tc.status === 'failed';
export const wasStopped = (tc) => isBad(tc) && (tc.refusal === 'stopped' || String(tc.error || '').includes(STOPPED));
export const hasFailed = (tc) => isBad(tc) && !wasStopped(tc);
