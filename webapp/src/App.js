import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ThemeProvider, alpha } from '@mui/material/styles';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import CssBaseline from '@mui/material/CssBaseline';
import Divider from '@mui/material/Divider';
import Drawer from '@mui/material/Drawer';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Snackbar from '@mui/material/Snackbar';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import {
    Search as LucideSearch,
    HardDrive as LucideHardDrive,
    Users as LucideUsers,
    KeyRound as LucideKey,
    BookOpen as LucideBookOpen,
    Terminal as LucideTerminal,
    LayoutGrid as LucideLayoutGrid,
    Boxes as LucideBoxes,
    BookMarked as LucideMemory,
} from 'lucide-react';
import { AccountCircleIcon, CheckCircleIcon, LogoutIcon, MemoryIcon, MenuIcon, WarningIcon } from './components/Icons';
import { useAuthStore } from './stores/useAuthStore';
import { useAppStore } from './stores/useAppStore';
import { usePreferencesStore } from './stores/usePreferencesStore';
import { hydrateLogs, pushLog, pushStats } from './stores/liveFeed';
import { logout as performLogout } from './services/auth';
import { createAppTheme } from './theme';
import AppSidebar from './components/AppSidebar';
import DiscoverPanel from './components/DiscoverPanel';
import ThemePicker from './components/ThemePicker';
import TabBoundary from './components/shared/TabBoundary';
import lazyTab from './components/shared/lazyTab';
import useEvent from './components/shared/useEvent';
import { clearKept, setKept } from './components/shared/useKept';
import { setHfLoadConfig, useHfLoadDialog, useLibraryLoadDialog } from './components/shared/loadState';
import { formatBytes } from './components/shared/modelFiles';

// Theme is now created dynamically using createAppTheme from ./theme.js

// Every tab but the default one loads on demand; the chunks are fetched in the
// background once the page is idle, so opening a tab stays instant.
const MyModelsTab = lazyTab(() => import('./components/MyModelsTab'));
const UsersTab = lazyTab(() => import('./components/UsersTab'));
const ApiKeysPanel = lazyTab(() => import('./components/ApiKeysPanel'));
const DocsPanel = lazyTab(() => import('./components/DocsPanel'));
const LogsTab = lazyTab(() => import('./components/LogsTab'));
const AppsTab = lazyTab(() => import('./components/AppsTab'));
const SandboxPanel = lazyTab(() => import('./components/SandboxPanel'));
const MemoryPanel = lazyTab(() => import('./components/MemoryPanel'));
const LoadDialogs = lazyTab(() => import('./components/LoadDialogs'));

// Mounted from the first time a load dialog opens, so a closing dialog can
// animate out and its settings stay.
const LoadDialogsHost = (props) => {
    const [hf] = useHfLoadDialog();
    const [library] = useLibraryLoadDialog();
    const used = useRef(false);
    if (hf.open || library.open) used.current = true;
    if (!used.current) return null;
    return <TabBoundary><Suspense fallback={null}><LoadDialogs {...props} /></Suspense></TabBoundary>;
};

