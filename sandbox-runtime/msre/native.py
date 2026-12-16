"""disassemble and decompile for native code (ELF, PE, Mach-O, raw bytes)."""
import bisect
import os
import re

from . import core
from .core import ToolError, R2, clip, flag, listing, number, pick, text, to_address

ENTRY_ALIASES = {'start', '_start', 'entry', 'entry0', 'entrypoint', 'entry_point', 'oep', 'ep'}
MAIN_ALIASES = {'main', '_main', 'wmain', 'winmain', 'wwinmain', '_winmain@16', 'main.main'}
# Compiler and C-runtime scaffolding: real functions, never the interesting ones.
RUNTIME_RE = re.compile(
    r'^(_init|_fini|_start|_dl_relocate_static_pie|deregister_tm_clones|register_tm_clones|__do_global_[cd]tors(_aux)?|'
    r'frame_dummy|__libc_csu_\w+|__libc_start_main|_IO_stdin_used|__gmon_start__|__cxa_\w+|atexit|'
    r'__mingw\w*|_?mingw\w*|__security_\w+|_pei386_runtime_relocator|__dyn_tls_\w+|__tlregdtor|_matherr|__main|'
    r'_?(WinMain|main)CRTStartup|__tmainCRTStartup|pre_c(pp)?_init|_setargv|_onexit|__report_gsfailure|'
    r'_gnu_exception_handler|__gcc_(de)?register_frame|_?fpreset|__w?getmainargs|_amsg_exit|_initterm\w*|'
    r'entry\.(init|fini)\d+|__x86\.get_pc_thunk\.\w+|__stack_chk_fail(_local)?)$')
GO_INFRA = ('golang.org/', 'google.golang.org/', 'gopkg.in/', 'go.uber.org/', 'vendor/')


def go_own_code(name):
    """A Go function outside the standard library and runtime: package main, or
    a module path with a host in it (github.com/..., example.org/...)."""
    if name.startswith('main.'):
        return True
    if name.startswith(GO_INFRA) or '/' not in name:
        return False
    return '.' in name.split('/', 1)[0]


# ---------------------------------------------------------------------------
# Which function
# ---------------------------------------------------------------------------

class Lookup:
    def __init__(self, index):
        self.index = index
        self.funcs = index['functions']
        self.addrs = [f['addr'] for f in self.funcs]
        self.by_addr = {f['addr']: f for f in self.funcs}
        self.baddr = int(index.get('baddr') or 0)
        self.find_main = None                 # set by the caller: () -> address or None

    def at(self, addr):
        return self.by_addr.get(addr)

    def containing(self, addr):
        i = bisect.bisect_right(self.addrs, addr) - 1
        if i < 0:
            return None
        f = self.funcs[i]
        size = f.get('size') or 0
        if f['addr'] == addr or (size and addr < f['addr'] + size):
            return f
        return None

    def name_of(self, addr):
        f = self.by_addr.get(addr)
        return f['name'] if f else None

    def resolve(self, token):
        """{'addr', 'func' (index entry or None), 'how'}; ToolError when the
        token names nothing or more than one function."""
        tok = (text(token) or '').strip()
        low = tok.lower()
        if not tok:
            raise ToolError('empty function name')
        if low in ENTRY_ALIASES:
            e = self.index.get('entry')
            if not e:
                raise ToolError('this file declares no entry point')
            return {'addr': e, 'func': self.at(e), 'how': 'entry point'}
        exact = next((f for f in self.funcs if f['name'] == tok), None)
        if exact:                                # a name wins over reading it as a number
            return {'addr': exact['addr'], 'func': exact, 'how': 'name'}
        addr = to_address(tok)
        if addr is not None and not re.fullmatch(r'\d{1,3}', tok):
            if addr and self.baddr and addr < self.baddr and self.funcs and self.addrs[0] >= self.baddr:
                addr += self.baddr          # the value was relative to the image base
            f = self.containing(addr)
            return {'addr': addr, 'func': f, 'how': 'address' + ('' if not f or f['addr'] == addr else ' inside ' + f['name'])}
        want = re.sub(r'^(sym|dbg|obj)\.', '', tok)
        is_main = low in MAIN_ALIASES
        names = [want]
        if is_main:
            names += ['main.main', 'main', 'wmain', 'WinMain', 'wWinMain', '_main']
        for n in names:
            for f in self.funcs:
                if f['name'] == n:
                    return {'addr': f['addr'], 'func': f, 'how': 'name'}
        if is_main:
            m = self.index.get('main') or (self.find_main() if self.find_main else None)
            if m:
                return {'addr': m, 'func': self.at(m), 'how': 'main (located from the start-up code; the file has no symbol for it)'}
            e = self.index.get('entry')
            if e:
                return {'addr': e, 'func': self.at(e), 'how': 'entry point (main itself could not be located; it is one of the last functions the start-up code calls)'}
            raise ToolError('this file has no main and no entry point')
        wl = want.lower()
        ci = [f for f in self.funcs if f['name'].lower() == wl]
        if len(ci) == 1:
            return {'addr': ci[0]['addr'], 'func': ci[0], 'how': 'name (case-insensitive)'}
        suffix = [f for f in self.funcs if f['name'].endswith('.' + want) or f['name'].endswith('::' + want)
                  or f['name'].split('.')[-1] == want or f['name'].split('(')[0].split('::')[-1] == want]
        if len(suffix) == 1:
            return {'addr': suffix[0]['addr'], 'func': suffix[0], 'how': 'name suffix'}
        part = suffix or [f for f in self.funcs if wl in f['name'].lower()]
        if len(part) == 1:
            return {'addr': part[0]['addr'], 'func': part[0], 'how': 'partial name'}
        if part:
            raise ToolError('%r matches %d functions — give the full name or the address' % (tok, len(part)),
                            candidates=['%s  %s' % (hex(f['addr']), f['name']) for f in part[:15]])
        import difflib
        close = difflib.get_close_matches(want, [f['name'] for f in self.funcs if not core.is_auto_name(f['name'])], n=8, cutoff=0.6)
        raise ToolError('no function named %r in this file' % tok, closestNames=close,
                        hint='Call with list=true (optionally filter="text") to see the functions, or pass a 0x address.')


