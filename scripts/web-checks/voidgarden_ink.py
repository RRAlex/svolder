# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's ink between two scenes (themes/voidgarden/layers/ink*.js, tsl/ink.js), in one browser at each tier: a still
of it shows the old scene dragged along, then both scenes, then the new one alone, and repeats; between two moments a
sixteenth of a second apart the picture never jumps, the world's change included; at its end it is the picture of a page
with no ink; a live page told `warp:ink` makes the passes ahead, runs an ink and frees them; a new shape of the window
during one, and a remount, leave nothing behind. No page error. All of the budget's steps are spent, so it is the light
form: a still steps the ink from its start, too much in software for the full one. Run: python3 voidgarden_ink.py chromium|firefox [webgl2,webgpu]"""
import io
import sys
import time

import common
import voidgarden_base as vb
from PIL import Image, ImageChops, ImageStat

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
SIZE = (640, 360)
SEED = 19
BEAT = 60 / 124
CHANGE = 4 * BEAT
END = 10.5 * BEAT
PART = 1.0
HIDE = """(() => { const c = document.querySelector('#vg-scene');
  for (const e of document.querySelectorAll('body *')) if (e !== c) e.style.setProperty('visibility', 'hidden', 'important');
  c.style.setProperty('visibility', 'visible', 'important'); return 1; })()"""
D = vb.DRIVER
PROBE = f"(async () => {{ const l = {D}.layerCtx()?.inkProbe?.(); return l ?? null; }})()"


def spend(b):
    """Hold the budget with every step spent, so the passes are made in the light form."""
    b.page(f'(() => {D}.hold({D}.perf().rungs, 30))()')


def still(b, at, seed=SEED):
    """The picture at `at` seconds. A later one goes there in parts, each drawn before the next: the ink starts again at the
    first part and goes on from there, and one call's work stays short of the browser's limit in software."""
    parts = [PART * k for k in range(1, 99) if PART * k < at]
    for t in (*parts, at):
        b.page(f'(async () => {{ await {D}.still({seed}, {t}); return 1; }})()')
        time.sleep(0.6 if t == at else 0.1)
        shot = b.shot()
    return Image.open(io.BytesIO(shot)).convert('RGB')


def apart(a, b):
    """The share of pixels more than 8 apart."""
    hist = ImageChops.difference(a, b).convert('L').histogram()
    return sum(hist[9:]) / (a.width * a.height)


def mean(a, b):
    """The mean difference of two pictures, of 255."""
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3


for cell in CELLS:
    b = vb.make(cell, size=SIZE)
    d = common.Daemon('gungnir2-v2', host='fake')
    try:
        vb.forget(b, d)
        gpu = '&vg-gpu=webgl2' if cell == 'webgl2' else ''
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,warp:ink,atmo:none,veil:none{gpu}', settle=2.0)
        vb.check(f'{cell}: the theme mounts', got == 'voidgarden', got)

        vb.poll(lambda: b.page(f'(() => ({D}.perf()?.rungs ?? 0) > 0)()'), secs=120.0, every=0.5)
        spend(b)

        # live: planned, compiled ahead, run, freed
        ready = vb.poll(lambda: (b.page(PROBE) or {}).get('ready'), secs=600.0, every=1.0)
        vb.check(f'{cell}: the passes are compiled ahead of the change', ready is True)
        ran = vb.poll(lambda: ((b.page(PROBE) or {}).get('pass') or {}).get('steps', 0) > 8, secs=600.0, every=0.2)
        vb.check(f'{cell}: a live page runs an ink', ran is True)

        b.page(f'(async () => {D}.freeze())()')
        b.page(HIDE)
        plain = still(b, 0.01)
        vb.check(f'{cell}: the old scene is not blank', len(plain.getcolors(1 << 20) or range(1 << 20)) > 200)
        young = still(b, 0.6)
        vb.check(f'{cell}: the first drop is out within a beat and a bit', apart(plain, young) > 0.02, f'{apart(plain, young):.3f}')
        late = still(b, CHANGE - 0.05)
        vb.check(f'{cell}: before the change the ink has the picture', apart(plain, late) > 0.3, f'{apart(plain, late):.3f}')
        opened = still(b, CHANGE + 0.6)
        again = still(b, CHANGE + 0.6)
        vb.check(f'{cell}: a still of it repeats', apart(opened, again) < 0.002, f'{apart(opened, again):.4f}')
        end = still(b, END - 0.02)
        after = still(b, END + 0.02)  # the new scene with no ink at all
        vb.check(f'{cell}: the new scene is another picture', apart(plain, after) > 0.3, f'{apart(plain, after):.3f}')
        vb.check(f'{cell}: halfway both scenes show', 0.1 < apart(opened, after) and apart(opened, late) > 0.02,
                 f'{apart(opened, after):.3f} {apart(opened, late):.3f}')

        # no cut: the steps round the change, against the whole way from one scene to the other
        way = mean(plain, after)
        at = [CHANGE + (i - 2) / 16 for i in range(6)]
        shots = [still(b, t) for t in at]
        steps = [mean(x, y) for x, y in zip(shots, shots[1:])]
        vb.check(f'{cell}: no step round the change is a cut', max(steps) < 0.45 * way, f'{[round(s, 1) for s in steps]} of {way:.1f}')

        errs = [e for e in (b.errors if vb.engine == 'chromium' else b.collect_errors()) if 'favicon' not in e]
        bad = [x for x in b.page('window.__vg.logs') if x.startswith('error')]
        vb.check(f'{cell}: no page error', not errs and not bad, str((errs + bad)[:3]))

        # the next scene, drawn on a page that has no ink, at the same two moments
        vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,atmo:none,veil:none{gpu}', settle=2.0)
        vb.poll(lambda: b.page(f'(() => ({D}.perf()?.rungs ?? 0) > 0)()'), secs=120.0, every=0.5)
        spend(b)
        b.page(f'(async () => {D}.freeze())()')
        b.page(HIDE)
        bare = still(b, END - 0.02, SEED + 1)
        vb.check(f'{cell}: nothing of the ink is left at its end', mean(end, bare) < 1.0, f'{mean(end, bare):.2f}')
        alone = still(b, END + 0.02, SEED + 1)
        vb.check(f'{cell}: it opens onto the next scene, not the old one in part', mean(alone, after) < 2.0, f'{mean(alone, after):.2f}')

        # live again: a new shape of the canvas during one lets go of it, and a remount frees the passes
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,warp:ink{gpu}', settle=2.0)
        on = vb.poll(lambda: (b.page(PROBE) or {}).get('on'), secs=600.0, every=0.1)
        vb.check(f'{cell}: an ink runs again', on is True)
        b.page("document.querySelector('#vg-scene').parentElement.style.setProperty('width', '50%', 'important')")
        b.page("window.dispatchEvent(new Event('resize'))")
        gone = vb.poll(lambda: (b.page(PROBE) or {}).get('on') is False, secs=60.0, every=0.2)
        vb.check(f'{cell}: a new shape ends it', gone is True)
        b.page("(async () => { await __core.remount(); return 1; })()")
        errs = [e for e in (b.errors if vb.engine == 'chromium' else b.collect_errors()) if 'favicon' not in e]
        vb.check(f'{cell}: no page error after a new shape and a remount', not errs, str(errs[:3]))
    finally:
        b.close()
        d.stop()

vb.done('voidgarden_ink.py')
