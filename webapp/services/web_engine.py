#!/usr/bin/env python3
"""
Resident web-retrieval engine (speed + anti-bot layers for the `web` tool).

Runs as a Python subprocess inside the webapp container (same pattern as
embedding_engine.py): a stdlib ThreadingHTTPServer on 127.0.0.1, ephemeral port,
printing `WEB_ENGINE_LISTENING <port>` on stdout so Node can find it.

Why it exists — measured on the live box (2026-08-23):
  * scrapling_fetch.py was a COLD subprocess per call: interpreter + Scrapling
    import + a fresh stealth-browser launch on EVERY url (3.5–9 s each, and the
    busiest non-axios layer in the cascade).
  * A curl_cffi browser-impersonating HTTP fetch (Chrome TLS/JA3 + headers, no
    browser at all) reads most "axios gets 403 / thin" hosts in ~0.3–0.5 s:
    bleepingcomputer 3.4 s → 0.47 s, nytimes 6.8 s → 0.37 s, zillow 9.2 s → 0.55 s.
  * A WARM Scrapling StealthySession (patchright Chrome) reads in 1–3 s AND got
    past hosts the cold cascade failed on entirely (indeed 403 → 200/17k chars,
    glassdoor security wall → real jobs page, reddit 603-char stub → 7k).

Layers exposed:
  POST /fetch   {url, layer:'impersonate'|'stealth', timeout(ms), extractLinks,
                 impersonate?: profile, maxLength?}
        → {success, url, finalUrl, httpStatus, headers{subset}, title, content,
           links[], bodyHead (first 6k of raw html — for Node's WAF/challenge
           classifiers), layer, profile, ms, error?}
  POST /search  {query, limit, engines?: ['ddg','bing','yahoo','brave'], timeout?}
        → {success, engine, results:[{title,url,snippet}], tried:[{engine,status,blocked,ms}]}
  GET  /health  → {ok, stealthWorkers, stealthReady, impersonateOk, uptime}

Threading model: ThreadingHTTPServer spawns a thread per request. The
impersonate layer (curl_cffi) is thread-safe. Playwright's SYNC API is NOT
usable across threads, so each stealth browser lives in ONE dedicated worker
thread that owns its StealthySession and drains a job queue; requests post a
job and wait on an Event. WEB_ENGINE_STEALTH_WORKERS (default 2) browsers.
A session is recycled after WEB_ENGINE_STEALTH_MAX_USES fetches or on any
exception (a wedged browser never poisons the next request).
"""

import os
import signal
import sys
import json
import time
import re
import html as html_mod
import threading
import queue
import traceback
import urllib.parse
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ---------------------------------------------------------------------------
# SSL inspection bypass (mirrors scrapling_fetch.py — must precede curl_cffi import)
# ---------------------------------------------------------------------------
SSL_BYPASS_ENABLED = os.environ.get('NODE_TLS_REJECT_UNAUTHORIZED') == '0'
if SSL_BYPASS_ENABLED:
    os.environ['PYTHONHTTPSVERIFY'] = '0'
    os.environ['CURL_CA_BUNDLE'] = ''
    os.environ['REQUESTS_CA_BUNDLE'] = ''
    os.environ['SSL_CERT_FILE'] = ''
    os.environ['CURL_SSL_NO_REVOKE'] = '1'
    import ssl, warnings
    warnings.filterwarnings('ignore')
    try:
        ssl._create_default_https_context = ssl._create_unverified_context
    except AttributeError:
        pass

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    # Reuse the battle-tested extractors from the subprocess script.
    from scrapling_fetch import extract_main_content, _status_of  # noqa: E402
except Exception:  # pragma: no cover — keep the engine bootable even if that file moves
    def _status_of(page):
        for attr in ('status', 'status_code'):
            v = getattr(page, attr, None)
            if isinstance(v, int) and v > 0:
                return v
        return None

    def extract_main_content(page):
        return page.get_all_text(separator='\n', strip=True) or ''

STARTED_AT = time.time()
STEALTH_WORKERS = max(0, int(os.environ.get('WEB_ENGINE_STEALTH_WORKERS', '2') or 2))
STEALTH_MAX_USES = max(5, int(os.environ.get('WEB_ENGINE_STEALTH_MAX_USES', '40') or 40))
STEALTH_IDLE_CLOSE_S = max(60, int(os.environ.get('WEB_ENGINE_STEALTH_IDLE_S', '900') or 900))
DEFAULT_PROFILE = os.environ.get('WEB_ENGINE_IMPERSONATE', 'chrome')
# Rotation order when a profile is refused: a different TLS/HTTP2 fingerprint
# family sometimes passes where the first is blocked (Akamai/Cloudflare keep
# per-fingerprint reputations).
PROFILE_ROTATION = ['chrome', 'safari', 'firefox', 'edge', 'chrome_android']
HEADER_KEEP = ('server', 'cf-ray', 'cf-mitigated', 'cf-cache-status', 'x-datadome', 'x-datadome-cid', 'x-iinfo',
               'x-sucuri-id', 'x-akamai-transformed', 'akamai-grn', 'retry-after', 'content-type', 'location',
               'x-amzn-waf-action', 'x-cdn', 'via', 'x-cache', 'set-cookie',
               'x-kpsdk-ct', 'x-kpsdk-cd', 'x-kpsdk-h', 'x-vercel-mitigated', 'x-vercel-id', 'x-px-authorization', 'x-queueit-token')


# Web routing (services/webRoute.js): every request leaves through the local
# route proxy, which sends it over Tor, then Proton VPN, then from this host's
# own IP, moving a site along only when the route before refused it. A block
# seen here is reported so the proxy switches that site to its next route.
ROUTE_MAX_REROUTES = 2
ROUTE_PROXY = os.environ.get('WEB_ROUTE_PROXY') or ''
# Set by scraplingService.js when Google Chrome and the virtual screen are there.
REAL_CHROME = os.environ.get('WEB_REAL_CHROME') == '1' and bool(os.environ.get('DISPLAY'))


