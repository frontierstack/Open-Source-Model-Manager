import React, { useLayoutEffect, useRef, useState } from 'react';
import { pageZoom } from '../../utils/viewport';

/**
 * A picture that fits its box. A tap enlarges it where the finger was (then it
 * scrolls in both directions), a second tap fits it again.
 */
export default function ZoomPicture({ src, alt, onEnlarge }) {
    const box = useRef(null);
    const img = useRef(null);
    const spot = useRef(null);            // where the tap was, as a share of the picture
    const [width, setWidth] = useState(0); // drawn width while enlarged, 0 = fitted

    const toggle = (e) => {
        e.stopPropagation();
        const r = img.current.getBoundingClientRect();
        const fitted = r.width / pageZoom();
        const next = width ? 0 : Math.round(Math.max(fitted * 2.5, Math.min(img.current.naturalWidth, fitted * 4)));
        spot.current = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
        setWidth(next);
        if (onEnlarge) onEnlarge(next > 0);
    };
    useLayoutEffect(() => {
        if (!width) return;
        const { x, y } = spot.current;
        box.current.scrollLeft = img.current.offsetWidth * x - box.current.clientWidth / 2;
        box.current.scrollTop = img.current.offsetHeight * y - box.current.clientHeight / 2;
    }, [width]);

    return (
        <div className={`zoom-pic${width ? ' is-big' : ''}`} ref={box}>
            <img ref={img} src={src} alt={alt || ''} onClick={toggle} style={width ? { width } : undefined} />
        </div>
    );
}
