'use strict';
// Photos of a real place (an address, a building, a business) as the map
// shows it: street-level imagery and the place's own pictures. Pure helpers
// for the place_photo tool; the browser work is playwrightService.capturePage.

const STREET_SUFFIX = '(?:ave(?:nue)?|st(?:reet)?|rd|road|blvd|boulevard|dr(?:ive)?|ln|lane|way|ct|court|hwy|highway|pkwy|parkway|pl|place|ter(?:race)?|cir(?:cle)?|trl|trail|sq(?:uare)?|loop|row|pike|route|rte)';
// "16154 Central Ave", "12 N Main St", "4500 County Road 12"
const ADDRESS_RE = new RegExp(`\\b\\d{1,6}[A-Za-z]?\\s+(?:[NSEW]{1,2}\\.?\\s+)?(?:[A-Za-z0-9.'-]+\\s+){0,4}?${STREET_SUFFIX}\\b\\.?(?:\\s+[NSEW]{1,2}\\b)?`, 'i');
// A US ZIP after a state, or a postcode-like tail: a strong sign on its own.
const ZIP_RE = /\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/;
// The user wants to SEE a place.
const SEE_RE = /\b(pictures?|photos?|pics?|images?|street ?view|look(?:s)? like|show|display|see)\b/i;
const PLACE_WORD_RE = /\b(property|house|home|building|address|place|location|store|shop|church|office|restaurant|hotel|school|apartment|lot|site|business|street ?view)\b/i;