def interesting(index, f):
    n = f['name']
    if RUNTIME_RE.match(n):
        return False
    if index.get('lang') == 'go':
        return go_own_code(n)
    return True


def safe_flag(name):
    return re.sub(r'[^A-Za-z0-9_.]', '_', name)[:110]


# ---------------------------------------------------------------------------
# Function list
# ---------------------------------------------------------------------------

def function_list(index, look, filt=None, limit=None, budget=core.DEFAULT_BUDGET):
    funcs = index['functions']
    edges = index.get('edges') or {}

    def calls_of(f):
        out = []
        for c in edges.get(str(f['addr'])) or []:
            n = look.name_of(c) if isinstance(c, int) else c
            if n and n not in out and not RUNTIME_RE.match(n) and not n.startswith('unk.'):
                out.append(n)
        return out

    pool = funcs
    note = []
    if filt:
        try:
            rx = re.compile(filt, re.I)
        except re.error:
            rx = re.compile(re.escape(filt), re.I)
        pool = [f for f in funcs if rx.search(f['name']) or any(rx.search(c) for c in calls_of(f))]
        note.append('%d of %d functions match %r (by name or by what they call)' % (len(pool), len(funcs), filt))
    else:
        keep = [f for f in funcs if interesting(index, f)]
        if keep and len(keep) < len(funcs):
            note.append('%d runtime/library functions left out (pass filter="." to list every function)' % (len(funcs) - len(keep)))
            pool = keep
    named = [f for f in pool if not core.is_auto_name(f['name'])]
    by_distance = False
    origin = 'main'
    if index.get('lang') == 'go':
        # A Go binary links thousands of library functions; without a filter
        # the list is the author's package main, and goPackages maps the rest.
        if not filt:
            mains = [f for f in pool if f['name'].startswith('main.')]
            if mains:
                if len(mains) < len(pool):
                    note.append('showing package main only — %d functions of other packages (see goPackages) are listed with filter="package/path"' % (len(pool) - len(mains)))
                pool = mains
        order = sorted(pool, key=lambda f: (not f['name'].startswith('main.'), f['name']))
    elif len(named) * 3 < len(pool) and edges:
        # Stripped: nothing has a name, and the biggest functions are library
        # code (printf, malloc). The author's code is what main calls, so list
        # by call distance from main, nearest first.
        start = index.get('main') or next((f['addr'] for f in funcs if f['name'] == 'main'), None) or index.get('entry')
        dist, frontier = {}, [start] if start else []
        if start:
            dist[start] = 0
        while frontier:
            nxt = []
            for a_ in frontier:
                for c in edges.get(str(a_)) or []:
                    if isinstance(c, int) and c not in dist:
                        dist[c] = dist[a_] + 1
                        nxt.append(c)
            frontier = nxt
        by_distance = bool(dist)
        origin = 'main' if (index.get('main') or any(f['name'] == 'main' for f in funcs)) else 'the entry point'
        order = sorted(pool, key=lambda f: (dist.get(f['addr'], 99), -(f.get('size') or 0)))
        for f in pool:
            f['_d'] = dist.get(f['addr'])
    else:
        order = sorted(named, key=lambda f: f['addr']) + sorted([f for f in pool if core.is_auto_name(f['name'])], key=lambda f: -(f.get('size') or 0))
    # A list is for choosing what to read next, not for reading: by default
    # the 80 best candidates in at most ~6,000 characters. A filter or an
    # explicit limit lifts that.
    cap = limit or (400 if filt else 80)
    if not limit and not filt:
        budget = min(budget, 6000)
    lines = []
    used = 0
    for f in order[:cap]:
        calls = calls_of(f)
        line = '%s  %5d  %s' % (hex(f['addr']), f.get('size') or 0, f['name'])
        if by_distance and f.get('_d') is not None and f['_d'] > 0:
            line += '  [%d from %s]' % (f['_d'], 'main' if origin == 'main' else 'entry')
        if calls:
            line += '  -> ' + ', '.join(calls[:8]) + (' …' if len(calls) > 8 else '')
        if used + len(line) + 1 > budget:
            break
        lines.append(line)
        used += len(line) + 1
    out = {
        'functionCount': len(funcs),
        'shown': len(lines),
        'foundBy': index.get('method'),
        'functions': 'address  size  name  -> calls\n' + '\n'.join(lines),
    }
    for f in pool:
        f.pop('_d', None)
    if by_distance:
        note.append('no symbol names in this file: functions are listed by how many calls away from %s they are (the author\'s code is nearest), then by size' % origin)
    if len(lines) < len(order):
        note.append('%d more not shown — narrow with filter="text" (matches names and callees, e.g. filter="socket|connect")' % (len(order) - len(lines)))
    if index.get('lang') == 'go':
        pk = {}
        for f in funcs:
            if not go_own_code(f['name']):
                continue
            key = f['name'].rsplit('.', 1)[0].split('.(')[0]
            pk[key] = pk.get(key, 0) + 1
        out['goPackages'] = ', '.join('%s (%d)' % kv for kv in sorted(pk.items(), key=lambda kv: -kv[1])[:25])
    if not index.get('deep') and not index.get('edges'):
        note.append('call lists are not computed for a file this large; decompile a function to see what it calls')
    if note:
        out['note'] = '; '.join(note)
    return out


