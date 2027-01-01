"""extract_strings and hex_dump.

extract_strings returns what an analyst reads first — network indicators,
paths, commands, registry keys — ahead of the plain list, can recover strings
hidden with a one-byte XOR (the usual botnet config trick), and can filter.
hex_dump accepts a memory address as well as a file offset.
"""
import base64
import os
import re

from . import core
from .core import ToolError, clip, flag, number, pick, text, to_address

MAX_BYTES = 96 << 20

IOC_PATTERNS = (
    ('urls', re.compile(r'(?:https?|ftp|wss?|tcp|udp)://[^\s"\'<>\\^`{|}\x00-\x1f]{4,300}', re.I)),
    ('ipAddresses', re.compile(r'(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{2,5})?(?![\d.])')),
    ('domains', re.compile(r'(?<![\w.@/-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|info|biz|ru|cn|su|xyz|top|club|site|online|io|cc|tk|pw|uk|de|fr|br|kr|jp|nl|eu|ws|onion|icu|vip|gq|ml|cf|ga)(?![\w-])')),
    ('emails', re.compile(r'[\w.+-]{2,64}@[\w-]{2,}(?:\.[\w-]{2,})+')),
    ('windowsPaths', re.compile(r'(?:(?<![A-Za-z])[A-Za-z]:\\(?=[\w%.$])|%[A-Za-z]+%\\|\\\\[\w.-]{3,}\\(?=\w{2}))[^\s"\'<>|*?\x00-\x1f]{3,200}')),
    ('unixPaths', re.compile(r'(?<![\w/.])/(?:proc|etc|tmp|var|dev|bin|sbin|usr|home|root|sys|opt|mnt|lib|data)/[\w./+@%-]{2,200}')),
    ('registryKeys', re.compile(r'(?:HKEY_[A-Z_]+|HKLM|HKCU|HKCR)\\[^\s"\'<>\x00-\x1f]{3,200}|(?:SOFTWARE|SYSTEM)\\(?:Microsoft|CurrentControlSet|Classes|Policies|WOW6432Node)\\[^"\'<>\x00-\x1f]{3,200}', re.I)),
    ('commands', re.compile(r'(?:cmd(?:\.exe)?\s+/[ckCK]\s|powershell(?:\.exe)?\s|wscript|cscript|rundll32|regsvr32|schtasks|netsh\s|vssadmin|bcdedit|wmic\s|certutil|bitsadmin|mshta|/bin/(?:ba)?sh\b|\bwget\s|\bcurl\s|\bchmod\s|\bnohup\s|\biptables\s|\bcrontab\b|\bbusybox\s|\btftp\s|\bnc\s+-)[^\x00-\x1f]{0,220}', re.I)),
    ('userAgents', re.compile(r'(?:Mozilla|Opera|curl|Wget|python-requests|Go-http-client|okhttp|WinHttp)/[\d.]+[^\x00-\x1f"]{0,200}')),
    ('cryptoWallets', re.compile(r'\b(?:bc1[a-z0-9]{25,60}|[13][a-km-zA-HJ-NP-Z1-9]{26,34}|0x[a-fA-F0-9]{40}|4[0-9AB][1-9A-HJ-NP-Za-km-z]{93})\b')),
    ('embeddedFileNames', re.compile(r'\b[\w.-]{2,60}\.(?:exe|dll|sys|bat|cmd|ps1|vbs|js|jar|scr|lnk|hta|sh|elf|so|py|php|dat|bin|zip|rar|7z)\b', re.I)),
)
# Strings that describe behaviour without being an indicator themselves.
NOTABLE_RE = re.compile(
    r'(password|passwd|login|token|secret|apikey|api_key|bearer|cookie|wallet|keylog|screenshot|clipboard|inject|shellcode|payload|'
    r'decrypt|encrypt|ransom|bitcoin|monero|botnet|flood|ddos|killer|scanner|bruteforce|telnet|ssh|exploit|backdoor|rootkit|'
    r'persist|autorun|startup|schtask|mutex|sandbox|vmware|virtualbox|vbox|wireshark|debugger|antivirus|defender|firewall|'
    r'credential|stealer|exfil|upload|download|execute|command|c2|beacon|heartbeat|proxy|socks|tor\b|onion)', re.I)
