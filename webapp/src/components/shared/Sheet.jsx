import React, { useRef } from 'react';
import Drawer from '@mui/material/Drawer';
import { X } from 'lucide-react';
import { pageZoom } from '../../viewport';
import useBackClose from './useBackClose';

// Phone: bottom sheet on a dimmed page. Closed by the X, a tap beside it, a
// drag down, Escape or the Back button.
export default function Sheet({ open, onClose, title, foot, tall = false, children }) {
    const paper = useRef(null);
    const drag = useRef(null);
    useBackClose(open, onClose);

    const move = (y, ms) => {
        if (!paper.current) return;
        paper.current.style.transition = ms ? `transform ${ms}ms ease-out` : 'none';
        paper.current.style.transform = `translateY(${y}px)`;
    };
    const onStart = (e) => { drag.current = { y: e.touches[0].clientY, dy: 0 }; };
    const onMove = (e) => {
        if (!drag.current) return;
        drag.current.dy = Math.max(0, (e.touches[0].clientY - drag.current.y) / pageZoom());
        move(drag.current.dy, 0);
    };
    const onEnd = () => {
        const dy = drag.current?.dy || 0;
        drag.current = null;
        if (dy > 80) onClose();
        else if (dy) move(0, 160);
    };

    return (
        <Drawer
            anchor="bottom"
            open={open}
            onClose={onClose}
            PaperProps={{ ref: paper, className: tall ? 'msheet msheet--tall' : 'msheet', role: 'dialog', 'aria-modal': true, 'aria-label': title }}
        >
            <div className="msheet__head" onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={onEnd}>
                <h2 className="msheet__title">{title}</h2>
                <button type="button" className="mclose" aria-label="Close" onClick={onClose}><X size={16} strokeWidth={2} /></button>
            </div>
            <div className="msheet__body">{children}</div>
            {foot && <div className="msheet__foot">{foot}</div>}
        </Drawer>
    );
}

// One row of a sheet: icon, name, an optional second line, a tick when chosen.
export function SheetRow({ icon, label, note, active = false, danger = false, disabled = false, onClick }) {
    return (
        <button type="button" className="msheet__row" data-danger={danger || undefined} data-active={active || undefined} aria-current={active || undefined} disabled={disabled} onClick={onClick}>
            {icon}
            <span>{label}{note && <small>{note}</small>}</span>
        </button>
    );
}
