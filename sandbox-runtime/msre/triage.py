"""Triage: what a file or a whole folder is, and where to start.

binary_info hands everything that is not a native program to this module, and
every folder. The aim is that the first call on any supplied sample answers
"what is this, which parts are the author's own, what is only a stock runtime,
and which tool reads each part" — for installers that unpack into hundreds of
files, scripts, Office documents, PDFs, shortcuts, Java and Electron programs
alike.
"""
import hashlib
import json
import os
import re
import struct

from . import core, strings as S
from .core import ToolError

MAX_WALK = 25000
TEXT_SCAN = 3 << 20

SCRIPT_EXT = {'.js', '.mjs', '.cjs', '.jse', '.ps1', '.psm1', '.vbs', '.vbe', '.wsf', '.hta', '.bat', '.cmd', '.py', '.pyw', '.sh',
              '.php', '.pl', '.rb', '.lua', '.au3', '.sct', '.vba', '.bas', '.jsx', '.ts'}
ARCHIVE_MAGIC = (
    (b'7z\xbc\xaf\x27\x1c', '7-Zip archive'), (b'Rar!\x1a\x07', 'RAR archive'), (b'\x1f\x8b', 'gzip data'), (b'MSCF', 'cabinet'),
    (b'BZh', 'bzip2 data'), (b'\xfd7zXZ\x00', 'xz data'), (b'\x28\xb5\x2f\xfd', 'zstd data'), (b'ISc(', 'InstallShield cabinet'),
    (b'!<arch>\n', 'ar / deb archive'), (b'\xed\xab\xee\xdb', 'RPM package'), (b'xar!', 'xar / pkg archive'),
)
MEDIA_MAGIC = (
    (b'\x89PNG', 'PNG image'), (b'\xff\xd8\xff', 'JPEG image'), (b'GIF8', 'GIF image'), (b'RIFF', 'RIFF media'), (b'OggS', 'Ogg audio'),
    (b'ID3', 'MP3 audio'), (b'\x00\x00\x01\x00', 'icon'), (b'BM', 'bitmap'), (b'wOFF', 'web font'), (b'wOF2', 'web font'),
    (b'\x00\x01\x00\x00\x00', 'TrueType font'), (b'OTTO', 'OpenType font'), (b'fLaC', 'FLAC audio'), (b'\x1a\x45\xdf\xa3', 'video'),
)
# Folders and files that are a stock runtime, not the author's code.
RUNTIMES = (
    ('Electron runtime', re.compile(r'(?:^|/)(?:chrome_\d+_percent\.pak|resources\.pak|icudtl\.dat|v8_context_snapshot\.bin|snapshot_blob\.bin|ffmpeg\.dll|'
                                    r'libEGL\.dll|libGLESv2\.dll|d3dcompiler_47\.dll|vk_swiftshader(?:_icd)?\.(?:dll|json)|vulkan-1\.dll|dxcompiler\.dll|dxil\.dll|'
                                    r'LICENSES\.chromium\.html|LICENSE\.electron\.txt|locales/[\w-]+\.pak|chrome-sandbox|libffmpeg\.so|libvk_swiftshader\.so)$', re.I)),
    ('bundled Java runtime', re.compile(r'(?:^|/)(?:jre|jdk|runtime|java)[^/]*/(?:bin|lib|conf|legal)/|(?:^|/)lib/modules$|(?:^|/)bin/(?:java|javaw|keytool)\.exe$', re.I)),
    ('Node.js packages (node_modules)', re.compile(r'(?:^|/)node_modules/', re.I)),
    ('bundled Python runtime', re.compile(r'(?:^|/)(?:python\d+\.dll|python\d*\.zip|base_library\.zip|Lib/site-packages/|lib/python\d\.\d+/|_internal/[^/]+\.(?:pyd|dll)$)', re.I)),
    ('Qt / VC / .NET runtime libraries', re.compile(r'(?:^|/)(?:Qt\d\w+\.dll|msvcp\d+\.dll|vcruntime\d+(?:_\d)?\.dll|api-ms-win-[\w-]+\.dll|ucrtbase\.dll|'
                                                   r'System\.[\w.]+\.dll|Microsoft\.(?:CSharp|VisualBasic|Win32)[\w.]*\.dll|mscorlib\.dll|netstandard\.dll|'
                                                   r'coreclr\.dll|clrjit\.dll|hostfxr\.dll|hostpolicy\.dll)$', re.I)),
    ('installer plug-ins', re.compile(r'(?:^|/)\$PLUGINSDIR/(?:System|StdUtils|nsis7z|nsDialogs|UserInfo|nsExec|SpiderBanner|WinShell|LangDLL|InstallOptions|modern-wizard\.bmp)[\w.]*$', re.I)),
)


