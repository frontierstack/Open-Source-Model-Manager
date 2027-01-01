"""binary_info: what a file is, how it was built, whether it is packed, what
it can do, and which tool to use next — in one call."""
import hashlib
import math
import os
import re
import struct
import time
from collections import Counter

from . import core
from .core import ToolError, flag, number

PACKER_SECTIONS = {
    '.aspack': 'ASPack', '.adata': 'ASPack', '.themida': 'Themida', '.winlice': 'WinLicense', '.vmp0': 'VMProtect', '.vmp1': 'VMProtect',
    '.vmp2': 'VMProtect', '.enigma1': 'Enigma Protector', '.enigma2': 'Enigma Protector', '.petite': 'Petite', '.mpress1': 'MPRESS',
    '.mpress2': 'MPRESS', '.nsp0': 'NsPack', '.nsp1': 'NsPack', 'pec1': 'PECompact', 'pec2': 'PECompact', '.pec': 'PECompact',
    '.perplex': 'Perplex', '.shrink1': 'Shrinker', '.yp': "Y0da's Protector", '.taz': 'PESpin', '.packed': 'RLPack', '.rlpack': 'RLPack',
    '.spack': 'Simple Pack', '.svkp': 'SVKP', '.mew': 'MEW', 'mew': 'MEW', '.neolit': 'NeoLite', '.ccg': 'CCG', '_winzip_': 'WinZip SFX',
    '.sforce3': 'StarForce', '.wwpack': 'WWPack', 'pebundle': 'PEBundle', '.boom': 'Boomerang', '.obsidium': 'Obsidium',
    '.pelock': 'PELock', '.tsuarch': 'TSULoader', '.tsustub': 'TSULoader', '.rmnet': 'Ramnit (infector)', 'bitarts': 'Crunch/BitArts',
    '.arch': 'Alpha packer', '.nfo': 'kkrunchy', 'kkrunchy': 'kkrunchy', '.imrsiv': 'special loader', '.gentee': 'Gentee installer',
}
DOTNET_OBFUSCATORS = (
    (b'ConfusedByAttribute', 'ConfuserEx'), (b'ConfuserEx', 'ConfuserEx'), (b'SmartAssembly', 'SmartAssembly'),
    (b'DotfuscatorAttribute', 'Dotfuscator'), (b'Eziriz', '.NET Reactor'), (b'__$$$', '.NET Reactor'), (b'Babel.Obfuscator', 'Babel'),
    (b'BabelObfuscatorAttribute', 'Babel'), (b'ObfuscatedByGoliath', 'Goliath'), (b'Obfuscar', 'Obfuscar'), (b'cliSecureRT', 'Agile.NET'),
    (b'AgileDotNetRT', 'Agile.NET'), (b'DNGuard', 'DNGuard'), (b'KoiVM', 'KoiVM'), (b'Xenocode', 'Xenocode'), (b'CryptoObfuscator', 'Crypto Obfuscator'),
    (b'YanoAttribute', 'Yano'), (b'ZYXDNGuarder', 'DNGuard'), (b'NetGuard', 'NETGuard'),
)
# API name (lower case, A/W/Ex suffix removed) -> what having it lets the file do.
CAPABILITIES = (
    ('network', 'socket connect send recv sendto recvfrom bind listen accept wsastartup getaddrinfo gethostbyname inet_addr inet_pton '
                'internetopen internetopenurl internetconnect internetreadfile httpopenrequest httpsendrequest urldownloadtofile '
                'urldownloadtocachefile winhttpopen winhttpconnect winhttpsendrequest winhttpreadwinhttpreaddata dnsquery_a '
                'wsasocket curl_easy_perform ftpputfile ftpgetfile netshareenum'),
    ('runs other programs', 'createprocess createprocessasuser createprocesswithlogonw shellexecute winexec system execve execv execl execvp '
                            'popen fork posix_spawn wmic createprocessinternalw'),
    ('writes into other processes (injection)', 'virtualallocex writeprocessmemory createremotethread ntcreatethreadex rtlcreateuserthread '
                                                'queueuserapc setthreadcontext ntunmapviewofsection zwunmapviewofsection ntmapviewofsection '
                                                'ntwritevirtualmemory process_vm_writev ptrace setwindowshookex'),
    ('loads code at run time', 'loadlibrary getprocaddress ldrloaddll virtualalloc virtualprotect dlopen dlsym mmap mprotect '
                               'ntallocatevirtualmemory ntprotectvirtualmemory heapcreate'),
    ('persistence (registry, services, tasks)', 'regsetvalue regcreatekey regsetkeyvalue createservice startservice openscmanager '
                                                'changeserviceconfig shgetspecialfolderpath shgetfolderpath netscheduletaskadd '
                                                'writeprivateprofilestring movefilewithprogress'),
    ('looks for debuggers / analysis', 'isdebuggerpresent checkremotedebuggerpresent ntqueryinformationprocess outputdebugstring '
                                       'ntsetinformationthread gettickcount64 queryperformancecounter findwindow getforegroundwindow '
                                       'ntquerysysteminformation'),
    ('encryption', 'cryptacquirecontext cryptencrypt cryptdecrypt cryptgenkey cryptimportkey cryptderivekey crypthashdata cryptcreatehash '
                   'bcryptencrypt bcryptdecrypt bcryptgenrandom bcryptopenalgorithmprovider cryptunprotectdata cryptprotectdata '
                   'cryptstringtobinary cryptbinarytostring evp_encryptinit_ex evp_decryptinit_ex aes_set_encrypt_key'),
    ('keyboard / screen / clipboard capture', 'getasynckeystate getkeystate getkeyboardstate mapvirtualkey bitblt getdc getwindowdc '
                                              'createcompatiblebitmap getclipboarddata openclipboard setclipboarddata registerrawinputdevices'),
    ('lists or opens other processes', 'createtoolhelp32snapshot process32first process32next module32first openprocess readprocessmemory '
                                       'enumprocesses enumprocessmodules ntopenprocess getwindowthreadprocessid terminateprocess'),
    ('privileges / tokens', 'adjusttokenprivileges openprocesstoken lookupprivilegevalue impersonateloggedonuser duplicatetoken '
                            'createprocesstoken logonuser setuid setgid seteuid prctl capset'),
    ('file changes', 'deletefile movefile copyfile findfirstfile findnextfile setfileattributes createdirectory removedirectory unlink '
                     'rename chmod chown opendir readdir'),
)
_CAP = {}
for _label, _names in CAPABILITIES:
    for _n in _names.split():
        _CAP[_n] = _label


