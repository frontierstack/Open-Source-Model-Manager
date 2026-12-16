"""Shared pieces of the reverse-engineering skills: argument cleaning, file
type detection, a radare2 session, and the per-file function index cache.

The skills (disassemble, decompile, binary_info, extract_strings, hex_dump,
unpack_binary, gdb_batch) are thin wrappers in webapp/default-skills.json;
the work happens here so it can be tested as ordinary Python and so the
skills share one implementation of "which file", "which function" and
"how much output".
"""
import hashlib
import json
import os
import re
import select
import struct
import subprocess
import time

VERSION = '2.0'
WORKSPACE = '/workspace'
CACHE_DIR = os.path.join(WORKSPACE, '.cache', 're')
OUT_DIR = os.path.join(WORKSPACE, 'decompiled')
# What one tool result may carry by default. The chat runtime caps results
# (16k chars on engines that re-read the whole prompt every round), so the
# tools stay under it and write anything longer to a file the model can read.
DEFAULT_BUDGET = 14000


class ToolError(Exception):
    def __init__(self, message, **extra):
        super().__init__(message)
        self.extra = extra


def fail(message, **extra):
    out = {'success': False, 'error': message}
    out.update(extra)
    return out


def guarded(fn):
    """Skill entry points never raise: a ToolError becomes its message."""
    def run(params):
        try:
            return fn(dict(params or {}))
        except ToolError as e:
            return fail(str(e), **e.extra)
        except subprocess.TimeoutExpired as e:
            return fail('the analysis tool timed out after %ss — narrow the request (one function, an address, a smaller count)' % int(e.timeout or 0))
        except Exception as e:  # noqa: BLE001 — the model needs a message, not a traceback
            import traceback
            return fail('%s: %s' % (type(e).__name__, e), where=traceback.format_exc()[-500:])
    run.__name__ = fn.__name__
    run.__doc__ = fn.__doc__
    return run


# ---------------------------------------------------------------------------
# Arguments. Models fill optional fields with placeholders ('""', "none",
# "0x0", a format name in the wrong slot); those count as "not given".
# ---------------------------------------------------------------------------

_EMPTY = {'', '""', "''", 'null', 'none', 'undefined', 'n/a', 'na', '-', '?', 'nil', '{}', '[]', 'string'}


def text(v):
    """A cleaned string argument, or None when it carries nothing."""
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return str(int(v)) if float(v).is_integer() else str(v)
    if not isinstance(v, str):
        return None
    t = v.strip()
    if len(t) >= 2 and t[0] == t[-1] and t[0] in '"\'`':
        t = t[1:-1].strip()
    return None if t.lower() in _EMPTY else t


def pick(params, *keys):
    for k in keys:
        t = text(params.get(k))
        if t is not None:
            return t
    return None


def flag(params, *keys, default=False):
    for k in keys:
        v = params.get(k)
        if v is None:
            continue
        if isinstance(v, bool):
            return v
        if isinstance(v, (int, float)):
            return bool(v)
        if isinstance(v, str):
            t = v.strip().lower()
            if t in ('true', 'yes', '1', 'on', 'y'):
                return True
            if t in ('false', 'no', '0', 'off', 'n', ''):
                return False
    return default


def number(params, *keys, default=None, lo=None, hi=None):
    for k in keys:
        v = params.get(k)
        n = to_int(v)
        if n is None:
            continue
        if lo is not None:
            n = max(lo, n)
        if hi is not None:
            n = min(hi, n)
        return n
    return default


def to_int(v):
    """int from 12, '12', '0x1f', '1fh'; None when it is not a number."""
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, int):
        return v
    if isinstance(v, float):
        return int(v)
    t = text(v)
    if t is None:
        return None
    t = t.replace('_', '').replace(',', '')
    try:
        if re.fullmatch(r'-?0[xX][0-9a-fA-F]+', t):
            return int(t, 16)
        if re.fullmatch(r'-?\d+', t):
            return int(t, 10)
        if re.fullmatch(r'[0-9a-fA-F]+[hH]', t):
            return int(t[:-1], 16)
        if re.fullmatch(r'-?\d+\.0*', t):
            return int(float(t))
    except ValueError:
        return None
    return None


