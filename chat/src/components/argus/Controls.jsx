import React, { useRef, useState } from 'react';
import { CalendarClock, Download, FileCode2, FolderOpen, Globe, MessageSquare, MessagesSquare, Pencil, Play, Plug, Send, Sparkles, Trash2, Upload, Wand2, X } from 'lucide-react';
import { Tag } from './bits';
import './argus-automations.css';
import { AskArgus, Empty, Head, PlanList, Seg, Toggle, useUI } from './parts';
import {
    T12, addSchedule, deleteSchedule, everyLabel, loadTemplate, runSchedule, saveSchedule, sendChat, setAccess, setRule, span, testAccess, updateSchedule, useArgus, when,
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
        ui.run(saveSchedule(s.id, body).then(onClose), 'Automation saved.').finally(() => setBusy(false));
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

const RUN_LABEL = { done: 'Finished', quiet: 'Nothing new', stuck: 'Blocked', you: 'Waiting for your approval', open: 'Running' };
const healthOf = (s) => {
    const last = (s.runs || [])[0];
    // A blocked run stays blocked until someone deals with it, also when a later run went through.
    if ((s.runs || []).some(r => r.state === 'stuck')) return 'stuck';
    if (last && last.state === 'you') return 'you';
    if (last && last.state === 'open') return 'open';
    if (!s.on) return 'off';
    return last ? 'ok' : 'new';
};
const HEALTH_WORD = { stuck: 'A run is blocked', you: 'Needs your approval', open: 'Running now', off: 'Paused', ok: 'Healthy', new: 'Has not run yet' };
const whenWords = (s) => {
    const days = Array.isArray(s.days) ? s.days : [];
    const d = days.length === 7 ? 'every day' : days.join() === '1,2,3,4,5' ? 'weekdays' : days.join() === '0,6' ? 'weekends' : days.map(x => DAYS[x].slice(0, 3)).join(', ');
    return s.every ? `${everyLabel(s.every)} from ${T12(s.time)}, ${d}` : `${T12(s.time)}, ${d}`;
};

/** The last runs as one strip, oldest on the left; each opens its task. */
function RunStrip({ runs }) {
    const ui = useUI();
    const list = [...(runs || [])].slice(0, 10).reverse();
    if (!list.length) return <div className="ag-au-strip is-empty" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <i key={i} />)}</div>;
    return (
        <div className="ag-au-strip" role="list" aria-label="Last runs">
            {Array.from({ length: Math.max(0, 10 - list.length) }, (_, i) => <i key={`e${i}`} aria-hidden="true" />)}
            {list.map(r => (
                <button key={r.id} type="button" role="listitem" className={`is-${r.state}`} onClick={() => ui.go('job', r.id)}
                    title={`${RUN_LABEL[r.state] || r.state} · ${when(r.at)}${r.seconds ? ` · ${span(r.seconds)}` : ''}${r.note ? `\n${r.note}` : ''}`}
                    aria-label={`${RUN_LABEL[r.state] || r.state}, ${when(r.at)}`} />
            ))}
        </div>
    );
}

