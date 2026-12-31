"""python3 -m msocr <picture> [language] : the reading as one JSON line."""
import json
import sys

from .engine import read_image

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(json.dumps({'success': False, 'error': 'usage: python3 -m msocr <picture> [language]'}))
        sys.exit(2)
    try:
        out = read_image(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'eng')
    except Exception as e:  # never a traceback instead of an answer
        out = {'success': False, 'error': (str(e) or e.__class__.__name__)[:400]}
    print(json.dumps(out))