def _route_note_blocked(url, reason, keep_own_ip=False):
    """Tell the route proxy that `url`'s site refused us. True when that changed
    its route (e.g. it was going over Tor and now goes over the VPN or direct),
    i.e. worth a retry. `keep_own_ip`: a browser follows, so this reader may not
    use up the last private route (see webRoute.lastPrivateRoute)."""
    if not ROUTE_PROXY:
        return False
    try:
        import urllib.request
        q = urllib.parse.urlencode({'url': url, 'reason': reason, **({'keepOwnIp': '1'} if keep_own_ip else {})})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(ROUTE_PROXY.rstrip('/') + '/__route/blocked?' + q, timeout=3) as r:
            return bool(json.loads(r.read().decode() or '{}').get('changed'))
    except Exception:
        return False


def log(*a):
    print('[web_engine]', *a, file=sys.stderr, flush=True)


def _pick_headers(h):
    out = {}
    try:
        items = h.items() if hasattr(h, 'items') else []
    except Exception:
        items = []
    for k, v in items:
        lk = str(k).lower()
        if lk in HEADER_KEEP:
            if lk == 'set-cookie':
                # names only — cookie VALUES are tokens we never want in a tool result
                names = re.findall(r'(?:^|,\s*)([A-Za-z0-9_\-.]+)=', str(v))
                out['set-cookie'] = ','.join(sorted(set(names)))[:300]
            else:
                out[lk] = str(v)[:300]
    return out


def _body_text(page):
    b = getattr(page, 'body', None)
    if isinstance(b, (bytes, bytearray)):
        return b.decode('utf-8', 'ignore')
    if b is None:
        return ''
    return str(b)


SPA_MARKER_RE = re.compile(
    r"""<div[^>]+id=["'](?:root|app|__next|__nuxt|app-root|q-app)["']|data-reactroot|data-server-rendered|__NEXT_DATA__|window\.__NUXT__|__remixContext|window\.__INITIAL_STATE__|data-sveltekit|<noscript[^>]*>\s*(?:you|please)?[^<]*enable[^<]*javascript""",
    re.I)


def _html_stats(raw):
    """True full-length markup stats so Node's shell heuristic isn't fooled by a
    truncated bodyHead (a JS app-shell has a huge script-heavy body with tiny
    text; a small complete page does not). Mirrors server.js htmlShellSignal."""
    raw = raw or ''
    head = raw[:200000]
    return {
        'htmlLen': len(raw),
        'scriptCount': head.count('<script'),
        'spaMarker': bool(SPA_MARKER_RE.search(head)),
    }


_PAGER_LINK_RE = re.compile(r'<link\b[^>]*\brel\s*=\s*["\']?(?:next|prev|previous)\b[^>]*>', re.I)
_PAGER_A_RE = re.compile(r'<a\b[^>]*>[\s\S]{0,600}?</a\s*>', re.I)


def _anchors_html(raw, cap=150000):
    """Every <a>...</a> plus <link rel=next/prev>, concatenated — what Node's
    pagination detector needs (services/pagination.js). bodyHead stops at 6k,
    and a pager is usually at the BOTTOM of a listing."""
    raw = raw or ''
    parts, total = [], 0
    for m in _PAGER_LINK_RE.finditer(raw[:400000]):
        parts.append(m.group(0))
        total += len(m.group(0))
    for m in _PAGER_A_RE.finditer(raw):
        g = m.group(0)
        total += len(g)
        if total > cap:
            break
        parts.append(g)
    return '\n'.join(parts)


def _title_of(page):
    try:
        t = page.css('title::text').get()
        if t:
            return str(t).strip()[:300]
    except Exception:
        pass
    return ''


def _links_of(page, limit=100):
    links = []
    try:
        for link in page.css('a[href]'):
            href = link.attrib.get('href', '')
            if href.startswith(('http://', 'https://')):
                links.append({'url': href, 'text': (link.text or href)[:100]})
                if len(links) >= limit:
                    break
    except Exception:
        pass
    return links


def _content_type_is_html(ct):
    ct = (ct or '').lower()
    return ('text/html' in ct) or ('application/xhtml' in ct) or ct == ''


# ---------------------------------------------------------------------------
# Layer 1: curl_cffi browser impersonation (no browser)
# ---------------------------------------------------------------------------
_impersonate_ok = None


# Wording of a refusal or a check, for telling a wall from a page.
WALL_TEXT_RE = re.compile(
    r"just a moment|checking your browser|performing security verification|verify(?:ing)? (?:that )?you are (?:not a |a )?(?:human|robot|bot)|"
    r"access (?:is |was )?denied|you have been blocked|request (?:was )?blocked|unusual traffic|prove your humanity|press (?:&|and) hold|"
    r"enable javascript and cookies|attention required|are you a robot|automated (?:bot )?(?:activity|access|requests?)|captcha-delivery", re.I)
PAGE_HTML_CAP = 4000000


def _is_real_page(status, title, text):
    """Some sites answer 403 (or 429/503) and still send the whole page. The
    content decides, not the number: openingtimes.co serves every page that way."""
    if status not in (401, 403, 406, 429, 503):
        return False
    t = (text or '').strip()
    return len(t) >= 1200 and not WALL_TEXT_RE.search((title or '') + '\n' + t[:3000])


def _attempt_impersonate(url, prof, timeout_ms, extract_links, max_length, raw_body=False, page_html=False):
    """One impersonated GET with profile `prof`. Returns (res, refused) where
    refused is True on a bot-status/challenge (caller may rotate fingerprint)."""
    res = {'success': False, 'url': url, 'finalUrl': url, 'layer': 'impersonate', 'profile': prof,
           'httpStatus': None, 'headers': {}, 'title': '', 'content': '', 'links': [], 'bodyHead': ''}
    from scrapling.fetchers import Fetcher
    kw = {'impersonate': prof, 'timeout': max(2, int(timeout_ms / 1000)), 'stealthy_headers': True,
          'retries': 1, 'follow_redirects': True}
    if SSL_BYPASS_ENABLED:
        kw['verify'] = False
    if ROUTE_PROXY:
        kw['proxy'] = ROUTE_PROXY
    page = Fetcher.get(url, **kw)
    status = _status_of(page)
    res['httpStatus'] = status
    res['headers'] = _pick_headers(getattr(page, 'headers', {}) or {})
    try:
        res['finalUrl'] = str(getattr(page, 'url', url) or url)
    except Exception:
        pass
    raw = _body_text(page)
    res['bodyHead'] = raw[:6000]
    if raw_body:
        # The whole body (HTML, JSON or XML) for the record counter
        # (services/tally.js) — opt-in, it can be megabytes.
        res['rawBody'] = raw[:8000000]
    res.update(_html_stats(raw))
    res['anchorsHtml'] = _anchors_html(raw)
    ct = res['headers'].get('content-type', '')
    if not _content_type_is_html(ct):
        res['error'] = 'Not HTML content'
        res['contentType'] = ct
        return res, False
    res['title'] = _title_of(page)
    if page_html:
        res['html'] = raw[:PAGE_HTML_CAP]
    whole = ''
    if status in (401, 403, 406, 429, 503):
        try:
            whole = page.get_all_text(separator='\n', strip=True) or ''
        except Exception:
            whole = ''
    if status is not None and status >= 400 and not _is_real_page(status, res['title'], whole):
        res['error'] = f'HTTP {status}'
        res['content'] = whole[:4000]
        # A bot-status is worth rotating the fingerprint for; a 404/410/5xx is the
        # host's real answer and rotating just repeats it.
        return res, status in (401, 403, 406, 429)
    text = extract_main_content(page) or ''
    # A 200 that is really a challenge interstitial (body markers) — rotate too.
    # Cloudflare puts its challenge-platform script into ordinary pages as well,
    # so the markup only counts when there is no page text next to it.
    if BLOCK_RE.search(res['title'] + '\n' + text[:3000]) or (len(text.strip()) < 1200 and BLOCK_RE.search(raw[:8000])):
        res['error'] = 'challenge interstitial'
        res['content'] = text[:4000]
        return res, True
    res['content'] = text[:max_length]
    if extract_links:
        res['links'] = _links_of(page)
    res['success'] = True
    return res, False


