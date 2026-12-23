# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The sky world's fill in a browser: the cloud sea's four surfaces (`sky:cloudsea`, `sky:cloudcanyon`, `sky:nightsea`,
`sky:lowsun`), its six set pieces (`piece:skyisle`, `cloudpillar`, `cloudanvil`, `farstorm`, `skyhalo`, `sunrays`) and the
lightning. A cell is one engine at one tier; every cell is the software renderer. The pixel cases are a 640 x 400 readback
(the mean absolute difference of two of them).
  the_sea_with_the_kit_is_today_s     `sky:cloudsea` draws the pixels `fill:off` draws (the same shader, the surface alone)
  each_surface_differs                each of the four forced surfaces differs from every other, and from the sea with a forced piece
  each_piece_differs                  each forced piece differs from rest and from every other piece (and has its own instanced mesh)
  a_still_is_deterministic            the same seed and frame built twice give the same pixels, surface and piece forced
  the_schedule_swaps_without_a_build  flown over many runs the pair changes (uniforms) and no node builds again
  the_lightning_lights_the_clouds     a snare event lifts the flash uniform and the picture; Still holds it dark
  the_next_world_is_built_ahead       the sky prepared with its fill is adopted at the take, with fewer node builds than a cold take
  a_jump_into_and_out_of_the_sky      ground -> sky -> tunnel -> sky: every take draws, the fill is on show only in the sky
