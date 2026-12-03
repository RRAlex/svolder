# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The underwater and mirror worlds in a browser (0.43.0 task 2.6). A cell is one engine at one tier (`webgl2`: the
stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer.
  the_underwater_world_is_the_sea   `world:underwater`: the driver says the world and that it hides the sky, the river
                               and the flora; the picture is water-coloured (green and blue over red) and is not the
                               ground's; no console error
  the_post_is_off_on_its_rung       with the budget's `wfx` rung given up (`hold` at its step) the world's post hook is the
                               identity and the picture is the plain composite (the same picture as the chain draws
                               with the hook set to the identity by hand); with the rung it is a hook of its own and
                               the picture differs from the plain one
  the_mirror_draws_the_land_twice   `world:mirror` with `wfx` shed (the plain mirror): the rows under the horizon
                               are the scene's and the rows over it their reflection: the picture is far more
                               symmetrical about the horizon than the ground's own, which is measured the same way;
                               with the rung the reflection is the rippled one (a different picture)
  dive_and_flip_are_continuous      `journey:dive` and `journey:flip`: the camera's place and orientation, step to step
                               of the page's frames, never jump (position steps within the flight's own speed and
                               turns within the flip's), and the journey ends by itself
Stills for looking: /tmp/svolder/2.6/stills.
Usage: python3 voidgarden_worlds_water.py chromium|firefox [webgl2,webgpu] [--only=<check function>]"""
import math
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
OUT = '/tmp/svolder/2.6/stills'
# the ladder step that has given up `wfx` (voidgarden_gpu.py's rung list: the fourth rung)
SHED = 4
WAIT = 400.0

SHOT = """const canvas = document.querySelector('#vg-scene'); const W = 160, H = 100;
  const shot = () => { const o = document.createElement('canvas'); o.width = W; o.height = H;
    const g = o.getContext('2d'); g.drawImage(canvas, 0, 0, W, H); return g.getImageData(0, 0, W, H).data; };
  const mean = (a) => { const m = [0, 0, 0]; for (let i = 0; i < a.length; i += 4) { m[0] += a[i]; m[1] += a[i + 1]; m[2] += a[i + 2]; }
    return m.map((v) => v / (a.length / 4)); };
  const diff = (a, c) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - c[i]) + Math.abs(a[i + 1] - c[i + 1]) + Math.abs(a[i + 2] - c[i + 2]); return s / (a.length / 4 * 3); };"""

# the world on show drawn as the chain draws it (one render, read at once), with its post hook as it stands and with
# the identity put in its place by hand
POST = f"""(async () => {{
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const {{ createV }} = await import(base + 'vj/state.js');
  const {{ IDENTITY }} = await import(base + 'worlds/index.js');
  const d = {DRIVER};
  d.freeze(); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0));
  const P = d.post(); const ctx = d.layerCtx();
  {SHOT}
  const draw = () => {{ P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); P.render(); return shot(); }};
  const own = ctx.world.post;
  const withHook = draw();
  ctx.world.post = IDENTITY; ctx.chain.applyWorld();
  const plain = draw();
  ctx.world.post = own; ctx.chain.applyWorld();
  return {{ identity: own === IDENTITY, hook: diff(withHook, plain), mean: mean(withHook) }}; }})()"""

# how far the picture is from its reflection about the horizon (the lower rows against the upper ones)
SYMMETRY = f"""(async () => {{
  const d = {DRIVER};
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const {{ createV }} = await import(base + 'vj/state.js');
  d.freeze(); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0));
  const P = d.post(); const ctx = d.layerCtx();
  {SHOT}
  P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); P.render();
  const px = shot();
  const cam = ctx.camera; const dir = new cam.position.constructor(); cam.getWorldDirection(dir);
  const h0 = 0.5 + (dir.y / Math.hypot(dir.x, dir.z)) / (2 * Math.tan(cam.fov * Math.PI / 360));
  const h = Math.min(0.72, Math.max(0.28, h0));
  // rows are y down: row r is at (r + 0.5) / H
  let sum = 0, n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, c = 0;
  for (let r = 0; r < H; r++) {{ const y = (r + 0.5) / H; if (y <= h + 0.03) continue;
    const m = Math.round(2 * h * H - r - 1); if (m < 0 || m >= H) continue;
    for (let x = 0; x < W; x++) {{ const a = (r * W + x) * 4, b = (m * W + x) * 4;
      sum += Math.abs(px[a] - px[b]) + Math.abs(px[a + 1] - px[b + 1]) + Math.abs(px[a + 2] - px[b + 2]); n += 3;
      const la = px[a] + px[a + 1] + px[a + 2], lb = px[b] + px[b + 1] + px[b + 2];
      sa += la; sb += lb; saa += la * la; sbb += lb * lb; sab += la * lb; c++; }} }}
  // the correlation of the lower rows' brightness with their mirrored upper rows': the tint and the fade of the rich
  // reflection scale the picture but keep its shape, so it stays high while a ground's is low
  const va = saa / c - (sa / c) ** 2, vb = sbb / c - (sb / c) ** 2;
  const corr = c ? (sab / c - (sa / c) * (sb / c)) / Math.sqrt(Math.max(va * vb, 1e-9)) : null;
  return {{ h, rows: n / (3 * W), asym: n ? sum / n : null, corr, mean: mean(px) }}; }})()"""

REC = """(() => { window.__cam = []; const d = __core.theme.driver;
  window.__vgSteps.addEventListener('step', (e) => { const s = e.detail, V = s.vj; const c = d.layerCtx().camera;
    const m = c.matrixWorld.elements;
    window.__cam.push({ j: V.journey.kind, k: V.journey.k, dt: s.dt ?? null, t: s.t ?? s.time ?? null,
      p: [m[12], m[13], m[14]], up: [m[4], m[5], m[6]], f: [-m[8], -m[9], -m[10]] }); });
  return 1; })()"""


def start(b, d, words, cell, step=None):
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    if step is not None:
        b.page(f'{DRIVER}.hold({step}, 60)')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0)


def the_underwater_world_is_the_sea(b, d, cell):
    os.makedirs(OUT, exist_ok=True)
    check(f'[{cell}] world:underwater: the scene is on the {cell} tier and drew', start(b, d, 'world:underwater', cell))
    world = b.page(f'{DRIVER}.perf().world')
    check(f'[{cell}] world:underwater shows the underwater world hiding the sky, the river and the flora',
          bool(world) and world['kind'] == 'underwater' and sorted(world['off']) == ['flora', 'river', 'sky'], world)
    sea = b.page(f"(async () => {{ const f = await {DRIVER}.frame(7, 20); return {{ mean: f.mean, lit: f.lit }}; }})()")
    with open(f'{OUT}/underwater-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())
    start(b, d, 'world:ground', cell)
    ground = b.page(f"(async () => {{ const f = await {DRIVER}.frame(7, 20); return {{ mean: f.mean, lit: f.lit }}; }})()")
    r, g, bl = sea['mean']
    check(f'[{cell}] the picture is water-coloured (green and blue over red)', g > r * 1.2 and bl > r * 1.2, sea)
    check(f'[{cell}] it is not the ground\'s picture', abs(sea['mean'][1] - ground['mean'][1]) > 1.0 or sea['lit'] != ground['lit'], [sea, ground])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_post_is_off_on_its_rung(b, d, cell):
    check(f'[{cell}] wfx shed: the scene is on the {cell} tier and drew', start(b, d, 'world:underwater', cell, SHED))
    shed = b.page(POST)
    check(f'[{cell}] wfx shed: the world\'s post hook is the identity and the picture is the plain composite',
          shed['identity'] and shed['hook'] < 1.0, shed)
    check(f'[{cell}] with the rung given up the world is still the sea', shed['mean'][1] > shed['mean'][0], shed)
    check(f'[{cell}] wfx on: the scene is on the {cell} tier and drew', start(b, d, 'world:underwater', cell, 0))
    on = b.page(POST)
    check(f'[{cell}] wfx on: the world has a post hook of its own and it changes the picture', not on['identity'] and on['hook'] > 3.0, on)
    with open(f'{OUT}/underwater-post-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_mirror_draws_the_land_twice(b, d, cell):
    check(f'[{cell}] world:ground: the scene is on the {cell} tier and drew', start(b, d, 'world:ground', cell, SHED))
    ground = b.page(SYMMETRY)
    check(f'[{cell}] world:mirror: the scene is on the {cell} tier and drew', start(b, d, 'world:mirror', cell, SHED))
    world = b.page(f'{DRIVER}.perf().world')
    check(f'[{cell}] world:mirror shows the mirror world and hides nothing', bool(world) and world['kind'] == 'mirror' and world['off'] == [], world)
    plain = b.page(SYMMETRY)
    with open(f'{OUT}/mirror-plain-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())
    ok = ground['asym'] is not None and plain['asym'] is not None and plain['rows'] > 5
    check(f'[{cell}] the picture is far more symmetrical about the horizon than the ground\'s (rows {ground["rows"] if ok else None})',
          ok and plain['corr'] > ground['corr'] + 0.2 and plain['asym'] < 0.6 * ground['asym'], [ground, plain])
    check(f'[{cell}] wfx on: the scene is on the {cell} tier and drew', start(b, d, 'world:mirror', cell, 0))
    rich = b.page(SYMMETRY)
    with open(f'{OUT}/mirror-rich-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())
    check(f'[{cell}] with the rung the reflection is the rippled, tinted one (still a mirror, but not the plain one)',
          rich['corr'] is not None and rich['corr'] > ground['corr'] + 0.2 and abs(rich['asym'] - plain['asym']) > 0.05, [ground, plain, rich])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def dive_and_flip_are_continuous(b, d, cell):
    for word, turn in (('dive', False), ('flip', True)):
        check(f'[{cell}] journey:{word}: the scene is on the {cell} tier and drew', start(b, d, f'journey:{word}', cell))
        b.page(f'{DRIVER}.hold(0, 60)')
        b.page(REC)

        def over():
            recs = b.page('window.__cam') or []
            seen = [n for n, r in enumerate(recs) if r['j'] == word]
            return bool(seen) and recs[-1]['j'] != word and len(recs) > seen[0] + 3

        poll(over, WAIT, 0.5)
        recs = b.page('window.__cam') or []
        seen = [n for n, r in enumerate(recs) if r['j'] == word]
        check(f'[{cell}] journey:{word}: it runs and ends by itself', bool(seen) and recs[-1]['j'] != word, len(recs))
        if not seen:
            continue
        span = recs[max(0, seen[0] - 1):seen[-1] + 2]
        # the camera is read from the last render and the step events come at their own pace, so one pair of records
        # can be two steps apart in the camera and one in the clock: the rates are taken over pairs at least a tenth of
        # a second apart in the page's own clock
        worst, turn_worst = 0.0, 0.0
        timed = [r for r in span if isinstance(r.get('t'), (int, float))]
        for n, a in enumerate(timed):
            c = next((r for r in timed[n + 1:] if r['t'] - a['t'] >= 0.1), None)
            if c is None:
                break
            span_s = c['t'] - a['t']
            dist = sum((x - y) ** 2 for x, y in zip(a['p'], c['p'])) ** 0.5
            worst = max(worst, dist / (span_s * 30))
            dots = [min(1.0, max(-1.0, sum(x * y for x, y in zip(a[key], c[key])))) for key in ('up', 'f')]
            turn_worst = max(turn_worst, max(math.acos(v) / (span_s * 30) for v in dots))
        check(f'[{cell}] journey:{word}: the rates read real camera records ({len(timed)} timed)', len(timed) > 3, len(timed))
        check(f'[{cell}] journey:{word}: the camera moves at most 2 units a 30th of a second ({worst:.2f})', worst < 2.0, worst)
        check(f'[{cell}] journey:{word}: it turns at most {"0.25" if turn else "0.1"} rad a 30th of a second ({turn_worst:.3f})',
              turn_worst < (0.25 if turn else 0.1), turn_worst)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        for step in (the_underwater_world_is_the_sea, the_post_is_off_on_its_rung, the_mirror_draws_the_land_twice,
                     dive_and_flip_are_continuous):
            if ONLY is None or ONLY == step.__name__:
                step(b, d, cell)
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one in CELLS:
    one_cell(one)
vb.done('voidgarden_worlds_water.py')
