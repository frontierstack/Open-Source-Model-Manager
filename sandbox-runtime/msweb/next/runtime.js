// What a Next.js page needs from Next.js, inside one HTML file: routes in the
// address after the #, layouts, links, images, metadata, and API routes and
// server actions that run in the page itself. Used by build.mjs through next.mjs.
import { createContext, createElement as h, Component, Suspense, Fragment, use, useContext, useEffect, useMemo, useState, useSyncExternalStore, lazy } from 'react';
import { createRoot } from 'react-dom/client';

// ---- address -------------------------------------------------------------
let app = { routes: [], api: [] };
const base = { path: '/', search: '', hash: '', tick: 0 };
const fromHash = () => { const m = /^#(\/[^?#]*)(\?[^#]*)?(#.*)?$/.exec(safe(() => location.hash) || ''); return m && { path: m[1], search: m[2] || '', hash: m[3] || '' }; };
function safe(f) { try { return f(); } catch { return undefined; } }
let here = { ...base, ...fromHash() };
const listeners = new Set(), past = [], ahead = [];
const tell = () => listeners.forEach((f) => f());
const sub = (f) => { listeners.add(f); return () => listeners.delete(f); };
const useHere = () => useSyncExternalStore(sub, () => here);
const clean = (p) => { p = p.replace(/\/+$/, ''); return p || '/'; };
const href = (to) => (typeof to === 'object' && to ? (to.pathname || here.path) + (to.search || (to.query ? '?' + new URLSearchParams(to.query) : '')) + (to.hash || '') : String(to ?? ''));
const outside = (u) => /^(?:[a-z][\w+.-]*:|\/\/)/i.test(u);
function parse(to) {
    const m = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(href(to));
    let p = m[1];
    if (p && !p.startsWith('/')) p = new URL(p, 'http://x' + here.path).pathname;
    return { path: clean(p || here.path), search: m[2] ?? (p ? '' : here.search), hash: m[3] || '' };
}
function toId(hash) { const e = hash.length > 1 && document.getElementById(decodeURIComponent(hash.slice(1))); if (e) e.scrollIntoView({ behavior: 'smooth' }); return !!e; }
function go(to, { replace, scroll = true } = {}) {
    if (outside(href(to))) { window.open(href(to), '_blank', 'noopener'); return; }
    const next = parse(to), same = next.path === here.path && next.search === here.search;
    if (same && next.hash && toId(next.hash)) return;
    if (!replace) { past.push(here); ahead.length = 0; }
    here = { ...here, ...next, tick: here.tick + 1 };
    const a = '#' + here.path + here.search + here.hash;
    safe(() => (replace ? history.replaceState(null, '', a) : history.pushState(null, '', a)));
    tell();
    if (scroll) setTimeout(() => { if (!(here.hash && toId(here.hash))) window.scrollTo(0, 0); });
}
const step = (from, to) => { const x = from.pop(); if (x) { to.push(here); here = { ...x, tick: here.tick + 1 }; safe(() => history.replaceState(null, '', '#' + here.path + here.search)); tell(); } };
const follow = () => { const n = fromHash(); if (n && (n.path !== here.path || n.search !== here.search)) { here = { ...here, ...n, tick: here.tick + 1 }; tell(); } };
addEventListener('popstate', follow); addEventListener('hashchange', follow);
export const refresh = () => { here = { ...here, tick: here.tick + 1 }; tell(); };
// Ordinary <a href="/about"> as well.
document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href]'), to = a?.getAttribute('href');
    if (!to || a.target === '_blank' || a.hasAttribute('download')) return;
    if (to.startsWith('#') && !to.startsWith('#/')) { e.preventDefault(); if (to === '#') scrollTo(0, 0); else toId(to); return; }
    if (to.startsWith('/') && !to.startsWith('//') && app.routes.length) { e.preventDefault(); go(to); }
});

