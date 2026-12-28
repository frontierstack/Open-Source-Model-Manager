import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { X, Eye, Code, Copy, Download, Files, FileText, Maximize2, Minimize2, PanelRight, PictureInPicture2 } from 'lucide-react';
import { useOverlay, usePhone } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';
import { artifactName, describeArtifact, downloadArtifact, extractArtifacts, fmtWhen, langFromName } from '../../utils/artifacts';
import { buildEntries, locate } from '../../utils/artifactEntries';
import { hasText, useArtifact } from './useArtifact';
import ArtifactsPage from './ArtifactsPage';
import { EntryList, saveName, sectionLabel, sizeOf, Variants } from './ArtifactEntries';
import CodeBlock from './CodeBlock';
import HtmlFrame, { canFrame } from './HtmlFrame';
import RunnablePreview from './RunnablePreview';

export { extractArtifacts, langFromName };

/**
 * Pages, documents and files of the chat: a panel at the side, which can be
 * undocked into a window to drag around and can fill the screen. On a phone a
 * page of its own.
 */
export default function ArtifactsPanel(props) {
    return usePhone() ? <ArtifactsPage {...props} /> : <DockedPanel {...props} />;
}

// Window size and drag distance as CSS lengths ("Desktop site" zooms the page).
const winW = () => window.innerWidth / pageZoom();
const winH = () => window.innerHeight / pageZoom();

// The floating window, whole inside the browser window. Its saved place may be
// from a bigger screen: out of sight, its own "Dock" button is out of reach too.
function fitWindow({ x, y, w, h }) {
    const size = (v, normal, min, max) => Math.min(Math.max(Number.isFinite(v) ? v : normal, min), max);
    const width = size(w, 560, 360, winW());
    const height = size(h, 640, 300, winH());
    return {
        x: size(x, winW() - 620, 0, Math.max(0, winW() - width)),
        y: size(y, 96, 0, Math.max(0, winH() - height)),
        w: width, h: height,
    };
}

