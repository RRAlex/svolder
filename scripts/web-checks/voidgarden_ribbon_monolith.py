# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The centre kinds `ribbon` and `monolith` of the theme Void Garden in a browser, both tiers: the real host, the real
renderer, the software one. A cell is one engine at one tier. A picture is a hash of a 160 x 100 readback.
  each_kind_draws                    `centre:ribbon` and `centre:monolith`, on the ground and on the grid: lit pixels, a picture that is
                                     neither the sphere's nor the other kind's, the same picture twice (a still), the scope's fixed window drawing the ribbon
  the_monolith_splits_on_wfx         with the budget's `wfx` the slab wears the glass and its frame copy is drawn into (the copy has a size); without it the
                                     slab is opaque and has no copy; the two pictures differ
  made_ahead_is_taken                a kind warmed on the real host (a `vj-centre-warm`) is built once on a stage and compiled there; the swap takes the twin as
                                     the instance and makes fewer programs (WebGL2; never more on WebGPU) than the same swap with no warm (a page of its own for each mode), and its first frame is timed
  a_dropped_warm_frees_its_own       the next world's twin dropped after its compile frees its own frame copy and never the live kind's
  every_kind_at_the_phone_budget     both kinds at the hero rung's floor and the budget's `wfx` off: build, compile, draw lit pixels, no console error
  no_console_error_or_warning        the cell's whole log, CSP and page errors
With WEB_CHECK_SHOTS=<dir>, a still per kind, world and engine is written there as ribbon-monolith-<cell>-<kind>-<world>.png.
Usage: python3 voidgarden_ribbon_monolith.py chromium|firefox [webgl2,webgpu]"""
import os
import sys
import time

import common

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
fails = []
passed = 0
t0 = time.time()
SHOTS = os.environ.get('WEB_CHECK_SHOTS')

CHROMIUM_WEBGPU = ['--enable-unsafe-webgpu', '--enable-features=Vulkan',
                   '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader']
FIREFOX_WEBGPU = ['user_pref("dom.webgpu.enabled", true);']

HOOK = """window.__vg = { logs: [], csp: [] };
for (const k of ['warn', 'error']) { const o = console[k].bind(console);
  console[k] = (...a) => { window.__vg.logs.push(k + ': ' + a.map(String).join(' ').slice(0, 300)); o(...a); }; }
