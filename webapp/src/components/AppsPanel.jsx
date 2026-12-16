import React, { useState, useEffect } from 'react';
import {
    LayoutGrid as AppsIcon,
    Play as PlayArrowIcon,
    Square as StopIcon,
    RefreshCw as RestartAltIcon,
    ShieldAlert as ShieldAlertIcon,
    ShieldCheck as ShieldCheckIcon,
    Loader2 as SpinnerIcon,
} from 'lucide-react';

// Phase 5: Tailwind chrome for the Apps tab.
// Owns the page header and the grid of *non-integrated* app cards
// (start/stop/restart controls, port chips, status pill). The
// integrated open-model-agents block — with its Tools library,
// dialog forms, and ToggleButtonGroup filters — stays MUI for now and
// is rendered by App.js after this panel; rebuilding those forms as
// Tailwind primitives is a multi-day port for marginal visual gain
// since they already inherit theme via Phase 3 component overrides.

function StatusPill({ status }) {
    let color;
    let label = status || 'unknown';
    if (status === 'running')      color = '#22c55e';
    else if (status === 'stopped') color = '#94a3b8';
    else                            color = '#ef4444';
    return (
        <span
            className="inline-flex h-6 items-center rounded-full border px-2 text-[0.7rem] font-medium capitalize"
            style={{
                color,
                backgroundColor: `${color}1A`,
                borderColor: `${color}55`,
            }}
        >
            {label}
        </span>
    );
}

function ActionPill({ icon: Icon, label, color, onClick, disabled }) {
    // Three semantic colors used here: green (start), red (stop),
    // theme-accent (restart, neutral). Hover and disabled states tint
    // accordingly. Heights match the new pill standard (h-8).
    const base = {
        green: { ring: '#22c55e', text: '#22c55e' },
        red:   { ring: '#ef4444', text: '#f87171' },
        accent:{ ring: 'var(--border-focus)', text: 'var(--accent-primary)' },
    }[color];
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40"
            style={{
                color: base.text,
                borderColor: base.ring,
                backgroundColor: 'transparent',
            }}
            onMouseEnter={(e) => {
                if (disabled) return;
                e.currentTarget.style.backgroundColor = `${typeof base.ring === 'string' && base.ring.startsWith('#') ? base.ring : '#fff'}${typeof base.ring === 'string' && base.ring.startsWith('#') ? '14' : ''}`;
                if (color === 'accent') e.currentTarget.style.backgroundColor = 'var(--accent-muted)';
            }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
        >
            <Icon size={15} strokeWidth={2} />
            <span>{label}</span>
        </button>
    );
}

function AppCard({ app, onStart, onStop, onRestart }) {
    const status = app.status?.status;
    return (
        <div
            className="flex flex-col rounded-xl border p-4"
            style={{
                backgroundColor: 'var(--surface-primary)',
                borderColor: 'var(--border-primary)',
            }}
        >
            <div className="mb-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <div
                        className="text-sm font-semibold mb-0.5"
                        style={{ color: 'var(--text-primary)' }}
                    >
                        {app.displayName}
                    </div>
                    <div className="text-[0.78rem]" style={{ color: 'var(--text-tertiary)' }}>
                        {app.description}
                    </div>
                </div>
                <StatusPill status={status} />
            </div>

            <div className="my-2 border-t" style={{ borderColor: 'var(--border-primary)' }} />

            {app.url && (
                <div className="mb-2">
                    <div className="text-[0.65rem] uppercase tracking-wider mb-1" style={{ color: 'var(--text-tertiary)' }}>
                        Access URL
                    </div>
                    <div
                        className="font-mono text-xs truncate"
                        style={{ color: 'var(--accent-primary)' }}
                        title={app.url}
                    >
                        {app.url}
                    </div>
                </div>
            )}

            {app.ports && app.ports.length > 0 && (
                <div className="mb-3">
                    <div className="text-[0.65rem] uppercase tracking-wider mb-1" style={{ color: 'var(--text-tertiary)' }}>
                        Ports
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {app.ports.map((port, idx) => (
                            <span
                                key={idx}
                                className="inline-flex h-6 items-center rounded-full border px-2 text-[0.7rem] font-medium"
                                style={{
                                    color: 'var(--text-secondary)',
                                    borderColor: 'var(--border-primary)',
                                    backgroundColor: 'var(--bg-tertiary)',
                                }}
                            >
                                {port.external} ({port.protocol.toUpperCase()})
                            </span>
                        ))}
                    </div>
                </div>
            )}

            <div className="mt-auto flex flex-wrap gap-2">
                <ActionPill
                    icon={PlayArrowIcon}
                    label="Start"
                    color="green"
                    onClick={() => onStart(app.name)}
                    disabled={status === 'running'}
                />
                <ActionPill
                    icon={StopIcon}
                    label="Stop"
                    color="red"
                    onClick={() => onStop(app.name)}
                    disabled={status === 'stopped' || status === 'not_found'}
                />
                <ActionPill
                    icon={RestartAltIcon}
                    label="Restart"
                    color="accent"
                    onClick={() => onRestart(app.name)}
                    disabled={status === 'stopped' || status === 'not_found'}
                />
            </div>
        </div>
    );
}

