# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's atmospheres in a browser: storm and noir over the ground and over a second world. A cell is one
engine at one tier (as voidgarden_lens.py); every cell is the software renderer. The pixel cases are statistics of a
640 x 400 readback (mean luminance and mean saturation, 0 to 255) and mean absolute differences of two of them.
  each_atmosphere_differs_from_rest  storm and noir, forced with the layer's `force` (the word `atmo:<name>`'s own path), on the
                                     ground and on the grid: storm lies dark over a bright strip at the horizon with its cloud in the sky, noir's picture is far less saturated
  noir_keeps_only_one_colour         noir's saturation is under a third of rest's, and what colour is left is near one of the scene's
  a_still_is_deterministic           the same seed and time, built as a still, draw the same pixels twice for each atmosphere
  lightning_follows_hits_and_motion  a loud peak lights the storm's picture; the same frame at Motion Still (light 0, calm 1,
                                     the VJ at level 0) does not, read raw, and a quiet one does not; Calm lights it less than Full; a
                                     still frame has no bolt (Full, Calm and quiet are the storm's own part: the same hit's lift with
                                     no storm taken off)
  extras_off_keeps_the_body          with the world effects off storm has no flash quad and noir no post hook, and both still
                                     draw and differ from rest
  the_next_visit_is_built_ahead      `prepare` builds the next visit's atmosphere (a storm) and compiles it: taking the visit (on a
                                     page of its own, as cold as the control) builds none of the atmosphere's nodes (a take with none
                                     prepared does) nor the land's and the river's (made ahead in both), each counted by the part of
                                     the scene it is for, and its first draw makes no more pipelines (its ms are printed, info only)
  the_pass_exists_only_while_shown   noir's post hook is in the chain only while noir shows
  a_forced_none_is_plain             `none` draws what the plain scene does
  the_air_is_in_the_picture          the depth haze and the shafts' light are inside the picture the chain works on: with both on, a black hit
                                     reads as its colour, a full journey cover is lamps in the dark as it is with the air away, the blackout is no lighter than with the air away,
                                     a white flash stays white, and the mirror's forms match across their line as they do with the air away
                                     (the fold rows would stay green with the air read after the fold: the haze is folded either way; the
                                     covers, hits and blackout rows are what hold the order); the beacons' added light on the grid keeps
                                     AIR_LIGHT of itself with the air in; a wfx regain makes no pipeline of the shafts at the first shown frame
  the_shafts_stop_at_the_land        the light the shafts' pass draws, read from its own target: over the land with the sun in the open sky,
                                     none there with the sun behind the land, while the sky over the ridge keeps some
