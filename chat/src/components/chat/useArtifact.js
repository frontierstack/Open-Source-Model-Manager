import { useEffect, useMemo, useRef, useState } from 'react';

const NO_TEXT = ['image', 'pdf', 'archive', 'document', 'audio', 'video'];
/** Files without a text to show under Source. An SVG is a picture and a text. */
export const hasText = (a) => !!a && (a.kind !== 'file' || !NO_TEXT.includes(a.language));

/**
 * What the docked panel and the phone page share: which artifact is open, the
 * tab, the text of a file (fetched on demand, kept per artifact) and copying.
 */
export function useArtifact(artifacts, activeId) {
    const [tab, setTab] = useState('preview');
    const [copied, setCopied] = useState(false);
    const active = useMemo(() => {
        if (!artifacts.length) return null;
        return artifacts.find(a => a.id === activeId) || artifacts[artifacts.length - 1];
    }, [artifacts, activeId]);

    // While the active artifact is still STREAMING, show the Source tab so the
    // user watches the code build; the moment it finishes, flip to Preview.
    // Keyed on the streaming→done transition, so a manual tab click in between
    // is respected until the next transition.
    const prevStreamingRef = useRef(false);
    useEffect(() => {
        const streaming = !!active?.streaming;
        if (streaming && !prevStreamingRef.current) {
            setTab('source');
        } else if (!streaming && prevStreamingRef.current) {
            setTab('preview');
        }
        prevStreamingRef.current = streaming;
    }, [active?.streaming]);

    const [fileSources, setFileSources] = useState({}); // { [id]: { text|null, error|null, loading } }
    useEffect(() => {
        if (!active || active.kind !== 'file' || !active.url || !hasText(active)) return undefined;
        if (fileSources[active.id] && !fileSources[active.id].loading) return undefined;
        let cancelled = false;
        const put = (value) => { if (!cancelled) setFileSources(prev => ({ ...prev, [active.id]: value })); };
        put({ text: null, error: null, loading: true });
        fetch(active.url, { credentials: 'include' })
            .then(r => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
            .then(text => put({ text: text.slice(0, 500_000), error: null, loading: false }))
            .catch(err => put({ text: null, error: err.message || 'Fetch failed', loading: false }));
        return () => { cancelled = true; };
    }, [active?.id, active?.url, active?.kind, active?.language]);
    const fileSource = active ? fileSources[active.id] : undefined;

    const copy = async () => {
        try {
            const text = active.kind === 'file' ? ((fileSource && fileSource.text) || active.url || '') : active.source;
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch (e) { /* ignore */ }
    };
    return { active, tab, setTab, fileSource, copied, copy };
}