// ---- routes --------------------------------------------------------------
/** ['blog','[slug]','[...rest]'] against a path; the parameters, or null. */
function match(segs, path) {
    const parts = clean(path).split('/').filter(Boolean).map((x) => safe(() => decodeURIComponent(x)) ?? x), out = {};
    let i = 0;
    for (const s of segs) {
        let m;
        if ((m = /^\[\[?\.\.\.([^\]]+)\]\]?$/.exec(s))) { const rest = parts.slice(i); if (!rest.length && !s.startsWith('[[')) return null; if (rest.length) out[m[1]] = rest; i = parts.length; } else if ((m = /^\[([^\]]+)\]$/.exec(s))) { if (i >= parts.length) return null; out[m[1]] = parts[i++]; } else if (parts[i++] !== s) return null;
    }
    return i === parts.length ? out : null;
}
const weight = (segs) => segs.map((s) => (s.startsWith('[[') ? 3 : s.startsWith('[...') ? 2 : s.startsWith('[') ? 1 : 0)).join('') || '0';
const pick = (list, path) => { for (const r of list) { const params = match(r.segs, path); if (params) return { r, params }; } return null; };
const query = (s) => { const o = {}; for (const [k, v] of new URLSearchParams(s)) o[k] = k in o ? [].concat(o[k], v) : v; return o; };
/** Next 15 hands out promises, older code reads the values at once: both work. */
const both = (o) => { const p = Promise.resolve(o); p.status = 'fulfilled'; p.value = o; for (const k of Object.keys(o)) if (!(k in p)) p[k] = o[k]; return p; };

const isAsync = (f) => typeof f === 'function' && f.constructor?.name === 'AsyncFunction';
const kept = new Map();
/** The same promise for the same request, or every render would start over. */
function once(owner, key, make) {
    let m = kept.get(owner); if (!m) kept.set(owner, m = new Map());
    if (!m.has(key)) { if (m.size > 40) m.clear(); m.set(key, make()); }
    return m.get(key);
}
const keyOf = (p) => safe(() => JSON.stringify(p, (k, v) => (k === 'children' ? undefined : typeof v === 'function' ? 'f' : v))) || '';
/** A server component is an async function; React in the browser wants it unwrapped. */
export function asyncComponent(f) {
    if (!isAsync(f)) return f;
    const W = (props) => { const at = useHere(); const { children, ...rest } = props; const v = use(once(f, at.tick + keyOf(rest) + (children ? 'c' : ''), () => f(children === undefined ? props : { ...props, children: h(Slot, { of: f }) }))); return children === undefined ? v : provide(f, children, v); };
    W.displayName = f.name;
    return W;
}
// children of an async layout change while its own result is kept
const current = new Map();
const provide = (f, children, tree) => { let c = current.get(f); if (!c) current.set(f, c = createContext(null)); return h(c.Provider, { value: children }, tree); };
function Slot({ of }) { let c = current.get(of); if (!c) current.set(of, c = createContext(null)); return useContext(c); }

class Stop extends Error { constructor(kind, to) { super('NEXT_' + kind); this.kind = kind; this.to = to; this.digest = 'NEXT_' + kind; } }
export const redirect = (to) => { throw new Stop('REDIRECT', to); };
export const permanentRedirect = redirect;
export const notFound = () => { throw new Stop('NOT_FOUND'); };
export const forbidden = notFound, unauthorized = notFound;
export const unstable_rethrow = (e) => { if (e instanceof Stop) throw e; };

class Guard extends Component {
    state = { e: null };
    static getDerivedStateFromError(e) { return { e }; }
    componentDidUpdate(p) { if (p.at !== this.props.at && this.state.e) this.setState({ e: null }); if (this.state.e?.kind === 'REDIRECT') go(this.state.e.to, { replace: true }); }
    componentDidCatch(e) { if (e?.kind === 'REDIRECT') go(e.to, { replace: true }); }
    render() {
        const { e } = this.state, { only, Show, children } = this.props;
        if (!e) return children;
        if (e.kind === 'REDIRECT') return null;
        if ((only === 'missing') !== (e.kind === 'NOT_FOUND')) throw e;
        return h(Show, { error: e, reset: () => this.setState({ e: null }), unstable_retry: () => this.setState({ e: null }) });
    }
}
const Missing = () => h('div', { style: { minHeight: '60vh', display: 'grid', placeContent: 'center', textAlign: 'center', fontFamily: 'system-ui' } }, h('h1', { style: { fontSize: '2rem', margin: 0 } }, '404'), h('p', null, 'This page could not be found.'), h('a', { href: '/' }, 'Home'));

