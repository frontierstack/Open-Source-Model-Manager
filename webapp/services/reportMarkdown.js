'use strict';
// Markdown → HTML for generated reports. Small on purpose: it knows exactly
// the blocks a report needs, escapes everything else, and emits the class
// names report templates commonly style (.callout, .grid/.card, .stage, .tag,
// .toc), so the same content fits the built-in design and a user's template.
//
// Besides GitHub-flavoured markdown it understands fenced blocks:
//   ```kpis      Label | Value | note | good|bad|warn
//   ```cards     Title | text
//   ```stages    Title | text | critical
//   ```chart     render_chart JSON
// and callouts: `> [!WARNING] text` or `> **Key finding:** text`.

const { esc, renderChart } = require('./reportCharts');
const { normalizeChartArgs } = require('./chartSpec');

const TONES = {
    good: 'good', success: 'good', ok: 'good', up: 'good', positive: 'good', confirmed: 'good', tip: 'good', improving: 'good', pass: 'good', passed: 'good',
    bad: 'bad', danger: 'bad', critical: 'bad', error: 'bad', down: 'bad', negative: 'bad', caution: 'bad', malicious: 'bad', fail: 'bad', failed: 'bad', declining: 'bad',
    warn: 'warn', warning: 'warn', watch: 'warn', medium: 'warn', important: 'warn', risk: 'warn',
    info: 'info', note: 'info', neutral: 'info', summary: 'info', stable: 'info',
};
const tone = (w) => TONES[String(w || '').toLowerCase().replace(/[^a-z]/g, '')] || null;
const CALLOUT_WORDS = /^(?:\[!(\w+)\]\s*|\*\*\s*((?:key |critical |important |main )?(?:finding|findings|takeaway|takeaways|risk|note|tip|warning|important|caution|danger|critical|success|confirmed|summary|recommendation|bottom line|verdict|info)s?)\s*[:.]?\s*\*\*\s*[:.—-]?\s*)/i;
const CALLOUT_TONE = (w) => {
    const k = String(w || '').toLowerCase();
    if (/warn|caution|important|risk/.test(k)) return 'warn';
    if (/danger|critical|error|bad/.test(k)) return 'bad';
    if (/tip|success|confirmed|good/.test(k)) return 'good';
    return 'info';
};
// A table cell that is exactly a status word becomes a pill.
const PILL = { critical: 'bad', high: 'bad', failed: 'bad', fail: 'bad', malicious: 'bad', blocked: 'bad', declining: 'bad', medium: 'warn', moderate: 'warn', warning: 'warn', watch: 'warn', partial: 'warn', suspicious: 'warn', low: 'good', passed: 'good', pass: 'good', yes: 'good', improving: 'good', clean: 'good', confirmed: 'good', resolved: 'good', stable: 'info', info: 'info', informational: 'info', no: 'info', 'n/a': 'info', none: 'info', unknown: 'info' };

