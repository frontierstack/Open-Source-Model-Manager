/**
 * Turns a page, a component or a front-end project into ONE self-contained
 * HTML file: libraries, styles, fonts, pictures and workers all inside, so it
 * runs in the chat preview, from disk and without internet.
 *
 * Vite does the bundling. What is added here is everything a model gets wrong
 * or leaves to a CDN: script/link tags and import addresses of the public CDNs
 * are answered from the libraries installed in this image, Tailwind and Google
 * Fonts tags become real CSS, JSX in a "text/babel" tag is compiled, a missing
 * npm package is installed for this build, and missing files are reported
 * instead of failing in the browser.
 *
 * Called by msweb/__init__.py: node build.mjs <request.json> <result.json>
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { Next } from './next.mjs';

const LIBS = process.env.MSWEB_LIBS || '/opt/msweb/node_modules';
const need = createRequire(LIBS + '/_.js');
const load = async (name) => { const m = await import(pathToFileURL(need.resolve(name)).href); return m; };
const [, , requestFile, resultFile] = process.argv;
const req = JSON.parse(fs.readFileSync(requestFile, 'utf8'));
const { source, stage, extra } = req;       // extra: folder holding the node_modules installed for this build
const notes = [], missing = [], used = new Map(), installed = [];
const note = (t) => { if (!notes.includes(t)) notes.push(t); };
const next = new Next(stage, note);

const CODE = /\.(?:m?[jt]sx?|cjs|vue|svelte)$/i;
const TEXTUAL = /\.(?:html?|m?[jt]sx?|cjs|vue|svelte|css|scss|sass|less|json|mdx?)$/i;
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm', glb: 'model/gltf-binary', gltf: 'model/gltf+json', hdr: 'application/octet-stream',
    exr: 'application/octet-stream', obj: 'text/plain', mtl: 'text/plain', stl: 'model/stl', ply: 'application/octet-stream', fbx: 'application/octet-stream', json: 'application/json', geojson: 'application/json', topojson: 'application/json',
    csv: 'text/csv', tsv: 'text/tab-separated-values', txt: 'text/plain', md: 'text/markdown', xml: 'application/xml', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', glsl: 'text/plain',
    vert: 'text/plain', frag: 'text/plain', pdf: 'application/pdf', riv: 'application/octet-stream', lottie: 'application/octet-stream' };

const read = (f) => fs.readFileSync(f, 'utf8');
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
const dataUri = (f) => `data:${MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream'};base64,${fs.readFileSync(f).toString('base64')}`;

/** Files of the staged source, relative paths, without dependencies. */
function files(dir = stage, base = '') {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.isSymbolicLink()) continue;
        const rel = base ? `${base}/${e.name}` : e.name;
        if (e.isDirectory()) out.push(...files(path.join(dir, e.name), rel));
        else if (e.isFile()) out.push(rel);
    }
    return out;
}

