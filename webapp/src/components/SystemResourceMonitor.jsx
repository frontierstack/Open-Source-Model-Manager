import React, { useMemo } from 'react';
import { Box, Card, CardContent, Typography, LinearProgress, Chip } from '@mui/material';
import MemoryIcon from '@mui/icons-material/Memory';
import BoltIcon from '@mui/icons-material/Bolt';
import DeveloperBoardIcon from '@mui/icons-material/DeveloperBoard';
import SpeedIcon from '@mui/icons-material/Speed';
import { usePhone } from './shared/phone';

/**
 * SystemResourceMonitor
 *
 * Renders a live CPU/RAM/GPU dashboard fed by `system_stats` WebSocket
 * messages. Draws pure-SVG sparklines so the panel stays dependency-free.
 *
 * Props:
 *   current:  the most recent `system_stats` payload (or null)
 *   history:  array of the last N `system_stats` payloads (oldest first)
 */

const SPARKLINE_WIDTH = 220;
const SPARKLINE_HEIGHT = 38;

// Draws a single series. `values` are assumed to be numbers in the 0..100
// range (percentages). We normalize and map to SVG coordinates.
// `color` is any CSS color string — we accept "var(--accent-primary)" so
// the strokes follow the active accent picker.
function Sparkline({ values, color, gradientId, fillOpacity = 0.15, width = SPARKLINE_WIDTH, height = SPARKLINE_HEIGHT }) {
    // Need at least 2 points to draw a line
    if (!values || values.length < 2) {
        return (
            <svg width={width} height={height} style={{ display: 'block' }}>
                <line
                    x1={0} y1={height - 1}
                    x2={width} y2={height - 1}
                    stroke={color}
                    strokeOpacity={0.25}
                    strokeWidth={1}
                    strokeDasharray="3 3"
                />
            </svg>
        );
    }

    // Always scale against 100 (these are percentages) so the y-axis stays
    // comparable between panels. Pin the bottom at 0 so "idle" looks idle.
    const yMax = 100;
    const step = width / (values.length - 1);

    const points = values.map((v, i) => {
        const x = i * step;
        const normalized = Math.max(0, Math.min(yMax, v || 0));
        const y = height - (normalized / yMax) * (height - 2) - 1;
        return [x, y];
    });

    const linePath = points
        .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
        .join(' ');

    const areaPath = `${linePath} L${width},${height} L0,${height} Z`;

    return (
        <svg width={width} height={height} style={{ display: 'block' }}>
            <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity={fillOpacity * 2} />
                    <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
            </defs>
            <path d={areaPath} fill={`url(#${gradientId})`} />
            <path
                d={linePath}
                fill="none"
                stroke={color}
                strokeWidth={1.75}
                strokeLinejoin="round"
                strokeLinecap="round"
            />
        </svg>
    );
}

// Compact stat card: icon + label + current value + bar + sparkline.
// `accent` is a theme-token string (e.g. 'var(--accent-primary)') so the
// chrome follows the active accent picker. `tintBg` is the matching
// 0.12-alpha fill for the icon chip — we can't compose `bg / 0.12` from a
// CSS-var color in a portable way, so callers pass both.
function StatCard({ icon, label, valueText, percent, accent, tintBg, series, sparkId, subline }) {
    return (
        <Box
            sx={{
                flex: '1 1 240px',
                minWidth: 240,
                p: 1.5,
                borderRadius: 1.5,
                border: '1px solid var(--border-primary)',
                bgcolor: 'var(--bg-tertiary)',
                display: 'flex',
                flexDirection: 'column',
                gap: 0.75,
            }}
        >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Box sx={{
                    width: 26, height: 26, borderRadius: 1,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    bgcolor: tintBg, color: accent,
                }}>
                    {icon}
                </Box>
                <Typography variant="caption" sx={{ color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: 0.5, fontSize: '0.7rem' }}>
                    {label}
                </Typography>
                <Typography
                    variant="body2"
                    sx={{ ml: 'auto', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: accent }}
                >
                    {valueText}
                </Typography>
            </Box>
            <LinearProgress
                variant="determinate"
                value={Math.max(0, Math.min(100, percent || 0))}
                sx={{
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: 'var(--bg-hover)',
                    '& .MuiLinearProgress-bar': { backgroundColor: accent, borderRadius: 2 },
                }}
            />
            <Sparkline values={series} color={accent} gradientId={sparkId} />
            {subline && (
                <Typography variant="caption" sx={{ color: 'var(--text-secondary)', fontSize: '0.68rem', fontVariantNumeric: 'tabular-nums' }}>
                    {subline}
                </Typography>
            )}
        </Box>
    );
}