def _entropy_of_file(path, size):
    from .info import entropy
    with open(path, 'rb') as f:
        if size <= (4 << 20):
            return entropy(f.read())
        a = f.read(1 << 20)
        f.seek(size // 2)
        b = f.read(1 << 20)
        f.seek(max(0, size - (1 << 20)))
        c = f.read(1 << 20)
    return entropy(a + b + c)


def _is_asar(head):
    if len(head) < 26 or head[:4] != b'\x04\0\0\0':
        return False
    return head[16:25] == b'{"files":'


def classify(path, rel=None, size=None):
    """Cheap: (kind, label) from the first bytes and the name."""
    if size is None:
        size = os.path.getsize(path)
    name = os.path.basename(path)
    ext = os.path.splitext(name)[1].lower()
    try:
        with open(path, 'rb') as f:
            head = f.read(4096)
    except OSError:
        return 'unreadable', 'unreadable file'
    if not head:
        return 'empty', 'empty file'
    if head[:2] == b'MZ':
        det = core.detect(path) if size < (600 << 20) else {'kind': 'pe'}
        if det.get('pyinstaller'):
            return 'program', 'Windows program (PyInstaller bundle)'
        if det.get('kind') == 'dotnet':
            return 'dotnet', '.NET program' if not det.get('dll') else '.NET library'
        return 'program', 'Windows %s%s' % ('library (DLL)' if det.get('dll') else 'program', ' %s-bit' % det['bits'] if det.get('bits') else '')
    if head[:4] == b'\x7fELF':
        return 'program', 'Linux program (ELF)'
    if head[:4] in (b'\xfe\xed\xfa\xce', b'\xfe\xed\xfa\xcf', b'\xce\xfa\xed\xfe', b'\xcf\xfa\xed\xfe'):
        return 'program', 'macOS program (Mach-O)'
    if head[:4] == b'\xca\xfe\xba\xbe':
        return ('java', 'Java class file') if len(head) >= 8 and struct.unpack_from('>I', head, 4)[0] >= 40 else ('program', 'macOS program (universal)')
    if head[:4] == b'dex\n':
        return 'java', 'Android DEX bytecode'
    if head[:7] == b'\x4c\x00\x00\x00\x01\x14\x02':
        return 'lnk', 'Windows shortcut (.lnk)'
    if head[:8] == b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1':
        if ext in ('.msi', '.msp', '.msm'):
            return 'msi', 'Windows Installer package'
        if ext == '.msg':
            return 'email', 'Outlook message'
        return 'office', 'Office document (OLE)'
    if head[:5] == b'%PDF-' or b'%PDF-' in head[:1024]:
        return 'pdf', 'PDF document'
    if head[:5] == b'{\\rtf':
        return 'office', 'RTF document'
    if head[:16] == b'\xe4\x52\x5c\x7b\x8c\xd8\xa7\x4d\xae\xb1\x53\x78\xd0\x29\x96\xd3':
        return 'office', 'OneNote document'
    if _is_asar(head):
        return 'asar', 'Electron application archive (asar)'
    if head[:2] == b'PK' and head[2:4] in (b'\x03\x04', b'\x05\x06', b'\x07\x08'):
        if ext in ('.jar', '.war', '.ear', '.apk', '.aar', '.xapk'):
            return 'java', 'Android package' if ext in ('.apk', '.xapk') else 'Java archive'
        if ext in ('.docx', '.docm', '.dotm', '.xlsx', '.xlsm', '.xlsb', '.xltm', '.pptx', '.pptm', '.ppsm', '.potm'):
            return 'office', 'Office document (%s)' % ext[1:]
        if size < (400 << 20):
            det = core.detect(path)
            if det['kind'] in ('jar', 'apk'):
                return 'java', 'Android package' if det['kind'] == 'apk' else 'Java archive'
        return 'archive', 'ZIP archive'
    for magic, label in ARCHIVE_MAGIC:
        if head.startswith(magic):
            return 'archive', label
    if head[257:262] == b'ustar' or ext in ('.iso', '.img', '.vhd', '.vhdx', '.vmdk', '.tar', '.wim', '.dmg', '.cab'):
        return 'archive', 'disk image / archive (%s)' % (ext[1:] or 'tar')
    if len(head) >= 16 and head[2:4] == b'\r\n' and struct.unpack_from('<H', head, 0)[0] in core.PYC_MAGIC:
        return 'java', 'Python bytecode (.pyc)'
    if head[:16] == b'SQLite format 3\0':
        return 'data-known', 'SQLite database'
    for magic, label in MEDIA_MAGIC:
        if head.startswith(magic):
            return 'media', label
    sample = head[:2048]
    wide = len(sample) >= 64 and sample[1::2].count(0) > len(sample) // 2 * 0.8
    printable = sum(1 for b in sample if 32 <= b < 127 or b in (9, 10, 13)) / len(sample)
    if printable > 0.9 or wide or head[:3] == b'\xef\xbb\xbf' or head[:2] in (b'\xff\xfe', b'\xfe\xff'):
        low = sample.decode('latin1').lower().replace('\0', '')
        if ext in ('.eml',) or re.match(r'(?:received|return-path|from|delivered-to|mime-version):', low):
            return 'email', 'e-mail message'
        if ext in SCRIPT_EXT or low.startswith('#!'):
            return 'script', 'script (%s)' % (ext[1:] or 'shell')
        if ext in ('.html', '.htm', '.svg', '.xhtml', '.xml', '.xsl') or re.search(r'<(?:html|svg|script|!doctype)', low):
            return 'html', 'HTML / SVG / XML page'
        if ext in ('.json', '.yml', '.yaml', '.ini', '.cfg', '.conf', '.toml', '.properties', '.config', '.env', '.plist', '.reg', '.inf', '.url', '.desktop'):
            return 'config', 'configuration (%s)' % ext[1:]
        if re.search(r'-----begin [a-z ]+-----', low):
            return 'config', 'PEM key / certificate'
        return 'text', 'text file'
    if ext in ('.pak', '.dat', '.bin', '.pack', '.db', '.idx', '.res') and size < 4096:
        return 'data', 'small data file'
    return 'data', 'binary data'


def runtime_of(rel):
    r = rel.replace('\\', '/')
    for label, rx in RUNTIMES:
        if rx.search(r):
            return label
    return None


# ---------------------------------------------------------------------------
# Single-file details for the kinds binary_info did not cover
# ---------------------------------------------------------------------------

def _lnk(path):
    """Target, arguments and icon of a Windows shortcut (MS-SHLLINK)."""
    with open(path, 'rb') as f:
        b = f.read(1 << 20)
    out = {}
    try:
        flags = struct.unpack_from('<I', b, 0x14)[0]
        out['showCommand'] = {1: 'normal', 3: 'maximized', 7: 'minimized (hidden from view)'}.get(struct.unpack_from('<I', b, 0x3c)[0], 'other')
        pos = 0x4c
        if flags & 0x01:                                   # LinkTargetIDList
            pos += 2 + struct.unpack_from('<H', b, pos)[0]
        if flags & 0x02:                                   # LinkInfo
            size = struct.unpack_from('<I', b, pos)[0]
            li = b[pos:pos + size]
            if len(li) >= 0x1c:
                lbp = struct.unpack_from('<I', li, 0x10)[0]
                if lbp and lbp < len(li):
                    out['localPath'] = li[lbp:li.index(b'\0', lbp)].decode('latin1', 'replace')
            pos += size
        uni = bool(flags & 0x80)
        for bit, key in ((0x04, 'description'), (0x08, 'relativePath'), (0x10, 'workingDir'), (0x20, 'arguments'), (0x40, 'icon')):
            if flags & bit:
                n = struct.unpack_from('<H', b, pos)[0]
                pos += 2
                raw = b[pos:pos + n * (2 if uni else 1)]
                pos += n * (2 if uni else 1)
                out[key] = raw.decode('utf-16-le' if uni else 'latin1', 'replace')
    except (struct.error, ValueError):
        out['parseNote'] = 'the shortcut is malformed after the fields shown'
    target = out.get('localPath') or out.get('relativePath') or ''
    args = out.get('arguments', '')
    findings = []
    if re.search(r'(?:cmd|powershell|pwsh|mshta|wscript|cscript|rundll32|regsvr32|msiexec|certutil|bitsadmin|curl|conhost|forfiles|explorer)(?:\.exe)?$', target, re.I):
        findings.append('the shortcut starts a system program (%s) with its own arguments: that is how shortcuts deliver code' % os.path.basename(target))
    if len(args) > 200:
        findings.append('very long arguments (%d chars)' % len(args))
    if args.strip() != args and len(args) - len(args.lstrip()) > 20:
        findings.append('arguments are padded with spaces to hide them in the Properties dialog')
    return out, findings


def _pdf(path):
    with open(path, 'rb') as f:
        b = f.read(64 << 20)
    counts = {}
    for key in (b'/JavaScript', b'/JS', b'/OpenAction', b'/AA', b'/Launch', b'/EmbeddedFile', b'/URI', b'/SubmitForm', b'/GoToR', b'/RichMedia', b'/ObjStm', b'/Encrypt', b'/XFA'):
        n = len(re.findall(re.escape(key) + rb'(?![A-Za-z])', b))
        if n:
            counts[key.decode()] = n
    uris = []
    for m in re.finditer(rb'/URI\s*\(((?:[^()\\]|\\.){4,400})\)', b):
        u = m.group(1).decode('latin1')
        if u not in uris:
            uris.append(u)
    findings = []
    if counts.get('/JavaScript') or counts.get('/JS'):
        findings.append('contains JavaScript')
    if counts.get('/Launch'):
        findings.append('has a Launch action (starts a program)')
    if counts.get('/EmbeddedFile'):
        findings.append('carries embedded files')
    if (counts.get('/OpenAction') or counts.get('/AA')) and (counts.get('/JavaScript') or counts.get('/JS') or counts.get('/Launch') or counts.get('/URI')):
        findings.append('an action runs when the document is opened')
    if counts.get('/ObjStm'):
        findings.append('objects are packed in compressed streams: keywords inside them are not counted here')
    return {'keywords': counts, 'links': uris[:25]}, findings


def _pdf_deep(path, out_dir, limit=40000):
    """What a keyword count cannot see: script text, embedded files and links
    inside compressed object streams (pypdf decodes them)."""
    info, findings = {}, []
    try:
        import logging
        logging.getLogger('pypdf').setLevel(logging.CRITICAL)
        from pypdf import PdfReader
        from pypdf.generic import IndirectObject
        reader = PdfReader(path, strict=False)
        if reader.is_encrypted:
            try:
                reader.decrypt('')
            except Exception:  # noqa: BLE001
                info['encrypted'] = 'the PDF is password-protected; its objects could not be read'
                return info, findings
        size = int(reader.trailer.get('/Size', 0) or 0)
    except Exception as e:  # noqa: BLE001
        return {'objectScan': 'could not be parsed (%s)' % str(e)[:100]}, findings
    scripts, uris, launches, files = [], [], [], []

    def text_of(v):
        try:
            v = v.get_object() if hasattr(v, 'get_object') else v
            if hasattr(v, 'get_data'):
                return v.get_data().decode('latin1', 'replace')
            return str(v)
        except Exception:  # noqa: BLE001
            return ''
    for n in range(1, min(size, limit)):
        try:
            obj = reader.get_object(IndirectObject(n, 0, reader))
        except Exception:  # noqa: BLE001
            continue
        if not hasattr(obj, 'get'):
            continue
        try:
            if '/JS' in obj:
                t = text_of(obj['/JS'])
                if t.strip() and t not in scripts:
                    scripts.append(t)
            if '/URI' in obj and not hasattr(obj['/URI'], 'keys'):
                u = str(obj['/URI'])
                if u not in uris:
                    uris.append(u)
            if str(obj.get('/S', '')) == '/Launch':
                launches.append(str(obj.get('/F', obj.get('/Win', '')))[:300])
            if '/EF' in obj:
                name = str(obj.get('/UF', obj.get('/F', 'embedded')))
                ef = obj['/EF'].get_object() if hasattr(obj['/EF'], 'get_object') else obj['/EF']
                stream = ef.get('/F') or ef.get('/UF')
                data = stream.get_object().get_data() if stream is not None else b''
                if data:
                    os.makedirs(os.path.join(out_dir, 'embedded'), exist_ok=True)
                    safe = re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(name))[:80] or 'embedded'
                    fp = os.path.join(out_dir, 'embedded', safe)
                    with open(fp, 'wb') as f:
                        f.write(data)
                    files.append({'name': name, 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'savedTo': fp})
        except Exception:  # noqa: BLE001
            continue
    try:
        for name, blobs in (reader.attachments or {}).items():
            for data in (blobs if isinstance(blobs, list) else [blobs]):
                digest = hashlib.sha256(data).hexdigest()
                if not data or any(f['sha256'] == digest for f in files):
                    continue
                os.makedirs(os.path.join(out_dir, 'embedded'), exist_ok=True)
                safe = re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(str(name)))[:80] or 'embedded'
                fp = os.path.join(out_dir, 'embedded', safe)
                with open(fp, 'wb') as f:
                    f.write(data)
                files.append({'name': str(name), 'size': len(data), 'sha256': digest, 'savedTo': fp})
    except Exception:  # noqa: BLE001
        pass
    if scripts:
        os.makedirs(out_dir, exist_ok=True)
        saved = []
        for i, t in enumerate(scripts[:20], 1):
            fp = os.path.join(out_dir, 'pdf-script-%d.js' % i)
            with open(fp, 'w', encoding='utf-8') as f:
                f.write(t)
            saved.append({'file': fp, 'chars': len(t), 'starts': t.strip()[:160]})
        info['scripts'] = saved
        findings.append('%d JavaScript action%s (saved as files)' % (len(scripts), '' if len(scripts) == 1 else 's'))
    if uris:
        info['links'] = uris[:40]
    if launches:
        info['launchActions'] = launches[:10]
        findings.append('Launch action: the document asks the viewer to start a program')
    if files:
        info['embeddedFiles'] = files[:20]
        findings.append('%d embedded file%s (saved)' % (len(files), '' if len(files) == 1 else 's'))
    return info, findings


