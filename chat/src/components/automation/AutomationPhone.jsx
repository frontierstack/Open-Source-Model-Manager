import React, { useEffect, useState } from 'react';
import { useReactFlow, useStore, useStoreApi } from '@xyflow/react';
import {
    Archive, ArchiveRestore, ArrowLeft, Boxes, History, ListChecks, Lock, MessageSquare, Minus, MoreHorizontal,
    Play, Plus, Power, PowerOff, Scan, Square, Trash2, Unlock, Wand2, Workflow, X,
} from 'lucide-react';
import PhonePage from '../PhonePage';
import Sheet from '../Sheet';
import { pageZoom } from '../../utils/viewport';
import { categoryOf, iconFor } from './AutomationNode';

// The automation editor on a phone. The three panes of the computer version
// (list, canvas, step settings) become three pages, one after the other.

const TABS = [
    { id: 'chat', label: 'Chat', Icon: MessageSquare },
    { id: 'builder', label: 'Automations', Icon: Workflow },
    { id: 'runs', label: 'Runs', Icon: ListChecks },
    { id: 'library', label: 'Library', Icon: Boxes },
];

/** The bar at the bottom of the list, the runs and the library. */
export function FlowTabs({ screen, onChange }) {
    return (
        <nav className="flow-tabs" aria-label="Automation pages">
            {TABS.map(({ id, label, Icon }) => (
                <button key={id} type="button" aria-current={screen === id ? 'page' : undefined} onClick={() => onChange(id)}>
                    <Icon strokeWidth={1.8} aria-hidden /><span>{label}</span>
                </button>
            ))}
        </nav>
    );
}

// ---- The list ------------------------------------------------------------

const STARTS = {
    'trigger.schedule': 'On a schedule',
    'trigger.webhook': 'On a web request',
    'trigger.event': 'On an event',
    'trigger.telegram': 'On a Telegram message',
    'trigger.slack': 'On a Slack message',
};

function FlowRow({ flow, onOpen, onToggle }) {
    const steps = Array.isArray(flow.nodes) ? flow.nodes : [];
    const start = steps.map(n => n.type || '').find(t => t.startsWith('trigger.')) || 'trigger.manual';
    const Icon = iconFor(start);
    const name = flow.name || 'Untitled';
    const about = [flow._ownerName, STARTS[start] || 'When you run it', steps.length === 1 ? '1 step' : `${steps.length} steps`];
    return (
        <li className={flow.archived ? 'is-archived' : undefined}>
            <button type="button" className="page-row" onClick={() => onOpen(flow.id)}>
                <span className="page-tile"><Icon strokeWidth={1.75} aria-hidden /></span>
                <span className="page-row-text">
                    <b>{name}</b>
                    <small>{about.filter(Boolean).join(' · ')}</small>
                </span>
            </button>
            {!flow.archived && (
                <button type="button" className="flow-switch tap" role="switch" aria-checked={flow.enabled !== false}
                    aria-label={`Turn ${name} on or off`} onClick={() => onToggle(flow)}>
                    <span className="auto-switch__track"><span className="auto-switch__thumb" /></span>
                </button>
            )}
        </li>
    );
}

export function FlowList({ automations, loaded, onOpen, onToggle, onNew, onBuild }) {
    const live = automations.filter(a => !a.archived);
    const archived = automations.filter(a => a.archived);
    const row = (a) => <FlowRow key={a.id} flow={a} onOpen={onOpen} onToggle={onToggle} />;
    return (
        <div className="auto-screen">
            <div className="auto-phead"><div className="auto-ptitle">Automations</div></div>
            <div className="flow-new">
                <button type="button" className="auto-btn auto-btn--accent" onClick={onNew}><Plus /> <span>New automation</span></button>
                <button type="button" className="auto-btn" onClick={onBuild}><Wand2 /> <span>Build with AI</span></button>
            </div>
            {live.length > 0 && <ul className="page-rows">{live.map(row)}</ul>}
            {archived.length > 0 && <>
                <div className="flow-group">Archived</div>
                <ul className="page-rows">{archived.map(row)}</ul>
            </>}
            {loaded && automations.length === 0 && (
                <div className="flow-none">
                    <Workflow strokeWidth={1.6} aria-hidden />
                    <b>No automations yet</b>
                    <p>An automation does a few steps for you: on a schedule, when a message arrives, or when you run it.</p>
                </div>
            )}
        </div>
    );
}

