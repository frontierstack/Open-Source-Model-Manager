import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, ChevronRight, Eye, Repeat, RotateCw, Trash2 } from 'lucide-react';
import Sheet from '../Sheet';
import { RunBar, StatusIcon, Tag } from './bits';
import { StatusPill, Toggle, useUI } from './parts';
import { endJob, loadJob, pauseJob, resumeJob, retryJob, span, useArgus, when } from '../../utils/argus';
import { usePhone } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';
import './argus-cards.css';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const toolWord = (t) => t.purpose || String(t.name || 'tool').replace(/_/g, ' ');
const firstLine = (text) => String(text || '').replace(/[#*_`>]+/g, ' ').split('\n').map(l => l.trim()).find(Boolean) || '';

const HOVER_OPEN_MS = 350;
const HOVER_CLOSE_MS = 140;
const GAP = 10;
const EDGE = 8;

/** Where a step stands, read the same way the task page reads it. */
function stepState(job, step, i) {
    if (step.status === 'skipped') return 'skipped';
    if (job.status === 'done' || step.status === 'done' || (!step.status && i < (job.at || 0))) return 'done';
    if (i === (job.at || 0) && job.status !== 'plan') {
        if (step.status === 'failed' || job.status === 'stuck') return 'failed';
        return 'now';
    }
    return step.status === 'failed' ? 'failed' : 'todo';
}

/**
 * What the peek shows: the short job from the list (always current) with
 * whatever the fully loaded job adds (the request in full, step results).
 */
function mergeJob(lite, full) {
    if (!full) return lite;
    const more = full.steps || [];
    return {
        ...full, ...lite,
        steps: (lite.steps || []).map((s, i) => (more[i] && more[i].t === s.t ? { ...more[i], ...s } : s)),
    };
}

/** The quick look itself: the same content in the popover and in the phone sheet. */
function PeekBody({ job, onOpen }) {
    const steps = job.steps || [];
    const src = job.source || {};
    const live = job.status === 'work' ? (job.live || null) : null;
    const tools = (live && live.tools) || [];
    const running = tools.filter(t => t.status === 'running').slice(-2);
    const finished = tools.filter(t => t.status !== 'running').slice(-3);
    const text = ((live && live.text) || '').trim();
    const ticking = /^(work|wait)$/.test(job.status) && !!job.startedAt;
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!ticking) return undefined;
        const t = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(t);
    }, [ticking]);

    const from = src.type === 'chat' ? `From a chat${src.conversationTitle ? `: ${src.conversationTitle}` : ''}`
        : src.type === 'schedule' ? 'Automation run'
        : 'You gave Argus this task';
    const asked = (job.goal && job.goal !== job.title ? job.goal : '') || job.why || '';
    const doneCount = steps.filter((s, i) => /^(done|skipped)$/.test(stepState(job, s, i))).length;
    const took = job.startedAt && job.finishedAt ? span((job.finishedAt - job.startedAt) / 1000) : '';
    const elapsed = job.status === 'done' ? (took ? `Took ${took}` : `Finished ${when(job.finishedAt || job.updatedAt)}`)
        : job.startedAt ? (ticking ? `Running for ${span((now - job.startedAt) / 1000)}` : `Started ${when(job.startedAt)}`)
        : job.createdAt ? `Added ${when(job.createdAt)}` : '';

    return (
        <div className="ag-peek-in">
            <header className="ag-peek-hd">
                <b>{job.title}</b>
                <StatusPill status={job.status} label={job.status === 'wait' ? 'Waiting for a model' : undefined} />
            </header>
            <p className="ag-peek-from">
                <span>{from}</span>
                {asked ? <span className="ag-peek-asked">{asked}</span> : null}
            </p>

            {job.status === 'stuck' && (
                <p className="ag-peek-note is-bad"><b>Blocked.</b> {job.stuck || 'This step could not be finished.'}</p>
            )}
            {job.status === 'wait' && <p className="ag-peek-note">{job.wait || 'Waiting for a free model.'}</p>}
            {job.status === 'off' && <p className="ag-peek-note">Paused. Nothing happens until you resume it.</p>}
            {job.status === 'you' && <p className="ag-peek-note is-ask">Waiting for your approval before it goes on.</p>}

            {live && (running.length > 0 || finished.length > 0 || text) && (
                <section className="ag-peek-now" aria-label="Right now">
                    <h4>Right now</h4>
                    {finished.map(t => (
                        <div key={t.id} className={`ag-peek-tool is-${t.status}`}><i aria-hidden="true" /><span>{toolWord(t)}</span></div>
                    ))}
                    {running.map(t => (
                        <div key={t.id} className="ag-peek-tool is-running"><i aria-hidden="true" /><span>{toolWord(t)}</span></div>
                    ))}
                    {text ? <p className="ag-peek-text">{text.length > 160 ? `…${text.slice(-160)}` : text}</p> : null}
                </section>
            )}

            {job.status === 'done' && (job.resultPreview || job.artifactCount > 0) && (
                <section className="ag-peek-result" aria-label="Result">
                    <h4>Result</h4>
                    {job.resultPreview ? <p>{job.resultPreview}</p> : null}
                    {job.artifactCount > 0 ? <Tag>{plural(job.artifactCount, 'file', 'files')}</Tag> : null}
                </section>
            )}

            <section aria-label="Steps">
                <h4>{steps.length ? `Steps · ${doneCount} of ${steps.length} done` : 'Steps'}</h4>
                {steps.length ? (
                    <ol className="ag-peek-steps">
                        {steps.map((s, i) => {
                            const st = stepState(job, s, i);
                            const sub = st === 'done' ? (s.note || firstLine(s.result))
                                : st === 'skipped' ? 'Skipped'
                                : st === 'failed' ? (s.error || (i === (job.at || 0) ? job.stuck : '') || 'Stopped here')
                                : st === 'now' ? (job.status === 'wait' ? 'Waiting for a free model' : job.status === 'you' ? 'Needs your approval' : job.status === 'off' ? 'Paused' : 'Working on it')
                                : s.q ? 'Asks first' : '';
                            const meta = st === 'done' && s.seconds ? `${span(s.seconds)}${s.calls ? ` · ${plural(s.calls, 'call', 'calls')}` : ''}` : '';
                            return (
                                <li key={`${i}:${s.t}`} className={`is-${st}${st === 'now' ? ` is-${job.status}` : ''}`}>
                                    <span className="ag-peek-dot" aria-hidden="true">
                                        {st === 'done' ? <StatusIcon status="done" size={16} />
                                            : st === 'failed' ? <StatusIcon status="stuck" size={16} />
                                            : st === 'now' ? <u className="is-live" />
                                            : <u />}
                                    </span>
                                    <span className="ag-peek-step">
                                        <span className="ag-peek-t">{s.t}</span>
                                        {sub || meta ? (
                                            <span className="ag-peek-sub">
                                                {sub ? <span>{sub}</span> : null}
                                                {meta ? <em>{meta}</em> : null}
                                            </span>
                                        ) : null}
                                    </span>
                                </li>
                            );
                        })}
                    </ol>
                ) : <p className="ag-peek-none">Argus is working out the plan.</p>}
            </section>

            <footer className="ag-peek-ft">
                <span>{elapsed}</span>
                <button type="button" className="ag-peek-open" onClick={onOpen}>Open task<ArrowRight strokeWidth={2} /></button>
            </footer>
        </div>
    );
}

