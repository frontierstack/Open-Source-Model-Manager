import React, { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarClock } from 'lucide-react';
import { ArgusMark, RunBar, Status, StatusIcon, Tag } from '../argus/bits';
import { useToast } from '../Toast';
import { useChatStore } from '../../stores/useChatStore';
import { approveJob, declineJob, loadJob, scheduleLine, useArgus } from '../../utils/argus';

/**
 * A job handed to Argus from this chat, shown where it was handed over. The
 * card follows the job: its steps, where it stops to ask, and what came of it.
 * `spec` is what the server put on the tool call; the job itself is fetched and
 * then kept current by the event stream.
 */

const SETTLED = /^(done|stuck|off)$/;

export default function ArgusCard({ spec }) {
    const toast = useToast();
    const jobId = spec && spec.jobId;
    const held = useArgus(s => (jobId ? s.full[jobId] : null));
    const skin = useArgus(s => s.skin);
    const openArgus = useChatStore(s => s.openArgus);
    const [busy, setBusy] = useState('');
    const job = held && held.job;
    const gone = !!(held && held.gone);
    const status = gone ? 'off' : (job ? job.status : (spec.status || 'work'));
    const settled = gone || SETTLED.test(status);

    useEffect(() => {
        if (!jobId) return undefined;
        let timer = 0, stopped = false;
        const tick = () => {
            if (stopped) return;
            const now = useArgus.getState().full[jobId];
            if (now && (now.gone || (now.job && SETTLED.test(now.job.status)))) return;
            if (!document.hidden) loadJob(jobId).catch(() => { /* shown as it was */ });
            timer = setTimeout(tick, 4000);
        };
        // The first look is taken even for a finished job: the spec is from the
        // moment it was handed over.
        const first = useArgus.getState().full[jobId];
        if (!first || Date.now() - first.at > 3000) loadJob(jobId).catch(() => {});
        timer = setTimeout(tick, 4000);
        return () => { stopped = true; clearTimeout(timer); };
    }, [jobId, settled]);

    if (!spec || typeof spec !== 'object') return null;
    const steps = (job && job.steps) || spec.steps || [];
    const at = job ? job.at : 0;
    const title = (job && job.title) || spec.title || 'A task for Argus';
    const scheduled = spec.scheduled;
    const approval = job && job.status === 'you' ? (job.approval || { q: `${(steps[at] || {}).t || 'Go on with this step'}?` }) : null;
    const act = (what, fn, ok) => {
        if (busy) return;
        setBusy(what);
        fn(jobId).then(() => toast.show(ok, 'success')).catch((e) => toast.show(e.message || 'That did not work.', 'error')).finally(() => setBusy(''));
    };
    const open = () => openArgus(jobId && !gone ? { jobId } : { screen: scheduled ? 'schedules' : 'overview' });

    return (
        <div className={`argus ag-card-chat is-${status}`} data-skin={skin}>
            <div className="ag-cc-head">
                <ArgusMark size={30} />
                <div>
                    <span className="ag-cc-by">{scheduled && !jobId ? 'Scheduled with Argus' : 'Sent to Argus'}</span>
                    <span className="ag-cc-title">{title}</span>
                </div>
            </div>
            <div className="ag-cc-body">
                {scheduled && <div className="ag-cc-when"><CalendarClock strokeWidth={1.9} /><span>{scheduleLine(scheduled)}</span></div>}
                {steps.length > 0 && <RunBar steps={steps} at={at} status={jobId ? status : 'plan'} />}
                {steps.length > 0 && (
                    <ol className="ag-cc-steps">
                        {steps.slice(0, 7).map((s, i) => {
                            const done = status === 'done' || s.status === 'done' || s.status === 'skipped' || (job && !s.status && i < at);
                            const now = !done && jobId && i === at && !gone;
                            return (
                                <li key={i} className={done ? 'is-done' : now ? 'is-now' : 'is-todo'}>
                                    {done ? <StatusIcon status="done" size={18} /> : now ? <StatusIcon status={status} size={18} /> : <span className="ag-cc-n">{i + 1}</span>}
                                    <span>{s.t}</span>
                                    {!done && s.q ? <Tag tone="ask">Asks first</Tag> : null}
                                </li>
                            );
                        })}
                        {steps.length > 7 && <li className="is-todo"><span className="ag-cc-n">+</span><span>{steps.length - 7} more</span></li>}
                    </ol>
                )}
                {approval && (
                    <div className="ag-cc-ask">
                        <b>{approval.q}</b>
                        {Array.isArray(approval.facts) && approval.facts.length > 0 && (
                            <dl className="ag-cc-facts">{approval.facts.map((f, i) => <div key={i}><dt>{f[0]}</dt><dd>{f[1]}</dd></div>)}</dl>
                        )}
                    </div>
                )}
                {gone && <p className="ag-cc-note">This task is no longer in Argus.</p>}
                {job && job.status === 'stuck' && <p className="ag-cc-note is-bad">{job.stuck || 'This step could not be finished.'}</p>}
                {job && job.status === 'wait' && <p className="ag-cc-note">{job.wait || 'Waiting for a free model.'}</p>}
                {job && job.status === 'done' && (
                    <p className="ag-cc-note">
                        {job.resultPreview || 'Finished.'}
                        {job.artifactCount ? ` ${job.artifactCount} ${job.artifactCount === 1 ? 'file' : 'files'} in Argus.` : ''}
                    </p>
                )}
            </div>
            <div className="ag-cc-foot">
                {jobId ? <Status status={status} label={gone ? 'Removed' : status === 'wait' ? 'Waiting for a model' : undefined} />
                    : <Status status="done" label="Scheduled" />}
                {approval && (
                    <>
                        <button type="button" className="ag-btn" disabled={!!busy} onClick={() => act('yes', approveJob, 'Approved.')}>Approve</button>
                        <button type="button" className="ag-btn is-alt" disabled={!!busy} onClick={() => act('no', declineJob, 'Declined.')}>Decline</button>
                    </>
                )}
                <button type="button" className={`ag-btn ${approval ? 'is-link' : 'is-alt'}`} onClick={open}>
                    {jobId && !gone ? 'Open in Argus' : scheduled ? 'Open schedules' : 'Open Argus'}<ArrowUpRight strokeWidth={2} />
                </button>
            </div>
        </div>
    );
}

/** Every job handed over in one reply, each once. */
export function ArgusCards({ calls }) {
    const seen = new Set();
    const specs = (calls || []).map(c => c && c.argusSpec).filter((s) => {
        if (!s || typeof s !== 'object') return false;
        const key = s.jobId || s.scheduleId || s.title;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    if (!specs.length) return null;
    return <div className="msg-figures">{specs.map((s, i) => <ArgusCard key={s.jobId || s.scheduleId || i} spec={s} />)}</div>;
}
