"""unpack_binary: get from a packed or bundled executable to the code inside.

Handles UPX (including the header tampering botnet builds use so that
`upx -d` refuses them), PyInstaller bundles (extracted and their entry
scripts decompiled), AutoIt compiled scripts, and data appended after the
executable (carved out and identified). Installers and self-extracting
archives are named and handed to extract_archive, which already opens them.
"""
import os
import re
import shutil
import struct
import subprocess
import sys

from . import core
from .core import ToolError, clip, number, pick

UNPACK_DIR = os.path.join(core.WORKSPACE, 'unpacked')
UPX_MAGIC = b'UPX!'
AUTOIT_MAGIC = b'\xa3\x48\x4b\xbe\x98\x6c\x4a\xa9\x99\x4c\x53\x0a\x86\xd6\x48\x7d'


def _out_path(path, params, suffix):
    want = pick(params, 'outputPath', 'output', 'out', 'savePath')
    if want:
        out = want if os.path.isabs(want) else os.path.join(core.WORKSPACE, want)
        if os.path.isdir(out):
            out = os.path.join(out, os.path.basename(path) + suffix)
    else:
        out = os.path.join(UNPACK_DIR, re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(path))[:80] + suffix)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if os.path.realpath(out) == os.path.realpath(path):
        out += '.unpacked'
    return out


def _run(args, timeout=120, cwd=None):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout, cwd=cwd, errors='replace')
    except FileNotFoundError:
        raise ToolError('%s is not installed in this sandbox image — rebuild sandbox-runtime' % args[0])


# ---------------------------------------------------------------------------
# UPX
# ---------------------------------------------------------------------------

def _elf_layout(d):
    if d[:4] != b'\x7fELF' or len(d) < 64:
        return None
    is64, le = d[4] == 2, d[5] != 2
    e = '<' if le else '>'
    try:
        if is64:
            phoff = struct.unpack_from(e + 'Q', d, 32)[0]
            phentsize, phnum = struct.unpack_from(e + 'HH', d, 54)
            shnum = struct.unpack_from(e + 'H', d, 60)[0]
        else:
            phoff = struct.unpack_from(e + 'I', d, 28)[0]
            phentsize, phnum = struct.unpack_from(e + 'HH', d, 42)
            shnum = struct.unpack_from(e + 'H', d, 48)[0]
    except struct.error:
        return None
    return {'e': e, 'linfo': phoff + phentsize * phnum, 'shnum': shnum, 'phnum': phnum}


def upx_evidence(path):
    """{'packed': bool, 'intact': bool, 'why': [...]} from the file's bytes."""
    with open(path, 'rb') as f:
        d = f.read(64 << 20)
    why = []
    intact = UPX_MAGIC in d[:4096] or UPX_MAGIC in d[-4096:]
    lay = _elf_layout(d)
    if lay:
        off = lay['linfo']
        if off + 24 <= len(d):
            magic = d[off + 4:off + 8]
            lsize = struct.unpack_from(lay['e'] + 'H', d, off + 8)[0]
            version, fmt = d[off + 10], d[off + 11]
            if magic == UPX_MAGIC:
                why.append('UPX header after the program headers')
            elif lay['shnum'] == 0 and lay['phnum'] <= 4 and 0x0b <= version <= 0x10 and 0 < fmt < 0x60 and 0x100 <= lsize <= 0x8000:
                why.append('a UPX loader header whose "UPX!" mark was replaced with %r' % magic)
        if re.search(rb'PROT_EXEC\|PROT_WRITE failed|\$Info: This file is packed with the UPX', d[-(1 << 20):]):
            why.append('the UPX loader\'s own text is present')
    elif d[:2] == b'MZ':
        head = d[:4096]
        if re.search(rb'UPX[0-2]\x00', head):
            why.append('sections named UPX0/UPX1')
        else:
            try:
                pe = struct.unpack_from('<I', d, 0x3c)[0]
                table = pe + 24 + struct.unpack_from('<H', d, pe + 20)[0]
                entry = struct.unpack_from('<I', d, pe + 40)[0]
                s0 = struct.unpack_from('<IIII', d, table + 8)
                s1 = struct.unpack_from('<IIII', d, table + 48)
                if struct.unpack_from('<H', d, pe + 6)[0] in (2, 3) and s0[2] == 0 and s0[0] > s1[2] > 0 and entry >= s1[1]:
                    why.append('the UPX section layout (an empty first section the second unpacks into) under other names')
            except (struct.error, IndexError):
                pass
        m = re.search(rb'\d\.\d\d\x00(.{4})[\x0b-\x10][\x01-\x60][\x02-\x0f][\x01-\x0a]', head, re.S)
        if m and m.group(1) != UPX_MAGIC:
            why.append('a UPX pack header whose "UPX!" mark was replaced with %r' % m.group(1))
        elif m:
            why.append('UPX pack header')
    if intact and not why:
        why.append('"UPX!" mark present')
    return {'packed': bool(why), 'intact': intact and not any('replaced' in w for w in why), 'why': why}


