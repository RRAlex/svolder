# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's text lenses in a browser (0.44.0 task 5.2, reworked in 0.46.0 task 3.2): the type style (the track's words
set large) and the ascii style (the scene as characters) drawn by the post chain, in a lens of the full-frame shape. A cell is one
engine at one tier (as voidgarden_lens.py); every cell is the software renderer. The pixel cases are mean absolute differences of
two 640 x 400 readbacks (0 to 255).
  type_and_ascii_differ_from_rest           each style changes the picture, and the two differ
  ascii_is_not_green_on_black, ascii_moves  the ascii picture's green share is no more than the red and blue mean's, and it differs from itself a second later
  a_still_with_a_title_equals_one_without   a frame with no VJ draws the same pixels with a track loaded and without, twice, and draws the fixture title
  live_title_letters_show                   a live frame (the VJ running) with a track differs from one without; at Motion Still it carries the fixture
  a_snare_cuts / a_drop_turns               the live frame right after a snare, and after a drop's section event, differs from the same frame without it; none at Still
  the_lens_composite_is_compiled_before_its_draw  on a page of its own (WebGPU): the composite is built from the pick on, on the lens's first shown frame, which draws the full composite; once compiled the first draw that shows it builds no node; first draw cold and warmed, ms
With WEB_CHECK_SHOTS=<dir>, stills (type, ascii, live title, cut, turn) are written there as glyphs-<engine>-<cell>-<name>.png.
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
  const TRACK = { headline: 'Aurora Borealis', artist: 'Kora' };
  const frame = (o = {}) => ({ t: 3, dt: 0, cam, u: { ...baseU }, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], ...o });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const luma = (d) => { let l = 0; for (let i = 0; i < W * H * 4; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return l / (W * H); };
  const vjOf = (level = 1) => Object.assign(createV(), { level });
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 150)); }
  // the lens in the full-frame shape, ramped on with live frames (dt > 0, the VJ running), then the last frame `last` drawn and read
  const shot = async ({ style = 'type', off = false, vj = vjOf(1), track = null, last = {}, ramp = true } = {}) => {
    post.setEffectsOff(off ? ['lens'] : []);
    post.lens.reset(7); post.setLens(style, 'full');
    if (ramp) for (let i = 0; i < 3; i++) layers.update(frame({ dt: 0.2, vj, track }));
    layers.update(frame({ vj, track, ...last })); layers.draw();
    const g = grab(); await tick(); return g;
  };
  if (mode) {
    // made ahead, on a page of its own: the lens's first frames build the composite for style 3 (`type`)
    const nodes = gpu.renderer._nodes;
    let made = 0;
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
    post.setEffectsOff([]); post.lens.reset(7); post.setLens('type', 'full');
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
      // each draw of the wait is finished before the next: a slow machine would queue them, and the draw measured would wait behind them
      const finished = () => gpu.renderer.backend.device.queue.onSubmittedWorkDone();
      for (let i = 0; i < 900 && !P.lensReady(plan); i++) { layers.draw(); drew++; await finished(); await new Promise((r) => setTimeout(r, 100)); }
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
  const typed = await shot({ style: 'type' });
  const ascii = await shot({ style: 'ascii' });
  const ascii2 = await shot({ style: 'ascii', last: { t: 4.2, u: { ...baseU, time: 4.2, gt: 4.2 } } });
  const ch = (d) => { let r = 0, g = 0, bl = 0; for (let i = 0; i < W * H * 4; i += 4) { r += d[i]; g += d[i + 1]; bl += d[i + 2]; } return [r / (W * H), g / (W * H), bl / (W * H)]; };
  out.modes = { type: diff(clean[1], typed[1]), ascii: diff(clean[1], ascii[1]), between: diff(typed[1], ascii[1]), moves: diff(ascii[1], ascii2[1]), rgb: ch(ascii[1]), lType: luma(typed[1]), lClean: luma(clean[1]) };
  out.png.type = typed[0].toDataURL('image/png'); out.png.ascii = ascii[0].toDataURL('image/png');
  // a still (no VJ) with a track loaded equals one without, twice
  const noVj = { vj: null };
  const sa = await shot({ ...noVj, ramp: false, last: { dt: 0 } });
  const sb = await shot({ ...noVj, ramp: false, track: TRACK, last: { dt: 0 } });
  const sc = await shot({ ...noVj, ramp: false, track: TRACK, last: { dt: 0 } });
  const stillOff = await shot({ ...noVj, off: true, ramp: false, last: { dt: 0 } });
  // a VJ frame with no time passing keeps its letters (the lens is live while the VJ runs); a frame with no VJ has none
  const gl = P.uniforms.lens.glyph;
  await shot({ track: TRACK, last: { dt: 0.016 } });
  const liveN = gl.n.value;
  await shot({ track: TRACK, ramp: false, last: { dt: 0 } });
  const frozenN = gl.n.value;
  await shot({ vj: null, track: TRACK, ramp: false, last: { dt: 0 } });
  const noVjN = gl.n.value;
  out.still = { track: diff(sa[1], sb[1]), fixture: diff(sa[1], stillOff[1]), twice: diff(sb[1], sc[1]), frozenN, liveN, noVjN };
  // live: the title letters
  const noTitle = await shot({ last: { dt: 0.016 } });
  const title = await shot({ track: TRACK, last: { dt: 0.016 } });
  out.live = { d: diff(noTitle[1], title[1]) };
  out.png.title = title[0].toDataURL('image/png');
  // a snare cuts to the next words, a drop turns the layout (the frame right after the event)
  const snare = await shot({ track: TRACK, last: { dt: 0.016, events: [{ type: 'snare', amp: 1 }] } });
  const drop = await shot({ track: TRACK, last: { dt: 0.016, events: [{ type: 'section', section: 'drop' }] } });
  out.slip = { d: diff(title[1], snare[1]) };
  out.sweep = { d: diff(title[1], drop[1]) };
  out.png.cut = snare[0].toDataURL('image/png'); out.png.turn = drop[0].toDataURL('image/png');
  // after a live drop's scroll, a still leaves the lens uniforms at a fresh feed's zeros (other layers' own event accents move pixels, so the uniforms are the proof)
  const after = await shot({ vj: null, ramp: false, last: { dt: 0 } });
  out.afterDrop = { n: gl.n.value, kick: gl.kick.value, cut: gl.cut.value, cutSeed: gl.cutSeed.value, fixtureN: noVjN };
  // Motion Still (the VJ at level 0): the fixture title, no kick or cut, whatever arrives (the lens's own uniforms: the events move other layers too)
  await shot({ vj: vjOf(0), track: TRACK, last: { dt: 0.016, events: [{ type: 'snare' }, { type: 'section', section: 'drop' }] } });
  out.motion = { n: gl.n.value, kick: gl.kick.value, cut: gl.cut.value, fixtureN: noVjN };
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
    check(f'[{cell}] type_and_ascii_differ_from_rest: type {m["type"]:.1f}, ascii {m["ascii"]:.1f}, between {m["between"]:.1f}',
          m['type'] > 3 and m['ascii'] > 3 and m['between'] > 5, m)
    r, g, bl = m['rgb']
    check(f'[{cell}] ascii_is_not_green_on_black: mean r {r:.1f}, g {g:.1f}, b {bl:.1f}', g <= max(r, bl) + 2, m['rgb'])
    check(f'[{cell}] ascii_moves: the same lens a second later differs by {m["moves"]:.2f}', m['moves'] > 0.3, m)
    st = got['still']
    check(f'[{cell}] a_still_with_a_title_equals_one_without: with no VJ {st["track"]:.4f} apart, twice {st["twice"]:.4f}, a frame with no VJ has {st["noVjN"]} letters (the fixture), a live one {st["liveN"]}, a live one in a moment that stops time {st["frozenN"]}',
          st['track'] < 0.01 and st['twice'] < 0.01 and st['noVjN'] == 11 and st['liveN'] > 0 and st['frozenN'] == st['liveN'], st)
    check(f'[{cell}] the_still_draws_the_fixture: the no-VJ still differs from the lens-off still by {st["fixture"]:.2f} (the fixture letters, in pixels)', st['fixture'] > 3, st)
    ad = got['afterDrop']
    check(f'[{cell}] a still after a live drop leaves the lens with the fixture and no kick or cut ({ad})', ad['n'] == ad['fixtureN'] and ad['kick'] == 0 and ad['cut'] == 0 and ad['cutSeed'] == 0, ad)
    check(f'[{cell}] live_title_letters_show: the live frame with a track differs by {got["live"]["d"]:.2f}', got['live']['d'] > 0.4, got['live'])
    check(f'[{cell}] a_snare_cuts: the frame after a snare differs by {got["slip"]["d"]:.2f}', got['slip']['d'] > 0.4, got['slip'])
    check(f'[{cell}] a_drop_turns: the frame after a drop differs by {got["sweep"]["d"]:.2f}', got['sweep']['d'] > 1.5, got['sweep'])
    mo = got['motion']
    check(f'[{cell}] at Motion Still the fixture title, no kick or cut: letters {mo["n"]}, kick {mo["kick"]}, cut {mo["cut"]}',
          mo['n'] == mo['fixtureN'] and mo['kick'] == 0 and mo['cut'] == 0, mo)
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
