"""decompile for code that is not machine code: .NET assemblies (ILSpy),
Java archives / classes / Android packages (jadx) and Python bytecode (pycdc).

These decompile to real source. A whole file is written once to
/workspace/decompiled/<name>/ and reused, so grep_code / read_file work on it
and later calls answer from disk.
"""
import json
import os
import re
import shutil
import subprocess
import zipfile

from . import core
from .core import ToolError, clip, flag, listing, number, pick

MARKER = '.decompiled-from'


def _env():
    env = dict(os.environ)
    if not os.access(env.get('HOME') or '/nonexistent', os.W_OK):
        env['HOME'] = '/tmp'
    env['DOTNET_SYSTEM_GLOBALIZATION_INVARIANT'] = '1'
    # The sandbox's /tmp is a 64 MB tmpfs and its root is read-only: the JVM's
    # scratch files (jadx unpacks dex there) go to the workspace instead.
    tmp = os.path.join(core.CACHE_DIR, 'tmp')
    try:
        os.makedirs(tmp, exist_ok=True)
    except OSError:
        tmp = '/tmp'
    env.setdefault('JAVA_OPTS', '-Xmx1500m -XX:+UseSerialGC -Djava.io.tmpdir=%s' % tmp)
    env.setdefault('JADX_OPTS', env['JAVA_OPTS'])
    env.setdefault('XDG_CACHE_HOME', tmp)
    env.setdefault('XDG_CONFIG_HOME', tmp)
    env.setdefault('TMPDIR', tmp)
    return env


def _run(args, timeout, cwd=None):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=_env(), cwd=cwd, errors='replace')
    except FileNotFoundError:
        raise ToolError('%s is not installed in this sandbox image — rebuild sandbox-runtime (sudo ./update.sh --no-pull --force sandbox-runtime)' % args[0])


def _fresh_dir(path, sub=''):
    """(dir, already_done) for a whole-file decompile of `path`."""
    d = core.out_dir_for(path, sub)
    mark = os.path.join(d, MARKER)
    sha = core.sha256_of(path)
    try:
        if open(mark).read().strip() == sha:
            return d, True
    except OSError:
        pass
    return d, False


def _mark(d, path):
    try:
        with open(os.path.join(d, MARKER), 'w') as f:
            f.write(core.sha256_of(path))
    except OSError:
        pass


def _targets(params):
    t = listing(params.get('functions')) or listing(params.get('targets')) or listing(params.get('classes')) or listing(params.get('types'))
    one = pick(params, 'function', 'type', 'class', 'className', 'symbol', 'name', 'method')
    if one and one not in t:
        t.insert(0, one)
    # "main" / "entry" on managed code means "where it starts": the overview
    # answers that (entry point located from the manifest or the source).
    return [x for x in t if x not in ('0x0', '0') and x.lower() not in ('main', 'entry', 'start', 'entrypoint', 'entry_point', '_start', 'wmain', 'winmain')]


# ---------------------------------------------------------------------------
# Pulling one method out of a C# / Java source file
# ---------------------------------------------------------------------------

def _skip_literal(src, i):
    """Index after the string / char / comment that starts at src[i], or i."""
    c = src[i]
    if c == '"' or c == "'":
        if c == '"' and src.startswith('"""', i):
            end = src.find('"""', i + 3)
            return len(src) if end < 0 else end + 3
        j = i + 1
        while j < len(src):
            if src[j] == '\\':
                j += 2
                continue
            if src[j] == c or src[j] == '\n':
                return j + 1
            j += 1
        return len(src)
    if src.startswith('//', i):
        end = src.find('\n', i)
        return len(src) if end < 0 else end
    if src.startswith('/*', i):
        end = src.find('*/', i + 2)
        return len(src) if end < 0 else end + 2
    return i


def _match_brace(src, open_at):
    depth, i = 0, open_at
    while i < len(src):
        j = _skip_literal(src, i)
        if j != i:
            i = j
            continue
        if src[i] == '{':
            depth += 1
        elif src[i] == '}':
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return len(src)


