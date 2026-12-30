# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The underwater and mirror worlds in a browser. A cell is one engine at one tier (`webgl2`: the
stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer.
  the_underwater_world_is_the_sea   `world:underwater`: the driver says the world and that it hides the sky, the river
                               and the flora; the lagoon with no look over it (any other visit wears the scene's own
                               colours) is water-coloured (green and blue over red) in the picture's upper third, over
                               the bed, whose growth is warm; it is not the ground's; no console error
  the_post_is_off_on_its_rung       with the budget's `wfx` rung given up (`hold` at its step) the world's post hook is the
                               identity and the picture is the plain composite (the same picture as the chain draws
                               with the hook set to the identity by hand); with the rung it is a hook of its own and
                               the picture differs from the plain one
  the_mirror_draws_the_land_twice   `world:mirror,mirror:horizon,atmo:none` with `wfx` shed (the plain mirror): the rows under the horizon
                               are the scene's and the rows over it their reflection: the picture is far more
                               symmetrical about the horizon than the ground's own, which is measured the same way;
                               with the rung the reflection is the rippled one (a different picture)
  a_world_alone_draws_the_lean_composite   `world:underwater` and `world:mirror` at rest (no moment, hit or lens): the chain
                               draws its lean composite under the world's hook, not the full one
  the_lean_world_picture_is_the_full_ones   the same two worlds, the full and the lean composite forced on one still: every
                               channel within 2/255 (a lean picture drawn without the hook is far off)
  the_lens_composite_in_a_world_is_the_full_ones   `world:underwater` with an echo lens in force: on WebGPU the lens composite
                               (the hook carried, compiled as the draw renders it) is the full composite's picture within
                               2/255, frames drawn while it compiles are the same picture (the canvas is not cleared),
                               and its first frame is timed; on WebGL2 a forced lens reports the full composite
  a_hit_in_a_world_does_not_hitch   a world's hook changed after the first render, then rest, then an effect in force (the full
                               composite's first draw): that render is within 300 ms of the full composite's steady render
  dive_and_flip_are_continuous      `journey:dive` and `journey:flip`: the camera's place and orientation, step to step
                               of the page's frames, never jump (position steps within the flight's own speed and
                               turns within the flip's), and the journey ends by itself
