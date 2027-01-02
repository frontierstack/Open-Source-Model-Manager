import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, MessageSquare, Paperclip, Repeat, Search, Square, X } from 'lucide-react';
import './argus-chat.css';
import Sheet from '../Sheet';
import { ArgusMark } from './bits';
import { searchChats, useArgus, when } from '../../utils/argus';
import { TOUCH_QUERY, matches, usePhone, useOverlay } from '../../utils/overlay';

/** Pick one of your chats for Argus to read with this task. */
function ChatPicker({ onPick, onClose, anchor }) {
    const phone = usePhone();
    const skin = useArgus(s => s.skin);
    const ref = useRef(null);
    const [place, setPlace] = useState(null);
    // Under the button it belongs to, or above it when the page ends first.
    const measure = useCallback(() => {
        const el = anchor && anchor.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const vw = window.innerWidth, vh = window.innerHeight, gap = 8, edge = 12;
        const width = Math.min(420, vw - edge * 2);
        const left = Math.max(edge, Math.min(r.left, vw - width - edge));
        const below = vh - r.bottom - gap - edge, above = r.top - gap - edge;
        const up = below < 280 && above > below;
        const maxHeight = Math.max(180, Math.min(420, up ? above : below));
        setPlace(up ? { left, width, maxHeight, bottom: vh - r.top + gap } : { left, width, maxHeight, top: r.bottom + gap });
    }, [anchor]);
    useLayoutEffect(() => {
        if (phone) return undefined;
        measure();
        window.addEventListener('resize', measure);
        // The page moved under it (the list's own scrolling does not count).
        const onScroll = (e) => { if (!(ref.current && e.target && e.target.nodeType && ref.current.contains(e.target))) measure(); };
        window.addEventListener('scroll', onScroll, true);
        return () => { window.removeEventListener('resize', measure); window.removeEventListener('scroll', onScroll, true); };
    }, [phone, measure]);
    const [q, setQ] = useState('');
    const [list, setList] = useState(null);
    const [error, setError] = useState('');
    useOverlay(!phone, onClose, ref);
    useEffect(() => {
        let on = true;
        const t = setTimeout(() => {
            searchChats(q).then((c) => { if (on) { setList(c); setError(''); } }).catch((e) => { if (on) { setList([]); setError(e.message); } });
        }, q ? 220 : 0);
        return () => { on = false; clearTimeout(t); };
    }, [q]);
    const body = (
        <>
            <label className="ag-search">
                <Search strokeWidth={2} />
                <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your chats" aria-label="Search your chats" autoFocus={!phone} />
            </label>
            <ul className="ag-pick">
                {list === null ? <li className="ag-soft">Loading your chats</li>
                    : error ? <li className="ag-soft">{error}</li>
                    : list.length === 0 ? <li className="ag-soft">{q ? 'No chat matches that.' : 'You have no chats yet.'}</li>
                    : list.map(c => (
                        <li key={c.id}>
                            <button type="button" onClick={() => onPick({ conversationId: c.id, title: c.title || 'Untitled chat' })}>
                                <b>{c.title || 'Untitled chat'}</b>
                                <span className="ag-soft">{c.messageCount ? `${c.messageCount} messages, ` : ''}{when(c.updatedAt)}</span>
                            </button>
                        </li>
                    ))}
            </ul>
        </>
    );
    if (phone) return <Sheet open onClose={onClose} title="Attach a chat"><div className="argus ag-sheet">{body}</div></Sheet>;
    // On <body>: the card around the box clips what hangs out of it.
    return createPortal(
        <div className="argus ag-app-pop" data-skin={skin} onClick={(e) => e.stopPropagation()}>
            <div className="ag-pop-scrim" onClick={onClose} />
            <div className={`ag-pop${place && place.bottom != null ? ' is-up' : ''}`} ref={ref} role="dialog" aria-label="Attach a chat"
                style={place || { visibility: 'hidden' }}>{body}</div>
        </div>,
        document.body,
    );
}

/**
 * Where a task is handed to Argus: the text, one of your chats to go with it,
 * and whether Argus keeps at it until it is really finished.
 * `fill` = { text, caret, n }: a text put into the box from outside (n changes each time).
 */
export default function TaskBox({ onSend, onStop, busy = false, fill = null, placeholder = 'What should Argus take on?', autoFocus = false }) {
    const persist = useArgus(s => s.persist);
    const setPersistWanted = useArgus(s => s.setPersistWanted);
    const [text, setText] = useState('');
    const [context, setContext] = useState(null);
    const [picking, setPicking] = useState(false);
    const box = useRef(null);
    const attach = useRef(null);

    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.3))}px`;
    }, [text]);
    useEffect(() => {
        if (!fill || !fill.text) return;
        setText(fill.text);
        requestAnimationFrame(() => {
            const el = box.current;
            if (!el) return;
            el.focus();
            const at = fill.caret != null ? fill.caret : fill.text.length;
            try { el.setSelectionRange(at, at); } catch (_) { /* not a text box */ }
        });
    }, [fill && fill.n]);
    useEffect(() => { if (autoFocus && box.current && !matches(TOUCH_QUERY)) box.current.focus(); }, [autoFocus]);

    const send = () => {
        const say = text.trim();
        if (!say) return;             // while Argus is answering, the message waits its turn
        onSend(say, { context, persist });
        setText('');
        setContext(null);
    };
    const onKey = (e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || matches(TOUCH_QUERY)) return;   // on a touch keyboard Enter is a new line
        e.preventDefault();
        send();
    };
    return (
        <form className="ag-box" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <div className="ag-box-row">
                <ArgusMark size={30} />
                <textarea ref={box} rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} aria-label={placeholder} placeholder={placeholder} />
                <span className="ag-box-acts">
                    {busy && onStop && <button type="button" className="ag-box-go is-stop" onClick={onStop} aria-label="Stop Argus" title="Stop what Argus is doing"><Square strokeWidth={2.4} /></button>}
                    <button type="submit" className="ag-box-go" disabled={!text.trim()} aria-label={busy ? 'Add to the queue' : 'Send'} title={busy ? 'Add to the queue' : 'Send'}><ArrowUp strokeWidth={2.4} /></button>
                </span>
            </div>
            <div className="ag-box-opts">
                <button type="button" className="ag-opt" ref={attach} aria-haspopup="dialog" aria-expanded={picking} onClick={() => setPicking(true)} title="Argus reads this chat for the task">
                    <Paperclip strokeWidth={1.9} /><span>Attach a chat</span>
                </button>
                {context && (
                    <span className="ag-ctx">
                        <MessageSquare strokeWidth={1.9} /><span>{context.title}</span>
                        <button type="button" className="ag-x" aria-label="Remove the attached chat" onClick={() => setContext(null)}><X strokeWidth={2} /></button>
                    </span>
                )}
                <button type="button" className="ag-opt is-switch" aria-pressed={persist} onClick={() => setPersistWanted(!persist)}
                    title="Persistent: after the plan, Argus tests the result and keeps fixing until the task is really finished">
                    <Repeat strokeWidth={2} /><span>Persistent</span><i aria-hidden="true" />
                </button>
                {persist && <span className="ag-box-hint">Keeps working, testing and fixing until it is finished.</span>}
            </div>
            {picking && <ChatPicker anchor={attach} onClose={() => setPicking(false)} onPick={(c) => { setContext(c); setPicking(false); if (box.current) box.current.focus(); }} />}
        </form>
    );
}