# ---------------------------------------------------------------------------
# decompile
# ---------------------------------------------------------------------------

def _analyse_at(r2, look, addr):
    """Make sure a function exists at `addr`; returns radare2's info or None."""
    r2.cmd('s %d' % addr)
    info = r2.cmdj('afij', []) or []
    if not info or info[0].get('addr', info[0].get('offset')) != addr:
        r2.cmd('af')
        info = r2.cmdj('afij', []) or []
    if not info:
        return None
    fi = info[0]
    known = look.name_of(addr)
    if known and not core.is_auto_name(known) and core.clean_name(fi.get('name')) != known:
        r2.cmd('afn %s @ %d' % (safe_flag(known), addr))
    return fi


def _calls(r2, look):
    """(names, addresses) of what the function at the current seek calls.
    Callees get the index's name in the session too, so listings and
    pseudocode show `sys_socket` / `main.decrypt` rather than a bare address.
    (radare2's own name for a call target it has not analysed is the nearest
    earlier label, which is simply wrong, so it is used for imports only.)"""
    out, addrs = [], []
    for x in r2.cmdj('axffj', []) or []:
        if x.get('type') != 'CALL' or not x.get('ref'):
            continue
        ref = x['ref']
        rname = str(x.get('name') or '')
        known = look.name_of(ref)
        if known:
            name = known
            r2.cmd('f %s @ %d' % (safe_flag(known if not core.is_auto_name(known) else known), ref))
            if not core.is_auto_name(known):
                r2.cmd('afn %s @ %d' % (safe_flag(known), ref))
            internal = True
        elif core.is_import_stub(rname) or rname.startswith('sym.'):
            name = core.clean_name(rname)
            internal = not core.is_import_stub(rname)
        else:
            name = 'fcn.%08x' % ref
            r2.cmd('f %s @ %d' % (name, ref))
            internal = True
        if name not in out:
            out.append(name)
            addrs.append(ref if internal else None)
    return out, addrs


def _locate_main(r2, look):
    """main of a stripped PE (or any file radare2 did not name it in): the
    last function of this file that the start-up code calls before it calls
    exit. Walks the entry function and the functions it calls directly."""
    entry = look.index.get('entry')
    if not entry:
        return None
    exit_re = re.compile(r'(^|[._])(exit|_exit|_cexit|_c_exit|ExitProcess|quick_exit|__libc_start_main)$')

    def scan(addr):
        r2.cmd('af @ %d' % addr)
        ops = (r2.cmdj('pdfj @ %d' % addr, {}) or {}).get('ops') or []
        calls = []
        for op in ops:
            if op.get('type') in ('call', 'ucall', 'ircall', 'rcall') or str(op.get('disasm', '')).startswith('call'):
                tgt = op.get('jump')
                dis = str(op.get('disasm') or '')
                nm = dis.split()[-1] if dis else ''
                calls.append((tgt, nm))
        return calls

    seen = set()
    level = [entry]
    for _depth in range(3):
        nxt = []
        for a in level:
            if a in seen:
                continue
            seen.add(a)
            calls = scan(a)
            for i, (tgt, nm) in enumerate(calls):
                if exit_re.search(core.clean_name(nm)):
                    for ptgt, pnm in reversed(calls[:i]):
                        if not ptgt or core.is_import_stub(pnm):
                            continue
                        f = look.at(ptgt)
                        if f and not RUNTIME_RE.match(f['name']) and (f.get('size') or 0) >= 16:
                            return ptgt
            nxt += [t for t, nm in calls if t and t not in seen and not core.is_import_stub(nm)][:12]
        level = nxt
    return None


