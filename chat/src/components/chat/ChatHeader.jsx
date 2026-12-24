import React, { useState, useRef, useEffect } from 'react';
import { usePhone } from '../../utils/overlay';
import { chatTitle } from '../../utils/chatList';
import { ChatSheet } from './NavSheets';
import {
    ChevronDown,
    Settings,
    LogOut,
    PanelLeft,
    Eye,
    Layers,
    Menu,
    PenSquare,
} from 'lucide-react';

/** The bar above the conversation. */
export default function ChatHeader(props) {
    return usePhone() ? <PhoneToolbar {...props} /> : <DesktopToolbar {...props} />;
}

/**
 * Phones: menu, title, artifacts, new chat. The title opens a sheet with the
 * facts and actions of this chat; settings and account are at the bottom of
 * the drawer.
 *
 * `chat` is null while no chat is open, undefined while the list still loads.
 */
function PhoneToolbar({
    chat,
    isEmpty,
    getChatStats,
    onOpenMobileSidebar,
    artifactCount,
    artifactsOpen,
    onToggleArtifacts,
    onNewConversation,
    onToggleFavorite,
    onRenameConversation,
    onDeleteConversation,
}) {
    const [sheetOpen, setSheetOpen] = useState(false);
    const title = chat === undefined ? '' : chatTitle(chat);

    return (
        <header className="app-toolbar">
            <button type="button" onClick={onOpenMobileSidebar} className="ctl ctl-icon-md" aria-label="Open sidebar">
                <Menu strokeWidth={1.75} />
            </button>
            <h1 className="bar-title">
                {chat && !isEmpty ? (
                    <button
                        type="button"
                        className="ctl bar-title-btn"
                        onClick={() => setSheetOpen(true)}
                        aria-label={`Chat details — ${title}`}
                        aria-haspopup="dialog"
                    >
                        <span>{title}</span>
                        <ChevronDown strokeWidth={2} />
                    </button>
                ) : <span>{title}</span>}
            </h1>
            {artifactCount > 0 && (
                <button
                    type="button"
                    onClick={onToggleArtifacts}
                    className="ctl bar-artifacts"
                    aria-pressed={!!artifactsOpen}
                    aria-label="Toggle artifacts panel"
                >
                    <Layers strokeWidth={1.75} />
                    <span>{artifactCount}</span>
                </button>
            )}
            {!isEmpty && (
                <button type="button" onClick={onNewConversation} className="ctl ctl-icon-md" aria-label="New chat">
                    <PenSquare strokeWidth={1.75} />
                </button>
            )}
            {sheetOpen && chat && (
                <ChatSheet
                    chat={chat}
                    stats={getChatStats()}
                    announce
                    onClose={() => setSheetOpen(false)}
                    onToggleFavorite={onToggleFavorite}
                    onRename={onRenameConversation}
                    onDelete={onDeleteConversation}
                />
            )}
        </header>
    );
}

/** Desktop and tablets. Sizes and states come from the `.ctl` family (index.css). */
function DesktopToolbar({
    onSettingsClick,
    user,
    onLogout,
    sidebarCollapsed,
    onOpenSidebar,
    breadcrumb,
    artifactsOpen,
    onToggleArtifacts,
}) {
    const [userDropdownOpen, setUserDropdownOpen] = useState(false);
    const userDropdownRef = useRef(null);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (userDropdownRef.current && !userDropdownRef.current.contains(event.target)) {
                setUserDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        if (!userDropdownOpen) return;
        const onKey = (e) => { if (e.key === 'Escape') setUserDropdownOpen(false); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [userDropdownOpen]);

    const displayName = user?.username || user?.name || 'User';
    const userInitial = displayName.charAt(0).toUpperCase();

    return (
        <header className="app-toolbar">
            {/* Left: sidebar toggle + breadcrumb */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, flex: 1, overflow: 'hidden' }}>
                {/* Show-sidebar button when collapsed */}
                {sidebarCollapsed && onOpenSidebar && (
                    <span className="inline-flex">
                        <button
                            type="button"
                            onClick={onOpenSidebar}
                            className="ctl ctl-icon-md"
                            aria-label="Show sidebar"
                            title="Show sidebar"
                        >
                            <PanelLeft strokeWidth={1.75} />
                        </button>
                    </span>
                )}

                {/* Breadcrumb */}
                {breadcrumb && breadcrumb.length > 0 && (
                    <nav className="app-toolbar-crumbs" aria-label="Breadcrumb">
                        {breadcrumb.map((item, i) => (
                            <React.Fragment key={i}>
                                <span
                                    className="breadcrumb-item"
                                    aria-current={i === breadcrumb.length - 1 ? 'page' : undefined}
                                >
                                    {item}
                                </span>
                                {i < breadcrumb.length - 1 && <span className="breadcrumb-spacer" aria-hidden="true">/</span>}
                            </React.Fragment>
                        ))}
                    </nav>
                )}
            </div>

            {/* Right: artifacts toggle + settings + user */}
            <div className="app-toolbar-right">
                {onToggleArtifacts && (
                    <button
                        type="button"
                        onClick={onToggleArtifacts}
                        className={`ctl ctl-chip${artifactsOpen ? ' is-active' : ''}`}
                        aria-pressed={!!artifactsOpen}
                        aria-label="Toggle artifacts panel"
                        title="Toggle artifacts panel"
                    >
                        <Eye strokeWidth={1.75} />
                        <span>Artifacts</span>
                    </button>
                )}

                <button
                    type="button"
                    onClick={onSettingsClick}
                    className="ctl ctl-icon-md"
                    aria-label="Settings"
                    title="Settings"
                >
                    <Settings strokeWidth={1.75} />
                </button>

                <div style={{ position: 'relative' }} ref={userDropdownRef}>
                    <button
                        type="button"
                        onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                        className="ctl app-toolbar-user"
                        aria-label={`Account menu — ${displayName}`}
                        aria-haspopup="menu"
                        aria-expanded={userDropdownOpen}
                        title={displayName}
                    >
                        <span className="app-avatar" aria-hidden="true">{userInitial}</span>
                        <ChevronDown className="app-chev" strokeWidth={2} />
                    </button>

                    {userDropdownOpen && (
                        <div className="ctl-pop app-toolbar-menu" role="menu">
                            <div className="app-toolbar-menu-head">
                                <p>{displayName}</p>
                                <span>Signed in</span>
                            </div>
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => { setUserDropdownOpen(false); onLogout(); }}
                                className="ctl-pop-item is-danger"
                            >
                                <LogOut strokeWidth={1.75} />
                                Sign out
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </header>
    );
}
