# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's centre-piece seam in a browser, both tiers: today's hero is the kind `sphere` and the seam
moves nothing. A cell is one engine at one tier (as voidgarden_hero.py); every cell is the software renderer. A picture
is a hash of a 160 x 100 readback, so "equal" is pixel for pixel.
  sphere_equals_no_word             the `centre:sphere` still of three seeds, each at rest and after 24 steps, whole scene and the
                                    hero with the swarm alone, equals the no-word still at a section whose pick is the sphere (same run, same tree)
  (merge proof, VG_CENTRE_BASE=1)   the same stills against the hashes the tree before the seam drew (fixtures/voidgarden-centre-base.json,
                                    recorded from that tree's web dir with SMOKE_WEB=<dir> VG_CENTRE_RECORD=<file>); not in the gate
  a_still_is_deterministic          the same seed, section and word give the same picture twice, and a VJ ask moves nothing
  a_kind_without_a_module_is_the_sphere   each forced kind that has no module yet draws the sphere's picture (and says so
                                    in the log); one that has draws a picture of its own
  the_sections_pick_shows_at_once   with no word a still at section n shows centre.shown == the pick of that section (centre.js `centreAt`)
  every_kind_builds_at_the_phone_budget   each kind forced, hero rung at its floor: builds, compiles, draws lit pixels, no console error
  a_returning_sphere_is_made_ahead   a world that shows another kind, then a world that shows the sphere, prepared ahead: the take makes no
                                    pipeline for the sphere's parts (taken cold it makes them) and no more than the bare floor (the same
                                    take with the centre pinned to the sphere in both worlds), each on a page of its own
  a_vj_return_to_the_sphere_is_made_ahead   in one world another kind shows from the first update, then the VJ's swap brings the sphere back: its parts
                                    make no node build and no pipeline (a cold return makes both)
  a_made_ahead_take_builds_no_centre_or_land_node   a ground world (seed 27 -> 28) whose pick is each kind with a module (bars, ribbon,
                                    monolith, landbars) prepared ahead, then taken: the node builds of the centre layer and of the land
                                    layer, counted per layer, are 0 (taken cold the kind builds its own), each on a page of its own
  no_console_error_or_warning       the cell's whole log, CSP and page errors
With WEB_CHECK_SHOTS=<dir>, a still per kind is written there as centre-<cell>-<kind>.png.
Usage: python3 voidgarden_centre.py chromium|firefox [webgl2,webgpu]"""
import json
import os
import sys
import time

import common

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
fails = []
passed = 0
t0 = time.time()
HERE = os.path.dirname(os.path.abspath(__file__))
BASE_FILE = os.path.join(HERE, 'fixtures', 'voidgarden-centre-base.json')
RECORD = os.environ.get('VG_CENTRE_RECORD')
BASE = os.environ.get('VG_CENTRE_BASE') == '1'
recorded = {}

CHROMIUM_WEBGPU = ['--enable-unsafe-webgpu', '--enable-features=Vulkan',
                   '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader']
FIREFOX_WEBGPU = ['user_pref("dom.webgpu.enabled", true);']

HOOK = """window.__vg = { logs: [], csp: [] };
for (const k of ['warn', 'error']) { const o = console[k].bind(console);
  console[k] = (...a) => { window.__vg.logs.push(k + ': ' + a.map(String).join(' ').slice(0, 300)); o(...a); }; }
window.__vg.info = [];
{ const o = console.info.bind(console);
  console.info = (...a) => { window.__vg.info.push(a.map(String).join(' ').slice(0, 300)); o(...a); }; }
