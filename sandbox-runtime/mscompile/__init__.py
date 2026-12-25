"""Build programs from source: the library behind the compile_code skill.

One file, a snippet, or a project folder goes in; the built program, the
compiler's messages as a list, and (on request) the output of a test run come
out. C, C++, assembly, Go, Rust, C#, Java and TypeScript, for Linux and Windows.
The compilers themselves are plain commands on PATH, so scripts can call them
too; this package only saves the caller from knowing each one's flags.
"""
import hashlib
import os
import re
import shutil
import signal
import subprocess
import time

VERSION = '1.0'
WORK = '/workspace'
BUILD = WORK + '/build'
CACHE = WORK + '/.cache'
JOBS = '4'

EXT_LANG = {
    '.c': 'c', '.h': 'c', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.c++': 'cpp', '.hpp': 'cpp',
    '.s': 'gas', '.S': 'gas', '.asm': 'nasm', '.go': 'go', '.rs': 'rust', '.cs': 'csharp',
    '.java': 'java', '.ts': 'typescript', '.tsx': 'typescript',
}
LANG_EXT = {'c': '.c', 'cpp': '.cpp', 'gas': '.S', 'nasm': '.asm', 'go': '.go', 'rust': '.rs', 'csharp': '.cs', 'java': '.java', 'typescript': '.ts'}
ALIASES = {
    'c++': 'cpp', 'cxx': 'cpp', 'cc': 'cpp', 'c#': 'csharp', 'cs': 'csharp', 'dotnet': 'csharp', '.net': 'csharp', 'golang': 'go', 'rs': 'rust',
    'ts': 'typescript', 'asm': 'nasm', 'assembly': 'nasm', 'assembler': 'nasm', 'masm': 'nasm', 's': 'gas',
}
# Header -> what the linker needs for it, so the caller does not have to know.
LINUX_LIBS = {
    'math.h': 'm', 'cmath': 'm', 'pthread.h': 'pthread', 'thread': 'pthread', 'openssl/': 'ssl crypto', 'curl/': 'curl', 'zlib.h': 'z',
    'sqlite3.h': 'sqlite3', 'ncurses.h': 'ncurses', 'curses.h': 'ncurses', 'readline/': 'readline', 'pcap.h': 'pcap', 'pcap/': 'pcap',
    'security/pam': 'pam', 'crypt.h': 'crypt',
}
WINDOWS_LIBS = {
    'winsock2.h': 'ws2_32', 'ws2tcpip.h': 'ws2_32', 'winsock.h': 'ws2_32', 'wininet.h': 'wininet', 'winhttp.h': 'winhttp', 'wincrypt.h': 'crypt32',
    'bcrypt.h': 'bcrypt', 'iphlpapi.h': 'iphlpapi', 'shlwapi.h': 'shlwapi', 'psapi.h': 'psapi', 'dbghelp.h': 'dbghelp', 'urlmon.h': 'urlmon',
    'shellapi.h': 'shell32', 'shlobj.h': 'shell32 ole32', 'objbase.h': 'ole32', 'taskschd.h': 'taskschd ole32 oleaut32', 'winternl.h': 'ntdll',
    'commctrl.h': 'comctl32', 'mmsystem.h': 'winmm', 'wtsapi32.h': 'wtsapi32', 'userenv.h': 'userenv', 'math.h': 'm',
}
GO_ARCH = {'x64': 'amd64', 'x86': '386', 'amd64': 'amd64', 'arm64': 'arm64', 'aarch64': 'arm64', 'arm': 'arm', 'mips': 'mips', 'mipsle': 'mipsle', 'riscv64': 'riscv64'}


class Problem(Exception):
    """A request that cannot be built, with the sentence that says why."""

    def __init__(self, message, **extra):
        super().__init__(message)
        self.extra = extra


def _given(v):
    """None for what a model fills in when it has nothing to say."""
    if isinstance(v, str):
        v = v.strip()
        return None if v.lower() in ('', 'null', 'none', 'undefined') else v
    return v


def _flags(v):
    v = _given(v)
    if v is None:
        return []
    if isinstance(v, list):
        return [str(x) for x in v if str(x).strip()]
    import shlex
    return shlex.split(v)


def _inside(path):
    p = path if os.path.isabs(path) else os.path.join(WORK, path)
    p = os.path.normpath(p)
    if p != WORK and not p.startswith(WORK + '/'):
        raise Problem('%s is outside /workspace. Copy the source into /workspace first.' % path)
    return p


def _target(v):
    """'linux-x64' | 'linux-x86' | 'windows-x64' | 'windows-x86' | '<os>-<arch>' (Go)."""
    t = (_given(v) or 'linux-x64').lower().replace('_', '-').replace('/', '-').replace(' ', '-')
    named = {
        'linux': 'linux-x64', 'windows': 'windows-x64', 'win': 'windows-x64', 'exe': 'windows-x64', 'win64': 'windows-x64', 'win32': 'windows-x86',
        'x64': 'linux-x64', 'x86-64': 'linux-x64', 'amd64': 'linux-x64', 'x86': 'linux-x86', 'i386': 'linux-x86', '32': 'linux-x86', '64': 'linux-x64',
        'macos': 'darwin-arm64', 'mac': 'darwin-arm64', 'arm64': 'linux-arm64', 'arm': 'linux-arm',
    }
    t = named.get(t, t)
    m = re.match(r'(linux|windows|win|darwin|macos|freebsd|openbsd|netbsd|android)-(.+)$', t)
    if not m:
        raise Problem('unknown platform "%s". Use linux-x64, linux-x86, windows-x64 or windows-x86.' % v)
    system = {'win': 'windows', 'macos': 'darwin'}.get(m.group(1), m.group(1))
    arch = {'x86-64': 'x64', 'amd64': 'x64', '64': 'x64', 'i386': 'x86', 'i686': 'x86', '386': 'x86', '32': 'x86', 'aarch64': 'arm64'}.get(m.group(2), m.group(2))
    return system, arch