# Hosts every toolchain and library leaves in a binary; never an indicator.
BENIGN_RE = re.compile(
    r'(?:^|[/.@])(?:w3\.org|schemas\.(?:microsoft|xmlsoap|openxmlformats)\.\w+|golang\.org|go\.dev|gopkg\.in|github\.com|googlesource\.com|'
    r'gnu\.org|apache\.org|openssl\.org|python\.org|mozilla\.org|microsoft\.com|windowsupdate\.com|verisign\.com|digicert\.com|'
    r'symantec\.com|sectigo\.com|globalsign\.com|usertrust\.com|thawte\.com|letsencrypt\.org|ietf\.org|iana\.org|unicode\.org|'
    r'xmlsoap\.org|purl\.org|json-schema\.org|example\.(?:com|org|net)|localhost|googleapis\.com/(?:auth|discovery)|sourceware\.org|'
    r'gcc\.gnu\.org|rust-lang\.org|docs\.rs|crates\.io|nodejs\.org|npmjs\.com|java\.sun\.com|oracle\.com|android\.com|'
    r'jetbrains\.com|kotlinlang\.org|curl\.se|curl\.haxx\.se|zlib\.net|sqlite\.org|opensource\.org|creativecommons\.org)', re.I)
JUNK_RE = re.compile(r'^(?:[\W_]*|(.)\1{3,}|[A-Za-z]?[\W\d_]{3,}[A-Za-z]?)$')


def load(params):
    """(bytes, source label, path or None, truncated)."""
    raw_path = pick(params, 'path', 'filePath', 'file')
    if raw_path:
        path = core.locate(params)
        with open(path, 'rb') as f:
            data = f.read(MAX_BYTES + 1)
        return data[:MAX_BYTES], path, path, len(data) > MAX_BYTES
    data = params.get('data')
    t = text(data) if isinstance(data, str) else None
    if t is None:
        raise ToolError('provide `path` (a workspace file) or `data` (text, hex or base64)')
    fmt = (pick(params, 'format', 'input_format') or 'auto').lower()
    if fmt in ('auto', 'file', 'path') and os.path.isfile(t if os.path.isabs(t) else os.path.join(core.WORKSPACE, t)):
        return load({'path': t})
    cleaned = re.sub(r'(0x|\\x|\s|,|:)', '', t)
    if fmt in ('hex', 'h') or (fmt not in ('base64', 'b64', 'text', 'utf8', 'utf-8', 'string', 'str', 'ascii') and len(cleaned) >= 8 and len(cleaned) % 2 == 0 and re.fullmatch(r'[0-9a-fA-F]+', cleaned)):
        if not re.fullmatch(r'[0-9a-fA-F]*', cleaned):
            raise ToolError('`data` is not hex')
        return bytes.fromhex(cleaned[:len(cleaned) - len(cleaned) % 2]), 'inline hex', None, False
    if fmt in ('base64', 'b64'):
        try:
            return base64.b64decode(t + '=' * (-len(t) % 4)), 'inline base64', None, False
        except Exception as e:  # noqa: BLE001
            raise ToolError('`data` is not valid base64: %s' % e)
    return t.encode('utf-8', 'replace'), 'inline text', None, False


def _scan(blob, min_len, want_ascii=True, want_wide=True):
    out = []
    if want_ascii:
        for m in re.finditer(b'[\x09\x20-\x7e]{%d,}' % min_len, blob):
            out.append((m.start(), 'a', m.group().decode('ascii')))
    if want_wide:
        for m in re.finditer(b'(?:[\x09\x20-\x7e]\x00){%d,}' % min_len, blob):
            out.append((m.start(), 'w', m.group()[::2].decode('ascii')))
    out.sort()
    return out


def _quality(s):
    """How much a string reads like something a person wrote (0..1)."""
    if len(s) < 4 or JUNK_RE.match(s):
        return 0.0
    if len(s) <= 14 and re.search(r'[\[\]\\^`<>|$@~{}=;!]', s) and not re.search(r'[a-z]{4}', s):
        return 0.1                              # instruction bytes that happen to be printable
    if re.fullmatch(r'[APQRSTUVWH]{4,}[A-Za-z]{0,3}', s):
        return 0.1                              # x86-64 push sequences (AWAVAUATUWVSH)
    if re.match(r'^[\W\d]{0,2}\*?(?:func\(|struct \{|map\[|chan |interface \{|\[\d*\])', s) or s.count('func(') > 1:
        return 0.2                              # Go type descriptors
    if len(s) <= 8 and not re.search(r'[a-z]{3}|[A-Z]{4,}[a-z]|^[A-Z][a-z]+|^[A-Z_]{4,}$|\d{2}', s):
        return 0.2
    letters = sum(c.isalpha() for c in s)
    vowels = sum(c in 'aeiouAEIOU' for c in s)
    if letters / len(s) < 0.45:
        return 0.15
    if letters and not 0.12 <= vowels / letters <= 0.7:
        return 0.2
    classes = len({c.isupper() for c in s if c.isalpha()})
    switches = sum(1 for a, b in zip(s, s[1:]) if a.isalpha() and b.isalpha() and a.isupper() != b.isupper())
    if switches > len(s) * 0.4:
        return 0.2
    return 0.6 + min(0.4, len(s) / 100) - (0.1 if classes > 1 and switches > 3 else 0)


