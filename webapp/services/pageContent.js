'use strict';
// Raw HTML -> the content a read returns. One function for every layer that
// has the page's HTML (plain fetch, impersonated fetch, stealth browser,
// archive copies), so they cannot drop different parts of the same page.

const adBlock = require('./adBlock');
const embeddedPageData = require('./embeddedPageData');
const pagination = require('./pagination');
const pageText = require('./pageText');
const pageFacts = require('./pageFacts');

// Raw HTML -> what the page says (services/pageText.js keeps every visible line
// in reading order; services/pageFacts.js adds what the page declares about
// itself: hours, phone, price). With `find`, only the matching lines and links.
function pageContentFromHtml(html, { maxLength = 5000, find = null, url = '' } = {}) {
    if (!html) return { content: '', col: null };
    let clean = html;
    // Ad containers out first (token-declared slots only, balanced-tag scan).
    try { clean = adBlock.stripAdMarkup(html).html; } catch (_) { /* keep raw */ }
    const col = pageText.collectFromHtml(clean);
    let facts = [];
    try { facts = pageFacts.factsFromLd(col.ld); } catch (_) { /* optional */ }
    // Content the site ships as JSON inside the page (GitHub's React pages:
    // commit lists, diffs, pull requests). Without it those pages read as a
    // thin shell and every read went to the browser (5-8 s instead of <1 s).
    let pageData = '';
    try { pageData = embeddedPageData.extract(html, find ? 200000 : Math.max(2000, Math.floor(maxLength * 0.75))) || ''; } catch (_) { /* optional */ }
    if (find) {
        if (pageData) for (const l of pageData.split('\n')) col.lines.push([l.trim(), 'r', 0, 0, 0]);
        let links = [];
        try { links = pagination.anchorsFromHtml(html, url).filter(l => l.text || l.label).map(l => ({ text: l.text || l.label, href: l.href })); } catch (_) { /* none */ }
        const v = pageText.findView(col, { find, links, facts, maxLength });
        return { content: v.content, col, missed: !v.matches && !v.linkMatches };
    }
    const room = pageData ? Math.max(600, maxLength - pageData.length - 20) : maxLength;
    let content = pageText.render(col, { maxLength: room, facts });
    if (pageData) content = `${content}\n\nPage data:\n${pageData}`;
    return { content, col };
}

module.exports = { pageContentFromHtml, smartTruncate: pageText.smartTruncate };