def members_named(src, name):
    """Source of every method / constructor / property called `name`:
    [(first_line_number, text)]."""
    out = []
    for m in re.finditer(r'(?<![\w.@])' + re.escape(name) + r'\s*(?:<[^<>(){};]*>)?\s*(\(|\{|=>)', src):
        line_start = src.rfind('\n', 0, m.start()) + 1
        before = src[line_start:m.start()]
        # A declaration has a type or modifier before the name and nothing
        # that makes it an expression (assignment, call chain, keyword).
        if re.search(r'[=;(]|\b(return|new|await|throw|if|while|else|case|yield)\b', before):
            continue
        if not before.strip() and m.group(1) != '(':
            continue
        i = m.end() - 1
        if m.group(1) == '(':
            depth = 0
            while i < len(src):
                j = _skip_literal(src, i)
                if j != i:
                    i = j
                    continue
                if src[i] == '(':
                    depth += 1
                elif src[i] == ')':
                    depth -= 1
                    if depth == 0:
                        break
                i += 1
            i += 1
        # After the parameter list: a body, an expression body, or ';' (no body).
        k = i
        while k < len(src) and src[k] not in '{;':
            if src.startswith('=>', k):
                break
            k += 1
        if k >= len(src) or src[k] == ';':
            continue
        if src[k] == '{':
            end = _match_brace(src, k)
        else:                                   # expression-bodied member: up to its ';'
            end = src.find(';', k)
            end = len(src) if end < 0 else end + 1
        start = line_start
        while start > 0:                        # keep attributes / annotations / doc comments
            prev = src.rfind('\n', 0, start - 1) + 1
            pl = src[prev:start - 1].strip()
            if pl.startswith(('[', '@', '//', '/*', '*')) and pl:
                start = prev
            else:
                break
        out.append((src.count('\n', 0, start) + 1, src[start:end].rstrip()))
    return out


def _name_match(names, token):
    """The names matching `token`: exact, then case-insensitive, then by last
    segment, then partial."""
    tok = token.strip().replace('::', '.').replace('/', '.').replace('$', '.')
    low = tok.lower()
    for test in (lambda n: n == tok, lambda n: n.lower() == low,
                 lambda n: n.endswith('.' + tok) or n.split('.')[-1] == tok,
                 lambda n: n.lower().endswith('.' + low) or n.lower().split('.')[-1] == low,
                 lambda n: low in n.lower()):
        hit = [n for n in names if test(n)]
        if hit:
            return hit
    return []


def _resolve_type(names, token):
    """(type_name, method_or_None) for 'Ns.Type', 'Type', 'Type.Method'."""
    hit = _name_match(names, token)
    if len(hit) == 1:
        return hit[0], None
    tok = token.replace('::', '.')
    if '.' in tok:
        head, tail = tok.rsplit('.', 1)
        h2 = _name_match(names, head)
        if len(h2) == 1:
            return h2[0], tail.split('(')[0]
    if hit:
        exact_tail = [n for n in hit if n.split('.')[-1].lower() == tok.split('.')[-1].lower()]
        if len(exact_tail) == 1:
            return exact_tail[0], None
        raise ToolError('%r matches %d types — give the full name' % (token, len(hit)), candidates=sorted(hit)[:20])
    return None, None


def _summarise_names(names, sep='.', top=30):
    groups = {}
    for n in names:
        ns = n.rsplit(sep, 1)[0] if sep in n else '(none)'
        groups[ns] = groups.get(ns, 0) + 1
    order = sorted(groups.items(), key=lambda kv: -kv[1])
    return ', '.join('%s (%d)' % kv for kv in order[:top]) + (' … %d more' % (len(order) - top) if len(order) > top else '')


def _show_source(res, src, method, budget, full_path, what):
    if method:
        found = members_named(src, method)
        if found:
            body = '\n\n'.join('// line %d\n%s' % f for f in found)
            shown, cut = clip(body, budget, None)
            res['member'] = method
            res['source'] = shown
            if cut:
                res['truncated'] = cut + ' The whole %s is in %s.' % (what, full_path)
            return
        res['note'] = 'no member named %r in this %s; showing the whole %s' % (method, what, what)
    shown, cut = clip(src, budget, None)
    res['source'] = shown
    if cut:
        res['truncated'] = cut + ' The whole %s is in %s — read_file it with startLine/endLine, or grep_code for a name.' % (what, full_path)


# ---------------------------------------------------------------------------
# .NET
# ---------------------------------------------------------------------------

def _dotnet_types(path, timeout):
    cache = os.path.join(core.CACHE_DIR, core.sha256_of(path)[:24] + '.types')
    try:
        return [l for l in open(cache).read().split('\n') if l]
    except OSError:
        pass
    r = _run(['ilspycmd', '-l', 'cisde', path], timeout)
    if r.returncode != 0 and not r.stdout.strip():
        raise ToolError('ILSpy could not read this assembly: %s' % (r.stderr.strip() or r.stdout.strip())[-300:],
                        hint='It may be a native file with a .NET header stub, or protected. binary_info shows what it is.')
    out = []
    for line in r.stdout.split('\n'):
        m = re.match(r'^(Class|Interface|Struct|Delegate|Enum)\s+(.+)$', line.strip())
        if m:
            out.append('%s %s' % (m.group(1).lower(), m.group(2).strip()))
    try:
        os.makedirs(core.CACHE_DIR, exist_ok=True)
        open(cache, 'w').write('\n'.join(out))
    except OSError:
        pass
    return out