// Admin toggle for internal/private network access. Default OFF (the SSRF
// guard on web tools + the sandbox egress proxy both block private/internal
// addresses). Turning it ON relaxes both — except the cloud-metadata IP
// (169.254.x), which stays blocked. Self-contained: reads/writes
// /api/system-settings directly.
function NetworkAccessCard() {
    const [allow, setAllow] = useState(false);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);

    useEffect(() => {
        let cancelled = false;
        fetch('/api/system-settings', { credentials: 'include' })
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
            .then((d) => { if (!cancelled) setAllow(!!d.allowInternalNetwork); })
            .catch((e) => { if (!cancelled) setError(e.message); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, []);

    const toggle = async () => {
        const next = !allow;
        setSaving(true);
        setError(null);
        try {
            const r = await fetch('/api/system-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ allowInternalNetwork: next }),
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const d = await r.json();
            setAllow(!!d.allowInternalNetwork);
        } catch (e) {
            setError(e.message || 'Failed to save');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div
            className="rounded-lg border p-4"
            style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.1))', background: 'var(--bg-secondary, rgba(255,255,255,0.02))' }}
        >
            <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                    <ShieldAlertIcon size={18} className="mt-0.5 shrink-0" style={{ color: allow ? '#f59e0b' : 'var(--text-secondary)' }} />
                    <div>
                        <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            Internal network access
                        </div>
                        <div className="mt-0.5 text-[0.78rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            When <strong>off</strong> (default, recommended), web tools and sandbox skills cannot reach
                            private/internal addresses (localhost, 10.x, 172.16–31.x, 192.168.x, Docker hosts) — an SSRF
                            safeguard. Turn <strong>on</strong> only if you need the server to reach your LAN/internal
                            services. The cloud-metadata IP (169.254.x) stays blocked either way.
                        </div>
                    </div>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={allow}
                    disabled={loading || saving}
                    onClick={toggle}
                    title={allow ? 'Disable internal network access' : 'Enable internal network access'}
                    className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
                    style={{ background: allow ? '#f59e0b' : 'var(--border-color, rgba(255,255,255,0.2))' }}
                >
                    <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${allow ? 'translate-x-[22px]' : 'translate-x-[2px]'}`}
                    />
                </button>
            </div>
            {(saving || error) && (
                <div className="mt-2 flex items-center gap-1.5 text-[0.72rem]" style={{ color: error ? '#ef4444' : 'var(--text-secondary)' }}>
                    {saving && <SpinnerIcon size={12} className="animate-spin" />}
                    {error ? `Couldn't save: ${error}` : 'Saving…'}
                </div>
            )}
            {allow && !saving && !error && (
                <div className="mt-2 text-[0.72rem]" style={{ color: '#f59e0b' }}>
                    ⚠ Internal/private network access is currently ALLOWED.
                </div>
            )}
        </div>
    );
}

