# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's content seams in a browser (0.43.0 task 3.1): the post composite's lens slots, the
eclipse's `u.dim` and the objects' stubs, each drawn on the software renderer. The pixel cases are the mean
absolute difference of two 320 x 200 readbacks (0 to 255), never golden images and never a frame rate. A cell is one
engine at one tier (as voidgarden_fx.py).
  empty_slots_draw_nothing          slots 2 and 3 filled in but at strength 0 draw nothing: the same picture twice, with the
                                    lens and without it (the loop skips a slot at rest)
  slots_draw_when_asked             slot 2 on, slot 3 on, each changes the picture against the lens alone, inside its shape
  the_dim_darkens_and_restores      `ctx.u.dim` 1 lowers the picture's light by more than a third; 0 again is the first picture
  a_new_kind_draws                  `obj:lasers` kept in view starts, the layer builds and the picture differs from the
                                    layer switched off, all shot at one t with dt 0, and a control (the same state twice)
                                    stays under 0.02 (the light show's lasers are filled in by 0.43.0 task 3.4)
  a_held_compile_makes_its_pipeline  one step of a compile ahead (a world pass) is held while a frame is drawn and the chain's
                                    other targets are freed, by a new canvas size with no previous picture kept and by the
                                    scene let go: its pipeline is made all the same (WebGPU reads the formats at that step;
                                    WebGL2 has none to read and only runs the case)
Usage: python3 voidgarden_content.py chromium|firefox [webgl2,webgpu]"""
import os
import sys
import time

import common

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
fails = []
passed = 0
t0 = time.time()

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

CASES = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const W = 320, H = 200;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const out = { tier: gpu.tier };
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0 };
  const cam = { x: 0, y: 7, z: 0, lookX: 26, lookY: 4, lookZ: -34, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const frame = () => ({ t: 3, dt: 0, cam, u: { ...baseU }, budget: { grit: true, bloom2: true, q: 1 },
    palette: ['#7fe0ff', '#ff7a4d'], seed: 7, section: 'build',
    director: { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' } });
  const rest = () => new Promise((r) => setTimeout(r, 0));
  const layers = createLayers(gpu, { seed: 7 });
  layers.update(frame());
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return x.getImageData(0, 0, W, H).data; };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const luma = (a) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += a[i] + a[i + 1] + a[i + 2]; return s / (W * H * 3); };
  const P = layers.list.find((l) => l.name === 'post')?.post ?? null;
  const shot = async (set = null) => { layers.update(frame()); if (set) set(); layers.draw(); const g = grab(); await rest(); return g; };
  for (let i = 0; i < 3; i++) await shot();
  out.hasChain = Boolean(P);
  if (!P) return out;
  const L = P.uniforms.lens;
  // each draw's state is set after the frame's update (the update writes the lens slots from the director: none)
  const lens = (amt) => { L.style.value = 5; L.shape.value = 1; L.pure.value = 0; L.r.value = 0.3; L.c.value.set(0.5, 0.5);
    L.rot.value = 0; L.ph.value = 0; L.pulse.value = 0; L.seed.value = 0.3; P.strengths.lens.value = amt; };
  const slots = (amts) => { for (let i = 1; i < 3; i++) { L.slots.amt.array[i] = amts[i - 1]; L.slots.style.array[i] = 3; L.slots.shape.array[i] = 1;
    L.slots.r.array[i] = 0.18; L.slots.c.array[i].set(i === 1 ? 0.2 : 0.8, 0.5); L.slots.rot.array[i] = 0; L.slots.seed.array[i] = 0.2; }
    L.more.value = Math.max(...amts); };
  const withState = (amt, amts) => () => { lens(amt); slots(amts); };
  const bare = await shot(withState(0, [0, 0]));
  const bareAgain = await shot(withState(0, [0, 0]));
  out.restEqual = diff(bare, bareAgain);
  const one = await shot(withState(1, [0, 0]));
  // slots 2 and 3 cleared altogether (no style, no shape) against filled in at strength 0
  const cleared = await shot(() => { lens(1); for (let i = 1; i < 3; i++) { L.slots.amt.array[i] = 0; L.slots.style.array[i] = 0; L.slots.shape.array[i] = 8; } L.more.value = 0; });
  out.emptySlots = diff(one, cleared);
  out.slot2 = diff(one, await shot(withState(1, [1, 0])));
  out.slot3 = diff(one, await shot(withState(1, [0, 1])));
  out.slot23 = diff(one, await shot(withState(1, [1, 1])));
  out.slotsAlone = diff(bare, await shot(withState(0, [1, 1])));
  out.backToOne = diff(one, await shot(withState(1, [0, 0])));
  P.strengths.lens.value = 0;
  // the eclipse's dimming
  const u = layers.ctx.u;
  const lit0 = await shot(); const l0 = luma(lit0);
  u.dim.value = 1; const dark = await shot(); out.dim = { before: l0, dark: luma(dark) };
  u.dim.value = 0; const again = await shot(); out.dimBack = diff(lit0, again);
  // a new kind kept in view
  const ob = layers.list.find((l) => l.name === 'objects');
  ob.probe().plan.force('lasers', true);
  for (let i = 0; i < 40; i++) { layers.update({ ...frame(), t: 3 + i * 0.1, dt: 0.1 }); }
  const kept = ob.probe().plan.moments();
  // the frame keeps the plan's clock: a shot at the frame's own early time would be before the kind's birth.
  // Every shot is at the same t with dt 0, so nothing but the layer differs between them.
  const shotAt = async (t) => { layers.update({ ...frame(), t, dt: 0 }); layers.draw(); const g = grab(); await rest(); return g; };
  // the first still after the stepped frames is the move to the still (the hero snaps to its still state when the
  // step is 0): drawn once unrecorded, every shot after it is the same state
  await shotAt(7);
  const withStub = await shotAt(7);
  const withAgain = await shotAt(7);
  layers.setOff(['objects']); const without = await shotAt(7); const withoutAgain = await shotAt(7); layers.setOff([]);
  out.stub = { kept, diff: diff(withStub, without), control: Math.max(diff(withStub, withAgain), diff(without, withoutAgain)) };
  ob.probe().plan.force(null);
  // one step of a compile held, as a slow machine's yield to the page does, while `during` runs
  const { renderer } = gpu;
  const build = renderer._nodes.getForRenderAsync;
  let caught = null;
  renderer._nodes.getForRenderAsync = async function getForRenderAsync(ro, pause) {
    const built = await build.call(this, ro, pause);
    if (caught && ro.material.name === 'RTT') {
      const hold = caught; caught = null;
      const state = renderer._precompilationState;
      renderer._finishPreCompile();
      await hold(`RTT_${ro.material.id}`);
      renderer._beginPreCompile(state);
    }
    return built;
  };
  const failed = () => window.__vg.logs.filter((l) => l.includes('pipeline creation failed')).length;
  const heldWhile = async (k, during) => {
    const was = failed();
    let go = null;
    const gate = new Promise((r) => { go = r; });
    const reached = new Promise((r) => { caught = (name) => { r(name); return gate; }; });
    const made = P.warmWorld((node) => node.mul(k));
    const step = await reached;
    await during();
    go();
    await made; await rest();
    return { step, failed: failed() - was };
  };
  out.held = {
    sized: await heldWhile(0.9, async () => {
      await shot(); gpu.size(W - 20, H - 20);
      layers.update({ ...frame(), budget: { grit: false, bloom2: true, q: 1 } }); layers.draw(); await rest();
    }),
    gone: await heldWhile(0.8, async () => { await shot(); layers.dispose(); }),
  };
  out.csp = window.__vg.csp;
  return out;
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
        b = common.Chromium(size=(640, 400), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(640, 400), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def run_cases(b, limit=900.0):
    """The page's cases, started in the page and polled (see voidgarden_fx.py)."""
    b.page("(() => { window.__pfDone = null; window.__pfErr = null; (" + CASES + ").then("
           "(r) => { window.__pfDone = r; }, (e) => { window.__pfErr = String((e && e.stack) || e); }); return 1; })()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page('window.__pfErr')
        if err:
            raise RuntimeError(err)
        got = b.page('window.__pfDone')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def cases(b, cell):
    got = run_cases(b)
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    check(f'[{cell}] the post chain is reachable', got['hasChain'], got)
    if not got['hasChain']:
        return
    check(f'[{cell}] empty_slots_draw_nothing: two pictures of the same state are equal ({got["restEqual"]:.3f})',
          got['restEqual'] < 0.05, got)
    check(f'[{cell}] empty_slots_draw_nothing: slots filled in at strength 0 equal slots cleared ({got["emptySlots"]:.3f})',
          got['emptySlots'] < 0.05, got)
    for k in ('slot2', 'slot3', 'slot23'):
        check(f'[{cell}] slots_draw_when_asked: {k} changes the picture against the lens alone ({got[k]:.2f})',
              got[k] > 0.3, got)
    check(f'[{cell}] slots 2 and 3 draw with the first lens off ({got["slotsAlone"]:.2f})', got['slotsAlone'] > 0.3, got)
    check(f'[{cell}] slots cleared give the lens alone again ({got["backToOne"]:.3f})', got['backToOne'] < 0.05, got)
    dim = got['dim']
    check(f'[{cell}] the_dim_darkens_and_restores: the light falls from {dim["before"]:.1f} to {dim["dark"]:.1f} and '
          f'comes back (diff {got["dimBack"]:.3f})', dim['dark'] < 0.67 * dim['before'] and got['dimBack'] < 0.05, got)
    stub = got['stub']
    check(f'[{cell}] a_new_kind_draws: `lasers` is kept ({stub["kept"]}), the picture differs from the layer off '
          f'({stub["diff"]:.3f}) and the same state twice is the same picture (control {stub["control"]:.3f})',
          'lasers' in stub['kept'] and stub['control'] < 0.02 and stub['diff'] > 0.05, stub)
    for k, what in (('sized', 'a new size with no previous picture kept'), ('gone', 'the scene let go')):
        held = got['held'][k]
        check(f'[{cell}] a_held_compile_makes_its_pipeline: {what} ({held["step"]})', held['step'] and held['failed'] == 0, held)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        cases(b, cell)
        found = list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        errs = b.errors if engine == 'chromium' else b.collect_errors()
        found += [e for e in errs if 'favicon' not in e]
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    finally:
        try:
            b.goto(f'{d.url}assets/core/frame.css', settle=0.2)
            b.page('localStorage.clear()')
        finally:
            b.close()
            d.stop()


for cell in CELLS:
    one_cell(cell)
print(f'voidgarden_content.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