def _pseudocode(r2):
    code = r2.cmd('pdg').strip('\n')
    engine = 'r2ghidra'
    if len(code.strip()) < 12 or code.lstrip().startswith(('Ghidra Decompiler Error', 'Cannot', 'ERROR')):
        alt = r2.cmd('pdc').strip('\n')
        if len(alt.strip()) > 12:
            code, engine = alt, 'r2-pdc'
        else:
            code, engine = r2.cmd('pdf').strip('\n'), 'disassembly (the decompilers produced nothing for this code)'
    return code, engine


def _find_uses(r2, path, look, what, index):
    """Functions that reference an address or a string: [(func_addr, at, note)]."""
    targets = []
    a = to_address(what)
    if a is not None and a > 0xfff:
        targets.append((a, hex(a)))
    else:
        needle = what.encode('utf-8', 'replace')
        wide = what.encode('utf-16le', 'replace')
        with open(path, 'rb') as f:
            blob = f.read(64 << 20)
        for pat in (needle, wide):
            pos = 0
            while len(targets) < 6:
                pos = blob.find(pat, pos)
                if pos < 0:
                    break
                start = pos
                if pat is needle:           # walk back to the start of the C string
                    while start > 0 and 32 <= blob[start - 1] < 127 and pos - start < 256:
                        start -= 1
                va = r2.cmd('?P %d' % start).strip()
                if va.startswith('0x'):
                    targets.append((int(va, 16), 'string at ' + va))
                    if start != pos:
                        va2 = r2.cmd('?P %d' % pos).strip()
                        if va2.startswith('0x'):
                            targets.append((int(va2, 16), 'string at ' + va2))
                pos += len(pat)
        if not targets:
            raise ToolError('the text %r does not occur in this file (plain or UTF-16)' % what,
                            hint='extract_strings shows what the file holds; an encoded string will not match literally.')
    if not index.get('deep') or index.get('cached'):
        r2.cmd('aa')                          # cross-references need the code analysed in this session
        if (index.get('size') or 0) <= core.DEEP_MAX_BYTES:
            r2.cmd('aac')
    found = []

    def refs_to(va, label):
        got = False
        for x in r2.cmdj('axtj @ %d' % va, []) or []:
            fa = x.get('fcn_addr')
            if not fa and x.get('from'):
                f = look.containing(x['from'])
                fa = f['addr'] if f else None
            if fa and all(fa != y[0] for y in found):
                found.append((fa, x.get('from'), label))
                got = True
        return got

    import struct as _st
    with open(path, 'rb') as fh:
        image = fh.read(64 << 20)
    psize = 8 if (index.get('bits') or 64) == 64 else 4
    for va, label in targets:
        if refs_to(va, label):
            continue
        # No instruction names it directly: a string in an array of strings is
        # reached through a pointer table, and code refers to the table.
        needle = _st.pack('<Q' if psize == 8 else '<I', va)
        pos, tries = 0, 0
        while tries < 4:
            pos = image.find(needle, pos)
            if pos < 0:
                break
            tries += 1
            pv = r2.cmd('?P %d' % pos).strip()
            if pv.startswith('0x'):
                slot = int(pv, 16)
                for back in range(0, 64 * psize + 1, psize):
                    if refs_to(slot - back, '%s, through the pointer table at %#x' % (label, slot - back)):
                        break
            pos += 1
    if not found:
        raise ToolError('nothing in the analysed code refers to %s' % ', '.join(t[1] for t in targets[:3]),
                        hint='The reference may be computed at run time, or sit in code radare2 did not recognise as a function. '
                             'hex_dump(address=...) shows the bytes; disassemble an address near where it is loaded.')
    return found


class Session:
    """One radare2 process plus the function index for the file. Starts from
    whatever is cheapest (symbols, or a cached index) and runs the discovery
    pass only when a name cannot be found without it."""

    def __init__(self, path, det, r2, deep):
        self.path, self.det, self.r2 = path, det, r2
        self.allow_upgrade = deep is not False or True
        self.quick = deep is False
        self._load(deep)

    def _load(self, deep):
        self.index = core.function_index(self.path, self.det, deep=deep, r2=self.r2)
        self.look = Lookup(self.index)
        self.look.find_main = lambda: _locate_main(self.r2, self.look)

    def can_upgrade(self):
        return (not self.index.get('deep') and not self.quick and self.index.get('lang') != 'go'
                and (self.index.get('size') or 0) <= core.DEEP_MAX_BYTES * 4)

    def upgrade(self):
        if not self.can_upgrade():
            return False
        self._load(True)
        return True

    def resolve(self, token):
        try:
            got = self.look.resolve(token)
            if got['how'].startswith('entry point (main itself') and self.upgrade():
                got = self.look.resolve(token)
            return got
        except ToolError:
            if self.upgrade():
                return self.look.resolve(token)
            raise


