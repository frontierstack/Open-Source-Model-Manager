/**
 * Next.js projects for build.mjs: finds the routes of an app/ or pages/ folder,
 * writes the entry that hands them to next/runtime.js, and answers next/*
 * imports with stand-ins. What only a server can do is reported, not faked.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT = ['tsx', 'jsx', 'ts', 'js', 'mdx'];
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
const read = (f) => fs.readFileSync(f, 'utf8');
const RT = "'./runtime.js'";

const SHIMS = {
    next: 'export default () => ({});',
    'next/link': `export { Link as default, Link, useLinkStatus } from ${RT};`,
    'next/image': `export { Image as default, Image, getImageProps } from ${RT};`,
    'next/legacy/image': `export { Image as default } from ${RT};`,
    'next/navigation': `export { useRouter, usePathname, useSearchParams, useParams, redirect, permanentRedirect, notFound, forbidden, unauthorized, unstable_rethrow, useSelectedLayoutSegment, useSelectedLayoutSegments, useServerInsertedHTML, RedirectType, ReadonlyURLSearchParams } from ${RT};`,
    'next/router': `export { Router as default, useLegacyRouter as useRouter, withRouter } from ${RT};`,
    'next/head': `export { Head as default } from ${RT};`,
    'next/script': `export { Script as default } from ${RT};`,
    'next/form': `export { Form as default } from ${RT};`,
    'next/dynamic': `export { dynamic as default } from ${RT};`,
    'next/error': `export { Missing as default } from ${RT};`,
    'next/headers': `export { cookies, headers, draftMode } from ${RT};`,
    'next/server': `export { NextRequest, NextResponse, later as after } from ${RT}; export const userAgent = () => ({ ua: navigator.userAgent, isBot: false, browser: {}, device: {}, os: {}, engine: {}, cpu: {} }); export const connection = async () => {};`,
    'next/cache': `import { cache, revalidate, refresh } from ${RT}; export { revalidate as revalidatePath, revalidate as revalidateTag, revalidate as updateTag, revalidate as expirePath, revalidate as expireTag, refresh }; export const unstable_cache = (f) => cache(f); export const unstable_noStore = () => {}, noStore = () => {}, cacheLife = () => {}, cacheTag = () => {}, unstable_cacheLife = () => {}, unstable_cacheTag = () => {};`,
    'next/document': `import { Head } from ${RT}; export { Head, Head as Html, Head as Main, Head as NextScript }; export default Head;`,
    'next/font/local': `export { localFont as default } from ${RT};`,
    'next/__runtime': `export * from ${RT};`,
    'geist/font/sans': `import { font } from ${RT}; export const GeistSans = font('Geist', '--font-geist-sans')();`,
    'geist/font/mono': `import { font } from ${RT}; export const GeistMono = font('Geist Mono', '--font-geist-mono')();`,
    'geist/font': `export * from './geist-font-sans.js'; export * from './geist-font-mono.js';`,
    'server-only': 'export {};', 'client-only': 'export {};',
    crypto: `const u = () => (globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (+c ^ (globalThis.crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)));
export const randomUUID = u, randomInt = (a, b) => (b === undefined ? Math.floor(Math.random() * a) : a + Math.floor(Math.random() * (b - a))), webcrypto = globalThis.crypto;
export const randomBytes = (n) => { const b = globalThis.crypto.getRandomValues(new Uint8Array(n)); b.toString = () => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''); return b; };
export default { randomUUID, randomBytes, randomInt, webcrypto };`,
};
const file = (id) => id.replace(/^next\//, '').replace(/\W+/g, '-') + '.js';

/** Packages and Node modules that only work on a server. */
const SERVER = /^(?:node:)?(?:fs|fs\/promises|path|net|tls|http|https|http2|os|child_process|cluster|dns|dgram|worker_threads|readline|stream|zlib|vm|v8|async_hooks|sqlite)$|^(?:@prisma\/client|@libsql\/client|@neondatabase\/serverless|@vercel\/(?:postgres|kv|blob)|@auth\/.*|next-auth(?:\/.*)?|better-sqlite3|sqlite3?|pg|postgres|mysql2?(?:\/promise)?|mongodb|mongoose|drizzle-orm(?:\/.*)?|knex|sequelize|typeorm|redis|ioredis|nodemailer|bcrypt|bcryptjs|argon2|jsonwebtoken|sharp|stripe|resend|express|ws|puppeteer|playwright|firebase-admin(?:\/.*)?)$/;

