/**
 * Keeps the app at the size of the screen it is really on.
 *
 * 1. `--app-h` is the height between the browser's own bars, without the
 *    on-screen keyboard. `100vh` on a phone includes the area under the bars,
 *    and iOS lays the keyboard over the page instead of shrinking it.
 *    `--app-w` is the matching width. On phones use these two instead of
 *    vh / vw, which stay those of the browser's own layout.
 *
 * 2. "Desktop site". A phone browser then ignores the viewport tag, lays the
 *    page out 980px wide and shrinks the result to the screen, so every text
 *    and button is about 40% of its size and the media queries see a desktop
 *    window. On a phone-sized screen the page is zoomed back up and its
 *    width / height media queries are answered for the real screen, so both
 *    modes show the same, properly sized layout. Tablets and computers are
 *    never touched.
 *
 * The admin app carries a copy of this file (webapp/src/viewport.js): the two
 * apps are built from separate Docker contexts. Keep them the same.
 */
const root = document.documentElement;
const vv = window.visualViewport;
const nativeMatch = window.matchMedia ? window.matchMedia.bind(window) : null;
const nativeInsert = typeof CSSStyleSheet !== 'undefined' ? CSSStyleSheet.prototype.insertRule : null;
const is = (q) => !!nativeMatch && nativeMatch(q).matches;
const isTouch = () => is('(hover: none) and (pointer: coarse)');

let zoom = 1;       // how much the page is zoomed back up; 1 = a normal page
let realW = 0;      // the window in normal-size pixels, only while zoom > 1
let realH = 0;
let restScale = 1;  // the browser's own scale of the page while nobody pinches

/** Page zoom in "Desktop site" mode, else 1. getBoundingClientRect() and touch
 *  positions are in window pixels: divide by this before using them as a CSS length. */
export const pageZoom = () => zoom;

// ---- 1. visible height and keyboard ---------------------------------------

function fitHeight() {
    if (!vv) return;
    if (Math.abs(vv.scale - restScale) > 0.02) return; // pinch zoom, not a keyboard
    root.style.setProperty('--app-h', `${Math.round(vv.height / zoom)}px`);
    root.style.setProperty('--app-w', `${Math.round(window.innerWidth / zoom)}px`);
    const el = document.activeElement;
    const typing = !!el && el.matches('input:not([type=range]):not([type=checkbox]):not([type=file]), textarea, [contenteditable]');
    const tallest = Math.max(window.innerHeight, root.clientHeight);
    const seen = vv.height * vv.scale;
    root.classList.toggle('kb-open', typing && (tallest - vv.height > 120 / vv.scale || seen < window.screen.height * 0.65));
    if (window.scrollY || vv.offsetTop) window.scrollTo(0, 0);
}

// ---- 2. "Desktop site" on a phone -----------------------------------------

const SIZE = /\(\s*(min|max)-(width|height)\s*:\s*([\d.]+)(px|em|rem)\s*\)/g;
// A width / height condition becomes one that is always or never true, so
// "and", "not" and commas around it keep their meaning.
const answer = (query) => String(query).replace(SIZE, (_, side, axis, n, unit) => {
    const want = parseFloat(n) * (unit === 'px' ? 1 : 16);
    const have = axis === 'width' ? realW : realH;
    return (side === 'min' ? have >= want : have <= want) ? '(min-width: 0px)' : '(max-width: 0px)';
});

const written = new WeakMap(); // media rule -> the condition its author wrote
function retarget(rules) {
    for (const rule of rules || []) {
        if (rule.media && rule.cssRules) {
            if (!written.has(rule)) written.set(rule, rule.media.mediaText);
            const text = answer(written.get(rule));
            if (rule.media.mediaText !== text) rule.media.mediaText = text;
        }
        if (rule.cssRules) retarget(rule.cssRules);
    }
}
function retargetAll() {
    for (const sheet of document.styleSheets) {
        try { retarget(sheet.cssRules); } catch (_) { /* a font sheet of another site */ }
    }
}