def _repair_upx(d):
    """A copy of the packed file with tampered UPX fields restored, plus the
    list of what was changed. Returns (bytes, changes)."""
    b = bytearray(d)
    changes = []
    lay = _elf_layout(d)
    if lay:
        e, off = lay['e'], lay['linfo']
        fake = bytes(b[off + 4:off + 8])
        if fake != UPX_MAGIC:
            hits = [m.start() for m in re.finditer(re.escape(fake), bytes(b))] if len(set(fake)) > 1 else []
            if 0 < len(hits) <= 12:
                for h in hits:
                    b[h:h + 4] = UPX_MAGIC
                changes.append('restored the "UPX!" mark in %d places (it had been replaced with %r)' % (len(hits), fake))
            else:
                b[off + 4:off + 8] = UPX_MAGIC
                for at in (len(b) - 36, len(b) - 44):
                    if at > 0:
                        b[at:at + 4] = UPX_MAGIC
                changes.append('restored the "UPX!" mark in the loader header and the trailer')
        # The pack header sits 36 bytes before the end (magic, 4 info bytes,
        # two checksums, u_len, c_len, u_file_size, ...).
        tail = bytes(b[-4096:])
        ph = tail.rfind(UPX_MAGIC)
        if ph >= 0 and ph + 28 <= len(tail):
            u_file_size = struct.unpack_from(e + 'I', tail, ph + 24)[0]
            fsz, bsz = struct.unpack_from(e + 'II', b, off + 16)
            if u_file_size and (fsz == 0 or bsz == 0 or fsz != u_file_size or bsz > u_file_size):
                struct.pack_into(e + 'II', b, off + 16, u_file_size, u_file_size)
                changes.append('restored the original-size fields the loader header had blanked (%d bytes)' % u_file_size)
    elif d[:2] == b'MZ':
        m = re.search(rb'\d\.\d\d\x00(.{4})[\x0b-\x10][\x01-\x60][\x02-\x0f][\x01-\x0a]', bytes(b[:4096]), re.S)
        if m and m.group(1) != UPX_MAGIC:
            b[m.start(1):m.end(1)] = UPX_MAGIC
            changes.append('restored the "UPX!" mark in the pack header (it had been replaced with %r)' % m.group(1))
        # upx only looks for its pack header when the first section is named
        # UPX0; renamed sections are the other common way to make it refuse.
        try:
            pe = struct.unpack_from('<I', b, 0x3c)[0]
            nsec = struct.unpack_from('<H', b, pe + 6)[0]
            table = pe + 24 + struct.unpack_from('<H', b, pe + 20)[0]
            entry = struct.unpack_from('<I', b, pe + 40)[0]
            secs = []
            for i in range(min(nsec, 8)):
                o = table + i * 40
                secs.append((o, bytes(b[o:o + 8]), struct.unpack_from('<IIII', b, o + 8)))   # vsize, vaddr, rawsize, rawptr
            if len(secs) >= 2 and secs[0][2][2] == 0 and secs[1][2][2] > 0 and entry >= secs[1][2][1] and not secs[0][1].startswith(b'UPX'):
                old = [x[1].rstrip(b'\0').decode('latin1') for x in secs[:2]]
                b[secs[0][0]:secs[0][0] + 8] = b'UPX0\0\0\0\0'
                b[secs[1][0]:secs[1][0] + 8] = b'UPX1\0\0\0\0'
                changes.append('restored the section names UPX0/UPX1 (they had been renamed to %s/%s)' % tuple(old))
        except (struct.error, IndexError):
            pass
    return bytes(b), changes


