"""Capability detection, family rules, decoded strings and emulation.

Four tools that sit in their own Python environments in the sandbox image so
their pinned dependencies never touch the rest:

  /opt/flare      capa (what a program can do, with the code that does it),
                  FLOSS (strings built on the stack or decoded at run time),
                  YARA with the YARA Forge core rules (families, packers)
  /opt/speakeasy  Speakeasy, a Windows user-mode emulator: runs a program or
                  shellcode on an emulated CPU with emulated Windows APIs.

Emulation is not execution: nothing of the sample runs on a real processor,
there is no network and no real file system behind it. It shows what the code
WOULD call, decrypt and write, which is how a packed or self-decrypting sample
gives up its next stage without being run.
"""
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import zipfile
import zlib

from . import core, strings as S
from .core import ToolError, flag, number, pick

FLARE = '/opt/flare'
SPEAKEASY = '/opt/speakeasy'
CAPA_RULES = FLARE + '/share/capa-rules'
CAPA_SIGS = FLARE + '/share/capa-sigs'
YARA_RULES = FLARE + '/share/yara/core.yarc'
CACHE = os.path.join(core.WORKSPACE, '.cache', 'flare')

# capa namespaces, most telling first: the order of the result.
NAMESPACE_ORDER = ('communication', 'impact', 'collection', 'persistence', 'anti-analysis', 'load-code', 'host-interaction/process/inject',
                   'data-manipulation/encryption', 'data-manipulation/encoding', 'executable', 'host-interaction', 'data-manipulation',
                   'linking', 'targeting', 'nursery', 'internal', 'lib', 'compiler')


def available(which='flare'):
    return os.path.isfile((FLARE if which == 'flare' else SPEAKEASY) + '/bin/python')


def _env():
    os.makedirs(CACHE, exist_ok=True)
    home = os.path.join(core.WORKSPACE, '.cache', 'home')
    os.makedirs(home, exist_ok=True)
    e = dict(os.environ)
    e.update(XDG_CACHE_HOME=CACHE, HOME=home, PYTHONWARNINGS='ignore', TMPDIR=CACHE)
    return e


def _cache_path(path, kind):
    os.makedirs(os.path.join(core.WORKSPACE, '.cache', 're'), exist_ok=True)
    return os.path.join(core.WORKSPACE, '.cache', 're', '%s-%s.json' % (core.sha256_of(path)[:24], kind))


# ---------------------------------------------------------------------------
# YARA
# ---------------------------------------------------------------------------

_YARA_SNIPPET = r'''
import sys, json, yara
r = yara.load(sys.argv[1])
out = []
try:
    for m in r.match(sys.argv[2], timeout=int(sys.argv[3]), fast=True):
        meta = m.meta or {}
        out.append({"rule": m.rule, "description": str(meta.get("description") or "")[:200], "author": str(meta.get("author") or "")[:60],
                    "source": str(meta.get("reference") or meta.get("source_url") or "")[:160], "tags": list(m.tags)[:8],
                    "score": meta.get("score"), "malware": str(meta.get("malware_family") or meta.get("malware") or "")[:60]})
except yara.TimeoutError:
    out.append({"rule": "(scan timed out)"})
print(json.dumps(out))
'''


def yara_scan(path, timeout=25):
    """[{rule, description, ...}] from the bundled rules; [] when nothing matches
    or the rules are not in the image."""
    if not available() or not os.path.isfile(YARA_RULES):
        return None
    if os.path.getsize(path) > (256 << 20):
        return None
    try:
        r = subprocess.run([FLARE + '/bin/python', '-c', _YARA_SNIPPET, YARA_RULES, path, str(timeout)], capture_output=True, text=True,
                           timeout=timeout + 15, env=_env())
        return json.loads(r.stdout or '[]')
    except (subprocess.TimeoutExpired, ValueError, OSError):
        return None


def yara_lines(path):
    hits = yara_scan(path)
    if not hits:
        return hits
    out = []
    for h in hits[:14]:
        s = h['rule']
        if h.get('malware'):
            s += ' [family: %s]' % h['malware']
        if h.get('description'):
            s += ' — ' + h['description']
        out.append(s)
    return out


# ---------------------------------------------------------------------------
# capa
# ---------------------------------------------------------------------------

