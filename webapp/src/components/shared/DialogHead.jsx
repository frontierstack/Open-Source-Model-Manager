import React from 'react';
import DialogTitle from '@mui/material/DialogTitle';
import Typography from '@mui/material/Typography';
import { X } from 'lucide-react';
import { usePhone } from './phone';

// Title of a dialog. On phones the dialog is the whole screen and this its bar,
// with a round button to leave it. `note` is a small second line for the
// desktop; the bar has no room for one.
export default function DialogHead({ onClose, disabled = false, note, children, ...rest }) {
    const phone = usePhone();
    if (!phone) {
        return (
            <DialogTitle {...rest}>
                {children}
                {note && <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 0.5 }}>{note}</Typography>}
            </DialogTitle>
        );
    }
    return (
        <DialogTitle {...rest}>
            <span className="mdlg__title">{children}</span>
            <button type="button" className="mclose" aria-label="Close" disabled={disabled} onClick={onClose}><X size={16} strokeWidth={2} /></button>
        </DialogTitle>
    );
}