def upx(path, params, evidence=None):
    ev = evidence or upx_evidence(path)
    out = _out_path(path, params, '.unpacked')
    if os.path.exists(out):
        os.remove(out)
    res = {'success': True, 'packer': 'UPX', 'evidence': '; '.join(ev['why']) or 'none found, tried anyway'}
    r = _run(['upx', '-d', '-q', '-o', out, path], 150)
    changes = []
    def reason(proc):
        line = (proc.stderr or proc.stdout).strip().split('\n')[-1]
        return re.sub(r'^upx: .*?: (?=\w+Exception)', '', line)[:200]

    if r.returncode != 0 or not os.path.isfile(out):
        first_error = reason(r)
        if not ev['packed']:
            raise ToolError('this file is not UPX-packed (%s)' % (first_error or 'upx found nothing to unpack'),
                            hint='binary_info(path) says what it is and whether another packer is involved; unpack_binary(path) handles PyInstaller, AutoIt and appended payloads.')
        with open(path, 'rb') as f:
            fixed, changes = _repair_upx(f.read())
        if changes:
            tmp = out + '.repaired'
            with open(tmp, 'wb') as f:
                f.write(fixed)
            if os.path.exists(out):
                os.remove(out)
            r = _run(['upx', '-d', '-q', '-o', out, tmp], 150)
            if r.returncode == 0 and os.path.isfile(out):
                os.remove(tmp)
            else:
                res['repairedCopy'] = tmp
        if r.returncode != 0 or not os.path.isfile(out):
            last = reason(r)
            raise ToolError('UPX could not unpack this file: %s' % (last or first_error),
                            evidence=res['evidence'], repairsTried=changes or 'none applied (no known tampering pattern found)',
                            hint='The packer was modified beyond its header marks, or this is a different packer. Static unpacking stops here: '
                                 'analyse the loader stub (decompile function="entry") or look for the payload with extract_strings / hex_dump.')
    os.chmod(out, 0o644)
    res['unpackedPath'] = out
    res['packedSize'] = os.path.getsize(path)
    res['unpackedSize'] = os.path.getsize(out)
    res['sha256'] = core.sha256_of(out)
    if changes:
        res['repairs'] = changes
        res['note'] = 'The UPX headers had been altered so that `upx -d` refuses the file; they were restored on a copy and the copy unpacked. The original is untouched.'
    # Say what came out, so the next step is already the analysis itself.
    try:
        from . import info as inf
        look = inf.binary_info({'path': out, 'sections': False})
        if look.get('success'):
            res['unpacked'] = {k: look[k] for k in ('type', 'builtWith', 'linking', 'capabilities', 'indicators', 'hiddenStrings', 'findings', 'importCount') if look.get(k)}
    except Exception:  # noqa: BLE001
        pass
    res['next'] = 'Analyse %s (not the packed file, which only shows the loader): decompile(path="%s") shows main and the function list; extract_strings for all its text.' % (out, out)
    return res


# ---------------------------------------------------------------------------
# PyInstaller
# ---------------------------------------------------------------------------

def _stdlib():
    names = set(getattr(sys, 'stdlib_module_names', ()))
    names.update(('pyimod01_archive', 'pyimod02_importers', 'pyimod03_ctypes', 'pyimod04_pywin32', 'pyiboot01_bootstrap', 'struct',
                  '_pyi_rth_utils', 'pkg_resources', 'setuptools', '_distutils_hack', 'distutils', 'pyi_rth_inspect'))
    return names