def fetch_impersonate(url, timeout_ms=12000, extract_links=False, profile=None, max_length=50000, raw_body=False, page_html=False, keep_own_ip=False):
    """Impersonated HTTP fetch with FINGERPRINT ROTATION. Many hosts keep
    per-JA3/HTTP2-fingerprint reputations — measured: indeed & reddit 403 the
    chrome fingerprint but 200 the safari/firefox one, so a rotation reads them
    in ~0.3 s where the browser layer would cost 4-6 s. On a bot-status/challenge
    the next profile is tried; a 404/5xx (the host's real answer) stops early."""
    global _impersonate_ok
    t0 = time.time()
    start = profile or DEFAULT_PROFILE
    order = [start] + [p for p in PROFILE_ROTATION if p != start]
    last = None
    rerouted = 0
    for i, prof in enumerate(order[:3]):
        try:
            res, refused = _attempt_impersonate(url, prof, timeout_ms, extract_links, max_length, raw_body, page_html)
            while refused and rerouted < ROUTE_MAX_REROUTES and _route_note_blocked(url, res.get('error') or 'blocked', keep_own_ip):
                # The site refused this route: same fingerprint again on the next one.
                rerouted += 1
                res, refused = _attempt_impersonate(url, prof, timeout_ms, extract_links, max_length, raw_body, page_html)
                res['rerouted'] = True
            _impersonate_ok = True
            last = res
            if res.get('success') or not refused:
                break
        except Exception as e:  # network / TLS / curl error
            if _impersonate_ok is None:
                _impersonate_ok = False
            last = {'success': False, 'url': url, 'finalUrl': url, 'layer': 'impersonate', 'profile': prof,
                    'httpStatus': None, 'headers': {}, 'title': '', 'content': '', 'links': [], 'bodyHead': '',
                    'error': str(e)[:300]}
            break
    last = last or {'success': False, 'url': url, 'layer': 'impersonate', 'error': 'no attempt'}
    last['ms'] = int((time.time() - t0) * 1000)
    if len(order[:3]) > 1 and last.get('profile') and last['profile'] != start:
        last['rotated'] = True
    return last


# ---------------------------------------------------------------------------
# Layer 2: warm stealth browser workers (Scrapling StealthySession)
# ---------------------------------------------------------------------------
_msre_detached = re.compile(r'frame was detached|target (page, context or browser )?(has been )?closed|execution context was destroyed', re.I)


def _children():
    """{parent pid: [child pids]} of this container."""
    out = {}
    for name in os.listdir('/proc'):
        if name.isdigit():
            try:
                with open(f'/proc/{name}/stat') as f:
                    ppid = int(f.read().rsplit(')', 1)[1].split()[1])
                out.setdefault(ppid, []).append(int(name))
            except (OSError, ValueError, IndexError):
                pass
    return out


_open_lock = threading.Lock()


