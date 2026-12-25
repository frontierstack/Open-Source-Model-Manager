'use strict';
// The ONE page-to-text reader, used by every fetch layer: inside the real
// browser (collectInPage runs in the page) and on raw HTML in Node (fromHtml).
//
// The old extractors picked text by tag: <p>, <li>, <td>… of 20+ characters.
// Whatever a site puts in a plain <div>, <span> or <strong> was dropped with no
// trace. Live (2026-12-24): huhot.com shows "LUNCH: 11:00 AM - 4:00 PM / DINNER:
// SUN-THU 4:00 PM - 9:00 PM", the address and the phone number; the reader
// returned none of it and the answer said the page "would not render" its
// hours. The raw-HTML reader also removed repeated lines, so an opening-hours
// table kept "11:00 AM - 9:00 PM" for Monday only.
//
// Rules here: nothing visible is left out, reading order is kept, a label and
// its value stay on one line ("Monday | 11:00 AM - 9:00 PM"), and text is only
// SORTED (main part first, then the rest, menus last), never judged by tag.

const { Parser, DomHandler } = require('htmlparser2');

// ---------------------------------------------------------------------------
// The walker. Self-contained: it is also sent into the page as source text, so
// it may use nothing from this file. `api` hides the difference between a live
// DOM and a parsed tree.
// ---------------------------------------------------------------------------
function walkPage(root, api, opts) {
    const MAX_NODES = (opts && opts.maxNodes) || 60000;
    const MAX_CHARS = (opts && opts.maxChars) || 400000;
    const SKIP = { script: 1, style: 1, noscript: 1, template: 1, svg: 1, canvas: 1, iframe: 1, frame: 1, object: 1, embed: 1, head: 1, link: 1, meta: 1, audio: 1, video: 1, source: 1, track: 1, map: 1, textarea: 1, datalist: 1, input: 1, math: 1 };
    const BLOCK = { address: 1, article: 1, aside: 1, blockquote: 1, body: 1, center: 1, dd: 1, details: 1, dialog: 1, div: 1, dl: 1, dt: 1, fieldset: 1, figcaption: 1, figure: 1, footer: 1, form: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, header: 1, hgroup: 1, hr: 1, li: 1, main: 1, menu: 1, nav: 1, ol: 1, p: 1, pre: 1, section: 1, summary: 1, table: 1, tbody: 1, td: 1, tfoot: 1, th: 1, thead: 1, tr: 1, ul: 1, legend: 1, caption: 1, option: 1, optgroup: 1 };
    const CHROME_ROLE = /^(navigation|banner|contentinfo|menubar|menu)$/;
    const CHROME_CLASS = /(?:^|[\s_-])(?:nav|navbar|navigation|breadcrumbs?|topbar|megamenu|mega-menu|site-header|site-footer|page-footer|footer|menu|sidebar|cookie-banner|skip-link)(?:$|[\s_-])/i;
    const PANEL_CLASS = /accordion|collaps|expand|(?:^|[\s_-])(?:panel|tab|tabs|toggle|faq|answer|details?|hours?)(?:$|[\s_-])/i;
    // z: m main text, r rest of the page, c menus/header/footer, h hidden parts
    const lines = [];
    let nodes = 0, chars = 0, full = false;

    // One output buffer per block being built.
    const newBuf = () => ({ lines: [], cur: '', link: 0, solo: false });
    const flush = (b, ctx) => {
        const t = b.cur.replace(/[^\S\n]+/g, ' ').trim();
        b.cur = '';
        const link = b.link; b.link = 0;
        if (!t) return;
        const l = { t, z: ctx.z, l: Math.min(link, t.length) };
        if (ctx.head) l.h = ctx.head;
        if (ctx.bullet) { l.b = 1; ctx.bullet = false; }
        b.lines.push(l);
        chars += t.length;
        if (chars > MAX_CHARS) full = true;
    };
    const isWord = (c) => /[\p{L}\p{N}]/u.test(c || '');
    const addText = (b, t, ctx, boundary) => {
        if (!t) return;
        if (ctx.pre) {
            const parts = t.split('\n');
            parts.forEach((p, i) => { b.cur += p; if (i < parts.length - 1) flush(b, ctx); });
            return;
        }
        t = t.replace(/\s+/g, ' ');
        // Two inline elements side by side ("Monday" + "11 AM") carry their gap
        // in CSS, not in the text. A single letter (drop cap) stays attached.
        if (boundary && b.cur && isWord(b.cur[b.cur.length - 1]) && isWord(t[0])) {
            const run = /[\p{L}\p{N}]+$/u.exec(b.cur)[0];
            if (run.length > 1) b.cur += ' ';
        }
        b.cur += t;
        if (ctx.a) b.link += t.trim().length;
    };

    const joinable = (kids) => {
        // Children that each came out as one short plain line, put on one line:
        // label + value rows, card title + price + rating.
        if (kids.length < 2 || kids.length > 6) return null;
        let total = 0, piped = 0;
        for (const k of kids) {
            if (k.lines.length !== 1) return null;
            const l = k.lines[0];
            if (l.z !== kids[0].lines[0].z || l.z === 'c' || l.h || l.b || l.t.length > 70 || (l.t.length > 45 && /[.!?]$/.test(l.t))) return null;
            total += l.t.length;
            if (l.t.indexOf(' | ') >= 0) piped++;
        }
        if (total > 170 || piped > 1) return null;
        return kids.map((k) => k.lines[0].t).join(' | ');
    };

    const walk = (node, b, ctx, boundary) => {
        if (full || ++nodes > MAX_NODES) { full = true; return; }
        const type = api.type(node);
        if (type === 3) { addText(b, api.text(node), ctx, boundary); return; }
        if (type !== 1) return;
        const tag = api.tag(node);
        if (SKIP[tag]) return;
        if (tag === 'br') { flush(b, ctx); return; }
        if (tag === 'hr') { flush(b, ctx); return; }

        const role = api.attr(node, 'role') || '';
        const cls = api.cls(node);
        const inside = Object.assign({}, ctx);
        inside.bullet = false;
        if (tag === 'a') inside.a = true;

        // Visibility. A closed accordion or an inactive tab is still content;
        // a hidden dialog, template or menu is not (kept aside, zone h).
        if (!ctx.hidden && !api.visible(node, tag)) {
            const panel = role === 'tabpanel' || role === 'region' || ctx.details || PANEL_CLASS.test(cls) || api.controlled(node);
            const never = role === 'dialog' || role === 'alertdialog' || role === 'menu' || api.attr(node, 'aria-modal') === 'true';
            inside.hidden = true;
            if (!panel || never) inside.z = 'h';
        }
        if (tag === 'details') inside.details = true;

        // Which part of the page this is.
        if (node === opts.main) inside.z = inside.z === 'h' ? 'h' : 'm';
        else if (inside.z !== 'h') {
            const structural = tag === 'nav' || ((tag === 'header' || tag === 'footer') && !ctx.section) || CHROME_ROLE.test(role);
            if (structural) inside.z = 'c';
            else if (tag === 'aside' && inside.z === 'm') inside.z = 'r';
        }
        if (tag === 'main' || tag === 'article' || tag === 'section') inside.section = true;

        if (tag === 'select') {
            const o = [];
            for (const k of api.kids(node)) { if (api.type(k) === 1 && o.length < 14) { const t = api.plain(k).replace(/\s+/g, ' ').trim(); if (t) o.push(t); } }
            if (o.length > 1 && o.length < 14) addText(b, ` [${o.join(' / ').slice(0, 240)}] `, ctx, true);
            return;
        }

        const block = api.block(node, tag, BLOCK);
        if (/^h[1-6]$/.test(tag) || (role === 'heading' && block)) {
            flush(b, ctx);
            inside.head = role === 'heading' ? Math.min(6, parseInt(api.attr(node, 'aria-level'), 10) || 3) : +tag[1];
            const hb = newBuf();
            for (const k of api.kids(node)) walk(k, hb, inside, true);
            flush(hb, inside);
            // A heading is one line even when the site breaks it over several.
            if (hb.lines.length) { const l = hb.lines[0]; l.t = hb.lines.map((x) => x.t).join(' ').slice(0, 400); l.h = inside.head; b.lines.push(l); }
            return;
        }

        // Ratings and icons that say their value only in a label.
        const label = api.attr(node, 'aria-label') || (tag === 'img' ? api.attr(node, 'alt') : '') || '';
        if (label && label.length < 90 && /\d/.test(label) && (tag === 'img' || !api.plain(node).trim())) {
            if (block) flush(b, ctx);
            addText(b, ` ${label} `, inside, true);
            if (block) flush(b, inside);
            return;
        }
        if (tag === 'img') return;

        if (tag === 'tr') {
            flush(b, ctx);
            const cells = [];
            let layout = false;
            for (const k of api.kids(node)) {
                if (api.type(k) !== 1) continue;
                const cb = newBuf();
                walk(k, cb, inside, true); flush(cb, inside);
                if (!cb.lines.length) continue;
                if (cb.lines.length > 6 || cb.lines.some((l) => l.h) || cb.lines.reduce((n, l) => n + l.t.length, 0) > 500) layout = true;
                cells.push(cb);
            }
            if (layout || cells.length === 1) { for (const c of cells) for (const l of c.lines) b.lines.push(l); return; }
            if (cells.length) {
                const t = cells.map((c) => c.lines.map((l) => l.t).join(' ')).join(' | ');
                b.lines.push({ t, z: inside.z, l: cells.reduce((n, c) => n + c.lines.reduce((m, l) => m + l.l, 0), 0), row: 1 });
            }
            return;
        }
        if (tag === 'dl') {
            flush(b, ctx);
            const kb = newBuf();
            for (const k of api.kids(node)) walk(k, kb, inside, true);
            flush(kb, inside);
            for (const l of kb.lines) {
                const prev = b.lines[b.lines.length - 1];
                if (l.dd && prev && prev.dt && prev.t.length + l.t.length < 260) { prev.t = `${prev.t.replace(/:$/, '')}: ${l.t}`; prev.dt = 0; continue; }
                b.lines.push(l);
            }
            return;
        }

        if (!block) {
            let first = true;
            for (const k of api.kids(node)) { walk(k, b, inside, boundary || !first); first = false; boundary = true; }
            return;
        }

        flush(b, ctx);
        if (tag === 'li' || role === 'listitem') inside.bullet = true;
        if (tag === 'pre') inside.pre = true;

        // Children each into their own buffer, so rows of short parts can be
        // put back on one line.
        const parts = [];
        let run = null;
        for (const k of api.kids(node)) {
            const ktype = api.type(k);
            if (ktype === 3 && !run && !/\S/.test(api.text(k))) continue;
            const kblock = ktype === 1 && api.block(k, api.tag(k), BLOCK);
            if (kblock) {
                if (run) { flush(run, inside); if (run.lines.length) parts.push(run); run = null; }
                const kb = newBuf();
                walk(k, kb, inside, true);
                flush(kb, inside);
                if (kb.lines.length) { kb.p = api.tag(k) === 'p'; parts.push(kb); }
            } else {
                if (!run) run = newBuf();
                walk(k, run, inside, run.cur !== '' || run.lines.length > 0);
            }
        }
        if (run) { flush(run, inside); if (run.lines.length) parts.push(run); }

        let out = [];
        const joined = inside.pre || parts.some((p) => p.p) ? null : joinable(parts);
        if (joined) {
            const f = parts[0].lines[0];
            out = [{ t: joined, z: f.z, l: parts.reduce((n, p) => n + p.lines[0].l, 0) }];
            if (inside.bullet) out[0].b = 1;
        } else for (const p of parts) for (const l of p.lines) out.push(l);
        if (tag === 'li' && out.length && !out[0].b && !out[0].h) out[0].b = 1;
        if (tag === 'dt' && out.length === 1) out[0].dt = 1;
        if (tag === 'dd' && out.length === 1) { out[0].dd = 1; }

        // A menu that is only a menu by its class name: judged by what it holds
        // (a restaurant's "menu" is content, a list of links is navigation).
        if (inside.z !== 'c' && inside.z !== 'h' && out.length && node !== opts.main && CHROME_CLASS.test(cls)) {
            const n = out.reduce((s, l) => s + l.t.length, 0), link = out.reduce((s, l) => s + l.l, 0);
            if (n < 6000 && link >= n * 0.7) for (const l of out) l.z = 'c';
        }
        for (const l of out) b.lines.push(l);
    };

    const top = newBuf();
    walk(root, top, { z: opts.main && opts.main !== root ? 'r' : 'm' }, false);
    flush(top, { z: 'm' });
    for (const l of top.lines) lines.push([l.t, l.z, l.h || 0, l.b || 0, l.l || 0]);
    return { lines, full };
}

