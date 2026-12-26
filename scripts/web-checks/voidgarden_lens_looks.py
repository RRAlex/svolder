# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The look lenses made ahead (0.44.0 task 5.3): datamosh's lens composite binds the chain's kept previous picture, so it is
the look worth proving. On a page of its own for each mode (cold, warmed; programs are cached by shader code, so a style
drawn before would make the next one cheap) a datamosh lens is picked in the full-frame shape and live frames run:
  the_look_is_made_ahead   WebGPU: the composite is built from the pick on and compiled on the draws that follow.
                           Cold (no draw yet): the first shown frame is the full composite (it holds the branch);
                           its node builds are printed, not asserted (Firefox WebGPU builds 3 there: the lens
                           composite is compiled from the pick, with no pick a bar ahead, the lens pick-ahead
                           follow-up); forcing the lens composite
                           then builds it in line (nodes built, slow). Warmed: the first shown frame is the lens composite and builds
                           no node, and forcing it builds none and is faster than the cold build. WebGL2: no lens composite is
                           made, the full composite draws, nothing is built
  prepare_is_called        the layer asked the real chain to prepare the composite (`prepareLens` ran, the plan is in the cache)
Usage: python3 voidgarden_lens_looks.py chromium|firefox [webgl2,webgpu]"""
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


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print('ok  ', name)
    else:
        fails.append(name)
        print('FAIL', name, detail)


CASES = """(async (mode) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  const { STYLES } = await import(base + 'layers/lens.js');
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  layers.build(7);
  const post = layers.list.find((l) => l.name === 'post');
  const P = post.post;
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const budget = { grit: true, bloom2: true, q: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' };
  const frame = (o = {}) => ({ t: 3, dt: 0, cam, u: { ...baseU }, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [{ type: 'snare', amp: 1 }], ...o }); // a snare each frame: the glitch lenses (datamosh, vhs) are drawn only with one
  // a prepare the real chain is asked for: count the calls on the real module
  let asked = 0;
  const prep = P.prepareLens.bind(P);
  P.prepareLens = (plan) => { asked++; return prep(plan); };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 150)); }
  const nodes = gpu.renderer._nodes;
  let made = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
  post.setEffectsOff([]); post.lens.reset(7); post.setLens('datamosh', 'full');
  const vj = Object.assign(createV(), { level: 1 });
  for (let i = 0; i < 3; i++) layers.update(frame({ dt: 0.2, vj }));
  const plan = [STYLES.indexOf('datamosh'), -1, -1];
  let drew = 0;
  if (mode === 'warmed' && gpu.tier === 'webgpu') {
    // each draw of the wait is finished before the next: a slow machine would queue them, and the draw measured would wait behind them
    const finished = () => gpu.renderer.backend.device.queue.onSubmittedWorkDone();
    for (let i = 0; i < 900 && !P.lensReady(plan); i++) { layers.draw(); drew++; await finished(); await new Promise((r) => setTimeout(r, 100)); }
    await new Promise((r) => setTimeout(r, 200));
  } else if (mode === 'warmed') {
    for (let i = 0; i < 4; i++) { layers.draw(); drew++; await new Promise((r) => setTimeout(r, 150)); }
  }
  const before = made;
  const t0 = performance.now();
  layers.update(frame({ dt: 0.05, vj })); layers.draw();
  const ms = performance.now() - t0;
  const out = { ms, first: made - before, variant: P.variant, ready: P.lensReady(plan), tier: gpu.tier, drew, asked, csp: window.__vg.csp };
  // the lens composite itself drawn now (forced): built in line when it was not made ahead
  const b2 = made;
  const t1 = performance.now();
  P.forceVariant('lens'); layers.update(frame({ dt: 0.05, vj })); layers.draw(); P.forceVariant(null);
  out.forcedMs = performance.now() - t1; out.forced = made - b2;
  return out;
})"""


def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def poll(b, js, tag, limit=1500.0):
    b.page(f"(() => {{ window.__{tag}Done = null; window.__{tag}Err = null; ({js}).then((r) => {{ window.__{tag}Done = r; }}, "
           f"(e) => {{ window.__{tag}Err = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page(f'window.__{tag}Err')
        if err:
            raise RuntimeError(err)
        got = b.page(f'window.__{tag}Done')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    try:
        found = []
        ms = {'cold': [], 'warmed': []}
        fms = {'cold': [], 'warmed': []}
        forced = {'cold': [], 'warmed': []}
        first = {'cold': [], 'warmed': []}
        variant = {'cold': [], 'warmed': []}
        asked = {'cold': [], 'warmed': []}
        for mode in ('cold', 'warmed', 'cold', 'warmed'):
            # a browser of its own for each read: a composite built in line leaves the GPU process busy for a long while
            bm = make(cell)
            try:
                bm.goto(f'{d.url}?theme=paper', settle=1.0)
                bm.page(BOOT)
                r = poll(bm, CASES + f"('{mode}')", 'ahead' + mode)
                found += list(bm.page('window.__vg.logs') or []) + [f'csp: {c}' for c in bm.page('window.__vg.csp') or []]
                errs = bm.errors if engine == 'chromium' else bm.collect_errors()
                found += [e for e in errs if 'favicon' not in e]
            finally:
                bm.close()
            ms[mode].append(r['ms'])
            fms[mode].append(r['forcedMs'])
            forced[mode].append(r['forced'])
            first[mode].append(r['first'])
            variant[mode].append(r['variant'])
            asked[mode].append(r['asked'])
        print(f'info [{cell}] first datamosh draw, ms: cold {[round(x) for x in ms["cold"]]}, warmed {[round(x) for x in ms["warmed"]]}; '
              f'node builds in it: cold {first["cold"]}, warmed {first["warmed"]}; variant: cold {variant["cold"]}, warmed {variant["warmed"]}; '
              f'the lens composite forced, ms: cold {[round(x) for x in fms["cold"]]}, warmed {[round(x) for x in fms["warmed"]]}, builds: cold {forced["cold"]}, warmed {forced["warmed"]}')
        check(f'[{cell}] prepare_is_called: the real chain was asked to prepare the datamosh composite (cold {asked["cold"]}, warmed {asked["warmed"]})',
              min(asked['cold'] + asked['warmed']) > 0, asked)
        if cell == 'webgpu':
            check(f'[{cell}] the_look_is_made_ahead: warmed, the first shown frame is the lens composite and builds no node; cold, the first shown frame is the full composite, never the lens composite built in line (warmed {first["warmed"]}/{variant["warmed"]}, cold {first["cold"]}/{variant["cold"]})',
                  max(first['warmed']) == 0 and variant['warmed'] == ['lens', 'lens'] and variant['cold'] == ['full', 'full'], [first, variant])
            check(f'[{cell}] the_look_is_made_ahead: forcing the lens composite builds nodes cold ({forced["cold"]}) and none warmed ({forced["warmed"]}), and the warmed draw is faster (best {min(fms["warmed"]):.0f} against {min(fms["cold"]):.0f} ms)',
                  min(forced['cold']) > 0 and max(forced['warmed']) == 0 and min(fms['warmed']) < min(fms['cold']), [forced, fms])
        else:
            check(f'[{cell}] the_look_is_made_ahead: the full composite draws datamosh on WebGL2 and builds no node on the first draw, cold or warmed (cold {first["cold"]}, warmed {first["warmed"]}, forced {forced["warmed"]})',
                  max(first['cold'] + first['warmed'] + forced['warmed']) == 0 and variant['warmed'] == ['full', 'full'], [first, variant, forced])
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    finally:
        d.stop()


for cell in CELLS:
    one_cell(cell)
print(f'voidgarden_lens_looks.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