class StealthWorker(threading.Thread):
    def __init__(self, idx, jobs):
        super().__init__(name=f'stealth-{idx}', daemon=True)
        self.idx = idx
        self.jobs = jobs
        self.session = None
        self.uses = 0
        self.last_used = 0
        self.ready = False
        self.busy = False
        self.job = None          # the job being worked on, and since when
        self.job_since = 0
        self.driver_pids = []    # this session's Playwright driver

    def unwedge(self):
        """A page that never yields (a script in a busy loop) keeps the browser
        call from ever returning: end the browser from outside, the call then
        fails and the worker opens a fresh session for the next job."""
        tree = _children()
        todo = [c for p in self.driver_pids for c in tree.get(p, [])]
        killed = 0
        while todo:
            pid = todo.pop()
            todo.extend(tree.get(pid, []))
            try:
                os.kill(pid, signal.SIGKILL)
                killed += 1
            except OSError:
                pass
        log(f'stealth worker {self.idx}: page never yielded ({str((self.job or {}).get("url"))[:120]}) - browser ended ({killed} processes)')

    def _open(self, timeout_ms):
        from scrapling.fetchers import StealthySession
        opts = {'headless': True, 'disable_resources': False, 'timeout': timeout_ms,
                'block_ads': True, 'solve_cloudflare': True, 'retries': 1}
        if REAL_CHROME:
            # The installed Google Chrome in a normal window on the server's
            # virtual screen (services/virtualDisplay.js) instead of a headless
            # test build. Measured 2026-12-24: a Cloudflare checkbox page the
            # headless build failed on for 41 s passed in 16 s, on two routes.
            opts.update(headless=False, real_chrome=True, locale='en-US')
        # Read-only visits: a broken certificate must not hide a page (the other
        # readers work the same way).
        opts['additional_args'] = {'ignore_https_errors': True}
        flags = ['--ignore-certificate-errors'] if REAL_CHROME else []
        if ROUTE_PROXY:
            opts['proxy'] = ROUTE_PROXY
            # WebRTC may only use the proxy (direct UDP would show the real IP).
            flags += ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
                      '--webrtc-ip-handling-policy=disable_non_proxied_udp']
        if flags:
            opts['extra_flags'] = flags
        with _open_lock:
            before = set(_children().get(os.getpid(), []))
            try:
                s = StealthySession(**opts)
                s.__enter__()
            except Exception as e:
                if not opts.get('real_chrome'):
                    raise
                log(f'stealth worker {self.idx}: Google Chrome did not start ({str(e)[:160]}); using the bundled browser')
                opts.update(headless=True, real_chrome=False)
                s = StealthySession(**opts)
                s.__enter__()
            self.driver_pids = [p for p in _children().get(os.getpid(), []) if p not in before]
        self.session = s
        self.uses = 0
        self.ready = True
        log(f'stealth worker {self.idx}: browser session opened')

    def _close(self, why=''):
        s, self.session, self.ready = self.session, None, False
        if s is not None:
            try:
                s.__exit__(None, None, None)
            except Exception:
                pass
            log(f'stealth worker {self.idx}: browser session closed ({why})')

    def run(self):
        while True:
            try:
                job = self.jobs.get(timeout=30)
            except queue.Empty:
                if self.session is not None and time.time() - self.last_used > STEALTH_IDLE_CLOSE_S:
                    self._close('idle')
                continue
            if job is None:
                self._close('shutdown')
                return
            if job.get('abandoned'):                 # its caller has already given up
                continue
            self.job, self.job_since = job, time.time()
            self.busy = True
            try:
                job['result'] = self._fetch(job)
            except Exception as e:
                job['result'] = {'success': False, 'url': job['url'], 'layer': 'stealth',
                                 'error': f'stealth worker error: {str(e)[:300]}'}
            finally:
                self.busy = False
                self.job = None
                self.last_used = time.time()
                job['done'].set()

    def _fetch(self, job):
        url = job['url']
        timeout_ms = int(job.get('timeout') or 20000)
        t0 = time.time()
        res = {'success': False, 'url': url, 'finalUrl': url, 'layer': 'stealth', 'httpStatus': None,
               'headers': {}, 'title': '', 'content': '', 'links': [], 'bodyHead': ''}
        if self.session is None or self.uses >= STEALTH_MAX_USES:
            self._close('recycle') if self.session is not None else None
            self._open(timeout_ms)
        try:
            try:
                page = self.session.fetch(url, timeout=timeout_ms, network_idle=bool(job.get('networkIdle', False)))
            except Exception as e1:
                # Scrapling's Cloudflare solver clicks the Turnstile box and the
                # page navigates as it passes, so the click raises "Frame was
                # detached" on a SOLVED check. The session now holds the
                # clearance cookie: read the page again in it (measured on
                # gsmarena: fails, then 200 with the real page in 5.9 s).
                if not _msre_detached.search(str(e1)):
                    raise
                log(f'stealth worker {self.idx}: challenge frame detached on {url[:120]} — re-reading in the same session')
                page = self.session.fetch(url, timeout=timeout_ms, network_idle=True)
                self.uses += 1
            self.uses += 1
        except Exception as e:
            # A dead browser must not poison the next request — recycle it.
            self._close(f'fetch error: {str(e)[:80]}')
            res['error'] = str(e)[:300]
            res['ms'] = int((time.time() - t0) * 1000)
            return res
        status = _status_of(page)
        res['httpStatus'] = status
        res['headers'] = _pick_headers(getattr(page, 'headers', {}) or {})
        try:
            res['finalUrl'] = str(getattr(page, 'url', url) or url)
        except Exception:
            pass
        raw = _body_text(page)
        res['bodyHead'] = raw[:6000]
        res.update(_html_stats(raw))
        res['anchorsHtml'] = _anchors_html(raw)
        res['title'] = _title_of(page)
        if job.get('pageHtml'):
            res['html'] = raw[:PAGE_HTML_CAP]
        whole = ''
        try:
            whole = page.get_all_text(separator='\n', strip=True) or ''
        except Exception:
            whole = ''
        real = _is_real_page(status, res['title'], whole)
        blocked = not real and ((status in (401, 403, 406, 429, 503)) or bool(BLOCK_RE.search(res['title'] + '\n' + whole[:3000]))
                                or (len(whole) < 1200 and bool(BLOCK_RE.search(raw[:8000]))))
        if blocked and int(job.get('_rerouted') or 0) < ROUTE_MAX_REROUTES and _route_note_blocked(url, f'HTTP {status}' if status and status >= 400 else 'challenge page'):
            # The site refused this route: read it again on the next one.
            return self._fetch({**job, '_rerouted': int(job.get('_rerouted') or 0) + 1})
        if status is not None and status >= 400 and not real:
            res['error'] = f'HTTP {status}'
            res['content'] = whole[:4000]
            res['ms'] = int((time.time() - t0) * 1000)
            return res
        text = extract_main_content(page) or ''
        # A thin render sometimes just needs a beat more JS — one cheap re-read of
        # the SAME page object is not possible with Scrapling's response model, so
        # re-fetch once with network_idle (what the cold script did with a 2 s sleep).
        if len(text.strip()) < 200 and not job.get('_retried'):
            try:
                page2 = self.session.fetch(url, timeout=max(timeout_ms, 30000), network_idle=True)
                self.uses += 1
                text2 = extract_main_content(page2) or ''
                if len(text2) > len(text):
                    text, page = text2, page2
                    if job.get('pageHtml'):
                        res['html'] = _body_text(page)[:PAGE_HTML_CAP]
                    res['title'] = _title_of(page) or res['title']
                    res['bodyHead'] = _body_text(page)[:6000]
            except Exception:
                pass
        res['content'] = text[: int(job.get('maxLength') or 50000)]
        if job.get('extractLinks'):
            res['links'] = _links_of(page)
        res['success'] = True
        res['ms'] = int((time.time() - t0) * 1000)
        return res


_stealth_jobs = queue.Queue()
_stealth_workers = []


def start_stealth_workers():
    for i in range(STEALTH_WORKERS):
        w = StealthWorker(i, _stealth_jobs)
        w.start()
        _stealth_workers.append(w)
    if _stealth_workers:
        threading.Thread(target=_watch_stealth_workers, name='stealth-watch', daemon=True).start()


