#!/usr/bin/env python3
"""docs-check — fails if the docs drift from the code they describe.

Checks (add to this list when you add a feature):
  1. every route referenced in README/docs exists in src/app
  2. every npm script referenced in docs exists in package.json
  3. the demo oracle numbers in the README match eval/demo-dataset.mjs expectations
Run: python3 scripts/docs-check.py [--strict]
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
errors = []
strict = '--strict' in sys.argv

def err(msg):
    errors.append(msg)
    print(f'✗ {msg}')

def ok(msg):
    print(f'✓ {msg}')

# ---- 1. routes referenced in README exist ------------------------------------
readme = (ROOT / 'README.md').read_text()
for route in sorted(set(re.findall(r'\]\((/(?:demo|app|d|security|method|sign-in|sign-up)[^)\s]*)\)', readme))):
    if route.startswith('/d/'):
        page = ROOT / 'src/app/d/[token]/page.tsx'
    else:
        page = ROOT / f'src/app{route}/page.tsx'
    if page.exists():
        ok(f'route {route} exists')
    else:
        err(f'README references {route} but {page.relative_to(ROOT)} does not exist')

# ---- 2. npm scripts referenced in docs exist ----------------------------------
scripts = json.loads((ROOT / 'package.json').read_text()).get('scripts', {})
for doc in list((ROOT / 'docs').rglob('*.md')) + [ROOT / 'README.md']:
    for m in re.findall(r'npm (?:run )?([a-z:_-]+)', doc.read_text()):
        if m in ('install', 'ci', 'init'):
            continue
        if m not in scripts:
            err(f'{doc.relative_to(ROOT)} references `npm run {m}` but it is not in package.json')
        elif strict:
            ok(f'{doc.relative_to(ROOT)}: script `{m}` exists')

# ---- 3. demo oracle numbers consistent ----------------------------------------
dataset = (ROOT / 'eval/demo-dataset.mjs').read_text()
n_flags = len(re.findall(r"\{ type: '", dataset))
if str(n_flags) in readme or 'eval' not in readme:
    ok(f'oracle: dataset plants {n_flags} expected flag entries')
else:
    err(f'oracle drift: dataset has {n_flags} expected flags; README disagrees')

print()
if errors:
    print(f'docs-check: {len(errors)} failure(s)')
    sys.exit(1)
print('docs-check: pass')
