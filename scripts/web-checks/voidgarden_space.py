# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's space objects in a browser (0.43.0 task 3.6): each kind's own draw compiles and shows on
the software renderer at both tiers, and the physics shows in the pixels. 640 x 400 readbacks of the layers with the
camera on the object; pixel cases are lumas of rings of pixels, never golden images and never a frame rate. A cell is
one engine at one tier (as voidgarden_content.py). Stills (for looking) go to target/web-shots/voidgarden-space.
  eclipse_phases      `eclipsehole` at the phases: the sun's disc at the approach, a ring of fire round a dark moon at the
                      annulus (the sky dimmed), the dark disc with a corona at totality (darker still), then the
                      black hole: a black shadow, the disk's arch over and under it, one side brighter
  planet_and_ring     `ringed`: the lit side against the dark side, the ring beyond the sphere's limb
  new_kinds_draw      asteroids, station, meteors, comet, annular eclipse: each changes the picture against the layer off
Usage: python3 voidgarden_space.py chromium|firefox [webgl2,webgpu]"""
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
SHOTS = os.environ.get('SPACE_SHOTS', f'{common.REPO}/target/web-shots/voidgarden-space')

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
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const out = { tier: gpu.tier, shots: {}, ring: {}, ms: {} };
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, light: 1 };
  const cam = { x: 0, y: 7, z: 0, lookX: 0, lookY: 40, lookZ: -200, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  let now = 0;
  const frame = (t) => { now = t ?? now; return { t: now, dt: 0.033, cam, u: { ...baseU }, budget: { grit: true, bloom2: true, q: 1 },
    palette: ['#7fe0ff', '#ff7a4d'], seed: 7, section: 'build',
    director: { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9 + now * 2, bpm: 120, hits: [3, 1, 0], section: 'build' } }; };
  const rest = () => new Promise((r) => setTimeout(r, 0));
  const layers = createLayers(gpu, { seed: 7 });
  layers.update(frame(0));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return { data: x.getImageData(0, 0, W, H).data, url: c.toDataURL('image/png') }; };
  const ob = layers.list.find((l) => l.name === 'objects');
  const plan = ob.probe().plan;
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const luma = (d, x, y) => { const i = (Math.round(y) * W + Math.round(x)) * 4; return (d[i] + d[i + 1] + d[i + 2]) / 3; };
  const meanLuma = (d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (W * H * 3); };
  // the mean luma of a ring of pixels at `r` px about (cx, cy), over the angles within `half` of `ang`
  const arc = (d, cx, cy, r, ang, half) => { let s = 0, n = 0; for (let k = 0; k < 40; k++) { const a = ang - half + (2 * half * k) / 39;
    const x = cx + r * Math.cos(a), y = cy - r * Math.sin(a); if (x < 0 || y < 0 || x >= W || y >= H) continue; s += luma(d, x, y); n++; } return n ? s / n : 0; };
  const look = (m) => { cam.lookX = m.x; cam.lookY = m.y; cam.lookZ = m.z; };
  const settle = (t) => { for (let i = 0; i < 3; i++) layers.update(frame(t + i * 0.033)); };
  const shot = async (name, t) => { settle(t); const t1 = performance.now(); layers.draw(); const g = grab(); out.ms[name] = performance.now() - t1; await rest(); if (name) out.shots[name] = g.url; return g.data; };
  const pxPerUnit = (m) => H / (2 * Math.hypot(m.x - cam.x, m.y - cam.y, m.z - cam.z) * Math.tan(cam.fov * Math.PI / 360));
  // a kind kept in view, started once; its moment and time of birth
  const start = async (kind) => {
    plan.force(null); layers.update(frame(now + 100)); plan.force(kind, true);
    let t = now + 100;
    for (let i = 0; i < 6; i++) { t += 0.2; layers.update(frame(t)); }
    const m = plan.anchorOf(kind);
    look(m);
    return m;
  };
  const SEQ = 54;
  // the set piece at its phases
  {
    const m = await start('eclipsehole');
    const ppu = pxPerUnit(m);
    out.ring.sunPx = 11 * ppu; out.ring.holePx = 1.06 * 11 * ppu;
    layers.setOff(['objects']); const bare = await shot('', m.born + 1); layers.setOff([]);
    out.ring.bare = meanLuma(bare);
    const phases = { approach: 0.04, annular: 0.25, total: 0.56, morph: 0.7, hole: 0.93 };
    out.ph = {};
    for (const [name, s] of Object.entries(phases)) {
      const d = await shot('eclipsehole-' + name, m.born + s * SEQ);
      const cx = W / 2, cy = H / 2;
      const R = out.ring.sunPx;
      out.ph[name] = { mean: meanLuma(d), centre: luma(d, cx, cy), ring: arc(d, cx, cy, 0.96 * R, 0, Math.PI), corona: arc(d, cx, cy, 1.6 * R, 0, Math.PI),
        diff: diff(d, bare), dim: layers.ctx.u.dim.value, lens: layers.ctx.lensHole.on,
        left: arc(d, cx, cy, 2.4 * out.ring.holePx, Math.PI, 0.25) - arc(bare, cx, cy, 2.4 * out.ring.holePx, Math.PI, 0.25),
        right: arc(d, cx, cy, 2.4 * out.ring.holePx, 0, 0.25) - arc(bare, cx, cy, 2.4 * out.ring.holePx, 0, 0.25),
        up: arc(d, cx, cy, 1.25 * out.ring.holePx, Math.PI / 2, 0.45), down: arc(d, cx, cy, 1.25 * out.ring.holePx, -Math.PI / 2, 0.45),
        far: arc(d, cx, cy, 3.2 * out.ring.holePx, Math.PI / 2, 0.2) };
      // the hole's sides against a bare sky under the hole's own dimming and sun disc (a bare shot resets both)
      if (name === 'hole') {
        const ph = out.ph[name], disc = layers.ctx.env.sunDisc?.value;
        layers.setOff(['objects']); layers.ctx.u.dim.value = ph.dim; if (disc !== undefined) layers.ctx.env.sunDisc.value = disc;
        const sides = await shot('', m.born + s * SEQ); layers.setOff([]);
        ph.left = arc(d, cx, cy, 2.4 * out.ring.holePx, Math.PI, 0.25) - arc(sides, cx, cy, 2.4 * out.ring.holePx, Math.PI, 0.25);
        ph.right = arc(d, cx, cy, 2.4 * out.ring.holePx, 0, 0.25) - arc(sides, cx, cy, 2.4 * out.ring.holePx, 0, 0.25);
      }
    }
    // the default camera pose (y 6 looking at y 3.6 over 34, fov 55): every phase fits the frame with its corona (the
    // hole with its upper arch), and the sky's own sun is not a second one
    {
      const saved = { ...cam };
      Object.assign(cam, { x: 0, y: 6, z: 0, lookX: 0, lookY: 3.6, lookZ: -34 });
      const THREE = await import(base + 'vendor/three.webgpu.js');
      layers.setOff(['objects']); const bare2 = await shot('', m.born + 1); layers.setOff([]);
      out.def = {};
      for (const [name, s] of Object.entries(phases)) {
        const d = await shot('default-' + name, m.born + s * SEQ);
        const c3 = layers.ctx.camera; c3.updateMatrixWorld(); c3.updateProjectionMatrix();
        const reach = name === 'hole' ? 2.4 * 1.06 * 11 : 4 * 11;
        const mid = new THREE.Vector3(m.x, m.y, m.z).project(c3);
        const top = new THREE.Vector3(m.x, m.y + reach, m.z).project(c3);
        out.def[name] = { diff: diff(d, bare2), cx: mid.x, cy: mid.y, top: top.y, sunDisc: layers.ctx.env.sunDisc.value };
      }
      Object.assign(cam, saved);
    }
    // the dimming comes back after the piece ends
    plan.force(null);
    let t = m.born + 200;
    for (let i = 0; i < 5; i++) { t += 0.2; layers.update(frame(t)); }
    out.dimAfter = layers.ctx.u.dim.value;
  }
  // the ringed giant: lit side, dark side, the ring beyond the limb
  {
    const m = await start('ringed');
    const ppu = pxPerUnit(m);
    const R = m.size > 1 ? m.size : 16;
    layers.setOff(['objects']); const bare = await shot('', m.born + 5); layers.setOff([]);
    const d = await shot('ringed', m.born + 5);
    const cx = W / 2, cy = H / 2;
    out.planet = { diff: diff(d, bare), px: R * ppu };
    let n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const dx = x - cx, dy = y - cy; const r = Math.hypot(dx, dy);
      if (r > 0) { const b = (y * W + x) * 4; const db = Math.abs(d[b] - bare[b]) + Math.abs(d[b + 1] - bare[b + 1]) + Math.abs(d[b + 2] - bare[b + 2]); if (db > 30) n++; } }
    out.planet.changed = n;
    out.planet.cx = cx;
  }
  // the other kinds against the layer off
  out.kinds = {};
  for (const kind of ['asteroids', 'station', 'meteors', 'comet', 'eclipse', 'planet']) {
    const m = await start(kind);
    layers.setOff(['objects']); const bare = await shot('', m.born + 6); layers.setOff([]);
    let best = 0, name = 'k-' + kind;
    for (const dt of [3, 6, 9, 12, 15]) { const d = await shot(dt === 6 ? name : '', m.born + dt); best = Math.max(best, diff(d, bare)); }
    out.kinds[kind] = { diff: best, dim: layers.ctx.u.dim.value };
  }
  plan.force(null);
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
        b = common.Chromium(size=(800, 500), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(800, 500), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def run_cases(b, limit=1500.0):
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
    os.makedirs(SHOTS, exist_ok=True)
    for name, url in got['shots'].items():
        if name:
            with open(f'{SHOTS}/{engine}-{cell}-{name}.png', 'wb') as f:
                f.write(base64.b64decode(url.split(',', 1)[1]))
    ph = got['ph']
    a, ann, tot, mor, hole = ph['approach'], ph['annular'], ph['total'], ph['morph'], ph['hole']
    print('     lumas', {k: {kk: round(vv, 1) if isinstance(vv, float) else vv for kk, vv in v.items()} for k, v in ph.items()})
    check(f'[{cell}] eclipse_phases: the approach shows the sun ({a["diff"]:.1f} from the bare sky)', a['diff'] > 1.0, a)
    check(f'[{cell}] eclipse_phases: the annulus is a dark moon in a ring of fire (centre {ann["centre"]:.0f}, ring {ann["ring"]:.0f})',
          ann['ring'] > 3 * max(ann['centre'], 4) and ann['ring'] > 60, ann)
    check(f'[{cell}] eclipse_phases: the sky is dimmed at the annulus ({ann["dim"]:.2f}) and darker at totality ({tot["dim"]:.2f})',
          0.4 < ann['dim'] < 0.8 and tot['dim'] > 0.85, (ann, tot))
    check(f'[{cell}] eclipse_phases: totality has no ring of fire ({tot["ring"]:.0f}) and a corona beyond ({tot["corona"]:.0f})',
          tot['ring'] < 0.8 * tot['corona'] and tot['ring'] < 0.6 * ann['ring'] and tot['corona'] > 6, tot)
    check(f'[{cell}] eclipse_phases: the picture darkens from the annulus to totality ({ann["mean"]:.1f} -> {tot["mean"]:.1f})',
          tot['mean'] < ann['mean'], (ann, tot))
    check(f'[{cell}] eclipse_phases: the lens starts with the morph ({mor["lens"]}) and not before ({tot["lens"]})',
          mor['lens'] and not tot['lens'], (tot, mor))
    check(f'[{cell}] eclipse_phases: the black hole has a black shadow ({hole["centre"]:.0f}) and the disk arches over ({hole["up"]:.0f}) '
          f'and under ({hole["down"]:.0f}) it', hole['centre'] < 40 and hole['up'] > 25 and hole['down'] > 25, hole)
    side = max(hole['left'], hole['right']) / max(min(hole['left'], hole['right']), 1)
    check(f'[{cell}] eclipse_phases: one side of the disk is brighter ({hole["left"]:.0f} against {hole["right"]:.0f}), both lit above the sky',
          side > 1.25 and min(hole['left'], hole['right']) > 2, hole)
    for name, v in got['def'].items():
        check(f'[{cell}] eclipse_phases at the default camera: {name} is in the frame with its corona or arch (centre y {v["cy"]:.2f}, top {v["top"]:.2f}) and draws ({v["diff"]:.1f})',
              abs(v['cx']) < 0.9 and -0.3 < v['cy'] < 0.9 and v['top'] < 1.0 and v['diff'] > 0.3, v)
    check(f'[{cell}] eclipse_phases: the sky\'s own sun disc fades while the eclipse shows ({got["def"]["annular"]["sunDisc"]:.2f})',
          got['def']['annular']['sunDisc'] < 0.2, got['def']['annular'])
    check(f'[{cell}] eclipse_phases: the dimming is given back after the piece ({got["dimAfter"]})', got['dimAfter'] == 0, got['dimAfter'])
    pl = got['planet']
    check(f'[{cell}] planet_and_ring: the planet changes the picture ({pl["diff"]:.2f})', pl['diff'] > 0.3, pl)
    for kind, v in got['kinds'].items():
        check(f'[{cell}] new_kinds_draw: {kind} changes the picture against the layer off ({v["diff"]:.2f})', v['diff'] > 0.05, v)
    print('     ms (loaded machine)', {k: round(v) for k, v in got['ms'].items()})
    check(f'[{cell}] no CSP violation', got['csp'] == [], got['csp'])


def one_cell(cell):
    env = {'SVOLDER_WEB_ASSETS': common.WEB}
    d = common.Daemon('gungnir2-v2', host='fake', env=env)
    b = make(cell)
    try:
        b.goto(f'{d.url}?theme=paper&vg-debug=atmo:none', settle=1.0)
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
print(f'voidgarden_space.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
