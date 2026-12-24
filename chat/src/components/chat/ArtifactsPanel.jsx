import React, { useState, useEffect } from 'react';
import { X, Eye, Code, Download, Share2, FileText, Maximize2, Minimize2 } from 'lucide-react';
import { usePhone } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';
import { downloadArtifact, extractArtifacts, fmtBytes, fmtWhen, langFromName } from '../../utils/artifacts';
import { hasText, useArtifact } from './useArtifact';
import ArtifactsPage from './ArtifactsPage';
import CodeBlock from './CodeBlock';
import HtmlFrame, { canFrame } from './HtmlFrame';
import RunnablePreview from './RunnablePreview';

export { extractArtifacts, langFromName };

/**
 * Pages, documents and files of the chat: a panel at the side (docked, or a
 * window that can be dragged around), and on a phone a page of its own.
 */
export default function ArtifactsPanel(props) {
    return usePhone() ? <ArtifactsPage {...props} /> : <DockedPanel {...props} />;
}

// Window size and drag distance as CSS lengths ("Desktop site" zooms the page).
const winW = () => window.innerWidth / pageZoom();
const winH = () => window.innerHeight / pageZoom();

function DockedPanel({ open, artifacts = [], activeId, onSelect, onClose }) {
    const { active, tab, setTab, fileSource, copied, copy } = useArtifact(artifacts, activeId);

    // --- Resize (docked) + detach (floating window) ----------------------
    // Self-contained, no ChatContainer changes: docked mode overrides the
    // flex-item width; detached mode pops the <aside> out of flow as a
    // position:fixed window the user can drag anywhere and resize from the
    // corner. All geometry persists to localStorage so it survives reloads.
    const [docW, setDocW] = useState(() => {
        const v = parseInt(localStorage.getItem('artifactsPanelWidth'), 10);
        // Default roomier (640) so an HTML/app preview fits without being cut
        // off; cap generously (up to ~92% of the viewport) so the panel can
        // expand to fill the display when the user drags it wider.
        const cap = Math.max(640, Math.round(winW() * 0.92));
        return Number.isFinite(v) ? Math.max(320, Math.min(v, cap)) : 640;
    });
    const [detached, setDetached] = useState(() => localStorage.getItem('artifactsPanelDetached') === '1');
    const [winPos, setWinPos] = useState(() => {
        try {
            const f = JSON.parse(localStorage.getItem('artifactsPanelFloat') || 'null');
            if (f && typeof f.x === 'number') return f;
        } catch (_) { /* ignore */ }
        return { x: Math.max(40, winW() - 620), y: 96, w: 560, h: 640 };
    });
    // While a drag is active we lay a transparent full-viewport overlay on
    // top so the preview <iframe> doesn't swallow the mousemove stream.
    const [dragging, setDragging] = useState(false);

    useEffect(() => { try { localStorage.setItem('artifactsPanelWidth', String(Math.round(docW))); } catch (_) {} }, [docW]);
    useEffect(() => { try { localStorage.setItem('artifactsPanelDetached', detached ? '1' : '0'); } catch (_) {} }, [detached]);
    useEffect(() => { try { localStorage.setItem('artifactsPanelFloat', JSON.stringify(winPos)); } catch (_) {} }, [winPos]);

    // Generic pointer-drag: binds window listeners for one drag, restores
    // selection/cursor on release. `onMove(dx, dy)` gets the delta from the
    // press point each frame.
    const startDrag = (e, onMove, cursor) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const sx = e.clientX, sy = e.clientY;
        setDragging(true);
        document.body.style.userSelect = 'none';
        document.body.style.cursor = cursor || 'default';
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
        const s = winPos;
        startDrag(e, (dx, dy) => {
            const x = Math.max(0, Math.min(s.x + dx, winW() - 120));
            const y = Math.max(0, Math.min(s.y + dy, winH() - 48));
            setWinPos(p => ({ ...p, x, y }));
        }, 'grabbing');
    };
    const onFloatResize = (e) => {
        const s = winPos;
        startDrag(e, (dx, dy) => {
            const w = Math.max(360, Math.min(s.w + dx, winW() - s.x));
            const h = Math.max(300, Math.min(s.h + dy, winH() - s.y));
            setWinPos(p => ({ ...p, w, h }));
        }, 'nwse-resize');
    };

    if (!open) return null;

    const panel = {
        height: '100%',
        flexShrink: 0,
        borderLeft: '1px solid var(--rule)',
        background: 'var(--bg-2)',
        display: 'flex', flexDirection: 'column',
    };
    const panelStyle = detached
        ? {
            position: 'fixed', left: winPos.x, top: winPos.y,
            width: winPos.w, height: winPos.h,
            zIndex: 60, borderRadius: 12, overflow: 'hidden',
            border: '1px solid var(--rule)',
            boxShadow: '0 24px 60px -12px rgba(0,0,0,0.55)',
            background: 'var(--bg-2)',
            display: 'flex', flexDirection: 'column',
        }
        // Beside the sidebar the chat keeps 360px, unless the panel was dragged
        // wider on purpose.
        : { ...panel, position: 'relative', width: docW > 640 ? docW : `min(${docW}px, max(320px, 100vw - 628px))` };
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
        display: 'inline-flex', alignItems: 'center', gap: 6,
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
        fontSize: 10.5, '--fs': '10.5px', color: 'var(--ink-4)',
        fontFamily: 'var(--font-mono)',
        paddingRight: 4, marginLeft: 'auto',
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
            <aside style={panelStyle} className="artifacts-panel">
            {/* Docked: left-edge resize handle */}
            {!detached && (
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
                    style={{ flex: 1, minWidth: 0, cursor: detached ? 'move' : 'default' }}
                    onMouseDown={detached ? onFloatMove : undefined}
                >
                    <div style={{
                        fontSize: 10.5, '--fs': '10.5px', color: 'var(--ink-3)',
                        letterSpacing: '.06em', textTransform: 'uppercase', fontWeight: 600,
                    }}>
                        {active ? 'Artifact' : 'Artifacts'}
                    </div>
                    <div style={{
                        fontSize: 14, '--fs': '14px', fontWeight: 600, color: 'var(--ink)',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        marginTop: 2, letterSpacing: '-.01em',
                    }}>
                        {active ? active.title : `${artifacts.length} artifact${artifacts.length === 1 ? '' : 's'}`}
                    </div>
                </div>
                {active && (active.kind === 'file' && active.url ? (
                    // The href is kept so "Save link as" still works.
                    <a
                        href={active.url + (active.url.includes('?') ? '&' : '?') + 'download=1'}
                        download={active.fileName || active.title}
                        title="Download"
                        aria-label={`Download ${active.title}`}
                        onClick={(e) => { e.preventDefault(); downloadArtifact(active, active.fileName || active.title || 'download'); }}
                        className="ui-icon-btn"
                        style={{ textDecoration: 'none' }}
                    >
                        <Download strokeWidth={1.75} />
                    </a>
                ) : (
                    <button
                        className="ui-icon-btn"
                        onClick={() => downloadArtifact(active, `${active.title.replace(/[^a-z0-9.-]+/gi, '_')}.${active.language || 'txt'}`)}
                        title="Download"
                        aria-label={`Download ${active.title}`}
                    >
                        <Download strokeWidth={1.75} />
                    </button>
                ))}
                <button
                    className="ui-icon-btn"
                    onClick={() => setDetached(d => !d)}
                    title={detached ? 'Dock to side' : 'Detach — float anywhere'}
                    aria-label={detached ? 'Dock to side' : 'Detach the panel'}
                >
                    {detached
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
                <button style={tabBtn(tab === 'list')} onClick={() => setTab('list')}>
                    <FileText style={{ width: 13, height: 13 }} strokeWidth={1.75} />
                    <span>All ({artifacts.length})</span>
                </button>
                <span style={version}>
                    {active
                        ? ((active.kind === 'file'
                            ? `${active.language || 'file'}${active.fileSize ? ' · ' + fmtBytes(active.fileSize) : ''}`
                            : `${active.language || 'text'} · ${(active.source || '').split('\n').length} lines`)
                            + (fmtWhen(active.createdAt) ? ` · ${fmtWhen(active.createdAt)}` : ''))
                        : ''}
                </span>
            </div>

            <div style={body}>
                {tab === 'list' ? (
                    <ArtifactList
                        artifacts={artifacts}
                        activeId={active?.id}
                        onSelect={(id) => { onSelect?.(id); setTab('preview'); }}
                    />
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
                {active && (
                    <button
                        className="ui-btn ui-btn-sm ui-btn-primary"
                        onClick={copy}
                    >
                        <Share2 strokeWidth={1.75} />
                        <span>{copied ? 'Copied' : 'Copy'}</span>
                    </button>
                )}
            </div>
            {/* Detached: bottom-right resize grip */}
            {detached && (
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
                <Code style={{ width: 24, height: 24 }} strokeWidth={1.5} />
            </div>
            <div style={{ fontSize: 14, '--fs': '14px', fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>
                No artifacts yet
            </div>
            <div style={{ fontSize: 12.5, '--fs': '12.5px', color: 'var(--ink-3)', maxWidth: 280, lineHeight: 1.55 }}>
                Code blocks in assistant responses will appear here.
                Click one in chat to open it in Preview.
            </div>
        </div>
    );
}

function ArtifactList({ artifacts, activeId, onSelect }) {
    if (!artifacts.length) return <EmptyState />;
    // Artifacts are extracted in chronological order (messages in order, blocks
    // within a message in order), so the LAST one is the most recent.
    const mostRecentId = artifacts[artifacts.length - 1].id;
    return (
        <div style={{ padding: '10px 10px 30px' }}>
            {artifacts.map(a => {
                const isLatest = a.id === mostRecentId;
                const when = fmtWhen(a.createdAt);
                const meta = a.kind === 'file'
                    ? `${a.language}${a.fileSize ? ' · ' + fmtBytes(a.fileSize) : ''}`
                    : `${a.language} · ${(a.source || '').split('\n').length} lines`;
                return (
                    <button
                        key={a.id}
                        onClick={() => onSelect(a.id)}
                        style={{
                            display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                            padding: '10px 12px', marginBottom: 4,
                            background: a.id === activeId ? 'var(--accent-soft)' : 'transparent',
                            border: isLatest && a.id !== activeId
                                ? '1px solid var(--accent)'
                                : '1px solid var(--rule)',
                            borderRadius: 10,
                            textAlign: 'left', cursor: 'pointer',
                            color: 'var(--ink)',
                            transition: 'background .1s, border-color .1s',
                        }}
                        onMouseEnter={(e) => {
                            if (a.id !== activeId) e.currentTarget.style.background = 'var(--surface)';
                        }}
                        onMouseLeave={(e) => {
                            if (a.id !== activeId) e.currentTarget.style.background = 'transparent';
                        }}
                    >
                        <div style={{
                            width: 28, height: 28, borderRadius: 6,
                            background: a.id === activeId ? 'var(--accent)' : 'var(--bg-2)',
                            color: a.id === activeId ? 'var(--accent-ink)' : 'var(--ink-3)',
                            display: 'grid', placeItems: 'center',
                            flexShrink: 0,
                        }}>
                            <Code style={{ width: 14, height: 14 }} strokeWidth={1.75} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span style={{
                                    fontSize: 12.5, '--fs': '12.5px', fontWeight: 500, color: 'var(--ink)',
                                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                    minWidth: 0,
                                }}>
                                    {a.title}
                                </span>
                                {isLatest && (
                                    <span style={{
                                        flexShrink: 0,
                                        fontSize: 9.5, '--fs': '9.5px', fontWeight: 700, letterSpacing: 0.4,
                                        textTransform: 'uppercase',
                                        padding: '0 5px', lineHeight: '15px', borderRadius: 999,
                                        background: 'var(--accent)', color: 'var(--accent-ink)',
                                    }}>
                                        Latest
                                    </span>
                                )}
                            </div>
                            <div style={{
                                fontSize: 11, '--fs': '11px', color: 'var(--ink-3)', marginTop: 2,
                                display: 'flex', alignItems: 'center', gap: 6,
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                            }}>
                                <span>{meta}</span>
                                {when && <span style={{ color: 'var(--ink-4)' }}>· {when}</span>}
                            </div>
                        </div>
                    </button>
                );
            })}
        </div>
    );
}
