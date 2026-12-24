import React, { useEffect, useRef, useState } from 'react';
import { Alert, Collapse } from '@mui/material';
import { Users } from 'lucide-react';
import ModelsSection from './ModelsSection';

// Agents & routing — server-wide, set by an admin, read-only for everyone else.
// There are no model roles to pick: every request goes through the request
// router (services/requestRouter.js), which sends it to the copy / model where
// it will finish soonest — free slots, live speed under the current load,
// queue length, the conversation's cached prefix and recent failures. The only
// choice is the profile: how much work is split across parallel agents.

// Every profile clears the old fixed-model settings, so the router decides.
const BASE = { primary: '', secondary: '', review: 'off', checkWorkers: false, firstPass: true, legwork: true, autoPair: true, selfAgents: true, spread: true, placement: 'pool' };
const PROFILES = [
    {
        id: 'fast', name: 'Direct',
        line: 'One model answers each message. Nothing runs in the background.',
        best: 'Chat, quick questions',
        patch: { ...BASE, mode: 'off' },
    },
    {
        id: 'balanced', name: 'Smart', recommended: true,
        line: 'Quick questions get a direct answer; research and big files or pages get a team of agents.',
        best: 'Everyday use',
        patch: { ...BASE, mode: 'auto' },
    },
    {
        id: 'parallel', name: 'Swarm',
        line: 'Every task with real work becomes a team: split across every free slot, findings shared live, identical reads fetched once.',
        best: 'Research, reviews, audits',
        patch: { ...BASE, mode: 'always' },
    },
];
const ROLES_CARD_OPEN_KEY = 'modelRolesCardOpen';

function profileOf(roles) {
    const r = roles || {};
    const clean = !r.primary && !r.secondary && (r.review || 'off') === 'off' && !r.checkWorkers && r.placement === 'pool'
        && r.legwork !== false && r.firstPass !== false && r.selfAgents !== false && r.spread !== false;
    if (!clean) return 'custom';
    const hit = PROFILES.find((p) => p.patch.mode === (r.mode || 'auto'));
    return hit ? hit.id : 'custom';
}

