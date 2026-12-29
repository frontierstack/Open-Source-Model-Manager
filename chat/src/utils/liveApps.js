import { useEffect, useSyncExternalStore } from 'react';

/**
 * The live apps of the open chat (run_app): what runs, what is stopped. The
 * server reads them from the chat's sandbox, so an app that is not listed any
 * more went away with it. One poll for all cards and the panel, only while one
 * of them is on screen and the page is visible.
 */
let state = { chat: null, apps: null };          // apps: null = not known yet
let opened = null;                               // { chat, name } shown in the panel
const listeners = new Set();
const tell = () => listeners.forEach(f => f());
const sub = (f) => { listeners.add(f); return () => listeners.delete(f); };
const base = (chat) => `/api/conversations/${encodeURIComponent(chat)}/apps`;

async function load(chat) {
    try {
        const r = await fetch(base(chat));
        if (!r.ok) return;
        const { apps } = await r.json();
        if (watched.chat === chat || opened?.chat === chat) { state = { chat, apps }; tell(); }
    } catch (_) { /* offline: keep what is known */ }
}

const watched = { chat: null, count: 0, timer: null };
const busy = () => (state.apps || []).some(a => a.state === 'starting' || a.state === 'installing');
function loop() {
    clearTimeout(watched.timer);
    if (!watched.count) return;
    watched.timer = setTimeout(async () => { if (!document.hidden) await load(watched.chat); loop(); }, busy() ? 1200 : 10000);
}

/** The apps of a chat, kept up to date while the caller is mounted. */
export function useLiveApps(chat, mark) {
    const seen = useSyncExternalStore(sub, () => state);
    useEffect(() => {
        if (!chat) return undefined;
        watched.chat = chat; watched.count += 1;
        load(chat).then(loop);
        return () => { watched.count -= 1; if (!watched.count) clearTimeout(watched.timer); };
    }, [chat, mark]);
    return seen.chat === chat ? seen.apps : null;
}

export async function act(chat, name, what) {
    const r = await fetch(`${base(chat)}/${name}/${what}`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    load(chat).then(loop);
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
}
export const readLog = async (chat, name) => { const r = await fetch(`${base(chat)}/${name}/log`); return r.ok ? (await r.json()).log : ''; };

/** The app's own address: this host, another port. */
export const addressOf = (o) => (o ? `${window.location.protocol}//${window.location.hostname}:${o.port}${o.path}` : '');

export const showLiveApp = (chat, name) => { opened = { chat, name, n: (opened?.n || 0) + 1 }; tell(); };
export const closeLiveApp = () => { if (opened) { opened = null; tell(); } };
export const useOpenLiveApp = () => useSyncExternalStore(sub, () => opened);
