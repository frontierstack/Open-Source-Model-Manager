import React, { memo } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Grid from '@mui/material/Grid';
import IconButton from '@mui/material/IconButton';
import LinearProgress from '@mui/material/LinearProgress';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { WarningIcon, RestartAltIcon, DeleteIcon, CloudDownloadIcon, CancelIcon } from '../Icons';
import { timeAgo, formatBytes, formatFileSize, formatDuration } from '../shared/modelFiles';
import SectionHeader from '../shared/SectionHeader';

// Interrupted downloads that can be continued (GET /api/downloads/partial).
export const PartialDownloads = memo(function PartialDownloads({ partialDownloads, resumingModel, onResume, onDiscard }) {
    return (
        <Box sx={{ mt: 3, p: 2, borderRadius: 2, border: '1px solid', borderColor: 'warning.main', bgcolor: 'rgba(245, 158, 11, 0.06)' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                <WarningIcon sx={{ fontSize: 18, color: 'warning.main' }} />
                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>
                    Partially downloaded
                </Typography>
                <Chip
                    label={`${partialDownloads.length} incomplete`}
                    size="small"
                    color="warning"
                    variant="outlined"
                    sx={{ height: 20, fontSize: '0.68rem' }}
                />
            </Box>
            <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1.5 }}>
                These models are not complete. Continue one to fetch the rest — an incomplete model will fail to load.
            </Typography>
            {partialDownloads.map(partial => {
                const pct = Math.max(0, Math.min(100, Math.round(partial.percent || 0)));
                const stopped = timeAgo(partial.updatedAt);
                const canResume = partial.resumable !== false;
                const busy = resumingModel === partial.modelName;
                return (
                    <Box
                        key={partial.modelName}
                        sx={{
                            mb: 1, p: 1.5, borderRadius: 1.5,
                            border: '1px solid', borderColor: 'divider',
                            bgcolor: 'var(--bg-tertiary)',
                        }}
                    >
                        <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap' }}>
                            <Box sx={{ flex: 1, minWidth: 200, overflow: 'hidden' }}>
                                <Typography sx={{ fontWeight: 600, fontSize: '0.9rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {partial.modelName}
                                </Typography>
                                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', wordBreak: 'break-all' }}>
                                    {partial.repo}{partial.missingFiles ? ` · ${partial.reason}` : partial.file ? ` · ${partial.file}` : ''}
                                </Typography>
                            </Box>
                            <Box sx={{ display: 'flex', gap: 1, flexShrink: 0 }}>
                                {canResume ? (
                                    <Button
                                        size="small"
                                        variant="contained"
                                        startIcon={busy ? <CircularProgress size={14} /> : <RestartAltIcon sx={{ fontSize: 16 }} />}
                                        onClick={() => onResume(partial.modelName)}
                                        disabled={busy}
                                        sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 2 }}
                                    >
                                        {busy ? 'Starting…' : partial.missingFiles ? 'Get missing files' : `Resume (${pct}%)`}
                                    </Button>
                                ) : (
                                    <Tooltip title="This download can't be continued — it has to be downloaded again from the start. Discard it, then search for the model above.">
                                        <Chip
                                            label="Not resumable"
                                            size="small"
                                            color="warning"
                                            variant="outlined"
                                            sx={{ height: 26 }}
                                        />
                                    </Tooltip>
                                )}
                                <Tooltip title="Discard the partial files">
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        color="error"
                                        startIcon={<DeleteIcon sx={{ fontSize: 16 }} />}
                                        onClick={() => onDiscard(partial.modelName)}
                                        sx={{ textTransform: 'none', borderRadius: 2 }}
                                    >
                                        Discard
                                    </Button>
                                </Tooltip>
                            </Box>
                        </Box>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
                            <LinearProgress
                                variant="determinate"
                                value={pct}
                                color="warning"
                                sx={{ flex: 1, height: 8, borderRadius: 4 }}
                            />
                            <Typography variant="caption" sx={{ color: 'text.secondary', minWidth: 44, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                {pct}%
                            </Typography>
                        </Box>
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 0.75, alignItems: 'center' }}>
                            {partial.totalBytes > 0 && (
                                <Typography variant="caption" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                                    {formatBytes(partial.downloadedBytes)} / {formatBytes(partial.totalBytes)}
                                </Typography>
                            )}
                            {stopped && (
                                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                                    stopped {stopped}
                                </Typography>
                            )}
                            {partial.reason && (
                                <Typography variant="caption" sx={{ color: 'warning.main' }}>
                                    {partial.reason}
                                </Typography>
                            )}
                        </Box>
                    </Box>
                );
            })}
        </Box>
    );
});

