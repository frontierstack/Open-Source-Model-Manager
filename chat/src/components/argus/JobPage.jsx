import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, MessageSquare, MessagesSquare, Repeat, Wand2 } from 'lucide-react';
import MessageContent from '../chat/MessageContent';
import ToolCallBlock from '../chat/ToolCallBlock';
import ArtifactList from '../chat/ArtifactList';
import { StatusIcon, Status, Tag } from './bits';
import { ApprovalCard, AskArgus, Head, useUI } from './parts';
import './argus-cards.css';
import {
    STATUS_LABEL, addStep, fixJob, dropStep, endJob, holdStep, loadJob, moveToChat, pauseJob, replyJob, resumeJob, retryJob, setPersist, skipStep,
    span, useArgus, when,
} from '../../utils/argus';

const toolWord = (name) => String(name || 'tool').replace(/_/g, ' ');

/** What one finished step produced: its text, the files, the tool calls. */
function StepResult({ step }) {
    const [calls, setCalls] = useState(false);
    const chips = Array.isArray(step.chips) ? step.chips : [];
    return (
        <div className="ag-step-out">
            {step.result ? <div className="ag-md ag-ext"><MessageContent content={step.result} /></div> : null}
            {Array.isArray(step.artifacts) && step.artifacts.length > 0 && <div className="ag-ext"><ArtifactList artifacts={step.artifacts} /></div>}
            {chips.length > 0 && (
                <div className="ag-step-calls">
                    <button type="button" className="ag-sw" aria-expanded={calls} onClick={() => setCalls(v => !v)}>
                        {chips.length} tool {chips.length === 1 ? 'call' : 'calls'}
                        <ChevronDown strokeWidth={2} className={calls ? 'is-up' : ''} />
                    </button>
                    {calls && <div className="ag-step-chips ag-ext">{chips.map((c, i) => <ToolCallBlock key={i} tool={c} />)}</div>}
                </div>
            )}
        </div>
    );
}

/** The step being worked on right now. */
function LiveStep({ live }) {
    const tools = (live && live.tools) || [];
    const text = ((live && live.text) || '').trim();
    return (
        <div className="ag-step-live" aria-live="polite">
            {tools.slice(-4).map(t => (
                <div key={t.id} className={`ag-tool is-${t.status}`}>
                    <i aria-hidden="true" />
                    <span>{t.purpose || toolWord(t.name)}</span>
                </div>
            ))}
            {text ? <p className="ag-step-text">{text.length > 420 ? `…${text.slice(-420)}` : text}</p> : null}
        </div>
    );
}

function Step({ job, step, index, open }) {
    const ui = useUI();
    const [shown, setShown] = useState(false);
    const finished = step.status === 'done' || step.status === 'skipped' || (!step.status && index < job.at) || job.status === 'done';
    const failed = step.status === 'failed';
    const current = !finished && index === job.at && job.status !== 'plan';
    const has = !!(step.result || (step.chips && step.chips.length) || (step.artifacts && step.artifacts.length));
    const state = finished ? 'is-done' : current ? `is-now is-${job.status}` : '';
    const dot = finished ? <StatusIcon status="done" size={22} />
        : current ? <StatusIcon status={failed ? 'stuck' : job.status} size={22} />
        : <u className={step.q ? 'is-ask' : ''} />;
    return (
        <li className={`ag-step ${state}${step.status === 'skipped' ? ' is-skipped' : ''}`}>
            <span className="ag-dot">{dot}</span>
            <div className="ag-step-x">
                <h3>{step.t}</h3>
                {step.fix && step.detail && !finished ? <p className="ag-step-detail">{step.detail}</p> : null}
                {finished && (
                    <>
                        <p className="ag-soft ag-sm">
                            {step.status === 'skipped' ? 'Skipped.' : (step.note || 'Finished.')}
                            {step.seconds ? <span className="ag-step-meta"> · {span(step.seconds)}{step.calls ? ` · ${step.calls} ${step.calls === 1 ? 'call' : 'calls'}` : ''}</span> : null}
                        </p>
                        {has && (
                            <button type="button" className="ag-sw" aria-expanded={shown} onClick={() => setShown(v => !v)}>
                                {shown ? 'Hide the result' : 'Show the result'}
                                <ChevronDown strokeWidth={2} className={shown ? 'is-up' : ''} />
                            </button>
                        )}
                        {shown && has && <StepResult step={step} />}
                    </>
                )}
                {current && (
                    <>
                        <p className="ag-soft ag-sm">
                            {job.status === 'wait' ? 'Waiting for a free model' : job.status === 'stuck' ? (step.error || 'Stopped here') : STATUS_LABEL[job.status]}
                        </p>
                        {job.status === 'work' && <LiveStep live={job.live} />}
                    </>
                )}
                {!finished && !current && open && !step.check && !step.fix && (
                    <>
                        {step.q ? <Tag tone="ask">Asks first</Tag> : null}
                        <div className="ag-row">
                            <button type="button" className="ag-sw" onClick={() => ui.run(holdStep(job.id, index, !step.q), step.q ? 'Approval removed.' : 'Approval added.')}>
                                {step.q ? 'Remove approval' : 'Add approval'}
                            </button>
                            <button type="button" className="ag-sw" onClick={() => ui.run(dropStep(job.id, index), 'Step removed.')}>Remove step</button>
                        </div>
                    </>
                )}
            </div>
        </li>
    );
}