With WEB_CHECK_SHOTS=<dir>, a still per forced word is written there as sky-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_fill_sky.py chromium|firefox [webgl2,webgpu]"""
import base64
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


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print('ok  ', name)
    else:
        fails.append(name)
        print('FAIL', name, detail)


SETUP = """
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  const { flashOf } = await import(base + 'tsl/sky.js');
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  atmo.force('none');
  const word = (w) => history.replaceState(null, '', '?theme=paper' + (w ? '&vg-debug=' + w : ''));
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 17, z: -20, lookX: 10, lookY: 12, lookZ: -60, fov: 62, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const hashOf = (d) => { let h = 2166136261; for (let i = 0; i < d.length; i += 4) { h ^= d[i] | (d[i + 1] << 8) | (d[i + 2] << 16); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
  // one picture of the sky of `seed` with the debug word `w` in the address (`z`: where the camera is along the flight)
  const shot = async (w, { seed = 7, steps = 3, z = -20, kind = 'sky', hide = false } = {}) => {
    word(w);
    layers.update(frame({ dt: 0, cam: { ...cam, z } }));
    layers.build(seed, kind);
    for (let i = 0; i < steps; i++) layers.update(frame({ cam: { ...cam, z } }));
    layers.update(frame({ dt: 0, cam: { ...cam, z } }));
    if (hide && layers.ctx.fill.live) layers.ctx.fill.live.root.visible = false;
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""

# the sea's billow noise is read once and held: 2 calls measured (the old program, noise in each branch: 16)
FLOORS_MAX = 3
FLOORS_MIN = 2
# the pillar's own pixels against what is behind it, measured: 42 near and 12 at the far end (the fade
# to the rim colour: 62); the far end stays under FAR_FAR_MAX and under 1/FAR_RATIO of the near one
FAR_NEAR_MIN = 30
FAR_FAR_MAX = 24
FAR_RATIO = 1.5
SURFACES = ['cloudsea', 'cloudcanyon', 'nightsea', 'lowsun']
PIECES = ['skyisle', 'cloudpillar', 'cloudanvil', 'farstorm', 'skyhalo', 'sunrays']

CASES = """(async (withShots) => {""" + SETUP + """
  const out = { tier: gpu.tier, shots: {}, surf: {}, piece: {}, pairS: {}, pairP: {} };
  const SURF = %SURF%, PIECES = %PIECES%;
  const shots = {};
  const rest = await shot('');
  const off = await shot('fill:off');
  out.restHash = hashOf(rest[1]);
  const sea = await shot('sky:cloudsea', { hide: true });
  out.neutral = diff(off[1], sea[1]);
  const S = {};
  for (const s of SURF) { S[s] = await shot('sky:' + s); shots['surface-' + s] = S[s][0]; }
  for (const a of SURF) { out.surf[a] = diff(S['cloudsea'][1], S[a][1]); for (const b of SURF) if (a < b) out.pairS[a + '/' + b] = diff(S[a][1], S[b][1]); }
  const P = {};
  for (const p of PIECES) {
    P[p] = await shot('sky:cloudsea,piece:' + p, { z: -20 });
    shots['piece-' + p] = P[p][0];
    const fill = layers.ctx.fill.live;
    out.piece[p] = { d: diff(S['cloudsea'][1], P[p][1]), meshes: fill.meshes.length, count: fill.meshes.reduce((a, m) => a + m.count, 0), draws: fill.root.children.length, backdrop: fill.meshes.every((m) => (m.layers.mask & 2) === 2) };
  }
  for (const a of PIECES) for (const b of PIECES) if (a < b) out.pairP[a + '/' + b] = diff(P[a][1], P[b][1]);
  const again = await shot('sky:cloudcanyon'), againP = await shot('sky:cloudsea,piece:farstorm');
  out.twice = { surface: diff(S['cloudcanyon'][1], again[1]), piece: diff(P['farstorm'][1], againP[1]) };
  const rest2 = await shot('');
  out.restTwice = diff(rest[1], rest2[1]);
  // the far end of the window: the same pillar seen from 110 and from 380 units off (the kit places a cell up to 384 ahead); the
  // pillar's own pixels are measured: the 99th percentile of the largest channel step between the picture with it and without it,
  // over a box round the screen's middle where it stands
  word('sky:cloudsea,piece:cloudpillar');
  layers.update(frame({ dt: 0 })); layers.build(7, 'sky');
  for (let i = 0; i < 3; i++) layers.update(frame());
  const fk = layers.ctx.fill.live, fm = fk.meshes.find((m) => m.count > 0), fe = fm ? fm.instanceMatrix.array : null;
  out.far = { found: !!fm };
  if (fm) {
    const px = fe[12], py = fe[13], pz = fe[14];
    // only this one pillar is drawn: the other kinds are hidden and its mesh holds its first instance alone
    const box99 = (a, b) => {
      const v = [];
      for (let y = H / 2 - 50; y < H / 2 + 50; y++) for (let x = W / 2 - 40; x < W / 2 + 40; x++) {
        const i = (y * W + x) * 4;
        v.push(Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])));
      }
      v.sort((p, q) => p - q);
      return v[Math.floor(v.length * 0.99)];
    };
    const view = async (D) => {
      const c = { ...cam, x: px, y: py + 2, z: pz + D, lookX: px, lookY: py, lookZ: pz };
      layers.update(frame({ dt: 0, cam: c }));
      const left = fm.count;
      const was = fm.count;
      for (const m of fk.meshes) m.visible = m === fm;
      fm.count = Math.min(1, was);
      fk.root.visible = true;
      layers.draw(); layers.draw();
      const withP = grab(); await tick();
      fk.root.visible = false;
      layers.draw(); layers.draw();
      const without = grab(); await tick();
      fk.root.visible = true;
      fm.count = was;
      for (const m of fk.meshes) m.visible = true;
      return { d: box99(withP[1], without[1]), left, canvas: withP[0] };
    };
    const near = await view(110), farv = await view(380);
    out.far = { found: true, near: near.d, far: farv.d, left: farv.left, nearLeft: near.left };
    shots['far-pillar'] = farv.canvas;
  }
  // the sea's fragment program: how many times the billow noise is generated (each of its `floor(` is one), and its size
  const seaMesh = layers.ctx.scene.children.find((c) => c.isMesh && c.material && c.material.positionNode && c.geometry.attributes.position.count === 145 * 145);
  out.shader = null;
  if (seaMesh) {
    const f = (await gpu.renderer.debug.getShaderAsync(layers.ctx.scene, layers.ctx.camera, seaMesh)).fragmentShader;
    out.shader = { chars: f.length, floors: (f.match(/floor\\(/g) || []).length };
  }
  // the schedule: flown over many runs the pair changes and no node builds again
  await shot('');
  const kit = layers.ctx.fill, nodes = gpu.renderer._nodes;
  let built = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  // a build of the scene (an object with its own geometry) counts; a build of a post pass (a three-vertex full-screen triangle) is the
  // chain's own, made on its own first use, and is counted apart
  let passes = 0;
  const apart = {};
  nodes._createNodeBuilderState = (...a) => { const o = a[0] && a[0].object; if (o && o.geometry && o.geometry.attributes.position.count === 3) { passes++; const n = o.type + ':' + (o.material && (o.material.name || o.material.type)); apart[n] = (apart[n] || 0) + 1; } else built++; return was(...a); };
  const pairs = new Set(), seen = new Set();
  let changes = 0, last = '';
  // a first flight draws every piece kind once (a kind compiles when it first has an instance to draw); the counted one flies on
  // from where it ended, over runs and pieces the first never saw
  for (let i = 1; i <= 140; i++) { layers.update(frame({ cam: { ...cam, z: cam.z - i * 20 }, dt: 0.1 })); if (i % 35 === 0) { layers.draw(); await tick(); } }
  // every kind gets one instance drawn, so a kind not met on the first flight is compiled before the count starts
  const counts = kit.live.meshes.map((m) => m.count);
  kit.live.meshes.forEach((m) => { m.count = 1; });
  layers.draw(); layers.draw(); await tick();
  kit.live.meshes.forEach((m, k) => { m.count = counts[k]; });
  built = 0; passes = 0; for (const k of Object.keys(apart)) delete apart[k];
  for (let i = 141; i <= 280; i++) {
    layers.update(frame({ cam: { ...cam, z: cam.z - i * 20 }, dt: 0.1 }));
    const key = kit.surface.a + ':' + kit.surface.b;
    if (key !== last) { changes++; last = key; }
    pairs.add(key); seen.add(kit.surface.a); seen.add(kit.surface.b);
    if (i % 35 === 0) { layers.draw(); await tick(); }
  }
  layers.draw();
  out.run = { changes, pairs: pairs.size, surfaces: seen.size, built, passes, apart };
  nodes._createNodeBuilderState = was;
  // the lightning: a snare event lifts the flash uniform and the picture; Still holds it dark
  await shot('sky:cloudsea,piece:farstorm');
  const flash = flashOf(layers.ctx);
  const quiet = await shot('sky:cloudsea,piece:farstorm', { steps: 0 });
  const r0 = flash.value;
  let peak = 0;
  for (let i = 0; i < 30; i++) { layers.update(frame({ events: i === 2 ? Array.from({ length: 24 }, () => ({ type: 'snare' })) : [], u: { loud: 0 } })); peak = Math.max(peak, flash.value); }
  layers.update(frame({ dt: 0.01, events: [{ type: 'snare' }, { type: 'snare' }, { type: 'snare' }, { type: 'snare' }, { type: 'snare' }, { type: 'snare' }, { type: 'snare' }, { type: 'snare' }], u: { loud: 0 } }));
  layers.draw(); layers.draw();
  const lit = grab(); await tick();
  out.lightning = { rest: r0, peak, now: flash.value, d: diff(quiet[1], lit[1]) };
  VJ.level = 0;
  let still = 0;
  for (let i = 0; i < 10; i++) { layers.update(frame({ events: [{ type: 'snare' }, { type: 'peak' }], u: { loud: 0.9 } })); still = Math.max(still, flash.value); }
  VJ.level = 1;
  out.lightning.still = still;
  if (withShots) { out.shots = {}; for (const k of Object.keys(shots)) out.shots[k] = shots[k].toDataURL('image/png'); out.shots.rest = rest[0].toDataURL('image/png'); out.shots.lit = lit[0].toDataURL('image/png'); }
  out.csp = window.__vg.csp;
  return out;
})""".replace('%SURF%', json.dumps(SURFACES)).replace('%PIECES%', json.dumps(PIECES))

# the take: `mode` is how the fill was prepared: 'prepared' (with its fill) or 'cold' (a prepare made with `fill:off`, so the take builds the fill)
AHEAD = """(async (mode) => {""" + SETUP + """
  await shot('', { kind: 'grid' });
  // another world is on show; the sky is prepared (its fill beside it, or none), then taken
  // prepared: the fill ahead and at the take; cold: a prepare with no fill, the take builds it; bare: no fill at either
  word(mode === 'prepared' ? '' : 'fill:off');
  const fillKit = layers.ctx.fill;
  const real = fillKit.prepare;
  let record = null;
  fillKit.prepare = (...a) => { record = real(...a); return record; };
  layers.prepare('sky', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'sky') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const nodes = gpu.renderer._nodes;
  let made = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
  word(mode === 'bare' ? 'fill:off' : '');
  layers.update(frame({ dt: 0 }));
  const t0 = performance.now();
  layers.build(11, 'sky');
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  layers.draw();
  const live = fillKit.live;
  return {
    ms: t2 - t1, buildMs: t1 - t0, made, prepared: record !== null && record.root !== undefined && record.rec.shown === true,
    adopted: !!(record && live && live.root === record.root), meshes: live ? live.meshes.length : 0, csp: window.__vg.csp,
  };
})"""

# three frames across the first change of pair at 20 u/s (stills only): the frame before the camera passes the boundary, the one it
# passes it in and the one after; the first seed whose change turns the sea into another look. A rebuilt visit flies the same way,
# so the first pass finds the frame and the second draws it. The far sea's rows differ between two frames by `far` (rows 150 to 260)
CHANGE = """(async () => {""" + SETUP + """
  word('');
  const speed = 20, dt = 1 / 30;
  const fly = (seed, upTo) => {
    layers.update(frame({ dt: 0, cam: { ...cam, z: -20, lookZ: -60 } }));
    layers.build(seed, 'sky');
    const sf = layers.ctx.fill.surface;
    let n = 0, z = -20;
    layers.update(frame({ dt, cam: { ...cam, z, lookZ: z - 40 } }));
    const a = sf.a, b = sf.b;
    while (n < 4000 && (upTo === null ? (sf.a === a && sf.b === b) : n < upTo)) {
      n++; z -= speed * dt;
      layers.update(frame({ dt, cam: { ...cam, z, lookZ: z - 40 } }));
    }
    return { n, z, from: [a, b], to: [sf.a, sf.b], c: sf.c ?? null };
  };
  const out = { shots: {} };
  let pick = null;
  for (const seed of [7, 3, 5, 11, 13, 17, 19, 23, 29, 31]) {
    const r = fly(seed, null);
    if (r.n < 4000 && r.to[0] !== r.to[1] && (r.to[0] === 2 || r.to[1] === 2 || r.to[0] === 3 || r.to[1] === 3)) { pick = { seed, ...r }; break; }
  }
  if (!pick) return out;
  out.pick = pick;
  const grabs = [];
  // frames before it are drawn first (the first picture of a visit differs from the next for reasons of its own); `trace` is the
  // surfaces on show and the whole picture's step from the frame before it, for the ten frames round the change
  fly(pick.seed, pick.n - 6);
  let z = pick.z + speed * dt * 6;
  const sf = layers.ctx.fill.surface;
  out.trace = [];
  let last = null;
  for (let i = 0; i < 9; i++) {
    z -= speed * dt;
    layers.update(frame({ dt, cam: { ...cam, z, lookZ: z - 40 } }));
    layers.draw(); layers.draw();
    const g = grab(); await tick();
    out.trace.push([pick.n - 5 + i, sf.a, sf.b, sf.c ?? null, Math.round(sf.edge - Math.abs(z)), last ? Math.round(diff(last, g[1]) * 100) / 100 : null]);
    last = g[1];
    if (i >= 4 && i <= 6) { grabs.push(g); out.shots['change-' + (i - 4)] = g[0].toDataURL('image/png'); }
  }
  const far = (a, b) => { let s = 0, m = 0; for (let y = 150; y < 260; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); m += 3; } return s / m; };
  out.far = [far(grabs[0][1], grabs[1][1]), far(grabs[1][1], grabs[2][1])];
  return out;
})"""

# a jump into and out of the sky: ground, sky, tunnel, sky, ground; every world draws and the fill is on show only in the sky
JUMP = """(async () => {""" + SETUP + """
  const out = [];
  for (const kind of ['ground', 'sky', 'tunnel', 'sky', 'grid', 'sky']) {
    const g = await shot('', { kind, seed: 7 + out.length });
    const live = layers.ctx.fill.live;
    out.push({ kind, world: live ? live.world : null, meshes: live ? live.meshes.length : -1, children: layers.ctx.scene.children.length, mean: hashOf(g[1]) });
  }
  out.push({ csp: window.__vg.csp });
  return out;
})"""


def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def poll_cases(b, js, tag, limit=1500.0):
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


def save(name, data_url):
    os.makedirs(SHOTS, exist_ok=True)
    with open(f'{SHOTS}/{name}.png', 'wb') as f:
        f.write(base64.b64decode(data_url.split(',')[1]))
    print('still', f'{SHOTS}/{name}.png')


def cases(b, cell):
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'fill')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    check(f'[{cell}] the_sea_with_the_kit_is_today_s: sky:cloudsea (its pieces hidden) differs from fill:off by {got["neutral"]:.4f}', got['neutral'] < 0.01, got)
    sd = got['surf']
    check(f'[{cell}] each_surface_differs: from the cloud sea: canyon {sd["cloudcanyon"]:.1f}, night {sd["nightsea"]:.1f}, low sun {sd["lowsun"]:.1f}',
          all(sd[k] > 3 for k in ('cloudcanyon', 'nightsea', 'lowsun')), got)
    ps = got['pairS']
    check(f'[{cell}] each_surface_differs: every pair of the four ({", ".join(f"{k} {v:.1f}" for k, v in ps.items())})',
          all(v > 3 for v in ps.values()), got)
    for p, r in got['piece'].items():
        check(f'[{cell}] each_piece_differs: piece:{p} differs from the bare sea by {r["d"]:.2f} ({r["meshes"]} mesh, {r["count"]} placed, backdrop layer {r["backdrop"]})',
              r['d'] > 0.05 and r['meshes'] == 1 and r['draws'] == 1 and r['count'] >= 1 and r['backdrop'], got)
    pp = got['pairP']
    check(f'[{cell}] each_piece_differs: from every other piece (least {min(pp.values()):.2f})', all(v > 0.03 for v in pp.values()), pp)
    check(f'[{cell}] a_still_is_deterministic: surface twice {got["twice"]["surface"]:.4f}, piece twice {got["twice"]["piece"]:.4f}, rest twice {got["restTwice"]:.4f}',
          got['twice']['surface'] < 0.01 and got['twice']['piece'] < 0.01 and got['restTwice'] < 0.01, got)
    fv = got['far']
    check(f'[{cell}] a_piece_at_the_far_end_is_what_is_behind_it: the pillar\'s own pixels (99th percentile of the step from the picture without it) are {fv.get("near", -1)} levels at 110 units and {fv.get("far", -1)} at 380',
          fv['found'] and fv['nearLeft'] >= 1 and fv['left'] >= 1 and fv['near'] > FAR_NEAR_MIN and fv['far'] < FAR_FAR_MAX and fv['near'] > FAR_RATIO * fv['far'], fv)
    sh = got['shader']
    check(f'[{cell}] the_sea_computes_its_noise_once: its fragment program has {sh and sh["floors"]} noise calls in {sh and sh["chars"]} characters',
          sh is not None and FLOORS_MIN <= sh['floors'] <= FLOORS_MAX, got)
    rn = got['run']
    check(f'[{cell}] the_schedule_swaps_without_a_build: over 2800 units the pair changed {rn["changes"]} times ({rn["pairs"]} pairs, {rn["surfaces"]} surfaces) and {rn["built"]} node builds of the scene ran ({rn["passes"]} of the post chain, counted apart: {rn["apart"]})',
          rn['changes'] >= 3 and rn['surfaces'] >= 3 and rn['built'] == 0, rn)
    lt = got['lightning']
    check(f'[{cell}] the_lightning_lights_the_clouds: at rest {lt["rest"]:.2f}, a snare raised it to {lt["peak"]:.2f} and the picture differs by {lt["d"]:.2f}; Still held {lt["still"]:.2f}',
          lt['peak'] > 0.5 and lt['d'] > 0.1 and lt['still'] == 0, lt)
    if SHOTS and got.get('shots'):
        for name, png in got['shots'].items():
            save(f'sky-{engine}-{cell}-{name}', png)
    if SHOTS:
        ch = poll_cases(b, CHANGE + '()', 'change', 900.0)
        print(f'info [{cell}] three frames across the first change of pair at 20 u/s: {ch.get("pick")}, far sea (rows 150-260) differs {ch.get("far")} between the frames')
        print(f'info [{cell}] frame, a, b, c, edge ahead of the camera, step from the frame before: {ch.get("trace")}')
        for name, png in (ch.get('shots') or {}).items():
            save(f'sky-{engine}-{cell}-{name}', png)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'prepared': [], 'bare': []}
        made = {'cold': [], 'prepared': [], 'bare': []}
        for mode in ('cold', 'prepared', 'bare', 'cold', 'prepared', 'bare'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, AHEAD + f"('{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            made[mode].append(r['made'])
            want_meshes = 0 if mode == 'bare' else 6
            check(f'[{cell}] the_next_world_is_built_ahead: the {mode} take shows {"no fill" if mode == "bare" else "all six piece kinds"} ({r["meshes"]} meshes)', r['meshes'] == want_meshes, r)
            if mode == 'prepared':
                check(f'[{cell}] the_next_world_is_built_ahead: the prepared fill is the live one (adopted, nothing built at the take)',
                      r['prepared'] and r['adopted'], r)
            else:
                check(f'[{cell}] the_next_world_is_built_ahead: a {mode} prepare is not adopted', not r['adopted'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first draw of the sky after the take (one update, then the draw), ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}, bare {[round(x) for x in ms["bare"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}, bare {made["bare"]}')
        check(f'[{cell}] the_next_world_is_built_ahead: the take of a fill made ahead builds what a take with no fill builds (prepared {made["prepared"]}, bare {made["bare"]}) and a cold take builds the kinds on top (cold {made["cold"]})',
              max(made['prepared']) <= min(made['bare']) and min(made['cold']) >= max(made['bare']) + 6, made)
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        jr = poll_cases(b, JUMP + '()', 'jump')
        kinds = [(x['kind'], x['world'], x['meshes']) for x in jr[:-1]]
        check(f'[{cell}] a_jump_into_and_out_of_the_sky: the fill is on show only in the sky ({kinds})',
              all((w == 'sky' and m == 6) if k == 'sky' else (w != 'sky') for k, w, m in kinds), jr)
        found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        cases(b, cell)
        found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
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
print(f'voidgarden_fill_sky.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