// Containers that hold the page's own content, best first. Checked by size:
// a listing wraps every card in its own <article>, so the first match alone
// would be one card.
const MAIN_SELECTORS = [
    '.post-body', '.articlebody', '.post-body-container', '[itemprop="articleBody"]',
    '.story-body', '.storycontent', '.entry-content', '.be__contents', '.be__contents-wrapper',
    '.blog-contents', '.section--article', '.article-body', '.article-content', '.article__body', '.post-content',
    'article', 'main', '[role="main"]', '#content', '#main', '.main-content', '.page-content',
];

/* Runs in the page, next to walkPage (see pageScript). */
function collectInPage({ mainSelectors, ld, maxChars }) {
    const controlled = new Set();
    document.querySelectorAll('[aria-controls]').forEach((e) => { for (const id of (e.getAttribute('aria-controls') || '').split(/\s+/)) if (id) controlled.add(id); });
    const cs = new WeakMap();
    const styleOf = (el) => { let s = cs.get(el); if (!s) { s = getComputedStyle(el); cs.set(el, s); } return s; };
    const api = {
        type: (n) => n.nodeType,
        tag: (n) => (n.localName || '').toLowerCase(),
        attr: (n, a) => (n.getAttribute ? n.getAttribute(a) : null),
        cls: (n) => (typeof n.className === 'string' ? n.className : (n.getAttribute && n.getAttribute('class')) || ''),
        text: (n) => n.data || '',
        plain: (n) => n.textContent || '',
        kids: (n) => {
            if (n.shadowRoot) return [...n.shadowRoot.childNodes];
            if (n.localName === 'slot' && n.assignedNodes) { const a = n.assignedNodes({ flatten: true }); if (a.length) return a; }
            return n.childNodes;
        },
        visible: (n) => { const s = styleOf(n); return s.display !== 'none' && s.visibility !== 'hidden' && s.visibility !== 'collapse'; },
        controlled: (n) => !!(n.id && controlled.has(n.id)),
        block: (n, tag, BLOCK) => {
            const d = styleOf(n).display;
            if (d === 'none') return !!BLOCK[tag];
            return d !== 'inline' && d !== 'contents' && d !== 'inline-block' && d !== 'inline-flex' && d !== 'ruby' && d !== 'ruby-text';
        },
    };
    const lenOf = (el) => (el.innerText || '').length;
    const total = document.body ? lenOf(document.body) : 0;
    let main = document.body;
    for (const sel of mainSelectors) {
        let els = [];
        try { els = document.querySelectorAll(sel); } catch (_) { continue; }
        if (!els.length || (sel === 'article' && els.length > 1)) continue;
        const n = lenOf(els[0]);
        if (n >= 200 && n >= total * 0.4) { main = els[0]; break; }
    }
    const r = document.body ? walkPage(document.body, api, { main, maxChars }) : { lines: [], full: false };
    const meta = document.querySelector('meta[name="description"]') || document.querySelector('meta[property="og:description"]');
    const out = { lines: r.lines, full: r.full, title: document.title || '', desc: (meta && meta.content) || '', visible: total };
    if (ld) out.ld = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20).map((s) => (s.textContent || '').slice(0, 60000));
    return out;
}

