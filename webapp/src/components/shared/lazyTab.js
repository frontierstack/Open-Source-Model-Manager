import React from 'react';

const RELOAD_KEY = 'modelserver_chunk_reload';

// React.lazy for a console tab. After an update the chunk names change, so a
// page opened before it asks for a file that is gone: reload once to get the
// new page, then let the error boundary explain it.
export default function lazyTab(load) {
    const Tab = React.lazy(() => load().catch((err) => {
        let last = 0;
        try { last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0; } catch (_) { /* storage off */ }
        if (navigator.onLine === false || Date.now() - last < 60000) throw err;
        try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch (_) { throw err; }
        window.location.reload();
        return new Promise(() => {});
    }));
    Tab.preload = () => load().catch(() => {});
    return Tab;
}
