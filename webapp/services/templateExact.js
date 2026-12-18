'use strict';
// A user's HTML template, followed EXACTLY.
//
// The older path (reportBuilder.fillTemplate, kind "sections") keeps a
// template's design and replaces the INSIDE of every section with rendered
// markdown — so a template whose sections hold their own gauge, stat cards,
// bars or a table with fixed columns came out as a different report each time.
//
// Here the template is cut into parts (its sections plus the framed pieces
// around them that carry placeholders). The model is handed a part's real
// markup, sends it back filled in, and the part is compared with the original:
// same root, same classes, same tags, same ids, same headings, same table
// columns, same block structure, nothing left unfilled. The page is put back
// together from the template's own bytes — its <head>, CSS and scripts never
// pass through the model.
//
// Pure: no I/O. services/reportTool.js owns the files and the tool.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style']);
// Elements that give a part its shape. Rows, cells, paragraphs and inline
// markup are content: they repeat and vary freely.
const SKELETON = new Set(['div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'table', 'thead', 'tbody', 'tfoot', 'ul', 'ol', 'dl', 'details', 'summary', 'figure', 'pre', 'blockquote', 'svg', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const LEAF = new Set(['pre', 'svg', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary']);
const OPTIONAL_END = new Set(['li', 'tr', 'td', 'th', 'p', 'option', 'dt', 'dd', 'thead', 'tbody', 'tfoot', 'colgroup']);
// Text-level tags a filled part may use even where the template did not.
const INLINE_OK = ['b', 'i', 'em', 'strong', 'code', 'br', 'span', 'a', 'sub', 'sup', 'small', 'u', 'mark', 'kbd', 'p', 'li', 'wbr'];
const FORBIDDEN = new Set(['script', 'style', 'link', 'iframe', 'object', 'embed', 'base', 'meta', 'frame', 'frameset']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const PLACEHOLDER = /\{\{[^{}]*\}\}/g;
const hasPlaceholder = (s) => /\{\{[^{}]*\}\}/.test(String(s || ''));

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![A-Za-z][^>]*>|<\/([A-Za-z][\w:-]*)\s*>|<([A-Za-z][\w:-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>`]+))?)*)\s*(\/?)>/g;
const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;

function attrsOf(s) {
    const out = {};
    if (!s) return out;
    ATTR.lastIndex = 0;
    let m;
    while ((m = ATTR.exec(s))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
    return out;
}
const classesOf = (attrs) => String((attrs && attrs.class) || '').split(/\s+/).filter(Boolean);

// A forgiving HTML reader: a tree of { tag, attrs, children, start, end } with
// text nodes { text }, plus what did not add up (a tag never closed, a closing
// tag with no opening one).
function parse(html) {
    const h = String(html || '');
    const low = h.toLowerCase();
    const root = { tag: '#root', attrs: {}, children: [], start: 0, end: h.length, parent: null };
    const stack = [root];
    const problems = [];
    const comments = [];
    let last = 0, m;
    const top = () => stack[stack.length - 1];
    const inSvg = () => stack.some(n => n.tag === 'svg');
    const text = (s, e) => { if (e > s && h.slice(s, e).trim()) top().children.push({ text: h.slice(s, e), start: s, end: e, parent: top() }); };
    const closeTo = (k, at, endAt) => {
        for (let j = stack.length - 1; j > k; j--) {
            if (!OPTIONAL_END.has(stack[j].tag) && !inSvg()) problems.push({ code: 'unclosed', tag: stack[j].tag, at: stack[j].start });
            stack[j].end = at; stack[j].innerEnd = at;
            stack.length = j;
        }
        if (endAt != null && k > 0) { stack[k].end = endAt; stack[k].innerEnd = at; stack.length = k; }
    };
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(h))) {
        text(last, m.index); last = TOKEN.lastIndex;
        if (m[1]) {
            const tag = m[1].toLowerCase();
            let k = stack.length - 1;
            while (k > 0 && stack[k].tag !== tag) k--;
            if (k === 0) { if (!VOID.has(tag)) problems.push({ code: 'stray', tag, at: m.index }); continue; }
            closeTo(k, m.index, TOKEN.lastIndex);
        } else if (m[2]) {
            const tag = m[2].toLowerCase();
            // End tags HTML lets an author leave out.
            const t = top().tag;
            if (tag === 'li' && t === 'li') closeTo(stack.length - 2, m.index);
            else if ((tag === 'td' || tag === 'th') && (t === 'td' || t === 'th')) closeTo(stack.length - 2, m.index);
            else if (tag === 'tr' && (t === 'tr' || t === 'td' || t === 'th')) { let k = stack.length - 1; while (k > 0 && stack[k].tag !== 'tr') k--; if (k > 0) closeTo(k - 1, m.index); }
            const node = { tag, attrs: attrsOf(m[3]), children: [], start: m.index, innerStart: TOKEN.lastIndex, end: TOKEN.lastIndex, innerEnd: TOKEN.lastIndex, parent: top() };
            top().children.push(node);
            if (VOID.has(tag) || m[4]) continue;
            if (RAW.has(tag)) {
                const close = low.indexOf(`</${tag}`, TOKEN.lastIndex);
                const gt = close < 0 ? -1 : h.indexOf('>', close);
                node.raw = true;
                node.innerEnd = close < 0 ? h.length : close;
                node.end = gt < 0 ? h.length : gt + 1;
                if (close < 0) problems.push({ code: 'unclosed', tag, at: node.start });
                TOKEN.lastIndex = node.end; last = node.end;
                continue;
            }
            stack.push(node);
        } else if (m[0].startsWith('<!--')) comments.push({ start: m.index, end: TOKEN.lastIndex });
    }
    text(last, h.length);
    closeTo(0, h.length);
    return { root, problems, comments };
}

// Where the page's code and comments are: [{ start, end, tag }] in order. Found
// with the reader above, not a pattern: a comment that mentions "<script>"
// must not swallow the markup after it.
function codeRanges(html) {
    const { root, comments } = parse(html);
    const out = comments.map(c => ({ ...c, tag: '#comment' }));
    walk(root, (n) => { if (n.raw) out.push({ start: n.start, end: n.end, tag: n.tag }); });
    return out.sort((a, b) => a.start - b.start);
}
// fn over the text between code and comments; those stay as they are.
function outsideCode(html, fn) {
    let out = '', at = 0;
    for (const r of codeRanges(html)) { if (r.start < at) continue; out += fn(html.slice(at, r.start)) + html.slice(r.start, r.end); at = r.end; }
    return out + fn(html.slice(at));
}

const elements = (node) => (node.children || []).filter(c => c.tag);
function walk(node, fn) { for (const c of node.children || []) { if (c.tag) { if (fn(c) === false) continue; walk(c, fn); } } }
const decode = (s) => String(s).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d));
function textOf(node) {
    let out = '';
    const rec = (n) => { for (const c of n.children || []) { if (c.text != null) out += c.text; else if (!c.raw) { rec(c); if (c.tag === 'br' || SKELETON.has(c.tag) || c.tag === 'p' || c.tag === 'td' || c.tag === 'th' || c.tag === 'li') out += ' '; } } };
    rec(node);
    return decode(out).replace(/\s+/g, ' ').trim();
}
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sig = (n) => `${n.tag}${classesOf(n.attrs)[0] ? `.${classesOf(n.attrs)[0]}` : ''}`;
const openTag = (n) => `<${n.tag}${n.attrs.id ? ` id="${n.attrs.id}"` : ''}${n.attrs.class ? ` class="${n.attrs.class}"` : ''}>`;
const slug = (s) => norm(s).replace(/\s+/g, '-').slice(0, 40) || 'part';

// Nearest shape-giving descendants (through rows, cells, paragraphs).
function blocks(node) {
    const out = [];
    const rec = (n) => { for (const c of n.children || []) { if (!c.tag || c.raw) continue; if (SKELETON.has(c.tag)) out.push(c); else rec(c); } };
    if (!LEAF.has(node.tag)) rec(node);
    return out;
}

// A comment that is never closed swallows everything up to the next "-->": seen
// in a real template, whose opening notes ran on through <head>, the CSS and
// <body>. A comment that holds the page's own structure is closed before it.
function closeRunawayComments(html) {
    let h = String(html || ''), fixed = 0;
    for (let guard = 0; guard < 5; guard++) {
        let hit = -1;
        const rx = /<!--([\s\S]*?)(?:-->|$)/g;
        let m;
        while ((m = rx.exec(h))) {
            const at = m[1].search(/^[ \t]*<(?:html|head|body|style|meta|title)\b/im);
            if (at >= 0) { hit = m.index + 4 + at; break; }
        }
        if (hit < 0) break;
        h = `${h.slice(0, hit)}-->\n${h.slice(hit)}`;
        fixed++;
    }
    return { html: h, fixed };
}

// ── the template, cut into parts ────────────────────────────────────────────
// { html, parts:[{ id, label, start, end, html, fillable, placeholders, chars }],
//   vocab, glueFields, kind }. Offsets are into `html`.
function splitTemplate(html) {
    const closed = closeRunawayComments(html);
    const h = closed.html;
    const low = h.toLowerCase();
    const bm = /<body\b[^>]*>/i.exec(h);
    let bodyOpen = 0;
    if (bm) bodyOpen = bm.index + bm[0].length;
    else { const he = low.lastIndexOf('</head>'); const se = low.lastIndexOf('</style>'); bodyOpen = he >= 0 ? he + 7 : se >= 0 ? se + 8 : 0; }
    let bodyClose = low.lastIndexOf('</body>');
    if (bodyClose < bodyOpen) { bodyClose = low.lastIndexOf('</html>'); if (bodyClose < bodyOpen) bodyClose = h.length; }
    const content = h.slice(bodyOpen, bodyClose);
    const { root } = parse(content);
    const uses = hasPlaceholder(content);
    const src = (n) => content.slice(n.start, n.end);
    const fillable = (n, isSection) => {
        const s = src(n);
        // A section is always written anew: one without {{blanks}} still
        // holds the template's sample rows.
        if (isSection || hasPlaceholder(s)) return true;
        if (uses) return false;
        // A template with no placeholders at all is an example to imitate:
        // every part that says something is rewritten.
        return textOf(n).length >= 20 && !['nav', 'button', 'script', 'style', 'noscript'].includes(n.tag);
    };

    const h2s = [];
    walk(root, (n) => { if (n.tag === 'h2') h2s.push(n); });
    const ranges = [];   // { nodes:[…], label, section }
    if (h2s.length >= 2) {
        const pathOf = (n) => { const p = []; for (let x = n; x; x = x.parent) p.unshift(x); return p; };
        const paths = h2s.map(pathOf);
        let depth = 0;
        while (paths.every(p => p[depth + 1] && p[depth + 1] === paths[0][depth + 1] && p[depth + 1].tag !== 'h2')) depth++;
        const lca = paths[0][depth];
        const onPath = new Set(paths[0].slice(0, depth + 1));
        const holdsH2 = (n) => { let hit = false; walk(n, (c) => { if (c.tag === 'h2') hit = true; }); return hit; };
        const kids = elements(lca);
        const direct = kids.some(k => k.tag === 'h2');
        let run = null;
        const isTail = (k) => k.tag === 'footer' || k.raw || /(?:^|\s)(?:footer|site-footer|page-footer)(?:\s|$)/i.test(k.attrs.class || '');
        for (const k of kids) {
            if (k.tag === 'h2') { run = { nodes: [k], label: textOf(k), section: true }; ranges.push(run); continue; }
            if (holdsH2(k)) { run = null; let head = null; walk(k, (c) => { if (!head && c.tag === 'h2') head = c; }); ranges.push({ nodes: [k], label: textOf(head), section: true }); continue; }
            if (direct && run && !isTail(k)) { run.nodes.push(k); continue; }
            run = null;
            if (!k.raw) ranges.push({ nodes: [k], label: '', section: false });
        }
        // The framed pieces around the sections: siblings of every ancestor.
        for (const a of onPath) {
            if (a === lca) continue;
            for (const k of elements(a)) if (!onPath.has(k) && !k.raw) ranges.push({ nodes: [k], label: '', section: false });
        }
    } else {
        const kids = elements(root).filter(k => !k.raw);
        if (kids.length) ranges.push({ nodes: kids, label: '', section: true, whole: true });
    }

    const parts = [];
    const ids = new Set();
    for (const r of ranges) {
        const first = r.nodes[0], lastN = r.nodes[r.nodes.length - 1];
        const start = first.start, end = lastN.end;
        const body = content.slice(start, end);
        const ok = r.whole ? true : r.nodes.some(n => fillable(n, r.section));
        if (!ok) continue;
        const own = r.nodes.length === 1 && first.attrs.id && !hasPlaceholder(first.attrs.id) ? first.attrs.id : '';
        let id = own || (r.whole ? 'page' : r.section ? slug(r.label) : (first.attrs.id || classesOf(first.attrs)[0] || first.tag));
        id = String(id).replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'part';
        let n = 2; const base = id; while (ids.has(id)) id = `${base}-${n++}`;
        ids.add(id);
        const label = r.label || (r.whole ? 'The page' : (first.tag === 'header' ? 'Header' : first.tag === 'footer' ? 'Footer' : first.tag === 'aside' ? 'Sidebar' : first.tag === 'nav' ? 'Navigation' : id));
        parts.push({ id, label, start: start + bodyOpen, end: end + bodyOpen, html: body, fillable: true, section: !!r.section, placeholders: (body.match(PLACEHOLDER) || []).length, chars: body.length });
    }
    parts.sort((a, b) => a.start - b.start);

    // Placeholders outside every part (the <title>, a fixed strip).
    let glue = '', at = 0;
    for (const p of parts) { glue += h.slice(at, p.start); at = p.end; }
    glue += h.slice(at);
    const glueFields = [];
    outsideCode(glue, (t) => { for (const x of (t.match(PLACEHOLDER) || [])) { const n = x.slice(2, -2).trim(); if (!glueFields.includes(n)) glueFields.push(n); } return t; });

    return { html: h, parts, vocab: vocabOf(h), glueFields, usesPlaceholders: uses, commentsClosed: closed.fixed, title: decode((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(PLACEHOLDER, '').replace(/^[\s—–|·-]+|[\s—–|·-]+$/g, '').trim() };
}

// Everything the template itself uses: a filled part stays inside it.
function vocabOf(html) {
    const classes = new Set(), tags = new Set(INLINE_OK), styleProps = new Set(), attrs = new Set(), dataAttrs = new Set();
    for (const m of String(html).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) for (const c of m[1].matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) classes.add(c[1]);
    const { root } = parse(html);
    walk(root, (n) => {
        tags.add(n.tag);
        for (const c of classesOf(n.attrs)) if (!hasPlaceholder(c)) classes.add(c);
        for (const a of Object.keys(n.attrs)) { attrs.add(a); if (a.startsWith('data-')) dataAttrs.add(a); }
        for (const d of String(n.attrs.style || '').split(';')) { const p = d.split(':')[0].trim().toLowerCase(); if (p) styleProps.add(p); }
    });
    return { classes, tags, styleProps, attrs, dataAttrs };
}

// ── is this filled part still the template's part? ──────────────────────────
function tidy(src) {
    let s = String(src || '').replace(/^﻿/, '').trim();
    const fence = s.match(/^```[\w-]*\s*\n([\s\S]*?)\n?```\s*$/);
    if (fence) s = fence[1].trim();
    // Double-escaped arguments: literal \n and \" with no real line break.
    if (!s.includes('\n') && (s.match(/\\n/g) || []).length >= 3) s = s.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"');
    return s;
}
// A whole page sent for one part: keep the part's own root.
function salvageRoot(part, s) {
    const tRoot = elements(parse(part.html).root)[0];
    if (!tRoot || !/<!DOCTYPE|<html[\s>]|<body[\s>]/i.test(s)) return s;
    const { root } = parse(s);
    let hit = null;
    walk(root, (n) => { if (!hit && n.tag === tRoot.tag && (tRoot.attrs.id ? n.attrs.id === tRoot.attrs.id : sig(n) === sig(tRoot))) hit = n; });
    return hit ? s.slice(hit.start, hit.end) : s;
}
function tablesOf(root) {
    const out = [];
    walk(root, (n) => {
        if (n.tag !== 'table') return;
        const cols = [], rows = [];
        walk(n, (c) => {
            if (c.tag === 'table') return false;
            if (c.tag === 'tr') {
                const cells = elements(c).filter(x => x.tag === 'td' || x.tag === 'th');
                const head = cells.length && cells.every(x => x.tag === 'th');
                if (head && !cols.length) cells.forEach(x => cols.push(textOf(x)));
                else rows.push(cells.reduce((a, x) => a + (parseInt(x.attrs.colspan, 10) || 1), 0));
            }
        });
        out.push({ cols, rows });
    });
    return out;
}

function compareBlocks(T, F, where, depth, out) {
    if (depth > 7) return;
    const tb = blocks(T), fb = blocks(F);
    const group = (list) => { const m = new Map(); for (const n of list) { const k = sig(n); if (!m.has(k)) m.set(k, []); m.get(k).push(n); } return m; };
    const tg = group(tb), fg = group(fb);
    const here = where || 'the part';
    for (const [k, list] of fg) if (!tg.has(k)) out.push({ code: 'extra_block', sig: k, where: here, tag: openTag(list[0]), msg: `${here} has ${openTag(list[0])}${list.length > 1 ? ` (×${list.length})` : ''}, which the template does not have there` });
    for (const [k, list] of tg) {
        if (fg.has(k)) continue;
        const said = textOf(list[0]).replace(PLACEHOLDER, '…').slice(0, 50);
        out.push({ code: 'missing_block', sig: k, where: here, tag: openTag(list[0]), msg: `${here} is missing the template's ${openTag(list[0])}${said ? ` (the one with "${said}")` : ''}` });
    }
    for (const [k, fs] of fg) {
        const ts = tg.get(k);
        if (!ts || LEAF.has(fs[0].tag)) continue;
        fs.forEach((fn, i) => {
            const cands = ts.length === fs.length ? [ts[i]] : ts;
            let best = null;
            for (const tn of cands) { const tmp = []; compareBlocks(tn, fn, `${openTag(fn)}`, depth + 1, tmp); if (!best || tmp.length < best.length) best = tmp; if (!tmp.length) break; }
            if (best) out.push(...best);
        });
    }
}

// issues: [{ code, msg, fix }] — fix:true means the server can put it right
// itself when the model does not. ok = nothing to say.
function checkPart(split, part, filled) {
    const issues = [];
    const add = (code, msg, fix = false) => { if (!issues.some(i => i.msg === msg)) issues.push({ code, msg, fix }); };
    let s = tidy(filled);
    if (!s) return { ok: false, html: '', issues: [{ code: 'empty', msg: 'nothing was sent for this part', fix: false }] };
    s = salvageRoot(part, s);
    const T = parse(part.html), F = parse(s);
    const tRoots = elements(T.root), fRoots = elements(F.root);

    // The part's own root element(s).
    const rootKey = (n) => `${n.tag}#${n.attrs.id || ''}`;
    if (tRoots.map(rootKey).join(' ') !== fRoots.map(rootKey).join(' ')) {
        add('root', `the part must be exactly ${tRoots.map(openTag).join(' + ')} … with nothing around it; you sent ${fRoots.length ? fRoots.slice(0, 4).map(openTag).join(' + ') : 'no element'}`);
    }
    // Where it went wrong, in the model's own text: "a tag is not closed"
    // alone was answered with the same slip three times.
    const near = (at) => s.slice(at, at + 90).replace(/\s+/g, ' ').trim();
    for (const p of F.problems) {
        if (p.code === 'unclosed') {
            // A text-level tag left open is tidied by any browser; a block
            // left open takes the rest of the page with it.
            const block = SKELETON.has(p.tag) || ['tr', 'td', 'th', 'li', 'p', 'table'].includes(p.tag);
            add(block ? 'unclosed' : 'unclosed_inline', `<${p.tag}> is opened and never closed, here: «${near(p.at)}…» — add the missing </${p.tag}> (or the part is cut off)`, !block);
        } else if (p.code === 'stray' && SKELETON.has(p.tag)) add('unclosed', `there is a </${p.tag}> with no opening tag, here: «${near(Math.max(0, p.at - 60))}…» — the tags do not match`);
    }
    // A closing tag typed wrong (</code], </span) leaves its element open.
    const badClose = s.match(/<\/[A-Za-z][\w-]*\s*[^>\sA-Za-z0-9-]/);
    if (badClose) add('unclosed_inline', `a closing tag is mistyped: «${s.slice(badClose.index, badClose.index + 14)}» — it must end with ">"`, true);

    const V = split.vocab;
    const tTags = new Set(); walk(T.root, (n) => { tTags.add(n.tag); });
    const badClass = new Set(), badTag = new Set(), badStyle = new Set(), handlers = new Set();
    let unsafe = false;
    walk(F.root, (n) => {
        if (FORBIDDEN.has(n.tag) && !tTags.has(n.tag)) { unsafe = true; add('unsafe', `<${n.tag}> is not allowed inside a part. If it is sample code you are showing, escape it (&lt;${n.tag}&gt;) inside the template's <pre>`, true); return false; }
        if (!V.tags.has(n.tag)) badTag.add(n.tag);
        for (const c of classesOf(n.attrs)) if (!hasPlaceholder(c) && !V.classes.has(c)) badClass.add(c);
        for (const a of Object.keys(n.attrs)) {
            if (/^on[a-z]+$/.test(a) && !V.attrs.has(a)) handlers.add(a);
            if ((a === 'href' || a === 'src' || a === 'xlink:href') && /^\s*javascript:/i.test(n.attrs[a])) handlers.add(`${a}="javascript:…"`);
        }
        for (const d of String(n.attrs.style || '').split(';')) { const p = d.split(':')[0].trim().toLowerCase(); if (p && !V.styleProps.has(p)) badStyle.add(p); }
    });
    if (handlers.size) { unsafe = true; add('unsafe', `script attributes are not allowed: ${[...handlers].join(', ')}`, true); }
    if (badClass.size) add('class', `these classes are not in the template: ${[...badClass].slice(0, 12).join(', ')} — use only the classes the template uses`, true);
    if (badTag.size) add('tag', `the template does not use ${[...badTag].slice(0, 8).map(t => `<${t}>`).join(', ')} — keep to its own elements`);
    if (badStyle.size) add('style', `inline style the template does not use: ${[...badStyle].slice(0, 8).join(', ')} — do not restyle anything`, true);

    const left = [...new Set((s.match(PLACEHOLDER) || []))];
    if (left.length) add('placeholder', `still not filled in: ${left.slice(0, 8).map(x => (x.length > 48 ? `${x.slice(0, 45)}…}}` : x)).join(' ')}${left.length > 8 ? ` (+${left.length - 8} more)` : ''} — replace every {{…}} with the real value, or delete the row it sits in`, true);

    // ids and data-* hooks the page's script and CSS rely on.
    const idsOf = (root) => { const o = new Set(); walk(root, (n) => { if (n.attrs.id && !hasPlaceholder(n.attrs.id)) o.add(n.attrs.id); }); return o; };
    const tIds = idsOf(T.root), fIds = idsOf(F.root);
    const lostIds = [...tIds].filter(i => !fIds.has(i));
    if (lostIds.length) add('id', `missing id${lostIds.length > 1 ? 's' : ''} the page relies on: ${lostIds.slice(0, 8).map(i => `id="${i}"`).join(', ')}`);
    const dataOf = (root) => { const o = new Set(); walk(root, (n) => { for (const a of Object.keys(n.attrs)) if (a.startsWith('data-')) o.add(a); }); return o; };
    const lostData = [...dataOf(T.root)].filter(a => !dataOf(F.root).has(a));
    if (lostData.length) add('data', `the template's ${lostData.slice(0, 6).join(', ')} attribute${lostData.length > 1 ? 's are' : ' is'} gone — the page's script reads ${lostData.length > 1 ? 'them' : 'it'}; keep ${lostData.length > 1 ? 'them' : 'it'} on the same elements`);

    // Headings: the fixed ones stay, word for word and in order.
    // A heading inside one of three or more like items (a column per tactic,
    // a card per finding) is that item's content, not a fixed label.
    const inRepeat = (n) => {
        for (let a = n.parent; a && a.tag !== '#root'; a = a.parent) {
            const sibs = elements(a.parent || {}).filter(x => sig(x) === sig(a));
            if (sibs.length >= 3 && sibs.every(x => { let has = false; walk(x, (c) => { if (c.tag === n.tag) has = true; }); return has; })) return true;
        }
        return false;
    };
    const headsOf = (root) => { const o = []; walk(root, (n) => { if (HEADINGS.has(n.tag)) { const src = (root === T.root ? part.html : s).slice(n.start, n.end); o.push({ tag: n.tag, text: textOf(n), free: hasPlaceholder(src) || inRepeat(n) }); } }); return o; };
    const tHeads = headsOf(T.root), fHeads = headsOf(F.root);
    const fixed = tHeads.filter(x => !x.free && x.text);
    const fNorm = fHeads.map(x => norm(x.text));
    const gone = fixed.filter(x => !fNorm.includes(norm(x.text)));
    if (gone.length) add('heading', `heading${gone.length > 1 ? 's' : ''} missing or reworded: ${gone.slice(0, 8).map(x => `"${x.text}"`).join(', ')} — keep the template's headings word for word`);
    const fixedNorm = new Set(fixed.map(x => norm(x.text)));
    const freeTags = new Set(tHeads.filter(x => x.free || !x.text).map(x => x.tag));
    const added = fHeads.filter(x => x.text && !fixedNorm.has(norm(x.text)) && !freeTags.has(x.tag));
    if (added.length) add('heading_extra', `${added.slice(0, 6).map(x => `"${x.text}"`).join(', ')} ${added.length > 1 ? 'are not headings' : 'is not a heading'} of the template — do not add or rename headings`);
    const order = fHeads.map(x => norm(x.text)).filter(x => fixedNorm.has(x));
    const want = fixed.map(x => norm(x.text));
    const seen = []; for (const o of order) if (!seen.includes(o)) seen.push(o);
    const wantSeen = want.filter((w, i) => want.indexOf(w) === i && seen.includes(w));
    if (seen.join('|') !== wantSeen.join('|')) add('order', `the headings are out of order — the template's order is: ${fixed.map(x => x.text).join(' → ')}`);

    // Tables keep their columns.
    const tTables = tablesOf(T.root).filter(t => t.cols.length), fTables = tablesOf(F.root);
    const key = (cols) => cols.map(norm).join('|');
    for (const ft of fTables) {
        if (!ft.cols.length) continue;
        if (!tTables.some(t => key(t.cols) === key(ft.cols))) {
            const near = tTables.map(t => ({ t, n: t.cols.filter(c => ft.cols.map(norm).includes(norm(c))).length })).sort((a, b) => b.n - a.n)[0];
            add('columns', near ? `a table's columns were changed. The template's are: ${near.t.cols.join(' | ')} — yours: ${ft.cols.join(' | ')}` : `a table with the columns ${ft.cols.join(' | ')} is not in the template`);
            continue;
        }
        const bad = ft.rows.map((n, i) => ({ n, i })).filter(r => r.n !== ft.cols.length);
        if (bad.length) add('cells', `the "${ft.cols.slice(0, 3).join(' | ')}…" table has ${ft.cols.length} columns, but row ${bad.slice(0, 4).map(r => `${r.i + 1} has ${r.n}`).join(', row ')} cell${bad[0].n === 1 ? '' : 's'}`);
    }

    // Block structure.
    if (!issues.some(i => i.code === 'root')) {
        const out = [];
        if (tRoots.length === fRoots.length) tRoots.forEach((tn, i) => compareBlocks(tn, fRoots[i], openTag(tn), 0, out));
        // The same block "missing" in one place and "extra" in another is one
        // mistake: it sits at the wrong depth, almost always because a
        // closing tag before it was left out.
        for (const miss of out.filter(o => o.code === 'missing_block')) {
            const twin = out.find(o => o.code === 'extra_block' && o.sig === miss.sig && !o.used);
            if (!twin) continue;
            twin.used = miss.used = true;
            out.push({ code: 'misplaced', msg: `${miss.tag} is in the wrong place: it sits inside ${twin.where} but belongs directly in ${miss.where} — a closing tag before it is missing or misplaced` });
        }
        const uniq = [...new Map(out.filter(o => !o.used).map(o => [o.msg, o])).values()];
        for (const o of uniq.slice(0, 10)) add(o.code, o.msg);
        if (uniq.length > 10) add('structure', `…and ${uniq.length - 10} more differences in structure — copy the template part again and only change its text and rows`);
    }

    // Nothing filled in at all.
    if (!issues.length && part.placeholders === 0 && split.usesPlaceholders === false && norm(textOf(F.root)) === norm(textOf(T.root))) {
        add('unchanged', 'this is the template\'s sample text, unchanged — replace it with the real content');
    }
    return { ok: issues.length === 0, html: s, issues, unsafe };
}

