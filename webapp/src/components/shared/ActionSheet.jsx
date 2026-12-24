import React from 'react';
import Sheet, { SheetRow } from './Sheet';

// Phone: what can be done with one list row, as named actions in a sheet.
// `actions`: [{ icon, label, note, onClick, danger, disabled }]; the sheet
// closes first.
export default function ActionSheet({ open, title, onClose, actions = [], children }) {
    return (
        <Sheet open={open} onClose={onClose} title={title}>
            {children}
            {actions.filter(Boolean).map(({ icon: Icon, label, note, onClick, danger, disabled }) => (
                <SheetRow
                    key={label}
                    icon={<Icon strokeWidth={1.75} aria-hidden="true" />}
                    label={label}
                    note={note}
                    danger={danger}
                    disabled={disabled}
                    onClick={() => { onClose(); onClick(); }}
                />
            ))}
        </Sheet>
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
