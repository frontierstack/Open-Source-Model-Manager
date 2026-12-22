import { useCallback, useLayoutEffect, useRef } from 'react';

// A callback that never changes identity but always runs the latest closure,
// so memoised tabs are not re-rendered by a new handler on every render.
export default function useEvent(fn) {
    const ref = useRef(fn);
    useLayoutEffect(() => { ref.current = fn; });
    return useCallback((...args) => ref.current(...args), []);
}
