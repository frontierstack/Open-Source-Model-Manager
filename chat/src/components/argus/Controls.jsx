import React, { useRef, useState } from 'react';
import { Download, FileCode2, FolderOpen, Globe, MessageSquare, MessagesSquare, Pencil, Play, Plug, Send, Trash2, Upload, X } from 'lucide-react';
import { Tag } from './bits';
import { Empty, Head, Seg, Toggle, useUI } from './parts';
import {
    T12, addSchedule, deleteSchedule, everyLabel, loadTemplate, runSchedule, saveSchedule, setAccess, setRule, testAccess, updateSchedule, when,
} from '../../utils/argus';

// ---- Schedules ---------------------------------------------------------------

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const REPEATS = [[0, 'Once a day'], [15, 'Every 15 min'], [30, 'Every 30 min'], [60, 'Every hour'], [120, 'Every 2 hours'], [360, 'Every 6 hours'], [720, 'Every 12 hours']];

const kb = (chars) => (chars >= 1024 ? `${Math.round(chars / 102.4) / 10} KB` : `${chars} characters`);
const DETAILS_MAX = 12000;

/**
 * What a schedule is about: the task in one line, the details every step is
 * given (where to look, what to write), and the design its result keeps.
 */
function ScheduleEdit({ s, onClose }) {
    const ui = useUI();
    const [text, setText] = useState(s.text || '');
    const [details, setDetails] = useState(s.details || '');
    // undefined = as it is; null = take it away; {name, code} = a new one
    const [tpl, setTpl] = useState(undefined);
    const [name, setName] = useState((s.output && s.output.name) || '');
    const [busy, setBusy] = useState(false);
    const pick = useRef(null);
    const shown = tpl === undefined ? s.template : tpl ? { name: tpl.name, chars: tpl.code.length } : null;
    const dirty = text.trim() !== (s.text || '') || details.trim() !== (s.details || '') || tpl !== undefined || name.trim() !== ((s.output && s.output.name) || '');

    const choose = (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        if (f.size > 600 * 1024) { ui.say('That file is larger than 600 KB. A design template is one HTML page.', 'error'); return; }
        f.text().then((code) => setTpl({ name: f.name, code })).catch(() => ui.say('That file could not be read.', 'error'));
    };
    const download = () => {
        const save = (t) => {
            const url = URL.createObjectURL(new Blob([t.code], { type: 'text/html' }));
            const a = document.createElement('a');
            a.href = url; a.download = t.name || 'template.html';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
        };
        if (tpl) save(tpl); else ui.run(loadTemplate(s.id).then(save));
    };
    const submit = (e) => {
        e.preventDefault();
        if (busy || !text.trim()) return;
        setBusy(true);
        const body = { text: text.trim(), details: details.trim() };
        if (tpl !== undefined) body.template = tpl;
        if (shown) body.output = name.trim() ? { name: name.trim(), formats: (s.output && s.output.formats) || ['pdf'] } : null;
        ui.run(saveSchedule(s.id, body).then(onClose), 'Schedule saved.').finally(() => setBusy(false));
    };
    return (
        <form className="ag-form ag-sch-edit" onSubmit={submit}>
            <div>
                <label htmlFor={`ag-et-${s.id}`}>Task</label>
                <input id={`ag-et-${s.id}`} className="ag-input" type="text" value={text} maxLength={400} onChange={(e) => setText(e.target.value)} />
            </div>
            <div>
                <label htmlFor={`ag-ed-${s.id}`}>Details</label>
                <textarea id={`ag-ed-${s.id}`} className="ag-input ag-sch-details" rows={10} value={details} maxLength={DETAILS_MAX}
                    onChange={(e) => setDetails(e.target.value)}
                    placeholder={'Where to look, what to write, how the result should look. Every step of the task is given these details.\n\nSites:\n- https://example.com/feed\n\nWrite a short summary of each new item.'} />
                <p className="ag-soft ag-sm ag-sch-hint">
                    Every step of the task is given these details. {details.length > DETAILS_MAX * 0.8 ? `${details.length.toLocaleString('en-US')} of ${DETAILS_MAX.toLocaleString('en-US')} characters.` : ''}
                </p>
            </div>
            <div>
                <label>Design template</label>
                {shown ? (
                    <div className="ag-tpl">
                        <FileCode2 strokeWidth={1.8} aria-hidden="true" />
                        <span className="ag-tpl-name"><b>{shown.name}</b><span className="ag-soft ag-sm">{kb(shown.chars)} · the result keeps this page's look</span></span>
                        <button type="button" className="ag-ic" title="Download the template" aria-label="Download the template" onClick={download}><Download strokeWidth={1.9} /></button>
                        <button type="button" className="ag-ic" title="Replace with another file" aria-label="Replace the template with another file" onClick={() => pick.current && pick.current.click()}><Upload strokeWidth={1.9} /></button>
                        <button type="button" className="ag-ic" title="Remove the template" aria-label="Remove the template" onClick={() => setTpl(null)}><X strokeWidth={2} /></button>
                    </div>
                ) : (
                    <div className="ag-row">
                        <button type="button" className="ag-sw" onClick={() => pick.current && pick.current.click()}><Upload strokeWidth={1.9} />Add an HTML page</button>
                        <span className="ag-soft ag-sm">Optional. The result is built into this page: its styling is kept, only the content is written new.</span>
                    </div>
                )}
                <input ref={pick} type="file" accept=".html,.htm,text/html" hidden onChange={choose} />
            </div>
            {shown && (
                <div>
                    <label htmlFor={`ag-en-${s.id}`}>File name of the result</label>
                    <input id={`ag-en-${s.id}`} className="ag-input" type="text" value={name} maxLength={80} placeholder="Report" onChange={(e) => setName(e.target.value)} />
                    <p className="ag-soft ag-sm ag-sch-hint">A PDF. Each run adds its date to the name.</p>
                </div>
            )}
            <div className="ag-row">
                <button type="submit" className="ag-btn" disabled={busy || !text.trim() || !dirty}>{busy ? 'Saving' : 'Save'}</button>
                <button type="button" className="ag-btn is-alt" onClick={onClose}>Cancel</button>
            </div>
        </form>
    );
}

