import React, { useState } from 'react';
import CircularProgress from '@mui/material/CircularProgress';
import { Copy, MoreVertical, Trash2 } from 'lucide-react';
import ActionSheet from './shared/ActionSheet';

// Phone: one downloaded model. The main action is a labelled button; deleting
// sits in the sheet, away from it.
export default function LibraryRow({ name, state, facts, action, onCopy, onDelete, children }) {
    const [open, setOpen] = useState(false);
    return (
        <div className="lib__row">
            <div className="lib__main">
                <div className="lib__text">
                    <div className="lib__name">{name}</div>
                    <div className="lib__facts">
                        {state && <span className="lib__state" data-tone={state[1]}>{state[0]}</span>}
                        {facts.map((f) => <span key={f}>{f}</span>)}
                    </div>
                </div>
                {action && (
                    <button type="button" className="lib__go" disabled={action.busy} aria-label={`${action.label} ${name}`} onClick={action.run}>
                        {action.busy ? <CircularProgress size={16} color="inherit" /> : action.label}
                    </button>
                )}
                <button type="button" className="lib__more" aria-label={`More actions for ${name}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
                    <MoreVertical size={18} strokeWidth={1.75} />
                </button>
            </div>
            {children}
            <ActionSheet
                open={open}
                title={name}
                onClose={() => setOpen(false)}
                actions={[
                    onCopy && { icon: Copy, label: 'Run another copy', note: 'On another GPU, with its own settings', onClick: onCopy },
                    { icon: Trash2, label: 'Delete from disk', danger: true, onClick: onDelete },
                ]}
            />
        </div>
    );
}
