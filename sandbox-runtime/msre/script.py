"""deobfuscate_script: readable text out of an obfuscated script.

Works on JavaScript, PowerShell, VBScript / VBA, batch, Python, shell, HTML/HTA
and anything else that is text. Two things are done, and the sample itself is
never run:

  * encoding layers are peeled by rule: base64 (also UTF-16, gzip, deflate),
    hex, character codes, string joins and reversals, PowerShell -enc and
    format strings, batch carets and variables. Decoded text is searched
    again, so a payload wrapped several times comes out at the end; decoded
    binaries (a program, an archive) are saved as files.
  * for JavaScript, the string-decoder function alone is run in an empty
    interpreter and every call to it is replaced by its string (jsdeob.js).

The result is the readable script as a file, the recovered strings, the
indicators in them, and the lines that show what the script does.
"""
import base64
import binascii
import gzip
import json
import os
import re
import struct
import subprocess
import zlib

from . import core, strings as S
from .core import ToolError, clip, number

MAX_TEXT = 16 << 20
HERE = os.path.dirname(os.path.abspath(__file__))

BEHAVIOUR = (
    ('downloads', r'DownloadString|DownloadFile|DownloadData|Invoke-WebRequest|\biwr\b|Invoke-RestMethod|Net\.WebClient|Start-BitsTransfer|bitsadmin|certutil\s+-urlcache|XMLHTTP|WinHttpRequest|URLDownloadToFile|\bcurl\b|\bwget\b|\bfetch\(|https?\.get|axios|urllib|requests\.(?:get|post)'),
    ('runs code', r'Invoke-Expression|\bIEX\b|\beval\(|new Function|\bexec\(|execSync|execFile|spawn\(|child_process|WScript\.Shell|Shell\.Application|\.Run\(|ShellExecute|Start-Process|CreateObject|os\.system|subprocess|cmd(?:\.exe)?\s*/c|powershell|mshta|rundll32|regsvr32|wscript|cscript|Reflection\.Assembly|\]::Load\('),
    ('persistence', r'CurrentVersion\\Run|\\Startup\b|Start Menu|schtasks|New-ScheduledTask|Register-ScheduledTask|sc(?:\.exe)?\s+create|New-Service|crontab|\.bashrc|LaunchAgents|systemctl\s+enable|reg(?:\.exe)?\s+add|New-ItemProperty|CreateShortcut'),
    ('encryption / decoding', r'aes-?\d{3}|createDecipher|createCipher|pbkdf2|FromBase64String|CryptoStream|RijndaelManaged|AesManaged|brotliDecompress|GZipStream|DeflateStream|inflate|gunzip|zlib\.|Fernet|\bRC4\b|\bXOR\b|-bxor'),
    ('collects data', r'Login Data|Local State|cookies?\b|wallet|keystroke|clipboard|screenshot|discord|telegram|token|password|credential|Get-Clipboard|browser|\.ssh\b|id_rsa|keychain'),
    ('hides / evades', r'-WindowStyle\s+Hidden|-w\s+hidden|-NoProfile|-ExecutionPolicy\s+Bypass|-nop\b|Add-MpPreference|Set-MpPreference|DisableRealtimeMonitoring|amsi|VirtualBox|VMware|sandbox|IsDebuggerPresent|windowsHide|attrib\s+\+h|netsh\s+advfirewall|wevtutil\s+cl|vssadmin'),
    ('sends data out', r'webhook|api\.telegram\.org|discord(?:app)?\.com/api|UploadString|UploadFile|UploadData|\.post\(|sendMessage|smtp|ftp://|WebSocket|socket\.connect|net\.connect'),
)
MAGIC = (
    (b'MZ', 'Windows program (PE)', 'exe'), (b'\x7fELF', 'Linux program (ELF)', 'elf'), (b'PK\x03\x04', 'ZIP archive', 'zip'),
    (b'\x1f\x8b', 'gzip data', 'gz'), (b'7z\xbc\xaf', '7-Zip archive', '7z'), (b'Rar!', 'RAR archive', 'rar'), (b'%PDF', 'PDF', 'pdf'),
    (b'\xd0\xcf\x11\xe0', 'OLE document', 'ole'), (b'\xca\xfe\xba\xbe', 'Java class', 'class'), (b'MSCF', 'cabinet', 'cab'),
    (b'\x4c\x00\x00\x00\x01\x14\x02', 'Windows shortcut', 'lnk'),
)
B64_RE = re.compile(r'(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/]{24,}={0,2}(?![A-Za-z0-9+/=])')
B64URL_RE = re.compile(r'(?<![A-Za-z0-9_=-])[A-Za-z0-9_-]{40,}={0,2}(?![A-Za-z0-9_=-])')
HEX_RE = re.compile(r'(?<![0-9A-Fa-f])(?:[0-9A-Fa-f]{2}){20,}(?![0-9A-Fa-f])')


