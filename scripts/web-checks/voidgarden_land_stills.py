# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's land types, one still each (`?vg-debug=land:<type>`), in Chromium (stock WebGL2, Full
motion) on the fake device. Eighteen pictures in /tmp/svolder/3.1/stills (or the directory given), their
paths printed. No check: the pictures are for looking.
Usage: python3 voidgarden_land_stills.py chromium|firefox [outdir]"""
import os
import sys
import time

import common
import voidgarden_base as vb

OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/svolder/3.1/stills'
WORDS = ('plain', 'dunes', 'terraces', 'canyon', 'ice', 'islands', 'wire', 'contour', 'blocks', 'glyph',
         'crater', 'crystal', 'coral', 'lava', 'salt', 'city', 'voxel', 'ribbon')
KEEP = ("(() => { try { localStorage.setItem('svolder.theme.voidgarden.fade-after', '600');"
        " localStorage.setItem('svolder.theme.voidgarden.motion', '\"full\"'); } catch (e) {} return 1; })()")

os.makedirs(OUT, exist_ok=True)
b = vb.make('webgl2', size=(1280, 800))
d = common.Daemon('gungnir2-v2', host='fake')
try:
    for word in WORDS:
        vb.forget(b, d)
        b.page(KEEP)
        if vb.load(b, d, f'?theme=voidgarden&vg-debug=land:{word}') != 'voidgarden':
            raise RuntimeError('Void Garden did not mount')
        time.sleep(7.0)
        path = f'{OUT}/land-{word}.png'
        with open(path, 'wb') as f:
            f.write(b.shot())
        print(path)
finally:
    b.close()
    d.stop()
