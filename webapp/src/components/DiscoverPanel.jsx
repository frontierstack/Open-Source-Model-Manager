import React, { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Drawer from '@mui/material/Drawer';
import Grid from '@mui/material/Grid';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { Search as LucideSearch, SlidersHorizontal, X } from 'lucide-react';
import { SearchIcon } from './Icons';
import SectionHeader from './shared/SectionHeader';
import useBackClose from './shared/useBackClose';
import useEvent from './shared/useEvent';
import { useKept } from './shared/useKept';
import { openHfLoadDialog, setGpuInventory, setHfLoadConfig } from './shared/loadState';
import { ActiveDownloads, PartialDownloads, PhoneDownloads } from './discover/Downloads';
import FilePicker from './discover/FilePicker';
import SearchResults from './discover/SearchResults';
import {
    ENGINE_OPTIONS, FORMAT_OPTIONS, SIZE_FILTERS, SIZE_OPTIONS, SORT_OPTIONS,
    engineNote, engineRunsFormat, formatForEngine,
} from './discover/filters';

const QUICK_SEARCHES = ['Qwen', 'Llama', 'Gemma', 'DeepSeek', 'Mistral', 'gpt-oss'];

const FilterLabel = ({ children }) => (
    <Typography variant="caption" sx={{ color: 'text.secondary', mr: 0.5, fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: 0.5 }}>{children}</Typography>
);

// forwardRef + props pass-through so a Tooltip can wrap it.
const FilterChip = React.forwardRef(function FilterChip({ active, dim, ...props }, ref) {
    return (
        <Chip
            ref={ref}
            size="small"
            {...props}
            sx={{
                height: 26, fontSize: '0.72rem', cursor: 'pointer', fontWeight: 500,
                ...(dim !== undefined && { opacity: dim ? 0.65 : 1 }),
                bgcolor: active ? 'var(--accent-muted)' : 'var(--bg-tertiary)',
                border: '1px solid',
                borderColor: active ? 'var(--border-focus)' : 'transparent',
                color: active ? 'var(--accent-primary)' : 'text.secondary',
                '&:hover': { bgcolor: active ? 'var(--accent-muted)' : 'var(--bg-hover)' },
            }}
        />
    );
});

const FilterDivider = () => (
    <><Box sx={{ width: 1, height: 16, borderLeft: '1px solid', borderColor: 'divider', mx: 0.5, display: { xs: 'none', sm: 'block' } }} /><Box sx={{ flexBasis: '100%', height: 4, display: { xs: 'block', sm: 'none' } }} /></>
);

const SheetGroup = ({ title, options, value, onPick, isOff, note }) => (
    <fieldset className="msheet-group">
        <legend>{title}</legend>
        <div className="msheet-chips">
            {options.map((o) => (
                <button key={o.value} type="button" className="msheet-chip" aria-pressed={value === o.value} disabled={isOff?.(o.value)} onClick={() => onPick(o.value)}>
                    {o.label}{note ? note(o.value) : ''}
                </button>
            ))}
        </div>
    </fieldset>
);

// Phone: size, format and engine filters in a sheet; nothing is applied until
// "Show results", which runs the search once.
function FilterSheet({ open, onClose, value, engines, onApply }) {
    const [draft, setDraft] = useState(value);
    useEffect(() => { if (open) setDraft(value); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
    useBackClose(open, onClose);
    const pickEngine = (engine) => setDraft((d) => ({ ...d, engine, format: formatForEngine(engine, d.format) }));
    return (
        <Drawer anchor="bottom" open={open} onClose={onClose} PaperProps={{ className: 'msheet', role: 'dialog', 'aria-label': 'Search filters' }}>
            <div className="msheet__grip" aria-hidden="true" />
            <h2 className="msheet__title">Filters</h2>
            <div className="msheet__body">
                <SheetGroup title="Size (parameters)" options={SIZE_OPTIONS} value={draft.size} onPick={(size) => setDraft((d) => ({ ...d, size }))} />
                <SheetGroup title="Runs on" options={ENGINE_OPTIONS} value={draft.engine} onPick={pickEngine} note={(id) => engineNote(engines, id)} />
                <SheetGroup title="Format" options={FORMAT_OPTIONS} value={draft.format} onPick={(format) => setDraft((d) => ({ ...d, format }))} isOff={(f) => !engineRunsFormat(draft.engine, f)} />
            </div>
            <div className="msheet__foot">
                <Button variant="outlined" onClick={() => setDraft({ size: 'all', format: 'gguf', engine: 'any' })}>Reset</Button>
                <Button variant="contained" onClick={() => onApply(draft)}>Show results</Button>
            </div>
        </Drawer>
    );
}

// Discover tab: Hugging Face search, results, the file picker and running downloads.
function DiscoverPanel({ showSnackbar, partialDownloads, resumingModel, handleResumeDownload, handleDiscardPartial, activeDownloads, handleCancelDownload, isMobile }) {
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
    const [searched, setSearched] = useKept('discover.searched', false);
    const [filtersOpen, setFiltersOpen] = useState(false);

    const pickSearchEngine = (value) => {
        setSearchEngine(value);
        try { localStorage.setItem('discoverEngine', value); } catch (_) { /* storage off */ }
        setSearchFormat(formatForEngine(value, searchFormat));
    };

    // HuggingFace handlers
    // `next` carries filters picked in the same tick (the phone's filter sheet).
    const handleSearch = (next = {}) => {
        const query = next.query ?? searchQuery;
        const sort = next.sort ?? searchSortBy;
        const size = next.size ?? searchSizeFilter;
        const format = next.format ?? searchFormat;
        const engine = next.engine ?? searchEngine;
        setSearching(true);
        setSearchPage(1); // Reset to first page on new search

        // Build query params
        const params = new URLSearchParams();
        if (query.trim()) {
            params.append('query', query);
        }
        params.append('sortBy', sort);
        params.append('format', format);
        if (engine && engine !== 'any') params.append('engine', engine);

        // Add size filter if not 'all'
        const sizeFilter = SIZE_FILTERS[size];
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
                setSearched(true);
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
    const skipEngineSearch = useRef(false);
    useEffect(() => {
        if (!engineFilterMounted.current) { engineFilterMounted.current = true; return; }
        if (skipEngineSearch.current) { skipEngineSearch.current = false; return; }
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
                        [id]: { totalBytes: data.totalBytes, weightBytes: data.weightBytes, kvBytesPerToken: data.kvBytesPerToken }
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
                    if (!isMobile) showSnackbar(builds.length ? `Found ${builds.length} Strata build${builds.length === 1 ? '' : 's'}` : `Found ${files.length} GGUF files`, 'success');
                } else {
                    showSnackbar('No downloadable model files found in this repository', 'warning');
                }
            })
            .catch(error => showSnackbar(`Failed to fetch files: ${error.message}`, 'error'));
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
            if (isMobile) closePicker();
        })
        .catch(error => {
            showSnackbar(error.message, 'error');
            setLoading(false);
        });
    };

    const closePicker = useEvent(() => { setSelectedModelFiles([]); setGgufRepo(''); setGgufFile(''); setFileFilter('all'); });
    const onSelectModel = useEvent(handleSelectModel);
    const onDownload = useEvent(handlePullModel);

    const results = searchResults.length > 0 && (
        <SearchResults
            searchResults={searchResults}
            searchPage={searchPage}
            setSearchPage={setSearchPage}
            searchSortBy={searchSortBy}
            searchSizeFilter={searchSizeFilter}
            repoSizes={repoSizes}
            partialDownloads={partialDownloads}
            resumingModel={resumingModel}
            onSelect={onSelectModel}
            onResume={handleResumeDownload}
            isMobile={isMobile}
        />
    );
    const picker = (
        <FilePicker
            files={selectedModelFiles}
            ggufRepo={ggufRepo}
            ggufFile={ggufFile}
            setGgufFile={setGgufFile}
            fileFilter={fileFilter}
            setFileFilter={setFileFilter}
            partialDownloads={partialDownloads}
            resumingModel={resumingModel}
            loading={loading}
            onResume={handleResumeDownload}
            onDownload={onDownload}
            onClose={closePicker}
            isMobile={isMobile}
        />
    );

    if (isMobile) {
        const filterCount = (searchSizeFilter !== 'all') + (searchFormat !== 'gguf') + (searchEngine !== 'any');
        const runQuery = (query) => {
            setSearchQuery(query);
            handleSearch({ query });
        };
        const applyFilters = (f) => {
            setFiltersOpen(false);
            if (f.engine !== searchEngine) {
                skipEngineSearch.current = true;
                setSearchEngine(f.engine);
                try { localStorage.setItem('discoverEngine', f.engine); } catch (_) { /* storage off */ }
            }
            setSearchSizeFilter(f.size);
            setSearchFormat(f.format);
            handleSearch(f);
        };
        return (
            <div className="disc">
                <form className="disc-search" role="search" onSubmit={(e) => { e.preventDefault(); document.activeElement?.blur(); handleSearch(); }}>
                    <LucideSearch size={18} strokeWidth={1.75} aria-hidden="true" />
                    <input
                        type="text"
                        inputMode="search"
                        enterKeyHint="search"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-label="Search models on Hugging Face"
                        placeholder="Search Hugging Face models"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    {searchQuery && (
                        <button type="button" className="disc-search__clear" aria-label="Clear search" onClick={() => setSearchQuery('')}><X size={18} strokeWidth={1.75} /></button>
                    )}
                    <button type="submit" className="disc-search__go" disabled={searching}>{searching ? <CircularProgress size={18} color="inherit" /> : 'Search'}</button>
                </form>
                <div className="disc-tools">
                    <label className="disc-tool">
                        <span>Sort</span>
                        <select value={searchSortBy} onChange={(e) => { setSearchSortBy(e.target.value); if (searched) handleSearch({ sort: e.target.value }); }}>
                            {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                    </label>
                    <button type="button" className="disc-tool" data-active={filterCount > 0} aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>
                        <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
                        Filters{filterCount ? ` · ${filterCount}` : ''}
                    </button>
                </div>

                <PhoneDownloads
                    activeDownloads={activeDownloads}
                    partialDownloads={results ? [] : partialDownloads}
                    resumingModel={resumingModel}
                    onResume={handleResumeDownload}
                    onDiscard={handleDiscardPartial}
                    onCancel={handleCancelDownload}
                />

                {results}
                {!results && searched && !searching && (
                    <p className="disc-empty" role="status">No models match. Try a shorter name or fewer filters.</p>
                )}
                {!results && !searched && (
                    <section className="disc-start" aria-label="Quick searches">
                        <h2>Start with</h2>
                        <div className="msheet-chips">
                            <button type="button" className="msheet-chip" disabled={searching} onClick={() => runQuery('')}>Most downloaded</button>
                            {QUICK_SEARCHES.map((q) => (
                                <button key={q} type="button" className="msheet-chip" disabled={searching} onClick={() => runQuery(q)}>{q}</button>
                            ))}
                        </div>
                    </section>
                )}
                {results && (
                    <PhoneDownloads
                        activeDownloads={[]}
                        partialDownloads={partialDownloads}
                        resumingModel={resumingModel}
                        onResume={handleResumeDownload}
                        onDiscard={handleDiscardPartial}
                        onCancel={handleCancelDownload}
                    />
                )}
                <FilterSheet
                    open={filtersOpen}
                    onClose={() => setFiltersOpen(false)}
                    value={{ size: searchSizeFilter, format: searchFormat, engine: searchEngine }}
                    engines={discoverEngines}
                    onApply={applyFilters}
                />
                {picker}
            </div>
        );
    }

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
                                onClick={() => handleSearch()}
                                disabled={searching}
                                sx={{ minWidth: { xs: 'auto', sm: 100 }, width: { xs: '100%', sm: 'auto' }, borderRadius: 2, textTransform: 'none', fontWeight: 600 }}
                            >
                                {searching ? <CircularProgress size={20} /> : 'Search'}
                            </Button>
                        </Box>

                        <Box sx={{ display: 'flex', gap: 0.75, mt: 2, flexWrap: 'wrap', alignItems: 'center' }}>
                            <FilterLabel>Sort</FilterLabel>
                            {SORT_OPTIONS.map(opt => (
                                <FilterChip key={opt.value} label={opt.label} active={searchSortBy === opt.value} onClick={() => setSearchSortBy(opt.value)} />
                            ))}
                            <FilterDivider />
                            <FilterLabel>Size</FilterLabel>
                            {SIZE_OPTIONS.map(opt => (
                                <FilterChip key={opt.value} label={opt.label} active={searchSizeFilter === opt.value} onClick={() => setSearchSizeFilter(opt.value)} />
                            ))}
                            <FilterDivider />
                            <FilterLabel>Format</FilterLabel>
                            {FORMAT_OPTIONS.map(opt => (
                                <Tooltip key={opt.value} title={engineRunsFormat(searchEngine, opt.value) ? opt.hint : 'Not a format the selected engine runs'} arrow>
                                    <FilterChip label={opt.label} active={searchFormat === opt.value} disabled={!engineRunsFormat(searchEngine, opt.value)} onClick={() => setSearchFormat(opt.value)} />
                                </Tooltip>
                            ))}
                        </Box>

                        {/* Engine filter: only models an inference engine can run. */}
                        <Box sx={{ display: 'flex', gap: 0.75, mt: 1.25, flexWrap: 'wrap', alignItems: 'center' }}>
                            <FilterLabel>Runs on</FilterLabel>
                            {ENGINE_OPTIONS.map(opt => {
                                const note = engineNote(discoverEngines, opt.value);
                                const active = searchEngine === opt.value;
                                return (
                                    <Tooltip key={opt.value} title={`${opt.hint}${note ? ` (${note.slice(3)} on this server)` : ''}`} arrow>
                                        <FilterChip label={`${opt.label}${note}`} active={active} dim={!!note && !active} onClick={() => pickSearchEngine(opt.value)} />
                                    </Tooltip>
                                );
                            })}
                        </Box>

                        {/* Hidden entirely when the server doesn't report any
                            (incl. older servers without /api/downloads/partial). */}
                        {partialDownloads.length > 0 && (
                            <PartialDownloads
                                partialDownloads={partialDownloads}
                                resumingModel={resumingModel}
                                onResume={handleResumeDownload}
                                onDiscard={handleDiscardPartial}
                            />
                        )}

                        {results}
                    </CardContent>
                </Card>
            </Grid>

            {picker}

            {activeDownloads.length > 0 && (
                <ActiveDownloads activeDownloads={activeDownloads} onCancel={handleCancelDownload} />
            )}
        </Grid>
    );
}

export default React.memo(DiscoverPanel);