def _capa_run(path, fmt, timeout):
    cmd = [FLARE + '/bin/capa', '-q', '-j', '-r', CAPA_RULES, '-s', CAPA_SIGS]
    if fmt:
        cmd += ['-f', fmt]
    cmd.append(path)
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=_env())
    if r.returncode != 0 or not r.stdout.strip().startswith('{'):
        msg = (r.stderr or r.stdout or '').strip().splitlines()
        raise ToolError('capa could not analyse this file: %s' % (' '.join(msg[-3:])[:400] or 'exit code %d' % r.returncode))
    return json.loads(r.stdout)


def _addr(loc):
    if isinstance(loc, dict):
        v = loc.get('value')
        if isinstance(v, int):
            return '0x%x' % v
        if isinstance(v, list) and v and isinstance(v[-1], int):
            return '0x%x' % v[-1]
    return None


def summarize_capa(doc, per_group=14):
    rules = doc.get('rules') or {}
    groups, attack, mbc = {}, {}, {}
    for name, r in rules.items():
        meta = r.get('meta') or {}
        if meta.get('lib'):
            continue
        ns = meta.get('namespace') or 'other'
        addrs = []
        for m in (r.get('matches') or [])[:40]:
            a = _addr(m[0] if isinstance(m, list) else None)
            if a and a not in addrs:
                addrs.append(a)
        for a in meta.get('attack') or []:
            key = '%s %s' % (a.get('id') or '', a.get('technique') or '')
            attack.setdefault((a.get('tactic') or 'Other'), set()).add(key.strip() + (': ' + a['subtechnique'] if a.get('subtechnique') else ''))
        for b in meta.get('mbc') or []:
            mbc.setdefault(b.get('objective') or 'Other', set()).add(('%s %s' % (b.get('behavior') or '', b.get('id') or '')).strip())
        groups.setdefault(ns, []).append((name, addrs, len(r.get('matches') or [])))

    def rank(ns):
        for i, p in enumerate(NAMESPACE_ORDER):
            if ns == p or ns.startswith(p + '/') or ns.startswith(p):
                return i
        return len(NAMESPACE_ORDER)
    caps = []
    for ns in sorted(groups, key=lambda n: (rank(n), n)):
        items = sorted(groups[ns], key=lambda x: x[0])
        lines = ['%s%s' % (n, ' @ ' + ', '.join(a[:4]) + (' (+%d more)' % (c - 4) if c > 4 else '') if a else '') for n, a, c in items[:per_group]]
        if len(items) > per_group:
            lines.append('… %d more in this group' % (len(items) - per_group))
        caps.append({'area': ns, 'capabilities': lines})
    return caps, {k: sorted(v) for k, v in attack.items()}, {k: sorted(v) for k, v in mbc.items()}, sum(len(v) for v in groups.values())