def entropy(b):
    if not b:
        return 0.0
    n = len(b)
    return round(-sum((v / n) * math.log2(v / n) for v in Counter(b).values()), 2)


def _api_key(name):
    n = name.split('!')[-1].split('@')[0].lstrip('_').lower()
    for suf in ('exw', 'exa', 'ex', 'w', 'a'):
        if n.endswith(suf) and n[:-len(suf)] in _CAP:
            return n[:-len(suf)]
    return n


def _hashes(path):
    md5, sha1, sha256 = hashlib.md5(), hashlib.sha1(), hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            md5.update(chunk)
            sha1.update(chunk)
            sha256.update(chunk)
    return md5.hexdigest(), sha1.hexdigest(), sha256.hexdigest()


def _language(raw, det, path, comment=''):
    """Best statement of what built this file."""
    if det.get('pyinstaller'):
        m = re.search(rb'python(\d)(\d{1,2})\.dll|libpython(\d)\.(\d{1,2})', raw)
        ver = ''
        if m:
            a = (m.group(1) or m.group(3)).decode()
            b = (m.group(2) or m.group(4)).decode()
            ver = ' (Python %s.%s)' % (a, b)
        return 'Python, bundled with PyInstaller' + ver
    if b'NUITKA_ONEFILE' in raw or b'__nuitka_binary_dir' in raw or b'Nuitka' in raw[:2 << 20] and b'nuitka' in raw:
        return 'Python, compiled with Nuitka'
    if det['kind'] == 'dotnet':
        m = re.search(rb'BSJB.{12}(v\d+\.\d+\.\d+)', raw, re.S)
        fw = re.search(rb'\.NETFramework,Version=v([\d.]+)|\.NETCoreApp,Version=v([\d.]+)', raw)
        s = '.NET (C# / VB.NET)'
        if fw:
            s += ', targets %s %s' % ('.NET Framework' if fw.group(1) else '.NET', (fw.group(1) or fw.group(2)).decode())
        elif m:
            s += ', runtime %s' % m.group(1).decode()
        return s
    try:
        from . import gosym
        if b'runtime.main' in raw or b'Go build ID:' in raw or b'\xff Go buildinf:' in raw:
            return 'Go' + (' (%s)' % gosym.version(path) if gosym.version(path) else '')
    except Exception:  # noqa: BLE001
        pass
    if b'/rustc/' in raw or b'rust_begin_unwind' in raw or b'core::panicking' in raw or b'rust_panic' in raw:
        m = re.search(rb'rustc version ([\d.]+)', raw)
        return 'Rust' + (' (rustc %s)' % m.group(1).decode() if m else '')
    if b'NimMain' in raw or b'@nimble' in raw or b'nimGC_' in raw:
        return 'Nim'
    if b'Borland' in raw or b'Embarcadero' in raw or b'TObject' in raw and b'System.SysUtils' in raw or b'@AbstractError' in raw:
        return 'Delphi / C++Builder'
    if b'AutoIt v3' in raw or b'AU3!EA06' in raw:
        return 'AutoIt (compiled script)'
    if b'Zig' in raw and b'zig-cache' in raw:
        return 'Zig'
    if b'__ZN' in raw[:8 << 20] or b'_ZSt' in raw or b'libstdc++' in raw or b'GLIBCXX' in raw or b'MSVCP' in raw.upper()[:4 << 20]:
        base = 'C++'
    else:
        base = 'C / C++'
    comp = ''
    m = re.search(rb'GCC: \(([^)]{0,60})\) ([\d.]+)', raw)
    if m:
        comp = 'GCC %s (%s)' % (m.group(2).decode(), m.group(1).decode('latin1'))
    elif b'clang version' in raw:
        m2 = re.search(rb'clang version ([\d.]+)', raw)
        comp = 'clang' + (' ' + m2.group(1).decode() if m2 else '')
    elif b'Mingw-w64 runtime' in raw or b'mingw' in raw.lower()[:1 << 20]:
        comp = 'MinGW-w64 GCC'
    elif det['kind'] == 'pe' and b'Rich' in raw[:1024]:
        comp = 'Microsoft Visual C++'
    elif b'uClibc' in raw:
        comp = 'uClibc toolchain'
    elif b'musl' in raw and det['kind'] == 'elf':
        comp = 'musl libc toolchain'
    if comment and not comp:
        comp = comment
    return base + (', ' + comp if comp else '')