async function applyMeta(chain, params, search) {
    let title = '', template = '', text = '';
    for (const m of chain) {
        if (!m) continue;
        const d = m.metadata || (m.generateMetadata && await safe(() => m.generateMetadata({ params: both(params), searchParams: both(query(search)) }, Promise.resolve({}))));
        if (!d) continue;
        const t = d.title;
        if (typeof t === 'string') title = template ? template.replace('%s', t) : t;
        else if (t) { title = t.absolute || t.default || title; template = t.template || template; }
        if (d.description) text = d.description;
    }
    if (title) document.title = title;
    if (text) { let e = document.querySelector('meta[name=description]'); if (!e) { e = document.createElement('meta'); e.name = 'description'; document.head.append(e); } e.content = text; }
}

function AppRoot() {
    const at = useHere(), hit = pick(app.routes, at.path);
    const params = hit?.params || {}, r = hit?.r || app.missing || { layouts: app.rootLayouts || [], mods: [] };
    useEffect(() => { applyMeta(r.mods || [], params, at.search).catch(() => {}); }, [at.path, at.search, at.tick]);
    const props = useMemo(() => ({ params: both(params), searchParams: both(query(at.search)) }), [at.path, at.search, at.tick]);
    const at1 = at.path + at.search + at.tick;
    let tree = hit ? h(r.page, { ...props, key: at.path }) : h(app.notFound || Missing);
    for (const l of [...(r.layouts || [])].reverse()) {
        if (l.missing || l.root) tree = h(Guard, { only: 'missing', at: at1, Show: l.missing || Missing }, tree);
        if (l.loading) tree = h(Suspense, { fallback: h(l.loading) }, tree);
        if (l.error) tree = h(Guard, { at: at1, Show: l.error }, tree);
        if (l.template) tree = h(l.template, { key: at.path }, tree);
        if (l.layout) tree = h(l.layout, { params: props.params, ...l.slots }, tree);
    }
    return h(Guard, { only: 'missing', at: at1, Show: Missing }, h(Suspense, { fallback: null }, tree));
}

// pages/ folder
function PagesRoot() {
    const at = useHere(), hit = pick(app.routes, at.path);
    const Page = hit ? hit.r.page : app.notFound || Missing, mod = hit?.r.mod;
    const get = mod && (mod.getServerSideProps || mod.getStaticProps);
    const got = get ? use(once(get, at1(at), async () => { const x = await get({ params: hit.params, query: { ...query(at.search), ...hit.params }, req: { headers: {}, cookies: {} }, res: { setHeader() {} }, resolvedUrl: at.path + at.search }); if (x?.redirect) { setTimeout(() => go(x.redirect.destination, { replace: true })); return null; } return x; })) : { props: {} };
    if (!got) return null;
    if (got.notFound) return h(Missing);
    const props = got.props || {};
    const inner = Page.getLayout ? Page.getLayout(h(Page, props)) : h(Page, props);
    return app.App ? h(app.App, { Component: Page, pageProps: props, router: legacy(at, hit) }) : inner;
}
const at1 = (a) => a.path + a.search + a.tick;

