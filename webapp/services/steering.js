'use strict';
/**
 * Steering: a message sent while a reply is running joins that reply.
 *
 * It used to wait until the reply was finished. Now the running turn reads it:
 * something to add at its next step, a change of direction at once. This file
 * decides what kind of message it is, when the work may be interrupted for it,
 * where a text can be cut, and what the model is told. server.js wires it into
 * the tool loop; nothing here touches the server's state.
 */

const turnRouting = require('./turnRouting');

// ── What kind of message is it? ─────────────────────────────────────────────
// redirect  stop, wrong, something else          → the work is interrupted
// adjust    how the work should be done          → the text being written is
// add       more to do                           → read at the next step
// neutral   a question, a fact, anything else    → read at the next step

// "can you…", "I think…": the request starts after it.
const POLITE = /^(?:(?:can|could|would|will) (?:you|we) (?!see\b|tell\b|explain\b)|i (?:think|guess|suggest) (?:that )?|(?:maybe|perhaps|kindly) )(?:please |maybe |just )?/i;
const FILLER = /^(?:ok(?:ay)?|hey|hi|oh|oops|ah|hmm+|um+|uh+|well|please|pls|so|right|alright|yeah|yes|yep|but|sorry|btw|by the way|cool|great|nice|thanks|thank you|perfect|good)(?![\p{L}'’-])[\s,.:;!–-]*/iu;

// Words that name a later moment make it an addition, whatever it starts with
// ("wait until you're done, then…", "don't forget the sources").
const LATER = new RegExp([
    String.raw`\b(?:when|once|after|as soon as|until) (?:you(?:['’]re| are|r)?|that(?:['’]?s| is)?|this(?: is)?|it(?:['’]?s| is)?|everything(?: is)?|the [\w-]+ is) ?(?:all )?(?:done|finish(?:ed)?|ready|through|completed?)\b`,
    String.raw`\bwhen (?:done|finished|ready|you (?:finish|get to|have (?:time|a moment)))\b`,
    String.raw`\bafter (?:that|this|you|it)\b`, String.raw`\bafterwards?\b`, String.raw`\bat the (?:very )?end\b`,
    String.raw`\b(?:don['’]?t|do not) forget\b`, String.raw`\bbefore you (?:finish|end|stop)\b`,
    String.raw`\bwenn du fertig bist\b`, String.raw`\bcuando (?:termines|acabes)\b`, String.raw`\bquand tu (?:as fini|auras fini)\b`,
].join('|'), 'i');

const word = (list) => new RegExp(`^(?:${list})(?![\\p{L}\\p{N}'’])`, 'iu');

const NOT_A_CHANGE = /^(?:no,? (?:it|that)['’]?s (?:fine|ok(?:ay)?|good|right)|no (?:problem|worries|rush|hurry)|no,? (?:go on|continue|keep going|carry on)|(?:don['’]?t|do not) (?:worry|stop)|just (?:checking|wondering|curious|asking|so you know|fyi)|i (?:mean|said) (?:that|it)['’]?s (?:fine|good|right|great)|not (?:bad|urgent|sure if))\b/i;

const REDIRECT_START = word([
    'stop', 'halt', 'cancel', 'abort', 'wait', 'pause', 'hold (?:on|up|it|off)', 'hang on', 'no', 'nope', 'nah', 'never ?mind', 'nvm',
    'forget (?:it|that|this|about|the|my|what)', 'scr(?:atch|ap) (?:it|that|this)', 'ignore (?:it|that|this|the|my)', 'actually', 'instead', 'rather',
    'wrong', 'switch', String.raw`not (?:it|that|this|the|like|what|in|with|for|a|an|my|those|these)`,
    String.raw`(?:that|this|it)(?:['’]?s| is) (?:not|wrong|incorrect|the wrong)`,
    String.raw`you(?:['’]?re| are) (?:wrong|doing it wrong|on the wrong|looking at the wrong|using the wrong)`,
    String.raw`i (?:meant|mean|said|asked|wanted|didn['’]?t|don['’]?t|do not|did not)`,
    String.raw`let['’]?s (?:not|stop|switch|change|go with|try something)`, 'change of plans?',
    '(?:a )?different (?:idea|plan|approach|direction)', '(?:a )?new (?:plan|direction)', 'enough', 'quit', 'undo', 'revert', 'go back',
    String.raw`i(?:['’]?ve| have)? changed my mind`, String.raw`you(?:['’]?ve| have)? misunderstood`, String.raw`not [\w+#.-]+,`,
    // German, Spanish, French
    'stopp', 'warte', 'nein', 'nicht', 'doch nicht', 'stattdessen', 'lieber', 'falsch', 'vergiss', 'abbrechen', 'eigentlich',
    'espera', 'mejor', 'en (?:vez|lugar)', 'olvida', 'cancela', 'detente',
    'arr[êe]te', 'attends', 'non', 'plut[ôo]t', 'oublie', 'annule',
].join('|'));

const ADD_START = word([
    'also', 'and', 'add', 'plus', 'additionally', 'in addition', 'as well', 'then', 'next', 'finally', 'lastly', 'last thing',
    'one (?:more|other|last)', 'another', 'additional', 'include', 'append', 'insert', 'put in', 'throw in', 'remember', 'make sure',
    'ensure', 'be sure', String.raw`(?:can|could|would|will) you (?:please )?(?:also|add|include|then)`,
    String.raw`(?:i|we)(?:['’]?d| would| will)? (?:also|like (?:you )?(?:to )?(?:also|add))`, String.raw`i (?:also )?(?:need|want) (?:you to )?(?:also|add)`,
    'on top of (?:that|it)', 'besides', 'maybe (?:also|add)', String.raw`it(?:['’]?d| would) be (?:nice|good|great|cool|helpful)`,
    'auch', 'außerdem', 'ausserdem', 'zusätzlich', 'und', 'dann', 'danach', 'füge', 'noch',
    'también', 'tambien', 'además', 'ademas', 'luego', 'después', 'despues', 'añade', 'agrega',
    'aussi', 'également', 'et', 'puis', 'ensuite', 'ajoute', 'de plus',
].join('|'));

const LANGUAGES = 'english|german|french|spanish|italian|portuguese|dutch|polish|russian|ukrainian|chinese|japanese|korean|arabic|hindi|turkish|swedish|deutsch|englisch|espa[ñn]ol|ingl[ée]s|fran[çc]ais|anglais';
const FORMS = 'python|javascript|typescript|rust|go|java|kotlin|swift|c\\+\\+|c#|bash|powershell|sql|markdown|json|yaml|csv|html|a table|tables?|bullets?|bullet points|plain|simple|short|one|two|three|metric|imperial|euros?|dollars?|dark|light';
const ADJUST_START = word([
    String.raw`make (?:it|this|that|them|these|those|the|everything|each|all)`, String.raw`keep (?:it|this|that|the|them|everything)`,
    'use', 'do (?:it|this|that) (?:in|with|without|as|like)', String.raw`don['’]?t`, 'do not', 'avoid', 'skip', 'leave (?:out|it|that)',
    'remove', 'drop', 'delete', 'without', 'only', 'just', 'focus', 'stick (?:to|with)', 'limit', 'change', 'replace', 'rename',
    'swap', 'turn (?:it|this|that)', 'convert', 'translate', 'shorten', 'simplify', 'go (?:with|for|deeper)',
    'first', 'start (?:with|by|from)', 'before (?:that|this|you (?:start|do|go|continue))', 'make an? [^.!?]{1,40} first',
    '(?:you|we|it|this|that|they) should', String.raw`i(?:['’]?d| would) (?:prefer|rather|like it)`, 'i (?:prefer|want (?:it|this|that|them|the))',
    String.raw`(?:answer|respond|reply|write|speak|explain|say|give|put|format|show|do)(?: \S+){0,4} (?:in|as|like|without)`,
    `in (?:${LANGUAGES}|${FORMS})`,
    String.raw`(?:much |a (?:bit|lot|little) )?(?:shorter|longer|simpler|briefer|smaller|bigger|larger|darker|lighter|brighter|more|less|fewer)`,
    'too (?:long|short|much|many|complicated|technical|simple|small|big|slow|formal|verbose|detailed|dark|bright)', 'no more',
    'be (?:more|less|brief|concise|specific|short|quick|careful)', '(?:it|that|this|they) (?:should|must|has to|have to|needs to|need to|shouldn[\'’]?t)',
    'mach (?:es|das)', `auf (?:deutsch|englisch)`, 'kürzer', 'länger', 'einfacher', 'ohne', 'nur', 'benutze', 'verwende', 'nimm',
    'hazlo', 'en español', 'más (?:corto|largo|simple)', 'sin', 'solo', 'usa',
    'fais(?:-| )le', 'en français', 'plus (?:court|long|simple)', 'sans', 'seulement', 'utilise',
].join('|'));

// "The second date is wrong": the text being written needs it now.
const ADJUST_ANY = /\b(?:is|are|was|were|looks?|seems?) (?:still )?(?:wrong|incorrect|outdated|broken|not (?:right|correct)|missing)\b/i;
const REDIRECT_ANY = /\binstead(?: of)?\b|\brather than\b|\bnot .{1,40}\bbut\b|\bwrong (?:file|page|one|version|repo|site|link|year|way|model|person|company|place|folder|direction)\b|\bstop (?:that|this|it|doing|looking|searching|reading|writing|using)\b|\bchange (?:it |that |this )?to\b|\bswitch to\b/i;
const ADD_ANY = /\b(?:also|as well|too)\b[\s.!)]*$|\b(?:now|then|and|please) (?:also|add|include)\b|\balso (?:add|include|check|look|do|make|give|show|list|mention|find|compare|write|create|test|run|explain|cover|use|need|want)\b/i;
// "Why did you use X instead of Y?" asks about the work, it does not change it.
const ASKS = /^(?:why|what|which|how|who|when|where|is|are|was|were|did|does|do you|have you|has)\b/i;

function classify(text) {
    let t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!t) return 'neutral';
    if (LATER.test(t)) return 'add';
    for (let i = 0; i < 5; i++) {
        const next = t.replace(FILLER, '').replace(POLITE, '');
        if (next === t || !next.trim()) break;
        t = next;
    }
    // "Actually, also add…" adds; "actually use…" changes.
    const plain = t.replace(/^(?:actually|wait|oh)[\s,.:;!–-]+(?=(?:also|add|and|one more|can you also|could you also)\b)/i, '');
    if (NOT_A_CHANGE.test(plain)) return 'neutral';
    if (REDIRECT_START.test(plain) || (REDIRECT_ANY.test(plain) && !ASKS.test(plain))) return 'redirect';
    if (ADD_START.test(plain)) return 'add';
    if (ADD_ANY.test(plain)) return 'add';
    if (ADJUST_START.test(plain) || (ADJUST_ANY.test(plain) && !ASKS.test(plain))) return 'adjust';
    return 'neutral';
}

// ── Where does the message go? ──────────────────────────────────────────────

/**
 * steer: into the running reply. parallel: its own subject, and the model has a
 * free slot. queue: a separate piece of work, better as its own turn after this.
 */
function route({ text = '', hasFiles = false, now = false, previousText = '', partialReply = '', freeSlots = 0, substantial = false } = {}) {
    const kind = classify(text);
    if (now) return { route: 'steer', kind, urgent: true, why: 'asked to be read now' };
    if (kind !== 'neutral' || hasFiles) return { route: 'steer', kind, urgent: kind === 'redirect', why: kind };
    const f = turnRouting.classifyFollowUp({ message: text, previousMessage: previousText, partialReply });
    if (f.followUp) return { route: 'steer', kind, urgent: false, why: f.reason };
    if (freeSlots > 0) return { route: 'parallel', kind, urgent: false, why: 'another subject, and a slot is free' };
    if (substantial) return { route: 'queue', kind, urgent: false, why: 'a separate task' };
    return { route: 'steer', kind, urgent: false, why: 'short' };
}

// ── When may the running work be interrupted? ───────────────────────────────

const READING_GRACE_MS = 4000;    // the backend has only just been asked
const THINKING_GRACE_MS = 15000;  // a thought this young costs little to redo

/**
 * What to do with a waiting message during one request to the model.
 *   now       interrupt at once
 *   sentence  let the sentence being written end first
 *   wait      leave it for the end of this step
 * phase: reading | thinking | text | call (a tool call is being written)
 * shown: this reply already has text or tool calls on screen
 */
function cutRule({ kind = 'neutral', urgent = false, phase = 'reading', shown = false, roundMs = 0 } = {}) {
    if (urgent || kind === 'redirect') return phase === 'text' ? 'sentence' : 'now';
    if (phase === 'reading') return kind === 'adjust' || roundMs < READING_GRACE_MS ? 'now' : 'wait';
    // Nothing on screen yet: the message simply belongs to the request.
    if (phase === 'thinking' && !shown && roundMs < THINKING_GRACE_MS) return 'now';
    if (kind === 'adjust') return phase === 'text' ? 'sentence' : phase === 'thinking' ? 'now' : 'wait';
    return 'wait';
}

// ── Cutting a text ──────────────────────────────────────────────────────────

const insideFence = (t) => ((String(t).match(/^[ \t]*(?:```|~~~)/gm) || []).length % 2) === 1;
const DANGLING = /(?:^|\n)[ \t]*(?:\d{1,3}[.)]|[-*+]|#{1,6}|>)[ \t]*$/;

/** Does the text stop at the end of a sentence or line? */
function endsCleanly(text) {
    const t = String(text || '');
    if (!t.trim()) return true;
    if (insideFence(t)) return /\n[ \t]*$/.test(t);
    if (DANGLING.test(t)) return false;
    return /\n\s*$/.test(t) || /[.!?…:;]["'”’)\]*_`]*\s*$/.test(t);
}

/**
 * Where the first sentence (or line) that is still open at `from` ends: the
 * index behind it, or -1 while it is being written.
 */
function sentenceEnd(text, from = 0) {
    const t = String(text || '');
    if (endsCleanly(t.slice(0, from))) return from;
    const re = /\n|[.!?…:;]["'”’)\]*_`]*(?=\s|$)/g;
    re.lastIndex = Math.max(0, from - 4);   // the mark may already be there
    for (let m; (m = re.exec(t));) {
        const end = m.index + m[0].length;
        if (end >= from && endsCleanly(t.slice(0, end))) return end;
    }
    return -1;
}

/** The text as it is kept: no loose list marker, no open code block or bold. */
function tidyCut(text) {
    let t = String(text || '');
    if (!t.trim()) return '';
    if (insideFence(t)) return `${t.replace(/\s+$/, '')}\n\`\`\``;
    t = t.replace(DANGLING, '');
    const clean = endsCleanly(t);
    t = t.replace(/\s+$/, '');
    const line = t.slice(t.lastIndexOf('\n') + 1);
    if (clean && /^\s*(?:```|~~~)/.test(line)) return t;
    if (((line.match(/`/g) || []).length % 2) === 1) t += '`';
    if (((line.match(/\*\*/g) || []).length % 2) === 1) t = /\*\*$/.test(t) ? t.slice(0, -2).replace(/\s+$/, '') : `${t}**`;
    return clean ? t : `${t} …`;
}

/** A long text keeps its start and its end; the user's own words come last. */
function fitText(text, cap) {
    const t = String(text || '');
    if (t.length <= cap) return t;
    const tail = Math.round(cap * 0.3);
    return `${t.slice(0, cap - tail)}\n[… ${(t.length - cap).toLocaleString('en-US')} characters left out here …]\n${t.slice(-tail)}`;
}

// ── What the model is told ──────────────────────────────────────────────────

const WHEN = {
    start: 'The user sent this right after the request above. Both belong together: answer them as one.',
    steps: 'The user sent this while you were working. Your steps and their results above still count.',
    cut: 'The user sent this while you were writing, so your text stopped where it is above. They have read it.',
    thinking: 'The user sent this while you were thinking about the next step. Your steps and their results above still count.',
    answered: 'Your answer above is finished and on the user\'s screen. The user sent this meanwhile.',
};
const WHAT = {
    redirect: 'It changes the direction. Follow it from here on: keep what is still useful, drop the rest, and do not go back to the old plan.',
    adjust: 'It changes how the work should be done. Apply it from here on and put right what you already made. If the text above no longer fits, write that part again the way it asks.',
    add: 'It adds to the work. First say in one short line that you have noted it. Then finish what you are doing, and do the addition before you end this reply.',
    neutral: 'If it changes the work, follow it. If it adds something, say in one short line that you have noted it and do it before you end this reply. If it is a question, answer it in a line or two, then go on with the work.',
};
const DONE = 'Do what it asks now, building on what is there.';
const ALWAYS = 'Do not start over, and do not repeat text the user has already read.';

/**
 * The waiting messages as one user message.
 * where: start | steps | cut | thinking | answered
 * stopped: names of tool calls that were stopped for it
 */
function modelMessage(items, { where = 'steps', stopped = [] } = {}) {
    const list = (items || []).filter(Boolean);
    const texts = list.map((i) => String(i.text || '').trim()).filter(Boolean);
    const order = ['redirect', 'adjust', 'neutral', 'add'];
    const kind = list.map((i) => i.kind || 'neutral').sort((a, b) => order.indexOf(a) - order.indexOf(b))[0] || 'neutral';
    const names = [...new Set(stopped.filter(Boolean))];
    const parts = [WHEN[where] || WHEN.steps];
    if (names.length) parts.push(`${names.length === 1 ? `Your ${names[0]} call was` : `Your calls (${names.join(', ')}) were`} stopped for it: do not assume ${names.length === 1 ? 'it' : 'they'} finished.`);
    if (where !== 'start') parts.push(where === 'answered' ? DONE : WHAT[kind], ALWAYS);
    return `${texts.join('\n\n')}\n\n[SYSTEM: ${parts.join(' ')}]`;
}

// ── The messages waiting for one running turn ───────────────────────────────

function createInbox() {
    let waiting = [];
    let open = true;
    const listeners = new Set();
    const tell = (item) => { for (const fn of [...listeners]) { try { fn(item); } catch (_) { /* a listener must not stop the others */ } } };
    const when = (test) => {
        let off = () => {};
        const promise = new Promise((resolve) => {
            if (test()) { resolve(true); return; }
            const fn = () => { if (test()) { listeners.delete(fn); resolve(true); } };
            listeners.add(fn);
            off = () => listeners.delete(fn);
        });
        return { promise, cancel: () => off() };
    };
    const inbox = {
        add(item) { if (!open) return false; waiting.push(item); tell(item); return true; },
        remove(id) { const i = waiting.findIndex((x) => x.id === id); return i < 0 ? null : waiting.splice(i, 1)[0]; },
        /** "Now": interrupt the work for this message. */
        hurry(id) { const item = waiting.find((x) => x.id === id); if (!item) return null; item.urgent = true; tell(item); return item; },
        list: () => waiting.slice(),
        size: () => waiting.length,
        urgent: () => waiting.some((x) => x.urgent),
        /** Anything but an addition, which is content to come last. */
        pressing: () => waiting.some((x) => x.urgent || x.kind !== 'add'),
        take() { const all = waiting; waiting = []; return all; },
        /** No more messages; what is still waiting is handed back. */
        close() { open = false; return inbox.take(); },
        isOpen: () => open,
        on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        whenAny: () => when(() => waiting.length > 0),
        whenUrgent: () => when(() => inbox.urgent()),
        whenPressing: () => when(() => inbox.pressing()),
    };
    return inbox;
}

module.exports = { classify, route, cutRule, endsCleanly, sentenceEnd, tidyCut, insideFence, fitText, modelMessage, createInbox };