/** The reader as one expression for page.evaluate: no eval in the page, so a
 *  strict content security policy does not matter. */
function pageScript({ ld = true, maxChars = 400000 } = {}) {
    return `(() => { ${walkPage.toString()}\n${collectInPage.toString()}\nreturn collectInPage(${JSON.stringify({ mainSelectors: MAIN_SELECTORS, ld, maxChars })}); })()`;
}

// ---------------------------------------------------------------------------
// Raw HTML (no browser)
// ---------------------------------------------------------------------------
const HIDDEN_STYLE_RE = /display\s*:\s*none|visibility\s*:\s*hidden/i;
const nodeApi = (controlled) => ({
    type: (n) => (n.type === 'text' ? 3 : (n.type === 'tag' || n.type === 'root') ? 1 : 8),
    tag: (n) => n.name || '',
    attr: (n, a) => (n.attribs && n.attribs[a] !== undefined ? n.attribs[a] : null),
    cls: (n) => (n.attribs && n.attribs.class) || '',
    text: (n) => n.data || '',
    plain: (n) => plainOf(n),
    kids: (n) => n.children || [],
    // Without stylesheets only the page's own marks count.
    visible: (n) => !(n.attribs && (n.attribs.hidden !== undefined || HIDDEN_STYLE_RE.test(n.attribs.style || ''))),
    controlled: (n) => !!(n.attribs && n.attribs.id && controlled.has(n.attribs.id)),
    block: (n, tag, BLOCK) => !!BLOCK[tag],
});
function plainOf(n) {
    let out = '';
    const todo = [n];
    while (todo.length && out.length < 20000) {
        const x = todo.pop();
        if (x.type === 'text') out += x.data;
        else if (x.children && x.name !== 'script' && x.name !== 'style') for (let i = x.children.length - 1; i >= 0; i--) todo.push(x.children[i]);
    }
    return out;
}

