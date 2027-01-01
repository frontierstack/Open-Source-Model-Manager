'use strict';
// Network indicators an analysis step turned up inside supplied material (a
// sample's C2 address, a download URL in a decoded script), and the job that
// follows them. The order is the point: nothing is looked up about a sample
// before its own content has been read; once the content names an address,
// that address is followed (what answers there, what it serves, who reported
// it) while the lead keeps analysing, and whatever it leads to becomes the
// next thing to analyse.

// Tools whose results describe the CONTENT of supplied material.
const ANALYSIS_TOOLS = new Set([
    'binary_info', 'deobfuscate_script', 'capabilities', 'emulate', 'decompile', 'disassemble', 'extract_strings', 'unpack_binary', 'unpack_upx', 'inspect_msi',
    'run_python', 'run_node', 'read_file', 'grep_code', 'scan_source_files', 'base64_decode', 'xor_bytes', 'hex_dump', 'read_email_file', 'read_pdf', 'ocr_image',
]);

// Hosts every toolchain, runtime and document leaves behind; never a lead.
const BENIGN = new RegExp('(?:^|\\.)(?:' + [
    'w3\\.org', 'microsoft\\.com', 'windows\\.com', 'windowsupdate\\.com', 'live\\.com', 'office\\.com', 'msdn\\.com', 'visualstudio\\.com', 'azure\\.com',
    'google\\.com', 'googleapis\\.com', 'gstatic\\.com', 'recaptcha\\.net', 'googleusercontent\\.com', 'youtube\\.com', 'gvt1\\.com', 'chromium\\.org', 'mozilla\\.org', 'apple\\.com', 'adobe\\.com', 'oracle\\.com', 'java\\.com', 'sun\\.com',
    'github\\.com', 'githubusercontent\\.com', 'gitlab\\.com', 'npmjs\\.com', 'npmjs\\.org', 'nodejs\\.org', 'electronjs\\.org', 'python\\.org', 'pypi\\.org',
    'golang\\.org', 'go\\.dev', 'rust-lang\\.org', 'crates\\.io', 'apache\\.org', 'gnu\\.org', 'openssl\\.org', 'kernel\\.org', 'debian\\.org', 'ubuntu\\.com',
    'digicert\\.com', 'verisign\\.com', 'symantec\\.com', 'sectigo\\.com', 'globalsign\\.com', 'letsencrypt\\.org', 'usertrust\\.com', 'thawte\\.com', 'comodoca\\.com',
    'ietf\\.org', 'iana\\.org', 'unicode\\.org', 'xmlsoap\\.org', 'openxmlformats\\.org', 'purl\\.org', 'json-schema\\.org', 'schema\\.org', 'creativecommons\\.org',
    'opensource\\.org', 'jquery\\.com', 'jsdelivr\\.net', 'cloudflare\\.com', 'unpkg\\.com', 'bootstrapcdn\\.com', 'fontawesome\\.com', 'stackoverflow\\.com',
    'wikipedia\\.org', 'example\\.(?:com|org|net)', 'localhost', 'virustotal\\.com', 'mitre\\.org', 'kotlinlang\\.org', 'jetbrains\\.com', 'android\\.com',
    'slf4j\\.org', 'sourceforge\\.net', 'zlib\\.net', 'sqlite\\.org', 'curl\\.se', 'int3\\.de', 'nsis\\.sf\\.net', 'sf\\.net', '7-zip\\.org', 'tukaani\\.org',
].join('|') + ')$', 'i');

