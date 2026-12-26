# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's grid and data worlds in a browser (0.43.0 task 2.8). A cell is one engine at one tier
(`webgl2`: the stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer.
  the_grid_world_draws_its_lines
                               `?vg-debug=world:grid,grid:<style>` for the four styles: the driver says the grid
                               world hiding the flora, the frame is lit (the lines), no two styles read the same,
                               and none is the ground's frame; the camera's ground is squashed (the terrain's height
                               over a field of points is a small share of the ground world's); a still of each in
                               /tmp/svolder/2.8/stills (for looking)
  the_data_world_draws_its_glyphs
                               `?vg-debug=world:data,data:<style>` for the three styles: the driver says the data
                               world, the frame is lit (the glyphs of the marks layer's atlas), the styles differ, the
                               scene holds one more object than the ground's (the columns' one draw) and the atlas
                               is the marks layer's one (the context has one `atlas`); a still of each
  the_worlds_free_what_they_made
                               `?vg-debug=journey:glyph-rise` on one page: into the data world (the columns' draw is
                               in the scene) and back by the journey the other way; the ground's scene has its own
                               objects again (the columns' draw is removed)
Usage: python3 voidgarden_worlds_grid.py chromium|firefox [webgl2,webgpu] [--only=<check function>]"""
import base64
import json
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
OUT = '/tmp/svolder/2.8/stills'

GRID = ['square', 'diamond', 'triangle', 'nodes']
DATA = ['rain', 'ledger', 'static']
ONE_FRAME = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const f = await d.frame(7, 20);
  return {{ mean: f.mean, luma: f.luma, lit: f.lit }}; }})()"""
# the grid's lattice lies in drifting patches of the ground mix, so one still can show almost none of it (seed 7 at 20 s
# does, and then two styles' frames are the same): the styles are compared over three stills, and differ when any does
THREE = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const out = [];
  for (const [seed, t] of [[7, 20], [3, 9], [8, 2]]) {{ const f = await d.frame(seed, t); out.push({{ mean: f.mean, luma: f.luma, lit: f.lit }}); }}
  return out; }})()"""
# the terrain's height over a field of points in front of the camera: the most, and how many are above 3 u
HEIGHTS = f"""(() => {{ const t = {DRIVER}.layerCtx().terrain; let top = 0, high = 0;
  for (let z = -300; z < 0; z += 6) for (let x = -90; x <= 90; x += 9) {{ const h = Math.max(0, t.height(x, z, 5));
    top = Math.max(top, h); if (h > 3) high++; }}
  return {{ top, high }}; }})()"""
# 0.44.0 4.5 hook: the fill's root is not counted among the world's objects
SCENE = f"""(() => {{ const c = {DRIVER}.layerCtx(); return {{ objects: c.scene.children.filter((o) => o.name !== 'fill').length, atlas: !!c.atlas,
  columns: c.scene.children.filter((o) => o.isMesh && o.count !== undefined && !o.isInstancedMesh && o.geometry
    && o.geometry.type === 'PlaneGeometry').map((o) => o.count) }}; }})()"""


def start(b, d, words, cell):
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0)


def differ(a, c):
    return abs(a['luma'] - c['luma']) > 1e-6 or a['lit'] != c['lit'] or a['mean'] != c['mean']


# the canvas as one frame of the scene (a screenshot of a WebGL canvas reads black: the picture is read in the task
# that draws it)
LOOK = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); await d.still(7, 20);
  await new Promise((r) => setTimeout(r, 0)); d.post().render();
  return document.querySelector('#vg-scene').toDataURL('image/png'); }})()"""


