# Helpers loaded into the browser agent's Python REPL (browser-use 1.0 /
# browser-harness). services/browser_agent_runner.py runs this file in the REPL
# namespace before the model's first cell and again after a worker restart (a
# cell timeout loses the namespace). It runs AFTER browser-harness's helpers
# are star-imported, so cdp(), js(), goto_url(), page_info(), type_text(),
# press_key(), wait_for_load() ... already exist here.
#
# What it adds, for small local models that fumble raw CDP:
#   elements()            numbered list of the visible controls on the page
#   click(target)         click by number, visible text or CSS selector, with real mouse movement
#   fill(target, value)   fill a text field / choose a <select> option / tick a checkbox
#   open_url(url)         navigate, wait, close cookie banners, handle a simple captcha
#   back() forward() reload() scroll_down() scroll_up() scroll_to(text) scroll_to_bottom() scroll_to_top()
#   read_page() find_text(term) dismiss_popups() obstacle() solve_captcha()
#   look() links() tables() items() next_page() search(query)
# click_at_xy() is replaced by a version that moves the mouse there first and
# records the click, so the chat can mark it on the step's screenshot.

import json as _msj
import random as _msr
import re as _msre
import time as _mst

_ms_ready = True
_ms_clicks = []          # [[x, y], ...] since the last step report (viewport CSS px)
_ms_mouse = [320.0, 240.0]
_ms_els = []             # last elements() result
_ms_cfg = globals().get('_ms_cfg') or {}
try:
    _ms_raw_click
except NameError:
    _ms_raw_click = click_at_xy  # noqa: F821  (browser-harness helper)


def _ms_sleep(a, b):
    _mst.sleep(_msr.uniform(a, b))


def _ms_move(x, y):
    """Move the mouse along a slight curve, like a hand would (hover menus and
    some bot checks only react to real pointer movement)."""
    sx, sy = _ms_mouse
    d = ((x - sx) ** 2 + (y - sy) ** 2) ** 0.5
    n = max(4, min(16, int(d / 45)))
    bend = min(60.0, d * 0.15)
    cx = (sx + x) / 2 + _msr.uniform(-bend, bend)
    cy = (sy + y) / 2 + _msr.uniform(-bend, bend)
    for i in range(1, n + 1):
        t = i / n
        t = t * t * (3 - 2 * t)
        px = (1 - t) ** 2 * sx + 2 * (1 - t) * t * cx + t * t * x
        py = (1 - t) ** 2 * sy + 2 * (1 - t) * t * cy + t * t * y
        try:
            cdp('Input.dispatchMouseEvent', type='mouseMoved', x=px, y=py)  # noqa: F821
        except Exception:
            break
        _mst.sleep(_msr.uniform(0.004, 0.014))
    _ms_mouse[0], _ms_mouse[1] = float(x), float(y)


def click_at_xy(x, y, button='left', clicks=1):
    """Real mouse click at viewport coordinates (moves the pointer there first)."""
    x, y = float(x), float(y)
    _ms_move(x, y)
    _ms_clicks.append([round(x, 1), round(y, 1)])
    cdp('Input.dispatchMouseEvent', type='mousePressed', x=x, y=y, button=button, clickCount=clicks)  # noqa: F821
    _ms_sleep(0.035, 0.11)
    cdp('Input.dispatchMouseEvent', type='mouseReleased', x=x, y=y, button=button, clickCount=clicks)  # noqa: F821


# ---- page-side scripts --------------------------------------------------------
# One JS library installed per document (window.__ms). It walks the document,
# open shadow roots and same-origin iframes, and maps elements to TOP-viewport
# coordinates (frame offsets added), so a click lands where the element shows.
_MS_LIB = r'''
(() => {
  if (window.__ms && window.__ms.v === 3) return true;
  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option],[role=combobox],[role=switch],[role=searchbox],[role=textbox],[onclick],[contenteditable=""],[contenteditable=true],[tabindex]:not([tabindex="-1"])';
  const roots = () => {
    const out = [];
    const walk = (root, ox, oy, depth) => {
      out.push({ root, ox, oy });
      if (depth > 3) return;
      root.querySelectorAll('*').forEach(el => {
        if (el.shadowRoot) walk(el.shadowRoot, ox, oy, depth + 1);
        if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
          try {
            const d = el.contentDocument;
            if (d && d.documentElement) {
              const r = el.getBoundingClientRect();
              walk(d, ox + r.left + el.clientLeft, oy + r.top + el.clientTop, depth + 1);
            }
          } catch (_) {}
        }
      });
    };
    walk(document, 0, 0, 0);
    return out;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3) return false;
    const cs = (el.ownerDocument.defaultView || window).getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity || '1') > 0.05;
  };
  const label = (el) => {
    const doc = el.ownerDocument;
    let t = el.getAttribute('aria-label') || '';
    if (!t && el.id) { const l = doc.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) t = l.innerText; }
    if (!t && el.getAttribute('aria-labelledby')) {
      t = el.getAttribute('aria-labelledby').split(/\s+/).map(id => (doc.getElementById(id) || {}).innerText || '').join(' ');
    }
    if (!t && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
      const l = el.closest('label'); if (l) t = l.innerText;
      if (!t) t = el.placeholder || el.name || el.title || '';
      if (el.tagName === 'INPUT' && /^(submit|button|reset)$/.test(el.type)) t = el.value || t;
    }
    if (!t) t = (el.innerText || el.textContent || '').trim();
    if (!t) { const img = el.querySelector && el.querySelector('img[alt]'); if (img) t = img.alt; }
    if (!t) t = el.title || el.getAttribute('data-tooltip') || '';
    return t.replace(/\s+/g, ' ').trim().slice(0, 90);
  };
  const box = (el, ox, oy) => {
    const r = el.getBoundingClientRect();
    return { x: ox + r.left + r.width / 2, y: oy + r.top + r.height / 2, w: r.width, h: r.height, top: oy + r.top, left: ox + r.left };
  };
  const covered = (el, b) => {
    if (b.x < 0 || b.y < 0 || b.x > innerWidth || b.y > innerHeight) return false;
    let hit = document.elementFromPoint(b.x, b.y);
    for (let i = 0; i < 4 && hit && hit.shadowRoot; i++) { const d = hit.shadowRoot.elementFromPoint(b.x, b.y); if (!d || d === hit) break; hit = d; }
    if (!hit || hit.tagName === 'IFRAME') return false;
    return !(hit === el || el.contains(hit) || hit.contains(el));
  };
  const find = (opts) => {
    const all = [];
    for (const { root, ox, oy } of roots()) {
      root.querySelectorAll(opts.css || INTERACTIVE).forEach(el => {
        if (!visible(el)) return;
        if (!opts.css && el.tagName === 'LABEL' && el.control && visible(el.control)) return;
        all.push({ el, ox, oy });
      });
    }
    // Drop an element whose interactive ancestor is also listed (a <span> inside a <button>).
    const set = new Set(all.map(a => a.el));
    return all.filter(a => { let p = a.el.parentElement; for (let i = 0; i < 4 && p; i++, p = p.parentElement) if (set.has(p) && !opts.css) return false; return true; });
  };
  const describe = (a, i) => {
    const el = a.el, b = box(el, a.ox, a.oy);
    const tag = el.tagName.toLowerCase();
    const o = { i, tag, text: label(el), x: Math.round(b.x), y: Math.round(b.y) };
    const role = el.getAttribute('role'); if (role) o.role = role;
    if (tag === 'input') { o.type = el.type; if (!/^(submit|button|reset|checkbox|radio)$/.test(el.type) && el.value) o.value = String(el.value).slice(0, 60); }
    if (tag === 'textarea' && el.value) o.value = el.value.slice(0, 60);
    if (tag === 'select') { o.value = (el.options[el.selectedIndex] || {}).text || ''; o.options = Array.from(el.options).slice(0, 12).map(x => x.text.trim()).filter(Boolean); }
    if (el.type === 'checkbox' || el.type === 'radio' || role === 'checkbox' || role === 'switch') o.checked = !!(el.checked || el.getAttribute('aria-checked') === 'true');
    if (tag === 'a') { const h = el.getAttribute('href') || ''; if (h && !h.startsWith('javascript')) o.href = h.slice(0, 120); }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') o.disabled = true;
    if (b.y < 0 || b.y > innerHeight || b.x < 0 || b.x > innerWidth) o.offscreen = true;
    else if (covered(el, b)) o.covered = true;
    return o;
  };
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const pick = (target, opts) => {
    opts = opts || {};
    let list;
    if (typeof target === 'number') return (window.__ms.last || [])[target] || null;
    const t = String(target);
    if (/^css:/.test(t) || /^[#.\[]/.test(t) || /^[a-z]+[#.\[]/.test(t)) {
      try { list = find({ css: t.replace(/^css:/, '') }); } catch (e) { return { error: 'bad selector: ' + e.message }; }
      return list[opts.nth || 0] || null;
    }
    const want = norm(t);
    list = find({});
    const fields = opts.field ? list.filter(a => /^(INPUT|TEXTAREA|SELECT)$/.test(a.el.tagName) || a.el.isContentEditable || /textbox|searchbox|combobox/.test(a.el.getAttribute('role') || '')) : list;
    const scored = [];
    for (const a of fields) {
      const l = norm(label(a.el));
      const extra = norm([a.el.placeholder, a.el.name, a.el.id, a.el.title, a.el.value].filter(Boolean).join(' '));
      let s = 0;
      if (l === want) s = 100; else if (l.startsWith(want)) s = 70; else if (l.includes(want)) s = 50;
      else if (extra.includes(want)) s = 40;
      if (!s) continue;
      if (/^(BUTTON|INPUT)$/.test(a.el.tagName) || a.el.getAttribute('role') === 'button') s += 5;
      if (l.length > want.length * 4) s -= 15;
      const b = box(a.el, a.ox, a.oy);
      if (b.y >= 0 && b.y <= innerHeight) s += 3;
      scored.push({ a, s });
    }
    scored.sort((p, q) => q.s - p.s);
    const hit = scored[opts.nth || 0];
    return hit ? hit.a : null;
  };
  window.__ms = {
    v: 3,
    elements(limit, query) {
      let list = find({});
      if (query) { const q = norm(query); list = list.filter(a => norm(label(a.el)).includes(q)); }
      const inView = list.filter(a => { const b = box(a.el, a.ox, a.oy); return b.y >= -40 && b.y <= innerHeight + 40; });
      const rest = list.filter(a => !inView.includes(a));
      list = inView.concat(rest).slice(0, limit || 60);
      window.__ms.last = list;
      return list.map((a, i) => describe(a, i));
    },
    locate(target, opts) {
      const a = typeof target === 'number' ? (window.__ms.last || [])[target] : pick(target, opts);
      if (!a) return null;
      if (a.error) return a;
      a.el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const d = describe(a, -1);
      const b = box(a.el, a.ox, a.oy);
      window.__ms.cur = a;
      return Object.assign(d, { w: Math.round(b.w), h: Math.round(b.h), tagName: a.el.tagName, editable: /^(INPUT|TEXTAREA)$/.test(a.el.tagName) || a.el.isContentEditable });
    },
    setSelect(text) {
      const a = window.__ms.cur; if (!a || a.el.tagName !== 'SELECT') return { error: 'not a <select>' };
      const want = norm(text); const opts = Array.from(a.el.options);
      const o = opts.find(x => norm(x.text) === want || norm(x.value) === want) || opts.find(x => norm(x.text).includes(want) || norm(x.value).includes(want));
      if (!o) return { error: 'no option matches', options: opts.slice(0, 30).map(x => x.text.trim()) };
      const proto = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
      proto.set.call(a.el, o.value);
      a.el.dispatchEvent(new Event('input', { bubbles: true }));
      a.el.dispatchEvent(new Event('change', { bubbles: true }));
      return { chosen: o.text.trim() };
    },
    curValue() { const a = window.__ms.cur; return a ? (a.el.value != null ? String(a.el.value) : (a.el.innerText || '')) : null; },
    sig() { return location.href + '|' + document.title + '|' + (document.body ? document.body.innerText.length : 0); },
  };
  return true;
})()
'''