// Pages can nest thousands of unclosed tags; the walk is recursive.
const MAX_DEPTH = 400;
function parseHtml(html) {
    const handler = new DomHandler(null, { withStartIndices: false, withEndIndices: false });
    let depth = 0;
    const parser = new Parser({
        onopentag: (name, attribs) => { depth++; if (depth <= MAX_DEPTH) handler.onopentag(name, attribs); },
        onclosetag: (name) => { if (depth <= MAX_DEPTH) handler.onclosetag(name); depth--; },
        ontext: (t) => handler.ontext(t),
        onend: () => handler.onend(),
        onerror: () => {},
        onparserinit: (p) => handler.onparserinit(p),
        onreset: () => handler.onreset(),
    }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
    parser.write(html);
    parser.end();
    return handler.root;
}

function simpleSelector(sel) {
    if (sel[0] === '.') { const c = sel.slice(1); return (n) => ` ${(n.attribs.class || '')} `.replace(/\s+/g, ' ').includes(` ${c} `); }
    if (sel[0] === '#') { const id = sel.slice(1); return (n) => n.attribs.id === id; }
    const m = /^\[([\w-]+)="([^"]+)"\]$/.exec(sel);
    if (m) return (n) => n.attribs[m[1]] === m[2];
    return (n) => n.name === sel;
}