def to_address(v):
    """Like to_int, but bare hex ('401000', '8052032') is an address too."""
    n = to_int(v)
    if isinstance(v, str):
        t = text(v) or ''
        # Bare hex counts as an address only with a digit in it: "decade" and
        # "facade" are words (and possible function names), "8052a32" is not.
        if re.fullmatch(r'[0-9a-fA-F]{5,16}', t) and re.search(r'[a-fA-F]', t) and re.search(r'\d', t):
            return int(t, 16)
        m = re.fullmatch(r'(?:fcn|sub|loc|FUN|func|function|LAB|DAT|entry)[._]?(?:0x)?([0-9a-fA-F]{4,16})', t)
        if m:
            return int(m.group(1), 16)
    return n


def listing(v):
    """A list argument that may arrive as a list, a JSON string, or text."""
    if v is None:
        return []
    if isinstance(v, (list, tuple)):
        out = []
        for x in v:
            if isinstance(x, dict):
                x = x.get('name') or x.get('function') or x.get('address') or x.get('symbol')
            t = text(x) if not isinstance(x, (int, float)) or isinstance(x, bool) else hex(int(x))
            if t:
                out.append(t)
        return out
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return [hex(int(v))]
    t = text(v)
    if not t:
        return []
    if t[0] == '[':
        try:
            return listing(json.loads(t))
        except ValueError:
            pass
    return [x.strip() for x in re.split(r'[\n,;]+', t) if text(x)]


# ---------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------

def locate(params, keys=('path', 'filePath', 'file', 'binary', 'input', 'target')):
    raw = pick(params, *keys)
    if not raw:
        raise ToolError('provide `path`: the workspace path of the file to analyse (e.g. /workspace/uploads/sample.exe)')
    p = raw if os.path.isabs(raw) else os.path.join(WORKSPACE, raw)
    if os.path.isdir(p):
        raise ToolError('`path` is a folder, not a file: %s' % p, entries=sorted(os.listdir(p))[:40])
    if not os.path.isfile(p):
        d = os.path.dirname(p)
        near = sorted(os.listdir(d))[:40] if os.path.isdir(d) else []
        raise ToolError('file not found: %s' % p, filesInThatFolder=near,
                        hint='Use the exact path of a file listed above.' if near else 'That folder does not exist; list the workspace first.')
    return p


_sha_memo = {}


def sha256_of(path):
    st = os.stat(path)
    key = (path, st.st_size, st.st_mtime_ns)
    if key not in _sha_memo:
        h = hashlib.sha256()
        with open(path, 'rb') as f:
            for chunk in iter(lambda: f.read(1 << 20), b''):
                h.update(chunk)
        _sha_memo[key] = h.hexdigest()
    return _sha_memo[key]


def out_dir_for(path, sub=''):
    base = re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(path))[:60] or 'file'
    d = os.path.join(OUT_DIR, base, sub) if sub else os.path.join(OUT_DIR, base)
    os.makedirs(d, exist_ok=True)
    return d


def ws_rel(path):
    return path if not path.startswith(WORKSPACE + '/') else path


PYC_MAGIC = {  # low 16 bits of the .pyc magic -> Python version
    62211: '2.7', 3379: '3.6', 3394: '3.7', 3413: '3.8', 3425: '3.9', 3439: '3.10', 3495: '3.11',
    3531: '3.12', 3571: '3.13', 3627: '3.14',
}
PYINSTALLER_COOKIE = b'MEI\x0c\x0b\x0a\x0b\x0e'