_DOS_COM = re.compile(r'^(?:command|win|edit|edlin|format|more|mode|chcp|tree|debug|diskcopy|loadfix|ntvdm|doskey|keyb|sys|choice|deltree|fdisk|label)\.com$', re.I)


def find_iocs(strings):
    """{category: [unique values]} from (offset, kind, text) tuples or texts."""
    out = {}
    for item in strings:
        s = item[2] if isinstance(item, tuple) else item
        if len(s) > 2000:
            s = s[:2000]
        for name, rx in IOC_PATTERNS:
            for m in rx.finditer(s):
                v = m.group(0).rstrip('.,;:)]}\'"')
                if name == 'domains' and (v.lower().endswith(('.dll', '.exe', '.so', '.sys', '.py', '.js', '.go', '.c', '.h')) or v.count('.') == 0 or len(v) < 5):
                    continue
                if name == 'domains' and _DOS_COM.match(v):
                    continue                       # command.com is a program, not a host
                if name == 'ipAddresses' and (v.startswith(('0.', '1.0.', '2.0.', '3.0.', '4.0.', '5.0.', '6.0.', '127.0.0.1')) and ':' not in v or re.fullmatch(r'\d\.\d\.\d\.\d', v)):
                    continue                       # version numbers look like addresses
                if name == 'unixPaths' and re.search(r'[a-z0-9][A-Z][A-Za-z0-9]?$', v):
                    continue                       # a path constant with instruction bytes stuck to it
                if name == 'registryKeys' and len(v) > 110:
                    v = v[:110]
                if name == 'embeddedFileNames' and (len(v) < 6 or len(v) < 0.6 * len(s)):
                    continue                       # only a string that IS a file name; paths have their own lists
                if name in ('domains', 'urls') and BENIGN_RE.search(v):
                    continue
                bucket = out.setdefault(name, [])
                if v not in bucket and len(bucket) < 25:
                    bucket.append(v if len(v) <= 220 else v[:220] + '…')
    for name in ('unixPaths', 'windowsPaths'):
        # Source-tree paths repeat by the hundred; keep a couple per folder.
        vals = out.get(name) or []
        groups, kept = {}, []
        for v in vals:
            key = '/'.join(re.split(r'[\\/]', v)[:4])
            groups[key] = groups.get(key, 0) + 1
            if groups[key] <= 2:
                kept.append(v)
        extra = sum(n - 2 for n in groups.values() if n > 2)
        if extra:
            kept.append('(+%d more under the same folders)' % extra)
        if vals:
            out[name] = kept
    if out.get('urls') and out.get('domains'):
        joined = ' '.join(out['urls'])
        out['domains'] = [d for d in out['domains'] if d not in joined] or None
        if not out['domains']:
            out.pop('domains')
    return out


XOR_NEEDLES = [x.encode() for x in (
    'http://', 'https://', '/proc/', '/bin/', '/etc/', '/tmp/', '/dev/', '/var/', '/usr/', '/sys/', '/bin/sh', '/bin/busybox',
    '.onion', 'cmd.exe', 'powershell', 'User-Agent', 'Mozilla/', 'POST /', 'GET /', 'HTTP/1.', 'Content-', 'Host: ', 'Accept',
    'SOFTWARE\\', 'CurrentVersion', 'kernel32', 'ntdll', 'advapi32', 'wininet', 'ws2_32', 'user32', 'shell32',
    'LoadLibrary', 'GetProcAddress', 'VirtualAlloc', 'CreateProcess', 'WriteProcessMemory', 'password', 'username', 'assword',
    'busybox', 'telnet', 'watchdog', 'enable', 'shell', 'system', 'ncorrect', 'TSource', 'connect', 'socket', 'select',
    'killer', 'scanner', 'attack', 'report', 'encrypt', 'decrypt', 'bitcoin', 'wallet', 'config', 'server', 'client', 'token',
    # four-character needles are only trusted when the decoded string is an indicator (below)
    '.com', '.net', '.org', '.exe', '.dll', '.php',
)]
_PRINT = bytes(range(0x20, 0x7f))
_STRICT_IOC = re.compile(
    r'^(?:https?://[\w.-]{4,}(?::\d{2,5})?(?:/[\w./?=&%:+~-]*)?|(?:\d{1,3}\.){3}\d{1,3}(?::\d{2,5})?|[a-z0-9][a-z0-9.-]{3,60}\.(?:com|net|org|ru|cn|xyz|top|io|cc|su|info|biz|onion)(?::\d{2,5})?(?:/[\w./?=&%-]*)?|'
    r'/(?:proc|etc|tmp|var|dev|bin|usr|sys)/[\w./-]{2,80}|[A-Za-z]:\\[\w .\\-]{4,}|[\w.-]{3,40}\.(?:exe|dll|php)\b.{0,40})$')