const TLD = '(?:com|net|org|info|biz|ru|cn|su|xyz|top|club|site|online|io|cc|tk|pw|uk|de|fr|br|kr|jp|nl|eu|ws|onion|icu|vip|gq|ml|cf|ga|me|app|dev|shop|store|live|pro|link|click|work|fun|space|website|tech|cloud|lol|cfd|sbs|rest|bond|cyou|to|sh|st|ly|gg|tv|co|us|ca|in|it|es|pl|ua|tr|ir|vn|id|th|za|mx|ar|ch|se|no|fi|at|be|cz|ro|hu|gr|pt|il|sg|hk|tw|my|ph|pk|bd|ng|ke|eg|sa|ae|kz|by|md|lt|lv|ee|rs|bg|hr|si|sk|is|ie|nz|au)';
const URL_RE = /\b(?:h(?:tt|xx)ps?|wss?|ftp|tcp):\/\/[^\s"'<>\\`|{}^]{4,300}/gi;
const IP_RE = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{2,5})?(?![\d.])/g;
const DOMAIN_RE = new RegExp('(?<![\\w.@/-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+' + TLD + '(?![\\w-])', 'gi');
// Chat/paste services a sample reports to: the whole address is the indicator.
const DROP_RE = /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+|api\.telegram\.org\/bot\d+:[\w-]+|pastebin\.com\/raw\/\w+|(?:gist\.)?githubusercontent\.com\/[\w./-]+|t\.me\/[\w+]+/gi;

const refang = (s) => String(s).replace(/hxxp/gi, 'http').replace(/\[\.\]|\(\.\)|\[dot\]/gi, '.').replace(/\[:\]/g, ':');

function privateIp(ip) {
    const p = ip.split(':')[0].split('.').map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 || p[0] >= 224 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
        || (p[0] === 169 && p[1] === 254) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}