def _pe_fields(head, f):
    """Minimal PE header read: (machine, bits, is_dotnet, is_dll) or None."""
    try:
        e_lfanew = struct.unpack_from('<I', head, 0x3c)[0]
        if e_lfanew + 0x108 > len(head):
            f.seek(0)
            head = f.read(e_lfanew + 0x400)
        if head[e_lfanew:e_lfanew + 4] != b'PE\0\0':
            return None
        machine, _nsec = struct.unpack_from('<HH', head, e_lfanew + 4)
        chars = struct.unpack_from('<H', head, e_lfanew + 22)[0]
        opt = e_lfanew + 24
        magic = struct.unpack_from('<H', head, opt)[0]
        bits = 64 if magic == 0x20b else 32
        dd = opt + (112 if bits == 64 else 96)
        ndirs = struct.unpack_from('<I', head, dd - 4)[0]
        clr = (0, 0)
        if ndirs > 14 and dd + 14 * 8 + 8 <= len(head):
            clr = struct.unpack_from('<II', head, dd + 14 * 8)
        return machine, bits, bool(clr[0] and clr[1]), bool(chars & 0x2000)
    except (struct.error, IndexError):
        return None


def detect(path):
    """What kind of file this is, from its bytes (never from its name)."""
    size = os.path.getsize(path)
    with open(path, 'rb') as f:
        head = f.read(4096)
        d = {'kind': 'data', 'size': size}
        if head[:4] == b'\x7fELF' and len(head) >= 20:
            le = head[5] != 2
            mach = struct.unpack_from('<H' if le else '>H', head, 18)[0]
            d.update(kind='elf', bits=64 if head[4] == 2 else 32, endian='little' if le else 'big',
                     arch={3: 'x86', 62: 'x86', 40: 'arm', 183: 'arm64', 8: 'mips', 20: 'ppc', 21: 'ppc',
                           243: 'riscv', 2: 'sparc', 43: 'sparc', 42: 'sh', 4: 'm68k', 93: 'arc', 195: 'arc'}.get(mach, 'machine-%d' % mach))
        elif head[:2] == b'MZ':
            pe = _pe_fields(head, f)
            if pe:
                machine, bits, dotnet, dll = pe
                d.update(kind='dotnet' if dotnet else 'pe', bits=bits, endian='little', dll=dll,
                         arch={0x14c: 'x86', 0x8664: 'x86', 0x1c0: 'arm', 0x1c4: 'arm', 0xaa64: 'arm64'}.get(machine, 'machine-%#x' % machine))
            else:
                d.update(kind='dos')
        elif head[:4] in (b'\xfe\xed\xfa\xce', b'\xfe\xed\xfa\xcf', b'\xce\xfa\xed\xfe', b'\xcf\xfa\xed\xfe'):
            d.update(kind='macho', bits=64 if head[:4] in (b'\xfe\xed\xfa\xcf', b'\xcf\xfa\xed\xfe') else 32)
        elif head[:4] == b'\xca\xfe\xba\xbe' and len(head) >= 8:
            # Java class files and fat Mach-O share the magic; a class file's
            # next field is a version (>= 45), a fat binary's a small arch count.
            n = struct.unpack_from('>I', head, 4)[0]
            d.update(kind='macho', fat=True) if n < 40 else d.update(kind='java-class', classVersion=n & 0xffff)
        elif head[:4] == b'dex\n':
            d.update(kind='dex')
        elif head[:2] == b'PK' and head[2:4] in (b'\x03\x04', b'\x05\x06', b'\x07\x08'):
            d.update(kind='zip')
            try:
                import zipfile
                with zipfile.ZipFile(path) as z:
                    names = z.namelist()
                low = [n.lower() for n in names[:20000]]
                if 'androidmanifest.xml' in low and any(n.endswith('.dex') for n in low):
                    d.update(kind='apk')
                elif any(n.endswith('.class') for n in low) or 'meta-inf/manifest.mf' in low:
                    d.update(kind='jar')
                elif any(n.endswith('.dex') for n in low):
                    d.update(kind='apk')
                d['entries'] = len(names)
            except Exception:  # noqa: BLE001 — a broken zip is still a zip
                pass
        elif len(head) >= 16 and head[2:4] == b'\r\n' and struct.unpack_from('<H', head, 0)[0] in PYC_MAGIC:
            d.update(kind='pyc', python=PYC_MAGIC[struct.unpack_from('<H', head, 0)[0]])
        elif head[:2] == b'#!':
            d.update(kind='script', interpreter=head[2:80].split(b'\n')[0].decode('latin1').strip())
        else:
            sample = head[:2048]
            if sample and sum(1 for b in sample if 32 <= b < 127 or b in (9, 10, 13)) / len(sample) > 0.92:
                d.update(kind='text')
        if d['kind'] in ('elf', 'pe', 'dos'):
            # A PyInstaller bundle carries its archive cookie near the end.
            tail = min(size, 1 << 16)
            f.seek(size - tail)
            if PYINSTALLER_COOKIE in f.read(tail) or (size < (512 << 20) and _find_in_file(f, PYINSTALLER_COOKIE, size)):
                d['pyinstaller'] = True
    return d