def _generated(n):
    return '<' in n or n.startswith(('__', 'System.Runtime.CompilerServices.', 'Microsoft.CodeAnalysis.')) or '.Properties.' in n and n.endswith(('.Resources', '.Settings'))


def _find_entry_file(root, patterns, prefer):
    best = None
    for dp, _dn, files in os.walk(root):
        for fn in files:
            if not fn.endswith(('.cs', '.java', '.kt')):
                continue
            full = os.path.join(dp, fn)
            try:
                src = open(full, errors='replace').read(2 << 20)
            except OSError:
                continue
            if any(re.search(p, src) for p in patterns):
                score = (0 if fn.lower() in prefer else 1, len(full))
                if best is None or score < best[0]:
                    best = (score, full, src)
    return (best[1], best[2]) if best else (None, None)


def dotnet(path, det, params):
    budget = number(params, 'max_chars', 'maxChars', 'budgetChars', default=core.DEFAULT_BUDGET, lo=2000, hi=80000)
    timeout = number(params, 'timeout', default=220, lo=20, hi=900)
    types = _dotnet_types(path, timeout)
    names = [t.split(' ', 1)[1] for t in types]
    own = [n for n in names if not _generated(n)]
    res = {'success': True, 'file': path, 'format': '.NET assembly (%s-bit header)' % det.get('bits', '?'), 'engine': 'ILSpy', 'typeCount': len(names)}
    odd = sum(1 for n in own if re.search(r'[^\x20-\x7e]', n) or re.fullmatch(r'(?:[A-Za-z]\.)*[A-Za-z]{1,2}', n))
    if own and odd / len(own) > 0.4:
        res['obfuscated'] = 'most type names are meaningless or unprintable — the assembly was run through an obfuscator; expect renamed members and encrypted strings'
    filt = pick(params, 'filter', 'search', 'find', 'grep', 'match')
    targets = _targets(params)

    if flag(params, 'list', 'listFunctions') or (filt and not targets):
        pool = own
        if filt:
            try:
                rx = re.compile(filt, re.I)
            except re.error:
                rx = re.compile(re.escape(filt), re.I)
            pool = [n for n in names if rx.search(n)]
        kind_of = {t.split(' ', 1)[1]: t.split(' ', 1)[0] for t in types}
        lines, used = [], 0
        for n in sorted(pool):
            line = '%s %s' % (kind_of.get(n, 'class'), n)
            if used + len(line) + 1 > budget - 1500:
                break
            lines.append(line)
            used += len(line) + 1
        res['types'] = '\n'.join(lines)
        res['namespaces'] = _summarise_names(pool)
        if len(lines) < len(pool):
            res['note'] = '%d of %d types shown — narrow with filter="Namespace" or a name' % (len(lines), len(pool))
        res['next'] = 'decompile(path, function="Namespace.Type") for a type, "Type.Method" for one method; no function = the whole assembly as source files.'
        return res

    if targets:
        done = []
        per = max(2500, int(budget / min(len(targets), 6)))
        for t in targets[:6]:
            tname, method = _resolve_type(names, t)
            if not tname:
                import difflib
                done.append({'requested': t, 'error': 'no type or member named %r' % t,
                             'closestNames': difflib.get_close_matches(t.split('.')[-1], [n.split('.')[-1] for n in own], n=8, cutoff=0.6)})
                continue
            r = _run(['ilspycmd', '-t', tname, path], timeout)
            src = r.stdout
            if not src.strip():
                done.append({'requested': t, 'type': tname, 'error': 'ILSpy produced no source: %s' % (r.stderr.strip()[-300:] or 'unknown reason')})
                continue
            full = os.path.join(core.out_dir_for(path, 'types'), re.sub(r'[^A-Za-z0-9._-]+', '_', tname)[:120] + '.cs')
            try:
                open(full, 'w').write(src)
            except OSError:
                pass
            entry = {'type': tname}
            _show_source(entry, src, method, per, full, 'type')
            done.append(entry)
        if len(done) == 1:
            if 'error' in done[0]:
                raise ToolError(done[0]['error'], closestNames=done[0].get('closestNames'), namespaces=_summarise_names(own),
                                hint='decompile(path, list=true, filter="text") lists matching types.')
            res.update(done[0])
        else:
            res['decompiled'] = done
        return res

    # No target: the whole assembly as a source tree, plus its entry point.
    out, ready = _fresh_dir(path, 'src')
    if not ready:
        r = _run(['ilspycmd', '-p', '-o', out, path], timeout)
        made = sum(len([f for f in fs if f.endswith('.cs')]) for _dp, _dn, fs in os.walk(out))
        if not made:
            raise ToolError('ILSpy could not decompile this assembly: %s' % (r.stderr.strip() or r.stdout.strip())[-400:],
                            hint='Try one type: decompile(path, list=true) then decompile(path, function="Ns.Type").')
        if r.returncode != 0:
            res['note'] = 'ILSpy reported errors on part of the assembly; what it could decompile is on disk: ' + (r.stderr.strip()[-200:] or '')
        _mark(out, path)
    files = [os.path.join(dp, f) for dp, _dn, fs in os.walk(out) for f in fs if f.endswith('.cs')]
    res['sourceDir'] = out
    res['sourceFiles'] = len(files)
    res['namespaces'] = _summarise_names(own)
    # Embedded resources: malware keeps its payload there. The decompile wrote
    # each one into the source folder; say what they are, executables first.
    emb = []
    for dp, _dn, fs in os.walk(out):
        for fn in fs:
            if fn.endswith(('.cs', '.resx', '.csproj', '.sln', '.xaml', '.config', '.manifest', '.ico')) or fn == MARKER:
                continue
            full = os.path.join(dp, fn)
            try:
                size = os.path.getsize(full)
                with open(full, 'rb') as fh:
                    head = fh.read(8)
            except OSError:
                continue
            what = ('a Windows executable' if head[:2] == b'MZ' else 'a ZIP archive' if head[:4] == b'PK\x03\x04' else 'gzip data' if head[:2] == b'\x1f\x8b'
                    else '7-Zip archive' if head[:6] == b"7z\xbc\xaf'\x1c" else 'an ELF executable' if head[:4] == b'\x7fELF' else '')
            emb.append((0 if what else 1, -size, '%s (%d bytes)%s' % (os.path.relpath(full, out), size, ' — ' + what if what else '')))
    if emb:
        emb.sort()
        res['embeddedResources'] = [e[2] for e in emb[:25]] + (['… %d more in %s' % (len(emb) - 25, out)] if len(emb) > 25 else [])
        if any(e[0] == 0 for e in emb):
            res['embeddedNote'] = 'Executables or archives are embedded in this assembly (listed first). They are on disk in the source folder: binary_info / decompile them like any other file.'
    ef, src = _find_entry_file(out, [r'static\s+(?:async\s+)?(?:void|int|Task(?:<int>)?)\s+Main\s*\('], ('program.cs',))
    if ef:
        res['entryPointFile'] = ef
        _show_source(res, src, None, int(budget * 0.7), ef, 'file')
    res['next'] = ('The full source is in %s: grep_code(directory=..., pattern="HttpClient|WebClient|Process.Start|FromBase64String|Assembly.Load") '
                   'finds the interesting parts; decompile(path, function="Type.Method") shows one member.') % out
    return res