function DockedPanel({ open, artifacts = [], activeId, request, onSelect, onClose }) {
    const { active, tab, setTab, fileSource, copied, copy } = useArtifact(artifacts, activeId, request);
    const entries = useMemo(() => (open ? buildEntries(artifacts) : []), [artifacts, open]);
    const place = locate(entries, active);
    const name = active ? artifactName(active) : '';
    const list = tab === 'list';
    const pick = (a) => { onSelect?.(a.id); setTab(t => (t === 'list' ? 'preview' : t)); };

    // Width, docked or floating, and the place of the floating window are kept in
    // this browser. Filling the screen is not: the panel opens by itself while a
    // page is written, and would then cover the reply that is being read.
    const [docW, setDocW] = useState(() => {
        const v = parseInt(localStorage.getItem('artifactsPanelWidth'), 10);
        // Default roomier (640) so an HTML/app preview fits without being cut
        // off; cap generously (up to ~92% of the viewport) so the panel can
        // expand to fill the display when the user drags it wider.
        const cap = Math.max(640, Math.round(winW() * 0.92));
        return Number.isFinite(v) ? Math.max(320, Math.min(v, cap)) : 640;
    });
    const [floating, setFloating] = useState(() => localStorage.getItem('artifactsPanelDetached') === '1');
    const [winPos, setWinPos] = useState(() => {
        try { return JSON.parse(localStorage.getItem('artifactsPanelFloat')) || {}; } catch (_) { return {}; }
    });
    // winPos is where it was put, win is where it fits right now.
    const win = fitWindow(winPos);
    const [, refit] = useReducer(n => n + 1, 0);
    useEffect(() => {
        if (!open || !floating) return undefined;
        window.addEventListener('resize', refit);
        return () => window.removeEventListener('resize', refit);
    }, [open, floating]);
    const [full, setFull] = useState(false);
    const panelRef = useRef(null);
    useEffect(() => { if (!open) setFull(false); }, [open]);
    useOverlay(open && full, () => setFull(false), panelRef);
    // While a drag is active we lay a transparent full-viewport overlay on
    // top so the preview <iframe> doesn't swallow the mousemove stream.
    const [dragging, setDragging] = useState(false);

    useEffect(() => { try { localStorage.setItem('artifactsPanelWidth', String(Math.round(docW))); } catch (_) {} }, [docW]);
    useEffect(() => { try { localStorage.setItem('artifactsPanelDetached', floating ? '1' : '0'); } catch (_) {} }, [floating]);
    useEffect(() => { try { localStorage.setItem('artifactsPanelFloat', JSON.stringify(winPos)); } catch (_) {} }, [winPos]);

    // Binds window listeners for one drag and restores selection and cursor on
    // release. `onMove(dx, dy)` gets the distance from the press point.
    const startDrag = (e, onMove, cursor) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const sx = e.clientX, sy = e.clientY;
        setDragging(true);
        document.body.style.userSelect = 'none';
        document.body.style.cursor = cursor;
        const move = (ev) => onMove((ev.clientX - sx) / pageZoom(), (ev.clientY - sy) / pageZoom());
        const up = () => {
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
            document.body.style.userSelect = '';
            document.body.style.cursor = '';
            setDragging(false);
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
    };
    const onDockResize = (e) => {
        const startW = e.currentTarget.parentElement.offsetWidth;
        // Handle sits on the LEFT edge → dragging left (dx<0) widens.
        startDrag(e, (dx) => {
            // Let the panel expand to fill the display (leave a slim 120px of
            // chat). The old min(1200, innerWidth-260) cap kept wide app
            // previews cut off on big screens.
            const w = Math.max(320, Math.min(startW - dx, winW() - 120));
            setDocW(w);
        }, 'col-resize');
    };
    const onFloatMove = (e) => {
        const s = win;
        startDrag(e, (dx, dy) => {
            const { x, y } = fitWindow({ ...s, x: s.x + dx, y: s.y + dy });
            setWinPos(p => ({ ...p, x, y }));
        }, 'grabbing');
    };
    const onFloatResize = (e) => {
        const s = win;
        startDrag(e, (dx, dy) => {
            const w = Math.max(360, Math.min(s.w + dx, winW() - s.x));
            const h = Math.max(300, Math.min(s.h + dy, winH() - s.y));
            setWinPos({ ...s, w, h });
        }, 'nwse-resize');
    };

    if (!open) return null;

    // Place and look: .artifacts-panel--docked / --floating / --full in files.css.
    const mode = full ? 'full' : floating ? 'floating' : 'docked';
    const movable = mode === 'floating';
    const panelStyle = {
        background: 'var(--bg-2)',
        display: 'flex', flexDirection: 'column',
        ...(movable ? { left: win.x, top: win.y, width: win.w, height: win.h } : {}),
        '--dock': `${docW}px`, '--dock-min': docW > 640 ? `${docW}px` : '320px',
    };
    const header = {
        display: 'flex', alignItems: 'center', gap: 4,
        padding: '10px 10px 10px 16px',
        minHeight: 56,
        borderBottom: '1px solid var(--rule)',
    };
    const tabs = {
        display: 'flex', alignItems: 'center', gap: 2,
        padding: '0 10px',
        borderBottom: '1px solid var(--rule)',
        background: 'var(--bg)',
    };
    const tabBtn = (active) => ({
        display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0, whiteSpace: 'nowrap',
        height: 38, padding: '0 12px',
        fontSize: 12.5, '--fs': '12.5px', fontWeight: 500,
        color: active ? 'var(--ink)' : 'var(--ink-3)',
        borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent',
        marginBottom: -1,
        background: 'transparent', cursor: 'pointer', border: 0,
        borderBottomStyle: 'solid',
        transition: 'color .1s, border-color .1s',
    });
    const version = {
        fontSize: 11.5, '--fs': '11.5px', color: 'var(--ink-3)',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        minWidth: 0, padding: '0 4px 0 12px', marginLeft: 'auto',
    };
    const body = { flex: 1, overflowY: 'auto', background: 'var(--bg)' };
    const footer = {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 14px',
        borderTop: '1px solid var(--rule)',
        background: 'var(--bg-2)',
    };
    return (
        <>
            {/* Drag overlay — keeps mousemove flowing over the preview iframe */}
            {dragging && (
                <div style={{ position: 'fixed', inset: 0, zIndex: 200 }} />
            )}
            <aside ref={panelRef} style={panelStyle} className={`artifacts-panel artifacts-panel--${mode}`}>
            {/* Docked: left-edge resize handle */}
            {mode === 'docked' && (
                <div
                    onMouseDown={onDockResize}
                    title="Drag to resize"
                    style={{
                        position: 'absolute', left: -3, top: 0, bottom: 0, width: 8,
                        cursor: 'col-resize', zIndex: 10,
                    }}
                />
            )}
            <div style={header}>
                <div
                    style={{ flex: 1, minWidth: 0, cursor: movable ? 'move' : 'default' }}
                    onMouseDown={movable ? onFloatMove : undefined}
                >
                    <div style={{
                        fontSize: 10.5, '--fs': '10.5px', color: 'var(--ink-3)',
                        letterSpacing: '.06em', textTransform: 'uppercase', fontWeight: 600,
                    }}>
                        {list || !place ? 'Artifacts' : sectionLabel(place.entry.section)}
                    </div>
                    <div style={{
                        fontSize: 14, '--fs': '14px', fontWeight: 600, color: 'var(--ink)',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        marginTop: 2, letterSpacing: '-.01em',
                    }}>
                        {active && !list ? name : `${entries.length} file${entries.length === 1 ? '' : 's'} in this chat`}
                    </div>
                </div>
                {active && !list && (
                    <button
                        className="ui-icon-btn"
                        onClick={() => downloadArtifact(active, saveName(active, name))}
                        title="Download"
                        aria-label={`Download ${name}`}
                    >
                        <Download strokeWidth={1.75} />
                    </button>
                )}
                {!full && (
                    <button
                        className="ui-icon-btn"
                        onClick={() => setFloating(f => !f)}
                        title={floating ? 'Dock to the side' : 'Undock into a floating window'}
                        aria-label={floating ? 'Dock to the side' : 'Undock into a floating window'}
                    >
                        {floating
                            ? <PanelRight strokeWidth={1.75} />
                            : <PictureInPicture2 strokeWidth={1.75} />}
                    </button>
                )}
                <button
                    className="ui-icon-btn"
                    onClick={() => setFull(f => !f)}
                    title={full ? 'Leave full screen (Esc)' : 'Full screen'}
                    aria-label={full ? 'Leave full screen' : 'Full screen'}
                >
                    {full
                        ? <Minimize2 strokeWidth={1.75} />
                        : <Maximize2 strokeWidth={1.75} />}
                </button>
                <button
                    className="ui-icon-btn ui-icon-btn-lg"
                    onClick={onClose}
                    title="Close"
                    aria-label="Close artifacts panel"
                >
                    <X strokeWidth={2} />
                </button>
            </div>

            <div style={tabs}>
                <button style={tabBtn(tab === 'preview')} onClick={() => setTab('preview')}>
                    <Eye style={{ width: 13, height: 13 }} strokeWidth={1.75} />
                    <span>Preview</span>
                </button>
                <button style={tabBtn(tab === 'source')} onClick={() => setTab('source')}>
                    <Code style={{ width: 13, height: 13 }} strokeWidth={1.75} />
                    <span>Source</span>
                </button>
                <button style={tabBtn(list)} onClick={() => setTab('list')}>
                    <Files style={{ width: 13, height: 13 }} strokeWidth={1.75} />
                    <span>All files ({entries.length})</span>
                </button>
                {active && !list && (
                    <span style={version}>
                        {[describeArtifact(active).label,
                            sizeOf(active),
                            fmtWhen(active.createdAt)].filter(Boolean).join(' · ')}
                    </span>
                )}
            </div>
            {!list && <Variants place={place} onPick={pick} />}

            <div style={body}>
                {list ? (
                    <EntryList entries={entries} currentKey={active?.id === activeId && place ? place.entry.key : null} onOpen={pick} />
                ) : !active ? (
                    <EmptyState />
                ) : tab === 'preview' ? (
                    <FilePreviewBody active={active} fileSource={fileSource} />
                ) : (
                    <FileSourceBody active={active} fileSource={fileSource} />
                )}
            </div>

            <div style={footer}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{
                        width: 7, height: 7, borderRadius: '50%',
                        background: 'var(--ok)',
                    }} />
                    <span style={{ fontSize: 11.5, '--fs': '11.5px', color: 'var(--ink-3)' }}>
                        Synced with chat
                    </span>
                </div>
                {!list && hasText(active) && (
                    <button
                        className="ui-btn ui-btn-sm ui-btn-primary"
                        onClick={copy}
                    >
                        <Copy strokeWidth={1.75} />
                        <span>{copied ? 'Copied' : 'Copy'}</span>
                    </button>
                )}
            </div>
            {/* Floating: bottom-right resize grip */}
            {movable && (
                <div
                    onMouseDown={onFloatResize}
                    title="Drag to resize"
                    style={{
                        position: 'absolute', right: 0, bottom: 0,
                        width: 18, height: 18, cursor: 'nwse-resize', zIndex: 10,
                        background: 'linear-gradient(135deg, transparent 50%, var(--ink-4) 50%, var(--ink-4) 62%, transparent 62%, transparent 74%, var(--ink-4) 74%, var(--ink-4) 86%, transparent 86%)',
                        borderBottomRightRadius: 12,
                    }}
                />
            )}
            </aside>
        </>
    );
}

