# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's fx layers in a browser: the beacons (compute-written instance data, placed
on a terrain handed in), eruptions and sparks in compute, and the post chain on a RenderPipeline.
A cell is one engine at one tier (Chromium: stock is WebGL2, the four SwiftShader flags give WebGPU;
Firefox: stock is WebGL2, the `dom.webgpu.enabled` pref gives WebGPU). The pixel cases are statistics
of the canvas read in the draw's own task, never golden images and never a frame rate.
  the_materials_compile                 `gpu.compile` of the scene and a draw through the chain: no error or warning
  the_beacons_draw_and_the_switch_clears  beacons on: lit pixels in their region; off: fewer
  the_beacons_move_with_the_groove      a kick of 0 against 1 changes the readback
  the_new_beacon_kinds_draw             each kept kind (lasers, towers, arcs, spots, pillars) writes beams and changes the picture; the pillars' beam length and base range quiet against loud
  the_marks_draw_and_shed                a forced beat + a horizon moment change the picture against marks off; grit=false equals off
  the_title_draws_and_sheds              a forced vj-title shows lights or letters ahead of the camera and changes the picture against marks off; grit=false equals off
  the_objects_draw_and_shed              a kept black hole (shadow body, lens aimed) changes the picture against objects off; grit=false equals off
  each_post_effect_changes_the_picture  strength 0 against 1 of every effect changes the readback; one render twice is equal
  the_budget_drops_grit_then_bloom2     the grit step and the bloom's second octave change the readback
  the_haze_follows_the_changed_path     u.haze 0 against 1: the strength and the readback
  the_resting_composite_is_lean         the lean composite draws the full one's picture at rest (2/255), and a
                                        strength in force draws the full one at once (and it stays while the latch holds)
  an_eruption_lands_on_the_terrain      landed particles within 0.05 of the height the scene lands them on (its heights table)
  sparks_leave_on_a_hit                 a kick event puts live sparks in the pool
  the_accents_are_gated                 a drop's entry fires an accent in Full and none in Calm
