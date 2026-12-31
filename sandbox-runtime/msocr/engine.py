import os
import re
import time

VERSION = '1.0'

# Decoded pixels kept in memory. A 12 MP phone photo is fine; a 200 MP scan is
# shrunk while it is opened.
MAX_PIXELS = 40_000_000
# PP-OCR works on a picture whose long edge is at most this (its own limit is
# 2000; lines are cut out of that picture, 48 px high, for reading).
PP_LONG_EDGE = 2000
# Small pictures (screenshots, cropped labels) are enlarged to this first.
PP_MIN_LONG_EDGE = 1280
TESS_TARGET = 1800
TESS_MAX_EDGE = 3200

GOOD = 0.86          # mean line confidence of a reading that needs no second try
WEAK_LINE = 0.80     # a line below this is listed as uncertain

# Tesseract codes (and common names) the PP-OCRv6 model reads.
PP_LANGS = {
    'eng', 'en', 'deu', 'de', 'ger', 'fra', 'fr', 'fre', 'spa', 'es', 'ita', 'it', 'por', 'pt',
    'nld', 'nl', 'dut', 'swe', 'sv', 'dan', 'da', 'nor', 'no', 'fin', 'fi', 'pol', 'pl', 'ces',
    'cs', 'slk', 'sk', 'slv', 'sl', 'hrv', 'hr', 'hun', 'hu', 'ron', 'ro', 'tur', 'tr', 'vie',
    'vi', 'ind', 'id', 'msa', 'ms', 'cat', 'ca', 'eus', 'eu', 'glg', 'gl', 'est', 'et', 'lav',
    'lv', 'lit', 'lt', 'isl', 'is', 'gle', 'ga', 'cym', 'cy', 'afr', 'af', 'sqi', 'sq', 'lat',
    'la', 'swa', 'sw', 'tgl', 'tl', 'mlt', 'mt', 'ltz', 'lb', 'oci', 'oc', 'bos', 'bs', 'aze',
    'az', 'uzb', 'uz', 'chi_sim', 'chi_tra', 'zho', 'zh', 'ch', 'jpn', 'ja', 'japan', 'osd',
}

_pp_engine = None
_pp_error = None


def _threads():
    try:
        n = len(os.sched_getaffinity(0))
    except Exception:
        n = os.cpu_count() or 2
    try:
        quota = open('/sys/fs/cgroup/cpu.max').read().split()
        if quota[0] != 'max':
            n = min(n, max(1, round(int(quota[0]) / int(quota[1]))))
    except Exception:
        pass
    return max(1, min(4, n))


def _pp():
    """The PP-OCR engine, made once per process. None when it is not installed."""
    global _pp_engine, _pp_error
    if _pp_engine is not None or _pp_error is not None:
        return _pp_engine
    try:
        from rapidocr import RapidOCR
        n = _threads()
        _pp_engine = RapidOCR(params={
            'Global.log_level': 'critical',
            'Global.text_score': 0.3,
            'Global.max_side_len': PP_LONG_EDGE,
            'EngineConfig.onnxruntime.intra_op_num_threads': n,
            'EngineConfig.onnxruntime.inter_op_num_threads': 1,
        })
    except Exception as e:  # not installed, or a model file is missing
        _pp_error = str(e) or e.__class__.__name__
    return _pp_engine


def load(path):
    """Open a picture upright (camera rotation applied), in RGB, on white."""
    from PIL import Image, ImageOps
    Image.MAX_IMAGE_PIXELS = 400_000_000
    img = Image.open(path)
    try:
        if getattr(img, 'n_frames', 1) > 1:
            img.seek(0)
    except Exception:
        pass
    w, h = img.size
    if w * h > MAX_PIXELS:
        f = (MAX_PIXELS / float(w * h)) ** 0.5
        try:
            img.draft('RGB', (int(w * f), int(h * f)))   # JPEG: decode smaller
        except Exception:
            pass
        img.thumbnail((int(w * f), int(h * f)))
    try:
        img = ImageOps.exif_transpose(img)
    except Exception:
        pass
    if img.mode in ('RGBA', 'LA', 'P'):
        rgba = img.convert('RGBA')
        bg = Image.new('RGB', rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[-1])
        img = bg
    elif img.mode != 'RGB':
        img = img.convert('RGB')
    return img


