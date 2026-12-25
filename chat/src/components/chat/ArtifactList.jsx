import React, { useState } from 'react';
import ImageLightbox from './ImageLightbox';
import { Download, FileText, FileSpreadsheet, Image as ImageIcon, FileArchive, FileCode } from 'lucide-react';

const EXT_ICON = {
    pdf: FileText, txt: FileText, md: FileText, log: FileText,
    docx: FileText, doc: FileText, rtf: FileText, odt: FileText,
    xlsx: FileSpreadsheet, xls: FileSpreadsheet, csv: FileSpreadsheet, ods: FileSpreadsheet,
    png: ImageIcon, jpg: ImageIcon, jpeg: ImageIcon, gif: ImageIcon, webp: ImageIcon, svg: ImageIcon,
    zip: FileArchive, tar: FileArchive, gz: FileArchive, '7z': FileArchive, rar: FileArchive,
    json: FileCode, xml: FileCode, html: FileCode, js: FileCode, ts: FileCode, py: FileCode,
};

function iconFor(name) {
    const ext = (name || '').toLowerCase().split('.').pop();
    return EXT_ICON[ext] || FileText;
}

function fmtSize(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Append `?download=1` to force the server to send
// `Content-Disposition: attachment`. The HTML `download` attr alone is
// advisory — Chrome / Edge silently drop it under corporate policies,
// COOP-isolated contexts, and some self-signed-HTTPS edge cases. A
// server-side attachment header is the only reliable way to make the
// download actually save instead of navigating to the file.
function withDownloadFlag(url) {
    if (typeof url !== 'string' || !url) return url;
    return url + (url.includes('?') ? '&' : '?') + 'download=1';
}

// fetch the artifact as a blob, then hand the bytes to the browser via a
// `blob:` URL + synthetic <a> click. The native <a href download> path
// can be blocked by Chrome with "Network issue" when the server URL is
// served via a self-signed cert + HSTS — Chrome refuses to honor the
// user's cert exception for background download requests. A blob URL is
// in-memory and same-origin, so it bypasses those heuristics entirely.
async function saveViaBlob(url, filename) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const blob = await r.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename || 'download';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i;
export function isImageArtifact(a) {
    const name = a && (a.name || a.title);
    return typeof name === 'string' && IMAGE_EXT.test(name.split('?')[0]);
}

// A picture the model produced (make_downloadable, a chart, a converted or
// edited image) is shown IN the reply — a download card alone made the user
// open a new tab to see what they had asked for. The server serves images
// with an inline disposition, so the same URL works for <img>. A picture that
// fails to load falls back to the card only.
// True when a loaded picture has no size or every pixel is transparent (an
// SVG holding only a <script> renders as an empty default-size box).
function drawsNothing(img) {
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return true;
    if (!/\.svg(\?|$)/i.test(img.currentSrc || img.src)) return false;
    try {
        const c = document.createElement('canvas');
        c.width = Math.min(w, 256); c.height = Math.min(h, 256);
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, c.width, c.height);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return false;
        return true;
    } catch (_) { return false; }
}

function ArtifactImage({ a }) {
    const [failed, setFailed] = useState(false);
    const [empty, setEmpty] = useState(false);
    const [open, setOpen] = useState(false);
    const name = a.name || a.title;
    if (failed) return null;
    if (empty) {
        return (
            <div className="artifact-image-empty" title={name}>
                {name}: no visible picture (the file draws nothing)
            </div>
        );
    }
    return (
        <>
            <a
                href={a.url}
                title={`Open ${name} full size`}
                className="artifact-image"
                onClick={(e) => { e.preventDefault(); setOpen(true); }}
            >
                <img
                    src={a.url}
                    alt={name}
                    loading="lazy"
                    onError={() => setFailed(true)}
                    onLoad={(e) => { if (drawsNothing(e.currentTarget)) setEmpty(true); }}
                />
            </a>
            {open && <ImageLightbox src={a.url} alt={name} onClose={() => setOpen(false)} />}
        </>
    );
}

/** Pictures shown in the reply (skipping any the text already embeds, so one
 *  picture is never shown twice). */
export function ArtifactImages({ artifacts, skipPreviewUrls }) {
    const pathOf = (u) => String(u || '').split('?')[0];
    const seen = new Set((skipPreviewUrls || []).map(pathOf));
    const images = (artifacts || []).filter(a => {
        const k = a && pathOf(a.url);
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
    });
    if (!images.length) return null;
    return (
        <div className={`artifact-images${images.length === 1 ? ' is-one' : ''}`}>
            {images.map((a, i) => <ArtifactImage key={`${a.url}:${i}`} a={a} />)}
        </div>
    );
}

/**
 * ArtifactList — the files of ONE tool call, inside its details. The files of
 * a whole reply are sorted (ReplyFiles). The filename link opens in a new tab
 * (the server sends `inline` for types a browser can show); the download icon
 * appends `?download=1`, which forces a save dialog in browsers that ignore
 * the HTML `download` attribute.
 */
export default function ArtifactList({ artifacts }) {
    if (!Array.isArray(artifacts) || artifacts.length === 0) return null;
    const files = artifacts.filter(a => a && a.url && a.name);
    return (
        <div className="artifact-list">
            {files.map((a, i) => {
                const Icon = iconFor(a.name);
                const sizeText = fmtSize(a.size);
                const dlUrl = withDownloadFlag(a.url);
                const dot = a.name.lastIndexOf('.');
                const stem = dot > 0 ? a.name.slice(0, dot) : a.name;
                return (
                    <div
                        key={(a.runId || '') + ':' + a.name + ':' + i}
                        className="artifact-card"
                    >
                        <span className="artifact-card-icon"><Icon strokeWidth={1.8} /></span>
                        <a
                            href={a.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="artifact-card-open"
                            title={`Open ${a.name} in a new tab`}
                        >
                            {/* Where there is little room the name is cut before its
                                ending, so a PDF can still be told from a page. */}
                            <span className="artifact-card-name">
                                <span className="artifact-card-stem">{stem}</span>{a.name.slice(stem.length)}
                            </span>
                            {sizeText && (
                                <span className="artifact-card-size">{sizeText}</span>
                            )}
                        </a>
                        <a
                            href={dlUrl}
                            download={a.name}
                            title={`Download ${a.name}`}
                            aria-label={`Download ${a.name}`}
                            onClick={(e) => {
                                // Try fetch+blob first; the native <a download>
                                // is the fallback if the blob fetch fails (kept
                                // on the href so right-click → Save As also works).
                                e.preventDefault();
                                saveViaBlob(dlUrl, a.name).catch(() => {
                                    window.location.href = dlUrl;
                                });
                            }}
                            className="ui-icon-btn"
                        >
                            <Download strokeWidth={2} />
                        </a>
                    </div>
                );
            })}
        </div>
    );
}
