import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, CalendarClock, Check, ChevronRight, CornerDownLeft, Eraser, MessageSquare, MessagesSquare, Repeat, Trash2, X } from 'lucide-react';
import './argus-chat.css';
import MessageContent from '../chat/MessageContent';
import { ArgusMark, RunBar, Status, Tag, stepLine } from './bits';
import { ApprovalCard, Head, PlanList, SectionTitle, Seg, StatusPill, useUI } from './parts';
import TaskBox from './TaskBox';
import { DoneRow, JobCard } from './JobCards';
import {
    clearChat, clearDone, clock, dayLabel, discardPlan, dropQueued, moveToChat, scheduleLine, sendChat, sendQueuedNow, startPlan, stopChat, useArgus,
} from '../../utils/argus';

const toolWord = (name) => String(name || 'tool').replace(/_/g, ' ');
const PAGE = 30;
const EXAMPLES = [
    'Fix the automation that is blocked and test it',
    'Every weekday at 8 AM, collect the security news and write me a one-page PDF',
    'Research three options for hosting a small website and compare them in a report',
];

/**
 * Text that arrives in bursts, shown a little each frame. A hidden tab gets no
 * frames, so a timer carries on there; the text is never held back for one.
 */
function useSmoothText(target) {
    const [shown, setShown] = useState(target || '');
    const at = useRef({ target: target || '', len: (target || '').length });
    at.current.target = target || '';
    useEffect(() => {
        let frame = 0, timer = 0, stopped = false;
        const tick = () => {
            if (stopped) return;
            clearTimeout(timer); cancelAnimationFrame(frame);
            const t = at.current.target;
            if (at.current.len > t.length) at.current.len = t.length;            // rewound
            if (at.current.len < t.length) {
                const left = t.length - at.current.len;
                at.current.len += document.hidden ? left : Math.max(2, Math.ceil(left * 0.2));
            }
            setShown((was) => { const next = t.slice(0, at.current.len); return next === was ? was : next; });
            if (document.hidden) timer = setTimeout(tick, 250);
            // A frame when the tab draws; the timer is for a tab that does not.
            else { frame = requestAnimationFrame(tick); timer = setTimeout(tick, 400); }
        };
        tick();
        document.addEventListener('visibilitychange', tick);
        return () => { stopped = true; clearTimeout(timer); cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', tick); };
    }, []);
    return shown;
}

/** What Argus is doing right now, in a few words. */
function phaseOf(live, about) {
    const tools = (live && live.tools) || [];
    const running = tools.filter(t => t.status === 'running').slice(-1)[0];
    if (running) return running.purpose || `Using ${toolWord(running.name)}`;
    if (live && live.text) return 'Writing the answer';
    if (tools.length) return 'Thinking it over';
    if (about) return about.kind === 'schedule' ? 'Reading the automation' : 'Reading the task';
    return 'Thinking';
}

/** Argus at work, as the last entry of the conversation: its mark in motion, what it does, what it says. */
function Working({ live, about }) {
    const text = useSmoothText((live && live.text) || '');
    const tools = ((live && live.tools) || []).slice(-4);
    const phase = phaseOf(live, about);
    return (
        <div className="ag-msg is-it is-live" role="status" aria-live="polite">
            <span className="ag-msg-av"><span className="ag-orb"><i aria-hidden="true" /><ArgusMark size={22} /></span></span>
            <div className="ag-msg-body">
                <p className="ag-phase"><span key={phase}>{phase}</span></p>
                {tools.length > 0 && (
                    <ul className="ag-ltools">
                        {tools.map(t => (
                            <li key={t.id} className={`is-${t.status === 'running' ? 'running' : t.status === 'failed' ? 'failed' : 'ok'}`}>
                                {t.status === 'running' ? <i className="ag-spin" aria-hidden="true" /> : t.status === 'failed' ? <X strokeWidth={2.6} /> : <Check strokeWidth={2.6} />}
                                <span>{t.purpose || toolWord(t.name)}</span>
                            </li>
                        ))}
                    </ul>
                )}
                {text ? <div className="ag-md ag-ext ag-live-text"><MessageContent content={text} isStreaming /></div> : null}
            </div>
        </div>
    );
}

/** A plan from before tasks started by themselves: it still waits for Start. */
function PlanCard({ msg }) {
    const ui = useUI();
    const [busy, setBusy] = useState('');
    const plan = msg.plan;
    const [persist, setPersist] = useState(!!plan.persist);
    const start = () => {
        if (busy) return;
        setBusy('start');
        // It starts where you are; the card turns into the task's live state.
        ui.run(startPlan(msg.id, { persist }), plan.schedule ? 'Automation added.' : 'Task started.').finally(() => setBusy(''));
    };
    const drop = () => {
        if (busy) return;
        setBusy('drop');
        ui.run(discardPlan(msg.id)).finally(() => setBusy(''));
    };
    return (
        <div className="ag-card ag-plan ag-msg-plan">
            <div className="ag-plan-hd">
                <div><h2>{plan.title}</h2></div>
                <Tag>Plan</Tag>
            </div>
            {plan.schedule && <p className="ag-plan-when"><CalendarClock strokeWidth={1.9} />{scheduleLine(plan.schedule)}</p>}
            <PlanList steps={plan.steps} />
            {msg.t ? <p className="ag-soft ag-sm">{msg.t}</p> : null}
            <div className="ag-row ag-plan-foot">
                <button type="button" className="ag-btn" disabled={!!busy} onClick={start}>{plan.schedule ? 'Add automation' : 'Start task'}</button>
                <button type="button" className="ag-btn is-alt" disabled={!!busy} onClick={drop}>Discard</button>
                <button type="button" className="ag-opt is-switch" aria-pressed={persist} onClick={() => setPersist(v => !v)}
                    title="After the plan, Argus tests the result and keeps fixing until the task is really finished">
                    <Repeat strokeWidth={2} /><span>Persistent</span><i aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}

/** A task Argus started from the conversation: how it is doing, without leaving the conversation. */
function StartedCard({ plan, job, fresh }) {
    const ui = useUI();
    if (!job) {
        return (
            <div className="ag-started is-gone">
                <div className="ag-started-top"><b>{plan.title || plan.short || 'Task'}</b><span className="ag-soft">{fresh ? 'Starting' : 'Task ended'}</span></div>
            </div>
        );
    }
    const steps = job.steps || [];
    const cur = steps[Math.min(job.at || 0, Math.max(0, steps.length - 1))] || {};
    const tool = job.live && (job.live.tools || []).filter(t => t.status === 'running').slice(-1)[0];
    const line = job.status === 'done' ? (job.resultPreview || '')
        : job.status === 'you' ? 'Waiting for your approval.'
        : job.status === 'wait' ? (job.wait || 'Waiting for a free model.')
        : job.status === 'stuck' ? (job.stuck || 'This step could not be finished.')
        : job.status === 'off' ? 'Paused.'
        : tool ? (tool.purpose || toolWord(tool.name)) : (cur.t || '');
    return (
        <div className={`ag-started is-${job.status}`}>
            <div className="ag-started-top">
                <b>{job.title || plan.title}</b>
                <StatusPill status={job.status} label={job.status === 'wait' ? 'Waiting for a model' : undefined} />
            </div>
            <RunBar job={job} />
            <div className="ag-started-now">
                <span className="ag-started-step">{stepLine(job)}</span>
                <span className="ag-started-line">{line}</span>
                <button type="button" className="ag-started-view" onClick={() => ui.go('job', job.id)}>{job.status === 'you' ? 'Review' : 'View'}<ChevronRight strokeWidth={2} /></button>
            </div>
        </div>
    );
}

function AutomationAdded({ plan }) {
    const ui = useUI();
    return (
        <div className="ag-started is-auto">
            <div className="ag-started-now">
                <CalendarClock strokeWidth={1.9} />
                <span className="ag-started-step">Automation added</span>
                <span className="ag-started-line">{plan.schedule ? scheduleLine(plan.schedule) : (plan.title || '')}</span>
                <button type="button" className="ag-started-view" onClick={() => ui.go('schedules')}>Automations<ChevronRight strokeWidth={2} /></button>
            </div>
        </div>
    );
}

/** What you wrote: the text, and what it was about. */
function MineMsg({ msg }) {
    const about = msg.about && msg.about.title ? msg.about : null;
    const ctx = msg.context ? (msg.context.title || 'A chat') : '';
    return (
        <div className="ag-msg is-me">
            <div className="ag-bubble">
                {(about || ctx) && (
                    <span className="ag-bubble-tags">
                        {about && <span className="ag-about" title={about.title}>About: {about.title}</span>}
                        {ctx && <span className="ag-about" title={ctx}><MessageSquare strokeWidth={1.9} />{ctx}</span>}
                    </span>
                )}
                <p>{msg.t}</p>
            </div>
            {msg.ts ? <time className="ag-msg-when">{clock(msg.ts)}</time> : null}
        </div>
    );
}

/** What Argus said: an answer, a task it started, or a plan that still waits. */
function ArgusMsg({ msg, ask, job }) {
    const ui = useUI();
    const [busy, setBusy] = useState(false);
    const plan = msg.plan;
    const waiting = plan && !plan.on && !plan.scheduleId && !plan.dropped;
    const move = () => {
        if (busy) return;
        setBusy(true);
        ui.run(moveToChat({ title: ask || 'From Argus', ask, answer: msg.t }).then((id) => ui.openConversation(id))).finally(() => setBusy(false));
    };
    return (
        <div className={`ag-msg is-it${msg.error ? ' is-error' : ''}`}>
            <span className="ag-msg-av"><ArgusMark size={26} /></span>
            <div className="ag-msg-body">
                {waiting ? <PlanCard msg={msg} /> : (
                    <>
                        {msg.t ? <div className="ag-md ag-ext"><MessageContent content={msg.t} /></div> : null}
                        {plan && plan.on ? <StartedCard plan={plan} job={job} fresh={!!msg.ts && Date.now() - msg.ts < 20000} /> : null}
                        {plan && plan.scheduleId ? <AutomationAdded plan={plan} /> : null}
                        {plan && plan.dropped ? <p className="ag-soft ag-sm">Plan discarded: {plan.title}</p> : null}
                    </>
                )}
                <div className="ag-msg-foot">
                    {msg.ts ? <time className="ag-msg-when">{clock(msg.ts)}</time> : null}
                    {!plan && !msg.error && msg.t ? <button type="button" className="ag-msg-act" disabled={busy} onClick={move}><MessagesSquare strokeWidth={1.9} />Continue in chat</button> : null}
                </div>
            </div>
        </div>
    );
}

/** Messages written while Argus was busy: they go out in this order. */
function Queue() {
    const ui = useUI();
    const queue = useArgus(s => s.queue);
    if (!queue || !queue.length) return null;
    return (
        <ul className="ag-queue" aria-label="Queued messages">
            {queue.map((q, i) => (
                <li key={q.id} className={q.failed ? 'is-failed' : ''}>
                    <span className="ag-q-tag" title={q.failed || undefined}>{q.failed ? 'Not sent' : i === 0 ? 'Next' : 'Queued'}</span>
                    <span className="ag-q-text">{q.about && q.about.title ? <em>About: {q.about.title}. </em> : null}{q.text}</span>
                    <button type="button" className="ag-q-now" onClick={() => ui.run(sendQueuedNow(q.id))}
                        title={q.failed ? q.failed : 'Stop what Argus is doing and send this now'}>
                        <CornerDownLeft strokeWidth={2} /><span>{q.failed ? 'Try again' : 'Send now'}</span>
                    </button>
                    <button type="button" className="ag-x" aria-label="Remove from the queue" title="Remove" onClick={() => dropQueued(q.id)}><X strokeWidth={2} /></button>
                </li>
            ))}
        </ul>
    );
}

/** Nothing said yet: what this is, and three ways to begin. */
function Hint({ onPick }) {
    return (
        <div className="ag-hint">
            <ArgusMark size={34} />
            <div>
                <b>Talk to Argus like a colleague.</b>
                <p className="ag-soft">Ask for a task, change one that is running, or fix an automation. Tasks start by themselves and you can keep typing while Argus works.</p>
            </div>
            <div className="ag-hint-ex">
                {EXAMPLES.map(x => <button key={x} type="button" onClick={() => onPick(x)}>{x}</button>)}
            </div>
        </div>
    );
}

/** The conversation: it scrolls on its own and keeps to its end while text arrives, unless you scrolled up. */
function Thread({ messages, jobsById, busy, live, onPick }) {
    const [count, setCount] = useState(PAGE);
    const [away, setAway] = useState(false);
    const box = useRef(null);
    const inner = useRef(null);
    const stick = useRef(true);
    const toEnd = useCallback(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, []);

    const onScroll = () => {
        const el = box.current;
        if (!el) return;
        const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        stick.current = atEnd;
        setAway(v => (v === !atEnd ? v : !atEnd));
    };
    // Anything that makes the conversation taller (streamed text, a card) keeps the end in view.
    useLayoutEffect(() => {
        toEnd();
        if (typeof ResizeObserver === 'undefined' || !inner.current) return undefined;
        const ro = new ResizeObserver(() => { if (stick.current) toEnd(); });
        ro.observe(inner.current);
        if (box.current) ro.observe(box.current);
        return () => ro.disconnect();
    }, [toEnd]);
    // Your own message always brings the end back.
    const lastMine = useMemo(() => { for (let i = messages.length - 1; i >= 0; i--) if (messages[i].r === 'me') return messages[i].id; return ''; }, [messages]);
    useLayoutEffect(() => { stick.current = true; setAway(false); toEnd(); }, [lastMine, toEnd]);

    const from = Math.max(0, messages.length - count);
    const shown = messages.slice(from);
    const showEarlier = () => {
        const el = box.current;
        const before = el ? el.scrollHeight - el.scrollTop : 0;
        stick.current = false;
        setCount(c => c + PAGE);
        // Stay on the message you were reading.
        requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - before; });
    };
    const lastAbout = (() => { for (let i = messages.length - 1; i >= 0; i--) if (messages[i].r === 'me') return messages[i].about || null; return null; })();
    const askOf = (i) => { for (let k = i - 1; k >= 0; k--) if (messages[k].r === 'me') return messages[k].t; return ''; };
    const empty = !messages.length && !busy;
    let day = '';

    return (
        <div className="ag-thread-wrap">
            <div className="ag-thread" ref={box} onScroll={onScroll} role="log" aria-label="Conversation with Argus" tabIndex={0}>
                <div className="ag-thread-in" ref={inner}>
                    {empty && <Hint onPick={onPick} />}
                    {from > 0 && <button type="button" className="ag-earlier" onClick={showEarlier}>Show earlier ({from})</button>}
                    {shown.map((m, k) => {
                        const label = m.ts ? dayLabel(m.ts) : '';
                        const sep = label && label !== day ? <div className="ag-daysep" key={`d-${m.id}`}><span>{label}</span></div> : null;
                        if (label) day = label;
                        return (
                            <React.Fragment key={m.id}>
                                {sep}
                                {m.r === 'me' ? <MineMsg msg={m} />
                                    : <ArgusMsg msg={m} ask={askOf(from + k)} job={m.plan && m.plan.on ? jobsById[m.plan.on] : null} />}
                            </React.Fragment>
                        );
                    })}
                    {busy && <Working live={live} about={lastAbout} />}
                </div>
            </div>
            {away && <button type="button" className="ag-jump" onClick={() => { stick.current = true; setAway(false); toEnd(); }}><ArrowDown strokeWidth={2.2} />Latest</button>}
        </div>
    );
}