// ---- One automation ------------------------------------------------------

/** The bar over the canvas. What does not fit in it is in the menu. */
export function FlowBar({ flow, name, dirty, running, stopping, onName, onBack, onSave, onRun, onStop, onFlag, onEdit, onRuns, onDelete }) {
    const [menu, setMenu] = useState(false);
    const on = flow.enabled !== false;
    const pick = (act) => { setMenu(false); act(); };
    return (
        <div className="flow-bar">
            <button type="button" className="ctl ctl-icon-md" onClick={onBack} aria-label="Automations list"><ArrowLeft strokeWidth={2} /></button>
            <label className="flow-name">
                <input value={name} onChange={(e) => onName(e.target.value)} placeholder="Name" aria-label="Automation name" enterKeyHint="done"
                    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                <small data-on={on && !flow.archived}>{flow.archived ? 'Archived' : on ? 'On' : 'Off'}{dirty && ' · not saved'}</small>
            </label>
            {dirty && <button type="button" className="auto-btn" onClick={onSave}>Save</button>}
            {running
                ? <button type="button" className="auto-btn flow-run" onClick={onStop} disabled={stopping}><Square fill="currentColor" /> <span>Stop</span></button>
                : <button type="button" className="auto-btn auto-btn--accent flow-run" onClick={onRun}><Play fill="currentColor" /> <span>Run</span></button>}
            <button type="button" className="ctl ctl-icon-md" onClick={() => setMenu(true)} aria-label="More actions"><MoreHorizontal strokeWidth={2} /></button>
            <Sheet open={menu} onClose={() => setMenu(false)} title={name || 'Untitled'}>
                {!flow.archived && (
                    <button type="button" className="sheet-item" onClick={() => pick(() => onFlag('enabled'))}>
                        {on ? <PowerOff /> : <Power />}<span>{on ? 'Turn off' : 'Turn on'}</span>
                    </button>
                )}
                <button type="button" className="sheet-item" onClick={() => pick(onEdit)}><Wand2 /><span>Edit with AI</span></button>
                <button type="button" className="sheet-item" onClick={() => pick(onRuns)}><History /><span>Run history</span></button>
                <button type="button" className="sheet-item" onClick={() => pick(() => onFlag('archived'))}>
                    {flow.archived ? <ArchiveRestore /> : <Archive />}<span>{flow.archived ? 'Unarchive' : 'Archive'}</span>
                </button>
                <button type="button" className="sheet-item is-danger" onClick={() => pick(onDelete)}><Trash2 /><span>Delete</span></button>
            </Sheet>
        </div>
    );
}

/** React Flow measures its box in window pixels but places things in CSS
 *  pixels, and in "Desktop site" mode the two differ (utils/viewport.js). So
 *  the canvas is taken out of the page zoom and zooms its content instead. */
