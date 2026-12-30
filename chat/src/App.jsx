import React, { useState, useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import ChatContainer from './components/chat/ChatContainer';
import { LoginForm, PasswordResetForm } from './components/SignIn';
import { lazyPart } from './utils/lazyPart';
import ErrorBoundary, { PageFailed } from './components/ErrorBoundary';
import { useChatStore, promptsFromApi } from './stores/useChatStore';
import { ToastProvider, useShowSnackbar } from './components/Toast';
import { ConfirmProvider } from './components/ConfirmDialog';
import { loadGoogleFont } from './fontLoader';
import { hydrateFromServer as hydratePreferencesFromServer, watchAndSync as watchPreferenceSync } from './serverPreferencesSync';
import { onNotice, startArgus, stopArgus, useArgus } from './utils/argus';

const ArgusView = lazyPart(
    () => import(/* webpackChunkName: "argus" */ './components/argus/ArgusView'),
    <div className="flex-1 flex items-center justify-center" aria-busy="true"><Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--ink-4)' }} /></div>,
);

// Inner App component that has access to toast context
function AppContent() {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loginError, setLoginError] = useState('');
    const [loginLoading, setLoginLoading] = useState(false);
    const [showResetPassword, setShowResetPassword] = useState(false);
    const [models, setModels] = useState([]);
    const [systemPrompts, setSystemPrompts] = useState([]);

    // Get theme and settings from zustand store
    const theme = useChatStore((state) => state.theme);
    const view = useChatStore((state) => state.view);
    const settings = useChatStore((state) => state.settings);
    const setStoreUser = useChatStore((state) => state.setUser);
    const setStoreSystemPrompts = useChatStore((state) => state.setSystemPrompts);

    // Toast notification system
    const showSnackbar = useShowSnackbar();

    // Apply theme and font classes to document body
    useEffect(() => {
        const fontSize = settings?.fontSize || 'medium';
        const fontFamily = settings?.fontFamily || 'system';
        document.body.className = `theme-${theme} font-size-${fontSize} font-family-${fontFamily}`;
        // Phone browser bar follows the theme's page colour.
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) {
            const bg = getComputedStyle(document.body).getPropertyValue('--bg-primary').trim();
            if (bg) meta.setAttribute('content', bg);
        }

        // Dynamically load Google Font when font family changes
        loadGoogleFont(fontFamily);
    }, [theme, settings?.fontSize, settings?.fontFamily]);

    // Check authentication status on mount.
    //
    // Also sweep any orphan localStorage keys that used to cache
    // server-owned data. Current sweep: `chat-system-prompts` —
    // the store stopped reading it but users who loaded the app
    // with the old bundle still have a stale blob sitting there,
    // which is what made "deleted prompts keep coming back" look
    // like it wasn't fixed. Safe to remove on every boot; server
    // is the source of truth and loadSystemPrompts() repopulates.
    useEffect(() => {
        try { localStorage.removeItem('chat-system-prompts'); } catch (_) {}
        checkAuth();
    }, []);

    // Load models and system prompts when authenticated. Also hydrate
    // UI preferences from the server (theme/font/layout shared with
    // webapp:3001) and start watching local store changes to push them
    // back. localStorage stays the per-device source of truth between
    // sessions; the server endpoint is the cross-device/app one.
    useEffect(() => {
        if (user) {
            loadModels();
            loadSystemPrompts();
            startArgus();
            hydratePreferencesFromServer();
            watchPreferenceSync();
        }
    }, [user]);

    const checkAuth = async () => {
        try {
            const response = await fetch('/api/auth/me', { credentials: 'include' });
            if (response.ok) {
                const data = await response.json();
                // API returns { user: {...} } for session auth
                setUser(data.user);
                // Also set user in zustand store
                setStoreUser(data.user);
            }
        } catch (error) {
            console.error('Auth check failed:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleLogin = async (username, password) => {
        setLoginLoading(true);
        setLoginError('');

        try {
            const response = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ username, password }),
            });

            if (response.ok) {
                const data = await response.json();
                setUser(data.user);
                // Also set user in zustand store for components that read from store
                setStoreUser(data.user);
            } else {
                const error = await response.json();
                setLoginError(error.error || 'Login failed');
            }
        } catch (error) {
            setLoginError('Network error. Please try again.');
        } finally {
            setLoginLoading(false);
        }
    };

    const handleLogout = async () => {
        try {
            await fetch('/api/auth/logout', {
                method: 'POST',
                credentials: 'include',
            });
        } catch (error) {
            console.error('Logout failed:', error);
        }
        stopArgus();
        useChatStore.getState().setView('chat');
        setUser(null);
    };

    // What Argus has to say reaches the person wherever they are in the app:
    // "needs your approval", "finished", "blocked", each with a way to it.
    useEffect(() => onNotice((n) => {
        const kind = n.kind === 'approval' ? 'warning' : n.kind === 'stuck' ? 'error' : n.kind === 'done' ? 'success' : 'info';
        const st = useChatStore.getState();
        const onJob = st.view === 'argus' && n.jobId && useArgus.getState().screen === 'job' && useArgus.getState().jobId === n.jobId;
        // Looking at the job itself: the page already shows it. Inside Argus a
        // step's progress is on screen too; only what needs the person (an
        // approval, a block) or a finished job elsewhere is worth a notice.
        if (onJob) return;
        if (st.view === 'argus' && n.kind === 'info') return;
        showSnackbar(n.t || 'Argus has news.', kind, n.jobId && !onJob
            ? { label: n.kind === 'approval' ? 'Review' : 'View', onClick: () => useChatStore.getState().openArgus({ jobId: n.jobId }) }
            : null);
    }), [showSnackbar]);

    const loadModels = async () => {
        try {
            const [modelsRes, llamacppRes, sglangRes, enginesRes] = await Promise.all([
                fetch('/api/models', { credentials: 'include' }),
                fetch('/api/llamacpp/instances', { credentials: 'include' }),
                fetch('/api/sglang/instances', { credentials: 'include' }),
                fetch('/api/engines/instances', { credentials: 'include' }).catch(() => null),
            ]);
            // Image-generation models: pickable too (the message is the prompt).
            const imageRes = await fetch('/api/image/status', { credentials: 'include' }).catch(() => null);

            if (modelsRes.ok) {
                const modelsData = await modelsRes.json();
                const modelsArray = Array.isArray(modelsData) ? modelsData : [];

                // Get running instances from both backends
                const llamacppInstances = llamacppRes.ok ? await llamacppRes.json() : [];
                const sglangInstances = sglangRes.ok ? await sglangRes.json() : [];

                const llamacppArray = Array.isArray(llamacppInstances)
                    ? llamacppInstances
                    : (llamacppInstances?.instances || []);
                const sglangArray = Array.isArray(sglangInstances)
                    ? sglangInstances
                    : (sglangInstances?.instances || []);

                // Create a map of running instances with their backend
                const runningMap = new Map();
                llamacppArray.forEach(i => runningMap.set(i.name, { ...i, backend: 'llamacpp' }));
                sglangArray.forEach(i => runningMap.set(i.name, { ...i, backend: 'sglang' }));
                if (enginesRes && enginesRes.ok) {
                    const managed = await enginesRes.json();
                    if (Array.isArray(managed)) managed.forEach(i => runningMap.set(i.name, i));
                }
                if (imageRes && imageRes.ok) {
                    const img = await imageRes.json().catch(() => null);
                    (img && Array.isArray(img.instances) ? img.instances : []).filter(i => i.status === 'running')
                        .forEach(i => runningMap.set(i.name, { name: i.name, status: 'running', backend: 'image', kind: 'image', contextSize: 0 }));
                }

                const merged = modelsArray.map(m => {
                    const runningInfo = runningMap.get(m.name);
                    // Get context size from running instance config (most accurate)
                    const contextSize = runningInfo?.config?.contextSize || runningInfo?.contextSize || m.contextSize;
                    return {
                        ...m,
                        // Use actual backend status (starting, loading, running, unhealthy) or 'stopped' if not running
                        status: runningInfo ? (runningInfo.status || 'running') : 'stopped',
                        backend: runningInfo?.backend || m.backend || 'llamacpp',
                        // Include contextSize from running instance for accurate context tracking
                        ...(contextSize && { contextSize }),
                    };
                });
                // Copies of one model ("X-2", "X-3", one per GPU) are one model
                // to the user: the server routes each message to the copy
                // that will answer it soonest.
                const names = new Set(merged.map(m => m.name));
                const listed = merged.filter(m => {
                    const base = String(m.name || '').replace(/-\d+$/, '');
                    return base === m.name || !names.has(base);
                });
                setModels(listed);
            }
        } catch (error) {
            console.error('Failed to load models:', error);
            setModels([]);
        }
    };

    const loadSystemPrompts = async () => {
        try {
            const response = await fetch('/api/system-prompts?full=1', { credentials: 'include' });
            if (response.ok) {
                const promptsArray = promptsFromApi(await response.json());
                setSystemPrompts(promptsArray);
                // Also set in zustand store
                setStoreSystemPrompts(promptsArray);
            }
        } catch (error) {
            console.error('Failed to load system prompts:', error);
            setSystemPrompts([]);
            setStoreSystemPrompts([]);
        }
    };

    // Show loading spinner during initial auth check
    if (loading) {
        return (
            <div className="app-loading min-h-screen flex items-center justify-center bg-gradient-to-br from-dark-950 via-dark-900 to-dark-850">
                <div className="flex flex-col items-center gap-4">
                    <Loader2 className="w-10 h-10 text-primary-500 animate-spin" />
                    <p className="text-dark-400 text-sm">Loading...</p>
                </div>
            </div>
        );
    }

    // Show password reset form
    if (!user && showResetPassword) {
        return (
            <PasswordResetForm
                onBack={() => setShowResetPassword(false)}
                onSuccess={() => setLoginError('')}
            />
        );
    }

    // Show login form if not authenticated
    if (!user) {
        return (
            <LoginForm
                onLogin={handleLogin}
                error={loginError}
                loading={loginLoading}
                onShowResetPassword={() => setShowResetPassword(true)}
            />
        );
    }

    // Main interface — chat, or Argus in its own full-screen view.
    return (
        <div className="app-shell flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--bg-primary)' }}>
            {view === 'argus' ? (
                <ErrorBoundary resetKey="argus" fallback={({ retry }) => <PageFailed retry={retry} what="Argus" />}>
                    <ArgusView showSnackbar={showSnackbar} />
                </ErrorBoundary>
            ) : (
                <ChatContainer
                    models={models}
                    systemPrompts={systemPrompts}
                    showSnackbar={showSnackbar}
                    user={user}
                    onLogout={handleLogout}
                    onRefreshModels={loadModels}
                />
            )}
        </div>
    );
}

// Main App component wrapped with providers
export default function App() {
    return (
        <ToastProvider>
            <ConfirmProvider>
                <AppContent />
            </ConfirmProvider>
        </ToastProvider>
    );
}
