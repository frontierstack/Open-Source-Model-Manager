'use strict';

// Per-request "reasoning effort" for the chat backends.
//
// There is no single lever that every model honors, so this module maps a
// user-facing effort ('off'|'low'|'medium'|'high') onto three layers, from
// strongest to weakest, and the caller sends ALL of them that apply:
//
//   native — gpt-oss (Harmony template): top-level `reasoning_effort` +
//            the same value mirrored into `chat_template_kwargs` (llama.cpp
//            master and sglang both accept the top-level field).
//   toggle — thinking-toggle families (Qwen3.x/QwQ, GLM-4.x/5, DeepSeek
//            V3.1+/R1-0528, Nemotron, Granite, MiniMax-M2, Kimi-K2-Thinking,
//            SmolLM3, EXAONE-4, Hunyuan, Seed-OSS, Ling/Ring, ERNIE-4.5,
//            "-thinking"/"-reasoning"/"-mtp" names): `chat_template_kwargs.
//            enable_thinking` (+ Granite's `thinking`, harmless elsewhere).
//            'off' → false; low/medium/high → true, plus a best-effort
//            token budget on llama.cpp only (`reasoning_budget_tokens` /
//            `thinking_budget_tokens` are parsed by llama.cpp master; unknown
//            keys are ignored there — sglang may 400 on unknown top-level
//            fields, so it never gets them). Seed-OSS reads the template kwarg
//            `thinking_budget`.
//   hint   — every model, every backend: a one-line system hint appended to
//            the runtime prelude. The universal fallback for models with no
//            template lever (Llama/Mistral/Gemma/Phi…), and reinforcement for
//            the others.
//
// `support` reports the strongest layer available for the model so the
// instance lists can advertise it. Nothing here talks to a backend; the chat
// stream merges `requestFields` / `templateKwargs` into its request body and
// retries once without them if the backend rejects the request.

const EFFORTS = new Set(['off', 'low', 'medium', 'high', 'xhigh']);
// Weakest → strongest. Used to map a level a model's template does not offer
// onto the nearest one it does (medium → high on a template with xhigh/high/
// low/off, xhigh → high on one that stops at high).
const EFFORT_ORDER = ['off', 'low', 'medium', 'high', 'xhigh'];

// llama.cpp reasoning budgets (tokens). `high` is unbounded (omitted).
const BUDGET_TOKENS = { low: 1536, medium: 6144 };

const HINTS = {
    off: 'Reasoning effort: OFF — do not think out loud; answer directly.',
    low: 'Reasoning effort: LOW — keep any internal deliberation to a few short sentences and answer directly.',
    medium: 'Reasoning effort: MEDIUM — think through the problem at a moderate level of detail, then answer.',
    high: 'Reasoning effort: HIGH — think carefully and thoroughly, verify your reasoning before answering.',
    xhigh: 'Reasoning effort: EXTRA HIGH — take as long as you need: explore alternatives, check every step and verify the result before answering.',
};

const NATIVE_RE = /gpt[-_ ]?oss/i;
const TOGGLE_RE = new RegExp([
    // Qwen3 and every later generation (Qwen4 …) — not Qwen2.
    'qwen\\s?-?(?:[3-9]|[1-9]\\d)', 'qwq',
    'glm[-_ ]?(?:4|5)', 'glm4', 'glm5',
    'deepseek[-_ ]?v3\\.[1-9]', 'deepseek[-_ ]?v3\\.\\d', 'deepseek[-_ ]?r1', 'deepseek[-_ ]?v3(?:$|[-_ ])',
    'nemotron', 'granite', 'minimax[-_ ]?m2', 'kimi[-_ ]?k2', 'smollm3', 'exaone[-_ ]?4',
    'hunyuan', 'seed[-_ ]?oss', '(?:^|[-_/ ])(?:ling|ring)[-_ ]', 'ernie[-_ ]?4\\.5',
    'gemma[^/]*think', '[-_ ]thinking', '[-_ ]reasoning', '[-_ ]mtp',
].join('|'), 'i');
const SEED_OSS_RE = /seed[-_ ]?oss/i;
const GRANITE_RE = /granite/i;
const DEFAULT_NO_THINK_RE = /qwen\s?[23]|qwen-?3|deepseek[-_ ]?r1|deepseek[-_ ]?v?3\.?\d*/i;

function normalizeEffort(v) {
    if (v == null) return null;
    const s = String(v).trim().toLowerCase();
    if (!s || s === 'default' || s === 'auto') return null;
    if (s === 'none' || s === 'disabled' || s === 'no') return 'off';
    if (s === 'min' || s === 'minimal') return 'low';
    if (s === 'max' || s === 'maximum' || s === 'x-high' || s === 'x_high' || s === 'extra-high' || s === 'extra_high' || s === 'extrahigh' || s === 'very-high' || s === 'veryhigh') return 'xhigh';
    return EFFORTS.has(s) ? s : null;
}

function detectEffortSupport(modelName) {
    const n = String(modelName || '');
    if (NATIVE_RE.test(n)) return 'native';
    if (TOGGLE_RE.test(n)) return 'toggle';
    return 'hint';
}

