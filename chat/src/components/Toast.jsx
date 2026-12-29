import React, { createContext, useContext, useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { CheckCircle, XCircle, AlertTriangle, Info, X } from 'lucide-react';
import { matches, PHONE_QUERY } from '../utils/overlay';

// Toast Context
const ToastContext = createContext(null);

// Toast types configuration — colours come from the theme tokens via the
// .toast-item.is-* rules (index.css, message-area block).
const toastConfig = {
    success: { icon: CheckCircle,   cls: 'is-success' },
    error:   { icon: XCircle,       cls: 'is-error' },
    warning: { icon: AlertTriangle, cls: 'is-warning' },
    info:    { icon: Info,          cls: 'is-info' },
};

// Individual Toast component
function ToastItem({ toast, onDismiss }) {
    const [isExiting, setIsExiting] = useState(false);
    // Phones cut a long notice to two lines. A tap shows all of it and keeps it
    // until it is closed.
    const [held, setHeld] = useState(false);
    const config = toastConfig[toast.severity] || toastConfig.info;
    const Icon = config.icon;
    const duration = toast.duration || 3000;

    useEffect(() => {
        if (held) return undefined;
        const timer = setTimeout(() => handleDismiss(), duration);
        return () => clearTimeout(timer);
    }, [duration, held]);

    const handleDismiss = () => {
        setIsExiting(true);
        setTimeout(() => {
            onDismiss(toast.id);
        }, 200); // Match animation duration
    };

    return (
        <div
            className={`toast-item ${config.cls} ${isExiting ? 'animate-toast-exit' : 'animate-toast-enter'}${held ? ' is-held' : ''}`}
            role="alert"
            aria-live="polite"
            onClick={() => { if (matches(PHONE_QUERY)) setHeld(true); }}
        >
            {/* Icon */}
            <div className="toast-icon">
                <Icon strokeWidth={2} />
            </div>

            {/* Content */}
            <div className="flex-1 min-w-0">
                <p className="toast-msg">{toast.message}</p>
                {/* One thing to do about it, e.g. "View" */}
                {toast.action && (
                    <button type="button" className="toast-action" onClick={(e) => { e.stopPropagation(); toast.action.onClick(); handleDismiss(); }}>
                        {toast.action.label}
                    </button>
                )}
            </div>

            {/* Close button */}
            <button
                onClick={handleDismiss}
                className="ui-icon-btn toast-close"
                aria-label="Dismiss notification"
            >
                <X strokeWidth={2} />
            </button>

            {/* Time left */}
            <div className="toast-bar">
                <div style={{ animationDuration: `${duration}ms` }} />
            </div>
        </div>
    );
}

/**
 * Computers and tablets (phones: styles/dialogs.css alone): below the toolbar,
 * at the right edge of the chat column, and only as many as fit above the chat
 * box. That column moves with the sidebar and the Artifacts panel, so it is
 * measured while notices are shown. Without a toolbar (the Argus view), or with a
 * dialog open whose buttons would be up there too, they stay at the bottom right.
 */
function place(stack) {
    const bar = document.querySelector('.app-toolbar');
    const atBar = !!bar && !matches(PHONE_QUERY) && !document.querySelector('.dlg:not(.confirm-dlg)');
    const notices = [...stack.children].reverse(); // newest first
    stack.classList.toggle('is-at-bar', atBar);
    notices.forEach(n => { n.style.display = ''; });
    if (!atBar) return;

    const GAP = 16;
    const { width, height } = stack.getBoundingClientRect();
    const { right, bottom } = bar.getBoundingClientRect();
    // A chat column narrower than a notice: it starts at the window's edge.
    let left = Math.max(GAP, right - GAP - width);
    let top = bottom + 8;

    const panel = document.querySelector('.artifacts-panel');
    const p = panel && panel.getBoundingClientRect();
    if (p && left < p.right && left + width > p.left && top < p.bottom && top + height > p.top) {
        // On the panel: beside it when there is room, else below its two rows of buttons.
        const rows = [...panel.querySelectorAll('button')].map(b => b.getBoundingClientRect().bottom).filter(y => y < p.top + 130);
        if (p.left - GAP - width >= GAP) left = p.left - GAP - width;
        else top = Math.max(top, ...rows.map(y => y + 8));
    }
    stack.style.setProperty('--at-x', `${left}px`);
    stack.style.setProperty('--at-y', `${top}px`);

    const box = document.querySelector('.composer-wrapper')?.getBoundingClientRect();
    if (!box || left >= box.right || left + width <= box.left) return;
    notices.slice(1).filter(n => n.getBoundingClientRect().bottom > box.top).forEach(n => { n.style.display = 'none'; });
}

// Toast Container
function ToastContainer({ toasts, onDismiss }) {
    const ref = useRef(null);
    const shown = toasts.length > 0;
    useLayoutEffect(() => {
        if (!shown) return undefined;
        const update = () => ref.current && place(ref.current);
        update();
        // The toolbar's width changes with the sidebar, the panel and the window;
        // the interval is for a floating or full-screen panel, dialogs and a growing chat box.
        const bar = document.querySelector('.app-toolbar');
        const watch = new ResizeObserver(update);
        if (bar) watch.observe(bar);
        const timer = setInterval(update, 200);
        return () => { watch.disconnect(); clearInterval(timer); };
    }, [shown, toasts]);
    if (!shown) return null;

    return (
        <div
            ref={ref}
            className="toast-stack fixed bottom-4 right-4 z-[9999] flex flex-col gap-2 pointer-events-none"
            aria-live="polite"
            aria-label="Notifications"
        >
            {toasts.map((toast) => (
                <div key={toast.id} className="pointer-events-auto">
                    <ToastItem toast={toast} onDismiss={onDismiss} />
                </div>
            ))}
        </div>
    );
}

// Toast Provider
export function ToastProvider({ children }) {
    const [toasts, setToasts] = useState([]);

    // `action` = { label, onClick }: a notice with one button stays twice as long.
    const addToast = useCallback((message, severity = 'info', duration, action = null) => {
        const id = `toast-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        const newToast = { id, message, severity, duration: duration || (action ? 7000 : 3000), action: action && typeof action.onClick === 'function' ? action : null };

        setToasts((prev) => [...prev, newToast]);

        return id;
    }, []);

    const dismissToast = useCallback((id) => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, []);

    const dismissAll = useCallback(() => {
        setToasts([]);
    }, []);

    // Convenience methods - memoized object with stable references
    const toast = React.useMemo(() => ({
        show: (message, severity, duration, action) => addToast(message, severity, duration, action),
        success: (message, duration) => addToast(message, 'success', duration),
        error: (message, duration) => addToast(message, 'error', duration),
        warning: (message, duration) => addToast(message, 'warning', duration),
        info: (message, duration) => addToast(message, 'info', duration),
        dismiss: dismissToast,
        dismissAll,
    }), [addToast, dismissToast, dismissAll]);

    return (
        <ToastContext.Provider value={toast}>
            {children}
            <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        </ToastContext.Provider>
    );
}

// Hook to use toast
export function useToast() {
    const context = useContext(ToastContext);
    if (!context) {
        throw new Error('useToast must be used within a ToastProvider');
    }
    return context;
}

// Legacy showSnackbar compatibility wrapper
// Returns a function that matches the old showSnackbar(message, severity) signature
export function useShowSnackbar() {
    const toast = useToast();
    return useCallback((message, severity = 'info', action = null) => {
        toast.show(message, severity, undefined, action);
    }, [toast]);
}

export default ToastProvider;