/** The popover beside a card. It places itself once it knows its own size. */
function PeekPopover({ anchor, job, skin, pinned, onOpen, onClose, onEnter, onLeave }) {
    const ref = useRef(null);
    const [pos, setPos] = useState(null);

    useLayoutEffect(() => {
        const el = ref.current;
        const card = anchor.current;
        if (!el || !card) return undefined;
        const place = () => {
            const z = pageZoom() || 1;
            const r = card.getBoundingClientRect();
            const a = { left: r.left / z, right: r.right / z, top: r.top / z, bottom: r.bottom / z };
            const vw = window.innerWidth / z, vh = window.innerHeight / z;
            const w = el.offsetWidth, h = el.offsetHeight;
            const clampY = (y) => Math.max(EDGE, Math.min(y, vh - h - EDGE));
            const clampX = (x) => Math.max(EDGE, Math.min(x, vw - w - EDGE));
            let side, left, top;
            if (a.right + GAP + w <= vw - EDGE) { side = 'right'; left = a.right + GAP; top = clampY(a.top); }
            else if (a.left - GAP - w >= EDGE) { side = 'left'; left = a.left - GAP - w; top = clampY(a.top); }
            else if (a.bottom + GAP + h <= vh - EDGE || vh - a.bottom >= a.top) { side = 'below'; left = clampX(a.right - w); top = Math.min(a.bottom + GAP, Math.max(EDGE, vh - h - EDGE)); }
            else { side = 'above'; left = clampX(a.right - w); top = Math.max(EDGE, a.top - GAP - h); }
            setPos((p) => (p && p.side === side && p.left === left && p.top === top ? p : { side, left, top }));
        };
        place();
        // The content grows while the task works: keep it inside the window.
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
        if (ro) ro.observe(el);
        return () => { if (ro) ro.disconnect(); };
    }, [anchor]);

    useEffect(() => {
        const inside = (t) => !!(ref.current && t instanceof Node && ref.current.contains(t));
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        const onScroll = (e) => { if (!inside(e.target)) onClose(); };
        const onDown = (e) => {
            if (inside(e.target)) return;
            if (pinned && anchor.current && anchor.current.contains(e.target)) return;
            onClose();
        };
        const shut = () => onClose();
        document.addEventListener('keydown', onKey);
        document.addEventListener('scroll', onScroll, true);
        document.addEventListener('pointerdown', onDown, true);
        window.addEventListener('resize', shut);
        window.addEventListener('blur', shut);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('scroll', onScroll, true);
            document.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('resize', shut);
            window.removeEventListener('blur', shut);
        };
    }, [anchor, pinned, onClose]);

    return createPortal(
        <div className="argus ag-peek-root" data-skin={skin}>
            <div ref={ref} className={`ag-peek${pos ? ` is-in is-${pos.side}` : ''}`} role="dialog" aria-label={`Quick look: ${job.title}`}
                style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}
                onPointerEnter={onEnter} onPointerLeave={onLeave}>
                <PeekBody job={job} onOpen={onOpen} />
            </div>
        </div>,
        document.body,
    );
}

