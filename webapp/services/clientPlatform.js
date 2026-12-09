'use strict';
// Which OS build a download should be: the system the user NAMED in their
// request wins; otherwise the system of the browser they are chatting from
// (User-Agent + the sec-ch-ua-platform client hint, which Chrome sends by
// default). A phone/tablet browser says nothing about the computer a driver
// or installer is for, so it yields no guess.
//
// Limits of the browser signal: Chrome freezes the Windows version at
// "Windows NT 10.0" (10 and 11 look alike) and reports x64 on Windows ARM,
// and every Mac says "Intel Mac OS X" (Apple Silicon is invisible), so a Mac
// guess carries arch null and prefers a Universal build.

const OS_LABEL = { windows: 'Windows', macos: 'macOS', linux: 'Linux', chromeos: 'ChromeOS' };

function clean(s) { return String(s || '').replace(/^"|"$/g, '').trim(); }

/** {os, arch, source:'browser', mobile} from request headers, or null. */
function platformFromHeaders(headers) {
    const h = headers || {};
    const ua = String(h['user-agent'] || '');
    const hint = clean(h['sec-ch-ua-platform']).toLowerCase();
    const mobileHint = clean(h['sec-ch-ua-mobile']) === '?1';
    if (!ua && !hint) return null;
    if (mobileHint || /\b(android|iphone|ipad|ipod|mobile)\b/i.test(ua) || hint === 'android' || hint === 'ios') {
        return { os: null, arch: null, source: 'browser', mobile: true };
    }
    let os = null;
    if (hint === 'windows' || /\bWindows NT\b/i.test(ua)) os = 'windows';
    else if (hint === 'macos' || /\bMac OS X\b|Macintosh/i.test(ua)) os = 'macos';
    else if (hint === 'chrome os' || /\bCrOS\b/.test(ua)) os = 'chromeos';
    else if (hint === 'linux' || /\bLinux\b|X11/i.test(ua)) os = 'linux';
    if (!os) return null;
    let arch = null;
    if (/\b(arm64|aarch64)\b/i.test(ua)) arch = 'arm64';
    else if (/\b(Win64|x64|x86_64|amd64|WOW64)\b/i.test(ua)) arch = 'x64';
    else if (os === 'windows' && /\bWindows NT\b/.test(ua)) arch = 'x86';
    if (os === 'macos') arch = null;
    return { os, arch, source: 'browser', mobile: false };
}

/** The system the user named in the request text: {os, arch, source:'request'} or null. */
function platformFromText(text) {
    const t = String(text || '');
    const hits = [];
    const add = (os, re) => { const m = re.exec(t); if (m) hits.push({ os, at: m.index }); };
    add('windows', /\b(windows(\s*(xp|vista|7|8(\.1)?|10|11|server))?|win\s?(7|8|10|11)|win(32|64))\b/i);
    add('macos', /\b(mac\s?os(\s?x)?|macbook|imac|mac\s?(mini|studio|pro)|os\s?x|apple silicon|on (my |a )?mac)\b/i);
    add('linux', /\b(linux|ubuntu|debian|fedora|mint|arch linux|manjaro|opensuse|rhel|red hat|centos|rocky|alma(linux)?|pop!?_?os|kali)\b/i);
    add('chromeos', /\b(chrome\s?os|chromebook)\b/i);
    if (!hits.length) return null;
    hits.sort((a, b) => a.at - b.at);
    if (new Set(hits.map(h => h.os)).size > 1) return { os: null, arch: null, source: 'request', several: hits.map(h => h.os) };
    let arch = null;
    const os = hits[0].os;
    if (/\b(arm64|aarch64|apple silicon|snapdragon|arm)\b/i.test(t) || (os === 'macos' && /\bm[1-5]( pro| max| ultra)?\b/i.test(t))) arch = 'arm64';
    else if (/\b(x64|x86[-_]64|amd64|64[- ]?bit)\b/i.test(t)) arch = 'x64';
    else if (/\b(x86|i[36]86|32[- ]?bit)\b/i.test(t)) arch = 'x86';
    return { os, arch, source: 'request' };
}

/** The build to pick: the request's system, else the browser's. Null when unknown. */
function downloadPlatform({ text, headers } = {}) {
    const named = platformFromText(text);
    if (named && named.os) {
        if (!named.arch) {
            const b = platformFromHeaders(headers);
            if (b && b.os === named.os && b.arch) named.arch = b.arch;
        }
        return named;
    }
    if (named && named.several) return named;   // several systems named: the model sorts it out
    const b = platformFromHeaders(headers);
    return b && b.os ? b : (b && b.mobile ? b : null);
}

function describePlatform(p) {
    if (!p || !p.os) return '';
    return `${OS_LABEL[p.os] || p.os}${p.arch ? ` ${p.arch}` : ''}`;
}

module.exports = { platformFromHeaders, platformFromText, downloadPlatform, describePlatform };

/** One sentence for the download note: which build to choose, or how to decide. */
function buildLine(p) {
    if (p && p.os) {
        return `Build: choose the ${describePlatform(p)} version (${p.source === 'request' ? 'the system the user named' : "the user's computer, from their browser"})` +
            (p.os === 'macos' && !p.arch ? '; the Mac\'s chip is unknown, so prefer a Universal build, else say which one you picked' : '') +
            '; files not tied to a system (BIOS, firmware, manuals) need no choice. Say in the answer which build you got.';
    }
    if (p && p.several) return 'The user named several systems: get a build for each one they asked for.';
    if (p && p.mobile) return 'The user is chatting from a phone, so their computer\'s system is unknown: if the file comes in builds for different systems, ask which one before downloading (files not tied to a system need no question).';
    return 'If the file comes in builds for different systems and the user did not say which, pick Windows x64 and say so.';
}

module.exports.buildLine = buildLine;
