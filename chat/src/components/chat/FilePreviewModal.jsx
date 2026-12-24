import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, FileText, Image as ImageIcon, FileCode, FileSpreadsheet, FileArchive, Mail } from 'lucide-react';
import PhonePage from '../PhonePage';
import PdfView from './PdfView';
import ZoomPicture from './ZoomPicture';
import { CodeView, CsvView, DocView, MailView, PlainText, Problem, SheetTabs, SheetView, Waiting } from './FileViews';
import { fmtBytes } from '../../utils/artifacts';
import { useOverlay, usePhone } from '../../utils/overlay';

// Human-readable byte size for the preview header. Bytes < 1KB stay raw,
// otherwise append a KB/MB approximation.
function formatBytes(bytes) {
    if (typeof bytes !== 'number' || !isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return `${bytes} bytes`;
    if (bytes < 1024 * 1024) return `${bytes.toLocaleString()} bytes (${(bytes / 1024).toFixed(1)} KB)`;
    return `${bytes.toLocaleString()} bytes (${(bytes / 1024 / 1024).toFixed(2)} MB)`;
}

// Map common extensions to prism language ids. Falls back to 'markup' for
// anything we don't recognise — readable, just no highlighting.
const EXT_TO_LANG = {
    js: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx',
    py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java',
    c: 'c', cpp: 'cpp', h: 'c', hpp: 'cpp', cs: 'csharp', php: 'php',
    swift: 'swift', kt: 'kotlin', scala: 'scala', sh: 'bash', bash: 'bash',
    zsh: 'bash', ps1: 'powershell', sql: 'sql',
    json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml',
    xml: 'markup', html: 'markup', svg: 'markup',
    css: 'css', scss: 'scss', less: 'less',
    md: 'markdown', markdown: 'markdown',
};

function extFromFilename(filename) {
    if (!filename) return '';
    const m = filename.toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
}

function isProbablyCode(filename) {
    const ext = extFromFilename(filename);
    return ext in EXT_TO_LANG && ext !== 'md' && ext !== 'markdown';
}

const MAX_TEXT = 200000; // longer files are cut, so the page and prism don't choke

/**
 * A sent file whose content was not kept in the message carries an
 * attachmentId: fetch the sheets of a spreadsheet, or the text of anything
 * that is neither a PDF nor a picture.
 */
function useStoredContent({ type, content, sheets, attachmentId }) {
    const isSheet = type === 'spreadsheet';
    const inline = isSheet ? (Array.isArray(sheets) && sheets.length > 0 ? sheets : null) : content;
    const wanted = !!attachmentId && !inline && !['pdf', 'image', 'archive'].includes(type);
    const [stored, setStored] = useState({});
    useEffect(() => {
        if (!wanted) return undefined;
        let cancelled = false;
        (async () => {
            try {
                const resp = await fetch(`/api/attachments/${encodeURIComponent(attachmentId)}${isSheet ? '/meta' : ''}`, { credentials: 'include' });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                let value;
                if (isSheet) {
                    value = (await resp.json())?.sheets;
                    if (!Array.isArray(value)) throw new Error('attachment has no sheet data');
                } else {
                    value = await resp.text();
                    if (value.length > MAX_TEXT) {
                        value = `${value.slice(0, MAX_TEXT)}\n\n…[preview truncated at ${MAX_TEXT.toLocaleString()} of ${value.length.toLocaleString()} characters]`;
                    }
                }
                if (!cancelled) setStored({ value });
            } catch (e) {
                if (!cancelled) setStored({ error: e.message || String(e) });
            }
        })();
        return () => { cancelled = true; };
    }, [wanted, isSheet, attachmentId]);
    const value = inline || stored.value;
    return {
        sheets: isSheet ? value : null,
        content: isSheet ? content : value,
        error: stored.error && `Failed to load ${isSheet ? 'spreadsheet' : 'file'}: ${stored.error}`,
        waiting: wanted && stored.value === undefined && !stored.error && (isSheet ? 'Fetching sheet data…' : 'Fetching file…'),
    };
}

export default function FilePreviewModal({ attachment, onClose }) {
    return attachment ? <Preview attachment={attachment} onClose={onClose} /> : null;
}

function Preview({ attachment, onClose }) {
    const phone = usePhone();
    const stored = useStoredContent(attachment);
    const [sheet, setSheet] = useState(0);
    // Disable body scroll while open.
    useEffect(() => {
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = prevOverflow; };
    }, []);

    const { filename, type, charCount, pageCount, sheetCount, estimatedTokens, size } = attachment;
    const chars = typeof charCount === 'number' && `${charCount.toLocaleString()} chars`;
    const parts = [
        typeof size === 'number' && (phone ? fmtBytes(size) : formatBytes(size)),
        !phone && chars,
        typeof pageCount === 'number' && `${pageCount} page${pageCount === 1 ? '' : 's'}`,
        typeof sheetCount === 'number' && `${sheetCount} sheet${sheetCount === 1 ? '' : 's'}`,
        typeof estimatedTokens === 'number' && `~${estimatedTokens.toLocaleString()} tokens`,
        phone && chars,
    ].filter(Boolean);
    const frame = {
        name: filename || 'Preview',
        label: filename ? `Preview of ${filename}` : 'File preview',
        meta: parts.join(' · '),
        tabs: stored.sheets && stored.sheets.length > 1
            ? <SheetTabs sheets={stored.sheets} active={sheet} onPick={setSheet} /> : null,
        onClose,
    };
    const body = <PreviewBody attachment={attachment} stored={stored} sheet={sheet} phone={phone} />;
    if (phone) return <PhonePage {...frame} tools={frame.tabs} closeLabel="Close preview">{body}</PhonePage>;
    return <Dialog {...frame} icon={<PreviewIcon type={type} filename={filename} />}>{frame.tabs}{body}</Dialog>;
}