/**
 * What every task card shares: it opens the task, it can be looked into
 * without opening (hover, keyboard focus, or the eye on touch screens), and a
 * few things can be done to it right there. The card is a button; the actions
 * sit beside it, never inside it.
 */
function CardShell({ job, row = false, children }) {
    const ui = useUI();
    const phone = usePhone();
    const skin = useArgus(s => s.skin);
    const held = useArgus(s => s.full[job.id]);
    const wrap = useRef(null);
    const timer = useRef(null);
    const [peek, setPeek] = useState(''); // '' | 'hover' | 'pin'
    const [busy, setBusy] = useState(false);
    const id = job.id;
    const open = job.status !== 'done';

    const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
    const close = useCallback(() => { clear(); setPeek(''); }, []);
    const later = (fn, ms) => { clear(); timer.current = setTimeout(() => { timer.current = null; fn(); }, ms); };
    useEffect(() => clear, []);

    // The rest of the task (step results, the request in full) is fetched
    // when the peek opens; the card's own data draws it at once.
    const shown = !!peek;
    useEffect(() => { if (shown) loadJob(id).catch(() => { /* the short version stays */ }); }, [shown, id]);

    const hoverIn = (e) => { if (e.pointerType === 'mouse' && !phone && peek !== 'pin') later(() => setPeek(p => p || 'hover'), peek ? 0 : HOVER_OPEN_MS); };
    const hoverOut = (e) => { if (e.pointerType === 'mouse' && peek !== 'pin') later(() => setPeek(p => (p === 'hover' ? '' : p)), HOVER_CLOSE_MS); };
    const onFocus = (e) => {
        if (phone || peek) return;
        let keys = false;
        try { keys = e.target.matches(':focus-visible'); } catch (_) { /* older browsers: no peek on focus */ }
        if (keys && e.target.classList.contains('ag-jc-main')) setPeek('hover');
    };
    const onBlur = (e) => {
        if (peek !== 'hover') return;
        const to = e.relatedTarget;
        // Still on the card, or into the quick look itself (it lives in <body>).
        if (to instanceof Element && ((wrap.current && wrap.current.contains(to)) || to.closest('.ag-peek'))) return;
        close();
    };

    const go = () => { close(); ui.go('job', id); };
    const act = (fn, ok) => {
        if (busy) return;
        close();
        setBusy(true);
        ui.run(fn(id), ok).finally(() => setBusy(false));
    };
    const remove = async () => {
        if (busy) return;
        close();
        const ok = await ui.confirm({
            title: open ? 'End this task?' : 'Remove this task?',
            message: open ? 'Argus stops working on it. What it has done so far stays in the activity log.' : 'The task and its results are removed from the list.',
            confirmText: open ? 'End task' : 'Remove', variant: 'danger',
        });
        if (!ok) return;
        setBusy(true);
        // The card is gone once the server confirms; nothing to reset then.
        ui.run(endJob(id), open ? 'Task ended.' : 'Task removed.').finally(() => setBusy(false));
    };

    const acts = [];
    if (job.status === 'stuck') acts.push(['Retry step', RotateCw, () => act(retryJob, 'Trying the step again.'), '']);
    acts.push([open ? 'End task' : 'Remove task', Trash2, remove, 'is-danger']);

    const full = mergeJob(job, held && held.job);
    return (
        <div ref={wrap} className={`ag-jc${row ? ' is-row' : ' is-card'}${peek ? ' is-peek' : ''}${open && !row ? ' has-tog' : ''}`} style={{ '--ag-jc-n': acts.length + 1 }}
            onPointerEnter={hoverIn} onPointerLeave={hoverOut} onFocus={onFocus} onBlur={onBlur}>
            {children(go)}
            {open && !row && (
                <span className="ag-jc-tog" title={job.status === 'off' ? 'Switched off. Switch on to let it continue.' : 'Switch off to pause this task'}>
                    <Toggle on={job.status !== 'off'} disabled={busy} label={`${job.short || job.title}: ${job.status === 'off' ? 'switched off' : 'switched on'}`}
                        onChange={(on) => act(on ? resumeJob : pauseJob, on ? 'Switched on. The task continues.' : 'Switched off. Nothing runs until you switch it on.')} />
                </span>
            )}
            <div className="ag-jc-acts" role="group" aria-label={`Actions for ${job.short || job.title}`}>
                <button type="button" className="ag-jc-act is-peek" aria-label="Quick look" title="Quick look" aria-expanded={peek === 'pin'}
                    onClick={() => { clear(); setPeek(p => (p === 'pin' ? '' : 'pin')); }}>
                    <Eye strokeWidth={2} />
                </button>
                {acts.map(([label, Icon, fn, tone]) => (
                    <button key={label} type="button" className={`ag-jc-act ${tone}`} aria-label={label} title={label} disabled={busy} onClick={fn}>
                        <Icon strokeWidth={2} />
                    </button>
                ))}
            </div>
            {peek && !phone && (
                <PeekPopover anchor={wrap} job={full} skin={skin} pinned={peek === 'pin'} onOpen={go} onClose={close}
                    onEnter={clear} onLeave={(e) => { if (e.pointerType === 'mouse' && peek === 'hover') later(() => setPeek(''), HOVER_CLOSE_MS); }} />
            )}
            {peek && phone && (
                <Sheet open onClose={close} title="Quick look">
                    <div className="argus ag-sheet ag-peek-root is-sheet" data-skin={skin}><PeekBody job={full} onOpen={go} /></div>
                </Sheet>
            )}
        </div>
    );
}

