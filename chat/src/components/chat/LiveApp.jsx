import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Maximize2, Minimize2, Play, RotateCw, ScrollText, Server, Square, X } from 'lucide-react';
import { useChatStore } from '../../stores/useChatStore';
import { useOverlay, usePhone } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';
import { act, addressOf, closeLiveApp, readLog, showLiveApp, useLiveApps, useOpenLiveApp } from '../../utils/liveApps';
import PhonePage from '../PhonePage';

// Its own origin (another port), so scripts, storage and logins of the app
// work as usual and nothing of the chat is in its reach. It cannot move the
// chat to another page: no allow-top-navigation.
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-pointer-lock';

const isBusy = (a) => a && (a.state === 'starting' || a.state === 'installing');
function statusOf(app, known) {
    if (!app) return known ? 'Deleted with its sandbox' : '';
    if (app.state === 'installing') return app.step ? `Installing (${app.step})` : 'Installing';
    return { running: 'Running', starting: 'Starting', failed: 'Stopped with an error' }[app.state] || 'Stopped';
}

/** The apps a reply started, one card each. */
export function LiveAppCards({ calls }) {
    const names = new Map();
    for (const c of calls) if (c && c.liveApp && c.liveApp.name) names.set(c.liveApp.name, c.liveApp);
    return names.size > 0 && <Cards list={[...names.values()]} mark={calls.length} />;
}

function Cards({ list, mark }) {
    const chat = useChatStore(s => s.activeConversationId);
    const apps = useLiveApps(chat, mark);
    return (
        <div className="art-rows art-cards live-cards">
            {list.map(l => <Card key={l.name} chat={chat} name={l.name} said={l} app={(apps || []).find(a => a.name === l.name)} known={!!apps} />)}
        </div>
    );
}

function Card({ chat, name, said, app, known }) {
    const [stopping, setStopping] = useState(false);
    const gone = known && !app;
    const live = app && (app.state === 'running' || isBusy(app));
    const stop = async () => { setStopping(true); try { await act(chat, name, 'stop'); } catch (_) { /* the next poll shows it */ } setStopping(false); };
    return (
        <div className="art-row live-row" data-state={gone ? 'gone' : app?.state || ''}>
            <button type="button" className="art-open" disabled={gone} onClick={() => showLiveApp(chat, name)} title={gone ? undefined : 'Open the live app'}>
                <span className="art-tile" style={{ '--tile': '#22c55e' }}><Server strokeWidth={1.75} /></span>
                <span className="art-text">
                    <span className="art-name"><span className="art-stem"><span>{app?.title || said.title || name}</span></span></span>
                    <span className="art-detail">
                        <i className="live-dot" />{[statusOf(app, known), app?.kind || said.kind, app && !live && 'starts again when you open it'].filter(Boolean).join(' · ')}
                    </span>
                </span>
                {!gone && <span className="live-go">Open</span>}
            </button>
            {live && (
                <button type="button" className="art-save" onClick={stop} disabled={stopping} title="Stop" aria-label={`Stop ${name}`}><Square strokeWidth={1.9} /></button>
            )}
        </div>
    );
}

/** The open app: beside the chat, or the whole screen on a phone. */
export default function LiveAppPanel() {
    const at = useOpenLiveApp();
    const chat = useChatStore(s => s.activeConversationId);
    useEffect(() => { if (at && at.chat !== chat) closeLiveApp(); }, [at, chat]);
    return at && at.chat === chat ? <OpenApp key={`${at.chat}/${at.name}`} {...at} /> : null;
}

