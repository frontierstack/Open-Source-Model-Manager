import React, { memo } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Grid from '@mui/material/Grid';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { RestartAltIcon, CloudDownloadIcon, FavoriteIcon, MemoryIcon, NavigateBeforeIcon, NavigateNextIcon } from '../Icons';
import { formatBytes, extractParameterSize } from '../shared/modelFiles';
import { SIZE_FILTERS } from './filters';

const ITEMS_PER_PAGE = 24;
const ENGINE_LABELS = { llamacpp: 'llama.cpp', sglang: 'SGLang', vllm: 'vLLM', strata: 'Strata' };
const FORMAT_STYLES = {
    gguf:                 { label: 'GGUF',     color: 'rgba(20,184,166,0.3)',  textColor: '#14b8a6', tip: 'llama.cpp + sglang (experimental)' },
    safetensors:          { label: 'safetensors', color: 'var(--border-focus)', textColor: '#818cf8', tip: 'sglang full-precision' },
    awq:                  { label: 'AWQ',      color: 'rgba(34,197,94,0.3)',   textColor: '#22c55e', tip: 'sglang 4-bit, NVIDIA-optimized' },
    gptq:                 { label: 'GPTQ',     color: 'rgba(234,179,8,0.3)',   textColor: '#eab308', tip: 'sglang 4-bit (Marlin kernels)' },
    fp8:                  { label: 'FP8',      color: 'rgba(244,114,182,0.3)', textColor: '#f472b6', tip: 'sglang Hopper/Ada/Blackwell' },
    nvfp4:                { label: 'NVFP4',    color: 'rgba(217,70,239,0.3)',  textColor: '#d946ef', tip: 'sglang Blackwell-only' },
    bnb:                  { label: 'BnB',      color: 'rgba(245,158,11,0.3)',  textColor: '#f59e0b', tip: 'sglang bitsandbytes' },
    'compressed-tensors': { label: 'comp-tensors', color: 'rgba(129,140,248,0.3)', textColor: '#a5b4fc', tip: 'sglang compressed-tensors' },
};

const formatNumber = (num) => {
    if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(0)}k`;
    return num;
};

const contextLabel = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(0)}M` : n >= 1024 ? `${Math.round(n / 1024)}K` : n);

// Use paramSize from API if available, otherwise extract from name
const paramSizeLabel = (model) => (model.paramSize
    ? (model.paramSize >= 1 ? `${model.paramSize}B` : `${(model.paramSize * 1000).toFixed(0)}M`)
    : extractParameterSize(model.id));

// Helper to detect model type tags from model name and HuggingFace tags
const getModelTypeTags = (modelId, tags = []) => {
    const name = modelId.toLowerCase();
    const tagSet = new Set(tags?.map(t => t.toLowerCase()) || []);
    const typeTags = [];

    // Thinking/Reasoning models
    if (name.includes('qwq') || name.includes('deepseek-r1') || name.includes('o1') ||
        name.includes('o3') || name.includes('reasoning') || name.includes('think') ||
        tagSet.has('reasoning') || tagSet.has('thinking')) {
        typeTags.push({ label: 'Thinking', color: 'rgba(251,191,36,0.3)', textColor: '#fbbf24' });
    }

    // Coding models
    if (name.includes('code') || name.includes('coder') || name.includes('starcoder') ||
        name.includes('codellama') || name.includes('deepseek-coder') || name.includes('qwen2.5-coder') ||
        tagSet.has('code') || tagSet.has('coding')) {
        typeTags.push({ label: 'Code', color: 'rgba(34,197,94,0.3)', textColor: '#22c55e' });
    }

    // Chat/Instruct models
    if (name.includes('instruct') || name.includes('chat') || name.includes('-it') ||
        tagSet.has('chat') || tagSet.has('conversational')) {
        typeTags.push({ label: 'Chat', color: 'rgba(59,130,246,0.3)', textColor: '#3b82f6' });
    }

    // Vision/Multimodal models
    if (name.includes('vision') || name.includes('vl') || name.includes('llava') ||
        name.includes('multimodal') || name.includes('minicpm-v') ||
        tagSet.has('vision') || tagSet.has('image-text-to-text')) {
        typeTags.push({ label: 'Vision', color: 'rgba(168,85,247,0.3)', textColor: '#a855f7' });
    }

    // Math models
    if (name.includes('math') || name.includes('mathstral') || tagSet.has('math')) {
        typeTags.push({ label: 'Math', color: 'rgba(239,68,68,0.3)', textColor: '#ef4444' });
    }

    // Embedding models
    if (name.includes('embed') || tagSet.has('embeddings') || tagSet.has('feature-extraction')) {
        typeTags.push({ label: 'Embed', color: 'var(--border-focus)', textColor: '#6366f1' });
    }

    return typeTags;
};

