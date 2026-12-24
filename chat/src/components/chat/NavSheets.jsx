import React, { useEffect, useRef, useState } from 'react';
import { Check, Folder, FolderInput, FolderMinus, FolderPlus, LogOut, Pencil, Settings, Star, Trash2 } from 'lucide-react';
import Sheet from '../Sheet';
import { useConfirm } from '../ConfirmDialog';
import { useShowSnackbar } from '../Toast';
import { useChatStore } from '../../stores/useChatStore';
import { chatTitle, inOrder, startedText } from '../../utils/chatList';

/**
 * The bottom sheets of the toolbar and the chat list: what can be done with a
 * chat, a folder and the account. Render one while it is open; it always
 * starts at its first view. Names are typed in the sheet itself, which stays
 * above the keyboard, instead of in a narrow row of the list.
 */

function Item({ icon: Icon, label, note, danger, starred, chosen, onClick }) {
    return (
        <button
            type="button"
            className={`sheet-item${danger ? ' is-danger' : ''}${starred ? ' is-starred' : ''}${chosen ? ' is-active' : ''}`}
            aria-current={chosen ? 'true' : undefined}
            onClick={onClick}
        >
            <Icon strokeWidth={1.75} fill={starred ? 'currentColor' : 'none'} />
            <span>{label}</span>
            {note && <span className="sheet-note">{note}</span>}
            {chosen && <Check strokeWidth={2.25} />}
        </button>
    );
}

function NameForm({ name = '', label, action, onSave, onCancel }) {
    const [text, setText] = useState(name);
    const ref = useRef(null);
    // Typing replaces the old name; a long one shows its start.
    useEffect(() => { ref.current.setSelectionRange(0, name.length, 'backward'); ref.current.scrollLeft = 0; }, []);
    const save = (e) => {
        e.preventDefault();
        if (text.trim()) onSave(text.trim());
    };
    return (
        <form className="sheet-form" onSubmit={save}>
            <input
                ref={ref}
                className="sheet-field"
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-label={label}
                placeholder={label}
                autoComplete="off"
                enterKeyHint="done"
                autoFocus
            />
            <div className="sheet-actions">
                <button type="button" className="ui-btn ui-btn-secondary" onClick={onCancel}>Cancel</button>
                <button type="submit" className="ui-btn ui-btn-primary" disabled={!text.trim()}>{action}</button>
            </div>
        </form>
    );
}

const count = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const short = (n) => (n < 1000 ? String(n) : n < 999500 ? `${+(n / 1000).toFixed(n < 99500 ? 1 : 0)}k` : `${+(n / 1e6).toFixed(1)}M`);

/** When it started, how long it is and how much of the model's window it fills. */
function ChatFacts({ chat, stats }) {
    const messages = stats?.messages ?? chat.messageCount;
    const { tokens = 0, maxTokens = 0 } = stats || {};
    const full = maxTokens ? Math.min(100, (tokens / maxTokens) * 100) : 0;
    const facts = [
        startedText(chat.createdAt),
        messages != null && count(messages, 'message'),
        tokens > 0 && (maxTokens ? `${short(tokens)} of ${short(maxTokens)} tokens` : `${short(tokens)} tokens`),
    ].filter(Boolean);
    return (
        <>
            <p className="sheet-facts">{facts.map(f => <span key={f}>{f}</span>)}</p>
            {full > 70 && (
                <div className={`sheet-meter${full > 90 ? ' is-full' : ''}`} role="img" aria-label={`${Math.round(full)}% of the model's window is used`}>
                    <div style={{ width: `${full}%` }} />
                </div>
            )}
        </>
    );
}

/**
 * A chat: opened by its title in the toolbar and by the "more" button of its
 * row. `announce`: say what was done, because the toolbar does not show it.
 */