export const ActiveDownloads = memo(function ActiveDownloads({ activeDownloads, onCancel }) {
    return (
        <Grid item xs={12}>
            <Card>
                <CardContent>
                    <SectionHeader
                        icon={<CloudDownloadIcon />}
                        title="Active Downloads"
                        subtitle={`${activeDownloads.length} download${activeDownloads.length > 1 ? 's' : ''} in progress`}
                    />
                    <Box sx={{ mt: 2 }}>
                        {activeDownloads.map(download => {
                            const pct = download.progress || 0;
                            const hasTotals = download.overallTotal > 0;
                            const hasSplit = (download.fileTotal || 0) > 1;
                            const speedLabel = download.speed
                                ? `${formatFileSize(download.speed)}/s`
                                : null;
                            const etaLabel = download.eta
                                ? formatDuration(download.eta)
                                : null;
                            const sizeLabel = hasTotals
                                ? `${formatFileSize(download.overallDownloaded)} / ${formatFileSize(download.overallTotal)}`
                                : null;
                            const indeterminate = download.status === 'downloading' && !hasTotals && pct === 0;
                            return (
                            <Box key={download.downloadId} sx={{ mb: 2, p: 2, bgcolor: 'rgba(99, 102, 241, 0.05)', borderRadius: 1, border: '1px solid', borderColor: 'divider' }}>
                                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                                    <Box sx={{ flex: 1, overflow: 'hidden' }}>
                                        <Typography variant="body1" sx={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            {download.modelName || download.ggufRepo}
                                        </Typography>
                                        <Typography variant="caption" color="text.secondary">
                                            {download.ggufFile}
                                        </Typography>
                                    </Box>
                                    {download.status === 'downloading' && (
                                        <IconButton
                                            size="small"
                                            onClick={() => onCancel(download.downloadId)}
                                            sx={{ ml: 1 }}
                                        >
                                            <CancelIcon />
                                        </IconButton>
                                    )}
                                </Box>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                    <LinearProgress
                                        variant={indeterminate ? 'indeterminate' : 'determinate'}
                                        value={pct}
                                        sx={{ flex: 1, height: 8, borderRadius: 4 }}
                                    />
                                    <Typography variant="caption" color="text.secondary" sx={{ minWidth: 44, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                        {pct}%
                                    </Typography>
                                </Box>
                                <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
                                    <Chip
                                        label={download.status}
                                        size="small"
                                        color={download.status === 'downloading' ? 'primary' : download.status === 'completed' ? 'success' : 'warning'}
                                    />
                                    {hasSplit && (
                                        <Chip
                                            label={`Part ${download.fileIndex || 0}/${download.fileTotal}`}
                                            size="small"
                                            variant="outlined"
                                            color="info"
                                        />
                                    )}
                                    {sizeLabel && (
                                        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                                            {sizeLabel}
                                        </Typography>
                                    )}
                                    {speedLabel && download.status === 'downloading' && (
                                        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                                            ↓ {speedLabel}
                                        </Typography>
                                    )}
                                    {etaLabel && download.status === 'downloading' && (
                                        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                                            ETA {etaLabel}
                                        </Typography>
                                    )}
                                </Box>
                            </Box>
                            );
                        })}
                    </Box>
                </CardContent>
            </Card>
        </Grid>
    );
});

// Phone: running and interrupted downloads in one compact list.
export const PhoneDownloads = memo(function PhoneDownloads({ activeDownloads, partialDownloads, resumingModel, onResume, onDiscard, onCancel }) {
    if (!activeDownloads.length && !partialDownloads.length) return null;
    return (
        <section className="disc-dl" aria-label="Downloads">
            {activeDownloads.map((d) => {
                const pct = Math.round(d.progress || 0);
                const running = d.status === 'downloading';
                const known = d.overallTotal > 0 || pct > 0;
                const facts = [
                    d.overallTotal > 0 && `${formatFileSize(d.overallDownloaded)} of ${formatFileSize(d.overallTotal)}`,
                    running && d.speed && `${formatFileSize(d.speed)}/s`,
                    running && d.eta && `${formatDuration(d.eta)} left`,
                    (d.fileTotal || 0) > 1 && `part ${d.fileIndex || 0} of ${d.fileTotal}`,
                ].filter(Boolean).join(' · ');
                return (
                    <div key={d.downloadId} className="disc-dl__item">
                        <div className="disc-dl__row">
                            <div className="disc-dl__text">
                                <div className="disc-dl__name">{d.modelName || d.ggufRepo}</div>
                                <div className="disc-dl__facts">{running ? (facts || 'Starting…') : `${d.status}${facts ? ` · ${facts}` : ''}`}</div>
                            </div>
                            <span className="disc-dl__pct">{known ? `${pct}%` : ''}</span>
                            {running && (
                                <IconButton aria-label={`Cancel download of ${d.modelName || d.ggufRepo}`} onClick={() => onCancel(d.downloadId)}>
                                    <CancelIcon sx={{ fontSize: 20 }} />
                                </IconButton>
                            )}
                        </div>
                        <LinearProgress color="secondary" aria-label="Download progress" variant={running && !known ? 'indeterminate' : 'determinate'} value={pct} sx={{ height: 5, borderRadius: 3 }} />
                    </div>
                );
            })}
            {partialDownloads.map((p) => {
                const pct = Math.max(0, Math.min(100, Math.round(p.percent || 0)));
                const canResume = p.resumable !== false;
                const busy = resumingModel === p.modelName;
                return (
                    <div key={p.modelName} className="disc-dl__item" data-partial="true">
                        <div className="disc-dl__row">
                            <div className="disc-dl__text">
                                <div className="disc-dl__name">{p.modelName}</div>
                                <div className="disc-dl__facts">
                                    {canResume ? `Incomplete, ${pct}% here` : 'Incomplete and cannot be continued: discard it and download again'}
                                    {p.totalBytes > 0 ? ` · ${formatBytes(p.downloadedBytes)} of ${formatBytes(p.totalBytes)}` : ''}
                                    {timeAgo(p.updatedAt) ? ` · stopped ${timeAgo(p.updatedAt)}` : ''}
                                </div>
                            </div>
                        </div>
                        <div className="disc-dl__actions">
                            {canResume && (
                                <Button variant="contained" disabled={busy} startIcon={busy ? <CircularProgress size={14} /> : <RestartAltIcon sx={{ fontSize: 16 }} />} onClick={() => onResume(p.modelName)}>
                                    {busy ? 'Starting…' : p.missingFiles ? 'Get missing files' : 'Resume'}
                                </Button>
                            )}
                            <Button variant="outlined" color="error" startIcon={<DeleteIcon sx={{ fontSize: 16 }} />} onClick={() => onDiscard(p.modelName)}>Discard</Button>
                        </div>
                    </div>
                );
            })}
        </section>
    );
});