Stills for looking: $WEB_CHECK_SHOTS or target/web-checks/stills/worlds_water.
Usage: python3 voidgarden_worlds_water.py chromium|firefox [webgl2,webgpu] [--only=<check function>]"""
import math
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, longer, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
OUT = common.stills('worlds_water')
# the rung that has given up `wfx`: its step is read from the budget's ladder by name (`start` resolves it)
SHED = 'wfx'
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

# the picture of the sea as it is shown: the mean of the water over the bed, and how much of the bed's lit half is warm
SEA = f"""(async () => {{
  const d = {DRIVER};
  d.freeze(); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0));
  const P = d.post();
  {SHOT}
  P.render();
  const a = shot();
  const water = mean(a.subarray(0, W * 35 * 4));
  let lit = 0, warm = 0;
  for (let i = W * 50 * 4; i < a.length; i += 4) {{
    if (Math.max(a[i], a[i + 1], a[i + 2]) <= 24) continue;
    lit++;
    if (a[i] > a[i + 1] * 1.05 && a[i] > a[i + 2] * 0.95) warm++;
  }}
  return {{ water, lit, warm: warm / Math.max(1, lit) }}; }})()"""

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
        if isinstance(step, str):
            step = vb.rung(b, step)
        b.page(f'{DRIVER}.hold({step}, 60)')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)


def the_underwater_world_is_the_sea(b, d, cell):
    os.makedirs(OUT, exist_ok=True)
    # the lagoon: the one look of the sea with the colours everyone knows (worlds/looks.js); the others take the scene's
    check(f'[{cell}] world:underwater: the scene is on the {cell} tier and drew', start(b, d, 'world:underwater,underwater:lagoon,atmo:none', cell))
    world = b.page(f'{DRIVER}.perf().world')
    check(f'[{cell}] world:underwater shows the underwater world hiding the sky, the river and the flora',
          bool(world) and world['kind'] == 'underwater' and sorted(world['off']) == ['flora', 'river', 'sky'], world)
    sea = b.page(f"(async () => {{ const f = await {DRIVER}.frame(7, 20); return {{ mean: f.mean, lit: f.lit }}; }})()")
    seen = b.page(SEA)
    with open(f'{OUT}/underwater-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())
    start(b, d, 'world:ground', cell)
    ground = b.page(f"(async () => {{ const f = await {DRIVER}.frame(7, 20); return {{ mean: f.mean, lit: f.lit }}; }})()")
    r, g, bl = seen['water']
    check(f'[{cell}] the lagoon is water-coloured (green and blue over red)', g > r * 1.2 and bl > r * 1.2, seen)
    # (with a pale growth on the rock 2 in 100 of it were, and the bed looked grey; 11 now)
    check(f'[{cell}] its bed has a warm colour of its own beside the water\'s ({seen["warm"]:.3f} of it, over 0.05)', seen['warm'] > 0.05, seen)
    check(f'[{cell}] it is not the ground\'s picture', abs(sea['mean'][1] - ground['mean'][1]) > 1.0 or sea['lit'] != ground['lit'], [sea, ground])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_post_is_off_on_its_rung(b, d, cell):
    # no atmosphere: its hook is composed with the world's (and stays when the rung is given up), and this case reads the world's alone
    check(f'[{cell}] wfx shed: the scene is on the {cell} tier and drew', start(b, d, 'world:underwater,atmo:none', cell, SHED))
    shed = b.page(POST)
    check(f'[{cell}] wfx shed: the world\'s post hook is the identity and the picture is the plain composite',
          shed['identity'] and shed['hook'] < 1.0, shed)
    # the sea takes the scene's own colours, so no colour bound: with the rung given up the picture is still the underwater
    # world (the driver's world kind and its hidden parts, as the first case reads them), not the ground's
    world = b.page(f'{DRIVER}.perf().world')
    check(f'[{cell}] with the rung given up the world is still the sea: the underwater world hiding the sky, the river and the flora',
          bool(world) and world['kind'] == 'underwater' and sorted(world['off']) == ['flora', 'river', 'sky'], world)
    check(f'[{cell}] wfx on: the scene is on the {cell} tier and drew', start(b, d, 'world:underwater,atmo:none', cell, 0))
    on = b.page(POST)
    check(f'[{cell}] wfx on: the world has a post hook of its own and it changes the picture', not on['identity'] and on['hook'] > 3.0, on)
    with open(f'{OUT}/underwater-post-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_mirror_draws_the_land_twice(b, d, cell):
    # no atmosphere on either picture: a seeded one's own post pass (the blacklight's edges, a rain's smear) is drawn on the screen
    # after the reflection, so it is not mirrored; the case reads the world's symmetry alone
    check(f'[{cell}] world:ground: the scene is on the {cell} tier and drew', start(b, d, 'world:ground,atmo:none', cell, SHED))
    ground = b.page(SYMMETRY)
    check(f'[{cell}] world:mirror: the scene is on the {cell} tier and drew', start(b, d, 'world:mirror,mirror:horizon,atmo:none', cell, SHED))
    world = b.page(f'{DRIVER}.perf().world')
    check(f'[{cell}] world:mirror shows the mirror world and hides nothing', bool(world) and world['kind'] == 'mirror' and world['off'] == [], world)
    plain = b.page(SYMMETRY)
    with open(f'{OUT}/mirror-plain-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())
    ok = ground['asym'] is not None and plain['asym'] is not None and plain['rows'] > 5
    check(f'[{cell}] the picture is far more symmetrical about the horizon than the ground\'s (rows {ground["rows"] if ok else None})',
          ok and plain['corr'] > ground['corr'] + 0.2 and plain['asym'] < 0.6 * ground['asym'], [ground, plain])
    check(f'[{cell}] wfx on: the scene is on the {cell} tier and drew', start(b, d, 'world:mirror,mirror:horizon,atmo:none', cell, 0))
    rich = b.page(SYMMETRY)
    with open(f'{OUT}/mirror-rich-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())
    check(f'[{cell}] with the rung the reflection is the rippled, tinted one (still a mirror, but not the plain one)',
          rich['corr'] is not None and rich['corr'] > ground['corr'] + 0.2 and abs(rich['asym'] - plain['asym']) > 0.05, [ground, plain, rich])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


LEAN = f"""(async () => {{
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const {{ createV }} = await import(base + 'vj/state.js');
  const {{ REST_RENDERS }} = await import(base + 'tsl/post.js');
  const d = {DRIVER};
  d.freeze(); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0));
  const P = d.post(); const ctx = d.layerCtx();
  for (let i = 0; i < REST_RENDERS + 2; i++) {{ P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); P.render(); }}
  return {{ variant: P.variant, world: ctx.world.kind }}; }})()"""


def a_world_alone_draws_the_lean_composite(b, d, cell):
    for word in ('underwater', 'mirror'):
        check(f'[{cell}] world:{word}: the scene is on the {cell} tier and drew', start(b, d, f'world:{word}', cell, 0))
        got = b.page(LEAN)
        check(f'[{cell}] world:{word} at rest: the chain draws the lean composite under the world\'s hook', got['variant'] == 'lean' and got['world'] == word, got)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


REST_SETUP = f"""const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const {{ createV }} = await import(base + 'vj/state.js');
  const {{ REST_RENDERS }} = await import(base + 'tsl/post.js');
  const d = {DRIVER};
  d.freeze(); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0));
  const P = d.post(); const ctx = d.layerCtx();
  {SHOT}
  const still = () => {{ for (const e of ['haze', 'vhs', 'mosh', 'sort', 'barcode', 'dither', 'lens']) P.strengths[e].value = 0;
    P.uniforms.lens.more.value = 0; }}
  // each render in a frame of its own (a world's target is drawn once a frame), the picture read in the same task
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const draw = async (variant) => {{ await frame(); P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); still();
    P.forceVariant(variant); P.render(); return shot(); }};"""

PARITY = f"""(async () => {{ {REST_SETUP}
  await draw('full'); await draw('lean');
  const full = await draw('full'); const lean = await draw('lean'); const again = await draw('full'); P.forceVariant(null);
  const gap = (a, c) => {{ let w = 0; for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 3; k++) w = Math.max(w, Math.abs(a[i + k] - c[i + k])); return w; }};
  return {{ worst: gap(full, lean), control: gap(full, again), world: ctx.world.kind }}; }})()"""

# the hitch's own page call is split (a render takes seconds on a loaded software page, and one call may take 60 s): the world's
# hook is taken off and put back, then the chain is drawn in three runs that bring it to rest on the lean composite (REST_RENDERS
# renders in a row and three more), then the measure
HITCH_HOOK = f"""(async () => {{ {REST_SETUP}
  const {{ IDENTITY }} = await import(base + 'worlds/index.js');
  for (let i = 0; i < 3; i++) await draw(null);
  const own = ctx.world.post;
  ctx.world.post = IDENTITY; ctx.chain.applyWorld(); ctx.world.post = own; ctx.chain.applyWorld();
  return 1; }})()"""

HITCH_REST = f"""(async () => {{ {REST_SETUP}
  for (let i = 0; i < Math.ceil((REST_RENDERS + 3) / 3); i++) await draw(null);
  return 1; }})()"""

HITCH = f"""(async () => {{ {REST_SETUP}
  const rest = []; for (let i = 0; i < 5; i++) {{ await frame(); const t = performance.now(); P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); still(); P.render(); shot(); rest.push(performance.now() - t); }}
  rest.sort((a, b) => a - b);
  const variant = P.variant;
  await frame(); P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); still(); P.strengths.vhs.value = 1;
  const t = performance.now(); P.render(); shot(); const hit = performance.now() - t;
  // the full composite's own steady render time: the hit's render is judged against it (the full composite costs more
  // than the lean one by itself; what the hit must not add is a compile)
  const busy = []; for (let i = 0; i < 5; i++) {{ await frame(); const t0 = performance.now(); P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); still(); P.strengths.vhs.value = 1; P.render(); shot(); busy.push(performance.now() - t0); }}
  busy.sort((a, b) => a - b);
  return {{ median: busy[2], hit, rest: rest[2], restVariant: variant, hitVariant: P.variant, world: ctx.world.kind }}; }})()"""


def the_lean_world_picture_is_the_full_ones(b, d, cell):
    for word in ('underwater', 'mirror'):
        # the shafts' light (an overlay over either composite, drifting with the clock) and the edge pass (on WebGPU the SMAA pass
        # takes it over once it has compiled, a picture 49/255 off along the edges) are no part of the composites' parity
        check(f'[{cell}] world:{word}: the scene is on the {cell} tier and drew', start(b, d, f'world:{word},shafts:off,aa:none', cell, 0))
        got = longer(b, PARITY)
        check(f'[{cell}] world:{word}: the lean composite under the hook is the full one\'s picture (worst channel {got["worst"]}/255)',
              got['world'] == word and got['worst'] <= 2, got)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


LENS_IN_WORLD = f"""(async () => {{ {REST_SETUP}
  const U = P.uniforms.lens;
  const setLens = () => {{ still(); P.strengths.lens.value = 1; U.style.value = 24; U.shape.value = 1; U.r.value = 0.3;
    U.c.value.set(0.5, 0.5); U.pure.value = 0; }};
  const drawL = async (variant) => {{ await frame(); P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); setLens();
    P.forceVariant(variant); P.render(); const px = shot(); return {{ px, variant: P.variant }}; }};
  const gap = (a, c) => {{ let w = 0; for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 3; k++) w = Math.max(w, Math.abs(a[i + k] - c[i + k])); return w; }};
  const plan = [24, -1, -1];
  await drawL('full'); const ref = await drawL('full');
  const gl2 = d.tier() === 'webgl2' ? (await drawL('lens')).variant : null;
  if (gl2) return {{ gl2, world: ctx.world.kind }};
  P.forceVariant(null); P.prepareLens(plan);
  // frames drawn while it compiles: the full composite's picture, and nothing cleared
  let during = 0, n = 0; const during_variants = new Set(); const gaps = []; let last = performance.now();
  // one frame drawn in the task that asked for the compile: the compile's own work starts after it, so the plan is not ready, whatever
  // the machine's speed (a compile that ends before the loop's first frame leaves the loop no frame of its own)
  P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); setLens(); P.render(); const pre = shot();
  during = gap(ref.px, pre); during_variants.add(P.variant); n++;
  while (!P.lensReady(plan) && n < 400) {{ const f = await drawL(null); during = Math.max(during, gap(ref.px, f.px)); during_variants.add(f.variant); n++;
    const now = performance.now(); gaps.push(now - last); last = now; }}
  gaps.sort((a, b) => a - b);
  const ready = P.lensReady(plan);
  await frame(); P.setVj(createV(), {{ budget: {{ vjfx: true }} }}); setLens(); P.forceVariant(null);
  const t = performance.now(); P.render(); const first = performance.now() - t; const firstPx = shot(); const firstVariant = P.variant;
  const second = await drawL(null);
  const forced = await drawL('lens');
  return {{ gl2, ready, n, during, gapMax: gaps[gaps.length - 1] ?? 0, gapMedian: gaps[gaps.length >> 1] ?? 0, during_variants: [...during_variants], first, firstVariant, firstWorst: gap(ref.px, firstPx),
    steadyVariant: second.variant, worst: gap(ref.px, forced.px), world: ctx.world.kind }}; }})()"""


def the_lens_composite_in_a_world_is_the_full_ones(b, d, cell):
    check(f'[{cell}] world:underwater: the scene is on the {cell} tier and drew', start(b, d, 'world:underwater,shafts:off,aa:none', cell, 0))
    got = longer(b, LENS_IN_WORLD)
    if cell == 'webgl2':
        check(f'[{cell}] a forced lens reports the full composite on WebGL2', got['gl2'] == 'full', got)
    else:
        print(f'      first lens-composite frame in a world: {got["first"]:.0f} ms after {got["n"]} frames compiling ({got["firstVariant"]})')
        check(f'[{cell}] the lens composite under the underwater hook draws once compiled', got['ready'] and got['firstVariant'] == 'lens'
              and got['steadyVariant'] == 'lens', got)
        check(f'[{cell}] its picture is the full composite\'s within 2/255 (worst {got["worst"]}, first frame {got["firstWorst"]})',
              got['world'] == 'underwater' and got['worst'] <= 2 and got['firstWorst'] <= 2, got)
        # the longest gap between two frames of the compile loop (frame wait + render): a compile run inside a frame shows
        # as one gap far over the loop's own median; the cap is 5x the median plus 2 s, so a slow machine (SwiftShader under
        # load stretches every frame alike) passes and a compile held in the draw does not
        cap = 5 * got['gapMedian'] + 2000
        print(f'      longest frame gap while the plan compiles: {got["gapMax"]:.0f} ms (median {got["gapMedian"]:.0f} ms, cap {cap:.0f} ms)')
        check(f'[{cell}] no frame is held while the plan compiles (longest gap {got["gapMax"]:.0f} ms, cap {cap:.0f} ms)', got['gapMax'] <= cap, got)
        check(f'[{cell}] frames drawn while it compiles are the same picture: the canvas is not cleared (worst {got["during"]}, drawn: {got["during_variants"]})',
              got['during'] <= 2 and 'full' in got['during_variants'] and set(got['during_variants']) <= {'full', 'lens'}, got)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def a_hit_in_a_world_does_not_hitch(b, d, cell):
    for word in ('underwater', 'mirror'):
        check(f'[{cell}] world:{word}: the scene is on the {cell} tier and drew', start(b, d, f'world:{word}', cell, 0))
        b.page(HITCH_HOOK)
        for _ in range(3):
            b.page(HITCH_REST)
        got = longer(b, HITCH)
        check(f'[{cell}] world:{word}: rest draws the lean composite, the hit the full one', got['restVariant'] == 'lean' and got['hitVariant'] == 'full' and got['world'] == word, got)
        check(f'[{cell}] world:{word}: the hit\'s render is within 300 ms of the full composite\'s steady render ({got["hit"]:.0f} vs {got["median"]:.0f} ms)',
              got['hit'] <= got['median'] + 300, got)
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
        ahead, across, turn_worst = 0.0, 0.0, 0.0
        timed = [r for r in span if isinstance(r.get('t'), (int, float))]
        for n, a in enumerate(timed):
            c = next((r for r in timed[n + 1:] if r['t'] - a['t'] >= 0.1), None)
            if c is None:
                break
            span_s = c['t'] - a['t']
            ahead = max(ahead, abs(c['p'][2] - a['p'][2]) / (span_s * 30))
            across = max(across, math.hypot(c['p'][0] - a['p'][0], c['p'][1] - a['p'][1]) / (span_s * 30))
            dots = [min(1.0, max(-1.0, sum(x * y for x, y in zip(a[key], c[key])))) for key in ('up', 'f')]
            turn_worst = max(turn_worst, max(math.acos(v) / (span_s * 30) for v in dots))
        check(f'[{cell}] journey:{word}: the rates read real camera records ({len(timed)} timed)', len(timed) > 3, len(timed))
        check(f'[{cell}] journey:{word}: the camera never jumps: at most {vb.AHEAD} units a 30th of a second along the flight ({ahead:.2f}) '
              f'and {vb.ACROSS} across it ({across:.2f})', ahead < vb.AHEAD and across < vb.ACROSS, (ahead, across))
        check(f'[{cell}] journey:{word}: it turns at most {"0.25" if turn else "0.1"} rad a 30th of a second ({turn_worst:.3f})',
              turn_worst < (0.25 if turn else 0.1), turn_worst)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        for step in (the_underwater_world_is_the_sea, the_post_is_off_on_its_rung, the_mirror_draws_the_land_twice,
                     a_world_alone_draws_the_lean_composite, the_lean_world_picture_is_the_full_ones,
                     the_lens_composite_in_a_world_is_the_full_ones, a_hit_in_a_world_does_not_hitch, dive_and_flip_are_continuous):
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
