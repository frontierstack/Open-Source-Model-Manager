import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useOverlay, usePhone } from '../../utils/overlay';
import {
    Plus, Save, Trash2, Edit3, MessageSquare, FileCode2, Upload, ClipboardPaste, Eye, X,
    AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, ArrowDownToLine, Wrench,
} from 'lucide-react';

// System prompts (personas) and the template attached to one.
//
// A prompt is its instructions plus, optionally, a TEMPLATE: code the model's
// output has to follow — an HTML report page, a Markdown layout, a JSON shape.
// The template is stored next to the instructions, not inside them: the server
// keeps it out of the conversation, hands the model only what it has to fill
// in, and checks the result against it (see services/promptTemplate.js).

const TEMPLATE_ACCEPT = '.html,.htm,.md,.markdown,.txt,.json,.xml,.tpl,.mustache,.hbs,.csv,.yaml,.yml';
const MAX_TEMPLATE_BYTES = 2 * 1024 * 1024;
const KIND_LABEL = { html: 'HTML', markdown: 'Markdown', json: 'JSON', text: 'Text' };
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const looksLikePage = (t) => /<!DOCTYPE html|<html[\s>]|<style[\s>]/i.test(t || '');

async function inspect(body) {
    const r = await fetch('/api/prompt-templates/inspect', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    return r.json();
}

// What "Follow exactly" does, for the kind of template attached.
function strictCopy(info, strict) {
    const mode = info && info.mode;
    if (mode === 'data') return 'The page draws itself from its data object: the model fills in that object and the page\'s own code does the rest, so every report has the same layout.';
    if (mode === 'parts' || mode === 'sections' || (info && info.kind === 'html')) {
        return strict
            ? 'The report is built from the template\'s own markup, part by part. Each part is checked against the template (elements, classes, headings, table columns) and sent back if it differs; the CSS and scripts are copied in unchanged.'
            : 'The template\'s design is kept, but the content of each section is written freely — reports can differ in layout.';
    }
    if (mode === 'json') return strict ? 'A reply whose keys differ from the template is taken back and written again to match.' : 'The template is shown to the model as the shape to use; replies are not checked.';
    return strict ? 'A reply that changes the template\'s headings, labels or table columns is taken back and written again to match.' : 'The template is shown to the model as the layout to use; replies are not checked.';
}

function TemplatePreview({ html, name, onClose }) {
    const ref = useRef(null);
    useOverlay(true, onClose, ref);
    return createPortal(
        <div ref={ref} className="tpl-preview" role="dialog" aria-modal="true" aria-label="Template preview" onClick={onClose}>
            <div className="tpl-preview-panel" onClick={(e) => e.stopPropagation()}>
                <div className="tpl-preview-head">
                    <FileCode2 />
                    <span className="tpl-preview-title">{name || 'Template'}</span>
                    <span className="tpl-preview-note">as written, blanks not filled</span>
                    <button type="button" className="set-close tap" onClick={onClose} aria-label="Close preview"><X strokeWidth={2} /></button>
                </div>
                {/* Scripts run, but without this app's origin: the page cannot reach the chat. */}
                <iframe className="tpl-preview-frame" title="Template preview" sandbox="allow-scripts" srcDoc={html} />
            </div>
        </div>,
        document.body,
    );
}

function TemplateSlot({ template, onChange, promptName }) {
    const [info, setInfo] = useState(null);
    const [error, setError] = useState('');
    const [showCode, setShowCode] = useState(false);
    const [showParts, setShowParts] = useState(false);
    const [pasting, setPasting] = useState(false);
    const [pasteText, setPasteText] = useState('');
    const [preview, setPreview] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const fileRef = useRef(null);
    const seq = useRef(0);

    const code = template ? template.code : '';
    const strict = template ? template.strict !== false : true;
    const name = template ? template.name || '' : '';

    // What the server makes of it (the same code that will enforce it).
    useEffect(() => {
        if (!code.trim()) { setInfo(null); setError(''); return undefined; }
        const my = ++seq.current;
        const t = setTimeout(async () => {
            try {
                const d = await inspect({ code, name, strict });
                if (my === seq.current) { setInfo(d.template || null); setError(''); }
            } catch (e) { if (my === seq.current) { setInfo(null); setError(e.message || 'Could not read the template'); } }
        }, 350);
        return () => clearTimeout(t);
    }, [code, name, strict]);

    const attach = useCallback((text, fileName) => {
        if (!text || !text.trim()) return;
        if (text.length > MAX_TEMPLATE_BYTES) { setError('The template is larger than 2 MB.'); return; }
        const guess = fileName || (looksLikePage(text) ? 'template.html' : /^\s*[[{]/.test(text) ? 'template.json' : 'template.md');
        const base = (promptName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        onChange({ name: fileName || (base ? `${base}-${guess}` : guess), code: text, strict: true });
        setPasting(false); setPasteText(''); setError('');
    }, [onChange, promptName]);

    const readFile = useCallback((file) => {
        if (!file) return;
        if (file.size > MAX_TEMPLATE_BYTES) { setError('The template is larger than 2 MB.'); return; }
        const reader = new FileReader();
        reader.onload = () => attach(String(reader.result || ''), file.name);
        reader.onerror = () => setError('The file could not be read.');
        reader.readAsText(file);
    }, [attach]);

    const picker = (
        <input
            ref={fileRef} type="file" accept={TEMPLATE_ACCEPT} style={{ display: 'none' }}
            onChange={(e) => { readFile(e.target.files && e.target.files[0]); e.target.value = ''; }}
        />
    );

    if (!template) {
        return (
            <div>
                {picker}
                {!pasting ? (
                    <div
                        className={`tpl-drop ${dragOver ? 'is-over' : ''}`}
                        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                        onDragLeave={() => setDragOver(false)}
                        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDragOver(false); readFile(e.dataTransfer.files && e.dataTransfer.files[0]); }}
                    >
                        <div className="tpl-drop-icon"><FileCode2 /></div>
                        <div className="tpl-drop-text">
                            <div className="tpl-drop-title">No template attached</div>
                            <div className="tpl-drop-sub">Attach the code the output must follow — an HTML report page, a Markdown layout, a JSON shape. The model fills it in; it does not redesign it.</div>
                        </div>
                        <div className="tpl-drop-actions">
                            <button type="button" className="ui-btn ui-btn-secondary" onClick={() => fileRef.current && fileRef.current.click()}><Upload />Upload file</button>
                            <button type="button" className="ui-btn ui-btn-secondary" onClick={() => setPasting(true)}><ClipboardPaste />Paste code</button>
                        </div>
                    </div>
                ) : (
                    <div className="tpl-paste">
                        <textarea
                            autoFocus value={pasteText} onChange={(e) => setPasteText(e.target.value)}
                            placeholder="Paste the template code here…" rows={8} spellCheck={false}
                            className="set-input tpl-code"
                        />
                        <div className="set-actions">
                            <button type="button" className="ui-btn ui-btn-primary" disabled={!pasteText.trim()} onClick={() => attach(pasteText, '')}>Attach</button>
                            <button type="button" className="ui-btn ui-btn-secondary" onClick={() => { setPasting(false); setPasteText(''); }}>Cancel</button>
                        </div>
                    </div>
                )}
                {error && <div className="tpl-warn"><AlertTriangle /><span>{error}</span></div>}
            </div>
        );
    }

    const kind = info ? info.kind : (looksLikePage(code) ? 'html' : 'text');
    const alwaysExact = info && info.mode === 'data';
    const fixable = kind === 'html' && info && (info.warnings || []).some(w => /never closed/.test(w));
    const closeComment = async () => {
        try { const d = await inspect({ code, name, strict, fix: true }); if (d.template && d.template.fixedCode) onChange({ ...template, code: d.template.fixedCode }); } catch (e) { setError(e.message); }
    };

    return (
        <div className="tpl-card">
            {picker}
            <div className="tpl-card-head">
                <div className="tpl-card-icon"><FileCode2 /></div>
                <div className="tpl-card-main">
                    <label className="tpl-name-box tap">
                        <input
                            type="text" value={name} onChange={(e) => onChange({ ...template, name: e.target.value })}
                            placeholder="Template name" className="tpl-name" aria-label="Template name" spellCheck={false}
                        />
                    </label>
                    <div className="tpl-meta">
                        <span className="tpl-kind">{KIND_LABEL[kind] || 'Text'}</span>
                        <span>{info ? info.summary.replace(/^(?:HTML page|Markdown|Text|JSON)\s*·?\s*/, '') || `${fmt(code.length)} characters` : `${fmt(code.length)} characters`}</span>
                    </div>
                </div>
                <div className="tpl-card-actions">
                    {kind === 'html' && <button type="button" className="ui-icon-btn" title="Preview" aria-label="Preview the template" onClick={() => setPreview(true)}><Eye /></button>}
                    <button type="button" className="ui-icon-btn" title="Replace with a file" aria-label="Replace the template" onClick={() => fileRef.current && fileRef.current.click()}><Upload /></button>
                    <button type="button" className="ui-icon-btn is-danger" title="Remove the template" aria-label="Remove the template" onClick={() => onChange(null)}><Trash2 /></button>
                </div>
            </div>

            {(info ? info.warnings || [] : []).map((w, i) => (
                <div className="tpl-warn" key={i}>
                    <AlertTriangle />
                    <span>{w}</span>
                    {fixable && /never closed/.test(w) && <button type="button" className="ui-btn ui-btn-secondary tpl-fix" onClick={closeComment}><Wrench />Fix it</button>}
                </div>
            ))}
            {error && <div className="tpl-warn"><AlertTriangle /><span>{error}</span></div>}

            <div className="tpl-strict">
                <div className="tpl-strict-text">
                    <div className="tpl-strict-title">Follow exactly</div>
                    <div className="tpl-strict-sub">{strictCopy(info || { kind }, alwaysExact ? true : strict)}</div>
                </div>
                {!alwaysExact && (
                    <button
                        type="button" role="switch" aria-checked={strict} aria-label="Follow the template exactly"
                        className={`set-toggle ${strict ? 'is-on' : ''}`}
                        onClick={() => onChange({ ...template, strict: !strict })}
                    >
                        <span className="set-toggle-knob" />
                    </button>
                )}
            </div>

            <div className="tpl-links">
                {info && info.parts && info.parts.length > 0 && (
                    <button type="button" className="tpl-link" onClick={() => setShowParts(v => !v)}>
                        {showParts ? <ChevronDown /> : <ChevronRight />}{info.parts.length} part{info.parts.length === 1 ? '' : 's'} the model fills in
                    </button>
                )}
                <button type="button" className="tpl-link" onClick={() => setShowCode(v => !v)}>
                    {showCode ? <ChevronDown /> : <ChevronRight />}{showCode ? 'Hide the code' : 'View or edit the code'}
                </button>
            </div>
            {showParts && info && info.parts && (
                <ol className="tpl-parts">
                    {info.parts.map((p) => (
                        <li key={p.id}><span className="tpl-part-id">{p.id}</span><span className="tpl-part-label">{p.label}</span><span className="tpl-part-n">{p.blanks ? `${p.blanks} blank${p.blanks === 1 ? '' : 's'}` : 'sample content'}</span></li>
                    ))}
                </ol>
            )}
            {showCode && (
                <textarea
                    value={code} onChange={(e) => onChange({ ...template, code: e.target.value })}
                    rows={12} spellCheck={false} className="set-input tpl-code" aria-label="Template code"
                />
            )}
            {preview && <TemplatePreview html={(info && info.previewHtml) || code} name={name} onClose={() => setPreview(false)} />}
        </div>
    );
}

function PromptEditor({ prompt, onSave, onCancel, dirtyRef }) {
    const [name, setName] = useState(prompt ? prompt.name || '' : '');
    const [content, setContent] = useState(prompt ? prompt.content || '' : '');
    const [template, setTemplate] = useState(prompt && prompt.template && prompt.template.code ? { name: prompt.template.name || '', code: prompt.template.code, strict: prompt.template.strict !== false } : null);
    const [embedded, setEmbedded] = useState(null);
    const [saving, setSaving] = useState(false);
    const seq = useRef(0);

    // A template pasted into the instructions (how it had to be done before):
    // offer to move it to its own slot.
    useEffect(() => {
        if (template || !looksLikePage(content)) { setEmbedded(null); return undefined; }
        const my = ++seq.current;
        const t = setTimeout(async () => {
            try { const d = await inspect({ text: content }); if (my === seq.current) setEmbedded(d.embedded || null); } catch (_) { if (my === seq.current) setEmbedded(null); }
        }, 400);
        return () => clearTimeout(t);
    }, [content, template]);

    const moveOut = () => {
        if (!embedded) return;
        const code = content.slice(embedded.start, embedded.end);
        const before = content.slice(0, embedded.start).replace(/\s*`{3}\w*\s*$/, '').trimEnd();
        const after = content.slice(embedded.end).replace(/^\s*`{3}\s*/, '').trim();
        const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'report';
        setTemplate({ name: `${base}-template.html`, code, strict: true });
        setContent(after ? `${before}\n\n${after}` : before);
        setEmbedded(null);
    };

    const save = async () => {
        if (!name.trim() || saving) return;
        setSaving(true);
        try {
            await onSave({
                id: name.trim(), name: name.trim(), content: content.trim(),
                template: template && template.code.trim() ? { name: (template.name || '').trim(), code: template.code, strict: template.strict !== false } : null,
                previousName: prompt ? prompt.id : null,
            });
        } finally { setSaving(false); }
    };

    const had = (prompt && prompt.template && prompt.template.code) || '';
    const dirty = name !== ((prompt && prompt.name) || '') || content !== ((prompt && prompt.content) || '')
        || ((template && template.code) || '') !== had
        || (!!had && !!template && template.strict !== (prompt.template.strict !== false));
    useEffect(() => { if (dirtyRef) dirtyRef.current = dirty; }, [dirty, dirtyRef]);
    useEffect(() => () => { if (dirtyRef) dirtyRef.current = false; }, [dirtyRef]);
    // Escape / back returns to the list of prompts first.
    useOverlay(true, onCancel, null);

    const phone = usePhone();
    const saveButton = (
        <button type="button" onClick={save} disabled={!name.trim() || saving} className="ui-btn ui-btn-primary">
            {!phone && <Save />}{saving ? 'Saving…' : 'Save'}
        </button>
    );
    const tokens = Math.round(content.length / 3.6);
    return (
        <div className="set-editor">
            {/* On a phone the editor is a page of its own; this is its header. */}
            {phone && (
                <div className="set-editbar">
                    <button type="button" className="set-back tap" onClick={onCancel} aria-label="Back to the prompts"><ChevronLeft strokeWidth={2} /></button>
                    <h3>{prompt ? 'Edit prompt' : 'New prompt'}</h3>
                    {saveButton}
                </div>
            )}
            <div>
                <label className="set-label" htmlFor="prompt-name">Name</label>
                <input
                    id="prompt-name" type="text" value={name} onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Malware analyst, Code reviewer…" className="set-input"
                />
            </div>
            <div>
                <div className="tpl-label-row">
                    <label className="set-label" htmlFor="prompt-content">Instructions</label>
                    <span className="tpl-count">{fmt(content.length)} characters · about {fmt(tokens)} tokens, sent with every message</span>
                </div>
                <textarea
                    id="prompt-content" value={content} onChange={(e) => setContent(e.target.value)}
                    placeholder="Who the model is, what it should do, and the rules it must keep…" rows={11}
                    className="set-input set-instructions"
                />
                {embedded && (
                    <div className="tpl-move">
                        <FileCode2 />
                        <div className="tpl-move-text">
                            <div className="tpl-move-title">HTML template found in these instructions</div>
                            <div className="tpl-move-sub">{fmt(embedded.chars)} characters. Kept in the Template slot it is followed exactly and no longer sent with every message.</div>
                        </div>
                        <button type="button" className="tpl-move-btn tap" onClick={moveOut}>Move to Template<ArrowDownToLine /></button>
                    </div>
                )}
            </div>
            <div>
                <div className="set-label">Template <span className="set-optional">optional</span></div>
                <TemplateSlot template={template} onChange={setTemplate} promptName={name} />
            </div>
            {!phone && (
                <div className="set-actions">
                    {saveButton}
                    <button type="button" onClick={onCancel} className="ui-btn ui-btn-secondary">Cancel</button>
                </div>
            )}
        </div>
    );
}

export default function PromptsTab({ prompts, selectedId, onSelect, onSave, onDelete, dirtyRef, confirmLeave }) {
    // null = the list; 'new' = a new prompt; otherwise the prompt being edited.
    const [editing, setEditing] = useState(null);
    const list = Array.isArray(prompts) ? prompts : [];

    if (editing) {
        return (
            <PromptEditor
                key={editing === 'new' ? 'new' : editing.id}
                prompt={editing === 'new' ? null : editing}
                dirtyRef={dirtyRef}
                onCancel={() => (confirmLeave ? confirmLeave(() => setEditing(null)) : setEditing(null))}
                onSave={async (data) => { const ok = await onSave(data); if (ok !== false) setEditing(null); }}
            />
        );
    }
    return (
        <>
            <button type="button" onClick={() => setEditing('new')} className="ui-btn ui-btn-soft set-new">
                <Plus /><span>Create new prompt</span>
            </button>
            {list.length === 0 ? (
                <div className="set-empty">
                    <div className="set-empty-icon"><MessageSquare /></div>
                    <p>No system prompts yet</p>
                    <p>Create one to give the model a role, rules and, if you want, a template its output must follow</p>
                </div>
            ) : (
                <div className="set-prompts">
                    {list.map((prompt) => {
                        const tpl = prompt.template && prompt.template.code ? prompt.template : null;
                        const inside = !tpl && looksLikePage(prompt.content);
                        const active = selectedId === prompt.id;
                        return (
                            <div key={prompt.id} className={`set-prompt-row ${active ? 'is-active' : ''}`}>
                                <button type="button" className="set-prompt-main" aria-pressed={active} onClick={() => onSelect(prompt.id)}>
                                    <span className="set-prompt-head">
                                        <span className="set-prompt-name">{prompt.name || prompt.id}</span>
                                        {active && <span className="set-pill">Active</span>}
                                        {tpl && (
                                            <span className="set-pill tpl-pill" title={tpl.summary || 'A template is attached'}>
                                                <FileCode2 />{KIND_LABEL[tpl.kind] || 'Template'}{tpl.strict !== false || tpl.mode === 'data' ? ' · exact' : ''}
                                            </span>
                                        )}
                                        {inside && <span className="set-pill tpl-pill is-muted" title="An HTML template sits inside the instructions. Edit the prompt to move it to the Template slot.">template in the text</span>}
                                    </span>
                                    {prompt.content && <span className="set-prompt-preview">{prompt.content.substring(0, 160)}</span>}
                                </button>
                                <div className="set-prompt-actions">
                                    <button type="button" onClick={() => setEditing(prompt)} className="ui-icon-btn" title="Edit" aria-label={`Edit ${prompt.name || prompt.id}`}><Edit3 /></button>
                                    <button type="button" onClick={() => onDelete(prompt.id)} className="ui-icon-btn is-danger" title="Delete" aria-label={`Delete ${prompt.name || prompt.id}`}><Trash2 /></button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </>
    );
}
