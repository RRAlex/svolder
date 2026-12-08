# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""A prepared world switch creates no render pipeline on WebGPU: Void Garden's journeys (`vg-debug=journey:<kind>`) ask for the
next world ahead (`vj-prepare`), which compiles it against the targets the draw uses, so the frame that shows the new world
(the switch step and the one on each side) finds every pipeline made. `GPUDevice.createRenderPipeline` and
`createRenderPipelineAsync` are counted per step in one SwiftShader Chromium on the WebGPU tier (640x360).
  a_warmed_centre_swap_creates_no_pipeline  a centre kind of its own (one box) warmed by `vj-centre-warm`, then swapped by `vj-centre`: the swap frame makes none (a cold swap makes one)
  an_adopted_atmosphere_makes_no_pipeline  world:grid prepared with a storm, then taken (a draw after each update): none (the river's double-sided sheet is warmed ahead too; the veil layer is set to none, its pass quad is not built ahead); the cold take and the cold centre swap each make at least one
  a_flip_makes_no_composite_pipeline_from_the_prepare_to_its_end  with `flip` named: no RenderPipeline_* made by a draw from the prepare to the journey's end
  a_spare_composite_build_makes_no_bloom_pass_pipeline  (default cell `bloom`) a spare composite (and its lens plan) is built beside the live chain with a world hook and compiled, then 5 frames of the live chain are drawn: no renderPipeline_RTT_* is made by those draws and none of the nine bloom quads' materials is made again (version unchanged)
  a_flip_asks_for_the_world_ahead_before_the_switch  a flip red says why: no `vj-prepare` before the switch is its own failure, and a composite made at draw reports the chain's cold takes since the prepare
  a_compile_ahead_leaves_no_pipeline_for_the_take  (default cell `null-target`) a spare is compiled while the renderer holds a leftover target, then taken (`setWorld`): the draws after it make no pipeline (`compileNow` compiles against the canvas, the target null)
  a_flip_makes_no_bloom_pass_pipeline_from_the_prepare_to_its_end  the same stretch: no pipeline of any of the nine shared bloom quads' materials (`renderPipeline_RTT_<id>` for the ids the chain reports; the spares' own world passes are not counted)
  a_prepared_switch_creates_no_pipeline  per journey: the pipelines the draw itself creates (`createRenderPipeline`, not a compile's async ones) from the step before the switch to the step after it: 0
  no_pipeline_made_ahead_is_made_again_at_the_take  (both engines, cell `world-take`) a world prepared ahead (underwater from grid, tunnel from ground with `piece:testcube`) is taken with one update after the build, then drawn twice: of the render pipelines the draws make synchronously, none has the programs (vertex and fragment ids) of one the prepare made. WebGPU's pipeline key holds the colour space of the target, so a compile into another target than the draw's makes every scene pipeline twice. The pipelines whose programs the prepare never built are printed as info (hero-layer pieces and the over-pass quad: a gap of the prepare, not of this check)
The default journeys are approach and dissolve; `flip` (the mirror world) is asked for by name. The default `bloom` cell is the gate's proof that a composite build never remakes the live bloom passes.
The journeys and swap cells are Chromium only (Firefox's WebGPU has no pipeline counter to wrap at the device here); the `world-take` cell wraps the renderer's backend and runs on both.
Usage: python3 voidgarden_prepare_pipelines.py chromium|firefox [approach,dissolve,...|-] [centre-cold,centre-warm,atmo-cold,atmo-prepared,bloom,null-target|-] [underwater:grid:,tunnel:ground:piece:testcube|-]"""
import sys
import time

import common

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
JOURNEYS = tuple(j for j in (sys.argv[2] if len(sys.argv) > 2 else 'approach,dissolve').split(',') if j != '-')
if engine != 'chromium':
    JOURNEYS = ()
FLAGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader',
         '--use-angle=swiftshader']
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""
D = '__core.theme.driver'
REC = """(() => { window.__rec = [];
  window.__vgSteps.addEventListener('step', (e) => { const s = e.detail;
    window.__rec.push({ pipes: window.__pipes, j: s.vj.journey.kind, wk: s.director.worldKind,
      ev: (s.events || []).map((x) => x.type), ct: window.__core.theme.driver.perf()?.coldTakes ?? 0 }); }); return 1; })()"""
# the page's step emitter is the first non-window EventTarget given a `step` listener; the pipeline counter wraps both creators
PRELOAD = '''(() => { window.__pipes = 0; window.__labels = [];
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opt) {
    if (type === 'step' && this !== window && this !== document && !window.__vgSteps) window.__vgSteps = this;
    return add.call(this, type, fn, opt); };
  if (typeof GPUDevice !== 'undefined') for (const k of ['createRenderPipeline', 'createRenderPipelineAsync']) {
    const o = GPUDevice.prototype[k]; GPUDevice.prototype[k] = function (...a) {
      window.__labels.push((k === 'createRenderPipeline' ? 's:' : 'a:') + String(a[0] && a[0].label || '')); window.__pipes = window.__labels.length;
      return o.apply(this, a); }; } })();'''
SWAP_MODES = (sys.argv[3] if len(sys.argv) > 3 else 'centre-cold,centre-warm,atmo-cold,atmo-prepared,bloom,null-target').split(',')
SWAP_MODES = tuple(m for m in SWAP_MODES if m != '-') if engine == 'chromium' else ()
# the world-take cases `to:from:word` (the word is a debug word, `piece:testcube` is the tunnel's one-box piece)
TAKES = tuple(c.split(':', 2) for c in (sys.argv[4] if len(sys.argv) > 4 else 'underwater:grid:,tunnel:ground:piece:testcube').split(',') if c != '-')
FIREFOX_WEBGPU = ['user_pref("dom.webgpu.enabled", true);']
fails = []
passed = 0
t0 = time.time()


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print('ok  ', name)
    else:
        fails.append(name)
        print('FAIL', name, detail)


def poll(read, secs, every=0.5):
    end = time.time() + secs
    got = read()
    while not got and time.time() < end:
        time.sleep(every)
        got = read()
    return got


SWAPS = """(async (mode) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  const { FACTORIES } = await import(base + 'layers/centre-host.js');
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  const T = layers.ctx.T;
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  const hero = layers.list.find((l) => l.name === 'hero');
  layers.list.find((l) => l.name === 'veil')?.force?.('none'); // a veil pass is a quad the prepare does not build ahead (the world-take cell prints it as never built): the atmosphere's take is under test
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  // a centre kind of its own: one box with a material no other has (the stubs of this tree draw the sphere)
  FACTORIES.monolith = null; // the prelude's world 7 ground would pick it (a real kind): the take under test is the atmosphere's alone
  FACTORIES.ribbon = () => {
    const mesh = new T.Mesh(new T.BoxGeometry(3, 3, 3), new T.MeshBasicNodeMaterial({ color: 0xff5522 }));
    mesh.frustumCulled = false; mesh.position.set(0, 6, -20);
    return { name: 'ribbon', object: mesh, build() {}, update() {}, dispose() { mesh.geometry.dispose(); mesh.material.dispose(); }, record() {} };
  };
  const tick = (ms) => new Promise((r) => setTimeout(r, ms));
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await tick(120); }
  atmo.force('none'); layers.update(frame()); layers.build(7, 'ground'); layers.update(frame()); layers.draw(); layers.draw();
  const device = gpu.renderer.backend.device;
  const make = device.createRenderPipeline.bind(device);
  const labels = [];
  const wait = async (read) => { const gate = performance.now(); while (!read() && performance.now() - gate < 90000) await tick(100); };
  let out;
  if (mode === 'bloom') {
    const chain = layers.list.find((l) => l.name === 'post').post;
    // the full composite is the one with the bloom (the lean one, drawn at rest, has none): draw it directly too
    const both = () => { layers.update(frame()); layers.draw(); chain.pipelines.full.render(); };
    const ver = () => chain.bloom.map((n) => n._quadMesh.material.version).join(',');
    const pre = [];
    device.createRenderPipeline = (...a) => { pre.push(String((a[0] && a[0].label) || '')); return make(...a); };
    for (let i = 0; i < 3; i++) { both(); await tick(120); }
    device.createRenderPipeline = make;
    window.__bloomPre = pre;
    const v0 = ver();
    let settled = false;
    const warm = chain.warmWorld((node) => node.mul(0.9)).then(() => { settled = true; });
    await Promise.race([warm, tick(90000)]);
    const v1 = ver();
    // the spare's own passes are made by its compile; what the live chain's draws make after it is counted
    device.createRenderPipeline = (...a) => { labels.push(String((a[0] && a[0].label) || '')); return make(...a); };
    for (let i = 0; i < 3; i++) { both(); await tick(120); }
    chain.releaseWorld();
    for (let i = 0; i < 2; i++) { both(); await tick(120); }
    device.createRenderPipeline = make;
    out = { bloom: true, settled, pre: window.__bloomPre, versions: [v0, v1, ver()] };
  } else if (mode === 'null-target') {
    const chain = layers.list.find((l) => l.name === 'post').post;
    const both = () => { layers.update(frame()); layers.draw(); chain.pipelines.full.render(); };
    for (let i = 0; i < 3; i++) { both(); await tick(120); }
    const hook = (node) => node.mul(0.9);
    // a compile before this one may have left its own target on the renderer: the spare is compiled against the canvas all the same
    gpu.renderer.setRenderTarget(new T.RenderTarget(32, 32));
    let settled = false;
    await Promise.race([chain.warmWorld(hook).then(() => { settled = true; }), tick(90000)]);
    gpu.renderer.setRenderTarget(null);
    chain.setWorld(hook);
    device.createRenderPipeline = (...a) => { labels.push(String((a[0] && a[0].label) || '')); return make(...a); };
    for (let i = 0; i < 3; i++) { both(); await tick(120); }
    device.createRenderPipeline = make;
    out = { nullTarget: true, settled };
  } else if (mode === 'centre-warm' || mode === 'centre-cold') {
    if (mode === 'centre-warm') {
      layers.update(frame({ events: [{ type: 'vj-centre-warm', name: 'ribbon' }] }));
      await wait(() => hero.centre.warm && hero.centre.warm.ready);
      out = { warmed: Boolean(hero.centre.warm && hero.centre.warm.ready) };
    } else out = { warmed: false };
    layers.draw(); await tick(50);
    device.createRenderPipeline = (...a) => { labels.push(String((a[0] && a[0].label) || '')); return make(...a); };
    layers.update(frame({ events: [{ type: 'vj-centre', name: 'ribbon' }] }));
    layers.draw();
    device.createRenderPipeline = make;
    out.shown = hero.centre.shown;
  } else {
    atmo.force(mode === 'atmo-prepared' ? 'storm' : 'none'); layers.update(frame());
    layers.prepare('grid', 11);
    await wait(() => !layers.waiting(11, 'grid'));
    device.createRenderPipeline = (...a) => { labels.push(String((a[0] && a[0].label) || '')); return make(...a); };
    atmo.force('storm'); layers.update(frame({ dt: 0 }));
    layers.build(11, 'grid');
    // as the live page: a draw after each update (the scratch twin is let go three updates after the take)
    for (let i = 0; i < 3; i++) { layers.update(frame()); layers.draw(); }
    layers.update(frame({ dt: 0 }));
    layers.draw();
    device.createRenderPipeline = make;
    out = { name: layers.ctx.atmo.name };
  }
  out.labels = labels;
  return out;
})"""


def swap_cell(b, mode):
    b.goto(f'{d.url}?theme=paper', settle=1.0)
    b.page(BOOT)
    b.page(f"(() => {{ window.__swapDone = null; window.__swapErr = null; ({SWAPS})('{mode}').then((r) => {{ window.__swapDone = r; }}, "
           f"(e) => {{ window.__swapErr = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + 600
    while time.time() < end:
        if b.page('window.__swapErr'):
            raise RuntimeError(b.page('window.__swapErr'))
        got = b.page('window.__swapDone')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError('the swap cell did not finish')

# one world prepared ahead, taken, drawn: the pipelines the draws make, against the ones the prepare made (same vertex and fragment programs)
TAKE = """(async (to, from, w) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  layers.list.find((l) => l.name === 'atmosphere').force('none');
  const word = (x) => history.replaceState(null, '', '?theme=paper' + (x ? '&vg-debug=' + x : ''));
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  word('');
  layers.update(frame({ dt: 0 })); layers.build(7, 'tunnel');
  for (let i = 0; i < 3; i++) layers.update(frame());
  layers.draw(); layers.draw(); await tick();
  word(w);
  layers.update(frame()); layers.build(7, from); layers.update(frame()); layers.draw(); await tick();
  const backend = gpu.renderer.backend;
  let phase = 'prepare';
  const recs = [];
  const wasPipe = backend.createRenderPipeline.bind(backend);
  backend.createRenderPipeline = (ro, p) => {
    const m = ro.material;
    recs.push({ phase, async: !!p, name: ((m && (m.name || m.type)) || '?') + '#' + (m && m.id), vs: ro.pipeline?.vertexProgram?.id, fs: ro.pipeline?.fragmentProgram?.id });
    return wasPipe(ro, p);
  };
  const p0 = performance.now();
  layers.prepare(to, 11);
  while (layers.waiting(11, to) && performance.now() - p0 < 120000) await new Promise((r) => setTimeout(r, 100));
  const settled = !layers.waiting(11, to);
  for (let i = 0; i < 5; i++) await tick();
  phase = 'take';
  layers.update(frame({ dt: 0 }));
  layers.build(11, to);
  layers.update(frame({ dt: 0 }));
  phase = 'draw';
  layers.draw();
  layers.draw();
  const key = (r) => r.vs + '|' + r.fs;
  const prep = recs.filter((r) => r.phase === 'prepare');
  const made = new Set(prep.map(key));
  const drawn = recs.filter((r) => r.phase === 'draw' && !r.async);
  return { tier: gpu.tier, settled, prepared: prep.length, ids: prep.filter((r) => r.vs !== undefined && r.fs !== undefined).length,
    again: drawn.filter((r) => made.has(key(r))).map((r) => r.name), never: drawn.filter((r) => !made.has(key(r))).map((r) => r.name) };
})"""


def take_cell(b, to, frm, w):
    b.goto(f'{d.url}?theme=paper', settle=1.0)
    b.page(BOOT)
    b.page(f"(() => {{ window.__takeDone = null; window.__takeErr = null; ({TAKE})('{to}', '{frm}', '{w}').then((r) => {{ window.__takeDone = r; }}, "
           f"(e) => {{ window.__takeErr = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + 600
    while time.time() < end:
        if b.page('window.__takeErr'):
            raise RuntimeError(b.page('window.__takeErr'))
        got = b.page('window.__takeDone')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError('the world-take cell did not finish')


d = common.Daemon('gungnir2-v2', host='fake')
b = common.Chromium(size=(640, 360), args=FLAGS) if engine == 'chromium' else common.Firefox(size=(640, 360), extra_prefs=FIREFOX_WEBGPU)
try:
    if engine == 'chromium':
        b.preload(PRELOAD)
    for kind in JOURNEYS:
        b.goto(f'{d.url}?theme=voidgarden&vg-debug=journey:{kind}', settle=1.0)
        b.page(BOOT)
        poll(lambda: b.page(f'{D}.perf().draws') > 2, 60)
        b.page(f'{D}.hold(0, 60)')
        b.page(REC)

        def done():
            r = b.page('window.__rec') or []
            i = next((n for n in range(1, len(r)) if r[n]['j'] == kind and r[n - 1]['j'] != kind), None)
            return i is not None and any(x['j'] != kind for x in r[i:])
        poll(done, 420, 1.0)
        r = b.page('window.__rec') or []
        i = next((n for n in range(1, len(r)) if r[n]['j'] == kind and r[n - 1]['j'] != kind), None)
        sw = next((n for n in range(i, len(r)) if r[n]['wk'] != r[i - 1]['wk']), None) if i else None
        if sw is None or r[0]['pipes'] is None:
            check(f'a_prepared_switch_creates_no_pipeline {kind}', False, f'no switch in {len(r)} steps')
            continue
        if kind == 'flip':
            # the mirror hook's composites: none made by a draw from the prepare to the journey's end (they can draw a few frames after the switch)
            prep = next((n for n in range(len(r)) if 'vj-prepare' in r[n]['ev']), None)
            check('a_flip_asks_for_the_world_ahead_before_the_switch', prep is not None and prep < sw, f'no vj-prepare before the switch at step {sw} of {len(r)}' if prep is None else f'prepare at step {prep}, switch at {sw}')
            if prep is None or prep >= sw:
                continue
            cold = r[-1]['ct'] - r[prep]['ct']  # world hooks the chain took with no pipeline made ahead (post.js `coldTakes`)
            every = b.page(f"window.__labels.slice({r[prep]['pipes']}, {r[-1]['pipes']})")
            composites = [n for n in every if n.startswith('s:renderPipeline_RenderPipeline_')]
            check('a_flip_makes_no_composite_pipeline_from_the_prepare_to_its_end', not composites, f'{composites} of {every}; prepare at step {prep} of {len(r)}, switch at {sw}; cold takes by the chain since the prepare: {cold}')
            ids = b.page('window.__core.theme.driver.perf().bloomIds') or []
            passes = [n for n in every if n in {f's:renderPipeline_RTT_{i}' for i in ids}]
            if not ids:
                check('a_flip_reads_the_bloom_quads_ids', False, 'perf().bloomIds is empty')
            check('a_flip_makes_no_bloom_pass_pipeline_from_the_prepare_to_its_end', not passes, f'{passes} of {every}')
            continue
        names = b.page(f"window.__labels.slice({r[sw - 2]['pipes']}, {r[min(sw + 1, len(r) - 1)]['pipes']})")
        # a draw makes a pipeline in its own call (`createRenderPipeline`); a compile ahead makes them as `createRenderPipelineAsync`
        # (a background one may land in the window and costs the frame nothing)
        drawn = [n for n in names if n.startswith('s:') and not n.startswith('s:mipmap-')]
        check(f'a_prepared_switch_creates_no_pipeline {kind}', not drawn, f'{len(drawn)} made by the draw at steps {sw - 1}..{sw + 1}: {names}')
        print('    ', kind, 'pipelines in the switch window:', names)
    # the swap cells: what the draw of the swap frame makes itself (a compile ahead makes its own async), warmed against cold
    done = {}
    for mode in SWAP_MODES:
        done[mode] = swap_cell(b, mode)
        print('    ', mode, done[mode])
    for need in (() if not SWAP_MODES else ('centre-cold', 'centre-warm', 'atmo-cold', 'atmo-prepared')):
        if need not in done:
            raise RuntimeError(f'the swap cell {need} was not run: the cases compare with their cold controls')
    if SWAP_MODES:
        check('a_cold_centre_swap_makes_a_pipeline', len(done['centre-cold']['labels']) >= 1, done['centre-cold'])
        check('a_cold_atmosphere_take_makes_a_pipeline', len(done['atmo-cold']['labels']) >= 1, done['atmo-cold'])
        r = done['centre-warm']
        check('a_warmed_centre_swap_creates_no_pipeline', r['warmed'] and r['shown'] == 'ribbon' and not r['labels'], r)
        r = done['atmo-prepared']
        check('an_adopted_atmosphere_makes_no_pipeline', r['name'] == 'storm' and not r['labels'], r)
        for cell in ('bloom', 'null-target'):
            if cell in done:
                check(f'a_{cell.replace("-", "_")}_cell_warm_settled_within_90_s', done[cell]['settled'], done[cell])
        if 'null-target' in done:
            check('a_compile_ahead_leaves_no_pipeline_for_the_take', not done['null-target']['labels'], done['null-target'])
        if 'bloom' in done:
            made = [n for n in done['bloom']['labels'] if 'renderPipeline_RTT_' in n]
            v = done['bloom']['versions']
            check('a_spare_composite_build_makes_no_bloom_pass_pipeline', not made and v[0] == v[1] == v[2], done['bloom'])
    for to, frm, w in TAKES:
        r = take_cell(b, to, frm, w)
        print('    ', f'{frm}->{to} [{w}]', r)
        label = f'{to} {w}'.strip()
        if r['tier'] != 'webgpu':
            print(f'    {label}: the {r["tier"]} tier has no pipelines to count, the cell passes')
            continue
        check(f'a_world_take_cell_prepare_settled {label}', r['settled'] and r['ids'] > 0, r)
        print(f'    {label}: made at the draws that the prepare had made: {len(r["again"])}; never built by the prepare (info): {len(r["never"])} {sorted(set(r["never"]))}')
        check(f'no_pipeline_made_ahead_is_made_again_at_the_take {label}', not r['again'], f'{len(r["again"])} made again: {r["again"]}')
finally:
    b.close()
    d.stop()
print(f'voidgarden_prepare_pipelines.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
