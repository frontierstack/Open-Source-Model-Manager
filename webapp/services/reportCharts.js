'use strict';
// Static SVG charts for generated reports (create_report). Input is a spec
// from chartSpec.normalizeChartArgs — the same arguments render_chart takes —
// so a model describes a chart once, the same way, for the chat and for a file.
//
// No scripts: the SVG is in the document, so it prints, converts to PDF and
// opens offline. Colours are CSS variables (--rc-1..8) set by the page, which
// lets one SVG sit on a light or a dark design. Palette and mark specs are the
// chat's (ChartBlock.jsx): bars ≤28px with a rounded data end, 2px lines, one
// axis per panel — series on different scales get their own panel instead of a
// second axis.

const PALETTE = {
    light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
    dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
};
const W = 760;
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v !== 'string') return null;
    const m = v.replace(/[,\s]/g, '').match(/^[^\d.-]{0,4}(-?\d+(?:\.\d+)?)([kmb%]?)/i);
    if (!m) return null;
    const mul = { k: 1e3, m: 1e6, b: 1e9 }[String(m[2] || '').toLowerCase()] || 1;
    return Number(m[1]) * mul;
};
const r1 = (n) => Math.round(n * 10) / 10;

function formatter(spec) {
    const f = spec.valueFormat;
    const unit = spec.unit ? String(spec.unit) : '';
    const dec = Number.isInteger(spec.decimals) ? spec.decimals : null;
    const CUR = { USD: '$', EUR: '€', GBP: '£', JPY: '¥' };
    const sym = f === 'currency' ? (CUR[String(spec.currency || 'USD').toUpperCase()] || `${spec.currency} `) : '';
    const suffix = f === 'percent' ? '%' : (unit ? (/^[%°]/.test(unit) ? unit : ` ${unit}`) : '');
    const full = (v) => {
        if (v == null) return '–';
        const d = dec != null ? dec : (Math.abs(v) < 10 && v % 1 ? 2 : v % 1 ? 1 : 0);
        return `${v < 0 ? '−' : ''}${sym}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d })}${suffix}`;
    };
    const axis = (v) => {
        const a = Math.abs(v);
        const s = a >= 1e9 ? `${r1(a / 1e9)}B` : a >= 1e6 ? `${r1(a / 1e6)}M` : a >= 1e4 ? `${r1(a / 1e3)}K` : a.toLocaleString('en-US', { maximumFractionDigits: 2 });
        return `${v < 0 ? '−' : ''}${sym}${s}${f === 'percent' ? '%' : (/^[%°]/.test(unit) ? unit : '')}`;
    };
    return { full, axis };
}

function niceTicks(lo, hi, n = 4) {
    if (lo === hi) { hi = lo === 0 ? 1 : lo + Math.abs(lo) * 0.2; }
    const raw = (hi - lo) / n;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= raw) || 10 * mag;
    const a = Math.floor(lo / step) * step;
    const out = [];
    for (let v = a; v < hi + step * 0.999; v += step) out.push(Number(v.toPrecision(12)));
    return out;
}

const textW = (s, size = 12) => String(s).length * size * 0.56;
const clip = (s, max) => { const t = String(s); return t.length > max ? `${t.slice(0, Math.max(1, max - 1))}…` : t; };
// A bar with only its data end rounded.
function barPath(x, y, w, h, dir) {
    const r = Math.min(4, w / 2, Math.abs(h) / 2, dir === 'h' ? h / 2 : 99);
    if (dir === 'h') return `M${r1(x)} ${r1(y)}h${r1(Math.max(0, w - r))}q${r} 0 ${r} ${r}v${r1(Math.max(0, h - 2 * r))}q0 ${r} ${-r} ${r}h${r1(-Math.max(0, w - r))}z`;
    if (dir === 'down') return `M${r1(x)} ${r1(y)}v${r1(Math.max(0, h - r))}q0 ${r} ${r} ${r}h${r1(Math.max(0, w - 2 * r))}q${r} 0 ${r} ${-r}v${r1(-Math.max(0, h - r))}z`;
    return `M${r1(x)} ${r1(y + h)}v${r1(-Math.max(0, h - r))}q0 ${-r} ${r} ${-r}h${r1(Math.max(0, w - 2 * r))}q${r} 0 ${r} ${r}v${r1(Math.max(0, h - r))}z`;
}