@core.guarded
def capabilities(params):
    if not available():
        raise ToolError('capa is not in the sandbox image. Rebuild it: sudo ./update.sh --no-pull --force sandbox-runtime')
    path = core.locate(params)
    det = core.detect(path)
    fmt = (pick(params, 'format') or '').lower().replace('shellcode', 'sc')
    if fmt in ('sc', 'raw'):
        fmt = 'sc64' if str(pick(params, 'bits', 'arch') or '').find('64') >= 0 else 'sc32'
    if fmt and fmt not in ('sc32', 'sc64', 'pe', 'elf', 'dotnet', 'auto'):
        fmt = ''
    if det['kind'] not in ('pe', 'dotnet', 'elf') and not fmt.startswith('sc'):
        raise ToolError('%s is not a program capa reads (Windows PE, .NET, Linux ELF; raw shellcode with format="sc32" or "sc64"). It looks like %s.'
                        % (os.path.basename(path), det['kind']), hint='binary_info(path) names the tool for this file.')
    size = os.path.getsize(path)
    limit = 40 << 20
    if size > limit:
        raise ToolError('%s is %.0f MB; capa reads programs up to %d MB. Large programs are usually a runtime with the real code inside: '
                        'binary_info / unpack_binary / extract_archive first, then run this on what comes out.' % (os.path.basename(path), size / 1048576, limit >> 20))
    # The time goes into the code analysis before any rule is tried and grows
    # with the program: 61 s for 0.5 MB, 400 s for 2.8 MB (measured, 4 CPUs).
    # A limit below that only throws the work away (a 300 s limit on the
    # 2.8 MB program), so what the caller asks for counts as a minimum.
    needed = int(min(1500, 90 + 170 * size / 1048576))
    timeout = max(int(number(params, 'timeout', 'timeoutSeconds', default=300, lo=30, hi=1500)), needed)
    cache = _cache_path(path, 'capa' + (fmt or ''))
    doc = None
    if os.path.isfile(cache) and not flag(params, 'fresh'):
        try:
            with open(cache) as f:
                doc = json.load(f)
        except (OSError, ValueError):
            doc = None
    if doc is None:
        try:
            doc = _capa_run(path, fmt if fmt and fmt != 'auto' else None, timeout)
        except subprocess.TimeoutExpired:
            more = ('Call it again with timeout=1500, or read' if timeout < 1500 else 'Read')
            raise ToolError('capa did not finish within %d s on this file (%.1f MB). %s the code directly: decompile(path) and '
                            'decompile(path, filter="socket|connect|Crypt|CreateProcess").' % (timeout, size / 1048576, more))
        try:
            with open(cache, 'w') as f:
                json.dump({'rules': doc.get('rules'), 'meta': {'analysis': {'extractor': ((doc.get('meta') or {}).get('analysis') or {}).get('extractor')}}}, f)
        except OSError:
            pass
    caps, attack, mbc, total = summarize_capa(doc, per_group=int(number(params, 'max_items', default=14, lo=5, hi=80)))
    out = {'success': True, 'file': path, 'capabilityCount': total}
    if not total:
        out['note'] = ('No capability rule matched. That is usual for a packed or protected file (the code is not there yet): binary_info shows the packer, '
                       'unpack_binary or emulate(path) gets to the real code; it does not mean the file is harmless.')
    else:
        out['attackTechniques'] = attack
        if mbc:
            out['behaviours'] = mbc
        out['capabilities'] = caps
        out['note'] = ('Each capability is a rule that matched the code; the 0x… after @ is the function or block that does it. '
                       'These are what the code CAN do, found statically: confirm the ones that matter by reading them.')
        first = []
        for g in caps:
            for line in g['capabilities']:
                m = re.search(r'@ (0x[0-9a-f]+)', line)
                if m and m.group(1) not in first:
                    first.append(m.group(1))
            if len(first) >= 6:
                break
        if first:
            out['next'] = 'decompile(path="%s", functions=%s) reads the code behind the most telling capabilities.' % (path, json.dumps(first[:6]))
    return out


# ---------------------------------------------------------------------------
# FLOSS
# ---------------------------------------------------------------------------

def floss_strings(path, timeout=240):
    """{'stack': [...], 'tight': [...], 'decoded': [...]} or None (not a PE / not available)."""
    if not available():
        return None
    det = core.detect(path)
    if det['kind'] not in ('pe', 'dotnet'):
        return None
    if os.path.getsize(path) > (24 << 20):
        return {'note': 'file too large for decoding by emulation (over 24 MB)'}
    cache = _cache_path(path, 'floss')
    if os.path.isfile(cache):
        try:
            with open(cache) as f:
                return json.load(f)
        except (OSError, ValueError):
            pass
    try:
        r = subprocess.run([FLARE + '/bin/floss', '-q', '-j', '--only', 'stack', 'tight', 'decoded', '--', path], capture_output=True, text=True,
                           timeout=timeout, env=_env())
    except subprocess.TimeoutExpired:
        return {'note': 'decoding by emulation did not finish within %d s' % timeout}
    if not r.stdout.strip().startswith('{'):
        return {'note': 'decoding by emulation failed: %s' % ((r.stderr or '').strip().splitlines() or ['no output'])[-1][:200]}
    d = json.loads(r.stdout).get('strings') or {}

    def uniq(key):
        seen, out = set(), []
        for x in d.get(key) or []:
            s = x.get('string') if isinstance(x, dict) else None
            if s and len(s) >= 4 and s not in seen:
                seen.add(s)
                out.append(s)
        return out
    res = {'stack': uniq('stack_strings'), 'tight': uniq('tight_strings'), 'decoded': uniq('decoded_strings')}
    try:
        with open(cache, 'w') as f:
            json.dump(res, f)
    except OSError:
        pass
    return res