export function useCanvasZoom() {
    const [zoom, setZoom] = useState(pageZoom);
    useEffect(() => {
        const onResize = () => setZoom(pageZoom());
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    return zoom;
}

/** What lies over the canvas at the bottom: the result of the last run, and
 *  below it the zoom buttons and "Add step". */
export function CanvasDock({ children, onAdd }) {
    const store = useStoreApi();
    const { zoomIn, zoomOut, fitView } = useReactFlow();
    const free = useStore(s => s.nodesDraggable || s.nodesConnectable || s.elementsSelectable);
    const atMin = useStore(s => s.transform[2] <= s.minZoom);
    const atMax = useStore(s => s.transform[2] >= s.maxZoom);
    const lock = () => store.setState({ nodesDraggable: !free, nodesConnectable: !free, elementsSelectable: !free });
    const still = { duration: 180 };
    return (
        <div className="flow-dock">
            {children}
            <div className="flow-dock__row">
                <div className="flow-tools" role="group" aria-label="Canvas">
                    <button type="button" className="ctl ctl-icon-md" onClick={() => zoomOut(still)} disabled={atMin} aria-label="Zoom out"><Minus strokeWidth={2} /></button>
                    <button type="button" className="ctl ctl-icon-md" onClick={() => zoomIn(still)} disabled={atMax} aria-label="Zoom in"><Plus strokeWidth={2} /></button>
                    <button type="button" className="ctl ctl-icon-md" onClick={() => fitView({ ...still, padding: 0.12 })} aria-label="Show all steps"><Scan strokeWidth={2} /></button>
                    <button type="button" className="ctl ctl-icon-md" onClick={lock} aria-pressed={!free} aria-label="Lock the steps in place">
                        {free ? <Unlock strokeWidth={2} /> : <Lock strokeWidth={2} />}
                    </button>
                </div>
                <button type="button" className="auto-btn auto-btn--accent flow-add" onClick={onAdd}><Plus /> <span>Add step</span></button>
            </div>
        </div>
    );
}

/** After a tap on a step's dot the next tap on another dot connects the two. */
export function ConnectHint() {
    const store = useStoreApi();
    const from = useStore(s => s.connectionClickStartHandle);
    if (!from) return null;
    return (
        <div className="flow-hint" role="status">
            <span>Tap the dot {from.type === 'source' ? 'on the left of the next step' : 'on the right of the step before'}</span>
            <button type="button" className="ctl" onClick={() => store.setState({ connectionClickStartHandle: null })} aria-label="Cancel connecting"><X strokeWidth={2} /></button>
        </div>
    );
}

export function RunCard({ run, onClose }) {
    const state = run.status !== 'failed' ? 'done' : run.error === 'Run cancelled' ? 'stopped' : 'failed';
    const result = run.result == null ? '' : typeof run.result === 'string' ? run.result : JSON.stringify(run.result, null, 2).slice(0, 1200);
    return (
        <section className="flow-result" data-state={state} role="status">
            <div className="flow-result__head">
                <b>{{ done: 'Completed', stopped: 'Stopped', failed: 'Failed' }[state]}</b>
                <button type="button" className="ctl" onClick={onClose} aria-label="Close result"><X strokeWidth={2} /></button>
            </div>
            {(result || state === 'failed') && (
                <div className="flow-result__text">
                    {state === 'failed' && run.error && <p>{run.error}</p>}
                    {result && <p>{result}</p>}
                </div>
            )}
        </section>
    );
}

// ---- Choosing from a long list -------------------------------------------

/** Rows under small headings. A row: { key, label, note, group, icon, tint }. */
export function PickRows({ rows, searching, onPick }) {
    const groups = [...new Set(rows.map(r => r.group))];
    return (
        <div className="pick">
            {groups.map(group => (
                <section key={group} aria-label={group}>
                    <div className="flow-group">{group}</div>
                    {rows.filter(r => r.group === group).map(r => (
                        <button key={r.key} type="button" className="page-row" onClick={() => onPick(r)}>
                            {r.icon && <span className={`page-tile is-${r.tint}`}><r.icon strokeWidth={1.75} aria-hidden /></span>}
                            <span className="page-row-text"><b>{r.label}</b>{r.note && <small>{r.note}</small>}</span>
                        </button>
                    ))}
                </section>
            ))}
            {searching && rows.length === 0 && <div className="flow-none"><b>Nothing found</b><p>Try a shorter or different word.</p></div>}
        </div>
    );
}

/** The same rows as a page of their own, with a search field on top. */
export function PickPage({ title, placeholder, items, onPick, onClose }) {
    const [query, setQuery] = useState('');
    const words = query.trim().toLowerCase();
    const found = words ? items.filter(i => `${i.label} ${i.note || ''} ${i.group || ''}`.toLowerCase().includes(words)) : items;
    return (
        <PhonePage name={title} className="auto-page" onClose={onClose} tools={(
            <input className="page-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder} aria-label={placeholder}
                autoCapitalize="none" autoCorrect="off" enterKeyHint="search" />
        )}>
            <PickRows rows={found} searching={!!words} onPick={onPick} />
        </PhonePage>
    );
}

/** A step type of the palette as a row. */
export const stepRow = (item, group) => ({
    ...item, note: item.description, group, icon: iconFor(item.kind, item.defaults || {}), tint: categoryOf(item.kind),
});
