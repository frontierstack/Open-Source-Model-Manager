import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, ExternalLink } from 'lucide-react';
import { useOverlay } from '../../utils/overlay';

// Full-size picture over the chat. Pictures are shown with <img>, so a
// script inside an SVG never runs (the browser treats an <img> SVG as a
// static picture).
export default function ImageLightbox({ src, alt, onClose }) {
    const ref = useRef(null);
    useOverlay(!!src, onClose, ref);
    if (!src) return null;
    return createPortal(
        <div ref={ref} className="img-lightbox" role="dialog" aria-modal="true" aria-label={alt || 'Picture'} onClick={onClose}>
            <div className="img-lightbox-bar" onClick={e => e.stopPropagation()}>
                <span className="img-lightbox-title">{alt || ''}</span>
                <a href={src} target="_blank" rel="noopener noreferrer" className="ui-icon-btn" title="Open in a new tab" aria-label="Open in a new tab">
                    <ExternalLink strokeWidth={2} />
                </a>
                <button type="button" className="ui-icon-btn" onClick={onClose} title="Close" aria-label="Close">
                    <X strokeWidth={2} />
                </button>
            </div>
            <img src={src} alt={alt || ''} className="img-lightbox-img" onClick={e => e.stopPropagation()} />
        </div>,
        document.body,
    );
}
