import React, { memo, useRef } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Drawer from '@mui/material/Drawer';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import { RestartAltIcon, CloudDownloadIcon, ClearIcon, CheckCircleIcon } from '../Icons';
import { classifyGgufFile, isSplitFile, getSplitInfo, formatFileSize } from '../shared/modelFiles';
import Sheet from '../shared/Sheet';

const FIT_LABEL = { gpu: 'Fits one GPU', partial: 'Partly in RAM', no: 'Too large here' };
const ROLE_LABEL = { pack: 'Model weights', ple: 'N-gram table', mtp: 'Draft layer', vision: 'Picture reader', loop: 'Loop adapter', tokenizer: 'Tokenizer' };

// What the phone's sheet and the desktop's side panel both show. Main quants,
// vision projectors (mmproj) and speculative draft heads (MTP) are grouped.
function describe({ files, ggufRepo, ggufFile, fileFilter, partialDownloads }) {
    const activeQuantFilter = fileFilter.startsWith('q:') ? fileFilter.slice(2) : null;
    const classified = files.map(f => ({ file: f, ...classifyGgufFile(f.rfilename) }));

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
    const selectedBuild = files.find(f => f.rfilename === ggufFile)?.strata || null;
    return {
        activeQuantFilter,
        classified,
        groups,
        totalShown: groups.reduce((n, g) => n + g.items.length, 0),
        // Quant chips come from MAIN quants only (drafts/projectors shouldn't pollute the filter)
        allQuants: [...new Set(classified.filter(c => c.kind === 'main').map(c => c.quant).filter(Boolean))],
        selectedClass: ggufFile ? classifyGgufFile(ggufFile) : null,
        selectedBuild,
        buildParts: selectedBuild ? Object.entries(selectedBuild.files.reduce((m, f) => ({ ...m, [f.role]: (m[f.role] || 0) + f.size }), {})) : [],
        // An interrupted download of this repo can go on instead.
        partial: partialDownloads.find(
            pp => (pp.repo || '').toLowerCase() === (ggufRepo || '').toLowerCase() && pp.resumable !== false
        ),
    };
}

const fileBytes = (file) => (file.strata ? file.strata.totalBytes : file.size) || 0;

// Phone: one row per file in a sheet, the download button always in view.
function FileSheet(props) {
    // The content stays while the sheet slides out.
    const last = useRef(props);
    if (props.files.length > 0) last.current = props;
    const { files, ggufRepo, ggufFile, setGgufFile, resumingModel, loading, onResume, onDownload } = last.current;
    const { groups, selectedClass, selectedBuild, buildParts, partial } = describe(last.current);
    const [owner, repo] = ggufRepo.split('/');
    const selected = files.find(f => f.rfilename === ggufFile);
    const warning = files.some(f => f.partOfPackage)
        ? 'This is a prepared Strata package, a folder of files that cannot be loaded from here. Choose a repo that publishes .strata files instead.'
        : selectedClass?.kind === 'draft'
            ? 'This is a draft head for speculative decoding. It does not load on its own: download a model quant too.'
            : selectedClass?.kind === 'mmproj'
                ? 'This is a vision projector. It does not load on its own: download a model quant too.'
                : null;
    return (
        <Sheet
            open={props.files.length > 0}
            onClose={props.onClose}
            title={repo || 'Choose a file'}
            tall
            foot={(
                <>
                    {partial && (
                        <Button variant="outlined" disabled={resumingModel === partial.modelName} onClick={() => onResume(partial.modelName)}>
                            {partial.missingFiles ? 'Get missing files' : `Resume (${Math.round(partial.percent || 0)}%)`}
                        </Button>
                    )}
                    <Button variant="contained" disabled={loading || !selected} onClick={onDownload}>
                        {!selected ? 'Choose a file' : loading ? 'Starting…' : `Download${fileBytes(selected) ? ` · ${formatFileSize(fileBytes(selected))}` : ''}`}
                    </Button>
                </>
            )}
        >
            <p className="msheet__note">{owner}</p>
            {warning && <p className="mnote" data-tone="warn">{warning}</p>}
            <div role="radiogroup" aria-label="Files">
                {groups.map((group) => (
                    <React.Fragment key={group.key}>
                        {(groups.length > 1 || group.key === 'strata') && <h3 className="msheet__label">{group.title}</h3>}
                        {group.items.map(({ file, label }) => {
                            const chosen = file.rfilename === ggufFile;
                            const split = isSplitFile(file.rfilename) ? getSplitInfo(file.rfilename) : null;
                            const note = file.strata
                                ? (file.strata.recommended ? 'Recommended for this server' : FIT_LABEL[file.strata.fit])
                                : split && `Part ${split.part} of ${split.total}`;
                            return (
                                <React.Fragment key={file.rfilename}>
                                    <button type="button" role="radio" aria-checked={chosen} data-active={chosen || undefined} className="msheet__row" onClick={() => setGgufFile(file.rfilename)}>
                                        <span>{label}{note && <small>{note}</small>}</span>
                                        {fileBytes(file) > 0 && <em>{formatFileSize(fileBytes(file))}</em>}
                                    </button>
                                    {chosen && selectedBuild && (
                                        <dl className="mparts">
                                            {buildParts.map(([role, size]) => <div key={role}><dt>{ROLE_LABEL[role] || role}</dt><dd>{formatFileSize(size)}</dd></div>)}
                                            {selectedBuild.fit === 'partial' && <p>Larger than one GPU here: part of it runs from RAM and is slower.</p>}
                                            {selectedBuild.missing.length > 0 && <p data-tone="warn">Not published in this repo: {selectedBuild.missing.map(m => (ROLE_LABEL[m] || m).toLowerCase()).join(', ')}. The model may not load.</p>}
                                            <p>Files another model here already has are reused.</p>
                                        </dl>
                                    )}
                                </React.Fragment>
                            );
                        })}
                    </React.Fragment>
                ))}
            </div>
        </Sheet>
    );
}

