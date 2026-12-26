# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's neon rain night and blacklight atmospheres in a browser, over the ground and over the grid. A cell is
one engine at one tier (as voidgarden_atmosphere.py); every cell is the software renderer. The pixel cases are statistics of a
640 x 400 readback (mean luminance and channels, 0 to 255) and mean absolute differences of two of them.
  each_atmosphere_differs_from_rest  neonrain and blacklight, forced with the layer's `force` (the word `atmo:<name>`'s own path), on
                                     the ground and on the grid: neonrain's sky band is darker than rest's (over the ground the
                                     whole picture too), blacklight wears several colours of the palette: no family of hues (60
                                     degrees) holds nearly all of its colour, and another palette gives other hues
  the_wet_sheen_runs_low             a beat event changes neonrain's picture (world effects on) in the lower third more than in the top
                                     third (screen y is down)
  blacklight_pulses_on_the_beat      a beat event lights the blacklight picture; the same frames at Motion Still (light 0), with the
                                     VJ at level 0 and with no event do not
  the_centre_piece_glows             the halo is placed from the `ctx.hero` record (shown with one of the frame, hidden without)
  a_still_is_deterministic           the same seed and time, built as a still, draw the same pixels twice for each atmosphere
  extras_off_keeps_the_body          with the world effects off neither has a post hook, and both still draw and differ from rest
  the_phone_reaches_both             at 390 x 844 with the effects off both draw and differ from rest
  the_next_visit_is_built_ahead      `prepare` builds the next visit's atmosphere and compiles it: taking the visit (on a page of its
                                     own, as cold as the control) makes fewer node builds than taking it with none prepared, and its
                                     first draw is faster; each kind
  the_pass_exists_only_while_shown   each kind's post hook is in the chain only while it shows