def _find_in_file(f, needle, size):
    import mmap
    try:
        with mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
            return m.find(needle) >= 0
    except (ValueError, OSError):
        return False


NATIVE = ('elf', 'pe', 'macho')
MANAGED_HINT = {
    'dotnet': 'a .NET assembly',
    'jar': 'a Java archive', 'java-class': 'a Java class file', 'apk': 'an Android package', 'dex': 'Android bytecode',
    'pyc': 'compiled Python bytecode',
}


# ---------------------------------------------------------------------------
# radare2 session: one process per skill call, commands sent over a pipe.
# ---------------------------------------------------------------------------

class R2:
    def __init__(self, path, extra=(), timeout=120):
        env = dict(os.environ)
        if not os.access(env.get('HOME') or '/nonexistent', os.W_OK):
            env['HOME'] = '/tmp'
        env['TERM'] = 'dumb'
        args = ['r2', '-N', '-q0', '-e', 'scr.color=0', '-e', 'scr.interactive=false', '-e', 'scr.utf8=false',
                '-e', 'bin.cache=true', '-e', 'log.level=0']
        for e in extra:
            args += ['-e', e]
        args.append(path)
        self.deadline = time.time() + timeout
        try:
            self.p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env)
        except FileNotFoundError:
            raise ToolError('radare2 is not installed in this sandbox image — rebuild sandbox-runtime')
        self._read()   # the session announces itself with one empty answer

    def _read(self):
        buf = bytearray()
        fd = self.p.stdout.fileno()
        while True:
            left = self.deadline - time.time()
            if left <= 0:
                self.close(kill=True)
                raise ToolError('radare2 ran out of time on this file — ask for one function or address, or pass quick=true')
            r, _, _ = select.select([fd], [], [], min(left, 5))
            if not r:
                if self.p.poll() is not None:
                    break
                continue
            chunk = os.read(fd, 1 << 16)
            if not chunk:
                break
            buf += chunk
            if buf.endswith(b'\x00'):
                del buf[-1:]
                break
        return buf.decode('utf-8', 'replace')

    def cmd(self, c):
        if self.p.poll() is not None:
            raise ToolError('radare2 stopped while analysing this file')
        self.p.stdin.write(c.replace('\n', ' ').encode() + b'\n')
        self.p.stdin.flush()
        return self._read()

    def cmdj(self, c, default=None):
        out = self.cmd(c).strip()
        if not out:
            return default
        try:
            return json.loads(out)
        except ValueError:
            return default

    def close(self, kill=False):
        try:
            if not kill and self.p.poll() is None:
                self.p.stdin.write(b'q!\n')
                self.p.stdin.flush()
                self.p.wait(timeout=2)
        except Exception:  # noqa: BLE001
            pass
        if self.p.poll() is None:
            self.p.kill()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()


def r2_once(path, command, timeout=60):
    """One radare2 command without a session (cheap questions)."""
    with R2(path, timeout=timeout) as r:
        return r.cmd(command)


# ---------------------------------------------------------------------------
# Function index: every function the file is known to hold, found once and
# kept in the workspace so later calls on the same file answer at once.
# ---------------------------------------------------------------------------

INDEX_VERSION = 3
DEEP_MAX_BYTES = 6 << 20          # whole-program discovery only up to this size


def _cache_file(path):
    return os.path.join(CACHE_DIR, sha256_of(path)[:24] + '.json')


