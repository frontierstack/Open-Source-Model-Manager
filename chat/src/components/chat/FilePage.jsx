import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useOverlay } from '../../utils/overlay';

// The end of a name that always stays: the file type and the word before it.
const TAIL = /[-_ .]?[^-_ .]{1,9}\.\w{1,5}$/;

/** One line for a file name. A long name is shortened in the middle, so its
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

/** Two or three choices in one 36px control. */
export function Segments({ label, value, options, onChange }) {
    return (
        <div className="file-seg" role="tablist" aria-label={label}>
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
 * A file on a phone takes the whole screen: a 48px bar with its name and what
 * can be done with it, `tools` (tabs, sheets) below, then the file itself.
 * On its side the tools move up into the bar. Used for artifacts and for sent files.
 */
export default function FilePage({ name, meta, label, tools, actions, closeLabel, onClose, children }) {
    const ref = useRef(null);
    useOverlay(true, onClose, ref);
    return createPortal(
        <div className="file-page" ref={ref} role="dialog" aria-modal="true" aria-label={label}>
            <div className="file-head">
                <div className="file-title">
                    <FileName name={name} />
                    {meta && <small>{meta}</small>}
                </div>
                {tools && <div className="file-tools">{tools}</div>}
                <div className="file-actions">
                    {actions}
                    <button type="button" className="ctl file-close" onClick={onClose} aria-label={closeLabel}>
                        <X strokeWidth={2} />
                    </button>
                </div>
            </div>
            <div className="file-body">{children}</div>
        </div>,
        document.body,
    );
}