// Read the reasoning efforts a chat template accepts. Templates that take a
// `reasoning_effort` kwarg validate it against a literal list — Qwen4:
// `reasoning_effort not in ('xhigh', 'high', 'low', 'off')`; gpt-oss style
// templates compare against 'low'/'medium'/'high'. Returns the levels in
// EFFORT_ORDER order, or null when the template has no such kwarg (or only
// mentions it without a recognisable list).
function parseTemplateEfforts(template) {
    const t = String(template || '');
    if (!/reasoning_effort/.test(t)) return null;
    const found = new Set();
    const listRe = /reasoning_effort\s+(?:not\s+)?in\s*[(\[]([^)\]]{1,200})[)\]]/g;
    let m;
    while ((m = listRe.exec(t))) {
        for (const q of m[1].matchAll(/['"]([a-z_-]{2,12})['"]/gi)) {
            const v = normalizeEffort(q[1]);
            if (v) found.add(v);
        }
    }
    const sup = t.match(/[Ss]upported (?:reasoning )?efforts? (?:are|is)[: ]+([a-z ,_-]{2,80})/);
    if (sup) for (const w of sup[1].split(/,|\band\b|\bor\b/)) { const v = normalizeEffort(w.trim()); if (v) found.add(v); }
    // A plain comparison form: reasoning_effort == 'low'
    for (const q of t.matchAll(/reasoning_effort\s*==\s*['"]([a-z_-]{2,12})['"]/gi)) { const v = normalizeEffort(q[1]); if (v) found.add(v); }
    if (!found.size) return null;
    return EFFORT_ORDER.filter((e) => found.has(e));
}

// Nearest level a template offers. Ties go UP (the user asked for at least
// this much thinking): medium on [off, low, high, xhigh] → high.
function mapEffortToLevels(effort, levels) {
    if (!effort || !Array.isArray(levels) || !levels.length) return effort || null;
    if (levels.includes(effort)) return effort;
    const want = EFFORT_ORDER.indexOf(effort);
    if (effort === 'off') return levels.includes('off') ? 'off' : null;
    const thinking = levels.filter((l) => l !== 'off');
    if (!thinking.length) return null;
    let best = thinking[0]; let bestD = Infinity;
    for (const l of thinking) {
        const d = EFFORT_ORDER.indexOf(l) - want;
        const ad = Math.abs(d);
        if (ad < bestD || (ad === bestD && d > 0)) { best = l; bestD = ad; }
    }
    return best;
}

// Thinking flags sent together must agree, or a strict template raises
// (Qwen4: "Conflicting thinking settings: enable_thinking=false with
// reasoning_effort=high"). enable_thinking=false is the stronger statement
// (forced synthesis, utility calls, a model loaded with thinking off), so it
// wins: reasoning_effort becomes 'off' when the template offers it, else it
// is dropped. enable_thinking=true next to reasoning_effort=off loses the
// enable flag (the explicit effort was the user's choice).
function reconcileThinkingKwargs(kw, levels) {
    if (!kw || typeof kw !== 'object' || kw.reasoning_effort === undefined) return kw;
    if (kw.enable_thinking === false && kw.reasoning_effort !== 'off') {
        if (Array.isArray(levels) && levels.includes('off')) kw.reasoning_effort = 'off';
        else delete kw.reasoning_effort;
    } else if (kw.enable_thinking === true && kw.reasoning_effort === 'off') {
        delete kw.enable_thinking;
    }
    return kw;
}

/**
 * @param {object} o
 * @param {string[]|null} [o.templateEfforts]  levels the model's chat template accepts (parseTemplateEfforts)
 * @param {string} o.effort            'off'|'low'|'medium'|'high' (or raw; normalized here)
 * @param {string} o.modelName
 * @param {string} o.backend           'llamacpp'|'sglang'|other
 * @param {boolean} [o.loadedThinkingOff]  instance loaded with reasoning off (LLAMA_REASONING=off)
 * @param {function} [o.supportsNoThinkPrefix]  server.js modelSupportsNoThinkPrefix (default: local copy)
 */
// Efforts a model family's chat template is known to accept, for engines that
// do not expose their template (Strata has no /props): Qwen4's template takes
// reasoning_effort xhigh/high/low/off and RAISES on medium.
const KNOWN_TEMPLATE_EFFORTS = [
    { re: /qwen\s?-?4/i, levels: ['off', 'low', 'high', 'xhigh'] },
    // Mistral 5 Nano on Strata: low / high / max, none = off. Strata reads
    // off, medium (= high) and xhigh (= max) as those.
    { re: /nemo[-_ ]?chonk|mistral[-_ ]?5[-_ ]?nano/i, levels: ['off', 'low', 'high', 'xhigh'] },
];
function knownTemplateEfforts(modelName) {
    const hit = KNOWN_TEMPLATE_EFFORTS.find(k => k.re.test(String(modelName || '')));
    return hit ? hit.levels.slice() : null;
}

function buildEffortDirectives({ effort, modelName, backend, loadedThinkingOff = false, supportsNoThinkPrefix, templateEfforts = null } = {}) {
    if (!(Array.isArray(templateEfforts) && templateEfforts.length)) templateEfforts = knownTemplateEfforts(modelName);
    const requested = normalizeEffort(effort);
    const levels = Array.isArray(templateEfforts) && templateEfforts.length ? templateEfforts : null;
    const support = levels ? 'template' : detectEffortSupport(modelName);
    const out = { effort: requested, requested, support, levels, requestFields: {}, templateKwargs: {}, systemHint: null, noThinkPrefix: false, warnings: [] };
    if (!requested) return out;

    // The model's own template names its efforts: send exactly one of them
    // (mapped to the nearest offered level) and nothing that could contradict
    // it — no token budget, no enable_thinking unless the level is off and
    // the template has no 'off'.
    if (levels) {
        const mapped = mapEffortToLevels(requested, levels);
        out.effort = requested;
        out.sentLevel = mapped;
        out.systemHint = HINTS[mapped || requested] || null;
        if (mapped) {
            out.templateKwargs.reasoning_effort = mapped;
            if (mapped === 'off') out.templateKwargs.enable_thinking = false;
        } else if (requested === 'off') {
            out.templateKwargs.enable_thinking = false;
        }
        if (mapped && mapped !== requested) out.warnings.push(`model "${modelName}" offers efforts ${levels.join('/')} — "${requested}" sent as "${mapped}"`);
        if (requested === 'off') {
            const fn = typeof supportsNoThinkPrefix === 'function' ? supportsNoThinkPrefix : (m) => DEFAULT_NO_THINK_RE.test(String(m || ''));
            out.noThinkPrefix = !!fn(modelName);
        }
        return out;
    }

    // Below this line the model has no effort list of its own: xhigh is the
    // same request as high (unbounded budget), with a stronger hint.
    const e = requested === 'xhigh' ? 'xhigh' : requested;

    const isSglang = backend === 'sglang' || backend === 'vllm';
    const isLlama = backend === 'llamacpp' || !isSglang;
    out.systemHint = HINTS[e];

    if (support === 'native') {
        const level = e === 'off' ? 'low' : (e === 'xhigh' ? 'high' : e);
        out.requestFields.reasoning_effort = level;
        out.templateKwargs.reasoning_effort = level;
    } else if (support === 'toggle') {
        const on = e !== 'off';
        out.templateKwargs.enable_thinking = on;
        if (GRANITE_RE.test(String(modelName || ''))) out.templateKwargs.thinking = on;
        if (on && isLlama && BUDGET_TOKENS[e]) {
            out.requestFields.reasoning_budget_tokens = BUDGET_TOKENS[e];
            out.requestFields.thinking_budget_tokens = BUDGET_TOKENS[e];
        }
        if (on && SEED_OSS_RE.test(String(modelName || '')) && BUDGET_TOKENS[e]) {
            out.templateKwargs.thinking_budget = BUDGET_TOKENS[e];
        }
        if (on && loadedThinkingOff) {
            out.warnings.push(`model "${modelName}" was loaded with reasoning OFF (LLAMA_REASONING=off); re-enabling per request via enable_thinking (llama.cpp honors it; other backends may not)`);
        }
    }

    if (e === 'off') {
        const fn = typeof supportsNoThinkPrefix === 'function' ? supportsNoThinkPrefix : (m) => DEFAULT_NO_THINK_RE.test(String(m || ''));
        out.noThinkPrefix = !!fn(modelName);
    }
    return out;
}

// Names of every key the directives can put on a request body, so a caller
// can strip them on a backend rejection retry.
const EFFORT_REQUEST_KEYS = ['reasoning_effort', 'reasoning_budget_tokens', 'thinking_budget_tokens'];
const EFFORT_TEMPLATE_KEYS = ['reasoning_effort', 'enable_thinking', 'thinking', 'thinking_budget'];

function describeDirectives(d) {
    const keys = [
        ...Object.keys(d.requestFields || {}).map((k) => `${k}=${JSON.stringify(d.requestFields[k])}`),
        ...Object.keys(d.templateKwargs || {}).map((k) => `chat_template_kwargs.${k}=${JSON.stringify(d.templateKwargs[k])}`),
    ];
    if (d.sentLevel && d.requested && d.sentLevel !== d.requested) keys.push(`(asked ${d.requested})`);
    if (d.noThinkPrefix) keys.push('/no_think');
    if (d.systemHint) keys.push('hint');
    return keys.join(', ') || '(none)';
}

module.exports = {
    knownTemplateEfforts,
    normalizeEffort,
    detectEffortSupport,
    parseTemplateEfforts,
    mapEffortToLevels,
    reconcileThinkingKwargs,
    EFFORT_ORDER,
    buildEffortDirectives,
    describeDirectives,
    EFFORT_REQUEST_KEYS,
    EFFORT_TEMPLATE_KEYS,
    HINTS,
    BUDGET_TOKENS,
};