addEventListener('securitypolicyviolation', (e) => window.__vg.csp.push(e.violatedDirective + ' ' + e.blockedURI));
addEventListener('error', (e) => window.__vg.logs.push('error: ' + e.message));
addEventListener('unhandledrejection', (e) => window.__vg.logs.push('rejection: ' + e.reason));"""
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""

# one gpu on a canvas of the page; `make(word, seed)` builds a layer stack (the `centre` option is ignored by a tree
# that has no seam), `frame(layers, opts)` draws one frame from rest and returns the picture's hash and statistics
SETUP = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createRig } = await import(base + 'motion.js');
  const { createDirector } = await import(base + 'director.js');
  let centreMod = null;
  try { centreMod = await import(base + 'layers/centre.js'); } catch (e) { centreMod = null; }
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 200;
  document.body.append(canvas);
  const gpu = await createGpu({ canvas, forceWebGL: FORCE });
  gpu.size(320, 200);
  const target = gpu.target(160, 100);
  const loud = { bass: 0.5, mid: 0.4, high: 0.3, loud: 0.5, l: 0.4, r: 0.4, width: 0.5, flux: 0.2, cent: 0.45, flat: 0.2 };
  const make = (word, seed) => createLayers(gpu, { seed, centre: word });
  const heroOf = (layers) => layers.list.find((l) => l.name === 'hero');
  const hash = (px) => { let h = 2166136261; for (let i = 0; i < px.length; i++) { h ^= px[i]; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16); };
  /** One frame from rest: the rig and the layers stepped `steps` times (30 a second); at 0 steps a still (`dt` 0). */
  const frame = async (layers, { seed = 5, steps = 0, solo = null, sections = 0, events = [], q = 1, beat = 0 } = {}) => {
    const rig = createRig({ seed });
    const director = createDirector();
    director.state.seed = seed;
    director.state.sections = sections;
    director.state.beat = beat;
    layers.build(seed);
    if (solo) layers.setOff(layers.list.map((l) => l.name).filter((n) => !solo.includes(n)));
    else layers.setOff([]);
    const t = steps / 30;
    for (let i = 0; i < Math.max(steps, 1); i++) {
      rig.step(1 / 30, { motion: 'full', features: { ...loud }, cues: {}, director: director.state, events: [], aspect: 1.6,
        terrain: layers.ctx.terrain ?? undefined });
      if (i < steps - 1) {
        layers.update({ t: (i + 1) / 30, dt: 1 / 30, cam: rig.cam, u: { ...rig.u, colRate: 1 }, budget: { q, hero: q }, palette: ['#7fe0ff', '#ff7a4d'],
          seed, director: director.state, events: [], viewH: 200 });
      }
    }
    layers.update({ t, dt: steps ? 1 / 30 : 0, cam: rig.cam, u: { ...rig.u, colRate: 1 }, budget: { q, hero: q }, palette: ['#7fe0ff', '#ff7a4d'], seed,
      director: director.state, events, viewH: 200 });
    await gpu.compile(layers.ctx.scene, layers.ctx.camera);
    const was = layers.ctx.camera.aspect;
    layers.ctx.camera.aspect = target.width / target.height;
    layers.ctx.camera.updateProjectionMatrix();
    const px = await gpu.read(layers.ctx.scene, layers.ctx.camera, target);
    layers.ctx.camera.aspect = was;
    layers.ctx.camera.updateProjectionMatrix();
    let lit = 0;
    for (let i = 0; i < px.length; i += 4) if (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2] > 16) lit++;
    const centre = heroOf(layers).centre ?? null;
    return { hash: hash(px), lit, shown: centre?.shown ?? null, active: centre?.active ?? null, want: centre?.want ?? null };
  };
  window.__h = { gpu, make, frame, heroOf, centreMod, target, createDirector, createRig };
  return { tier: gpu.tier, seam: centreMod !== null };
})()"""


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print('ok  ', name)
    else:
        fails.append(name)
        print('FAIL', name, detail)


def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def page_logs(b):
    return (b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]


def js(b, body):
    """Run `body` (an async function body using `h`, the harness) in the page."""
    return b.page('(async () => { const h = window.__h; ' + body + ' })()')


SEEDS = (3, 5, 11)


