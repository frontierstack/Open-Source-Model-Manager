import { useEffect, useRef } from 'react';

export const PHONE_QUERY = '(max-width: 899.95px)';
export const isPhoneWidth = () => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches;

// Open sheets and dialogs, newest last. Together they own ONE history entry:
// history.back() is asynchronous, so an entry per layer broke whenever one
// layer closed and another opened in the same step (row sheet -> edit dialog).
const layers = [];
let guarded = typeof window !== 'undefined' && !!window.history.state?.sheet;
let returning = false;

const sync = () => {
    if (returning) return;
    if (layers.length && !guarded) {
        guarded = true;
        window.history.pushState({ sheet: true }, '');
    } else if (!layers.length && guarded) {
        returning = true;
        window.history.back();
    }
};

const onPop = () => {
    guarded = false;
    if (returning) returning = false;
    else if (layers.length) layers[layers.length - 1].current?.();
    setTimeout(sync, 0);
};

if (typeof window !== 'undefined') window.addEventListener('popstate', onPop);

// Phones: the system Back button or gesture closes the top sheet or dialog
// instead of leaving the console. Desktop history is left alone.
export default function useBackClose(open, onClose) {
    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
        if (!open || !isPhoneWidth()) return undefined;
        layers.push(close);
        sync();
        return () => {
            layers.splice(layers.indexOf(close), 1);
            setTimeout(sync, 0);
        };
    }, [open]);
}