def _native_only(lang, system, arch):
    if system not in ('linux', 'windows') or arch not in ('x64', 'x86'):
        raise Problem('%s builds here for linux-x64, linux-x86, windows-x64 and windows-x86; only Go also builds for %s-%s.' % (lang, system, arch))


# ── Running commands ───────────────────────────────────────────────────────

class Job:
    def __init__(self, seconds):
        self.end = time.time() + seconds
        self.seconds = seconds
        self.commands = []
        self.text = ''
        self.timed_out = False
        self.env = dict(os.environ, GOMAXPROCS=JOBS, CARGO_BUILD_JOBS=JOBS, CARGO_TERM_COLOR='never', LC_ALL='C.UTF-8', TMPDIR=CACHE + '/tmp', GOTMPDIR=CACHE + '/tmp',
                        HOME=CACHE + '/home')      # the image's own home is read-only, which .NET does not survive
        for d in ('/tmp', '/home'):
            os.makedirs(CACHE + d, exist_ok=True)

    def run(self, argv, cwd, env=None):
        """Runs one step; returns its exit code and keeps the output."""
        shown = argv if isinstance(argv, str) else ' '.join(argv)
        self.commands.append(shown)
        left = self.end - time.time()
        if left <= 1:
            self.timed_out = True
            return 124
        code, out, late = _capture(argv, cwd, dict(self.env, **(env or {})), left)
        self.text += out
        if late:
            self.timed_out = True
            return 124
        return code


def _capture(argv, cwd, env, seconds, stdin=None, split=False):
    shell = isinstance(argv, str)
    p = subprocess.Popen(['bash', '-c', argv] if shell else argv, cwd=cwd, env=env, start_new_session=True,
                         stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE if split else subprocess.STDOUT)
    late = False
    try:
        out, err = p.communicate(stdin.encode() if stdin is not None else None, timeout=seconds)
    except subprocess.TimeoutExpired:
        late = True
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except OSError:
            p.kill()
        out, err = p.communicate()
    out = (out or b'').decode('utf-8', 'replace')
    if split:
        return p.returncode, out, (err or b'').decode('utf-8', 'replace'), late
    return p.returncode, out, late


# ── Reading what the compilers say ─────────────────────────────────────────

_MESSAGES = [
    # gcc, clang, nasm, javac, rustc and cargo (short format):  file:line[:col]: error: text
    re.compile(r'^(?P<file>[^\s:][^:\n]*?):(?P<line>\d+):(?:(?P<col>\d+):)? ?(?P<kind>fatal error|error|warning)(?:\[(?P<code>[\w:]+)\])?: (?P<text>.+)$'),
    # tsc, dotnet:  file(line,col): error CS1002: text
    re.compile(r'^\s*(?P<file>[^\s(][^(\n]*?)\((?P<line>\d+),(?P<col>\d+)\): (?P<kind>error|warning) (?P<code>[A-Z]+\d+): (?P<text>.+?)(?: \[[^\]]+\])?$'),
    # go:  file.go:line:col: text
    re.compile(r'^(?P<file>[^\s:][^:\n]*?\.go):(?P<line>\d+):(?P<col>\d+): (?P<text>.+)$'),
]
_LOOSE = re.compile(r'undefined reference to|cannot find -l|multiple definition of|No rule to make target|command not found|^(?:configure|CMake) ?[Ee]rror|^error(?:\[E\d+\]| TS\d+)?:|^make(?:\[\d+\])?: \*\*\* |: error (?:MSB|NU)\d+', re.M)


def _messages(text, cwd):
    errors, warnings, seen = [], 0, set()
    for raw in re.sub(r'\x1b\[[0-9;]*m', '', text).split('\n'):
        line = raw.rstrip()
        hit = next((m for m in (r.match(line) for r in _MESSAGES) if m), None)
        if hit:
            g = hit.groupdict()
            if g.get('kind') == 'warning':
                warnings += 1
                continue
            name = os.path.normpath(os.path.join(cwd, g['file']))
            item = {'file': name if name.startswith(WORK) else g['file'], 'line': int(g['line']), 'message': g['text'].strip()[:400]}
            if g.get('code'):
                item['code'] = g['code']
        elif _LOOSE.search(line):
            item = {'message': line.strip()[:400]}
        else:
            continue
        key = (item.get('file'), item.get('line'), item['message'])
        if key not in seen:
            seen.add(key)
            errors.append(item)
    return errors, warnings