@core.guarded
def decompile(params):
    path = core.locate(params)
    det = core.detect(path)
    if det['kind'] in core.MANAGED_HINT or det.get('pyinstaller'):
        from . import managed
        return managed.decompile(path, det, params)
    if det['kind'] not in core.NATIVE:
        raise ToolError('this file is not an executable (it looks like %s)' % det['kind'],
                        hint='decompile reads ELF / PE / Mach-O / .NET / Java / Android / Python bytecode. '
                             'For raw machine code use disassemble with arch and bits; for an archive, extract_archive.')
    budget = number(params, 'max_chars', 'maxChars', 'budgetChars', default=core.DEFAULT_BUDGET, lo=2000, hi=80000)
    targets = listing(params.get('functions')) or listing(params.get('targets'))
    one = pick(params, 'function', 'symbol', 'name', 'address', 'addr')
    if one and one not in targets:
        targets.insert(0, one)
    targets = [t for t in targets if t not in ('0x0', '0')]
    uses = pick(params, 'uses', 'xrefs_to', 'xrefsTo', 'references', 'refs')
    filt = pick(params, 'filter', 'search', 'find', 'grep', 'match')
    want_list = flag(params, 'list', 'listFunctions', 'list_functions') or (bool(filt) and not targets and not uses)
    follow = params.get('with_callees', params.get('withCallees', params.get('callees')))
    follow_n = 0 if follow in (None, False, '', 'false') else (number({'n': follow}, 'n', default=4, lo=0, hi=8) if not isinstance(follow, bool) and core.to_int(follow) is not None else 4)
    quick = flag(params, 'quick')
    # A named function needs no whole-file pass up front; a list, an overview
    # or a "who uses this" question does.
    explicit = bool(targets) and not want_list and not uses
    deep = False if (quick or explicit) else None

    with R2(path, timeout=number(params, 'timeout', default=200, lo=20, hi=600)) as r2:
        ses = Session(path, det, r2, deep)
        ses.quick = quick
        index, look = ses.index, ses.look
        base = {'success': True, 'file': path, 'format': '%s %s-bit %s' % (index.get('format') or det['kind'], index.get('bits') or det.get('bits') or '?', index.get('arch') or det.get('arch') or ''),
                'language': index.get('lang') or None}
        if not base['language']:
            base.pop('language')

        if want_list:
            base.update(function_list(index, look, filt, number(params, 'limit', 'max', default=None, lo=1, hi=2000), budget))
            base['next'] = 'decompile(path, function="<name or 0x address>") — several at once with functions=[...]; with_callees=true adds the functions it calls.'
            return base

        plan = []                                 # (addr, how, requested)
        notes = []
        if uses:
            for fa, at, label in _find_uses(r2, path, look, uses, index)[:4]:
                plan.append((fa, 'refers to %s at %s' % (label, hex(at) if at else '?'), uses))
        for t in targets[:8]:
            try:
                got = ses.resolve(t)
                index, look = ses.index, ses.look
            except ToolError as e:
                index, look = ses.index, ses.look
                if len(targets) == 1 and not plan:
                    listing_ = function_list(index, look, None, 60, min(budget, 5000))
                    raise ToolError(str(e), **dict(e.extra, functionCount=listing_['functionCount'], someFunctions=listing_['functions']))
                notes.append('%s: %s' % (t, e))
                continue
            start = got['func']['addr'] if got['func'] else got['addr']
            plan.append((start, got['how'], t))
        overview = None
        if not plan and not notes:
            # Nothing named: show what the file holds and its main function.
            overview = function_list(index, look, None, 80, int(budget * 0.4))
            try:
                got = ses.resolve('main')
                plan.append((got['func']['addr'] if got['func'] else got['addr'], got['how'], 'main'))
            except ToolError:
                pass
        if not plan:
            raise ToolError('; '.join(notes) or 'nothing to decompile', **({'functions': overview} if overview else {}))

        results, seen, queue = [], set(), list(plan)
        slots = 8
        per = max(2500, int((budget - (len(overview['functions']) if overview else 0)) / max(1, min(len(plan) + follow_n, slots))))
        engine_used = None
        while queue and len(results) < slots:
            addr, how, asked = queue.pop(0)
            if addr in seen:
                continue
            seen.add(addr)
            fi = _analyse_at(r2, look, addr)
            if fi is None:
                # No function could be formed here (packed stub, data, bad address).
                code = r2.cmd('pd 40 @ %d' % addr).strip('\n')
                results.append({'function': look.name_of(addr) or hex(addr), 'address': hex(addr),
                                'note': 'radare2 could not form a function at this address; showing 40 instructions instead',
                                'disassembly': _tidy(code)})
                continue
            calls, call_addrs = _calls(r2, look)
            r2.cmd('s %d' % addr)
            code, engine = _pseudocode(r2)
            engine_used = engine_used or engine
            name = core.clean_name(r2.cmd('afn.').strip()) or look.name_of(addr) or hex(addr)
            entry = {'function': name, 'address': hex(addr), 'size': fi.get('realsz') or fi.get('size')}
            if how and how not in ('name',):
                entry['matched'] = how
            if calls:
                entry['calls'] = ', '.join(calls[:40])
            callers = [look.name_of(a) or hex(a) for a in core.callers_of(index, addr)]
            if callers:
                entry['calledBy'] = ', '.join(callers[:15]) + (' …' if len(callers) > 15 else '')
            full_path = os.path.join(core.out_dir_for(path), safe_flag(name)[:80] + '.c')
            shown, cut = clip(code, per, full_path, 'pseudocode')
            entry['pseudocode'] = shown
            if cut:
                entry['truncated'] = cut
            if engine != 'r2ghidra':
                entry['engine'] = engine
            results.append(entry)
            if follow_n and asked is not None:
                added = 0
                for ca, cn in zip(call_addrs, calls):
                    if ca and ca not in seen and added < follow_n and not RUNTIME_RE.match(cn) and not (index.get('lang') == 'go' and not go_own_code(cn)):
                        queue.append((ca, 'called by ' + name, None))
                        added += 1

    base['engine'] = engine_used or 'r2ghidra'
    if len(results) == 1 and not overview:
        base.update(results[0])
    else:
        base['decompiled'] = results
    if overview:
        base['functionCount'] = overview['functionCount']
        base['functions'] = overview['functions']
        if overview.get('note'):
            base['functionsNote'] = overview['note']
    if notes:
        base['notFound'] = notes
    if len(index['functions']) < 4 and det['kind'] in ('pe', 'elf'):
        base['hint'] = 'Very few functions were found: the file is probably packed. Run binary_info, then unpack_binary, and decompile the unpacked file.'
    return base


