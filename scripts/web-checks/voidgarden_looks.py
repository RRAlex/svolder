# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The retuned looks of Void Garden's abstract worlds and journeys in a browser. A cell is one engine at
one tier (`webgl2`: the stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer.
  the_underwater_moods_each_draw   `world:underwater,underwater:<mood>` for the six moods: a lit frame no other mood shares
                               and not the ground's; the water's own sprites (the jellyfish and the flecks) are in the scene
  the_tunnel_styles_each_draw      `world:tunnel,tunnel:<style>` for the four styles: a lit frame, none shared
  the_grid_schemes_and_horizons    `world:grid,grid:<scheme>` for the eight schemes and `horizon:<name>` for the four horizons:
                               each frame differs from the others; the horizon's quad is in the scene for a look and gone
                               for `none`
  the_data_world_has_glass_cubes   `world:data`: a lit frame, the cubes' one draw in the scene
  the_journey_covers_are_not_flat  the glyph rise's cover forced to its peak (`ctx.journeyCover.force`): the frame has many
                               colours, no colour over 60 % of it and a real luminance spread, the quad is in the scene while
                               forced and gone after
  the_dissolve_carries_the_two_scenes  the dissolve forced along its journey over two seeds' scenes (the old one, then, from the
                               switch, the new one): the frame before and after the switch differ no more than two neighbouring
                               frames mid-way, the mean luminance stays between the two scenes' own through the journey, and
                               both ends are the plain scene exactly
  the_windows_open_on_the_new_scene  the windows warp forced (`ctx.journeyCover.force`) over two seeds' scenes: the first held frame
                               is the frame before it, the windows mid-way are a third picture, and the end of the dive is the
                               plain new scene
The drone show's browser case is voidgarden_fire_flyers.py (its stills: VG_SHOTS). Stills for looking: target/web-checks/stills/looks.
Usage: python3 voidgarden_looks.py chromium|firefox [webgl2,webgpu] [--only=<check function>]"""
import base64
import io
import json
import os
import sys

import common
import voidgarden_base as vb
from PIL import Image
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
OUT = common.stills('looks')

MOODS = ['layers', 'shafts', 'bloom', 'milk', 'ink', 'lagoon']
TUNNEL = ['rings', 'hex', 'veins', 'data']
SCHEMES = ['split', 'duo', 'run', 'patch', 'glow', 'pale', 'single', 'synthwave']
HORIZONS = ['sun', 'planet', 'mountains', 'none']

ONE_FRAME = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const f = await d.frame(7, 20);
  return {{ mean: f.mean, luma: f.luma, lit: f.lit }}; }})()"""
# the fill's root is not counted among the world's objects
SCENE = f"""(() => {{ const c = {DRIVER}.layerCtx(); return {{ objects: c.scene.children.filter((o) => o.name !== 'fill').length,
  meshes: c.scene.children.filter((o) => o.isMesh).length, sprites: c.scene.children.filter((o) => o.isSprite).length,
  back: c.scene.children.filter((o) => o.isMesh && o.layers.mask === 2).length }}; }})()"""