const ResultCard = memo(function ResultCard({ model, size, partialMatch, resumingModel, onSelect, onResume }) {
    const paramSize = paramSizeLabel(model);
    const typeTags = getModelTypeTags(model.id, model.tags);
    return (
        <Grid item xs={12} sm={6} md={4}>
            <Card
                variant="outlined"
                sx={{
                    cursor: 'pointer',
                    position: 'relative',
                    transition: 'transform 0.2s, box-shadow 0.2s',
                    borderColor: 'var(--border-primary)',
                    '&::before': {
                        content: '""',
                        position: 'absolute',
                        inset: -1,
                        borderRadius: 'inherit',
                        padding: '1px',
                        background: 'linear-gradient(135deg, rgba(99,102,241,0) 0%, rgba(99,102,241,0) 100%)',
                        WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                        WebkitMaskComposite: 'xor',
                        maskComposite: 'exclude',
                        transition: 'background 0.3s',
                        pointerEvents: 'none',
                    },
                    '&:hover': {
                        transform: 'translateY(-2px)',
                        boxShadow: '0 4px 20px var(--accent-muted)',
                        borderColor: 'transparent',
                        '&::before': {
                            background: 'linear-gradient(135deg, var(--accent-primary) 0%, var(--accent-secondary) 50%, var(--accent-primary) 100%)',
                        },
                    },
                }}
                onClick={() => onSelect(model.id, model.format)}
            >
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                    {/* Header row: name + param size */}
                    <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1, mb: 0.5 }}>
                        <Typography sx={{
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            fontSize: '0.92rem',
                            lineHeight: 1.3,
                        }}>
                            {model.id.split('/')[1]}
                        </Typography>
                        {paramSize && (
                            <Chip label={paramSize} size="small" sx={{
                                height: 22, fontWeight: 700, fontSize: '0.72rem', flexShrink: 0,
                                bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: 'none',
                            }} />
                        )}
                    </Box>
                    <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1, fontSize: '0.7rem' }}>
                        {model.id.split('/')[0]}
                    </Typography>
                    {partialMatch && (
                        <Box sx={{ mb: 1 }} onClick={(e) => e.stopPropagation()}>
                            <Tooltip title={partialMatch.resumable === false
                                ? `Partially downloaded (${Math.round(partialMatch.percent || 0)}%) but not resumable — discard it in "Partially downloaded" above and download again.`
                                : `Interrupted at ${Math.round(partialMatch.percent || 0)}% — continue where it stopped`}>
                                <span>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        color="warning"
                                        fullWidth
                                        disabled={partialMatch.resumable === false || resumingModel === partialMatch.modelName}
                                        startIcon={resumingModel === partialMatch.modelName
                                            ? <CircularProgress size={13} />
                                            : <RestartAltIcon sx={{ fontSize: 15 }} />}
                                        onClick={() => onResume(partialMatch.modelName)}
                                        sx={{ textTransform: 'none', fontWeight: 600, fontSize: '0.72rem', py: 0.25, borderRadius: 1.5 }}
                                    >
                                        {partialMatch.resumable === false
                                            ? `Incomplete (${Math.round(partialMatch.percent || 0)}%)`
                                            : `Resume (${Math.round(partialMatch.percent || 0)}%)`}
                                    </Button>
                                </span>
                            </Tooltip>
                        </Box>
                    )}
                    {/* Which engines can run it; the ones ready here are highlighted. */}
                    {Array.isArray(model.engines) && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.75, flexWrap: 'wrap' }}>
                            {model.engines.length === 0 ? (
                                <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.66rem' }}>No engine here runs this format</Typography>
                            ) : model.engines.map((id) => {
                                const label = ENGINE_LABELS[id] || id;
                                const ready = Array.isArray(model.readyEngines) ? model.readyEngines.includes(id) : true;
                                return (
                                    <Tooltip key={id} title={ready ? `${label} can run this and is ready here` : `${label} can run this, but it is not installed or is turned off here`} arrow>
                                        <Box component="span" sx={{
                                            display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 0.75, height: 18, borderRadius: 9,
                                            fontSize: '0.62rem', fontWeight: 600,
                                            border: '1px solid', borderColor: ready ? 'var(--border-focus)' : 'var(--border-primary)',
                                            color: ready ? 'var(--accent-primary)' : 'text.secondary',
                                            opacity: ready ? 1 : 0.7,
                                        }}>
                                            <Box component="span" sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: ready ? 'var(--accent-primary)' : 'var(--text-tertiary)' }} />
                                            {label}
                                        </Box>
                                    </Tooltip>
                                );
                            })}
                        </Box>
                    )}
                    {/* Format + Type Tags */}
                    {(() => {
                        const fmt = FORMAT_STYLES[model.format];
                        const hasFormat = !!fmt;
                        const hasTypeTags = typeTags.length > 0;
                        const sizeEntry = size;
                        const showSize = model.format && model.format !== 'gguf';
                        if (!hasFormat && !hasTypeTags && !showSize) return null;
                        return (
                            <Box sx={{ display: 'flex', gap: 0.5, mb: 1, flexWrap: 'wrap' }}>
                                {hasFormat && (
                                    <Tooltip title={fmt.tip} arrow>
                                        <Chip
                                            label={fmt.label}
                                            size="small"
                                            sx={{
                                                height: 18,
                                                fontSize: '0.62rem',
                                                bgcolor: fmt.color,
                                                color: fmt.textColor,
                                                fontWeight: 700,
                                                letterSpacing: 0.3,
                                            }}
                                        />
                                    </Tooltip>
                                )}
                                {showSize && sizeEntry && typeof sizeEntry.totalBytes === 'number' && (() => {
                                    // Estimate runtime VRAM at 8K context: weights + KV cache.
                                    // The +2 GB activation overhead reflects sglang's CUDA workspace,
                                    // NCCL buffers, and forward-pass scratch — empirical, not exact,
                                    // but better than ignoring it. Without this people see "9 GB
                                    // weights" and assume it'll fit on a 16 GB card; in practice
                                    // KV cache often doubles the footprint at non-trivial context.
                                    const ACTIVATION_OVERHEAD = 2 * 1024 * 1024 * 1024;
                                    const weights = sizeEntry.weightBytes || sizeEntry.totalBytes;
                                    const kvPerTok = sizeEntry.kvBytesPerToken;
                                    const kvAt8k = kvPerTok ? kvPerTok * 8192 : null;
                                    const kvAt32k = kvPerTok ? kvPerTok * 32768 : null;
                                    const runtimeAt8k = kvAt8k !== null ? weights + kvAt8k + ACTIVATION_OVERHEAD : null;
                                    const tipLines = [`Repo total: ${formatBytes(sizeEntry.totalBytes)}`];
                                    if (sizeEntry.weightBytes) tipLines.push(`Weights: ${formatBytes(sizeEntry.weightBytes)}`);
                                    if (kvAt8k !== null) tipLines.push(`KV cache @ 8K ctx: ${formatBytes(kvAt8k)}`);
                                    if (kvAt32k !== null) tipLines.push(`KV cache @ 32K ctx: ${formatBytes(kvAt32k)}`);
                                    if (runtimeAt8k !== null) tipLines.push(`Estimated VRAM @ 8K: ~${formatBytes(runtimeAt8k)} (weights + KV + ~2 GB activations)`);
                                    return (
                                        <>
                                            <Tooltip title={tipLines.join(' · ')} arrow>
                                                <Chip
                                                    label={formatBytes(sizeEntry.totalBytes)}
                                                    size="small"
                                                    sx={{
                                                        height: 18,
                                                        fontSize: '0.62rem',
                                                        bgcolor: 'var(--border-primary)',
                                                        color: 'text.primary',
                                                        fontWeight: 700,
                                                        letterSpacing: 0.3,
                                                    }}
                                                />
                                            </Tooltip>
                                            {runtimeAt8k !== null && (
                                                <Tooltip
                                                    title={`Estimated runtime VRAM @ 8K context: ~${formatBytes(runtimeAt8k)}. Scales linearly with max_model_len — at 32K you'd add ${formatBytes(kvAt32k - kvAt8k)} more KV cache.`}
                                                    arrow
                                                >
                                                    <Chip
                                                        label={`~${formatBytes(runtimeAt8k)} VRAM`}
                                                        size="small"
                                                        sx={{
                                                            height: 18,
                                                            fontSize: '0.62rem',
                                                            bgcolor: 'rgba(244,114,182,0.12)',
                                                            color: '#f472b6',
                                                            fontWeight: 700,
                                                            letterSpacing: 0.3,
                                                        }}
                                                    />
                                                </Tooltip>
                                            )}
                                        </>
                                    );
                                })()}
                                {showSize && sizeEntry && sizeEntry.loading && (
                                    <Chip
                                        label="…"
                                        size="small"
                                        sx={{
                                            height: 18,
                                            fontSize: '0.62rem',
                                            bgcolor: 'var(--bg-tertiary)',
                                            color: 'text.secondary',
                                            letterSpacing: 0.3,
                                        }}
                                    />
                                )}
                                {typeTags.map((tag, idx) => (
                                    <Chip
                                        key={idx}
                                        label={tag.label}
                                        size="small"
                                        sx={{
                                            height: 18,
                                            fontSize: '0.62rem',
                                            bgcolor: tag.color,
                                            color: tag.textColor,
                                            fontWeight: 600,
                                            letterSpacing: 0.3,
                                        }}
                                    />
                                ))}
                            </Box>
                        );
                    })()}
                    {/* Stats row */}
                    <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', color: 'text.secondary', fontSize: '0.7rem' }}>
                        <Tooltip title="Downloads" arrow>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
                                <CloudDownloadIcon sx={{ fontSize: 13, opacity: 0.7 }} />
                                <span>{formatNumber(model.downloads)}</span>
                            </Box>
                        </Tooltip>
                        {model.likes > 0 && (
                            <Tooltip title="Likes" arrow>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
                                    <FavoriteIcon sx={{ fontSize: 12, opacity: 0.7 }} />
                                    <span>{formatNumber(model.likes)}</span>
                                </Box>
                            </Tooltip>
                        )}
                        {model.contextLength && (
                            <Tooltip title={model.contextEstimated ? "Estimated context" : "Context window"} arrow>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4, ml: 'auto',
                                    ...(model.contextEstimated && { opacity: 0.6, fontStyle: 'italic' })
                                }}>
                                    <MemoryIcon sx={{ fontSize: 12, opacity: 0.7 }} />
                                    <span>{model.contextLength >= 1048576 ? `${(model.contextLength / 1048576).toFixed(0)}M` :
                                           model.contextLength >= 1024 ? `${Math.round(model.contextLength / 1024)}K` :
                                           model.contextLength} ctx</span>
                                </Box>
                            </Tooltip>
                        )}
                    </Box>
                </CardContent>
            </Card>
        </Grid>
    );
});

