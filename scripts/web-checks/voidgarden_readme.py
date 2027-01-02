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
    'cave-ball': ('world:cave,call:ball', 3, 40),
    'cave-wheel': ('world:cave,call:wheel', 5, 25),
    'space-wheel': ('world:space,atmo:none,arc:off,call:wheel', 5, 25),
}
SIZE = (1600, 900)
# The ball of mirrors and the wheel of drops play the song, and a still has none: a bar of a loop is told to the page, in beats
# (the kick, the snare, the hats, the bass), and what the song does meanwhile: its part, and how far a build is. The picture is
# taken on the bar's last beat, once the loop has gone round for `STEPS` pictures of a quarter beat.
TOLD = {'call:ball': ('build', 0.42), 'call:wheel': ('groove', 0)}
STEPS = 44
SONG = f"""((part, build) => {{ const c = {DRIVER}.layerCtx(); const {{ score, pattern }} = c;
  const LOOP = [[0, 1, 2, 3], [1, 3], [0.5, 1, 1.5, 2.5, 3, 3.5], [0.25, 0.75, 1.75, 2.5, 3.25]];
  const told = window.__told = {{ n: 0 }}; const [step, hear] = [score.step, pattern.step]; const from = Math.ceil(score.pos / 4) * 4 + 0.14;
  score.step = (frame) => {{ step.call(score, frame); told.n = Math.min(told.n + 1, {STEPS}); const pos = from + told.n / 4;
    Object.assign(score, {{ part, build, pos, now: pos / 2, bps: 2, slip: 0, songs: 0, held: false, quiet: false, breath: 0, rest: 0 }});
    Object.assign(score.fell, {{ on: false, beat: 99 }}); Object.assign(score.drop, {{ on: false, age: 99 }}); }};
  pattern.step = function (...a) {{ const heard = hear.apply(this, a); pattern.known = 99; const beat = (score.pos - from + 0.14) %% 4;
    LOOP.forEach((list, v) => {{ const o = pattern.voices[v]; const all = [0, 4, 8].flatMap((back) => list.map((b) => [beat - b + back, b / 4]));
      const past = all.filter(([ago]) => ago >= 0).sort((x, y) => x[0] - y[0]).slice(0, o.x.length); o.rests = false; o.n = past.length;
      past.forEach(([ago, x], i) => {{ o.ago[i] = ago; o.x[i] = x; o.amp[i] = 1; }}); }});
    return heard; }};
  return true; }})(%s)"""
LOOK = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60);
  document.getElementById('vg-debug')?.remove(); for (let k = 0; k < %d; k++) await d.still(%d, %s);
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
            song = next((TOLD[w] for w in words.split(',') if w in TOLD), None)
            if song:
                b.page(SONG % f"'{song[0]}', {song[1]}")
                if not poll(lambda: b.page('window.__told.n') >= STEPS, vb.START_S, 0.3):
                    raise RuntimeError(f'{name}: the told song did not come to its end')
            b.page(LOOK % (4 if song else 1, seed, t))  # (what turns to the camera needs a few pictures at its place)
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
