/**
 * A design template: a finished HTML page whose LOOK is kept while its
 * content is written anew.
 *
 * The page's <head> — fonts, CSS — is copied byte for byte; a model supplies
 * only what stands between <body> and </body>, following the structure and
 * the classes of the template's own body. That is the difference to
 * templateExact.js, which treats a page as a form (fixed headings, fixed
 * table columns): the front page of a newspaper has new headlines every day
 * and as many short items as there is news.
 *
 * Pure: inspect() reads a template, check() looks at a body a model sent,
 * assemble() puts it into the page.
 */
'use strict';

const TX = require('./templateExact');

// "[Lead paragraph: summarize the facts]" — a note to the writer left in the sample body.
const BRACKET = /\[[^\[\]\n<>]{3,200}\]/g;
const CURLY = /\{\{[^{}\n]{1,120}\}\}/g;
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const BLOCK_TAGS = new Set(['main', 'header', 'footer', 'section', 'article', 'aside', 'nav', 'div', 'table', 'thead', 'tbody', 'tr', 'ul', 'ol', 'dl', 'figure', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'form', 'details']);

const classesOf = attrs => String((attrs && attrs.class) || '').split(/\s+/).filter(Boolean);
function walk(node, fn) { for (const c of node.children || []) { if (c.tag) { if (fn(c) === false) continue; walk(c, fn); } } }
const elements = node => (node.children || []).filter(c => c.tag);
const openTag = n => `<${n.tag}${n.attrs && n.attrs.id ? ` id="${n.attrs.id}"` : ''}${n.attrs && n.attrs.class ? ` class="${n.attrs.class}"` : ''}>`;

/** The notes a template leaves for its writer, each once, as written. */
function notesIn(html) {
    const out = [];
    // Only text counts: not what stands in tags, comments, styles or scripts.
    const text = String(html).replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const re of [BRACKET, CURLY]) for (const m of text.match(re) || []) { const t = m.replace(/\s+/g, ' ').trim(); if (!out.includes(t)) out.push(t); }
    return out;
}

/**
 * What a template is made of.
 * @returns {null | object}  null when this is not a page with a body
 */
function inspect(code) {
    const raw = String(code || '');
    if (!/<body[\s>]/i.test(raw) || !/<\/body\s*>/i.test(raw)) return null;
    const html = TX.closeRunawayComments(raw).html;
    const { root } = TX.parse(html);
    let body = null;
    walk(root, (n) => { if (!body && n.tag === 'body') body = n; });
    if (!body || body.innerEnd == null || body.innerEnd <= body.innerStart) return null;
    const inner = html.slice(body.innerStart, body.innerEnd);
    const roots = elements(body).filter(n => !['script', 'style', 'link', 'template', 'noscript'].includes(n.tag));
    const classes = new Set(), tags = new Set();
    walk(body, (n) => { tags.add(n.tag); for (const c of classesOf(n.attrs)) classes.add(c); });
    // Classes the style sheet knows, whether the sample body uses them or not.
    let css = 0;
    for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
        css += m[1].length;
        for (const c of m[1].replace(/\/\*[\s\S]*?\*\//g, ' ').matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) classes.add(c[1]);
    }
    // Scripts the page keeps in its body (a chart drawn on load) stay where they are.
    const scripts = elements(body).filter(n => n.tag === 'script').map(n => html.slice(n.start, n.end));
    const title = ((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html.slice(0, body.start)) || [])[1] || '').replace(/\s+/g, ' ').trim();
    return {
        html, title, css, chars: html.length,
        bodyStart: body.innerStart, bodyEnd: body.innerEnd, body: inner,
        roots: roots.map(n => ({ tag: n.tag, id: (n.attrs && n.attrs.id) || '', cls: classesOf(n.attrs)[0] || '', open: openTag(n) })),
        classes, tags, scripts, notes: notesIn(inner),
    };
}