def language(path, text):
    ext = os.path.splitext(path)[1].lower()
    by_ext = {'.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jse': 'javascript', '.jsx': 'javascript', '.ts': 'javascript',
              '.ps1': 'powershell', '.psm1': 'powershell', '.psd1': 'powershell', '.vbs': 'vbscript', '.vbe': 'vbscript', '.vba': 'vbscript',
              '.bas': 'vbscript', '.cls': 'vbscript', '.wsf': 'wsf', '.hta': 'html', '.html': 'html', '.htm': 'html', '.svg': 'html',
              '.bat': 'batch', '.cmd': 'batch', '.py': 'python', '.pyw': 'python', '.sh': 'shell', '.bash': 'shell', '.php': 'php',
              '.pl': 'perl', '.rb': 'ruby', '.lua': 'lua', '.au3': 'autoit', '.sct': 'wsf', '.xsl': 'wsf'}
    if ext in by_ext:
        return by_ext[ext]
    head = text[:6000]
    if re.search(r'^\s*(?:@echo\s+off|setlocal|rem\s|::)', head, re.I | re.M) or re.search(r'%~dp0|%[A-Za-z_]+:~', head):
        return 'batch'
    if re.search(r'\$[A-Za-z_]\w*\s*=|\bparam\s*\(|\[(?:System\.)?Convert\]|-join\b|\bIEX\b|Invoke-\w+|New-Object\b', head, re.I):
        return 'powershell'
    if re.search(r'^\s*(?:Dim|Set|Sub|Function|On Error Resume Next|Option Explicit)\b|CreateObject\(|WScript\.', head, re.I | re.M):
        return 'vbscript'
    if re.search(r'<(?:html|script|hta:application|svg|job|scriptlet)\b', head, re.I):
        return 'html'
    if re.search(r'^\s*(?:import\s+\w+|from\s+\w+\s+import|def\s+\w+\(|exec\(|print\()', head, re.M) and 'function' not in head[:400]:
        return 'python'
    if re.search(r'\b(?:function\b|var\s|const\s|let\s|=>|require\(|document\.|window\.)', head):
        return 'javascript'
    if head.startswith('#!') and re.search(r'\b(?:ba|z|da)?sh\b', head[:80]):
        return 'shell'
    return 'text'


PROTECTORS = (
    (re.compile(r'__pyarmor__|pyarmor_runtime|from pytransform import|__armor_enter__'), 'PyArmor (the code is encrypted and only its own runtime library can run it: the source cannot be recovered statically; report the protector, the runtime file beside it and what the loader stub shows)'),
    (re.compile(r'pyc_wrapper|_pyprotect|pyprotect\.'), 'PyProtect'),
    (re.compile(r'from sourcedefender|___sourcedefender'), 'SourceDefender'),
    (re.compile(r'\bgetattr\(__import__\(.{0,40}\),\s*.{0,60}\)\(.*\bexec\b|Hyperion|__obfuscator__'), 'a Python obfuscator that rebuilds names at run time'),
)


