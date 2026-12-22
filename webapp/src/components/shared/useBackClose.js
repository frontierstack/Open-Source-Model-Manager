import { useEffect, useRef } from 'react';

export const PHONE_QUERY = '(max-width: 899.95px)';
export const isPhoneWidth = () => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches;

let lastId = 0;

// Phones: the system Back button or gesture closes an open sheet or full-screen
// dialog instead of leaving the console. Desktop history is left alone.
export default function useBackClose(open, onClose) {
    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
        if (!open || !isPhoneWidth()) return undefined;
        const id = ++lastId;
        window.history.pushState({ sheet: id }, '');
        const onPop = (e) => { if ((e.state?.sheet || 0) < id) close.current?.(); };
        window.addEventListener('popstate', onPop);
        return () => {
            window.removeEventListener('popstate', onPop);
            if (window.history.state?.sheet === id) window.history.back();
        };
    }, [open]);
}
