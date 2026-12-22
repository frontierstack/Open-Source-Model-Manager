import { create } from 'zustand';

// Log lines and system stats arriving over the WebSocket. They live outside
// App so a busy model start re-renders the panel that shows them, not every
// tab. The server keeps the full history (GET /api/logs); this is the tail.
const MAX_LINES = 5000;
const FLUSH_MS = 150;
const PERSIST_MS = 2000;
const STATS_SAMPLES = 120; // ~6 minutes at a 3 s interval

const readSaved = () => {
    try {
        const saved = localStorage.getItem('modelserver_logs');
        // Lines saved before 2026-11-07 used the old "Tasks that flailed" label.
        const lines = saved ? JSON.parse(saved.replace(/\b([Tt])asks that flailed\b/g, '$1asks with repeated failures')) : [];
        return Array.isArray(lines) ? lines : [];
    } catch {
        return [];
    }
};

export const useLiveFeed = create(() => ({
    logs: readSaved(),
    // Lines the server holds, for the Logs tab's meta line.
    historyBuffered: 0,
    systemStats: null,
    systemStatsHistory: [],
}));

// Highest server log sequence this browser holds. The next backfill starts
// here, and Clear parks it at the head so cleared lines never come back.
let seq = (() => {
    try { return parseInt(localStorage.getItem('modelserver_log_cursor'), 10) || 0; } catch { return 0; }
})();
let buffer = [];
let flushTimer = null;
let persistTimer = null;

const persist = () => {
    clearTimeout(persistTimer);
    persistTimer = null;
    try {
        localStorage.setItem('modelserver_logs', JSON.stringify(useLiveFeed.getState().logs.slice(-800)));
        localStorage.setItem('modelserver_log_cursor', String(seq));
    } catch (error) {
        console.error('Failed to save logs to localStorage:', error);
    }
};
// At most one write per interval, also under a stream that never pauses.
const persistSoon = () => { if (!persistTimer) persistTimer = setTimeout(persist, PERSIST_MS); };
const flush = () => {
    flushTimer = null;
    if (!buffer.length) return;
    const batch = buffer;
    buffer = [];
    useLiveFeed.setState((s) => ({ logs: [...s.logs, ...batch].slice(-MAX_LINES) }));
    persistSoon();
};
if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => { flush(); if (persistTimer) persist(); });
}

const levelOf = (msg) => {
    const lower = msg.toLowerCase();
    if (lower.includes('error') || lower.includes('failed') || lower.includes('fatal') || lower.startsWith('error:')) return 'error';
    if (lower.includes('warning') || lower.includes('⚠️') || lower.includes('warn')) return 'warning';
    if (lower.includes('✓') || lower.includes('success') || lower.includes('complete') || lower.includes('ready') || lower.includes('started') || lower.includes('running')) return 'success';
    return 'info';
};

// One 'log' frame. Lines are collected and added in batches: a model start can
// emit 100+ a second.
export function pushLog(data) {
    let msg = String(data.message || '').trim();
    // Strip Docker container timestamps ("X2026-03-20T21:30:01.179Z text",
    // where X is a stray character).
    let dockerTime = null;
    const stamp = msg.match(/^(.{0,2}?)(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z?)\s*/);
    if (stamp) {
        dockerTime = new Date(stamp[2]);
        msg = msg.slice(stamp[0].length);
    }
    const hasSeq = typeof data.seq === 'number';
    if (hasSeq && data.seq > seq) seq = data.seq;
    buffer.push({
        seq: hasSeq ? data.seq : undefined,
        message: msg,
        level: data.level || levelOf(msg),
        timestamp: dockerTime ? dockerTime.getTime() : Date.now(),
    });
    if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
}

export function pushStats(data) {
    useLiveFeed.setState((s) => ({
        systemStats: data,
        systemStatsHistory: [...s.systemStatsHistory, data].slice(-STATS_SAMPLES),
    }));
}

// Pull everything this client missed from the server-side history: on mount,
// on every reconnect, and when the page becomes visible again.
export async function hydrateLogs() {
    try {
        const since = seq || 0;
        const res = await fetch(`/api/logs?since=${since}&limit=1500`, { credentials: 'include' });
        if (!res.ok) return;
        const data = await res.json();
        const incoming = Array.isArray(data.entries) ? data.entries : [];
        if (typeof data.latestSeq === 'number') seq = Math.max(seq, data.latestSeq);
        useLiveFeed.setState((s) => {
            const historyBuffered = data.buffered || 0;
            if (!incoming.length) return { historyBuffered };
            const prev = s.logs;
            // `gap` means our cursor fell off the back of the server ring while
            // we were away, so this is a fresh tail rather than a continuation;
            // a first load with no cursor may hold entries that predate
            // sequence numbers. Replace in both cases, otherwise merge.
            const replace = data.gap || (!since && prev.some((l) => !l || typeof l === 'string' || l.seq == null));
            if (replace) return { historyBuffered, logs: incoming.slice(-800) };
            const have = new Set(prev.map((l) => (l && typeof l === 'object' ? l.seq : null)).filter((v) => v != null));
            const fresh = incoming.filter((e) => !have.has(e.seq));
            if (!fresh.length) return { historyBuffered };
            const merged = [...prev, ...fresh];
            merged.sort((a, b) => {
                const as = (a && a.seq) || 0, bs = (b && b.seq) || 0;
                if (as && bs) return as - bs;
                return ((a && a.timestamp) || 0) - ((b && b.timestamp) || 0);
            });
            return { historyBuffered, logs: merged.slice(-MAX_LINES) };
        });
        persistSoon();
    } catch (_) {
        // Backfill is best-effort — the live socket is still the primary feed.
    }
}

// Clearing is per-browser: it wipes the local view only.
export function clearLogs() {
    buffer = [];
    useLiveFeed.setState({ logs: [] });
    persist();
}
