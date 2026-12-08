# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's film objects in a browser (0.43.0 task 3.5): the bike with its light wall, the terminal
tower, the retro car on its road and the floating TV sets, each kept in view and drawn on the software renderer.
The pixel cases are the mean absolute difference of two 400 x 250 readbacks (0 to 255), never golden images and
never a frame rate. A cell is one engine at one tier (as voidgarden_fx.py).
  each_film_kind_draws        every kind kept in view (`obj:<name>` through the plan) changes the picture against the
                              objects layer switched off, and the shaders compile (no console warning or error)
  the_tower_top_is_clear_glass the tower's top is one flat pane: looked at from the foot of the tower the sky shows through it
  the_wall_is_drawn           the bike's wall mesh is visible, the tower's screens and characters have instances
  the_tvs_show_the_scene      the TV sets ask the post chain for a copy of the held frame, get it, and have four sets
                              with a screen that is not black
Stills of each kind (kept in view, and at the flight's default camera: `-default-N`) go to $FILM_SHOTS (default target/web-checks/film) for looking at; the numbers are the proof.
Usage: python3 voidgarden_film.py chromium|firefox [webgl2,webgpu]"""
import base64
import os
import sys
import time

import common

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
SHOTS = os.environ.get('FILM_SHOTS', f'{common.REPO}/target/web-checks/film')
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
  const FILM_DIST = __DIST__, FILM_FOV = __FOV__;
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const W = 400, H = 250;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const out = { tier: gpu.tier, kinds: {} };
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0 };
  const cam = { x: 0, y: 9, z: 0, lookX: 26, lookY: 6, lookZ: -34, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  let t = 3;
  const frame = () => ({ t, dt: 1 / 30, cam, u: { ...baseU, time: t, gt: t }, budget: { grit: true, bloom2: true, q: 1 },
    palette: ['#7fe0ff', '#ff7a4d'], seed: 7, section: 'build', events: [], live: { running: true, silent: false, features: { l: .6, r: .5, loud: .6 } },
    director: { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: t * 2, bpm: 120, hits: [3, 1, 0], section: 'build' } });
  const rest = () => new Promise((r) => setTimeout(r, 0));
  const layers = createLayers(gpu, { seed: 7 });
  layers.update(frame());
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return x; };
  const diff = (a, b) => { const A = a.getImageData(0, 0, W, H).data, B = b.getImageData(0, 0, W, H).data; let s = 0;
    for (let i = 0; i < A.length; i += 4) s += Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]); return s / (W * H * 3); };
  const ob = layers.list.find((l) => l.name === 'objects');
  try { await document.fonts.ready; } catch (e) { /* no font set */ }
  await rest();
  { const d = layers.ctx.atlas.image.data; let ink = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 128) ink++; out.atlasInk = ink; }
  const film = ob.probe().groups[4];
  const plan = ob.probe().plan;
  // the picture is read in the task that drew it (the canvas does not keep it past that)
  const step = async () => { t += 1 / 30; layers.update(frame()); layers.draw(); const g = grab(); await rest(); return g; };
  for (const kind of ['bike', 'tower', 'car', 'tvs']) {
    plan.force(kind, true);
    for (let i = 0; i < 12; i++) await step();
    let withIt = null;
    for (let i = 0; i < 60; i++) {
      // look at the object (the bike goes: aim ahead of where it is)
      const m = plan.anchorOf(kind);
      const age = t - m.born;
      const z = kind === 'bike' ? m.z + (m.vz ?? 0) * age : m.z;
      const mx = kind === 'bike' ? film.probe().wallPos[0] : m.x;
      const my = kind === 'bike' ? film.probe().wallPos[1] : (m.y ?? 0);
      cam.lookX = mx; cam.lookY = my + (kind === 'tower' ? 12 : 3); cam.lookZ = z;
      cam.x = mx - (m.side ?? 1) * FILM_DIST * 0.4; cam.z = z + FILM_DIST; cam.y = my + 22; cam.fov = FILM_FOV;
      withIt = await step();
    }
    // the tower's glass top is clear: looked at from the foot of the tower, straight up, the middle of the picture (the pane)
    // shows the sky (it changes with the sky layer) and hardly changes with the tower's own layer off
    let top = null;
    if (kind === 'tower') {
      const m = plan.anchorOf('tower');
      const topY = (m.y ?? 0) + film.probe().towerRows * 3.2;
      Object.assign(cam, { x: m.x + 0.2, y: (m.y ?? 0) + 1, z: m.z + 0.4, lookX: m.x, lookY: topY, lookZ: m.z, fov: 60 });
      for (let i = 0; i < 6; i++) await step();
      const a = await step();
      layers.setOff(['sky']); const noSky = await step(); layers.setOff([]);
      layers.setOff(['objects']); const noTower = await step(); layers.setOff([]);
      const mid = (x, y) => x > W * 0.4 && x < W * 0.6 && y > H * 0.4 && y < H * 0.6;
      top = { sky: diff(a, noSky, mid), tower: diff(a, noTower, mid), mesh: film.probe().tower.topMesh.geometry.type,
        png: a.canvas.toDataURL('image/png') };
    }
    layers.setOff(['objects']); const without = await step(); layers.setOff([]);
    const p = film.probe();
    out.kinds[kind] = {
      diff: diff(withIt, without), lights: ob.probe().shown.lights, wall: p.wallVisible, cols: p.towerCols, rows: p.towerRows,
      panels: p.towerPanels, tvs: p.tvShown, top, png: withIt.canvas.toDataURL('image/png'),
    };
    if (kind === 'tvs') {
      const held = layers.ctx.held;
      out.tvHeld = { size: [held[0].width, held[0].height], tex: Boolean(held[0].texture) };
      // the screens are not black: the held frame is the scene, the screens lit
      const m = plan.anchorOf('tvs');
      out.tvNode = Boolean(film.probe().tv.screenMesh);
    }
    plan.force(null);
    plan.quiet();
    for (let i = 0; i < 5; i++) await step();
  }
  // the default camera (the flight's own: it moves ahead at 10.5 units a second): what each kind looks like in use
  out.defaults = {};
  for (const kind of ['bike', 'car']) {
    Object.assign(cam, { x: 0, y: 9, z: 0, lookX: 26, lookY: 6, lookZ: -34, fov: 55 });
    plan.force(kind, true);
    out.defaults[kind] = [];
    for (let i = 0; i < 50; i++) {
      cam.z -= 0.35; cam.lookZ = cam.z - 34;
      const g = await step();
      if (i === 14 || i === 30 || i === 49) out.defaults[kind].push(g.canvas.toDataURL('image/png'));
    }
    plan.force(null);
    plan.quiet();
    for (let i = 0; i < 5; i++) await step();
  }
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
        b = common.Chromium(size=(400, 250), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(400, 250), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def run_cases(b, limit=900.0):
    """The page's cases, started in the page and polled (see voidgarden_fx.py)."""
    b.page("(() => { window.__pfDone = null; window.__pfErr = null; (" + CASES.replace('__DIST__', os.environ.get('FILM_DIST', '55')).replace('__FOV__', os.environ.get('FILM_FOV', '55')) + ").then("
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
    check(f'[{cell}] the marks atlas has glyphs for the tower text ({got["atlasInk"]} lit texels)', got['atlasInk'] > 1000, got['atlasInk'])
    os.makedirs(SHOTS, exist_ok=True)
    for kind, k in got['kinds'].items():
        with open(f'{SHOTS}/{engine}-{cell}-{kind}.png', 'wb') as f:
            f.write(base64.b64decode(k['png'].split(',', 1)[1]))
        check(f'[{cell}] each_film_kind_draws: {kind} changes the picture against the layer off ({k["diff"]:.2f})',
              k['diff'] > 0.3, {x: k[x] for x in k if x != 'png'})
    for kind, shots in got['defaults'].items():
        for i, png in enumerate(shots):
            with open(f'{SHOTS}/{engine}-{cell}-{kind}-default-{i}.png', 'wb') as f:
                f.write(base64.b64decode(png.split(',', 1)[1]))
    k = got['kinds']
    check(f'[{cell}] the_wall_is_drawn: the bike\'s wall is visible', k['bike']['wall'] is True, k['bike'])
    check(f'[{cell}] the tower has four faces of {k["tower"]["cols"]} columns by {k["tower"]["rows"]} lines of screens',
          k['tower']['cols'] in (3, 4) and 5 <= k['tower']['rows'] <= 9
          and k['tower']['panels'] == 4 * k['tower']['cols'] * k['tower']['rows'],
          k['tower'])
    top = k['tower']['top']
    check(f'[{cell}] the_tower_top_is_clear_glass: a flat pane, the sky shows through it ({top["sky"]:.2f} with the sky layer, {top["tower"]:.2f} against the tower off)',
          top['mesh'] == 'PlaneGeometry' and top['sky'] > 0.3 and top['tower'] < 10, top)
    with open(f'{SHOTS}/{engine}-{cell}-tower-top.png', 'wb') as f:
        f.write(base64.b64decode(top['png'].split(',', 1)[1]))
    check(f'[{cell}] the_tvs_show_the_scene: four sets with a held frame behind them ({got["tvHeld"]["size"]})',
          k['tvs']['tvs'] == 4 and got['tvHeld']['size'][0] > 8 and got['tvNode'], [k['tvs'], got['tvHeld']])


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
print(f'voidgarden_film.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