function ScheduleRow({ s }) {
    const ui = useUI();
    const [editing, setEditing] = useState(false);
    const days = Array.isArray(s.days) ? s.days : [];
    const flip = (i) => {
        const next = days.includes(i) ? days.filter(d => d !== i) : [...days, i].sort();
        if (!next.length) { ui.say('A schedule needs at least one day. Turn it off instead.', 'info'); return; }
        ui.run(updateSchedule(s.id, { days: next }));
    };
    const remove = async () => {
        const ok = await ui.confirm({ title: 'Delete this schedule?', message: `“${s.text}” will no longer run. Tasks it already started stay.`, confirmText: 'Delete', variant: 'danger' });
        if (ok) ui.run(deleteSchedule(s.id), 'Schedule deleted.');
    };
    return (
        <li className={s.on ? '' : 'is-off'}>
            <div className="ag-sch-when">
                <time>{s.every ? everyLabel(s.every) : T12(s.time)}</time>
                {s.every ? <span className="ag-soft ag-sm">from {T12(s.time)}</span> : null}
            </div>
            <div className="ag-sch-what">
                <b>{s.text}</b>
                {(s.from === 'automation' || s.details || s.template) && (
                    <span className="ag-sch-tags">
                        {s.from === 'automation' ? <Tag>Carried over</Tag> : null}
                        {s.details ? <Tag>Details</Tag> : null}
                        {s.template ? <Tag><FileCode2 strokeWidth={1.9} />Design template</Tag> : null}
                    </span>
                )}
                <span className="ag-soft ag-sm">
                    {s.lastRunAt ? (
                        <>Last run {when(s.lastRunAt)}{s.lastJobId ? <> · <button type="button" className="ag-inline" onClick={() => ui.go('job', s.lastJobId)}>View task</button></> : null}</>
                    ) : 'Has not run yet'}
                    {s.on && s.nextAt ? ` · Next ${when(s.nextAt)}` : ''}
                </span>
            </div>
            <div className="ag-days" role="group" aria-label="Days">
                {'SMTWTFS'.split('').map((d, i) => (
                    <button key={i} type="button" aria-label={DAYS[i]} aria-pressed={days.includes(i)} onClick={() => flip(i)}>{d}</button>
                ))}
            </div>
            <div className="ag-sch-auto">
                <Seg label="Approvals" value={s.auto ? 'auto' : 'ask'} onChange={(v) => ui.run(updateSchedule(s.id, { auto: v === 'auto' }))}
                    options={[['ask', 'Asks first', 1], ['auto', 'Runs without asking']]} />
            </div>
            <div className="ag-sch-acts">
                <button type="button" className="ag-ic" title="Run now" aria-label={`Run “${s.text}” now`}
                    onClick={() => ui.run(runSchedule(s.id).then((job) => { if (job && job.id) ui.go('job', job.id); }), 'Started.')}>
                    <Play strokeWidth={2} />
                </button>
                <button type="button" className="ag-ic" title="Task and details" aria-label={`Edit “${s.text}”`} aria-expanded={editing} onClick={() => setEditing(v => !v)}>
                    <Pencil strokeWidth={1.9} />
                </button>
                <button type="button" className="ag-ic" title="Delete" aria-label={`Delete “${s.text}”`} onClick={remove}><Trash2 strokeWidth={1.9} /></button>
                <Toggle on={s.on} label={s.text} onChange={(on) => ui.run(updateSchedule(s.id, { on }))} />
            </div>
            {editing && <ScheduleEdit s={s} onClose={() => setEditing(false)} />}
        </li>
    );
}