# ---------------------------------------------------------------------------
# disassemble
# ---------------------------------------------------------------------------

def _tidy(listing_text):
    out = []
    for line in listing_text.split('\n'):
        line = line.rstrip()
        if not line.strip():
            continue
        line = re.sub(r'^\s+', '', line)
        line = re.sub(r'\s{3,};', '  ;', line)
        line = re.sub(r'(0x[0-9a-f]+)\s{3,}', r'\1  ', line, count=1)
        out.append(line)
    return '\n'.join(out)


def _raw_bytes(data, fmt):
    """Bytes from an inline hex / base64 argument; None when it holds none."""
    t = text(data)
    if not t:
        return None
    f = (fmt or '').lower()
    hexish = re.sub(r'(0x|\\x|[\s,;:_-])', '', t)
    if f in ('hex', 'hexdump', 'h', '') and len(hexish) >= 2 and re.fullmatch(r'[0-9a-fA-F]+', hexish):
        return bytes.fromhex(hexish[:len(hexish) - len(hexish) % 2])
    if f in ('base64', 'b64', ''):
        import base64
        import binascii
        try:
            raw = base64.b64decode(t + '=' * (-len(t) % 4), validate=True)
            if raw:
                return raw
        except (binascii.Error, ValueError):
            pass
    if f in ('text', 'raw', 'ascii', 'utf8', 'utf-8'):
        return t.encode('latin1', 'replace')
    return None


ARCH_ALIASES = {
    'x86': 'x86', 'i386': 'x86', 'i686': 'x86', 'x86-32': 'x86', 'x86_32': 'x86', 'ia32': 'x86',
    'x64': 'x64', 'x86-64': 'x64', 'x86_64': 'x64', 'amd64': 'x64',
    'arm': 'arm', 'arm32': 'arm', 'armv7': 'arm', 'armv5': 'arm', 'thumb': 'thumb', 'thumb2': 'thumb',
    'arm64': 'arm64', 'aarch64': 'arm64', 'armv8': 'arm64',
    'mips': 'mips', 'mipsel': 'mipsel', 'mips64': 'mips64', 'ppc': 'ppc', 'powerpc': 'ppc', 'ppc64': 'ppc64',
    'riscv': 'riscv', 'riscv64': 'riscv', 'riscv32': 'riscv32', 'sparc': 'sparc',
}