# ---------------------------------------------------------------------------
# Speakeasy
# ---------------------------------------------------------------------------

API_GROUPS = (
    ('network', re.compile(r'^(?:ws2_32|wsock32|wininet|winhttp|urlmon|dnsapi|iphlpapi|netapi32|mswsock)\.|InternetOpen|HttpSend|URLDownload|getaddrinfo|gethostbyname', re.I)),
    ('processes and injection', re.compile(r'CreateProcess|WinExec|ShellExecute|CreateRemoteThread|WriteProcessMemory|NtWriteVirtualMemory|QueueUserAPC|SetThreadContext|'
                                           r'ResumeThread|NtUnmapViewOfSection|OpenProcess|CreateToolhelp32Snapshot|Process32|TerminateProcess|system$|_wsystem$', re.I)),
    ('memory made executable', re.compile(r'VirtualAlloc|VirtualProtect|NtAllocateVirtualMemory|NtProtectVirtualMemory|HeapCreate$|MapViewOfFile', re.I)),
    ('files', re.compile(r'CreateFile|WriteFile|DeleteFile|CopyFile|MoveFile|SetFileAttributes|GetTempPath|FindFirstFile|fopen$|_wfopen$|CreateDirectory', re.I)),
    ('registry', re.compile(r'^advapi32\.Reg|RegSetValue|RegCreateKey|RegOpenKey|RegDeleteKey|SHSetValue', re.I)),
    ('services and tasks', re.compile(r'OpenSCManager|CreateService|StartService|ControlService|ChangeServiceConfig|NetScheduleJobAdd', re.I)),
    ('encryption', re.compile(r'^(?:advapi32\.Crypt|bcrypt\.|crypt32\.|ncrypt\.)|CryptAcquireContext|CryptDecrypt|CryptEncrypt|BCryptDecrypt|CryptUnprotectData', re.I)),
    ('loads libraries / resolves APIs', re.compile(r'LoadLibrary|GetProcAddress|LdrLoadDll|LdrGetProcedureAddress', re.I)),
    ('checks for analysis', re.compile(r'IsDebuggerPresent|CheckRemoteDebuggerPresent|NtQueryInformationProcess|OutputDebugString|GetTickCount|QueryPerformanceCounter|'
                                       r'Sleep$|SleepEx$|FindWindow|GetCursorPos|GetSystemInfo|GlobalMemoryStatus|IsProcessorFeaturePresent|cpuid', re.I)),
    ('mutexes / single instance', re.compile(r'CreateMutex|OpenMutex|CreateEvent', re.I)),
    ('resources', re.compile(r'FindResource|LoadResource|LockResource|SizeofResource', re.I)),
)


# The emulated machine's own environment, which is in memory of every run.
_EMU_NOISE = re.compile(r'speakeasy_|^(?:comspec|systemroot|windir|te?mp|userprofile|systemdrive|allusersprofile|programdata|programfiles|commonprogramfiles|'
                        r'public|appdata|localappdata|homedrive|homepath|username|computername|path|pathext|os|number_of_processors|processor_\w+)=|'
                        r'^WinSta0|ABCDEFGHIJKLMNOPQRSTUVWXYZ|abcdefghijklmnopqrstuvwxyz|0123456789:;<=>', re.I)


def _n(v):
    """Report numbers arrive as ints or as hex strings."""
    if isinstance(v, int):
        return v
    try:
        return int(str(v), 0)
    except (TypeError, ValueError):
        return 0


