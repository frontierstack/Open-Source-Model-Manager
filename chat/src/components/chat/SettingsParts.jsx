import React, { createContext, useContext, useId } from 'react';
import { Check } from 'lucide-react';

// What the tabs of Settings are built from: a titled section, a group of
// choices, a segmented control, a switch and a slider. Styles: settings.css.

export function Section({ title, help, aside, className = '', children }) {
    const id = useId();
    return (
        <section className={`set-section ${className}`} aria-labelledby={id}>
            <div className="set-section-head">
                <h3 className="set-title" id={id}>{title}</h3>
                {aside}
            </div>
            {help && <p className="set-help">{help}</p>}
            {children}
        </section>
    );
}

const Group = createContext(null);

/**
 * Buttons of which one is chosen (`ids` in the order they appear). One stop
 * for the Tab key; the arrow keys move through the group and choose. With
 * `onTry` they only show what a choice would look like, as hovering does, and
 * a click, Enter or Space chooses.
 */
export function ChoiceGroup({ label, className, style, ids, value, onChange, onTry, children }) {
    const onKeyDown = (e) => {
        const items = [...e.currentTarget.querySelectorAll('[role="radio"]')];
        const at = items.indexOf(document.activeElement);
        const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
        if (at < 0 || to === undefined) return;
        e.preventDefault();
        const next = items[(to + items.length) % items.length];
        next.focus();
        if (!onTry) next.click();
    };
    return (
        <Group.Provider value={{ value, stop: ids.includes(value) ? value : ids[0], onChange, onTry }}>
            <div role="radiogroup" aria-label={label} className={className} style={style} onKeyDown={onKeyDown}>{children}</div>
        </Group.Provider>
    );
}

export function Choice({ id, className, children }) {
    const { value, stop, onChange, onTry } = useContext(Group);
    const trying = onTry && {
        onFocus: () => onTry(id),
        onBlur: () => onTry(null),
        // A tap also "enters" a button, but nothing leaves it again.
        onPointerEnter: (e) => { if (e.pointerType === 'mouse') onTry(id); },
        onPointerLeave: (e) => { if (e.pointerType === 'mouse') onTry(null); },
    };
    return (
        <button
            type="button" role="radio" aria-checked={value === id} tabIndex={stop === id ? 0 : -1}
            className={className} onClick={() => onChange(id)} {...trying}
        >
            {children}
        </button>
    );
}

/** The tick of a chosen card or row. */
export function Tick() {
    return <span className="pick-tick" aria-hidden="true"><Check strokeWidth={2.5} /></span>;
}

/** `cols`: how many fit next to each other on a phone. */
export function Segmented({ label, options, value, onChange, cols }) {
    return (
        <ChoiceGroup label={label} className="set-seg" style={cols && { '--cols': cols }} ids={options.map((o) => o.id)} value={value} onChange={onChange}>
            {options.map((o) => <Choice key={o.id} id={o.id} className="set-seg-btn"><span>{o.label}</span></Choice>)}
        </ChoiceGroup>
    );
}

export function SwitchRow({ title, help, checked, onChange }) {
    return (
        <label className="set-section set-row">
            <span className="set-row-text">
                <span className="set-title">{title}</span>
                <span className="set-help">{help}</span>
            </span>
            <button
                type="button" role="switch" aria-checked={checked} aria-label={title}
                className={`set-toggle ${checked ? 'is-on' : ''}`} onClick={() => onChange(!checked)}
            >
                <span className="set-toggle-knob" />
            </button>
        </label>
    );
}

/** `shown` is the value as the user reads it, `low` / `high` name the two ends. */
export function Slider({ label, value, shown, min, max, step, low, high, onChange }) {
    const id = useId();
    return (
        <div className="set-slider">
            <div className="set-slider-head">
                <label className="set-slider-label" htmlFor={id}>{label}</label>
                <span className="set-value" aria-hidden="true">{shown}</span>
            </div>
            <input
                id={id} type="range" className="set-range" min={min} max={max} step={step} value={value}
                aria-valuetext={shown} style={{ '--at': `${(Math.min(max, Math.max(min, value)) - min) / (max - min) * 100}%` }}
                onChange={(e) => onChange(parseFloat(e.target.value))}
            />
            <div className="set-range-ends" aria-hidden="true"><span>{low}</span><span>{high}</span></div>
        </div>
    );
}
