// The team of a reply: who is working, the goals they share, what they wrote
// to each other and what they found. One folded bar; opened, one board with a
// tab per kind of thing. `LiveTeam` while the reply runs, `TeamRecord` after.
import React, { useState } from 'react';
import { ChevronDown, PenLine, Bot, Eye, Check, X, Activity, ListChecks, MessagesSquare, Lightbulb, ArrowRight } from 'lucide-react';
import { ToolTile } from './ToolIconStack';
import SmoothCollapse from './SmoothCollapse';
import { modelCopyLabel } from '../../utils/modelDisplayName';

const agentModelLabel = modelCopyLabel;
export function fmtSecs(sec) {
    if (!(sec >= 0.1)) return '';
    if (sec < 60) return `${Math.round(sec)}s`;
    return `${Math.floor(sec / 60)}m ${String(Math.round(sec % 60)).padStart(2, '0')}s`;
}
const fmtClock = (ms) => (ms > 0 ? fmtSecs(Math.max(1, ms / 1000)) : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const personLabel = (n) => (n === 'lead' ? 'Lead' : n === 'all' ? 'everyone' : String(n || ''));

// What to call the team: one model running copies of itself, a pair, or several.
export function teamLabel(names, live) {
    const n = new Set((names || []).filter(Boolean)).size;
    const base = n <= 1 ? 'Parallel agents' : n === 2 ? 'Two models' : `${n} models`;
    return live ? `${base} working` : base;
}

const goalsOf = (goals) => (Array.isArray(goals) ? goals : []).filter(g => g && g.title);
const messagesOf = (entries) => (Array.isArray(entries) ? entries : []).filter(e => e && e.kind === 'message' && e.to);
const findingsOf = (entries) => (Array.isArray(entries) ? entries : []).filter(e => e && e.from && e.kind !== 'task' && e.kind !== 'message');
function goalCount(goals) {
    const list = goalsOf(goals);
    const total = list.filter(g => g.status !== 'dropped').length;
    return { total, done: list.filter(g => g.status === 'done').length };
}

const ROLE_ICON = { lead: PenLine, agent: Bot, review: Eye };
const ROLE_WORD = { lead: 'Lead', agent: 'Agent', review: 'Reviewer' };
function Avatar({ role }) {
    const Icon = ROLE_ICON[role] || Bot;
    return <span className="tb-avatar" data-role={role} aria-hidden="true"><Icon strokeWidth={1.9} /></span>;
}
function Mark({ state }) {
    return (
        <span className="tb-mark" data-state={state} aria-hidden="true">
            {state === 'done' ? <Check strokeWidth={3} /> : state === 'failed' ? <X strokeWidth={3} /> : null}
        </span>
    );
}

// ── Activity ──────────────────────────────────────────────────────────────
function Job({ name, note, meta, state, task }) {
    const [open, setOpen] = useState(false);
    const Row = task ? 'button' : 'div';
    return (
        <li className="tb-job" data-state={state}>
            <Row
                {...(task ? { type: 'button', onClick: () => setOpen(v => !v), 'aria-expanded': open } : {})}
                className="tb-job-row"
            >
                <Mark state={state} />
                <span className="tb-job-name">{name}</span>
                {note && <span className="tb-job-note">{note}</span>}
                {meta && <span className="tb-time">{meta}</span>}
                {task && <span className={`tb-job-task${open ? ' is-open' : ''}`}>{task}</span>}
            </Row>
        </li>
    );
}
function Lane({ role, name, title, tag, time, state, text, detail, children }) {
    return (
        <li className="tb-lane" data-state={state}>
            <Avatar role={role} />
            <div className="tb-lane-main">
                <div className="tb-lane-top">
                    <span className="tb-name" title={title}>{name}</span>
                    <span className="tb-role" data-role={role}>{tag || ROLE_WORD[role]}</span>
                    {state === 'running' && <span className="tb-live" aria-hidden="true" />}
                    {time && <span className="tb-time">{time}</span>}
                </div>
                {text && <div className="tb-lane-text">{text}</div>}
                {detail && <div className="tb-lane-detail">{detail}</div>}
                {children}
            </div>
        </li>
    );
}
// Live rows (ChatMessage.handoffRows): a row per busy model, its jobs after it.
function LiveActivity({ rows }) {
    const lanes = [];
    for (const r of rows) {
        if (r.indent && lanes.length) lanes[lanes.length - 1].jobs.push(r);
        else lanes.push({ row: r, jobs: [] });
    }
    return (
        <ol className="tb-lanes">
            {lanes.map(({ row, jobs }) => {
                const role = row.key === 'lead' ? 'lead' : row.key === 'review' ? 'review' : 'agent';
                const busy = role !== 'agent' || !jobs.length || jobs.some(j => !j.done);
                return (
                    <Lane
                        key={row.key} role={role} name={agentModelLabel(row.model)} title={row.model}
                        state={busy ? 'running' : 'done'} time={row.seconds >= 1 ? fmtSecs(row.seconds) : ''}
                        text={row.parts.join(' · ')}
                    >
                        {jobs.length > 0 && (
                            <ul className="tb-jobs">
                                {jobs.map(j => (
                                    <Job
                                        key={j.key} name={j.parts[0]} note={j.parts.slice(1).join(' · ')}
                                        state={j.done ? (j.failed ? 'failed' : 'done') : j.queued ? 'open' : 'running'}
                                        meta={j.seconds >= 1 ? fmtSecs(j.seconds) : ''}
                                    />
                                ))}
                            </ul>
                        )}
                    </Lane>
                );
            })}
        </ol>
    );
}
// The record (ChatMessage.exchangeSteps): one entry per hand-over.
function RecordActivity({ steps, lead }) {
    return (
        <ol className="tb-lanes">
            {steps.map(st => {
                const role = st.kind === 'review' ? 'review' : (st.from && st.from === lead) || st.kind === 'delegate' || st.kind === 'wait' ? 'lead' : 'agent';
                return (
                    <Lane
                        key={st.key} role={role} name={agentModelLabel(st.from) || ROLE_WORD[role]} title={st.from}
                        state={st.failed ? 'failed' : st.warn ? 'warn' : 'done'}
                        time={[st.meta, fmtSecs(st.seconds)].filter(Boolean).join(' · ')}
                        text={st.text} detail={st.detail}
                    >
                        {(st.jobs || []).length > 0 && (
                            <ul className="tb-jobs">
                                {st.jobs.map((j, i) => {
                                    const failed = j.status === 'failed' || j.status === 'cancelled';
                                    const pending = j.status === 'running' || j.status === 'queued';
                                    const meta = [j.calls ? plural(j.calls, 'call') : '', typeof j.seconds === 'number' ? fmtSecs(j.seconds) : ''].filter(Boolean).join(' · ');
                                    return (
                                        <Job
                                            key={`${st.key}j${i}`} name={j.name || 'task'} task={j.task}
                                            note={failed ? j.status : ''} meta={meta}
                                            state={failed ? 'failed' : pending ? 'running' : 'done'}
                                        />
                                    );
                                })}
                            </ul>
                        )}
                    </Lane>
                );
            })}
        </ol>
    );
}

// ── Goals ─────────────────────────────────────────────────────────────────
function GoalSegments({ list }) {
    const order = { done: 0, claimed: 1, open: 2 };
    const shown = list.filter(g => g.status !== 'dropped').sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3));
    return (
        <span className="tb-segments" aria-hidden="true">
            {shown.map(g => <i key={g.id} data-status={g.status} />)}
        </span>
    );
}
function Goals({ goals, live }) {
    const list = goalsOf(goals);
    const [showDropped, setShowDropped] = useState(false);
    const [, setTick] = useState(0);
    const working = list.filter(g => g.status === 'claimed');
    React.useEffect(() => {
        if (!live || !working.length) return undefined;
        const t = setInterval(() => setTick(x => x + 1), 1000);
        return () => clearInterval(t);
    }, [live, working.length]);
    const waiting = list.filter(g => g.status === 'open');
    const done = list.filter(g => g.status === 'done');
    const dropped = list.filter(g => g.status === 'dropped');
    const { total } = goalCount(list);
    const now = Date.now();
    const row = (g) => {
        const agent = agentModelLabel(g.model);
        const state = g.status === 'done' ? 'done' : g.status === 'claimed' ? 'running' : g.status === 'dropped' ? 'dropped' : 'open';
        const chips = [];
        if (g.status === 'claimed') chips.push(agent || 'an agent', live && g.claimedAt ? fmtClock(now - g.claimedAt) : '');
        else if (g.status === 'open') chips.push('waiting for a free agent');
        else if (g.status === 'done') chips.push(agent, g.claimedAt && g.doneAt ? fmtClock(g.doneAt - g.claimedAt) : '');
        if (g.by && g.by !== 'lead' && g.by !== g.owner) chips.push(`added by ${g.by}`);
        return (
            <li key={g.id} className="tb-goal" data-status={g.status}>
                <Mark state={state} />
                <div className="tb-goal-body">
                    <div className="tb-goal-title">{g.title}</div>
                    {(g.status === 'done' || g.status === 'dropped') && g.result && <div className="tb-goal-result">{g.result}</div>}
                    {chips.filter(Boolean).length > 0 && (
                        <div className="tb-chips">{chips.filter(Boolean).map((c, i) => <span key={i} className="tb-chip">{c}</span>)}</div>
                    )}
                </div>
            </li>
        );
    };
    const group = (label, items) => items.length > 0 && (
        <section className="tb-group">
            <h4 className="tb-group-label">{label}<span>{items.length}</span></h4>
            <ul className="tb-goals">{items.map(row)}</ul>
        </section>
    );
    return (
        <div className="tb-pane">
            <div className="tb-progress">
                <GoalSegments list={list} />
                <span className="tb-progress-text"><b>{done.length}</b> of {total} done</span>
            </div>
            {group('In progress', working)}
            {group('Up next', waiting)}
            {group('Done', done)}
            {dropped.length > 0 && (showDropped ? group('Dropped', dropped) : (
                <button type="button" className="tb-more" onClick={() => setShowDropped(true)}>Show {dropped.length} dropped</button>
            ))}
        </div>
    );
}

