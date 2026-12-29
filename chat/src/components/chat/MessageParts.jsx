import React, { useLayoutEffect, useRef, useState } from 'react';
import {
    Check, ChevronsDownUp, ChevronsUpDown, Copy, FileArchive, FileCode, FileSpreadsheet, FileText,
    Image as ImageIcon, PlayCircle,
} from 'lucide-react';
import MessageContent from './MessageContent';
import { isAttachmentPreviewable } from '../../utils/attachments';
import { ArgusMark } from '../argus/bits';

/**
 * The parts of a message around its text (ChatMessage.jsx): attached files, the
 * question itself, a folded answer and the row of actions. They only offer the
 * parts; styles/messages.css decides what each chat layout shows, and where.
 */

const SHEET = /\.(csv|tsv|xlsx?|ods)$/i;
const CODE = /\.(json|xml|html?|css|[cm]?jsx?|tsx?|py|sh|ps1|sql|ya?ml|java|c|h|cpp|cs|go|rs|php|rb)$/i;
const PACKED = /\.(zip|tar|gz|tgz|bz2|xz|7z|rar)$/i;
function iconFor(att, name) {
    if (att.type === 'image') return ImageIcon;
    if (att.type === 'archive' || PACKED.test(name)) return FileArchive;
    if (SHEET.test(name)) return FileSpreadsheet;
    if (CODE.test(name)) return FileCode;
    return FileText;
}

// Chats saved long ago may hold only the name of a file: a chip without a preview.
export function MessageFiles({ files, onOpen }) {
    if (!files || files.length === 0) return null;
    return (
        <div className="msg-attachments">
            {files.map((att, i) => {
                const name = att.filename || att.name || 'File';
                const Icon = iconFor(att, name);
                const picture = att.type === 'image' && typeof att.dataUrl === 'string' && att.dataUrl.startsWith('data:image/');
                const inside = (
                    <>
                        {picture ? <img src={att.dataUrl} alt="" /> : <Icon strokeWidth={1.75} />}
                        <span>{name}</span>
                    </>
                );
                return isAttachmentPreviewable(att) ? (
                    <button key={i} type="button" className="msg-attach-chip tap" onClick={() => onOpen(att)} title={`Preview ${name}`}>{inside}</button>
                ) : (
                    <div key={i} className="msg-attach-chip" title={name}>{inside}</div>
                );
            })}
        </div>
    );
}

/** How much text a question holds; Document sets a short one as a heading. */
export const questionLength = (text) => {
    const t = String(text || '').trim();
    if (t.length <= 90 && !t.includes('\n')) return 'short';
    return t.length <= 260 && !/\n\s*\n/.test(t) ? 'medium' : 'long';
};

/**
 * What the user wrote. A long paste folds to a dozen lines, so the answer stays
 * within reach; whether it really is longer than that depends on the width.
 */
export function QuestionText({ content }) {
    const big = content.length > 600 || content.split('\n').length > 10;
    const [open, setOpen] = useState(false);
    const [cut, setCut] = useState(false);
    const ref = useRef(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!big || open || !el) return undefined;
        // The folded box is 32px lower than the unfolded one (messages.css), so
        // no question is cut for the sake of a line or two.
        const check = () => setCut((was) => el.scrollHeight - el.clientHeight > (was ? 32 : 1));
        check();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(check);
        ro.observe(el);
        return () => ro.disconnect();
    }, [big, open, content]);

    if (!big) return <MessageContent content={content} />;
    return (
        <>
            <div ref={ref} className={`msg-question${open ? ' is-open' : ''}${cut && !open ? ' is-cut' : ''}`}>
                <MessageContent content={content} />
            </div>
            {(cut || open) && (
                <button type="button" className="msg-more tap" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                    {open ? 'Show less' : 'Show more'}
                </button>
            )}
        </>
    );
}

