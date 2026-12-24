import React, { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import Sheet, { SheetRow } from './shared/Sheet';

const SHORT_LABEL = { 1: 'Models', 7: 'Sandbox' };
// Used until the user has arranged the tabs themselves on a desktop; after
// that the first tabs of their own order are the ones in the bar.
const DEFAULT_PRIMARY = [0, 1, 3, 5, 10, 4];

// Phones and small tablets: bottom bar with the main tabs plus "More", a sheet
// holding the rest. On a phone on its side the bar is a rail on the left.
export default function MobileNav({ tabs, visibleOrder, activeId, slots, onSelect }) {
    const [moreOpen, setMoreOpen] = useState(false);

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
                            {tab.icon}
                            <span>{SHORT_LABEL[id] || tab.label}</span>
                        </button>
                    );
                })}
                <button type="button" className="mnav__item" data-active={inMore} aria-label="More" aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
                    <MoreHorizontal strokeWidth={1.75} />
                    <span>{inMore ? (SHORT_LABEL[activeId] || tabOf(activeId)?.label) : 'More'}</span>
                </button>
            </nav>
            <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="More">
                {rest.map((id) => {
                    const tab = tabOf(id);
                    return tab && <SheetRow key={id} icon={tab.icon} label={tab.label} active={id === activeId} onClick={() => { setMoreOpen(false); onSelect(id); }} />;
                })}
            </Sheet>
        </>
    );
}