def _capstone(raw, arch, bits, base, count):
    try:
        import capstone as cs
    except ImportError:
        raise ToolError('capstone is not installed in this sandbox image')
    a = ARCH_ALIASES.get((arch or '').lower().strip())
    assumed = None
    if a is None:
        a = 'x86' if bits in (16, 32) else 'x64'
        assumed = 'no (known) arch given; decoded as %s' % a
    b = bits if bits in (16, 32, 64) else None
    table = {
        'x86': (cs.CS_ARCH_X86, cs.CS_MODE_16 if b == 16 else cs.CS_MODE_32),
        'x64': (cs.CS_ARCH_X86, cs.CS_MODE_32 if b == 32 else cs.CS_MODE_16 if b == 16 else cs.CS_MODE_64),
        'arm': (cs.CS_ARCH_ARM, cs.CS_MODE_ARM), 'thumb': (cs.CS_ARCH_ARM, cs.CS_MODE_THUMB),
        'arm64': (cs.CS_ARCH_ARM64, cs.CS_MODE_ARM),
        'mips': (cs.CS_ARCH_MIPS, (cs.CS_MODE_MIPS64 if b == 64 else cs.CS_MODE_MIPS32) | cs.CS_MODE_BIG_ENDIAN),
        'mipsel': (cs.CS_ARCH_MIPS, (cs.CS_MODE_MIPS64 if b == 64 else cs.CS_MODE_MIPS32) | cs.CS_MODE_LITTLE_ENDIAN),
        'mips64': (cs.CS_ARCH_MIPS, cs.CS_MODE_MIPS64 | cs.CS_MODE_BIG_ENDIAN),
        'ppc': (cs.CS_ARCH_PPC, (cs.CS_MODE_64 if b == 64 else cs.CS_MODE_32) | cs.CS_MODE_BIG_ENDIAN),
        'ppc64': (cs.CS_ARCH_PPC, cs.CS_MODE_64 | cs.CS_MODE_BIG_ENDIAN),
        'sparc': (cs.CS_ARCH_SPARC, cs.CS_MODE_BIG_ENDIAN),
    }
    if hasattr(cs, 'CS_ARCH_RISCV'):
        table['riscv'] = (cs.CS_ARCH_RISCV, cs.CS_MODE_RISCV64)
        table['riscv32'] = (cs.CS_ARCH_RISCV, cs.CS_MODE_RISCV32)
    if a not in table:
        raise ToolError('this capstone build cannot decode %s' % a)
    md = cs.Cs(*table[a])
    md.skipdata = True
    lines = []
    for ins in md.disasm(raw, base):
        lines.append('%s  %s %s' % (hex(ins.address), ins.mnemonic, ins.op_str))
        if len(lines) >= count:
            break
    return '\n'.join(l.rstrip() for l in lines), a, assumed