def _fit(img, long_edge, min_long_edge=0):
    from PIL import Image
    w, h = img.size
    longest = max(w, h)
    if longest > long_edge:
        f = long_edge / float(longest)
        return img.resize((max(1, int(w * f)), max(1, int(h * f))), Image.LANCZOS)
    if min_long_edge and longest < min_long_edge:
        f = min(4.0, min_long_edge / float(longest))
        return img.resize((max(1, int(w * f)), max(1, int(h * f))), Image.BICUBIC)
    return img


# ---------------------------------------------------------------- layout ---

def _lines_from(result):
    out = []
    boxes = getattr(result, 'boxes', None)
    txts = getattr(result, 'txts', None)
    scores = getattr(result, 'scores', None)
    if boxes is None or txts is None:
        return out
    for box, text, score in zip(boxes, txts, scores):
        text = (text or '').strip()
        if not text:
            continue
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        # Height of the line itself: a slanted line's upright extent is much
        # taller than its writing.
        try:
            hl = ((xs[3] - xs[0]) ** 2 + (ys[3] - ys[0]) ** 2) ** 0.5
            hr = ((xs[2] - xs[1]) ** 2 + (ys[2] - ys[1]) ** 2) ** 0.5
            h = (hl + hr) / 2.0
        except Exception:
            h = max(ys) - min(ys)
        out.append({'text': text, 'conf': float(score), 'x0': min(xs), 'x1': max(xs),
                    'y0': min(ys), 'y1': max(ys), 'h': h or (max(ys) - min(ys))})
    return out


def _h(l):
    return l.get('h') or (l['y1'] - l['y0'])


