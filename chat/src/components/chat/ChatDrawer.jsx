import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Folder, FolderOpen, FolderPlus, MoreHorizontal, Plus, Search, Settings, Star, Trash2, Workflow, X } from 'lucide-react';
import { AccountSheet, ChatSheet, FolderSheet } from './NavSheets';
import { useConfirm } from '../ConfirmDialog';
import { useChatStore } from '../../stores/useChatStore';
import { useOverlay } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';
import { AGES, chatTitle, groupChats, inOrder } from '../../utils/chatList';

/**
 * Phones: the chat list as a drawer. Search on top, then one scrolling list
 * (new chat, automations, new folder, favorites, folders, the rest by age),
 * account and settings at the bottom. Closed by the X, a tap beside it, a
 * swipe to the left, Escape and the back button.
 */
export default function ChatDrawer({
    conversations,
    loadState,
    onReload,
    activeConversationId,
    onSelectConversation,
    onNewConversation,
    onDeleteConversation,
    onRenameConversation,
    onToggleFavorite,
    isMobileOpen: open,
    onMobileClose: onClose,
    onOpenSettings,
    onLogout,
}) {
    const user = useChatStore(s => s.user);
    const folders = useChatStore(s => s.folders);
    const folderOf = useChatStore(s => s.conversationFolderMap);
    const setView = useChatStore(s => s.setView);
    const confirm = useConfirm();

    const [query, setQuery] = useState('');
    const [shut, setShut] = useState({});       // groups the user opened (false) or closed (true)
    const [sheet, setSheet] = useState(null);   // { kind: chat | folder | newFolder | account, id }
    // The content mounts on the first opening and then stays, so the search
    // text and the scroll position survive closing the drawer.
    const [used, setUsed] = useState(false);
    useEffect(() => { if (open) setUsed(true); }, [open]);

    const drawerRef = useRef(null);
    const scrimRef = useRef(null);
    useOverlay(open, onClose, drawerRef);
    const swipe = useSwipeShut(drawerRef, scrimRef, onClose);

    const { favorites, byFolder, byAge } = useMemo(
        () => groupChats(conversations, query, folders, folderOf),
        [conversations, query, folders, folderOf]
    );
    const searching = !!query.trim();
    const chats = Array.isArray(conversations) ? conversations : [];
    const known = chats.length > 0 || loadState === 'ready';
    const nothingFound = searching && !favorites.length && !Object.values(byAge).length
        && !Object.values(byFolder).some(list => list.length);

    // Stable, so a row re-renders only when its own chat changes.
    const act = useRef({});
    act.current = { onSelectConversation, onClose };
    const openChat = useRef((id) => { act.current.onSelectConversation(id); act.current.onClose(); }).current;
    const openChatSheet = useRef((id) => setSheet({ kind: 'chat', id })).current;

    const closeSheet = () => setSheet(null);
    const leaveTo = (go) => () => { onClose(); go(); };
    const rows = (list) => list.map(chat => (
        <ChatRow key={chat.id} chat={chat} active={chat.id === activeConversationId} onOpen={openChat} onMore={openChatSheet} />
    ));
    // Folders start closed, favorites open. A search opens whatever has a match.
    const isOpen = (key, start) => searching || !(shut[key] ?? !start);
    const toggle = (key, start) => () => setShut(prev => ({ ...prev, [key]: !(prev[key] ?? !start) }));

    const unnamed = (folders || []).filter(f => /^New folder( \d+)?$/i.test(f.name || ''));
    const clearUnnamed = async () => {
        const yes = await confirm({
            title: `Delete ${unnamed.length} unnamed folders?`,
            message: 'These are the folders still called “New folder”. Chats inside them stay in your list.',
            confirmText: 'Delete',
        });
        if (yes) unnamed.forEach(f => useChatStore.getState().deleteFolder(f.id));
    };

    const name = user?.username || user?.name || 'User';
    const sheetChat = sheet?.kind === 'chat' && chats.find(c => c.id === sheet.id);
    const sheetFolder = sheet?.kind === 'folder' && folders.find(f => f.id === sheet.id);

    return (
        <>
            <div className={`sb-layer${open ? ' is-open' : ''}`} {...swipe}>
                <div ref={scrimRef} className="sb-scrim" onClick={onClose} />
                <aside
                    ref={drawerRef}
                    className={`sb-drawer${searching ? ' is-searching' : ''}`}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Chats and folders"
                    aria-hidden={!open}
                >
                    {(open || used) && (
                        <>
                            <div className="sb-top">
                                <h2 className="sb-app">Model Chat</h2>
                                <button type="button" onClick={onClose} className="ctl sb-close" aria-label="Close menu">
                                    <X strokeWidth={2} />
                                </button>
                                <div className="sb-search" role="search">
                                    <Search strokeWidth={1.75} aria-hidden="true" />
                                    <input
                                        value={query}
                                        onChange={(e) => setQuery(e.target.value)}
                                        placeholder="Search chats"
                                        aria-label="Search chats"
                                        type="search"
                                        enterKeyHint="search"
                                        autoComplete="off"
                                    />
                                    {query && (
                                        <button type="button" onClick={() => setQuery('')} className="ctl ctl-icon-xs" aria-label="Clear search">
                                            <X strokeWidth={2} />
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="sb-list sidebar-scroll">
                                {/* Out of the way while searching: with the keyboard open
                                    only a few rows fit. */}
                                {!searching && (
                                    <div className="sb-nav">
                                        <button type="button" onClick={leaveTo(onNewConversation)} className="ctl sb-link sb-new">
                                            <Plus strokeWidth={2.25} />
                                            <span>New chat</span>
                                        </button>
                                        <button type="button" onClick={leaveTo(() => setView('automation'))} className="ctl sb-link">
                                            <Workflow strokeWidth={1.75} />
                                            <span>Automations</span>
                                        </button>
                                        <div className="sb-line">
                                            <button type="button" onClick={() => setSheet({ kind: 'newFolder' })} className="ctl sb-link">
                                                <FolderPlus strokeWidth={1.75} />
                                                <span>New folder</span>
                                            </button>
                                            {unnamed.length > 1 && (
                                                <button type="button" onClick={clearUnnamed} className="ctl ctl-chip ctl-danger" aria-label={`Delete ${unnamed.length} unnamed folders`}>
                                                    <Trash2 strokeWidth={1.75} />
                                                    <span>Clear {unnamed.length}</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {favorites.length > 0 && (
                                    <Group
                                        icon={Star}
                                        className="is-starred"
                                        label="Favorites"
                                        size={favorites.length}
                                        open={isOpen('favorites', true)}
                                        onToggle={toggle('favorites', true)}
                                    >
                                        {rows(favorites)}
                                    </Group>
                                )}
                                {inOrder(folders).filter(f => !searching || byFolder[f.id].length).map(f => (
                                    <Group
                                        key={f.id}
                                        icon={isOpen(f.id) ? FolderOpen : Folder}
                                        label={f.name}
                                        size={known ? byFolder[f.id].length : null}
                                        open={isOpen(f.id)}
                                        onToggle={toggle(f.id)}
                                        onMore={() => setSheet({ kind: 'folder', id: f.id })}
                                    >
                                        {rows(byFolder[f.id])}
                                    </Group>
                                ))}
                                {AGES.filter(age => byAge[age]).map(age => (
                                    <section key={age} aria-label={age}>
                                        <h3 className="sb-age">{age}</h3>
                                        {rows(byAge[age])}
                                    </section>
                                ))}

                                {nothingFound && <p className="sb-empty">No chats match “{query.trim()}”</p>}
                                {!chats.length && loadState === 'loading' && <LoadingRows />}
                                {!chats.length && loadState === 'ready' && <p className="sb-empty">Your chats will show up here.</p>}
                                {!chats.length && loadState === 'failed' && (
                                    <div className="sb-empty">
                                        <p>Your chats could not be loaded.</p>
                                        <button type="button" className="ctl ctl-chip" onClick={onReload}>Try again</button>
                                    </div>
                                )}
                            </div>

                            <div className="sb-foot">
                                <button type="button" onClick={() => setSheet({ kind: 'account' })} className="ctl sb-account" aria-label={`Account menu — ${name}`} aria-haspopup="dialog">
                                    <span className="sb-avatar" aria-hidden="true">{name.charAt(0).toUpperCase()}</span>
                                    <span className="sb-user">{name}</span>
                                </button>
                                <button type="button" onClick={leaveTo(onOpenSettings)} className="ctl ctl-icon-md" aria-label="Settings">
                                    <Settings strokeWidth={1.75} />
                                </button>
                            </div>
                        </>
                    )}
                </aside>
            </div>

            {/* Beside the layer, not inside it: a drag on a sheet must not
                also swipe the drawer. */}
            {sheetChat && (
                <ChatSheet chat={sheetChat} onClose={closeSheet} onToggleFavorite={onToggleFavorite} onRename={onRenameConversation} onDelete={onDeleteConversation} />
            )}
            {sheetFolder && <FolderSheet folder={sheetFolder} onClose={closeSheet} />}
            {sheet?.kind === 'newFolder' && <FolderSheet onClose={closeSheet} />}
            {sheet?.kind === 'account' && (
                <AccountSheet name={name} onClose={closeSheet} onOpenSettings={leaveTo(onOpenSettings)} onLogout={onLogout} />
            )}
        </>
    );
}

const ChatRow = React.memo(function ChatRow({ chat, active, onOpen, onMore }) {
    const title = chatTitle(chat);
    return (
        <div className={`sb-row${active ? ' is-active' : ''}`} onContextMenu={(e) => { e.preventDefault(); onMore(chat.id); }}>
            <button type="button" className="tap sb-open" onClick={() => onOpen(chat.id)} aria-current={active ? 'page' : undefined}>
                <span className="sb-row-title">{title}</span>
            </button>
            <button type="button" className="ctl sb-row-more" onClick={() => onMore(chat.id)} aria-label={`Actions for ${title}`} aria-haspopup="dialog">
                <MoreHorizontal strokeWidth={2} />
            </button>
        </div>
    );
});

/** `size` is null while the number of chats is not known. */
function Group({ icon: Icon, className = '', label, size, open, onToggle, onMore, children }) {
    return (
        <section className={`sb-group ${className}`} aria-label={label}>
            <div className="sb-line">
                <button type="button" className="ctl sb-link" onClick={onToggle} aria-expanded={open}>
                    <Icon strokeWidth={1.75} />
                    <span>{label}</span>
                    {size !== null && <span className="sb-size">{size}</span>}
                </button>
                {onMore && (
                    <button type="button" className="ctl sb-row-more" onClick={onMore} aria-label={`Actions for folder ${label}`} aria-haspopup="dialog">
                        <MoreHorizontal strokeWidth={2} />
                    </button>
                )}
            </div>
            {open && size !== null && <div className="sb-nest">{size ? children : <p>No chats in this folder yet</p>}</div>}
        </section>
    );
}

function LoadingRows() {
    return (
        <div className="sb-loading" role="status" aria-label="Loading your chats">
            {[72, 54, 83, 61, 46, 70].map(w => <div key={w} style={{ width: `${w}%` }} />)}
        </div>
    );
}

/** The drawer follows a finger that moves left and closes when it let go far enough, or fast. */
function useSwipeShut(drawer, scrim, onShut) {
    const drag = useRef(null);
    const move = (dx) => {
        drawer.current.style.transition = scrim.current.style.transition = dx ? 'none' : '';
        drawer.current.style.transform = dx ? `translateX(${dx}px)` : '';
        scrim.current.style.opacity = dx ? String(1 + dx / drag.current.width) : '';
    };
    const end = () => {
        const d = drag.current;
        drag.current = null;
        if (!d?.on) return;
        move(0);
        if (d.dx < -70 || (d.dx < -24 && Date.now() - d.t < 250)) onShut();
    };
    return {
        onTouchStart: (e) => { drag.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), dx: 0, on: false }; },
        onTouchMove: (e) => {
            const d = drag.current;
            if (!d) return;
            const dx = (e.touches[0].clientX - d.x) / pageZoom(), dy = (e.touches[0].clientY - d.y) / pageZoom();
            if (!d.on) {
                if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag.current = null; return; } // scrolling the list
                if (dx > -12) return;
                d.on = true;
                d.width = drawer.current.offsetWidth;
            }
            d.dx = Math.min(0, dx);
            move(d.dx);
        },
        onTouchEnd: end,
        onTouchCancel: end,
    };
}