// What the server puts right itself when the model has had its tries.
function repairPart(split, part, html) {
    const V = split.vocab;
    const tTags = new Set(); walk(parse(part.html).root, (n) => { tTags.add(n.tag); });
    const done = [];
    let s = String(html || '');
    // Forbidden elements become visible text.
    const escaped = s.replace(/<(\/?)(script|style|link|iframe|object|embed|base|meta|frame|frameset)\b/gi, (m, sl, t) => (tTags.has(t.toLowerCase()) ? m : `&lt;${sl}${t}`));
    if (escaped !== s) { s = escaped; done.push('markup that could run code was turned into plain text'); }
    let handlers = false, restyled = false;
    s = s.replace(/<([A-Za-z][\w:-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>`]+))?)*)\s*(\/?)>/g, (m, tag, attrs, sl) => {
        if (!attrs) return m;
        let changed = false;
        const out = attrs.replace(/\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g, (am, name, v1, v2, v3) => {
            const n = name.toLowerCase(), v = v1 ?? v2 ?? v3;
            if (/^on[a-z]+$/.test(n) && !V.attrs.has(n)) { changed = handlers = true; return ''; }
            if ((n === 'href' || n === 'src') && /^\s*javascript:/i.test(v || '')) { changed = handlers = true; return ''; }
            if (n === 'class' && v != null) {
                const all = v.split(/\s+/).filter(Boolean);
                const keep = all.filter(c => V.classes.has(c) || hasPlaceholder(c));
                if (keep.length !== all.length) { changed = restyled = true; return keep.length ? ` class="${keep.join(' ')}"` : ''; }
            }
            if (n === 'style' && v != null) {
                const decl = v.split(';').map(d => d.trim()).filter(Boolean);
                const keep = decl.filter(d => V.styleProps.has(d.split(':')[0].trim().toLowerCase()));
                if (keep.length !== decl.length) { changed = restyled = true; return keep.length ? ` style="${keep.join(';')}"` : ''; }
            }
            return am;
        });
        return changed ? `<${tag}${out}${sl ? ' /' : ''}>` : m;
    });
    const closed = s.replace(/<\/([A-Za-z][\w-]*)\s*[\])}]/g, '</$1>');
    if (closed !== s) { s = closed; done.push('a mistyped closing tag was corrected'); }
    if (handlers) done.push('script attributes were removed');
    if (restyled) done.push('classes and inline styles that are not the template\'s were removed');
    if (hasPlaceholder(s)) {
        // A row or item that is nothing but an unfilled placeholder goes; a
        // placeholder inside real text is blanked.
        for (const tag of ['li', 'tr', 'p']) s = s.replace(new RegExp(`[ \\t]*<${tag}\\b[^>]*>(?:(?!<${tag}\\b|</${tag}>)[\\s\\S])*?</${tag}>\\n?`, 'gi'), (m) => (hasPlaceholder(m) && !m.replace(/<[^>]+>/g, '').replace(PLACEHOLDER, '').replace(/[\s·—–:|.,…-]+/g, '') ? '' : m));
        s = s.replace(PLACEHOLDER, '—');
        done.push('unfilled placeholders were blanked');
    }
    return { html: s, done };
}

// ── the page, from the template's own bytes ─────────────────────────────────
// filled: Map/obj id → html. omitted: ids left out. fields: values for the
// placeholders outside every part.
function assemble(split, filled, { omitted = [], fields = {}, title = '', date = '' } = {}) {
    const get = (id) => (filled instanceof Map ? filled.get(id) : filled[id]);
    const gone = new Set(omitted);
    const h = split.html;
    const byKey = new Map(Object.entries(fields || {}).map(([k, v]) => [norm(k), v]));
    const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const glue = (text) => text.replace(PLACEHOLDER, (m) => {
        const name = m.slice(2, -2).trim();
        let v = byKey.get(norm(name));
        if (v == null && /^(?:report[ _-]?)?(?:main[ _-]?)?(?:title|heading)$|report[ _-]?title|main[ _-]?heading/i.test(name)) v = title || null;
        if (v == null && /(?:^|[ _-])(?:date|generated|today)(?:$|[ _-])|yyyy/i.test(name)) v = date || new Date().toISOString().slice(0, 10);
        return v == null ? '' : esc(v);
    });
    // Script, style and comment text is never touched, even where it holds {{ }}.
    const glueSafe = (text) => outsideCode(text, glue);
    let out = '', at = 0;
    const lostIds = [];
    for (const p of split.parts) {
        out += glueSafe(h.slice(at, p.start));
        if (gone.has(p.id)) { walk(parse(p.html).root, (n) => { if (n.attrs.id) lostIds.push(n.attrs.id); }); }
        else out += get(p.id) != null ? get(p.id) : p.html;
        at = p.end;
    }
    out += glueSafe(h.slice(at));
    // Links to a section that was left out go with it.
    for (const id of lostIds) {
        const q = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(`[ \\t]*<li\\b[^>]*>\\s*<a\\b[^>]*href=["']#${q}["'][^>]*>[\\s\\S]*?</a>\\s*</li>\\n?`, 'gi'), '')
            .replace(new RegExp(`[ \\t]*<a\\b[^>]*href=["']#${q}["'][^>]*>[\\s\\S]*?</a>\\n?`, 'gi'), '');
    }
    // Proof that the design and code are the template's own.
    const tCode = codeRanges(h).filter(r => r.tag !== '#comment').map(r => ({ tag: r.tag, text: h.slice(r.start, r.end) }));
    const intact = tCode.every(c => out.includes(c.text));
    return { html: out, intact, styleBlocks: tCode.filter(c => c.tag === 'style').length, scriptBlocks: tCode.filter(c => c.tag === 'script').length };
}

// What stands in the prompt in place of the template's source.
function outline(split, { name = '', path = '' } = {}) {
    const fill = split.parts;
    const lines = fill.map(p => `  ${p.id} — ${p.label}${p.placeholders ? ` (${p.placeholders} blanks)` : ''}`);
    return `[TEMPLATE${name ? ` "${name}"` : ''} — FOLLOW IT EXACTLY. The whole file is held by the server${path ? ` (${path})` : ''}; its code is left out here because you never retype it: the <head>, all CSS and every script are copied into the report byte for byte.\n` +
        `The report is built with the fill_template tool, one part at a time. The parts:\n${lines.join('\n')}\n` +
        'Call fill_template with no arguments to get the first parts as HTML. Send each part back filled in: every {{placeholder}} and every sample value replaced by what you found, sample rows repeated or deleted to fit the real data — and everything else left as it is: the same elements, classes, ids, headings and table columns, in the same order. Each part is checked against the template; one that deviates is returned with what to put right. When the last part is in, the server assembles, renders and delivers the report. Never write this report any other way (no create_report markdown, no hand-made HTML file).]';
}

function summary(split) {
    return {
        parts: split.parts.map(p => ({ id: p.id, label: p.label, chars: p.chars, blanks: p.placeholders })),
        blanks: split.parts.reduce((a, p) => a + p.placeholders, 0) + split.glueFields.length,
        classes: split.vocab.classes.size,
        css: codeRanges(split.html).filter(r => r.tag === 'style').reduce((a, r) => a + (r.end - r.start), 0),
        scripts: codeRanges(split.html).filter(r => r.tag === 'script').length,
    };
}

module.exports = { parse, codeRanges, closeRunawayComments, splitTemplate, checkPart, repairPart, assemble, outline, summary, textOf, hasPlaceholder, PLACEHOLDER };
