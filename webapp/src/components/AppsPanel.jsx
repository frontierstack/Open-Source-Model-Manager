import React, { useState, useEffect } from 'react';
import {
    LayoutGrid as AppsIcon,
    Play as PlayArrowIcon,
    Square as StopIcon,
    RefreshCw as RestartAltIcon,
    ShieldAlert as ShieldAlertIcon,
    ShieldCheck as ShieldCheckIcon,
    Loader2 as SpinnerIcon,
    Layers as LayersIcon,
    Server as ServerIcon,
    Ban as BanIcon,
    ChevronDown as ChevronDownIcon,
    ArrowRight as ArrowRightIcon,
} from 'lucide-react';
import Button from '@mui/material/Button';
import { usePhone } from './shared/phone';
import pollVisible from './shared/pollVisible';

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
            className="inline-flex h-6 items-center rounded-full border px-2 text-[0.7rem] font-medium capitalize phone:text-[color:var(--text-primary)]"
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
        green: { ring: '#22c55e', text: 'var(--t-ok, #22c55e)' },
        red:   { ring: '#ef4444', text: 'var(--t-bad, #f87171)' },
        accent:{ ring: 'var(--border-focus)', text: 'var(--t-accent, var(--accent-primary))' },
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
            className="flex flex-col rounded-xl border p-4 phone:rounded-[14px] phone:p-3.5"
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

const LINE = 'var(--border-color, rgba(255,255,255,0.1))';
const CARD = 'rounded-lg border p-4 phone:rounded-[14px] phone:p-3.5';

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
        <div className={CARD} style={{ borderColor: LINE, background: 'var(--bg-secondary, rgba(255,255,255,0.02))' }}>
            {/* On phones the text runs under the title and the switch, over the whole width */}
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 phone:items-center phone:gap-y-2">
                <ShieldAlertIcon size={18} className="mt-0.5 shrink-0 phone:mt-0" style={{ color: allow ? '#f59e0b' : 'var(--text-secondary)' }} />
                <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Internal network access
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={allow}
                    aria-label="Internal network access"
                    disabled={loading || saving}
                    onClick={toggle}
                    title={allow ? 'Disable internal network access' : 'Enable internal network access'}
                    className="mswitch relative row-span-2 ml-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 phone:row-span-1"
                    style={{ background: allow ? '#f59e0b' : undefined }}
                >
                    <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${allow ? 'translate-x-[22px]' : 'translate-x-[2px]'}`}
                    />
                </button>
                <div className="col-start-2 mt-0.5 text-[0.78rem] leading-relaxed phone:col-span-3 phone:col-start-1 phone:mt-0" style={{ color: 'var(--text-secondary)' }}>
                    When <strong>off</strong> (default, recommended), web tools and sandbox skills cannot reach
                    private/internal addresses (localhost, 10.x, 172.16–31.x, 192.168.x, Docker hosts) — an SSRF
                    safeguard. Turn <strong>on</strong> only if you need the server to reach your LAN/internal
                    services. The cloud-metadata IP (169.254.x) stays blocked either way.
                </div>
            </div>
            {(saving || error) && (
                <div className="mt-2 flex items-center gap-1.5 text-[0.72rem]" style={{ color: error ? 'var(--t-bad, #ef4444)' : 'var(--text-secondary)' }}>
                    {saving && <SpinnerIcon size={12} className="animate-spin" />}
                    {error ? `Couldn't save: ${error}` : 'Saving…'}
                </div>
            )}
            {allow && !saving && !error && (
                <div className="mt-2 text-[0.72rem]" style={{ color: 'var(--t-warn, #f59e0b)' }}>
                    ⚠ Internal/private network access is currently ALLOWED.
                </div>
            )}
        </div>
    );
}

