# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's four veils beyond the grain in a browser: leaks, scanlines, dirt and corners, each a
pass of its own drawn over the post chain's picture. A cell is one engine at one tier (as voidgarden_effects.py); every cell is the
software renderer. The pixel cases are mean absolute differences of two 640 x 400 readbacks (0 to 255).
  veil_<name>_differs_from_rest     `veil:<name>` over the ground and the grid differs from `veil:none` (each its own number) and shows at Motion Still
  veil_<name>_is_soft               the veil changes the picture by less than a hard cut of it would (a cap on the difference)
  a_still_is_deterministic          a still of a seed with each veil, twice (no hit, then a snare in its frames), draws the same pixels
  the_pass_exists_only_while_shown  the layer has a pass with a veil and none with `veil:none`
  the_next_veil_is_made_ahead       for each veil, on a page of its own: the section change takes the veil made ahead, its first draw
                                    and the first frame it shows build no node of the veil's own, where a veil with nothing ahead builds at the swap
Every frame carries a snare hit: the scanlines veil is drawn only with the snare (vj/cadence.js), so a frame without one shows none.
With WEB_CHECK_SHOTS=<dir>, a still per veil is written there as veil-<engine>-<cell>-<name>-<world>.png.
Usage: python3 voidgarden_veils.py chromium|firefox [webgl2,webgpu]"""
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


CASES = """(async (withShots, mode, target) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  const { pickVeil } = await import(base + 'layers/veil-kinds.js');
  const { BODIES, createVeilMaterial } = await import(base + 'tsl/veil.js');
  const W = 640, H = 400;
  const NAMES = ['leaks', 'scanlines', 'dirt', 'corners'];
  const out = { stats: {}, still: {}, pass: {}, motion: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  out.tier = gpu.tier;
  const veil = layers.list.find((l) => l.name === 'veil');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = (sections = 0) => ({ groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections });
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director: director(o.sections ?? 0), section: 'build', events: [{ type: 'snare', amp: 1 }], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  // each draw of a wait is finished before the next: a slow machine would queue them, and the compile waited for would come behind them
  const finished = async () => { if (gpu.tier === 'webgpu') await gpu.renderer.backend.device.queue.onSubmittedWorkDone(); };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const luma = (d) => { let l = 0; for (let i = 0; i < W * H * 4; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return l / (W * H); };
  // one picture of the world `kind` of `seed` as a still: the veil forced (a name, 'none' or null), a few frames, then drawn twice and read
  // `still` builds the seed as a still (no kind); otherwise the world `kind` of the seed is built, as the app does
  const shot = async (word, { kind = 'ground', seed = 7, f = frame, still = false } = {}) => {
    veil.force(word);
    layers.update(f({ dt: 0 }));
    const drawn = veil.state.warmed;
    if (still) layers.build(seed); else layers.build(seed, kind);
    for (let i = 0; i < 3; i++) layers.update(f({ dt: 0 }));
    // a live frame shows a new veil once it is compiled in the background and drawn at no strength
    for (let i = 0; i < 1200 && veil.built && veil.state.warmed === drawn; i++) { layers.draw(); await finished(); await new Promise((r) => setTimeout(r, 50)); }
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  // made ahead, timed on a page of its own for each mode (programs are cached by shader code, so a veil drawn before would make the next one cheap): a
  // section that shows none, then the next section's veil `target`. `warmed`: the first section is lived through (the layer makes the veil ahead at a half bar two bars in and the
  // render draws it once at no strength); `cold`: the track starts at the veil's section (nothing ahead)
  if (mode) {
    let at = null;
    for (let s = 1; s < 800 && !at; s += 0.37) for (let k = 1; k < 30 && !at; k++) if (pickVeil(s, k, BODIES) === null && pickVeil(s, k + 1, BODIES) === target) at = { s, k };
    veil.force(mode === 'bare' ? 'none' : null);
    layers.build(at.s, 'ground');
    if (mode === 'warmed' || mode === 'bare') {
      // two bars in (4 s at 120 a minute), then a half bar (beat 6): the layer makes the veil ahead, the render draws it once at no strength
      for (let i = 0; i < 9; i++) { layers.update(frame({ dt: 0.5, sections: at.k })); layers.draw(); }
      layers.update(frame({ dt: 0.05, sections: at.k, events: [{ type: 'beat', beat: 6 }] })); layers.draw(); layers.draw();
      for (let i = 0; i < 1200 && mode === 'warmed' && veil.state.warmed === 0; i++) { await new Promise((r) => setTimeout(r, 50)); layers.draw(); await finished(); }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (mode === 'cold') { layers.update(frame({ dt: 0.05, sections: at.k })); layers.draw(); }
    const nodes = gpu.renderer._nodes;
    let made = 0;
    let vmade = 0;
    const was = nodes._createNodeBuilderState.bind(nodes);
    // every build counts; the veil's own (a blended material with no depth test) is counted beside it
    nodes._createNodeBuilderState = (...a) => {
      const m = a[0]?.material;
      made++;
      if (m && m.transparent && m.depthTest === false) vmade++;
      return was(...a);
    };
    // the swap: the section change, then the first draw alone
    layers.update(frame({ dt: 0.05, sections: at.k + 1 }));
    const t0 = performance.now();
    layers.draw();
    const ms = performance.now() - t0;
    const first = made;
    const vfirst = vmade;
    // and 12 frames more (the same window in every mode): the first that shows the veil
    let shownAt = -1;
    for (let i = 0; i < 12; i++) {
      layers.update(frame({ dt: 0.05, sections: at.k + 1 }));
      layers.draw();
      if (shownAt < 0 && veil.state.drawAmount > 0) shownAt = i;
    }
    // a veil nothing was made ahead for shows once its compile is over
    let later = false;
    const inFrames = made;
    for (let i = 0; i < 1200 && mode === 'cold' && !later; i++) {
      await new Promise((r) => setTimeout(r, 50));
      layers.update(frame({ dt: 0.05, sections: at.k + 1 }));
      layers.draw();
      await finished();
      later = veil.state.drawAmount > 0;
    }
    return { ms, first, made: inFrames, vfirst, vmade, shownAt, later, name: veil.state.name, csp: window.__vg.csp };
  }
  const rest = {};
  const kept = { ground: {}, grid: {} };
  for (const kind of ['ground', 'grid']) {
    rest[kind] = await shot('none', { kind });
    out.stats[kind] = { rest: luma(rest[kind][1]), veils: {} };
    kept[kind].rest = rest[kind][1];
    for (const name of NAMES) {
      const g = await shot(name, { kind });
      kept[kind][name] = g[1];
      out.stats[kind].veils[name] = { luma: luma(g[1]), d: diff(rest[kind][1], g[1]), built: veil.built };
      if (withShots) out.stats[kind].veils[name].png = g[0].toDataURL('image/png');
    }
    if (withShots) out.stats[kind].png = rest[kind][0].toDataURL('image/png');
  }
  // the grid shot is a picture of the grid: it differs from the ground shot of the same veil (and of rest)
  out.kinds = { rest: diff(kept.ground.rest, kept.grid.rest) };
  for (const name of NAMES) out.kinds[name] = diff(kept.ground[name], kept.grid[name]);
  // the pass exists only while a veil shows
  for (const name of NAMES) {
    veil.force('none'); layers.build(7); const none = veil.built;
    veil.force(name); layers.build(7); const on = veil.built;
    veil.force('none'); layers.build(7);
    out.pass[name] = { none, on, noneAgain: veil.built };
  }
  // Motion Still (the VJ at level 0): the veil is scene content and still shows
  { const still = Object.assign(createV(), { level: 0 });
    const f = (o = {}) => frame({ ...o, vj: still });
    const a = await shot('none', { f });
    out.motion = {};
    for (const name of NAMES) out.motion[name] = diff(a[1], (await shot(name, { f }))[1]); }
  // a still is deterministic: the same seed, the veil built as a still, the same pixels twice (no hit in its frames, then a snare)
  for (const name of NAMES) for (const [label, events] of [['neutral', []], ['snare', [{ type: 'snare', amp: 1 }]]]) {
    // a still has no VJ (no accent fires on it, a hit changes nothing): the scanlines are whole, not a burst; a snare in its frames draws the same pixels twice
    const f = (o = {}) => frame({ ...o, vj: undefined, events });
    const a = await shot(name, { seed: 5, f, still: true });
    await shot('none', { seed: 9, still: true });
    const b = await shot(name, { seed: 5, f, still: true });
    out.still[name + ' ' + label] = diff(a[1], b[1]);
  }
  // up and down: each veil that depends on a place is drawn alone over black, on a drive set by hand, and read by rows
  const { T, S } = layers.ctx;
  const over = (name, { bloom = null, time = 0, res = null } = {}) => {
    const { renderer } = gpu;
    const pass = createVeilMaterial({ T, S, u: layers.ctx.u, bloom }, name);
    const size = new T.Vector2();
    renderer.getDrawingBufferSize(size);
    pass.uniforms.res.value.copy(size);
    if (res) pass.uniforms.res.value.set(res[0], res[1]);
    pass.uniforms.amount.value = 1;
    pass.uniforms.seed.value = 0;
    layers.ctx.u.time.value = time;
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    const was = { autoClear: renderer.autoClear, toneMapping: renderer.toneMapping, outputColorSpace: renderer.outputColorSpace };
    renderer.autoClear = false;
    renderer.toneMapping = T.NoToneMapping;
    renderer.outputColorSpace = T.ColorManagement.workingColorSpace;
    new T.QuadMesh(pass.material).render(renderer);
    Object.assign(renderer, was);
    const g = grab();
    pass.material.dispose();
    return g[1];
  };
  const rows = (d, y0, y1) => { let s = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) s += d[(y * W + x) * 4] + d[(y * W + x) * 4 + 1] + d[(y * W + x) * 4 + 2]; return s / ((y1 - y0) * W * 3); };
  const edge = Math.round(H * 0.05);
  const lk = over('leaks');
  out.orient = { leaks: { top: rows(lk, 0, edge), bottom: rows(lk, H - edge, H) } };
  // a portrait phone (390 x 844): the left glow's reach into the width, read at the middle of the picture (its alpha, at most the
  // brightest channel over 255), and the landscape glow at the left edge where it sits (the same size drawn as before)
  const px = (d, x, y) => Math.max(d[(y * W + x) * 4], d[(y * W + x) * 4 + 1], d[(y * W + x) * 4 + 2]) / 255;
  const phone = over('leaks', { res: [390, 844] });
  out.orient.phone = { mid: px(phone, W / 2, H / 2), land: px(lk, 4, H / 2) };
  // dirt's bloom: a target that is white in the top half of the picture only (a real render target, drawn y up in clip space)
  const bloomRt = new T.RenderTarget(64, 64);
  { const sc = new T.Scene(); const quad = new T.Mesh(new T.PlaneGeometry(2, 1), new T.MeshBasicMaterial({ color: 0xffffff }));
    quad.position.y = 0.5; sc.add(quad);
    const oc = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10); oc.position.z = 2;
    const { renderer } = gpu;
    renderer.setRenderTarget(bloomRt); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(sc, oc); renderer.setRenderTarget(null); }
  const lit = over('dirt', { bloom: bloomRt.texture });
  const cut = over('dirt', { bloom: null });
  out.orient.dirt = { top: rows(lit, 0, H / 2), bottom: rows(lit, H / 2, H), cutTop: rows(cut, 0, H / 2), cutBottom: rows(cut, H / 2, H) };
  // scanlines' band: the row of the brightest mean at two times (the band runs down the picture)
  const bandRow = (time) => { const d = over('scanlines', { time }); let best = 0, at = 0; for (let y = 0; y < H; y += 4) { const m = rows(d, y, y + 4); if (m > best) { best = m; at = y + 2; } } return at; };
  out.orient.band = [bandRow(8), bandRow(16)];
  // the second seed, for looking: the same veils over a scene with no atmosphere (withShots)
  if (withShots) {
    layers.list.find((l) => l.name === 'atmosphere')?.force('none');
    out.more = {};
    for (const name of ['none', ...NAMES]) { const g = await shot(name, { seed: 3 }); out.more[name] = g[0].toDataURL('image/png'); }
  }
  // a portrait phone (390 x 844), for looking: the leaks over the scene at that size
  if (withShots) {
    const pw = 390, ph = 844;
    canvas.width = pw; canvas.height = ph; gpu.size(pw, ph);
    layers.ctx.camera.aspect = pw / ph; layers.ctx.camera.updateProjectionMatrix();
    veil.force('leaks');
    layers.update(frame({ dt: 0, cam: { ...cam, aspect: pw / ph } })); layers.build(7, 'ground');
    for (let i = 0; i < 3; i++) layers.update(frame({ dt: 0, cam: { ...cam, aspect: pw / ph } }));
    layers.draw(); layers.draw();
    out.portrait = canvas.toDataURL('image/png');
  }
  out.csp = window.__vg.csp;
  return out;
})"""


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


def poll_cases(b, js, tag, limit=1500.0):
    b.page(f"(() => {{ window.__{tag}Done = null; window.__{tag}Err = null; ({js}).then((r) => {{ window.__{tag}Done = r; }}, "
           f"(e) => {{ window.__{tag}Err = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + limit
    while time.time() < end:
        try:  # a page busy in one long draw (software renderer under load) can leave the CDP call waiting: ask again
            err = b.page(f'window.__{tag}Err')
            if err:
                raise RuntimeError(err)
            got = b.page(f'window.__{tag}Done')
            if got:
                return got
        except TimeoutError:
            print(f'info retry: asking the page for {tag} timed out, asking again', flush=True)
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def save(name, data_url):
    os.makedirs(SHOTS, exist_ok=True)
    with open(f'{SHOTS}/{name}.png', 'wb') as f:
        f.write(base64.b64decode(data_url.split(',')[1]))
    print('still', f'{SHOTS}/{name}.png')


NAMES = ('leaks', 'scanlines', 'dirt', 'corners')
# the least a veil changes the picture (a mean absolute difference of 0 to 255) and the most (soft: never a cut over it)
LEAST = {'leaks': 1.5, 'scanlines': 1.5, 'dirt': 0.15, 'corners': 1.5}
MOST = 60.0


def cases(b, cell):
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'veil')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    for kind, s in got['stats'].items():
        for name, v in s['veils'].items():
            print(f'info [{cell}] {kind}: {name} rest luma {s["rest"]:.2f}, luma {v["luma"]:.2f}, diff {v["d"]:.2f}')
            check(f'[{cell}] veil_{name}_differs_from_rest: over the {kind} it differs ({v["d"]:.2f})', v['d'] > LEAST[name], v)
            check(f'[{cell}] veil_{name}_is_soft: over the {kind} it changes the picture by {v["d"]:.2f}, under {MOST:.0f}', v['d'] < MOST, v)
            if SHOTS and 'png' in v:
                save(f'veil-{engine}-{cell}-{name}-{kind}', v['png'])
        if SHOTS and 'png' in s:
            save(f'veil-{engine}-{cell}-rest-{kind}', s['png'])
    if 'portrait' in got:
        save(f'veil-{engine}-{cell}-leaks-portrait', got['portrait'])
    for name, png in got.get('more', {}).items():
        save(f'veil-{engine}-{cell}-{name}-seed3', png)
    for name, d in got['kinds'].items():
        check(f'[{cell}] the_grid_is_drawn: the grid shot of {name} differs from the ground shot ({d:.2f})', d > 0.5, got['kinds'])
    o = got['orient']
    check(f'[{cell}] veil_leaks_up_and_down: over black the top rows ({o["leaks"]["top"]:.1f}) are brighter than the bottom rows ({o["leaks"]["bottom"]:.1f})',
          o['leaks']['top'] > 1.5 * o['leaks']['bottom'] and o['leaks']['top'] > 2, o['leaks'])
    ph = o['phone']
    check(f'[{cell}] veil_leaks_portrait: on a 390 x 844 screen the glow is under 0.08 at mid-width ({ph["mid"]:.3f}) and still strong at the edge on a landscape one ({ph["land"]:.2f})',
          ph['mid'] < 0.08 and ph['land'] > 0.25, ph)
    dd = o['dirt']
    check(f'[{cell}] veil_dirt_up_and_down: a bloom white in the top half lights the top half ({dd["top"]:.2f}) and not the bottom ({dd["bottom"]:.2f})',
          dd['top'] > 3 * dd['bottom'] and dd['bottom'] >= 0, dd)
    check(f'[{cell}] veil_dirt_up_and_down: with the bloom cut the dirt is faint and has no side (top {dd["cutTop"]:.2f}, bottom {dd["cutBottom"]:.2f}, '
          f'against {dd["top"]:.2f} lit)',
          dd['cutTop'] < 2.5 * dd['cutBottom'] and dd['cutBottom'] < 2.5 * dd['cutTop'] and dd['top'] > 5 * dd['cutTop'], dd)
    y1, y2 = o['band']
    check(f'[{cell}] veil_scanlines_up_and_down: the band is at row {y1} then {y2} (expected about 112 then 305 of 400, moving down)',
          abs(y1 - 112) < 35 and abs(y2 - 305) < 35 and y2 > y1, o['band'])
    for name, d in got['motion'].items():
        check(f'[{cell}] veil_{name}_differs_from_rest: at Motion Still it still shows ({d:.2f})', d > LEAST[name], got['motion'])
    for name, d in got['still'].items():
        check(f'[{cell}] a_still_is_deterministic: {name}, twice differs by {d:.4f}', d < 0.01, d)
    for name, p in got['pass'].items():
        check(f'[{cell}] the_pass_exists_only_while_shown: {name} with it {p["on"]}, with none {p["none"]} and {p["noneAgain"]}',
              p['on'] is True and p['none'] is False and p['noneAgain'] is False, p)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        for name in NAMES:
            ms = {'cold': [], 'warmed': [], 'bare': []}
            first = {'cold': [], 'warmed': [], 'bare': []}
            made = {'cold': [], 'warmed': [], 'bare': []}
            vmade = {'cold': [], 'warmed': [], 'bare': []}
            for mode in ('cold', 'warmed', 'bare', 'cold', 'warmed'):
                load(b, d.url)
                r = poll_cases(b, CASES + f"(false, '{mode}', '{name}')", 'ahead' + mode)
                ms[mode].append(r['ms'])
                first[mode].append(r['first'])
                made[mode].append(r['made'])
                vmade[mode].append(r['vmade'])
                shows = r['name'] is None and r['shownAt'] < 0 if mode == 'bare' else r['name'] == name and (r['shownAt'] < 0 and r['later'] if mode == 'cold' else r['shownAt'] >= 0)
                check(f'[{cell}] the_next_veil_is_made_ahead: the {mode} swap {"shows none" if mode == "bare" else "shows " + name}', shows, r)
                found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
            print(f'info [{cell}] {name}: first draw after the swap, ms: cold {[round(x) for x in ms["cold"]]}, warmed {[round(x) for x in ms["warmed"]]}, '
                  f'bare {[round(x) for x in ms["bare"]]}; all node builds in it: cold {first["cold"]}, warmed {first["warmed"]}, bare {first["bare"]}; '
                  f'in the 12 frames after: cold {made["cold"]}, warmed {made["warmed"]}, bare {made["bare"]}; the veil\'s own builds there: {vmade}')
            check(f'[{cell}] the_next_veil_is_made_ahead: {name}: the swap draw builds no more with the veil made ahead than with none '
                  f'(warmed {first["warmed"]} <= bare {first["bare"]}) nor does one that was not (cold {first["cold"]})',
                  max(first['warmed'] + first['cold']) <= min(first['bare']), [first, made])
            check(f'[{cell}] the_next_veil_is_made_ahead: {name}: the 12 frames after the swap build no more than with none '
                  f'(warmed {made["warmed"]}, cold {made["cold"]} <= bare {made["bare"]})', max(made['warmed'] + made['cold']) <= min(made['bare']), made)
        load(b, d.url)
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
print(f'voidgarden_veils.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
