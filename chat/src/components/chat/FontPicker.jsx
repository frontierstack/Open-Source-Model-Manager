import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import Sheet from '../Sheet';
import { loadGoogleFonts } from '../../fontLoader';
import { FONTS, FONT_GROUPS, fontById } from '../../utils/fonts';
import { useOverlay, usePhone } from '../../utils/overlay';

// The chosen font is set on everything with !important (index.css), so a name
// shown in another font needs the same.
const inFont = (css) => (el) => { if (el) el.style.setProperty('font-family', css, 'important'); };

function FontList({ value, onPick, autoFocus }) {
    const [search, setSearch] = useState('');
    const wanted = search.trim().toLowerCase();
    const groups = FONT_GROUPS
        .map((g) => ({ ...g, fonts: g.fonts.filter((f) => f.label.toLowerCase().includes(wanted)) }))
        .filter((g) => g.fonts.length);
    return (
        <>
            <div className="font-search">
                <Search aria-hidden="true" />
                <input
                    type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search fonts"
                    aria-label="Search fonts" autoFocus={autoFocus} spellCheck={false} className="set-input"
                />
            </div>
            <div className="font-list">
                {groups.map((g) => (
                    <div key={g.label} role="group" aria-label={g.label}>
                        <div className="font-group">{g.label}</div>
                        {g.fonts.map((f) => (
                            <button key={f.id} type="button" className="font-item" aria-pressed={value === f.id} onClick={() => onPick(f.id)}>
                                <span ref={inFont(f.css)}>{f.label}</span>
                                {value === f.id && <Check strokeWidth={2.25} />}
                            </button>
                        ))}
                    </div>
                ))}
                {!groups.length && <p className="font-none">No font with that name</p>}
            </div>
        </>
    );
}

/** The font of the whole app: a menu that opens upwards, a bottom sheet on a phone. */
export default function FontPicker({ value, onChange }) {
    const phone = usePhone();
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    const buttonRef = useRef(null);
    const font = fontById(value);
    // What had the focus goes away with the menu.
    const close = () => { setOpen(false); buttonRef.current?.focus(); };
    const pick = (id) => { onChange(id); close(); };
    // Escape closes the menu first, then the dialog.
    useOverlay(open && !phone, close, null);
    useEffect(() => {
        if (!open || phone) return undefined;
        const outside = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', outside);
        return () => document.removeEventListener('mousedown', outside);
    }, [open, phone]);

    const toggle = () => {
        if (!open) loadGoogleFonts(FONTS.map((f) => f.id));
        setOpen(!open);
    };
    return (
        <div className="set-select-wrap" ref={ref}>
            <button
                ref={buttonRef} type="button" className="set-select tap" onClick={toggle}
                aria-haspopup="dialog" aria-expanded={open} aria-label={`Font, currently ${font.label}`}
            >
                <span>{font.label}</span>
            </button>
            <ChevronDown aria-hidden="true" />
            {phone
                ? <Sheet open={open} onClose={close} title="Font"><FontList value={font.id} onPick={pick} /></Sheet>
                : open && <div className="font-menu"><FontList value={font.id} onPick={pick} autoFocus /></div>}
        </div>
    );
}