/** A street address inside a text, as written (one line), or null. */
function addressIn(text) {
    const s = String(text || '').replace(/\s*\n\s*/g, ', ').replace(/\s+/g, ' ');
    let m = ADDRESS_RE.exec(s);
    // "5 pm on the street" is not an address: the street's name holds no filler words.
    if (m && /\s(?:on|the|a|an|of|in|at|to|pm|am|and|or|for|per|my|this|that)\s/i.test(m[0])) m = null;
    if (!m) return null;
    // "County Road 12", "Highway 65"
    const num = /^\s+\d{1,4}\b(?!\s*(?:pm|am)\b)/i.exec(s.slice(m.index + m[0].length));
    if (num && /(?:road|rd|route|rte|highway|hwy)\.?$/i.test(m[0])) m[0] += num[0];
    // Take the rest of the address with it: city, state, ZIP.
    const tail = s.slice(m.index + m[0].length, m.index + m[0].length + 80);
    const more = /^(?:\s*,?\s*(?:[A-Za-z.' -]{2,30}))?(?:\s*,?\s*[A-Z]{2}\b)?(?:\s+\d{5}(?:-\d{4})?)?/.exec(tail);
    let extra = more ? more[0] : '';
    // Only keep a tail that ends like an address does (state or ZIP).
    if (!/\b[A-Z]{2}\b|\d{5}/.test(extra)) extra = '';
    return (m[0] + extra).replace(/\s+,/g, ',').replace(/[\s,]+$/, '').trim();
}

/** Does this ask want a picture of a real place at an address? */
function wantsPlacePhoto(text) {
    const s = String(text || '');
    if (!SEE_RE.test(s)) return false;
    return !!addressIn(s) && (PLACE_WORD_RE.test(s) || ZIP_RE.test(s) || /\b(of|at)\b/i.test(s));
}

/** The map page for a place. The official "Maps URLs" form: no key, opens the place. */
function mapUrl(place) {
    return 'https://www.google.com/maps/search/?api=1&hl=en&query=' + encodeURIComponent(String(place || '').trim());
}

// Pictures on the map page that show the place itself.
// (googleusercontent paths change: p/, gps-cs-s/, grass-cs/ …; a/ is an account's avatar.)
const PHOTO_HOST_RE = /^https:\/\/(?:streetviewpixels-pa\.googleapis\.com\/v1\/thumbnail\?|lh\d\.googleusercontent\.com\/(?!a\/|a-\/)[a-z-]+\/|maps\.googleapis\.com\/maps\/api\/streetview)/i;
const COLLECT_SOURCE = '^https://(?:streetviewpixels-pa\\.googleapis\\.com/v1/thumbnail|lh\\d\\.googleusercontent\\.com/(?!a/|a-/)[a-z-]+/|maps\\.googleapis\\.com/maps/api/streetview)';

// True in the map page once it shows what place_photo came for: the place
// with a picture in its panel, or an answer that will bring none (no exact
// match, a list of results, a place without imagery after a few seconds).
const READY_EXPR = `(() => {
    const text = document.body ? (document.body.innerText || '') : '';
    if (/Partial match|Google Maps can't find|^Results$/m.test(text)) return true;
    if (!/\\/maps\\/place\\//.test(location.pathname)) return false;
    window.__msPlaceAt = window.__msPlaceAt || Date.now();
    const re = new RegExp(${JSON.stringify(COLLECT_SOURCE)}, 'i');
    const shown = [...document.querySelectorAll('img')].some(i => re.test(i.currentSrc || i.src) && i.naturalWidth > 0 && i.getBoundingClientRect().width >= 200);
    const named = !!document.querySelector('h1') && text.length > 120;
    return (shown && named) || Date.now() - window.__msPlaceAt > 4500;
})()`;

/** The same picture at a size worth showing. */
function enlarge(src, w = 1280, h = 720) {
    let u = String(src || '');
    if (/streetviewpixels-pa\.googleapis\.com|maps\.googleapis\.com\/maps\/api\/streetview/i.test(u)) {
        u = /[?&]w=\d+/.test(u) ? u.replace(/([?&])w=\d+/, `$1w=${w}`) : u + `&w=${w}`;
        u = /[?&]h=\d+/.test(u) ? u.replace(/([?&])h=\d+/, `$1h=${h}`) : u + `&h=${h}`;
        return u;
    }
    if (/googleusercontent\.com/i.test(u)) {
        // …=w408-h306-k-no  →  …=w1280-h720-k-no ; no size suffix → add one
        // A 360° shot carries its direction (…-pi0-ya262.4-ro-0-fo100): keep it.
        if (/=w\d+-h\d+[^/]*-ya[\d.-]+/.test(u)) return u.replace(/=w\d+-h\d+/, `=w${w}-h${h}`);
        if (/=[whs]\d+[^/]*$/.test(u)) return u.replace(/=[whs]\d+[^/]*$/, `=w${w}-h${h}-k-no`);
        return u + `=w${w}-h${h}-k-no`;
    }
    return u;
}

/** One entry per picture (street view first), identical shots collapsed. */
function pickPhotos(found, max = 3) {
    const seen = new Set();
    const out = [];
    const list = (Array.isArray(found) ? found : []).filter(f => f && PHOTO_HOST_RE.test(String(f.src || '')));
    const key = (src) => {
        const pano = /[?&]panoid=([^&]+)/.exec(src);
        if (pano) return 'pano:' + pano[1];
        if (/-ya[\d.-]+/.test(src)) return String(src).replace(/=w\d+-h\d+/, '=');
        return String(src).replace(/=[whs]\d+[^/]*$/, '').replace(/[?&](w|h)=\d+/g, '');
    };
    // Street-level: the map's street view, or a 360° shot taken outside.
    const street = (f) => /streetview/i.test(f.src) || /=w\d+-h\d+[^/]*-ya[\d.-]+[^/]*-fo\d+/.test(f.src);
    list.sort((a, b) => (street(b) - street(a)) || ((b.w || 0) * (b.h || 0) - (a.w || 0) * (a.h || 0)));
    for (const f of list) {
        if ((f.w || 0) < 90 || (f.h || 0) < 60) continue;       // avatars, map chips
        if (/\/photo\.jpg$|\/s\d+-[a-z-]+\//i.test(f.src)) continue;   // a reviewer's face
        const k = key(f.src);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ src: f.src, large: enlarge(f.src), kind: street(f) ? 'street view' : 'photo', alt: String(f.alt || '').slice(0, 120) });
        if (out.length >= max) break;
    }
    return out;
}

/** What the map's side panel says the place is: name, kind, address. */
function panelFacts(text, title) {
    // The panel's icons are private-use glyphs of its icon font: not text.
    const lines = String(text || '').split('\n').map(l => l.replace(/[\ue000-\uf8ff]/g, '').trim()).filter(Boolean);
    const name = String(title || '').replace(/\s*[-–]\s*Google Maps\s*$/i, '').trim();
    const skip = /^(saved|recents?|get app|directions|save|nearby|send to phone|share|sign in|photos?|layers|restaurants|hotels|things to do|transit|parking|pharmacies|atms|suggest an edit.*|add a missing place|add your business|at this place|overview|reviews|about)$/i;
    const useful = lines.filter(l => !skip.test(l) && l.length < 140 && !/^(showing results for|search instead for)\b/i.test(l));
    const at = name ? useful.findIndex(l => l === name) : -1;
    const address = useful.find(l => /^\d/.test(l) && /,/.test(l) && /\b[A-Z]{2}\s+\d{5}\b/.test(l)) || '';
    // One place, or a list of matches / a guess at something else?
    const partial = useful.some(l => /^partial match/i.test(l));
    const list = useful.some(l => /^results$/i.test(l));
    const notFound = /google maps can't find|no results found|make sure your search is spelled correctly/i.test(String(text || ''));
    return { name, address, notFound, partial, list, lines: useful.filter((l, i) => useful.indexOf(l) === i).slice(0, 18) };
}

// ---- The map's data, without the map app --------------------------------
// The map page's HTML preloads one data request (/search?tbm=map…) whose
// answer holds what the panel would show: the street-view thumbnail aimed at
// the address, the place's photos, its name and address. Two plain requests
// instead of ~11 s of map app in a browser.

/** The data request the map page preloads, as an absolute URL, or null. */
function dataUrlFromHtml(html) {
    const m = /<link[^>]+href="(\/search\?tbm=map[^"]+)"/i.exec(String(html || ''));
    return m ? 'https://www.google.com' + m[1].replace(/&amp;/g, '&') : null;
}

const walk = (node, visit, depth = 0) => {
    if (depth > 40 || node == null) return;
    if (typeof node === 'string') { visit(node); return; }
    if (Array.isArray(node)) for (const x of node) walk(x, visit, depth + 1);
};