const TabLoading = () => (
    <Box role="status" aria-label="Loading" sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
        <CircularProgress size={24} />
    </Box>
);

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
    // Image-generation models run on their own engine and are not chat models,
    // so they are kept apart from `instances`.
    const [imageInstances, setImageInstances] = useState([]);
    const imagePending = imageInstances.some(i => i.status !== 'running' && i.status !== 'failed');

    const [wsConnected, setWsConnected] = useState(false);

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

    // Download management state
    const [activeDownloads, setActiveDownloads] = useState([]);
    // Interrupted / partially-downloaded models (GET /api/downloads/partial).
    // Absent on older servers -> stays [] and every partial-download UI hides.
    const [partialDownloads, setPartialDownloads] = useState([]);
    const [resumingModel, setResumingModel] = useState(null);

    const [apps, setApps] = useState([]);
    const [skills, setSkills] = useState([]);
    const [apiKeys, setApiKeys] = useState([]);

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

    const wsRef = useRef(null);

    // Dynamic base URLs from current host
    const protocol = window.location.protocol;
    const hostname = window.location.hostname;
    const port = window.location.port || '3001';
    const baseUrl = `${protocol}//${hostname}:${port}`;

    const showSnackbar = useCallback((message, severity) => {
        setSnackbarMessage(message);
        setSnackbarSeverity(severity);
        setSnackbarOpen(true);
    }, []);

    // A backgrounded or sleeping tab can keep a socket that is dead in practice
    // without ever firing onclose, so returning to the page is another moment
    // worth reconciling against the server history.
    useEffect(() => {
        const onVisible = () => { if (document.visibilityState === 'visible') hydrateLogs(); };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('online', onVisible);
        return () => {
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('online', onVisible);
        };
    }, []);

    // Hydrate UI preferences (theme/accent/bubble/density) from the
    // server on mount. The store applies them to <html>/<body> so chat's
    // CSS variables resolve. Runs once; subsequent updates are pushed
    // back to the server by the store itself.
    useEffect(() => {
        usePreferencesStore.getState().hydrate();
    }, []);

    // What the tabs keep between visits belongs to this session only.
    useEffect(() => () => clearKept(), []);

    // Fetch the other tabs' code once the page has settled.
    useEffect(() => {
        const id = setTimeout(() => {
            [MyModelsTab, LogsTab, LoadDialogs, ApiKeysPanel, UsersTab, MemoryPanel, SandboxPanel, AppsTab, DocsPanel]
                .reduce((p, tab) => p.then(() => tab.preload()), Promise.resolve());
        }, 2500);
        return () => clearTimeout(id);
    }, []);

    // Initial data fetch and WebSocket setup
    useEffect(() => {
        fetchModels();
        fetchInstances();
        fetchApiKeys();
        fetchDownloads();
        fetchPartialDownloads();
        fetchApps();
        fetchSkills();
        // Backfill anything logged while this page was closed.
        hydrateLogs();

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
                    hydrateLogs();
                } else {
                    showSnackbar('Connected to backend', 'success');
                }
                reconnectAttempts = 0;
            };

            client.onmessage = (message) => {
                try {
                    const data = JSON.parse(message.data);
                    if (data.type === 'log') {
                        pushLog(data);
                    } else if (data.type === 'status') {
                        // The HF cache list is otherwise fetched ONCE on mount,
                        // so a repo downloaded while the page was open never
                        // appeared — and since the card hides at zero entries,
                        // a freshly downloaded sglang model was invisible in My
                        // Models until a full reload. Every model status frame
                        // (load finished, load failed, container gone) can have
                        // changed what is on disk.
                        setKept('models.statusTick', 0, n => n + 1);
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
                    } else if (data.type === 'download_started') {
                        fetchDownloads();
                        fetchPartialDownloads();
                        showSnackbar(`Download started: ${data.modelName}`, 'info');
                    } else if (data.type === 'system_stats') {
                        pushStats(data);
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
            .then(data => { if (Array.isArray(data)) setModels(data); })
            .catch(error => showSnackbar(`Failed to fetch models: ${error.message}`, 'error'));
    };

    // An image model that is downloading its components or loading: follow it.
    useEffect(() => {
        if (!imagePending) return undefined;
        const t = setInterval(() => { fetchInstances(); fetchModels(); }, 4000);
        return () => clearInterval(t);
    }, [imagePending]); // eslint-disable-line react-hooks/exhaustive-deps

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
            fetch('/api/image/status', { credentials: 'include' })
                .then(r => (r.ok ? r.json() : null))
                .then((j) => { if (j && Array.isArray(j.instances)) setImageInstances(j.instances); })
                .catch(() => {});
        } catch (error) {
            console.error('Error fetching instances:', error);
        }
    };

    const fetchApiKeys = () => {
        fetch('/api/api-keys', { credentials: 'include' })
            .then(res => res.json())
            .then(data => { if (Array.isArray(data)) setApiKeys(data); })
            .catch(error => console.error('Error fetching API keys:', error));
    };

    const fetchDownloads = () => {
        fetch('/api/downloads', { credentials: 'include' })
            .then(res => res.json())
            .then(data => { if (Array.isArray(data)) setActiveDownloads(data); })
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
            .then(data => { if (Array.isArray(data)) setApps(data); })
            .catch(error => console.error('Error fetching apps:', error));
    };

    const fetchSkills = () => {
        fetch('/api/skills', { credentials: 'include' })
            .then(res => res.json())
            .then(data => { if (Array.isArray(data)) setSkills(data); })
            .catch(error => console.error('Error fetching skills:', error));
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

    const activeId = visibleTabOrder[activeTab];
    const activeLabel = tabDefinitions.find(t => t.id === activeId)?.label || '';

    // A download the server only sees on disk sends no progress frames: refresh
    // the model list every 4 s while one runs and My Models is open.
    const myModelsOpen = activeId === 1;
    const diskDownloadRunning = models.some(m => m.downloadState?.status === 'downloading')
        && !activeDownloads.some(d => d.status === 'downloading');
    useEffect(() => {
        if (!myModelsOpen || !diskDownloadRunning) return undefined;
        const t = setInterval(() => { if (!document.hidden) fetchModels(); }, 4000);
        return () => clearInterval(t);
    }, [myModelsOpen, diskDownloadRunning]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleStopInstance = (modelName, backend = 'llamacpp') => {
        showSnackbar(`Stopping ${modelName}...`, 'info');
        // HF-repo instance keys contain '/' (e.g. owner/name), which would split
        // the URL into too many segments and fall through to a 404 — encode it.
        const encodedName = encodeURIComponent(modelName);
        const endpoint = backend === 'image'
            ? `/api/image/instances/${encodedName}`
            : backend === 'sglang'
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

    // Stable handlers for the memoised tabs.
    const refreshModels = useEvent(fetchModels);
    const refreshInstances = useEvent(fetchInstances);
    const refreshApiKeys = useEvent(fetchApiKeys);
    const refreshSkills = useEvent(fetchSkills);
    const onCopy = useEvent(copyToClipboard);
    const onStopInstance = useEvent(handleStopInstance);
    const onDeleteModel = useEvent(handleDeleteModel);
    const onResumeDownload = useEvent(handleResumeDownload);
    const onDiscardPartial = useEvent(handleDiscardPartial);
    const onCancelDownload = useEvent(handleCancelDownload);
    const onAppStart = useEvent(handleAppStart);
    const onAppStop = useEvent(handleAppStop);
    const onAppRestart = useEvent(handleAppRestart);
    const openDiscover = useEvent(() => setActiveTab(visibleTabOrder.indexOf(0)));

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
                                        {activeLabel}
                                    </Box>
                                    {/* Desktop slot: show the active tab's label so the header is
                                        contextual, not a static brand string. The brand "Model
                                        Server" lives in the sidebar; repeating it here was
                                        redundant. */}
                                    <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>
                                        {activeLabel}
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
                        <TabBoundary key={activeId}>
                            <Suspense fallback={<TabLoading />}>
                                {activeId === 0 && (
                                    <DiscoverPanel
                                        showSnackbar={showSnackbar}
                                        partialDownloads={partialDownloads}
                                        activeDownloads={activeDownloads}
                                        resumingModel={resumingModel}
                                        handleResumeDownload={onResumeDownload}
                                        handleDiscardPartial={onDiscardPartial}
                                        handleCancelDownload={onCancelDownload}
                                    />
                                )}
                                {activeId === 1 && (
                                    <MyModelsTab
                                        showSnackbar={showSnackbar}
                                        user={user}
                                        models={models}
                                        instances={instances}
                                        liveInstances={liveInstances}
                                        imageInstances={imageInstances}
                                        activeDownloads={activeDownloads}
                                        resumingModel={resumingModel}
                                        fetchModels={refreshModels}
                                        fetchInstances={refreshInstances}
                                        handleStopInstance={onStopInstance}
                                        handleDeleteModel={onDeleteModel}
                                        handleCancelDownload={onCancelDownload}
                                        handleResumeDownload={onResumeDownload}
                                        onOpenDiscover={openDiscover}
                                    />
                                )}
                                {activeId === 2 && <UsersTab user={user} showSnackbar={showSnackbar} isMobile={isMobile} />}
                                {activeId === 3 && isAdmin && (
                                    <ApiKeysPanel
                                        apiKeys={apiKeys}
                                        skills={skills}
                                        fetchApiKeys={refreshApiKeys}
                                        copyToClipboard={onCopy}
                                        showSnackbar={showSnackbar}
                                        isMobile={isMobile}
                                    />
                                )}
                                {activeId === 4 && (
                                    <DocsPanel
                                        apiKeys={apiKeys}
                                        baseUrl={baseUrl}
                                        copyToClipboard={onCopy}
                                        fetchModels={refreshModels}
                                        fetchInstances={refreshInstances}
                                        showSnackbar={showSnackbar}
                                        isMobile={isMobile}
                                    />
                                )}
                                {activeId === 5 && <LogsTab wsConnected={wsConnected} isMobile={isMobile} />}
                                {activeId === 6 && isAdmin && (
                                    <AppsTab
                                        apps={apps}
                                        skills={skills}
                                        fetchSkills={refreshSkills}
                                        handleAppStart={onAppStart}
                                        handleAppStop={onAppStop}
                                        handleAppRestart={onAppRestart}
                                        showSnackbar={showSnackbar}
                                        isMobile={isMobile}
                                    />
                                )}
                                {activeId === 7 && <SandboxPanel showSnackbar={showSnackbar} isMobile={isMobile} />}
                                {/* Automations are built + managed entirely in the Chat app
                                    (sidebar → Automation); the webapp tab was removed. */}
                                {activeId === 10 && <MemoryPanel />}
                            </Suspense>
                        </TabBoundary>
                    </Box>
                </Box>
            </Box>

            <LoadDialogsHost
                models={models}
                fetchModels={refreshModels}
                fetchInstances={refreshInstances}
                showSnackbar={showSnackbar}
                isMobile={isMobile}
            />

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