function AddStep({ jobId }) {
    const ui = useUI();
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const submit = (e) => {
        e.preventDefault();
        const t = text.trim();
        if (!t || busy) return;
        setBusy(true);
        ui.run(addStep(jobId, t).then(() => setText('')), 'Step added.').finally(() => setBusy(false));
    };
    return (
        <form className="ag-form ag-addstep" onSubmit={submit}>
            <label htmlFor="ag-newstep">Add a step</label>
            <div className="ag-row">
                <input id="ag-newstep" className="ag-input" type="text" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="Send me the summary on Telegram" />
                <button type="submit" className="ag-btn is-alt" disabled={busy || !text.trim()}>Add step</button>
            </div>
        </form>
    );
}

/**
 * A blocked task usually says what it is missing ("send the site addresses").
 * This is where that is given: it stays with the task, and the step runs again.
 */
/** What Argus itself worked out about a blocked task: the cause, and the fix it would apply. */
function SuggestedFix({ job }) {
    const ui = useUI();
    const [busy, setBusy] = useState(false);
    const f = job.suggest || {};
    const can = f.action === 'retry' || f.action === 'instruct';
    const act = (apply) => { if (busy) return; setBusy(true); ui.run(fixJob(job.id, apply), apply ? 'Fix applied. The step is running again.' : undefined).finally(() => setBusy(false)); };
    return (
        <div className="ag-fix">
            <p className="ag-fix-hd"><Wand2 strokeWidth={1.9} />{can ? 'Argus suggests a fix' : f.action === 'needs_user' ? 'Argus needs this from you' : 'What Argus found'}</p>
            {f.cause ? <p><b>Cause:</b> {f.cause}</p> : null}
            {f.action === 'retry' ? <p><b>Fix:</b> run the step again; the failure looks like a passing one.</p>
                : f.text ? <p><b>{f.action === 'needs_user' ? 'Question:' : 'Fix:'}</b> {f.text}</p> : null}
            {can && f.keep ? <p className="ag-soft ag-sm">The instruction is also added to the automation, so later runs have it.</p> : null}
            <div className="ag-row">
                {can && <button type="button" className="ag-btn" disabled={busy} onClick={() => act(true)}>Apply the fix</button>}
                <button type="button" className="ag-btn is-link" disabled={busy} onClick={() => act(false)}>Dismiss</button>
                {f.action === 'needs_user' ? <span className="ag-soft ag-sm">Answer in the box below.</span> : null}
            </div>
        </div>
    );
}

function ReplyBox({ job }) {
    const ui = useUI();
    const [text, setText] = useState('');
    const [keep, setKeep] = useState(true);
    const [busy, setBusy] = useState(false);
    const onSchedule = !!job.scheduleOn;
    const submit = (e) => {
        e.preventDefault();
        const t = text.trim();
        if (!t || busy) return;
        setBusy(true);
        ui.run(replyJob(job.id, t, onSchedule && keep).then(() => setText('')), 'Sent. Argus is trying the step again.').finally(() => setBusy(false));
    };
    return (
        <form className="ag-form ag-answer" onSubmit={submit}>
            <label htmlFor="ag-answer">Give Argus what it needs</label>
            <textarea id="ag-answer" className="ag-input" rows={3} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)}
                placeholder="The addresses, the name, the choice it asked for…" />
            <div className="ag-row">
                <button type="submit" className={`ag-btn${text.trim() ? '' : ' is-alt'}`} disabled={busy || !text.trim()}>{busy ? 'Sending' : 'Send and retry'}</button>
                {onSchedule && (
                    <button type="button" className="ag-opt is-switch" aria-pressed={keep} onClick={() => setKeep(v => !v)}
                        title="Adds your answer to the automation's details, so the next runs have it">
                        <Repeat strokeWidth={2} /><span>Also for the next runs</span><i aria-hidden="true" />
                    </button>
                )}
            </div>
        </form>
    );
}

const BACK_LABEL = { overview: 'Overview', tasks: 'Tasks', schedules: 'Automations', activity: 'Activity', permissions: 'Permissions', connections: 'Connections', preferences: 'Preferences' };