def pyinstaller(path, det, params, called_from='unpack'):
    from . import managed
    budget = number(params, 'max_chars', 'maxChars', 'budgetChars', default=core.DEFAULT_BUDGET, lo=2000, hi=80000)
    base = re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(path))[:80]
    out = os.path.join(UNPACK_DIR, base + '_pyinstaller')
    mark = os.path.join(out, '.unpacked-from')
    sha = core.sha256_of(path)
    log = ''
    if not (os.path.isfile(mark) and open(mark).read().strip() == sha):
        shutil.rmtree(out, ignore_errors=True)
        work = out + '.work'
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(work, exist_ok=True)
        r = _run(['pyinstxtractor-ng', path], number(params, 'timeout', default=240, lo=30, hi=900), cwd=work)
        log = r.stdout + r.stderr
        made = [os.path.join(work, x) for x in os.listdir(work) if os.path.isdir(os.path.join(work, x))]
        if not made:
            shutil.rmtree(work, ignore_errors=True)
            raise ToolError('this looks like a PyInstaller bundle but it could not be extracted: %s' % log.strip()[-300:],
                            hint='The archive may be encrypted or damaged. extract_strings still shows the embedded names.')
        os.replace(made[0], out)
        shutil.rmtree(work, ignore_errors=True)
        try:
            open(os.path.join(out, '.extract.log'), 'w').write(log)
            open(mark, 'w').write(sha)
        except OSError:
            pass
    else:
        try:
            log = open(os.path.join(out, '.extract.log')).read()
        except OSError:
            log = ''
    res = {'success': True, 'packer': 'PyInstaller', 'file': path, 'extractedTo': out}
    m = re.search(r'Python version: ([\d.]+)', log)
    if m:
        res['python'] = m.group(1)
    entries = [e for e in re.findall(r'Possible entry point: (\S+)', log) if not re.match(r'(pyiboot|pyi_rth|pyimod)', e)]
    if not entries:
        entries = [f for f in sorted(os.listdir(out)) if f.endswith('.pyc') and not re.match(r'(pyiboot|pyi_rth|pyimod|struct\.)', f)]
    top = sorted(os.listdir(out))
    natives = [f for f in top if re.search(r'\.(so(\.[\d.]+)?|dll|pyd|dylib)$', f)]
    pyz = next((os.path.join(out, d) for d in top if d.endswith('_extracted') and os.path.isdir(os.path.join(out, d))), None)
    modules = set()
    if pyz:
        for dp, dn, fs in os.walk(pyz):
            rel = os.path.relpath(dp, pyz)
            for f in fs:
                if f.endswith('.pyc'):
                    name = (f[:-4] if rel == '.' else rel.split(os.sep)[0])
                    modules.add(name.split('.')[0])
            if rel == '.':
                modules.update(d for d in dn)
    third = sorted(m_ for m_ in modules if m_ not in _stdlib() and not m_.startswith('_'))
    res['entryScripts'] = entries
    if third:
        res['bundledPackages'] = ', '.join(third[:80])
    if natives:
        res['nativeLibraries'] = ', '.join(natives[:40])
    shown = []
    per = max(2500, int(budget * 0.8 / max(1, min(len(entries), 3))))
    for e in entries[:3]:
        pyc_path = os.path.join(out, e)
        if not os.path.isfile(pyc_path):
            continue
        src, complete, constants = managed.pyc_source(pyc_path)
        item = {'script': e}
        if src.strip():
            py = pyc_path[:-1] if pyc_path.endswith('.pyc') else pyc_path + '.py'
            try:
                open(py, 'w').write(src)
                item['sourceFile'] = py
            except OSError:
                pass
            item['source'], cut = clip(src, per, None)
            if cut:
                item['truncated'] = cut
        if not complete:
            item['incomplete'] = 'parts of this script could not be turned back into source; its strings and names follow'
            if constants:
                item['constants'], _ = clip('\n'.join(constants), 3000, None)
        shown.append(item)
    if shown:
        res['decompiled'] = shown
    res['next'] = ('Other modules are .pyc files under %s — decompile(path="<one>.pyc") turns any of them into source; '
                   'grep_code over the folder finds names and strings.' % out)
    return res