def snap(b, name, cell):
    os.makedirs(OUT, exist_ok=True)
    url = b.page(LOOK)
    with open(f'{OUT}/{name}-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(base64.b64decode(url.split(',', 1)[1]) if url else b'')


def the_grid_world_draws_its_lines(b, d, cell):
    check(f'[{cell}] world:ground: the scene is on the {cell} tier and drew', start(b, d, 'world:ground', cell))
    ground = b.page(ONE_FRAME)
    gh = b.page(HEIGHTS)
    frames = {}
    threes = {}
    for style in GRID:
        ok = start(b, d, f'world:grid,grid:{style}', cell)
        world = b.page(f'{DRIVER}.perf().world') if ok else None
        check(f'[{cell}] grid:{style} shows the grid world hiding the flora',
              bool(world) and world['kind'] == 'grid' and world['off'] == ['flora'], world)
        frames[style] = b.page(ONE_FRAME)
        threes[style] = b.page(THREE)
        snap(b, f'grid-{style}', cell)
        check(f'[{cell}] grid:{style}: the lines light the frame (lit pixels over 150)', frames[style]['lit'] > 150, frames[style])
        check(f'[{cell}] grid:{style}: not the ground\'s frame', differ(frames[style], ground), [frames[style], ground])
        if style == GRID[0]:
            h = b.page(HEIGHTS)
            check(f'[{cell}] the grid\'s ground is squashed (top {h["top"]:.1f} of the ground\'s {gh["top"]:.1f}, '
                  f'{h["high"]} points over 3 u of {gh["high"]})', gh['top'] > 8 and h['top'] < 0.35 * gh['top'] + 1.5
                  and h['high'] <= 0.4 * gh['high'], [h, gh])
    for i, a in enumerate(GRID):
        for c in GRID[i + 1:]:
            check(f'[{cell}] grid:{a} and grid:{c} read differently', any(differ(x, y) for x, y in zip(threes[a], threes[c])), [threes[a], threes[c]])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_data_world_draws_its_glyphs(b, d, cell):
    check(f'[{cell}] world:ground: the scene is on the {cell} tier and drew', start(b, d, 'world:ground', cell))
    ground = b.page(ONE_FRAME)
    base = b.page(SCENE)
    frames = {}
    for style in DATA:
        ok = start(b, d, f'world:data,data:{style}', cell)
        world = b.page(f'{DRIVER}.perf().world') if ok else None
        check(f'[{cell}] data:{style} shows the data world hiding the flora',
              bool(world) and world['kind'] == 'data' and world['off'] == ['flora'], world)
        # the atlas is made once the page's mono face is in: give the glyphs a moment
        poll(lambda: b.page(ONE_FRAME)['lit'] > 150, 20.0, 1.0)
        frames[style] = b.page(ONE_FRAME)
        snap(b, f'data-{style}', cell)
        check(f'[{cell}] data:{style}: the glyphs light the frame (lit pixels over 150)', frames[style]['lit'] > 150, frames[style])
        check(f'[{cell}] data:{style}: not the ground\'s frame', differ(frames[style], ground), [frames[style], ground])
        scene = b.page(SCENE)
        check(f'[{cell}] data:{style}: one more object than the ground\'s (the columns) and one atlas',
              scene['objects'] == base['objects'] + 1 and scene['atlas'], [scene, base])
    for i, a in enumerate(DATA):
        for c in DATA[i + 1:]:
            check(f'[{cell}] data:{a} and data:{c} read differently', differ(frames[a], frames[c]), [frames[a], frames[c]])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_worlds_free_what_they_made(b, d, cell):
    # one page: the forced journey takes the ground into the data world and, from the data world, back (the conductor
    # runs it the other way); what the world made must be gone when the ground is back
    kind = f'{DRIVER}.perf().world?.kind'
    check(f'[{cell}] journey:glyph-rise: the scene is on the {cell} tier and drew', start(b, d, 'journey:glyph-rise', cell))
    entered = poll(lambda: b.page(kind) == 'data', 300.0, 0.5)
    check(f'[{cell}] the journey takes the page into the data world', entered, b.page(kind))
    inside = b.page(SCENE)
    left = poll(lambda: b.page(kind) == 'ground', 300.0, 0.5)
    check(f'[{cell}] the journey back leaves the data world on the same page', left, b.page(kind))
    again = b.page(SCENE)
    # the data world's scene is the ground's plus the columns' one draw: back on the ground it is gone
    check(f'[{cell}] the ground has one object less than the data world did: the columns\' draw is gone',
          again['objects'] == inside['objects'] - 1, [again, inside])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def session(cell, steps, **screen):
    steps = [s for s in steps if ONLY in (None, s.__name__)]
    if not steps:
        return
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell, **screen)
    try:
        for step in steps:
            step(b, d, cell)
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one in CELLS:
    session(one, (the_grid_world_draws_its_lines, the_data_world_draws_its_glyphs))
    # a small coarse picture: it waits for a journey, and a full one drawn in software takes seconds a step
    session(one, (the_worlds_free_what_they_made,), size=(640, 400), dpr=0.6)
vb.done('voidgarden_worlds_grid.py')
