import React, { useMemo, useState } from 'react';
import { ChevronDown, Code2, MessageCircle, PenLine, SlidersHorizontal, Sparkles, Target, Undo2 } from 'lucide-react';
import { ANSWER_STYLES, EXAMPLE_START, describeChances, styleById, styleOf, styleSettings, wordChances } from '../../utils/answerStyles';
import { Choice, ChoiceGroup, Section, Slider, Tick } from './SettingsParts';

const ICONS = { exact: Target, coding: Code2, everyday: MessageCircle, writing: PenLine, ideas: Sparkles };
const STYLE_IDS = ANSWER_STYLES.map((s) => s.id);

const percent = (chance) => (chance > 0 && chance < 0.01 ? '<1%' : `${Math.round(chance * 100)}%`);

/** The next word of an example sentence, with the chance of every candidate. */
function NextWord({ words }) {
    const out = words.filter((w) => !w.left).map((w) => w.word);
    const text = `Example: ${EXAMPLE_START}, ${words.filter((w) => w.left).map((w) => `${w.word} ${percent(w.chance)}`).join(', ')}.`
        + (out.length ? ` Can no longer be picked: ${out.join(', ')}.` : '');
    return (
        <div className="next-word" role="img" aria-label={text}>
            <div className="next-word-start">{EXAMPLE_START} <span>…</span></div>
            {words.map((w) => (
                <div key={w.word} className={`next-word-row ${w.left ? '' : 'is-out'}`}>
                    <span className="next-word-name">{w.word}</span>
                    <span className="next-word-bar" style={{ '--chance': w.left ? w.chance : w.before }} />
                    <span className="next-word-n">{w.left ? percent(w.chance) : 'left out'}</span>
                </div>
            ))}
        </div>
    );
}

/** How freely the model picks its words: ready-made styles, what they do, and the two values behind them. */
export default function AnswerStyle({ temperature, topP, lastStyle, onChange }) {
    const style = styleOf(temperature, topP);
    const custom = style === 'custom';
    const [tuning, setTuning] = useState(custom);
    const words = useMemo(() => wordChances(temperature, topP), [temperature, topP]);
    const back = styleById(lastStyle);

    return (
        <Section
            title="Answer style"
            help="How freely the model picks its words. Steady suits facts and code, free suits texts and ideas."
            aside={custom && <span className="set-pill">Custom</span>}
        >
            <ChoiceGroup label="Answer style" className="style-picks" ids={STYLE_IDS} value={style} onChange={(id) => onChange(styleSettings(id))}>
                {ANSWER_STYLES.map((s) => {
                    const Icon = ICONS[s.id];
                    return (
                        <Choice key={s.id} id={s.id} className="pick style-pick">
                            <span className="pick-icon"><Icon strokeWidth={1.75} /></span>
                            <span className="pick-text">
                                <span className="pick-name">{s.label}{s.recommended && <span className="set-pill">Recommended</span>}</span>
                                <span className="pick-hint">{s.hint}</span>
                            </span>
                            <Tick />
                        </Choice>
                    );
                })}
            </ChoiceGroup>

            <div className="style-panel">
                <div className="style-explain">
                    <div className="style-words">
                        <p className="style-sum" aria-live="polite">{describeChances(words)}</p>
                        <p className="set-help">The model writes one word at a time. Each time it has several candidates, some more likely than others, and draws one. The style decides how strongly the likely ones are favored.</p>
                    </div>
                    <NextWord words={words} />
                </div>
                <button type="button" className="style-tune-toggle" aria-expanded={tuning} onClick={() => setTuning((v) => !v)}>
                    <SlidersHorizontal strokeWidth={1.75} />
                    <span>Fine-tune</span>
                    <span className="style-tune-now">temperature {temperature.toFixed(2)}, top P {topP.toFixed(2)}</span>
                    <ChevronDown className="style-tune-chev" strokeWidth={2} />
                </button>
                {tuning && (
                    <div className="style-tune">
                        <Slider
                            label="Randomness (temperature)" value={temperature} shown={temperature.toFixed(2)} min={0} max={2} step={0.05}
                            low="Likeliest word only" high="Unlikely words too"
                            onChange={(v) => onChange({ temperature: v })}
                        />
                        <Slider
                            label="Shortlist (top P)" value={topP} shown={topP.toFixed(2)} min={0.05} max={1} step={0.01}
                            low="A few likely words" high="Every word"
                            onChange={(v) => onChange({ topP: v })}
                        />
                        {custom && (
                            <button type="button" className="ui-btn ui-btn-secondary style-back" onClick={() => onChange(styleSettings(back.id))}>
                                <Undo2 />Back to {back.label}
                            </button>
                        )}
                    </div>
                )}
            </div>
        </Section>
    );
}