// Family + size ("Qwen4-35B-A3B") — copies keep their "-2"/"-3" suffix.
function shortName(name) {
    const s = String(name || '');
    const copy = (s.match(/-(\d+)$/) || [])[1];
    const base = copy ? s.slice(0, -copy.length - 1) : s;
    const m = base.match(/^(.*?\d+(?:\.\d+)?B(?:-A\d+(?:\.\d+)?B)?)(?=$|[-_.])/i);
    return (m ? m[1] : base) + (copy ? ` · copy ${copy}` : '');
}
const baseOf = (n) => String(n || '').replace(/-\d+$/, '');
const fmtCtx = (n) => (n >= 1024 ? `${Math.round(n / 1024)}K` : `${n}`);
const fmtSpeed = (v) => `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} tok/s`;
const fmtAgo = (at) => { const s = Math.max(0, Math.round((Date.now() - at) / 1000)); return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`; };

function SlotDots({ slots, busy }) {
    const n = Math.max(1, slots || 1);
    const shown = Math.min(n, 16);
    return (
        <span className="mm-ag-dots" title={`${n} slot${n === 1 ? '' : 's'}${busy ? `, ${busy} busy now` : ''}`}>
            {Array.from({ length: shown }, (_, i) => <i key={i} className={i < busy ? 'is-busy' : ''} />)}
            {n > shown && <em>+{n - shown}</em>}
        </span>
    );
}

function InstanceTile({ m, live }) {
    const busy = live ? live.busy : (m.busy || 0);
    const facts = [
        `${m.slots || 1} slot${(m.slots || 1) === 1 ? '' : 's'}`,
        m.ctx ? `${fmtCtx(m.ctx)} each` : null,
        m.tokensPerSecond ? fmtSpeed(m.tokensPerSecond) : null,
    ].filter(Boolean);
    const state = live && live.circuitOpen ? { label: 'Failing — skipped', tone: 'muted' }
        : busy >= (m.slots || 1) ? { label: 'Full', tone: 'extra' }
            : busy > 0 ? { label: `${busy} busy`, tone: 'assist' } : { label: 'Idle', tone: 'muted' };
    return (
        <div className="mm-ag-tile">
            <div className="mm-ag-tile__top">
                <span className="mm-ag-tile__name" title={m.name}>{shortName(m.name)}</span>
                <span className={`mm-ag-role mm-ag-role--${state.tone}`}>{state.label}</span>
            </div>
            <SlotDots slots={m.slots} busy={busy} />
            <div className="mm-ag-tile__facts">{facts.join(' · ')}</div>
            {live && (
                <div className="mm-ag-tile__facts">
                    {live.perStreamNow ? <>new request ≈ <span className="mm-ag-tile__lanes">{fmtSpeed(live.perStreamNow)}</span> now</> : null}
                    {live.stickyConversations ? ` · ${live.stickyConversations} chat${live.stickyConversations === 1 ? '' : 's'} here` : ''}
                    {live.prefixCacheSaves != null ? ` · prompt cache ${live.prefixCacheSaves > 0.05 ? `saves ${Math.round(live.prefixCacheSaves * 100)}%` : 'off'}` : ''}
                    {live.served ? ` · ${live.served} routed` : ''}
                </div>
            )}
        </div>
    );
}

// One sentence on what the router does with what is loaded.
function headline(running, roles, setup) {
    if (!running.length) return { title: 'No model is loaded', text: 'Load a model and requests are routed to it as soon as it is running.' };
    const fams = new Map();
    for (const m of running) fams.set(baseOf(m.name), [...(fams.get(baseOf(m.name)) || []), m]);
    const slots = running.reduce((a, m) => a + (m.slots || 1), 0);
    const mode = roles.mode || 'auto';
    const agents = mode === 'off' ? 'No background agents (Direct profile).'
        : setup && setup.kind !== 'solo' ? `Up to ${setup.jobLanes} agents run in parallel ${mode === 'always' ? 'on every message with real work' : 'on big jobs'}.`
            : 'Agents need a second slot: load a model with more requests at once, or another copy.';
    if (fams.size === 1) {
        const [name, list] = [...fams.entries()][0];
        return {
            title: list.length > 1 ? `${shortName(name)} × ${list.length} copies · ${slots} slots` : `${shortName(name)} · ${slots} slot${slots === 1 ? '' : 's'}`,
            text: `${list.length > 1 ? 'Each message goes to the copy where it finishes soonest — free slots, live speed under load, and, where the engine caches prompts, the copy that already holds the conversation. ' : ''}${agents}`,
        };
    }
    return {
        title: `${fams.size} models · ${running.length} instances · ${slots} slots`,
        text: `Quick replies go to the fastest free model, hard work to the strongest; between copies of one model, to the one that finishes soonest. ${agents}`,
    };
}

export default function ModelRolesCard({ instances = [], isAdmin = false }) {
    const [roles, setRoles] = useState({ mode: 'auto' });
    const [running, setRunning] = useState([]);
    const [setup, setSetup] = useState(null);
    const [router, setRouter] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const [savedAt, setSavedAt] = useState(0);
    const [showHelp, setShowHelp] = useState(false);
    const [open] = useState(() => {
        try { return window.localStorage.getItem(ROLES_CARD_OPEN_KEY) === '1'; } catch (e) { return false; }
    });
    const alive = useRef(true);
    const sectionOpen = useRef(false);

    // Polls every 5 s while open and visible (every minute when folded); on an error (a 429, a restart) it keeps
    // the last good view, waits longer, and only shows an error when there
    // has never been any data.
    const restart = useRef(null);
    const failures = useRef(0);
    const hasData = useRef(false);
    const load = () => Promise.all([
        fetch('/api/model-roles', { credentials: 'include' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
        fetch('/api/router', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([d, rt]) => {
        if (!alive.current) return;
        failures.current = 0;
        hasData.current = true;
        setError(null);
        setRoles(d.roles || { mode: 'auto' });
        setRunning(Array.isArray(d.running) ? d.running : []);
        setSetup(d.setup || null);
        if (rt) setRouter(rt);
    }).catch((e) => {
        failures.current += 1;
        if (alive.current && !hasData.current) setError(e.message);
    }).finally(() => alive.current && setLoading(false));

    useEffect(() => {
        alive.current = true;
        let timer = null;
        let chain = 0; // a restart replaces the running chain instead of adding one
        const tick = (id) => {
            if (!alive.current || id !== chain) return;
            const wait = sectionOpen.current ? Math.min(60000, 5000 * 2 ** Math.min(failures.current, 4)) : 60000;
            timer = setTimeout(() => { (document.hidden ? Promise.resolve() : load()).finally(() => tick(id)); }, wait);
        };
        restart.current = () => { const id = ++chain; clearTimeout(timer); load().finally(() => tick(id)); };
        restart.current();
        return () => { alive.current = false; clearTimeout(timer); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const onSectionOpen = (next) => {
        sectionOpen.current = next;
        if (next && hasData.current) restart.current?.();
    };
    useEffect(() => { if (!loading) load(); /* eslint-disable-next-line */ }, [instances.length]);

    const choose = async (patch) => {
        setRoles((r) => ({ ...r, ...patch }));
        if (!isAdmin) return;
        setSaving(true);
        setError(null);
        try {
            const r = await fetch('/api/model-roles', {
                method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
                body: JSON.stringify(patch),
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            await load();
            setSavedAt(Date.now());
        } catch (e) {
            setError(e.message || 'Failed to save');
        } finally {
            setSaving(false);
        }
    };

    const disabled = loading || saving || !isAdmin;
    const profile = profileOf(roles);
    const profileName = (PROFILES.find((p) => p.id === profile) || { name: 'Custom' }).name;
    const head = headline(running, roles, setup);
    const liveByName = new Map(((router && router.instances) || []).map((i) => [i.name, i]));
    const totalSlots = running.reduce((a, m) => a + (m.slots || 1), 0);
    const busyNow = running.reduce((a, m) => a + ((liveByName.get(m.name) || m).busy || 0), 0);
    const decisions = ((router && router.decisions) || []).slice(0, 6);
    const swarms = ((router && router.swarms) || []).slice(0, 4);

    return (
        <ModelsSection
            id="roles"
            onOpenChange={onSectionOpen}
            icon={Users}
            title="Agents & routing"
            summary={`${profileName} · ${running.length ? `${running.length} instance${running.length === 1 ? '' : 's'}, ${totalSlots} slots, smart routing` : 'no model loaded'}`}
            note="How should the models work?"
            defaultOpen={open || !!error}
            actions={(
                <>
                    {savedAt > 0 && Date.now() - savedAt < 4000 && <span className="mm-badge mm-badge--ok">Saved</span>}
                    <button type="button" className="mm-link" onClick={() => setShowHelp((v) => !v)}>{showHelp ? 'Hide help' : 'How it works'}</button>
                </>
            )}
        >
            <div className="flex flex-col gap-4">
                {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}

                {/* What is loaded and how requests are spread over it */}
                <div className="mm-panel mm-ag-setup">
                    <div className="mm-ag-setup__head">
                        <div className="min-w-0">
                            <div className="mm-eyebrow mm-ag-kind">Smart routing · load balanced</div>
                            <div className="mm-ag-title">{head.title}</div>
                            <p className="mm-ag-text">{head.text}</p>
                        </div>
                        {running.length > 0 && (
                            <div className="mm-ag-stats">
                                <div><b>{busyNow}/{totalSlots}</b><span>slots busy now</span></div>
                                <div><b>{roles.mode === 'off' ? 0 : (setup && setup.jobLanes) || 0}</b><span>parallel agents max</span></div>
                            </div>
                        )}
                    </div>
                    {running.length > 0 && (
                        <div className="mm-ag-models">
                            {running.map((m) => <InstanceTile key={m.name} m={m} live={liveByName.get(m.name)} />)}
                        </div>
                    )}
                    {swarms.length > 0 && (
                        <div className="mm-ag-log">
                            <div className="mm-eyebrow mb-1">Agent teams (last 30 min)</div>
                            {swarms.map((w) => (
                                <div key={w.id} className="mm-ag-log__row mm-ag-swarm">
                                    <span className="mm-ag-log__kind">{w.kind === 'delegate' ? 'workers' : 'team'}</span>
                                    <span className="mm-ag-log__to">{w.agents.length} agent{w.agents.length === 1 ? '' : 's'}</span>
                                    <span className="mm-ag-log__why" title={w.agents.join(', ')}>
                                        {w.posts} finding{w.posts === 1 ? '' : 's'} shared{(w.sharedHits + w.sharedJoins) ? ` · ${w.sharedHits + w.sharedJoins} read${w.sharedHits + w.sharedJoins === 1 ? '' : 's'} reused` : ''}{w.lead ? ` · led by ${shortName(w.lead)}` : ''}
                                    </span>
                                    <span className="mm-ag-log__at">{w.lastAt ? fmtAgo(w.lastAt) : ''}</span>
                                </div>
                            ))}
                        </div>
                    )}
                    {decisions.length > 0 && (
                        <div className="mm-ag-log">
                            <div className="mm-eyebrow mb-1">Recent routing</div>
                            {decisions.map((d, i) => (
                                <div key={i} className="mm-ag-log__row">
                                    <span className="mm-ag-log__kind">{d.kind === 'turn' ? 'message' : d.kind === 'job' ? 'agent job' : 'background'}</span>
                                    <span className="mm-ag-log__to">→ {shortName(d.name)}</span>
                                    <span className="mm-ag-log__why">{d.reason}{d.options > 1 ? ` (of ${d.options})` : ''}</span>
                                    <span className="mm-ag-log__at">{fmtAgo(d.at)}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                <Collapse in={showHelp} unmountOnExit>
                    <div className="mm-panel">
                        <ul className="mm-help">
                            <li><strong>Every request is routed.</strong> Chat messages, API calls, agent jobs and background work each go to the instance where they will finish soonest: it weighs free slots, each instance&apos;s measured speed under its current load, how long the queue is, and how much of the prompt has to be read.</li>
                            <li><strong>Conversations stay where their cache is.</strong> A follow-up goes back to the copy that already holds the conversation, unless another copy is idle enough to be faster even after re-reading it.</li>
                            <li><strong>Agents work as one team.</strong> Every agent&apos;s findings go on a shared board that the others (and the model writing the answer) read between steps, and an identical page, search or file read is fetched once and shared — nobody waits for anyone&apos;s full report. A big file is split into line ranges; a page or repository by part or angle.</li>
                            <li><strong>Failing instances are skipped</strong> for 30 seconds after three errors in a row, then tried again.</li>
                            <li><strong>Background work never takes the last free slot</strong>, so your next message does not wait behind it.</li>
                            <li><strong>More copies = more agents.</strong> Use “Run another copy” on a running model in the Library to add one on another GPU.</li>
                            <li>{isAdmin ? 'The profile applies to everyone; each user can choose another one in the chat Settings.' : 'Only an administrator can change the server profile; you can choose your own in the chat Settings.'}</li>
                        </ul>
                    </div>
                </Collapse>

                <div className="phone:order-first">
                    <div className="mm-eyebrow mb-2 phone:hidden">How should the models work?</div>
                    <div className="mm-ag-seg" role="radiogroup" aria-label="How should the models work?">
                        {PROFILES.map((p) => (
                            <button
                                key={p.id}
                                type="button"
                                role="radio"
                                aria-checked={profile === p.id}
                                className={`mm-ag-seg__btn${profile === p.id ? ' is-on' : ''}`}
                                disabled={disabled}
                                onClick={() => choose(p.patch)}
                                title={p.line}
                            >
                                <span className="mm-ag-seg__name">{p.name}</span>
                                <span className="mm-ag-seg__best">{p.recommended ? 'Recommended' : p.best}</span>
                            </button>
                        ))}
                    </div>
                    <p className="mm-ag-seg__line">
                        {profile === 'custom'
                            ? 'Older custom settings are active (fixed models or quality checks). Pick a profile to switch to smart routing.'
                            : (PROFILES.find((p) => p.id === profile) || {}).line}
                    </p>
                </div>
            </div>
        </ModelsSection>
    );
}