function NewSchedule() {
    const ui = useUI();
    const [text, setText] = useState('');
    const [time, setTime] = useState('08:00');
    const [every, setEvery] = useState(0);
    const [busy, setBusy] = useState(false);
    const submit = (e) => {
        e.preventDefault();
        const t = text.trim();
        if (!t || busy) return;
        setBusy(true);
        ui.run(addSchedule({ text: t, time, every: Number(every) || 0, days: [1, 2, 3, 4, 5] }).then(() => setText('')), 'Schedule added.')
            .finally(() => setBusy(false));
    };
    return (
        <form className="ag-card ag-form" onSubmit={submit}>
            <h2>New schedule</h2>
            <div className="ag-g3">
                <div>
                    <label htmlFor="ag-sn">Task</label>
                    <input id="ag-sn" className="ag-input" type="text" value={text} maxLength={400} onChange={(e) => setText(e.target.value)} placeholder="Check the release page and tell me what is new" />
                </div>
                <div>
                    <label htmlFor="ag-st">{Number(every) ? 'Starting at' : 'Time'}</label>
                    <input id="ag-st" className="ag-input" type="time" value={time} onChange={(e) => setTime(e.target.value || '08:00')} />
                </div>
                <div>
                    <label htmlFor="ag-se">Repeat</label>
                    <select id="ag-se" className="ag-input" value={every} onChange={(e) => setEvery(Number(e.target.value))}>
                        {REPEATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                </div>
            </div>
            <div className="ag-row">
                <button type="submit" className="ag-btn" disabled={busy || !text.trim()}>Add schedule</button>
                <span className="ag-soft ag-sm">Starts on weekdays and asks first. Change both in the list, where the pencil also takes longer details.</span>
            </div>
        </form>
    );
}

export function Schedules({ snap }) {
    const list = [...(snap.schedules || [])].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    return (
        <>
            <Head title="Schedules" sub="Tasks that repeat. They follow the same permissions as everything else." />
            <section className="ag-card">
                {list.length ? <ul className="ag-sch">{list.map(s => <ScheduleRow key={s.id} s={s} />)}</ul>
                    : <Empty title="No schedules yet">Add one below, or tell Argus in chat: “every weekday at 8, check this page and tell me what changed”.</Empty>}
            </section>
            <NewSchedule />
        </>
    );
}

// ---- Permissions -------------------------------------------------------------

const RULE_OPTIONS = [['do', 'Allow'], ['tell', 'Allow and notify'], ['ask', 'Ask first', 1]];

export function Permissions({ snap }) {
    const ui = useUI();
    const n = Number(snap.willAsk) || 0;
    const kinds = Array.isArray(snap.kinds) ? snap.kinds : [];
    const rules = snap.rules || {};
    return (
        <>
            <Head title="Permissions" sub="What Argus may do on its own, and where it asks first." />
            <section className="ag-card ag-banner">
                <div>
                    <h2>{n ? `${n} open ${n === 1 ? 'task' : 'tasks'} will ask for your approval` : 'No open task will ask for your approval'}</h2>
                    <p className="ag-soft">This updates as you change the settings below.</p>
                </div>
            </section>
            <section className="ag-card">
                {kinds.map(k => (
                    <div className="ag-rule" key={k.k}>
                        <div><b>{k.label}</b>{k.hint ? <p className="ag-soft ag-sm">{k.hint}</p> : null}</div>
                        <Seg label={k.label} value={rules[k.k]} options={RULE_OPTIONS} onChange={(v) => ui.run(setRule(k.k, v))} />
                    </div>
                ))}
                <div className="ag-rule">
                    <div><b>Passwords and sign-ins</b></div>
                    <p className="ag-soft ag-sm">Always yours to enter. This can’t be changed.</p>
                </div>
            </section>
        </>
    );
}

// ---- Connections ---------------------------------------------------------------

const ACCESS_ICON = { chats: MessagesSquare, web: Globe, files: FolderOpen, telegram: Send, slack: MessageSquare };

function AccessRow({ a }) {
    const ui = useUI();
    const Icon = ACCESS_ICON[a.id] || Plug;
    const fields = Array.isArray(a.fields) ? a.fields : [];
    const [values, setValues] = useState({});
    const [busy, setBusy] = useState('');
    const dirty = Object.keys(values).some(k => values[k] !== undefined);
    const save = (e) => {
        e.preventDefault();
        if (busy || !dirty) return;
        setBusy('save');
        ui.run(setAccess(a.id, { fields: values }).then(() => setValues({})), 'Saved.').finally(() => setBusy(''));
    };
    const test = () => {
        if (busy) return;
        setBusy('test');
        testAccess(a.id).then((r) => ui.say(r.message || (r.ok ? 'The test went through.' : 'The test did not go through.'), r.ok ? 'success' : 'error'))
            .catch((e) => ui.say(e.message, 'error')).finally(() => setBusy(''));
    };
    return (
        <li>
            <span className="ag-tile"><Icon strokeWidth={1.9} /></span>
            <div className="ag-list-what">
                <h3>{a.label}</h3>
                <p className="ag-soft ag-sm">{a.mode === 'off' ? 'Argus has no access.' : a.desc}</p>
            </div>
            <Seg label={a.label} value={a.mode} options={a.modes || []} onChange={(mode) => ui.run(setAccess(a.id, { mode }))} />
            {fields.length > 0 && a.mode !== 'off' && (
                <form className="ag-list-fields" onSubmit={save}>
                    {fields.map(f => (
                        <div key={f.k}>
                            <label htmlFor={`ag-f-${a.id}-${f.k}`}>{f.label}</label>
                            <input id={`ag-f-${a.id}-${f.k}`} className="ag-input" type={f.type === 'password' ? 'password' : 'text'} autoComplete="off"
                                value={values[f.k] !== undefined ? values[f.k] : (f.value || '')}
                                placeholder={f.set ? 'Saved' : (f.placeholder || '')}
                                onChange={(e) => setValues(v => ({ ...v, [f.k]: e.target.value }))} />
                        </div>
                    ))}
                    <div className="ag-row">
                        <button type="submit" className="ag-btn" disabled={!dirty || !!busy}>{busy === 'save' ? 'Saving' : 'Save'}</button>
                        {a.canTest && <button type="button" className="ag-btn is-alt" disabled={!!busy || dirty} onClick={test}>{busy === 'test' ? 'Sending' : 'Send a test'}</button>}
                    </div>
                </form>
            )}
        </li>
    );
}

export function Connections({ snap }) {
    const list = Array.isArray(snap.access) ? snap.access : [];
    return (
        <>
            <Head title="Connections" sub="Choose what Argus can use, and how far." />
            <section className="ag-card">
                {list.length ? <ul className="ag-list">{list.map(a => <AccessRow key={a.id} a={a} />)}</ul>
                    : <Empty title="Nothing to connect yet" />}
            </section>
            <p className="ag-soft ag-sm"><Tag>Note</Tag> A connection that is off is off for every task, whatever the permissions say.</p>
        </>
    );
}