function Automation({ s }) {
    const ui = useUI();
    const [panel, setPanel] = useState('');           // '' | 'ask' | 'edit'
    const days = Array.isArray(s.days) ? s.days : [];
    const health = healthOf(s);
    const last = (s.runs || [])[0] || null;
    const blocked = (s.runs || []).find(r => r.state === 'stuck') || null;
    const flip = (i) => {
        const next = days.includes(i) ? days.filter(d => d !== i) : [...days, i].sort();
        if (!next.length) { ui.say('An automation needs at least one day. Pause it instead.', 'info'); return; }
        ui.run(updateSchedule(s.id, { days: next }));
    };
    const remove = async () => {
        const ok = await ui.confirm({ title: 'Delete this automation?', message: `“${s.text}” will no longer run. Tasks it already started stay.`, confirmText: 'Delete', variant: 'danger' });
        if (ok) ui.run(deleteSchedule(s.id), 'Automation deleted.');
    };
    const toggle = (name) => setPanel(v => (v === name ? '' : name));
    const about = { scheduleId: s.id, title: s.text };
    const suggestions = health === 'stuck'
        ? ['A run is blocked. Find out why, fix it and test it.', 'Run it again now.']
        : ['Run it now and tell me if anything looks wrong.', 'Change when it runs.', 'Make the result shorter.'];
    return (
        <li className={`ag-card ag-au is-${health}`}>
            <div className="ag-au-top">
                <span className={`ag-au-dot is-${health}`} aria-hidden="true" />
                <div className="ag-au-name">
                    <h2>{s.text}</h2>
                    <p className="ag-au-meta">
                        <span><CalendarClock strokeWidth={1.9} />{whenWords(s)}</span>
                        <span>{s.auto ? 'Runs without asking' : 'Asks before acting'}</span>
                        {s.on && s.nextAt ? <span>Next {when(s.nextAt)}</span> : null}
                    </p>
                </div>
                <Toggle on={s.on} label={s.text} onChange={(on) => ui.run(updateSchedule(s.id, { on }))} />
            </div>

            <div className="ag-au-runs">
                <RunStrip runs={s.runs} />
                <p className="ag-sm">
                    <b className={`ag-au-health is-${health}`}>{HEALTH_WORD[health]}</b>
                    {last ? <> · last run {when(last.at)}{last.seconds ? `, ${span(last.seconds)}` : ''} · <button type="button" className="ag-inline" onClick={() => ui.go('job', last.id)}>View task</button></> : null}
                </p>
            </div>

            {blocked && (
                <div className="ag-au-alert" role="status">
                    <p><b>{blocked === last ? 'The last run is blocked.' : `The run of ${when(blocked.at)} is still blocked.`}</b> {blocked.note || 'Argus could not go on.'}</p>
                    <div className="ag-row">
                        <button type="button" className="ag-btn" onClick={() => setPanel('ask')}><Wand2 strokeWidth={1.9} />Have Argus fix it</button>
                        <button type="button" className="ag-btn is-alt" onClick={() => ui.go('job', blocked.id)}>Open the task</button>
                    </div>
                </div>
            )}

            {(s.from === 'automation' || s.details || s.template || (s.steps && s.steps.length)) && (
                <div className="ag-sch-tags">
                    {s.steps && s.steps.length ? <Tag>{s.steps.length} step{s.steps.length === 1 ? '' : 's'}</Tag> : null}
                    {s.details ? <Tag>Details</Tag> : null}
                    {s.template ? <Tag><FileCode2 strokeWidth={1.9} />Design template</Tag> : null}
                    {s.output && s.output.name ? <Tag>{s.output.name}.{(s.output.formats || ['pdf'])[0]}</Tag> : null}
                    {s.from === 'automation' ? <Tag>Carried over</Tag> : null}
                </div>
            )}

            <div className="ag-au-acts">
                <button type="button" className="ag-btn is-alt" onClick={() => ui.run(runSchedule(s.id), 'Run started. It shows under Tasks.')}><Play strokeWidth={2} />Run now</button>
                <button type="button" className="ag-btn is-alt" aria-expanded={panel === 'ask'} onClick={() => toggle('ask')}><MessagesSquare strokeWidth={1.9} />Ask Argus</button>
                <button type="button" className="ag-btn is-alt" aria-expanded={panel === 'edit'} onClick={() => toggle('edit')}><Pencil strokeWidth={1.9} />Edit</button>
                <button type="button" className="ag-ic ag-au-del" title="Delete" aria-label={`Delete “${s.text}”`} onClick={remove}><Trash2 strokeWidth={1.9} /></button>
            </div>

            {panel === 'ask' && (
                <div className="ag-au-panel">
                    <p className="ag-soft ag-sm">Say it in words. Argus reads this automation and its last runs, makes the change and can run it once as a test. The answer appears under Tasks.</p>
                    <AskArgus about={about} autoFocus suggestions={suggestions} onSent={() => setPanel('')} />
                </div>
            )}
            {panel === 'edit' && (
                <div className="ag-au-panel">
                    <div className="ag-au-set">
                        <div>
                            <span className="ag-au-lbl">Days</span>
                            <div className="ag-days" role="group" aria-label="Days">
                                {'SMTWTFS'.split('').map((d, i) => (
                                    <button key={i} type="button" aria-label={DAYS[i]} aria-pressed={days.includes(i)} onClick={() => flip(i)}>{d}</button>
                                ))}
                            </div>
                        </div>
                        <div>
                            <span className="ag-au-lbl">Time</span>
                            <input className="ag-input" type="time" value={s.time || '08:00'} aria-label="Time" onChange={(e) => e.target.value && ui.run(updateSchedule(s.id, { time: e.target.value }))} />
                        </div>
                        <div>
                            <span className="ag-au-lbl">Repeat</span>
                            <select className="ag-input" value={s.every || 0} aria-label="Repeat" onChange={(e) => ui.run(updateSchedule(s.id, { every: Number(e.target.value) }))}>
                                {REPEATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                                {s.every && !REPEATS.some(([v]) => v === s.every) ? <option value={s.every}>{everyLabel(s.every)}</option> : null}
                            </select>
                        </div>
                        <div className="ag-au-appr">
                            <span className="ag-au-lbl">Approvals</span>
                            <Seg label="Approvals" value={s.auto ? 'auto' : 'ask'} onChange={(v) => ui.run(updateSchedule(s.id, { auto: v === 'auto' }))}
                                options={[['ask', 'Asks first', 1], ['auto', 'Runs without asking']]} />
                        </div>
                    </div>
                    {s.steps && s.steps.length ? (
                        <div>
                            <span className="ag-au-lbl">What a run does</span>
                            <PlanList steps={s.steps} />
                        </div>
                    ) : null}
                    <ScheduleEdit s={s} onClose={() => setPanel('')} />
                </div>
            )}
        </li>
    );
}

/** A new automation: said in words (Argus plans it and shows the plan), or filled in by hand. */
function NewAutomation() {
    const ui = useUI();
    const chatBusy = useArgus(st => !!st.live || !!(st.snap && st.snap.chat && st.snap.chat.busy));
    const [say, setSay] = useState('');
    const [byHand, setByHand] = useState(false);
    const [text, setText] = useState('');
    const [time, setTime] = useState('08:00');
    const [every, setEvery] = useState(0);
    const [busy, setBusy] = useState(false);
    const describe = (e) => {
        e.preventDefault();
        const t = say.trim();
        if (!t || busy) return;
        if (chatBusy) { ui.say('Argus is still answering the last message.', 'info'); return; }
        setBusy(true);
        ui.run(sendChat(t).then(() => { setSay(''); ui.go('tasks'); })).finally(() => setBusy(false));
    };
    const submit = (e) => {
        e.preventDefault();
        const t = text.trim();
        if (!t || busy) return;
        setBusy(true);
        ui.run(addSchedule({ text: t, time, every: Number(every) || 0, days: [1, 2, 3, 4, 5] }).then(() => { setText(''); setByHand(false); }), 'Automation added.')
            .finally(() => setBusy(false));
    };
    return (
        <section className="ag-card ag-au-new">
            <form className="ag-au-say" onSubmit={describe}>
                <Sparkles strokeWidth={1.8} aria-hidden="true" />
                <input className="ag-input" type="text" value={say} maxLength={1200} onChange={(e) => setSay(e.target.value)}
                    aria-label="Describe a new automation" placeholder="New automation: every weekday at 8, check the release page and tell me what is new" />
                <button type="submit" className="ag-btn" disabled={busy || !say.trim()}>Plan it</button>
            </form>
            <p className="ag-soft ag-sm">Argus shows the plan and the schedule before anything runs. <button type="button" className="ag-inline" aria-expanded={byHand} onClick={() => setByHand(v => !v)}>{byHand ? 'Hide the form' : 'Or fill it in by hand'}</button></p>
            {byHand && (
                <form className="ag-form ag-au-hand" onSubmit={submit}>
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
                        <button type="submit" className="ag-btn" disabled={busy || !text.trim()}>Add automation</button>
                        <span className="ag-soft ag-sm">Starts on weekdays and asks first. Both can be changed under Edit, where longer details go too.</span>
                    </div>
                </form>
            )}
        </section>
    );
}

export function Schedules({ snap }) {
    const order = { stuck: 0, you: 1, open: 2, ok: 3, new: 4, off: 5 };
    const list = [...(snap.schedules || [])].sort((a, b) => (order[healthOf(a)] - order[healthOf(b)]) || ((a.nextAt || Infinity) - (b.nextAt || Infinity)));
    const on = list.filter(s => s.on);
    const stuck = list.filter(s => healthOf(s) === 'stuck').length;
    const next = on.map(s => s.nextAt).filter(Boolean).sort((a, b) => a - b)[0];
    const runs = list.flatMap(s => s.runs || []);
    const week = runs.filter(r => r.at > Date.now() - 7 * 86400000);
    return (
        <>
            <Head title="Automations" sub="Tasks Argus repeats on a schedule. Tell it in words to change or fix one, or edit it yourself. They follow the same permissions as everything else." />
            <NewAutomation />
            {list.length > 0 && (
                <dl className="ag-au-sum">
                    <div><dt>Switched on</dt><dd>{on.length}<small> of {list.length}</small></dd></div>
                    <div><dt>Next run</dt><dd>{next ? when(next) : 'None'}</dd></div>
                    <div><dt>Runs, last 7 days</dt><dd>{week.length}</dd></div>
                    <div className={stuck ? 'is-warn' : ''}><dt>Need attention</dt><dd>{stuck}</dd></div>
                </dl>
            )}
            {list.length ? <ul className="ag-au-list">{list.map(s => <Automation key={s.id} s={s} />)}</ul>
                : <Empty title="No automations yet">Describe one above: “every weekday at 8, check this page and tell me what changed”. Argus plans it, you approve the plan, and it runs on its own from then on.</Empty>}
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