def _embedded(raw, own_kind, skip_before=1024):
    """Other files inside this one: [(offset, what)]."""
    found = []
    for m in re.finditer(rb'MZ', raw[skip_before:skip_before + (96 << 20)]):
        at = m.start() + skip_before
        if at + 0x40 > len(raw):
            break
        lfa = struct.unpack_from('<I', raw, at + 0x3c)[0]
        if 0x40 <= lfa < 0x1000 and raw[at + lfa:at + lfa + 4] == b'PE\0\0':
            found.append((at, 'Windows executable'))
            if len(found) >= 6:
                break
    for m in re.finditer(rb'\x7fELF[\x01\x02][\x01\x02]\x01', raw[skip_before:skip_before + (96 << 20)]):
        at = m.start() + skip_before
        if at + 24 > len(raw) or any(raw[at + 9:at + 16]):
            continue                              # the bytes inside a loader's own header check, not a file
        e = '<' if raw[at + 5] == 1 else '>'
        e_type, e_machine, e_version = struct.unpack_from(e + 'HHI', raw, at + 16)
        if e_type in (1, 2, 3) and e_machine not in (0,) and e_version == 1:
            found.append((at, 'ELF executable'))
            if sum(1 for _o, w in found if w == 'ELF executable') >= 4:
                break
    for sig, what in ((b'7z\xbc\xaf\x27\x1c', '7-Zip archive'),
                      (b'Rar!\x1a\x07', 'RAR archive'), (b'MSCF\0\0\0\0', 'cabinet'), (b'PK\x03\x04\x14\x00', 'ZIP archive'),
                      (b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 'OLE / MSI'), (b'%PDF-1.', 'PDF')):
        at = raw.find(sig, skip_before)
        if at > 0:
            found.append((at, what))
    return sorted(found)[:10]


def exports_hint(raw):
    return raw[16:18] in (b'\x03\x00', b'\x00\x03')      # ELF e_type ET_DYN


def _sections_table(rows):
    lines = ['name          vaddr        vsize    rawsize  entropy  flags']
    for r in rows:
        lines.append('%-12s  %-10s  %7d  %7d  %5.2f    %s' % (r['name'][:12] or '(none)', r['vaddr'], r['vsize'], r['rawsize'], r['entropy'], ' '.join(r['flags'])))
    return '\n'.join(lines)