def _onenote(path, out_dir):
    """Files embedded in a OneNote section (.one): each sits in a
    FileDataStoreObject, a GUID followed by its length and the bytes."""
    guid = bytes.fromhex('e716e3bd65261145a4c48d4d0b7a9eac')
    with open(path, 'rb') as f:
        b = f.read(256 << 20)
    out, pos = [], 0
    while len(out) < 60:
        i = b.find(guid, pos)
        if i < 0:
            break
        pos = i + 16
        try:
            size = struct.unpack_from('<Q', b, i + 16)[0]
        except struct.error:
            break
        data = b[i + 36:i + 36 + size]
        if not (0 < size <= len(b)) or len(data) != size:
            continue
        os.makedirs(out_dir, exist_ok=True)
        head = data[:8]
        ext = ('exe' if head[:2] == b'MZ' else 'png' if head[:4] == b'\x89PNG' else 'jpg' if head[:3] == b'\xff\xd8\xff' else 'zip' if head[:2] == b'PK' else
               'lnk' if head[:4] == b'\x4c\0\0\0' else 'hta' if b'<hta' in data[:400].lower() or b'<script' in data[:400].lower() else
               'txt' if sum(1 for c in data[:400] if 32 <= c < 127 or c in (9, 10, 13)) > 0.9 * min(len(data), 400) else 'bin')
        fp = os.path.join(out_dir, 'embedded-%d.%s' % (len(out) + 1, ext))
        with open(fp, 'wb') as f:
            f.write(data)
        kind, label = classify(fp, size=size)
        out.append({'file': fp, 'size': size, 'sha256': hashlib.sha256(data).hexdigest(), 'type': label, 'kind': kind})
    return out


