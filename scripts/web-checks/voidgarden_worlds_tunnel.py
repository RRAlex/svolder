# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's tunnel world in a browser. A cell is one engine at one tier (`webgl2`: the
stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer.
  the_vertex_function_is_the_mirror
                               the tube's vertex hook, read back through a float render target at three depths (a rib's
                               crest and trough, one between) over the whole circumference and past it, with the land's
                               height from 0 to 30, equals the JS mirror `bendOf` within 0.01 units
  the_tunnel_draws_and_the_hooks_are_stable
                               `?vg-debug=world:tunnel`: the driver says the tunnel hides the river, flora, beacons, marks and objects,
                               the picture is lit (the tube fills the view: no sky above the floor line), differs from
                               the ground's and has no console error; a second still reuses the same hook functions
  the_tunnel_is_dark_with_its_own_lights
                               the picture (the tunnel without its fill, `fill:off`) is dark (mean brightness under 90 of 255, its foot under 70): the walls
                               carry the lamps' light, not the land's sun
  the_windows_show_the_outside_through_the_wall
                               `tubewin:on` differs from `tubewin:off` (the wall opens onto the sky and land outside), and a hex and
                               a flower section differ from the round one, each without a console error
Stills for looking: $WEB_CHECK_SHOTS or target/web-checks/stills/worlds_tunnel.
Usage: python3 voidgarden_worlds_tunnel.py chromium|firefox [webgl2,webgpu] [--only=<check function>]"""
import io
import json
import os
import sys
import time

from PIL import Image, ImageChops, ImageStat

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
OUT = common.stills('worlds_tunnel')

ONE_FRAME = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const f = await d.frame(7, 20);
  return {{ mean: f.mean, luma: f.luma, lit: f.lit }}; }})()"""

MIRROR = f"""(async () => {{
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const tube = await import(base + 'worlds/tunnel.js');
  const shapeMod = await import(base + 'worlds/tunnel-shape.js');
  const d = {DRIVER};
  d.freeze(); d.hold(0, 60);
  await d.still(7, 20);
  await new Promise((r) => setTimeout(r, 0));
  const ctx = d.layerCtx(); const {{ S, T }} = ctx;
  const hook = ctx.world.vertex;
  const U = hook.uniforms;
  const ph = {{ p1: U.p1.value, p2: U.p2.value }}, axis = U.axisY.value, ax = U.axisX.value;
  const out = {{ identity: !U, axis, ax, worst: 0, count: 0, bad: 0, clamped: 0, tubeBand: 0, byForm: {{}} }};
  if (!U) return out;
  const N = 64, OFF = 1000;
  // every section form, and the flower with the bend and a kick ring on, each against the JS mirror
  // (the last: a turn of the bend half way up its ramp at the sampled depth, and a ring on it)
  const cases = [['round', 0, 0], ['square', 0, 0], ['hex', 0, 0], ['flower', 0, 0], ['flower+bend+ring', 1, 1]];
  for (const [name, turn, ring] of cases) for (const z0 of [-3000, -3000 + tube.TUBE.ribEvery / 2, -3017.3]) {{
    const shape = shapeMod.createShape();
    shape.reset(7);
    shape.force(name.split('+')[0]);
    shape.rampN = turn ? 1 : 0;
    shape.bend0 = 0.2;
    shape.rampZ[0] = z0 + shapeMod.BEND.ramp / 2;
    shape.rampD[0] = turn ? 0.8 : 0;
    shape.ringZ[0] = z0 - 3; shape.ringE[0] = ring;
    U.formW.value.set(shape.w[0], shape.w[1], shape.w[2], shape.w[3]);
    U.bendP.value.set(shape.bend0, shape.rampZ[0], shape.rampD[0], 0);
    U.bendQ.value.set(shape.rampZ[1], shape.rampD[1], 0, 0);
    U.ringZ.value.set(shape.ringZ[0], shape.ringZ[1], shape.ringZ[2], 0);
    U.ringE.value.set(shape.ringE[0], shape.ringE[1], shape.ringE[2], 0);
    const before = out.worst;
    out.worst = 0;
    const uv = S.uv();
    const x = S.float(tube.tubePath(z0, ph, shape.bendAt(z0)) + ax - 60).add(uv.x.mul(120));
    const h = uv.y.mul(30);
    const p = hook(S.vec3(x, h, S.float(z0)));
    const m = new T.MeshBasicNodeMaterial();
    m.colorNode = S.vec4(p.x.add(OFF), p.y.add(OFF), x.add(OFF), h);  // (a target keeps no negative)
    m.transparent = true; m.blending = T.NoBlending;
    const scene = new T.Scene();
    scene.add(new T.Mesh(new T.PlaneGeometry(2, 2), m));
    const rt = new T.RenderTarget(N, N, {{ type: T.FloatType }});
    ctx.gpu.renderer.setRenderTarget(rt);
    ctx.gpu.renderer.render(scene, new T.OrthographicCamera(-1, 1, 1, -1, -1, 1));
    ctx.gpu.renderer.setRenderTarget(null);
    const raw = await ctx.gpu.renderer.readRenderTargetPixelsAsync(rt, 0, 0, N, N);
    const o = [0, 0, 0];
    for (let i = 0; i < N * N; i++) {{
      const q = i * 4;
      tube.bendOf(o, raw[q + 2] - OFF, raw[q + 3], z0, axis, ph, ax, shape);
      const e = Math.max(Math.abs(o[0] - (raw[q] - OFF)), Math.abs(o[1] - (raw[q + 1] - OFF)));
      if (!(e < 1e9)) {{ out.bad++; continue; }}
      out.count++;
      out.worst = Math.max(out.worst, e);
      if (Math.abs(raw[q + 2] - OFF - tube.tubePath(z0, ph, shape.bendAt(z0)) - ax) > Math.PI * tube.TUBE.arc) out.clamped++;
    }}
    out.byForm[name] = Math.max(out.byForm[name] ?? 0, out.worst);
    out.worst = Math.max(before, out.worst);
    rt.dispose(); m.dispose();
  }}
  U.formW.value.set(1, 0, 0, 0); U.bendP.value.set(0, 0, 0, 0); U.bendQ.value.set(0, 0, 0, 0); U.ringE.value.set(0, 0, 0, 0);
  return out; }})()"""