def _ms_js(expr):
    js(_MS_LIB)  # noqa: F821  (cheap after the first call per document)
    return js(expr)  # noqa: F821


def _ms_sig():
    try:
        return _ms_js('window.__ms.sig()')
    except Exception:
        return None


# Text the page shows, minus the option lists of <select>s (a form's option
# lists otherwise fill read_page before the results get a line).
_MS_TEXT_JS = r'''(() => {
  const opt = new Set();
  document.querySelectorAll('select').forEach(s => { if (s.options.length > 4) Array.from(s.options).forEach(o => opt.add(o.text.trim())); });
  const pick = () => {
    const b = document.body; if (!b) return '';
    const m = document.querySelector('main,[role=main]') || (document.querySelectorAll('article').length === 1 ? document.querySelector('article') : null);
    return m && m.innerText.length > b.innerText.length * 0.4 ? m.innerText : b.innerText;
  };
  return pick().split('\n').map(x => x.replace(/\s+$/, '')).filter(x => !(opt.size && opt.has(x.trim()))).join('\n').replace(/\n{3,}/g, '\n\n');
})()'''


def _ms_text():
    try:
        return js(_MS_TEXT_JS) or ''  # noqa: F821
    except Exception:
        return ''


def _ms_new_text(before_lines, limit=1500):
    """Lines that appeared since before_lines (a set), in page order."""
    if before_lines is None:
        return ''
    out, n = [], 0
    for line in _ms_text().split('\n'):
        t = line.strip()
        if not t or t in before_lines:
            continue
        out.append(t)
        n += len(t) + 1
        if n > limit:
            out.append('…')
            break
    return '\n'.join(out)


def _ms_lines():
    return set(x.strip() for x in _ms_text().split('\n') if x.strip())


def _ms_wait_change(before, timeout=4.0):
    """Wait until the page changed after an action (URL, title or text), then
    for it to finish loading. Returns True when anything changed."""
    end = _mst.time() + timeout
    changed = False
    while _mst.time() < end:
        _mst.sleep(0.25)
        now = _ms_sig()
        if now is None:      # mid-navigation
            changed = True
            continue
        if now != before:
            changed = True
            break
    if changed:
        try:
            wait_for_load(timeout=10)  # noqa: F821
        except Exception:
            pass
        _mst.sleep(0.4)
    return changed


def elements(query=None, limit=60):
    """Visible controls on the page, numbered, in-view ones first:
    [{i, tag, text, x, y, type?, value?, options?, checked?, href?, offscreen?, covered?, disabled?}].
    click(i) / fill(i, value) use these numbers (valid until the page changes).
    query filters by text. Print it to read it."""
    global _ms_els
    _ms_els = _ms_js(f'window.__ms.elements({int(limit)}, {_msj.dumps(query)})') or []
    return _ms_els


def _ms_locate(target, nth=0, field=False):
    t = target if isinstance(target, int) else str(target)
    got = _ms_js(f'window.__ms.locate({_msj.dumps(t)}, {_msj.dumps({"nth": nth, "field": field})})')
    if got or not isinstance(target, int):
        return got
    # The number came from an earlier elements()/look() and the page has since
    # reloaded (a form post-back): find the same control again by its label.
    old = next((e for e in _ms_els if e.get('i') == target), None)
    if not old or not old.get('text'):
        return None
    is_field = old.get('tag') in ('input', 'textarea', 'select')
    same = [e for e in _ms_els if e.get('text') == old['text'] and e.get('tag') == old.get('tag')]
    k = same.index(old) if old in same else 0
    got = _ms_js(f'window.__ms.locate({_msj.dumps(old["text"])}, {_msj.dumps({"nth": k, "field": is_field})})')
    if got and old.get('tag') and got.get('tag') != old.get('tag'):
        return None
    return got


def click(target, nth=0, wait=True):
    """Click an element like a person: target = a number from elements(), the
    element's visible text (exact, then partial match), or a CSS selector
    ("#id", ".cls", "css:a.more"). Scrolls it into view, closes a covering
    cookie banner first, moves the mouse and clicks. Returns
    {clicked, url, title, changed}."""
    el = _ms_locate(target, nth)
    if not el:
        hint = [e['text'] for e in (elements(limit=40) or []) if e.get('text')][:25]
        raise LookupError(f'nothing clickable matches {target!r}. Visible controls: {hint}')
    if el.get('error'):
        raise ValueError(el['error'])
    if el.get('covered'):
        dismiss_popups()
        el = _ms_locate(target, nth) or el
    if el.get('disabled'):
        print(f'note: {el.get("text")!r} looks disabled')
    # Lazy images/sections loading after the scroll move the target: click only
    # once its position held still (a click on stale coordinates hits nothing).
    for _ in range(5):
        _mst.sleep(0.15)
        again = _ms_locate(target, nth)
        if not again or again.get('error'):
            break
        moved = abs((again.get('x') or 0) - (el.get('x') or 0)) + abs((again.get('y') or 0) - (el.get('y') or 0))
        el = again
        if moved < 3:
            break
    before = _ms_sig()
    lines = _ms_lines()
    _mst.sleep(0.12)
    click_at_xy(el['x'] + _msr.uniform(-2, 2), el['y'] + _msr.uniform(-1.5, 1.5))
    changed = _ms_wait_change(before, 4.0) if wait else None
    info = page_info()  # noqa: F821
    out = {'clicked': el.get('text') or el.get('tag'), 'url': info.get('url'), 'title': info.get('title'), 'changed': changed}
    if changed:
        out['new_text'] = _ms_new_text(lines)
    return out


def fill(target, value, submit=False, nth=0):
    """Fill a form control found by its label / placeholder / name, a number
    from elements(), or a CSS selector. Text fields are clicked, cleared and
    typed into (the page's own input events fire). A <select> gets the option
    whose text or value matches. A checkbox/radio is ticked when value is
    truthy. submit=True presses Enter afterwards. Returns what was set."""
    el = _ms_locate(target, nth, field=not isinstance(target, int))
    if not el:
        fields = [e for e in (elements(limit=80) or []) if e['tag'] in ('input', 'textarea', 'select')]
        raise LookupError(f'no form field matches {target!r}. Fields: {[(e["i"], e["text"]) for e in fields][:25]}')
    if el.get('error'):
        raise ValueError(el['error'])
    if el['tag'] == 'select':
        before = _ms_sig()
        lines = _ms_lines()
        r = _ms_js(f'window.__ms.setSelect({_msj.dumps(str(value))})')
        if r.get('error'):
            raise ValueError(f'{r["error"]}; options: {r.get("options")}')
        # Some forms post back on change (ASP.NET, PHP filters): wait for it so
        # the next fill()/click() acts on the reloaded page.
        changed = _ms_wait_change(before, 2.0)
        out = {'field': el.get('text'), 'chose': r['chosen'], 'changed': changed}
        if changed:
            out['page_reloaded'] = True
            out['new_text'] = _ms_new_text(lines, 600)
        return out
    if el.get('type') in ('checkbox', 'radio') or el.get('role') in ('checkbox', 'switch', 'radio'):
        if bool(value) != bool(el.get('checked')):
            click_at_xy(el['x'], el['y'])
        return {'field': el.get('text'), 'checked': bool(value)}
    if el.get('covered'):
        dismiss_popups()
        el = _ms_locate(target, nth, field=not isinstance(target, int)) or el
    click_at_xy(el['x'], el['y'])
    _mst.sleep(0.15)
    mod = 4 if 'mac' in str(js('navigator.platform')).lower() else 2  # noqa: F821
    cdp('Input.dispatchKeyEvent', type='rawKeyDown', key='a', code='KeyA', modifiers=mod, windowsVirtualKeyCode=65, commands=['selectAll'])  # noqa: F821
    cdp('Input.dispatchKeyEvent', type='keyUp', key='a', code='KeyA', modifiers=mod, windowsVirtualKeyCode=65)  # noqa: F821
    press_key('Backspace')  # noqa: F821
    text = str(value)
    if len(text) <= 40:
        for ch in text:
            type_text(ch)  # noqa: F821
            _mst.sleep(_msr.uniform(0.015, 0.06))
    else:
        type_text(text)  # noqa: F821
    got = _ms_js('window.__ms.curValue()')
    out = {'field': el.get('text'), 'value': got}
    if submit:
        before = _ms_sig()
        lines = _ms_lines()
        press_key('Enter')  # noqa: F821
        out['changed'] = _ms_wait_change(before, 6.0)
        out['url'] = page_info().get('url')  # noqa: F821
        if out['changed']:
            out['new_text'] = _ms_new_text(lines)
    return out


def read_page(max_chars=6000, start=0):
    """The page's visible text (main content first; <select> option lists left
    out), trimmed. start= skips that many characters (read the next part)."""
    t = _ms_text()[int(start):]
    return t[: int(max_chars)] + (f'\n… [{len(t) - int(max_chars)} more chars: read_page(start={int(start) + int(max_chars)}) or find_text(term)]' if len(t) > int(max_chars) else '')


def find_text(term, context=1):
    """Lines of the page text containing term (case-insensitive), with neighbours."""
    lines = [x for x in (js('document.body ? document.body.innerText : ""') or '').split('\n') if x.strip()]  # noqa: F821
    want = str(term).lower()
    out = []
    for i, line in enumerate(lines):
        if want in line.lower():
            out.append('\n'.join(lines[max(0, i - context): i + context + 1]))
    return out[:30] or f'{term!r} does not appear in the page text'


# ---- scrolling -------------------------------------------------------------
# Many pages do not scroll the window: an app shell scrolls an inner panel, a
# feed sits in an overflow:auto column, a modal has its own scroller. A wheel at
# the viewport centre then moves nothing (or a sticky banner eats it). These
# helpers find the element that really scrolls, check it moved, fall back to a
# script scroll, wait for lazily loaded content and say what appeared.
_MS_SCROLLER_JS = r'''(() => {
  const vh = innerHeight, vw = innerWidth;
  const root = document.scrollingElement || document.documentElement;
  const scrollable = (el) => {
    if (!el || el === document.body) return false;
    const cs = getComputedStyle(el);
    return /(auto|scroll|overlay)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 120;
  };
  let best = null, bestArea = 0;
  if (root.scrollHeight > root.clientHeight + 40) { best = root; bestArea = vw * vh * 0.9; }
  for (const el of document.querySelectorAll('body *')) {
    if (!scrollable(el)) continue;
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    if (w * h > bestArea) { best = el; bestArea = w * h; }
  }
  window.__msScroller = best || root;
  const el = window.__msScroller, isRoot = el === root;
  const r = isRoot ? {left: 0, top: 0, width: vw, height: vh} : el.getBoundingClientRect();
  const top = el.scrollTop, max = Math.max(0, el.scrollHeight - el.clientHeight);
  return {inner: !isRoot, top: Math.round(top), max: Math.round(max), height: el.scrollHeight, view: el.clientHeight,
          cx: Math.round(Math.max(0, r.left) + Math.min(r.width, vw) / 2), cy: Math.round(Math.max(0, r.top) + Math.min(r.height, vh) / 2)};
})()'''


def _ms_scroll_state():
    try:
        return js(_MS_SCROLLER_JS) or {}  # noqa: F821
    except Exception:
        return {}


def _ms_settle_scroll(prev_height, timeout=2.5):
    """Wait for the scroll to stop and for lazily loaded content to land."""
    end = _mst.time() + timeout
    last, stable = None, 0
    while _mst.time() < end:
        _mst.sleep(0.25)
        st = _ms_scroll_state()
        key = (st.get('top'), st.get('height'))
        if key == last:
            stable += 1
            if stable >= 2 and (st.get('height') or 0) <= (prev_height or 0) + 2:
                return st
            if stable >= 3:
                return st
        else:
            stable = 0
        last = key
    return _ms_scroll_state()


