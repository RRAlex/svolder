# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's world seams in a browser (0.43.0 task 2.1): the ground world draws what the scene drew
before the seams, every world kind is reachable by its word and shows as the module says, and the conductor's
journeys change the world. A cell is one engine at one tier (`webgl2`: the stock browser; `webgpu`: the engine's
WebGPU switches); every cell is the software renderer.
  ground_frame_equals_base     `frame(seed, t)` for three seeds (the stills' own) with no world word: the readback
                               statistics are what the scene gave before the seams (recorded on the base, per
                               engine and tier, `BASE` below): the mean colour within 0.02/255, the lit pixels
                               within 8; no console error or page error
  every_world_kind_is_reachable
                               `?vg-debug=world:<kind>` for each of the eight kinds: the driver says the kind and
                               the layers the world hides (the sky and space hide the land, the river and the
                               flora; the grid the flora; the rest none); the stub worlds draw nothing of their
                               own, so a world that hides nothing gives the ground's frame and one that hides
                               layers gives another; one still of each in /tmp/svolder/2.1/stills (for looking)
  every_journey_changes_the_world
                               `?vg-debug=journey:<kind>` for each of the seven journeys: it fires on a downbeat,
                               the world changes in its middle (a reseed with `jump`, then the driver's world
                               is the journey's) and it ends by itself; the webgpu cell runs the climb only;
                               `journey:climb-further` chains (the climb into the sky, then this one)
  a_still_does_not_depend_on_the_stills_before_it
                               `world:<kind>` for each of the eight kinds, and `world:tunnel,fill:off`: a still equals
                               the same still made after other stills (the first after boot included), by an exact
                               hash of the canvas
  the_prepare_frame_leaves_the_picture_alone
                               a world made ahead (`d.prepare`, as the VJ's `vj-prepare` does): the canvas read in the same task
                               right after the calls is the canvas read before them (nothing cleared or drawn by the compile), its
                               compile settles, and the picture drawn after it is the picture drawn before
  a_forced_world_is_built_once   `?vg-debug=world:tunnel`: the layers' build count stays still over 40 steps (the scene
                               compares the kind asked, not the forced one it shows)
  the_chain_takes_a_world_hook_and_a_cover
                               a journey's cover is clear at k 0 and 1, the cover's colour over the picture at k 0.5,
                               in between at k 0.35; a world's post hook is drawn through a pass of its own (a
                               hook that halves the picture halves it; one that returns its input is the same
                               picture), and the identity puts the plain composite back
Usage: python3 voidgarden_worlds.py chromium|firefox [webgl2,webgpu] [--record] [--only=<check function>]
`--record` prints the base's frame statistics for `BASE` (run it with SMOKE_WEB at the base's web directory) and
checks nothing. `BASE` goes red on any change of the stills' look (a land type, a palette, a layer): re-record it
then with the base at the look to record."""
import json
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
RECORD = '--record' in sys.argv
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), None)
OUT = '/tmp/svolder/2.1/stills'

SEEDS = [[7, 20], [8, 2], [3, 9]]
FRAMES = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const out = [];
  for (const [seed, t] of {json.dumps(SEEDS)}) {{ const f = await d.frame(seed, t); out.push({{ mean: f.mean, luma: f.luma, lit: f.lit }}); }}
  return out; }})()"""