LOOK = f"""(async () => {{
  const d = {DRIVER}; d.freeze(); d.hold(0, 60); await d.still(7, 20);
  await new Promise((r) => setTimeout(r, 0));
  const ctx = d.layerCtx();
  const first = [ctx.world.vertex, ctx.world.colour];
  await d.still(7, 24);
  await new Promise((r) => setTimeout(r, 0));
  return {{ same: first[0] === ctx.world.vertex && first[1] === ctx.world.colour,
    ids: [typeof first[0], typeof first[1]] }}; }})()"""


def regions(png):
    """The mean brightness (0 to 255) of the roof, the middle, the floor and the whole of a screenshot."""
    im = Image.open(io.BytesIO(png)).convert('L')
    w, h = im.size

    def area(x0, y0, x1, y1):
        c = im.crop((int(w * x0), int(h * y0), int(w * x1), int(h * y1)))
        return ImageStat.Stat(c).mean[0]
    return {'roof': area(0.15, 0.0, 0.85, 0.12), 'centre': area(0.4, 0.4, 0.6, 0.6),
            'floor': area(0.15, 0.85, 0.85, 1.0), 'whole': area(0, 0, 1, 1)}


def settled_look(b, cap=10.0):
    """Read LOOK and a shot until two reads agree within 1 on every region, so the judged picture is not a transient
    WebGPU frame. The cap (seconds) counts from the first read, so there are always at least two. Returns the last read,
    its png, the reads taken and whether two agreed."""
    end = None
    prev, reads = None, []
    while True:
        r = b.page(LOOK)
        png = b.shot()
        r.update(regions(png))
        reads.append([round(r[k], 2) for k in ('roof', 'centre', 'floor', 'whole')])
        if prev is not None and all(abs(r[k] - prev[k]) <= 1 for k in ('roof', 'centre', 'floor', 'whole')):
            return r, png, reads, True
        if end is None:
            end = time.monotonic() + cap
        elif time.monotonic() > end:
            return r, png, reads, False
        prev = dict(r)
        b.sleep(0.5)


def start(b, d, words, cell):
    # the land tube: half the seeds are the sponge corridor otherwise (voidgarden_sponge.py has its own checks)
    load(b, d, f'?theme=voidgarden&vg-debug={words},tube:land')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)