// ── Messages ──────────────────────────────────────────────────────────────
function Messages({ list }) {
    const [all, setAll] = useState(false);
    const shown = all ? list : list.slice(-6);
    return (
        <div className="tb-pane">
            {list.length > shown.length && <button type="button" className="tb-more" onClick={() => setAll(true)}>Show {list.length - shown.length} earlier</button>}
            <ul className="tb-chat">
                {shown.map((e, i) => (
                    <li key={`m${e.at || 0}-${i}`} className="tb-msg" data-lead={e.from === 'lead' ? 'true' : undefined}>
                        <Avatar role={e.from === 'lead' ? 'lead' : 'agent'} />
                        <div className="tb-msg-main">
                            <div className="tb-msg-who">
                                <b>{personLabel(e.from)}</b><ArrowRight strokeWidth={2} aria-hidden="true" /><span>{personLabel(e.to)}</span>
                                {e.question ? <span className="tb-tag">question</span> : e.reply ? <span className="tb-tag">reply</span> : null}
                            </div>
                            <div className="tb-msg-text">{e.text}</div>
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );
}

// ── Findings ──────────────────────────────────────────────────────────────
function hostPath(u) {
    try { const x = new URL(u); const p = x.pathname.replace(/\/$/, ''); return `${x.hostname.replace(/^www\./, '')}${p.length > 32 ? `${p.slice(0, 30)}…` : p}`; } catch (_) { return String(u || ''); }
}
function findingAction(e) {
    if (e.kind === 'report') return 'Finished';
    const t = String(e.target || '');
    const isUrl = /^https?:\/\//i.test(t);
    const clip = (v, n = 60) => (v.length > n ? `${v.slice(0, n - 1)}…` : v);
    switch (e.tool) {
        case 'web': case 'fetch_url': return isUrl ? `Read ${hostPath(t)}` : `Searched “${clip(t)}”`;
        case 'web_search': return `Searched “${clip(t)}”`;
        case 'read_file': case 'head_file': case 'tail_file': return `Read ${clip(t.split('/').pop() || t, 50)}`;
        case 'grep_code': return `Searched code for ${clip(t)}`;
        case 'list_directory': return `Listed ${clip(t.split('/').filter(Boolean).pop() || t, 40)}`;
        default: return `${String(e.tool || 'Tool').replace(/_/g, ' ')}${t ? ` ${clip(isUrl ? hostPath(t) : t, 50)}` : ''}`;
    }
}
function Finding({ e }) {
    const [open, setOpen] = useState(false);
    const text = String(e.text || '').replace(/\s+/g, ' ').trim();
    const long = text.length > 220;
    return (
        <li className="tb-find" data-kind={e.kind}>
            <div className="tb-find-top">
                <span className="tb-chip tb-chip--who">{personLabel(e.from)}</span>
                <span className="tb-find-action">{findingAction(e)}</span>
            </div>
            {text && <div className={`tb-find-text${long && !open ? ' is-clamped' : ''}`}>{text}</div>}
            {long && <button type="button" className="tb-link" onClick={() => setOpen(v => !v)}>{open ? 'Show less' : 'Show more'}</button>}
        </li>
    );
}
function Findings({ list }) {
    const [all, setAll] = useState(false);
    const keys = list.filter(e => e.kind === 'discovery');
    const feed = list.filter(e => e.kind !== 'discovery');
    const shown = all ? feed : feed.slice(-4);
    return (
        <div className="tb-pane">
            {keys.length > 0 && (
                <ul className="tb-keys">
                    {keys.map((e, i) => (
                        <li key={`d${e.at || 0}-${i}`} className="tb-key">
                            <span className="tb-key-icon" aria-hidden="true"><Lightbulb strokeWidth={1.9} /></span>
                            <div>
                                <div className="tb-key-label">Key finding · {e.from === 'lead' ? 'the lead' : e.from}</div>
                                <div className="tb-key-text">{e.text}</div>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {feed.length > shown.length && <button type="button" className="tb-more" onClick={() => setAll(true)}>Show {feed.length - shown.length} earlier</button>}
            {feed.length > 0 && <ul className="tb-feed">{shown.map((e, i) => <Finding key={`${e.at || 0}-${i}`} e={e} />)}</ul>}
            {all && feed.length > 4 && <button type="button" className="tb-more" onClick={() => setAll(false)}>Show fewer</button>}
        </div>
    );
}

// ── The board ─────────────────────────────────────────────────────────────
function Board({ activity, goals, entries, live }) {
    const goalList = goalsOf(goals);
    const msgs = messagesOf(entries);
    const finds = findingsOf(entries);
    const count = goalCount(goalList);
    const tabs = [
        activity && { id: 'activity', label: 'Activity', Icon: Activity },
        goalList.length > 0 && { id: 'goals', label: 'Goals', Icon: ListChecks, n: `${count.done}/${count.total}` },
        msgs.length > 0 && { id: 'messages', label: 'Messages', Icon: MessagesSquare, n: msgs.length },
        finds.length > 0 && { id: 'findings', label: 'Findings', Icon: Lightbulb, n: finds.length },
    ].filter(Boolean);
    const [picked, setPicked] = useState(null);
    if (!tabs.length) return null;
    const tab = tabs.some(t => t.id === picked) ? picked : tabs[0].id;
    return (
        <div className="tb">
            {tabs.length > 1 && (
                <div className="tb-tabs" role="tablist" aria-label="Team board">
                    {tabs.map(({ id, label, Icon, n }) => (
                        <button key={id} type="button" role="tab" aria-selected={tab === id} className="tb-tab" onClick={() => setPicked(id)}>
                            <Icon strokeWidth={1.9} aria-hidden="true" />
                            <span>{label}</span>
                            {n != null && <span className="tb-tab-n">{n}</span>}
                        </button>
                    ))}
                </div>
            )}
            <div className="tb-body" role="tabpanel">
                {tab === 'activity' && <div className="tb-pane">{activity}</div>}
                {tab === 'goals' && <Goals goals={goalList} live={live} />}
                {tab === 'messages' && <Messages list={msgs} />}
                {tab === 'findings' && <Findings list={finds} />}
            </div>
        </div>
    );
}

// Goal progress in the folded bar, so it can be followed without opening it.
function BarGoals({ goals }) {
    const { total, done } = goalCount(goals);
    if (!total) return null;
    const r = 6, c = 2 * Math.PI * r;
    return (
        <span className="tb-bar-goals" title={`${done} of ${total} team goals done`}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r={r} className="tb-ring-track" />
                <circle cx="8" cy="8" r={r} className="tb-ring-fill" strokeDasharray={`${(done / total) * c} ${c}`} transform="rotate(-90 8 8)" />
            </svg>
            {done}/{total} goals
        </span>
    );
}
function TeamBar({ open, onToggle, label, live, pill, totals, goals, what }) {
    return (
        <button
            type="button" className="msg-team-toggle srcx-bar bar-style" onClick={onToggle}
            aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${what}`}
        >
            <span className="srcx-stack"><ToolTile name="ask_assistant" ring /></span>
            <span className="msg-turn-label">{label}</span>
            {live && <span className="msg-team-live" aria-hidden="true" />}
            {pill && <span className="msg-team-count">{pill}</span>}
            {totals && <span className="msg-turn-totals">{totals}</span>}
            <BarGoals goals={goals} />
            <ChevronDown className="srcx-chev" strokeWidth={1.75} />
        </button>
    );
}

export function LiveTeam({ rows, board, goals }) {
    const [open, setOpen] = useState(false);
    if (!rows.length && !goalsOf(goals).length) return null;
    const jobs = rows.filter(r => r.indent);
    const running = jobs.filter(r => !r.done && !r.queued).length;
    const totals = [jobs.length ? plural(jobs.length, 'task') : '', running ? `${running} running` : ''].filter(Boolean).join(' · ');
    return (
        <div className={`msg-team msg-team--live${open ? ' is-open' : ''}`} aria-live="polite">
            <TeamBar
                open={open} onToggle={() => setOpen(v => !v)} live what="agent activity"
                label={rows.length ? teamLabel(rows.map(r => r.model), true) : 'Agents working'} totals={totals} goals={goals}
            />
            <SmoothCollapse open={open}>{() => (
                <div className="msg-team-panel">
                    <Board activity={rows.length ? <LiveActivity rows={rows} /> : null} goals={goals} entries={board} live />
                </div>
            )}</SmoothCollapse>
        </div>
    );
}

export function TeamRecord({ steps, board, goals }) {
    const [open, setOpen] = useState(false);
    if (!steps.length && !goalsOf(goals).length && !findingsOf(board).length && !messagesOf(board).length) return null;
    // The brief's author is the assistant and its recipient the lead; a delegation runs the other way.
    const brief = steps.find(s => s.kind === 'brief');
    const deleg = steps.find(s => s.kind === 'delegate');
    const lead = (brief && brief.to) || (deleg && deleg.from) || '';
    const assistant = (brief && brief.from) || (deleg && deleg.to) || '';
    const jobs = steps.flatMap(s => s.jobs || []);
    const batches = steps.filter(s => s.kind === 'delegate' && (s.jobs || []).length).length;
    const calls = jobs.reduce((n, j) => n + (Number(j.calls) || 0), 0);
    const secs = jobs.reduce((n, j) => n + (typeof j.seconds === 'number' ? j.seconds : 0), 0);
    const totals = [
        jobs.length ? `${plural(jobs.length, 'task')}${batches > 1 ? ` in ${batches} batches` : ''}` : '',
        calls ? plural(calls, 'call') : '',
        secs >= 1 ? fmtSecs(secs) : '',
    ].filter(Boolean).join(' · ');
    const label = teamLabel([lead, assistant, ...jobs.map(j => j.model)]);
    return (
        <section className={`msg-team${open ? ' is-open' : ''}`} aria-label={`${label} on this turn`}>
            <TeamBar open={open} onToggle={() => setOpen(v => !v)} what="agent details" label="Agents" pill={steps.length ? label : ''} totals={totals} goals={goals} />
            <SmoothCollapse open={open}>{() => (
                <div className="msg-team-panel">
                    <Board activity={steps.length ? <RecordActivity steps={steps} lead={lead} /> : null} goals={goals} entries={board} />
                </div>
            )}</SmoothCollapse>
        </section>
    );
}