def _load_cache(path):
    try:
        with open(_cache_file(path)) as f:
            d = json.load(f)
        if d.get('v') == INDEX_VERSION and d.get('size') == os.path.getsize(path):
            return d
    except (OSError, ValueError):
        pass
    return None


def _save_cache(path, data):
    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        tmp = _cache_file(path) + '.tmp'
        with open(tmp, 'w') as f:
            json.dump(data, f, separators=(',', ':'))
        os.replace(tmp, _cache_file(path))
    except OSError:
        pass                        # a read-only workspace only costs the cache


def clean_name(n):
    """radare2's flag name without its kind prefix (sym.main -> main)."""
    n = str(n or '')
    if n.startswith('sym.imp.'):
        n = n[8:]
    else:
        for pre in ('sym.', 'dbg.', 'obj.', 'reloc.', 'loc.', 'sub.'):
            if n.startswith(pre) and not re.match(r'sub\.[0-9a-f]{4,}$', n):
                n = n[len(pre):]
                break
    # PE imports read "KERNEL32.dll_CreateFileA": keep the function name.
    m = re.match(r'^[A-Za-z0-9_.+-]+\.(?:dll|DLL|exe|drv|sys|ocx)_(.+)$', n)
    return m.group(1) if m else n


def is_import_stub(n):
    """radare2 names for imported functions and the thunks that jump to them."""
    n = str(n or '')
    return n.startswith(('sym.imp.', 'reloc.', 'imp.')) or bool(re.match(r'^(sub\.|sym\.)?[A-Za-z0-9_.+-]+\.(?:dll|DLL|drv|sys|ocx)_', n))


def is_auto_name(n):
    return bool(re.match(r'^(fcn|sub|loc|func|section|segment|entry\d*|case|switch)[._]', str(n))) or str(n).startswith('entry.')


