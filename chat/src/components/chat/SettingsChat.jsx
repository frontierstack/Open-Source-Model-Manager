import React, { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import AnswerStyle from './AnswerStyle';
import { Section, Segmented, SwitchRow } from './SettingsParts';

// The same levels as the Effort button in the chat box.
const EFFORT = [
    { id: 'default', label: 'Default', help: 'The model\'s own setting.' },
    { id: 'off', label: 'Off', help: 'Answers straight away, without thinking first.' },
    { id: 'low', label: 'Low', help: 'Thinks briefly. Fast.' },
    { id: 'medium', label: 'Medium', help: 'Thinks for a while. A good balance.' },
    { id: 'high', label: 'High', help: 'Thinks at length. For hard questions.' },
    { id: 'xhigh', label: 'X-High', help: 'Thinks as long as the model can. Slowest. Models without this level use High.' },
];

const PROFILES = [
    { id: '', label: 'Server default' },
    { id: 'off', label: 'Direct', help: 'One model answers each message. Nothing runs in the background.' },
    { id: 'auto', label: 'Smart', help: 'Quick questions get a direct answer. Research and big files or pages get a team of agents.' },
    { id: 'always', label: 'Swarm', help: 'Every task with real work becomes a team: split across every free slot, findings shared live, identical reads fetched once.' },
];

const helpFor = (options, id) => (options.find((o) => o.id === id) || options[0]).help;

/** The same profiles as on the Models page of the admin app. There are no
 *  model picks: every request goes where it finishes soonest. */
function ModelProfile({ mode, onChange }) {
    const [serverMode, setServerMode] = useState('');
    useEffect(() => {
        let gone = false;
        fetch('/api/model-roles', { credentials: 'include' })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (!gone && d && d.roles) setServerMode(d.roles.mode || ''); })
            .catch(() => {});
        return () => { gone = true; };
    }, []);
    const named = PROFILES.find((p) => p.id && p.id === serverMode);
    return (
        <Section title="How should the models work?" help="Every message goes to the loaded model that will answer it soonest. The profile decides how much work is split between agents.">
            <Segmented label="How the models work" options={PROFILES} value={mode} onChange={onChange} cols={2} />
            <p className="set-help set-chosen">
                {mode ? helpFor(PROFILES, mode) : `Follows the server${named ? `, now ${named.label}` : ''}. It is set on the Models page.`}
            </p>
        </Section>
    );
}

/** The largest file that can be attached: one value for the whole server,
 *  which only administrators can change (others get a 403 and see the number). */
function UploadLimit() {
    const [saved, setSaved] = useState(null);
    const [draft, setDraft] = useState('');
    const [editable, setEditable] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let gone = false;
        const show = (mb, admin) => {
            if (gone) return;
            setEditable(admin);
            setSaved(mb);
            setDraft(String(mb));
        };
        (async () => {
            for (const [url, admin] of [['/api/system-settings', true], ['/api/system-settings/public', false]]) {
                try {
                    const r = await fetch(url, { credentials: 'include' });
                    if (r.ok) { show((await r.json()).uploadMaxMb, admin); return; }
                } catch (_) { /* try the next one */ }
            }
        })();
        return () => { gone = true; };
    }, []);

    const save = async () => {
        const mb = Math.round(Number(draft));
        if (!Number.isFinite(mb) || mb < 1 || mb > 1024) {
            setError('Enter a value between 1 and 1024 MB');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const r = await fetch('/api/system-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ uploadMaxMb: mb }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
            setSaved(d.uploadMaxMb);
            setDraft(String(d.uploadMaxMb));
        } catch (e) {
            setError(e.message || 'Could not be saved');
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className={`set-section set-row ${editable ? 'is-field' : ''}`} aria-labelledby="set-upload">
            <div className="set-row-text">
                <h3 className="set-title" id="set-upload">Max upload size</h3>
                <p className="set-help">Largest file that can be attached to a chat. {editable ? 'Applies to everyone on this server.' : 'Set by an administrator.'}</p>
                {error && <p className="set-error" role="alert">{error}</p>}
            </div>
            {editable ? (
                <div className="set-upload">
                    <input
                        type="number" inputMode="numeric" min={1} max={1024} value={draft} aria-label="Max upload size in MB"
                        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
                        className="set-input"
                    />
                    <span>MB</span>
                    {saved != null && String(saved) !== draft.trim() && (
                        <button type="button" onClick={save} disabled={saving} className="ui-btn ui-btn-soft">{saving ? 'Saving…' : 'Save'}</button>
                    )}
                </div>
            ) : (
                <span className="set-value">{saved != null ? `${saved} MB` : '—'}</span>
            )}
        </section>
    );
}

export default function SettingsChat({ settings, onUpdateSettings, prompts }) {
    const effort = settings.reasoningEffort || 'default';
    return (
        <>
            <Section title="System prompt" help="Who the model is and which rules it keeps. Write your own in the Prompts tab.">
                <div className="set-select-wrap">
                    <select
                        value={settings.selectedSystemPromptId || ''} aria-label="System prompt" className="set-select"
                        onChange={(e) => onUpdateSettings({ selectedSystemPromptId: e.target.value || null })}
                    >
                        <option value="">None (default behavior)</option>
                        {prompts.map((p) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}
                    </select>
                    <ChevronDown aria-hidden="true" />
                </div>
            </Section>

            <AnswerStyle temperature={settings.temperature} topP={settings.topP} lastStyle={settings.answerStyle} onChange={onUpdateSettings} />

            <Section title="Reasoning effort" help="How long the model thinks before it answers. Thinking helps with hard questions and takes time.">
                <Segmented label="Reasoning effort" options={EFFORT} value={effort} onChange={(v) => onUpdateSettings({ reasoningEffort: v })} cols={3} />
                <p className="set-help set-chosen">{helpFor(EFFORT, effort)}</p>
            </Section>

            {/* The other role fields are from older versions, when models could be picked by hand. */}
            <ModelProfile
                mode={typeof settings.roleMode === 'string' ? settings.roleMode : ''}
                onChange={(v) => onUpdateSettings({ roleMode: v, rolePrimaryModel: '', roleSecondaryModel: '', roleReview: '', roleCheckWorkers: false })}
            />

            <SwitchRow
                title="Live code preview" checked={!!settings.codePreviewEnabled} onChange={(v) => onUpdateSettings({ codePreviewEnabled: v })}
                help="Adds a Run button to Python and HTML code in answers. The code runs in a sealed box, apart from your computer and from this page."
            />
            <SwitchRow
                title="Core memory" checked={!settings.memoryDisabled} onChange={(v) => onUpdateSettings({ memoryDisabled: !v })}
                help="One living memory per kind of work, such as research, coding or data analysis. Every finished task improves it, and the next task of that kind starts from it. Manage it in the Memory tab of the main app. When off, nothing is recalled or recorded."
            />
            <UploadLimit />
        </>
    );
}
