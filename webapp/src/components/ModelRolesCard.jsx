import React, { useEffect, useRef, useState } from 'react';
import { Select, MenuItem, Switch, Alert, Collapse } from '@mui/material';
import { Users } from 'lucide-react';
import ModelsSection from './ModelsSection';

// Agents & model roles — server-wide, set by an admin, read-only for everyone
// else. The server works out what the loaded models can do and the card shows
// it (GET /api/model-roles → setup):
//   self  — one model with several slots: it leads and runs background agents
//           in its own spare slots.
//   pair  — two different models: the strong one leads substantial work, the
//           everyday one answers quick turns and runs its jobs.
//   multi — three or more: the pair as above, and spare slots on every other
//           model take jobs too.
//   solo  — one model with one slot (or agents switched off): plain turns.
// Each user can override the fields in the chat Settings.

const DEFAULTS = {
    primary: '',
    secondary: '',
    mode: 'auto',          // off | auto | always
    firstPass: true,
    legwork: true,
    review: 'off',         // off | note | edit
    checkWorkers: false,
    autoPair: true,
    selfAgents: true,
    spread: true,
    placement: 'assistant',
};

const ROLES_CARD_OPEN_KEY = 'modelRolesCardOpen';
const SELECT_SX = { width: '100%', fontSize: '0.84rem', '& .MuiSelect-select': { py: 0.9 } };

// Family + size, the part that tells two models apart ("Qwen4-35B-A3B").
function shortName(name) {
    const s = String(name || '');
    const m = s.match(/^(.*?\d+(?:\.\d+)?B(?:-A\d+(?:\.\d+)?B)?)(?=$|[-_.])/i);
    return m ? m[1] : s;
}
const fmtCtx = (n) => (n >= 1024 ? `${Math.round(n / 1024)}K` : `${n}`);
const fmtSpeed = (v) => `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} tok/s`;

// One sentence per setup — what happens on a turn with real work in it.
function headline(setup, roles) {
    const h = headlineBase(setup, roles);
    if (setup && setup.collab && setup.kind !== 'solo' && setup.kind !== 'none') {
        return { ...h, text: `${h.text} Collab is on: each job starts on whichever slot is freest and fastest at that moment, across every card.` };
    }
    return h;
}
function headlineBase(setup, roles) {
    if (!setup || setup.kind === 'none') return { title: 'No model is loaded', text: 'Load a model, and the roles here apply as soon as it is running.' };
    const lead = shortName(setup.lead);
    const asst = shortName(setup.assistant);
    const when = roles.mode === 'always' ? 'every turn with real work' : 'substantial work';
    if (setup.kind === 'solo') {
        const why = setup.why === 'off' ? 'Agents are switched off.'
            : setup.why === 'self_off' ? 'Parallel agents on one model are switched off.'
                : 'It has one slot, so nothing can run beside it. Reload it with more parallel requests, or load a second model, to get agents.';
        return { title: `${lead} answers on its own`, text: why };
    }
    if (setup.kind === 'self') {
        return {
            title: `${lead} leads, with up to ${setup.jobLanes} parallel agent${setup.jobLanes === 1 ? '' : 's'}`,
            text: `On ${when} it keeps one slot to write the answer and runs background jobs in its other slots${setup.pool.length > 1 ? `, plus spare slots on ${setup.pool.filter((p) => p.name !== setup.lead).map((p) => shortName(p.name)).join(', ')}` : ''}. Quick turns stay a single fast turn.`,
        };
    }
    const extra = setup.pool.filter((p) => p.name !== setup.assistant).map((p) => shortName(p.name));
    return {
        title: `${lead} leads, ${asst} assists`,
        text: `${asst} answers quick turns itself. On ${when} ${lead} takes the lead and writes the answer while background jobs run on ${asst}${extra.length ? ` and spare slots on ${extra.join(', ')}` : ''} — up to ${setup.jobLanes} at once.`,
    };
}