def obfuscation_score(text):
    """Rough signs that a script hides its strings; used to say so and to rank."""
    n = max(len(text), 1)
    lines = text.count('\n') + 1
    signs = []
    for rx, label in PROTECTORS:
        if rx.search(text[:400000]):
            signs.append('protected with ' + label)
    if n / lines > 800 and n > 4000:
        signs.append('very long lines (%d chars a line on average)' % (n // lines))
    hexnames = len(re.findall(r'\b_0x[0-9a-f]{3,}\b', text))
    if hexnames > 20:
        signs.append('%d _0x… names (obfuscator.io style)' % hexnames)
    b64 = sum(len(m) for m in B64_RE.findall(text) if len(m) >= 60)
    if b64 > 400 and b64 / n > 0.08:
        signs.append('%d%% of the file is base64' % round(100 * b64 / n))
    blocks = [m for m in B64_RE.findall(text) if len(m) >= 80 and not re.fullmatch(r'[A-Za-z]+|[0-9a-fA-F]+', m)]
    if blocks and not any('base64' in x for x in signs):
        signs.append('%d base64 block%s' % (len(blocks), '' if len(blocks) == 1 else 's'))
    codes = len(re.findall(r'(?:\[char\]\s*\(?\d+|\bChrW?\(\s*\d+|fromCharCode\(|\\x[0-9a-fA-F]{2}|\\u00[0-9a-fA-F]{2})', text))
    if codes > 30:
        signs.append('%d character codes' % codes)
    numarr = len(re.findall(r'\[(?:\s*\d{1,3}\s*,){12,}', text))
    if numarr > 3:
        signs.append('%d arrays of byte values' % numarr)
    if re.search(r'\b(?:eval|IEX|Invoke-Expression|Execute(?:Global)?|exec)\s*\(?\s*[\w$.\[\]]+\s*\(', text) and (b64 or codes > 5):
        signs.append('decodes text and runs it')
    carets = text.count('^')
    if carets > 40 and carets / n > 0.02:
        signs.append('batch carets between letters')
    return signs


def _printable(b):
    if not b:
        return 0.0
    return sum(1 for c in b if 32 <= c < 127 or c in (9, 10, 13)) / len(b)


def _as_text(raw):
    """Decoded bytes as text when they are text: UTF-8, UTF-16LE, or None."""
    if len(raw) >= 8 and raw[1::2].count(0) > len(raw) // 2 * 0.8:
        try:
            t = raw.decode('utf-16-le')
            if _printable(t.encode('latin1', 'replace')) > 0.9:
                return t
        except UnicodeDecodeError:
            pass
    if raw[:3] == b'\xef\xbb\xbf':
        raw = raw[3:]
    if raw[:2] in (b'\xff\xfe', b'\xfe\xff'):
        try:
            return raw.decode('utf-16')
        except UnicodeDecodeError:
            return None
    if _printable(raw) > 0.93:
        return raw.decode('utf-8', 'replace')
    return None


def _inflate(raw):
    if raw[:2] == b'\x1f\x8b':
        try:
            return gzip.decompress(raw), 'gzip'
        except (OSError, EOFError, zlib.error):
            return None, None
    for wbits, name in ((-15, 'deflate'), (15, 'zlib')):
        try:
            out = zlib.decompressobj(wbits).decompress(raw, 64 << 20)
            if len(out) >= 16 and (name == 'zlib' or _printable(out[:2000]) > 0.85 or any(out.startswith(m[0]) for m in MAGIC)):
                return out, name
        except zlib.error:
            continue
    return None, None


class Peeler:
    def __init__(self, out_dir, max_layers=400):
        self.out_dir = out_dir
        self.layers = []
        self.payloads = []
        self.decoded = []
        self.max_layers = max_layers
        self._seen = set()

    def _note(self, how, original_len, result, depth):
        if len(self.layers) < self.max_layers:
            self.layers.append({'how': how, 'encodedChars': original_len, 'depth': depth, 'result': result})

    def _binary(self, raw, how, depth, original_len):
        for magic, label, ext in MAGIC:
            if raw.startswith(magic):
                if ext == 'gz':
                    return None
                os.makedirs(self.out_dir, exist_ok=True)
                name = 'payload-%d.%s' % (len(self.payloads) + 1, ext)
                p = os.path.join(self.out_dir, name)
                with open(p, 'wb') as f:
                    f.write(raw)
                import hashlib
                self.payloads.append({'file': p, 'type': label, 'size': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(), 'foundBy': how})
                self._note(how, original_len, 'a %s, %d bytes, saved to %s' % (label, len(raw), p), depth)
                return '<%s saved to %s>' % (label, p)
        return None

    def _marshal(self, raw, how, depth, original_len):
        """A marshalled Python code object (exec(marshal.loads(...))): decompiled
        when a decompiler reads it, else its names and strings."""
        if len(raw) < 24 or raw[0] not in (0xe3, 0x63):
            return None
        from . import managed
        os.makedirs(self.out_dir, exist_ok=True)
        n = len(self.payloads) + 1
        best = None
        order = ['3.12', '3.11', '3.13', '3.10', '3.9', '3.8', '3.14', '3.7', '3.6']
        for magic, ver in sorted(core.PYC_MAGIC.items(), key=lambda kv: order.index(kv[1]) if kv[1] in order else 99):
            if ver.startswith('2'):
                continue
            p = os.path.join(self.out_dir, 'marshalled-%d-py%s.pyc' % (n, ver))
            with open(p, 'wb') as f:
                f.write(struct.pack('<H', magic) + b'\r\n' + b'\0' * 12 + raw)
            try:
                src, complete, consts = managed.pyc_source(p, timeout=40)
            except Exception:  # noqa: BLE001
                src, complete, consts = '', False, None
            if complete and len(src.strip()) > 20 and not re.search(r'Unsupported|Bad MAGIC|Error decompyling', src):
                best = (p, ver, src)
                break
            try:
                os.unlink(p)
            except OSError:
                pass
        import hashlib
        if best:
            p, ver, src = best
            sp = p[:-4] + '.py'
            with open(sp, 'w', encoding='utf-8') as f:
                f.write(src)
            self.payloads.append({'file': sp, 'type': 'Python %s code that was marshalled, decompiled' % ver, 'size': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(), 'foundBy': how})
            inner = self.peel(src, depth + 1) if depth < 80 else src
            self._note(how + ' + marshal', original_len, 'Python %s code, decompiled to %s' % (ver, sp), depth)
            self.decoded.append(inner if len(inner) <= 6000 else inner[:6000] + ' …')
            return '\n# ---- marshalled code, decompiled ----\n' + inner + '\n# ---- end ----\n'
        p = os.path.join(self.out_dir, 'marshalled-%d.bin' % n)
        with open(p, 'wb') as f:
            f.write(raw)
        texts = sorted(set(m.decode('latin1') for m in re.findall(rb'[\x20-\x7e]{5,}', raw)), key=len, reverse=True)[:80]
        # Loaded (not run) by this interpreter when the version matches: every name and constant, in order.
        try:
            probe = ("import marshal,sys,json\nc=marshal.loads(open(sys.argv[1],'rb').read())\nout=[]\n"
                     "def w(c):\n    out.extend(str(x) for x in c.co_names)\n    for k in c.co_consts:\n        (w(k) if hasattr(k,'co_code') else out.append(repr(k)) if isinstance(k,(str,bytes,int,float,tuple)) else None)\n"
                     "w(c)\nprint(json.dumps(out[:400]))")
            r = subprocess.run(['python3', '-I', '-c', probe, p], capture_output=True, text=True, timeout=20)
            got = json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip().startswith('[') else None
            if got:
                texts = [g for g in got if len(g) >= 3][:200]
        except Exception:  # noqa: BLE001
            pass
        self.payloads.append({'file': p, 'type': 'marshalled Python code (no decompiler read it; its strings are listed)', 'size': len(raw),
                              'sha256': hashlib.sha256(raw).hexdigest(), 'foundBy': how})
        self._note(how + ' + marshal', original_len, 'marshalled Python code object, %d bytes; strings: %s' % (len(raw), ' | '.join(texts[:12])[:300]), depth)
        self.decoded.extend(texts)
        return '<marshalled Python code saved to %s; strings in it: %s>' % (p, ' | '.join(texts[:40]))

    def decode_blob(self, raw, how, depth, original_len):
        """bytes -> replacement text (decoded deeper) or None when it is not meaningful."""
        inflated, kind = _inflate(raw)
        if inflated is not None:
            raw, how = inflated, how + ' + ' + kind
        saved = self._binary(raw, how, depth, original_len)
        if saved:
            return saved
        code = self._marshal(raw, how, depth, original_len)
        if code:
            return code
        t = _as_text(raw)
        if t is None or len(t.strip()) < 6:
            return None
        if not re.search(r'[A-Za-z]{3}', t):
            return None
        inner = self.peel(t, depth + 1) if depth < 80 else t
        if len(inner) >= 8 and inner not in self._seen:
            self._seen.add(inner)
            self.decoded.append(inner if len(inner) <= 4000 else inner[:4000] + ' …')
        self._note(how, original_len, inner[:300] + (' …' if len(inner) > 300 else ''), depth)
        return inner

    def _b64(self, token, depth, how='base64', urlsafe=False):
        if len(token) % 4 == 1:
            return None
        if re.fullmatch(r'[A-Za-z]+', token) or re.fullmatch(r'[0-9a-fA-F]+', token):
            return None                       # a word or hex, not base64
        try:
            pad = token + '=' * (-len(token) % 4)
            raw = base64.urlsafe_b64decode(pad) if urlsafe else base64.b64decode(pad, validate=True)
        except (binascii.Error, ValueError):
            return None
        return self.decode_blob(raw, how, depth, len(token))

    def peel(self, text, depth=0):
        if depth > 80 or len(self.layers) >= self.max_layers:
            return text

        def q(s):
            return json.dumps(s, ensure_ascii=False)

        # PowerShell -EncodedCommand <base64 of UTF-16>
        def enc_cmd(m):
            r = self._b64(m.group(2), depth, 'PowerShell -EncodedCommand (base64, UTF-16)')
            return m.group(0) if r is None else '%s<# decoded: #> %s' % (m.group(1), r)
        text = re.sub(r'(-e(?:nc(?:odedcommand)?|c)?\s+)["\']?([A-Za-z0-9+/]{16,}={0,2})["\']?', enc_cmd, text, flags=re.I)

        # character codes: [char]65+[char]66, Chr(65)&Chr(66), String.fromCharCode(65,66), chr(65)+chr(66)
        def chars(m):
            nums = [int(x, 16) if x.lower().startswith('0x') else int(x) for x in re.findall(r'0x[0-9a-fA-F]+|\d+', m.group(0))]
            if len(nums) < 3 or any(n > 0x10ffff or n == 0 for n in nums):
                return m.group(0)
            s = ''.join(chr(n) for n in nums)
            self._note('character codes', len(m.group(0)), s[:200], depth)
            whole = m.group(0)
            return q(s) + whole[len(whole.rstrip()):]
        text = re.sub(r'(?:\[char\]\s*\(?\s*(?:0x[0-9a-fA-F]+|\d+)\s*\)?\s*\+?\s*){3,}', chars, text, flags=re.I)
        text = re.sub(r'(?:ChrW?\$?\(\s*(?:&H[0-9a-fA-F]+|\d+)\s*\)\s*[&+]?\s*){3,}',
                      lambda m: chars(re.match(r'.*', re.sub(r'&H', '0x', re.sub(r'ChrW?\$?', '', m.group(0))), re.S)), text, flags=re.I)
        text = re.sub(r'String\.fromCharCode\(\s*(?:(?:0x[0-9a-fA-F]+|\d+)\s*,?\s*){3,}\)', chars, text)
        text = re.sub(r'(?:\bchr\(\s*(?:0x[0-9a-fA-F]+|\d+)\s*\)\s*\+?\s*){3,}', chars, text)
        text = re.sub(r'\(\s*(?:(?:0x[0-9a-fA-F]+|\d+)\s*,\s*){5,}(?:0x[0-9a-fA-F]+|\d+)\s*\)\s*\|\s*(?:%|foreach(?:-object)?)\s*\{\s*\[char\]\s*\$_\s*\}', chars, text, flags=re.I)

        # \x41\x42 and \u0041 escapes inside a string
        def escapes(m):
            try:
                s = re.sub(r'\\x([0-9a-fA-F]{2})|\\u([0-9a-fA-F]{4})', lambda e: chr(int(e.group(1) or e.group(2), 16)), m.group(0))
            except ValueError:
                return m.group(0)
            return s if _printable(s.encode('latin1', 'replace')) > 0.9 else m.group(0)
        text = re.sub(r'(?:\\x[0-9a-fA-F]{2}|\\u00[0-9a-fA-F]{2}){4,}', escapes, text)

        # PowerShell back-ticks inside words, batch carets between letters
        text = re.sub(r'(?<=[A-Za-z])`(?=[A-Za-z])', '', text)
        if text.count('^') > 20:
            text = re.sub(r'\^(?=[A-Za-z0-9 "\'%&|<>()=/\\.:-])', '', text)

        # batch: set name=value ... %name%
        sets = dict((k.lower(), v) for k, v in re.findall(r'(?im)^\s*set\s+"?([A-Za-z_][\w]{0,40})=([^\r\n"&|]{1,400})"?\s*$', text))
        if len(sets) >= 3:
            for _ in range(4):
                new = re.sub(r'%([A-Za-z_]\w{0,40})%', lambda m: sets.get(m.group(1).lower(), m.group(0)), text)
                new = re.sub(r'!([A-Za-z_]\w{0,40})!', lambda m: sets.get(m.group(1).lower(), m.group(0)), new)
                if new == text:
                    break
                text = new

        # joined strings: "a"+"b", 'a'+'b', "a" & "b"
        for _ in range(8):
            new = re.sub(r'"((?:[^"\\\r\n]|\\.){0,400})"\s*[+&]\s*"((?:[^"\\\r\n]|\\.){0,400})"', lambda m: '"%s%s"' % (m.group(1), m.group(2)), text)
            new = re.sub(r"'((?:[^'\\\r\n]){0,400})'\s*\+\s*'((?:[^'\\\r\n]){0,400})'", lambda m: "'%s%s'" % (m.group(1), m.group(2)), new)
            if new == text:
                break
            text = new

        # PowerShell format strings: ("{1}{0}" -f 'b','a')
        def fmt(m):
            parts = re.findall(r"'((?:[^']|'')*)'|\"((?:[^\"`]|`.)*)\"", m.group(2))
            vals = [a or b for a, b in parts]
            try:
                s = re.sub(r'\{(\d+)\}', lambda x: vals[int(x.group(1))], m.group(1))
            except IndexError:
                return m.group(0)
            self._note('PowerShell format string', len(m.group(0)), s[:200], depth)
            return q(s)
        text = re.sub(r'\(?\s*["\']((?:\{\d+\}){2,})["\']\s*-f\s*((?:\s*(?:\'(?:[^\']|\'\')*\'|"(?:[^"`]|`.)*")\s*,?){2,})\)?', fmt, text, flags=re.I)

        # reversed strings
        def rev(m):
            s = (m.group(1) or m.group(2) or '')[::-1]
            self._note('reversed string', len(m.group(0)), s[:200], depth)
            return q(s)
        text = re.sub(r'StrReverse\(\s*"([^"\r\n]{4,})"\s*\)', rev, text, flags=re.I)
        text = re.sub(r'["\']([^"\'\r\n]{6,})["\']\s*\.split\(\s*["\']{2}\s*\)\s*\.reverse\(\)\s*\.join\(\s*["\']{2}\s*\)', rev, text)
        text = re.sub(r'["\']([^"\'\r\n]{6,})["\']\s*\[\s*::\s*-1\s*\]', rev, text)

        # Python packers: a literal that is base64 written backwards (…[::-1]),
        # usually zlib inside, many layers deep.
        def rev_b64(m):
            tok = m.group(2)
            try:
                raw = base64.b64decode(tok[::-1] + '=' * (-len(tok) % 4))
            except (binascii.Error, ValueError):
                return m.group(0)
            r = self.decode_blob(raw, 'base64 written backwards', depth, len(tok))
            return m.group(0) if r is None else (q(r) if len(r) < 6000 else r)
        if '[::-1]' in text or re.search(r'''b?['"]={1,2}[A-Za-z0-9+/]{40}''', text):
            text = re.sub(r'''(b?)['"](={0,2}[A-Za-z0-9+/]{40,})['"]''', rev_b64, text)

        def rot13(m):
            import codecs
            s = codecs.decode(m.group(1), 'rot13')
            self._note('rot13', len(m.group(0)), s[:200], depth)
            return q(s)
        text = re.sub(r'''codecs\.decode\(\s*['"]([^'"\n]{4,})['"]\s*,\s*['"]rot[-_]?13['"]\s*\)''', rot13, text)

        # quoted base64 / hex, then bare tokens
        def b64(m):
            tok = m.group(0)
            if tok in self._seen:
                return tok
            r = self._b64(tok, depth)
            return tok if r is None else ('%s /* <- decoded base64 */' % q(r) if len(r) < 6000 else r)

        def b64url(m):
            tok = m.group(0)
            if '-' not in tok and '_' not in tok:
                return tok
            r = self._b64(tok, depth, 'base64 (URL alphabet)', urlsafe=True)
            return tok if r is None else q(r)

        def hexs(m):
            try:
                raw = bytes.fromhex(m.group(0))
            except ValueError:
                return m.group(0)
            r = self.decode_blob(raw, 'hex', depth, len(m.group(0)))
            return m.group(0) if r is None else q(r)
        text = B64_RE.sub(b64, text)
        text = B64URL_RE.sub(b64url, text)
        text = HEX_RE.sub(hexs, text)
        return text


def behaviour_lines(text, per_group=6):
    out = {}
    lines = text.split('\n')
    for label, pattern in BEHAVIOUR:
        rx = re.compile(pattern, re.I)
        hits = []
        for i, line in enumerate(lines, 1):
            if len(hits) >= per_group:
                break
            m = rx.search(line)
            if m:
                s = line.strip()
                a = max(0, m.start() - 90 - (len(line) - len(line.lstrip())))
                hits.append('line %d: %s' % (i, s[a:a + 220]))
        if hits:
            out[label] = hits
    return out


def _run_js(path, out_json):
    tool = os.path.join(HERE, 'jsdeob.js')
    if not os.path.isfile(tool):
        return {'parsed': False, 'note': 'jsdeob.js is missing from the sandbox image'}
    env = dict(os.environ)
    env.setdefault('NODE_PATH', '/opt/sandbox-node/node_modules')
    try:
        subprocess.run(['node', '--max-old-space-size=1536', tool, path, out_json], env=env, timeout=75, capture_output=True, check=False)
        with open(out_json, encoding='utf-8') as f:
            return json.load(f)
    except (subprocess.TimeoutExpired, OSError, ValueError) as e:
        return {'parsed': False, 'note': 'the JavaScript step did not finish (%s)' % type(e).__name__}
    finally:
        try:
            os.unlink(out_json)
        except OSError:
            pass


def _script_blocks(text):
    """JavaScript / VBScript inside an HTML, HTA, SVG or WSF file."""
    return [(m.group(1) or '', m.group(2)) for m in re.finditer(r'<script\b([^>]*)>(.*?)</script\s*>', text, re.I | re.S) if m.group(2).strip()]


def deobfuscate(path, out_dir=None, text=None):
    """Library entry: returns a dict (no clipping); used by the skill and by triage."""
    if text is None:
        with open(path, 'rb') as f:
            raw = f.read(MAX_TEXT + 1)
        text = _as_text(raw[:MAX_TEXT]) or raw[:MAX_TEXT].decode('latin1')
    out_dir = out_dir or core.out_dir_for(path)
    os.makedirs(out_dir, exist_ok=True)
    lang = language(path, text)
    signs = obfuscation_score(text)
    result = {'language': lang, 'obfuscation': signs}
    work = text
    decoded_strings = []
    js_note = None

    if lang in ('javascript', 'html', 'wsf'):
        blocks = [('', text)] if lang == 'javascript' else [b for b in _script_blocks(text) if not re.search(r'vbscript', b[0], re.I)]
        decoders = []
        for i, (_attrs, code) in enumerate(blocks[:6]):
            if len(code) < 200:
                continue
            tmp_in = os.path.join(out_dir, '.js-in-%d.js' % i)
            with open(tmp_in, 'w', encoding='utf-8') as f:
                f.write(code)
            r = _run_js(tmp_in, os.path.join(out_dir, '.js-out-%d.json' % i))
            try:
                os.unlink(tmp_in)
            except OSError:
                pass
            if r.get('source'):
                work = work.replace(code, r['source']) if lang != 'javascript' else r['source']
                decoders += r.get('decoders', [])
                decoded_strings += r.get('strings', [])
            elif r.get('note') and not js_note:
                js_note = r['note']
        if decoders:
            result['stringDecoders'] = ['%s(): %d of %d calls replaced by their strings' % (d['name'], d['decoded'], d['calls']) for d in decoders]
        elif js_note:
            result['javascriptNote'] = js_note

    peeler = Peeler(os.path.join(out_dir, 'payloads'))
    work = peeler.peel(work)
    decoded_strings += peeler.decoded
    changed = work != text
    result['changed'] = changed
    if changed:
        base = re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(path))
        stem, ext = os.path.splitext(base)
        out_path = os.path.join(out_dir, '%s.deobfuscated%s' % (stem, ext or '.txt'))
        with open(out_path, 'w', encoding='utf-8') as f:
            f.write(work)
        result['readableFile'] = out_path
    if peeler.layers:
        result['layers'] = peeler.layers
    if peeler.payloads:
        result['payloads'] = peeler.payloads
    uniq = []
    seen = set()
    for s in decoded_strings:
        if s not in seen and s.strip():
            seen.add(s)
            uniq.append(s)
    result['_strings'] = uniq
    result['_text'] = work
    return result


@core.guarded
def deobfuscate_script(params):
    path = core.locate(params)
    det = core.detect(path)
    if det['kind'] in ('elf', 'pe', 'dotnet', 'macho', 'jar', 'apk', 'dex', 'java-class', 'pyc', 'zip'):
        raise ToolError('%s is a %s, not a script. Use binary_info(path) to see which tool reads it.' % (os.path.basename(path), det['kind']))
    cap = number(params, 'max_chars', 'maxChars', default=12000, lo=2000, hi=60000)
    r = deobfuscate(path)
    text = r.pop('_text')
    strs = r.pop('_strings')
    out = {'success': True, 'file': path, 'language': r['language']}
    if r.get('obfuscation'):
        out['obfuscation'] = r['obfuscation']
    for k in ('stringDecoders', 'javascriptNote', 'payloads'):
        if r.get(k):
            out[k] = r[k]
    if r.get('layers'):
        top = [x for x in r['layers'] if x['depth'] == 0]
        out['layersPeeled'] = len(r['layers'])
        out['layers'] = ['%s (%d chars) -> %s' % (x['how'], x['encodedChars'], x['result']) for x in (top or r['layers'])[:12]]
    iocs = S.find_iocs(strs + [ln for ln in text.split('\n') if len(ln) < 2000][:60000])
    if iocs:
        out['indicators'] = {k: v[:40] for k, v in iocs.items()}
    beh = behaviour_lines(text)
    if beh:
        out['whatItDoes'] = beh
    if strs:
        listing = '\n'.join(s if len(s) <= 300 else s[:300] + ' …' for s in strs)
        all_path = os.path.join(core.out_dir_for(path), 'recovered-strings.txt')
        with open(all_path, 'w', encoding='utf-8') as f:
            f.write('\n'.join(strs))
        out['recoveredStrings'] = len(strs)
        shown, cut = clip(listing, cap // 2, all_path, 'string list')
        out['strings'] = shown
        out['stringsFile'] = all_path
        if cut:
            out['stringsNote'] = cut
    if r.get('readableFile'):
        out['readableFile'] = r['readableFile']
        out['next'] = ['read_file(filePath="%s") or grep_code on it: it is the script with the hidden strings written out. Report line numbers from that file.' % r['readableFile']]
        if r.get('payloads'):
            out['next'].append('binary_info(path="%s") for the payload that was inside.' % r['payloads'][0]['file'])
    else:
        out['note'] = ('Nothing was hidden by an encoding this tool knows: the file reads as it is. ' if not r.get('obfuscation') else
                       'The file looks obfuscated (%s) but no layer could be removed by rule. Read the decoding routine in it and reproduce that routine in run_python (or run_node for JavaScript, with only the decoder function), never the whole script. ' % '; '.join(r['obfuscation']))
        out['next'] = ['read_file(filePath="%s")' % path]
    return out
