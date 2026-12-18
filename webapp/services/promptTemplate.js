'use strict';
// A template attached to a system prompt (persona): code the model's output
// has to follow. What "follow" means depends on what the template is:
//
//   html, drawn from a data object   → create_report fills that object; the
//                                      page's own code draws it (mode "data")
//   html with sections / placeholders → fill_template, part by part, each part
//                                      checked against the original ("parts")
//   markdown / plain text             → the headings, labels and table columns
//                                      of the reply are compared ("text")
//   json                              → the reply's keys are compared ("json")
//
// Pure: no I/O. server.js decides where the result goes.

const TX = require('./templateExact');
const RB = require('./reportBuilder');

const MAX_TEMPLATE_CHARS = 2 * 1024 * 1024;
const TEXT_PROMPT_CHARS = Math.max(2000, parseInt(process.env.PROMPT_TEMPLATE_TEXT_CHARS || '24000', 10) || 24000);
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const norm = (s) => String(s || '').toLowerCase().replace(/[*_`~]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function parseJson(text) {
    const t = String(text || '').trim();
    if (!/^[[{]/.test(t)) return undefined;
    try { return JSON.parse(t); } catch (_) { /* next */ }
    try { return require('json5').parse(t); } catch (_) { return undefined; }
}

function kindOf(code, name = '') {
    const t = String(code || '').trim();
    const ext = (String(name).match(/\.([a-z0-9]+)$/i) || [])[1] || '';
    if (/^html?$/i.test(ext) || /<!DOCTYPE html|<html[\s>]|<body[\s>]|<style[\s>]/i.test(t) || (/^</.test(t) && (t.match(/<\/[a-z][\w-]*>/gi) || []).length >= 6)) return 'html';
    if (/^json$/i.test(ext) || parseJson(t) !== undefined) return 'json';
    if (/^(?:md|markdown)$/i.test(ext) || /^#{1,6}\s+\S/m.test(t) || /^\s*\|.+\|\s*\n\s*\|?\s*:?-{2,}/m.test(t)) return 'markdown';
    return 'text';
}

// A value the author left to be filled: {{x}}, [X], <x>, …
const BLANK = /\{\{[^{}]*\}\}|\[[A-Z][A-Z0-9 _/.-]{1,40}\]|<[a-z][a-z0-9 _-]{1,40}>|\.{3}|…|_{3,}/;
const anyBlank = (s) => BLANK.test(String(s || ''));

// The fixed points of a text template, in order.
function anchorsOf(text) {
    const lines = String(text || '').replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, ' ')).split('\n');
    const out = [];
    const labels = [];
    lines.forEach((raw, i) => {
        const line = raw.trimEnd();
        const h = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
        if (h) { out.push({ type: 'heading', level: h[1].length, text: h[2].trim(), free: anyBlank(h[2]), line: i }); return; }
        // A setext heading: text over === or ---.
        if (/^\s{0,3}(?:={3,}|-{3,})\s*$/.test(line) && i > 0 && lines[i - 1].trim() && !/^\s*[-*|#>]/.test(lines[i - 1]) && lines[i - 1].trim().length < 90 && (i < 2 || !lines[i - 2].trim())) {
            out.push({ type: 'heading', level: line.trim()[0] === '=' ? 1 : 2, text: lines[i - 1].trim(), free: anyBlank(lines[i - 1]), line: i - 1 });
            return;
        }
        if (/^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line) && i > 0 && lines[i - 1].includes('|')) {
            const cols = lines[i - 1].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
            if (cols.length >= 2) out.push({ type: 'table', cols, free: cols.some(anyBlank), line: i - 1 });
            return;
        }
        const l = line.match(/^\s*(?:[-*•]\s+)?(?:\*\*|__)?([A-Z][\p{L}\p{N} /&()'’.-]{1,48}?)(?:\*\*|__)?\s*:(?:\*\*|__)?(?=\s|$)/u);
        if (l && !/^https?$/i.test(l[1])) labels.push({ type: 'label', text: l[1].trim(), free: false, line: i });
    });
    // A lone "Note:" is prose; a run of labels is a form.
    if (labels.length >= 2) out.push(...labels);
    return out.sort((a, b) => a.line - b.line);
}

// { applies, attempted, ok, issues:[…] } — applies:false when the template has
// nothing fixed to compare with.
function checkText(template, answer) {
    const T = anchorsOf(template), A = anchorsOf(answer);
    const fixedH = T.filter(x => x.type === 'heading' && !x.free);
    const fixedL = T.filter(x => x.type === 'label');
    const tTables = T.filter(x => x.type === 'table' && !x.free);
    if (fixedH.length + fixedL.length + tTables.length < 2) return { applies: false, attempted: false, ok: true, issues: [] };
    const aH = A.filter(x => x.type === 'heading'), aL = A.filter(x => x.type === 'label'), aT = A.filter(x => x.type === 'table');
    const has = (list, x) => list.find(y => norm(y.text) === norm(x.text));
    const foundH = fixedH.filter(x => has(aH, x)), foundL = fixedL.filter(x => has(aL, x) || has(aH, x));
    const key = (cols) => cols.map(norm).join('|');
    const foundT = tTables.filter(t => aT.some(a => key(a.cols) === key(t.cols)));
    const total = fixedH.length + fixedL.length + tTables.length;
    const found = foundH.length + foundL.length + foundT.length;
    const attempted = found / total >= 0.4 || (fixedH.length >= 2 && foundH.length >= 2);
    const issues = [];
    const missH = fixedH.filter(x => !has(aH, x));
    if (missH.length) {
        // Present, but as a label or bold line instead of a heading?
        const demoted = missH.filter(x => new RegExp(`^\\s*(?:\\*\\*|__)?${x.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'im').test(String(answer)));
        const gone = missH.filter(x => !demoted.includes(x));
        if (gone.length) issues.push(`missing or reworded heading${gone.length > 1 ? 's' : ''}: ${gone.slice(0, 10).map(x => `"${'#'.repeat(x.level)} ${x.text}"`).join(', ')}`);
        if (demoted.length) issues.push(`written as plain text instead of a heading: ${demoted.slice(0, 8).map(x => `"${'#'.repeat(x.level)} ${x.text}"`).join(', ')}`);
    }
    const wrongLevel = foundH.map(x => ({ x, a: has(aH, x) })).filter(p => p.a.level !== p.x.level);
    if (wrongLevel.length) issues.push(`wrong heading level: ${wrongLevel.slice(0, 8).map(p => `"${p.x.text}" is ${'#'.repeat(p.x.level)} in the template, ${'#'.repeat(p.a.level)} in yours`).join('; ')}`);
    const fixedSet = new Set(fixedH.map(x => norm(x.text)));
    const freeLevels = new Set(T.filter(x => x.type === 'heading' && x.free).map(x => x.level));
    const extraH = aH.filter(x => !fixedSet.has(norm(x.text)) && !freeLevels.has(x.level));
    if (extraH.length && fixedH.length) issues.push(`heading${extraH.length > 1 ? 's' : ''} that the template does not have: ${extraH.slice(0, 8).map(x => `"${x.text}"`).join(', ')}`);
    const order = aH.map(x => norm(x.text)).filter(x => fixedSet.has(x));
    const want = fixedH.map(x => norm(x.text)).filter(x => order.includes(x));
    const uniq = (l) => l.filter((x, i) => l.indexOf(x) === i);
    if (uniq(order).join('|') !== uniq(want).join('|')) issues.push(`the sections are out of order — the template's order is: ${fixedH.map(x => x.text).join(' → ')}`);
    const missL = fixedL.filter(x => !has(aL, x) && !has(aH, x));
    if (missL.length) issues.push(`missing or reworded label${missL.length > 1 ? 's' : ''}: ${missL.slice(0, 12).map(x => `"${x.text}:"`).join(', ')}`);
    for (const t of tTables) {
        if (aT.some(a => key(a.cols) === key(t.cols))) continue;
        const near = aT.map(a => ({ a, n: a.cols.filter(c => t.cols.map(norm).includes(norm(c))).length })).sort((p, q) => q.n - p.n)[0];
        if (near && near.n >= 1) issues.push(`a table's columns were changed. The template's are: ${t.cols.join(' | ')} — yours: ${near.a.cols.join(' | ')}`);
        else issues.push(`the table with the columns ${t.cols.join(' | ')} is missing`);
    }
    const left = [...new Set(String(answer).match(/\{\{[^{}]*\}\}/g) || [])];
    if (left.length && /\{\{[^{}]*\}\}/.test(String(template))) issues.push(`still not filled in: ${left.slice(0, 8).join(' ')}`);
    return { applies: true, attempted, ok: issues.length === 0, issues, found, total };
}