# ---------------------------------------------------------------------------
# Java / Android
# ---------------------------------------------------------------------------

DANGEROUS_PERMS = ('SMS', 'CALL_LOG', 'CONTACTS', 'RECORD_AUDIO', 'CAMERA', 'LOCATION', 'READ_PHONE', 'ACCESSIBILITY', 'SYSTEM_ALERT_WINDOW',
                   'REQUEST_INSTALL_PACKAGES', 'DEVICE_ADMIN', 'BIND_NOTIFICATION', 'RECEIVE_BOOT', 'WRITE_SETTINGS', 'QUERY_ALL_PACKAGES',
                   'READ_EXTERNAL', 'MANAGE_EXTERNAL', 'FOREGROUND_SERVICE', 'PACKAGE_USAGE', 'DISABLE_KEYGUARD', 'WAKE_LOCK')


def _android_manifest(out):
    mf = os.path.join(out, 'resources', 'AndroidManifest.xml')
    if not os.path.isfile(mf):
        return None
    try:
        import xml.etree.ElementTree as ET
        root = ET.parse(mf).getroot()
    except Exception:  # noqa: BLE001
        return {'file': mf}
    A = '{http://schemas.android.com/apk/res/android}'
    info = {'file': mf, 'package': root.get('package'), 'versionName': root.get(A + 'versionName')}
    sdk = root.find('uses-sdk')
    if sdk is not None:
        info['minSdk'], info['targetSdk'] = sdk.get(A + 'minSdkVersion'), sdk.get(A + 'targetSdkVersion')
    perms = [p.get(A + 'name', '').replace('android.permission.', '') for p in root.findall('uses-permission')]
    info['permissions'] = ', '.join(perms)
    risky = [p for p in perms if any(k in p for k in DANGEROUS_PERMS)]
    if risky:
        info['sensitivePermissions'] = ', '.join(risky)
    app = root.find('application')
    if app is not None:
        if app.get(A + 'name'):
            info['applicationClass'] = app.get(A + 'name')
        comps = {}
        for kind in ('activity', 'activity-alias', 'service', 'receiver', 'provider'):
            for c in app.findall(kind):
                nm = (c.get(A + 'targetActivity') if kind == 'activity-alias' else None) or c.get(A + 'name') or '?'
                acts = [a.get(A + 'name', '').split('.')[-1] for f in c.findall('intent-filter') for a in f.findall('action')]
                cats = [a.get(A + 'name', '') for f in c.findall('intent-filter') for a in f.findall('category')]
                if 'android.intent.category.LAUNCHER' in cats and 'launcherActivity' not in info:
                    info['launcherActivity'] = nm
                label = nm + (' [%s]' % ', '.join(acts[:4]) if acts else '') + (' (exported)' if c.get(A + 'exported') == 'true' else '')
                comps.setdefault(kind.replace('-alias', ''), []).append(label)
        for kind, items in comps.items():
            info[kind + 's' if not kind.endswith('y') else 'activities'] = items[:25] + (['… %d more' % (len(items) - 25)] if len(items) > 25 else [])
    return {k: v for k, v in info.items() if v}


