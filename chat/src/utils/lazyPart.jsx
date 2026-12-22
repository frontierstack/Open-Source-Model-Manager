import React, { lazy, Suspense } from 'react';

function LoadFailed() {
    return (
        <div role="alert" style={{ padding: '14px 16px', fontSize: 13, color: 'var(--ink-3)' }}>
            This part could not be loaded. The app may have been updated.{' '}
            <button type="button" className="ctl" style={{ color: 'var(--accent)', padding: '8px 6px' }} onClick={() => window.location.reload()}>
                Reload
            </button>
        </div>
    );
}

/**
 * A component whose code loads on first use. A failed download (connection
 * dropped, or a tab still open from before an update) is tried once more and
 * then shows a reload button instead of taking the whole page down.
 */
export function lazyPart(load, fallback = null) {
    const Part = lazy(() => load()
        .catch(() => new Promise(res => setTimeout(res, 1000)).then(load))
        .catch(() => ({ default: LoadFailed })));
    return function LazyPart(props) {
        return <Suspense fallback={fallback}><Part {...props} /></Suspense>;
    };
}