export class Next {
    constructor(stage, notes) { this.stage = stage; this.dir = path.join(stage, '__next'); this.note = notes; this.needs = []; this.fonts = new Map(); this.active = false; this.project = null; }

    /** The app/ or pages/ folder when this is a Next.js project. */
    detect(files) {
        const cfg = files.some((f) => /^next\.config\.\w+$/.test(f)), dep = isFile(path.join(this.stage, 'package.json')) && /"next"\s*:/.test(read(path.join(this.stage, 'package.json')));
        const has = (re) => files.some((f) => re.test(f));
        const appDir = ['app', 'src/app'].find((d) => has(new RegExp(`^${d}/(?:.*/)?page\\.(?:[jt]sx?|mdx)$`)));
        const pagesDir = ['pages', 'src/pages'].find((d) => has(new RegExp(`^${d}/index\\.[jt]sx?$`)));
        if (!appDir && !((cfg || dep) && pagesDir)) { if (cfg || dep) throw new Error('This is a Next.js project without pages: expected app/page.tsx or pages/index.tsx.'); return false; }
        if (!cfg && !dep && has(/^(?:index\.html|src\/main\.[jt]sx?)$/)) return false;       // a Vite project that happens to have an app folder
        this.project = { appDir, pagesDir };
        return true;
    }

    /** next/x, geist and friends: the stand-in's file, written on first use. */
    shim(id) {
        id = id.replace(/^node:/, '');
        if (id === 'crypto' && !this.active) return null;
        if (id === 'next/font/google') { this.write(); return path.join(this.dir, 'font-google.js'); }
        if (!Object.hasOwn(SHIMS, id)) return null;
        this.write();
        return path.join(this.dir, file(id));
    }
    write() {
        if (this.written) return;
        this.written = this.active = true;
        fs.mkdirSync(this.dir, { recursive: true });
        fs.copyFileSync(path.join(HERE, 'next/runtime.js'), path.join(this.dir, 'runtime.js'));
        for (const [id, code] of Object.entries(SHIMS)) fs.writeFileSync(path.join(this.dir, file(id)), code);
        this.writeFonts();
    }

    writeFonts() {
        fs.writeFileSync(path.join(this.dir, 'font-google.js'), `import { font } from ${RT};\n` + [...this.fonts.keys()].map((n) => `export const ${n} = font(${JSON.stringify(n.replace(/_/g, ' '))});`).join('\n'));
    }

