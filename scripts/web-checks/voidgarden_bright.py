# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""No pixel of the theme Void Garden's scene can take the picture over, and no material draws one that would (0.46.0): a phone
showed a black box and a black bar over the scene, from one pixel of the river too bright for a half float. A cell is one
engine at one tier (as voidgarden_effects.py); every cell is the software renderer. The scene is read back as floats; the
pictures are 400 x 250 readbacks (0 to 255).
  one_bad_pixel_stays_small         a square of 2 x 2 pixels drawn last into the scene at 60,000, at infinity and as a NaN: the
                                    picture away from it is the picture of a square at the chain's own limit (60,000), of no
                                    square (the NaN), or one of the two (infinity: a filter that weighs it by 0 makes a NaN of it);
                                    in a loud passage and in a calm one (the depth of field on)
  the_kept_frames_are_sound         the frame the stages keep, copied with such a square in the scene, holds no NaN and no value
                                    over the limit
  the_waters_draw_no_bright_pixel   a seed of each water (layers/water-kinds.js) down its river, and six more places of the data stream, portrait: the brightest pixel of the scene, and of
                                    the river drawn alone (the land hides what a phone still blends), is under the limit
  the_worlds_draw_no_bright_pixel   every world and every drawn land and scene (proto/places.js), portrait: the brightest pixel of
                                    the scene, and of each of its meshes alone
  no console error or warning, no CSP violation, no page error