/** Same result shape as collectInPage, from raw HTML. */
function collectFromHtml(html, { maxChars = 400000 } = {}) {
    const root = parseHtml(String(html || '').slice(0, 6000000));
    let body = null, title = '', desc = '', ogDesc = '';
    const ld = [], controlled = new Set(), all = [];
    const todo = [root];
    while (todo.length) {
        const n = todo.pop();
        if (n.type !== 'root' && n.type !== 'tag' && n.type !== 'script' && n.type !== 'style') continue;
        if (n.name) {
            if (n.name === 'body' && !body) body = n;
            else if (n.name === 'title' && !title && !(n.parent && n.parent.name === 'svg')) title = plainOf(n).trim();
            else if (n.name === 'meta') {
                const a = n.attribs;
                if (/^description$/i.test(a.name || '')) desc = desc || a.content || '';
                else if (/^og:description$/i.test(a.property || '')) ogDesc = a.content || '';
            } else if (n.name === 'script') {
                if (/application\/ld\+json/i.test(n.attribs.type || '') && ld.length < 20) ld.push((n.children[0] && n.children[0].data || '').slice(0, 60000));
                continue;
            }
            if (n.attribs['aria-controls']) for (const id of n.attribs['aria-controls'].split(/\s+/)) controlled.add(id);
            all.push(n);
        }
        const kids = n.children || [];
        for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]);
    }
    const start = body || root;
    if (start === root) root.name = root.name || 'body';
    if (!root.attribs) root.attribs = {};
    const lenMemo = new Map();
    const lenOf = (n) => { if (!lenMemo.has(n)) lenMemo.set(n, textLength(n)); return lenMemo.get(n); };
    const total = lenOf(start);
    let main = start;
    for (const sel of MAIN_SELECTORS) {
        const test = simpleSelector(sel);
        const hits = [];
        for (const n of all) { if (test(n)) { hits.push(n); if (hits.length > 1) break; } }
        if (!hits.length || (sel === 'article' && hits.length > 1)) continue;
        const len = lenOf(hits[0]);
        if (len >= 200 && len >= total * 0.4) { main = hits[0]; break; }
    }
    const r = walkPage(start, nodeApi(controlled), { main, maxChars });
    return { lines: r.lines, full: r.full, title, desc: desc || ogDesc, visible: total, ld };
}
function textLength(n) {
    let len = 0;
    const todo = [n];
    while (todo.length) {
        const x = todo.pop();
        if (x.type === 'text') len += x.data.replace(/\s+/g, ' ').trim().length;
        else if (x.type === 'tag' || x.type === 'root') { if (x.name !== 'noscript' && x.name !== 'template') for (const k of x.children) todo.push(k); }
    }
    return len;
}