def _ms_do_scroll(dy):
    """Scroll the real scroller by dy px; returns (before, after)."""
    before = _ms_scroll_state()
    try:
        scroll(before.get('cx', 640), before.get('cy', 400), dy=int(dy))  # noqa: F821
    except Exception:
        pass
    after = _ms_settle_scroll(before.get('height'))
    if abs((after.get('top') or 0) - (before.get('top') or 0)) < 5:
        # The wheel did nothing (overlay under the cursor, scroll-jacking
        # script, inner panel): move the scroller directly.
        try:
            js(f'(window.__msScroller || document.scrollingElement).scrollBy({{top: {int(dy)}, behavior: "instant"}})')  # noqa: F821
        except Exception:
            pass
        after = _ms_settle_scroll(before.get('height'))
    return before, after


def _ms_scroll_report(before, after, lines_before):
    top, mx = after.get('top') or 0, after.get('max') or 0
    out = {
        'moved_px': (after.get('top') or 0) - (before.get('top') or 0),
        'position': f'{round(100 * top / mx) if mx else 100}%',
        'at_top': top <= 2,
        'at_bottom': mx - top <= 4,
        'loaded_more': (after.get('height') or 0) > (before.get('height') or 0) + 40,
        'inner_panel': bool(after.get('inner')),
    }
    if lines_before is not None:
        out['new_text'] = _ms_new_text(lines_before, 1200)
    return out


def scroll_down(pages=1, read=True):
    """Scroll down `pages` screens of the part of the page that really scrolls.
    Returns {moved_px, position, at_bottom, loaded_more, new_text}: new_text is
    the text that came into the page (lazy-loaded items). at_bottom with
    loaded_more False means there is nothing further down."""
    lines = _ms_lines() if read else None
    first = None
    for _ in range(max(1, int(pages))):
        st = _ms_scroll_state()
        b, a = _ms_do_scroll(max(200, int((st.get('view') or 800) * 0.85)))
        first = first or b
        last = a
        if (a.get('max') or 0) - (a.get('top') or 0) <= 4 and (a.get('height') or 0) <= (b.get('height') or 0) + 40:
            break
    return _ms_scroll_report(first, last, lines)


def scroll_up(pages=1):
    first = None
    for _ in range(max(1, int(pages))):
        st = _ms_scroll_state()
        b, a = _ms_do_scroll(-max(200, int((st.get('view') or 800) * 0.85)))
        first = first or b
        last = a
        if (a.get('top') or 0) <= 2:
            break
    return _ms_scroll_report(first, last, None)


def scroll_to_top():
    try:
        _ms_scroll_state()
        js('(window.__msScroller || document.scrollingElement).scrollTo({top: 0, behavior: "instant"})')  # noqa: F821
    except Exception:
        pass
    _mst.sleep(0.3)
    return _ms_scroll_report(_ms_scroll_state(), _ms_scroll_state(), None)


def scroll_to_bottom(max_rounds=12):
    """Keep scrolling to the end of an infinite-scroll feed / lazy list until
    nothing more loads (or max_rounds). Returns {rounds, loaded_more, at_bottom,
    new_text}; then items() or read_page() sees everything that loaded."""
    lines = _ms_lines()
    start = _ms_scroll_state()
    rounds, grew = 0, False
    for rounds in range(1, int(max_rounds) + 1):
        b = _ms_scroll_state()
        try:
            js('(window.__msScroller || document.scrollingElement).scrollTo({top: 1e9, behavior: "instant"})')  # noqa: F821
            st = _ms_scroll_state()
            scroll(st.get('cx', 640), st.get('cy', 400), dy=300)  # noqa: F821  (a real wheel tick wakes scroll listeners)
        except Exception:
            pass
        a = _ms_settle_scroll(b.get('height'), timeout=3.0)
        if (a.get('height') or 0) > (b.get('height') or 0) + 40:
            grew = True
            continue
        # Nothing new: one more short wait for a slow loader, then stop.
        _mst.sleep(1.0)
        a = _ms_scroll_state()
        if (a.get('height') or 0) <= (b.get('height') or 0) + 40:
            break
        grew = True
    rep = _ms_scroll_report(start, _ms_scroll_state(), lines)
    rep['rounds'] = rounds
    rep['loaded_more'] = grew
    return rep


def scroll_to(text, max_pages=8):
    """Bring the first element whose text contains `text` into view, scrolling
    further down (lazy content) when it is not on the page yet. Returns
    {found, text} with the surrounding lines."""
    want = _msj.dumps(str(text).lower())
    finder = f'''(() => {{ const w = {want};
      const it = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n; while ((n = it.nextNode())) {{
        if (!n.nodeValue.toLowerCase().includes(w)) continue;
        const el = n.parentElement; if (!el || !el.getClientRects().length) continue;
        el.scrollIntoView({{block: 'center', behavior: 'instant'}});
        const box = el.closest('li,tr,article,section,p,div') || el;
        return (box.innerText || el.innerText || '').trim().slice(0, 400) || true;
      }}
      return null; }})()'''
    for _ in range(max(1, int(max_pages)) + 1):
        try:
            got = js(finder)  # noqa: F821
        except Exception:
            got = None
        if got:
            _mst.sleep(0.4)
            return {'found': True, 'text': got if isinstance(got, str) else ''}
        r = scroll_down(1, read=False)
        if r.get('at_bottom') and not r.get('loaded_more'):
            break
    return {'found': False, 'text': f'{text!r} is not on this page (scrolled to the end)'}


def _ms_history(delta):
    h = cdp('Page.getNavigationHistory')  # noqa: F821
    i = h['currentIndex'] + delta
    if i < 0 or i >= len(h['entries']):
        return {'moved': False, 'url': h['entries'][h['currentIndex']]['url']}
    before = _ms_sig()
    cdp('Page.navigateToHistoryEntry', entryId=h['entries'][i]['id'])  # noqa: F821
    _ms_wait_change(before, 6.0)
    return {'moved': True, **{k: v for k, v in page_info().items() if k in ('url', 'title')}}  # noqa: F821


def back():
    """Browser Back button."""
    return _ms_history(-1)


def forward():
    return _ms_history(1)


def reload():
    cdp('Page.reload')  # noqa: F821
    _mst.sleep(0.5)
    wait_for_load(timeout=15)  # noqa: F821
    return page_info()  # noqa: F821


