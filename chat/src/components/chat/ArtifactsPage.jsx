import React, { useMemo } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import PhonePage, { Segments } from '../PhonePage';
import { EntryList, iconForArtifact, saveName, sizeOf, Variants } from './ArtifactEntries';
import HtmlFrame, { canFrame } from './HtmlFrame';
import { hasText, useArtifact } from './useArtifact';
import { artifactName, describeArtifact, downloadArtifact, fmtWhen } from '../../utils/artifacts';
import { buildEntries, locate } from '../../utils/artifactEntries';
import { lazyPart } from '../../utils/lazyPart';

// Tables, PDF, highlighted code: only when a file needs them.
const FileView = lazyPart(() => import(/* webpackChunkName: "file-preview" */ './FileViews'));

function describe(a) {
    const { label } = describeArtifact(a);
    return [label, sizeOf(a), fmtWhen(a.createdAt)].filter(Boolean).join(' · ');
}

/** The pages and files of a chat on a phone: the whole screen, one file at a time. */
export default function ArtifactsPage({ open, ...rest }) {
    return open ? <OpenPage {...rest} /> : null;
}

function OpenPage({ artifacts, activeId, request, onSelect, onClose }) {
    const { active, tab, setTab, fileSource, copied, copy } = useArtifact(artifacts, activeId, request);
    const entries = useMemo(() => buildEntries(artifacts), [artifacts]);
    if (!active) return null;

    const place = locate(entries, active);
    const name = artifactName(active);
    const text = active.kind === 'file' ? fileSource?.text : active.source;
    const download = () => downloadArtifact(active, saveName(active, name));
    const pick = (a) => { if (a.id !== active.id) onSelect(a.id); if (tab === 'list') setTab('preview'); };
    const list = tab === 'list';

    const tools = (
        <Segments label="View" value={tab} onChange={setTab} options={[
            { value: 'preview', label: 'Preview' },
            { value: 'source', label: 'Source', disabled: !hasText(active) },
            { value: 'list', label: `All files (${entries.length})` },
        ]} />
    );
    const actions = !list && (
        <>
            <button type="button" className="ctl ctl-icon-md" onClick={download} aria-label={`Download ${name}`}><Download strokeWidth={1.75} /></button>
            {hasText(active) && (
                <button type="button" className={`ctl ctl-icon-md${copied ? ' is-done' : ''}`} onClick={copy} aria-label={copied ? 'Copied' : 'Copy the source'}>
                    {copied ? <Check strokeWidth={2} /> : <Copy strokeWidth={1.75} />}
                </button>
            )}
        </>
    );
    const page = list ? <EntryList entries={entries} currentKey={active?.id === activeId && place ? place.entry.key : null} onOpen={pick} />
        : tab === 'source' ? <pre className="file-source">{text || (fileSource?.error ? 'This file could not be loaded.' : 'Loading…')}</pre>
        : <Preview key={active.id} active={active} name={name} text={text} source={fileSource} onDownload={download} />;
    return (
        <PhonePage name={list ? 'Files in this chat' : name} meta={list ? '' : describe(active)} label="Artifacts" className="art-page"
            tools={tools} actions={actions} closeLabel="Close artifacts panel" onClose={onClose}
            sub={!list && <Variants place={place} onPick={pick} />}>
            {page}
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
        <FileView view={view === 'page' ? 'code' : view} icon={iconForArtifact(active)} name={name} language={active.language} text={text || ''} url={active.url}
            waiting={waiting} error={reads && source?.error} onDownload={onDownload} />
    );
}
