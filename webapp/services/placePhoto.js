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
        return String(src).replace(/=[whs]\d+[^/]*$/, '').replace(/[?&](w|h)=\d+/g, '');
    };
    const street = (f) => /streetview/i.test(f.src);
    list.sort((a, b) => (street(b) - street(a)) || ((b.w || 0) * (b.h || 0) - (a.w || 0) * (a.h || 0)));
    for (const f of list) {
        if ((f.w || 0) < 90 || (f.h || 0) < 60) continue;       // avatars, map chips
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

// For the tool router: the user wants to see a real place.
const ROUTE_RE = new RegExp(
    '\\b(pictures?|photos?|pics?|images?|show|display|see)\\b[^.\\n]{0,60}\\b(property|house|home|building|address|place|location|store|shop|church|office|restaurant|hotel|school|apartment)\\b'
    + '|\\bstreet ?view\\b|\\b(from the street|street[- ]level)\\b|\\bwhat (does|do) (it|the (house|building|property|place)|that (house|building|property|place|address)) look like\\b', 'i');

module.exports = { ROUTE_RE, addressIn, wantsPlacePhoto, mapUrl, enlarge, pickPhotos, panelFacts, COLLECT_SOURCE, PHOTO_HOST_RE };