def _rtf(path, out_dir):
    info, findings = {}, []
    try:
        from oletools.rtfobj import RtfObjParser
        with open(path, 'rb') as f:
            data = f.read(64 << 20)
        rp = RtfObjParser(data)
        rp.parse()
    except Exception as e:  # noqa: BLE001
        return {'objectScan': 'could not be parsed (%s)' % str(e)[:100]}, findings
    objs = []
    for i, o in enumerate(rp.objects[:40], 1):
        entry = {'offset': hex(o.start)}
        raw = None
        if getattr(o, 'is_package', False):
            entry.update(kind='embedded file (OLE Package)', name=str(o.filename), sourcePath=str(getattr(o, 'src_path', '')), tempPath=str(getattr(o, 'temp_path', '')))
            raw = o.olepkgdata
        elif getattr(o, 'is_ole', False):
            cname = o.class_name.decode('latin1', 'replace') if isinstance(o.class_name, bytes) else str(o.class_name)
            entry.update(kind='OLE object', className=cname)
            raw = o.oledata
            if re.search(r'equation', cname, re.I):
                findings.append('an Equation Editor object: the classic exploit carrier (CVE-2017-11882 / CVE-2018-0802); its data is shellcode, not a formula')
            if getattr(o, 'clsid', None):
                entry['clsid'] = str(o.clsid)
                if getattr(o, 'clsid_desc', None):
                    entry['clsidMeans'] = str(o.clsid_desc)[:160]
        else:
            entry.update(kind='object data (not a well-formed OLE object)')
            raw = getattr(o, 'rawdata', None)
        if raw:
            os.makedirs(out_dir, exist_ok=True)
            safe = re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(str(entry.get('name') or 'object-%d.bin' % i).replace('\\', '/')))[:80]
            fp = os.path.join(out_dir, safe)
            with open(fp, 'wb') as f:
                f.write(raw)
            entry.update(savedTo=fp, size=len(raw), sha256=hashlib.sha256(raw).hexdigest())
        objs.append(entry)
    if objs:
        info['objects'] = objs
        if any(e.get('kind', '').startswith('embedded file') for e in objs):
            findings.append('carries embedded files (saved): run binary_info on them')
    return info, findings