// ---- packages ------------------------------------------------------------
const pkgName = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
function pkgDir(name) {
    for (const base of [path.join(stage, 'node_modules'), extra && path.join(extra, 'node_modules'), LIBS]) {
        if (base && isFile(path.join(base, name, 'package.json'))) return path.join(base, name);
    }
    return null;
}
const pkgJson = (name) => { const d = pkgDir(name); return d ? JSON.parse(read(path.join(d, 'package.json'))) : null; };
const OPEN_LICENSE = /^\(?(?:Standard 'no charge'|MIT|ISC|0BSD|BSD|Apache|Unlicense|CC0|CC-BY-4|OFL|MPL|Zlib|WTFPL|BlueOak|Python|Artistic|EPL|LGPL)/i;
function use(name) {
    if (used.has(name)) return;
    const j = pkgJson(name);
    if (j) used.set(name, { version: j.version, license: typeof j.license === 'string' ? j.license : j.license?.type || '' });
}
const ALIAS_NAMES = { 'font-awesome': '@fortawesome/fontawesome-free', fontawesome: '@fortawesome/fontawesome-free', 'chartjs': 'chart.js', 'Chart.js': 'chart.js', 'tailwindcss-browser': '@tailwindcss/browser',
    'highlightjs': 'highlight.js', 'p5.js': 'p5', 'Swiper': 'swiper', 'dat-gui': 'dat.gui', 'anime': 'animejs', 'reveal': 'reveal.js', 'fullcalendar': '@fullcalendar/core', 'vue-next': 'vue', 'animate-css': 'animate.css', 'bodymovin': 'lottie-web', 'pixijs': 'pixi.js', 'p5js': 'p5', 'babel-standalone': '@babel/standalone', 'socketio': 'socket.io-client', 'socket.io': 'socket.io-client',
    'gridstack.js': 'gridstack', 'tone.js': 'tone', 'Tone.js': 'tone', 'leaflet.js': 'leaflet', 'typed.js': 'typed.js', 'jquery-ui': 'jquery-ui-dist', 'jqueryui': 'jquery-ui-dist', 'threejs': 'three', 'three.js': 'three', 'gsap-trial': 'gsap',
    'moment.js': 'moment', 'lodash.js': 'lodash', 'underscore.js': 'underscore', 'marked.js': 'marked', 'dayjs.min.js': 'dayjs', 'matter.js': 'matter-js', 'vue.js': 'vue', 'react.js': 'react', 'hls.js': 'hls.js', 'plotly.js': 'plotly.js-dist-min',
    'plotly.js-dist': 'plotly.js-dist-min', 'xlsx': '@e965/xlsx', 'html2canvas.js': 'html2canvas', 'feather': 'feather-icons', 'babylonjs': '@babylonjs/core', 'tsparticles-engine': '@tsparticles/engine', 'bootstrap-icons.css': 'bootstrap-icons',
    'apexcharts.js': 'apexcharts', 'svg.js': '@svgdotjs/svg.js', 'swiper.js': 'swiper', 'lucide.js': 'lucide', 'prism': 'prismjs', 'noUiSlider': 'nouislider', 'sweetalert2.js': 'sweetalert2', 'mdi': '@mdi/font', 'MaterialDesign-Webfont': '@mdi/font' };

/** {name, version, file} of an address on a public CDN, or null. */
export function cdnPackage(url) {
    let u;
    try { u = new URL(url.startsWith('//') ? 'https:' + url : url); } catch { return null; }
    const h = u.hostname.replace(/^www\./, '');
    let p = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    if (h === 'cdnjs.cloudflare.com' || h === 'cdnjs.com') {
        const m = /^ajax\/libs\/([^/]+)\/([^/]+)\/(.*)$/.exec(p);
        return m && { name: ALIAS_NAMES[m[1]] || m[1], version: m[2], file: m[3], loose: true, host: h };
    }
    if (h === 'code.jquery.com') return { name: /ui\//.test(p) ? 'jquery-ui-dist' : 'jquery', version: (/(\d+\.\d+\.\d+)/.exec(p) || [])[1] || '', file: path.basename(p), loose: true, host: h };
    if (/(?:max|stackpath|netdna)\.?bootstrapcdn\.com$/.test(h)) {
        const m = /^(?:bootstrap|(font-awesome))\/([^/]+)\/(.*)$/.exec(p);
        return m && { name: m[1] ? '@fortawesome/fontawesome-free' : 'bootstrap', version: m[2], file: m[3], loose: true, host: h };
    }
    if (h === 'use.fontawesome.com') return { name: '@fortawesome/fontawesome-free', version: (/v?(\d[\d.]*)/.exec(p) || [])[1] || '', file: p.replace(/^releases\/[^/]+\//, ''), loose: true, host: h };
    if (h === 'd3js.org') return { name: 'd3', version: (/v(\d+)/.exec(p) || [])[1] || '', file: '', loose: true, host: h };
    if (h === 'cdn.plot.ly') return { name: 'plotly.js-dist-min', version: (/(\d+\.\d+\.\d+)/.exec(p) || [])[1] || '', file: '', loose: true, host: h };
    if (h === 'cdn.socket.io') return { name: 'socket.io-client', version: (/(\d+\.\d+\.\d+)/.exec(p) || [])[1] || '', file: 'dist/' + path.basename(p), loose: true, host: h };
    if (h === 'threejs.org') return { name: 'three', version: '', file: p, host: h };
    if (h === 'cdn.babylonjs.com') return null;       // its own script files; fetched as they are
    if (!/(^|\.)(?:jsdelivr\.net|unpkg\.com|esm\.sh|esm\.run|skypack\.dev|jspm\.io|jspm\.dev)$/.test(h)) return null;
    if (/jsdelivr\.net$/.test(h)) {
        if (p.startsWith('gh/')) {
            const g = /^gh\/([^/]+)\/([^/@]+)(?:@([^/]+))?\/?(.*)$/.exec(p);
            return g && /^(?:mrdoob\/three\.js)$/i.test(`${g[1]}/${g[2]}`) ? { name: 'three', version: g[3] || '', file: g[4], host: h } : null;
        }
        if (!p.startsWith('npm/')) return null;
        p = p.slice(4);
        if (p.includes(',')) return null;             // several files joined in one address
    }
    p = p.replace(/^(?:stable\/|pin\/|new\/|-\/|npm:|v\d+\/|\*)/, '');
    const m = /^((?:@[^/@]+\/)?[^/@]+)(?:@([^/]+))?\/?(.*)$/.exec(p);
    if (!m) return null;
    return { name: ALIAS_NAMES[m[1]] || m[1], version: m[2] || '', file: m[3].replace(/^\+esm$/, '').replace(/^(?:es20\d\d|esnext)\/.*$/, ''), host: h };
}

const num = (v) => (String(v || '').match(/\d+/g) || []).map(Number);
/** Same major version (three.js breaks pages with every tenth release instead). */
function compatible(name, asked, have) {
    const a = num(asked), b = num(have);
    if (!a.length || /^(?:latest|next|\*)$/.test(asked)) return true;
    if (name === 'three') return (a[1] ?? a[0]) >= 150 || a[0] >= 1;
    if (a[0] !== b[0]) return false;
    return a[0] !== 0 || a[1] === undefined || a[1] === b[1];
}

async function download(url, binary) {
    const u = url.startsWith('//') ? 'https:' + url : url;
    const r = await fetch(u, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (binary) return { type: (r.headers.get('content-type') || '').split(';')[0], body: Buffer.from(await r.arrayBuffer()) };
    const text = await r.text();
    if (/^\s*<!doctype html/i.test(text)) throw new Error('a web page came back instead of the file');
    return text;
}

const MODULE = /(?:^|[;}\n])\s*(?:export\s*(?:\{|\*|default\b|const\b|function\b|class\b)|import\s*(?:[\w$*{][^;'"]{0,400}from\s*)?["'])/;
/** The script file a <script src> of this package should load: one that defines a global, not a module. */
function scriptFile(name, file) {
    const dir = pkgDir(name), j = pkgJson(name);
    if (!dir) return null;
    const base = path.basename(file || ''), list = [];
    if (file) list.push(path.join(dir, file));
    if (/\.js$/.test(base)) for (const b of new Set([base, base.replace(/(?:\.min)?\.js$/, '.min.js'), base.replace(/\.min\.js$/, '.js')])) { const f = find(dir, (x) => path.basename(x) === b); if (f) list.push(f); }
    for (const k of ['unpkg', 'jsdelivr', 'browser', 'main']) if (typeof j[k] === 'string') list.push(path.join(dir, j[k]), path.join(dir, j[k] + '.js'));
    for (const re of [/(?:umd|iife|global|bundle|standalone|browser)[\w.-]*\.min\.js$/i, /(?:umd|iife|global|bundle|standalone|browser)[\w.-]*\.js$/i]) { const f = find(dir, (x) => re.test(path.basename(x))); if (f) list.push(f); }
    for (const f of list) {
        if (!isFile(f)) continue;
        const text = read(f), ends = text.length > 60000 ? text.slice(0, 30000) + '\n' + text.slice(-30000) : text;
        if (MODULE.test(ends)) continue;
        if (/\bmodule\.exports\b|\bexports\.\w+\s*=/.test(ends) && !/\bdefine\b|globalThis|\bself\b|\bwindow\b/.test(ends)) continue;      // for Node only
        return f;
    }
    return null;
}
function find(dir, ok, depth = 0) {
    if (depth > 4) return null;
    const ents = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of ents) if (e.isFile() && ok(path.join(dir, e.name))) return path.join(dir, e.name);
    for (const e of ents) if (e.isDirectory() && e.name !== 'node_modules') { const f = find(path.join(dir, e.name), ok, depth + 1); if (f) return f; }
    return null;
}

/** Global name a script tag of the package defines, for the versions whose package has no script file any more. */
const GLOBALS = { three: 'THREE', react: 'React', 'react-dom': 'ReactDOM', d3: 'd3', gsap: 'gsap', 'chart.js': 'Chart', 'pixi.js': 'PIXI', tone: 'Tone', lucide: 'lucide', motion: 'Motion', 'cannon-es': 'CANNON', 'matter-js': 'Matter',
    animejs: 'anime', lenis: 'Lenis', swiper: 'Swiper', marked: 'marked', dompurify: 'DOMPurify', 'lodash-es': '_', luxon: 'luxon', mermaid: 'mermaid', echarts: 'echarts', 'maplibre-gl': 'maplibregl', leaflet: 'L', howler: 'Howler',
    'simplex-noise': 'SimplexNoise', dayjs: 'dayjs', phaser: 'Phaser', p5: 'p5', konva: 'Konva', fabric: 'fabric', 'canvas-confetti': 'confetti', 'lil-gui': 'lil', 'plotly.js-dist-min': 'Plotly', 'highlight.js': 'hljs', recharts: 'Recharts',
    'framer-motion': 'Motion', 'lucide-react': 'LucideReact', 'prop-types': 'PropTypes', '@mui/material': 'MaterialUI', vue: 'Vue', shiki: 'shiki', ogl: 'ogl', 'lottie-web': 'lottie', 'split-type': 'SplitType', aos: 'AOS', katex: 'katex' };
let esbuildMod;
const esbuild = async () => (esbuildMod ||= await load('esbuild'));

/** One script that defines the packages' globals, built from their modules (one shared copy of each). */
async function globalsScript(list) {
    const lines = [], names = new Set(list.map((x) => x.name));
    list.forEach((x, i) => {
        const g = GLOBALS[x.name];
        if (x.addon) lines.push(`import * as A${i} from ${JSON.stringify(x.addon)};`);
        else if (x.name === 'chart.js') lines.push(`import C${i} from 'chart.js/auto';import * as N${i} from 'chart.js';window.Chart=Object.assign(C${i},N${i},{Chart:C${i}});`);
        else if (x.name === 'react-dom') lines.push(`import * as N${i} from 'react-dom';import * as K${i} from 'react-dom/client';window.ReactDOM={...N${i},...K${i}};`);
        else if (x.name === 'gsap') lines.push(`import * as N${i} from 'gsap/all';for(const k in N${i})if(k!=='default')window[k]=N${i}[k];`);
        else if (g) lines.push(`import * as N${i} from ${JSON.stringify(x.name)};const D${i}=N${i}.default;window[${JSON.stringify(g)}]=(D${i}&&(typeof D${i}==='function'||Object.keys(N${i}).length<=2))?Object.assign(D${i},Object.fromEntries(Object.entries(N${i}).filter(([k])=>k!=='default'&&!(k in D${i})))):{...N${i}};`);
    });
    if (names.has('three')) list.forEach((x, i) => { if (x.addon) lines.push(`for(const k in A${i})window.THREE[k]=A${i}[k];`); });
    const r = await (await esbuild()).build({ stdin: { contents: lines.join('\n'), resolveDir: stage, loader: 'js' }, nodePaths: [LIBS], bundle: true, write: false, format: 'iife', minify: true, target: 'es2022', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } });
    return r.outputFiles[0].text;
}

// ---- import addresses ----------------------------------------------------
let importMap = {};
function mapped(id) {
    if (importMap[id]) return importMap[id];
    const k = Object.keys(importMap).filter((x) => x.endsWith('/') && id.startsWith(x)).sort((a, b) => b.length - a.length)[0];
    return k ? importMap[k] + id.slice(k.length) : null;
}
/** The import to use for an address on a CDN: its package here, by name. */
function bare(c) {
    const f = c.file.replace(/\?.*$/, '');
    if (c.name === 'three') {
        const a = /(?:examples\/jsm|addons)\/(.*)$/.exec(f);
        if (a) return 'three/addons/' + a[1];
        return /webgpu/.test(f) ? 'three/webgpu' : /tsl/.test(f) ? 'three/tsl' : 'three';
    }
    if (!f || /(?:^|\/)(?:index|main|bundle)[\w.-]*\.m?js$/.test(f)) return c.name;
    const stem = c.name.split('/').pop().replace(/\.js$/, '');
    if (/^(?:build|dist|umd|esm?|lib|cjs)\//.test(f) && new RegExp(stem.replace(/[^\w]/g, '.'), 'i').test(path.basename(f))) return c.name;
    const dir = pkgDir(c.name);
    const j = dir && pkgJson(c.name);
    const sub = './' + f, exp = j?.exports;
    if (dir && exp && typeof exp === 'object' && !exp[sub] && !exp[sub.replace(/\.m?js$/, '')] && isFile(path.join(dir, f))) return path.join(dir, f);
    if (exp && typeof exp === 'object' && !exp[sub] && exp[sub.replace(/\.m?js$/, '')]) return `${c.name}/${f.replace(/\.m?js$/, '')}`;
    return `${c.name}/${f}`;
}
function rewriteImport(id) {
    const stand = next.shim(id);
    if (stand) return stand;
    let s = mapped(id) || id;
    if (!/^(?:https?:)?\/\//.test(s)) return s === id ? null : s;
    const c = cdnPackage(s);
    if (!c) return null;
    const have = pkgJson(c.name)?.version;
    if (have && c.version && !compatible(c.name, c.version, have)) note(`${c.name} ${have} is used here (the page asked for ${c.version}).`);
    return bare(c);
}
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])([^"'\n]+)\1/g;
const CSS_IMPORT_RE = /@(?:import|plugin|use|forward|reference)\s+(?:url\(\s*)?(["'])([^"'\n]+)\1/g;

/** Packages the source needs that are not here: installed into `extra` for this build. */
function installMissing(texts) {
    const want = new Set();
    for (const { rel, text } of texts) {
        const list = [];
        if (/\.(?:css|scss|sass|less)$/i.test(rel)) for (const m of text.matchAll(CSS_IMPORT_RE)) list.push(m[2].replace(/^~/, ''));
        else for (const m of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(IMPORT_RE)) list.push(m[2]);
        for (let id of list) {
            id = rewriteImport(id) || id;
            if (/^(?:[./#]|https?:|\/\/|data:|node:|virtual:|\\|@\/|~\/|\$)/.test(id) || /[\s{}$]/.test(id)) continue;
            const name = pkgName(id);
            if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) || name === '@') continue;
            if (next.isServer(id)) continue;
            if (pkgDir(name)) { if (!/\.(?:css|scss|sass|less)$/i.test(rel)) use(name); continue; }
            if (isFile(path.join(stage, name)) || isDir(path.join(stage, 'src', name)) || need('module').builtinModules.includes(name)) continue;
            want.add(name);
        }
    }
    if (want.size) installNow([...want]);
}
function installNow(names) {
    names = names.filter((n) => !installed.includes(n));
    if (!names.length || !extra) return false;
    fs.mkdirSync(extra, { recursive: true });
    if (!isFile(path.join(extra, 'package.json'))) fs.writeFileSync(path.join(extra, 'package.json'), '{"private":true}');
    const failed = [];
    const run = (list) => execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', '--legacy-peer-deps', '--loglevel=error', '--fetch-retries=1', '--fetch-retry-mintimeout=1500', '--fetch-retry-maxtimeout=4000', '--fetch-timeout=60000', ...list], { cwd: extra, stdio: 'pipe', timeout: 150000 });
    const why = (e) => /404/.test(String(e.stderr)) ? ' (no such package on npm)' : ' (could not be downloaded)';
    const offline = (e) => /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|ETIMEDOUT/.test(String(e.stderr));
    try { run(names); installed.push(...names); } catch (first) {
        // one unknown name fails the whole call: then each on its own
        if (names.length === 1 || offline(first)) failed.push(...names.map((n) => n + why(first)));
        else for (const n of names) try { run([n]); installed.push(n); } catch (e) { failed.push(n + why(e)); }
    }
    for (const n of names) if (pkgDir(n)) use(n);
    if (failed.length) missing.push(...failed.map((n) => 'npm package ' + n));
    return names.some((n) => pkgDir(n));
}

// ---- fonts ---------------------------------------------------------------
const slug = (family) => family.trim().toLowerCase().replace(/\+/g, ' ').replace(/\s+/g, '-');
/** The @font-face rules of a Google Fonts address, from the font packages here. */
async function googleFonts(url) {
    const u = new URL(url.startsWith('//') ? 'https:' + url : url.replace(/&amp;/g, '&'));
    if (/icon/.test(u.pathname) || /Material/.test(u.search)) {
        const out = [];
        for (const f of u.searchParams.getAll('family').join('|').split('|')) {
            const fam = f.split(':')[0].replace(/\+/g, ' ');
            const kind = (/(Outlined|Rounded|Round|Sharp|Two Tone)/.exec(fam) || [])[1] || '';
            const file = /Symbols/.test(fam) ? `material-symbols/${(kind || 'outlined').toLowerCase()}.css` : `material-icons/iconfont/${{ Outlined: 'outlined', Round: 'round', Rounded: 'round', Sharp: 'sharp', 'Two Tone': 'two-tone' }[kind] || 'filled'}.css`;
            if (/Material/.test(fam) && isFile(path.join(LIBS, file))) { out.push(`@import ${JSON.stringify(path.join(LIBS, file))};`); use(file.split('/')[0]); }
        }
        if (out.length) return out.join('\n');
    }
    const css = [], fams = u.searchParams.getAll('family').flatMap((x) => x.split('|')).filter(Boolean);
    for (const f of fams) {
        const [family, axes = ''] = f.split(':');
        const fam = family.replace(/\+/g, ' '), id = slug(fam), italic = /ital|italic|i\b/.test(axes);
        const v = path.join(LIBS, '@fontsource-variable', id), s = path.join(LIBS, '@fontsource', id);
        if (isDir(v)) {
            for (const n of ['index.css', ...(italic ? ['wght-italic.css'] : [])]) if (isFile(path.join(v, n))) css.push(fontCss(path.join(v, n), fam));
            use('@fontsource-variable/' + id);
        } else if (isDir(s)) {
            const w = [...new Set((axes.match(/\d{3}/g) || ['400']))];
            for (const n of w) for (const n2 of [`${n}.css`, ...(italic ? [`${n}-italic.css`] : [])]) if (isFile(path.join(s, n2))) css.push(fontCss(path.join(s, n2), fam));
            use('@fontsource/' + id);
        } else {
            try {
                let t = await download(`https://fonts.googleapis.com/${axes.includes('@') || !axes ? 'css2' : 'css'}?family=${encodeURIComponent(fam).replace(/%20/g, '+')}${axes ? ':' + axes : ''}&display=swap`);
                t = keepFaces(t);
                for (const m of new Set([...t.matchAll(/url\((https:[^)]+)\)/g)].map((x) => x[1]))) {
                    const d = await download(m, true);
                    t = t.replaceAll(m, `data:${d.type || 'font/woff2'};base64,${d.body.toString('base64')}`);
                }
                css.push(t);
            } catch (e) { missing.push(`font "${fam}" (${e.message}); the fallback in the font stack is used`); }
        }
    }
    return css.join('\n');
}
function fontCss(file, family) {
    return keepFaces(read(file)).replace(/font-family:\s*(['"])[^'"]+\1/g, `font-family: '${family}'`)
        .replace(/url\((['"]?)(\.[^)'"]+)\1\)/g, (m, q, p) => `url(${path.join(path.dirname(file), p)})`);
}
let pageChars = new Set();
/** Drops the alphabets the page has no text in, and the older formats next to a woff2. */
function keepFaces(css) {
    return css.replace(/@font-face\s*\{[^}]*\}/g, (block) => {
        const r = /unicode-range:\s*([^;}]+)/i.exec(block);
        if (r) {
            const hit = r[1].split(',').some((p) => {
                const m = /U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(p.trim());
                if (!m) return true;
                const lo = parseInt(m[1].replace(/\?/g, '0'), 16), hi = m[2] ? parseInt(m[2], 16) : parseInt(m[1].replace(/\?/g, 'F'), 16);
                for (const c of pageChars) if (c >= lo && c <= hi) return true;
                return false;
            });
            if (!hit) return '';
        }
        return newestFormat(block);
    });
}
function newestFormat(block) {
    if (!/\.woff2/i.test(block)) return block;
    return block.replace(/src:\s*([^;}]+)(;?)/gi, (m, v, end) => {
        const parts = v.split(/,(?![^(]*\))/).map((x) => x.trim());
        const keep = parts.filter((x) => /\.woff2|^local\(/i.test(x));
        return keep.length ? `src: ${keep.join(', ')}${end}` : '';
    });
}

// ---- Tailwind ------------------------------------------------------------
const tw = { v3: false, v4: false, config: null, css: [], plugins: [] };
function evalTailwindConfig(code) {
    const box = { tailwind: { config: null, plugin: Object.assign((f) => f, { withOptions: (f) => f }), colors: need('tailwindcss3/colors'), defaultTheme: need('tailwindcss3/defaultTheme') }, window: {}, console: { log() {}, warn() {}, error() {} }, document: undefined };
    box.window = box;
    try { vm.runInNewContext(code, box, { timeout: 1000 }); } catch (e) { note(`The inline tailwind.config could not be read (${e.message}); Tailwind's defaults are used.`); }
    return box.tailwind.config;
}

// ---- the page ------------------------------------------------------------
const later = new Map();               // placeholder id -> finished script text
let n = 0;
const holdScript = (code, attrs = '') => { const id = `ms${++n}`; later.set(id, code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')); return `<script data-msweb="${id}"${attrs}></script>`; };
const attrsOf = (tag) => { const o = {}; for (const m of tag.matchAll(/([\w:@.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) o[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ''; return o; };
const isModuleCode = (t) => /^\s*(?:import\s*(?:[\w*{"']|\()|export\s)/m.test(t.replace(/\/\*[\s\S]*?\*\//g, ''));

async function preparePage(html, dir) {
    let headCss = '', endScripts = '', jsx = false;
    const globals = [];
    const local = (src) => { const f = path.join(src.startsWith('/') ? stage : dir, src.split(/[?#]/)[0].replace(/^\//, '')); return isFile(f) ? f : isFile(path.join(stage, 'public', src.replace(/^\//, ''))) ? path.join(stage, 'public', src.replace(/^\//, '')) : null; };
    html = html.replace(/%PUBLIC_URL%/g, '').replace(/<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '');

    html = html.replace(/<script\b([^>]*\btype\s*=\s*["']importmap["'][^>]*)>([\s\S]*?)<\/script\s*>/gi, (m, a, body) => {
        try { Object.assign(importMap, JSON.parse(body).imports || {}); } catch (e) { note('The import map is not valid JSON; imports are resolved by package name.'); }
        return '';
    });

    const parts = [], re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    let at = 0;
    for (const m of html.matchAll(re)) {
        parts.push(html.slice(at, m.index));
        at = m.index + m[0].length;
        const a = attrsOf(m[1]), src = a.src, type = (a.type || '').toLowerCase(), body = m[2];
        const remote = src && /^(?:https?:)?\/\//.test(src);
        if (type && !/javascript|module|babel|jsx|typescript|tsx/.test(type)) { parts.push(m[0]); continue; }        // data, shaders, templates
        if (!src && /\btailwind\.config\s*=/.test(body) && body.length < 60000) { tw.config = evalTailwindConfig(body) || tw.config; continue; }
        if (remote) {
            if (/cdn\.tailwindcss\.com/.test(src)) { tw.v3 = true; tw.plugins.push(...((/plugins=([\w,-]+)/.exec(src) || [])[1] || '').split(',').filter(Boolean)); continue; }
            const c = cdnPackage(src);
            if (c?.name === '@tailwindcss/browser') { tw.v4 = true; if (!tw.css.length) tw.css.push('@import "tailwindcss";'); continue; }
            if (c && (c.name === '@babel/standalone' || c.name === 'es-module-shims' || c.name === 'es-module-shims.js')) continue;
            if (type === 'module' || /[?&]module\b|\/\+esm$/.test(src)) { parts.push(`<script type="module">import ${JSON.stringify(src)};</script>`); continue; }
            const code = await remoteScript(src, c, globals);
            if (code === null) parts.push(m[0]);
            else if (code) parts.push(code);
            continue;
        }
        const file = src ? local(src) : null;
        if (src && !file) { missing.push(`script ${src}`); continue; }
        let code = file ? read(file) : body;
        const isJsx = /babel|jsx|tsx|typescript/.test(type) || (file && /\.(?:jsx|tsx?)$/i.test(file));
        if (type === 'module' || (isJsx && isModuleCode(code)) || (file && isModuleCode(code))) {
            if (isJsx && !file) { const f = `__inline${++n}.tsx`; fs.writeFileSync(path.join(dir, f), code); parts.push(`<script type="module" src="./${f}"></script>`); }
            else parts.push(file ? `<script type="module" src="${src}"></script>` : m[0].replace(m[1], ' type="module"'));
            continue;
        }
        if (isJsx) {
            jsx = true;
            try { code = (await (await esbuild()).transform(code, { loader: 'tsx', jsx: 'transform', target: 'es2022' })).code; } catch (e) { throw jsxError(e, file ? path.relative(stage, file) : path.relative(stage, req.entryFile || 'page') + ' (text/babel script)', file ? 0 : lineOf(html, m.index + m[0].indexOf(body)) - 1); }
            endScripts += holdScript(code);            // Babel runs these once the page is there
        } else if (file) parts.push(holdScript(code, 'defer' in a ? ' data-defer' : ''));
        else parts.push(code.trim() ? holdScript(code) : '');
    }
    parts.push(html.slice(at));
    html = parts.join('');
    if (globals.length) {
        const js = await globalsScript(globals);
        html = html.replace('<!--msweb-globals-->', () => holdScript(js)).replaceAll('<!--msweb-globals-->', '');
    }
    // `defer` on an inline script is ignored: run those after the page instead.
    html = html.replace(/<script data-msweb="(\w+)" data-defer><\/script>/g, (m, id) => { endScripts = endScripts + `<script data-msweb="${id}"></script>`; return ''; });

    const links = [];
    for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
        const a = attrsOf(m[1]), href = a.href || '';
        if (/preconnect|dns-prefetch|preload|modulepreload|manifest/.test(a.rel || '')) { links.push([m[0], '']); continue; }
        if (!/stylesheet/i.test(a.rel || '')) {
            if (/icon/i.test(a.rel || '') && href && !/^(?:data:|(?:https?:)?\/\/)/.test(href)) { const f = local(href); links.push([m[0], f ? m[0].replace(href, dataUri(f)) : '']); }
            continue;
        }
        if (/^(?:https?:)?\/\//.test(href)) {
            let css = null;
            try { css = /fonts\.googleapis\.com|fonts\.bunny\.net/.test(href) ? await googleFonts(href) : await remoteStyle(href); } catch (e) { missing.push(`stylesheet ${href} (${e.message})`); }
            if (css !== null) headCss += css + '\n';
            links.push([m[0], css === null ? m[0] : `<!--msweb-css-->`]);
        } else if (!local(href)) { missing.push(`stylesheet ${href}`); links.push([m[0], '']); }
    }
    for (const [from, to] of links) html = html.replace(from, () => to);
    if (headCss) { const f = `__vendor${++n}.css`; fs.writeFileSync(path.join(dir, f), headCss); html = html.replace('<!--msweb-css-->', `<link rel="stylesheet" href="./${f}">`); }
    html = html.replaceAll('<!--msweb-css-->', '');

    html = html.replace(/<style\b[^>]*type\s*=\s*["']text\/tailwindcss["'][^>]*>([\s\S]*?)<\/style\s*>/gi, (m, css) => { tw.css.push(css); return ''; });
    // Files named in tags: a missing one is reported, not a failed build.
    html = html.replace(/<(img|source|video|audio|image|use|track|embed|object)\b([^>]*)>/gi, (m) => m.replace(/\b(src|poster|href|data)\s*=\s*(["'])(?!data:|#|https?:|\/\/|\{|\$|blob:|mailto:)([^"']+)\2/gi, (x, k, q, v) => {
        const f = local(v);
        if (f) return `${k}=${q}${dataUri(f)}${q}`;
        if (!/[{}<>$]/.test(v)) missing.push(`${k === 'src' || k === 'poster' ? 'file' : 'link'} ${v}`);
        return `data-missing-${k}=${q}${v}${q}`;
    }));
    if (endScripts) html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => endScripts + '</body>') : html + endScripts;
    if (!/<!doctype/i.test(html)) html = '<!doctype html>\n' + html;
    if (!/<head[\s>]/i.test(html)) html = /<html\b[^>]*>/i.test(html) ? html.replace(/<html\b[^>]*>/i, (m) => m + '<head></head>') : html.replace(/<!doctype[^>]*>/i, (m) => m + '\n<head></head>');
    return html;
}
const lineOf = (text, i) => text.slice(0, i).split('\n').length;
function jsxError(e, file, offset) {
    const x = e.errors?.[0];
    return Object.assign(new Error(x?.text || e.message), { shown: [{ file, line: (x?.location?.line || 0) + offset, message: x?.text || e.message, code: x?.location?.lineText?.trim() }] });
}

async function remoteScript(src, c, globals) {
    const have = c && pkgJson(c.name)?.version;
    // three.js: files under examples/js and the global THREE exist only up to r147/r160.
    const addon = c?.name === 'three' && /examples\/js\/(.*\.js)$/.exec(c.file);
    const same = have && (compatible(c.name, c.version, have) || (c.name.startsWith('react') && num(c.version)[0] === 18));
    const from18 = c && /^react(?:-dom)?$/.test(c.name) && (!c.version || num(c.version)[0] === 18) ? c.name + '-18' : null;
    if (from18) {
        const f = path.join(LIBS, from18, c.name === 'react' ? 'umd/react.production.min.js' : 'umd/react-dom.production.min.js');
        if (isFile(f)) { used.set(c.name, { version: pkgJson(from18).version, license: 'MIT' }); return holdScript(read(f)); }
    }
    if (same && !addon) {
        const f = scriptFile(c.name, c.file);
        if (f && !(c.name === 'three')) { use(c.name); return holdScript(read(f)); }
        if (GLOBALS[c.name]) { use(c.name); globals.push({ name: c.name }); return '<!--msweb-globals-->'; }
    }
    try {
        const code = await download(src);
        if (isModuleCode(code.slice(0, 3000)) && GLOBALS[c?.name] && have) throw new Error('a module, not a script');
        if (c) used.set(c.name, { version: c.version || 'latest', license: '', from: 'cdn' });
        return holdScript(code);
    } catch (e) {
        if (addon && have) {
            const spec = 'three/addons/' + addon[1];
            if (isFile(path.join(LIBS, 'three/examples/jsm', addon[1]))) { if (!globals.some((g) => g.name === 'three' && !g.addon)) globals.unshift({ name: 'three' }); globals.push({ name: 'three-addon', addon: spec }); return ''; }
        }
        if (have && GLOBALS[c.name]) { use(c.name); globals.push({ name: c.name }); note(`${c.name} ${have} is used here (${c.version || 'the version asked for'} could not be loaded: ${e.message}).`); return '<!--msweb-globals-->'; }
        const f = have && scriptFile(c.name, c.file);
        if (f) { use(c.name); note(`${c.name} ${have} is used here (${c.version} could not be loaded).`); return holdScript(read(f)); }
        missing.push(`script ${src} (${e.message})`);
        return null;
    }
}
async function remoteStyle(href) {
    const c = cdnPackage(href);
    const have = c && pkgJson(c.name)?.version;
    if (have && (compatible(c.name, c.version, have) || c.name === '@fortawesome/fontawesome-free')) {
        const dir = pkgDir(c.name), base = path.basename(c.file || '');
        const f = c.file && isFile(path.join(dir, c.file)) ? path.join(dir, c.file)
            : base === 'font-awesome.min.css' || base === 'font-awesome.css' ? path.join(dir, 'css/all.min.css')
            : (base && (find(dir, (x) => path.basename(x) === base) || find(dir, (x) => path.basename(x) === base.replace('.min.css', '.css')))) || (typeof pkgJson(c.name).style === 'string' && path.join(dir, pkgJson(c.name).style));
        if (f && isFile(f)) { use(c.name); return `@import ${JSON.stringify(f)};`; }
    }
    let css = await download(href);
    if (c) used.set(c.name, { version: c.version || 'latest', license: '', from: 'cdn' });
    css = css.replace(/@font-face\s*\{[^}]*\}/g, newestFormat);
    for (const u of new Set([...css.matchAll(/url\(\s*['"]?(?!data:|#)([^'")]+)['"]?\s*\)/g)].map((x) => x[1]))) {
        try { const d = await download(new URL(u, href.startsWith('//') ? 'https:' + href : href).href, true); css = css.replaceAll(u, `data:${d.type || 'application/octet-stream'};base64,${d.body.toString('base64')}`); } catch { /* keep the address */ }
    }
    return css;
}

// ---- entry ---------------------------------------------------------------
/** The page to build; makes one around a component or a script. */
function entryPage() {
    let entry = req.entry && path.join(stage, req.entry);
    const inNext = !entry || /^(?:src\/)?(?:app|pages)\//.test(req.entry) || /^next\.config\./.test(req.entry);
    if (inNext && next.detect(files())) {
        fs.writeFileSync(path.join(stage, '__main.js'), next.entry());
        const kept = req.entry && next.routes > 1 ? 'The whole project was built, not only the named page.' : '';
        if (kept) note(kept);
        return { dir: stage, made: true, html: '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title></title></head><body><div id="root"></div><script type="module" src="./__main.js"></script></body></html>' };
    }
    if (!entry) {
        const pick = ['index.html', 'public/index.html', 'src/index.html', ...files().filter((f) => /^[^/]+\.html?$/i.test(f)),
            ...['main', 'index', 'App', 'app', 'game', 'script', 'page'].flatMap((b) => ['tsx', 'jsx', 'ts', 'js', 'mjs', 'vue', 'svelte'].flatMap((x) => [`src/${b}.${x}`, `${b}.${x}`]))].find((f) => isFile(path.join(stage, f)));
        if (!pick) throw new Error('No page found: expected index.html, or src/main.jsx, App.jsx, App.vue, App.svelte, main.js or similar in this folder.');
        entry = path.join(stage, pick);
    }
    if (/\.html?$/i.test(entry)) {
        let html = read(entry), dir = path.dirname(entry);
        if (path.basename(dir) === 'public' && !/<script\b[^>]*src=/i.test(html)) {          // create-react-app keeps the page apart from its script
            const s = ['src/index', 'src/main'].flatMap((b) => ['tsx', 'jsx', 'ts', 'js'].map((x) => `${b}.${x}`)).find((f) => isFile(path.join(stage, f)));
            if (s) { const tag = `<script type="module" src="/${s}"></script>`; html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, tag + '</body>') : html + tag; }
            dir = stage;
        }
        return { html, dir };
    }
    const code = read(entry), rel = './' + path.relative(path.dirname(entry), entry).split(path.sep).join('/'), ext = path.extname(entry).slice(1);
    const mounts = /\bcreateRoot\s*\(|\bhydrateRoot\s*\(|\bReactDOM\.render\s*\(|\brender\s*\(\s*(?:<|\(\)|h\()|\bcreateApp\s*\(|\bmount\s*\(/.test(code);
    const exported = /export\s+default\s+(?:async\s+)?(?:function|class)\s+([A-Z]\w*)|export\s+default\s+([A-Z]\w*)|export\s+default/.exec(code);
    const named = /(?:function|const|class)\s+([A-Z]\w*)/.exec(code);
    let main = `import ${JSON.stringify(rel)};`;
    if (ext === 'vue') main = `import {createApp} from 'vue';import App from ${JSON.stringify(rel)};createApp(App).mount('#root');`;
    else if (ext === 'svelte') main = `import {mount} from 'svelte';import App from ${JSON.stringify(rel)};mount(App,{target:document.getElementById('root')});`;
    else if (!mounts && /<[A-Za-z>]/.test(code) && /x$/.test(ext)) {
        if (!exported && named) { const last = [...code.matchAll(/^(?:function|const|class)\s+([A-Z]\w*)/gm)].pop()?.[1] || named[1]; const app = /^(?:function|const|class)\s+App\b/m.test(code) ? 'App' : last; fs.appendFileSync(entry, `\nexport default ${app};\n`); }
        main = /from\s+['"]solid-js/.test(code) ? `import {render} from 'solid-js/web';import {createComponent} from 'solid-js';import App from ${JSON.stringify(rel)};render(()=>createComponent(App,{}),document.getElementById('root'));`
            : /from\s+['"]preact/.test(code) ? `import {render,h} from 'preact';import App from ${JSON.stringify(rel)};render(h(App),document.getElementById('root'));`
            : `import {createElement} from 'react';import {createRoot} from 'react-dom/client';import App from ${JSON.stringify(rel)};createRoot(document.getElementById('root')).render(createElement(App));`;
    }
    const dir = path.dirname(entry);
    fs.writeFileSync(path.join(dir, '__main.js'), main);
    const ids = new Set(['root', ...[...code.matchAll(/getElementById\(\s*["']([\w-]+)["']\s*\)|querySelector\(\s*["']#([\w-]+)["']\s*\)|mount\(\s*["']#([\w-]+)["']/g)].map((m) => m[1] || m[2] || m[3])]);
    const canvas = [...code.matchAll(/(?:getElementById\(\s*["']|querySelector\(\s*["']#)([\w-]*canvas[\w-]*)["']/gi)].map((m) => m[1]);
    const css = files(dir).filter((f) => /^(?:index|style|styles|main|app|global|globals)\.(?:css|scss)$/i.test(f) && !new RegExp(`import\\s+["'][^"']*${f.replace('.', '\\.')}["']`, 'i').test(files(dir).filter((x) => CODE.test(x)).map((x) => read(path.join(dir, x))).join('\n')));
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title></title><style>body{margin:0}</style>${css.map((f) => `<link rel="stylesheet" href="./${f}">`).join('')}</head><body>${[...ids].filter((i) => !canvas.includes(i)).map((i) => `<div id="${i}"></div>`).join('')}${canvas.map((i) => `<canvas id="${i}"></canvas>`).join('')}<script type="module" src="./__main.js"></script></body></html>`;
    return { html, dir, made: true };
}

const STORAGE_SHIM = `<script>(function(){["localStorage","sessionStorage"].forEach(function(n){try{window[n].getItem("x")}catch(e){var m=new Map(),s={getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v))},removeItem:function(k){m.delete(String(k))},clear:function(){m.clear()},key:function(i){return Array.from(m.keys())[i]||null},get length(){return m.size}};try{Object.defineProperty(window,n,{value:s,configurable:true})}catch(_){}}})})();</script>`;

/** Remote @import rules of a style; the addresses of Google Fonts hold semicolons. */
const cssImports = (css) => [...css.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|((?:https?:)?\/\/[^)\s"']+))\s*\)?[^;"'{}]*;/g)]
    .map((m) => ({ rule: m[0], url: m[1] || m[2] || m[3] })).filter((x) => /^(?:https?:)?\/\//.test(x.url));

async function main() {
    // Two parents up from any staged file the installed libraries are found; what
    // this build installs, and the project's own node_modules, come first.
    const link = path.join(path.dirname(stage), 'node_modules');
    try { fs.symlinkSync(LIBS, link, 'dir'); } catch { /* there already */ }
    let { html, dir, made } = entryPage();
    const all = files();
    const text = all.filter((f) => TEXTUAL.test(f) && fs.statSync(path.join(stage, f)).size < 3e6).map((rel) => ({ rel, text: read(path.join(stage, rel)) }));
    for (let c = 32; c < 127; c++) pageChars.add(c);
    for (const t of text) for (const ch of t.text) { const c = ch.codePointAt(0); if (c > 126) pageChars.add(c); }

    const fonts = next.scanFonts(text);
    if (fonts.length) {
        const css = [];
        for (const u of fonts) try { css.push(await googleFonts(u)); } catch (e) { missing.push(`font ${u} (${e.message})`); }
        fs.writeFileSync(path.join(dir, '__fonts.css'), css.join('\n'));
        html = html.replace(/<\/head>/i, '<link rel="stylesheet" href="./__fonts.css"></head>');
    }
    html = await preparePage(html, dir);
    for (const f of files().filter((x) => /(?:^|\/)__(?:inline|main|vendor)/.test(x) && !all.includes(x))) text.push({ rel: f, text: read(path.join(stage, f)) });
    for (const m of html.matchAll(/<script type="module"[^>]*>([\s\S]*?)<\/script>/g)) if (m[1].trim()) text.push({ rel: 'page.js', text: m[1] });
    // CDN addresses in styles become the packages here.
    for (const t of text.filter((x) => /\.(?:css|scss|less)$/i.test(x.rel) && /@import[^;]*https?:/.test(x.text) && all.includes(x.rel))) {
        let css = t.text;
        for (const { rule, url } of cssImports(css)) {
            try { const got = /fonts\.googleapis|fonts\.bunny/.test(url) ? await googleFonts(url) : await remoteStyle(url); css = got + '\n' + css.replace(rule, ''); } catch (e) { missing.push(`stylesheet ${url} (${e.message})`); }
        }
        fs.writeFileSync(path.join(stage, t.rel), css); t.text = css;
    }
    const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)];
    for (const m of styles) for (const { rule, url } of cssImports(m[1])) {
        try {
            const css = /fonts\.googleapis|fonts\.bunny/.test(url) ? await googleFonts(url) : await remoteStyle(url), f = `__vendor${++n}.css`;
            fs.writeFileSync(path.join(dir, f), css);
            const at = html.indexOf(m[0]);
            html = html.replace(rule, '');
            html = html.slice(0, at) + `<link rel="stylesheet" href="./${f}">` + html.slice(at);
        } catch (e) { missing.push(`stylesheet ${url} (${e.message})`); }
    }
    installMissing(text);

    // Tailwind: by its import, by the CDN tag, or because a component is written with its classes.
    const joined = text.map((t) => t.text).join('\n') + html;
    if (/@import\s+["']tailwindcss/.test(joined)) tw.v4 = true;
    const directives = text.some((t) => /\.(?:css|scss)$/.test(t.rel) && /@tailwind\s+(?:base|utilities)/.test(t.text));
    if (directives) tw.v3 = true;
    const styled = /@tailwind|bootstrap|bulma|@mui|antd|@mantine|@chakra|styled-components/.test(joined) || text.some((t) => /\.(?:css|scss|less)$/.test(t.rel) && !/__vendor/.test(t.rel) && t.text.length > 300);
    if (!tw.v3 && !tw.v4 && !styled) {
        const classes = new Set([...joined.matchAll(/\bclass(?:Name)?\s*=\s*(?:"([^"]+)"|\{?[`']([^`']+)[`'])/g)].flatMap((m) => (m[1] || m[2]).split(/\s+/)));
        const hits = [...classes].filter((c) => /^(?:(?:sm|md|lg|xl|hover|focus|dark|group-hover):)*(?:flex|grid|hidden|(?:p|m|px|py|pt|pb|mx|my|mt|mb|gap|w|h|text|bg|rounded|shadow|border|grid-cols|items|justify|font|max-w|min-h|space-[xy])-[\w[\]/.%#-]+)$/.test(c));
        if (hits.length >= 8) { tw.v4 = true; tw.css.push('@import "tailwindcss";'); note('Tailwind CSS was added because the page uses its class names.'); }
    }
    const cfgFile = ['js', 'cjs', 'mjs', 'ts'].map((x) => path.join(stage, `tailwind.config.${x}`)).find(isFile);
    const css3 = [];
    if (tw.v3 && !tw.v4) {
        use('tailwindcss3');
        let config = tw.config || {};
        if (directives && cfgFile && !tw.config) { try { const b = await (await esbuild()).build({ entryPoints: [cfgFile], bundle: true, write: false, format: 'cjs', platform: 'node', nodePaths: [LIBS], packages: 'external', logLevel: 'silent' }); const mod = { exports: {} }; new Function('module', 'exports', 'require', b.outputFiles[0].text)(mod, mod.exports, need); config = mod.exports.default || mod.exports; } catch (e) { note(`tailwind.config could not be read (${e.message}); Tailwind's defaults are used.`); } }
        const plug = tw.plugins.map((p) => { try { return need({ forms: '@tailwindcss/forms', typography: '@tailwindcss/typography', 'aspect-ratio': '@tailwindcss/aspect-ratio', 'container-queries': '@tailwindcss/container-queries' }[p] || p); } catch { return null; } }).filter(Boolean);
        css3.push(need('tailwindcss3')({ ...config, plugins: [...(config.plugins || []).filter((p) => typeof p !== 'string'), ...plug], content: [{ raw: html, extension: 'html' }, ...text.filter((t) => !/\.(?:css|scss|less)$/.test(t.rel)).map((t) => ({ raw: t.text, extension: 'html' })), ...[...later.values()].filter((x) => x.length < 400000).map((raw) => ({ raw, extension: 'html' }))] }));
        if (!directives) tw.css.unshift('@tailwind base;@tailwind components;@tailwind utilities;');
    } else if (tw.v4) use('tailwindcss');
    if (tw.css.length) {
        let css = tw.css.join('\n');
        if (tw.v4 && !/@import\s+["']tailwindcss/.test(css + text.filter((t) => /\.css$/.test(t.rel)).map((t) => t.text).join(''))) css = '@import "tailwindcss";\n' + css;
        const f = `__tailwind.css`;
        fs.writeFileSync(path.join(dir, f), css);
        // inline classic scripts are not files: give the scanner their text
        fs.writeFileSync(path.join(dir, '__classes.html'), html + [...later.values()].filter((x) => x.length < 400000).join('\n'));
        html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, () => `<link rel="stylesheet" href="./${f}"></head>`) : html.replace(/<body|$/i, (m) => `<link rel="stylesheet" href="./${f}">${m}`);
    }
    if (req.title && (made || !/<title>\s*\S/i.test(html))) html = /<title>/i.test(html) ? html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${req.title.replace(/[<&]/g, '')}</title>`) : html.replace(/<head[^>]*>/i, (m) => `${m}<title>${req.title.replace(/[<&]/g, '')}</title>`);
    const page = path.join(dir, '__page.html');
    fs.writeFileSync(page, html);

    const out = await bundle(page, dir, joined, css3);
    // An import nobody could resolve stays in the script and stops the whole page.
    const dead = out.warnings.map((w) => /UNRESOLVED_IMPORT\][^'"]*['"]([^'"]+)['"](?: in ([^\s\n]+))?/.exec(w)).filter(Boolean);
    if (dead.length) {
        throw new Error(dead.map((m) => {
            const why = missing.find((x) => x.startsWith('npm package ' + pkgName(m[1]) + ' '));
            return `${(m[2] || '').replace(path.basename(stage) + '/', '')} imports '${m[1]}', which is not installed${why ? why.replace(/^.*?( \()/, '$1') : ''}. code_libraries lists what is; use one of those or remove the import.`;
        }).join('\n'));
    }
    let final = out.html;
    final = final.replace(/<script data-msweb="(\w+)"><\/script>/g, (m, id) => (later.has(id) ? `<script>${later.get(id)}</script>` : m));
    // Files the code names as plain text ('model.glb', "/data.json"): put them in as well.
    let budget = 40e6;
    for (const f of all.filter((x) => !TEXTUAL.test(x) || /\.(?:json|geojson|topojson)$/i.test(x))) {
        if (/^(?:package|package-lock|tsconfig[\w.]*|\.\w+)\.json$/i.test(f) || !MIME[path.extname(f).slice(1).toLowerCase()]) continue;
        const names = [f, './' + f, '/' + f, f.replace(/^public\//, ''), './' + f.replace(/^public\//, ''), '/' + f.replace(/^public\//, ''), path.relative(dir, path.join(stage, f)), './' + path.relative(dir, path.join(stage, f))];
        let uri = null;
        for (const name of new Set(names)) for (const q of ['"', "'", '`']) {
            if (!final.includes(q + name + q)) continue;
            uri ||= dataUri(path.join(stage, f));
            if ((budget -= uri.length) < 0) break;
            final = final.replaceAll(q + name + q, () => q + uri + q);
        }
    }
    if (/\blocalStorage\b|\bsessionStorage\b/.test(final)) final = final.replace(/<head[^>]*>/i, (m) => m + STORAGE_SHIM);
    if (!/<meta[^>]+charset/i.test(final)) final = final.replace(/<head[^>]*>/i, (m) => m + '<meta charset="utf-8">');
    if (!/<meta[^>]+viewport/i.test(final)) { final = final.replace(/<head[^>]*>/i, (m) => m + '<meta name="viewport" content="width=device-width,initial-scale=1">'); }
    const outside = [...new Set([...final.replace(/<script>[\s\S]*?<\/script>/g, '').matchAll(/<(?:script|link|img|iframe|video|audio|source)\b[^>]*?\b(?:src|href)=["']((?:https?:)?\/\/[^"']+)["']/gi)].map((m) => m[1]))].filter((u) => !/w3\.org|schema\.org/.test(u)).slice(0, 12);
    fs.writeFileSync(req.outFile, final);
    const restricted = [...used].filter(([, v]) => v.license && !OPEN_LICENSE.test(v.license)).map(([k, v]) => `${k} (${v.license})`);
    return { success: true, bytes: Buffer.byteLength(final), libraries: Object.fromEntries([...used].filter(([k]) => !/^@types\//.test(k)).map(([k, v]) => [k.replace('tailwindcss3', 'tailwindcss'), v.version])),
        installed, missing, notes: [...notes, ...out.warnings], outside, restricted };
}

async function bundle(page, dir, joined, css3) {
    const { build } = await load('vite');
    const { viteSingleFile } = await load('vite-plugin-singlefile');
    const has = (x) => files().some((f) => f.endsWith(x));
    const solid = /from\s+['"]solid-js/.test(joined), preact = /from\s+['"]preact/.test(joined) && !/from\s+['"]react['"]/.test(joined);
    const d = (m) => m.default?.default || m.default || m;
    const warnings = [], plugins = [{
        name: 'msweb', enforce: 'pre',
        async resolveId(id, importer) {
            if (next.server(id, importer || '')) return '\0msweb-server';
            const stand = next.shim(id);
            if (stand) return stand;
            const to = rewriteImport(id);
            // d3's own entry is marked free of side effects, so .transition() was dropped.
            if ((to || id) === 'd3') { const r = await this.resolve('d3', importer && !/^\0|\?html-proxy/.test(importer) ? importer : page, { skipSelf: true }); return r && { ...r, moduleSideEffects: true }; }
            if (to) return this.resolve(to.startsWith('./') || to.startsWith('/') && !to.startsWith(LIBS) ? path.join(dir, to) : to, importer && !/^\0|\?html-proxy/.test(importer) ? importer : page, { skipSelf: true });
            // Packages installed for this build lie outside the project folder.
            if (extra && /^[@\w]/.test(id) && !(importer || '').startsWith(extra)) {
                const n = pkgName(id);
                if (!isFile(path.join(LIBS, n, 'package.json')) && isFile(path.join(extra, 'node_modules', n, 'package.json'))) return this.resolve(id, path.join(extra, '_.js'), { skipSelf: true });
            }
            return null;
        },
        load(id) { return id === '\0msweb-server' ? 'export default {};' : null; },
        async transform(code, id) {      // workers and files next to the module become part of the page
            if (id.includes('node_modules') || !(CODE.test(id.split('?')[0]) || /\?html-proxy.*\.js$/.test(id))) return null;
            // These have no default export, but are often written as if they had.
            const named = next.transform(code, id).replace(/^(\s*import\s+)([A-Za-z_$][\w$]*)(\s*(?:,\s*(\{[^}]*\}))?\s*from\s*)(["'])(three|phaser|d3|pixi\.js|cannon-es|echarts|ogl|planck|excalibur|@tensorflow\/tfjs|@babylonjs\/core|tone|lucide|@turf\/turf|playcanvas)\5/gm,
                (m, a, x, mid, rest, q, p) => `${a}* as ${x} from ${q}${p}${q}${rest ? `;import ${rest} from ${q}${p}${q}` : ''}`);
            const out = named.replace(/new\s+(Shared)?Worker\(\s*new\s+URL\(\s*(["'])([^"']+)\2\s*,\s*import\.meta\.url\s*\)[^)]*\)/g, (m, s, q, p) => `new (await import(${JSON.stringify(p + '?worker&inline')})).default()`);
            // Tags in a plain .js file: common in Next.js and create-react-app projects.
            if (/\.m?js$/.test(id.split('?')[0]) && /(?:return|=>|[=(?:,&])\s*\(?\s*<(?:[A-Za-z][\w.]*[\s/>]|>)/.test(out)) {
                try { return { code: (await (await esbuild()).transform(out, { loader: 'jsx', jsx: 'automatic', jsxImportSource: preact ? 'preact' : 'react', target: 'es2022' })).code, map: null }; } catch { /* not tags after all: the bundler says what is wrong */ }
            }
            return out === code ? null : { code: out, map: null };
        },
    }];
    const uses = (re) => re.test(joined);
    if (has('.vue')) plugins.push(d(await load('@vitejs/plugin-vue'))());
    if (has('.svelte')) { const m = await load('@sveltejs/vite-plugin-svelte'); plugins.push(m.svelte({ configFile: false, preprocess: m.vitePreprocess() })); }
    if (solid) plugins.push(d(await load('vite-plugin-solid'))());
    if (uses(/\.(?:glsl|vert|frag|wgsl)["']/)) plugins.push(d(await load('vite-plugin-glsl'))());
    if (tw.v4) plugins.push(d(await load('@tailwindcss/vite'))());
    plugins.push(viteSingleFile());
    const trimFonts = { postcssPlugin: 'msweb-fonts', OnceExit(root) { root.walkAtRules('font-face', (r) => { const t = keepFaces(r.toString()); if (!t) r.remove(); else if (t !== r.toString()) r.replaceWith(t); }); } };
    const outDir = stage + '-out';
    const run = () => build({
        root: dir, configFile: false, logLevel: 'silent', base: './', publicDir: isDir(path.join(stage, 'public')) ? path.join(stage, 'public') : false, plugins, cacheDir: stage + '-cache',
        resolve: { alias: [...pathAliases(), { find: /^@\//, replacement: (isDir(path.join(stage, 'src')) ? path.join(stage, 'src') : dir) + '/' }, { find: /^~\//, replacement: (isDir(path.join(stage, 'src')) ? path.join(stage, 'src') : dir) + '/' }, { find: /^vue$/, replacement: 'vue/dist/vue.esm-bundler.js' }],
            dedupe: ['react', 'react-dom', 'three', 'vue', 'svelte', 'solid-js', '@react-three/fiber', 'yjs', '@codemirror/state', '@codemirror/view'] },
        define: { 'process.env.NODE_ENV': '"production"', ...next.env(), 'process.env': '{}', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' },
        css: { postcss: { plugins: [...css3, trimFonts] } },
        ...(solid ? {} : { oxc: { jsx: { runtime: 'automatic', importSource: preact ? 'preact' : 'react' } } }),
        build: { outDir, emptyOutDir: true, target: 'es2022', assetsInlineLimit: 1e9, cssCodeSplit: false, modulePreload: false, minify: req.minify !== false, sourcemap: false, reportCompressedSize: false, chunkSizeWarningLimit: 1e6, rolldownOptions: { input: page, onLog(level, w) { if (/UNRESOLVED|MISSING_EXPORT|IMPORT_IS_UNDEFINED/.test(w.code || '')) warnings.push(String(w.message).replace(/\x1b\[[0-9;]*m/g, '').split('\n')[0].slice(0, 300)); } } },
        worker: { format: 'es' },
    });
    for (let i = 0; ; i++) {
        try { await run(); if (next.problem()) throw new Error('server'); break; } catch (e) {
            if (next.problem()) throw Object.assign(new Error(next.problem()), { needsServer: true });
            const m = /failed to resolve import "([^"]+)"|Could not resolve ["']([^"']+)["']|Can't resolve '([^']+)'|Cannot find (?:module|package) '([^']+)'/i.exec(e.message || '');
            const id = m && (m[1] || m[2] || m[3] || m[4]);
            if (i < 3 && id && !/^[./@]\/?$|^[./]/.test(id) && !pkgDir(pkgName(id)) && installNow([pkgName(id)])) continue;
            throw e;
        }
    }
    const f = find(outDir, (x) => x.endsWith('.html'));
    const left = files(outDir).filter((x) => !x.endsWith('.html') && !isFile(path.join(stage, 'public', x)));
    let html = read(f);
    for (const x of left) { const base = path.basename(x); if (html.includes(base)) { html = html.replace(new RegExp(`(["'\`])[^"'\`\\s]*${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`, 'g'), (m0, q) => q + dataUri(path.join(outDir, x)) + q); } }
    return { html, warnings };
}

/** "paths" of tsconfig.json or jsconfig.json. */
function pathAliases() {
    for (const f of ['tsconfig.json', 'jsconfig.json', 'tsconfig.app.json']) {
        if (!isFile(path.join(stage, f))) continue;
        const text = read(path.join(stage, f)), at = path.join(stage, /"baseUrl"\s*:\s*"([^"]+)"/.exec(text)?.[1] || '.'), out = [];
        const block = /"paths"\s*:\s*\{([\s\S]*?)\}/.exec(text)?.[1] || '';
        for (const m of block.matchAll(/"([^"]+)"\s*:\s*\[\s*"([^"]+)"/g)) {
            const from = m[1].replace(/\*$/, ''), to = path.join(at, m[2].replace(/\*$/, ''));
            if (!from || !(isDir(to) || isFile(to))) continue;
            out.push({ find: new RegExp(`^${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${m[1].endsWith('*') ? '' : '$'}`), replacement: to + (m[1].endsWith('*') && !to.endsWith('/') ? '/' : '') });
        }
        if (out.length) return out;
    }
    return [];
}

/** Vite's and Rollup's errors as file, line, message. */
async function explain(e) {
    const clean = (s) => String(s || '').replace(/\x1b\[[0-9;]*m/g, '');
    if (e.shown) return e.shown;
    const list = e.errors?.length ? e.errors : [e];
    const out = [];
    for (const x of list.slice(0, 8)) {
        const loc = x.loc || x.location || {}, file = clean(loc.file || x.id || '').split('?')[0];
        const msg = clean(x.text || x.message).split(/\n\s*(?:\u256d|\u2577|\u250c|at )/)[0].split('\n').filter((l) => l.trim()).slice(0, 6).join('\n')
            .replace(/^\[(?:builtin:|plugin[ :])?[\w:-]+\]\s*/i, '').replaceAll(stage + '/', '').replaceAll(path.basename(stage) + '/', '').replace(new RegExp(`(?:\\.\\./)*/?${LIBS.slice(1)}/`, 'g'), '');
        const o = { file: file ? (file.startsWith(stage) ? path.relative(stage, file) : file.replace(LIBS + '/', '')) : undefined, line: loc.line, message: msg.slice(0, 900) };
        if (x.frame) o.code = clean(x.frame).slice(0, 700);
        const m = /"([\w$]+)" is not exported by "?([^",]+)/.exec(msg);
        if (m) o.hint = await exportHint(m[1], m[2]);
        out.push(o);
    }
    return out;
}
async function exportHint(name, file) {
    const pkg = pkgName(file.replace(/^.*node_modules\//, ''));
    if (pkg === 'three' || file.includes('three')) {
        const f = find(path.join(LIBS, 'three/examples/jsm'), (x) => path.basename(x, '.js') === name);
        if (f) return `import { ${name} } from 'three/addons/${path.relative(path.join(LIBS, 'three/examples/jsm'), f)}'`;
    }
    try {
        let names = [];
        try { names = Object.keys(await load(pkg)); } catch {      // installed for this build, or for browsers only: read the names
            const text = read(path.isAbsolute(file) ? file : path.join(pkgDir(pkg), file.replace(/^.*node_modules\/(?:@[^/]+\/)?[^/]+\//, '')));
            for (const m of text.matchAll(/\bexport\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\w$]+)|\bexport\s*\{([^}]*)\}/g)) names.push(...(m[1] ? [m[1]] : m[2].split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean)));
        }
        if (name === 'default' && names.length) return `${pkg} has no default export: import { ${names.filter((n) => n !== 'default').slice(0, 8).join(', ')} } from '${pkg}', or import * as x from '${pkg}'`;
        const near = names.map((x) => [x, similar(x.toLowerCase(), name.toLowerCase())]).sort((a, b) => b[1] - a[1]).filter((x) => x[1] > 0.45).slice(0, 6).map((x) => x[0]);
        return near.length ? `${pkg} ${pkgJson(pkg).version} exports similar names: ${near.join(', ')}` : `${pkg} ${pkgJson(pkg).version} has no export with a similar name; look it up with code_libraries`;
    } catch { return `not part of ${pkg} ${pkgJson(pkg)?.version || ''}`; }
}
function similar(a, b) {
    const g = (s) => { const o = new Set(); for (let i = 0; i < s.length - 1; i++) o.add(s.slice(i, i + 2)); return o; };
    const x = g(a), y = g(b); let k = 0;
    for (const v of x) if (y.has(v)) k++;
    return (2 * k) / (x.size + y.size || 1);
}

let result;
try { result = await main(); } catch (e) {
    const errors = await explain(e).catch(() => [{ message: String(e.message || e) }]);
    result = { success: false, errors, missing, notes, installed, debug: process.env.MSWEB_DEBUG ? e.stack : undefined };
}
fs.writeFileSync(resultFile, JSON.stringify(result));
process.exit(0);
