import React from 'react';
import { ChevronRight, Repeat } from 'lucide-react';
import { RunBar, StatusIcon, Tag } from './bits';
import { StatusPill, useUI } from './parts';
import { span, when } from '../../utils/argus';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** One job that is not finished: where it stands and what it is doing right now. */
export function JobCard({ job }) {
    const ui = useUI();
    const steps = job.steps || [];
    const cur = steps[Math.min(job.at || 0, Math.max(0, steps.length - 1))] || {};
    const liveTool = job.live && (job.live.tools || []).filter(t => t.status === 'running').slice(-1)[0];
    const src = job.source || {};
    const line = job.status === 'wait' ? (job.wait || 'Waiting for a free model.')
        : job.status === 'stuck' ? (job.stuck || 'This step could not be finished.')
        : job.status === 'off' ? 'Paused. Nothing happens until you resume it.'
        : cur.t || '';
    return (
        <button type="button" className={`ag-job is-${job.status}`} data-job={job.id} onClick={() => ui.go('job', job.id)}>
            <span className="ag-job-top">
                <b>{job.title}</b>
                <StatusPill status={job.status} label={job.status === 'wait' ? 'Waiting for a model' : undefined} />
            </span>
            <RunBar job={job} />
            <span className="ag-job-now">
                <span className="ag-job-step">Step {Math.min((job.at || 0) + 1, steps.length || 1)} of {steps.length || 1}</span>
                <span className="ag-job-line">{liveTool ? (liveTool.purpose || String(liveTool.name || '').replace(/_/g, ' ')) : line}</span>
            </span>
            <span className="ag-job-foot">
                {src.type === 'chat' ? <Tag>From a chat{src.conversationTitle ? `: ${src.conversationTitle}` : ''}</Tag> : src.type === 'schedule' ? <Tag>On a schedule</Tag> : null}
                {steps.some(s => s.q) && job.status !== 'you' ? <Tag tone="ask">Will ask first</Tag> : null}
                {job.persist && job.persist.on ? <Tag tone="you"><Repeat strokeWidth={2.2} />Persistent{job.persist.round ? `, round ${job.persist.round + 1}` : ''}</Tag> : null}
                <span className="ag-job-when">{job.startedAt ? `Started ${when(job.startedAt)}` : `Added ${when(job.createdAt)}`}</span>
                <ChevronRight strokeWidth={2} />
            </span>
        </button>
    );
}

export function DoneRow({ job }) {
    const ui = useUI();
    const took = job.startedAt && job.finishedAt ? span((job.finishedAt - job.startedAt) / 1000) : '';
    return (
        <button type="button" className="ag-done" data-job={job.id} onClick={() => ui.go('job', job.id)}>
            <StatusIcon status="done" size={20} />
            <span className="ag-done-what">
                <b>{job.title}</b>
                {job.resultPreview ? <span>{job.resultPreview}</span> : null}
            </span>
            <span className="ag-done-meta">
                {job.artifactCount ? <Tag>{plural(job.artifactCount, 'file', 'files')}</Tag> : null}
                <time>{when(job.finishedAt || job.updatedAt)}{took ? `, ${took}` : ''}</time>
            </span>
        </button>
    );
}