# ---------------------------------------------------------------------------
# AutoIt, overlays, installers
# ---------------------------------------------------------------------------

def autoit(path, params):
    try:
        from autoit_ripper import extract, AutoItVersion  # noqa: F401
    except ImportError:
        raise ToolError('this is a compiled AutoIt script, but the AutoIt extractor is not in this sandbox image — rebuild sandbox-runtime')
    with open(path, 'rb') as f:
        data = f.read()
    try:
        items = extract(data=data)
    except Exception as e:  # noqa: BLE001
        items = None
        err = str(e)
    else:
        err = ''
    if not items:
        raise ToolError('this is a compiled AutoIt script, but its contents could not be extracted%s' % (': ' + err if err else ''),
                        hint='extract_strings(path, encoding="utf-16le") often shows the script text of older AutoIt builds.')
    out = os.path.join(UNPACK_DIR, re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(path))[:80] + '_autoit')
    os.makedirs(out, exist_ok=True)
    files, script = [], None
    for name, content in items:
        safe = re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(str(name).replace('\\', '/'))) or 'item.bin'
        dest = os.path.join(out, safe)
        with open(dest, 'wb') as f:
            f.write(content if isinstance(content, bytes) else str(content).encode('utf-8', 'replace'))
        files.append('%s (%d bytes)' % (dest, len(content)))
        if safe.lower().endswith('.au3') and script is None:
            script = dest
    res = {'success': True, 'packer': 'AutoIt compiled script', 'extractedTo': out, 'files': files[:40]}
    if script:
        budget = number(params, 'max_chars', 'maxChars', default=core.DEFAULT_BUDGET, lo=2000, hi=80000)
        src = open(script, errors='replace').read()
        res['scriptFile'] = script
        res['source'], cut = clip(src, int(budget * 0.8), None)
        if cut:
            res['truncated'] = cut + ' The whole script is in %s.' % script
    return res


OVERLAY_KINDS = (
    (b'7z\xbc\xaf\x27\x1c', '7-Zip archive'), (b'PK\x03\x04', 'ZIP archive'), (b'Rar!\x1a\x07', 'RAR archive'),
    (b'MSCF', 'Microsoft cabinet'), (b'\x1f\x8b\x08', 'gzip stream'), (b'MZ', 'another Windows executable'),
    (b'\x7fELF', 'an ELF executable'), (b'\xd0\xcf\x11\xe0', 'OLE document / MSI'), (b'%PDF', 'PDF document'),
    (b'zlb\x1a', 'Inno Setup data'), (b'idska32\x1a', 'Inno Setup data'), (b'\xef\xbe\xad\xdeNullsoftInst', 'NSIS installer data'),
)


def overlay_of(path):
    """(offset, size) of data appended after the executable image, or None."""
    try:
        import lief
        lief.logging.disable()
        b = lief.parse(path)
    except Exception:  # noqa: BLE001
        return None
    if b is None:
        return None
    size = os.path.getsize(path)
    end = 0
    try:
        if b.format == lief.Binary.FORMATS.PE:
            for s in b.sections:
                end = max(end, s.pointerto_raw_data + s.sizeof_raw_data)
            # The certificate table lives after the sections and is not an overlay.
            try:
                sec = b.data_directory(lief.PE.DataDirectory.TYPES.CERTIFICATE_TABLE)
                if sec.rva and sec.rva >= end and sec.rva + sec.size >= size - 8:
                    size = sec.rva
            except Exception:  # noqa: BLE001
                pass
        elif b.format == lief.Binary.FORMATS.ELF:
            for s in b.segments:
                end = max(end, s.file_offset + s.physical_size)
            for s in b.sections:
                if s.type != lief.ELF.Section.TYPE.NOBITS:
                    end = max(end, s.file_offset + s.size)
            h = b.header
            end = max(end, h.section_header_offset + h.section_header_size * h.numberof_sections)
        else:
            return None
    except Exception:  # noqa: BLE001
        return None
    if end and size - end > 256:
        return end, size - end
    return None


