import React, { useEffect } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Grid from '@mui/material/Grid';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { HardDrive as LucideHardDrive, DownloadCloud } from 'lucide-react';
import EnginesCard, { StrataCopyDialog } from './EnginesCard';
import { StorageIcon, RestartAltIcon, PlayArrowIcon, AddIcon, DeleteIcon, WarningIcon, MemoryIcon, RefreshIcon } from './Icons';
import LibraryDownload from './LibraryDownload';
import ModelRolesCard from './ModelRolesCard';
import ModelsSection from './ModelsSection';
import MyModelsPanel from './MyModelsPanel';
import RunningInstancesPanel from './RunningInstancesPanel';
import ask from './shared/ask';
import { formatBytes, extractParameterSize } from './shared/modelFiles';
import LibraryRow from './LibraryRow';
import { useKept } from './shared/useKept';
import { openHfLoadDialog, openLibraryLoadDialog } from './shared/loadState';

// My Models tab: running models, library, Hugging Face cache, engines, routing.
function MyModelsTab({ showSnackbar, liveInstances, imageInstances, models, handleStopInstance, activeDownloads, onOpenDiscover, handleCancelDownload, handleResumeDownload, resumingModel, handleDeleteModel, user, fetchModels, fetchInstances, instances, isMobile }) {
    const [copyStarting, setCopyStarting] = useKept('models.copyStarting', null);
    const [hfCacheEntries, setHfCacheEntries] = useKept('models.hfCacheEntries', []);
    const [hfCacheTotalBytes, setHfCacheTotalBytes] = useKept('models.hfCacheTotalBytes', 0);
    const [hfCacheLoading, setHfCacheLoading] = useKept('models.hfCacheLoading', false);

    const handleRunCopy = (name) => setCopyStarting(name);

    const fetchHfCache = () => {
        setHfCacheLoading(true);
        fetch('/api/models/hf-cache')
            .then(res => res.json())
            .then(data => {
                setHfCacheEntries(data.entries || []);
                setHfCacheTotalBytes(data.totalBytes || 0);
            })
            .catch(() => { /* silent — endpoint may be unavailable on first load */ })
            .finally(() => setHfCacheLoading(false));
    };

    // What is on disk can change with every model status frame.
    const [statusTick] = useKept('models.statusTick', 0);
    useEffect(() => {
        fetchHfCache();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [statusTick]);

    const handleDeleteHfCache = async (entry) => {
        if (!await ask(`Delete cached HF model "${entry.repoId}" (${formatBytes(entry.sizeBytes)})?\n\nNext load will re-download.`)) return;
        fetch(`/api/models/hf-cache/${encodeURIComponent(entry.dirName)}`, { method: 'DELETE' })
            .then(async r => {
                const body = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
                showSnackbar(`Deleted "${entry.repoId}" from HF cache`, 'success');
                fetchHfCache();
            })
            .catch(err => showSnackbar(`Delete failed: ${err.message}`, 'error'));
    };

    const handleReloadHfCache = (entry) => {
        openHfLoadDialog(entry.repoId, 'cached');
    };

    return (
        <MyModelsPanel
            instancesLoaded={liveInstances.length + imageInstances.filter(i => i.status === 'running').length}
            modelsCount={models.filter(m => !m.externalInstance).length}
            diskBytes={models.filter(m => !m.externalInstance).reduce((n, m) => n + (Number(m.fileSize) || 0), 0)}
            hasRunning={liveInstances.length > 0 || imageInstances.length > 0}
            hasHfCache={hfCacheEntries.length > 0}
            isMobile={isMobile}
        >
        <Grid container spacing={isMobile ? 0 : 1.5}>
            {/* Running Instances — Phase 7 Tailwind port */}
            {(liveInstances.length > 0 || imageInstances.length > 0) && (
                <Grid item xs={12}>
                    <RunningInstancesPanel
                        instances={liveInstances}
                        imageInstances={imageInstances}
                        onStop={handleStopInstance}
                        isMobile={isMobile}
                    />
                </Grid>
            )}
            {/* Available Models */}
            <Grid item xs={12}>
                <ModelsSection
                    id="available"
                    icon={LucideHardDrive}
                    title="Library"
                    count={models.filter(m => !m.externalInstance).length}
                    summary={(() => {
                        const n = activeDownloads.filter(d => d.status === 'downloading' || d.status === 'starting').length;
                        const base = models.filter(m => !m.externalInstance).length > 0 ? 'Models downloaded to this server' : 'No models downloaded yet';
                        return n ? `${base} · ${n} downloading now` : base;
                    })()}
                    note={(() => {
                        const own = models.filter(m => !m.externalInstance);
                        const gb = own.reduce((n, m) => n + (Number(m.fileSize) || 0), 0) / 1024 ** 3;
                        return own.length > 0 && `${own.length} model${own.length === 1 ? '' : 's'}${gb ? `, ${gb.toFixed(gb < 100 ? 1 : 0)} GB on disk` : ''}`;
                    })()}
                >
                        {models.filter(m => !m.externalInstance).length === 0 && !activeDownloads.some(d => d.status === 'downloading' || d.status === 'starting') ? (
                            <Box sx={{ textAlign: 'center', py: 6 }}>
                                <StorageIcon sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
                                <Typography variant="body1" sx={{ color: 'text.secondary', mb: 2 }}>
                                    No models downloaded yet
                                </Typography>
                                <Button
                                    variant="outlined"
                                    onClick={onOpenDiscover}
                                >
                                    Browse Models
                                </Button>
                            </Box>
                        ) : (
                            <Grid container spacing={isMobile ? 0 : 2} className={isMobile ? 'mlist' : undefined}>
                                {activeDownloads
                                    .filter(d => (d.status === 'downloading' || d.status === 'starting') && !models.some(m => m.name === d.modelName))
                                    .map(d => (
                                        <Grid item xs={12} sm={6} md={4} key={`dl-${d.downloadId}`} className="lib__dl">
                                            <Card variant="outlined" className="mm-card-downloading">
                                                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                                                    <Typography variant="h6" sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', mb: 0.5 }}>{d.modelName || d.ggufRepo}</Typography>
                                                    <Typography variant="caption" sx={{ color: 'text.secondary' }}>{d.ggufRepo}</Typography>
                                                    <LibraryDownload download={d} onCancel={handleCancelDownload} />
                                                </CardContent>
                                            </Card>
                                        </Grid>
                                    ))}
                                {models.filter((m) => !m.externalInstance).map((model) => {
                                    const paramSize = extractParameterSize(model.name);
                                    // A crashed container stays in modelInstances (status stopped/oom_killed)
                                    // so the UI can show it died — it must still be loadable from here.
                                    const isCrashed = model.instanceStatus === 'stopped' || model.instanceStatus === 'oom_killed' || model.instanceStatus === 'failed';
                                    // Strata serves a model under its own name (folder
                                    // Qwen3.8-Flash-Next-Q2_0 runs as Qwen3.8-Flash-Next).
                                    const engineInstance = liveInstances.find(i => (i.backend === 'strata' || i.backend === 'vllm') && (i.config?.modelFolder ? i.config.modelFolder === model.name : model.name.startsWith(i.name)));
                                    const isRunning = !isCrashed && (model.loadedIn === 'sglang' || model.loadedIn === 'llamacpp' || model.loadedIn === 'image' || !!engineInstance);
                                    // Copies of a single-card Strata model (one per GPU).
                                    const engineCopies = engineInstance ? liveInstances.filter(i => i.backend === engineInstance.backend && (i.name === engineInstance.name || new RegExp(`^${engineInstance.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+$`).test(i.name))).length : 0;
                                    const canCopy = !!(engineInstance && engineInstance.backend === 'strata' && engineInstance.config && engineInstance.config.singleCard && !isCrashed);
                                    const isLoading = model.status.includes('Starting') || model.status.includes('Loading') || model.status.includes('Downloading components');
                                    // Interrupted / truncated download: never let it look healthy.
                                    const ds = model.downloadState || {};
                                    const isIncomplete = model.incomplete === true;
                                    const incompletePct = Number.isFinite(ds.percent) ? Math.round(ds.percent) : null;
                                    // Prefer the download percentage when we have one — it's the
                                    // actionable number; fall back to the integrity verdict.
                                    const hasPct = incompletePct !== null && incompletePct < 100;
                                    const missingFiles = Array.isArray(model.missingFiles) && model.missingFiles.length > 0;
                                    const incompleteLabel = missingFiles ? 'Missing files' : hasPct
                                        ? `Incomplete ${incompletePct}%`
                                        : (model.integrity?.truncated === true ? 'Truncated file' : 'Incomplete');
                                    // A download running right now for this folder.
                                    const trackedDownload = activeDownloads.find(d => d.modelName === model.name && (d.status === 'downloading' || d.status === 'starting'));
                                    // A download the server sees on disk but did not start itself
                                    // (another process writing the folder's .download-state.json).
                                    const manifestDownload = !trackedDownload && ds.status === 'downloading' && Array.isArray(ds.files) ? (() => {
                                        const idx = ds.files.findIndex(f => !f.complete);
                                        const cur = idx >= 0 ? ds.files[idx] : null;
                                        return {
                                            downloadId: `disk-${model.name}`, modelName: model.name, status: 'downloading',
                                            overallDownloaded: ds.downloadedBytes, overallTotal: ds.totalBytes,
                                            fileTotal: ds.files.length, fileIndex: idx >= 0 ? idx + 1 : ds.files.length,
                                            fileName: cur?.name, filePct: cur && cur.expectedBytes ? (cur.downloadedBytes / cur.expectedBytes) * 100 : 0,
                                            startTime: ds.startedAt,
                                        };
                                    })() : null;
                                    const liveDownload = trackedDownload || manifestDownload;
                                    const canResumeModel = isIncomplete && ds.resumable !== false && !liveDownload;
                                    if (isMobile) {
                                        // The list's own contextSize is only a default for models that are not loaded.
                                        const loadedCtx = isRunning ? ((engineInstance || liveInstances.find(i => i.name === model.name))?.config?.contextSize || 0) : 0;
                                        const state = liveDownload ? ['Downloading', 'info']
                                            : isIncomplete ? [incompleteLabel, 'warn']
                                            : isCrashed ? [model.status, 'bad']
                                            : isRunning ? [`Running${engineCopies > 1 ? ` ×${engineCopies}` : ''}`, 'ok']
                                            : isLoading ? [model.status, 'info']
                                            : null;
                                        return (
                                            <LibraryRow
                                                key={model.name}
                                                name={model.name}
                                                state={state}
                                                facts={[
                                                    model.kind === 'image' && 'Image',
                                                    model.quantization,
                                                    paramSize,
                                                    model.fileSize && `${(model.fileSize / 1024 ** 3).toFixed(1)} GB`,
                                                    loadedCtx >= 1024 && `${Math.round(loadedCtx / 1024)}K context`,
                                                ].filter(Boolean)}
                                                action={canResumeModel
                                                    ? { label: missingFiles ? 'Get files' : 'Resume', busy: resumingModel === model.name, run: () => handleResumeDownload(model.name) }
                                                    : (!isRunning && !isLoading && !liveDownload && !isIncomplete)
                                                        ? { label: 'Load', run: () => openLibraryLoadDialog(model.name) }
                                                        : null}
                                                onCopy={canCopy ? () => handleRunCopy(engineInstance.name) : null}
                                                onDelete={() => handleDeleteModel(model.name)}
                                            >
                                                {liveDownload && <LibraryDownload download={liveDownload} onCancel={trackedDownload ? handleCancelDownload : null} />}
                                            </LibraryRow>
                                        );
                                    }
                                    return (
                                        <Grid item xs={12} sm={6} md={4} key={model.name}>
                                            <Card variant="outlined" className={liveDownload ? 'mm-card-downloading' : undefined} sx={{
                                                transition: 'all 0.15s',
                                                '&:hover': {
                                                    borderColor: 'primary.main',
                                                },
                                            }}>
                                                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 1 }}>
                                                        <Typography variant="h6" sx={{
                                                            flex: 1,
                                                            whiteSpace: 'nowrap',
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            mr: 1
                                                        }}>
                                                            {model.name}
                                                        </Typography>
                                                        <Box sx={{ display: 'flex', gap: 0.5 }}>
                                                            {canResumeModel && (
                                                                <Tooltip title={missingFiles ? 'Get missing files' : `Resume this download${incompletePct !== null ? ` (${incompletePct}%)` : ''}`}>
                                                                    <span>
                                                                        <IconButton
                                                                            size="small"
                                                                            onClick={() => handleResumeDownload(model.name)}
                                                                            disabled={resumingModel === model.name}
                                                                            sx={{ color: 'warning.main' }}
                                                                        >
                                                                            {resumingModel === model.name
                                                                                ? <CircularProgress size={16} />
                                                                                : <RestartAltIcon fontSize="small" />}
                                                                        </IconButton>
                                                                    </span>
                                                                </Tooltip>
                                                            )}
                                                            {!isRunning && !isLoading && !liveDownload && (
                                                                <Tooltip title={isIncomplete
                                                                    ? (missingFiles ? 'Some files are missing — get them first' : 'This download is incomplete — resume it from Discover')
                                                                    : 'Load Model'}>
                                                                    <span>
                                                                        <IconButton
                                                                            size="small"
                                                                            onClick={() => openLibraryLoadDialog(model.name)}
                                                                            disabled={isIncomplete}
                                                                            sx={{ color: 'primary.main' }}
                                                                        >
                                                                            <PlayArrowIcon fontSize="small" />
                                                                        </IconButton>
                                                                    </span>
                                                                </Tooltip>
                                                            )}
                                                            {canCopy && (
                                                                <Tooltip title="Run another copy on another GPU (choose its settings)">
                                                                    <span>
                                                                        <IconButton
                                                                            size="small"
                                                                            onClick={() => handleRunCopy(engineInstance.name)}
                                                                            sx={{ color: 'primary.main' }}
                                                                            aria-label="Run another copy"
                                                                        >
                                                                            <AddIcon fontSize="small" />
                                                                        </IconButton>
                                                                    </span>
                                                                </Tooltip>
                                                            )}
                                                            <Tooltip title="Delete Model">
                                                                <IconButton
                                                                    size="small"
                                                                    onClick={() => handleDeleteModel(model.name)}
                                                                    sx={{ color: 'error.main' }}
                                                                >
                                                                    <DeleteIcon fontSize="small" />
                                                                </IconButton>
                                                            </Tooltip>
                                                        </Box>
                                                    </Box>
                                                    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mb: 1 }}>
                                                        {paramSize && (
                                                            <Chip label={paramSize} size="small" color="secondary" />
                                                        )}
                                                        {model.kind === 'image' && (
                                                            <Tooltip title={`Image-generation model (${model.imageFamily || 'diffusion'}). It runs on the Image engine, not on a text engine.`}>
                                                                <Chip label="Image" size="small" color="secondary" />
                                                            </Tooltip>
                                                        )}
                                                        {model.quantization && (
                                                            <Chip
                                                                label={model.quantization}
                                                                size="small"
                                                                color="primary"
                                                                variant="outlined"
                                                            />
                                                        )}
                                                        {model.isThinkingModel && (
                                                            <Tooltip title="Extended reasoning model with chain-of-thought capabilities. May include thinking tokens in responses.">
                                                                <Chip
                                                                    label="Thinking"
                                                                    size="small"
                                                                    color="warning"
                                                                />
                                                            </Tooltip>
                                                        )}
                                                        {liveDownload ? (
                                                            <Chip label="Downloading" size="small" color="primary" variant="outlined" />
                                                        ) : isIncomplete ? (
                                                            <Tooltip title={missingFiles ? `${ds.reason || 'Files are missing'}${ds.resumable === false ? '. Download the build again from Discover' : ''}` : ds.resumable === false
                                                                ? `${model.status} — this download can't be continued; discard it and download again from Discover`
                                                                : `${model.status} — resume it from Discover to finish it`}>
                                                                <Chip
                                                                    icon={<WarningIcon sx={{ fontSize: 14 }} />}
                                                                    label={incompleteLabel}
                                                                    size="small"
                                                                    color="warning"
                                                                    variant="filled"
                                                                />
                                                            </Tooltip>
                                                        ) : (
                                                            <Chip
                                                                label={engineInstance && !isCrashed ? `Running in ${engineInstance.backend === 'strata' ? 'Strata' : 'vLLM'}${engineCopies > 1 ? ` ×${engineCopies}` : ''}` : model.status}
                                                                size="small"
                                                                color={
                                                                    isRunning ? 'success' :
                                                                    isCrashed ? 'error' :
                                                                    isLoading ? 'info' :
                                                                    model.status.includes('Slow') ? 'warning' :
                                                                    'default'
                                                                }
                                                                variant={isRunning ? 'filled' : 'outlined'}
                                                            />
                                                        )}
                                                        {model.port && (
                                                            <Chip
                                                                label={`Port ${model.port}`}
                                                                size="small"
                                                                variant="outlined"
                                                            />
                                                        )}
                                                    </Box>
                                                    <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', fontSize: '0.75rem', color: 'text.secondary' }}>
                                                        {model.fileSize && (
                                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                                                <StorageIcon sx={{ fontSize: 14 }} />
                                                                <Typography variant="caption">{(model.fileSize / 1024 / 1024 / 1024).toFixed(2)} GB</Typography>
                                                            </Box>
                                                        )}
                                                        {model.contextSize && (
                                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                                                <MemoryIcon sx={{ fontSize: 14 }} />
                                                                <Typography variant="caption">
                                                                    {model.contextSize >= 1048576 ? `${(model.contextSize / 1048576).toFixed(0)}M` :
                                                                     model.contextSize >= 1024 ? `${(model.contextSize / 1024).toFixed(0)}K` :
                                                                     model.contextSize} ctx
                                                                </Typography>
                                                            </Box>
                                                        )}
                                                    </Box>
                                                    {liveDownload && (
                                                        <LibraryDownload download={liveDownload} onCancel={trackedDownload ? handleCancelDownload : null} />
                                                    )}
                                                </CardContent>
                                            </Card>
                                        </Grid>
                                    );
                                })}
                            </Grid>
                        )}
                </ModelsSection>
            </Grid>

            {/* Cached HuggingFace Models (sglang HF-repo loads) */}
            {hfCacheEntries.length > 0 && (
                <Grid item xs={12}>
                    <ModelsSection
                        id="hf-cache"
                        icon={DownloadCloud}
                        title="Hugging Face cache"
                        count={hfCacheEntries.length}
                        summary={`${formatBytes(hfCacheTotalBytes)} on disk · loading one again reuses these files instead of downloading`}
                        note={`${formatBytes(hfCacheTotalBytes)} on disk. Loading one again reuses these files.`}
                        defaultOpen={false}
                        actions={
                            <Tooltip title="Refresh the list">
                                <span>
                                    <button type="button" className="mm-icon-btn" onClick={fetchHfCache} disabled={hfCacheLoading} aria-label="Refresh the list">
                                        <RefreshIcon sx={{ fontSize: 16 }} />
                                    </button>
                                </span>
                            </Tooltip>}
                    >
                        <div className="mm-option-list">
                            {hfCacheEntries.map(entry => {
                                const [owner, ...rest] = String(entry.repoId || '').split('/');
                                const repoName = rest.join('/') || owner;
                                return (
                                    <div key={entry.dirName} className="mm-cache-row">
                                        <span className="mm-role-icon"><DownloadCloud size={14} strokeWidth={1.75} /></span>
                                        <div className="min-w-0 flex-1">
                                            <div className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }} title={entry.repoId}>{repoName}</div>
                                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                                                {rest.length > 0 && <span>{owner}</span>}
                                                {rest.length > 0 && <span>·</span>}
                                                <span className="tabular-nums">{formatBytes(entry.sizeBytes)}</span>
                                                {entry.lastModified > 0 && <><span>·</span><span>{new Date(entry.lastModified).toLocaleDateString()}</span></>}
                                            </div>
                                        </div>
                                        <div className="flex flex-shrink-0 items-center gap-1.5">
                                            {entry.loaded
                                                ? <span className="mm-badge mm-badge--ok">Loaded</span>
                                                : (
                                                    <button type="button" className="mm-btn" onClick={() => handleReloadHfCache(entry)}>
                                                        <PlayArrowIcon sx={{ fontSize: 15 }} /> Load
                                                    </button>
                                                )}
                                            <Tooltip title={entry.loaded ? 'Stop the model first' : 'Delete from the cache (frees disk; the next load downloads it again)'}>
                                                <span>
                                                    <button
                                                        type="button"
                                                        className="mm-icon-btn mm-icon-btn--danger"
                                                        disabled={entry.loaded}
                                                        onClick={() => handleDeleteHfCache(entry)}
                                                        aria-label={`Delete ${entry.repoId} from the cache`}
                                                    >
                                                        <DeleteIcon sx={{ fontSize: 16 }} />
                                                    </button>
                                                </span>
                                            </Tooltip>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </ModelsSection>
                </Grid>
            )}

            <Grid item xs={12}>
                <EnginesCard isAdmin={user?.role === 'admin'} showSnackbar={showSnackbar} onChanged={() => { fetchModels(); fetchInstances(); }} />
                <StrataCopyDialog
                    open={!!copyStarting}
                    source={copyStarting}
                    onClose={() => setCopyStarting(null)}
                    onStarted={() => { fetchInstances(); fetchModels(); }}
                    showSnackbar={showSnackbar}
                />
            </Grid>

            {/* Model roles: primary (does the work) / checker (reviews, edits, answers consult_expert) */}
            <Grid item xs={12}>
                <ModelRolesCard instances={instances} isAdmin={user?.role === 'admin'} />
            </Grid>

        </Grid>
        </MyModelsPanel>
    );
}

export default React.memo(MyModelsTab);