_BIGRAMS = set((
    'th he in er an re on at en nd ti es or te of ed is it al ar st to nt ng se ha as ou io le ve co me de hi ri ro ic ne ea ra ce li ch '
    'll be ma si om ur sy sh bl ab ck ss wo pa us bo sc ta et ec ct ke ex do lo ad wn ow oa pr oc ys em ws ge tp ht tt ps ns ca el la ni '
    'ol op pe po rs so sp su tr un up ut wa we wi ag ai am ap av ay ba bi bu ci cr da di ee ei fi fo ga go ho id ie if ig il im ir iv '
    'ki kn ld lu mi mo mp na nc no oo os ot pl pt qu rd rm rt ru ry sa sk sl sm sn sw ue ui ul um vi ya yp nn ff ot rk rn ac ak').split())


def _wordy(textv):
    """Do the letters of the text follow each other the way they do in words?"""
    pairs = hits = 0
    for w in re.findall(r'[A-Za-z]{3,}', textv):
        w = w.lower()
        for i in range(len(w) - 1):
            pairs += 1
            hits += w[i:i + 2] in _BIGRAMS
    return pairs >= 3 and hits >= 2 and hits / pairs >= 0.45


_IOC_INSIDE = re.compile(
    r'(?:https?://[\w.-]{4,}(?::\d{2,5})?(?:/[\w./?=&%:+~-]*)?|(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}:\d{2,5}(?!\d)|'
    r'(?<![\w.-])[a-z0-9][a-z0-9-]{2,40}(?:\.[a-z0-9-]{2,40}){0,3}\.(?:com|net|org|ru|cn|xyz|top|io|cc|su|info|biz|onion)(?::\d{2,5})?(?![\w-])|'
    r'/(?:proc|etc|tmp|var|dev|bin|usr|sys)/[a-z0-9_./-]{2,80})')


def _hidden_part(textv, short_needle=False):
    """(offset inside textv, the convincing part) or None. A decoded run can
    carry a few stray characters from the bytes next to the hidden string;
    an address or path inside it is still what was hidden."""
    if _hidden_ok(textv, short_needle):
        return 0, textv
    m = _IOC_INSIDE.search(textv)
    if m and len(m.group(0)) >= 8:
        return m.start(), m.group(0)
    return None


def _readable(stored):
    """Does the text read as text the way it is stored in the file?"""
    if not stored:
        return False
    printable = sum(32 <= ord(c) < 127 for c in stored) / len(stored)
    return printable > 0.9 and _wordy(stored)


def _hidden_ok(textv, short_needle=False):
    """Is a decoded run convincing as a deliberately hidden string?"""
    if len(textv) < 5 or len(textv) > 300:
        return False
    if _STRICT_IOC.match(textv):
        return True
    if short_needle:
        return False
    words = re.findall(r'[A-Za-z]{3,}', textv)
    letters = sum(len(w) for w in words)
    return (len(textv) >= 5 and letters >= 0.7 * len(textv.replace(' ', '')) and _wordy(textv)
            and not re.search(r'[^\w\s./:%=,;!?()\[\]\'"@#&*+<>-]', textv) and not re.search(r'[a-z][A-Z]{2,}[a-z]|\d[A-Za-z]\d', textv))