def _java_classes(out):
    src = os.path.join(out, 'sources')
    found = {}
    for dp, _dn, fs in os.walk(src):
        for f in fs:
            if f.endswith(('.java', '.kt')):
                full = os.path.join(dp, f)
                found[os.path.relpath(full, src).rsplit('.', 1)[0].replace(os.sep, '.')] = full
    return found


ANDROID_LIBS = ('android.', 'androidx.', 'kotlin.', 'kotlinx.', 'com.google.', 'okhttp3.', 'okio.', 'retrofit2.', 'org.intellij.',
                'org.jetbrains.', 'com.squareup.', 'io.reactivex.', 'dagger.', 'javax.', 'org.apache.', 'com.fasterxml.', 'org.json.',
                'com.android.', 'org.slf4j.', 'com.bumptech.', 'org.bouncycastle.', 'io.netty.', 'com.facebook.', 'org.objectweb.')


def java(path, det, params):
    budget = number(params, 'max_chars', 'maxChars', 'budgetChars', default=core.DEFAULT_BUDGET, lo=2000, hi=80000)
    timeout = number(params, 'timeout', default=280, lo=30, hi=900)
    kind = det['kind']
    out, ready = _fresh_dir(path, 'src')
    res = {'success': True, 'file': path, 'engine': 'jadx',
           'format': {'jar': 'Java archive', 'java-class': 'Java class', 'apk': 'Android package', 'dex': 'Android DEX bytecode'}[kind]}
    if not ready:
        for sub in ('sources', 'resources'):
            shutil.rmtree(os.path.join(out, sub), ignore_errors=True)
        args = ['jadx', '-d', out, '-q', '--show-bad-code', '-j', '4', '--log-level', 'ERROR']
        if kind in ('jar', 'java-class'):
            args.append('--no-res')
        r = _run(args + [path], timeout)
        if not _java_classes(out):
            raise ToolError('jadx could not decompile this file: %s' % (r.stderr.strip() or r.stdout.strip())[-400:],
                            hint='If it is an encrypted or packed archive, extract_archive it first and decompile the files inside.')
        if r.returncode != 0:
            m = re.search(r'errors?,? count:? *(\d+)', r.stdout + r.stderr)
            res['note'] = 'jadx could not fully decompile %s methods; those are left in the source as commented bytecode' % (m.group(1) if m else 'some')
        _mark(out, path)
    classes = _java_classes(out)
    own = sorted(n for n in classes if not n.startswith(ANDROID_LIBS)) or sorted(classes)
    res['sourceDir'] = os.path.join(out, 'sources')
    res['classCount'] = len(classes)
    filt = pick(params, 'filter', 'search', 'find', 'grep', 'match')
    targets = _targets(params)

    if flag(params, 'list', 'listFunctions') or (filt and not targets):
        pool = own
        if filt:
            try:
                rx = re.compile(filt, re.I)
            except re.error:
                rx = re.compile(re.escape(filt), re.I)
            pool = [n for n in sorted(classes) if rx.search(n)]
        lines, used = [], 0
        for n in pool:
            if used + len(n) + 1 > budget - 1500:
                break
            lines.append(n)
            used += len(n) + 1
        res['classes'] = '\n'.join(lines)
        res['packages'] = _summarise_names(pool)
        if len(lines) < len(pool):
            res['note'] = '%d of %d classes shown — narrow with filter="package.or.Name"' % (len(lines), len(pool))
        return res

    if targets:
        done = []
        per = max(2500, int(budget / min(len(targets), 6)))
        for t in targets[:6]:
            cname, method = _resolve_type(list(classes), t)
            if not cname:
                import difflib
                done.append({'requested': t, 'error': 'no class or method named %r' % t,
                             'closestNames': difflib.get_close_matches(t.split('.')[-1], [n.split('.')[-1] for n in own], n=8, cutoff=0.6)})
                continue
            entry = {'class': cname, 'sourceFile': classes[cname]}
            _show_source(entry, open(classes[cname], errors='replace').read(), method, per, classes[cname], 'class')
            done.append(entry)
        if len(done) == 1:
            if 'error' in done[0]:
                raise ToolError(done[0]['error'], closestNames=done[0].get('closestNames'), packages=_summarise_names(own),
                                hint='decompile(path, list=true, filter="text") lists matching classes.')
            res.update(done[0])
        else:
            res['decompiled'] = done
        return res

    # Overview: what the package is, and its entry point.
    res['packages'] = _summarise_names(own)
    entry_class = None
    if kind == 'apk':
        man = _android_manifest(out)
        if man:
            res['manifest'] = man
            for cand in (man.get('launcherActivity'), man.get('applicationClass'), (man.get('activities') or [''])[0].split(' ')[0]):
                if cand and cand.startswith('.') and man.get('package'):
                    cand = man['package'] + cand
                if cand and cand in classes:
                    entry_class = cand
                    break
    elif kind == 'jar':
        try:
            with zipfile.ZipFile(path) as z:
                mf = z.read('META-INF/MANIFEST.MF').decode('utf-8', 'replace')
            mf = re.sub(r'\r?\n ', '', mf)
            keep = [l for l in mf.split('\n') if re.match(r'^(Main-Class|Premain-Class|Agent-Class|Launcher-Agent-Class|Class-Path|Implementation-\w+|Created-By|Start-Class):', l)]
            if keep:
                res['manifest'] = [l.strip() for l in keep[:12]]
            m = re.search(r'^(?:Start-Class|Main-Class):\s*(\S+)', mf, re.M)
            entry_class = m.group(1) if m else None
        except (KeyError, zipfile.BadZipFile, OSError):
            pass
    src_file = classes.get(entry_class) if entry_class else None
    if not src_file:
        if kind == 'java-class' and len(classes) == 1:
            entry_class, src_file = next(iter(classes.items()))
        elif kind != 'apk':
            src_file, _src = _find_entry_file(os.path.join(out, 'sources'), [r'public\s+static\s+void\s+main\s*\('], ('main.java',))
            if src_file:
                entry_class = os.path.relpath(src_file, os.path.join(out, 'sources')).rsplit('.', 1)[0].replace(os.sep, '.')
    if src_file:
        res['entryPoint'] = entry_class
        res['entryPointFile'] = src_file
        _show_source(res, open(src_file, errors='replace').read(), None, int(budget * 0.6), src_file, 'file')
    # Commercial Java obfuscators (Allatori, Zelix, Stringer) replace every
    # string by a call to a decryptor; some key it on the CALLER's class and
    # method name. Say so up front, with what is still readable: the model
    # otherwise spends the turn re-implementing the decryptor by hand.
    try:
        own_dir = os.path.dirname(src_file) if src_file else None
        if own_dir and os.path.isdir(own_dir):
            enc_files, caller_keyed, consts, methods = 0, False, [], set()
            names = sorted(n for n in os.listdir(own_dir) if n.endswith('.java'))[:80]
            for n in names:
                try:
                    t = open(os.path.join(own_dir, n), errors='replace').read(600000)
                except OSError:
                    continue
                calls = len(re.findall(r'\b[A-Za-z_$][\w$]{0,24}\(-?\d{4,}, -?\d{4,}\)', t))
                if calls >= 12:
                    enc_files += 1
                    if 'getStackTrace' in t:
                        caller_keyed = True
                for m in re.finditer(r'static\s+final\s+String\s+(\w+)\s*=\s*"((?:[^"\\\n]|\\.){3,200})"', t):
                    if len(consts) < 25 and re.search(r'[A-Za-z]{3}', m.group(2)):
                        consts.append('%s.%s = "%s"' % (n[:-5], m.group(1), m.group(2)))
                for m in re.finditer(r'(?:public|private|protected)\s+(?:static\s+)?[\w<>\[\], ]+\s+([a-z][A-Za-z0-9]{5,40})\s*\(', t):
                    if re.search(r'[a-z][A-Z]', m.group(1)):
                        methods.add(m.group(1))
            if enc_files:
                res['stringEncryption'] = ('%d of %d classes in the author\'s package hide their strings behind a decryptor call with two numbers%s. '
                                           'Do not try to decode them all: at most ONE attempt, and only for the class that holds the network code. '
                                           'What the program does is still readable without them: the method names (not renamed), the order of calls in main, '
                                           'the libraries it uses and the constants below.' % (
                                               enc_files, len(names),
                                               ', and the key depends on the calling class and method (it reads the stack trace), so the routine gives wrong text when it is called or re-implemented without the caller\'s names' if caller_keyed else ''))
                if consts:
                    res['plainConstants'] = consts
                if methods:
                    res['methodNames'] = ', '.join(sorted(methods)[:120])
    except Exception:  # noqa: BLE001 — advisory only
        pass
    # Strings behind decryptor calls: ask the program's own decryptors (and only
    # those) for every constant call, and write the answers into the source.
    try:
        if kind == 'jar' and flag(params, 'decrypt_strings', 'decryptStrings', default=True):
            dec = decrypt_java_strings(path, out)
            if dec:
                res.update(dec)
                if dec.get('decryptedStrings') and res.get('stringEncryption'):
                    res['stringEncryption'] = ('The program hides its strings behind decryptor calls; %d of %d were recovered by running only those decryptors '
                                               'and are now written in place in the source.' % (dec['decryptedStrings'], dec.get('encryptedCallSites') or dec['decryptedStrings']))
                    if src_file:
                        _show_source(res, open(src_file, errors='replace').read(), None, int(budget * 0.6), src_file, 'file')
    except Exception as e:  # noqa: BLE001 — the decompiled source stands without it
        res['stringDecryptionNote'] = 'could not run the decryptors: %s' % str(e)[:160]
    res['next'] = ('The full source is in %s: grep_code(directory=..., pattern="http|exec\\(|Cipher|DexClassLoader|getDeviceId|sendTextMessage|Base64") '
                   'finds the interesting parts; decompile(path, function="pkg.Class") or "Class.method" shows one.') % res['sourceDir']
    return res


