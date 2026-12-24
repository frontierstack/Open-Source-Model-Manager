import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useOverlay } from '../utils/overlay';
import { pageZoom } from '../utils/viewport';

/**
 * Bottom sheet for phones: dimmed page, title, 48px rows, closed by the scrim,
 * the X, a drag down, Escape or the back button. Portalled to <body> so no
 * scroll box or stacking context can clip it.
 */
export default function Sheet({ open, onClose, title, children }) {
    const ref = useRef(null);
    const drag = useRef(null);
    useOverlay(open, onClose, ref);
    if (!open) return null;

    const onStart = (e) => { drag.current = { y: e.touches[0].clientY, dy: 0 }; };
    const onMove = (e) => {
        if (!drag.current || !ref.current) return;
        const dy = Math.max(0, e.touches[0].clientY - drag.current.y) / pageZoom();
        drag.current.dy = dy;
        ref.current.style.transform = `translateY(${dy}px)`;
    };
    const onEnd = () => {
        const dy = drag.current ? drag.current.dy : 0;
        drag.current = null;
        if (dy > 80) onClose();
        else if (ref.current) ref.current.style.transform = '';
    };

    return createPortal(
        <div className="sheet-root" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-scrim" onClick={onClose} />
            <div className="sheet" ref={ref} role="dialog" aria-modal="true" aria-label={title}>
                <div className="sheet-head" onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={onEnd}>
                    <span className="sheet-title">{title}</span>
                    <button type="button" className="ctl ctl-icon-md" onClick={onClose} aria-label="Close"><X strokeWidth={2} /></button>
                </div>
                <div className="sheet-body">{children}</div>
            </div>
        </div>,
        document.body,
    );
}