def xor_recover(blob, limit_bytes=48 << 20, max_hits=80):
    """Strings hidden with a one-byte XOR key: [(offset, key, text)].

    XORing with one byte keeps the difference between neighbouring bytes, so a
    known word can be searched for under EVERY key at once: look for the
    word's difference pattern in the file's difference stream, and the key is
    whatever turns the bytes found there back into the word. One pass per
    word instead of 255 passes over the file. A hit only counts when the
    whole string around it decodes to something convincing, and a key only
    counts when it reveals several strings close together (a config table)
    or one unmistakable address; then the rest of that table is decoded.
    """
    data = blob[:limit_bytes]
    if len(data) < 8:
        return []
    delta = bytes(a ^ b for a, b in zip(data, data[1:])) if len(data) < (1 << 16) else _delta(data)
    by_key = {}

    def widen(at, end, key):
        s, e = at, end
        while s > 0 and data[s - 1] != 0 and data[s - 1] != key and (data[s - 1] ^ key) in _PRINT and at - s < 240:
            s -= 1
        while e < len(data) and data[e] != 0 and data[e] != key and (data[e] ^ key) in _PRINT and e - at < 400:
            e += 1
        return s, bytes(c ^ key for c in data[s:e]).decode('latin1')

    for needle in XOR_NEEDLES:
        sig = bytes(a ^ b for a, b in zip(needle, needle[1:]))
        pos, tries = 0, 0
        while tries < 3000:
            pos = delta.find(sig, pos)
            if pos < 0:
                break
            tries += 1
            key = data[pos] ^ needle[0]
            if key:                              # key 0 = the word in plain sight
                s, textv = widen(pos, pos + len(needle), key)
                # Hidden means unreadable as stored: XOR 0x20 only flips the
                # case of ordinary text, and that is not a hidden string.
                part = _hidden_part(textv, short_needle=len(needle) <= 4)
                if part and not _readable(data[s + part[0]:s + part[0] + len(part[1])].decode('latin1')):
                    by_key.setdefault(key, {})[s + part[0]] = part[1]
            pos += 1
    keep = []
    for key, found in by_key.items():
        offs = sorted(found)
        clustered = any(b_ - a_ <= 4096 for a_, b_ in zip(offs, offs[1:]))
        unmistakable = any(re.match(r'^(?:https?://|(?:\d{1,3}\.){3}\d{1,3}:\d{2,5}$)', t) and len(t) >= 12 for t in found.values())
        if (len(found) >= 2 and clustered) or unmistakable:
            keep.append((key, found))
    keep.sort(key=lambda kv: -len(kv[1]))
    out = []
    for key, found in keep[:3]:
        # The rest of this key's table: decode around what was found (a config
        # table is one region), and keep runs that read as hidden strings.
        lo, hi = max(0, min(found) - 8192), min(len(data), max(found) + 8192)
        region = data[lo:hi]
        dec = region.translate(bytes(c ^ key for c in range(256)))
        for m in re.finditer(rb'[\x20-\x7e]{5,300}', dec):
            ps, pe = lo + m.start(), lo + m.end()
            rawp = data[ps:pe]
            if 0 in rawp or key in rawp and False:
                # stored zero bytes end a hidden string; take the clean parts
                start = ps
                for i, c in enumerate(rawp):
                    if c == 0:
                        if ps + i - start >= 5:
                            t = dec[start - lo:ps + i - lo].decode('latin1')
                            if _hidden_ok(t) and not _readable(data[start:ps + i].decode('latin1')):
                                found.setdefault(start, t)
                        start = ps + i + 1
                if pe - start >= 5:
                    t = dec[start - lo:pe - lo].decode('latin1')
                    if _hidden_ok(t) and not _readable(data[start:pe].decode('latin1')):
                        found.setdefault(start, t)
                continue
            if _readable(rawp.decode('latin1')):
                continue                           # readable as stored: an ordinary string
            textv = m.group().decode('latin1')
            if _hidden_ok(textv):
                found.setdefault(ps, textv)
        for s in sorted(found):
            out.append((s, key, found[s]))
            if len(out) >= max_hits:
                return out
    return out


def _delta(data):
    """data[i] ^ data[i+1] for a large buffer, without a Python loop."""
    n = int.from_bytes(data, 'little')
    return ((n ^ (n >> 8)) & ((1 << (8 * (len(data) - 1))) - 1)).to_bytes(len(data) - 1, 'little')


def quick_look(path, limit_bytes=48 << 20):
    """(indicators, hidden) for a file: what binary_info and unpack_binary
    fold into their own answer so one call already says where a sample points.
    `hidden` is [(offset, key, text)] from the XOR recovery."""
    with open(path, 'rb') as f:
        blob = f.read(limit_bytes)
    found = _scan(blob, 5)
    iocs = find_iocs(found)
    for noisy in ('embeddedFileNames', 'emails'):
        iocs.pop(noisy, None)
    for k in list(iocs):
        iocs[k] = iocs[k][:10]
    return iocs, xor_recover(blob, max_hits=30)


