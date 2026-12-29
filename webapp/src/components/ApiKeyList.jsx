import React, { useRef, useState } from 'react';
import Button from '@mui/material/Button';
import { ChevronRight, Copy, Eye, EyeOff, Pause, Pencil, Play, RotateCcw, Trash2 } from 'lucide-react';
import ActionSheet, { useSheetItem } from './shared/ActionSheet';
import Sheet from './shared/Sheet';

// A permission without a label here (one from an older version, such as
// `automation`) is shown under its own name.
const PERMISSION_LABEL = { query: 'models', query_web: 'web', agents: 'agents', skills: 'tools', models: 'manage models', instances: 'instances', admin: 'admin' };
const compact = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0));

const Secret = ({ label, value, onCopy }) => {
    const [shown, setShown] = useState(false);
    return (
        <div className="msheet__secret">
            <div className="min-w-0 flex-1">
                <span>{label}</span>
                <code>{shown ? value : '•'.repeat(16)}</code>
            </div>
            <button type="button" aria-label={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`} onClick={() => setShown((v) => !v)}>{shown ? <EyeOff size={17} strokeWidth={1.75} /> : <Eye size={17} strokeWidth={1.75} />}</button>
            <button type="button" aria-label={`Copy ${label.toLowerCase()}`} onClick={() => onCopy(value)}><Copy size={17} strokeWidth={1.75} /></button>
        </div>
    );
};

// Phone: a new key, shown once so it can be copied.
export function CreatedKeySheet({ created, onClose, onCopy }) {
    const last = useRef(created); // stays while the sheet slides out
    if (created) last.current = created;
    const { bearerOnly, key, secret } = last.current || {};
    return (
        <Sheet
            open={!!created}
            onClose={onClose}
            title={bearerOnly ? 'Bearer token created' : 'API key created'}
            foot={<Button variant="contained" onClick={onClose}>Done</Button>}
        >
            <p className="msheet__note">
                {bearerOnly ? 'Save it somewhere safe. Send it in the Authorization header: Bearer <token>.' : 'Save both somewhere safe.'}
            </p>
            <Secret key={key} label={bearerOnly ? 'Bearer token' : 'API key'} value={key || ''} onCopy={onCopy} />
            {!bearerOnly && secret && <Secret key={secret} label="Secret" value={secret} onCopy={onCopy} />}
        </Sheet>
    );
}

// Phone: one row per key; everything you can do with it opens in a sheet with
// named actions instead of a row of small icons.
export default function ApiKeyList({ keys, onCopy, onEdit, onToggle, onClearUsage, onDelete }) {
    const sheet = useSheetItem();
    const key = sheet.item;
    return (
        <>
            <ul className="mlist">
                {keys.map((k) => {
                    const pct = Math.min(100, k.stats?.tokenUsagePercentage || 0);
                    return (
                        <li key={k.id}>
                            <button type="button" onClick={() => sheet.show(k)}>
                                <span className="mlist__text">
                                    <span className="mlist__name">{k.name}</span>
                                    <span className="mlist__facts">
                                        <span data-tone={!k.active ? 'bad' : k.stats?.isActive ? 'ok' : undefined}>{k.active ? (k.stats?.isActive ? 'In use' : 'Idle') : 'Revoked'}</span>
                                        <span>{k.bearerOnly ? 'Bearer' : 'Key + secret'}</span>
                                        <span>{compact(k.stats?.dailyTokens)}{k.rateLimitTokens ? ` of ${compact(k.rateLimitTokens)}` : ''} tokens today</span>
                                    </span>
                                    <span className="mlist__one">{(k.permissions || []).map((p) => PERMISSION_LABEL[p] || p).join(', ')}</span>
                                    {k.rateLimitTokens > 0 && pct > 0 && <span className="mlist__bar" data-tone={pct > 90 ? 'bad' : pct > 70 ? 'warn' : undefined}><span style={{ width: `${pct}%` }} /></span>}
                                </span>
                                <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
                            </button>
                        </li>
                    );
                })}
            </ul>
            <ActionSheet
                open={sheet.open}
                onClose={sheet.close}
                title={key?.name || ''}
                actions={key ? [
                    { icon: Pencil, label: 'Edit', note: 'Name, permissions and limits', onClick: () => onEdit(key) },
                    { icon: RotateCcw, label: 'Reset token usage', onClick: () => onClearUsage(key.id, key.name) },
                    key.active
                        ? { icon: Pause, label: 'Revoke', note: 'Can be turned on again', onClick: () => onToggle(key.id, true) }
                        : { icon: Play, label: 'Activate', onClick: () => onToggle(key.id, false) },
                    { icon: Trash2, label: 'Delete key', danger: true, onClick: () => onDelete(key.id, key.name) },
                ] : []}
            >
                {key && (
                    <>
                        <Secret key={`${key.id}-k`} label={key.bearerOnly ? 'Bearer token' : 'API key'} value={key.key || ''} onCopy={onCopy} />
                        {!key.bearerOnly && key.secret && <Secret key={`${key.id}-s`} label="Secret" value={key.secret} onCopy={onCopy} />}
                        <p className="msheet__note">
                            {key.rateLimitRequests ? `${key.rateLimitRequests} requests a minute` : 'No request limit'}, {key.rateLimitTokens ? `${compact(key.rateLimitTokens)} tokens a day` : 'no token limit'}. Created {new Date(key.createdAt).toLocaleDateString()}.
                        </p>
                    </>
                )}
            </ActionSheet>
        </>
    );
}
