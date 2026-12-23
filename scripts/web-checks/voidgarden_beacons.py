# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's land objects in a browser (layers/beacons.js, tsl/crystal.js, objects/lightshow.js): the pillars'
crystals in their three forms, the masts as chimneys in their three silhouettes, and the beams standing in haze.
A cell is one engine at one tier (Chromium: stock is WebGL2, the four SwiftShader flags give WebGPU; Firefox: stock is
WebGL2, the `dom.webgpu.enabled` pref gives WebGPU). The pixel cases are statistics of the canvas read in the draw's own
task, never golden images and never a frame rate.
  every_crystal_form_draws              cluster, spire and shards each change the picture against the beacons off, differ from
                                        each other, and a repeat of the same still is equal (deterministic)
  every_chimney_silhouette_draws        slim, stacked and twisted likewise
  the_chimney_light_climbs_with_the_bass the mast's lamps: more lit pixels at a high bass than at none, and a lit lamp is a lamp
  the_crystals_glint_on_hat_events      a hat event changes the crystal's picture against none; a kick alone does not
  the_far_beams_stand                    a crystal cluster 230 units away keeps its beams (the crystals' growth does not take them)
  a_still_with_beams_is_pure            a first draw after a stale air level (the beacons update ahead of the air's layer) equals the repeat
  a_beam_shows_in_haze                   the lasers at two densities of the world's air: the beacons' own light (on minus off) grows with the air; u.haze moves nothing; a still is pure
  no console error or warning
Usage: python3 voidgarden_beacons.py chromium|firefox [webgl2,webgpu]"""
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


CASES = """(async (wantShots) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { ASKED } = await import(base + 'debug.js');
  const W = 480, H = 300;
  const out = { shots: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  layers.list.find((l) => l.name === 'atmosphere').force('none');
  const air = layers.list.find((l) => l.name === 'shafts'); air.force('off'); air.forceHaze('off');
  out.tier = gpu.tier;
  layers.build(7);
  const bl = layers.list.find((l) => l.name === 'beacons');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam0 = { x: 0, y: 7, z: 0, lookX: 26, lookY: 4, lookZ: -34, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const budget = { grit: true, bloom2: true, q: 1, wfx: true };
  const director = { groove: { kick: 0.4, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' };
  const frame = (o = {}) => ({ t: 3, dt: 0, cam: cam0, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const bright = (px) => { let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s / (W * H * 3); };
  const litCount = (px, k = 40) => { let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > k * 3) n++; return n; };
  const shot = async (f, name = null) => {
    layers.update(f); layers.draw(); const g = grab(); await new Promise((r) => setTimeout(r, 0));
    if (wantShots && name) out.shots[name] = g[0].toDataURL('image/png');
    return g[1];
  };
  layers.update(frame()); await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { await shot(frame({ t: 3 + i * .05, dt: 0.05 })); await new Promise((r) => setTimeout(r, 120)); }
  out.compiled = true;
  // a camera 34 units from the first member of the placed set, looking at it from the side, high enough to see it
  const aimAt = (m, back = 34, up = 9) => ({ x: m.x - back * 0.5, y: m.y + up, z: m.z + back, lookX: m.x, lookY: m.y + 5, lookZ: m.z, fov: 60, roll: 0, aspect: W / H, dist: 1 });
  const stills = async (name, tag, extra = {}) => {
    const m = bl.state.members.find((q) => q.j === 0) ?? bl.state.members[0];
    const f = (o = {}) => frame({ cam: aimAt(m), ...extra, ...o });
    await shot(f({ dt: 0.05 })); await shot(f()); await shot(f()); await shot(f());
    const on = await shot(f(), tag);
    const again = await shot(f());
    layers.setOff(['beacons']); const off = await shot(f()); layers.setOff([]);
    return { on, again, off, f, n: bl.state.members.length, cf: m.cf, shape: m.shape };
  };
  out.crystal = {};
  const shots = {};
  ASKED.crystalform = null; ASKED.chimney = null;
  bl.force('pillars');
  // the land's terrain cache streams the tiles under a new camera over a few frames: settle them before the stills compare
  { const m0 = bl.state.members.find((q) => q.j === 0) ?? bl.state.members[0]; for (let i = 0; i < 8; i++) await shot(frame({ cam: aimAt(m0), dt: 0.05 })); }
  for (const form of ['cluster', 'spire', 'shards']) {
    ASKED.crystalform = form; bl.force('pillars');
    const r = await stills('crystal', 'crystal-' + form);
    shots[form] = r.on;
    out.crystal[form] = { members: r.n, cf: r.cf, vsOff: diff(r.on, r.off), repeat: diff(r.on, r.again), lit: litCount(r.on) };
    if (form === 'cluster') {
      // the glints: a hat event against none, then a kick alone
      const m = bl.state.members.find((q) => q.j === 0);
      const f = (o = {}) => frame({ cam: aimAt(m), ...o });
      // frames of no step (dt 0) change only what the events set: the glint envelope is the only difference between them
      await shot(f({ dt: 0.05 })); await shot(f());
      const none = await shot(f()); const g0 = bl.state.glint;
      const hat = await shot(f({ events: [{ type: 'hat' }] })); const g1 = bl.state.glint;
      await shot(f({ dt: 1 })); const g2 = bl.state.glint;
      await shot(f({ events: [{ type: 'kick' }, { type: 'beat' }, { type: 'snare' }] })); const g3 = bl.state.glint;
      await shot(f({ dt: 1 }));
      const still = await shot(f({ u: { light: 0 }, events: [{ type: 'hat' }] })); const g4 = bl.state.glint;
      out.glint = { hatVsNone: diff(hat, none), none: g0, hat: g1, decayed: g2, kick: g3, still: g4, stillVsNone: diff(still, none) };
    }
  }
  out.crystal.pair = { cs: diff(shots.cluster, shots.spire), cr: diff(shots.cluster, shots.shards), sr: diff(shots.spire, shots.shards) };
  ASKED.crystalform = null;
  out.chimney = {};
  const sil = {};
  for (const form of ['slim', 'stacked', 'twisted']) {
    ASKED.chimney = form; bl.force('masts');
    const r = await stills('chimney', 'chimney-' + form);
    sil[form] = r.on;
    out.chimney[form] = { members: r.n, shape: r.shape, vsOff: diff(r.on, r.off), repeat: diff(r.on, r.again), lit: litCount(r.on) };
  }
  out.chimney.pair = { ss: diff(sil.slim, sil.stacked), st: diff(sil.slim, sil.twisted), st2: diff(sil.stacked, sil.twisted) };
  // the lamps climb with the bass: the same still at no bass and at a full one
  {
    const m = bl.state.members.find((q) => q.j === 0);
    const f = (o = {}) => frame({ cam: aimAt(m, 26, 5), ...o });
    await shot(f({ dt: 0.05 })); await shot(f());
    const lo = await shot(f({ u: { bass: 0.02 } })); const lo2 = await shot(f({ u: { bass: 0.02 } }));
    const hi = await shot(f({ u: { bass: 0.98 } }));
    let up = 0, down = 0;
    for (let i = 0; i < hi.length; i += 4) { const d = hi[i] + hi[i + 1] + hi[i + 2] - lo[i] - lo[i + 1] - lo[i + 2]; if (d > 0) up += d; else down -= d; }
    out.climb = { up: up / (W * H * 3), down: down / (W * H * 3), diff: diff(lo, hi), repeat: diff(lo, lo2) };
  }
  ASKED.chimney = null;
  // the beams in the air: the lasers kept on at two densities of the world's haze (the composite's density, its level up), the
  // beacons' own light (on minus off) at each, the frame's status cue u.haze changed at the thin one, and a repeat
  bl.force('lasers');
  {
    const m = bl.state.members.find((q) => q.j === 2) ?? bl.state.members[0];
    const f = (o = {}) => frame({ cam: aimAt(m, 40, 6), director: { ...director, groove: { ...director.groove, kick: 1, energy: 1 } }, ...o });
    air.forceHaze(null);
    const dens = layers.ctx.air.uniforms.density;
    await shot(f({ dt: 2 })); await shot(f({ dt: 2 }));
    const own = async (d, o = {}, name = null) => {
      dens.value = d;
      await shot(f(o));
      const on = await shot(f(o), name); const again = await shot(f(o));
      layers.setOff(['beacons']); const off = await shot(f(o)); layers.setOff([]);
      return { on, again, off, light: bright(on) - bright(off), vsOff: diff(on, off), repeat: diff(on, again) };
    };
    const thin = await own(0.0005, {}, 'beam-clear');
    const cue = await own(0.0005, { u: { haze: 1 } });
    const thick = await own(0.02, {}, 'beam-haze');
    out.haze = { thin: thin.light, thick: thick.light, cue: cue.light, repeat: thin.repeat, vsOff: thick.vsOff, level: layers.ctx.air.uniforms.level.value };
    // a still is a function of the frame alone: the air's level left stale by the update before (the beacons update ahead of the
    // air's layer) must not reach the picture, so the first draw after it equals the repeat
    {
      const lv = layers.ctx.air.uniforms.level;
      dens.value = 0.01;
      await shot(f()); await shot(f());
      lv.value = 0.2; const cold = await shot(f());
      const warm = await shot(f());
      out.cold = { diff: diff(cold, warm), lit: litCount(warm, 25), level: lv.value };
    }
    air.forceHaze('off');
  }
  // the far beams: a crystal cluster 230 units away, its crystals hidden, so only the beams and lamps are drawn against the beacons off
  ASKED.crystalform = 'cluster'; bl.force('pillars');
  {
    const far = bl.state.members.filter((q) => q.j === 0).find((q) => Math.hypot(q.x, q.z) > 150);
    const f = (o = {}) => frame({ cam: { x: far.x - 5, y: 12, z: far.z + 230, lookX: far.x, lookY: far.y + 40, lookZ: far.z, fov: 60, roll: 0, aspect: W / H, dist: 1 }, ...o });
    for (let i = 0; i < 8; i++) await shot(f({ dt: 0.05 }));
    const bodies = bl.object.children[0];
    bodies.visible = false;
    for (let i = 0; i < 3; i++) await shot(f({ dt: 0.05 }));
    const on = await shot(f()); layers.setOff(['beacons']); const off = await shot(f()); layers.setOff([]);
    bodies.visible = true;
    out.far = { dist: Math.hypot(far.x - (far.x - 5), 230), beams: diff(on, off), lit: litCount(on, 25) - litCount(off, 25) };
  }
  ASKED.crystalform = null;
  bl.force(null);
  return out;
})"""


def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def run_cases(b, limit=1200.0):
    """The page's cases, started in the page and polled (a software renderer draws a frame in seconds)."""
    b.page("(() => { window.__bDone = null; window.__bErr = null; (" + CASES + ")(" + ('true' if SHOTS else 'false') + ").then("
           "(r) => { window.__bDone = r; }, (e) => { window.__bErr = String((e && e.stack) || e); }); return 1; })()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page('window.__bErr')
        if err:
            raise RuntimeError(err)
        got = b.page('window.__bDone')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def cases(b, cell):
    got = run_cases(b)
    if SHOTS:
        stills(got['shots'], cell)
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    check(f'[{cell}] the materials compile and the scene draws', got['compiled'])
    cr = got['crystal']
    for form, i in (('cluster', 0), ('spire', 1), ('shards', 2)):
        c = cr[form]
        check(f'[{cell}] crystal form {form}: placed in that form, it draws against the beacons off, and a repeat of the still is equal',
              c['cf'] == i and c['members'] > 0 and c['vsOff'] > 0.05 and c['repeat'] == 0, c)
    p = cr['pair']
    check(f'[{cell}] the three crystal forms differ from one another', min(p.values()) > 0.05, p)
    g = got['glint']
    check(f'[{cell}] a hat event makes facets glint (the picture changes), a kick, a beat and a snare alone raise nothing, and at Still a hat does nothing',
          g['hatVsNone'] > 0.05 and g['none'] == 0 and g['hat'] == 1 and g['decayed'] < 0.01 and g['kick'] <= g['decayed'] and g['still'] == 0, g)
    ch = got['chimney']
    for form, i in (('slim', 0), ('stacked', 1), ('twisted', 2)):
        c = ch[form]
        check(f'[{cell}] chimney {form}: placed in that silhouette, it draws against the beacons off, and a repeat is equal',
              c['shape'] == i and c['members'] > 0 and c['vsOff'] > 0.05 and c['repeat'] == 0, c)
    p = ch['pair']
    check(f'[{cell}] the three chimney silhouettes differ from one another', min(p.values()) > 0.05, p)
    cl = got['climb']
    check(f'[{cell}] the chimney lamps light with the bass: the picture at a full bass is brighter than at none (the gain over the loss at least 3 to 1), a still is pure',
          cl['up'] > 3 * cl['down'] and cl['up'] > 0.05 and cl['repeat'] == 0, cl)
    fb = got['far']
    check(f'[{cell}] the beams of a crystal cluster 230 units away stand, drawn alone against the beacons off ({fb["beams"]:.2f}, at least 1.5)',
          fb["beams"] > 1.5, fb)
    hz = got['haze']
    cd = got['cold']
    check(f'[{cell}] a still with the beams on is pure: a first draw after a stale air level equals its repeat (diff {cd["diff"]}, level {cd["level"]})',
          cd['diff'] == 0 and cd['level'] > 0.5 and cd['lit'] > 0, cd)
    check(f'[{cell}] a beam shows in the world\'s air: the beacons\' own light (on minus off) is greater at the thick air than the thin, the frame\'s u.haze cue moves nothing, a still is pure',
          hz['level'] > 0.5 and hz['thick'] > hz['thin'] + 0.02 and abs(hz['cue'] - hz['thin']) < 0.01 and hz['vsOff'] > 0.05 and hz['repeat'] == 0, hz)


def stills(got, cell):
    os.makedirs(SHOTS, exist_ok=True)
    for name, url in got.items():
        with open(f'{SHOTS}/beacons-{engine}-{cell}-{name}.png', 'wb') as f:
            f.write(base64.b64decode(url.split(',')[1]))


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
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
print(f'voidgarden_beacons.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