// Phone: one line per CPU, RAM and GPU, all of them in view at once.
function PhoneRow({ id, label, value, series, subline }) {
    return (
        <li className="mlist__static mres">
            <span className="mlist__name">{label}</span>
            <Sparkline values={series} color="var(--accent-hover, var(--accent-primary))" gradientId={`srm-row-${id}`} width={76} height={24} />
            <b>{value}</b>
            {subline && <span className="mlist__facts">{subline}</span>}
        </li>
    );
}

function PhoneMonitor({ cpu, mem, gpus, gpuError, models, cpuSeries, memSeries, gpuSeriesByIndex }) {
    const pct = (v) => (v != null ? `${Math.round(v)}%` : '—');
    return (
        <div>
            <ul className="mlist">
                <PhoneRow id="cpu" label="CPU" value={pct(cpu?.percent)} series={cpuSeries} subline={cpu ? `${cpu.cores} cores` : 'Waiting for data…'} />
                <PhoneRow id="ram" label="RAM" value={pct(mem?.percent)} series={memSeries} subline={mem ? `${formatBytes(mem.usedBytes)} of ${formatBytes(mem.totalBytes)}` : null} />
                {gpus.map((gpu) => (
                    <PhoneRow
                        key={gpu.index}
                        id={`gpu-${gpu.index}`}
                        label={`GPU ${gpu.index}`}
                        value={pct(gpu.utilizationPct)}
                        series={gpuSeriesByIndex.get(gpu.index)?.util || []}
                        subline={gpu.utilizationPct == null ? 'Live metrics unavailable' : [
                            `${(gpu.vramUsedMb / 1024).toFixed(1)} of ${(gpu.vramTotalMb / 1024).toFixed(1)} GB`,
                            gpu.temperatureC != null && `${gpu.temperatureC}°C`,
                            gpu.powerW != null && `${gpu.powerW.toFixed(0)} W`,
                        ].filter(Boolean).join(' · ')}
                    />
                ))}
            </ul>
            {gpuError && <p className="mnote mt-3" data-tone="warn">{gpuError}</p>}
            {!gpuError && cpu && gpus.length === 0 && <p className="mfoot">No NVIDIA GPU found.</p>}
            {gpus.length > 0 && <p className="mfoot">{[...new Set(gpus.map((g) => g.name))].join(', ')}</p>}
            {models.length > 0 && (
                <>
                    <h2 className="mhead">Loaded models</h2>
                    <ul className="mlist">
                        {models.map((m) => (
                            <li key={m.name} className="mlist__static">
                                <span className="mlist__text">
                                    <span className="mlist__name">{m.name}</span>
                                    <span className="mlist__facts">
                                        <span data-tone={m.status === 'running' ? 'ok' : undefined}>{m.status}</span>
                                        <span>{m.backend}</span>
                                        <span>{m.contextSize ? `${Math.round(m.contextSize / 1024)}K context` : 'context unknown'}</span>
                                        <span>port {m.port}</span>
                                    </span>
                                </span>
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </div>
    );
}

function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return '—';
    const gb = bytes / (1024 ** 3);
    if (gb >= 1) return `${gb.toFixed(1)} GB`;
    const mb = bytes / (1024 ** 2);
    return `${mb.toFixed(0)} MB`;
}

function SystemResourceMonitor({ current, history }) {
    // Derive series arrays once per render
    const { cpuSeries, memSeries, gpuSeriesByIndex } = useMemo(() => {
        const cpuSeries = [];
        const memSeries = [];
        const gpuSeriesByIndex = new Map();

        for (const sample of history) {
            if (sample?.cpu?.percent != null) cpuSeries.push(sample.cpu.percent);
            if (sample?.memory?.percent != null) memSeries.push(sample.memory.percent);
            if (Array.isArray(sample?.gpus)) {
                for (const gpu of sample.gpus) {
                    if (!gpuSeriesByIndex.has(gpu.index)) {
                        gpuSeriesByIndex.set(gpu.index, { util: [], vram: [] });
                    }
                    gpuSeriesByIndex.get(gpu.index).util.push(gpu.utilizationPct || 0);
                    gpuSeriesByIndex.get(gpu.index).vram.push(gpu.vramUsedPct || 0);
                }
            }
        }

        return { cpuSeries, memSeries, gpuSeriesByIndex };
    }, [history]);

    const hasData = !!current;
    const cpu = current?.cpu;
    const mem = current?.memory;
    const gpus = current?.gpus || [];
    const gpuError = current?.gpuError || null;
    const models = current?.models || [];
    if (usePhone()) return <PhoneMonitor {...{ cpu, mem, gpus, gpuError, models, cpuSeries, memSeries, gpuSeriesByIndex }} />;

    // All cards share the active accent so the panel responds to the
    // user's accent picker. Hue separation between CPU/RAM/GPU is gone —
    // labels carry the meaning and shipping three different hardcoded
    // hues fought every theme.
    const accent = 'var(--accent-primary)';
    const tintBg = 'var(--accent-muted)';

    return (
        <Card sx={{ flexShrink: 0, bgcolor: 'var(--surface-primary)', border: '1px solid var(--border-primary)' }}>
            <CardContent sx={{ p: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5, flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
                    <Box sx={{ width: 36, height: 36, borderRadius: '8px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'var(--accent-muted)', flexShrink: 0 }}>
                        <SpeedIcon sx={{ fontSize: 20, color: 'var(--accent-primary)' }} />
                    </Box>
                    <Box sx={{ minWidth: 0, flex: { xs: '1 1 200px', sm: '0 1 auto' } }}>
                        <Typography sx={{ fontWeight: 600, fontSize: '1rem', color: 'var(--text-primary)' }}>System Resources</Typography>
                        <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>
                            Live CPU, RAM and GPU usage — updated every 3s
                        </Typography>
                    </Box>
                    {!hasData && (
                        <Chip
                            label="Waiting for data..."
                            size="small"
                            sx={{
                                ml: { xs: '48px', sm: 'auto' }, fontSize: '0.7rem',
                                bgcolor: 'var(--bg-hover)',
                                color: 'var(--text-secondary)',
                                border: '1px solid var(--border-primary)',
                            }}
                        />
                    )}
                    {hasData && models.length > 0 && (
                        <Chip
                            label={`${models.length} model${models.length === 1 ? '' : 's'} loaded`}
                            size="small"
                            sx={{
                                ml: { xs: '48px', sm: 'auto' }, fontSize: '0.7rem',
                                bgcolor: 'transparent',
                                color: 'var(--accent-primary)',
                                border: '1px solid var(--accent-muted)',
                            }}
                        />
                    )}
                </Box>

                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5 }}>
                    {/* CPU */}
                    <StatCard
                        icon={<DeveloperBoardIcon sx={{ fontSize: 16 }} />}
                        label="CPU"
                        valueText={cpu?.percent != null ? `${cpu.percent.toFixed(0)}%` : '—'}
                        percent={cpu?.percent}
                        accent={accent}
                        tintBg={tintBg}
                        series={cpuSeries}
                        sparkId="srm-spark-cpu"
                        subline={cpu ? `${cpu.cores} cores` : null}
                    />

                    {/* RAM */}
                    <StatCard
                        icon={<MemoryIcon sx={{ fontSize: 16 }} />}
                        label="RAM"
                        valueText={mem?.percent != null ? `${mem.percent.toFixed(0)}%` : '—'}
                        percent={mem?.percent}
                        accent={accent}
                        tintBg={tintBg}
                        series={memSeries}
                        sparkId="srm-spark-ram"
                        subline={
                            mem
                                ? `${formatBytes(mem.usedBytes)} / ${formatBytes(mem.totalBytes)}`
                                : null
                        }
                    />

                    {/* Per-GPU cards */}
                    {gpus.map((gpu) => {
                        const seriesPair = gpuSeriesByIndex.get(gpu.index);
                        // Degraded mode: nvidia-smi is wedged but we
                        // enumerated the card via /proc. Live metrics
                        // are null until NVML recovers.
                        const degraded = gpu.utilizationPct == null;
                        const valueText = degraded ? '—' : `${gpu.utilizationPct}%`;
                        let subline;
                        if (degraded) {
                            subline = 'Live metrics unavailable — see banner below';
                        } else {
                            const parts = [
                                `VRAM ${(gpu.vramUsedMb / 1024).toFixed(1)} / ${(gpu.vramTotalMb / 1024).toFixed(1)} GB (${gpu.vramUsedPct}%)`,
                            ];
                            if (gpu.temperatureC != null) parts.push(`${gpu.temperatureC}°C`);
                            if (gpu.powerW != null) parts.push(`${gpu.powerW.toFixed(0)}W`);
                            subline = parts.join('  ·  ');
                        }
                        return (
                            <StatCard
                                key={`gpu-${gpu.index}`}
                                icon={<BoltIcon sx={{ fontSize: 16 }} />}
                                label={`GPU ${gpu.index} · ${gpu.name}`}
                                valueText={valueText}
                                percent={degraded ? 0 : gpu.utilizationPct}
                                accent={accent}
                                tintBg={tintBg}
                                series={seriesPair?.util || []}
                                sparkId={`srm-spark-gpu-${gpu.index}`}
                                subline={subline}
                            />
                        );
                    })}

                    {/* GPU error indicator — shown when nvidia-smi fails */}
                    {hasData && gpus.length === 0 && (
                        <Box
                            sx={{
                                flex: '1 1 240px',
                                minWidth: 240,
                                p: 1.5,
                                borderRadius: 1.5,
                                border: '1px solid var(--border-primary)',
                                bgcolor: 'var(--bg-tertiary)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 0.75,
                            }}
                        >
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                <Box sx={{
                                    width: 26, height: 26, borderRadius: 1,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    bgcolor: 'var(--bg-hover)',
                                    color: 'var(--text-tertiary)',
                                }}>
                                    <BoltIcon sx={{ fontSize: 16 }} />
                                </Box>
                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: 0.5, fontSize: '0.7rem' }}>
                                    GPU
                                </Typography>
                                <Typography
                                    variant="body2"
                                    sx={{ ml: 'auto', fontWeight: 600, color: 'var(--text-tertiary)' }}
                                >
                                    {gpuError ? 'Unavailable' : 'Not detected'}
                                </Typography>
                            </Box>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)', fontSize: '0.68rem', lineHeight: 1.4 }}>
                                {gpuError || 'No NVIDIA GPU found. GPU monitoring requires nvidia-smi inside the container.'}
                            </Typography>
                        </Box>
                    )}
                </Box>

                {/* Degraded-mode banner: GPUs enumerated via /proc but
                    nvidia-smi (NVML) is wedged, so live metrics are stale.
                    Surfaces the recovery hint without taking a card slot. */}
                {hasData && gpuError && gpus.length > 0 && gpus.some(g => g.utilizationPct == null) && (
                    <Box
                        sx={{
                            mt: 1.5,
                            p: 1.25,
                            borderRadius: 1.5,
                            border: '1px solid var(--border-primary)',
                            bgcolor: 'var(--bg-tertiary)',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 1,
                        }}
                    >
                        <BoltIcon sx={{ fontSize: 18, color: 'var(--text-tertiary)', mt: 0.25 }} />
                        <Box sx={{ minWidth: 0 }}>
                            <Typography
                                variant="caption"
                                sx={{
                                    color: 'var(--text-secondary)',
                                    textTransform: 'uppercase',
                                    letterSpacing: 0.5,
                                    fontSize: '0.7rem',
                                    fontWeight: 600,
                                }}
                            >
                                GPU monitoring degraded
                            </Typography>
                            <Typography
                                variant="caption"
                                component="div"
                                sx={{
                                    color: 'var(--text-secondary)',
                                    fontSize: '0.7rem',
                                    lineHeight: 1.5,
                                    mt: 0.25,
                                }}
                            >
                                {gpuError}
                            </Typography>
                        </Box>
                    </Box>
                )}

                {/* Models summary row */}
                {models.length > 0 && (
                    <Box sx={{ mt: 1.5, display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                        {models.map((m) => (
                            <Chip
                                key={m.name}
                                size="small"
                                label={
                                    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
                                        <Box component="span" sx={{
                                            width: 7, height: 7, borderRadius: '50%',
                                            bgcolor: m.status === 'running' ? 'var(--accent-primary)'
                                                : m.status === 'loading' ? 'var(--accent-hover)'
                                                : 'var(--text-muted)',
                                        }} />
                                        {m.name}
                                        <Box component="span" sx={{ color: 'var(--text-secondary)', ml: 0.5 }}>
                                            · {m.backend} · {m.contextSize ?? '—'} ctx · :{m.port}
                                        </Box>
                                    </Box>
                                }
                                sx={{
                                    fontSize: '0.7rem',
                                    height: 22,
                                    bgcolor: 'var(--bg-hover)',
                                    color: 'var(--text-primary)',
                                    border: '1px solid var(--border-primary)',
                                }}
                            />
                        ))}
                    </Box>
                )}
            </CardContent>
        </Card>
    );
}

export default SystemResourceMonitor;