/**
 * What the data answer says: { places (distinct map features), images
 * [{src,w,h}], address, names[], lines[] } or null when it is not that answer.
 */
function parseMapData(text, query = '') {
    let body = String(text || '').trim();
    if (body.startsWith(")]}'")) body = body.slice(4);
    let data;
    try { data = JSON.parse(body); } catch (_) { return null; }
    const strings = [];
    walk(data, (v) => strings.push(v));
    if (!strings.length) return null;
    const features = new Set(strings.filter(v => /^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(v)));
    const images = [];
    const seen = new Set();
    for (const v of strings) {
        if (!PHOTO_HOST_RE.test(v) || seen.has(v)) continue;
        seen.add(v);
        const w = Number((/[?&]w=(\d+)/.exec(v) || /=w(\d+)/.exec(v) || [])[1]) || 400;
        const h = Number((/[?&]h=(\d+)/.exec(v) || /-h(\d+)/.exec(v) || [])[1]) || 300;
        images.push({ src: v, w: Math.max(w, 200), h: Math.max(h, 120) });
    }
    const human = (v) => v.length >= 3 && v.length <= 110 && !/^https?:|^\/\/|^0x|^[A-Za-z0-9_-]{16,}$|^[a-z]{2}(-[A-Z]{2})?$|^\w+\/\w+|[{}<>\\]|^\d+$/.test(v)
        && /[A-Za-z]{3}/.test(v) && (/\s/.test(v) || /^[A-Z][a-z]{3,}$/.test(v));
    const lines = [];
    for (const v of strings) {
        const t = v.trim();
        if (!human(t) || lines.includes(t)) continue;
        if (query && t.toLowerCase() === String(query).trim().toLowerCase()) continue;     // the search echoed back
        if (/\(Owner\)$|^(change name or other details|edit name, location.*|close or remove|mark as closed.*|share details of your own experience.*|our policies do not permit.*|at this place|other|order( online)?|\d+ min|(mon|tues|wednes|thurs|fri|satur|sun)day|floor \d+)$/i.test(t)) continue;
        if (/^["“']/.test(t) || /^(favorites|want to go|travel plans|starred places|english|rate and review|share your experience.*|open now|top rated|\d[\d,]* (reviews|photos))$/i.test(t)) continue;
        if (/^(saved places|your places|sign in|directions|nearby|send to your phone|share|suggest an edit|add a missing place|add your business|claim this business|see photos|photos?|street view(?: & 360°)?|about this data|learn more.*|report a problem.*|own this business\??)$/i.test(t)) continue;
        lines.push(t);
        if (lines.length >= 40) break;
    }
    const address = lines.find(l => /^\d/.test(l) && /,/.test(l) && /\b[A-Z]{2}\s+\d{5}\b/.test(l)) || lines.find(l => /,/.test(l) && /\b[A-Z]{2}\s+\d{5}\b/.test(l)) || '';
    // Several different street addresses = a list of results, not one place.
    const streets = new Set(strings.map(v => (/^(\d+[A-Za-z]? [^,]{3,40}), [^,]+, [A-Z]{2} \d{5}/.exec(v.trim()) || [])[1]).filter(Boolean).map(v => v.toLowerCase()));
    return { places: features.size, addresses: streets.size, list: streets.size >= 6, images, address, lines: lines.slice(0, 12) };
}

const WORDS = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !['the', 'and', 'usa', 'restaurant', 'store', 'shop', 'hotel', 'church', 'near', 'street', 'avenue', 'road', 'drive'].includes(w));

/**
 * Is what the map found the place that was asked for? An address must keep its
 * house number; a named place must share a word of its name. Guards against
 * the map answering a wrong address with some other place nearby.
 */
function matchesQuery(query, found) {
    const q = String(query || '');
    const hay = [found && found.name, found && found.address].concat((found && found.lines) || []).join(' | ');
    const number = /^\s*(\d{1,6})[A-Za-z]?\s+\S/.exec(q);
    if (number) return new RegExp(`(^|[^0-9])${number[1]}([^0-9]|$)`).test(hay);
    const want = WORDS(q);
    if (!want.length) return true;
    const have = new Set(WORDS(hay));
    return want.some(w => have.has(w));
}

// For the tool router: the user wants to see a real place.
const ROUTE_RE = new RegExp(
    '\\b(pictures?|photos?|pics?|images?|show|display|see)\\b[^.\\n]{0,60}\\b(property|house|home|building|address|place|location|store|shop|church|office|restaurant|hotel|school|apartment)\\b'
    + '|\\bstreet ?view\\b|\\b(from the street|street[- ]level)\\b|\\bwhat (does|do) (it|the (house|building|property|place)|that (house|building|property|place|address)) look like\\b', 'i');

module.exports = { dataUrlFromHtml, parseMapData, matchesQuery, READY_EXPR, ROUTE_RE, addressIn, wantsPlacePhoto, mapUrl, enlarge, pickPhotos, panelFacts, COLLECT_SOURCE, PHOTO_HOST_RE };
