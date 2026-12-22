import React, { useState } from 'react';
import CircularProgress from '@mui/material/CircularProgress';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { Copy, MoreVertical, Trash2 } from 'lucide-react';

// Phone: one downloaded model. The main action is a labelled button; deleting
// sits in the menu, away from it.
export default function LibraryRow({ name, state, facts, action, onCopy, onDelete, children }) {
    const [anchor, setAnchor] = useState(null);
    const pick = (fn) => () => { setAnchor(null); fn(); };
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
                <button type="button" className="lib__more" aria-label={`More actions for ${name}`} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => setAnchor(e.currentTarget)}>
                    <MoreVertical size={18} strokeWidth={1.75} />
                </button>
            </div>
            {children}
            <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
                {onCopy && <MenuItem onClick={pick(onCopy)}><Copy size={16} strokeWidth={1.75} style={{ marginRight: 12 }} />Run another copy</MenuItem>}
                <MenuItem onClick={pick(onDelete)} sx={{ color: 'error.main' }}><Trash2 size={16} strokeWidth={1.75} style={{ marginRight: 12 }} />Delete from disk</MenuItem>
            </Menu>
        </div>
    );
}
