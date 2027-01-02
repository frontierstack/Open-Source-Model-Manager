import React, { useMemo, useState } from 'react';
import { ArgusMark, Tag } from './bits';
import { Empty, Head, Seg, Toggle, useUI } from './parts';
import {
    T12, clearDone, clock, dayLabel, daysAgo, eraseAll, setPrefs, span,
} from '../../utils/argus';

// ---- Activity ----------------------------------------------------------------

const WHO = { all: 'All', you: 'Approved by you', own: 'Automatic', told: 'Automatic, notified' };

export function Activity({ snap }) {
    const ui = useUI();
    const [filter, setFilter] = useState('all');
    const [q, setQ] = useState('');
    const log = snap.log || [];
    const jobs = useMemo(() => new Set((snap.jobs || []).map(j => j.id)), [snap.jobs]);
    const needle = q.trim().toLowerCase();
    const list = log.filter(l => (filter === 'all' || l.w === filter) && (!needle || `${l.t} ${l.jt || ''}`.toLowerCase().includes(needle)));
    const copy = () => {
        const text = log.map(l => [daysAgo(l.ts) === 0 ? 'Today' : new Date(l.ts).toLocaleDateString([], { month: 'short', day: 'numeric' }), clock(l.ts), l.t, WHO[l.w] || ''].join('  ')).join('\n');
        Promise.resolve().then(() => navigator.clipboard.writeText(text))
            .then(() => ui.say('Copied.', 'success'), () => ui.say('Your browser did not allow copying.', 'error'));
    };
    let last = null;
    return (
        <>
            <Head title="Activity" sub="Everything Argus has done, and who approved it.">
                <button type="button" className="ag-btn is-alt" disabled={!log.length} onClick={copy}>Copy as text</button>
            </Head>
            <div className="ag-stack">
                <div className="ag-chips" role="group" aria-label="Filter">
                    {Object.entries(WHO).map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
                </div>
                <input className="ag-input" type="text" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search activity" placeholder="Search activity" />
            </div>
            <section className="ag-card">
                {list.length ? (
                    <ul className="ag-log">
                        {list.map(l => {
                            const label = dayLabel(l.ts);
                            const head = label !== last ? <li className="is-day" key={`d-${l.id}`}><h2>{label}</h2></li> : null;
                            last = label;
                            return (
                                <React.Fragment key={l.id}>
                                    {head}
                                    <li>
                                        <time>{clock(l.ts)}</time>
                                        <span>
                                            {l.j && jobs.has(l.j) ? <button type="button" className="ag-inline" onClick={() => ui.go('job', l.j)}>{l.t}</button> : l.t}
                                            {l.jt ? <small className="ag-soft"> · {l.jt}</small> : null}
                                        </span>
                                        <Tag tone={l.w === 'you' ? 'you' : ''}>{WHO[l.w] || 'Automatic'}</Tag>
                                    </li>
                                </React.Fragment>
                            );
                        })}
                    </ul>
                ) : log.length ? <Empty title="No matches">Try another word, or choose All.</Empty>
                    : <Empty title="Nothing yet">Every step Argus takes is listed here, with who approved it.</Empty>}
            </section>
        </>
    );
}

// ---- Preferences -------------------------------------------------------------

const SAMPLE = {
    brief: 'Release notes: 3 changes since Monday, one breaking. Send you the summary?',
    warm: 'I went through the release notes. Three things changed since Monday and one of them is breaking. Shall I send you the summary?',
};

export function Preferences({ snap }) {
    const ui = useUI();
    const prefs = snap.prefs || {};
    const usage = snap.usage || {};
    const [name, setName] = useState((snap.me && snap.me.name) || '');
    const set = (patch, ok) => ui.run(setPrefs(patch), ok);
    const saveName = () => { const n = name.trim().slice(0, 40); if (n !== ((snap.me && snap.me.name) || '')) set({ name: n }, 'Saved.'); };
    const since = usage.since ? new Date(usage.since).toLocaleDateString([], { month: 'long' }) : 'This month';
    const clear = async () => {
        const ok = await ui.confirm({ title: 'Clear finished tasks?', message: 'Every task that is done is removed from the list. The activity log keeps what was done.', confirmText: 'Clear', variant: 'warning' });
        if (ok) ui.run(clearDone().then(r => ui.say(r.removed ? `${r.removed} finished ${r.removed === 1 ? 'task' : 'tasks'} removed.` : 'There were no finished tasks.', 'success')));
    };
    const erase = async () => {
        const ok = await ui.confirm({ title: 'Erase all Argus data?', message: 'Tasks, schedules, the activity log and the conversation with Argus are deleted for your account. This cannot be undone.', confirmText: 'Erase everything', variant: 'danger' });
        if (ok) ui.run(eraseAll(), 'Argus data erased.');
    };
    return (
        <>
            <Head title="Preferences" sub="How Argus talks, when it may interrupt, and which model it works with." />
            <div className="ag-cols">
                <div className="ag-stack">
                    <section className="ag-card ag-form">
                        <label htmlFor="ag-nm">Your name</label>
                        <input id="ag-nm" className="ag-input" type="text" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={saveName}
                            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                        <h3>Tone</h3>
                        <Seg label="Tone" value={prefs.voice || 'brief'} onChange={(voice) => set({ voice })} options={[['brief', 'Concise'], ['warm', 'Conversational']]} />
                        <div className="ag-sample"><ArgusMark size={28} /><p>{SAMPLE[prefs.voice] || SAMPLE.brief}</p></div>
                    </section>

                    <section className="ag-card ag-form">
                        <h3>Notifications</h3>
                        <Seg label="Notifications" value={prefs.ping || 'ask'} onChange={(ping) => set({ ping })}
                            options={[['ask', 'Approvals only'], ['done', 'Approvals and results'], ['all', 'Every step']]} />
                        <div className="ag-g2">
                            <div>
                                <label htmlFor="ag-qf">Quiet from</label>
                                <input id="ag-qf" className="ag-input" type="time" value={prefs.quietFrom || '22:00'} onChange={(e) => e.target.value && set({ quietFrom: e.target.value })} />
                            </div>
                            <div>
                                <label htmlFor="ag-qt">Quiet until</label>
                                <input id="ag-qt" className="ag-input" type="time" value={prefs.quietTo || '07:30'} onChange={(e) => e.target.value && set({ quietTo: e.target.value })} />
                            </div>
                        </div>
                        <p className="ag-soft ag-sm">Between {T12(prefs.quietFrom || '22:00')} and {T12(prefs.quietTo || '07:30')} tasks keep running, and approvals wait until morning.</p>
                    </section>

                    <section className="ag-card ag-form">
                        <h3>When a task gets blocked</h3>
                        <div className="ag-row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                            <span>Argus looks into its own blocked tasks</span>
                            <Toggle on={prefs.repair !== false} label="Argus looks into its own blocked tasks" onChange={(repair) => set({ repair })} />
                        </div>
                        <p className="ag-soft ag-sm">Argus works out why a step failed and what would get it going again: another try, a different route, or a question only you can answer.</p>
                        {prefs.repair !== false && (
                            <>
                                <Seg label="Fixes" value={prefs.repairAsk === false ? 'auto' : 'ask'} onChange={(v) => set({ repairAsk: v !== 'auto' })}
                                    options={[['ask', 'Suggest the fix and wait for me', 1], ['auto', 'Fix it without asking']]} />
                                <p className="ag-soft ag-sm">{prefs.repairAsk === false
                                    ? 'Argus applies its fix and runs the step again, up to two times per task, and tells you what it changed. Steps that need your approval still ask.'
                                    : 'The fix is shown on the blocked task with an Apply button. Nothing changes until you press it.'}</p>
                            </>
                        )}
                    </section>

                    <section className="ag-card ag-form">
                        <label htmlFor="ag-model">Model</label>
                        <select id="ag-model" className="ag-input" value={prefs.model || ''} onChange={(e) => set({ model: e.target.value })}>
                            <option value="">Automatic</option>
                            {(snap.models || []).map(m => <option key={m} value={m}>{m}</option>)}
                            {prefs.model && !(snap.models || []).includes(prefs.model) ? <option value={prefs.model}>{prefs.model} (not loaded)</option> : null}
                        </select>
                        <p className="ag-soft ag-sm">Automatic uses whichever loaded model is free.</p>
                        <h3>Colors</h3>
                        <Seg label="Colors" value={prefs.skin === 'argus' ? 'argus' : 'theme'} onChange={(skin) => set({ skin })} options={[['theme', 'Follow my theme'], ['argus', 'Argus teal']]} />
                    </section>
                </div>

                <aside className="ag-stack">
                    <section className="ag-card ag-form">
                        <h2>{since}</h2>
                        <dl className="ag-usage">
                            <div><dd>{Number(usage.jobs) || 0}</dd><dt>tasks</dt></div>
                            <div><dd>{Number(usage.steps) || 0}</dd><dt>steps</dt></div>
                            <div><dd>{span(usage.seconds)}</dd><dt>worked</dt></div>
                            <div><dd>{Number(usage.approvals) || 0}</dd><dt>approvals</dt></div>
                        </dl>
                    </section>
                    <section className="ag-card ag-form">
                        <h2>Your data</h2>
                        <p className="ag-soft ag-sm">Finished tasks can be cleared at any time. Erasing removes everything Argus holds for your account.</p>
                        <button type="button" className="ag-btn is-alt" onClick={clear}>Clear finished tasks</button>
                        <button type="button" className="ag-btn is-alt is-danger" onClick={erase}>Erase Argus data</button>
                    </section>
                </aside>
            </div>
        </>
    );
}