def _hint(text, system='linux'):
    m = re.search(r'fatal error: (?:\'?([\w./+-]+\.h(?:pp)?)\'?)(?::| file) ', text)
    if m and system == 'windows' and re.match(r'openssl/|curl/|zlib|sqlite3|pcap|unistd|sys/|arpa/|netinet/|ncurses|readline', m.group(1)):
        return ('%s exists here only for Linux builds. In a Windows program use the system\'s own libraries: bcrypt.h (hashes, ciphers), winhttp.h or wininet.h (web), '
                'winsock2.h (sockets), windows.h (files, processes).' % m.group(1))
    if m:
        return ('The header %s is not installed and the system is read-only. If it belongs to the project, add its folder with flags "-I<folder>"; '
                'if it is a library, put its source in /workspace and build it first, or build without that feature.' % m.group(1))
    m = re.search(r'cannot find -l(\S+?):? ', text + ' ')
    if m:
        return 'The library "%s" is not installed; leave it out or build it from source in /workspace and pass -L<folder>.' % m.group(1)
    if re.search(r'undefined reference to|unresolved external', text):
        return 'A function is declared but not linked: pass every source file (files), or the missing library in flags (for example "-lssl").'
    if re.search(r'E0432|E0433|can\'t find crate|unresolved import', text):
        return 'The program uses crates. Make a Cargo project (Cargo.toml with the dependencies, src/main.rs) and pass its folder as path.'
    m = re.search(r'(?:^|\s)([\w.+-]+): (?:command )?not found', text)
    if m:
        return '"%s" is not installed here.' % m.group(1)
    return None


_OWN_HASH = [('SHA-256', 'SHA256', r'0x6a09e667'), ('SHA-512', 'SHA512', r'0x6a09e667f3bcc908'), ('SHA-1', 'SHA1', r'0xc3d2e1f0'), ('MD5', 'MD5', r'0xd76aa478')]


def _own_hash(sources):
    """A hash written out by hand is where small programs go wrong: name the library call."""
    text = ''
    for s in sources:
        if s.endswith(('.c', '.cc', '.cpp', '.cxx')):
            text += open(s, errors='replace').read().lower()
    for name, call, mark in reversed(_OWN_HASH):
        if re.search(mark, text) and 'openssl/' not in text and 'bcrypt.h' not in text:
            return ('This source implements %s itself. If one digest is wrong, do not debug the algorithm: call the library instead. Linux: #include <openssl/evp.h>, '
                    'EVP_Digest(data, len, out, &n, EVP_%s(), NULL). Windows: #include <bcrypt.h> after windows.h, BCRYPT_ALG_HANDLE a; BCryptOpenAlgorithmProvider(&a, BCRYPT_%s_ALGORITHM, NULL, 0); '
                    'BCryptHash(a, NULL, 0, data, len, out, size). '
                    'Both are linked automatically; #ifdef _WIN32 keeps them in one file.' % (name, call.lower(), call))
    return None