ONE_FRAME = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const f = await d.frame(7, 20);
  return {{ mean: f.mean, luma: f.luma, lit: f.lit }}; }})()"""
# the frame statistics of the three seeds, per engine and tier (recorded with `--record`: seeds 7 and 3
# fly the plains form, 8 the offset one; their first worlds are twin rivers, braided delta and crystal gorge country;
# the centre piece of a still is the section's pick (the sphere, ribbon, monolith or landbars); the firefox rows are recorded on llvmpipe)
# 3.6's slab: the flash bolt starts at the slab's centre record, so seeds 7 and 3 (a slab pick) moved, 8 is exact;
# controller look 12-18
# wave 4's land objects (4.3 beacons and crystals, 4.4 spires) are in the ground's frames, recorded at release-0.46.0 909ef247b
# recorded again with the shorter shots (motion.js SHOT_BARS): seeds 7 and 3 are in another shot by then, 8 (at 2 s) is exact
# the near trees stand upright (flora.js's profiles) in the frames
# seed 8 looks at a sun behind a hill: its land no longer glows through the hill, so it is darker (seeds 7 and 3 are exact)
BASE = {
    ('chromium', 'webgl2'): [
        {'mean': [5.891, 4.716, 29.685], 'luma': 6.769, 'lit': 963},
        {'mean': [44.566, 15.710, 8.604], 'luma': 21.332, 'lit': 7029},
        {'mean': [8.154, 64.710, 74.196], 'luma': 53.371, 'lit': 10751},
    ],
    ('chromium', 'webgpu'): [
        {'mean': [5.894, 4.718, 29.686], 'luma': 6.771, 'lit': 965},
        {'mean': [44.572, 15.712, 8.608], 'luma': 21.335, 'lit': 7030},
        {'mean': [8.152, 64.695, 74.179], 'luma': 53.359, 'lit': 10751},
    ],
    ('firefox', 'webgl2'): [
        {'mean': [5.913, 4.737, 29.716], 'luma': 6.790, 'lit': 969},
        {'mean': [44.598, 15.709, 8.640], 'luma': 21.340, 'lit': 7032},
        {'mean': [8.151, 64.690, 74.168], 'luma': 53.354, 'lit': 10747},
    ],
    ('firefox', 'webgpu'): [
        {'mean': [5.915, 4.737, 29.723], 'luma': 6.792, 'lit': 970},
        {'mean': [44.600, 15.710, 8.640], 'luma': 21.341, 'lit': 7031},
        {'mean': [8.151, 64.692, 74.171], 'luma': 53.356, 'lit': 10747},
    ],
}
MEAN_TOL = 0.02
LIT_TOL = 8

KINDS = ['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data']
HIDES = {'sky': ['land', 'river', 'flora'], 'space': ['sky', 'land', 'river', 'flora'],  # 0.43.0 2.5 hook: space hides the sky layer too
         'grid': ['flora'],
         'tunnel': ['river', 'flora', 'beacons', 'marks', 'objects'],  # 0.43.0 2.7 hook
         'underwater': ['sky', 'river', 'flora'],  # 0.43.0 2.6 hook
         'data': ['flora']}  # 0.43.0 2.8 hook: the data world hides the flora
# the world each journey ends in (a forced journey goes to the module that owns it)
JOURNEYS = [('climb', 'sky'), ('climb-further', 'space'), ('dive', 'underwater'), ('approach', 'tunnel'),
            ('dissolve', 'grid'), ('flip', 'mirror'), ('glyph-rise', 'data')]
# the seconds each journey takes at Full (vj/journey.js JOURNEYS)
JOURNEY_DUR = {'climb': 7, 'climb-further': 7, 'dive': 5, 'approach': 8, 'dissolve': 5, 'flip': 3, 'glyph-rise': 6}
# the longest a journey session waits for the journey to show and end (s); a step's dt is capped, so a software page
# at one or two steps a second plays the chained climbs (two journeys of 7 s) slower than the wall clock
WAIT = 200.0

# the page's steps: the bar, the journey's slot, the world's kind and the VJ's events
REC = """(() => { window.__rec = []; let prev = null, last = null;
  window.__vgSteps.addEventListener('step', (e) => { const s = e.detail, V = s.vj;
    const bar = Math.floor(s.director.beat / 4); const at = e.timeStamp, gap = last === null ? 0 : at - last; last = at;
    window.__rec.push({ down: prev !== null && bar !== prev, gap, dt: s.dt, j: V.journey.kind, k: V.journey.k,
      wk: s.director.worldKind, w: V.warp.kind,
      ev: s.events.filter((x) => x.type.startsWith('vj-') || x.type === 'reseed')
        .map((x) => x.type + ':' + (x.kind || '') + (x.jump ? ':jump' : '')) });
    prev = bar; });
  return 1; })()"""


def start(b, d, words, cell):
    # the land tube unless a word names the corridor: half the seeds are the sponge corridor otherwise
    if 'tunnel' in words and 'tube:' not in words:
        words += ',tube:land'
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    ok = tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0)
    return ok


def started(recs, word):
    """The index of the first record where the journey `word` begins (the one before it is another's): a journey
    already running at the first record began before the recorder did, so it does not count."""
    return next((n for n in range(1, len(recs)) if recs[n]['j'] == word and recs[n - 1]['j'] != word), None)


def ended(recs, word):
    """Whether the journey `word` has begun in `recs` and ended since."""
    i = started(recs, word)
    return i is not None and any(r['j'] != word for r in recs[i:])


def ground_frame_equals_base(b, d, cell):
    check(f'[{cell}] the scene is on the {cell} tier and drew', start(b, d, 'vj:off,atmo:none', cell))
    got = b.page(FRAMES)
    if RECORD:
        print(json.dumps({'engine': vb.engine, 'cell': cell, 'frames': got}))
        return
    want = BASE[(vb.engine, cell)]
    if want is None:
        check(f'[{cell}] the base\'s statistics are recorded', False, got)
        return
    worst = max(abs(a - w) for g, ws in zip(got, want) for a, w in zip(g['mean'] + [g['luma']], ws['mean'] + [ws['luma']]))
    lit = max(abs(g['lit'] - ws['lit']) for g, ws in zip(got, want))
    check(f'[{cell}] the ground\'s frames equal the base\'s (mean within {MEAN_TOL}/255, lit pixels within {LIT_TOL})',
          worst <= MEAN_TOL and lit <= LIT_TOL, {'worst': round(worst, 4), 'lit': lit, 'got': got, 'want': want})
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def every_world_kind_is_reachable(b, d, cell):
    os.makedirs(OUT, exist_ok=True)
    frames = {}
    for kind in KINDS:
        # 0.44.0 2.3 hook (a seeded atmosphere would change the mirror's frame); the centre piece is pinned to the sphere: the slab's
        # wear followed the page's history, and the pin keeps this case about the mirror
        ok = start(b, d, f'world:{kind},atmo:none,centre:sphere', cell)
        world = b.page(f'{DRIVER}.perf().world') if ok else None
        check(f'[{cell}] world:{kind} shows the {kind} world hiding {HIDES.get(kind, [])}',
              bool(world) and world['kind'] == kind and world['off'] == HIDES.get(kind, []), world)
        frames[kind] = b.page(ONE_FRAME)
        with open(f'{OUT}/world-{kind}-{vb.engine}-{cell}.png', 'wb') as f:
            f.write(b.shot())
    ground = frames['ground']
    for kind in KINDS[1:]:
        same = frames[kind]['lit'] == ground['lit'] and abs(frames[kind]['luma'] - ground['luma']) < 1e-6
        # the mirror is a post hook and the readback frame has no post pass: its stub frame is the ground's
        # (voidgarden_worlds_water.py looks at the mirror's picture)
        hides = kind in HIDES
        check(f'[{cell}] the {kind} stub {"hides layers, so its frame differs from the ground\'s" if hides else "draws nothing new: the ground\'s frame"}',
              same != hides, [frames[kind], ground])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def every_journey_changes_the_world(b, d, cell):
    for word, target in JOURNEYS[:1] if cell == 'webgpu' else JOURNEYS:
        words = f'journey:{word}'
        check(f'[{cell}] {words}: the scene is on the {cell} tier and drew', start(b, d, words, cell))
        b.page(f'{DRIVER}.hold(0, 60)')
        b.page(REC)
        poll(lambda: ended(b.page('window.__rec') or [], word), WAIT, 0.5)
        recs = b.page('window.__rec') or []
        i = started(recs, word)
        check(f'[{cell}] {words}: the journey fires', i is not None, [r['j'] for r in recs[-3:]])
        if i is None:
            continue
        if word == 'climb-further':
            # from the ground it chains: the climb into the sky first, this one from the sky on
            check(f'[{cell}] {words}: it follows the climb into the sky it chains through', recs[i - 1]['j'] == 'climb', recs[max(0, i - 1):i + 1])
        else:
            check(f'[{cell}] {words}: it fires on a downbeat', recs[i]['down'], recs[max(0, i - 1):i + 1])
        check(f'[{cell}] {words}: the journey is no warp', all(r['w'] is None for r in recs), [r['w'] for r in recs if r['w']][:3])
        jumps = [n for n, r in enumerate(recs) if r['j'] == word and any(e == 'reseed::jump' for e in r['ev'])]
        check(f'[{cell}] {words}: the world changes once in its middle (a reseed with jump)',
              bool(jumps) and recs[jumps[0]]['j'] == word and 0.4 <= recs[jumps[0]]['k'] <= 0.7, [recs[n]['k'] for n in jumps[:2]])
        check(f'[{cell}] {words}: and it is the {target} world', bool(jumps) and recs[jumps[0]]['wk'] == target,
              [recs[n]['wk'] for n in jumps[:2]])
        end = next((n for n in range(i, len(recs)) if recs[n]['j'] != word), None)
        # it ends by itself when the step that ends it carries the journey's k to 1; a journey cut short (a step over 1 s
        # ends every effect) ends with k well short of 1. The wall time of a step says nothing of that: a software page
        # takes seconds a step at a world change and under load, and the conductor reads the step's dt, not the wall
        slow = max(range(i, end if end is not None else len(recs)), key=lambda n: recs[n]['gap'])
        reached = (end is not None and (recs[end]['dt'] or 0) <= 1
                   and recs[end - 1]['k'] + (recs[end]['dt'] or 0) / JOURNEY_DUR[word] >= 0.95)
        check(f'[{cell}] {words}: it ends by itself (the step that ends it reaches k 1 within 1 s, it is not cut short)', reached,
              {'steps': len(recs) - i, 'end': end is not None and {'dt': recs[end]['dt'], 'after_k': round(recs[end - 1]['k'], 3)},
               'slowest': {'gap': round(recs[slow]['gap']), 'k': round(recs[slow]['k'], 3), 'wk': recs[slow]['wk']}})
        world = b.page(f'{DRIVER}.perf().world')
        check(f'[{cell}] {words}: the driver shows the {target} world', bool(world) and world['kind'] in (target, 'ground'), world)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


STEPS = "(() => __core.theme.driver.perf().steps)()"
BUILDS = "(() => __core.theme.driver.perf().world?.builds ?? null)()"


def a_forced_world_is_built_once(b, d, cell):
    check(f'[{cell}] world:tunnel: the scene is on the {cell} tier and drew', start(b, d, 'world:tunnel', cell))
    first = b.page(BUILDS)
    steps = b.page(STEPS)
    poll(lambda: b.page(STEPS) >= steps + 40, 60.0, 0.3)
    check(f'[{cell}] world:tunnel: the layers are built once, not at each step', first is not None and b.page(BUILDS) == first,
          [first, b.page(BUILDS), steps, b.page(STEPS)])
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


CHAIN = f"""(async () => {{
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const {{ createV }} = await import(base + 'vj/state.js');
  const {{ IDENTITY }} = await import(base + 'worlds/index.js');
  const d = {DRIVER};
  d.freeze(); d.hold(0, 60);
  await d.still(7, 20);
  await new Promise((r) => setTimeout(r, 0));
  const P = d.post(); const ctx = d.layerCtx();
  const canvas = document.querySelector('#vg-scene');
  const W = 160, H = 100;
  const shot = () => {{ const o = document.createElement('canvas'); o.width = W; o.height = H;
    const g = o.getContext('2d'); g.drawImage(canvas, 0, 0, W, H); return g.getImageData(0, 0, W, H).data; }};
  const draw = (V) => {{ P.setVj(V, {{ budget: {{ vjfx: true }} }}); P.render(); return shot(); }};
  const mean = (a) => {{ let s = 0; for (let i = 0; i < a.length; i += 4) s += a[i] + a[i + 1] + a[i + 2]; return s / (a.length / 4 * 3); }};
  const diff = (a, c) => {{ let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - c[i]) + Math.abs(a[i + 1] - c[i + 1]) + Math.abs(a[i + 2] - c[i + 2]); return s / (a.length / 4 * 3); }};
  const journey = (kind, k) => {{ const V = createV(); Object.assign(V.journey, {{ kind, from: 'ground', to: 'sky', k, dur: 7, reverse: false }}); return V; }};
  const neutral = createV();
  const N = draw(neutral);
  const out = {{ base: mean(N) }};
  out.k0 = diff(N, draw(journey('climb', 0)));
  out.k1 = diff(N, draw(journey('climb', 1)));
  out.mid = mean(draw(journey('climb', 0.5)));
  out.part = mean(draw(journey('climb', 0.35)));
  draw(neutral);
  // the world's post hook: a pass of its own
  out.rest = (ctx.world.post === IDENTITY);
  ctx.world.post = (tex) => ctx.S.vec4(tex.rgb.mul(0.5), 1); ctx.chain.applyWorld();
  out.half = mean(draw(neutral));
  const same = (tex) => tex; ctx.world.post = same; ctx.chain.applyWorld();
  out.same = diff(N, draw(neutral));
  ctx.world.post = IDENTITY; ctx.chain.applyWorld();
  out.back = diff(N, draw(neutral));
  return out; }})()"""


def the_chain_takes_a_world_hook_and_a_cover(b, d, cell):
    check(f'[{cell}] the scene is on the {cell} tier and drew', start(b, d, 'vj:off,atmo:none', cell))
    r = b.page(CHAIN)
    check(f'[{cell}] a journey\'s cover is clear at k 0 and 1 (the picture is the plain one)', r['k0'] < 0.5 and r['k1'] < 0.5, r)
    check(f'[{cell}] at k 0.5 the picture is the cover\'s colour (the cloud: about 225 of 255)', r['mid'] > 200, r)
    check(f'[{cell}] at k 0.35 it is between the picture and the cover', r['base'] + 5 < r['part'] < r['mid'], r)
    check(f'[{cell}] the post hook is the identity at rest', r['rest'], r)
    check(f'[{cell}] a hook that halves the picture is drawn (the pass of its own)', 0.4 * r['base'] < r['half'] < 0.6 * r['base'], r)
    check(f'[{cell}] a hook that returns its input gives the same picture', r['same'] < 1.5, r)
    check(f'[{cell}] the identity puts the plain composite back', r['back'] < 1.5, r)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


PREPARE = f"""(async () => {{
  const d = {DRIVER};
  d.freeze(); d.hold(0, 60);
  await d.still(7, 20);
  await new Promise((r) => setTimeout(r, 0));
  const P = d.post();
  const canvas = document.querySelector('#vg-scene');
  const W = 160, H = 100;
  const shot = () => {{ const o = document.createElement('canvas'); o.width = W; o.height = H;
    const g = o.getContext('2d'); g.drawImage(canvas, 0, 0, W, H); return g.getImageData(0, 0, W, H).data; }};
  const diff = (a, c) => {{ let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - c[i]) + Math.abs(a[i + 1] - c[i + 1]) + Math.abs(a[i + 2] - c[i + 2]); return s / (a.length / 4 * 3); }};
  const mean = (a) => {{ let s = 0; for (let i = 0; i < a.length; i += 4) s += a[i] + a[i + 1] + a[i + 2]; return s / (a.length / 4 * 3); }};
  P.render();
  const before = shot();
  // the prepare frame: the same task, the canvas read before and right after the calls that make the world ahead
  const asked = d.prepare('underwater', 5);
  const during = shot();
  const out = {{ asked, during: diff(before, during), lit: mean(before) }};
  const t0 = performance.now();
  while (d.waiting('underwater', 5) && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 100));
  out.waited = Math.round(performance.now() - t0); out.settled = !d.waiting('underwater', 5);
  P.render();
  out.after = diff(before, shot());
  d.prepare(null);
  return out; }})()"""


def the_prepare_frame_leaves_the_picture_alone(b, d, cell):
    check(f'[{cell}] the scene is on the {cell} tier and drew', start(b, d, 'vj:off', cell))
    r = b.page(PREPARE)
    check(f'[{cell}] a world is made ahead', r['asked'] is True, r)
    check(f'[{cell}] the canvas is as it was right after the calls that make it (nothing cleared or drawn)', r['during'] < 0.5 and r['lit'] > 2, r)  # lit: the still is not blank (seed 7's blue pair reads 5.0)
    check(f'[{cell}] its compile settles', r['settled'], r)
    check(f'[{cell}] the picture drawn after it is the picture drawn before', r['after'] < 1.5, r)
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


STILLS = f"""(async (seeds) => {{
  const d = {DRIVER};
  d.freeze(); d.hold(0, 60);
  const canvas = document.querySelector('#vg-scene');
  const out = [];
  for (const seed of seeds) {{
    await d.still(seed, 20);
    await new Promise((r) => setTimeout(r, 0));
    d.post().render();
    const o = document.createElement('canvas'); o.width = 160; o.height = 90;
    const g = o.getContext('2d'); g.drawImage(canvas, 0, 0, 160, 90);
    const px = g.getImageData(0, 0, 160, 90).data;
    let h = 0; for (let i = 0; i < px.length; i++) h = (Math.imul(h, 31) + px[i]) | 0;
    out.push(h);
  }}
  return out; }})"""


def a_still_does_not_depend_on_the_stills_before_it(b, d, cell):
    # a world's pick (the tunnel's style under fill:off) reads the eased colour pair: a still sets its own first; the
    # beacons stand on the world's flight line and ground, which the world's build sets after the layers' build
    for words in [f'world:{kind}' for kind in KINDS] + ['world:tunnel,fill:off']:
        check(f'[{cell}] {words}: the scene is on the {cell} tier and drew', start(b, d, words, cell))
        seeds = [3, 7, 5, 11, 2]
        # a call each: five stills drawn in software can take longer than one call may
        forward = [b.page(f'{STILLS}([{seed}])')[0] for seed in seeds]
        back = [b.page(f'{STILLS}([{seed}])')[0] for seed in seeds[::-1]][::-1]
        check(f'[{cell}] {words}: each still equals the same still made after other stills (the first after boot included)',
              forward == back, {'seeds': seeds, 'forward': forward, 'back': back})
        found = vb.logs(b)
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def session(cell, steps, **screen):
    steps = [s for s in steps if (s is ground_frame_equals_base if RECORD else ONLY in (None, s.__name__))]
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
    session(one, (ground_frame_equals_base, every_world_kind_is_reachable, a_forced_world_is_built_once,
                  the_chain_takes_a_world_hook_and_a_cover, the_prepare_frame_leaves_the_picture_alone,
                  a_still_does_not_depend_on_the_stills_before_it))
    # a small coarse picture: the journeys are read step by step, and a full one drawn in software takes seconds a step
    session(one, (every_journey_changes_the_world,), size=(640, 400), dpr=0.6)
vb.done('voidgarden_worlds.py')