// ---------------------------------------------------------------------------
// Lines -> text
// ---------------------------------------------------------------------------
const TIME_RE = /\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)(?![a-z])|\b\d{1,2}:\d{2}\b/i;
const DAY_RE = /\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|rsday|urday)?s?\b|\b(?:weekdays?|weekends?|daily|every day|holidays?|christmas|new year'?s|thanksgiving)\b/i;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\+\d{1,3}(?:[\s.-]?\d{2,4}){3,4}\b/;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const ADDRESS_RE = /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[\w.'-]+\s+){1,5}(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway|sq|square|ter|terrace|cir|circle)\b\.?|\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b|\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
const PRICE_RE = /(?:[$€£¥₹]|\b(?:usd|eur|gbp|cad|aud)\s?)\s?\d[\d,.]*|\b\d[\d,.]*\s?(?:€|£|¥|zł|kr|dollars?|euros?|usd|eur|gbp)(?![a-z])/i;
const DATE_RE = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b|\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?:\s+\d{4})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/i;
const isContact = (t) => PHONE_RE.test(t) || EMAIL_RE.test(t) || ADDRESS_RE.test(t) || (TIME_RE.test(t) && (DAY_RE.test(t) || /hours|open|clos/i.test(t)));

const NOISE_LINE_RE = /^(?:Uh oh!|Sorry, something went wrong\.?|There was an error while loading\. Please reload this page ?\.?|Loading(?:\.\.\.|…)?|Choose a tag to compare|Learn about vigilant mode ?\.|This (?:tag|commit) was signed with the committer’s verified signature ?\.|Collapse sidebar(?: .*)?|Skip to (?:main )?content|Advertisement|\W{1,3})$/i;

/** Drop interface noise and repeats. A repeated line is only noise when it
 *  carries no figure: "11:00 AM - 9:00 PM" seven times is a week. */
function cleanLines(lines) {
    const seen = new Map();
    const out = [];
    let prev = null;
    for (const raw of lines) {
        const [t, z, h, b, l] = raw;
        const text = t.trim();
        if (!text || NOISE_LINE_RE.test(text)) continue;
        if (prev !== null && prev === text) continue;
        prev = text;
        const n = (seen.get(text) || 0) + 1;
        seen.set(text, n);
        if (n > 1 && text.length >= 60) continue;
        if (n > 3 && !/\d/.test(text)) continue;
        out.push([text, z, h, b, l]);
    }
    return out;
}
function lineText([t, , h, b]) {
    if (h) return `${'#'.repeat(Math.max(1, Math.min(4, h)))} ${t}`;
    return b ? `- ${t}` : t;
}
function linesToText(lines) {
    let out = '';
    for (const l of lines) out += (l[2] ? (out ? '\n\n' : '') : (out ? '\n' : '')) + lineText(l);
    return out;
}

/**
 * Cut the middle, keep the beginning (context) and the end: many data pages
 * (gas prices, stock tables) have the recent figures at the bottom.
 */
function smartTruncate(content, maxLength) {
    if (!content || content.length <= maxLength) return content;

    // Reserve 30% for the beginning (title, context) and 70% for the end (recent data)
    const headSize = Math.floor(maxLength * 0.3);
    const tailSize = maxLength - headSize - 50; // 50 chars for separator

    const head = content.slice(0, headSize);
    const tail = content.slice(-tailSize);

    // Say WHAT was cut and how to get it: the old "[... earlier content
    // omitted ...]" read like a page that simply started there, so a model
    // charting a newest-first list of posts took the missing middle as
    // months with no posts at all (2026-10-05).
    const omitted = content.length - head.length - tail.length;
    return head + `\n\n[... ${omitted} characters from the MIDDLE of this page were cut — the page is ${content.length} characters long. To read them: re-read with maxLength:${Math.min(100000, content.length + 500)}, or use find:"<term>" for specific entries ...]\n\n` + tail;
}

/**
 * The page as text.
 * @param {object} col  collectInPage / collectFromHtml result
 * @param {object} o    { maxLength, facts: string[], pre / extra: formatted sections before / after the text }
 */
