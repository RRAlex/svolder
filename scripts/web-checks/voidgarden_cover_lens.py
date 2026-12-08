# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's cover lens in a browser: the track's cover seen through the moving lens's shape, drawn by a
pass of its own over the post chain's picture. A cell is one engine at one tier (as voidgarden_lens.py); every cell is
the software renderer. The pixel cases are mean absolute differences of two 640 x 400 readbacks (0 to 255).
  the_cover_is_kept_small           `decodeImage` of a colourful cover gives its 32x32 bytes and a copy; a 4000 px picture
                                    is kept at 512 px on the long side without a long stall; a failed load gives null; a grey
                                    cover has no palette (`fromCover` null), so none is drawn
  each_effect_draws_in_the_shape    duotone, halftone and tiles, each in a circle, a hexagon, a ring, a triangle, a star, a blob
                                    and a band (the shape's own signed distance, layers/lens.js): inside it the picture changes
                                    against the pass off, outside (more than 0.03 heights from the edge) it hardly does (the scene's own noise and the lens's edge)
  the_effects_differ                the three effects draw three different pictures; the tiles' picture changes with a beat
  the_cover_is_upright              duotone of a cover white above and black below: the shape is lighter above its centre than
                                    below (screen y is down, the cover's y is up)
  it_follows_the_moving_lens        with slot 1 on a hexagon at a place, the cover takes that hexagon, not a circle
  nothing_without_a_live_frame      a still (no VJ, no step), no cover texture, or Calm draw the same picture as no pass at all
  the_pass_exists_only_while_shown  the layer's pass is made while the cover shows and is let go after it fades
With WEB_CHECK_SHOTS=<dir>, a still per effect is written there as cover-lens-<engine>-<cell>-<effect>.png.
Usage: python3 voidgarden_cover_lens.py chromium|firefox [webgl2,webgpu]"""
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


DECODE = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { decodeImage, coverSize } = await import(base + 'scene-wire.js');
  const { fromCover } = await import(base + 'palette.js');
  const png = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h); return c.toDataURL('image/png'); };
  const out = {};
  const run = async (name, url) => {
    const t = performance.now();
    const got = await decodeImage(window, document, url);
    out[name] = {
      ms: performance.now() - t, got: got !== null, copy: got && got.copy ? [got.copy.width, got.copy.height] : null,
      pair: got ? fromCover(got.pixels) !== null : null, bytes: got ? got.pixels.length : 0,
    };
  };
  await run('colour', png(600, 400, (x, w, h) => { x.fillStyle = '#d02840'; x.fillRect(0, 0, w / 2, h); x.fillStyle = '#2848d0'; x.fillRect(w / 2, 0, w / 2, h); }));
  await run('big', png(4000, 3000, (x, w, h) => { x.fillStyle = '#d02840'; x.fillRect(0, 0, w / 2, h); x.fillStyle = '#28d0a0'; x.fillRect(w / 2, 0, w / 2, h); }));
  await run('grey', png(300, 300, (x, w, h) => { x.fillStyle = '#787878'; x.fillRect(0, 0, w, h); }));
  await run('small', png(100, 60, (x, w, h) => { x.fillStyle = '#d02840'; x.fillRect(0, 0, w, h); }));
  await run('failed', 'data:image/png;base64,AAAA');
  out.size = [coverSize(4000, 3000), coverSize(300, 200)];
  return out;
})()"""

CASES = """(async (withShots) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { SHAPES, shapeSdf } = await import(base + 'layers/lens.js');
  const { COVER_EFFECTS } = await import(base + 'layers/cover-effects.js');
  const W = 640, H = 400;
  const out = { effects: {}, shapes: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  const { T } = layers.ctx;
  out.tier = gpu.tier;
  layers.build(7);
  const post = layers.list.find((l) => l.name === 'post');
  const cl = layers.list.find((l) => l.name === 'coverlens');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const budget = { grit: true, bloom2: true, q: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' };
  const { createV } = await import(base + 'vj/state.js');
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, u: { ...baseU, ...(o.u || {}) }, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b, ok = null) => { let s = 0, n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (ok && !ok(x, y)) continue; const i = (y * W + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n++; } return n ? s / (n * 3) : 0; };
  // the fixture cover: white above, black below, a red and a blue edge, 512 px square (colours kept as the picture's own)
  const cover = (paint) => { const c = document.createElement('canvas'); c.width = 512; c.height = 512; const x = c.getContext('2d'); paint(x); const tex = new T.CanvasTexture(c); tex.colorSpace = T.NoColorSpace; tex.wrapS = T.MirroredRepeatWrapping; tex.wrapT = T.MirroredRepeatWrapping; tex.generateMipmaps = false; tex.minFilter = T.LinearFilter; tex.needsUpdate = true; return tex; };
  const colourful = cover((x) => { const g = x.createLinearGradient(0, 0, 512, 512); g.addColorStop(0, '#ff3050'); g.addColorStop(0.5, '#30e0a0'); g.addColorStop(1, '#3050ff'); x.fillStyle = g; x.fillRect(0, 0, 512, 512); x.fillStyle = '#fff'; for (let i = 0; i < 8; i++) x.fillRect(i * 64 + 8, i * 40 + 16, 40, 40); });
  const halves = cover((x) => { x.fillStyle = '#fff'; x.fillRect(0, 0, 512, 256); x.fillStyle = '#000'; x.fillRect(0, 256, 512, 256); });
  layers.ctx.coverTexture = colourful;
  const settle = async (f, n = 4) => { for (let i = 0; i < n; i++) layers.update(f()); };
  // one picture: the cover forced on (`effect`) or off, the lens (slot 1) as `lens` says, then drawn and read
  const shot = async (effect, { lens = null, seed = null, f = frame, tex = colourful } = {}) => {
    layers.ctx.coverTexture = tex;
    post.lens.reset(7);
    if (lens) post.setLens(lens.style, lens.shape, false, lens.anchor); else post.setLens(null, null);
    cl.director.reset();
    cl.director.force(effect);
    await settle(f, 4);
    if (seed !== null) cl.director.state.seed = seed;
    layers.update(f({ dt: 0 }));
    // a dt of 0 is not a live frame: the pass keeps what the steps before it set
    layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 150)); }
  const off = (await shot(null))[1];
  out.live = cl.director.state.amt;
  // every effect in the plain circle the cover draws for itself (no lens): it changes the picture
  for (const effect of COVER_EFFECTS) {
    const g = await shot(effect);
    const s = cl.director.state;
    out.effects[effect] = { diff: diff(off, g[1]), amt: s.amt, shape: s.shape, built: cl.built };
    if (withShots) out.effects[effect].png = g[0].toDataURL('image/png');
  }
  // the shapes: inside the signed distance the picture changes, outside it does not (halftone, whose dots cover most)
  const SHAPE_ANCHOR = { x: 0.35, y: 0.55 };
  for (const shape of ['circle', 'hexagon', 'ring', 'triangle', 'star', 'blob', 'band']) {
    const lens = { style: 'mirror', shape, anchor: SHAPE_ANCHOR };
    const wo = await shot(null, { lens });
    const without = wo[1];
    const g = await shot('duotone', { lens });
    const s = post.lens.state;
    const p = { cx: s.cx, cy: s.cy, r: s.r, rot: s.rot, ph: s.ph, sd: s.sd, asp: W / H };
    const sd = (x, y) => shapeSdf(shape, (x + 0.5) / W, 1 - (y + 0.5) / H, p);
    const n = (test) => { let c = 0; for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) if (test(sd(x, y))) c++; return c; };
    out.shapes[shape] = {
      inside: diff(without, g[1], (x, y) => sd(x, y) < -0.03), outside: diff(without, g[1], (x, y) => sd(x, y) > 0.03),
      png: withShots ? [wo[0].toDataURL('image/png'), g[0].toDataURL('image/png')] : null,
      nIn: n((v) => v < -0.03), nOut: n((v) => v > 0.03), followed: cl.director.state.shape === SHAPES.indexOf(shape), r: s.r,
    };
  }
  // the three effects draw three pictures; the tiles change with a beat (a shuffle number)
  const duo = await shot('duotone'); const half = await shot('halftone'); const til = await shot('tiles', { seed: 0 });
  const til2 = await shot('tiles', { seed: 3 });
  out.differ = { duoHalf: diff(duo[1], half[1]), duoTiles: diff(duo[1], til[1]), halfTiles: diff(half[1], til[1]), beat: diff(til[1], til2[1]) };
  // upright: duotone of white over black: the shape is lighter above its centre than below
  const up = await shot('duotone', { tex: halves });
  const s = cl.director.state;
  const row = (dy) => { const y = Math.round((1 - (s.cy + dy)) * H); const x0 = Math.round(s.cx * W); let t = 0; for (let k = -6; k <= 6; k++) { const i = (y * W + x0 + k) * 4; t += up[1][i] + up[1][i + 1] + up[1][i + 2]; } return t / 39; };
  out.upright = { above: row(s.r * 0.5), below: row(-s.r * 0.5), cx: s.cx, cy: s.cy, r: s.r };
  // nothing without a live frame: a still (no VJ), a missing cover, Calm
  const still = async (o, tex) => { layers.ctx.coverTexture = tex; post.setLens(null, null); cl.director.reset(); cl.director.force('duotone'); layers.update(frame(o)); layers.update(frame(o)); layers.update(frame({ ...o, dt: 0 })); layers.draw(); const g = grab(); await tick(); return g[1]; };
  const bare = await still({ vj: null }, null);
  out.quiet = {
    still: diff(bare, await still({ vj: null }, colourful)), noTexture: diff(bare, await still({}, null)),
    calm: diff(bare, await still({ vj: Object.assign(createV(), { level: 0.5 }) }, colourful)), calmU: diff(await still({ u: { calm: 1 }, vj: null }, null), await still({ u: { calm: 1 } }, colourful)),
    stillLevel: diff(bare, await still({ vj: Object.assign(createV(), { level: 0 }) }, colourful)),
  };
  // with a cover and the VJ, once it ends: the pass is let go after the cover faded
  layers.ctx.coverTexture = colourful; cl.director.reset(); cl.director.force('tiles'); layers.update(frame()); layers.update(frame());
  out.built = { shown: cl.built };
  // the first draw (invisible) and the first visible draw of a made pass, ms: the pipeline builds in the first
  const ms = [];
  for (let i = 0; i < 3; i++) { const t0 = performance.now(); layers.draw(); ms.push(performance.now() - t0); await tick(); }
  out.timing = { first: ms[0], second: ms[1] };
  // the bisect switch: with the layer set off during a show, the cover is gone from the picture
  const shownPic = (layers.draw(), grab()); await tick();
  layers.setOff(['coverlens']); layers.update(frame({ dt: 0 })); layers.draw(); const offPic = grab(); await tick(); layers.setOff([]);
  out.setOff = { shown: diff(bare, shownPic[1]), off: diff(bare, offPic[1]) };
  cl.director.force(null); for (let i = 0; i < 40; i++) layers.update(frame());
  out.built.after = cl.built;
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


def cases(b, cell):
    dec = poll_cases(b, DECODE, 'dec', 300.0)
    c = dec['colour']
    check(f'[{cell}] the_cover_is_kept_small: a 600x400 cover keeps a 512x341 copy and a palette',
          c['got'] and c['copy'] == [512, 341] and c['pair'] and c['bytes'] == 32 * 32 * 4, c)
    big = dec['big']
    check(f'[{cell}] the_cover_is_kept_small: a 4000x3000 cover is kept at {big["copy"]} in {big["ms"]:.0f} ms',
          big['got'] and big['copy'] == [512, 384] and big['pair'] and big['ms'] < 4000, big)
    check(f'[{cell}] the_cover_is_kept_small: a picture under 512 px is not enlarged', dec['small']['copy'] == [100, 60], dec['small'])
    check(f'[{cell}] the_cover_is_kept_small: a grey cover has no palette', dec['grey']['got'] and dec['grey']['pair'] is False, dec['grey'])
    check(f'[{cell}] the_cover_is_kept_small: a cover that fails to load gives null', dec['failed']['got'] is False, dec['failed'])
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'cl')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    for name, e in got['effects'].items():
        check(f'[{cell}] each_effect_draws_in_the_shape: {name} changes the picture ({e["diff"]:.1f})',
              e['diff'] > 2 and e['amt'] > 0.9 and e['built'], e)
        if SHOTS and 'png' in e:
            os.makedirs(SHOTS, exist_ok=True)
            with open(f'{SHOTS}/cover-lens-{engine}-{cell}-{name}.png', 'wb') as f:
                f.write(base64.b64decode(e['png'].split(',')[1]))
            print('still', f'{SHOTS}/cover-lens-{engine}-{cell}-{name}.png')
    for shape, s in got['shapes'].items():
        if SHOTS and s.get('png'):
            for tag, png in zip(('plain', 'cover'), s['png']):
                with open(f'{SHOTS}/cover-lens-{engine}-{cell}-shape-{shape}-{tag}.png', 'wb') as f:
                    f.write(base64.b64decode(png.split(',')[1]))
        check(f'[{cell}] each_effect_draws_in_the_shape: {shape}: the shape is the lens\'s, inside {s["inside"]:.1f}, outside {s["outside"]:.2f}',
              s['followed'] and s['nIn'] > 40 and s['nOut'] > 40 and s['inside'] > 4 and s['outside'] < 2, s)
    d = got['differ']
    check(f'[{cell}] the_effects_differ: three pictures ({d["duoHalf"]:.1f}, {d["duoTiles"]:.1f}, {d["halfTiles"]:.1f})',
          min(d['duoHalf'], d['duoTiles'], d['halfTiles']) > 2, d)
    check(f'[{cell}] the_effects_differ: the tiles change with a beat ({d["beat"]:.1f})', d['beat'] > 1, d)
    u = got['upright']
    check(f'[{cell}] the_cover_is_upright: white above the centre ({u["above"]:.0f}), black below ({u["below"]:.0f})',
          u['above'] > u['below'] + 60, u)
    q = got['quiet']
    check(f'[{cell}] nothing_without_a_live_frame: no VJ {q["still"]:.3f}, no texture {q["noTexture"]:.3f}, Calm {q["calm"]:.3f} / {q["calmU"]:.3f}, Still {q["stillLevel"]:.3f}',
          max(q.values()) < 0.6, q)
    t = got['timing']
    print(f'info [{cell}] the pass: first shown frame (warm draw plus visible draw) {t["first"]:.1f} ms, next {t["second"]:.1f} ms')
    check(f'[{cell}] the_pass_is_built_before_it_shows: the first shown frame costs {t["first"]:.1f} ms, the next {t["second"]:.1f}',
          t['first'] < 400 and t['second'] < 250, t)
    so = got['setOff']
    check(f'[{cell}] setting the layer off removes the cover ({so["shown"]:.1f} shown, {so["off"]:.2f} off)', so['shown'] > 1 and so['off'] < 0.6, so)
    check(f'[{cell}] the_pass_exists_only_while_shown: made while it shows, let go after it faded',
          got['built']['shown'] is True and got['built']['after'] is False, got['built'])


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
print(f'voidgarden_cover_lens.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