def sniff(blob):
    for sig, name in OVERLAY_KINDS:
        if sig in blob[:64] if len(sig) > 8 else blob.startswith(sig):
            return name
    for sig, name in OVERLAY_KINDS:                 # NSIS / Inno keep a few bytes before their mark
        at = blob.find(sig, 0, 4096)
        if at > 0 and len(sig) >= 4 and name.endswith('data'):
            return name
    return None


def installer_kind(path):
    """A name when the file is an installer / self-extractor extract_archive opens."""
    with open(path, 'rb') as f:
        head = f.read(2 << 20)
    if b'Nullsoft.NSIS' in head or b'NullsoftInst' in head:
        return 'an NSIS installer'
    if b'Inno Setup Setup Data' in head or b'JR.Inno.Setup' in head or b'InnoSetupLdrWindow' in head:
        return 'an Inno Setup installer'
    if b'7-Zip.7zSfx' in head or b'7zS.sfx' in head or b'!@Install@!UTF-8!' in head:
        return 'a 7-Zip self-extracting archive'
    if b'WinRAR SFX' in head or b'WINRAR.SFX' in head:
        return 'a WinRAR self-extracting archive'
    if b'Wise Installation' in head:
        return 'a Wise installer'
    if b'InstallShield' in head and b'ISSetupStream' in head:
        return 'an InstallShield installer'
    return None


@core.guarded
def unpack_upx(params):
    path = core.locate(params)
    det = core.detect(path)
    if det.get('pyinstaller') or det['kind'] not in ('elf', 'pe', 'dotnet', 'macho', 'dos'):
        return _unpack(params)                  # not UPX's business: let the general tool say what it is
    return upx(path, params)


DE4DOT = '/opt/de4dot/de4dot.dll'


def dotnet_clean(path):
    """A .NET assembly through de4dot: the obfuscator is named, and its
    string encryption, proxy calls, control-flow mangling and junk names are
    undone as far as de4dot knows that obfuscator. Static: the assembly is
    rewritten, never run."""
    if not os.path.isfile(DE4DOT):
        raise ToolError('this is a .NET assembly — its code decompiles to source directly',
                        hint='decompile(path=...) writes it as C# source and saves embedded resources. (The .NET de-obfuscator is not in this sandbox image.)')
    env = dict(os.environ)
    home = os.path.join(core.WORKSPACE, '.cache', 'home')
    os.makedirs(home, exist_ok=True)
    env.update(DOTNET_ROLL_FORWARD='LatestMajor', DOTNET_CLI_TELEMETRY_OPTOUT='1', HOME=home, DOTNET_NOLOGO='1', COMPlus_EnableDiagnostics='0',
               DOTNET_gcHeapHardLimit='0x60000000', TMPDIR=os.path.join(core.WORKSPACE, '.cache'))
    dotnet = '/opt/dotnet/dotnet' if os.path.isfile('/opt/dotnet/dotnet') else 'dotnet'
    det = subprocess.run([dotnet, DE4DOT, '-d', path], capture_output=True, text=True, timeout=120, env=env, errors='replace')
    m = re.search(r'Detected (.+?) \(', det.stdout or '')
    name = (m.group(1).strip() if m else 'Unknown Obfuscator')
    out_dir = os.path.join(core.WORKSPACE, 'stages')
    os.makedirs(out_dir, exist_ok=True)
    stem, ext = os.path.splitext(re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(path)))
    out = os.path.join(out_dir, '%s-cleaned%s' % (stem, ext or '.exe'))
    run = subprocess.run([dotnet, DE4DOT, path, '-o', out], capture_output=True, text=True, timeout=300, env=env, errors='replace')
    log = [ln.strip() for ln in (run.stdout or '').splitlines() if ln.strip() and not ln.startswith(('de4dot v', 'Latest version'))]
    known = 'unknown' not in name.lower()
    if not os.path.isfile(out):
        res = {'success': True, 'file': path, 'obfuscator': name if known else 'none recognised',
               'note': 'de4dot could not rewrite this assembly (%s). Decompile it as it is.' % (' '.join(log[-2:])[:240] or 'no output'),
               'next': 'decompile(path="%s") writes it as C# source and saves embedded resources.' % path}
        return res
    res = {'success': True, 'file': path, 'obfuscator': name if known else 'none recognised',
           'cleanedFile': out, 'size': os.path.getsize(out), 'sha256': core.sha256_of(out)}
    if known:
        res['note'] = ('%s was recognised and undone as far as it can be done statically: encrypted strings decrypted, proxy calls and control-flow mangling removed, '
                       'unreadable names replaced by plain ones. Analyse the cleaned file; cite the ORIGINAL file\'s hash for the sample.' % name)
    else:
        res['note'] = ('No known obfuscator was recognised. The cleaned copy only has unreadable names replaced; if binary_info showed no obfuscator, the original decompiles just as well.')
    if log:
        res['log'] = log[-8:]
    res['next'] = 'decompile(path="%s") writes the cleaned assembly as C# source and saves its embedded resources.' % out
    return res