// Files of one repo: pick a quantization (or a Strata build) and download it.
function FilePicker(props) {
    const { files, ggufRepo, ggufFile, setGgufFile, fileFilter, setFileFilter, resumingModel, loading, onResume, onDownload, onClose, isMobile } = props;
    if (isMobile) return <FileSheet {...props} />;
    return (
        <Drawer
            anchor="right"
            open={files.length > 0}
            onClose={onClose}
            PaperProps={{ 'aria-label': 'Choose a file', sx: { width: 380, maxWidth: '100vw', bgcolor: 'background.paper', backgroundImage: 'none' } }}
        >
            {files.length > 0 && (() => {
                const { activeQuantFilter, classified, groups, totalShown, allQuants, selectedClass, selectedBuild, buildParts, partial: drawerPartial } = describe(props);
                return (
                <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                    {/* Header */}
                    <Box sx={{ p: 2.5, pb: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.75 }}>
                            <Typography sx={{ fontWeight: 700, fontSize: '1.1rem' }}>{classified.some(c => c.kind === 'strata') ? 'Select Build' : 'Select Quantization'}</Typography>
                            <IconButton size="small" aria-label="Close" onClick={onClose}>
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
                                            onClick={() => setGgufFile(file.rfilename)}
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
                    {files.some(f => f.partOfPackage) && (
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
                        {drawerPartial && (
                            <Button
                                variant="outlined"
                                color="warning"
                                fullWidth
                                startIcon={resumingModel === drawerPartial.modelName
                                    ? <CircularProgress size={16} />
                                    : <RestartAltIcon />}
                                disabled={resumingModel === drawerPartial.modelName}
                                onClick={() => onResume(drawerPartial.modelName)}
                                sx={{ mb: 1.5, borderRadius: 2, textTransform: 'none', fontWeight: 600, py: 1 }}
                            >
                                {drawerPartial.missingFiles ? 'Get missing files' : `Resume (${Math.round(drawerPartial.percent || 0)}%)`}
                            </Button>
                        )}
                        {ggufFile ? (
                            <>
                                <Typography sx={{ color: 'text.secondary', fontSize: '0.8rem', display: 'block', mb: 1.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {ggufFile}
                                </Typography>
                                <Button
                                    variant="contained"
                                    startIcon={loading ? <CircularProgress size={18} /> : <CloudDownloadIcon />}
                                    onClick={onDownload}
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
    );
}

export default memo(FilePicker);