JAVA_HARNESS = '/opt/msre-java'


def decrypt_java_strings(jar_path, out_dir, timeout=150):
    """Run StringHarness over a jar and write the recovered strings into the
    jadx sources. Returns result fields, or None when there is nothing to do."""
    if not os.path.isfile(os.path.join(JAVA_HARNESS, 'StringHarness.class')):
        return None
    marker = os.path.join(out_dir, '.strings-done.json')
    if os.path.isfile(marker):
        try:
            with open(marker) as f:
                return json.load(f) or None
        except (OSError, ValueError):
            pass
    tmp = os.path.join(out_dir, '.harness.json')
    env = dict(os.environ)
    env['JAVA_TOOL_OPTIONS'] = '-Djava.io.tmpdir=%s' % os.path.join(core.WORKSPACE, '.cache')
    try:
        subprocess.run(['java', '-Xmx1200m', '-Xss4m', '-Djava.security.manager=allow', '-Djava.awt.headless=true', '-cp',
                        '%s/asm.jar:%s' % (JAVA_HARNESS, JAVA_HARNESS), 'StringHarness', jar_path, tmp, str(timeout - 30)],
                       capture_output=True, timeout=timeout, env=env, check=False)
        with open(tmp, encoding='utf-8') as f:
            data = json.load(f)
    except (subprocess.TimeoutExpired, OSError, ValueError):
        return {'stringDecryptionNote': 'the decryptors did not answer in time'}
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass
    sites = data.get('strings') or []
    if not sites:
        with open(marker, 'w') as f:
            f.write('{}')
        return None
    good = [x for x in sites if isinstance(x.get('s'), str)]
    src_root = os.path.join(out_dir, 'sources')
    # per source file: (fn, a, b) -> string; a key with two different answers is left alone
    per_file = {}
    for x in good:
        rel = x['class'].split('$')[0] + '.java'
        key = (x['fn'], x['a'], x.get('b'))
        d = per_file.setdefault(rel, {})
        d[key] = x['s'] if key not in d or d[key] == x['s'] else None
    replaced = 0
    for rel, table in per_file.items():
        fp = os.path.join(src_root, rel)
        if not os.path.isfile(fp):
            continue
        try:
            text = open(fp, encoding='utf-8', errors='replace').read()
        except OSError:
            continue
        count = 0
        for (fn, a, b), val in table.items():
            if val is None:
                continue

            def lit(v):
                return re.escape(json.dumps(v)) if isinstance(v, str) else r'\(?%s\)?' % re.escape(str(v))
            pat = r'(?<![\w$])(?:[\w$.]+\.)?%s\(\s*%s%s\s*\)' % (re.escape(fn), lit(a), ('' if b is None else r'\s*,\s*' + lit(b)))
            new_text, n = re.subn(pat, lambda _m, v=val: json.dumps(v, ensure_ascii=False), text)
            if n:
                text, count = new_text, count + n
        if count:
            with open(fp, 'w', encoding='utf-8') as f:
                f.write(text)
            replaced += count
    uniq, seen = [], set()
    for x in good:
        if x['s'] not in seen and x['s'].strip():
            seen.add(x['s'])
            uniq.append(x)
    listing = os.path.join(out_dir, 'decrypted-strings.txt')
    with open(listing, 'w', encoding='utf-8') as f:
        for x in good:
            f.write('%s.%s: %s\n' % (x['class'].replace('/', '.'), x['method'], x['s'].replace('\n', '\\n')))
    from . import strings as S
    res = {'encryptedCallSites': len(sites), 'decryptedStrings': len(good), 'writtenIntoSource': replaced, 'decryptedStringsFile': listing}
    iocs = S.find_iocs([x['s'] for x in uniq])
    if iocs:
        res['indicatorsInDecryptedStrings'] = {k: v[:30] for k, v in iocs.items()}
    telling = [x['s'] for x in uniq if S.NOTABLE_RE.search(x['s']) or re.search(r'[/\\.]\w+|\s', x['s'])]
    res['decryptedSample'] = [s if len(s) <= 160 else s[:160] + '…' for s in telling[:60]]
    skipped = sum(1 for x in sites if 'cannot be reproduced' in str(x.get('error')))
    failed = len(sites) - len(good) - skipped
    if skipped or failed:
        res['notDecrypted'] = '%d call sites in class initialisers could not be reproduced%s' % (skipped, '; %d failed (%s)' % (
            failed, next((str(x.get('error')) for x in sites if x.get('error') and 'cannot be reproduced' not in str(x.get('error'))), '')[:120]) if failed else '')
    with open(marker, 'w') as f:
        json.dump(res, f)
    return res