/** The template's body as a model should see it: decoration out, structure and notes in. */
function sample(info, { maxChars = 14000 } = {}) {
    let s = String(info.body)
        .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
        .replace(/<!--([\s\S]*?)-->/g, (m, t) => { const w = t.replace(/[=*#_~-]{3,}/g, ' ').replace(/\s+/g, ' ').trim(); return w ? `<!-- ${w} -->` : ''; })
        .replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    // Indentation a page inherits from standing inside <body><main>… costs tokens and says nothing.
    const indents = s.split('\n').filter(l => l.trim()).map(l => l.match(/^[ \t]*/)[0].length);
    const cut = Math.min(...indents.slice(1), 12);
    if (cut > 0 && Number.isFinite(cut)) s = s.split('\n').map((l, i) => (i ? l.slice(Math.min(cut, l.match(/^[ \t]*/)[0].length)) : l)).join('\n');
    return s.length > maxChars ? `${s.slice(0, maxChars)}\n<!-- (the template body goes on; the rest follows the same pattern) -->` : s;
}

/**
 * A tool argument that was escaped twice arrives with the escapes still in
 * it: <main class=\"page\">, and "\n" as two characters. Seen live: the same
 * body was sent back twice as "no <main class="page">" until the model saved
 * it to a file instead. Undone only when the markup shows it — attributes
 * quoted with \" and none with a plain quote — so text that talks about
 * backslashes is left alone.
 */
function unescapeTwice(s) {
    const escaped = (s.match(/=\\"/g) || []).length, plain = (s.match(/="/g) || []).length;
    if (escaped >= 2 && plain === 0) s = s.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\//g, '/');
    // Line breaks typed out as \n with not one real line break in a long body.
    if (s.length > 400 && !/\n/.test(s) && (s.match(/\\n/g) || []).length >= 3) s = s.replace(/\\r\\n|\\n/g, '\n').replace(/\\t/g, '  ');
    else if (/>\s*\\n\s*</.test(s)) s = s.replace(/(>)\s*(?:\\r)?\\n\s*(?=<)/g, '$1\n').replace(/\\n(\s*<)/g, '\n$1').replace(/(>)\\n/g, '$1\n');
    return s;
}

/**
 * <h3 class="headline">…</h4> — a slip a browser does not even notice (any
 * heading end tag closes the open heading), so it is put right here instead
 * of sending 10 KB of page back for it. The opening tag decides: it carries
 * the class the style sheet goes by.
 */
function fixHeadingEnds(s) {
    return String(s).replace(/<(h[1-6])\b([^>]*)>([\s\S]*?)<\/(h[1-6])\s*>/gi,
        (m, open, attrs, inner, close) => (open.toLowerCase() === close.toLowerCase() || /<h[1-6]\b/i.test(inner) ? m : `<${open}${attrs}>${inner}</${open}>`));
}

/** What a model sent, reduced to the body it stands for. */
function bodyOf(sent) {
    let s = String(sent == null ? '' : sent).trim();
    const fence = /^```[a-z]*\s*\n([\s\S]*?)\n```\s*$/i.exec(s);
    if (fence) s = fence[1].trim();
    s = unescapeTwice(s);
    if (/<body[\s>]/i.test(s)) {
        const { root } = TX.parse(s);
        let body = null;
        walk(root, (n) => { if (!body && n.tag === 'body') body = n; });
        if (body) s = s.slice(body.innerStart, body.innerEnd).trim();
    } else if (/^\s*(?:<!DOCTYPE|<html[\s>])/i.test(s)) {
        // A whole page without a body element: what follows its head.
        s = s.replace(/^[\s\S]*?<\/head\s*>/i, '').replace(/<\/?html[^>]*>/gi, '').trim();
    }
    return s;
}

/**
 * A body against its template.
 * `problems` are worth sending back (the page would be broken or unfinished);
 * `warnings` are told but never stop the page.
 * @returns {{body:string, problems:Array<{code:string,msg:string}>, warnings:string[], removed:string[], textChars:number}}
 */
function check(info, sent) {
    const problems = [], warnings = [], removed = [];
    let s = bodyOf(sent);
    // Never the model's own styling or code: the template's is used.
    const strip = (re, what) => { const n = (s.match(re) || []).length; if (n) { s = s.replace(re, ''); removed.push(`${n} ${what}`); } };
    strip(/<style\b[\s\S]*?<\/style\s*>/gi, '<style> block(s)');
    strip(/<script\b[\s\S]*?<\/script\s*>/gi, '<script> block(s)');
    strip(/<link\b[^>]*>/gi, '<link> tag(s)');
    strip(/<meta\b[^>]*>/gi, '<meta> tag(s)');
    strip(/<title\b[\s\S]*?<\/title\s*>/gi, '<title>');
    s = s.replace(/\s(on[a-z]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, (m, a) => { if (!removed.includes('script attributes')) removed.push('script attributes'); return ''; });
    s = fixHeadingEnds(s).trim();
    if (!s) return { body: '', problems: [{ code: 'empty', msg: 'no page body was sent' }], warnings, removed, textChars: 0 };

    const { root, problems: tagProblems } = TX.parse(s);
    const text = TX.textOf(root);
    if (text.length < 200) problems.push({ code: 'empty', msg: `the body holds only ${text.length} characters of text — it has to be the finished page` });

    // The page's own frame.
    const top = elements(root);
    for (const r of info.roots) {
        const has = top.some(n => n.tag === r.tag && (!r.cls || classesOf(n.attrs).includes(r.cls)) && (!r.id || (n.attrs && n.attrs.id) === r.id));
        if (!has) {
            // The same frame one level down (the model wrapped everything once more) is fine.
            let deep = false;
            walk(root, (n) => { if (n.tag === r.tag && (!r.cls || classesOf(n.attrs).includes(r.cls))) deep = true; });
            if (!deep) problems.push({ code: 'frame', msg: `the template's body is one ${r.open} … </${r.tag}> around everything; yours has no ${r.open}. Start the body with ${r.open} and end it with </${r.tag}>` });
        }
    }
    // A block left open pulls everything after it into itself.
    const near = at => s.slice(at, at + 80).replace(/\s+/g, ' ').trim();
    const seen = new Set();
    for (const p of tagProblems) {
        if (!BLOCK_TAGS.has(p.tag)) continue;
        const key = `${p.code}:${p.tag}`;
        if (seen.has(key) || seen.size >= 4) continue;
        seen.add(key);
        if (p.code === 'unclosed') problems.push({ code: 'unclosed', msg: `<${p.tag}> is opened and never closed, here: «${near(p.at)}…» — add the missing </${p.tag}>` });
        else if (p.code === 'stray') problems.push({ code: 'unclosed', msg: `there is a </${p.tag}> with no opening tag, here: «${near(Math.max(0, p.at - 50))}…»` });
    }
    // Notes to the writer that are still there.
    const flat = s.replace(/\s+/g, ' ');
    const left = info.notes.filter(n => flat.includes(n));
    const curly = [...new Set(flat.match(CURLY) || [])].filter(c => !left.includes(c));
    if (left.length + curly.length) {
        const all = [...left, ...curly];
        problems.push({ code: 'notes', msg: `${all.length} of the template's notes to the writer ${all.length === 1 ? 'is' : 'are'} still in the page: ${all.slice(0, 6).map(x => (x.length > 60 ? `${x.slice(0, 57)}…]` : x)).join(' ')}${all.length > 6 ? ` (+${all.length - 6} more)` : ''} — put the real text in their place` });
    }
    // Classes the style sheet does not know do nothing.
    const unknown = new Set();
    walk(root, (n) => { for (const c of classesOf(n.attrs)) if (!info.classes.has(c)) unknown.add(c); });
    if (unknown.size) warnings.push(`these classes are not in the template's style sheet and will not be styled: ${[...unknown].slice(0, 10).join(', ')}`);
    if (removed.length) warnings.push(`left out, because the template's own are used: ${removed.join(', ')}`);
    return { body: s, problems, warnings, removed, textChars: text.length };
}

/** The template with a new body. Everything outside the body is the template's, byte for byte. */
function assemble(info, body, { title = '' } = {}) {
    let head = info.html.slice(0, info.bodyStart);
    if (title && /<title[^>]*>[\s\S]*?<\/title>/i.test(head)) head = head.replace(/(<title[^>]*>)[\s\S]*?(<\/title>)/i, (m, a, b) => `${a}${esc(title)}${b}`);
    const tail = info.html.slice(info.bodyEnd);
    const scripts = info.scripts.length ? `\n${info.scripts.join('\n')}` : '';
    return `${head}\n${String(body).trim()}${scripts}\n${tail}`;
}

module.exports = { inspect, sample, check, assemble, bodyOf, notesIn, unescapeTwice, fixHeadingEnds };
