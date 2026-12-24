// How a web page is named and drawn wherever an answer lists its sources.

/** Host of a URL without "www.", or null when it is not a URL. */
export function getHostname(url) {
    try {
        const hostname = new URL(url).hostname;
        return hostname.replace(/^www\./i, '');
    } catch (e) {
        return null;
    }
}

/** A page's title, or its address when it has none. */
export const pageTitle = (page) => page.title || String(page.url || '').replace(/^https?:\/\/(www\.)?/i, '');

// A colour and a letter per site, made in the browser: favicon services answer
// 404 for some sites.
const AVATAR_PALETTE = [
    { bg: '#4338ca', fg: '#ffffff' }, // indigo
    { bg: '#0e7490', fg: '#ffffff' }, // cyan
    { bg: '#15803d', fg: '#ffffff' }, // green
    { bg: '#b45309', fg: '#ffffff' }, // amber
    { bg: '#be123c', fg: '#ffffff' }, // rose
    { bg: '#7c3aed', fg: '#ffffff' }, // violet
    { bg: '#0369a1', fg: '#ffffff' }, // sky
    { bg: '#ea580c', fg: '#ffffff' }, // orange
    { bg: '#047857', fg: '#ffffff' }, // emerald
    { bg: '#a21caf', fg: '#ffffff' }, // fuchsia
];

export function colorForHostname(hostname) {
    if (!hostname) return AVATAR_PALETTE[0];
    let hash = 0;
    for (let i = 0; i < hostname.length; i++) {
        hash = (hash * 31 + hostname.charCodeAt(i)) | 0;
    }
    return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

/** First letter of the site's own name: 'en.wikipedia.org' -> 'W'. */
export function avatarLetter(hostname) {
    if (!hostname) return '?';
    const parts = hostname.split('.').filter(Boolean);
    const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    return (base || '?').charAt(0).toUpperCase();
}
