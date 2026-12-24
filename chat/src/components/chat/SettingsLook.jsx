import React, { useState } from 'react';
import { LAYOUTS, TEXT_WIDTHS, layoutId, textWidthId } from '../../utils/chatLayouts';
import { usePhone } from '../../utils/overlay';
import FontPicker from './FontPicker';
import LayoutPreview from './LayoutPreview';
import LayoutThumb from './LayoutThumb';
import { Choice, ChoiceGroup, Section, Segmented, Slider, Tick } from './SettingsParts';

const LAYOUT_IDS = LAYOUTS.map((l) => l.id);
// A phone has no room for two columns.
const hintFor = (layout, phone) => (phone && layout.id === 'split' ? 'On a phone, the answer below its question' : layout.hint);

const THEMES = [
    { label: 'Standard', themes: [['dark', 'Dark'], ['light', 'Light']] },
    { label: 'Nature', themes: [['ocean', 'Ocean'], ['sunset', 'Sunset'], ['sand', 'Sand'], ['everforest', 'Everforest']] },
    { label: 'Warm tones', themes: [['copper', 'Copper'], ['mocha', 'Mocha']] },
    { label: 'Neutral', themes: [['slate', 'Slate'], ['storm', 'Storm']] },
    { label: 'Dev classics', themes: [['solarized', 'Solarized'], ['kanagawa', 'Kanagawa'], ['palenight', 'Palenight'], ['ayu', 'Ayu']] },
    { label: 'Vibrant', themes: [['andromeda', 'Andromeda'], ['poimandres', 'Poimandres'], ['oxocarbon', 'Oxocarbon'], ['tokyonight', 'Tokyo Night']] },
];
const THEME_IDS = THEMES.flatMap((g) => g.themes.map(([id]) => id));

const FONT_SIZES = [
    { id: 'small', label: 'Small' },
    { id: 'medium', label: 'Medium' },
    { id: 'large', label: 'Large' },
];

const borderWord = (n) => (n === 0 ? 'None' : n <= 12 ? 'Soft' : n <= 25 ? 'Medium' : 'Strong');

export default function SettingsLook({ settings, onUpdateSettings, theme, onThemeChange }) {
    const phone = usePhone();
    // The layout under the mouse or the keyboard focus, before it is chosen.
    const [tried, setTried] = useState(null);
    const layout = layoutId(settings.chatStyle);
    const width = textWidthId(settings.chatWidth);
    const borders = settings.messageBorderStrength ?? 10;
    const shown = LAYOUTS.find((l) => l.id === (tried || layout));

    return (
        <>
            <div className="look-top">
                <div className="look-head">
                    <h3 className="set-title">Your chat looks like this</h3>
                    <span className="look-note">{shown.id === layout ? shown.label : `Trying ${shown.label}`}</span>
                </div>
                <LayoutPreview
                    layout={shown.id} width={width} borders={borders}
                    description={`Example chat in the layout ${shown.label}: ${hintFor(shown, phone)}.`}
                />
            </div>

            <div className="look-options">
                <Section title="Layout">
                    <ChoiceGroup label="Chat layout" className="layout-picks" ids={LAYOUT_IDS} value={layout} onChange={(id) => onUpdateSettings({ chatStyle: id })} onTry={setTried}>
                        {LAYOUTS.map((l) => (
                            <Choice key={l.id} id={l.id} className="pick layout-pick">
                                <LayoutThumb id={l.id} />
                                <span className="pick-text">
                                    <span className="pick-name">{l.label}</span>
                                    <span className="pick-hint">{hintFor(l, phone)}</span>
                                </span>
                                <Tick />
                            </Choice>
                        ))}
                    </ChoiceGroup>
                </Section>

                <div className="set-pair">
                    {/* On a phone the text always uses the whole screen. */}
                    {!phone && (
                        <Section title="Text width">
                            <Segmented label="Text width" options={TEXT_WIDTHS} value={width} onChange={(id) => onUpdateSettings({ chatWidth: id })} />
                            <p className="set-help set-chosen">{TEXT_WIDTHS.find((w) => w.id === width).hint}.</p>
                        </Section>
                    )}
                    <section className="set-section">
                        <Slider
                            label="Message borders" value={borders} shown={borderWord(borders)} min={0} max={40} step={1} low="None" high="Strong"
                            onChange={(v) => onUpdateSettings({ messageBorderStrength: v })}
                        />
                    </section>
                </div>

                <Section title="Theme">
                    <ChoiceGroup label="Theme" className="theme-groups" ids={THEME_IDS} value={theme || 'dark'} onChange={(id) => onThemeChange?.(id)}>
                        {THEMES.map((g) => (
                            <div key={g.label} className="theme-group">
                                <div className="theme-group-name">{g.label}</div>
                                <div className="theme-picks">
                                    {g.themes.map(([id, label]) => (
                                        <Choice key={id} id={id} className="pick theme-pick">
                                            {/* The theme's own class, so the colours are its own. */}
                                            <span className={`theme-swatch theme-${id}`} aria-hidden="true"><i /><b /><em /></span>
                                            <span className="pick-name">{label}</span>
                                            <Tick />
                                        </Choice>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </ChoiceGroup>
                </Section>

                <div className="set-pair">
                    <Section title="Font size">
                        <Segmented label="Font size" options={FONT_SIZES} value={settings.fontSize || 'medium'} onChange={(id) => onUpdateSettings({ fontSize: id })} cols={3} />
                        {!phone && <p className="set-help set-chosen">Small suits a 1080p screen, medium a 2K screen, large a 4K screen.</p>}
                    </Section>
                    <Section title="Font">
                        <FontPicker value={settings.fontFamily || 'system'} onChange={(id) => onUpdateSettings({ fontFamily: id })} />
                    </Section>
                </div>
            </div>
        </>
    );
}