With WEB_CHECK_SHOTS=<dir>, a still per atmosphere and world is written there as atmosphere-night-<engine>-<cell>-<name>-<world>.png.
Usage: python3 voidgarden_atmosphere_night.py chromium|firefox [webgl2,webgpu]"""
import base64
import os
import sys
import time

import common

# floors of the look cases (the measured numbers with room under them; each is taken against rest and against the word with the world effects off)
NEON_STREAK_FLOOR = 3
NEON_WET_FLOOR = 1.0
# the picture's luma against rest's: over the ground the night is darker; over the grid the lit lattice, its nodes and the
# wet gloss's smear of them keep the whole picture level with rest's (measured 1.00-1.02), so there the bound only keeps
# the night from lifting the picture more than 5 %, and the sky band below is the proof that it is darker
NEON_DARK = {'ground': 0.6, 'grid': 1.05}
# the sky band (the top quarter) against rest's: the night (the grid's top quarter holds its lattice walls: measured 0.875)
NEON_SKY = {'ground': 0.75, 'grid': 0.95}
# the most of blacklight's colour one family of hues (60 degrees) may hold, and how far its colours move with another palette
# (the share of its colour that changes hue family)
BLACK_ONE_HUE = 0.9
BLACK_MOVES = 0.25
BLACK_LAND_FLOOR = 8
BLACK_LAND_CORR = 0.4
BLACK_LAND_DIFF = 8
# the glow, counted in any hue (the palette gives it): the share of strongly coloured bright pixels that do not glow in the picture at
# rest. A ratio to rest's own such pixels says nothing: a palette of cyan and orange fills 0.04 to 0.09 of the plain picture with them.
# Measured 0.053 over the ground and 0.059 over the river; a pass whose edges mix with what lies under them gives 0.034 and 0.043
BLACK_EDGE_FLOOR = 0.043
BLACK_RIVER_FLOOR = 0.05
HALO_FLOOR = 2


def streak_ok(columns):
    return columns >= NEON_STREAK_FLOOR


def wet_ok(lift):
    return lift >= NEON_WET_FLOOR


def land_ok(luma, correlation, diff):
    return luma >= BLACK_LAND_FLOOR and correlation >= BLACK_LAND_CORR and diff >= BLACK_LAND_DIFF


def edges_ok(word, own_off):
    # the hook's own edges: more than twice the fluorescent share of the same word with the world effects off
    return word >= max(2 * own_off, own_off + 0.002)


engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
fails = []
passed = 0
t0 = time.time()
SHOTS = os.environ.get('WEB_CHECK_SHOTS')
LOOK_ONLY = bool(os.environ.get('NIGHT_LOOK_ONLY'))  # leave out the made-ahead pages (tuning the look)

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


CASES = """(async (withShots, mode, kind) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  let W = 640, H = 400;
  const out = { stats: {}, pulse: {}, extras: {}, pass: {}, still: {}, phone: {}, halo: {}, sheen: {}, look: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  // the centre piece pinned: seed 7's section pick changes whenever the kinds' list does, and the landbars' halo (a piece as
  // big as a hill) lights the far land, which the land cases below would read as the hook's
  const layers = createLayers(gpu, { seed: 7, centre: 'monolith' });
  out.tier = gpu.tier;
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  // the mean absolute difference over the rows from `y0` to `y1` (shares of the height, 0 at the top)
  const diffRows = (a, b, y0, y1) => { let s = 0, n = 0; for (let y = Math.floor(H * y0); y < Math.floor(H * y1); y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; } return s / n; };
  const stats = (d) => { let l = 0, r = 0, g = 0, b = 0, sky = 0; for (let i = 0; i < W * H * 4; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; const v = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; l += v; if (i < W * H) sky += v; } const n = W * H; return { luma: l / n, r: r / n, g: g / n, b: b / n, sky: sky / (W * H / 4) }; };
  // the colour of a picture by hue: 36 bins of 10 degrees weighed by chroma, their sum 1; `lead` the most a run of six holds
  const huesOf = (d) => { const bins = new Array(36).fill(0); let t = 0; for (let i = 0; i < W * H * 4; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2]; const hi = Math.max(r, g, b), c = hi - Math.min(r, g, b); if (c < 16) continue; const h = hi === r ? ((g - b) / c + 6) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4; bins[Math.floor(h * 6) % 36] += c; t += c; } return bins.map((x) => x / Math.max(t, 1)); };
  const leadOf = (bins) => Math.max(...bins.map((_, i) => { let n = 0; for (let k = 0; k < 6; k++) n += bins[(i + k) % 36]; return n; }));
  // the share of the colour that lies in other families: half the difference of the two pictures' shares over six families
  const moved = (p, q) => { let n = 0; for (let f = 0; f < 6; f++) { let a = 0, b = 0; for (let k = 0; k < 6; k++) { a += p[f * 6 + k]; b += q[f * 6 + k]; } n += Math.abs(a - b); } return n / 2; };
  // one picture of the world `world` of `seed`: the atmosphere forced (a name or 'none'), the layers built (as a still when asked), a few
  // frames (the last with `events` when given), then drawn twice and read
  const shot = async (word, { world = 'ground', seed = 7, still = false, f = frame, steps = 3, events = null } = {}) => {
    atmo.force(word);
    layers.update(f({ dt: 0 }));
    if (still) layers.build(seed); else layers.build(seed, world);
    for (let i = 0; i < steps; i++) layers.update(f());
    if (events) layers.update(f({ dt: 0.02, events }));
    layers.update(f({ dt: 0.02 }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  const rest = {};
  for (const world of ['ground', 'grid']) rest[world] = await shot('none', { world });
  // made ahead, timed on a page of its own for each mode (see voidgarden_atmosphere.py): a visit with none first, then the ground world
  // prepared (`kind` beside it in the `prepared` mode, none in the `cold` mode: the same release work in both), then the visit taken and drawn
  if (mode) {
    atmo.force('none'); layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
    await shot('none', { world: 'grid', seed: 12 });
    atmo.force(mode === 'prepared' ? kind : 'none'); layers.update(frame());
    layers.prepare('ground', 11);
    const gate = performance.now();
    while (layers.waiting(11, 'ground') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
    const nodes = gpu.renderer._nodes;
    let made = 0;
    const names = [];
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (nb, ...a) => { made++; names.push((nb.object?.name || nb.object?.type || '') + ' / ' + (nb.material?.name || nb.material?.type || '')); return was(nb, ...a); };
    atmo.force(kind); layers.update(frame({ dt: 0 }));
    const t0 = performance.now();
    layers.build(11, 'ground');
    // the app's path: one update after the take, then the draw (a prepared world is freed after LINGER_FRAMES updates)
    layers.update(frame({ dt: 0 }));
    const t1 = performance.now();
    layers.draw();
    const t2 = performance.now();
    const madeAtTake = made;
    layers.draw();
    return { ms: t2 - t1, buildMs: t1 - t0, made: madeAtTake, names, name: layers.ctx.atmo.name, csp: window.__vg.csp };
  }
  const night = { neonrain: {}, blacklight: {} };
  for (const name of ['neonrain', 'blacklight']) for (const world of ['grid', 'ground']) night[name][world] = await shot(name, { world });
  for (const world of ['ground', 'grid']) {
    const s = out.stats[world] = { rest: stats(rest[world][1]) };
    for (const name of ['neonrain', 'blacklight']) { s[name] = stats(night[name][world][1]); s['d' + name] = diff(rest[world][1], night[name][world][1]); }
    const own = huesOf(night.blacklight[world][1]);
    const other = await shot('blacklight', { world, f: (o = {}) => frame({ palette: ['#ffd23f', '#4d7dff', '#ff4fa8', '#1a1508', '#4d7dff'], ...o }) });
    s.hues = { lead: leadOf(own), other: leadOf(huesOf(other[1])), moved: moved(own, huesOf(other[1])) };
    if (withShots) { s.png = { rest: rest[world][0].toDataURL('image/png') }; for (const name of ['neonrain', 'blacklight']) s.png[name] = night[name][world][0].toDataURL('image/png'); }
  }
  // the pass exists only while the kind shows (the chain's world hook follows)
  const hooked = () => layers.ctx.world.post !== undefined && layers.ctx.world.post !== layers.ctx.atmo.identity;
  for (const name of ['neonrain', 'blacklight', 'none']) {
    atmo.force(name); layers.build(7, 'ground');
    out.pass[name] = layers.ctx.atmo.post !== layers.ctx.atmo.identity;
    out.pass['hook' + name] = hooked();
  }
  // the wet sheen is low on the screen: what a beat adds to the hook (the same frames with and without the event) is in the bottom third
  {
    const quietShot = await shot('neonrain', { world: 'ground' });
    const beatShot = await shot('neonrain', { world: 'ground', events: [{ type: 'beat', beat: 1, bpm: 120 }] });
    out.sheen = { top: diffRows(quietShot[1], beatShot[1], 0, 0.33), bottom: diffRows(quietShot[1], beatShot[1], 0.67, 1), all: diff(quietShot[1], beatShot[1]) };
  }
  // the blacklight's pulse: a beat event lights the picture; no event, Motion Still and the VJ at level 0 do not
  const beat = [{ type: 'beat', beat: 1, bpm: 120 }];
  const pulse = async (o, events) => { const g = await shot('blacklight', { world: 'ground', f: (p = {}) => frame({ ...o, ...p }), steps: 2, events }); return stats(g[1]).luma; };
  // the light shafts show once their pass is compiled in the background: all four pictures have them
  const shafts = layers.list.find((l) => l.name === 'shafts')?.state;
  for (let i = 0; i < 600; i++) { await pulse({}, null); if (!shafts?.shafts || shafts.shaftK > 0) break; await new Promise((r) => setTimeout(r, 50)); }
  out.pulse.shafts = shafts ? { on: shafts.shafts, k: shafts.shaftK } : null;
  out.pulse.quiet = await pulse({}, null);
  out.pulse.hit = await pulse({}, beat);
  out.pulse.still = await pulse({ u: { light: 0 } }, beat);
  out.pulse.vjStill = await pulse({ vj: Object.assign(createV(), { level: 0 }) }, beat);
  // the halo: placed from the hero record of the frame, hidden without one
  {
    atmo.force('blacklight'); layers.update(frame({ dt: 0 })); layers.build(7, 'ground');
    for (let i = 0; i < 3; i++) layers.update(frame());
    const halo = layers.ctx.atmo.root.children.find((o) => o.isMesh && !o.isInstancedMesh);
    const hero = layers.ctx.hero;
    out.halo.hero = !!hero && !!hero.at;
    out.halo.size = hero?.at?.size ?? 0;
    out.halo.visible = !!halo?.visible;
    layers.ctx.hero = null;
    atmo.update(frame({ dt: 0 }));
    out.halo.hiddenWithoutRecord = !halo?.visible;
  }
  // a still is deterministic
  for (const name of ['neonrain', 'blacklight']) {
    const a = await shot(name, { still: true, seed: 5 });
    await shot('none', { world: 'grid', seed: 9 });
    const b = await shot(name, { still: true, seed: 5 });
    out.still[name] = diff(a[1], b[1]);
  }
  // the world effects off: no post hook, and both still draw and differ from rest
  const offBudget = { budget: { grit: true, bloom2: true, q: 1, wfx: false } };
  for (const name of ['neonrain', 'blacklight']) {
    const g = await shot(name, { f: (o = {}) => frame({ ...offBudget, ...o }) });
    out.extras[name] = { d: diff(rest.ground[1], g[1]), post: layers.ctx.atmo.post !== layers.ctx.atmo.identity };
  }
  // the look in numbers (the words of the design): lights smeared down into the wet ground, edges and the river aglow, the halo. Each
  // number is taken for the word, for rest and for the word with the world effects off, in the same call, on two worlds
  const luma = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  const lumaRows = (d, y0, y1) => { let l = 0, t = 0; for (let y = Math.floor(H * y0); y < Math.floor(H * y1); y++) for (let x = 0; x < W; x++) { l += luma(d, (y * W + x) * 4); t++; } return l / t; };
  // a strongly coloured bright pixel of any hue: the glow takes the palette's colours
  const fluor = (r, g, b) => Math.max(r, g, b) > 165 && Math.max(r, g, b) - Math.min(r, g, b) > 80;
  // the share of them below `y0` that do not glow at the same place in the picture at rest
  const share = (d, r, y0) => { let n = 0, t = 0; for (let y = Math.floor(H * y0); y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; t++; if (fluor(d[i], d[i + 1], d[i + 2]) && !fluor(r[i], r[i + 1], r[i + 2])) n++; } return n / t; };
  // the columns of the lower half with a run of at least 14 px that the hook lit: dark without it (luma under 30), 40 or more brighter
  // with it in some channel (the grade can only scale a dark pixel by a third, so a run like that is a light smeared down)
  // `cols` (optional) gathers the columns over several pictures: a column counts once, whichever picture lit it
  const addedStreaks = (on, off, cols = new Uint8Array(W)) => { for (let x = 0; x < W; x++) { let run = 0, best = 0; for (let y = Math.floor(H * 0.5); y < H; y++) { const i = (y * W + x) * 4; const add = Math.max(on[i] - off[i], on[i + 1] - off[i + 1], on[i + 2] - off[i + 2]); if (luma(off, i) < 30 && add > 40) { run++; if (run > best) best = run; } else run = 0; } if (best >= 14) cols[x] = 1; } return cols.reduce((n, c) => n + c, 0); };
  // the correlation of the lower half's luma in two pictures (a flat picture has none with the land's)
  const corr = (a, b) => { let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0; for (let y = Math.floor(H * 0.5); y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; const p = luma(a, i), q = luma(b, i); n++; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q; } const va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2; return va > 1e-6 && vb > 1e-6 ? (sab / n - (sa / n) * (sb / n)) / Math.sqrt(va * vb) : 0; };
  const offB = (o = {}) => frame({ budget: { grit: true, bloom2: true, q: 1, wfx: false }, ...o });
  out.look.neon = {};
  out.look.black = {};
  for (const world of ['ground', 'grid']) {
    const on = await shot('neonrain', { world });
    const off = await shot('neonrain', { world, f: offB });
    // the streaks are the drops' smear (the lamps light their own ground): the picture against the same frame with the rain's mesh
    // hidden, the world effects on in both, so the pair differs by the rain alone and not by the pinned slab's wear. The rain is
    // light (few drops), so the columns are counted at five moments of the fall; each moment must show its own, and the
    // union is the number
    const hideRain = async (f) => {
      atmo.force('neonrain'); layers.update(f({ dt: 0 })); layers.build(7, world);
      for (let i = 0; i < 3; i++) layers.update(f());
      layers.update(f({ dt: 0.02 }));
      for (const o of layers.ctx.atmo.root.children) if (o.name === 'atmo:neonrain:rain') o.visible = false;
      layers.draw(); layers.draw();
      const g = grab(); await tick();
      for (const o of layers.ctx.atmo.root.children) if (o.name === 'atmo:neonrain:rain') o.visible = true;
      return g;
    };
    const cols = new Uint8Array(W);
    const moments = [];
    for (const tt of [3, 3.35, 3.7, 4.05, 4.4]) {
      const at = (f) => (o = {}) => f({ ...o, t: tt, u: { ...(o.u || {}), time: tt, gt: tt } });
      const onT = tt === 3 ? on : await shot('neonrain', { world, f: at(frame) });
      const noRain = await hideRain(at(frame));
      moments.push(addedStreaks(onT[1], noRain[1], cols));
    }
    const streaks = cols.reduce((n, c) => n + c, 0);
    // the same count between the effects-on and effects-off pictures with the rain hidden in both (printed: what the old pair counted
    // that is not the rain's, the pinned slab's wear and the lamps' hook)
    const hiddenOn = await hideRain(frame);
    const hiddenOff = await hideRain(offB);
    const noRainCount = addedStreaks(hiddenOn[1], hiddenOff[1]);
    out.look.neon[world] = {
      streaks, moments, noRainCount, low: lumaRows(on[1], 0.5, 1) - lumaRows(off[1], 0.5, 1),
    };
    const bl = await shot('blacklight', { world });
    const blOff = await shot('blacklight', { world, f: offB });
    out.look.black[world] = {
      land: lumaRows(bl[1], 0.5, 1), restLand: lumaRows(rest[world][1], 0.5, 1), corr: corr(bl[1], rest[world][1]),
      landDiff: diffRows(bl[1], rest[world][1], 0.5, 1), share: share(bl[1], rest[world][1], 0.5), offShare: share(blOff[1], rest[world][1], 0.5),
    };
  }
  {
    // a frame over the river: the camera above the channel, looking down its line
    const { WATER_LEVEL } = await import(base + 'layers/land.js');
    // a seed whose river holds water in view: the deepest bed along the channel over the first 12 seeds (the frame's seed)
    atmo.force('none');
    let riverSeed = 7, deepest = 1e9;
    for (let sd = 1; sd <= 12; sd++) {
      layers.build(sd, 'ground');
      const t = layers.ctx.terrain;
      let bed = 0;
      for (const z of [-25, -40, -55, -70]) bed += t.height(t.riverX(z), z);
      if (bed < deepest) { deepest = bed; riverSeed = sd; }
    }
    // the river frame holds the slab to a tinted pane (its form is seeded): a ring or a ground of bars in the lower picture lifts the beat's pair unevenly; the halo case below is the seed-7 pick
    layers.ctx.slabAsk = { form: 'pane', body: 'tinted' };
    layers.build(riverSeed, 'ground');
    const rz = (z) => layers.ctx.terrain.riverX(z);
    const T0 = layers.ctx.terrain;
    out.look.riverInfo = [riverSeed, [-20, -40, -70].map((z) => [z, +rz(z).toFixed(1), +T0.height(rz(z), z).toFixed(2)])];
    const riverF = (o = {}) => frame({ seed: riverSeed, cam: { ...cam, x: rz(-20), y: WATER_LEVEL + 5, z: -20, lookX: rz(-70), lookY: WATER_LEVEL, lookZ: -70 }, ...o });
    const haloF = (o = {}) => frame({ cam: { ...cam, x: rz(-20) + 6, lookX: rz(-54), lookY: 3 }, ...o });
    const restR = await shot('none', { world: 'ground', seed: riverSeed, f: riverF });
    const blR = await shot('blacklight', { world: 'ground', seed: riverSeed, f: riverF });
    const blROff = await shot('blacklight', { world: 'ground', seed: riverSeed, f: (o = {}) => riverF({ budget: { grit: true, bloom2: true, q: 1, wfx: false }, ...o }) });
    const pulseR = await shot('blacklight', { world: 'ground', seed: riverSeed, f: riverF, events: [{ type: 'beat', beat: 1, bpm: 120 }] });
    out.look.black.river = { share: share(blR[1], restR[1], 0.4), offShare: share(blROff[1], restR[1], 0.4), beat: share(pulseR[1], restR[1], 0.4), land: lumaRows(blR[1], 0.5, 1), restLand: lumaRows(restR[1], 0.5, 1), corr: corr(blR[1], restR[1]), landDiff: diffRows(blR[1], restR[1], 0.5, 1) };
    if (withShots) out.look.black.png = blR[0].toDataURL('image/png');
    // the halo: the same frame with the halo's mesh hidden; the luma in a box about the projected centre piece
    layers.ctx.slabAsk = undefined;
    atmo.force('blacklight'); layers.update(haloF({ dt: 0 })); layers.build(7, 'ground');
    for (let i = 0; i < 3; i++) layers.update(haloF());
    layers.update(haloF({ dt: 0.02, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
    const halo = layers.ctx.atmo.root.children.find((o) => o.isMesh && !o.isInstancedMesh);
    const hero = layers.ctx.hero;
    const v = new layers.ctx.T.Vector3(hero.at.x, hero.at.y, hero.at.z).project(layers.ctx.camera);
    const px = Math.round((v.x * 0.5 + 0.5) * W), py = Math.round((1 - (v.y * 0.5 + 0.5)) * H);
    const box = (d) => { let l = 0, t = 0; for (let y = Math.max(0, py - 40); y < Math.min(H, py + 40); y++) for (let x = Math.max(0, px - 40); x < Math.min(W, px + 40); x++) { l += luma(d, (y * W + x) * 4); t++; } return t ? l / t : 0; };
    layers.draw(); layers.draw();
    const shown = box(grab()[1]); await tick();
    halo.visible = false;
    layers.draw(); layers.draw();
    const hidden = box(grab()[1]); await tick();
    out.look.halo = { on: shown, off: hidden, at: [px, py], visible: true };
  }
  // the phone: 390 x 844 with the effects off and the backdrop stepped down
  W = 390; H = 844; canvas.width = W; canvas.height = H; gpu.size(W, H); layers.refit();
  cam.aspect = W / H;
  const phoneF = (o = {}) => frame({ budget: { grit: false, bloom2: false, q: 0.6, wfx: false }, ...o });
  const phoneRest = await shot('none', { f: phoneF });
  for (const name of ['neonrain', 'blacklight']) {
    const g = await shot(name, { f: phoneF });
    out.phone[name] = { d: diff(phoneRest[1], g[1]) };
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
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'night')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    for kind, s in got['stats'].items():
        r, nr, bl = s['rest'], s['neonrain'], s['blacklight']
        darker = 'is darker' if NEON_DARK[kind] < 1 else 'has a darker sky band (the whole picture within 5 % of rest\'s)'
        print(f'info [{cell}] {kind}: rest luma {r["luma"]:.1f}; neonrain luma {nr["luma"]:.1f}; blacklight luma {bl["luma"]:.1f} '
              f'rgb {bl["r"]:.1f} {bl["g"]:.1f} {bl["b"]:.1f}')
        check(f'[{cell}] each_atmosphere_differs_from_rest: neonrain over the {kind} differs ({s["dneonrain"]:.1f}) and {darker} '
              f'({nr["luma"]:.1f} against {r["luma"]:.1f}; the sky band {nr["sky"]:.1f} against {r["sky"]:.1f})',
              s['dneonrain'] > 8 and nr['luma'] < r['luma'] * NEON_DARK[kind] and nr['sky'] < r['sky'] * NEON_SKY[kind], s)
        check(f'[{cell}] each_atmosphere_differs_from_rest: blacklight over the {kind} differs ({s["dblacklight"]:.1f}; '
              f'rgb {bl["r"]:.1f} {bl["g"]:.1f} {bl["b"]:.1f}) and is never one hue all over ({s["hues"]["lead"]:.2f} of its colour in one family of hues, '
              f'{s["hues"]["other"]:.2f} with another palette)', s['dblacklight'] > 8 and max(s['hues']['lead'], s['hues']['other']) < BLACK_ONE_HUE, s)
        check(f'[{cell}] each_atmosphere_differs_from_rest: blacklight over the {kind} takes its colours from the palette '
              f'(another one moves {s["hues"]["moved"]:.2f} of its colour to other hues)', s['hues']['moved'] > BLACK_MOVES, s)
        if SHOTS and 'png' in s:
            for name, png in s['png'].items():
                save(f'atmosphere-night-{engine}-{cell}-{name}-{kind}', png)
    lk = got['look']
    hh = lk['halo']
    for world, nn in lk['neon'].items():
        print(f'info [{cell}] neon over the {world}: lit columns {nn["streaks"]} (per moment {nn["moments"]}; with the rain hidden in both pictures {nn["noRainCount"]}); lower-half luma lift {nn["low"]:+.2f}')
        check(f'[{cell}] neon_rain_smears_light_down: over the {world} the rain lights {nn["streaks"]} columns of the lower half with a run of dark ground over five moments of the fall, each moment {nn["moments"]}',
              streak_ok(nn['streaks']) and min(nn['moments']) >= 1, nn)
        check(f'[{cell}] neon_rain_has_a_wet_ground: over the {world} the lower half is {nn["low"]:+.2f} luma against the effects off',
              wet_ok(nn['low']), nn)
    for world, bb in lk['black'].items():
        if world in ('river', 'png'):
            continue
        print(f'info [{cell}] blacklight over the {world}: land luma {bb["land"]:.1f} (rest {bb["restLand"]:.1f}), correlation with rest {bb["corr"]:.2f}, diff {bb["landDiff"]:.1f}; {bb["share"]:.4f} of it glows and does not at rest (its own effects off {bb["offShare"]:.4f})')
        check(f'[{cell}] blacklight_keeps_the_land: over the {world} the lower half is {bb["land"]:.1f} luma and follows the land (correlation {bb["corr"]:.2f}) yet differs from rest ({bb["landDiff"]:.1f})',
              land_ok(bb['land'], bb['corr'], bb['landDiff']), bb)
        check(f'[{cell}] blacklight_draws_its_edges: over the {world} {bb["share"]:.4f} of the lower half glows and does not at rest, {bb["offShare"]:.4f} with its own effects off',
              bb['share'] >= BLACK_EDGE_FLOOR and (world != 'ground' or edges_ok(bb['share'], bb['offShare'])), bb)
    rv = lk['black']['river']
    print(f'info [{cell}] river frame: [seed, [z, riverX, bed]] {lk["riverInfo"]}')
    print(f'info [{cell}] blacklight over the river: {rv["share"]:.4f} of the lower picture glows and does not at rest (effects off {rv["offShare"]:.4f}), on a beat {rv["beat"]:.4f}; land luma {rv["land"]:.1f} (rest {rv["restLand"]:.1f}), correlation {rv["corr"]:.2f}')
    check(f'[{cell}] blacklight_draws_the_river: with the camera over the channel {rv["share"]:.4f} of the lower picture glows and does not at rest, {rv["beat"]:.4f} on a beat (a beat bleaches nothing)',
          rv['share'] >= BLACK_RIVER_FLOOR and edges_ok(rv['share'], rv['offShare']) and rv['beat'] > rv['share'], rv)
    check(f'[{cell}] blacklight_keeps_the_land: over the river the lower half follows the land (correlation {rv["corr"]:.2f})',
          land_ok(rv['land'], rv['corr'], rv['landDiff']), rv)
    check(f'[{cell}] blacklight_glows_the_centre_piece: the halo lifts the luma about the piece from {hh["off"]:.1f} to {hh["on"]:.1f}',
          hh['on'] >= hh['off'] + HALO_FLOOR, hh)
    if SHOTS and lk['black'].get('png'):
        save(f'atmosphere-night-{engine}-{cell}-blacklight-river', lk['black']['png'])
    sh = got['sheen']
    check(f'[{cell}] the_wet_sheen_runs_low: a beat changes the bottom third ({sh["bottom"]:.2f}) more than the top ({sh["top"]:.2f}); '
          f'screen y is down', sh['all'] > 0.2 and sh['bottom'] > sh['top'] * 1.5, sh)
    p = got['pulse']
    check(f'[{cell}] blacklight_pulses_on_the_beat: a beat event lights the picture (+{p["hit"] - p["quiet"]:.2f} luma)',
          p['hit'] > p['quiet'] + 0.3, p)
    check(f'[{cell}] blacklight_pulses_on_the_beat: Motion Still {p["still"] - p["quiet"]:+.2f}, the VJ at level 0 {p["vjStill"] - p["quiet"]:+.2f} luma: no pulse',
          abs(p['still'] - p['quiet']) < 0.3 and abs(p['vjStill'] - p['quiet']) < 0.3, p)
    h = got['halo']
    check(f'[{cell}] the_centre_piece_glows: the halo is shown from the hero record (size {h["size"]:.1f}) and hidden without one',
          h['hero'] is True and h['size'] > 0 and h['visible'] is True and h['hiddenWithoutRecord'] is True, h)
    for name, d in got['still'].items():
        check(f'[{cell}] a_still_is_deterministic: {name} twice differs by {d:.4f}', d < 0.01, d)
    ex = got['extras']
    for name in ('neonrain', 'blacklight'):
        check(f'[{cell}] extras_off_keeps_the_body: {name} with the world effects off still differs ({ex[name]["d"]:.1f}) and has no post hook',
              ex[name]['d'] > 5 and ex[name]['post'] is False, ex)
        ph = got['phone'][name]
        check(f'[{cell}] the_phone_reaches_both: {name} at 390 x 844 with the effects off differs from rest ({ph["d"]:.1f})', ph['d'] > 5, ph)
    ps = got['pass']
    check(f'[{cell}] the_pass_exists_only_while_shown: neonrain ({ps["neonrain"]}) and blacklight ({ps["blacklight"]}) set a hook, none ({ps["none"]}) does not',
          ps['neonrain'] is True and ps['blacklight'] is True and ps['none'] is False, ps)
    check(f'[{cell}] the_pass_exists_only_while_shown: the chain\'s world hook follows ({ps["hookneonrain"]}, {ps["hookblacklight"]}, {ps["hooknone"]})',
          ps['hookneonrain'] is True and ps['hookblacklight'] is True and ps['hooknone'] is False, ps)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        for kind in (() if LOOK_ONLY else ('neonrain', 'blacklight')):
            ms = {'cold': [], 'prepared': []}
            made = {'cold': [], 'prepared': []}
            atmo_builds = {'cold': [], 'prepared': []}
            for mode in ('cold', 'prepared', 'cold', 'prepared'):
                b.goto(f'{d.url}?theme=paper', settle=1.0)
                b.page(BOOT)
                r = poll_cases(b, CASES + f"(false, '{mode}', '{kind}')", 'ahead' + mode)
                ms[mode].append(r['ms'])
                atmo_builds[mode].append(r['names'])
                made[mode].append(r['made'])
                check(f'[{cell}] the_next_visit_is_built_ahead: the {mode} take shows {kind}', r['name'] == kind, r)
                found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
            print(f'info [{cell}] first draw of the {kind} visit after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}')
            check(f'[{cell}] the_next_visit_is_built_ahead: {kind} made ahead is taken with fewer node builds (prepared {made["prepared"]}, cold {made["cold"]}) and a faster first draw (best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms)',
                  max(made['prepared']) < min(made['cold']) and min(ms['prepared']) < min(ms['cold']), [ms, made])
            own = {m: [[n for n in x if 'atmo:' in n] for x in atmo_builds[m]] for m in atmo_builds}
            check(f'[{cell}] the_next_visit_is_built_ahead: a prepared {kind} take builds none of its own objects (atmo:* builds: prepared {[len(x) for x in own["prepared"]]}, cold {[len(x) for x in own["cold"]]})',
                  all(len(x) == 0 for x in own['prepared']) and all(len(x) > 0 for x in own['cold']), atmo_builds)
            print(f'info [{cell}] builds left at a prepared {kind} take (not its own): {sorted(set(n for n in atmo_builds["prepared"][0] if "atmo:" not in n))}')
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
print(f'voidgarden_atmosphere_night.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
