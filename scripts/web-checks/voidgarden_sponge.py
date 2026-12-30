# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The sponge corridor in a browser: the tunnel world's second kind (a section carved out of a lattice of Menger sponges, one
full-screen raymarch pass that writes depth). A cell is one engine at one tier (`webgl2`: the stock browser; `webgpu`: the
engine's WebGPU switches); every cell is the software renderer.
  the_sponge_draws_and_differs_from_the_land_tube
                               `world:tunnel,tube:sponge` draws on its tier, hides the land, is lit and differs from `tube:land`, has no
                               console error, and a still of the seed is the same twice
  the_sponge_writes_depth
                               a bright quad 4 units ahead covers the picture and one 120 or 200 units behind the walls is hidden by them (it shows
                               in full with the corridor's pass left out): the pass writes depth the scene's other draws test against (the air pass
                               reads the same depth: it is the post chain's scene depth, tsl/shafts.js)
  the_sections_differ_and_the_steps_follow_the_tier
                               the four `spongeform:` words draw four different corridors on the same seed (one weight set to 1), and the pass's steps follow the tier
  the_steps_follow_the_ladders_backdrop_share
                               held at the ladder's rungs the corridor takes 64 steps at the share 1, 40 at 0.75 and 24 at 0.5 (read from the uniform the pass
                               draws with) and is lit across the picture with no hole, on the tier's own budget; past the backdrop's last share the live visit
                               builds the land tube
  a_still_picks_from_its_own_budget
                               a still of a sponge seed is the same picture whatever step the live budget is held at before it
  a_visit_leaves_no_render_objects
                               seven sponge visits (the world made ahead and taken, then left) never leave the renderer more render objects than the first left
                               (without the VJ's effects: the melting ground's materials are made ahead once, after 90 draws, and stay)
                               (the hero's LineSegments, shown with its forms, are one object that rightly comes and goes: the webgpu count dips by one on a visit)
Stills for looking: $WEB_CHECK_SHOTS or target/web-checks/stills/sponge (sponge-<engine>-<cell>-<name>.png).
Usage: python3 voidgarden_sponge.py chromium|firefox [webgl2,webgpu] [--only=<check function>]"""
import io
import os
import sys
import time

from PIL import Image

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
OUT = common.stills('sponge')

ONE_FRAME = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const f = await d.frame(7, 20);
  return {{ mean: f.mean, luma: f.luma, lit: f.lit, places: f.places }}; }})()"""

# the sponge's mesh and numbers, read from the scene
INFO = f"""(async () => {{ const d = {DRIVER}; const ctx = d.layerCtx();
  let mesh = null; ctx.scene.traverse((o) => {{ if (o.userData && o.userData.U) mesh = o; }});
  const w = d.perf().world;
  return {{ world: w, tube: ctx.terrain && ctx.terrain.tube ? ctx.terrain.tube.a : null,
    mesh: Boolean(mesh), steps: mesh ? mesh.userData.U.dyn.value.y : null, forms: mesh ? mesh.userData.U.forms.value.toArray() : null,
    shape: mesh ? mesh.userData.U.shape.value.toArray() : null }}; }})()"""

# a quad far behind the corridor and one close in front, the scene rendered as it stands (after a still, nothing rebuilt) into a small
# target without the post chain: the first shows only where the ray escapes, the second everywhere; `hide` leaves the corridor's pass out
QUAD = f"""(async (where, hide) => {{ const d = {DRIVER}; const ctx = d.layerCtx(); const {{ T }} = ctx;
  d.freeze(); d.hold(0, 60); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0));
  const hidden = [];
  if (hide) ctx.scene.traverse((o) => {{ if (o.userData && o.userData.U) {{ o.visible = false; hidden.push(o); }} }});
  const q = new T.Mesh(new T.PlaneGeometry(4000, 4000), new T.MeshBasicMaterial({{ color: 0xff0000, side: T.DoubleSide }}));
  q.frustumCulled = false; q.layers.set(0);
  const c = ctx.camera;
  const dir = new T.Vector3(); c.getWorldDirection(dir);
  q.position.copy(c.position).addScaledVector(dir, where); q.lookAt(c.position);
  ctx.scene.add(q);
  const px = await ctx.gpu.read(ctx.scene, c, ctx.gpu.target(160, 100));
  ctx.scene.remove(q); q.geometry.dispose(); q.material.dispose();
  for (const o of hidden) o.visible = true;
  let r = 0, g = 0, bl = 0; const n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) {{ r += px[i]; g += px[i + 1]; bl += px[i + 2]; }}
  return {{ mean: [r / n, g / n, bl / n] }}; }})"""

# the budget held at its first rung (the full-resolution share) and three live draws made at it: the auto budget steps the share down when a
# software renderer's frames run slow, so the steps uniform is read only after this
HOLD_TOP = f"""(async () => {{ const d = {DRIVER}; d.hold(0, 60); const n = d.perf().draws; const t0 = performance.now();
  while (d.perf().draws < n + 3 && performance.now() - t0 < 40000) await new Promise((r) => setTimeout(r, 100));
  return 1; }})()"""

SHOT = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0)); return 1; }})()"""


def start(b, d, words, cell):
    # no mood over the walls: the seed's own changes how bright they are
    load(b, d, f'?theme=voidgarden&vg-debug={words},atmo:none')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)


def red_share(png):
    im = Image.open(io.BytesIO(png)).convert('RGB')
    px = im.load()
    w, h = im.size
    n = 0
    for y in range(0, h, 4):
        for x in range(0, w, 4):
            r, g, bl = px[x, y]
            if r - max(g, bl) > 100:
                n += 1
    return n / ((w // 4) * (h // 4))


def bare_shot(b):
    """The picture without the debug panel, which lies over a third of it."""
    b.page("document.getElementById('vg-debug')?.style.setProperty('display', 'none')")
    return b.shot()


def settle_shot(b):
    b.page(SHOT)
    return bare_shot(b)


def the_sponge_draws_and_differs_from_the_land_tube(b, d, cell):
    os.makedirs(OUT, exist_ok=True)
    check(f'[{cell}] world:tunnel,tube:sponge: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel,tube:sponge', cell))
    info = b.page(INFO)
    check(f'[{cell}] the sponge is the visit: the driver says the tunnel hides the land too, the corridor\'s mesh is in the scene (steps {info["steps"]}, tube {info["tube"]})',
          bool(info['world']) and info['world']['kind'] == 'tunnel' and 'land' in info['world']['off'] and info['mesh'] and info['tube'] == 5.2, info)
    sponge = b.page(ONE_FRAME)
    again = b.page(ONE_FRAME)
    png = settle_shot(b)
    with open(f'{OUT}/sponge-{vb.engine}-{cell}-still.png', 'wb') as f:
        f.write(png)
    # without the corridor's mesh the share is under 0.01
    check(f'[{cell}] the corridor is lit (the walls fill the view: {lit_share(png):.2f} of the picture)', lit_share(png) > 0.8, sponge)
    check(f'[{cell}] a still of the seed is the same twice (same lit places)', sponge['places'] == again['places'] and sponge['lit'] == again['lit'], [sponge, again])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    check(f'[{cell}] world:tunnel,tube:land: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel,tube:land', cell))
    land_info = b.page(INFO)
    land = b.page(ONE_FRAME)
    check(f'[{cell}] the land tube is untouched: it hides no land and has no corridor mesh', land_info['world']['off'] == ['river', 'flora', 'beacons', 'marks', 'objects'] and not land_info['mesh'], land_info)
    check(f'[{cell}] the sponge differs from the land tube ({sponge["lit"]} against {land["lit"]} lit, luma {sponge["luma"]} against {land["luma"]})',
          sponge['places'] != land['places'] and (sponge['lit'] != land['lit'] or abs(sponge['luma'] - land['luma']) > 0.5), [sponge, land])


def redness(f):
    """How red the picture is: the mean red over the mean of green and blue (0 to 255)."""
    return f['mean'][0] - (f['mean'][1] + f['mean'][2]) / 2


def the_sponge_writes_depth(b, d, cell):
    check(f'[{cell}] world:tunnel,tube:sponge: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel,tube:sponge', cell))
    base = b.page(ONE_FRAME)
    rows = {}
    for dist in (4, 120, 200):
        rows[dist] = (redness(b.page(QUAD + f'({dist}, false)')), redness(b.page(QUAD + f'({dist}, true)')))
    r0 = redness(base)
    print(f'[{cell}] redness (corridor {r0:.1f}); distance: with the pass, with the pass left out: {rows}')
    check(f'[{cell}] a quad 4 units ahead covers the corridor (redness {rows[4][0]:.1f}), as depth testing says', rows[4][0] > 60 and rows[4][0] > r0 + 50, rows)
    for dist in (120, 200):
        with_pass, without = rows[dist]
        check(f'[{cell}] a quad {dist} units behind the farthest walls is hidden by them (redness {with_pass:.1f}, against {without:.1f} with the pass left out)',
              without > 40 and with_pass < 0.2 * without, rows)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_sections_differ_and_the_steps_follow_the_tier(b, d, cell):
    seen = {}
    for form in ('round', 'square', 'hex', 'flower'):
        check(f'[{cell}] world:tunnel,spongeform:{form}: drew', start(b, d, f'world:tunnel,spongeform:{form}', cell))
        b.page(HOLD_TOP)
        info = b.page(INFO)
        seen[form] = (b.page(ONE_FRAME), info)
        png = settle_shot(b)
        with open(f'{OUT}/sponge-{vb.engine}-{cell}-{form}.png', 'wb') as f:
            f.write(png)
    places = {k: v[0]['places'] for k, v in seen.items()}
    check(f'[{cell}] four forms are four different corridors on one seed ({[v[0]["lit"] for v in seen.values()]} lit)', len(set(places.values())) == 4, places)
    onehot = {k: v[1]['forms'] for k, v in seen.items()}
    want = {'round': [1, 0, 0, 0], 'square': [0, 1, 0, 0], 'hex': [0, 0, 1, 0], 'flower': [0, 0, 0, 1]}
    check(f'[{cell}] the word holds one form (the weights are one-hot)', all(abs(a - c) < 1e-6 for k in want for a, c in zip(onehot[k], want[k])), onehot)
    steps = {v[1]['steps'] for v in seen.values()}
    check(f'[{cell}] the steps follow the tier (the full-resolution share takes 64: {steps})', steps == {64}, steps)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def ladder_rungs(b):
    """The rungs of the live budget's ladder: [step, back, rings] for each step held in turn (the page holds one at a time)."""
    return b.page(f"""(() => {{ const d = {DRIVER}; const n = d.perf().rungs; const out = [];
      for (let i = 0; i <= n; i++) {{ d.hold(i, 60); const p = d.perf(); out.push([i, p.back, p.rings]); }}
      d.hold(0, 60); return out; }})()""")