function hostOf(url) {
    const m = /^[a-z]+:\/\/(?:[^@/\s]*@)?(\[[^\]]+\]|[^/:?#\s]+)/i.exec(url);
    return m ? m[1].toLowerCase() : '';
}

/** Indicators in a piece of text: [{value, kind: 'url'|'domain'|'ip'|'drop', host}] */
// Tools whose output is code or rule text: identifiers there read like host
// names (command.com, str.update.net), so only full addresses count.
const CODE_TOOLS = new Set(['decompile', 'disassemble', 'capabilities', 'run_python', 'run_node', 'grep_code', 'scan_source_files', 'hex_dump']);
// DOS programs end in .com too.
const DOS_COM = /^(?:command|win|edit|edlin|format|more|mode|chcp|tree|debug|diskcopy|graftabl|loadfix|kb16|ntvdm|doskey|keyb|sys|choice|deltree|fdisk|label|mscdex|unformat)\.com$/i;

function extract(text, { tool = '' } = {}) {
    const bareDomains = !CODE_TOOLS.has(tool);
    const s = refang(String(text || '')).slice(0, 400000);
    const out = [];
    const seen = new Set();
    const add = (value, kind, host) => {
        const v = value.replace(/[.,;:)\]}'"]+$/, '');
        const key = v.toLowerCase();
        if (!v || seen.has(key)) return;
        if (host && (BENIGN.test(host) || !/[a-z0-9]/i.test(host))) return;
        seen.add(key);
        out.push({ value: v, kind, host: host || v.toLowerCase() });
    };
    for (const m of s.matchAll(DROP_RE)) add(m[0], 'drop', '');
    for (const m of s.matchAll(URL_RE)) {
        const host = hostOf(m[0]);
        if (!host) continue;
        if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && privateIp(host)) continue;
        if (!/^\d+\.\d+\.\d+\.\d+$/.test(host) && !/\.[a-z]{2,}$/i.test(host)) continue;   // a container or placeholder name
        add(m[0], 'url', host);
    }
    for (const m of s.matchAll(IP_RE)) {
        const ip = m[0];
        if (privateIp(ip) || /^(?:\d\.){3}\d$/.test(ip)) continue;
        // A version number (1.2.3.4 beside "version", "v", file names) is not an address.
        const before = s.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
        if (/(?:version|ver\.?|v|build|release|assembly|product|file)\s*[:=]?\s*["']?$/.test(before)) continue;
        if ([...seen].some(k => k.includes(ip.split(':')[0]))) continue;
        add(ip, 'ip', ip.split(':')[0]);
    }
    for (const m of (bareDomains ? s.matchAll(DOMAIN_RE) : [])) {
        const d = m[0].toLowerCase();
        if (DOS_COM.test(d) || /^(?:str|sym|obj|fcn|loc|sub|imp|reloc|section)\./.test(d)) continue;
        if (/\.(?:dll|exe|sys|js|json|py|so|md|txt|html?|css|png|jpg|class|java|jar|zip|dat|bin|log|lnk|bat|ps1|vbs)$/.test(d)) continue;
        if ([...seen].some(k => k.includes(d))) continue;
        // Java / .NET package names read like domains backwards (com.sun.jna).
        const after = s.slice(m.index + m[0].length, m.index + m[0].length + 2);
        // A short or word-like ending (.ws, .io, .app) is an address only when
        // the whole thing stands in quotes; in running code it is a member path.
        const strong = /\.(?:com|net|org|info|biz|ru|cn|su|xyz|top|club|site|online|tk|pw|icu|vip|gq|ml|cf|ga|onion|cc|cfd|sbs|bond|cyou|lol)$/.test(d);
        const quoted = /["'`]/.test(s[m.index - 1] || '') && /["'`]/.test(s[m.index + m[0].length] || '');
        if (!strong && !quoted) continue;
        if (/^(?:com|org|net|io|de|me|co)\./.test(d) || /^\.[A-Za-z]/.test(after) || /^[\\/(]/.test(after) && /^[a-z]+\.[a-z]+$/.test(d) && d.length < 9) continue;
        add(d, 'domain', d);
    }
    return out;
}

/** Those not seen before this turn and not part of what the user wrote. */
function fresh(found, seen, { askText = '' } = {}) {
    const ask = refang(String(askText || '')).toLowerCase();
    const out = [];
    for (const f of found) {
        const key = f.value.toLowerCase();
        const hostKey = 'h:' + f.host;
        if (seen.has(key)) continue;
        if (ask && (ask.includes(key) || (f.host && ask.includes(f.host)))) { seen.add(key); continue; }
        seen.add(key);
        // One job per host is enough; later paths on it ride along as context.
        if (seen.has(hostKey) && f.kind !== 'drop') continue;
        seen.add(hostKey);
        out.push(f);
    }
    return out;
}

const defang = (v) => String(v).replace(/^http/i, 'hxxp').replace(/\./g, '[.]');

/** The side job that follows the addresses while the lead keeps analysing. */
function buildJob(list, { goal = '', where = '' } = {}) {
    const items = list.slice(0, 8);
    const label = items.length === 1 ? items[0].host || items[0].value : `${items.length} addresses from the sample`;
    return {
        name: `Follow ${label}`.slice(0, 70),
        effort: 'low',
        task: [
            `The analysis of the supplied material${where ? ` (${where})` : ''} turned up ${items.length === 1 ? 'this address' : 'these addresses'} INSIDE it. Follow ${items.length === 1 ? 'it' : 'each one'} and report what it is part of.`,
            ...items.map(i => `- ${i.value}${i.kind === 'drop' ? '  (a chat / paste service address the sample sends to or reads from)' : ''}`),
            '',
            'For each address, in this order, stopping when a step settles it:',
            '1. dns_lookup the host (A, and NS / TXT when it is a domain): does it resolve, to which network.',
            '2. virustotal_lookup the domain, IP or URL: detections, what files talk to it or were downloaded from it, related hosts.',
            '3. Read the exact URL with `web` (a read, never a form or login): what answers — a panel or login page, a file, a config, an error, nothing. If it serves a FILE (a script, program, archive, config), save it with download_file under /workspace/stages/ and say its path, size and sha256; do not open or run it — the lead analyses it.',
            '4. One web search for the host or the most distinctive part of the address in quotes: published reports, the malware family or campaign that uses it.',
            'Do not search for the sample\'s file name or anything that is not in the list above.',
            '',
            'REPORT, per address: resolves or not and to what; what it serves now; detections; the family or campaign it is tied to and the source of that; every NEW address, file or hash this led to (those are the next stage); and what could not be determined. Mark each line OBSERVED (you saw it yourself just now) or REPORTED (a third party says so, with the link).',
            ...(goal ? ['', 'The overall task, for context only:', String(goal).slice(0, 600)] : []),
        ].join('\n'),
    };
}

module.exports = { CODE_TOOLS, ANALYSIS_TOOLS, extract, fresh, buildJob, defang, refang };