// Backdrop + centered card. Reuses the same z-index / animation pattern
// ConfirmDialog.jsx uses so layered modals don't fight over stacking.
function Dialog({ name, label, meta, icon, onClose, children }) {
    const dlgRef = useRef(null);
    useOverlay(true, onClose, dlgRef);
    return createPortal(
        <>
            <div
                className="dlg-backdrop z-[9998] animate-in"
                onClick={onClose}
            />
            <div className="dlg-stage fixed inset-0 z-[9999] flex items-center justify-center p-4">
                <div
                    ref={dlgRef}
                    role="dialog"
                    aria-modal="true"
                    aria-label={label}
                    className="dlg preview-dlg w-full max-w-5xl animate-scale-in"
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className="dlg-header">
                        {icon}
                        <div className="preview-names">
                            <div className="dlg-title">{name}</div>
                            {meta && <div className="preview-meta">{meta}</div>}
                        </div>
                        <button
                            onClick={onClose}
                            aria-label="Close preview"
                            className="ui-icon-btn ui-icon-btn-lg"
                        >
                            <X strokeWidth={2} />
                        </button>
                    </div>
                    <div className="dlg-body">{children}</div>
                </div>
            </div>
        </>,
        document.body,
    );
}

function PreviewIcon({ type, filename }) {
    const sx = { width: 16, height: 16 };
    const wrap = (icon, color) => (
        <div style={{
            width: 32, height: 32, borderRadius: 8,
            display: 'grid', placeItems: 'center',
            background: 'color-mix(in oklab, ' + color + ' 14%, transparent)',
            color,
            flexShrink: 0,
        }}>{icon}</div>
    );
    if (type === 'image') return wrap(<ImageIcon style={sx} />, 'var(--accent)');
    if (type === 'spreadsheet') return wrap(<FileSpreadsheet style={sx} />, '#10b981');
    if (type === 'archive') return wrap(<FileArchive style={sx} />, '#f59e0b');
    if (type === 'pdf') return wrap(<FileText style={sx} />, '#ef4444');
    if (type === 'email') return wrap(<Mail style={sx} />, '#06b6d4');
    if (isProbablyCode(filename)) return wrap(<FileCode style={sx} />, 'var(--accent)');
    return wrap(<FileText style={sx} />, 'var(--ink-3)');
}

function PreviewBody({ attachment, stored, sheet, phone }) {
    const { type, filename, dataUrl, attachmentId } = attachment;
    const ext = extFromFilename(filename);
    if (stored.error) return <Problem>{stored.error}</Problem>;
    if (stored.waiting) return <Waiting>{stored.waiting}</Waiting>;

    // The bytes are in the message (just sent, or an old conversation) or on the server.
    if (type === 'pdf' && (dataUrl || attachmentId)) {
        return <PdfView src={dataUrl || `/api/attachments/${encodeURIComponent(attachmentId)}`} />;
    }
    if (type === 'image' && dataUrl) {
        if (phone) return <ZoomPicture src={dataUrl} alt={filename || 'image'} />;
        return <div className="fv-image"><img src={dataUrl} alt={filename || 'image'} /></div>;
    }
    if (stored.sheets) return <SheetView sheet={stored.sheets[sheet]} />;
    if (type === 'archive') {
        // Defensive: normally the chip isn't clickable for archives
        // (isAttachmentPreviewable returns false). If a stale chip
        // somehow triggers the modal, explain instead of leaking the
        // tool-call marker text.
        return (
            <div className="fv-empty">
                Archives can't be previewed inline. Ask the model to extract this file — it'll use the <code>extract_archive</code> tool.
            </div>
        );
    }
    const { content } = stored;
    if (content) {
        if (type === 'email') return <MailView content={content} />;
        if (ext === 'csv') return <CsvView text={content} />;
        if (isProbablyCode(filename)) return <CodeView code={content} language={EXT_TO_LANG[ext] || 'markup'} />;
        // .txt and pasted text stay plain: the markdown renderer would mangle
        // prose that happens to look like markdown.
        if (ext === 'md' || ext === 'markdown') return <DocView text={content} />;
        return <PlainText text={content} />;
    }
    if (dataUrl) {
        // Unknown binary — offer download.
        return (
            <div className="fv-empty">
                <div>No inline preview available for this file type.</div>
                <a href={dataUrl} download={filename || 'download'}>Download {filename || 'file'}</a>
            </div>
        );
    }
    return <div className="fv-empty is-quiet">Nothing to preview.</div>;
}