export default function Tasks({ snap }) {
    const ui = useUI();
    const live = useArgus(s => s.live);
    const draft = useArgus(s => s.draft);
    const setDraft = useArgus(s => s.setDraft);
    const queued = useArgus(s => (s.queue || []).length);
    const chat = snap.chat || { messages: [], busy: false };
    const busy = !!chat.busy || !!live;
    const [show, setShow] = useState('active');
    const [fill, setFill] = useState(null);

    // A text handed over from another screen ("Ask about this task").
    useEffect(() => {
        if (!draft) return;
        setFill({ text: draft, n: Date.now() });
        setDraft('');
    }, [draft]);

    const messages = chat.messages || [];
    const jobs = snap.jobs || [];
    const jobsById = useMemo(() => Object.fromEntries(jobs.map(j => [j.id, j])), [jobs]);
    const asking = jobs.filter(j => j.status === 'you');
    const open = jobs.filter(j => !/^(you|done)$/.test(j.status));
    const done = jobs.filter(j => j.status === 'done');
    // While Argus is answering, this puts the message in the queue.
    const send = (say, { context, persist }) => ui.run(sendChat(say, context, persist));
    const pick = useCallback((text) => setFill({ text, n: Date.now() }), []);
    const clearTalk = async () => {
        const ok = await ui.confirm({ title: 'Clear the conversation?', message: 'The messages between you and Argus are removed. Tasks and automations stay as they are.', confirmText: 'Clear', variant: 'warning' });
        if (ok) ui.run(clearChat(), 'Conversation cleared.');
    };
    const clearFinished = async () => {
        const ok = await ui.confirm({ title: 'Clear finished tasks?', message: 'Every finished task is removed from the list, together with its results and files. The activity log keeps what was done.', confirmText: 'Clear finished', variant: 'warning' });
        if (ok) ui.run(clearDone().then(r => ui.say(r && r.removed ? `${r.removed} finished ${r.removed === 1 ? 'task' : 'tasks'} removed.` : 'Finished tasks cleared.', 'success')));
    };

    return (
        <>
            <Head title="Tasks" sub="Tell Argus what you need. Tasks start by themselves, and it stops where your permissions say so.">
                <Seg label="Show" value={show} onChange={setShow} options={[['active', `Active${asking.length + open.length ? ` ${asking.length + open.length}` : ''}`], ['done', `Finished${done.length ? ` ${done.length}` : ''}`], ['all', 'All']]} />
            </Head>

            <section className={`ag-chat${busy ? ' is-working' : ''}`} aria-label="Argus">
                <header className="ag-chat-hd">
                    <span className="ag-chat-who"><i aria-hidden="true" />{busy ? 'Argus is working' : 'Argus'}</span>
                    {queued > 0 && <span className="ag-count">{queued} queued</span>}
                    {messages.length > 0 && (
                        <button type="button" className="ag-chat-clear" disabled={busy} onClick={clearTalk} title={busy ? 'Wait until Argus has answered' : 'Remove the messages of this conversation'}>
                            <Eraser strokeWidth={1.9} /><span>Clear conversation</span>
                        </button>
                    )}
                </header>
                <Thread messages={messages} jobsById={jobsById} busy={busy} live={live} onPick={pick} />
                <Queue />
                <div className="ag-chat-desk">
                    <TaskBox onSend={send} onStop={() => ui.run(stopChat())} busy={busy} fill={fill}
                        placeholder={busy ? 'Keep typing: it is sent when Argus is free' : 'Message Argus'} autoFocus />
                </div>
            </section>

            {show !== 'done' && asking.length > 0 && (
                <section className="ag-sec" aria-label="Approvals">
                    <SectionTitle tone="ask" count={asking.length}>Needs your approval</SectionTitle>
                    <div className="ag-apps">{asking.map(j => <ApprovalCard key={j.id} job={j} />)}</div>
                </section>
            )}
            {show !== 'done' && (
                <section className="ag-sec">
                    <SectionTitle count={open.length || null}>In progress</SectionTitle>
                    {open.length ? <div className="ag-joblist">{open.map(j => <JobCard key={j.id} job={j} />)}</div> : (
                        <div className="ag-quiet">
                            <Status status="plan" label="" />
                            <p><b>No tasks running.</b> Ask for one above: a report, a script, a page to watch, a website to build. Switch on Persistent and Argus keeps testing and fixing until it is finished.</p>
                        </div>
                    )}
                </section>
            )}
            {show !== 'active' && (
                <section className="ag-sec">
                    <div className="ag-sec-hd">
                        <h2>Finished</h2>
                        {done.length ? <span className="ag-count">{done.length}</span> : null}
                        {done.length > 0 && <button type="button" className="ag-sec-more ag-sec-clear" onClick={clearFinished}><Trash2 strokeWidth={1.9} />Clear finished</button>}
                    </div>
                    {done.length ? <div className="ag-card ag-donelist">{done.map(j => <DoneRow key={j.id} job={j} />)}</div>
                        : <div className="ag-quiet"><Status status="done" label="" /><p>Nothing finished yet. Finished tasks keep their result and files here.</p></div>}
                </section>
            )}
        </>
    );
}
