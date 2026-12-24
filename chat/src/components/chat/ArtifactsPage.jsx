import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, Copy, Download, FileArchive, FileAudio, FileCode, FileSpreadsheet, FileText, FileVideo, Image as ImageIcon, PanelTop } from 'lucide-react';
import Sheet from '../Sheet';
import PhonePage, { FileName, Segments } from '../PhonePage';
import HtmlFrame, { canFrame } from './HtmlFrame';
import { hasText, useArtifact } from './useArtifact';
import { describeArtifact, downloadArtifact, fmtBytes, fmtWhen, groupVersions } from '../../utils/artifacts';
import { lazyPart } from '../../utils/lazyPart';

// Tables, PDF, highlighted code: only when a file needs them.
const FileView = lazyPart(() => import(/* webpackChunkName: "file-preview" */ './FileViews'));

const ICONS = { page: PanelTop, picture: ImageIcon, table: FileSpreadsheet, code: FileCode, run: FileCode, video: FileVideo, audio: FileAudio };
const iconFor = ({ view, label }) => (label === 'Archive' ? FileArchive : label === 'Spreadsheet' ? FileSpreadsheet : ICONS[view] || FileText);

function describe(a) {
    const { label } = describeArtifact(a);
    const lines = a.kind === 'file' ? 0 : (a.source || '').split('\n').length;
    return [label, a.kind === 'file' ? fmtBytes(a.fileSize) : `${lines} line${lines === 1 ? '' : 's'}`, fmtWhen(a.createdAt)].filter(Boolean).join(' · ');
}

const EXT = { markdown: 'md', mermaid: 'mmd', htm: 'html' };
const saveName = (a, name) => (a.kind === 'file' ? a.fileName || name
    : /\.\w{2,5}$/.test(name) ? name
    : `${name.replace(/[^\p{L}\p{N}.-]+/gu, '-').replace(/^-+|-+$/g, '')}.${EXT[a.language] || a.language || 'txt'}`);

/** The pages and files of a chat on a phone: the whole screen, one file at a time. */
export default function ArtifactsPage({ open, ...rest }) {
    return open ? <OpenPage {...rest} /> : null;
}

function OpenPage({ artifacts, activeId, onSelect, onClose }) {
    const { active, tab, setTab, fileSource, copied, copy } = useArtifact(artifacts, activeId);
    const [picking, setPicking] = useState(false); // the sheet with the versions of this file
    const groups = useMemo(() => groupVersions(artifacts), [artifacts]);
    if (!active) return null;

    const file = groups.find(g => g.versions.includes(active));
    const at = file.versions.indexOf(active) + 1;
    const text = active.kind === 'file' ? fileSource?.text : active.source;
    const download = () => downloadArtifact(active, saveName(active, file.name));
    const show = (id) => { if (id !== active.id) onSelect(id); setPicking(false); setTab('preview'); };
    const list = tab === 'list';

    const tools = (
        <>
            <Segments label="View" value={tab} onChange={setTab} options={[
                { value: 'preview', label: 'Preview' },
                { value: 'source', label: 'Source', disabled: !hasText(active) },
                { value: 'list', label: `All (${groups.length})` },
            ]} />
            {file.versions.length > 1 && !list && (
                <button type="button" className="ctl file-version" onClick={() => setPicking(true)} aria-label={`Version ${at} of ${file.versions.length}`}>
                    v{at} <ChevronDown strokeWidth={2} />
                </button>
            )}
        </>
    );
    const actions = !list && (
        <>
            <button type="button" className="ctl ctl-icon-md" onClick={download} aria-label={`Download ${file.name}`}><Download strokeWidth={1.75} /></button>
            {hasText(active) && (
                <button type="button" className={`ctl ctl-icon-md${copied ? ' is-done' : ''}`} onClick={copy} aria-label={copied ? 'Copied' : 'Copy the source'}>
                    {copied ? <Check strokeWidth={2} /> : <Copy strokeWidth={1.75} />}
                </button>
            )}
        </>
    );
    return (
        <PhonePage name={list ? 'All files' : file.name} meta={list ? '' : describe(active)} label="Artifacts"
            tools={tools} actions={actions} closeLabel="Close artifacts panel" onClose={onClose}>
            {list ? <FileList groups={groups} current={file} currentId={active.id} onPick={show} />
                : tab === 'source' ? <pre className="file-source">{text || (fileSource?.error ? 'This file could not be loaded.' : 'Loading…')}</pre>
                : <Preview key={active.id} active={active} name={file.name} text={text} source={fileSource} onDownload={download} />}
            <Sheet open={picking} onClose={() => setPicking(false)} title={`Versions of ${file.name}`}>
                {file.versions.map((v, i) => ({ v, n: i + 1 })).reverse().map(({ v, n }) => (
                    <button key={v.id} type="button" className={`sheet-item file-versions-item${v === active ? ' is-active' : ''}`} onClick={() => show(v.id)}>
                        <span>Version {n}{n === file.versions.length && ' (newest)'}<small>{describe(v)}</small></span>
                        {v === active && <Check strokeWidth={2} />}
                    </button>
                ))}
            </Sheet>
        </PhonePage>
    );
}

function Preview({ active, name, text, source, onDownload }) {
    const kind = describeArtifact(active);
    const { view } = kind;
    // The text is only needed for some views; a picture or a PDF loads by itself.
    const reads = active.kind === 'file' && ['page', 'doc', 'table', 'text', 'code', 'run'].includes(view);
    const waiting = reads && (!source || source.loading);
    if (view === 'page' && !waiting && canFrame({ text, url: active.url })) {
        return <HtmlFrame title={name} text={text} url={active.url} />;
    }
    return (
        <FileView view={view === 'page' ? 'code' : view} icon={iconFor(kind)} name={name} language={active.language} text={text || ''} url={active.url}
            waiting={waiting} error={reads && source?.error} onDownload={onDownload} />
    );
}

function FileList({ groups, current, currentId, onPick }) {
    return (
        <div className="page-rows">
            {groups.map(g => {
                const newest = g.versions[g.versions.length - 1];
                const Icon = iconFor(describeArtifact(newest));
                const open = g === current;
                return (
                    <button key={g.key} type="button" className="page-row" aria-current={open || undefined} onClick={() => onPick(open ? currentId : newest.id)}>
                        <span className="page-tile"><Icon strokeWidth={1.75} /></span>
                        <span className="page-row-text">
                            <FileName name={g.name} />
                            <small>{describe(newest)}{g.versions.length > 1 && ` · ${g.versions.length} versions`}</small>
                        </span>
                        {open && <Check strokeWidth={2} />}
                    </button>
                );
            })}
        </div>
    );
}