@core.guarded
def disassemble(params):
    count = number(params, 'count', 'lines', 'instructions', 'n', default=150, lo=1, hi=4000)
    length = number(params, 'length', 'size', 'bytes_count', default=None, lo=1, hi=1 << 20)
    budget = number(params, 'max_chars', 'maxChars', default=core.DEFAULT_BUDGET, lo=1500, hi=80000)
    arch = pick(params, 'arch', 'architecture')
    bits = number(params, 'bits', default=None)
    raw_path = pick(params, 'path', 'filePath', 'file', 'binary')
    have_file = bool(raw_path) and os.path.isfile(raw_path if os.path.isabs(raw_path) else os.path.join(core.WORKSPACE, raw_path))

    if not have_file:
        raw = _raw_bytes(params.get('data') or params.get('bytes') or params.get('hex') or params.get('code'), pick(params, 'format', 'encoding'))
        if raw is None:
            if raw_path:
                core.locate(params)             # raises the helpful not-found error
            raise ToolError('give `path` (a workspace executable) or `data` (machine code as hex or base64, with arch and bits)')
        base = to_address(params.get('address') or params.get('base')) or 0
        out, a, assumed = _capstone(raw, arch, bits, base, count)
        res = {'success': True, 'engine': 'capstone', 'arch': a, 'bytes': len(raw), 'instructions': out.count('\n') + 1 if out else 0}
        shown, cut = clip(out, budget)
        res['disassembly'] = shown
        if cut:
            res['truncated'] = cut
        if assumed:
            res['note'] = assumed + ' — pass arch (x86|x64|arm|thumb|arm64|mips|mipsel|ppc|riscv|sparc) and bits if that is wrong'
        return res

    path = core.locate(params)
    det = core.detect(path)
    if det['kind'] in core.MANAGED_HINT:
        raise ToolError('this file is %s, which holds bytecode rather than machine code' % core.MANAGED_HINT[det['kind']],
                        hint='Call decompile(path=...) — it returns source for this kind of file.')
    if det['kind'] not in core.NATIVE:
        # Raw machine code in a file (shellcode, a carved blob, firmware).
        off = to_address(params.get('offset') or params.get('address')) or 0
        size = os.path.getsize(path)
        if off >= size:
            raise ToolError('offset %d is past the end of this %d-byte file' % (off, size))
        with open(path, 'rb') as f:
            f.seek(off)
            raw = f.read(min(length or 4096, 1 << 20))
        out, a, assumed = _capstone(raw, arch, bits, off, count)
        res = {'success': True, 'engine': 'capstone', 'arch': a, 'file': path, 'fileOffset': off,
               'note': 'This file has no executable header, so it was decoded as raw %s code from offset %d%s.' % (a, off, '' if not assumed else ' (assumed — pass arch and bits)')}
        shown, cut = clip(out, budget)
        res['disassembly'] = shown
        if cut:
            res['truncated'] = cut
        return res

    targets = listing(params.get('targets')) or listing(params.get('functions'))
    sym = pick(params, 'symbol', 'function', 'name')
    addr = pick(params, 'address', 'addr', 'start', 'offset')
    if addr in ('0x0', '0'):
        addr = None
    if sym:
        targets.insert(0, sym)
    extra = ['asm.lines=false', 'asm.cmt.right=true', 'asm.var=false', 'asm.sub.var=false', 'asm.syntax=intel',
             'asm.bytes=%s' % ('true' if flag(params, 'bytes', 'show_bytes', 'showBytes') else 'false')]
    if (arch or '').lower() in ('thumb', 'thumb2') and det.get('arch') == 'arm':
        extra.append('asm.bits=16')
    with R2(path, extra=extra, timeout=number(params, 'timeout', default=150, lo=20, hi=600)) as r2:
        ses = Session(path, det, r2, False)
        ses.quick = flag(params, 'quick')
        plan, notes = [], []
        for t in targets[:8]:
            try:
                got = ses.resolve(t)
                plan.append((got, t))
            except ToolError as e:
                index, look = ses.index, ses.look
                if addr and len(targets) == 1:
                    notes.append('%s — used the address instead' % e)
                    continue
                if len(targets) == 1:
                    listing_ = function_list(index, look, None, 60, min(budget, 5000))
                    raise ToolError(str(e), **dict(e.extra, functionCount=listing_['functionCount'], someFunctions=listing_['functions']))
                notes.append('%s: %s' % (t, e))
        if not plan and addr:
            plan.append((ses.resolve(addr), addr))
        if not plan and not notes:
            try:
                plan.append((ses.resolve('main'), 'main'))
            except ToolError:
                plan.append((ses.resolve('entry'), 'entry'))
        if not plan:
            raise ToolError('; '.join(notes))
        index, look = ses.index, ses.look
        exec_ranges = []
        for s_ in r2.cmdj('iSj', []) or []:
            if 'x' in str(s_.get('perm', '')) and s_.get('vsize'):
                exec_ranges.append((s_['vaddr'], s_['vaddr'] + s_['vsize'], s_.get('name')))
        per = max(1500, int(budget / len(plan)))
        blocks = []
        for got, asked in plan:
            a, f = got['addr'], got['func']
            whole = f is not None and f['addr'] == a and not length
            head = {'requested': asked, 'address': hex(a)}
            if f:
                head['function'] = f['name'] + ('' if f['addr'] == a else ' (starts at %s)' % hex(f['addr']))
            if exec_ranges and not any(lo <= a < hi for lo, hi, _ in exec_ranges):
                head['warning'] = 'this address is not in an executable section — the bytes there are data, so the listing may be meaningless (hex_dump(address=...) shows them as data)'
            if whole:
                fi = _analyse_at(r2, look, a)
                _calls(r2, look)
                r2.cmd('s %d' % a)
                n = (fi or {}).get('ninstrs') or 0
                if fi and n and n <= count:
                    body = r2.cmd('pdf')
                else:
                    body = r2.cmd('pd %d' % count)
                    if n > count:
                        head['note'] = 'function has %d instructions; showing the first %d (raise count, or continue from the last address shown)' % (n, count)
            elif length:
                body = r2.cmd('pD %d @ %d' % (length, a))
            else:
                body = r2.cmd('pd %d @ %d' % (count, a))
            body = _tidy(body)
            if not re.search(r'0x[0-9a-f]+', body):
                head['error'] = 'no code could be read at this address'
            shown, cut = clip(body, per, os.path.join(core.out_dir_for(path), 'asm_%x.txt' % a), 'listing')
            head['disassembly'] = shown
            if cut:
                head['truncated'] = cut
            blocks.append(head)
    res = {'success': True, 'engine': 'radare2', 'file': path,
           'format': '%s %s-bit %s' % (index.get('format') or det['kind'], index.get('bits') or '?', index.get('arch') or '')}
    if len(blocks) == 1:
        res.update(blocks[0])
        if 'error' in blocks[0]:
            res['success'] = False
    else:
        res['listings'] = blocks
    if notes:
        res['notes'] = notes
    return res