function seriesOf(spec) {
    const xKey = spec.xKey;
    if (Array.isArray(spec.series) && spec.series.length) {
        return spec.series.map((s, i) => ({
            key: s.dataKey || s.name, name: s.name || s.dataKey, i,
            mark: s.type && ['bar', 'line', 'area'].includes(s.type) ? s.type : (['line', 'area'].includes(spec.type) ? spec.type : 'bar'),
            right: s.yAxis === 'right',
        }));
    }
    const keys = new Set();
    for (const row of spec.data) for (const k of Object.keys(row || {})) if (k !== xKey && !String(k).startsWith('_') && num(row[k]) != null) keys.add(k);
    const mark = ['line', 'area'].includes(spec.type) ? spec.type : 'bar';
    return [...keys].slice(0, 8).map((k, i) => ({ key: k, name: k === 'value' && spec.title ? (spec.yLabel || spec.title) : k, i, mark, right: false }));
}

// Series whose scales differ by more than 12× (or that asked for a right axis)
// go to their own panel.
function panelsOf(series, data) {
    const peak = (s) => Math.max(0, ...data.map(d => Math.abs(num(d[s.key]) || 0)));
    const groups = [];
    for (const s of series) {
        const p = peak(s) || 1;
        const g = groups.find(x => x.right === s.right && p / x.peak < 12 && x.peak / p < 12);
        if (g) { g.series.push(s); g.peak = Math.max(g.peak, p); } else groups.push({ right: s.right, peak: p, series: [s] });
    }
    return groups;
}

