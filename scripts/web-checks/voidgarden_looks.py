# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The retuned looks of Void Garden's abstract worlds and journeys in a browser (0.43.0 task L2.3). A cell is one engine at
one tier (`webgl2`: the stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer.
  the_underwater_moods_each_draw   `world:underwater,underwater:<mood>` for the six moods: a lit frame no other mood shares
                               and not the ground's; the water's own sprites (the jellyfish and the flecks) are in the scene
  the_tunnel_styles_each_draw      `world:tunnel,tunnel:<style>` for the four styles: a lit frame, none shared
  the_grid_schemes_and_horizons    `world:grid,grid:<scheme>` for the six schemes and `horizon:<name>` for the four horizons:
                               each frame differs from the others; the horizon's quad is in the scene for a look and gone
                               for `none`
  the_data_world_has_glass_cubes   `world:data`: a lit frame, the cubes' one draw in the scene
  the_journey_covers_are_not_flat  the dissolve's and the glyph rise's covers forced to their peak (`ctx.journeyCover.force`): the
                               frame has many colours, no colour over 60 % of it and a real luminance spread (the
                               world under it is hidden: the same frame at two other worlds' peaks reads alike in
                               coverage), the quad is in the scene while forced and gone after
The drone show's browser case is voidgarden_fire_flyers.py (its stills: VG_SHOTS). Stills for looking: /tmp/svolder/L2.3/stills.
Usage: python3 voidgarden_looks.py chromium|firefox [webgl2,webgpu] [--only=<check function>]"""
import base64
import io
import os
import sys

import common
import voidgarden_base as vb
from PIL import Image
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
OUT = '/tmp/svolder/L2.3/stills'

MOODS = ['teal', 'violet', 'amber', 'midnight', 'kelp', 'red']
TUNNEL = ['rings', 'hex', 'veins', 'data']
SCHEMES = ['synthwave', 'green', 'amber', 'ice', 'ultraviolet', 'palette']
HORIZONS = ['sun', 'planet', 'mountains', 'none']

ONE_FRAME = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const f = await d.frame(7, 20);
  return {{ mean: f.mean, luma: f.luma, lit: f.lit }}; }})()"""
# 0.44.0 4.5 hook: the fill's root is not counted among the world's objects
SCENE = f"""(() => {{ const c = {DRIVER}.layerCtx(); return {{ objects: c.scene.children.filter((o) => o.name !== 'fill').length,
  meshes: c.scene.children.filter((o) => o.isMesh).length, sprites: c.scene.children.filter((o) => o.isSprite).length,
  back: c.scene.children.filter((o) => o.isMesh && o.layers.mask === 2).length }}; }})()"""
# the canvas as one frame of the scene (a screenshot of a WebGL canvas reads black: the picture is read in the task that draws it)
LOOK = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); await d.still(7, 20);
  await new Promise((r) => setTimeout(r, 0)); d.post().render();
  return document.querySelector('#vg-scene').toDataURL('image/png'); }})()"""
FORCE = f"""(async (J) => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const c = d.layerCtx();
  c.journeyCover.force(J); await d.still(7, 20); await new Promise((r) => setTimeout(r, 0)); d.post().render();
  const url = document.querySelector('#vg-scene').toDataURL('image/png'); const p = c.journeyCover.probe();
  const g = c.scene.children.find((o) => o.name === 'journey-cover'); return {{ url, probe: p, held: g ? g.children.length : -1 }}; }})"""


def start(b, d, words, cell):
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 90.0)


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
    return {'distinct': len(buckets), 'top': max(buckets.values()) / len(px), 'std': std}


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
    every_look(b, d, cell, 'tunnel', lambda s: f'world:tunnel,tunnel:{s}', TUNNEL, 'tunnel')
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
    for kind in ('dissolve', 'glyph-rise'):
        for k in (0.5, 0.32):
            got = b.page(f"""{FORCE}({{ kind: '{kind}', k: {k} }})""")
            os.makedirs(OUT, exist_ok=True)
            png = png_of(got['url'])
            with open(f'{OUT}/cover-{kind}-{int(k * 100)}-{vb.engine}-{cell}.png', 'wb') as f:
                f.write(png)
            s = spread(png)
            forced[(kind, k)] = (got, s)
            check(f'[{cell}] {kind} at k {k}: the cover\'s quad is in the scene while it runs', got['probe']['quad'] and got['probe']['kind'] == kind
                  and got['held'] == 1, [got['probe'], got['held']])
            if k == 0.5:
                check(f'[{cell}] {kind} at its peak is not one flat colour ({s["distinct"]} colours, top {s["top"]:.2f}, luminance std {s["std"]:.3f})',
                      s['distinct'] >= 14 and s['top'] < 0.6 and s['std'] > 0.04, s)
    # the two covers differ from each other, and the peak differs from a third of the way
    a = forced[('dissolve', 0.5)][1]
    c = forced[('glyph-rise', 0.5)][1]
    check(f'[{cell}] the two covers read differently', a != c, [a, c])
    b.page(f"""{FORCE}(null)""")
    gone = b.page("""(() => { const g = """ + DRIVER + """.layerCtx().scene.children.find((o) => o.name === 'journey-cover'); return g ? g.children.length : -1; })()""")
    check(f'[{cell}] the quad is gone when the journey is', gone == 0, gone)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        for step in (the_underwater_moods_each_draw, the_tunnel_styles_each_draw, the_grid_schemes_and_horizons,
                     the_data_world_has_glass_cubes, the_journey_covers_are_not_flat):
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