// The JSON a reply carries: a fenced block, else the outermost object/array.
function jsonIn(answer) {
    const s = String(answer || '');
    for (const m of s.matchAll(/```(?:json|json5)?\s*\n([\s\S]*?)```/gi)) { const v = parseJson(m[1]); if (v !== undefined) return v; }
    const whole = parseJson(s);
    if (whole !== undefined) return whole;
    const a = s.search(/[[{]/);
    if (a < 0) return undefined;
    const b = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
    return b > a ? parseJson(s.slice(a, b + 1)) : undefined;
}
function checkJson(template, answer) {
    const T = parseJson(template);
    if (T === undefined) return { applies: false, attempted: false, ok: true, issues: [] };
    const A = jsonIn(answer);
    if (A === undefined) return { applies: true, attempted: false, ok: false, issues: ['the reply holds no JSON that parses'] };
    const missing = [], extra = [], wrong = [];
    const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
    const walk = (t, a, p) => {
        if (Array.isArray(t)) { if (!Array.isArray(a)) { wrong.push(`${p || 'root'} must be an array`); return; } if (t.length && isObj(t[0])) a.slice(0, 20).forEach((x, i) => walk(t[0], x, `${p}[${i}]`)); return; }
        if (isObj(t)) {
            if (!isObj(a)) { wrong.push(`${p || 'root'} must be an object`); return; }
            for (const k of Object.keys(t)) { const q = p ? `${p}.${k}` : k; if (!(k in a)) missing.push(q); else walk(t[k], a[k], q); }
            for (const k of Object.keys(a)) if (!(k in t) && Object.keys(t).length) extra.push(p ? `${p}.${k}` : k);
            return;
        }
        // A sample value fixes the type, except where it is itself a blank.
        if (t !== null && a !== null && typeOf(t) !== typeOf(a) && !(typeof t === 'string' && (t === '' || anyBlank(t)))) wrong.push(`${p} must be a ${typeOf(t)}`);
    };
    walk(T, A, '');
    const issues = [];
    if (missing.length) issues.push(`missing key${missing.length > 1 ? 's' : ''}: ${missing.slice(0, 15).join(', ')}`);
    if (extra.length) issues.push(`key${extra.length > 1 ? 's' : ''} the template does not have: ${extra.slice(0, 15).join(', ')}`);
    if (wrong.length) issues.push(`wrong type: ${wrong.slice(0, 10).join('; ')}`);
    return { applies: true, attempted: true, ok: issues.length === 0, issues };
}

// What an attached template is and how it will be enforced.
// → { kind, mode, name, chars, strict, title, summary, parts?, fields?, warnings, html? }
function analyze(code, { name = '', strict = true } = {}) {
    const raw = String(code || '');
    const kind = kindOf(raw, name);
    const warnings = [];
    const base = { kind, name: String(name || '').slice(0, 120), chars: raw.length, strict: strict !== false };
    if (!raw.trim()) return { ...base, mode: 'none', summary: 'empty', warnings };
    if (raw.length > MAX_TEMPLATE_CHARS) return { ...base, mode: 'none', summary: 'larger than 2 MB', warnings: ['The template is larger than 2 MB and cannot be used.'] };
    if (kind === 'html') {
        const closed = TX.closeRunawayComments(raw);
        if (closed.fixed) warnings.push('A comment near the top of the template is never closed (no "-->"). As written, a browser ignores everything up to the next "-->" — here that takes the page\'s <head> and CSS with it. It is closed for you whenever a report is built; add the missing "-->" to the template to fix it for good.');
        const html = closed.html;
        const info = RB.analyzeTemplate(html);
        if (info.kind === 'data') {
            return { ...base, mode: 'data', html, title: info.title, summary: `HTML page drawn from its ${info.data.name} object — the model fills in that object, the page's own code draws it`, dataName: info.data.name, warnings };
        }
        if (base.strict || info.kind === 'plain') {
            const split = TX.splitTemplate(html);
            const s = TX.summary(split);
            if (!split.parts.length) return { ...base, mode: 'none', html, summary: 'no content to fill in was found', warnings: [...warnings, 'Nothing fillable was found in this page (no sections, no {{placeholders}}).'] };
            if (!s.css) warnings.push('The template has no <style> block, so the report will have no design of its own.');
            return { ...base, mode: 'parts', html, title: split.title, summary: `HTML page · ${s.parts.length} part${s.parts.length === 1 ? '' : 's'} · ${s.blanks} blank${s.blanks === 1 ? '' : 's'} to fill · ${s.classes} classes, ${Math.round(s.css / 1024)} KB of CSS and ${s.scripts} script${s.scripts === 1 ? '' : 's'} kept byte for byte`, parts: s.parts, fields: split.glueFields, warnings };
        }
        return { ...base, mode: 'sections', html, title: info.title, summary: `HTML page · ${info.headings.length} sections — the design is kept; each section's content is written freely`, sections: info.headings, warnings };
    }
    if (kind === 'json') {
        const v = parseJson(raw);
        const keys = isObj(v) ? Object.keys(v) : Array.isArray(v) && isObj(v[0]) ? Object.keys(v[0]) : [];
        return { ...base, mode: 'json', summary: `JSON · ${keys.length} top-level key${keys.length === 1 ? '' : 's'}${keys.length ? `: ${keys.slice(0, 8).join(', ')}${keys.length > 8 ? '…' : ''}` : ''}`, warnings };
    }
    const anchors = anchorsOf(raw);
    const h = anchors.filter(a => a.type === 'heading'), l = anchors.filter(a => a.type === 'label'), t = anchors.filter(a => a.type === 'table');
    if (h.length + l.length + t.length < 2) warnings.push('This template has no headings, labels or tables to compare a reply with: the model is told to follow it, but a reply cannot be checked against it.');
    if (raw.length > TEXT_PROMPT_CHARS) warnings.push(`The template is long (${raw.length.toLocaleString('en-US')} characters) and is sent with every message.`);
    const bits = [h.length && `${h.length} heading${h.length === 1 ? '' : 's'}`, t.length && `${t.length} table${t.length === 1 ? '' : 's'}`, l.length && `${l.length} label${l.length === 1 ? '' : 's'}`].filter(Boolean);
    return { ...base, mode: 'text', summary: `${kind === 'markdown' ? 'Markdown' : 'Text'}${bits.length ? ` · ${bits.join(' · ')}` : ''}`, sections: h.map(x => x.text), warnings };
}

// A template sitting inside the instructions themselves (the old way):
// { start, end, code, kind } or null. Only HTML pages are recognised.
function findEmbedded(text) {
    const f = RB.extractTemplate(String(text || ''));
    if (!f) return null;
    // The sentence that introduced it ("…the template code given below:")
    // stays with the instructions.
    return { start: f.start, end: f.end, code: f.html, kind: 'html', chars: f.html.length };
}

// The block a text or JSON template adds to the instructions.
function textBlock(tpl) {
    const code = String(tpl.code || '');
    const shown = code.length > TEXT_PROMPT_CHARS ? `${code.slice(0, TEXT_PROMPT_CHARS)}\n… (${code.length - TEXT_PROMPT_CHARS} more characters not shown)` : code;
    const what = tpl.mode === 'json'
        ? 'When you produce this output, reply with JSON of exactly this shape: the same keys, the same nesting, the same value types — no keys added, renamed or left out, and nothing but the JSON unless the instructions say otherwise.'
        : 'When you produce this output, reproduce the template exactly: the same headings, labels and table columns, with the same wording, at the same level and in the same order. Fill in the blanks and replace the sample values with the real content; add rows where the content needs them. Do not add, rename, reorder or drop sections, and do not restyle it.';
    return `[TEMPLATE${tpl.name ? ` "${tpl.name}"` : ''} — FOLLOW IT EXACTLY. ${what}]\n${shown}\n[END OF TEMPLATE]`;
}

function check(tpl, answer) {
    if (!tpl || !tpl.code) return { applies: false, attempted: false, ok: true, issues: [] };
    return tpl.mode === 'json' ? checkJson(tpl.code, answer) : checkText(tpl.code, answer);
}

function nudge(tpl, result, { attempt = 1 } = {}) {
    return `Your reply does not follow the template${tpl.name ? ` "${tpl.name}"` : ''} the user attached to these instructions, and it has to match it exactly. What differs:\n- ${result.issues.slice(0, 10).join('\n- ')}\n` +
        `Write the reply again, complete, from the template: ${tpl.mode === 'json' ? 'the same keys and nesting, nothing added or left out' : 'the same headings, labels and table columns, worded and ordered as in the template'}. Keep the content you had; change only what is listed.${attempt > 1 ? ' Copy the template\'s lines character for character where they are fixed.' : ''} Do not mention this correction.`;
}

module.exports = { kindOf, analyze, anchorsOf, checkText, checkJson, check, jsonIn, findEmbedded, textBlock, nudge, MAX_TEMPLATE_CHARS };
