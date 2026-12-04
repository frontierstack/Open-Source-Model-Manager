import React, { useCallback, useEffect, useState } from 'react';
import {
    Typography, Box, Chip, Select, MenuItem, Button, Alert, Tooltip,
    Dialog, DialogTitle, DialogContent, DialogActions, LinearProgress, FormControlLabel, Switch,
} from '@mui/material';
import { Cpu } from 'lucide-react';
import ModelsSection from './ModelsSection';

// One line in a load dialog: which engine the router picked and why.
export function EngineHint({ modelName, hfRepoId, format }) {
    const [rec, setRec] = useState(null);
    useEffect(() => {
        if (!modelName && !hfRepoId) { setRec(null); return undefined; }
        let live = true;
        fetch('/api/engines/plan', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ modelName, hfRepoId, format }),
        }).then(r => (r.ok ? r.json() : null)).then((j) => {
            if (live && j) setRec(j.plan.ranked.find(r => r.engine === j.plan.recommended) || null);
        }).catch(() => {});
        return () => { live = false; };
    }, [modelName, hfRepoId, format]);
    if (!rec) return null;
    return <Alert severity="info" sx={{ py: 0 }}>Best engine here: <b>{rec.label}</b>. {rec.reasons[0]}</Alert>;
}

// Token counts use K = 1024, as Strata does (its own list has 200K = 204800).
// Strata's conversation-memory formats, smallest first. Measured here at 256K:
// q4_0 fastest (97% of experts on the GPUs); int8 ~5% slower, better quality.
const KV_TYPES = [
    ['q4_0', 'q4_0 · smallest, fastest'],
    ['int8', 'int8 · better quality'],
    ['k8v4', 'k8v4 · 8-bit keys, 4-bit values'],
    ['fp16', 'fp16 · full precision'],
];
const PARALLEL = [1, 2, 3, 4, 6, 8];
const SMALL_BTN = { textTransform: 'none', fontSize: '0.75rem', lineHeight: 1.2, py: 0.5, px: 1.5, minHeight: 0, minWidth: 0, borderRadius: '8px' };
const SELECT_SX = { width: '100%', fontSize: '0.85rem' };

const CONTEXTS = [32, 64, 100, 128, 150, 180, 200, 256].map(k => [k * 1024, `${k}K`]);