Usage: python3 voidgarden_bright.py chromium|firefox [webgl2,webgpu]"""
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
  const { WATER, waterIndexOf } = await import(base + 'layers/water-kinds.js');
  const { WORLD_KINDS } = await import(base + 'worlds/index.js');
  const { SCENE_MAX } = await import(base + 'tsl/post.js');
  const { loadPlaces, placesReady } = await import(base + 'proto/places.js');
  // the limit of the sweeps where the build has none of its own
  const LIMIT = SCENE_MAX ?? 64;
  // what the page is at, for the log: each step with the seconds it took
  window.__steps = []; let since = performance.now();
  const step = (name) => { const now = performance.now(); window.__steps.push(`${name} ${((now - since) / 1000).toFixed(1)} s`); since = now; };
  const out = { limit: LIMIT, square: {}, kept: {}, waters: [], worlds: [] };
  let W = 400, H = 250;
  const canvas = document.createElement('canvas'); document.body.append(canvas);
  canvas.width = W; canvas.height = H;
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  out.tier = gpu.tier;
  const layers = createLayers(gpu, { seed: 7 });
  const { T, S, scene, camera } = layers.ctx;
  const post = layers.list.find((l) => l.name === 'post').post;
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1 };
  let t = 3, energy = 0.7, section = 'build', seed = 7;
  const frame = (dt = 0) => ({ t, dt, cam, u: { ...baseU, time: t, gt: t }, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed, section, events: [],
    director: { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section, sections: 0 }, live: { running: true, silent: false, features: { l: .4, r: .4, loud: .6 } } });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  // the scene as floats: the brightest value, the pixels that are no number, the pixels over the limit
  const half = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) { const s = i & 0x8000 ? -1 : 1, e = (i >> 10) & 31, m = i & 1023; half[i] = e === 31 ? (m ? NaN : s * Infinity) : e ? s * 2 ** (e - 15) * (1 + m / 1024) : s * 2 ** -14 * (m / 1024); }
  const read = async (target) => {
    const w = target.width, h = target.height;
    const a = await gpu.renderer.readRenderTargetPixelsAsync(target, 0, 0, w, h);
    const floats = a instanceof Float32Array;
    // (a row of a WebGPU copy is padded to 256 bytes)
    const row = gpu.renderer.backend.isWebGPUBackend === true ? Math.ceil(w * 8 / 256) * 32 : w;
    let max = 0, nan = 0, over = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      const v = floats ? a[(y * row + x) * 4 + c] : half[a[(y * row + x) * 4 + c]];
      if (v !== v) nan++; else { if (v > max) max = v; if (v > LIMIT) over++; }
    }
    // (an infinity has no form in the JSON the page's answer goes through)
    return { max: max === Infinity ? 'infinity' : +max.toPrecision(4), nan, over };
  };

  layers.update(frame(0.05));
  await gpu.compile(scene, camera);
  for (let i = 0; i < 3; i++) { layers.update(frame(0.05)); layers.draw(); await new Promise((r) => setTimeout(r, 60)); }

  step('the first scene');

  // the bad square: two pixels a side at 30 % and 40 % of the picture, drawn last over everything
  const value = S.uniform(0);
  const material = new T.NodeMaterial();
  material.vertexNode = S.vec4(S.positionGeometry.xy.mul(S.vec2(4 / W, 4 / H)).add(S.vec2(-0.4, 0.2)), 0.5, 1);
  material.fragmentNode = S.vec4(S.vec3(value), 1); // (the value itself: a colour node goes through a max, which can swallow a NaN)
  material.depthTest = false; material.depthWrite = false;
  const square = new T.Mesh(new T.PlaneGeometry(1, 1), material);
  square.frustumCulled = false; square.renderOrder = 1e6; square.visible = false;
  scene.add(square);
  const X = 0.3 * W, Y = 0.4 * H, NEAR = 8;
  const show = async (v) => {
    square.visible = v !== null; value.value = v ?? 0;
    for (let i = 0; i < 3; i++) { layers.update(frame()); layers.draw(); await tick(); }
    layers.update(frame()); layers.draw();
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0);
    const d = x.getImageData(0, 0, W, H).data; await tick(); return d;
  };
  // away from the square: the pixels that differ by more than 24 of 255 in a channel, and those that went darker by as much
  const apart = (a, b) => {
    let differ = 0, darker = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (Math.hypot(x + 0.5 - X, y + 0.5 - Y) < NEAR) continue;
      const i = (y * W + x) * 4; let d = 0, k = 0;
      for (let c = 0; c < 3; c++) { d = Math.max(d, Math.abs(a[i + c] - b[i + c])); k = Math.max(k, b[i + c] - a[i + c]); }
      if (d > 24) differ++; if (k > 24) darker++;
    }
    return { differ, darker };
  };
  for (const mood of ['loud', 'calm']) {
    if (mood === 'calm') { energy = 0; section = 'break'; for (let i = 0; i < 24; i++) { layers.update(frame(0.5)); } }
    const none = await show(null);
    const again = await show(null);
    const limit = await show(LIMIT);
    const got = { dof: post.strengths.dof.value, still: apart(again, none), limit: apart(limit, none) };
    for (const [name, v] of [['60000', 60000], ['infinity', Infinity], ['NaN', NaN]]) {
      const d = await show(v);
      got[name] = { scene: await read(post.sceneTargets[0].target), none: apart(d, none), limit: apart(d, limit) };
      if (mood === 'loud') { post.held.capture(); out.kept[name] = await read(post.held[0]); }
    }
    out.square[mood] = got; step(`the square, ${mood}`);
  }
  square.visible = false; scene.remove(square);

  // the sweeps, portrait
  W = 196; H = 390; canvas.width = W; canvas.height = H; gpu.size(W, H);
  Object.assign(cam, { aspect: W / H, fov: 75, lookX: 4 }); energy = 0.7; section = 'build';
  const path = (o) => { const p = []; for (let q = o; q && q.parent; q = q.parent) p.unshift(`${q.name || q.type}#${q.parent.children.indexOf(q)}`); return p.join('/'); };
  const leaves = () => { const l = []; const walk = (o, on) => { const v = on && o.visible; if (v && (o.isMesh || o.isPoints || o.isLine)) l.push(o); for (const c of o.children) walk(c, v); }; walk(scene, true); return l; };
  // each of `which` alone in the scene's own target; those over the limit
  const alone = async (which) => {
    const all = leaves(); const found = []; let max = 0;
    const { target, mask } = post.sceneTargets[0]; const was = camera.layers.mask;
    for (const o of all) o.visible = false;
    for (const o of which(all)) {
      o.visible = true; camera.layers.mask = mask;
      gpu.renderer.setRenderTarget(target); gpu.renderer.render(scene, camera); gpu.renderer.setRenderTarget(null); camera.layers.mask = was;
      o.visible = false;
      const r = await read(target);
      if (r.nan || r.over) found.push({ who: path(o), ...r }); else max = Math.max(max, r.max);
    }
    for (const o of all) o.visible = true;
    return { n: all.length, max, found };
  };
  // `z`: over the river at that depth of the flight, looking down it (none: the camera as it stands)
  const place = async (s, kind, z = null) => {
    seed = s; t = 9; layers.build(s, kind);
    if (z !== null) {
      layers.update(frame(0.05));
      const { terrain } = layers.ctx; const x = terrain.riverX(z);
      Object.assign(cam, { x, y: Math.max(terrain.height(x, z), 0) + 9, z, lookX: terrain.riverX(z - 60), lookY: 2, lookZ: z - 60 });
    }
    for (let i = 0; i < 4; i++) { t += 0.05; layers.update(frame(0.05)); layers.draw(); await tick(); }
    return read(post.sceneTargets[0].target);
  };
  const river = layers.list.find((l) => l.name === 'river');
  const ofRiver = (all) => all.filter((o) => { for (let q = o; q; q = q.parent) if (q === river.object) return true; return false; });
  const water = async (k, s, z) => {
    const whole = await place(s, 'ground', z);
    out.waters.push({ water: WATER[k].word, seed: s, z, whole, alone: await alone(ofRiver) }); step(`${WATER[k].word}, seed ${s}`);
  };
  for (let k = 0; k < WATER.length; k++) {
    let s = 1; while (waterIndexOf(s) !== k) s++;
    await water(k, s, -1300);
  }
  // the data stream covers the land that stands in the ribbon (a fork's island, a steep bank): seeds and places that have it
  const DATA = WATER.findIndex((w) => w.word === 'data');
  for (const s of [57, 166]) for (const z of [-20, -700, -1300]) if (waterIndexOf(s) === DATA) await water(DATA, s, z);
  Object.assign(cam, { x: 0, y: 7, z: -20, lookX: 4, lookY: 4, lookZ: -54 });
  await loadPlaces();
  for (const kind of [...WORLD_KINDS, ...placesReady()]) { out.worlds.push({ kind, seed: 12, whole: await place(12, kind), alone: await alone((all) => all) }); step(kind); }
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
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def load(b, url):
    """Open the page and boot the core; ask again when the page is busy and the CDP call times out (software renderer under load)."""
    for tries in range(5):
        try:
            b.goto(f'{url}?theme=paper', settle=1.0)
            b.page(BOOT)
            return
        except TimeoutError:
            print(f'info retry: loading {url} timed out (try {tries + 1} of 5)', flush=True)
            if tries == 4:
                raise
            time.sleep(20)


def poll_cases(b, limit=900.0):
    """The cases' answer; `limit` is the longest one step may take, seconds: a busy machine draws the whole list slowly."""
    b.page(f"(() => {{ window.__done = null; window.__err = null; {CASES}.then((r) => {{ window.__done = r; }}, "
           "(e) => { window.__err = String((e && e.stack) || e); }); return 1; })()")
    end = time.time() + limit
    told = 0
    while time.time() < end:
        try:
            for line in b.page(f'(window.__steps ?? []).slice({told})') or []:
                print('info', line, flush=True)
                told += 1
                end = time.time() + limit
            err = b.page('window.__err')
            if err:
                raise RuntimeError(err)
            got = b.page('window.__done')
            if got:
                return got
        except TimeoutError:
            print('info retry: asking the page for the cases timed out, asking again', flush=True)
        time.sleep(1.0)
    raise RuntimeError(f'the cases took no step in {limit:.0f} s')