const TOR_COLOR = '#8b5cf6';
const PROTON_GREEN = '#22c55e';
const IP_COLOR = '#f59e0b';
const MUTED = 'var(--text-secondary)';
const TEXT_COLOR = { [PROTON_GREEN]: `var(--t-ok, ${PROTON_GREEN})`, [IP_COLOR]: `var(--t-warn, ${IP_COLOR})` };
const routeName = (r) => (r === 'tor' ? 'Tor' : r === 'proton' ? 'Proton VPN' : 'server IP');
const inputStyle = { borderColor: 'var(--border-color, rgba(255,255,255,0.15))', background: 'var(--bg-primary, transparent)', color: 'var(--text-primary)' };
const INPUT = 'rounded border phone:min-h-[42px] phone:rounded-xl phone:px-3';
const tint = (color, pct) => `color-mix(in oklab, ${color} ${pct}%, transparent)`;

function RouteSwitch({ on, color, disabled, onClick, label, title }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={label}
            title={title}
            disabled={disabled}
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            className="mswitch relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
            style={{ background: on ? color : undefined }}
        >
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-[2px]'}`} />
        </button>
    );
}

// One collapsible row of the routing card: icon tile, name, live status, an
// optional switch, and a body that eases open (.mm-collapse, shared with the
// My Models sections). Closed by default; the open/closed choice is remembered.
function RouteSection({ icon: Icon, color, active, title, step, status, statusColor, control, open, onToggle, children }) {
    return (
        <div className="mroute rounded-lg border phone:rounded-none phone:border-x-0 phone:border-b-0" style={{ borderColor: LINE }}>
            <div
                role="button"
                tabIndex={0}
                aria-expanded={open}
                onClick={onToggle}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
                className="flex cursor-pointer select-none items-center gap-3 px-3 py-2.5 phone:px-3.5"
            >
                <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg phone:hidden"
                    style={{ background: tint(active ? color : '#94a3b8', 14), color: active ? color : MUTED }}
                >
                    <Icon size={16} />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                        <span className="truncate text-[0.84rem] font-semibold phone:whitespace-normal" style={{ color: 'var(--text-primary)' }}>{title}</span>
                        {step && (
                            <span className="shrink-0 rounded-full phone:hidden px-1.5 py-px text-[0.62rem] font-medium uppercase tracking-wide" style={{ background: tint('#94a3b8', 14), color: MUTED }}>{step}</span>
                        )}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[0.72rem] phone:items-baseline" style={{ color: TEXT_COLOR[statusColor] || MUTED }}>
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full phone:-translate-y-0.5" style={{ background: statusColor || '#94a3b8' }} />
                        <span className="truncate phone:whitespace-normal">{status}</span>
                    </span>
                </span>
                {control}
                <ChevronDownIcon size={16} className="shrink-0 transition-transform" style={{ color: MUTED, transform: open ? 'rotate(180deg)' : 'none' }} />
            </div>
            <div className={`mm-collapse ${open ? 'is-open' : ''}`} aria-hidden={!open}>
                <div className="mm-collapse-inner">
                    <div className="border-t px-3 py-3 text-[0.75rem] leading-relaxed phone:border-t-0 phone:px-3.5 phone:pb-4 phone:pt-0.5" style={{ borderColor: LINE, color: MUTED }}>
                        {children}
                    </div>
                </div>
            </div>
        </div>
    );
}