function fmtAgo(sec) {
    if (!sec) return '';
    const m = Math.max(0, Math.round((Date.now() / 1000 - sec) / 60));
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

// What an upgrade of each engine does, for the confirm dialog.
const UPGRADE_TEXT = {
    llamacpp: (cur) => [
        `The release is compiled on this server (20 to 90 minutes), then tested against ${cur} on a model already on disk (the smallest one; on a GPU when it fits, else split over the cards or the CPU): it must answer, make tool calls if the current build can, and decode at least 85% as fast.`,
        `${cur} keeps serving the whole time and stays available for rollback. Loaded models move to the new build by themselves when nothing is using them.`,
    ],
    sglang: (cur) => [
        'The release is built on this server from SGLang\'s image with our patches (downloads about 30 GB), then started to check that it imports, sees the GPUs and its server starts.',
        `${cur} stays available for rollback; loaded models move to the new build when idle.`,
    ],
    strata: (cur, next, loaded) => [
        `The version is downloaded, then the real model is loaded on ${next} and on ${cur} with the same settings and compared: it must answer, make tool calls if the current version can, and decode at least 85% as fast. Each load takes a few minutes.`,
        loaded.length
            ? `The test needs every GPU, so ${loaded.join(', ')} is unloaded now and loaded again when the Strata step ends. Chats cannot use it in between.`
            : `${cur} stays available for rollback.`,
    ],
    vllm: (cur, next) => [
        'The image is downloaded (about 20 GB) and started to check that it runs and sees the GPUs. There is no vLLM model on this server to compare speeds with.',
        `Models loaded afterwards use ${next}; ${cur} stays available for rollback.`,
    ],
};

function fmtElapsed(sec) {
    if (!sec) return '';
    const m = Math.max(0, Math.round((Date.now() / 1000 - sec) / 60));
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
function fmtMinutes(min) {
    if (!(min > 0)) return '';
    if (min < 1.5) return 'about a minute';
    if (min < 60) return `about ${Math.round(min)} min`;
    return `about ${Math.floor(min / 60)} h ${Math.round(min % 60)} min`;
}
function fmtDate(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (_) { return ''; }
}
const HISTORY_TEXT = { succeeded: 'Installed', failed: 'Not installed', rolledback: 'Rolled back', cancelled: 'Cancelled' };

function postJson(url, body) {
    return fetch(url, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
    }).then(r => r.json().catch(() => ({})).then(j => ({ ok: r.ok, status: r.status, ...j })));
}

// Upgrade dialog: version picker with release notes, and the test policy.
function UpgradeDialog({ open, onClose, engine, busy, onStart }) {
    const [releases, setReleases] = useState(null);
    const [error, setError] = useState('');
    const [version, setVersion] = useState(engine.latest || '');
    const [force, setForce] = useState(false);
    const [showNotes, setShowNotes] = useState(false);
    useEffect(() => {
        if (!open) return undefined;
        setVersion(engine.latest || ''); setForce(false); setShowNotes(false); setError('');
        let live = true;
        fetch(`/api/engines/${engine.id}/releases`, { credentials: 'include' })
            .then(r => r.json()).then((j) => { if (!live) return; setReleases(j.releases || []); if (j.error) setError(j.error); })
            .catch(e => { if (live) { setReleases([]); setError(e.message); } });
        return () => { live = false; };
    }, [open, engine.id, engine.latest]);
    const norm = v => String(v || '').replace(/^v/, '');
    const list = (releases || []).filter(r => !r.prerelease || norm(r.version) === norm(version));
    const sel = list.find(r => norm(r.version) === norm(version));
    // GitHub tags carry a "v" where Strata's versions do not: use the release's own spelling.
    const chosen = sel ? sel.version : version;
    const isCurrent = norm(version) === norm(engine.version);
    const text = (UPGRADE_TEXT[engine.id] || UPGRADE_TEXT.vllm)(engine.version || 'the current version', chosen || engine.latest, engine.running || []);
    return (
        <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ pb: 1 }}>{engine.installed ? 'Upgrade' : 'Install'} {engine.label}</DialogTitle>
            <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>{engine.version || 'Not installed'} →</Typography>
                    <Select size="small" value={chosen || ''} onChange={e => setVersion(e.target.value)} sx={{ minWidth: 200, fontSize: '0.85rem' }}>
                        {!sel && version && <MenuItem value={version}>{version}</MenuItem>}
                        {list.map(r => (
                            <MenuItem key={r.tag} value={r.version}>
                                {r.version}{norm(r.version) === norm(engine.latest) ? ' · latest' : ''}{norm(r.version) === norm(engine.version) ? ' · installed' : ''}{r.publishedAt ? ` · ${fmtDate(r.publishedAt)}` : ''}
                            </MenuItem>
                        ))}
                    </Select>
                    {sel?.url && <a href={sel.url} target="_blank" rel="noreferrer" style={{ fontSize: '0.8rem' }}>Release page</a>}
                </Box>
                {releases === null && <LinearProgress sx={{ height: 3 }} />}
                {error && <Alert severity="info" sx={{ py: 0 }}>{error}. The latest release can still be installed.</Alert>}
                {sel?.notes && (
                    <Box>
                        <Button size="small" onClick={() => setShowNotes(v => !v)} sx={{ textTransform: 'none', p: 0, minWidth: 0, color: 'var(--accent-primary)' }}>
                            {showNotes ? 'Hide release notes' : 'Show release notes'}
                        </Button>
                        {showNotes && (
                            <Box component="pre" sx={{ m: 0, mt: 0.5, p: 1, maxHeight: 240, overflow: 'auto', fontSize: '0.72rem', bgcolor: 'var(--bg-tertiary)', borderRadius: 1, whiteSpace: 'pre-wrap' }}>
                                {sel.notes}
                            </Box>
                        )}
                    </Box>
                )}
                {text.map((t, i) => <Typography key={i} variant="body2">{t}</Typography>)}
                <FormControlLabel sx={{ ml: 0, gap: 1 }}
                    control={<Switch size="small" checked={force} onChange={e => setForce(e.target.checked)} />}
                    label={<Typography variant="body2">Install even if the test does not pass <span style={{ color: 'var(--text-tertiary)' }}>(the result is still shown; roll back at any time)</span></Typography>}
                />
                {isCurrent && <Alert severity="info" sx={{ py: 0 }}>{chosen} is already installed.</Alert>}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
                <Button variant="contained" disabled={busy || !version || isCurrent}
                    onClick={() => onStart({ version: chosen, force, unload: engine.id === 'strata' })}
                    sx={{ textTransform: 'none' }}>
                    {engine.id === 'strata' && engine.running?.length ? 'Unload and upgrade' : engine.installed ? `Upgrade to ${chosen}` : `Install ${chosen}`}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

// Upgrade state for one engine: the button, a progress bar with the stages,
// the last result and the history. `info` comes from GET /api/engines/upgrades.
function EngineUpgrade({ engine, info, busyEngine, isAdmin, showSnackbar, onChanged, reload }) {
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState(false);
    const [showLog, setShowLog] = useState(false);
    const [showHistory, setShowHistory] = useState(false);
    const st = info?.status;
    const running = !!info?.running;
    const prevState = React.useRef(null);
    useEffect(() => {
        if (prevState.current === 'running' && st && st.state !== 'running') onChanged?.();
        prevState.current = st?.state || null;
    }, [st?.state, onChanged]);

    const post = (url, body) => {
        setBusy(true);
        return postJson(url, body).then((j) => {
            showSnackbar?.(j.message || j.error, j.ok ? 'info' : 'error');
            reload();
            return j;
        }).catch(e => showSnackbar?.(e.message, 'error')).finally(() => { setBusy(false); setConfirm(false); });
    };

    const otherBusy = busyEngine && busyEngine !== engine.id;
    const installable = engine.installed || engine.id === 'vllm';
    const canUpgrade = isAdmin && !running && installable && (engine.updateAvailable || engine.installed);
    const canRollback = isAdmin && info?.rollbackAvailable && !running;
    // A run that did not install anything is worth showing only while it still
    // matters: an update is still available and the engine is still on the
    // version that run started from. Once the engine is up to date (or was
    // changed since), the old "was cancelled / not installed" note is stale.
    const vnorm = (v) => String(v || '').replace(/^v/i, '').trim();
    const staleNoInstall = st && ['failed', 'interrupted', 'cancelled'].includes(st.state)
        && (!engine.updateAvailable || (st.from && engine.version && vnorm(st.from) !== vnorm(engine.version)));
    const showResult = st && !running && ((['failed', 'interrupted', 'cancelled'].includes(st.state) && !staleNoInstall)
        || (st.state === 'succeeded' && Date.now() / 1000 - (st.promotedAt || 0) < 7 * 86400));
    const stages = Array.isArray(st?.stages) ? st.stages : [];
    const value = info?.progress?.value;
    const pct = value != null ? Math.round(value * 100) : null;
    const inner = info?.progress?.stageProgress;
    const elapsedMin = st?.startedAt ? (Date.now() / 1000 - st.startedAt) / 60 : 0;
    const eta = value != null && value > 0.04 && value < 1 && elapsedMin > 1 ? elapsedMin * (1 - value) / value : null;
    const history = info?.history || [];
    if (!canUpgrade && !canRollback && !running && !showResult && !history.length) return null;
    const forced = st?.state === 'succeeded' && st.warning;
    return (
        <Box sx={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            {(canUpgrade || canRollback || history.length > 0) && (
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                    {canUpgrade && (
                        <Tooltip title={otherBusy ? 'Another engine is upgrading; one at a time.' : (engine.updateAvailable ? '' : 'Pick another release (reinstall or move to an older one)')}>
                            <span>
                                <Button size="small" variant={engine.updateAvailable ? 'contained' : 'outlined'} disabled={busy || !!otherBusy} onClick={() => setConfirm(true)} sx={SMALL_BTN}>
                                    {engine.updateAvailable ? (engine.installed ? `Upgrade to ${engine.latest}` : `Install ${engine.latest}`) : 'Choose version…'}
                                </Button>
                            </span>
                        </Tooltip>
                    )}
                    {canRollback && (
                        <Tooltip title={`Go back to ${st?.rollbackVersion || st?.from || 'the previous version'}`}>
                            <span>
                                <Button size="small" variant="outlined" disabled={busy || !!otherBusy} onClick={() => post(`/api/engines/${engine.id}/rollback`)} sx={SMALL_BTN}>
                                    Roll back{st?.rollbackVersion || st?.from ? ` to ${st.rollbackVersion || st.from}` : ''}
                                </Button>
                            </span>
                        </Tooltip>
                    )}
                    {history.length > 0 && !running && (
                        <Button size="small" onClick={() => setShowHistory(v => !v)} sx={{ ...SMALL_BTN, ml: 'auto', color: 'text.secondary' }}>
                            {showHistory ? 'Hide history' : `History · ${history.length}`}
                        </Button>
                    )}
                </Box>
            )}
            {running && (
                <Box className="mm-upgrade">
                    <div className="mm-upgrade__head">
                        <span className="mm-upgrade__title">Upgrading {st?.from ? `${st.from} → ` : 'to '}{st?.target || engine.latest}</span>
                        <span className="mm-upgrade__meta">
                            {pct != null ? `${pct}% · ` : ''}{fmtElapsed(st?.startedAt)}{eta ? ` · ${fmtMinutes(eta)} left` : ''}
                        </span>
                    </div>
                    <LinearProgress variant={pct != null ? 'determinate' : 'indeterminate'} value={pct ?? 0} sx={{ height: 5, borderRadius: 3 }} />
                    {stages.length > 0 && (
                        <ol className="mm-upgrade__stages">
                            {stages.map((name, i) => {
                                const state = i < st.stageIndex ? 'done' : i === st.stageIndex ? 'active' : 'todo';
                                return (
                                    <li key={name} data-state={state}>
                                        <span className="mm-upgrade__dot" />
                                        {name}{state === 'active' && inner != null ? ` · ${Math.round(inner * 100)}%` : ''}
                                    </li>
                                );
                            })}
                        </ol>
                    )}
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Typography variant="caption" sx={{ flex: 1, color: 'text.secondary' }}>
                            {st?.step || 'Starting'}. {engine.version || 'The current version'} keeps serving until the new one is installed.
                        </Typography>
                        {isAdmin && (
                            <Button size="small" color="warning" disabled={busy} onClick={() => post('/api/engines/upgrade/cancel')} sx={SMALL_BTN}>Cancel</Button>
                        )}
                    </Box>
                </Box>
            )}
            {showResult && (
                <Alert severity={st.state === 'succeeded' ? (forced ? 'warning' : 'success') : 'warning'} sx={{ py: 0 }}>
                    {st.state === 'succeeded' && (st.rolledBack
                        ? `Rolled back to ${st.target} ${fmtAgo(st.promotedAt)}.`
                        : `Upgraded ${st.from} → ${st.target} ${fmtAgo(st.promotedAt)}.${forced ? ` ${st.warning}.` : (st.test?.verdict ? ` Test: ${st.test.verdict.replace(/^OK /, '')}.` : '')}`)}
                    {st.state === 'failed' && `Upgrade to ${st.target} was not installed: ${st.error || st.step}. ${st.from} is still in use.`}
                    {st.state === 'interrupted' && `The upgrade to ${st.target} stopped without finishing. ${st.from} is still in use.`}
                    {st.state === 'cancelled' && `The upgrade to ${st.target} was cancelled ${fmtAgo(st.updatedAt)}. ${st.from} is still in use.`}
                    {info?.pendingReloads?.length > 0 && ` Moving ${info.pendingReloads.join(', ')} when idle.`}
                    {info?.restorePending && ' Loading the Strata model again…'}
                </Alert>
            )}
            {showHistory && !running && (
                <ul className="mm-upgrade__history">
                    {history.map((h, i) => (
                        <li key={`${h.at}-${i}`} data-state={h.state}>
                            <span className="mm-upgrade__dot" />
                            <span className="mm-upgrade__hwhen">{fmtAgo(h.at)}</span>
                            <span>{HISTORY_TEXT[h.state] || h.state} {h.from ? `${h.from} → ` : ''}{h.target}{h.forced ? ' (test not passed)' : ''}</span>
                            {h.state !== 'succeeded' && h.message && <span className="mm-upgrade__hmsg">{h.message}</span>}
                        </li>
                    ))}
                </ul>
            )}
            {isAdmin && info?.log?.length > 0 && (running || (['failed', 'cancelled'].includes(st?.state) && !staleNoInstall) || forced) && (
                <Box>
                    <Button size="small" onClick={() => setShowLog(v => !v)} sx={{ textTransform: 'none', p: 0, minWidth: 0 }}>
                        {showLog ? 'Hide log' : 'Show log'}
                    </Button>
                    {showLog && (
                        <Box component="pre" sx={{ m: 0, mt: 0.5, p: 1, maxHeight: 220, overflow: 'auto', fontSize: '0.72rem', bgcolor: 'var(--bg-tertiary)', borderRadius: 1, whiteSpace: 'pre-wrap' }}>
                            {info.log.join('\n')}
                        </Box>
                    )}
                </Box>
            )}
            <UpgradeDialog open={confirm} onClose={() => setConfirm(false)} engine={engine} busy={busy}
                onStart={opts => post(`/api/engines/${engine.id}/upgrade`, opts)} />
        </Box>
    );
}

// Above the engine list: when GitHub was last asked, a re-check, and one
// button for every available upgrade.
function UpgradeToolbar({ data, upgrades, isAdmin, onRefresh, reloadUpgrades, showSnackbar }) {
    const [checking, setChecking] = useState(false);
    const [confirmAll, setConfirmAll] = useState(false);
    const [force, setForce] = useState(true);
    const [busy, setBusy] = useState(false);
    const available = (data.engines || []).filter(e => e.updateAvailable && e.installed);
    const busyEngine = upgrades?.busy;
    const check = () => { setChecking(true); Promise.resolve(onRefresh(true)).finally(() => setTimeout(() => setChecking(false), 400)); };
    const strataLoaded = available.some(e => e.id === 'strata' && e.running?.length);
    const startAll = () => {
        setBusy(true);
        postJson('/api/engines/upgrade-all', { force, unload: strataLoaded })
            .then(j => { showSnackbar?.(j.message || j.error, j.ok ? 'info' : 'error'); reloadUpgrades(); })
            .catch(e => showSnackbar?.(e.message, 'error'))
            .finally(() => { setBusy(false); setConfirmAll(false); });
    };
    return (
        <div className="mm-upgrade-bar">
            <div className="min-w-0 flex-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                {busyEngine
                    ? (upgrades?.all ? `Upgrading every engine with a newer release${busyEngine !== 'all' ? ` · now ${(data.engines.find(e => e.id === busyEngine) || {}).label || busyEngine}` : ''}` : 'An engine upgrade is running')
                    : available.length ? `${available.length} engine update${available.length > 1 ? 's' : ''} available` : 'All engines are on their latest release'}
                {data.checkedAt ? ` · checked ${fmtAgo(Math.round(data.checkedAt / 1000))}` : ''}
            </div>
            {isAdmin && (
                <Button size="small" variant="outlined" disabled={checking} onClick={check} sx={SMALL_BTN}>
                    {checking ? 'Checking…' : 'Check for updates'}
                </Button>
            )}
            {isAdmin && available.length > 1 && !busyEngine && (
                <Button size="small" variant="contained" disabled={busy} onClick={() => setConfirmAll(true)} sx={SMALL_BTN}>
                    Upgrade all ({available.length})
                </Button>
            )}
            <Dialog open={confirmAll} onClose={() => setConfirmAll(false)} maxWidth="xs" fullWidth>
                <DialogTitle>Upgrade {available.length} engines?</DialogTitle>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    {available.map(e => <Typography key={e.id} variant="body2">{e.label}: {e.version} → {e.latest}</Typography>)}
                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                        One after the other (Strata first), each tested against the version it replaces. The current versions keep serving and stay available for rollback.
                        {strataLoaded ? ' The Strata model is unloaded for its test and loaded again when Strata is done.' : ''}
                    </Typography>
                    <FormControlLabel sx={{ ml: 0, gap: 1 }}
                        control={<Switch size="small" checked={force} onChange={e => setForce(e.target.checked)} />}
                        label={<Typography variant="body2">Install even if a test does not pass</Typography>}
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setConfirmAll(false)} sx={{ textTransform: 'none' }}>Cancel</Button>
                    <Button variant="contained" disabled={busy} onClick={startAll} sx={{ textTransform: 'none' }}>Upgrade all</Button>
                </DialogActions>
            </Dialog>
        </div>
    );
}

