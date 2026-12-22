import React from 'react';
import Drawer from '@mui/material/Drawer';
import useBackClose from './useBackClose';

// Phone: what can be done with one list row, as named actions in a sheet.
// `actions`: [{ icon, label, onClick, danger }]; the sheet closes first.
export default function ActionSheet({ open, title, onClose, actions = [], children }) {
    useBackClose(open, onClose);
    return (
        <Drawer anchor="bottom" open={open} onClose={onClose} PaperProps={{ className: 'msheet', role: 'dialog', 'aria-label': title }}>
            <div className="msheet__grip" aria-hidden="true" />
            <h2 className="msheet__title">{title}</h2>
            <div className="msheet__body">
                {children}
                <div className="msheet-actions">
                    {actions.filter(Boolean).map(({ icon: Icon, label, onClick, danger }) => (
                        <button key={label} type="button" data-danger={danger || undefined} onClick={() => { onClose(); onClick(); }}>
                            <Icon size={18} strokeWidth={1.75} aria-hidden="true" /> {label}
                        </button>
                    ))}
                </div>
            </div>
        </Drawer>
    );
}

// The row that opened the sheet; its content stays while the sheet slides out.
export function useSheetItem() {
    const [item, setItem] = React.useState(null);
    const [open, setOpen] = React.useState(false);
    return {
        item,
        open,
        show: (next) => { setItem(next); setOpen(true); },
        close: () => setOpen(false),
    };
}
