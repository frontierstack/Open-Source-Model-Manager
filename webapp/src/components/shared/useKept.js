import { useCallback, useSyncExternalStore } from 'react';

// useState whose value outlives the component: the console's tabs load on
// demand and unmount when another tab opens, but a half-filled form, a search
// and its results or the last picked docs endpoint must still be there on
// return. In memory only; cleared when the console unmounts (logout).
const values = new Map();
const listeners = new Map();

const read = (key, init) => {
    if (!values.has(key)) values.set(key, typeof init === 'function' ? init() : init);
    return values.get(key);
};

// Same as the hook's setter, for code that must not subscribe to the value.
export function setKept(key, init, next) {
    const prev = read(key, init);
    const v = typeof next === 'function' ? next(prev) : next;
    if (Object.is(v, prev)) return;
    values.set(key, v);
    (listeners.get(key) || []).forEach((fn) => fn());
}

export function useKept(key, init) {
    const subscribe = useCallback((fn) => {
        const set = listeners.get(key) || new Set();
        listeners.set(key, set);
        set.add(fn);
        return () => set.delete(fn);
    }, [key]);
    const value = useSyncExternalStore(subscribe, () => read(key, init));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const setValue = useCallback((next) => setKept(key, init, next), [key]);
    return [value, setValue];
}

export function clearKept() {
    values.clear();
}
