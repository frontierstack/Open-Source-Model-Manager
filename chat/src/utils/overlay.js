import { useEffect, useRef, useState } from 'react';

// A phone in either orientation: a narrow window, or a short touch screen
// (a phone on its side is 700-930px wide but only ~390px tall). Keep in step
// with `phone` in tailwind.config.js, which `@screen phone` in styles/*.css uses.
export const PHONE_QUERY = '(max-width: 767.98px), (max-height: 500px) and (hover: none) and (pointer: coarse)';
// Finger input, no mouse: an on-screen keyboard, no hover.
export const TOUCH_QUERY = '(hover: none) and (pointer: coarse)';

export const matches = (query) => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches;

export function useMediaQuery(query) {
    const [hit, setHit] = useState(() => matches(query));
    useEffect(() => {
        if (!window.matchMedia) return undefined;
        const mq = window.matchMedia(query);
        const onChange = () => setHit(mq.matches);
        onChange();
        if (mq.addEventListener) mq.addEventListener('change', onChange); else mq.addListener(onChange);
        return () => { if (mq.removeEventListener) mq.removeEventListener('change', onChange); else mq.removeListener(onChange); };
    }, [query]);
    return hit;
}
export const usePhone = () => useMediaQuery(PHONE_QUERY);

// Open overlays, topmost last. Escape and the phone's back button always act
// on the topmost one only.
const layers = [];
let marker = false;      // our extra history entry is on top of the stack
let ownBack = 0;         // history.back() calls of ours still to be ignored
let syncTimer = null;

// One history entry stands for "something is open", however many layers there
// are. Deferred, so closing one overlay and opening the next in the same tap
// (drawer -> settings) does not go back and forth.
function syncHistory() {
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
        syncTimer = null;
        const want = layers.some(l => l.back);
        if (want && !marker) {
            marker = true;
            window.history.pushState({ ...(window.history.state || {}), msOverlay: true }, '');
        } else if (!want && marker) {
            marker = false;
            ownBack += 1;
            window.history.back();
        }
    }, 60);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

let bound = false;
function bindOnce() {
    if (bound) return;
    bound = true;
    window.addEventListener('popstate', () => {
        if (ownBack > 0) { ownBack -= 1; return; }
        if (!marker) return;
        marker = false;
        const top = [...layers].reverse().find(l => l.back);
        if (top) top.close();
        syncHistory();
    });
    window.addEventListener('keydown', (e) => {
        const top = layers[layers.length - 1];
        if (!top) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            top.close();
            return;
        }
        if (e.key !== 'Tab') return;
        // A layer without an element of its own (an editor inside a dialog)
        // stays within the dialog below it.
        const holder = [...layers].reverse().find(l => l.ref && l.ref.current);
        const root = holder && holder.ref.current;
        if (!root) return;
        const items = [...root.querySelectorAll(FOCUSABLE)].filter(el => el.getClientRects().length);
        if (!items.length) { e.preventDefault(); return; }
        const at = document.activeElement;
        const first = items[0], last = items[items.length - 1];
        if (!root.contains(at) || at === root) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
        else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    }, true);
}

/**
 * Modal behaviour for whatever is rendered in `ref`: Escape closes it, Tab
 * stays inside, focus returns to where it was, and on touch devices the back
 * button (or back swipe) closes it instead of leaving the app.
 */
export function useOverlay(open, onClose, ref) {
    const closeRef = useRef(onClose);
    closeRef.current = onClose;
    useEffect(() => {
        if (!open) return undefined;
        bindOnce();
        const touch = matches(TOUCH_QUERY);
        const layer = { ref, back: touch, close: () => closeRef.current && closeRef.current() };
        layers.push(layer);
        syncHistory();
        const before = document.activeElement;
        const root = ref && ref.current;
        if (root && !root.contains(before)) {
            if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
            root.focus({ preventScroll: true });
        }
        return () => {
            const i = layers.indexOf(layer);
            if (i >= 0) layers.splice(i, 1);
            syncHistory();
            // Refocusing a text box on a phone would open the keyboard.
            if (before && before.isConnected && before !== document.body
                && !(touch && before.matches('input, textarea'))) {
                before.focus({ preventScroll: true });
            }
        };
    }, [open]);
}
