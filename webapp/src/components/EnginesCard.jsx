import React, { useCallback, useEffect, useState } from 'react';
import {
    Typography, Box, Chip, Select, MenuItem, Button, Alert, Tooltip,
    Dialog, DialogTitle, DialogContent, DialogActions, LinearProgress, FormControlLabel, Switch,
    Menu, ListItemIcon, ListItemText, Divider,
} from '@mui/material';
import { Cpu, MoreHorizontal, MoreVertical, History, RotateCcw, Trash2, Layers, Download, PackageX } from 'lucide-react';
import ModelsSection from './ModelsSection';
import ActionSheet from './shared/ActionSheet';
import DialogHead from './shared/DialogHead';
import pollVisible from './shared/pollVisible';
import { usePhone } from './shared/phone';
import useBackClose from './shared/useBackClose';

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
// Formats of a build whose engine has its own list (Mistral 5 Nano).
const KV_LABELS = { bf16: 'bf16 · full precision', q8_0: 'q8_0 · half the memory', q4_0: 'q4_0 · smallest', int8: 'int8 · better quality', k8v4: 'k8v4 · 8-bit keys, 4-bit values', fp16: 'fp16 · full precision' };
const PARALLEL = [1, 2, 3, 4, 6, 8];
const SMALL_BTN = { textTransform: 'none', fontSize: '0.75rem', lineHeight: 1.2, py: 0.5, px: 1.5, minHeight: 0, minWidth: 0, borderRadius: '8px' };
const SELECT_SX = { width: '100%', fontSize: '0.85rem' };

const CONTEXTS = [32, 64, 100, 128, 150, 180, 200, 256].map(k => [k * 1024, `${k}K`]);

