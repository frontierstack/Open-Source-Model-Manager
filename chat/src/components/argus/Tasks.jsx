import React, { useEffect, useRef, useState } from 'react';
import { CalendarClock, MessageSquare, MessagesSquare, Repeat, X } from 'lucide-react';
import MessageContent from '../chat/MessageContent';
import { ArgusMark, Status, Tag } from './bits';
import { ApprovalCard, Head, PlanList, SectionTitle, Seg, useUI } from './parts';
import TaskBox from './TaskBox';
import { DoneRow, JobCard } from './JobCards';
import { discardPlan, moveToChat, scheduleLine, sendChat, startPlan, stopChat, useArgus } from '../../utils/argus';

const toolWord = (name) => String(name || 'tool').replace(/_/g, ' ');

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

/** Argus is working out the plan, or answering. */
function Working({ live }) {
    const text = useSmoothText((live && live.text) || '');
    const tools = (live && live.tools) || [];
    return (
        <div className="ag-card ag-reply" role="status" aria-live="polite">
            <ArgusMark size={28} />
            <div>
                {tools.length > 0 && (
                    <div className="ag-tools">
                        {tools.slice(-5).map(t => <div key={t.id} className={`ag-tool is-${t.status}`}><i aria-hidden="true" /><span>{t.purpose || toolWord(t.name)}</span></div>)}
                    </div>
                )}
                {text ? <div className="ag-md ag-ext"><MessageContent content={text} isStreaming /></div>
                    : tools.length ? null : <p className="ag-soft ag-thinking"><span /><span /><span />Working out the plan</p>}
            </div>
        </div>
    );
}

