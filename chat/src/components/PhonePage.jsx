import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useOverlay } from '../utils/overlay';

// The end of a file name that always stays: the file type and the word before it.
const TAIL = /[-_ .]?[^-_ .]{1,9}\.\w{1,5}$/;

/** One line for a name. A long file name is shortened in the middle, so its
 *  end stays readable: that is where versions and file types differ. */
export function FileName({ name }) {
    const text = String(name || '');
    const at = text.search(TAIL);
    return (
        <span className="file-name">
            <span>{at > 9 ? text.slice(0, at) : text}</span>
            {at > 9 && <span>{text.slice(at)}</span>}
        </span>
    );
}

/** Two to four choices in one 36px control. */
export function Segments({ label, value, options, onChange }) {
    return (
        <div className="page-seg" role="tablist" aria-label={label}>
            {options.map(o => (
                <button key={o.value} type="button" role="tab" className="tap" aria-selected={o.value === value}
                    disabled={o.disabled} onClick={() => onChange(o.value)}>
                    {o.label}
                </button>
            ))}
        </div>
    );
}

/**
 * What is a side panel or a dialog on a computer takes the whole screen on a
 * phone: a 48px bar with the name, `actions` and the close button, `tools`
 * (tabs, a search field) below it, `sub` for a row that belongs to the content
 * but does not scroll, the content, and `foot` for the buttons that finish it. On its side the tools move up into the bar. Used for files
 * (artifacts, sent files) and for the pages of the automation editor.
 */
export default function PhonePage({ name, meta, lead, label, className = '', tools, actions, sub, foot, closeLabel = 'Close', closeDisabled, onClose, children }) {
    const ref = useRef(null);
    useOverlay(true, onClose, ref);
    return createPortal(
        <div className={`phone-page ${className}`} ref={ref} role="dialog" aria-modal="true" aria-label={label || name}>
            <div className="page-head">
                <div className="page-title">
                    {lead}
                    <div>
                        <FileName name={name} />
                        {meta && <small>{meta}</small>}
                    </div>
                </div>
                {tools && <div className="page-tools">{tools}</div>}
                <div className="page-actions">
                    {actions}
                    <button type="button" className="ctl page-close" onClick={onClose} aria-label={closeLabel} disabled={closeDisabled}>
                        <X strokeWidth={2} />
                    </button>
                </div>
            </div>
            {sub}
            <div className="page-body">{children}</div>
            {foot && <div className="page-foot">{foot}</div>}
        </div>,
        document.body,
    );
}
