import React, { useCallback, useEffect, useRef } from 'react';
import { clearLogs, useLiveFeed } from '../stores/liveFeed';
import { useKept } from './shared/useKept';
import LogsPanel from './LogsPanel';
import SystemResourceMonitor from './SystemResourceMonitor';

// Subscribes on its own, so the 3 s stats frames do not re-render the feed.
function LiveResources() {
    const current = useLiveFeed((s) => s.systemStats);
    const history = useLiveFeed((s) => s.systemStatsHistory);
    return <SystemResourceMonitor current={current} history={history} />;
}

// Logs tab: connects the live feed to the panel and keeps the tail in view.
function LogsTab({ wsConnected, isMobile }) {
    const logs = useLiveFeed((s) => s.logs);
    const historyBuffered = useLiveFeed((s) => s.historyBuffered);
    const [logFilter, setLogFilter] = useKept('logs.filter', 'all'); // 'all', 'error', 'warning', 'success', 'info'
    const [logSearch, setLogSearch] = useKept('logs.search', '');
    const containerRef = useRef(null);
    const nearBottom = useRef(true);

    const handleScroll = useCallback(() => {
        const el = containerRef.current;
        if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
    }, []);

    // Scroll the LOG CONTAINER only, never scrollIntoView: that also scrolls
    // the page. Runs on mount too, so the tab opens at the newest line.
    useEffect(() => {
        const el = containerRef.current;
        if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
    }, [logs]);

    return (
        <LogsPanel
            logs={logs}
            onClear={clearLogs}
            wsConnected={wsConnected}
            historyBuffered={historyBuffered}
            logFilter={logFilter}
            setLogFilter={setLogFilter}
            logSearch={logSearch}
            setLogSearch={setLogSearch}
            logsContainerRef={containerRef}
            handleLogsScroll={handleScroll}
            isMobile={isMobile}
            resources={<LiveResources />}
        />
    );
}

export default React.memo(LogsTab);