// The role badge for a loaded model in the current setup.
function roleOf(name, setup) {
    if (!setup) return null;
    if (setup.kind === 'self' && name === setup.lead) return { label: 'Lead + agents', tone: 'lead' };
    if (name === setup.lead && setup.kind !== 'solo') return { label: 'Lead', tone: 'lead' };
    if (name === setup.assistant) return { label: 'Everyday + jobs', tone: 'assist' };
    if (setup.kind === 'solo' && name === setup.lead) return { label: 'Answers alone', tone: 'muted' };
    if ((setup.pool || []).some((p) => p.name === name)) return { label: 'Extra job slots', tone: 'extra' };
    return { label: 'Worker agents only', tone: 'muted' };
}

function SlotDots({ slots, busy, reserved }) {
    const n = Math.max(1, slots || 1);
    const shown = Math.min(n, 16);
    return (
        <span className="mm-ag-dots" title={`${n} slot${n === 1 ? '' : 's'}${busy ? `, ${busy} busy now` : ''}`}>
            {Array.from({ length: shown }, (_, i) => (
                <i key={i} className={i < busy ? 'is-busy' : i < reserved ? 'is-lead' : ''} />
            ))}
            {n > shown && <em>+{n - shown}</em>}
        </span>
    );
}

function ModelTile({ m, setup }) {
    const role = roleOf(m.name, setup);
    const lanes = ((setup && setup.pool) || []).find((p) => p.name === m.name);
    const facts = [
        `${m.slots || 1} slot${(m.slots || 1) === 1 ? '' : 's'}`,
        m.ctx ? `${fmtCtx(m.ctx)} each` : null,
        m.tokensPerSecond ? fmtSpeed(m.tokensPerSecond) : null,
    ].filter(Boolean);
    return (
        <div className={`mm-ag-tile mm-ag-tile--${role ? role.tone : 'muted'}`}>
            <div className="mm-ag-tile__top">
                <span className="mm-ag-tile__name" title={m.name}>{shortName(m.name)}</span>
                {role && <span className={`mm-ag-role mm-ag-role--${role.tone}`}>{role.label}</span>}
            </div>
            <SlotDots slots={m.slots} busy={m.busy || 0} reserved={setup && m.name === setup.lead && setup.kind !== 'solo' ? 1 : 0} />
            <div className="mm-ag-tile__facts">
                {facts.join(' · ')}
                {lanes ? <span className="mm-ag-tile__lanes"> · {lanes.lanes} for jobs</span> : null}
            </div>
        </div>
    );
}

function Segmented({ value, options, onChange, disabled }) {
    return (
        <div className="mm-seg" role="radiogroup">
            {options.map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'is-on' : ''} disabled={disabled} onClick={() => onChange(v)}>
                    {label}
                </button>
            ))}
        </div>
    );
}

function OptionRow({ title, help, control, dim, stack }) {
    return (
        <div className={`mm-option ${stack ? 'is-stacked' : ''}`} style={{ opacity: dim ? 0.5 : 1 }}>
            <div className="min-w-0 flex-1">
                <div className="text-[0.84rem] font-medium" style={{ color: 'var(--text-primary)' }}>{title}</div>
                <div className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>{help}</div>
            </div>
            <div className="flex-shrink-0">{control}</div>
        </div>
    );
}

