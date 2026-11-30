#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Exports no other web product file imports: a report, never a gate (always exits 0).

Void Garden's exports are listed with how often their own file uses them and how many check files
(scripts/) name them; core/'s exports are listed when nothing uses them, or only Void Garden does.
Run with `python3 -I scripts/web-unwired.py` (make web-unwired). Paths are relative to the repo.
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, 'bins', 'svolderd', 'web')
VG = os.path.join(WEB, 'themes', 'voidgarden')
DECL = r'^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)'


def walk(base, exts, skip_vendor=False):
    out = []
    for dp, _, fn in os.walk(base):
        if skip_vendor and 'vendor' in os.path.relpath(dp, base).split(os.sep):
            continue
        out += [os.path.join(dp, f) for f in fn if f.endswith(exts)]
    return sorted(out)


def read(path):
    with open(path, encoding='utf-8') as fh:
        return fh.read()


def uses(name, text):
    return len(re.findall(r'\b' + name + r'\b', text))


files = walk(WEB, ('.js', '.mjs', '.html'), True)
checks = walk(os.path.join(ROOT, 'scripts'), ('.js', '.mjs', '.py'))
src = {f: read(f) for f in files + checks}


def rel(path, base):
    return os.path.relpath(path, base)


print('== Void Garden: exports no other product file imports ==')
for f in files:
    if not f.startswith(VG + os.sep):
        continue
    t = src[f]
    names = re.findall(DECL, t, re.M)
    for block in re.findall(r'^export\s*\{([^}]*)\}', t, re.M):
        names += [x.split(' as ')[-1].strip() for x in block.split(',') if x.strip()]
    for n in names:
        if any(g != f and uses(n, src[g]) for g in files):
            continue
        ck = sum(1 for g in checks if uses(n, src[g]))
        print(rel(f, VG), n, 'own_uses=%d' % (uses(n, t) - 1), 'check=%d' % ck)

print('== core/: exports nothing uses, or only Void Garden uses ==')
for f in files:
    if os.path.relpath(f, WEB).split(os.sep)[0] != 'core':
        continue
    t = src[f]
    for n in re.findall(DECL, t, re.M):
        users = [g for g in files if g != f and uses(n, src[g])]
        vg = [g for g in users if g.startswith(VG + os.sep)]
        other = [g for g in users if not g.startswith(VG + os.sep)]
        own = uses(n, t) - 1
        if (not users and own == 0) or (vg and not other):
            ck = sum(1 for g in checks if uses(n, src[g]))
            print(rel(f, WEB), n, 'vg=%d' % len(vg), 'other=%d' % len(other), 'own=%d' % own, 'chk=%d' % ck)
