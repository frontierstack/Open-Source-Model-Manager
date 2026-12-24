import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ExternalLink } from 'lucide-react';
import ZoomPicture from './ZoomPicture';
import { useOverlay, usePhone } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';

const CLOSE_AT = 90; // px a picture is pulled down before letting go closes it
const pinched = () => !!window.visualViewport && window.visualViewport.scale * pageZoom() > 1.05;

/**
 * Full-size picture over the chat. Pictures are shown with <img>, so a script
 * inside an SVG never runs (the browser treats an <img> SVG as a static
 * picture). On a phone a tap enlarges it; a tap beside it or a swipe down closes it.
 */
export default function ImageLightbox({ src, alt, onClose }) {
    const ref = useRef(null);
    const pull = useRef(null);
    const phone = usePhone();
    const [enlarged, setEnlarged] = useState(false);
    useOverlay(!!src, onClose, ref);
    if (!src) return null;

    const move = (px) => {
        ref.current.style.setProperty('--pull', `${px}px`);
        ref.current.style.setProperty('--fade', String(Math.min(0.6, px / 400)));
    };
    const swipe = phone && !enlarged && {
        onTouchStart: (e) => { pull.current = e.touches.length === 1 && !pinched() ? { y: e.touches[0].clientY, by: 0 } : null; },
        onTouchMove: (e) => {
            if (!pull.current) return;
            if (e.touches.length > 1) { pull.current = null; move(0); return; }
            pull.current.by = Math.max(0, e.touches[0].clientY - pull.current.y) / pageZoom();
            move(pull.current.by);
        },
        onTouchEnd: () => {
            const by = pull.current ? pull.current.by : 0;
            pull.current = null;
            if (by > CLOSE_AT) onClose(); else move(0);
        },
    };
    return createPortal(
        <div ref={ref} className="img-lightbox" role="dialog" aria-modal="true" aria-label={alt || 'Picture'} onClick={onClose} {...swipe}>
            <div className="img-lightbox-bar" onClick={e => e.stopPropagation()}>
                <span className="img-lightbox-title">{alt || ''}</span>
                <a href={src} target="_blank" rel="noopener noreferrer" className="ui-icon-btn" title="Open in a new tab" aria-label="Open in a new tab">
                    <ExternalLink strokeWidth={2} />
                </a>
                <button type="button" className="ui-icon-btn" onClick={onClose} title="Close" aria-label="Close">
                    <X strokeWidth={2} />
                </button>
            </div>
            {phone
                ? <ZoomPicture src={src} alt={alt} onEnlarge={setEnlarged} />
                : <img src={src} alt={alt || ''} className="img-lightbox-img" onClick={e => e.stopPropagation()} />}
        </div>,
        document.body,
    );
}
