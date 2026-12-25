'use strict';
// Facts a page states about itself in machine-readable form (schema.org
// JSON-LD): opening hours, phone, address, price, rating, dates. Sites fill
// these in for search engines, so they are there even when the visible page
// builds the same information with scripts, pictures or a widget.

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SHORT = { Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri', Saturday: 'Sat', Sunday: 'Sun', PublicHolidays: 'Public holidays' };
const DAY_CODES = { mo: 'Monday', tu: 'Tuesday', we: 'Wednesday', th: 'Thursday', fr: 'Friday', sa: 'Saturday', su: 'Sunday' };

const arr = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
const str = (v) => {
    if (v === undefined || v === null) return '';
    if (typeof v === 'object') return str(v['@value'] || v.name || v.text || '');
    return String(v).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
};
const typesOf = (o) => arr(o && o['@type']).map((t) => String(t).replace(/^https?:\/\/schema\.org\//, ''));

function parseLd(text) {
    const t = String(text || '').replace(/^\s*(?:<!--|\/\*<!\[CDATA\[\*\/|<!\[CDATA\[)/, '').replace(/(?:-->|\/\*\]\]>\*\/|\]\]>)\s*$/, '').trim();
    if (!t) return null;
    try { return JSON.parse(t); } catch (_) { /* common damage: raw newlines or a trailing comma */ }
    try { return JSON.parse(t.replace(/[\u0000-\u001f]+/g, ' ').replace(/,\s*([}\]])/g, '$1')); } catch (_) { return null; }
}

function clock(v) {
    const m = /^T?(\d{1,2}):(\d{2})/.exec(String(v || '').replace(/^\d{4}-\d{2}-\d{2}T/, ''));
    if (!m) return str(v);
    const h = +m[1] % 24;
    return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}
const dayName = (d) => { const n = str(d).replace(/^https?:\/\/schema\.org\//, ''); return DAYS.find((x) => x.toLowerCase() === n.toLowerCase()) || DAY_CODES[n.slice(0, 2).toLowerCase()] || n; };
const span = (o) => {
    if (o.opens === undefined && o.closes === undefined) return 'closed';
    const a = clock(o.opens), b = clock(o.closes);
    if (/^0?0:00/.test(String(o.opens)) && /^0?0:00/.test(String(o.closes))) return o.validFrom ? 'closed' : 'open 24 hours';
    return `${a} - ${b}`;
};

function hoursOf(o) {
    const out = [];
    const plain = arr(o.openingHours).map(str).filter(Boolean);
    const spec = arr(o.openingHoursSpecification).filter((x) => x && typeof x === 'object');
    if (spec.length) {
        const byDay = new Map();
        const dated = [];
        for (const s of spec) {
            const days = arr(s.dayOfWeek).map(dayName).filter(Boolean);
            if (s.validFrom && (!days.length || String(s.validFrom).slice(0, 10) === String(s.validThrough || s.validFrom).slice(0, 10))) { dated.push(`${String(s.validFrom).slice(0, 10)}: ${span(s)}`); continue; }
            for (const d of days) byDay.set(d, [...(byDay.get(d) || []), span(s)]);
        }
        const groups = [];
        for (const d of [...DAYS, 'PublicHolidays']) {
            if (!byDay.has(d)) continue;
            const v = [...new Set(byDay.get(d))].join(' and ');
            const g = groups[groups.length - 1];
            if (g && g.v === v) g.days.push(d); else groups.push({ days: [d], v });
        }
        if (groups.length) out.push(`Opening hours: ${groups.map((g) => `${SHORT[g.days[0]] || g.days[0]}${g.days.length > 1 ? `-${SHORT[g.days[g.days.length - 1]]}` : ''} ${g.v}`).join('; ')}`);
        if (dated.length) out.push(`Hours on specific dates: ${dated.slice(0, 10).join('; ')}`);
    } else if (plain.length) out.push(`Opening hours: ${plain.slice(0, 14).join('; ')}`);
    const special = arr(o.specialOpeningHoursSpecification).filter((x) => x && typeof x === 'object');
    if (special.length) out.push(`Hours on specific dates: ${special.slice(0, 12).map((s) => `${String(s.validFrom || '').slice(0, 10)}${s.validThrough && String(s.validThrough).slice(0, 10) !== String(s.validFrom || '').slice(0, 10) ? ` to ${String(s.validThrough).slice(0, 10)}` : ''}: ${span(s)}`).join('; ')}`);
    return out;
}
function addressOf(a) {
    if (!a) return '';
    if (typeof a === 'string') return str(a);
    const x = arr(a)[0] || {};
    return [x.streetAddress, x.addressLocality, [str(x.addressRegion), str(x.postalCode)].filter(Boolean).join(' '), x.addressCountry].map(str).filter(Boolean).join(', ');
}
function offerOf(o) {
    const list = arr(o).flatMap((x) => (x && x.offers ? arr(x.offers) : [x])).filter((x) => x && typeof x === 'object');
    if (!list.length) return '';
    const x = arr(o)[0] || {};
    const cur = str(x.priceCurrency || list[0].priceCurrency || (arr(list[0].priceSpecification)[0] || {}).priceCurrency);
    const prices = [x.lowPrice, x.highPrice, ...list.map((p) => (p.price !== undefined ? p.price : (arr(p.priceSpecification)[0] || {}).price))].map((p) => parseFloat(String(p === undefined ? '' : p).replace(/,/g, ''))).filter((n) => isFinite(n) && n > 0);
    const stock = str(list[0].availability).replace(/^https?:\/\/schema\.org\//, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    if (!prices.length) return stock ? `availability: ${stock}` : '';
    const lo = Math.min(...prices), hi = Math.max(...prices);
    return `${cur ? `${cur} ` : ''}${lo}${hi > lo ? ` to ${hi}` : ''}${stock ? ` (${stock})` : ''}`;
}
const day = (v) => { const s = str(v); const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(s); return m ? `${m[1]}${m[2] && m[2] !== '00:00' ? ` ${m[2]}` : ''}` : s; };

const PLACE_RE = /(?:Business|Restaurant|Store|Shop|Cafe|CafeOrCoffeeShop|Bar|Hotel|Lodging|Bakery|Dentist|Physician|Hospital|Pharmacy|Clinic|Salon|Gym|Library|Museum|Church|School|Organization|Corporation|Place|Attraction|Station|Dealer|Agency|Service|Office|Center|Centre|Theater|Zoo|Park|Brewery|Winery|Airport|Bank)$/;
const SKIP_TYPES = new Set(['WebSite', 'WebPage', 'BreadcrumbList', 'ImageObject', 'SearchAction', 'ListItem', 'SiteNavigationElement', 'CollectionPage', 'Person', 'Rating', 'ReadAction']);

/** @returns {string[]} short lines, most useful first */
function factsFromLd(texts, { max = 14, maxChars = 1800 } = {}) {
    const objs = [];
    const seen = new Set();
    const visit = (o, depth) => {
        if (!o || typeof o !== 'object' || depth > 5 || objs.length > 80) return;
        if (Array.isArray(o)) { for (const x of o.slice(0, 80)) visit(x, depth + 1); return; }
        if (o['@type']) objs.push(o);
        for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'location', 'subOrganization', 'department', 'about', 'hasPart']) if (o[k] && typeof o[k] === 'object') visit(o[k], depth + 1);
    };
    for (const t of texts || []) visit(parseLd(t), 0);

    const out = [];
    const add = (s) => { const k = s.toLowerCase(); if (s && !seen.has(k)) { seen.add(k); out.push(s.slice(0, 420)); } };
    const products = objs.filter((o) => typesOf(o).some((t) => /^(?:Product|ProductGroup|SoftwareApplication|Vehicle|Car)$/.test(t)));
    const events = objs.filter((o) => typesOf(o).some((t) => /Event$/.test(t)));
    for (const o of objs) {
        const types = typesOf(o);
        if (!types.length || types.every((t) => SKIP_TYPES.has(t))) continue;
        const name = str(o.name || o.headline);
        const rating = o.aggregateRating && typeof o.aggregateRating === 'object' ? o.aggregateRating : null;
        const rate = rating && str(rating.ratingValue) ? `${str(rating.ratingValue)} out of ${str(rating.bestRating) || 5}${str(rating.ratingCount || rating.reviewCount) ? ` (${str(rating.ratingCount || rating.reviewCount)} ratings)` : ''}` : '';
        if (types.some((t) => PLACE_RE.test(t))) {
            const hours = hoursOf(o), addr = addressOf(o.address), tel = str(o.telephone);
            if (!hours.length && !addr && !tel && !rate) continue;
            const who = name && objs.length > 1 ? `${name}: ` : '';
            for (const h of hours) add(who + h);
            if (addr) add(`${who}Address: ${addr}`);
            if (tel) add(`${who}Phone: ${tel}`);
            if (str(o.priceRange)) add(`${who}Price range: ${str(o.priceRange)}`);
            if (rate) add(`${who}Rating: ${rate}`);
        } else if (products.includes(o) && products.length <= 6) {
            const price = offerOf(o.offers);
            add(`Product: ${name}${str(o.sku || o.mpn) ? ` [${str(o.sku || o.mpn)}]` : ''}${price ? ` - ${price}` : ''}${rate ? ` - rated ${rate}` : ''}`);
        } else if (events.includes(o)) {
            if (events.indexOf(o) > 9) continue;
            const loc = o.location && typeof o.location === 'object' ? arr(o.location)[0] : null;
            add(`Event: ${name}, ${day(o.startDate)}${o.endDate && day(o.endDate) !== day(o.startDate) ? ` to ${day(o.endDate)}` : ''}${loc ? ` at ${[str(loc.name), addressOf(loc.address)].filter(Boolean).join(', ')}` : ''}${offerOf(o.offers) ? ` - ${offerOf(o.offers)}` : ''}`);
        } else if (types.some((t) => t === 'JobPosting')) {
            const sal = o.baseSalary && typeof o.baseSalary === 'object' ? (o.baseSalary.value || {}) : {};
            const pay = [sal.minValue || sal.value, sal.maxValue].map(str).filter(Boolean).join(' - ');
            add(`Job: ${str(o.title || o.name)} at ${str(o.hiringOrganization)}${o.jobLocation ? `, ${arr(o.jobLocation).map((l) => addressOf(l && l.address)).filter(Boolean).slice(0, 3).join(' / ')}` : ''}${pay ? `, ${str(o.baseSalary.currency)} ${pay} per ${str(sal.unitText).toLowerCase() || 'year'}` : ''}${o.datePosted ? `, posted ${day(o.datePosted)}` : ''}${o.validThrough ? `, open until ${day(o.validThrough)}` : ''}`);
        } else if (types.some((t) => t === 'Recipe')) {
            const mins = (v) => { const m = /^P(?:T)?(?:(\d+)H)?(?:(\d+)M)?/.exec(str(v)); return m ? (+(m[1] || 0) * 60 + +(m[2] || 0)) : 0; };
            const n = mins(o.totalTime) || mins(o.cookTime) + mins(o.prepTime);
            add(`Recipe: ${name}${n ? `, ${n} minutes` : ''}${o.recipeYield ? `, serves ${str(arr(o.recipeYield)[0])}` : ''}${rate ? `, rated ${rate}` : ''}`);
        } else if (types.some((t) => /Article$|^BlogPosting$|Report$/.test(t))) {
            const by = arr(o.author).map(str).filter(Boolean).slice(0, 4).join(', ');
            if (o.datePublished || by) add(`Article: ${name}${by ? ` by ${by}` : ''}${o.datePublished ? `, published ${day(o.datePublished)}` : ''}${o.dateModified && day(o.dateModified).slice(0, 10) !== day(o.datePublished).slice(0, 10) ? `, updated ${day(o.dateModified)}` : ''}`);
        }
        if (out.length >= max) break;
    }
    let n = 0;
    return out.filter((s) => (n += s.length) <= maxChars).slice(0, max);
}

module.exports = { factsFromLd, hoursOf, parseLd };
