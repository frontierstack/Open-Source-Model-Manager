import React, { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Drawer from '@mui/material/Drawer';
import Grid from '@mui/material/Grid';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import LinearProgress from '@mui/material/LinearProgress';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { SearchIcon, WarningIcon, RestartAltIcon, DeleteIcon, CloudDownloadIcon, FavoriteIcon, MemoryIcon, NavigateBeforeIcon, NavigateNextIcon, ClearIcon, CheckCircleIcon, CancelIcon } from './Icons';
import { timeAgo, formatBytes, extractParameterSize, classifyGgufFile, isSplitFile, getSplitInfo, formatFileSize, formatDuration } from './shared/modelFiles';
import SectionHeader from './shared/SectionHeader';
import { useKept } from './shared/useKept';
import { openHfLoadDialog, setGpuInventory, setHfLoadConfig } from './shared/loadState';

// Discover tab: Hugging Face search, results, the file picker and running downloads.
function DiscoverPanel({ showSnackbar, partialDownloads, resumingModel, handleResumeDownload, handleDiscardPartial, activeDownloads, handleCancelDownload }) {
    const [searchQuery, setSearchQuery] = useKept('discover.searchQuery', '');
    const [searchResults, setSearchResults] = useKept('discover.searchResults', []);
    const [searching, setSearching] = useKept('discover.searching', false);
    // repoId -> { totalBytes, weightBytes, loading?, error? }. Populated lazily
    // after a search returns by hydrateRepoSizes() — non-GGUF results have no
    // file picker, so without this the user wouldn't see download size.
    const [repoSizes, setRepoSizes] = useKept('discover.repoSizes', {});
    const [selectedModelFiles, setSelectedModelFiles] = useKept('discover.selectedModelFiles', []);
    const [ggufRepo, setGgufRepo] = useKept('discover.ggufRepo', '');
    const [ggufFile, setGgufFile] = useKept('discover.ggufFile', '');
    const [fileFilter, setFileFilter] = useKept('discover.fileFilter', 'all'); // 'all', 'single', 'split'
    const [searchSortBy, setSearchSortBy] = useKept('discover.searchSortBy', 'downloads'); // 'downloads', 'likes', 'params', 'trending', 'newest'
    const [searchSizeFilter, setSearchSizeFilter] = useKept('discover.searchSizeFilter', 'all'); // 'all', 'small', 'medium', 'large', 'xlarge'
    const [searchFormat, setSearchFormat] = useKept('discover.searchFormat', 'gguf'); // 'gguf', 'safetensors', 'awq', 'gptq', 'fp8', 'nvfp4', 'bnb', 'any'
    // Discover: only show models an engine can run ('any', 'ready' = an engine
    // installed here and turned on, or one engine id).
    const [searchEngine, setSearchEngine] = useKept('discover.searchEngine', () => {
        try { return localStorage.getItem('discoverEngine') || 'any'; } catch (_) { return 'any'; }
    });
    const [discoverEngines, setDiscoverEngines] = useKept('discover.discoverEngines', null);
    const [searchPage, setSearchPage] = useKept('discover.searchPage', 1);
    const [loading, setLoading] = useState(false);
    const ITEMS_PER_PAGE = 24;

    const SIZE_FILTERS = {
        all: { min: null, max: null, label: 'All Sizes' },
        small: { min: 0, max: 3.5, label: '≤3B' },
        medium: { min: 3.5, max: 14, label: '7B-13B' },
        large: { min: 14, max: 40, label: '14B-40B' },
        xlarge: { min: 40, max: null, label: '40B+' }
    };

    // Formats each engine runs (the Format chips an engine filter leaves on).
    const ENGINE_SEARCH_FORMATS = {
        llamacpp: ['gguf'],
        sglang: ['safetensors', 'awq', 'gptq', 'fp8', 'nvfp4', 'bnb', 'any'],
        vllm: ['safetensors', 'awq', 'gptq', 'fp8', 'nvfp4', 'bnb', 'any'],
        strata: ['gguf', 'any'],
    };
    const ENGINE_SEARCH_DEFAULT_FORMAT = { llamacpp: 'gguf', sglang: 'safetensors', vllm: 'safetensors', strata: 'any' };
    const pickSearchEngine = (value) => {
        setSearchEngine(value);
        try { localStorage.setItem('discoverEngine', value); } catch (_) { /* storage off */ }
        const allowed = ENGINE_SEARCH_FORMATS[value];
        // Strata's own .strata repos carry no GGUF tag: search every format.
        if (value === 'strata' || (allowed && !allowed.includes(searchFormat))) setSearchFormat(ENGINE_SEARCH_DEFAULT_FORMAT[value]);
    };

    // HuggingFace handlers
    const handleSearch = () => {
        setSearching(true);
        setSearchPage(1); // Reset to first page on new search

        // Build query params
        const params = new URLSearchParams();
        if (searchQuery.trim()) {
            params.append('query', searchQuery);
        }
        params.append('sortBy', searchSortBy);
        params.append('format', searchFormat);
        if (searchEngine && searchEngine !== 'any') params.append('engine', searchEngine);

        // Add size filter if not 'all'
        const sizeFilter = SIZE_FILTERS[searchSizeFilter];
        if (sizeFilter.min !== null) {
            params.append('minSize', sizeFilter.min);
        }
        if (sizeFilter.max !== null) {
            params.append('maxSize', sizeFilter.max);
        }

        fetch(`/api/huggingface/search?${params.toString()}`, {
        })
            .then(res => res.json())
            .then(data => {
                if (!Array.isArray(data)) throw new Error(data?.error || 'unexpected answer from the server');
                setSearchResults(data);
                setSearching(false);
                setRepoSizes({});
                // Non-GGUF formats have no per-file picker — hydrate repo
                // size in the background so the user can see how big the
                // download will be before clicking Load.
                const targets = data.filter(m => m.format && m.format !== 'gguf');
                if (targets.length > 0) hydrateRepoSizes(targets.map(m => m.id));
            })
            .catch(error => {
                showSnackbar(`Search failed: ${error.message}`, 'error');
                setSearching(false);
            });
    };

    // Engine filter: what is installed / on here, for the chips. Refetched
    // when Discover opens so a change on My Models shows up.
    useEffect(() => {
        fetch('/api/engines').then(r => (r.ok ? r.json() : null))
            .then(j => { if (j?.engines) setDiscoverEngines(j.engines); }).catch(() => {});
    }, [setDiscoverEngines]);
    // Back to page 1 when a sort or filter changes.
    const filtersMounted = useRef(false);
    useEffect(() => {
        if (!filtersMounted.current) { filtersMounted.current = true; return; }
        setSearchPage(1);
    }, [searchSortBy, searchSizeFilter, searchFormat, searchEngine, setSearchPage]);
    // A new engine filter re-runs a search that already has results.
    const engineFilterMounted = useRef(false);
    useEffect(() => {
        if (!engineFilterMounted.current) { engineFilterMounted.current = true; return; }
        if (searchResults.length > 0 && !searching) handleSearch();
    }, [searchEngine]); // eslint-disable-line react-hooks/exhaustive-deps

    // Fetch repo size for each id with a small concurrency cap so we don't
    // open 100 sockets to huggingface.co when a search returns 100 results.
    const hydrateRepoSizes = async (repoIds) => {
        const CONCURRENCY = 6;
        const queue = [...repoIds];
        setRepoSizes(prev => {
            const next = { ...prev };
            for (const id of repoIds) if (!next[id]) next[id] = { loading: true };
            return next;
        });
        const worker = async () => {
            while (queue.length > 0) {
                const id = queue.shift();
                if (!id) return;
                try {
                    const res = await fetch(`/api/huggingface/repo-size/${id}`);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    setRepoSizes(prev => ({
                        ...prev,
                        [id]: { totalBytes: data.totalBytes, weightBytes: data.weightBytes }
                    }));
                } catch (err) {
                    setRepoSizes(prev => ({ ...prev, [id]: { error: err.message } }));
                }
            }
        };
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    };

    const handleSelectModel = (modelId, modelFormat) => {
        // Non-GGUF formats (safetensors / AWQ / GPTQ / FP8 / NVFP4 / BnB)
        // are loaded by sglang directly from the HF repo id — there's no
        // single-file pull step. Open a dedicated load dialog so the user
        // can set max-model-len / GPU mem / tensor-parallel before launch.
        if (modelFormat && modelFormat !== 'gguf' && modelFormat !== 'unknown') {
            // Prefill tensorParallelSize with the detected GPU count so sglang
            // fans across every GPU by default. Falls back to whatever the
            // dialog already had if /api/system/resources is unreachable.
            fetch('/api/system/resources').then(r => r.json()).then(d => {
                const gpus = d?.gpu?.count || d?.gpus?.length || 1;
                setGpuInventory(Array.isArray(d?.gpu?.gpus) ? d.gpu.gpus : []);
                setHfLoadConfig(c => ({ ...c, tensorParallelSize: gpus, gpuDevices: [] }));
            }).catch(() => {});
            openHfLoadDialog(modelId, modelFormat);
            return;
        }
        const [owner, repo] = modelId.split('/');
        fetch(`/api/huggingface/files/${owner}/${repo}`, {
        })
            .then(res => res.json())
            .then(files => {
                if (!Array.isArray(files)) throw new Error(files?.error || 'unexpected answer from the server');
                if (files.length > 0) {
                    setGgufRepo(modelId);
                    setSelectedModelFiles(files);
                    const builds = files.filter(f => f.strata);
                    // Open on the build that suits this machine.
                    setGgufFile((builds.find(f => f.strata.recommended) || {}).rfilename || '');
                    showSnackbar(builds.length ? `Found ${builds.length} Strata build${builds.length === 1 ? '' : 's'}` : `Found ${files.length} GGUF files`, 'success');
                } else {
                    showSnackbar('No downloadable model files found in this repository', 'warning');
                }
            })
            .catch(error => showSnackbar(`Failed to fetch files: ${error.message}`, 'error'));
    };

    const handleSelectGGUFFile = (filename) => {
        setGgufFile(filename);
    };

    const handlePullModel = () => {
        if (!ggufRepo || !ggufFile) {
            showSnackbar('Please provide both repository and file name', 'warning');
            return;
        }
        setLoading(true);
        fetch('/api/models/pull', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ggufRepo, ggufFile }),
        })
        .then(response => {
            if (!response.ok) {
                return response.json().then(err => { throw new Error(err.error || 'Failed to start download'); });
            }
            return response.json();
        })
        .then(data => {
            showSnackbar(data.message, 'success');
            setLoading(false); // Reset loading immediately after download starts
        })
        .catch(error => {
            showSnackbar(error.message, 'error');
            setLoading(false);
        });
    };

    return (
        <Grid container spacing={3}>
            {/* Search Section */}
            <Grid item xs={12}>
                <Card>
                    <CardContent>
                        <SectionHeader
                            icon={<SearchIcon />}
                            title="Discover Models"
                            subtitle="Search and download GGUF models from HuggingFace"
                        />
                        {/* Search input */}
                        <Box sx={{ display: 'flex', gap: 1.5, mt: 2, flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
                            <TextField
                                fullWidth
                                placeholder="Search models... (e.g., llama, mistral, qwen, deepseek)"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                onKeyPress={(e) => e.key === 'Enter' && handleSearch()}
                                size="small"
                                sx={{
                                    '& .MuiOutlinedInput-root': {
                                        borderRadius: 2,
                                        bgcolor: 'var(--bg-hover)',
                                    },
                                }}
                                InputProps={{
                                    startAdornment: (
                                        <InputAdornment position="start">
                                            <SearchIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
                                        </InputAdornment>
                                    ),
                                }}
                            />
                            <Button
                                variant="contained"
                                onClick={handleSearch}
                                disabled={searching}
                                sx={{ minWidth: { xs: 'auto', sm: 100 }, width: { xs: '100%', sm: 'auto' }, borderRadius: 2, textTransform: 'none', fontWeight: 600 }}
                            >
                                {searching ? <CircularProgress size={20} /> : 'Search'}
                            </Button>
                        </Box>

                        {/* Sort pills */}
                        <Box sx={{ display: 'flex', gap: 0.75, mt: 2, flexWrap: 'wrap', alignItems: 'center' }}>
                            <Typography variant="caption" sx={{ color: 'text.secondary', mr: 0.5, fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: 0.5 }}>Sort</Typography>
                            {[
                                { value: 'downloads', label: 'Downloads' },
                                { value: 'trending', label: 'Trending' },
                                { value: 'likes', label: 'Likes' },
                                { value: 'newest', label: 'Newest' },
                                { value: 'params', label: 'Size \u2193' },
                                { value: 'params_asc', label: 'Size \u2191' },
                            ].map(opt => (
                                <Chip
                                    key={opt.value}
                                    label={opt.label}
                                    size="small"
                                    onClick={() => setSearchSortBy(opt.value)}
                                    sx={{
                                        height: 26, fontSize: '0.72rem', cursor: 'pointer', fontWeight: 500,
                                        bgcolor: searchSortBy === opt.value ? 'var(--accent-muted)' : 'var(--bg-tertiary)',
                                        border: '1px solid',
                                        borderColor: searchSortBy === opt.value ? 'var(--border-focus)' : 'transparent',
                                        color: searchSortBy === opt.value ? 'var(--accent-primary)' : 'text.secondary',
                                        '&:hover': { bgcolor: searchSortBy === opt.value ? 'var(--accent-muted)' : 'var(--bg-hover)' },
                                    }}
                                />
                            ))}

                            <Box sx={{ width: 1, height: 16, borderLeft: '1px solid', borderColor: 'divider', mx: 0.5, display: { xs: 'none', sm: 'block' } }} /><Box sx={{ flexBasis: '100%', height: 4, display: { xs: 'block', sm: 'none' } }} />

                            <Typography variant="caption" sx={{ color: 'text.secondary', mr: 0.5, fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: 0.5 }}>Size</Typography>
                            {[
                                { value: 'all', label: 'All' },
                                { value: 'small', label: '\u22643B' },
                                { value: 'medium', label: '7-13B' },
                                { value: 'large', label: '14-40B' },
                                { value: 'xlarge', label: '40B+' },
                            ].map(opt => (
                                <Chip
                                    key={opt.value}
                                    label={opt.label}
                                    size="small"
                                    onClick={() => setSearchSizeFilter(opt.value)}
                                    sx={{
                                        height: 26, fontSize: '0.72rem', cursor: 'pointer', fontWeight: 500,
                                        bgcolor: searchSizeFilter === opt.value ? 'var(--accent-muted)' : 'var(--bg-tertiary)',
                                        border: '1px solid',
                                        borderColor: searchSizeFilter === opt.value ? 'var(--border-focus)' : 'transparent',
                                        color: searchSizeFilter === opt.value ? 'var(--accent-primary)' : 'text.secondary',
                                        '&:hover': { bgcolor: searchSizeFilter === opt.value ? 'var(--accent-muted)' : 'var(--bg-hover)' },
                                    }}
                                />
                            ))}

                            <Box sx={{ width: 1, height: 16, borderLeft: '1px solid', borderColor: 'divider', mx: 0.5, display: { xs: 'none', sm: 'block' } }} /><Box sx={{ flexBasis: '100%', height: 4, display: { xs: 'block', sm: 'none' } }} />

                            <Typography variant="caption" sx={{ color: 'text.secondary', mr: 0.5, fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: 0.5 }}>Format</Typography>
                            {[
                                { value: 'gguf', label: 'GGUF', hint: 'llama.cpp + sglang (experimental)' },
                                { value: 'safetensors', label: 'safetensors', hint: 'sglang full precision' },
                                { value: 'awq', label: 'AWQ', hint: 'sglang 4-bit, NVIDIA-optimized' },
                                { value: 'gptq', label: 'GPTQ', hint: 'sglang 4-bit, Marlin kernels' },
                                { value: 'fp8', label: 'FP8', hint: 'sglang Hopper/Ada/Blackwell' },
                                { value: 'nvfp4', label: 'NVFP4', hint: 'sglang Blackwell only' },
                                { value: 'bnb', label: 'BnB', hint: 'sglang bitsandbytes' },
                                { value: 'any', label: 'Any', hint: 'No format filter' },
                            ].map(opt => (
                                <Tooltip key={opt.value} title={ENGINE_SEARCH_FORMATS[searchEngine] && !ENGINE_SEARCH_FORMATS[searchEngine].includes(opt.value) ? `Not a format the selected engine runs` : opt.hint} arrow>
                                    <Chip
                                        label={opt.label}
                                        size="small"
                                        onClick={() => setSearchFormat(opt.value)}
                                        disabled={!!ENGINE_SEARCH_FORMATS[searchEngine] && !ENGINE_SEARCH_FORMATS[searchEngine].includes(opt.value)}
                                        sx={{
                                            height: 26, fontSize: '0.72rem', cursor: 'pointer', fontWeight: 500,
                                            bgcolor: searchFormat === opt.value ? 'var(--accent-muted)' : 'var(--bg-tertiary)',
                                            border: '1px solid',
                                            borderColor: searchFormat === opt.value ? 'var(--border-focus)' : 'transparent',
                                            color: searchFormat === opt.value ? 'var(--accent-primary)' : 'text.secondary',
                                            '&:hover': { bgcolor: searchFormat === opt.value ? 'var(--accent-muted)' : 'var(--bg-hover)' },
                                        }}
                                    />
                                </Tooltip>
                            ))}
                        </Box>

                        {/* Engine filter: only models an inference engine can run. */}
                        <Box sx={{ display: 'flex', gap: 0.75, mt: 1.25, flexWrap: 'wrap', alignItems: 'center' }}>
                            <Typography variant="caption" sx={{ color: 'text.secondary', mr: 0.5, fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: 0.5 }}>Runs on</Typography>
                            {[
                                { value: 'any', label: 'Any engine', hint: 'No engine filter' },
                                { value: 'ready', label: 'Ready here', hint: 'Only models an engine installed and turned on in My Models can run' },
                                { value: 'llamacpp', label: 'llama.cpp', hint: 'GGUF files' },
                                { value: 'sglang', label: 'SGLang', hint: 'Hugging Face weights: safetensors, AWQ, GPTQ, FP8, NVFP4, BnB' },
                                { value: 'vllm', label: 'vLLM', hint: 'Hugging Face weights: safetensors, AWQ, GPTQ, FP8, NVFP4, BnB, compressed-tensors' },
                                { value: 'strata', label: 'Strata', hint: 'The model families Strata has packs for (Qwen3.8-Flash-Next, Qwen4-35B-A3B, Qwen3.6-35B-A3B, DeepSeek-V4.1-Flash)' },
                            ].map(opt => {
                                const info = discoverEngines?.find(e => e.id === opt.value);
                                const note = info ? (!info.installed ? ' · not installed' : info.enabled === false ? ' · off' : '') : '';
                                const active = searchEngine === opt.value;
                                return (
                                    <Tooltip key={opt.value} title={`${opt.hint}${note ? ` (${note.slice(3)} on this server)` : ''}`} arrow>
                                        <Chip
                                            label={`${opt.label}${note}`}
                                            size="small"
                                            onClick={() => pickSearchEngine(opt.value)}
                                            sx={{
                                                height: 26, fontSize: '0.72rem', cursor: 'pointer', fontWeight: 500,
                                                opacity: note && !active ? 0.65 : 1,
                                                bgcolor: active ? 'var(--accent-muted)' : 'var(--bg-tertiary)',
                                                border: '1px solid',
                                                borderColor: active ? 'var(--border-focus)' : 'transparent',
                                                color: active ? 'var(--accent-primary)' : 'text.secondary',
                                                '&:hover': { bgcolor: active ? 'var(--accent-muted)' : 'var(--bg-hover)' },
                                            }}
                                        />
                                    </Tooltip>
                                );
                            })}
                        </Box>

                        {/* Resumable / partially-downloaded models.
                            Hidden entirely when the server doesn't report any
                            (incl. older servers without /api/downloads/partial). */}
                        {partialDownloads.length > 0 && (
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
                                                            onClick={() => handleResumeDownload(partial.modelName)}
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
                                                            onClick={() => handleDiscardPartial(partial.modelName)}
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
                        )}

                        {/* Search Results */}
                        {searchResults.length > 0 && (() => {
                            const totalPages = Math.ceil(searchResults.length / ITEMS_PER_PAGE);
                            const startIndex = (searchPage - 1) * ITEMS_PER_PAGE;
                            const endIndex = startIndex + ITEMS_PER_PAGE;
                            const paginatedResults = searchResults.slice(startIndex, endIndex);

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
                                    {paginatedResults.map(model => {
                                        // Use paramSize from API if available, otherwise extract from name
                                        const paramSize = model.paramSize
                                            ? (model.paramSize >= 1 ? `${model.paramSize}B` : `${(model.paramSize * 1000).toFixed(0)}M`)
                                            : extractParameterSize(model.id);
                                        const formatNumber = (num) => {
                                            if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
                                            if (num >= 1000) return `${(num / 1000).toFixed(0)}k`;
                                            return num;
                                        };
                                        const typeTags = getModelTypeTags(model.id, model.tags);
                                        // An interrupted download of this exact repo -> offer Resume
                                        // where the user would otherwise start a fresh download.
                                        const partialMatch = partialDownloads.find(
                                            pp => (pp.repo || '').toLowerCase() === (model.id || '').toLowerCase()
                                        );
                                        return (
                                            <Grid item xs={12} sm={6} md={4} key={model.id}>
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
                                                    onClick={() => handleSelectModel(model.id, model.format)}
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
                                                                            onClick={() => handleResumeDownload(partialMatch.modelName)}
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
                                                                    const label = { llamacpp: 'llama.cpp', sglang: 'SGLang', vllm: 'vLLM', strata: 'Strata' }[id] || id;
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
                                                            const fmt = FORMAT_STYLES[model.format];
                                                            const hasFormat = !!fmt;
                                                            const hasTypeTags = typeTags.length > 0;
                                                            const sizeEntry = repoSizes[model.id];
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
                                    })}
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
                        })()}
                    </CardContent>
                </Card>
            </Grid>

            {/* Quantization side panel (Drawer) */}
            <Drawer
                anchor="right"
                open={selectedModelFiles.length > 0}
                onClose={() => { setSelectedModelFiles([]); setGgufRepo(''); setGgufFile(''); setFileFilter('all'); }}
                PaperProps={{ sx: { width: { xs: '100%', sm: 380 }, maxWidth: '100vw', bgcolor: 'background.paper', backgroundImage: 'none' } }}
            >
                {selectedModelFiles.length > 0 && (() => {
                    // Classify every sibling so main quants, vision projectors
                    // (mmproj) and speculative draft heads (MTP) are grouped, not mixed.
                    const activeQuantFilter = fileFilter.startsWith('q:') ? fileFilter.slice(2) : null;
                    const classified = selectedModelFiles.map(f => ({ file: f, ...classifyGgufFile(f.rfilename) }));

                    const passesFilter = (c) => {
                        if (fileFilter === 'single' && isSplitFile(c.file.rfilename)) return false;
                        if (fileFilter === 'split' && !isSplitFile(c.file.rfilename)) return false;
                        if (activeQuantFilter && c.quant !== activeQuantFilter) return false;
                        return true;
                    };
                    const bySize = (a, b) => (a.file.size || 0) - (b.file.size || 0);
                    const groups = [
                        { key: 'strata', title: 'Strata builds', hint: 'Each download includes everything Strata needs: weights, n-gram table, draft layer and tokenizer', items: fileFilter === 'split' || activeQuantFilter ? [] : classified.filter(c => c.kind === 'strata').map(c => ({ ...c, label: c.file.strata?.label || c.label })).sort(bySize) },
                        { key: 'main', title: 'Model quants', hint: '', items: classified.filter(c => c.kind === 'main' && passesFilter(c)).sort(bySize) },
                        { key: 'mmproj', title: 'Vision projector (mmproj)', hint: 'Download alongside a main quant — not a standalone model', items: classified.filter(c => c.kind === 'mmproj' && passesFilter(c)).sort(bySize) },
                        { key: 'draft', title: 'Draft / speculative (MTP)', hint: 'Speculative-decoding draft head — not loadable on its own', items: classified.filter(c => c.kind === 'draft' && passesFilter(c)).sort(bySize) },
                    ].filter(g => g.items.length > 0);
                    const totalShown = groups.reduce((n, g) => n + g.items.length, 0);
                    // Quant chips come from MAIN quants only (drafts/projectors shouldn't pollute the filter)
                    const allQuants = [...new Set(classified.filter(c => c.kind === 'main').map(c => c.quant).filter(Boolean))];
                    const selectedClass = ggufFile ? classifyGgufFile(ggufFile) : null;
                    const selectedBuild = selectedModelFiles.find(f => f.rfilename === ggufFile)?.strata || null;
                    const FIT_LABEL = { gpu: 'Fits one GPU', partial: 'Partly in RAM', no: 'Too large here' };
                    const ROLE_LABEL = { pack: 'Model weights', ple: 'N-gram table', mtp: 'Draft layer', vision: 'Picture reader', loop: 'Loop adapter', tokenizer: 'Tokenizer' };
                    const buildParts = selectedBuild ? Object.entries(selectedBuild.files.reduce((m, f) => ({ ...m, [f.role]: (m[f.role] || 0) + f.size }), {})) : [];

                    return (
                    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        {/* Header */}
                        <Box sx={{ p: 2.5, pb: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.75 }}>
                                <Typography sx={{ fontWeight: 700, fontSize: '1.1rem' }}>{classified.some(c => c.kind === 'strata') ? 'Select Build' : 'Select Quantization'}</Typography>
                                <IconButton size="small" onClick={() => { setSelectedModelFiles([]); setGgufRepo(''); setGgufFile(''); setFileFilter('all'); }}>
                                    <ClearIcon sx={{ fontSize: 20 }} />
                                </IconButton>
                            </Box>
                            <Typography sx={{ color: 'text.secondary', fontSize: '0.82rem', wordBreak: 'break-all', lineHeight: 1.4 }}>
                                {ggufRepo}
                            </Typography>

                            {/* Type filters */}
                            <Box sx={{ display: classified.every(c => c.kind === 'strata') ? 'none' : 'flex', gap: 0.75, mt: 2, flexWrap: 'wrap' }}>
                                {[
                                    { value: 'all', label: 'All' },
                                    { value: 'single', label: 'Single' },
                                    { value: 'split', label: 'Split' },
                                ].map(opt => (
                                    <Chip key={opt.value} label={opt.label} size="small"
                                        onClick={() => setFileFilter(opt.value)}
                                        sx={{
                                            height: 28, fontSize: '0.8rem', cursor: 'pointer', fontWeight: 500,
                                            bgcolor: fileFilter === opt.value ? 'var(--accent-muted)' : 'var(--bg-tertiary)',
                                            border: '1px solid',
                                            borderColor: fileFilter === opt.value ? 'var(--border-focus)' : 'transparent',
                                            color: fileFilter === opt.value ? 'var(--accent-primary)' : 'text.secondary',
                                            '&:hover': { bgcolor: 'var(--bg-hover)' },
                                        }}
                                    />
                                ))}
                            </Box>

                            {/* Quantization type filters */}
                            {allQuants.length > 1 && (
                                <Box sx={{ display: 'flex', gap: 0.5, mt: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
                                    <Typography sx={{ color: 'text.secondary', fontSize: '0.75rem', mr: 0.5, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>Quant</Typography>
                                    {allQuants.sort().map(q => (
                                        <Chip key={q} label={q} size="small"
                                            onClick={() => setFileFilter(activeQuantFilter === q ? 'all' : `q:${q}`)}
                                            sx={{
                                                height: 26, fontSize: '0.75rem', cursor: 'pointer', fontWeight: 600,
                                                fontFamily: '"Fira Code", monospace',
                                                bgcolor: activeQuantFilter === q ? 'var(--accent-muted)' : 'var(--bg-tertiary)',
                                                border: '1px solid',
                                                borderColor: activeQuantFilter === q ? 'var(--border-focus)' : 'transparent',
                                                color: activeQuantFilter === q ? 'var(--accent-primary)' : 'text.secondary',
                                                '&:hover': { bgcolor: 'var(--bg-hover)' },
                                            }}
                                        />
                                    ))}
                                </Box>
                            )}
                        </Box>

                        {/* File list — grouped, compact rows */}
                        <Box sx={{ flex: 1, overflow: 'auto', px: 1, py: 0.5 }}>
                            {groups.map(group => (
                                <Box key={group.key} sx={{ mb: 0.5 }}>
                                    {/* Group header (only when more than one group is present) */}
                                    {(groups.length > 1 || group.key === 'strata') && (
                                        <Box sx={{ px: 1.5, pt: 1.5, pb: 0.5 }}>
                                            <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: group.key === 'main' || group.key === 'strata' ? 'text.secondary' : '#f59e0b' }}>
                                                {group.title}
                                            </Typography>
                                            {group.hint && (
                                                <Typography sx={{ fontSize: '0.7rem', color: 'text.secondary', lineHeight: 1.3, mt: 0.25 }}>
                                                    {group.hint}
                                                </Typography>
                                            )}
                                        </Box>
                                    )}
                                    {group.items.map(c => {
                                        const file = c.file;
                                        const isSelected = ggufFile === file.rfilename;
                                        const isSplit = isSplitFile(file.rfilename);
                                        const splitInfo = getSplitInfo(file.rfilename);
                                        const isAux = c.kind !== 'main' && c.kind !== 'strata';
                                        return (
                                            <Box
                                                key={file.rfilename}
                                                onClick={() => handleSelectGGUFFile(file.rfilename)}
                                                sx={{
                                                    display: 'flex', alignItems: 'center', gap: 1.5,
                                                    px: 1.5, py: 1.25, mx: 0.5, my: 0.25,
                                                    borderRadius: 1.5, cursor: 'pointer',
                                                    borderLeft: '3px solid',
                                                    borderLeftColor: isSelected ? 'primary.main' : 'transparent',
                                                    bgcolor: isSelected ? 'var(--bg-hover)' : 'transparent',
                                                    opacity: isAux && !isSelected ? 0.78 : 1,
                                                    transition: 'all 0.15s',
                                                    '&:hover': {
                                                        bgcolor: isSelected ? 'var(--bg-hover)' : 'var(--bg-tertiary)',
                                                    },
                                                }}
                                            >
                                                {/* Quant / type label */}
                                                <Typography sx={{
                                                    fontFamily: c.quant ? '"Fira Code", monospace' : 'inherit',
                                                    fontWeight: 700, fontSize: '0.88rem',
                                                    color: isSelected ? (c.kind === 'strata' ? 'var(--accent-primary)' : 'primary.main') : (isAux ? 'text.secondary' : 'text.primary'),
                                                    minWidth: 80,
                                                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                                                }}>
                                                    {c.label}
                                                </Typography>
                                                {file.strata && (
                                                    <Typography sx={{ fontSize: '0.72rem', fontWeight: 600, whiteSpace: 'nowrap', color: file.strata.fit === 'gpu' ? 'success.main' : 'text.secondary' }}>
                                                        {file.strata.recommended ? 'Recommended' : (FIT_LABEL[file.strata.fit] || '')}
                                                    </Typography>
                                                )}
                                                {/* Split badge */}
                                                {isSplit && (
                                                    <Typography sx={{ fontSize: '0.75rem', color: '#f59e0b', fontWeight: 600, minWidth: 30 }}>
                                                        {splitInfo?.part}/{splitInfo?.total}
                                                    </Typography>
                                                )}
                                                {/* Size — pushed right */}
                                                {file.size > 0 && (
                                                    <Typography sx={{
                                                        ml: 'auto', fontSize: '0.85rem', fontWeight: 500,
                                                        color: 'text.secondary', fontVariantNumeric: 'tabular-nums', flexShrink: 0,
                                                    }}>
                                                        {formatFileSize(file.strata ? file.strata.totalBytes : file.size)}
                                                    </Typography>
                                                )}
                                                {/* Check */}
                                                {isSelected && <CheckCircleIcon sx={{ fontSize: 18, color: 'primary.main', flexShrink: 0 }} />}
                                            </Box>
                                        );
                                    })}
                                </Box>
                            ))}
                            {totalShown === 0 && (
                                <Typography sx={{ textAlign: 'center', color: 'text.secondary', fontSize: '0.88rem', py: 4 }}>
                                    No files match current filters
                                </Typography>
                            )}
                        </Box>

                        {/* Guard: warn when a non-standalone file (draft/projector) is selected */}
                        {selectedModelFiles.some(f => f.partOfPackage) && (
                            <Box sx={{ mx: 1.5, mb: 0.5, p: 1.25, borderRadius: 1.5, border: '1px solid', borderColor: '#f59e0b', bgcolor: 'rgba(245,158,11,0.08)' }}>
                                <Typography sx={{ fontSize: '0.78rem', color: '#f59e0b', fontWeight: 600, lineHeight: 1.4 }}>
                                    This repo is a prepared Strata package (a folder of files), which cannot be loaded from here. Choose a repo that publishes .strata files instead.
                                </Typography>
                            </Box>
                        )}
                        {selectedBuild && (
                            <Box sx={{ mx: 1.5, mb: 0.5, p: 1.5, borderRadius: 1.5, border: '1px solid', borderColor: 'divider', bgcolor: 'var(--bg-tertiary)' }}>
                                <Typography sx={{ fontSize: '0.78rem', fontWeight: 700, mb: 0.75 }}>
                                    {`Downloads ${selectedBuild.files.length} files · ${formatFileSize(selectedBuild.totalBytes)}`}
                                </Typography>
                                {buildParts.map(([role, size]) => (
                                    <Box key={role} sx={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: 'text.secondary', lineHeight: 1.7 }}>
                                        <span>{ROLE_LABEL[role] || role}</span>
                                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatFileSize(size)}</span>
                                    </Box>
                                ))}
                                <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', mt: 0.75, lineHeight: 1.4 }}>
                                    Files another model here already has are reused instead of downloaded.
                                </Typography>
                                {selectedBuild.fit === 'partial' && (
                                    <Typography sx={{ fontSize: '0.72rem', color: '#f59e0b', mt: 0.5, lineHeight: 1.4 }}>
                                        Larger than one GPU here: part of it runs from RAM and is slower.
                                    </Typography>
                                )}
                                {selectedBuild.missing.length > 0 && (
                                    <Typography sx={{ fontSize: '0.72rem', color: '#f59e0b', mt: 0.5, lineHeight: 1.4 }}>
                                        {`Not published in this repo: ${selectedBuild.missing.map(r => (ROLE_LABEL[r] || r).toLowerCase()).join(', ')}. The model may not load.`}
                                    </Typography>
                                )}
                            </Box>
                        )}
                        {selectedClass && !['main', 'strata'].includes(selectedClass.kind) && (
                            <Box sx={{ mx: 1.5, mb: 0.5, p: 1.25, borderRadius: 1.5, border: '1px solid', borderColor: '#f59e0b', bgcolor: 'rgba(245,158,11,0.08)' }}>
                                <Typography sx={{ fontSize: '0.78rem', color: '#f59e0b', fontWeight: 600, lineHeight: 1.4 }}>
                                    {selectedClass.kind === 'draft'
                                        ? '⚠ This is a speculative-decoding draft head (MTP / *-assistant), not a standalone model. It will not load on its own — download a main quant above.'
                                        : '⚠ This is a vision projector (mmproj), not a standalone model. Download it in addition to a main quant.'}
                                </Typography>
                            </Box>
                        )}

                        {/* Download button — pinned at bottom */}
                        <Box sx={{ p: 2.5, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
                            {(() => {
                                const drawerPartial = partialDownloads.find(
                                    pp => (pp.repo || '').toLowerCase() === (ggufRepo || '').toLowerCase()
                                        && pp.resumable !== false
                                );
                                if (!drawerPartial) return null;
                                return (
                                    <Button
                                        variant="outlined"
                                        color="warning"
                                        fullWidth
                                        startIcon={resumingModel === drawerPartial.modelName
                                            ? <CircularProgress size={16} />
                                            : <RestartAltIcon />}
                                        disabled={resumingModel === drawerPartial.modelName}
                                        onClick={() => handleResumeDownload(drawerPartial.modelName)}
                                        sx={{ mb: 1.5, borderRadius: 2, textTransform: 'none', fontWeight: 600, py: 1 }}
                                    >
                                        {drawerPartial.missingFiles ? 'Get missing files' : `Resume (${Math.round(drawerPartial.percent || 0)}%)`}
                                    </Button>
                                );
                            })()}
                            {ggufFile ? (
                                <>
                                    <Typography sx={{ color: 'text.secondary', fontSize: '0.8rem', display: 'block', mb: 1.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {ggufFile}
                                    </Typography>
                                    <Button
                                        variant="contained"
                                        startIcon={loading ? <CircularProgress size={18} /> : <CloudDownloadIcon />}
                                        onClick={handlePullModel}
                                        disabled={loading}
                                        fullWidth
                                        sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 600, fontSize: '0.9rem', py: 1.25 }}
                                    >
                                        {loading ? 'Downloading...' : 'Download'}
                                    </Button>
                                </>
                            ) : (
                                <Typography sx={{ textAlign: 'center', color: 'text.secondary', fontSize: '0.88rem' }}>
                                    Select a file to download
                                </Typography>
                            )}
                        </Box>
                    </Box>
                    );
                })()}
            </Drawer>

            {/* Active Downloads */}
            {activeDownloads.length > 0 && (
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
                                                    onClick={() => handleCancelDownload(download.downloadId)}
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
            )}
        </Grid>
    );
}

export default React.memo(DiscoverPanel);