// Proton VPN setup and controls (the body of its section). Setup is either the
// Proton account (email + password, Proton's CAPTCHA and a two-factor code
// when asked) or a WireGuard configuration from the Proton account page
// (services/protonVpn.js; /api/system/proton-vpn*). Module scope on purpose:
// a component defined inside the card would remount its inputs on every poll.
function ProtonVpnBody({ st, saving, saveRoute, reload, onNeedsAttention }) {
    const p = (st && st.proton) || {};
    const phone = usePhone();
    const [tab, setTab] = useState('account');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [needCode, setNeedCode] = useState(false);
    const [config, setConfig] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState(null);
    const [replace, setReplace] = useState(false);
    const [captcha, setCaptcha] = useState(null);       // { token } while Proton's human check is shown
    const [captchaHeight, setCaptchaHeight] = useState(640);
    const frameRef = React.useRef(null);
    const signInRef = React.useRef(null);

    const call = async (path, method, body) => {
        const r = await fetch(`/api/system/proton-vpn${path}`, {
            method, credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
            const e = new Error(d.error || `HTTP ${r.status}`);
            e.humanVerification = !!d.humanVerification; e.captchaToken = d.captchaToken || null;
            throw e;
        }
        return d;
    };

    const finishSetup = async () => {
        setPassword(''); setCode(''); setNeedCode(false); setConfig(''); setReplace(false); setCaptcha(null);
        setMsg(null);
        await saveRoute({ webRouteProton: true });
    };

    const signIn = async (humanVerification) => {
        setBusy(true); setMsg(null);
        try {
            const body = needCode && !password ? { twoFactorCode: code } : { username, password, twoFactorCode: code || undefined, humanVerification };
            const d = await call('/login', 'POST', body);
            setCaptcha(null);
            if (d.needsTwoFactor) { setNeedCode(true); setPassword(''); setMsg({ error: false, text: 'Enter the 6-digit code from your authenticator app.' }); }
            else await finishSetup();
        } catch (e) {
            if (e.humanVerification && e.captchaToken) {
                setCaptcha({ token: e.captchaToken });
                setMsg({ error: false, text: humanVerification ? 'Proton asked for the check once more. Please complete it again.' : 'Proton asks for a quick human check. Solve the puzzle and the sign-in continues by itself.' });
                if (onNeedsAttention) onNeedsAttention();
            } else {
                setCaptcha(null);
                setMsg({ error: true, text: e.message });
                if (e.humanVerification) setTab('config');
            }
        } finally { setBusy(false); reload(false); }
    };
    signInRef.current = signIn;

    // The CAPTCHA frame (served from this server) posts its answer to this window.
    useEffect(() => {
        if (!captcha) return undefined;
        const onMessage = (ev) => {
            if (ev.origin !== window.location.origin) return;
            if (!frameRef.current || ev.source !== frameRef.current.contentWindow) return;
            const d = ev.data || {};
            if (d.type === 'pm_height' && Number(d.height) > 0) setCaptchaHeight(Math.min(820, Math.max(640, Number(d.height) + 180)));
            else if (d.type === 'pm_captcha' && typeof d.token === 'string') signInRef.current({ token: d.token, type: 'captcha' });
            else if (d.type === 'pm_captcha_expired') { setCaptcha(null); setMsg({ error: true, text: 'The check expired. Press Sign in again.' }); }
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [captcha]);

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
    const showSetup = !p.configured || replace;
    const isDark = typeof document !== 'undefined' && !/theme-(light|research)(\s|$)/.test(document.documentElement.className);
    return (
        <div className="space-y-3">
            <div>
                Used only for a site where Tor failed or was refused (or first, while Tor is off). This server's own IP comes after it.
                The connection is a WireGuard tunnel inside the app: only web tool traffic uses it, nothing else on this server changes.
            </div>

            {p.configured && !replace && (
                <>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                        <Fact label="Connected with">{p.source === 'account' ? (p.account || 'Proton account') : 'WireGuard configuration'}</Fact>
                        <Fact label="Server">{p.server ? `${p.server.name}${p.server.country ? ` · ${p.server.country}` : ''}` : '—'}</Fact>
                        <Fact label="Exit IP">{p.exitIp || '—'}</Fact>
                        <Fact label="Plan">{p.source === 'account' ? (p.plan || '—') : '—'}</Fact>
                    </div>
                    {p.needsSignIn && <div>The Proton session has ended. The connection keeps working; sign in again to change servers.</div>}
                    {on && !p.ready && p.lastError && <div style={{ color: TEXT_COLOR[IP_COLOR] }}>{p.lastError}</div>}
                    <div className="flex flex-wrap items-center gap-2">
                        {p.source === 'account' && (p.countries || []).length > 0 && (
                            <label className="flex items-center gap-1.5 phone:w-full phone:justify-between">
                                Country
                                <select
                                    value={p.country || ''}
                                    disabled={busy}
                                    onChange={(e) => act('/country', 'POST', { country: e.target.value })}
                                    className={`${INPUT} px-1.5 py-1 text-[0.75rem]`}
                                    style={inputStyle}
                                >
                                    <option value="">Fastest available</option>
                                    {p.countries.map(c => <option key={c.code} value={c.code}>{c.code} ({c.servers})</option>)}
                                </select>
                            </label>
                        )}
                        {on && p.source === 'account' && <GhostButton disabled={busy} onClick={() => act('/reconnect', 'POST', {})}>Switch server</GhostButton>}
                        {on && p.ready && <GhostButton disabled={busy} onClick={() => act('/check', 'POST', {})}>Check exit IP</GhostButton>}
                        <GhostButton disabled={busy} onClick={() => { setReplace(true); setMsg(null); }}>Change account</GhostButton>
                        <GhostButton disabled={busy} danger onClick={() => act('', 'DELETE')}>Remove</GhostButton>
                    </div>
                </>
            )}

            {showSetup && (
                <div>
                    {phone ? (
                        <div className="mseg" role="tablist" aria-label="How to connect">
                            {[['account', 'Proton account'], ['config', 'WireGuard']].map(([id, label]) => (
                                <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setMsg(null); }}>{label}</button>
                            ))}
                        </div>
                    ) : <div className="inline-flex overflow-hidden rounded-md border text-[0.75rem]" style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.15))' }}>
                        {[['account', 'Proton account'], ['config', 'WireGuard configuration']].map(([id, label]) => (
                            <button
                                key={id}
                                type="button"
                                onClick={() => { setTab(id); setMsg(null); }}
                                className="px-3 py-1.5"
                                style={tab === id ? { background: PROTON_GREEN, color: '#fff' } : { color: MUTED }}
                            >
                                {label}
                            </button>
                        ))}
                    </div>}
                    {tab === 'account' ? (
                        <form className="mt-2.5 space-y-2.5" onSubmit={(e) => { e.preventDefault(); signIn(); }}>
                            <div>
                                Your password is sent to Proton for this sign-in only and is not saved here. What is kept (encrypted, on this server) is
                                the session and a WireGuard key registered on your account.
                            </div>
                            {!needCode && (
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    <input type="text" autoComplete="username" placeholder="Proton email or username" value={username} onChange={(e) => setUsername(e.target.value)}
                                        disabled={!!captcha} className={`${INPUT} px-2 py-1.5 text-[0.8rem] disabled:opacity-60`} style={inputStyle} />
                                    <input type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)}
                                        disabled={!!captcha} className={`${INPUT} px-2 py-1.5 text-[0.8rem] disabled:opacity-60`} style={inputStyle} />
                                </div>
                            )}
                            {needCode && (
                                <input type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="Two-factor code" value={code} onChange={(e) => setCode(e.target.value)}
                                    className={`${INPUT} w-44 px-2 py-1.5 text-[0.8rem] phone:w-full`} style={inputStyle} />
                            )}
                            {captcha && (
                                <div className="overflow-hidden rounded-lg border" style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.15))' }}>
                                    <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[0.72rem]" style={{ background: tint(PROTON_GREEN, 10), color: 'var(--text-primary)' }}>
                                        <span>Proton human check — solve it to continue signing in</span>
                                        <button type="button" className="underline" style={{ color: MUTED }} onClick={() => { setCaptcha(null); setMsg(null); }}>Cancel</button>
                                    </div>
                                    <iframe
                                        ref={frameRef}
                                        title="Proton human verification"
                                        src={`/api/system/proton-vpn/captcha?token=${encodeURIComponent(captcha.token)}${isDark ? '&dark=1' : ''}`}
                                        style={{ display: 'block', width: '100%', height: captchaHeight, border: 0, background: isDark ? '#1c1b24' : '#fff' }}
                                    />
                                </div>
                            )}
                            {!captcha && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <SaveButton type="submit" color={PROTON_GREEN} disabled={busy || (needCode ? !code : (!username || !password))}>
                                        {busy ? 'Signing in…' : needCode ? 'Confirm code' : 'Sign in and connect'}
                                    </SaveButton>
                                    {replace && <GhostButton onClick={() => { setReplace(false); setMsg(null); }}>Cancel</GhostButton>}
                                </div>
                            )}
                        </form>
                    ) : (
                        <div className="mt-2.5 space-y-2.5">
                            <div>
                                In your Proton account open <span style={{ color: 'var(--text-primary)' }}>account.protonvpn.com → Downloads → WireGuard configuration</span>,
                                choose platform <span style={{ color: 'var(--text-primary)' }}>Router</span> (or GNU/Linux), pick a server, press Create, and paste the text here.
                            </div>
                            <textarea value={config} onChange={(e) => setConfig(e.target.value)} rows={7} spellCheck={false}
                                placeholder={'[Interface]\nPrivateKey = …\nAddress = 10.2.0.2/32\nDNS = 10.2.0.1\n\n[Peer]\nPublicKey = …\nEndpoint = …:51820'}
                                className={`${INPUT} w-full p-2 font-mono text-[0.75rem] phone:py-2.5`} style={inputStyle} />
                            <div className="flex flex-wrap items-center gap-2">
                                <SaveButton color={PROTON_GREEN} onClick={saveConfig} disabled={busy || !/\[Interface\]/i.test(config)}>
                                    {busy ? 'Saving…' : 'Save and connect'}
                                </SaveButton>
                                {replace && <GhostButton onClick={() => { setReplace(false); setMsg(null); }}>Cancel</GhostButton>}
                            </div>
                        </div>
                    )}
                </div>
            )}
            {msg && <div style={{ color: msg.error ? 'var(--t-bad, #ef4444)' : 'var(--text-primary)' }}>{msg.text}</div>}
        </div>
    );
}

