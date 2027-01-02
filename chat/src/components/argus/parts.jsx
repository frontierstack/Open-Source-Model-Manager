import React, { createContext, useContext, useState } from 'react';
import { ArrowRight, ChevronRight, CornerDownLeft } from 'lucide-react';
import { Status, StatusIcon, Tag } from './bits';
import { STATUS_LABEL, approveJob, declineJob, sendChat, useArgus } from '../../utils/argus';

/** What every screen may do: say something, try something, go somewhere. */
export const ArgusUI = createContext(null);
export const useUI = () => useContext(ArgusUI);

export function Head({ title, sub, children, back }) {
    return (
        <div className="ag-hd">
            <div>
                {back}
                <h1>{title}</h1>
                {sub ? <p className="ag-soft">{sub}</p> : null}
            </div>
            {children ? <div className="ag-row">{children}</div> : null}
        </div>
    );
}

/** Two to four choices, one pressed. `ask` values are amber: they add a stop. */
export function Seg({ label, value, options, onChange, disabled }) {
    return (
        <div className="ag-seg" role="group" aria-label={label}>
            {options.map(([v, text, amber]) => (
                <button key={v} type="button" className={amber ? 'is-ask' : v === 'off' ? 'is-off' : ''} aria-pressed={value === v}
                    disabled={disabled} onClick={() => value !== v && onChange(v)}>
                    {text}
                </button>
            ))}
        </div>
    );
}

export function Toggle({ on, label, onChange, disabled }) {
    return (
        <button type="button" className="ag-tog" role="switch" aria-checked={!!on} aria-label={label}
            disabled={disabled} onClick={() => onChange(!on)} />
    );
}

export function Facts({ facts }) {
    if (!Array.isArray(facts) || !facts.length) return null;
    return (
        <dl className="ag-facts">
            {facts.map((f, i) => <div key={i}><dt>{f[0]}</dt><dd>{f[1]}</dd></div>)}
        </dl>
    );
}

/** The one thing that waits for a decision. `inJob` leaves out the link to itself. */
export function ApprovalCard({ job, inJob = false }) {
    const ui = useUI();
    const [busy, setBusy] = useState('');
    const step = (job.steps || [])[job.at] || {};
    const q = (job.approval && job.approval.q) || `${step.t || 'Go on with this step'}?`;
    const act = (what, fn, ok) => {
        if (busy) return;
        setBusy(what);
        ui.run(fn(job.id), ok).finally(() => setBusy(''));
    };
    return (
        <article className="ag-apr">
            <header><Status status="you" /><span className="ag-soft">{job.short || job.title}</span></header>
            <div>
                <h3>{q}</h3>
                <Facts facts={job.approval && job.approval.facts} />
                <div className="ag-row">
                    <button type="button" className="ag-btn" disabled={!!busy} onClick={() => act('yes', approveJob, `Approved: ${job.short || job.title}.`)}>
                        {busy === 'yes' ? 'Approving' : 'Approve'}
                    </button>
                    <button type="button" className="ag-btn is-alt" disabled={!!busy} onClick={() => act('no', declineJob, `Declined: ${job.short || job.title}.`)}>
                        {busy === 'no' ? 'Declining' : 'Decline'}
                    </button>
                    {!inJob && <button type="button" className="ag-btn is-link" onClick={() => ui.go('job', job.id)}>View task</button>}
                </div>
            </div>
        </article>
    );
}

/** A heading over a group of cards: what it is, how many, and where the rest is. */
export function SectionTitle({ children, count, tone, action, onAction }) {
    return (
        <div className="ag-sec-hd">
            <h2>{children}</h2>
            {count ? <span className={`ag-count${tone ? ` is-${tone}` : ''}`}>{count}</span> : null}
            {action ? <button type="button" className="ag-sec-more" onClick={onAction}>{action}<ChevronRight strokeWidth={2} /></button> : null}
        </div>
    );
}

/** A job's state as a small label with its own shape and tint. */
export function StatusPill({ status, label }) {
    return (
        <span className={`ag-pill is-${status}`}>
            <StatusIcon status={status} size={15} />
            {label || STATUS_LABEL[status] || status}
        </span>
    );
}

/** A plan before it runs: numbered steps, and where it will stop to ask. */
export function PlanList({ steps }) {
    return (
        <ol className="ag-pl">
            {(steps || []).map((s, i) => (
                <li key={i} className={s.q ? 'is-ask' : ''}>
                    <span className="ag-pl-n">{i + 1}</span>
                    <span>{s.t}</span>
                    {s.q ? <Tag tone="ask">Asks first</Tag> : null}
                </li>
            ))}
        </ol>
    );
}

export function Empty({ title, children, action, onAction }) {
    return (
        <div className="ag-empty">
            <b>{title}</b>
            {children ? <p className="ag-soft">{children}</p> : null}
            {action ? <button type="button" className="ag-btn is-alt" onClick={onAction}>{action}<ArrowRight strokeWidth={2} /></button> : null}
        </div>
    );
}

export function Skeleton() {
    return (
        <div className="ag-page" aria-busy="true" aria-label="Argus is opening">
            <div className="ag-skel" style={{ width: '42%', height: 34 }} />
            <div className="ag-skel" style={{ width: '58%', height: 18 }} />
            <div className="ag-card ag-skel-card">
                {[0, 1, 2, 3].map(i => <div key={i} className="ag-skel" style={{ height: 44 }} />)}
            </div>
        </div>
    );
}

/**
 * Tell Argus about one automation or task in words: what to fix or change.
 * The message carries what it is about, and the answer shows under Tasks.
 */
export function AskArgus({ about, placeholder = 'Tell Argus what to change or fix', suggestions = [], autoFocus = false, onSent }) {
    const ui = useUI();
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    // Sent from where you are: while Argus is answering, the message waits its turn.
    const send = (say) => {
        const t = String(say || text).trim();
        if (!t || busy) return;
        setBusy(true);
        ui.run(sendChat(t, null, false, about).then((r) => {
            setText('');
            if (onSent) onSent();
            ui.say(r && r.queued ? 'Queued for Argus. The answer appears under Tasks.' : 'Sent to Argus. The answer appears under Tasks.', 'success');
        })).finally(() => setBusy(false));
    };
    return (
        <form className="ag-ask" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <div className="ag-ask-box">
                <textarea className="ag-input" rows={2} value={text} maxLength={4000} autoFocus={autoFocus} placeholder={placeholder} aria-label={placeholder}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !('ontouchstart' in window)) { e.preventDefault(); send(); } }} />
                <button type="submit" className="ag-btn" disabled={busy || !text.trim()}><CornerDownLeft strokeWidth={2} />Send</button>
            </div>
            {suggestions.length > 0 && (
                <div className="ag-ask-sug">
                    {suggestions.map(sg => <button key={sg} type="button" disabled={busy} onClick={() => send(sg)}>{sg}</button>)}
                </div>
            )}
        </form>
    );
}