// A switch row that says what happens in BOTH positions: the current one in
// full, the other as a short "Turn off/on" line.
function Toggle({ title, on, off, value, onChange, disabled, dim }) {
    return (
        <OptionRow
            title={title}
            dim={dim}
            help={(
                <>
                    <span style={{ color: 'var(--text-secondary)' }}>{value ? on : off}</span>
                    <span className="mm-ag-other">{value ? 'Off: ' : 'On: '}{value ? off : on}</span>
                </>
            )}
            control={<Switch size="small" checked={!!value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />}
        />
    );
}

// The presets: each sets every behaviour field (the model picks are left alone).
const PRESETS = [
    {
        id: 'solo', name: 'Simple',
        text: 'One model answers every message on its own. No agents, nothing in the background.',
        cost: 'Fastest replies · least thorough on research',
        patch: { mode: 'off', firstPass: true, legwork: true, review: 'off', checkWorkers: false, autoPair: true, selfAgents: true, spread: true, placement: 'assistant' },
    },
    {
        id: 'balanced', name: 'Balanced', recommended: true,
        text: 'Quick questions get a quick answer. Big jobs — research, builds, file analysis — get a lead model plus agents working in parallel.',
        cost: 'Fast for chat · parallel help when it pays off',
        patch: { mode: 'auto', firstPass: true, legwork: true, review: 'off', checkWorkers: false, autoPair: true, selfAgents: true, spread: true, placement: 'assistant' },
    },
    {
        id: 'collab', name: 'Collab',
        text: 'Every card and every free slot works as one team. Each new job goes to whichever agent is freest and fastest right now, and new jobs keep starting as slots free up.',
        cost: 'Best with two or more cards · uses every slot',
        patch: { mode: 'always', firstPass: true, legwork: true, review: 'off', checkWorkers: false, autoPair: true, selfAgents: true, spread: true, placement: 'pool' },
    },
    {
        id: 'thorough', name: 'Thorough',
        text: 'Agents on every message with real work, and the strong model double-checks answers and worker reports.',
        cost: 'Most careful · slower replies',
        patch: { mode: 'always', firstPass: true, legwork: true, review: 'edit', checkWorkers: true, autoPair: true, selfAgents: true, spread: true, placement: 'assistant' },
    },
];
function presetOf(roles) {
    const hit = PRESETS.find((p) => Object.entries(p.patch).every(([k, v]) => (roles[k] === undefined ? DEFAULTS[k] : roles[k]) === v));
    return hit ? hit.id : 'custom';
}

function RoleSelect({ label, hint, value, autoName, options, running, disabled, onChange }) {
    const meta = (n) => {
        const m = running.find((x) => x.name === n);
        if (!m) return 'not running';
        return [`${m.slots || 1} slot${(m.slots || 1) === 1 ? '' : 's'}`, m.tokensPerSecond ? fmtSpeed(m.tokensPerSecond) : null].filter(Boolean).join(' · ');
    };
    return (
        <label className="mm-ag-select">
            <span className="mm-eyebrow">{label}</span>
            <Select
                size="small"
                value={value || ''}
                onChange={(e) => onChange(e.target.value)}
                displayEmpty
                disabled={disabled}
                sx={SELECT_SX}
                renderValue={(v) => (v
                    ? <span className="mm-ag-ellipsis">{v}<span style={{ opacity: 0.55 }}> · {meta(v)}</span></span>
                    : <span className="mm-ag-ellipsis" style={{ opacity: 0.7 }}>Automatic{autoName ? ` — ${shortName(autoName)}` : ''}</span>)}
            >
                <MenuItem value=""><em>Automatic</em></MenuItem>
                {options.map((n) => (
                    <MenuItem key={n} value={n}>
                        {n}<span style={{ opacity: 0.55, marginLeft: 8, fontSize: '0.8em' }}>· {meta(n)}</span>
                    </MenuItem>
                ))}
            </Select>
            <span className="mm-ag-select__hint">{hint}</span>
        </label>
    );
}

export default function ModelRolesCard({ instances = [], isAdmin = false }) {
    const [roles, setRoles] = useState(DEFAULTS);
    const [running, setRunning] = useState([]);
    const [setup, setSetup] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const [savedAt, setSavedAt] = useState(0);
    const [showHelp, setShowHelp] = useState(false);
    const [showAdvanced, setShowAdvanced] = useState(null);   // null = open only for custom settings
    const [open] = useState(() => {
        try { return window.localStorage.getItem(ROLES_CARD_OPEN_KEY) === '1'; } catch (e) { return false; }
    });
    const alive = useRef(true);

    const load = () => fetch('/api/model-roles', { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((d) => {
            if (!alive.current) return;
            setRoles({ ...DEFAULTS, ...(d.roles || {}) });
            setRunning(Array.isArray(d.running) ? d.running : []);
            setSetup(d.setup || null);
        })
        .catch((e) => alive.current && setError(e.message))
        .finally(() => alive.current && setLoading(false));

    useEffect(() => {
        alive.current = true;
        load();
        // Busy slots move with every turn: a light poll keeps the dots honest.
        const t = setInterval(() => { if (!document.hidden) load(); }, 8000);
        return () => { alive.current = false; clearInterval(t); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => { if (!loading) load(); /* eslint-disable-next-line */ }, [instances.length]);

    const save = async (patch) => {
        const next = { ...roles, ...patch };
        setRoles(next);
        if (!isAdmin) return;
        setSaving(true);
        setError(null);
        try {
            const r = await fetch('/api/model-roles', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(next),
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
    const names = [...new Set([...running.map((m) => m.name), roles.primary, roles.secondary].filter(Boolean))];
    const kind = setup ? setup.kind : 'none';
    const head = headline(setup, roles);
    const pairish = kind === 'pair' || kind === 'multi';
    const agentsOn = kind !== 'solo' && kind !== 'none';
    const same = !!(roles.primary && roles.secondary && roles.primary === roles.secondary);
    const preset = presetOf(roles);
    const customizeOpen = showAdvanced === null ? preset === 'custom' : showAdvanced;
    const presetName = (PRESETS.find((p) => p.id === preset) || { name: 'Custom' }).name;
    const summary = kind === 'none' ? 'No model loaded'
        : kind === 'solo' ? `${shortName(setup.lead)} alone`
            : kind === 'self' ? `${shortName(setup.lead)} · ${setup.jobLanes} parallel agents`
                : `${shortName(setup.lead)} leads · ${shortName(setup.assistant)} assists · ${setup.jobLanes} job slots`;

    return (
        <ModelsSection
            id="roles"
            icon={Users}
            title="Agents & model roles"
            summary={`${presetName} · ${summary}`}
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

                {/* What the loaded models will do */}
                <div className="mm-panel mm-ag-setup">
                    <div className="mm-ag-setup__head">
                        <div className="min-w-0">
                            <div className="mm-eyebrow mm-ag-kind">
                                {kind === 'self' ? 'One model · parallel agents' : kind === 'pair' ? 'Two models' : kind === 'multi' ? `${running.length} models` : kind === 'solo' ? 'Single model' : 'Nothing loaded'}
                                {setup && setup.auto && <span className="mm-badge mm-badge--muted" style={{ marginLeft: 8 }}>picked automatically</span>}
                            </div>
                            <div className="mm-ag-title">{head.title}</div>
                            <p className="mm-ag-text">{head.text}</p>
                        </div>
                        {setup && kind !== 'none' && (
                            <div className="mm-ag-stats">
                                <div><b>{agentsOn ? setup.jobLanes : 0}</b><span>background jobs at once</span></div>
                                <div><b>{setup.workerLanes || 0}</b><span>worker-agent slots</span></div>
                            </div>
                        )}
                    </div>
                    {running.length > 0 && (
                        <div className="mm-ag-models">
                            {running.map((m) => <ModelTile key={m.name} m={m} setup={setup} />)}
                        </div>
                    )}
                </div>

                <Collapse in={showHelp} unmountOnExit>
                    <div className="mm-panel">
                        <ul className="mm-help">
                            <li><strong>Lead</strong> writes the answer on turns with real work. <strong>Background jobs</strong> (lookups, file reads, scripts) run beside it at the same time and their reports land in its context as they finish.</li>
                            <li><strong>One model with several slots</strong> leads and runs those jobs in its own spare slots — it keeps one slot to write.</li>
                            <li><strong>Two models:</strong> the everyday model answers quick turns; on real work the strong model leads and the everyday model runs the jobs. Left on Automatic, the larger model leads and the faster one assists.</li>
                            <li><strong>Three or more:</strong> jobs fill the assistant first, then spare slots on every other model, the lead&apos;s own last.</li>
                            <li><strong>Worker agents</strong> are separate: on a turn with no background jobs the model can split the work into parallel workers, placed on whichever models are free and fastest.</li>
                            <li>Easy turns — greetings, arithmetic, a rewrite of the last answer — never involve agents.</li>
                            <li>{isAdmin ? 'Changes save at once for everyone; each user can override them in the chat Settings.' : 'Only an administrator can change these; you can override them for yourself in the chat Settings.'}</li>
                        </ul>
                    </div>
                </Collapse>

                {/* Presets: the one choice most people need */}
                <div>
                    <div className="mm-eyebrow mb-2">How should the models work?</div>
                    <div className="mm-ag-presets" role="radiogroup">
                        {PRESETS.map((p) => (
                            <button
                                key={p.id}
                                type="button"
                                role="radio"
                                aria-checked={preset === p.id}
                                className={`mm-ag-preset${preset === p.id ? ' is-on' : ''}`}
                                disabled={disabled}
                                onClick={() => save(p.patch)}
                            >
                                <span className="mm-ag-preset__top">
                                    <span className="mm-ag-preset__name">{p.name}</span>
                                    {p.recommended && <span className="mm-ag-role mm-ag-role--lead">Recommended</span>}
                                </span>
                                <span className="mm-ag-preset__text">{p.text}</span>
                                <span className="mm-ag-preset__cost">{p.cost}</span>
                            </button>
                        ))}
                    </div>
                    {preset === 'custom' && (
                        <p className="m-0 mt-2 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                            Custom settings — pick a preset to reset them, or adjust them under Customize.
                        </p>
                    )}
                </div>

                <div>
                    <button type="button" className="mm-ag-more" onClick={() => setShowAdvanced(!customizeOpen)} aria-expanded={customizeOpen}>
                        <span>Customize</span>
                        <span className="mm-ag-more__hint">choose the models yourself, and fine-tune each setting</span>
                        <span className={`mm-ag-more__chev${customizeOpen ? ' is-open' : ''}`}>▾</span>
                    </button>
                    <Collapse in={customizeOpen} unmountOnExit>
                        <div className="flex flex-col gap-4 mt-3">
                            <div>
                                <div className="mm-eyebrow mb-2">Who does what</div>
                                <div className="mm-ag-roles">
                                    <RoleSelect
                                        label="Strong model · leads"
                                        hint="Writes the answer when there is real work. Automatic picks the largest loaded model."
                                        value={roles.secondary}
                                        autoName={!roles.secondary && setup && pairish ? setup.lead : null}
                                        options={names}
                                        running={running}
                                        disabled={disabled}
                                        onChange={(v) => save({ secondary: v })}
                                    />
                                    <RoleSelect
                                        label="Everyday model · assists"
                                        hint="Answers quick questions and runs the background jobs. Automatic picks the fastest of the rest."
                                        value={roles.primary}
                                        autoName={!roles.primary && setup && pairish ? setup.assistant : null}
                                        options={names}
                                        running={running}
                                        disabled={disabled}
                                        onChange={(v) => save({ primary: v })}
                                    />
                                </div>
                                {same && (
                                    <p className="m-0 mt-2 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                                        Both roles name the same model, so it works on its own — with parallel agents if it has several slots.
                                    </p>
                                )}
                            </div>

                            <div>
                                <div className="mm-eyebrow mb-2">When agents are used</div>
                                <div className="mm-option-list">
                                    <OptionRow
                                        title="Use agents for"
                                        help={roles.mode === 'off' ? 'Nothing — every message is answered by one model on its own.'
                                            : roles.mode === 'always' ? 'Every message with real work. Greetings, maths and rewrites of the last answer still get a quick single answer.'
                                                : 'Big jobs only: research, building something, analysing files, multi-step requests. Ordinary questions get a quick single answer.'}
                                        stack
                                        control={<Segmented value={roles.mode || 'auto'} disabled={disabled} onChange={(v) => save({ mode: v })} options={[['off', 'Nothing'], ['auto', 'Big jobs'], ['always', 'All real work']]} />}
                                    />
                                </div>
                            </div>

                            <div>
                                <div className="mm-eyebrow mb-2">How the work is shared</div>
                                <div className="mm-option-list">
                                    <Toggle
                                        title="Background jobs"
                                        on="While the lead writes, side tasks (a search, reading a page or file, running a script) are handed to agents that work at the same time."
                                        off="The lead does every step itself, one after another. Simpler, but slower on research."
                                        value={roles.legwork !== false} disabled={disabled} dim={roles.mode === 'off'}
                                        onChange={(v) => save({ legwork: v })}
                                    />
                                    <Toggle
                                        title="Plan jobs before writing"
                                        on="A one-second planning step lists the side tasks first, so agents start before the lead writes anything."
                                        off="The lead starts straight away and hands out jobs as it goes."
                                        value={roles.firstPass !== false} disabled={disabled} dim={roles.mode === 'off' || roles.legwork === false}
                                        onChange={(v) => save({ firstPass: v })}
                                    />
                                    <Toggle
                                        title="Agents on a single model"
                                        on="A model loaded with several parallel requests uses its spare ones as agents, even with no second model."
                                        off="With only one model loaded, it always works alone."
                                        value={roles.selfAgents !== false} disabled={disabled} dim={roles.mode === 'off'}
                                        onChange={(v) => save({ selfAgents: v })}
                                    />
                                    <Toggle
                                        title="Use every loaded model"
                                        on="When the assistant is full, extra jobs start on any other loaded model with room, so nothing waits in line."
                                        off="Jobs only run on the assistant model and queue when it is busy."
                                        value={roles.spread !== false} disabled={disabled} dim={roles.mode === 'off'}
                                        onChange={(v) => save({ spread: v })}
                                    />
                                    <Toggle
                                        title="Hand each job to the freest, fastest agent"
                                        on="All loaded models and cards share one pool: each new job starts wherever it will run fastest right now, the lead's spare slots included, and batches grow to fill the free slots."
                                        off="Jobs go to the assistant model first, then spill onto other models when it is full."
                                        value={roles.placement === 'pool'} disabled={disabled} dim={roles.mode === 'off'}
                                        onChange={(v) => save({ placement: v ? 'pool' : 'assistant' })}
                                    />
                                    <Toggle
                                        title="Choose the models automatically"
                                        on="With the roles above on Automatic, the largest loaded model leads and the fastest one assists."
                                        off="Two models only work together when you pick both roles yourself."
                                        value={roles.autoPair !== false} disabled={disabled} dim={roles.mode === 'off' || !!(roles.primary || roles.secondary)}
                                        onChange={(v) => save({ autoPair: v })}
                                    />
                                </div>
                            </div>

                            <div>
                                <div className="mm-eyebrow mb-2">Quality checks {pairish ? '' : '· need two different models'}</div>
                                <div className="mm-option-list">
                                    <OptionRow
                                        title="Check quick answers"
                                        help={roles.review === 'note' ? 'The strong model reads answers the everyday model wrote alone and adds a short verdict underneath.'
                                            : roles.review === 'edit' ? 'The strong model reads answers the everyday model wrote alone and quietly fixes mistakes. Adds a few seconds.'
                                                : 'Answers the everyday model writes alone are sent as they are.'}
                                        dim={!pairish}
                                        stack
                                        control={<Segmented value={roles.review || 'off'} disabled={disabled || !pairish} onChange={(v) => save({ review: v })} options={[['off', 'No'], ['note', 'Add a note'], ['edit', 'Fix quietly']]} />}
                                    />
                                    <Toggle
                                        title="Check worker reports"
                                        on="When a message is split between worker agents, the strong model reads each report before the answer uses it. More accurate, slower."
                                        off="Worker reports go straight into the answer."
                                        value={roles.checkWorkers === true} disabled={disabled || !pairish} dim={!pairish}
                                        onChange={(v) => save({ checkWorkers: v })}
                                    />
                                </div>
                            </div>
                        </div>
                    </Collapse>
                </div>
            </div>
        </ModelsSection>
    );
}