def _office(path, out_dir):
    info, findings = {}, []
    # Password-protected documents: Excel's built-in default password opens
    # most "protected" malicious workbooks; a password the user gave is tried too.
    try:
        import msoffcrypto
        with open(path, 'rb') as f:
            of = msoffcrypto.OfficeFile(f)
            if of.is_encrypted():
                opened = None
                for pw in [x for x in (_office_password, 'VelvetSweatshop', 'infected', 'malware', '1234', '123456', 'password') if x]:
                    try:
                        of.load_key(password=pw)
                        os.makedirs(out_dir, exist_ok=True)
                        dec = os.path.join(out_dir, 'decrypted-' + re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(path)))
                        with open(dec, 'wb') as o:
                            of.decrypt(o)
                        opened = (pw, dec)
                        break
                    except Exception:  # noqa: BLE001
                        continue
                if opened:
                    info['encrypted'] = 'password-protected; opened with the password "%s"; decrypted copy: %s' % opened
                    path = opened[1]
                else:
                    info['encrypted'] = 'password-protected and none of the usual passwords opened it'
                    findings.append('the document is encrypted: call binary_info again with password="…" when the password is known (it is often in the e-mail or page that delivered the file)')
                    return info, findings
    except Exception:  # noqa: BLE001 — not an OLE/OOXML container msoffcrypto reads
        pass
    try:
        from oletools.olevba import VBA_Parser
        vp = VBA_Parser(path)
    except Exception as e:  # noqa: BLE001 — RTF / OneNote / damaged files
        return {'macroCheck': 'could not be opened as an Office file (%s)' % str(e)[:120]}, findings
    try:
        if vp.detect_vba_macros():
            mods = []
            os.makedirs(out_dir, exist_ok=True)
            for (_f, _stream, vba_name, code) in vp.extract_macros():
                if not (code or '').strip():
                    continue
                safe = re.sub(r'[^A-Za-z0-9._-]+', '_', vba_name or 'module')[:60] or 'module'
                p = os.path.join(out_dir, safe if safe.lower().endswith(('.bas', '.cls', '.vba', '.frm')) else safe + '.vba')
                with open(p, 'w', encoding='utf-8') as f:
                    f.write(code)
                mods.append({'module': vba_name, 'lines': code.count('\n') + 1, 'file': p})
            info['macros'] = mods
            kinds = {}
            for kind, keyword, desc in vp.analyze_macros():
                kinds.setdefault(kind, []).append('%s (%s)' % (keyword, desc) if kind != 'IOC' else keyword)
            for k in ('AutoExec', 'Suspicious', 'IOC', 'Hex String', 'Base64 String', 'Dridex String', 'VBA obfuscated Strings'):
                if kinds.get(k):
                    info[{'AutoExec': 'runsAutomatically', 'Suspicious': 'suspiciousKeywords', 'IOC': 'indicatorsInMacros'}.get(k, k)] = kinds[k][:20]
            findings.append('has VBA macros (%d module%s)%s' % (len(mods), '' if len(mods) == 1 else 's', ' that run when the document opens' if kinds.get('AutoExec') else ''))
        else:
            info['macros'] = 'none'
        try:
            if vp.detect_xlm_macros():
                findings.append('has Excel 4.0 (XLM) macros')
                info['xlmMacros'] = [str(x)[:200] for x in (vp.xlm_macros or [])[:30]]
        except Exception:  # noqa: BLE001
            pass
    finally:
        try:
            vp.close()
        except Exception:  # noqa: BLE001
            pass
    # Excel 4.0 macro sheets: the formulas are run through an emulator that
    # resolves CHAR()/FORMULA()/concatenation chains into the calls they make.
    try:
        xlm = '/opt/retools/bin/xlmdeobfuscator'
        if os.path.isfile(xlm) and (info.get('xlmMacros') or re.search(r'\.(?:xls[mb]?|xlt[mx]?|slk)$', path, re.I)):
            import subprocess
            env = dict(os.environ)
            env['HOME'] = os.path.join(core.WORKSPACE, '.cache', 'home')
            os.makedirs(env['HOME'], exist_ok=True)
            r = subprocess.run([xlm, '--file', path, '--no-indent', '--timeout', '60', '--output-formula-format', '[[CELL-ADDR]] [[INT-FORMULA]]'],
                               capture_output=True, text=True, timeout=120, env=env, errors='replace')
            lines = [ln.strip() for ln in (r.stdout or '').splitlines() if re.match(r'^\$?[A-Z]{1,3}\$?\d+\b|^[A-Z]+\d+ ', ln.strip())]
            if lines:
                os.makedirs(out_dir, exist_ok=True)
                fp = os.path.join(out_dir, 'xlm-macros-deobfuscated.txt')
                with open(fp, 'w', encoding='utf-8') as f:
                    f.write('\n'.join(lines))
                info['xlmDeobfuscated'] = {'file': fp, 'formulas': len(lines), 'calls': [ln[:220] for ln in lines if re.search(r'\b(?:EXEC|CALL|REGISTER|URLDownloadToFile|ShellExecute|RUN|FOPEN|FWRITE|HALT)\b', ln, re.I)][:25]}
                findings.append('Excel 4.0 macros, resolved to the calls they make (%d formulas)' % len(lines))
                iocs = S.find_iocs(lines)
                if iocs:
                    info['indicatorsInMacros'] = sorted(set((info.get('indicatorsInMacros') or []) + [v for vals in iocs.values() for v in vals]))[:40]
    except Exception:  # noqa: BLE001
        pass
    # External relationships (remote template injection) in OOXML.
    try:
        import zipfile
        if zipfile.is_zipfile(path):
            ext_targets = []
            with zipfile.ZipFile(path) as z:
                for n in z.namelist():
                    if n.endswith('.rels'):
                        for m in re.finditer(rb'Target="([^"]+)"[^>]*TargetMode="External"|TargetMode="External"[^>]*Target="([^"]+)"', z.read(n)):
                            t = (m.group(1) or m.group(2)).decode('latin1')
                            if t not in ext_targets:
                                ext_targets.append(t)
                emb = [n for n in z.namelist() if re.search(r'(?:embeddings/|oleObject|activeX/.*\.bin$)', n, re.I)]
            if ext_targets:
                info['externalTargets'] = ext_targets[:20]
                if any(re.search(r'\.(?:dotm?|docm|rtf|hta|sct|xsl|wsf|js|vbs|ps1|exe|dll)(?:[?#]|$)|^(?:mhtml|ms-msdt|search-ms|file):', t, re.I) for t in ext_targets):
                    findings.append('loads a remote template or object when opened')
            if emb:
                info['embeddedObjects'] = emb[:20]
    except Exception:  # noqa: BLE001
        pass
    return info, findings


