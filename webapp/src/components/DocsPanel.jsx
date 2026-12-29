import React, { useEffect, useMemo } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import Grid from '@mui/material/Grid';
import IconButton from '@mui/material/IconButton';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Select from '@mui/material/Select';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { BookOpen as LucideBookOpen, ChevronDown as LucideChevronDown } from 'lucide-react';
import { ContentCopyIcon, VisibilityOffIcon, VisibilityIcon, CheckCircleIcon, WarningIcon } from './Icons';
import { compactTableSx } from './shared/tableSx';
import { useKept } from './shared/useKept';
import useBackClose from './shared/useBackClose';
import DialogHead from './shared/DialogHead';
import { scrollToTop } from './shared/phone';
import { getApiCode } from './docs/apiCode';

// Docs tab: section list, one open section, the API code builder and System reset.
// Docs sections — left-rail navigation pattern. The previous accordion
// design had been polished repeatedly without losing its accordion-y
// feel; this commit drops MUI Accordion entirely and shows one section
// at a time, picked from a vertical nav. No chevrons, no expand icons.
const docSectionSx = {
    bgcolor: 'var(--bg-tertiary)',
    border: '1px solid var(--border-primary)',
    borderRadius: 2,
    overflow: 'hidden',
};
const docSectionHeaderSx = {
    display: 'flex',
    alignItems: 'center',
    gap: 1.5,
    px: { xs: 1.75, md: 2.5 },
    py: { xs: 1.25, md: 2 },
    bgcolor: 'var(--bg-elevated)',
    borderBottom: '1px solid var(--border-primary)',
    borderLeft: '3px solid var(--accent-primary)',
};
const docSectionBodySx = {
    px: { xs: 1.5, md: 2.5 },
    py: { xs: 1.5, md: 2.5 },
    color: 'var(--text-primary)',
};
// Left-rail nav — vertical pill list. Active item gets accent border-left
// + accent-tinted bg; inactive items get hover bg + accent border on hover.
const docNavItemSx = (active) => ({
    display: 'flex',
    alignItems: 'center',
    gap: 1.25,
    width: '100%',
    px: 1.5,
    py: 1,
    borderRadius: 1.5,
    border: '1px solid',
    borderColor: active ? 'var(--accent-muted)' : 'transparent',
    bgcolor: active ? 'var(--accent-muted)' : 'transparent',
    color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: 'inherit',
    fontSize: '0.85rem',
    fontWeight: active ? 600 : 500,
    transition: 'background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease',
    '&:hover': {
        bgcolor: active ? 'var(--accent-muted)' : 'var(--bg-hover)',
        color: active ? 'var(--accent-primary)' : 'var(--text-primary)',
        borderColor: active ? 'var(--accent-muted)' : 'var(--border-primary)',
    },
});
// No icons in the rail — just labels. The earlier version had a lucide
// icon per row; the user explicitly asked for them gone.
const DOC_SECTIONS = [
    { id: 'quick-start',     label: 'Quick Start'         },
    { id: 'api-builder',     label: 'API Code Builder'    },
    { id: 'omp-setup',       label: 'omp setup'           },
    { id: 'argus',           label: 'Argus'               },
    { id: 'web-search',      label: 'Web Search & Fetch'  },
    { id: 'sandbox-skills',  label: 'Sandbox Skills'      },
    { id: 'config-flags',    label: 'Configuration Flags' },
    { id: 'api-endpoints',   label: 'API Endpoints'       },
    { id: 'utility-scripts', label: 'Utility Scripts'     },
    { id: 'system-reset',    label: 'System Reset'        },
];

