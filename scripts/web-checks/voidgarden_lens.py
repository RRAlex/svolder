# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's lenses in a browser: every style forced on through the lens director and
drawn by the post chain, and every shape's pixels compared with the shape's own signed distance (the
GPU's against layers/lens.js `shapeSdf`). A cell is one engine at one tier (as voidgarden_fx.py).
  every_style_changes_the_picture      each style, forced in the full-frame shape, changes the readback
  each_shape_draws_where_its_sdf_says  inside the shape (sdf < -0.03) a lens changes the picture, outside (> 0.03) it does not
  the_pure_ikeda_is_black_and_white    the pure Ikeda's pixels in a full-frame lens sit within half the range of the bare scene (capped at 0.5)
  the_ikeda_moves_fast                 two frames 1/30 s apart differ a lot inside the Ikeda, and its mean light stays steady
  the_budget_drops_the_lens            the grit step takes the lens off the picture
  lenses:3 keeps slots 2 and 3 on and drawn; the lenses rung cuts them
  the look lenses                      colour split, datamosh, VHS and prism differ from the bare picture and from each other; datamosh draws from the kept previous picture, and as one tap of this frame while the chain keeps none (the bisect's `mosh` off)
  the lens composite                   built for the styles in force, it draws what the full composite draws (twelve styles and three lenses), and draws when only lenses are in force
  the_next_lens_is_made_ahead          WebGPU: a seeded run where the director picks a lens (nothing forced, no word): the plan `lens.next` names a bar
                                       early is prepared and compiled. Either way the first shown frame builds no node and no pipeline; without the
                                       prepare (the control: the chain is never handed `lens.next`) the pick's first frames draw the full composite until
                                       the lens composite compiles, with it the lens composite draws from the first shown frame (one update, then the draw)
With WEB_CHECK_SHOTS=<dir>, one still per style (in its natural shape) is written there as
lens-<engine>-<cell>-<style>.png, and the full and the lens composite's pictures of eight styles as
lens-<engine>-<cell>-<style>-<full|lens>-composite.png.
Usage: python3 voidgarden_lens.py chromium|firefox [webgl2,webgpu]"""
import base64
import os
import sys
import time

import common

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
AHEAD_SEED = 7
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


CASES = """(async (withShots) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { STYLES, SHAPES, shapeSdf } = await import(base + 'layers/lens.js');
  const W = 640, H = 400;
  const out = { styles: {}, shapes: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  out.tier = gpu.tier;
  layers.build(7);
  const post = layers.list.find((l) => l.name === 'post');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const budget = { grit: true, bloom2: true, q: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' };
  const frame = (o = {}) => ({ t: 3, dt: 0, cam, u: { ...baseU, ...(o.u || {}) }, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  // one picture: the frame updated, the lens switched to what `set` says first (the director steps a
  // second to be fully on), then drawn and read in the same task
  const shot = async (f, set) => {
    if (set) set(); layers.update(f); layers.draw(); const g = grab(); await tick(); return g;
  };
  const diff = (a, b, ok = null) => { let s = 0, n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (ok && !ok(x, y)) continue; const i = (y * W + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n++; } return n ? s / (n * 3) : 0; };
  const mean = (px) => { let t = 0; for (let i = 0; i < px.length; i += 4) t += px[i] + px[i + 1] + px[i + 2]; return t / (W * H * 3); };
  const on = (style, shape, pure = false) => () => { post.setLens(style, shape); if (pure) post.lens.state.pure = 1; };
  const settle = () => { for (let i = 0; i < 20; i++) post.lens.step(0.1, { section: 'build' }); };
  // the lens ramps to full in the frames before the shot: the director steps there
  const full = async (style, shape, o = {}, pure = false, off = false, anchor = null) => {
    post.setEffectsOff(off ? ['lens'] : []);
    post.lens.reset(7); post.setLens(style, shape, pure, anchor);
    layers.update(frame({ dt: 0.2, ...o })); layers.update(frame({ dt: 0.2, ...o }));
    layers.update(frame({ dt: 0.2, ...o }));
    layers.update(frame({ dt: 0, ...o })); layers.draw(); const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 150)); }
  // the same frames with the lens switched off: the picture the lens is compared with
  const clean = async (style, shape, o = {}) => (await full(style, shape, o, false, true))[1];
  out.sphere = layers.ctx.hero ? { x: layers.ctx.hero.at.x, size: layers.ctx.hero.at.size } : null;
  // every style, in the full-frame shape: the picture changes
  for (const style of STYLES) {
    const g = await full(style, 'full');
    out.styles[style] = { diff: diff(await clean(style, 'full'), g[1]), amt: post.lens.state.amt };
    if (withShots) out.styles[style].png = (await full(style, style === 'ikeda' ? 'ring' : ['kaleidoscope', 'type', 'halftone', 'thermal'].includes(style) ? 'hexagon' : 'circle'))[0].toDataURL('image/png');
  }
  // every shape: a lens that changes the picture a lot, inside and outside the shape's distance
  for (const shape of SHAPES) {
    const anchor = ['ring', 'sphere', 'strips', 'full'].includes(shape) ? null : { x: 0.3, y: 0.3 };
    const g = await full('posterize', shape, {}, false, false, anchor);
    const s = post.lens.state;
    const p = { cx: s.cx, cy: s.cy, r: s.r, rot: s.rot, ph: s.ph, sd: s.sd, asp: W / H, form: s.form };
    const sd = (x, y) => shapeSdf(shape, (x + 0.5) / W, 1 - (y + 0.5) / H, p);
    const m = 0.03;
    const cl = (await full('posterize', shape, {}, false, true, anchor))[1];
    out.shapes[shape] = {
      inside: diff(cl, g[1], (x, y) => sd(x, y) < -m), outside: diff(cl, g[1], (x, y) => sd(x, y) > m),
      nIn: (() => { let n = 0; for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) if (sd(x, y) < -m) n++; return n; })(),
      nOut: (() => { let n = 0; for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) if (sd(x, y) > m) n++; return n; })(),
      state: { cx: s.cx, cy: s.cy, r: s.r, rot: s.rot },
    };
  }
  // the pure Ikeda in the full frame: black and white, no hue; and it moves
  const k0 = await full('ikeda', 'full', {}, true);
  let hue = 0, lit = 0;
  for (let i = 0; i < k0[1].length; i += 4) { hue = Math.max(hue, Math.abs(k0[1][i] - k0[1][i + 1]), Math.abs(k0[1][i + 1] - k0[1][i + 2])); lit += k0[1][i]; }
  const a1 = await full('ikeda', 'full', { t: 3, u: { time: 3, gt: 3 } }, true);
  layers.update(frame({ dt: 1 / 30, t: 3.033, u: { time: 3.033, gt: 3.033 } })); layers.draw(); const a2 = grab(); await tick();
  out.ikeda = { hue, move: diff(a1[1], a2[1]), m1: mean(a1[1]), m2: mean(a2[1]), pure: post.lens.state.pure };
  // the pure Ikeda is capped at half opaque: a pixel p over the bare scene s is s + a (v - s) with v 0 or
  // 255, so |p - s| / max(s, 255 - s) is at most a (the 99th percentile, for the odd moving pixel)
  const bareI = await full('ikeda', 'full', {}, true, true);
  const ratios = [];
  let bareHue = 0;
  for (let i = 0; i < k0[1].length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const sv = bareI[1][i + c];
      ratios.push(Math.abs(k0[1][i + c] - sv) / Math.max(sv, 255 - sv, 1));
    }
    bareHue = Math.max(bareHue, Math.abs(bareI[1][i] - bareI[1][i + 2]));
  }
  ratios.sort((x, y) => x - y);
  out.ikeda.alpha = ratios[Math.floor(ratios.length * 0.99)]; out.ikeda.bareHue = bareHue;
  // the blended Ikeda keeps the land through it: it is not the pure one
  const bl = await full('ikeda', 'full', {}, false);
  out.ikeda.blendedHue = (() => { let h = 0; for (let i = 0; i < bl[1].length; i += 4) h = Math.max(h, Math.abs(bl[1][i] - bl[1][i + 2])); return h; })();
  // the budget: the grit step takes the lens off
  const withLens = await full('thermal', 'full');
  const noGrit = await full('thermal', 'full', { budget: { grit: false, bloom2: true, q: 1 } });
  const bare = await full('thermal', 'full', { budget: { grit: false, bloom2: true, q: 1 } }, false, true);
  const bare1 = await full('thermal', 'full', {}, false, true);
  out.budget = { lens: diff(bare1[1], withLens[1]), dropped: diff(bare[1], noGrit[1]) };
  // three lenses at once: slots 2 and 3 (the director's extras, kept on by `lenses:3`) draw on top of the first
  // `rung` is the budget's lenses rung from the first step on: no extra starts past it
  const three = async (n, o = {}, rung = 3) => {
    post.setEffectsOff([]);
    post.lens.reset(7); post.lens.want(n); post.setLens('thermal', 'full');
    for (let i = 0; i < 4; i++) post.lens.step(0.1, { section: 'drop', energy: 0.8, bar: true, rung });
    for (let i = 0; i < 30; i++) post.lens.step(0.1, { section: 'drop', energy: 0.8, rung });
    layers.update(frame({ dt: 0, ...o })); layers.draw(); const g = grab(); await tick();
    return [g[1], post.lens.slots.map((x) => ({ on: x.on, amt: x.amt, style: x.name, shape: x.shapeName }))];
  };
  const one = await three(1);
  const all = await three(3);
  const two = await three(3, { budget: { grit: true, bloom2: true, q: 1, lenses: 2 } }, 2);
  const rung1 = await three(3, { budget: { grit: true, bloom2: true, q: 1, lenses: 1 } }, 1);
  // three lenses running, then the rung drops to 1: the running extras keep drawing until they end, and a bar
  // later none restarts. `post.lens.step` here is the same director the frame loop steps.
  const bud1 = { budget: { grit: true, bloom2: true, q: 1, lenses: 1 } };
  await three(3);
  post.lens.step(0.1, { section: 'drop', energy: 0.8, rung: 3 });
  layers.update(frame({ dt: 0 })); layers.draw(); const ref = grab(); await tick();
  await three(3);
  post.lens.step(0.1, { section: 'drop', energy: 0.8, rung: 1 });
  layers.update(frame({ dt: 0, ...bud1 })); layers.draw(); const kept = grab(); await tick();
  const keptOn = post.lens.slots.map((x) => x.on);
  for (let i = 0; i < 40; i++) post.lens.step(0.1, { section: 'drop', energy: 0.8, bar: true, rung: 1 });
  for (let i = 0; i < 30; i++) post.lens.step(0.1, { section: 'drop', energy: 0.8, rung: 1 });
  layers.update(frame({ dt: 0, ...bud1 })); layers.draw(); const after = grab(); await tick();
  out.slots = {
    states: all[1], three: diff(one[0], all[0]), two: diff(one[0], two[0]), rung1: diff(one[0], rung1[0]),
    upTo2: diff(two[0], all[0]), keptOn, kept: diff(ref[1], kept[1]), keptVsOne: diff(one[0], kept[1]),
    afterOn: post.lens.slots.map((x) => x.on), after: diff(one[0], after[1]),
  };
  post.lens.want(0);
  // the barcode accent plays beside a running lens: its strips change the sides, the middle is the lens's alone
  const lensOnly = await full('thermal', 'full');
  post.post.strengths.barcode.value = 1; layers.draw(); const both = grab(); await tick();
  post.post.strengths.barcode.value = 0;
  const side = (x) => x < 14 || x >= W - 14;
  out.accent = { sides: diff(lensOnly[1], both[1], (x) => side(x)), middle: diff(lensOnly[1], both[1], (x) => x > 0.3 * W && x < 0.7 * W) };
  // the four look lenses (colour split, datamosh, VHS, prism): each differs from the bare picture (the loop above) and from the
  // others; datamosh reads the previous picture while the chain keeps it (a thermal frame drawn just before is what it smears and holds)
  // and draws a one-tap smear of this frame without it, a picture of its own
  out.looks = { pair: {}, fx: {} };
  const L4 = ['colorsplit', 'datamosh', 'vhs', 'prism'];
  const L4px = {};
  for (const a of L4) L4px[a] = (await full(a, 'full'))[1];
  for (let i = 0; i < L4.length; i++) for (let j = i + 1; j < L4.length; j++) out.looks.pair[L4[i] + '/' + L4[j]] = diff(L4px[L4[i]], L4px[L4[j]]);
  // colour split differs from the older split style; each look is plainly visible against the bare picture
  const oldSplit = (await full('split', 'full'))[1];
  out.looks.vsSplit = diff(oldSplit, L4px.colorsplit);
  out.looks.bare = {};
  for (const a of L4) out.looks.bare[a] = diff(await clean(a, 'full'), L4px[a]);
  const fxU = post.post.uniforms.lens.looks.fx;
  await full('thermal', 'full'); const moshOn = (await full('datamosh', 'full'))[1]; out.looks.fx.on = fxU.value;
  // the chain keeps no previous picture with the bisect's `mosh` off: the lens is drawn off the first update on, the uniform follows
  const fullMosh = async (style) => {
    post.setEffectsOff(['mosh']); post.lens.reset(7); post.setLens(style, 'full');
    for (let i = 0; i < 3; i++) layers.update(frame({ dt: 0.2 }));
    layers.update(frame({ dt: 0 })); layers.draw(); const g = grab(); await tick(); return g;
  };
  await fullMosh('thermal'); const moshOff = (await fullMosh('datamosh'))[1]; out.looks.fx.off = fxU.value;
  const moshBare = await clean('datamosh', 'full');
  out.looks.fx.onOff = diff(moshOn, moshOff); out.looks.fx.onBare = diff(moshOn, moshBare); out.looks.fx.offBare = diff(moshOff, moshBare);
  await full('thermal', 'full'); out.looks.fx.back = fxU.value;
  // the lens composite (the lean one built for the styles in force, each style a constant) draws what the full
  // composite draws: the chain's pixels, over the same frame
  const P = post.post;
  const ready = async (plan) => {
    P.prepareLens(plan);
    for (let i = 0; i < 900 && !P.lensReady(plan); i++) await new Promise((r) => setTimeout(r, 100));
    return P.lensReady(plan);
  };
  out.comp = {};
  const plans = { tunnel: 23, echo: 24, mosaic: 25, type: 3, halftone: 12, kaleidoscope: 4, ikeda: 0, thermal: 1, colorsplit: 30, datamosh: 31, vhs: 32, prism: 33 };
  const webgpu = gpu.tier === 'webgpu';
  // on WebGL2 no lens composite is built: a forced one reports the full composite, a lens keeps the full one
  { P.forceVariant('lens'); await full('thermal', 'circle'); out.gl2 = { forced: P.variant, plans: P.lensReady([1, -1, -1]) }; P.forceVariant(null); }
  for (const [style, id] of webgpu ? Object.entries(plans) : []) {
    const plan = [id, -1, -1];
    P.forceVariant('full'); const f = await full(style, 'circle'); const fv = P.variant;
    P.forceVariant(null);
    const rdy = await ready(plan);
    const unforced = await full(style, 'circle'); const uv = P.variant;
    const off = await clean(style, 'circle'); const ov = P.variant;
    const later = []; for (let i = 0; i < 3; i++) { layers.draw(); later.push(P.variant); await tick(); } // lean stays, not one frame
    P.forceVariant('lens'); const l = await full(style, 'circle'); const lv = P.variant;
    P.forceVariant(null); const n = await full(style, 'circle'); const nv = P.variant;
    out.comp[style] = { diff: diff(f[1], l[1]), fv, lv, nv, rdy, changes: diff(off, f[1]), uv, ov, later };
    if (withShots) { out.comp[style].full = f[0].toDataURL('image/png'); out.comp[style].lens = l[0].toDataURL('image/png'); }
  }
  // the barcode accent beside a lens: the lens composite draws the strips too
  if (webgpu) {
    await full('thermal', 'circle'); await ready([1, -1, -1]);
    P.strengths.barcode.value = 1;
    P.forceVariant('full'); layers.draw(); const bf = grab(); await tick();
    P.forceVariant('lens'); layers.draw(); const blv = P.variant; const bl = grab(); await tick();
    P.forceVariant(null); P.strengths.barcode.value = 0;
    out.compBar = { diff: diff(bf[1], bl[1]), variant: blv };
  }
  // three lenses: slot by slot, each its own style
  if (!webgpu) { post.lens.want(0); out.csp = window.__vg.csp; return out; }
  await three(3);
  const plan3 = Array.from({ length: 3 }, (_, i) => (i === 0 ? post.lens.state.style : post.lens.slots[i - 1].style));
  await ready(plan3);
  P.forceVariant('full'); layers.draw(); const f3 = grab(); await tick();
  P.forceVariant('lens'); layers.draw(); const lv3 = P.variant; const l3 = grab(); await tick();
  P.forceVariant(null);
  out.comp3 = { diff: diff(f3[1], l3[1]), plan: plan3, variant: lv3 };
  post.lens.want(0);
  out.csp = window.__vg.csp;
  return out;
})"""

AHEAD = """(async (mode, seed) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const W = 320, H = 200;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed });
  layers.build(seed);
  const post = layers.list.find((l) => l.name === 'post');
  const P = post.post;
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed, calm: 0, colRate: 1, volume: .5 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const budget = { grit: true, bloom2: true, q: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' };
  const frame = (o = {}) => ({ t: 3, dt: 0, cam, u: { ...baseU }, budget, palette: ['#7fe0ff', '#ff7a4d'], seed, director, section: 'build', events: [], ...o });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let asked = 0;
  const prep = P.prepareLens.bind(P);
  P.prepareLens = (plan) => { asked++; return prep(plan); };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await sleep(150); }
  // node builds and render pipelines made from here on
  const nodes = gpu.renderer._nodes;
  let made = 0, pipes = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
  const backend = gpu.renderer.backend;
  const wasPipe = backend.createRenderPipeline.bind(backend);
  backend.createRenderPipeline = (...a) => { pipes++; return wasPipe(...a); };
  // the cold control: the chain is never handed the plan of the next pick (the live plan's own prepare stays)
  if (mode === 'cold') post.lens.next = new Int8Array(3).fill(-1);
  post.setEffectsOff([]); post.lens.reset(seed); post.lens.want(0);
  const out = { mode, tier: gpu.tier, ticks: 0, held: null, drawn: null, namedAt: -1, waited: 0, csp: window.__vg.csp, shown: false, lenses: 0 };
  const real = post.lens;
  const slots = [real.state, real.slots[0], real.slots[1]];
  const on = () => slots.some((x) => x.amt > 0.002);
  // the director's first pick comes on its first bar (nothing is named before a seed's first step): that lens runs its bars and
  // goes; the pick after it is the one named a bar ahead, and its first shown frame is the one measured. No event is given
  // (a beat's or a section's starts accents, which the lens composite leaves to the full one): the director counts a bar from
  // the time that passes (2.5 s at 120 bpm)
  // a lens that ends on a grid bar may be followed on that bar by the next (a rest of no steps): a new pick counts as a lens
  const keyOf = () => slots.map((x) => (x.on ? x.style + ':' + x.sd : '-')).join('|');
  let wasOn = false;
  let wasKey = '';
  for (let k = 0; k < 120 && !out.shown; k++) {
    const m0 = made, p0 = pipes;
    const t0 = performance.now();
    layers.update(frame({ dt: 0.5 }));
    const now = on();
    out.ticks = k + 1;
    const key = keyOf();
    if (now && (!wasOn || key !== wasKey)) {
      out.lenses++;
      if (out.lenses === 2) {
        layers.draw();
        out.ms = performance.now() - t0;
        out.builds = made - m0; out.pipelines = pipes - p0;
        out.variant = P.variant;
        out.drawn = slots.map((x) => (x.amt > 0.002 ? x.style : -1));
        out.shown = true;
        break;
      }
    }
    wasOn = now;
    wasKey = key;
    layers.draw();
    await sleep(150);
    const nx = Array.from(real.next);
    if (nx.some((v) => v >= 0)) {
      if (!out.held) out.namedAt = k;
      out.held = nx;
      // let the compile run in the queue (a bar's time on a device that compiles in one)
      for (let i = 0; i < 1200 && mode === 'ahead' && !P.lensReady(nx); i++) { out.waited++; await sleep(100); }
    } else out.held = null;
  }
  out.asked = asked;
  return out;
})"""


def poll(b, js, tag, limit=2400.0):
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


def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def run_cases(b, limit=1500.0):
    """The cases, started in the page and polled (a software renderer draws a frame in seconds)."""
    b.page("(() => { window.__lnDone = null; window.__lnErr = null; (" + CASES + ")(" + ('true' if SHOTS else 'false')
           + ").then((r) => { window.__lnDone = r; }, (e) => { window.__lnErr = String((e && e.stack) || e); });"
           " return 1; })()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page('window.__lnErr')
        if err:
            raise RuntimeError(err)
        got = b.page('window.__lnDone')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def cases(b, cell):
    got = run_cases(b)
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    for style, s in got['styles'].items():
        check(f'[{cell}] style {style}: full on, the picture changes', s['amt'] > 0.9 and s['diff'] > 0.5, s)
    for shape, s in got['shapes'].items():
        if shape == 'full':
            check(f'[{cell}] shape full: changes everywhere', s['inside'] > 1 and s['nOut'] == 0, s)
            continue
        check(f'[{cell}] shape {shape}: the lens draws inside its sdf and not outside it',
              s['nIn'] > 100 and s['nOut'] > 100 and s['inside'] > 1.5 and s['outside'] < 0.5
              and s['inside'] > 6 * max(s['outside'], 0.01), s)
    lk = got['looks']
    for pair, dv in lk['pair'].items():
        check(f'[{cell}] the look lenses {pair} draw different pictures', dv > 0.5, dv)
    check(f'[{cell}] colour split is not the older split style ({lk["vsSplit"]:.2f} apart)', lk['vsSplit'] > 1.0, lk['vsSplit'])
    print(f'info [{cell}] each look against the bare picture: {lk["bare"]}')
    check(f'[{cell}] each look is plainly visible in a full-frame lens (colour split and VHS more than 1.5 of 255 from the bare picture)',
          lk['bare']['colorsplit'] > 1.5 and lk['bare']['vhs'] > 1.5 and lk['bare']['datamosh'] > 1.5 and lk['bare']['prism'] > 1.5, lk['bare'])
    fx = lk['fx']
    check(f'[{cell}] datamosh reads the kept previous picture, and draws one tap of this frame while the chain keeps none: both change the picture, differently',
          fx['on'] == 1 and fx['off'] == 0 and fx['back'] == 1 and fx['onBare'] > 0.5 and fx['offBare'] > 0.5 and fx['onOff'] > 0.3, fx)
    k = got['ikeda']
    check(f'[{cell}] the pure Ikeda is black and white at half opacity at most (the scene through it)',
          k['pure'] == 1 and k['alpha'] <= 0.56 and k['hue'] <= 0.5 * k['bareHue'] + 10, k)
    check(f'[{cell}] the blended Ikeda keeps a hue (the palette) and the land', k['blendedHue'] > 20, k)
    check(f'[{cell}] the Ikeda moves between frames 1/30 s apart, its mean light steady',
          k['move'] > 25 and abs(k['m1'] - k['m2']) < 0.1 * max(k['m1'], 1), k)
    sl = got['slots']
    check(f'[{cell}] lenses:3 keeps slots 2 and 3 on, drawn on top of the first (the picture changes)',
          all(x['on'] and x['amt'] > 0.9 for x in sl['states']) and sl['three'] > 0.5, sl)
    # a build at rung 2 starts one extra, at rung 1 none (red if extras kept starting past the rung: rung1 would
    # then differ from one lens); a rung given up while extras run cuts none (red if cut at once: kept would equal
    # the one-lens picture), and after they end none starts again (red if one restarts: after would differ)
    check(f'[{cell}] past the lenses rung no new extra starts: rung 2 builds one extra, rung 1 none',
          0.2 < sl['two'] and sl['upTo2'] > 0.1 and sl['rung1'] < 0.3, sl)
    check(f'[{cell}] a rung given up lets the running extras draw on until they end, then none starts',
          all(sl['keptOn']) and sl['kept'] < 0.3 and sl['keptVsOne'] > 0.5
          and not any(sl['afterOn']) and sl['after'] < 0.3, sl)
    ac = got['accent']
    check(f'[{cell}] the barcode accent draws at the sides beside a running lens, and leaves the middle to it',
          ac['sides'] > 20 and ac['middle'] < 0.5, ac)
    for style, c in got['comp'].items():
        check(f'[{cell}] the lens composite draws style {style} as the full composite does',
              c['fv'] == 'full' and c['lv'] == 'lens' and c['rdy'] and c['diff'] < 0.6 and c['changes'] > 0.3, c)
        check(f'[{cell}] with only the {style} lens in force and its composite compiled, the lens composite draws',
              c['nv'] == 'lens' and c['uv'] == 'lens', c)
        check(f'[{cell}] the moment the {style} lens is off (nothing else in force) the lean composite draws, not the full one',
              c['ov'] == 'lean' and c['later'] == ['lean'] * 3, c)
        if SHOTS and 'full' in c:
            os.makedirs(SHOTS, exist_ok=True)
            for kind in ('full', 'lens'):
                with open(f'{SHOTS}/lens-{engine}-{cell}-{style}-{kind}-composite.png', 'wb') as f:
                    f.write(base64.b64decode(c[kind].split(',')[1]))
    if cell == 'webgpu':
        cb = got['compBar']
        check(f'[{cell}] the lens composite draws the barcode accent beside a lens as the full composite does',
              cb['diff'] < 0.6 and cb['variant'] == 'lens', cb)
    check(f'[{cell}] lens composites are built on WebGPU only: a forced lens reports the full composite on WebGL2',
          got['gl2']['forced'] == 'lens' if cell == 'webgpu' else
          (got['gl2']['forced'] == 'full' and not got['gl2']['plans'] and not got['comp']), got['gl2'])
    if cell == 'webgpu':
        c3 = got['comp3']
        check(f'[{cell}] the lens composite draws three lenses as the full composite does',
              c3['diff'] < 0.8 and c3['variant'] == 'lens', c3)
    bg = got['budget']
    check(f'[{cell}] the grit step takes the lens off', bg['lens'] > 1 and bg['dropped'] < 0.3, bg)
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        for style, s in got['styles'].items():
            with open(f'{SHOTS}/lens-{engine}-{cell}-{style}.png', 'wb') as f:
                f.write(base64.b64decode(s['png'].split(',')[1]))
            print('still', f'{SHOTS}/lens-{engine}-{cell}-{style}.png')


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


def ahead_cell(cell):
    """The next lens made ahead, WebGPU only (the lens composite is never built on WebGL2: the 1.2 cases hold that): a browser of
    its own for each mode (programs are cached by shader code), one read each."""
    d = common.Daemon('gungnir2-v2', host='fake')
    reads = {}
    found = []
    try:
        for mode in ('cold', 'ahead'):
            bm = make(cell)
            try:
                bm.goto(f'{d.url}?theme=paper&vg-debug=atmo:none', settle=1.0)
                bm.page(BOOT)
                reads[mode] = poll(bm, AHEAD + f"('{mode}', {AHEAD_SEED})", 'ahead' + mode)
                found += list(bm.page('window.__vg.logs') or []) + [f'csp: {c}' for c in bm.page('window.__vg.csp') or []]
                errs = bm.errors if engine == 'chromium' else bm.collect_errors()
                found += [e for e in errs if 'favicon' not in e]
            finally:
                bm.close()
    finally:
        d.stop()
    cold, ahead = reads['cold'], reads['ahead']
    for mode, r in reads.items():
        print(f'info [{cell}] {mode}: first shown frame after {r["ticks"]} updates, {r["ms"]:.0f} ms, {r["builds"]} node builds, '
              f'{r["pipelines"]} new pipelines, variant {r["variant"]}, held plan {r["held"]}, drawn plan {r["drawn"]}, asked {r["asked"]}, '
              f'named at update {r["namedAt"]}, {r["waited"]} polls waiting')
    check(f'[{cell}] the_next_lens_is_made_ahead: a lens is picked by the director in both runs, not forced', cold['shown'] and ahead['shown'], reads)
    check(f'[{cell}] the_next_lens_is_made_ahead: the first shown frame builds no node and creates no pipeline, with or without the prepare '
          f'(builds {cold["builds"]}/{ahead["builds"]}, pipelines {cold["pipelines"]}/{ahead["pipelines"]})',
          cold['builds'] == 0 and ahead['builds'] == 0 and cold['pipelines'] == 0 and ahead['pipelines'] == 0, reads)
    check(f'[{cell}] the_next_lens_is_made_ahead: the plan was named before the pick and is the plan drawn, and its lens composite draws from the first shown frame '
          f'(named at update {ahead["namedAt"]} of {ahead["ticks"]}, held {ahead["held"]}, drawn {ahead["drawn"]}, variant {ahead["variant"]})',
          ahead['namedAt'] >= 0 and ahead['namedAt'] < ahead['ticks'] - 1 and ahead['held'] == ahead['drawn'] and ahead['variant'] == 'lens', ahead)
    check(f'[{cell}] the_next_lens_is_made_ahead: without the prepare (nothing handed over) the first frames draw the full composite until the lens composite compiles '
          f'(variant {cold["variant"]}, held {cold["held"]})', cold['variant'] == 'full' and cold['held'] is None, cold)
    check(f'[{cell}] the_next_lens_is_made_ahead: no console error or warning, no CSP violation, no page error', found == [], found[:4])


ONLY = os.environ.get('LENS_CASES', '')  # 'ahead': the made-ahead case alone (a debugging aid)
for cell in CELLS:
    if ONLY != 'ahead':
        one_cell(cell)
    if cell == 'webgpu':
        ahead_cell(cell)
print(f'voidgarden_lens.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