@core.guarded
def unpack(params):
    return _unpack(params)


def _unpack(params):
    path = core.locate(params)
    det = core.detect(path)
    kind = det['kind']
    if det.get('pyinstaller'):
        return pyinstaller(path, det, params)
    with open(path, 'rb') as f:
        head = f.read(8 << 20)
    if AUTOIT_MAGIC in head or b'AU3!EA06' in head or b'AU3!EA05' in head:
        return autoit(path, params)
    ev = upx_evidence(path) if kind in ('elf', 'pe', 'dotnet', 'macho', 'dos') else {'packed': False, 'why': []}
    if ev['packed']:
        return upx(path, params, ev)
    if kind in ('zip', 'jar', 'apk'):
        raise ToolError('this file is an archive, not a packed executable',
                        hint='extract_archive(path=...) opens it; for a jar or apk, decompile(path=...) gives its source directly.')
    if kind == 'dotnet':
        return dotnet_clean(path)
    if kind in ('pyc', 'java-class', 'dex'):
        raise ToolError('this file is bytecode, not a packed executable', hint='decompile(path=...) turns it into source.')
    inst = installer_kind(path) if kind in ('pe', 'dos') else None
    if inst:
        return {'success': True, 'packer': inst, 'unpacked': False,
                'next': 'extract_archive(path="%s") opens %s and lists the files it installs; analyse those.' % (path, inst)}
    ov = overlay_of(path) if kind in ('pe', 'elf') else None
    if ov:
        off, size = ov
        with open(path, 'rb') as f:
            f.seek(off)
            blob = f.read(size)
        out = _out_path(path, params, '.overlay')
        with open(out, 'wb') as f:
            f.write(blob)
        what = sniff(blob[:8192])
        res = {'success': True, 'packer': 'none recognised', 'overlay': {'offset': off, 'size': size, 'savedTo': out, 'looksLike': what or 'unknown data (possibly encrypted)'}}
        if what and 'archive' in what or what in ('Microsoft cabinet', 'NSIS installer data', 'Inno Setup data'):
            res['next'] = 'extract_archive(path="%s") opens the appended %s.' % (out, what)
        elif what and 'executable' in what:
            res['next'] = 'binary_info(path="%s") — the appended data is itself an executable.' % out
        else:
            res['next'] = 'hex_dump(path="%s") and extract_strings show what the appended data is; high entropy with no structure means it is encrypted and the loader code decrypts it.' % out
        return res
    if kind not in ('pe', 'elf', 'macho', 'dos'):
        raise ToolError('this file is not an executable (it looks like %s)' % kind, hint='extract_archive opens archives; binary_info describes executables.')
    return {'success': True, 'packer': 'none recognised', 'unpacked': False,
            'note': 'No UPX, PyInstaller, AutoIt, installer or appended payload was found. If binary_info still reports high-entropy sections and very few imports, '
                    'the file uses a packer or crypter that needs to run to unpack itself, which static tools cannot do.',
            'next': 'decompile(path, function="entry") shows the loader; extract_strings(path, decode=true) recovers XOR-hidden strings.'}