function cartesianPanel(spec, series, fmt, { height = 260, showX = true } = {}) {
    const data = spec.data;
    const bars = series.filter(s => s.mark === 'bar');
    const stacked = !!spec.stacked && bars.length > 1;
    const vals = [];
    data.forEach((d) => {
        series.forEach((s) => { const v = num(d[s.key]); if (v != null && !(stacked && s.mark === 'bar')) vals.push(v); });
        if (stacked) vals.push(bars.reduce((a, s) => a + (num(d[s.key]) || 0), 0));
    });
    (spec.referenceLines || []).forEach((l) => { if (num(l.y) != null) vals.push(num(l.y)); });
    if (!vals.length) return '';
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (bars.length || series.some(s => s.mark === 'area') || lo >= 0 && lo < hi * 0.6) lo = Math.min(0, lo);
    else { const pad = (hi - lo) * 0.15 || Math.abs(hi) * 0.1 || 1; lo -= pad; hi += pad; }
    const ticks = niceTicks(lo, hi);
    lo = ticks[0]; hi = ticks[ticks.length - 1];
    const mL = Math.min(84, Math.max(34, Math.max(...ticks.map(t => textW(fmt.axis(t), 11))) + 12));
    const mR = 14, mT = 16;
    const labels = data.map(d => String(d[spec.xKey] == null ? '' : d[spec.xKey]));
    const band = (W - mL - mR) / Math.max(1, data.length);
    const maxLab = Math.max(...labels.map(l => textW(l, 11)));
    const every = Math.max(1, Math.ceil((Math.min(maxLab, 110) + 10) / band));
    const mB = showX ? 28 : 8;
    const H = height, ph = H - mT - mB;
    const y = (v) => mT + ph - ((v - lo) / (hi - lo || 1)) * ph;
    const cx = (i) => mL + band * (i + 0.5);
    const out = [];
    for (const t of ticks) {
        out.push(`<line class="rc-grid${t === 0 ? ' rc-zero' : ''}" x1="${r1(mL)}" x2="${W - mR}" y1="${r1(y(t))}" y2="${r1(y(t))}"/>`);
        out.push(`<text class="rc-t" x="${r1(mL - 8)}" y="${r1(y(t) + 4)}" text-anchor="end">${esc(fmt.axis(t))}</text>`);
    }
    if (showX) labels.forEach((l, i) => { if (i % every === 0) out.push(`<text class="rc-t" x="${r1(cx(i))}" y="${H - 9}" text-anchor="middle">${esc(clip(l, Math.max(4, Math.floor((band * every - 6) / 6.2))))}</text>`); });
    // bars
    const slots = stacked ? 1 : Math.max(1, bars.length);
    const bw = Math.min(28, Math.max(3, (band * 0.72 - (slots - 1) * 2) / slots));
    const group = bw * slots + (slots - 1) * 2;
    const single = series.length === 1;
    data.forEach((d, i) => {
        let up = 0, down = 0;
        bars.forEach((s, bi) => {
            const v = num(d[s.key]);
            if (v == null) return;
            const x = cx(i) - group / 2 + (stacked ? 0 : bi * (bw + 2));
            const base = stacked ? (v >= 0 ? up : down) : 0;
            const y0 = y(base), y1 = y(base + v);
            if (stacked) { if (v >= 0) up += v; else down += v; }
            const last = !stacked || bars.slice(bi + 1).every(n => !(num(d[n.key]) > 0));
            const top = Math.min(y0, y1), h = Math.max(1, Math.abs(y1 - y0) - (stacked && !last ? 2 : 0));
            const shape = last || v < 0 ? `<path d="${barPath(x, v >= 0 ? top : y0, bw, h, v >= 0 ? 'up' : 'down')}"` : `<rect x="${r1(x)}" y="${r1(top + 2)}" width="${r1(bw)}" height="${r1(h)}"`;
            out.push(`${shape} fill="var(--rc-${(s.i % 8) + 1})"><title>${esc(labels[i])} · ${esc(s.name)}: ${esc(fmt.full(v))}</title>${last || v < 0 ? '</path>' : '</rect>'}`);
            if ((single && data.length <= 14) || (spec.showValues && !stacked && bw >= 20)) out.push(`<text class="rc-v" x="${r1(x + bw / 2)}" y="${r1(v >= 0 ? top - 5 : y1 + 14)}" text-anchor="middle">${esc(fmt.axis(v))}</text>`);
        });
    });
    // lines and areas
    for (const s of series.filter(q => q.mark !== 'bar')) {
        const runs = [[]];
        data.forEach((d, i) => { const v = num(d[s.key]); if (v == null) { if (runs[runs.length - 1].length) runs.push([]); } else runs[runs.length - 1].push([cx(i), y(v), v, i]); });
        const col = `var(--rc-${(s.i % 8) + 1})`;
        for (const run of runs.filter(q => q.length)) {
            const d = run.map((p, k) => `${k ? 'L' : 'M'}${r1(p[0])} ${r1(p[1])}`).join('');
            if (s.mark === 'area') out.push(`<path d="${d}L${r1(run[run.length - 1][0])} ${r1(y(Math.max(lo, 0)))}L${r1(run[0][0])} ${r1(y(Math.max(lo, 0)))}z" fill="${col}" fill-opacity=".14"/>`);
            out.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
            const dots = data.length <= 24;
            for (const p of run) out.push(`<circle class="rc-dot" cx="${r1(p[0])}" cy="${r1(p[1])}" r="${dots ? 4 : 6}" fill="${col}"${dots ? '' : ' fill-opacity="0" stroke="none"'}><title>${esc(labels[p[3]])} · ${esc(s.name)}: ${esc(fmt.full(p[2]))}</title></circle>`);
            if (single && run.length) { const p = run[run.length - 1]; out.push(`<text class="rc-v" x="${r1(Math.min(p[0], W - mR - 4))}" y="${r1(Math.max(12, p[1] - 10))}" text-anchor="${p[0] > W - 60 ? 'end' : 'middle'}">${esc(fmt.axis(p[2]))}</text>`); }
        }
    }
    for (const l of (spec.referenceLines || [])) {
        const v = num(l.y); if (v == null) continue;
        out.push(`<line class="rc-ref" x1="${r1(mL)}" x2="${W - mR}" y1="${r1(y(v))}" y2="${r1(y(v))}"/><text class="rc-t" x="${W - mR}" y="${r1(y(v) - 5)}" text-anchor="end">${esc(l.label || fmt.axis(v))}</text>`);
    }
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spec.title || series.map(s => s.name).join(', '))}">${out.join('')}</svg>`;
}