export default function JobPage({ snap, jobId }) {
    const ui = useUI();
    const held = useArgus(s => s.full[jobId]);
    const lite = (snap.jobs || []).find(j => j.id === jobId) || null;
    const [failed, setFailed] = useState('');
    const cameFrom = useArgus(st => (st.from && st.from.screen) || 'tasks');
    // Every hook of this page stands ABOVE the early return below: ending a
    // task takes it out of the store while this page is still on screen, and
    // a hook that only ran when the task existed made React drop the whole
    // app (a blank page).
    const [moving, setMoving] = useState(false);
    const stamp = lite ? `${lite.status}:${lite.at}:${(lite.steps || []).length}` : '';

    // The whole job is fetched when it opens and whenever it moves on.
    useEffect(() => {
        let on = true;
        setFailed('');
        loadJob(jobId).catch((e) => { if (on && e.status !== 404) setFailed(e.message); });
        return () => { on = false; };
    }, [jobId, stamp]);

    const job = (held && held.job) || lite;
    const back = (
        <button type="button" className="ag-back" onClick={() => ui.back()}><ChevronLeft strokeWidth={2} />{BACK_LABEL[cameFrom] || 'Tasks'}</button>
    );
    if (!job) {
        const gone = held && held.gone;
        return (
            <>
                <Head back={back} title={gone ? 'This task is no longer here' : failed ? 'This task could not be opened' : 'Opening the task'}
                    sub={gone ? 'It was ended or removed.' : failed || ''} />
                {(gone || failed) && <p><button type="button" className="ag-btn" onClick={() => ui.back()}>Back</button></p>}
            </>
        );
    }

    const open = job.status !== 'done';
    const steps = job.steps || [];
    const persistOn = !!(job.persist && job.persist.on);
    // Out of rounds: every step ran, and the last check still found something.
    const outOfRounds = job.status === 'stuck' && !!job.persist && (job.at || 0) >= steps.length;
    const toChat = () => {
        if (moving) return;
        setMoving(true);
        ui.run(moveToChat({ title: job.title, ask: job.goal || job.title, answer: job.result || job.resultPreview || '', files: job.artifacts }).then((id) => ui.openConversation(id))).finally(() => setMoving(false));
    };
    const src = job.source || {};
    const log = Array.isArray(job.log) ? job.log : (snap.log || []).filter(l => l.j === job.id);
    const end = async () => {
        const ok = await ui.confirm({
            title: open ? 'End this task?' : 'Remove this task?',
            message: open ? 'Argus stops working on it. What it has done so far stays in the activity log.' : 'The task and its results are removed from the list.',
            confirmText: open ? 'End task' : 'Remove', variant: 'danger',
        });
        if (!ok) return;
        // Leave the page first: the task is gone from the list the moment
        // the server confirms.
        const id = job.id;
        ui.back();
        ui.run(endJob(id), open ? 'Task ended.' : 'Removed.');
    };

    return (
        <>
            <Head back={back} title={job.title} sub={job.why}>
                {open && (
                    <button type="button" className="ag-opt is-switch" aria-pressed={persistOn} onClick={() => ui.run(setPersist(job.id, !persistOn), persistOn ? 'Persistent mode off.' : 'Persistent mode on.')}
                        title="After the plan, Argus tests the result and keeps fixing until the task is really finished">
                        <Repeat strokeWidth={2} /><span>Persistent</span><i aria-hidden="true" />
                    </button>
                )}
                {job.status === 'off' && <button type="button" className="ag-btn" onClick={() => ui.run(resumeJob(job.id), 'Resumed.')}>Resume</button>}
                {/^(work|wait|you)$/.test(job.status) && <button type="button" className="ag-btn is-alt" onClick={() => ui.run(pauseJob(job.id), 'Paused.')}>Pause</button>}
                <button type="button" className="ag-btn is-alt" onClick={end}>{open ? 'End task' : 'Remove'}</button>
            </Head>

            {src.type === 'chat' && src.conversationId && (
                <button type="button" className="ag-from" onClick={() => ui.openConversation(src.conversationId)}>
                    <MessageSquare strokeWidth={1.9} />
                    <span>From chat: {src.conversationTitle || 'Untitled chat'}</span>
                </button>
            )}

            {persistOn && open && (
                <p className="ag-persist"><Repeat strokeWidth={2} />
                    <span><b>Persistent.</b> After the plan Argus tests the result and fixes what it finds, until the task is finished{job.persist.round ? ` (round ${Math.min(job.persist.round + 1, job.persist.max)} of ${job.persist.max})` : ` (up to ${job.persist.max} rounds)`}.</span>
                </p>
            )}
            {job.status === 'you' && <div className="ag-narrow"><ApprovalCard job={job} inJob /></div>}
            {job.status === 'wait' && (
                <section className="ag-card ag-banner">
                    <div><h2>Waiting for a free model</h2><p className="ag-soft">{job.wait || 'Every model is busy with other work. This task starts as soon as one is free.'}</p></div>
                </section>
            )}
            {job.status === 'stuck' && (
                <section className="ag-card ag-banner is-bad">
                    <div><h2>{outOfRounds ? 'Not finished yet' : 'Blocked'}</h2><p>{job.stuck || 'This step could not be finished.'}</p></div>
                    {!outOfRounds && job.suggest && <SuggestedFix job={job} />}
                    {!outOfRounds && <ReplyBox job={job} />}
                    <div className="ag-row">
                        <button type="button" className="ag-btn" onClick={() => ui.run(retryJob(job.id), outOfRounds ? 'Argus keeps going.' : 'Trying the step again.')}>{outOfRounds ? 'Keep going' : 'Retry step'}</button>
                        <button type="button" className="ag-btn is-alt" onClick={() => ui.run(skipStep(job.id), outOfRounds ? 'Accepted as it is.' : 'Step skipped.')}>{outOfRounds ? 'Accept as it is' : 'Skip step'}</button>
                        <button type="button" className="ag-btn is-alt" onClick={end}>End task</button>
                    </div>
                </section>
            )}
            {job.status === 'off' && (
                <section className="ag-card ag-banner">
                    <div><Status status="off" /><p className="ag-soft">Nothing happens until you resume it.</p></div>
                </section>
            )}

            {job.status === 'done' && (
                <section className="ag-card ag-result">
                    <div className="ag-result-head">
                        <Status status="done" />
                        {job.finishedAt ? <span className="ag-soft ag-sm">{when(job.finishedAt)}</span> : null}
                    </div>
                    {job.result ? <div className="ag-md ag-ext"><MessageContent content={job.result} /></div>
                        : <p className="ag-soft">{job.resultPreview || 'Finished. Each step below keeps its own result.'}</p>}
                    {Array.isArray(job.artifacts) && job.artifacts.length > 0 && <div className="ag-ext"><ArtifactList artifacts={job.artifacts} /></div>}
                    <div className="ag-row">
                        <button type="button" className="ag-btn is-alt" disabled={moving} onClick={toChat}><MessagesSquare strokeWidth={1.9} />Continue in chat</button>
                        <span className="ag-soft ag-sm">Opens a new chat that starts with this result.</span>
                    </div>
                </section>
            )}

            <div className="ag-cols">
                <section className="ag-card">
                    <h2>Plan</h2>
                    {steps.length ? (
                        <ol className="ag-steps">
                            {steps.map((s, i) => <Step key={`${i}:${s.t}`} job={job} step={s} index={i} open={open} />)}
                        </ol>
                    ) : <p className="ag-soft">Argus is working out the plan.</p>}
                    {open && <AddStep jobId={job.id} />}
                </section>
                <aside className="ag-stack">
                    <section className="ag-card">
                        <h2>Activity</h2>
                        <ul className="ag-mini">
                            {log.length ? log.slice(0, 10).map(l => <li key={l.id}><time>{when(l.ts)}</time><span>{l.t}</span></li>)
                                : <li className="is-none">Nothing yet.</li>}
                        </ul>
                    </section>
                    {job.goal && job.goal !== job.title && (
                        <section className="ag-card">
                            <h2>What you asked</h2>
                            <p className="ag-goal">{job.goal}</p>
                        </section>
                    )}
                    {(job.brief || (Array.isArray(job.replies) && job.replies.length > 0)) && (
                        <section className="ag-card">
                            <h2>Details</h2>
                            {job.brief ? <p className="ag-goal">{job.brief}</p> : null}
                            {Array.isArray(job.replies) && job.replies.length > 0 && (
                                <ul className="ag-mini ag-answers">
                                    {job.replies.map((r, i) => <li key={i}><time>{when(r.ts)}</time><span>You added: {r.t}</span></li>)}
                                </ul>
                            )}
                            {job.scheduleOn && src.type === 'schedule' && (
                                <button type="button" className="ag-sw" onClick={() => ui.go('schedules')}>Change them in Automations</button>
                            )}
                        </section>
                    )}
                    <section className="ag-card ag-askcard">
                        <h2>Ask Argus about this task</h2>
                        <AskArgus about={{ jobId: job.id, title: job.title }}
                            placeholder={job.status === 'stuck' ? 'Ask why it is blocked, or say what to change' : 'Ask about this task, or say what to change'}
                            suggestions={job.status === 'stuck' ? ['Find out why this is blocked and fix it.']
                                : job.status === 'done' ? ['Summarize what this task did.']
                                : ['How is this going?']} />
                    </section>
                </aside>
            </div>
        </>
    );
}