def _memory_image(report, out_dir, module_name):
    """The sample as it stood in memory when emulation ended, as a file tools
    can open: its sections laid out at their memory addresses, with the section
    table pointed at them. A program that unpacks itself IN PLACE (UPX and most
    simple packers) is unpacked in this image."""
    want = os.path.basename(module_name or '').lower()
    best = None
    for run in report.get('runs') or []:
        regs = [m for m in ((run.get('memory') or {}).get('layout') or []) if str(m.get('module') or '').lower() == want and m.get('data_ref')]
        if regs and (best is None or len(regs) >= len(best)):
            best = regs
    if not best:
        return None
    best.sort(key=lambda m: _n(m.get('base')))
    base = _n(best[0].get('base'))
    end = max(_n(m.get('base')) + int(m.get('size') or 0) for m in best)
    if end - base > (96 << 20) or end <= base:
        return None
    img = bytearray(end - base)
    for m in best:
        blob = _artifact(report, m.get('data_ref'))
        if blob:
            off = _n(m.get('base')) - base
            img[off:off + len(blob)] = blob[:int(m.get('size') or len(blob))]
    try:
        import pefile
        pe = pefile.PE(data=bytes(img), fast_load=True)
        for sec in pe.sections:
            sec.PointerToRawData = sec.VirtualAddress
            sec.SizeOfRawData = max(sec.Misc_VirtualSize, sec.SizeOfRawData) if sec.VirtualAddress + max(sec.Misc_VirtualSize, sec.SizeOfRawData) <= len(img) else max(0, len(img) - sec.VirtualAddress)
        # A packer's section names make analysis tools stop at "this is packed";
        # in this image the sections hold what the packer put there at run time.
        for i, sec in enumerate(pe.sections):
            if re.match(rb'(?i)\.?(?:upx|mpress|aspack|petite|nsp|themida|vmp|enigma|pec|rlpack|packed)', sec.Name.rstrip(b'\0')):
                sec.Name = ('.mem%d' % i).encode().ljust(8, b'\0')
        pe.OPTIONAL_HEADER.ImageBase = base
        data = pe.write()
    except Exception:  # noqa: BLE001 — still useful as raw memory
        data = bytes(img)
    os.makedirs(out_dir, exist_ok=True)
    p = os.path.join(out_dir, 'image-after-run.exe')
    with open(p, 'wb') as f:
        f.write(data)
    return {'file': p, 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'memoryBase': hex(base)}


def _arg_text(args):
    out = []
    for a in args or []:
        if not isinstance(a, dict):
            continue
        d = a.get('display')
        if d is None:
            d = a.get('value')
        d = str(d)
        if len(d) > 110:
            d = d[:110] + '…'
        out.append(('%s=%s' % (a['name'], d)) if a.get('name') else d)
    return ', '.join(out)


def _artifact(report, ref):
    a = (report.get('data') or {}).get(ref or '')
    if not a:
        return None
    try:
        raw = base64.b64decode(a.get('data') or '')
        return zlib.decompress(raw) if a.get('compression') == 'zlib' else raw
    except (ValueError, zlib.error):
        return None