function render(col, { maxLength = 15000, facts = [], pre = '', extra = '' } = {}) {
    const lines = cleanLines(col.lines || []);
    let mainLines = lines.filter((l) => l[1] === 'm');
    let rest = lines.filter((l) => l[1] === 'r');
    if (mainLines.reduce((n, l) => n + l[0].length, 0) < 200 && rest.length) { mainLines = mainLines.concat(rest); rest = []; }
    const mainText = linesToText(mainLines);

    let head = '';
    if (col.title) head += `Title: ${col.title.replace(/\s+/g, ' ').trim().slice(0, 300)}\n\n`;
    if (col.desc) head += `Summary: ${col.desc.replace(/\s+/g, ' ').trim().slice(0, 600)}\n\n`;
    if (facts.length) head += `Facts stated in the page's own data:\n${facts.map((f) => `- ${f}`).join('\n')}\n\n`;

    head += pre;

    // Outside the main part: text that is not just links.
    const have = new Set(mainLines.map((l) => l[0]));
    const restText = linesToText(rest.filter((l) => !have.has(l[0]) && (l[4] < l[0].length * 0.6 || /\d/.test(l[0]))));
    // Contact details and hours from the header, footer and closed parts.
    const contact = [];
    for (const l of lines) {
        if ((l[1] !== 'c' && l[1] !== 'h') || have.has(l[0]) || l[0].length > 300 || !isContact(l[0])) continue;
        contact.push(l[0]);
        if (contact.length >= 14) break;
    }
    let tail = '';
    if (contact.length) tail += `\n\nFrom the page's header, footer and closed sections:\n${contact.map((t) => `- ${t}`).join('\n')}`;
    if (extra) tail += `\n\n${extra.trim()}`;

    const room = Math.max(400, maxLength - head.length - Math.min(tail.length, Math.floor(maxLength * 0.35)) - 12);
    const body = smartTruncate(mainText, mainText.length > room ? Math.max(300, room - 200) : room);   // the note about the cut needs space too
    let out = head + (body ? `Content:\n${body}` : '');
    const left = () => maxLength - out.length;
    if (restText && left() - tail.length > 200) {
        const r = restText.slice(0, Math.max(0, left() - tail.length - 40));
        out += `\n\nElsewhere on the page:\n${r}`;
    }
    out += tail.slice(0, Math.max(0, left()));
    return out.trim();
}

/** Every line of the page in one list (for find). */
function allLines(col) {
    const order = { m: 0, r: 1, h: 2, c: 3 };
    return cleanLines(col.lines || []).map((l, i) => [l, i]).sort((a, b) => (order[a[0][1]] - order[b[0][1]]) || (a[1] - b[1])).map(([l]) => l);
}

