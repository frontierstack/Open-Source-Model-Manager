import React from 'react';
import { STATUS_LABEL } from '../../utils/argus';

/**
 * The pieces Argus is drawn with wherever it appears: its mark, a job's state,
 * the bar of a job's steps. Used by the Argus view and by the cards in chats.
 */

/** A letter A whose crossbar stands apart: the step where it stops for you. */
export function ArgusMark({ size = 30, bare = false, className = '' }) {
    return (
        <svg className={`ag-mark ${className}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
            {!bare && <rect width="32" height="32" rx="7" style={{ fill: 'var(--ag-mark, var(--accent-primary))' }} />}
            <path d="M8 24.5L16 7.5L24 24.5" fill="none" strokeWidth="3.4" strokeLinejoin="miter"
                style={{ stroke: bare ? 'currentColor' : 'var(--ag-mark-ink, #fff)' }} />
            <path d="M13 20h6" strokeWidth="3" style={{ stroke: 'var(--ag-amber-mark, #f0a92e)' }} />
        </svg>
    );
}

const LINE = {
    work: 'M12 4a8 8 0 108 8',
    wait: 'M12 4a8 8 0 100 16 8 8 0 000-16M12 8v4l3 2',
    stuck: 'M12 4l9 16H3zM12 10v4M12 17h.01',
    off: 'M12 4a8 8 0 100 16 8 8 0 000-16M10 9v6M14 9v6',
    plan: 'M12 4a8 8 0 100 16 8 8 0 000-16',
};
const SOLID = { done: 'M8 12.2l2.8 2.8L16 9.5', you: 'M12 7.5v5M12 16h.01' };

/** Each state has its own shape, so none of them depends on colour alone. */
export function StatusIcon({ status, size = 18 }) {
    if (SOLID[status]) {
        return (
            <svg className={`ag-sicon is-${status}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9" fill="currentColor" />
                <path d={SOLID[status]} fill="none" style={{ stroke: 'var(--ag-paper)' }} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        );
    }
    return (
        <svg className={`ag-sicon is-${status}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={LINE[status] || LINE.plan} />
        </svg>
    );
}

export function Status({ status, label }) {
    return (
        <span className={`ag-st is-${status}`}>
            <StatusIcon status={status} />
            <span>{label || STATUS_LABEL[status] || status}</span>
        </span>
    );
}

/** One segment per step: done, the current one, and the ones that will ask. */
export function RunBar({ job, steps, at, status }) {
    const list = steps || (job && job.steps) || [];
    const state = status || (job && job.status) || 'plan';
    const cur = at != null ? at : (job ? job.at : 0);
    const done = state === 'done' ? list.length : list.filter((s, i) => s.status === 'done' || s.status === 'skipped' || (!s.status && i < cur)).length;
    return (
        <div className="ag-run" role="img" aria-label={`${done} of ${list.length} steps done`}>
            {list.map((s, i) => {
                const finished = state === 'done' || s.status === 'done' || s.status === 'skipped' || (!s.status && i < cur);
                const current = !finished && i === cur && state !== 'plan';
                const cls = finished ? 'is-done'
                    : current ? (state === 'stuck' ? 'is-stuck' : state === 'you' ? 'is-you' : 'is-now')
                    : s.q ? 'is-ask' : '';
                return <i key={i} className={cls} />;
            })}
        </div>
    );
}

export const Tag = ({ tone = '', children }) => <span className={`ag-tag${tone ? ` is-${tone}` : ''}`}>{children}</span>;

export const stepLine = (job) => {
    const n = (job.steps || []).length;
    if (!n) return 'No steps yet';
    if (job.status === 'done') return n === 1 ? 'Done' : `All ${n} steps done`;
    return `Step ${Math.min((job.at || 0) + 1, n)} of ${n}`;
};