@core.guarded
def extract_strings(params):
    blob, source, path, read_cut = load(params)
    min_len = number(params, 'min_length', 'minLength', 'min', 'n', default=4, lo=2, hi=200)
    max_strings = number(params, 'max_strings', 'maxStrings', 'limit', 'max', default=400, lo=1, hi=20000)
    budget = number(params, 'max_chars', 'maxChars', 'budgetChars', default=core.DEFAULT_BUDGET, lo=1500, hi=120000)
    enc = (pick(params, 'encoding', 'charset') or 'all').lower()
    want_ascii = enc not in ('utf-16le', 'utf16le', 'utf16', 'utf-16', 'wide', 'unicode', 'w', 'l', '16')
    want_wide = enc not in ('ascii', 'a', 's', '7bit', '7-bit', 'single')
    filt = pick(params, 'filter', 'search', 'find', 'grep', 'match', 'pattern')
    # XOR recovery is cheap and strict, so it runs on every file unless turned
    # off; it is only reported when it finds something (or when asked for).
    asked_decode = any(params.get(k) is not None for k in ('decode', 'deobfuscate', 'xor', 'decodeXor'))
    decode = flag(params, 'decode', 'deobfuscate', 'xor', 'decodeXor', default=bool(path))
    every = flag(params, 'all', 'full', 'raw')

    # A section or address range narrows the scan (and makes offsets absolute).
    base_off = 0
    start = to_address(params.get('offset'))
    length = number(params, 'length', default=None, lo=1)
    if start is not None or length:
        base_off = max(0, start or 0)
        blob = blob[base_off:base_off + (length or len(blob))]

    found = _scan(blob, min_len, want_ascii, want_wide)
    total = len(found)
    res = {'success': True, 'source': source, 'bytesScanned': len(blob), 'stringsFound': total}
    if read_cut:
        res['note'] = 'only the first %d MiB of the file were read' % (MAX_BYTES >> 20)

    if filt:
        try:
            rx = re.compile(filt, re.I)
        except re.error:
            rx = re.compile(re.escape(filt), re.I)
        found = [x for x in found if rx.search(x[2])]
        res['matching'] = len(found)
    iocs = find_iocs(found)
    if iocs and not filt:
        res['indicators'] = {k: v for k, v in iocs.items() if v}

    if decode:
        rec = xor_recover(blob)
        if rec:
            keys = sorted({k for _o, k, _t in rec})
            res['xorDecoded'], _cut = clip('\n'.join('%08x  key 0x%02x  %s' % (o + base_off, k, t) for o, k, t in rec), int(budget * 0.45), None)
            res['xorKeys'] = ', '.join('0x%02x' % k for k in keys[:8])
            more = find_iocs([t for _o, _k, t in rec])
            if more:
                res['xorIndicators'] = more
        elif asked_decode:
            res['xorDecoded'] = 'nothing readable under any one-byte XOR key (the strings may use a longer key, RC4/AES, or be built on the stack)'

    # The list itself: unique, and unless asked for everything, the readable
    # ones first — compiler noise and symbol soup fill a binary's string table.
    seen, uniq = set(), []
    for off, kind, s in found:
        if s in seen:
            continue
        seen.add(s)
        uniq.append((off, kind, s))
    if every or filt:
        chosen = uniq[:max_strings]
    else:
        # Readable strings only: a binary's string table is mostly instruction
        # bytes that happen to be printable, and symbol soup.
        rated = [(x, _quality(x[2]) + (0.5 if NOTABLE_RE.search(x[2]) else 0) + (0.15 if x[1] == 'w' else 0)) for x in uniq]
        good = [x for x, q in rated if q >= 0.5]
        if len(good) > max_strings:
            top = sorted(rated, key=lambda xq: -xq[1])[:max_strings]
            good = sorted(x for x, _q in top)
        chosen = good
        if len(chosen) < len(uniq):
            res['selection'] = '%d readable strings of %d unique (all=true lists every string in file order; filter="text" searches all of them)' % (len(chosen), len(uniq))
    show_off = flag(params, 'offsets', default=True)
    lines = []
    for off, kind, s in chosen:
        s = s if len(s) <= 400 else s[:400] + '…'
        lines.append(('%08x %s %s' % (off + base_off, kind, s)) if show_off else s)
    body = '\n'.join(lines)
    full_path = os.path.join(core.out_dir_for(path), 'strings.txt') if path else None
    if full_path and len(body) > budget:
        every_line = '\n'.join('%08x %s %s' % (o + base_off, k, s) for o, k, s in uniq)
        try:
            open(full_path, 'w').write(every_line)
        except OSError:
            full_path = None
    import json as _json
    spent = len(_json.dumps({k: v for k, v in res.items() if k != 'success'}, default=str))
    shown, cut = clip(body, max(1500, budget - spent - 400), None)
    res['strings'] = shown
    if cut:
        res['truncated'] = cut + (' Every string is in %s — grep_code it.' % full_path if full_path else '')
    if show_off:
        res['columns'] = 'file offset (hex), a = ASCII / w = UTF-16, text'
    # Strings built on the stack or decoded by the program's own routines:
    # found by emulating those routines (FLOSS). Only when decoding was asked
    # for, since it takes from seconds to minutes.
    if path and asked_decode and decode and not filt:
        try:
            from . import flare
            fl = flare.floss_strings(path, timeout=int(number(params, 'timeout', 'timeoutSeconds', default=240, lo=30, hi=1200)))
            if fl:
                if fl.get('note'):
                    res['decodingNote'] = fl['note']
                for key, label in (('decoded', 'decodedByItsOwnRoutines'), ('stack', 'builtOnTheStack'), ('tight', 'builtInLoops')):
                    vals = [v for v in (fl.get(key) or []) if _quality(v) >= 0.35 or NOTABLE_RE.search(v)]
                    if vals:
                        res[label] = vals[:150]
                extra = find_iocs((fl.get('decoded') or []) + (fl.get('stack') or []) + (fl.get('tight') or []))
                if extra:
                    res['indicatorsInDecodedStrings'] = extra
                if any(fl.get(k) for k in ('decoded', 'stack', 'tight')):
                    res['decodingNote'] = ('These strings are not in the file as text: the program builds or decrypts them when it runs, and they were recovered by emulating those routines. '
                                           'They are usually the configuration.')
        except Exception:  # noqa: BLE001
            pass
    if res.get('xorKeys'):
        res['xorNote'] = 'Strings hidden with a one-byte XOR were found and decoded (xorDecoded). They are what the author did not want read: treat them as the configuration.'
    return res