export function ChatSheet({ chat, stats, announce, onClose, onToggleFavorite, onRename, onDelete }) {
    const [view, setView] = useState('menu'); // menu | rename | move | newFolder
    const folders = useChatStore(s => s.folders);
    const folderId = useChatStore(s => s.conversationFolderMap?.[chat.id]);
    const { createFolder, setConversationFolder } = useChatStore.getState();
    const confirm = useConfirm();
    const notice = useShowSnackbar();
    const folder = folders.find(f => f.id === folderId);
    const title = chatTitle(chat);

    // Saves on the server; the list only changes when that worked.
    const save = async (change, saved, done) => {
        onClose();
        await change();
        const now = useChatStore.getState().conversations.find(c => c.id === chat.id);
        if (!now || !saved(now)) notice('That could not be saved. Please try again.', 'error');
        else if (announce && done) notice(done);
    };
    const toggleFavorite = () => save(
        () => onToggleFavorite(chat.id),
        (now) => !!now.favorite !== !!chat.favorite,
        chat.favorite ? 'Removed from favorites' : 'Added to favorites',
    );
    const rename = (name) => save(() => onRename(chat.id, name), (now) => now.title === name);
    const moveTo = (target) => {
        onClose();
        setConversationFolder(chat.id, target ? target.id : null);
        if (announce) notice(target ? `Moved to ${target.name}` : `Removed from ${folder.name}`);
    };
    const remove = async () => {
        onClose();
        const yes = await confirm({
            title: 'Delete this chat?',
            message: `“${title}” and all its messages will be deleted. This cannot be undone.`,
            confirmText: 'Delete',
        });
        if (yes) onDelete(chat.id);
    };

    return (
        <Sheet open onClose={onClose} title={{ rename: 'Rename chat', move: 'Move to folder', newFolder: 'New folder' }[view] || title}>
            <div className="nav-sheet">
                {view === 'menu' && (
                    <>
                        <ChatFacts chat={chat} stats={stats} />
                        <div className="sheet-items">
                            <Item
                                icon={Star}
                                starred={chat.favorite}
                                label={chat.favorite ? 'Remove from favorites' : 'Add to favorites'}
                                onClick={toggleFavorite}
                            />
                            <Item icon={Pencil} label="Rename" onClick={() => setView('rename')} />
                            <Item icon={FolderInput} label="Move to folder" note={folder?.name} onClick={() => setView('move')} />
                            <Item icon={Trash2} label="Delete" danger onClick={remove} />
                        </div>
                    </>
                )}
                {view === 'rename' && (
                    <NameForm name={title} label="Chat title" action="Save" onCancel={onClose} onSave={rename} />
                )}
                {view === 'move' && (
                    <div className="sheet-items">
                        <Item icon={FolderPlus} label="New folder" onClick={() => setView('newFolder')} />
                        {inOrder(folders).map(f => (
                            <Item key={f.id} icon={Folder} label={f.name} chosen={f.id === folderId} onClick={() => moveTo(f)} />
                        ))}
                        {folder && <Item icon={FolderMinus} label="No folder" onClick={() => moveTo(null)} />}
                    </div>
                )}
                {view === 'newFolder' && (
                    <NameForm label="Folder name" action="Create" onCancel={() => setView('move')} onSave={(name) => moveTo(createFolder(name))} />
                )}
            </div>
        </Sheet>
    );
}

/** A folder of the chat list, or a new one when `folder` is not given. */
export function FolderSheet({ folder, onClose }) {
    const [view, setView] = useState(folder ? 'menu' : 'new');
    const chats = useChatStore(s => (folder ? s.conversations.filter(c => s.conversationFolderMap?.[c.id] === folder.id).length : 0));
    const { createFolder, renameFolder, deleteFolder } = useChatStore.getState();
    const confirm = useConfirm();
    const remove = async () => {
        onClose();
        const yes = await confirm({
            title: 'Delete this folder?',
            message: `“${folder.name}” will be deleted.${chats ? ` ${chats === 1 ? 'Its chat stays' : 'Its chats stay'} in your list.` : ''}`,
            confirmText: 'Delete',
        });
        if (yes) deleteFolder(folder.id);
    };
    return (
        <Sheet open onClose={onClose} title={{ new: 'New folder', rename: 'Rename folder' }[view] || folder.name}>
            <div className="nav-sheet">
                {view === 'menu' && (
                    <>
                        <p className="sheet-facts"><span>{count(chats, 'chat')}</span></p>
                        <div className="sheet-items">
                            <Item icon={Pencil} label="Rename" onClick={() => setView('rename')} />
                            <Item icon={Trash2} label="Delete" danger onClick={remove} />
                        </div>
                    </>
                )}
                {view === 'rename' && (
                    <NameForm name={folder.name} label="Folder name" action="Save" onCancel={onClose} onSave={(name) => { onClose(); renameFolder(folder.id, name); }} />
                )}
                {view === 'new' && (
                    <NameForm label="Folder name" action="Create" onCancel={onClose} onSave={(name) => { onClose(); createFolder(name); }} />
                )}
            </div>
        </Sheet>
    );
}

export function AccountSheet({ name, onClose, onOpenSettings, onLogout }) {
    const chats = useChatStore(s => s.conversations.length);
    return (
        <Sheet open onClose={onClose} title={name}>
            <div className="nav-sheet">
                <p className="sheet-facts"><span>Signed in</span><span>{count(chats, 'chat')}</span></p>
                <div className="sheet-items">
                    <Item icon={Settings} label="Settings" onClick={() => { onClose(); onOpenSettings(); }} />
                    <Item icon={LogOut} label="Sign out" danger onClick={() => { onClose(); onLogout(); }} />
                </div>
            </div>
        </Sheet>
    );
}