    /** Fonts asked for through next/font/google and geist, as Google Fonts addresses. */
    scanFonts(texts) {
        const urls = new Set();
        for (const { text } of texts) {
            for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']next\/font\/google["']/g)) for (const part of m[1].split(',')) {
                const [name, local = name] = part.trim().split(/\s+as\s+/);
                if (!name) continue;
                const opts = [...text.matchAll(new RegExp(`\\b${local}\\s*\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`, 'g'))].map((x) => x[1]).join(' ');
                const w = [...new Set((/weight\s*:\s*(\[[^\]]*\]|["'][^"']*["'])/.exec(opts)?.[1].match(/\d{3}/g)) || ['400', '700'])].sort();
                this.fonts.set(name, true);
                urls.add(`https://fonts.googleapis.com/css2?family=${name.replace(/_/g, '+')}:${/italic/.test(opts) ? 'ital,' : ''}wght@${w.join(';')}`);
            }
            if (/["']geist\/font/.test(text)) { urls.add('https://fonts.googleapis.com/css2?family=Geist:wght@400'); urls.add('https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400'); }
        }
        if (this.written) this.writeFonts();
        return [...urls];
    }

    /** NEXT_PUBLIC_ values of the .env files; the others never belong in a page. */
    env() {
        const out = {};
        for (const f of ['.env', '.env.production', '.env.local']) if (isFile(path.join(this.stage, f))) for (const m of read(path.join(this.stage, f)).matchAll(/^\s*(?:export\s+)?(NEXT_PUBLIC_\w+)\s*=\s*(.*?)\s*$/gm)) out[`process.env.${m[1]}`] = JSON.stringify(m[2].replace(/^(["'])(.*)\1$/, '$2'));
        return out;
    }

    /** The script that starts the page: every route with its layouts. */
    entry() {
        this.write();
        const { appDir, pagesDir } = this.project, lines = [], vars = new Map();
        const mod = (f) => { if (!vars.has(f)) { const v = 'm' + vars.size; vars.set(f, v); lines.push(`import * as ${v} from ${JSON.stringify('./' + f)};`); } return vars.get(f); };
        const own = (d, base) => { const e = EXT.find((x) => isFile(path.join(this.stage, d, `${base}.${x}`))); return e && `${d}/${base}.${e}`; };
        const made = [], comps = new Map(), comp = (f) => { if (!comps.has(f)) { const c = 'c' + comps.size; comps.set(f, c); made.push(`const ${c} = A(${mod(f)}.default);`); } return comps.get(f); };
        const routes = [], api = []; let missing = '', rest = '', rootLayer = '[]';
        const walk = (d, segs, layers, mods) => {
            const names = fs.readdirSync(path.join(this.stage, d), { withFileTypes: true });
            const layer = [], l = own(d, 'layout');
            if (l) { layer.push(`layout: ${comp(l)}`); mods = [...mods, mod(l)]; }
            for (const [k, f] of [['template', 'template'], ['error', 'error'], ['loading', 'loading'], ['missing', 'not-found']]) { const x = own(d, f); if (x) layer.push(`${k}: ${comp(x)}`); }
            const slots = names.filter((e) => e.isDirectory() && e.name.startsWith('@')).map((e) => [e.name.slice(1), own(`${d}/${e.name}`, 'page') || own(`${d}/${e.name}`, 'default')]).filter((x) => x[1]);
            if (l && slots.length) { made.push(`const s${made.length} = { ${slots.map(([k, f]) => `${k}: h(${comp(f)})`).join(', ')} };`); layer.push(`slots: s${made.length - 1}`); }
            if (d === appDir) layer.push('root: true');
            if (layer.length) layers = [...layers, `{ ${layer.join(', ')} }`];
            if (d === appDir) { rootLayer = `[${layers}]`; const n = own(d, 'not-found'); if (n) { missing = comp(n); rest = `{ layouts: ${rootLayer}, mods: [${mods}] }`; } }
            const page = own(d, 'page'), route = own(d, 'route');
            if (page) routes.push(`{ segs: ${JSON.stringify(segs)}, page: ${comp(page)}, layouts: [${layers}], mods: [${[...mods, mod(page)]}] }`);
            if (route) api.push(`{ segs: ${JSON.stringify(segs)}, mod: ${mod(route)} }`);
            for (const e of names) if (e.isDirectory() && !/^(?:_|@|\(\.)/.test(e.name) && e.name !== 'node_modules') walk(`${d}/${e.name}`, /^\(.*\)$/.test(e.name) ? segs : [...segs, e.name], layers, mods);
        };
        const flat = (d, segs, into) => {
            for (const e of fs.readdirSync(path.join(this.stage, d), { withFileTypes: true })) {
                if (e.isDirectory()) { flat(`${d}/${e.name}`, [...segs, e.name], into); continue; }
                const m = /^(.+)\.(?:[jt]sx?)$/.exec(e.name);
                if (!m || /\.(?:test|spec|d)$/.test(m[1]) || (!segs.length && /^_|^404$|^500$/.test(m[1]))) continue;
                into(m[1] === 'index' ? segs : [...segs, m[1]], `${d}/${e.name}`);
            }
        };
        let more = '';
        if (appDir) walk(appDir, [], [], []);
        if (pagesDir) flat(pagesDir, [], (segs, f) => { if (segs[0] === 'api') api.push(`{ segs: ${JSON.stringify(segs)}, mod: ${mod(f)} }`); else if (!appDir) routes.push(`{ segs: ${JSON.stringify(segs)}, page: ${comp(f)}, mod: ${mod(f)} }`); });
        if (!appDir) { const a = own(pagesDir, '_app'), n = own(pagesDir, '404'); if (a) more += `, App: ${comp(a)}`; if (n) missing = comp(n); }
        else if (pagesDir) this.note('Both app/ and pages/ hold pages; the ones in app/ are used.');
        if (['middleware', 'proxy', 'src/middleware', 'src/proxy'].some((x) => EXT.some((e) => isFile(path.join(this.stage, `${x}.${e}`))))) this.note('The middleware does not run in a single file: nothing is checked before a page opens.');
        if (api.length) this.note('The API routes run inside the page: what they keep in memory is gone after a reload, and they are not reachable from outside. For a real server use run_app.');
        this.routes = routes.length;
        return `${lines.join('\n')}\nimport { createElement as h } from 'react';\nimport { start, asyncComponent as A } from './__next/runtime.js';\n${made.join('\n')}\nstart({ kind: '${appDir ? 'app' : 'pages'}', routes: [${routes.join(',\n')}], api: [${api.join(', ')}], rootLayouts: ${rootLayer}${rest ? `, missing: ${rest}` : ''}${missing ? `, notFound: ${missing}` : ''}${more} });\n`;
    }

    /** Does this import need a real server? Then it is noted and left empty. */
    server(id, importer) {
        if (!this.active || !SERVER.test(id) || !importer.startsWith(this.stage) || importer.startsWith(this.dir)) return false;
        this.needs.push({ id, file: path.relative(this.stage, importer.split('?')[0]) });
        return true;
    }
    isServer(id) { return this.active && SERVER.test(id); }
    problem() {
        if (!this.needs.length) return null;
        const list = [...new Map(this.needs.map((x) => [x.file + x.id, x])).values()];
        return `This Next.js project needs its server: ${list.slice(0, 6).map((x) => `${x.file} imports '${x.id}'`).join(', ')}. That cannot run inside an HTML file. Open it with run_app (path = the project folder) to use it live, or, for a single file, keep the data in the code or in localStorage instead.`;
    }

    transform(code, id) {
        if (!this.active || !id.startsWith(this.stage) || id.startsWith(this.dir)) return code;
        const f = id.split('?')[0], head = [], tail = [];
        if (!/\.(?:m?[jt]sx?|mdx)$/.test(f)) return code;
        const client = /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/.*\n\s*)*["']use client["']/.test(code), server = /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/.*\n\s*)*["']use server["']/.test(code);
        if (/\/layout\.[jt]sx$/.test(f) && /<html[\s>]/.test(code)) {
            code = code.replace(/<(\/?)(html|body|head)(?=[\s>])/g, (m, s, t) => `<${s}${{ html: 'NextHtml__', body: 'NextBody__', head: 'NextHead__' }[t]}`);
            tail.push("import { Html as NextHtml__, Body as NextBody__, Head as NextHead__ } from 'next/__runtime';");
        }
        const wrap = (re, fn) => {
            const names = [];
            code = code.replace(re, (m, a, name, b) => { names.push(name); return b === undefined ? m : m.replace(/\bconst\b/, 'let'); });
            if (names.length) tail.push(...names.map((n) => `${n} = ${fn}(${n});`));
            return names.length;
        };
        if (!client && /x$/.test(f)) {
            const n = wrap(/\b(async\s+function\s+)([A-Z]\w*)/g, 'NextAsync__') + wrap(/^((?:export\s+)?const\s+)([A-Z]\w*)(\s*(?::[^=\n]+)?=\s*async\b)/gm, 'NextAsync__');
            if (n) tail.unshift("import { asyncComponent as NextAsync__ } from 'next/__runtime';");
        }
        if (server) {
            const n = wrap(/\b(export\s+async\s+function\s+)([a-z]\w*)/g, 'NextAction__') + wrap(/^(export\s+const\s+)([a-z]\w*)(\s*(?::[^=\n]+)?=\s*async\b)/gm, 'NextAction__');
            if (n) tail.unshift("import { action as NextAction__ } from 'next/__runtime';");
        }
        // A picture import is an object with its size in Next.js.
        code = code.replace(/^(\s*import\s+)([A-Za-z_$][\w$]*)(\s+from\s*)(["'])([^"']+\.(?:png|jpe?g|webp|avif|gif|svg))\4;?/gm, (m, a, n, b, q, p) => {
            let size = ''; const pic = path.resolve(path.dirname(f), p);
            if (/\.png$/i.test(p) && isFile(pic)) { const b2 = Buffer.alloc(24), h = fs.openSync(pic, 'r'); fs.readSync(h, b2, 0, 24, 0); fs.closeSync(h); size = `, width: ${b2.readUInt32BE(16)}, height: ${b2.readUInt32BE(20)}`; }
            return `${a}${n}__url${b}${q}${p}${q}; const ${n} = { src: ${n}__url${size} };`;
        });
        if (/["']next\/font\/local["']/.test(code)) code = code.replace(/(["'])((?:\.{1,2}\/|\/)[^"']+\.(?:woff2?|ttf|otf))\1/g, (m, q, p) => (p.startsWith('/') ? m : `new URL(${q}${p}${q}, import.meta.url).href`));
        return head.length || tail.length ? [...head, code, ...tail].join('\n') : code;
    }
}