// Phone: one tappable row per model, the full name in up to two lines.
const ResultRow = memo(function ResultRow({ model, size, partialMatch, resumingModel, onSelect, onResume }) {
    const paramSize = paramSizeLabel(model);
    const format = FORMAT_STYLES[model.format];
    const ready = !Array.isArray(model.engines) || (model.readyEngines || model.engines).length > 0;
    const pct = Math.round(partialMatch?.percent || 0);
    return (
        <li className="disc-row">
            <button type="button" className="disc-row__main" onClick={() => onSelect(model.id, model.format)}>
                <span className="disc-row__top">
                    <span className="disc-row__name">{model.id.split('/')[1]}</span>
                    {paramSize && <span className="disc-row__size">{paramSize}</span>}
                </span>
                <span className="disc-row__owner">{model.id.split('/')[0]}</span>
                <span className="disc-row__meta">
                    {format && <span style={{ color: format.textColor, fontWeight: 650 }}>{format.label}</span>}
                    {size && typeof size.totalBytes === 'number' && <span>{formatBytes(size.totalBytes)}</span>}
                    {getModelTypeTags(model.id, model.tags).slice(0, 2).map((t) => <span key={t.label}>{t.label}</span>)}
                    {model.contextLength > 0 && <span>{contextLabel(model.contextLength)} context</span>}
                    <span className="disc-row__count"><CloudDownloadIcon sx={{ fontSize: 13 }} /> {formatNumber(model.downloads)}</span>
                    {model.likes > 0 && <span className="disc-row__count"><FavoriteIcon sx={{ fontSize: 12 }} /> {formatNumber(model.likes)}</span>}
                </span>
                {!ready && <span className="disc-row__warn">No engine ready here runs this format</span>}
            </button>
            {partialMatch && partialMatch.resumable !== false && (
                <Button
                    variant="outlined"
                    color="warning"
                    fullWidth
                    disabled={resumingModel === partialMatch.modelName}
                    startIcon={<RestartAltIcon sx={{ fontSize: 16 }} />}
                    onClick={() => onResume(partialMatch.modelName)}
                >
                    Resume download ({pct}%)
                </Button>
            )}
        </li>
    );
});

