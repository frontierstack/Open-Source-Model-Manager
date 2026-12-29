"""Runs a web app that needs a server, for the run_app tool (live preview).

    python3 -m msweb.serve '<json: path, name, command, port>'

It stays in the foreground of the app's own container: finds out what kind of
project this is, installs what is missing into the workspace, starts it, finds
its port and passes port 8900 of the container on to it. State and output go to
/workspace/.apps/<name>/ (state.json, log.txt), where the server reads them, so
all of an app lives in the chat's workspace and goes away with it.
"""
import json
import os
import re
import selectors
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.request

WORK = '/workspace'
RELAY = 8900
SKIP = {'node_modules', '.git', '.next', '.cache', '.apps', '.deps', '__pycache__', 'dist', 'build', '.venv', 'venv', '.svelte-kit', '.nuxt', '.astro', '.output', 'target', 'bin', 'obj'}
COMMON = [3000, 5173, 8000, 5000, 8080, 8501, 7860, 4321, 4200, 8050, 5006, 8888, 3001, 1234]
LOG_MAX = 400_000
PIP_NAME = {'cv2': 'opencv-python-headless', 'PIL': 'pillow', 'yaml': 'pyyaml', 'sklearn': 'scikit-learn', 'bs4': 'beautifulsoup4', 'dotenv': 'python-dotenv', 'jwt': 'pyjwt', 'flask_sqlalchemy': 'flask-sqlalchemy', 'flask_login': 'flask-login',
            'flask_cors': 'flask-cors', 'flask_wtf': 'flask-wtf', 'flask_socketio': 'flask-socketio', 'flask_bcrypt': 'flask-bcrypt', 'flask_migrate': 'flask-migrate', 'multipart': 'python-multipart', 'jose': 'python-jose', 'rest_framework': 'djangorestframework',
            'corsheaders': 'django-cors-headers', 'psycopg2': 'psycopg2-binary', 'docx': 'python-docx', 'pptx': 'python-pptx', 'fitz': 'pymupdf', 'dateutil': 'python-dateutil', 'slugify': 'python-slugify', 'serial': 'pyserial'}


class Stop(Exception):
    pass