def sphere_equals_no_word(b, cell):
    """`centre:sphere` against no word, same run, same tree, at a section whose pick is the sphere: pixel for pixel."""
    got = {}
    for seed in SEEDS:
        got.update(js(b, """
          const out = {};
          const seed = %d;
          let sections = 0;
          while (h.centreMod.centreAt(seed, sections, 'ground') !== 'sphere') sections++;
          const word = h.make('sphere', seed);
          const none = h.make(null, seed);
          for (const steps of [0, 24]) {
            for (const solo of [null, ['hero', 'particles']]) {
              const a = await h.frame(word, { seed, steps, solo, sections });
              const c = await h.frame(none, { seed, steps, solo, sections });
              out[seed + ':' + steps + ':' + (solo ? 'hero' : 'all')] = [a.hash, c.hash, a.lit, c.shown];
            }
          }
          word.dispose(); none.dispose();
          return out;""" % seed))
    diff = [k for k, v in got.items() if v[0] != v[1]]
    dark = [k for k, v in got.items() if not (v[2] > 20) or v[3] != 'sphere']
    check(f'[{cell}] centre:sphere draws the no-word picture pixel for pixel at a sphere section ({len(got)} stills)',
          not diff and not dark, {'differ': diff[:6], 'dark_or_not_sphere': dark[:6]})
    check(f'[{cell}] and those stills are not all one picture', len({v[0] for v in got.values()}) == len(got), got)


def record_or_compare_base(b, cell):
    """The merge proof (VG_CENTRE_BASE=1): the `centre:sphere` pictures against the ones a tree before the seam drew
    (fixtures/voidgarden-centre-base.json), or, with VG_CENTRE_RECORD=<file>, recorded from such a tree."""
    got = js(b, """
      const out = {};
      for (const seed of %s) {
        const layers = h.make('sphere', seed);
        for (const steps of [0, 24]) {
          for (const solo of [null, ['hero', 'particles']]) {
            const f = await h.frame(layers, { seed, steps, solo });
            out[seed + ':' + steps + ':' + (solo ? 'hero' : 'all')] = f.hash;
            if (!(f.lit > 20)) out.dark = (out.dark || []).concat(seed + ':' + steps);
          }
        }
        layers.dispose();
      }
      return out;""" % list(SEEDS))
    key = f'{engine}-{cell}'
    if RECORD:
        recorded[key] = got
        print('rec ', key, len(got), 'pictures')
        return
    with open(BASE_FILE) as f:
        base = json.load(f).get(key)
    check(f'[{cell}] the recorded pictures of the tree before the seam exist for {key}', base is not None, key)
    if base is None:
        return
    diff = [k for k in base if got.get(k) != base[k]]
    check(f'[{cell}] centre:sphere draws the base hero\'s pictures pixel for pixel ({len(base)} stills)', not diff and not got.get('dark'),
          {'differ': diff[:6], 'dark': got.get('dark')})


def a_still_is_deterministic(b, cell):
    got = js(b, """
      const layers = h.make(null, 7);
      // a section whose pick is the sphere (an ask for the sphere moves nothing there; at a section of another kind it would swap)
      let sec = 4;
      while (h.centreMod.centreAt(7, sec, 'ground') !== 'sphere') sec++;
      const a = await h.frame(layers, { seed: 7, steps: 12, sections: sec });
      const c = await h.frame(layers, { seed: 7, steps: 12, sections: sec });
      const asked = await h.frame(layers, { seed: 7, steps: 12, sections: sec, events: [{ type: 'vj-centre', name: 'sphere' }, { type: 'vj-centre-warm', name: null }] });
      const forced = h.make('sphere', 7);
      const f1 = await h.frame(forced, { seed: 7, steps: 12 });
      const f2 = await h.frame(forced, { seed: 7, steps: 12 });
      layers.dispose(); forced.dispose();
      return { a: a.hash, c: c.hash, asked: asked.hash, f1: f1.hash, f2: f2.hash };""")
    check(f'[{cell}] the same seed and section draw the same picture twice', got['a'] == got['c'], got)
    check(f'[{cell}] a VJ ask for the sphere (and a let-go of a warm) moves nothing in a still', got['a'] == got['asked'], got)
    check(f'[{cell}] centre:sphere draws the same picture twice', got['f1'] == got['f2'], got)