# ---- overlays -------------------------------------------------------------
_MS_CONSENT_RE = _ms_cfg.get('consentRe') or r'^\s*(accept( all)?( cookies)?|allow( all)?( cookies)?|agree( (and|&) (continue|close))?|i agree|i accept|got it|ok(ay)?|consent|yes,? i agree|alle akzeptieren|akzeptieren|tout accepter|accepter|aceptar( todo)?|accetta( tutto)?|aceitar)\s*[.!]?\s*$'
_MS_CONSENT_SEL = _ms_cfg.get('consentSelectors') or ['#onetrust-accept-btn-handler', '#didomi-notice-agree-button', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', '.fc-cta-consent', '[data-testid="uc-accept-all-button"]', '#truste-consent-button']
_MS_POPUP_JS = r'''
((reSrc, sels) => {
  const re = new RegExp(reSrc, 'i');
  const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'; };
  const out = r => { const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, text: (r.innerText || r.value || r.getAttribute('aria-label') || '').trim().slice(0, 40) }; };
  for (const s of sels) { try { const el = document.querySelector(s); if (el && vis(el)) return Object.assign(out(el), { via: s }); } catch (_) {} }
  const OVER = /cookie|consent|gdpr|privacy|cmp|banner|modal|overlay|popup|dialog|notice|newsletter|subscribe|interstitial/i;
  const inOverlay = el => { let n = el; for (let i = 0; i < 10 && n && n !== document.body; i++, n = n.parentElement) {
      const cs = getComputedStyle(n); if (cs.position === 'fixed' || cs.position === 'sticky') return true;
      if (n.getAttribute('role') === 'dialog' || n.getAttribute('aria-modal') === 'true') return true;
      if (OVER.test(n.id + ' ' + (typeof n.className === 'string' ? n.className : ''))) return true; }
    return window !== window.top; };
  const cands = Array.from(document.querySelectorAll('button,[role=button],a,input[type=submit],input[type=button]'));
  for (const el of cands) { const t = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim();
    if (t && t.length <= 40 && re.test(t) && vis(el) && inOverlay(el)) return Object.assign(out(el), { via: 'consent' }); }
  // A modal (newsletter / sign-up nag) with a close button.
  for (const d of document.querySelectorAll('[role=dialog],[aria-modal=true],.modal,.popup,[class*="overlay"]')) {
    if (!vis(d)) continue; const r = d.getBoundingClientRect(); if (r.width < innerWidth * 0.25 || r.height < 80) continue;
    const c = d.querySelector('[aria-label*="close" i],[title*="close" i],button.close,.close,[class*="close" i],[data-dismiss]');
    if (c && vis(c)) return Object.assign(out(c), { via: 'close' });
  }
  return null;
})
'''


def dismiss_popups(rounds=2):
    """Close cookie-consent banners and nag dialogs (accept / close button,
    including consent frames from other sites). Returns what was clicked."""
    done = []
    for _ in range(rounds):
        hit = None
        try:
            hit = js(f'({_MS_POPUP_JS})({_msj.dumps(_MS_CONSENT_RE)}, {_msj.dumps(_MS_CONSENT_SEL)})')  # noqa: F821
        except Exception:
            hit = None
        if not hit:
            hit = _ms_consent_iframe()
        if not hit:
            break
        before = _ms_sig()
        click_at_xy(hit['x'], hit['y'])
        done.append(hit.get('text') or hit.get('via'))
        _ms_wait_change(before, 1.5)
    return done


_MS_CMP_FRAME = _msre.compile(r'sourcepoint|privacy-mgmt|consensu|cookiebot|onetrust|cookielaw|trustarc|usercentrics|didomi|consent', _msre.I)


def _ms_consent_iframe():
    """A consent dialog inside a cross-origin iframe (Sourcepoint and co.)."""
    try:
        targets = cdp('Target.getTargets')['targetInfos']  # noqa: F821
    except Exception:
        return None
    for t in targets:
        if t.get('type') != 'iframe' or not _MS_CMP_FRAME.search(t.get('url', '')):
            continue
        try:
            inner = js(f'({_MS_POPUP_JS})({_msj.dumps(_MS_CONSENT_RE)}, [])', target_id=t['targetId'])  # noqa: F821
        except Exception:
            continue
        if not inner:
            continue
        host = _msre.sub(r'^https?://([^/]+).*$', r'\1', t.get('url', ''))
        off = js(f'''(() => {{ for (const f of document.querySelectorAll('iframe')) if ((f.src || '').includes({_msj.dumps(host)})) {{
            const r = f.getBoundingClientRect(); if (r.width > 20) return {{x: r.left, y: r.top}}; }} return null; }})()''')  # noqa: F821
        if off:
            return {'x': off['x'] + inner['x'], 'y': off['y'] + inner['y'], 'text': inner.get('text'), 'via': 'consent frame'}
    return None


# ---- human checks ---------------------------------------------------------
_MS_WALL_RE = _msre.compile(r'just a moment|checking (if the site connection is secure|your browser)|verify(ing)? you are (a )?human|are you a robot|i\'?m not a robot|press (&|and) hold|security check|attention required|unusual traffic|please verify|bot detection|human verification|one (more )?quick check|before you continue|checking your connection|verifying your connection|performing security verification|prove your humanity|this is taking longer than', _msre.I)
_MS_KINDS = [
    ('turnstile', _msre.compile(r'challenges\.cloudflare\.com', _msre.I)),
    ('recaptcha', _msre.compile(r'(google\.com|recaptcha\.net)/recaptcha/(api2|enterprise)/anchor', _msre.I)),
    ('recaptcha-images', _msre.compile(r'(google\.com|recaptcha\.net)/recaptcha/(api2|enterprise)/bframe', _msre.I)),
    ('hcaptcha', _msre.compile(r'hcaptcha\.com/.*(checkbox|frame=checkbox)', _msre.I)),
    ('hcaptcha-images', _msre.compile(r'hcaptcha\.com/.*(challenge|frame=challenge)', _msre.I)),
    # DataDome first looks at the browser by itself (/interstitial/, passes in a
    # few seconds) and shows its slider (/captcha/) only when that failed.
    ('interstitial', _msre.compile(r'captcha-delivery\.com/interstitial', _msre.I)),
    ('datadome', _msre.compile(r'captcha-delivery\.com', _msre.I)),
    ('arkose', _msre.compile(r'arkoselabs\.com|funcaptcha', _msre.I)),
    ('geetest', _msre.compile(r'geetest', _msre.I)),
]


_MS_VISIBLE_FN = '''function () { let n = this;
  for (let i = 0; i < 30 && n; i++) {
    if (n.nodeType === 1) { const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity || '1') < 0.05) return false; }
    n = n.parentNode || (n.host || null);
  } return true; }'''


def _ms_node_visible(backend_id):
    try:
        obj = cdp('DOM.resolveNode', backendNodeId=backend_id)['object']['objectId']  # noqa: F821
        r = cdp('Runtime.callFunctionOn', objectId=obj, functionDeclaration=_MS_VISIBLE_FN, returnByValue=True)  # noqa: F821
        return r.get('result', {}).get('value') is not False
    except Exception:
        return True


def _ms_frames():
    """Every <iframe> in the page incl. closed shadow roots (Turnstile hides
    in one): [{kind, src, box:{x,y,w,h}}] for the visible ones."""
    out = []
    try:
        root = cdp('DOM.getDocument', depth=-1, pierce=True)['root']  # noqa: F821
    except Exception:
        return out
    stack = [root]
    while stack:
        n = stack.pop()
        for k in ('children', 'shadowRoots'):
            stack.extend(n.get(k) or [])
        if n.get('contentDocument'):
            stack.append(n['contentDocument'])
        if n.get('nodeName') != 'IFRAME':
            continue
        a = n.get('attributes') or []
        src = next((a[i + 1] for i in range(0, len(a) - 1, 2) if a[i] == 'src'), '')
        kind = next((k for k, rx in _MS_KINDS if rx.search(src)), None)
        if not kind and n.get('contentDocument'):
            doc_url = n['contentDocument'].get('documentURL') or ''
            kind = next((k for k, rx in _MS_KINDS if rx.search(doc_url)), None)
            src = src or doc_url
        if not kind:
            continue
        try:
            q = cdp('DOM.getBoxModel', backendNodeId=n['backendNodeId'])['model']['border']  # noqa: F821
        except Exception:
            continue
        xs, ys = q[0::2], q[1::2]
        b = {'x': min(xs), 'y': min(ys), 'w': max(xs) - min(xs), 'h': max(ys) - min(ys)}
        if b['w'] < 20 or b['h'] < 20 or b['y'] + b['h'] < 0 or b['x'] + b['w'] < 0:
            continue  # reCAPTCHA parks its hidden picture frame at top:-9999
        if not _ms_node_visible(n['backendNodeId']):
            continue
        out.append({'kind': kind, 'src': src[:160], 'box': b, 'backendNodeId': n['backendNodeId']})
    return out


def obstacle():
    """What stands between the agent and the page, if anything:
    {kind: turnstile|recaptcha|recaptcha-images|hcaptcha|hcaptcha-images|press-hold|datadome|arkose|geetest|interstitial, ...}
    or None."""
    frames = _ms_frames()
    if frames:
        f = sorted(frames, key=lambda f: f['kind'].endswith('-images'), reverse=True)[0]
        return {'kind': f['kind'], 'box': f['box']}
    try:
        t = js('(document.title + "\\n" + (document.body ? document.body.innerText : "")).slice(0, 3000)') or ''  # noqa: F821
    except Exception:
        return None
    try:
        hold = js('''(() => { const e = document.querySelector('#px-captcha,[id^="px-captcha"]'); if (!e) return null;
            const r = e.getBoundingClientRect(); return r.width > 20 ? {x: r.left, y: r.top, w: r.width, h: r.height} : null; })()''')  # noqa: F821
    except Exception:
        hold = None
    if hold:
        return {'kind': 'press-hold', 'box': hold}
    if _MS_WALL_RE.search(t) and len(t) < 2500:
        return {'kind': 'interstitial', 'text': t[:160]}
    deny = _ms_denied(t)
    if deny:
        return deny
    return None


# A site that REFUSED this browser outright (an edge/WAF deny page, an IP or
# rate block). Nothing on such a page can be clicked or waited out, so it is
# reported at once (hard=True) instead of being treated as a human check.
_MS_DENY_RE = _msre.compile(
    r"access denied|you don'?t have permission to access|errors\.edgesuite\.net|reference #\d+\.[0-9a-f]+|"
    r"request (was )?blocked|you have been blocked|sorry, you have been blocked|error 10(0[56]|20)|"
    r"access to this page has been denied|automated (bot )?(activity|access|requests?)|"
    r"too many requests|rate limit(ed)?|your ip (address )?(has been|is) (blocked|banned)|403 forbidden|not authori[sz]ed to (access|view)",
    _msre.I)


def _ms_doc_status():
    try:
        return int(js('(() => { const n = performance.getEntriesByType("navigation")[0]; return n && n.responseStatus || 0; })()') or 0)  # noqa: F821
    except Exception:
        return 0


def _ms_denied(t=None):
    if t is None:
        try:
            t = js('(document.title + "\\n" + (document.body ? document.body.innerText : "")).slice(0, 3000)') or ''  # noqa: F821
        except Exception:
            return None
    status = _ms_doc_status()
    short = len(t) < 1500
    if short and status in (401, 403, 429, 503) and not _MS_DENY_RE.search(t):
        # A refusal number without refusal words is usually a check still
        # running (Yelp, Realtor and Yellow Pages load the page 5-12 s later).
        # open_url() waits for it and only then calls it a block.
        return {'kind': 'pending', 'status': status, 'text': _msre.sub(r'\s+', ' ', t)[:200]}
    if short and (_MS_DENY_RE.search(t) or status == 451):
        if status in (429,) or _msre.search(r'too many requests|rate limit', t, _msre.I):
            why = 'rate-limited'
        else:
            why = 'access denied'
        return {'kind': 'blocked', 'hard': True, 'status': status or None, 'why': why,
                'text': _msre.sub(r'\s+', ' ', t)[:200]}
    return None


def _ms_hold(b, seconds):
    x, y = b['x'] + b['w'] / 2, b['y'] + b['h'] / 2
    _ms_move(x, y)
    cdp('Input.dispatchMouseEvent', type='mousePressed', x=x, y=y, button='left', clickCount=1)  # noqa: F821
    end = _mst.time() + seconds
    while _mst.time() < end:
        _mst.sleep(0.4)
        try:
            cdp('Input.dispatchMouseEvent', type='mouseMoved', x=x + _msr.uniform(-1, 1), y=y + _msr.uniform(-1, 1), button='left', buttons=1)  # noqa: F821
        except Exception:
            break
    cdp('Input.dispatchMouseEvent', type='mouseReleased', x=x, y=y, button='left', clickCount=1)  # noqa: F821
    _ms_clicks.append([round(x, 1), round(y, 1)])


def solve_captcha(timeout=40):
    """Handle a human check the way a person would: wait out a Cloudflare
    "Just a moment" page, click a Turnstile / reCAPTCHA / hCaptcha "I am human"
    checkbox, or press and hold a press-and-hold button. Picture puzzles are
    NOT solved: they are reported so you can tell the user. Returns
    {found, kind, solved, detail, seconds}."""
    t0 = _mst.time()

    def res(found, kind, solved, detail):
        return {'found': found, 'kind': kind, 'solved': solved, 'detail': detail, 'seconds': round(_mst.time() - t0, 1)}

    ob = obstacle()
    if not ob:
        return res(False, None, True, 'no captcha or human check on this page')
    kind = ob['kind']
    if kind == 'blocked':
        return res(True, kind, False, _ms_block_advice(ob))
    tried = 0
    end = t0 + float(timeout)
    while _mst.time() < end:
        if kind == 'blocked':
            return res(True, kind, False, _ms_block_advice(ob))
        if kind in ('interstitial', 'pending'):
            # Cloudflare's JS often clears this alone; a Turnstile box may appear.
            _mst.sleep(1.5)
        elif kind in ('recaptcha-images', 'hcaptcha-images', 'arkose', 'geetest', 'datadome'):
            return res(True, kind, False, 'a picture/puzzle challenge is showing; it needs a person — tell the user the site asks for a CAPTCHA')
        elif kind == 'press-hold':
            if tried >= 2:
                return res(True, kind, False, 'press-and-hold check did not pass after 2 tries')
            _ms_hold(ob['box'], _msr.uniform(8, 11))
            tried += 1
            _mst.sleep(3)
        elif kind in ('turnstile', 'recaptcha', 'hcaptcha'):
            if tried >= 2:
                return res(True, kind, False, f'clicked the {kind} checkbox {tried} times; it did not pass (the site may not trust this browser)')
            b = ob['box']
            if kind == 'recaptcha':
                x, y = b['x'] + 27, b['y'] + min(b['h'] / 2, 39)
            else:
                x, y = b['x'] + min(32, b['w'] * 0.11), b['y'] + b['h'] / 2
            _mst.sleep(_msr.uniform(0.6, 1.4) if tried == 0 else _msr.uniform(2.5, 4))
            click_at_xy(x + _msr.uniform(-3, 3), y + _msr.uniform(-3, 3))
            tried += 1
            # A token or the page moving on means it passed.
            for _ in range(16):
                _mst.sleep(0.5)
                nb = obstacle()
                if not nb:
                    break
                if nb['kind'].endswith('-images'):
                    return res(True, nb['kind'], False, 'clicking the checkbox opened a picture challenge; it needs a person')
                if kind == 'recaptcha':
                    try:
                        ok = js('(() => { const t = document.querySelector("textarea[name=g-recaptcha-response],#g-recaptcha-response"); return !!(t && t.value); })()')  # noqa: F821
                    except Exception:
                        ok = False
                    if ok:
                        return res(True, kind, True, 'the reCAPTCHA checkbox passed; submit the form now if the page has one')
        nb = obstacle()
        if not nb:
            try:
                wait_for_load(timeout=10)  # noqa: F821
            except Exception:
                pass
            return res(True, kind, True, 'passed; the page moved on' if kind != 'interstitial' else 'the check cleared by itself')
        ob, kind = nb, nb['kind']
    return res(True, kind, False, f'still showing after {timeout}s')


def _ms_block_advice(ob):
    st = f" (HTTP {ob['status']})" if ob.get('status') else ''
    return (f"the site refused this browser: {ob.get('why', 'access denied')}{st}. This is a block, not a puzzle: "
            "reloading, waiting or clicking will not change it. Do not retry this site; use another site for the "
            "same information, or finish and tell the user the site blocked access.")


def _ms_lang():
    """The page language of a US browser, set on the tab itself: Reddit answers
    "Prove your humanity" to a browser that has none (start-up flags and the
    profile's language list do not count)."""
    try:
        cdp('Emulation.setUserAgentOverride', userAgent='', acceptLanguage='en-US')  # noqa: F821
    except Exception:
        pass


def open_url(url, handle_popups=True):
    """Go to a URL (in the current tab, or a new one when there is none), wait
    for it, close cookie banners and pass a simple human check. Returns
    {url, title, popups, obstacle, text} where text is the start of the page
    (call look() for the controls, read_page() for more text)."""
    try:
        tabs = list_tabs(include_chrome=False)  # noqa: F821
    except Exception:
        tabs = []
    cur = {}
    try:
        cur = page_info() if tabs else {}  # noqa: F821
    except Exception:
        cur = {}
    same = bool(cur.get('url')) and cur.get('url', '').rstrip('/') == str(url).rstrip('/')
    if not same:
        if not tabs:
            new_tab('about:blank')  # noqa: F821
        _ms_lang()
        goto_url(url)  # noqa: F821
        _mst.sleep(0.5)
        try:
            wait_for_load(timeout=20)  # noqa: F821
        except Exception:
            pass
        _mst.sleep(0.6)
    out = {'popups': [], 'obstacle': None}
    ob = obstacle()
    if ob and ob['kind'] == 'blocked':
        info = page_info()  # noqa: F821
        out.update({'url': info.get('url'), 'title': info.get('title'), 'blocked': True,
                    'obstacle': {'found': True, 'kind': 'blocked', 'solved': False, 'detail': _ms_block_advice(ob)},
                    'text': ob.get('text', '')})
        _ms_blocked_hosts.add(_ms_host(info.get('url') or url))
        return out
    if ob:
        out['obstacle'] = solve_captcha(timeout=15)
        after = obstacle()
        if after and after['kind'] == 'pending':
            after = {**after, 'kind': 'blocked', 'hard': True, 'why': 'rate-limited' if after.get('status') == 429 else 'access denied'}
        if after and after['kind'] == 'blocked':
            info = page_info()  # noqa: F821
            out.update({'url': info.get('url'), 'title': info.get('title'), 'blocked': True,
                        'obstacle': {'found': True, 'kind': 'blocked', 'solved': False, 'detail': _ms_block_advice(after)},
                        'text': after.get('text', '')})
            _ms_blocked_hosts.add(_ms_host(info.get('url') or url))
            return out
    if handle_popups:
        out['popups'] = dismiss_popups()
    info = page_info()  # noqa: F821
    out.update({'url': info.get('url'), 'title': info.get('title')})
    out['text'] = read_page(1500)
    return out


goto = open_url

_ms_blocked_hosts = globals().get('_ms_blocked_hosts') or set()


def _ms_host(u):
    m = _msre.match(r'^[a-z]+://([^/:?#]+)', str(u or ''), _msre.I)
    return (m.group(1).lower() if m else '').removeprefix('www.')


def links(query=None, limit=40):
    """Links on the page with ABSOLUTE urls, content links first:
    [{i, text, href}]. query filters by text or url. open_url(link['href'])
    goes there without hunting for the element."""
    js(_MS_LIB)  # noqa: F821
    got = js(f'''(() => {{
      const q = {_msj.dumps((query or '').lower())};
      const chrome = el => !!el.closest('nav,header,footer,aside,[role=navigation],[role=banner],[role=contentinfo]');
      const seen = new Set(), main = [], rest = [];
      for (const a of document.querySelectorAll('a[href]')) {{
        const href = a.href; if (!/^https?:/.test(href) || seen.has(href)) continue;
        const r = a.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
        const text = (a.innerText || a.getAttribute('aria-label') || a.title || (a.querySelector('img[alt]') || {{}}).alt || '').replace(/\\s+/g, ' ').trim().slice(0, 100);
        if (q && !(text.toLowerCase().includes(q) || href.toLowerCase().includes(q))) continue;
        seen.add(href); (chrome(a) ? rest : main).push({{ text, href: href.slice(0, 300) }});
      }}
      return main.concat(rest);
    }})()''') or []  # noqa: F821
    return [dict(i=i, **x) for i, x in enumerate(got[: int(limit)])]


def tables(max_rows=40):
    """The page's data tables (and key/value lists) as rows of cell text:
    [{caption, rows: [[...], ...]}]. Spec sheets, result grids, price lists."""
    return js(f'''(() => {{
      const out = [], cell = c => c.innerText.replace(/\\s+/g, ' ').trim().slice(0, 200);
      for (const t of document.querySelectorAll('table')) {{
        const rows = Array.from(t.rows).map(r => Array.from(r.cells).map(cell)).filter(r => r.some(Boolean));
        if (rows.length < 2 || (t.closest('nav,header,footer'))) continue;
        out.push({{ caption: (t.caption ? cell(t.caption) : (t.previousElementSibling ? cell(t.previousElementSibling).slice(0, 80) : '')), rows: rows.slice(0, {int(max_rows)}), totalRows: rows.length }});
        if (out.length >= 8) break;
      }}
      for (const d of document.querySelectorAll('dl')) {{
        const rows = []; let k = null;
        for (const c of d.children) {{ if (c.tagName === 'DT') k = cell(c); else if (c.tagName === 'DD') rows.push([k || '', cell(c)]); }}
        if (rows.length >= 2) out.push({{ caption: 'list', rows: rows.slice(0, {int(max_rows)}), totalRows: rows.length }});
        if (out.length >= 10) break;
      }}
      return out;
    }})()''') or []  # noqa: F821


_MS_NEXT_JS = r'''(() => {
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
  const rel = document.querySelector('a[rel~=next],link[rel~=next]');
  if (rel && rel.href) return { href: rel.href, text: 'rel=next' };
  const re = /^(next( page)?|next ?[›»>→]|[›»→]|older( posts| entries)?|more results|load more|show more|weiter|suivant|siguiente|avanti|próxima)$/i;
  const c = Array.from(document.querySelectorAll('a,button,[role=button],[role=link]')).filter(vis);
  for (const el of c) {
    const t = (el.innerText || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
    if (t && t.length <= 30 && re.test(t) && !el.disabled && el.getAttribute('aria-disabled') !== 'true') {
      if (el.tagName === 'A' && el.href && /^https?:/.test(el.href)) return { href: el.href, text: t };
      const r = el.getBoundingClientRect(); return { text: t };
    }
  }
  return null;
})()'''


def next_page():
    """Go to the next page of a list / search results (rel=next, a "Next" /
    "›" / "Load more" control). Returns {moved, url, title, new_text} or
    {moved: False} when there is no next page."""
    hit = js(_MS_NEXT_JS)  # noqa: F821
    if not hit:
        return {'moved': False, 'detail': 'no next-page link or button on this page'}
    lines = _ms_lines()
    if hit.get('href'):
        before = _ms_sig()
        goto_url(hit['href'])  # noqa: F821
        _ms_wait_change(before, 8.0)
        info = page_info()  # noqa: F821
        return {'moved': True, 'via': hit['text'], 'url': info.get('url'), 'title': info.get('title'), 'new_text': _ms_new_text(lines)}
    r = click(hit['text'])
    r['moved'] = bool(r.get('changed'))
    r['via'] = hit['text']
    return r


def search(query):
    """Use the site's own search box: finds it (type=search, name q/s/query/
    search, a "Search" placeholder or label), types query and submits.
    Returns {field, value, changed, url, new_text}."""
    js(_MS_LIB)  # noqa: F821
    sel = js('''(() => {
      const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
      const c = Array.from(document.querySelectorAll('input[type=search],input[name=q],input[name=s],input[name=query],input[name=search],input[name*=search i],input[placeholder*=search i],input[aria-label*=search i],[role=searchbox],input[type=text]'));
      const el = c.find(vis);
      if (!el) return null;
      if (!el.id) el.id = '__ms_search_' + Math.floor(Math.random() * 1e6);
      return '#' + CSS.escape(el.id);
    })()''')  # noqa: F821
    if not sel:
        raise LookupError('no search box on this page; look for a search link in links("search") or elements("search")')
    return fill(sel, query, submit=True)


_MS_ITEMS_JS = r"""(() => {
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 20 && r.height > 10; };
  const txt = el => (el.innerText || '').replace(/\s+/g, ' ').trim();
  const sig = el => el.tagName + '.' + Array.from(el.classList).filter(c => !/^(active|selected|odd|even|first|last|hover)$/i.test(c)).slice(0, 2).join('.');
  const chrome = el => !!el.closest('nav,header,footer,[role=navigation],[role=banner],[role=contentinfo],aside');
  let best = null;
  for (const parent of document.body.querySelectorAll('*')) {
    const kids = parent.children;
    if (kids.length < 3) continue;
    const groups = new Map();
    for (const k of kids) { const s = sig(k); if (!groups.has(s)) groups.set(s, []); groups.get(s).push(k); }
    for (const [s, els] of groups) {
      if (els.length < 3) continue;
      const shown = els.filter(vis);
      if (shown.length < 3) continue;
      const lens = shown.map(e => txt(e).length);
      const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
      if (avg < 12) continue;
      const rich = shown.filter(e => e.querySelector('img,h1,h2,h3,h4,h5,h6,[class*=price],[class*=title]')).length / shown.length;
      const linked = shown.filter(e => e.querySelector('a[href]') || e.matches('a[href]')).length / shown.length;
      let score = shown.length * Math.min(avg, 300) * (1 + rich) * (0.5 + linked);
      if (chrome(parent)) score *= 0.15;
      if (!best || score > best.score) best = { score, els: shown, sig: s };
    }
  }
  if (!best) return { count: 0, items: [] };
  const money = /(?:[$£€¥₹]\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:USD|EUR|GBP|CAD|AUD))/;
  const items = best.els.map((e, i) => {
    const links = e.matches('a[href]') ? [e] : Array.from(e.querySelectorAll('a[href]')).filter(x => !/^(javascript:|#)/i.test(x.getAttribute('href') || ''));
    const h = e.querySelector('h1,h2,h3,h4,h5,h6');
    const hl = h ? Array.from(h.querySelectorAll('a[href]')) : [];
    const ha = hl.length ? hl[hl.length - 1] : null;   // "owner / repo": the last link is the specific one
    // The item's main link: the one in its heading, else the one with the most text.
    // (A table row is named by its first column.)
    const row = e.tagName === 'TR';
    const a = ha || (row ? links.find(x => txt(x).length >= 2) : links.slice().sort((x, y) => txt(y).length - txt(x).length)[0]) || null;
    const img = e.querySelector('img[alt]');
    const at = a ? (a.getAttribute('title') || txt(a)) : '';
    const title = ((ha && ha.getAttribute('title')) || (h && txt(h)) || ((row ? at.length >= 2 : at.length >= 12 && at.length >= 0.3 * txt(e).length) ? at : '') || (img && img.alt.length >= 4 ? img.alt : '') || txt(e)).slice(0, 160);
    const t = txt(e);
    const m = t.match(money);
    return { i, title, href: a ? a.href : null, price: m ? m[0] : null, text: t.slice(0, 220) };
  });
  return { count: items.length, kind: best.sig.toLowerCase(), items };
})()"""


_MS_PAGED = {}   # url -> the multi-page items() result that visited it


def items(query=None, limit=60, pages=1):
    """The page's repeated items (search results, product cards, listings,
    feed entries) found automatically, no CSS selector needed:
    {count, kind, items: [{i, title, href, price, text}]}. query filters by
    title/text. Use this instead of guessing selectors for a list page.
    pages=N also follows the next-page link (or loads more of an infinite
    list) up to N pages and returns every item once, with `pages` read."""
    def grab():
        got = js(_MS_ITEMS_JS) or {}  # noqa: F821
        return got.get('items') or [], got.get('kind'), got.get('count', 0)
    multi = int(pages) > 1
    start_url = (page_info() or {}).get('url') if multi else None  # noqa: F821
    if multi and start_url in _MS_PAGED:
        # Same list collected already (a repeat call after the first one
        # walked the pages): answer from it instead of starting mid-list.
        res = dict(_MS_PAGED[start_url])
        if query:
            q = str(query).lower()
            res['items'] = [x for x in res['items'] if q in (x.get('title') or '').lower() or q in (x.get('text') or '').lower()]
        return res
    rows, kind, first_count = grab()
    visited = [start_url] if multi else []
    seen = set()
    allrows = []

    def add(batch):
        for x in batch:
            k = (x.get('href') or '') + '|' + (x.get('title') or x.get('text') or '')[:80]
            if k in seen:
                continue
            seen.add(k)
            allrows.append(x)
    add(rows)
    read = 1
    for _ in range(max(1, int(pages)) - 1):
        n = next_page()
        if not n.get('moved'):
            s = scroll_to_bottom(4)
            if not s.get('loaded_more'):
                break
        if n.get('url'):
            visited.append(n.get('url'))
        before = len(allrows)
        add(grab()[0])
        if len(allrows) == before:
            break
        read += 1
    if multi and start_url and (page_info() or {}).get('url') != start_url:  # noqa: F821
        # Back to where the list starts, so the page on screen and any
        # further call agree with what was collected.
        try:
            goto_url(start_url)  # noqa: F821
            wait_for_load(timeout=10)  # noqa: F821
        except Exception:
            pass
    out = allrows
    if query:
        q = str(query).lower()
        out = [x for x in out if q in (x.get('title') or '').lower() or q in (x.get('text') or '').lower()]
    for i, x in enumerate(out, 1):
        x['i'] = i
    res = {'count': len(allrows) if int(pages) > 1 else first_count, 'kind': kind, 'items': out[: int(limit) if int(pages) <= 1 else max(int(limit), 200)]}
    if multi:
        res['pages'] = read
        full = {**res, 'items': list(allrows)}
        for u in visited:
            if u:
                _MS_PAGED[u] = full
    return res


def look(max_controls=25, text_chars=1200):
    """One look at the page, as a person would take it in: URL, title, any
    human check or pop-up, the headings, the start of the text, the numbered
    controls (for click(i) / fill(i, ...)) and whether there is a next page.
    Returns a printable string; print(look())."""
    info = page_info()  # noqa: F821
    parts = [f"URL: {info.get('url')}", f"Title: {info.get('title')}"]
    ob = obstacle()
    if ob:
        parts.append(f"Human check on the page: {ob['kind']} (solve_captcha() handles a checkbox / wait page)")
    try:
        heads = js('''Array.from(document.querySelectorAll('h1,h2,h3')).filter(h => h.getBoundingClientRect().height > 2).map(h => h.tagName + ' ' + h.innerText.replace(/\\s+/g, ' ').trim().slice(0, 90)).filter(x => x.length > 3).slice(0, 14)''') or []  # noqa: F821
    except Exception:
        heads = []
    if heads:
        parts.append('Headings: ' + ' | '.join(heads))
    parts.append('Text:\n' + read_page(int(text_chars)))
    els = elements(limit=int(max_controls)) or []
    rows = []
    for e in els:
        bits = [str(e['i']), e['tag'] + (f"[{e['type']}]" if e.get('type') else ''), repr(e.get('text') or '')]
        if e.get('value'):
            bits.append(f"value={e['value']!r}")
        if e.get('options'):
            bits.append(f"options={e['options'][:8]}")
        if e.get('href'):
            bits.append(f"-> {e['href'][:70]}")
        for flag in ('checked', 'disabled', 'covered', 'offscreen'):
            if e.get(flag):
                bits.append(flag)
        rows.append('  ' + ' '.join(bits))
    parts.append(f'Controls ({len(els)} shown; elements(query) to filter):\n' + '\n'.join(rows))
    try:
        nx = js(_MS_NEXT_JS)  # noqa: F821
    except Exception:
        nx = None
    if nx:
        parts.append(f"Next page: yes ({nx.get('text')}) — next_page()")
    try:
        it = js(_MS_ITEMS_JS) or {}  # noqa: F821
    except Exception:
        it = {}
    if (it.get('count') or 0) >= 3:
        parts.append(f"Items on this page: {it['count']} (items() returns all of them with title, href, price, text; "
                     "use it, do not write CSS selectors):\n" + _ms_items_lines(it['items'], 10))
    return '\n'.join(parts)


def _ms_items_lines(rows, n):
    out = []
    for x in rows[:n]:
        bits = [f"  {x.get('i', 0) + 1}. {(x.get('title') or '')[:90]}"]
        if x.get('price'):
            bits.append(x['price'])
        if x.get('href'):
            bits.append(x['href'][:110])
        out.append(' — '.join(bits))
    if len(rows) > n:
        out.append(f'  … {len(rows) - n} more: items()')
    return '\n'.join(out)


def _ms_step_report(auto_captcha=True):
    """Called by the runner after every cell: page state, the clicks made in
    that cell, and an automatic pass at a simple human check."""
    clicks = list(_ms_clicks)
    del _ms_clicks[:]
    _ms_lang()   # a tab a click opened has not been told yet
    info = page_info()  # noqa: F821
    rep = {'info': info, 'clicks': clicks, 'captcha': None}
    if isinstance(info, dict) and info.get('dialog'):
        return rep
    try:
        ob = obstacle()
    except Exception:
        ob = None
    if ob and ob['kind'] == 'blocked':
        rep['obstacle'] = 'blocked'
        rep['blocked'] = {'host': _ms_host(info.get('url')), 'status': ob.get('status'), 'why': ob.get('why'), 'text': ob.get('text')}
        return rep
    if ob:
        rep['obstacle'] = ob['kind']
        seen = globals().setdefault('_ms_captcha_tries', {})
        key = (info.get('url') or '')[:200]
        blocking = ob['kind'] in ('interstitial', 'pending', 'turnstile', 'press-hold')
        if not blocking and ob['kind'] in ('recaptcha', 'hcaptcha'):
            try:   # a check that IS the page (Google's "unusual traffic" page), not one inside a form
                blocking = len(js('document.body ? document.body.innerText : ""') or '') < 1500  # noqa: F821
            except Exception:
                blocking = False
        if auto_captcha and blocking and seen.get(key, 0) < 1:
            seen[key] = seen.get(key, 0) + 1
            rep['captcha'] = solve_captcha(timeout=20)
            still = obstacle()
            if still and still['kind'] == 'pending':     # nothing came after the refusal number
                rep['obstacle'] = 'blocked'
                rep['blocked'] = {'host': _ms_host(info.get('url')), 'status': still.get('status'), 'why': 'access denied', 'text': still.get('text')}
            rep['info'] = page_info()  # noqa: F821
            rep['clicks'] += list(_ms_clicks)
            del _ms_clicks[:]
    return rep



# ---- steer hand-written selector queries to items() ------------------------
# When the model's OWN js() query (not a helper's) uses querySelector and finds
# nothing or throws, on a page where items() sees a list, the cell output says
# so and carries the items, so a wrong guess still delivers the data.
import sys as _mssys

try:
    _ms_raw_js
except NameError:
    _ms_raw_js = js  # noqa: F821  (browser-harness helper)

_MS_HELPER_FILE = 'browser_agent_helpers.py'


def _ms_items_hint():
    try:
        got = _ms_raw_js(_MS_ITEMS_JS) or {}
    except Exception:
        return ''
    rows = got.get('items') or []
    if len(rows) < 3:
        return ''
    return (f"[items() found {len(rows)} items on this page — use items() instead of writing selectors]\n"
            + _ms_items_lines(rows, 12))


def _ms_empty(v):
    return v is None or v == '' or v == 0 or v == '0' or (isinstance(v, (list, dict)) and not v)


def js(expression, target_id=None):
    try:
        caller = _mssys._getframe(1).f_code.co_filename
    except Exception:
        caller = ''
    expr = str(expression)
    if caller == _MS_HELPER_FILE or 'querySelector' not in expr or target_id is not None:
        return _ms_raw_js(expression, target_id)
    try:
        r = _ms_raw_js(expression, target_id)
    except Exception as e:
        hint = _ms_items_hint()
        if hint:
            raise RuntimeError(f"{e}\n{hint}") from None
        raise
    if _ms_empty(r):
        hint = _ms_items_hint()
        if hint:
            print(f"[your selector matched nothing]\n{hint}")
    return r


# ---- downloads ----------------------------------------------------------------
# browser-use sends every download of the Chrome it launched to
# workspace/downloads (saved as <guid>.crdownload, renamed to its real name when
# done by the REPL worker, which reads the download events from drain_events()).
# The runner hands each finished file to the chat. These helpers find the right
# download control (with the text around it, so "BIOS 2203" picks the right
# row) and click it like a person, so a JS-generated button works exactly as it
# does for a user: no need to dig a URL out of the page or network events.
import os as _msos

_MS_DL_DIR = '/tmp/bu-workspace/downloads'
_MS_FILE_EXT = r'zip|7z|rar|gz|tgz|bz2|xz|zst|tar|exe|msi|msix|msixbundle|appx|appxbundle|dmg|pkg|deb|rpm|apk|aab|ipa|iso|img|bin|cab|cap|rom|fw|efi|hex|pdf|docx?|xlsx?|pptx?|csv|epub|mp3|wav|flac|mp4|mkv|mov|avi|jar|war|whl|nupkg|vsix|crx|xpi|appimage|run|sh|ps1|bat|torrent|ova|vmdk|qcow2|vhdx?|tar\.gz|tar\.xz|tar\.bz2'
_MS_DL_JS = r'''((query, limit, fileExt, prefer) => {
  const EXT = new RegExp('\\.(' + fileExt + ')(?:$|[?#&;])', 'i');
  const URL_IN = new RegExp('(?:https?:\\/\\/|\\/)[^\\s\'"<>()]+?\\.(?:' + fileExt + ')(?:\\?[^\\s\'"<>()]*)?', 'i');
  const WORD = /(^|[^a-z])(download(s|en|ing)?|dl|herunterladen|t[ée]l[ée]charger|descargar|scarica|baixar|pobierz|скачать|下载|下載|ダウンロード|다운로드|get (the )?(file|installer|app|update)|save file)([^a-z]|$)/i;
  const NOT = /(download (center|centre|page|history|manager|our app|the app|area)|downloads? (page|center|centre|section|library|history|area)|how to download|terms|privacy|policy)/i;
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const abs = h => { try { return new URL(h, location.href).href; } catch (_) { return ''; } };
  const textOf = el => clean(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || (el.querySelector && el.querySelector('img[alt]') ? el.querySelector('img[alt]').alt : ''));
  const box = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3) return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) return null;
    return r;
  };
  const urlIn = el => {
    if (el.tagName === 'A' && el.href && EXT.test(el.href)) return el.href;
    for (const a of Array.from(el.attributes || [])) {
      if (!/^(href|src|value|onclick|ng-click|v-on:click|@click|formaction|data-[\w-]+)$/i.test(a.name)) continue;
      const m = String(a.value).match(URL_IN);
      if (m) return abs(m[0]);
    }
    return '';
  };
  const roots = [document];
  const all = [];
  const SEL = 'a[href],a[download],button,[role=button],[role=link],[role=menuitem],input[type=button],input[type=submit],[onclick],[data-href],[data-url],[data-link],[data-download],[data-file],[class*=download i],[id*=download i]';
  while (roots.length) {
    const r = roots.shift();
    r.querySelectorAll(SEL).forEach(el => all.push(el));
    r.querySelectorAll('*').forEach(el => { if (el.shadowRoot) roots.push(el.shadowRoot); });
  }
  // The control's own row/card: the largest ancestor that holds no other
  // download control (so "BIOS / Version 2203 / 8.5 MB" stays with its button).
  let others = null;
  const contextOf = (el, t) => {
    let n = el, best = '';
    for (let i = 0; i < 12 && n.parentElement; i++) {
      const p = n.parentElement;
      if (p === document.body || p === document.documentElement) break;
      if (others.some(o => o !== el && p.contains(o))) break;
      const s = clean(p.innerText);
      if (s.length > 900) break;
      n = p;
      if (s.length > t.length + 2) best = s;
    }
    if (!best) {   // every ancestor is shared: the nearest one with some text
      n = el;
      for (let i = 0; i < 8 && n.parentElement; i++) {
        n = n.parentElement;
        const s = clean(n.innerText);
        if (s.length > t.length + 20) { best = s; break; }
      }
    }
    return best.length > 420 ? best.slice(0, 420) + '…' : best;
  };
  // The system a build is for: from its file name/URL, else its own label,
  // else its row text when that names exactly one system.
  const OSRE = [
    ['windows', /(\bwin(dows)?\b|win(32|64)|\.exe\b|\.msix?\b|\.appx\b|\bwindows\s?(10|11))/i],
    ['macos', /(\bmac\s?os\b|\bmacos\b|\bos\s?x\b|\bosx\b|\bdarwin\b|apple silicon|\.dmg\b|\.pkg\b|\bmac\b)/i],
    ['linux', /(\blinux\b|\bubuntu\b|\bdebian\b|\bfedora\b|\.deb\b|\.rpm\b|\.appimage\b|\bflatpak\b|\bsnap\b)/i],
    ['android', /(\bandroid\b|\.apk\b|google play)/i],
    ['ios', /(\bios\b|\biphone\b|\bipad\b|app store)/i],
  ];
  const ARCHRE = [['arm64', /\b(arm64|aarch64|apple silicon|arm)\b/i], ['x64', /\b(x64|x86[-_]64|amd64|win64|64[- ]?bit|intel(64)?)\b/i], ['x86', /\b(x86|i[36]86|32[- ]?bit|win32)\b/i], ['universal', /\buniversal\b/i]];
  const systemsIn = s => OSRE.filter(([, re]) => re.test(s)).map(([k]) => k);
  const systemOf = (fileStr, label, ctx) => {
    let os = null;
    for (const src of [fileStr, label, ctx]) {
      const found = systemsIn(src || '');
      if (found.length === 1) { os = found[0]; break; }
      if (found.length > 1 && src !== ctx) { os = found[0]; break; }
    }
    let arch = null;
    for (const src of [fileStr, label]) {
      const found = ARCHRE.filter(([, re]) => re.test(src || '')).map(([k]) => k);
      if (!found.length) continue;
      // "for x86_64 and ARM64", "universal": one file for several CPUs
      arch = found.includes('universal') || (found.includes('arm64') && found.includes('x64')) ? 'universal' : found[0];
      break;
    }
    return { os, arch };
  };
  const seen = new Set();
  const out = [];
  for (const el of all) {
    if (seen.has(el)) continue;
    seen.add(el);
    const t = textOf(el).slice(0, 120);
    // a wrapper (a cell or box styled "download") carries the file link of the one link inside it
    let file = urlIn(el);
    if (!file && el.tagName !== 'A') {
      const inner = Array.from(el.querySelectorAll('a[href]')).filter(a => EXT.test(a.href));
      if (inner.length === 1) file = inner[0].href;
    }
    let score = 0;
    if (el.hasAttribute && el.hasAttribute('download')) score += 4;
    if (file) score += 4;
    if (t && t.length <= 70 && WORD.test(t)) score += 3;
    if (/download/i.test((el.className && el.className.baseVal != null ? el.className.baseVal : el.className) + ' ' + el.id)) score += 2;
    if (t && NOT.test(t)) score -= 4;
    if (score < 3) continue;
    const r = box(el);
    if (!r && !file) continue;   // a hidden control with no file behind it cannot be used
    out.push({ el, t, file, score, r });
  }
  // A wrapper and the control inside it both scored: keep the inner one.
  const kept = out.filter(o => !out.some(x => x !== o && o.el.contains(x.el) && x.r));
  others = kept.map(o => o.el);
  const words = clean(query).toLowerCase().split(' ').filter(Boolean);
  const res = kept.map((o, k) => {
    o.el.setAttribute('data-ms-dl', String(k));
    const ctx = contextOf(o.el, o.t);
    const hay = (o.t + ' ' + ctx + ' ' + o.file).toLowerCase();
    const own = (o.t + ' ' + o.file).toLowerCase();
    const hits = words.filter(w => hay.includes(w)).length;
    const ownHits = words.filter(w => own.includes(w)).length;
    const exact = !!words.length && clean(o.t).toLowerCase() === words.join(' ');
    const vw = innerWidth, vh = innerHeight;
    const name = o.el.getAttribute('download') || (o.file ? decodeURIComponent((o.file.split(/[?#]/)[0].split('/').pop()) || '') : '');
    const sys = systemOf(name + ' ' + o.file, o.t, ctx);
    return {
      i: k, text: o.t || '(no label)', context: ctx, href: o.file || undefined, file: name || undefined,
      hidden: !o.r || undefined, x: o.r ? Math.round(o.r.left + o.r.width / 2) : undefined, y: o.r ? Math.round(o.r.top + o.r.height / 2) : undefined,
      offscreen: o.r && (o.r.bottom < 0 || o.r.top > vh || o.r.right < 0 || o.r.left > vw) || undefined,
      os: sys.os || undefined, arch: sys.arch || undefined,
      score: o.score, hits, ownHits, exact,
    };
  });
  let list = res;
  const pref = prefer || {};
  if (pref.os) {
    // the user's system and CPU first; a build that does not say its CPU is a
    // gamble (often the 32-bit default) and ranks below a confirmed match.
    const rank = r => {
      if (r.os && r.os !== pref.os) return 6;
      if (!r.os) return 4;
      if (pref.arch) return r.arch === pref.arch ? 0 : r.arch === 'universal' ? 1 : !r.arch ? 2 : 5;
      return r.arch === 'universal' ? 0 : !r.arch ? 1 : r.arch === 'arm64' || r.arch === 'x64' ? 2 : 3;   // CPU unknown (a Mac): Universal first
    };
    list = list.map((r, k) => [r, k]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]);
    list.forEach(r => { if (r.os) r.match = r.os === pref.os && (r.arch === pref.arch || r.arch === 'universal' || (!pref.arch && !r.arch)) ? true : (r.os === pref.os && !r.arch ? undefined : false); });
  }
  if (words.length) {
    const best = Math.max(0, ...list.map(r => r.hits));
    // the control's own label beats the row text around it (every option in
    // one menu shares the menu's text)
    list = best ? list.filter(r => r.hits === best).map((r, k) => [r, k])
      .sort((a, b) => (b[0].exact - a[0].exact) || (b[0].ownHits - a[0].ownHits) || a[1] - b[1]).map(x => x[0]) : [];
  }
  // every control in preference order, for download()'s wrong-build correction
  const pool = (pref.os ? res.slice().sort((a, b) => (b.match === true) - (a.match === true)) : res)
    .filter(r => r.href).slice(0, 60).map(r => ({ i: r.i, text: r.text, href: r.href, file: r.file, os: r.os, arch: r.arch, match: r.match }));
  return { count: list.length, total: res.length, matched: words.length ? list.length : undefined, items: list.slice(0, limit), pool };
})'''

_ms_dls = []
_ms_dl_pool = []
_MS_CORRECTING = False
_MS_DL_EVENTS = ('Browser.downloadWillBegin', 'Page.downloadWillBegin')
_MS_DL_PROGRESS = ('Browser.downloadProgress', 'Page.downloadProgress')
_MS_FILE_MIME = _msre.compile(r'^application/(zip|x-zip|octet-stream|x-7z|x-rar|vnd\.rar|x-msdownload|x-msi|x-ms-installer|x-apple-diskimage|x-iso9660|gzip|x-gzip|x-tar|x-xz|x-bzip2|pdf|vnd\.(ms|openxmlformats|android)|java-archive|x-debian|x-rpm|x-executable|x-sh)', _msre.I)


def downloads(query=None, limit=30):
    """Download buttons and file links on this page, numbered, each with the
    text around it (its row/card), so you can tell which version/file it is:
    {count, items:[{i, text, context, href?, file?, os?, arch?, match?, hidden?, offscreen?}]}.
    os/arch = the system a build is for; when the user's system is known,
    builds for it come first (match=True) and `preferred` names it.
    query keeps the ones whose text/context mention every word, e.g.
    downloads("BIOS 2203"). Then download(i) or download("BIOS 2203")."""
    global _ms_dls
    pref = _ms_cfg.get('preferPlatform') or {}
    got = _ms_raw_js(f'({_MS_DL_JS})({_msj.dumps(query or "")}, {int(limit)}, {_msj.dumps(_MS_FILE_EXT)}, {_msj.dumps(pref)})') or {}
    if pref.get('os'):
        got['preferred'] = (pref['os'] + (' ' + pref['arch'] if pref.get('arch') else '')) + ' (the user\'s system; matching builds are listed first)'
        if got.get('items') and not any(x.get('match') for x in got['items']) and any(x.get('os') for x in got['items']):
            got['hint'] = (f"No {pref['os']} build is listed on this view; the page probably shows the builds for this browser's system (Linux). "
                           f"Look for a {pref['os']} tab/option/\"other systems\" link, click it, then call downloads() again.")
    _ms_dls = got.get('items') or []
    globals()['_ms_dl_pool'] = got.pop('pool', None) or []
    for x in _ms_dls:
        for k in ('score', 'hits', 'ownHits', 'exact'):
            x.pop(k, None)
    if not got.get('total'):
        got['hint'] = ('No download controls are visible. The files may sit behind a tab, a version/OS selector or a '
                       '"Show all"/"See more" button: print(look()), click it, then call downloads() again.')
    elif query and not _ms_dls:
        got['hint'] = f'None of the {got["total"]} download controls mention all of {query!r}; call downloads() to see them all.'
    return got


def _ms_dl_files():
    try:
        return {n: _msos.path.getsize(_msos.path.join(_MS_DL_DIR, n)) for n in _msos.listdir(_MS_DL_DIR) if not n.startswith('.')}
    except Exception:
        return {}


_MS_DL_LOG = '/tmp/bu-workspace/.browser-use/downloads.jsonl'


def _ms_dl_log_len():
    try:
        with open(_MS_DL_LOG, encoding='utf-8') as f:
            return sum(1 for _ in f)
    except Exception:
        return 0


def _ms_dl_log_since(n):
    """Download starts the REPL worker logged after line n: [{name, url, guid}].
    The worker reads the browser's download events on its own thread, so a
    helper draining events can miss them; this log and the files are the truth."""
    out = []
    try:
        with open(_MS_DL_LOG, encoding='utf-8') as f:
            for i, line in enumerate(f):
                if i < n:
                    continue
                try:
                    r = _msj.loads(line)
                except Exception:
                    continue
                if r.get('guid') and (r.get('url') or r.get('name')):
                    out.append(r)
    except Exception:
        pass
    return out


def _ms_finished(before):
    now = _ms_dl_files()
    return [n for n in now if n not in before and not n.endswith('.crdownload')
            and not _msre.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', n)]


_MS_SAVE_JS = r"""(async (maxBytes) => {
  const ct = (document.contentType || '').toLowerCase();
  if (!ct || /html/.test(ct)) return null;
  let r;
  try { r = await fetch(location.href, { credentials: 'include' }); } catch (e) { r = null; }
  if (!r || !r.ok) {
    // a sandboxing CSP (raw file hosts) blocks fetch: a text file is on screen as text
    if (/^text\/|json|csv|xml/.test(ct) && document.body) return { text: document.body.innerText, type: ct, name: '' };
    return null;
  }
  const b = new Uint8Array(await r.arrayBuffer());
  if (b.length > maxBytes) return { tooBig: b.length };
  let s = '';
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
  const cd = r.headers.get('content-disposition') || '';
  const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i);
  return { b64: btoa(s), type: ct, name: m ? decodeURIComponent(m[1]) : '' };
})"""


def _ms_save_displayed(before):
    """The click opened a file the browser SHOWS instead of saving (a PDF in
    its viewer, a text/JSON/CSV file): save that file itself."""
    import base64 as _b64
    try:
        url = page_info().get('url') or ''  # noqa: F821
        got = _ms_raw_js(f'({_MS_SAVE_JS})({40 * 1024 * 1024})')
    except Exception:
        return None
    if not isinstance(got, dict) or not (got.get('b64') or got.get('text')):
        return None
    name = got.get('name') or url.split('?')[0].split('#')[0].rstrip('/').split('/')[-1] or 'download'
    if '.' not in name:
        name += {'application/pdf': '.pdf', 'text/plain': '.txt', 'application/json': '.json', 'text/csv': '.csv'}.get(got.get('type', '').split(';')[0].strip(), '')
    name = _msre.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', name)[:180]
    base, n = name, 1
    while _msos.path.exists(_msos.path.join(_MS_DL_DIR, name)):
        stem, dot, ext = base.rpartition('.')
        name = f'{stem} ({n}).{ext}' if dot else f'{base} ({n})'
        n += 1
    data = _b64.b64decode(got['b64']) if got.get('b64') else str(got.get('text') or '').encode('utf-8')
    tmp = _msos.path.join(_MS_DL_DIR, name + '.crdownload')
    with open(tmp, 'wb') as f:
        f.write(data)
    _msos.replace(tmp, _msos.path.join(_MS_DL_DIR, name))
    return {'downloaded': True, 'file': name, 'size': len(data), 'url': url, 'shown_in_browser': True,
            'note': 'The browser displayed the file instead of saving it; it was saved from the page and is delivered to the user automatically. FINISH NOW with the file name and page URL.'}


_MS_OS_RE = [('windows', _msre.compile(r'(\bwin(dows)?\b|win(32|64)|\.exe$|\.msix?$|\.appx$)', _msre.I)),
              ('macos', _msre.compile(r'(\bmac\s?os\b|\bmacos(x)?\b|\bosx\b|\bdarwin\b|\.dmg$|\.pkg$)', _msre.I)),
              ('linux', _msre.compile(r'(\blinux\b|\.deb$|\.rpm$|\.appimage$|\.flatpak(ref)?$|\.snap$)', _msre.I)),
              ('android', _msre.compile(r'\.apk$|\bandroid\b', _msre.I))]
_MS_ARCH_RE = [('universal', _msre.compile(r'universal', _msre.I)),
               ('arm64', _msre.compile(r'(arm64|aarch64|\barm\b)', _msre.I)),
               ('x64', _msre.compile(r'(x64|x86[-_ ]?64|amd64|win64|64[-_ ]?bit|intel64)', _msre.I)),
               ('x86', _msre.compile(r'(\bx86\b|i[36]86|32[-_ ]?bit|win32)', _msre.I))]


def _ms_sys_of(name):
    """(os, arch) a downloaded file's name says it is for; None where it says nothing."""
    n = str(name or '').replace('_', ' ')
    oses = [k for k, r in _MS_OS_RE if r.search(n)]
    arch = next((k for k, r in _MS_ARCH_RE if r.search(n)), None)
    if 'x64' in [k for k, r in _MS_ARCH_RE if r.search(n)] and arch == 'arm64' and 'universal' not in n.lower():
        arch = 'universal'
    return (oses[0] if len(oses) == 1 else None), arch


def _ms_wrong_build(name, pref):
    fos, farch = _ms_sys_of(name)
    if not pref or not pref.get('os'):
        return None
    if fos and fos != pref['os']:
        return f'a {fos} build'
    if pref.get('arch') and farch and farch not in (pref['arch'], 'universal'):
        return f'the {farch} build'
    return None


def download(target=None, timeout=90):
    """Download a file the way a person does: clicks the download button (or
    opens the file link) in this browser and waits for the file to arrive.
    target = a number from downloads(), words that pick one control
    (download("BIOS 2203")), a direct file URL, or None for the first one.
    Works with buttons that build their link in JavaScript: just click them.
    The finished file is handed to the user automatically.
    Returns {downloaded, file, size, url} or {downloaded: False, why, ...}."""
    global _ms_dls
    pick = None
    if isinstance(target, str) and _msre.match(r'^https?://', target.strip()):
        pick = {'href': target.strip(), 'text': target.strip(), 'hidden': True}
    else:
        if isinstance(target, int) and _ms_dls:
            pick = next((x for x in _ms_dls if x.get('i') == target), None)
        if pick is None:
            got = downloads(target if isinstance(target, str) else None)
            items = got.get('items') or []
            if isinstance(target, int):
                pick = next((x for x in items if x.get('i') == target), None)
            elif isinstance(target, str) and items:
                # the best-ranked match; a hidden one is fine when it carries its file link
                pick = next((x for x in items if not x.get('hidden') or x.get('href')), None)
            else:
                pick = next((x for x in items if not x.get('hidden')), None) or (items[0] if items else None)
            if pick is None:
                return {'downloaded': False, 'why': 'no matching download control on this page', 'hint': got.get('hint'),
                        'controls': [{'i': x['i'], 'text': x['text'], 'context': x.get('context', '')[:120]} for x in items[:10]]}
    candidates = list(_ms_dls or [])
    pool = list(globals().get('_ms_dl_pool') or [])
    try:
        _msos.makedirs(_MS_DL_DIR, exist_ok=True)
    except Exception:
        pass
    before = _ms_dl_files()
    if pick.get('file') and pick['file'] in before:
        return {'downloaded': True, 'file': pick['file'], 'size': before[pick['file']], 'url': pick.get('href'), 'already': True,
                'note': 'This file was already downloaded in this run; it is delivered to the user automatically.'}
    log_n = _ms_dl_log_len()
    try:
        drain_events()  # noqa: F821  (the REPL worker sees these too: it names the finished file)
    except Exception:
        pass
    sig = _ms_sig()
    lines = _ms_lines()
    how = 'click'
    if not pick.get('hidden') and pick.get('i') is not None:
        try:
            click(f'css:[data-ms-dl="{pick["i"]}"]', wait=False)
        except Exception as e:
            if not pick.get('href'):
                return {'downloaded': False, 'why': f'could not click {pick.get("text")!r}: {e}'}
            how = 'link'
    else:
        how = 'link'
    if how == 'link':
        cdp('Page.navigate', url=pick['href'])  # noqa: F821  (a file response downloads; the page stays)

    started = {}
    progress = {}
    seen_url = None
    t0 = _mst.time()
    tried_link = how == 'link'
    js_clicked = False
    deadline = t0 + max(5, min(float(timeout), 240))
    while _mst.time() < deadline:
        _mst.sleep(0.5)
        try:
            evs = drain_events()  # noqa: F821
        except Exception:
            evs = []
        for e in evs:
            m, p = e.get('method', ''), e.get('params') or {}
            if m in _MS_DL_EVENTS:
                started = {'url': p.get('url'), 'name': p.get('suggestedFilename'), 'guid': p.get('guid')}
            elif m in _MS_DL_PROGRESS:
                progress = {'state': p.get('state'), 'received': p.get('receivedBytes'), 'total': p.get('totalBytes')}
                if p.get('state') == 'canceled':
                    return {'downloaded': False, 'why': 'the browser canceled the download', 'url': started.get('url')}
            elif m == 'Network.responseReceived':
                r = p.get('response') or {}
                h = {str(k).lower(): str(v) for k, v in (r.get('headers') or {}).items()}
                if 'attachment' in h.get('content-disposition', '').lower() or _MS_FILE_MIME.match(r.get('mimeType') or ''):
                    seen_url = r.get('url') or seen_url
        if not started:
            logged = _ms_dl_log_since(log_n)
            if logged:
                started = {'url': logged[-1].get('url'), 'name': logged[-1].get('name'), 'guid': logged[-1].get('guid')}
            elif any(n.endswith('.crdownload') and n not in before for n in _ms_dl_files()):
                started = {'url': seen_url or pick.get('href'), 'name': pick.get('file')}
        done = _ms_finished(before)
        if done:
            n = done[0]
            if len(done) == 1 and started.get('name') and started['name'] != n:
                n2 = next((x for x in done if x == started['name']), None)
                n = n2 or n
            # A build for another system/CPU than the user's (a site's default
            # button is often the 32-bit or the detected-OS build): get the
            # matching one from the same list and drop this file before it is
            # handed to the user.
            pref = _ms_cfg.get('preferPlatform') or {}
            wrong = _ms_wrong_build(n, pref) if not _MS_CORRECTING else None
            if wrong:
                ext = n.rsplit('.', 1)[-1].lower() if '.' in n else ''
                fits = [x for x in (candidates + pool) if x.get('match') and x.get('href') and x.get('href') != pick.get('href')
                        and not _ms_wrong_build(x.get('file') or x.get('href'), pref)]
                # the same kind of file as the one replaced (an installer for an installer)
                better = next((x for x in fits if ext and str(x.get('file') or x.get('href') or '').lower().split('?')[0].endswith('.' + ext)), None) \
                    or (fits[0] if fits else None)
                if better:
                    try:
                        _msos.remove(_msos.path.join(_MS_DL_DIR, n))
                    except Exception:
                        pass
                    globals()['_MS_CORRECTING'] = True
                    try:
                        r2 = download(better['href'], timeout=timeout)
                    finally:
                        globals()['_MS_CORRECTING'] = False
                    if r2.get('downloaded'):
                        r2['replaced'] = n
                        r2['note'] = (f'The clicked control gave {wrong} ({n}), not the user\'s system; downloaded "{better.get("text")}" '
                                      f'({r2.get("file")}) instead and discarded the other file. ' + r2.get('note', ''))
                        return r2
                return {'downloaded': True, 'file': n, 'size': _ms_dl_files().get(n), 'wrong_build': wrong,
                        'url': started.get('url') or seen_url or pick.get('href'),
                        'note': (f'This is {wrong}, not the user\'s system ({pref.get("os")} {pref.get("arch") or ""}). '
                                 'Find the matching build (downloads() lists it first, maybe behind an OS tab or a menu) and download it; '
                                 'if the site has none, finish and say so.')}
            return {'downloaded': True, 'file': n, 'size': _ms_dl_files().get(n),
                    'url': started.get('url') or seen_url or pick.get('href'),
                    'note': 'Saved; it is delivered to the user automatically. FINISH NOW with the file name, version and page URL: do not verify, hash, unpack or download it again (the user gets the original file).'}
        if not started and _mst.time() - t0 > 3:
            shown = _ms_save_displayed(before)
            if shown:
                return shown
        if not started and not js_clicked and how == 'click' and _mst.time() - t0 > 5 and _ms_sig() == sig:
            # Nothing happened (the click hit an overlay or the button moved):
            # let the page's own click handler run once.
            js_clicked = True
            try:
                _ms_raw_js(f'(()=>{{const e=document.querySelector(\'[data-ms-dl="{pick["i"]}"]\'); if(!e) return false; e.scrollIntoView({{block:"center",behavior:"instant"}}); e.click(); return true}})()')
            except Exception:
                pass
            t0 = _mst.time() - 4   # a few more seconds for it to start
        if not started and _mst.time() - t0 > 10:
            # The click opened something instead of a file (a mirror list, a
            # licence prompt, a new page): try the file link it carried once.
            if seen_url and not tried_link:
                tried_link = True
                cdp('Page.navigate', url=seen_url)  # noqa: F821
                t0 = _mst.time()
                continue
            if pick.get('href') and not tried_link:
                tried_link = True
                cdp('Page.navigate', url=pick['href'])  # noqa: F821
                t0 = _mst.time()
                continue
            changed = _ms_sig() != sig
            out = {'downloaded': False, 'started': False, 'clicked': pick.get('text'),
                   'why': 'no download started' + (' - the click changed the page' if changed else '')}
            try:
                out['url'] = page_info().get('url')  # noqa: F821
            except Exception:
                pass
            nt = _ms_new_text(lines, 800)
            if nt:
                out['new_text'] = nt
            out['hint'] = ('If a dialog/agreement/mirror list opened, accept it or pick the server, then call download() '
                           'again (downloads() lists the new buttons). If nothing changed, print(look()) to find the real control.')
            return out
    part = next((n for n in _ms_dl_files() if n.endswith('.crdownload') and n not in before), None)
    if part and not progress:
        progress = {'state': 'inProgress', 'received': _ms_dl_files().get(part)}
    return {'downloaded': False, 'started': bool(started), 'still_downloading': bool(started),
            'file': started.get('name'), 'url': started.get('url') or seen_url, 'progress': progress,
            'note': ('The download is still running; it is handed to the user when it finishes. Finish your answer now.'
                     if started else 'No download started within the time limit.')}
