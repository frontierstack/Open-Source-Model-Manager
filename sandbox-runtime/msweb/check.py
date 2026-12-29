"""Run while the image is built: makes catalog.json from catalog.txt and stops the
build when it names a package or example that is not installed."""
import json
import os
import sys
from importlib import metadata

HERE = os.path.dirname(os.path.abspath(__file__))
LIBS = os.environ.get('MSWEB_LIBS') or '/opt/msweb/node_modules'
out = {'npm': {}, 'python': {}, 'groups': {}, 'recipes': {}}
group, kind, bad = '', 'npm', []
for line in open(HERE + '/catalog.txt', encoding='utf-8'):
    line = line.strip()
    if not line or line.startswith('#'):
        continue
    if line.startswith('== '):
        group = line[3:]
        kind = 'examples' if group == 'examples' else 'python' if group.startswith('python: ') else 'npm'
        group = group.replace('python: ', 'Python, ')
        continue
    f = [x.strip() for x in line.split(' | ')]
    name = f[0].lstrip('*')
    if kind == 'examples':
        out['recipes'][name] = {'for': f[1], 'file': f[2], 'tags': f[3] if len(f) > 3 else ''}
        if f[2].endswith('.py'):
            out['recipes'][name]['how'] = 'Change it to what the user wants and run it with run_python; hand over what it makes with make_downloadable.' + (' Save it as /workspace/<name>/app.py and run it with --check.' if 'app' in name else '')
        if not os.path.isfile('%s/recipes/%s' % (HERE, f[2])):
            bad.append('example ' + f[2])
        continue
    e = {'for': f[1], 'import': f[2], 'group': group}
    if len(f) > 3:
        e['note'] = f[3]
    if f[0].startswith('*'):
        e['top'] = True
    out[kind][name] = e
    out['groups'].setdefault(group, []).append(name)
    if kind == 'npm':
        if not os.path.isfile('%s/%s/package.json' % (LIBS, name)):
            bad.append('npm ' + name)
    else:
        try:
            metadata.version(name)
        except metadata.PackageNotFoundError:
            bad.append('pip ' + name)
if bad and '--loose' not in sys.argv:
    sys.exit('catalog.txt names what is not installed: ' + ', '.join(bad))
json.dump(out, open((os.environ.get('MSWEB_OUT') or HERE) + '/catalog.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('msweb catalog: %d npm, %d python, %d examples' % (len(out['npm']), len(out['python']), len(out['recipes'])), ('missing: ' + ', '.join(bad)) if bad else '')