// ---------------------------------------------------------------------------
// find: "ctrl-F" that knows what the reader is after
// ---------------------------------------------------------------------------
// The model asks find:"hours"; the page says "Mon-Thu 11 AM - 9 PM". A literal
// match returned "none", and the page was reported as not showing its hours.
const MEANINGS = [
    { re: /^(?:(?:opening|business|store|holiday|today'?s?|current|regular) )?(?:hours?|times?|schedule|open(?:ing)?|clos(?:e|ed|es|ing)|open (?:today|now)|when open)$/i, hit: (t) => (TIME_RE.test(t) && (DAY_RE.test(t) || /\d\s*(?:-|–|—|to|until)\s*\d|open|clos|lunch|dinner|breakfast|brunch|hours/i.test(t))) || (DAY_RE.test(t) && /\bclosed\b|24 hours/i.test(t)) || /\b(?:open|closed|closes|opens)\b.{0,30}\b(?:today|now|until|at|on|daily)\b/i.test(t) },
    { re: /^(?:phone|telephone|tel|call|phone number|contact(?: info(?:rmation)?| us| details)?)$/i, hit: (t) => PHONE_RE.test(t) || EMAIL_RE.test(t) },
    { re: /^(?:address|location|where|directions|street(?: address)?)$/i, hit: (t) => ADDRESS_RE.test(t) },
    { re: /^(?:e-?mail(?: address)?)$/i, hit: (t) => EMAIL_RE.test(t) },
    { re: /^(?:prices?|pricing|cost|costs|fees?|rates?|how much)$/i, hit: (t) => PRICE_RE.test(t) },
    { re: /^(?:dates?|deadline|release date|when)$/i, hit: (t) => DATE_RE.test(t) },
];
const fold = (s) => String(s || '').toLowerCase().replace(/[’‘`´]/g, "'").replace(/[‐-―−]/g, '-').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function findTerms(find) { return String(find || '').split('|').map((t) => t.trim()).filter((t) => t.length >= 2).slice(0, 12); }

function findInLines(lines, find, budget = 6000) {
    const terms = findTerms(find);
    const tests = terms.map((term) => {
        const f = fold(term);
        const m = MEANINGS.find((x) => x.re.test(term));
        const words = f.split(/\s+/).filter((w) => w.length > 2);
        return {
            exact: (t) => fold(t).includes(f),
            meaning: m ? m.hit : null,
            // several words that all occur on the line, in any order
            loose: words.length >= 2 ? (t) => { const x = fold(t); return words.every((w) => x.includes(w)); } : null,
        };
    });
    const pass = (pick) => {
        const hits = new Set();
        lines.forEach((l, i) => { if (hits.size < 60 && tests.some((x) => x[pick] && x[pick](l[0]))) hits.add(i); });
        return hits;
    };
    const hits = pass('exact');
    let how = 'exact';
    for (const i of pass('meaning')) hits.add(i);
    if (!hits.size) { for (const i of pass('loose')) hits.add(i); if (hits.size) how = 'words'; }
    if (!hits.size) return { matches: 0, text: '' };
    const keep = new Set();
    for (const i of hits) for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < lines.length && (Math.abs(j - i) <= 1 || lines[j][2])) keep.add(j);
    let out = '', last = -2;
    for (const j of [...keep].sort((a, b) => a - b)) {
        if (out.length > budget) { out += '  …\n'; break; }
        if (j !== last + 1 && last >= 0) out += '  ---\n';
        out += `${hits.has(j) ? '> ' : '  '}${lineText(lines[j]).slice(0, 400)}\n`;
        last = j;
    }
    return { matches: hits.size, how, text: out };
}

function findLinks(links, find, cap = 4000) {
    const terms = findTerms(find).map(fold);
    const hit = [];
    for (const l of links || []) {
        let hay = `${l.text || ''} ${l.href || l.url || ''}`;
        try { hay = `${l.text || ''} ${decodeURIComponent(l.href || l.url || '')}`; } catch (_) { /* keep raw */ }
        if (terms.some((t) => fold(hay).includes(t))) hit.push(l);
    }
    let text = '', shown = 0;
    for (const l of hit) {
        const line = `- ${String(l.text || '').replace(/\s+/g, ' ').trim().slice(0, 100)}: ${l.href || l.url}\n`;
        if (text.length + line.length > cap) break;
        text += line; shown++;
    }
    return { matches: hit.length, shown, text };
}

/** The answer to a `find` read: matching lines, matching links, and when the
 *  page does not mention the term, what the page does say. */
function findView(col, { find, links = [], facts = [], maxLength = 15000 } = {}) {
    const lines = allLines(col);
    const f = findInLines(lines, find, Math.floor(maxLength * 0.5));
    const l = findLinks(links, find, Math.floor(maxLength * 0.35));
    let out = '';
    if (col.title) out += `Title: ${col.title.replace(/\s+/g, ' ').trim().slice(0, 300)}\n\n`;
    if (facts.length) out += `Facts stated in the page's own data:\n${facts.map((x) => `- ${x}`).join('\n')}\n\n`;
    if (f.matches) out += `Matches for "${find}" on the page (${f.matches}; matching lines start with >):\n${f.text}\n`;
    if (l.matches) out += `Links matching "${find}" (${l.shown} of ${l.matches}; ${links.length} links on the page):\n${l.text}\n`;
    if (!f.matches) {
        out += `No line of this page mentions "${find}".${l.matches ? '' : ' No link on it does either.'} `
            + 'What the page does say (it may use other words for it):\n';
        const room = Math.max(1500, Math.min(6000, maxLength - out.length));
        const plain = render({ lines: col.lines }, { maxLength: room });
        out += plain.replace(/^Content:\n/, '');
    }
    return { content: out.trim().slice(0, maxLength), matches: f.matches, linkMatches: l.matches };
}

module.exports = {
    walkPage, collectInPage, collectFromHtml, render, findView, findInLines, allLines, cleanLines, linesToText, smartTruncate,
    pageScript, MAIN_SELECTORS, isContact,
    TIME_RE, PHONE_RE, ADDRESS_RE, PRICE_RE,
};
