'use strict';
// Report markdown → an editable PowerPoint deck (create_report format "pptx").
// One slide per `## ` section, split when it is long: bullets and prose as
// text, tables as real tables, ```chart blocks as native charts the user can
// edit, ```kpis as number tiles. Built in-process with pptxgenjs.

const md = require('./reportMarkdown');
const { splitSections } = require('./reportBuilder');
const { PALETTE, num } = require('./reportCharts');

const INK = '17212F', GREY = '54627A', ACCENT = '1F5FD0', LINE = 'DFE5EC', SOFT = 'F3F6FA';
const FONT = 'Calibri';
const L = 0.6, W = 12.13, TOP = 1.45, BOTTOM = 6.95; // 13.33 × 7.5 in

const plain = (s) => String(s || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, '$1').replace(/<br\s*\/?>/gi, ' ').replace(/\\([|*_`#])/g, '$1').trim();
// **bold** and `code` runs.
function runs(text, base = {}) {
    const out = [];
    plain(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/).forEach((p) => {
        if (!p) return;
        if (/^\*\*/.test(p)) out.push({ text: p.slice(2, -2), options: { ...base, bold: true } });
        else if (/^`/.test(p)) out.push({ text: p.slice(1, -1), options: { ...base, fontFace: 'Consolas' } });
        else out.push({ text: p.replace(/(^|\W)[*_](\S[^*_]*?)[*_](?=\W|$)/g, '$1$2'), options: { ...base } });
    });
    return out.length ? out : [{ text: '', options: base }];
}