// ---- API routes and server actions ---------------------------------------
class Req extends Request {
    constructor(a, b) { super(a, b); this.at = new URL(typeof a === 'string' ? a : a.url); }
    get nextUrl() { return this.at; }
    get cookies() { return jar; }
}
export { Req as NextRequest };
export class NextResponse extends Response {
    static json(d, i = {}) { return new NextResponse(JSON.stringify(d), { ...i, headers: { 'content-type': 'application/json', ...Object.fromEntries(new Headers(i.headers || {})) } }); }
    static redirect(to) { return new NextResponse(null, { status: 200, headers: { 'x-redirect': String(to) } }); }
    static next() { return new NextResponse(null); }
    static rewrite() { return new NextResponse(null); }
    get cookies() { return jar; }
}
const crumbs = new Map();
const jar = { get: (n) => (crumbs.has(n) ? { name: n, value: crumbs.get(n) } : undefined), getAll: () => [...crumbs].map(([name, value]) => ({ name, value })), has: (n) => crumbs.has(n), set: (n, v) => { typeof n === 'object' ? crumbs.set(n.name, n.value) : crumbs.set(n, v); return jar; }, delete: (n) => { crumbs.delete(typeof n === 'object' ? n.name : n); return jar; } };
export const cookies = () => Object.assign(Promise.resolve(jar), jar);
export const headers = () => { const x = new Headers({ 'user-agent': navigator.userAgent, host: 'localhost' }); return Object.assign(Promise.resolve(x), { get: (n) => x.get(n), has: (n) => x.has(n), entries: () => x.entries(), forEach: (f) => x.forEach(f) }); };
export const draftMode = () => Object.assign(Promise.resolve({ isEnabled: false }), { isEnabled: false });
const realFetch = globalThis.fetch?.bind(globalThis), LOCAL = 'http://localhost:3000';
async function callApi(hit, request) {
    const { mod } = hit.r;
    if (mod.default && !mod[request.method]) return nodeStyle(mod.default, request, hit.params);
    const f = mod[request.method] || (request.method === 'HEAD' && mod.GET);
    if (!f) return new Response('Method not allowed', { status: 405 });
    return (await f(request, { params: both(hit.params) })) || new Response(null, { status: 204 });
}
async function nodeStyle(f, request, params) {      // pages/api: (req, res)
    const u = new URL(request.url), raw = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.text();
    return new Promise((done, fail) => {
        let status = 200; const hs = new Headers(), end = (b) => done(new Response(status === 204 ? null : b, { status, headers: hs }));
        const res = { status(s) { status = s; return res; }, setHeader(k, v) { hs.set(k, v); return res; }, json(d) { hs.set('content-type', 'application/json'); end(JSON.stringify(d)); }, send(d) { typeof d === 'object' ? res.json(d) : end(d); }, end, redirect(a, b) { go(b || a); end(''); }, get statusCode() { return status; }, set statusCode(s) { status = s; } };
        Promise.resolve(f({ method: request.method, url: u.pathname + u.search, headers: Object.fromEntries(request.headers), cookies: {}, query: { ...query(u.search), ...params }, body: raw && safe(() => JSON.parse(raw)) || raw }, res)).catch(fail);
    });
}
if (realFetch) globalThis.fetch = async (a, b) => {
    const u = typeof a === 'string' ? a : a instanceof URL ? a.href : a?.url || '';
    const path = u.startsWith('/') && !u.startsWith('//') ? u : /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(\/.*)/.exec(u)?.[1];
    const hit = path && app.api.length && pick(app.api, new URL(path, LOCAL).pathname);
    if (!hit) return realFetch(a, b);
    try {
        const r = await callApi(hit, new Req(LOCAL + path, a instanceof Request ? a : b));
        const to = r.headers.get('x-redirect'); if (to) go(new URL(to, LOCAL).pathname);
        return r;
    } catch (e) { if (e instanceof Stop && e.kind === 'REDIRECT') { go(e.to); return new Response(null, { status: 204 }); } console.error('API route ' + path + ': ' + (e?.stack || e)); return Response.json({ error: String(e?.message || e) }, { status: 500 }); }
};
/** A server action runs here; redirect() inside it moves the page. */
export const action = (f) => (typeof f !== 'function' ? f : Object.assign(async (...a) => { try { const r = await f(...a); return r; } catch (e) { if (e instanceof Stop && e.kind === 'REDIRECT') { go(e.to); return undefined; } throw e; } }, f));

