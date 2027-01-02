import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Code2, Eye, MessagesSquare, Search } from 'lucide-react';
import { StatusIcon } from './bits';
import { ApprovalCard, SectionTitle, useUI } from './parts';
import TaskBox from './TaskBox';
import { DoneRow, JobCard } from './JobCards';
import { T12, clock, daysAgo, everyLabel, sendChat, useArgus, when } from '../../utils/argus';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const minutesOf = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };

/** In how long, in words a glance takes in. */
function until(ts) {
    const ms = ts - Date.now();
    if (ms <= 45000) return 'now';
    const min = Math.round(ms / 60000);
    if (min < 60) return `in ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `in ${h} h`;
    const d = daysAgo(ts) * -1;
    return d === 1 ? `tomorrow, ${clock(ts)}` : new Date(ts).toLocaleDateString([], { weekday: 'short' });
}

// Work to start from: each one fills the box with a sentence to finish.
const STARTERS = [
    { icon: Search, title: 'Research and write it up', line: 'Several sources, one report with links.', text: 'Research  and write me a report as a PDF.', caret: 9 },
    { icon: Code2, title: 'Build something', line: 'A script, a page or a game, tested until it works.', text: 'Build  and keep going until it works.', caret: 6 },
    { icon: Eye, title: 'Watch a page', line: 'Checks on a schedule and tells you what changed.', text: 'Check  every morning and tell me what changed.', caret: 6 },
    { icon: MessagesSquare, title: 'Pick up one of your chats', line: 'Finishes what a conversation started.', text: 'Read my chat about  and finish what was left open.', caret: 19 },
];

/** Hand Argus a task without leaving the page. */
function Desk({ busy }) {
    const ui = useUI();
    const [fill, setFill] = useState(null);
    const send = (say, { context, persist }) => {
        ui.run(sendChat(say, context, persist));
        ui.go('tasks');
    };
    return (
        <section className="ag-desk" aria-label="Give Argus a task">
            <TaskBox onSend={send} busy={busy} fill={fill} />
            <div className="ag-starters">
                {STARTERS.map(s => (
                    <button key={s.title} type="button" onClick={() => setFill({ text: s.text, caret: s.caret, n: Date.now() })}>
                        <span className="ag-starter-ic"><s.icon strokeWidth={1.9} /></span>
                        <span><b>{s.title}</b><small>{s.line}</small></span>
                    </button>
                ))}
            </div>
        </section>
    );
}

/** Today as one line: when Argus runs, the quiet hours, and where the day is now. */
function DayTrack({ schedules, prefs }) {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const dow = now.getDay();
    const marks = useMemo(() => {
        const out = [];
        for (const s of schedules || []) {
            if (!s.on) continue;
            if (Array.isArray(s.days) && s.days.length && !s.days.includes(dow)) continue;
            if (s.every > 0) {
                const step = Math.max(5, s.every);
                for (let m = minutesOf(s.time) % step, n = 0; m < 1440 && n < 96; m += step, n++) out.push({ m, s, small: true });
            } else out.push({ m: minutesOf(s.time), s });
        }
        return out;
    }, [schedules, dow]);
    const quiet = useMemo(() => {
        if (!prefs || !prefs.quietFrom || !prefs.quietTo) return [];
        const a = minutesOf(prefs.quietFrom), b = minutesOf(prefs.quietTo);
        if (a === b) return [];
        return a < b ? [[a, b]] : [[0, b], [a, 1440]];
    }, [prefs]);
    const pct = (m) => `${(m / 1440) * 100}%`;
    const main = marks.filter(k => !k.small);
    const next = (schedules || []).filter(s => s.on && s.nextAt).sort((a, b) => a.nextAt - b.nextAt)[0];
    return (
        <div className="ag-day">
            <div className="ag-day-hd">
                <span className="ag-day-lbl">Today</span>
                <span className="ag-day-count">{main.length ? plural(main.length, 'scheduled run', 'scheduled runs') : marks.length ? 'Repeating runs' : 'Nothing scheduled'}</span>
                <span className="ag-day-clock">{clock(now.getTime())}</span>
            </div>
            <div className="ag-day-track" role="img" aria-label={`Today: ${main.length ? `${plural(main.length, 'scheduled run', 'scheduled runs')}` : 'nothing scheduled'}; it is ${clock(now.getTime())}`}>
                {quiet.map(([a, b], i) => <i key={`q${i}`} className="ag-day-quiet" style={{ left: pct(a), width: pct(b - a) }} title={`Quiet hours: approvals wait until ${T12(prefs.quietTo)}`} />)}
                <i className="ag-day-past" style={{ width: pct(nowMin) }} />
                {marks.map((k, i) => (
                    <i key={i} className={`ag-day-mark${k.small ? ' is-small' : ''}${k.m <= nowMin ? ' is-past' : ''}`} style={{ left: pct(k.m) }}
                        title={`${T12(`${Math.floor(k.m / 60)}:${String(k.m % 60).padStart(2, '0')}`)} · ${k.s.text}`} />
                ))}
                <i className="ag-day-now" style={{ left: pct(nowMin) }} />
            </div>
            <div className="ag-day-hours" aria-hidden="true">
                <span>12 AM</span><span>6 AM</span><span>Noon</span><span>6 PM</span><span>12 AM</span>
            </div>
            <div className="ag-day-next">
                <span className="ag-day-ic"><CalendarClock strokeWidth={1.9} /></span>
                {next ? (
                    <>
                        <span className="ag-day-when"><b>Next run {until(next.nextAt)}</b><small>{when(next.nextAt)}, {clock(next.nextAt)}</small></span>
                        <span className="ag-day-what">{next.text}</span>
                    </>
                ) : <span className="ag-day-what is-none">Nothing is scheduled. Say “every morning at 8 …” and Argus adds an automation.</span>}
            </div>
        </div>
    );
}

const WHO_DOT = { you: 'is-you', told: 'is-told', own: '' };

export default function Overview({ snap }) {
    const ui = useUI();
    const chatBusy = useArgus(s => !!s.live) || !!(snap.chat && snap.chat.busy);
    const jobs = snap.jobs || [];
    const asking = jobs.filter(j => j.status === 'you');
    const open = jobs.filter(j => !/^(you|done)$/.test(j.status));
    const done = jobs.filter(j => j.status === 'done').slice(0, 6);
    const upcoming = (snap.schedules || []).filter(s => s.on && s.nextAt).sort((a, b) => a.nextAt - b.nextAt).slice(0, 4);
    const log = (snap.log || []).slice(0, 6);
    const name = (snap.me && snap.me.name) || '';
    const n = asking.length;
    const running = open.filter(j => j.status === 'work' || j.status === 'wait').length;
    const blocked = open.filter(j => j.status === 'stuck').length;
    const needs = n ? `${plural(n, 'task is', 'tasks are')} waiting for your approval.` : 'Nothing is waiting on you.';
    const state = running ? `${plural(running, 'task is', 'tasks are')} in progress${blocked ? `, ${blocked} blocked` : ''}.`
        : blocked ? `${plural(blocked, 'task is', 'tasks are')} blocked.` : 'No tasks are running.';

    return (
        <>
            <header className="ag-hello">
                <h1>{greeting()}{name ? `, ${name}` : ''}</h1>
                <p className={n ? 'is-ask' : ''}>{needs} <span className="ag-soft">{state}</span></p>
            </header>

            <div className="ag-hero">
                <Desk busy={chatBusy} />
                <DayTrack schedules={snap.schedules} prefs={snap.prefs} />
            </div>

            {n > 0 && (
                <section className="ag-sec" aria-label="Approvals">
                    <SectionTitle tone="ask" count={n}>Needs your approval</SectionTitle>
                    <div className="ag-apps">{asking.map(j => <ApprovalCard key={j.id} job={j} />)}</div>
                </section>
            )}

            <div className="ag-cols">
                <div className="ag-stack is-wide">
                    <section className="ag-sec">
                        <SectionTitle count={open.length || null}>In progress</SectionTitle>
                        {open.length ? <div className="ag-joblist">{open.map(j => <JobCard key={j.id} job={j} />)}</div> : (
                            <div className="ag-quiet">
                                <StatusIcon status="plan" size={20} />
                                <p><b>No tasks running.</b> Describe one above. Argus shows you the plan first, then works through it and stops where your permissions say so.</p>
                            </div>
                        )}
                    </section>
                    {done.length > 0 && (
                        <section className="ag-sec">
                            <SectionTitle count={jobs.filter(j => j.status === 'done').length} action="All activity" onAction={() => ui.go('activity')}>Finished</SectionTitle>
                            <div className="ag-card ag-donelist">{done.map(j => <DoneRow key={j.id} job={j} />)}</div>
                        </section>
                    )}
                </div>

                <aside className="ag-stack">
                    <section className="ag-sec">
                        <SectionTitle action="Automations" onAction={() => ui.go('schedules')}>Coming up</SectionTitle>
                        <div className="ag-card">
                            {upcoming.length ? (
                                <ul className="ag-up">
                                    {upcoming.map(s => (
                                        <li key={s.id}>
                                            <time>{s.every ? everyLabel(s.every).replace('Every ', 'Every\u00a0') : T12(s.time)}</time>
                                            <span>{s.text}</span>
                                            <small>{until(s.nextAt)}{s.auto ? '' : ', asks first'}</small>
                                        </li>
                                    ))}
                                </ul>
                            ) : <p className="ag-soft ag-sm">No schedule is switched on.</p>}
                        </div>
                    </section>
                    <section className="ag-sec">
                        <SectionTitle action="See all" onAction={() => ui.go('activity')}>Latest</SectionTitle>
                        <div className="ag-card">
                            {log.length ? (
                                <ul className="ag-feed">
                                    {log.map(l => (
                                        <li key={l.id} className={WHO_DOT[l.w] || ''}>
                                            <i aria-hidden="true" />
                                            <span>{l.t}</span>
                                            <time>{when(l.ts)}</time>
                                        </li>
                                    ))}
                                </ul>
                            ) : <p className="ag-soft ag-sm">What Argus does is listed here, with who approved it.</p>}
                        </div>
                    </section>
                </aside>
            </div>
        </>
    );
}