# ---------------------------------------------------------------------------
# hex_dump
# ---------------------------------------------------------------------------

def _va_to_offset(path, va):
    """(file_offset, where) for a virtual address, or (None, reason)."""
    try:
        import lief
        lief.logging.disable()
        b = lief.parse(path)
        if b is None:
            return None, 'the file is not an executable, so it has no memory addresses'
        fmt = b.format
        if fmt == lief.Binary.FORMATS.PE:
            base = b.optional_header.imagebase
            rva = va - base if va >= base else va
            for s in b.sections:
                if s.virtual_address <= rva < s.virtual_address + max(s.virtual_size, s.sizeof_raw_data):
                    delta = rva - s.virtual_address
                    if delta >= s.sizeof_raw_data:
                        return None, 'address %#x is in section %s but past its data on disk (it only exists in memory, filled at run time)' % (va, s.name)
                    return s.pointerto_raw_data + delta, 'section %s' % s.name
        elif fmt == lief.Binary.FORMATS.ELF:
            for seg in b.segments:
                if seg.type == lief.ELF.Segment.TYPE.LOAD and seg.virtual_address <= va < seg.virtual_address + seg.virtual_size:
                    delta = va - seg.virtual_address
                    if delta >= seg.physical_size:
                        return None, 'address %#x is in zero-initialised memory (.bss): nothing is stored for it in the file' % va
                    name = ''
                    for s in b.sections:
                        if s.virtual_address and s.virtual_address <= va < s.virtual_address + s.size:
                            name = s.name
                            break
                    return seg.file_offset + delta, ('section %s' % name) if name else 'a loadable segment'
        else:
            try:
                return int(b.virtual_address_to_offset(va)), 'mapped'
            except Exception:  # noqa: BLE001
                pass
        return None, 'address %#x is not inside any part of this file that is loaded into memory' % va
    except ImportError:
        return None, 'LIEF is not available'
    except Exception as e:  # noqa: BLE001
        return None, 'could not map the address: %s' % e


def _dump(buf, base, width):
    lines = []
    for i in range(0, len(buf), width):
        chunk = buf[i:i + width]
        hx = ' '.join('%02x' % b for b in chunk)
        if width == 16:
            hx = hx[:23] + ' ' + hx[23:]
        asc = ''.join(chr(b) if 32 <= b < 127 else '.' for b in chunk)
        lines.append('%08x  %-*s  |%s|' % (base + i, width * 3 - 1 + (1 if width == 16 else 0), hx, asc))
    return '\n'.join(lines)


