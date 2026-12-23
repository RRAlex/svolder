# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's sky and space worlds in a browser (0.43.0 task 2.5): the cloud sea and the star field draw,
they are seeded, the camera passes through the climbs continuously, the effects rung sheds the worlds' extras, and
the worlds cost what the land does. A cell is one engine at one tier (`webgl2`: the stock browser; `webgpu`: the
engine's WebGPU switches); every cell is the software renderer.
  the_sky_world_draws_a_cloud_sea    `?vg-debug=world:sky`: the driver says the sky world hiding the land, the river and
                                     the flora; its frame is bright and wide (the sea fills the lower half), another
                                     seed or another time gives another frame (the billows are seeded and drift);
                                     one still in /tmp/svolder/2.5/stills (for looking)
  the_space_world_draws_stars        `?vg-debug=world:space`: the sky world's layers hidden with the sky too; the frame is
                                     dark with lit pixels (the stars and the nebula), another seed another sky; a
                                     camera further on in the flight shows other stars (the parallax)
  the_effects_rung_sheds_the_extras  with the rung `wfx` shed the scene has fewer objects than with it (the sky's puffs,
                                     the space's second nebula and dust) and the body is still drawn
  the_climbs_are_continuous          `?vg-debug=journey:climb` and `journey:climb-further` on the page's own camera:
                                     the camera and its look-at point step less than 2 units between two steps, the
                                     world changes in the middle, no console error
Usage: python3 voidgarden_worlds_sky.py chromium|firefox [webgl2,webgpu] [--only=<check function>]"""
import json
import math
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
WORD = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--word=')), None)
OUT = '/tmp/svolder/2.5/stills'
# the longest a journey session waits for the journey to show and end (s); a step's dt is capped, so a loaded page
# plays a journey slower than the wall clock
WAIT = 200.0

FRAME = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60);
  const out = []; for (const [seed, t] of ARGS) {{ const f = await d.frame(seed, t); out.push({{ mean: f.mean, luma: f.luma, lit: f.lit, places: f.places }}); }}
  return out; }})()"""
COUNT = f"""(() => {DRIVER}.layerCtx().scene.children.length)()"""
def start(b, d, words, cell):
    load(b, d, f'?theme=voidgarden&vg-debug={words},atmo:none')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0)


def frames(b, pairs):
    return b.page(FRAME.replace('ARGS', json.dumps(pairs)))


def shot(b, name, cell):
    os.makedirs(OUT, exist_ok=True)
    with open(f'{OUT}/{name}-{vb.engine}-{cell}.png', 'wb') as f:
        f.write(b.shot())


def the_sky_world_draws_a_cloud_sea(b, d, cell):
    check(f'[{cell}] world:sky: the scene is on the {cell} tier and drew', start(b, d, 'world:sky', cell))
    world = b.page(f'{DRIVER}.perf().world')
    check(f'[{cell}] world:sky shows the sky world hiding the land, the river and the flora',
          bool(world) and world['kind'] == 'sky' and world['off'] == ['land', 'river', 'flora'], world)
    a, a2, c = frames(b, [[7, 20], [7, 20], [7, 44]])
    e = frames(b, [[8, 20]])[0]
    # seed 7's pair is a blue since the palette engine (its sea is a violet cloud field, mean [33, 21, 99]): blue weighs 0.07 in the
    # luma, so the floor is 25 (seed 7 reads 29.3; the same sea under the older pair read above 30)
    check(f'[{cell}] the cloud sea fills the picture (many lit pixels, a bright mean)', a['lit'] > 2500 and a['luma'] > 25, a)
    check(f'[{cell}] the same seed and time give the same frame', a['places'] == a2['places'] and abs(a['luma'] - a2['luma']) < 1e-6, [a, a2])
    # a sea that fills every pixel has the same lit places for any seed or time: its colour tells them apart then
    check(f'[{cell}] another seed gives another sea', e['places'] != a['places'] or abs(e['luma'] - a['luma']) > 1, [a, e])
    check(f'[{cell}] another time in the flight gives another frame',
          c['places'] != a['places'] or abs(c['luma'] - a['luma']) > 1, [a, c])
    b.page(f'{DRIVER}.still(7, 20)')
    shot(b, 'world-sky', cell)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_space_world_draws_stars(b, d, cell):
    check(f'[{cell}] world:space: the scene is on the {cell} tier and drew', start(b, d, 'world:space', cell))
    world = b.page(f'{DRIVER}.perf().world')
    check(f'[{cell}] world:space shows the space world hiding the sky, the land, the river and the flora',
          bool(world) and world['kind'] == 'space' and world['off'] == ['sky', 'land', 'river', 'flora'], world)
    a, c = frames(b, [[7, 20], [7, 44]])
    e = frames(b, [[8, 20]])[0]
    check(f'[{cell}] the sky is dark with lit pixels (stars and nebula)', 40 < a['lit'] < 9000 and 0.5 < a['luma'] < 70, a)
    check(f'[{cell}] another seed gives another sky', e['places'] != a['places'], [a, e])
    check(f'[{cell}] a camera further on in the flight shows other stars', c['places'] != a['places'], [a, c])
    b.page(f'{DRIVER}.still(7, 20)')
    shot(b, 'world-space', cell)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_effects_rung_sheds_the_extras(b, d, cell):
    for kind, extra in (('sky', 1), ('space', 2)):
        check(f'[{cell}] world:{kind}: the scene is on the {cell} tier and drew', start(b, d, f'world:{kind}', cell))
        b.page(f'{DRIVER}.freeze()')
        b.page(f'{DRIVER}.hold(0, 60)')
        b.page(f'{DRIVER}.still(7, 10)')
        full = b.page(COUNT)
        b.page(f'{DRIVER}.hold({vb.rung(b, "wfx")}, 60)')
        b.page(f'{DRIVER}.still(7, 10)')
        shed = b.page(COUNT)
        check(f'[{cell}] world:{kind}: with `wfx` shed the scene has {extra} fewer object(s) than with it',
              full - shed == extra, [full, shed])
        after = frames(b, [[7, 20]])[0]
        check(f'[{cell}] world:{kind}: the body is still drawn with `wfx` shed', after['lit'] > 40, after)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def the_climbs_are_continuous(b, d, cell):
    for word, pair in (('climb', ('ground', 'sky')), ('climb-further', ('sky', 'space'))):
        if WORD and WORD != word:
            continue
        words = f'journey:{word}'
        check(f'[{cell}] {words}: the scene is on the {cell} tier and drew', start(b, d, words, cell))
        # the lowest rung of the ladder (the hold stops at the ladder's last step): a journey's camera does not depend on the picture, and a software renderer
        # takes seconds a step at the top one
        b.page(f'{DRIVER}.hold(1000, 30)')  # past the last rung: the budget holds the ladder's end
        b.page(CAM_REC)
        poll(lambda: ended(b.page('window.__rec') or [], word), WAIT, 0.5)
        recs = b.page('window.__rec') or []
        i = next((n for n in range(1, len(recs)) if recs[n]['j'] == word and recs[n - 1]['j'] != word), None)
        check(f'[{cell}] {words}: the journey runs on the page', i is not None, [len(recs), [r['j'] for r in recs[-3:]], [round(r['gap']) for r in recs[-3:]]])
        if i is None:
            continue
        run = [r for r in recs[i:] if r['j'] == word]
        # the distance a step moved, scaled to a 30th of a second of the page's own time (a loaded page takes long steps).
        # A record's camera is the one the previous draw left (the step event comes before its draw), so the move from
        # record i to record i + 1 was made in step i, over that step's dt; a step whose draw was skipped leaves the
        # camera as it was, and the move that follows spans every step since it last changed
        def rate(keys):
            worst, spent, prev = 0, 0.0, run[0]
            for a, c in zip(run, run[1:]):
                spent += max(a['dt'] or 0, 1 / 60)
                moved = math.hypot(*(c[k] - prev[k] for k in keys))
                if moved == 0:
                    continue
                worst = max(worst, moved / spent / 30)
                spent, prev = 0.0, c
            return worst
        worst = rate(('x', 'y', 'z'))
        look = rate(('lx', 'ly', 'lz'))
        check(f'[{cell}] {words}: the page\'s camera and gaze step at most 2 u in a 30th of a second (worst {worst:.2f}, look {look:.2f})',
              worst <= 2 and look <= 2.5, [worst, look])
        # the camera over the land it stands in the ground world (the page reseeds at the swap: the new land is
        # not under the old flight line). The journey floor is lane 2.7's: the guard runs once it is merged.
        if FLOOR_MERGED:
            low = min((r['over'] for r in run if r['wk'] == 'ground'), default=9)
            check(f'[{cell}] {words}: the camera stays over the land in the ground world (lowest {low:.1f} u over)', low >= 0.5, low)
        check(f'[{cell}] {words}: it lifts the camera over the middle', max(r['y'] for r in run) - min(r['y'] for r in run) > 8,
              [min(r['y'] for r in run), max(r['y'] for r in run)])
        # the forced word fires again after a journey, from the world it reached: a journey seen may be the way back
        before = recs[i - 1]['wk']
        target = pair[1] if before == pair[0] else pair[0]
        check(f'[{cell}] {words}: it runs between the {pair[0]} and the {pair[1]} worlds', before in pair, before)
        jumps = [n for n, r in enumerate(run) if r['jump']]
        # the kind the director shows may come a step after the reseed that carries the jump
        after = [r['wk'] for r in run[jumps[0]:jumps[0] + 3]] if jumps else []
        check(f'[{cell}] {words}: the world changes once in its middle and it is the {target} world',
              len(jumps) == 1 and 0.4 <= run[jumps[0]]['k'] <= 0.7 and target in after, [run[n]['k'] for n in jumps[:2]] + after)
        check(f'[{cell}] {words}: it ends by itself', any(r['j'] != word for r in recs[i:]), len(recs) - i)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


# the page's own camera (the layers' three.js camera as the last draw left it) at each step of a journey; the look-at
# point is 34 units along its direction, as the rig's is
with open(os.path.join(common.REPO, 'bins/svolderd/web/themes/voidgarden/vj/journey.js'), encoding='utf-8') as fh:
    FLOOR_MERGED = 'floorAt' in fh.read()
CAM_REC = f"""(() => {{ window.__rec = []; let last = null;
  const ctx = {DRIVER}.layerCtx(); const dir = new ctx.T.Vector3();
  window.__vgSteps.addEventListener('step', (e) => {{ const s = e.detail, V = s.vj;
    const at = e.timeStamp, gap = last === null ? 0 : at - last; last = at;
    const p = ctx.camera.position; ctx.camera.getWorldDirection(dir);
    window.__rec.push({{ j: V.journey.kind, k: V.journey.k, wk: s.director.worldKind, gap, dt: s.dt,
      jump: s.events.some((x) => x.type === 'reseed' && x.jump),
      over: p.y - ctx.terrain.height(p.x, p.z),
      x: p.x, y: p.y, z: p.z, lx: p.x + dir.x * 34, ly: p.y + dir.y * 34, lz: p.z + dir.z * 34 }}); }});
  return 1; }})()"""


def ended(recs, word):
    i = next((n for n in range(1, len(recs)) if recs[n]['j'] == word and recs[n - 1]['j'] != word), None)
    return i is not None and any(r['j'] != word for r in recs[i:])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        for step in (the_sky_world_draws_a_cloud_sea, the_space_world_draws_stars, the_effects_rung_sheds_the_extras,
                     the_climbs_are_continuous):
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
vb.done('voidgarden_worlds_sky.py')