def _clip(text, limit=5000, trim=True):
    if trim:
        text = text.strip()
    if len(text) <= limit:
        return text
    return text[:limit // 3] + '\n[… %d characters left out …]\n' % (len(text) - limit) + text[-(limit - limit // 3):]


# ── What came out ──────────────────────────────────────────────────────────

def _kind(path):
    try:
        with open(path, 'rb') as f:
            head = f.read(4096)
    except OSError:
        return None
    if head[:4] == b'\x7fELF':
        bits = {1: '32-bit', 2: '64-bit'}.get(head[4], '')
        what = {1: 'object file', 2: 'program', 3: 'program'}.get(head[16], 'file')
        if head[16] == 3 and (re.search(r'\.so(\.|$)', path)):
            what = 'shared library'
        return 'Linux %s, %s' % (what, bits)
    if head[:2] == b'MZ':
        at = int.from_bytes(head[60:64], 'little')
        wide = head[at + 4:at + 6]
        bits = {b'\x64\x86': '64-bit', b'\x4c\x01': '32-bit', b'\x64\xaa': 'ARM64'}.get(wide, '')
        return 'Windows %s, %s' % ('library' if path.lower().endswith('.dll') else 'program', bits)
    if head[:8] == b'!<arch>\n':
        return 'static library'
    if head[:4] in (b'\xcf\xfa\xed\xfe', b'\xce\xfa\xed\xfe'):
        return 'macOS program'
    if head[:4] == b'\x00asm':
        return 'WebAssembly module'
    if head[:4] == b'PK\x03\x04' and path.endswith(('.jar', '.war')):
        return 'Java archive'
    return None


_NOISE = re.compile(r'(^|/)(\.git|node_modules|CMakeFiles|_deps|deps|incremental|obj|autom4te\.cache|\.cache|\.libs)(/|$)')


def _made_since(folder, start):
    found = []
    for base, dirs, files in os.walk(folder):
        rel = os.path.relpath(base, folder)
        dirs[:] = [d for d in dirs if not _NOISE.search('/' + d)]
        if rel != '.' and _NOISE.search(rel):
            continue
        for name in files:
            p = os.path.join(base, name)
            try:
                st = os.lstat(p)
            except OSError:
                continue
            if not os.path.isfile(p) or os.path.islink(p) or st.st_mtime < start - 1:
                continue
            kind = _kind(p)
            if kind and 'object file' not in kind and not name.startswith('a.out.'):
                found.append({'path': p, 'size': st.st_size, 'kind': kind})
    # Programs before libraries, the ones nearest to the project folder first.
    found.sort(key=lambda f: ('library' in f['kind'], f['path'].count('/'), -f['size']))
    return found


def _describe(path):
    return {'path': path, 'size': os.path.getsize(path), 'kind': _kind(path) or 'file'}


# ── One file ───────────────────────────────────────────────────────────────

def _includes(sources):
    text = ''
    for s in sources:
        try:
            with open(s, errors='replace') as f:
                text += f.read(400000)
        except OSError:
            pass
    return re.findall(r'^\s*#\s*include\s*[<"]([^>"]+)[>"]', text, re.M), text


def _libs(names, table):
    out = []
    for n in names:
        low = n.lower() if table is WINDOWS_LIBS else n
        for head, libs in table.items():
            if low == head or (head.endswith('/') or head == 'security/pam') and low.startswith(head):
                out += ['-l' + x for x in libs.split() if '-l' + x not in out]
    return out


def _c(job, lang, sources, out, system, arch, flags):
    _native_only('C and C++', system, arch)
    names, text = _includes(sources)
    cwd = os.path.dirname(sources[0])
    plus = 'g++' if lang == 'cpp' else 'gcc'
    if system == 'windows':
        cc = [('x86_64' if arch == 'x64' else 'i686') + '-w64-mingw32-' + plus, '-static']
        if re.search(r'\bwWinMain\s*\(', text):
            cc.append('-municode')
        if re.search(r'\bw?WinMain\s*\(', text):
            cc.append('-mwindows')
        elif re.search(r'\bwmain\s*\(', text):
            cc.append('-municode')
        libs = _libs(names, WINDOWS_LIBS)
    else:
        cc = [plus] + (['-m32'] if arch == 'x86' else [])
        libs = _libs(names, LINUX_LIBS)
        if '-static' in flags and '-lcrypto' in libs:
            libs += [x for x in ('-lz', '-lzstd') if x not in libs]
        if '-static' in flags and '-lsqlite3' in libs and '-lm' not in libs:
            libs.append('-lm')
    shared = ['-shared', '-fPIC'] if re.search(r'\.(so|dll)$', out) and '-shared' not in flags else []
    level = [] if any(re.match(r'-O', f) for f in flags) else ['-O2']
    warn = [] if '-w' in flags else ['-Wall']
    if lang == 'cpp':       # g++ would read the .c files of a mixed program as C++
        sources = [y for x in sources for y in (['-x', 'c', x, '-x', 'none'] if x.endswith('.c') else [x])]
    return job.run(cc + level + warn + shared + ['-o', out] + sources + flags + [x for x in libs if x not in flags], cwd)


def _asm(job, lang, sources, out, system, arch, flags):
    _native_only('Assembly', system, arch)
    cwd = os.path.dirname(sources[0])
    text = open(sources[0], errors='replace').read()
    bare = bool(re.search(r'\b_start\b', text)) and not re.search(r'^\s*(global|\.globl|\.global|extern)\s+_?main\b', text, re.M)
    if lang == 'gas':
        cc = ['gcc'] + (['-m32'] if arch == 'x86' else []) if system == 'linux' else [('x86_64' if arch == 'x64' else 'i686') + '-w64-mingw32-gcc']
        return job.run(cc + (['-nostartfiles', '-static'] if bare and '-c' not in flags else ['-no-pie'] if system == 'linux' else []) + ['-o', out] + sources + flags, cwd)
    fmt = {('linux', 'x64'): 'elf64', ('linux', 'x86'): 'elf32', ('windows', 'x64'): 'win64', ('windows', 'x86'): 'win32'}[(system, arch)]
    if '-f' in flags and 'bin' in flags or '-fbin' in flags:      # raw bytes (shellcode, boot sectors)
        return job.run(['nasm'] + flags + ['-o', out] + sources, cwd)
    objects = []
    for s in sources:
        o = out + '.' + os.path.basename(s) + '.o'
        code = job.run(['nasm', '-f', fmt] + flags + ['-o', o, s], cwd)
        if code:
            return code
        objects.append(o)
    if system == 'linux' and bare:
        code = job.run(['ld', '-m', 'elf_x86_64' if arch == 'x64' else 'elf_i386', '-o', out] + objects, cwd)
    else:
        cc = ['gcc', '-no-pie'] + (['-m32'] if arch == 'x86' else []) if system == 'linux' else [('x86_64' if arch == 'x64' else 'i686') + '-w64-mingw32-gcc']
        code = job.run(cc + ['-o', out] + objects, cwd)
    for o in objects:
        if os.path.exists(o):
            os.remove(o)
    return code


def _go_env(system, arch):
    a = GO_ARCH.get(arch, arch)
    env = {'GOOS': system, 'GOARCH': a}
    if (system, a) != ('linux', 'amd64'):
        env['CGO_ENABLED'] = '0'
    return env


def _go(job, sources, out, system, arch, flags):
    cwd = os.path.dirname(sources[0])
    text = '\n'.join(open(s, errors='replace').read() for s in sources)
    blocks = re.findall(r'^\s*import\s*\(([^)]*)\)', text, re.M) + re.findall(r'^\s*import\s+([^(\n]+)', text, re.M)
    outside = re.findall(r'"([\w-]+(?:\.[\w-]+)+/[^"]+)"', '\n'.join(blocks))
    if outside:
        # Packages from the internet need a module: made beside the output.
        folder = out + '-module'
        os.makedirs(folder, exist_ok=True)
        for s in sources:
            shutil.copy(s, folder)
        if not os.path.exists(folder + '/go.mod') and job.run(['go', 'mod', 'init', 'program'], folder):
            return 1
        if job.run(['go', 'mod', 'tidy'], folder):
            return 1
        return job.run(['go', 'build'] + flags + ['-o', out, '.'], folder, _go_env(system, arch))
    return job.run(['go', 'build'] + flags + ['-o', out] + sources, cwd, _go_env(system, arch))


def _rust(job, sources, out, system, arch, flags):
    if (system, arch) not in (('linux', 'x64'), ('windows', 'x64')):
        raise Problem('Rust builds here for linux-x64 and windows-x64.')
    win = ['--target', 'x86_64-pc-windows-gnu', '-C', 'linker=x86_64-w64-mingw32-gcc'] if system == 'windows' else []
    edition = [] if any('--edition' in f for f in flags) else ['--edition=2024']
    return job.run(['rustc', '-O', '--error-format=short'] + edition + win + flags + ['-o', out, sources[0]], os.path.dirname(sources[0]))


def _csharp(job, sources, out, system, arch, flags):
    name = re.sub(r'[^A-Za-z0-9_]', '_', os.path.splitext(os.path.basename(out))[0]) or 'program'
    folder = os.path.splitext(out)[0] + '-project'
    os.makedirs(folder, exist_ok=True)
    text = ''
    for s in sources:
        shutil.copy(s, folder)
        text += open(s, errors='replace').read()
    forms = 'System.Windows.Forms' in text
    if forms and system != 'windows':
        raise Problem('This program uses Windows Forms: build it with platform windows-x64.')
    with open('%s/%s.csproj' % (folder, name), 'w') as f:
        f.write('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0%s</TargetFramework>'
                '<ImplicitUsings>enable</ImplicitUsings><Nullable>disable</Nullable><AllowUnsafeBlocks>true</AllowUnsafeBlocks><InvariantGlobalization>true</InvariantGlobalization>'
                '<AssemblyName>%s</AssemblyName>%s</PropertyGroup></Project>\n'
                % ('-windows' if forms else '', name, '<UseWindowsForms>true</UseWindowsForms><EnableWindowsTargeting>true</EnableWindowsTargeting>' if forms else ''))
    rid = ['-r', {'linux': 'linux', 'windows': 'win'}.get(system, system) + '-' + arch, '--self-contained', 'false', '-p:PublishSingleFile=true'] if system != 'linux' else []
    return job.run(['dotnet', 'publish', '-c', 'Release', '-o', folder + '/out', '-v', 'q', '--nologo', '-m:1', '-nodeReuse:false', '-p:UseSharedCompilation=false'] + rid + flags, folder)


def _java(job, sources, out, flags):
    classes = out + '-classes'
    shutil.rmtree(classes, ignore_errors=True)
    os.makedirs(classes)
    code = job.run(['javac', '-encoding', 'UTF-8', '-d', classes] + flags + sources, os.path.dirname(sources[0]))
    if code:
        return code
    main = None
    for s in sources:
        text = open(s, errors='replace').read()
        if re.search(r'\bstatic\s+(?:public\s+)?void\s+main\s*\(', text) or re.search(r'\bpublic\s+static\s+void\s+main\b', text):
            pack = re.search(r'^\s*package\s+([\w.]+)\s*;', text, re.M)
            names = re.findall(r'\b(?:class|record|enum|interface)\s+(\w+)', text)
            stem = os.path.splitext(os.path.basename(s))[0]
            if names:
                main = (pack.group(1) + '.' if pack else '') + (stem if stem in names else names[0])
                break
    return job.run(['jar', '--create', '--file', out] + (['--main-class', main] if main else []) + ['-C', classes, '.'], WORK)


def _typescript(job, sources, out, flags):
    return job.run(['tsc', '--outDir', out, '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--esModuleInterop', '--skipLibCheck',
                    '--types', 'node', '--typeRoots', '/opt/typescript/node_modules/@types', '--pretty', 'false'] + flags + sources, os.path.dirname(sources[0]))


# ── A project folder ───────────────────────────────────────────────────────

BUILD_FILES = ('go.mod', 'Cargo.toml', 'CMakeLists.txt', 'meson.build', 'configure', 'configure.ac', 'configure.in', 'autogen.sh', 'Makefile', 'makefile', 'GNUmakefile', 'build.ninja', 'tsconfig.json')
_MAIN = re.compile(r'\b(?:int|void|auto|fn|func|Task|async Task)\s+(?:w?main|w?WinMain|Main)\s*\(|\bWinMain\s*\(|^\s*(?:global|\.globl|\.global)\s+(?:_start|_?main)\b', re.M)


def _has_build_file(folder):
    return any(n in BUILD_FILES or n.endswith(('.sln', '.slnx', '.csproj', '.fsproj', '.vbproj')) for n in os.listdir(folder))


def _loose_sources(folder, lang):
    """The source files of a folder that has no build file: one program."""
    found = {}
    for n in sorted(os.listdir(folder)):
        ext = os.path.splitext(n)[1]
        if ext in EXT_LANG and ext not in ('.h', '.hpp') and os.path.isfile(os.path.join(folder, n)):
            found.setdefault(EXT_LANG[ext], []).append(os.path.join(folder, n))
    if 'cpp' in found and lang in (None, 'c', 'cpp'):
        found = {'cpp': found['cpp'] + found.get('c', [])}
    files = found.get(lang) if lang else next(iter(found.values())) if len(found) == 1 else None
    if not files:
        raise Problem('No build file and no single set of source files in %s.' % folder, entries=sorted(os.listdir(folder))[:40],
                      hint='Pass the folder that holds the build file, the source file as path (several as files), or the exact build command as command.')
    if lang in ('typescript', 'rust') or len(files) == 1:
        return files
    mains = [f for f in files if _MAIN.search(open(f, errors='replace').read())]
    if len(mains) > 1:
        raise Problem('%s holds several programs: %s. Pass the one to build as path.' % (folder, ', '.join(os.path.basename(m) for m in mains)))
    return mains + [f for f in files if f not in mains]


def _project(job, folder, system, arch, flags):
    """Builds with the project's own build system; returns (exit code, its name)."""
    has = lambda *n: next((x for x in n if os.path.exists(os.path.join(folder, x))), None)
    native = (system, arch) == ('linux', 'x64')
    host = '%s-w64-mingw32' % ('x86_64' if arch == 'x64' else 'i686') if system == 'windows' else None
    m32 = {'CFLAGS': '-O2 -m32', 'CXXFLAGS': '-O2 -m32', 'LDFLAGS': '-m32'} if (system, arch) == ('linux', 'x86') else {}
    if has('go.mod'):
        os.makedirs(folder + '/bin', exist_ok=True)
        return job.run(['go', 'build'] + flags + ['-o', 'bin/', './...'], folder, _go_env(system, arch)), 'go'
    if has('Cargo.toml'):
        win = ['--target', 'x86_64-pc-windows-gnu'] if system == 'windows' else []
        return job.run(['cargo', 'build', '--release', '--message-format', 'short'] + win + flags, folder,
                       {'CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER': 'x86_64-w64-mingw32-gcc'}), 'cargo'
    net = next((f for f in sorted(os.listdir(folder)) if f.endswith(('.sln', '.slnx', '.csproj', '.fsproj', '.vbproj'))), None)
    if net:
        rid = [] if native else ['-r', {'windows': 'win'}.get(system, system) + '-' + arch, '--self-contained', 'false']
        return job.run(['dotnet', 'build', net, '-c', 'Release', '-v', 'q', '--nologo', '-m:1', '-nodeReuse:false', '-p:UseSharedCompilation=false', '-p:EnableWindowsTargeting=true'] + rid + flags, folder), 'dotnet'
    if has('CMakeLists.txt'):
        cross = ['-DCMAKE_SYSTEM_NAME=Windows', '-DCMAKE_C_COMPILER=%s-gcc' % host, '-DCMAKE_CXX_COMPILER=%s-g++' % host] if host else []
        code = job.run(['cmake', '-S', '.', '-B', 'build', '-DCMAKE_BUILD_TYPE=Release'] + cross + flags, folder, m32)
        return code or job.run(['cmake', '--build', 'build', '-j', JOBS], folder), 'cmake'
    if has('meson.build'):
        code = job.run(['meson', 'setup', 'build'] + flags, folder, m32) if not os.path.isdir(folder + '/build') else 0
        return code or job.run(['ninja', '-C', 'build', '-j', JOBS], folder), 'meson'
    if has('configure', 'configure.ac', 'configure.in', 'autogen.sh') and not (has('Makefile') and not flags):
        if not has('configure'):
            code = job.run(['sh', 'autogen.sh'] if has('autogen.sh') else ['autoreconf', '-fi'], folder)
            if code and not has('configure'):
                return code, 'autotools'
        code = job.run(['sh', './configure'] + (['--host=' + host] if host else []) + flags, folder, m32)
        return code or job.run(['make', '-j', JOBS], folder), 'configure + make'
    if has('Makefile', 'makefile', 'GNUmakefile'):
        cc = ['CC=%s-gcc' % host, 'CXX=%s-g++' % host] if host else (['CC=gcc -m32', 'CXX=g++ -m32'] if m32 else [])
        return job.run(['make', '-j', JOBS] + cc + flags, folder), 'make'
    if has('build.ninja'):
        return job.run(['ninja', '-j', JOBS] + flags, folder), 'ninja'
    if has('tsconfig.json'):
        return job.run(['tsc', '-p', '.', '--pretty', 'false'] + flags, folder), 'tsc'
    raise Problem('No build file in %s.' % folder)


# ── The skill ──────────────────────────────────────────────────────────────

def _guess(code):
    if re.search(r'^\s*package\s+main\b', code, re.M):
        return 'go'
    if re.search(r'\bfn\s+main\s*\(', code):
        return 'rust'
    if re.search(r'^\s*using\s+System\b|\bConsole\.Write', code, re.M):
        return 'csharp'
    if re.search(r'\bpublic\s+static\s+void\s+main\s*\(\s*String\b|\bSystem\.out\.', code):
        return 'java'
    if re.search(r'^\s*#\s*include\s*<(iostream|string|vector|map|memory|thread|algorithm|cstdio|cstdlib|fstream)>|\bstd::', code, re.M):
        return 'cpp'
    if re.search(r'^\s*#\s*include\b', code, re.M) or re.search(r'\bint\s+main\s*\(', code):
        return 'c'
    if re.search(r'^\s*(section|segment)\s+\.?\w+|^\s*global\s+\w+|^\s*bits\s+(16|32|64)', code, re.M | re.I):
        return 'nasm'
    if re.search(r'^\s*\.(globl|global|text|section|intel_syntax)\b', code, re.M):
        return 'gas'
    if re.search(r':\s*(string|number|boolean)\b|\binterface\s+\w+\s*\{', code):
        return 'typescript'
    return None


def _above(path, names):
    """The nearest folder at or above a source file that holds a build file."""
    d = os.path.dirname(path)
    while d.startswith(WORK + '/'):
        if any(os.path.exists(os.path.join(d, n)) for n in names):
            return d
        d = os.path.dirname(d)
    return None


def _test_run(program, args, stdin, seconds, env):
    kind = _kind(program) or ''
    if program.endswith('.jar'):
        argv = ['java', '-jar', program]
    elif program.endswith('.js'):
        argv = ['node', program]
    elif program.endswith('.dll') and os.path.exists(program[:-4] + '.runtimeconfig.json'):
        argv = ['dotnet', program]
    elif kind.startswith('Linux program, 64-bit'):
        argv = [program]
    elif kind.startswith('Linux program, 32-bit'):
        return {'skipped': '32-bit programs cannot be started in this sandbox; build for linux-x64 to test it.'}
    else:
        return {'skipped': 'not started: a %s does not run in this Linux sandbox.' % (kind or 'file of this kind')}
    t = time.time()
    code, out, err, late = _capture(argv + args, os.path.dirname(program), env, seconds, stdin, split=True)
    r = {'exitCode': None if late else code, 'stdout': _clip(out, 6000, False), 'stderr': _clip(err, 3000, False), 'seconds': round(time.time() - t, 2)}
    if late:
        r['stoppedAfterSeconds'] = seconds
    elif code is not None and code < 0:
        try:
            r['signal'] = signal.Signals(-code).name
        except ValueError:
            r['signal'] = str(-code)
    return r


def compile_code(params):
    try:
        return _compile(params or {})
    except Problem as e:
        return dict({'success': False, 'error': str(e)}, **e.extra)


def _compile(p):
    code = p.get('code') if isinstance(p.get('code'), str) and p.get('code').strip() else None
    paths = p.get('path')
    paths = [paths] if isinstance(paths, str) else list(paths or [])
    more = p.get('files')
    paths += [more] if isinstance(more, str) else list(more or [])
    paths = list(dict.fromkeys(_inside(x) for x in (_given(x) for x in paths) if x))
    command = _given(p.get('command'))
    flags = _flags(p.get('flags'))
    lang = _given(p.get('language'))
    lang = ALIASES.get(lang.lower(), lang.lower()) if lang else None
    if lang and lang not in LANG_EXT:
        raise Problem('language "%s" is not supported. Use c, cpp, asm, go, rust, csharp, java or typescript.' % p.get('language'))
    # The sandbox runner turns an argument called target or output into a path.
    platform = _given(p.get('platform')) or _given(p.get('target'))
    system, arch = _target(platform.replace(WORK + '/', '') if isinstance(platform, str) else platform)
    try:
        seconds = max(5, float(p.get('timeout') or 240))
    except (TypeError, ValueError):
        seconds = 240
    wanted = _given(p.get('output'))
    if wanted and os.path.dirname(wanted) in (WORK, '.'):
        wanted = os.path.basename(wanted)
    run = p.get('run') in (True, 'true', 'True', 1, '1', 'yes')
    if not code and not paths and not command:
        raise Problem('Give the source: path (a file or a project folder), files (several source files) or code.')
    for x in paths:
        if not os.path.exists(x):
            near = sorted(os.listdir(os.path.dirname(x)))[:30] if os.path.isdir(os.path.dirname(x)) else []
            raise Problem('%s does not exist.' % x, **({'entries': near} if near else {}))

    if code and not paths:
        lang = lang or _guess(code)
        if not lang:
            raise Problem('Which language is this code? Set language.')
        # Named after the code: snippets compiled side by side must not share a file.
        stem = os.path.splitext(os.path.basename(wanted))[0] if wanted else 'program-' + hashlib.sha1(code.encode()).hexdigest()[:4]
        if lang == 'java':
            m = re.search(r'\bpublic\s+(?:final\s+)?(?:class|record|enum)\s+(\w+)', code)
            stem = m.group(1) if m else 'Main'
        os.makedirs(BUILD, exist_ok=True)
        paths = [os.path.join(BUILD, stem + LANG_EXT[lang])]
        with open(paths[0], 'w') as f:
            f.write(code)

    job = Job(seconds)
    start = time.time()
    how = None
    built = []
    folder = paths[0] if paths and os.path.isdir(paths[0]) else None
    if not folder and paths and not command:
        # A file that belongs to a project is built with the project.
        own = {'go': ['go.mod'], 'rust': ['Cargo.toml']}.get(lang or EXT_LANG.get(os.path.splitext(paths[0])[1]))
        folder = (_above(paths[0], own) if own else None) or (os.path.dirname(paths[0]) if os.path.basename(paths[0]) in ('Makefile', 'CMakeLists.txt', 'Cargo.toml', 'go.mod', 'meson.build', 'configure') else None)
    if folder and not command and not _has_build_file(folder):
        paths, folder = _loose_sources(folder, EXT_LANG.get(LANG_EXT.get(lang))), None
    if command:
        cwd = folder or (os.path.dirname(paths[0]) if paths else WORK)
        exit_code = job.run('set -o pipefail; ' + command, cwd)
        how = 'command'
        job.commands[-1] = command
        built = _made_since(cwd, start) if not exit_code else []
        if system != 'linux' and not exit_code and not any('Windows' in b['kind'] for b in built):
            how = 'command (platform is ignored here: the command decides)'
    elif folder:
        cwd = folder
        exit_code, how = _project(job, folder, system, arch, flags)
        built = _made_since(folder, start) if not exit_code else []
    else:
        files = [x for x in paths if os.path.splitext(x)[1] not in ('.h', '.hpp')] or paths
        cwd = os.path.dirname(files[0])
        found = [EXT_LANG.get(os.path.splitext(x)[1]) for x in files]
        lang = lang if lang and not (lang == 'nasm' and found[0] == 'gas') else None
        lang = lang or ('cpp' if 'cpp' in found else next((x for x in found if x), None)) or _guess(open(files[0], errors='replace').read())
        if not lang:
            raise Problem('Which language is %s? Set language.' % os.path.basename(files[0]))
        stem = os.path.splitext(os.path.basename(files[0]))[0]
        usual = (system, arch) in (('linux', 'x64'), ('windows', 'x64')) or lang in ('java', 'typescript')
        plain = stem if usual else '%s-x86' % stem if arch == 'x86' else '%s-%s-%s' % (stem, system, arch)
        out = _inside(wanted if wanted and '/' in wanted else os.path.join(BUILD, wanted or plain))
        if os.path.isdir(out):
            out = os.path.join(out, stem)
        if lang == 'java' and not out.endswith('.jar'):
            out += '.jar'
        if system == 'windows' and lang in ('c', 'cpp', 'gas', 'nasm', 'go', 'rust') and not re.search(r'\.\w{2,4}$', out):
            out += '.exe'
        if out in files:
            out += '.bin'
        os.makedirs(os.path.dirname(out), exist_ok=True)
        if os.path.isfile(out):
            os.remove(out)          # an old program must not pass for the new one
        if lang in ('c', 'cpp'):
            exit_code = _c(job, lang, files, out, system, arch, flags)
        elif lang in ('gas', 'nasm'):
            exit_code = _asm(job, lang, files, out, system, arch, flags)
        elif lang == 'go':
            exit_code = _go(job, files, out, system, arch, flags)
        elif lang == 'rust':
            exit_code = _rust(job, files, out, system, arch, flags)
        elif lang == 'java':
            exit_code = _java(job, files, out, flags)
        elif lang == 'typescript':
            exit_code = _typescript(job, files, out, flags)
            made = os.path.join(out, stem + '.js')
            built = [_describe(made)] if not exit_code and os.path.exists(made) else []
        else:
            exit_code = _csharp(job, files, out, system, arch, flags)
            name = re.sub(r'[^A-Za-z0-9_]', '_', os.path.splitext(os.path.basename(out))[0])
            made = '%s-project/out/%s' % (os.path.splitext(out)[0], name)
            made = next((made + e for e in (('.exe',) if system == 'windows' else ('.dll', '')) if os.path.exists(made + e)), None)
            if made and not exit_code and system == 'windows':       # one file, complete on its own
                made = shutil.copy(made, os.path.splitext(out)[0] + '.exe')
            built = [_describe(made)] if made and not exit_code else []
        if not built and not exit_code and os.path.isfile(out):
            built = [_describe(out)]

    errors, warnings = _messages(job.text, cwd)
    ok = exit_code == 0 and not job.timed_out
    r = {'success': ok}
    if not ok:
        r['error'] = ('The build was stopped after %d s.' % job.seconds if job.timed_out
                      else errors[0]['message'] if len(errors) == 1 else '%d errors' % len(errors) if errors else 'The build failed (exit code %s).' % exit_code)
        if job.timed_out:
            r['hint'] = 'Give it longer with timeoutSeconds, or build less (one target, fewer features).'
        else:
            h = _hint(job.text, system)
            if h:
                r['hint'] = h
    if built:
        r['built'] = built[:12]
        if len(built) > 12:
            r['moreFiles'] = len(built) - 12
    r['command'] = job.commands[-1] if len(job.commands) == 1 else job.commands
    if how:
        r['buildSystem'] = how
    if warnings:
        r['warnings'] = warnings
    if errors:
        r['errors'] = errors[:25]
        if len(errors) > 25:
            r['moreErrors'] = len(errors) - 25
    if not ok or command or (warnings and warnings <= 10):
        r['output'] = _clip(job.text)
    if ok and lang in ('c', 'cpp') and not folder and not command:
        h = _own_hash(files)
        if h:
            r['hint'] = h
    if ok and run:
        if built:
            program = next((b['path'] for b in built if 'library' not in b['kind'] or b['path'].endswith('.dll')), built[0]['path'])
            try:
                limit = min(120.0, max(1.0, float(p.get('runSeconds') or 10)))
            except (TypeError, ValueError):
                limit = 10.0
            limit = min(limit, max(2.0, job.end + 8 - time.time()))
            args = p.get('args')
            args = [str(x) for x in args] if isinstance(args, list) else _flags(args)
            r['run'] = _test_run(program, args, p.get('stdin') if isinstance(p.get('stdin'), str) else None, limit, job.env)
        else:
            r['run'] = {'skipped': 'the build made no program to start.'}
    if ok and built and not any(b['path'].startswith(WORK + '/artifacts/') for b in built):
        r['note'] = 'Built in the workspace. To give the file to the user call make_downloadable with its path.'
    return r
