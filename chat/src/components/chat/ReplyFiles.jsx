import React, { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import SmoothCollapse from './SmoothCollapse';
import { ArtifactImages, isImageArtifact } from './ArtifactList';
import { EntryRow } from './ArtifactEntries';
import { ToolTile } from './ToolIconStack';
import { fileArtifacts, fmtBytes } from '../../utils/artifacts';
import { buildEntries, SECTIONS } from '../../utils/artifactEntries';

const TILE = { working: 'extract_archive', downloads: 'download_file' };
const FEW = 3;

/**
 * The files of one reply. What was made for the reader stands in the reply;
 * what the work left behind (working files, downloads) is one folded line per
 * kind. When there is nothing else, those are what was asked for: shown.
 */
export default function ReplyFiles({ toolCalls, skipPreviewUrls, onOpen }) {
    // The browser agent shows its own last picture (BrowserAgentPanel).
    const files = fileArtifacts(toolCalls).filter(a => !/^browser-agent-/.test(a.title));
    // A reply that is being written renders per frame: sort only when a file came in.
    const mark = files.map(a => `${a.url}|${a.fileSize}`).join('\n');
    const entries = useMemo(() => buildEntries(files), [mark]);
    if (!entries.length) return null;

    const main = entries.filter(e => e.section === 'reports' || e.section === 'pictures' || e.delivered);
    const rest = entries.filter(e => !main.includes(e));
    const plain = !main.length && rest.length <= FEW;
    const order = SECTIONS.map(x => x.id);
    const shown = [...(plain ? rest : main)].sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section));
    const open = (a) => (onOpen ? onOpen({ url: a.url }) : false);
    return (
        <div className="msg-files">
            <ArtifactImages artifacts={files.filter(isImageArtifact)} skipPreviewUrls={skipPreviewUrls} />
            {shown.length > 0 && <div className="art-rows art-cards">{shown.map(e => <EntryRow key={e.key} entry={e} onOpen={open} />)}</div>}
            {!plain && SECTIONS.map(s => {
                const list = rest.filter(e => e.section === s.id);
                return list.length > 0 && <Fold key={s.id} section={s} entries={list} startOpen={!main.length} onOpen={open} />;
            })}
        </div>
    );
}

function Fold({ section, entries, startOpen, onOpen }) {
    const [open, setOpen] = useState(startOpen);
    const bytes = entries.reduce((n, e) => n + (e.newest.fileSize || 0), 0);
    return (
        <div className="art-fold">
            <button type="button" className="srcx-bar bar-style" aria-expanded={open} onClick={() => setOpen(v => !v)}>
                <span className="srcx-stack"><ToolTile name={TILE[section.id]} ring /></span>
                <span className="msg-turn-label">{section.label}</span>
                <span className="msg-turn-totals">{[`${entries.length} file${entries.length === 1 ? '' : 's'}`, fmtBytes(bytes)].filter(Boolean).join(' · ')}</span>
                <ChevronDown className="srcx-chev" strokeWidth={1.75} />
            </button>
            <SmoothCollapse open={open}>
                <div className="art-rows art-cards">{entries.map(e => <EntryRow key={e.key} entry={e} onOpen={onOpen} />)}</div>
            </SmoothCollapse>
        </div>
    );
}