function Fact({ label, children }) {
    return (
        <div className="min-w-0">
            <div className="text-[0.65rem] font-medium uppercase tracking-wide" style={{ color: MUTED }}>{label}</div>
            <div className="truncate text-[0.78rem]" style={{ color: 'var(--text-primary)' }}>{children}</div>
        </div>
    );
}

// Desktop: in the colour of its section. Phones: the app's own button.
function SaveButton({ children, color, type = 'button', onClick, disabled }) {
    if (usePhone()) return <Button variant="contained" type={type} onClick={onClick} disabled={disabled}>{children}</Button>;
    return (
        <button type={type} onClick={onClick} disabled={disabled} className="rounded-md px-3 py-1.5 text-[0.75rem] font-medium disabled:opacity-50" style={{ background: color, color: '#fff' }}>
            {children}
        </button>
    );
}

function GhostButton({ children, onClick, disabled, danger }) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className="rounded-md border px-2.5 py-1 text-[0.72rem] font-medium transition-colors disabled:opacity-50 phone:h-8 phone:rounded-[10px] phone:px-3"
            style={{ borderColor: 'var(--border-color, rgba(255,255,255,0.15))', color: danger ? 'var(--t-bad, #ef4444)' : 'var(--text-primary)' }}
        >
            {children}
        </button>
    );
}