function StatusBadge({ tone = 'neutral', children }) {
    return <span className={`mm-badge mm-badge--${tone}`}>{children}</span>;
}

function EngineRow({ engine, upgrade, busyEngine, reloadUpgrades, isAdmin, onInstall, showSnackbar, onChanged }) {
    const running = engine.running.length;
    const canPull = isAdmin && !engine.installed && engine.id === 'vllm' && !engine.updateAvailable;
    return (
        <div className="mm-engine">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0 flex-[1_1_280px]">
                    <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{engine.label}</div>
                    <div className="mt-0.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>{engine.summary}</div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    {running
                        ? <StatusBadge tone="ok">Running · {running}</StatusBadge>
                        : engine.installed ? <StatusBadge>Installed</StatusBadge> : <StatusBadge tone="muted">Not installed</StatusBadge>}
                    {engine.version && <StatusBadge tone="muted">{engine.version}</StatusBadge>}
                    {upgrade?.running
                        ? <StatusBadge tone="ok">Upgrading{upgrade.progress?.value != null ? ` · ${Math.round(upgrade.progress.value * 100)}%` : ''}</StatusBadge>
                        : engine.updateAvailable && <StatusBadge tone="warn">{engine.latest} available</StatusBadge>}
                    {canPull && <Button size="small" variant="outlined" onClick={() => onInstall(engine.id)} sx={{ ...SMALL_BTN, ml: 0.5 }}>Install</Button>}
                </div>
            </div>
            <div className="mt-2 empty:hidden">
                <EngineUpgrade engine={engine} info={upgrade} busyEngine={busyEngine} isAdmin={isAdmin} showSnackbar={showSnackbar} onChanged={onChanged} reload={reloadUpgrades} />
            </div>
        </div>
    );
}