// ---- what the pages import -----------------------------------------------
const nav = { push: (to, o) => go(to, o), replace: (to, o) => go(to, { ...o, replace: true }), back: () => step(past, ahead), forward: () => step(ahead, past), refresh, prefetch: async () => {} };
export const useRouter = () => nav;
export const usePathname = () => useHere().path;
export const useSearchParams = () => { const { search } = useHere(); return useMemo(() => new URLSearchParams(search), [search]); };
export const useParams = () => { const { path } = useHere(); return useMemo(() => pick(app.routes, path)?.params || {}, [path]); };
export const useSelectedLayoutSegments = () => useHere().path.split('/').filter(Boolean);
export const useSelectedLayoutSegment = () => useSelectedLayoutSegments()[0] ?? null;
export const useServerInsertedHTML = () => {};
export const useLinkStatus = () => ({ pending: false });
export const RedirectType = { push: 'push', replace: 'replace' };
export const ReadonlyURLSearchParams = URLSearchParams;
const events = { on() {}, off() {}, emit() {} };
const legacy = (at, hit) => ({ ...nav, reload: refresh, pathname: hit ? '/' + hit.r.segs.join('/') : at.path, asPath: at.path + at.search + at.hash, route: at.path, query: { ...query(at.search), ...hit?.params }, isReady: true, isFallback: false, basePath: '', events, beforePopState() {} });
export const useLegacyRouter = () => { const at = useHere(); return useMemo(() => legacy(at, pick(app.routes, at.path)), [at]); };
export const Router = { ...nav, events, get query() { return query(here.search); }, get pathname() { return here.path; }, get asPath() { return here.path + here.search; } };

export function Link({ href: to, as, replace, scroll, prefetch, shallow, passHref, legacyBehavior, locale, onNavigate, children, onClick, ...rest }) {
    const u = href(as || to), away = outside(u), hash = u.startsWith('#');
    const click = (e) => {
        onClick?.(e);
        if (e.defaultPrevented || away || e.button || e.metaKey || e.ctrlKey || e.shiftKey || rest.target === '_blank') return;
        e.preventDefault(); onNavigate?.(e); go(u, { replace, scroll });
    };
    const props = { ...rest, href: away || hash ? u : '#' + (u.startsWith('/') ? u : parse(u).path), onClick: click };
    if (away && !rest.target) { props.target = '_blank'; props.rel = rest.rel || 'noopener'; }
    if (legacyBehavior && children && children.props) return h(children.type, { ...children.props, ...props });
    return h('a', props, children);
}
export function Image({ src, alt = '', width, height, fill, priority, preload, quality, placeholder, blurDataURL, loader, unoptimized, overrideSrc, fetchPriority, onLoadingComplete, layout, objectFit, objectPosition, style, sizes, onLoad, ...rest }) {
    const s = src && typeof src === 'object' ? src.default || src : { src }, cover = fill || layout === 'fill';
    const box = cover ? { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit } : layout === 'responsive' ? { width: '100%', height: 'auto' } : { objectFit };
    return h('img', { ...rest, src: s.src, alt, loading: priority || preload ? 'eager' : 'lazy', decoding: 'async', ...(cover ? {} : { width: width ?? s.width, height: height ?? s.height }), onLoad: (e) => { onLoad?.(e); onLoadingComplete?.(e.target); }, style: { color: 'transparent', ...box, ...(objectPosition && { objectPosition }), ...style } });
}
export const getImageProps = (p) => ({ props: { src: p.src?.src || p.src, alt: p.alt, width: p.width, height: p.height } });
export const withRouter = (C) => function WithRouter(p) { return h(C, { ...p, router: useLegacyRouter() }); };
export function Form({ action: to, replace, scroll, onSubmit, children, ...rest }) {
    if (typeof to === 'function') return h('form', { ...rest, action: to, onSubmit }, children);
    return h('form', { ...rest, onSubmit: (e) => { onSubmit?.(e); if (!e.defaultPrevented) { e.preventDefault(); go(to + '?' + new URLSearchParams(new FormData(e.target)), { replace, scroll }); } } }, children);
}
export { Missing };
export const Head = ({ children }) => h(Fragment, null, children);
export function Script({ src, children, dangerouslySetInnerHTML, onLoad, onReady, onError, strategy, id }) {
    useEffect(() => {
        const key = id || src, had = key && document.querySelector(`script[data-next="${CSS.escape(key)}"]`);
        if (had) { onReady?.(); return; }
        const s = document.createElement('script'); if (key) s.dataset.next = key;
        if (src) { s.src = src; s.onload = (e) => { onLoad?.(e); onReady?.(); }; s.onerror = onError; } else s.textContent = dangerouslySetInnerHTML?.__html || [].concat(children || '').join('');
        document.body.append(s);
    }, []);
    return null;
}
export function dynamic(load, o = {}) {
    if (typeof load === 'object') { o = load; load = o.loader; }
    const L = lazy(async () => { const m = await load(); return { default: m?.default || m }; }), Wait = o.loading;
    return function Dynamic(props) { return h(Suspense, { fallback: Wait ? h(Wait, { isLoading: true }) : null }, h(L, props)); };
}
/** Attributes of <html> and <body> in a layout go onto the real ones. */
const dress = (el, { className, style, children, suppressHydrationWarning, ...rest }) => {
    const on = (className || '').split(/\s+/).filter(Boolean); el.classList.add(...on);
    for (const [k, v] of Object.entries(style || {})) k.startsWith('--') ? el.style.setProperty(k, v) : (el.style[k] = v);
    for (const [k, v] of Object.entries(rest)) if (typeof v !== 'function' && v != null && v !== false) el.setAttribute(k === 'htmlFor' ? 'for' : k, v === true ? '' : v);
    return () => { el.classList.remove(...on); };
};
const Dressed = (get) => function El(props) { const k = keyOf(props); useMemo(() => dress(get(), props), []); useEffect(() => dress(get(), props), [k]); return h(Fragment, null, props.children); };
export const Html = Dressed(() => document.documentElement), Body = Dressed(() => document.body);

