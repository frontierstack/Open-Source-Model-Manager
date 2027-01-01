import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Eye, EyeOff, KeyRound, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { useConfirm } from '../ConfirmDialog';

// Connections: services the user has credentials for, defined by the user.
// Nothing here knows a particular service. A connection is a name, what it is
// for, the addresses its credentials may be sent to, and the credentials with
// the place each one goes. The model calls a connection by name; the server
// adds the credentials (services/userConnections.js) and the chat never sees them.

const PLACEMENTS = [
    { id: 'bearer', label: 'Bearer token', hint: 'Authorization: Bearer …' },
    { id: 'header', label: 'Header', hint: 'a header you name, e.g. x-api-key' },
    { id: 'query', label: 'URL parameter', hint: 'added to the address, e.g. ?api_key=…' },
    { id: 'basic', label: 'Username and password', hint: 'Authorization: Basic …' },
];
const placementLabel = (id) => (PLACEMENTS.find((p) => p.id === id) || PLACEMENTS[0]).label;

async function api(method, path, body) {
    const r = await fetch(path, {
        method, credentials: 'include',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
}

function ago(iso) {
    if (!iso) return '';
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 90) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
}

const initials = (name) => String(name || '?').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
// A steady color per name, from the theme's accent.
const hue = (name) => { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

function Toggle({ on, onChange, label, disabled }) {
    return (
        <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
            className={`set-toggle ${on ? 'is-on' : ''}`} onClick={() => onChange(!on)}>
            <span className="set-toggle-knob" />
        </button>
    );
}

function ConnectionCard({ c, busy, onToggle, onEdit, onDelete }) {
    const used = c.uses ? `Used ${c.uses} time${c.uses === 1 ? '' : 's'}${c.lastUsedAt ? ` · ${ago(c.lastUsedAt)}` : ''}` : 'Not used yet';
    return (
        <div className={`conn-card ${c.enabled ? '' : 'is-off'}`}>
            <div className="conn-mark" style={{ '--h': hue(c.name) }} aria-hidden="true">{initials(c.name)}</div>
            <div className="conn-main">
                <div className="conn-head">
                    <span className="conn-name">{c.name}</span>
                    {!c.enabled && <span className="conn-state">Off</span>}
                </div>
                <div className="conn-hosts">
                    {c.hosts.map((h) => <span key={h} className="conn-host">{h}</span>)}
                </div>
                {c.description && <p className="conn-desc">{c.description}</p>}
                <div className="conn-meta">
                    {c.fields.map((f) => (
                        <span key={f.id} className="conn-cred" title={placementLabel(f.placement)}>
                            <KeyRound strokeWidth={1.75} />
                            {f.label || (f.placement === 'header' || f.placement === 'query' ? f.name : placementLabel(f.placement))}
                            <code>{f.masked || '••••'}</code>
                        </span>
                    ))}
                    <span className="conn-used">{used}</span>
                </div>
            </div>
            <div className="conn-actions">
                <Toggle on={c.enabled} disabled={busy} label={`${c.enabled ? 'Switch off' : 'Switch on'} ${c.name}`} onChange={(v) => onToggle(c, v)} />
                <div className="conn-buttons">
                    <button type="button" className="ui-icon-btn" aria-label={`Edit ${c.name}`} title="Edit" onClick={() => onEdit(c)}><Pencil strokeWidth={1.75} /></button>
                    <button type="button" className="ui-icon-btn is-danger" aria-label={`Delete ${c.name}`} title="Delete" onClick={() => onDelete(c)}><Trash2 strokeWidth={1.75} /></button>
                </div>
            </div>
        </div>
    );
}

function CredentialRow({ f, index, count, onChange, onRemove }) {
    const [show, setShow] = useState(false);
    const set = (patch) => onChange({ ...f, ...patch });
    const needsName = f.placement === 'header' || f.placement === 'query';
    return (
        <div className="conn-field">
            <div className="conn-field-top">
                <span className="conn-field-n">Credential {count > 1 ? index + 1 : ''}</span>
                {count > 1 && (
                    <button type="button" className="ui-icon-btn is-danger" aria-label="Remove this credential" title="Remove" onClick={onRemove}><X strokeWidth={2} /></button>
                )}
            </div>
            <div className="conn-field-grid">
                <label className="conn-cell">
                    <span className="conn-cell-label">Sent as</span>
                    <span className="set-select-wrap">
                        <select className="set-select" value={f.placement} onChange={(e) => set({ placement: e.target.value })}>
                            {PLACEMENTS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                        </select>
                        <ChevronDown strokeWidth={2} />
                    </span>
                </label>
                {needsName && (
                    <label className="conn-cell">
                        <span className="conn-cell-label">{f.placement === 'header' ? 'Header name' : 'Parameter name'}</span>
                        <input className="set-input" value={f.name || ''} spellCheck={false} autoCapitalize="off" autoCorrect="off"
                            placeholder={f.placement === 'header' ? 'x-api-key' : 'api_key'} onChange={(e) => set({ name: e.target.value })} />
                    </label>
                )}
                {f.placement === 'header' && (
                    <label className="conn-cell">
                        <span className="conn-cell-label">Text before the value <span className="set-optional">optional</span></span>
                        <input className="set-input" value={f.prefix || ''} spellCheck={false} autoCapitalize="off" placeholder="Token " onChange={(e) => set({ prefix: e.target.value })} />
                    </label>
                )}
                {f.placement === 'basic' && (
                    <label className="conn-cell">
                        <span className="conn-cell-label">Username</span>
                        <input className="set-input" value={f.username || ''} spellCheck={false} autoCapitalize="off" autoComplete="off" onChange={(e) => set({ username: e.target.value })} />
                    </label>
                )}
                <label className="conn-cell is-wide">
                    <span className="conn-cell-label">{f.placement === 'basic' ? 'Password' : 'Key or token'}</span>
                    <span className="conn-secret">
                        <input className="set-input" type={show ? 'text' : 'password'} value={f.value || ''} spellCheck={false} autoCapitalize="off" autoCorrect="off"
                            autoComplete="new-password" data-1p-ignore="true" data-lpignore="true"
                            placeholder={f.hasValue ? `${f.masked || '••••'}  (leave empty to keep it)` : 'Paste it here'}
                            onChange={(e) => set({ value: e.target.value })} />
                        <button type="button" className="ui-icon-btn" aria-label={show ? 'Hide' : 'Show'} title={show ? 'Hide' : 'Show'} onClick={() => setShow((v) => !v)}>
                            {show ? <EyeOff strokeWidth={1.75} /> : <Eye strokeWidth={1.75} />}
                        </button>
                    </span>
                </label>
            </div>
            <p className="conn-field-hint">{(PLACEMENTS.find((p) => p.id === f.placement) || PLACEMENTS[0]).hint}</p>
        </div>
    );
}

const blankField = () => ({ key: Math.random().toString(36).slice(2), placement: 'bearer', name: '', prefix: '', username: '', value: '' });

function ConnectionEditor({ initial, onCancel, onSaved, dirtyRef }) {
    const [name, setName] = useState(initial ? initial.name : '');
    const [description, setDescription] = useState(initial ? initial.description : '');
    const [hosts, setHosts] = useState(initial ? initial.hosts.join(', ') : '');
    const [enabled, setEnabled] = useState(initial ? initial.enabled : true);
    const [fields, setFields] = useState(initial && initial.fields.length
        ? initial.fields.map((f) => ({ ...f, key: f.id, value: '' }))
        : [blankField()]);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const touch = () => { if (dirtyRef) dirtyRef.current = true; };

    const save = async () => {
        setError('');
        setSaving(true);
        try {
            const body = {
                name, description, hosts, enabled,
                fields: fields.map((f) => ({ id: f.id, label: f.label || '', placement: f.placement, name: f.name, prefix: f.prefix, username: f.username, value: f.value })),
            };
            const r = initial ? await api('PUT', `/api/connections/${initial.id}`, body) : await api('POST', '/api/connections', body);
            if (dirtyRef) dirtyRef.current = false;
            onSaved(r.connection);
        } catch (e) { setError(e.message); } finally { setSaving(false); }
    };

    return (
        <form className="set-editor conn-editor" onSubmit={(e) => { e.preventDefault(); save(); }} onChange={touch}>
            <div className="conn-editor-head">
                <h3 className="set-title">{initial ? `Edit ${initial.name}` : 'New connection'}</h3>
                <label className="conn-on">
                    <span>{enabled ? 'On' : 'Off'}</span>
                    <Toggle on={enabled} label="Use this connection" onChange={(v) => { setEnabled(v); touch(); }} />
                </label>
            </div>
            <div>
                <label className="set-label" htmlFor="conn-name">Name</label>
                <input id="conn-name" className="set-input" value={name} maxLength={60} placeholder="What you call this service" onChange={(e) => setName(e.target.value)} />
                <p className="set-help">The model refers to the connection by this name.</p>
            </div>
            <div>
                <label className="set-label" htmlFor="conn-hosts">Where the credentials may be sent</label>
                <input id="conn-hosts" className="set-input" value={hosts} spellCheck={false} autoCapitalize="off" autoCorrect="off"
                    placeholder="api.example.com" onChange={(e) => setHosts(e.target.value)} />
                <p className="set-help">The service&apos;s address (several separated by commas). The credentials are never sent anywhere else.</p>
            </div>
            <div>
                <label className="set-label" htmlFor="conn-desc">What it is for <span className="set-optional">optional</span></label>
                <textarea id="conn-desc" className="set-input conn-desc-input" value={description} maxLength={1200} rows={3}
                    placeholder="What the service does and the calls worth knowing, in your own words. The model reads this."
                    onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="conn-fields">
                {fields.map((f, i) => (
                    <CredentialRow key={f.key} f={f} index={i} count={fields.length}
                        onChange={(next) => { setFields((all) => all.map((x) => (x.key === f.key ? next : x))); touch(); }}
                        onRemove={() => { setFields((all) => all.filter((x) => x.key !== f.key)); touch(); }} />
                ))}
                {fields.length < 8 && (
                    <button type="button" className="conn-add" onClick={() => { setFields((all) => [...all, blankField()]); touch(); }}>
                        <Plus strokeWidth={2} />Add another credential
                    </button>
                )}
            </div>
            {error && <p className="set-error" role="alert">{error}</p>}
            <div className="set-actions">
                <button type="submit" className="ui-btn ui-btn-primary" disabled={saving}><Save strokeWidth={1.75} />{saving ? 'Saving…' : 'Save'}</button>
                <button type="button" className="ui-btn ui-btn-secondary" onClick={onCancel}>Cancel</button>
            </div>
        </form>
    );
}

export default function ConnectionsTab({ dirtyRef, confirmLeave }) {
    const [items, setItems] = useState(null);
    const [error, setError] = useState('');
    const [editing, setEditing] = useState(null);     // null | 'new' | connection
    const [busyId, setBusyId] = useState(null);
    const confirm = useConfirm();

    const load = useCallback(async () => {
        try { setItems((await api('GET', '/api/connections')).connections || []); setError(''); }
        catch (e) { setError(e.message); setItems([]); }
    }, []);
    useEffect(() => { load(); }, [load]);

    const toggle = async (c, enabled) => {
        setBusyId(c.id);
        setItems((all) => all.map((x) => (x.id === c.id ? { ...x, enabled } : x)));
        try { await api('PUT', `/api/connections/${c.id}`, { enabled }); }
        catch (e) { setError(e.message); load(); }
        finally { setBusyId(null); }
    };
    const remove = async (c) => {
        if (!(await confirm({ title: 'Delete connection', message: `Delete "${c.name}" and its stored credentials? This cannot be undone.`, confirmText: 'Delete', cancelText: 'Cancel', variant: 'danger' }))) return;
        try { await api('DELETE', `/api/connections/${c.id}`); setItems((all) => all.filter((x) => x.id !== c.id)); }
        catch (e) { setError(e.message); }
    };
    const closeEditor = () => { const go = () => setEditing(null); if (confirmLeave) confirmLeave(go); else go(); };

    if (editing) {
        return (
            <ConnectionEditor
                initial={editing === 'new' ? null : editing}
                dirtyRef={dirtyRef}
                onCancel={closeEditor}
                onSaved={() => { setEditing(null); load(); }}
            />
        );
    }

    const on = (items || []).filter((c) => c.enabled).length;
    return (
        <>
            <div className="set-section conn-intro">
                <div className="set-section-head"><h3 className="set-title">Connections</h3>{items && items.length > 0 && <span className="set-pill">{on} on</span>}</div>
                <p className="set-help">
                    Services you have a key or an account for. Give each one a name and its credentials, and the model can call it by that name.
                    The credentials stay on the server: they are added to the request there, only for the addresses you list, and never appear in the chat.
                </p>
            </div>
            {error && <p className="set-error" role="alert">{error}</p>}
            {items === null ? (
                <p className="set-help">Loading…</p>
            ) : items.length === 0 ? (
                <div className="set-empty">
                    <div className="set-empty-icon"><KeyRound strokeWidth={1.75} /></div>
                    <p>No connections yet</p>
                    <p>Add any service with an API: a reputation lookup, a search API, a ticket system, your own server. You choose the name and how the key is sent.</p>
                </div>
            ) : (
                <div className="conn-list">
                    {items.map((c) => (
                        <ConnectionCard key={c.id} c={c} busy={busyId === c.id} onToggle={toggle} onEdit={setEditing} onDelete={remove} />
                    ))}
                </div>
            )}
            <button type="button" className="ui-btn ui-btn-soft set-new" onClick={() => setEditing('new')}><Plus strokeWidth={2} />Add a connection</button>
        </>
    );
}