function horizontalBars(spec, series, fmt) {
    const rows = spec.data.slice(0, 30);
    const labels = rows.map(d => String(d[spec.xKey] == null ? '' : d[spec.xKey]));
    const n = series.length;
    const bh = n > 1 ? 14 : 18, rowH = n * (bh + 2) + 12;
    const mL = Math.min(230, Math.max(60, Math.max(...labels.map(l => textW(clip(l, 34), 12))) + 14)), mR = 70;
    const H = rows.length * rowH + 8;
    const peak = Math.max(1e-9, ...rows.flatMap(d => series.map(s => num(d[s.key]) || 0)));
    const out = [];
    rows.forEach((d, i) => {
        const top = 4 + i * rowH;
        out.push(`<text class="rc-l" x="${r1(mL - 10)}" y="${r1(top + rowH / 2)}" text-anchor="end">${esc(clip(labels[i], 34))}</text>`);
        series.forEach((s, k) => {
            const v = num(d[s.key]); if (v == null) return;
            const w = Math.max(2, (Math.max(0, v) / peak) * (W - mL - mR));
            const by = top + 4 + k * (bh + 2);
            out.push(`<path d="${barPath(mL, by, w, bh, 'h')}" fill="var(--rc-${(s.i % 8) + 1})"><title>${esc(labels[i])} · ${esc(s.name)}: ${esc(fmt.full(v))}</title></path>`);
            out.push(`<text class="rc-v" x="${r1(mL + w + 7)}" y="${r1(by + bh / 2 + 4)}">${esc(fmt.full(v))}</text>`);
        });
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spec.title || 'bar chart')}">${out.join('')}</svg>`;
}

function donut(spec, series, fmt) {
    const key = (series[0] && series[0].key) || 'value';
    let rows = spec.data.map(d => ({ name: String(d[spec.xKey] == null ? '' : d[spec.xKey]), v: Math.max(0, num(d[key]) || 0) })).filter(d => d.v > 0);
    if (rows.length > 8) { const rest = rows.sort((a, b) => b.v - a.v).splice(7); rows.push({ name: 'Other', v: rest.reduce((a, d) => a + d.v, 0), other: true }); }
    const total = rows.reduce((a, d) => a + d.v, 0) || 1;
    // Shares that already add up to 100 are percentages, not amounts.
    const pct = spec.valueFormat === 'percent' || (Math.abs(total - 100) < 0.6 && !spec.unit && spec.valueFormat !== 'currency');
    const H = Math.max(230, rows.length * 26 + 30), cx = 130, cy = H / 2, R = 96, hole = spec.type === 'pie' ? 0 : 62;
    let a0 = -Math.PI / 2;
    const out = [];
    const pt = (a, r) => `${r1(cx + Math.cos(a) * r)} ${r1(cy + Math.sin(a) * r)}`;
    rows.forEach((d, i) => {
        const a1 = a0 + Math.min(0.99999, d.v / total) * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0;
        const fill = d.other ? 'var(--rc-muted)' : `var(--rc-${(i % 8) + 1})`;
        const path = hole ? `M${pt(a0, R)}A${R} ${R} 0 ${big} 1 ${pt(a1, R)}L${pt(a1, hole)}A${hole} ${hole} 0 ${big} 0 ${pt(a0, hole)}z` : `M${cx} ${cy}L${pt(a0, R)}A${R} ${R} 0 ${big} 1 ${pt(a1, R)}z`;
        out.push(`<path class="rc-slice" d="${path}" fill="${fill}"><title>${esc(d.name)}: ${esc(fmt.full(d.v))} (${r1(d.v / total * 100)}%)</title></path>`);
        const ly = H / 2 - rows.length * 13 + i * 26 + 17;
        out.push(`<rect x="290" y="${r1(ly - 10)}" width="11" height="11" rx="3" fill="${fill}"/><text class="rc-l" x="310" y="${r1(ly)}">${esc(clip(d.name, 34))}</text><text class="rc-v" x="${W - 20}" y="${r1(ly)}" text-anchor="end">${pct ? `${r1(d.v)}%` : `${esc(fmt.full(d.v))} · ${r1(d.v / total * 100)}%`}</text>`);
        a0 = a1;
    });
    if (hole && !pct) out.push(`<text class="rc-total" x="${cx}" y="${r1(cy + 7)}" text-anchor="middle">${esc(fmt.axis(total))}</text>`);
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spec.title || 'donut chart')}">${out.join('')}</svg>`;
}