_office_password = None


def _text_of(path, limit=TEXT_SCAN):
    with open(path, 'rb') as f:
        raw = f.read(limit)
    from .script import _as_text
    return _as_text(raw) or raw.decode('latin1')


def describe_file(path, params=None):
    """binary_info for a file that is not a native program."""
    global _office_password
    _office_password = core.pick(params or {}, 'password', 'pass') or None
    size = os.path.getsize(path)
    kind, label = classify(path, size=size)
    h = {n: hashlib.new(n) for n in ('md5', 'sha1', 'sha256')}
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            for x in h.values():
                x.update(chunk)
    info = {'success': True, 'file': path, 'size': size, 'sha256': h['sha256'].hexdigest(), 'sha1': h['sha1'].hexdigest(), 'md5': h['md5'].hexdigest(),
            'type': label}
    findings, nxt = [], []
    if kind == 'java':
        nxt.append('decompile(path="%s") turns it into source and shows the entry point.' % path)
    elif kind == 'asar':
        nxt.append('extract_archive(path="%s") unpacks the application\'s JavaScript; then binary_info on the folder it names.' % path)
    elif kind == 'archive':
        nxt.append('extract_archive(path="%s") opens it; then binary_info(path=<the folder it extracted to>) says where to start.' % path)
    elif kind == 'msi':
        nxt.append('inspect_msi(path="%s"): custom actions, the payloads they run, registry writes and installed files in one call.' % path)
    elif kind == 'email':
        nxt.append('read_email_file(path="%s"): headers, body, links and attachments.' % path)
    elif kind == 'lnk':
        fields, findings = _lnk(path)
        info['shortcut'] = fields
        cmdline = ' '.join(x for x in (fields.get('localPath') or fields.get('relativePath'), fields.get('arguments')) if x)
        iocs = S.find_iocs([cmdline])
        if iocs:
            info['indicators'] = iocs
        if fields.get('arguments') and re.search(r'-e(?:nc)?\s|frombase64|\^|%\w+:~|[A-Za-z0-9+/]{60,}', fields['arguments'], re.I):
            out = core.out_dir_for(path)
            p = os.path.join(out, 'shortcut-command.txt')
            with open(p, 'w', encoding='utf-8') as f:
                f.write(cmdline)
            nxt.append('deobfuscate_script(path="%s") decodes the command line the shortcut runs.' % p)
        nxt.append('The command above is what runs when the shortcut is opened: follow the file or address it names.')
    elif kind == 'pdf':
        fields, findings = _pdf(path)
        info.update(fields)
        deep, more = _pdf_deep(path, core.out_dir_for(path))
        for k, v in deep.items():
            if k == 'links':
                info['links'] = sorted(set((info.get('links') or []) + v))[:40]
            else:
                info[k] = v
        findings = list(dict.fromkeys(findings + more))
        if deep.get('scripts'):
            nxt.append('deobfuscate_script(path="%s") for the script inside the PDF.' % deep['scripts'][0]['file'])
        if deep.get('embeddedFiles'):
            nxt.append('binary_info(path="%s") for the file embedded in the PDF.' % deep['embeddedFiles'][0]['savedTo'])
        nxt.append('read_pdf(path) for the visible text (what the reader is told to do: a link to click, a password, a QR code).')
    elif kind == 'office' and label == 'OneNote document':
        emb = _onenote(path, os.path.join(core.out_dir_for(path), 'embedded'))
        info['embeddedFiles'] = [{k: v for k, v in e.items() if k != 'kind'} for e in emb]
        risky = [e for e in emb if e['kind'] in ('script', 'html', 'lnk', 'program', 'dotnet', 'archive', 'msi')]
        if risky:
            findings.append('%d embedded file%s that run when the reader double-clicks the "button" on the page (the pictures only hide them)' % (len(risky), '' if len(risky) == 1 else 's'))
            nxt.append('binary_info(path="%s") for the embedded file.' % risky[0]['file'])
        elif not emb:
            nxt.append('extract_strings(path) for its text: no embedded file was found.')
    elif kind == 'office' and label == 'RTF document':
        fields, findings = _rtf(path, os.path.join(core.out_dir_for(path), 'objects'))
        info.update(fields)
        saved = [o['savedTo'] for o in (fields.get('objects') or []) if o.get('savedTo')]
        if saved:
            nxt.append('binary_info(path="%s") for the object inside; for an Equation Editor object, emulate(path=…, shellcode=true, arch="x86") or disassemble it.' % saved[0])
        nxt.append('extract_strings(path) for URLs and commands in the document text.')
    elif kind == 'office':
        fields, findings = _office(path, os.path.join(core.out_dir_for(path), 'macros'))
        info.update(fields)
        if isinstance(fields.get('macros'), list) and fields['macros']:
            nxt.append('read_file the macro files listed in `macros`; deobfuscate_script(path=<one of them>) when strings are built from Chr() or base64.')
        else:
            nxt.append('extract_archive(path) opens a .docx/.xlsx/.pptx as the zip it is (look at *.rels and embeddings/); extract_strings(path) for an old .doc/.xls/.rtf.')
    elif kind in ('script', 'html', 'text', 'config'):
        text = _text_of(path)
        from . import script
        info['language'] = script.language(path, text)
        info['lines'] = text.count('\n') + 1
        signs = script.obfuscation_score(text)
        if signs:
            findings.append('obfuscated: ' + '; '.join(signs))
        iocs = S.find_iocs([ln for ln in text.split('\n') if len(ln) < 4000][:40000])
        if iocs:
            info['indicators'] = {k: v[:15] for k, v in iocs.items()}
        beh = script.behaviour_lines(text, per_group=3)
        if beh:
            info['whatItDoes'] = beh
        if signs or kind == 'html' and re.search(r'<script', text, re.I):
            nxt.append('deobfuscate_script(path="%s") writes out the hidden strings and decoded layers.' % path)
        nxt.append('read_file(filePath="%s") to read it%s.' % (path, '' if size < 200000 else ' (large: grep_code for the lines you need)'))
    else:
        ent = _entropy_of_file(path, size)
        info['entropy'] = ent
        from .info import _embedded
        with open(path, 'rb') as f:
            raw = f.read(32 << 20)
        emb = _embedded(raw, 'data', 16)
        if emb:
            info['embeddedFiles'] = ['%s at offset %#x' % (w, o) for o, w in emb[:12]]
        if ent > 7.5 and not emb:
            findings.append('entropy %.2f of 8: encrypted or compressed. The key and the method are in the code that READS this file, not in the file' % ent)
            nxt.append('grep_code for "%s" in the code beside it to find the routine that opens it, then reproduce that routine in run_python (pycryptodome, cryptography, brotli, zlib and lzma are installed).' % os.path.basename(path))
        nxt.append('hex_dump(path) shows the header; extract_strings(path) the readable text.')
    try:
        from . import flare
        hits = flare.yara_lines(path) if size <= (64 << 20) else None
        if hits:
            info['knownAs'] = hits
            findings.append('matches %d detection rule%s for known malware or tools (knownAs): a lead to confirm, not a verdict by itself' % (len(hits), '' if len(hits) == 1 else 's'))
    except Exception:  # noqa: BLE001
        pass
    if findings:
        info['findings'] = findings
    info['next'] = nxt
    return info