addEventListener('securitypolicyviolation', (e) => window.__vg.csp.push(e.violatedDirective + ' ' + e.blockedURI));
addEventListener('error', (e) => window.__vg.logs.push('error: ' + e.message));
addEventListener('unhandledrejection', (e) => window.__vg.logs.push('rejection: ' + e.reason));"""
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""

# one gpu on a canvas of the page; the host's `FACTORIES` are wrapped so the kinds the host makes are kept (`made`), and a
# node-build counter runs on the renderer's own node cache
SETUP = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createRig } = await import(base + 'motion.js');
  const { createDirector } = await import(base + 'director.js');
  const { fixtureView } = await import(base + 'scope-fixture.js');
  const centreMod = await import(base + 'layers/centre.js');
  const hostMod = await import(base + 'layers/centre-host.js');
  const made = { ribbon: [], monolith: [] };
  for (const name of ['ribbon', 'monolith']) {
    const real = hostMod.FACTORIES[name];
    hostMod.FACTORIES[name] = (ctx) => { if (name === 'monolith') ctx.slabAsk = { form: 'pane', body: 'tinted' }; const k = real(ctx); k.ctx = ctx; made[name].push(k); return k; };
  }
  // the programs the browser is asked to make: a GL program linked, a WebGPU pipeline made (the shader code is cached by text)
  const counter = { builds: 0, programs: 0 };
  { const link = WebGL2RenderingContext.prototype.linkProgram;
    WebGL2RenderingContext.prototype.linkProgram = function (...a) { counter.programs++; return link.apply(this, a); };
    if (globalThis.GPUDevice) for (const m of ['createRenderPipeline', 'createRenderPipelineAsync', 'createComputePipeline', 'createComputePipelineAsync']) {
      const o = GPUDevice.prototype[m]; if (o) GPUDevice.prototype[m] = function (...a) { counter.programs++; return o.apply(this, a); }; } }
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 200;
  document.body.append(canvas);
  const gpu = await createGpu({ canvas, forceWebGL: FORCE });
  gpu.size(320, 200);
  const target = gpu.target(160, 100);
  const loud = { bass: 0.5, mid: 0.4, high: 0.3, loud: 0.5, l: 0.4, r: 0.4, width: 0.5, flux: 0.2, cent: 0.45, flat: 0.2 };
  const nodes = gpu.renderer._nodes;
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { counter.builds++; return was(...a); };
  const hash = (px) => { let h = 2166136261; for (let i = 0; i < px.length; i++) { h ^= px[i]; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16); };
  const heroOf = (layers) => layers.list.find((l) => l.name === 'hero');
  const palette = ['#7fe0ff', '#ff7a4d'];
  /** The scene's frame at `dt`: the rig stepped, the layers updated with the fixed scope window. */
  const world = (layers, rig, director, o = {}) => {
    rig.step(o.dt ?? 1 / 30, { motion: 'full', features: { ...loud }, cues: {}, director: director.state, events: [], aspect: 1.6,
      terrain: layers.ctx.terrain ?? undefined });
    layers.update({ t: (o.i ?? 1) / 30, dt: o.dt ?? 1 / 30, cam: rig.cam, u: { ...rig.u, colRate: 1 }, budget: { q: o.q ?? 1, hero: o.q ?? 1, wfx: o.wfx !== false },
      palette, seed: o.seed ?? 5, director: director.state, events: o.events ?? [], viewH: 200, scope: fixtureView() });
  };
  /** One still: a layer stack for the word (and the world), built for the seed, `steps` frames, read back. */
  const still = async ({ word = null, kind = 'ground', seed = 5, steps = 6, sections = 0, q = 1, wfx = true, hide = false } = {}) => {
    const layers = createLayers(gpu, { seed, centre: word, world: kind === 'ground' ? null : kind });
    const rig = createRig({ seed });
    const director = createDirector();
    director.state.seed = seed;
    director.state.sections = sections;
    layers.build(seed, kind);
    for (let i = 0; i < steps; i++) world(layers, rig, director, { dt: i === steps - 1 && steps === 0 ? 0 : 1 / 30, i: i + 1, seed, q, wfx });
    world(layers, rig, director, { dt: 0, i: steps + 1, seed, q, wfx });
    if (hide) heroOf(layers).object.visible = false;
    await gpu.compile(layers.ctx.scene, layers.ctx.camera);
    layers.draw(); layers.draw();
    const was = layers.ctx.camera.aspect;
    layers.ctx.camera.aspect = target.width / target.height;
    layers.ctx.camera.updateProjectionMatrix();
    const px = await gpu.read(layers.ctx.scene, layers.ctx.camera, target);
    layers.ctx.camera.aspect = was;
    layers.ctx.camera.updateProjectionMatrix();
    let lit = 0;
    for (let i = 0; i < px.length; i += 4) if (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2] > 16) lit++;
    const c = heroOf(layers).centre;
    return { hash: hash(px), lit, active: c.active, shown: c.shown, layers, px };
  };
  window.__h = { gpu, made, counter, centreMod, hostMod, still, world, heroOf, createLayers, createRig, createDirector, hash, target };
  return { tier: gpu.tier };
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


def js(b, body):
    """Run `body` (an async function body using `h`, the harness) in the page."""
    return b.page('(async () => { const h = window.__h; ' + body + ' })()')


def logs_of(b):
    return (b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]


def open_page(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    b.goto(f'{d.url}?theme=paper', settle=1.0)
    b.page(BOOT)
    info = b.page(SETUP.replace('FORCE', 'false'))
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', info['tier'] == want, info)
    return d, b


def close_page(d, b):
    try:
        b.goto(f'{d.url}assets/core/frame.css', settle=0.2)
        b.page('localStorage.clear()')
    finally:
        b.close()
        d.stop()


def each_kind_draws(b, cell):
    got = {}
    for kind in ('ground', 'grid'):
        for word in ('sphere', 'ribbon', 'monolith'):
            one = [js(b, f"""const s = await h.still({{ word: '{word}', kind: '{kind}' }});
              const o = {{ hash: s.hash, lit: s.lit, active: s.active }}; s.layers.dispose(); return o;""") for _ in range(2)]
            got[f'{kind}:{word}'] = {'a': one[0]['hash'], 'c': one[1]['hash'], 'lit': one[0]['lit'], 'active': one[0]['active']}
    for kind in ('ground', 'grid'):
        s, r, m = got[f'{kind}:sphere'], got[f'{kind}:ribbon'], got[f'{kind}:monolith']
        check(f'[{cell}] {kind}: the ribbon and the monolith draw lit pixels and are the kinds on show',
              r['lit'] > 20 and m['lit'] > 20 and r['active'] == 'ribbon' and m['active'] == 'monolith', got)
        check(f'[{cell}] {kind}: their pictures differ from the sphere\'s and from each other',
              len({s['a'], r['a'], m['a']}) == 3, got)
        check(f'[{cell}] {kind}: a still of each is the same twice', r['a'] == r['c'] and m['a'] == m['c'], got)
    if SHOTS:
        import base64
        for kind in ('ground', 'grid'):
            for word in ('ribbon', 'monolith'):
                url = js(b, f"""h.gpu.size(640, 400);
                  const s = await h.still({{ word: '{word}', kind: '{kind}', steps: 12 }});
                  s.layers.ctx.camera.aspect = 1.6; s.layers.ctx.camera.updateProjectionMatrix();
                  s.layers.draw(); s.layers.draw();
                  const c = document.createElement('canvas'); c.width = 640; c.height = 400;
                  c.getContext('2d').drawImage(h.gpu.renderer.domElement, 0, 0);
                  const out = c.toDataURL('image/png'); s.layers.dispose(); h.gpu.size(320, 200); return out;""")
                with open(os.path.join(SHOTS, f'ribbon-monolith-{cell}-{word}-{kind}.png'), 'wb') as fh:
                    fh.write(base64.b64decode(url.split(',', 1)[1]))


def the_monolith_splits_on_wfx(b, cell):
    got = js(b, """
      const on = await h.still({ word: 'monolith', wfx: true });
      const kindOn = h.made.monolith.at(-1).probe();
      const copy = kindOn.copies ? kindOn.copies.map((t) => (t.image ? (t.image.width ?? -2) : -1)) : null;
      const dbg = kindOn.copies ? kindOn.copies.map((t) => [t.isFramebufferTexture, t.version, Object.keys(t.image || {}), t.image && t.image.width, t.image && t.image.height]) : null;
      const off = await h.still({ word: 'monolith', wfx: false });
      const kindOff = h.made.monolith.at(-1).probe();
      const out = { dbg, targetCopies: kindOn.copies ? kindOn.copies.length : 0, onHash: on.hash, offHash: off.hash, wears: [kindOn.wears, kindOff.wears], copy, offCopies: kindOff.copies };
      on.layers.dispose(); off.layers.dispose();
      return out;""")
    check(f'[{cell}] with wfx the slab is glass and its frame copy has been drawn into (a size)',
          got['wears'][0] == 'glass' and bool(got['copy']) and max(got['copy']) > 0, got)
    check(f'[{cell}] and the copy made for a render target (the read-back) is kept beside the node own one', got['targetCopies'] >= 2, got)
    check(f'[{cell}] without wfx the slab is opaque and has no frame copy', got['wears'][1] == 'opaque' and got['offCopies'] is None, got)
    check(f'[{cell}] and the two pictures differ', got['onHash'] != got['offHash'], got)


WARM = """
  const mode = MODE;
  const name = NAME;
  const seed = 5;
  const layers = h.createLayers(h.gpu, { seed, centre: null });
  const rig = h.createRig({ seed });
  const director = h.createDirector();
  director.state.seed = seed;
  layers.build(seed);
  const c = h.heroOf(layers).centre;
  // a section whose pick is the sphere, so the kind is a swap away
  let sections = 0;
  while (h.centreMod.centreAt(seed, sections, 'ground') !== 'sphere') sections++;
  director.state.sections = sections;
  for (let i = 0; i < 6; i++) h.world(layers, rig, director, { i });
  await h.gpu.compile(layers.ctx.scene, layers.ctx.camera);
  layers.draw(); layers.draw();
  const built0 = h.made[name].length;
  const b0 = h.counter.builds;
  const p0 = h.counter.programs;
  let warmBuilds = 0;
  let warmPrograms = 0;
  if (mode === 'warm') {
    h.world(layers, rig, director, { i: 7, events: [{ type: 'vj-centre-warm', name }] });
    const gate = performance.now();
    while (!(c.warm && c.warm.ready) && performance.now() - gate < 60000) { await new Promise((r) => setTimeout(r, 100)); h.world(layers, rig, director, { i: 8 }); }
    warmBuilds = h.counter.builds - b0;
    warmPrograms = h.counter.programs - p0;
  }
  const madeWarm = h.made[name].length - built0;
  const twinOnStage = madeWarm === 1 ? h.made[name].at(-1).ctx !== layers.ctx : null;
  const before = h.counter.builds;
  const pBefore = h.counter.programs;
  const t1 = performance.now();
  h.world(layers, rig, director, { i: 9, events: [{ type: 'vj-centre', name }] });
  const t2 = performance.now();
  layers.draw();
  const t3 = performance.now();
  layers.draw();
  const pAfter = h.counter.programs;
  return { warmBuilds, warmPrograms, madeWarm, twinOnStage, swapBuilds: h.counter.builds - before, swapPrograms: h.counter.programs - pBefore, swapMs: t2 - t1, drawMs: t3 - t2,
    madeAfter: h.made[name].length - built0, active: c.active, warm: c.warm };"""


def made_ahead_is_taken(cell):
    res = {}
    for name in ('ribbon', 'monolith'):
        for mode in ('warm', 'cold'):
            d, b = open_page(cell)
            try:
                res[(name, mode)] = js(b, WARM.replace('MODE', f"'{mode}'").replace('NAME', f"'{name}'"))
            finally:
                close_page(d, b)
        w, c = res[(name, 'warm')], res[(name, 'cold')]
        print(f'     [{cell}] {name}: warm build of {w["warmBuilds"]} node builds; first swap frame: warmed {w["swapMs"] + w["drawMs"]:.0f} ms '
              f'({w["swapBuilds"]} node builds, {w["swapPrograms"]} programs), cold {c["swapMs"] + c["drawMs"]:.0f} ms ({c["swapBuilds"]} node builds, {c["swapPrograms"]} programs)')
        check(f'[{cell}] {name}: a warm builds the kind once, on a stage, and compiles it (node builds happen then)',
              w['madeWarm'] == 1 and w['twinOnStage'] is True and w['warmBuilds'] > 0 and w['warmPrograms'] > 0, w)
        check(f'[{cell}] {name}: the swap builds nothing and takes the twin as the instance', w['madeAfter'] == 1 and w['active'] == name and w['warm'] is None, w)
        # WebGL2 shares a linked program by its code. On WebGPU the twin is compiled for the canvas's render target while the kind is drawn
        # into the scene pass's own target (another colour and depth format), so its pipelines are made again on the swap frame; the check is
        # "never more" there until compiles use the scene pass's target, when it tightens to 0 programs at a warmed swap
        less = w['swapPrograms'] < c['swapPrograms'] if cell == 'webgl2' else w['swapPrograms'] <= c['swapPrograms']
        check(f'[{cell}] {name}: the warmed swap makes fewer programs than the cold one on WebGL2, never more on WebGPU', less, {'warm': w, 'cold': c})


def a_dropped_warm_frees_its_own(b, cell):
    got = js(b, """
      const seed = 5;
      let sections = 1;
      while (h.centreMod.centreAt(seed, sections, 'ground') !== 'monolith') sections++;
      const layers = h.createLayers(h.gpu, { seed, centre: null });
      const rig = h.createRig({ seed });
      const director = h.createDirector();
      director.state.seed = seed;
      director.state.sections = sections;
      layers.build(seed);
      for (let i = 0; i < 6; i++) h.world(layers, rig, director, { i });
      await h.gpu.compile(layers.ctx.scene, layers.ctx.camera);
      layers.draw(); layers.draw();
      const c = h.heroOf(layers).centre;
      const live = h.made.monolith.at(-1).probe();
      const counts = { live: 0, twin: 0 };
      live.copies.forEach((t) => t.addEventListener('dispose', () => counts.live++));
      const sized = live.copies.map((t) => (t.image ? t.image.width : -1));
      c.prepareWorld('ground', seed, sections);
      const twin = h.made.monolith.at(-1);
      const tp = twin.probe();
      tp.copies.forEach((t) => t.addEventListener('dispose', () => counts.twin++));
      c.prepareWorld(null);
      const early = counts.twin;
      const gate = performance.now();
      while (counts.twin === 0 && performance.now() - gate < 60000) { await new Promise((r) => setTimeout(r, 100)); h.world(layers, rig, director, { i: 9 }); }
      for (let i = 0; i < 4; i++) h.world(layers, rig, director, { i: 10 + i });
      layers.draw();
      return { early, counts, distinct: twin !== h.made.monolith.at(-2), sized, liveStill: live.copies !== null, twinLeft: tp.copies };""")
    check(f'[{cell}] a twin built beside the live monolith is a kind of its own', got['distinct'], got)
    check(f'[{cell}] a dropped warm frees its own frame copy, only after its compile settled', got['counts']['twin'] >= 1 and got['twinLeft'] is None, got)
    check(f'[{cell}] and never the live kind\'s frame copy', got['counts']['live'] == 0 and got['liveStill'], got)


def every_kind_at_the_phone_budget(b, cell):
    got = js(b, """
      const out = {};
      for (const word of ['ribbon', 'monolith']) {
        const t = performance.now();
        const s = await h.still({ word, q: 0.35, wfx: false, steps: 4 });
        out[word] = { lit: s.lit, ms: Math.round(performance.now() - t), active: s.active };
        s.layers.dispose();
      }
      return out;""")
    check(f'[{cell}] both kinds build, compile and draw at the hero rung\'s floor with wfx off', all(v['lit'] > 20 and v['active'] == k for k, v in got.items()), got)


def one_cell(cell):
    d, b = open_page(cell)
    try:
        if not os.environ.get('SKIP_DRAW'): each_kind_draws(b, cell)
        the_monolith_splits_on_wfx(b, cell)
        a_dropped_warm_frees_its_own(b, cell)
        every_kind_at_the_phone_budget(b, cell)
        found = logs_of(b)
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    finally:
        close_page(d, b)
    made_ahead_is_taken(cell)


for cell in CELLS:
    one_cell(cell)
print(f'voidgarden_ribbon_monolith.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
