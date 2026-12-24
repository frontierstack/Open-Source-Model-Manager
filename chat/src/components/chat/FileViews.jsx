import React, { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Highlight, themes } from 'prism-react-renderer';
import MessageContent from './MessageContent';
import PdfView from './PdfView';
import RunnablePreview from './RunnablePreview';
import ZoomPicture from './ZoomPicture';
import { useChatStore } from '../../stores/useChatStore';
import { usePhone } from '../../utils/overlay';

/**
 * How a file looks: text, code, tables, mail, pictures. Used by the preview of
 * a sent file and by the artifacts page on phones. Styles: `.fv-*` in panels.css.
 */

export const Waiting = ({ children }) => <div className="fv-wait"><Loader2 className="animate-spin" /><span>{children}</span></div>;
export const Problem = ({ children }) => <div className="fv-problem">{children}</div>;

export function PlainText({ text, muted }) {
    return <pre className={`fv-text${muted ? ' is-muted' : ''}`}>{text}</pre>;
}

const COLOUR_MAX = 60_000; // colouring longer code stalls a phone
export function CodeView({ code, language }) {
    const theme = useChatStore((s) => s.theme);
    const phone = usePhone();
    const isLight = theme === 'light' || (phone && theme === 'research');
    // The text font of the settings is put on every element without this class (index.css).
    const font = phone ? 'font-mono' : '';
    if (phone && code.length > COLOUR_MAX) return <PlainText text={code} />;
    return (
        <div className="fv-code">
            <Highlight code={code} language={language} theme={isLight ? themes.vsLight : themes.vsDark}>
                {({ className, style, tokens, getLineProps, getTokenProps }) => (
                    <pre className={className} style={{ ...style, background: 'transparent' }}>
                        {tokens.map((line, i) => (
                            <div key={i} {...getLineProps({ line })} className="fv-line">
                                <span className="fv-ln">{i + 1}</span>
                                <span className="fv-src">
                                    {line.map((token, k) => <span key={k} {...getTokenProps({ token, className: font })} />)}
                                </span>
                            </div>
                        ))}
                    </pre>
                )}
            </Highlight>
        </div>
    );
}

export const DocView = ({ text }) => <div className="fv-doc"><MessageContent content={text} isStreaming={false} /></div>;

// Simple split that handles quoted cells.
function parseCsv(text, sep = ',') {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQuotes) {
            if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; continue; }
            if (c === '"') { inQuotes = false; continue; }
            cell += c;
            continue;
        }
        if (c === '"') { inQuotes = true; continue; }
        if (c === sep) { row.push(cell); cell = ''; continue; }
        if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') i++;
            row.push(cell);
            rows.push(row);
            row = []; cell = '';
            continue;
        }
        cell += c;
    }
    if (cell.length > 0 || row.length > 0) {
        row.push(cell);
        rows.push(row);
    }
    return rows;
}

export function CsvView({ text, sep }) {
    const rows = useMemo(() => parseCsv(text, sep), [text, sep]);
    if (rows.length === 0) return <PlainText text={text} />;
    return <DataTable rows={rows} />;
}

