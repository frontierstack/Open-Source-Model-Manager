import React, { useState } from 'react';
import {
    ChevronDown, Database, Download, FileArchive, FileAudio, FileCode, FileSpreadsheet, FileText, FileVideo,
    Image as ImageIcon, Package, PanelTop, Presentation, Search,
} from 'lucide-react';
import SmoothCollapse from './SmoothCollapse';
import { describeArtifact, downloadArtifact, fmtBytes, fmtWhen } from '../../utils/artifacts';
import { bySection, openable, SECTIONS } from '../../utils/artifactEntries';

// [icon, hue] by what a person calls the file, else by how it is shown.
const BY_LABEL = {
    'Word document': [FileText, '#3b82f6'], Presentation: [Presentation, '#f97316'], Spreadsheet: [FileSpreadsheet, '#22c55e'],
    Database: [Database, '#14b8a6'], Archive: [FileArchive, '#eab308'], 'Linux package': [Package, '#eab308'], 'Python package': [Package, '#eab308'],
    'Android app': [Package, '#eab308'], 'VS Code extension': [Package, '#eab308'], 'Java archive': [Package, '#eab308'],
    'Windows program': [Package, '#94a3b8'], 'Windows installer': [Package, '#94a3b8'], JSON: [FileCode, '#14b8a6'],
};
const BY_VIEW = {
    page: [PanelTop, '#6366f1'], doc: [FileText, '#3b82f6'], pdf: [FileText, '#ef4444'], table: [FileSpreadsheet, '#22c55e'],
    picture: [ImageIcon, '#a855f7'], video: [FileVideo, '#a855f7'], audio: [FileAudio, '#a855f7'], code: [FileCode, '#14b8a6'], run: [FileCode, '#14b8a6'],
};
export function iconForArtifact(a) {
    const { view, label } = describeArtifact(a);
    return (BY_LABEL[label] || BY_VIEW[view] || [FileText, '#94a3b8'])[0];
}
function hueOf(a) {
    const { view, label } = describeArtifact(a);
    return (BY_LABEL[label] || BY_VIEW[view] || [null, '#94a3b8'])[1];
}

const EXT = { markdown: 'md', mermaid: 'mmd', htm: 'html' };
/** The file name an artifact is saved under. */
export const saveName = (a, name) => (a.kind === 'file' ? a.fileName || name
    : /\.\w{2,5}$/.test(name) ? name
    : `${name.replace(/[^\p{L}\p{N}.-]+/gu, '-').replace(/^-+|-+$/g, '')}.${EXT[a.language] || a.language || 'txt'}`);

const SHORT = { page: 'HTML', pdf: 'PDF', doc: 'MD' };
/** Short name of a format on its button: HTML, PDF, DOCX … */
export const formatName = (f) => {
    const { view } = describeArtifact(f.versions[0]);
    return f.ext && !f.ext.includes(' ') ? (view === 'page' ? 'HTML' : f.ext.toUpperCase()) : SHORT[view] || f.label;
};
const newestOf = (f) => f.versions[f.versions.length - 1];
/** "12 KB" for a file, "40 lines" for a page written in the chat itself. */
export const sizeOf = (a) => {
    if (a.kind === 'file') return fmtBytes(a.fileSize);
    const n = (a.source || '').split('\n').length;
    return `${n} line${n === 1 ? '' : 's'}`;
};

/** The line under a name: what it is for (or where from), else what it is. */
function detail(entry) {
    const kinds = [...new Set(entry.formats.map(f => f.label))].join(', ');
    const versions = Math.max(...entry.formats.map(f => f.versions.length));
    const parts = entry.section === 'downloads' ? [entry.host || kinds, entry.purpose]
        : entry.section === 'working' ? [kinds, entry.purpose]
        : [kinds, versions > 1 && `${versions} versions`, fmtWhen(entry.newest.createdAt)];
    return parts.filter(Boolean).join(' · ');
}

/** One file, or one document in several formats. A click opens it; the buttons
 *  at the end save it. */