export const cache = (f) => { const m = new Map(); return (...a) => { const k = safe(() => JSON.stringify(a)); if (k === undefined) return f(...a); if (!m.has(k)) m.set(k, f(...a)); return m.get(k); }; };
export const revalidate = () => setTimeout(refresh);
export const later = (f) => setTimeout(typeof f === 'function' ? f : () => {});
const styles = new Set();
/** next/font: the font itself is in the page's CSS already. */
export function font(family, variableOf) {
    return (o = {}) => {
        const id = 'f' + family.replace(/\W+/g, '') + (o.variable || '').replace(/\W+/g, ''), stack = `'${family}'${[].concat(o.fallback || []).map((x) => ', ' + x).join('')}, ${/mono|code/i.test(family) ? 'monospace' : /serif|playfair|lora|merri|garamond|fraunces|bodoni/i.test(family) && !/sans/i.test(family) ? 'serif' : 'sans-serif'}`;
        const v = o.variable || variableOf, w = o.weight && !Array.isArray(o.weight) && !/variable|\s/.test(o.weight) ? `font-weight:${o.weight};` : '';
        if (!styles.has(id)) { styles.add(id); const s = document.createElement('style'); s.textContent = `.${id}{font-family:${stack};${w}}` + (v ? `.${id}v{${v}:${stack}}` : ''); document.head.append(s); }
        return { className: id, variable: v ? id + 'v' : '', style: { fontFamily: stack } };
    };
}
export function localFont(o = {}) {
    const list = [].concat(typeof o.src === 'string' ? { path: o.src } : o.src || []), family = 'local' + styles.size + Math.random().toString(36).slice(2, 7), s = document.createElement('style');
    s.textContent = list.map((x) => `@font-face{font-family:'${family}';src:url(${x.path || x});font-weight:${x.weight || o.weight || '100 900'};font-style:${x.style || o.style || 'normal'};font-display:swap}`).join('');
    document.head.append(s);
    return font(family)(o);
}

export function start(what) {
    app = { ...app, ...what };
    for (const l of ['routes', 'api']) app[l].sort((a, b) => (weight(a.segs) < weight(b.segs) ? -1 : 1));
    if (app.middleware) console.info('middleware does not run in a single-file build');
    // redirect() and notFound() are thrown on purpose: no error in the console
    const quiet = (e, i) => { if (!(e instanceof Stop)) console.error(e, i?.componentStack || ''); };
    createRoot(document.getElementById('root'), { onCaughtError: quiet }).render(app.kind === 'pages' ? h(Guard, { only: 'missing', at: '', Show: Missing }, h(Suspense, { fallback: null }, h(PagesRoot))) : h(AppRoot));
}