const ROWS_AT_ONCE = 300; // a phone gets slow with thousands of rows on one page
export function DataTable({ rows }) {
    const phone = usePhone();
    const [shown, setShown] = useState(ROWS_AT_ONCE);
    if (!rows || rows.length === 0) return <PlainText text="(empty)" muted />;
    const header = rows[0];
    const body = phone ? rows.slice(1, shown + 1) : rows.slice(1);
    const more = rows.length - 1 - body.length;
    return (
        <div className="fv-table">
            <table>
                <thead>
                    <tr>
                        <th>#</th>
                        {header.map((h, i) => <th key={i}>{h}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {body.map((r, ri) => (
                        <tr key={ri}>
                            <td>{ri + 2}</td>
                            {/* iterate by header length so short rows still align */}
                            {header.map((_, ci) => <td key={ci}>{r[ci] != null ? String(r[ci]) : ''}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
            {more > 0 && (
                <button type="button" className="ui-btn ui-btn-secondary fv-more" onClick={() => setShown(shown + ROWS_AT_ONCE)}>
                    Show more ({more.toLocaleString()} rows left)
                </button>
            )}
        </div>
    );
}

export function SheetTabs({ sheets, active, onPick }) {
    return (
        <div className="fv-sheets" role="tablist" aria-label="Sheets">
            {sheets.map((s, i) => (
                <button key={s.name + i} type="button" role="tab" className="tap" aria-selected={i === active} onClick={() => onPick(i)}>
                    {s.name} <span>({s.rowCount})</span>
                </button>
            ))}
        </div>
    );
}

export function SheetView({ sheet }) {
    return (
        <>
            {sheet?.truncated && (
                <div className="fv-note">
                    Showing first {sheet.rows.length.toLocaleString()} of {sheet.rowCount.toLocaleString()} rows. Full data is sent to the model.
                </div>
            )}
            {sheet ? <DataTable rows={sheet.rows} /> : <PlainText text="Sheet has no rows." muted />}
        </>
    );
}

// The server turns .eml/.msg into text: "Key: value" lines, an optional
// numbered link list, `---`, the body, and a footer about the attachments.
function parseMail(content) {
    const out = { headers: {}, links: [], body: '', footer: '' };
    if (typeof content !== 'string') return out;
    const sepIdx = content.indexOf('\n---\n');
    const headerBlock = sepIdx >= 0 ? content.slice(0, sepIdx) : '';
    const rest = sepIdx >= 0 ? content.slice(sepIdx + 5) : content;
    let inLinks = false;
    for (const line of headerBlock.split('\n')) {
        if (!line.trim()) { inLinks = false; continue; }
        if (/^Links found:/i.test(line)) { inLinks = true; continue; }
        if (inLinks) {
            const m = line.match(/^\s*\d+\.\s*(?:(.+?):\s*)?(https?:\/\/\S+)\s*$/i);
            if (m) out.links.push({ text: m[1] || m[2], url: m[2] });
            continue;
        }
        const m = line.match(/^([A-Z][a-zA-Z]+):\s*(.+)$/);
        if (m) out.headers[m[1]] = m[2];
    }
    // Keep the footer visible but apart, so the body reads cleanly first.
    const footerIdx = rest.search(/\n---\n(?:Attachments:|\s*--- Attachment Contents)/);
    out.body = (footerIdx >= 0 ? rest.slice(0, footerIdx) : rest).trim();
    if (footerIdx >= 0) out.footer = rest.slice(footerIdx + 1).trim();
    return out;
}

export function MailView({ content }) {
    const { headers, links, body, footer } = useMemo(() => parseMail(content), [content]);
    const { Subject: subject, ...fields } = headers;
    const rows = Object.entries(fields);
    return (
        <div className="fv-mail">
            {(subject || rows.length > 0 || links.length > 0) && (
                <div className="fv-mail-head">
                    {subject && <div className={`fv-mail-subject${rows.length ? '' : ' is-alone'}`}>{subject}</div>}
                    {rows.length > 0 && (
                        <div className="fv-mail-fields">
                            {rows.map(([k, v]) => <React.Fragment key={k}><span>{k}</span><span>{v}</span></React.Fragment>)}
                        </div>
                    )}
                    {links.length > 0 && (
                        <div className="fv-mail-links">
                            <div>{links.length} link{links.length === 1 ? '' : 's'}</div>
                            <ul>
                                {links.slice(0, 25).map((l, i) => (
                                    <li key={i}><a href={l.url} target="_blank" rel="noopener noreferrer">{l.text}</a></li>
                                ))}
                                {links.length > 25 && <li className="is-more">… and {links.length - 25} more</li>}
                            </ul>
                        </div>
                    )}
                </div>
            )}
            <PlainText text={body || content} />
            {footer && (
                <details>
                    <summary>Attachments / footer</summary>
                    <PlainText text={footer} muted />
                </details>
            )}
        </div>
    );
}

function NoPicture({ icon: Icon, children }) {
    return (
        <div className="fv-none">
            <span className="file-tile"><Icon strokeWidth={1.75} /></span>
            {children}
        </div>
    );
}

const asDataUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** An artifact on a phone, by its `view` (utils/artifacts.js describeArtifact). */
export default function FileView({ view, icon, name, language, text, url, waiting, error, onDownload }) {
    if (waiting) return <Waiting>Loading…</Waiting>;
    if (error) return <Problem>This file could not be loaded ({error}).</Problem>;
    if (view === 'picture') return <ZoomPicture src={url || asDataUrl(text)} alt={name} />;
    if (view === 'pdf') return <PdfView src={url} />;
    if (view === 'video') return <div className="fv-media"><video src={url} controls playsInline preload="metadata" /></div>;
    if (view === 'audio') return <NoPicture icon={icon}><audio src={url} controls preload="metadata" /></NoPicture>;
    if (view === 'none') {
        return (
            <NoPicture icon={icon}>
                <p>This kind of file cannot be shown here.</p>
                <button type="button" className="ui-btn ui-btn-primary" onClick={onDownload}>Download</button>
            </NoPicture>
        );
    }
    if (view === 'doc') return <DocView text={text} />;
    if (view === 'table') return <CsvView text={text} sep={language === 'tsv' ? '\t' : ','} />;
    if (view === 'text') return <PlainText text={text} />;
    const code = <CodeView code={text} language={{ xml: 'markup', mermaid: 'markdown' }[language] || language} />;
    return view === 'run' ? <RunnablePreview code={text} language={language}>{code}</RunnablePreview> : code;
}
