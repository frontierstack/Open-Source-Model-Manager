"""Web pages and apps from real libraries: behind the build_web_app and
code_libraries skills.

build(params)      a page, a component or a project folder -> one HTML file with
                   everything inside (build.mjs does the work with Vite)
libraries(params)  what is installed for it (npm and Python), how to import it,
                   and working examples (catalog.json, recipes/)
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import time

VERSION = '1.0'
HERE = os.path.dirname(os.path.abspath(__file__))
WORK = '/workspace'
CACHE = WORK + '/.cache/web'
LIBS = os.environ.get('MSWEB_LIBS') or '/opt/msweb/node_modules'
SHARED = ('', 'artifacts', 'uploads', 'downloads', 'outputs', 'reports', 'archives', 'web', 'build')   # folders that hold unrelated files
SKIP = {'node_modules', '.git', 'dist', 'build', '.next', '.cache', '.svelte-kit', '.deps', '__pycache__', '.venv'}
ENTRY_EXT = ('.html', '.htm', '.jsx', '.tsx', '.js', '.mjs', '.ts', '.vue', '.svelte')
MARK = re.compile(r'<!-- built by build_web_app from (\S+) (\w{12}) -->')
MAX_SOURCE = 150 * 1024 * 1024


class Problem(Exception):
    def __init__(self, message, **extra):
        super().__init__(message)
        self.extra = extra


def _given(v):
    if isinstance(v, str):
        v = v.strip()
        return None if v.lower() in ('', 'null', 'none', 'undefined') else v
    return v


def _inside(path):
    p = os.path.normpath(path if os.path.isabs(path) else os.path.join(WORK, path))
    if p != WORK and not p.startswith(WORK + '/'):
        raise Problem('%s is outside /workspace. Write the source under /workspace/web/<name>/ first.' % path)
    return p


def _slug(text):
    return re.sub(r'[^a-z0-9]+', '-', str(text).lower()).strip('-')[:60]


def _refs(text):
    """Relative files a source file names."""
    return {m.split('?')[0].split('#')[0] for m in re.findall(r'''["'(=]\s*((?:\.{0,2}/)?[\w@./ -]+\.[A-Za-z0-9]{1,8}(?:\?[\w&=]*)?)\s*["')>]''', text)} | \
           {m for m in re.findall(r'''(?:from|import)\s*\(?\s*["'](\.{1,2}/[^"']+)["']''', text)}


def _copy_with_refs(entry, stage):
    """A single page out of a folder shared with other work: it and what it uses."""
    base = os.path.dirname(entry)
    todo, done = [entry], set()
    while todo and len(done) < 400:
        f = todo.pop()
        if f in done or not os.path.isfile(f):
            continue
        done.add(f)
        out = os.path.join(stage, os.path.relpath(f, base))
        if not os.path.normpath(out).startswith(stage):
            continue
        os.makedirs(os.path.dirname(out), exist_ok=True)
        shutil.copyfile(f, out)
        if os.path.getsize(f) < 3_000_000 and re.search(r'\.(html?|m?[jt]sx?|vue|svelte|css|scss|sass|less)$', f, re.I):
            with open(f, encoding='utf-8', errors='replace') as h:
                for r in _refs(h.read()):
                    p = os.path.normpath(os.path.join(os.path.dirname(f), r.lstrip('/') if r.startswith('/') else r))
                    if not p.startswith(base):
                        continue
                    for c in [p] + [p + x for x in ('.js', '.jsx', '.ts', '.tsx', '.mjs', '.vue', '.svelte', '.css', '/index.js', '/index.jsx', '/index.ts', '/index.tsx')]:
                        if os.path.isfile(c):
                            todo.append(c)
                            break


def _copy_project(folder, stage):
    total = 0
    for d, dirs, names in os.walk(folder):
        dirs[:] = [x for x in dirs if x not in SKIP and not os.path.islink(os.path.join(d, x))]
        out = os.path.join(stage, os.path.relpath(d, folder))
        os.makedirs(out, exist_ok=True)
        for n in names:
            f = os.path.join(d, n)
            if os.path.islink(f) or not os.path.isfile(f):
                continue
            total += os.path.getsize(f)
            if total > MAX_SOURCE:
                raise Problem('%s holds more than 150 MB. Put the page and only the files it uses in a folder of their own.' % folder)
            shutil.copyfile(f, os.path.join(out, n))
    mods = os.path.join(folder, 'node_modules')
    if os.path.isdir(mods):
        os.symlink(mods, os.path.join(stage, 'node_modules'))


def _find(path):
    """The named file or folder, also when only its name is right."""
    p = _inside(path)
    if os.path.exists(p):
        return p
    name, hits = os.path.basename(p), []
    for d, dirs, names in os.walk(WORK):
        dirs[:] = [x for x in dirs if x not in SKIP and not x.startswith('.')]
        hits += [os.path.join(d, x) for x in names + dirs if x == name]
    own = [h for h in hits if h.startswith(WORK + '/web/')]      # a source goes before the page built from it
    if len(hits) == 1 or len(own) == 1:
        return (own or hits)[0]
    pages = []
    for d, dirs, names in os.walk(WORK):
        dirs[:] = [x for x in dirs if x not in SKIP and not x.startswith('.')]
        pages += [os.path.join(d, x) for x in names if x.lower().endswith(ENTRY_EXT)]
    raise Problem('%s does not exist.' % path, sources=hits[:20] or sorted(pages)[:20],
                  hint='Pass one of the listed paths.' if pages or hits else 'Write the page first with create_file, e.g. /workspace/web/my-app/index.html or App.jsx.')


def build(params):
    started = time.time()
    try:
        return _build(params, started)
    except Problem as e:
        return dict({'success': False, 'error': str(e)}, **e.extra)


def _build(params, started):
    if not os.path.isdir(LIBS):
        raise Problem('the web libraries are missing from the sandbox image. Rebuild it: sudo ./update.sh --no-pull --force sandbox-runtime')
    path, code, title = _given(params.get('path')), _given(params.get('code')), _given(params.get('title'))
    name = _given(params.get('name'))
    seconds = max(30, min(1700, int(params.get('timeout') or 240)))
    moved = None
    if not path and not code:
        raise Problem('Pass path: the page (index.html), component (App.jsx, App.vue) or project folder to build.')
    if path:
        src = _find(path)
    else:
        kind = '.html' if re.match(r'\s*<(?:!doctype|html|head|body|script|style|div|main|canvas|!--)', code, re.I) else '.vue' if '<template' in code else '.jsx'
        folder = '%s/web/%s' % (WORK, _slug(name or title or 'app') or 'app')
        os.makedirs(folder, exist_ok=True)
        src = os.path.join(folder, ('index' if kind == '.html' else 'App') + kind)
        with open(src, 'w', encoding='utf-8') as h:
            h.write(code)

    if os.path.isfile(src):
        if not src.lower().endswith(ENTRY_EXT):
            raise Problem('%s is not a page or component. Pass a .html, .jsx, .tsx, .js, .ts, .vue or .svelte file, or the project folder.' % path)
        with open(src, encoding='utf-8', errors='replace') as h:
            text = h.read()
        m = MARK.search(text)
        if m:                       # a finished page was passed: build its source again
            rest = MARK.sub('', text)
            if hashlib.sha256(rest.encode()).hexdigest()[:12] != m.group(2):
                raise Problem('%s is a finished build that was edited afterwards; those edits would be lost. Make the change in its source %s and build that.' % (src, m.group(1)), source=m.group(1))
            if not os.path.exists(m.group(1)):
                raise Problem('%s is a finished build and its source %s is gone.' % (src, m.group(1)))
            src = m.group(1)

    is_dir = os.path.isdir(src)
    folder = src if is_dir else os.path.dirname(src)
    rel = os.path.relpath(folder, WORK)
    shared = (rel if rel != '.' else '') in SHARED
    if is_dir and shared and rel != 'web':
        raise Problem('%s is a folder of mixed files. Pass the page itself, or a folder that holds only this project.' % src)
    project = None
    if not is_dir:                     # a page inside a Next.js project: the project is what can be built
        m = re.match(r'(.+?)/(?:src/)?(?:app|pages)(?:/|$)', src)
        if m and (any(os.path.isfile('%s/next.config.%s' % (m.group(1), x)) for x in ('js', 'mjs', 'ts')) or re.search(r'/page\.[jt]sx?$', src)):
            project = m.group(1)
            if os.path.relpath(project, WORK) in SHARED + ('.',):
                raise Problem('Put this Next.js project in a folder of its own, e.g. /workspace/web/<name>/app/page.tsx.')
            folder, shared = project, False
    stem = _slug(name or '') or _slug(title or '')
    if stem.endswith('-html'):
        stem = stem[:-5]
    if not stem:
        own = os.path.splitext(os.path.basename(src))[0].lower()
        stem = _slug(own) if not is_dir and own not in ('index', 'app', 'main', 'src', 'page') else _slug(os.path.basename(folder if os.path.basename(folder) not in ('src', 'public') else os.path.dirname(folder)))
        stem = stem if stem and stem not in ('workspace', 'artifacts') else 'app'
    out = '%s/artifacts/%s.html' % (WORK, stem)

    if not is_dir and os.path.normpath(src) == out:      # the result takes this place: keep the source apart
        home = '%s/web/%s' % (WORK, stem)
        _copy_with_refs(src, home)
        moved = src
        src = os.path.join(home, os.path.basename(src))
        folder, shared = home, False

    key = hashlib.sha256((src + str(time.time())).encode()).hexdigest()[:10]
    stage = '%s/%s' % (CACHE, key)
    shutil.rmtree(stage, ignore_errors=True)
    os.makedirs(stage)
    root = folder
    if not is_dir and os.path.basename(folder) == 'src' and os.path.isfile(os.path.join(os.path.dirname(folder), 'index.html')):
        root = os.path.dirname(folder)
    if project:
        root, shared = project, False
    request, answer = stage + '.request.json', stage + '.result.json'
    try:
        if shared and not is_dir:
            _copy_with_refs(src, stage)
        else:
            _copy_project(root, stage)
        os.makedirs(WORK + '/artifacts', exist_ok=True)
        page = stage + '.html'
        with open(request, 'w') as h:
            json.dump({'source': src, 'stage': stage, 'extra': CACHE + '/extra', 'outFile': page, 'title': title,
                       'entry': None if is_dir else os.path.relpath(src, root), 'minify': params.get('minify') is not False}, h)
        env = dict(os.environ, MSWEB_LIBS=LIBS, NODE_PATH=LIBS, NODE_USE_ENV_PROXY='1', NODE_NO_WARNINGS='1', HOME=CACHE + '/home', TMPDIR=CACHE + '/tmp', npm_config_cache=CACHE + '/npm',
                   npm_config_update_notifier='false', NODE_OPTIONS='--max-old-space-size=2200', BROWSERSLIST_IGNORE_OLD_DATA='1', UV_THREADPOOL_SIZE='4', RAYON_NUM_THREADS='4', GOMAXPROCS='4')
        for d in ('/home', '/tmp'):
            os.makedirs(CACHE + d, exist_ok=True)
        try:
            p = subprocess.run(['node', HERE + '/build.mjs', request, answer], cwd=CACHE, env=env, capture_output=True, text=True, timeout=seconds)
        except subprocess.TimeoutExpired:
            raise Problem('The build did not finish in %d s. Import only what is used (for example single icons instead of a whole icon package), or call again with a higher timeoutSeconds.' % seconds)
        if not os.path.isfile(answer):
            raise Problem('The bundler stopped: ' + (p.stderr or p.stdout or 'no output').strip()[-1200:])
        with open(answer) as h:
            r = json.load(h)
        source = src if not is_dir else src + '/'
        if not r.get('success'):
            errors = [{k: v for k, v in e.items() if v} for e in r.get('errors', [])]
            first = errors[0] if errors else {}
            return {'success': False, **{k: v for k, v in {
                'error': 'Build failed%s: %s' % (' in %s%s' % (first['file'], ':%s' % first['line'] if first.get('line') else '') if first.get('file') else '', first.get('message', 'unknown reason')),
                'errors': errors, 'missing': r.get('missing'), 'notes': r.get('notes'), 'debug': r.get('debug'), 'source': source,
                'hint': 'Correct the named lines in the source (search_replace_file or replace_lines), then build again. code_libraries shows how a library is imported.'}.items() if v}}
        with open(page, encoding='utf-8') as h:
            html = h.read()
        mark = '<!-- built by build_web_app from %s %s -->' % (src, hashlib.sha256((html + '\n').encode()).hexdigest()[:12])
        with open(out, 'w', encoding='utf-8') as h:
            h.write(html + '\n' + mark)
        notes = r.get('notes') or []
        if r.get('restricted'):
            notes.append('Licence to mention to the user, not plainly open source: ' + ', '.join(r['restricted']))
        if r.get('outside'):
            notes.append('Still loaded from the internet when the page runs: ' + ', '.join(r['outside']))
        return {k: v for k, v in {
            'success': True, 'path': out, 'size': '%.0f KB' % (len(html.encode()) / 1024), 'source': source,
            'sourceMoved': 'The page you wrote at %s is now the finished build; its source is %s. Edit the source and build again.' % (moved, src) if moved else None,
            'libraries': r.get('libraries'), 'installedFromNpm': r.get('installed'), 'missing': r.get('missing'), 'notes': notes, 'seconds': round(time.time() - started, 1),
            'next': 'Check it with preview_html (path: %s) before you tell the user it works%s. For changes edit the source, never the built file.' % (out, '; the files listed under missing were not found' if r.get('missing') else '')}.items() if v}
    finally:
        for f in (request, answer, stage + '.html'):
            if os.path.isfile(f):
                os.remove(f)
        for d in (stage, stage + '-out', stage + '-cache'):
            shutil.rmtree(d, ignore_errors=True)


# ── What is installed ──────────────────────────────────────────────────────

_WORD = re.compile(r'[a-z0-9][a-z0-9.+#]*')
_STOP = {'a', 'an', 'the', 'for', 'to', 'of', 'in', 'and', 'or', 'with', 'my', 'me', 'library', 'libraries', 'package', 'packages', 'js', 'javascript', 'web', 'page', 'app', 'build', 'make', 'create',
         'i', 'use', 'using', 'some', 'nice', 'good', 'best', 'npm', 'pip', 'module', 'framework', 'frameworks', 'example', 'code', 'on', 'is', 'that', 'like'}


def _catalog():
    with open(HERE + '/catalog.json', encoding='utf-8') as h:
        return json.load(h)


def _terms(q):
    out = []
    for w in _WORD.findall(q.lower()):
        w = w.strip('.')
        if w not in _STOP and len(w) > 1:
            out.append(w[:-1] if len(w) > 4 and w.endswith('s') and not w.endswith('ss') else w)
    return out


def _npm_info(name):
    try:
        with open('%s/%s/package.json' % (LIBS, name), encoding='utf-8') as h:
            return json.load(h)
    except (OSError, ValueError):
        return {}


def _py_version(name):
    from importlib import metadata
    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return None


def _has(term, text):
    return re.search(r'(?<![a-z0-9])' + re.escape(term), text) is not None


def _entry(cat, kind, name):
    c = (cat['npm'] if kind == 'npm' else cat['python']).get(name, {})
    if kind == 'npm':
        j = _npm_info(name)
        e = {'name': name, 'version': j.get('version'), 'for': c.get('for') or (j.get('description') or '')[:160], 'import': c.get('import')}
        lic = j.get('license') if isinstance(j.get('license'), str) else ''
        if lic and not re.match(r'\(?(MIT|ISC|0BSD|BSD|Apache|Unlicense|CC0|CC-BY-4|OFL|MPL|Zlib|WTFPL|BlueOak|Python)', lic, re.I):
            e['license'] = lic
    else:
        e = {'name': name, 'version': _py_version(name), 'language': 'python', 'for': c.get('for'), 'import': c.get('import')}
    if c.get('note'):
        e['note'] = c['note']
    return {k: v for k, v in e.items() if v}


def libraries(params):
    """query: a need ("3d scene", "charts in react", "landing page animation") or library names."""
    cat = _catalog()
    query = _given(params.get('query')) or ''
    example = _given(params.get('example'))
    recipes = cat['recipes']
    if example:
        k = example if example in recipes else next((r for r in recipes if _slug(example) in r or r in _slug(example)), None)
        if not k:
            return {'success': False, 'error': 'no example "%s"' % example, 'examples': {r: v['for'] for r, v in recipes.items()}}
        return _recipe(k, recipes[k])
    if not query:
        return {'success': True, 'groups': {g: ', '.join(v) for g, v in cat['groups'].items()}, 'examples': {r: v['for'] for r, v in recipes.items()},
                'next': 'Call again with query (a need or library names) for versions and import lines, or with example for a complete working page.'}
    names = [w for w in re.split(r'[\s,;]+', query) if w]
    npm = set(cat['npm']) | (set(_installed()) if os.path.isdir(LIBS) else set())
    terms = _terms(query)
    exact = {}
    for w in names:
        for kind, pool in (('npm', npm), ('python', cat['python'])):
            for v in (w, w.lower(), w.lower() + '.js', w.lower().replace('.js', ''), w.lower().replace('.', '')):
                if v in pool and w.lower() not in _STOP:
                    exact.setdefault(w, set()).add((kind, v))
    # Only names ("three gsap"): exactly those. A sentence that happens to hold
    # one ("rich text editor") is a need.
    only_names = names and all(w in exact or re.search(r'[/@]|\w-\w|\w\.\w', w) for w in names)
    score = {}
    for hits in exact.values():
        for k in hits:
            if only_names or k[1] in cat['npm' if k[0] == 'npm' else 'python']:
                score[k] = 100 if only_names else 6
    wants_python = bool(re.search(r'\bpython|\bpip\b|flask|django|streamlit', query, re.I))
    if not only_names:
        for kind in ('npm', 'python'):
            for name, c in cat[kind].items():
                own, group = (name + ' ' + c.get('for', '')).lower(), c.get('group', '').lower()
                s = sum(10 if _has(t, own) else 5 if _has(t, group) else 0 for t in terms)
                if s:
                    s += (4 if c.get('top') else 0) + (3 if any(t in name for t in terms) else 0) + (12 if wants_python and kind == 'python' else 0)
                    score[(kind, name)] = score.get((kind, name), 0) + s
    ranked = sorted(score.items(), key=lambda x: (-x[1], x[0][1]))
    best = ranked[0][1] if ranked else 0
    found = [_entry(cat, k, n) for (k, n), s in ranked if s >= best * 0.5][:12]
    out = {'success': True, 'libraries': found}
    unknown = [w for w in names if re.search(r'[/@.-]', w) and not any(f['name'].lower().startswith(w.lower()) for f in found)]
    if unknown and not found:
        out['note'] = 'Not installed: %s. build_web_app installs a missing npm package by itself when the source imports it.' % ', '.join(unknown)
    order = list(recipes)
    points = {k: sum((3 if _has(t, k.replace('-', ' ')) else 0) + (2 if _has(t, v['for'].lower()) else 0) + (2 if _has(t, v.get('tags', '')) else 0) for t in terms)
              for k, v in recipes.items() if v['file'].endswith('.py') == wants_python}
    top = max(points.values(), default=0)
    near = sorted((k for k, p in points.items() if p and p >= top * 0.5 and (top > 2 or len(terms) < 3)), key=lambda k: (-points[k], order.index(k)))[:4]
    if near:
        out['example'] = _recipe(near[0], recipes[near[0]])
        if near[1:]:
            out['moreExamples'] = {k: recipes[k]['for'] for k in near[1:]}
    elif not found:
        out['groups'] = {g: ', '.join(v) for g, v in cat['groups'].items()}
    return out


def _recipe(key, r):
    with open('%s/recipes/%s' % (HERE, r['file']), encoding='utf-8') as h:
        return {'success': True, 'example': key, 'for': r['for'], 'file': r['file'], 'code': h.read(),
                'how': r.get('how') or 'Save it (changed to what the user wants) as /workspace/web/<name>/%s, then call build_web_app with that path.' % ('index.html' if r['file'].endswith('.html') else 'App' + os.path.splitext(r['file'])[1])}


def _installed():
    for d in os.scandir(LIBS):
        if d.name.startswith('.'):
            continue
        if d.name.startswith('@'):
            for x in os.scandir(d.path):
                yield d.name + '/' + x.name
        else:
            yield d.name
