"""Function names of a Go binary, read from its pclntab.

Go keeps a table of every function (address + name) for stack traces, and it
survives `-ldflags "-s -w"` stripping. radare2 6.2 does not read it for PE
files and names nothing in a stripped ELF, so a Go sample looked like one
14 KB "entry0" and `main.main` could not be found. This reads the table
directly: Go 1.2, 1.16, 1.18 and 1.20+ layouts.
"""
import mmap
import struct

MAGICS = {
    b'\xfb\xff\xff\xff': '1.2', b'\xfa\xff\xff\xff': '1.16', b'\xf0\xff\xff\xff': '1.18', b'\xf1\xff\xff\xff': '1.20',
    b'\xff\xff\xff\xfb': '1.2', b'\xff\xff\xff\xfa': '1.16', b'\xff\xff\xff\xf0': '1.18', b'\xff\xff\xff\xf1': '1.20',
}
MAX_FUNCS = 400000


def _cstr(m, off, limit=512):
    if off < 0 or off >= len(m):
        return None
    end = m.find(b'\x00', off, off + limit)
    if end < 0:
        return None
    raw = m[off:end]
    if not raw or any(b < 0x20 or b > 0x7e for b in raw[:1]):
        return None
    try:
        return raw.decode('utf-8')
    except UnicodeDecodeError:
        return raw.decode('latin1')


def _parse(m, base):
    """Functions from a pclntab that starts at file offset `base`, or None."""
    magic = bytes(m[base:base + 4])
    ver = MAGICS.get(magic)
    if not ver or m[base + 4] != 0 or m[base + 5] != 0:
        return None
    quantum, ptr = m[base + 6], m[base + 7]
    if quantum not in (1, 2, 4) or ptr not in (4, 8):
        return None
    big = magic[0] == 0xff and magic[3] != 0xff
    e = '>' if big else '<'
    up = e + ('Q' if ptr == 8 else 'I')

    def word(i):
        return struct.unpack_from(up, m, base + 8 + i * ptr)[0]

    out = []
    try:
        if ver in ('1.18', '1.20'):
            nfunc, text_start = word(0), word(2)
            name_off, pcln_off = word(3), word(7)
            if not 0 < nfunc < MAX_FUNCS:
                return None
            tab = base + pcln_off
            for i in range(nfunc):
                entry_off, func_off = struct.unpack_from(e + 'II', m, tab + i * 8)
                noff = struct.unpack_from(e + 'i', m, tab + func_off + 4)[0]
                name = _cstr(m, base + name_off + noff)
                if name:
                    out.append((text_start + entry_off, name))
            end = struct.unpack_from(e + 'I', m, tab + nfunc * 8)[0]
            last = text_start + end
        elif ver == '1.16':
            nfunc = word(0)
            name_off, pcln_off = word(2), word(6)
            if not 0 < nfunc < MAX_FUNCS:
                return None
            tab = base + pcln_off
            for i in range(nfunc):
                entry, func_off = struct.unpack_from(e + ('QQ' if ptr == 8 else 'II'), m, tab + i * 2 * ptr)
                noff = struct.unpack_from(e + 'i', m, tab + func_off + ptr)[0]
                name = _cstr(m, base + name_off + noff)
                if name:
                    out.append((entry, name))
            last = struct.unpack_from(up, m, tab + nfunc * 2 * ptr)[0]
        else:  # 1.2
            nfunc = word(0)
            if not 0 < nfunc < MAX_FUNCS:
                return None
            tab = base + 8 + ptr
            for i in range(nfunc):
                entry, func_off = struct.unpack_from(e + ('QQ' if ptr == 8 else 'II'), m, tab + i * 2 * ptr)
                noff = struct.unpack_from(e + 'i', m, base + func_off + ptr)[0]
                name = _cstr(m, base + noff)
                if name:
                    out.append((entry, name))
            last = struct.unpack_from(up, m, tab + nfunc * 2 * ptr)[0]
    except (struct.error, IndexError, ValueError):
        return None
    if len(out) < 20 or not any(n.startswith('runtime.') for _, n in out[:4000]):
        return None
    out.sort()
    sized = []
    for i, (addr, name) in enumerate(out):
        nxt = out[i + 1][0] if i + 1 < len(out) else last
        sized.append((addr, name, max(0, nxt - addr) if nxt > addr and nxt - addr < (4 << 20) else 0))
    return sized


def functions(path):
    """[(address, name, size)] for a Go binary; [] when the file is not Go."""
    with open(path, 'rb') as f:
        try:
            m = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        except (ValueError, OSError):
            return []
    try:
        if m.find(b'runtime.main') < 0 and m.find(b'runtime.goexit') < 0:
            return []
        for magic in MAGICS:
            pos = 0
            tries = 0
            while tries < 64:
                pos = m.find(magic, pos)
                if pos < 0:
                    break
                tries += 1
                got = _parse(m, pos)
                if got:
                    return got
                pos += 1
        return []
    finally:
        m.close()


def version(path):
    """'go1.22.3' from the build info, or None."""
    import re
    with open(path, 'rb') as f:
        try:
            m = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        except (ValueError, OSError):
            return None
    try:
        pos = m.find(b'\xff Go buildinf:')
        if pos >= 0:
            hit = re.search(rb'go1\.\d+(?:\.\d+)?(?:rc\d+|beta\d+)?', m[pos:pos + 256])
            if hit:
                return hit.group(0).decode()
        hit = re.search(rb'go1\.\d{1,2}(?:\.\d{1,2})?\x00', m[:] if len(m) < (64 << 20) else m[:64 << 20])
        return hit.group(0)[:-1].decode() if hit else None
    finally:
        m.close()