# ---------------------------------------------------------------------------
# A folder: usually what an installer or archive unpacked into
# ---------------------------------------------------------------------------

def _weight(kind, rel, size, note):
    base = {'script': 70, 'lnk': 85, 'html': 45, 'java': 75, 'dotnet': 72, 'program': 65, 'office': 70, 'msi': 68, 'asar': 80, 'archive': 55,
            'pdf': 40, 'email': 50, 'config': 35, 'data': 20, 'text': 15}.get(kind, 0)
    low = rel.lower()
    if '.asar.extracted/' in low and kind == 'script':
        base += 25
    if re.search(r'(?:^|/)(?:main|index|launcher|loader|start|setup|install|run|app|preload|background)\w*\.\w+$', low):
        base += 6
    if note:
        base += 15
    if re.search(r'(?:^|/)(?:license|licence|readme|changelog|copying|notice|authors)[\w.-]*$', low) or low.endswith(('.md', '.map', '.d.ts', '.txt', '.css')):
        base -= 40
    if kind == 'program' and low.endswith('.dll'):
        base -= 8
    return base


def describe_folder(path, params=None):
    root = os.path.abspath(path)
    rows, runtime, kinds = [], {}, {}
    total, count, capped = 0, 0, False
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        for name in sorted(filenames):
            full = os.path.join(dirpath, name)
            if os.path.islink(full):
                continue
            count += 1
            if count > MAX_WALK:
                capped = True
                break
            rel = os.path.relpath(full, root).replace(os.sep, '/')
            try:
                size = os.path.getsize(full)
            except OSError:
                continue
            total += size
            rt = runtime_of(rel)
            if rt:
                r = runtime.setdefault(rt, [0, 0])
                r[0] += 1
                r[1] += size
                continue
            kind, label = classify(full, rel, size)
            kinds[label] = kinds.get(label, 0) + 1
            if kind in ('media', 'empty', 'unreadable', 'data-known'):
                continue
            rows.append([kind, label, rel, full, size, ''])
        if capped:
            break

    # An Electron folder: the big program beside resources/app.asar is the stock runtime too.
    electron = 'Electron runtime' in runtime
    has_jre = 'bundled Java runtime' in runtime
    for row in rows:
        kind, _label, rel, full, size, _ = row
        low = rel.lower()
        if electron and kind == 'program' and size > (60 << 20) and '/' not in rel:
            row[5] = 'skip'
            runtime['Electron runtime'][0] += 1
            runtime['Electron runtime'][1] += size
        elif electron and re.search(r'(?:^|/)resources/elevate\.exe$', low):
            row[5] = 'skip'
        elif kind == 'asar' and os.path.isdir(full + '.extracted'):
            row[5] = 'skip'           # already unpacked next to it
    rows = [r for r in rows if r[5] != 'skip']

    # Look closer at the candidates that are cheap to read.
    from . import script
    indicators_src = []
    for row in rows:
        kind, _label, rel, full, size, _ = row
        if kind in ('script', 'html') and size <= TEXT_SCAN:
            try:
                text = _text_of(full)
            except OSError:
                continue
            signs = script.obfuscation_score(text)
            if signs:
                row[5] = 'obfuscated (%s)' % signs[0]
            indicators_src += [ln for ln in text.split('\n') if len(ln) < 3000][:8000]
        elif kind in ('config', 'text') and size <= (256 << 10):
            try:
                indicators_src += [ln for ln in _text_of(full).split('\n') if len(ln) < 3000][:2000]
            except OSError:
                pass
        elif kind == 'data' and size >= 4096:
            try:
                ent = _entropy_of_file(full, size)
            except OSError:
                continue
            if ent > 7.5:
                row[5] = 'encrypted or compressed (entropy %.2f)' % ent
                row[0] = 'blob'
        elif kind == 'lnk':
            try:
                fields, _f = _lnk(full)
                row[5] = 'runs: ' + ' '.join(x for x in (fields.get('localPath') or fields.get('relativePath'), fields.get('arguments')) if x)[:200]
            except OSError:
                pass

    def next_for(kind, full):
        return {
            'script': 'deobfuscate_script(path="%s")' if True else '',
            'html': 'deobfuscate_script(path="%s")', 'java': 'decompile(path="%s")', 'dotnet': 'decompile(path="%s")',
            'program': 'binary_info(path="%s")', 'office': 'binary_info(path="%s")', 'pdf': 'binary_info(path="%s")', 'lnk': 'binary_info(path="%s")',
            'msi': 'inspect_msi(path="%s")', 'asar': 'extract_archive(path="%s")', 'archive': 'extract_archive(path="%s")',
            'email': 'read_email_file(path="%s")', 'blob': 'binary_info(path="%s")', 'config': 'read_file(filePath="%s")', 'text': 'read_file(filePath="%s")',
            'data': 'binary_info(path="%s")',
        }.get(kind, 'binary_info(path="%s")') % full

    ranked = sorted(rows, key=lambda r: (-(_weight(r[0] if r[0] != 'blob' else 'data', r[2], r[4], r[5]) + (40 if r[0] == 'blob' else 0)), r[2]))
    limit = 14
    try:
        limit = int((params or {}).get('max_items') or 14)
    except (TypeError, ValueError):
        pass
    limit = max(6, min(limit, 60))
    start = []
    for kind, label, rel, full, size, note in ranked[:limit]:
        item = {'path': full, 'type': label, 'size': size, 'next': next_for(kind, full)}
        if kind == 'script' and not note:
            item['next'] = 'read_file(filePath="%s")' % full
        if kind == 'blob':
            item['next'] = 'grep_code(pattern="%s", directory="%s") finds the code that reads it; reproduce that routine in run_python' % (re.escape(os.path.basename(rel)), root)
        if note:
            item['note'] = note
        start.append(item)

    info = {'success': True, 'folder': root, 'files': count, 'bytes': total}
    if capped:
        info['note'] = 'only the first %d files were looked at' % MAX_WALK
    if electron:
        info['whatThisIs'] = ('An Electron application: a stock Chromium/Node runtime plus the author\'s JavaScript in resources/app.asar'
                              '%s. The JavaScript decides everything; the big .exe only hosts it.' % (' (unpacked to resources/app.asar.extracted/)' if any('.asar.extracted/' in r[2] for r in rows) else ' — extract_archive it first'))
    elif has_jre and any(r[0] == 'java' for r in rows):
        info['whatThisIs'] = 'A Java program shipped with its own Java runtime: the .jar is the program, the runtime folder is stock.'
    elif 'bundled Python runtime' in runtime:
        info['whatThisIs'] = 'A program shipped with a Python runtime: look for the author\'s .py / .pyc files or a PyInstaller archive.'
    if runtime:
        info['stockRuntimeSkipped'] = ['%s: %d files, %.0f MB — not the author\'s code, do not analyse' % (k, v[0], v[1] / 1048576) for k, v in runtime.items()]
    info['fileTypes'] = dict(sorted(kinds.items(), key=lambda kv: -kv[1])[:14])
    info['startHere'] = start
    blobs = [r for r in rows if r[0] == 'blob']
    if blobs:
        info['encryptedData'] = ['%s (%.1f MB): the key and method are in the code that reads it — grep_code for "%s"' % (r[3], r[4] / 1048576, os.path.basename(r[2])) for r in blobs[:6]]
    iocs = S.find_iocs(indicators_src)
    if iocs:
        info['indicatorsInScripts'] = {k: v[:12] for k, v in iocs.items()}
    if len(ranked) > limit:
        info['moreFiles'] = '%d more files of interest not listed (max_items raises the list; list_directory shows everything).' % (len(ranked) - limit)
    info['next'] = ['Work down startHere in order; each entry names its call. When one stage reveals the next (a dropped file, a decrypted archive, an address), run binary_info on that and continue.']
    return info


def resolve_target(params):
    """(path, is_dir) for binary_info, which also accepts a folder."""
    raw = core.pick(params, 'path', 'filePath', 'file', 'binary', 'input', 'target', 'directory', 'dir', 'folder')
    if raw:
        p = raw if os.path.isabs(raw) else os.path.join(core.WORKSPACE, raw)
        if os.path.isdir(p):
            return p, True
    return core.locate(params), False