const PROTON_GREEN = '#22c55e';
const routeName = (r) => (r === 'tor' ? 'Tor' : r === 'proton' ? 'Proton VPN' : 'server IP');
const inputStyle = { borderColor: 'var(--border-color, rgba(255,255,255,0.15))', background: 'var(--bg-primary, transparent)', color: 'var(--text-primary)' };

// Proton VPN: the route between Tor and this server's own IP. Setup is either
// the Proton account (email + password, two-factor code when the account has
// one) or a WireGuard configuration from the Proton account page
// (services/protonVpn.js; /api/system/proton-vpn*). Module scope on purpose:
// a component defined inside the card would remount its inputs on every poll.
function ProtonVpnSection({ st, torOn, saving, saveRoute, reload }) {
    const p = (st && st.proton) || {};
    const [tab, setTab] = useState('account');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [needCode, setNeedCode] = useState(false);
    const [config, setConfig] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState(null);
    const [replace, setReplace] = useState(false);

    const call = async (path, method, body) => {
        const r = await fetch(`/api/system/proton-vpn${path}`, {
            method, credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { const e = new Error(d.error || `HTTP ${r.status}`); e.humanVerification = !!d.humanVerification; throw e; }
        return d;
    };

    const finishSetup = async () => {
        setPassword(''); setCode(''); setNeedCode(false); setConfig(''); setReplace(false);
        setMsg(null);
        await saveRoute({ webRouteProton: true });
    };

    const signIn = async () => {
        setBusy(true); setMsg(null);
        try {
            const d = await call('/login', 'POST', needCode && !password ? { twoFactorCode: code } : { username, password, twoFactorCode: code || undefined });
            if (d.needsTwoFactor) { setNeedCode(true); setPassword(''); setMsg({ error: false, text: 'Enter the 6-digit code from your authenticator app.' }); }
            else await finishSetup();
        } catch (e) {
            setMsg({ error: true, text: e.message });
            if (e.humanVerification) setTab('config');
        } finally { setBusy(false); reload(false); }
    };

    const saveConfig = async () => {
        setBusy(true); setMsg(null);
        try { await call('/config', 'POST', { config }); await finishSetup(); }
        catch (e) { setMsg({ error: true, text: e.message }); }
        finally { setBusy(false); reload(false); }
    };

    const act = async (path, method, body) => {
        setBusy(true); setMsg(null);
        try { await call(path, method, body); }
        catch (e) { setMsg({ error: true, text: e.message }); }
        finally { setBusy(false); reload(false); }
    };

    const on = !!p.enabled;
    const where = p.server ? `${p.server.name}${p.server.country ? ` · ${p.server.country}` : ''}` : '';
    const statusText = !p.installed ? 'The VPN tunnel program is not in this image yet — rebuild the webapp image'
        : !p.configured ? 'Not set up — connect your Proton account below'
        : !on ? 'Off'
        : p.ready ? `Connected${where ? ` · ${where}` : ''}${p.exitIp ? ` · exit IP ${p.exitIp}` : ''}`
        : p.connecting ? `Connecting${where ? ` to ${where}` : ''}…`
        : (p.lastError || 'Not connected');
    const statusColor = !on || !p.configured ? 'var(--text-secondary)' : p.ready ? PROTON_GREEN : '#f59e0b';
    const showSetup = !p.configured || replace;

    return (
        <div className="mt-4 border-t pt-4" style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.1))' }}>
            <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                    <ShieldCheckIcon size={18} className="mt-0.5 shrink-0" style={{ color: on ? PROTON_GREEN : 'var(--text-secondary)' }} />
                    <div className="min-w-0">
                        <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {torOn ? 'Then Proton VPN' : 'Route web traffic through Proton VPN'}
                        </div>
                        <div className="mt-0.5 text-[0.78rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            {torOn
                                ? 'Used only for a site where Tor failed or was refused. This server\'s own IP comes after it.'
                                : 'Tor is off, so web tools use your Proton VPN connection first. This server\'s own IP comes after it.'}
                        </div>
                        <div className="mt-1.5 text-[0.75rem] font-medium" style={{ color: statusColor }}>{statusText}</div>
                        {on && p.ready && p.lastError && <div className="text-[0.72rem]" style={{ color: 'var(--text-secondary)' }}>{p.lastError}</div>}
                    </div>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label="Proton VPN"
                    disabled={!st || saving || busy || (!on && !p.configured)}
                    onClick={() => saveRoute({ webRouteProton: !on })}
                    title={!p.configured ? 'Connect your Proton account first' : on ? 'Turn Proton VPN off' : 'Turn Proton VPN on'}
                    className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
                    style={{ background: on ? PROTON_GREEN : 'var(--border-color, rgba(255,255,255,0.2))' }}
                >
                    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-[2px]'}`} />
                </button>
            </div>

            {p.configured && !replace && (
                <div className="mt-3 ml-[30px] space-y-2 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    <div>
                        <span style={{ color: 'var(--text-primary)' }}>{p.source === 'account' ? (p.account || 'Proton account') : 'WireGuard configuration'}</span>
                        {p.plan && p.source === 'account' ? ` · ${p.plan}` : ''}
                        {p.needsSignIn ? ' · the Proton session has ended; the connection keeps working, sign in again to change servers' : ''}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        {p.source === 'account' && (p.countries || []).length > 0 && (
                            <label className="flex items-center gap-1.5">
                                Country
                                <select
                                    value={p.country || ''}
                                    disabled={busy}
                                    onChange={(e) => act('/country', 'POST', { country: e.target.value })}
                                    className="rounded border px-1.5 py-0.5 text-[0.75rem]"
                                    style={inputStyle}
                                >
                                    <option value="">Fastest available</option>
                                    {p.countries.map(c => <option key={c.code} value={c.code}>{c.code} ({c.servers})</option>)}
                                </select>
                            </label>
                        )}
                        {on && p.source === 'account' && <button type="button" className="underline" disabled={busy} onClick={() => act('/reconnect', 'POST', {})}>Switch server</button>}
                        {on && p.ready && <button type="button" className="underline" disabled={busy} onClick={() => act('/check', 'POST', {})}>Check exit IP</button>}
                        <button type="button" className="underline" disabled={busy} onClick={() => { setReplace(true); setMsg(null); }}>Change account</button>
                        <button type="button" className="underline" disabled={busy} onClick={() => act('', 'DELETE')}>Remove</button>
                    </div>
                </div>
            )}

            {showSetup && (
                <div className="mt-3 ml-[30px]">
                    <div className="inline-flex rounded border text-[0.75rem]" style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.15))' }}>
                        {[['account', 'Proton account'], ['config', 'WireGuard configuration']].map(([id, label]) => (
                            <button
                                key={id}
                                type="button"
                                onClick={() => { setTab(id); }}
                                className="px-3 py-1"
                                style={tab === id ? { background: PROTON_GREEN, color: '#fff' } : { color: 'var(--text-secondary)' }}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    {tab === 'account' ? (
                        <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); signIn(); }}>
                            <div className="text-[0.72rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                Your password is sent to Proton for this sign-in only and is not saved here. What is kept (encrypted, on this server) is
                                the session and a WireGuard key registered on your account.
                            </div>
                            {!needCode && (
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    <input type="text" autoComplete="username" placeholder="Proton email or username" value={username} onChange={(e) => setUsername(e.target.value)}
                                        className="rounded border px-2 py-1.5 text-[0.8rem]" style={inputStyle} />
                                    <input type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)}
                                        className="rounded border px-2 py-1.5 text-[0.8rem]" style={inputStyle} />
                                </div>
                            )}
                            {needCode && (
                                <input type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="Two-factor code" value={code} onChange={(e) => setCode(e.target.value)}
                                    className="w-44 rounded border px-2 py-1.5 text-[0.8rem]" style={inputStyle} />
                            )}
                            <div className="flex flex-wrap items-center gap-3">
                                <button type="submit" disabled={busy || (needCode ? !code : (!username || !password))}
                                    className="rounded px-3 py-1 text-[0.75rem] font-medium disabled:opacity-50" style={{ background: PROTON_GREEN, color: '#fff' }}>
                                    {busy ? 'Signing in…' : needCode ? 'Confirm code' : 'Sign in and connect'}
                                </button>
                                {replace && <button type="button" className="text-[0.72rem] underline" style={{ color: 'var(--text-secondary)' }} onClick={() => { setReplace(false); setMsg(null); }}>Cancel</button>}
                            </div>
                        </form>
                    ) : (
                        <div className="mt-2 space-y-2">
                            <div className="text-[0.72rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                In your Proton account open <span style={{ color: 'var(--text-primary)' }}>account.protonvpn.com → Downloads → WireGuard configuration</span>,
                                choose platform <span style={{ color: 'var(--text-primary)' }}>Router</span> (or GNU/Linux), pick a server, press Create, and paste the text here.
                                Works for every account, including ones Proton asks to pass a CAPTCHA at sign-in.
                            </div>
                            <textarea value={config} onChange={(e) => setConfig(e.target.value)} rows={7} spellCheck={false}
                                placeholder={'[Interface]\nPrivateKey = …\nAddress = 10.2.0.2/32\nDNS = 10.2.0.1\n\n[Peer]\nPublicKey = …\nEndpoint = …:51820'}
                                className="w-full rounded border p-2 font-mono text-[0.75rem]" style={inputStyle} />
                            <div className="flex flex-wrap items-center gap-3">
                                <button type="button" onClick={saveConfig} disabled={busy || !/\[Interface\]/i.test(config)}
                                    className="rounded px-3 py-1 text-[0.75rem] font-medium disabled:opacity-50" style={{ background: PROTON_GREEN, color: '#fff' }}>
                                    {busy ? 'Saving…' : 'Save and connect'}
                                </button>
                                {replace && <button type="button" className="text-[0.72rem] underline" style={{ color: 'var(--text-secondary)' }} onClick={() => { setReplace(false); setMsg(null); }}>Cancel</button>}
                            </div>
                        </div>
                    )}
                </div>
            )}
            {msg && (
                <div className="mt-2 ml-[30px] text-[0.72rem] leading-relaxed" style={{ color: msg.error ? '#ef4444' : 'var(--text-secondary)' }}>{msg.text}</div>
            )}
        </div>
    );
}