# the canvas as one frame of the scene (a screenshot of a WebGL canvas reads black: the picture is read in the task that draws it)
LOOK = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); await d.still(7, 20);
  await new Promise((r) => setTimeout(r, 0)); d.post().render();
  return document.querySelector('#vg-scene').toDataURL('image/png'); }})()"""
# one frame of a dissolve between the scenes of two seeds, the journey forced (`ctx.journeyCover.force`), as a still kept in
# the page under `name`; a still is one page call (the software renderer takes seconds each)
SHOT = f"""(async (name, seed, k, t) => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60);
  d.layerCtx().journeyCover.force(k === null ? null : {{ kind: 'dissolve', k }});
  await d.still(seed, t); await new Promise((r) => setTimeout(r, 0)); d.post().render();
  const W = 160, H = 100, o = document.createElement('canvas'); o.width = W; o.height = H; const g = o.getContext('2d');
  g.drawImage(document.querySelector('#vg-scene'), 0, 0, W, H); const a = g.getImageData(0, 0, W, H).data;
  (window.__shots ??= {{}})[name] = a;
  const m = [0, 0, 0]; for (let i = 0; i < a.length; i += 4) for (let j = 0; j < 3; j++) m[j] += a[i + j] / (W * H * 255);
  return {{ rgb: m.map((x) => Math.round(x * 1000) / 1000), lum: 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2] }}; }})"""
# how far two kept frames are apart: the mean and the largest difference of a channel, of 255
APART = """((x, y) => { const a = window.__shots[x], b = window.__shots[y]; let s = 0, max = 0;
  for (let i = 0; i < a.length; i += 4) for (let j = 0; j < 3; j++) { const v = Math.abs(a[i + j] - b[i + j]); s += v; max = Math.max(max, v); }
  return { mean: s / (a.length / 4 * 3), max }; })"""
FORCE = f"""(async (J) => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const c = d.layerCtx();
  c.journeyCover.force(J); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0)); d.post().render();
  const url = document.querySelector('#vg-scene').toDataURL('image/png'); const p = c.journeyCover.probe();
  const g = c.scene.children.find((o) => o.name === 'journey-cover'); return {{ url, probe: p, held: g ? g.children.filter((o) => o.visible).length : -1 }}; }})"""


def start(b, d, words, cell):
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)


def differ(a, c):
    return abs(a['luma'] - c['luma']) > 1e-6 or a['lit'] != c['lit'] or a['mean'] != c['mean']


def png_of(url):
    return base64.b64decode(url.split(',', 1)[1]) if url else b''


def snap(b, name, cell):
    os.makedirs(OUT, exist_ok=True)
    data = png_of(b.page(LOOK))
    with open(f'{OUT}/{name}-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(data)


def spread(png):
    """The colour spread of a picture: distinct colours (4 bits a channel) over a 64x36 downsample, the largest share
    one colour holds, and the luminance's standard deviation (0 to 1)."""
    im = Image.open(io.BytesIO(png)).convert('RGB').resize((64, 36))
    px = list(im.getdata())
    buckets = {}
    lum = []
    for r, g, bl in px:
        key = (r >> 4, g >> 4, bl >> 4)
        buckets[key] = buckets.get(key, 0) + 1
        lum.append((0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255)
    mean = sum(lum) / len(lum)
    std = (sum((x - mean) ** 2 for x in lum) / len(lum)) ** 0.5
    return {'distinct': len(buckets), 'top': max(buckets.values()) / len(px), 'std': std, 'mean': mean, 'max': max(lum)}


def every_look(b, d, cell, label, words_of, names, prefix, extra=None):
    frames = {}
    for name in names:
        ok = start(b, d, words_of(name), cell)
        check(f'[{cell}] {label} {name}: the scene is on the {cell} tier and drew', ok)
        poll(lambda: b.page(ONE_FRAME)['lit'] > 150, 20.0, 1.0)
        if extra:
            extra(b, name)
        frames[name] = b.page(ONE_FRAME)
        snap(b, f'{prefix}-{name}', cell)
        check(f'[{cell}] {label} {name}: lit pixels over 150', frames[name]['lit'] > 150, frames[name])
    for i, a in enumerate(names):
        for c in names[i + 1:]:
            check(f'[{cell}] {label} {a} and {c} read differently', differ(frames[a], frames[c]), [frames[a], frames[c]])
    return frames


def the_underwater_moods_each_draw(b, d, cell):
    check(f'[{cell}] world:ground: the scene is on the {cell} tier and drew', start(b, d, 'world:ground', cell))
    ground = b.page(ONE_FRAME)
    base = b.page(SCENE)
    box = {}

    def extra(page, name):
        scene = page.page(SCENE)
        box[name] = scene
        check(f'[{cell}] underwater:{name}: the surface, the bubbles, the kelp, the jellyfish and the flecks are in the scene',
              scene['sprites'] >= base['sprites'] + 4, [scene, base])
    frames = every_look(b, d, cell, 'underwater', lambda m: f'world:underwater,underwater:{m}', MOODS, 'underwater', extra)
    for name in MOODS:
        check(f'[{cell}] underwater:{name}: not the ground\'s frame', differ(frames[name], ground), [frames[name], ground])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_tunnel_styles_each_draw(b, d, cell):
    every_look(b, d, cell, 'tunnel', lambda s: f'world:tunnel,tunnel:{s},tube:land', TUNNEL, 'tunnel')
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_grid_schemes_and_horizons(b, d, cell):
    every_look(b, d, cell, 'grid scheme', lambda s: f'world:grid,grid:{s},horizon:none', SCHEMES, 'grid')
    check(f'[{cell}] horizon:none: the scene is on the {cell} tier and drew', start(b, d, 'world:grid,grid:synthwave,horizon:none', cell))
    poll(lambda: b.page(ONE_FRAME)['lit'] > 150, 20.0, 1.0)
    none = b.page(SCENE)

    def quad(page, name):
        # the quad is made at the visit's first frame: give it the frames to come
        got = poll(lambda: page.page(SCENE)['back'] == (0 if name == 'none' else 1), 30.0, 0.5)
        check(f'[{cell}] horizon:{name}: one quad on the backdrop layer for a look and none for none', got, [page.page(SCENE), none])
    every_look(b, d, cell, 'grid horizon', lambda h: f'world:grid,grid:synthwave,horizon:{h},shot:skim', HORIZONS, 'horizon', quad)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_data_world_has_glass_cubes(b, d, cell):
    check(f'[{cell}] world:ground: the scene is on the {cell} tier and drew', start(b, d, 'world:ground', cell))
    base = b.page(SCENE)
    check(f'[{cell}] world:data: the scene is on the {cell} tier and drew', start(b, d, 'world:data', cell))
    poll(lambda: b.page(ONE_FRAME)['lit'] > 150, 20.0, 1.0)
    frame = b.page(ONE_FRAME)
    snap(b, 'data-cubes', cell)
    scene = b.page(SCENE)
    check(f'[{cell}] world:data: lit, and the cubes\' one draw is the one more object', frame['lit'] > 150 and scene['objects'] == base['objects'] + 1, [frame, scene, base])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_journey_covers_are_not_flat(b, d, cell):
    check(f'[{cell}] world:ground: the scene is on the {cell} tier and drew', start(b, d, 'world:ground', cell))
    forced = {}
    for kind in ('glyph-rise',):
        for k in (0.5, 0.32):
            got = b.page(f"""{FORCE}({{ kind: '{kind}', k: {k} }})""")
            os.makedirs(OUT, exist_ok=True)
            png = png_of(got['url'])
            if spread(png)['max'] == 0:
                # an all-zero WebGPU readback is a canvas read that caught no frame (it came with the same code on a first and a second run): read it once more
                print(f'[{cell}] {kind} at k {k}: the canvas read all zero (no frame caught): reading it once more')
                got = b.page(f"""{FORCE}({{ kind: '{kind}', k: {k} }})""")
                png = png_of(got['url'])
                print(f'[{cell}] {kind} at k {k}: the second read has luminance max {spread(png)["max"]:.3f}')
            with open(f'{OUT}/cover-{kind}-{int(k * 100)}-{vb.engine}-{cell}.png', 'wb') as f:
                f.write(png)
            s = spread(png)
            forced[(kind, k)] = (got, s)
            check(f'[{cell}] {kind} at k {k}: the cover\'s quad is in the scene while it runs', got['probe']['quad'] and got['probe']['kind'] == kind
                  and got['held'] == 1, [got['probe'], got['held']])
            if k == 0.5:
                check(f'[{cell}] {kind} at its peak is not one flat colour ({s["distinct"]} colours, top {s["top"]:.2f}, luminance std {s["std"]:.3f})',
                      s['distinct'] >= 14 and s['top'] < 0.6 and s['std'] > 0.04, s)
    # the peak differs from a third of the way
    check(f'[{cell}] the peak and a third of the way read differently', forced[('glyph-rise', 0.5)][1] != forced[('glyph-rise', 0.32)][1])
    b.page(f"""{FORCE}(null)""")
    gone = b.page("""(() => { const g = """ + DRIVER + """.layerCtx().scene.children.find((o) => o.name === 'journey-cover'); return g ? g.children.filter((o) => o.visible).length : -1; })()""")
    check(f'[{cell}] the quad is hidden when the journey is over', gone == 0, gone)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_dissolve_carries_the_two_scenes(b, d, cell):
    check(f'[{cell}] vj:off: the scene is on the {cell} tier and drew', start(b, d, 'vj:off,atmo:none', cell))
    old_seed, new_seed = 7, 31

    def shot(name, seed, k, t):
        return b.page(f'{SHOT}({name!r}, {seed}, {"null" if k is None else k}, {t})')

    def apart(x, y):
        return b.page(f'{APART}({x!r}, {y!r})')

    # (b) and (c): the scene's clock held, so only the journey moves
    old = shot('old', old_seed, None, 4)
    shot('start', old_seed, 0, 4)
    path = []
    for i in (4, 6, 8, 9, 10, 11, 12, 13, 14, 16, 18):
        k = i / 20
        path.append({'k': k, **shot('path', old_seed if k < 0.5 else new_seed, k, 4)})
    new = shot('new', new_seed, None, 4)
    shot('end', new_seed, 1, 4)
    ends = [apart('old', 'start'), apart('new', 'end')]
    # (a): frames a 30th of a second apart (a journey of 5 s, the scene's clock running), across the switch and mid-way
    step = 1 / 150
    at = lambda k: 4 + k * 5
    shot('before', old_seed, 0.5 - step, at(0.5 - step))
    shot('after', new_seed, 0.5, at(0.5))
    cut = apart('before', 'after')
    shot('before', old_seed, 0.5 - step, at(0.5 - step))
    shot('mid0', new_seed, 0.56, at(0.56))
    steps = []
    for i in range(1, 4):
        shot(f'mid{i}', new_seed, 0.56 + i * step, at(0.56 + i * step))
        steps.append(apart(f'mid{i - 1}', f'mid{i}')['mean'])
    mid = sum(steps) / len(steps)
    b.page(f'{DRIVER}.layerCtx().journeyCover.force(null)')

    lo, hi = sorted((old['lum'], new['lum']))
    out = max([0.0] + [max(lo - p['lum'], p['lum'] - hi) for p in path])
    half = next(p for p in path if p['k'] == 0.5)
    print(f'[{cell}] dissolve: switch diff {cut["mean"]:.2f} / mid-journey neighbours {mid:.2f} (of 255); mean luminance old {old["lum"]:.3f} new {new["lum"]:.3f}, '
          f'through the journey {min(p["lum"] for p in path):.3f} to {max(p["lum"] for p in path):.3f} ({out:.3f} outside); ends max diff {ends[0]["max"]} / {ends[1]["max"]}; '
          f'mean colour old {old["rgb"]} mid {half["rgb"]} new {new["rgb"]}')
    print(f'[{cell}] dissolve: path ' + ' '.join(f'{p["k"]:.2f}={p["lum"]:.3f}' for p in path))
    check(f'[{cell}] the two scenes are apart (the case is not vacuous)', sum(abs(x - y) for x, y in zip(old['rgb'], new['rgb'])) > 0.03, [old, new])
    check(f'[{cell}] the switch is no bigger a step than two neighbouring frames mid-way', cut['mean'] <= mid * 1.05 + 0.1, [cut, mid])
    check(f'[{cell}] the mean luminance stays between the two scenes\' own (0.02 of slack)', out <= 0.02, [old, new, path])
    check(f'[{cell}] both ends are the plain scene exactly', ends[0]['max'] == 0 and ends[1]['max'] == 0, ends)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


# one still under a forced windows warp (or none), kept in the page as `SHOT` keeps one
PANE = f"""(async (name, J, seed) => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60);
  d.layerCtx().journeyCover.force(J); await d.still(seed, 4); await new Promise((r) => setTimeout(r, 0)); d.post().render();
  const W = 160, H = 100, o = document.createElement('canvas'); o.width = W; o.height = H; const g = o.getContext('2d');
  g.drawImage(document.querySelector('#vg-scene'), 0, 0, W, H); (window.__shots ??= {{}})[name] = g.getImageData(0, 0, W, H).data;
  return d.layerCtx().journeyCover.probe().windows; }})"""


def the_windows_open_on_the_new_scene(b, d, cell):
    check(f'[{cell}] vj:off: the scene is on the {cell} tier and drew', start(b, d, 'vj:off,atmo:none', cell))
    beat, warp_seed = 0.5, 2

    def shot(name, age, seed, switched=True):
        J = None if age is None else {'kind': 'windows', 'seed': warp_seed, 'age': age, 'dur': 9.5 * beat, 'switchAt': 0.5 * beat,
                                      'switched': switched, 'k': 1}
        return b.page(f'{PANE}({name!r}, {json.dumps(J)}, {seed})')

    def apart(x, y):
        return b.page(f'{APART}({x!r}, {y!r})')

    ready = poll(lambda: shot('warm', 0.0, 7, False), 90.0, 1.0)
    check(f'[{cell}] the pass compiles while the warp runs', ready)
    b.page(f'{DRIVER}.layerCtx().journeyCover.force(null)')
    shot('old', None, 7)
    shot('new', None, 31)
    shot('lead', 0.1, 7, False)
    shot('first', 0.5 * beat, 31)
    shot('mid', 6.5 * beat, 31)
    shot('end', 9.45 * beat, 31)
    first, lead = apart('old', 'first'), apart('old', 'lead')
    mid_old, mid_new, end = apart('old', 'mid'), apart('new', 'mid'), apart('new', 'end')
    print(f'[{cell}] windows: lead max {lead["max"]}, first held frame max {first["max"]}, mid from the old {mid_old["mean"]:.2f} and '
          f'from the new {mid_new["mean"]:.2f}, end against the new max {end["max"]} mean {end["mean"]:.3f} (of 255)')
    check(f'[{cell}] the two scenes are apart (the case is not vacuous)', apart('old', 'new')['mean'] > 3, apart('old', 'new'))
    check(f'[{cell}] the pass at rest before the switch is the plain scene', lead['max'] <= 1, lead)
    check(f'[{cell}] the first held frame is the frame before the start', first['max'] <= 1, first)
    check(f'[{cell}] mid-way is neither scene', mid_old['mean'] > 3 and mid_new['mean'] > 3, [mid_old, mid_new])
    check(f'[{cell}] the end of the dive is the plain new scene', end['max'] <= 2, end)
    b.page(f'{DRIVER}.layerCtx().journeyCover.force(null)')
    shot('after', None, 31)
    gone = apart('new', 'after')
    check(f'[{cell}] without the warp the scene is plain again', gone['max'] == 0, gone)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        for step in (the_underwater_moods_each_draw, the_tunnel_styles_each_draw, the_grid_schemes_and_horizons,
                     the_data_world_has_glass_cubes, the_journey_covers_are_not_flat, the_dissolve_carries_the_two_scenes,
                     the_windows_open_on_the_new_scene):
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
vb.done('voidgarden_looks.py')
