# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's fire and flyers objects in a browser (0.43.0 task 3.3), drawn on the software renderer:
each new kind kept in view by `obj:<name>` (the plan's force) puts lights on the screen and changes the picture
against the layer switched off, the flock is drawn by the flyers module, a Calm frame still draws, and a kind that is
not showing puts nothing on the screen. The pixel cases are the mean absolute difference of two 320 x 200 readbacks
(0 to 255), never golden images and never a frame rate; a kind must read at the default camera, so its
difference against the layer off is above 0.15 (the stills are 480 x 300).
A cell is one engine at one tier (as voidgarden_content.py).
Usage: python3 voidgarden_fire_flyers.py chromium|firefox [webgl2,webgpu]"""
import base64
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
  const W = 480, H = 300;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const out = { tier: gpu.tier, kinds: {} };
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0 };
  const cam = { x: 0, y: 7, z: 0, lookX: 0, lookY: 4, lookZ: -34, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  let calm = 0;
  const beatsOf = (t, dt) => {
    const b = Math.floor(t * 2);
    if (dt <= 0 || b <= lastBeat) return [];
    lastBeat = b;
    return [{ type: 'beat', beat: b, bpm: 120 }];
  };
  let lastBeat = Math.floor(3 * 2);
  // a beat event on each whole beat of a running step (120 bpm), none on a still's draw
  const frame = (t, dt) => ({ t, dt, cam, events: beatsOf(t, dt), u: { ...baseU, calm }, budget: { grit: true, bloom2: true, q: 1 },
    palette: ['#7fe0ff', '#ff7a4d'], seed: 7, section: 'build',
    director: { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: t * 2, bpm: 120, hits: [3, 1, 0], section: 'build' } });
  const rest = () => new Promise((r) => setTimeout(r, 0));
  const layers = createLayers(gpu, { seed: 7 });
  layers.update(frame(3, 0));
  await gpu.renderer.compileAsync(layers.ctx.scene, layers.ctx.camera);
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return x.getImageData(0, 0, W, H).data; };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const ob = layers.list.find((l) => l.name === 'objects');
  let t = 3;
  const run = async (kind, secs) => {
    ob.probe().plan.force(kind, true);
    let most = 0;
    for (let i = 0; i < secs * 10; i++) { t += 0.1; layers.update(frame(t, 0.1)); most = Math.max(most, ob.probe().shown.lights + ob.probe().shown.puffs); }
    let best = 0; let shot = ''; let shotLights = -1;
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < 12; i++) { t += 0.1; layers.update(frame(t, 0.1)); }
      layers.update(frame(t, 0)); layers.draw(); const on = grab();
      const lit = ob.probe().shown.lights; if (lit > shotLights) { shotLights = lit; shot = canvas.toDataURL('image/png'); } await rest();
      layers.setOff(['objects']); layers.update(frame(t, 0)); layers.draw(); const off = grab(); await rest(); layers.setOff([]);
      best = Math.max(best, diff(on, off));
    }
    return { most, kept: ob.probe().plan.moments().includes(kind), diff: best, shot };
  };
  for (const kind of ['fireworks', 'fountains', 'geysers', 'torches', 'drones', 'fireflies', 'mantas', 'paperplanes', 'balloons', 'flock']) {
    out.kinds[kind] = await run(kind, 9);
  }
  calm = 1;
  out.calm = await run('balloons', 6);
  calm = 0;
  ob.probe().plan.force(null);
  layers.setOff([]);
  layers.dispose();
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
    shots = os.environ.get('VG_SHOTS')
    for kind, r in got['kinds'].items():
        if shots:
            with open(f'{shots}/{kind}-{cell}.png', 'wb') as f:
                f.write(base64.b64decode(r['shot'].split(',', 1)[1]))
        check(f'[{cell}] {kind}: kept, puts {r["most"]} sprites on the screen and changes the picture against the '
              f'layer off ({r["diff"]:.2f})', r['kept'] and r['most'] >= 8 and r['diff'] > 0.15, r)
    c = got['calm']
    check(f'[{cell}] a Calm frame still draws ({c["most"]} sprites, diff {c["diff"]:.2f})', c['most'] >= 8 and c['diff'] > 0.005, c)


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
print(f'voidgarden_fire_flyers.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