// Web traffic routing: Tor and Proton VPN switches (order Tor -> Proton VPN ->
// this server's own IP), the own-IP fallback, live state and the sites that
// were moved to a later route (services/webRoute.js; GET /api/system/web-route).
function TorRoutingCard() {
    const [mode, setMode] = useState(null);
    const [st, setSt] = useState(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const [showSites, setShowSites] = useState(false);
    // Blocklist: sites that go through Tor only and never fall back to this
    // server's own IP (domains, IPs, IPv4 CIDR ranges; one per line).
    const [listText, setListText] = useState('');
    const [listSaved, setListSaved] = useState('');
    const [listMsg, setListMsg] = useState(null);
    const [listSaving, setListSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        fetch('/api/system-settings', { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                if (cancelled || !d) return;
                const t = (d.webRouteNoFallback || []).join('\n');
                setListText(t); setListSaved(t);
            })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    const saveList = async () => {
        setListSaving(true);
        setListMsg(null);
        try {
            const r = await fetch('/api/system-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ webRouteNoFallback: listText }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
            const t = (d.webRouteNoFallback || []).join('\n');
            setListText(t); setListSaved(t);
            const bad = d.webRouteNoFallbackInvalid || [];
            setListMsg(bad.length
                ? { error: true, text: `Saved ${d.webRouteNoFallback.length}. Not a domain or IP, ignored: ${bad.slice(0, 6).join(', ')}${bad.length > 6 ? '…' : ''}` }
                : { error: false, text: `Saved ${d.webRouteNoFallback.length} entr${d.webRouteNoFallback.length === 1 ? 'y' : 'ies'}.` });
        } catch (e) {
            setListMsg({ error: true, text: `Couldn't save: ${e.message}` });
        } finally {
            setListSaving(false);
        }
    };

    const load = React.useCallback(async (checkExit) => {
        try {
            const r = await fetch(`/api/system/web-route${checkExit ? '?checkExit=1' : ''}`, { credentials: 'include' });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const d = await r.json();
            setSt(d);
            setMode(d.mode);
        } catch (e) { setError(e.message); }
    }, []);

    useEffect(() => {
        load(false);
        const t = setInterval(() => load(false), 5000);
        return () => clearInterval(t);
    }, [load]);

    const save = async (body) => {
        setSaving(true);
        setError(null);
        try {
            const r = await fetch('/api/system-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(body),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
            setMode(d.webRouteMode);
            await load(false);
        } catch (e) {
            setError(e.message || 'Failed to save');
        } finally {
            setSaving(false);
        }
    };

    const clearSites = async () => {
        try {
            const r = await fetch('/api/system/web-route/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: '{}' });
            if (r.ok) setSt(await r.json());
        } catch (_) { /* refresh picks it up */ }
    };

    const tor = (st && st.tor) || {};
    const proton = (st && st.proton) || {};
    const on = !!tor.enabled;
    const anyPrivate = on || !!proton.enabled;
    const fallback = !st || st.directFallback !== false;
    const refused = (st && st.refused) || [];
    const stats = (st && st.stats) || {};
    const statusText = !on ? (proton.enabled ? 'Off — Proton VPN is the first route' : 'Off — web tools connect from this server\'s own IP')
        : !tor.installed ? 'Tor is not installed in this image — rebuild the webapp image'
        : tor.ready ? `Connected${tor.exitIp ? ` · exit IP ${tor.exitIp}` : ''}`
        : tor.running ? `Starting… ${tor.bootstrap || 0}%` : 'Not running';
    const statusColor = !on ? 'var(--text-secondary)' : tor.ready ? '#22c55e' : '#f59e0b';

    return (
        <div
            className="rounded-lg border p-4"
            style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.1))', background: 'var(--bg-secondary, rgba(255,255,255,0.02))' }}
        >
            <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                    <ShieldAlertIcon size={18} className="mt-0.5 shrink-0" style={{ color: on ? '#8b5cf6' : 'var(--text-secondary)' }} />
                    <div className="min-w-0">
                        <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            Route web traffic through Tor
                        </div>
                        <div className="mt-0.5 text-[0.78rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            Web searches, page reads, the browser agent and sandbox downloads leave through Tor instead of
                            this server's own IP. Model downloads, package installs and chat delivery (Telegram/Slack)
                            always connect directly.
                        </div>
                        <div className="mt-1.5 text-[0.75rem] font-medium" style={{ color: statusColor }}>{statusText}</div>
                    </div>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    disabled={mode === null || saving}
                    onClick={() => save({ webRouteTor: !on })}
                    title={on ? 'Turn Tor off' : 'Turn Tor on'}
                    className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
                    style={{ background: on ? '#8b5cf6' : 'var(--border-color, rgba(255,255,255,0.2))' }}
                >
                    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-[2px]'}`} />
                </button>
            </div>
            <ProtonVpnSection st={st} torOn={on} saving={saving} saveRoute={save} reload={load} />
            {anyPrivate && (
                <div className="mt-4 ml-[30px] space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.1))' }}>
                    <label className="flex items-start gap-2 text-[0.78rem] cursor-pointer" style={{ color: 'var(--text-primary)' }}>
                        <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={fallback}
                            disabled={saving}
                            onChange={(e) => save({ webRouteDirectFallback: e.target.checked })}
                        />
                        <span>
                            Last resort: this server's own IP
                            <span className="block text-[0.72rem]" style={{ color: 'var(--text-secondary)' }}>
                                Order: {[on && 'Tor', proton.enabled && 'Proton VPN', fallback && 'server IP'].filter(Boolean).join(' → ')}.
                                A site moves to the next step only after the one before failed or was refused, and stays there for 6 hours.
                                Off = those sites fail instead of being read from your IP.
                            </span>
                        </span>
                    </label>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.72rem]" style={{ color: 'var(--text-secondary)' }}>
                        <span>{stats.tor || 0} connections via Tor · {stats.proton || 0} via Proton VPN · {stats.direct || 0} direct</span>
                        <button type="button" className="underline" onClick={() => setShowSites(v => !v)}>
                            {refused.length} site{refused.length === 1 ? '' : 's'} moved to a later route
                        </button>
                        {on && tor.ready && (
                            <button type="button" className="underline" onClick={() => load(true)}>Check Tor exit IP</button>
                        )}
                    </div>
                    {showSites && (
                        <div className="rounded border p-2 text-[0.72rem] max-h-48 overflow-auto" style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.1))', color: 'var(--text-secondary)' }}>
                            {refused.length === 0 ? 'No site has refused a route yet.' : (
                                <>
                                    {refused.map(r => (
                                        <div key={`${r.route}|${r.site}`} className="flex justify-between gap-3 py-0.5">
                                            <span style={{ color: 'var(--text-primary)' }}>{r.site}</span>
                                            <span className="truncate">refused {routeName(r.route)} · {r.reason}</span>
                                        </div>
                                    ))}
                                    <button type="button" className="mt-1 underline" onClick={clearSites}>Start them all from the first route again</button>
                                </>
                            )}
                        </div>
                    )}
                </div>
            )}
            <div className="mt-3 ml-[30px]">
                <div className="text-[0.78rem] font-medium" style={{ color: 'var(--text-primary)' }}>
                    Blocklist — never use this server's IP for these sites
                </div>
                <div className="mt-0.5 text-[0.72rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    One domain, IP address or IPv4 range (e.g. <code>example.com</code>, <code>203.0.113.7</code>, <code>198.51.100.0/24</code>) per line.
                    These go through Tor and Proton VPN only: if those are refused or fail there is no fallback to your IP, and while both are off they are not contacted at all.
                    A domain covers its subdomains.
                </div>
                <textarea
                    value={listText}
                    onChange={(e) => setListText(e.target.value)}
                    rows={Math.min(10, Math.max(3, listText.split('\n').length + 1))}
                    spellCheck={false}
                    placeholder={'example.com\n203.0.113.7\n198.51.100.0/24'}
                    className="mt-2 w-full rounded border p-2 font-mono text-[0.75rem]"
                    style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.15))', background: 'var(--bg-primary, transparent)', color: 'var(--text-primary)' }}
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        onClick={saveList}
                        disabled={listSaving || listText === listSaved}
                        className="rounded px-3 py-1 text-[0.75rem] font-medium disabled:opacity-50"
                        style={{ background: '#8b5cf6', color: '#fff' }}
                    >
                        {listSaving ? 'Saving…' : 'Save blocklist'}
                    </button>
                    {listMsg && (
                        <span className="text-[0.72rem]" style={{ color: listMsg.error ? '#ef4444' : 'var(--text-secondary)' }}>{listMsg.text}</span>
                    )}
                    {!!stats.noFallbackRefused && (
                        <span className="text-[0.72rem]" style={{ color: 'var(--text-secondary)' }}>{stats.noFallbackRefused} connection{stats.noFallbackRefused === 1 ? '' : 's'} refused so far</span>
                    )}
                </div>
            </div>
            {(saving || error) && (
                <div className="mt-2 flex items-center gap-1.5 text-[0.72rem]" style={{ color: error ? '#ef4444' : 'var(--text-secondary)' }}>
                    {saving && <SpinnerIcon size={12} className="animate-spin" />}
                    {error ? `Couldn't load or save: ${error}` : 'Saving…'}
                </div>
            )}
        </div>
    );
}

export default function AppsPanel({
    apps = [],
    onStart,
    onStop,
    onRestart,
    children,
}) {
    const externalApps = apps.filter((a) => !a.integrated);
    return (
        <div className="flex flex-col gap-4">
            {/* Admin: internal/private network access toggle (SSRF safeguard) */}
            <NetworkAccessCard />
            <TorRoutingCard />

            {/* External apps grid */}
            {externalApps.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {externalApps.map((app) => (
                        <AppCard
                            key={app.name}
                            app={app}
                            onStart={onStart}
                            onStop={onStop}
                            onRestart={onRestart}
                        />
                    ))}
                </div>
            )}

            {/* Integrated agents block (still MUI; rendered by App.js as
                children inside this panel so it shares the surrounding
                Tailwind layout). */}
            {children}
        </div>
    );
}