function SearchResults({ searchResults, searchPage, setSearchPage, searchSortBy, searchSizeFilter, repoSizes, partialDownloads, resumingModel, onSelect, onResume, isMobile }) {
    const totalPages = Math.ceil(searchResults.length / ITEMS_PER_PAGE);
    const startIndex = (searchPage - 1) * ITEMS_PER_PAGE;
    const endIndex = startIndex + ITEMS_PER_PAGE;
    const paginatedResults = searchResults.slice(startIndex, endIndex);
    // An interrupted download of this exact repo -> offer Resume where the
    // user would otherwise start a fresh download.
    const partialFor = (model) => partialDownloads.find(
        pp => (pp.repo || '').toLowerCase() === (model.id || '').toLowerCase()
    );
    const cardProps = (model) => ({
        model,
        size: repoSizes[model.id],
        partialMatch: partialFor(model),
        resumingModel,
        onSelect,
        onResume,
    });

    if (isMobile) {
        const turn = (page) => {
            setSearchPage(page);
            window.scrollTo(0, 0);
        };
        return (
            <section aria-label="Search results">
                <p className="disc-count" role="status">
                    {searchResults.length} model{searchResults.length === 1 ? '' : 's'}{totalPages > 1 ? ` · page ${searchPage} of ${totalPages}` : ''}
                </p>
                <ul className="disc-list">
                    {paginatedResults.map((model) => <ResultRow key={model.id} {...cardProps(model)} />)}
                </ul>
                {totalPages > 1 && (
                    <div className="disc-pages">
                        <Button variant="outlined" disabled={searchPage === 1} onClick={() => turn(searchPage - 1)} startIcon={<NavigateBeforeIcon />}>Previous</Button>
                        <Button variant="outlined" disabled={searchPage === totalPages} onClick={() => turn(searchPage + 1)} endIcon={<NavigateNextIcon />}>Next</Button>
                    </div>
                )}
            </section>
        );
    }

    return (
    <Box sx={{ mt: 3 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                Showing {startIndex + 1}-{Math.min(endIndex, searchResults.length)} of {searchResults.length} models
                {searchSortBy === 'params' && ' (sorted by size)'}
                {searchSizeFilter !== 'all' && ` • ${SIZE_FILTERS[searchSizeFilter].label}`}
            </Typography>
            {totalPages > 1 && (
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    Page {searchPage} of {totalPages}
                </Typography>
            )}
        </Box>
        <Grid container spacing={2}>
            {paginatedResults.map((model) => <ResultCard key={model.id} {...cardProps(model)} />)}
        </Grid>
        {/* Pagination Controls */}
        {totalPages > 1 && (
            <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 2, mt: 3, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
                <Button
                    variant="outlined"
                    size="small"
                    disabled={searchPage === 1}
                    onClick={() => setSearchPage(p => Math.max(1, p - 1))}
                    startIcon={<NavigateBeforeIcon />}
                >
                    Previous
                </Button>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    {/* Page number buttons */}
                    {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                        let pageNum;
                        if (totalPages <= 5) {
                            pageNum = i + 1;
                        } else if (searchPage <= 3) {
                            pageNum = i + 1;
                        } else if (searchPage >= totalPages - 2) {
                            pageNum = totalPages - 4 + i;
                        } else {
                            pageNum = searchPage - 2 + i;
                        }
                        return (
                            <Button
                                key={pageNum}
                                variant={pageNum === searchPage ? 'contained' : 'outlined'}
                                size="small"
                                onClick={() => setSearchPage(pageNum)}
                                sx={{ minWidth: 36, px: 1 }}
                            >
                                {pageNum}
                            </Button>
                        );
                    })}
                </Box>
                <Button
                    variant="outlined"
                    size="small"
                    disabled={searchPage === totalPages}
                    onClick={() => setSearchPage(p => Math.min(totalPages, p + 1))}
                    endIcon={<NavigateNextIcon />}
                >
                    Next
                </Button>
            </Box>
        )}
    </Box>
    );
}

export default memo(SearchResults);