def function_index(path, det=None, deep=None, r2=None, timeout=150):
    """{'functions': [{'addr','size','name','calls':[...]}], 'method', 'baddr',
    'entry', 'lang', 'stripped', 'cached'}.

    `deep` None = decide here (small or stripped files get the discovery pass);
    True = force it; False = symbols only.
    """
    det = det or detect(path)
    size = det.get('size') or os.path.getsize(path)
    want_deep = deep if deep is not None else size <= DEEP_MAX_BYTES
    cached = _load_cache(path)
    if cached and (cached.get('deep') or not want_deep or cached.get('lang') == 'go'):
        cached['cached'] = True
        return cached

    own = r2 is None
    r2 = r2 or R2(path, timeout=timeout)
    try:
        info = (r2.cmdj('ij', {}) or {}).get('bin', {}) or {}
        entries = r2.cmdj('iej', []) or []
        baddr = int(info.get('baddr') or 0)
        entry = next((e.get('vaddr') for e in entries if e.get('vaddr')), None)
        funcs = {}

        def add(addr, name, size=0, src='sym'):
            if not addr or addr <= 0 or addr >= (1 << 63):
                return
            cur = funcs.get(addr)
            name = clean_name(name)
            if cur is None:
                funcs[addr] = {'addr': addr, 'name': name, 'size': int(size or 0), 'src': src}
            else:
                if is_auto_name(cur['name']) and not is_auto_name(name):
                    cur['name'] = name
                    cur['src'] = src
                if size and not cur['size']:
                    cur['size'] = int(size)

        for s in r2.cmdj('isj', []) or []:
            if s.get('type') == 'FUNC' and not s.get('is_imported') and s.get('vaddr') and not str(s.get('name', '')).startswith(('imp.', 'sym.imp.')):
                add(s['vaddr'], s.get('realname') or s.get('name'), s.get('size'), 'sym')

        lang = info.get('lang') or ''
        gofuncs = []
        try:
            from . import gosym
            gofuncs = gosym.functions(path)
        except Exception:  # noqa: BLE001 — not a Go file, or a table this reader does not know
            gofuncs = []
        if gofuncs:
            lang = 'go'
            for a, n, sz in gofuncs:
                add(a, n, sz, 'go')

        named = sum(1 for f in funcs.values() if not is_auto_name(f['name']))
        if gofuncs:
            want_deep = False                  # the Go table already names every function
        method = 'symbols' + ('+go' if gofuncs else '')
        edges = {}
        main_guess = (r2.cmdj('iMj', {}) or {}).get('vaddr')
        if want_deep and det.get('kind') in NATIVE:
            # aa = entry points and symbols, aac = every call target, aap =
            # function preludes. Together they find the functions of a stripped
            # static binary (thousands, where aa alone finds a handful).
            r2.cmd('aa')
            r2.cmd('aac')
            if named < 40:
                r2.cmd('aap')
            by_name = {}
            for f in r2.cmdj('aflj', []) or []:
                a = f.get('addr') if f.get('addr') is not None else f.get('offset')
                nm = str(f.get('name') or '')
                if not a:
                    continue
                if is_import_stub(nm):
                    continue                    # an import stub, not code of this file
                by_name[nm] = a
                add(a, nm, f.get('realsz') or f.get('size'), 'analysis')
            for node in r2.cmdj('agCj', []) or []:
                a = by_name.get(node.get('name'))
                if not a:
                    continue
                outs = []
                for callee in node.get('imports') or []:
                    ca = by_name.get(callee)
                    outs.append(ca if ca else clean_name(callee))
                if outs:
                    edges[str(a)] = outs[:60]
            # Static binaries call the kernel directly: tag each function with
            # the system calls it makes, and name one-syscall wrappers after
            # theirs, so "who opens a socket" still has an answer.
            addrs = sorted(funcs)
            import bisect
            per = {}
            for line in r2.cmd('/as').split('\n'):
                m = re.match(r'^(0x[0-9a-f]+)\s+([a-z_0-9]+)\s*$', line.strip())
                if not m:
                    continue
                at = int(m.group(1), 16)
                i = bisect.bisect_right(addrs, at) - 1
                if i < 0:
                    continue
                f = funcs[addrs[i]]
                if f['size'] and at >= f['addr'] + f['size']:
                    continue
                per.setdefault(f['addr'], [])
                if m.group(2) not in per[f['addr']]:
                    per[f['addr']].append(m.group(2))
            for a, names in per.items():
                f = funcs[a]
                if len(names) == 1 and is_auto_name(f['name']) and 0 < f['size'] <= 96 and f['src'] == 'analysis':
                    f['name'] = 'sys_' + names[0]
                    f['src'] = 'syscall'
                edges[str(a)] = (edges.get(str(a)) or []) + ['syscall:' + n for n in names[:12]]
            method += '+analysis'
        data = {
            'v': INDEX_VERSION, 'size': size, 'deep': bool(want_deep), 'method': method, 'baddr': baddr, 'entry': entry,
            'main': main_guess,
            'lang': lang, 'stripped': bool(info.get('stripped')), 'static': bool(info.get('static')),
            'arch': info.get('arch'), 'bits': info.get('bits'), 'format': info.get('bintype') or det.get('kind'),
            'functions': sorted(funcs.values(), key=lambda f: f['addr']), 'edges': edges,
        }
        _save_cache(path, data)
        data['cached'] = False
        return data
    finally:
        if own:
            r2.close()


def callers_of(index, addr):
    """Addresses of functions that call `addr` (from the index's call graph)."""
    out = []
    for src, outs in (index.get('edges') or {}).items():
        if addr in outs:
            out.append(int(src))
    return out


def clip(text_value, limit, path=None, what='output'):
    """(text, note). Text over `limit` is cut at a line end; when `path` is
    given the full text is written there and the note says so."""
    if text_value is None:
        return '', None
    if len(text_value) <= limit:
        return text_value, None
    cut = text_value.rfind('\n', 0, limit)
    head = text_value[:cut if cut > limit * 0.6 else limit]
    saved = ''
    if path:
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, 'w') as f:
                f.write(text_value)
            saved = ' The complete %s is in %s (read_file / grep_code it).' % (what, path)
        except OSError:
            saved = ''
    return head, 'Showing the first %d of %d characters.%s' % (len(head), len(text_value), saved)