function DocsPanel({ showSnackbar, fetchModels, fetchInstances, baseUrl, copyToClipboard, apiKeys, isMobile }) {
    // Heading inside the Endpoint list; a sheet on phones styles it as a label.
    const group = (name) => (isMobile ? name : `─── ${name} ───`);
    const [activeDocSection, setActiveDocSection] = useKept('docs.activeDocSection', () => {
        const saved = localStorage.getItem('docsActiveSection');
        // api-permissions was folded into api-endpoints — redirect any
        // stale-localStorage users so they don't land on a missing section.
        if (saved === 'api-permissions') return 'api-endpoints';
        // n8n, then the automation engine, were replaced by Argus (the
        // background agent): send stale-localStorage users to its section.
        if (saved === 'n8n' || saved === 'automation') return 'argus';
        // Pi (pi.dev) was replaced by omp (omp.sh).
        if (saved === 'pi-setup') return 'omp-setup';
        // Guard against a removed section id lingering in localStorage (e.g.
        // a dropped section) so users don't land on a blank panel.
        if (saved && DOC_SECTIONS.some(s => s.id === saved)) return saved;
        return 'quick-start';
    });
    useEffect(() => {
        try { localStorage.setItem('docsActiveSection', activeDocSection); } catch (_) {}
    }, [activeDocSection]);

    // API Builder state
    const [apiBuilderEndpoint, setApiBuilderEndpoint] = useKept('docs.apiBuilderEndpoint', '/api/chat');
    const [apiBuilderLang, setApiBuilderLang] = useKept('docs.apiBuilderLang', 'curl');
    const [apiBuilderAuthType, setApiBuilderAuthType] = useKept('docs.apiBuilderAuthType', 'bearer');
    const [piSelectedKeyId, setPiSelectedKeyId] = useKept('docs.piSelectedKeyId', '');
    const [piRevealKey, setPiRevealKey] = useKept('docs.piRevealKey', true); // default revealed: the snippet is meant to be copied as-is
    const [resetDialogOpen, setResetDialogOpen] = useKept('docs.resetDialogOpen', false);
    const [resetConfirmation, setResetConfirmation] = useKept('docs.resetConfirmation', '');
    const [resetChecked, setResetChecked] = useKept('docs.resetChecked', false);

    // Building the examples table is the expensive part of this tab: only when
    // the picked endpoint, language or auth type changes.
    const apiCode = useMemo(
        () => (activeDocSection === 'api-builder'
            ? getApiCode({ baseUrl, endpoint: apiBuilderEndpoint, lang: apiBuilderLang, authType: apiBuilderAuthType })
            : ''),
        [activeDocSection, baseUrl, apiBuilderEndpoint, apiBuilderLang, apiBuilderAuthType]
    );

    const closeReset = () => {
        setResetDialogOpen(false);
        setResetConfirmation('');
        setResetChecked(false);
    };
    useBackClose(isMobile && resetDialogOpen, closeReset);

    const handleSystemReset = () => {
        if (!resetChecked || resetConfirmation !== 'RESET') {
            showSnackbar('Please confirm by checking the box and typing "RESET"', 'error');
            return;
        }

        showSnackbar('Initiating system reset...', 'warning');
        fetch('/api/system/reset', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirmation: resetConfirmation })
        })
        .then(response => {
            if (!response.ok) {
                return response.json().then(err => { throw new Error(err.error || 'Reset failed'); });
            }
            return response.json();
        })
        .then(data => {
            showSnackbar(data.message, 'success');
            closeReset();
            fetchModels();
            fetchInstances();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    return (
        <>
        <div className="flex flex-col gap-4">
            {/* Tailwind page header in the same vocabulary
                as the other rebuilt panels (Logs, Users,
                Apps, My Models). The accordions below
                inherit theme via Phase 3 MUI overrides. */}
            <div
                className="flex items-center gap-3 rounded-xl border px-4 py-3 phone:hidden"
                style={{
                    backgroundColor: 'var(--surface-primary)',
                    borderColor: 'var(--border-primary)',
                }}
            >
                <span
                    className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg"
                    style={{ backgroundColor: 'var(--accent-muted)', color: 'var(--accent-primary)' }}
                >
                    <LucideBookOpen size={20} strokeWidth={1.75} />
                </span>
                <div className="min-w-0">
                    <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        Documentation &amp; API Reference
                    </div>
                    <div className="text-[0.7rem]" style={{ color: 'var(--text-tertiary)' }}>
                        Complete guide to getting started, API usage, and configuration
                    </div>
                </div>
            </div>
        <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 2.5, alignItems: 'flex-start' }}>
            {isMobile && (
                <label className="mpick">
                    <select aria-label="Section" value={activeDocSection} onChange={(e) => { setActiveDocSection(e.target.value); scrollToTop(); }}>
                        {DOC_SECTIONS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                    </select>
                    <LucideChevronDown size={18} strokeWidth={1.75} aria-hidden="true" />
                </label>
            )}
            {/* Left rail — section list. Sticky on desktop so the
                nav stays visible while the user reads a section. */}
            {!isMobile && <Box
                component="nav"
                aria-label="Documentation sections"
                sx={{
                    width: { xs: '100%', md: 220 },
                    flexShrink: 0,
                    position: { xs: 'static', md: 'sticky' },
                    top: { xs: 'auto', md: 16 },
                    bgcolor: 'var(--bg-tertiary)',
                    border: '1px solid var(--border-primary)',
                    borderRadius: 2,
                    p: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.25,
                }}
            >
                {DOC_SECTIONS.map((s) => {
                    const active = activeDocSection === s.id;
                    return (
                        <Box
                            key={s.id}
                            component="button"
                            type="button"
                            onClick={() => setActiveDocSection(s.id)}
                            sx={docNavItemSx(active)}
                        >
                            <span>{s.label}</span>
                        </Box>
                    );
                })}
            </Box>}

            {/* Section pane — only the active section renders
                below; everything else is unmounted. */}
            <Box sx={{ flex: 1, minWidth: 0, width: '100%' }}>
            {/* Quick Start Guide */}
            {activeDocSection === 'quick-start' && (
            <Box className="doc" sx={docSectionSx}>
                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Quick Start</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Get up and running in 3 steps</Typography>
                        </Box>
                    </Box>

                </Box>
                <Box className="doc__body" sx={docSectionBodySx}>
                    {/* Condensed 3-step flow */}
                    <Grid container spacing={2}>
                        <Grid item xs={12} md={4}>
                            <Box className="doc__card" sx={{ p: 2, bgcolor: 'var(--accent-muted)', borderRadius: 2, height: '100%', border: '1px solid var(--accent-muted)' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                                    <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'var(--accent-primary)', color: 'var(--accent-ink, #fff)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700 }}>1</Box>
                                    <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem' }}>Load Model</Typography>
                                </Box>
                                <Typography variant="body2" sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                                    <strong style={{ color: 'var(--text-primary)' }}>Discover</strong> → Download → <strong style={{ color: 'var(--text-primary)' }}>My Models</strong> → Load
                                    <Box component="span" sx={{ display: 'block', mt: '2px', fontSize: { xs: '13px', md: '0.72rem' } }}>Filter Discover by <em>Runs on</em> to see only models an installed engine can run; manage engines (on/off, upgrade, uninstall) under My Models → Inference engines.</Box>
                                </Typography>
                            </Box>
                        </Grid>
                        <Grid item xs={12} md={4}>
                            <Box className="doc__card" sx={{ p: 2, bgcolor: 'var(--accent-muted)', borderRadius: 2, height: '100%', border: '1px solid var(--accent-muted)' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                                    <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'var(--accent-primary)', color: 'var(--accent-ink, #fff)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700 }}>2</Box>
                                    <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem' }}>Choose Interface</Typography>
                                </Box>
                                <Typography variant="body2" sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                                    <strong style={{ color: 'var(--text-primary)' }}>AI Chat</strong> for web • <strong style={{ color: 'var(--text-primary)' }}>omp</strong> for terminal • <strong style={{ color: 'var(--text-primary)' }}>API</strong> for code
                                </Typography>
                            </Box>
                        </Grid>
                        <Grid item xs={12} md={4}>
                            <Box className="doc__card" sx={{ p: 2, bgcolor: 'rgba(34, 197, 94, 0.08)', borderRadius: 2, height: '100%', border: '1px solid rgba(34, 197, 94, 0.15)' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                                    <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'var(--accent-primary)', color: 'var(--accent-ink, #fff)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700 }}>3</Box>
                                    <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem' }}>Create API Key</Typography>
                                </Box>
                                <Typography variant="body2" sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                                    <strong style={{ color: 'var(--text-primary)' }}>API Keys</strong> tab → Create → Copy credentials
                                </Typography>
                            </Box>
                        </Grid>
                    </Grid>

                    {/* Interface quick reference */}
                    <Box className="doc__card" sx={{ mt: 2.5, p: 2, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <TableContainer>
                            <Table size="small" className="doc__table" sx={compactTableSx}>
                                <TableHead>
                                    <TableRow>
                                        <TableCell sx={{ width: 100 }}>Interface</TableCell>
                                        <TableCell>Setup / URL</TableCell>
                                        <TableCell sx={{ width: 180 }}>Best For</TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    <TableRow>
                                        <TableCell sx={{ fontWeight: 600, color: 'var(--accent-primary)' }}>AI Chat</TableCell>
                                        <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>https://localhost:3002</TableCell>
                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>Web chat interface with streaming</TableCell>
                                    </TableRow>
                                    <TableRow>
                                        <TableCell sx={{ fontWeight: 600, color: 'var(--accent-primary)' }}>omp</TableCell>
                                        <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>curl -fsSk -H "Authorization: Bearer $MODELSERVER_API_KEY" {baseUrl}/api/omp/install | bash</TableCell>
                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>Terminal agent (see omp setup)</TableCell>
                                    </TableRow>
                                    <TableRow>
                                        <TableCell sx={{ fontWeight: 600, color: 'var(--success)' }}>Direct API</TableCell>
                                        <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{baseUrl}/api/chat</TableCell>
                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>Integrations</TableCell>
                                    </TableRow>
                                    <TableRow>
                                        <TableCell sx={{ fontWeight: 600, color: 'var(--success)' }}>OpenAI API</TableCell>
                                        <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{baseUrl}/v1</TableCell>
                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>SDKs &amp; agent harnesses — model <code>auto</code> runs parallel agents across every loaded model</TableCell>
                                    </TableRow>
                                </TableBody>
                            </Table>
                        </TableContainer>
                    </Box>

                    {/* Core memory */}
                    <Box className="doc__card" sx={{ mt: 2, p: 1.75, bgcolor: 'rgba(56, 189, 248, 0.06)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.82rem', mb: 0.5 }}>It remembers and gets faster ✨</Typography>
                        <Typography variant="body2" sx={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                            As you work (web <em>or</em> omp), the assistant keeps one living <strong style={{ color: 'var(--text-primary)' }}>core memory</strong> per kind of work — research, coding, security analysis, data analysis, documents, media, scheduled work. Each finished task updates that theme&apos;s stats, proven approach and lessons, and from the second task on the model rewrites the theme&apos;s playbook. The next task of the same kind starts from it, so repeat work needs fewer tool calls. A plain question or greeting recalls nothing. Browse, pause, add your own guidance to, or reset a theme in the <strong style={{ color: 'var(--text-primary)' }}>Memory</strong> tab; turn it off with the <strong style={{ color: 'var(--text-primary)' }}>Core memory</strong> switch in the chat app&apos;s Settings. omp shares the same memory.
                        </Typography>
                    </Box>

                </Box>
            </Box>
            )}

            {/* API Builder */}
            {activeDocSection === 'api-builder' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>API Code Builder</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Generate code snippets for any endpoint</Typography>
                        </Box>
                    </Box>

                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>
                    <Box className="doc__card" sx={{ p: 2, bgcolor: 'var(--bg-tertiary)', border: '1px solid var(--border-secondary)', borderRadius: 2 }}>
                        <Grid container spacing={2}>
                            <Grid item xs={12} md={6}>
                                <FormControl fullWidth size="small">
                                    <InputLabel>Endpoint</InputLabel>
                                    <Select
                                        value={apiBuilderEndpoint || '/api/chat'}
                                        onChange={(e) => setApiBuilderEndpoint(e.target.value)}
                                        label="Endpoint"
                                    >
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Chat & Completion')}</MenuItem>
                                        <MenuItem value="/api/chat">POST /api/chat - Simple Chat</MenuItem>
                                        <MenuItem value="/api/chat/stream">POST /api/chat/stream - Streaming Chat (SSE)</MenuItem>
                                        <MenuItem value="/api/chat/upload">POST /api/chat/upload - Upload File for Chat</MenuItem>
                                        <MenuItem value="/api/attachments/:id">GET /api/attachments/:id - Fetch Attachment Bytes</MenuItem>
                                        <MenuItem value="/api/attachments/:id/meta">GET /api/attachments/:id/meta - Fetch Attachment Metadata</MenuItem>
                                        <MenuItem value="/api/complete">POST /api/complete - Text Completion</MenuItem>
                                        <MenuItem value="/api/chat/continuation/:conversationId">GET /api/chat/continuation/:id - Get Continuation Queue</MenuItem>
                                        <MenuItem value="/api/chat/continuation/:conversationId/delete">DELETE /api/chat/continuation/:id - Clear Continuation Queue</MenuItem>
                                        <MenuItem value="/api/chat/capacity">GET /api/chat/capacity - Free Slots per Loaded Model</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Authentication')}</MenuItem>
                                        <MenuItem value="/api/auth/has-users">GET /api/auth/has-users - Check If Users Exist</MenuItem>
                                        <MenuItem value="/api/auth/register">POST /api/auth/register - Register User</MenuItem>
                                        <MenuItem value="/api/auth/login">POST /api/auth/login - Login</MenuItem>
                                        <MenuItem value="/api/auth/logout">POST /api/auth/logout - Logout</MenuItem>
                                        <MenuItem value="/api/auth/me">GET /api/auth/me - Get Current User</MenuItem>
                                        <MenuItem value="/api/auth/password">PUT /api/auth/password - Change Password</MenuItem>
                                        <MenuItem value="/api/auth/reset-password">POST /api/auth/reset-password - Reset Password (Self-Service)</MenuItem>
                                        <MenuItem value="/api/me/preferences">GET/PUT /api/me/preferences - Per-User UI Preferences</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Models')}</MenuItem>
                                        <MenuItem value="/api/models">GET /api/models - List Models</MenuItem>
                                        <MenuItem value="/api/models/pull">POST /api/models/pull - Download Model</MenuItem>
                                        <MenuItem value="/api/models/:name/load">POST /api/models/:modelName/load - Load Model</MenuItem>
                                        <MenuItem value="/api/models/load-hf">POST /api/models/load-hf - Load HF Repo (sglang / vLLM / auto)</MenuItem>
                                        <MenuItem value="/api/engines">GET /api/engines - Inference Engines + Hardware</MenuItem>
                                        <MenuItem value="/api/engines/plan">POST /api/engines/plan - Rank Engines for a Model</MenuItem>
                                        <MenuItem value="/api/engines/instances">GET /api/engines/instances - Strata / vLLM Instances</MenuItem>
                                        <MenuItem value="/api/engines/instances/:name">DELETE /api/engines/instances/:name - Stop Strata / vLLM Instance</MenuItem>
                                        <MenuItem value="/api/engines/strata/load">POST /api/engines/strata/load - Start a Strata Model</MenuItem>
                                        <MenuItem value="/api/engines/vllm/load">POST /api/engines/vllm/load - Start HF Repo on vLLM</MenuItem>
                                        <MenuItem value="/api/engines/:id/install">POST /api/engines/:id/install - Install Engine Image (Admin)</MenuItem>
                                        <MenuItem value="/api/engines/:id/enable">PUT /api/engines/:id - Turn Engine On / Off (Admin)</MenuItem>
                                        <MenuItem value="/api/engines/:id/remove">DELETE /api/engines/:id - Remove Old Versions / Uninstall (Admin)</MenuItem>
                                        <MenuItem value="/api/engines/upgrades">GET /api/engines/upgrades - Upgrade Status</MenuItem>
                                        <MenuItem value="/api/engines/:id/releases">GET /api/engines/:id/releases - Upstream Releases</MenuItem>
                                        <MenuItem value="/api/engines/:id/upgrade">POST /api/engines/:id/upgrade - Upgrade Engine (Admin)</MenuItem>
                                        <MenuItem value="/api/engines/upgrade-all">POST /api/engines/upgrade-all - Upgrade Every Engine (Admin)</MenuItem>
                                        <MenuItem value="/api/engines/upgrade/cancel">POST /api/engines/upgrade/cancel - Cancel Upgrade (Admin)</MenuItem>
                                        <MenuItem value="/api/engines/:id/rollback">POST /api/engines/:id/rollback - Roll Back Engine (Admin)</MenuItem>
                                        <MenuItem value="/api/models/:name/ngram-table">GET /api/models/:name/ngram-table - N-gram Table Placement</MenuItem>
                                        <MenuItem value="/api/models/:name">DELETE /api/models/:modelName - Delete Model</MenuItem>
                                        <MenuItem value="/api/models/hf-cache">GET /api/models/hf-cache - List HuggingFace Cache</MenuItem>
                                        <MenuItem value="/api/models/hf-cache/:dirName">DELETE /api/models/hf-cache/:dirName - Delete One Cached Repo</MenuItem>
                                        <MenuItem value="/api/model-configs">GET /api/model-configs - List All Model Configs</MenuItem>
                                        <MenuItem value="/api/model-configs/:modelName">GET /api/model-configs/:name - Get Model Config</MenuItem>
                                        <MenuItem value="/api/model-configs/:modelName/update">PUT /api/model-configs/:name - Update Model Config</MenuItem>
                                        <MenuItem value="/api/huggingface/search">GET /api/huggingface/search - Search HuggingFace</MenuItem>
                                        <MenuItem value="/api/huggingface/files/:owner/:repo">GET /api/huggingface/files/:owner/:repo - List HuggingFace Files</MenuItem>
                                        <MenuItem value="/api/huggingface/repo-size/:owner/:repo">GET /api/huggingface/repo-size/:owner/:repo - HF Repo Size</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Downloads')}</MenuItem>
                                        <MenuItem value="/api/downloads">GET /api/downloads - List Active Downloads</MenuItem>
                                        <MenuItem value="/api/downloads/:downloadId">DELETE /api/downloads/:id - Cancel Download</MenuItem>
                                        <MenuItem value="/api/downloads/partial">GET /api/downloads/partial - List Incomplete Downloads</MenuItem>
                                        <MenuItem value="/api/models/:name/partial">DELETE /api/models/:modelName/partial - Discard Incomplete Download</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Instances')}</MenuItem>
                                        <MenuItem value="/api/sglang/instances">GET /api/sglang/instances - List sglang Instances</MenuItem>
                                        <MenuItem value="/api/sglang/instances/:name">DELETE /api/sglang/instances/:modelName - Stop sglang Instance</MenuItem>
                                        <MenuItem value="/api/sglang/instances/:name/slots">GET /api/sglang/instances/:modelName/slots - Get KV Cache Slots</MenuItem>
                                        <MenuItem value="/api/sglang/instances/:name/slots/clear">POST /api/sglang/instances/:name/slots/clear - Clear KV Cache</MenuItem>
                                        <MenuItem value="/api/instances/live-stats">GET /api/instances/live-stats - Live Model Statistics</MenuItem>
                                        <MenuItem value="/api/llamacpp/instances">GET /api/llamacpp/instances - List llama.cpp Instances</MenuItem>
                                        <MenuItem value="/api/llamacpp/instances/:name">DELETE /api/llamacpp/instances/:modelName - Stop llama.cpp Instance</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('System Prompts')}</MenuItem>
                                        <MenuItem value="/api/system-prompts">GET /api/system-prompts - List System Prompts</MenuItem>
                                        <MenuItem value="/api/system-prompts/:modelName">GET /api/system-prompts/:name - Get System Prompt</MenuItem>
                                        <MenuItem value="/api/system-prompts/:modelName/update">PUT /api/system-prompts/:name - Update System Prompt</MenuItem>
                                        <MenuItem value="/api/system-prompts/:modelName/delete">DELETE /api/system-prompts/:name - Delete System Prompt</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('System')}</MenuItem>
                                        <MenuItem value="/api/system/resources">GET /api/system/resources - System Hardware Info</MenuItem>
                                        <MenuItem value="/api/model-roles">GET /api/model-roles - Two-Model Roles (server default)</MenuItem>
                                        <MenuItem value="/api/model-roles/update">PUT /api/model-roles - Set Two-Model Roles (Admin)</MenuItem>
                                        <MenuItem value="/api/logs">GET /api/logs - Process Log History (backfill)</MenuItem>
                                        <MenuItem value="/api/system/optimal-settings">POST /api/system/optimal-settings - Calculate Settings</MenuItem>
                                        <MenuItem value="/api/system/reset">POST /api/system/reset - System Reset (Admin)</MenuItem>
                                        <MenuItem value="/api/system/tools-catalog">GET /api/system/tools-catalog - Native Tools Catalog</MenuItem>
                                        <MenuItem value="/api/system/egress-proxy">GET /api/system/egress-proxy - Egress Proxy Stats (Admin)</MenuItem>
                                        <MenuItem value="/api/system/web-route">GET /api/system/web-route - Tor Routing Status (Admin)</MenuItem>
                                        <MenuItem value="/api/system/web-route/clear">POST /api/system/web-route/clear - Reset Tor Site Memory (Admin)</MenuItem>
                                        <MenuItem value="/api/system-settings">GET/PUT /api/system-settings - Server Settings (Admin)</MenuItem>
                                        <MenuItem value="/api/system-settings/public">GET /api/system-settings/public - Public Settings Subset</MenuItem>
                                        <MenuItem value="/api/sandbox/run-code">POST /api/sandbox/run-code - Sandboxed Python Eval</MenuItem>
                                        <MenuItem value="/api/tool-artifacts/:runId/:filename">GET /api/tool-artifacts/:runId/:filename - Download Tool Artifact</MenuItem>
                                        <MenuItem value="/api/docs">GET /api/docs - DevDocs Reference Lookup</MenuItem>
                                        <MenuItem value="/v1/chat/completions">POST /v1/chat/completions - OpenAI-Compatible Chat (model or "auto" pool)</MenuItem>
                                        <MenuItem value="/v1/completions">POST /v1/completions - OpenAI-Compatible Text Completion</MenuItem>
                                        <MenuItem value="/v1/models">GET /v1/models - Loaded Models + Concurrency</MenuItem>
                                        <MenuItem value="/v1/capacity">GET /v1/capacity - Parallel Slots per Model (for agent harnesses)</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Search & Web Scraping')}</MenuItem>
                                        <MenuItem value="/api/search">GET /api/search - Web Search</MenuItem>
                                        <MenuItem value="/api/url/fetch">POST /api/url/fetch - Fetch URLs (Chat Feature)</MenuItem>
                                        <MenuItem value="/api/playwright/fetch">POST /api/playwright/fetch - Fetch Webpage (Playwright)</MenuItem>
                                        <MenuItem value="/api/playwright/interact">POST /api/playwright/interact - Interact with Page</MenuItem>
                                        <MenuItem value="/api/playwright/status">GET /api/playwright/status - Playwright Status</MenuItem>
                                        <MenuItem value="/api/link-preview">GET /api/link-preview - Page Preview Image</MenuItem>
                                        <MenuItem value="/api/browser-agent/shots/:runId/:file">GET /api/browser-agent/shots/:runId/:file - Browser Agent Screenshot</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Conversations')}</MenuItem>
                                        <MenuItem value="/api/conversations">GET /api/conversations - List Conversations</MenuItem>
                                        <MenuItem value="/api/conversations/create">POST /api/conversations - Create Conversation</MenuItem>
                                        <MenuItem value="/api/conversations/:id">GET /api/conversations/:id - Get Conversation</MenuItem>
                                        <MenuItem value="/api/conversations/:id/update">PUT /api/conversations/:id - Update Conversation</MenuItem>
                                        <MenuItem value="/api/conversations/:id/delete">DELETE /api/conversations/:id - Delete Conversation</MenuItem>
                                        <MenuItem value="/api/conversations/:id/messages">POST /api/conversations/:id/messages - Add Message</MenuItem>
                                        <MenuItem value="/api/memories">GET /api/memories - List Core Memory (per theme)</MenuItem>
                                        <MenuItem value="/api/memories/create">POST /api/memories - Set Theme Guidance (notes)</MenuItem>
                                        <MenuItem value="/api/memories/:id/get">GET /api/memories/:id - Get One Theme Memory</MenuItem>
                                        <MenuItem value="/api/memories/:id/update">PATCH /api/memories/:id - Edit Notes / Pause / Add Lesson</MenuItem>
                                        <MenuItem value="/api/memories/:id">DELETE /api/memories/:id - Reset One Theme</MenuItem>
                                        <MenuItem value="/api/memories/clear">DELETE /api/memories - Clear All Core Memory</MenuItem>
                                        <MenuItem value="/api/memories/recall">POST /api/memories/recall - Preview Recall for an Ask</MenuItem>
                                        <MenuItem value="/api/memories/stats">GET /api/memories/stats - Core Memory Stats</MenuItem>
                                        <MenuItem value="/api/memories/stats/stream">GET /api/memories/stats/stream - Live Stats Feed (SSE)</MenuItem>
                                        <MenuItem value="/api/memories/episodes">GET /api/memories/episodes - Archived Past Tasks</MenuItem>
                                        <MenuItem value="/api/memories/self-correct">POST /api/memories/self-correct - Run Self-Correction Now</MenuItem>
                                        <MenuItem value="/api/conversations/:id/streaming">GET /api/conversations/:id/streaming - Streaming Status</MenuItem>
                                        <MenuItem value="/api/conversations/:id/streaming/cancel">DELETE /api/conversations/:id/streaming - Cancel Stream</MenuItem>
                                        <MenuItem value="/api/conversations/:id/turns">POST /api/conversations/:id/turns - Start a Parallel Turn</MenuItem>
                                        <MenuItem value="/api/conversations/:id/turns/list">GET /api/conversations/:id/turns - List Parallel Turns</MenuItem>
                                        <MenuItem value="/api/conversations/:id/turns/:jobId">DELETE /api/conversations/:id/turns/:jobId - Claim / Cancel Parallel Turn</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Apps Management')}</MenuItem>
                                        <MenuItem value="/api/apps">GET /api/apps - List Apps</MenuItem>
                                        <MenuItem value="/api/apps/:name/start">POST /api/apps/:name/start - Start App</MenuItem>
                                        <MenuItem value="/api/apps/:name/stop">POST /api/apps/:name/stop - Stop App</MenuItem>
                                        <MenuItem value="/api/apps/:name/restart">POST /api/apps/:name/restart - Restart App</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Agents')}</MenuItem>
                                        <MenuItem value="/api/agents">GET /api/agents - List Agents</MenuItem>
                                        <MenuItem value="/api/agents/create">POST /api/agents - Create Agent</MenuItem>
                                        <MenuItem value="/api/agents/:id">GET /api/agents/:id - Get Agent</MenuItem>
                                        <MenuItem value="/api/agents/:id/update">PUT /api/agents/:id - Update Agent</MenuItem>
                                        <MenuItem value="/api/agents/:id/delete">DELETE /api/agents/:id - Delete Agent</MenuItem>
                                        <MenuItem value="/api/agents/:id/regenerate-key">POST /api/agents/:id/regenerate-key - Regenerate Agent Key</MenuItem>
                                        <MenuItem value="/api/agent-permissions">GET/PUT /api/agent-permissions - Manage Agent Permissions</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Skills')}</MenuItem>
                                        <MenuItem value="/api/skills">GET /api/skills - List Skills</MenuItem>
                                        <MenuItem value="/api/skills/create">POST /api/skills - Create Skill</MenuItem>
                                        <MenuItem value="/api/skills/:id">GET /api/skills/:id - Get Skill</MenuItem>
                                        <MenuItem value="/api/skills/:id/update">PUT /api/skills/:id - Update Skill</MenuItem>
                                        <MenuItem value="/api/skills/:id/delete">DELETE /api/skills/:id - Delete Skill</MenuItem>
                                        <MenuItem value="/api/skills/:skillName/execute">POST /api/skills/:skillName/execute - Execute Skill</MenuItem>
                                        <MenuItem value="/api/agents/skills/available">GET /api/agents/skills/available - Available Skills</MenuItem>
                                        <MenuItem value="/api/agents/skills/discover">GET /api/agents/skills/discover - Discover Skills</MenuItem>
                                        <MenuItem value="/api/agents/skills/recommend">POST /api/agents/skills/recommend - Recommend Skills</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Markdown Skills')}</MenuItem>
                                        <MenuItem value="/api/markdown-skills">GET /api/markdown-skills - List Markdown Skills</MenuItem>
                                        <MenuItem value="/api/markdown-skills/create">POST /api/markdown-skills - Create Markdown Skill</MenuItem>
                                        <MenuItem value="/api/markdown-skills/:id">GET /api/markdown-skills/:id - Get Markdown Skill</MenuItem>
                                        <MenuItem value="/api/markdown-skills/:id/update">PUT /api/markdown-skills/:id - Update Markdown Skill</MenuItem>
                                        <MenuItem value="/api/markdown-skills/:id/delete">DELETE /api/markdown-skills/:id - Delete Markdown Skill</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Tasks')}</MenuItem>
                                        <MenuItem value="/api/tasks">GET /api/tasks - List Tasks</MenuItem>
                                        <MenuItem value="/api/tasks/create">POST /api/tasks - Create Task</MenuItem>
                                        <MenuItem value="/api/tasks/:id">GET /api/tasks/:id - Get Task</MenuItem>
                                        <MenuItem value="/api/tasks/:id/update">PUT /api/tasks/:id - Update Task</MenuItem>
                                        <MenuItem value="/api/tasks/:id/delete">DELETE /api/tasks/:id - Delete Task</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('File Operations')}</MenuItem>
                                        <MenuItem value="/api/agent/file/read">POST /api/agent/file/read - Read File</MenuItem>
                                        <MenuItem value="/api/agent/file/write">POST /api/agent/file/write - Write File</MenuItem>
                                        <MenuItem value="/api/agent/file/delete">POST /api/agent/file/delete - Delete File</MenuItem>
                                        <MenuItem value="/api/agent/file/list">POST /api/agent/file/list - List Directory</MenuItem>
                                        <MenuItem value="/api/agent/file/move">POST /api/agent/file/move - Move/Rename File</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('User Management (Admin)')}</MenuItem>
                                        <MenuItem value="/api/users">GET /api/users - List Users</MenuItem>
                                        <MenuItem value="/api/users/create">POST /api/users - Create User</MenuItem>
                                        <MenuItem value="/api/users/invite">POST /api/users/invite - Invite User by Email</MenuItem>
                                        <MenuItem value="/api/users/:id">PUT /api/users/:id - Update User</MenuItem>
                                        <MenuItem value="/api/users/:id/disable">PUT /api/users/:id/disable - Disable User</MenuItem>
                                        <MenuItem value="/api/users/:id/enable">PUT /api/users/:id/enable - Enable User</MenuItem>
                                        <MenuItem value="/api/users/:id/delete">DELETE /api/users/:id - Delete User</MenuItem>
                                        <MenuItem value="/api/users/:username/reset-password">POST /api/users/:username/reset-password - Admin Reset Password</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('API Keys (Admin)')}</MenuItem>
                                        <MenuItem value="/api/api-keys">GET /api/api-keys - List API Keys</MenuItem>
                                        <MenuItem value="/api/api-keys/create">POST /api/api-keys - Create API Key</MenuItem>
                                        <MenuItem value="/api/api-keys/:id">PUT /api/api-keys/:id - Update API Key</MenuItem>
                                        <MenuItem value="/api/api-keys/:id/revoke">POST /api/api-keys/:id/revoke - Revoke API Key</MenuItem>
                                        <MenuItem value="/api/api-keys/:id/delete">DELETE /api/api-keys/:id - Delete API Key</MenuItem>
                                        <MenuItem value="/api/api-keys/:id/clear-usage">POST /api/api-keys/:id/clear-usage - Clear Usage Stats</MenuItem>
                                        <MenuItem value="/api/api-keys/:id/stats">GET /api/api-keys/:id/stats - Get Key Stats</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('omp (Terminal Agent)')}</MenuItem>
                                        <MenuItem value="/api/omp/install">GET /api/omp/install - omp auto-installer (curl | bash)</MenuItem>
                                        <MenuItem value="/api/omp/install.ps1">GET /api/omp/install.ps1 - omp auto-installer for native Windows (PowerShell, no WSL)</MenuItem>
                                        <MenuItem value="/api/omp/extension/modelserver.ts">GET /api/omp/extension/modelserver.ts - omp extension source</MenuItem>
                                        <MenuItem value="/api/omp/extension/package.json">GET /api/omp/extension/package.json - omp extension manifest</MenuItem>
                                        <MenuItem value="/api/omp/pair">GET /api/omp/pair - Two-Model Pair Status for omp</MenuItem>
                                        <MenuItem value="/api/omp/assistant/jobs">POST /api/omp/assistant/jobs - Hand Jobs to the Assistant Model</MenuItem>
                                        <MenuItem value="/api/omp/assistant/jobs/get">GET /api/omp/assistant/jobs - Poll / Await Assistant Results</MenuItem>
                                        <MenuItem value="/api/omp/summarize">POST /api/omp/summarize - Compaction Summary on the Fast Model</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Sandbox Workspaces')}</MenuItem>
                                        <MenuItem value="/api/agent-workspaces">GET /api/agent-workspaces - List Sandbox Workspaces</MenuItem>
                                        <MenuItem value="/api/agent-workspaces/file">GET/POST /api/agent-workspaces/file - Download / Upload Workspace File</MenuItem>
                                        <MenuItem value="/api/agent-workspaces/inventory">GET /api/agent-workspaces/inventory - Workspace File Inventory</MenuItem>
                                        <MenuItem value="/api/agent-workspaces/:owner/:bucket">DELETE /api/agent-workspaces/:owner/:bucket - Delete Workspace</MenuItem>
                                        <MenuItem value="/api/agent-workspaces/clear">DELETE /api/agent-workspaces - Clear All Workspaces</MenuItem>
                                        <MenuItem disabled className="doc__group" sx={{ fontWeight: 600, opacity: 1 }}>{group('Argus (Background Agent)')}</MenuItem>
                                        <MenuItem value="/api/argus">GET /api/argus - Snapshot (Tasks, Rules, Schedules, Log)</MenuItem>
                                        <MenuItem value="/api/argus/summary">GET /api/argus/summary - Counts (Approvals, Running, Waiting, Stuck)</MenuItem>
                                        <MenuItem value="/api/argus/events">GET /api/argus/events - Live Events (SSE)</MenuItem>
                                        <MenuItem value="/api/argus/jobs">POST /api/argus/jobs - Create Task (and Follow It)</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id">GET /api/argus/jobs/:id - Get Task with Step Results</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/approve">POST /api/argus/jobs/:id/approve - Approve Waiting Step</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/decline">POST /api/argus/jobs/:id/decline - Decline Waiting Step</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/pause">POST /api/argus/jobs/:id/pause - Pause Task</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/resume">POST /api/argus/jobs/:id/resume - Resume / Start Task</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/retry">POST /api/argus/jobs/:id/retry - Retry Failed Step / Keep Going</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/skip">POST /api/argus/jobs/:id/skip - Skip Failed Step / Accept As It Is</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/persist">POST /api/argus/jobs/:id/persist - Persistent Mode On / Off</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/delete">DELETE /api/argus/jobs/:id - End / Remove Task</MenuItem>
                                        <MenuItem value="/api/argus/jobs/clear">DELETE /api/argus/jobs?done=1 - Clear Finished Tasks</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/steps">POST /api/argus/jobs/:id/steps - Add Step</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/steps/:i">DELETE /api/argus/jobs/:id/steps/:i - Remove Step</MenuItem>
                                        <MenuItem value="/api/argus/jobs/:id/steps/:i/hold">POST /api/argus/jobs/:id/steps/:i/hold - Ask Before One Step</MenuItem>
                                        <MenuItem value="/api/argus/rules">PUT /api/argus/rules - Set Permissions (do / tell / ask)</MenuItem>
                                        <MenuItem value="/api/argus/access/:id">PUT /api/argus/access/:id - Set Connection</MenuItem>
                                        <MenuItem value="/api/argus/access/:id/test">POST /api/argus/access/:id/test - Test Telegram / Slack</MenuItem>
                                        <MenuItem value="/api/argus/schedules">POST /api/argus/schedules - Create Schedule</MenuItem>
                                        <MenuItem value="/api/argus/schedules/:id">PUT /api/argus/schedules/:id - Update / Pause Schedule</MenuItem>
                                        <MenuItem value="/api/argus/schedules/:id/delete">DELETE /api/argus/schedules/:id - Delete Schedule</MenuItem>
                                        <MenuItem value="/api/argus/schedules/:id/run">POST /api/argus/schedules/:id/run - Run Schedule Now</MenuItem>
                                        <MenuItem value="/api/argus/prefs">PUT /api/argus/prefs - Preferences</MenuItem>
                                        <MenuItem value="/api/argus/chat">POST /api/argus/chat - Send a Task or Question to Argus</MenuItem>
                                        <MenuItem value="/api/argus/chat/stop">POST /api/argus/chat/stop - Stop Reply</MenuItem>
                                        <MenuItem value="/api/argus/chat/clear">DELETE /api/argus/chat - Clear the Exchange with Argus</MenuItem>
                                        <MenuItem value="/api/argus/plans/:msgId/start">POST /api/argus/plans/:msgId/start - Start Plan</MenuItem>
                                        <MenuItem value="/api/argus/plans/:msgId/discard">POST /api/argus/plans/:msgId/discard - Discard Plan</MenuItem>
                                        <MenuItem value="/api/argus/send">POST /api/argus/send - Send a Chat to Argus</MenuItem>
                                        <MenuItem value="/api/argus/chats">GET /api/argus/chats - Saved Chats Picker</MenuItem>
                                        <MenuItem value="/api/argus/erase">DELETE /api/argus - Erase All Argus Data</MenuItem>
                                    </Select>
                                </FormControl>
                            </Grid>
                            <Grid item xs={12} md={4}>
                                <FormControl fullWidth size="small">
                                    <InputLabel>Language</InputLabel>
                                    <Select
                                        value={apiBuilderLang || 'curl'}
                                        onChange={(e) => setApiBuilderLang(e.target.value)}
                                        label="Language"
                                    >
                                        <MenuItem value="curl">cURL</MenuItem>
                                        <MenuItem value="python">Python</MenuItem>
                                        <MenuItem value="powershell">PowerShell</MenuItem>
                                        <MenuItem value="javascript">JavaScript (fetch)</MenuItem>
                                    </Select>
                                </FormControl>
                            </Grid>
                            <Grid item xs={12} md={2}>
                                <FormControl fullWidth size="small">
                                    <InputLabel>Auth Type</InputLabel>
                                    <Select
                                        value={apiBuilderAuthType}
                                        onChange={(e) => setApiBuilderAuthType(e.target.value)}
                                        label="Auth Type"
                                    >
                                        <MenuItem value="bearer">Bearer Token</MenuItem>
                                        <MenuItem value="apikey">API Key + Secret</MenuItem>
                                    </Select>
                                </FormControl>
                            </Grid>
                        </Grid>
                        <Box className="doc__builder" sx={{
                            mt: 2,
                            bgcolor: 'var(--bg-primary)',
                            border: '1px solid var(--border-primary)',
                            p: 2,
                            borderRadius: 1,
                            position: 'relative',
                        }}>
                            {isMobile ? (
                                <Button size="small" variant="outlined" startIcon={<ContentCopyIcon />} onClick={() => copyToClipboard(apiCode)} sx={{ mb: 1.5 }}>Copy code</Button>
                            ) : <IconButton
                                size="small"
                                sx={{
                                    position: 'absolute', top: 8, right: 8,
                                    color: 'var(--text-tertiary)',
                                    '&:hover': {
                                        color: 'var(--accent-primary)',
                                        bgcolor: 'var(--bg-hover)',
                                    },
                                }}
                                onClick={() => copyToClipboard(apiCode)}
                            >
                                <ContentCopyIcon sx={{ fontSize: 16 }} />
                            </IconButton>}
                            <Box component="pre" className="doc__code" sx={{
                                m: 0,
                                color: 'var(--accent-primary)',
                                fontSize: '0.75rem',
                                fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
                                overflow: 'auto',
                                pr: '40px',
                            }}>
                                {apiCode}
                            </Box>
                        </Box>
                    </Box>

                </Box>

            </Box>

            )}

            {/* omp setup */}
            {activeDocSection === 'omp-setup' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>omp setup</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Install omp (omp.sh) and connect it to this server</Typography>
                        </Box>
                    </Box>

                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>
                    <Box className="doc__card" sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            <strong style={{ color: 'var(--text-primary)' }}>omp</strong> (oh-my-pi, <a href="https://omp.sh" target="_blank" rel="noopener" style={{ color: 'var(--accent-secondary)' }}>omp.sh</a>) is a third-party coding agent for the terminal — a fork of Pi with a native core, shipped as one self-contained binary. The bundled extension below registers this server as an OpenAI-compatible provider and exposes every enabled skill as an omp tool. It replaces the earlier Pi (pi.dev) integration; the old <code>/api/pi/*</code> links still work and now install omp.
                        </Typography>
                    </Box>

                    {(() => {
                        const bearerKeys = (apiKeys || []).filter(k => k && k.bearerOnly && k.active !== false);
                        const selectedKey = bearerKeys.find(k => k.id === piSelectedKeyId) || null;
                        const keyForCmd = selectedKey ? selectedKey.key : '<your-bearer-key>';
                        // Default to the FULL key in the displayed command (piRevealKey
                        // starts true): users select-and-copy the visible text, and a
                        // first8…last4 mask silently produces a truncated key → 401.
                        // The eye toggle still lets them mask it (e.g. for screen-sharing).
                        const keyDisplay = selectedKey
                            ? (piRevealKey ? selectedKey.key : `${selectedKey.key.slice(0, 8)}…${selectedKey.key.slice(-4)}`)
                            : '<your-bearer-key>';
                        const cmdReveal = `export MODELSERVER_API_KEY="${keyDisplay}"\ncurl -fsSk -H "Authorization: Bearer $MODELSERVER_API_KEY" \\\n  ${baseUrl}/api/omp/install | bash && source ~/.bashrc`;
                        const cmdFull = `export MODELSERVER_API_KEY="${keyForCmd}"\ncurl -fsSk -H "Authorization: Bearer $MODELSERVER_API_KEY" \\\n  ${baseUrl}/api/omp/install | bash && source ~/.bashrc`;
                        // Native Windows (no WSL). Three branches, most robust first:
                        // PS 7+ uses -SkipCertificateCheck; 5.1 fetches with curl.exe
                        // (ships with Win10 1803+, talks SChannel directly — immune to
                        // the .NET TLS minefield); machines without curl.exe fall back
                        // to a compiled ICertificatePolicy (a scriptblock callback fires
                        // on a runspace-less thread and kills the handshake; the $null
                        // assignment clears a stale one from an earlier attempt).
                        // Braces are cuddled (`} elseif {`) so old consoles buffer the
                        // pasted block as ONE statement instead of erroring line-by-line.
                        const buildPsCmd = (key) => [
                            `$env:MODELSERVER_API_KEY = "${key}"`,
                            `$installerUrl = "${baseUrl}/api/omp/install.ps1"`,
                            `$authHeaders = @{ Authorization = "Bearer $($env:MODELSERVER_API_KEY)" }`,
                            `if ($PSVersionTable.PSVersion.Major -ge 6) {`,
                            `    Invoke-RestMethod $installerUrl -Headers $authHeaders -SkipCertificateCheck | Invoke-Expression`,
                            `} elseif (Get-Command curl.exe -ErrorAction SilentlyContinue) {`,
                            `    (curl.exe -skf -H "Authorization: Bearer $($env:MODELSERVER_API_KEY)" $installerUrl) -join "\`n" | Invoke-Expression`,
                            `} else {`,
                            `    [Net.ServicePointManager]::ServerCertificateValidationCallback = $null`,
                            `    if (-not ('TrustAllCertsPolicy' -as [type])) { Add-Type 'using System.Net;using System.Security.Cryptography.X509Certificates;public class TrustAllCertsPolicy:ICertificatePolicy{public bool CheckValidationResult(ServicePoint servicePoint,X509Certificate certificate,WebRequest request,int problem){return true;}}' }`,
                            `    [Net.ServicePointManager]::CertificatePolicy = New-Object TrustAllCertsPolicy`,
                            `    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072`,
                            `    Invoke-RestMethod $installerUrl -Headers $authHeaders | Invoke-Expression`,
                            `}`,
                        ].join('\n');
                        const psCmdReveal = buildPsCmd(keyDisplay);
                        const psCmdFull = buildPsCmd(keyForCmd);
                        const missingAgents = selectedKey && !(selectedKey.permissions || []).includes('agents');
                        return (
                            <>
                                <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                    <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>1. Pick a bearer-mode API key</Typography>
                                    {bearerKeys.length === 0 ? (
                                        <Box className="doc__note" sx={{ p: 1.25, bgcolor: 'rgba(251, 191, 36, 0.08)', borderRadius: 1, border: '1px solid rgba(251,191,36,0.2)' }}>
                                            <Typography sx={{ fontSize: '0.78rem', color: 'var(--warning)', mb: 0.5 }}>
                                                No bearer-mode keys yet.
                                            </Typography>
                                            <Typography sx={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                                Open the <strong style={{ color: 'var(--text-primary)' }}>API Keys</strong> tab → create a key with the <code>Bearer Only</code> flag and the <code>agents</code> permission (omp sends <code>Authorization: Bearer &lt;key&gt;</code>; standard key+secret pairs won&apos;t dispatch).
                                            </Typography>
                                        </Box>
                                    ) : (
                                        <>
                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                                <FormControl size="small" sx={{ flex: 1 }}>
                                                    <InputLabel sx={{ fontSize: '0.8rem' }}>Bearer key</InputLabel>
                                                    <Select
                                                        displayEmpty={isMobile}
                                                        value={piSelectedKeyId}
                                                        label="Bearer key"
                                                        onChange={(e) => setPiSelectedKeyId(e.target.value)}
                                                        sx={{ fontSize: '0.8rem' }}
                                                        MenuProps={{ PaperProps: { sx: { maxHeight: 300 } } }}
                                                    >
                                                        <MenuItem value=""><em>— select —</em></MenuItem>
                                                        {bearerKeys.map(k => (
                                                            <MenuItem key={k.id} value={k.id} sx={{ fontSize: '0.8rem' }}>
                                                                {k.name}
                                                                {!(k.permissions || []).includes('agents') && (
                                                                    <Chip label="no agents perm" size="small" sx={{ ml: 1, height: 18, fontSize: '0.6rem', bgcolor: 'rgba(251,191,36,0.2)', color: 'var(--warning)' }} />
                                                                )}
                                                            </MenuItem>
                                                        ))}
                                                    </Select>
                                                </FormControl>
                                                {selectedKey && (
                                                    <Tooltip title={piRevealKey ? 'Hide key' : 'Reveal key'}>
                                                        <IconButton size="small" onClick={() => setPiRevealKey(v => !v)}>
                                                            {piRevealKey ? <VisibilityOffIcon sx={{ fontSize: 16 }} /> : <VisibilityIcon sx={{ fontSize: 16 }} />}
                                                        </IconButton>
                                                    </Tooltip>
                                                )}
                                            </Box>
                                            {missingAgents && (
                                                <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'var(--warning)' }}>
                                                    ⚠ This key lacks the <code>agents</code> permission. omp will register the model provider but <code>/api/skills</code> will return 403 — the skill catalog won&apos;t load. Edit the key (API Keys tab) to add it.
                                                </Typography>
                                            )}
                                        </>
                                    )}
                                </Box>

                                <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>2. One-liner install (curl | bash)</Typography>
                                        {selectedKey && (
                                            <Tooltip title="Copy full command (with cleartext key)">
                                                <IconButton size="small" onClick={() => copyToClipboard(cmdFull)}>
                                                    <ContentCopyIcon sx={{ fontSize: 14 }} />
                                                </IconButton>
                                            </Tooltip>
                                        )}
                                    </Box>
                                    <Box className="doc__code" sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.72rem', whiteSpace: 'pre-wrap' }}>
                                        <span>{cmdReveal}</span>
                                    </Box>
                                    <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'var(--text-secondary)' }}>
                                        {selectedKey
                                            ? <>The snippet shows the full cleartext key by default, so the copy button and a manual select-and-copy both give a working command. Click <VisibilityOffIcon sx={{ fontSize: 12, verticalAlign: 'middle' }} /> above to mask it.</>
                                            : <>Pick a key above and the command auto-populates. Or replace <code>&lt;your-bearer-key&gt;</code> by hand.</>}
                                    </Typography>
                                    <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'var(--text-secondary)' }}>
                                        Installs the official prebuilt <code>omp</code> binary into <code>~/.local/bin</code> (checksum-verified; no Node, npm or Bun needed), the modelserver extension into <code>~/.omp/agent/extensions/modelserver</code> (nothing to <code>npm install</code> — omp bundles what it needs), sets this server&apos;s models as omp&apos;s default / smol / slow roles in <code>~/.omp/agent/config.yml</code>, turns off omp&apos;s local-server probes, and adds <code>PATH</code> + <code>MODELSERVER_BASE_URL</code> to your shell rc. Handles self-signed / MITM TLS via <code>~/.curlrc</code> and checks the key before installing anything. Idempotent — safe to re-run. <code>OMP_INSTALL_REMOVE_PI=1</code> also removes an old Pi install.
                                    </Typography>
                                </Box>

                                <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>2b. Windows install (PowerShell — no WSL)</Typography>
                                        {selectedKey && (
                                            <Tooltip title="Copy full command (with cleartext key)">
                                                <IconButton size="small" onClick={() => copyToClipboard(psCmdFull)}>
                                                    <ContentCopyIcon sx={{ fontSize: 14 }} />
                                                </IconButton>
                                            </Tooltip>
                                        )}
                                    </Box>
                                    <Typography variant="caption" sx={{ display: 'block', mb: 1, color: 'var(--text-secondary)' }}>
                                        Installs omp natively on Windows — no WSL, no admin required. Paste into any PowerShell window (Windows PowerShell 5.1 or PowerShell 7+; the <code>if/else</code> handles the self-signed certificate on both):
                                    </Typography>
                                    <Box className="doc__code" sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.72rem', whiteSpace: 'pre-wrap' }}>
                                        <span>{psCmdReveal}</span>
                                    </Box>
                                    <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'var(--text-secondary)' }}>
                                        The script installs and configures everything end-to-end: the official prebuilt <code>omp.exe</code> into <code>%LOCALAPPDATA%\omp</code> on your user PATH (no Node, npm or Bun), the modelserver extension into <code>%USERPROFILE%\.omp\agent\extensions\modelserver</code>, this server&apos;s models as omp&apos;s default roles in <code>config.yml</code>, and persists <code>MODELSERVER_BASE_URL</code> / <code>MODELSERVER_API_KEY</code> to your user environment — so new terminals need nothing: just run <code>omp</code>. omp uses Git Bash when Git for Windows is installed and its own built-in shell otherwise (a <code>shellPath</code> pointing at the WSL launcher shim is removed). Idempotent — safe to re-run.
                                    </Typography>
                                </Box>
                            </>
                        );
                    })()}

                    <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>3. Run</Typography>
                        <Box className="doc__code" sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.75rem' }}>
                            <span>{`omp                       # interactive; picks up MODELSERVER_BASE_URL + MODELSERVER_API_KEY
omp -p "Reply with OK"     # one-shot check (add --mode json for an event stream)
omp --model modelserver/<model-name>   # pick a loaded model; /model switches inside omp`}</span>
                        </Box>
                    </Box>

                    <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>What gets registered</Typography>
                        <Table size="small" className="doc__table" sx={compactTableSx}>
                            <TableBody>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>provider</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}><code>modelserver</code> — populated from <code>/v1/models</code>; ids are the model names (e.g. <code>modelserver/Qwen3.5-4B</code>…); pick any loaded model with <code>/model</code></TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>tools</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>One per enabled skill — <code>web_search</code>, <code>fetch_url</code>, <code>grep_code</code>, <code>outline_file</code>, <code>replace_lines</code>, file ops, OCR, PDF, and the rest of the 120+ catalog</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>shell / SSH</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Seven <strong style={{ color: 'var(--text-primary)' }}>local</strong> session tools — <code>ssh_connect</code>, <code>shell_open</code>, <code>shell_exec</code>, <code>shell_send</code>, <code>shell_read</code>, <code>shell_close</code>, <code>shell_list</code> — hold a persistent interactive PTY open across turns (SSH password prompts, REPLs, <code>docker exec -it</code>, live <code>tail -f</code>, control keys like ctrl-c). Run in the omp process, so they work even without the model server; no native modules needed.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>powershell</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>On Windows (and WSL) a local <code>powershell</code> tool runs scripts verbatim through <code>-EncodedCommand</code>, so <code>$_</code>, pipes and quotes are never mangled by Git Bash.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>two models</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>With a model pair configured, omp gets <code>ask_assistant</code> / <code>await_assistant</code> to hand background jobs to the second model; a task on the fast model that keeps failing (2 failed calls in a row or 3 in all) is moved to the stronger model mid-task.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>loop guard</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Identical tool calls with identical results get a note at 3 and are blocked at 5 (slow, really-waiting calls at 6 / 12); the server forces a text answer if the loop continues. Disable with <code>MODELSERVER_LOOP_GUARD=0</code>.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>workspace</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Each key gets a persistent server-side sandbox workspace (<code>agent-&lt;keyId&gt;</code>). Real host-file path args are auto-uploaded (≤1GB) and rewritten to <code>/workspace/&lt;name&gt;</code>; <code>workspace_get</code> pulls files back to the host, <code>workspace_put</code> pushes one up, and <code>workspace_list</code> shows what is in there. Sandbox shell skills are prefixed (<code>sandbox_bash</code>, <code>sandbox_python</code>, …) so they are never confused with omp&apos;s own host tools. Browse/manage it in the <strong style={{ color: 'var(--text-primary)' }}>Sandbox Workspace</strong> tab.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>compaction</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Compactions are summarized on the pair&apos;s FAST model (in the background as the session grows), and the extension re-injects a live sandbox inventory into omp&apos;s system prompt every turn, so a <code>/compact</code> that discards old tool output cannot make the agent believe its uploaded files are gone. Two filesystems stay distinct: omp&apos;s own <code>read</code>/<code>write</code>/<code>bash</code> act on <strong style={{ color: 'var(--text-primary)' }}>your host</strong>, server skills act on the <strong style={{ color: 'var(--text-primary)' }}>sandbox</strong>.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>auth</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Bearer key reused for both <code>/v1/*</code> chat completions and <code>/api/skills/:name/execute</code></TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>memory</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>omp shares your account&apos;s <strong style={{ color: 'var(--text-primary)' }}>core memory</strong> — the server injects the playbook for the task&apos;s theme of work (plus similar past tasks) into each turn and records omp&apos;s tool use, so repeat work gets faster. Work on your own machine is kept in its own &quot;Your computer&quot; theme, separate from the web chat. Raw OpenAI-SDK clients (key+secret) stay fully transparent.</TableCell></TableRow>
                            </TableBody>
                        </Table>
                        <Box className="doc__note" sx={{ mt: 1.25, p: 1.25, bgcolor: 'rgba(56, 189, 248, 0.06)', borderRadius: 1, border: '1px solid var(--accent-muted)' }}>
                            <Typography sx={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                                <strong style={{ color: 'var(--text-primary)' }}>One persona across web + omp:</strong> create the bearer key while signed in to the web UI so it&apos;s tied to your account — then omp and the web chat share the <em>same</em> memory/persona (manage it in the <strong style={{ color: 'var(--text-primary)' }}>Memory</strong> tab). A key created without a session falls back to its own isolated memory. Don&apos;t share one bearer token across people — a shared token is a shared identity and a shared memory bucket.
                            </Typography>
                        </Box>
                    </Box>

                    <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Manual install</Typography>
                        <Typography variant="caption" sx={{ display: 'block', color: 'var(--text-secondary)', mb: 1 }}>
                            Don&apos;t want to pipe to bash? Install omp yourself (<code>curl -fsSL https://omp.sh/install | sh</code>), drop <code>modelserver.ts</code> + <code>package.json</code> into <code>~/.omp/agent/extensions/modelserver/</code>, and pick the model with <code>/model</code>:
                        </Typography>
                        <Box className="doc__code" sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.7rem', whiteSpace: 'pre-wrap' }}>
                            <span>{`# Auto-installer (raw bash; what /api/omp/install serves)
${baseUrl}/api/omp/extension/install.sh

# Windows auto-installer (raw PowerShell; what /api/omp/install.ps1 serves)
${baseUrl}/api/omp/extension/install.ps1

# Individual extension files (auth required on all of these)
${baseUrl}/api/omp/extension/modelserver.ts
${baseUrl}/api/omp/extension/package.json
${baseUrl}/api/omp/extension/README.md`}</span>
                        </Box>
                    </Box>

                </Box>

            </Box>

            )}

            {/* Argus */}
            {activeDocSection === 'argus' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Argus (background agent)</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Plans a task into steps, runs them with tools, and asks before the actions you want to approve</Typography>
                        </Box>
                    </Box>
                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>

                    {/* Intro callout */}
                    <Box className="doc__card" sx={{ p: 1.5, mb: 2, bgcolor: 'var(--accent-muted)', borderRadius: 1.5, border: '1px solid var(--accent-muted)' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75 }}>
                            <CheckCircleIcon sx={{ fontSize: 18, color: 'var(--accent-primary)' }} />
                            <Typography className="doc__title" sx={{ fontSize: '0.85rem', fontWeight: 600 }}>Built in — no separate service</Typography>
                        </Box>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            Open <strong style={{ color: 'var(--text-primary)' }}>Argus</strong> from the sidebar of the chat app. On its <strong style={{ color: 'var(--text-primary)' }}>Tasks</strong> screen, describe a task in plain words in the box. Argus answers with a plan card of a few steps: <strong style={{ color: 'var(--text-primary)' }}>Start task</strong> runs it, <strong style={{ color: 'var(--text-primary)' }}>Discard</strong> drops it. Running and finished tasks are listed below the box. Argus runs each step as a full agent turn with the chat&apos;s tools (web, browser, files, code), and stops to ask where your <strong style={{ color: 'var(--text-primary)' }}>permissions</strong> say so. Tasks keep running after you close the page, can repeat on a <strong style={{ color: 'var(--text-primary)' }}>schedule</strong>, and can be handed over from a normal chat. An answer that is not a plan, and the result of a finished task, have a <strong style={{ color: 'var(--text-primary)' }}>Continue in chat</strong> button: it creates a new conversation that starts with that result. Argus replaced the automation engine; saved automations are carried over as paused schedules.
                        </Typography>
                    </Box>

                    {/* Tasks, steps, approvals */}
                    <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Tasks, steps and approvals</Typography>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 1 }}>
                            A task is a goal plus 1 to 10 steps. Each step is one agent turn (25 minutes at most) in the task&apos;s own sandbox folder; its result, tool calls and files are kept on the task. Before a step that needs approval, the task stops with status <code>you</code> until you approve or decline it. You can add a step, remove one that has not started, or put an approval on a single step. The server runs two steps at the same time; further tasks wait their turn. The API calls a task a job: the routes are <code>/api/argus/jobs…</code> and the JSON fields are <code>job</code>, <code>jobs</code>, <code>jobId</code> and <code>lastJobId</code>.
                        </Typography>
                        <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
                            <TableBody>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 70, whiteSpace: 'nowrap', verticalAlign: 'top' }}>plan</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Not started. Created with <code>start: false</code>; <code>resume</code> starts it.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>work</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>In progress. A step is running.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>you</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Needs approval. The job object carries <code>approval</code> with the question and the facts; <code>approve</code> goes on, <code>decline</code> blocks the task.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>wait</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Waiting for a free model or for another task to finish its step. Also set after a server restart; the step starts again by itself.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>stuck</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Blocked. A step failed or you declined it: <code>retry</code> runs it again, <code>skip</code> goes on with the next step. A persistent task that used up its rounds is also blocked: <code>retry</code> keeps going, <code>skip</code> accepts the work as it is.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>done</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Done. <code>result</code> holds the answer as markdown and <code>artifacts</code> the files with a download <code>url</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>off</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Paused by you. <code>resume</code> continues where it stopped.</TableCell>
                                </TableRow>
                            </TableBody>
                        </Table>
                    </Box>

                    {/* Persistent mode */}
                    <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Persistent mode</Typography>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 1 }}>
                            A task in persistent mode does not end with the plan&apos;s last step. Argus adds a step &quot;Check the work against what was asked&quot; and tests the real result with its tools: it runs the script, builds the project, opens the page. When the check finds anything missing or broken, Argus adds a step &quot;Fix what the check found&quot; and checks again, round after round, until a check passes. It is meant for building things: a website, a game, a script.
                        </Typography>
                        <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 0.75 } }}>
                            <li><strong style={{ color: 'var(--text-primary)' }}>Limit</strong>: after 8 rounds (env <code>ARGUS_PERSIST_ROUNDS</code>) the task stops as blocked and says what is still open. <strong style={{ color: 'var(--text-primary)' }}>Keep going</strong> (the <code>retry</code> route) gives it another 8 rounds; <strong style={{ color: 'var(--text-primary)' }}>Accept as it is</strong> (the <code>skip</code> route) finishes the task as it stands.</li>
                            <li><strong style={{ color: 'var(--text-primary)' }}>Switching it on</strong>: the <strong style={{ color: 'var(--text-primary)' }}>Persistent</strong> switch under the task box and on a plan card, the switch on a running task&apos;s page, or saying it in words (&quot;keep going until it works&quot;, &quot;until it is done&quot;).</li>
                            <li><strong style={{ color: 'var(--text-primary)' }}>API</strong>: <code>persist: true</code> in the body of <code>POST /api/argus/chat</code> and <code>POST /api/argus/jobs</code>, <code>{'{ persist: true|false }'}</code> in the body of <code>POST /api/argus/plans/:msgId/start</code>, and <code>POST /api/argus/jobs/:id/persist</code> with <code>{'{ on: true|false }'}</code>, which returns <code>{'{ job }'}</code>.</li>
                            <li><strong style={{ color: 'var(--text-primary)' }}>In the data</strong>: a job object carries <code>{'persist: { on, round, max, done }'}</code>. The steps Argus added carry <code>check: true</code> or <code>fix: true</code>; a fix step also has <code>detail</code>, the list of what the check found.</li>
                        </Box>
                    </Box>

                    {/* Permissions */}
                    <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Permissions</Typography>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 1 }}>
                            Every step has a kind, and each kind has one rule: <code>do</code> (allow), <code>tell</code> (allow and notify) or <code>ask</code> (ask first). A step whose kind is set to <code>ask</code> waits for your approval. Inside a step, tools of a kind that still needs approval are not offered; if the task cannot be finished without one, Argus adds it as its own step and asks.
                        </Typography>
                        <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
                            <TableBody>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 70, whiteSpace: 'nowrap', verticalAlign: 'top' }}>look</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Look things up: search the web, read pages, files and your chats. Default <code>do</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>draft</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Write files and reports: documents, charts and pictures in its own workspace. Default <code>do</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>code</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Run code: scripts and builds inside the sandbox. Default <code>tell</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>act</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Act on websites: fill in forms, click and download through a real browser. Default <code>ask</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>msg</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Send messages: messages, uploads and requests that change something outside this server. Default <code>ask</code>.</TableCell>
                                </TableRow>
                            </TableBody>
                        </Table>
                    </Box>

                    {/* Connections, schedules, notifications, activity */}
                    <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Connections, schedules and activity</Typography>
                        <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 0.75 } }}>
                            <li><strong style={{ color: 'var(--text-primary)' }}>Connections</strong> set what Argus can reach at all: your saved chats (off / read only), the web (off / read only / read and act), files and code (off / files only / files and code), Telegram and Slack (off / on). A connection that is off wins over any permission.</li>
                            <li><strong style={{ color: 'var(--text-primary)' }}>Telegram</strong> (bot token and chat ID) receives results and approval requests with Approve and Decline buttons. <strong style={{ color: 'var(--text-primary)' }}>Slack</strong> (incoming webhook) receives results and approval requests as text; you answer those in Argus. Both have a test button; the secrets are stored encrypted and never returned by the API.</li>
                            <li><strong style={{ color: 'var(--text-primary)' }}>Schedules</strong> run a task at a time of day on chosen weekdays, or every N minutes (5 to 1440). A schedule can be switched off without deleting it, run by hand, and set to run without asking. Its runs share one folder, so a run can compare with the one before; a run that finds nothing new sends no message. The last 12 runs of a schedule are kept.</li>
                            <li><strong style={{ color: 'var(--text-primary)' }}>Notifications</strong>: choose whether Argus messages you for approvals only, also for results, or for every step, and set quiet hours. Messages held back during quiet hours go out when they end.</li>
                            <li>The <strong style={{ color: 'var(--text-primary)' }}>activity log</strong> lists what Argus did and who decided: you, automatic, or automatic with a notification.</li>
                        </Box>
                    </Box>

                    {/* From a chat */}
                    <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Send this to Argus, from a chat</Typography>
                        <Typography sx={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                            In a normal chat, write &quot;send this to Argus&quot; (or &quot;hand it to Argus&quot;, &quot;Argus, do …&quot;), or use <strong style={{ color: 'var(--text-primary)' }}>Send to Argus</strong> on a message. Argus reads the conversation, plans the task and starts it; the chat shows a live card with the steps, the status, Approve and Decline buttons, and a link that opens the task in Argus. A request with a time in it (&quot;every weekday at 8&quot;) becomes a schedule. The chat model can also hand work over on its own through the <code>send_to_argus</code> tool. Inside Argus the model has the tools <code>chats</code>, <code>plan_job</code>, <code>job_result</code>, <code>notify_user</code> and <code>add_step</code>.
                        </Typography>
                    </Box>

                    {/* Where data lives */}
                    <Box className="doc__card" sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Where the data lives</Typography>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            Per account, under <code>/models/.modelserver/argus/&lt;account&gt;/</code>: <code>state.json</code> holds the permissions, connections, schedules, preferences, the exchange with Argus and the activity log; <code>jobs/&lt;id&gt;.json</code> holds one task with every step&apos;s result. Files a task writes are in its own sandbox workspace folder, which is removed with the task; the runs of a schedule share one folder, removed with the schedule&apos;s last run. <code>DELETE /api/argus</code> erases everything Argus holds for the account.
                        </Typography>
                    </Box>

                    {/* API */}
                    <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Use it from the API</Typography>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 1 }}>
                            Authentication is the same as for the other <code>/api</code> routes: a session cookie, an API key + secret, or a Bearer key. There is no separate Argus permission; a key works on the data of the account that owns it. Errors come back as <code>{'{ error: "plain sentence" }'}</code>. The <strong style={{ color: 'var(--text-primary)' }}>API Code Builder</strong> has a runnable example for every route.
                        </Typography>
                        <Box className="doc__code" sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.72rem', whiteSpace: 'pre-wrap' }}>
                            <span>{`# State
GET    ${baseUrl}/api/argus                      # everything: jobs, rules, access, schedules, log, prefs, chat, usage
GET    ${baseUrl}/api/argus/summary              # { approvals, running, waiting, stuck }
GET    ${baseUrl}/api/argus/events               # SSE: sync, job, notice, chat_* frames

# Tasks (the API calls a task a job)
POST   ${baseUrl}/api/argus/jobs                 # { goal, conversationId?, plan?: { title, steps: [{ t, k }] }, start?, persist? } -> { job }
GET    ${baseUrl}/api/argus/jobs/:id             # the full task with step results and files
POST   ${baseUrl}/api/argus/jobs/:id/approve     # also: decline, pause, resume, retry, skip
POST   ${baseUrl}/api/argus/jobs/:id/persist     # { on }  persistent mode on or off -> { job }
DELETE ${baseUrl}/api/argus/jobs/:id             # end a running task / remove a finished one
DELETE ${baseUrl}/api/argus/jobs?done=1          # clear finished tasks -> { removed }
POST   ${baseUrl}/api/argus/jobs/:id/steps       # { text }  add a step
DELETE ${baseUrl}/api/argus/jobs/:id/steps/:i    # remove a step that has not started
POST   ${baseUrl}/api/argus/jobs/:id/steps/:i/hold  # { hold }  ask (or stop asking) before one step

# Permissions and connections
PUT    ${baseUrl}/api/argus/rules                # { look?, draft?, code?, act?, msg? }  each do | tell | ask
PUT    ${baseUrl}/api/argus/access/:id           # id: chats | web | files | telegram | slack   { mode?, fields? }
POST   ${baseUrl}/api/argus/access/:id/test      # telegram, slack -> { ok, message }

# Schedules
POST   ${baseUrl}/api/argus/schedules            # { text, time: "HH:MM", days?: [0..6], every?: minutes, auto? }
PUT    ${baseUrl}/api/argus/schedules/:id        # { text?, time?, days?, every?, on?, auto? }
DELETE ${baseUrl}/api/argus/schedules/:id
POST   ${baseUrl}/api/argus/schedules/:id/run    # run it now -> { job }

# Preferences
PUT    ${baseUrl}/api/argus/prefs                # { name?, voice?, ping?, quietFrom?, quietTo?, model?, effort?, skin? }

# The Tasks screen
POST   ${baseUrl}/api/argus/chat                 # { text, conversationId?, persist? }  send a task or a question -> 202; the reply (a plan or an answer) arrives over SSE (409 while one runs)
POST   ${baseUrl}/api/argus/chat/stop            # stop the reply
DELETE ${baseUrl}/api/argus/chat                 # clear the exchange with Argus
POST   ${baseUrl}/api/argus/plans/:msgId/start   # { persist? }  start a plan -> { job, schedule? }
POST   ${baseUrl}/api/argus/plans/:msgId/discard # discard a plan

# From a normal chat
POST   ${baseUrl}/api/argus/send                 # { conversationId, text?, messageId? } -> { job, argusSpec }
GET    ${baseUrl}/api/argus/chats?q=             # saved chats to attach to a task

# Everything
DELETE ${baseUrl}/api/argus                      # erase all Argus data of this account`}</span>
                        </Box>
                    </Box>

                </Box>

            </Box>

            )}

            {/* Web Search & URL Fetch */}
            {activeDocSection === 'web-search' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Web Search &amp; URL Fetch</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Native chat tools for browsing the open web and pulling URL content</Typography>
                        </Box>
                    </Box>

                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>

                    {/* Intro callout — the model decides; no UI toggle. */}
                    <Box className="doc__card" sx={{ p: 1.5, mb: 2, bgcolor: 'var(--accent-muted)', borderRadius: 1.5, border: '1px solid var(--accent-muted)' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75 }}>
                            <CheckCircleIcon sx={{ fontSize: 18, color: 'var(--accent-primary)' }} />
                            <Typography className="doc__title" sx={{ fontSize: '0.85rem', fontWeight: 600 }}>One consolidated <code>web</code> tool, no UI toggle</Typography>
                        </Box>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 0.75 }}>
                            The chat model invokes a single <code>web</code> tool as an OpenAI-style function call when a query warrants it — pass a <code>query</code> to search, a <code>url</code> / <code>urls</code> (up to 3) to read pages, or both (<code>read: N</code> auto-fetches the top N search results inline). A <code>mode</code> argument (<code>auto</code> / <code>search</code> / <code>read</code> / <code>stealth</code> / <code>browser</code> / <code>interact</code> / <code>crawl</code>) and a <code>want</code> argument (<code>text</code> / <code>images</code> / <code>links</code>) pick the engine; <code>auto</code> escalates only as far as a page requires. Each call streams in as a chip showing the arguments and result. There is no globe / link button to enable; the model decides per turn.
                        </Typography>
                        <Typography sx={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                            The legacy <code>web_search</code> / <code>fetch_url</code> / <code>scrapling_fetch</code> / <code>playwright_fetch</code> / <code>playwright_interact</code> / <code>crawl_pages</code> tools still exist as the internal engines <code>web</code> routes to — they are just no longer offered to the chat model as separate tools.
                        </Typography>
                    </Box>

                    <Grid container spacing={2}>

                        {/* ====================== Web Search ====================== */}
                        <Grid item xs={12} lg={6}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)', height: '100%' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                    <Chip label="web — search path" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600, fontFamily: 'monospace' }} />
                                    <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Open-web search with content extraction (internal engine: <code>web_search</code>)</Typography>
                                </Box>

                                <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Behavior</Typography>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' }, mb: 1.5 }}>
                                    <TableBody>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 130, whiteSpace: 'nowrap' }}>results</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>5 by default (<code>limit</code> up to 10)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>content</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Search returns title / url / snippet (+ date); <code>read: 1–3</code> adds up to 2,500 chars of each result&apos;s page. A <code>url</code> read defaults to 15,000 chars.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>query rewrite</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}><code>extractSearchQuery()</code> trims long prompts to key entities (domains, IPs, hashes, CVEs) + intent keywords</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>citations</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Tool description instructs the model to cite sources and quote actual data</TableCell></TableRow>
                                    </TableBody>
                                </Table>

                                <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Fallback chain</Typography>
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}>
                                    <Chip label="Engine: DDG → Brave → Yahoo → Bing" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                    <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                    <Chip label="DuckDuckGo (axios)" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(34,197,94,0.15)', color: 'var(--success)', border: '1px solid rgba(34,197,94,0.25)' }} />
                                    <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                    <Chip label="Brave" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(251,191,36,0.15)', color: 'var(--warning)', border: '1px solid rgba(251,191,36,0.25)' }} />
                                    <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                    <Chip label="Scrapling" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(239,68,68,0.12)', color: 'var(--error)', border: '1px solid rgba(239,68,68,0.22)' }} />
                                </Box>
                                <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: 'var(--text-secondary)', fontSize: '0.7rem' }}>
                                    The resident web engine tries each backend with rotated browser fingerprints and moves on when an engine is blocked or its results don&apos;t match the query (&ldquo;new / latest&rdquo; asks put Bing News second and anchor the year). Results carry <code>relevance</code> and a reformulation <code>hint</code> when they come back generic. Only if the engine is down or empty does the legacy chain run.
                                </Typography>
                            </Box>
                        </Grid>

                        {/* ====================== URL Fetch ====================== */}
                        <Grid item xs={12} lg={6}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)', height: '100%' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                    <Chip label="web — read path" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600, fontFamily: 'monospace' }} />
                                    <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Internal engine: <code>fetch_url</code> → <code>fetchUrlContent()</code> (the same cascade is exposed at <code>POST /api/url/fetch</code>)</Typography>
                                </Box>

                                <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Behavior</Typography>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' }, mb: 1.5 }}>
                                    <TableBody>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 130, whiteSpace: 'nowrap' }}>urls / call</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Up to 3 URLs per invocation</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>maxLength</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>15,000 chars (chat <code>web</code>) / 50,000 (<code>/api/url/fetch</code>)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>timeout</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>20 s (chat) / 30 s (<code>/api/url/fetch</code>); a browser page that never yields is killed at a hard deadline (75 s default)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>file detection</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PDF, DOCX, XLSX/XLS, plus text/code (<code>.txt .csv .json .xml .md .py .js</code>, …) by extension</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>pdf pipeline</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}><code>pdf-parse</code> + <code>repairPdfUrls()</code> rejoins URLs broken across lines</TableCell></TableRow>
                                    </TableBody>
                                </Table>

                                <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Fallback chain</Typography>
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}>
                                    <Chip label="Direct download" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                    <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                    <Chip label="axios (fast)" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(34,197,94,0.15)', color: 'var(--success)', border: '1px solid rgba(34,197,94,0.25)' }} />
                                    <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                    <Chip label="Impersonate (fingerprint rotation)" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(251,191,36,0.15)', color: 'var(--warning)', border: '1px solid rgba(251,191,36,0.25)' }} />
                                    <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                    <Chip label="Scrapling (warm pool)" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(239,68,68,0.12)', color: 'var(--error)', border: '1px solid rgba(239,68,68,0.22)' }} />
                                    <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                    <Chip label="Playwright" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(239,68,68,0.12)', color: 'var(--error)', border: '1px solid rgba(239,68,68,0.22)' }} />
                                    <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                    <Chip label="axios" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(239,68,68,0.12)', color: 'var(--error)', border: '1px solid rgba(239,68,68,0.22)' }} />
                                </Box>
                                <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: 'var(--text-secondary)', fontSize: '0.7rem' }}>
                                    Known file extensions skip the browser path entirely and go straight to direct download (bot-protected file CDNs escalate to a real-browser download). The cascade is JS-shell-aware: a thin SPA app-shell in the raw HTML escalates to Playwright, while small-but-complete static pages are served fast. Hosts whose bot protection defeats every layer fast-fail for ~10 minutes with guidance to try a different site. Every layer&apos;s answer is checked for obstacles (bot wall, consent / login / paywall / age gate, geo block, JS shell): the result carries <code>obstacle</code> plus a one-step <code>hint</code>, the browser dismisses consent and age overlays itself, and a bot-walled, paywalled or login-gated page is recovered by another route: the browser agent for pages that refuse every automated read, then the Internet Archive (<code>source: &apos;archive&apos;</code>), then search-index excerpts clearly marked as not the page itself (<code>source: &apos;search-index&apos;</code>). Ads are blocked and ad slots stripped on every layer. Reads carry <code>pagination.next</code> for listings; <code>find: &quot;term&quot;</code> returns just the matching lines and links of a long page.
                                </Typography>
                            </Box>
                        </Grid>

                        {/* ====================== Network routing + downloads ====================== */}
                        <Grid item xs={12}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Network routing &amp; file downloads</Typography>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
                                    <TableBody>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 200, whiteSpace: 'nowrap' }}>Tor routing</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>Web tool traffic (every fetch layer, search, the browsers, the browser agent and the sandbox egress proxy) leaves through Tor by default. A site that refuses Tor is retried from this server&apos;s own IP and remembered for 6 hours. Mode <code>hybrid</code> (default) / <code>tor</code> / <code>direct</code> under Apps → &quot;Route web traffic through Tor&quot;. Model downloads, package registries, Docker, Telegram / Slack never use Tor. Status: <code>GET /api/system/web-route</code>.</TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>No-fallback list</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>Domains, IPs or IPv4 ranges listed in the same Apps card are only ever reached through Tor: never from this server&apos;s IP, and refused outright while Tor is off.</TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>File downloads</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>&quot;Download the latest X&quot;: one search for the official page, a read of that page, then <code>download_file</code> on a file link the page lists, picked for the asking browser&apos;s system and CPU (or the one named in the request). Pages with only buttons go to <code>browser_agent</code>, which clicks the download and streams the file into the chat&apos;s artifacts.</TableCell>
                                        </TableRow>
                                    </TableBody>
                                </Table>
                            </Box>
                        </Grid>

                        {/* ====================== Under the hood ====================== */}
                        <Grid item xs={12}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Under the hood — extractors &amp; helpers</Typography>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
                                    <TableBody>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 200, whiteSpace: 'nowrap' }}>Scrapling StealthyFetcher</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>Anti-bot stealth browser kept warm in the resident web engine (a pool of patchright Chrome instances; one-shot <code>execFile</code> fallback). Timeout in milliseconds. Re-fetches once when the first read yields &lt; 200 chars.</TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>extract_main_content()</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>Strips nav / header / footer / sidebar; prefers article-body selectors (<code>.post-body</code>, <code>.articlebody</code>, <code>[itemprop="articleBody"]</code>, <code>.story-body</code>), then generic containers, then tables, then full text.</TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>smartTruncate()</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>Keeps the first 30% + last 70% of long content — critical for data pages (e.g. EIA gas prices) where the most recent data sits at the bottom.</TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>repairPdfUrls()</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>Post-processes <code>pdf-parse</code> output to rejoin URLs that the PDF text layer split across line breaks. Applied at every PDF extraction point (chat upload, URL fetch, email attachments).</TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>Playwright XHR interception</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>Captures XHR / fetch JSON during page load. <code>networkidle</code> 8 s + scroll trigger for lazy-loading SPAs. Falls back to <code>innerText</code> and shadow-DOM traversal when structured extraction &lt; 300 chars.</TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>flattenJsonToText()</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>Collapses large homogeneous result sets from intercepted JSON (e.g. 94 scan engines all "undetected") into summary lines so the model isn't drowned in repetitive structure.</TableCell>
                                        </TableRow>
                                        <TableRow>
                                            <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>download_html (skill)</TableCell>
                                            <TableCell sx={{ color: 'var(--text-secondary)' }}>When <code>fetch_url</code>'s extraction is too lossy, the <code>download_html</code> sandbox skill saves the page's <strong>raw, untruncated</strong> HTML into <code>/workspace</code> so <code>read_file</code> / <code>grep_code</code> / <code>parse_html</code> can work the full document. For bot-protected sites prefer <code>web</code> with <code>mode: &quot;stealth&quot;</code> or <code>mode: &quot;browser&quot;</code>.</TableCell>
                                        </TableRow>
                                    </TableBody>
                                </Table>
                            </Box>
                        </Grid>

                        {/* ====================== Other native tools ====================== */}
                        <Grid item xs={12}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 0.5, color: 'var(--accent-primary)' }}>Other native chat tools</Typography>
                                <Typography variant="caption" sx={{ display: 'block', mb: 1, color: 'var(--text-secondary)', fontSize: '0.72rem' }}>
                                    The chat model also calls these as function calls when relevant — same chip rendering, no UI toggle. Each is registered in <code>chatTools.js</code> and runs only on <code>/api/chat/stream</code> (raw <code>/v1/*</code> does not inject them).
                                </Typography>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
                                    <TableBody>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 190, whiteSpace: 'nowrap' }}>web (modes)</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}><code>mode: stealth</code> = Scrapling anti-bot fetch; <code>mode: browser</code> = full Playwright load with XHR interception; <code>mode: interact</code> = scripted clicks / typing via <code>actions[]</code>; <code>mode: crawl</code> = walk a paginated listing (next links, <code>?page=N</code>, load-more buttons, infinite scroll; <code>maxPages</code> 5 by default, 20 max); <code>mode: interact</code> keeps the page open for the rest of the turn; <code>want: images | links</code> extracts rendered images / hyperlinks instead of text.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>sniff_media_streams</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DevTools-style network inspector — passively records the media URLs (HLS <code>.m3u8</code>, DASH <code>.mpd</code>, direct files) a JS player loads at runtime. Hidden when Playwright is unavailable.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>find_video</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Extracts a playable video (embed / direct file / HLS) from URLs the model found via search and renders an inline click-to-play player in the chat.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>find_image</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Searches the open web for images (or displays model-supplied image / page URLs — JS-rendered galleries are read via the stealth browser), liveness-probes each, and renders an inline thumbnail grid. Also handles &quot;take a screenshot of &lt;url&gt;&quot; asks via full-page capture.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>take_screenshot</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Screenshot of a page — the viewport, the full page, or one element named by CSS selector or by its heading / text (&quot;the pricing table&quot;). Ads and consent overlays are removed first; the PNG lands in the conversation&apos;s artifacts.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>browser_agent</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>An AI browser agent (browser-use) for multi-step tasks on a site — fill a form, search, click through, add to cart. Each run gets its own throwaway container and is shown live in the chat with a screenshot per step. Pages that refuse every automated read are handed to it automatically.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>count_entries</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Exact counts of a page&apos;s dated entries (posts, releases, advisories, …) grouped by month / week / day / quarter / year — read from embedded JSON, feeds or repeated page elements across up to 10 pages, never estimated; feeds <code>render_chart</code>.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>render_chart</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Validates a chart spec and renders it inline via Recharts — line, area, bar (horizontal / stacked / percent), bar + line combos (<code>lineOverBars</code>, trend lines), pie / donut, scatter / bubble, radar, radial bar, funnel, treemap, heatmap, waterfall, candlestick and histogram, with a Table view and PNG / CSV download.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>fetch_timeseries</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Pulls a price/quote time series from Yahoo Finance (no key) for charting and analysis.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>dns_lookup / virustotal_lookup</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DNS record resolution and VirusTotal reputation lookup for security / OSINT questions.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>extract_archive</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Extract any archive or compressed file — zip, 7z, rar, cab / msi, every tar variant, gz / bz2 / xz / zst / lz4 / …, deb / rpm, iso / dmg / wim, self-extracting exe — detected from the file bytes; multi-volume sets and a <code>password</code> are supported. Output lands in the conversation workspace for <code>read_file</code> / <code>grep_code</code> / <code>scan_source_files</code>.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>send_to_argus</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Hands the work of this chat to Argus, the background agent: it plans a task (or a schedule, for &quot;check this site every morning and message me a summary&quot;) and the chat shows a live card with the steps and Approve / Decline buttons. Writing &quot;send this to Argus&quot; does the same.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>search_string</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Search a string or regex in fetched text or a file and return only the matching lines with context — far cheaper than re-reading a page body after <code>web</code> / <code>fetch_url</code>.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>query_document</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Semantic search over a large uploaded document (TF-IDF ranked chunks with line ranges to cite). Use before reading a big file end to end.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>read_document_chunk</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Read one or more chunks of an indexed document by index — the follow-up to <code>query_document</code>, or to walk a document linearly.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>find_tools</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Tool discovery by capability: describes what it needs and gets matching tools made callable on the next step. The escape hatch when the router trimmed a needed tool out of the catalog.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>create_tool / update_tool</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Lets the model make its own tool when none fits, and later fix or extend the ones it made. A tool is test-run in the sandbox and saved to the caller&apos;s account only if the run works; an update has to keep the earlier test cases working, and the previous version is kept.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>record_learning</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Adds one lesson to <strong>core memory</strong> for a theme of work (research, coding, data analysis, …), reused on later tasks of that theme.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>preview_html</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Renders a workspace HTML file in the server&apos;s real browser and returns page errors, console errors, failed requests, blank-canvas checks and a screenshot — how the model tests pages it wrote (the sandbox itself has no browser).</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>delegate</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Runs 2–4 independent sub-tasks as parallel worker agents (each a full chat turn with tools) and hands back their reports; placed across loaded models by measured speed and free slots.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>ask_assistant / await_assistant</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Two-model pairing: the lead hands legwork to the assistant model as background jobs and keeps writing; results are merged when they land. Configured under <strong>Model roles</strong> on the Models tab.</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>base64_decode / load_skill</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Decode a base64 blob; load a skill's full code on demand. Plus every enabled skill in the catalog is exposed as its own tool (a semantic router trims the 130+ tool catalog to the relevant ones per turn).</TableCell></TableRow>
                                    </TableBody>
                                </Table>
                            </Box>
                        </Grid>

                    </Grid>

                </Box>

            </Box>

            )}

            {/* Sandbox Skills & Artifacts */}
            {activeDocSection === 'sandbox-skills' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Sandbox Skills &amp; Artifacts</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Workspace-scoped Python skills and artifact downloads</Typography>
                        </Box>
                    </Box>

                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>
                    <Box className="doc__card" sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, p: 1.5, bgcolor: 'rgba(34, 197, 94, 0.1)', borderRadius: 2, border: '1px solid rgba(34, 197, 94, 0.2)' }}>
                        <CheckCircleIcon sx={{ fontSize: 18, color: 'var(--success)' }} />
                        <Typography sx={{ fontSize: '0.85rem' }}>The skills below run inside the sandbox container with a per-conversation <code>/workspace</code> mount. Anything they write to <code>/workspace/artifacts/</code> is auto-promoted by <code>sandboxRunner.runPythonSkill</code> to a downloadable chip on the tool result (mtime-filtered so prior-turn files don't re-surface).</Typography>
                    </Box>

                    {/* Sandbox skill catalog */}
                    <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Sandbox-Executed Skills (model-invoked)</Typography>
                        <Table size="small" className="doc__table" sx={compactTableSx}>
                            <TableBody>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>make_downloadable</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Copy any file in <code>/workspace</code> into <code>/workspace/artifacts/</code> so the chat UI surfaces it as a download chip. Params: <code>sourcePath</code>, <code>filename</code>. Use after <code>run_python</code>/<code>create_file</code> when the user asks to download.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>transform_image</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Pillow-backed image transforms. Params: <code>sourcePath</code>, <code>operation</code> (resize | crop | thumbnail | rotate | convert | grayscale), plus op-specific <code>width</code> / <code>height</code> / <code>x</code> / <code>y</code> / <code>angle</code> / <code>maxWidth</code> / <code>maxHeight</code> / <code>format</code> / <code>quality</code> / <code>outputName</code>. Output written to <code>/workspace/artifacts/</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>read_xlsx</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>openpyxl reader — returns <code>{`{ headers, rows, sheetNames, rowCount, truncated }`}</code> with rows as dicts keyed by header. Params: <code>path</code>, <code>sheet</code> (name or 0-based index), <code>maxRows</code> (default 1000), <code>header</code> (default <code>true</code>), <code>formulas</code> (raw formula text vs cached values; default <code>false</code>). Counterpart to <code>create_xlsx</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>query_sqlite</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Run SQL against a workspace SQLite DB. Params: <code>path</code>, <code>query</code>, <code>params</code> (bind list for <code>?</code> placeholders), <code>maxRows</code> (default 500), <code>readonly</code> (default <code>true</code> — opens with <code>mode=ro</code> URI; pass <code>false</code> to mutate). Returns <code>{`{ columns, rows, rowCount, truncated, affectedRows }`}</code> with rows as dicts.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>transcribe_audio</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>faster-whisper transcription. Bundled <code>small.en</code> model (CPU, int8) under <code>/opt/whisper-models/</code>. Params: <code>path</code>, <code>model</code> (default <code>small.en</code>), <code>language</code>, <code>wordTimestamps</code>, <code>beamSize</code> (default 5). Returns <code>{`{ text, segments, language, durationSec }`}</code>. ~10-20s for a 1-min clip; ~30-60s for a 5-min song.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>create_pdf</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Render a PDF from a strict markdown subset (headings, GFM tables, bullet/numbered lists). Params: <code>filename</code>, optional <code>title</code>, and <strong>either</strong> <code>content</code> (markdown body inline) <strong>or</strong> <code>contentFile</code> (path to a <code>/workspace</code> markdown file — use this for long documents to bypass the tool-arg token cap). Artifacts are staged to <code>/workspace/artifacts/</code> automatically and surface as a download chip — do not call <code>make_downloadable</code> afterward.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>create_docx</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Render an editable Word <code>.docx</code> (paragraphs separated by blank lines; <code># </code> / <code>## </code> lines map to Heading 1 / Heading 2). Params: <code>filename</code>, optional <code>title</code>, and <strong>either</strong> <code>content</code> inline <strong>or</strong> <code>contentFile</code> (a <code>/workspace</code> markdown file — preferred when the body exceeds ~5000 chars). Surfaces as a download chip on return.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>html_to_pdf</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Render an HTML document to PDF via WeasyPrint — full CSS layout, unlike <code>create_pdf</code>&apos;s markdown subset; web fonts and remote images load over public internet, and the result reports any CSS the renderer dropped. Params: <code>content</code> (inline HTML) or <code>htmlPath</code>, <code>outputName</code>, optional <code>margin</code> / <code>pageSize</code> / <code>autoFonts</code>. Output surfaces as a download chip.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>create_xlsx</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Write an Excel workbook (openpyxl). Params: <code>filename</code>, <code>sheetName</code>, <code>headers</code>, <code>rows</code> — or <code>rowsFile</code> (a <code>/workspace</code> JSON file for large data), or <code>sheets</code> (a list for several sheets). Counterpart to <code>read_xlsx</code>; output surfaces as a download chip.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>download_video</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>yt-dlp download of a video URL into <code>/workspace/artifacts/</code> (format fallback chain handles HLS-only sources). Params: <code>url</code>, optional <code>format</code> / <code>noCheckCertificate</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>ocr_image</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Tesseract OCR over a workspace image (pasted screenshots land in <code>/workspace/uploads/</code>); small images are upscaled automatically. Params: <code>imagePath</code> (bare filenames auto-resolve), optional <code>language</code> / <code>scale</code> / <code>psm</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>download_html</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Download a web page&apos;s raw HTML into <code>/workspace</code> so other tools (<code>read_file</code> / <code>grep_code</code> / <code>parse_html</code>) can parse the full, <strong>untruncated</strong> page. Params: <code>url</code> (required), <code>filename</code> (optional). For bot-protected sites use <code>web</code> with <code>mode: &quot;stealth&quot;</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>code navigation</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}><code>grep_code</code> (ripgrep-backed regex/literal search — use before <code>read_file</code>), <code>outline_file</code> (signatures + line numbers), <code>replace_lines</code> (line-ranged edits), <code>scan_source_files</code> (pages large trees instead of overflowing), <code>git_clone_shallow</code> (50 commits of history by default; <code>shallow: false</code> deepens a cached clone) and the git skills (<code>git_log</code> / <code>git_show_commit</code> / <code>git_file_history</code> / <code>git_blame</code> / <code>git_status</code> / <code>git_diff</code> / <code>git_branch</code>).</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>binary / CTF</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}><code>hex_dump</code>, <code>hex_convert</code>, <code>xor_bytes</code>, <code>extract_strings</code> (printable ASCII + UTF-16LE runs from a workspace file or inline hex/base64) — all run with <code>network: none</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>reverse engineering</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}><code>binary_info</code> (format, arch, sections, imports, entropy), <code>disassemble</code>, <code>decompile</code>, <code>gdb_batch</code>, <code>unpack_upx</code> and <code>parse_pem</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>inspect_msi</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>One-call Windows Installer triage: summary info, custom actions (with suspicious findings such as Run-key persistence or embedded PowerShell), registry writes, every Binary-table stream carved out with hashes / PE facts / IOCs, and the files the MSI installs. Params: <code>path</code>, optional <code>outputDir</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>download_vsix</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Download a VS Code extension package from the Marketplace or Open VSX by id (<code>publisher.name[@version]</code>), install command or listing URL; picks the right platform build and returns its <code>package.json</code> summary (activation events, contributions, native binaries). Params: <code>extension</code>, optional <code>version</code> / <code>targetPlatform</code> / <code>source</code>.</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>data</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}><code>csv_describe</code>, <code>spreadsheet_query</code> (DuckDB SQL over workspace CSV / XLSX), <code>workspace_db</code> (a SQLite collection in the workspace that de-duplicates records by key) and <code>track_changes</code> (snapshot + diff for monitors).</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)', whiteSpace: 'nowrap' }}>timeoutSeconds</TableCell>
                                    <TableCell sx={{ color: 'var(--text-secondary)' }}>Every Python skill accepts an optional <code>timeoutSeconds</code> to raise its time limit for one call (up to 1800 s; 240 s inside assistant jobs). Skills with their own limit (<code>run_python</code>, <code>run_node</code>, <code>gdb_batch</code>, <code>git_clone_shallow</code>) get it applied to that limit too. Skills guarded to another OS (e.g. Windows-only) are not offered on this server.</TableCell>
                                </TableRow>
                            </TableBody>
                        </Table>
                        <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'var(--text-secondary)' }}>
                            Defined in <code>webapp/default-skills.json</code>. All run with <code>sandbox: true</code>; any built-in skill that takes a path-like parameter is automatically run with the <code>/workspace</code> mount (a dispatch-time guard also upgrades any call whose args reference <code>/workspace</code>), so file-taking skills can never silently run where the workspace doesn&apos;t exist. Network access defaults per skill (<code>none</code> for local-only skills; public-internet egress via the proxy for fetch/download skills — private IPs blocked unless the admin enables internal network access).
                        </Typography>
                    </Box>

                    {/* Auto-download surface */}
                    <Box className="doc__card" sx={{ mt: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                        <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>How auto-downloads work</Typography>
                        <Box sx={{ fontSize: '0.8rem' }}>
                            <Typography variant="body2" sx={{ mb: 0.5, fontSize: '0.8rem' }}>Any file a sandbox skill writes to <code>/workspace/artifacts/</code> during a run is picked up automatically. The runner attaches an <code>_artifacts</code> array to the tool result and the chat UI renders one download chip per file.</Typography>
                            <Typography variant="body2" sx={{ mb: 0.5, fontSize: '0.8rem' }}>Files are <strong>mtime-filtered</strong> — only files modified during the current skill invocation are surfaced, so previous-turn artifacts won't re-appear. If a user asks to download a file from an earlier turn, call <code>make_downloadable</code> again (it touches the mtime so the file re-qualifies).</Typography>
                            <Typography variant="body2" sx={{ fontSize: '0.8rem' }}><code>make_downloadable</code> sanitizes its output name (<code>[A-Za-z0-9._-]</code>, ≤ 120 chars, no leading dot); the runner skips dotfiles. Bytes stream from <code>GET /api/tool-artifacts/:runId/:filename</code>, which falls back to the conversation&apos;s workspace copy after the 1-hour staging copy is swept, so old download links keep working.</Typography>
                        </Box>
                    </Box>

                </Box>

            </Box>

            )}

            {/* Configuration Flags */}
            {activeDocSection === 'config-flags' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Configuration Flags</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Load settings for llama.cpp, SGLang, Strata and vLLM</Typography>
                        </Box>
                    </Box>

                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>
                    <Grid container spacing={2}>
                        {/* llama.cpp Settings */}
                        <Grid item xs={12} lg={6}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                    <Chip label="llama.cpp" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                    <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Maxwell 5.2+</Typography>
                                </Box>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' } }}>
                                    <TableBody>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 110 }}>backend</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>llamacpp</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>llamacpp / sglang / auto (the engine router picks by format, model family, this machine and measured speed)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 110 }}>nGpuLayers</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>-1</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GPU layers (-1=all)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>contextSize</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>4096</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Context window size</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>flashAttention</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Flash attention (faster)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>cacheTypeK/V</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>f16</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>KV cache (f16/q8_0/q4_0)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>threads</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>CPU threads (0=auto)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>parallelSlots</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>1</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Concurrent requests</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>batchSize</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>2048</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Prompt batch size</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>ubatchSize</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>512</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Micro-batch size</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>repeatPenalty</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>1.0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Repetition penalty</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>repeatLastN</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>64</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Repetition penalty window</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>presencePenalty</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>0.0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Presence penalty</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>frequencyPenalty</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>0.0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Frequency penalty</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>ctxCheckpoints</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>2</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Context checkpoints per slot (fixed at 2; not a load parameter)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>contextShift</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>true</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Recycle context window when full</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>compressMemory</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>AIMem conversation compression</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>disableThinking</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Skip reasoning mode</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>swaFull</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--swa-full (skip per-turn SWA re-eval)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>specType</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>none</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--spec-type (none / draft-mtp / draft-simple)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>specDraftNMax</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>3 (2 under a tensor split)</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--spec-draft-n-max (1–16)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>specDraftModel</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>""</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--spec-draft-model PATH (only when draft-simple)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>cacheRam</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>auto</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--cache-ram host prompt cache in MiB (blank = sized from the model&apos;s KV state and host RAM, 0 = off)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>specDraftPMin</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>unset</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--spec-draft-p-min (0–1; minimum draft probability)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>splitMode</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>'' (layer)</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--split-mode (layer / tensor / row); tensor = both cards decode in parallel, exactly 2 GPUs, ~+65-85% generation</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>backendSampling</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--backend-sampling (sample on the GPU; ignored under a tensor split)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>specNgram</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>adds ngram-mod to --spec-type (drafts repeated text, e.g. file rewrites)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>gpuDevices</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>all</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Pin to GPU indices, e.g. [0,2] (the container sees only those cards; empty = every card)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>ngramOffload</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>auto</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Where a model's n-gram (PLE) table lives: auto / gpu / ram / disk (auto = VRAM if it fits with 10% spare, else RAM, else read from the SSD on demand)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>ngramTable</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>""</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>A replacement table file (.gguf / .gguf_file under the model folder), e.g. a Q8_0 table instead of the quant's own</TableCell></TableRow>
                                    </TableBody>
                                </Table>
                            </Box>
                        </Grid>

                        {/* sglang Settings */}
                        <Grid item xs={12} lg={6}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                    <Chip label="sglang" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                    <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Turing 7.5+ / driver R580+</Typography>
                                </Box>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' } }}>
                                    <TableBody>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 150 }}>maxModelLen</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>4096</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--context-length</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>cpuOffloadGb</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Accepted but has no effect on sglang (use llama.cpp for CPU offload)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>memFractionStatic</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>0.88</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--mem-fraction-static. Since sglang 0.5.17 it sets how much free VRAM is RESERVED — lower = LESS KV cache (0.1–1.0, clamped to 0.95)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>tensorParallelSize</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>all GPUs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--tp (capped at the visible / pinned GPUs; must divide the model&apos;s KV heads)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>maxRunningRequests</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>256</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--max-running-requests</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>chunkedPrefillSize</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>4096</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--chunked-prefill-size (-1 to disable)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>schedulePolicy</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>lpm</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--schedule-policy (pairs with RadixAttention)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>kvCacheDtype</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>auto</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>auto / fp8_e4m3 / fp8_e5m2 / bf16 (plain fp8 is normalized to fp8_e4m3)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>toolCallParser</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>auto</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>qwen / qwen3_coder / llama3 / pythonic (Llama-4) / mistral / deepseekv3 / deepseekv31 / deepseekv32 / kimi_k2 / glm / glm45 / glm47 / gpt-oss / step3 / hermes / qwen25 / gemma4 / minimax-m2 / … (any parser this sglang build lists)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>reasoningParser</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>auto</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>qwen3 / deepseek-r1 / glm45 / kimi</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>trustRemoteCode</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>true</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--trust-remote-code</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>gpuDevices</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>all</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Pin to GPU indices (also caps --tp)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>extraArgs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>""</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Raw sglang flags → SGLANG_EXTRA_ARGS (e.g. --mamba-ssm-dtype bfloat16)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>contextShift</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>true</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Recycle context window when full</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>compressMemory</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>AIMem conversation compression</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>disableThinking</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Skip reasoning mode</TableCell></TableRow>
                                    </TableBody>
                                </Table>
                            </Box>
                        </Grid>
                        <Grid item xs={12} lg={6}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                    <Chip label="Strata" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                    <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>POST /api/engines/strata/load · driver 580+ · Turing 7.5+</Typography>
                                </Box>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' } }}>
                                    <TableBody>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>size</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>q2_0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>q2_0 / ud_q2_0 / abliterated_q2_0 / iq2_xs / iq3_xxs / iq3_s / coder (Qwen3.8-Flash-Next) or qwen4_compact (Qwen4-35B-A3B .strata, one GPU)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>context</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>262144</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Context in tokens (8K and up; K = 1024)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>kv</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>q4_0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>q4_0 / int8 / k8v4 / fp16 (qwen4_compact defaults to int8)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>parallel</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>1</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Requests served at once (1–8)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>gpuDevices</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>all</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Pin to GPU indices; the card with the widest PCIe link runs the main role</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>tune</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>skip</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>quick / thorough: Strata measures settings for this machine once and saves them in the preset (retune: true repeats it)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>engineSettings</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>{}</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Advanced <code>strata launch --set KEY=VALUE</code> pairs (sticky in the preset; a value of <code>default</code> takes a key back out)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>tuned</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>true</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Add the speed settings measured on this machine for this model and card count (<code>GET /api/engines/strata/tuning</code>) for the keys <code>engineSettings</code> does not name; <code>false</code> loads with Strata's own defaults</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>contextShift</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>true</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Drop the oldest messages instead of failing when a chat outgrows the context</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>compressMemory</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>AIMem conversation compression</TableCell></TableRow>
                                    </TableBody>
                                </Table>
                            </Box>
                        </Grid>
                        <Grid item xs={12} lg={6}>
                            <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                    <Chip label="vLLM" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                    <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>POST /api/engines/vllm/load · Turing 7.5+</Typography>
                                </Box>
                                <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' } }}>
                                    <TableBody>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>repoId</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>—</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Hugging Face repo, owner/name</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>maxModelLen</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>16384</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--max-model-len</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>gpuMemoryUtilization</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>0.9</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--gpu-memory-utilization (0.1–0.97)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>tensorParallelSize</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>1</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>--tensor-parallel-size (capped at the visible GPUs)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>toolCallParser</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>auto</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>qwen3_coder / hermes / llama3_json / mistral / deepseek_v3 (picked from the repo name)</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>reasoningParser</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>auto</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>qwen3 / deepseek_r1</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>gpuDevices</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>all</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Pin to GPU indices</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>extraArgs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>""</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Raw vLLM flags</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>contextShift</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>true</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Drop the oldest messages instead of failing</TableCell></TableRow>
                                        <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>compressMemory</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>AIMem conversation compression</TableCell></TableRow>
                                    </TableBody>
                                </Table>
                            </Box>
                        </Grid>
                    </Grid>

                </Box>

            </Box>

            )}

            {/* API Endpoints (also subsumes API Permissions —
                the scope legend now sits at the top of the body). */}
            {activeDocSection === 'api-endpoints' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>API Endpoints</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Permission scopes and endpoint reference</Typography>
                        </Box>
                    </Box>

                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>
                    {/* Permission scope legend — what each scope grants on an
                        API key. The endpoint table below is grouped by the
                        same scopes, so the legend reads as a key. */}
                    {(() => {
                        const accentScope = {
                            chip: { bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)' },
                            row:  { bgcolor: 'var(--accent-muted)', border: '1px solid var(--accent-muted)' },
                        };
                        const successScope = {
                            chip: { bgcolor: 'rgba(34,197,94,0.18)', color: 'var(--success)', border: '1px solid rgba(34,197,94,0.30)' },
                            row:  { bgcolor: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.15)' },
                        };
                        const errorScope = {
                            chip: { bgcolor: 'rgba(239,68,68,0.18)', color: 'var(--error)', border: '1px solid rgba(239,68,68,0.30)' },
                            row:  { bgcolor: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.15)' },
                        };
                        const SCOPES = [
                            { label: 'query',     desc: 'Chat, completions, web search, Playwright', style: accentScope  },
                            { label: 'models',    desc: 'List, download, load/unload, configs',      style: accentScope  },
                            { label: 'instances', desc: 'List, stop, slots, clear KV cache',         style: successScope },
                            { label: 'agents',    desc: 'Agents, tools, tasks, file ops',            style: accentScope  },
                            { label: 'admin',     desc: 'API keys, backend, system, apps',           style: errorScope   },
                        ];
                        return (
                            <Box sx={{ mb: 2 }}>
                                <Typography className="doc__title" sx={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-primary)', mb: 1 }}>
                                    Permission scopes
                                </Typography>
                                <Box className="doc__scopes" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 1 }}>
                                    {SCOPES.map((s) => (
                                        <Box
                                            key={s.label}
                                            sx={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 1,
                                                px: 1.25,
                                                py: 0.75,
                                                borderRadius: 1.5,
                                                ...s.style.row,
                                            }}
                                        >
                                            <Chip
                                                label={s.label}
                                                size="small"
                                                sx={{ height: 20, fontSize: '0.65rem', fontWeight: 600, ...s.style.chip }}
                                            />
                                            <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                                                {s.desc}
                                            </Typography>
                                        </Box>
                                    ))}
                                </Box>
                                <Box sx={{ mt: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
                                    <WarningIcon sx={{ fontSize: 14, color: 'var(--warning)' }} />
                                    <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                                        Auth endpoints use session auth only.
                                    </Typography>
                                </Box>
                            </Box>
                        );
                    })()}
                    <Box className="doc__card" sx={{ bgcolor: 'var(--bg-tertiary)', borderRadius: 2, overflow: 'hidden' }}>
                    <TableContainer>
                        <Table size="small" className="doc__table" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.75, px: 1.5, fontSize: '0.75rem' } }}>
                            <TableBody>
                                {/* Query Permission */}
                                <TableRow>
                                    <TableCell colSpan={3} sx={{ bgcolor: 'var(--accent-muted)', py: 0.75 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <Chip label="query" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                            <Typography className="doc__title" sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Query Endpoints</Typography>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/chat</TableCell><TableCell sx={{ color: 'var(--text-secondary)', width: 50 }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Chat with streaming support</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/chat/stream</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>SSE streaming chat</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/chat/upload</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Upload files for chat (returns attachmentId for PDFs / xlsx)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/attachments/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Fetch raw attachment bytes (PDF, etc.)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/attachments/:id/meta</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Fetch attachment metadata (xlsx sheets[], etc.)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/complete</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Text completion</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/conversations</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create conversations</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/conversations/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage conversation</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/conversations/:id/messages</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Save (replace) the conversation&apos;s messages — body <code>{`{ messages: [...] }`}</code></TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/conversations/:id/streaming</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Background-stream status / cancel</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/conversations/:id/turns</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Start a parallel turn on a free slot (202 <code>{`{ jobId }`}</code>; 409 = queue it) / poll it (<code>?live=1</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/conversations/:id/turns/:jobId</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Claim a finished parallel turn / cancel a running one</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/chat/capacity</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Per-model slots / busy / free (used to start a second message in parallel)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/memories</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Core memory (one per theme of work) — list themes / set a theme&apos;s guidance <code>{`{ theme, notes }`}</code> / clear all (account-scoped, shared across web + omp)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/memories/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PATCH/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Get one theme / edit notes, pause (<code>enabled</code>) or add a <code>lesson</code> / reset the theme</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/memories/recall</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Preview what an ask would recall (<code>{`{ text }`}</code> → theme + memory block)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/memories/stats</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Core-memory Stats: task counts, findings, memory impact, learning curve, response time, self-correction (<code>?range=24h|7d|30d|90d|1y</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/memories/stats/stream</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>SSE feed: one frame per recorded task, playbook rewrite, correction or self-correction step</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/memories/episodes</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Archived past tasks used for similar-task recall (<code>?theme=&amp;limit=</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/memories/self-correct</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Run the self-correction check now (reverts or rewrites a playbook whose theme got measurably worse)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/chat/continuation/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Chunked-content queue status</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/search</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Web search with content fetch</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/url/fetch</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Read up to 3 URLs through the full fetch cascade; a page that refuses every automated read falls back to the browser agent, the Internet Archive or search-index excerpts (<code>fallback: false</code> turns that off)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/playwright/fetch</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Stealth browser fetch</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/playwright/interact</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Page interaction</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/playwright/status</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Browser status</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/link-preview</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Preview image of a page for source cards (<code>?url=&amp;wait=ms</code>): 200 = 640×400 JPEG, 202 = still rendering, 404 = could not render</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/browser-agent/shots/:runId/:file</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Step screenshots from a <code>browser_agent</code> run (owner only, kept 14 days)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/docs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DevDocs reference lookup</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/logs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Process-log history backfill (<code>?since=&lt;seq&gt;&amp;limit=</code>); same visibility as the WebSocket</TableCell></TableRow>

                                {/* Models Permission */}
                                <TableRow>
                                    <TableCell colSpan={3} sx={{ bgcolor: 'var(--accent-muted)', py: 0.75 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <Chip label="models" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                            <Typography className="doc__title" sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Model Management</Typography>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List all models</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models/pull</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Download from HuggingFace</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models/:name/load</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Start a model instance — <code>backend</code>: <code>llamacpp</code>, <code>sglang</code> or <code>auto</code> (the engine router picks)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models/load-hf</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Load a HuggingFace repo. <code>engine</code>: <code>auto</code>, <code>sglang</code> (default) or <code>vllm</code></TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Engines, installed versions, available updates and this machine's hardware</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/plan</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Rank the engines for a model (<code>modelName</code> or <code>hfRepoId</code>) with the reasons</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/instances</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Running Strata and vLLM instances (needs the <code>instances</code> scope, like DELETE below)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/instances/:name</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Stop a Strata or vLLM instance</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/strata/load</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Start Qwen3.8-Flash-Next with Strata (<code>size</code>, <code>context</code>, <code>parallel</code>, <code>gpuDevices</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/vllm/load</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Start a HuggingFace repo with vLLM (<code>repoId</code>, <code>maxModelLen</code>, <code>tensorParallelSize</code>, <code>gpuDevices</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/:id/install</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Admin: pull a published engine image</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Admin: turn an engine on or off (<code>{'{ enabled }'}</code>). Off: update.sh, build.sh and Upgrade all leave it alone and the router never picks it</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Admin: <code>?scope=old</code> removes every image but the one in use; <code>?scope=all</code> uninstalls it (refused while a model runs on it) and turns it off</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/upgrades</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Upgrade status per engine: stage, progress, test verdict, rollback point, history</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/:id/releases</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Recent upstream releases with notes</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/:id/upgrade</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Admin: build or download a version, test it against the current one, install if it passes (<code>force</code> installs anyway)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/upgrade-all</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Admin: every installed engine that is on and has a newer release</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/upgrade/cancel</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Admin: stop the running upgrade</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/engines/:id/rollback</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Admin: back to the version the last upgrade replaced</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models/:name/ngram-table</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>N-gram (PLE) table facts and where auto would place it</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/instances/live-stats</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Live statistics of every loaded model: tok/s, requests in flight, last request, cache reuse, draft acceptance, uptime</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models/:name</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Delete model</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models/:name/partial</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Remove an incomplete download (409 while it is downloading or loaded)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models/hf-cache</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List HuggingFace cache contents (sglang downloads)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/models/hf-cache/:dirName</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Delete a cached HF repo</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/model-configs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List all model configs</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/model-configs/:name</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Get/update model config</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/huggingface/search</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Search HF models (format filter: gguf/safetensors/awq/gptq/fp8/nvfp4/bnb/any)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/huggingface/files/:owner/:repo</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List repo files</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/huggingface/repo-size/:owner/:repo</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Total size of an HF repo (pre-download size check)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/downloads</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List active downloads</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/downloads/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Cancel download</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/downloads/partial</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List interrupted downloads (pulling the same repo again resumes them)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/system/resources</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Hardware info</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/system/optimal-settings</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Calculate optimal settings</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/model-roles</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Two-model pairing (primary / secondary, mode) — read (any user) / set the server default (admin)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/system/tools-catalog</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List native tools the chat model can invoke</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/system/egress-proxy</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Egress-proxy status / sandbox info</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/system/web-route</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Tor routing: mode, Tor status and exit IP, sites sent to this host's IP</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/system/web-route/clear</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Forget that a site refuses Tor (<code>{'{ site }'}</code>, or all)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/sandbox/run-code</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Execute code in the sandboxed runner</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/tool-artifacts/:runId/:filename</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Download artifacts produced by a tool run</TableCell></TableRow>

                                {/* Instances Permission */}
                                <TableRow>
                                    <TableCell colSpan={3} sx={{ bgcolor: 'rgba(34, 197, 94, 0.1)', py: 0.75 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <Chip label="instances" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'rgba(34,197,94,0.18)', color: '#22c55e', border: '1px solid rgba(34,197,94,0.30)', fontWeight: 600 }} />
                                            <Typography className="doc__title" sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Instance Management</Typography>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>/api/sglang/instances</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List sglang instances</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>/api/sglang/instances/:name</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Stop sglang instance</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>/api/sglang/instances/:name/slots</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Configured concurrent-sequence limit (<code>max_sequences</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>/api/sglang/instances/:name/slots/clear</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Check the instance answers (sglang has no explicit KV-slot clearing)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>/api/llamacpp/instances</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List llama.cpp instances</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>/api/llamacpp/instances/:name</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Stop llama.cpp instance</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>/api/system-prompts</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List system prompts</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>/api/system-prompts/:name</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage system prompt</TableCell></TableRow>

                                {/* Agents Permission */}
                                <TableRow>
                                    <TableCell colSpan={3} sx={{ bgcolor: 'var(--accent-muted)', py: 0.75 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <Chip label="agents" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                            <Typography className="doc__title" sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Agent System</Typography>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agents</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create agents</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agents/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage agent</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agents/:id/regenerate-key</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Regenerate agent key</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent-permissions</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage permissions</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/skills</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create skills</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/skills/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage skill</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/skills/:skillName/execute</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Execute skill</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/markdown-skills</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create markdown skills</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/markdown-skills/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage markdown skill</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agents/skills/available</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List skills available to an agent</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agents/skills/discover</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Discover skills</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agents/skills/recommend</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Recommend skills for a task</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/tasks</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create tasks</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/tasks/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage task</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent/file/read</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Read file</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent/file/write</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Write file</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent/file/delete</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Delete file</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent/file/list</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List directory</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent/file/move</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Move/rename file</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent-workspaces</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List sandbox workspaces (agents + webchat sessions; admins see all) / DEL clears every workspace you may manage (admins: all users&apos;)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent-workspaces/:owner/:bucket</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Delete a sandbox workspace</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent-workspaces/file</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Download / upload a file in the caller&apos;s agent workspace (omp host⇆workspace bridge; API-key callers only)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/agent-workspaces/inventory</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>File inventory of the caller&apos;s agent workspace (the omp extension injects this into its system prompt so sandbox state survives compaction)</TableCell></TableRow>

                                {/* Argus (any signed-in user or key; no separate permission) */}
                                <TableRow>
                                    <TableCell colSpan={3} sx={{ bgcolor: 'var(--accent-muted)', py: 0.75 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <Chip label="Argus" size="small" className="doc__tag" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                            <Typography className="doc__title" sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Argus background agent (any session or key, no separate permission)</Typography>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Snapshot of the account: tasks (<code>jobs</code>), permissions, connections, schedules, log, preferences, the exchange with Argus, usage / DEL erases all Argus data of the account</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/summary</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Counts: approvals, running, waiting, stuck</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/events</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Per-account SSE stream: <code>sync</code>, <code>job</code>, <code>notice</code> and <code>chat_*</code> frames</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/jobs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Create a task from a goal (optional <code>conversationId</code>, <code>plan</code>, <code>start</code>, <code>persist</code>) / <code>DELETE ?done=1</code> clears finished tasks</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/jobs/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>The full task with step results and files / end a running task or remove a finished one</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/jobs/:id/approve</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Approve the waiting step. Same shape: <code>/decline</code>, <code>/pause</code>, <code>/resume</code>, <code>/retry</code>, <code>/skip</code></TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/jobs/:id/persist</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Persistent mode on or off for a task that is not finished (body <code>{`{ on }`}</code>). On a persistent task that stopped after its rounds, <code>/retry</code> keeps going and <code>/skip</code> accepts the work as it is</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/jobs/:id/steps</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Add a step (body <code>{`{ text }`}</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/jobs/:id/steps/:i</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>DELETE</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Remove a step that has not started</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/jobs/:id/steps/:i/hold</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Add or remove an approval on one step (body <code>{`{ hold }`}</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/rules</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Permissions per kind (<code>look</code>, <code>draft</code>, <code>code</code>, <code>act</code>, <code>msg</code>): <code>do</code>, <code>tell</code> or <code>ask</code></TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/access/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Connections <code>chats</code>, <code>web</code>, <code>files</code>, <code>telegram</code>, <code>slack</code> (body <code>{`{ mode?, fields? }`}</code>); <code>POST …/test</code> sends a test message</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/schedules</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Create a schedule (body <code>{`{ text, time, days?, every?, auto? }`}</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/schedules/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Change, pause (<code>on: false</code>) or delete a schedule; <code>POST …/run</code> runs it now</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/prefs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Name, tone, notifications, quiet hours, model and effort</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/chat</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Send a task or a question to Argus (body <code>{`{ text, conversationId?, persist? }`}</code>; 202, the reply arrives over the event stream; 409 while one is being written) / DEL clears the exchange with Argus. <code>POST …/stop</code> stops the reply</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/plans/:msgId/start</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Start a plan (optional body <code>{`{ persist }`}</code>); <code>…/discard</code> discards it</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/send</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Hand a saved chat to Argus (body <code>{`{ conversationId, text?, messageId? }`}</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/argus/chats</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Saved chats, filtered by <code>?q=</code>, to attach to a task</TableCell></TableRow>

                                {/* Admin Permission */}
                                <TableRow>
                                    <TableCell colSpan={3} sx={{ bgcolor: 'rgba(239, 68, 68, 0.1)', py: 0.75 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <Chip label="admin" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'rgba(239,68,68,0.18)', color: '#ef4444', border: '1px solid rgba(239,68,68,0.30)', fontWeight: 600 }} />
                                            <Typography className="doc__title" sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Administration</Typography>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/auth/has-users</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Check if users exist</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/auth/register</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Register user</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/auth/login</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Login</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/auth/logout</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Logout (browser session only)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/auth/me</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Current user (session) or the calling API key&apos;s details</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/me/preferences</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Per-user preferences (theme, fonts, layout; scoped per app via ?app=webapp|chat) — session only</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/auth/password</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Change password (session auth only)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/auth/reset-password</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Self-service password reset</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/users</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create users (admin browser session)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/users/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Update/delete user (admin browser session)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/users/:id/disable</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Disable user (admin browser session)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/users/:id/enable</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Enable user (admin browser session)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/users/:username/reset-password</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Admin resets a user&apos;s password (admin browser session)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/users/invite</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Generate user invite link (admin browser session)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/api-keys</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create API keys</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/api-keys/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Update/delete key</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/api-keys/:id/revoke</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Revoke API key</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/api-keys/:id/stats</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Get key stats</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/api-keys/:id/clear-usage</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Reset usage counters</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/apps</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List apps</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/apps/:name/start</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Start app</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/apps/:name/stop</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Stop app</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/apps/:name/restart</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Restart app</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/system/reset</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Stop every instance and DELETE every downloaded model (admin; body <code>{`{ confirmation: "RESET" }`}</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>/api/system-settings</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Server-wide settings (e.g. <code>allowInternalNetwork</code> SSRF relaxation; cloud-metadata IPs stay blocked)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/system-settings/public</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Non-admin subset any signed-in user may read (e.g. <code>uploadMaxMb</code>)</TableCell></TableRow>

                                {/* OpenAI Compatible */}
                                <TableRow>
                                    <TableCell colSpan={3} sx={{ bgcolor: 'rgba(251, 191, 36, 0.1)', py: 0.75 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <Chip label="OpenAI" size="small" className="doc__tag" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'rgba(251,191,36,0.3)' }} />
                                            <Typography className="doc__title" sx={{ fontSize: '0.7rem', fontWeight: 600 }}>OpenAI-compatible ({baseUrl}/v1, query permission)</Typography>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--warning)' }}>/v1/chat/completions</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>OpenAI-compatible chat — routed to the model named in <code>model</code> (case-insensitive, unique prefix ok); <code>&quot;auto&quot;</code> or no model = the free-slot pool across every loaded model</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--warning)' }}>/v1/completions</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>OpenAI-compatible text completion</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--warning)' }}>/v1/models</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Every loaded model with <code>context_window</code>, <code>max_concurrency</code> and <code>capacity</code> (slots / busy / free); with 2+ models an <code>auto</code> pool entry</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--warning)' }}>/v1/capacity</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Parallel slots per loaded model — how many agents can run at once (for agent harnesses)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--warning)' }}>/v1/*</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>ALL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Catch-all proxy: any other sglang/llama.cpp endpoint forwards verbatim</TableCell></TableRow>

                                {/* omp Terminal Agent */}
                                <TableRow>
                                    <TableCell colSpan={3} sx={{ bgcolor: 'rgba(168, 85, 247, 0.1)', py: 0.75 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <Chip label="omp" size="small" className="doc__tag" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'var(--border-focus)', color: 'var(--text-primary)' }} />
                                            <Typography className="doc__title" sx={{ fontSize: '0.7rem', fontWeight: 600 }}>omp Terminal Agent (bearer-only auth; every <code>/api/pi/*</code> path is a legacy alias)</Typography>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--text-primary)' }}>/api/omp/install</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Bash auto-installer (curl | bash). Installs the prebuilt omp binary, the extension and config; handles MITM TLS. Also served at /api/pi/install (legacy).</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--text-primary)' }}>/api/omp/install.ps1</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PowerShell auto-installer for native Windows — no WSL, no admin. Installs omp.exe, the extension and config, and persists env user-scope. Also served at /api/pi/install.ps1 (legacy).</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--text-primary)' }}>/api/omp/extension/:file</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Serves modelserver.ts, package.json, README.md, install.sh, install.ps1</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--text-primary)' }}>/api/omp/pair</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Two-model pairing status for omp (configured / active / reason)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--text-primary)' }}>/api/omp/assistant/jobs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>omp ask_assistant / await_assistant — dispatch background jobs / collect results (<code>?wait=ms</code>)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--text-primary)' }}>/api/omp/summarize</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Compaction summary on the fast pair model (<code>conversation</code>, <code>previousSummary</code>, <code>mode: history|turn_prefix</code>, <code>background</code>)</TableCell></TableRow>

                            </TableBody>
                        </Table>
                    </TableContainer>
                    </Box>

                </Box>

            </Box>

            )}

            {/* Utility Scripts */}
            {activeDocSection === 'utility-scripts' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Utility Scripts</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Management scripts and custom patches</Typography>
                        </Box>
                    </Box>

                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>
                    {/* Management Scripts */}
                    <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>
                        Management Scripts
                    </Typography>
                    <Typography sx={{ fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1.5 }}>
                        Shell scripts for service lifecycle management. Run from project root directory.
                    </Typography>
                    <TableContainer className="doc__card" component={Paper} variant="outlined" sx={{ mb: 2.5 }}>
                        <Table size="small" className="doc__table" sx={compactTableSx}>
                            <TableHead>
                                <TableRow>
                                    <TableCell sx={{ fontWeight: 600, width: '25%' }}>Script</TableCell>
                                    <TableCell sx={{ fontWeight: 600 }}>Description</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--success)' }}>./start.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Start the webapp (:3001) and chat (:3002) containers; rebuilds the chat image if its code changed and generates / refreshes the SSL certs. Models are started from My Models → Load.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>./stop.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Stop all services and cleanup running model instances.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>./build.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Build every Docker image (llamacpp, sglang, sandbox-runtime, webapp, chat) with parallel builds, auto-resume, and state tracking — only images whose inputs changed are rebuilt.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--warning)' }}>./reload.sh [service]</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Rebuild and restart services without data loss. Options: webapp (= <code>update.sh --no-pull --force webapp</code>), all</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>./update.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}><code>sudo ./update.sh</code> — pull the latest code from GitHub, rebuild only the images whose build inputs changed, redeploy webapp / chat, run post-update tests, and clean up. Options: --dry-run, --no-pull, --force &lt;webapp|chat|sandbox-runtime|llamacpp|sglang|all&gt; (repeatable), --stop-instances, --ref, --repo, --discard-local, --skip-build, --skip-deploy, --skip-tests, --no-cleanup, --deep-clean, --no-engine-upgrade. At the end it upgrades every installed engine with a newer release (tested against the current one); engines turned off in My Models → Inference engines are never rebuilt or upgraded (not even with <code>--force all</code>; name one, e.g. <code>--force llamacpp</code>, to override).</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>./engines.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Install or refresh the optional engines: <code>status</code>, <code>install strata|vllm|all</code>, <code>refresh</code> (skips engines that are turned off)</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>scripts/engine-upgrade.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Upgrade an engine safely (what the console&apos;s Upgrade buttons run): <code>--engine llamacpp|sglang|strata|vllm</code> with <code>status</code>, <code>check</code>, <code>upgrade [--version X] [--force]</code>, <code>rollback</code>, <code>upgrade-all [--force]</code> (skips engines that are off), <code>is-off &lt;engine&gt;</code>, <code>test-models</code>. The new version is tested against the current one before it is installed; the previous one stays for rollback.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--error)' }}>./reset.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Restart from a clean container state: stops model instances and services, removes the webapp_data volume, restarts. Accounts, API keys, conversations and models (all under ./models) are kept. Options: -f / --force (skip confirmation), --rebuild (rebuild llamacpp, sglang, webapp and chat with no cache — 20–30 min), --full (factory reset: also deletes ./models, including every account, key and conversation)</TableCell></TableRow>
                                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>./wsl-setup.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>WSL Native-Docker bootstrap: installs Docker + NVIDIA Container Toolkit inside WSL2 (run once on Windows hosts before ./build.sh).</TableCell></TableRow>
                                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>./wsl-expose.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Make :3001 / :3002 reachable from other machines on the LAN when running in WSL2 (portproxy for NAT mode, firewall rule for mirrored mode).</TableCell></TableRow>
                            </TableBody>
                        </Table>
                    </TableContainer>

                    {/* Internal Scripts */}
                    <Typography className="doc__title" sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>
                        Internal Scripts
                    </Typography>
                    <Typography sx={{ fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1.5 }}>
                        Scripts in the <code style={{ background: 'var(--border-hover)', padding: '2px 6px', borderRadius: '4px' }}>scripts/</code> folder for specific tasks.
                    </Typography>
                    <TableContainer className="doc__card" component={Paper} variant="outlined" sx={{ mb: 2.5 }}>
                        <Table size="small" className="doc__table" sx={compactTableSx}>
                            <TableHead>
                                <TableRow>
                                    <TableCell sx={{ fontWeight: 600, width: '35%' }}>Script</TableCell>
                                    <TableCell sx={{ fontWeight: 600 }}>Description</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>scripts/manage-users.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Interactive user account management: list users, create admin, reset passwords, delete accounts.</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>scripts/download_model.py</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Python script for downloading GGUF models from HuggingFace (used internally by webapp).</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>scripts/download_model.sh</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Shell wrapper for downloading models (delegates to the Python script).</TableCell></TableRow>
                                <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>scripts/migrate-to-multiuser.js</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>One-time migration: convert single-user data layout to per-user.</TableCell></TableRow>
                            </TableBody>
                        </Table>
                    </TableContainer>

                    {/* Build Options */}
                    <Box className="doc__card" sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 1.5, border: '1px solid var(--accent-muted)' }}>
                        <Typography className="doc__title" sx={{ fontSize: '0.75rem', fontWeight: 600, mb: 0.5, color: 'var(--accent-primary)' }}>Build Script Options</Typography>
                        <Typography className="doc__code" sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                            ./build.sh --no-cache    # Force rebuild without Docker cache<br/>
                            ./build.sh --no-parallel # Sequential builds (for low RAM)<br/>
                            ./build.sh --no-resume   # Clear build state, start fresh<br/>
                            ./build.sh --retry 3     # Set retry attempts (default: 2)<br/>
                            ./build.sh --no-cleanup  # Skip Docker cleanup after the build<br/>
                            ./build.sh --skip-ssl-check # Skip corporate SSL-inspection detection<br/>
                            ./build.sh --engines all    # Also install optional engines (strata, vllm or all)
                        </Typography>
                    </Box>

                </Box>

            </Box>

            )}

            {/* System Reset */}
            {activeDocSection === 'system-reset' && (

            <Box className="doc" sx={docSectionSx}>

                <Box className="doc__head" sx={docSectionHeaderSx}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>System Reset</Typography>
                            <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Delete models and clean up resources</Typography>
                        </Box>
                    </Box>

                </Box>

                <Box className="doc__body" sx={docSectionBodySx}>
                    <Box className="doc__card" sx={{ p: 2, bgcolor: 'rgba(239, 68, 68, 0.08)', borderRadius: 2, border: '1px solid rgba(239, 68, 68, 0.2)', mb: 2 }}>
                        <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            Stops all running instances, <strong style={{ color: 'var(--error)' }}>deletes every downloaded model</strong> in the models folder, and removes leftover sglang containers. API keys, accounts, system prompts, conversations and settings are kept, and the sglang Hugging Face cache is not touched. The shell script is different: <code style={{ fontSize: '0.7rem' }}>./reset.sh</code> keeps models, and <code style={{ fontSize: '0.7rem' }}>./reset.sh --full</code> wipes everything under <code style={{ fontSize: '0.7rem' }}>./models</code>, including accounts, API keys and conversations.
                        </Typography>
                    </Box>
                    <Button
                        variant="outlined"
                        color="error"
                        onClick={() => setResetDialogOpen(true)}
                        fullWidth
                        size="small"
                    >
                        Reset System
                    </Button>

                </Box>

            </Box>

            )}

            </Box>
        </Box>
        </div>
            <Dialog open={resetDialogOpen} onClose={() => setResetDialogOpen(false)} maxWidth="sm" fullWidth fullScreen={isMobile}>
                <DialogHead onClose={closeReset}>
                    {isMobile ? 'System reset' : (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <WarningIcon color="error" />
                            <Typography variant="h6">System Reset Confirmation</Typography>
                        </Box>
                    )}
                </DialogHead>
                <DialogContent>
                    <Alert severity="error" sx={{ mb: 3 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
                            This action cannot be undone!
                        </Typography>
                        <Typography variant="body2">
                            This will:
                        </Typography>
                        <ul style={{ marginTop: 8, marginBottom: 0 }}>
                            <li>Stop all running model instances</li>
                            <li>Delete all downloaded models</li>
                            <li>Clean up Docker containers and volumes</li>
                        </ul>
                        <Typography variant="body2" sx={{ mt: 1 }}>
                            Preserved: API keys, system prompts, configurations
                        </Typography>
                    </Alert>

                    <FormControlLabel
                        control={
                            <Checkbox
                                checked={resetChecked}
                                onChange={(e) => setResetChecked(e.target.checked)}
                                color="error"
                            />
                        }
                        label="I understand this will delete all models"
                    />

                    <TextField
                        fullWidth
                        label="Type RESET to confirm"
                        value={resetConfirmation}
                        onChange={(e) => setResetConfirmation(e.target.value)}
                        sx={{ mt: 2 }}
                        helperText="Type the word RESET in capital letters"
                    />
                </DialogContent>
                <DialogActions>
                    {!isMobile && <Button onClick={closeReset}>Cancel</Button>}
                    <Button
                        onClick={handleSystemReset}
                        color="error"
                        variant="contained"
                        disabled={!resetChecked || resetConfirmation !== 'RESET'}
                    >
                        Reset System
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}

export default React.memo(DocsPanel);