// The instance name a Strata size loads as (also what the router plans for).
function instanceNameFor(sizes, key) {
    const v = sizes?.[key];
    return v?.name || 'Qwen3.8-Flash-Next';
}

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
    const isPhone = usePhone();
    useBackClose(open, onClose);
    useEffect(() => {
        if (!open) return undefined;
        setVersion(engine.latest || ''); setForce(!engine.installed); setShowNotes(false); setError('');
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
    const text = engine.installed
        ? (UPGRADE_TEXT[engine.id] || UPGRADE_TEXT.vllm)(engine.version || 'the current version', chosen || engine.latest, engine.running || [])
        : [engine.source === 'build'
            ? `${engine.label} ${chosen || ''} is built on this server (${engine.id === 'llamacpp' ? '20 to 90 minutes' : 'downloads about 30 GB'}), started once to check it works, and installed. Progress appears here.`
            : `${engine.label} ${chosen || ''} is downloaded and checked, then installed.`];
    return (
        <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth fullScreen={isPhone}>
            <DialogHead onClose={onClose} sx={{ pb: 1 }}>{engine.installed ? 'Upgrade' : 'Install'} {engine.label}</DialogHead>
            <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Box className="mm-version" sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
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
                {!isPhone && <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>}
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
function EngineUpgrade({ engine, info, busyEngine, isAdmin, showSnackbar, onChanged, reload, dialogOpen, setDialogOpen, showHistory, setShowHistory }) {
    const [confirmLocal, setConfirmLocal] = useState(false);
    const confirm = dialogOpen ?? confirmLocal;
    const setConfirm = setDialogOpen ?? setConfirmLocal;
    const [busy, setBusy] = useState(false);
    const [showLog, setShowLog] = useState(false);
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
    // Only the one obvious action shows as a button here: an available update.
    // Other versions, rollback and history live in the card's menu.
    const canUpgrade = false;   // the card's action row has the Upgrade button
    const canRollback = false;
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
    if (!canUpgrade && !running && !showResult && !showHistory && !confirm) return null;
    const forced = st?.state === 'succeeded' && st.warning;
    return (
        <Box sx={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            {(canUpgrade || canRollback) && (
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
            {showHistory && !running && history.length === 0 && (
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>No upgrades yet.</Typography>
            )}
            {showHistory && !running && history.length > 0 && (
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
                onStart={async (opts) => {
                    // Installing or upgrading an engine that is off turns it back on.
                    if (engine.enabled === false) await fetch(`/api/engines/${engine.id}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) }).catch(() => {});
                    return post(`/api/engines/${engine.id}/upgrade`, opts).then((j) => { onChanged?.(); return j; });
                }} />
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
    const available = (data.engines || []).filter(e => e.updateAvailable && e.installed && e.enabled !== false);
    const offCount = (data.engines || []).filter(e => e.enabled === false).length;
    const diskTotal = (data.engines || []).reduce((a, e) => a + (e.diskBytes || 0), 0);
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
            <div className="mm-upgrade-bar__text min-w-0 flex-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                {busyEngine
                    ? (upgrades?.all ? `Upgrading every engine with a newer release${busyEngine !== 'all' ? ` · now ${(data.engines.find(e => e.id === busyEngine) || {}).label || busyEngine}` : ''}` : 'An engine upgrade is running')
                    : available.length ? `${available.length} engine update${available.length > 1 ? 's' : ''} available` : 'Every engine that is on is on its latest release'}
                {offCount ? ` · ${offCount} off (no automatic updates)` : ''}
                {diskTotal ? ` · ${fmtBytes(diskTotal)} on disk` : ''}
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
                        One after the other (Strata first), each tested against the version it replaces. Engines that are off are left alone. The current versions keep serving and stay available for rollback.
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

function fmtBytes(n) {
    if (!(n > 0)) return '0 GB';
    const gb = n / 1e9;
    return gb >= 10 ? `${Math.round(gb)} GB` : gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`;
}
const IMAGE_KIND = { current: 'In use', 'test-build': 'Test build', rollback: 'Rollback point', 'other-version': 'Older version' };
const ENGINE_MARK = { llamacpp: 'LC', sglang: 'SG', vllm: 'vL', strata: 'St', image: 'Im' };

function jsonFetch(url, method, body) {
    return fetch(url, {
        method, credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
    }).then(r => r.json().catch(() => ({})).then(j => ({ ok: r.ok, status: r.status, ...j })));
}

// Confirm before removing images: what goes, what it frees, what it means.
function RemoveDialog({ open, scope, engine, onClose, onDone, showSnackbar }) {
    const [busy, setBusy] = useState(false);
    const images = engine.images || [];
    const targets = scope === 'all' ? images.filter(i => !i.inUse) : images.filter(i => !i.current && !i.inUse);
    const kept = new Set(images.filter(i => !targets.includes(i)).map(i => i.id));
    const freed = [...new Map(targets.filter(i => !kept.has(i.id)).map(i => [i.id, i.size])).values()].reduce((a, b) => a + b, 0);
    const running = engine.running || [];
    const blocked = scope === 'all' && running.length > 0;
    const go = () => {
        setBusy(true);
        jsonFetch(`/api/engines/${engine.id}?scope=${scope}`, 'DELETE')
            .then((j) => { showSnackbar?.(j.message || j.error, j.ok ? 'success' : 'error'); onDone?.(); if (j.ok) onClose(); })
            .catch(e => showSnackbar?.(e.message, 'error'))
            .finally(() => setBusy(false));
    };
    return (
        <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ pb: 1 }}>{scope === 'all' ? `Uninstall ${engine.label}?` : `Remove older ${engine.label} versions?`}</DialogTitle>
            <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                {targets.length === 0
                    ? <Typography variant="body2">Nothing to remove.</Typography>
                    : (
                        <ul className="mm-imglist mm-imglist--plain">
                            {targets.map(i => (
                                <li key={i.ref}><span className="mm-imglist__ref">{i.ref}</span><span className="mm-imglist__meta">{IMAGE_KIND[i.kind]} · {fmtBytes(i.size)}</span></li>
                            ))}
                        </ul>
                    )}
                {targets.length > 0 && <Typography variant="body2">Frees up to <b>{fmtBytes(freed)}</b> (less when versions share layers).</Typography>}
                {scope === 'all' ? (
                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                        {engine.label} is also turned off, so update.sh and build.sh will not install it again. Models you downloaded stay on disk.
                        {' '}To bring it back, turn it on and use Install.
                    </Typography>
                ) : (
                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                        The version in use ({engine.version || engine.image}) stays. Without a rollback point, Roll back is no longer offered until the next upgrade.
                    </Typography>
                )}
                {blocked && <Alert severity="warning" sx={{ py: 0 }}>{running.join(', ')} {running.length > 1 ? 'are' : 'is'} running on {engine.label}. Stop {running.length > 1 ? 'them' : 'it'} under Running first.</Alert>}
                {images.some(i => i.inUse && targets.length >= 0 && !i.current) && <Typography variant="caption" sx={{ color: 'text.secondary' }}>Images a running container uses are kept.</Typography>}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
                <Button color="error" variant="contained" disabled={busy || blocked || (scope !== 'all' && targets.length === 0)} onClick={go} sx={{ textTransform: 'none' }}>
                    {busy ? 'Removing…' : scope === 'all' ? 'Uninstall' : `Remove ${targets.length}`}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

// The image-generation engine is built on this server from the webapp's own
// sources and has no upstream release to follow, so its card is simpler:
// install (a build), update when the sources changed, remove.
function ImageEngineCard({ engine, isAdmin, showSnackbar, onChanged }) {
    const [busy, setBusy] = useState(false);
    const [confirmRemove, setConfirmRemove] = useState(false);
    const isPhone = usePhone();
    useBackClose(confirmRemove, () => setConfirmRemove(false));
    const running = engine.running.length;
    const building = !!engine.building;
    useEffect(() => {
        if (!building) return undefined;
        return pollVisible(() => onChanged?.(), 4000);
    }, [building, onChanged]);
    const call = (url, method) => {
        setBusy(true);
        jsonFetch(url, method)
            .then((j) => { showSnackbar?.(j.message || j.error, j.ok ? 'info' : 'error'); onChanged?.(); })
            .catch(e => showSnackbar?.(e.message, 'error'))
            .finally(() => setBusy(false));
    };
    let status;
    if (building) status = <StatusBadge tone="ok">Building…</StatusBadge>;
    else if (!engine.installed) status = <StatusBadge tone="muted">Not installed</StatusBadge>;
    else if (running) status = <StatusBadge tone="ok">Running · {running}</StatusBadge>;
    else status = <StatusBadge>Installed</StatusBadge>;
    const remove = isAdmin && engine.installed && !building && (
        <Tooltip title={running ? 'Stop the running image model first.' : 'Remove the engine from this server. Downloaded models stay.'}>
            <span>
                <Button size="small" variant={isPhone ? 'text' : 'outlined'} disabled={busy || !!running} onClick={() => setConfirmRemove(true)} sx={{ ...SMALL_BTN, px: 0.75 }} aria-label="Remove the image engine">
                    <Trash2 size={isPhone ? 17 : 15} />
                </Button>
            </span>
        </Tooltip>
    );
    return (
        <div className={`mm-ecard ${building ? 'is-busy' : ''}`}>
            <div className="mm-ecard__head">
                <span className="mm-ecard__mark" aria-hidden="true">{ENGINE_MARK.image}</span>
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mm-ecard__title">{engine.label}</span>
                        {status}
                        {engine.needsRebuild && !building && <StatusBadge tone="warn">Update ready</StatusBadge>}
                    </div>
                    <div className="mm-ecard__meta">
                        {engine.installed ? `Diffusers ${engine.version || ''}`.trim() : 'Not on this server'}
                        {engine.diskBytes > 0 && ` · ${fmtBytes(engine.diskBytes)}`}
                        {' · built here'}
                    </div>
                </div>
                {isPhone && remove}
            </div>
            <div className="mm-ecard__summary">{engine.summary}</div>
            <div className="mm-ecard__formats">
                {(engine.families || []).map(f => <span key={f.id} className="mm-ecard__fmt">{f.label}</span>)}
            </div>
            {building && (
                <div>
                    <LinearProgress sx={{ my: 0.5, borderRadius: 1 }} />
                    <div className="truncate text-[0.7rem]" style={{ color: 'var(--text-tertiary)' }}>{(engine.buildLog || []).slice(-1)[0] || 'Starting the build…'}</div>
                </div>
            )}
            {engine.buildError && !building && <Alert severity="error" sx={{ py: 0 }}>The build failed: {engine.buildError}</Alert>}
            <div className="mm-ecard__actions empty:hidden">
                {!isPhone && <div className="flex-1" />}
                {isAdmin && !building && (!engine.installed || engine.needsRebuild) && (
                    <Tooltip title={running ? 'Stop the running image model first.' : engine.installed ? 'Rebuilds the engine from the current sources. Takes seconds unless its libraries changed.' : 'Builds the engine on this server. The first build downloads a few GB of libraries (about 10 minutes).'}>
                        <span>
                            <Button size="small" variant="contained" disabled={busy || !!running} startIcon={<Download size={14} />} onClick={() => call('/api/image/install', 'POST')} sx={SMALL_BTN}>
                                {engine.installed ? 'Update' : 'Install'}
                            </Button>
                        </span>
                    </Tooltip>
                )}
                {!isPhone && remove}
            </div>
            <Dialog open={confirmRemove} onClose={() => setConfirmRemove(false)} maxWidth="xs" fullWidth>
                <DialogTitle sx={{ fontSize: '1rem' }}>Remove the image engine?</DialogTitle>
                <DialogContent>
                    <Typography variant="body2">This frees {fmtBytes(engine.diskBytes)}. Your image models and their downloaded components stay on disk; installing the engine again brings everything back.</Typography>
                </DialogContent>
                <DialogActions>
                    <Button size="small" onClick={() => setConfirmRemove(false)} sx={SMALL_BTN}>Cancel</Button>
                    <Button size="small" color="error" variant="contained" onClick={() => { setConfirmRemove(false); call('/api/image/engine', 'DELETE'); }} sx={SMALL_BTN}>Remove</Button>
                </DialogActions>
            </Dialog>
        </div>
    );
}

function EngineCard({ engine, upgrade, busyEngine, reloadUpgrades, isAdmin, onInstall, showSnackbar, onChanged }) {
    const running = engine.running.length;
    const isPhone = usePhone();
    const [menuAnchor, setMenuAnchor] = useState(null);
    const [menuOpen, setMenuOpen] = useState(false); // phones: the same actions in a sheet
    const [dialogOpen, setDialogOpen] = useState(false);
    const [showHistory, setShowHistory] = useState(false);
    const [showImages, setShowImages] = useState(false);
    const [remove, setRemove] = useState(null);     // 'old' | 'all'
    const [toggling, setToggling] = useState(false);
    const enabled = engine.enabled !== false;
    const upgrading = !!upgrade?.running;
    const otherBusy = busyEngine && busyEngine !== engine.id;
    const images = engine.images || [];
    const olderImages = images.filter(i => !i.current && !i.inUse);
    const st = upgrade?.status;
    const rollbackTo = st?.rollbackVersion || st?.from;

    const toggle = (next) => {
        setToggling(true);
        jsonFetch(`/api/engines/${engine.id}`, 'PUT', { enabled: next })
            .then((j) => { showSnackbar?.(j.message || j.error, j.ok ? 'info' : 'error'); onChanged?.(); })
            .catch(e => showSnackbar?.(e.message, 'error'))
            .finally(() => setToggling(false));
    };
    const install = () => {
        if (engine.source === 'build') { setDialogOpen(true); return; }
        onInstall(engine.id);
    };
    const rollback = () => {
        postJson(`/api/engines/${engine.id}/rollback`).then((j) => { showSnackbar?.(j.message || j.error, j.ok ? 'info' : 'error'); reloadUpgrades(); }).catch(e => showSnackbar?.(e.message, 'error'));
    };
    const actions = [
        {
            icon: Download, label: engine.installed ? 'Choose version…' : 'Install…',
            onClick: () => (engine.installed || engine.source === 'build' ? setDialogOpen(true) : install()),
            disabled: upgrading || !!otherBusy, note: engine.installed ? 'Upgrade, reinstall or move to an older release' : undefined,
        },
        { icon: RotateCcw, label: rollbackTo ? `Roll back to ${rollbackTo}` : 'Roll back', onClick: rollback, disabled: !upgrade?.rollbackAvailable || upgrading || !!busyEngine },
        { icon: History, label: showHistory ? 'Hide upgrade history' : `Upgrade history${upgrade?.history?.length ? ` · ${upgrade.history.length}` : ''}`, onClick: () => setShowHistory(v => !v) },
        { icon: Layers, label: showImages ? 'Hide images' : 'Show images', onClick: () => setShowImages(v => !v), disabled: images.length === 0 },
        {
            icon: Trash2, label: 'Remove older versions', onClick: () => setRemove('old'), divided: true,
            disabled: olderImages.length === 0 || upgrading,
            note: olderImages.length ? `${olderImages.length} image${olderImages.length > 1 ? 's' : ''}, keeps the one in use` : 'Nothing to remove',
        },
        {
            icon: PackageX, label: 'Uninstall…', onClick: () => setRemove('all'), danger: true,
            disabled: images.length === 0 || upgrading, note: running ? 'Stop its models first' : 'Removes every image and turns it off',
        },
    ];

    let status;
    if (!engine.installed) status = <StatusBadge tone="muted">Not installed</StatusBadge>;
    else if (running) status = <StatusBadge tone="ok">Running · {running}</StatusBadge>;
    else status = <StatusBadge>Installed</StatusBadge>;

    return (
        <div className={`mm-ecard ${enabled ? '' : 'is-off'} ${upgrading ? 'is-busy' : ''}`}>
            <div className="mm-ecard__head">
                <span className="mm-ecard__mark" aria-hidden="true">{ENGINE_MARK[engine.id] || engine.label.slice(0, 2)}</span>
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mm-ecard__title">{engine.label}</span>
                        {status}
                        {!enabled && <StatusBadge tone="muted">Off</StatusBadge>}
                    </div>
                    <div className="mm-ecard__meta">
                        {engine.installed ? (engine.version || 'version unknown') : 'Not on this server'}
                        {engine.diskBytes > 0 && ` · ${fmtBytes(engine.diskBytes)}`}
                        {images.length > 1 && ` · ${images.length} images`}
                        {!isPhone && ` · ${engine.source === 'build' ? 'built here' : 'downloaded'}`}
                    </div>
                </div>
                {isAdmin && (
                    <Tooltip title={enabled
                        ? 'On: update.sh keeps it up to date and models can be routed to it. Turn off to freeze it.'
                        : 'Off: update.sh, build.sh and Upgrade all leave it alone, and models are not routed to it automatically.'}>
                        <span><Switch size="small" checked={enabled} disabled={toggling || upgrading} onChange={e => toggle(e.target.checked)} inputProps={{ 'aria-label': `${engine.label} on` }} /></span>
                    </Tooltip>
                )}
                {isPhone && isAdmin && (
                    <button type="button" className="mm-icon-btn" aria-haspopup="dialog" aria-label={`${engine.label} actions`} onClick={() => setMenuOpen(true)}>
                        <MoreVertical size={18} strokeWidth={1.75} />
                    </button>
                )}
            </div>

            <div className="mm-ecard__summary">{engine.summary}</div>
            <div className="mm-ecard__formats">
                {(engine.formats || []).filter(f => f !== 'unknown').map(f => <span key={f} className="mm-ecard__fmt">{f}</span>)}
            </div>

            {isPhone && <ActionSheet open={menuOpen} title={engine.label} onClose={() => setMenuOpen(false)} actions={actions} />}
            {(!isPhone || upgrading || engine.updateAvailable || !engine.installed) && <div className="mm-ecard__actions">
                {!upgrading && engine.updateAvailable && engine.installed && !isAdmin && (
                    <StatusBadge tone="warn">{engine.latest} available</StatusBadge>
                )}
                {!upgrading && engine.updateAvailable && engine.installed && isAdmin && (
                    <Tooltip title={otherBusy ? 'Another engine is upgrading; one at a time.' : enabled ? '' : 'This engine is off, so update.sh will not apply this. You can still upgrade it here.'}>
                        <span>
                            <Button size="small" variant={enabled ? 'contained' : 'outlined'} disabled={!!otherBusy} onClick={() => setDialogOpen(true)} sx={SMALL_BTN}>
                                Upgrade to {engine.latest}
                            </Button>
                        </span>
                    </Tooltip>
                )}
                {upgrading && <StatusBadge tone="ok">Upgrading{upgrade.progress?.value != null ? ` · ${Math.round(upgrade.progress.value * 100)}%` : ''}</StatusBadge>}
                <div className="flex-1" />
                {isAdmin && !engine.installed && !upgrading && (
                    <Tooltip title={otherBusy ? 'An engine upgrade is running; one at a time.' : ''}>
                        <span>
                            <Button size="small" variant="contained" disabled={!!otherBusy} startIcon={<Download size={14} />} onClick={install} sx={SMALL_BTN}>Install</Button>
                        </span>
                    </Tooltip>
                )}
                {!isPhone && isAdmin && (
                    <Tooltip title="More">
                        <span>
                            <Button size="small" variant="outlined" aria-haspopup="menu" onClick={e => setMenuAnchor(e.currentTarget)} sx={{ ...SMALL_BTN, px: 0.75 }} aria-label={`${engine.label} actions`}>
                                <MoreHorizontal size={16} />
                            </Button>
                        </span>
                    </Tooltip>
                )}
                <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
                    {actions.map(({ icon: Icon, label, note, onClick, disabled, danger, divided }) => [
                        divided && <Divider key="divider" />,
                        <MenuItem key={label} dense disabled={disabled} onClick={() => { setMenuAnchor(null); onClick(); }} sx={danger ? { color: '#ef4444' } : undefined}>
                            <ListItemIcon sx={{ minWidth: 30, color: 'inherit' }}><Icon size={15} /></ListItemIcon>
                            <ListItemText primary={label} secondary={note} primaryTypographyProps={{ fontSize: '0.82rem' }} secondaryTypographyProps={{ fontSize: '0.7rem' }} />
                        </MenuItem>,
                    ])}
                </Menu>
            </div>}

            {showImages && images.length > 0 && (
                <ul className="mm-imglist mm-imglist--stack">
                    {images.map(i => (
                        <li key={i.ref}>
                            <span className="mm-imglist__ref" title={i.ref}>{i.ref}</span>
                            <span className="mm-imglist__meta">
                                {IMAGE_KIND[i.kind]}{i.inUse && !i.current ? ' · used by a running container' : ''} · {fmtBytes(i.size)}{i.created ? ` · ${fmtDate(new Date(i.created).toISOString())}` : ''}
                            </span>
                        </li>
                    ))}
                </ul>
            )}

            <div className="empty:hidden">
                <EngineUpgrade engine={engine} info={upgrade} busyEngine={busyEngine} isAdmin={isAdmin} showSnackbar={showSnackbar}
                    onChanged={onChanged} reload={reloadUpgrades} dialogOpen={dialogOpen} setDialogOpen={setDialogOpen}
                    showHistory={showHistory} setShowHistory={setShowHistory} />
            </div>
            {remove && <RemoveDialog open scope={remove} engine={engine} onClose={() => setRemove(null)} onDone={onChanged} showSnackbar={showSnackbar} />}
        </div>
    );
}

function Field({ label, children }) {
    return (
        <label className="mm-field flex min-w-0 flex-col gap-1.5">
            <span className="mm-field__label text-[0.7rem] font-medium" style={{ color: 'var(--text-tertiary)' }}>{label}</span>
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
    const isPhone = usePhone();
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
    // Read once for the section to appear; kept fresh only while it is open.
    const [sectionOpen, setSectionOpen] = useState(false);
    useEffect(() => {
        refresh();
        return sectionOpen ? pollVisible(refresh, 30000) : undefined;
    }, [refresh, sectionOpen]);
    // Upgrade progress for every engine: every 4 s while one runs, else 30 s.
    const [upgrades, setUpgrades] = useState(null);
    const loadUpgrades = useCallback(() => {
        fetch('/api/engines/upgrades', { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null)).then(setUpgrades).catch(() => {});
    }, []);
    const upgrading = !!upgrades?.busy || Object.values(upgrades?.engines || {}).some(u => u.running || u.restorePending || u.pendingReloads?.length);
    useEffect(() => {
        loadUpgrades();
        if (!sectionOpen) return undefined;
        return pollVisible(loadUpgrades, upgrading ? 4000 : 30000);
    }, [loadUpgrades, upgrading, sectionOpen]);
    useEffect(() => {
        fetch('/api/engines/plan', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ modelName: instanceNameFor(data?.flashNextSizes, size), format: 'gguf', size }),
        }).then(r => (r.ok ? r.json() : null)).then(setPlan).catch(() => {});
    }, [size, data?.engines?.find(e => e.id === 'strata')?.running?.length]); // eslint-disable-line react-hooks/exhaustive-deps

    // While a Strata model is loaded, the form shows what it was loaded with.
    const strataRunning = data?.engines?.find(e => e.id === 'strata')?.running || [];
    const loadedNow = strataRunning.length > 0;
    useEffect(() => {
        if (!loadedNow) return;
        fetch('/api/engines/instances', { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null)).then((list) => {
                const cfg = (list || []).find(i => i.backend === 'strata')?.config;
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
    const loadedName = strataEngine?.running?.[0] || null;
    const loaded = !!loadedName;
    const gpusBusy = strata?.requires?.includes('free-gpus');
    const blocked = !strata?.viable || !strata?.installed || gpusBusy || loaded;

    const install = (id) => {
        fetch(`/api/engines/${id}/install`, { method: 'POST', credentials: 'include' })
            .then(r => r.json().then(j => { showSnackbar?.(j.message || j.error, r.ok ? 'info' : 'error'); refresh(); }))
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
            onOpenChange={setSectionOpen}
            icon={Cpu}
            title="Inference engines"
            summary="The engines that run your models. Turn one off to freeze it: update.sh and Upgrade all leave it alone, and models are not routed to it automatically."
            defaultOpen={false}
        >
            <div className="flex flex-col gap-4">
                <UpgradeToolbar data={data} upgrades={upgrades} isAdmin={isAdmin} onRefresh={refresh} reloadUpgrades={loadUpgrades} showSnackbar={showSnackbar} />
                <div className="mm-egrid">
                    {data.engines.map(e => e.kind === 'image' ? <ImageEngineCard key={e.id} engine={e} isAdmin={isAdmin} showSnackbar={showSnackbar} onChanged={refresh} /> : <EngineCard key={e.id} engine={e} upgrade={upgrades?.engines?.[e.id]} busyEngine={upgrades?.busy} reloadUpgrades={loadUpgrades} isAdmin={isAdmin} onInstall={install} showSnackbar={showSnackbar} onChanged={() => { refresh(); loadUpgrades(); }} />)}
                </div>

                {isPhone && <p className="mfoot">Turn an engine off to freeze it: it gets no updates, and models are not sent to it by themselves.</p>}

                <div className="mm-panel">
                    <div className="mb-4 flex flex-wrap items-start justify-between gap-2 phone:mb-0 phone:flex-nowrap">
                        <div>
                            <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Load a model with Strata</div>
                            <div className="mt-0.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                                {loaded ? `${loadedName} is loaded. Stop it under Running to load it again or load another Strata model.` : 'Choose the model and settings, then load. Loading takes about 2–3 minutes.'}
                            </div>
                        </div>
                        {loaded && <StatusBadge tone="ok">Loaded</StatusBadge>}
                    </div>
                    {/* While a model is loaded, phones find these settings under Running */}
                    {!(isPhone && loaded) && <><div className="mm-fields phone:mt-4">
                        <Field label="Model">
                            <Select size="small" value={size} onChange={(e) => { setSize(e.target.value); const d = data.flashNextSizes[e.target.value]?.defaultKv; if (d) setKv(d); }} disabled={loaded} sx={SELECT_SX}>
                                {Object.entries(data.flashNextSizes).map(([k, v]) => (
                                    <MenuItem key={k} value={k}>{v.family === 'qwen4-35b-a3b' ? v.label : `Flash-Next ${v.label}`} · {v.downloadGiB} GB{v.singleCard ? ' · one GPU' : ''}</MenuItem>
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
                    </div></>}
                    {!loaded && strata && !strata.viable && <Alert severity="error" sx={{ mt: 2 }}>{strata.reasons[strata.reasons.length - 1]}</Alert>}
                    {!loaded && strata?.warnings?.map(w => <Alert key={w} severity="warning" sx={{ mt: 2 }}>{w}</Alert>)}
                    {!loaded && (
                        <div className="mt-4 flex justify-end">
                            <Button className="phone:w-full" variant="contained" size={isPhone ? 'medium' : 'small'} disabled={blocked || busy || !isAdmin} onClick={load} sx={{ textTransform: 'none', px: 2.5 }}>
                                {busy ? 'Starting…' : 'Load model'}
                            </Button>
                        </div>
                    )}
                </div>
            </div>
        </ModelsSection>
    );
}

// "Run another copy" of a running single-card Strata model (Library card): the
// same model on another GPU, with its own settings. Starts from the running
// copy's settings; every field can be changed.
export function StrataCopyDialog({ open, source, onClose, onStarted, showSnackbar }) {
    const [engines, setEngines] = useState(null);
    const [cfg, setCfg] = useState(null);
    const [context, setContext] = useState(131072);
    const [kv, setKv] = useState('int8');
    const [parallel, setParallel] = useState(4);
    const [contextShift, setContextShift] = useState(true);
    const [compressMemory, setCompressMemory] = useState(false);
    const [gpu, setGpu] = useState('auto');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (!open || !source) return;
        setError(null); setGpu('auto');
        fetch('/api/engines', { credentials: 'include' }).then(r => (r.ok ? r.json() : null)).then(setEngines).catch(() => {});
        fetch('/api/engines/instances', { credentials: 'include' }).then(r => (r.ok ? r.json() : null)).then((list) => {
            const c = (list || []).find(i => i.name === source)?.config;
            if (!c) return;
            setCfg(c);
            if (c.contextSize) setContext(c.contextSize);
            if (c.kv) setKv(c.kv);
            if (c.parallelSlots) setParallel(c.parallelSlots);
            setContextShift(c.contextShift !== false);
            setCompressMemory(c.compressMemory === true);
        }).catch(() => {});
    }, [open, source]);

    const isPhone = usePhone();
    useBackClose(!!open, () => { if (!busy) onClose(); });

    const sizeInfo = engines && cfg ? Object.values(engines.flashNextSizes || {}).find(v => v.label === cfg.strataSize) : null;
    const needGiB = sizeInfo && sizeInfo.totalGiB ? sizeInfo.totalGiB + 1.5 : null;
    const gpus = (engines?.hardware?.gpus || []).map(g => ({
        index: g.index, name: g.name, freeGiB: (g.memoryFreeMiB || 0) / 1024, pcie: g.pcieWidth,
        fits: needGiB == null || (g.memoryFreeMiB || 0) / 1024 >= needGiB,
    }));
    const anyFits = gpus.length === 0 || gpus.some(g => g.fits);
    const ctxOptions = CONTEXTS.some(([v]) => v === context) ? CONTEXTS : [...CONTEXTS, [context, `${Math.round(context / 1024)}K`]];
    const perSlot = parallel > 1 ? `Each of the ${parallel} requests gets the full ${Math.round(context / 1024)}K.` : 'One request at a time — the fastest single stream.';

    const start = async () => {
        setBusy(true); setError(null);
        try {
            const r = await fetch('/api/engines/strata/load', {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ copyOf: source, context, kv, parallel, contextShift, compressMemory, ...(gpu !== 'auto' ? { gpuDevices: [Number(gpu)] } : {}) }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
            showSnackbar?.(`Starting ${d.name} — ready in about 2 minutes. New requests are balanced across every copy automatically.`, 'success');
            onStarted?.(d);
            onClose();
        } catch (e) { setError(e.message); } finally { setBusy(false); }
    };

    return (
        <Dialog open={!!open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={isPhone}>
            <DialogHead onClose={onClose} disabled={busy} sx={{ pb: 0.5 }}>Run another copy</DialogHead>
            <DialogContent>
                <div className="mb-3 text-xs leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
                    Starts <strong style={{ color: 'var(--text-secondary)' }}>{source}</strong> again on another GPU. Requests are spread across all copies by the router — no setup needed. Settings start from the running copy.
                </div>
                <div className="mm-fields">
                    <Field label="GPU">
                        <Select size="small" value={gpu} onChange={e => setGpu(e.target.value)} sx={SELECT_SX}>
                            <MenuItem value="auto">Automatic (best free card)</MenuItem>
                            {gpus.map(g => (
                                <MenuItem key={g.index} value={String(g.index)} disabled={!g.fits}>
                                    GPU {g.index} · {g.freeGiB.toFixed(1)} GB free{g.pcie ? ` · PCIe x${g.pcie}` : ''}{g.fits ? '' : ' · not enough room'}
                                </MenuItem>
                            ))}
                        </Select>
                    </Field>
                    <Field label="Context per request">
                        <Select size="small" value={context} onChange={e => setContext(e.target.value)} sx={SELECT_SX}>
                            {ctxOptions.map(([v, l]) => <MenuItem key={v} value={v}>{l} tokens</MenuItem>)}
                        </Select>
                    </Field>
                    <Field label="KV cache">
                        <Select size="small" value={kv} onChange={e => setKv(e.target.value)} sx={SELECT_SX}>
                            {KV_TYPES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
                        </Select>
                    </Field>
                    <Field label="Requests at once (agents)">
                        <Select size="small" value={parallel} onChange={e => setParallel(e.target.value)} sx={SELECT_SX}>
                            {PARALLEL.map(n => <MenuItem key={n} value={n}>{n === 1 ? '1 (fastest)' : n}</MenuItem>)}
                        </Select>
                    </Field>
                </div>
                <div className="mt-1.5 text-[0.72rem]" style={{ color: 'var(--text-tertiary)' }}>{perSlot}</div>
                <div className="mm-toggles mt-3">
                    <ToggleCard
                        title="Context shifting"
                        description="When a chat outgrows the context, drop the oldest messages instead of failing."
                        checked={contextShift} onChange={setContextShift}
                    />
                    <ToggleCard
                        title="Conversation compression"
                        description="Compress older messages once a chat fills most of the context."
                        checked={compressMemory} onChange={setCompressMemory}
                    />
                </div>
                {!anyFits && <Alert severity="warning" sx={{ mt: 2 }}>No GPU has about {Math.ceil(needGiB)} GB free for another copy right now.</Alert>}
                {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
                {!isPhone && <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none' }}>Cancel</Button>}
                <Button variant="contained" onClick={start} disabled={busy || !anyFits} sx={{ textTransform: 'none', px: 2.5 }}>
                    {busy ? 'Starting…' : 'Start copy'}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

// Library load dialog: which engine runs the model. `engines` comes from
// GET /api/models/:name/engines; an engine that cannot run it is shown with
// the reason and cannot be picked.
export function EnginePicker({ engines, recommended, value, onChange, disabled }) {
    const isPhone = usePhone();
    if (!engines) return <LinearProgress sx={{ my: 1 }} />;
    const why = (e) => (!e.installed ? 'not installed' : e.off ? 'turned off' : 'can’t run this');
    return (
        <div className="mm-engine-picker">
            <div className="mb-1.5 text-[0.7rem] font-medium" style={{ color: 'var(--text-tertiary)' }}>Inference engine</div>
            <div className="mm-engine-pick" role="radiogroup">
                {engines.map(e => (
                    <Tooltip key={e.id} title={e.viable ? (e.summary || '') : (e.reason || '')} placement="top">
                        <span>
                            <button
                                type="button"
                                role="radio"
                                aria-checked={value === e.id}
                                disabled={disabled || !e.viable}
                                className={`mm-engine-opt${value === e.id ? ' is-on' : ''}`}
                                onClick={() => onChange(e.id)}
                            >
                                <span className="mm-engine-opt__name">{e.label}</span>
                                {e.id === recommended && <span className="mm-engine-opt__badge">Best</span>}
                                {!e.viable && !isPhone && <span className="mm-engine-opt__why">{why(e)}</span>}
                            </button>
                        </span>
                    </Tooltip>
                ))}
            </div>
            {(() => {
                const cur = engines.find(e => e.id === value);
                if (!cur) return null;
                return (
                    <>
                        {cur.summary && <div className="mt-1.5 text-[0.72rem]" style={{ color: 'var(--text-tertiary)' }}>{cur.summary}</div>}
                        {isPhone && engines.some(e => !e.viable) && (
                            <div className="mt-1 text-[0.72rem]" style={{ color: 'var(--text-tertiary)' }}>
                                {engines.filter(e => !e.viable).map(e => `${e.label} ${why(e)}`).join(', ')}.
                            </div>
                        )}
                        {(cur.warnings || []).map(w => <Alert key={w} severity="warning" sx={{ mt: 1, py: 0 }}>{w}</Alert>)}
                    </>
                );
            })()}
        </div>
    );
}

export function defaultEngineForm(option) {
    if (option && option.id === 'image') {
        return { gpus: [], defaultMode: (option.image && option.image.defaultMode) || '' };
    }
    if (option && option.id === 'strata') {
        // maxParallel: what the build's engine answers at once (Mistral 5 Nano: 1).
        return { context: 131072, kv: option.defaultKv || 'int8', parallel: option.singleCard ? Math.min(4, option.maxParallel || 4) : 1, contextShift: true, compressMemory: false, gpu: 'auto' };
    }
    return { maxModelLen: 32768, kvCacheDtype: 'auto', maxRunningRequests: 8, memFractionStatic: 0.88, contextShift: true, compressMemory: false };
}

// Settings for Strata / SGLang in the Library load dialog (llama.cpp keeps
// its own full form).
export function EngineLoadForm({ engine, option, gpus = [], form, setForm }) {
    const set = (k) => (v) => setForm({ ...form, [k]: v });
    if (engine === 'image') {
        const im = (option && option.image) || {};
        const auto = im.placement ? `GPU ${im.placement.devices.join(', ')}` : 'chosen at load';
        return (
            <div className="flex flex-col gap-3">
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    <b>{im.familyLabel || 'Image model'}</b>{im.files && im.files[0] ? ` · ${im.files[0].file} · ${fmtBytes(im.files[0].bytes)}` : ''}
                </div>
                <div className="mm-fields">
                    <Field label="GPUs">
                        <Select size="small" multiple displayEmpty value={form.gpus || []} onChange={e => set('gpus')(e.target.value)}
                            renderValue={(v) => (v.length ? `GPU ${[...v].sort((a, b) => a - b).join(', ')}` : `Automatic (${auto})`)} sx={SELECT_SX}>
                            {gpus.map(g => (
                                <MenuItem key={g.index} value={g.index}>GPU {g.index} · {((g.memoryFreeMiB || 0) / 1024).toFixed(1)} GB free{g.pcieWidth ? ` · PCIe x${g.pcieWidth}` : ''}</MenuItem>
                            ))}
                        </Select>
                    </Field>
                    <Field label="Default speed">
                        <Select size="small" value={form.defaultMode || ''} onChange={e => set('defaultMode')(e.target.value)} sx={SELECT_SX}>
                            {(im.modes || []).map(m => <MenuItem key={m.id} value={m.id}>{m.label}</MenuItem>)}
                        </Select>
                    </Field>
                </div>
                <div className="text-[0.72rem]" style={{ color: 'var(--text-tertiary)' }}>
                    The roomiest card runs the image model itself; its text encoder goes on the other cards. Every speed stays available per request.
                </div>
                {im.missingBytes > 0 && (
                    <Alert severity="info" sx={{ py: 0 }}>
                        This file is the image model only. Its text encoder and VAE ({fmtBytes(im.missingBytes)} from {im.baseRepo}) are downloaded first, once; loading starts by itself when they are in.
                    </Alert>
                )}
            </div>
        );
    }
    if (engine === 'strata') {
        const ctxOptions = CONTEXTS.some(([v]) => v === form.context) ? CONTEXTS : [...CONTEXTS, [form.context, `${Math.round(form.context / 1024)}K`]];
        const kvOptions = option?.kvModes ? option.kvModes.map(v => [v, KV_LABELS[v] || v]) : KV_TYPES;
        return (
            <div className="flex flex-col gap-3">
                {option?.sizeLabel && <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>Strata pack: <b>{option.sizeLabel}</b>{option.singleCard ? (option.maxGpus > 1 ? ` · runs on up to ${option.maxGpus} GPUs` : ' · runs on one GPU (load it again for another copy on another card)') : ' · uses every GPU'}</div>}
                <div className="mm-fields">
                    {option?.singleCard && (
                        <Field label="GPU">
                            <Select size="small" value={form.gpu} onChange={e => set('gpu')(e.target.value)} sx={SELECT_SX}>
                                <MenuItem value="auto">{option?.maxGpus > 1 ? `Automatic (best ${option.maxGpus} free cards)` : 'Automatic (best free card)'}</MenuItem>
                                {gpus.map(g => (
                                    <MenuItem key={g.index} value={String(g.index)}>GPU {g.index} · {((g.memoryFreeMiB || 0) / 1024).toFixed(1)} GB free{g.pcieWidth ? ` · PCIe x${g.pcieWidth}` : ''}</MenuItem>
                                ))}
                            </Select>
                        </Field>
                    )}
                    <Field label={option?.singleCard ? 'Context per request' : 'Context'}>
                        <Select size="small" value={form.context} onChange={e => set('context')(e.target.value)} sx={SELECT_SX}>
                            {ctxOptions.map(([v, l]) => <MenuItem key={v} value={v}>{l} tokens</MenuItem>)}
                        </Select>
                    </Field>
                    <Field label="KV cache">
                        <Select size="small" value={kvOptions.some(([v]) => v === form.kv) ? form.kv : (option?.defaultKv || kvOptions[0][0])} onChange={e => set('kv')(e.target.value)} sx={SELECT_SX}>
                            {kvOptions.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
                        </Select>
                    </Field>
                    <Field label="Requests at once (agents)">
                        <Select size="small" value={option?.maxParallel ? Math.min(form.parallel, option.maxParallel) : form.parallel} onChange={e => set('parallel')(e.target.value)} sx={SELECT_SX}>
                            {PARALLEL.filter(n => !option?.maxParallel || n <= option.maxParallel).map(n => <MenuItem key={n} value={n}>{n === 1 ? (option?.maxParallel === 1 ? '1 (this engine answers one at a time)' : '1 (fastest)') : n}</MenuItem>)}
                        </Select>
                    </Field>
                </div>
                <div className="mm-toggles">
                    <ToggleCard title="Context shifting" description="When a chat outgrows the context, drop the oldest messages instead of failing." checked={form.contextShift} onChange={set('contextShift')} />
                    <ToggleCard title="Conversation compression" description="Compress older messages once a chat fills most of the context." checked={form.compressMemory} onChange={set('compressMemory')} />
                </div>
                {option?.requiresFreeGpus && <Alert severity="warning" sx={{ py: 0 }}>This pack needs the GPUs that other loaded models are using — stop them under Running first.</Alert>}
            </div>
        );
    }
    // SGLang
    return (
        <div className="flex flex-col gap-3">
            <div className="mm-fields">
                <Field label="Context length">
                    <Select size="small" value={form.maxModelLen} onChange={e => set('maxModelLen')(e.target.value)} sx={SELECT_SX}>
                        {[4096, 8192, 16384, 32768, 65536, 131072].map(v => <MenuItem key={v} value={v}>{Math.round(v / 1024)}K tokens</MenuItem>)}
                    </Select>
                </Field>
                <Field label="KV cache">
                    <Select size="small" value={form.kvCacheDtype} onChange={e => set('kvCacheDtype')(e.target.value)} sx={SELECT_SX}>
                        <MenuItem value="auto">auto · model default</MenuItem>
                        <MenuItem value="fp8_e4m3">fp8 · half the memory</MenuItem>
                        <MenuItem value="bf16">bf16 · full precision</MenuItem>
                    </Select>
                </Field>
                <Field label="Requests at once">
                    <Select size="small" value={form.maxRunningRequests} onChange={e => set('maxRunningRequests')(e.target.value)} sx={SELECT_SX}>
                        {[1, 2, 4, 8, 16, 32].map(n => <MenuItem key={n} value={n}>{n}</MenuItem>)}
                    </Select>
                </Field>
                <Field label="GPU memory for the model">
                    <Select size="small" value={form.memFractionStatic} onChange={e => set('memFractionStatic')(e.target.value)} sx={SELECT_SX}>
                        {[0.7, 0.8, 0.85, 0.88, 0.9, 0.92].map(v => <MenuItem key={v} value={v}>{Math.round(v * 100)}%</MenuItem>)}
                    </Select>
                </Field>
            </div>
            <div className="mm-toggles">
                <ToggleCard title="Context shifting" description="When a chat outgrows the context, drop the oldest messages instead of failing." checked={form.contextShift} onChange={set('contextShift')} />
                <ToggleCard title="Conversation compression" description="Compress older messages once a chat fills most of the context." checked={form.compressMemory} onChange={set('compressMemory')} />
            </div>
        </div>
    );
}