function OpenApp({ chat, name, n }) {
    const phone = usePhone();
    const apps = useLiveApps(chat);
    const app = (apps || []).find(a => a.name === name);
    const [src, setSrc] = useState('');
    const [error, setError] = useState('');
    const [log, setLog] = useState(null);                 // null = the page, text = its output
    const [full, setFull] = useState(false);
    const panel = useRef(null);
    useOverlay(!phone && full, () => setFull(false), panel);

    const open = useCallback(async (what = 'open') => {
        setError(''); setSrc(''); setLog(null);
        try {
            const d = await act(chat, name, what);
            if (d.open) setSrc(addressOf(d.open)); else if (what !== 'stop') setError('The app did not start.');
        } catch (e) { setError(e.message); }
    }, [chat, name]);
    useEffect(() => { open(); }, [open, n]);

    const showLog = async () => setLog(log === null ? '' : null);
    useEffect(() => {
        if (log === null) return undefined;
        let on = true;
        const read = () => readLog(chat, name).then(t => { if (on) setLog(v => (v === null ? null : t || 'No output yet.')); }).catch(() => {});
        read();
        const id = setInterval(read, 2500);
        return () => { on = false; clearInterval(id); };
    }, [log === null, chat, name]);

    // A tab needs a link of its own: each works once.
    const openTab = async () => {
        const w = window.open('', '_blank');
        try { const d = await act(chat, name, 'open'); if (w) { w.opener = null; w.location = addressOf(d.open); } } catch (e) { if (w) w.close(); setError(e.message); }
    };

    const running = app?.state === 'running';
    const stopped = app && !running && !isBusy(app);
    const failed = app?.state === 'failed' ? app.error || 'The app stopped with an error.' : '';
    // Loaded once it runs: before that the address only says that it is starting.
    const frame = src && (running || !apps);
    const body = log !== null ? <pre className="live-log">{log || 'Loading…'}</pre>
        : frame ? <iframe key={src} title={app?.title || name} src={src} sandbox={SANDBOX} allow="fullscreen; clipboard-write; gamepad" className="live-frame" />
        : (
            <div className="live-wait">
                {error || failed ? (
                    <><b>{error || failed}</b>{failed && <button type="button" className="ui-btn ui-btn-sm" onClick={showLog}><ScrollText strokeWidth={1.75} /><span>Show its output</span></button>}</>
                ) : apps && !app ? <b>This app was deleted with its sandbox.</b>
                    : stopped && !src ? <b>Stopped</b>
                    : <><span className="live-spin" /><b>{statusOf(app, true) || 'Starting'}…</b><span>The first start installs what the app needs.</span></>}
                {(error || stopped) && app && <button type="button" className="ui-btn ui-btn-sm ui-btn-primary" onClick={() => open('start')}><Play strokeWidth={1.75} /><span>Start again</span></button>}
            </div>
        );

    const btn = phone ? 'ctl ctl-icon-md' : 'ui-icon-btn';
    const actions = (
        <>
            <button type="button" className={btn} onClick={() => open('open')} title="Reload" aria-label="Reload the app"><RotateCw strokeWidth={1.75} /></button>
            <button type="button" className={btn} onClick={showLog} aria-pressed={log !== null} title={log === null ? 'Output of the app' : 'Back to the app'} aria-label="Output of the app"><ScrollText strokeWidth={1.75} /></button>
            <button type="button" className={btn} onClick={openTab} title="Open in a tab" aria-label="Open the app in a tab"><ExternalLink strokeWidth={1.75} /></button>
        </>
    );
    const title = app?.title || name;
    const meta = [app?.kind, statusOf(app, !!apps)].filter(Boolean).join(' · ');
    const foot = (
        <div className="live-foot">
            <span><i className="live-dot" data-state={app?.state || ''} />{running ? 'Runs in this chat’s sandbox. Empty page? Open it in a tab once.' : meta}</span>
            {(running || isBusy(app)) && <button type="button" className="ui-btn ui-btn-sm" onClick={() => open('stop')}><Square strokeWidth={1.75} /><span>Stop</span></button>}
        </div>
    );
    if (phone) return <PhonePage name={title} meta={meta} label="Live app" className="live-page" actions={actions} closeLabel="Close the live app" onClose={closeLiveApp} foot={foot}>{body}</PhonePage>;
    return <Side panel={panel} full={full} setFull={setFull} title={title} meta={meta} actions={actions} foot={foot}>{body}</Side>;
}

const WIDTH = 'liveAppPanelWidth';
function Side({ panel, full, setFull, title, meta, actions, foot, children }) {
    const [w, setW] = useState(() => Math.max(360, parseInt(localStorage.getItem(WIDTH), 10) || 720));
    const [drag, setDrag] = useState(false);
    const resize = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const from = e.clientX, was = e.currentTarget.parentElement.offsetWidth;
        let now = was;
        setDrag(true);
        const move = (ev) => { now = Math.max(340, Math.min(was - (ev.clientX - from) / pageZoom(), window.innerWidth / pageZoom() - 120)); setW(now); };
        const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); setDrag(false); try { localStorage.setItem(WIDTH, String(Math.round(now))); } catch (_) { /* private window */ } };
        addEventListener('mousemove', move); addEventListener('mouseup', up);
    };
    return (
        <>
            {drag && <div className="live-drag" />}
            <aside ref={panel} className={`artifacts-panel artifacts-panel--${full ? 'full' : 'docked'} live-panel`} style={{ '--dock': `${w}px`, '--dock-min': w > 720 ? `${w}px` : '340px' }} aria-label="Live app">
                {!full && <div className="live-grip" onMouseDown={resize} title="Drag to resize" />}
                <div className="live-head">
                    <div><small>{meta || 'Live app'}</small><b>{title}</b></div>
                    {actions}
                    <button type="button" className="ui-icon-btn" onClick={() => setFull(!full)} title={full ? 'Leave full screen (Esc)' : 'Full screen'} aria-label={full ? 'Leave full screen' : 'Full screen'}>
                        {full ? <Minimize2 strokeWidth={1.75} /> : <Maximize2 strokeWidth={1.75} />}
                    </button>
                    <button type="button" className="ui-icon-btn ui-icon-btn-lg" onClick={closeLiveApp} title="Close" aria-label="Close the live app"><X strokeWidth={2} /></button>
                </div>
                <div className="live-body">{children}</div>
                {foot}
            </aside>
        </>
    );
}