def summarize_emulation(report, out_dir, static_path=None, cap=60):
    res = {}
    runs = report.get('runs') or []
    grouped, seen_calls, other_events = {}, set(), {}
    total_api = 0
    run_lines = []
    code_files, dropped = [], []
    for run in runs:
        total_api += run.get('api_call_count') or 0
        err = run.get('error') or {}
        stop = ''
        if err:
            stop = err.get('context_summary') or err.get('message') or str(err.get('type') or '')
            if err.get('api_name'):
                stop += ' (API %s)' % err['api_name']
        run_lines.append('%s at %s: %d API calls%s' % (
            run.get('name') or run.get('type') or 'run', hex(_n(run.get('start_address'))),
            run.get('api_call_count') or 0, ('; stopped: ' + str(stop)[:220]) if stop else ''))
        for ev in run.get('events') or []:
            kind = ev.get('event')
            if kind == 'api':
                name = ev.get('api_name') or ''
                for label, rx in API_GROUPS:
                    if rx.search(name):
                        line = '%s(%s)%s' % (name, _arg_text(ev.get('args')), (' -> ' + str(ev['return_value'])) if ev.get('return_value') not in (None, '') else '')
                        pc = (ev.get('pos') or {}).get('pc')
                        key = (name, _arg_text(ev.get('args')))
                        if key in seen_calls:
                            break
                        seen_calls.add(key)
                        bucket = grouped.setdefault(label, [])
                        if len(bucket) < cap:
                            bucket.append(line + (' [called from %s]' % pc if pc else ''))
                        break
            elif kind:
                slim = {k: v for k, v in ev.items() if k not in ('pos', 'event') and v not in (None, '', [], {})}
                text = json.dumps(slim, default=str)
                bucket = other_events.setdefault(kind, [])
                if text not in bucket and len(bucket) < 40:
                    bucket.append(text[:300])
        for region in run.get('dynamic_code') or []:
            for c in region.get('contents') or []:
                blob = _artifact(report, c.get('data_ref'))
                if not blob or len(blob) < 64:
                    continue
                digest = hashlib.sha256(blob).hexdigest()
                if any(x['sha256'] == digest for x in code_files):
                    continue
                os.makedirs(out_dir, exist_ok=True)
                name = 'code-%s-%d.bin' % (hex(_n(region.get('region'))), len(code_files) + 1)
                p = os.path.join(out_dir, name)
                with open(p, 'wb') as f:
                    f.write(blob)
                kind_guess = 'Windows program (PE)' if blob[:2] == b'MZ' else 'code or data written at run time'
                code_files.append({'file': p, 'size': len(blob), 'sha256': digest, 'memoryAddress': hex(_n(region.get('region'))), 'looksLike': kind_guess})
        for d in run.get('dropped_files') or []:
            blob = _artifact(report, d.get('data_ref'))
            entry = {'path': d.get('path'), 'size': d.get('size'), 'sha256': d.get('sha256')}
            if blob:
                os.makedirs(os.path.join(out_dir, 'dropped'), exist_ok=True)
                safe = re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(str(d.get('path') or 'file').replace('\\', '/')))[:80] or 'file'
                p = os.path.join(out_dir, 'dropped', safe)
                with open(p, 'wb') as f:
                    f.write(blob)
                entry['savedTo'] = p
            dropped.append(entry)
    res['runs'] = run_lines[:12]
    res['apiCalls'] = total_api
    if grouped:
        res['whatItDid'] = grouped
    if other_events:
        res['events'] = other_events
    if code_files:
        res['codeWrittenAtRunTime'] = code_files[:12]
    if dropped:
        res['filesItWrote'] = dropped[:30]
    mem = ((report.get('strings') or {}).get('in_memory') or {})
    static = ((report.get('strings') or {}).get('static') or {})
    known = set((static.get('ansi') or []) + (static.get('unicode') or []))
    fresh = []
    for s in (mem.get('ansi') or []) + (mem.get('unicode') or []):
        if s not in known and len(s) >= 5 and s not in fresh and not _EMU_NOISE.search(s):
            fresh.append(s)
    if fresh:
        good = [s for s in fresh if re.search(r'[A-Za-z]{4}', s)]
        res['stringsOnlyInMemory'] = good[:150]
        iocs = S.find_iocs(good)
        if iocs:
            res['indicators'] = {k: v[:25] for k, v in iocs.items()}
        all_path = os.path.join(out_dir, 'memory-strings.txt')
        try:
            os.makedirs(out_dir, exist_ok=True)
            with open(all_path, 'w', encoding='utf-8') as f:
                f.write('\n'.join(fresh))
            res['memoryStringsFile'] = all_path
        except OSError:
            pass
    errs = [str(e.get('context_summary') or e.get('message') or e.get('type')) for e in (report.get('errors') or [])]
    if errs:
        res['emulatorErrors'] = errs[:6]
    return res