// Chrome refuses "background" download requests to a self-signed-cert HTTPS
// origin — the built-in PDF viewer's toolbar download button re-fetches the
// URL out-of-page, hits the cert wall, and silently fails ("Network issue"),
// even though the page itself loads fine under the user's cert exception.
// Fetching the bytes in-page and handing the viewer a blob: URL makes the
// in-preview download button save from memory instead of re-fetching.
function useBlobPreviewUrl(active, enabled) {
    const [blobUrl, setBlobUrl] = useState(null);
    useEffect(() => {
        setBlobUrl(null);
        if (!enabled || !active?.url) return undefined;
        let cancelled = false;
        let objectUrl = null;
        fetch(active.url, { credentials: 'include' })
            .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
            .then(blob => {
                if (cancelled) { return; }
                objectUrl = URL.createObjectURL(blob);
                setBlobUrl(objectUrl);
            })
            .catch(() => { /* keep the direct URL fallback */ });
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [active?.id, active?.url, enabled]);
    return blobUrl;
}

// Preview tab body: pages in a sandboxed frame, pictures inline, Python and
// Java with a Run button, other text through CodeBlock, and a link for files
// a browser cannot show.
function FilePreviewBody({ active, fileSource }) {
    // Hook must run unconditionally (before the early returns below). Blob
    // preview only for PDF/audio — video stays on the direct URL so large
    // files stream instead of buffering fully into memory (its reliable
    // download path is the panel-header button).
    const wantsBlobPreview = active.kind === 'file' && !!active.url && ['pdf', 'audio'].includes(active.language);
    const mediaBlobUrl = useBlobPreviewUrl(active, wantsBlobPreview);
    if (['python', 'py', 'python3', 'java'].includes(active.language)) {
        if (active.kind === 'file') {
            if (fileSource?.loading) {
                return <div style={{ padding: 24, color: 'var(--ink-3)', fontSize: 12, '--fs': '12px' }}>Loading…</div>;
            }
            if (fileSource?.error) {
                return <div style={{ padding: 24, color: 'var(--err, #d33)', fontSize: 12, '--fs': '12px' }}>Could not load file: {fileSource.error}</div>;
            }
        }
        const code = active.kind === 'file' ? (fileSource?.text || '') : (active.source || '');
        return <RunnablePreview code={code} language={active.language} />;
    }
    const lang = active.language;
    if (lang === 'html' || lang === 'htm') {
        const text = active.kind === 'file' ? fileSource?.text : active.source;
        if (canFrame({ text, url: active.url })) return <HtmlFrame title={active.title} text={text} url={active.url} />;
    }
    if (active.kind !== 'file') {
        return (
            <div style={{ padding: '16px 18px 40px' }}>
                <CodeBlock code={active.source} language={active.language} isStreaming={false} />
            </div>
        );
    }
    if (lang === 'image') {
        return (
            <div style={{
                width: '100%', height: '100%', overflow: 'auto',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                padding: 16, background: 'var(--bg-2)',
            }}>
                <img
                    src={active.url}
                    alt={active.title}
                    style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                />
            </div>
        );
    }
    if (['pdf', 'audio', 'video'].includes(lang)) {
        // Browsers natively render these in an iframe. Do NOT add a
        // sandbox attribute here — Chrome's built-in PDF viewer is an
        // internal extension that does not initialize in a sandboxed
        // iframe even with allow-same-origin / allow-scripts, and the
        // frame falls back to chrome-error://chromewebdata/. For PDF and
        // audio the iframe swaps to a blob: URL once the bytes are
        // fetched in-page (see useBlobPreviewUrl) so the viewer's own
        // toolbar download button works despite the self-signed cert;
        // video streams from the direct URL (header button downloads it).
        return (
            <iframe
                src={mediaBlobUrl || active.url}
                title={active.title || 'preview'}
                style={{ width: '100%', height: '100%', border: 0, background: 'var(--bg-2)' }}
            />
        );
    }
    if (lang === 'archive' || lang === 'document') {
        return (
            <div style={{
                padding: '32px 24px', display: 'flex', flexDirection: 'column',
                alignItems: 'center', gap: 14, color: 'var(--ink-3)',
            }}>
                <FileText style={{ width: 40, height: 40, color: 'var(--ink-4)' }} strokeWidth={1.25} />
                <div style={{ fontSize: 13, '--fs': '13px', color: 'var(--ink-2)' }}>
                    {lang === 'archive' ? 'Archive — no inline preview.' : 'No inline preview for this kind of file.'}
                </div>
                <a href={active.url} target="_blank" rel="noopener noreferrer"
                   style={{ fontSize: 12, '--fs': '12px', color: 'var(--accent)', textDecoration: 'underline' }}>
                    Open / download {active.fileName || active.title}
                </a>
            </div>
        );
    }
    // Text-ish file (json, md, py, js, csv, ...). Fetch and render via CodeBlock.
    if (fileSource?.loading) {
        return <div style={{ padding: 24, color: 'var(--ink-3)', fontSize: 12, '--fs': '12px' }}>Loading…</div>;
    }
    if (fileSource?.error) {
        return <div style={{ padding: 24, color: 'var(--err, #d33)', fontSize: 12, '--fs': '12px' }}>Could not load file: {fileSource.error}</div>;
    }
    const text = fileSource?.text || '';
    return (
        <div style={{ padding: '16px 18px 40px' }}>
            <CodeBlock code={text} language={active.language} isStreaming={false} />
        </div>
    );
}

// Source tab body. Code artifacts: pre-formatted source. File artifacts:
// fetched bytes for text-ish files, "binary — open in new tab" for the
// rest so the panel never tries to render a 4 MB PNG as text.
function FileSourceBody({ active, fileSource }) {
    const preStyle = {
        margin: 0,
        padding: '20px 22px',
        fontFamily: 'var(--font-mono)',
        fontSize: 12.5, '--fs': '12.5px', lineHeight: 1.6,
        color: 'var(--ink-2)',
        whiteSpace: 'pre',
        overflowX: 'auto',
    };
    if (active.kind !== 'file') {
        return <pre style={preStyle}>{active.source}</pre>;
    }
    if (!hasText(active)) {
        return (
            <div style={{ padding: 24, color: 'var(--ink-3)', fontSize: 12.5, '--fs': '12.5px' }}>
                Binary file — no source view. Use Preview or open in a new tab.
            </div>
        );
    }
    if (fileSource?.loading) {
        return <div style={{ padding: 24, color: 'var(--ink-3)', fontSize: 12, '--fs': '12px' }}>Loading source…</div>;
    }
    if (fileSource?.error) {
        return <div style={{ padding: 24, color: 'var(--err, #d33)', fontSize: 12, '--fs': '12px' }}>Could not load source: {fileSource.error}</div>;
    }
    return <pre style={preStyle}>{fileSource?.text || ''}</pre>;
}

function EmptyState() {
    return (
        <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            height: '100%', padding: '40px 24px',
            color: 'var(--ink-3)', textAlign: 'center',
        }}>
            <div style={{
                width: 56, height: 56, borderRadius: 12,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'grid', placeItems: 'center',
                marginBottom: 14,
            }}>
                <Files style={{ width: 24, height: 24 }} strokeWidth={1.5} />
            </div>
            <div style={{ fontSize: 14, '--fs': '14px', fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>
                No artifacts yet
            </div>
            <div style={{ fontSize: 12.5, '--fs': '12.5px', color: 'var(--ink-3)', maxWidth: 280, lineHeight: 1.55 }}>
                Reports, pages, pictures and files from this chat appear here.
            </div>
        </div>
    );
}