Usage: python3 voidgarden_fx.py chromium|firefox [webgl2,webgpu]"""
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


CASES = """(async (shotNames) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { EFFECTS } = await import(base + 'tsl/post.js');
  const W = 640, H = 400;
  const out = {};
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  // the air (haze and shafts) has its own check (voidgarden_atmosphere.py): the pixel counts here are the beacons' own
  const air = layers.list.find((l) => l.name === 'shafts'); air.force('off'); air.forceHaze('off');
  out.tier = gpu.tier;
  // the land layer's build sets the context's terrain: the ground an eruption lands on is that one
  layers.build(7); const terrain = layers.ctx.terrain;
  const bl = layers.list.find((l) => l.name === 'beacons');
  const post = layers.list.find((l) => l.name === 'post');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const cam = (z = 0) => ({ x: 0, y: 7, z, lookX: 26, lookY: 4, lookZ: z - 34, fov: 55, roll: 0, aspect: W / H, dist: 1 });
  const budget = { grit: true, bloom2: true, q: 1 };
  const director = (kick) => ({ groove: { kick, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' });
  const frame = (o = {}) => ({ t: 3, dt: 0.05, cam: cam(), u: { ...baseU, ...(o.u || {}) }, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director: director(0.5), section: 'build', ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const lit = (px, x0 = 0, x1 = W) => { let n = 0; for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; if (px[i] + px[i + 1] + px[i + 2] > 120) n++; } return n; };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  // a render of one frame with `set` applied to the chain's strengths after the frame's update
  const shot = async (f, set = null, name = null) => {
    layers.update(f); if (set) set(); layers.draw(); const g = grab();
    await new Promise((r) => setTimeout(r, 0)); return g[1];
  };
  const warm = async () => { for (let i = 0; i < 3; i++) { await shot(frame({ t: 3 + i * .05 })); await new Promise((r) => setTimeout(r, 150)); } };
  // the materials compile, the chain draws (an update first: the land's terrain cache makes its
  // textures there, and the land's shader reads them)
  layers.update(frame({ t: 3 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  await warm();
  out.compiled = true;
  // beacons and the switch
  const m = bl.state.members[0];
  const aim = { x: m.x - 20, y: m.y + 6, z: m.z + 30, lookX: m.x, lookY: m.y + 4, lookZ: m.z, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const on = await shot(frame({ cam: aim }), null, 'valley');
  layers.setOff(['beacons']); const off = await shot(frame({ cam: aim })); layers.setOff([]);
  out.beacons = { on: lit(on), off: lit(off), diff: diff(on, off) };
  // the groove
  const k0 = await shot(frame({ director: director(0) })); const k1 = await shot(frame({ director: director(1) }));
  out.groove = { diff: diff(k0, k1) };
  // the new kinds, each kept on by name: they draw, their beams are written, and the pillars'
  // whole beam (base and top) moves over a wide range between quiet and loud music
  const rdb = async (b) => new Float32Array(await gpu.renderer.getArrayBufferAsync(b.value));
  // the beam slots in order (all = every slot, else only the ones with a length over 1)
  const beamsOf = async (all = false) => { const s = await rdb(bl.buffers.beamS), e = await rdb(bl.buffers.beamE); const o = [];
    for (let i = 0; i < s.length / 4; i++) { const l = Math.hypot(e[i*4]-s[i*4], e[i*4+1]-s[i*4+1], e[i*4+2]-s[i*4+2]);
      if (all || l > 1) o.push({ len: l, base: s[i*4+1], top: e[i*4+1] }); } return o; };
  out.kinds = {};
  for (const name of ['lasers', 'towers', 'arcs', 'spots', 'pillars']) {
    bl.force(name);
    const mm = bl.state.members[0];
    const aimK = { x: mm.x - 20, y: mm.y + 12, z: mm.z + 30, lookX: mm.x, lookY: mm.y + 6, lookZ: mm.z, fov: 70, roll: 0, aspect: W / H, dist: 1 };
    // the pair is one state with the layer on and off: the first step places the kind, a still (step 0: the hero snaps
    // to its still state) is drawn once unrecorded, then both shots are stills of the same frame (the sphere's
    // fade and the groove between two stepped frames moved the lit count by more than a thin kind adds)
    const still = () => frame({ cam: aimK, director: director(1), dt: 0 });
    await shot(frame({ cam: aimK, director: director(1) })); await shot(still());
    const onK = await shot(still());
    const bs = await beamsOf();
    layers.setOff(['beacons']); const offK = await shot(still()); layers.setOff([]);
    out.kinds[name] = { members: bl.state.members.length, on: lit(onK), off: lit(offK), diff: diff(onK, offK), beams: bs.length, maxLen: Math.max(0, ...bs.map((b) => b.len)) };
  }
  // pillars: quiet against loud
  const quiet = (kick, energy) => frame({ director: { groove: { kick, snare: 0.2, hat: 0.1, energy, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' } });
  await shot(quiet(0.05, 0.1)); await shot(quiet(0.05, 0.1)); const bq = await beamsOf(true);
  await shot(quiet(1, 1)); await shot(quiet(1, 1)); const bl2 = await beamsOf(true);
  const mx = (a, k) => Math.max(...a.map((b) => b[k])), mn = (a, k) => Math.min(...a.map((b) => b[k]));
  out.pillarRange = { quietLen: mx(bq, 'len'), loudLen: mx(bl2, 'len'), quietBase: mn(bq, 'base'), loudBase: mx(bl2, 'base'),
    // the same beam's base, quiet against loud (a slot with a beam in both)
    lift: Math.max(0, ...bq.map((b, i) => (b.len > 1 && bl2[i].len > 1 ? bl2[i].base - b.base : 0))) };
  bl.force(null);
  // the live scene places the world on show: world 3's kinds while it shows, world 0's again for a still
  const { worldKinds } = await import(base + 'layers/beacons.js');
  await shot(frame({ director: { ...director(0.5), world: 3 } })); const wk3 = bl.state.kinds.slice();
  await shot(frame()); const wk0 = bl.state.kinds.slice();
  out.world = { k3: wk3, want3: worldKinds(7, 3), k0: wk0, want0: worldKinds(7, 0) };
  // each effect, 0 against 1; a first frame for the datamosh's previous picture
  out.effects = {};
  const effFrame = (z) => frame({ cam: cam(z), dt: 0 });
  const twice = async (name, v) => { await shot(effFrame(0)); return shot(effFrame(-3), () => { post.post.strengths[name].value = v; }); };
  const base0 = {};
  for (const name of EFFECTS) {
    const zero = (n) => { for (const e of EFFECTS) post.post.strengths[e].value = (e === n ? 1 : (e === 'bloom' || e === 'grain' ? 0 : 0)); post.post.setDof(n === 'dof', 12); };
    await shot(effFrame(0), () => zero(null));
    const a = await shot(effFrame(-3), () => zero(null));
    await shot(effFrame(0), () => zero(null));
    const a2 = await shot(effFrame(-3), () => zero(null));
    await shot(effFrame(0), () => zero(name));
    const b = await shot(effFrame(-3), () => zero(name));
    out.effects[name] = { diff: diff(a, b), again: diff(a, a2) };
  }
  // the budget
  const full = await shot(frame()); 
  const noGrit = await shot(frame({ budget: { grit: false, bloom2: true, q: 1 } }));
  const noBloom2 = await shot(frame({ budget: { grit: false, bloom2: false, q: 1 } }));
  out.budget = { grit: diff(full, noGrit), bloom2: diff(noGrit, noBloom2), gritLevel: post.levels().strengths.grain };
  // the edge smoothing: the same still with none, with the edge pass (FXAA) and, on WebGPU, with SMAA, each against the still drawn
  // at twice the size and box-filtered down (the supersampled picture the smoothing approaches): the mean luma error on the pixels
  // within 1 px of an edge of the unsmoothed picture, and the brightness the smoothing keeps
  {
    const P2 = post.post;
    const aaFrame = (b) => frame({ cam: cam(-6), dt: 0, budget: b });
    const lum = (px, i) => 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    const mean2 = (px) => { let t = 0; for (let i = 0; i < px.length; i += 4) t += lum(px, i); return t / (W * H); };
    const grabAt = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return x.getImageData(0, 0, w, h).data; };
    // the centre (the VU slab's hairline light bars and its glass) is off: thin one-pixel lines are where the edge pass is
    // farther from the supersampled still than none is, and the slab has its own checks
    layers.setOff(['hero']);
    const bBase = { grit: true, bloom2: true, q: 1 };
    const bNone = { ...bBase, fxaa: false, smaa: false };
    const bFx = { ...bBase, fxaa: true, smaa: false };
    const bSm = { ...bBase, fxaa: true, smaa: true, smaaable: true };
    await shot(aaFrame(bNone)); const aNone = await shot(aaFrame(bNone)); const lvOff = P2.aaLevel;
    await shot(aaFrame(bFx)); const aFx = await shot(aaFrame(bFx)); const lvFx = P2.aaLevel;
    const none = await shot(aaFrame(budget)); const lvNone = P2.aaLevel;
    // SMAA: loaded, compiled and both lookup textures decoded (until then the edge pass draws)
    let aSm = null; let lvSm = null; let smaaDrawn = false; let waited = 0;
    if (gpu.tier === 'webgpu') {
      for (; waited < 240; waited++) { await shot(aaFrame(bSm)); if (P2.smaa.ready) break; await new Promise((r) => setTimeout(r, 500)); }
      aSm = await shot(aaFrame(bSm)); lvSm = P2.aaLevel; smaaDrawn = P2.smaa.drawn;
    }
    // the reference: the still at twice the size, 2x2 box-filtered (the budget with the smoothing shed, as the unsmoothed picture)
    gpu.size(2 * W, 2 * H);
    await shot(aaFrame(bNone));
    layers.update(aaFrame(bNone)); layers.draw();
    const big = grabAt(2 * W, 2 * H); // in the task of the draw: the canvas is read before it is presented
    gpu.size(W, H);
    await shot(aaFrame(bNone));
    const ref = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let t = 0; for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) t += lum(big, ((2 * y + dy) * 2 * W + 2 * x + dx) * 4);
      ref[y * W + x] = t / 4;
    }
    layers.setOff([]);
    // the edge band: a luma step over 24/255 to a neighbour of the unsmoothed picture, grown by one pixel
    const edge = new Uint8Array(W * H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const l = lum(aNone, (y * W + x) * 4);
      if (Math.abs(l - lum(aNone, (y * W + x + 1) * 4)) > 24 || Math.abs(l - lum(aNone, (y * W + x - 1) * 4)) > 24
        || Math.abs(l - lum(aNone, ((y + 1) * W + x) * 4)) > 24 || Math.abs(l - lum(aNone, ((y - 1) * W + x) * 4)) > 24) edge[y * W + x] = 1;
    }
    const band = new Uint8Array(W * H); let bandN = 0;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      let hit = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) hit |= edge[(y + dy) * W + x + dx];
      if (hit) { band[y * W + x] = 1; bandN++; }
    }
    const err = (px) => { let t = 0; for (let i = 0; i < W * H; i++) if (band[i]) t += Math.abs(lum(px, i * 4) - ref[i]); return t / Math.max(1, bandN); };
    out.aa = {
      refMean: ref.reduce((t, v) => t + v, 0) / (W * H),
      lvOff, lvFx, lvNone, lvSm, smaaDrawn, waited, bandPx: bandN, errNone: err(aNone), errFxaa: err(aFx), errSmaa: aSm ? err(aSm) : null,
      meanNone: mean2(aNone), meanFxaa: mean2(aFx), meanSmaa: aSm ? mean2(aSm) : null, diffFxaa: diff(aNone, aFx), diffSmaa: aSm ? diff(aNone, aSm) : null,
      noneSame: diff(none, aNone), smaa: gpu.tier === 'webgpu' ? P2.smaa : null,
    };
  }
  // the haze
  const h0 = await shot(frame({ u: { haze: 0 } })); const l0 = post.levels().strengths.haze;
  const h1 = await shot(frame({ u: { haze: 1 } })); const l1 = post.levels().strengths.haze;
  out.haze = { l0, l1, diff: diff(h0, h1) };
  // the resting composite: the lean one draws the same picture at rest, and the first render with an
  // effect in force draws the full one
  const P = post.post;
  const rest = frame({ cam: cam(-6), dt: 0 });
  // nothing in force (the lens director or an accent could hold one on its own)
  const still = () => { for (const e of ['haze', 'vhs', 'mosh', 'sort', 'barcode', 'dither', 'lens']) P.strengths[e].value = 0; P.uniforms.lens.more.value = 0; };
  for (let i = 0; i < 2; i++) await shot(rest, still);
  P.forceVariant('full'); const fullPx = await shot(rest, still);
  P.forceVariant('lean'); const leanPx = await shot(rest, still);
  P.forceVariant(null);
  let restWorst = 0; for (let i = 0; i < fullPx.length; i += 4) for (let c = 0; c < 3; c++) restWorst = Math.max(restWorst, Math.abs(fullPx[i + c] - leanPx[i + c]));
  const busy = await shot(rest, () => { P.strengths.vhs.value = 1; }); const busyVariant = P.variant;
  const after = await shot(rest, still); const afterVariant = P.variant;
  out.rest = { same: diff(fullPx, leanPx), worst: restWorst, busyVariant, afterVariant, busy: diff(leanPx, busy) };
  // an eruption on the terrain
  const rd = async (b) => new Float32Array(await gpu.renderer.getArrayBufferAsync(b.value));
  // an eruption lands where the heights table puts it (the terrain read on a 1-unit grid, bilinear, as
  // the compute pass reads it): the check compares with that, within 0.05, not with the terrain between
  // the cells, which the table is up to a few tenths off by design on the real land
  const { BEACON, POOLS } = await import(base + 'layers/beacons.js');
  const patch = { x: 10, z: -40 };
  // the table is made here from the terrain, not by the scene's own helper: a ground the scene makes
  // flat or off-centre is then a difference
  const nT = BEACON.tableCells, table = new Float32Array(nT * nT);
  for (let iz = 0; iz < nT; iz++) for (let ix = 0; ix < nT; ix++) {
    table[iz * nT + ix] = terrain.height(patch.x - (nT * BEACON.tableStep) / 2 + ix * BEACON.tableStep,
      patch.z - (nT * BEACON.tableStep) / 2 + iz * BEACON.tableStep); }
  const landsAt = (x, z) => { const n = BEACON.tableCells;
    const gx = Math.min(n - 1.001, Math.max(0, (x - patch.x) / BEACON.tableStep + n / 2));
    const gz = Math.min(n - 1.001, Math.max(0, (z - patch.z) / BEACON.tableStep + n / 2));
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz;
    const h = (a, b) => table[(iz + b) * n + ix + a];
    return (h(0, 0) * (1 - fx) + h(1, 0) * fx) * (1 - fz) + (h(0, 1) * (1 - fx) + h(1, 1) * fx) * fz; };
  bl.erupt(patch.x, patch.z);
  for (let i = 0; i < 90; i++) layers.update(frame({ dt: 0.05 }));
  const pos = await rd(bl.buffers.ePos), vel = await rd(bl.buffers.eVel);
  let landed = 0, worst = 0;
  for (let i = 0; i < pos.length / 4; i++) if (vel[i * 4 + 3] === 1) { landed++; worst = Math.max(worst, Math.abs(pos[i * 4 + 1] - landsAt(pos[i * 4], pos[i * 4 + 2]))); }
  // an eruption owns one quarter of the pool, and a particle whose life ends in the air never lands
  out.erupt = { landed, worst, slice: Math.floor(POOLS.eruptions / POOLS.slices) };
  // sparks on a kick
  layers.update(frame({ dt: 0.05, events: [{ type: 'kick', amp: 1 }] })); layers.update(frame({ dt: 0.05 }));
  const sp = await rd(bl.buffers.sPos);
  let live = 0; for (let i = 0; i < sp.length / 4; i++) if (sp[i * 4 + 3] > 0) live++;
  out.sparks = { live };
  // the accents behind the gate
  const levelsSum = () => { const a = post.accents.levels(); return a.barcode + a.mosh + a.vhs + a.sort + a.flare; };
  layers.update(frame({ t: 20, dt: 0.1, events: [{ type: 'section', section: 'drop' }], section: 'drop' }));
  layers.update(frame({ t: 20.1, dt: 0.1, section: 'drop' }));
  out.accentFull = levelsSum();
  for (let i = 0; i < 6; i++) layers.update(frame({ t: 21 + i * 3, dt: 3, section: 'drop' }));
  layers.update(frame({ t: 40, dt: 0.1, events: [{ type: 'section', section: 'drop' }], section: 'drop', u: { calm: 1 } }));
  layers.update(frame({ t: 40.1, dt: 0.1, section: 'drop', u: { calm: 1 } }));
  out.accentCalm = levelsSum();
  // the spectral light: a cluster of that mode is as bright as the slice of the spectrum is loud
  const sm = bl.state.members.find((x) => x.lm === 2 && x.kind !== 4);
  if (sm) {
    const saim = { x: sm.x - 12, y: sm.y + 5, z: sm.z + 18, lookX: sm.x, lookY: sm.y + 3, lookZ: sm.z, fov: 55, roll: 0, aspect: W / H, dist: 1 };
    const spectrum = (v) => layers.ctx.audio.set({ bins: new Float32Array(64).fill(v) });
    spectrum(0); const quiet = await shot(frame({ cam: saim, dt: 0 }));
    spectrum(1); const loud = await shot(frame({ cam: saim, dt: 0 }));
    spectrum(0);
    out.spectral = { diff: diff(quiet, loud) };
  } else out.spectral = null;
  // a seed's start reads nothing the live frames left
  const target = gpu.target(160, 100);
  layers.build(7); layers.update(frame({ dt: 0 })); const r1 = await layers.readStats(target);
  for (let i = 0; i < 12; i++) layers.update(frame({ dt: 0.1, events: [{ type: 'kick' }, { type: 'peak', flash: true }] }));
  layers.build(7); layers.update(frame({ dt: 0 })); const r2 = await layers.readStats(target);
  out.repro = { same: JSON.stringify(r1) === JSON.stringify(r2), lit: r1.lit };
  // the night ground through the chain: the noise stays about one 8-bit step wide
  layers.setOff(layers.list.map((l) => l.name).filter((n) => n !== 'post'));
  await shot(frame({ dt: 0 }));
  const night = await shot(frame({ dt: 0 }));
  const chan = []; for (let y = 120; y < 280; y++) for (let x = 200; x < 440; x++) chan.push(night[(y * W + x) * 4 + 1]);
  chan.sort((a, b) => a - b);
  const med = chan[chan.length >> 1];
  out.night = { median: med, p01: chan[Math.floor(chan.length * 0.01)] - med, p99: chan[Math.floor(chan.length * 0.99)] - med };
  layers.setOff([]);
  // the fade is applied once, by each material: with the chain on, half a fade reads about half
  const mean = (px) => { let t = 0; for (let i = 0; i < px.length; i += 4) t += px[i] + px[i + 1] + px[i + 2]; return t / (W * H * 3); };
  const f1 = await shot(frame({ cam: aim, dt: 0, u: { fade: 1 } }));
  const f5 = await shot(frame({ cam: aim, dt: 0, u: { fade: 0.5 } }));
  out.fade = { full: mean(f1), half: mean(f5) };
  // the marks: a forced beat and a horizon moment (a section's change) over the same state, against
  // the layer switched off; the effects rung (grit false) takes the layer whole and matches off
  {
    const mk = layers.list.find((l) => l.name === 'marks');
    const bands = new Float32Array(240); for (const i of [60, 90, 120]) bands[i] = 1;
    const live = { running: true, silent: false, bands: { left: bands, right: bands }, features: { l: .8, r: .6, loud: .6 } };
    const mz = 0, mcam = (z) => ({ x: terrain.riverX(z), y: 9, z, lookX: terrain.riverX(z - 60), lookY: 6, lookZ: z - 60, fov: 55, roll: 0, aspect: W / H, dist: 1 });
    let tt = 40, zz = mz;
    const mframe = (o = {}) => frame({ t: tt, dt: 0.1, cam: mcam(zz), live, ...o });
    layers.build(7);
    layers.update(mframe({ events: [{ type: 'beat', beat: 1, bpm: 120 }, { type: 'section', section: 'build' }] }));
    for (let i = 0; i < 25; i++) { tt += 0.1; zz -= 1; layers.update(mframe({ events: [] })); }
    const n = { ...mk.probe().shown };
    const still = (o = {}) => { layers.update(mframe({ dt: 0, ...o })); layers.draw(); return grab()[1]; };
    await still(); await new Promise((r) => setTimeout(r, 0));
    const with_ = await still();
    layers.setOff(['marks']); const without = await still(); layers.setOff([]);
    const shed = await still({ budget: { grit: false, bloom2: false, q: 1 } });
    const hidden = { visible: mk.object.visible, shedLights: mk.probe().shown.lights };
    layers.setOff(['marks']); const offGrit = await still({ budget: { grit: false, bloom2: false, q: 1 } }); layers.setOff([]);
    out.marks = { lights: n.lights, glyphs: n.glyphs, diff: diff(with_, without), shed: diff(shed, offGrit), ...hidden };
  }
  // the title: a forced vj-title event shows the track's title inside the world (lights or letters
  // ahead of the camera) and changes the picture against the layer off; the effects rung takes it
  {
    const mk = layers.list.find((l) => l.name === 'marks');
    const bands = new Float32Array(240); for (const i of [60, 90, 120]) bands[i] = 1;
    const live = { running: true, silent: false, bands: { left: bands, right: bands }, features: { l: .8, r: .6, loud: .6 } };
    // the camera flies the flight line the plan places by (the ground forms move the river off it: seed 11's river is
    // 165 u away from the line, and a camera on the river looks away from the letters)
    layers.build(11);
    const tw = layers.ctx.terrain, line = (z) => (tw.flightX ?? tw.riverX)(z);
    const mcam = (z) => ({ x: line(z), y: 9, z, lookX: line(z - 60), lookY: 6, lookZ: z - 60, fov: 55, roll: 0, aspect: W / H, dist: 1 });
    let tt = 80, zz = 0;
    const track = { headline: 'Cafe Del Mar', artist: 'Title Check' };
    const mframe = (o = {}) => frame({ t: tt, dt: 0.1, cam: mcam(zz), live, track, ...o });
    layers.update(mframe({ events: [{ type: 'vj-title' }] }));
    for (let i = 0; i < 25; i++) { tt += 0.1; zz -= 1; layers.update(mframe({ events: [] })); }
    const title = mk.probe().plan.state.title;
    const wrote = { ...title.wrote }, on = title.on, form = title.form;
    // the stills look at the title (the plan's place: ahead of the camera, beside the line, on the seed's side)
    const aim = { ...mcam(zz), lookX: title.x, lookY: title.y, lookZ: title.z };
    const still = (o = {}) => { layers.update(mframe({ dt: 0, events: [], cam: aim, ...o })); layers.draw(); return grab()[1]; };
    await still(); await new Promise((r) => setTimeout(r, 0));
    const with_ = await still();
    layers.setOff(['marks']); const without = await still(); layers.setOff([]);
    // the first frames after a new seed's land is started from rest and after a budget change draw a little differently from the
    // ones that follow (stills in a row differ by up to 3000 px for a dozen frames, then not at all), so each of the two shed stills
    // is read after 30 of the same
    const SHED = { budget: { grit: false, bloom2: false, q: 1 } };
    for (let i = 0; i < 30; i++) await still(SHED);
    const shed = await still(SHED);
    const shedOn = mk.probe().plan.state.title.on;
    layers.setOff(['marks']); for (let i = 0; i < 30; i++) await still(SHED);
    const offGrit = await still(SHED); layers.setOff([]);
    out.title = { on, form, wrote, diff: diff(with_, without), shed: diff(shed, offGrit), shedOn };
  }
  // the objects: a kept black hole (a shaded shadow, the lens pulled in around it) over the same
  // state, against the layer switched off; the effects rung takes the layer whole
  {
    const ob = layers.list.find((l) => l.name === 'objects');
    const oz = 0, ocam = (z) => ({ x: terrain.riverX(z), y: 9, z, lookX: terrain.riverX(z - 60), lookY: 12, lookZ: z - 60, fov: 55, roll: 0, aspect: W / H, dist: 1 });
    let tt = 60, zz = oz;
    const oframe = (o = {}) => frame({ t: tt, dt: 0.1, cam: ocam(zz), ...o });
    layers.build(7);
    ob.probe().plan.force('blackhole', true);
    for (let i = 0; i < 60; i++) { tt += 0.1; zz -= 0.5; layers.update(oframe({ events: [] })); }
    const n = { ...ob.probe().shown };
    const lens = { ...ob.probe().lensHole };
    let holeQuad = 0; ob.object.traverse((c) => { if (c.name === 'blackhole-quad') holeQuad = c.count; });
    const still = (o = {}) => { layers.update(oframe({ dt: 0, ...o })); layers.draw(); return grab()[1]; };
    await still(); await new Promise((r) => setTimeout(r, 0));
    const with_ = await still();
    layers.setOff(['objects']); const without = await still(); layers.setOff([]);
    const shed = await still({ budget: { grit: false, bloom2: false, q: 1 } });
    const hidden = { visible: ob.object.visible, shedLights: ob.probe().shown.lights, shedHole: ob.probe().lensHole.on };
    layers.setOff(['objects']); const offGrit = await still({ budget: { grit: false, bloom2: false, q: 1 } }); layers.setOff([]);
    out.objects = { lights: n.lights, bodies: n.bodies, holeQuad, lens, diff: diff(with_, without), shed: diff(shed, offGrit), ...hidden };
    ob.probe().plan.force(null);
  }
  out.csp = window.__vg.csp;
  for (const n of shotNames) { /* stills */ }
  return out;
})"""

STILLS = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const W = 1280, H = 800;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  const terrain = { height: (x, z) => Math.max(0, 3 + 0.08 * x + 1.5 * Math.sin(z / 6) + 0.8 * Math.cos(x / 5) - 2), riverX: (z) => 4 * Math.sin(z / 40) };
  layers.ctx.terrain = terrain; layers.build(7);
  const bl = layers.list.find((l) => l.name === 'beacons');
  const u = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const out = {};
  const sections = [['intro', 0.1, 0.3, -20], ['build', 0.4, 0.6, -150], ['drop', 0.9, 0.9, -320]];
  for (const [section, kick, energy, z] of sections) {
    const cam = { x: 0, y: 7, z, lookX: 14, lookY: 4, lookZ: z - 34, fov: 55, roll: 0, aspect: W / H, dist: 1 };
    const events = section === 'drop' ? [{ type: 'section', section: 'drop' }, { type: 'kick', amp: 1 }] : [];
    for (let i = 0; i < 12; i++) {
      layers.update({ t: 3 + i * .05, dt: 0.15, cam, u: { ...u, time: 3 + i * .15, gt: 3 + i * .15, peak: i === 0 && section === 'drop' ? 1 : 0 }, budget: { grit: true, bloom2: true, q: 1 }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, section,
        director: { groove: { kick, snare: 0.3, hat: 0.2, energy, bar: 0.3, down: 0.2 }, beat: 20 + i * 0.1, bpm: 120, hits: [3, 1, 0], section }, events: i === 0 ? events : [] });
      layers.draw();
      if (i % 4 === 3 && i < 11) await new Promise((r) => setTimeout(r, 250));
    }
    const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(canvas, 0, 0);
    out[section] = c.toDataURL('image/png');
  }
  return out;
})()"""

# the same page set up, then only the new kinds (a page call of its own keeps each within the timeout)
STILLS_KINDS = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const W = 1280, H = 800;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  const terrain = { height: (x, z) => Math.max(0, 3 + 0.08 * x + 1.5 * Math.sin(z / 6) + 0.8 * Math.cos(x / 5) - 2), riverX: (z) => 4 * Math.sin(z / 40) };
  layers.ctx.terrain = terrain; layers.build(7);
  const bl = layers.list.find((l) => l.name === 'beacons');
  const u = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const out = {};
  // each new kind kept on by name, the camera on its first member, loud music
  for (const name of ['lasers', 'towers', 'arcs', 'spots']) {
    bl.force(name);
    const mm = bl.state.members[0];
    const cam = { x: mm.x - 20, y: mm.y + 10, z: mm.z + 34, lookX: mm.x, lookY: mm.y + 14, lookZ: mm.z, fov: 70, roll: 0, aspect: W / H, dist: 1 };
    for (let i = 0; i < 4; i++) {
      layers.update({ t: 3 + i * .05, dt: 0.15, cam, u: { ...u, time: 3 + i * .15, gt: 3 + i * .15 }, budget: { grit: true, bloom2: true, q: 1 }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7,
        director: { groove: { kick: 0.8, snare: 0.3, hat: 0.2, energy: 0.8, bar: 0.3, down: 0.2 }, beat: 20 + i * 0.25, bpm: 120, hits: [3, 1, 0], section: 'drop' } });
      layers.draw();
      await new Promise((r) => setTimeout(r, 120));
    }
    const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(canvas, 0, 0);
    out['kind-' + name] = c.toDataURL('image/png');
  }
  bl.force(null);
  return out;
})()"""


def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def run_cases(b, limit=900.0):
    """The page's cases, started in the page and polled: a software renderer draws the merged scene
    in seconds a frame, and one page call is cut off by the harness after 60 s (each shot gives the
    page's task queue a turn, so the polls are answered)."""
    b.page("(() => { window.__fxDone = null; window.__fxErr = null; (" + CASES + ")([]).then("
           "(r) => { window.__fxDone = r; }, (e) => { window.__fxErr = String((e && e.stack) || e); }); return 1; })()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page('window.__fxErr')
        if err:
            raise RuntimeError(err)
        got = b.page('window.__fxDone')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def cases(b, cell):
    got = run_cases(b)
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    check(f'[{cell}] the materials compile and the chain draws', got['compiled'])
    bc = got['beacons']
    # a crystal body and a soft beam also shade the bright sky behind them, so the lit count moves either way; the diff is the draw
    check(f'[{cell}] the beacons draw pixels, and the bisect switch removes them',
          abs(bc['on'] - bc['off']) > 200 and bc['diff'] > 0.05, bc)
    mk = got['marks']
    check(f'[{cell}] marks: a forced beat and a horizon moment draw (lights and letters) and change the picture against off',
          mk['lights'] > 0 and mk['glyphs'] > 0 and mk['diff'] > 0.003, mk)
    check(f'[{cell}] marks: the effects rung takes the layer whole and the picture equals off',
          mk['visible'] is False and mk['shedLights'] == 0 and mk['shed'] < mk['diff'] / 4, mk)
    ti = got['title']
    check(f'[{cell}] title: a forced title writes lights or letters inside the world and changes the picture against off',
          ti['on'] and ti['wrote']['lights'] + ti['wrote']['glyphs'] > 0 and ti['diff'] > 0.001, ti)
    check(f'[{cell}] title: the effects rung takes it and the picture equals off',
          ti['shedOn'] is False and ti['shed'] < ti['diff'] / 4, ti)
    ob = got['objects']
    check(f'[{cell}] objects: a kept black hole draws (its own quad: shadow, disk, stars), the lens is aimed and the picture changes against off',
          ob['lens']['on'] and ob['holeQuad'] == 1 and ob['diff'] > 0.002, ob)
    check(f'[{cell}] objects: the effects rung takes the layer and the lens whole and the picture equals off',
          ob['visible'] is False and ob['shedLights'] == 0 and ob['shedHole'] is False and ob['shed'] < ob['diff'] / 4, ob)
    check(f'[{cell}] the beacons move with the groove', got['groove']['diff'] > 0.02, got['groove'])
    for name, k in got['kinds'].items():
        check(f'[{cell}] beacon kind {name}: placed, its beams are written, and it draws against the beacons off',
              k['members'] > 0 and k['beams'] > 0 and k['maxLen'] > 5 and k['on'] >= k['off'] and k['diff'] > 0.01, k)
    pr = got['pillarRange']
    check(f'[{cell}] the pillars\' whole beam moves: loud music at least 3x the quiet length, the base lifted by 10+',
          pr['loudLen'] >= 3 * pr['quietLen'] and pr['lift'] >= 10, pr)
    wd = got['world']
    check(f'[{cell}] the live scene draws the kinds of the world on show; a frame with no world is world 0',
          wd['k3'] == wd['want3'] and wd['k0'] == wd['want0'] and wd['k3'] != wd['k0'], wd)
    for name, e in got['effects'].items():
        check(f'[{cell}] post effect {name}: strength 1 changes the picture, a repeat is far closer',
              e['diff'] > 0.01 and e['again'] < e['diff'] / 2, e)
    bg = got['budget']
    check(f'[{cell}] the grit step and then the bloom\'s second octave each change the picture',
          bg['grit'] > 0.01 and bg['bloom2'] > 0.005 and bg['gritLevel'] == 1, bg)
    aa = got['aa']
    print(f'edge smoothing [{cell}]', aa)
    check(f'[{cell}] the edge smoothing: the budget\'s fxaa step sets its level (shed 0, kept 1), a frame with no budget draws none',
          aa['lvOff'] == 0 and aa['lvFx'] == 1 and aa['lvNone'] == 0 and aa['noneSame'] < 0.01, aa)
    print(f'edge error vs the 2x still box-filtered down, mean luma on {aa["bandPx"]} px within 1 px of an edge [{cell}]: none {aa["errNone"]:.3f}, FXAA {aa["errFxaa"]:.3f}, SMAA {aa["errSmaa"] if aa["errSmaa"] is None else round(aa["errSmaa"], 3)}')
    check(f'[{cell}] the edge smoothing keeps its brightness (within 1.5/255) and comes closer to the supersampled still at the edges than none does',
          aa['diffFxaa'] > 0.02 and abs(aa['meanFxaa'] - aa['meanNone']) < 1.5 and aa['errFxaa'] < aa['errNone'] and aa['bandPx'] > 500, aa)
    if got['tier'] == 'webgpu':
        check(f'[{cell}] SMAA (WebGPU): loaded and drawn in place of the edge pass, brightness kept, and closer to the supersampled still at the edges than none',
              aa['lvSm'] == 2 and aa['smaaDrawn'] and aa['diffSmaa'] > 0.02 and abs(aa['meanSmaa'] - aa['meanNone']) < 1.5 and aa['errSmaa'] < aa['errNone'], aa)
    hz = got['haze']
    check(f'[{cell}] the heat haze follows the changed path', hz['l0'] == 0 and hz['l1'] == 1 and hz['diff'] > 0.01, hz)
    rs = got['rest']
    print(f'resting composite [{cell}]', rs)
    check(f'[{cell}] the resting composite draws the full one\'s picture at rest (within 2/255 a channel)',
          rs['worst'] <= 2 and rs['same'] < 0.2, rs)
    check(f'[{cell}] an effect in force draws the full composite at once, and it shows',
          rs['busyVariant'] == 'full' and rs['afterVariant'] == 'full' and rs['busy'] > 0.01, rs)
    er = got['erupt']
    check(f'[{cell}] eruption particles land on the terrain within 0.05', er['landed'] > 0.4 * er['slice'] and er['worst'] <= 0.05, er)
    check(f'[{cell}] spectral light follows the spectrum (a quiet slice dims it)',
          got['spectral'] is not None and got['spectral']['diff'] > 0.02, got['spectral'])
    check(f'[{cell}] a seed\'s start reads nothing the live frames left', got['repro']['same'] and got['repro']['lit'] > 0, got['repro'])
    nt = got['night']
    print('night ground', nt)
    check(f'[{cell}] grain and dither on the night ground stay within about 4/255',
          nt['p99'] <= 5 and nt['p01'] >= -5 and nt['median'] > 0, nt)
    fd = got['fade']
    check(f'[{cell}] the fade is applied once: half a fade reads about half, not a quarter, with the chain on',
          0.45 < fd['half'] / fd['full'] < 0.85, fd)
    check(f'[{cell}] a kick puts sparks in the pool', got['sparks']['live'] > 0, got['sparks'])
    check(f'[{cell}] a drop\'s entry fires an accent in Full and none in Calm',
          got['accentFull'] > 0 and got['accentCalm'] == 0, {k: got[k] for k in ('accentFull', 'accentCalm')})


def stills(b, cell):
    shots = {**b.page(STILLS), **b.page(STILLS_KINDS)}
    import base64
    os.makedirs(SHOTS, exist_ok=True)
    for name, url in shots.items():
        with open(f'{SHOTS}/fx-{engine}-{cell}-{name}.png', 'wb') as f:
            f.write(base64.b64decode(url.split(',')[1]))


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        b.goto(f'{d.url}?theme=paper&vg-debug=atmo:none', settle=1.0)
        b.page(BOOT)
        cases(b, cell)
        if SHOTS:
            stills(b, cell)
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
print(f'voidgarden_fx.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