const watched = new Set(); // media queries somebody listens to
class FittedQuery {
    constructor(query) { this.media = query; this.fns = new Set(); this.onchange = null; this.last = this.matches; }
    get matches() { return is(answer(this.media)); }
    addEventListener(_, fn) { this.fns.add(fn); this.last = this.matches; watched.add(this); }
    removeEventListener(_, fn) { this.fns.delete(fn); if (!this.fns.size) watched.delete(this); }
    addListener(fn) { this.addEventListener('change', fn); }
    removeListener(fn) { this.removeEventListener('change', fn); }
    dispatchEvent() { return true; }
    check() {
        const now = this.matches;
        if (now === this.last) return;
        this.last = now;
        const e = { matches: now, media: this.media, type: 'change' };
        [...this.fns].forEach((fn) => (fn.handleEvent ? fn.handleEvent(e) : fn.call(this, e)));
    }
}

let sheetWatch = null;
function startFitting() {
    window.matchMedia = (query) => new FittedQuery(query);
    // Styles written while the app runs (MUI) and style files loaded on demand.
    CSSStyleSheet.prototype.insertRule = function insertRule(...args) {
        const i = nativeInsert.apply(this, args);
        try { retarget([this.cssRules[i]]); } catch (_) { /* not readable */ }
        return i;
    };
    sheetWatch = new MutationObserver((list) => {
        for (const m of list) {
            for (const node of m.addedNodes) {
                if (node.nodeName === 'LINK') node.addEventListener('load', retargetAll);
                else if (node.nodeName === 'STYLE') retargetAll();
            }
        }
    });
    sheetWatch.observe(document.head, { childList: true });
}
function stopFitting() {
    window.matchMedia = nativeMatch;
    CSSStyleSheet.prototype.insertRule = nativeInsert;
    if (sheetWatch) sheetWatch.disconnect();
    sheetWatch = null;
}

function fitWidth() {
    if (!isTouch() || !nativeMatch || !nativeInsert) return;
    const short = Math.min(window.screen.width, window.screen.height);
    const long = Math.max(window.screen.width, window.screen.height);
    const layout = window.innerWidth;
    // Nobody is pinching while the whole width is visible: that scale is the
    // browser's own, and it tells the real width exactly. Before the first
    // paint it is not known yet, and the screen's width stands in for it.
    const whole = vv && vv.width >= layout - 3;
    if (whole) restScale = vv.scale;
    const shrunk = whole && vv.scale < 0.97;
    const real = shrunk ? vv.width * vv.scale : (is('(orientation: portrait)') ? short : long);
    // Every browser uses about 980px for this. A page that is only a little
    // wider than the screen was zoomed out by its reader: leave that alone.
    const next = short < 600 && layout >= 800 && layout / real > 1.1 ? layout / real : 1;
    const w = Math.round(layout / next);
    const h = Math.round(window.innerHeight / next);
    if (next === 1 && zoom === 1) return;
    if (Math.abs(next - zoom) < 0.005 && w === realW && h === realH) return;
    const was = zoom;
    zoom = next;
    realW = w;
    realH = h;
    if (was === 1) startFitting();
    root.style.zoom = zoom > 1 ? String(zoom) : '';
    root.classList.toggle('desktop-site', zoom > 1);
    retargetAll();
    if (zoom === 1) stopFitting();
    [...watched].forEach((q) => q.check());
}

function fit() { fitWidth(); fitHeight(); }

if (vv && isTouch()) {
    fit();
    vv.addEventListener('resize', fit);
    window.addEventListener('resize', fit);
    window.addEventListener('load', fit);
    document.addEventListener('DOMContentLoaded', fit);
    document.addEventListener('focusin', () => setTimeout(fitHeight, 60));
    document.addEventListener('focusout', fitHeight);
}