function Field({ label, children }) {
    return (
        <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[0.7rem] font-medium" style={{ color: 'var(--text-tertiary)' }}>{label}</span>
            {children}
        </label>
    );
}

function ToggleCard({ title, description, checked, onChange, disabled }) {
    return (
        <label className={`mm-toggle ${checked ? 'is-on' : ''}`} style={{ opacity: disabled ? 0.6 : 1 }}>
            <span className="min-w-0 flex-1">
                <span className="block text-[0.82rem] font-medium" style={{ color: 'var(--text-primary)' }}>{title}</span>
                <span className="mt-0.5 block text-[0.72rem] leading-snug" style={{ color: 'var(--text-tertiary)' }}>{description}</span>
            </span>
            <Switch size="small" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
        </label>
    );
}

// The engine catalog, what the router would do with Qwen3.8-Flash-Next on this
// machine, and the controls for loading it. Every other model is routed from
// its own load dialog.
export default function EnginesCard({ isAdmin, showSnackbar, onChanged }) {
    const [data, setData] = useState(null);
    const [plan, setPlan] = useState(null);
    const [size, setSize] = useState('q2_0');
    const [context, setContext] = useState(262144);
    const [kv, setKv] = useState('q4_0');
    const [parallel, setParallel] = useState(1);
    const [contextShift, setContextShift] = useState(true);
    const [compressMemory, setCompressMemory] = useState(false);
    const [busy, setBusy] = useState(false);

    const refresh = useCallback((recheck) => (
        fetch(`/api/engines${recheck === true ? '?refresh=1' : ''}`, { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null)).then((j) => { if (j) setData(j); }).catch(() => {})
    ), []);
    useEffect(() => { refresh(); const t = setInterval(refresh, 30000); return () => clearInterval(t); }, [refresh]);
    // Upgrade progress for every engine: every 4 s while one runs, else 30 s.
    const [upgrades, setUpgrades] = useState(null);
    const loadUpgrades = useCallback(() => {
        fetch('/api/engines/upgrades', { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null)).then(setUpgrades).catch(() => {});
    }, []);
    const upgrading = !!upgrades?.busy || Object.values(upgrades?.engines || {}).some(u => u.running || u.restorePending || u.pendingReloads?.length);
    useEffect(() => {
        loadUpgrades();
        const t = setInterval(loadUpgrades, upgrading ? 4000 : 30000);
        return () => clearInterval(t);
    }, [loadUpgrades, upgrading]);
    useEffect(() => {
        fetch('/api/engines/plan', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ modelName: 'Qwen3.8-Flash-Next', format: 'gguf', size }),
        }).then(r => (r.ok ? r.json() : null)).then(setPlan).catch(() => {});
    }, [size, data?.engines?.find(e => e.id === 'strata')?.running?.length]);

    // While the model is loaded, the form shows what it was loaded with.
    const loadedNow = !!data?.engines?.find(e => e.id === 'strata')?.running?.includes('Qwen3.8-Flash-Next');
    useEffect(() => {
        if (!loadedNow) return;
        fetch('/api/engines/instances', { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null)).then((list) => {
                const cfg = (list || []).find(i => i.name === 'Qwen3.8-Flash-Next')?.config;
                if (!cfg) return;
                const sizeKey = Object.entries(data.flashNextSizes || {}).find(([, v]) => v.label === cfg.strataSize)?.[0];
                if (sizeKey) setSize(sizeKey);
                if (cfg.contextSize) setContext(cfg.contextSize);
                if (cfg.kv) setKv(cfg.kv);
                if (cfg.parallelSlots) setParallel(cfg.parallelSlots);
                setContextShift(cfg.contextShift !== false);
                setCompressMemory(cfg.compressMemory === true);
            }).catch(() => {});
    }, [loadedNow]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!data) return null;
    const strata = plan?.plan?.ranked?.find(r => r.engine === 'strata');
    const strataEngine = data.engines.find(e => e.id === 'strata');
    const loaded = strataEngine?.running?.includes('Qwen3.8-Flash-Next');
    const gpusBusy = strata?.requires?.includes('free-gpus');
    const blocked = !strata?.viable || !strata?.installed || gpusBusy || loaded;

    const install = (id) => {
        fetch(`/api/engines/${id}/install`, { method: 'POST', credentials: 'include' })
            .then(r => r.json().then(j => { showSnackbar?.(j.message || j.error, r.ok ? 'info' : 'error'); }))
            .catch(e => showSnackbar?.(e.message, 'error'));
    };
    const load = () => {
        setBusy(true);
        fetch('/api/engines/strata/load', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ size, context, kv, parallel, contextShift, compressMemory }),
        }).then(r => r.json().then((j) => {
            if (!r.ok) throw new Error(j.error || 'Failed to start Strata');
            showSnackbar?.('Strata is starting. Progress appears in Logs.', 'success');
            refresh(); onChanged?.();
        })).catch(e => showSnackbar?.(e.message, 'error')).finally(() => setBusy(false));
    };

    return (
        <ModelsSection
            id="engines"
            icon={Cpu}
            title="Inference engines"
            summary="The engines that run your models. Each model goes to the one that suits its format and this machine."
            defaultOpen={false}
        >
            <div className="flex flex-col gap-4">
                <UpgradeToolbar data={data} upgrades={upgrades} isAdmin={isAdmin} onRefresh={refresh} reloadUpgrades={loadUpgrades} showSnackbar={showSnackbar} />
                <div className="mm-engine-list">
                    {data.engines.map(e => <EngineRow key={e.id} engine={e} upgrade={upgrades?.engines?.[e.id]} busyEngine={upgrades?.busy} reloadUpgrades={loadUpgrades} isAdmin={isAdmin} onInstall={install} showSnackbar={showSnackbar} onChanged={refresh} />)}
                </div>

                <div className="mm-panel">
                    <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
                        <div>
                            <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Load Qwen3.8-Flash-Next with Strata</div>
                            <div className="mt-0.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                                {loaded ? 'Loaded now. Stop it under Running to load it again with other settings.' : 'Choose the settings, then load. Loading takes about 2–3 minutes.'}
                            </div>
                        </div>
                        {loaded && <StatusBadge tone="ok">Loaded</StatusBadge>}
                    </div>
                    <div className="mm-fields">
                        <Field label="Model file">
                            <Select size="small" value={size} onChange={e => setSize(e.target.value)} disabled={loaded} sx={SELECT_SX}>
                                {Object.entries(data.flashNextSizes).map(([k, v]) => (
                                    <MenuItem key={k} value={k}>{v.label} · {v.downloadGiB} GB</MenuItem>
                                ))}
                            </Select>
                        </Field>
                        <Field label="Context">
                            <Select size="small" value={context} onChange={e => setContext(e.target.value)} disabled={loaded} sx={SELECT_SX}>
                                {(CONTEXTS.some(([v]) => v === context) ? CONTEXTS : [...CONTEXTS, [context, `${Math.round(context / 1024)}K`]]).map(([v, l]) => <MenuItem key={v} value={v}>{l} tokens</MenuItem>)}
                            </Select>
                        </Field>
                        <Field label="KV cache">
                            <Select size="small" value={kv} onChange={e => setKv(e.target.value)} disabled={loaded} sx={SELECT_SX}>
                                {KV_TYPES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
                            </Select>
                        </Field>
                        <Field label="Requests at once">
                            <Select size="small" value={parallel} onChange={e => setParallel(e.target.value)} disabled={loaded} sx={SELECT_SX}>
                                {PARALLEL.map(n => <MenuItem key={n} value={n}>{n === 1 ? '1 (fastest)' : n}</MenuItem>)}
                            </Select>
                        </Field>
                    </div>
                    <div className="mm-toggles mt-3">
                        <ToggleCard
                            title="Context shifting"
                            description="When a chat outgrows the context, drop the oldest messages instead of failing."
                            checked={contextShift} onChange={setContextShift} disabled={loaded}
                        />
                        <ToggleCard
                            title="Compress memory"
                            description="Compress older messages once a chat fills most of the context."
                            checked={compressMemory} onChange={setCompressMemory} disabled={loaded}
                        />
                    </div>
                    {!loaded && strata && !strata.viable && <Alert severity="error" sx={{ mt: 2 }}>{strata.reasons[strata.reasons.length - 1]}</Alert>}
                    {!loaded && strata?.warnings?.map(w => <Alert key={w} severity="warning" sx={{ mt: 2 }}>{w}</Alert>)}
                    {!loaded && (
                        <div className="mt-4 flex justify-end">
                            <Button variant="contained" size="small" disabled={blocked || busy || !isAdmin} onClick={load} sx={{ textTransform: 'none', px: 2.5 }}>
                                {busy ? 'Starting…' : 'Load model'}
                            </Button>
                        </div>
                    )}
                </div>
            </div>
        </ModelsSection>
    );
}