def lit_share(png):
    im = Image.open(io.BytesIO(png)).convert('L')
    px = im.load()
    w, h = im.size
    n = lit = 0
    for y in range(0, h, 6):
        for x in range(0, w, 6):
            n += 1
            if px[x, y] > 10:
                lit += 1
    return lit / n


STEP_SHOT = f"""(async (step, seed = 7) => {{ const d = {DRIVER}; d.freeze(); d.hold(step, 60); await d.still(seed, 20); await new Promise((r) => setTimeout(r, 0)); return 1; }})"""


def the_steps_follow_the_ladders_backdrop_share(b, d, cell):
    check(f'[{cell}] world:tunnel,tube:sponge: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel,tube:sponge', cell))
    rungs = ladder_rungs(b)
    # the first rung of each share the sponge is drawn at, and the last rung with the rings above their last step
    first = {}
    for step, back, rings in rungs:
        if rings > 0.4 + 1e-6 and back not in first:
            first[back] = step
    last_sponge = max(step for step, back, rings in rungs if rings > 0.4 + 1e-6 and back >= 0.5)
    land = next(step for step, back, rings in rungs if rings <= 0.4 + 1e-6)
    print(f'[{cell}] ladder: {len(rungs)} rungs, the first rung of each share {first}, the last sponge rung {last_sponge}, the first land-tube rung {land}')
    want = {1: 64, 0.75: 40, 0.5: 24}
    shares = {}
    for back, steps in want.items():
        step = first[back] if back != 0.5 else last_sponge
        png = None
        b.page(STEP_SHOT + f'({step})')
        info = b.page(INFO)
        png = bare_shot(b)
        with open(f'{OUT}/sponge-{vb.engine}-{cell}-share{int(back * 100)}.png', 'wb') as f:
            f.write(png)
        shares[back] = lit_share(png)
        check(f'[{cell}] held at the share {back} (rung {step}) the pass takes {steps} steps (the uniform reads {info["steps"]}) and is the corridor',
              info['steps'] == steps and info['mesh'] and info['world']['kind'] == 'tunnel', info)
    print(f'[{cell}] lit share of the picture at shares 1, 0.75, 0.5: {shares}')
    check(f'[{cell}] no hole at the fewer steps: the corridor is lit across the picture at 0.75 and 0.5 as at 1 ({shares})',
          all(v > 0.5 and v > shares[1] - 0.25 for v in shares.values()), shares)
    # past the backdrop's last share a visit is the land tube
    # a seed the pick makes the sponge (11), built at the rung before it and at it: the corridor, then the land tube (no `tube:` word forces one)
    check(f'[{cell}] world:tunnel: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel', cell))
    b.page(STEP_SHOT + f'({land - 1}, 11)')
    before = b.page(INFO)
    b.page(STEP_SHOT + f'({land}, 12)')
    b.page(STEP_SHOT + f'({land}, 11)')
    info = b.page(INFO)
    check(f'[{cell}] seed 11 at rung {land - 1} is the corridor and at the rung {land} (the rings at their last step) the land tube: no corridor mesh, the land shown',
          before['mesh'] and not info['mesh'] and 'land' not in info['world']['off'], [before, info])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def a_still_picks_from_its_own_budget(b, d, cell):
    # the tunnel at seed 11 is the sponge by the seed's pick; the live budget is held at a rung with the rings at their last step (the land
    # tube for a live build), then back at the top: the still, which reads its own budget, is the same picture
    check(f'[{cell}] world:tunnel: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel', cell))
    rungs = ladder_rungs(b)
    land = next(step for step, back, rings in rungs if rings <= 0.4 + 1e-6)
    # the live loop keeps drawing at the held rung (three draws) before the still is made: its frames are the last the pick could have read
    frame = f"""(async (step, seed) => {{ const d = {DRIVER}; d.hold(step, 60); const n = d.perf().draws; const t0 = performance.now();
      while (d.perf().draws < n + 3 && performance.now() - t0 < 40000) await new Promise((r) => setTimeout(r, 100));
      const f = await d.frame(seed, 20);
      return {{ lit: f.lit, places: f.places, luma: f.luma }}; }})"""
    a = b.page(frame + '(0, 11)')
    low = b.page(frame + f'({land}, 11)')
    again = b.page(frame + '(0, 11)')
    other = b.page(frame + '(0, 7)')
    check(f'[{cell}] a still of seed 11 is the same after the live budget was held at rung {land}, and after a still of another seed (lit {a["lit"]}, {low["lit"]}, {again["lit"]})',
          a['places'] == low['places'] == again['places'] and a['lit'] == low['lit'] == again['lit'], [a, low, again])
    check(f'[{cell}] and it is the sponge (seed 7 is the land tube and differs: lit {a["lit"]} against {other["lit"]})', a['places'] != other['places'], [a, other])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