@core.guarded
def hex_dump(params):
    width = number(params, 'width', 'cols', 'columns', default=16, lo=4, hi=64)
    length = number(params, 'length', 'count', 'size', 'bytes', 'n', 'limit', default=None, lo=1, hi=65536)
    # `from` used to be this tool's "source format" argument and is also what
    # models pass for a start position; the runner may have rewritten a format
    # word into a workspace path.
    legacy = params.get('from')
    if isinstance(legacy, str) and legacy.startswith(core.WORKSPACE + '/') and not os.path.exists(legacy):
        legacy = legacy[len(core.WORKSPACE) + 1:]
    raw_path = pick(params, 'path', 'filePath', 'file')
    data_arg = params.get('data')
    if not raw_path and isinstance(data_arg, str) and text(data_arg):
        cand = text(data_arg)
        if os.path.isfile(cand if os.path.isabs(cand) else os.path.join(core.WORKSPACE, cand)):
            raw_path = cand
    if not raw_path and isinstance(legacy, str) and text(legacy) and core.to_int(legacy) is None and text(legacy).lower() not in ('hex', 'base64', 'b64', 'text', 'auto', 'utf8', 'utf-8', 'ascii', 'raw'):
        cand = text(legacy)
        if os.path.isfile(cand if os.path.isabs(cand) else os.path.join(core.WORKSPACE, cand)):
            raw_path = cand

    if not raw_path:
        fmt = pick(params, 'format', 'input_format')
        if not fmt and isinstance(legacy, str) and text(legacy) and text(legacy).lower() in ('hex', 'base64', 'b64', 'text', 'auto'):
            fmt = text(legacy)
        blob, source, _p, _c = load({'data': data_arg, 'format': fmt or 'auto'})
        off = max(0, to_address(params.get('offset')) or 0)
        take = blob[off:off + (length or 4096)]
        res = {'success': True, 'source': source, 'size': len(blob), 'offset': off, 'length': len(take), 'hex_dump': _dump(take, off, width)}
        if off + len(take) < len(blob):
            res['next_offset'] = off + len(take)
        return res

    path = core.locate({'path': raw_path})
    size = os.path.getsize(path)
    addr = to_address(params.get('address') or params.get('addr') or params.get('vaddr') or params.get('va'))
    off = to_address(params.get('offset') if params.get('offset') is not None else params.get('start') if params.get('start') is not None else params.get('skip'))
    if off is None and legacy is not None and core.to_int(legacy) is not None:
        off = core.to_int(legacy)
    end = to_address(params.get('end') if params.get('end') is not None else params.get('to') if core.to_int(params.get('to')) is not None else None)
    note = None
    where = None
    if addr is not None:
        off, where = _va_to_offset(path, addr)
        if off is None and 0 <= addr < size:
            # Not a memory address of this file, but a valid position in it:
            # a file offset (extract_strings prints those) passed as address.
            off, note, addr, where = addr, '%#x is not a memory address of this file, so it was read as a file offset (extract_strings and binary_info report file offsets)' % addr, None, None
        elif off is None:
            raise ToolError(where, hint='hex_dump(path, offset=N) reads by position in the file; decompile / disassemble show code at an address.')
    elif off is not None and off >= size and size:
        # A position past the end of the file is almost always a memory
        # address read out of a disassembly.
        mapped, why = _va_to_offset(path, off)
        if mapped is None:
            raise ToolError('offset %d (%#x) is past the end of the file (%d bytes), and as a memory address: %s' % (off, off, size, why),
                            hint='Offsets count bytes from the start of the file. For a memory address shown by disassemble/decompile, pass address=0x….')
        addr, where = off, why
        off = mapped
        note = '%#x is past the end of the file, so it was read as a memory address (%s) → file offset %#x' % (addr, where, off)
    if off is None:
        off = 0
    if off < 0:
        off = max(0, size + off)
    if length is None:
        length = (end - off) if end is not None and end > off else 512
    length = max(1, min(length, 65536, max(0, size - off)))
    with open(path, 'rb') as f:
        f.seek(off)
        buf = f.read(length)
    # With an address, the left column shows addresses (what the listing uses).
    base = addr if addr is not None else off
    res = {'success': True, 'file': path, 'file_size': size, 'offset': off, 'length': len(buf), 'hex_dump': _dump(buf, base, width)}
    if addr is not None:
        res['address'] = hex(addr)
        res['leftColumn'] = 'memory addresses (%s); file offset of the first byte is %#x' % (where, off)
    if note:
        res['note'] = note
    if off + len(buf) < size:
        res['next_offset'] = off + len(buf)
        if addr is not None:
            res['next_address'] = hex(addr + len(buf))
    return res