// Section body → blocks in order.
function blocksOf(body) {
    const lines = String(body || '').split('\n'), out = [];
    let i = 0;
    const list = /^(\s*)(?:[-*+•]|\d{1,3}[.)])\s+(.*)$/;
    while (i < lines.length) {
        const l = lines[i];
        if (!l.trim() || /^\s*(?:-{3,}|\*{3,})\s*$/.test(l)) { i++; continue; }
        const f = l.match(/^\s*(```+|~~~+)\s*([\w-]*)/);
        if (f) {
            const buf = []; i++;
            while (i < lines.length && !/^\s*(?:```+|~~~+)\s*$/.test(lines[i])) buf.push(lines[i++]);
            i++;
            out.push({ type: 'fence', lang: f[2].toLowerCase(), text: buf.join('\n') }); continue;
        }
        const h = l.match(/^\s{0,3}#{1,6}\s+(.+)$/);
        if (h) { out.push({ type: 'head', text: h[1] }); i++; continue; }
        if (l.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
            const row = (x) => x.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
            const rows = [row(l)]; i += 2;
            while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(row(lines[i++]));
            out.push({ type: 'table', rows }); continue;
        }
        if (list.test(l)) {
            const items = [];
            while (i < lines.length && (list.test(lines[i]) || (lines[i].trim() && /^\s{2,}/.test(lines[i])))) {
                const m = lines[i].match(list);
                if (m) items.push({ text: m[2], level: Math.min(2, Math.floor(m[1].length / 2)), ordered: /^\s*\d/.test(lines[i]) }); else items[items.length - 1].text += ` ${lines[i].trim()}`;
                i++;
            }
            out.push({ type: 'list', items }); continue;
        }
        const buf = [];
        while (i < lines.length && lines[i].trim() && !/^\s*(?:#{1,6}\s|```|~~~)/.test(lines[i]) && !list.test(lines[i]) && !(lines[i].includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || ''))) buf.push(lines[i++].replace(/^\s*>\s?/, '').replace(/^\[!(\w+)\]\s*/, (_, w) => `**${w.charAt(0).toUpperCase()}${w.slice(1).toLowerCase()}:** `));
        if (buf.length) out.push({ type: 'text', text: buf.join(' ') }); else i++;
    }
    return out;
}

async function buildSlides({ title, subtitle, markdown, kpis, date }) {
    const Pptx = require('pptxgenjs');
    const p = new Pptx();
    p.layout = 'LAYOUT_WIDE';
    p.title = title;
    p.theme = { headFontFace: FONT, bodyFontFace: FONT };
    p.defineSlideMaster({ title: 'BODY', background: { color: 'FFFFFF' }, objects: [], slideNumber: { x: 12.3, y: 7.05, fontFace: FONT, fontSize: 10, color: GREY } });
    const cover = p.addSlide();
    cover.background = { color: 'FFFFFF' };
    cover.addShape('rect', { x: 0, y: 0, w: 0.28, h: 7.5, fill: { color: ACCENT } });
    cover.addText(plain(title), { x: 1, y: 2.2, w: 11.2, h: 1.6, fontFace: FONT, fontSize: 42, bold: true, color: INK, valign: 'bottom', fit: 'shrink' });
    if (subtitle) cover.addText(plain(subtitle), { x: 1, y: 3.95, w: 11, h: 0.9, fontFace: FONT, fontSize: 20, color: GREY, valign: 'top' });
    cover.addText(date, { x: 1, y: 6.5, w: 8, h: 0.4, fontFace: FONT, fontSize: 13, color: GREY });

    let slide = null, y = TOP, head = '';
    const begin = (t) => {
        head = t; y = TOP;
        slide = p.addSlide({ masterName: 'BODY' });
        slide.addText(plain(t).replace(/^\d+\s*[·.:)-]\s*/, ''), { x: L, y: 0.45, w: W, h: 0.75, fontFace: FONT, fontSize: 30, bold: true, color: INK, valign: 'middle', margin: 0, fit: 'shrink' });
    };
    const room = (h) => { if (y + h > BOTTOM && y > TOP + 0.05) begin(head); };
    const textHeight = (t, size, w = W) => Math.max(1, Math.ceil(plain(t).length / (w * 72 / (size * 0.49)))) * size * 1.28 / 72;

    const addKpis = (list) => {
        const k = list.slice(0, 8), per = Math.min(4, k.length), w = (W - (per - 1) * 0.2) / per, h = 1.45;
        for (let r = 0; r < Math.ceil(k.length / per); r++) {
            room(h);
            k.slice(r * per, r * per + per).forEach((x, c) => {
                const xx = L + c * (w + 0.2);
                slide.addShape('roundRect', { x: xx, y, w, h, rectRadius: 0.06, fill: { color: SOFT }, line: { color: LINE, width: 0.75 } });
                slide.addText([{ text: plain(x.label), options: { fontSize: 12, color: GREY, breakLine: true } }, { text: plain(x.value), options: { fontSize: 25, bold: true, color: INK, breakLine: !!x.note } }, ...(x.note ? [{ text: plain(x.note), options: { fontSize: 11.5, color: GREY } }] : [])], { x: xx + 0.08, y, w: w - 0.16, h, fontFace: FONT, valign: 'middle', fit: 'shrink' });
            });
            y += h + 0.2;
        }
    };
    const addChart = (c, after = 0) => {
        const s = c.spec, labels = s.data.map(d => String(d[s.xKey] ?? ''));
        const keys = (s.series && s.series.length ? s.series.map(q => ({ key: q.dataKey || q.name, name: q.name || q.dataKey, type: q.type })) : c.table.headers.slice(1).map(n => ({ key: n, name: n }))).filter(q => s.data.some(d => num(d[q.key]) != null));
        if (!keys.length) keys.push({ key: Object.keys(s.data[0] || {}).find(k => k !== s.xKey), name: s.title || 'Value' });
        const keep = Math.min(1.6, after); // text that follows stays on this slide
        const h = BOTTOM - y - 0.1 - keep >= 2.7 ? BOTTOM - y - 0.1 - keep : 5.3 - keep;
        room(h);
        const colors = PALETTE.light.map(x => x.slice(1));
        // One axis per chart: series on very different scales sit side by side.
        const peak = (k) => Math.max(1e-9, ...s.data.map(d => Math.abs(num(d[k.key]) || 0)));
        const groups = [];
        const round = ['pie', 'donut', 'radialBar'].includes(s.type);
        keys.forEach((k, i) => { k.color = colors[i % colors.length]; const g = !round && groups.find(x => peak(k) / x.peak < 12 && x.peak / peak(k) < 12); if (g) { g.keys.push(k); g.peak = Math.max(g.peak, peak(k)); } else groups.push({ keys: [k], peak: peak(k) }); });
        const shown = round ? groups.slice(0, 1) : groups.slice(0, 3), gw = (W - (shown.length - 1) * 0.3) / shown.length;
        shown.forEach((g, gi) => {
            const ks = g.keys, title = shown.length > 1 ? ks.map(k => k.name).join(', ') : (s.title || '');
            const opt = { x: L + gi * (gw + 0.3), y, w: gw, h, showTitle: !!title, title, titleFontFace: FONT, titleFontSize: 15, titleColor: INK, chartColors: round ? colors : ks.map(k => k.color), showLegend: ks.length > 1, legendPos: 'b', legendFontFace: FONT, legendFontSize: 13, catAxisLabelFontFace: FONT, valAxisLabelFontFace: FONT, catAxisLabelFontSize: 12, valAxisLabelFontSize: 12, valGridLine: { color: 'E6EAF0', size: 0.5 }, catGridLine: { style: 'none' } };
            const data = ks.map(k => ({ name: k.name, labels, values: s.data.map(d => num(d[k.key]) || 0) }));
            if (round) { slide.addChart(s.type === 'pie' ? 'pie' : 'doughnut', data, { ...opt, showLegend: true, legendPos: 'r', holeSize: 60, showPercent: true, dataLabelColor: 'FFFFFF', dataLabelFontSize: 13 }); return; }
            const line = s.type === 'line' || s.type === 'area' || ks.every(k => k.type === 'line');
            slide.addChart(line ? (s.type === 'area' ? 'area' : 'line') : 'bar', data, { ...opt, barDir: s.horizontal ? 'bar' : 'col', barGrouping: s.stacked ? 'stacked' : 'clustered', barGapWidthPct: 90, lineSize: 2.25, showValue: !line && ks.length === 1 && labels.length <= 14, dataLabelFontSize: 12, dataLabelColor: INK, ...(s.horizontal ? { catAxisOrientation: 'maxMin', valAxisHidden: true, valGridLine: { style: 'none' } } : {}) });
        });
        y += h + 0.15;
    };
    const addTable = (rows) => {
        const n = rows[0].length;
        const want = rows[0].map((_, c) => Math.min(44, Math.max(7, ...rows.map(r => plain(r[c] || '').length))));
        const sum = want.reduce((a, b) => a + b, 0), colW = want.map(v => v / sum * W);
        const size = rows.length > 9 || n > 6 ? 12 : 15;
        const rowH = (r) => Math.max(0.36, ...r.map((c, k) => textHeight(c, size, Math.max(0.5, colW[k] - 0.2)) + 0.14));
        let body = rows.slice(1);
        while (body.length) {
            let h = rowH(rows[0]), k = 0;
            if (y + h + rowH(body[0]) > BOTTOM && y > TOP + 0.05) begin(head);
            while (k < body.length && (k === 0 || y + h + rowH(body[k]) <= BOTTOM)) h += rowH(body[k++]);
            const cell = (c, hd) => ({ text: runs(c || '', { bold: hd, fontSize: size }), options: { fill: { color: hd ? 'EAF0FA' : 'FFFFFF' }, color: INK, valign: 'middle' } });
            slide.addTable([rows[0].map(c => cell(c, true)), ...body.slice(0, k).map(r => rows[0].map((_, c) => cell(r[c], false)))], { x: L, y, w: W, colW, fontFace: FONT, fontSize: size, border: { type: 'solid', pt: 0.5, color: LINE }, margin: [0.04, 0.1, 0.04, 0.1] });
            y += h + 0.2; body = body.slice(k);
            if (body.length) begin(head);
        }
    };
    const addText = (items) => {
        // Consecutive lines share one text box, cut where the slide is full.
        const size = 20;
        let batch = [], h = 0;
        const flush = () => { if (!batch.length) return; slide.addText(batch.flat(), { x: L, y, w: W, h: Math.max(0.4, h), fontFace: FONT, fontSize: size, color: INK, valign: 'top', margin: 0, paraSpaceAfter: 7 }); y += h + 0.12; batch = []; h = 0; };
        for (const it of items) {
            const ih = textHeight(it.text, size, W - (it.bullet ? 0.4 : 0)) + 0.1;
            if (y + h + ih > BOTTOM && (batch.length || y > TOP + 0.05)) { flush(); begin(head); }
            const r = runs(it.text, { fontSize: size - (it.level ? 2 : 0), ...(it.head ? { bold: true, color: ACCENT } : {}) });
            const para = it.bullet ? { bullet: it.ordered ? { type: 'number' } : { indent: 16 }, indentLevel: it.level || 0 } : {};
            Object.assign(r[0].options, para); // a second run with `bullet` would start a new item
            r[r.length - 1].options.breakLine = true;
            batch.push(r); h += ih;
        }
        flush();
    };

    const sections = splitSections(markdown);
    const top = md.normalizeKpis(kpis);
    if (top.length && !(sections[0] && !sections[0].heading)) sections.unshift({ heading: '', body: '' });
    for (const s of sections) {
        const blocks = blocksOf(s.body);
        if (!blocks.length && !(top.length && !s.heading)) continue;
        begin(s.heading || 'Summary');
        if (!s.heading && top.length) addKpis(top);
        let text = [];
        const flushText = () => { if (text.length) { addText(text); text = []; } };
        for (const [bi, b] of blocks.entries()) {
            if (b.type === 'text') { text.push({ text: b.text }); continue; }
            if (b.type === 'head') { text.push({ text: b.text, head: true }); continue; }
            if (b.type === 'list') { text.push(...b.items.map(x => ({ ...x, bullet: true }))); continue; }
            flushText();
            if (b.type === 'table') addTable(b.rows);
            else if (/^(kpis?|metrics|stats)$/.test(b.lang)) { const m = md.kpisFromText(b.text); if (m.length) addKpis(m); }
            else if (/^(chart|graph|render_chart)$/.test(b.lang)) { const c = md.parseChart(b.text); if (!c.error) { let after = 0; for (const n of blocks.slice(bi + 1)) { if (!['text', 'head', 'list'].includes(n.type)) break; for (const t of n.items || [n]) after += textHeight(t.text, 20) + 0.14; } addChart(c, after ? after + 0.15 : 0); } }
            else if (/^(cards?|stages?|timeline|steps|kill-?chain)$/.test(b.lang)) addText(blocksOf(md.toPlainMarkdown(`\`\`\`${b.lang}\n${b.text}\n\`\`\``)).flatMap(q => (q.items || []).map(x => ({ ...x, bullet: true }))));
            else {
                const code = b.text.split('\n').slice(0, 16), h = Math.min(4.8, code.length * 0.235 + 0.25);
                room(h);
                slide.addText(code.join('\n'), { x: L, y, w: W, h, fontFace: 'Consolas', fontSize: 12, color: INK, fill: { color: SOFT }, valign: 'top', margin: 8 });
                y += h + 0.2;
            }
        }
        flushText();
    }
    return onePropsPerParagraph(await p.write({ outputType: 'nodebuffer' }));
}

// pptxgenjs writes paragraph properties before EVERY run; only the first is
// valid, and the later ones switched the bullet off again for any item with a
// bold word in it.
async function onePropsPerParagraph(buf) {
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(buf);
    for (const name of Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
        const xml = await zip.file(name).async('string');
        const fixed = xml.replace(/<a:p>([\s\S]*?)<\/a:p>/g, (m, inner) => {
            let first = true;
            return `<a:p>${inner.replace(/<a:pPr\b(?:[^>]*\/>|[\s\S]*?<\/a:pPr>)/g, (pp, at) => { const keep = first && at === 0; first = false; return keep ? pp : ''; })}</a:p>`;
        });
        if (fixed !== xml) zip.file(name, fixed);
    }
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { buildSlides, blocksOf };