def kinds_without_a_module(b, cell, folder):
    got = {}
    for k in ('sphere', 'bars', 'ribbon', 'monolith', 'landbars'):
        # one kind a call: a kind with a module of its own compiles for a while on the software renderer
        got[k] = js(b, f"""const layers = h.make('{k}', 5);
          const f = await h.frame(layers, {{ seed: 5, steps: 6 }});
          layers.dispose(); return f;""")
    logs = b.page('window.__vg.info') or []
    sphere = got['sphere']
    for k in ('bars', 'ribbon', 'monolith', 'landbars'):
        f = got[k]
        if f['active'] == 'sphere':
            check(f'[{cell}] centre:{k} has no module yet and draws the sphere\'s picture', f['hash'] == sphere['hash'] and f['shown'] == k, f)
            check(f'[{cell}] and says so in the log', any(f'centre {k} has no module' in t for t in logs), logs[-4:])
        else:
            check(f'[{cell}] centre:{k} draws a picture of its own', f['hash'] != sphere['hash'] and f['lit'] > 20, f)
    check(f'[{cell}] centre:sphere is shown as the sphere', sphere['shown'] == 'sphere' and sphere['active'] == 'sphere', sphere)
    if folder:
        for k in got:
            js(b, f"""const layers = h.make('{k}', 5); await h.frame(layers, {{ seed: 5, steps: 6 }});
              layers.draw(); layers.draw(); window.__keep = layers; return 1;""")
            with open(os.path.join(folder, f'centre-{cell}-{k}.png'), 'wb') as fh:
                fh.write(b.shot())
            js(b, 'window.__keep.dispose(); return 1;')


def the_sections_pick_shows_at_once(b, cell):
    got = js(b, """
      const { centreAt } = h.centreMod;
      const out = [];
      const layers = h.make(null, 9);
      for (let sections = 0; sections < 8; sections++) {
        const f = await h.frame(layers, { seed: 9, steps: 2, sections });
        out.push({ sections, want: centreAt(9, sections, 'ground'), shown: f.shown, wantSeen: f.want });
      }
      layers.dispose();
      return out;""")
    check(f'[{cell}] a still shows the section\'s pick at once ({len(got)} sections)',
          all(r['shown'] == r['want'] == r['wantSeen'] for r in got), got)
    check(f'[{cell}] and the picks of those sections are not all one kind', len({r['shown'] for r in got}) > 1, got)


def every_kind_builds_at_the_phone_budget(b, cell):
    got = {}
    for k in ('sphere', 'bars', 'ribbon', 'monolith', 'landbars'):
        # one kind a call (a kind with a module of its own compiles for a while on the software renderer)
        got[k] = js(b, f"""const layers = h.make('{k}', 4);
          const t = performance.now();
          const f = await h.frame(layers, {{ seed: 4, steps: 4, q: 0.35 }});
          const o = {{ lit: f.lit, ms: Math.round(performance.now() - t) }};
          layers.dispose(); return o;""")
    check(f'[{cell}] every kind builds, compiles and draws at the hero rung\'s floor', all(v['lit'] > 20 for v in got.values()), got)