def _watch_stealth_workers():
    while True:
        time.sleep(5)
        for w in _stealth_workers:
            job = w.job
            if job and job.get('abandoned') and time.time() - w.job_since > int(job.get('timeout') or 20000) / 1000 + 45:
                try:
                    w.unwedge()
                except Exception as e:
                    log(f'stealth worker {w.idx}: could not end its browser: {str(e)[:120]}')
                w.job_since = time.time() - 30       # look again in a while if that did not help


def fetch_stealth(url, timeout_ms=20000, extract_links=False, max_length=50000, network_idle=False, page_html=False):
    if not _stealth_workers:
        return {'success': False, 'url': url, 'layer': 'stealth', 'error': 'stealth workers disabled'}
    job = {'url': url, 'timeout': timeout_ms, 'extractLinks': extract_links, 'maxLength': max_length,
           'networkIdle': network_idle, 'pageHtml': page_html, 'done': threading.Event(), 'result': None}
    _stealth_jobs.put(job)
    # Queue wait + fetch: bound at timeout + browser (re)launch headroom.
    if not job['done'].wait(timeout=(timeout_ms / 1000) + 45):
        job['abandoned'] = True
        return {'success': False, 'url': url, 'layer': 'stealth', 'error': 'stealth fetch timed out in queue'}
    return job['result'] or {'success': False, 'url': url, 'layer': 'stealth', 'error': 'no result'}


# ---------------------------------------------------------------------------
# Search (impersonated HTTP against several engines' HTML endpoints)
# ---------------------------------------------------------------------------
BLOCK_RE = re.compile(r'anomaly-modal|unusual traffic|Just a moment|verify you are human|'
                      r'cf-challenge|challenge-platform|<title>\s*Captcha|Please enable JavaScript', re.I)


def _ddg_decode(href):
    if '//duckduckgo.com/l/' in href and 'uddg=' in href:
        try:
            q = urllib.parse.urlparse(href).query
            return urllib.parse.parse_qs(q).get('uddg', [href])[0]
        except Exception:
            return href
    return href


def _bing_decode(href):
    # https://www.bing.com/ck/a?...&u=a1<base64url>&ntb=1
    # news RSS: https://www.bing.com/news/apiclick.aspx?...&url=<urlencoded>
    try:
        if 'apiclick.aspx' in href and 'url=' in href:
            q = urllib.parse.urlparse(href).query
            u = urllib.parse.parse_qs(q).get('url', [''])[0]
            if u.startswith('http'):
                return u
        if 'bing.com/ck/' in href:
            q = urllib.parse.urlparse(href).query
            u = urllib.parse.parse_qs(q).get('u', [''])[0]
            if u.startswith('a1'):
                s = u[2:]
                s += '=' * (-len(s) % 4)
                return base64.urlsafe_b64decode(s).decode('utf-8', 'ignore')
    except Exception:
        pass
    return href


def _yahoo_decode(href):
    # https://r.search.yahoo.com/_ylt=.../RU=<urlencoded>/RK=2/RS=...
    try:
        if 'r.search.yahoo.com' in href:
            m = re.search(r'/RU=([^/]+)/', href)
            if m:
                return urllib.parse.unquote(m.group(1))
    except Exception:
        pass
    return href


def _txt(el):
    try:
        return (el.get_all_text(separator=' ', strip=True) or '').strip()
    except Exception:
        try:
            return (el.text or '').strip()
        except Exception:
            return ''


# Query-term coverage: how much of the QUERY do the results actually reflect?
# Bing's HTML endpoint answers a bot-looking client with a degraded page whose
# "results" are navigational pages for the FIRST entity only ("Chicago Glock
# lawsuit" → Chicago Wikipedia / choosechicago.com; "OpenAI Hugging Face hack"
# → openai.com). Those parse fine, look like results, and are useless — the
# model then sees the same generic homepages for every reformulation and
# concludes the search engine is "echoing stale results". Coverage is the
# fraction of significant query terms present in a result's title+snippet+url.
_STOP = set("""a an the and or of for to in on at by with from as is are was were be been this that these those
it its into over under about after before between during without within than then them they their there
what which who whom whose when where why how do does did done has have had having not no yes if but so such
via per vs latest recent news new current today update updates details detail information info article
articles report reports page pages site website official find search results result get give show tell me
please can could would should will may might won win wins winning lost lose loses losing said says say
told between against versus happened happens happen going went come came make made makes take took
know known think thought like just also still ever even much many more most some any all each every both
now yet already again back here very really only own same other another any out coming going there
want need anything something things stuff good best top""".split())
_WORD_RE = re.compile(r"[a-z0-9][a-z0-9'\-]{1,}")


def _query_terms(query):
    q = str(query or '').lower()
    q = re.sub(r'\b(?:site|inurl|intitle|filetype|ext):\S+', ' ', q)
    terms = []
    for w in _WORD_RE.findall(q):
        w = w.strip("'-")
        if len(w) < 3 or w in _STOP or w in terms:
            continue
        terms.append(w)
    return terms


def _result_text(r):
    u = str(r.get('url') or '').lower()
    u = re.sub(r'https?://(?:www\.)?', ' ', u)
    u = re.sub(r'[^a-z0-9]+', ' ', u)
    return '%s %s %s' % (str(r.get('title') or '').lower(), str(r.get('snippet') or '').lower(), u)


def _term_in(text, term):
    if term in text:
        return True
    # crude stemming: "lawsuits"/"lawsuit", "ruling"/"rulings", "hacking"/"hack"
    stem = re.sub(r'(?:ing|ed|es|s)$', '', term)
    return len(stem) >= 4 and stem in text


