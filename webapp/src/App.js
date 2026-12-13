import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
// Use native WebSocket (W3C-compliant in all modern browsers)
import { useAuthStore } from './stores/useAuthStore';
import { useAppStore } from './stores/useAppStore';
import SystemResourceMonitor from './components/SystemResourceMonitor';
import { logout as performLogout } from './services/auth';
import { ThemeProvider, alpha } from '@mui/material/styles';
import { createAppTheme } from './theme';
import CssBaseline from '@mui/material/CssBaseline';
import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import IconButton from '@mui/material/IconButton';
import { MenuIcon } from './components/Icons';
import { DeleteIcon } from './components/Icons';
import { EditIcon } from './components/Icons';
import { CloudDownloadIcon } from './components/Icons';
import { RefreshIcon } from './components/Icons';
import { CheckCircleIcon } from './components/Icons';
import { WarningIcon } from './components/Icons';
import { PlayArrowIcon } from './components/Icons';
import { StopIcon } from './components/Icons';
import { SearchIcon } from './components/Icons';
import { SettingsIcon } from './components/Icons';
import { StorageIcon } from './components/Icons';
import { TerminalIcon } from './components/Icons';
import { ExpandMoreIcon } from './components/Icons';
import { ExpandLessIcon } from './components/Icons';
import { SaveIcon } from './components/Icons';
import { ClearIcon } from './components/Icons';
import { MemoryIcon } from './components/Icons';
import { ChatIcon } from './components/Icons';
import { TuneIcon } from './components/Icons';
import { InfoIcon } from './components/Icons';
import { HelpOutlineIcon } from './components/Icons';
import { MenuBookIcon } from './components/Icons';
import { FilterListIcon } from './components/Icons';
import { VpnKeyIcon } from './components/Icons';
import { ContentCopyIcon } from './components/Icons';
import { VisibilityIcon } from './components/Icons';
import { VisibilityOffIcon } from './components/Icons';
import { AddIcon } from './components/Icons';
import { EmailIcon } from './components/Icons';
import { DragIndicatorIcon } from './components/Icons';
import { ArrowBackIcon } from './components/Icons';
import { ArrowForwardIcon } from './components/Icons';
import { ArrowUpwardIcon } from './components/Icons';
import { ArrowDownwardIcon } from './components/Icons';
import { NavigateBeforeIcon } from './components/Icons';
import { NavigateNextIcon } from './components/Icons';
import { AppsIcon } from './components/Icons';
import { CancelIcon } from './components/Icons';
import { RestartAltIcon } from './components/Icons';
import { CodeIcon } from './components/Icons';
import { FavoriteIcon } from './components/Icons';
import Paper from '@mui/material/Paper';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Snackbar from '@mui/material/Snackbar';
// MUI Accordion / AccordionSummary / AccordionDetails imports were
// removed — Docs tab no longer uses chevron-driven accordions.
import Alert from '@mui/material/Alert';
import Chip from '@mui/material/Chip';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardActions from '@mui/material/CardActions';
import Divider from '@mui/material/Divider';
import CircularProgress from '@mui/material/CircularProgress';
import Tooltip from '@mui/material/Tooltip';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import Input from '@mui/material/Input';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Drawer from '@mui/material/Drawer';
import Collapse from '@mui/material/Collapse';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import Slider from '@mui/material/Slider';
import InputAdornment from '@mui/material/InputAdornment';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Autocomplete from '@mui/material/Autocomplete';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import LinearProgress from '@mui/material/LinearProgress';
import Checkbox from '@mui/material/Checkbox';
import { AccountCircleIcon } from './components/Icons';
import { PeopleIcon } from './components/Icons';
import { LogoutIcon } from './components/Icons';
import Menu from '@mui/material/Menu';
import useMediaQuery from '@mui/material/useMediaQuery';
import {
    Search as LucideSearch,
    HardDrive as LucideHardDrive,
    DownloadCloud,
    Users as LucideUsers,
    KeyRound as LucideKey,
    BookOpen as LucideBookOpen,
    Terminal as LucideTerminal,
    LayoutGrid as LucideLayoutGrid,
    Boxes as LucideBoxes,
    BookMarked as LucideMemory,
} from 'lucide-react';
import ThemePicker from './components/ThemePicker';
import AppSidebar from './components/AppSidebar';
import LogsPanel from './components/LogsPanel';
import UsersPanel from './components/UsersPanel';
import MemoryPanel from './components/MemoryPanel';
import AppsPanel from './components/AppsPanel';
import ModelRolesCard from './components/ModelRolesCard';
import EnginesCard, { EngineHint, StrataCopyDialog, EnginePicker, EngineLoadForm, defaultEngineForm } from './components/EnginesCard';
import LibraryDownload from './components/LibraryDownload';
import MyModelsPanel from './components/MyModelsPanel';
import ModelsSection from './components/ModelsSection';
import RunningInstancesPanel from './components/RunningInstancesPanel';
import UserDialog from './components/UserDialog';
import { usePreferencesStore } from './stores/usePreferencesStore';

// Theme is now created dynamically using createAppTheme from ./theme.js

// Helper functions
const extractParameterSize = (filename) => {
    const match = filename.match(/(\d+\.?\d*)[Bb]/);
    return match ? match[1] + 'B' : null;
};

const extractQuantization = (filename) => {
    const base = filename.split('/').pop();
    // Match real quant tokens, capturing the FULL token incl. trailing size letters
    // (XL/XXS/NL...), an optional UD- (unsloth dynamic) prefix, and float types.
    // Examples: UD-Q4_K_XL, Q4_0, Q8_0, IQ4_XS, IQ2_XXS, TQ1_0, BF16, F16, F32, MXFP4.
    const match = base.match(
        /(?:UD[-_])?(?:I?Q\d+(?:_[0-9A-Z]+)*|TQ\d+_\d+|MXFP4|BF16|FP16|F16|FP8|F32)/i
    );
    if (match) {
        return match[0].toUpperCase().replace(/-/g, '-').replace(/_+/g, '_');
    }
    return null;
};

// Classify a GGUF sibling into a main model quant, a vision projector (mmproj),
// or a speculative-decoding draft head (MTP / *-assistant). Draft heads and
// projectors are NOT standalone-loadable models, so the picker must mark them
// and the loader must never auto-select one as the primary model.
const classifyGgufFile = (rfilename) => {
    const lower = rfilename.toLowerCase();
    // A Strata build (.strata): the label and the files it needs come from the server.
    if (lower.endsWith('.strata')) return { kind: 'strata', quant: null, label: rfilename.split('/').pop().replace(/\.strata$/i, '') };
    const base = rfilename.split('/').pop().replace(/\.gguf$/i, '');
    const quant = extractQuantization(rfilename);
    if (lower.includes('mmproj') || /(vision|audio|text)-?encoder|-encoder\.gguf$/.test(lower)) {
        return { kind: 'mmproj', quant, label: quant ? `mmproj · ${quant}` : base };
    }
    // Genuine standalone draft head: an MTP/ subfolder, an MTP tag immediately
    // before .gguf (model-F16-MTP.gguf, optionally split), or a *-assistant drafter.
    // A mid-name "MTP-Preserved" / "Native-MTP" marks a MAIN model that keeps its
    // built-in MTP heads (loads standalone with spec-type=draft-mtp) — NOT a draft.
    if (/(?:^|\/)mtp\//i.test(rfilename)
        || /[._-]mtp(?:-\d{5}-of-\d{5})?\.gguf$/i.test(lower)
        || /-assistant\.gguf$/i.test(lower)) {
        return { kind: 'draft', quant, label: quant ? `MTP · ${quant}` : base };
    }
    return { kind: 'main', quant, label: quant || base };
};

const isSplitFile = (filename) => {
    return /-\d{5}-of-\d{5}\.gguf$/i.test(filename);
};

const getSplitInfo = (filename) => {
    const match = filename.match(/-(\d{5})-of-(\d{5})\.gguf$/i);
    if (match) {
        return { part: parseInt(match[1]), total: parseInt(match[2]) };
    }
    return null;
};

const formatFileSize = (bytes) => {
    if (!bytes) return '';
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb < 1) {
        const mb = bytes / (1024 * 1024);
        return `${mb.toFixed(0)} MB`;
    }
    return `${gb.toFixed(2)} GB`;
};

const formatDuration = (seconds) => {
    if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return null;
    const s = Math.round(seconds);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m < 60) return rem ? `${m}m ${rem}s` : `${m}m`;
    const h = Math.floor(m / 60);
    const mRem = m % 60;
    return mRem ? `${h}h ${mRem}m` : `${h}h`;
};

// Settings tooltips - detailed descriptions for all sglang configuration options
const SETTINGS_TOOLTIPS = {
    maxModelLen: "Maximum number of tokens the model can process at once (passed as --context-length). Larger values allow longer conversations but require more VRAM. Your prompt + response must fit within this limit.",
    cpuOffloadGb: "Accepted for compatibility but has no effect on sglang — it has no CPU-offload flag. Use the llama.cpp backend (GPU layers) when a model does not fit in VRAM.",
    memFractionStatic: "--mem-fraction-static, default 0.88 (clamped to 0.95). Since sglang 0.5.17 it sets how much of the FREE VRAM (measured before the weights load) is kept in reserve: higher = more KV cache, lower = LESS — too low and sglang refuses to start. To share a card with another model, raise it rather than lower it.",
    tensorParallelSize: "Number of GPUs to shard the model across (--tp). Defaults to every visible GPU (or the cards picked under GPUs) and is capped at that count. Must divide the model's KV-head count; optimal settings picks a valid value.",
    maxRunningRequests: "Maximum number of concurrent requests sglang will batch at once (--max-running-requests). Higher values improve throughput but use more KV cache memory. Leave at 256 for general chat; reduce if hitting OOM under load.",
    chunkedPrefillSize: "Chunk size in tokens for prefill (--chunked-prefill-size). 4096 is a balanced default. Set -1 to disable for very small models. Larger chunks improve throughput on long prompts at the cost of latency variance.",
    schedulePolicy: "Request scheduling policy. 'lpm' (longest-prefix-match) pairs with RadixAttention and wins on RAG/multi-turn workloads. 'fcfs' (first-come-first-served) is fine for general chat. 'priority' uses an explicit priority field.",
    kvCacheDtype: "Data type for KV cache (--kv-cache-dtype). 'auto' uses the model's native dtype; 'fp8_e4m3' / 'fp8_e5m2' halve KV memory with minimal quality loss; 'bf16' forces 16-bit. A plain 'fp8' is normalized to fp8_e4m3.",
    trustRemoteCode: "Whether to trust remote code from the model repository (--trust-remote-code). Required for some custom HF model architectures (e.g., GLM-4, certain MoE variants).",
    toolCallParser: "Parser sglang uses to structure tool-call text into message.tool_calls (--tool-call-parser). Auto-detected from the model name: qwen3_coder for Qwen3.5+ and Coder models (they emit XML tool calls), qwen for older Qwen, pythonic for Llama-4, else llama3 / mistral / deepseekv3 / kimi_k2 / glm45 / step3 / gpt-oss by family. Leave empty to disable.",
    reasoningParser: "Parser sglang uses to separate <think> reasoning from the final answer (--reasoning-parser). Auto-detected: qwen3 for Qwen3 thinking, deepseek-r1 for R1, glm45 for GLM-4.5, kimi for Kimi K2. Empty for non-reasoning models.",
    contextShift: "Enable context shifting to automatically truncate old context when the limit is reached. Without this, requests fail when context is full. Recommended for long conversations.",
    disableThinking: "Controls reasoning/thinking mode for models that support it (e.g., Qwen3, Gemma thinking variants). ON = reasoning enabled (model shows its work in <think> blocks). OFF = reasoning disabled (model answers directly, faster).",
    compressMemory: "Enable AIMem memory compression for long conversations. Compresses older messages using deduplication, lossy compression, and relevance ranking to reduce token usage (~48% reduction) while retaining all facts."
};

// Section Header Component
const SectionHeader = ({ icon, title, subtitle, action }) => (
    <Box sx={{ mb: { xs: 1.5, md: 2 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5, gap: 1, flexWrap: 'wrap' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                {icon && React.cloneElement(icon, { sx: { fontSize: 18, color: 'primary.main' } })}
                <Typography variant="h5" sx={{ color: 'text.primary', fontSize: { xs: '1.15rem', md: '1.5rem' }, lineHeight: 1.2 }}>{title}</Typography>
            </Box>
            {action}
        </Box>
        {subtitle && (
            <Typography variant="caption" sx={{ color: 'text.secondary', ml: icon ? 3.5 : 0, display: 'block' }}>
                {subtitle}
            </Typography>
        )}
    </Box>
);


// ---------------------------------------------------------------------------
// GPU picker for the model load dialogs.
//
// Every model container used to take ALL GPUs, and llama.cpp layer-splits one
// model across them — which runs the cards in SEQUENCE, so extra cards buy
// VRAM, not speed. Pinning a model to a subset lets a second model run at full
// speed on the others (the primary/checker pairing). Empty selection = all
// cards, i.e. the historical behaviour.
//
// Module scope on purpose: a component defined inside the dialog body remounts
// on every render and loses focus/checkbox state.
// ---------------------------------------------------------------------------
const GpuSelector = ({ gpus, value, onChange, disabled }) => {
    const list = Array.isArray(gpus) ? gpus : [];
    if (list.length < 2) return null;   // nothing to choose on a single-GPU host
    const selected = Array.isArray(value) ? value : [];
    const allSelected = selected.length === 0 || selected.length === list.length;
    const gb = (bytes) => (bytes / 1024 / 1024 / 1024).toFixed(1);
    const toggle = (index) => {
        const current = selected.length === 0 ? list.map(g => g.index) : selected;
        const next = current.includes(index)
            ? current.filter(i => i !== index)
            : [...current, index].sort((a, b) => a - b);
        // Deselecting everything is meaningless — treat it as "all".
        onChange(next.length === 0 || next.length === list.length ? [] : next);
    };
    return (
        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 1.25 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.75, gap: 1 }}>
                <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>
                    GPUs for this model
                </Typography>
                <Button
                    size="small"
                    onClick={() => onChange([])}
                    disabled={disabled || allSelected}
                    sx={{ minWidth: 0, fontSize: '0.7rem', py: 0 }}
                >
                    Use all
                </Button>
            </Box>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                {list.map(g => {
                    const on = allSelected || selected.includes(g.index);
                    const busy = (g.instances || []).filter(i => i.pinned);
                    return (
                        <Tooltip
                            key={g.index}
                            title={
                                `${g.name || 'GPU'} — ${gb(g.freeMemory)} GB free of ${gb(g.totalMemory)} GB` +
                                (busy.length ? ` · running ${busy.map(i => i.modelName).join(', ')}` : '')
                            }
                        >
                            <Chip
                                label={`GPU ${g.index} · ${gb(g.freeMemory)}G free`}
                                size="small"
                                color={on ? 'primary' : 'default'}
                                variant={on ? 'filled' : 'outlined'}
                                onClick={disabled ? undefined : () => toggle(g.index)}
                                disabled={disabled}
                                // The theme's filled-primary is only 20% alpha,
                                // so dim the unselected chips for real contrast.
                                sx={{ fontSize: '0.7rem', opacity: on ? 1 : 0.5 }}
                            />
                        </Tooltip>
                    );
                })}
            </Box>
            <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: 'text.secondary', fontSize: '0.68rem' }}>
                {allSelected
                    ? `All ${list.length} GPUs — one model split across every card (more VRAM, not more speed).`
                    : `Pinned to GPU ${selected.join(', ')} — ${gb(list.filter(g => selected.includes(g.index)).reduce((sum, g) => sum + g.freeMemory, 0))} GB free there. Other cards stay free for a second model.`}
            </Typography>
        </Box>
    );
};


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
    px: 2.5,
    py: 2,
    bgcolor: 'var(--bg-elevated)',
    borderBottom: '1px solid var(--border-primary)',
    borderLeft: '3px solid var(--accent-primary)',
};
const docSectionBodySx = {
    px: 2.5,
    py: 2.5,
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
    { id: 'automation',      label: 'Automation'          },
    { id: 'web-search',      label: 'Web Search & Fetch'  },
    { id: 'sandbox-skills',  label: 'Sandbox Skills'      },
    { id: 'config-flags',    label: 'Configuration Flags' },
    { id: 'api-endpoints',   label: 'API Endpoints'       },
    { id: 'utility-scripts', label: 'Utility Scripts'     },
    { id: 'system-reset',    label: 'System Reset'        },
];

// Compact table styling for docs — uses theme tokens so it reads correctly
// on light themes (the previous rgba(255,255,255,...) literals washed out
// to invisible borders against a white background).
// Phones: render a wide table as a stack of cards — the header row is hidden,
// each row becomes a bordered card, the first cell is its title and every
// other cell shows its column name on the left. Nothing is cut off or hidden
// behind a sideways scroll. Desktop is untouched.
const stackedTableSx = (labels) => (theme) => {
    const before = {};
    labels.forEach((label, i) => {
        if (i === 0) return;
        if (!label) { before[`& tbody td:nth-of-type(${i + 1})`] = { justifyContent: 'flex-end' }; return; }
        before[`& tbody td:nth-of-type(${i + 1})::before`] = { content: `"${label}"` };
    });
    return {
        [theme.breakpoints.down('md')]: {
            display: 'block',
            '& thead': { display: 'none' },
            '& tbody': { display: 'block' },
            '& tbody tr': {
                display: 'block',
                border: '1px solid var(--border-primary)',
                borderRadius: '12px',
                background: 'var(--bg-secondary)',
                padding: '10px 12px',
                marginBottom: '10px',
            },
            '& tbody td': {
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '6px 12px',
                border: 0,
                padding: '5px 0',
                textAlign: 'right',
                minWidth: 0,
                wordBreak: 'break-word',
            },
            '& tbody td > *': { minWidth: 0, maxWidth: '100%', marginLeft: 'auto' },
            // index.css forces nowrap !important on boxes inside table cells
            // (desktop rows stay one line); a stacked card must wrap instead.
            '& tbody td > .MuiBox-root': { flexWrap: 'wrap !important', justifyContent: 'flex-end', whiteSpace: 'normal' },
            '& tbody td::before': {
                flexShrink: 0,
                fontSize: '0.72rem',
                fontWeight: 600,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: 'var(--text-secondary)',
                textAlign: 'left',
            },
            '& tbody td:first-of-type > *': { marginLeft: 0 },
            '& tbody td:first-of-type': {
                display: 'block',
                textAlign: 'left',
                fontWeight: 600,
                fontSize: '0.95rem',
                paddingBottom: '8px',
                marginBottom: '4px',
                borderBottom: '1px solid var(--border-secondary)',
            },
            ...before,
        },
    };
};

const compactTableSx = {
    // On phones let each table scroll horizontally inside its own box instead of
    // widening the page (several of these have fixed-width, nowrap cells).
    display: { xs: 'block', md: 'table' },
    overflowX: { xs: 'auto', md: 'visible' },
    maxWidth: '100%',
    '& .MuiTableCell-root': {
        py: 0.75,
        px: 1.5,
        fontSize: '0.8rem',
        color: 'var(--text-primary)',
        borderBottom: '1px solid var(--border-secondary)',
    },
    '& .MuiTableCell-head': {
        fontWeight: 600,
        color: 'var(--text-secondary)',
        fontSize: '0.7rem',
        textTransform: 'uppercase',
        letterSpacing: '0.5px',
        bgcolor: 'var(--bg-hover)',
        borderBottom: '1px solid var(--border-primary)',
    },
};

const App = () => {
    // Core state
    const [models, setModels] = useState([]);
    const [instances, setInstances] = useState([]);
    // Crashed/exited containers stay in modelInstances (server-side) for diagnostics,
    // but they shouldn't render as "Running" in the UI — filter them out here.
    const liveInstances = React.useMemo(
        () => instances.filter(i => i.status !== 'stopped' && i.status !== 'oom_killed'),
        [instances]
    );
    const [logs, setLogs] = useState(() => {
        // Load logs from localStorage on mount
        try {
            const saved = localStorage.getItem('modelserver_logs');
            // Lines saved before 2026-11-07 used the old "Tasks that flailed" label.
            return saved ? JSON.parse(saved.replace(/\b([Tt])asks that flailed\b/g, '$1asks with repeated failures')) : [];
        } catch {
            return [];
        }
    });
    // How much of the server-side history this client already holds. The Logs
    // tab used to be a pure browser buffer, so anything emitted while the page
    // was closed/asleep/reconnecting was lost; the server now records every log
    // frame and we backfill from this cursor on mount and on every reconnect.
    // Clear sets it to the current head so cleared lines never come back.
    const [logHistoryInfo, setLogHistoryInfo] = useState({ buffered: 0, hydrated: false });
    const [wsConnected, setWsConnected] = useState(false);
    const [loading, setLoading] = useState(false);
    const [logFilter, setLogFilter] = useState('all'); // 'all', 'error', 'warning', 'success', 'info'
    const [logSearch, setLogSearch] = useState('');

    // Live system resource state (driven by WebSocket 'system_stats' events)
    const [systemStats, setSystemStats] = useState(null);
    const [systemStatsHistory, setSystemStatsHistory] = useState([]);

    // Auth state
    const { user } = useAuthStore();
    const [userMenuAnchor, setUserMenuAnchor] = useState(null);

    // App preferences (theme, font, etc.)
    const { preferences } = useAppStore();

    // Dynamic theme based on user preferences
    const theme = useMemo(() => {
        return createAppTheme(
            preferences.theme || 'dark',
            preferences.fontFamily || 'default',
            preferences.fontSize || 'medium',
            preferences.accent || null
        );
    }, [preferences.theme, preferences.accent, preferences.fontFamily, preferences.fontSize]);

    // 'md' (<900px) so phone-landscape (~812px), iPad mini portrait (768px),
    // and any narrow desktop window also flip to mobile-friendly behavior
    // (full-screen dialogs, condensed header). 'sm' alone (<600px) is too
    // narrow — it leaves tablets and split-view layouts in the cramped
    // desktop layout.
    const isMobile = useMediaQuery(theme.breakpoints.down('md'));
    const [mobileNavOpen, setMobileNavOpen] = useState(false);

    // UI state
    const [activeTab, setActiveTab] = useState(0);
    const [snackbarOpen, setSnackbarOpen] = useState(false);
    const [snackbarMessage, setSnackbarMessage] = useState('');
    const [snackbarSeverity, setSnackbarSeverity] = useState('success');

    // HuggingFace search state
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [searching, setSearching] = useState(false);
    // repoId -> { totalBytes, weightBytes, loading?, error? }. Populated lazily
    // after a search returns by hydrateRepoSizes() — non-GGUF results have no
    // file picker, so without this the user wouldn't see download size.
    const [repoSizes, setRepoSizes] = useState({});
    const [selectedModelFiles, setSelectedModelFiles] = useState([]);
    const [ggufRepo, setGgufRepo] = useState('');
    const [ggufFile, setGgufFile] = useState('');
    const [fileFilter, setFileFilter] = useState('all'); // 'all', 'single', 'split'
    const [searchSortBy, setSearchSortBy] = useState('downloads'); // 'downloads', 'likes', 'params', 'trending', 'newest'
    const [searchSizeFilter, setSearchSizeFilter] = useState('all'); // 'all', 'small', 'medium', 'large', 'xlarge'
    const [searchFormat, setSearchFormat] = useState('gguf'); // 'gguf', 'safetensors', 'awq', 'gptq', 'fp8', 'nvfp4', 'bnb', 'any'
    // Discover: only show models an engine can run ('any', 'ready' = an engine
    // installed here and turned on, or one engine id).
    const [searchEngine, setSearchEngine] = useState(() => {
        try { return localStorage.getItem('discoverEngine') || 'any'; } catch (_) { return 'any'; }
    });
    const [discoverEngines, setDiscoverEngines] = useState(null);
    // HuggingFace direct-load dialog (sglang loads non-GGUF formats from a repo id)
    const [hfLoadDialog, setHfLoadDialog] = useState({ open: false, repoId: '', format: '' });
    // Per-GPU inventory for the load dialogs' GPU picker (refreshed when a
    // dialog opens so free-VRAM figures are live).
    const [gpuInventory, setGpuInventory] = useState([]);
    const [hfLoadConfig, setHfLoadConfig] = useState({
        gpuDevices: [],
        // 16K default: the chat stream attaches the full skill catalog
        // (~7k tokens) plus a runtime-context system prompt, so an 8K
        // context leaves no room for the user message. 16K is the safe
        // minimum for chat use; bump higher for long conversations.
        maxModelLen: 16384,
        memFractionStatic: 0.88,
        tensorParallelSize: 1,
        cpuOffloadGb: 0,
        kvCacheDtype: 'auto',
        trustRemoteCode: true,
        // CUDA graphs are a noticeable throughput win on driver 580+ /
        // Blackwell-open. Flip on per-load if a driver/arch combo emits
        // cudaErrorUnsupportedPtxVersion at warmup.
        enforceEager: false,
        contextShift: true,
        disableThinking: false,
        compressMemory: false,
        toolCallParser: '' // empty = server auto-picks from repo name
    });
    const [hfLoading, setHfLoading] = useState(false);
    // llama.cpp load dialog mirror — clicking Load on a downloaded GGUF model
    // opens this with the model name pre-filled, so config is per-launch
    // (matches the sglang flow). Replaces the old standalone Launch Settings
    // panel that applied a single global config to every load.
    const [llamacppLoadDialog, setLlamacppLoadDialog] = useState({ open: false, modelName: '' });
    const [llamacppLoading, setLlamacppLoading] = useState(false);
    // Cached HF repos previously pulled by sglang (lives in modelserver_hf_cache volume)
    const [hfCacheEntries, setHfCacheEntries] = useState([]);
    const [hfCacheTotalBytes, setHfCacheTotalBytes] = useState(0);
    const [hfCacheLoading, setHfCacheLoading] = useState(false);
    const [searchPage, setSearchPage] = useState(1);
    const ITEMS_PER_PAGE = 24;

    // User management state
    const [users, setUsers] = useState([]);
    const [usersLoading, setUsersLoading] = useState(false);
    const [selectedUser, setSelectedUser] = useState(null);
    const [userDialogOpen, setUserDialogOpen] = useState(false);
    const [userDialogMode, setUserDialogMode] = useState('create'); // 'create', 'edit', 'resetPassword', 'invite'
    const [newUserData, setNewUserData] = useState({ username: '', email: '', password: '', role: 'user' });


    // Model configuration state for sglang
    const [modelConfig, setModelConfig] = useState({
        maxModelLen: 4096,
        cpuOffloadGb: 0,
        memFractionStatic: 0.88,
        tensorParallelSize: 1,
        maxRunningRequests: 256,
        kvCacheDtype: 'auto',
        trustRemoteCode: true,
        enforceEager: false,
        contextShift: true,
        disableThinking: false,
        compressMemory: false
    });

    // Model configuration state for llama.cpp
    const [llamacppConfig, setLlamacppConfig] = useState({
        // Which GPU indices this instance may use; [] = every card (default).
        gpuDevices: [],
        // Host-RAM prompt cache (--cache-ram, MiB). '' = auto (server sizes it
        // from ~2 full-context KV states, capped by the host share); 0 = off.
        cacheRam: '',
        nGpuLayers: -1,
        contextSize: 4096,
        contextShift: true,
        flashAttention: false,
        cacheTypeK: 'f16',
        cacheTypeV: 'f16',
        threads: 0,
        parallelSlots: 1,
        batchSize: 2048,
        ubatchSize: 512,
        // 1.0 = repetition penalty OFF (llama.cpp upstream default + Qwen's
        // published Qwen3.x setting; 1.1 degrades instruct/coding output).
        repeatPenalty: 1.0,
        repeatLastN: 64,
        presencePenalty: 0.0,
        frequencyPenalty: 0.0,
        disableThinking: false,
        compressMemory: false,
        swaFull: false,
        // Speculative decoding (llama.cpp PR #22673, May 2026).
        //   'none'         — single-stream serial decode (default)
        //   'draft-mtp'    — use this model's built-in MTP heads (DeepSeek-V3/R1,
        //                    Qwen3-Next-MTP, Qwen3.5/3.6-MTP). No second model.
        //   'draft-simple' — classic speculation with a separate smaller draft.
        specType: 'none',
        specDraftNMax: 3,
        specDraftModel: '',
        // N-gram drafting stacked on the spec type above: drafts only when the
        // output starts repeating text already in the context.
        specNgram: false,
        // Multi-GPU split: '' = llama.cpp default (layer), 'tensor' = both
        // cards decode in parallel (2 cards only).
        splitMode: '',
        // Sample on the GPU (only the chosen token crosses PCIe).
        backendSampling: false,
        // Models with a per-layer n-gram table (Qwen4 engram): where the table
        // lives ('auto' | 'gpu' | 'ram' | 'disk') and an optional replacement
        // table file at another precision ('' = the model's own).
        ngramOffload: 'auto',
        ngramTable: ''
    });
    // N-gram table facts + the server's auto placement for the model in the
    // load dialog (null = not fetched / model has none).
    const [ngramInfo, setNgramInfo] = useState(null);

    useEffect(() => {
        if (!llamacppLoadDialog.open || !llamacppLoadDialog.modelName) { setNgramInfo(null); return undefined; }
        let cancelled = false;
        const t = setTimeout(() => {
            const q = new URLSearchParams({
                contextSize: String(llamacppConfig.contextSize || 4096),
                cacheTypeK: llamacppConfig.cacheTypeK || 'f16',
                cacheTypeV: llamacppConfig.cacheTypeV || 'f16',
                nGpuLayers: String(llamacppConfig.nGpuLayers ?? -1),
                mode: llamacppConfig.ngramOffload || 'auto',
            });
            if (Array.isArray(llamacppConfig.gpuDevices) && llamacppConfig.gpuDevices.length) q.set('gpuDevices', llamacppConfig.gpuDevices.join(','));
            if (llamacppConfig.ngramTable) q.set('table', llamacppConfig.ngramTable);
            fetch(`/api/models/${encodeURIComponent(llamacppLoadDialog.modelName)}/ngram-table?${q}`)
                .then(r => r.ok ? r.json() : null)
                .then(d => { if (!cancelled) setNgramInfo(d && d.supported ? d : null); })
                .catch(() => { if (!cancelled) setNgramInfo(null); });
        }, 250);
        return () => { cancelled = true; clearTimeout(t); };
    }, [llamacppLoadDialog.open, llamacppLoadDialog.modelName, llamacppConfig.contextSize, llamacppConfig.cacheTypeK, llamacppConfig.cacheTypeV, llamacppConfig.nGpuLayers, llamacppConfig.gpuDevices, llamacppConfig.ngramOffload, llamacppConfig.ngramTable]);

    // Optimal settings state
    const [loadingOptimalSettings, setLoadingOptimalSettings] = useState(false);
    const [optimalSettingsNotes, setOptimalSettingsNotes] = useState([]);
    const [selectedModelForOptimal, setSelectedModelForOptimal] = useState(null);

    // API Keys state
    const [apiKeys, setApiKeys] = useState([]);
    // omp-setup picker: which bearer key to embed in the install one-liner
    const [piSelectedKeyId, setPiSelectedKeyId] = useState('');
    const [piRevealKey, setPiRevealKey] = useState(true); // default revealed: the snippet is meant to be copied as-is
    const [newKeyName, setNewKeyName] = useState('');
    const [newKeyPermissions, setNewKeyPermissions] = useState(['query', 'models']);
    // Denylist of skills the new key is forbidden from calling. Empty = allow all.
    const [newKeyDisabledSkills, setNewKeyDisabledSkills] = useState([]);
    const [newKeyRateLimitRequests, setNewKeyRateLimitRequests] = useState(60);
    const [newKeyRateLimitTokens, setNewKeyRateLimitTokens] = useState(100000);
    const [noRateLimit, setNoRateLimit] = useState(false);
    const [noTokenLimit, setNoTokenLimit] = useState(false);
    const [bearerOnly, setBearerOnly] = useState(false);
    const [showCreateKeyDialog, setShowCreateKeyDialog] = useState(false);
    const [createdKeyData, setCreatedKeyData] = useState(null);
    const [showSecrets, setShowSecrets] = useState({});
    const [showCreatedSecret, setShowCreatedSecret] = useState(false);
    const [editingKey, setEditingKey] = useState(null);
    const [editKeyName, setEditKeyName] = useState('');
    const [editKeyPermissions, setEditKeyPermissions] = useState([]);
    const [editKeyDisabledSkills, setEditKeyDisabledSkills] = useState([]);
    const [editKeyRateLimitRequests, setEditKeyRateLimitRequests] = useState(60);
    const [editKeyRateLimitTokens, setEditKeyRateLimitTokens] = useState(100000);
    const [editNoRateLimit, setEditNoRateLimit] = useState(false);
    const [editNoTokenLimit, setEditNoTokenLimit] = useState(false);

    // Download management state
    const [activeDownloads, setActiveDownloads] = useState([]);
    // Interrupted / partially-downloaded models (GET /api/downloads/partial).
    // Absent on older servers -> stays [] and every partial-download UI hides.
    const [partialDownloads, setPartialDownloads] = useState([]);
    const [resumingModel, setResumingModel] = useState(null);

    // Apps management state
    const [apps, setApps] = useState([]);
    const [selectedApp, setSelectedApp] = useState(null);

    // Agents state
    const [agents, setAgents] = useState([]);
    const [agentDialogOpen, setAgentDialogOpen] = useState(false);
    const [editingAgent, setEditingAgent] = useState(null);
    const [agentFormData, setAgentFormData] = useState({
        name: '',
        description: '',
        modelName: '',
        systemPrompt: '',
        skills: []
    });

    // Skills state
    const [skills, setSkills] = useState([]);
    const [skillDialogOpen, setSkillDialogOpen] = useState(false);
    const [editingSkill, setEditingSkill] = useState(null);
    const [skillFormData, setSkillFormData] = useState({
        name: '',
        description: '',
        type: 'tool',
        parameters: {},
        code: '',
        systemPrompt: ''
    });

    // Tasks state
    const [tasks, setTasks] = useState([]);
    const [taskDialogOpen, setTaskDialogOpen] = useState(false);
    const [taskFormData, setTaskFormData] = useState({
        agentId: '',
        description: '',
        priority: 'medium'
    });

    // Tools sub-tab UI state (search/filter)
    const [toolsSearchQuery, setToolsSearchQuery] = useState('');
    const [toolsEnabledFilter, setToolsEnabledFilter] = useState('all'); // all | enabled | disabled
    const [toolsTypeFilter, setToolsTypeFilter] = useState('all'); // 'all' or specific type
    const [toolsOriginFilter, setToolsOriginFilter] = useState('all'); // 'all' | 'default' | 'user' | 'model'
    // Tools Library opens collapsed — the catalog is long enough that the
    // tab landed on a wall of cards; collapsing keeps the page scannable
    // and the user opts in when they actually want to browse.
    const [toolsLibraryExpanded, setToolsLibraryExpanded] = useState(false);

    // System reset state
    const [resetDialogOpen, setResetDialogOpen] = useState(false);
    const [resetConfirmation, setResetConfirmation] = useState('');
    const [resetChecked, setResetChecked] = useState(false);

    // Tab order state
    const [tabOrder, setTabOrder] = useState(() => {
        const defaultOrder = [0, 1, 2, 3, 4, 5, 6, 7, 10]; // 8 (Automations) removed — built in the Chat app; 9 (Knowledge Base) removed
        try {
            const saved = localStorage.getItem('tabOrder');
            if (saved) {
                let parsed = JSON.parse(saved);
                // Migrate older saved orders that predate a tab being added:
                // append any missing default tab IDs (preserving the user's
                // existing arrangement) instead of discarding their layout.
                // This covers the 7→8 tab bump (Agent tab) and is forward-safe.
                if (Array.isArray(parsed)) {
                    const missing = defaultOrder.filter(id => !parsed.includes(id));
                    if (missing.length) parsed = [...parsed, ...missing];
                    // Drop any stale IDs no longer in the tab set.
                    parsed = parsed.filter(id => defaultOrder.includes(id));
                }
                const hasAllTabs = defaultOrder.every(id => parsed.includes(id));
                if (parsed.length === defaultOrder.length && hasAllTabs) {
                    return parsed;
                }
                // Invalid saved order - clear it
                localStorage.removeItem('tabOrder');
            }
        } catch (e) {
            localStorage.removeItem('tabOrder');
        }
        return defaultOrder;
    });

    // Sandbox Workspace tab — persistent sandbox workspaces (agents + webchat).
    const [agentWorkspaces, setAgentWorkspaces] = useState([]);
    const [agentWsLoading, setAgentWsLoading] = useState(false);
    const [agentWsIsAdmin, setAgentWsIsAdmin] = useState(false);
    const [agentWsDeleteTarget, setAgentWsDeleteTarget] = useState(null);
    const [agentWsDeleting, setAgentWsDeleting] = useState(false);

    const loadAgentWorkspaces = async () => {
        setAgentWsLoading(true);
        try {
            const res = await fetch('/api/agent-workspaces');
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            setAgentWorkspaces(Array.isArray(data.workspaces) ? data.workspaces : []);
            setAgentWsIsAdmin(!!data.isAdmin);
        } catch (e) {
            setAgentWorkspaces([]);
        } finally {
            setAgentWsLoading(false);
        }
    };

    // "Clear all" — wipes every workspace the caller can see (admins: all users).
    const [agentWsClearOpen, setAgentWsClearOpen] = useState(false);
    const [agentWsClearing, setAgentWsClearing] = useState(false);
    const confirmClearAllAgentWorkspaces = async () => {
        setAgentWsClearing(true);
        try {
            const res = await fetch('/api/agent-workspaces', { method: 'DELETE' });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
            const failed = Array.isArray(d.failed) ? d.failed.length : 0;
            showSnackbar(
                `Cleared ${d.deletedCount || 0} workspace${d.deletedCount === 1 ? '' : 's'} (${d.fileCount || 0} files, ${formatBytes(d.byteCount || 0)})` +
                (failed ? ` — ${failed} failed` : ''),
                failed ? 'warning' : 'success'
            );
            setAgentWsClearOpen(false);
            await loadAgentWorkspaces();
        } catch (e) {
            showSnackbar(`Clear all failed: ${e.message}`, 'error');
        } finally {
            setAgentWsClearing(false);
        }
    };

    const confirmDeleteAgentWorkspace = async () => {
        if (!agentWsDeleteTarget) return;
        setAgentWsDeleting(true);
        try {
            const res = await fetch(
                `/api/agent-workspaces/${encodeURIComponent(agentWsDeleteTarget.owner)}/${encodeURIComponent(agentWsDeleteTarget.bucket)}`,
                { method: 'DELETE' }
            );
            if (!res.ok) {
                const d = await res.json().catch(() => ({}));
                throw new Error(d.error || `HTTP ${res.status}`);
            }
            showSnackbar(`Deleted workspace "${agentWsDeleteTarget.label}"`, 'success');
            setAgentWsDeleteTarget(null);
            await loadAgentWorkspaces();
        } catch (e) {
            showSnackbar(`Delete failed: ${e.message}`, 'error');
        } finally {
            setAgentWsDeleting(false);
        }
    };

    // Docs accordion order state
    const [docsAccordionOrder, setDocsAccordionOrder] = useState(() => {
        const saved = localStorage.getItem('docsAccordionOrder');
        return saved ? JSON.parse(saved) : [0, 1, 2, 3, 4, 5];
    });
    // Docs left-rail selection. Single-section disclosure, no MUI Accordion
    // chrome — the previous chevron-driven UI had been polished repeatedly
    // and still felt accordion-y; left rail nav is a fundamentally different
    // affordance.
    const [activeDocSection, setActiveDocSection] = useState(() => {
        const saved = localStorage.getItem('docsActiveSection');
        // api-permissions was folded into api-endpoints — redirect any
        // stale-localStorage users so they don't land on a missing section.
        if (saved === 'api-permissions') return 'api-endpoints';
        // n8n was removed in favor of the first-party Automation engine —
        // redirect stale-localStorage users to the new section.
        if (saved === 'n8n') return 'automation';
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
    const [apiBuilderEndpoint, setApiBuilderEndpoint] = useState('/api/chat');
    const [apiBuilderLang, setApiBuilderLang] = useState('curl');
    const [apiBuilderAuthType, setApiBuilderAuthType] = useState('bearer');

    // Refs
    const logsEndRef = useRef(null);
    const logsContainerRef = useRef(null);
    const wsRef = useRef(null);
    const isUserNearBottomRef = useRef(true);
    // Incoming log lines are accumulated here and flushed to React state
    // on a short interval. Without this buffer, a model startup emitting
    // 100+ log lines/sec triggers a full re-render + auto-scroll + localStorage
    // write per line, which visibly "spazzes" the logs pane.
    const logBufferRef = useRef([]);
    // Highest server log sequence this client holds (see logHistoryInfo above).
    const logSeqRef = useRef((() => {
        try { return parseInt(localStorage.getItem('modelserver_log_cursor'), 10) || 0; }
        catch { return 0; }
    })());

    // Dynamic base URLs from current host
    const protocol = window.location.protocol;
    const hostname = window.location.hostname;
    const port = window.location.port || '3001';
    const baseUrl = `${protocol}//${hostname}:${port}`;

    const showSnackbar = (message, severity) => {
        setSnackbarMessage(message);
        setSnackbarSeverity(severity);
        setSnackbarOpen(true);
    };

    const checkIfNearBottom = () => {
        const container = logsContainerRef.current;
        if (!container) return true;
        const threshold = 100;
        return container.scrollHeight - container.scrollTop - container.clientHeight < threshold;
    };

    const handleLogsScroll = () => {
        isUserNearBottomRef.current = checkIfNearBottom();
    };

    const scrollToBottom = () => {
        if (!isUserNearBottomRef.current) return;
        // Scroll the LOG CONTAINER only, never scrollIntoView: that walks up
        // and scrolls every scrollable ancestor including the page, so each
        // arriving line yanked the whole dashboard downward while the user was
        // reading something else. Setting scrollTop cannot move an ancestor.
        const container = logsContainerRef.current;
        if (container) container.scrollTop = container.scrollHeight;
    };

    // Flush the incoming log buffer into state on a fixed interval so we
    // re-render at most ~6 times/sec even when the WebSocket is firehosing
    // lines during model startup.
    useEffect(() => {
        const flushId = setInterval(() => {
            if (logBufferRef.current.length === 0) return;
            const batch = logBufferRef.current;
            logBufferRef.current = [];
            setLogs(prev => [...prev, ...batch]);
        }, 150);
        return () => clearInterval(flushId);
    }, []);

    useEffect(() => {
        scrollToBottom();
    }, [logs]);

    // Persist logs to localStorage on a 2s debounce instead of on every
    // state change — JSON.stringify of 500 entries was running on every
    // log arrival and blocking the main thread. The seq cursor rides along so
    // a reload asks the server only for what it is actually missing.
    useEffect(() => {
        const saveId = setTimeout(() => {
            try {
                localStorage.setItem('modelserver_logs', JSON.stringify(logs.slice(-800)));
                localStorage.setItem('modelserver_log_cursor', String(logSeqRef.current || 0));
            } catch (error) {
                console.error('Failed to save logs to localStorage:', error);
            }
        }, 2000);
        return () => clearTimeout(saveId);
    }, [logs]);

    // Pull everything this client missed from the server-side history. Called
    // once on mount and again on every WebSocket (re)connect, so a page that
    // was closed, asleep or briefly disconnected comes back with the gap
    // filled instead of an empty feed.
    const hydrateLogHistory = React.useCallback(async () => {
        try {
            const since = logSeqRef.current || 0;
            const res = await fetch(`/api/logs?since=${since}&limit=1500`, { credentials: 'include' });
            if (!res.ok) return;
            const data = await res.json();
            const incoming = Array.isArray(data.entries) ? data.entries : [];
            if (typeof data.latestSeq === 'number') {
                logSeqRef.current = Math.max(logSeqRef.current || 0, data.latestSeq);
            }
            setLogHistoryInfo({ buffered: data.buffered || 0, hydrated: true });
            if (!incoming.length) return;
            setLogs(prev => {
                // `gap` means our cursor fell off the back of the server ring
                // while we were away, so what came back is a fresh tail rather
                // than a continuation — and a first load with no cursor may hold
                // legacy entries that predate sequence numbers. Replace in both
                // cases; otherwise merge and drop anything we already have.
                const replace = data.gap || (!since && prev.some(l => !l || typeof l === 'string' || l.seq == null));
                if (replace) return incoming.slice(-800);
                const have = new Set(prev.map(l => (l && typeof l === 'object' ? l.seq : null)).filter(v => v != null));
                const fresh = incoming.filter(e => !have.has(e.seq));
                if (!fresh.length) return prev;
                const merged = [...prev, ...fresh];
                merged.sort((a, b) => {
                    const as = (a && a.seq) || 0, bs = (b && b.seq) || 0;
                    if (as && bs) return as - bs;
                    return ((a && a.timestamp) || 0) - ((b && b.timestamp) || 0);
                });
                return merged.slice(-1200);
            });
        } catch (_) {
            // Backfill is best-effort — the live socket is still the primary feed.
        }
    }, []);

    // A backgrounded or sleeping tab can keep a socket that is dead in practice
    // without ever firing onclose, so returning to the page is another moment
    // worth reconciling against the server history.
    useEffect(() => {
        const onVisible = () => { if (document.visibilityState === 'visible') hydrateLogHistory(); };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('online', onVisible);
        return () => {
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('online', onVisible);
        };
    }, [hydrateLogHistory]);

    // Clearing is per-browser: it wipes the local view and parks the cursor at
    // the current head so the next backfill does not resurrect what was cleared.
    const clearLogs = React.useCallback(() => {
        setLogs([]);
        logBufferRef.current = [];
        try {
            localStorage.setItem('modelserver_logs', '[]');
            localStorage.setItem('modelserver_log_cursor', String(logSeqRef.current || 0));
        } catch (_) { /* storage disabled */ }
    }, []);

    // Reset search page when sort/size filters change
    useEffect(() => {
        setSearchPage(1);
    }, [searchSortBy, searchSizeFilter, searchFormat, searchEngine]);

    // Fetch users when Users tab is selected
    // Note: Using tabOrder here instead of visibleTabOrder since this runs early in component
    // and visibleTabOrder is derived later. The check is still valid because we also check admin role.
    useEffect(() => {
        if (tabOrder[activeTab] === 2 && user?.role === 'admin') {
            fetchUsers();
        }
    }, [activeTab, user?.role, tabOrder]);

    // Refresh agent workspaces whenever the Agent tab is opened.
    useEffect(() => {
        if (tabOrder[activeTab] === 7) {
            loadAgentWorkspaces();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, tabOrder]);

    // Hydrate UI preferences (theme/accent/bubble/density) from the
    // server on mount. The store applies them to <html>/<body> so chat's
    // CSS variables resolve. Runs once; subsequent updates are pushed
    // back to the server by the store itself.
    useEffect(() => {
        usePreferencesStore.getState().hydrate();
    }, []);

    // Re-read the HF cache whenever the user switches tabs. The WebSocket
    // refresh above covers a download finishing while the page is open; this
    // covers the case where the socket dropped, so simply visiting My Models
    // shows what is actually on disk instead of a list frozen at page load.
    useEffect(() => {
        fetchHfCache();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab]);

    // Initial data fetch and WebSocket setup
    useEffect(() => {
        fetchModels();
        fetchInstances();
        fetchApiKeys();
        fetchDownloads();
        fetchPartialDownloads();
        fetchApps();
        fetchHfCache();
        fetchAgents();
        fetchSkills();
        fetchTasks();
        // Backfill anything logged while this page was closed.
        hydrateLogHistory();

        const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsHost = window.location.hostname;
        const wsPort = window.location.port || (window.location.protocol === 'https:' ? '443' : '80');
        const wsUrl = `${wsProtocol}//${wsHost}:${wsPort}`;

        let reconnectTimeout = null;
        let reconnectAttempts = 0;
        const maxReconnectAttempts = 20;
        let intentionalClose = false;

        const connectWs = () => {
            const client = new WebSocket(wsUrl);
            wsRef.current = client;

            client.onopen = () => {
                setWsConnected(true);
                if (reconnectAttempts > 0) {
                    showSnackbar('Reconnected to backend', 'success');
                    // A dropped socket is exactly when lines go missing —
                    // close the gap from the server-side history.
                    hydrateLogHistory();
                } else {
                    showSnackbar('Connected to backend', 'success');
                }
                reconnectAttempts = 0;
            };

            client.onmessage = (message) => {
                try {
                    const data = JSON.parse(message.data);
                    if (data.type === 'log') {
                        let msg = data.message.trim();
                        // Strip Docker container timestamps from message content
                        // These appear as "X2026-03-20T21:30:01.179Z text" where X is a stray char
                        let dockerTime = null;
                        const tsClean = msg.match(/^(.{0,2}?)(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z?)\s*/);
                        if (tsClean) {
                            dockerTime = new Date(tsClean[2]);
                            msg = msg.slice(tsClean[0].length);
                        }
                        // Auto-detect level from message content if not provided
                        let level = data.level || 'info';
                        if (!data.level) {
                            const lower = msg.toLowerCase();
                            if (lower.includes('error') || lower.includes('failed') || lower.includes('fatal') || lower.startsWith('error:')) level = 'error';
                            else if (lower.includes('warning') || lower.includes('⚠️') || lower.includes('warn')) level = 'warning';
                            else if (lower.includes('✓') || lower.includes('success') || lower.includes('complete') || lower.includes('ready') || lower.includes('started') || lower.includes('running')) level = 'success';
                        }
                        // Push to the ref-backed buffer; the flush interval
                        // above drains it into React state on a throttle.
                        if (typeof data.seq === 'number' && data.seq > (logSeqRef.current || 0)) {
                            logSeqRef.current = data.seq;
                        }
                        logBufferRef.current.push({
                            seq: typeof data.seq === 'number' ? data.seq : undefined,
                            message: msg,
                            level: level,
                            timestamp: dockerTime ? dockerTime.getTime() : Date.now()
                        });
                    } else if (data.type === 'status') {
                        // The HF cache list is otherwise fetched ONCE on mount,
                        // so a repo downloaded while the page was open never
                        // appeared — and since the card hides at zero entries,
                        // a freshly downloaded sglang model was invisible in My
                        // Models until a full reload. Every model status frame
                        // (load finished, load failed, container gone) can have
                        // changed what is on disk.
                        fetchHfCache();
                        // load_failed carries `error` + remediation; surface it
                        // prominently and prefill the HF load dialog with the
                        // KV-cache-suggested max_model_len so retrying is one
                        // click away.
                        if (data.status === 'load_failed' && data.error) {
                            showSnackbar(data.error, 'error');
                            if (typeof data.suggestedMaxModelLen === 'number') {
                                setHfLoadConfig(c => ({ ...c, maxModelLen: data.suggestedMaxModelLen }));
                            }
                        } else {
                            const msg = data.message || data.error || 'Status update';
                            const severity = data.level === 'error' ? 'error' :
                                             data.level === 'success' ? 'success' :
                                             msg.toLowerCase().includes('error') ? 'error' : 'success';
                            showSnackbar(msg, severity);
                        }
                        fetchModels();
                        fetchInstances();
                        setLoading(false);
                    } else if (data.type === 'download_started') {
                        fetchDownloads();
                        fetchPartialDownloads();
                        showSnackbar(`Download started: ${data.modelName}`, 'info');
                    } else if (data.type === 'system_stats') {
                        // Push into a bounded ring buffer. The resource panel
                        // reads from this state to draw sparklines; logs stay
                        // untouched.
                        setSystemStats(data);
                        setSystemStatsHistory(prev => {
                            const next = [...prev, data];
                            // Keep last 120 samples (~6 minutes at 3s interval)
                            return next.length > 120 ? next.slice(next.length - 120) : next;
                        });
                    } else if (data.type === 'download_progress') {
                        setActiveDownloads(prev => prev.map(d =>
                            d.downloadId === data.downloadId
                                ? {
                                    ...d,
                                    progress: data.progress ?? d.progress,
                                    overallPct: data.overallPct ?? d.overallPct,
                                    overallDownloaded: data.overallDownloaded ?? d.overallDownloaded,
                                    overallTotal: data.overallTotal ?? d.overallTotal,
                                    fileIndex: data.fileIndex ?? d.fileIndex,
                                    fileTotal: data.fileTotal ?? d.fileTotal,
                                    fileName: data.fileName ?? d.fileName,
                                    filePct: data.filePct ?? d.filePct,
                                    fileDownloaded: data.fileDownloaded ?? d.fileDownloaded,
                                    fileSize: data.fileSize ?? d.fileSize,
                                    speed: data.speed ?? d.speed,
                                    eta: data.eta ?? d.eta
                                }
                                : d
                        ));
                    } else if (data.type === 'download_finished') {
                        fetchDownloads();
                        fetchPartialDownloads();
                        fetchModels();
                        if (data.success) {
                            showSnackbar(data.message, 'success');
                        } else {
                            showSnackbar(data.message, 'error');
                        }
                    } else if (data.type === 'download_cancelled') {
                        fetchDownloads();
                        fetchPartialDownloads();
                        showSnackbar(data.message, 'warning');
                    } else if (data.type === 'download_removed') {
                        setActiveDownloads(prev => prev.filter(d => d.downloadId !== data.downloadId));
                        fetchPartialDownloads();
                    } else if (data.type === 'service_status_changed') {
                        fetchApps();
                    }
                } catch (error) {
                    console.error('Error processing WebSocket message:', error);
                }
            };

            client.onclose = () => {
                setWsConnected(false);
                if (!intentionalClose && reconnectAttempts < maxReconnectAttempts) {
                    const delay = Math.min(1000 * Math.pow(1.5, reconnectAttempts), 10000);
                    reconnectAttempts++;
                    reconnectTimeout = setTimeout(connectWs, delay);
                }
            };

            client.onerror = () => {
                // onclose will fire after onerror, reconnection handled there
            };
        };

        connectWs();

        return () => {
            intentionalClose = true;
            if (reconnectTimeout) clearTimeout(reconnectTimeout);
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                wsRef.current.close();
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Data fetching functions
    const fetchModels = () => {
        fetch('/api/models', { credentials: 'include' })
            .then(res => res.json())
            .then(data => setModels(data))
            .catch(error => showSnackbar(`Failed to fetch models: ${error.message}`, 'error'));
    };

    // Library card: start another copy of a running single-card Strata model
    // on another GPU — opens a dialog with its settings (context, KV cache,
    // requests at once, context shifting, compression, GPU).
    const [copyStarting, setCopyStarting] = useState(null);
    const handleRunCopy = (name) => setCopyStarting(name);

    const fetchInstances = async () => {
        try {
            const [llamacppRes, sglangRes, enginesRes] = await Promise.allSettled([
                fetch('/api/llamacpp/instances', { credentials: 'include' }),
                fetch('/api/sglang/instances', { credentials: 'include' }),
                fetch('/api/engines/instances', { credentials: 'include' }),
            ]);

            const allInstances = [];

            // Parse llama.cpp instances
            if (llamacppRes.status === 'fulfilled' && llamacppRes.value.ok) {
                const llamacppData = await llamacppRes.value.json();
                const llamacppInstances = Array.isArray(llamacppData) ? llamacppData : (llamacppData.instances || []);
                allInstances.push(...llamacppInstances);
            }

            // Parse sglang instances
            if (sglangRes.status === 'fulfilled' && sglangRes.value.ok) {
                const sglangData = await sglangRes.value.json();
                const sglangInstances = Array.isArray(sglangData) ? sglangData : (sglangData.instances || []);
                allInstances.push(...sglangInstances);
            }

            if (enginesRes.status === 'fulfilled' && enginesRes.value.ok) {
                const managed = await enginesRes.value.json();
                if (Array.isArray(managed)) allInstances.push(...managed);
            }

            setInstances(allInstances);
        } catch (error) {
            console.error('Error fetching instances:', error);
        }
    };

    const fetchApiKeys = () => {
        fetch('/api/api-keys', { credentials: 'include' })
            .then(res => res.json())
            .then(data => setApiKeys(data))
            .catch(error => console.error('Error fetching API keys:', error));
    };

    const fetchDownloads = () => {
        fetch('/api/downloads', { credentials: 'include' })
            .then(res => res.json())
            .then(data => setActiveDownloads(data))
            .catch(error => console.error('Error fetching downloads:', error));
    };

    // Partially-downloaded / interrupted models. Tolerates an older server
    // that doesn't have the route yet (404 -> empty list, no error toast).
    const fetchPartialDownloads = () => {
        fetch('/api/downloads/partial', { credentials: 'include' })
            .then(res => (res.ok ? res.json() : null))
            .then(data => setPartialDownloads(Array.isArray(data?.partials) ? data.partials : []))
            .catch(() => setPartialDownloads([]));
    };

    const fetchApps = () => {
        fetch('/api/apps', { credentials: 'include' })
            .then(res => res.json())
            .then(data => setApps(data))
            .catch(error => console.error('Error fetching apps:', error));
    };

    const fetchAgents = () => {
        fetch('/api/agents', { credentials: 'include' })
            .then(res => res.json())
            .then(data => setAgents(data))
            .catch(error => console.error('Error fetching agents:', error));
    };

    const fetchSkills = () => {
        fetch('/api/skills', { credentials: 'include' })
            .then(res => res.json())
            .then(data => setSkills(data))
            .catch(error => console.error('Error fetching skills:', error));
    };

    const fetchTasks = () => {
        fetch('/api/tasks', { credentials: 'include' })
            .then(res => res.json())
            .then(data => setTasks(data))
            .catch(error => console.error('Error fetching tasks:', error));
    };

    // API Key handlers
    const handleCreateApiKey = () => {
        if (!newKeyName.trim()) {
            showSnackbar('Please provide a name for the API key', 'warning');
            return;
        }

        fetch('/api/api-keys', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                name: newKeyName,
                permissions: newKeyPermissions,
                // Denylist semantics — empty = all skills allowed.
                disabledSkills: newKeyDisabledSkills || [],
                rateLimitRequests: noRateLimit ? null : newKeyRateLimitRequests,
                rateLimitTokens: noTokenLimit ? null : newKeyRateLimitTokens,
                bearerOnly: bearerOnly
            }),
        })
        .then(res => res.json())
        .then(data => {
            setCreatedKeyData(data);
            setNewKeyName('');
            setNewKeyPermissions(['query', 'models']);
            setNewKeyDisabledSkills([]);
            setNewKeyRateLimitRequests(60);
            setNewKeyRateLimitTokens(100000);
            setNoRateLimit(false);
            setNoTokenLimit(false);
            setBearerOnly(false);
            fetchApiKeys();
            showSnackbar('API key created successfully', 'success');
        })
        .catch(error => showSnackbar(`Failed to create API key: ${error.message}`, 'error'));
    };

    const handleDeleteApiKey = (id, name) => {
        if (!confirm(`Are you sure you want to delete the API key "${name}"?`)) {
            return;
        }

        fetch(`/api/api-keys/${id}`, {
            method: 'DELETE',
        })
        .then(res => res.json())
        .then(() => {
            fetchApiKeys();
            showSnackbar('API key deleted', 'success');
        })
        .catch(error => showSnackbar(`Failed to delete API key: ${error.message}`, 'error'));
    };

    const handleRevokeApiKey = (id, name) => {
        if (!confirm(`Are you sure you want to revoke the API key "${name}"?`)) {
            return;
        }

        fetch(`/api/api-keys/${id}/revoke`, {
            method: 'POST',
        })
        .then(res => res.json())
        .then(() => {
            fetchApiKeys();
            showSnackbar('API key revoked', 'success');
        })
        .catch(error => showSnackbar(`Failed to revoke API key: ${error.message}`, 'error'));
    };

    const handleToggleApiKeyActive = (id, currentActive) => {
        fetch(`/api/api-keys/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ active: !currentActive })
        })
        .then(res => res.json())
        .then(() => {
            fetchApiKeys();
            showSnackbar(`API key ${currentActive ? 'deactivated' : 'activated'}`, 'success');
        })
        .catch(error => showSnackbar(`Failed to update API key: ${error.message}`, 'error'));
    };

    const handleClearApiKeyUsage = (id, name) => {
        fetch(`/api/api-keys/${id}/clear-usage`, {
            method: 'POST',
        })
        .then(res => res.json())
        .then(() => {
            fetchApiKeys();
            showSnackbar(`Token usage cleared for "${name}"`, 'success');
        })
        .catch(error => showSnackbar(`Failed to clear usage: ${error.message}`, 'error'));
    };

    const handleStartEditApiKey = (key) => {
        setEditingKey(key);
        setEditKeyName(key.name);
        setEditKeyPermissions(key.permissions || []);
        setEditKeyDisabledSkills(Array.isArray(key.disabledSkills) ? key.disabledSkills : []);
        setEditKeyRateLimitRequests(key.rateLimitRequests || 60);
        setEditKeyRateLimitTokens(key.rateLimitTokens || 100000);
        setEditNoRateLimit(key.rateLimitRequests === null);
        setEditNoTokenLimit(key.rateLimitTokens === null);
    };

    const handleUpdateApiKey = () => {
        if (!editingKey || !editKeyName.trim()) {
            showSnackbar('Please provide a name for the API key', 'warning');
            return;
        }

        fetch(`/api/api-keys/${editingKey.id}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                name: editKeyName,
                permissions: editKeyPermissions,
                // Denylist semantics — empty = all skills allowed.
                disabledSkills: editKeyDisabledSkills || [],
                // Clear any legacy whitelist when the user edits through the
                // new UI; otherwise an old allowedSkills:[non-empty] would keep
                // overriding the new disabledSkills picker.
                allowedSkills: null,
                rateLimitRequests: editNoRateLimit ? null : editKeyRateLimitRequests,
                rateLimitTokens: editNoTokenLimit ? null : editKeyRateLimitTokens
            }),
        })
        .then(res => res.json())
        .then(() => {
            setEditingKey(null);
            fetchApiKeys();
            showSnackbar('API key updated successfully', 'success');
        })
        .catch(error => showSnackbar(`Failed to update API key: ${error.message}`, 'error'));
    };

    const copyToClipboard = (text) => {
        // Check if clipboard API is available (requires secure context)
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => {
                showSnackbar('Copied to clipboard', 'success');
            }).catch(() => {
                showSnackbar('Failed to copy', 'error');
            });
        } else {
            // Fallback for non-secure contexts (HTTP)
            const textArea = document.createElement('textarea');
            textArea.value = text;
            textArea.style.position = 'fixed';
            textArea.style.left = '-9999px';
            textArea.style.top = '-9999px';
            document.body.appendChild(textArea);
            textArea.focus();
            textArea.select();
            try {
                document.execCommand('copy');
                showSnackbar('Copied to clipboard', 'success');
            } catch (err) {
                showSnackbar('Failed to copy - please copy manually', 'error');
            }
            document.body.removeChild(textArea);
        }
    };

    // API Builder code generator
    const getApiBuilderCode = () => {
        const endpoint = apiBuilderEndpoint || '/api/chat';
        const lang = apiBuilderLang || 'curl';

        const examples = {
            '/api/chat': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/chat \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Explain quantum computing"
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/chat \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Explain quantum computing"
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/chat',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'message': 'Explain quantum computing'
    },
    verify=False  # For self-signed certificates
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/chat',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'message': 'Explain quantum computing'
    },
    verify=False  # For self-signed certificates
)

result = response.json()
print(result['response'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    message = "Explain quantum computing"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/chat" -Method Post -Headers $headers -Body $body
Write-Output $response.response`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/chat', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    message: 'Explain quantum computing'
  })
})
.then(res => res.json())
.then(data => console.log(data.response))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/chat', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    message: 'Explain quantum computing'
  })
})
.then(res => res.json())
.then(data => console.log(data.response))
.catch(err => console.error(err));`
            },
            '/api/complete': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/complete \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "The capital of France is"
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/complete \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "The capital of France is"
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/complete',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'prompt': 'The capital of France is'
    },
    verify=False  # For self-signed certificates
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/complete',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'prompt': 'The capital of France is'
    },
    verify=False  # For self-signed certificates
)

result = response.json()
print(result['completion'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    prompt = "The capital of France is"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/complete" -Method Post -Headers $headers -Body $body
Write-Output $response.completion`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/complete', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    prompt: 'The capital of France is'
  })
})
.then(res => res.json())
.then(data => console.log(data.completion))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/complete', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    prompt: 'The capital of France is'
  })
})
.then(res => res.json())
.then(data => console.log(data.completion))
.catch(err => console.error(err));`
            },
            '/api/models': {
                curl: `# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/models \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/models \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/models',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    },
    verify=False  # For self-signed certificates
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/models',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False  # For self-signed certificates
)

models = response.json()
for model in models:
    print(f"{model['name']}: {model['status']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/models" -Method Get -Headers $headers
$response | ForEach-Object { Write-Output "$($_.name): $($_.status)" }`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/models', {
  method: 'GET',
  headers: {
    'Authorization': 'Bearer your_bearer_token'
  }
})
.then(res => res.json())
.then(models => models.forEach(m => console.log(\`\${m.name}: \${m.status}\`)))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/models', {
  method: 'GET',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(models => models.forEach(m => console.log(\`\${m.name}: \${m.status}\`)))
.catch(err => console.error(err));`
            },
            '/api/models/pull': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/models/pull \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "ggufRepo": "TheBloke/Llama-2-7B-GGUF",
    "ggufFile": "llama-2-7b.Q4_K_M.gguf"
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/models/pull \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "ggufRepo": "TheBloke/Llama-2-7B-GGUF",
    "ggufFile": "llama-2-7b.Q4_K_M.gguf"
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/models/pull',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'ggufRepo': 'TheBloke/Llama-2-7B-GGUF',
        'ggufFile': 'llama-2-7b.Q4_K_M.gguf'
    },
    verify=False  # For self-signed certificates
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/models/pull',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'ggufRepo': 'TheBloke/Llama-2-7B-GGUF',
        'ggufFile': 'llama-2-7b.Q4_K_M.gguf'
    },
    verify=False  # For self-signed certificates
)

result = response.json()
print(result['message'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    ggufRepo = "TheBloke/Llama-2-7B-GGUF"
    ggufFile = "llama-2-7b.Q4_K_M.gguf"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/models/pull" -Method Post -Headers $headers -Body $body
Write-Output $response.message`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/models/pull', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    ggufRepo: 'TheBloke/Llama-2-7B-GGUF',
    ggufFile: 'llama-2-7b.Q4_K_M.gguf'
  })
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/models/pull', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    ggufRepo: 'TheBloke/Llama-2-7B-GGUF',
    ggufFile: 'llama-2-7b.Q4_K_M.gguf'
  })
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));`
            },
            '/api/models/:name': {
                curl: `# WARNING: deletes the model's files from disk (stops any running instance first)
# Bearer Token Authentication
curl -k -X DELETE ${baseUrl}/api/models/Llama-2-7B-GGUF \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE ${baseUrl}/api/models/Llama-2-7B-GGUF \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.delete(
    '${baseUrl}/api/models/Llama-2-7B-GGUF',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    }
)

# OR API Key + Secret Authentication
response = requests.delete(
    '${baseUrl}/api/models/Llama-2-7B-GGUF',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    }
)

result = response.json()
print(result['message'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/models/Llama-2-7B-GGUF" -Method Delete -Headers $headers
Write-Output $response.message`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/models/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: {
    'Authorization': 'Bearer your_bearer_token'
  }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/models/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));`
            },
            '/api/sglang/instances': {
                curl: `# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/sglang/instances \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/sglang/instances \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/sglang/instances',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    }
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/sglang/instances',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    }
)

instances = response.json()
for instance in instances:
    print(f"{instance['name']}: {instance['status']} on port {instance['port']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/sglang/instances" -Method Get -Headers $headers
$response | ForEach-Object { Write-Output "$($_.name): $($_.status) on port $($_.port)" }`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/sglang/instances', {
  method: 'GET',
  headers: {
    'Authorization': 'Bearer your_bearer_token'
  }
})
.then(res => res.json())
.then(instances => instances.forEach(i => console.log(\`\${i.name}: \${i.status} on port \${i.port}\`)))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/sglang/instances', {
  method: 'GET',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(instances => instances.forEach(i => console.log(\`\${i.name}: \${i.status} on port \${i.port}\`)))
.catch(err => console.error(err));`
            },
            '/api/sglang/instances/:name': {
                curl: `# Bearer Token Authentication
curl -k -X DELETE ${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE ${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.delete(
    '${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    }
)

# OR API Key + Secret Authentication
response = requests.delete(
    '${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    }
)

result = response.json()
print(result['message'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF" -Method Delete -Headers $headers
Write-Output $response.message`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: {
    'Authorization': 'Bearer your_bearer_token'
  }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // STREAMING CHAT
            // ============================================================================
            '/api/chat/stream': {
                curl: `# Streaming Chat with Server-Sent Events
# Bearer Token Authentication
curl -k -N -X POST ${baseUrl}/api/chat/stream \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Write a short poem about coding",
    "maxTokens": 500
  }'

# OR API Key + Secret Authentication
curl -k -N -X POST ${baseUrl}/api/chat/stream \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Write a short poem about coding",
    "maxTokens": 500
  }'

# With Map-Reduce Chunking for Large Content
# chunkingStrategy options: "auto" (default), "map-reduce", "truncate", "none"
curl -k -N -X POST ${baseUrl}/api/chat/stream \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "messages": [
      {"role": "user", "content": "Analyze this large document..."}
    ],
    "maxTokens": 2000,
    "chunkingStrategy": "map-reduce"
  }'

# Normal turns stream {"token":"…","choices":[{"delta":{"content":"…","reasoning":"…"}}]}
# frames; tool calls arrive as {"type":"tool_executing",…} / {"type":"tool_result",…};
# the turn ends with {"done":true,…} and data: [DONE].
#
# SSE Events for Map-Reduce:
# - {"type":"chunking_progress","phase":"starting","message":"Splitting content into chunks for parallel processing...","totalTokens":N}
# - {"type":"chunking_progress","phase":"chunking","totalChunks":3,"totalTokens":N}
# - {"type":"chunking_progress","phase":"map","totalChunks":3,"completedChunks":1,"failedChunks":0}
# - {"type":"chunking_progress","phase":"reduce","totalChunks":3,"completedChunks":3}
# - {"type":"chunking_progress","phase":"complete",…}
# - {"done":true,"mapReduce":{"enabled":true,"chunkCount":3,"synthesized":true,"failedChunks":0}}
#
# AIMem Compression (when compressMemory enabled on model instance):
# Final event includes: {"aimem":{"compressed":true,"tokensSaved":N,"reductionPct":N}}`,
                python: `import requests
import json

# Streaming Chat - Process tokens as they arrive
def stream_chat(message, bearer_token, chunking_strategy='auto'):
    response = requests.post(
        '${baseUrl}/api/chat/stream',
        headers={
            'Authorization': f'Bearer {bearer_token}',
            'Content-Type': 'application/json'
        },
        json={
            'message': message,
            'maxTokens': 500,
            'chunkingStrategy': chunking_strategy  # 'auto', 'map-reduce', 'truncate', 'none'
        },
        stream=True,
        verify=False
    )

    for line in response.iter_lines():
        if line:
            line = line.decode('utf-8')
            if line.startswith('data: '):
                data = line[6:]  # Remove 'data: ' prefix
                if data == '[DONE]':
                    break
                chunk = json.loads(data)

                # Handle map-reduce progress events
                if chunk.get('type') == 'chunking_progress':
                    phase = chunk.get('phase')
                    msg = chunk.get('message', '')
                    print(f'[{phase}] {msg}')
                    continue

                # Handle map-reduce completion info
                if chunk.get('mapReduce', {}).get('enabled'):
                    mr = chunk['mapReduce']
                    print(f'\\n[Processed {mr["chunkCount"]} chunks, synthesized={mr["synthesized"]}]')

                # Handle content tokens
                delta = chunk.get('choices', [{}])[0].get('delta', {})
                if delta.get('content'):
                    print(delta['content'], end='', flush=True)
    print()  # Final newline

stream_chat('Write a short poem about coding', 'your_bearer_token')`,
                powershell: `# PowerShell doesn't handle SSE natively well
# Use the non-streaming /api/chat endpoint instead
# Or use Python/JavaScript for streaming

$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

$body = @{
    message = "Write a short poem about coding"
    maxTokens = 500
} | ConvertTo-Json

# Non-streaming alternative
$response = Invoke-RestMethod -Uri "${baseUrl}/api/chat" -Method Post -Headers $headers -Body $body
Write-Output $response.response`,
                javascript: `// Streaming Chat with EventSource-like handling
async function streamChat(message, bearerToken, chunkingStrategy = 'auto') {
  const response = await fetch('${baseUrl}/api/chat/stream', {
    method: 'POST',
    headers: {
      'Authorization': \`Bearer \${bearerToken}\`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      message: message,
      maxTokens: 500,
      chunkingStrategy: chunkingStrategy  // 'auto', 'map-reduce', 'truncate', 'none'
    })
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let fullResponse = '';
  let buf = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    // A frame can span two reads: keep the unfinished last line for the next one.
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\\n');
    buf = lines.pop();

    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const data = line.slice(6);
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data);

          // Handle map-reduce progress events
          if (parsed.type === 'chunking_progress') {
            console.log(\`[Map-Reduce] \${parsed.phase}: \${parsed.message || ''}\`);
            continue;
          }

          // Handle map-reduce completion info
          if (parsed.mapReduce?.enabled) {
            const mr = parsed.mapReduce;
            console.log(\`[Processed \${mr.chunkCount} chunks, synthesized=\${mr.synthesized}]\`);
          }

          // Handle content tokens
          const content = parsed.choices?.[0]?.delta?.content;
          if (content) {
            process.stdout.write(content); // Node.js
            // Or: document.body.innerHTML += content; // Browser
            fullResponse += content;
          }
        } catch (e) {}
      }
    }
  }
  console.log('\\nFull response:', fullResponse);
}

streamChat('Write a short poem about coding', 'your_bearer_token');`
            },
            // ============================================================================
            // AUTHENTICATION
            // ============================================================================
            '/api/auth/has-users': {
                curl: `# Check if any users exist (for first admin setup)
curl -k -X GET ${baseUrl}/api/auth/has-users`,
                python: `import requests

# Answers only on an unclaimed server; returns 404 once any account exists
response = requests.get(
    '${baseUrl}/api/auth/has-users',
    verify=False
)

result = response.json()
if result['hasUsers']:
    print("Users exist - registration requires pre-registered email")
else:
    print("No users - first registration becomes admin")`,
                powershell: `$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/has-users" -Method Get
if ($response.hasUsers) {
    Write-Output "Users exist - registration requires pre-registered email"
} else {
    Write-Output "No users - first registration becomes admin"
}`,
                javascript: `fetch('${baseUrl}/api/auth/has-users')
.then(res => res.json())
.then(data => {
  if (data.hasUsers) {
    console.log('Users exist - registration requires pre-registered email');
  } else {
    console.log('No users - first registration becomes admin');
  }
})
.catch(err => console.error(err));`
            },
            '/api/auth/register': {
                curl: `# Register a new user account
# First user becomes admin, subsequent users need pre-registered email
curl -k -X POST ${baseUrl}/api/auth/register \\
  -H "Content-Type: application/json" \\
  -d '{
    "username": "newuser",
    "email": "user@example.com",
    "password": "securepassword123"
  }'`,
                python: `import requests

response = requests.post(
    '${baseUrl}/api/auth/register',
    json={
        'username': 'newuser',
        'email': 'user@example.com',
        'password': 'securepassword123'
    },
    verify=False
)

result = response.json()
if response.status_code == 201:
    print(f"User created: {result['user']['username']}")
    if result.get('isFirstUser'):
        print("This is the admin account!")
else:
    print(f"Error: {result['error']}")`,
                powershell: `$body = @{
    username = "newuser"
    email = "user@example.com"
    password = "securepassword123"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/register" -Method Post -Body $body -ContentType "application/json"
Write-Output "User created: $($response.user.username)"`,
                javascript: `fetch('${baseUrl}/api/auth/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    username: 'newuser',
    email: 'user@example.com',
    password: 'securepassword123'
  })
})
.then(res => res.json())
.then(data => {
  console.log('User created:', data.user?.username);
  if (data.isFirstUser) console.log('This is the admin account!');
})
.catch(err => console.error(err));`
            },
            '/api/auth/login': {
                curl: `# Login and get session cookie
curl -k -c cookies.txt -X POST ${baseUrl}/api/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{
    "username": "youruser",
    "password": "yourpassword"
  }'`,
                python: `import requests

session = requests.Session()
response = session.post(
    '${baseUrl}/api/auth/login',
    json={
        'username': 'youruser',
        'password': 'yourpassword'
    },
    verify=False
)

if response.status_code == 200:
    print("Login successful!")
    # Session cookies are stored in session object
    # Use session for subsequent requests
    models = session.get('${baseUrl}/api/models', verify=False)
    print(models.json())`,
                powershell: `$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession

$body = @{
    username = "youruser"
    password = "yourpassword"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/login" -Method Post -Body $body -ContentType "application/json" -WebSession $session
Write-Output "Login successful!"`,
                javascript: `fetch('${baseUrl}/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  credentials: 'include',  // Important for session cookies
  body: JSON.stringify({
    username: 'youruser',
    password: 'yourpassword'
  })
})
.then(res => res.json())
.then(data => console.log('Login successful:', data.user?.username))
.catch(err => console.error(err));`
            },
            '/api/auth/reset-password': {
                curl: `# Self-service password reset (requires username, email, current password)
curl -k -X POST ${baseUrl}/api/auth/reset-password \\
  -H "Content-Type: application/json" \\
  -d '{
    "username": "youruser",
    "email": "your@email.com",
    "currentPassword": "oldpassword",
    "newPassword": "newpassword123"
  }'`,
                python: `import requests

response = requests.post(
    '${baseUrl}/api/auth/reset-password',
    json={
        'username': 'youruser',
        'email': 'your@email.com',
        'currentPassword': 'oldpassword',
        'newPassword': 'newpassword123'
    },
    verify=False
)

if response.status_code == 200:
    print("Password reset successful!")
else:
    print(f"Error: {response.json()['error']}")`,
                powershell: `$body = @{
    username = "youruser"
    email = "your@email.com"
    currentPassword = "oldpassword"
    newPassword = "newpassword123"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/reset-password" -Method Post -Body $body -ContentType "application/json"
Write-Output "Password reset successful!"`,
                javascript: `fetch('${baseUrl}/api/auth/reset-password', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    username: 'youruser',
    email: 'your@email.com',
    currentPassword: 'oldpassword',
    newPassword: 'newpassword123'
  })
})
.then(res => res.json())
.then(data => console.log(data.success ? 'Password reset!' : data.error))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // USER MANAGEMENT (Admin Only)
            // ============================================================================
            // ============================================================================
            // WEB SEARCH
            // ============================================================================
            '/api/search': {
                curl: `# Bearer Token Authentication
curl -k -G "${baseUrl}/api/search" \\
  -H "Authorization: Bearer your_bearer_token" \\
  --data-urlencode "q=latest AI news" \\
  --data-urlencode "limit=10" \\
  --data-urlencode "fetchContent=true" \\
  --data-urlencode "contentLimit=3"

# OR API Key + Secret Authentication
curl -k -G "${baseUrl}/api/search" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  --data-urlencode "q=latest AI news" \\
  --data-urlencode "limit=10"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/search',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    },
    params={
        'q': 'latest AI news',
        'limit': 10,
        'fetchContent': 'true',
        'contentLimit': 3
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/search',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    params={
        'q': 'latest AI news',
        'limit': 10
    },
    verify=False
)

results = response.json()
print(f"Found {results['count']} results")
for r in results['results']:
    print(f"- {r['title']}: {r['url']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$params = @{
    q = "latest AI news"
    limit = 10
    fetchContent = "true"
    contentLimit = 3
}

$query = ($params.GetEnumerator() | ForEach-Object { "$($_.Key)=$([uri]::EscapeDataString($_.Value))" }) -join "&"
$response = Invoke-RestMethod -Uri "${baseUrl}/api/search?$query" -Headers $headers
Write-Output "Found $($response.count) results"
$response.results | ForEach-Object { Write-Output "- $($_.title): $($_.url)" }`,
                javascript: `// Bearer Token Authentication
const params = new URLSearchParams({
  q: 'latest AI news',
  limit: 10,
  fetchContent: true,
  contentLimit: 3
});

fetch(\`${baseUrl}/api/search?\${params}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => {
  console.log(\`Found \${data.count} results\`);
  data.results.forEach(r => console.log(\`- \${r.title}: \${r.url}\`));
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch(\`${baseUrl}/api/search?\${params}\`, {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => {
  console.log(\`Found \${data.count} results\`);
  data.results.forEach(r => console.log(\`- \${r.title}: \${r.url}\`));
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // URL FETCH (Chat Feature)
            // ============================================================================
            '/api/url/fetch': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/url/fetch \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "urls": ["https://example.com/article", "https://example.org/page"],
    "maxLength": 4000,
    "timeout": 15000
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/url/fetch \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "urls": ["https://example.com/article", "https://example.org/page"],
    "maxLength": 4000,
    "timeout": 15000
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/url/fetch',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'urls': ['https://example.com/article', 'https://example.org/page'],
        'maxLength': 4000,
        'timeout': 15000
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/url/fetch',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'urls': ['https://example.com/article', 'https://example.org/page'],
        'maxLength': 4000,
        'timeout': 15000
    },
    verify=False
)

data = response.json()
for result in data['results']:
    if result['success']:
        print(f"Title: {result['title']}")
        print(f"URL: {result['url']}")
        print(f"Content: {result['content'][:200]}...")
        print(f"Source: {result['source']}")
    else:
        print(f"Failed: {result['url']} - {result['error']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    urls = @("https://example.com/article", "https://example.org/page")
    maxLength = 4000
    timeout = 15000
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/url/fetch" -Method Post -Headers $headers -Body $body
foreach ($result in $response.results) {
    if ($result.success) {
        Write-Output "Title: $($result.title)"
        Write-Output "Content: $($result.content.Substring(0, [Math]::Min(200, $result.content.Length)))..."
    } else {
        Write-Output "Failed: $($result.url) - $($result.error)"
    }
}`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/url/fetch', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    urls: ['https://example.com/article', 'https://example.org/page'],
    maxLength: 4000,
    timeout: 15000
  })
})
.then(res => res.json())
.then(data => {
  data.results.forEach(result => {
    if (result.success) {
      console.log(\`Title: \${result.title}\`);
      console.log(\`Content: \${result.content.slice(0, 200)}...\`);
      console.log(\`Source: \${result.source}\`);
    } else {
      console.log(\`Failed: \${result.url} - \${result.error}\`);
    }
  });
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/url/fetch', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    urls: ['https://example.com/article', 'https://example.org/page'],
    maxLength: 4000,
    timeout: 15000
  })
})
.then(res => res.json())
.then(data => {
  data.results.forEach(result => {
    if (result.success) {
      console.log(\`Title: \${result.title}\`);
      console.log(\`Content: \${result.content.slice(0, 200)}...\`);
      console.log(\`Source: \${result.source}\`);
    } else {
      console.log(\`Failed: \${result.url} - \${result.error}\`);
    }
  });
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // PLAYWRIGHT WEB SCRAPING
            // ============================================================================
            '/api/playwright/fetch': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/playwright/fetch \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com",
    "waitForJS": true,
    "maxLength": 8000,
    "includeLinks": true
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/playwright/fetch \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com",
    "waitForJS": true,
    "maxLength": 8000
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/playwright/fetch',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'url': 'https://example.com',
        'waitForJS': True,
        'maxLength': 8000,
        'includeLinks': True
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/playwright/fetch',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'url': 'https://example.com',
        'waitForJS': True,
        'maxLength': 8000
    },
    verify=False
)

result = response.json()
print(f"Title: {result['title']}")
print(f"Content: {result['content'][:500]}...")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    url = "https://example.com"
    waitForJS = $true
    maxLength = 8000
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/playwright/fetch" -Method Post -Headers $headers -Body $body
Write-Output "Title: $($response.title)"
Write-Output "Content: $($response.content.Substring(0, [Math]::Min(500, $response.content.Length)))..."`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/playwright/fetch', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    url: 'https://example.com',
    waitForJS: true,
    maxLength: 8000,
    includeLinks: true
  })
})
.then(res => res.json())
.then(data => {
  console.log('Title:', data.title);
  console.log('Content:', data.content?.substring(0, 500));
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/playwright/fetch', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    url: 'https://example.com',
    waitForJS: true,
    maxLength: 8000
  })
})
.then(res => res.json())
.then(data => {
  console.log('Title:', data.title);
  console.log('Content:', data.content?.substring(0, 500));
})
.catch(err => console.error(err));`
            },
            '/api/playwright/interact': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/playwright/interact \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/login",
    "actions": [
      {"type": "type", "selector": "#username", "text": "user"},
      {"type": "click", "selector": "#submit"}
    ],
    "maxLength": 8000
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/playwright/interact \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/login",
    "actions": [
      {"type": "type", "selector": "#username", "text": "user"},
      {"type": "click", "selector": "#submit"}
    ]
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/playwright/interact',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'url': 'https://example.com/login',
        'actions': [
            {'type': 'type', 'selector': '#username', 'text': 'user'},
            {'type': 'click', 'selector': '#submit'}
        ],
        'maxLength': 8000
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/playwright/interact',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'url': 'https://example.com/login',
        'actions': [
            {'type': 'type', 'selector': '#username', 'text': 'user'},
            {'type': 'click', 'selector': '#submit'}
        ]
    },
    verify=False
)

result = response.json()
print(f"Final URL: {result['finalUrl']}")
print(f"Content after interaction: {result['content'][:500]}...")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    url = "https://example.com/login"
    actions = @(
        @{type = "type"; selector = "#username"; text = "user"},
        @{type = "click"; selector = "#submit"}
    )
} | ConvertTo-Json -Depth 3

$response = Invoke-RestMethod -Uri "${baseUrl}/api/playwright/interact" -Method Post -Headers $headers -Body $body
Write-Output "Final URL: $($response.finalUrl)"`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/playwright/interact', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    url: 'https://example.com/login',
    actions: [
      {type: 'type', selector: '#username', text: 'user'},
      {type: 'click', selector: '#submit'}
    ],
    maxLength: 8000
  })
})
.then(res => res.json())
.then(data => console.log('Final URL:', data.finalUrl))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/playwright/interact', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    url: 'https://example.com/login',
    actions: [
      {type: 'type', selector: '#username', text: 'user'},
      {type: 'click', selector: '#submit'}
    ]
  })
})
.then(res => res.json())
.then(data => console.log('Final URL:', data.finalUrl))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // SYSTEM ENDPOINTS
            // ============================================================================
            '/api/system/resources': {
                curl: `# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/system/resources \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/system/resources \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/system/resources',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/system/resources',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

resources = response.json()
print(f"CPU: {resources['cpu']['model']} ({resources['cpu']['cores']} cores)")
print(f"RAM: {resources['memory']['total'] / 1024**3:.1f} GB")`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/system/resources" -Headers $headers
Write-Output "CPU: $($response.cpu.model) ($($response.cpu.cores) cores)"
Write-Output "RAM: $([math]::Round($response.memory.total / 1GB, 1)) GB"`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/system/resources', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => {
  console.log(\`CPU: \${data.cpu.model} (\${data.cpu.cores} cores)\`);
  console.log(\`RAM: \${(data.memory.total / 1024**3).toFixed(1)} GB\`);
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/system/resources', {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => {
  console.log(\`CPU: \${data.cpu.model} (\${data.cpu.cores} cores)\`);
  console.log(\`RAM: \${(data.memory.total / 1024**3).toFixed(1)} GB\`);
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // LLAMA.CPP INSTANCES
            // ============================================================================
            '/api/llamacpp/instances': {
                curl: `# List running llama.cpp instances
curl -k -X GET ${baseUrl}/api/llamacpp/instances \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

response = requests.get(
    '${baseUrl}/api/llamacpp/instances',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

instances = response.json()
for instance in instances:
    print(f"{instance['name']}: {instance['status']} on port {instance['port']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/llamacpp/instances" -Headers $headers
$response | ForEach-Object { Write-Output "$($_.name): $($_.status) on port $($_.port)" }`,
                javascript: `fetch('${baseUrl}/api/llamacpp/instances', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(instances => {
  instances.forEach(i => console.log(\`\${i.name}: \${i.status} on port \${i.port}\`));
})
.catch(err => console.error(err));`
            },
            '/api/llamacpp/instances/:name': {
                curl: `# Stop a llama.cpp instance
curl -k -X DELETE ${baseUrl}/api/llamacpp/instances/Llama-2-7B-GGUF \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

response = requests.delete(
    '${baseUrl}/api/llamacpp/instances/Llama-2-7B-GGUF',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

print(response.json()['message'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/llamacpp/instances/Llama-2-7B-GGUF" -Method Delete -Headers $headers
Write-Output $response.message`,
                javascript: `fetch('${baseUrl}/api/llamacpp/instances/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // AGENTS
            // ============================================================================
            '/api/agents': {
                curl: `# List all agents
curl -k -X GET ${baseUrl}/api/agents \\
  -H "Authorization: Bearer your_bearer_token"

# Create a new agent
curl -k -X POST ${baseUrl}/api/agents \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Code Assistant",
    "description": "Helps with coding tasks",
    "skills": ["create_file", "read_file", "update_file"],
    "systemPrompt": "You are a helpful coding assistant."
  }'`,
                python: `import requests

# List agents
response = requests.get(
    '${baseUrl}/api/agents',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
agents = response.json()
for agent in agents:
    print(f"- {agent['name']}: {agent['description']}")

# Create agent
response = requests.post(
    '${baseUrl}/api/agents',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'name': 'Code Assistant',
        'description': 'Helps with coding tasks',
        'skills': ['create_file', 'read_file', 'update_file'],
        'systemPrompt': 'You are a helpful coding assistant.'
    },
    verify=False
)
print(f"Created agent: {response.json()['name']}")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# List agents
$agents = Invoke-RestMethod -Uri "${baseUrl}/api/agents" -Headers $headers
$agents | ForEach-Object { Write-Output "- $($_.name): $($_.description)" }

# Create agent
$body = @{
    name = "Code Assistant"
    description = "Helps with coding tasks"
    skills = @("create_file", "read_file", "update_file")
    systemPrompt = "You are a helpful coding assistant."
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/agents" -Method Post -Headers $headers -Body $body
Write-Output "Created agent: $($response.name)"`,
                javascript: `// List agents
fetch('${baseUrl}/api/agents', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(agents => agents.forEach(a => console.log(\`- \${a.name}: \${a.description}\`)));

// Create agent
fetch('${baseUrl}/api/agents', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    name: 'Code Assistant',
    description: 'Helps with coding tasks',
    skills: ['create_file', 'read_file', 'update_file'],
    systemPrompt: 'You are a helpful coding assistant.'
  })
})
.then(res => res.json())
.then(agent => console.log('Created agent:', agent.name));`
            },
            // ============================================================================
            // SKILLS
            // ============================================================================
            '/api/skills': {
                curl: `# List all available skills
curl -k -X GET ${baseUrl}/api/skills \\
  -H "Authorization: Bearer your_bearer_token"

# Execute a skill
curl -k -X POST ${baseUrl}/api/skills/read_file/execute \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "filePath": "/path/to/file.txt"
  }'`,
                python: `import requests

# List skills
response = requests.get(
    '${baseUrl}/api/skills',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
skills = response.json()
print(f"Available skills: {len(skills)}")
for skill in skills[:10]:  # First 10
    print(f"  - {skill['name']}: {skill['description']}")

# Execute a skill
response = requests.post(
    '${baseUrl}/api/skills/read_file/execute',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'filePath': '/path/to/file.txt'
    },
    verify=False
)
print(response.json())`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# List skills
$skills = Invoke-RestMethod -Uri "${baseUrl}/api/skills" -Headers $headers
Write-Output "Available skills: $($skills.Count)"
$skills | Select-Object -First 10 | ForEach-Object { Write-Output "  - $($_.name): $($_.description)" }

# Execute skill
$body = @{ filePath = "/path/to/file.txt" } | ConvertTo-Json
$response = Invoke-RestMethod -Uri "${baseUrl}/api/skills/read_file/execute" -Method Post -Headers $headers -Body $body
Write-Output $response`,
                javascript: `// List skills
fetch('${baseUrl}/api/skills', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(skills => {
  console.log(\`Available skills: \${skills.length}\`);
  skills.slice(0, 10).forEach(s => console.log(\`  - \${s.name}: \${s.description}\`));
});

// Execute skill
fetch('${baseUrl}/api/skills/read_file/execute', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ filePath: '/path/to/file.txt' })
})
.then(res => res.json())
.then(result => console.log('Skill result:', result));`
            },
            // ============================================================================
            // TASKS
            // ============================================================================
            // ============================================================================
            // FILE OPERATIONS (Agent API)
            // ============================================================================
            // ============================================================================
            // API KEYS
            // ============================================================================
            '/api/api-keys': {
                curl: `# Admin only: an API key + secret whose key has the admin permission
# (or an admin browser session). Bearer tokens are not accepted here.

# List all API keys (includes secrets)
curl -k -X GET ${baseUrl}/api/api-keys \\
  -H "X-API-Key: your_admin_api_key" \\
  -H "X-API-Secret: your_admin_api_secret"

# Create a new API key
curl -k -X POST ${baseUrl}/api/api-keys \\
  -H "X-API-Key: your_admin_api_key" \\
  -H "X-API-Secret: your_admin_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Production API Key",
    "permissions": ["query", "models"],
    "rateLimitRequests": 60,
    "rateLimitTokens": 100000,
    "bearerOnly": false
  }'`,
                python: `import requests

# List API keys
response = requests.get(
    '${baseUrl}/api/api-keys',
    headers={'X-API-Key': 'your_admin_api_key', 'X-API-Secret': 'your_admin_api_secret'},
    verify=False
)
keys = response.json()
for key in keys:
    print(f"- {key['name']}: {key['permissions']}")

# Create API key
response = requests.post(
    '${baseUrl}/api/api-keys',
    headers={
        'X-API-Key': 'your_admin_api_key',
        'X-API-Secret': 'your_admin_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'name': 'Production API Key',
        'permissions': ['query', 'models'],
        'rateLimitRequests': 60,     # requests per minute
        'rateLimitTokens': 100000,   # tokens per day
        'bearerOnly': False          # True = Bearer key (omp), no secret
    },
    verify=False
)
key_data = response.json()
print(f"API Key: {key_data['key']}")
print(f"Secret: {key_data['secret']}")
print("For a bearerOnly key the secret is null: use the key as the Bearer token")`,
                powershell: `$headers = @{
    "X-API-Key" = "your_admin_api_key"
    "X-API-Secret" = "your_admin_api_secret"
    "Content-Type" = "application/json"
}

# List keys
$keys = Invoke-RestMethod -Uri "${baseUrl}/api/api-keys" -Headers $headers
$keys | ForEach-Object { Write-Output "- $($_.name): $($_.permissions -join ', ')" }

# Create key
$body = @{
    name = "Production API Key"
    permissions = @("query", "models")
    rateLimitRequests = 60
    rateLimitTokens = 100000
    bearerOnly = $false
} | ConvertTo-Json -Depth 3

$response = Invoke-RestMethod -Uri "${baseUrl}/api/api-keys" -Method Post -Headers $headers -Body $body
Write-Output "API Key: $($response.key)"
Write-Output "Secret: $($response.secret)"`,
                javascript: `// List API keys
fetch('${baseUrl}/api/api-keys', {
  headers: { 'X-API-Key': 'your_admin_api_key', 'X-API-Secret': 'your_admin_api_secret' }
})
.then(res => res.json())
.then(keys => keys.forEach(k => console.log(\`- \${k.name}: \${k.permissions.join(', ')}\`)));

// Create API key
fetch('${baseUrl}/api/api-keys', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_admin_api_key',
    'X-API-Secret': 'your_admin_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    name: 'Production API Key',
    permissions: ['query', 'models'],
    rateLimitRequests: 60,   // requests per minute
    rateLimitTokens: 100000, // tokens per day
    bearerOnly: false        // true = Bearer key (omp), no secret
  })
})
.then(res => res.json())
.then(data => {
  console.log('API Key:', data.key);
  console.log('Secret:', data.secret);
  console.log('For a bearerOnly key the secret is null: use the key as the Bearer token');
});`
            },
            // ============================================================================
            // HUGGINGFACE SEARCH
            // ============================================================================
            // ============================================================================
            // APPS MANAGEMENT
            // ============================================================================
            '/api/apps': {
                curl: `# List all apps and their status
curl -k -X GET ${baseUrl}/api/apps \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# List apps
response = requests.get(
    '${baseUrl}/api/apps',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
apps = response.json()
for app in apps:
    print(f"- {app['name']}: {app.get('status', {}).get('status', 'unknown')}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

# List apps
$apps = Invoke-RestMethod -Uri "${baseUrl}/api/apps" -Headers $headers
$apps | ForEach-Object { Write-Output "- $($_.name): $($_.status.status)" }`,
                javascript: `// List apps
fetch('${baseUrl}/api/apps', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(apps => apps.forEach(a => console.log(\`- \${a.name}: \${a.status?.status || 'unknown'}\`)));`
            },
            // ============================================================================
            // CHAT UPLOAD
            // ============================================================================
            '/api/chat/upload': {
                curl: `# Upload a file for chat (images, PDFs, spreadsheets, text, archives).
# Send the RAW bytes (not multipart) with the name in X-Upload-Filename
# (URI-encoded). Size limit = the admin "upload size" setting (413 above it).
# Requires the \`query\` permission.
curl -k -X POST ${baseUrl}/api/chat/upload \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/octet-stream" \\
  -H "X-Upload-Filename: document.pdf" \\
  -H "X-Upload-Mime: application/pdf" \\
  --data-binary @/path/to/document.pdf

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/chat/upload \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/octet-stream" \\
  -H "X-Upload-Filename: document.pdf" \\
  -H "X-Upload-Mime: application/pdf" \\
  --data-binary @/path/to/document.pdf

# Response (text file): { "type": "text", "filename": "note.txt", "attachmentId": "…",
#   "content": "…", "size": 17, "estimatedTokens": 4, "requiresChunking": false, … }`,
                python: `import requests
from urllib.parse import quote

path = '/path/to/document.pdf'

# Bearer Token Authentication
with open(path, 'rb') as f:
    response = requests.post(
        '${baseUrl}/api/chat/upload',
        headers={
            'Authorization': 'Bearer your_bearer_token',
            'Content-Type': 'application/octet-stream',
            'X-Upload-Filename': quote('document.pdf'),
            'X-Upload-Mime': 'application/pdf'
        },
        data=f,  # streamed as raw bytes
        verify=False
    )

# OR API Key + Secret Authentication
with open(path, 'rb') as f:
    response = requests.post(
        '${baseUrl}/api/chat/upload',
        headers={
            'X-API-Key': 'your_api_key',
            'X-API-Secret': 'your_api_secret',
            'Content-Type': 'application/octet-stream',
            'X-Upload-Filename': quote('document.pdf'),
            'X-Upload-Mime': 'application/pdf'
        },
        data=f,
        verify=False
    )

result = response.json()
print(f"Uploaded: {result['filename']}, Type: {result['type']}")
# The attachmentId fetches the stored bytes / metadata later via
# GET /api/attachments/:id and /api/attachments/:id/meta.
if result.get('attachmentId'):
    print(f"attachmentId: {result['attachmentId']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$filePath = "C:\\path\\to\\document.pdf"
$headers["X-Upload-Filename"] = [uri]::EscapeDataString([System.IO.Path]::GetFileName($filePath))
$headers["X-Upload-Mime"] = "application/pdf"

# -InFile sends the raw bytes unchanged
$response = Invoke-RestMethod -Uri "${baseUrl}/api/chat/upload" -Method Post -Headers $headers -ContentType "application/octet-stream" -InFile $filePath
Write-Output "Uploaded: $($response.filename) ($($response.type))"
if ($response.attachmentId) { Write-Output "attachmentId: $($response.attachmentId)" }`,
                javascript: `// Bearer Token Authentication (browser: file from an <input type="file">)
const file = fileInput.files[0];

fetch('${baseUrl}/api/chat/upload', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/octet-stream',
    'X-Upload-Filename': encodeURIComponent(file.name),
    'X-Upload-Mime': file.type || 'application/octet-stream'
  },
  body: file  // raw bytes, not FormData
})
.then(res => res.json())
.then(data => {
  console.log('Uploaded:', data.filename, 'Type:', data.type);
  if (data.attachmentId) console.log('attachmentId:', data.attachmentId);
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // ATTACHMENT STORE
            // ============================================================================
            // PDFs and structured spreadsheet rows uploaded via /api/chat/upload
            // are kept in a per-user attachment store at
            // /models/.modelserver/attachments/<userId>/<aid>/. The upload response
            // returns an `attachmentId`; these endpoints fetch the bytes (PDF) or
            // structured metadata (xlsx sheets[]) on demand. Owner-scoped — no
            // cross-user access. Wiped when the parent conversation is deleted,
            // plus a 14-day orphan sweep at boot + every 12h.
            '/api/attachments/:id': {
                curl: `# Fetch raw attachment bytes (PDF, etc.) — Content-Type comes from saved metadata.
curl -k -X GET ${baseUrl}/api/attachments/abcd1234567890abcdef1234567890ab \\
  -H "Authorization: Bearer your_bearer_token" \\
  -o downloaded.pdf

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/attachments/abcd1234567890abcdef1234567890ab \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -o downloaded.pdf`,
                python: `import requests

attachment_id = "abcd1234567890abcdef1234567890ab"  # 32-hex-char id from /api/chat/upload

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/attachments/{attachment_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/attachments/{attachment_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

if response.ok:
    with open('downloaded.pdf', 'wb') as f:
        f.write(response.content)
    print(f"Saved {len(response.content)} bytes")
else:
    print(f"Error: {response.status_code} {response.text}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$attachmentId = "abcd1234567890abcdef1234567890ab"
Invoke-WebRequest -Uri "${baseUrl}/api/attachments/$attachmentId" -Headers $headers -OutFile "downloaded.pdf"
Write-Output "Saved downloaded.pdf"`,
                javascript: `// Bearer Token Authentication
const attachmentId = 'abcd1234567890abcdef1234567890ab'; // from /api/chat/upload

fetch(\`${baseUrl}/api/attachments/\${attachmentId}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' },
})
.then(res => res.blob())
.then(blob => {
  // For inline rendering (e.g. <embed> or pdfjs), turn the blob into an
  // object URL.
  const url = URL.createObjectURL(blob);
  console.log('Object URL:', url, 'Size:', blob.size);
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch(\`${baseUrl}/api/attachments/\${attachmentId}\`, {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  },
})
.then(res => res.blob())
.then(blob => console.log('size:', blob.size))
.catch(err => console.error(err));`
            },
            '/api/attachments/:id/meta': {
                curl: `# Fetch attachment metadata (filename, mimeType, byteSize, etc.).
# For spreadsheet uploads this also includes structured sheets[] data:
#   { name, rowCount, truncated, rows: [[...], ...] }
curl -k -X GET ${baseUrl}/api/attachments/abcd1234567890abcdef1234567890ab/meta \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/attachments/abcd1234567890abcdef1234567890ab/meta \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

attachment_id = "abcd1234567890abcdef1234567890ab"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/attachments/{attachment_id}/meta',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/attachments/{attachment_id}/meta',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

meta = response.json()
print(f"Filename: {meta.get('filename')}")
print(f"Type: {meta.get('type')} ({meta.get('mimeType')})")
print(f"Size: {meta.get('byteSize')} bytes")
# Spreadsheet uploads include the parsed rows
if meta.get('sheets'):
    for s in meta['sheets']:
        print(f"  Sheet '{s['name']}': {s['rowCount']} rows")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$attachmentId = "abcd1234567890abcdef1234567890ab"
$meta = Invoke-RestMethod -Uri "${baseUrl}/api/attachments/$attachmentId/meta" -Headers $headers
Write-Output "Filename: $($meta.filename)"
Write-Output "Size: $($meta.byteSize) bytes"
if ($meta.sheets) { $meta.sheets | ForEach-Object { Write-Output "Sheet '$($_.name)': $($_.rowCount) rows" } }`,
                javascript: `// Bearer Token Authentication
const attachmentId = 'abcd1234567890abcdef1234567890ab';

fetch(\`${baseUrl}/api/attachments/\${attachmentId}/meta\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' },
})
.then(res => res.json())
.then(meta => {
  console.log('Filename:', meta.filename);
  console.log('Type:', meta.type, '(' + meta.mimeType + ')');
  console.log('Size:', meta.byteSize, 'bytes');
  // Spreadsheet uploads include parsed rows for inline rendering.
  if (meta.sheets) {
    meta.sheets.forEach(s => console.log(\`Sheet '\${s.name}': \${s.rowCount} rows\`));
  }
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch(\`${baseUrl}/api/attachments/\${attachmentId}/meta\`, {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  },
})
.then(res => res.json())
.then(meta => console.log(meta))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // CHAT CONTINUATION
            // ============================================================================
            '/api/chat/continuation/:conversationId': {
                curl: `# Get continuation queue for a conversation (chunked content)
curl -k -X GET ${baseUrl}/api/chat/continuation/conv_abc123 \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/chat/continuation/conv_abc123 \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/chat/continuation/{conversation_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/chat/continuation/{conversation_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

result = response.json()
if result.get('hasMore'):
    print(f"Remaining: {result['remainingTokens']} tokens")
    print(f"Chunk {result['processedChunks']}/{result['totalChunks']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/chat/continuation/$conversationId" -Headers $headers
if ($response.hasMore) {
    Write-Output "Remaining: $($response.remainingTokens) tokens"
    Write-Output "Chunk $($response.processedChunks)/$($response.totalChunks)"
}`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/chat/continuation/\${conversationId}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => {
  if (data.hasMore) {
    console.log('Remaining:', data.remainingTokens, 'tokens');
    console.log(\`Chunk \${data.processedChunks}/\${data.totalChunks}\`);
  }
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // AUTH - LOGOUT
            // ============================================================================
            // ============================================================================
            // AUTH - GET CURRENT USER
            // ============================================================================
            '/api/auth/me': {
                curl: `# Who am I? With an API key this returns { apiKey: { id, name, permissions,
# rateLimitRequests, rateLimitTokens, allowedSkills, active, stats } };
# \`user\` is only present for a signed-in browser session.
curl -k -X GET ${baseUrl}/api/auth/me \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/auth/me \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/auth/me',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/auth/me',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

key = response.json().get('apiKey') or {}
print(f"Key: {key.get('name')}, Permissions: {key.get('permissions')}, Requests: {key.get('stats', {}).get('requestCount')}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/me" -Headers $headers
Write-Output "Key: $($response.apiKey.name), Permissions: $($response.apiKey.permissions -join ', ')"`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/auth/me', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log('Key:', data.apiKey?.name, 'Permissions:', data.apiKey?.permissions))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/auth/me', {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => console.log('Key:', data.apiKey))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // MODEL CONFIGS
            // ============================================================================
            // ============================================================================
            // HUGGINGFACE FILES
            // ============================================================================
            // ============================================================================
            // DOWNLOADS
            // ============================================================================
            '/api/downloads': {
                curl: `# List active downloads
curl -k -X GET ${baseUrl}/api/downloads \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/downloads \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/downloads',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/downloads',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

downloads = response.json()
for d in downloads:
    print(f"- {d['modelName']}: {d['progress']}% ({d['status']})")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$downloads = Invoke-RestMethod -Uri "${baseUrl}/api/downloads" -Headers $headers
$downloads | ForEach-Object {
    Write-Output "- $($_.modelName): $($_.progress)% ($($_.status))"
}`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/downloads', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(downloads => downloads.forEach(d =>
  console.log(\`- \${d.modelName}: \${d.progress}% (\${d.status})\`)
))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // SGLANG SLOTS
            // ============================================================================
            // ============================================================================
            // SYSTEM PROMPTS
            // ============================================================================
            '/api/system-prompts': {
                curl: `# List all system prompts
curl -k -X GET ${baseUrl}/api/system-prompts \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/system-prompts \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/system-prompts',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/system-prompts',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

prompts = response.json()
for model, prompt in prompts.items():
    print(f"- {model}: {prompt[:50]}...")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$prompts = Invoke-RestMethod -Uri "${baseUrl}/api/system-prompts" -Headers $headers
$prompts.PSObject.Properties | ForEach-Object {
    Write-Output "- $($_.Name): $($_.Value.Substring(0, [Math]::Min(50, $_.Value.Length)))..."
}`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/system-prompts', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(prompts => {
  Object.entries(prompts).forEach(([model, prompt]) =>
    console.log(\`- \${model}: \${prompt.substring(0, 50)}...\`)
  );
})
.catch(err => console.error(err));`
            },
            '/api/system-prompts/:modelName': {
                curl: `# Get system prompt for a specific model
curl -k -X GET "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

model_name = "llama-7b"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

result = response.json()
print(f"System Prompt: {result.get('systemPrompt')}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$modelName = "llama-7b"

$result = Invoke-RestMethod -Uri "${baseUrl}/api/system-prompts/$modelName" -Headers $headers
Write-Output "System Prompt: $($result.systemPrompt)"`,
                javascript: `const modelName = 'llama-7b';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/system-prompts/\${modelName}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(result => console.log('System Prompt:', result.systemPrompt))
.catch(err => console.error(err));`
            },
            '/api/system-prompts/:modelName/update': {
                curl: `# Update system prompt for a model
curl -k -X PUT "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "systemPrompt": "You are a helpful AI assistant. Be concise and accurate."
  }'

# OR API Key + Secret Authentication
curl -k -X PUT "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "systemPrompt": "You are a helpful AI assistant."
  }'`,
                python: `import requests

model_name = "llama-7b"

# Bearer Token Authentication
response = requests.put(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'systemPrompt': 'You are a helpful AI assistant. Be concise and accurate.'
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.put(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'systemPrompt': 'You are a helpful AI assistant.'
    },
    verify=False
)

print("System prompt updated" if response.ok else f"Error: {response.json()}")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}
$modelName = "llama-7b"

$body = @{
    systemPrompt = "You are a helpful AI assistant. Be concise and accurate."
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/system-prompts/$modelName" -Method Put -Headers $headers -Body $body
Write-Output "System prompt updated"`,
                javascript: `const modelName = 'llama-7b';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/system-prompts/\${modelName}\`, {
  method: 'PUT',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    systemPrompt: 'You are a helpful AI assistant. Be concise and accurate.'
  })
})
.then(res => res.json())
.then(() => console.log('System prompt updated'))
.catch(err => console.error(err));`
            },
            '/api/system-prompts/:modelName/delete': {
                curl: `# Delete system prompt for a model
curl -k -X DELETE "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

model_name = "llama-7b"

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print("System prompt deleted" if response.ok else f"Error: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$modelName = "llama-7b"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/system-prompts/$modelName" -Method Delete -Headers $headers
Write-Output "System prompt deleted"`,
                javascript: `const modelName = 'llama-7b';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/system-prompts/\${modelName}\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(() => console.log('System prompt deleted'))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // SYSTEM RESET
            // ============================================================================
            // ============================================================================
            // PLAYWRIGHT STATUS
            // ============================================================================
            // ============================================================================
            // CONVERSATIONS
            // ============================================================================
            '/api/conversations': {
                curl: `# List conversations (an API key sees the conversations created with that key)
curl -k -X GET ${baseUrl}/api/conversations \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/conversations \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/conversations',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/conversations',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

conversations = response.json()
for conv in conversations:
    print(f"- {conv['id']}: {conv.get('title', 'Untitled')} ({conv.get('messageCount', 0)} messages)")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversations = Invoke-RestMethod -Uri "${baseUrl}/api/conversations" -Headers $headers
$conversations | ForEach-Object {
    Write-Output "- $($_.id): $($_.title) ($($_.messageCount) messages)"
}`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/conversations', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(convs => convs.forEach(c =>
  console.log(\`- \${c.id}: \${c.title || 'Untitled'} (\${c.messageCount ?? 0} messages)\`)
))
.catch(err => console.error(err));`
            },
            '/api/conversations/:id': {
                curl: `# Get a specific conversation
curl -k -X GET "${baseUrl}/api/conversations/conv_abc123" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET "${baseUrl}/api/conversations/conv_abc123" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

conv = response.json()
print(f"Title: {conv.get('title')}")
print(f"Messages: {len(conv.get('messages', []))}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$conv = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId" -Headers $headers
Write-Output "Title: $($conv.title)"
Write-Output "Messages: $($conv.messages.Count)"`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(conv => {
  console.log('Title:', conv.title);
  console.log('Messages:', conv.messages?.length || 0);
})
.catch(err => console.error(err));`
            },
            '/api/conversations/:id/update': {
                curl: `# Update a conversation
curl -k -X PUT "${baseUrl}/api/conversations/conv_abc123" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Updated Title"
  }'

# OR API Key + Secret Authentication
curl -k -X PUT "${baseUrl}/api/conversations/conv_abc123" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Updated Title"
  }'`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.put(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'title': 'Updated Title'
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.put(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'title': 'Updated Title'
    },
    verify=False
)

print("Conversation updated" if response.ok else f"Error: {response.json()}")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}
$conversationId = "conv_abc123"

$body = @{ title = "Updated Title" } | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId" -Method Put -Headers $headers -Body $body
Write-Output "Conversation updated"`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}\`, {
  method: 'PUT',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ title: 'Updated Title' })
})
.then(res => res.json())
.then(() => console.log('Conversation updated'))
.catch(err => console.error(err));`
            },
            '/api/conversations/:id/delete': {
                curl: `# Delete a conversation
curl -k -X DELETE "${baseUrl}/api/conversations/conv_abc123" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/conversations/conv_abc123" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print("Conversation deleted" if response.ok else f"Error: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId" -Method Delete -Headers $headers
Write-Output "Conversation deleted"`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(() => console.log('Conversation deleted'))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // CONVERSATION MEMORIES
            // ============================================================================
            '/api/memories': {
                curl: `# List CORE MEMORY: one living memory per theme of work (research, coding,
# data analysis, documents, media, security, automations, general) with its
# playbook, stats, proven approach, lessons, things to avoid and your own
# guidance. Shared by web chat and omp (same account).
curl -k -X GET "${baseUrl}/api/memories" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET "${baseUrl}/api/memories" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response:
# { "memories": [
#     { "id": "5f0c…", "theme": "research", "label": "Research", "enabled": true,
#       "notes": "Prefer primary sources.", "playbook": "…", "lessons": [ … ],
#       "avoid": [ … ], "stats": { "runs": 7, "bestCalls": 3, … } } ],
#   "themes": [ { "key": "security", "label": "Security analysis", … }, … ],
#   "accountId": "…", "isAdmin": false }`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/memories',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/memories',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

data = response.json()
print(f"Core memories: {len(data['memories'])}")
for m in data['memories']:
    runs = (m.get('stats') or {}).get('runs', 0)
    print(f"- {m['label']} ({m['theme']}): {runs} tasks, {len(m.get('lessons', []))} lessons")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$data = Invoke-RestMethod -Uri "${baseUrl}/api/memories" -Headers $headers
Write-Output "Core memories: $($data.memories.Count)"
$data.memories | ForEach-Object {
    Write-Output "- $($_.label) ($($_.theme)): $($_.stats.runs) tasks, $($_.lessons.Count) lessons"
}`,
                javascript: `// Bearer Token Authentication
fetch(\`${baseUrl}/api/memories\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(({ memories }) => {
  console.log(\`Core memories: \${memories.length}\`);
  memories.forEach(m => console.log(\`- \${m.label} (\${m.theme}): \${m.stats?.runs || 0} tasks, \${(m.lessons || []).length} lessons\`));
})
.catch(err => console.error(err));`
            },
            '/api/memories/clear': {
                curl: `# Clear ALL core memories (every theme — cannot be undone)
curl -k -X DELETE "${baseUrl}/api/memories" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/memories" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response: { "success": true, "removed": 12 }`,
                python: `import requests

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/memories',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/memories',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print("Memories cleared" if response.ok else f"Error: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/memories" -Method Delete -Headers $headers
Write-Output "Memories cleared ($($response.removed) removed)"`,
                javascript: `// Bearer Token Authentication
fetch(\`${baseUrl}/api/memories\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(r => console.log('Memories cleared:', r.removed))
.catch(err => console.error(err));`
            },
            '/api/memories/:id': {
                curl: `# Reset one theme's core memory by id
curl -k -X DELETE "${baseUrl}/api/memories/memory_id" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/memories/memory_id" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response: { "success": true }
# 404 if memory not found`,
                python: `import requests

memory_id = "memory_id"

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/memories/{memory_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/memories/{memory_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print("Memory deleted" if response.ok else f"Error: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$memoryId = "memory_id"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/memories/$memoryId" -Method Delete -Headers $headers
Write-Output "Memory deleted"`,
                javascript: `const memoryId = 'memory_id';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/memories/\${memoryId}\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(() => console.log('Memory deleted'))
.catch(err => console.error(err));`
            },
            '/api/memories/:id/update': {
                curl: `# Edit a theme's core memory. Any of:
#   notes   — your standing guidance for this kind of work (max 1500 chars)
#   enabled — false pauses the theme (nothing recorded or recalled)
#   lesson  — add one lesson by hand
curl -k -X PATCH "${baseUrl}/api/memories/memory_id" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "notes": "Cite primary sources and give publication dates.",
    "lesson": "Check the vendor changelog before third-party blogs."
  }'

# OR API Key + Secret Authentication
curl -k -X PATCH "${baseUrl}/api/memories/memory_id" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "enabled": false }'

# Response: { "success": true, "memory": { "id": "…", "theme": "research", "notes": "…", … } }`,
                python: `import requests

memory_id = "memory_id"

# Bearer Token Authentication
response = requests.patch(
    f'${baseUrl}/api/memories/{memory_id}',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'notes': 'Cite primary sources and give publication dates.',
        'lesson': 'Check the vendor changelog before third-party blogs.'
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.patch(
    f'${baseUrl}/api/memories/{memory_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={'enabled': False},
    verify=False
)

print("Updated:", response.json()['memory']['theme'])`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}
$memoryId = "memory_id"

$body = @{
    notes = "Cite primary sources and give publication dates."
    lesson = "Check the vendor changelog before third-party blogs."
} | ConvertTo-Json

$result = Invoke-RestMethod -Uri "${baseUrl}/api/memories/$memoryId" -Method Patch -Headers $headers -Body $body
Write-Output "Updated: $($result.memory.theme)"`,
                javascript: `const memoryId = 'memory_id';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/memories/\${memoryId}\`, {
  method: 'PATCH',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    notes: 'Cite primary sources and give publication dates.',
    lesson: 'Check the vendor changelog before third-party blogs.'
  })
})
.then(res => res.json())
.then(result => console.log('Updated:', result.memory.theme))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // STREAMING STATUS & CONTROL
            // ============================================================================
            '/api/conversations/:id/streaming': {
                curl: `# Check if a conversation has an active background stream
curl -k -X GET "${baseUrl}/api/conversations/conv_abc123/streaming" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET "${baseUrl}/api/conversations/conv_abc123/streaming" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response when streaming:
# { "streaming": true, "content": "partial response...", "reasoning": "",
#   "startTime": 1712345678000, "model": "llama-7b", "clientConnected": false }

# Response when not streaming:
# { "streaming": false }`,
                python: `import requests
import time

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/conversations/{conversation_id}/streaming',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/conversations/{conversation_id}/streaming',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

data = response.json()
if data['streaming']:
    print(f"Active stream: {len(data['content'])} chars, model: {data['model']}")
    print(f"Client connected: {data['clientConnected']}")
    print(f"Elapsed: {(time.time() * 1000 - data['startTime']) / 1000:.1f}s")
else:
    print("No active stream")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$status = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId/streaming" -Headers $headers
if ($status.streaming) {
    Write-Output "Active stream: $($status.content.Length) chars, model: $($status.model)"
    Write-Output "Client connected: $($status.clientConnected)"
} else {
    Write-Output "No active stream"
}`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}/streaming\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => {
  if (data.streaming) {
    console.log(\`Active stream: \${data.content.length} chars, model: \${data.model}\`);
    console.log(\`Client connected: \${data.clientConnected}\`);
  } else {
    console.log('No active stream');
  }
})
.catch(err => console.error(err));`
            },
            '/api/conversations/:id/streaming/cancel': {
                curl: `# Cancel an active background stream and save partial response
curl -k -X DELETE "${baseUrl}/api/conversations/conv_abc123/streaming" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/conversations/conv_abc123/streaming" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response: { "cancelled": true, "hadContent": true }
# If no active stream: { "cancelled": false, "reason": "No active stream found" }`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/conversations/{conversation_id}/streaming',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/conversations/{conversation_id}/streaming',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

result = response.json()
if result.get('cancelled'):
    print(f"Stream cancelled (had content: {result['hadContent']})")
    if result['hadContent']:
        print("Partial response was saved to the conversation")
else:
    print(f"Not cancelled: {result.get('reason', 'unknown')}")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$result = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId/streaming" -Method Delete -Headers $headers
if ($result.cancelled) {
    Write-Output "Stream cancelled (had content: $($result.hadContent))"
} else {
    Write-Output "Not cancelled: $($result.reason)"
}`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}/streaming\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(result => {
  if (result.cancelled) {
    console.log(\`Stream cancelled (had content: \${result.hadContent})\`);
    if (result.hadContent) {
      console.log('Partial response was saved to the conversation');
    }
  } else {
    console.log(\`Not cancelled: \${result.reason}\`);
  }
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // APPS - START/STOP/RESTART
            // ============================================================================
            '/api/apps/:name/start': {
                curl: `# Start an app
curl -k -X POST "${baseUrl}/api/apps/my-app/start" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X POST "${baseUrl}/api/apps/my-app/start" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

app_name = "my-app"

# Bearer Token Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/start',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/start',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print(f"App started: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$appName = "my-app"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/apps/$appName/start" -Method Post -Headers $headers
Write-Output "App started: $($response | ConvertTo-Json)"`,
                javascript: `const appName = 'my-app';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/apps/\${appName}/start\`, {
  method: 'POST',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log('App started:', data))
.catch(err => console.error(err));`
            },
            '/api/apps/:name/stop': {
                curl: `# Stop an app
curl -k -X POST "${baseUrl}/api/apps/my-app/stop" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X POST "${baseUrl}/api/apps/my-app/stop" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

app_name = "my-app"

# Bearer Token Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/stop',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/stop',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print(f"App stopped: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$appName = "my-app"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/apps/$appName/stop" -Method Post -Headers $headers
Write-Output "App stopped"`,
                javascript: `const appName = 'my-app';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/apps/\${appName}/stop\`, {
  method: 'POST',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log('App stopped:', data))
.catch(err => console.error(err));`
            },
            '/api/apps/:name/restart': {
                curl: `# Restart an app
curl -k -X POST "${baseUrl}/api/apps/my-app/restart" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X POST "${baseUrl}/api/apps/my-app/restart" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

app_name = "my-app"

# Bearer Token Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/restart',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/restart',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print(f"App restarted: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$appName = "my-app"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/apps/$appName/restart" -Method Post -Headers $headers
Write-Output "App restarted"`,
                javascript: `const appName = 'my-app';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/apps/\${appName}/restart\`, {
  method: 'POST',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log('App restarted:', data))
.catch(err => console.error(err));`
            },
            '/api/model-configs': {
                curl: `# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/model-configs \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/model-configs \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/model-configs',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/model-configs',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

configs = response.json()  # { modelName: { contextSize, temperature, ... }, ... }
for name, cfg in configs.items():
    print(name, cfg)`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/model-configs" -Method Get -Headers $headers
$response | ConvertTo-Json`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/model-configs', {
  method: 'GET',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(configs => console.log(configs))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/model-configs', {
  method: 'GET',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(configs => console.log(configs))
.catch(err => console.error(err));`
            },
            '/api/omp/install': {
                curl: `# Bash-pipeable omp installer: prebuilt omp binary (no Node), the
# modelserver extension, config.yml defaults, PATH + env in your shell rc.
# Handles self-signed / MITM TLS. Idempotent.

# Auth required — bearer-mode API key (Authorization: Bearer …).
export MODELSERVER_API_KEY="your_bearer_key"
curl -fsSk -H "Authorization: Bearer $MODELSERVER_API_KEY" \\
  ${baseUrl}/api/omp/install | bash && source ~/.bashrc
# (source ~/.bashrc activates pi in the current shell — the piped
#  installer runs in a child bash and can't modify your shell's PATH)`,
                python: `import os, subprocess, requests

H = {'Authorization': 'Bearer ' + os.environ['MODELSERVER_API_KEY']}
script = requests.get(f'${baseUrl}/api/omp/install', headers=H, verify=False).text

# Run the installer. The script is idempotent.
env = {**os.environ, 'MODELSERVER_API_KEY': os.environ['MODELSERVER_API_KEY']}
subprocess.run(['bash', '-c', script], check=True, env=env)`,
                powershell: `# On Windows prefer the NATIVE installer (no WSL): /api/omp/install.ps1
# — see that endpoint in this picker. To run the bash one under WSL anyway:
$env:MODELSERVER_API_KEY = "your_bearer_key"
$script = Invoke-RestMethod -Uri "${baseUrl}/api/omp/install" \`
  -Headers @{ Authorization = "Bearer $env:MODELSERVER_API_KEY" } \`
  -SkipCertificateCheck
$script | wsl bash -c "MODELSERVER_API_KEY=$env:MODELSERVER_API_KEY bash"`,
                javascript: `// Fetch the script, then exec via Node's child_process.
import { execSync } from 'node:child_process';
const r = await fetch('${baseUrl}/api/omp/install', {
  headers: { Authorization: 'Bearer ' + process.env.MODELSERVER_API_KEY }
});
const script = await r.text();
execSync(script, { stdio: 'inherit', shell: '/bin/bash', env: process.env });`
            },
            '/api/omp/install.ps1': {
                curl: `# Native Windows PowerShell installer (no WSL). Fetch the raw script:
curl -sk -H "Authorization: Bearer your_bearer_key" \\
  ${baseUrl}/api/omp/install.ps1 -o install.ps1
# Then on the Windows box:
#   powershell -ExecutionPolicy Bypass -File .\\install.ps1`,
                python: `import os, requests
H = {'Authorization': 'Bearer ' + os.environ['MODELSERVER_API_KEY']}
script = requests.get(f'${baseUrl}/api/omp/install.ps1', headers=H, verify=False).text
open('install.ps1', 'w').write(script)
# Run on Windows: powershell -ExecutionPolicy Bypass -File .\\install.ps1`,
                powershell: `# One-shot native Windows install (no WSL, no admin). Works on both
# Windows PowerShell 5.1 and PowerShell 7+ (self-signed cert handled —
# 5.1 fetches via curl.exe/SChannel; compiled cert-policy fallback).
$env:MODELSERVER_API_KEY = "your_bearer_key"
$installerUrl = "${baseUrl}/api/omp/install.ps1"
$authHeaders = @{ Authorization = "Bearer $($env:MODELSERVER_API_KEY)" }
if ($PSVersionTable.PSVersion.Major -ge 6) {
    Invoke-RestMethod $installerUrl -Headers $authHeaders -SkipCertificateCheck | Invoke-Expression
} elseif (Get-Command curl.exe -ErrorAction SilentlyContinue) {
    (curl.exe -skf -H "Authorization: Bearer $($env:MODELSERVER_API_KEY)" $installerUrl) -join "\`n" | Invoke-Expression
} else {
    [Net.ServicePointManager]::ServerCertificateValidationCallback = $null
    if (-not ('TrustAllCertsPolicy' -as [type])) { Add-Type 'using System.Net;using System.Security.Cryptography.X509Certificates;public class TrustAllCertsPolicy:ICertificatePolicy{public bool CheckValidationResult(ServicePoint servicePoint,X509Certificate certificate,WebRequest request,int problem){return true;}}' }
    [Net.ServicePointManager]::CertificatePolicy = New-Object TrustAllCertsPolicy
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
    Invoke-RestMethod $installerUrl -Headers $authHeaders | Invoke-Expression
}`,
                javascript: `// Fetch the PowerShell installer source (run it on a Windows box).
const r = await fetch('${baseUrl}/api/omp/install.ps1', {
  headers: { Authorization: 'Bearer ' + process.env.MODELSERVER_API_KEY }
});
console.log(await r.text());`
            },
            '/api/omp/extension/modelserver.ts': {
                curl: `# Raw TypeScript source for the bundled omp extension that registers this
# server as an OpenAI-compatible provider and proxies the skill catalog.
# Auth required.
curl -sk -H "Authorization: Bearer your_bearer_key" \\
  ${baseUrl}/api/omp/extension/modelserver.ts \\
  -o ~/.omp/agent/extensions/modelserver/modelserver.ts`,
                python: `import requests, os
H = {'Authorization': 'Bearer ' + os.environ['MODELSERVER_API_KEY']}
src = requests.get(f'${baseUrl}/api/omp/extension/modelserver.ts', headers=H, verify=False).text
print(src[:400])`,
                powershell: `$h = @{ Authorization = "Bearer $env:MODELSERVER_API_KEY" }
Invoke-WebRequest -Uri "${baseUrl}/api/omp/extension/modelserver.ts" -Headers $h \`
  -SkipCertificateCheck -OutFile "$HOME\\.omp\\agent\\extensions\\modelserver\\modelserver.ts"`,
                javascript: `const r = await fetch('${baseUrl}/api/omp/extension/modelserver.ts', {
  headers: { Authorization: 'Bearer ' + process.env.MODELSERVER_API_KEY }
});
const src = await r.text();
console.log(src.slice(0, 400));`
            },
            '/api/omp/extension/package.json': {
                curl: `# Manifest for the bundled omp extension (its "omp.extensions" entry is how
# omp finds modelserver.ts; no dependencies to install).
curl -sk -H "Authorization: Bearer your_bearer_key" \\
  ${baseUrl}/api/omp/extension/package.json`,
                python: `import requests, os
H = {'Authorization': 'Bearer ' + os.environ['MODELSERVER_API_KEY']}
print(requests.get(f'${baseUrl}/api/omp/extension/package.json', headers=H, verify=False).json())`,
                powershell: `$h = @{ Authorization = "Bearer $env:MODELSERVER_API_KEY" }
Invoke-RestMethod -Uri "${baseUrl}/api/omp/extension/package.json" -Headers $h -SkipCertificateCheck | ConvertTo-Json`,
                javascript: `const pkg = await fetch('${baseUrl}/api/omp/extension/package.json', {
  headers: { Authorization: 'Bearer ' + process.env.MODELSERVER_API_KEY }
}).then(r => r.json());
console.log(pkg.name, pkg.version);`
            },
            '/api/agent-permissions': {
                curl: `# GET — fetch the current global agent file-operation permissions.
curl -sk ${baseUrl}/api/agent-permissions \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# PUT — update the permissions. Send ALL six fields: any field omitted is reset to true.
curl -sk -X PUT ${baseUrl}/api/agent-permissions \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "allowFileRead": true,
    "allowFileWrite": false,
    "allowFileDelete": false,
    "allowToolExecution": true,
    "allowModelAccess": true,
    "allowCollaboration": true
  }'`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}
# GET
print(requests.get(f'${baseUrl}/api/agent-permissions', headers=H, verify=False).json())
# PUT
print(requests.put(f'${baseUrl}/api/agent-permissions', headers={**H, 'Content-Type': 'application/json'},
                   json={'allowFileRead': True, 'allowFileWrite': False, 'allowFileDelete': False, 'allowToolExecution': True, 'allowModelAccess': True, 'allowCollaboration': True}, verify=False).json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/agent-permissions" -Headers $h
Invoke-RestMethod -Uri "${baseUrl}/api/agent-permissions" -Method Put -Headers $h \`
  -ContentType 'application/json' \`
  -Body (@{ allowFileRead = $true; allowFileWrite = $false; allowFileDelete = $false; allowToolExecution = $true; allowModelAccess = $true; allowCollaboration = $true } | ConvertTo-Json)`,
                javascript: `const h = { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' };
fetch('${baseUrl}/api/agent-permissions', { headers: h }).then(r => r.json()).then(console.log);
fetch('${baseUrl}/api/agent-permissions', {
  method: 'PUT',
  headers: { ...h, 'Content-Type': 'application/json' },
  body: JSON.stringify({ allowFileRead: true, allowFileWrite: false, allowFileDelete: false, allowToolExecution: true, allowModelAccess: true, allowCollaboration: true })
}).then(r => r.json()).then(console.log);`
            },
            '/api/agent/file/delete': {
                curl: `# Deletes a file. Requires \`agents\` permission AND global allowFileDelete.
curl -sk -X POST ${baseUrl}/api/agent/file/delete \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "filePath": "/models/.modelserver/agents/sandbox/temp.txt" }'`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret', 'Content-Type': 'application/json'}
r = requests.post(f'${baseUrl}/api/agent/file/delete', headers=H,
                  json={'filePath': '/models/.modelserver/agents/sandbox/temp.txt'}, verify=False)
print(r.json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/agent/file/delete" -Method Post -Headers $h \`
  -ContentType 'application/json' -Body (@{ filePath = '/models/.modelserver/agents/sandbox/temp.txt' } | ConvertTo-Json)`,
                javascript: `fetch('${baseUrl}/api/agent/file/delete', {
  method: 'POST',
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret', 'Content-Type': 'application/json' },
  body: JSON.stringify({ filePath: '/models/.modelserver/agents/sandbox/temp.txt' })
}).then(r => r.json()).then(console.log);`
            },
            '/api/agents/skills/available': {
                curl: `# Lists every enabled skill (without source code) — used by agents to discover capabilities.
curl -sk ${baseUrl}/api/agents/skills/available \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests
r = requests.get(f'${baseUrl}/api/agents/skills/available',
                 headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}, verify=False)
for s in r.json(): print(s['name'], '-', s['description'])`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
(Invoke-RestMethod -Uri "${baseUrl}/api/agents/skills/available" -Headers $h) |
  ForEach-Object { "$($_.name) - $($_.description)" }`,
                javascript: `fetch('${baseUrl}/api/agents/skills/available', {
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' }
}).then(r => r.json()).then(skills => skills.forEach(s => console.log(s.name, '-', s.description)));`
            },
            '/api/agents/skills/discover': {
                curl: `# Filter the catalog by type or free-text query (matches name + description).
curl -sk "${baseUrl}/api/agents/skills/discover?type=python&query=file" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests
r = requests.get(f'${baseUrl}/api/agents/skills/discover',
                 params={'type': 'python', 'query': 'file'},
                 headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}, verify=False)
print(r.json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/agents/skills/discover?type=python&query=file" -Headers $h`,
                javascript: `const u = new URL('${baseUrl}/api/agents/skills/discover');
u.searchParams.set('type', 'python');
u.searchParams.set('query', 'file');
fetch(u, { headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' } })
  .then(r => r.json()).then(console.log);`
            },
            '/api/agents/skills/recommend': {
                curl: `# Keyword-rank skills against a free-text task description.
curl -sk -X POST ${baseUrl}/api/agents/skills/recommend \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "taskDescription": "summarize a pdf and email me the result" }'`,
                python: `import requests
r = requests.post(f'${baseUrl}/api/agents/skills/recommend',
                  headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret',
                           'Content-Type': 'application/json'},
                  json={'taskDescription': 'summarize a pdf and email me the result'}, verify=False)
print(r.json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/agents/skills/recommend" -Method Post -Headers $h \`
  -ContentType 'application/json' \`
  -Body (@{ taskDescription = 'summarize a pdf and email me the result' } | ConvertTo-Json)`,
                javascript: `fetch('${baseUrl}/api/agents/skills/recommend', {
  method: 'POST',
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret', 'Content-Type': 'application/json' },
  body: JSON.stringify({ taskDescription: 'summarize a pdf and email me the result' })
}).then(r => r.json()).then(console.log);`
            },
            '/api/markdown-skills': {
                curl: `# GET — list markdown "how-to" skills the chat model can load via load_skill.
curl -sk ${baseUrl}/api/markdown-skills \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# POST — create a new markdown skill.
curl -sk -X POST ${baseUrl}/api/markdown-skills \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "research-github-repo",
    "description": "Step-by-step guide to research a GitHub repository.",
    "triggers": ["github", "repo research"],
    "body": "# Steps\\n1. Fetch README\\n2. ...",
    "enabled": true
  }'`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}
print(requests.get(f'${baseUrl}/api/markdown-skills', headers=H, verify=False).json())
print(requests.post(f'${baseUrl}/api/markdown-skills',
    headers={**H, 'Content-Type': 'application/json'},
    json={'name': 'research-github-repo',
          'description': 'Step-by-step guide to research a GitHub repository.',
          'triggers': ['github', 'repo research'],
          'body': '# Steps\\n1. Fetch README\\n2. ...',
          'enabled': True}, verify=False).json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills" -Headers $h
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills" -Method Post -Headers $h \`
  -ContentType 'application/json' \`
  -Body (@{ name='research-github-repo'; description='Guide.'; triggers=@('github'); body='# Steps'; enabled=$true } | ConvertTo-Json)`,
                javascript: `const h = { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' };
fetch('${baseUrl}/api/markdown-skills', { headers: h }).then(r => r.json()).then(console.log);
fetch('${baseUrl}/api/markdown-skills', {
  method: 'POST',
  headers: { ...h, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'research-github-repo',
    description: 'Step-by-step guide to research a GitHub repository.',
    triggers: ['github', 'repo research'],
    body: '# Steps\\n1. Fetch README\\n2. ...',
    enabled: true
  })
}).then(r => r.json()).then(console.log);`
            },
            '/api/markdown-skills/:id': {
                curl: `# GET, PUT, and DELETE a single markdown skill by id.
curl -sk ${baseUrl}/api/markdown-skills/SKILL_ID \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"

curl -sk -X PUT ${baseUrl}/api/markdown-skills/SKILL_ID \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "enabled": false }'

curl -sk -X DELETE ${baseUrl}/api/markdown-skills/SKILL_ID \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}
sid = 'SKILL_ID'
print(requests.get(f'${baseUrl}/api/markdown-skills/{sid}', headers=H, verify=False).json())
print(requests.put(f'${baseUrl}/api/markdown-skills/{sid}',
    headers={**H, 'Content-Type': 'application/json'},
    json={'enabled': False}, verify=False).json())
print(requests.delete(f'${baseUrl}/api/markdown-skills/{sid}', headers=H, verify=False).json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
$sid = 'SKILL_ID'
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills/$sid" -Headers $h
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills/$sid" -Method Put -Headers $h \`
  -ContentType 'application/json' -Body (@{ enabled = $false } | ConvertTo-Json)
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills/$sid" -Method Delete -Headers $h`,
                javascript: `const h = { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' };
const id = 'SKILL_ID';
fetch(\`${baseUrl}/api/markdown-skills/\${id}\`, { headers: h }).then(r => r.json()).then(console.log);
fetch(\`${baseUrl}/api/markdown-skills/\${id}\`, {
  method: 'PUT', headers: { ...h, 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: false })
}).then(r => r.json()).then(console.log);
fetch(\`${baseUrl}/api/markdown-skills/\${id}\`, { method: 'DELETE', headers: h })
  .then(r => r.json()).then(console.log);`
            },
            '/api/sandbox/run-code': {
                curl: `# Run a Python snippet in a sandboxed container (no network, 30s default, 256m RAM).
# Files saved to /artifacts/ become downloadable via /api/tool-artifacts/:runId/:filename.
curl -sk -X POST ${baseUrl}/api/sandbox/run-code \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "language": "python",
    "code": "import statistics\\nprint(statistics.mean([1,2,3,4,5]))",
    "timeoutMs": 30000
  }'`,
                python: `import requests
r = requests.post(f'${baseUrl}/api/sandbox/run-code',
    headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret',
             'Content-Type': 'application/json'},
    json={'language': 'python',
          'code': 'import statistics\\nprint(statistics.mean([1,2,3,4,5]))',
          'timeoutMs': 30000},
    verify=False)
res = r.json()
print('stdout:', res.get('stdout')); print('artifacts:', res.get('artifacts'))`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
$body = @{ language='python'; code="print(2+2)"; timeoutMs=30000 } | ConvertTo-Json
$r = Invoke-RestMethod -Uri "${baseUrl}/api/sandbox/run-code" -Method Post -Headers $h \`
       -ContentType 'application/json' -Body $body
$r.stdout`,
                javascript: `fetch('${baseUrl}/api/sandbox/run-code', {
  method: 'POST',
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret', 'Content-Type': 'application/json' },
  body: JSON.stringify({
    language: 'python',
    code: 'import statistics\\nprint(statistics.mean([1,2,3,4,5]))',
    timeoutMs: 30000
  })
}).then(r => r.json()).then(({ stdout, artifacts }) => console.log({ stdout, artifacts }));`
            },
            '/api/tool-artifacts/:runId/:filename': {
                curl: `# Download a file produced by a sandboxed tool/skill run.
# runId is the crypto-random hex id returned in the tool result; filename is path-validated.
curl -sk ${baseUrl}/api/tool-artifacts/RUN_ID_HEX/frame.png \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -o frame.png`,
                python: `import requests
runId = 'RUN_ID_HEX'; name = 'frame.png'
r = requests.get(f'${baseUrl}/api/tool-artifacts/{runId}/{name}',
                 headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'},
                 verify=False)
open(name, 'wb').write(r.content)`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-WebRequest -Uri "${baseUrl}/api/tool-artifacts/RUN_ID_HEX/frame.png" -Headers $h -OutFile frame.png`,
                javascript: `const runId = 'RUN_ID_HEX', name = 'frame.png';
fetch(\`${baseUrl}/api/tool-artifacts/\${runId}/\${name}\`, {
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' }
}).then(r => r.blob()).then(b => console.log('size:', b.size));`
            },
            '/api/system/tools-catalog': {
                curl: `# Lists every tool the chat model sees (native tools + per-user enabled skills).
curl -sk ${baseUrl}/api/system/tools-catalog \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests
r = requests.get(f'${baseUrl}/api/system/tools-catalog',
                 headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'},
                 verify=False)
print(r.json())  # { count, staticCount, tools: [...] }`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/system/tools-catalog" -Headers $h | Format-List`,
                javascript: `fetch('${baseUrl}/api/system/tools-catalog', {
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' }
}).then(r => r.json()).then(console.log);`
            },
            '/api/system/egress-proxy': {
                curl: `# Admin-only: stats for the sandbox network egress allowlist.
curl -sk ${baseUrl}/api/system/egress-proxy \\
  -H "X-API-Key: your_admin_api_key" \\
  -H "X-API-Secret: your_admin_api_secret"`,
                python: `import requests
r = requests.get(f'${baseUrl}/api/system/egress-proxy',
                 headers={'X-API-Key': 'your_admin_api_key', 'X-API-Secret': 'your_admin_api_secret'},
                 verify=False)
print(r.json())  # grant counts, rejection reasons, listening state`,
                powershell: `$h = @{ 'X-API-Key' = 'your_admin_api_key'; 'X-API-Secret' = 'your_admin_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/system/egress-proxy" -Headers $h`,
                javascript: `fetch('${baseUrl}/api/system/egress-proxy', {
  headers: { 'X-API-Key': 'your_admin_api_key', 'X-API-Secret': 'your_admin_api_secret' }
}).then(r => r.json()).then(console.log);`
            },
            '/api/docs': {
                curl: `# Look up reference docs from DevDocs.io. Requires \`query\` permission.
# Without ?query, returns the index for the library.
curl -sk "${baseUrl}/api/docs?library=python" \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"

# With ?query, returns matching entries.
curl -sk "${baseUrl}/api/docs?library=javascript&query=Array.prototype.map" \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}
print(requests.get(f'${baseUrl}/api/docs',
                   params={'library': 'python'}, headers=H, verify=False).json())
print(requests.get(f'${baseUrl}/api/docs',
                   params={'library': 'javascript', 'query': 'Array.prototype.map'},
                   headers=H, verify=False).json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/docs?library=python" -Headers $h
Invoke-RestMethod -Uri "${baseUrl}/api/docs?library=javascript&query=Array.prototype.map" -Headers $h`,
                javascript: `const h = { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' };
fetch(\`${baseUrl}/api/docs?library=python\`, { headers: h }).then(r => r.json()).then(console.log);
fetch(\`${baseUrl}/api/docs?library=javascript&query=Array.prototype.map\`, { headers: h })
  .then(r => r.json()).then(console.log);`
            },
            '/v1/chat/completions': {
                curl: `# OpenAI-compatible API. \`model\` picks the loaded model:
#   - an id from GET /v1/models (a near-miss like "qwen3.8" resolves to the
#     ONE model it names, case-insensitive);
#   - "auto" (or no model) = the POOL: each request runs on whichever loaded
#     model has a free slot, so parallel agents spread across every model.
# Honors client-supplied tools, tool_choice, stream. The server does NOT inject
# its own tool catalog or run the tool loop here (use /api/chat/stream for that).
# Requires the \`query\` permission.
curl -sk -X POST ${baseUrl}/v1/chat/completions \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "auto",
    "messages": [{ "role": "user", "content": "Hello!" }],
    "stream": false
  }'

# Models with per-model concurrency (max_concurrency / capacity.slots /
# meta.total_slots) plus the "auto" pool entry when 2+ models are loaded:
curl -sk ${baseUrl}/v1/models \\
  -H "Authorization: Bearer your_bearer_token"

# Live slots per model — how many agents can run at once right now:
curl -sk ${baseUrl}/v1/capacity \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `from concurrent.futures import ThreadPoolExecutor
from openai import OpenAI
import httpx

# The OpenAI SDK works directly against the server (self-signed cert).
client = OpenAI(
    base_url='${baseUrl}/v1',
    api_key='your_bearer_token',  # sent as Authorization: Bearer
    http_client=httpx.Client(verify=False),
)

# How many agents can run in parallel across every loaded model?
cap = client.get('/capacity', cast_to=object)
print('total slots:', cap['total_slots'], [(m['id'], m['slots']) for m in cap['models']])

# Parallel agents on the "auto" pool: each request lands on a free slot.
def agent(task):
    r = client.chat.completions.create(model='auto', messages=[{'role': 'user', 'content': task}])
    return r.model, r.choices[0].message.content

tasks = ['Summarize HTTP/3 in two lines', 'Name three sorting algorithms', 'What is a mutex?']
with ThreadPoolExecutor(max_workers=cap['total_slots']) as pool:
    for model, text in pool.map(agent, tasks):
        print(model, '->', text[:80])`,
                powershell: `$h = @{ 'Authorization' = 'Bearer your_bearer_token' }

# Slots per loaded model (how many requests can run at once)
Invoke-RestMethod -Uri "${baseUrl}/v1/capacity" -Headers $h | ConvertTo-Json -Depth 5

$body = @{
  model    = 'auto'   # free-slot pool; or an id from /v1/models
  messages = @(@{ role = 'user'; content = 'Hello!' })
  stream   = $false
} | ConvertTo-Json -Depth 5
Invoke-RestMethod -Uri "${baseUrl}/v1/chat/completions" -Method Post -Headers $h -ContentType 'application/json' -Body $body`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

// How many agents can run in parallel?
const cap = await fetch('${baseUrl}/v1/capacity', { headers }).then(r => r.json());
console.log('total slots:', cap.total_slots, cap.models.map(m => \`\${m.id}×\${m.slots}\`));

// Parallel agents on the "auto" pool — each lands on a free slot.
const ask = (content) => fetch('${baseUrl}/v1/chat/completions', {
  method: 'POST',
  headers,
  body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content }], stream: false })
}).then(r => r.json());

const replies = await Promise.all(['Summarize HTTP/3 in two lines', 'Name three sorting algorithms', 'What is a mutex?'].map(ask));
replies.forEach(r => console.log(r.model, '->', r.choices[0].message.content.slice(0, 80)));`
            },
            // ============================================================================
            // AUTOMATION & CHIPS
            // ============================================================================
            '/api/automations': {
                curl: `# List all workflow automations. Requires the \`automation\` permission.

# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/automations \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/automations \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Create a new automation (a { nodes, edges } DAG)
curl -k -X POST ${baseUrl}/api/automations \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Daily digest",
    "nodes": [
      { "id": "t1", "type": "trigger.schedule", "data": { "intervalMs": 86400000 } },
      { "id": "m1", "type": "model", "data": { "prompt": "Summarize the day." } }
    ],
    "edges": [{ "source": "t1", "target": "m1" }]
  }'`,
                python: `import requests

# List automations — Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/automations',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/automations',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)
automations = response.json()
print(f"Automations: {len(automations)}")

# Create an automation
response = requests.post(
    '${baseUrl}/api/automations',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'name': 'Daily digest',
        'nodes': [
            {'id': 't1', 'type': 'trigger.schedule', 'data': {'intervalMs': 86400000}},
            {'id': 'm1', 'type': 'model', 'data': {'prompt': 'Summarize the day.'}}
        ],
        'edges': [{'source': 't1', 'target': 'm1'}]
    },
    verify=False
)
print(f"Created automation: {response.json()['id']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token"; "Content-Type" = "application/json" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

# List automations
$automations = Invoke-RestMethod -Uri "${baseUrl}/api/automations" -Headers $headers
Write-Output "Automations: $($automations.Count)"

# Create an automation
$body = @{
    name  = "Daily digest"
    nodes = @(
        @{ id = "t1"; type = "trigger.schedule"; data = @{ intervalMs = 86400000 } },
        @{ id = "m1"; type = "model"; data = @{ prompt = "Summarize the day." } }
    )
    edges = @(@{ source = "t1"; target = "m1" })
} | ConvertTo-Json -Depth 6
$response = Invoke-RestMethod -Uri "${baseUrl}/api/automations" -Method Post -Headers $headers -Body $body
Write-Output "Created automation: $($response.id)"`,
                javascript: `// List automations — Bearer Token Authentication
fetch('${baseUrl}/api/automations', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(automations => console.log(\`Automations: \${automations.length}\`));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/automations', {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(automations => console.log(\`Automations: \${automations.length}\`));

// Create an automation
fetch('${baseUrl}/api/automations', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    name: 'Daily digest',
    nodes: [
      { id: 't1', type: 'trigger.schedule', data: { intervalMs: 86400000 } },
      { id: 'm1', type: 'model', data: { prompt: 'Summarize the day.' } }
    ],
    edges: [{ source: 't1', target: 'm1' }]
  })
})
.then(res => res.json())
.then(result => console.log('Created automation:', result.id));`
            },
            '/api/automations/:id/run-sync': {
                curl: `# Run an automation and get the final JSON result (non-SSE).
# Use /api/automations/:id/run for an SSE live-frame stream instead.
# Requires the \`automation\` permission.

# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/automations/your_automation_id/run-sync \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "input": { "text": "optional run input" } }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/automations/your_automation_id/run-sync \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "input": { "text": "optional run input" } }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/automations/your_automation_id/run-sync',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'input': {'text': 'optional run input'}},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/automations/your_automation_id/run-sync',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={'input': {'text': 'optional run input'}},
    verify=False
)
print(response.json())`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token"; "Content-Type" = "application/json" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{ input = @{ text = "optional run input" } } | ConvertTo-Json
$response = Invoke-RestMethod -Uri "${baseUrl}/api/automations/your_automation_id/run-sync" -Method Post -Headers $headers -Body $body
Write-Output $response`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/automations/your_automation_id/run-sync', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ input: { text: 'optional run input' } })
})
.then(res => res.json())
.then(result => console.log('Run result:', result));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/automations/your_automation_id/run-sync', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ input: { text: 'optional run input' } })
})
.then(res => res.json())
.then(result => console.log('Run result:', result));`
            },
            '/api/automations/build': {
                curl: `# Build a workflow from a natural-language prompt (LLM-drafted).
# Pass { "test": true } to run it once and auto-repair on failure.
# Requires the \`automation\` permission.

# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/automations/build \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Every morning fetch the top HN story and send it to Telegram",
    "test": true
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/automations/build \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Every morning fetch the top HN story and send it to Telegram"
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/automations/build',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'prompt': 'Every morning fetch the top HN story and send it to Telegram',
        'test': True
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/automations/build',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={'prompt': 'Every morning fetch the top HN story and send it to Telegram'},
    verify=False
)
workflow = response.json()
print(f"Built automation: {workflow['id']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token"; "Content-Type" = "application/json" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    prompt = "Every morning fetch the top HN story and send it to Telegram"
    test   = $true
} | ConvertTo-Json
$response = Invoke-RestMethod -Uri "${baseUrl}/api/automations/build" -Method Post -Headers $headers -Body $body
Write-Output "Built automation: $($response.id)"`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/automations/build', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    prompt: 'Every morning fetch the top HN story and send it to Telegram',
    test: true
  })
})
.then(res => res.json())
.then(workflow => console.log('Built automation:', workflow.id));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/automations/build', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    prompt: 'Every morning fetch the top HN story and send it to Telegram'
  })
})
.then(res => res.json())
.then(workflow => console.log('Built automation:', workflow.id));`
            },
            '/api/models/hf-cache': {
                curl: `# Bearer Token Authentication
# List HuggingFace cache contents (sglang downloads)
curl -k ${baseUrl}/api/models/hf-cache \\
  -H "Authorization: Bearer your_bearer_token"

# Delete one cached repo (dirName from the list response)
curl -k -X DELETE ${baseUrl}/api/models/hf-cache/models--Qwen--Qwen3-4B-Instruct-2507 \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
headers = {'Authorization': 'Bearer your_bearer_token'}

cache = requests.get('${baseUrl}/api/models/hf-cache', headers=headers, verify=False).json()
print(cache)

# Delete one cached repo (dirName from the list response)
requests.delete('${baseUrl}/api/models/hf-cache/models--Qwen--Qwen3-4B-Instruct-2507', headers=headers, verify=False)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$cache = Invoke-RestMethod -Uri "${baseUrl}/api/models/hf-cache" -Headers $headers
$cache | ConvertTo-Json -Depth 5

# Delete one cached repo
Invoke-RestMethod -Uri "${baseUrl}/api/models/hf-cache/models--Qwen--Qwen3-4B-Instruct-2507" -Method Delete -Headers $headers`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const cache = await fetch('${baseUrl}/api/models/hf-cache', { headers }).then(r => r.json());
console.log(cache);

// Delete one cached repo (dirName from the list response)
await fetch('${baseUrl}/api/models/hf-cache/models--Qwen--Qwen3-4B-Instruct-2507', { method: 'DELETE', headers });`
            },
            '/api/huggingface/repo-size/:owner/:repo': {
                curl: `# Bearer Token Authentication
# Total size of an HF repo — pre-download disk check
curl -k ${baseUrl}/api/huggingface/repo-size/Qwen/Qwen3-4B-Instruct-2507 \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/huggingface/repo-size/Qwen/Qwen3-4B-Instruct-2507',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
print(response.json())`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
Invoke-RestMethod -Uri "${baseUrl}/api/huggingface/repo-size/Qwen/Qwen3-4B-Instruct-2507" -Headers $headers`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const size = await fetch('${baseUrl}/api/huggingface/repo-size/Qwen/Qwen3-4B-Instruct-2507', { headers }).then(r => r.json());
console.log(size);`
            },
            '/api/system-settings': {
                curl: `# Bearer Token Authentication
# Admin only. Read server-wide settings
curl -k ${baseUrl}/api/system-settings \\
  -H "Authorization: Bearer your_bearer_token"

# Relax private-network SSRF blocking (cloud-metadata IPs stay blocked regardless)
curl -k -X PUT ${baseUrl}/api/system-settings \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "allowInternalNetwork": true }'`,
                python: `import requests

# Bearer Token Authentication (admin only)
headers = {'Authorization': 'Bearer your_bearer_token'}

settings = requests.get('${baseUrl}/api/system-settings', headers=headers, verify=False).json()

requests.put(
    '${baseUrl}/api/system-settings',
    headers={**headers, 'Content-Type': 'application/json'},
    json={'allowInternalNetwork': True},
    verify=False
)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$settings = Invoke-RestMethod -Uri "${baseUrl}/api/system-settings" -Headers $headers

$body = @{ allowInternalNetwork = $true } | ConvertTo-Json
Invoke-RestMethod -Uri "${baseUrl}/api/system-settings" -Method Put -Headers $headers -Body $body -ContentType "application/json"`,
                javascript: `// Bearer Token Authentication (admin only)
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const settings = await fetch('${baseUrl}/api/system-settings', { headers }).then(r => r.json());

await fetch('${baseUrl}/api/system-settings', {
  method: 'PUT',
  headers,
  body: JSON.stringify({ allowInternalNetwork: true })
});`
            },
            '/api/agent-workspaces': {
                curl: `# Bearer Token Authentication
# List sandbox workspaces (agents + webchat sessions; admins see all users')
curl -k ${baseUrl}/api/agent-workspaces \\
  -H "Authorization: Bearer your_bearer_token"

# Delete one workspace (owner + bucket from the list response)
curl -k -X DELETE ${baseUrl}/api/agent-workspaces/OWNER/BUCKET \\
  -H "Authorization: Bearer your_bearer_token"

# Clear ALL workspaces you can manage (admins: every user's)
curl -k -X DELETE ${baseUrl}/api/agent-workspaces \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
headers = {'Authorization': 'Bearer your_bearer_token'}

workspaces = requests.get('${baseUrl}/api/agent-workspaces', headers=headers, verify=False).json()
print(workspaces)

# Delete one workspace (owner + bucket from the list response)
requests.delete('${baseUrl}/api/agent-workspaces/OWNER/BUCKET', headers=headers, verify=False)

# Clear ALL workspaces you can manage (admins: every user's)
requests.delete('${baseUrl}/api/agent-workspaces', headers=headers, verify=False)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$workspaces = Invoke-RestMethod -Uri "${baseUrl}/api/agent-workspaces" -Headers $headers
$workspaces | ConvertTo-Json -Depth 5

# Delete one workspace
Invoke-RestMethod -Uri "${baseUrl}/api/agent-workspaces/OWNER/BUCKET" -Method Delete -Headers $headers

# Clear ALL workspaces you can manage (admins: every user's)
Invoke-RestMethod -Uri "${baseUrl}/api/agent-workspaces" -Method Delete -Headers $headers`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const workspaces = await fetch('${baseUrl}/api/agent-workspaces', { headers }).then(r => r.json());
console.log(workspaces);

// Delete one workspace (owner + bucket from the list response)
await fetch('${baseUrl}/api/agent-workspaces/OWNER/BUCKET', { method: 'DELETE', headers });

// Clear ALL workspaces you can manage (admins: every user's)
await fetch('${baseUrl}/api/agent-workspaces', { method: 'DELETE', headers });`
            },
            '/api/agent-workspaces/file': {
                curl: `# Bearer Token Authentication
# API-key / bearer callers only — reads and writes the caller's own agent workspace.
# Download a workspace file to the local machine
curl -k "${baseUrl}/api/agent-workspaces/file?path=artifacts/report.pdf" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -o report.pdf

# Upload a local file into the workspace (raw bytes, max 1GB)
curl -k -X POST "${baseUrl}/api/agent-workspaces/file?path=uploads/data.csv" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/octet-stream" \\
  --data-binary @data.csv`,
                python: `import requests

# Bearer Token Authentication (API-key / bearer callers only)
headers = {'Authorization': 'Bearer your_bearer_token'}

# Download a workspace file
r = requests.get('${baseUrl}/api/agent-workspaces/file', params={'path': 'artifacts/report.pdf'}, headers=headers, verify=False)
open('report.pdf', 'wb').write(r.content)

# Upload a local file into the workspace (raw bytes, max 1GB)
with open('data.csv', 'rb') as f:
    requests.post(
        '${baseUrl}/api/agent-workspaces/file?path=uploads/data.csv',
        headers={**headers, 'Content-Type': 'application/octet-stream'},
        data=f.read(),
        verify=False
    )`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
# Download a workspace file
Invoke-WebRequest -Uri "${baseUrl}/api/agent-workspaces/file?path=artifacts/report.pdf" -Headers $headers -OutFile report.pdf

# Upload a local file into the workspace (raw bytes, max 1GB)
Invoke-RestMethod -Uri "${baseUrl}/api/agent-workspaces/file?path=uploads/data.csv" -Method Post -Headers $headers -InFile data.csv -ContentType "application/octet-stream"`,
                javascript: `// Bearer Token Authentication (API-key / bearer callers only)
const headers = { 'Authorization': 'Bearer your_bearer_token' };

// Download a workspace file
const bytes = await fetch('${baseUrl}/api/agent-workspaces/file?path=artifacts/report.pdf', { headers })
  .then(r => r.arrayBuffer());

// Upload a file into the workspace (raw bytes, max 1GB)
await fetch('${baseUrl}/api/agent-workspaces/file?path=uploads/data.csv', {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/octet-stream' },
  body: fileBytes  // Buffer / Blob / ArrayBuffer
});`
            },
            '/api/automations/:id/run': {
                curl: `# Bearer Token Authentication
# Run a workflow with live SSE frames (node start/finish, edges, final output).
# Needs the "automation" permission. Use run-sync for a single JSON response.
curl -k -N -X POST ${baseUrl}/api/automations/AUTOMATION_ID/run \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "input": { "text": "optional input for the trigger" } }'`,
                python: `import requests, json

# Bearer Token Authentication — live SSE frames
response = requests.post(
    '${baseUrl}/api/automations/AUTOMATION_ID/run',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'input': {'text': 'optional input for the trigger'}},
    stream=True,
    verify=False
)
for line in response.iter_lines():
    if line.startswith(b'data: '):
        print(json.loads(line[6:]))`,
                powershell: `# PowerShell buffers SSE — prefer run-sync for scripting:
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$body = @{ input = @{ text = "optional input for the trigger" } } | ConvertTo-Json -Depth 3
Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/run-sync" -Method Post -Headers $headers -Body $body -ContentType "application/json"`,
                javascript: `// Bearer Token Authentication — live SSE frames
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const resp = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/run', {
  method: 'POST',
  headers,
  body: JSON.stringify({ input: { text: 'optional input for the trigger' } })
});
const reader = resp.body.getReader();
const decoder = new TextDecoder();
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  console.log(decoder.decode(value));  // "data: {...}" SSE frames
}`
            },
            '/api/automations/:id/edit': {
                curl: `# Bearer Token Authentication
# Edit a workflow with an LLM — returns { proposed, diff, summary, changelog, notes, noChange }.
# The model returns a short list of changes that are applied to the stored workflow,
# so untouched steps and saved credentials stay as they are.
# Optional: "base": {name, nodes, edges} to edit an unsaved or previewed version,
# "test": true to run it and let the model fix problems first.
# Preview only: nothing is saved until you PUT the proposed graph back.
curl -k -X POST ${baseUrl}/api/automations/AUTOMATION_ID/edit \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "prompt": "Also send the summary to Slack when new items are found" }'`,
                python: `import requests

# Bearer Token Authentication — preview only (save by PUTting the proposed graph)
response = requests.post(
    '${baseUrl}/api/automations/AUTOMATION_ID/edit',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'prompt': 'Also send the summary to Slack when new items are found'},
    verify=False
)
result = response.json()
print(result['summary'])
print(result['diff'])`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$body = @{ prompt = "Also send the summary to Slack when new items are found" } | ConvertTo-Json

$resp = Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/edit" -Method Post -Headers $headers -Body $body -ContentType "application/json"
$resp.summary
$resp.diff | ConvertTo-Json -Depth 10`,
                javascript: `// Bearer Token Authentication — preview only (save by PUTting the proposed graph)
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const resp = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/edit', {
  method: 'POST',
  headers,
  body: JSON.stringify({ prompt: 'Also send the summary to Slack when new items are found' })
}).then(r => r.json());
console.log(resp.summary, resp.diff);`
            },
            '/api/automations/:id/test': {
                curl: `# Bearer Token Authentication
# Test-run a saved automation; the LLM repairs non-config failures.
# Returns a structured testReport; a repair is saved unless you pass "apply": false.
curl -k -X POST ${baseUrl}/api/automations/AUTOMATION_ID/test \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "apply": false }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/automations/AUTOMATION_ID/test',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'apply': False},
    verify=False
)
report = response.json().get('testReport', response.json())
print(report)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$body = @{ apply = $false } | ConvertTo-Json

$resp = Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/test" -Method Post -Headers $headers -Body $body -ContentType "application/json"
$resp | ConvertTo-Json -Depth 10`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const resp = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/test', {
  method: 'POST',
  headers,
  body: JSON.stringify({ apply: false })
}).then(r => r.json());
console.log(resp.testReport || resp);`
            },
            '/api/automations/:id/runs': {
                curl: `# Bearer Token Authentication
# Run history for one automation (newest first)
curl -k ${baseUrl}/api/automations/AUTOMATION_ID/runs \\
  -H "Authorization: Bearer your_bearer_token"

# One run with per-node outputs
curl -k ${baseUrl}/api/automations/runs/RUN_ID \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
headers = {'Authorization': 'Bearer your_bearer_token'}

runs = requests.get('${baseUrl}/api/automations/AUTOMATION_ID/runs', headers=headers, verify=False).json()

# One run with per-node outputs
run = requests.get('${baseUrl}/api/automations/runs/RUN_ID', headers=headers, verify=False).json()
print(run)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$runs = Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/runs" -Headers $headers
$runs | ConvertTo-Json -Depth 5

# One run with per-node outputs
Invoke-RestMethod -Uri "${baseUrl}/api/automations/runs/RUN_ID" -Headers $headers | ConvertTo-Json -Depth 10`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const runs = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/runs', { headers }).then(r => r.json());

// One run with per-node outputs
const run = await fetch('${baseUrl}/api/automations/runs/RUN_ID', { headers }).then(r => r.json());
console.log(run);`
            },
            '/api/automations/:id/webhook-token': {
                curl: `# Bearer Token Authentication
# Mint (or rotate) the public webhook token for an automation.
# Send the returned token as X-Webhook-Token to POST ${baseUrl}/api/automations/webhook
curl -k -X POST ${baseUrl}/api/automations/AUTOMATION_ID/webhook-token \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/automations/AUTOMATION_ID/webhook-token',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
print(response.json())  # { token, url, header, legacyUrl }`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/webhook-token" -Method Post -Headers $headers`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const resp = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/webhook-token', {
  method: 'POST',
  headers
}).then(r => r.json());
console.log(resp);  // { token, url, header, legacyUrl }`
            },
            '/api/automations/webhook/:token': {
                curl: `# Public endpoint — no auth header. The token (minted via
# POST /api/automations/:id/webhook-token) gates access; the workflow
# runs as its owner; the trigger input is { body, query, receivedAt }
# (read fields as {{input.body.<field>}}). Needs an enabled workflow with a
# trigger.webhook node. Returns 202. Senders that cannot set headers may use
# POST /api/automations/webhook/WEBHOOK_TOKEN (the token then shows up in logs).
curl -k -X POST ${baseUrl}/api/automations/webhook \\
  -H "X-Webhook-Token: WEBHOOK_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{ "event": "deploy-finished", "status": "ok" }'`,
                python: `import requests

# Public endpoint — no auth header; the token gates access
requests.post(
    '${baseUrl}/api/automations/webhook',
    headers={'X-Webhook-Token': 'WEBHOOK_TOKEN'},
    json={'event': 'deploy-finished', 'status': 'ok'},
    verify=False
)  # 202 Accepted — runs in the background`,
                powershell: `# Public endpoint — no auth header; the token gates access
$body = @{ event = "deploy-finished"; status = "ok" } | ConvertTo-Json
Invoke-RestMethod -Uri "${baseUrl}/api/automations/webhook" -Method Post -Headers @{ "X-Webhook-Token" = "WEBHOOK_TOKEN" } -Body $body -ContentType "application/json"`,
                javascript: `// Public endpoint — no auth header; the token gates access
await fetch('${baseUrl}/api/automations/webhook', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Webhook-Token': 'WEBHOOK_TOKEN' },
  body: JSON.stringify({ event: 'deploy-finished', status: 'ok' })
});  // 202 Accepted — runs in the background`
            },
            '/api/chips/build': {
                curl: `# Bearer Token Authentication
# Draft a custom node-setting chip from a plain-language prompt (LLM-assisted)
curl -k -X POST ${baseUrl}/api/chips/build \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "prompt": "A chip that limits results to the last 24 hours" }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/chips/build',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'prompt': 'A chip that limits results to the last 24 hours'},
    verify=False
)
print(response.json())`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$body = @{ prompt = "A chip that limits results to the last 24 hours" } | ConvertTo-Json

Invoke-RestMethod -Uri "${baseUrl}/api/chips/build" -Method Post -Headers $headers -Body $body -ContentType "application/json"`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const chip = await fetch('${baseUrl}/api/chips/build', {
  method: 'POST',
  headers,
  body: JSON.stringify({ prompt: 'A chip that limits results to the last 24 hours' })
}).then(r => r.json());
console.log(chip);`
            }
        };

        // ── Generic snippet generator ───────────────────────────────────────
        // Every endpoint in the picker must produce runnable code. Endpoints
        // without a hand-written example above are described here as
        // {method, path, body} and rendered in all four languages. Snippets
        // emit Bearer auth only — the auth filter below rewrites them for
        // API Key + Secret, so there is no second block to keep in sync.
        const GENERIC_SPECS = {
            // Agents
            '/api/agents/create':               { method: 'POST',   path: '/api/agents', body: { name: 'My Agent', description: 'What this agent does', modelName: 'loaded-model-name', systemPrompt: 'You are a helpful agent.', skills: ['grep_code'] } },
            '/api/agents/:id':                  { method: 'GET',    path: '/api/agents/agent_id' },
            '/api/agents/:id/update':           { method: 'PUT',    path: '/api/agents/agent_id', body: { name: 'Renamed Agent', skills: ['grep_code', 'read_file'] } },
            '/api/agents/:id/delete':           { method: 'DELETE', path: '/api/agents/agent_id' },
            '/api/agents/:id/regenerate-key':   { method: 'POST',   path: '/api/agents/agent_id/regenerate-key', note: 'Returns { apiKey } — a new agent key; the old one stops working immediately' },
            // API keys (admin)
            '/api/api-keys/create':             { method: 'POST',   path: '/api/api-keys', body: { name: 'omp terminal agent', permissions: ['query', 'agents'], bearerOnly: true }, note: 'bearerOnly:true is required for omp and any Authorization: Bearer caller' },
            '/api/api-keys/:id':                { method: 'PUT',    path: '/api/api-keys/key_id', body: { name: 'Renamed key', permissions: ['query'] } },
            '/api/api-keys/:id/delete':         { method: 'DELETE', path: '/api/api-keys/key_id' },
            '/api/api-keys/:id/revoke':         { method: 'POST',   path: '/api/api-keys/key_id/revoke' },
            '/api/api-keys/:id/stats':          { method: 'GET',    path: '/api/api-keys/key_id/stats' },
            '/api/api-keys/:id/clear-usage':    { method: 'POST',   path: '/api/api-keys/key_id/clear-usage' },
            // Skills
            '/api/skills/create':               { method: 'POST',   path: '/api/skills', body: { name: 'my_skill', type: 'function', description: 'What it does', parameters: { text: 'string' }, code: 'def execute(params):\n    return {"ok": True}' } },
            '/api/skills/:id':                  { method: 'GET',    path: '/api/skills/skill_id' },
            '/api/skills/:id/update':           { method: 'PUT',    path: '/api/skills/skill_id', body: { description: 'Updated description', enabled: true } },
            '/api/skills/:id/delete':           { method: 'DELETE', path: '/api/skills/skill_id' },
            '/api/markdown-skills/create':      { method: 'POST',   path: '/api/markdown-skills', body: { name: 'incident-runbook', description: 'Steps for handling an incident', body: '# Runbook\n\nSteps the model should follow.' } },
            '/api/markdown-skills/:id/update':  { method: 'PUT',    path: '/api/markdown-skills/skill_id', body: { body: '# Updated runbook' } },
            '/api/markdown-skills/:id/delete':  { method: 'DELETE', path: '/api/markdown-skills/skill_id' },
            // Tasks
            '/api/tasks/create':                { method: 'POST',   path: '/api/tasks', body: { agentId: 'agent_id', description: 'Summarize today activity', priority: 'medium' } },
            '/api/tasks/:id':                   { method: 'GET',    path: '/api/tasks/task_id' },
            '/api/tasks/:id/update':            { method: 'PUT',    path: '/api/tasks/task_id', body: { status: 'completed', result: 'Report sent' } },
            '/api/tasks/:id/delete':            { method: 'DELETE', path: '/api/tasks/task_id' },
            // Automations
            '/api/automations/:id':             { method: 'GET',    path: '/api/automations/workflow_id' },
            '/api/automations/:id/update':      { method: 'PUT',    path: '/api/automations/workflow_id', body: { name: 'Renamed workflow' }, note: 'Fields you send replace the stored ones — sending nodes/edges replaces the whole graph' },
            '/api/automations/:id/delete':      { method: 'DELETE', path: '/api/automations/workflow_id' },
            '/api/automations/:id/enable':      { method: 'POST',   path: '/api/automations/workflow_id/enable', body: { enabled: true } },
            '/api/automations/:id/archive':     { method: 'POST',   path: '/api/automations/workflow_id/archive', body: { archived: true } },
            '/api/automations/events':          { method: 'GET',    path: '/api/automations/events', note: 'SSE stream of live run frames for the calling user' },
            '/api/automations/runs/:runId':     { method: 'GET',    path: '/api/automations/runs/run_id', note: 'One run with per-node status, outputs and errors' },
            '/api/automations/runs/:runId/stop':{ method: 'POST',   path: '/api/automations/runs/run_id/stop', note: 'Aborts a run that is still executing' },
            '/api/automations/runs/:runId/artifacts/:name': { method: 'GET', path: '/api/automations/runs/run_id/artifacts/report.pdf', note: 'Raw bytes of a file the run produced' },
            // Node types + chips (automation palette)
            '/api/node-types/:id':              { method: 'GET',    path: '/api/node-types/type_id' },
            '/api/node-types/:id/update':       { method: 'PUT',    path: '/api/node-types/type_id', body: { name: 'Renamed node' } },
            '/api/node-types/:id/delete':       { method: 'DELETE', path: '/api/node-types/type_id' },
            '/api/node-types/builtin':          { method: 'GET',    path: '/api/node-types/builtin', note: 'The built-in palette (triggers, gates, tools, delivery)' },
            '/api/node-types/build':            { method: 'POST',   path: '/api/node-types/build', body: { prompt: 'A node that posts a message to Discord' } },
            '/api/chips/:id/update':            { method: 'PUT',    path: '/api/chips/chip_id', body: { label: 'Last 24 hours' } },
            '/api/chips/:id/delete':            { method: 'DELETE', path: '/api/chips/chip_id' },
            '/api/chips/kinds':                 { method: 'GET',    path: '/api/chips/kinds', note: 'Node kinds a chip can target (values for appliesTo)' },
            // Memory, models, workspaces, settings
            '/api/memories/create':             { method: 'POST',   path: '/api/memories', body: { theme: 'research', notes: 'Cite primary sources and give publication dates.' }, note: 'Set your guidance for one theme (security, data-analysis, media, documents, automation, coding, research, general). Max 1500 chars' },
            '/api/memories/:id/get':            { method: 'GET',    path: '/api/memories/memory_id', note: 'One theme memory: playbook, proven approach, lessons, avoid list, stats, recent tasks' },
            '/api/memories/recall':             { method: 'POST',   path: '/api/memories/recall', body: { text: 'Compare the latest Node.js and Deno releases' }, note: 'Preview what the model would be handed for this ask: the detected theme + its memory block (nothing is recorded)' },
            '/api/memories/stats': { method: 'GET',    path: '/api/memories/stats?range=30d', note: 'range: 24h | 7d | 30d | 90d | 1y (omit for all time). Returns counters, findings, impact, learningCurve, responseTime, weekly series and self-correction state' },
            '/api/memories/stats/stream': { method: 'GET',    path: '/api/memories/stats/stream', note: 'Server-Sent Events: one frame per recorded task, playbook rewrite, correction or self-correction step (keep the connection open)' },
            '/api/memories/episodes': { method: 'GET',    path: '/api/memories/episodes?theme=research&limit=50', note: 'Archived past tasks behind similar-task recall; theme is optional' },
            '/api/memories/self-correct': { method: 'POST',   path: '/api/memories/self-correct', note: 'Runs the self-correction check now. Returns { success, ran, ... } with what it changed, if anything' },
            '/api/models/hf-cache/:dirName':    { method: 'DELETE', path: '/api/models/hf-cache/models--owner--repo', note: 'Frees disk by deleting one cached Hugging Face repo' },
            '/api/agent-workspaces/:owner/:bucket': { method: 'DELETE', path: '/api/agent-workspaces/user_id/agent-key_id' },
            '/api/agent-workspaces/inventory':  { method: 'GET',    path: '/api/agent-workspaces/inventory', note: 'File inventory of the calling API key sandbox workspace' },
            '/api/system-settings/public':      { method: 'GET',    path: '/api/system-settings/public', note: 'Non-admin subset any signed-in user may read' },
            // Files, models, downloads
            '/api/agent/file/list':             { method: 'POST',   path: '/api/agent/file/list', body: { dirPath: '/models/.modelserver/agents/sandbox' }, note: 'Needs the agents permission and allowFileRead. Returns { path, files:[{name,isDirectory,isFile}] }. Allowed roots: /models, /data, the app directory, $HOME' },
            '/api/agent/file/move':             { method: 'POST',   path: '/api/agent/file/move', body: { sourcePath: '/models/.modelserver/agents/sandbox/old.txt', destPath: '/models/.modelserver/agents/sandbox/new.txt' }, note: 'Moves or renames a file. Needs the agents permission AND allowFileWrite. Use absolute paths' },
            '/api/huggingface/search':          { method: 'GET',    path: '/api/huggingface/search?query=llama%207b&format=gguf&sortBy=downloads', note: 'Params: query, format (gguf default; safetensors, awq, gptq, fp8, bnb, nvfp4, compressed-tensors, any), sortBy (downloads, likes, trending, newest, params, …), minSize / maxSize (billions of params), engine (any, ready, llamacpp, sglang, vllm, strata)' },
            '/api/huggingface/files/:owner/:repo': { method: 'GET', path: '/api/huggingface/files/owner/repo', note: 'The repo\'s .gguf files as [{ rfilename }]; sizes come from /api/huggingface/repo-size/:owner/:repo. A Strata repo returns its .strata builds as [{ rfilename, size, strata: { label, fit, recommended, totalBytes, files } }]; pulling one fetches every file in the set' },
            '/api/model-configs/:modelName':    { method: 'GET',    path: '/api/model-configs/model_name', note: 'Returns { modelName, config, exists } — settings sit under config (contextSize, nGpuLayers, …)' },
            '/api/model-configs/:modelName/update': { method: 'PUT', path: '/api/model-configs/model_name', body: { config: { contextSize: 8192, nGpuLayers: -1 } }, note: 'The body must be { config: {...} }; it REPLACES the stored config' },
            '/api/models/load-hf':              { method: 'POST',   path: '/api/models/load-hf', body: { repoId: 'Qwen/Qwen3-4B-Instruct-2507', maxModelLen: 32768, memFractionStatic: 0.88, gpuDevices: [0] }, note: 'Loads a Hugging Face repo — sglang by default; engine: "vllm" or "auto" (the engine router picks between sglang and vLLM). Settings are top-level fields: maxModelLen, memFractionStatic, tensorParallelSize, maxRunningRequests, chunkedPrefillSize, kvCacheDtype, schedulePolicy, cpuOffloadGb, gpuDevices, extraArgs' },
            '/api/downloads/:downloadId':       { method: 'DELETE', path: '/api/downloads/download_id', note: 'downloadId (a UUID) comes from GET /api/downloads; only an active download can be cancelled' },
            '/api/sglang/instances/:name/slots':{ method: 'GET',    path: '/api/sglang/instances/model_name/slots', note: 'Returns { max_sequences, note } — the configured concurrent-sequence limit. Needs the instances permission' },
            '/api/sglang/instances/:name/slots/clear': { method: 'POST', path: '/api/sglang/instances/model_name/slots/clear', note: 'sglang has no explicit KV-slot clearing: this only checks the instance answers (returns { message, note })' },
            '/api/system/reset':                { method: 'POST',   path: '/api/system/reset', body: { confirmation: 'RESET' }, note: 'DESTRUCTIVE: stops every instance AND deletes every downloaded model under /models. confirmation must be exactly "RESET"' },
            '/api/playwright/status':           { method: 'GET',    path: '/api/playwright/status', note: 'Returns { enabled, status, browserPool: { size, maxSize, inUse, available }, features }' },
            '/api/link-preview': { method: 'GET',    path: '/api/link-preview?url=https://example.com&wait=8000', note: '200 = a 640x400 JPEG (save the body), 202 = still rendering (ask again), 404 = the page could not be rendered' },
            '/api/browser-agent/shots/:runId/:file': { method: 'GET',    path: '/api/browser-agent/shots/run_id/step-1.jpg', note: 'A JPEG step screenshot from a browser_agent run; only the account that ran it can read it' },
            '/api/models/:name/load':           { method: 'POST',   path: '/api/models/model_name/load', body: { backend: 'llamacpp', contextSize: 32768, nGpuLayers: -1, flashAttention: true, cacheTypeK: 'q8_0', cacheTypeV: 'q8_0', parallelSlots: 2, specType: 'none', gpuDevices: [0, 1], compressMemory: false }, note: 'llama.cpp fields: contextSize, nGpuLayers, parallelSlots, flashAttention, cacheTypeK/V, ubatchSize, batchSize, repeatPenalty, specType (none | draft-mtp | draft-simple) + specDraftNMax, specNgram, splitMode (layer | tensor), backendSampling, gpuDevices, … backend: "auto" lets the engine router pick. For sglang send backend: "sglang" with maxModelLen / memFractionStatic / tensorParallelSize / maxRunningRequests. Returns { message, backend, containerId, port, containerName }' },
            '/api/system/optimal-settings':     { method: 'POST',   path: '/api/system/optimal-settings', body: { modelFileSize: 4000000000, backend: 'llamacpp', gpuDevices: [0] }, note: 'modelFileSize (bytes) is required; results are under settings (contextSize, nGpuLayers, …); omit backend for sglang settings' },
            '/api/tasks':                       { method: 'GET',    path: '/api/tasks', note: 'Agent tasks: [{ id, agentId, description, status, priority, … }]' },
            '/api/agent/file/read':             { method: 'POST',   path: '/api/agent/file/read', body: { filePath: '/data/notes.txt' }, note: 'Needs the agents permission and allowFileRead. Returns { content, path }. Allowed roots: /models, /data, the app directory, $HOME' },
            '/api/agent/file/write':            { method: 'POST',   path: '/api/agent/file/write', body: { filePath: '/data/notes.txt', content: 'Hello from the API' }, note: 'Needs the agents permission and allowFileWrite. Returns { message, path }' },
            // Conversations
            '/api/conversations/create':        { method: 'POST',   path: '/api/conversations', body: { title: 'Research notes' }, note: 'Conversations are stored per caller: an API key sees only the conversations created with that key' },
            '/api/conversations/:id/messages':  { method: 'POST',   path: '/api/conversations/conversation_id/messages', body: { messages: [{ role: 'user', content: 'Hello, how are you?' }, { role: 'assistant', content: 'Doing well — how can I help?' }] }, note: 'Saves (REPLACES) the full message list; returns { success, messageCount }' },
            // Skills + automation palette
            '/api/skills/:skillName/execute':   { method: 'POST',   path: '/api/skills/grep_code/execute', body: { pattern: 'TODO', directory: '/workspace' }, note: 'The body IS the skill\'s parameters (flat, not wrapped in "params"). Needs the agents permission' },
            '/api/chips':                       { method: 'POST',   path: '/api/chips', body: { label: 'Temperature', appliesTo: ['model'], field: 'temperature', type: 'number', default: 0.7 }, note: 'Needs the automation permission. GET the same path to list your chips' },
            '/api/node-types':                  { method: 'POST',   path: '/api/node-types', body: { name: 'My Connector', category: 'connector', baseType: 'tool', defaults: { tool: 'http_request' }, fields: ['args'] }, note: 'category: trigger | gate | connector. GET the same path to list node types' },
            '/v1/models':                       { method: 'GET',    path: '/v1/models', note: 'Every loaded model with context_window, max_concurrency and capacity { slots, busy, free }; with 2+ models an "auto" pool entry fans requests out over all of them' },
            '/v1/capacity':                     { method: 'GET',    path: '/v1/capacity', note: 'Parallel slots per loaded model: { total_slots, free_slots, pool_model: "auto", models: [{ id, slots, busy, free, context_window, tokens_per_second }] }' },
            '/v1/completions':                  { method: 'POST',   path: '/v1/completions', body: { model: 'auto', prompt: 'def fibonacci(n):', max_tokens: 128 }, note: 'OpenAI-compatible text completion (query scope); model accepts the same names as /v1/chat/completions' },
            // Chat capacity, parallel turns, continuation
            '/api/chat/capacity':               { method: 'GET',    path: '/api/chat/capacity', note: 'Per loaded model: slots, busy, free (+ running parallel turns)' },
            '/api/chat/continuation/:conversationId/delete': { method: 'DELETE', path: '/api/chat/continuation/conversation_id' },
            '/api/conversations/:id/turns':     { method: 'POST',   path: '/api/conversations/conversation_id/turns', body: { model: 'loaded-model-name', messages: [{ role: 'user', content: 'A second, unrelated question' }] }, note: 'Runs a second turn NOW on a free slot while the conversation streams (202 {jobId}); 409 {queued:true} when no slot is free or the message follows up on the reply in progress' },
            '/api/conversations/:id/turns/list':{ method: 'GET',    path: '/api/conversations/conversation_id/turns?live=1', note: 'Parallel turns of this conversation: status, content, tool chips (live=1 = in-progress text)' },
            '/api/conversations/:id/turns/:jobId': { method: 'DELETE', path: '/api/conversations/conversation_id/turns/job_id', note: 'Claim a finished parallel turn (or cancel a running one)' },
            // Two-model roles + logs
            '/api/model-roles':                 { method: 'GET',    path: '/api/model-roles', note: 'Server-default primary (fast) / secondary (strong) models + the running instances' },
            '/api/model-roles/update':          { method: 'PUT',    path: '/api/model-roles', body: { primary: 'fast-model-name', secondary: 'strong-model-name', mode: 'auto', firstPass: true, legwork: true, review: 'off', checkWorkers: false }, note: 'Admin only. mode: off | auto | always (all but easy turns); review: off | note | edit' },
            '/api/logs':                        { method: 'GET',    path: '/api/logs?since=0&limit=500', note: 'Process-log history kept server-side (what the Logs tab backfills); pass the last latestSeq as since' },
            // Downloads
            '/api/downloads/partial':           { method: 'GET',    path: '/api/downloads/partial', note: 'Models whose download was interrupted (a new pull of the same repo resumes it)' },
            '/api/models/:name/partial':        { method: 'DELETE', path: '/api/models/model_name/partial', note: 'Deletes an incomplete download; refused while it is downloading or loaded' },
            '/api/agent-workspaces/clear':      { method: 'DELETE', path: '/api/agent-workspaces', note: 'Deletes every workspace you may manage (admins: ALL users)' },
            '/api/automations/:id/runs/delete': { method: 'DELETE', path: '/api/automations/workflow_id/runs', note: 'Clears the run history of one automation' },
            // omp two-model pair
            '/api/omp/pair':                     { method: 'GET',    path: '/api/omp/pair', note: 'Whether the two-model pair is configured/active for omp, with the reason when it is not' },
            '/api/omp/summarize': { method: 'POST',   path: '/api/omp/summarize', body: { conversation: '[User]: ...\n[Assistant]: ...', mode: 'history', background: false }, note: 'Summarizes an agent conversation on the fast pair model (thinking off). mode: history | turn_prefix; previousSummary makes it an incremental update; background: true returns 409 when no spare model is free' },
            '/api/engines': { method: 'GET',    path: '/api/engines', note: 'Every engine (llama.cpp, SGLang, vLLM, Strata) with installed version, latest upstream version, running instances, plus this host\'s hardware profile' },
            '/api/engines/plan': { method: 'POST',   path: '/api/engines/plan', body: { modelName: 'Qwen3.8-27B-GGUF' }, note: 'Or { hfRepoId: "owner/repo" }. Returns the engines ranked for this model on this machine, with reasons (a measured >=15% faster engine wins)' },
            '/api/engines/instances': { method: 'GET',    path: '/api/engines/instances', note: 'Running Strata and vLLM instances (instances scope)' },
            '/api/engines/instances/:name': { method: 'DELETE', path: '/api/engines/instances/instance_name', note: 'Stops a Strata or vLLM instance (instances scope). llama.cpp / sglang instances use their own routes' },
            '/api/engines/strata/load': { method: 'POST',   path: '/api/engines/strata/load', body: { size: 'q2_0', context: 262144, parallel: 1, kv: 'q4_0' }, note: 'Starts a Strata model: size q2_0 / ud_q2_0 / abliterated_q2_0 / coder (Qwen3.8-Flash-Next) or qwen4_compact (Qwen4-35B-A3B, one GPU). Needs the Strata image (see GET /api/engines)' },
            '/api/engines/vllm/load': { method: 'POST',   path: '/api/engines/vllm/load', body: { repoId: 'Qwen/Qwen3-4B-Instruct-2507', maxModelLen: 16384, gpuMemoryUtilization: 0.9, tensorParallelSize: 1 }, note: 'Optional: gpuDevices, toolCallParser, reasoningParser. Needs the vLLM image' },
            '/api/engines/:id/install': { method: 'POST',   path: '/api/engines/vllm/install', note: 'Admin only. Pulls a published engine image (vllm, or strata on AVX2 hosts) in the background; returns 202' },
            '/api/engines/:id/enable': { method: 'PUT',    path: '/api/engines/vllm', body: { enabled: false }, note: 'Admin only. Off = update.sh, build.sh and Upgrade all leave the engine alone and the router never picks it; models can still be loaded on it by hand' },
            '/api/engines/:id/remove': { method: 'DELETE', path: '/api/engines/vllm?scope=old', note: 'Admin only. scope=old removes every image but the one in use; scope=all uninstalls the engine (refused while a model runs on it) and turns it off' },
            '/api/engines/upgrades': { method: 'GET',    path: '/api/engines/upgrades', note: 'Upgrade status of every engine: stage, progress, test verdict, rollback point, history' },
            '/api/engines/:id/releases': { method: 'GET',    path: '/api/engines/llamacpp/releases', note: 'The 12 most recent upstream releases with notes' },
            '/api/engines/:id/upgrade': { method: 'POST',   path: '/api/engines/llamacpp/upgrade', body: { version: 'v1.1.2', force: false }, note: 'Admin only. Builds or downloads the version, tests it against the current one and installs it only if it passes (force: true installs anyway). Strata: unload: true unloads the loaded model and loads it again afterwards' },
            '/api/engines/upgrade-all': { method: 'POST',   path: '/api/engines/upgrade-all', body: { force: true }, note: 'Admin only. Every installed engine that is on and has a newer release, one after the other' },
            '/api/engines/upgrade/cancel': { method: 'POST',   path: '/api/engines/upgrade/cancel', note: 'Admin only. Stops the running upgrade; the current version stays' },
            '/api/engines/:id/rollback': { method: 'POST',   path: '/api/engines/llamacpp/rollback', note: 'Admin only. Back to the version the last upgrade replaced' },
            '/api/instances/live-stats': { method: 'GET',    path: '/api/instances/live-stats', note: 'Per loaded model: decode / prompt tok/s (live while generating on llama.cpp), requests in flight, last request, cache reuse, draft acceptance, totals, uptime' },
            '/api/models/:name/ngram-table': { method: 'GET',    path: '/api/models/Qwen4-35B-A3B-GGUF/ngram-table?contextSize=196608', note: 'For models with an n-gram (PLE) table: its size and type, where auto would place it (VRAM / RAM / SSD) and the alternative table files' },
            '/api/system/web-route': { method: 'GET',    path: '/api/system/web-route', note: 'Admin only. Tor routing state: mode, Tor status and exit IP, sites sent to this host\'s IP (checkExit=1 re-checks the exit)' },
            '/api/system/web-route/clear': { method: 'POST',   path: '/api/system/web-route/clear', body: { site: 'example.com' }, note: 'Admin only. Forget that a site refuses Tor (omit site to clear all)' },
            '/api/omp/assistant/jobs':           { method: 'POST',   path: '/api/omp/assistant/jobs', body: { requests: [{ name: 'release notes', task: 'Find the latest Node.js LTS release and summarize its changes' }] }, note: 'Bearer key only; jobs run on the assistant model in the key sandbox' },
            '/api/omp/assistant/jobs/get':       { method: 'GET',    path: '/api/omp/assistant/jobs?wait=30000', note: 'Returns settled results once (peek=1 leaves them undelivered); wait = ms to wait for the first result' },
        };

        // PS 7+ ignores ServicePointManager entirely (needs -SkipCertificateCheck),
        // and on 5.1 a scriptblock validation callback runs on a thread with no
        // runspace and fails with "underlying connection was closed". So 7+
        // defaults -SkipCertificateCheck on, 5.1 installs a compiled policy.
        const psTrust = [
            '# Trust the server\'s self-signed certificate for this session',
            'if ($PSVersionTable.PSVersion.Major -ge 6) {',
            "    $PSDefaultParameterValues['Invoke-RestMethod:SkipCertificateCheck'] = $true",
            "    $PSDefaultParameterValues['Invoke-WebRequest:SkipCertificateCheck'] = $true",
            '} else {',
            '    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12',
            '    [Net.ServicePointManager]::ServerCertificateValidationCallback = $null',
            "    if (-not ('TrustAllCertsPolicy' -as [type])) { Add-Type 'using System.Net;using System.Security.Cryptography.X509Certificates;public class TrustAllCertsPolicy:ICertificatePolicy{public bool CheckValidationResult(ServicePoint servicePoint,X509Certificate certificate,WebRequest request,int problem){return true;}}' }",
            '    $prevCertPolicy = [Net.ServicePointManager]::CertificatePolicy',
            '    [Net.ServicePointManager]::CertificatePolicy = New-Object TrustAllCertsPolicy',
            '}',
        ].join('\n');
        const psRestore = [
            '# Restore normal certificate validation',
            'if ($PSVersionTable.PSVersion.Major -ge 6) {',
            "    $PSDefaultParameterValues.Remove('Invoke-RestMethod:SkipCertificateCheck')",
            "    $PSDefaultParameterValues.Remove('Invoke-WebRequest:SkipCertificateCheck')",
            '} else {',
            '    [Net.ServicePointManager]::CertificatePolicy = $prevCertPolicy',
            '}',
        ].join('\n');

        // Routes that accept ONLY a signed-in browser session: user management
        // checks req.user.role, which API keys never populate, and logout /
        // password change need a session to act on. Rendered as a login →
        // cookie flow; the CSRF check needs X-Requested-With on cookie POSTs.
        const SESSION_SPECS = {
            '/api/users':                       { method: 'GET',    path: '/api/users', note: 'Admin session only' },
            '/api/users/create':                { method: 'POST',   path: '/api/users', body: { username: 'analyst', email: 'analyst@example.com', password: 'a-strong-password', role: 'user' }, note: 'Admin session only. username, email and password (8+ chars) are required' },
            '/api/users/invite':                { method: 'POST',   path: '/api/users/invite', body: { email: 'analyst@example.com' }, note: 'Admin session only. Emails an invite link (needs SMTP configured)' },
            '/api/users/:id':                   { method: 'PUT',    path: '/api/users/user_id', body: { role: 'admin' }, note: 'Admin session only. Fields: email, role, disabled, allowedSkills' },
            '/api/users/:id/disable':           { method: 'PUT',    path: '/api/users/user_id/disable', note: 'Admin session only' },
            '/api/users/:id/enable':            { method: 'PUT',    path: '/api/users/user_id/enable', note: 'Admin session only' },
            '/api/users/:id/delete':            { method: 'DELETE', path: '/api/users/user_id', note: 'Admin session only' },
            '/api/users/:username/reset-password': { method: 'POST', path: '/api/users/analyst/reset-password', body: { newPassword: 'a-new-strong-password' }, note: 'Admin session only' },
            '/api/me/preferences':              { method: 'PUT',    path: '/api/me/preferences?app=webapp', body: { theme: 'dark' }, note: 'Session only — per-app UI preferences (app=webapp or chat); GET the same path to read them' },
            '/api/auth/logout':                 { method: 'POST',   path: '/api/auth/logout', note: 'Ends the browser session — API keys have no session to end' },
            '/api/auth/password':               { method: 'PUT',    path: '/api/auth/password', body: { currentPassword: 'your_password', newPassword: 'a-new-strong-password' }, note: 'Session only — API keys cannot change passwords. newPassword must be 8+ characters' },
        };

        const sessionSnippet = (spec, language) => {
            const url = `${baseUrl}${spec.path}`;
            const method = spec.method;
            const body = spec.body ? JSON.stringify(spec.body, null, 2) : null;
            const login = `${baseUrl}/api/auth/login`;
            if (language === 'curl') {
                const call = [`curl -k -b cookies.txt -X ${method} ${url} \\`, `  -H "X-Requested-With: XMLHttpRequest"`];
                if (body) { call[1] += ' \\'; call.push(`  -H "Content-Type: application/json" \\`, `  -d '${body}'`); }
                return `# ${spec.note}\n# 1) Sign in and keep the session cookie\ncurl -k -c cookies.txt -X POST ${login} \\\n  -H "Content-Type: application/json" \\\n  -d '{"username": "admin", "password": "your_password"}'\n\n# 2) Call the route with the cookie (X-Requested-With is required on cookie-authenticated writes)\n${call.join('\n')}`;
            }
            if (language === 'python') {
                const pyBody = body ? `, json=${body.replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None')}` : '';
                return `# ${spec.note}\nimport requests\n\ns = requests.Session()\ns.verify = False  # self-signed certificate\n\n# 1) Sign in — the session cookie is kept on the Session object\ns.post('${login}', json={'username': 'admin', 'password': 'your_password'}).raise_for_status()\n\n# 2) Call the route (X-Requested-With is required on cookie-authenticated writes)\ns.headers['X-Requested-With'] = 'XMLHttpRequest'\nresponse = s.${method.toLowerCase()}('${url}'${pyBody})\nprint(response.status_code, response.text[:500])`;
            }
            if (language === 'powershell') {
                const bodyPart = body ? `\n$body = @'\n${body}\n'@\n` : '';
                return `# ${spec.note}\n# 1) Sign in — -SessionVariable keeps the session cookie\n$login = @{ username = "admin"; password = "your_password" } | ConvertTo-Json\nInvoke-RestMethod -Uri "${login}" -Method Post -Body $login -ContentType "application/json" -SessionVariable ms | Out-Null\n${bodyPart}\n# 2) Call the route with the same session\n$response = Invoke-RestMethod -Uri "${url}" -Method ${method.charAt(0) + method.slice(1).toLowerCase()} -WebSession $ms -Headers @{ "X-Requested-With" = "XMLHttpRequest" }${body ? ' -Body $body -ContentType "application/json"' : ''}\n$response | ConvertTo-Json -Depth 5`;
            }
            return `// ${spec.note}\n// Run in the browser console of the web UI (${baseUrl}) while signed in —\n// the session cookie is sent automatically.\nfetch('${url}', {\n  method: '${method}',\n  credentials: 'include',\n  headers: {\n    'X-Requested-With': 'XMLHttpRequest'${body ? ",\n    'Content-Type': 'application/json'" : ''}\n  }${body ? `,\n  body: JSON.stringify(${body.split('\n').join('\n  ')})` : ''}\n})\n  .then(res => res.json())\n  .then(data => console.log(data))\n  .catch(err => console.error(err));`;
        };

        // requireAdmin routes: a session or an X-API-Key + X-API-Secret pair whose
        // key has the admin permission. Bearer tokens are never accepted there.
        const ADMIN_KEY_ENDPOINTS = new Set([
            '/api/api-keys', '/api/api-keys/create', '/api/api-keys/:id', '/api/api-keys/:id/revoke',
            '/api/api-keys/:id/delete', '/api/api-keys/:id/clear-usage', '/api/api-keys/:id/stats',
            '/api/system-settings', '/api/model-roles/update', '/api/system/reset',
            '/api/apps', '/api/apps/:name/start', '/api/apps/:name/stop', '/api/apps/:name/restart',
        ]);

        const genericSnippet = (spec, language) => {
            const url = `${baseUrl}${spec.path}`;
            const method = spec.method;
            const body = spec.body ? JSON.stringify(spec.body, null, 2) : null;
            const hash = spec.note ? `# ${spec.note}\n` : '';
            const slash = spec.note ? `// ${spec.note}\n` : '';

            if (language === 'curl') {
                const lines = [`curl -k -X ${method} ${baseUrl}${spec.path} \\`, `  -H "Authorization: Bearer your_bearer_token"`];
                if (body) {
                    lines[1] += ' \\';
                    lines.push(`  -H "Content-Type: application/json" \\`);
                    lines.push(`  -d '${body}'`);
                }
                return `${hash}${lines.join('\n')}`;
            }

            if (language === 'python') {
                const args = [`    '${url}'`, `    headers={\n        'Authorization': 'Bearer your_bearer_token'${body ? ",\n        'Content-Type': 'application/json'" : ''}\n    }`];
                if (body) args.push(`    json=${body.replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None').split('\n').join('\n    ')}`);
                args.push(`    verify=False  # For self-signed certificates`);
                return `${hash}import requests\n\nresponse = requests.${method.toLowerCase()}(\n${args.join(',\n')}\n)\n\nprint(response.status_code, response.text[:500])`;
            }

            if (language === 'powershell') {
                const head = `${hash}$headers = @{\n    "Authorization" = "Bearer your_bearer_token"${body ? '\n    "Content-Type" = "application/json"' : ''}\n}\n`;
                const bodyLine = body ? `\n$body = @'\n${body}\n'@\n` : '';
                const call = `\n$response = Invoke-RestMethod -Uri "${url}" -Method ${method.charAt(0) + method.slice(1).toLowerCase()} -Headers $headers${body ? ' -Body $body' : ''}\n$response | ConvertTo-Json -Depth 5`;
                return head + bodyLine + call;
            }

            // javascript
            const init = [`  method: '${method}'`, `  headers: {\n    'Authorization': 'Bearer your_bearer_token'${body ? ",\n    'Content-Type': 'application/json'" : ''}\n  }`];
            if (body) init.push(`  body: JSON.stringify(${body.split('\n').join('\n  ')})`);
            return `${slash}fetch('${url}', {\n${init.join(',\n')}\n})\n  .then(res => res.json())\n  .then(data => console.log(data))\n  .catch(err => console.error(err));`;
        };

        if (SESSION_SPECS[endpoint]) {
            const out = sessionSnippet(SESSION_SPECS[endpoint], lang);
            return lang === 'powershell' ? `${psTrust}\n\n${out}\n\n${psRestore}` : out;
        }
        const adminOnly = ADMIN_KEY_ENDPOINTS.has(endpoint);
        const authType = adminOnly ? 'apikey' : apiBuilderAuthType;

        const code = examples[endpoint]?.[lang]
            || (GENERIC_SPECS[endpoint] ? genericSnippet(GENERIC_SPECS[endpoint], lang) : null)
            || `// No specific example available for ${endpoint}
// Follow the pattern shown in similar endpoints with the appropriate HTTP method`;

        // Filter code based on selected auth type
        if (code && authType) {
            const lines = code.split('\n');
            const filteredLines = [];
            let skipUntilNextSection = false;

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const lowerLine = line.toLowerCase();

                // Detect auth section markers
                const isBearerMarker = lowerLine.includes('bearer token') && (lowerLine.includes('#') || lowerLine.includes('//'));
                const isApiKeyMarker = (lowerLine.includes('api key') || lowerLine.includes('apikey')) &&
                                       (lowerLine.includes('# or') || lowerLine.includes('// or'));

                if (authType === 'bearer') {
                    // Skip API Key sections (marked with "# OR API Key" or "// OR API Key")
                    if (isApiKeyMarker) {
                        skipUntilNextSection = true;
                        continue;
                    }
                    // Stop skipping when we hit a blank line followed by actual code (not headers)
                    if (skipUntilNextSection) {
                        if (line.trim() === '' && i + 1 < lines.length) {
                            const nextLine = lines[i + 1].toLowerCase().trim();
                            const isHeaderLine = nextLine.startsWith('"') || nextLine.startsWith("'") ||
                                                nextLine === '}' || nextLine.startsWith('$headers');
                            if (!isHeaderLine && nextLine !== '') {
                                skipUntilNextSection = false;
                            }
                        }
                        continue;
                    }
                    // Remove "# Bearer Token Authentication" comment since it's the only option now
                    if (isBearerMarker) {
                        continue;
                    }
                    filteredLines.push(line);
                } else {
                    // apikey auth - Skip Bearer sections and show API Key sections
                    if (isBearerMarker && !lowerLine.includes('or')) {
                        skipUntilNextSection = true;
                        continue;
                    }
                    if (isApiKeyMarker) {
                        skipUntilNextSection = false;
                        continue; // Skip the "# OR API Key" marker line itself
                    }
                    if (skipUntilNextSection) {
                        // Stop skipping when we hit actual code after headers
                        if (line.trim() === '' && i + 1 < lines.length) {
                            const nextLine = lines[i + 1].toLowerCase().trim();
                            const isHeaderLine = nextLine.startsWith('"') || nextLine.startsWith("'") ||
                                                nextLine === '}' || nextLine.startsWith('$headers') ||
                                                nextLine.startsWith('headers') || nextLine.startsWith('{');
                            if (!isHeaderLine && nextLine !== '' && !nextLine.includes('api key') && !nextLine.includes('bearer')) {
                                skipUntilNextSection = false;
                            }
                        }
                        continue;
                    }
                    filteredLines.push(line);
                }
            }

            // Clean up leading/trailing blank lines
            let result = filteredLines.join('\n');
            result = result.replace(/^\n+/, '').replace(/\n+$/, '');

            // Post-processing pass: replace any remaining Bearer auth with API Key auth
            // This handles endpoints that only have Bearer auth (no "# OR API Key" section)
            if (authType === 'apikey') {
                // PowerShell: "Authorization" = "Bearer ..." → X-API-Key + X-API-Secret
                result = result.replace(
                    /^(\s*)"Authorization"\s*=\s*"Bearer\s+[^"]*"/gm,
                    '$1"X-API-Key" = "your_api_key"\n$1"X-API-Secret" = "your_api_secret"'
                );
                // Python/JS single quotes: 'Authorization': 'Bearer ...' → X-API-Key + X-API-Secret
                result = result.replace(
                    /^(\s*)'Authorization':\s*'Bearer\s+[^']*',?/gm,
                    "$1'X-API-Key': 'your_api_key',\n$1'X-API-Secret': 'your_api_secret',"
                );
                // Python/JS double quotes: "Authorization": "Bearer ..." (in fetch headers)
                result = result.replace(
                    /^(\s*)"Authorization":\s*"Bearer\s+[^"]*",?/gm,
                    '$1"X-API-Key": "your_api_key",\n$1"X-API-Secret": "your_api_secret",'
                );
                // curl: -H "Authorization: Bearer ..." → -H "X-API-Key: ..." + -H "X-API-Secret: ..."
                result = result.replace(
                    /^(\s*)-H\s*"Authorization:\s*Bearer\s+[^"]*"\s*\\?/gm,
                    '$1-H "X-API-Key: your_api_key" \\\n$1-H "X-API-Secret: your_api_secret" \\'
                );
                // Inline header forms the line-anchored rules above miss:
                // headers={'Authorization': 'Bearer …'}, @{ 'Authorization' = 'Bearer …'; … },
                // and a curl -H in the middle of a line.
                result = result.replace(
                    /(['"])Authorization\1(\s*[:=]\s*)(['"])Bearer [^'"]*\3/g,
                    (m, q, sep, q2) => `${q}X-API-Key${q}${sep}${q2}your_api_key${q2}${sep.includes('=') ? ';' : ','} ${q}X-API-Secret${q}${sep}${q2}your_api_secret${q2}`
                );
                result = result.replace(/-H "Authorization: Bearer [^"]*"/g, '-H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"');
                // Remove leftover "# Bearer Token Authentication" comments
                result = result.replace(/^[ \t]*#\s*Bearer Token Authentication\s*\n?/gm, '');
                result = result.replace(/^[ \t]*\/\/\s*Bearer Token Authentication\s*\n?/gm, '');
            }

            // PowerShell: Add SSL certificate bypass for self-signed certs
            if (apiBuilderLang === 'powershell') {
                result = psTrust + '\n\n' + result + '\n\n' + psRestore;
            }

            if (authType === 'bearer' && !adminOnly) {
                result = result.replace(
                    /(['"])X-API-Key\1(\s*[:=]\s*)(['"])your_api_key\3\s*[,;]?\s*(['"])X-API-Secret\4\s*[:=]\s*(['"])your_api_secret\5/g,
                    (m, q, sep, q2) => `${q}Authorization${q}${sep}${q2}Bearer your_bearer_token${q2}`
                );
                result = result.replace(/-H "X-API-Key: your_api_key"(\s*\\?\s*)-H "X-API-Secret: your_api_secret"/g, '-H "Authorization: Bearer your_bearer_token"');
            }

            if (adminOnly) {
                const hdr = apiBuilderLang === 'javascript' ? '//' : '#';
                result = `${hdr} Admin only: needs an API key + secret whose key has the admin permission\n${hdr} (or a signed-in admin session). Bearer tokens are not accepted on this route.\n` + result;
            }

            return result;
        }

        return code;
    };

    // Tab reordering handlers with drag and drop
    const [draggedTab, setDraggedTab] = useState(null);

    // Admin-only tab IDs (API Keys = 3, Apps = 6)
    const adminOnlyTabIds = [3, 6];

    const handleDragStart = (e, index) => {
        setDraggedTab(index);
        e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (e, index) => {
        e.preventDefault();
        if (draggedTab === null || draggedTab === index) return;

        // For non-admin users, we need to work with visibleTabOrder indices
        // but update the full tabOrder state
        const currentVisibleOrder = user?.role === 'admin'
            ? tabOrder
            : tabOrder.filter(tabId => !adminOnlyTabIds.includes(tabId));

        const draggedTabId = currentVisibleOrder[draggedTab];
        const targetTabId = currentVisibleOrder[index];

        // Remember which panel is currently open (by tab ID, not index) so the
        // active selection follows its tab as the order shuffles instead of the
        // visible content jumping to whatever now sits at the old index.
        const activeTabId = currentVisibleOrder[activeTab];

        // Find positions in the full tabOrder
        const draggedFullIndex = tabOrder.indexOf(draggedTabId);
        const targetFullIndex = tabOrder.indexOf(targetTabId);

        const newOrder = [...tabOrder];
        newOrder.splice(draggedFullIndex, 1);
        newOrder.splice(targetFullIndex, 0, draggedTabId);

        setTabOrder(newOrder);

        const newVisibleOrder = user?.role === 'admin'
            ? newOrder
            : newOrder.filter(tabId => !adminOnlyTabIds.includes(tabId));
        const newActiveIndex = newVisibleOrder.indexOf(activeTabId);
        if (newActiveIndex !== -1 && newActiveIndex !== activeTab) {
            setActiveTab(newActiveIndex);
        }

        setDraggedTab(index);
        localStorage.setItem('tabOrder', JSON.stringify(newOrder));
    };

    const handleDragEnd = () => {
        setDraggedTab(null);
    };

    const handleTabChange = (event, newValue) => {
        setActiveTab(newValue);
    };

    // Docs accordion reordering handlers
    const handleDocsAccordionMove = (currentIndex, direction) => {
        const newIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
        if (newIndex < 0 || newIndex >= docsAccordionOrder.length) return;

        const newOrder = [...docsAccordionOrder];
        const temp = newOrder[currentIndex];
        newOrder[currentIndex] = newOrder[newIndex];
        newOrder[newIndex] = temp;

        setDocsAccordionOrder(newOrder);
        localStorage.setItem('docsAccordionOrder', JSON.stringify(newOrder));
    };

    // Tab definitions — sidebar icons via lucide-react for a sleeker
    // monoline aesthetic (chat:3002 already uses lucide). MUI Material
    // Icons feel out of place in a Tailwind/CSS-var design system.
    const tabDefinitions = [
        { id: 0, icon: <LucideSearch size={18} strokeWidth={1.75} />,    label: 'Discover' },
        { id: 1, icon: <LucideHardDrive size={18} strokeWidth={1.75} />, label: 'My Models' },
        { id: 2, icon: <LucideUsers size={18} strokeWidth={1.75} />,     label: 'Users' },
        { id: 3, icon: <LucideKey size={18} strokeWidth={1.75} />,       label: 'API Keys', adminOnly: true },
        { id: 4, icon: <LucideBookOpen size={18} strokeWidth={1.75} />,  label: 'Docs' },
        { id: 5, icon: <LucideTerminal size={18} strokeWidth={1.75} />,  label: 'Logs' },
        { id: 6, icon: <LucideLayoutGrid size={18} strokeWidth={1.75} />, label: 'Apps', adminOnly: true },
        { id: 7, icon: <LucideBoxes size={18} strokeWidth={1.75} />,      label: 'Sandbox Workspace' },
        { id: 10, icon: <LucideMemory size={18} strokeWidth={1.75} />,     label: 'Memory' }
    ];

    // Filter tabs based on user role - hide admin-only tabs for non-admin users
    const isAdmin = user?.role === 'admin';
    const visibleTabOrder = isAdmin
        ? tabOrder
        : tabOrder.filter(tabId => !tabDefinitions.find(t => t.id === tabId)?.adminOnly);

    // Size filter ranges (in billions)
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
                setSearchResults(data);
                setSearching(false);
                setRepoSizes({});
                // Non-GGUF formats have no per-file picker — hydrate repo
                // size in the background so the user can see how big the
                // download will be before clicking Load.
                const targets = (data || []).filter(m => m.format && m.format !== 'gguf');
                if (targets.length > 0) hydrateRepoSizes(targets.map(m => m.id));
            })
            .catch(error => {
                showSnackbar(`Search failed: ${error.message}`, 'error');
                setSearching(false);
            });
    };

    // A download the server only sees on disk sends no progress frames: refresh
    // the model list every 4 s while one runs and My Models is open.
    const myModelsOpen = visibleTabOrder[activeTab] === 1;
    const diskDownloadRunning = models.some(m => m.downloadState?.status === 'downloading')
        && !activeDownloads.some(d => d.status === 'downloading');
    useEffect(() => {
        if (!myModelsOpen || !diskDownloadRunning) return undefined;
        const t = setInterval(() => { if (!document.hidden) fetchModels(); }, 4000);
        return () => clearInterval(t);
    }, [myModelsOpen, diskDownloadRunning]); // eslint-disable-line react-hooks/exhaustive-deps

    // Engine filter: what is installed / on here, for the chips. Refetched
    // when Discover opens so a change on My Models shows up.
    const discoverOpen = visibleTabOrder[activeTab] === 0;
    useEffect(() => {
        if (!discoverOpen) return;
        fetch('/api/engines').then(r => (r.ok ? r.json() : null))
            .then(j => { if (j?.engines) setDiscoverEngines(j.engines); }).catch(() => {});
    }, [discoverOpen]);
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
            setHfLoadDialog({ open: true, repoId: modelId, format: modelFormat });
            return;
        }
        const [owner, repo] = modelId.split('/');
        fetch(`/api/huggingface/files/${owner}/${repo}`, {
        })
            .then(res => res.json())
            .then(files => {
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

    const handleLoadHf = () => {
        const { repoId, format } = hfLoadDialog;
        if (!repoId) return;
        setHfLoading(true);
        fetch('/api/models/load-hf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                repoId,
                format,
                engine: hfLoadConfig.engine || 'auto',
                maxModelLen: Number(hfLoadConfig.maxModelLen) || 4096,
                memFractionStatic: Number(hfLoadConfig.memFractionStatic) || 0.88,
                tensorParallelSize: Number(hfLoadConfig.tensorParallelSize) || 1,
                cpuOffloadGb: Number(hfLoadConfig.cpuOffloadGb) || 0,
                kvCacheDtype: hfLoadConfig.kvCacheDtype || 'auto',
                trustRemoteCode: !!hfLoadConfig.trustRemoteCode,
                enforceEager: !!hfLoadConfig.enforceEager,
                contextShift: !!hfLoadConfig.contextShift,
                disableThinking: !!hfLoadConfig.disableThinking,
                compressMemory: !!hfLoadConfig.compressMemory,
                toolCallParser: hfLoadConfig.toolCallParser || undefined,
                gpuDevices: hfLoadConfig.gpuDevices || []
            })
        })
        .then(async res => {
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
            return body;
        })
        .then(data => {
            showSnackbar(`sglang starting "${repoId}" on port ${data.port} — first launch will download weights`, 'success');
            setHfLoadDialog({ open: false, repoId: '', format: '' });
            fetchInstances();
        })
        .catch(err => showSnackbar(`Load failed: ${err.message}`, 'error'))
        .finally(() => setHfLoading(false));
    };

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

    const handleDeleteHfCache = (entry) => {
        if (!window.confirm(`Delete cached HF model "${entry.repoId}" (${formatBytes(entry.sizeBytes)})?\n\nNext load will re-download.`)) return;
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
        setHfLoadDialog({ open: true, repoId: entry.repoId, format: 'cached' });
    };

    const formatBytes = (n) => {
        if (!n || n < 0) return '—';
        const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
        let i = 0; let v = n;
        while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
        return `${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${u[i]}`;
    };

    // Shared renderer for a Sandbox Workspace section (Agents / Webchat).
    const renderWsTable = (rows) => (
        <TableContainer component={Paper} variant="outlined" sx={{ overflowX: { xs: 'visible', md: 'auto' }, border: { xs: 0, md: undefined }, background: { xs: 'transparent', md: undefined } }}>
            <Table size="small" className="ms-stacked" sx={stackedTableSx(['Workspace', ...(agentWsIsAdmin ? ['Owner'] : []), 'Type', 'Files', 'Size', 'Last used', ''])}>
                <TableHead>
                    <TableRow>
                        <TableCell>Workspace</TableCell>
                        {agentWsIsAdmin && <TableCell>Owner</TableCell>}
                        <TableCell>Type</TableCell>
                        <TableCell align="right">Files</TableCell>
                        <TableCell align="right">Size</TableCell>
                        <TableCell>Last used</TableCell>
                        <TableCell align="right">Actions</TableCell>
                    </TableRow>
                </TableHead>
                <TableBody>
                    {rows.map(w => (
                        <TableRow key={`${w.owner}/${w.bucket}`} hover>
                            <TableCell>
                                <Typography variant="body2" sx={{ fontWeight: 500 }}>{w.label}</Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>{w.bucket}</Typography>
                                {w.type === 'agent' && w.keyActive === false && (
                                    <Chip label="key removed" size="small" color="warning" sx={{ ml: 1, height: 18 }} />
                                )}
                            </TableCell>
                            {agentWsIsAdmin && (
                                <TableCell>
                                    <Typography variant="body2">{w.ownerName || (w.owner === 'global' ? '—' : w.owner)}</Typography>
                                </TableCell>
                            )}
                            <TableCell>
                                <Chip
                                    size="small"
                                    label={w.type}
                                    color={w.type === 'agent' ? 'primary' : w.type === 'global' ? 'info' : 'default'}
                                    variant={w.type === 'agent' ? 'filled' : 'outlined'}
                                />
                            </TableCell>
                            <TableCell align="right">{w.fileCount}</TableCell>
                            <TableCell align="right">{formatBytes(w.sizeBytes)}</TableCell>
                            <TableCell>
                                <Typography variant="caption" color="text.secondary">
                                    {w.mtimeMs ? new Date(w.mtimeMs).toLocaleString() : '—'}
                                </Typography>
                            </TableCell>
                            <TableCell align="right">
                                <Tooltip title="Delete workspace">
                                    <span>
                                        <IconButton size="small" color="error" onClick={() => setAgentWsDeleteTarget(w)}>
                                            <DeleteIcon fontSize="small" />
                                        </IconButton>
                                    </span>
                                </Tooltip>
                            </TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </TableContainer>
    );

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

    // Model instance handlers
    // Live per-GPU free VRAM + which instance already occupies each card.
    const refreshGpuInventory = () => {
        fetch('/api/system/resources')
            .then(r => r.json())
            .then(d => setGpuInventory(Array.isArray(d?.gpu?.gpus) ? d.gpu.gpus : []))
            .catch(() => {});
    };

    // The load dialog offers every engine that can run the model
    // (GET /api/models/:name/engines); llama.cpp keeps its full form, Strata
    // and SGLang get their own settings.
    const [loadEngines, setLoadEngines] = useState(null);
    const [loadEngine, setLoadEngine] = useState('llamacpp');
    // Settings per engine; each starts from that engine's defaults for the model.
    const [engineForms, setEngineForms] = useState({});
    const loadEngineOption = ((loadEngines && loadEngines.engines) || []).find(e => e.id === loadEngine);
    const engineForm = { ...defaultEngineForm(loadEngineOption), ...(engineForms[loadEngine] || {}) };
    const setEngineForm = (f) => setEngineForms(prev => ({ ...prev, [loadEngine]: f }));
    const pickLoadEngine = (id) => setLoadEngine(id);
    const handleLoadModel = (modelName) => {
        refreshGpuInventory();
        setLoadEngines(null);
        setEngineForms({});
        setLoadEngine('llamacpp');
        setLlamacppLoadDialog({ open: true, modelName });
        fetch(`/api/models/${encodeURIComponent(modelName)}/engines`, { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null))
            .then((d) => {
                if (!d) { setLoadEngines({ engines: [], recommended: 'llamacpp' }); return; }
                setLoadEngines(d);
                pickLoadEngine(d.recommended || 'llamacpp');
            })
            .catch(() => setLoadEngines({ engines: [], recommended: 'llamacpp' }));
    };

    const handleLoadOtherEngine = () => {
        const modelName = llamacppLoadDialog.modelName;
        const opt = ((loadEngines && loadEngines.engines) || []).find(e => e.id === loadEngine);
        if (!modelName || !opt) return;
        setLlamacppLoading(true);
        const f = engineForm;
        const req = loadEngine === 'strata'
            ? fetch('/api/engines/strata/load', {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ size: opt.strataSize, context: f.context, kv: f.kv, parallel: f.parallel, contextShift: f.contextShift, compressMemory: f.compressMemory, ...(f.gpu && f.gpu !== 'auto' ? { gpuDevices: [Number(f.gpu)] } : {}) }),
            })
            : fetch(`/api/models/${encodeURIComponent(modelName)}/load`, {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ backend: 'sglang', maxModelLen: f.maxModelLen, kvCacheDtype: f.kvCacheDtype, maxRunningRequests: f.maxRunningRequests, memFractionStatic: f.memFractionStatic, contextShift: f.contextShift, compressMemory: f.compressMemory, gpuDevices: llamacppConfig.gpuDevices || [] }),
            });
        req.then(r => r.json().catch(() => ({})).then(d => { if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`); return d; }))
            .then((d) => {
                showSnackbar(`${opt.label} is starting ${d.name || modelName} — progress appears in Logs`, 'success');
                fetchModels();
                fetchInstances();
                setLlamacppLoadDialog({ open: false, modelName: '' });
            })
            .catch(e => showSnackbar(e.message, 'error'))
            .finally(() => setLlamacppLoading(false));
    };

    const handleLoadLlamacppFromDialog = () => {
        const modelName = llamacppLoadDialog.modelName;
        if (!modelName) return;
        setLlamacppLoading(true);
        const config = { backend: 'llamacpp', ...llamacppConfig };

        fetch(`/api/models/${encodeURIComponent(modelName)}/load`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(config),
        })
        .then(response => {
            if (!response.ok) {
                return response.json().then(err => { throw new Error(err.error || 'Failed to load model'); });
            }
            return response.json();
        })
        .then(data => {
            showSnackbar(`Instance running on port ${data.port} (${data.backend})`, 'success');
            fetchModels();
            fetchInstances();
            setLlamacppLoadDialog({ open: false, modelName: '' });
        })
        .catch(error => showSnackbar(error.message, 'error'))
        .finally(() => setLlamacppLoading(false));
    };

    // Fetch optimal settings based on hardware and model size
    const fetchOptimalSettings = async (model) => {
        if (!model || !model.fileSize) {
            showSnackbar('Model file size information not available', 'warning');
            return;
        }

        setLoadingOptimalSettings(true);
        setSelectedModelForOptimal(model.name);
        setOptimalSettingsNotes([]);

        try {
            const response = await fetch('/api/system/optimal-settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    modelFileSize: model.fileSize,
                    modelName: model.name,
                    backend: 'llamacpp',
                    gpuDevices: llamacppConfig.gpuDevices || []
                }),
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.error || 'Failed to get optimal settings');
            }

            const data = await response.json();

            setLlamacppConfig(prev => ({
                ...prev,
                nGpuLayers: data.settings.nGpuLayers,
                contextSize: data.settings.contextSize,
                flashAttention: data.settings.flashAttention,
                cacheTypeK: data.settings.cacheTypeK,
                cacheTypeV: data.settings.cacheTypeV,
                threads: data.settings.threads,
                parallelSlots: data.settings.parallelSlots,
                batchSize: data.settings.batchSize,
                ubatchSize: data.settings.ubatchSize,
                repeatPenalty: data.settings.repeatPenalty,
                repeatLastN: data.settings.repeatLastN,
                presencePenalty: data.settings.presencePenalty,
                frequencyPenalty: data.settings.frequencyPenalty,
                swaFull: data.settings.swaFull === true,
                splitMode: data.settings.splitMode || '',
                backendSampling: data.settings.backendSampling === true,
                specNgram: data.settings.specNgram === true,
                ...(data.settings.ngramOffload ? { ngramOffload: data.settings.ngramOffload } : {}),
                ...(data.settings.specType ? { specType: data.settings.specType } : {}),
                ...(data.settings.specDraftNMax ? { specDraftNMax: data.settings.specDraftNMax } : {})
            }));

            setOptimalSettingsNotes(data.notes || []);

            const hardwareInfo = data.hardware.gpuFreeGB
                ? `${data.hardware.gpuCount} GPU(s) · ${data.hardware.gpuFreeGB}/${data.hardware.gpuMemoryGB}GB free, ${data.hardware.cpuCores} CPU cores`
                : `${data.hardware.gpuCount} GPU(s) with ${data.hardware.gpuMemoryGB}GB VRAM, ${data.hardware.cpuCores} CPU cores`;
            showSnackbar(`Optimal settings applied for ${model.name} (${hardwareInfo})`, 'success');
        } catch (error) {
            showSnackbar(error.message, 'error');
        } finally {
            setLoadingOptimalSettings(false);
        }
    };

    const handleStopInstance = (modelName, backend = 'llamacpp') => {
        showSnackbar(`Stopping ${modelName}...`, 'info');
        // HF-repo instance keys contain '/' (e.g. owner/name), which would split
        // the URL into too many segments and fall through to a 404 — encode it.
        const encodedName = encodeURIComponent(modelName);
        const endpoint = backend === 'sglang'
            ? `/api/sglang/instances/${encodedName}`
            : (backend === 'strata' || backend === 'vllm')
                ? `/api/engines/instances/${encodedName}`
                : `/api/llamacpp/instances/${encodedName}`;
        fetch(endpoint, {
            method: 'DELETE',
        })
        .then(response => {
            if (!response.ok) {
                return response.json().then(err => { throw new Error(err.error || 'Failed to stop instance'); });
            }
            return response.json();
        })
        .then(data => {
            showSnackbar(data.message, 'success');
            fetchModels();
            fetchInstances();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleDeleteModel = (modelName) => {
        if (!window.confirm(`Delete ${modelName}? This will also stop any running instance.`)) return;
        showSnackbar(`Deleting ${modelName}...`, 'info');
        fetch(`/api/models/${modelName}`, {
            method: 'DELETE',
        })
        .then(response => {
            if (!response.ok) {
                return response.json().then(err => { throw new Error(err.error || 'Failed to delete model'); });
            }
            return response.json();
        })
        .then(data => {
            showSnackbar(data.message, 'success');
            fetchModels();
            fetchInstances();
            if (selectedModelForPrompt === modelName) {
                setSelectedModelForPrompt('');
                setCurrentSystemPrompt('');
            }
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    // --- Interrupted-download handlers -------------------------------------
    // Resume: POST /api/models/pull { modelName }. The existing Active
    // Downloads card + download_* WebSocket frames take over from there.
    const handleResumeDownload = (modelName) => {
        if (!modelName) return;
        setResumingModel(modelName);
        fetch('/api/models/pull', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ modelName }),
        })
        .then(async response => {
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(body.error || (response.status === 409
                    ? 'A download for this model is already running'
                    : `Failed to resume download (HTTP ${response.status})`));
            }
            return body;
        })
        .then(data => {
            const from = data.resumedFrom ? ` (resuming from ${formatBytes(data.resumedFrom)})` : '';
            showSnackbar(data.message || `Resuming download: ${modelName}${from}`, 'success');
            fetchDownloads();
            fetchPartialDownloads();
        })
        .catch(error => showSnackbar(error.message, 'error'))
        .finally(() => setResumingModel(null));
    };

    // Discard: DELETE /api/models/:name/partial (409 = model is actually healthy).
    const handleDiscardPartial = (modelName) => {
        if (!modelName) return;
        if (!window.confirm(`Discard the incomplete download for "${modelName}"?\n\nThe partial files are deleted. You'd have to download it again from the start.`)) return;
        fetch(`/api/models/${encodeURIComponent(modelName)}/partial`, {
            method: 'DELETE',
            credentials: 'include',
        })
        .then(async response => {
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body.error || `Failed to discard (HTTP ${response.status})`);
            return body;
        })
        .then(data => {
            showSnackbar(data.message || `Discarded incomplete download: ${modelName}`, 'success');
            fetchPartialDownloads();
            fetchModels();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    // "3 hours ago" for a partial's updatedAt (ISO string or epoch ms).
    const timeAgo = (ts) => {
        if (!ts) return null;
        const then = typeof ts === 'number' ? ts : Date.parse(ts);
        if (!then || Number.isNaN(then)) return null;
        const secs = Math.max(0, Math.floor((Date.now() - then) / 1000));
        if (secs < 60) return 'just now';
        const mins = Math.floor(secs / 60);
        if (mins < 60) return `${mins} min ago`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `${hrs} hour${hrs > 1 ? 's' : ''} ago`;
        const days = Math.floor(hrs / 24);
        return `${days} day${days > 1 ? 's' : ''} ago`;
    };

    // Download handlers
    const handleCancelDownload = (downloadId) => {
        fetch(`/api/downloads/${downloadId}`, {
            method: 'DELETE',
        })
        .then(response => response.json())
        .then(data => {
            showSnackbar(data.message, 'info');
            fetchDownloads();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    // Apps management handlers
    const handleAppStart = (appName) => {
        showSnackbar(`Starting ${appName}...`, 'info');
        fetch(`/api/apps/${appName}/start`, {
            method: 'POST',
        })
        .then(response => response.json())
        .then(data => {
            showSnackbar(data.message, 'success');
            fetchApps();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleAppStop = (appName) => {
        showSnackbar(`Stopping ${appName}...`, 'info');
        fetch(`/api/apps/${appName}/stop`, {
            method: 'POST',
        })
        .then(response => response.json())
        .then(data => {
            showSnackbar(data.message, 'success');
            fetchApps();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleAppRestart = (appName) => {
        showSnackbar(`Restarting ${appName}...`, 'info');
        fetch(`/api/apps/${appName}/restart`, {
            method: 'POST',
        })
        .then(response => response.json())
        .then(data => {
            showSnackbar(data.message, 'success');
            fetchApps();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    // Agent handlers
    const handleCreateAgent = () => {
        if (!agentFormData.name) {
            showSnackbar('Agent name is required', 'warning');
            return;
        }

        fetch('/api/agents', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(agentFormData)
        })
            .then(res => res.json())
            .then(data => {
                if (data.error) {
                    showSnackbar(data.error, 'error');
                } else {
                    showSnackbar('Agent created successfully', 'success');
                    setAgentDialogOpen(false);
                    setAgentFormData({ name: '', description: '', modelName: '', systemPrompt: '', skills: [] });
                    fetchAgents();
                }
            })
            .catch(error => showSnackbar('Failed to create agent', 'error'));
    };

    const handleUpdateAgent = () => {
        if (!editingAgent) return;

        fetch(`/api/agents/${editingAgent.id}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(agentFormData)
        })
            .then(res => res.json())
            .then(data => {
                if (data.error) {
                    showSnackbar(data.error, 'error');
                } else {
                    showSnackbar('Agent updated successfully', 'success');
                    setAgentDialogOpen(false);
                    setEditingAgent(null);
                    setAgentFormData({ name: '', description: '', modelName: '', systemPrompt: '', skills: [] });
                    fetchAgents();
                }
            })
            .catch(error => showSnackbar('Failed to update agent', 'error'));
    };

    const handleDeleteAgent = (agentId) => {
        if (!window.confirm('Are you sure you want to delete this agent?')) return;

        fetch(`/api/agents/${agentId}`, {
            method: 'DELETE',
        })
            .then(res => res.json())
            .then(data => {
                showSnackbar(data.message || 'Agent deleted successfully', 'success');
                fetchAgents();
                fetchTasks(); // Refresh tasks as they may be deleted
            })
            .catch(error => showSnackbar('Failed to delete agent', 'error'));
    };

    const handleRegenerateAgentKey = (agentId) => {
        if (!window.confirm('Are you sure you want to regenerate the API key? The old key will stop working.')) return;

        fetch(`/api/agents/${agentId}/regenerate-key`, {
            method: 'POST',
        })
            .then(res => res.json())
            .then(data => {
                showSnackbar('API key regenerated successfully', 'success');
                fetchAgents();
            })
            .catch(error => showSnackbar('Failed to regenerate API key', 'error'));
    };

    // Skill handlers
    const handleCreateSkill = () => {
        if (!skillFormData.name || !skillFormData.type) {
            showSnackbar('Skill name and type are required', 'warning');
            return;
        }

        fetch('/api/skills', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(skillFormData)
        })
            .then(res => res.json())
            .then(data => {
                if (data.error) {
                    showSnackbar(data.error, 'error');
                } else {
                    showSnackbar('Skill created successfully', 'success');
                    setSkillDialogOpen(false);
                    setSkillFormData({ name: '', description: '', type: 'tool', parameters: {}, code: '', systemPrompt: '' });
                    fetchSkills();
                }
            })
            .catch(error => showSnackbar('Failed to create skill', 'error'));
    };

    const handleUpdateSkill = () => {
        if (!editingSkill) return;

        fetch(`/api/skills/${editingSkill.id}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(skillFormData)
        })
            .then(res => res.json())
            .then(data => {
                if (data.error) {
                    showSnackbar(data.error, 'error');
                } else {
                    showSnackbar('Skill updated successfully', 'success');
                    setSkillDialogOpen(false);
                    setEditingSkill(null);
                    setSkillFormData({ name: '', description: '', type: 'tool', parameters: {}, code: '', systemPrompt: '' });
                    fetchSkills();
                }
            })
            .catch(error => showSnackbar('Failed to update skill', 'error'));
    };

    const handleDeleteSkill = (skillId) => {
        if (!window.confirm('Are you sure you want to delete this skill?')) return;

        fetch(`/api/skills/${skillId}`, {
            method: 'DELETE',
        })
            .then(res => res.json())
            .then(data => {
                showSnackbar(data.message || 'Skill deleted successfully', 'success');
                fetchSkills();
            })
            .catch(error => showSnackbar('Failed to delete skill', 'error'));
    };

    // Task handlers
    const handleCreateTask = () => {
        if (!taskFormData.agentId || !taskFormData.description) {
            showSnackbar('Agent and description are required', 'warning');
            return;
        }

        fetch('/api/tasks', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(taskFormData)
        })
            .then(res => res.json())
            .then(data => {
                if (data.error) {
                    showSnackbar(data.error, 'error');
                } else {
                    showSnackbar('Task created successfully', 'success');
                    setTaskDialogOpen(false);
                    setTaskFormData({ agentId: '', description: '', priority: 'medium' });
                    fetchTasks();
                }
            })
            .catch(error => showSnackbar('Failed to create task', 'error'));
    };

    const handleUpdateTaskStatus = (taskId, newStatus) => {
        fetch(`/api/tasks/${taskId}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ status: newStatus })
        })
            .then(res => res.json())
            .then(data => {
                showSnackbar('Task status updated', 'success');
                fetchTasks();
            })
            .catch(error => showSnackbar('Failed to update task', 'error'));
    };

    const handleDeleteTask = (taskId) => {
        if (!window.confirm('Are you sure you want to delete this task?')) return;

        fetch(`/api/tasks/${taskId}`, {
            method: 'DELETE',
        })
            .then(res => res.json())
            .then(data => {
                showSnackbar(data.message || 'Task deleted successfully', 'success');
                fetchTasks();
            })
            .catch(error => showSnackbar('Failed to delete task', 'error'));
    };

    // User menu handlers
    const handleUserMenuOpen = (event) => {
        setUserMenuAnchor(event.currentTarget);
    };

    const handleUserMenuClose = () => {
        setUserMenuAnchor(null);
    };

    const handleLogout = async () => {
        handleUserMenuClose();
        await performLogout();
    };

    // System reset handlers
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
            setResetDialogOpen(false);
            setResetConfirmation('');
            setResetChecked(false);
            fetchModels();
            fetchInstances();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    // User management handlers
    const fetchUsers = () => {
        if (user?.role !== 'admin') return;
        setUsersLoading(true);
        fetch('/api/users')
            .then(response => {
                if (!response.ok) throw new Error('Failed to fetch users');
                return response.json();
            })
            .then(data => {
                setUsers(data);
                setUsersLoading(false);
            })
            .catch(error => {
                console.error('Fetch users error:', error);
                setUsersLoading(false);
            });
    };

    const handleOpenUserDialog = (mode, userData = null) => {
        setUserDialogMode(mode);
        if (mode === 'create') {
            setNewUserData({ username: '', email: '', password: '', role: 'user' });
        } else if (mode === 'edit' && userData) {
            setSelectedUser(userData);
            setNewUserData({ username: userData.username, email: userData.email, role: userData.role, password: '' });
        } else if (mode === 'resetPassword' && userData) {
            setSelectedUser(userData);
            setNewUserData({ ...newUserData, password: '' });
        }
        setUserDialogOpen(true);
    };

    const handleCloseUserDialog = () => {
        setUserDialogOpen(false);
        setSelectedUser(null);
        setNewUserData({ username: '', email: '', password: '', role: 'user' });
    };

    const handleCreateUser = () => {
        fetch('/api/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newUserData),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar('User created successfully', 'success');
            handleCloseUserDialog();
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleUpdateUser = () => {
        const updates = { email: newUserData.email, role: newUserData.role };
        fetch(`/api/users/${selectedUser.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updates),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar('User updated successfully', 'success');
            handleCloseUserDialog();
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleInviteUser = () => {
        fetch('/api/users/invite', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ email: newUserData.email, role: newUserData.role }),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then((data) => {
            showSnackbar(data.message || 'User invited successfully', 'success');
            handleCloseUserDialog();
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleToggleUserStatus = (userId, disabled) => {
        fetch(`/api/users/${userId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ disabled }),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar(`User ${disabled ? 'disabled' : 'enabled'} successfully`, 'success');
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleDeleteUser = (userId) => {
        if (!confirm('Are you sure you want to delete this user?')) return;
        fetch(`/api/users/${userId}`, { method: 'DELETE' })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar('User deleted successfully', 'success');
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleResetPassword = () => {
        fetch(`/api/users/${selectedUser.username}/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ newPassword: newUserData.password }),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar('Password reset successfully', 'success');
            handleCloseUserDialog();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    return (
        <ThemeProvider theme={theme}>
            <CssBaseline />
            <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
                {/* Phase 1b sidebar (Tailwind, desktop only). Mobile uses
                    the existing slide-in Drawer below. The sidebar reads
                    from the same activeTab state the Drawer uses, so
                    selecting in either path moves both in lock-step. */}
                <AppSidebar
                    tabs={tabDefinitions}
                    visibleOrder={visibleTabOrder}
                    activeIndex={activeTab}
                    onSelectIndex={(idx) => setActiveTab(idx)}
                    onDragStart={handleDragStart}
                    onDragOver={handleDragOver}
                    onDragEnd={handleDragEnd}
                    draggedIndex={draggedTab}
                />

                {/* Main Content */}
                <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    {/* Header */}
                    <Box sx={{
                        px: { xs: 1.5, md: 3 },
                        py: { xs: 1, md: 3 },
                        minHeight: { xs: '56px', md: '72px' },
                        display: { xs: 'flex', md: 'block' },
                        alignItems: 'center',
                        position: { xs: 'sticky', md: 'static' },
                        top: 0,
                        zIndex: { xs: 20, md: 'auto' },
                        pt: { xs: 'calc(8px + env(safe-area-inset-top))', md: 3 },
                        borderBottom: '1px solid',
                        borderColor: 'divider',
                        bgcolor: 'background.paper',
                    }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, minWidth: 0, width: '100%' }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, flex: 1 }}>
                                <IconButton
                                    aria-label="open navigation"
                                    onClick={() => setMobileNavOpen(true)}
                                    sx={{ display: { xs: 'inline-flex', md: 'none' }, mr: 0.5 }}
                                    size="small"
                                >
                                    <MenuIcon />
                                </IconButton>
                                <Typography variant="h1" sx={{
                                    background: 'linear-gradient(135deg, var(--accent-primary) 0%, var(--accent-secondary) 100%)',
                                    WebkitBackgroundClip: 'text',
                                    WebkitTextFillColor: 'transparent',
                                    fontSize: { xs: '1.05rem', md: 'inherit' },
                                    whiteSpace: { xs: 'nowrap', md: 'normal' },
                                    overflow: { xs: 'hidden', md: 'visible' },
                                    textOverflow: { xs: 'ellipsis', md: 'clip' },
                                    minWidth: 0,
                                }}>
                                    {/* On mobile show the active tab name (more useful nav context
                                        than the static product title); on desktop the product title
                                        sits above the tab strip as before. */}
                                    <Box component="span" sx={{ display: { xs: 'inline', md: 'none' } }}>
                                        {tabDefinitions.find(t => t.id === visibleTabOrder[activeTab])?.label || ''}
                                    </Box>
                                    {/* Desktop slot: show the active tab's label so the header is
                                        contextual, not a static brand string. The brand "Model
                                        Server" lives in the sidebar; repeating it here was
                                        redundant. */}
                                    <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>
                                        {tabDefinitions.find(t => t.id === visibleTabOrder[activeTab])?.label || ''}
                                    </Box>
                                </Typography>
                            </Box>
                            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexShrink: 0 }}>
                                {/* Tailwind-based theme picker. Reads/writes
                                    /api/me/preferences and applies the same
                                    CSS variables chat:3002 uses, so theme
                                    choice syncs across both apps. */}
                                <ThemePicker />
                                {/* Header chips: keep typography + icon sizing
                                    in lockstep with ThemePicker (h-8, text-xs,
                                    12-14px icons) so the row reads as a single
                                    set instead of mixed sizes. */}
                                <Chip
                                    icon={wsConnected ? <CheckCircleIcon sx={{ fontSize: 14 }} /> : <WarningIcon sx={{ fontSize: 14 }} />}
                                    label={wsConnected ? "Connected" : "Disconnected"}
                                    size="medium"
                                    color={wsConnected ? "success" : "error"}
                                    variant="outlined"
                                    sx={{ height: 32, fontSize: '0.75rem', display: { xs: 'none', md: 'inline-flex' }, '& .MuiChip-icon': { ml: 0.5 } }}
                                />
                                {liveInstances.length > 0 && (
                                    <Chip
                                        icon={<MemoryIcon sx={{ fontSize: 14 }} />}
                                        label={`${liveInstances.length} Active`}
                                        size="medium"
                                        color="secondary"
                                        variant="outlined"
                                        sx={{ height: 32, fontSize: '0.75rem', display: { xs: 'none', md: 'inline-flex' }, '& .MuiChip-icon': { ml: 0.5 } }}
                                    />
                                )}
                                <Chip
                                    icon={<AccountCircleIcon sx={{ fontSize: 14, color: 'text.primary' }} />}
                                    label={user?.username || 'User'}
                                    size="medium"
                                    variant="outlined"
                                    onClick={handleUserMenuOpen}
                                    aria-label={`Account menu — ${user?.username || 'User'}`}
                                    sx={{
                                        height: 32,
                                        fontSize: '0.75rem',
                                        borderColor: 'divider',
                                        color: 'text.primary',
                                        '& .MuiChip-icon': { ml: { xs: 0, sm: 0.5 }, mr: { xs: 0, sm: undefined } },
                                        '& .MuiChip-label': { display: { xs: 'none', sm: 'block' } },
                                        minWidth: { xs: 32, sm: 0 },
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                        '&:hover': { bgcolor: (theme) => alpha(theme.palette.text.primary, 0.08) }
                                    }}
                                />
                            </Box>
                        </Box>

                        {/* Tabs (legacy desktop strip — replaced by AppSidebar
                            in Phase 1b. Kept in tree for now so reorder
                            handlers stay wired; rendered hidden. Drop in a
                            later phase once sidebar drag-reorder lands.) */}
                        <Box sx={{ display: 'none', alignItems: 'center', gap: 1, mt: 2 }}>
                            <Tabs
                                value={activeTab}
                                onChange={handleTabChange}
                                variant="scrollable"
                                scrollButtons="auto"
                                allowScrollButtonsMobile
                                sx={{ flex: 1, minWidth: 0 }}
                            >
                                {visibleTabOrder.map((tabId, index) => {
                                    const tab = tabDefinitions.find(t => t.id === tabId);
                                    return (
                                        <Tab
                                            key={tabId}
                                            draggable
                                            onDragStart={(e) => handleDragStart(e, index)}
                                            onDragOver={(e) => handleDragOver(e, index)}
                                            onDragEnd={handleDragEnd}
                                            icon={<DragIndicatorIcon sx={{ fontSize: 14, opacity: 0.5, cursor: 'grab' }} />}
                                            iconPosition="start"
                                            label={
                                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                                    {tab.icon}
                                                    <Typography variant="body2">{tab.label}</Typography>
                                                </Box>
                                            }
                                            sx={{
                                                cursor: draggedTab === index ? 'grabbing' : 'pointer',
                                                opacity: draggedTab === index ? 0.5 : 1,
                                                transition: 'opacity 0.2s'
                                            }}
                                        />
                                    );
                                })}
                            </Tabs>
                        </Box>
                    </Box>

                    {/* Mobile navigation drawer — slides in from the left when
                        the hamburger button is tapped. Lists the same tabs as
                        the desktop tab strip, in vertical form with icon +
                        label, for thumb-friendly navigation. Drag-reorder is
                        intentionally not exposed here; that's a desktop power
                        feature. */}
                    <Drawer
                        anchor="left"
                        open={mobileNavOpen}
                        onClose={() => setMobileNavOpen(false)}
                        sx={{ display: { xs: 'block', md: 'none' } }}
                        PaperProps={{ sx: { width: 280, bgcolor: 'background.paper' } }}
                    >
                        <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
                            <Typography variant="h6" sx={{
                                background: 'linear-gradient(135deg, var(--accent-primary) 0%, var(--accent-secondary) 100%)',
                                WebkitBackgroundClip: 'text',
                                WebkitTextFillColor: 'transparent',
                                fontWeight: 700,
                                fontSize: '1rem',
                            }}>
                                Model Server
                            </Typography>
                        </Box>
                        <List sx={{ pt: 1 }}>
                            {visibleTabOrder.map((tabId, index) => {
                                const tab = tabDefinitions.find(t => t.id === tabId);
                                if (!tab) return null;
                                const selected = activeTab === index;
                                return (
                                    <ListItemButton
                                        key={tabId}
                                        selected={selected}
                                        onClick={() => {
                                            setActiveTab(index);
                                            setMobileNavOpen(false);
                                        }}
                                        sx={{
                                            mx: 1, mb: 0.5, borderRadius: 1,
                                            '&.Mui-selected': {
                                                bgcolor: 'rgba(99, 102, 241, 0.18)',
                                                '&:hover': { bgcolor: 'rgba(99, 102, 241, 0.24)' },
                                            },
                                        }}
                                    >
                                        <ListItemIcon sx={{ minWidth: 36, color: selected ? 'secondary.main' : 'text.secondary' }}>
                                            {tab.icon}
                                        </ListItemIcon>
                                        <ListItemText
                                            primary={tab.label}
                                            primaryTypographyProps={{
                                                fontWeight: selected ? 600 : 500,
                                                color: selected ? 'text.primary' : 'text.secondary',
                                            }}
                                        />
                                    </ListItemButton>
                                );
                            })}
                        </List>
                        <Divider sx={{ mt: 1 }} />
                        <Box sx={{ p: 2 }}>
                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                                Signed in as
                            </Typography>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                {user?.username || 'User'}
                            </Typography>
                            <Box sx={{ mt: 1, display: 'flex', gap: 1, alignItems: 'center' }}>
                                <Chip
                                    icon={wsConnected ? <CheckCircleIcon sx={{ fontSize: 16 }} /> : <WarningIcon sx={{ fontSize: 16 }} />}
                                    label={wsConnected ? 'Connected' : 'Disconnected'}
                                    size="small"
                                    color={wsConnected ? 'success' : 'error'}
                                    variant="outlined"
                                />
                                {liveInstances.length > 0 && (
                                    <Chip
                                        icon={<MemoryIcon sx={{ fontSize: 16 }} />}
                                        label={`${liveInstances.length} active`}
                                        size="small"
                                        color="secondary"
                                        variant="outlined"
                                    />
                                )}
                            </Box>
                        </Box>
                    </Drawer>

                    {/* Tab Panels */}
                    <Box sx={{ flex: 1, overflow: 'auto', p: { xs: 1.5, md: 3 }, minWidth: 0 }}>
                        {/* Discover Tab */}
                        {visibleTabOrder[activeTab] === 0 && (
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
                        )}

                        {/* My Models Tab */}
                        {visibleTabOrder[activeTab] === 1 && (
                            <MyModelsPanel
                                instancesLoaded={liveInstances.length}
                                modelsCount={models.filter(m => !m.externalInstance).length}
                                diskBytes={models.filter(m => !m.externalInstance).reduce((n, m) => n + (Number(m.fileSize) || 0), 0)}
                                hasHfCache={hfCacheEntries.length > 0}
                            >
                            <Grid container spacing={1.5}>
                                {/* Running Instances — Phase 7 Tailwind port */}
                                {liveInstances.length > 0 && (
                                    <Grid item xs={12}>
                                        <RunningInstancesPanel
                                            instances={liveInstances}
                                            onStop={handleStopInstance}
                                            gpus={systemStats?.gpus}
                                        />
                                    </Grid>
                                )}
                                {/* Legacy inline Running Instances JSX kept guarded
                                    `false` for one cycle for A/B during verification.
                                    Drop on follow-up. */}
                                {false && liveInstances.length > 0 && (
                                    <Grid item xs={12}>
                                        <Card sx={{ borderColor: 'success.dark', borderWidth: 1 }}>
                                            <CardContent>
                                                <SectionHeader
                                                    icon={<MemoryIcon />}
                                                    title="Running Instances"
                                                    subtitle={`${liveInstances.length} model${liveInstances.length > 1 ? 's' : ''} currently loaded`}
                                                />
                                                <Grid container spacing={2} sx={{ mt: 1 }}>
                                                    {liveInstances.map(instance => (
                                                        <Grid item xs={12} sm={6} md={4} key={instance.name}>
                                                            <Card variant="outlined" sx={{
                                                                bgcolor: 'rgba(34, 197, 94, 0.05)',
                                                                borderColor: 'success.dark',
                                                            }}>
                                                                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                                                                    <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                                                                        <Box sx={{ flex: 1 }}>
                                                                            <Typography variant="h6" sx={{ mb: 0.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                                                {instance.name}
                                                                            </Typography>
                                                                            <Box sx={{ display: 'flex', gap: 0.5, mb: 1, flexWrap: 'wrap' }}>
                                                                                <Chip
                                                                                    label={`Port ${instance.port}`}
                                                                                    size="small"
                                                                                    color="success"
                                                                                />
                                                                                <Tooltip title={`Backend: ${instance.backend === 'llamacpp' ? 'llama.cpp' : 'sglang'}`}>
                                                                                    <Chip
                                                                                        label={instance.backend === 'llamacpp' ? 'llama.cpp' : 'sglang'}
                                                                                        size="small"
                                                                                        sx={{
                                                                                            bgcolor: 'rgba(255, 255, 255, 0.1)',
                                                                                            color: '#ffffff',
                                                                                            fontWeight: 600,
                                                                                            border: '1px solid rgba(255, 255, 255, 0.2)'
                                                                                        }}
                                                                                    />
                                                                                </Tooltip>
                                                                                <Tooltip title="Context size">
                                                                                    <Chip
                                                                                        label={`${instance.backend === 'llamacpp' ? instance.config?.contextSize || 4096 : instance.config?.maxModelLen || 4096} ctx`}
                                                                                        size="small"
                                                                                        variant="outlined"
                                                                                    />
                                                                                </Tooltip>
                                                                                {instance.backend === 'sglang' && instance.config?.cpuOffloadGb > 0 && (
                                                                                    <Tooltip title="CPU offload enabled">
                                                                                        <Chip
                                                                                            label={`CPU: ${instance.config?.cpuOffloadGb}GB`}
                                                                                            size="small"
                                                                                            color="info"
                                                                                            variant="outlined"
                                                                                        />
                                                                                    </Tooltip>
                                                                                )}
                                                                            </Box>
                                                                            <Box sx={{ display: 'flex', gap: 0.5, mb: 1, flexWrap: 'wrap' }}>
                                                                                {instance.backend === 'sglang' ? (
                                                                                    <>
                                                                                        <Tooltip title="GPU memory utilization">
                                                                                            <Chip
                                                                                                label={`GPU: ${Math.round((instance.config?.memFractionStatic || 0.88) * 100)}%`}
                                                                                                size="small"
                                                                                                variant="outlined"
                                                                                                sx={{ fontSize: '0.7rem' }}
                                                                                            />
                                                                                        </Tooltip>
                                                                                        <Tooltip title="Tensor parallel size (GPUs)">
                                                                                            <Chip
                                                                                                label={`TP: ${instance.config?.tensorParallelSize || 1}`}
                                                                                                size="small"
                                                                                                variant="outlined"
                                                                                                sx={{ fontSize: '0.7rem' }}
                                                                                            />
                                                                                        </Tooltip>
                                                                                        <Tooltip title="Max concurrent sequences">
                                                                                            <Chip
                                                                                                label={`Seqs: ${instance.config?.maxRunningRequests || 256}`}
                                                                                                size="small"
                                                                                                variant="outlined"
                                                                                                sx={{ fontSize: '0.7rem' }}
                                                                                            />
                                                                                        </Tooltip>
                                                                                        {instance.config?.kvCacheDtype && instance.config?.kvCacheDtype !== 'auto' && (
                                                                                            <Tooltip title="KV cache data type">
                                                                                                <Chip
                                                                                                    label={`KV: ${instance.config?.kvCacheDtype}`}
                                                                                                    size="small"
                                                                                                    color="warning"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {instance.config?.enforceEager && (
                                                                                            <Tooltip title="CUDA graphs disabled">
                                                                                                <Chip
                                                                                                    label="Eager"
                                                                                                    size="small"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {instance.config?.contextShift && (
                                                                                            <Tooltip title="Context shifting enabled">
                                                                                                <Chip
                                                                                                    label="CtxShift"
                                                                                                    size="small"
                                                                                                    color="success"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {instance.config?.compressMemory && (
                                                                                            <Tooltip title="AIMem memory compression enabled">
                                                                                                <Chip
                                                                                                    label="AIMem"
                                                                                                    size="small"
                                                                                                    color="secondary"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                    </>
                                                                                ) : (
                                                                                    <>
                                                                                        <Tooltip title="GPU layers (-1 = all)">
                                                                                            <Chip
                                                                                                label={`Layers: ${instance.config?.nGpuLayers === -1 ? 'All' : instance.config?.nGpuLayers || 'All'}`}
                                                                                                size="small"
                                                                                                variant="outlined"
                                                                                                sx={{ fontSize: '0.7rem' }}
                                                                                            />
                                                                                        </Tooltip>
                                                                                        <Tooltip title="Parallel slots">
                                                                                            <Chip
                                                                                                label={`Slots: ${instance.config?.parallelSlots || 1}`}
                                                                                                size="small"
                                                                                                variant="outlined"
                                                                                                sx={{ fontSize: '0.7rem' }}
                                                                                            />
                                                                                        </Tooltip>
                                                                                        {instance.config?.threads > 0 && (
                                                                                            <Tooltip title="CPU threads">
                                                                                                <Chip
                                                                                                    label={`Threads: ${instance.config?.threads}`}
                                                                                                    size="small"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {instance.config?.batchSize && instance.config?.batchSize !== 2048 && (
                                                                                            <Tooltip title="Batch size">
                                                                                                <Chip
                                                                                                    label={`Batch: ${instance.config?.batchSize}`}
                                                                                                    size="small"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {(instance.config?.cacheTypeK && instance.config?.cacheTypeK !== 'f16') && (
                                                                                            <Tooltip title="KV cache quantization">
                                                                                                <Chip
                                                                                                    label={`Cache: ${instance.config?.cacheTypeK}`}
                                                                                                    size="small"
                                                                                                    color="warning"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {instance.config?.flashAttention && (
                                                                                            <Tooltip title="Flash attention enabled">
                                                                                                <Chip
                                                                                                    label="Flash"
                                                                                                    size="small"
                                                                                                    color="info"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {instance.config?.swaFull && (
                                                                                            <Tooltip title="Full SWA cache — prompt cache reuses across turns">
                                                                                                <Chip
                                                                                                    label="SWA-Full"
                                                                                                    size="small"
                                                                                                    color="success"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {instance.config?.contextShift && (
                                                                                            <Tooltip title="Context shifting enabled">
                                                                                                <Chip
                                                                                                    label="CtxShift"
                                                                                                    size="small"
                                                                                                    color="success"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {instance.config?.compressMemory && (
                                                                                            <Tooltip title="AIMem memory compression enabled">
                                                                                                <Chip
                                                                                                    label="AIMem"
                                                                                                    size="small"
                                                                                                    color="secondary"
                                                                                                    variant="outlined"
                                                                                                    sx={{ fontSize: '0.7rem' }}
                                                                                                />
                                                                                            </Tooltip>
                                                                                        )}
                                                                                        {/* Always show the reasoning state so it's unambiguous at a glance. */}
                                                                                        <Tooltip title={instance.config?.disableThinking ? 'Reasoning disabled — model will not emit <think> blocks' : 'Reasoning enabled — model may use <think> blocks for chain-of-thought'}>
                                                                                            <Chip
                                                                                                label={instance.config?.disableThinking ? 'Reasoning: Off' : 'Reasoning: On'}
                                                                                                size="small"
                                                                                                color={instance.config?.disableThinking ? 'default' : 'success'}
                                                                                                variant="outlined"
                                                                                                sx={{ fontSize: '0.7rem' }}
                                                                                            />
                                                                                        </Tooltip>
                                                                                    </>
                                                                                )}
                                                                            </Box>
                                                                        </Box>
                                                                        <Tooltip title="Stop Instance">
                                                                            <IconButton
                                                                                size="small"
                                                                                onClick={() => handleStopInstance(instance.name, instance.backend)}
                                                                                sx={{ color: 'error.main' }}
                                                                            >
                                                                                <StopIcon />
                                                                            </IconButton>
                                                                        </Tooltip>
                                                                    </Box>
                                                                </CardContent>
                                                            </Card>
                                                        </Grid>
                                                    ))}
                                                </Grid>
                                            </CardContent>
                                        </Card>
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
                                    >
                                            {models.filter(m => !m.externalInstance).length === 0 && !activeDownloads.some(d => d.status === 'downloading' || d.status === 'starting') ? (
                                                <Box sx={{ textAlign: 'center', py: 6 }}>
                                                    <StorageIcon sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
                                                    <Typography variant="body1" sx={{ color: 'text.secondary', mb: 2 }}>
                                                        No models downloaded yet
                                                    </Typography>
                                                    <Button
                                                        variant="outlined"
                                                        onClick={() => setActiveTab(0)}
                                                    >
                                                        Browse Models
                                                    </Button>
                                                </Box>
                                            ) : (
                                                <Grid container spacing={2}>
                                                    {activeDownloads
                                                        .filter(d => (d.status === 'downloading' || d.status === 'starting') && !models.some(m => m.name === d.modelName))
                                                        .map(d => (
                                                            <Grid item xs={12} sm={6} md={4} key={`dl-${d.downloadId}`}>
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
                                                        const isCrashed = model.instanceStatus === 'stopped' || model.instanceStatus === 'oom_killed';
                                                        // Strata serves a model under its own name (folder
                                                        // Qwen3.8-Flash-Next-Q2_0 runs as Qwen3.8-Flash-Next).
                                                        const engineInstance = liveInstances.find(i => (i.backend === 'strata' || i.backend === 'vllm') && (i.config?.modelFolder ? i.config.modelFolder === model.name : model.name.startsWith(i.name)));
                                                        const isRunning = !isCrashed && (model.loadedIn === 'sglang' || model.loadedIn === 'llamacpp' || !!engineInstance);
                                                        // Copies of a single-card Strata model (one per GPU).
                                                        const engineCopies = engineInstance ? liveInstances.filter(i => i.backend === engineInstance.backend && (i.name === engineInstance.name || new RegExp(`^${engineInstance.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+$`).test(i.name))).length : 0;
                                                        const canCopy = !!(engineInstance && engineInstance.backend === 'strata' && engineInstance.config && engineInstance.config.singleCard && !isCrashed);
                                                        const isLoading = model.status.includes('Starting') || model.status.includes('Loading');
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
                                                                                                onClick={() => handleLoadModel(model.name)}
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
                        )}

                        {/* Users Tab */}
                        {visibleTabOrder[activeTab] === 2 && (
                            <UsersPanel
                                users={users}
                                user={user}
                                usersLoading={usersLoading}
                                isAdmin={user?.role === 'admin'}
                                isMobile={isMobile}
                                onInvite={() => {
                                    setUserDialogMode('invite');
                                    setNewUserData({ username: '', email: '', password: '', role: 'user' });
                                    setUserDialogOpen(true);
                                }}
                                onEdit={(u) => handleOpenUserDialog('edit', u)}
                                onResetPassword={(u) => handleOpenUserDialog('resetPassword', u)}
                                onDelete={(id) => handleDeleteUser(id)}
                                onToggleStatus={(id, nextDisabled) => handleToggleUserStatus(id, nextDisabled)}
                            />
                        )}
                        {/* Legacy inline Users JSX retained one cycle for A/B */}
                        {false && visibleTabOrder[activeTab] === 2 && (
                            <Grid container spacing={3}>
                                <Grid item xs={12}>
                                    <Card>
                                        <CardContent>
                                            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, gap: 1 }}>
                                                <SectionHeader
                                                    icon={<PeopleIcon />}
                                                    title="User Management"
                                                    subtitle="Manage user accounts and permissions"
                                                />
                                                {user?.role === 'admin' && (
                                                    <Button
                                                        variant="outlined"
                                                        size={isMobile ? 'small' : 'medium'}
                                                        startIcon={<EmailIcon />}
                                                        onClick={() => {
                                                            setUserDialogMode('invite');
                                                            setNewUserData({ username: '', email: '', password: '', role: 'user' });
                                                            setUserDialogOpen(true);
                                                        }}
                                                        sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                                                    >
                                                        {isMobile ? 'Invite' : 'Invite User'}
                                                    </Button>
                                                )}
                                            </Box>

                                            {user?.role !== 'admin' ? (
                                                <Box sx={{ textAlign: 'center', py: 8 }}>
                                                    <PeopleIcon sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
                                                    <Typography variant="body1" sx={{ color: 'text.secondary' }}>
                                                        Admin access required to manage users
                                                    </Typography>
                                                </Box>
                                            ) : usersLoading ? (
                                                <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                                                    <CircularProgress />
                                                </Box>
                                            ) : users.length === 0 ? (
                                                <Box sx={{ textAlign: 'center', py: 4 }}>
                                                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                                                        No users found
                                                    </Typography>
                                                </Box>
                                            ) : (
                                                <TableContainer>
                                                    <Table>
                                                        <TableHead>
                                                            <TableRow>
                                                                <TableCell>Username</TableCell>
                                                                <TableCell>Email</TableCell>
                                                                <TableCell>Role</TableCell>
                                                                <TableCell>Status</TableCell>
                                                                <TableCell>Last Login</TableCell>
                                                                <TableCell align="right">Actions</TableCell>
                                                            </TableRow>
                                                        </TableHead>
                                                        <TableBody>
                                                            {users.map((u) => (
                                                                <TableRow key={u.id} sx={{ opacity: u.disabled ? 0.6 : 1 }}>
                                                                    <TableCell>
                                                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                                                            <AccountCircleIcon sx={{ color: u.disabled ? 'text.disabled' : 'text.secondary' }} />
                                                                            {u.username}
                                                                            {u.id === user?.id && (
                                                                                <Chip label="You" size="small" color="primary" sx={{ height: 20, fontSize: '0.7rem' }} />
                                                                            )}
                                                                        </Box>
                                                                    </TableCell>
                                                                    <TableCell>{u.email}</TableCell>
                                                                    <TableCell>
                                                                        <Chip
                                                                            label={u.role}
                                                                            size="small"
                                                                            color={u.role === 'admin' ? 'secondary' : 'default'}
                                                                            sx={{ textTransform: 'capitalize' }}
                                                                        />
                                                                    </TableCell>
                                                                    <TableCell>
                                                                        <Chip
                                                                            label={u.disabled ? 'Disabled' : 'Active'}
                                                                            size="small"
                                                                            color={u.disabled ? 'error' : 'success'}
                                                                            sx={{ minWidth: 70 }}
                                                                        />
                                                                    </TableCell>
                                                                    <TableCell>
                                                                        {u.lastLoginAt ? (
                                                                            <Tooltip title={new Date(u.lastLoginAt).toLocaleString()}>
                                                                                <Typography variant="body2" sx={{ fontSize: '0.85rem' }}>
                                                                                    {new Date(u.lastLoginAt).toLocaleDateString()}
                                                                                </Typography>
                                                                            </Tooltip>
                                                                        ) : (
                                                                            <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.85rem' }}>
                                                                                Never
                                                                            </Typography>
                                                                        )}
                                                                    </TableCell>
                                                                    <TableCell align="right">
                                                                        {u.id !== user?.id && (
                                                                            <Tooltip title={u.disabled ? 'Enable Account' : 'Disable Account'}>
                                                                                <Switch
                                                                                    size="small"
                                                                                    checked={!u.disabled}
                                                                                    onChange={() => handleToggleUserStatus(u.id, !u.disabled)}
                                                                                    color="success"
                                                                                />
                                                                            </Tooltip>
                                                                        )}
                                                                        <Tooltip title="Edit">
                                                                            <IconButton
                                                                                size="small"
                                                                                onClick={() => handleOpenUserDialog('edit', u)}
                                                                            >
                                                                                <EditIcon fontSize="small" />
                                                                            </IconButton>
                                                                        </Tooltip>
                                                                        <Tooltip title="Reset Password">
                                                                            <IconButton
                                                                                size="small"
                                                                                onClick={() => handleOpenUserDialog('resetPassword', u)}
                                                                            >
                                                                                <VpnKeyIcon fontSize="small" />
                                                                            </IconButton>
                                                                        </Tooltip>
                                                                        {u.id !== user?.id && (
                                                                            <Tooltip title="Delete">
                                                                                <IconButton
                                                                                    size="small"
                                                                                    color="error"
                                                                                    onClick={() => handleDeleteUser(u.id)}
                                                                                >
                                                                                    <DeleteIcon fontSize="small" />
                                                                                </IconButton>
                                                                            </Tooltip>
                                                                        )}
                                                                    </TableCell>
                                                                </TableRow>
                                                            ))}
                                                        </TableBody>
                                                    </Table>
                                                </TableContainer>
                                            )}
                                        </CardContent>
                                    </Card>
                                </Grid>
                            </Grid>
                        )}

                        {/* User Dialog — Tailwind Modal port */}
                        <UserDialog
                            open={userDialogOpen}
                            mode={userDialogMode}
                            selectedUser={selectedUser}
                            formData={newUserData}
                            setFormData={setNewUserData}
                            onClose={handleCloseUserDialog}
                            onCreate={handleCreateUser}
                            onUpdate={handleUpdateUser}
                            onInvite={handleInviteUser}
                            onResetPassword={handleResetPassword}
                        />

                        {/* API Keys Tab (Admin Only) */}
                        {visibleTabOrder[activeTab] === 3 && isAdmin && (
                            <Grid container spacing={3}>
                                <Grid item xs={12}>
                                    <Card>
                                        <CardContent>
                                            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'flex-start', sm: 'center' }, mb: { xs: 2, sm: 3 }, gap: 1.5 }}>
                                                <SectionHeader
                                                    icon={<VpnKeyIcon />}
                                                    title="API Key Management"
                                                    subtitle="Create and manage API keys for programmatic access"
                                                />
                                                <Button
                                                    variant="contained"
                                                    size={isMobile ? 'small' : 'medium'}
                                                    startIcon={<AddIcon />}
                                                    onClick={() => setShowCreateKeyDialog(!showCreateKeyDialog)}
                                                    sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                                                >
                                                    {isMobile ? 'Create' : 'Create API Key'}
                                                </Button>
                                            </Box>

                                            {/* Create Key Form */}
                                            <Collapse in={showCreateKeyDialog}>
                                                <Card variant="outlined" sx={{ mb: 3, p: 2, bgcolor: 'background.default' }}>
                                                    <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 600 }}>
                                                        New API Key
                                                    </Typography>
                                                    <Grid container spacing={2}>
                                                        <Grid item xs={12} md={6}>
                                                            <TextField
                                                                fullWidth
                                                                size="small"
                                                                label="Key Name"
                                                                value={newKeyName}
                                                                onChange={(e) => setNewKeyName(e.target.value)}
                                                                placeholder="My API Key"
                                                            />
                                                        </Grid>
                                                        <Grid item xs={12} md={6}>
                                                            <FormControl fullWidth size="small">
                                                                <InputLabel>Permissions</InputLabel>
                                                                <Select
                                                                    multiple
                                                                    value={newKeyPermissions}
                                                                    onChange={(e) => setNewKeyPermissions(e.target.value)}
                                                                    label="Permissions"
                                                                >
                                                                    <MenuItem value="query">Query Models</MenuItem>
                                                                    <MenuItem value="query_web">Query Web</MenuItem>
                                                                    <MenuItem value="agents">Manage Agents</MenuItem>
                                                                    <MenuItem value="skills">Manage Tools</MenuItem>
                                                                    <MenuItem value="automation">Automation</MenuItem>
                                                                    <MenuItem value="models">Manage Models</MenuItem>
                                                                    <MenuItem value="instances">Manage Instances</MenuItem>
                                                                    <MenuItem value="admin">Admin Access</MenuItem>
                                                                </Select>
                                                            </FormControl>
                                                        </Grid>
                                                        <Grid item xs={12}>
                                                            <FormControlLabel
                                                                control={
                                                                    <Switch
                                                                        size="small"
                                                                        checked={bearerOnly}
                                                                        onChange={(e) => setBearerOnly(e.target.checked)}
                                                                    />
                                                                }
                                                                label="Bearer Token Only (no secret required)"
                                                            />
                                                            <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: 'text.secondary' }}>
                                                                Bearer tokens can be used with "Authorization: Bearer &lt;token&gt;" header without requiring a secret.
                                                            </Typography>
                                                        </Grid>
                                                        <Grid item xs={12}>
                                                            <Autocomplete
                                                                multiple
                                                                size="small"
                                                                options={skills.map(s => s.name).filter(Boolean)}
                                                                value={newKeyDisabledSkills}
                                                                onChange={(e, v) => setNewKeyDisabledSkills(v)}
                                                                renderTags={(value, getTagProps) =>
                                                                    value.map((option, index) => (
                                                                        <Chip variant="outlined" color="warning" label={option} size="small" {...getTagProps({ index })} key={option} />
                                                                    ))
                                                                }
                                                                renderInput={(params) => (
                                                                    <TextField
                                                                        {...params}
                                                                        size="small"
                                                                        label="Disabled Skills"
                                                                        placeholder="Block specific tools (optional)"
                                                                        helperText="By default the key can call every enabled skill. Pick one or more here to BLOCK them for this key (e.g. disable file-write skills for a read-only omp key)."
                                                                    />
                                                                )}
                                                            />
                                                        </Grid>
                                                        <Grid item xs={12} md={6}>
                                                            <Box>
                                                                <FormControlLabel
                                                                    control={
                                                                        <Switch
                                                                            size="small"
                                                                            checked={noRateLimit}
                                                                            onChange={(e) => setNoRateLimit(e.target.checked)}
                                                                        />
                                                                    }
                                                                    label="No Rate Limit"
                                                                />
                                                                {!noRateLimit && (
                                                                    <TextField
                                                                        fullWidth
                                                                        size="small"
                                                                        type="number"
                                                                        label="Rate Limit (req/min)"
                                                                        value={newKeyRateLimitRequests}
                                                                        onChange={(e) => setNewKeyRateLimitRequests(parseInt(e.target.value))}
                                                                        sx={{ mt: 1 }}
                                                                    />
                                                                )}
                                                            </Box>
                                                        </Grid>
                                                        <Grid item xs={12} md={6}>
                                                            <Box>
                                                                <FormControlLabel
                                                                    control={
                                                                        <Switch
                                                                            size="small"
                                                                            checked={noTokenLimit}
                                                                            onChange={(e) => setNoTokenLimit(e.target.checked)}
                                                                        />
                                                                    }
                                                                    label="No Token Limit"
                                                                />
                                                                {!noTokenLimit && (
                                                                    <TextField
                                                                        fullWidth
                                                                        size="small"
                                                                        type="number"
                                                                        label="Token Limit (tokens/day)"
                                                                        value={newKeyRateLimitTokens}
                                                                        onChange={(e) => setNewKeyRateLimitTokens(parseInt(e.target.value))}
                                                                        sx={{ mt: 1 }}
                                                                    />
                                                                )}
                                                            </Box>
                                                        </Grid>
                                                        <Grid item xs={12}>
                                                            <Box sx={{ display: 'flex', gap: 1 }}>
                                                                <Button
                                                                    variant="contained"
                                                                    onClick={handleCreateApiKey}
                                                                    startIcon={<SaveIcon />}
                                                                >
                                                                    Create Key
                                                                </Button>
                                                                <Button
                                                                    variant="outlined"
                                                                    onClick={() => setShowCreateKeyDialog(false)}
                                                                >
                                                                    Cancel
                                                                </Button>
                                                            </Box>
                                                        </Grid>
                                                    </Grid>
                                                </Card>
                                            </Collapse>

                                            {/* Created Key Display */}
                                            {createdKeyData && (
                                                <Alert severity="success" sx={{ mb: 3 }} onClose={() => { setCreatedKeyData(null); setShowCreatedSecret(false); }}>
                                                    <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
                                                        {createdKeyData.bearerOnly ? 'Bearer Token Created Successfully!' : 'API Key Created Successfully!'}
                                                    </Typography>
                                                    <Typography variant="body2" sx={{ mb: 1 }}>
                                                        {createdKeyData.bearerOnly
                                                            ? 'Save this Bearer token securely. Use it in the Authorization header: Bearer <token>'
                                                            : 'Save these credentials securely. The secret will not be shown again.'}
                                                    </Typography>
                                                    <Box sx={{ fontFamily: 'monospace', fontSize: '0.75rem', bgcolor: 'rgba(0,0,0,0.2)', p: 1, borderRadius: 1, mb: 1 }}>
                                                        <Box sx={{ mb: createdKeyData.bearerOnly ? 0 : 0.5 }}>
                                                            <strong>{createdKeyData.bearerOnly ? 'Bearer Token:' : 'API Key:'}</strong> {createdKeyData.key}
                                                            <IconButton size="small" onClick={() => copyToClipboard(createdKeyData.key)}>
                                                                <ContentCopyIcon sx={{ fontSize: 14 }} />
                                                            </IconButton>
                                                        </Box>
                                                        {!createdKeyData.bearerOnly && (
                                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                                                <strong>Secret:</strong>
                                                                {showCreatedSecret ? createdKeyData.secret : '•'.repeat(48)}
                                                                <IconButton size="small" onClick={() => setShowCreatedSecret(!showCreatedSecret)}>
                                                                    {showCreatedSecret ? <VisibilityOffIcon sx={{ fontSize: 14 }} /> : <VisibilityIcon sx={{ fontSize: 14 }} />}
                                                                </IconButton>
                                                                {showCreatedSecret && (
                                                                    <IconButton size="small" onClick={() => copyToClipboard(createdKeyData.secret)}>
                                                                        <ContentCopyIcon sx={{ fontSize: 14 }} />
                                                                    </IconButton>
                                                                )}
                                                            </Box>
                                                        )}
                                                    </Box>
                                                </Alert>
                                            )}

                                            {/* Edit Key Dialog */}
                                            {editingKey && (
                                                <Card variant="outlined" sx={{ mb: 3, p: 2, bgcolor: 'rgba(99, 102, 241, 0.05)', border: '1px solid var(--border-focus)' }}>
                                                    <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 600, color: 'primary.main' }}>
                                                        Edit API Key: {editingKey.name}
                                                    </Typography>
                                                    <Grid container spacing={2}>
                                                        <Grid item xs={12} md={6}>
                                                            <TextField
                                                                fullWidth
                                                                size="small"
                                                                label="Key Name"
                                                                value={editKeyName}
                                                                onChange={(e) => setEditKeyName(e.target.value)}
                                                                placeholder="My API Key"
                                                            />
                                                        </Grid>
                                                        <Grid item xs={12} md={6}>
                                                            <FormControl fullWidth size="small">
                                                                <InputLabel>Permissions</InputLabel>
                                                                <Select
                                                                    multiple
                                                                    value={editKeyPermissions}
                                                                    onChange={(e) => setEditKeyPermissions(e.target.value)}
                                                                    label="Permissions"
                                                                >
                                                                    <MenuItem value="query">Query Models</MenuItem>
                                                                    <MenuItem value="query_web">Query Web</MenuItem>
                                                                    <MenuItem value="agents">Manage Agents</MenuItem>
                                                                    <MenuItem value="skills">Manage Tools</MenuItem>
                                                                    <MenuItem value="automation">Automation</MenuItem>
                                                                    <MenuItem value="models">Manage Models</MenuItem>
                                                                    <MenuItem value="instances">Manage Instances</MenuItem>
                                                                    <MenuItem value="admin">Admin Access</MenuItem>
                                                                </Select>
                                                            </FormControl>
                                                        </Grid>
                                                        <Grid item xs={12}>
                                                            <Autocomplete
                                                                multiple
                                                                size="small"
                                                                options={skills.map(s => s.name).filter(Boolean)}
                                                                value={editKeyDisabledSkills}
                                                                onChange={(e, v) => setEditKeyDisabledSkills(v)}
                                                                renderTags={(value, getTagProps) =>
                                                                    value.map((option, index) => (
                                                                        <Chip variant="outlined" color="warning" label={option} size="small" {...getTagProps({ index })} key={option} />
                                                                    ))
                                                                }
                                                                renderInput={(params) => (
                                                                    <TextField
                                                                        {...params}
                                                                        size="small"
                                                                        label="Disabled Skills"
                                                                        placeholder="Block specific tools (optional)"
                                                                        helperText="By default the key can call every enabled skill. Pick one or more here to BLOCK them for this key."
                                                                    />
                                                                )}
                                                            />
                                                        </Grid>
                                                        <Grid item xs={12} md={6}>
                                                            <Box>
                                                                <FormControlLabel
                                                                    control={
                                                                        <Switch
                                                                            size="small"
                                                                            checked={editNoRateLimit}
                                                                            onChange={(e) => setEditNoRateLimit(e.target.checked)}
                                                                        />
                                                                    }
                                                                    label="No Rate Limit"
                                                                />
                                                                {!editNoRateLimit && (
                                                                    <TextField
                                                                        fullWidth
                                                                        size="small"
                                                                        type="number"
                                                                        label="Rate Limit (req/min)"
                                                                        value={editKeyRateLimitRequests}
                                                                        onChange={(e) => setEditKeyRateLimitRequests(parseInt(e.target.value))}
                                                                        sx={{ mt: 1 }}
                                                                    />
                                                                )}
                                                            </Box>
                                                        </Grid>
                                                        <Grid item xs={12} md={6}>
                                                            <Box>
                                                                <FormControlLabel
                                                                    control={
                                                                        <Switch
                                                                            size="small"
                                                                            checked={editNoTokenLimit}
                                                                            onChange={(e) => setEditNoTokenLimit(e.target.checked)}
                                                                        />
                                                                    }
                                                                    label="No Token Limit"
                                                                />
                                                                {!editNoTokenLimit && (
                                                                    <TextField
                                                                        fullWidth
                                                                        size="small"
                                                                        type="number"
                                                                        label="Token Limit (tokens/day)"
                                                                        value={editKeyRateLimitTokens}
                                                                        onChange={(e) => setEditKeyRateLimitTokens(parseInt(e.target.value))}
                                                                        sx={{ mt: 1 }}
                                                                    />
                                                                )}
                                                            </Box>
                                                        </Grid>
                                                        <Grid item xs={12}>
                                                            <Box sx={{ display: 'flex', gap: 1 }}>
                                                                <Button
                                                                    variant="contained"
                                                                    onClick={handleUpdateApiKey}
                                                                    startIcon={<SaveIcon />}
                                                                >
                                                                    Update Key
                                                                </Button>
                                                                <Button
                                                                    variant="outlined"
                                                                    onClick={() => setEditingKey(null)}
                                                                >
                                                                    Cancel
                                                                </Button>
                                                            </Box>
                                                        </Grid>
                                                    </Grid>
                                                </Card>
                                            )}

                                            {/* API Keys List */}
                                            {apiKeys.length === 0 ? (
                                                <Box sx={{ textAlign: 'center', py: 4 }}>
                                                    <VpnKeyIcon sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
                                                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                                                        No API keys created yet. Create one to get started.
                                                    </Typography>
                                                </Box>
                                            ) : (
                                                <TableContainer sx={{ overflowX: { xs: 'visible', md: 'auto' } }}>
                                                    <Table size="small" className="ms-stacked" sx={stackedTableSx(['Name', 'Key', 'Secret', 'Permissions', 'Limits', 'Status', 'Tokens today', 'Created', 'Actions'])}>
                                                        <TableHead>
                                                            <TableRow>
                                                                <TableCell>Name</TableCell>
                                                                <TableCell>API Key</TableCell>
                                                                <TableCell>API Secret</TableCell>
                                                                <TableCell>Permissions</TableCell>
                                                                <TableCell>Rate Limits</TableCell>
                                                                <TableCell>Status</TableCell>
                                                                <TableCell>Token Usage</TableCell>
                                                                <TableCell>Created</TableCell>
                                                                <TableCell>Actions</TableCell>
                                                            </TableRow>
                                                        </TableHead>
                                                        <TableBody>
                                                            {apiKeys.map((key) => (
                                                                <TableRow key={key.id}>
                                                                    <TableCell>{key.name}</TableCell>
                                                                    <TableCell>
                                                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, fontFamily: 'monospace', fontSize: '0.7rem' }}>
                                                                            {showSecrets[key.id] ? key.key : `${key.key?.substring(0, 12)}...`}
                                                                            <Tooltip title={showSecrets[key.id] ? "Hide" : "Show"}>
                                                                                <IconButton size="small" onClick={() => setShowSecrets(prev => ({ ...prev, [key.id]: !prev[key.id] }))}>
                                                                                    {showSecrets[key.id] ? <VisibilityOffIcon sx={{ fontSize: 12 }} /> : <VisibilityIcon sx={{ fontSize: 12 }} />}
                                                                                </IconButton>
                                                                            </Tooltip>
                                                                            <Tooltip title="Copy">
                                                                                <IconButton size="small" onClick={() => copyToClipboard(key.key)}>
                                                                                    <ContentCopyIcon sx={{ fontSize: 12 }} />
                                                                                </IconButton>
                                                                            </Tooltip>
                                                                        </Box>
                                                                    </TableCell>
                                                                    <TableCell>
                                                                        {key.bearerOnly ? (
                                                                            <Chip label="Bearer Only" size="small" color="info" sx={{ fontSize: '0.65rem', height: 20 }} />
                                                                        ) : (
                                                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, fontFamily: 'monospace', fontSize: '0.7rem' }}>
                                                                                {showSecrets[`${key.id}-secret`] ? (key.secret || '(Not stored)') : '•'.repeat(16)}
                                                                                <Tooltip title={showSecrets[`${key.id}-secret`] ? "Hide" : "Show"}>
                                                                                    <IconButton size="small" onClick={() => setShowSecrets(prev => ({ ...prev, [`${key.id}-secret`]: !prev[`${key.id}-secret`] }))}>
                                                                                        {showSecrets[`${key.id}-secret`] ? <VisibilityOffIcon sx={{ fontSize: 12 }} /> : <VisibilityIcon sx={{ fontSize: 12 }} />}
                                                                                    </IconButton>
                                                                                </Tooltip>
                                                                                {key.secret && (
                                                                                    <Tooltip title="Copy">
                                                                                        <IconButton size="small" onClick={() => copyToClipboard(key.secret)}>
                                                                                            <ContentCopyIcon sx={{ fontSize: 12 }} />
                                                                                        </IconButton>
                                                                                    </Tooltip>
                                                                                )}
                                                                            </Box>
                                                                        )}
                                                                    </TableCell>
                                                                    <TableCell>
                                                                        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                                                                            {key.permissions?.map(p => (
                                                                                <Chip key={p} label={p} size="small" variant="outlined" sx={{ fontSize: '0.65rem', height: 20 }} />
                                                                            ))}
                                                                        </Box>
                                                                    </TableCell>
                                                                    <TableCell sx={{ fontSize: '0.75rem' }}>
                                                                        {key.rateLimitRequests ? `${key.rateLimitRequests}/min` : 'No Limit'}
                                                                        <br />
                                                                        {key.rateLimitTokens ? `${(key.rateLimitTokens / 1000).toFixed(0)}k/day` : 'No Limit'}
                                                                    </TableCell>
                                                                    <TableCell>
                                                                        <Chip
                                                                            label={key.active ? (key.stats?.isActive ? 'Active' : 'Idle') : 'Revoked'}
                                                                            size="small"
                                                                            color={key.active ? (key.stats?.isActive ? 'success' : 'default') : 'error'}
                                                                            sx={{ fontSize: '0.7rem', height: 20 }}
                                                                        />
                                                                    </TableCell>
                                                                    <TableCell sx={{ fontSize: '0.75rem' }}>
                                                                        {key.rateLimitTokens ? (
                                                                            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                                                                                <Box>
                                                                                    {key.stats?.dailyTokens?.toLocaleString() || 0} / {(key.rateLimitTokens / 1000).toFixed(0)}k
                                                                                </Box>
                                                                                <Box sx={{ width: '100%', bgcolor: 'var(--bg-hover)', borderRadius: 1, height: 4, overflow: 'hidden' }}>
                                                                                    <Box sx={{
                                                                                        width: `${Math.min(100, key.stats?.tokenUsagePercentage || 0)}%`,
                                                                                        height: '100%',
                                                                                        bgcolor: (key.stats?.tokenUsagePercentage || 0) > 90 ? 'error.main' :
                                                                                                 (key.stats?.tokenUsagePercentage || 0) > 70 ? 'warning.main' : 'success.main',
                                                                                        transition: 'width 0.3s ease'
                                                                                    }} />
                                                                                </Box>
                                                                                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                                                                                    {key.stats?.tokenUsagePercentage || 0}%
                                                                                </Typography>
                                                                            </Box>
                                                                        ) : (
                                                                            <Box sx={{ color: 'text.secondary' }}>
                                                                                {key.stats?.dailyTokens?.toLocaleString() || 0}
                                                                                <br />
                                                                                <Typography variant="caption">No Limit</Typography>
                                                                            </Box>
                                                                        )}
                                                                    </TableCell>
                                                                    <TableCell sx={{ fontSize: '0.75rem' }}>
                                                                        {new Date(key.createdAt).toLocaleDateString()}
                                                                    </TableCell>
                                                                    <TableCell>
                                                                        <Box sx={{ display: 'flex', gap: 0.5 }}>
                                                                            <Tooltip title="Edit">
                                                                                <IconButton
                                                                                    size="small"
                                                                                    onClick={() => handleStartEditApiKey(key)}
                                                                                    color="primary"
                                                                                >
                                                                                    <EditIcon sx={{ fontSize: 16 }} />
                                                                                </IconButton>
                                                                            </Tooltip>
                                                                            <Tooltip title={key.active ? "Revoke" : "Activate"}>
                                                                                <IconButton
                                                                                    size="small"
                                                                                    onClick={() => handleToggleApiKeyActive(key.id, key.active)}
                                                                                >
                                                                                    {key.active ? <StopIcon sx={{ fontSize: 16 }} /> : <PlayArrowIcon sx={{ fontSize: 16 }} />}
                                                                                </IconButton>
                                                                            </Tooltip>
                                                                            <Tooltip title="Clear Token Usage">
                                                                                <IconButton
                                                                                    size="small"
                                                                                    onClick={() => handleClearApiKeyUsage(key.id, key.name)}
                                                                                    color="warning"
                                                                                >
                                                                                    <RestartAltIcon sx={{ fontSize: 16 }} />
                                                                                </IconButton>
                                                                            </Tooltip>
                                                                            <Tooltip title="Delete">
                                                                                <IconButton
                                                                                    size="small"
                                                                                    onClick={() => handleDeleteApiKey(key.id, key.name)}
                                                                                    color="error"
                                                                                >
                                                                                    <DeleteIcon sx={{ fontSize: 16 }} />
                                                                                </IconButton>
                                                                            </Tooltip>
                                                                        </Box>
                                                                    </TableCell>
                                                                </TableRow>
                                                            ))}
                                                        </TableBody>
                                                    </Table>
                                                </TableContainer>
                                            )}
                                        </CardContent>
                                    </Card>
                                </Grid>
                            </Grid>
                        )}

                        {/* Docs Tab */}
                        {visibleTabOrder[activeTab] === 4 && (
                            <div className="flex flex-col gap-4">
                                {/* Tailwind page header in the same vocabulary
                                    as the other rebuilt panels (Logs, Users,
                                    Apps, My Models). The accordions below
                                    inherit theme via Phase 3 MUI overrides. */}
                                <div
                                    className="flex items-center gap-3 rounded-xl border px-4 py-3"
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
                                {/* Left rail — section list. Sticky on desktop so the
                                    nav stays visible while the user reads a section. */}
                                <Box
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
                                </Box>

                                {/* Section pane — only the active section renders
                                    below; everything else is unmounted. */}
                                <Box sx={{ flex: 1, minWidth: 0, width: '100%' }}>
                                {/* Quick Start Guide */}
                                {activeDocSection === 'quick-start' && (
                                <Box sx={docSectionSx}>
                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Quick Start</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Get up and running in 3 steps</Typography>
                                            </Box>
                                        </Box>

                                    </Box>
                                    <Box sx={docSectionBodySx}>
                                        {/* Condensed 3-step flow */}
                                        <Grid container spacing={2}>
                                            <Grid item xs={12} md={4}>
                                                <Box sx={{ p: 2, bgcolor: 'var(--accent-muted)', borderRadius: 2, height: '100%', border: '1px solid var(--accent-muted)' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                                                        <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'var(--accent-primary)', color: 'var(--accent-ink, #fff)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700 }}>1</Box>
                                                        <Typography sx={{ fontWeight: 600, fontSize: '0.85rem' }}>Load Model</Typography>
                                                    </Box>
                                                    <Typography variant="body2" sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                                                        <strong style={{ color: 'var(--text-primary)' }}>Discover</strong> → Download → <strong style={{ color: 'var(--text-primary)' }}>My Models</strong> → Load
                                                        <span style={{ display: 'block', marginTop: 2, fontSize: '0.72rem' }}>Filter Discover by <em>Runs on</em> to see only models an installed engine can run; manage engines (on/off, upgrade, uninstall) under My Models → Inference engines.</span>
                                                    </Typography>
                                                </Box>
                                            </Grid>
                                            <Grid item xs={12} md={4}>
                                                <Box sx={{ p: 2, bgcolor: 'var(--accent-muted)', borderRadius: 2, height: '100%', border: '1px solid var(--accent-muted)' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                                                        <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'var(--accent-primary)', color: 'var(--accent-ink, #fff)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700 }}>2</Box>
                                                        <Typography sx={{ fontWeight: 600, fontSize: '0.85rem' }}>Choose Interface</Typography>
                                                    </Box>
                                                    <Typography variant="body2" sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                                                        <strong style={{ color: 'var(--text-primary)' }}>AI Chat</strong> for web • <strong style={{ color: 'var(--text-primary)' }}>omp</strong> for terminal • <strong style={{ color: 'var(--text-primary)' }}>API</strong> for code
                                                    </Typography>
                                                </Box>
                                            </Grid>
                                            <Grid item xs={12} md={4}>
                                                <Box sx={{ p: 2, bgcolor: 'rgba(34, 197, 94, 0.08)', borderRadius: 2, height: '100%', border: '1px solid rgba(34, 197, 94, 0.15)' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                                                        <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'var(--accent-primary)', color: 'var(--accent-ink, #fff)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700 }}>3</Box>
                                                        <Typography sx={{ fontWeight: 600, fontSize: '0.85rem' }}>Create API Key</Typography>
                                                    </Box>
                                                    <Typography variant="body2" sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                                                        <strong style={{ color: 'var(--text-primary)' }}>API Keys</strong> tab → Create → Copy credentials
                                                    </Typography>
                                                </Box>
                                            </Grid>
                                        </Grid>

                                        {/* Interface quick reference */}
                                        <Box sx={{ mt: 2.5, p: 2, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <TableContainer>
                                                <Table size="small" sx={compactTableSx}>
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
                                        <Box sx={{ mt: 2, p: 1.75, bgcolor: 'rgba(56, 189, 248, 0.06)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.82rem', mb: 0.5 }}>It remembers and gets faster ✨</Typography>
                                            <Typography variant="body2" sx={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                                                As you work (web <em>or</em> omp), the assistant keeps one living <strong style={{ color: 'var(--text-primary)' }}>core memory</strong> per kind of work — research, coding, security analysis, data analysis, documents, media, automations. Each finished task updates that theme&apos;s stats, proven approach and lessons, and from the second task on the model rewrites the theme&apos;s playbook. The next task of the same kind starts from it, so repeat work needs fewer tool calls. A plain question or greeting recalls nothing. Browse, pause, add your own guidance to, or reset a theme in the <strong style={{ color: 'var(--text-primary)' }}>Memory</strong> tab; turn it off with the <strong style={{ color: 'var(--text-primary)' }}>Core memory</strong> switch in the chat app&apos;s Settings. omp shares the same memory.
                                            </Typography>
                                        </Box>

                                    </Box>
                                </Box>
                                )}

                                {/* API Builder */}
                                {activeDocSection === 'api-builder' && (

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>API Code Builder</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Generate code snippets for any endpoint</Typography>
                                            </Box>
                                        </Box>


                                    </Box>

                                    <Box sx={docSectionBodySx}>
                                        <Box sx={{ p: 2, bgcolor: 'var(--bg-tertiary)', border: '1px solid var(--border-secondary)', borderRadius: 2 }}>
                                            <Grid container spacing={2}>
                                                <Grid item xs={12} md={6}>
                                                    <FormControl fullWidth size="small">
                                                        <InputLabel>Endpoint</InputLabel>
                                                        <Select
                                                            value={apiBuilderEndpoint || '/api/chat'}
                                                            onChange={(e) => setApiBuilderEndpoint(e.target.value)}
                                                            label="Endpoint"
                                                        >
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Chat & Completion ───</MenuItem>
                                                            <MenuItem value="/api/chat">POST /api/chat - Simple Chat</MenuItem>
                                                            <MenuItem value="/api/chat/stream">POST /api/chat/stream - Streaming Chat (SSE)</MenuItem>
                                                            <MenuItem value="/api/chat/upload">POST /api/chat/upload - Upload File for Chat</MenuItem>
                                                            <MenuItem value="/api/attachments/:id">GET /api/attachments/:id - Fetch Attachment Bytes</MenuItem>
                                                            <MenuItem value="/api/attachments/:id/meta">GET /api/attachments/:id/meta - Fetch Attachment Metadata</MenuItem>
                                                            <MenuItem value="/api/complete">POST /api/complete - Text Completion</MenuItem>
                                                            <MenuItem value="/api/chat/continuation/:conversationId">GET /api/chat/continuation/:id - Get Continuation Queue</MenuItem>
                                                            <MenuItem value="/api/chat/continuation/:conversationId/delete">DELETE /api/chat/continuation/:id - Clear Continuation Queue</MenuItem>
                                                            <MenuItem value="/api/chat/capacity">GET /api/chat/capacity - Free Slots per Loaded Model</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Authentication ───</MenuItem>
                                                            <MenuItem value="/api/auth/has-users">GET /api/auth/has-users - Check If Users Exist</MenuItem>
                                                            <MenuItem value="/api/auth/register">POST /api/auth/register - Register User</MenuItem>
                                                            <MenuItem value="/api/auth/login">POST /api/auth/login - Login</MenuItem>
                                                            <MenuItem value="/api/auth/logout">POST /api/auth/logout - Logout</MenuItem>
                                                            <MenuItem value="/api/auth/me">GET /api/auth/me - Get Current User</MenuItem>
                                                            <MenuItem value="/api/auth/password">PUT /api/auth/password - Change Password</MenuItem>
                                                            <MenuItem value="/api/auth/reset-password">POST /api/auth/reset-password - Reset Password (Self-Service)</MenuItem>
                                                            <MenuItem value="/api/me/preferences">GET/PUT /api/me/preferences - Per-User UI Preferences</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Models ───</MenuItem>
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
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Downloads ───</MenuItem>
                                                            <MenuItem value="/api/downloads">GET /api/downloads - List Active Downloads</MenuItem>
                                                            <MenuItem value="/api/downloads/:downloadId">DELETE /api/downloads/:id - Cancel Download</MenuItem>
                                                            <MenuItem value="/api/downloads/partial">GET /api/downloads/partial - List Incomplete Downloads</MenuItem>
                                                            <MenuItem value="/api/models/:name/partial">DELETE /api/models/:modelName/partial - Discard Incomplete Download</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Instances ───</MenuItem>
                                                            <MenuItem value="/api/sglang/instances">GET /api/sglang/instances - List sglang Instances</MenuItem>
                                                            <MenuItem value="/api/sglang/instances/:name">DELETE /api/sglang/instances/:modelName - Stop sglang Instance</MenuItem>
                                                            <MenuItem value="/api/sglang/instances/:name/slots">GET /api/sglang/instances/:modelName/slots - Get KV Cache Slots</MenuItem>
                                                            <MenuItem value="/api/sglang/instances/:name/slots/clear">POST /api/sglang/instances/:name/slots/clear - Clear KV Cache</MenuItem>
                                                            <MenuItem value="/api/instances/live-stats">GET /api/instances/live-stats - Live Model Statistics</MenuItem>
                                                            <MenuItem value="/api/llamacpp/instances">GET /api/llamacpp/instances - List llama.cpp Instances</MenuItem>
                                                            <MenuItem value="/api/llamacpp/instances/:name">DELETE /api/llamacpp/instances/:modelName - Stop llama.cpp Instance</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── System Prompts ───</MenuItem>
                                                            <MenuItem value="/api/system-prompts">GET /api/system-prompts - List System Prompts</MenuItem>
                                                            <MenuItem value="/api/system-prompts/:modelName">GET /api/system-prompts/:name - Get System Prompt</MenuItem>
                                                            <MenuItem value="/api/system-prompts/:modelName/update">PUT /api/system-prompts/:name - Update System Prompt</MenuItem>
                                                            <MenuItem value="/api/system-prompts/:modelName/delete">DELETE /api/system-prompts/:name - Delete System Prompt</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── System ───</MenuItem>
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
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Search & Web Scraping ───</MenuItem>
                                                            <MenuItem value="/api/search">GET /api/search - Web Search</MenuItem>
                                                            <MenuItem value="/api/url/fetch">POST /api/url/fetch - Fetch URLs (Chat Feature)</MenuItem>
                                                            <MenuItem value="/api/playwright/fetch">POST /api/playwright/fetch - Fetch Webpage (Playwright)</MenuItem>
                                                            <MenuItem value="/api/playwright/interact">POST /api/playwright/interact - Interact with Page</MenuItem>
                                                            <MenuItem value="/api/playwright/status">GET /api/playwright/status - Playwright Status</MenuItem>
                                                            <MenuItem value="/api/link-preview">GET /api/link-preview - Page Preview Image</MenuItem>
                                                            <MenuItem value="/api/browser-agent/shots/:runId/:file">GET /api/browser-agent/shots/:runId/:file - Browser Agent Screenshot</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Conversations ───</MenuItem>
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
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Apps Management ───</MenuItem>
                                                            <MenuItem value="/api/apps">GET /api/apps - List Apps</MenuItem>
                                                            <MenuItem value="/api/apps/:name/start">POST /api/apps/:name/start - Start App</MenuItem>
                                                            <MenuItem value="/api/apps/:name/stop">POST /api/apps/:name/stop - Stop App</MenuItem>
                                                            <MenuItem value="/api/apps/:name/restart">POST /api/apps/:name/restart - Restart App</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Agents ───</MenuItem>
                                                            <MenuItem value="/api/agents">GET /api/agents - List Agents</MenuItem>
                                                            <MenuItem value="/api/agents/create">POST /api/agents - Create Agent</MenuItem>
                                                            <MenuItem value="/api/agents/:id">GET /api/agents/:id - Get Agent</MenuItem>
                                                            <MenuItem value="/api/agents/:id/update">PUT /api/agents/:id - Update Agent</MenuItem>
                                                            <MenuItem value="/api/agents/:id/delete">DELETE /api/agents/:id - Delete Agent</MenuItem>
                                                            <MenuItem value="/api/agents/:id/regenerate-key">POST /api/agents/:id/regenerate-key - Regenerate Agent Key</MenuItem>
                                                            <MenuItem value="/api/agent-permissions">GET/PUT /api/agent-permissions - Manage Agent Permissions</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Skills ───</MenuItem>
                                                            <MenuItem value="/api/skills">GET /api/skills - List Skills</MenuItem>
                                                            <MenuItem value="/api/skills/create">POST /api/skills - Create Skill</MenuItem>
                                                            <MenuItem value="/api/skills/:id">GET /api/skills/:id - Get Skill</MenuItem>
                                                            <MenuItem value="/api/skills/:id/update">PUT /api/skills/:id - Update Skill</MenuItem>
                                                            <MenuItem value="/api/skills/:id/delete">DELETE /api/skills/:id - Delete Skill</MenuItem>
                                                            <MenuItem value="/api/skills/:skillName/execute">POST /api/skills/:skillName/execute - Execute Skill</MenuItem>
                                                            <MenuItem value="/api/agents/skills/available">GET /api/agents/skills/available - Available Skills</MenuItem>
                                                            <MenuItem value="/api/agents/skills/discover">GET /api/agents/skills/discover - Discover Skills</MenuItem>
                                                            <MenuItem value="/api/agents/skills/recommend">POST /api/agents/skills/recommend - Recommend Skills</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Markdown Skills ───</MenuItem>
                                                            <MenuItem value="/api/markdown-skills">GET /api/markdown-skills - List Markdown Skills</MenuItem>
                                                            <MenuItem value="/api/markdown-skills/create">POST /api/markdown-skills - Create Markdown Skill</MenuItem>
                                                            <MenuItem value="/api/markdown-skills/:id">GET /api/markdown-skills/:id - Get Markdown Skill</MenuItem>
                                                            <MenuItem value="/api/markdown-skills/:id/update">PUT /api/markdown-skills/:id - Update Markdown Skill</MenuItem>
                                                            <MenuItem value="/api/markdown-skills/:id/delete">DELETE /api/markdown-skills/:id - Delete Markdown Skill</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Tasks ───</MenuItem>
                                                            <MenuItem value="/api/tasks">GET /api/tasks - List Tasks</MenuItem>
                                                            <MenuItem value="/api/tasks/create">POST /api/tasks - Create Task</MenuItem>
                                                            <MenuItem value="/api/tasks/:id">GET /api/tasks/:id - Get Task</MenuItem>
                                                            <MenuItem value="/api/tasks/:id/update">PUT /api/tasks/:id - Update Task</MenuItem>
                                                            <MenuItem value="/api/tasks/:id/delete">DELETE /api/tasks/:id - Delete Task</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── File Operations ───</MenuItem>
                                                            <MenuItem value="/api/agent/file/read">POST /api/agent/file/read - Read File</MenuItem>
                                                            <MenuItem value="/api/agent/file/write">POST /api/agent/file/write - Write File</MenuItem>
                                                            <MenuItem value="/api/agent/file/delete">POST /api/agent/file/delete - Delete File</MenuItem>
                                                            <MenuItem value="/api/agent/file/list">POST /api/agent/file/list - List Directory</MenuItem>
                                                            <MenuItem value="/api/agent/file/move">POST /api/agent/file/move - Move/Rename File</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── User Management (Admin) ───</MenuItem>
                                                            <MenuItem value="/api/users">GET /api/users - List Users</MenuItem>
                                                            <MenuItem value="/api/users/create">POST /api/users - Create User</MenuItem>
                                                            <MenuItem value="/api/users/invite">POST /api/users/invite - Invite User by Email</MenuItem>
                                                            <MenuItem value="/api/users/:id">PUT /api/users/:id - Update User</MenuItem>
                                                            <MenuItem value="/api/users/:id/disable">PUT /api/users/:id/disable - Disable User</MenuItem>
                                                            <MenuItem value="/api/users/:id/enable">PUT /api/users/:id/enable - Enable User</MenuItem>
                                                            <MenuItem value="/api/users/:id/delete">DELETE /api/users/:id - Delete User</MenuItem>
                                                            <MenuItem value="/api/users/:username/reset-password">POST /api/users/:username/reset-password - Admin Reset Password</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── API Keys (Admin) ───</MenuItem>
                                                            <MenuItem value="/api/api-keys">GET /api/api-keys - List API Keys</MenuItem>
                                                            <MenuItem value="/api/api-keys/create">POST /api/api-keys - Create API Key</MenuItem>
                                                            <MenuItem value="/api/api-keys/:id">PUT /api/api-keys/:id - Update API Key</MenuItem>
                                                            <MenuItem value="/api/api-keys/:id/revoke">POST /api/api-keys/:id/revoke - Revoke API Key</MenuItem>
                                                            <MenuItem value="/api/api-keys/:id/delete">DELETE /api/api-keys/:id - Delete API Key</MenuItem>
                                                            <MenuItem value="/api/api-keys/:id/clear-usage">POST /api/api-keys/:id/clear-usage - Clear Usage Stats</MenuItem>
                                                            <MenuItem value="/api/api-keys/:id/stats">GET /api/api-keys/:id/stats - Get Key Stats</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── omp (Terminal Agent) ───</MenuItem>
                                                            <MenuItem value="/api/omp/install">GET /api/omp/install - omp auto-installer (curl | bash)</MenuItem>
                                                            <MenuItem value="/api/omp/install.ps1">GET /api/omp/install.ps1 - omp auto-installer for native Windows (PowerShell, no WSL)</MenuItem>
                                                            <MenuItem value="/api/omp/extension/modelserver.ts">GET /api/omp/extension/modelserver.ts - omp extension source</MenuItem>
                                                            <MenuItem value="/api/omp/extension/package.json">GET /api/omp/extension/package.json - omp extension manifest</MenuItem>
                                                            <MenuItem value="/api/omp/pair">GET /api/omp/pair - Two-Model Pair Status for omp</MenuItem>
                                                            <MenuItem value="/api/omp/assistant/jobs">POST /api/omp/assistant/jobs - Hand Jobs to the Assistant Model</MenuItem>
                                                            <MenuItem value="/api/omp/assistant/jobs/get">GET /api/omp/assistant/jobs - Poll / Await Assistant Results</MenuItem>
                                                            <MenuItem value="/api/omp/summarize">POST /api/omp/summarize - Compaction Summary on the Fast Model</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Sandbox Workspaces ───</MenuItem>
                                                            <MenuItem value="/api/agent-workspaces">GET /api/agent-workspaces - List Sandbox Workspaces</MenuItem>
                                                            <MenuItem value="/api/agent-workspaces/file">GET/POST /api/agent-workspaces/file - Download / Upload Workspace File</MenuItem>
                                                            <MenuItem value="/api/agent-workspaces/inventory">GET /api/agent-workspaces/inventory - Workspace File Inventory</MenuItem>
                                                            <MenuItem value="/api/agent-workspaces/:owner/:bucket">DELETE /api/agent-workspaces/:owner/:bucket - Delete Workspace</MenuItem>
                                                            <MenuItem value="/api/agent-workspaces/clear">DELETE /api/agent-workspaces - Clear All Workspaces</MenuItem>
                                                            <MenuItem disabled sx={{ fontWeight: 600, opacity: 1 }}>─── Automation & Chips ───</MenuItem>
                                                            <MenuItem value="/api/automations">GET/POST /api/automations - List / Create Automation</MenuItem>
                                                            <MenuItem value="/api/automations/:id">GET /api/automations/:id - Get Automation</MenuItem>
                                                            <MenuItem value="/api/automations/:id/update">PUT /api/automations/:id - Update Automation</MenuItem>
                                                            <MenuItem value="/api/automations/:id/delete">DELETE /api/automations/:id - Delete Automation</MenuItem>
                                                            <MenuItem value="/api/automations/:id/enable">POST /api/automations/:id/enable - Enable / Disable</MenuItem>
                                                            <MenuItem value="/api/automations/:id/archive">POST /api/automations/:id/archive - Archive / Unarchive</MenuItem>
                                                            <MenuItem value="/api/automations/:id/run">POST /api/automations/:id/run - Run (SSE live frames)</MenuItem>
                                                            <MenuItem value="/api/automations/:id/run-sync">POST /api/automations/:id/run-sync - Run (final JSON)</MenuItem>
                                                            <MenuItem value="/api/automations/build">POST /api/automations/build - Build from Prompt (LLM)</MenuItem>
                                                            <MenuItem value="/api/automations/:id/edit">POST /api/automations/:id/edit - Edit with LLM (preview + diff)</MenuItem>
                                                            <MenuItem value="/api/automations/:id/test">POST /api/automations/:id/test - Test-Run + Self-Repair</MenuItem>
                                                            <MenuItem value="/api/automations/:id/runs">GET /api/automations/:id/runs - Run History</MenuItem>
                                                            <MenuItem value="/api/automations/:id/runs/delete">DELETE /api/automations/:id/runs - Clear Run History</MenuItem>
                                                            <MenuItem value="/api/automations/:id/webhook-token">POST /api/automations/:id/webhook-token - Mint Webhook Token</MenuItem>
                                                            <MenuItem value="/api/automations/webhook/:token">POST /api/automations/webhook/:token - Public Webhook Trigger</MenuItem>
                                                            <MenuItem value="/api/automations/events">GET /api/automations/events - Live Run Frames (SSE)</MenuItem>
                                                            <MenuItem value="/api/automations/runs/:runId">GET /api/automations/runs/:runId - One Run + Node Outputs</MenuItem>
                                                            <MenuItem value="/api/automations/runs/:runId/stop">POST /api/automations/runs/:runId/stop - Stop a Live Run</MenuItem>
                                                            <MenuItem value="/api/automations/runs/:runId/artifacts/:name">GET /api/automations/runs/:runId/artifacts/:name - Download Run Artifact</MenuItem>
                                                            <MenuItem value="/api/node-types">GET/POST /api/node-types - List / Create Node Types</MenuItem>
                                                            <MenuItem value="/api/node-types/builtin">GET /api/node-types/builtin - Built-in Palette</MenuItem>
                                                            <MenuItem value="/api/node-types/:id">GET /api/node-types/:id - Get Node Type</MenuItem>
                                                            <MenuItem value="/api/node-types/:id/update">PUT /api/node-types/:id - Update Node Type</MenuItem>
                                                            <MenuItem value="/api/node-types/:id/delete">DELETE /api/node-types/:id - Delete Node Type</MenuItem>
                                                            <MenuItem value="/api/node-types/build">POST /api/node-types/build - LLM-Drafted Node Type</MenuItem>
                                                            <MenuItem value="/api/chips">GET/POST /api/chips - List / Create Chips</MenuItem>
                                                            <MenuItem value="/api/chips/kinds">GET /api/chips/kinds - Valid Chip Kinds</MenuItem>
                                                            <MenuItem value="/api/chips/:id/update">PUT /api/chips/:id - Update Chip</MenuItem>
                                                            <MenuItem value="/api/chips/:id/delete">DELETE /api/chips/:id - Delete Chip</MenuItem>
                                                            <MenuItem value="/api/chips/build">POST /api/chips/build - LLM-Drafted Chip</MenuItem>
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
                                            <Box sx={{
                                                mt: 2,
                                                bgcolor: 'var(--bg-primary)',
                                                border: '1px solid var(--border-primary)',
                                                p: 2,
                                                borderRadius: 1,
                                                position: 'relative',
                                            }}>
                                                <IconButton
                                                    size="small"
                                                    sx={{
                                                        position: 'absolute', top: 8, right: 8,
                                                        color: 'var(--text-tertiary)',
                                                        '&:hover': {
                                                            color: 'var(--accent-primary)',
                                                            bgcolor: 'var(--bg-hover)',
                                                        },
                                                    }}
                                                    onClick={() => copyToClipboard(getApiBuilderCode())}
                                                >
                                                    <ContentCopyIcon sx={{ fontSize: 16 }} />
                                                </IconButton>
                                                <pre style={{
                                                    margin: 0,
                                                    color: 'var(--accent-primary)',
                                                    fontSize: '0.75rem',
                                                    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
                                                    overflow: 'auto',
                                                    paddingRight: 40,
                                                }}>
                                                    {getApiBuilderCode()}
                                                </pre>
                                            </Box>
                                        </Box>


                                    </Box>

                                </Box>

                                )}


                                {/* omp setup */}
                                {activeDocSection === 'omp-setup' && (

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>omp setup</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Install omp (omp.sh) and connect it to this server</Typography>
                                            </Box>
                                        </Box>


                                    </Box>

                                    <Box sx={docSectionBodySx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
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
                                                    <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                                        <Typography sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>1. Pick a bearer-mode API key</Typography>
                                                        {bearerKeys.length === 0 ? (
                                                            <Box sx={{ p: 1.25, bgcolor: 'rgba(251, 191, 36, 0.08)', borderRadius: 1, border: '1px solid rgba(251,191,36,0.2)' }}>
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

                                                    <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                                                            <Typography sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>2. One-liner install (curl | bash)</Typography>
                                                            {selectedKey && (
                                                                <Tooltip title="Copy full command (with cleartext key)">
                                                                    <IconButton size="small" onClick={() => copyToClipboard(cmdFull)}>
                                                                        <ContentCopyIcon sx={{ fontSize: 14 }} />
                                                                    </IconButton>
                                                                </Tooltip>
                                                            )}
                                                        </Box>
                                                        <Box sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.72rem', whiteSpace: 'pre-wrap' }}>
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

                                                    <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                                                            <Typography sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>2b. Windows install (PowerShell — no WSL)</Typography>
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
                                                        <Box sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.72rem', whiteSpace: 'pre-wrap' }}>
                                                            <span>{psCmdReveal}</span>
                                                        </Box>
                                                        <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'var(--text-secondary)' }}>
                                                            The script installs and configures everything end-to-end: the official prebuilt <code>omp.exe</code> into <code>%LOCALAPPDATA%\omp</code> on your user PATH (no Node, npm or Bun), the modelserver extension into <code>%USERPROFILE%\.omp\agent\extensions\modelserver</code>, this server&apos;s models as omp&apos;s default roles in <code>config.yml</code>, and persists <code>MODELSERVER_BASE_URL</code> / <code>MODELSERVER_API_KEY</code> to your user environment — so new terminals need nothing: just run <code>omp</code>. omp uses Git Bash when Git for Windows is installed and its own built-in shell otherwise (a <code>shellPath</code> pointing at the WSL launcher shim is removed). Idempotent — safe to re-run.
                                                        </Typography>
                                                    </Box>
                                                </>
                                            );
                                        })()}

                                        <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>3. Run</Typography>
                                            <Box sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.75rem' }}>
                                                <span>{`omp                       # interactive; picks up MODELSERVER_BASE_URL + MODELSERVER_API_KEY
omp -p "Reply with OK"     # one-shot check (add --mode json for an event stream)
omp --model modelserver/<model-name>   # pick a loaded model; /model switches inside omp`}</span>
                                            </Box>
                                        </Box>

                                        <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>What gets registered</Typography>
                                            <Table size="small" sx={compactTableSx}>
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
                                            <Box sx={{ mt: 1.25, p: 1.25, bgcolor: 'rgba(56, 189, 248, 0.06)', borderRadius: 1, border: '1px solid var(--accent-muted)' }}>
                                                <Typography sx={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                                                    <strong style={{ color: 'var(--text-primary)' }}>One persona across web + omp:</strong> create the bearer key while signed in to the web UI so it&apos;s tied to your account — then omp and the web chat share the <em>same</em> memory/persona (manage it in the <strong style={{ color: 'var(--text-primary)' }}>Memory</strong> tab). A key created without a session falls back to its own isolated memory. Don&apos;t share one bearer token across people — a shared token is a shared identity and a shared memory bucket.
                                                </Typography>
                                            </Box>
                                        </Box>

                                        <Box sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Manual install</Typography>
                                            <Typography variant="caption" sx={{ display: 'block', color: 'var(--text-secondary)', mb: 1 }}>
                                                Don&apos;t want to pipe to bash? Install omp yourself (<code>curl -fsSL https://omp.sh/install | sh</code>), drop <code>modelserver.ts</code> + <code>package.json</code> into <code>~/.omp/agent/extensions/modelserver/</code>, and pick the model with <code>/model</code>:
                                            </Typography>
                                            <Box sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.7rem', whiteSpace: 'pre-wrap' }}>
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


                                {/* Automation */}
                                {activeDocSection === 'automation' && (

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Automation</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>First-party visual workflow engine — built into the chat app, no external service</Typography>
                                            </Box>
                                        </Box>
                                    </Box>

                                    <Box sx={docSectionBodySx}>

                                        {/* Intro callout */}
                                        <Box sx={{ p: 1.5, mb: 2, bgcolor: 'var(--accent-muted)', borderRadius: 1.5, border: '1px solid var(--accent-muted)' }}>
                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75 }}>
                                                <CheckCircleIcon sx={{ fontSize: 18, color: 'var(--accent-primary)' }} />
                                                <Typography sx={{ fontSize: '0.85rem', fontWeight: 600 }}>Built in — no separate service</Typography>
                                            </Box>
                                            <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                                Open <strong style={{ color: 'var(--text-primary)' }}>Automations</strong> (below <strong style={{ color: 'var(--text-primary)' }}>New chat</strong> in the chat sidebar) to drag-and-drop a workflow on a visual canvas. Workflows run <strong style={{ color: 'var(--text-primary)' }}>manually</strong>, on a <strong style={{ color: 'var(--text-primary)' }}>schedule</strong>, by inbound <strong style={{ color: 'var(--text-primary)' }}>webhook</strong>, on a system <strong style={{ color: 'var(--text-primary)' }}>event</strong>, or when a <strong style={{ color: 'var(--text-primary)' }}>Telegram / Slack</strong> message arrives. Everything runs in-process and reuses this server&apos;s auth, models, and skill catalog.
                                            </Typography>
                                        </Box>

                                        {/* Palette groups */}
                                        <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Node palette</Typography>
                                            <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
                                                <TableBody>
                                                    <TableRow>
                                                        <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 130, whiteSpace: 'nowrap', verticalAlign: 'top' }}>Triggers</TableCell>
                                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>Manual / Run now, Schedule, Inbound Webhook, On Event, Loop</TableCell>
                                                    </TableRow>
                                                    <TableRow>
                                                        <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>Tools</TableCell>
                                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>Model / LLM call, Web Search, Fetch URL, Crawl Pages, HTTP Request, Parse JSON, Parse RSS / Atom Feed, Render HTML, Export File, SQLite Query, Render Chart, Plot Chart (PNG), Fetch Time Series, Create PDF, HTML to PDF, Create File, Script Block (Python), Run Tool / Skill, Track Changes, Database: Store, Database: Query</TableCell>
                                                    </TableRow>
                                                    <TableRow>
                                                        <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>Connectors</TableCell>
                                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>Telegram (on new message · send · get recent messages), Slack (on new message · send), Send File. Telegram and Slack auto-detect an upstream artifact and send it as a document.</TableCell>
                                                    </TableRow>
                                                    <TableRow>
                                                        <TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', verticalAlign: 'top' }}>Logic Gates</TableCell>
                                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>If / Else, Switch, Filter, Merge (branching — only these carry branch handles), plus the Delay / Wait and Set Variable utilities, which are not gates.</TableCell>
                                                    </TableRow>
                                                </TableBody>
                                            </Table>
                                        </Box>

                                        {/* Database nodes */}
                                        <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Database nodes — change tracking across runs</Typography>
                                            <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 1 }}>
                                                <strong style={{ color: 'var(--text-primary)' }}>Database: Store</strong> keeps a persistent per-workflow SQLite collection. Set a <strong style={{ color: 'var(--text-primary)' }}>Unique key</strong> field — with optional <em>ignore words</em>, <em>normalize</em>, and a comma-separated fallback like <code>link,post_title</code> — and the node deduplicates against everything it has already seen, emitting only the newly-seen records as <code>.new</code>. That makes it trivial to diff a feed run-over-run and act only on what changed.
                                            </Typography>
                                            <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                                <strong style={{ color: 'var(--text-primary)' }}>Database: Query</strong> reads rows back — recent-first, or a raw <code>SELECT</code> a model can generate — to feed a model, a Telegram message, or a file.
                                            </Typography>
                                        </Box>

                                        {/* Wiring nodes together */}
                                        <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Wiring nodes together</Typography>
                                            <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 0.75 } }}>
                                                <li>Reference upstream data with <code>{'{{nodes.<id>.field}}'}</code> tags. The config panel lists clickable tags from every upstream step — with the expected fields shown before a run, so you can wire a flow without executing it first.</li>
                                                <li><strong style={{ color: 'var(--text-primary)' }}>Logic gates</strong> support text operators: <code>equals</code>, <code>contains</code>, <code>starts with</code> / <code>ends with</code>, <code>regex</code>, <code>&gt;</code>, <code>&lt;</code>, <code>is-empty</code>, and more. Leave the &quot;Value to check&quot; blank and it defaults to the previous node&apos;s output.</li>
                                                <li>Independent nodes at the same depth — model calls included — run <strong style={{ color: 'var(--text-primary)' }}>in parallel</strong> (up to 8 at once; Database: Store and Track Changes steps take turns). Fan out, then <code>Merge</code> back together.</li>
                                                <li>Node settings use <strong style={{ color: 'var(--text-primary)' }}>chips</strong>, not raw <code>{'{{}}'}</code> or dropdowns — pick a chip and it compiles to fields on the node; LLM-drafted custom chips come from <code>POST /api/chips/build</code>.</li>
                                                <li>Each node has a <strong style={{ color: 'var(--text-primary)' }}>power toggle</strong> to disable it from running without removing it from the graph.</li>
                                                <li>Author inline Python with a <strong style={{ color: 'var(--text-primary)' }}>Script Block</strong> node, and fetch JS-heavy or bot-protected pages with <strong style={{ color: 'var(--text-primary)' }}>Fetch URL</strong> — it cascades from a fast HTTP get to a stealth fetcher to a full browser on its own.</li>
                                                <li>A webhook run&apos;s input is <code>{'{ body, query, receivedAt }'}</code> — reference fields as <code>{'{{input.body.<field>}}'}</code>.</li>
                                                <li><strong style={{ color: 'var(--text-primary)' }}>Loop / Map</strong> runs a step over up to 50 items at 1–8 concurrency.</li>
                                                <li><strong style={{ color: 'var(--text-primary)' }}>Track Changes</strong> snapshots one source per key and reports a readable diff; volatile tokens (session ids, timestamps) are ignored, and a page with no usable content fails the step instead of being stored.</li>
                                                <li>A failed fetch — or a page that returned no real content — <strong style={{ color: 'var(--text-primary)' }}>fails its node</strong> instead of flowing downstream as data, so a monitor never alerts on an error page.</li>
                                                <li>Exception: a source that fails while feeding only <strong style={{ color: 'var(--text-primary)' }}>Merge</strong> steps is skipped and the run goes on with the other sources (the run&apos;s health check names it); if every source of a Merge fails, the run fails.</li>
                                                <li>Every run (scheduled ones included) gets a <strong style={{ color: 'var(--text-primary)' }}>health check</strong>: empty results are flagged, and delivery steps a gate skipped are reported as UNVERIFIED. Build / edit also runs a static validator that auto-repairs common wiring mistakes before saving.</li>
                                            </Box>
                                        </Box>

                                        {/* Example flow */}
                                        <Box sx={{ mb: 2, p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Example — change-monitor flow</Typography>
                                            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5, mb: 1 }}>
                                                <Chip label="Schedule" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                                <Chip label="HTTP Request (API)" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                                <Chip label="Parse JSON" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                                <Chip label="Database: Store (key)" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(34,197,94,0.15)', color: 'var(--success)', border: '1px solid rgba(34,197,94,0.25)' }} />
                                                <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                                <Chip label="If/Else (new is not empty)" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(251,191,36,0.15)', color: 'var(--warning)', border: '1px solid rgba(251,191,36,0.25)' }} />
                                                <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                                <Chip label="Model" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>→</Typography>
                                                <Chip label="Telegram" size="small" sx={{ height: 22, fontSize: '0.68rem', bgcolor: 'rgba(59,130,246,0.15)', color: 'var(--accent-secondary)', border: '1px solid rgba(59,130,246,0.25)' }} />
                                            </Box>
                                            <Typography sx={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                                Poll an API on a schedule, parse it, store records under a unique key so only newly-seen items pass, then summarize the changes with a model and push the result to Telegram.
                                            </Typography>
                                        </Box>

                                        {/* Run via API */}
                                        <Box sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Run via the API</Typography>
                                            <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 1 }}>
                                                Workflows are scriptable too — trigger one and get the final JSON back synchronously, or manage them via CRUD (requires the <code>automation</code> permission):
                                            </Typography>
                                            <Box sx={{ bgcolor: 'rgba(0,0,0,0.4)', p: 1.5, borderRadius: 1, fontFamily: 'monospace', fontSize: '0.72rem', whiteSpace: 'pre-wrap' }}>
                                                <span>{`# Run a workflow
POST ${baseUrl}/api/automations/:id/run        # SSE live frames (node spinners, edges)
POST ${baseUrl}/api/automations/:id/run-sync   # final JSON only (no streaming)

# CRUD
GET    ${baseUrl}/api/automations          # list
POST   ${baseUrl}/api/automations          # create  { name, nodes, edges }
GET    ${baseUrl}/api/automations/:id      # fetch
PUT    ${baseUrl}/api/automations/:id      # update
DELETE ${baseUrl}/api/automations/:id      # delete

# Build / edit / test with an LLM
POST   ${baseUrl}/api/automations/build       # { prompt, test? }  draft a workflow from a prompt
POST   ${baseUrl}/api/automations/:id/edit    # { prompt, base?, test? }  -> { proposed, diff, changelog, notes, noChange } (preview, does not save)
POST   ${baseUrl}/api/automations/:id/test    # test-run + self-repair; saves the repaired graph unless { apply: false }

# Lifecycle
POST   ${baseUrl}/api/automations/:id/enable  # { enabled } enable/disable
POST   ${baseUrl}/api/automations/:id/archive # archive/unarchive

# Run history
GET    ${baseUrl}/api/automations/:id/runs    # list past runs (DELETE clears)
GET    ${baseUrl}/api/automations/runs/:runId # one run, with per-node outputs
POST   ${baseUrl}/api/automations/runs/:runId/stop  # abort a live run
GET    ${baseUrl}/api/automations/runs/:runId/artifacts/:name  # download a file the run produced
GET    ${baseUrl}/api/automations/events      # per-user SSE stream of live run frames

# Public webhook trigger (unauthenticated, token-gated, runs as the owner)
POST   ${baseUrl}/api/automations/:id/webhook-token  # mint/rotate the token (authed)
POST   ${baseUrl}/api/automations/webhook        # token in X-Webhook-Token header
POST   ${baseUrl}/api/automations/webhook/:token # fallback for senders without custom headers

# Chips — custom node-setting building blocks (require auth)
GET    ${baseUrl}/api/chips                 # list
POST   ${baseUrl}/api/chips                 # create
PUT    ${baseUrl}/api/chips/:id             # update
DELETE ${baseUrl}/api/chips/:id             # delete
GET    ${baseUrl}/api/chips/kinds           # valid chip kinds
POST   ${baseUrl}/api/chips/build           # LLM-drafted chip from a prompt

# Node-types — custom palette building blocks (require auth)
GET    ${baseUrl}/api/node-types            # list
POST   ${baseUrl}/api/node-types            # create
GET    ${baseUrl}/api/node-types/:id        # fetch
PUT    ${baseUrl}/api/node-types/:id        # update
DELETE ${baseUrl}/api/node-types/:id        # delete
POST   ${baseUrl}/api/node-types/build      # LLM-drafted node type from a prompt
GET    ${baseUrl}/api/node-types/builtin    # built-in palette`}</span>
                                            </Box>
                                        </Box>

                                    </Box>

                                </Box>

                                )}


                                {/* Web Search & URL Fetch */}
                                {activeDocSection === 'web-search' && (

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Web Search &amp; URL Fetch</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Native chat tools for browsing the open web and pulling URL content</Typography>
                                            </Box>
                                        </Box>


                                    </Box>

                                    <Box sx={docSectionBodySx}>

                                        {/* Intro callout — the model decides; no UI toggle. */}
                                        <Box sx={{ p: 1.5, mb: 2, bgcolor: 'var(--accent-muted)', borderRadius: 1.5, border: '1px solid var(--accent-muted)' }}>
                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75 }}>
                                                <CheckCircleIcon sx={{ fontSize: 18, color: 'var(--accent-primary)' }} />
                                                <Typography sx={{ fontSize: '0.85rem', fontWeight: 600 }}>One consolidated <code>web</code> tool, no UI toggle</Typography>
                                            </Box>
                                            <Typography sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)', mb: 0.75 }}>
                                                The chat model invokes a single <code>web</code> tool as an OpenAI-style function call when a query warrants it — pass a <code>query</code> to search, a <code>url</code> / <code>urls</code> (up to 3) to read pages, or both (<code>read: N</code> auto-fetches the top N search results inline). A <code>mode</code> argument (<code>auto</code> / <code>search</code> / <code>read</code> / <code>stealth</code> / <code>browser</code> / <code>interact</code> / <code>crawl</code>) and a <code>want</code> argument (<code>text</code> / <code>images</code> / <code>links</code>) pick the engine; <code>auto</code> escalates only as far as a page requires. Each call streams in as a chip showing the arguments and result. There is no globe / link button to enable; the model decides per turn.
                                            </Typography>
                                            <Typography sx={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                                The legacy <code>web_search</code> / <code>fetch_url</code> / <code>scrapling_fetch</code> / <code>playwright_fetch</code> / <code>playwright_interact</code> / <code>crawl_pages</code> tools still exist as the internal engines <code>web</code> routes to (and automations can still call them by name) — they are just no longer offered to the chat model as separate tools.
                                            </Typography>
                                        </Box>

                                        <Grid container spacing={2}>

                                            {/* ====================== Web Search ====================== */}
                                            <Grid item xs={12} lg={6}>
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)', height: '100%' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                                        <Chip label="web — search path" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600, fontFamily: 'monospace' }} />
                                                        <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Open-web search with content extraction (internal engine: <code>web_search</code>)</Typography>
                                                    </Box>

                                                    <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Behavior</Typography>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' }, mb: 1.5 }}>
                                                        <TableBody>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 130, whiteSpace: 'nowrap' }}>results</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>5 by default (<code>limit</code> up to 10)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>content</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Search returns title / url / snippet (+ date); <code>read: 1–3</code> adds up to 2,500 chars of each result&apos;s page. A <code>url</code> read defaults to 15,000 chars.</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>query rewrite</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}><code>extractSearchQuery()</code> trims long prompts to key entities (domains, IPs, hashes, CVEs) + intent keywords</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>citations</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Tool description instructs the model to cite sources and quote actual data</TableCell></TableRow>
                                                        </TableBody>
                                                    </Table>

                                                    <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Fallback chain</Typography>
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
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)', height: '100%' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                                        <Chip label="web — read path" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600, fontFamily: 'monospace' }} />
                                                        <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Internal engine: <code>fetch_url</code> → <code>fetchUrlContent()</code> (the same cascade is exposed at <code>POST /api/url/fetch</code>)</Typography>
                                                    </Box>

                                                    <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Behavior</Typography>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' }, mb: 1.5 }}>
                                                        <TableBody>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', width: 130, whiteSpace: 'nowrap' }}>urls / call</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Up to 3 URLs per invocation</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>maxLength</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>15,000 chars (chat <code>web</code>) / 50,000 (<code>/api/url/fetch</code>)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>timeout</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>20 s (chat) / 30 s (<code>/api/url/fetch</code>); a browser page that never yields is killed at a hard deadline (75 s default)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>file detection</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PDF, DOCX, XLSX/XLS, plus text/code (<code>.txt .csv .json .xml .md .py .js</code>, …) by extension</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>pdf pipeline</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}><code>pdf-parse</code> + <code>repairPdfUrls()</code> rejoins URLs broken across lines</TableCell></TableRow>
                                                        </TableBody>
                                                    </Table>

                                                    <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Fallback chain</Typography>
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
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                                    <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Network routing &amp; file downloads</Typography>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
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
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                                    <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>Under the hood — extractors &amp; helpers</Typography>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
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
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                                    <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 0.5, color: 'var(--accent-primary)' }}>Other native chat tools</Typography>
                                                    <Typography variant="caption" sx={{ display: 'block', mb: 1, color: 'var(--text-secondary)', fontSize: '0.72rem' }}>
                                                        The chat model also calls these as function calls when relevant — same chip rendering, no UI toggle. Each is registered in <code>chatTools.js</code> and runs only on <code>/api/chat/stream</code> (raw <code>/v1/*</code> does not inject them).
                                                    </Typography>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.72rem' } }}>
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
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>build_automation</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Builds a real saved workflow in the Automation engine from a plain-English ask ("check this site every morning and Telegram me a summary") — the same builder <code>POST /api/automations/build</code> uses. Requires the <code>automation</code> permission.</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>search_string</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Search a string or regex in fetched text or a file and return only the matching lines with context — far cheaper than re-reading a page body after <code>web</code> / <code>fetch_url</code>.</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>query_document</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Semantic search over a large uploaded document (TF-IDF ranked chunks with line ranges to cite). Use before reading a big file end to end.</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>read_document_chunk</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Read one or more chunks of an indexed document by index — the follow-up to <code>query_document</code>, or to walk a document linearly.</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>find_tools</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Tool discovery by capability: describes what it needs and gets matching tools made callable on the next step. The escape hatch when the router trimmed a needed tool out of the catalog.</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>save_tool</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Saves working Python as a reusable skill on the caller&apos;s account — test-run in the sandbox first and saved only if the test passes.</TableCell></TableRow>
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

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Sandbox Skills &amp; Artifacts</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Workspace-scoped Python skills and artifact downloads</Typography>
                                            </Box>
                                        </Box>


                                    </Box>

                                    <Box sx={docSectionBodySx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, p: 1.5, bgcolor: 'rgba(34, 197, 94, 0.1)', borderRadius: 2, border: '1px solid rgba(34, 197, 94, 0.2)' }}>
                                            <CheckCircleIcon sx={{ fontSize: 18, color: 'var(--success)' }} />
                                            <Typography sx={{ fontSize: '0.85rem' }}>The skills below run inside the sandbox container with a per-conversation <code>/workspace</code> mount. Anything they write to <code>/workspace/artifacts/</code> is auto-promoted by <code>sandboxRunner.runPythonSkill</code> to a downloadable chip on the tool result (mtime-filtered so prior-turn files don't re-surface).</Typography>
                                        </Box>

                                        {/* Sandbox skill catalog */}
                                        <Box sx={{ p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Sandbox-Executed Skills (model-invoked)</Typography>
                                            <Table size="small" sx={compactTableSx}>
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
                                                        <TableCell sx={{ color: 'var(--text-secondary)' }}>Render a PDF from a strict markdown subset (headings, GFM tables, bullet/numbered lists). Params: <code>filename</code>, optional <code>title</code>, and <strong>either</strong> <code>content</code> (markdown body inline) <strong>or</strong> <code>contentFile</code> (path to a <code>/workspace</code> markdown file — use this for long documents to bypass the tool-arg token cap). Artifacts are staged to <code>/workspace/artifacts/</code> automatically and surface as a download chip — do not call <code>make_downloadable</code> afterwards.</TableCell>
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
                                                        <TableCell sx={{ color: 'var(--text-secondary)' }}><code>csv_describe</code>, <code>spreadsheet_query</code> (DuckDB SQL over workspace CSV / XLSX), <code>workspace_db</code> (the automation engine&apos;s per-workflow SQLite) and <code>track_changes</code> (snapshot + diff for monitors).</TableCell>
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
                                        <Box sx={{ mt: 2, p: 1.5, bgcolor: 'var(--bg-tertiary)', borderRadius: 2 }}>
                                            <Typography sx={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1, textTransform: 'uppercase', letterSpacing: '0.5px' }}>How auto-downloads work</Typography>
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

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Configuration Flags</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Load settings for llama.cpp, SGLang, Strata and vLLM</Typography>
                                            </Box>
                                        </Box>


                                    </Box>

                                    <Box sx={docSectionBodySx}>
                                        <Grid container spacing={2}>
                                            {/* llama.cpp Settings */}
                                            <Grid item xs={12} lg={6}>
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                                        <Chip label="llama.cpp" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                        <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Maxwell 5.2+</Typography>
                                                    </Box>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' } }}>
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
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                                        <Chip label="sglang" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                        <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Turing 7.5+ / driver R580+</Typography>
                                                    </Box>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' } }}>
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
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                                        <Chip label="Strata" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                        <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>POST /api/engines/strata/load · driver 580+ · Turing 7.5+</Typography>
                                                    </Box>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' } }}>
                                                        <TableBody>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>size</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>q2_0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>q2_0 / ud_q2_0 / abliterated_q2_0 / iq2_xs / iq3_xxs / iq3_s / coder (Qwen3.8-Flash-Next) or qwen4_compact (Qwen4-35B-A3B .strata, one GPU)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>context</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>262144</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Context in tokens (8K and up; K = 1024)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>kv</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>q4_0</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>q4_0 / int8 / k8v4 / fp16 (qwen4_compact defaults to int8)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>parallel</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>1</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Requests served at once (1–8)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>gpuDevices</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>all</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Pin to GPU indices; the card with the widest PCIe link runs the main role</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>tune</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>skip</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>quick / thorough: Strata measures settings for this machine once and saves them in the preset (retune: true repeats it)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>engineSettings</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>{}</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Advanced <code>strata launch --set KEY=VALUE</code> pairs (sticky in the preset)</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>contextShift</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>true</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Drop the oldest messages instead of failing when a chat outgrows the context</TableCell></TableRow>
                                                            <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>compressMemory</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>false</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>AIMem conversation compression</TableCell></TableRow>
                                                        </TableBody>
                                                    </Table>
                                                </Box>
                                            </Grid>
                                            <Grid item xs={12} lg={6}>
                                                <Box sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 2, border: '1px solid var(--accent-muted)' }}>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                                                        <Chip label="vLLM" size="small" sx={{ height: 20, fontSize: '0.7rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                        <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>POST /api/engines/vllm/load · Turing 7.5+</Typography>
                                                    </Box>
                                                    <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.5, px: 1, fontSize: '0.7rem' } }}>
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

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>API Endpoints</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Permission scopes and endpoint reference</Typography>
                                            </Box>
                                        </Box>


                                    </Box>

                                    <Box sx={docSectionBodySx}>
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
                                                { label: 'automation', desc: 'Workflow automations + node-types',        style: accentScope  },
                                                { label: 'admin',     desc: 'API keys, backend, system, apps',           style: errorScope   },
                                            ];
                                            return (
                                                <Box sx={{ mb: 2 }}>
                                                    <Typography sx={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-primary)', mb: 1 }}>
                                                        Permission scopes
                                                    </Typography>
                                                    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 1 }}>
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
                                        <Box sx={{ bgcolor: 'var(--bg-tertiary)', borderRadius: 2, overflow: 'hidden' }}>
                                        <TableContainer>
                                            <Table size="small" sx={{ ...compactTableSx, '& .MuiTableCell-root': { py: 0.75, px: 1.5, fontSize: '0.75rem' } }}>
                                                <TableBody>
                                                    {/* Query Permission */}
                                                    <TableRow>
                                                        <TableCell colSpan={3} sx={{ bgcolor: 'var(--accent-muted)', py: 0.75 }}>
                                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                                                <Chip label="query" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Query Endpoints</Typography>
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
                                                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Model Management</Typography>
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
                                                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Instance Management</Typography>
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
                                                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Agent System</Typography>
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

                                                    {/* Automation Permission */}
                                                    <TableRow>
                                                        <TableCell colSpan={3} sx={{ bgcolor: 'var(--accent-muted)', py: 0.75 }}>
                                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                                                <Chip label="automation" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'var(--accent-muted)', color: 'var(--accent-primary)', border: '1px solid var(--accent-muted)', fontWeight: 600 }} />
                                                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Workflow Automation</Typography>
                                                            </Box>
                                                        </TableCell>
                                                    </TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create workflow automations</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage automation</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id/run</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Run with live SSE frames (node spinners, edges)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id/run-sync</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Run and return the final JSON only</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/build</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Draft a workflow from a prompt (LLM; <code>test: true</code> test-runs + self-repairs)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id/edit</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Edit with an LLM — returns proposed graph + diff (preview, does not save)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id/test</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Test-run + self-repair a saved automation (saves the repaired graph unless <code>apply: false</code>)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id/enable</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Enable / disable (body <code>{`{ enabled }`}</code>)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id/archive</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Archive / unarchive</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id/runs</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List / clear run history</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/runs/:runId</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>One run with per-node outputs (<code>POST …/stop</code> aborts a live run)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/runs/:runId/stop</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Abort a live run</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/runs/:runId/artifacts/:name</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Download a file a run produced (PDF, CSV, chart, …)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/:id/webhook-token</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Mint / rotate the public webhook token</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/webhook/:token</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Public webhook trigger (unauthenticated, token-gated, runs as the owner). <code>POST /api/automations/webhook</code> with an <code>X-Webhook-Token</code> header keeps the token out of logs</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/automations/events</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Per-user SSE stream of live run frames (drives the editor animation)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/node-types</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create custom palette node types (<code>/builtin</code> lists the built-in palette)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/node-types/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Manage node type</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/node-types/build</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>LLM-drafted node type from a prompt</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/chips</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>GET/POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>List/create custom node-setting chips (<code>/kinds</code> lists valid kinds)</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/chips/:id</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>PUT/DEL</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>Update/delete chip</TableCell></TableRow>
                                                    <TableRow><TableCell sx={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>/api/chips/build</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>POST</TableCell><TableCell sx={{ color: 'var(--text-secondary)' }}>LLM-drafted chip from a prompt</TableCell></TableRow>

                                                    {/* Admin Permission */}
                                                    <TableRow>
                                                        <TableCell colSpan={3} sx={{ bgcolor: 'rgba(239, 68, 68, 0.1)', py: 0.75 }}>
                                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                                                <Chip label="admin" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'rgba(239,68,68,0.18)', color: '#ef4444', border: '1px solid rgba(239,68,68,0.30)', fontWeight: 600 }} />
                                                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 600 }}>Administration</Typography>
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
                                                                <Chip label="OpenAI" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'rgba(251,191,36,0.3)' }} />
                                                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 600 }}>OpenAI-compatible ({baseUrl}/v1, query permission)</Typography>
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
                                                                <Chip label="omp" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'var(--border-focus)', color: 'var(--text-primary)' }} />
                                                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 600 }}>omp Terminal Agent (bearer-only auth; every <code>/api/pi/*</code> path is a legacy alias)</Typography>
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

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>Utility Scripts</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Management scripts and custom patches</Typography>
                                            </Box>
                                        </Box>


                                    </Box>

                                    <Box sx={docSectionBodySx}>
                                        {/* Management Scripts */}
                                        <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>
                                            Management Scripts
                                        </Typography>
                                        <Typography sx={{ fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1.5 }}>
                                            Shell scripts for service lifecycle management. Run from project root directory.
                                        </Typography>
                                        <TableContainer component={Paper} variant="outlined" sx={{ mb: 2.5 }}>
                                            <Table size="small" sx={compactTableSx}>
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
                                        <Typography sx={{ fontWeight: 600, fontSize: '0.85rem', mb: 1, color: 'var(--accent-primary)' }}>
                                            Internal Scripts
                                        </Typography>
                                        <Typography sx={{ fontSize: '0.75rem', color: 'var(--text-secondary)', mb: 1.5 }}>
                                            Scripts in the <code style={{ background: 'var(--border-hover)', padding: '2px 6px', borderRadius: '4px' }}>scripts/</code> folder for specific tasks.
                                        </Typography>
                                        <TableContainer component={Paper} variant="outlined" sx={{ mb: 2.5 }}>
                                            <Table size="small" sx={compactTableSx}>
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
                                        <Box sx={{ p: 1.5, bgcolor: 'var(--accent-muted)', borderRadius: 1.5, border: '1px solid var(--accent-muted)' }}>
                                            <Typography sx={{ fontSize: '0.75rem', fontWeight: 600, mb: 0.5, color: 'var(--accent-primary)' }}>Build Script Options</Typography>
                                            <Typography sx={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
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

                                <Box sx={docSectionSx}>

                                    <Box sx={docSectionHeaderSx}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.95rem' }}>System Reset</Typography>
                                                <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>Delete models and clean up resources</Typography>
                                            </Box>
                                        </Box>


                                    </Box>

                                    <Box sx={docSectionBodySx}>
                                        <Box sx={{ p: 2, bgcolor: 'rgba(239, 68, 68, 0.08)', borderRadius: 2, border: '1px solid rgba(239, 68, 68, 0.2)', mb: 2 }}>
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
                        )}

                        {/* Logs Tab — Phase 2 Tailwind rewrite. Component lives at
                            src/components/LogsPanel.jsx; data + refs flow through
                            from App's existing state. */}
                        {visibleTabOrder[activeTab] === 5 && (
                            <LogsPanel
                                logs={logs}
                                setLogs={setLogs}
                                onClear={clearLogs}
                                wsConnected={wsConnected}
                                historyBuffered={logHistoryInfo.buffered}
                                logFilter={logFilter}
                                setLogFilter={setLogFilter}
                                logSearch={logSearch}
                                setLogSearch={setLogSearch}
                                logsContainerRef={logsContainerRef}
                                logsEndRef={logsEndRef}
                                handleLogsScroll={handleLogsScroll}
                                isMobile={isMobile}
                                systemStats={systemStats}
                                systemStatsHistory={systemStatsHistory}
                            />
                        )}

                        {/* Legacy inline Logs JSX retained briefly during Phase 2
                            verification — guarded `false` so React skips it.
                            Drop on Phase 2 follow-up after a few sessions. */}
                        {false && visibleTabOrder[activeTab] === 5 && (() => {
                            const logCounts = { all: logs.length, error: 0, warning: 0, success: 0, info: 0 };
                            logs.forEach(l => { const lv = (typeof l === 'string' ? 'info' : l.level) || 'info'; if (logCounts[lv] !== undefined) logCounts[lv]++; });
                            const filteredLogs = logs.filter(log => {
                                const message = typeof log === 'string' ? log : log.message;
                                const level = typeof log === 'string' ? 'info' : log.level;
                                if (logFilter !== 'all' && level !== logFilter) return false;
                                if (logSearch && !message.toLowerCase().includes(logSearch.toLowerCase())) return false;
                                return true;
                            });
                            return (
                            <Box sx={{
                                display: 'flex', flexDirection: 'column', gap: 2,
                                // Desktop: fixed-height column, Process Logs flex-fills above the
                                // system monitor. Mobile: let the page scroll — clamping to 100vh
                                // squeezed the flex:1 Process Logs card to ~0px because the
                                // SystemResourceMonitor takes its natural height and wins the
                                // remaining space first.
                                height: { xs: 'auto', md: 'calc(100vh - 200px)' },
                                minHeight: { xs: 0, md: 500 },
                            }}>
                            <Card sx={{
                                display: 'flex', flexDirection: 'column',
                                flex: { xs: 'none', md: 1 },
                                // Mobile: cap the card height so the inner log Paper's
                                // flex:1 resolves to a finite size and scrolls internally
                                // instead of letting the card grow forever with each log
                                // line. Without an explicit height the card has no
                                // upper bound and the Paper's overflow:auto never engages.
                                height: { xs: 480, md: 'auto' },
                                minHeight: { xs: 480, md: 0 },
                                overflow: 'hidden',
                            }}>
                                <CardContent sx={{ height: '100%', display: 'flex', flexDirection: 'column', p: 2 }}>
                                    {/* Header */}
                                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                            <TerminalIcon sx={{ fontSize: 22, color: 'primary.main' }} />
                                            <Box>
                                                <Typography sx={{ fontWeight: 600, fontSize: '1rem' }}>Process Logs</Typography>
                                                <Typography variant="caption" sx={{ color: 'text.secondary' }}>Real-time system, model, and operation logs</Typography>
                                            </Box>
                                        </Box>
                                        {isMobile ? (
                                            <IconButton size="small" onClick={() => setLogs([])} aria-label="Clear logs" sx={{ border: '1px solid', borderColor: 'divider' }}>
                                                <ClearIcon fontSize="small" />
                                            </IconButton>
                                        ) : (
                                            <Button size="small" variant="outlined" onClick={() => setLogs([])} startIcon={<ClearIcon />}>Clear</Button>
                                        )}
                                    </Box>

                                    {/* Filter bar */}
                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5, flexWrap: 'wrap' }}>
                                        {/* Level filter chips */}
                                        {[
                                            { key: 'all', label: `All (${logCounts.all})`, color: 'default' },
                                            { key: 'error', label: `Errors (${logCounts.error})`, color: '#ef4444' },
                                            { key: 'warning', label: `Warnings (${logCounts.warning})`, color: '#f59e0b' },
                                            { key: 'success', label: `Success (${logCounts.success})`, color: '#22c55e' },
                                            { key: 'info', label: `Info (${logCounts.info})`, color: '#a1a1aa' },
                                        ].map(f => (
                                            <Chip
                                                key={f.key}
                                                label={f.label}
                                                size="small"
                                                onClick={() => setLogFilter(f.key)}
                                                sx={{
                                                    fontSize: '0.7rem', height: 24, cursor: 'pointer',
                                                    bgcolor: logFilter === f.key ? (f.color === 'default' ? 'var(--accent-muted)' : `${f.color}22`) : 'var(--bg-tertiary)',
                                                    border: logFilter === f.key ? `1px solid ${f.color === 'default' ? 'var(--border-focus)' : f.color + '66'}` : '1px solid transparent',
                                                    color: logFilter === f.key ? (f.color === 'default' ? 'primary.main' : f.color) : 'text.secondary',
                                                    '&:hover': { bgcolor: f.color === 'default' ? 'rgba(99,102,241,0.1)' : `${f.color}15` }
                                                }}
                                            />
                                        ))}
                                        {/* Search input */}
                                        <Box sx={{ ml: { xs: 0, sm: 'auto' }, mt: { xs: 0.5, sm: 0 }, width: { xs: '100%', sm: 'auto' }, display: 'flex', alignItems: 'center', bgcolor: 'rgba(255,255,255,0.04)', borderRadius: 1, px: 1, py: 0.25, border: '1px solid', borderColor: 'divider', minWidth: { xs: 0, sm: 180 } }}>
                                            <SearchIcon sx={{ fontSize: 14, color: 'text.secondary', mr: 0.5 }} />
                                            <input
                                                type="text"
                                                placeholder="Search logs..."
                                                value={logSearch}
                                                onChange={(e) => setLogSearch(e.target.value)}
                                                style={{ background: 'transparent', border: 'none', outline: 'none', color: 'inherit', fontSize: '0.75rem', fontFamily: '"Fira Code", monospace', width: '100%' }}
                                            />
                                            {logSearch && (
                                                <IconButton size="small" onClick={() => setLogSearch('')} sx={{ p: 0.25 }}>
                                                    <ClearIcon sx={{ fontSize: 12 }} />
                                                </IconButton>
                                            )}
                                        </Box>
                                    </Box>

                                    {/* Showing count */}
                                    {(logFilter !== 'all' || logSearch) && (
                                        <Typography variant="caption" sx={{ color: 'text.secondary', mb: 0.5, fontSize: '0.7rem' }}>
                                            Showing {filteredLogs.length} of {logs.length} entries
                                        </Typography>
                                    )}

                                    {/* Log display */}
                                    <Paper
                                        ref={logsContainerRef}
                                        onScroll={handleLogsScroll}
                                        sx={{
                                            flex: 1,
                                            px: 0,
                                            py: 0.5,
                                            overflow: 'auto',
                                            bgcolor: '#0a0a0f',
                                            borderRadius: 1.5,
                                            border: '1px solid rgba(255,255,255,0.08)',
                                        }}
                                    >
                                        {filteredLogs.length === 0 ? (
                                            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', minHeight: 120 }}>
                                                <Typography sx={{ fontFamily: '"Fira Code", monospace', fontSize: '0.8rem', color: 'rgba(255,255,255,0.25)' }}>
                                                    {logs.length === 0 ? '● Waiting for activity...' : 'No matching log entries'}
                                                </Typography>
                                            </Box>
                                        ) : (
                                            filteredLogs.map((log, index) => {
                                                let message = typeof log === 'string' ? log : log.message;
                                                const level = typeof log === 'string' ? 'info' : (log.level || 'info');

                                                // Extract Docker container timestamps from message and clean them
                                                // Patterns: "2026-03-20T21:30:01.179Z" or stray chars before timestamps
                                                let extractedTime = null;
                                                const dockerTsMatch = message.match(/^(.{0,2}?)(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z?)\s*/);
                                                if (dockerTsMatch) {
                                                    extractedTime = new Date(dockerTsMatch[2]);
                                                    // Remove the timestamp (and any stray leading char) from message
                                                    message = (dockerTsMatch[1] && /\w/.test(dockerTsMatch[1]) ? '' : '') + message.slice(dockerTsMatch[0].length);
                                                }
                                                // Also clean timestamps that appear after [ModelName] prefix
                                                message = message.replace(/^(\[[^\]]+\])\s*.?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z?\s*/g, '$1 ');
                                                // Clean stray single characters that precede Docker timestamps mid-line
                                                message = message.replace(/.(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z?)\s*/g, ' ');

                                                const timestamp = log.timestamp ? new Date(log.timestamp) : extractedTime;
                                                const timeStr = timestamp && !isNaN(timestamp.getTime())
                                                    ? timestamp.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
                                                    : '';
                                                const levelConfig = {
                                                    error:   { color: '#ef4444', bg: 'rgba(239,68,68,0.06)', icon: '✗', border: 'rgba(239,68,68,0.15)' },
                                                    warning: { color: '#f59e0b', bg: 'rgba(245,158,11,0.04)', icon: '▲', border: 'rgba(245,158,11,0.1)' },
                                                    success: { color: '#22c55e', bg: 'rgba(34,197,94,0.04)', icon: '✓', border: 'rgba(34,197,94,0.1)' },
                                                    info:    { color: '#6b7280', bg: 'transparent', icon: '│', border: 'transparent' },
                                                }[level] || { color: '#6b7280', bg: 'transparent', icon: '│', border: 'transparent' };

                                                // Detect special message types for enhanced formatting
                                                const isStepMsg = /^Step \d+\/\d+:/i.test(message);
                                                const isSeparator = /^={3,}/.test(message);
                                                const baseTextColor = level === 'error' ? '#f87171' :
                                                                      level === 'success' ? '#4ade80' :
                                                                      level === 'warning' ? '#fbbf24' :
                                                                      'rgba(255,255,255,0.65)';

                                                // Format message with inline highlights
                                                const formatMessage = (msg) => {
                                                    const parts = [];
                                                    let remaining = msg;
                                                    let key = 0;

                                                    // Process message patterns sequentially
                                                    while (remaining.length > 0) {
                                                        // [ModelName] brackets → cyan badge
                                                        let match = remaining.match(/^\[([^\]]+)\]/);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#22d3ee', backgroundColor: 'rgba(34,211,238,0.08)', padding: '0 4px', borderRadius: 3, fontSize: '0.72rem' }}>[{match[1]}]</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // Step N/M: → indigo badge
                                                        match = remaining.match(/^(Step \d+\/\d+:)/i);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#a5b4fc', backgroundColor: 'var(--accent-muted)', padding: '1px 6px', borderRadius: 3, fontSize: '0.72rem', fontWeight: 600 }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // Percentages → amber highlight
                                                        match = remaining.match(/^(\d+(?:\.\d+)?%)/);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#fbbf24', fontWeight: 600 }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // File sizes (e.g., 2.3 GB, 512 MB, 1024 K)
                                                        match = remaining.match(/^(\d+(?:\.\d+)?\s*(?:GB|MB|KB|K|B|TB))\b/i);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#c084fc' }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // Paths (/path/to/something or C:\path)
                                                        match = remaining.match(/^((?:\/[\w.\-]+){2,}(?:\/[\w.\-]*)?)/);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#93c5fd', fontSize: '0.73rem' }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // Port numbers (port NNNN or :NNNN)
                                                        match = remaining.match(/^((?:port\s+)\d{2,5}|:\d{2,5})\b/i);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#34d399' }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // Keywords: Creating, Stopping, Deleting, Starting, Syncing, Removing
                                                        match = remaining.match(/^(Creating|Stopping|Deleting|Starting|Syncing|Removing|Restarting|Switching|Checking|Loading|Verifying|Downloading)\b/);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#e2e8f0', fontWeight: 600 }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // Error/Warning/ERROR prefix
                                                        match = remaining.match(/^(ERROR|Error|WARNING|Warning|WARN)(:?\s*)/i);
                                                        if (match) {
                                                            const isErr = match[1].toLowerCase().startsWith('err');
                                                            parts.push(<span key={key++} style={{ color: isErr ? '#f87171' : '#fbbf24', fontWeight: 700, fontSize: '0.72rem', backgroundColor: isErr ? 'rgba(239,68,68,0.12)' : 'rgba(245,158,11,0.12)', padding: '0 4px', borderRadius: 2 }}>{match[1]}</span>);
                                                            if (match[2]) parts.push(<span key={key++}>{match[2]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // Container names (llamacpp-*, sglang-*)
                                                        match = remaining.match(/^((?:llamacpp|sglang)-[\w\-]+)/);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#22d3ee', fontSize: '0.73rem' }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // "API key" phrases
                                                        match = remaining.match(/^(API key)\b/i);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: '#c084fc', fontWeight: 500 }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // === SEPARATORS ===
                                                        match = remaining.match(/^(={3,}[^=]*={3,})/);
                                                        if (match) {
                                                            parts.push(<span key={key++} style={{ color: 'rgba(255,255,255,0.35)', letterSpacing: '1px' }}>{match[1]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                            continue;
                                                        }
                                                        // Default: consume next character or word
                                                        match = remaining.match(/^[^\[%\/\\(=ES CWADLRV]*./);
                                                        if (match) {
                                                            parts.push(<span key={key++}>{match[0]}</span>);
                                                            remaining = remaining.slice(match[0].length);
                                                        } else {
                                                            parts.push(<span key={key++}>{remaining[0]}</span>);
                                                            remaining = remaining.slice(1);
                                                        }
                                                    }
                                                    return parts;
                                                };

                                                return (
                                                    <Box
                                                        key={index}
                                                        sx={{
                                                            display: 'flex',
                                                            alignItems: 'flex-start',
                                                            gap: 0,
                                                            px: 1.5,
                                                            py: isStepMsg ? 0.6 : isSeparator ? 0.8 : 0.35,
                                                            mt: isStepMsg ? 0.5 : 0,
                                                            bgcolor: isStepMsg ? 'rgba(99,102,241,0.04)' : isSeparator ? 'rgba(255,255,255,0.02)' : levelConfig.bg,
                                                            borderLeft: `2px solid ${isStepMsg ? 'var(--border-focus)' : levelConfig.border}`,
                                                            borderTop: isStepMsg ? '1px solid rgba(255,255,255,0.04)' : 'none',
                                                            '&:hover': { bgcolor: 'rgba(255,255,255,0.03)' },
                                                            transition: 'background-color 0.15s',
                                                        }}
                                                    >
                                                        {/* Timestamp + Level icon: "22:39:48 │" */}
                                                        <Typography component="span" sx={{
                                                            fontFamily: '"Fira Code", monospace',
                                                            fontSize: '0.68rem',
                                                            color: 'rgba(255,255,255,0.18)',
                                                            mr: 1,
                                                            mt: '2px',
                                                            flexShrink: 0,
                                                            userSelect: 'none',
                                                            whiteSpace: 'pre',
                                                        }}>
                                                            {timeStr ? `${timeStr} ` : '         '}<span style={{ color: levelConfig.color, fontSize: '0.72rem' }}>{levelConfig.icon}</span>
                                                        </Typography>
                                                        {/* Formatted Message */}
                                                        <Box sx={{
                                                            fontFamily: '"Fira Code", monospace',
                                                            fontSize: '0.78rem',
                                                            color: baseTextColor,
                                                            lineHeight: 1.55,
                                                            wordBreak: 'break-word',
                                                            flex: 1,
                                                            '& span': { whiteSpace: 'pre-wrap' },
                                                        }}>
                                                            {formatMessage(message)}
                                                        </Box>
                                                    </Box>
                                                );
                                            })
                                        )}
                                        <div ref={logsEndRef} />
                                    </Paper>
                                </CardContent>
                            </Card>
                            <SystemResourceMonitor
                                current={systemStats}
                                history={systemStatsHistory}
                            />
                            </Box>
                            );
                        })()}

                        {/* Sandbox Workspace Tab — Agents + Webchat sessions */}
                        {visibleTabOrder[activeTab] === 7 && (() => {
                            const agentRows = agentWorkspaces.filter(w => w.type === 'agent');
                            const chatRows = agentWorkspaces.filter(w => w.type !== 'agent');
                            const sectionEmpty = (msg) => (
                                <Card variant="outlined"><CardContent>
                                    <Typography variant="body2" color="text.secondary">{msg}</Typography>
                                </CardContent></Card>
                            );
                            return (
                            <Box sx={{ p: { xs: 0.5, md: 3 } }}>
                                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 2, gap: 2, flexWrap: 'wrap' }}>
                                    <Box>
                                        <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5, fontSize: { xs: '1.2rem', md: undefined } }}>Sandbox Workspaces</Typography>
                                        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 760 }}>
                                            Persistent sandbox workspaces produced by skill execution. Deleting one permanently
                                            wipes every file stored in it.
                                            {agentWsIsAdmin
                                                ? ' As an admin you see workspaces across all users and API keys.'
                                                : ' You see workspaces tied to your own account.'}
                                        </Typography>
                                    </Box>
                                    <Box sx={{ display: 'flex', gap: 1 }}>
                                        <Button variant="outlined" size="small" onClick={loadAgentWorkspaces} disabled={agentWsLoading}>
                                            {agentWsLoading ? 'Refreshing…' : 'Refresh'}
                                        </Button>
                                        <Button
                                            variant="outlined"
                                            size="small"
                                            color="error"
                                            onClick={() => setAgentWsClearOpen(true)}
                                            disabled={agentWsLoading || agentWsClearing || agentWorkspaces.length === 0}
                                        >
                                            Clear all
                                        </Button>
                                    </Box>
                                </Box>

                                {agentWsLoading && agentWorkspaces.length === 0 ? (
                                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>
                                ) : (
                                    <>
                                        {/* Section 1: Agents (one per API key) */}
                                        <Typography variant="subtitle1" sx={{ fontWeight: 600, mt: 1, mb: 1 }}>
                                            Agents <Typography component="span" variant="body2" color="text.secondary" sx={{ display: { xs: 'block', sm: 'inline' }, mt: { xs: 0.25, sm: 0 } }}><Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>— </Box>one workspace per API key (omp / bearer / key+secret)</Typography>
                                        </Typography>
                                        {agentRows.length
                                            ? renderWsTable(agentRows)
                                            : sectionEmpty('No agent workspaces yet. One is created the first time an API key runs a file-writing skill (create_file, create_pdf, …).')}

                                        {/* Section 2: Webchat sessions + shared */}
                                        <Typography variant="subtitle1" sx={{ fontWeight: 600, mt: 3, mb: 1 }}>
                                            Webchat Sessions <Typography component="span" variant="body2" color="text.secondary" sx={{ display: { xs: 'block', sm: 'inline' }, mt: { xs: 0.25, sm: 0 } }}><Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>— </Box>per-conversation + shared (global) workspaces</Typography>
                                        </Typography>
                                        {chatRows.length
                                            ? renderWsTable(chatRows)
                                            : sectionEmpty('No webchat or shared workspaces.')}
                                    </>
                                )}

                                <Dialog open={agentWsClearOpen} fullScreen={isMobile} maxWidth="sm" fullWidth onClose={() => !agentWsClearing && setAgentWsClearOpen(false)}>
                                    <DialogTitle>Clear all workspaces?</DialogTitle>
                                    <DialogContent>
                                        <Typography variant="body2">
                                            This permanently deletes <strong>all {agentWorkspaces.length} workspace{agentWorkspaces.length === 1 ? '' : 's'}</strong> listed here
                                            {' '}({agentWorkspaces.reduce((n, w) => n + (w.fileCount || 0), 0)} files, {formatBytes(agentWorkspaces.reduce((n, w) => n + (w.sizeBytes || 0), 0))})
                                            {agentWsIsAdmin ? ' across every user and API key' : ''} — every agent workspace and every webchat session workspace, with everything stored in them. Running agents will start from an empty workspace. This cannot be undone.
                                        </Typography>
                                    </DialogContent>
                                    <DialogActions>
                                        <Button onClick={() => setAgentWsClearOpen(false)} disabled={agentWsClearing}>Cancel</Button>
                                        <Button onClick={confirmClearAllAgentWorkspaces} color="error" variant="contained" disabled={agentWsClearing}>
                                            {agentWsClearing ? 'Clearing…' : 'Clear all'}
                                        </Button>
                                    </DialogActions>
                                </Dialog>

                                <Dialog open={!!agentWsDeleteTarget} fullScreen={isMobile} maxWidth="sm" fullWidth onClose={() => !agentWsDeleting && setAgentWsDeleteTarget(null)}>
                                    <DialogTitle>Delete workspace?</DialogTitle>
                                    <DialogContent>
                                        <Typography variant="body2">
                                            This permanently deletes <strong>{agentWsDeleteTarget?.label}</strong>
                                            {agentWsDeleteTarget?.ownerName ? ` (owner: ${agentWsDeleteTarget.ownerName})` : ''}
                                            {agentWsDeleteTarget ? ` — ${agentWsDeleteTarget.fileCount} files, ${formatBytes(agentWsDeleteTarget.sizeBytes)}` : ''} and
                                            everything stored in it. This cannot be undone.
                                        </Typography>
                                    </DialogContent>
                                    <DialogActions>
                                        <Button onClick={() => setAgentWsDeleteTarget(null)} disabled={agentWsDeleting}>Cancel</Button>
                                        <Button onClick={confirmDeleteAgentWorkspace} color="error" variant="contained" disabled={agentWsDeleting}>
                                            {agentWsDeleting ? 'Deleting…' : 'Delete'}
                                        </Button>
                                    </DialogActions>
                                </Dialog>
                            </Box>
                            );
                        })()}

                        {/* Apps Tab (Admin Only) */}
                        {visibleTabOrder[activeTab] === 6 && isAdmin && (
                            <AppsPanel
                                apps={apps}
                                onStart={handleAppStart}
                                onStop={handleAppStop}
                                onRestart={handleAppRestart}
                            >
                                {/* Integrated open-model-agents block stays
                                    MUI for now (the Tools library is a
                                    heavy form; deferred). Renders inside
                                    AppsPanel via {children}. */}
                                <Grid container spacing={3} sx={{ mt: 0 }}>
                                    {apps.filter(app => app.integrated && app.name === 'open-model-agents').map(app => (
                                        <Grid item xs={12} key={app.name}>
                                            <Card>
                                                <CardContent>
                                                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 2, gap: 1.5 }}>
                                                        <Box sx={{ minWidth: 0 }}>
                                                            <Typography variant="h6">{app.displayName}</Typography>
                                                            <Typography variant="body2" color="text.secondary">
                                                                {app.description}
                                                            </Typography>
                                                        </Box>
                                                        <Chip label="Integrated" size="small" color="success" sx={{ flexShrink: 0, mt: 0.25 }} />
                                                    </Box>

                                                    {/* Tools */}
                                                    {(() => {
                                                        const toolTypes = Array.from(new Set(skills.map(s => s.type).filter(Boolean)));
                                                        const q = toolsSearchQuery.trim().toLowerCase();
                                                        const toolOrigin = (skill) => skill.origin || (skill.createdBy === 'model' ? 'model' : skill.userId ? 'user' : 'default');
                                                        const originCounts = skills.reduce((acc, s) => { const o = toolOrigin(s); acc[o] = (acc[o] || 0) + 1; return acc; }, {});
                                                        const filteredTools = skills.filter(skill => {
                                                            if (toolsOriginFilter !== 'all' && toolOrigin(skill) !== toolsOriginFilter) return false;
                                                            if (toolsEnabledFilter === 'enabled' && skill.enabled === false) return false;
                                                            if (toolsEnabledFilter === 'disabled' && skill.enabled !== false) return false;
                                                            if (toolsTypeFilter !== 'all' && skill.type !== toolsTypeFilter) return false;
                                                            if (q) {
                                                                const name = (skill.name || '').toLowerCase();
                                                                const desc = (skill.description || '').toLowerCase();
                                                                if (!name.includes(q) && !desc.includes(q)) return false;
                                                            }
                                                            return true;
                                                        });
                                                        return (
                                                        <Box>
                                                            <Box
                                                                onClick={() => setToolsLibraryExpanded(v => !v)}
                                                                role="button"
                                                                tabIndex={0}
                                                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setToolsLibraryExpanded(v => !v); } }}
                                                                sx={{
                                                                    display: 'flex',
                                                                    justifyContent: 'space-between',
                                                                    mb: toolsLibraryExpanded ? 2 : 0,
                                                                    alignItems: 'center',
                                                                    gap: 2,
                                                                    flexWrap: 'wrap',
                                                                    cursor: 'pointer',
                                                                    p: 1.25,
                                                                    borderRadius: 1.5,
                                                                    border: '1px solid var(--border-primary)',
                                                                    bgcolor: 'var(--bg-tertiary)',
                                                                    transition: 'background-color 0.15s, border-color 0.15s',
                                                                    '&:hover': { bgcolor: 'var(--bg-hover)', borderColor: 'var(--border-hover)' },
                                                                }}
                                                            >
                                                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flex: 1, minWidth: 0 }}>
                                                                    <ExpandMoreIcon
                                                                        sx={{
                                                                            fontSize: 20,
                                                                            color: 'var(--text-tertiary)',
                                                                            transform: toolsLibraryExpanded ? 'rotate(0deg)' : 'rotate(-90deg)',
                                                                            transition: 'transform 0.18s ease',
                                                                        }}
                                                                    />
                                                                    <Box>
                                                                        <Typography variant="subtitle1" sx={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                                                                            Tools Library
                                                                        </Typography>
                                                                        <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>
                                                                            {skills.length} tool{skills.length === 1 ? '' : 's'}
                                                                            {toolsLibraryExpanded ? ` · showing ${filteredTools.length}` : ''}
                                                                        </Typography>
                                                                    </Box>
                                                                </Box>
                                                                <Button
                                                                    variant="contained"
                                                                    size="small"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setEditingSkill(null);
                                                                        setSkillFormData({ name: '', description: '', type: 'tool', parameters: {}, code: '', systemPrompt: '' });
                                                                        setSkillDialogOpen(true);
                                                                    }}
                                                                >
                                                                    Create Tool
                                                                </Button>
                                                            </Box>

                                                            <Collapse in={toolsLibraryExpanded} timeout="auto" unmountOnExit>
                                                            <Box sx={{ pt: 1 }}>
                                                            {skills.length === 0 ? (
                                                                <Alert severity="info">No tools created yet. Click "Create Tool" to get started.</Alert>
                                                            ) : (
                                                                <>
                                                                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mb: 2 }}>
                                                                        <TextField
                                                                            fullWidth
                                                                            size="small"
                                                                            placeholder="Search tools by name or description"
                                                                            value={toolsSearchQuery}
                                                                            onChange={(e) => setToolsSearchQuery(e.target.value)}
                                                                            InputProps={{
                                                                                startAdornment: (
                                                                                    <InputAdornment position="start">
                                                                                        <SearchIcon fontSize="small" />
                                                                                    </InputAdornment>
                                                                                ),
                                                                                endAdornment: toolsSearchQuery ? (
                                                                                    <InputAdornment position="end">
                                                                                        <IconButton size="small" onClick={() => setToolsSearchQuery('')}>
                                                                                            <ClearIcon fontSize="small" />
                                                                                        </IconButton>
                                                                                    </InputAdornment>
                                                                                ) : null
                                                                            }}
                                                                        />
                                                                        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                                                                            <ToggleButtonGroup
                                                                                value={toolsEnabledFilter}
                                                                                exclusive
                                                                                size="small"
                                                                                onChange={(e, v) => { if (v !== null) setToolsEnabledFilter(v); }}
                                                                            >
                                                                                <ToggleButton value="all">All</ToggleButton>
                                                                                <ToggleButton value="enabled">Enabled</ToggleButton>
                                                                                <ToggleButton value="disabled">Disabled</ToggleButton>
                                                                            </ToggleButtonGroup>
                                                                            <ToggleButtonGroup
                                                                                value={toolsOriginFilter}
                                                                                exclusive
                                                                                size="small"
                                                                                onChange={(e, v) => { if (v !== null) setToolsOriginFilter(v); }}
                                                                                sx={{ flexWrap: 'wrap', '& .MuiToggleButton-root': { textTransform: 'none' } }}
                                                                            >
                                                                                <ToggleButton value="all">All tags</ToggleButton>
                                                                                <ToggleButton value="default">Default ({originCounts.default || 0})</ToggleButton>
                                                                                <ToggleButton value="user">User created ({originCounts.user || 0})</ToggleButton>
                                                                                <ToggleButton value="model">Model created ({originCounts.model || 0})</ToggleButton>
                                                                            </ToggleButtonGroup>
                                                                            {toolTypes.length > 0 && (
                                                                                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center', ml: { xs: 0, sm: 1 } }}>
                                                                                    <Chip
                                                                                        label="all types"
                                                                                        size="small"
                                                                                        clickable
                                                                                        color={toolsTypeFilter === 'all' ? 'primary' : 'default'}
                                                                                        variant={toolsTypeFilter === 'all' ? 'filled' : 'outlined'}
                                                                                        onClick={() => setToolsTypeFilter('all')}
                                                                                    />
                                                                                    {toolTypes.map(t => (
                                                                                        <Chip
                                                                                            key={t}
                                                                                            label={t}
                                                                                            size="small"
                                                                                            clickable
                                                                                            color={toolsTypeFilter === t ? 'primary' : 'default'}
                                                                                            variant={toolsTypeFilter === t ? 'filled' : 'outlined'}
                                                                                            onClick={() => setToolsTypeFilter(t)}
                                                                                        />
                                                                                    ))}
                                                                                </Box>
                                                                            )}
                                                                        </Box>
                                                                    </Box>

                                                                    {filteredTools.length === 0 ? (
                                                                        <Alert severity="info">No tools match the current filters.</Alert>
                                                                    ) : (
                                                                        <Box sx={{ maxHeight: 600, overflow: 'auto', pr: 0.5 }}>
                                                                            <Grid container spacing={1.5}>
                                                                                {filteredTools.map(skill => {
                                                                                    const isEnabled = skill.enabled !== false;
                                                                                    return (
                                                                                    <Grid item xs={12} md={6} key={skill.id}>
                                                                                        <Card variant="outlined" sx={{ opacity: isEnabled ? 1 : 0.62 }}>
                                                                                            <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                                                                                                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', mb: 0.5, gap: 1 }}>
                                                                                                    <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', flex: 1, minWidth: 0, flexWrap: 'wrap' }}>
                                                                                                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{skill.name}</Typography>
                                                                                                        {(() => {
                                                                                                            const origin = toolOrigin(skill);
                                                                                                            const tag = {
                                                                                                                default: { label: 'Default', title: 'Ships with the model server', sx: { color: 'var(--text-secondary)', borderColor: 'var(--border-primary)' } },
                                                                                                                user: { label: 'User created', title: 'Created by a user', sx: { color: 'var(--accent-primary)', borderColor: 'var(--accent-primary)', bgcolor: 'var(--accent-muted)' } },
                                                                                                                model: { label: 'Model created', title: 'Saved by a model with save_tool', sx: { color: 'var(--info, #60a5fa)', borderColor: 'var(--info, #60a5fa)' } },
                                                                                                            }[origin];
                                                                                                            return tag ? <Chip label={tag.label} title={tag.title} size="small" variant="outlined" sx={{ height: 18, fontSize: '0.65rem', ...tag.sx }} /> : null;
                                                                                                        })()}
                                                                                                        {skill.type && <Chip label={skill.type} size="small" sx={{ height: 18, fontSize: '0.65rem' }} />}
                                                                                                        {!isEnabled && <Chip label="disabled" size="small" color="warning" sx={{ height: 18, fontSize: '0.65rem' }} />}
                                                                                                    </Box>
                                                                                                    <Switch
                                                                                                        checked={isEnabled}
                                                                                                        onChange={(e) => {
                                                                                                            fetch(`/api/skills/${skill.id}`, {
                                                                                                                credentials: 'include',
                                                                                                                method: 'PUT',
                                                                                                                headers: { 'Content-Type': 'application/json' },
                                                                                                                body: JSON.stringify({ ...skill, enabled: e.target.checked })
                                                                                                            })
                                                                                                                .then(res => res.json())
                                                                                                                .then(() => {
                                                                                                                    showSnackbar(`Tool ${e.target.checked ? 'enabled' : 'disabled'}`, 'success');
                                                                                                                    fetchSkills();
                                                                                                                })
                                                                                                                .catch(error => showSnackbar(`Failed to update tool: ${error.message}`, 'error'));
                                                                                                        }}
                                                                                                        size="small"
                                                                                                    />
                                                                                                </Box>
                                                                                                <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5, fontSize: '0.8rem', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                                                                                    {skill.description || 'No description'}
                                                                                                </Typography>
                                                                                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem' }}>
                                                                                                    {skill.createdAt ? `Created ${new Date(skill.createdAt).toLocaleDateString()}` : 'Built-in'}
                                                                                                </Typography>
                                                                                            </CardContent>
                                                                                            <CardActions sx={{ pt: 0, px: 1 }}>
                                                                                                <Button
                                                                                                    size="small"
                                                                                                    onClick={() => {
                                                                                                        setEditingSkill(skill);
                                                                                                        setSkillFormData({ systemPrompt: '', ...skill });
                                                                                                        setSkillDialogOpen(true);
                                                                                                    }}
                                                                                                    sx={{
                                                                                                        color: 'var(--accent-primary)',
                                                                                                        '&:hover': { bgcolor: 'var(--accent-muted)' },
                                                                                                    }}
                                                                                                >
                                                                                                    Edit
                                                                                                </Button>
                                                                                                <Button
                                                                                                    size="small"
                                                                                                    onClick={() => handleDeleteSkill(skill.id)}
                                                                                                    sx={{
                                                                                                        color: 'var(--error, #f87171)',
                                                                                                        '&:hover': { bgcolor: 'rgba(248,113,113,0.10)' },
                                                                                                    }}
                                                                                                >
                                                                                                    Delete
                                                                                                </Button>
                                                                                            </CardActions>
                                                                                        </Card>
                                                                                    </Grid>
                                                                                    );
                                                                                })}
                                                                            </Grid>
                                                                        </Box>
                                                                    )}
                                                                </>
                                                            )}
                                                            </Box>
                                                            </Collapse>
                                                        </Box>
                                                        );
                                                    })()}
                                                </CardContent>
                                            </Card>
                                        </Grid>
                                    ))}
                                </Grid>
                            </AppsPanel>
                        )}

                        {/* Automations are built + managed entirely in the Chat app
                            (sidebar → Automation); the webapp tab was removed. */}
                        {visibleTabOrder[activeTab] === 10 && (
                            <MemoryPanel />
                        )}
                    </Box>
                </Box>
            </Box>

            {/* Agent Dialog */}
            <Dialog open={agentDialogOpen} onClose={() => { setAgentDialogOpen(false); setEditingAgent(null); }} maxWidth="md" fullWidth fullScreen={isMobile}>
                <DialogTitle>{editingAgent ? 'Edit Agent' : 'Create Agent'}</DialogTitle>
                <DialogContent>
                    <TextField
                        fullWidth
                        label="Name"
                        value={agentFormData.name}
                        onChange={(e) => setAgentFormData({ ...agentFormData, name: e.target.value })}
                        sx={{ mt: 2, mb: 2 }}
                    />
                    <TextField
                        fullWidth
                        label="Description"
                        multiline
                        rows={2}
                        value={agentFormData.description}
                        onChange={(e) => setAgentFormData({ ...agentFormData, description: e.target.value })}
                        sx={{ mb: 2 }}
                    />
                    <FormControl fullWidth sx={{ mb: 2 }}>
                        <InputLabel>Model</InputLabel>
                        <Select
                            value={agentFormData.modelName || ''}
                            onChange={(e) => setAgentFormData({ ...agentFormData, modelName: e.target.value })}
                            label="Model"
                        >
                            <MenuItem value="">None</MenuItem>
                            {models.map(model => (
                                <MenuItem key={model.name} value={model.name}>{model.name}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <TextField
                        fullWidth
                        label="System Prompt"
                        multiline
                        rows={4}
                        value={agentFormData.systemPrompt}
                        onChange={(e) => setAgentFormData({ ...agentFormData, systemPrompt: e.target.value })}
                        sx={{ mb: 2 }}
                    />
                    <Autocomplete
                        multiple
                        options={skills.map(s => s.name).filter(Boolean)}
                        value={Array.isArray(agentFormData.skills) ? agentFormData.skills : []}
                        onChange={(e, newValue) => setAgentFormData({ ...agentFormData, skills: newValue })}
                        renderTags={(value, getTagProps) =>
                            value.map((option, index) => (
                                <Chip variant="outlined" label={option} size="small" {...getTagProps({ index })} key={option} />
                            ))
                        }
                        renderInput={(params) => (
                            <TextField
                                {...params}
                                label="Allowed Skills"
                                placeholder="Select tools"
                                helperText="Restrict this agent to a specific set of tools. Leave empty to allow all enabled tools."
                            />
                        )}
                        sx={{ mb: 2 }}
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => { setAgentDialogOpen(false); setEditingAgent(null); }}>Cancel</Button>
                    <Button onClick={editingAgent ? handleUpdateAgent : handleCreateAgent} variant="contained">
                        {editingAgent ? 'Update' : 'Create'}
                    </Button>
                </DialogActions>
            </Dialog>

            {/* Tool Dialog */}
            <Dialog open={skillDialogOpen} onClose={() => { setSkillDialogOpen(false); setEditingSkill(null); }} maxWidth="md" fullWidth fullScreen={isMobile}>
                <DialogTitle>{editingSkill ? 'Edit Tool' : 'Create Tool'}</DialogTitle>
                <DialogContent>
                    <TextField
                        fullWidth
                        label="Name"
                        value={skillFormData.name}
                        onChange={(e) => setSkillFormData({ ...skillFormData, name: e.target.value })}
                        sx={{ mt: 2, mb: 2 }}
                    />
                    <TextField
                        fullWidth
                        label="Description"
                        multiline
                        rows={2}
                        value={skillFormData.description}
                        onChange={(e) => setSkillFormData({ ...skillFormData, description: e.target.value })}
                        sx={{ mb: 2 }}
                    />
                    <FormControl fullWidth sx={{ mb: 2 }}>
                        <InputLabel>Type</InputLabel>
                        <Select
                            value={skillFormData.type}
                            onChange={(e) => setSkillFormData({ ...skillFormData, type: e.target.value })}
                            label="Type"
                        >
                            <MenuItem value="tool">Tool</MenuItem>
                            <MenuItem value="function">Function</MenuItem>
                            <MenuItem value="command">Command</MenuItem>
                        </Select>
                    </FormControl>
                    <TextField
                        fullWidth
                        label="Code"
                        multiline
                        rows={8}
                        value={skillFormData.code}
                        onChange={(e) => setSkillFormData({ ...skillFormData, code: e.target.value })}
                        sx={{ mb: 2, fontFamily: 'monospace' }}
                        helperText="Enter the code or script for this tool"
                    />
                    <TextField
                        fullWidth
                        label="Prompt"
                        multiline
                        rows={4}
                        value={skillFormData.systemPrompt || ''}
                        onChange={(e) => setSkillFormData({ ...skillFormData, systemPrompt: e.target.value })}
                        sx={{ mb: 2 }}
                        helperText="Optional. Instructions the model sees when this tool is called — use it to enforce defaults, output format, or behavior rules. First sentence also appears in the tool description shown to the model during selection."
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => { setSkillDialogOpen(false); setEditingSkill(null); }}>Cancel</Button>
                    <Button onClick={editingSkill ? handleUpdateSkill : handleCreateSkill} variant="contained">
                        {editingSkill ? 'Update' : 'Create'}
                    </Button>
                </DialogActions>
            </Dialog>

            {/* Task Dialog */}
            <Dialog open={taskDialogOpen} onClose={() => setTaskDialogOpen(false)} maxWidth="sm" fullWidth fullScreen={isMobile}>
                <DialogTitle>Create Task</DialogTitle>
                <DialogContent>
                    <FormControl fullWidth sx={{ mt: 2, mb: 2 }}>
                        <InputLabel>Agent</InputLabel>
                        <Select
                            value={taskFormData.agentId}
                            onChange={(e) => setTaskFormData({ ...taskFormData, agentId: e.target.value })}
                            label="Agent"
                        >
                            {agents.map(agent => (
                                <MenuItem key={agent.id} value={agent.id}>{agent.name}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <TextField
                        fullWidth
                        label="Description"
                        multiline
                        rows={3}
                        value={taskFormData.description}
                        onChange={(e) => setTaskFormData({ ...taskFormData, description: e.target.value })}
                        sx={{ mb: 2 }}
                    />
                    <FormControl fullWidth sx={{ mb: 2 }}>
                        <InputLabel>Priority</InputLabel>
                        <Select
                            value={taskFormData.priority}
                            onChange={(e) => setTaskFormData({ ...taskFormData, priority: e.target.value })}
                            label="Priority"
                        >
                            <MenuItem value="low">Low</MenuItem>
                            <MenuItem value="medium">Medium</MenuItem>
                            <MenuItem value="high">High</MenuItem>
                        </Select>
                    </FormControl>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setTaskDialogOpen(false)}>Cancel</Button>
                    <Button onClick={handleCreateTask} variant="contained">Create</Button>
                </DialogActions>
            </Dialog>

            {/* Reset Confirmation Dialog */}
            <Dialog open={resetDialogOpen} onClose={() => setResetDialogOpen(false)} maxWidth="sm" fullWidth fullScreen={isMobile}>
                <DialogTitle>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <WarningIcon color="error" />
                        <Typography variant="h6">System Reset Confirmation</Typography>
                    </Box>
                </DialogTitle>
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
                    <Button onClick={() => {
                        setResetDialogOpen(false);
                        setResetConfirmation('');
                        setResetChecked(false);
                    }}>
                        Cancel
                    </Button>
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

            {/* Load HuggingFace repo via sglang (non-GGUF formats) */}
            <Dialog
                open={hfLoadDialog.open}
                onClose={() => !hfLoading && setHfLoadDialog({ open: false, repoId: '', format: '' })}
                maxWidth="sm"
                fullWidth
            >
                <DialogTitle sx={{ pb: 1 }}>
                    Load from Hugging Face
                    <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 0.5 }}>
                        {hfLoadDialog.format ? `${hfLoadDialog.format.toUpperCase()} · ` : ''}The engine downloads weights from HuggingFace on first start
                    </Typography>
                </DialogTitle>
                <DialogContent>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
                        <TextField
                            label="HuggingFace repo"
                            value={hfLoadDialog.repoId}
                            disabled
                            size="small"
                            InputProps={{ sx: { fontFamily: 'monospace' } }}
                        />
                        <EngineHint hfRepoId={hfLoadDialog.open ? hfLoadDialog.repoId : ''} format={hfLoadDialog.format} />
                        <FormControl size="small" fullWidth>
                            <InputLabel>Engine</InputLabel>
                            <Select
                                label="Engine"
                                value={hfLoadConfig.engine || 'auto'}
                                onChange={e => setHfLoadConfig(c => ({ ...c, engine: e.target.value }))}
                            >
                                <MenuItem value="auto">Automatic</MenuItem>
                                <MenuItem value="sglang">SGLang</MenuItem>
                                <MenuItem value="vllm">vLLM</MenuItem>
                            </Select>
                        </FormControl>
                        <GpuSelector
                            gpus={gpuInventory}
                            value={hfLoadConfig.gpuDevices}
                            onChange={next => setHfLoadConfig(c => ({
                                ...c,
                                gpuDevices: next,
                                // sglang shards across every VISIBLE card, so the
                                // tensor-parallel size follows the pin.
                                tensorParallelSize: next.length ? next.length : (gpuInventory.length || c.tensorParallelSize)
                            }))}
                            disabled={hfLoading}
                        />

                        <TextField
                            label="Max model length (context window)"
                            type="number"
                            value={hfLoadConfig.maxModelLen}
                            onChange={e => setHfLoadConfig(c => ({ ...c, maxModelLen: e.target.value }))}
                            inputProps={{ min: 256, max: 1048576, step: 1024 }}
                            size="small"
                            helperText="Larger = more VRAM. The chat tool catalog is ~7K tokens, so set ≥16K for chat use."
                        />
                        <TextField
                            label="GPU memory utilization"
                            type="number"
                            value={hfLoadConfig.memFractionStatic}
                            onChange={e => setHfLoadConfig(c => ({ ...c, memFractionStatic: e.target.value }))}
                            inputProps={{ min: 0.1, max: 1.0, step: 0.05 }}
                            size="small"
                            helperText="Fraction of GPU memory sglang may use (0.1–1.0)."
                        />
                        <TextField
                            label="Tensor parallel size"
                            type="number"
                            value={hfLoadConfig.tensorParallelSize}
                            onChange={e => setHfLoadConfig(c => ({ ...c, tensorParallelSize: e.target.value }))}
                            inputProps={{ min: 1, max: 8, step: 1 }}
                            size="small"
                            helperText="Number of GPUs to split the model across. Auto-prefilled to all detected GPUs."
                        />
                        <TextField
                            label="CPU offload (GB)"
                            type="number"
                            value={hfLoadConfig.cpuOffloadGb}
                            onChange={e => setHfLoadConfig(c => ({ ...c, cpuOffloadGb: e.target.value }))}
                            inputProps={{ min: 0, max: 256, step: 1 }}
                            size="small"
                            helperText="Move N GB of weights to CPU RAM to fit a larger model. 0 = GPU only."
                        />
                        <FormControl size="small">
                            <InputLabel>KV cache dtype</InputLabel>
                            <Select
                                label="KV cache dtype"
                                value={hfLoadConfig.kvCacheDtype}
                                onChange={e => setHfLoadConfig(c => ({ ...c, kvCacheDtype: e.target.value }))}
                            >
                                <MenuItem value="auto">auto</MenuItem>
                                <MenuItem value="fp8">fp8</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>Tool-call parser</InputLabel>
                            <Select
                                label="Tool-call parser"
                                value={hfLoadConfig.toolCallParser}
                                onChange={e => setHfLoadConfig(c => ({ ...c, toolCallParser: e.target.value }))}
                            >
                                <MenuItem value="">auto-detect from repo name</MenuItem>
                                <MenuItem value="hermes">hermes (Qwen, OpenChat, default)</MenuItem>
                                <MenuItem value="qwen3_coder">qwen3_coder</MenuItem>
                                <MenuItem value="llama3_json">llama3_json</MenuItem>
                                <MenuItem value="mistral">mistral</MenuItem>
                                <MenuItem value="deepseek_v3">deepseek_v3</MenuItem>
                                <MenuItem value="phi4_mini_json">phi4_mini_json</MenuItem>
                                <MenuItem value="glm45">glm45</MenuItem>
                                <MenuItem value="granite">granite</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.contextShift} onChange={e => setHfLoadConfig(c => ({ ...c, contextShift: e.target.checked }))} />}
                            label="Context shift (auto-truncate to fit context window)"
                        />
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.disableThinking} onChange={e => setHfLoadConfig(c => ({ ...c, disableThinking: e.target.checked }))} />}
                            label="Disable thinking (suppress <think> blocks for reasoning models)"
                        />
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.compressMemory} onChange={e => setHfLoadConfig(c => ({ ...c, compressMemory: e.target.checked }))} />}
                            label="AIMem (compress older conversation messages)"
                        />
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.trustRemoteCode} onChange={e => setHfLoadConfig(c => ({ ...c, trustRemoteCode: e.target.checked }))} />}
                            label="Trust remote code (required for some custom architectures)"
                        />
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.enforceEager} onChange={e => setHfLoadConfig(c => ({ ...c, enforceEager: e.target.checked }))} />}
                            label="Enforce eager (disable CUDA graphs)"
                        />
                        <Typography variant="caption" sx={{ color: 'text.secondary', mt: -1.5, ml: 5 }}>
                            Off (default) uses CUDA graphs for ~10-30% more throughput. Flip ON only if you hit cudaErrorUnsupportedPtxVersion (older driver / arch).
                        </Typography>
                    </Box>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setHfLoadDialog({ open: false, repoId: '', format: '' })} disabled={hfLoading}>
                        Cancel
                    </Button>
                    <Button onClick={handleLoadHf} variant="contained" disabled={hfLoading}>
                        {hfLoading ? <CircularProgress size={18} /> : 'Load with sglang'}
                    </Button>
                </DialogActions>
            </Dialog>

            {/* llama.cpp Load Dialog — opened by clicking Load on a downloaded
                GGUF model. Mirrors the HF sglang dialog so the user gets the same
                "configure and launch" pattern for both backends. */}
            <Dialog
                open={llamacppLoadDialog.open}
                onClose={() => !llamacppLoading && setLlamacppLoadDialog({ open: false, modelName: '' })}
                maxWidth="sm"
                fullWidth
            >
                <DialogTitle sx={{ pb: 1 }}>
                    Load model
                    <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 0.5 }}>
                        Pick the engine, then its settings
                    </Typography>
                </DialogTitle>
                <DialogContent>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
                        <TextField
                            label="Model"
                            value={llamacppLoadDialog.modelName}
                            disabled
                            size="small"
                            InputProps={{ sx: { fontFamily: 'monospace' } }}
                        />
                        <EnginePicker
                            engines={loadEngines && loadEngines.engines}
                            recommended={loadEngines && loadEngines.recommended}
                            value={loadEngine}
                            onChange={(id) => pickLoadEngine(id)}
                            disabled={llamacppLoading}
                        />
                        {loadEngine !== 'llamacpp' && (
                            <EngineLoadForm
                                engine={loadEngine}
                                option={((loadEngines && loadEngines.engines) || []).find(e => e.id === loadEngine)}
                                gpus={(loadEngines && loadEngines.gpus) || []}
                                form={engineForm}
                                setForm={setEngineForm}
                            />
                        )}
                        {loadEngine === 'llamacpp' && (<>

                        {/* Optimal Settings — moved from the old Launch Settings
                            panel into the dialog so the user can apply them per
                            launch, not as a global default. */}
                        {(() => {
                            const matchedModel = models.find(m => m.name === llamacppLoadDialog.modelName);
                            return matchedModel?.fileSize ? (
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 1, bgcolor: 'action.hover', borderRadius: 1 }}>
                                    <Typography variant="caption" sx={{ flex: 1, color: 'text.secondary' }}>
                                        {(matchedModel.fileSize / 1024 / 1024 / 1024).toFixed(1)} GB on disk
                                    </Typography>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        startIcon={loadingOptimalSettings ? <CircularProgress size={14} color="inherit" /> : null}
                                        onClick={() => fetchOptimalSettings(matchedModel)}
                                        disabled={loadingOptimalSettings}
                                    >
                                        Apply Optimal
                                    </Button>
                                </Box>
                            ) : null;
                        })()}
                        {optimalSettingsNotes.length > 0 && (
                            <Box>
                                {optimalSettingsNotes.map((note, idx) => (
                                    <Alert key={idx} severity="info" sx={{ py: 0, mb: 0.5, '& .MuiAlert-message': { fontSize: '0.75rem' } }}>
                                        {note}
                                    </Alert>
                                ))}
                            </Box>
                        )}

                        <GpuSelector
                            gpus={gpuInventory}
                            value={llamacppConfig.gpuDevices}
                            onChange={next => setLlamacppConfig(c => ({ ...c, gpuDevices: next }))}
                            disabled={llamacppLoading}
                        />

                        {(gpuInventory || []).length > 1 && (
                            <Tooltip title="How the model is spread across several GPUs. Layer: the cards take turns (more VRAM, not more speed). Tensor: both cards read half of every weight at once — measured +65-85% generation speed on 2 cards, with cold prefill of long prompts about half as fast. Tensor needs exactly 2 cards (pick them above)." placement="top-start">
                                <FormControl size="small">
                                    <InputLabel>Multi-GPU split</InputLabel>
                                    <Select
                                        value={llamacppConfig.splitMode || ''}
                                        label="Multi-GPU split"
                                        onChange={e => {
                                            const next = { ...llamacppConfig, splitMode: e.target.value };
                                            // Measured: MTP draft n-max 2 is fastest under a tensor
                                            // split, 3 under a layer split. Follow the mode unless
                                            // the user picked another value.
                                            if (e.target.value === 'tensor' && Number(next.specDraftNMax) === 3) next.specDraftNMax = 2;
                                            else if (e.target.value !== 'tensor' && llamacppConfig.splitMode === 'tensor' && Number(next.specDraftNMax) === 2) next.specDraftNMax = 3;
                                            if (e.target.value === 'tensor') next.backendSampling = false;
                                            setLlamacppConfig(next);
                                        }}
                                    >
                                        <MenuItem value="">Layer (default — cards take turns)</MenuItem>
                                        <MenuItem value="tensor">Tensor (parallel — 2 GPUs, fastest generation)</MenuItem>
                                        <MenuItem value="row">Row (legacy parallel split)</MenuItem>
                                    </Select>
                                </FormControl>
                            </Tooltip>
                        )}

                        {ngramInfo && (() => {
                            const gb = (n) => `${(Number(n || 0) / 1e9).toFixed(1)} GB`;
                            const where = { gpu: 'VRAM', ram: 'system RAM', disk: 'the SSD (read on demand)' };
                            const plan = ngramInfo.plan || {};
                            const ownLabel = `Model's own table${ngramInfo.tableSource === 'bundled' && ngramInfo.tableType ? ` (${ngramInfo.tableType}, ${gb(ngramInfo.tableBytes)})` : ''}`;
                            return (
                                <Box sx={{ p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                                    <Box>
                                        <Typography variant="subtitle2">N-gram table</Typography>
                                        <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                                            This model has a {gb(ngramInfo.tableBytes)} n-gram lookup table{ngramInfo.ngramSize ? ` (${ngramInfo.ngramSize}-grams)` : ''}. Each token reads only a few rows of it, so it can stay out of VRAM.
                                        </Typography>
                                    </Box>
                                    <Tooltip title="Auto: VRAM only when the model, the table and the context all fit with room to spare; otherwise system RAM when it is free; otherwise the table stays on the SSD and rows are read as needed (the OS caches the ones in use)." placement="top-start">
                                        <FormControl size="small">
                                            <InputLabel>N-gram table location</InputLabel>
                                            <Select
                                                value={llamacppConfig.ngramOffload || 'auto'}
                                                label="N-gram table location"
                                                onChange={e => setLlamacppConfig(c => ({ ...c, ngramOffload: e.target.value }))}
                                                disabled={llamacppLoading}
                                            >
                                                <MenuItem value="auto">Auto{(llamacppConfig.ngramOffload || 'auto') === 'auto' && plan.placement ? ` — ${where[plan.placement]}` : ''}</MenuItem>
                                                <MenuItem value="gpu">VRAM{plan.fitsVram === false ? ' (does not fit well)' : ''}</MenuItem>
                                                <MenuItem value="ram">System RAM{plan.fitsRam === false ? ' (not enough free)' : ''}</MenuItem>
                                                <MenuItem value="disk">SSD, read on demand</MenuItem>
                                            </Select>
                                        </FormControl>
                                    </Tooltip>
                                    {(ngramInfo.tables || []).length > 0 && (
                                        <Tooltip title="Swap the table for one at another precision (llama.cpp --ple). A higher precision is closer to the original model; it costs RAM or SSD space, not VRAM, unless the table is placed in VRAM." placement="top-start">
                                            <FormControl size="small">
                                                <InputLabel>Table precision</InputLabel>
                                                <Select
                                                    value={llamacppConfig.ngramTable || ''}
                                                    label="Table precision"
                                                    onChange={e => setLlamacppConfig(c => ({ ...c, ngramTable: e.target.value }))}
                                                    disabled={llamacppLoading}
                                                >
                                                    <MenuItem value="">{ownLabel}</MenuItem>
                                                    {ngramInfo.tables.map(t => (
                                                        <MenuItem key={t.name} value={t.name}>{t.type || 'table'} · {gb(t.bytes)} · {t.name}</MenuItem>
                                                    ))}
                                                </Select>
                                            </FormControl>
                                        </Tooltip>
                                    )}
                                    {plan.reason && (
                                        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                                            {(llamacppConfig.ngramOffload || 'auto') === 'auto' ? `Auto picks ${where[plan.placement] || '—'}: ${plan.reason}.` : plan.reason}
                                            {ngramInfo.host?.availableBytes ? ` RAM free now: ${gb(ngramInfo.host.availableBytes)}.` : ''}
                                        </Typography>
                                    )}
                                    {(ngramInfo.missingParts || []).length > 0 && (
                                        <Alert severity="warning" sx={{ py: 0 }}>The model's table file is missing — finish the download or choose a table above.</Alert>
                                    )}
                                </Box>
                            );
                        })()}

                        <FormControl size="small">
                            <InputLabel>GPU Layers</InputLabel>
                            <Select
                                label="GPU Layers"
                                value={llamacppConfig.nGpuLayers}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, nGpuLayers: e.target.value })}
                            >
                                <MenuItem value={-1}>All (-1)</MenuItem>
                                <MenuItem value={0}>None (CPU)</MenuItem>
                                <MenuItem value={10}>10</MenuItem>
                                <MenuItem value={20}>20</MenuItem>
                                <MenuItem value={30}>30</MenuItem>
                                <MenuItem value={40}>40</MenuItem>
                                <MenuItem value={50}>50</MenuItem>
                                <MenuItem value={80}>80</MenuItem>
                                <MenuItem value={100}>100</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>Context Size</InputLabel>
                            <Select
                                label="Context Size"
                                value={llamacppConfig.contextSize}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, contextSize: e.target.value })}
                            >
                                <MenuItem value={2048}>2048</MenuItem>
                                <MenuItem value={4096}>4096</MenuItem>
                                <MenuItem value={8192}>8192</MenuItem>
                                <MenuItem value={16384}>16K</MenuItem>
                                <MenuItem value={32768}>32K</MenuItem>
                                <MenuItem value={65536}>64K</MenuItem>
                                <MenuItem value={131072}>128K</MenuItem>
                                <MenuItem value={262144}>256K</MenuItem>
                                <MenuItem value={524288}>512K</MenuItem>
                                <MenuItem value={1048576}>1M</MenuItem>
                            </Select>
                        </FormControl>

                        <FormControl size="small">
                            <InputLabel>KV cache K</InputLabel>
                            <Select
                                label="KV cache K"
                                value={llamacppConfig.cacheTypeK}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, cacheTypeK: e.target.value })}
                            >
                                <MenuItem value="f16">f16 (default)</MenuItem>
                                <MenuItem value="q8_0">q8_0 (saves memory)</MenuItem>
                                <MenuItem value="q4_0">q4_0 (max savings)</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>KV cache V</InputLabel>
                            <Select
                                label="KV cache V"
                                value={llamacppConfig.cacheTypeV}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, cacheTypeV: e.target.value })}
                            >
                                <MenuItem value="f16">f16 (default)</MenuItem>
                                <MenuItem value="q8_0">q8_0 (saves memory)</MenuItem>
                                <MenuItem value="q4_0">q4_0 (max savings)</MenuItem>
                            </Select>
                        </FormControl>
                        {((llamacppConfig.cacheTypeK !== 'f16' || llamacppConfig.cacheTypeV !== 'f16') && !llamacppConfig.flashAttention) && (
                            <Alert severity="warning" sx={{ fontSize: '0.78rem', py: 0.5, '& .MuiAlert-message': { py: 0.5 } }}>
                                Quantized KV cache requires Flash Attention. llama.cpp will reject this combo at load. Enable the Flash Attention toggle below or revert KV cache to f16.
                            </Alert>
                        )}

                        <TextField
                            label="Threads"
                            type="number"
                            value={llamacppConfig.threads}
                            onChange={e => setLlamacppConfig({ ...llamacppConfig, threads: parseInt(e.target.value) || 0 })}
                            inputProps={{ min: 0, step: 1 }}
                            size="small"
                            helperText="0 = auto"
                        />
                        <FormControl size="small">
                            <InputLabel>Parallel Slots</InputLabel>
                            <Select
                                label="Parallel Slots"
                                value={llamacppConfig.parallelSlots}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, parallelSlots: e.target.value })}
                            >
                                <MenuItem value={1}>1</MenuItem>
                                <MenuItem value={2}>2</MenuItem>
                                <MenuItem value={4}>4</MenuItem>
                                <MenuItem value={8}>8</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>Batch Size</InputLabel>
                            <Select
                                label="Batch Size"
                                value={llamacppConfig.batchSize}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, batchSize: e.target.value })}
                            >
                                <MenuItem value={256}>256</MenuItem>
                                <MenuItem value={512}>512</MenuItem>
                                <MenuItem value={1024}>1024</MenuItem>
                                <MenuItem value={2048}>2048</MenuItem>
                                <MenuItem value={4096}>4096</MenuItem>
                                <MenuItem value={8192}>8192</MenuItem>
                                <MenuItem value={16384}>16384</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>Micro-batch</InputLabel>
                            <Select
                                label="Micro-batch"
                                value={llamacppConfig.ubatchSize}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, ubatchSize: e.target.value })}
                            >
                                <MenuItem value={128}>128</MenuItem>
                                <MenuItem value={256}>256</MenuItem>
                                <MenuItem value={512}>512</MenuItem>
                                <MenuItem value={1024}>1024</MenuItem>
                                <MenuItem value={2048}>2048</MenuItem>
                                <MenuItem value={4096}>4096</MenuItem>
                            </Select>
                        </FormControl>
                        <TextField
                            label="Host prompt cache (MiB)"
                            type="number"
                            value={llamacppConfig.cacheRam}
                            onChange={e => setLlamacppConfig({ ...llamacppConfig, cacheRam: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0) })}
                            inputProps={{ min: 0, step: 1024 }}
                            size="small"
                            placeholder="auto"
                            helperText="System RAM llama.cpp may use to keep saved conversation states so switching chats skips the re-prefill. Blank = auto (about two full-context states, capped by this model's share of host RAM). 0 = off — lowest RAM use, every conversation switch re-reads its whole prompt."
                        />

                        <FormControlLabel
                            control={<Switch checked={llamacppConfig.flashAttention} onChange={e => setLlamacppConfig({ ...llamacppConfig, flashAttention: e.target.checked })} />}
                            label="Flash Attention"
                        />
                        <Tooltip title="Sample the next token on the GPU so only that token crosses PCIe instead of the whole vocabulary of logits (~1 MB per token on Qwen3.x). Measured +7% generation on a model alone on one card. Ignored under a tensor split." placement="top-start">
                            <FormControlLabel
                                control={<Switch checked={llamacppConfig.backendSampling === true && llamacppConfig.splitMode !== 'tensor'} disabled={llamacppConfig.splitMode === 'tensor'} onChange={e => setLlamacppConfig({ ...llamacppConfig, backendSampling: e.target.checked })} />}
                                label="GPU sampling"
                            />
                        </Tooltip>
                        <FormControlLabel
                            control={<Switch checked={llamacppConfig.contextShift} onChange={e => setLlamacppConfig({ ...llamacppConfig, contextShift: e.target.checked })} />}
                            label="Context shift (auto-truncate to fit context window)"
                        />
                        <FormControlLabel
                            control={<Switch checked={llamacppConfig.swaFull} onChange={e => setLlamacppConfig({ ...llamacppConfig, swaFull: e.target.checked })} />}
                            label="SWA full cache (sliding-window attention)"
                        />
                        <FormControlLabel
                            control={<Switch checked={!llamacppConfig.disableThinking} onChange={e => setLlamacppConfig({ ...llamacppConfig, disableThinking: !e.target.checked })} />}
                            label="Reasoning enabled (allow <think> blocks)"
                        />
                        <FormControlLabel
                            control={<Switch checked={llamacppConfig.compressMemory} onChange={e => setLlamacppConfig({ ...llamacppConfig, compressMemory: e.target.checked })} />}
                            label="AIMem (compress older conversation messages)"
                        />

                        {/* MTP (multi-token prediction / speculative decoding) —
                            llama.cpp PR #22673 (May 2026). Bottom of the dialog
                            because the default ('none') is silent serial
                            decode; only flip it on for an `-MTP-` variant
                            GGUF, or wire a draft model. Options carry a
                            primary label + a secondary description;
                            renderValue collapses the selected option back to
                            the short title so the field stays compact. */}
                        <Box sx={{ mt: 1, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
                            <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                                MTP (advanced)
                            </Typography>
                            <Tooltip title={SETTINGS_TOOLTIPS.specType} placement="top-start">
                                <FormControl size="small" fullWidth>
                                    <InputLabel>MTP mode</InputLabel>
                                    <Select
                                        value={llamacppConfig.specType}
                                        label="MTP mode"
                                        onChange={e => setLlamacppConfig({ ...llamacppConfig, specType: e.target.value })}
                                        renderValue={(value) => ({
                                            'none': 'Off — serial decode (no MTP)',
                                            'draft-mtp': 'MTP heads (built into this model)',
                                            'draft-simple': 'Draft model (separate smaller GGUF)',
                                        }[value])}
                                    >
                                        <MenuItem value="none">
                                            <Box>
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>Off — serial decode (no MTP)</Typography>
                                                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                                                    Default. One token per forward pass. Best when the model has no MTP heads and you don't want to manage a draft GGUF.
                                                </Typography>
                                            </Box>
                                        </MenuItem>
                                        <MenuItem value="draft-mtp">
                                            <Box>
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>MTP heads (built into this model)</Typography>
                                                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                                                    Use the multi-token-prediction heads already baked into the GGUF. No second model needed. ~1.5–2× single-stream tok/s. Only works on <code>-MTP-</code> variant checkpoints: DeepSeek-V3 / R1, Qwen3-Next-MTP, Qwen3.5/3.6-MTP. Refuses to start on a plain non-MTP GGUF.
                                                </Typography>
                                            </Box>
                                        </MenuItem>
                                        <MenuItem value="draft-simple">
                                            <Box>
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>Draft model (separate smaller GGUF)</Typography>
                                                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                                                    Classic speculative decoding: a small fast model proposes tokens, the main model verifies. Best when the draft shares the main model's tokenizer (e.g. Qwen2.5-0.5B-Instruct as draft for Qwen3-8B-Instruct). Specify the draft path below.
                                                </Typography>
                                            </Box>
                                        </MenuItem>
                                    </Select>
                                </FormControl>
                            </Tooltip>
                            {llamacppConfig.specType !== 'none' && (
                                <Tooltip title={SETTINGS_TOOLTIPS.specDraftNMax} placement="top-start">
                                    <TextField
                                        size="small"
                                        type="number"
                                        label="Draft tokens per step"
                                        value={llamacppConfig.specDraftNMax}
                                        onChange={e => setLlamacppConfig({ ...llamacppConfig, specDraftNMax: Math.max(1, Math.min(16, Number(e.target.value) || 1)) })}
                                        inputProps={{ min: 1, max: 16 }}
                                        sx={{ mt: 1.5 }}
                                        fullWidth
                                    />
                                </Tooltip>
                            )}
                            {llamacppConfig.specType === 'draft-simple' && (
                                <Tooltip title={SETTINGS_TOOLTIPS.specDraftModel} placement="top-start">
                                    <TextField
                                        size="small"
                                        label="Draft model path"
                                        placeholder="/models/Qwen2.5-0.5B-Instruct-GGUF/qwen2.5-0.5b-instruct-q4_k_m.gguf"
                                        value={llamacppConfig.specDraftModel}
                                        onChange={e => setLlamacppConfig({ ...llamacppConfig, specDraftModel: e.target.value })}
                                        sx={{ mt: 1.5 }}
                                        fullWidth
                                    />
                                </Tooltip>
                            )}
                            <Tooltip title="N-gram drafting (--spec-type ngram-mod), stacked on the mode above: when the output starts repeating text already in the context — a rewritten file, a quoted tool result — whole runs are drafted at once and verified in one pass. Measured: a 1,024-token file rewrite 57 → 192 tok/s on a 27B, 80 → 459 on a 4B. Costs nothing when nothing repeats." placement="top-start">
                                <FormControlLabel
                                    sx={{ mt: 1 }}
                                    control={<Switch checked={llamacppConfig.specNgram === true} onChange={e => setLlamacppConfig({ ...llamacppConfig, specNgram: e.target.checked })} />}
                                    label="N-gram drafting (repeated text)"
                                />
                            </Tooltip>
                        </Box>
                        </>)}
                    </Box>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setLlamacppLoadDialog({ open: false, modelName: '' })} disabled={llamacppLoading}>
                        Cancel
                    </Button>
                    <Button
                        onClick={loadEngine === 'llamacpp' ? handleLoadLlamacppFromDialog : handleLoadOtherEngine}
                        variant="contained"
                        disabled={llamacppLoading || !loadEngines || !(loadEngines.engines || []).concat([{ id: 'llamacpp', viable: !(loadEngines.engines || []).length }]).find(e => e.id === loadEngine && e.viable)}
                    >
                        {llamacppLoading ? <CircularProgress size={18} /> : `Load with ${(((loadEngines && loadEngines.engines) || []).find(e => e.id === loadEngine) || { label: 'llama.cpp' }).label}`}
                    </Button>
                </DialogActions>
            </Dialog>

            {/* User Menu */}
            <Menu
                anchorEl={userMenuAnchor}
                open={Boolean(userMenuAnchor)}
                onClose={handleUserMenuClose}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            >
                <Box sx={{ px: 2, py: 1, minWidth: 200 }}>
                    <Typography variant="body2" color="text.secondary">
                        Signed in as
                    </Typography>
                    <Typography variant="body1" fontWeight={600}>
                        {user?.username}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        {user?.email}
                    </Typography>
                </Box>
                <Divider />
                <MenuItem onClick={handleLogout}>
                    <LogoutIcon sx={{ mr: 1, fontSize: 18 }} />
                    Logout
                </MenuItem>
            </Menu>

            <Snackbar
                open={snackbarOpen}
                autoHideDuration={4000}
                onClose={() => setSnackbarOpen(false)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            >
                <Alert
                    onClose={() => setSnackbarOpen(false)}
                    severity={snackbarSeverity}
                    variant="filled"
                    sx={{ borderRadius: 2 }}
                >
                    {snackbarMessage}
                </Alert>
            </Snackbar>
        </ThemeProvider>
    );
};

export default App;