# one take on a page of its own: `mode` is prepared (the next world's pick is made ahead), cold (nothing is) or bare (the centre is
# pinned to the sphere in both worlds, the next world is made ahead); world `ground` shows another kind, world `grid` the sphere
RETURN = """(async (mode) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { centreAt } = await import(base + 'layers/centre.js');
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 200; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(320, 200);
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: 1.6, dist: 1 };
  const bins = Float32Array.from({ length: 64 }, (_, i) => Math.min(1, 0.95 * Math.exp(-i / 22) + 0.12 * (((i * 7) % 5) / 5)));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  // a seed with another kind at section `a` of the ground and the sphere at section `b` of the grid
  let seed = 0; let a = 0; let b = 0;
  for (let s = 1; s < 200 && !seed; s++) for (let n = 1; n < 12 && !seed; n++) if (centreAt(s, n, 'ground') !== 'sphere' && centreAt(s, 0, 'grid') === 'sphere') { seed = s; a = n; }
  const pinned = mode === 'bare';
  // cold: nothing is compiled ahead (the sphere's own parts are not either)
  if (mode === 'cold') gpu.compile = () => Promise.resolve();
  const layers = createLayers(gpu, { seed, centre: pinned ? 'sphere' : null });
  layers.ctx.audio.set({ bins });
  const centre = layers.list.find((l) => l.name === 'hero').centre;
  const root = layers.list.find((l) => l.name === 'hero').object.children[0];
  const director = (sections) => ({ groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections });
  const frame = (sections, o = {}) => ({ t: 3, dt: 0.1, cam, viewH: 200, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed, director: director(sections), section: 'build', events: [], looping: true, ...o, u: { ...baseU } });
  // every render pipeline made, the sphere's parts told apart
  const inSphere = (o) => { for (; o; o = o.parent) if (o === root) return true; return false; };
  const be = gpu.renderer._pipelines.backend;
  let total = 0; let parts = 0;
  const was = be.createRenderPipeline.bind(be);
  be.createRenderPipeline = (ro, p) => { total++; if (ro.material && inSphere(ro.object)) parts++; return was(ro, p); };
  layers.build(seed, 'ground');
  for (let i = 0; i < 4; i++) layers.update(frame(a));
  layers.update(frame(a, { dt: 0 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 4; i++) { layers.update(frame(a)); layers.draw(); await tick(); }
  const shownA = centre.shown;
  // the section count is the next world's: its pick is the sphere
  layers.update(frame(0));
  if (mode !== 'cold') {
    layers.prepare('grid', seed);
    const end = performance.now() + 120000;
    while ((layers.waiting(seed, 'grid') || (centre.sphereWarm && !centre.sphereWarm.ready)) && performance.now() < end) await new Promise((r) => setTimeout(r, 50));
  }
  const warm = centre.sphereWarm ? 'sphere' : null;
  const ahead = { total, parts };
  total = 0; parts = 0;
  // the take: the build, one update, then the draw (a twin lingers a few updates), then the frames the sphere takes to arrive
  layers.build(seed, 'grid');
  layers.update(frame(0, { dt: 0 }));
  layers.draw();
  const atTake = { total, parts };
  for (let i = 0; i < 40; i++) { layers.update(frame(0)); layers.draw(); await tick(); }
  const out = { mode, seed, a, shownA, shownB: centre.shown, warm, ahead, atTake, total, parts, logs: window.__vg.logs.slice() };
  layers.dispose();
  return out;
})"""