/** A plan that waits for Start: the steps, where it asks, and how far it goes. */
function PlanCard({ msg, ask }) {
    const ui = useUI();
    const [busy, setBusy] = useState('');
    const plan = msg.plan;
    const [persist, setPersist] = useState(!!plan.persist);
    const start = () => {
        if (busy) return;
        setBusy('start');
        ui.run(startPlan(msg.id, { persist }).then((r) => { if (r && r.job && r.job.id) ui.go('job', r.job.id); }), plan.schedule ? 'Schedule added.' : 'Task started.').finally(() => setBusy(''));
    };
    const drop = () => {
        if (busy) return;
        setBusy('drop');
        ui.run(discardPlan(msg.id)).finally(() => setBusy(''));
    };
    return (
        <div className="ag-card ag-plan">
            <div className="ag-plan-hd">
                <div>
                    <h2>{plan.title}</h2>
                    {ask ? <p className="ag-soft ag-sm ag-plan-ask">{ask}</p> : null}
                </div>
                <Tag>Plan</Tag>
            </div>
            {plan.schedule && <p className="ag-plan-when"><CalendarClock strokeWidth={1.9} />{scheduleLine(plan.schedule)}</p>}
            <PlanList steps={plan.steps} />
            {msg.t ? <p className="ag-soft ag-sm">{msg.t}</p> : null}
            <div className="ag-row ag-plan-foot">
                <button type="button" className="ag-btn" disabled={!!busy} onClick={start}>{plan.schedule ? 'Add schedule' : 'Start task'}</button>
                <button type="button" className="ag-btn is-alt" disabled={!!busy} onClick={drop}>Discard</button>
                <button type="button" className="ag-opt is-switch" aria-pressed={persist} onClick={() => setPersist(v => !v)}
                    title="After the plan, Argus tests the result and keeps fixing until the task is really finished">
                    <Repeat strokeWidth={2} /><span>Persistent</span><i aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}

/** Something Argus answered instead of planning: read it here, or take it into a chat. */
function Answer({ msg, ask, onClose }) {
    const ui = useUI();
    const [busy, setBusy] = useState(false);
    const move = () => {
        if (busy) return;
        setBusy(true);
        ui.run(moveToChat({ title: ask || 'From Argus', ask, answer: msg.t }).then((id) => ui.openConversation(id))).finally(() => setBusy(false));
    };
    return (
        <div className={`ag-card ag-reply${msg.error ? ' is-error' : ''}`}>
            <ArgusMark size={28} />
            <div>
                {ask ? <p className="ag-soft ag-sm">{ask}</p> : null}
                <div className="ag-md ag-ext"><MessageContent content={msg.t || ''} /></div>
                <div className="ag-row">
                    {!msg.error && <button type="button" className="ag-btn is-alt" disabled={busy} onClick={move}><MessagesSquare strokeWidth={1.9} />Continue in chat</button>}
                    <button type="button" className="ag-btn is-link" onClick={onClose}>Dismiss</button>
                </div>
            </div>
            <button type="button" className="ag-x ag-reply-x" aria-label="Dismiss" onClick={onClose}><X strokeWidth={2} /></button>
        </div>
    );
}

const SEEN_KEY = 'argus-answer-seen';

export default function Tasks({ snap }) {
    const ui = useUI();
    const live = useArgus(s => s.live);
    const draft = useArgus(s => s.draft);
    const setDraft = useArgus(s => s.setDraft);
    const chat = snap.chat || { messages: [], busy: false };
    const busy = !!chat.busy || !!live;
    const [show, setShow] = useState('active');
    const [fill, setFill] = useState(null);
    const [seen, setSeen] = useState(() => { try { return sessionStorage.getItem(SEEN_KEY) || ''; } catch (_) { return ''; } });

    // A text handed over from another screen ("Ask about this task").
    useEffect(() => {
        if (!draft) return;
        setFill({ text: draft, n: Date.now() });
        setDraft('');
    }, [draft]);

    const messages = chat.messages || [];
    const askOf = (i) => { for (let k = i - 1; k >= 0; k--) if (messages[k].r === 'me') return messages[k].t; return ''; };
    const plans = messages.map((m, i) => ({ m, i })).filter(({ m }) => m.r === 'it' && m.plan && !m.plan.on && !m.plan.scheduleId && !m.plan.dropped).reverse();
    const lastIdx = messages.length - 1;
    const last = messages[lastIdx];
    const answer = !busy && last && last.r === 'it' && !last.plan && last.id !== seen ? last : null;
    const dismiss = () => { if (!answer) return; setSeen(answer.id); try { sessionStorage.setItem(SEEN_KEY, answer.id); } catch (_) { /* private mode */ } };

    const jobs = snap.jobs || [];
    const asking = jobs.filter(j => j.status === 'you');
    const open = jobs.filter(j => !/^(you|done)$/.test(j.status));
    const done = jobs.filter(j => j.status === 'done');
    const send = (say, { context, persist }) => ui.run(sendChat(say, context, persist));

    return (
        <>
            <Head title="Tasks" sub="Give Argus a task. You see the plan before it starts, and it stops where your permissions say so.">
                <Seg label="Show" value={show} onChange={setShow} options={[['active', `Active${asking.length + open.length ? ` ${asking.length + open.length}` : ''}`], ['done', `Finished${done.length ? ` ${done.length}` : ''}`], ['all', 'All']]} />
            </Head>

            <div className="ag-hero">
                <div className="ag-desk"><TaskBox onSend={send} onStop={() => ui.run(stopChat())} busy={busy} fill={fill} placeholder="Describe a task" autoFocus /></div>
            </div>

            {busy && <Working live={live} />}
            {answer && <Answer msg={answer} ask={askOf(lastIdx)} onClose={dismiss} />}
            {plans.length > 0 && (
                <section className="ag-sec">
                    <SectionTitle count={plans.length}>Plans waiting for you</SectionTitle>
                    <div className="ag-joblist">{plans.map(({ m, i }) => <PlanCard key={m.id} msg={m} ask={askOf(i)} />)}</div>
                </section>
            )}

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
                            <p><b>No tasks running.</b> Describe one above: a report, a script, a page to watch, a website to build. Switch on Persistent and Argus keeps testing and fixing until it is finished.</p>
                        </div>
                    )}
                </section>
            )}
            {show !== 'active' && (
                <section className="ag-sec">
                    <SectionTitle count={done.length || null}>Finished</SectionTitle>
                    {done.length ? <div className="ag-card ag-donelist">{done.map(j => <DoneRow key={j.id} job={j} />)}</div>
                        : <div className="ag-quiet"><Status status="done" label="" /><p>Nothing finished yet. Finished tasks keep their result and files here.</p></div>}
                </section>
            )}
        </>
    );
}
