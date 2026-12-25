import { useEffect, useMemo, useRef, useState } from 'react';
import { buildEntries, bySection, openable } from '../../utils/artifactEntries';

const NO_TEXT = ['image', 'pdf', 'archive', 'document', 'audio', 'video'];
/** Files without a text to show under Source. An SVG is a picture and a text. */
export const hasText = (a) => !!a && (a.kind !== 'file' || !NO_TEXT.includes(a.language));

// Nothing was picked: the page that is being written, else the newest report.
function unpicked(artifacts) {
    const last = artifacts[artifacts.length - 1];
    return last.kind === 'code' ? last : openable(bySection(buildEntries(artifacts))[0].entries[0]);
}

// A file without a known type is read as text, up to this size.
const MAX_TEXT = 8 * 1024 * 1024;

/**
 * What the docked panel and the phone page share: which artifact is open, the
 * tab, the text of a file (fetched on demand, kept per artifact) and copying.
 * `request` { tab, n } is a click somewhere else in the chat: a new `n` goes to
 * that tab.
 */
export function useArtifact(artifacts, activeId, request) {
    const [tab, setTab] = useState((request && request.tab) || 'preview');
    useEffect(() => { if (request) setTab(request.tab); }, [request && request.n]);
    const [copied, setCopied] = useState(false);
    const [binary, setBinary] = useState({}); // { [id]: true }: turned out not to be text
    const active = useMemo(() => {
        if (!artifacts.length) return null;
        const a = artifacts.find(x => x.id === activeId) || unpicked(artifacts);
        const unreadable = a.kind === 'file' && (binary[a.id] || (a.language === 'text' && a.fileSize > MAX_TEXT));
        return unreadable ? { ...a, language: 'document' } : a;
    }, [artifacts, activeId, binary]);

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
            .then(text => {
                if (!cancelled && text.slice(0, 4000).includes('\u0000')) setBinary(prev => ({ ...prev, [active.id]: true }));
                put({ text: text.slice(0, 500_000), error: null, loading: false });
            })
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