@core.guarded
def binary_info(params):
    from . import triage
    path, is_dir = triage.resolve_target(params)
    if is_dir:
        return triage.describe_folder(path, params)
    det = core.detect(path)
    if det['kind'] not in ('elf', 'pe', 'dotnet', 'macho', 'dos'):
        # Scripts, documents, shortcuts, archives, Java, data: one description each.
        return triage.describe_file(path, params)
    cap = number(params, 'max_items', 'maxItems', 'limit', default=250, lo=10, hi=5000)
    size = det['size']
    with open(path, 'rb') as f:
        raw = f.read(128 << 20)
    md5, sha1, sha256 = _hashes(path)
    info = {'success': True, 'file': path, 'size': size, 'sha256': sha256, 'sha1': sha1, 'md5': md5, 'entropy': entropy(raw[:32 << 20])}
    kind = det['kind']
    findings, nxt = [], []

    if kind not in ('elf', 'pe', 'dotnet', 'macho', 'dos'):
        names = {'jar': 'Java archive', 'apk': 'Android package', 'dex': 'Android DEX bytecode', 'java-class': 'Java class file',
                 'pyc': 'Python %s bytecode' % det.get('python', ''), 'zip': 'ZIP archive', 'script': 'script (%s)' % det.get('interpreter', ''),
                 'text': 'text file', 'data': 'unrecognised binary data'}
        info['type'] = names.get(kind, kind)
        if det.get('entries'):
            info['entries'] = det['entries']
        if kind in core.MANAGED_HINT:
            nxt.append('decompile(path="%s") turns it into source.' % path)
        elif kind == 'zip':
            nxt.append('extract_archive(path="%s") opens it.' % path)
        elif kind == 'data':
            emb = _embedded(raw, kind, 16)
            if emb:
                info['embeddedFiles'] = ['%s at offset %#x' % (w, o) for o, w in emb]
            nxt.append('hex_dump(path) shows the header; extract_strings(path) the readable text. If it is raw machine code, disassemble(path, arch=..., bits=...).')
            if info['entropy'] > 7.5:
                findings.append('entropy %.2f of 8: the content is compressed or encrypted' % info['entropy'])
        if findings:
            info['findings'] = findings
        info['next'] = nxt
        return info

    try:
        import lief
        lief.logging.disable()
        b = lief.parse(path)
    except Exception as e:  # noqa: BLE001
        b = None
        info['parseError'] = str(e)[:200]
    r2i = {}
    try:
        with core.R2(path, timeout=40) as r2:
            r2i = (r2.cmdj('ij', {}) or {}).get('bin', {}) or {}
            entries = r2.cmdj('iej', []) or []
            if entries and entries[0].get('vaddr'):
                info['entryPoint'] = hex(entries[0]['vaddr'])
    except ToolError:
        pass

    fmt = {'elf': 'ELF', 'pe': 'PE', 'dotnet': 'PE (.NET)', 'macho': 'Mach-O', 'dos': 'DOS MZ'}[kind]
    bits = det.get('bits') or r2i.get('bits')
    arch = r2i.get('arch') or det.get('arch') or '?'
    arch = {('x86', 64): 'x86-64', ('x86', 32): 'x86 (i386)', ('arm', 64): 'ARM64', ('arm', 32): 'ARM', ('cil', 32): 'x86', ('cil', 64): 'x86-64'}.get((arch, bits), arch)
    if det.get('endian') == 'big':
        arch += ' big-endian'
    kind_note = ' (DLL)' if det.get('dll') else ''
    if kind == 'elf' and not r2i.get('intrp') and r2i.get('pic') and not r2i.get('static') and exports_hint(raw):
        kind_note = ' (shared library)'
    info['type'] = '%s %s-bit %s%s' % (fmt, bits, arch, kind_note)
    info['builtWith'] = _language(raw, det, path, r2i.get('compiler') or '')
    link = 'statically linked' if r2i.get('static') else 'dynamically linked'
    is_go = info['builtWith'].startswith('Go')
    if is_go:
        info['linking'] = link + ', function names are recoverable from Go\'s own table even though symbols are stripped'
    elif kind == 'dotnet':
        info['linking'] = 'managed code (runs on the .NET runtime); type and method names are in the metadata'
    else:
        info['linking'] = link + (', stripped (no symbol names)' if r2i.get('stripped') else ', has symbols')
    if kind == 'elf':
        yn = lambda v: 'yes' if v else 'no'  # noqa: E731
        info['protections'] = 'PIE %s, NX %s, stack canary %s, RELRO %s' % (yn(r2i.get('pic')), yn(r2i.get('nx')), yn(r2i.get('canary')), r2i.get('relro') or 'none')
        if r2i.get('intrp'):
            info['interpreter'] = r2i['intrp']

    sections, imports, libs, exports = [], [], [], []
    if b is not None:
        try:
            for s in list(b.sections)[:60]:
                try:
                    content = bytes(s.content)
                except Exception:  # noqa: BLE001
                    content = b''
                vsize = int(getattr(s, 'virtual_size', 0) or s.size)
                rawsize = int(getattr(s, 'sizeof_raw_data', None) if getattr(s, 'sizeof_raw_data', None) is not None else s.size)
                flags = []
                perm = ''
                try:
                    if kind in ('pe', 'dotnet'):
                        ch = int(s.characteristics)
                        perm = ('r' if ch & 0x40000000 else '-') + ('w' if ch & 0x80000000 else '-') + ('x' if ch & 0x20000000 else '-')
                    elif kind == 'elf':
                        fl = int(s.flags)
                        perm = ('r' if fl & 2 else '-') + ('w' if fl & 1 else '-') + ('x' if fl & 4 else '-')
                except Exception:  # noqa: BLE001
                    perm = ''
                if kind == 'elf' and 'NOBITS' in str(getattr(s, 'type', '')):
                    content, rawsize = b'', 0       # .bss: no bytes in the file
                ent = entropy(content) if content else 0.0
                if perm:
                    flags.append(perm)
                if 'w' in perm and 'x' in perm:
                    flags.append('WRITABLE+EXECUTABLE')
                if ent >= 7.2 and len(content) > 2048:
                    flags.append('HIGH-ENTROPY')
                if rawsize == 0 and vsize > 4096 and 'x' in perm:
                    flags.append('EMPTY-ON-DISK')
                sections.append({'name': str(s.name), 'vaddr': hex(int(getattr(s, 'virtual_address', 0))), 'vsize': vsize, 'rawsize': rawsize, 'entropy': ent, 'flags': flags})
        except Exception:  # noqa: BLE001
            pass
        try:
            if kind in ('pe', 'dotnet'):
                for lib in b.imports:
                    libs.append(lib.name)
                    for e in lib.entries:
                        imports.append('%s!%s' % (lib.name, e.name or 'ordinal_%d' % e.ordinal))
            else:
                libs = [str(x) for x in b.libraries]
                for f in b.imported_functions:
                    nm = str(getattr(f, 'name', '') or '').split('@')[0]
                    if nm and nm not in imports:
                        imports.append(nm)
        except Exception:  # noqa: BLE001
            pass
        try:
            exports = [f.name for f in b.exported_functions if getattr(f, 'name', '')]
        except Exception:  # noqa: BLE001
            pass

    if flag(params, 'sections', default=True) and sections:
        shown_secs = [x for x in sections if x['name'] or x['vsize']]
        if kind == 'elf' and not flag(params, 'full', 'all'):
            # The linker's bookkeeping sections say nothing about behaviour.
            dull = re.compile(r'^\.(note\b.*|gnu\..*|dynsym|dynstr|rela?\..*|eh_frame.*|comment|shstrtab|symtab|strtab|init|fini|plt.*|got.*|dynamic|interp|hash|tm_clone_table|jcr|debug.*)$')
            keep = [x for x in shown_secs if not dull.match(x['name']) or any(f.isupper() for f in x['flags'][1:])]
            if len(keep) < len(shown_secs):
                info['sectionsNote'] = '%d standard linker sections left out (full=true shows all)' % (len(shown_secs) - len(keep))
            shown_secs = keep
        info['sections'] = _sections_table(shown_secs)

    # --- PE details -----------------------------------------------------
    if b is not None and kind in ('pe', 'dotnet'):
        try:
            ts = int(b.header.time_date_stamps)
            when = time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime(ts)) if 0 < ts < 0xF0000000 else 'unset'
            info['compiled'] = when
            if ts > time.time() + 86400 or (0 < ts < 946684800):
                findings.append('the compile time stamp (%s) is not plausible — it was altered or is a reproducible-build value' % when)
        except Exception:  # noqa: BLE001
            pass
        try:
            oh = b.optional_header
            info['subsystem'] = str(oh.subsystem).split('.')[-1].replace('WINDOWS_', '').lower()
            dc = int(oh.dll_characteristics)
            info['protections'] = 'ASLR %s, DEP %s, CFG %s, signed %s' % (
                'yes' if dc & 0x40 else 'no', 'yes' if dc & 0x100 else 'no', 'yes' if dc & 0x4000 else 'no',
                'yes' if list(getattr(b, 'signatures', []) or []) else 'no')
        except Exception:  # noqa: BLE001
            pass
        try:
            sigs = list(b.signatures)
            if sigs:
                names = []
                for sg in sigs[:2]:
                    for c in list(sg.certificates)[:6]:
                        subj = str(c.subject)
                        m = re.search(r'CN=([^,]+)', subj)
                        if m and m.group(1) not in names:
                            names.append(m.group(1))
                info['signedBy'] = ', '.join(names[:4]) or 'present'
                info['signatureNote'] = 'the certificate chain is listed, not verified'
        except Exception:  # noqa: BLE001
            pass
        try:
            import lief as _l
            info['imphash'] = _l.PE.get_imphash(b, _l.PE.IMPHASH_MODE.PEFILE)
        except Exception:  # noqa: BLE001
            pass
        try:
            if b.has_tls and list(b.tls.callbacks):
                info['tlsCallbacks'] = [hex(x) for x in list(b.tls.callbacks)[:8]]
                findings.append('TLS callbacks run before the entry point (%d) — code there executes first and is a common place for anti-debug checks' % len(list(b.tls.callbacks)))
        except Exception:  # noqa: BLE001
            pass
        try:
            if b.has_resources:
                rows = []

                def walk(node, trail, depth):
                    if depth > 4 or len(rows) > 400:
                        return
                    for ch in node.childs:
                        nm = ch.name if getattr(ch, 'has_name', False) else str(ch.id)
                        if getattr(ch, 'is_data', False) or type(ch).__name__ == 'ResourceData':
                            content = bytes(ch.content)
                            rows.append((trail + [nm], len(content), content[:8], entropy(content[:65536])))
                        else:
                            walk(ch, trail + [nm], depth + 1)
                walk(b.resources, [], 0)
                rtype = {'1': 'cursor', '2': 'bitmap', '3': 'icon', '4': 'menu', '5': 'dialog', '6': 'string', '9': 'accelerator', '10': 'RCDATA',
                         '11': 'message', '12': 'cursor group', '14': 'icon group', '16': 'version', '24': 'manifest'}
                tot = Counter()
                big = []
                for trail, ln, head, ent in rows:
                    t = rtype.get(trail[0], trail[0]) if trail else '?'
                    tot[t] += ln
                    if head[:2] == b'MZ':
                        big.append('%s/%s: %d bytes — an embedded Windows executable' % (t, '/'.join(trail[1:]), ln))
                        findings.append('an executable is stored in the resources (%s, %d bytes)' % ('/'.join(trail), ln))
                    elif ln > 40000 and t not in ('icon', 'bitmap', 'cursor'):
                        big.append('%s/%s: %d bytes, entropy %.2f%s' % (t, '/'.join(trail[1:]), ln, ent, ' (compressed or encrypted)' if ent > 7.3 else ''))
                info['resources'] = ', '.join('%s %d B' % kv for kv in tot.most_common(10))
                if big:
                    info['largeResources'] = big[:10]
        except Exception:  # noqa: BLE001
            pass

    # --- Packing --------------------------------------------------------
    from . import unpack as up
    packer = None
    ev = up.upx_evidence(path)
    if ev['packed']:
        packer = 'UPX' + ('' if ev['intact'] else ' with altered headers (plain `upx -d` refuses it)')
        info['packer'] = packer
        info['packerEvidence'] = '; '.join(ev['why'])
        nxt.append('unpack_binary(path="%s") — it restores altered UPX headers itself; analyse the unpacked file, this one only shows the loader.' % path)
    if not packer:
        for s in sections:
            hit = PACKER_SECTIONS.get(s['name'].lower().rstrip('\0'))
            if hit:
                packer = hit
                info['packer'] = hit
                info['packerEvidence'] = 'section named %s' % s['name']
                findings.append('%s is a commercial protector/packer: the real code is only visible after it runs, so static tools see the loader and encrypted data' % hit if hit not in ('WinZip SFX',) else hit)
                break
    if det.get('pyinstaller'):
        info['packer'] = 'PyInstaller bundle'
        nxt.append('unpack_binary(path="%s") extracts the bundle and decompiles its entry scripts.' % path)
    elif b'AU3!EA06' in raw or up.AUTOIT_MAGIC in raw:
        info['packer'] = 'AutoIt compiled script'
        nxt.append('unpack_binary(path="%s") recovers the AutoIt script.' % path)
    else:
        inst = up.installer_kind(path) if kind in ('pe', 'dos') else None
        if inst:
            info['packer'] = inst
            nxt.append('extract_archive(path="%s") lists and extracts what it installs.' % path)
    if kind == 'dotnet':
        obf = []
        for sig, name in DOTNET_OBFUSCATORS:
            if sig in raw and name not in obf:
                obf.append(name)
        if obf:
            info['obfuscator'] = ', '.join(obf)
            findings.append('.NET obfuscator marks found (%s): names and strings are scrambled until it is removed' % ', '.join(obf))
            nxt.append('unpack_binary(path="%s") removes the .NET obfuscation (strings decrypted, control flow and names restored); decompile the cleaned file it names.' % path)
        nxt.append('decompile(path="%s") writes the whole assembly as C# source and shows its entry point.' % path)

    high = [s for s in sections if 'HIGH-ENTROPY' in s['flags']]
    rwx = [s for s in sections if 'WRITABLE+EXECUTABLE' in s['flags']]
    few_imports = len(imports) <= 12 and not r2i.get('static') and kind != 'dotnet'
    if not info.get('packer') and (high and (few_imports or any('x' in ' '.join(s['flags'][:1]) for s in high))):
        info['packer'] = 'unknown — likely packed or encrypted'
        info['packerEvidence'] = 'high-entropy section(s) %s%s' % (', '.join(s['name'] for s in high[:4]), ' and only %d imports' % len(imports) if few_imports else '')
        nxt.append('unpack_binary(path) checks for appended payloads; decompile(path, function="entry") shows the loader that unpacks it.')
    if rwx and not info.get('packer', '').startswith('UPX'):
        findings.append('section(s) %s are writable and executable at once — typical of self-modifying or unpacking code' % ', '.join(s['name'] for s in rwx[:4]))
    info['likelyPacked'] = bool(info.get('packer')) and 'installer' not in str(info.get('packer')) and 'bundle' not in str(info.get('packer'))

    # --- Imports / exports ---------------------------------------------
    if imports and flag(params, 'imports', default=True):
        caps = {}
        for imp in imports:
            label = _CAP.get(_api_key(imp))
            if label:
                nm = imp.split('!')[-1]
                caps.setdefault(label, [])
                if nm not in caps[label]:
                    caps[label].append(nm)
        if caps and is_go:
            info['importsNote'] = 'Go programs import only what the Go runtime needs and look up everything else at run time, so this list says little about behaviour; search the strings and the function names instead.'
        elif caps:
            info['capabilities'] = {k: ', '.join(v[:14]) + (' …' if len(v) > 14 else '') for k, v in caps.items()}
        info['importCount'] = len(imports)
        if kind in ('pe', 'dotnet'):
            by = {}
            for imp in imports:
                lib, nm = imp.split('!', 1)
                by.setdefault(lib, []).append(nm)
            per = max(6, cap // max(1, len(by)))
            info['imports'] = ['%s (%d): %s%s' % (lib, len(v), ', '.join(v[:per]), ' …' if len(v) > per else '') for lib, v in by.items()][:40]
        else:
            info['imports'] = ', '.join(imports[:cap]) + (' … %d more' % (len(imports) - cap) if len(imports) > cap else '')
            if libs:
                info['libraries'] = ', '.join(libs[:30])
    elif kind in ('pe', 'elf') and not imports:
        info['importCount'] = 0
        if not r2i.get('static'):
            findings.append('no imports at all — the file resolves what it needs at run time (packed, or shellcode-like)')
    if exports and flag(params, 'exports', default=True):
        info['exportCount'] = len(exports)
        info['exports'] = ', '.join(exports[:min(cap, 120)]) + (' … %d more' % (len(exports) - min(cap, 120)) if len(exports) > min(cap, 120) else '')
    if flag(params, 'symbols') and b is not None:
        try:
            syms = [s.name for s in b.symbols if getattr(s, 'name', '')]
            info['symbolCount'] = len(syms)
            info['symbols'] = ', '.join(syms[:cap])
        except Exception:  # noqa: BLE001
            pass

    # --- Overlay / embedded --------------------------------------------
    ov = up.overlay_of(path) if kind in ('pe', 'elf') else None
    if ov and not det.get('pyinstaller') and not str(info.get('packer', '')).startswith('UPX'):
        off, osz = ov
        what = up.sniff(raw[off:off + 8192]) if off < len(raw) else None
        info['overlay'] = '%d bytes appended after the executable at offset %#x%s' % (osz, off, ' — looks like %s' % what if what else ' — entropy %.2f' % entropy(raw[off:off + 65536]))
        if osz > 4096 and 'installer' not in str(info.get('packer', '')):
            findings.append('data is appended to the file (%d bytes): droppers keep their payload there' % osz)
            nxt.append('unpack_binary(path) saves the appended data as its own file and says what it is.')
    emb = [(o, w) for o, w in _embedded(raw, kind) if not (ov and o == ov[0])]
    if emb and kind == 'dotnet':
        # .NET keeps satellite and resource assemblies inside the file; decompile lists
        # them by name (embeddedResources) and writes them out, which says more than an offset.
        n_pe = sum(1 for _o, w in emb if w == 'Windows executable')
        if n_pe:
            info['embeddedFiles'] = '%d embedded .NET resource file(s) with an executable header — decompile(path) names them and saves them to its source folder' % n_pe
    elif emb and not det.get('pyinstaller') and info.get('builtWith', '')[:2] != 'Go':
        info['embeddedFiles'] = ['%s at offset %#x' % (w, o) for o, w in emb[:8]]

    # Where it points: indicators from its strings, and strings it hides.
    if flag(params, 'strings', 'indicators', default=True) and not info.get('likelyPacked') and size <= (64 << 20):
        try:
            from . import strings as st
            iocs, hidden = st.quick_look(path)
            if is_go or kind == 'dotnet':
                # Library code brings hundreds of paths and doc links; keep what points outward.
                iocs = {k: v for k, v in iocs.items() if k in ('urls', 'ipAddresses', 'domains', 'registryKeys', 'commands', 'cryptoWallets')}
            if iocs:
                info['indicators'] = iocs
            if hidden:
                info['hiddenStrings'] = ['%s  (XOR 0x%02x, file offset %#x)' % (t, k, o) for o, k, t in hidden[:25]]
                findings.append('strings are hidden with a one-byte XOR (key %s) and were decoded — see hiddenStrings; that is usually the configuration (C2, paths, commands)' % ', '.join(sorted({'0x%02x' % k for _o, k, _t in hidden})))
        except Exception:  # noqa: BLE001 — the structural report stands without it
            pass
    elif info.get('likelyPacked'):
        info['indicatorsNote'] = 'not extracted: the file is packed, so its strings are the packer\'s. Unpack first.'
    # Known families, tools and packers (YARA Forge core rules).
    try:
        from . import flare
        hits = flare.yara_lines(path)
        if hits:
            info['knownAs'] = hits
            findings.append('matches %d detection rule%s for known malware or tools (knownAs): a lead to confirm in the code, not a verdict by itself' % (len(hits), '' if len(hits) == 1 else 's'))
    except Exception:  # noqa: BLE001
        pass
    if findings:
        info['findings'] = findings
    lang = info.get('builtWith', '')
    if not nxt:
        if lang.startswith('Go'):
            nxt.append('decompile(path, list=true) lists the author\'s own packages; decompile(path, function="main.main") starts at the program\'s main.')
        elif r2i.get('stripped'):
            nxt.append('decompile(path) — shows main and the function list (call lists included); extract_strings(path, decode=true) for hidden strings.')
        else:
            nxt.append('decompile(path) shows main and the function list; decompile(path, functions=[...]) reads several at once.')
    # What it can do, with the code that does it — for files capa reads in reasonable time.
    try:
        from . import flare
        if flare.available() and kind in ('pe', 'dotnet', 'elf') and size <= (40 << 20):
            if info.get('likelyPacked') or info.get('packer'):
                nxt.append('If it cannot be unpacked statically: emulate(path="%s") runs it on an emulated processor and saves the code it unpacks in memory.' % path if kind == 'pe' else
                           'capabilities(path) once it is unpacked.')
            else:
                nxt.append('capabilities(path="%s") lists what the code can do (network, injection, persistence, encryption…) with the function addresses to read.' % path)
    except Exception:  # noqa: BLE001
        pass
    info['next'] = nxt
    return info