def coverage_of(results, query, top=5):
    terms = _query_terms(query)
    if not terms or not results:
        return {'coverage': 0.0 if terms else 1.0, 'terms': terms, 'missing': [], 'weak': [], 'perResult': []}
    per = []
    hit_counts = {t: 0 for t in terms}
    for r in results[:top]:
        text = _result_text(r)
        hits = [t for t in terms if _term_in(text, t)]
        for t in hits:
            hit_counts[t] += 1
        per.append(len(hits) / len(terms))
    coverage = sum(per) / len(per)
    n = min(len(results), top)
    missing = [t for t in terms if hit_counts[t] == 0]
    weak_terms = [t for t in terms if 0 < hit_counts[t] < max(1, n // 2)]
    return {'coverage': round(coverage, 3), 'terms': terms, 'missing': missing, 'weak': weak_terms,
            'perResult': [round(x, 2) for x in per]}


def _clean_snippet(s):
    s = html_mod.unescape(str(s or ''))
    s = re.sub(r'<[^>]+>', '', s)
    s = re.sub(r'^\s*(?:\w{3} \d{1,2}, \d{4}|\d{1,2} \w{3} \d{4}|\d+ (?:day|hour|week|month|minute)s? ago)\s*[·\-–]\s*', '', s)
    return re.sub(r'\s+', ' ', s).strip()


_MONTHS = {m: i + 1 for i, m in enumerate(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'])}
_DATE_TEXT_RE = re.compile(r'\b([A-Z][a-z]{2,8})\.? (\d{1,2}), (20\d{2})\b|\b(\d{1,2}) ([A-Z][a-z]{2,8})\.? (20\d{2})\b')
_DATE_URL_RE = re.compile(r'/(20\d{2})/(\d{1,2})(?:/(\d{1,2}))?/')
_RFC_RE = re.compile(r'(\d{1,2}) ([A-Z][a-z]{2}) (20\d{2})')


def _iso(y, m, d):
    try:
        y, m, d = int(y), int(m), int(d)
        if 2000 <= y <= 2100 and 1 <= m <= 12 and 1 <= d <= 31:
            return '%04d-%02d-%02d' % (y, m, d)
    except Exception:
        pass
    return None


def _date_of(entry, raw_snippet=''):
    """Best-effort publication date (ISO yyyy-mm-dd) for a search result: the
    engine's pubDate, a leading "May 4, 2026 -" in the snippet, or a
    /2026/04/08/ path in the URL. Recency is what a "new / upcoming / latest"
    question is about, and an undated result lets a 2025 page pass as news."""
    pd = str(entry.get('date') or '')
    m = _RFC_RE.search(pd)
    if m:
        iso = _iso(m.group(3), _MONTHS.get(m.group(2).lower()[:3], 0), m.group(1))
        if iso:
            return iso
    for text in (raw_snippet, entry.get('snippet') or '', entry.get('title') or ''):
        m = _DATE_TEXT_RE.search(str(text)[:80])
        if m:
            if m.group(1):
                iso = _iso(m.group(3), _MONTHS.get(m.group(1).lower()[:3], 0), m.group(2))
            else:
                iso = _iso(m.group(6), _MONTHS.get(m.group(5).lower()[:3], 0), m.group(4))
            if iso:
                return iso
    m = _DATE_URL_RE.search(str(entry.get('url') or ''))
    if m:
        iso = _iso(m.group(1), m.group(2), m.group(3) or 1)
        if iso:
            return iso
    return None


# Search engines keep per-TLS-fingerprint reputations exactly like the hosts the
# fetch layer rotates for: DDG answers this host's chrome JA3 with a 202
# challenge on EVERY query but serves firefox/safari fine (measured); Bing
# degrades chrome to first-word navigational junk. Each engine remembers the
# profile that last worked so the retry cost is paid once.
SEARCH_PROFILES = ['chrome', 'firefox', 'safari']
_engine_profile = {}
_BLOCK_STATUSES = (202, 401, 403, 406, 429, 503)


_ENGINE_HOSTS = {'ddg': 'https://html.duckduckgo.com/', 'bing': 'https://www.bing.com/', 'bing-news': 'https://www.bing.com/',
                 'yahoo': 'https://search.yahoo.com/', 'brave': 'https://search.brave.com/'}


def _search_one(engine, query, limit, timeout_s, freshness=None):
    start = _engine_profile.get(engine, SEARCH_PROFILES[0])
    order = [start] + [p for p in SEARCH_PROFILES if p != start]
    last = None
    for i, prof in enumerate(order):
        results, tried = _search_one_profile(engine, query, limit, timeout_s, freshness, prof)
        hops = 0
        while not results and tried.get('blocked') and hops < ROUTE_MAX_REROUTES and _route_note_blocked(_ENGINE_HOSTS.get(engine, ''), f'search blocked ({tried.get("status")})'):
            hops += 1
            results, tried = _search_one_profile(engine, query, limit, timeout_s, freshness, prof)
            tried['rerouted'] = True
        tried['profile'] = prof
        if results or not tried.get('blocked'):
            if results:
                _engine_profile[engine] = prof
            if i:
                tried['rotated'] = True
            return results, tried
        last = (results, tried)
    results, tried = last
    tried['rotated'] = True
    return results, tried


def _search_one_profile(engine, query, limit, timeout_s, freshness, profile):
    eq = urllib.parse.quote_plus(query)
    t0 = time.time()
    tried = {'engine': engine, 'status': None, 'blocked': False, 'ms': 0}
    results = []
    from scrapling.fetchers import Fetcher
    kw = {'impersonate': profile, 'timeout': timeout_s, 'stealthy_headers': True, 'retries': 1}
    if SSL_BYPASS_ENABLED:
        kw['verify'] = False
    if ROUTE_PROXY:
        kw['proxy'] = ROUTE_PROXY
    try:
        if engine == 'ddg':
            page = Fetcher.get('https://html.duckduckgo.com/html/?q=' + eq + ('&df=y' if freshness else ''), **kw)
            tried['status'] = _status_of(page)
            body = _body_text(page)
            if BLOCK_RE.search(body[:20000]) or tried['status'] in _BLOCK_STATUSES:
                tried['blocked'] = True
            else:
                for r in page.css('.result'):
                    a = r.css('a.result__a')
                    if not a:
                        continue
                    url = _ddg_decode(a[0].attrib.get('href', ''))
                    sn = r.css('.result__snippet')
                    if url.startswith('http'):
                        raw_sn = _txt(sn[0]) if sn else ''
                        entry = {'title': _txt(a[0])[:200] or 'No title', 'url': url, 'snippet': _clean_snippet(raw_sn)[:300]}
                        iso = _date_of(entry, raw_sn)
                        if iso:
                            entry['date'] = iso
                        results.append(entry)
        elif engine in ('bing', 'bing-news'):
            # RSS output: the HTML endpoint hands a bot-looking client a degraded
            # page whose results are navigational hits for the first entity only
            # (measured: "Chicago Glock lawsuit ruling" → Chicago Wikipedia,
            # choosechicago.com, the band; RSS → the actual court rulings).
            # bing-news = the News vertical's RSS: dated, recent, on-topic where
            # the web RSS degraded too ("new pokemon games" → CNN/Fox homepages
            # vs "Pokémon Winds and Waves release date confirmed").
            url_base = 'https://www.bing.com/news/search?q=' if engine == 'bing-news' else 'https://www.bing.com/search?q='
            page = Fetcher.get(url_base + eq + '&format=rss&setlang=en&cc=US', **kw)
            tried['status'] = _status_of(page)
            raw = ''
            for attr in ('body', 'html_content'):
                try:
                    v = getattr(page, attr, None)
                    if isinstance(v, (bytes, bytearray)):
                        raw = v.decode('utf-8', 'ignore')
                    elif v:
                        raw = str(v)
                    if raw:
                        break
                except Exception:
                    continue
            for item in re.findall(r'<item>(.*?)</item>', raw, re.S):
                t = re.search(r'<title>(.*?)</title>', item, re.S)
                l = re.search(r'<link>(.*?)</link>', item, re.S)
                d = re.search(r'<description>(.*?)</description>', item, re.S)
                pd = re.search(r'<pubDate>(.*?)</pubDate>', item, re.S)
                url = _bing_decode(html_mod.unescape((l.group(1) if l else '').strip()))
                if not url.startswith('http') or 'bing.com' in urllib.parse.urlparse(url).netloc:
                    continue
                entry = {'title': _clean_snippet(t.group(1) if t else '')[:200] or 'No title', 'url': url,
                         'snippet': _clean_snippet(d.group(1) if d else '')[:300]}
                if pd:
                    entry['date'] = pd.group(1).strip()[:40]
                iso = _date_of(entry, d.group(1) if d else '')
                if iso:
                    entry['date'] = iso
                elif 'date' in entry:
                    del entry['date']
                results.append(entry)
            if not results and (tried['status'] in _BLOCK_STATUSES or BLOCK_RE.search(raw[:20000])):
                tried['blocked'] = True
        elif engine == 'yahoo':
            page = Fetcher.get('https://search.yahoo.com/search?p=' + eq, **kw)
            tried['status'] = _status_of(page)
            # Markup: <div class="algo"> <div class="compTitle"> <a href=...> ... <h3 class="title">
            # — the ANCHOR wraps the h3 (the old "h3 a" selector matched nothing).
            for d in page.css('div.algo'):
                a = d.css('.compTitle a') or d.css('a[href*="r.search.yahoo.com"]') or d.css('a')
                if not a:
                    continue
                url = _yahoo_decode(a[0].attrib.get('href', ''))
                h = d.css('h3.title') or d.css('h3')
                sn = d.css('.compText p') or d.css('.compText')
                if url.startswith('http') and 'yahoo.com' not in urllib.parse.urlparse(url).netloc:
                    raw_sn = _txt(sn[0]) if sn else ''
                    entry = {'title': (_txt(h[0]) if h else _txt(a[0]))[:200] or 'No title', 'url': url,
                             'snippet': _clean_snippet(raw_sn)[:300]}
                    iso = _date_of(entry, raw_sn)
                    if iso:
                        entry['date'] = iso
                    results.append(entry)
            if not results and tried['status'] in _BLOCK_STATUSES:
                tried['blocked'] = True
        elif engine == 'brave':
            page = Fetcher.get('https://search.brave.com/search?q=' + eq + ('&tf=py' if freshness else ''), **kw)
            tried['status'] = _status_of(page)
            body = _body_text(page)
            if tried['status'] in _BLOCK_STATUSES or BLOCK_RE.search(body[:20000]):
                tried['blocked'] = True
            else:
                # One <div class="snippet" data-type="web"> per organic result: the
                # link, a .search-snippet-title and a .generic-snippet .content.
                for sn in page.css('div.snippet[data-type="web"]'):
                    a = sn.css('a[href^="http"]')
                    if not a:
                        continue
                    href = a[0].attrib.get('href', '')
                    if not href.startswith('http') or 'brave.com' in urllib.parse.urlparse(href).netloc:
                        continue
                    title_el = sn.css('.search-snippet-title') or sn.css('.title')
                    title = (_txt(title_el[0]) if title_el else _txt(a[0])).strip()
                    desc_el = sn.css('.generic-snippet .content') or sn.css('.snippet-description') or sn.css('.snippet-content')
                    if title:
                        raw_sn = _txt(desc_el[0]) if desc_el else ''
                        entry = {'title': title[:200], 'url': href, 'snippet': _clean_snippet(raw_sn)[:300]}
                        iso = _date_of(entry, raw_sn)
                        if iso:
                            entry['date'] = iso
                        results.append(entry)
                if not results:
                    # Older markup fallback
                    for a in page.css('a[href^="http"]'):
                        href = a.attrib.get('href', '')
                        cls = a.attrib.get('class', '')
                        if 'brave.com' in href or 'svelte' not in cls:
                            continue
                        title_el = a.css('.title')
                        title = _txt(title_el[0]) if title_el else _txt(a)
                        if href.startswith('http') and title:
                            results.append({'title': title[:200], 'url': href, 'snippet': ''})
        else:
            tried['error'] = 'unknown engine'
    except Exception as e:
        tried['error'] = str(e)[:200]
        tried['blocked'] = True
    # de-dup, cap
    seen, out = set(), []
    for r in results:
        if r['url'] in seen:
            continue
        seen.add(r['url'])
        out.append(r)
        if len(out) >= limit:
            break
    tried['ms'] = int((time.time() - t0) * 1000)
    tried['count'] = len(out)
    return out, tried


# Coverage below this → the engine answered something generic; try the next one
# and return the best-covered set. ≥ this → good enough, stop.
SEARCH_GOOD_COVERAGE = float(os.environ.get('SEARCH_GOOD_COVERAGE') or 0.5)
SEARCH_HEDGE_S = float(os.environ.get('SEARCH_HEDGE_S') or 2.5)
# Coverage under this with several results = the engine answered JUNK for the
# first word ("Any" → AnyDesk downloads). Reported as `degraded` so the caller
# cools that backend instead of asking it again a second later.
SEARCH_DEGRADED_COVERAGE = float(os.environ.get('SEARCH_DEGRADED_COVERAGE') or 0.2)
ALL_ENGINES = ('ddg', 'bing', 'bing-news', 'yahoo', 'brave')
DEFAULT_ENGINE_ORDER = ['ddg', 'brave', 'yahoo', 'bing']
FRESH_ENGINE_ORDER = ['ddg', 'bing-news', 'brave', 'yahoo', 'bing']


def search(query, limit=5, engines=None, timeout_s=8, freshness=None):
    """Multi-engine search that judges RELEVANCE, not just non-emptiness: an
    engine whose results do not reflect the query terms (Bing's degraded
    navigational answer, a "did you mean" page) is not accepted; the next
    engine is tried and the best-covered set wins. Results from a weaker engine
    are merged in behind the winner when the winner is short. Returns
    `relevance` {coverage, terms, missing, weak} so the caller can tell the
    model WHICH terms the results never matched."""
    order = [e for e in (engines or (FRESH_ENGINE_ORDER if freshness else DEFAULT_ENGINE_ORDER)) if e in ALL_ENGINES]
    tried = []
    best = None   # (coverage, engine, results, cov)
    pool = []     # all results from every engine, for the merge
    # Staggered, not one after another: the next engine starts as soon as the
    # current one failed, or after SEARCH_HEDGE_S without an answer. One slow
    # route (an 8 s Tor timeout per engine) used to add up to 20 s per search.
    answers = queue.Queue()

    def run(eng):
        try:
            answers.put((eng,) + _search_one(eng, query, limit, timeout_s, freshness))
        except Exception as e:
            answers.put((eng, [], {'engine': eng, 'status': None, 'blocked': False, 'error': str(e)[:160]}))

    waiting = list(order)
    running = 0
    give_up = time.time() + max(10, timeout_s * 1.8)
    while (waiting or running) and time.time() < give_up:
        if waiting:
            threading.Thread(target=run, args=(waiting.pop(0),), daemon=True).start()
            running += 1
        try:
            eng, results, t = answers.get(timeout=SEARCH_HEDGE_S if waiting else max(0.1, give_up - time.time()))
        except queue.Empty:
            continue
        running -= 1
        cov = coverage_of(results, query)
        t['coverage'] = cov['coverage']
        if results and len(results) >= 3 and cov['coverage'] < SEARCH_DEGRADED_COVERAGE:
            t['degraded'] = True
        tried.append(t)
        if results:
            pool.append((cov['coverage'], eng, results))
            if best is None or cov['coverage'] > best[0]:
                best = (cov['coverage'], eng, results, cov)
            if cov['coverage'] >= SEARCH_GOOD_COVERAGE:
                break
    if best is None:
        return {'success': False, 'engine': None, 'query': query, 'count': 0, 'results': [], 'tried': tried,
                'error': 'no engine returned results'}
    coverage, eng, results, cov = best
    merged = list(results)
    seen = {r['url'] for r in merged}
    if len(merged) < limit:
        for c, e2, rs in sorted(pool, key=lambda x: -x[0]):
            if e2 == eng:
                continue
            for r in rs:
                if r['url'] not in seen and len(merged) < limit:
                    seen.add(r['url'])
                    merged.append(dict(r, via=e2))
    if freshness:
        # A "new / upcoming / latest" question is about recency: dated-this-year
        # results first, then undated, then older — relative order kept inside
        # each band so relevance still decides within the band.
        this_year = time.strftime('%Y')
        band = lambda r: 0 if str(r.get('date') or '').startswith(this_year) else (1 if not r.get('date') else 2)
        merged = sorted(merged, key=band)
    cov = coverage_of(merged, query)
    return {'success': True, 'engine': eng, 'query': query, 'count': len(merged), 'results': merged, 'tried': tried,
            'freshness': freshness or None, 'today': time.strftime('%Y-%m-%d'),
            'relevance': {'coverage': cov['coverage'], 'terms': cov['terms'], 'missing': cov['missing'],
                          'weak': cov.get('weak', []), 'lowRelevance': cov['coverage'] < SEARCH_GOOD_COVERAGE}}


# ---------------------------------------------------------------------------
# HTTP server
# ---------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *a):  # quiet
        pass

    def _send(self, code, obj):
        data = json.dumps(obj).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith('/health'):
            return self._send(200, {
                'ok': True,
                'uptime': int(time.time() - STARTED_AT),
                'stealthWorkers': len(_stealth_workers),
                'stealthReady': sum(1 for w in _stealth_workers if w.ready),
                'stealthBusy': sum(1 for w in _stealth_workers if w.busy),
                'queued': _stealth_jobs.qsize(),
                'impersonateOk': _impersonate_ok,
            })
        self._send(404, {'ok': False, 'error': 'not found'})

    def do_POST(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
            body = json.loads(self.rfile.read(n) or b'{}') if n else {}
        except Exception as e:
            return self._send(400, {'ok': False, 'error': f'bad json: {e}'})
        try:
            if self.path.startswith('/fetch'):
                url = str(body.get('url') or '').strip()
                if not url:
                    return self._send(400, {'ok': False, 'error': 'url required'})
                layer = body.get('layer') or 'impersonate'
                timeout = int(body.get('timeout') or 15000)
                links = bool(body.get('extractLinks'))
                max_len = int(body.get('maxLength') or 50000)
                if layer == 'stealth':
                    res = fetch_stealth(url, timeout, links, max_len, bool(body.get('networkIdle')), bool(body.get('pageHtml')))
                else:
                    res = fetch_impersonate(url, timeout, links, body.get('impersonate'), max_len, bool(body.get('rawBody')), bool(body.get('pageHtml')), bool(body.get('keepOwnIp')))
                res['ok'] = True
                return self._send(200, res)
            if self.path.startswith('/search'):
                q = str(body.get('query') or '').strip()
                if not q:
                    return self._send(400, {'ok': False, 'error': 'query required'})
                res = search(q, int(body.get('limit') or 5), body.get('engines'), int(body.get('timeout') or 8), body.get('freshness') or None)
                res['ok'] = True
                return self._send(200, res)
            return self._send(404, {'ok': False, 'error': 'not found'})
        except Exception as e:
            log('handler error', traceback.format_exc())
            return self._send(500, {'ok': False, 'error': str(e)[:300]})


def main():
    port = int(os.environ.get('WEB_ENGINE_PORT', '0') or 0)
    srv = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    srv.daemon_threads = True
    start_stealth_workers()
    print(f'WEB_ENGINE_LISTENING {srv.server_address[1]}', flush=True)
    log(f'listening on 127.0.0.1:{srv.server_address[1]} stealth_workers={STEALTH_WORKERS}')
    # Warm the impersonate stack (imports) off the request path.
    threading.Thread(target=lambda: __import__('scrapling.fetchers'), daemon=True).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