def sound(r):
    return r['nan'] == 0 and r['over'] == 0


def cases(b, cell):
    got = poll_cases(b)
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    for mood, s in got['square'].items():
        print(f'info [{cell}] {mood}: depth of field {s["dof"]:.2f}, a square at the limit of {got["limit"]} changes {s["limit"]["differ"]} pixels away from it')
        check(f'[{cell}] one_bad_pixel_stays_small: {mood}, two pictures without a square are one ({s["still"]["differ"]})', s['still']['differ'] == 0, s['still'])
        check(f'[{cell}] one_bad_pixel_stays_small: {mood}, the depth of field is {"on" if mood == "calm" else "off"} ({s["dof"]:.2f})', (s['dof'] > 0.1) == (mood == 'calm'), s['dof'])
        for name in ('60000', 'infinity', 'NaN'):
            r = s[name]
            check(f'[{cell}] one_bad_pixel_stays_small: {mood}, the square of {name} is in the scene (brightest {r["scene"]["max"]}, no numbers {r["scene"]["nan"]})',
                  # (Chromium's software renderer hands an infinite value over as no number)
                  {'60000': r['scene']['over'] > 0, 'infinity': r['scene']['over'] + r['scene']['nan'] > 0, 'NaN': r['scene']['nan'] > 0}[name], r['scene'])
            # (a few pixels at the rim of a highlight lose a channel: the tone takes bright colour toward white)
            check(f'[{cell}] one_bad_pixel_stays_small: {mood}, {name} makes no hole round it ({r["none"]["darker"]} pixels darker)', r['none']['darker'] <= 10, r)
            refs = {'60000': ['limit'], 'infinity': ['limit', 'none'], 'NaN': ['none']}[name]
            words = {'limit': 'a square at the limit', 'none': 'no square'}
            best = min(refs, key=lambda k: r[k]['differ'])
            check(f'[{cell}] one_bad_pixel_stays_small: {mood}, {name} draws the picture of {words[best]} ({r[best]["differ"]} pixels differ)', r[best]['differ'] == 0, r)
    for name, r in got['kept'].items():
        check(f'[{cell}] the_kept_frames_are_sound: with {name} in the scene the kept frame is under the limit (brightest {r["max"]}, no numbers {r["nan"]})', sound(r), r)
    for w in got['waters']:
        check(f'[{cell}] the_waters_draw_no_bright_pixel: {w["water"]} (seed {w["seed"]}, {-w["z"]} units on): the scene {w["whole"]["max"]}, the river alone {w["alone"]["max"]}',
              sound(w['whole']) and w['alone']['found'] == [], [w['whole'], w['alone']['found']])
    check(f'[{cell}] the_waters_draw_no_bright_pixel: the data stream is read over {sum(w["water"] == "data" for w in got["waters"])} places',
          sum(w['water'] == 'data' for w in got['waters']) == 7, len(got['waters']))
    check(f'[{cell}] the_worlds_draw_no_bright_pixel: {len(got["worlds"])} worlds, 13 of them drawn places', len(got['worlds']) == 21, len(got['worlds']))
    for w in got['worlds']:
        check(f'[{cell}] the_worlds_draw_no_bright_pixel: {w["kind"]} (seed {w["seed"]}): the scene {w["whole"]["max"]}, the brightest of {w["alone"]["n"]} meshes alone {w["alone"]["max"]}',
              sound(w['whole']) and w['alone']['found'] == [], [w['whole'], w['alone']['found']])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        load(b, d.url)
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
print(f'voidgarden_bright.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
