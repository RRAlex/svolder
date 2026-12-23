# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's cover lens in a browser: the track's cover seen through the moving lens's shape, drawn by a
pass of its own over the post chain's picture. A cell is one engine at one tier (as voidgarden_lens.py); every cell is
the software renderer. The pixel cases are mean absolute differences of two 640 x 400 readbacks (0 to 255).
  the_cover_is_kept_small           `decodeImage` of a colourful cover gives its 32x32 bytes and a copy; a 4000 px picture
                                    is kept at 512 px on the long side without a long stall; a failed load gives null; a grey
                                    cover has no palette (`fromCover` null), so none is drawn
  each_effect_draws_in_the_shape    duotone, halftone and tiles, each in a circle, a hexagon, a ring, a triangle
                                    and a band (the shape's own signed distance, layers/lens.js): inside it the picture changes
                                    against the pass off, outside (more than 0.03 heights from the edge) it hardly does (the scene's own noise and the lens's edge)
  the_glass_kaleidoscope_shows_the_scene / _folds_the_lens
                                    in a thermal circle lens the kaleidoscope at its own strength (0.4) is see-through (a solid cover shows the scene's spread inside,
                                    an opaque fill shows none) and the lens's own picture is mirror-folded about the wedges' seam
  the_glass_kaleidoscope_keeps_the_cells_flat
                                    a mosaic's tiles and a voronoi's cells stay one colour each under the fold, as without it
  the_new_effects_draw              tint (the whole frame), kaleido (in the shape) and reflect (the ground) each change the picture
  the_tint_multiplies               the tint multiplies the picture (0.8x to 1.4x per pixel, a black one stays black)
  the_effects_differ                the three effects draw three different pictures; the tiles' picture changes with a beat
  the_cover_sits_in_every_form      in each of the seven form lenses (star, blob, ink, leaf, shards, smoke, arms) the cover's edge lies on the
                                    lens outline (layers/lens-forms.js `formOutline`) within 2 px at four angles
  the_reflection_is_in_the_ground_and_the_tubes
                                    reflect shown against not shown differs in the ground, `tube:land` and `tube:sponge`; once it has ended the
                                    ground is the picture it was before it showed (within 2/255)
  the_cover_image_is_uploaded_on_change
                                    10 draws of the reflection's materials upload the image's uniform buffer 0 times; `writeImage` makes the
                                    next draw upload it and the one after not (counted at `backend.updateBinding`)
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
  const { FORM_SHAPES, formOutline } = await import(base + 'layers/lens-forms.js');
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
  const solid = cover((x) => { x.fillStyle = '#ff00ff'; x.fillRect(0, 0, 512, 512); });
  layers.ctx.coverTexture = colourful;
  const settle = async (f, n = 4) => { for (let i = 0; i < n; i++) layers.update(f()); };
  // one picture: the cover forced on (`effect`) or off, the lens (slot 1) as `lens` says, then drawn and read
  const shot = async (effect, { lens = null, seed = null, f = frame, tex = colourful, live = false } = {}) => {
    layers.ctx.coverTexture = tex;
    post.lens.reset(7);
    if (lens) post.setLens(lens.style, lens.shape, false, lens.anchor); else post.setLens(null, null);
    cl.director.reset();
    cl.director.force(effect);
    // an effect starts once its pass has drawn once unseen: a step, a draw, then the steps that show it
    await settle(f, 4);
    layers.draw();
    await settle(f, 3);
    if (seed !== null) cl.director.state.seed = seed;
    // a dt of 0 is not a live frame: the pass keeps what the steps before it set (a live last step places it where the lens is now)
    if (!live) layers.update(f({ dt: 0 }));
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
  for (const shape of ['circle', 'hexagon', 'ring', 'triangle', 'band']) {
    const lens = { style: 'mirror', shape, anchor: SHAPE_ANCHOR };
    const wo = await shot(null, { lens, live: true });
    const without = wo[1];
    const g = await shot('duotone', { lens, live: true });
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
  const still = async (o, tex, eff = 'duotone') => { layers.ctx.coverTexture = tex; post.setLens(null, null); cl.director.reset(); cl.director.force(eff); layers.update(frame(o)); layers.update(frame(o)); layers.update(frame({ ...o, dt: 0 })); layers.draw(); const g = grab(); await tick(); return g[1]; };
  const bare = await still({ vj: null }, null);
  out.quiet = {
    still: diff(bare, await still({ vj: null }, colourful)), noTexture: diff(bare, await still({}, null)),
    calm: diff(bare, await still({ vj: Object.assign(createV(), { level: 0.5 }) }, colourful)), calmU: diff(await still({ u: { calm: 1 }, vj: null }, null), await still({ u: { calm: 1 } }, colourful)),
    stillLevel: diff(bare, await still({ vj: Object.assign(createV(), { level: 0 }) }, colourful)),
  };
  // with a cover and the VJ, once it ends: the pass is let go after the cover faded
  layers.ctx.coverTexture = colourful; cl.director.reset(); cl.director.force('tiles'); layers.update(frame()); layers.draw(); layers.update(frame()); layers.update(frame());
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
  // the tint's own material: made while it waits, drawn once unseen, started after, its first shown frame cheap too
  cl.director.force(null); for (let i = 0; i < 40; i++) layers.update(frame());
  cl.director.reset(); cl.director.force('tint'); layers.update(frame()); layers.draw(); layers.update(frame()); layers.update(frame());
  const mt = [];
  for (let i = 0; i < 3; i++) { const t0 = performance.now(); layers.draw(); mt.push(performance.now() - t0); await tick(); }
  out.timingTint = { first: mt[0], second: mt[1], on: cl.director.state.on, effect: cl.director.effectName };
  // the new effects on frames that are not live (a still, Calm): the picture is the one with no cover (against the drift of two like stills)
  out.quiet2 = {};
  for (const eff of ['tint', 'kaleido', 'reflect']) {
    const h1 = await still({ vj: null }, null), h2 = await still({ vj: null }, null);
    out.quiet2[eff] = {
      floor: diff(h1, h2), still: diff(h2, await still({ vj: null }, colourful, eff)),
      calm: diff(h2, await still({ vj: Object.assign(createV(), { level: 0.5 }) }, colourful, eff)),
    };
  }
  // the new effects: the tint over the whole frame, the kaleidoscope in the circle, each unlike the others
  const tin = await shot('tint');
  // the tint's multiplication: the same frame drawn with the tint (as shown) and without it (its strength 0)
  const tst = cl.director.state;
  const tintOn = (() => { layers.draw(); return grab(); })(); await tick();
  const keepAmt = tst.amt; tst.amt = 0;
  const tintOff = (() => { layers.draw(); return grab(); })(); await tick();
  tst.amt = keepAmt;
  const tintBase = tintOff[1], tintMix = tintOn[1];
  const kal = await shot('kaleido');
  out.fresh = {
    tintDiff: diff(off, tin[1]), kalDiff: diff(off, kal[1]), tintKal: diff(tin[1], kal[1]), tintDuo: diff(duo[1], tin[1]),
    // the tint multiplies: no pixel goes below 0.8 of its picture or above 1.4 times it (+2 for the rounding); a black one stays black
    tintMul: (() => { let hi = 0, lo = 0, black = 0, blackLit = 0; for (let i = 0; i < off.length; i += 4) for (let k = 0; k < 3; k++) { const a = tintBase[i + k], b = tintMix[i + k]; hi = Math.max(hi, b - 1.4 * a - 2); lo = Math.max(lo, 0.8 * a - 2 - b); if (a <= 1) { black++; if (b > 3) blackLit++; } } return { hi, lo, black, blackLit }; })(),
    wedges: cl.director.state.wedges, tintAmt: tin[1].length ? cl.director.state.tint : 0,
  };
  if (withShots) { out.fresh.tintPng = tin[0].toDataURL('image/png'); out.fresh.kalPng = kal[0].toDataURL('image/png'); }
  // the forms: the cover's edge lies on the lens's own outline (the last pixel along a ray where the cover changed the picture)
  out.forms = {};
  const shipped = cl.director.state.glass;
  for (const shape of FORM_SHAPES) {
    const lens = { style: 'mirror', shape, anchor: SHAPE_ANCHOR };
    // a solid magenta cover through the kaleidoscope (which keeps the cover's own colours): the pass's edge is where the magenta ends
    cl.director.state.glass = 1;
    const g0 = await shot('kaleido', { lens, tex: solid, live: true });
    const g = g0[1], wo0 = g0;
    const s = post.lens.state;
    // the lens's outline as a mask, and the magenta the pass drew (alpha at least a half): a pixel on one that has no like pixel of the
    // other within 2 px is a miss
    const want = new Uint8Array(W * H), got = new Uint8Array(W * H);
    const cr = Math.cos(s.rot), sr = Math.sin(s.rot);
    let inside = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - s.cx * W, dy = (H - y - 0.5) - s.cy * H;
      const qx = cr * dx + sr * dy, qy = cr * dy - sr * dx;
      const k = y * W + x;
      want[k] = Math.hypot(qx, qy) < s.r * formOutline(s.form, Math.atan2(qy, qx)) * H ? 1 : 0;
      got[k] = g[k * 4] - g[k * 4 + 1] > 110 && g[k * 4 + 2] - g[k * 4 + 1] > 110 ? 1 : 0;
      inside += got[k];
    }
    const near = (m, x, y, v) => { for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const xx = x + i, yy = y + j; if (xx >= 0 && yy >= 0 && xx < W && yy < H && m[yy * W + xx] === v) return true; } return false; };
    let miss = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x;
      if (got[k] !== want[k] && !near(want, x, y, got[k]) ) miss++;
      else if (got[k] !== want[k] && !near(got, x, y, want[k])) miss++;
    }
    const rows = { miss, inside };
    out.forms[shape] = { rows, held: s.shapeName === shape, on: s.form.on, amt: cl.director.state.amt, st: { r: s.r, rot: s.rot, m: s.form.m, cx: s.cx, cy: s.cy, shape: cl.director.state.shape, ok: cl.director.state.cx }, png: withShots ? [g0[0].toDataURL('image/png'), g0[0].toDataURL('image/png')] : null };
  }
  cl.director.state.glass = shipped;
  // the glass kaleidoscope: slot 1's lens (thermal) folds the scene into the cover's wedges and the wedges are see-through over it
  {
    const lens = { style: 'thermal', shape: 'circle', anchor: SHAPE_ANCHOR };
    const A = await shot(null, { lens, live: true });
    const cut = async (glass) => { cl.director.state.glass = glass; const g = await shot('kaleido', { lens, tex: solid, live: true }); return { px: g[1], png: g[0] }; };
    const C = await cut(1);
    const B = await cut(shipped);
    const s = post.lens.state, k = cl.director.state;
    const R = s.r * H;
    // the pixels inside the lens, away from its edge and the rim: the green channel's spread and the mirror about the wedges' seam
    const ring = (px, f) => { const out = []; for (let ri = 0; ri < 3; ri++) for (let ai = 0; ai < 72; ai++) { const rr = R * (0.3 + 0.2 * ri), a = ai * Math.PI * 2 / 72; out.push(f(rr * Math.cos(a), rr * Math.sin(a), px)); } return out; };
    const at = (px, dx, dy, ch) => { const x = Math.round(s.cx * W + dx - 0.5), y = Math.round(H - 0.5 - (s.cy * H + dy)); return (x < 0 || y < 0 || x >= W || y >= H) ? 0 : px[(y * W + x) * 4 + ch]; };
    const std = (px) => { const v = ring(px, (dx, dy, p) => at(p, dx, dy, 1)); const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / v.length); };
    const th = -k.turn, ct = Math.cos(th), st = Math.sin(th);
    const mirror = (px) => { const v = ring(px, (dx, dy, p) => { const u = dx * ct + dy * st, w = -dx * st + dy * ct; const mx = u * ct + w * st, my = u * st - w * ct; let d = 0; for (let ch = 0; ch < 3; ch++) d += Math.abs(at(p, dx, dy, ch) - at(p, mx, my, ch)); return d / 3; }); return v.reduce((a, b) => a + b, 0) / v.length; };
    const inside = (x, y) => Math.hypot(x + 0.5 - s.cx * W, (H - y - 0.5) - s.cy * H) < R * 0.8;
    out.glass = {
      wedges: k.wedges, turn: k.turn, shape: k.shape, amt: k.amt, strength: k.glass,
      stdOpaque: std(C.px), stdGlass: std(B.px), stdPlain: std(A[1]),
      glassVsOpaque: diff(B.px, C.px, inside), glassVsPlain: diff(B.px, A[1], inside),
      mirrorGlass: mirror(B.px), mirrorPlain: mirror(A[1]),
    };
    if (withShots) { out.glass.pngs = [A[0].toDataURL('image/png'), B.png.toDataURL('image/png'), C.png.toDataURL('image/png')]; }
    cl.director.state.glass = shipped;
  }
  // the block styles under the glass: the cells stay one colour. The cover's own pieces are drawn at no strength, so the pixels are
  // the lens's; the lens sits over the horizon and the ground's tiles, where there is detail for a cell to smear
  out.cells = {};
  post.setEffectsOff(['grain', 'dither']);
  for (const style of ['mosaic', 'voronoi']) {
    const lens = { style, shape: 'circle', anchor: { x: 0.22, y: 0.42 } };
    const A = await shot(null, { lens, live: true });
    cl.director.state.glass = 0;
    const B = await shot('kaleido', { lens, tex: solid, live: true });
    cl.director.state.glass = shipped;
    const s = post.lens.state, R = s.r * H;
    const inside = (x, y) => Math.hypot(x + 0.5 - s.cx * W, (H - y - 0.5) - s.cy * H) < R * 0.85;
    // the range of the four quarters' mean colours over the box [x0, x1) x [y0, y1) (means, so the pixels' own noise falls out),
    // or null where the box leaves the lens
    const quarters = (px, x0, y0, x1, y1) => {
      if (!inside(x0, y0) || !inside(x1 - 1, y0) || !inside(x0, y1 - 1) || !inside(x1 - 1, y1 - 1)) return null;
      const xm = (x0 + x1) >> 1, ym = (y0 + y1) >> 1;
      const mean = (a, b, c, d, ch) => { let t = 0, n = 0; for (let y = b; y < d; y++) for (let x = a; x < c; x++) { t += px[(y * W + x) * 4 + ch]; n++; } return t / n; };
      let worst = 0;
      for (let ch = 0; ch < 3; ch++) { const m = [mean(x0, y0, xm, ym, ch), mean(xm, y0, x1, ym, ch), mean(x0, ym, xm, y1, ch), mean(xm, ym, x1, y1, ch)]; worst = Math.max(worst, Math.max(...m) - Math.min(...m)); }
      return worst;
    };
    // a mosaic tile is 14 px of an 800 px high picture (at least 0.7 of them): inside each tile, off the grout
    const cz = 14 * Math.max(0.7, H / 800);
    const tiles = (px) => { const v = []; for (let j = 0; j < H / cz - 1; j++) for (let i = 0; i < W / cz - 1; i++) { const q = quarters(px, Math.ceil((i + 0.1) * cz - 0.5), Math.ceil((j + 0.1) * cz - 0.5), Math.ceil((i + 1) * cz - 0.5), Math.ceil((j + 1) * cz - 0.5)); if (q !== null) v.push(q); } return v; };
    // a voronoi cell is 36 px here: 8 px boxes inside the lens, more than half of them within one cell
    const boxes = (px) => { const v = []; for (let y = 0; y < H - 8; y += 4) for (let x = 0; x < W - 8; x += 4) { const q = quarters(px, x, y, x + 8, y + 8); if (q !== null) v.push(q); } return v; };
    const measure = style === 'mosaic' ? tiles : boxes;
    const sum = (px) => { const v = measure(px).sort((a, b) => a - b); return { mean: v.reduce((a, b) => a + b, 0) / v.length, median: v[v.length >> 1], flat: v.filter((a) => a <= 8).length / v.length, n: v.length }; };
    out.cells[style] = { amt: cl.director.state.amt, moved: diff(A[1], B[1], inside), plain: sum(A[1]), glass: sum(B[1]),
      png: withShots ? [A[0].toDataURL('image/png'), B[0].toDataURL('image/png')] : null };
  }
  post.setEffectsOff([]);
  out.csp = window.__vg.csp;
  return out;
})"""


REFLECT = """(async () => {
  const KIND = '__KIND__';
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const W = 480, H = 300;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  const { T } = layers.ctx;
  layers.build(7, KIND);
  const cl = layers.list.find((l) => l.name === 'coverlens');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' };
  const { createV } = await import(base + 'vj/state.js');
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, u: baseU, budget: { grit: true, bloom2: true, q: 1 }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, ...o });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return x.getImageData(0, 0, W, H).data; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (a.length / 4 * 3); };
  const c = document.createElement('canvas'); c.width = 512; c.height = 512; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 512, 512); g.addColorStop(0, '#ff3050'); g.addColorStop(0.5, '#30e0a0'); g.addColorStop(1, '#3050ff'); x.fillStyle = g; x.fillRect(0, 0, 512, 512);
  const tex = new T.CanvasTexture(c); tex.colorSpace = T.NoColorSpace; tex.wrapS = T.MirroredRepeatWrapping; tex.wrapT = T.MirroredRepeatWrapping; tex.generateMipmaps = false; tex.minFilter = T.LinearFilter; tex.needsUpdate = true;
  layers.ctx.coverTexture = tex;
  // one frame drawn three times with nothing updated between: the reflection's mix at 0, at 1 and at 0 again
  const draw = async () => { layers.draw(); const px = grab(); await tick(); return px; };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 150)); }
  cl.director.reset(); cl.director.force('reflect');
  for (let i = 0; i < 4; i++) layers.update(frame());
  layers.update(frame({ dt: 0 }));
  const R = layers.ctx.coverReflect;
  const out = { world: layers.world ?? null, amt: R ? R.amt.value : null, hook: Boolean(R), tier: gpu.tier };
  // the cover image's uniform buffer is uploaded when `writeImage` changes it and not on every draw
  const backend = gpu.renderer.backend, upload = backend.updateBinding.bind(backend);
  let uploads = 0;
  backend.updateBinding = (b) => { if (b.nodeUniform === R.img) uploads++; return upload(b); };
  layers.draw(); await tick();
  uploads = 0;
  for (let i = 0; i < 10; i++) { layers.draw(); await tick(); }
  out.uploads = { steady: uploads };
  const { writeImage, IMG_W, IMG_H } = await import(base + 'tsl/cover-blend.js');
  writeImage(R, Array.from({ length: IMG_W * IMG_H * 3 }, (_, i) => (i % 7) / 7));
  uploads = 0;
  layers.draw(); await tick();
  out.uploads.afterWrite = uploads;
  layers.draw(); await tick();
  out.uploads.afterWriteNext = uploads - out.uploads.afterWrite;
  backend.updateBinding = upload;
  const keep = R.amt.value;
  R.amt.value = 0; const off1 = await draw();
  R.amt.value = keep; const on = await draw();
  R.amt.value = 0; const off2 = await draw();
  out.shown = diff(off1, on); out.back = diff(off1, off2);
  out.zeroAmt = R.amt.value;
  out.csp = window.__vg.csp;
  return out;
})()"""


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
              e['diff'] > (0.3 if name == 'reflect' else 2) and e['amt'] > 0.9 and (e['built'] or name == 'reflect'), e)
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
    fr = got['fresh']
    check(f'[{cell}] the_new_effects_draw: tint changes the whole frame ({fr["tintDiff"]:.1f}), kaleido the shape ({fr["kalDiff"]:.1f}), unlike each other ({fr["tintKal"]:.1f}) and the duotone ({fr["tintDuo"]:.1f})',
          fr['tintDiff'] > 0.8 and fr['kalDiff'] > 2 and fr['tintKal'] > 2 and fr['tintDuo'] > 1 and 3 <= fr['wedges'] <= 8, fr)
    tm = fr['tintMul']
    check(f'[{cell}] the_tint_multiplies: no pixel above 1.4x or below 0.8x its picture (over by {tm["hi"]:.1f}, under by {tm["lo"]:.1f}), {tm["blackLit"]} of {tm["black"]} black samples lit',
          tm['hi'] <= 4 and tm['lo'] <= 4 and tm['blackLit'] == 0, tm)
    if SHOTS:
        for tag in ('tint', 'kal'):
            if fr.get(tag + 'Png'):
                with open(f'{SHOTS}/cover-lens-{engine}-{cell}-new-{tag}.png', 'wb') as f:
                    f.write(base64.b64decode(fr[tag + 'Png'].split(',')[1]))
    for shape, f in got['forms'].items():
        if SHOTS and f.get('png'):
            for tag, png in zip(('plain', 'cover'), f['png']):
                with open(f'{SHOTS}/cover-lens-{engine}-{cell}-form-{shape}-{tag}.png', 'wb') as fh:
                    fh.write(base64.b64decode(png.split(',')[1]))
        r = f['rows']
        check(f'[{cell}] the_cover_sits_in_every_form: {shape}: the cover\'s edge is on the lens outline ({r["miss"]} pixels farther than 2 px from it, {r["inside"]} pixels of cover)',
              f['held'] and f['on'] and f['amt'] > 0.9 and r['inside'] > 800 and r['miss'] <= 6, f)
    g = got['glass']
    if SHOTS and g.get('pngs'):
        for tag, png in zip(('plain', 'glass', 'opaque'), g['pngs']):
            with open(f'{SHOTS}/cover-lens-{engine}-{cell}-glass-{tag}.png', 'wb') as fh:
                fh.write(base64.b64decode(png.split(',')[1]))
    check(f'[{cell}] the_glass_kaleidoscope_shows_the_scene: {g["wedges"]} wedges; inside the lens the picture spreads {g["stdGlass"]:.1f} through the glass, {g["stdOpaque"]:.1f} under an opaque cover fill, and differs from it by {g["glassVsOpaque"]:.1f}',
          g['strength'] == 0.4 and g['amt'] > 0.9 and g['stdOpaque'] < 3 and g['stdGlass'] > 6 and g['glassVsOpaque'] > 8, g)
    check(f'[{cell}] the_glass_kaleidoscope_folds_the_lens: the lens\'s picture mirrors about the wedges\' seam ({g["mirrorGlass"]:.1f} off against {g["mirrorPlain"]:.1f} with no cover)',
          g['mirrorPlain'] > 8 and g['mirrorGlass'] < 0.35 * g['mirrorPlain'], g)
    cells = got['cells']
    for style, c in cells.items():
        if SHOTS and c.get('png'):
            for tag, png in zip(('plain', 'glass'), c['png']):
                with open(f'{SHOTS}/cover-lens-{engine}-{cell}-cells-{style}-{tag}.png', 'wb') as fh:
                    fh.write(base64.b64decode(png.split(',')[1]))
    m, v = cells['mosaic'], cells['voronoi']
    check(f'[{cell}] the_glass_kaleidoscope_keeps_the_cells_flat: mosaic: the spread inside a tile is median {m["glass"]["median"]:.1f} under the glass, {m["plain"]["median"]:.1f} without ({m["glass"]["n"]} tiles, the picture moved {m["moved"]:.1f})',
          m['amt'] > 0.9 and m['moved'] > 4 and m['glass']['n'] > 60 and m['glass']['median'] < 1.3 * m['plain']['median'] + 1, {k: x for k, x in m.items() if k != 'png'})
    check(f'[{cell}] the_glass_kaleidoscope_keeps_the_cells_flat: voronoi: {v["glass"]["flat"]:.2f} of the small boxes are one colour under the glass, {v["plain"]["flat"]:.2f} without ({v["glass"]["n"]} boxes, the picture moved {v["moved"]:.1f})',
          v['amt'] > 0.9 and v['moved'] > 4 and v['glass']['n'] > 300 and v['glass']['flat'] > 0.7 * v['plain']['flat'], {k: x for k, x in v.items() if k != 'png'})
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
    for eff, q2 in got['quiet2'].items():
        check(f'[{cell}] nothing_without_a_live_frame: {eff}: a still {q2["still"]:.2f} and Calm {q2["calm"]:.2f} draw the picture of no cover (two like stills differ by {q2["floor"]:.2f})',
              max(q2['still'], q2['calm']) < q2['floor'] + 0.4, q2)
    t = got['timing']
    print(f'info [{cell}] the pass: first shown frame (warm draw plus visible draw) {t["first"]:.1f} ms, next {t["second"]:.1f} ms')
    check(f'[{cell}] the_pass_is_built_before_it_shows: the first shown frame costs {t["first"]:.1f} ms, the next {t["second"]:.1f}',
          t['first'] < 400 and t['second'] < 250, t)
    tt = got['timingTint']
    check(f'[{cell}] the_tint_is_built_before_it_shows: it starts after its pass drew once; the first shown frame costs {tt["first"]:.1f} ms, the next {tt["second"]:.1f}',
          tt['on'] and tt['effect'] == 'tint' and tt['first'] < 400 and tt['second'] < 250, tt)
    so = got['setOff']
    check(f'[{cell}] setting the layer off removes the cover ({so["shown"]:.1f} shown, {so["off"]:.2f} off)', so['shown'] > 1 and so['off'] < 0.6, so)
    check(f'[{cell}] the_pass_exists_only_while_shown: made while it shows, let go after it faded',
          got['built']['shown'] is True and got['built']['after'] is False, got['built'])


def reflect_cases(b, d, cell, words, label, kind):
    b.goto(f'{d.url}?theme=paper&vg-debug={words}', settle=1.0)
    b.page(BOOT)
    got = poll_cases(b, REFLECT.replace('__KIND__', kind), 'rf')
    check(f'[{cell}] the_reflection_is_in_the_ground_and_the_tubes: {label}: the world is {got["world"]}, the hook is wired (reflect {got["amt"]})',
          got['hook'] and (got['amt'] or 0) > 0.9 and got['world'] == kind, got)
    check(f'[{cell}] the_cover_image_is_uploaded_on_change: {label}: 10 draws upload it {got["uploads"]["steady"]} times, a write uploads it ({got["uploads"]["afterWrite"]}) once and the next draw not ({got["uploads"]["afterWriteNext"]})',
          got['uploads']['steady'] == 0 and got['uploads']['afterWrite'] >= 1 and got['uploads']['afterWriteNext'] == 0, got['uploads'])
    check(f'[{cell}] the_reflection_is_in_the_ground_and_the_tubes: {label}: shown differs from not shown ({got["shown"]:.2f}); not shown twice is the same picture ({got["back"]:.2f}), mix {got["zeroAmt"]}',
          got['shown'] > 0.5 and got['back'] < 0.05 and got['zeroAmt'] == 0, got)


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
        for words, label, kind in (('world:ground', 'ground', 'ground'), ('tube:land', 'tube:land', 'tunnel'), ('tube:sponge', 'tube:sponge', 'tunnel')):
            reflect_cases(b, d, cell, words, label, kind)
        found = list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        errs = b.errors if engine == 'chromium' else b.collect_errors()
        found += [e for e in errs if 'favicon' not in e]
        check(f'[{cell}] no console error or warning in the reflection cases either', found == [], found[:4])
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