/** One job that is not finished: where it stands and what it is doing right now. */
export function JobCard({ job }) {
    const steps = job.steps || [];
    const cur = steps[Math.min(job.at || 0, Math.max(0, steps.length - 1))] || {};
    const liveTool = job.live && (job.live.tools || []).filter(t => t.status === 'running').slice(-1)[0];
    const src = job.source || {};
    const line = job.status === 'wait' ? (job.wait || 'Waiting for a free model.')
        : job.status === 'stuck' ? (job.stuck || 'This step could not be finished.')
        : job.status === 'off' ? 'Paused. Nothing happens until you resume it.'
        : cur.t || '';
    return (
        <CardShell job={job}>
            {(go) => (
                <button type="button" className={`ag-job ag-jc-main is-${job.status}`} data-job={job.id} onClick={go}>
                    <span className="ag-job-top">
                        <b>{job.title}</b>
                        <StatusPill status={job.status} label={job.status === 'wait' ? 'Waiting for a model' : undefined} />
                    </span>
                    <RunBar job={job} />
                    <span className="ag-job-now">
                        <span className="ag-job-step">Step {Math.min((job.at || 0) + 1, steps.length || 1)} of {steps.length || 1}</span>
                        <span className="ag-job-line">{liveTool ? toolWord(liveTool) : line}</span>
                    </span>
                    <span className="ag-job-foot">
                        {src.type === 'chat' ? <Tag>From a chat{src.conversationTitle ? `: ${src.conversationTitle}` : ''}</Tag> : src.type === 'schedule' ? <Tag>Automation</Tag> : null}
                        {steps.some(s => s.q) && job.status !== 'you' ? <Tag tone="ask">Will ask first</Tag> : null}
                        {job.persist && job.persist.on ? <Tag tone="you"><Repeat strokeWidth={2.2} />Persistent{job.persist.round ? `, round ${job.persist.round + 1}` : ''}</Tag> : null}
                        <span className="ag-job-when ag-jc-fade">{job.startedAt ? `Started ${when(job.startedAt)}` : `Added ${when(job.createdAt)}`}</span>
                        <ChevronRight strokeWidth={2} className="ag-jc-fade" />
                    </span>
                </button>
            )}
        </CardShell>
    );
}

export function DoneRow({ job }) {
    const took = job.startedAt && job.finishedAt ? span((job.finishedAt - job.startedAt) / 1000) : '';
    return (
        <CardShell job={job} row>
            {(go) => (
                <button type="button" className="ag-done ag-jc-main" data-job={job.id} onClick={go}>
                    <StatusIcon status="done" size={20} />
                    <span className="ag-done-what">
                        <b>{job.title}</b>
                        {job.resultPreview ? <span>{job.resultPreview}</span> : null}
                    </span>
                    <span className="ag-done-meta ag-jc-fade">
                        {job.artifactCount ? <Tag>{plural(job.artifactCount, 'file', 'files')}</Tag> : null}
                        <time>{when(job.finishedAt || job.updatedAt)}{took ? `, ${took}` : ''}</time>
                    </span>
                </button>
            )}
        </CardShell>
    );
}