// In a security report a bare URL is usually an indicator: it stays text, so
// nobody opens a C2 address with a click. Reference sites still link.
const REFERENCE_HOST = /^(?:https?:\/\/)?(?:[\w-]+\.)*(?:virustotal\.com|github\.com|gitlab\.com|npmjs\.(?:com|org)|pypi\.org|mitre\.org|nist\.gov|cisa\.gov|microsoft\.com|wikipedia\.org|any\.run|abuse\.ch|urlscan\.io|hybrid-analysis\.com|joesandbox\.com|talosintelligence\.com|bleepingcomputer\.com|thehackernews\.com)(?:\/|$)/i;
const isSecurityText = (s) => (String(s || '').match(/\b(?:malware|iocs?|indicators? of compromise|c2|command[- ]and[- ]control|payload|exfiltrat\w*|trojan|ransomware|stealer|phishing)\b/gi) || []).length >= 4;
const slug = (s) => String(s || '').toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
const SAFE_URL = /^(?:https?:|mailto:|#|\/|\.\/|\.\.\/|data:image\/(?:png|jpe?g|gif|webp|svg\+xml);|[\w.-]+(?:\/|\.[a-z]{2,4}$))/i;

function inline(src, opts = {}) {
    const keep = [];
    const hold = (h) => { keep.push(h); return `\u0000${keep.length - 1}\u0000`; };
    // Entities a model typed by habit ("Qdrant &amp; Weaviate") are characters.
    let s = String(src == null ? '' : src).replace(/\u0000/g, '').replace(/&(amp|lt|gt|quot|apos|nbsp|mdash|ndash|middot|bull|hellip|rarr|times|#39);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', middot: '·', bull: '•', hellip: '…', rarr: '→', times: '×', '#39': "'" }[e]));
    s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, t, c) => hold(`<code>${esc(c.replace(/^ (.*) $/, '$1'))}</code>`));
    s = s.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, (_, c) => hold(esc(c)));
    const image = (alt, url) => {
        if (!SAFE_URL.test(url)) return hold(esc(`${alt} (${url})`));
        const src2 = typeof opts.image === 'function' ? (opts.image(url) || url) : url;
        return hold(`<img src="${esc(src2)}" alt="${esc(alt)}">`);
    };
    s = s.replace(/!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g, (_, a, u) => image(a, u));
    s = s.replace(/\[([^\]]+)\]\(\s*<?((?:[^\s()>]|\([^\s()]*\))+)>?(?:\s+"[^"]*")?\s*\)/g, (_, t, u) => (SAFE_URL.test(u) ? hold(`<a href="${esc(u)}">${inline(t, opts)}</a>`) : hold(esc(`${t} (${u})`))));
    s = s.replace(/<(https?:\/\/[^\s>]+)>/g, (_, u) => hold(`<a href="${esc(u)}">${esc(u)}</a>`));
    s = s.replace(/<br\s*\/?>/gi, () => hold('<br>'));
    // Harmless inline tags models write by habit; anything else is shown as text.
    s = s.replace(/<(\/?)(b|strong|i|em|u|s|sub|sup|small|mark|code|kbd)>/gi, (_, c, t) => hold(`<${c}${t.toLowerCase()}>`));
    s = s.replace(/\bhttps?:\/\/(?:[^\s<>()"'\]|]|\([^\s()]*\))+/g, (u) => { const m = u.match(/[.,;:!?]+$/); const url = m ? u.slice(0, -m[0].length) : u; if (opts.defang && !REFERENCE_HOST.test(url)) return hold(esc(url)) + (m ? m[0] : ''); return hold(`<a href="${esc(url)}">${esc(url)}</a>`) + (m ? m[0] : ''); });
    // "github.com/qdrant/qdrant" written without https:// is still a link.
    s = s.replace(/(^|[\s(,;:])((?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|ai|gov|edu|tech|co|app|cloud)\/[^\s<>()"'\]|,;\u0000]*[^\s<>()"'\]|,;.:!?\u0000])/gi, (all, p, u) => (opts.defang && !REFERENCE_HOST.test(u)) ? all : `${p}${hold(`<a href="https://${esc(u)}">${esc(u)}</a>`)}`);
    s = esc(s);
    s = s.replace(/\*\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*\*/g, '<b><em>$1</em></b>');
    s = s.replace(/\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*/g, '<b>$1</b>').replace(/(^|[^\w])__(?=\S)([^_]+?)__(?!\w)/g, '$1<b>$2</b>');
    s = s.replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>').replace(/(^|[^\w])_(?=\S)([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>');
    s = s.replace(/~~(?=\S)([\s\S]+?)~~/g, '<s>$1</s>');
    for (let g = 0; g < 4 && s.includes('\u0000'); g++) s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]);
    return s;
}

const splitRow = (line) => {
    const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    const cells = []; let cur = '', tick = false;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (c === '\\' && t[i + 1] === '|') { cur += '|'; i++; continue; }
        if (c === '`') tick = !tick;
        if (c === '|' && !tick) { cells.push(cur.trim()); cur = ''; continue; }
        cur += c;
    }
    cells.push(cur.trim());
    return cells;
};
const isDelim = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes('-');
const NUMERIC = /^[^\w]{0,2}[~≈<>]?\s*[$€£]?\s?[-−+]?[\d,]+(?:\.\d+)?\s?(?:%|[kmb]|x|h|m|s|ms|gb|mb|kb|pp)?$/i;

function tableHtml(rows, aligns, opts) {
    const head = rows[0], body = rows.slice(1);
    const numeric = head.map((_, c) => { const v = body.map(r => r[c]).filter(x => x && x !== '-' && x !== '–' && x !== '—'); return v.length > 0 && v.every(x => NUMERIC.test(x.replace(/\*\*/g, ''))); });
    const cls = (c) => (aligns[c] === 'right' || (numeric[c] && !aligns[c]) ? ' class="num"' : aligns[c] === 'center' ? ' style="text-align:center"' : '');
    const cell = (v, c) => {
        const bare = String(v || '').replace(/[*_`]/g, '').trim().toLowerCase();
        const p = c > 0 || head.length === 1 ? PILL[bare] : null;
        return `<td${cls(c)}>${p ? `<span class="pill ${p}">${esc(String(v).replace(/[*_`]/g, '').trim())}</span>` : inline(v, opts)}</td>`;
    };
    return `<div class="table-wrap"><table><thead><tr>${head.map((h, c) => `<th${cls(c)}>${inline(h, opts)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${head.map((_, c) => cell(r[c] || '', c)).join('')}</tr>`).join('')}</tbody></table></div>`;
}

const rowsOf = (body) => body.split('\n').map(l => l.trim()).filter(l => l && !isDelim(l)).map(l => splitRow(l.replace(/^[-*]\s+/, '')));
const looksHeader = (r) => /^(label|metric|title|name|stage|kpi)$/i.test(String(r[0] || '').replace(/\*/g, ''));

function kpisHtml(items) {
    const cards = items.map((k) => {
        const t = tone(k.tone);
        return `<div class="card kpi${t ? ` ${t}` : ''}"><h4>${inline(k.label)}</h4><div class="v kpi-v">${inline(k.value)}</div>${k.note ? `<div class="small kpi-n">${inline(k.note)}</div>` : ''}</div>`;
    });
    return cards.length ? `<div class="grid kpis">${cards.join('')}</div>` : '';
}
function normalizeKpis(list) {
    return (Array.isArray(list) ? list : []).map((k) => {
        if (Array.isArray(k)) return { label: k[0], value: k[1], note: k[2] || '', tone: k[3] || '' };
        if (k && typeof k === 'object') return { label: k.label ?? k.name ?? k.title ?? k.metric, value: k.value ?? k.v ?? k.number, note: k.note ?? k.delta ?? k.change ?? k.detail ?? '', tone: k.tone ?? k.status ?? k.trend ?? '' };
        return null;
    }).filter(k => k && k.label != null && k.value != null).map(k => ({ label: String(k.label), value: String(k.value), note: String(k.note || ''), tone: String(k.tone || '') }));
}
function kpisFromText(body) {
    const t = body.trim();
    if (/^[[{]/.test(t)) { try { const o = JSON.parse(t); return normalizeKpis(Array.isArray(o) ? o : (o.kpis || Object.entries(o).map(([label, value]) => ({ label, value })))); } catch (_) { /* as text */ } }
    return normalizeKpis(rowsOf(body).filter((r, i) => !(i === 0 && looksHeader(r))).map((r) => {
        // `Label: value` without pipes.
        if (r.length === 1) { const m = r[0].match(/^(.{2,60}?)\s*[:=]\s*(.+)$/); return m ? [m[1], m[2]] : null; }
        // The tone may sit in the note's place.
        if (r.length === 3 && tone(r[2]) && r[2].split(/\s+/).length === 1) return [r[0], r[1], '', r[2]];
        return r;
    }).filter(Boolean));
}

function parseChart(raw) {
    let a = raw;
    if (typeof raw === 'string') {
        const t = raw.trim();
        a = null;
        if (/^[[{]/.test(t)) {
            try { a = JSON.parse(t); } catch (_) {
                try { a = JSON.parse(require('jsonrepair').jsonrepair(t)); } catch (_2) { a = null; }
            }
            if (Array.isArray(a)) a = { data: a };
        }
        // Plain lines: `type: donut` / `title: …` / `Billing | 34`.
        if (!a || typeof a !== 'object') {
            a = { data: [] };
            for (const l of t.split('\n')) {
                const kv = l.match(/^\s*(type|title|subtitle|unit|valueFormat|horizontal|stacked)\s*[:=]\s*(.+)$/i);
                if (kv) { const k = { valueformat: 'valueFormat' }[kv[1].toLowerCase()] || kv[1].toLowerCase(); a[k] = /^(true|false)$/i.test(kv[2].trim()) ? /true/i.test(kv[2]) : kv[2].trim(); continue; }
                const p = l.includes('|') ? splitRow(l) : (l.match(/^\s*[-*]?\s*(.+?)\s*[:=]\s*([-\d.,]+%?)\s*$/) || []).slice(1);
                if (p.length >= 2 && /\d/.test(p[1])) a.data.push({ name: p[0], value: Number(String(p[1]).replace(/[^\d.-]/g, '')) });
            }
        }
    }
    if (!a || typeof a !== 'object') return { error: 'chart is not readable JSON' };
    if (a.data && !Array.isArray(a.data) && typeof a.data === 'object') {
        // Chart.js shape {labels, datasets} or a {label: value} map.
        if (Array.isArray(a.data.labels) && Array.isArray(a.data.datasets)) { a.labels = a.data.labels; a.datasets = a.data.datasets; a.data = null; }
        else a = { ...a, data: Object.entries(a.data).map(([name, value]) => ({ name, value })) };
    }
    if (Array.isArray(a.labels) && Array.isArray(a.datasets || a.series) && !(Array.isArray(a.data) && a.data.length)) {
        const ds = a.datasets || a.series;
        const key = (d, i) => String(d.label || d.name || `Series ${i + 1}`);
        a = { ...a, data: a.labels.map((l, i) => ({ name: l, ...Object.fromEntries(ds.map((d, k) => [key(d, k), (d.data || d.values || [])[i]])) })), series: ds.map((d, k) => ({ name: key(d, k), dataKey: key(d, k), ...(d.type ? { type: d.type } : {}) })) };
        delete a.labels; delete a.datasets;
    } else if (Array.isArray(a.labels) && Array.isArray(a.values)) {
        a = { ...a, data: a.labels.map((l, i) => ({ name: l, value: a.values[i] })) };
    }
    const n = normalizeChartArgs({ type: 'bar', ...a });
    if (n.error) return { error: n.error };
    const r = renderChart(n.chartSpec);
    return r ? { ...r, spec: n.chartSpec } : { error: 'no numeric series' };
}

const LIST_RE = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
function listHtml(lines, opts) {
    // Nested by indentation.
    const items = [];
    for (const l of lines) {
        const m = l.match(LIST_RE);
        if (m) items.push({ ind: m[1].replace(/\t/g, '    ').length, ord: /\d/.test(m[2]), start: parseInt(m[2], 10) || 1, text: m[3] });
        else if (items.length && l.trim()) items[items.length - 1].text += `\n${l.trim()}`;
    }
    const build = (i, ind) => {
        const ord = items[i].ord, start = items[i].start;
        let h = '';
        while (i < items.length && items[i].ind >= ind) {
            if (items[i].ind > ind + 1) { const [sub, j] = build(i, items[i].ind); h = h.replace(/<\/li>$/, `${sub}</li>`); i = j; continue; }
            if (items[i].ord !== ord) break;
            const t = items[i].text.match(/^\[([ xX])\]\s+([\s\S]*)$/);
            h += t ? `<li class="task">${t[1] === ' ' ? '☐' : '☑'} ${inline(t[2], opts)}</li>` : `<li>${inline(items[i].text, opts)}</li>`;
            i++;
        }
        return [`<${ord ? `ol${start > 1 ? ` start="${start}"` : ''}` : 'ul'}>${h}</${ord ? 'ol' : 'ul'}>`, i];
    };
    let out = '', i = 0;
    while (i < items.length) { const [h, j] = build(i, items[i].ind); out += h; i = j === i ? i + 1 : j; }
    return out;
}

// opts: { image(url)→src, headingId(level,text)→id, onChart(table, title) , warnings[] }
function render(md, opts = {}) {
    if (opts.defang === undefined) opts = { ...opts, defang: isSecurityText(md) };
    const warn = (m) => { if (Array.isArray(opts.warnings)) opts.warnings.push(m); };
    let src = String(md || '').replace(/\r\n?/g, '\n');
    const lines = src.split('\n');
    const out = [];
    const ids = opts.ids || new Map();
    const idFor = (t) => { let s = slug(t); const n = ids.get(s) || 0; ids.set(s, n + 1); return n ? `${s}-${n + 1}` : s; };
    let i = 0;
    const isBlock = (l, next) => /^\s*(#{1,6}\s|```|~~~|>|(?:-{3,}|\*{3,}|_{3,})\s*$)/.test(l) || LIST_RE.test(l) || (l.includes('|') && next != null && isDelim(next));
    while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) { i++; continue; }
        const f = l.match(/^\s*(```+|~~~+)\s*([\w-]*)\s*(.*)$/);
        if (f) {
            const buf = []; i++;
            while (i < lines.length && !new RegExp(`^\\s*${f[1][0]}{${f[1].length},}\\s*$`).test(lines[i])) buf.push(lines[i++]);
            i++;
            const body = buf.join('\n'), lang = f[2].toLowerCase();
            if (/^(kpis?|metrics|stats)$/.test(lang)) { out.push(kpisHtml(kpisFromText(body))); continue; }
            if (/^(chart|graph|render_chart)$/.test(lang)) {
                const c = parseChart(body);
                if (c.error) { warn(`a chart was left out: ${c.error}`); continue; }
                if (typeof opts.onChart === 'function') opts.onChart(c);
                out.push(c.html); continue;
            }
            if (/^cards?$/.test(lang)) { out.push(`<div class="grid">${rowsOf(body).map(r => `<div class="card"><h4>${inline(r[0], opts)}</h4><p>${inline(r.slice(1).join(' — '), opts)}</p></div>`).join('')}</div>`); continue; }
            if (/^(stages?|timeline|steps|killchain|kill-chain)$/.test(lang)) {
                out.push('<div class="stages">' + rowsOf(body).map((r, n) => {
                    const hot = r.length > 2 && tone(r[r.length - 1]) === 'bad';
                    const c = hot ? r.slice(0, -1) : r;
                    if (/^\d{1,2}$/.test(c[0]) && c.length > 1) c.shift();
                    return `<div class="stage"><div class="n${hot ? ' x' : ''}">${hot ? '!' : n + 1}</div><div><b>${inline(c[0], opts)}</b>${c[1] ? `<p class="small">${inline(c.slice(1).join(' — '), opts)}</p>` : ''}</div></div>`;
                }).join('') + '</div>'); continue;
            }
            if (/^(markdown|md)$/.test(lang) && /^#{1,3}\s/m.test(body)) { out.push(render(body, { ...opts, ids })); continue; }
            out.push(`<pre><code${lang ? ` class="language-${esc(lang)}"` : ''}>${esc(body)}</code></pre>`);
            continue;
        }
        const h = l.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
        if (h) {
            const lvl = Math.min(6, h[1].length), id = idFor(h[2].replace(/[*_`]/g, ''));
            out.push(`<h${lvl} id="${id}">${inline(h[2], opts)}</h${lvl}>`);
            if (Array.isArray(opts.toc)) opts.toc.push({ level: lvl, id, html: inline(h[2], opts), text: h[2].replace(/[*_`]/g, '') });
            i++; continue;
        }
        if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
        if (/^\s*>/.test(l)) {
            const buf = [];
            while (i < lines.length && (/^\s*>/.test(lines[i]) || (lines[i].trim() && buf.length && !isBlock(lines[i], lines[i + 1])))) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
            const body = buf.join('\n').trim(), m = body.match(CALLOUT_WORDS);
            if (m) {
                const word = m[1] || m[2], rest = body.slice(m[0].length).trim();
                const label = m[2] ? m[2] : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
                const t = CALLOUT_TONE(word);
                // First line of `[!X] Title` + body → the title is the label.
                out.push(`<div class="callout ${t}"><b class="callout-t">${esc(label)}.</b> ${/\n/.test(rest) ? render(rest, { ...opts, ids }) : `<span>${inline(rest, opts)}</span>`}</div>`);
            } else out.push(`<blockquote>${render(body, { ...opts, ids })}</blockquote>`);
            continue;
        }
        if (l.includes('|') && i + 1 < lines.length && isDelim(lines[i + 1])) {
            const aligns = splitRow(lines[i + 1]).map(c => (/^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : /^:/.test(c) ? 'left' : ''));
            const rows = [splitRow(l)]; i += 2;
            while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { if (!isDelim(lines[i])) rows.push(splitRow(lines[i])); i++; }
            out.push(tableHtml(rows, aligns, opts)); continue;
        }
        if (LIST_RE.test(l)) {
            const buf = [];
            while (i < lines.length) {
                if (LIST_RE.test(lines[i]) || (lines[i].trim() && /^\s{2,}/.test(lines[i]) && buf.length)) { buf.push(lines[i++]); continue; }
                if (!lines[i].trim() && i + 1 < lines.length && LIST_RE.test(lines[i + 1])) { i++; continue; }
                break;
            }
            out.push(listHtml(buf, opts)); continue;
        }
        const buf = [];
        while (i < lines.length && lines[i].trim() && !(buf.length && isBlock(lines[i], lines[i + 1]))) buf.push(lines[i++]);
        const p = inline(buf.join('\n'), opts).replace(/ {2,}\n/g, '<br>');
        out.push(/^<img [^>]+>$/.test(p) ? `<figure class="img">${p}</figure>` : `<p>${p}</p>`);
    }
    return out.join('\n');
}

// The same markdown with the report-only blocks turned into plain tables, for
// the Word and PowerPoint writers. `chartImage(n)` may supply a picture path.
function toPlainMarkdown(md, { chartImage = null } = {}) {
    let n = 0;
    return String(md || '').replace(/\r\n?/g, '\n').replace(/^[ \t]*```[ \t]*([\w-]+)[^\n]*\n([\s\S]*?)\n[ \t]*```[ \t]*$/gm, (m, lang, body) => {
        const L = lang.toLowerCase();
        const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|');
        if (/^(kpis?|metrics|stats)$/.test(L)) {
            const k = kpisFromText(body);
            return k.length ? `| Metric | Value | Note |\n|---|---|---|\n${k.map(x => `| ${cell(x.label)} | **${cell(x.value)}** | ${cell(x.note)} |`).join('\n')}` : '';
        }
        if (/^(chart|graph|render_chart)$/.test(L)) {
            const c = parseChart(body);
            if (c.error) return '';
            const img = typeof chartImage === 'function' ? chartImage(n++) : null;
            if (img) return `![${c.spec.title || 'Chart'}](${img})`;
            return `${c.spec.title ? `**${c.spec.title}**\n\n` : ''}| ${c.table.headers.map(x => cell(x) || ' ').join(' | ')} |\n|${c.table.headers.map(() => '---').join('|')}|\n${c.table.rows.map(r => `| ${r.map(cell).join(' | ')} |`).join('\n')}`;
        }
        if (/^cards?$/.test(L)) return rowsOf(body).map(r => `- **${r[0]}**: ${r.slice(1).join(' — ')}`).join('\n');
        if (/^(stages?|timeline|steps|killchain|kill-chain)$/.test(L)) return rowsOf(body).map((r, k) => { const c = r.length > 2 && tone(r[r.length - 1]) === 'bad' ? r.slice(0, -1) : r; return `${k + 1}. **${c[0]}**${c[1] ? `: ${c.slice(1).join(' — ')}` : ''}`; }).join('\n');
        return m;
    });
}

module.exports = { isSecurityText, render, inline, slug, kpisHtml, kpisFromText, normalizeKpis, parseChart, toPlainMarkdown, tone };