const ROUTE_SECTIONS_KEY = 'appsRouteSections';

// Web traffic routing: Tor and Proton VPN (order Tor -> Proton VPN -> this
// server's own IP), the own-IP last resort, the sites moved to a later route
// and the blocklist. Every part is a collapsible section, closed by default
// (services/webRoute.js; GET /api/system/web-route).
function TorRoutingCard() {
    const [st, setSt] = useState(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const [open, setOpen] = useState(() => {
        try { return JSON.parse(localStorage.getItem(ROUTE_SECTIONS_KEY) || '{}') || {}; } catch (_) { return {}; }
    });
    // Blocklist: sites that go through Tor / Proton VPN only and never fall back
    // to this server's own IP (domains, IPs, IPv4 CIDR ranges; one per line).
    const [listText, setListText] = useState('');
    const [listSaved, setListSaved] = useState('');
    const [listMsg, setListMsg] = useState(null);
    const [listSaving, setListSaving] = useState(false);

    const toggle = (id, force) => setOpen(prev => {
        const next = { ...prev, [id]: force === undefined ? !prev[id] : force };
        try { localStorage.setItem(ROUTE_SECTIONS_KEY, JSON.stringify(next)); } catch (_) { /* private mode */ }
        return next;
    });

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
            setSt(await r.json());
            setError(null);
        } catch (e) { setError(e.message); }
    }, []);

    useEffect(() => {
        load(false);
        return pollVisible(() => load(false), 5000);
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
    const torOn = !!tor.enabled;
    const protonOn = !!proton.enabled;
    const anyPrivate = torOn || protonOn;
    const fallback = !st || st.directFallback !== false;
    const refused = (st && st.refused) || [];
    const stats = (st && st.stats) || {};
    const blockCount = listSaved.split('\n').filter(l => l.trim()).length;

    const torStatus = !st ? 'Loading…' : !torOn ? 'Off'
        : !tor.installed ? 'Not installed in this image — rebuild the webapp image'
        : tor.ready ? `Connected${tor.exitIp ? ` · exit IP ${tor.exitIp}` : ''}`
        : tor.running ? `Starting… ${tor.bootstrap || 0}%` : 'Not running';
    const torColor = !torOn ? undefined : tor.ready ? PROTON_GREEN : IP_COLOR;

    const protonWhere = proton.server ? `${proton.server.name}${proton.server.country ? ` · ${proton.server.country}` : ''}` : '';
    const protonStatus = !st ? 'Loading…'
        : !proton.installed ? 'Tunnel program missing in this image — rebuild the webapp image'
        : !proton.configured ? 'Not set up — open to connect your Proton account'
        : !protonOn ? 'Off'
        : proton.ready ? `Connected${protonWhere ? ` · ${protonWhere}` : ''}${proton.exitIp ? ` · exit IP ${proton.exitIp}` : ''}`
        : proton.connecting ? `Connecting${protonWhere ? ` to ${protonWhere}` : ''}…`
        : (proton.lastError || 'Not connected');
    const protonColor = !protonOn || !proton.configured ? undefined : proton.ready ? PROTON_GREEN : IP_COLOR;

    const ipIsOnlyRoute = !anyPrivate;
    const ipStatus = !st ? 'Loading…'
        : ipIsOnlyRoute ? 'In use for everything — Tor and Proton VPN are off'
        : fallback ? `Last resort · ${refused.filter(r => r.route === (protonOn ? 'proton' : 'tor')).length} site${refused.filter(r => r.route === (protonOn ? 'proton' : 'tor')).length === 1 ? '' : 's'} using it now`
        : 'Never used — sites that refuse the routes above fail';
    const steps = [torOn && 'tor', protonOn && 'proton', (fallback || ipIsOnlyRoute) && 'direct'].filter(Boolean);
    const stepOf = (id) => { const i = steps.indexOf(id); return i < 0 ? null : i === 0 ? '1st' : i === 1 ? '2nd' : '3rd'; };
    const chipColor = { tor: TOR_COLOR, proton: PROTON_GREEN, direct: IP_COLOR };
    const chipDot = { tor: tor.ready ? PROTON_GREEN : IP_COLOR, proton: proton.ready ? PROTON_GREEN : IP_COLOR, direct: PROTON_GREEN };

    return (
        <div className={`${CARD} phone:overflow-hidden phone:pb-0`} style={{ borderColor: LINE, background: 'var(--bg-secondary, rgba(255,255,255,0.02))' }}>
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 phone:items-center phone:gap-y-2">
                <ShieldAlertIcon size={18} className="mt-0.5 shrink-0 phone:mt-0" style={{ color: anyPrivate ? TOR_COLOR : MUTED }} />
                <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Web traffic routing</div>
                {saving ? <SpinnerIcon size={14} className="row-span-2 mt-1 animate-spin phone:row-span-1 phone:mt-0" style={{ color: MUTED }} /> : <span className="row-span-2 phone:row-span-1" />}
                <div className="col-start-2 mt-0.5 text-[0.78rem] leading-relaxed phone:col-span-3 phone:col-start-1 phone:mt-0" style={{ color: MUTED }}>
                    How web searches, page reads, the browser agent and sandbox downloads leave this server. A site moves to the next
                    step only after the one before failed or was refused.
                </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Route order">
                {steps.map((id, i) => (
                    <React.Fragment key={id}>
                        {i > 0 && <ArrowRightIcon size={13} style={{ color: MUTED }} />}
                        <span
                            className="inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[0.72rem] font-medium phone:text-[color:var(--text-primary)]"
                            style={{ color: chipColor[id], borderColor: tint(chipColor[id], 35), background: tint(chipColor[id], 10) }}
                        >
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: chipDot[id] }} />
                            {id === 'direct' ? 'Server IP' : routeName(id)}
                        </span>
                    </React.Fragment>
                ))}
                <span className="ml-1 text-[0.72rem] phone:ml-0 phone:w-full" style={{ color: MUTED }}>
                    {stats.tor || 0} via Tor · {stats.proton || 0} via Proton VPN · {stats.direct || 0} direct
                </span>
            </div>

            <div className="mt-3 space-y-2 phone:-mx-3.5 phone:space-y-0">
                <RouteSection
                    icon={LayersIcon} color={TOR_COLOR} active={torOn} title="Tor" step={stepOf('tor')}
                    status={torStatus} statusColor={torColor}
                    open={!!open.tor} onToggle={() => toggle('tor')}
                    control={<RouteSwitch on={torOn} color={TOR_COLOR} disabled={!st || saving} label="Tor" title={torOn ? 'Turn Tor off' : 'Turn Tor on'} onClick={() => save({ webRouteTor: !torOn })} />}
                >
                    <div className="space-y-2.5">
                        <div>
                            The first route. Traffic leaves through the Tor network (US exits preferred), so sites see a Tor address instead of
                            this server's. Model downloads, package installs and chat delivery (Telegram/Slack) always connect directly.
                        </div>
                        {torOn && (
                            <div className="flex flex-wrap items-center gap-2">
                                <span>Exit IP <span style={{ color: 'var(--text-primary)' }}>{tor.exitIp || '—'}</span></span>
                                {tor.ready && <GhostButton onClick={() => load(true)}>Check exit IP</GhostButton>}
                            </div>
                        )}
                    </div>
                </RouteSection>

                <RouteSection
                    icon={ShieldCheckIcon} color={PROTON_GREEN} active={protonOn} title="Proton VPN" step={stepOf('proton')}
                    status={protonStatus} statusColor={protonColor}
                    open={!!open.proton} onToggle={() => toggle('proton')}
                    control={<RouteSwitch on={protonOn} color={PROTON_GREEN} disabled={!st || saving || (!protonOn && !proton.configured)} label="Proton VPN"
                        title={!proton.configured ? 'Connect your Proton account first' : protonOn ? 'Turn Proton VPN off' : 'Turn Proton VPN on'}
                        onClick={() => save({ webRouteProton: !protonOn })} />}
                >
                    <ProtonVpnBody st={st} saving={saving} saveRoute={save} reload={load} onNeedsAttention={() => toggle('proton', true)} />
                </RouteSection>

                <RouteSection
                    icon={ServerIcon} color={IP_COLOR} active={fallback || ipIsOnlyRoute} title="This server's own IP" step={stepOf('direct')}
                    status={ipStatus} statusColor={ipIsOnlyRoute ? IP_COLOR : undefined}
                    open={!!open.direct} onToggle={() => toggle('direct')}
                    control={anyPrivate
                        ? <RouteSwitch on={fallback} color={IP_COLOR} disabled={!st || saving} label="Fall back to this server's own IP"
                            title={fallback ? 'Stop falling back to this server\'s own IP' : 'Allow this server\'s own IP as the last resort'}
                            onClick={() => save({ webRouteDirectFallback: !fallback })} />
                        : null}
                >
                    <div className="space-y-2.5">
                        <div>
                            The last resort. A site that refused every route above is read from your own address for 6 hours, then tried from the top again.
                            Off = those sites fail instead of seeing your IP.
                        </div>
                        {refused.length === 0 ? <div>No site has refused a route yet.</div> : (
                            <div>
                                <div className="mb-1 text-[0.65rem] font-medium uppercase tracking-wide">Sites moved to a later route</div>
                                <div className="max-h-48 overflow-auto rounded-md border" style={{ borderColor: LINE }}>
                                    {refused.map(r => (
                                        <div key={`${r.route}|${r.site}`} className="flex items-center justify-between gap-3 border-b px-2 py-1 last:border-b-0 phone:block phone:px-3 phone:py-1.5" style={{ borderColor: LINE }}>
                                            <span className="truncate phone:block" style={{ color: 'var(--text-primary)' }}>{r.site}</span>
                                            <span className="shrink-0 truncate phone:block phone:whitespace-normal">refused {routeName(r.route)} · {r.reason}</span>
                                        </div>
                                    ))}
                                </div>
                                <div className="mt-2"><GhostButton onClick={clearSites}>Start them all from the first route again</GhostButton></div>
                            </div>
                        )}
                    </div>
                </RouteSection>

                <RouteSection
                    icon={BanIcon} color="#ef4444" active={blockCount > 0} title="Never from this server's IP"
                    status={blockCount ? `${blockCount} site${blockCount === 1 ? '' : 's'} listed${stats.noFallbackRefused ? ` · ${stats.noFallbackRefused} connection${stats.noFallbackRefused === 1 ? '' : 's'} refused` : ''}` : 'No sites listed'}
                    open={!!open.block} onToggle={() => toggle('block')}
                >
                    <div className="space-y-2">
                        <div>
                            One domain, IP address or IPv4 range (e.g. <code>example.com</code>, <code>203.0.113.7</code>, <code>198.51.100.0/24</code>) per line.
                            These go through Tor and Proton VPN only: if those are refused or fail there is no fallback to your IP, and while both are off
                            they are not contacted at all. A domain covers its subdomains.
                        </div>
                        <textarea
                            value={listText}
                            onChange={(e) => setListText(e.target.value)}
                            rows={Math.min(10, Math.max(3, listText.split('\n').length + 1))}
                            spellCheck={false}
                            placeholder={'example.com\n203.0.113.7\n198.51.100.0/24'}
                            className={`${INPUT} w-full p-2 font-mono text-[0.75rem] phone:py-2.5`}
                            style={inputStyle}
                        />
                        <div className="flex flex-wrap items-center gap-3">
                            <SaveButton color={TOR_COLOR} onClick={saveList} disabled={listSaving || listText === listSaved}>
                                {listSaving ? 'Saving…' : 'Save list'}
                            </SaveButton>
                            {listMsg && <span style={{ color: listMsg.error ? 'var(--t-bad, #ef4444)' : MUTED }}>{listMsg.text}</span>}
                        </div>
                    </div>
                </RouteSection>
            </div>

            {error && (
                <div className="mt-2 text-[0.72rem]" style={{ color: 'var(--t-bad, #ef4444)' }}>Couldn't load or save: {error}</div>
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
        <div className="flex flex-col gap-4 phone:gap-3">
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
