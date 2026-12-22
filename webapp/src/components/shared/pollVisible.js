// Runs `fn` every `ms` while the page is on screen, and once when it comes
// back to it. Returns the cleanup for a useEffect.
export default function pollVisible(fn, ms) {
    const timer = setInterval(() => { if (!document.hidden) fn(); }, ms);
    const onShow = () => { if (!document.hidden) fn(); };
    document.addEventListener('visibilitychange', onShow);
    return () => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', onShow);
    };
}
