'use strict';
// Reports from content, not from typed HTML.
//
// Why: asked for "a professional HTML report", the models hand-wrote the whole
// page — 7–22k characters of CSS and markup per version, retyped from scratch
// for every correction (measured: four full rewrites in one turn, 347 s) — or
// scripted it in Python. Users with a report template in their system prompt
// paid twice: the template went through the model on every round, and back out
// again token by token when it was filled in.
//
// Here the model supplies the CONTENT (markdown, key figures, charts, or a
// data object) and this module supplies the document:
//   buildReport()      markdown → a finished HTML page in the built-in design
//   analyzeTemplate()  what a user's HTML template expects (a data object, or
//                      {{PLACEHOLDERS}} and sections)
//   fillTemplate()     content → the user's own template, design untouched
//   editMarkdown()     change one section without resending the rest
// Pure: strings in, strings out. server.js owns files, PDF/Word and delivery.

const { esc, chartCss } = require('./reportCharts');
const md = require('./reportMarkdown');

// ── small HTML helpers ──────────────────────────────────────────────────────
const stripTags = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
// "7 · Indicators of Compromise" / "3.1 Files" → comparable words.
const normHead = (s) => stripTags(s).toLowerCase().replace(/^\s*(?:section\s*)?\d+(?:\.\d+)*\s*[.·:)\-–—]*\s*/, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['and', 'of', 'the', 'a', 'an', 'in', 'for', 'to', 'on', 'table', 'section', 'detailed', 'guidance', 'overview']);
const stem = (w) => w.replace(/(?:ies)$/, 'y').replace(/(?:ers|er|ed|ing|s)$/, '');
const headWords = (s) => new Set(normHead(s).split(' ').filter(w => w && !STOP.has(w)).map(stem));
const ALIASES = [['ioc', 'indicator compromise'], ['summary', 'high level executive'], ['killchain', 'kill chain'], ['attack flow', 'kill chain']];
function headScore(a, b) {
    const x = normHead(a), y = normHead(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    const A = headWords(a), B = headWords(b);
    for (const [k, v] of ALIASES) for (const [S, t] of [[A, x], [B, y]]) if (t.includes(k) || [...S].some(w => k.split(' ').map(stem).includes(w) && k.split(' ').length === 1)) v.split(' ').forEach(w => S.add(stem(w)));
    let n = 0; for (const w of A) if (B.has(w)) n++;
    if (!n) return 0;
    return n / Math.min(A.size, B.size) * 0.7 + n / Math.max(A.size, B.size) * 0.3;
}

// ── sections of a markdown body ─────────────────────────────────────────────
// [{ heading, level, body }] split at `##` (or `#` when a body uses no `##`);
// fenced code never splits. The first entry may have heading '' (the lead-in).
function splitSections(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    let fence = null, has2 = false;
    const marks = [];
    lines.forEach((l, i) => {
        const f = l.match(/^\s*(```+|~~~+)/);
        if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; return; }
        if (fence) return;
        const h = l.match(/^\s{0,3}(#{1,2})\s+(.+?)\s*#*\s*$/);
        if (h) { marks.push({ i, level: h[1].length, heading: h[2] }); if (h[1].length === 2) has2 = true; }
    });
    const cuts = has2 ? marks.filter(m => m.level === 2 || m.level === 1) : marks;
    const out = [];
    const first = cuts.length ? cuts[0].i : lines.length;
    const lead = lines.slice(0, first).join('\n').trim();
    if (lead) out.push({ heading: '', level: 0, body: lead });
    cuts.forEach((m, k) => {
        const end = k + 1 < cuts.length ? cuts[k + 1].i : lines.length;
        out.push({ heading: m.heading, level: m.level, body: lines.slice(m.i + 1, end).join('\n').trim() });
    });
    return out;
}
const joinSections = (list) => list.map(s => (s.heading ? `${'#'.repeat(s.level || 2)} ${s.heading}${s.body ? `\n\n${s.body}` : ''}` : s.body)).filter(Boolean).join('\n\n');

function findSection(list, name) {
    const want = normHead(name);
    if (!want) return -1;
    let best = -1, score = 0;
    list.forEach((s, i) => { if (!s.heading) return; const v = normHead(s.heading) === want ? 2 : headScore(s.heading, name); if (v > score) { score = v; best = i; } });
    return score >= 0.6 ? best : -1;
}

// Sections that close a document: new content goes before them.
const isClosing = (h) => /^(?:conclusions?|recommendations?|recommended|bottom line|verdict|next steps?|final|sources?|references?|appendix|methodology|limitations|further reading|key takeaways?|which (?:one|should)|how to choose|decision|summary and)\b/i.test(normHead(h));
function closingIndex(list) {
    let i = list.length;
    while (i > 0 && list[i - 1].heading && isClosing(list[i - 1].heading)) i--;
    return i;
}
// The team's finished sections the writer neither placed nor covered itself go
// in before the closing part. items: [{ name, text }] → { markdown, added }.
function addMissingSections(source, items) {
    const list = splitSections(source), added = [];
    const ready = (items || []).map((it) => {
        let body = cleanAgentSection(it.text);
        const own = body.match(/^\s*#{1,4}\s+([^\n]+)\n*/);
        if (own) body = body.slice(own[0].length);
        const heading = own ? own[1].replace(/\s*#+\s*$/, '') : it.name;
        return { name: it.name, heading, body, words: new Set([...headWords(heading), ...headWords(it.name)].filter(w => w.length > 2)) };
    });
    // What tells the items apart: "Tailscale: pricing and features" and
    // "ZeroTier: pricing and features" are two subjects, not one.
    for (const r of ready) r.own = [...r.words].filter(w => !ready.some(o => o !== r && o.words.has(w)));
    const heads = list.filter(x => x.heading).map(x => ({ heading: x.heading, words: headWords(x.heading) }));
    for (const r of ready) {
        if (r.body.replace(/\s+/g, ' ').length < 200) continue;
        const others = ready.filter(o => o !== r).flatMap(o => o.own);
        // Covered: the writer has a section about exactly this subject.
        const covered = heads.some(h => (ready.length > 1 && r.own.length
            ? r.own.some(w => h.words.has(w)) && !others.some(w => h.words.has(w))
            : headScore(h.heading, r.heading) >= 0.6 || headScore(h.heading, r.name) >= 0.6));
        if (covered) continue;
        list.splice(closingIndex(list), 0, { heading: r.heading, level: 2, body: r.body.replace(/^(#{1,5})(?=\s)/gm, () => '###') });
        added.push(r.heading);
    }
    return { markdown: added.length ? joinSections(list) : source, added };
}

// The report's lines most like a text that was not found.
function closestLines(source, want, max = 2) {
    const grams = (s) => { const t = String(s).toLowerCase().replace(/\s+/g, ' ').trim(); const g = new Map(); for (let i = 0; i < t.length - 1; i++) { const k = t.slice(i, i + 2); g.set(k, (g.get(k) || 0) + 1); } return { g, n: Math.max(1, t.length - 1) }; };
    const w = grams(String(want).split('\n').sort((a, b) => b.length - a.length)[0]);
    return String(source).split('\n').filter(l => l.trim().length > 8).map((l) => {
        const x = grams(l); let hit = 0;
        for (const [k, v] of w.g) hit += Math.min(v, x.g.get(k) || 0);
        return { l, s: (2 * hit) / (w.n + x.n) };
    }).filter(x => x.s >= 0.5).sort((a, b) => b.s - a.s).slice(0, max).map(x => x.l.trim().slice(0, 400));
}

// One edit on a markdown body → { markdown, changed, error, sections }.
// action: replace (default) | append | add | remove. `find`/`replace` swaps
// exact text instead. `after` places a new section.
function editMarkdown(source, { section = '', markdown = '', action = '', find = '', replace = '', after = '' } = {}) {
    const list = splitSections(source);
    const names = () => list.filter(s => s.heading).map(s => s.heading);
    if (find) {
        const at = source.indexOf(find);
        if (at >= 0) return { markdown: source.slice(0, at) + String(replace) + source.slice(at + find.length), changed: 'text', sections: names() };
        const rx = new RegExp(String(find).trim().split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
        if (rx.test(source)) return { markdown: source.replace(rx, () => String(replace)), changed: 'text', sections: names() };
        const near = closestLines(source, find);
        return { error: `the text to find is not in the report (it may have changed in an earlier edit)${near.length ? ' — the closest lines are in `closest`: copy one exactly, or replace its whole section' : ''}`, closest: near, sections: names() };
    }
    const incoming = splitSections(markdown);
    // Several headed sections in one edit: apply each to its own section.
    const headed = incoming.filter(s => s.heading);
    if (!section && headed.length) {
        let cur = source; const done = [];
        for (const s of headed) { const r = editMarkdown(cur, { section: s.heading, markdown: s.body, action: action || 'replace', after }); if (r.error) return r; cur = r.markdown; done.push(r.changed); }
        return { markdown: cur, changed: done.join('; '), sections: splitSections(cur).filter(s => s.heading).map(s => s.heading) };
    }
    if (!section) return { error: 'name the section to change (section), or give markdown that starts with its ## heading', sections: names() };
    const i = findSection(list, section);
    const act = String(action || (i < 0 ? 'add' : 'replace')).toLowerCase();
    // A body that repeats its own heading must not print it twice.
    let heading = null, body = String(markdown || '').trim();
    if (incoming.length && incoming[0].heading && headScore(incoming[0].heading, section) >= 0.6) {
        heading = incoming[0].heading; body = joinSections([{ heading: '', level: 0, body: incoming[0].body }, ...incoming.slice(1).map(s => ({ ...s, level: Math.max(3, s.level + 1) }))]);
    }
    if (act === 'remove' || act === 'delete') {
        if (i < 0) return { error: `no section "${section}"`, sections: names() };
        const gone = list.splice(i, 1)[0];
        return { markdown: joinSections(list), changed: `removed "${gone.heading}"`, sections: names() };
    }
    if (!body) return { error: 'markdown is empty', sections: names() };
    if (i >= 0 && act !== 'add') {
        const s = list[i];
        s.body = act === 'append' ? `${s.body}\n\n${body}` : body;
        if (heading && act === 'replace') s.heading = heading;
        return { markdown: joinSections(list), changed: `${act === 'append' ? 'added to' : 'replaced'} "${s.heading}"`, sections: names() };
    }
    const at = after ? findSection(list, after) : -1;
    const item = { heading: heading || section, level: 2, body };
    if (at >= 0) list.splice(at + 1, 0, item); else list.splice(isClosing(item.heading) ? list.length : closingIndex(list), 0, item);
    return { markdown: joinSections(list), changed: `added "${item.heading}"`, sections: names() };
}

// ── the built-in design ─────────────────────────────────────────────────────
const ACCENTS = { blue: ['#1f5fd0', '#7fb0ff'], teal: ['#0f766e', '#4fd1c5'], green: ['#15803d', '#5fd38a'], purple: ['#6d3fc4', '#b79cff'], red: ['#b4232a', '#ff8f8a'], orange: ['#b45309', '#f5b04d'], slate: ['#334155', '#a9b8cc'] };
function themeCss({ theme = 'light', accent = 'blue' } = {}) {
    const dark = theme === 'dark';
    const custom = /^#[0-9a-f]{6}$/i.test(String(accent || ''));
    const a = custom ? accent : (ACCENTS[String(accent || '').toLowerCase()] || ACCENTS.blue)[dark ? 1 : 0];
    const v = dark
        ? `--bg:#0f1217;--paper:#161a21;--soft:#1c222b;--ink:#e6ebf2;--ink2:#a4b0c0;--line:#2a323e;--good:#4ecb8f;--good-bg:#12261d;--bad:#ff8079;--bad-bg:#2c1718;--warn:#f2b455;--warn-bg:#2a2112;--info-bg:#16202e`
        : `--bg:#f3f5f8;--paper:#ffffff;--soft:#f5f7fa;--ink:#17212f;--ink2:#54627a;--line:#dfe5ec;--good:#13734a;--good-bg:#e8f5ee;--bad:#b3261e;--bad-bg:#fcebea;--warn:#935300;--warn-bg:#fdf3e2;--info-bg:#eef4fd`;
    return `:root{${v};--accent:${a};color-scheme:${dark ? 'dark' : 'light'}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 "Segoe UI",-apple-system,BlinkMacSystemFont,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
.page{max-width:940px;margin:36px auto;background:var(--paper);border:1px solid var(--line);border-radius:14px;overflow:hidden}
.page>header{padding:44px 56px 30px;border-bottom:1px solid var(--line);border-top:5px solid var(--accent)}
.page>main{padding:10px 56px 44px}
h1{font-size:33px;line-height:1.2;letter-spacing:-.02em;margin:0;text-wrap:balance}
.sub{font-size:17.5px;color:var(--ink2);margin:12px 0 0;max-width:68ch}.byline{font-size:13.5px;color:var(--ink2);margin:18px 0 0}
h2{font-size:22px;line-height:1.3;letter-spacing:-.01em;margin:42px 0 12px;break-after:avoid;text-wrap:balance}
h3{font-size:17px;margin:28px 0 8px;break-after:avoid}h4{font-size:15px;margin:22px 0 6px;break-after:avoid}
p{margin:12px 0}a{color:var(--accent);overflow-wrap:anywhere}ul,ol{margin:12px 0;padding-left:24px}li{margin:6px 0}li.task{list-style:none;margin-left:-20px}
main>p:first-child{font-size:17.5px}
code{font:.87em/1.5 ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;background:var(--soft);border:1px solid var(--line);border-radius:5px;padding:1px 5px;overflow-wrap:anywhere}
pre{background:var(--soft);border:1px solid var(--line);border-radius:9px;padding:14px 16px;overflow-x:auto;font-size:13.5px}pre code{background:none;border:0;padding:0;overflow-wrap:normal;font-size:inherit}
.table-wrap{overflow-x:auto;margin:18px 0}table{width:100%;border-collapse:collapse;font-size:14.5px}
th{text-align:left;font-weight:650;border-bottom:2px solid var(--line);padding:9px 12px;vertical-align:bottom}td{border-bottom:1px solid var(--line);padding:10px 12px;vertical-align:top}tr{break-inside:avoid}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.pill{display:inline-block;font-size:12.5px;font-weight:650;border-radius:999px;padding:1px 10px;background:var(--soft);color:var(--ink2);white-space:nowrap}
.pill.good{background:var(--good-bg);color:var(--good)}.pill.bad{background:var(--bad-bg);color:var(--bad)}.pill.warn{background:var(--warn-bg);color:var(--warn)}
.callout{background:var(--info-bg);border-radius:10px;padding:14px 18px;margin:18px 0;break-inside:avoid}.callout p:first-of-type{margin-top:4px}.callout p:last-child,.callout ul:last-child{margin-bottom:0}.callout-t{color:var(--accent)}
.callout.good{background:var(--good-bg)}.callout.good .callout-t{color:var(--good)}.callout.bad{background:var(--bad-bg)}.callout.bad .callout-t{color:var(--bad)}.callout.warn{background:var(--warn-bg)}.callout.warn .callout-t{color:var(--warn)}
blockquote{margin:18px 0;padding:2px 0 2px 18px;border-left:3px solid var(--line);color:var(--ink2)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:20px 0}.card{border:1px solid var(--line);border-radius:10px;padding:15px 17px;break-inside:avoid;min-width:0}.card h4{margin:0;font-size:13.5px;font-weight:600;color:var(--ink2)}.card p{margin:6px 0 0;font-size:14.5px;overflow-wrap:anywhere}.stages{margin:18px 0}
.kpi-v{font-size:27px;font-weight:700;line-height:1.25;letter-spacing:-.02em;margin-top:4px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.kpi-n{margin-top:3px}.small{font-size:13.5px;color:var(--ink2)}
.kpi.good .kpi-n{color:var(--good)}.kpi.bad .kpi-n{color:var(--bad)}.kpi.warn .kpi-n{color:var(--warn)}
.stage{display:flex;gap:14px;margin:0;padding:0 0 18px;position:relative;break-inside:avoid}.stage:not(:last-child)::before{content:"";position:absolute;left:14px;top:30px;bottom:0;width:2px;background:var(--line)}.stage .n{flex:0 0 30px;height:30px;border-radius:50%;display:grid;place-items:center;background:var(--accent);color:var(--paper);font-weight:700;font-size:13.5px;z-index:1}.stage .n.x{background:var(--bad)}.stage p{margin:2px 0 0}
.toc{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:14px;margin:22px 0 0}.toc a{text-decoration:none}.toc a:hover{text-decoration:underline}
hr{border:0;border-top:1px solid var(--line);margin:30px 0}img{max-width:100%;height:auto}figure{margin:20px 0}figure.img img{border:1px solid var(--line);border-radius:9px;display:block}
footer{padding:18px 56px 30px;font-size:13px;color:var(--ink2);border-top:1px solid var(--line)}
@media(max-width:680px){.page{margin:0;border:0;border-radius:0}.page>header{padding:30px 20px 22px}.page>main{padding:4px 20px 30px}footer{padding:16px 20px 26px}h1{font-size:27px}.grid{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}}
@media print{@page{margin:14mm}body{background:var(--paper);font-size:11pt}.page{margin:0;border:0;max-width:none;border-radius:0}.page>header{padding:0 0 18px;border-top:0}.page>main{padding:0}footer{padding:14px 0 0}h2{margin-top:26px}a{color:inherit}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}`;
}

const today = () => new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
// A title typed again as the body's first heading is dropped.
function dropRepeatedTitle(text, title) {
    const m = String(text || '').match(/^\s*#\s+(.+?)\s*#*\s*(?:\n|$)/);
    return m && (!title || headScore(m[1], title) >= 0.5) ? { text: text.slice(m[0].length), title: title || m[1].replace(/[*_`]/g, '') } : { text, title };
}

// { title, subtitle, markdown, kpis, charts, theme, accent, author, footer } →
// { html, sections, warnings, title }
function buildReport(args = {}) {
    const warnings = [];
    const t = dropRepeatedTitle(String(args.markdown || ''), String(args.title || '').trim());
    const title = t.title || 'Report';
    let body = t.text;
    const kpis = md.normalizeKpis(args.kpis);
    // Separate `charts` go where {{chart:1}} stands, else after the first section.
    const charts = (Array.isArray(args.charts) ? args.charts : args.charts ? [args.charts] : []).map((c) => { const r = md.parseChart(c); if (r.error) warnings.push(`a chart was left out: ${r.error}`); return r.error ? null : r; });
    const toc = [];
    const opts = { image: args.image, toc, warnings, defang: md.isSecurityText(body) };
    let html = md.render(body, opts);
    const unplaced = [];
    charts.forEach((c, i) => {
        if (!c) return;
        const rx = new RegExp(`(?:<p>)?\\{\\{\\s*chart\\s*:?\\s*${i + 1}\\s*\\}\\}(?:</p>)?`, 'i');
        if (rx.test(html)) html = html.replace(rx, () => c.html); else unplaced.push(c.html);
    });
    if (unplaced.length) {
        const at = html.indexOf('<h2', html.indexOf('<h2') + 1);
        html = at > 0 ? `${html.slice(0, at)}${unplaced.join('')}\n${html.slice(at)}` : `${html}\n${unplaced.join('')}`;
    }
    html = html.replace(/<p>\{\{\s*chart[^}]*\}\}<\/p>/gi, '');
    const dark = String(args.theme || '').toLowerCase() === 'dark';
    const h2 = toc.filter(x => x.level === 2);
    const nav = h2.length >= 5 ? `<nav class="toc">${h2.map(x => `<a href="#${x.id}">${x.html}</a>`).join('')}</nav>` : '';
    const by = [args.author, args.date || today()].filter(Boolean).map(esc).join(' · ');
    const page = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>${themeCss({ theme: dark ? 'dark' : 'light', accent: args.accent })}
${/class="rc"/.test(html) ? chartCss(dark) : ''}</style></head>
<body><div class="page">
<header><h1>${md.inline(title)}</h1>${args.subtitle ? `<p class="sub">${md.inline(args.subtitle)}</p>` : ''}<p class="byline">${by}</p>${nav}</header>
<main>
${kpis.length ? md.kpisHtml(kpis) : ''}${html}
</main>${args.footer ? `<footer>${md.inline(args.footer)}</footer>` : ''}
</div></body></html>
`;
    return { html: page, title, sections: h2.map(x => x.text), warnings };
}

// ── user templates ──────────────────────────────────────────────────────────
// The object literal starting at `open` ('{'), aware of strings and comments.
function balanced(text, open) {
    let depth = 0, q = null;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
        if (c === '"' || c === "'" || c === '`') { q = c; continue; }
        if (c === '/' && text[i + 1] === '/') { const n = text.indexOf('\n', i); if (n < 0) return -1; i = n; continue; }
        if (c === '/' && text[i + 1] === '*') { const n = text.indexOf('*/', i + 2); if (n < 0) return -1; i = n + 1; continue; }
        if (c === '{' || c === '[') depth++;
        else if (c === '}' || c === ']') { depth--; if (!depth) return i; }
    }
    return -1;
}
const PLACEHOLDER = /\{\{\s*([A-Za-z][\w .\-/]*?)\s*\}\}/g;
const DATA_DECL = /(?:(?:const|let|var)\s+|window\.)([A-Za-z_$][\w$]*)\s*=\s*(?=\{)/g;

// Pull an HTML document out of a longer text (a system prompt): { html, before,
// after, start, end } or null. A template may lack <!DOCTYPE> and <html>.
function extractTemplate(text, minChars = 1500) {
    const t = String(text || '');
    let s = t.search(/<!DOCTYPE html|<html[\s>]/i);
    if (s < 0) {
        const style = t.search(/<style[\s>]/i);
        if (style < 0) return null;
        // Start at the first tag of the run that leads to <style>.
        const head = t.slice(0, style);
        const tag = head.search(/^[ \t]*<(?:title|meta|link|head|!--)[^\n]*$/im);
        s = tag >= 0 ? tag : style;
    }
    const close = t.toLowerCase().lastIndexOf('</html>');
    let e = close > s ? close + 7 : -1;
    if (e < 0) { const all = [...t.matchAll(/<\/(?:script|div|body|footer|main|section|style)>/gi)]; e = all.length ? all[all.length - 1].index + all[all.length - 1][0].length : -1; }
    if (e - s < minChars) return null;
    return { html: t.slice(s, e), before: t.slice(0, s), after: t.slice(e), start: s, end: e };
}

function analyzeTemplate(html) {
    const h = String(html || '');
    // A data object the page renders from: explicit markers win, else the
    // biggest all-data object assigned at the top of a script.
    const mark = h.match(/\/\*\s*[\w -]*DATA[\w -]*START[\s\S]*?\*\//i);
    let data = null;
    const scripts = [...h.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
    const inScript = (i) => scripts.some(m => i >= m.index && i < m.index + m[0].length);
    for (const m of h.matchAll(DATA_DECL)) {
        if (!inScript(m.index)) continue;
        const open = m.index + m[0].length, close = balanced(h, open);
        if (close < 0) continue;
        const text = h.slice(open, close + 1);
        if (/=>|\bfunction\b|\breturn\b|document\./.test(text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''))) continue;
        const named = /^(config|report|data|report_?data|report_?config|content|settings|payload)$/i.test(m[1]);
        const marked = mark && m.index > mark.index && m.index - mark.index < 400;
        if (!named && !marked) continue;
        const score = (marked ? 1e6 : 0) + text.length;
        if (!data || score > data.score) data = { name: m[1], start: open, end: close + 1, text, score };
    }
    const placeholders = [...new Set([...h.matchAll(PLACEHOLDER)].map(m => m[1].trim()))];
    const headings = [...h.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map(m => stripTags(m[1]));
    const kind = data ? 'data' : (placeholders.length || headings.length >= 2) ? 'sections' : 'plain';
    const first = h.search(/<h2\b/i), foot = h.search(/<footer\b/i);
    const headFields = kind === 'sections' ? [...new Set([...(first > 0 ? h.slice(0, first) : h).matchAll(PLACEHOLDER), ...(foot > 0 ? h.slice(foot) : '').matchAll(PLACEHOLDER)].map(m => m[1].trim()))] : [];
    const title = stripTags((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    return { kind, title, data: data ? { name: data.name, start: data.start, end: data.end, text: data.text } : null, placeholders, headings, headFields, needsJs: !!data || scripts.length > 0 };
}

// How the template's own code reads the lists it leaves empty ("months:[]" —
// names or indexes?): one line of that code per key answers it.
function listUsage(html, info) {
    const base = parseObject(info.data.text);
    if (!base) return [];
    const keys = new Set();
    const walk = (o) => { if (Array.isArray(o)) o.forEach(walk); else if (isObj(o)) for (const [k, v] of Object.entries(o)) { if (Array.isArray(v) && !v.length) keys.add(k); walk(v); } };
    walk(base);
    const code = html.slice(0, info.data.start) + '\n'.repeat(3) + html.slice(info.data.end);
    const out = [];
    for (const k of keys) {
        const uses = [...code.matchAll(new RegExp(`[^\\n;]{0,40}\\.${k}\\b[^\\n;]{0,110}`, 'g'))].map(m => m[0].trim())
            .map(u => ({ u, v: (new RegExp(`\\.${k}\\)?\\.(?:map|reduce|forEach|includes|indexOf|some|filter|find)\\(`).test(u) ? 2 : 0) + (new RegExp(`\\.${k}\\.length`).test(u) ? -1 : 0) }))
            .sort((x, y) => y.v - x.v);
        if (uses.length) out.push(`${k}: ${uses[0].u}`);
        if (out.length >= 10) break;
    }
    return out;
}

// What replaces the template's source in the prompt: only what the model must
// know to fill it.
function templateOutline(info, path, html = '') {
    const head = `[HTML REPORT TEMPLATE — the full file is loaded on the server (${path}); its code is omitted here because you never retype it. create_report fills it and leaves the design and code unchanged.`;
    if (info.kind === 'data') {
        return `${head}\nIt renders everything from one data object, ${info.data.name}. Call create_report with \`data\` = that object, filled in (valid JSON, same keys). The object as it is in the template:\n${info.data.text}\n${(() => { const u = html ? listUsage(html, info) : []; return u.length ? `How the page's code reads the empty lists (gives you the expected type, e.g. month indexes 0-11 rather than names):\n${u.map(x => `  ${x}`).join('\n')}\n` : ''; })()}]`;
    }
    const f = info.headFields.filter(x => !AUTO_FIELD(x));
    return `${head}\nCall create_report with: title; subtitle; ${f.length ? `\`fields\` = values for its header/footer placeholders (${f.join(', ')}); ` : ''}and \`markdown\` = the body, one "## " section per template section, in this order:\n${info.headings.map(x => `## ${x}`).join('\n')}\nWrite tables, lists, code blocks, callouts (> [!WARNING] …, > [!DANGER] …, > [!TIP] …), \`\`\`cards and \`\`\`stages blocks in the markdown — they come out in the template's own styles. Repeat rows and cards as often as the content needs; skip a section only if there is nothing to say.]`;
}

const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
function deepMerge(base, over) {
    if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
    const out = { ...base };
    for (const k of Object.keys(over)) out[k] = isObj(base[k]) && isObj(over[k]) ? deepMerge(base[k], over[k]) : over[k];
    return out;
}
function parseObject(text) {
    try { return JSON.parse(text); } catch (_) { /* next */ }
    try { return require('json5').parse(text); } catch (_) { /* next */ }
    try { return JSON.parse(require('jsonrepair').jsonrepair(text)); } catch (_) { return null; }
}
// Dotted paths that are still blank, and keys the template does not have.
function dataGaps(base, filled) {
    const empty = [], unknown = [];
    const walk = (b, f, p) => {
        if (Array.isArray(f)) { if (!f.length) empty.push(p); return; }
        if (isObj(f)) { for (const k of new Set([...Object.keys(isObj(b) ? b : {}), ...Object.keys(f)])) { const q = p ? `${p}.${k}` : k; if (isObj(b) && Object.keys(b).length && !(k in b)) unknown.push(q); else walk(isObj(b) ? b[k] : undefined, f[k], q); } return; }
        if (f === '' || f === null || f === undefined || (typeof f === 'string' && /^\s*(?:\{\{.*\}\}|TODO|TBD|XX+)\s*$/i.test(f))) empty.push(p);
    };
    walk(base, filled, '');
    return { empty, unknown };
}

const DATE_FIELD = /(?:^|_|\b)(?:date|yyyy-?mm-?dd|generated|today)(?:$|_|\b)/i;
const TITLE_FIELD = /^(?:report_?)?(?:main_?)?(?:title|heading|name)$|^report_main_heading$|^report_title$/i;
const SUB_FIELD = /subtitle|tagline|executive_subtitle/i;
const AUTO_FIELD = (n) => DATE_FIELD.test(n) || TITLE_FIELD.test(n) || SUB_FIELD.test(n);
const key = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function isDarkDesign(html) {
    const css = (html.match(/<style[^>]*>([\s\S]*?)<\/style>/i) || [])[1] || '';
    const bg = css.match(/--(?:bg|background|page)\s*:\s*(#[0-9a-f]{3,8})/i) || css.match(/body\s*\{[^}]*background(?:-color)?\s*:\s*(#[0-9a-f]{3,8})/i);
    if (!bg) return false;
    let x = bg[1].slice(1); if (x.length < 6) x = x.split('').slice(0, 3).map(c => c + c).join('');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16));
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 110;
}
// Rules for blocks the template does not style itself, in neutral colours.
function missingCss(html) {
    const has = (c) => new RegExp(`\\.${c}[\\s{.:,>]`).test(html);
    const dark = isDarkDesign(html), line = dark ? '#ffffff22' : '#00000018', soft = dark ? '#ffffff0d' : '#0000000a';
    const r = ['.card,.callout,.stage{overflow-wrap:anywhere;min-width:0}.table-wrap{overflow-x:auto}.num{text-align:right;font-variant-numeric:tabular-nums}img{max-width:100%;height:auto}.callout.warn .callout-t,.callout .callout-t{margin-right:2px}'];
    // Browser-default link blue is unreadable on a dark page.
    if (!/(?:^|\})\s*a(?:[:,][^{}]*)?\s*\{[^}]*color/i.test((html.match(/<style[^>]*>([\s\S]*?)<\/style>/i) || [])[1] || '')) r.push(`a{color:${dark ? '#8dc4ff' : '#1f5fd0'};overflow-wrap:anywhere}.toc a{color:inherit}`);
    if (!has('callout')) r.push(`.callout{background:${soft};border-radius:8px;padding:12px 16px;margin:16px 0}`);
    if (!has('grid')) r.push('.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:16px 0}');
    if (!has('card')) r.push(`.card{border:1px solid ${line};border-radius:8px;padding:14px}`);
    r.push('.kpi-v{font-size:22px!important;font-weight:700;line-height:1.3;color:inherit!important}');
    if (!has('stage')) r.push(`.stage{display:flex;gap:12px;margin:10px 0;padding:12px;border:1px solid ${line};border-radius:8px}.stage .n{flex:0 0 28px;height:28px;border-radius:50%;display:grid;place-items:center;background:${soft};font-weight:700}`);
    if (!has('small')) r.push('.small{font-size:.87em;opacity:.8}');
    if (!has('pill')) r.push(`.pill{display:inline-block;padding:1px 9px;border-radius:99px;background:${soft};font-size:.85em;font-weight:600}.pill.bad{color:${dark ? '#ff8c86' : '#b3261e'}}.pill.good{color:${dark ? '#7fdca0' : '#13734a'}}.pill.warn{color:${dark ? '#ffcf7a' : '#935300'}}`);
    return r.join('\n');
}

// Elements whose text is only unfilled placeholders are removed, innermost
// first; what is left over is blanked.
function dropUnfilled(html) {
    let h = html;
    for (const tag of ['code', 'li', 'span', 'h4', 'h3', 'p', 'pre', 'tr', 'figure']) {
        const rx = new RegExp(`[ \\t]*<${tag}\\b[^>]*>(?:(?!<${tag}\\b|</${tag}>)[\\s\\S])*?\\{\\{[^}]*\\}\\}(?:(?!<${tag}\\b)[\\s\\S])*?</${tag}>\\n?`, 'gi');
        // \u0001 marks a value that WAS filled in: an element holding one stays,
        // and only its blank placeholders go.
        h = h.replace(rx, (m) => (m.includes('\u0001') ? m : ''));
    }
    return h.replace(/\{\{[^}]*\}\}/g, '').replace(/\u0001/g, '');
}

// content → the user's template. Returns { html, title, sections, emptyFields,
// unknownFields, missingSections, warnings }.
function fillTemplate(template, args = {}) {
    const info = analyzeTemplate(template);
    const warnings = [];
    if (info.kind === 'data') {
        const base = parseObject(info.data.text) || {};
        let given = args.data;
        if (typeof given === 'string') given = parseObject(given);
        if (isObj(given) && Object.keys(given).length === 1 && isObj(given[info.data.name]) && !(info.data.name in base)) given = given[info.data.name];
        if (!isObj(given)) return { error: `this template is filled from its ${info.data.name} object: pass \`data\` with these keys: ${Object.keys(base).join(', ')}`, info };
        const filled = deepMerge(base, given);
        const gaps = dataGaps(base, filled);
        // Never let a value close the script element early. The escapes must
        // also be valid JSON: a template may JSON.parse the block.
        const json = JSON.stringify(filled, null, 2).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '\\u003c!--');
        let html = template.slice(0, info.data.start) + json + template.slice(info.data.end);
        const fields = isObj(args.fields) ? args.fields : {};
        html = html.replace(PLACEHOLDER, (m, n) => { const v = fields[n] ?? fields[Object.keys(fields).find(k => key(k) === key(n))]; return v == null ? m : esc(v); });
        return { html, title: args.title || filled.report_title || filled.title || info.title, sections: [], data: filled, emptyFields: gaps.empty, unknownFields: gaps.unknown, missingSections: [], warnings, info };
    }
    const t = dropRepeatedTitle(String(args.markdown || ''), String(args.title || '').trim());
    const title = t.title || info.title.replace(PLACEHOLDER, '').replace(/^[\s—–-]+|[\s—–-]+$/g, '') || 'Report';
    const dark = isDarkDesign(template);
    const list = splitSections(t.text);
    const kpis = md.normalizeKpis(args.kpis);
    const ids = new Map();
    const ro = { image: args.image, warnings, ids, defang: md.isSecurityText(t.text) };
    const renderBody = (s) => md.render(s, ro);

    // Cut the template at its h2 headings.
    const heads = [...template.matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi)].map(m => ({ i: m.index, len: m[0].length, attrs: m[1], text: stripTags(m[2]) }));
    let html;
    const missing = [], used = new Set(), finalHeads = [];
    if (!heads.length) {
        const at = template.search(/<\/main>|<\/body>|<footer\b/i);
        const body = `${kpis.length ? md.kpisHtml(kpis) : ''}${md.render(t.text, ro)}`;
        html = at > 0 ? template.slice(0, at) + body + template.slice(at) : template + body;
    } else {
        // The last region ends where the page's closing part starts: its
        // footer, or the closing tags before </body>.
        const lastStart = heads[heads.length - 1].i + heads[heads.length - 1].len;
        const tailSrc = template.slice(lastStart);
        let tail = tailSrc.search(/(?:<!--[^>]*-->\s*)?<footer\b/i);
        if (tail < 0) { const m = tailSrc.match(/(?:\s*<\/(?:div|main|section|article)>)*\s*(?:<script\b[\s\S]*)?<\/body>/i); tail = m ? m.index : tailSrc.length; }
        const end = lastStart + tail;
        const pre = template.slice(0, heads[0].i).replace(/(?:\s*<!--[^>]*-->\s*)$/, '\n  ');
        const regions = heads.map((h, k) => ({ ...h, html: template.slice(h.i + h.len, k + 1 < heads.length ? heads[k + 1].i : end) }));
        // Match each template section to the content section about the same
        // thing; best scores first, each used once.
        const pairs = [];
        regions.forEach((r, ri) => list.forEach((s, si) => { if (s.heading) { const v = headScore(r.text, s.heading); if (v >= 0.5) pairs.push({ ri, si, v }); } }));
        pairs.sort((a, b) => b.v - a.v || a.ri - b.ri);
        const of = new Map();
        for (const p of pairs) if (!of.has(p.ri) && !used.has(p.si)) { of.set(p.ri, p.si); used.add(p.si); }
        const parts = [];
        const emit = (attrs, text, body) => {
            const idm = String(attrs || '').match(/\bid\s*=\s*["']([^"']+)/i);
            let id = idm ? idm[1] : md.slug(text);
            while (finalHeads.some(f => f.id === id)) id += '-2';
            finalHeads.push({ id, text });
            const rest = String(attrs || '').replace(/\s*\bid\s*=\s*["'][^"']*["']/i, '');
            parts.push(`<h2 id="${esc(id)}"${rest}>${md.inline(text)}</h2>\n${body}\n`);
        };
        const lead = list.find(s => !s.heading);
        let pending = [lead && lead.body ? renderBody(lead.body) : '', kpis.length ? md.kpisHtml(kpis) : ''].filter(Boolean).join('\n');
        // Content sections the template has no place for keep their position
        // relative to the sections around them.
        const order = [];
        regions.forEach((r, ri) => order.push({ r, si: of.has(ri) ? of.get(ri) : null }));
        const extra = list.map((s, si) => ({ s, si })).filter(x => x.s.heading && !used.has(x.si));
        for (const x of extra) {
            let at = -1;
            order.forEach((o, k) => { if (o.si != null && o.si < x.si) at = k; });
            order.splice(at + 1, 0, { r: null, si: x.si });
        }
        let number = 0;
        const numbered = regions.filter(r => /^\s*\d+\s*[.·:)\-–—]/.test(r.text)).length >= regions.length / 2;
        const relabel = (text) => {
            number += 1;
            if (!numbered) return text;
            const m = regions[0].text.match(/^\s*\d+(\s*[.·:)\-–—]\s*)/);
            return `${number}${m ? m[1] : ' · '}${String(text).replace(/^\s*\d+(?:\.\d+)*\s*[.·:)\-–—]+\s*/, '')}`;
        };
        for (const o of order) {
            if (o.si == null) {
                const fixed = !PLACEHOLDER.test(o.r.html); PLACEHOLDER.lastIndex = 0;
                if (fixed && stripTags(o.r.html)) emit(o.r.attrs, relabel(o.r.text), o.r.html);
                else missing.push(o.r.text);
                continue;
            }
            const s = list[o.si];
            const body = (pending ? `${pending}\n` : '') + renderBody(s.body); pending = '';
            emit(o.r ? o.r.attrs : '', relabel(o.r ? o.r.text : s.heading), body);
        }
        html = pre + (pending || '') + parts.join('\n') + template.slice(end);
        // Contents links follow the sections that are really there.
        html = html.replace(/(<(nav|div|aside|ul)\b[^>]*class\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>)([\s\S]*?)(<\/\2>)/i, (m, open, _t, inner, close) => {
            const first = inner.search(/<a\b/i);
            if (first < 0) return m;
            const li = /<li\b/i.test(inner);
            const intro = inner.slice(0, li ? inner.search(/<(?:ul|ol|li)\b/i) : first);
            const links = finalHeads.map(f => `${li ? '<li>' : ''}<a href="#${esc(f.id)}">${md.inline(f.text)}</a>${li ? '</li>' : ''}`).join('\n    ');
            return `${open}${intro}${li && !/^<li/i.test(inner.slice(inner.search(/<(?:ul|ol|li)\b/i))) ? `<ul>${links}</ul>` : links}\n  ${close}`;
        });
    }
    // Header and footer placeholders.
    const fields = isObj(args.fields) ? args.fields : {};
    const byKey = new Map(Object.entries(fields).map(([k, v]) => [key(k), v]));
    const unfilled = [];
    html = html.replace(PLACEHOLDER, (m, n, off, all) => {
        let v = byKey.get(key(n));
        if (v == null && TITLE_FIELD.test(n)) v = title;
        if (v == null && SUB_FIELD.test(n)) v = args.subtitle || null;
        if (v == null && DATE_FIELD.test(n)) v = args.date || (/yyyy/i.test(n) ? new Date().toISOString().slice(0, 10) : today());
        if (v == null || v === '') { if (!SUB_FIELD.test(n)) unfilled.push(n); return m; }
        const inTitle = all.lastIndexOf('<title', off) > all.lastIndexOf('</title', off);
        return inTitle ? esc(String(v).replace(/[*_`]/g, '')) : `\u0001${md.inline(Array.isArray(v) ? v.join(', ') : String(v), { defang: ro.defang })}`;
    });
    html = dropUnfilled(html);
    const css = `${missingCss(template)}\n${/class="rc"/.test(html) ? chartCss(dark) : ''}`;
    html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, () => `<style>${css}</style>\n</head>`) : html.replace(/<\/style>/i, () => `\n${css}</style>`);
    return { html, title, sections: finalHeads.map(f => f.text), emptyFields: [...new Set(unfilled)], unknownFields: [], missingSections: missing, warnings, info };
}

// ── does this request ask for a document? ───────────────────────────────────
const DOC_NOUN = String.raw`(?:(?:html|pdf|word|docx|summary|status|executive|exec|incident|analysis|audit|research|progress|final|full|complete|professional|downloadable|investment|performance|market|comparison|technical|weekly|monthly|quarterly|annual|daily)[\s/-]+){0,5}(?:reports?|write-?ups?|white ?papers?|one-?pagers?|briefing(?: document| doc)?|(?:(?:word|pdf|one-?page|executive|policy|research|market|short|written|management)\s+)+briefs?|fact ?sheets?|case stud(?:y|ies)|proposals?|documents?|docx?|word (?:file|doc)|memos?|slide ?decks?|slides|presentations?|power ?points?|pptx?)`;
const DOC_VERB = String.raw`(?:make|create|build|generate|write|produce|prepare|give|send|get|put together|draft|compile|turn|convert|export|save|format|redo|finish|complete|continue|deliver|do|need|want|provide|update|fix)`;
const DOC_RE = new RegExp(String.raw`\b${DOC_VERB}\b[^.\n?]{0,80}?\b${DOC_NOUN}\b|\b(?:as|into|in|to) (?:an? |the )?(?:(?:nice|professional|downloadable|single)\s+)*(?:html|pdf|word|docx|power ?point|pptx)\b(?: (?:file|document|doc|report|page))?|\b${DOC_NOUN}\s+(?:on|about|for|of|comparing|covering|summari[sz]ing)\b`, 'i');
const NOT_DOC = /\b(?:bug report|weather report|news report|credit report|crash report|report(?:s|ed|ing)? (?:back|that|an? (?:bug|issue|error))|reports? (?:say|says|said|show|shows)|documentation|docs? (?:page|site)|according to|read (?:the|this|that) (?:report|document|pdf)|summari[sz]e (?:the|this|that|my|our) (?:attached |uploaded )?(?:report|document|pdf|doc)|what does (?:the|this|that)|app|game|website|landing page|script|component|function|tool)\b/i;
function wantsDocument(text) {
    const s = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/===\s*FILE[\s\S]*?END FILE[^=]*===/gi, ' ').slice(0, 3000);
    const m = s.match(DOC_RE);
    if (!m) return false;
    const near = s.slice(Math.max(0, m.index - 40), m.index + m[0].length + 30);
    // "build me an app that generates reports" is not a document.
    return !NOT_DOC.test(near) || /\b(?:html|pdf|word|docx) (?:summary |analysis )?report\b/i.test(near);
}
function wantedFormats(text) {
    const s = String(text || '').toLowerCase(), out = [];
    if (/\b(?:word|docx?|\.docx)\b/.test(s) && /\bword\b|docx/.test(s)) out.push('docx');
    if (/\bpdf\b/.test(s)) out.push('pdf');
    if (/\b(?:power ?point|pptx?|slide ?deck|slides|presentation)\b/.test(s)) out.push('pptx');
    if (/\bhtml\b|\bweb ?page\b/.test(s)) out.unshift('html');
    return out;
}
function parseFormats(v, fallback = ['html']) {
    const list = (Array.isArray(v) ? v : String(v || '').split(/[,+&/\s]+|\band\b/)).map(x => String(x).toLowerCase().replace(/^\./, '')).map(x => ({ word: 'docx', doc: 'docx', powerpoint: 'pptx', ppt: 'pptx', slides: 'pptx', htm: 'html', webpage: 'html', all: 'all' }[x] || x));
    if (list.includes('all')) return ['html', 'pdf', 'docx'];
    const ok = [...new Set(list.filter(x => ['html', 'pdf', 'docx', 'pptx'].includes(x)))];
    return ok.length ? ok : fallback;
}
function fileBase(name, title) {
    const raw = String(name || title || 'report').split(/[\\/]/).pop().replace(/\.(?:html?|pdf|docx?|pptx?|md)$/i, '');
    return raw.replace(/[^\w.-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80) || 'report';
}

// A background agent's report as a ready section: its narration, the line on
// what it could not confirm and a repeated heading are removed.
function cleanAgentSection(text) {
    let s = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    // Narration glued to the start ("I'll search…Let me read both…").
    const start = s.search(/^\s{0,3}(?:#{1,4}\s|[-*•]\s|\d+[.)]\s|\||\*\*|```|>)/m);
    if (start > 0 && start < 900 && /\b(?:I['’]ll|I will|I['’]m|let me|now I|I have|I found|based on my)\b/i.test(s.slice(0, start))) s = s.slice(start);
    // What the agent could not confirm is for the lead, not the reader.
    s = s.replace(/\n+\s*(?:[-*•]\s*)?(?:\*\*|_)?(?:Unverified|Could not (?:confirm|verify|find))\b[^\n]*(?:\n(?!\s*(?:#|\n|$))[^\n]*)*\s*$/i, '');
    return s.trim();
}
// {{section: Name}} → that agent's text under its own heading. `lookup(name)`
// returns { name, text } or null.
const SECTION_REF = /^[ \t]*\{\{\s*(?:section|agent)\s*:\s*([^}]+?)\s*\}\}[ \t]*$/gim;
const sectionRefs = (text) => [...String(text || '').matchAll(SECTION_REF)].map(m => m[1].trim());
function expandSections(text, lookup) {
    const missing = [], used = [];
    const src = String(text || '');
    const out = src.replace(SECTION_REF, (m, name, off) => {
        const hit = lookup(name);
        if (!hit || !String(hit.text || '').trim()) { missing.push(name); return ''; }
        used.push(hit.name);
        let body = cleanAgentSection(hit.text);
        // Under a heading the lead wrote itself, the agent's own is dropped;
        // otherwise the section gets one.
        const prev = src.slice(0, off).trimEnd().split('\n').pop() || '';
        const lead = prev.match(/^\s*(#{1,4})\s/);
        const own = body.match(/^\s*#{1,4}\s+([^\n]+)\n*/);
        if (own) body = body.slice(own[0].length);
        const depth = lead ? lead[1].length : 2;
        body = body.replace(/^(#{1,5})(?=\s)/gm, () => '#'.repeat(Math.min(6, depth + 1)));
        return lead ? body : `## ${own ? own[1].replace(/\s*#+\s*$/, '') : hit.name}\n\n${body}`;
    });
    return { markdown: out.replace(/\n{4,}/g, '\n\n\n'), used, missing };
}

module.exports = {
    addMissingSections, buildReport, fillTemplate, analyzeTemplate, extractTemplate, templateOutline, editMarkdown, splitSections, joinSections, findSection,
    deepMerge, wantsDocument, wantedFormats, parseFormats, fileBase, cleanAgentSection, expandSections, sectionRefs, headScore,
};