# ---------------------------------------------------------------------------
# Python bytecode
# ---------------------------------------------------------------------------

def pyc_source(pyc_path, timeout=60):
    """(source, complete, constants) for one .pyc. `constants` (strings and
    names from the bytecode) is filled when the source is not complete."""
    r = _run(['pycdc', pyc_path], timeout)
    src = r.stdout or ''
    bad = bool(re.search(r'Unsupported (opcode|Node type)|# WARNING: Decompyle incomplete|Bad MAGIC|Error decompyling', src + r.stderr)) or not src.strip() or r.returncode != 0
    constants = None
    if bad:
        # A second opinion for Python up to 3.8, where these decompilers are complete.
        for tool in ('uncompyle6', 'decompyle3'):
            exe = os.path.join('/opt/retools/bin', tool)
            if not os.path.isfile(exe):
                continue
            try:
                r2 = _run([exe, pyc_path], timeout)
            except Exception:  # noqa: BLE001
                continue
            alt = r2.stdout or ''
            if alt.strip() and r2.returncode == 0 and not re.search(r'# (?:Parse error|Decompile failed|Unsupported|Can.t uncompile)|Unsupported Python version|^# file .* # Deparsing stopped', alt, re.M):
                return alt, True, None
    if bad:
        d = _run(['pycdas', pyc_path], timeout)
        seen, out = set(), []
        for m in re.finditer(r"^\s+(?:b?u?['\"])(.*)['\"]\s*$", d.stdout, re.M):
            v = m.group(1)
            if len(v) >= 4 and v not in seen:
                seen.add(v)
                out.append(v)
        constants = out[:400]
    return src, not bad, constants