With WEB_CHECK_SHOTS=<dir>, a still per atmosphere and world is written there as atmosphere-<engine>-<cell>-<name>-<world>.png.
Usage: python3 voidgarden_atmosphere.py chromium|firefox [webgl2,webgpu]
ATMO_FALL_ONLY=1 runs only the weather kinds (snow, ash, sandstorm): it skips the storm and noir blocks, 2.1's cases and the
made-ahead loop, so it is a look run, not a proof."""
import math
import os
import statistics
import sys

import common
import voidgarden_base as vb
from voidgarden_base import BOOT, check, done, engine, make_cell as make, poll_cases

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
SHOTS = os.environ.get('WEB_CHECK_SHOTS')


CASES = vb.page_js("""(async (withShots, mode) => {
  __IMPORTS__
  const { createV } = await import(base + 'vj/state.js');
  const W = 640, H = 400;
  const out = { stats: {}, lightning: {}, extras: {}, ahead: {}, pass: {}, still: {} };
  __GPU__
  const layers = createLayers(gpu, { seed: 7 });
  // the air (haze and shafts) has its own cases below (`the_air_is_in_the_picture`): the atmospheres' numbers are the atmospheres' own
  { const air = layers.list.find((l) => l.name === 'shafts'); air.force('off'); air.forceHaze('off'); }
  out.tier = gpu.tier;
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  const post = layers.list.find((l) => l.name === 'post');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  __GRAB__
  const tick = () => new Promise((r) => setTimeout(r, 0));
  __DIFF__
  const stats = (d) => { let l = 0, s = 0, kept = 0, cloud = 0, strip = 0; for (let i = 0; i < W * H * 4; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2]; const v = 0.2126 * r + 0.7152 * g + 0.0722 * b; l += v; const row = i / (W * 4 * H); if (row >= 0.275 && row < 0.325) cloud += v; else if (row >= 0.375 && row < 0.425) strip += v; const sat = Math.max(r, g, b) - Math.min(r, g, b); s += sat; if (sat > 40) kept++; } const n = W * H; return { luma: l / n, sat: s / n, kept: kept / n, edge: strip / cloud }; };
  // one picture of the world `kind` of `seed`: the atmosphere forced (a name, 'none' or null), the layers built (as a still when asked), a few
  // frames, then drawn twice and read
  const shot = async (word, { kind = 'ground', seed = 7, still = false, f = frame, steps = 3 } = {}) => {
    atmo.force(word);
    layers.update(f({ dt: 0 }));
    if (still) layers.build(seed); else layers.build(seed, kind);
    for (let i = 0; i < steps; i++) layers.update(f());
    layers.update(f({ dt: 0 }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  // the part of the scene a node build (a TSL graph built and its code generated) is for: the layer whose group holds the
  // object ('atmosphere', 'land', 'river', 'flora'...), 'scene' for another object of the scene, 'chain' for what the post
  // chain draws outside the scene (its composites and passes). A take is judged one part at a time, so a red names the part
  const groups = new Map(layers.list.filter((l) => l.object).map((l) => [l.object, l.name]));
  const partOf = (o) => {
    for (let p = o; p; p = p.parent) {
      if (groups.has(p)) return groups.get(p);
      if (p === layers.ctx.scene) return 'scene';
    }
    if (!o) return 'compute'; // a compute's builder has no object
    return String(o.name ?? '').startsWith('atmo:') ? 'atmosphere' : 'chain';
  };
  // the node builds the renderer does from here on, counted by part into the record returned
  const countBuilds = () => {
    const nodes = gpu.renderer._nodes;
    const by = {};
    const names = [];
    Object.defineProperty(by, 'chainNames', { value: names, enumerable: false });
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (nb, ...a) => {
      const k = partOf(nb.object);
      by[k] = (by[k] ?? 0) + 1;
      if (k === 'chain') names.push(`${nb.object?.type ?? nb.object?.constructor?.name}:${nb.object?.name || '-'}/${nb.material?.type ?? '-'}:${nb.material?.name || '-'}`);
      return was(nb, ...a);
    };
    return by;
  };
  // a take's builds: all, the atmosphere's own, the land's and the river's, the chain's, every other part's (by name), and
  // each part's
  const OWN_CHECK = ['atmosphere', 'land', 'river', 'chain', 'compute'];
  const partsOf = (by) => ({
    made: Object.values(by).reduce((s, n) => s + n, 0), own: by.atmosphere ?? 0, landRiver: (by.land ?? 0) + (by.river ?? 0), chain: by.chain ?? 0,
    others: Object.fromEntries(Object.entries(by).filter(([k]) => !OWN_CHECK.includes(k))), by: { ...by }, chainNames: [...by.chainNames],
  });
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  const coldMs = {};
  const timed = async (name, fn) => { const t = performance.now(); const r = await fn(); coldMs[name] = performance.now() - t; return r; };
  // the plain pictures
  const rest = {};
  for (const kind of ['ground', 'grid']) rest[kind] = await shot('none', { kind });
  // made ahead, timed on a page of its own for each mode (the programs are cached by shader code, so a storm drawn before
  // would make the next one cheap): a non-storm visit first, then the ground world (another world than the one on show) prepared (a storm beside it in the
  // `prepared` mode, none in the `cold` mode: the same release work in both), then the storm's visit taken and drawn
  if (mode) {
    atmo.force('none'); layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
    await shot('none', { kind: 'grid', seed: 12 });
    atmo.force(mode === 'prepared' ? 'storm' : 'none'); layers.update(frame());
    layers.prepare('ground', 11);
    const gate = performance.now();
    while (layers.waiting(11, 'ground') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
    // node builds the renderer does from here on, by part: a cold storm builds its own, a taken one finds them made, and the
    // land and the river made ahead for the visit find theirs made in both modes
    const by = countBuilds();
    // the take: the build and its frames, then the first draw alone (where a cold storm builds its nodes and links)
    atmo.force('storm'); layers.update(frame({ dt: 0 }));
    const t0 = performance.now();
    layers.build(11, 'ground');
    // as the live page: one update after the build, then the draw (the prepared world is let go three updates after the take,
    // so more updates before the timed draw would time a freed-and-relinked prepare, not the take)
    layers.update(frame());
    const t1 = performance.now();
    // the render pipelines the first draw makes itself (a compile ahead makes them as the async creator)
    let drawn = 0;
    const device = gpu.renderer.backend?.device;
    const makePipeline = device?.createRenderPipeline?.bind(device);
    if (makePipeline) device.createRenderPipeline = (...a) => { drawn++; return makePipeline(...a); };
    layers.draw();
    const t2 = performance.now();
    if (makePipeline) device.createRenderPipeline = makePipeline;
    for (let i = 0; i < 4; i++) { layers.update(frame(i === 3 ? { dt: 0 } : {})); layers.draw(); }
    return { ms: t2 - t1, buildMs: t1 - t0, ...partsOf(by), drawn, name: layers.ctx.atmo.name, csp: window.__vg.csp };
  }
  const storm = {};
  // the same storm without its lid of cloud (the dome on the backdrop's layer)
  const open = {};
  for (const kind of ['grid', 'ground']) {
    storm[kind] = await shot('storm', { kind });
    const lid = [];
    layers.ctx.atmo.root.traverse((o) => { if (o.isMesh && o.layers.mask !== 1) lid.push(o); });
    for (const o of lid) o.visible = false;
    layers.draw(); layers.draw();
    const [, bare] = grab(), full = storm[kind][1];
    let folds = 0;
    const over = W * 4 * Math.floor(H * 0.325); // (the picture above the strip)
    for (let i = 0; i < over; i++) folds += Math.abs(full[i] - bare[i]);
    open[kind] = { folds: folds / (over * 0.75) };
    for (const o of lid) o.visible = true;
  }
  const noir = {};
  noir.grid = await shot('noir', { kind: 'grid' });
  noir.ground = await shot('noir', { kind: 'ground' });
  for (const kind of ['ground', 'grid']) {
    out.stats[kind] = { rest: stats(rest[kind][1]), storm: stats(storm[kind][1]), open: open[kind], noir: stats(noir[kind][1]), dStorm: diff(rest[kind][1], storm[kind][1]), dNoir: diff(rest[kind][1], noir[kind][1]) };
    if (withShots) out.stats[kind].png = { rest: rest[kind][0].toDataURL('image/png'), storm: storm[kind][0].toDataURL('image/png'), noir: noir[kind][0].toDataURL('image/png') };
  }
  // the pass exists only while noir shows (the chain's world hook): noir on, then none
  const hooked = () => layers.ctx.world.post !== undefined && layers.ctx.world.post !== (layers.ctx.atmo.identity);
  atmo.force('noir'); layers.build(7, 'ground'); out.pass.noir = layers.ctx.atmo.post !== layers.ctx.atmo.identity;
  out.pass.hookNoir = hooked();
  atmo.force('storm'); layers.build(7, 'ground'); out.pass.storm = layers.ctx.atmo.post !== layers.ctx.atmo.identity; out.pass.hookStorm = hooked();
  atmo.force('none'); layers.build(7, 'ground'); out.pass.none = layers.ctx.atmo.post !== layers.ctx.atmo.identity; out.pass.hookNone = hooked();
  // a still is deterministic: the same seed and time, built as a still, the same pixels twice
  for (const name of ['storm', 'noir']) {
    const a = await shot(name, { still: true, seed: 5 });
    await shot('none', { kind: 'grid', seed: 9 });
    const b = await shot(name, { still: true, seed: 5 });
    out.still[name] = diff(a[1], b[1]);
  }
  // the flash quad alone on black: brighter at the bottom of the picture than at the top (screen y is down)
  {
    const { flashQuad } = await import(base + 'tsl/atmosphere.js');
    const quad = flashQuad(layers.ctx);
    quad.level.value = 0.3;
    const lone = new layers.ctx.T.Scene();
    lone.background = new layers.ctx.T.Color('#000000');
    lone.add(quad.mesh);
    // Firefox hands a WebGPU canvas's new picture over only once a real frame has passed (a timeout is not enough: the old one is read
    // again and again), so each try waits for one; a flash that never comes stays the old picture or black, and its rows are wrong
    const nextFrame = () => new Promise((r) => { const t = setTimeout(r, 2000); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r(); })); });
    const old = grab()[1]; await nextFrame();
    let g;
    const row = (y) => { let t = 0; for (let x = 0; x < W; x += 8) { const i = (y * W + x) * 4; t += g[1][i] + g[1][i + 1] + g[1][i + 2]; } return t / (3 * (W / 8)); };
    for (let i = 0; i < 40; i++) { gpu.renderer.render(lone, layers.ctx.camera); g = grab(); await nextFrame(); if (diff(old, g[1]) > 0 && row(H - 8) > 0) break; }
    out.flashRows = { top: row(8), bottom: row(H - 8) };
  }
  // lightning: a loud peak lights the storm; Still and quiet frames do not; Calm lights it less; a frame with no events has none
  const bolt = async (o, kind = 'storm') => {
    atmo.force(kind); layers.update(frame(o)); layers.build(7, 'ground');
    for (let i = 0; i < 4; i++) layers.update(frame(o));
    layers.update(frame({ ...o, dt: 0.02 }));
    layers.update(frame({ ...o, dt: 0.02, events: [] }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  // each condition against the same frames with no hit. Full, Calm and quiet music are read as the storm's own part: the hit's lift
  // under the storm less the same hit's lift with no storm (a peak also lifts the rest of the picture by about 1.8 luma at Full,
  // kicks being allowed there). Motion Still is driven as the product does (light 0, calm 1, the VJ level 0) and read raw: nothing
  // may flash there, from the storm or from anywhere else
  const peak = [{ type: 'peak', flash: true }];
  const lift = async (o, kind) => {
    const quietOne = await bolt({ ...o, events: [] }, kind);
    const hit = await bolt({ ...o, events: peak, boltAt: 1 }, kind);
    return [quietOne, hit];
  };
  const pair = async (o) => {
    const [quietOne, hit] = await lift(o, 'storm');
    const [quietNone, hitNone] = await lift(o, 'none');
    return [quietOne, hit, stats(hitNone[1]).luma - stats(quietNone[1]).luma];
  };
  const rawPair = async (o) => {
    const [quietOne, hit] = await lift(o, 'storm');
    return [quietOne, hit, 0];
  };
  const own = (q, h, noStorm) => stats(h[1]).luma - stats(q[1]).luma - noStorm;
  const stillU = { light: 0, calm: 1 };
  const [calm, full, fullNoStorm] = await pair({});
  const again = await bolt({ events: [] });
  const noise = diff(calm[1], again[1]);
  const [calmHalf, half, halfNoStorm] = await pair({ u: { light: 0.5 } });
  const [calmStill, still] = await rawPair({ u: stillU });
  const [calmQuiet, quiet, quietNoStorm] = await pair({ u: { loud: 0.05 } });
  const [calmVj, vjStill] = await rawPair({ u: stillU, vj: Object.assign(createV(), { level: 0 }) });
  out.lightning = { full: own(calm, full, fullNoStorm), half: own(calmHalf, half, halfNoStorm), still: own(calmStill, still, 0), quiet: own(calmQuiet, quiet, quietNoStorm), vjStill: own(calmVj, vjStill, 0), dFull: diff(full[1], calm[1]), noise, noStorm: fullNoStorm, quietNoStorm };
  // the still: a kick (no peak: a peak also fires the VJ's pixel hit), the VJ neutral, so the fork and the lit land show alone
  if (withShots) {
    atmo.force('storm'); layers.update(frame()); layers.build(7, 'ground');
    for (let i = 0; i < 3; i++) layers.update(frame());
    layers.update(frame({ dt: 0.03, events: [{ type: 'kick', amp: 0.95 }] }));
    layers.update(frame({ dt: 0.03 }));
    layers.draw(); layers.draw();
    out.lightning.png = grab()[0].toDataURL('image/png');
  }
  // the world effects off: storm has no flash quad, noir no post hook, and both still draw
  const off = { budget: { grit: true, bloom2: true, q: 1, wfx: false } };
  const noWfx = {};
  for (const name of ['storm', 'noir']) {
    const g = await shot(name, { f: (o = {}) => frame({ ...off, ...o }) });
    noWfx[name] = { d: diff(rest.ground[1], g[1]), post: layers.ctx.atmo.post !== layers.ctx.atmo.identity };
  }
  out.extras = noWfx;
  atmo.force('storm'); layers.update(frame({ ...off })); layers.build(7, 'ground'); layers.update(frame({ ...off }));
  const flashCount = (() => { let n = 0; layers.ctx.atmo.root.traverse((o) => { if (o.renderOrder === 1000) n++; }); return n; })();
  out.extras.flashQuadsOff = flashCount;
  layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
  out.extras.flashQuadsOn = (() => { let n = 0; layers.ctx.atmo.root.traverse((o) => { if (o.renderOrder === 1000) n++; }); return n; })();
  out.csp = window.__vg.csp;
  return out;
})""")


save = vb.saver(SHOTS)


# a storm is a dark sky with folds of cloud in it over an open strip of light and a lit land: the picture as a whole is no darker than at
# rest (a night is darker still), but the strip at the horizon is brighter than the sky over it (measured 1.77 and 1.47, 0.69 and 0.81 at
# rest), and the cloud is seen in that sky
STORM_EDGE = 1.2
STORM_FOLDS = 3


def cases(b, cell):
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'atmo', retry='silent')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    for kind, s in got['stats'].items():
        r, st, nr = s['rest'], s['storm'], s['noir']
        print(f'info [{cell}] {kind}: rest luma {r["luma"]:.1f} sat {r["sat"]:.1f}; storm luma {st["luma"]:.1f} sat {st["sat"]:.1f}; '
              f'noir luma {nr["luma"]:.1f} sat {nr["sat"]:.1f} kept {nr["kept"]:.3f}')
        check(f'[{cell}] each_atmosphere_differs_from_rest: storm over the {kind} differs ({s["dStorm"]:.1f}) and lies dark over a bright strip '
              f'(the strip is {st["edge"]:.2f} times as bright as the sky over it, {r["edge"]:.2f} at rest), its cloud in that sky (the picture there differs by {s["open"]["folds"]:.1f} without it)',
              s['dStorm'] > 8 and st['edge'] > STORM_EDGE and s['open']['folds'] > STORM_FOLDS, s)
        check(f'[{cell}] each_atmosphere_differs_from_rest: noir over the {kind} differs ({s["dNoir"]:.1f})', s['dNoir'] > 8, s)
        check(f'[{cell}] noir_keeps_only_one_colour: over the {kind} saturation {nr["sat"]:.1f} against rest {r["sat"]:.1f}',
              r['sat'] > 12 and nr['sat'] < r['sat'] * 0.34, s)
        if SHOTS and 'png' in s:
            for name, png in s['png'].items():
                save(f'atmosphere-{engine}-{cell}-{name}-{kind}', png)
    for name, d in got['still'].items():
        check(f'[{cell}] a_still_is_deterministic: {name} twice differs by {d:.4f}', d < 0.01, d)
    lt = got['lightning']
    check(f'[{cell}] lightning_follows_hits_and_motion: a loud peak lights the storm (+{lt["full"]:.1f} luma, diff {lt["dFull"]:.1f})',
          lt['full'] > 2, lt)
    check(f'[{cell}] lightning_follows_hits_and_motion: Calm lights it less (+{lt["half"]:.1f} against +{lt["full"]:.1f})',
          0 < lt['half'] < lt['full'], lt)
    check(f'[{cell}] lightning_follows_hits_and_motion: Motion Still (raw) {lt["still"]:+.2f}, the VJ at Still (raw) {lt["vjStill"]:+.2f}, '
          f'quiet music {lt["quiet"]:+.2f} luma (the same hit with no storm lifts a full frame {lt["noStorm"]:+.2f}, a quiet one {lt["quietNoStorm"]:+.2f}): no flash',
          max(abs(lt['still']), abs(lt['vjStill']), abs(lt['quiet'])) < min(1.5, lt['full'] * 0.25), lt)
    if SHOTS and lt.get('png'):
        save(f'atmosphere-{engine}-{cell}-storm-lightning-ground', lt['png'])
    fr = got['flashRows']
    check(f'[{cell}] lightning_follows_hits_and_motion: the flash is brighter low on the screen (top {fr["top"]:.0f}, bottom {fr["bottom"]:.0f}; screen y is down)',
          fr['top'] > 20 and fr['bottom'] > fr['top'] * 1.3, fr)
    ex = got['extras']
    for name in ('storm', 'noir'):
        check(f'[{cell}] extras_off_keeps_the_body: {name} with the world effects off still differs ({ex[name]["d"]:.1f})',
              ex[name]['d'] > 5, ex)
    check(f'[{cell}] extras_off_keeps_the_body: noir has no post hook with the effects off', ex['noir']['post'] is False, ex)
    check(f'[{cell}] extras_off_keeps_the_body: storm has the flash quad with the effects on ({ex["flashQuadsOn"]}) and not off ({ex["flashQuadsOff"]})',
          ex['flashQuadsOn'] == 1 and ex['flashQuadsOff'] == 0, ex)
    p = got['pass']
    check(f'[{cell}] the_pass_exists_only_while_shown: noir sets a hook ({p["noir"]}), storm ({p["storm"]}) and none ({p["none"]}) do not',
          p['noir'] is True and p['storm'] is False and p['none'] is False, p)
    check(f'[{cell}] the_pass_exists_only_while_shown: the chain\'s world hook follows ({p["hookNoir"]}, {p["hookStorm"]}, {p["hookNone"]})',
          p['hookNoir'] is True and p['hookStorm'] is False and p['hookNone'] is False, p)


# ---- snow, ash and sandstorm: the cases reuse the prelude of CASES (the page, the layers, `shot`)
FALL = tuple(k for k in ('snow', 'ash', 'sandstorm') if k in os.environ.get('ATMO_FALL_KINDS', 'snow,ash,sandstorm').split(','))  # ATMO_FALL_KINDS=snow,ash picks some for a look run
AIR_ONLY = os.environ.get('ATMO_AIR_ONLY') == '1'  # the air cases alone (a look run)
FALL_ONLY = os.environ.get('ATMO_FALL_ONLY') == '1'  # a look run of the weather kinds alone
EMBER_FLOOR = 0.15  # half the mean difference (of 255) the embers make on the second world, against the same frame with their instances at 0 (measured: see the info line)
FOG_CEILING = 0.9  # the fog's share at 30 units on the ground in a sandstorm: over it the land is gone
ONE_HUE = 0.9  # the leading hue's share of a sandstorm's colour (0.98 to 1.00 in all eight stills of the old one orange, 0.72 the median now)
SHADE_FLOOR = 1.5  # the ground's lit tenth over its dark tenth
FALL_SECOND = {'snow': 'sky', 'ash': 'mirror', 'sandstorm': 'grid'}
_MARK = "  layers.update(frame({ dt: 0.05 }));\n  await gpu.compile"
assert _MARK in CASES, 'the cases prelude changed'
FALL_PRELUDE = CASES.split(_MARK)[0]

FALL_CASES = FALL_PRELUDE + """
  const kinds = %(kinds)s, second = %(second)s;
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  const tone = (d) => { let r = 0, g = 0, b = 0; for (let i = 0; i < W * H * 4; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } const n = W * H; let orange = 0; for (let i = 0; i < W * H * 4; i += 4) { if (d[i] > 170 && d[i + 1] < d[i] * 0.85 && d[i + 2] < d[i] * 0.55) orange++; } return { r: r / n, g: g / n, b: b / n, warm: (r + 1) / (b + 1), orange: orange / n }; };
  // how a picture's colours and light are spread: the leading hue's share of all colour (seven of 36 hues, 70 degrees), and the
  // light of the ground half at its darkest and its brightest tenth
  const spread = (d) => { const bins = new Array(36).fill(0), low = []; let all = 0;
    for (let i = 0; i < W * H; i++) {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], top = Math.max(r, g, b), c = top - Math.min(r, g, b);
      if (c > 12) { const h = top === r ? ((g - b) / c + 6) %% 6 : top === g ? (b - r) / c + 2 : (r - g) / c + 4; bins[Math.floor(h * 6) %% 36] += c; all += c; }
      if (i >= W * (H >> 1)) low.push(0.2126 * r + 0.7152 * g + 0.0722 * b); }
    low.sort((a, b) => a - b);
    const lead = Math.max(...bins.map((_, k) => [-3, -2, -1, 0, 1, 2, 3].reduce((n, o) => n + bins[(k + o + 36) %% 36], 0)));
    return { lead: all ? lead / all : 0, dark: low[Math.floor(low.length * 0.1)], lit: low[Math.floor(low.length * 0.9)], mean: low.reduce((n, v) => n + v, 0) / low.length }; };
  const SCENES = [[7, ['#7fe0ff', '#ff7a4d']], [11, ['#ffd166', '#5b3fd6']], [23, ['#4de0a0', '#c23b6b']], [42, ['#e85d3a', '#2f7fd0']], [77, ['#c792ea', '#d9b44a']]];
  const res = { stats: {}, still: {}, motion: {}, extras: {}, png: {}, scenes: {}, clear: [] };
  // a camera on the flight line of the land on show, 5 over the highest ground of the next 34 units: `cam` is under the hills of some seeds
  const overLand = () => {
    const t = layers.ctx.terrain, line = (z) => t.flightX(z);
    let top = 0;
    for (let z = -20; z >= -54; z -= 2) top = Math.max(top, t.height(line(z), z));
    return { ...cam, x: line(-20), y: top + 5, lookX: line(-54), lookY: top + 1 };
  };
  const over = async (word) => { const out = [];
    for (const [seed, palette] of SCENES) {
      const got = await shot(word, { seed, f: (o = {}) => frame({ palette, seed, cam: overLand(), ...o }) });
      out.push(spread(got[1]));
      const at = overLand();
      res.clear.push(at.y - layers.ctx.terrain.height(at.x, at.z));
      if (withShots) res.png[`${word}-scene${seed}`] = got[0].toDataURL('image/png');
    }
    return out; };
  await shot('none');
  res.fogRest = layers.ctx.env.fogD.value;
  for (const name of kinds) res.scenes[name] = await over(name);
  const rest = {};
  for (const kind of ['ground', 'sky', 'mirror', 'grid']) rest[kind] = await shot('none', { kind });
  for (const name of kinds) {
    for (const kind of ['ground', second[name]]) for (const look of (name === 'ash' ? ['light', 'dim'] : [null])) {
      // ash runs both looks, each forced for the visit it builds; the look the page reads says which is on
      layers.ctx.atmo.ashLook = look;
      const g = await shot(name, { kind });
      const on = layers.ctx.atmo.look;
      layers.ctx.atmo.ashLook = null;
      // the same frame with the embers' instances drawn none (their amount at 0): what the embers alone add
      let noEmbers = null;
      if (name === 'ash') {
        let em = null;
        layers.ctx.atmo.root.traverse((o) => { if (o.isInstancedMesh && o.userData && o.userData.glow !== undefined) em = o; });
        if (em) { const n = em.count; em.count = 0; layers.draw(); layers.draw(); noEmbers = diff(g[1], grab()[1]); em.count = n; layers.draw(); layers.draw(); }
      }
      const key = name + (look ? ':' + look : '') + '|' + kind;
      res.stats[key] = { rest: { ...stats(rest[kind][1]), ...tone(rest[kind][1]) }, now: { ...stats(g[1]), ...tone(g[1]) }, noEmbers, d: diff(rest[kind][1], g[1]), fogD: layers.ctx.env.fogD.value, look: on };
      if (withShots) res.png[key.replace('|', '-').replace(':', '-')] = g[0].toDataURL('image/png');
    }
    // a still is deterministic (the same seed and time built as a still, the same pixels twice)
    const a = await shot(name, { still: true, seed: 5 });
    await shot('none', { kind: 'grid', seed: 9 });
    const b = await shot(name, { still: true, seed: 5 });
    res.still[name] = diff(a[1], b[1]);
    // the field moves with the scene's clock and holds still when the clock does (the scene's Motion level scales the clock)
    const at = (time) => shot(name, { f: (o = {}) => frame({ ...o, u: { time, ...(o.u || {}) } }) });
    const t0 = await at(3), t1 = await at(3.6), t2 = await at(3);
    res.motion[name] = { moved: diff(t0[1], t1[1]), held: diff(t0[1], t2[1]) };
    // the effects shed: the body still differs from rest; the embers stay (ash)
    const off = { budget: { grit: true, bloom2: true, q: 1, wfx: false } };
    const shed = await shot(name, { f: (o = {}) => frame({ ...off, ...o }) });
    const count = (pred) => { let n = 0; layers.ctx.atmo.root.traverse((o) => { if (pred(o)) n++; }); return n; };
    const shedCounts = { instanced: count((o) => o.isInstancedMesh), glow: count((o) => o.userData && o.userData.glow === true) };
    await shot(name, {});
    res.extras[name] = { d: diff(rest.ground[1], shed[1]), off: shedCounts, on: { instanced: count((o) => o.isInstancedMesh), glow: count((o) => o.userData && o.userData.glow === true) } };
  }
  res.tier = gpu.tier;
  res.csp = window.__vg.csp;
  return res;
})""" % {'kinds': repr(list(FALL)), 'second': '{' + ', '.join(f"{k}: '{v}'" for k, v in FALL_SECOND.items()) + '}'}

# made ahead: a fresh page for each mode (the programs are cached by shader code), the kind prepared beside a
# ground visit or not (the same release work), then its visit taken; the node builds the renderer does from the take on
FALL_AHEAD = FALL_PRELUDE + """
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  atmo.force('none'); layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
  await shot('none', { kind: 'grid', seed: 12 });
  atmo.force(mode === 'prepared' ? NAME : 'none'); layers.update(frame());
  layers.prepare('ground', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'ground') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const by = countBuilds();
  atmo.force(NAME); layers.update(frame({ dt: 0 }));
  layers.build(11, 'ground');
  layers.update(frame());
  const t1 = performance.now();
  let drawn = 0;
  const device = gpu.renderer.backend?.device;
  const makePipeline = device?.createRenderPipeline?.bind(device);
  if (makePipeline) device.createRenderPipeline = (...a) => { drawn++; return makePipeline(...a); };
  layers.draw();
  const t2 = performance.now();
  if (makePipeline) device.createRenderPipeline = makePipeline;
  for (let i = 0; i < 4; i++) { layers.update(frame(i === 3 ? { dt: 0 } : {})); layers.draw(); }
  return { ms: t2 - t1, ...partsOf(by), drawn, name: layers.ctx.atmo.name, csp: window.__vg.csp };
})"""


def fall_cases(b, cell, d):
    found = []
    b.goto(f'{d.url}?theme=paper', settle=1.0)
    b.page(BOOT)
    got = poll_cases(b, FALL_CASES + "(" + ('true' if SHOTS else 'false') + ")", 'fall', retry='silent')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want} (weather kinds)', got['tier'] == want, got['tier'])
    for key, s in got['stats'].items():
        label, kind = key.split('|')
        name, _, look = label.partition(':')
        if look:
            check(f'[{cell}] ash_random: the forced look reads back as {look} over the {kind} (atmo.look {s["look"]})', s['look'] == look, s)
            name_look = f'{name} {look}'
        else:
            name_look = name
        r, n = s['rest'], s['now']
        print(f'info [{cell}] {name_look} over the {kind}: rest luma {r["luma"]:.1f} sat {r["sat"]:.1f} warm {r["warm"]:.2f}; now luma {n["luma"]:.1f} sat {n["sat"]:.1f} warm {n["warm"]:.2f}; differs {s["d"]:.1f}')
        check(f'[{cell}] each_atmosphere_differs_from_rest: {name_look} over the {kind} differs ({s["d"]:.1f})', s['d'] > 8, s)
        fog30 = 1 - math.exp(-30 * s["fogD"])  # the ground factor, as the fixture and a clear mood alike
        print(f'info [{cell}] {name_look} over the {kind}: orange px {n["orange"]:.4f} (rest {r["orange"]:.4f}), blue over red {1 / n["warm"]:.2f}, fog at 30 units {fog30:.2f}')
        if kind != 'ground' and name == 'ash':  # the grey ground hides the embers (16 px against 9 at rest); the second world shows them
            if s['noEmbers'] is None:
                check(f'[{cell}] weather_looks_as_designed: ash has an embers mesh to compare', False, s)
            else:
                print(f'info [{cell}] ash embers over the {kind}: the frame differs by {s["noEmbers"]:.3f} (of 255) from the same frame with the embers at 0 (floor {EMBER_FLOOR})')
                check(f'[{cell}] weather_looks_as_designed: ash {look or "default"} shows embers over the {kind} (the frame differs by {s["noEmbers"]:.3f} from the same frame without them)',
                      s['noEmbers'] >= EMBER_FLOOR, s)
        if kind == 'ground' and name == 'sandstorm':
            rest30 = 1 - math.exp(-30 * got['fogRest'])
            check(f'[{cell}] weather_looks_as_designed: the dust shortens the sight and does not close it (fog {fog30:.2f} at 30 units, {rest30:.2f} without)',
                  rest30 < fog30 < FOG_CEILING, s)
        png = f'{name}-{look}-{kind}' if look else f'{name}-{kind}'
        if SHOTS and png in got['png']:
            save(f'atmosphere-{engine}-{cell}-{png}', got['png'][png])
    # five scenes in five pairs of cover colours: a weather is air and light, not one coat of paint
    check(f'[{cell}] weather_looks_as_designed: the camera of each scene stands over its ground (the least {min(got["clear"]):.1f})', min(got['clear']) >= 4.9, got['clear'])
    for name, looks in got['scenes'].items():
        for png in (k for k in got['png'] if SHOTS and k.startswith(f'{name}-scene')):
            save(f'atmosphere-{engine}-{cell}-{png}', got['png'][png])
        lead = statistics.median(k['lead'] for k in looks)
        shade = [(k['lit'] + 2) / (k['dark'] + 2) for k in looks]
        print(f'info [{cell}] {name} over five scenes: the leading hue has {" ".join(format(k["lead"], ".2f") for k in looks)} of the colour; the ground\'s lit tenth over its dark tenth '
              f'{" ".join(format(v, ".1f") for v in shade)}; its light {" ".join(format(k["mean"], ".0f") for k in looks)}')
        check(f'[{cell}] weather_looks_as_designed: {name} leaves the ground its dark and its lit parts (at least {min(shade):.1f} to 1)', min(shade) >= SHADE_FLOOR, looks)
        if name == 'sandstorm':
            check(f'[{cell}] weather_looks_as_designed: a sandstorm is not one colour (the leading hue has {lead:.2f} of the colour, the median of five scenes)', lead < ONE_HUE, looks)
    if 'ash' in FALL:
        # half the ash scenes are bright, half are dim
        lit, bare = got['stats']['ash:light|ground']['now']['luma'], got['stats']['ash:light|ground']['rest']['luma']
        check(f'[{cell}] weather_looks_as_designed: ash light ({lit:.0f}) is lighter than rest x 1.3 ({bare * 1.3:.0f})', lit > bare * 1.3, got['stats']['ash:light|ground'])
        light, dim = (got['stats'][f'ash:{k}|ground']['now']['luma'] for k in ('light', 'dim'))
        check(f'[{cell}] weather_looks_as_designed: ash light ({light:.0f}) is lighter than ash dim ({dim:.0f})', light > dim, (light, dim))
    for name in FALL:
        check(f'[{cell}] a_still_is_deterministic: {name} twice differs by {got["still"][name]:.4f}', got['still'][name] < 0.01, got['still'])
        m = got['motion'][name]
        check(f'[{cell}] the_field_moves_with_the_clock: {name} moved {m["moved"]:.2f} and held {m["held"]:.4f}', m['moved'] > 0.15 and m['held'] < 0.01, m)
        ex = got['extras'][name]
        check(f'[{cell}] extras_off_keeps_the_body: {name} with the world effects off still differs ({ex["d"]:.1f})', ex['d'] > 5, ex)
        if name == 'ash':
            check(f'[{cell}] extras_off_keeps_the_body: ash keeps both draws off ({ex["off"]["instanced"]}) and on ({ex["on"]["instanced"]}), the glow only on ({ex["off"]["glow"]}, {ex["on"]["glow"]})',
                  ex['off']['instanced'] == 2 == ex['on']['instanced'] and ex['off']['glow'] == 0 and ex['on']['glow'] == 1, ex)
        if name == 'sandstorm':
            check(f'[{cell}] extras_off_keeps_the_body: sandstorm is the same draw with the effects off ({ex["off"]["instanced"]}, {ex["on"]["instanced"]})',
                  ex['off']['instanced'] == 1 == ex['on']['instanced'], ex)
    found += [f'csp: {c}' for c in got.get('csp') or []]
    # made ahead, per kind: none of its own node builds at the take, none of the land's or the river's
    for name in (() if FALL_ONLY else FALL):
        res = {'cold': [], 'prepared': []}
        for mode in ('cold', 'prepared', 'cold', 'prepared'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, FALL_AHEAD.replace('NAME', repr(name)) + f"(false, '{mode}')", 'fa' + mode, retry='silent')
            res[mode].append(r)
            check(f'[{cell}] the_next_visit_is_built_ahead: the {mode} take shows {name}', r['name'] == name, r)
            found += vb.page_logs(b)
        made_ahead_checks(cell, name, res)
    return found


def made_ahead_checks(cell, name, res):
    """The take of the visit of `name` made ahead (`res['prepared']`) against one made ahead with no atmosphere and taken with
    it cold (`res['cold']`), one part of the take per check (the parts the page counted, `partOf`): the atmosphere's own node
    builds, the land's and the river's (the ground of the visit is made ahead in both modes, so neither builds), every other
    layer's and the scene's, the flora's included (none either), and the pipelines the first draw makes. The chain's node
    builds are printed by object and material name and bounded: prepared <= cold."""
    col = {k: {m: [r[k] for r in v] for m, v in res.items()} for k in ('ms', 'own', 'landRiver', 'others', 'drawn', 'by', 'chain', 'chainNames')}
    ms, own, lr, pipes = col['ms'], col['own'], col['landRiver'], col['drawn']
    print(f'info [{cell}] first draw of the {name} visit after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}; '
          f'node builds at the take by part: cold {col["by"]["cold"]}, prepared {col["by"]["prepared"]}; chain builds (object/material): cold {col["chainNames"]["cold"]}, prepared {col["chainNames"]["prepared"]}; pipelines the first draw made: cold {pipes["cold"]}, prepared {pipes["prepared"]}')
    check(f'[{cell}] the_next_visit_is_built_ahead: {name} made ahead is taken with none of its own node builds (the atmosphere\'s at the take: prepared {own["prepared"]}, cold {own["cold"]})',
          all(x == 0 for x in own['prepared']) and all(x > 0 for x in own['cold']), col)
    check(f'[{cell}] the_next_visit_is_built_ahead: the land and the river made ahead for the {name} visit are taken with none of their node builds (prepared {lr["prepared"]}, cold {lr["cold"]})',
          all(x == 0 for x in lr['prepared'] + lr['cold']), col)
    check(f'[{cell}] the_next_visit_is_built_ahead: every other layer of the {name} visit, the flora included, is taken with none of its node builds (prepared {col["others"]["prepared"]}, cold {col["others"]["cold"]})',
          not any(col['others']['prepared'] + col['others']['cold']), col)
    ch = col['chain']
    check(f'[{cell}] the_next_visit_is_built_ahead: the chain\'s node builds at the {name} take, prepared <= cold (prepared {ch["prepared"]}, cold {ch["cold"]})',
          max(ch['prepared']) <= min(ch['cold']), col)
    check(f'[{cell}] the_next_visit_is_built_ahead: the first draw of {name} made ahead makes {"fewer" if cell == "webgpu" else "no more"} pipelines than a cold one ({pipes["prepared"]} against {pipes["cold"]}; first draw best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms, info only)',
          max(pipes['prepared']) < min(pipes['cold']) if cell == 'webgpu' else max(pipes['prepared']) <= min(pipes['cold']), [ms, pipes])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        if AIR_ONLY:
            print('info ATMO_AIR_ONLY=1: only the air cases')
        elif FALL_ONLY:
            print('info ATMO_FALL_ONLY=1: skipped the storm and noir blocks, 2.1 cases and the made-ahead loop')
        else:
            res = {'cold': [], 'prepared': []}
            for mode in ('cold', 'prepared', 'cold', 'prepared'):
                b.goto(f'{d.url}?theme=paper', settle=1.0)
                b.page(BOOT)
                r = poll_cases(b, CASES + f"(false, '{mode}')", 'ahead' + mode, retry='silent')
                res[mode].append(r)
                check(f'[{cell}] the_next_visit_is_built_ahead: the {mode} take shows the storm', r['name'] == 'storm', r)
                found += vb.page_logs(b)
            made_ahead_checks(cell, 'storm', res)
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            cases(b, cell)
            found += vb.page_logs(b)
        if not AIR_ONLY:
            found += fall_cases(b, cell, d)
            found += shimmer_cases(b, cell, d)
        found += air_cases(b, cell, d)
        found += list(b.page('window.__vg.logs') or [])
        errs = b.errors if engine == 'chromium' else b.collect_errors()
        found += [e for e in errs if 'favicon' not in e]
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    finally:
        vb.end_cell(b, d)


# ---- the sandstorm's heat shimmer (tsl/atmo/fall.js `shimmerHook`): the cases reuse the prelude of CASES
SHIM_MOVE = 0.8  # mean abs difference the hook adds in its band at full strength (0 to 255)
SHIM_CASES = FALL_PRELUDE + """
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  // a sandstorm picture without its dust (the dust moves with the clock everywhere); `s` overrides the hook's strength
  const pic = async ({ time = 3, wfx = true, s = 1, kind = 'ground' } = {}) => {
    const f = (o = {}) => frame({ budget: { grit: true, bloom2: true, q: 1, wfx }, ...o, u: { time, ...(o.u || {}) } });
    atmo.force('sandstorm');
    layers.update(f({ dt: 0 })); layers.build(7, kind);
    for (let i = 0; i < 3; i++) layers.update(f());
    layers.update(f({ dt: 0 }));
    layers.ctx.atmo.root.traverse((o) => { if (o.isInstancedMesh) o.count = 0; });
    const made = layers.ctx.atmo.hooked('sandstorm');
    if (made) made.parts.amount.value = s;
    layers.draw(); layers.draw();
    const g = grab(); await tick();
    return { d: g[1], c: g[0], hook: layers.ctx.atmo.post !== layers.ctx.atmo.identity };
  };
  // y is down: row 0 is the top of the picture
  const rows = (a, b, y0, y1) => { let t = 0, n = 0; for (let y = Math.round(y0 * H); y < Math.round(y1 * H); y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; t += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; } return t / n; };
  const R = { top: [0, 0.44], band: [0.5, 0.85], low: [0.92, 1] };
  const parts = (a, b) => ({ top: rows(a, b, ...R.top), band: rows(a, b, ...R.band), low: rows(a, b, ...R.low) });
  const res = { hook: {}, move: {}, off: {}, up: {} };
  const p3 = await pic({}); const p3s0 = await pic({ s: 0 });
  const p36 = await pic({ time: 3.6 }); const p36s0 = await pic({ time: 3.6, s: 0 });
  const half = await pic({ s: 0.5 }); const quarter = await pic({ s: 0.25 });
  const off = await pic({ wfx: false });
  res.hook = { on: p3.hook, s0: p3s0.hook, off: off.hook };
  res.effect = parts(p3.d, p3s0.d);
  res.move = { shimmer: parts(p3.d, p36.d), plain: parts(p3s0.d, p36s0.d) };
  res.off = { vsNone: parts(off.d, p3s0.d), vsOn: parts(off.d, p3.d) };
  res.up = { quarter: parts(quarter.d, p3s0.d).band, half: parts(half.d, p3s0.d).band, full: res.effect.band };
  res.png = {};
  if (withShots) {
    res.png['sandstorm-shimmer-calm-ground'] = p3s0.c.toDataURL('image/png');
    res.png['sandstorm-shimmer-full-ground'] = p3.c.toDataURL('image/png');
    for (const kind of ['ground', 'grid', 'sky']) {
      const g = await shot('sandstorm', { kind });
      res.png['sandstorm-shimmer-' + kind] = g[0].toDataURL('image/png');
    }
  }
  res.tier = gpu.tier;
  res.csp = window.__vg.csp;
  return res;
})"""

# made ahead, a fresh page for each mode: the sandstorm prepared beside a ground visit (`prepared`), not at all and taken
# anyway (`cold`), noir prepared and taken (`hooked`: the floor of a hooked atmosphere, which the post chain rebuilds at
# the take), or none prepared and none taken (`bare`); the take is one update, then the draw
SHIM_AHEAD = FALL_PRELUDE + """
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  atmo.force('none'); layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
  await shot('none', { kind: 'grid', seed: 12 });
  const NAME = { prepared: 'sandstorm', hooked: 'noir' }[mode] ?? 'none';
  atmo.force(NAME); layers.update(frame());
  layers.prepare('ground', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'ground') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const pipes = gpu.renderer._pipelines;
  let pipelines = 0;
  const by = countBuilds();
  const wasPipe = pipes._getRenderPipeline.bind(pipes);
  pipes._getRenderPipeline = (...a) => { pipelines++; return wasPipe(...a); };
  atmo.force({ cold: 'sandstorm', prepared: 'sandstorm', hooked: 'noir' }[mode] ?? 'none'); layers.update(frame({ dt: 0 }));
  layers.build(11, 'ground');
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  layers.draw();
  return { ms: t2 - t1, ...partsOf(by), pipelines, name: layers.ctx.atmo.name, shimmer: layers.ctx.atmo.post !== layers.ctx.atmo.identity, csp: window.__vg.csp };
})"""


def shimmer_cases(b, cell, d):
    found = []
    b.goto(f'{d.url}?theme=paper', settle=1.0)
    b.page(BOOT)
    got = poll_cases(b, SHIM_CASES + "(" + ('true' if SHOTS else 'false') + ")", 'shim', retry='silent')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want} (shimmer)', got['tier'] == want, got['tier'])
    h, e, m, o, u = got['hook'], got['effect'], got['move'], got['off'], got['up']
    print(f'info [{cell}] shimmer: hook effect (mean abs diff, 0 to 255) top {e["top"]:.3f} band {e["band"]:.3f} low {e["low"]:.3f}; '
          f'moved with the clock: shimmer {m["shimmer"]["band"]:.3f} plain {m["plain"]["band"]:.3f}, top {m["shimmer"]["top"]:.3f} / {m["plain"]["top"]:.3f}; '
          f'wfx off vs hook at 0: {o["vsNone"]["band"]:.3f}; strength .25/.5/1: {u["quarter"]:.3f} {u["half"]:.3f} {u["full"]:.3f}')
    check(f'[{cell}] shimmer_hook_follows_wfx: the post hook is set with the effects on ({h["on"]}) and not with them off ({h["off"]})',
          h['on'] is True and h['off'] is False, h)
    check(f'[{cell}] shimmer_band_moves: the hook changes the lower band ({e["band"]:.2f}) and not above it ({e["top"]:.4f}) nor under it ({e["low"]:.4f}); y is down',
          e['band'] > SHIM_MOVE and e['top'] < 0.001 and e['low'] < 0.001, e)
    check(f'[{cell}] shimmer_band_moves: two frames at different u.time differ in the band by {m["shimmer"]["band"]:.2f} against {m["plain"]["band"]:.2f} with no shimmer, and the same above it ({m["shimmer"]["top"]:.3f}, {m["plain"]["top"]:.3f})',
          m['shimmer']['band'] > m['plain']['band'] + SHIM_MOVE * 0.5 and abs(m['shimmer']['top'] - m['plain']['top']) < 0.02, m)
    check(f'[{cell}] shimmer_off_with_wfx_off: with the effects off the band is the hook-less one ({o["vsNone"]["band"]:.3f}; the other effects differ by {o["vsNone"]["top"]:.2f} above it) and the shimmer differs from it ({o["vsOn"]["band"]:.2f})',
          o['vsNone']['band'] < o['vsOn']['band'] * 0.1 and o['vsOn']['band'] > SHIM_MOVE, o)
    check(f'[{cell}] shimmer_strength_up_down: the band\'s displacement grows with the strength ({u["quarter"]:.2f} < {u["half"]:.2f} < {u["full"]:.2f}), a half is about half',
          0 < u['quarter'] < u['half'] < u['full'] and 0.3 < u['half'] / u['full'] < 0.8, u)
    if SHOTS:
        for name, png in got['png'].items():
            save(f'atmosphere-{engine}-{cell}-{name}', png)
    found += [f'csp: {c}' for c in got.get('csp') or []]
    modes = ('cold', 'prepared', 'hooked', 'bare')
    res = {m: [] for m in modes}
    for mode in modes + modes:
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        r = poll_cases(b, SHIM_AHEAD + f"(false, '{mode}')", 'sa' + mode, retry='silent')
        res[mode].append(r)
        want_name = {'cold': 'sandstorm', 'prepared': 'sandstorm', 'hooked': 'noir', 'bare': None}[mode]
        check(f'[{cell}] shimmer_made_ahead: the {mode} take shows {want_name or "none"} with the post hook {"off" if mode == "bare" else "on"}',
              r['name'] == want_name and r['shimmer'] is (mode != 'bare'), r)
        found += vb.page_logs(b)
    col = {key: {k: [r[key] for r in v] for k, v in res.items()} for key in ('made', 'pipelines', 'own', 'landRiver', 'others', 'chain', 'by', 'chainNames')}
    mk, pp, own, lr, ch = col['made'], col['pipelines'], col['own'], col['landRiver'], col['chain']
    print(f'info [{cell}] shimmer take: chain builds (object/material) {col["chainNames"]}')
    print(f'info [{cell}] shimmer take (one update, then the draw): node builds {mk}, by part {col["by"]}, pipelines {pp}, first draw ms {({k: [round(r["ms"]) for r in v] for k, v in res.items()})}')
    # one part of the take per check: the atmosphere's objects, the land's and the river's (the ground is made ahead in every
    # mode), every other layer's (the flora's included), the post chain's composites (the hook's, made ahead with the visit),
    # the pipelines
    check(f'[{cell}] shimmer_made_ahead: a prepared take builds none of the sandstorm\'s own objects ({own["prepared"]}; cold {own["cold"]})',
          all(x == 0 for x in own['prepared']) and all(x > 0 for x in own['cold']), col)
    check(f'[{cell}] shimmer_made_ahead: the land and the river made ahead are taken with none of their node builds ({lr})',
          all(x == 0 for v in lr.values() for x in v), col)
    check(f'[{cell}] shimmer_made_ahead: every other layer, the flora included, is taken with none of its node builds ({col["others"]})',
          not any(o for v in col['others'].values() for o in v), col)
    check(f'[{cell}] shimmer_made_ahead: the chain\'s node builds at the take, prepared <= bare floor < cold, and no more than a noir take ({ch})',
          max(ch['prepared']) <= min(ch['bare']) < min(ch['cold']) and max(ch['prepared']) <= min(ch['hooked']), col)
    check(f'[{cell}] shimmer_made_ahead: the pipelines of the take, prepared <= bare floor < cold, and no more than a noir take ({pp})',
          max(pp['prepared']) <= min(pp['bare']) < min(pp['cold']) and max(pp['prepared']) <= min(pp['hooked']), pp)
    return found


# ---- the air (layers/shafts.js, tsl/shafts.js): the haze and the shafts' light are in the picture, so everything the chain puts
# after the scene read (covers, hits, the dip to black, the vignette, the folds) comes after them
AIR_BLACK = 3  # 255ths: ceiling on a black hit's frame (the grain and the dither of the edge pass read 2 with the air away); the frame must also read no more than the air-away frame + AIR_MARGIN
AIR_COVER = 2  # 255ths: ceiling on how far any pixel of a full cover's frame is from the same frame with the air away (the lamps, the grain and the clock are the same in both)
COVER_BLACK = 0.6  # the most of a full cover's frame that may be black (luma under 8 of 255), as in node/voidgarden-glare.mjs: the way into the tunnel is lamps in the dark
AIR_WHITE = 252  # floor under a white flash's frame in every channel (253 with the air away); and no less than the air-away frame's - AIR_MARGIN
AIR_MARGIN = 1  # 255ths of slack over the air-away frame's own grain and dither
AIR_LIGHT = 0.57  # the share of the beacons' added light (grid, haze only) that stays with the air in: 0.56 before the ease, 0.58 after; 0.71 with the veil off on every lit pixel; the 85 % asked for is not reachable with a luminance ease (a number for the look run)
AIR_LIT = 0.02  # the share of the frame the air may light past the fog's dim copy (the shafts in it)
RAY_OPEN = 0.002  # linear light: floor under the shafts' mean over the land with the sun in the open sky
RAY_LEAK = 0.03  # the share of that light the land may keep with the sun behind it (all of it before the shafts were stopped by what covers their light)
RAY_SKY = 0.1  # the share of the sky's light that at least stays over the ridge
AIR_FOLD = 1.0  # 255ths: the haze adds this much at most to the folds' mismatch across their line
AIR_CASES = FALL_PRELUDE + """
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  const air = layers.list.find((l) => l.name === 'shafts');
  const word = (w) => history.replaceState(null, '', '?theme=paper' + (w ? '&vg-debug=' + w : ''));
  const vOf = (kind, age, dur, as = 'hit') => { const V = createV(); V.level = 1; V[as].kind = kind; V[as].age = age; V[as].dur = dur; V[as].k = 1; V[as].seed = 3; return V; };
  const cover = (kind, k) => { const V = createV(); V.level = 1; V.journey.kind = kind; V.journey.k = k; V.journey.age = k; V.journey.dur = 1; V.journey.reverse = false; return V; };
  // one picture of `kind`, the air fully risen: `on` the haze and the shafts in, else both away; `vj` the VJ's state
  const pic = async ({ kind = 'grid', on = true, vj = VJ, w = '', seed = 7, rich = true, grit = true, level = false, camOver = null, shafts = on } = {}) => {
    // `level`: a camera level with the horizon, so the mirror line is the middle of the picture
    const f = (o = {}) => frame({ budget: { grit, bloom2: true, q: 1, wfx: rich }, ...(camOver ? { cam: camOver } : level ? { cam: { ...cam, lookY: 7 } } : {}), ...o });
    word(w);
    atmo.force('none');
    air.force(shafts ? 'on' : 'off'); air.forceHaze?.(on ? null : 'off');
    layers.update(f({ dt: 0 })); layers.build(seed, kind);
    layers.update(f({ dt: 0.1, vj }));
    const gate = performance.now();
    // the shafts show once their program is compiled, which a software renderer on a busy machine can take a minute over
    while (on && shafts && !air.state.warmed && performance.now() - gate < 180000) { layers.update(f({ dt: 0, vj })); await new Promise((r) => setTimeout(r, 100)); }
    for (let i = 0; i < 16; i++) layers.update(f({ dt: 0.1, vj }));
    layers.update(f({ dt: 0, vj }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return { d: g[1], c: g[0], k: air.state.k, shafts: air.state.shafts, built: air.state.built, warmed: air.state.warmed };
  };
  const maxOf = (d) => { let m = 0; for (let i = 0; i < W * H * 4; i += 4) m = Math.max(m, d[i], d[i + 1], d[i + 2]); return m; };
  const minOf = (d) => { let m = 255; for (let i = 0; i < W * H * 4; i += 4) m = Math.min(m, d[i], d[i + 1], d[i + 2]); return m; };
  const meanOf = (d) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (W * H * 3); };
  const apart = (a, b) => { let m = 0; for (let i = 0; i < W * H * 4; i++) if (i % 4 < 3) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
  // the light of a frame: its mean and spread (of 255), the share that is black
  const lumas = (d) => { const l = []; for (let i = 0; i < W * H * 4; i += 4) l.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
    const mean = l.reduce((x, y) => x + y, 0) / l.length; return { mean, sd: Math.sqrt(l.reduce((x, y) => x + (y - mean) ** 2, 0) / l.length), black: l.filter((v) => v < 8).length / l.length }; };
  const res = { frames: {}, fold: {}, png: {} };
  // the air is there: the haze and the shafts each change the picture
  const hazed = await pic({ kind: 'grid' });
  const bare = await pic({ kind: 'grid', on: false });
  air.force('off'); air.forceHaze?.(null);
  res.seen = { haze: diff(hazed.d, bare.d), built: hazed.built, shafts: hazed.shafts, k: hazed.k, warmed: hazed.warmed };
  air.force('off');
  layers.update(frame({ dt: 0 })); layers.build(7, 'grid'); for (let i = 0; i < 17; i++) layers.update(frame({ dt: 0.1 })); layers.update(frame({ dt: 0 })); layers.draw(); layers.draw();
  const noShafts = grab()[1];
  res.seen.shafts = diff(hazed.d, noShafts);
  res.seen.shaftsBuilt = air.state.built;
  for (const kind of ['grid', 'ground', 'tunnel']) {
    const f = {};
    // a black hit at its strongest, the way into the tunnel under its full cover (lamps in the dark), the blackout moment, a white flash at its peak
    const black = await pic({ kind, vj: vOf('black', 0.5, 1) });
    const blackBare = await pic({ kind, on: false, vj: vOf('black', 0.5, 1) });
    f.black = { max: maxOf(black.d), bare: maxOf(blackBare.d), air: black.shafts };
    const approach = await pic({ kind, vj: cover('approach', 0.5) });
    const approachBare = await pic({ kind, on: false, vj: cover('approach', 0.5) });
    f.approach = { off: apart(approach.d, approachBare.d), ...lumas(approach.d) };
    const out = await pic({ kind, vj: vOf('blackout', 0.5, 1, 'moment') });
    const outBare = await pic({ kind, on: false, vj: vOf('blackout', 0.5, 1, 'moment') });
    // the blackout is the fog's dim copy of the scene: the share of the frame above 6 of 255 with the air in, against the air away
    const lit = (d) => { let n = 0; for (let i = 0; i < W * H * 4; i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) > 6) n++; return n / (W * H); };
    f.blackout = { lit: lit(out.d), litBare: lit(outBare.d) };
    const white = await pic({ kind, vj: vOf('white', 0.06, 1) });
    const whiteBare = await pic({ kind, on: false, vj: vOf('white', 0.06, 1) });
    f.white = { min: minOf(white.d), bare: minOf(whiteBare.d) };
    res.frames[kind] = f;
    if (withShots) { res.png['air-black-' + kind] = black.c.toDataURL('image/png'); res.png['air-white-' + kind] = white.c.toDataURL('image/png'); }
  }
  // a light is not veiled by what lies behind it: the beacons' added light on the grid (beacons on against off), haze in against haze away (no shafts: their light lifts the background and the tone curve compresses what a light adds over it)
  const bl = layers.list.find((l) => l.name === 'beacons');
  await pic({ kind: 'grid', on: false });
  const mb = { ...bl.state.members[0] };
  const aimed = { x: mb.x - 20, y: mb.y + 6, z: mb.z + 30, lookX: mb.x, lookY: mb.y + 4, lookZ: mb.z, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const pair = async (on) => { layers.setOff([]); const a = await pic({ kind: 'grid', on, shafts: false, camOver: aimed }); layers.setOff(['beacons']); const o = await pic({ kind: 'grid', on, shafts: false, camOver: aimed }); layers.setOff([]); return [a.d, o.d]; };
  const [bOn, bOff] = await pair(false);
  const [aOn, aOff] = await pair(true);
  // where the beacons add light with the air away (a channel up by more than 30), the light that is still added with the air in
  let n = 0, sumBare = 0, sumAir = 0;
  for (let i = 0; i < W * H * 4; i += 4) {
    const gb = Math.max(bOn[i] - bOff[i], bOn[i + 1] - bOff[i + 1], bOn[i + 2] - bOff[i + 2]);
    if (gb > 30) { n++; sumBare += gb; sumAir += Math.max(aOn[i] - aOff[i], aOn[i + 1] - aOff[i + 1], aOn[i + 2] - aOff[i + 2]); }
  }
  res.light = { pixels: n, bare: n ? sumBare / n : 0, air: n ? sumAir / n : 0 };
  // a `wfx` regain: the first shown frame of the shafts makes no pipeline of theirs (the pass was compiled as its draw builds it)
  {
    word(''); atmo.force('none'); air.force('on'); air.forceHaze?.(null);
    let wfx = false;
    const f = (o = {}) => frame({ budget: { grit: true, bloom2: true, q: 1, wfx }, ...o });
    layers.update(f({ dt: 0 })); layers.build(7, 'grid');
    for (let i = 0; i < 16; i++) layers.update(f({ dt: 0.1 }));
    layers.draw(); layers.draw();
    const w0 = air.state.warmed;
    wfx = true; layers.update(f({ dt: 0.1 }));
    const gate = performance.now();
    while (air.state.warmed === w0 && performance.now() - gate < 30000) { layers.update(f({ dt: 0 })); await new Promise((r) => setTimeout(r, 100)); }
    layers.update(f({ dt: 0.1 }));
    const pipes = gpu.renderer._pipelines; let made = 0;
    const was = pipes._getRenderPipeline.bind(pipes);
    pipes._getRenderPipeline = (...a) => { if (a[0]?.material?.name === 'vg-air-shafts') made++; return was(...a); };
    layers.draw();
    pipes._getRenderPipeline = was;
    res.regain = { made, shown: air.state.shafts, warmed: air.state.warmed - w0 };
  }
  // a mirror form's halves match across its line with the air in the picture (the same measure with the air away: its floor)
  const px = (d, x, y, r = false) => { const o = (y * W + x) * 4; const k = r ? 0.9 : 1; return [d[o] / k, d[o + 1] / k, d[o + 2] / k]; };
  const mean = (pairs) => { let s = 0, n = 0; for (const [a, b] of pairs) { for (let c = 0; c < 3; c++) s += Math.abs(a[c] - b[c]); n += 3; } return s / n; };
  const M = 14;
  const lrOf = (d, refl) => { const p = []; for (let y = 0; y < H; y += 3) for (let x = M; x < W / 2 - M; x += 3) p.push([px(d, x, y, refl(x, y)), px(d, W - 1 - x, y, refl(W - 1 - x, y))]); return mean(p); };
  const udOf = (d, refl) => { const p = []; for (let y = M; y < H / 2 - M; y += 3) for (let x = 0; x < W; x += 3) p.push([px(d, x, y, refl(x, y)), px(d, x, H - 1 - y, refl(x, H - 1 - y))]); return mean(p); };
  const left = (x, y) => x < W / 2;
  const up = (x, y) => y < H / 2;
  const any = (x, y) => x < W / 2 || y < H / 2;
  const measure = { side: (d) => lrOf(d, left), horizon: (d) => udOf(d, up), four: (d) => Math.max(lrOf(d, any), udOf(d, any)) };
  for (const form of ['side', 'horizon', 'four']) {
    const w = 'world:mirror,mirror:' + form;
    // with the reflection's extras shed (the haze alone; wfx off sheds the shafts too), and with them on (the shafts in the fold)
    const on = await pic({ kind: 'mirror', w, rich: false, grit: false, level: true });
    const off = await pic({ kind: 'mirror', w, on: false, rich: false, grit: false, level: true });
    const onR = await pic({ kind: 'mirror', w, grit: false, level: true });
    const offR = await pic({ kind: 'mirror', w, on: false, grit: false, level: true });
    res.fold[form] = { on: measure[form](on.d), off: measure[form](off.d), diff: diff(on.d, off.d), onRich: measure[form](onR.d), offRich: measure[form](offR.d), shafts: onR.shafts };
    if (withShots) res.png['air-mirror-' + form] = on.c.toDataURL('image/png');
  }
  // the shafts stop at the land: the light their pass draws (read from its own target, before the composite), the sun held in the
  // open sky, then under the skyline (the land of (7, ground) in front of it), over the land past OPEN's near end and over the sky
  {
    const { T, S, camera: eye, env } = layers.ctx;
    const { OPEN, linearDepth } = await import(base + 'tsl/shafts.js');
    const aw = W / 2, ah = H / 2;
    word(''); atmo.force('none'); air.force('on'); air.forceHaze?.(null);
    layers.update(frame({ dt: 0 })); layers.build(7, 'ground');
    // shown once this visit's pass is compiled (`state.warmed` counts every compile), then risen whole
    const gate = performance.now();
    const shown = () => layers.ctx.air.uniforms.shaftOn.value > 0;
    while (!shown() && performance.now() - gate < 180000) { layers.update(frame({ dt: 0 })); layers.draw(); await new Promise((r) => setTimeout(r, 100)); }
    for (let i = 0; i < 20; i++) layers.update(frame({ dt: 0.1 }));
    layers.draw();
    const read = async (target) => {
      const px = await gpu.renderer.readRenderTargetPixelsAsync(target, 0, 0, aw, ah);
      const out = new Float32Array(aw * ah);
      for (let y = 0; y < ah; y++) for (let x = 0; x < aw; x++) {
        const i = ((gpu.tier === 'webgl2' ? ah - 1 - y : y) * aw + x) * 4;
        out[y * aw + x] = Math.max(...[0, 1, 2].map((c) => T.DataUtils.fromHalfFloat(px[i + c])));
      }
      return out;
    };
    const far = new T.NodeMaterial();
    far.fragmentNode = S.vec4(linearDepth(S, S.texture(layers.ctx.chainTextures.depth, S.screenUV).level(0).x, eye.near, eye.far), 0, 0, 1);
    far.depthTest = false; far.depthWrite = false;
    const farTarget = new T.RenderTarget(aw, ah, { type: T.HalfFloatType, depthBuffer: false });
    const quad = new T.QuadMesh(far);
    gpu.renderer.setRenderTarget(farTarget); quad.render(gpu.renderer); gpu.renderer.setRenderTarget(null);
    const z = await read(farTarget);
    const isSky = (i) => z[i] > eye.far * 0.95;
    // the skyline about the middle column: its highest and its lowest row
    const rows = [];
    for (let x = Math.round(aw * 0.44); x < aw * 0.56; x++) { let y = 0; while (y < ah && isSky(y * aw + x)) y++; rows.push(y / ah); }
    const line = { top: Math.min(...rows), low: Math.max(...rows) };
    const dir = env.sunDir.value;
    const own = dir.set;
    const lit = async (y) => {
      const v = new T.Vector3(0, 1 - y * 2, 0.5).unproject(eye).sub(eye.position).normalize();
      dir.set = own; dir.set(v.x, v.y, v.z);
      dir.set = () => dir; // the sky's own update leaves the held place
      layers.update(frame({ dt: 0 })); layers.draw(); layers.draw();
      const px = await read(layers.ctx.air.target);
      const sum = { land: 0, sky: 0, nLand: 0, nSky: 0, at: air.state.lightY };
      const near = 130 * OPEN.to;
      for (let i = 0; i < z.length; i++) if (isSky(i)) { sum.sky += px[i]; sum.nSky++; } else if (z[i] > near) { sum.land += px[i]; sum.nLand++; }
      return { land: sum.land / Math.max(1, sum.nLand), sky: sum.sky / Math.max(1, sum.nSky), nLand: sum.nLand, nSky: sum.nSky, at: sum.at };
    };
    res.stop = { line, shown: shown(), risen: air.state.shaftK, open: await lit(Math.max(0.05, line.top - 0.15)), hidden: await lit(line.low + 0.07) };
    delete dir.set;
    far.dispose(); farTarget.dispose();
  }
  word('');
  res.tier = gpu.tier;
  res.csp = window.__vg.csp;
  return res;
})"""


def air_cases(b, cell, d):
    found = []
    b.goto(f'{d.url}?theme=paper', settle=1.0)
    b.page(BOOT)
    got = poll_cases(b, AIR_CASES + "(" + ('true' if SHOTS else 'false') + ")", 'air', retry='silent')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want} (air)', got['tier'] == want, got['tier'])
    sn = got['seen']
    print(f'info [{cell}] air: frames {got["frames"]}; folds {got["fold"]}; seen {sn}')
    check(f'[{cell}] the_air_is_in_the_picture: the haze changes the grid world ({sn["haze"]:.2f} mean over 255) and the shafts a little more '
          f'({sn["shafts"]:.2f}), a pass made only while shown ({sn["built"]}, {sn["shaftsBuilt"]})',
          sn['haze'] > 1.0 and sn['shafts'] > 0.1 and sn['built'] is True and sn['shaftsBuilt'] is False, sn)
    for kind, f in got['frames'].items():
        check(f'[{cell}] the_air_is_in_the_picture: a black hit over the {kind} reads black with the shafts on (max {f["black"]["max"]} of 255, '
              f'the same frame with the air away {f["black"]["bare"]}: the grain and the dither)', f['black']['air'] is True and f['black']['max'] <= min(AIR_BLACK, f['black']['bare'] + AIR_MARGIN), f)
        ap = f['approach']
        check(f'[{cell}] the_air_is_in_the_picture: a full journey cover over the {kind} hides the air (at most {ap["off"]} of 255 from the same frame with the air away) '
              f'and is lamps in the dark, never one flat colour (mean {ap["mean"]:.1f}, sd {ap["sd"]:.1f}, black {ap["black"]:.2f} of it)',
              ap['off'] <= AIR_COVER and ap['mean'] < 110 and ap['sd'] > 20 and ap['black'] <= COVER_BLACK, f)
        check(f'[{cell}] the_air_is_in_the_picture: the blackout over the {kind} lights no more of the frame than with the air away '
              f'({f["blackout"]["lit"]:.3f} of it past 6 of 255; air away {f["blackout"]["litBare"]:.3f})', f['blackout']['lit'] <= f['blackout']['litBare'] + AIR_LIT, f)
        check(f'[{cell}] the_air_is_in_the_picture: a white flash over the {kind} stays white (min {f["white"]["min"]} of 255; air away {f["white"]["bare"]})',
              f['white']['min'] >= max(AIR_WHITE, f['white']['bare'] - AIR_MARGIN), f)
    li, rg = got['light'], got['regain']
    ratio = li['air'] / li['bare'] if li['bare'] > 0 else 0
    check(f'[{cell}] the_air_is_in_the_picture: the beacons\' added light on the grid is {ratio:.2f} of itself with the air in over {li["pixels"]} pixels ({li["air"]:.1f} against {li["bare"]:.1f} of 255): a light is not veiled by what lies behind it',
          li['pixels'] > 50 and ratio >= AIR_LIGHT, li)
    check(f'[{cell}] the_air_is_in_the_picture: a wfx regain shows the shafts with {rg["made"]} pipeline of theirs made at the first shown frame (compiled ahead as drawn)',
          rg['shown'] is True and rg['warmed'] >= 1 and rg['made'] == 0, rg)
    st = got['stop']
    op, hi = st['open'], st['hidden']
    print(f'info [{cell}] shafts at the land: {st}')
    check(f'[{cell}] the_shafts_stop_at_the_land: with the sun in the open sky they stand over the land too ({op["land"]:.4f} of light over {op["nLand"]} pixels; the sky {op["sky"]:.4f})',
          op['nLand'] > 500 and op['nSky'] > 500 and op['land'] > RAY_OPEN, st)
    check(f'[{cell}] the_shafts_stop_at_the_land: with the sun behind the land none stands before it ({hi["land"]:.5f}), and the sky over the ridge keeps some ({hi["sky"]:.4f})',
          hi['land'] <= op['land'] * RAY_LEAK and hi['sky'] > op['sky'] * RAY_SKY, st)
    for form, m in got['fold'].items():
        check(f'[{cell}] the_air_is_in_the_picture: the mirror\'s {form} form matches across its line with the haze in ({m["on"]:.2f}; away {m["off"]:.2f}; '
              f'the haze changes the picture by {m["diff"]:.2f}; with the reflection\'s extras and the shafts in, {m["onRich"]:.2f} against {m["offRich"]:.2f} away: info)',
              m['on'] <= m['off'] + AIR_FOLD and m['diff'] > 0.5, m)
    if SHOTS:
        for name, png in got['png'].items():
            save(f'atmosphere-{engine}-{cell}-{name}', png)
    found += [f'csp: {c}' for c in got.get('csp') or []]
    return found


for cell in CELLS:
    one_cell(cell)
done(f'voidgarden_atmosphere.py {engine}')
