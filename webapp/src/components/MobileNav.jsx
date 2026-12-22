import React, { useState } from 'react';
import Drawer from '@mui/material/Drawer';
import { LogOut, MoreHorizontal } from 'lucide-react';
import useBackClose from './shared/useBackClose';

const SHORT_LABEL = { 1: 'Models', 7: 'Sandbox' };
// Used until the user has arranged the tabs themselves on a desktop; after
// that the first tabs of their own order are the ones in the bar.
const DEFAULT_PRIMARY = [0, 1, 3, 5, 10, 4];

// Phones and small tablets: bottom bar with the main tabs plus "More", a sheet
// holding the rest, the connection state and the account. In a short landscape
// view the bar becomes a rail on the left (see .mnav in index.css).
export default function MobileNav({ tabs, visibleOrder, activeId, slots, user, wsConnected, activeModels, onSelect, onLogout }) {
    const [moreOpen, setMoreOpen] = useState(false);
    useBackClose(moreOpen, () => setMoreOpen(false));

    let arranged = false;
    try { arranged = !!localStorage.getItem('tabOrder'); } catch (_) { /* storage off */ }
    const order = arranged
        ? visibleOrder
        : [...DEFAULT_PRIMARY.filter((id) => visibleOrder.includes(id)), ...visibleOrder.filter((id) => !DEFAULT_PRIMARY.includes(id))];
    const primary = order.slice(0, slots);
    const rest = visibleOrder.filter((id) => !primary.includes(id));
    const tabOf = (id) => tabs.find((t) => t.id === id);
    const inMore = rest.includes(activeId);

    return (
        <>
            <nav className="mnav" aria-label="Main">
                {primary.map((id) => {
                    const tab = tabOf(id);
                    if (!tab) return null;
                    const active = id === activeId;
                    return (
                        <button key={id} type="button" className="mnav__item" data-active={active} aria-current={active ? 'page' : undefined} onClick={() => onSelect(id)}>
                            <span className="mnav__icon">{tab.icon}</span>
                            <span className="mnav__label">{SHORT_LABEL[id] || tab.label}</span>
                        </button>
                    );
                })}
                <button type="button" className="mnav__item" data-active={inMore} aria-label="More" aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
                    <span className="mnav__icon"><MoreHorizontal size={18} strokeWidth={1.75} /></span>
                    <span className="mnav__label">{inMore ? (SHORT_LABEL[activeId] || tabOf(activeId)?.label) : 'More'}</span>
                </button>
            </nav>
            <Drawer anchor="bottom" open={moreOpen} onClose={() => setMoreOpen(false)} PaperProps={{ className: 'msheet', role: 'dialog', 'aria-label': 'More pages' }}>
                <div className="msheet__grip" aria-hidden="true" />
                <div className="mnav-more">
                    {rest.map((id) => {
                        const tab = tabOf(id);
                        if (!tab) return null;
                        return (
                            <button key={id} type="button" className="mnav-more__row" data-active={id === activeId} aria-current={id === activeId ? 'page' : undefined} onClick={() => { setMoreOpen(false); onSelect(id); }}>
                                <span className="mnav__icon">{tab.icon}</span>
                                <span>{tab.label}</span>
                            </button>
                        );
                    })}
                </div>
                <div className="mnav-more__foot">
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{user?.username || 'User'}</div>
                        <div className="mnav-more__state" data-ok={wsConnected}>
                            {wsConnected ? 'Connected' : 'Reconnecting…'}{activeModels ? ` · ${activeModels} model${activeModels === 1 ? '' : 's'} running` : ''}
                        </div>
                    </div>
                    <button type="button" className="mnav-more__out" onClick={onLogout}>
                        <LogOut size={16} strokeWidth={1.75} /> Sign out
                    </button>
                </div>
            </Drawer>
        </>
    );
}
