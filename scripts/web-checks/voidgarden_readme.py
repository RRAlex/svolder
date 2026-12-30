# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's README stills (`make web-shots` takes two of them; `make voidgarden-readme-shots` all):
1600 by 900, Chromium on the stock WebGL2 tier, the fake device and the fake host's music, the HUD,
the dash and the audio panel off (`vg-debug=nohud,nodash,nopanel`; the debug box itself removed), one frame of a seed at a time
(`driver.still(seed, t)`: the same name draws the same picture). Each candidate is a name, a world
word, a seed and a time. PNGs go to the folder given first (default target/web-shots/voidgarden-readme).
Usage: python3 voidgarden_readme.py [OUTDIR] [NAME...]   (no names: every candidate)"""
import base64
import os
import sys
import time

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, poll

# name: (vg-debug words, seed, seconds into the seed)
CANDIDATES = {
    'ground-dawn': ('world:ground', 7, 20),
    'ground-far': ('world:ground', 3, 45),
    'sky-high': ('world:sky', 7, 20),
    'space-orbit': ('world:space', 11, 20),
    'space-deep': ('world:space', 4, 35),
    'underwater-lagoon': ('world:underwater,underwater:lagoon', 7, 20),
    'underwater-layers': ('world:underwater,underwater:layers', 5, 30),
    'tunnel-rings': ('world:tunnel,tunnel:rings', 7, 20),
    'tunnel-veins': ('world:tunnel,tunnel:veins', 9, 25),
    'grid-synthwave': ('world:grid,grid:synthwave', 7, 20),
    'grid-split': ('world:grid,grid:split', 2, 30),
    'mirror-glass': ('world:mirror', 7, 20),
    'data-cubes': ('world:data', 7, 20),
    'space-rings': ('world:space,atmo:none', 5, 25),
    'mirror-copper': ('world:mirror,atmo:none', 4, 20),
    'ground-storm': ('world:ground,atmo:storm', 4, 24),
    'data-circuit': ('world:data,atmo:none', 3, 30),
    'space-seven-a': ('world:space', 7, 20),
    'space-seven-b': ('world:space', 7, 40),
    'underwater-seven': ('world:underwater,underwater:lagoon', 7, 40),
    'sky-three': ('world:sky', 3, 20),
    'ground-three': ('world:ground', 3, 20),
    'tunnel-seven': ('world:tunnel,tunnel:rings', 7, 40),
    'grid-three': ('world:grid,grid:synthwave', 3, 20),
    'underwater-eleven': ('world:underwater,underwater:lagoon', 11, 20),
}
SIZE = (1600, 900)
LOOK = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60);
  document.getElementById('vg-debug')?.remove(); await d.still(%d, %s);
  await new Promise((r) => setTimeout(r, 0)); d.post().render(); return true; }})()"""


def shoot(out, names):
    b = common.Chromium(size=SIZE, dpr=1)
    b.preload(vb.HOOK)
    d = common.Daemon('gungnir2-v2', host='fake')
    try:
        for name in names:
            words, seed, t = CANDIDATES[name]
            vb.forget(b, d)
            if vb.load(b, d, f'?theme=voidgarden&vg-debug={words},nohud,nodash,nopanel') != 'voidgarden':
                raise RuntimeError('Void Garden did not mount')
            if not b.page("!!document.createElement('canvas').getContext('webgl2')"):
                raise RuntimeError('this Chromium gives no WebGL2 in headless (no GPU, and no software '
                                   'fallback): the Void Garden stills need one')
            poll(lambda: b.page(f'{DRIVER}.tier()') == 'webgl2', vb.START_S, 0.3)
            poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)
            b.page(LOOK % (seed, t))
            time.sleep(0.5)
            with open(f'{out}/{name}.png', 'wb') as f:
                f.write(b.shot())
            print(f'{out}/{name}.png')
    finally:
        d.stop()
        b.close()


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a]
    out = args[0] if args else f'{common.REPO}/target/web-shots/voidgarden-readme'
    names = args[1:] or list(CANDIDATES)
    unknown = [n for n in names if n not in CANDIDATES]
    if unknown:
        sys.exit(f'voidgarden_readme: unknown candidate {unknown}; known: {", ".join(CANDIDATES)}')
    os.makedirs(out, exist_ok=True)
    shoot(out, names)