def the_vertex_function_is_the_mirror(b, d, cell):
    check(f'[{cell}] world:tunnel: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel', cell))
    r = b.page(MIRROR)
    check(f'[{cell}] the tunnel sets the vertex hook (not the identity)', not r['identity'], r)
    check(f'[{cell}] the vertex function equals the mirror within 0.01 u over {r["count"]} points '
          f'({r["clamped"]} past the circumference)', r['count'] >= 15 * 64 * 64 - 16 and r['bad'] == 0 and r['worst'] < 0.01 and r['clamped'] > 200, r)
    for form, worst in r['byForm'].items():
        check(f'[{cell}] the_vertex_function_is_the_mirror: {form} within 0.01 u (worst {worst:.5f})', worst < 0.01, r['byForm'])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_tunnel_draws_and_the_hooks_are_stable(b, d, cell):
    os.makedirs(OUT, exist_ok=True)
    check(f'[{cell}] world:tunnel: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel', cell))
    world = b.page(f'{DRIVER}.perf().world')
    check(f'[{cell}] the driver says the tunnel hides the river, flora, beacons, marks and objects',
          bool(world) and world['kind'] == 'tunnel' and world['off'] == ['river', 'flora', 'beacons', 'marks', 'objects'], world)
    tube = b.page(ONE_FRAME)
    r, png, reads, settled = settled_look(b)
    print(f'[{cell}] settled reads (roof, centre, floor, whole): {reads}')
    check(f'[{cell}] the tunnel\'s picture settles (two reads agree within 1)', settled, reads)
    with open(f'{OUT}/tunnel-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(png)
    check(f'[{cell}] the picture is lit (the tube fills the view)', tube['lit'] > 2000 and r['whole'] > 6, [tube, r])
    check(f'[{cell}] the hooks are the same functions for a second still', r['same'] and r['ids'] == ['function', 'function'], r)
    check(f'[{cell}] the roof is not the sky: it is darker than the middle of the view ahead',
          r['roof'] < r['centre'] + 40, r)
    b.goto(f'{d.url}?theme=voidgarden&vg-debug=world:ground', settle=1.0)
    start(b, d, 'world:ground', cell)
    ground = b.page(ONE_FRAME)
    check(f'[{cell}] the tunnel\'s frame differs from the ground\'s', tube['lit'] != ground['lit'] or abs(tube['luma'] - ground['luma']) > 0.5,
          [tube, ground])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_tunnel_is_dark_with_its_own_lights(b, d, cell):
    # the atmosphere pinned off: the blacklight, one of the two the tunnel takes, glows in the tube on
    # some visits and is the blacklight's look, not the tube's own dark
    check(f'[{cell}] world:tunnel,fill:off,atmo:none: the scene is on the {cell} tier and drew',
          start(b, d, 'world:tunnel,fill:off,atmo:none', cell))
    r, _png, reads, settled = settled_look(b)
    print(f'[{cell}] settled reads (roof, centre, floor, whole): {reads}')
    check(f'[{cell}] the dark tube\'s picture settles (two reads agree within 1): no settled read otherwise', settled, reads)
    check(f'[{cell}] the tube is dark with its own lights (mean brightness under 90 of 255, the walls at the foot of the view under 70)',
          r['whole'] < 90 and r['floor'] < 70, [r, reads])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_windows_show_the_outside_through_the_wall(b, d, cell):
    """`tubewin:on` against `tubewin:off`: the same seed, still and section form, the pixels differ where the walls open onto the
    sky and land outside (and the forms' words draw too), and no console error."""
    os.makedirs(OUT, exist_ok=True)
    shots = {}
    for words in ('world:tunnel,tubeform:round,tubewin:off', 'world:tunnel,tubeform:round,tubewin:on',
                  'world:tunnel,tubeform:hex,tubewin:off', 'world:tunnel,tubeform:flower,tubewin:off'):
        check(f'[{cell}] {words}: the scene is on the {cell} tier and drew', start(b, d, words, cell))
        b.page(ONE_FRAME)
        r, png, reads, settled = settled_look(b)
        shots[words] = png
        with open(f'{OUT}/tubewin-{vb.engine}-{cell}-{words.split(",", 1)[1].replace(":", "_").replace(",", "-")}.png', 'wb') as f:
            f.write(png)
        found = vb.logs(b)
        check(f'[{cell}] {words}: no console error or warning, no CSP violation, no page error', found == [], found[:4])

    def differs(a, c):
        ia = Image.open(io.BytesIO(a)).convert('L').resize((320, 200))
        ic = Image.open(io.BytesIO(c)).convert('L').resize((320, 200))
        diff = ImageChops.difference(ia, ic)
        return sum(1 for v in diff.getdata() if v > 12) / (320 * 200)
    off, on = shots['world:tunnel,tubeform:round,tubewin:off'], shots['world:tunnel,tubeform:round,tubewin:on']
    dw = differs(off, on)
    check(f'[{cell}] the_windows_show_the_outside_through_the_wall: tubewin:on differs from tubewin:off in {dw * 100:.2f} % of the pixels', dw > 0.004, dw)
    for name in ('hex', 'flower'):
        df = differs(off, shots[f'world:tunnel,tubeform:{name},tubewin:off'])
        check(f'[{cell}] tubeform:{name} draws a different section from round ({df * 100:.2f} % of the pixels)', df > 0.01, df)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        for step in (the_vertex_function_is_the_mirror, the_tunnel_draws_and_the_hooks_are_stable,
                     the_tunnel_is_dark_with_its_own_lights, the_windows_show_the_outside_through_the_wall):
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
vb.done('voidgarden_worlds_tunnel.py')