export function EntryRow({ entry, current, onOpen }) {
    const first = openable(entry);
    const Icon = iconForArtifact(first);
    const save = (f) => { const a = newestOf(f); downloadArtifact(a, saveName(a, entry.name)); };
    const Open = first.url ? 'a' : 'button';
    const several = entry.formats.length > 1;
    const text = detail(entry);
    // The href keeps "open in a new tab" and "save link as" working.
    const open = (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (onOpen(first) !== false) e.preventDefault();
    };
    return (
        <div className="art-row" aria-current={current || undefined}>
            <Open className="art-open" onClick={open} title={`${entry.name}${text ? `\n${text}` : ''}`}
                {...(first.url ? { href: first.url, target: '_blank', rel: 'noopener noreferrer' } : { type: 'button' })}>
                <span className="art-tile" style={{ '--tile': hueOf(first) }}><Icon strokeWidth={1.75} /></span>
                <span className="art-text">
                    <span className="art-name"><ArtName name={entry.name} /></span>
                    <span className="art-detail">{!several && <span className="desk:hidden">{sizeOf(first)} · </span>}{text}</span>
                </span>
                {!several && <span className="art-size phone:hidden">{sizeOf(first)}</span>}
            </Open>
            {several ? entry.formats.map(f => (
                <button key={f.ext} type="button" className="art-format" onClick={() => save(f)} title={`Save as ${formatName(f)} (${sizeOf(newestOf(f))})`} aria-label={`Save ${entry.name} as ${formatName(f)}`}>
                    <Download strokeWidth={2} />{formatName(f)}
                </button>
            )) : (
                <button type="button" className="art-save" onClick={() => save(entry.formats[0])} title="Save" aria-label={`Save ${entry.name}`}>
                    <Download strokeWidth={1.9} />
                </button>
            )}
        </div>
    );
}

/** A long name is cut before its ending, where versions and file types differ. */
function ArtName({ name }) {
    const at = name.length > 24 ? Math.max(name.lastIndexOf('.'), name.length - 12) : name.length;
    return <span className="art-stem"><span>{name.slice(0, at)}</span>{at < name.length && <span>{name.slice(at)}</span>}</span>;
}

const FOLDED = 'artifactSectionsFolded';
const readFolded = () => { try { return JSON.parse(localStorage.getItem(FOLDED)) || []; } catch (_) { return []; } };
const FEW = 6;

/** Every file of the chat, section by section. */
export function EntryList({ entries, currentKey, onOpen }) {
    const [folded, setFolded] = useState(readFolded);
    const [whole, setWhole] = useState([]); // long sections shown in full
    const [query, setQuery] = useState('');
    const q = query.trim().toLowerCase();
    const found = q ? entries.filter(e => `${e.name} ${e.purpose} ${e.host} ${e.formats.map(f => `${f.ext} ${f.label}`).join(' ')}`.toLowerCase().includes(q)) : entries;
    const sections = bySection(found);
    const toggle = (id) => {
        const next = folded.includes(id) ? folded.filter(x => x !== id) : [...folded, id];
        setFolded(next);
        try { localStorage.setItem(FOLDED, JSON.stringify(next)); } catch (_) { /* private window */ }
    };
    return (
        <div className="art-list">
            {entries.length > 8 && (
                <label className="art-search">
                    <Search strokeWidth={1.9} aria-hidden="true" />
                    <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a file" aria-label="Find a file" />
                </label>
            )}
            {sections.map(s => {
                const open = !!q || !folded.includes(s.id);
                const all = !!q || whole.includes(s.id) || s.entries.length <= FEW + 1;
                return (
                    <section key={s.id} className="art-section" data-section={s.id}>
                        <button type="button" className="art-head" aria-expanded={open} onClick={() => toggle(s.id)}>
                            <span className="art-head-name">{s.label}</span>
                            <span className="art-count">{s.entries.length}</span>
                            <span className="art-hint">{s.hint}</span>
                            <ChevronDown strokeWidth={1.9} />
                        </button>
                        <SmoothCollapse open={open}>
                            <div className="art-rows">
                                {(all ? s.entries : s.entries.slice(0, FEW)).map(e => (
                                    <EntryRow key={e.key} entry={e} current={e.key === currentKey} onOpen={onOpen} />
                                ))}
                                {!all && <button type="button" className="art-more" onClick={() => setWhole(w => [...w, s.id])}>Show all {s.entries.length}</button>}
                            </div>
                        </SmoothCollapse>
                    </section>
                );
            })}
            {!sections.length && <div className="art-none">No file matches “{query.trim()}”.</div>}
        </div>
    );
}

/** The formats and versions of the open file; nothing when there is only one. */
export function Variants({ place, onPick }) {
    if (!place) return null;
    const { entry, format, at } = place;
    const n = format.versions.length;
    if (entry.formats.length < 2 && n < 2) return null;
    return (
        <div className="art-variants">
            {entry.formats.length > 1 && (
                <div className="art-formats" role="group" aria-label="Format">
                    {entry.formats.map(f => (
                        <button key={f.ext} type="button" aria-pressed={f === format} onClick={() => onPick(newestOf(f))}>{formatName(f)}</button>
                    ))}
                </div>
            )}
            {n > 1 && (
                <label className="art-version">
                    <select value={at} onChange={e => onPick(format.versions[+e.target.value])} aria-label="Version">
                        {format.versions.map((v, i) => <option key={v.id} value={i}>{`Version ${i + 1}${i === n - 1 ? ' (newest)' : ''}`}</option>).reverse()}
                    </select>
                    <ChevronDown strokeWidth={2} />
                </label>
            )}
        </div>
    );
}

export const sectionLabel = (id) => (SECTIONS.find(s => s.id === id) || {}).label || 'Artifact';
