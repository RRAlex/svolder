# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's ground that turns liquid (themes/voidgarden/layers/melt*.js, tsl/melt.js), in one browser at each tier: a
held melt changes the picture and repeats, a melt that has set draws the land's own picture to the pixel, the materials
of a solid ground come back after it, the beacons ride while it is molten, a live page told `melt:on` swaps its variants in
once they are compiled, and remounting the theme during a melt disposes them and the materials they stood in for. No page
error. Run: python3 voidgarden_melt.py chromium|firefox [webgl2,webgpu]"""
import io
import json
import sys
import time

import common
import voidgarden_base as vb
from PIL import Image, ImageChops

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
SIZE = (640, 360)
SEED, AT = 19, 20
HIDE = """(() => { const c = document.querySelector('#vg-scene');
  for (const e of document.querySelectorAll('body *')) if (e !== c) e.style.setProperty('visibility', 'hidden', 'important');
  c.style.setProperty('visibility', 'visible', 'important'); return 1; })()"""
D = vb.DRIVER


def still(b, hold):
    b.page(f"(async () => {{ const d = {D}; d.layerCtx().melt.hold({json.dumps(hold)}); await d.still({SEED}, {AT}); return 1; }})()")
    time.sleep(0.6)
    return Image.open(io.BytesIO(b.shot())).convert('RGB')


def apart(a, b):
    """The share of pixels more than 8 apart."""
    hist = ImageChops.difference(a, b).convert('L').histogram()
    return sum(hist[9:]) / (a.width * a.height)


def melting(b):
    return b.page(f'(async () => {D}.layerCtx().land.melting)()')


for cell in CELLS:
    b = vb.make(cell, size=SIZE)
    d = common.Daemon('gungnir2-v2', host='fake')
    try:
        vb.forget(b, d)
        gpu = '&vg-gpu=webgl2' if cell == 'webgl2' else ''
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,pal:colour{gpu}', settle=2.0)
        vb.check(f'{cell}: the theme mounts', got == 'voidgarden', got)
        time.sleep(4)
        b.page(f'(async () => {D}.freeze())()')
        b.page(HIDE)
        solid = still(b, None)
        vb.check(f'{cell}: the solid ground is not blank', len(solid.getcolors(1 << 20) or range(1 << 20)) > 200)
        molten = still(b, 0.5)
        again = still(b, 0.5)
        vb.check(f'{cell}: a held melt changes the picture', apart(solid, molten) > 0.08, f'{apart(solid, molten):.3f}')
        vb.check(f'{cell}: and repeats', apart(molten, again) < 0.002, f'{apart(molten, again):.4f}')
        vb.check(f'{cell}: the variants are on while held', melting(b) is True)
        rode = b.page(f'(async () => {{ const s = {D}.layerCtx().beacons; return [s.rode, s.members.length]; }})()')
        vb.check(f'{cell}: beacons ride the molten ground', rode[0] > 0, str(rode))
        set_again = still(b, 1.0)
        vb.check(f'{cell}: a melt that has set draws the land\'s own picture', apart(solid, set_again) < 0.002, f'{apart(solid, set_again):.4f}')
        after = still(b, None)
        vb.check(f'{cell}: the land wears its own materials again', melting(b) is False)
        vb.check(f'{cell}: and draws the same picture', apart(solid, after) < 0.002, f'{apart(solid, after):.4f}')

        # live: told `melt:on` it compiles ahead, then swaps in on a downbeat
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,melt:on{gpu}', settle=2.0)
        # (the compile takes what it takes; the beats then come only with drawn frames)
        ready = vb.poll(lambda: b.page(f'(async () => {D}.layerCtx().melt.probe().ready)()'), secs=600.0, every=2.0)
        vb.check(f'{cell}: a live page compiles the variants ahead', ready is True)
        on = vb.poll(lambda: melting(b), secs=600.0, every=1.0)
        vb.check(f'{cell}: a live page melts', on is True)
        probe = b.page(f"""(async () => {{ const p = {D}.layerCtx().melt.probe();
          window.__disposed = 0; for (const m of p.materials) m.addEventListener('dispose', () => window.__disposed++);
          window.__made = p.materials.length;
          window.__freed = new Set(); window.__own = p.originals.length;
          for (const m of p.originals) m.addEventListener('dispose', () => window.__freed.add(m));
          return [p.riders, p.materials.length, p.ready]; }})()""")
        vb.check(f'{cell}: with a variant for the rings and each flora draw', probe[0] > 4 and probe[1] == probe[0] + 3 and probe[2], str(probe))
        during = vb.poll(lambda: melting(b), secs=600.0, every=1.0)
        vb.check(f'{cell}: still molten at the teardown', during is True)
        b.page("(async () => { await __core.remount(); return 1; })()")
        freed = vb.poll(lambda: b.page('window.__disposed >= window.__made'), secs=20.0, every=0.5)
        vb.check(f'{cell}: remounting the theme frees every one', freed is True, str(b.page('[window.__disposed, window.__made]')))
        own = b.page('[window.__freed.size, window.__own]')
        vb.check(f'{cell}: and the flora\'s own materials with them', own[1] > 4 and own[0] == own[1], str(own))
        errs = [e for e in (b.errors if vb.engine == 'chromium' else b.collect_errors()) if 'favicon' not in e]
        bad = [x for x in b.page('window.__vg.logs') if x.startswith('error')]
        vb.check(f'{cell}: no page error', not errs and not bad, str((errs + bad)[:3]))
    finally:
        b.close()
        d.stop()

vb.done('voidgarden_melt.py')
