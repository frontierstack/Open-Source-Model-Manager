/**
 * Answer styles (Settings, Chat): five ready-made pairs of temperature and
 * top P, and the small example that shows what they do. No React in here, so
 * node can run it on its own.
 *
 * Where the numbers come from (looked up on 2026-12-24):
 *  - Everyday 0.7 / 0.80 and Writing 1.0 / 0.95 are Qwen's own values for its
 *    3.5, 3.6, 3.8 and 4 models, answering directly and thinking first.
 *  - Coding: Qwen says 0.6 / 0.95 for precise coding, DeepSeek 0.0 and
 *    Mistral's coding model is shown at 0.15. 0.2 sits between them, below the
 *    0.3 to 0.7 where our local models were seen to cut long copied values short.
 *  - Exact 0.1 / 0.80: nearly always the likeliest word. Not 0, because Qwen
 *    warns that picking only the likeliest word can end in endless repetition.
 *  - Ideas 1.2 / 0.95: originality peaks around 1.3 in published tests, but
 *    small models start to miss instructions somewhere between 1.0 and 1.3.
 */
export const ANSWER_STYLES = [
    { id: 'exact', label: 'Exact', hint: 'Copying, numbers, facts', temperature: 0.1, topP: 0.8 },
    { id: 'coding', label: 'Coding', hint: 'Code, commands, data', temperature: 0.2, topP: 0.95 },
    { id: 'everyday', label: 'Everyday', hint: 'Questions and advice', temperature: 0.7, topP: 0.8, recommended: true },
    { id: 'writing', label: 'Writing', hint: 'Letters, stories, posts', temperature: 1, topP: 0.95 },
    { id: 'ideas', label: 'Ideas', hint: 'Names, brainstorming', temperature: 1.2, topP: 0.95 },
];

export const styleById = (id) => ANSWER_STYLES.find((s) => s.id === id) || ANSWER_STYLES.find((s) => s.recommended);

/** The settings a style stands for. `answerStyle` remembers the last one picked, for "Back to …". */
export const styleSettings = (id) => {
    const s = styleById(id);
    return { answerStyle: s.id, temperature: s.temperature, topP: s.topP };
};

/** Which style these values are, or 'custom'. The values decide, never the remembered name. */
export function styleOf(temperature, topP) {
    const near = (a, b) => Math.abs(a - b) < 0.005;
    const hit = ANSWER_STYLES.find((s) => near(s.temperature, temperature) && near(s.topP, topP));
    return hit ? hit.id : 'custom';
}

/** An unfinished sentence and what might come next. The scores are made up, the
 *  way they become chances is the real one. */
export const EXAMPLE_START = 'The sky today is';
const EXAMPLE_WORDS = [['blue', 5], ['clear', 4.6], ['cloudy', 4.2], ['hazy', 3.6], ['golden', 2.9], ['restless', 2.2], ['singing', 1.4]];

/**
 * What a language model does before every word: temperature turns the scores
 * into chances, then top P keeps the likeliest words until they add up to it.
 * → [{ word, before, chance, left }]: chance before the cut, after it, and
 * whether the word can still be picked.
 */
export function wordChances(temperature, topP) {
    const t = Math.max(temperature, 0.01); // 0 = always the likeliest word
    const best = Math.max(...EXAMPLE_WORDS.map(([, score]) => score));
    const weights = EXAMPLE_WORDS.map(([, score]) => Math.exp((score - best) / t));
    const total = weights.reduce((a, b) => a + b, 0);
    let sum = 0;
    const words = weights.map((w, i) => {
        const before = w / total;
        const left = i === 0 || sum < topP - 1e-9;
        sum += before;
        return { word: EXAMPLE_WORDS[i][0], before, left };
    });
    const kept = words.reduce((a, w) => a + (w.left ? w.before : 0), 0);
    return words.map((w) => ({ ...w, chance: w.left ? w.before / kept : 0 }));
}

/** One plain sentence for the chances above. */
export function describeChances(words) {
    const top = words[0].chance;
    if (top > 0.97) return 'Always the likeliest word. Ask twice and you get almost the same answer.';
    if (top > 0.7) return 'Nearly always the likeliest word. Steady and to the point.';
    if (top > 0.46) return 'Likely words with some variety. Natural and still reliable.';
    if (top > 0.38) return 'More variety in the wording. Livelier texts, so check facts and numbers.';
    if (top > 0.32) return 'Often picks surprising words. Good for ideas, more mistakes.';
    return 'Almost any word can come next. Answers may stop making sense.';
}
