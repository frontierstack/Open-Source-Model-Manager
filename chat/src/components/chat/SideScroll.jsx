import React, { useImperativeHandle, useLayoutEffect, useRef } from 'react';

/**
 * A box that scrolls sideways on its own (wide code, tables, step lists).
 * `data-more` says on which side something is still hidden: "start", "end" or
 * "both". Phones fade that edge (styles/blocks.css). It is written to the
 * element and not kept in state, so a moving finger renders nothing again.
 * The one child must be as wide as its content: its size is what is watched.
 */
export default React.forwardRef(function SideScroll({ as: Tag = 'div', children, ...rest }, outerRef) {
    const ref = useRef(null);
    useImperativeHandle(outerRef, () => ref.current, []);
    useLayoutEffect(() => {
        const el = ref.current;
        const update = () => {
            const hidden = el.scrollWidth - el.clientWidth;
            const at = Math.abs(el.scrollLeft);
            const start = hidden > 1 && at > 1;
            const end = hidden > 1 && at < hidden - 1;
            const more = start && end ? 'both' : start ? 'start' : end ? 'end' : '';
            if (el.dataset.more !== more) el.dataset.more = more;
        };
        update();
        el.addEventListener('scroll', update, { passive: true });
        const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
        if (watch) {
            watch.observe(el);
            if (el.firstElementChild) watch.observe(el.firstElementChild);
        }
        return () => {
            el.removeEventListener('scroll', update);
            if (watch) watch.disconnect();
        };
    }, []);
    return <Tag {...rest} ref={ref}>{children}</Tag>;
});
