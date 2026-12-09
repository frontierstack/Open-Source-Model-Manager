'use strict';
// Direct file links on a page (installers, archives, disk images, documents),
// each tagged with the system/CPU it is for, so a download request can go
// straight to download_file when the page already links the file — the
// browser agent is only needed when the file sits behind a button that
// builds its link in the browser.

const FILE_EXT = /\.(zip|7z|rar|gz|tgz|bz2|xz|zst|tar|exe|msi|msix|msixbundle|appx|appxbundle|dmg|pkg|deb|rpm|apk|aab|iso|img|bin|cab|cap|rom|efi|pdf|epub|jar|whl|nupkg|vsix|appimage|run|torrent|ova|vmdk|qcow2|vhdx?)(?:$|[?#&;])/i;
// Never a download target even with a matching extension.
const NOT_FILE = /\/(wiki|blob|tree|issues|pull|commit)\/|[?&](view|preview)=|\.(sig|asc|sha256|sha512|md5|sha1)(?:$|[?#])/i;

const OS_RE = [
    ['windows', /(\bwin(dows)?\b|win(32|64)|\.exe\b|\.msix?\b|\.appx\b)/i],
    ['macos', /(\bmac\s?os\b|\bmacos(x)?\b|\bosx\b|\bdarwin\b|apple silicon|\.dmg\b|\.pkg\b|\bmac\b)/i],
    ['linux', /(\blinux\b|\bubuntu\b|\bdebian\b|\bfedora\b|\.deb\b|\.rpm\b|\.appimage\b|\bflatpak\b)/i],
    ['android', /(\bandroid\b|\.apk\b)/i],
];
const ARCH_RE = [
    ['universal', /universal/i],
    ['arm64', /(arm64|aarch64|\barm\b|apple silicon)/i],
    ['x64', /(x64|x86[-_ ]?64|amd64|win64|64[-_ ]?bit|intel64)/i],
    ['x86', /(\bx86\b|i[36]86|32[-_ ]?bit|win32)/i],
];

function systemOf(fileStr, label) {
    let os = null;
    for (const src of [fileStr, label]) {
        const found = OS_RE.filter(([, re]) => re.test(src || '')).map(([k]) => k);
        if (found.length) { os = found[0]; break; }
    }
    let arch = null;
    for (const src of [fileStr, label]) {
        const found = ARCH_RE.filter(([, re]) => re.test(src || '')).map(([k]) => k);
        if (!found.length) continue;
        arch = found.includes('universal') || (found.includes('arm64') && found.includes('x64')) ? 'universal' : found[0];
        break;
    }
    return { os, arch };
}

/** anchors: [{href, text, label}] (pagination.anchorsFromHtml / domAnchors shape). */
function fileLinksFromAnchors(anchors, limit = 60) {
    const out = [];
    const seen = new Set();
    for (const a of anchors || []) {
        const href = String(a && a.href || '');
        if (!/^https?:\/\//i.test(href) || !FILE_EXT.test(href) || NOT_FILE.test(href)) continue;
        const key = href.replace(/#.*$/, '');
        if (seen.has(key)) continue;
        seen.add(key);
        let file = '';
        try { file = decodeURIComponent(new URL(href).pathname.split('/').pop() || ''); } catch (_) { file = ''; }
        const text = String(a.text || a.label || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        const { os, arch } = systemOf(file, text);
        out.push({ url: href, file: file.slice(0, 120), text: text || undefined, os: os || undefined, arch: arch || undefined });
        if (out.length >= limit) break;
    }
    return out;
}

/**
 * Order links for the user's system (pref {os, arch}); page order is kept
 * within a rank (pages list the newest first). Marks match: true for a
 * confirmed fit, false for another system/CPU.
 */
function rankFileLinks(links, pref) {
    const list = (links || []).map((l, k) => ({ ...l, _k: k }));
    if (pref && pref.os) {
        const rank = (r) => {
            if (r.os && r.os !== pref.os) return 6;
            if (!r.os) return 4;
            if (pref.arch) return r.arch === pref.arch ? 0 : r.arch === 'universal' ? 1 : !r.arch ? 2 : 5;
            return r.arch === 'universal' ? 0 : !r.arch ? 1 : 2;
        };
        const side = (r) => (/\.torrent(?:$|[?#])/i.test(r.url) ? 1 : 0);   // a torrent is a way to get the file, not the file
        list.sort((a, b) => rank(a) - rank(b) || side(a) - side(b) || a._k - b._k);
        for (const r of list) {
            if (!r.os) continue;
            if (r.os !== pref.os) { r.match = false; continue; }
            const fits = pref.arch ? (r.arch === pref.arch || r.arch === 'universal') : (r.arch === 'universal' || !r.arch);
            if (fits) r.match = true;
            else if (r.arch) r.match = false;   // CPU not stated: left unmarked (often the 32-bit default)
        }
    }
    return list.map(({ _k, ...r }) => r);
}

module.exports = { fileLinksFromAnchors, rankFileLinks, systemOf, FILE_EXT };