@core.guarded
def emulate(params):
    if not available('speakeasy'):
        raise ToolError('the emulator is not in the sandbox image. Rebuild it: sudo ./update.sh --no-pull --force sandbox-runtime')
    path = core.locate(params)
    det = core.detect(path)
    raw = flag(params, 'shellcode', 'raw')
    arch = str(pick(params, 'arch', 'bits') or '').lower()
    if det['kind'] not in ('pe', 'dotnet') and not raw:
        if det['kind'] in ('data', 'text'):
            raise ToolError('%s is not a Windows program. To emulate it as raw shellcode pass shellcode=true and arch="x86" or "x64".' % os.path.basename(path))
        raise ToolError('the emulator runs Windows programs (exe, dll, sys) and raw Windows shellcode; %s is %s.' % (os.path.basename(path), det['kind']),
                        hint='For Linux programs read the code: decompile(path). gdb_batch can run a Linux program in the sandbox when that is intended.')
    if det['kind'] == 'dotnet':
        raise ToolError('.NET programs are not emulated (their code is IL, not machine code). decompile(path) gives the C# source; unpack_binary(path) removes .NET obfuscation first.')
    seconds = int(number(params, 'timeout', 'seconds', 'timeoutSeconds', default=60, lo=5, hi=600))
    out_dir = os.path.join(core.WORKSPACE, 'stages', 'emulated', re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.basename(path))[:60])
    os.makedirs(out_dir, exist_ok=True)
    report_path = os.path.join(out_dir, 'emulation-report.json')
    cmd = [SPEAKEASY + '/bin/speakeasy', '-t', path, '-o', report_path, '--no-mp', '--limits-total-time', str(seconds), '--limits-per-run-time', str(seconds),
           '--memory-dynamic-code-contents', '--memory-final-contents', '--memory-strings', '--no-code-coverage', '--no-memory-accesses']
    if raw:
        cmd += ['--raw', '--arch', 'x64' if '64' in arch else 'x86']
        off = pick(params, 'offset', 'start')
        if off not in (None, ''):
            cmd += ['--raw-offset', str(off)]
    else:
        ep = pick(params, 'entry', 'entry_point', 'rva')
        if ep not in (None, ''):
            cmd += ['--entry-point', str(ep)]
        if det.get('dll') and flag(params, 'exports', default=True):
            cmd += ['--runs-exports']
    argv = pick(params, 'args', 'argv', 'arguments')
    if argv:
        cmd += ['--argv=%s' % argv]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=seconds + 90, env=_env())
    except subprocess.TimeoutExpired:
        raise ToolError('the emulator did not stop within %d s; call again with a smaller timeout or a specific entry (entry="0x…" RVA)' % (seconds + 90))
    if not os.path.isfile(report_path):
        tail = ' '.join(((r.stderr or r.stdout or '').strip().splitlines() or ['no output'])[-3:])[:500]
        raise ToolError('the emulator could not load this file: %s' % tail,
                        hint='A file it cannot load is usually a driver, a 16-bit or damaged program. Read the code instead: decompile(path, function="entry").')
    with open(report_path) as f:
        report = json.load(f)
    out = {'success': True, 'file': path, 'emulated': 'raw shellcode (%s)' % ('x64' if '64' in arch else 'x86') if raw else det.get('arch', '') + ' Windows program',
           'seconds': report.get('emulation_total_runtime')}
    out.update(summarize_emulation(report, out_dir, path))
    if not raw:
        try:
            img = _memory_image(report, out_dir, path)
            if img:
                out['memoryImage'] = img
        except Exception:  # noqa: BLE001
            pass
    # The full report carries megabytes of memory contents: keep the file small.
    try:
        slim = dict(report)
        slim.pop('data', None)
        for run in slim.get('runs') or []:
            run.pop('memory', None)
            run.pop('coverage', None)
        with open(report_path, 'w') as f:
            json.dump(slim, f)
        out['fullReport'] = report_path
    except (OSError, TypeError):
        pass
    out['note'] = ('EMULATED, not executed: the code ran on an emulated processor against emulated Windows APIs, with no network and no real files. '
                   'Calls and arguments above are what the code asked for; an API the emulator does not know ends a run early, so a missing behaviour is not proof of absence. '
                   'Report these as emulation results.')
    nxt = []
    for c in out.get('codeWrittenAtRunTime') or []:
        if c['looksLike'].startswith('Windows'):
            nxt.append('binary_info(path="%s"): a program that was unpacked in memory — the next stage.' % c['file'])
            break
    if out.get('memoryImage') and out.get('apiCalls'):
        nxt.append('If the program was packed: extract_strings(path="%s") and decompile on it — it is the program as it stood in memory after it unpacked itself (its import table is not rebuilt, so tools that go by imports see little; the code and strings are all there).' % out['memoryImage']['file'])
    if out.get('codeWrittenAtRunTime') and not any('next stage' in x for x in nxt):
        nxt.append('disassemble(path="%s", arch="x86", bits=%d) reads the code written at run time; extract_strings on it for its strings.' % (
            out['codeWrittenAtRunTime'][0]['file'], 64 if det.get('bits') == 64 or '64' in arch else 32))
    if out.get('filesItWrote'):
        saved = [d['savedTo'] for d in out['filesItWrote'] if d.get('savedTo')]
        if saved:
            nxt.append('binary_info(path="%s") for the file it wrote.' % saved[0])
    if not out.get('apiCalls'):
        nxt.append('Nothing was called: the entry point may need arguments (args="…") or a specific entry (entry="0x…" RVA of the function to run).')
    if nxt:
        out['next'] = nxt
    return out