def _median(values):
    v = sorted(values)
    return v[len(v) // 2] if v else 0.0


def _split_columns(lines, width):
    """Two side-by-side columns of prose are read one after the other. Returns
    a list of line groups; one group when the page is not clearly in columns."""
    if len(lines) < 12 or not width:
        return [lines]
    best = None
    for i in range(30, 71, 2):
        x = width * i / 100.0
        crossing = [l for l in lines if l['x0'] < x - 2 and l['x1'] > x + 2]
        left = [l for l in lines if l['x1'] <= x + 2]
        right = [l for l in lines if l['x0'] >= x - 2]
        if len(left) < 5 or len(right) < 5:
            continue
        if len(crossing) > max(2, len(lines) * 0.12):
            continue
        score = min(len(left), len(right)) - 3 * len(crossing)
        if best is None or score > best[0]:
            best = (score, x, crossing, left, right)
    if not best:
        return [lines]
    _, x, crossing, left, right = best
    # The columns must overlap in height (a heading above a table does not make columns).
    top = max(min(l['y0'] for l in left), min(l['y0'] for l in right))
    bottom = min(max(l['y1'] for l in left), max(l['y1'] for l in right))
    span = max(l['y1'] for l in lines) - min(l['y0'] for l in lines)
    if span <= 0 or (bottom - top) < span * 0.45:
        return [lines]
    # Short cells side by side are a table or a form, read row by row.
    h = _median([_h(l) for l in lines]) or 1.0
    avg_len = lambda ls: sum(len(l['text']) for l in ls) / float(len(ls))
    if avg_len(left) < 18 or avg_len(right) < 18:
        return [lines]
    first_col_top = min(min(l['y0'] for l in left), min(l['y0'] for l in right))
    above = [l for l in crossing if l['y1'] <= first_col_top + h]
    below = [l for l in crossing if l not in above]
    return [g for g in (above, left, right, below) if g]


def _rows(lines):
    """Lines in reading order: top to bottom, pieces on one row left to right."""
    if not lines:
        return []
    h = _median([_h(l) for l in lines]) or 1.0
    ordered = sorted(lines, key=lambda l: (l['y0'] + l['y1']) / 2.0)
    rows = []

    def beside(l, row):
        # Pieces of one row stand next to each other, never over each other.
        for o in row['items']:
            overlap = min(l['x1'], o['x1']) - max(l['x0'], o['x0'])
            if overlap > 0.15 * min(l['x1'] - l['x0'], o['x1'] - o['x0']):
                return False
        return True

    for l in ordered:
        cy = (l['y0'] + l['y1']) / 2.0
        if rows and abs(cy - rows[-1]['cy']) < h * 0.5 and beside(l, rows[-1]):
            rows[-1]['items'].append(l)
            n = len(rows[-1]['items'])
            rows[-1]['cy'] += (cy - rows[-1]['cy']) / n
        else:
            rows.append({'cy': cy, 'items': [l]})
    for r in rows:
        r['items'].sort(key=lambda l: l['x0'])
    return rows


def _compose(lines, width):
    parts = []
    for group in _split_columns(lines, width):
        rows = _rows(group)
        h = _median([_h(l) for l in group]) or 1.0
        prev_bottom = None
        for r in rows:
            top = min(l['y0'] for l in r['items'])
            if prev_bottom is not None and top - prev_bottom > h * 1.6:
                parts.append('')
            pieces = []
            last = None
            for l in r['items']:
                if last is not None:
                    pieces.append('   ' if l['x0'] - last['x1'] > h * 1.5 else ' ')
                pieces.append(l['text'])
                last = l
            parts.append(''.join(pieces))
            prev_bottom = max(l['y1'] for l in r['items'])
        parts.append('')
    return '\n'.join(parts).strip()


def _quality(lines):
    chars = sum(len(l['text']) for l in lines)
    if not chars:
        return 0.0, 0
    conf = sum(l['conf'] * len(l['text']) for l in lines) / float(chars)
    return conf, chars


# --------------------------------------------------------------- readers ---

def _pp_read(img, use_cls=False):
    import numpy as np
    eng = _pp()
    arr = np.asarray(img)[:, :, ::-1]          # BGR, as OpenCV has it
    res = eng(arr, use_cls=use_cls)
    return _lines_from(res)


def _upright_share(lines):
    """Share of the text whose line boxes stand upright (taller than wide):
    writing that runs up or down the picture, so the page lies on its side."""
    total = 0
    tall = 0
    for l in lines:
        n = len(l['text'])
        if n < 4:
            continue
        total += n
        if (l['y1'] - l['y0']) > 1.5 * (l['x1'] - l['x0']):
            tall += n
    return tall / float(total) if total else 0.0


def _pp_best(img, notes):
    """Read the picture as it stands; when the page turns out to lie on its
    side or the reading is weak, read it turned."""
    work = _fit(img, PP_LONG_EDGE, PP_MIN_LONG_EDGE)
    lines = _pp_read(work)
    conf, chars = _quality(lines)
    best = {'lines': lines, 'conf': conf, 'chars': chars, 'turn': 0, 'size': work.size}
    if not lines:
        return best
    sideways = _upright_share(lines) > 0.5
    if not sideways and conf >= GOOD and chars >= 12:
        return best

    def worth(c):
        return c['conf'] * c['conf'] * c['chars']

    tries = []
    for turn in ((90, 270) if sideways else (180,)):
        t = work.rotate(-turn, expand=True)
        ls = _pp_read(t)
        c, n = _quality(ls)
        cand = {'lines': ls, 'conf': c, 'chars': n, 'turn': turn, 'size': t.size}
        if _upright_share(ls) > 0.5:
            continue
        tries.append(cand)
        if c >= GOOD and n >= max(12, chars * 0.6):
            break
    if sideways and tries:
        best = max(tries, key=worth)       # any level reading beats one on its side
    else:
        for cand in tries:
            if worth(cand) > worth(best) * 1.15:
                best = cand
    if best['turn']:
        notes.append('The picture was turned %d degrees to read it.' % best['turn'])
    return best


def _letter_share(text):
    body = [ch for ch in text if not ch.isspace()]
    if not body:
        return 1.0
    return sum(1 for ch in body if ch.isalpha()) / float(len(body))


_SCRIPT_LANG = {
    'Cyrillic': 'rus', 'Arabic': 'ara', 'Hebrew': 'heb', 'Greek': 'ell', 'Hangul': 'kor',
    'Devanagari': 'hin', 'Thai': 'tha', 'Bengali': 'ben', 'Tamil': 'tam', 'Telugu': 'tel',
    'Georgian': 'kat', 'Armenian': 'hye', 'Gujarati': 'guj', 'Kannada': 'kan',
    'Malayalam': 'mal', 'Khmer': 'khm', 'Myanmar': 'mya', 'Sinhala': 'sin',
}


_PROBE = ('Cyrillic', 'Arabic', 'Greek', 'Hebrew', 'Hangul', 'Devanagari', 'Thai')


def _other_script(img):
    """The Tesseract language for a page in a script PP-OCR's model does not
    read (Cyrillic, Arabic, ...), or None."""
    try:
        import pytesseract
    except Exception:
        return None
    os.environ.setdefault('OMP_THREAD_LIMIT', '1')
    try:
        have = set(pytesseract.get_languages(config=''))
    except Exception:
        return None
    small = _fit(img, 1600, 1000).convert('L')
    script = None
    try:
        osd = pytesseract.image_to_osd(small, output_type=pytesseract.Output.DICT)
        if float(osd.get('script_conf') or 0) >= 4.0:
            script = osd.get('script')
    except Exception:
        script = None            # too little text for Tesseract to name the script
    if script in ('Latin', 'Han', 'Japanese', 'HanS', 'HanT'):
        return None
    if script:
        for cand in ('script/' + str(script), _SCRIPT_LANG.get(script)):
            if cand and cand in have:
                return cand
        return None
    # Short text: read it once per common script and keep the surest.
    best = None
    for name in _PROBE:
        lang = 'script/' + name if ('script/' + name) in have else _SCRIPT_LANG.get(name)
        if not lang or lang not in have:
            continue
        try:
            data = pytesseract.image_to_data(small, lang=lang, output_type=pytesseract.Output.DICT)
        except Exception:
            continue
        chars = 0
        weighted = 0.0
        for w, c in zip(data.get('text', []), data.get('conf', [])):
            w = (w or '').strip()
            try:
                c = float(c)
            except Exception:
                c = -1
            # Only letters outside ASCII count: every pack also reads Latin.
            n = sum(1 for ch in w if ch.isalpha() and ord(ch) > 0x250)
            if n and c > 0:
                chars += n
                weighted += n * c / 100.0
        if chars >= 4:
            conf = weighted / chars
            score = conf * conf * chars
            if conf >= 0.6 and (best is None or score > best[0]):
                best = (score, lang)
    return best[1] if best else None


def _tess_read(img, language, psm=None):
    import pytesseract
    os.environ.setdefault('OMP_THREAD_LIMIT', '1')
    work = _fit(img, TESS_MAX_EDGE, TESS_TARGET).convert('L')
    config = '--psm %d' % int(psm) if psm not in (None, '') else ''
    data = pytesseract.image_to_data(work, lang=language, config=config,
                                     output_type=pytesseract.Output.DICT)
    lines = {}
    for i, word in enumerate(data.get('text', [])):
        word = (word or '').strip()
        try:
            conf = float(data['conf'][i])
        except Exception:
            conf = -1.0
        if not word or conf < 0:
            continue
        key = (data['block_num'][i], data['par_num'][i], data['line_num'][i])
        x, y, w, h = data['left'][i], data['top'][i], data['width'][i], data['height'][i]
        l = lines.setdefault(key, {'words': [], 'confs': [], 'x0': x, 'x1': x + w, 'y0': y, 'y1': y + h})
        l['words'].append(word)
        l['confs'].append(conf / 100.0)
        l['x0'] = min(l['x0'], x); l['x1'] = max(l['x1'], x + w)
        l['y0'] = min(l['y0'], y); l['y1'] = max(l['y1'], y + h)
    out = []
    prev_key = None
    text_parts = []
    for key in sorted(lines):
        l = lines[key]
        text = ' '.join(l['words'])
        chars = sum(len(w) for w in l['words']) or 1
        conf = sum(c * len(w) for c, w in zip(l['confs'], l['words'])) / float(chars)
        out.append({'text': text, 'conf': conf, 'x0': l['x0'], 'x1': l['x1'], 'y0': l['y0'], 'y1': l['y1']})
        if prev_key is not None and key[:2] != prev_key[:2]:
            text_parts.append('')
        text_parts.append(text)
        prev_key = key
    return out, '\n'.join(text_parts).strip(), work.size


def _wordlike(text):
    """Share of the letters that sit in plausible words: a cheap check that a
    reading is language and not noise."""
    words = re.findall(r"[^\W\d_]+", text, re.UNICODE)
    if not words:
        return 0.0
    good = 0
    total = 0
    for w in words:
        total += len(w)
        if len(w) == 1:
            good += 1 if w.lower() in ('a', 'i', 'o', 'y') else 0
            continue
        has_vowel = re.search(r'[aeiouyäöüåéèêáàâíìîóòôúùûæøœ]', w, re.I) is not None
        mixed = re.search(r'[a-z][A-Z]', w) is not None
        if (has_vowel or len(w) <= 3 and w.isupper()) and not mixed:
            good += len(w)
    return good / float(total or 1)


# ------------------------------------------------------------------ main ---

def read_image(path, language='eng', engine='auto', psm=None, max_uncertain=12):
    """Read the text in the picture at `path`.

    engine: auto (PP-OCR first, Tesseract when the language needs it or as a
    second reading), ppocr, tesseract.
    """
    started = time.time()
    language = (language or 'eng').strip() or 'eng'
    engine = (engine or 'auto').strip().lower()
    if engine in ('pp', 'paddle', 'paddleocr', 'rapidocr', 'handwriting'):
        engine = 'ppocr'
    if engine not in ('auto', 'ppocr', 'tesseract'):
        engine = 'auto'
    try:
        img = load(path)
    except Exception as e:
        return {'success': False, 'error': 'This file could not be opened as a picture: %s' % (str(e) or e.__class__.__name__)}
    notes = []
    orig = list(img.size)
    langs = [p for p in re.split(r'[+,\s]+', language.lower()) if p]
    pp_covers = all(p in PP_LANGS for p in langs)

    use_pp = engine == 'ppocr' or (engine == 'auto' and pp_covers)
    if use_pp and _pp() is None:
        if engine == 'ppocr':
            return {'success': False, 'error': 'The PP-OCR reader is not installed in this sandbox image (rebuild sandbox-runtime): %s' % _pp_error}
        use_pp = False

    pp = None
    if use_pp:
        try:
            pp = _pp_best(img, notes)
        except Exception as e:
            notes.append('The line reader failed (%s); Tesseract was used.' % (str(e) or e.__class__.__name__)[:120])
            pp = None

    chosen = None
    if pp is not None:
        text = _compose(pp['lines'], pp['size'][0])
        chosen = {'engine': 'ppocr', 'text': text, 'lines': pp['lines'], 'conf': pp['conf'], 'turn': pp['turn']}

    want_tess = engine == 'tesseract' or pp is None
    tess_lang = language
    # Lines were found but hardly a letter was read: writing in a script the
    # line reader does not know. Tesseract names the script and reads it.
    if engine == 'auto' and pp is not None and pp['chars'] >= 4 and _letter_share(chosen['text']) < 0.35:
        other = _other_script(img)
        if other:
            tess_lang = other
            want_tess = True
            chosen = None
    # A second reading when the first is weak. Tesseract is good at clean
    # print, so it may win on a scan PP-OCR found hard.
    if not want_tess and engine == 'auto' and (pp['conf'] < 0.72 or pp['chars'] < 4):
        want_tess = True
    if want_tess:
        try:
            tl, ttext, _ = _tess_read(img, tess_lang, psm)
            tconf, tchars = _quality(tl)
            t = {'engine': 'tesseract', 'text': ttext, 'lines': tl, 'conf': tconf, 'turn': 0}
            if chosen is None:
                chosen = t
            else:
                mine = chosen['conf'] * chosen['conf'] * sum(len(l['text']) for l in chosen['lines']) * (0.4 + _wordlike(chosen['text']))
                theirs = tconf * tconf * tchars * (0.4 + _wordlike(ttext))
                if theirs > mine * 1.25:
                    chosen = t
        except Exception as e:
            msg = str(e) or e.__class__.__name__
            if chosen is None:
                if 'Failed loading language' in msg or 'tessdata' in msg:
                    return {'success': False, 'error': "Tesseract language pack '%s' is not installed. Use language='eng' or another installed code." % language}
                return {'success': False, 'error': msg[:400]}

    lines = chosen['lines']
    text = chosen['text']
    out = {
        'success': True,
        'text': text,
        'engine': chosen['engine'],
        'confidence': round(chosen['conf'], 2),
        'lines': len(lines),
        'language': tess_lang if chosen['engine'] == 'tesseract' else language,
        'imageSize': orig,
        'seconds': round(time.time() - started, 1),
    }
    uncertain = [l for l in lines if l['conf'] < WEAK_LINE and len(l['text']) >= 2]
    if uncertain:
        uncertain.sort(key=lambda l: l['conf'])
        out['uncertain'] = [{'text': l['text'][:160], 'confidence': round(l['conf'], 2)} for l in uncertain[:max_uncertain]]
    if not text:
        notes.append('No text was found in the picture (it may be a photo or drawing without writing).')
    elif chosen['conf'] < 0.6 or (len(lines) >= 3 and len(uncertain) > len(lines) * 0.5):
        out['unreliable'] = True
        notes.append('Much of this reading is uncertain. Quote it with care, say which parts are unclear, and do not guess names, numbers or addresses from it.')
    elif uncertain:
        notes.append('The lines under "uncertain" may contain misread characters; everything else was read with high confidence.')
    if notes:
        out['note'] = ' '.join(notes)
    return out