VISITS = f"""(async (rounds) => {{
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const {{ createGpu }} = await import(base + 'gpu.js');
  const {{ createLayers }} = await import(base + 'layers.js');
  const {{ createV }} = await import(base + 'vj/state.js');
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({{ canvas }}); gpu.size(W, H);
  const layers = createLayers(gpu, {{ seed: 7 }});
  layers.list.find((l) => l.name === 'atmosphere').force('none');
  const baseU = {{ time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 }};
  const cam = {{ x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 }};
  const director = {{ groove: {{ kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }}, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 }};
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {{}}) => ({{ t: 3, dt: 0.1, cam, budget: {{ grit: true, bloom2: true, q: 1, wfx: true, vjfx: false, back: 1, rings: 1 }}, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: {{ ...baseU, ...(o.u || {{}}) }} }});
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const count = () => gpu.renderer._objects._renderObjects.size;
  layers.update(frame({{ dt: 0.05 }}));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  const run = async (n) => {{ for (let i = 0; i < n; i++) {{ layers.update(frame()); layers.draw(); await tick(); }} }};
  await run(3);
  const sizes = [];
  const kinds = [];
  for (let r = 0; r < rounds; r++) {{
    const seed = 30 + r;
    // made ahead, then taken (the staged mesh retires), drawn past the linger, then left for the ground
    layers.update(frame({{ dt: 0 }})); layers.prepare('tunnel', seed);
    const gate = performance.now();
    while (layers.waiting(seed, 'tunnel') && performance.now() - gate < 60000) await new Promise((res) => setTimeout(res, 100));
    layers.update(frame({{ dt: 0 }})); layers.build(seed, 'tunnel');
    await run(8);
    let mesh = null; layers.ctx.scene.traverse((o) => {{ if (o.userData && o.userData.U) mesh = o; }});
    kinds.push(Boolean(mesh));
    layers.update(frame({{ dt: 0 }})); layers.build(7, 'ground');
    await run(8);
    sizes.push(count());
  }}
  return {{ sizes, kinds, tier: gpu.tier }};
}})"""


