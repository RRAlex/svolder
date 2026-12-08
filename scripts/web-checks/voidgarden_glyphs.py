# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's text lens in a browser (0.44.0 task 5.2): the glyphs style drawn by the post chain, in a lens of
the full-frame shape. A cell is one engine at one tier (as voidgarden_lens.py); every cell is the software renderer. The pixel
cases are mean absolute differences of two 640 x 400 readbacks (0 to 255).
  glyphs_over_and_cutout_differ_from_rest   each mode (the use's seed picks it) changes the picture, the two differ, the cut-out is darker
  glyphs_have_three_sizes                   a bright tile of the picture draws fewer letter edges a row than a dark one (big cells where it is bright)
  a_still_with_a_title_equals_one_without   a frame with no VJ draws the same pixels with a track loaded and without, twice
  live_title_letters_show                   a live frame (the VJ running) with a track differs from one without; at Motion Still it does not
  a_snare_slips_rows / a_drop_sweeps        the live frame right after a snare, and after a drop's section event, differs from the same frame without it; none at Still
  the_lens_composite_is_compiled_before_its_draw  on a page of its own (WebGPU): the composite is built from the pick on, on the lens's first shown frame, which draws the full composite; once compiled the first draw that shows it builds no node; first draw cold and warmed, ms
With WEB_CHECK_SHOTS=<dir>, stills (over, cut-out, live title, slip, sweep) are written there as glyphs-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_glyphs.py chromium|firefox [webgl2,webgpu]"""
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




CASES = """(async (withShots, mode) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  const W = 640, H = 400;
  const out = { png: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  out.tier = gpu.tier;
  layers.build(7);
  const post = layers.list.find((l) => l.name === 'post');
  const P = post.post;
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const budget = { grit: true, bloom2: true, q: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' };
  const TRACK = { headline: 'Midnight Run', artist: 'The Fixtures' };
  const frame = (o = {}) => ({ t: 3, dt: 0, cam, u: { ...baseU }, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], ...o });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const luma = (d) => { let l = 0; for (let i = 0; i < W * H * 4; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return l / (W * H); };
  const vjOf = (level = 1) => Object.assign(createV(), { level });
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 150)); }
  const SD = { over: 0.2, cut: 0.0 };
  // the lens in the full-frame shape, ramped on with live frames (dt > 0, the VJ running), then the last frame `last` drawn and read
  const shot = async ({ sd = 'over', off = false, vj = vjOf(1), track = null, last = {}, ramp = true } = {}) => {
    post.setEffectsOff(off ? ['lens'] : []);
    post.lens.reset(7); post.setLens('glyphs', 'full'); post.lens.state.sd = SD[sd];
    if (ramp) for (let i = 0; i < 3; i++) layers.update(frame({ dt: 0.2, vj, track }));
    layers.update(frame({ vj, track, ...last })); layers.draw();
    const g = grab(); await tick(); return g;
  };
  if (mode) {
    // made ahead, on a page of its own: the lens's first frames build the composite for style 3 (`glyphs`)
    const nodes = gpu.renderer._nodes;
    let made = 0;
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
    post.setEffectsOff([]); post.lens.reset(7); post.setLens('glyphs', 'full');
    const vj = vjOf(1);
    const made0 = made;
    // cold: the app's own first frames, each updated and drawn, so the measure holds the composite's graph build in the first update;
    // warmed: updates only (the update asks for the composite), then draws let it compile
    const t0 = performance.now();
    let before = made;
    for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.2, vj, track: TRACK })); if (mode === 'cold') layers.draw(); }
    const plan = [3, -1, -1];
    let drew = 0;
    if (mode === 'warmed' && gpu.tier === 'webgpu') {
      for (let i = 0; i < 900 && !P.lensReady(plan); i++) { layers.draw(); drew++; await new Promise((r) => setTimeout(r, 100)); }
      await new Promise((r) => setTimeout(r, 200));
    }
    const waitMade = made - made0;
    let t1 = t0;
    if (mode === 'warmed') { before = made; t1 = performance.now(); }
    layers.update(frame({ dt: 0.05, vj, track: TRACK })); layers.draw();
    const ms = performance.now() - t1;
    return { ms, first: made - before, waitMade, variant: P.variant, ready: P.lensReady(plan), tier: gpu.tier, drew, csp: window.__vg.csp };
  }
  const clean = await shot({ off: true });
  const over = await shot({ sd: 'over' });
  const cut = await shot({ sd: 'cut' });
  out.modes = { over: diff(clean[1], over[1]), cut: diff(clean[1], cut[1]), between: diff(over[1], cut[1]), lOver: luma(over[1]), lCut: luma(cut[1]), lClean: luma(clean[1]) };
  out.png.over = over[0].toDataURL('image/png'); out.png.cut = cut[0].toDataURL('image/png');
  // three sizes: letter edges a row in the brightest and the darkest tiles of the picture (over mode: a letter is brighter than the dimmed picture)
  { const T = 16, tx = W / T, ty = H / T;
    const tiles = [];
    for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) {
      let m = 0, ed = 0, rows = 0;
      for (let y = j * T; y < (j + 1) * T; y++) { let prev = null; for (let x = i * T; x < (i + 1) * T; x++) { const k = (y * W + x) * 4;
        const lc = 0.2126 * clean[1][k] + 0.7152 * clean[1][k + 1] + 0.0722 * clean[1][k + 2]; m += lc;
        const lo = 0.2126 * over[1][k] + 0.7152 * over[1][k + 1] + 0.0722 * over[1][k + 2];
        const ink = lo > lc * 0.75 + 40; if (prev !== null && ink !== prev) ed++; prev = ink; } rows++; }
      tiles.push({ m: m / (T * T), e: ed / rows });
    }
    tiles.sort((a, b) => a.m - b.m);
    const q = Math.floor(tiles.length / 4);
    const mean = (xs) => xs.reduce((s, t) => s + t.e, 0) / xs.length;
    out.sizes = { dark: mean(tiles.slice(0, q)), bright: mean(tiles.slice(-q)), darkM: tiles[0].m, brightM: tiles[tiles.length - 1].m }; }
  // a still (no VJ) with a track loaded equals one without, twice
  const noVj = { vj: null };
  const sa = await shot({ ...noVj, ramp: false, last: { dt: 0 } });
  const sb = await shot({ ...noVj, ramp: false, track: TRACK, last: { dt: 0 } });
  const sc = await shot({ ...noVj, ramp: false, track: TRACK, last: { dt: 0 } });
  // a VJ frame with no time passing keeps its letters (the lens is live while the VJ runs); a frame with no VJ has none
  const gl = P.uniforms.lens.glyph;
  await shot({ track: TRACK, last: { dt: 0.016 } });
  const liveN = gl.n.value;
  await shot({ track: TRACK, ramp: false, last: { dt: 0 } });
  const frozenN = gl.n.value;
  await shot({ vj: null, track: TRACK, ramp: false, last: { dt: 0 } });
  const noVjN = gl.n.value;
  out.still = { track: diff(sa[1], sb[1]), twice: diff(sb[1], sc[1]), frozenN, liveN, noVjN };
  // live: the title letters
  const noTitle = await shot({ last: { dt: 0.016 } });
  const title = await shot({ track: TRACK, last: { dt: 0.016 } });
  out.live = { d: diff(noTitle[1], title[1]) };
  out.png.title = title[0].toDataURL('image/png');
  // a snare slips rows, a drop sweeps (the frame right after the event)
  const snare = await shot({ track: TRACK, last: { dt: 0.016, events: [{ type: 'snare', amp: 1 }] } });
  const drop = await shot({ track: TRACK, last: { dt: 0.016, events: [{ type: 'section', section: 'drop' }] } });
  out.slip = { d: diff(title[1], snare[1]) };
  out.sweep = { d: diff(title[1], drop[1]) };
  out.png.slip = snare[0].toDataURL('image/png'); out.png.sweep = drop[0].toDataURL('image/png');
  // after a live drop's scroll, a still leaves the lens uniforms at a fresh feed's zeros (other layers' own event accents move pixels, so the uniforms are the proof)
  const after = await shot({ vj: null, ramp: false, last: { dt: 0 } });
  out.afterDrop = { n: gl.n.value, slip: gl.slip.value, sweep: gl.sweep.value, slipSeed: gl.slipSeed.value, sweepPh: gl.sweepPh.value };
  // the letters stand upright: a title of T's adds bars (a bright horizontal run) with the stem below them, never above; the picture
  // without the title is counted the same way and taken off, so the code symbols around it cancel
  { const TT = { headline: 'TTTTTTTTTTTTTTTT', artist: '' };
    const lt = await shot({ sd: 'over', track: TT, last: { dt: 0.016 } });
    const base0 = await shot({ sd: 'over', track: null, last: { dt: 0.016 } });
    out.png.tees = lt[0].toDataURL('image/png');
    const TH = 90;
    const bars = (px) => { let up = 0, down = 0;
      const on = (x, y) => (0.2126 * px[(y * W + x) * 4] + 0.7152 * px[(y * W + x) * 4 + 1] + 0.0722 * px[(y * W + x) * 4 + 2]) > TH;
      for (let y = 3; y < H - 3; y++) { let x = 0;
        while (x < W) { if (!on(x, y)) { x++; continue; } let e = x; while (e < W && on(e, y)) e++;
          if (e - x >= 3) { const c = (x + e) >> 1; let a = 0, d = 0;
            for (let k = 1; k <= 3; k++) { if (on(c, y - k)) a++; if (on(c, y + k)) d++; }
            if (a === 0 && d >= 2) up++; else if (d === 0 && a >= 2) down++; }
          x = e; } }
      return { up, down }; };
    const t = bars(lt[1]), z = bars(base0[1]);
    out.upright = { up: t.up - z.up, down: t.down - z.down, withTitle: t, without: z }; }
  // Motion Still (the VJ at level 0): no text, no slip, no sweep, whatever arrives (the lens's own uniforms: the events move other layers too)
  await shot({ vj: vjOf(0), track: TRACK, last: { dt: 0.016, events: [{ type: 'snare' }, { type: 'section', section: 'drop' }] } });
  out.motion = { n: gl.n.value, slip: gl.slip.value, sweep: gl.sweep.value };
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
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'glyphs')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    m = got['modes']
    print(f'info [{cell}] modes {m}')
    check(f'[{cell}] glyphs_over_and_cutout_differ_from_rest: over {m["over"]:.1f}, cut-out {m["cut"]:.1f}, between {m["between"]:.1f}',
          m['over'] > 3 and m['cut'] > 3 and m['between'] > 5, m)
    check(f'[{cell}] glyphs_over_and_cutout_differ_from_rest: the cut-out is darker than the text over the picture ({m["lCut"]:.1f} against {m["lOver"]:.1f}; picture {m["lClean"]:.1f})',
          m['lCut'] < m['lOver'] - 3, m)
    s = got['sizes']
    print(f'info [{cell}] letter edges a row: dark tiles {s["dark"]:.2f} (light {s["darkM"]:.0f}), bright tiles {s["bright"]:.2f} (light {s["brightM"]:.0f})')
    check(f'[{cell}] glyphs_have_three_sizes: bright tiles {s["bright"]:.2f} edges a row, dark tiles {s["dark"]:.2f}',
          s['dark'] > 0.5 and s['bright'] < 0.85 * s['dark'], s)
    st = got['still']
    check(f'[{cell}] a_still_with_a_title_equals_one_without: with no VJ {st["track"]:.4f} apart, twice {st["twice"]:.4f}, a frame with no VJ has {st["noVjN"]} letters, a live one {st["liveN"]}, a live one in a moment that stops time {st["frozenN"]}',
          st['track'] < 0.01 and st['twice'] < 0.01 and st['noVjN'] == 0 and st['liveN'] > 0 and st['frozenN'] == st['liveN'], st)
    ad = got['afterDrop']
    check(f'[{cell}] a still after a live drop leaves the lens with no live state (n, slip, sweep, slipSeed, sweepPh all 0: {ad})', all(ad[k] == 0 for k in ('n', 'slip', 'sweep', 'slipSeed', 'sweepPh')), ad)
    up = got['upright']
    check(f'[{cell}] glyphs_are_upright: a title of T\'s adds {up["up"]} bars with the stem below and {up["down"]} with the stem above', up['up'] >= 20 and up['up'] > up['down'] * 1.5, up)
    check(f'[{cell}] live_title_letters_show: the live frame with a track differs by {got["live"]["d"]:.2f}', got['live']['d'] > 0.4, got['live'])
    check(f'[{cell}] a_snare_slips_rows: the frame after a snare differs by {got["slip"]["d"]:.2f}', got['slip']['d'] > 0.4, got['slip'])
    check(f'[{cell}] a_drop_sweeps: the frame after a drop differs by {got["sweep"]["d"]:.2f}', got['sweep']['d'] > 1.5, got['sweep'])
    check(f'[{cell}] at Motion Still no title, slip or sweep: letters {got["motion"]["n"]}, slip {got["motion"]["slip"]}, sweep {got["motion"]["sweep"]}',
          got['motion'] == {'n': 0, 'slip': 0, 'sweep': 0}, got['motion'])
    if SHOTS:
        for name, png in got['png'].items():
            save(f'glyphs-{engine}-{cell}-{name}', png)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'warmed': []}
        first = {'cold': [], 'warmed': []}
        variant = {'cold': [], 'warmed': []}
        waited = []
        # Chromium's SwiftShader WebGPU can stall a third page load in one browser past the 60 s command limit: each page gets its own browser there
        def fresh(old):
            if engine == 'chromium' and cell == 'webgpu':
                old.close()
                return make(cell)
            return old
        for n, mode in enumerate(('cold', 'warmed', 'cold', 'warmed')):
            if n:
                b = fresh(b)
            print(f'info [{cell}] first lens draw, {mode} page at {time.time() - t0:.0f} s', flush=True)
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            poll_cases(b, BOOT, 'boot', 400.0)
            r = poll_cases(b, CASES + f"(false, '{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            first[mode].append(r['first'])
            variant[mode].append(r['variant'])
            if mode == 'warmed':
                waited.append(r['waitMade'])
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first lens draw, ms: cold {[round(x) for x in ms["cold"]]}, warmed {[round(x) for x in ms["warmed"]]}; '
              f'node builds in it: cold {first["cold"]}, warmed {first["warmed"]}; variant: cold {variant["cold"]}, warmed {variant["warmed"]}; nodes built between the pick and the compile {waited}')
        if cell == 'webgpu':
            check(f'[{cell}] the_lens_composite_is_compiled_before_its_draw: the build counter sees the composite built between the pick and its compile (nodes built {waited})',
                  min(waited) > 0, waited)
            check(f'[{cell}] the_lens_composite_is_compiled_before_its_draw: once the composite is compiled (from the pick on) its first draw builds no node; the first shown frame draws the full composite (warmed {first["warmed"]}, cold {first["cold"]})',
                  max(first['warmed']) == 0 and set(variant['cold']) == {'full'} and set(variant['warmed']) == {'lens'}, [first, variant])
            check(f'[{cell}] the_lens_composite_is_compiled_before_its_draw: the first draw of the compiled composite is faster than the cold one (best {min(ms["warmed"]):.0f} against {min(ms["cold"]):.0f} ms)',
                  min(ms['warmed']) < min(ms['cold']), ms)
        else:
            check(f'[{cell}] the_lens_composite_is_compiled_before_its_draw: the full composite draws it on WebGL2 and builds no node on the first draw (warmed {first["warmed"]})',
                  max(first['warmed']) == 0 and set(variant['warmed']) == {'full'}, [first, variant])
        b = fresh(b)
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        poll_cases(b, BOOT, 'boot', 400.0)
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
print(f'voidgarden_glyphs.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