class App:
    def __init__(self, req):
        self.req = req
        self.name = req['name']
        self.home = '%s/.apps/%s' % (WORK, self.name)
        os.makedirs(self.home + '/tmp', exist_ok=True)
        self.log = open(self.home + '/log.txt', 'wb', buffering=0)
        self.size, self.recent, self.proc, self.port = 0, [], None, None
        self.info = {'kind': '', 'command': '', 'installed': []}
        self.path = req['path']
        self.dir = self.path if os.path.isdir(self.path) else os.path.dirname(self.path)
        self.file = None if os.path.isdir(self.path) else self.path
        self.want = int(req.get('port') or 0)
        self.env = dict(os.environ, HOME=WORK + '/.cache/home', TMPDIR=self.home + '/tmp', npm_config_cache=WORK + '/.cache/npm', npm_config_update_notifier='false', npm_config_fund='false', npm_config_audit='false',
                        PIP_TARGET=WORK + '/.deps', PYTHONPATH=WORK + '/.deps', PIP_DISABLE_PIP_VERSION_CHECK='1', PIP_NO_CACHE_DIR='1', PYTHONUNBUFFERED='1', PYTHONDONTWRITEBYTECODE='1',
                        NEXT_TELEMETRY_DISABLED='1', ASTRO_TELEMETRY_DISABLED='1', NUXT_TELEMETRY_DISABLED='1', GRADIO_ANALYTICS_ENABLED='False', DASH_DISABLE_VERSION_CHECK='true', BROWSER='none', FORCE_COLOR='0', NO_COLOR='1', NODE_NO_WARNINGS='1',
                        GOPATH=WORK + '/.cache/go', GOCACHE=WORK + '/.cache/go-build', CARGO_HOME=WORK + '/.cache/cargo', NUGET_PACKAGES=WORK + '/.cache/nuget')
        os.makedirs(self.env['HOME'], exist_ok=True)

    # ---- state and output -------------------------------------------------
    def state(self, state, **more):
        self.info.update(more, state=state, at=time.time(), port=self.port)
        tmp = self.home + '/state.tmp'
        with open(tmp, 'w') as h:
            json.dump(self.info, h)
        os.replace(tmp, self.home + '/state.json')

    def write(self, data):
        if isinstance(data, str):
            data = data.encode()
        if self.size + len(data) > LOG_MAX:             # keep the newest half
            with open(self.home + '/log.txt', 'rb') as h:
                h.seek(max(0, self.size - LOG_MAX // 2))
                tail = h.read()
            self.log.seek(0)
            self.log.truncate()
            self.log.write(tail)
            self.size = len(tail)
        self.log.write(data)
        self.size += len(data)
        text = re.sub(r'\x1b\[[0-9;?]*[A-Za-z]', '', data.decode('utf-8', 'replace'))
        self.recent = (self.recent + text.splitlines())[-400:]

    def tail(self, n=40):
        return '\n'.join(x for x in self.recent[-n:] if x.strip())[-4000:]

    def ended(self):
        """Why the app is gone, with the line that names the cause when there is one."""
        why = [x.strip() for x in self.recent[-60:] if re.match(r'\s*(?:[\w.]*(?:Error|Exception|Exit|Interrupt)\b.*:|error(?:\[\w+\])?:|panic:|npm ERR!|.*\b(?:is not supported|not found|cannot find)\b)', x, re.I)]
        return ('The app stopped: ' + why[-1][:300]) if why else 'The app stopped with exit code %s.' % self.proc.returncode

    def first_answer(self, seconds=60):
        """Dev servers open their port before they have built anything, and some
        fail only then. Asking for the start page once finds that out, and the
        page is built when the user opens it."""
        done = threading.Event()

        def ask():
            try:
                urllib.request.urlopen('http://127.0.0.1:%d/' % self.port, timeout=seconds).read(1)
            except Exception:
                pass
            done.set()
        threading.Thread(target=ask, daemon=True).start()
        end = time.time() + seconds
        while time.time() < end and not done.wait(0.2) and self.proc.poll() is None:
            pass
        for _ in range(5):                   # a server that gives up says so a moment later
            if self.proc.poll() is not None:
                raise Stop(self.ended())
            time.sleep(0.1)

    def run(self, cmd, what, seconds=900, cwd=None):
        self.write('$ %s\n' % (cmd if isinstance(cmd, str) else ' '.join(cmd)))
        self.state('installing', step=what)
        p = subprocess.Popen(cmd, cwd=cwd or self.dir, env=self.env, shell=isinstance(cmd, str), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, start_new_session=True)
        timer = threading.Timer(seconds, lambda: os.killpg(p.pid, signal.SIGKILL))
        timer.start()
        for line in iter(p.stdout.readline, b''):
            self.write(line)
        p.wait()
        timer.cancel()
        return p.returncode == 0

    # ---- what is this? ----------------------------------------------------
    def has(self, *names):
        return next((n for n in names if os.path.isfile(os.path.join(self.dir, n))), None)

    def sources(self, exts, limit=400):
        out = []
        for d, dirs, names in os.walk(self.dir):
            dirs[:] = [x for x in dirs if x not in SKIP and not x.startswith('.')]
            for n in names:
                if n.endswith(exts) and len(out) < limit:
                    out.append(os.path.join(d, n))
        return out

    def read(self, f):
        try:
            with open(os.path.join(self.dir, f), encoding='utf-8', errors='replace') as h:
                return h.read(600_000)
        except OSError:
            return ''

    def plan(self):
        """(kind, port, command) after installing what is missing."""
        custom = (self.req.get('command') or '').strip()
        if self.file and self.file.endswith('.py'):
            return self.python(os.path.basename(self.file), custom)
        if self.file and re.search(r'\.[cm]?[jt]s$', self.file):
            return self.node(custom, os.path.basename(self.file))
        if self.file and re.search(r'\.html?$', self.file, re.I):
            return self.static()
        node = self.has('package.json') or self.is_next()
        if node and not (self.has('manage.py') or (custom and re.match(r'(?:python|flask|uvicorn|streamlit|gunicorn)', custom))):
            return self.node(custom)
        py = self.has('manage.py', 'app.py', 'main.py', 'server.py', 'streamlit_app.py', 'run.py', 'wsgi.py', 'index.py')
        if py or self.has('requirements.txt', 'pyproject.toml') or (custom and re.match(r'(?:python|flask|uvicorn|streamlit|gunicorn)', custom)):
            if not py:
                py = next((os.path.relpath(f, self.dir) for f in self.sources(('.py',)) if re.search(r'\b(?:Flask|FastAPI|Starlette|Dash)\(|import streamlit|import gradio', self.read(f))), None)
            return self.python(py, custom)
        js = self.has('server.js', 'server.mjs', 'server.ts', 'index.js', 'index.mjs', 'app.js', 'main.js')
        if js and re.search(r'createServer|express|fastify|hono|koa|\.listen\(', self.read(js)):
            return self.node(custom, js)
        if self.has('go.mod', 'main.go'):
            return 'Go', self.want or 8080, custom or 'go run .'
        if self.has('Cargo.toml'):
            return 'Rust', self.want or 8080, custom or 'cargo run'
        cs = [f for f in os.listdir(self.dir) if f.endswith('.csproj')]
        if cs:
            port = self.want or 5000
            return '.NET', port, custom or 'dotnet run --urls http://127.0.0.1:%d' % port
        if custom:
            return 'App', self.want or 3000, custom
        if self.has('index.html'):
            return self.static()
        raise Stop('No app found in %s. Expected a package.json, app.py, main.py, manage.py, server.js, go.mod or index.html, or pass `command` with how to start it.' % self.dir)

    def static(self):
        port = self.want or 8000
        return 'Static files', port, 'python3 -m http.server %d --bind 127.0.0.1' % port

    def is_next(self):
        return any(os.path.isfile(os.path.join(self.dir, d, 'page' + e)) for d in ('app', 'src/app') for e in ('.tsx', '.jsx', '.ts', '.js')) or self.has('next.config.js', 'next.config.mjs', 'next.config.ts')

    def node(self, custom, entry=None):
        pkg_file = os.path.join(self.dir, 'package.json')
        try:
            pkg = json.loads(self.read('package.json') or '{}')
        except ValueError as e:
            raise Stop('package.json is not valid JSON: %s' % e)
        had = os.path.isfile(pkg_file)
        deps = dict(pkg.get('dependencies') or {}, **(pkg.get('devDependencies') or {}))
        nextjs = 'next' in deps or bool(self.is_next())
        add = []
        if nextjs:
            add = [p for p in ('next', 'react', 'react-dom') if p not in deps]
            if self.sources(('.ts', '.tsx'), 1):
                add += [p for p in ('typescript@^5', '@types/node', '@types/react', '@types/react-dom') if p.split('@^')[0] not in deps]   # 7 has no compiler API for Next.js 15
            css = ''.join(self.read(f) for f in self.sources(('.css',), 20))
            if re.search(r'@import\s+["\']tailwindcss', css):
                add += [p for p in ('tailwindcss', '@tailwindcss/postcss') if p not in deps]
                if not self.has('postcss.config.mjs', 'postcss.config.js', 'postcss.config.cjs'):
                    with open(os.path.join(self.dir, 'postcss.config.mjs'), 'w') as h:
                        h.write('export default { plugins: { "@tailwindcss/postcss": {} } };\n')
        # Packages the source uses but package.json does not name.
        found = subprocess.run(['node', '-e', SCAN_JS, self.dir], capture_output=True, text=True, timeout=60).stdout.split()
        add += [p for p in found if p not in deps and p not in [x.split('@^')[0] for x in add] and p != pkg.get('name')]
        if not had:
            pkg = {'name': self.name, 'private': True}
            if nextjs:
                pkg['scripts'] = {'dev': 'next dev', 'build': 'next build', 'start': 'next start'}
            elif entry:
                pkg['scripts'] = {'start': 'node ' + entry}
                if re.search(r'^\s*import\s.+from\s', self.read(entry), re.M) and not entry.endswith('.cjs'):
                    pkg['type'] = 'module'
            with open(pkg_file, 'w') as h:
                json.dump(pkg, h, indent=2)
        mods = os.path.join(self.dir, 'node_modules')
        stamp = os.path.join(mods, '.run-app')
        want = json.dumps([deps, add], sort_keys=True)
        old = open(stamp).read() if os.path.isfile(stamp) else ''
        if (deps or add) and (old != want or not os.path.isdir(mods)):
            if not self.run(['npm', 'install', '--legacy-peer-deps', '--loglevel=error'] + add, 'npm install'):
                raise Stop('npm install failed.')
            self.info['installed'] = add
            fresh = json.loads(self.read('package.json') or '{}')
            os.makedirs(mods, exist_ok=True)
            with open(stamp, 'w') as h:
                h.write(json.dumps([dict(fresh.get('dependencies') or {}, **(fresh.get('devDependencies') or {})), []], sort_keys=True))
        if os.path.isfile(os.path.join(self.dir, 'prisma/schema.prisma')) and ('prisma' in deps or '@prisma/client' in deps):
            self.run('npx prisma generate && npx prisma db push', 'prisma')
        scripts = pkg.get('scripts') or {}
        dev = scripts.get('dev') or ''
        simple = not re.search(r'concurrently|&&|npm-run-all|turbo|run-p', dev)
        bin_ = lambda n: './node_modules/.bin/' + n
        if custom:
            return ('Next.js' if nextjs else 'Node.js'), self.want or 3000, custom
        if nextjs and simple and not re.search(r'\bnode\b|tsx', dev):
            port = self.want or 3000
            return 'Next.js', port, '%s dev -p %d -H 127.0.0.1' % (bin_('next'), port)
        if 'vite' in deps and simple and (not dev or re.match(r'\s*vite\b', dev)) and not entry:
            port = self.want or 5173
            return 'Vite', port, '%s --port %d --host 127.0.0.1 --strictPort' % (bin_('vite'), port)
        for dep, kind, port, cmd in (('astro', 'Astro', 4321, '%s dev --port %d --host 127.0.0.1'), ('nuxt', 'Nuxt', 3000, '%s dev --port %d --host 127.0.0.1')):
            if dep in deps and simple and not entry:
                port = self.want or port
                return kind, port, cmd % (bin_(dep), port)
        kind = next((k for d, k in (('express', 'Express'), ('fastify', 'Fastify'), ('hono', 'Hono'), ('koa', 'Koa'), ('@nestjs/core', 'NestJS')) if d in deps or d in add), 'Node.js')
        if not entry and dev:
            return kind, self.want or 3000, 'npm run dev'
        if not entry and scripts.get('start'):
            return kind, self.want or 3000, 'npm start'
        entry = entry or pkg.get('main') or self.has('server.js', 'server.mjs', 'index.js', 'index.mjs', 'app.js', 'src/index.js', 'src/server.js', 'server.ts', 'src/index.ts')
        if not entry:
            raise Stop('package.json has no dev or start script and no server.js or index.js. Add a start script or pass `command`.')
        return kind, self.want or 3000, 'node --watch-preserve-output --watch %s' % entry

    def python(self, entry, custom):
        text = self.read(entry) if entry else ''
        everything = text + '\n'.join(self.read(f) for f in self.sources(('.py',), 80))
        need = []
        if self.has('requirements.txt'):
            for line in self.read('requirements.txt').splitlines():
                line = line.split('#')[0].strip()
                m = re.match(r'[A-Za-z0-9._-]+', line)
                if m and not line.startswith('-') and not self.installed(m.group(0)):
                    need.append(line)
        import importlib.util
        sys.path[:0] = [WORK + '/.deps', self.dir]
        named = {re.split(r'[<>=!~\[; ]', x)[0].lower() for x in need}
        for mod in sorted(set(re.findall(r'^\s*(?:import|from)\s+([A-Za-z_]\w*)', everything, re.M))):
            if mod in sys.stdlib_module_names or os.path.exists(os.path.join(self.dir, mod)) or os.path.exists(os.path.join(self.dir, mod + '.py')):
                continue
            try:
                known = importlib.util.find_spec(mod) is not None
            except (ImportError, ValueError):
                known = True
            pip = PIP_NAME.get(mod, mod)
            if not known and pip.lower() not in named and not any(os.path.basename(f)[:-3] == mod or os.path.basename(os.path.dirname(f)) == mod for f in self.sources(('.py',), 200)):
                need.append(pip)
        if need:
            if not self.run([sys.executable, '-m', 'pip', 'install', '--upgrade'] + need, 'pip install'):
                raise Stop('pip install failed.')
            self.info['installed'] = need
        py = 'python3'
        if custom:
            kind = 'Streamlit' if 'streamlit' in custom else 'Python'
            return kind, self.want or 8000, custom
        if not entry:
            raise Stop('No Python app found in %s. Pass the file, or `command`.' % self.dir)
        mod = entry[:-3].replace('/', '.')
        own = re.search(r'\b(?:uvicorn\.run|app\.run|socketio\.run|server\.run|run_simple|serve|web\.run_app)\s*\(', text)
        if entry.endswith('manage.py'):
            port = self.want or 8000
            return 'Django', port, '%s %s migrate --noinput && %s %s runserver 127.0.0.1:%d' % (py, entry, py, entry, port)
        if re.search(r'^\s*(?:import|from)\s+streamlit\b', text, re.M):
            port = self.want or 8501
            return 'Streamlit', port, '%s -m streamlit run %s --server.port %d --server.address 127.0.0.1 --server.headless true --server.runOnSave true --browser.gatherUsageStats false' % (py, entry, port)
        if re.search(r'^\s*(?:import|from)\s+gradio\b', text, re.M):
            port = self.want or 7860
            self.env.update(GRADIO_SERVER_PORT=str(port), GRADIO_SERVER_NAME='127.0.0.1')
            return 'Gradio', port, '%s %s' % (py, entry)
        m = re.search(r'^(\w+)\s*(?::[^=\n]+)?=\s*(?:\w+\.)?(FastAPI|Starlette|Litestar|Quart)\s*\(', text, re.M)
        if m:
            port = self.want or 8000
            return m.group(2), port, '%s -m uvicorn %s:%s --host 127.0.0.1 --port %d --reload' % (py, mod, m.group(1), port) if not own or m.group(2) != 'Quart' else '%s %s' % (py, entry)
        if re.search(r'\bFlask\s*\(', everything):
            port = self.want or 5000
            return 'Flask', port, '%s %s' % (py, entry) if own else '%s -m flask --app %s run --host 127.0.0.1 --port %d --debug' % (py, mod, port)
        kind = next((k for r, k in ((r'\bdash\b', 'Dash'), (r'\bnicegui\b', 'NiceGUI'), (r'\bpanel\b', 'Panel'), (r'\bbottle\b', 'Bottle'), (r'\baiohttp\b', 'aiohttp'), (r'\btornado\b', 'Tornado')) if re.search(r'^\s*(?:import|from)\s+' + r, text, re.M)), 'Python')
        if kind == 'Panel' and '.servable(' in text:
            port = self.want or 5006
            return kind, port, '%s -m panel serve %s --port %d --address 127.0.0.1 --autoreload --allow-websocket-origin "*"' % (py, entry, port)
        return kind, self.want or {'Dash': 8050, 'NiceGUI': 8080}.get(kind, 8000), '%s %s' % (py, entry)

    def installed(self, name):
        from importlib import metadata
        try:
            sys.path.insert(0, WORK + '/.deps')
            metadata.version(name)
            return True
        except metadata.PackageNotFoundError:
            return False
        finally:
            sys.path.pop(0)

    # ---- running ----------------------------------------------------------
    def start(self, port, command):
        self.env.update(PORT=str(port), HOST='127.0.0.1')
        self.write('$ %s\n' % command)
        self.proc = subprocess.Popen(['bash', '-c', command], cwd=self.dir, env=self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, start_new_session=True)

        def pump():
            fd = self.proc.stdout.fileno()
            while True:
                data = os.read(fd, 65536)
                if not data:
                    return
                self.write(data)
        threading.Thread(target=pump, daemon=True).start()

    def find_port(self, wanted, seconds):
        """The port the app answers on: the one it was given, one it prints, or a usual one."""
        end = time.time() + seconds
        seen = {}
        while time.time() < end:
            if self.proc.poll() is not None:
                time.sleep(0.3)
                raise Stop(self.ended())
            said = [int(x) for x in re.findall(r'(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\*|port)[: =]+(\d{4,5})\b', '\n'.join(self.recent[-200:]), re.I)]
            for p in dict.fromkeys([wanted] + said + COMMON):
                if p in seen or p == RELAY or not 1024 <= p < 65536 or not connects(p):
                    continue
                seen[p] = time.time()
            if wanted in seen:
                return wanted
            if seen and time.time() - min(seen.values()) > 1.5:         # another server may still be coming up
                pages = [p for p in seen if is_page(p)]
                return (pages or list(seen))[0]
            time.sleep(0.25)
        raise Stop('The app started but answers on no port after %d s. It must listen on the PORT given in the environment (or say its port in `port`).' % seconds)

    def watch(self):
        """Files changed from outside this container raise no event in here, so a
        dev server would never reload: say it again from the inside."""
        seen = None
        while True:
            now = {}
            for d, dirs, names in os.walk(self.dir):
                dirs[:] = [x for x in dirs if x not in SKIP]
                for n in names:
                    f = os.path.join(d, n)
                    if len(now) < 4000 and re.search(r'\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx?|css|scss|less|html?|json|py|toml|ya?ml|jinja2?|j2|env)$', n):
                        try:
                            now[f] = os.stat(f).st_mtime_ns
                        except OSError:
                            pass
            if seen is not None:
                for f, t in now.items():
                    if seen.get(f) != t:
                        try:
                            with open(f, 'r+b') as h:
                                first = h.read(1)
                                if first:
                                    h.seek(0)
                                    h.write(first)
                            now[f] = os.stat(f).st_mtime_ns
                        except OSError:
                            pass
            seen = now
            time.sleep(1)


SCAN_JS = r'''
const fs=require('fs'),path=require('path'),root=process.argv[1],skip=new Set(['node_modules','.git','.next','dist','build','.cache','public','.svelte-kit','.nuxt','.astro']);
const built=new Set(require('module').builtinModules),out=new Set();let n=0,alias=[];
for(const f of['tsconfig.json','jsconfig.json'])try{for(const m of(/"paths"\s*:\s*\{([\s\S]*?)\}/.exec(fs.readFileSync(path.join(root,f),'utf8'))||[,''])[1].matchAll(/"([^"*]+)\*?"\s*:/g))alias.push(m[1])}catch{}
(function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(skip.has(e.name)||e.name.startsWith('.'))continue;const f=path.join(d,e.name);if(e.isDirectory())walk(f);else if(/\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/.test(e.name)&&n++<600&&fs.statSync(f).size<5e5){
const t=fs.readFileSync(f,'utf8').replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'').replace(/import\s+type\s[^;\n]*/g,'');
for(const m of t.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*)(["'])([^"'\n$`{}\s]+)\1/g)){const s=m[2];if(/^(?:[./#~]|@\/|node:|https?:|data:|virtual:|astro:|\$)/.test(s)||alias.some(a=>s.startsWith(a)))continue;const p=s.startsWith('@')?s.split('/').slice(0,2).join('/'):s.split('/')[0];
if(!built.has(p)&&/^(?:@[\w.-]+\/)?[\w][\w.-]*$/.test(p)&&!['server-only','client-only','geist/font'].includes(p)&&!fs.existsSync(path.join(root,p))&&!fs.existsSync(path.join(root,'src',p)))out.add(p)}}}})(root);
console.log([...out].join('\n'));
'''


def connects(port):
    for host in ('127.0.0.1', '::1'):
        try:
            socket.create_connection((host, port), 0.3).close()
            return host
        except OSError:
            pass
    return None


def is_page(port):
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open('http://localhost:%d/' % port, timeout=8) as r:
            return 'text/html' in (r.headers.get('content-type') or '')
    except Exception:
        return False


def relay(app):
    """0.0.0.0:8900 -> the app, which mostly listens on 127.0.0.1 only."""
    srv = socket.socket()
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(('0.0.0.0', RELAY))
    srv.listen(256)

    def serve(a):
        b = None
        for host in ('127.0.0.1', '::1'):
            try:
                b = socket.create_connection((host, app.port), 5)
                break
            except (OSError, TypeError):
                continue
        if not b:
            a.close()
            return
        b.settimeout(None)
        sel = selectors.DefaultSelector()
        sel.register(a, selectors.EVENT_READ, b)
        sel.register(b, selectors.EVENT_READ, a)
        try:
            while sel.get_map():
                for key, _ in sel.select():
                    data = key.fileobj.recv(65536)
                    if data:
                        key.data.sendall(data)
                    else:
                        sel.unregister(key.fileobj)
                        try:
                            key.data.shutdown(socket.SHUT_WR)
                        except OSError:
                            pass
        except OSError:
            pass
        finally:
            sel.close()
            a.close()
            b.close()

    while True:
        c, _ = srv.accept()
        threading.Thread(target=serve, args=(c,), daemon=True).start()


def main():
    app = App(json.loads(sys.argv[1]))

    def bye(*_):
        if app.proc:
            try:
                os.killpg(app.proc.pid, signal.SIGTERM)
            except OSError:
                pass
        os._exit(0)
    signal.signal(signal.SIGTERM, bye)
    try:
        app.state('starting', step='')
        kind, port, command = app.plan()
        app.info.update(kind=kind, command=command)
        app.state('starting', step='starting')
        app.start(port, command)
        app.port = app.find_port(port, 120)
        app.first_answer()
        threading.Thread(target=relay, args=(app,), daemon=True).start()
        threading.Thread(target=app.watch, daemon=True).start()
        app.state('running', step='')
        app.proc.wait()
        time.sleep(0.3)
        app.state('failed', error=app.ended(), output=app.tail())
    except Stop as e:
        app.state('failed', error=str(e), output=app.tail())
    except Exception as e:
        app.state('failed', error='%s: %s' % (type(e).__name__, e), output=app.tail())
    if app.proc and app.proc.poll() is None:
        os.killpg(app.proc.pid, signal.SIGKILL)
    shutil.rmtree(app.home + '/tmp', ignore_errors=True)
    sys.exit(1)


if __name__ == '__main__':
    main()