def a_visit_leaves_no_render_objects(b, d, cell):
    vb.load(b, d, '?theme=paper&vg-debug=tube:sponge')
    b.page(f"(() => {{ window.__visitsDone = null; window.__visitsErr = null; ({VISITS}(7)).then((r) => {{ window.__visitsDone = r; }}, "
           f"(e) => {{ window.__visitsErr = String((e && e.stack) || e); }}); return 1; }})()")
    r = None
    end = time.time() + 900
    while time.time() < end and r is None:
        if b.page('window.__visitsErr'):
            raise RuntimeError(b.page('window.__visitsErr'))
        r = b.page('window.__visitsDone')
        if r is None:
            time.sleep(1.0)
    check(f'[{cell}] the seven visits finished in time', r is not None, r)
    if r is None:
        return
    print(f'[{cell}] render objects after each of seven visits: {r["sizes"]} (a corridor mesh was in the scene on each: {r["kinds"]})')
    check(f'[{cell}] seven sponge visits, each made ahead and taken, never leave the renderer more render objects than the first left (the hero\'s lines come and go with its forms: one object more or less between visits)', r['kinds'] == [True] * 7 and max(r['sizes'][1:]) <= r['sizes'][0], r)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        for step in (the_sponge_draws_and_differs_from_the_land_tube, the_sponge_writes_depth, the_sections_differ_and_the_steps_follow_the_tier,
                     the_steps_follow_the_ladders_backdrop_share, a_still_picks_from_its_own_budget, a_visit_leaves_no_render_objects):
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
vb.done('voidgarden_sponge.py')
