import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, MessageSquare, Palette, Settings, X } from 'lucide-react';
import { useConfirm } from '../ConfirmDialog';
import { useOverlay } from '../../utils/overlay';
import SettingsChat from './SettingsChat';
import PromptsTab from './PromptsTab';
import SettingsLook from './SettingsLook';
import ConnectionsTab from './ConnectionsTab';

const TABS = [
    { id: 'chat', label: 'Chat', icon: Settings },
    { id: 'prompts', label: 'Prompts', icon: MessageSquare },
    { id: 'look', label: 'Look', icon: Palette },
    { id: 'connections', label: 'Connections', short: 'Keys', icon: KeyRound },
];

/**
 * Settings: how the model answers (Chat), who it is (Prompts) and what the
 * chat looks like (Look). A dialog on a computer, a whole page on a phone.
 */
export default function ChatSettings({
    open,
    onClose,
    settings,
    onUpdateSettings,
    systemPrompts,
    onSaveSystemPrompt,
    onDeleteSystemPrompt,
    theme,
    onThemeChange,
}) {
    const [tab, setTab] = useState('chat');
    const confirm = useConfirm();
    const dlgRef = useRef(null);
    const bodyRef = useRef(null);
    // Unsaved text in the prompt editor: closing the dialog or changing tab
    // used to throw it away without a word.
    const promptDirtyRef = useRef(false);
    const leavePrompt = async (then) => {
        if (promptDirtyRef.current && !(await confirm({
            title: 'Discard changes?',
            message: 'What you are editing has unsaved changes.',
            confirmText: 'Discard',
            cancelText: 'Keep editing',
            variant: 'warning',
        }))) return;
        promptDirtyRef.current = false;
        then();
    };
    const requestClose = () => leavePrompt(onClose);
    useOverlay(open, requestClose, dlgRef);

    // A keyboard on the screen takes half of the page away: keep the field
    // that is being typed in visible.
    useEffect(() => {
        const body = bodyRef.current;
        if (!open || !body || !window.ResizeObserver) return undefined;
        let height = body.clientHeight;
        const ro = new ResizeObserver(() => {
            const field = document.activeElement;
            if (body.clientHeight < height && body.contains(field) && field.matches('input, textarea')) field.scrollIntoView({ block: 'nearest' });
            height = body.clientHeight;
        });
        ro.observe(body);
        return () => ro.disconnect();
    }, [open, tab]);

    if (!open) return null;

    const prompts = Array.isArray(systemPrompts) ? systemPrompts : [];

    const goTo = (id) => { if (id !== tab) leavePrompt(() => setTab(id)); };
    const onTabKey = (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const next = TABS[(TABS.findIndex((t) => t.id === tab) + step + TABS.length) % TABS.length];
        e.currentTarget.querySelector(`#set-tab-${next.id}`).focus();
        goTo(next.id);
    };

    const deletePrompt = async (id) => {
        const confirmed = await confirm({
            title: 'Delete system prompt',
            message: 'Are you sure you want to delete this system prompt? This action cannot be undone.',
            confirmText: 'Delete',
            cancelText: 'Cancel',
            variant: 'danger',
        });
        if (!confirmed) return;
        await onDeleteSystemPrompt?.(id);
        if (settings.selectedSystemPromptId === id) onUpdateSettings({ selectedSystemPromptId: null });
    };

    return (
        <>
            <div className="dlg-backdrop z-40" onClick={requestClose} />
            <div ref={dlgRef} role="dialog" aria-modal="true" aria-labelledby="chat-settings-title" className="dlg set-dlg animate-fade-in">
                <div className="set-head">
                    <h2 id="chat-settings-title">Settings</h2>
                    <button type="button" onClick={requestClose} className="set-close tap" aria-label="Close settings"><X strokeWidth={2} /></button>
                    <div className="set-tabs" role="tablist" aria-label="Settings sections" onKeyDown={onTabKey}>
                        {TABS.map(({ id, label, short, icon: Icon }) => (
                            <button
                                key={id} id={`set-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls="set-panel"
                                tabIndex={tab === id ? 0 : -1} onClick={() => goTo(id)} className={`set-tab tap ${tab === id ? 'is-active' : ''}`}
                            >
                                <Icon strokeWidth={1.75} /><span className={short ? 'set-tab-long' : undefined}>{label}</span>{short && <span className="set-tab-short">{short}</span>}
                            </button>
                        ))}
                    </div>
                </div>

                {/* The key starts every tab at its top. */}
                <div key={tab} ref={bodyRef} id="set-panel" role="tabpanel" aria-labelledby={`set-tab-${tab}`} className={`set-body is-${tab}`}>
                    {tab === 'chat' && <SettingsChat settings={settings} onUpdateSettings={onUpdateSettings} prompts={prompts} />}
                    {tab === 'prompts' && (
                        <PromptsTab
                            prompts={prompts}
                            selectedId={settings.selectedSystemPromptId}
                            onSelect={(id) => onUpdateSettings({ selectedSystemPromptId: id })}
                            onSave={(data) => onSaveSystemPrompt?.(data)}
                            onDelete={deletePrompt}
                            dirtyRef={promptDirtyRef}
                            confirmLeave={leavePrompt}
                        />
                    )}
                    {tab === 'look' && <SettingsLook settings={settings} onUpdateSettings={onUpdateSettings} theme={theme} onThemeChange={onThemeChange} />}
                    {tab === 'connections' && <ConnectionsTab dirtyRef={promptDirtyRef} confirmLeave={leavePrompt} />}
                </div>
            </div>
        </>
    );
}