def pyc(path, det, params):
    budget = number(params, 'max_chars', 'maxChars', 'budgetChars', default=core.DEFAULT_BUDGET, lo=2000, hi=80000)
    src, complete, constants = pyc_source(path)
    res = {'success': True, 'file': path, 'format': 'Python %s bytecode' % det.get('python', '?'), 'engine': 'pycdc'}
    full = os.path.join(core.out_dir_for(path), os.path.basename(path).rsplit('.', 1)[0] + '.py')
    target = (_targets(params) or [None])[0]
    if src.strip():
        try:
            open(full, 'w').write(src)
        except OSError:
            pass
        if target:
            m = re.search(r'^([ \t]*)(?:async\s+)?(?:def|class)\s+%s\b.*?(?=^\1(?:async\s+)?(?:def|class)\s|\Z)' % re.escape(target.split('.')[-1]), src, re.S | re.M)
            if m:
                res['member'] = target
                src_show = m.group(0).rstrip()
            else:
                res['note'] = 'no function or class named %r; showing the whole module' % target
                src_show = src
        else:
            src_show = src
        shown, cut = clip(src_show, int(budget * (0.75 if constants else 1)), None)
        res['source'] = shown
        if cut:
            res['truncated'] = cut + ' The whole module is in %s.' % full
    if not complete:
        res['incomplete'] = ('pycdc does not understand every instruction of this Python version, so parts of the source above are missing or wrong. '
                             'The strings and names below come straight from the bytecode and are complete.')
        if constants:
            res['constants'], _ = clip('\n'.join(constants), int(budget * 0.25) if src.strip() else budget, None)
    return res


def decompile(path, det, params):
    if det.get('pyinstaller'):
        from . import unpack
        return unpack.pyinstaller(path, det, params, called_from='decompile')
    kind = det['kind']
    if kind == 'dotnet':
        return dotnet(path, det, params)
    if kind in ('jar', 'java-class', 'apk', 'dex'):
        return java(path, det, params)
    if kind == 'pyc':
        return pyc(path, det, params)
    raise ToolError('no decompiler for a %s file' % kind)