const firstLine = (text) => {
    const plain = (text || '')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/^\s*(#{1,6}|[-*+>]|\d+\.)\s+/gm, '');
    return (plain.split('\n').find((l) => l.trim()) || '').trim().slice(0, 240);
};

/** A collapsed answer: its first line, opened by a click anywhere on it. */
export function FoldedAnswer({ content, onOpen }) {
    return (
        <button type="button" onClick={onOpen} className="msg-collapsed-preview tap" title="Expand response">
            <span>{firstLine(content) || 'Collapsed answer'}</span>
        </button>
    );
}

/** Folds an answer to one line and back. */
export function FoldButton({ folded, onToggle, className = '' }) {
    return (
        <button
            type="button"
            onClick={onToggle}
            className={`message-collapse-btn ui-chip-btn ${className}`}
            title={folded ? 'Expand response' : 'Collapse response'}
            aria-label={folded ? 'Expand response' : 'Collapse response'}
            aria-expanded={!folded}
        >
            {folded ? <ChevronsUpDown strokeWidth={1.75} /> : <ChevronsDownUp strokeWidth={1.75} />}
            <span>{folded ? 'Expand' : 'Collapse'}</span>
        </button>
    );
}

const duration = (ms) => {
    if (ms < 9950) return `${(ms / 1000).toFixed(1)}s`;
    const s = Math.round(ms / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/** Hands a message to Argus, the agent that works in the background. */
export function ArgusButton({ onSend, className = '', label = true }) {
    const [state, setState] = useState('');
    const send = () => {
        if (state === 'sending') return;
        setState('sending');
        Promise.resolve(onSend()).then((r) => {
            setState(r ? 'sent' : '');
            if (r) setTimeout(() => setState(''), 2500);
        });
    };
    return (
        <button
            type="button"
            onClick={send}
            disabled={state === 'sending'}
            className={`msg-argus ui-chip-btn ${state === 'sent' ? 'is-active' : ''} ${className}`}
            title="Send to Argus: it works on this in the background"
            aria-label="Send to Argus"
        >
            {state === 'sent' ? <Check strokeWidth={2.25} /> : <ArgusMark size={14} bare />}
            {label && <span>{state === 'sending' ? 'Sending' : state === 'sent' ? 'Sent to Argus' : 'Send to Argus'}</span>}
        </button>
    );
}

/** The row under an answer: copy, fold, continue, and when and how long. */
export function MessageActions({ text, folded, onToggleFold, onContinue, onSendToArgus, isLoading, time, timeTitle, responseTime, tokenCount }) {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(text || '');
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (err) {
            console.error('Failed to copy:', err);
        }
    };
    return (
        <div className="message-actions-row">
            <button
                type="button"
                onClick={copy}
                className={`ui-chip-btn ${copied ? 'is-active' : ''}`}
                title={copied ? 'Copied' : 'Copy response'}
                aria-label="Copy response"
            >
                {copied ? <Check strokeWidth={2.25} /> : <Copy strokeWidth={1.75} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            {onToggleFold && <FoldButton folded={folded} onToggle={onToggleFold} />}
            {onSendToArgus && <ArgusButton onSend={onSendToArgus} />}
            {onContinue && (
                <button
                    type="button"
                    onClick={onContinue}
                    disabled={isLoading}
                    className={`msg-continue ui-chip-btn ${isLoading ? '' : 'is-accent'}`}
                    title="Continue generating"
                >
                    <PlayCircle strokeWidth={1.75} className={isLoading ? 'animate-pulse' : ''} />
                    <span>{isLoading ? 'Continuing…' : 'Continue'}</span>
                </button>
            )}
            <span className="msg-stats">
                {time && <span className="msg-stats-time" title={timeTitle}>{time}</span>}
                {responseTime > 0 && <span title="Response time">{duration(responseTime)}</span>}
                {tokenCount > 0 && <span title="Length of the answer">{tokenCount.toLocaleString()} tokens</span>}
            </span>
        </div>
    );
}
