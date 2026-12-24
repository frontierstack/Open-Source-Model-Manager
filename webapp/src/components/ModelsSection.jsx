import React, { useContext, useState } from 'react';
import { ChevronDown } from 'lucide-react';

// Phones show one section at a time: the id chosen with the tabs of
// MyModelsPanel. Null on the desktop, where sections fold instead.
export const PhoneSection = React.createContext(null);

const STORAGE_KEY = 'modelsPageSections';

function readStored() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch (_) { return {}; }
}

// One collapsible card on the My Models page. Every section shares this header
// so the page reads as one structured list; each remembers its open state.
// `count` shows a small badge next to the title; the section is reachable from
// the page header's jump links via the element id `models-section-<id>`.
// `note` replaces `summary` on phones.
export default function ModelsSection({ id, icon: Icon, title, summary, note, count, actions, defaultOpen = true, onOpenChange, children }) {
    const phoneSection = useContext(PhoneSection);
    const [open, setOpen] = useState(() => {
        const stored = readStored();
        return typeof stored[id] === 'boolean' ? stored[id] : defaultOpen;
    });
    const toggle = () => {
        setOpen((value) => {
            const next = !value;
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readStored(), [id]: next })); } catch (_) { /* private mode */ }
            return next;
        });
    };
    const visible = phoneSection ? phoneSection === id : open;
    // Animate open/close: the body stays mounted once it has been opened
    // and its height eases between 0 and auto via a grid-row transition.
    const [mounted, setMounted] = useState(visible);
    const [shown, setShown] = useState(visible);
    React.useEffect(() => {
        if (visible) {
            setMounted(true);
            const raf = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
            return () => cancelAnimationFrame(raf);
        }
        setShown(false);
        return undefined;
    }, [visible]);
    // Lets the owner stop polling for a section nobody is looking at.
    React.useEffect(() => { onOpenChange?.(visible); }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
    React.useEffect(() => {
        // A jump link from the page header opens the section it points at.
        const onOpen = (e) => { if (e.detail === id) setOpen(true); };
        window.addEventListener('models-section-open', onOpen);
        return () => window.removeEventListener('models-section-open', onOpen);
    }, [id]);
    if (phoneSection) {
        return (
            <section id={`models-section-${id}`} className="msec" aria-label={title} hidden={!visible}>
                {(note || actions) && <div className="msec__head"><p>{note}</p>{actions}</div>}
                {mounted && children}
            </section>
        );
    }
    return (
        <section
            id={`models-section-${id}`}
            className="mm-section rounded-2xl border"
            style={{ backgroundColor: 'var(--surface-primary)', borderColor: 'var(--border-primary)', scrollMarginTop: 16 }}
        >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4 sm:flex-nowrap sm:px-5">
                <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={open}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'inherit' }}
                >
                    {Icon && (
                        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: 'var(--accent-muted)', color: 'var(--accent-primary)' }}>
                            <Icon size={16} strokeWidth={1.75} />
                        </span>
                    )}
                    <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                            <span className="text-[0.95rem] font-semibold" style={{ color: 'var(--text-primary)' }}>{title}</span>
                            {count != null && (
                                <span
                                    className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[0.68rem] font-semibold"
                                    style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-secondary)' }}
                                >
                                    {count}
                                </span>
                            )}
                        </span>
                        {summary && <span className="mt-0.5 block truncate text-xs" style={{ color: 'var(--text-tertiary)' }}>{summary}</span>}
                    </span>
                </button>
                {actions && <div className="order-last flex w-full flex-shrink-0 items-center gap-1 pl-11 sm:order-none sm:w-auto sm:pl-0">{actions}</div>}
                <button
                    type="button"
                    onClick={toggle}
                    aria-label={open ? `Collapse ${title}` : `Expand ${title}`}
                    className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md"
                    style={{ background: 'none', border: 0, cursor: 'pointer', color: 'var(--text-tertiary)' }}
                >
                    <ChevronDown size={16} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s ease' }} />
                </button>
            </div>
            {mounted && (
                <div className={`mm-collapse ${shown ? 'is-open' : ''}`} aria-hidden={!open}>
                    <div className="mm-collapse-inner">
                        <div className="px-4 pb-5 pt-1 sm:px-5">{children}</div>
                    </div>
                </div>
            )}
        </section>
    );
}