def poll_return(b, mode, limit=1500.0):
    b.page(f"(() => {{ window.__rd = null; window.__re = null; ({RETURN})('{mode}').then((r) => {{ window.__rd = r; }}, "
           f"(e) => {{ window.__re = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page('window.__re')
        if err:
            raise RuntimeError(err)
        got = b.page('window.__rd')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the {mode} take did not finish in {limit:.0f} s')


def a_returning_sphere_is_made_ahead(b, cell, url):
    got = {}
    for mode in ('cold', 'prepared', 'bare'):
        b.goto(url, settle=1.0)
        b.page(BOOT)
        got[mode] = poll_return(b, mode)
    c, p, r = got['cold'], got['prepared'], got['bare']
    print(f'info [{cell}] sphere pipelines at the take and after 40 frames: cold {c["atTake"]["parts"]}/{c["parts"]}, prepared {p["atTake"]["parts"]}/{p["parts"]}, '
          f'bare {r["atTake"]["parts"]}/{r["parts"]}; all pipelines: cold {c["atTake"]["total"]}/{c["total"]}, prepared {p["atTake"]["total"]}/{p["total"]}, bare {r["atTake"]["total"]}/{r["total"]}')
    check(f'[{cell}] a_returning_sphere_is_made_ahead: the first world shows another kind ({c["shownA"]}), the second the sphere ({c["shownB"]}), the next world\'s sphere is warm ({p["warm"]})',
          c['shownA'] != 'sphere' and c['shownB'] == 'sphere' and p['shownA'] == c['shownA'] and p['shownB'] == 'sphere' and p['warm'] == 'sphere', got)
    check(f'[{cell}] a_returning_sphere_is_made_ahead: taken cold the sphere makes pipelines for its parts ({c["parts"]})', c['parts'] > 0, c)
    check(f'[{cell}] a_returning_sphere_is_made_ahead: taken prepared it makes none ({p["parts"]}) and no more than the bare floor ({p["total"]} against {r["total"]})',
          p['parts'] == 0 and p['total'] <= r['total'], got)
    return [t for m in got.values() for t in m['logs']]



# one return inside a world on a page of its own: the sphere is hidden before it drew (the first pick of the section is another kind),
# then the VJ's swap brings it back; `mode` warm (the host's own compile of the sphere's parts) or cold (no compile at all)
VJRETURN = """(async (mode) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { centreAt } = await import(base + 'layers/centre.js');
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 200; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(320, 200);
  if (mode === 'cold') gpu.compile = () => Promise.resolve();
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: 1.6, dist: 1 };
  const bins = Float32Array.from({ length: 64 }, (_, i) => Math.min(1, 0.95 * Math.exp(-i / 22) + 0.12 * (((i * 7) % 5) / 5)));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  let seed = 0; let a = 0;
  for (let s = 1; s < 200 && !seed; s++) for (let n = 1; n < 12 && !seed; n++) if (centreAt(s, n, 'ground') !== 'sphere') { seed = s; a = n; }
  const layers = createLayers(gpu, { seed, centre: null });
  layers.ctx.audio.set({ bins });
  const centre = layers.list.find((l) => l.name === 'hero').centre;
  const root = layers.list.find((l) => l.name === 'hero').object.children[0];
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: a };
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, viewH: 200, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed, director, section: 'build', events: [], looping: true, ...o, u: { ...baseU } });
  const inSphere = (o) => { for (; o; o = o.parent) if (o === root) return true; return false; };
  const be = gpu.renderer._pipelines.backend;
  const nodes = gpu.renderer._nodes;
  let pipes = 0; let builds = 0;
  const wasP = be.createRenderPipeline.bind(be);
  be.createRenderPipeline = (ro, p) => { if (ro.material && inSphere(ro.object)) pipes++; return wasP(ro, p); };
  const wasN = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (ro, ...r) => { if (ro.material && inSphere(ro.object)) builds++; return wasN(ro, ...r); };
  layers.build(seed, 'ground');
  for (let i = 0; i < 4; i++) layers.update(frame());
  layers.update(frame({ dt: 0 }));
  const shownA = centre.shown;
  if (mode !== 'cold') {
    const end = performance.now() + 120000;
    while ((!centre.sphereWarm || !centre.sphereWarm.ready) && performance.now() < end) await new Promise((r) => setTimeout(r, 50));
  }
  const warm = centre.sphereWarm ? 'sphere' : null;
  for (let i = 0; i < 4; i++) { layers.update(frame()); layers.draw(); await tick(); }
  const ahead = { pipes, builds };
  pipes = 0; builds = 0;
  // the VJ's swap, one update, then the draw, then the frames the sphere takes to appear
  layers.update(frame({ events: [{ type: 'vj-centre', name: 'sphere' }] }));
  layers.draw();
  const atTake = { pipes, builds };
  for (let i = 0; i < 40; i++) { layers.update(frame()); layers.draw(); await tick(); }
  const out = { mode, seed, a, shownA, shownB: centre.shown, warm, ahead, atTake, pipes, builds, logs: window.__vg.logs.slice() };
  layers.dispose();
  return out;
})"""


def poll_vj(b, mode, limit=1500.0):
    b.page(f"(() => {{ window.__vd = null; window.__ve = null; ({VJRETURN})('{mode}').then((r) => {{ window.__vd = r; }}, "
           f"(e) => {{ window.__ve = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page('window.__ve')
        if err:
            raise RuntimeError(err)
        got = b.page('window.__vd')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the {mode} return did not finish in {limit:.0f} s')


def a_vj_return_to_the_sphere_is_made_ahead(b, cell, url):
    got = {}
    for mode in ('cold', 'warm'):
        b.goto(url, settle=1.0)
        b.page(BOOT)
        got[mode] = poll_vj(b, mode)
    c, w = got['cold'], got['warm']
    print(f'info [{cell}] the VJ\'s return to the sphere, its parts\' pipelines / node builds at the take and after 40 frames: '
          f'cold {c["atTake"]["pipes"]}/{c["atTake"]["builds"]} then {c["pipes"]}/{c["builds"]}, warm {w["atTake"]["pipes"]}/{w["atTake"]["builds"]} then {w["pipes"]}/{w["builds"]}')
    check(f'[{cell}] a_vj_return_to_the_sphere_is_made_ahead: another kind shows first ({c["shownA"]}), the swap brings the sphere back ({c["shownB"]}), and the sphere was warm ahead ({w["warm"]})',
          c['shownA'] != 'sphere' and c['shownB'] == 'sphere' and w['shownA'] == c['shownA'] and w['shownB'] == 'sphere' and w['warm'] == 'sphere', got)
    check(f'[{cell}] a_vj_return_to_the_sphere_is_made_ahead: taken cold its parts make pipelines ({c["pipes"]}) and node builds ({c["builds"]})', c['pipes'] > 0 and c['builds'] > 0, c)
    check(f'[{cell}] a_vj_return_to_the_sphere_is_made_ahead: warmed ahead they make no pipeline ({w["pipes"]}) and no node build ({w["builds"]})', w['pipes'] == 0 and w['builds'] == 0, got)
    return [t for m in got.values() for t in m['logs']]



# one world take on a page of its own: the next world (seed `to`, the ground) shows `kind` in the section it lands in; `mode` prepared (the
# layers' prepare, waited for) or cold (none). The node builds the renderer makes from the take on, per layer of the stack (the hero is the
# centre layer), and the first draw's ms
WORLDTAKE = """(async (kind, mode, from, to) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { centreAt } = await import(base + 'layers/centre.js');
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 200; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(320, 200);
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: 1.6, dist: 1 };
  const bins = Float32Array.from({ length: 64 }, (_, i) => Math.min(1, 0.95 * Math.exp(-i / 22) + 0.12 * (((i * 7) % 5) / 5)));
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 0 };
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, viewH: 200, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], looping: true, ...o, u: { ...baseU } });
  // the section the next world lands in with the pick `kind` (a build lands one section on: `landsIn`)
  let s = 1; while (centreAt(to, s, 'ground') !== kind && s < 400) s++;
  const layers = createLayers(gpu, { seed: from, centre: null });
  layers.ctx.audio.set({ bins });
  const centre = layers.list.find((l) => l.name === 'hero').centre;
  layers.build(from, 'ground');
  for (let i = 0; i < 4; i++) layers.update(frame());
  layers.update(frame({ dt: 0 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame()); layers.draw(); await new Promise((r) => setTimeout(r, 100)); }
  if (mode === 'prepared') {
    director.sections = s - 1;
    layers.prepare('ground', to);
    const end = performance.now() + 120000;
    while (layers.waiting(to, 'ground') && performance.now() < end) await new Promise((r) => setTimeout(r, 100));
  }
  const nodes = gpu.renderer._nodes;
  const builds = {};
  const was = nodes._createNodeBuilderState.bind(nodes);
  const layerOf = (o) => { for (let p = o; p; p = p.parent) for (const l of layers.list) if (l.object === p) return l.name; return 'other'; };
  nodes._createNodeBuilderState = (ro, ...r) => { const n = layerOf(ro.object); builds[n] = (builds[n] || 0) + 1; return was(ro, ...r); };
  director.sections = s;
  layers.build(to, 'ground');
  // as the app: one update after the build, then the draw
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const ms = performance.now() - t1;
  const first = { ...builds };
  layers.draw();
  const out = { kind, mode, s, shown: centre.shown, active: centre.active, ms, hero: first.hero || 0, land: first.land || 0, other: first.other || 0, all: first, logs: window.__vg.logs.slice() };
  layers.dispose();
  return out;
})"""


def poll_worldtake(b, kind, mode, limit=1500.0):
    b.page(f"(() => {{ window.__wt = null; window.__wte = null; ({WORLDTAKE})('{kind}', '{mode}', 27, 28).then((r) => {{ window.__wt = r; }}, "
           f"(e) => {{ window.__wte = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page('window.__wte')
        if err:
            raise RuntimeError(err)
        got = b.page('window.__wt')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the {kind} {mode} world take did not finish in {limit:.0f} s')


def a_made_ahead_take_builds_no_centre_or_land_node(b, cell, url):
    found = []
    for kind in ('bars', 'ribbon', 'monolith', 'landbars'):
        got = {}
        for mode in ('cold', 'prepared'):
            b.goto(url, settle=1.0)
            b.page(BOOT)
            got[mode] = poll_worldtake(b, kind, mode)
            found += got[mode]['logs']
        c, p = got['cold'], got['prepared']
        print(f'info [{cell}] {kind} at the world take 27 -> 28, node builds (centre / land) and first draw ms: cold {c["hero"]} / {c["land"]} {c["ms"]:.0f} ms, '
              f'prepared {p["hero"]} / {p["land"]} {p["ms"]:.0f} ms')
        check(f'[{cell}] a_made_ahead_take_builds_no_centre_or_land_node: {kind} is the pick of the next world and is shown, cold and prepared',
              c['active'] == kind and p['active'] == kind, got)
        check(f'[{cell}] a_made_ahead_take_builds_no_centre_or_land_node: taken cold {kind} builds its own nodes ({c["hero"]} centre, {c["land"]} land)',
              c['hero'] + c['land'] > 0, c)
        check(f'[{cell}] a_made_ahead_take_builds_no_centre_or_land_node: taken prepared {kind} builds none of the centre layer\'s ({p["hero"]}) and none of the land\'s ({p["land"]})',
              p['hero'] == 0 and p['land'] == 0, p)
    return found



def one_cell(cell, folder):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        info = b.page(SETUP.replace('FORCE', 'false'))
        want = 'webgpu' if cell == 'webgpu' else 'webgl2'
        check(f'[{cell}] the tier is {want}', info['tier'] == want, info)
        if RECORD or BASE:
            record_or_compare_base(b, cell)
        if RECORD:
            return
        if not BASE:
            sphere_equals_no_word(b, cell)
        check(f'[{cell}] the tree has the centre seam', info['seam'], info)
        a_still_is_deterministic(b, cell)
        kinds_without_a_module(b, cell, folder)
        the_sections_pick_shows_at_once(b, cell)
        every_kind_builds_at_the_phone_budget(b, cell)
        found = a_returning_sphere_is_made_ahead(b, cell, f'{d.url}?theme=paper')
        found += a_vj_return_to_the_sphere_is_made_ahead(b, cell, f'{d.url}?theme=paper')
        found += a_made_ahead_take_builds_no_centre_or_land_node(b, cell, f'{d.url}?theme=paper')
        found += page_logs(b)
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    finally:
        try:
            b.goto(f'{d.url}assets/core/frame.css', settle=0.2)
            b.page('localStorage.clear()')
        finally:
            b.close()
            d.stop()


for cell in CELLS:
    one_cell(cell, os.environ.get('WEB_CHECK_SHOTS'))
if RECORD:
    old = {}
    if os.path.exists(RECORD):
        with open(RECORD) as f:
            old = json.load(f)
    old.update(recorded)
    cells = {k: old[k] for k in sorted(old) if not k.startswith('licence')}
    with open(RECORD, 'w') as f:
        json.dump({'licence_1': 'SPDX-FileCopyrightText: 2026 the svolder authors',
                   'licence_2': 'SPDX-License-Identifier: GPL-3.0-or-later', **cells}, f, indent=1)
        f.write('\n')
    print(f'voidgarden_centre.py {engine}: recorded {len(recorded)} cells to {RECORD}')
    sys.exit(0)
print(f'voidgarden_centre.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