function dataTable(spec, series, fmt) {
    const head = `<tr><th>${esc(spec.xKey === 'name' ? '' : spec.xKey)}</th>${series.map(s => `<th class="num">${esc(s.name)}</th>`).join('')}</tr>`;
    const body = spec.data.slice(0, 60).map(d => `<tr><td>${esc(d[spec.xKey])}</td>${series.map(s => `<td class="num">${esc(fmt.full(num(d[s.key])))}</td>`).join('')}</tr>`).join('');
    return `<details class="rc-data"><summary>View data</summary><table>${head}${body}</table></details>`;
}

// spec → { html, table:{headers,rows} }. Types without a static form here
// (radar, treemap, heatmap, …) are drawn as bars of the same numbers.
function renderChart(spec) {
    const fmt = formatter(spec);
    const series = seriesOf(spec);
    if (!series.length) return null;
    const table = {
        headers: [spec.xKey === 'name' ? '' : String(spec.xKey), ...series.map(s => String(s.name))],
        rows: spec.data.map(d => [String(d[spec.xKey] == null ? '' : d[spec.xKey]), ...series.map(s => fmt.full(num(d[s.key])))]),
    };
    let body, legend = '';
    if (['pie', 'donut', 'radialBar'].includes(spec.type)) body = donut(spec, series, fmt);
    else if (spec.horizontal || ['funnel', 'treemap'].includes(spec.type)) body = horizontalBars(spec, series, fmt);
    else {
        const panels = panelsOf(series, spec.data);
        body = panels.map((p, i) => `${panels.length > 1 ? `<div class="rc-panel">${esc(p.series.map(s => s.name).join(', '))}</div>` : ''}${cartesianPanel(spec, p.series, fmt, { height: panels.length > 1 ? 190 : 270, showX: i === panels.length - 1 || panels.length > 1 })}`).join('');
        if (panels.length > 1 && panels.every(p => p.series.length === 1)) legend = ' ';
    }
    if (!legend && series.length > 1 && !['pie', 'donut', 'radialBar'].includes(spec.type)) legend = `<div class="rc-legend">${series.map(s => `<span><i style="background:var(--rc-${(s.i % 8) + 1})"></i>${esc(s.name)}</span>`).join('')}</div>`;
    const html = `<figure class="rc">${spec.title ? `<figcaption>${esc(spec.title)}${spec.subtitle ? `<small>${esc(spec.subtitle)}</small>` : ''}</figcaption>` : ''}${legend.trim()}${body}${dataTable(spec, series, fmt)}</figure>`;
    return { html, table };
}

const vars = (p) => p.map((c, i) => `--rc-${i + 1}:${c}`).join(';');
// `dark`: the page's surface is dark. Text uses the page's own ink.
function chartCss(dark = false) {
    return `.rc{${vars(PALETTE[dark ? 'dark' : 'light'])};--rc-muted:${dark ? '#6a6a66' : '#a8a8a3'};margin:22px 0;break-inside:avoid}
.rc svg{display:block;width:100%;height:auto;overflow:visible;font-family:inherit}
.rc figcaption{font-weight:650;font-size:15px;margin:0 0 10px}.rc figcaption small{display:block;font-weight:400;font-size:13px;opacity:.7;margin-top:2px}
.rc-grid{stroke:currentColor;stroke-opacity:.1}.rc-zero{stroke-opacity:.32}.rc-ref{stroke:currentColor;stroke-opacity:.55;stroke-dasharray:5 4}
.rc-t{font-size:11px;fill:currentColor;fill-opacity:.66}.rc-l{font-size:12.5px;fill:currentColor;dominant-baseline:auto}.rc-v{font-size:12px;font-weight:600;fill:currentColor}
.rc-total{font-size:22px;font-weight:700;fill:currentColor}.rc-dot,.rc-slice{stroke:var(--rc-surface,${dark ? '#161a21' : '#fff'});stroke-width:2}
.rc-legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:13px;margin:0 0 8px}.rc-legend i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:7px;vertical-align:-1px}
.rc-panel{font-size:13px;font-weight:600;margin:10px 0 2px}.rc-data{font-size:13px;margin-top:8px}.rc-data summary{cursor:pointer;opacity:.7}.rc-data .num{text-align:right;font-variant-numeric:tabular-nums}
@media print{.rc-data{display:none}}`;
}

module.exports = { renderChart, chartCss, PALETTE, esc, num };
