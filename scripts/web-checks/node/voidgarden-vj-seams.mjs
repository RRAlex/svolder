/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the live VJ's seams (0.43.0 task 1.1, themes/voidgarden/vj/*.js, tsl/{drift,hits,
// moments}.js, the wiring in scene-wire.js, budget.js and debug.js): a neutral V changes nothing (the
// timewarp copies, every stage's strength is 0), a still carries no VJ, a held picture never skips more
// than 4 draws nor 100 ms, the budget sheds the VJ's rungs first, the debug words parse, the names are
// frozen and apart, the memory is loaded and saved where the wire says, and the song fixture runs.
// A jsdom page (apt `node-jsdom`). Run: node voidgarden-vj-seams.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGES, fakes, rig } from './fixtures/wired-scene.mjs';
import { cases, n } from './tally.mjs';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);

const { okLater: ok } = cases(process.argv[2]);

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The stage makers' `parts` without a GPU: only the uniform maker is read at rest. */
const fakeParts = () => ({ S: { uniform: (value) => ({ value }) } });

await ok('neutral_v_is_identity', async () => {
  const { createV, neutral } = await load('vj/state.js');
  const { createTimewarp } = await load('vj/timewarp.js');
  const { createDriftStage } = await load('tsl/drift.js');
  const { createHitStage, holdOf } = await load('tsl/hits.js');
  const { createMomentStage } = await load('tsl/moments.js');
  const V = createV();
  // a V that has been used comes back to the same fields
  V.moment.kind = 'shatter';
  V.hold = true;
  V.drain = 0.4;
  V.fresh = () => 'x';
  neutral(V);
  assert.deepEqual(V, createV(), 'neutral(V) is a fresh V, in place');
  assert.equal(V.fresh('lens', ['a', 'b']), 'a', 'a neutral V shows the first of the ranking');
  assert.equal(V.seen('lens', 'a'), undefined);
  // the timewarp's copies equal the rig's, field for field
  const cam = {
    x: 1, y: 6, z: -3, lookX: 0, lookY: 3.6, lookZ: -34, fov: 55, roll: 0.01, aspect: 1.6, dist: 1, anchorY: 6, anchorZ: -3,
  };
  const u = { time: 12.5, gt: 3, bass: 0.4, loud: 0.5, light: 1, flood: 0 };
  const tw = createTimewarp();
  const out = tw.step(0.033, { cam, u, t: 12.5, V });
  assert.deepEqual(out.cam, cam);
  assert.deepEqual(out.u, u);
  assert.equal(out.t, 12.5);
  assert.equal(out.dt, 0.033);
  assert.notEqual(out.cam, cam, 'a copy, not the rig\'s own object');
  assert.equal(tw.step(0.033, { cam, u, t: 12.6, V }), out, 'the same object each step (nothing is allocated)');
  // each stage at rest: strengths 0, nodes through, no hold
  for (const make of [createDriftStage, createHitStage, createMomentStage]) {
    const stage = make(fakeParts());
    for (const uniform of Object.values(stage.strengths)) uniform.value = 0.7;
    if (make === createHitStage) {
      stage.uniforms.on.value = 0.7;
      stage.uniforms.jolt.value = 0.7;
    }
    stage.update(V, {});
    for (const [name, uniform] of Object.entries(stage.strengths)) assert.equal(uniform.value, 0, name);
    // the hit stage's nodes are built (a graph that tests a uniform): at rest its `on` and `jolt` are 0
    if (make === createHitStage) {
      assert.equal(stage.uniforms.on.value, 0, 'the hit stage: nothing on at rest');
      assert.equal(stage.uniforms.jolt.value, 0, 'the hit stage: no jolt at rest');
    }
    // the moment stage's nodes are shader graphs (its own harness checks them); the drift stage is identity here
    if (make !== createHitStage && make !== createMomentStage) {
      const node = {};
      assert.equal(stage.uv(node), node);
      assert.equal(stage.color(node, node), node);
    }
    for (const method of ['resize', 'render', 'dispose']) assert.equal(typeof stage[method], 'function', method);
  }
  // the strength names: the hit stage draws the hits and the `inverse` and `blackout` moments; the
  // moment stage has no `flash` (that warp is a `white` hit)
  const { HITS: hitNames } = await load('vj/state.js');
  assert.deepEqual(Object.keys(createHitStage(fakeParts()).strengths), [...hitNames, 'inverse', 'blackout']);
  assert.deepEqual(Object.keys(createMomentStage(fakeParts()).strengths), ['shatter', 'planet', 'screens', 'wire', 'streaks', 'portal', 'fold', 'bullet']);
  assert.equal(holdOf(V), false);
  assert.equal(holdOf(null), false);
  assert.equal(holdOf({ hold: true }), true);
});

await ok('still_frames_carry_no_vj', async () => {
  const { createFeed } = await load('scene-wire.js');
  const feed = createFeed();
  const step = feed.step(1 / 30, 1000, { page: PAGES.base });
  assert.ok(step.vj, 'the feed returns its V');
  assert.equal(step.vj.moment.kind, null);
  assert.equal(step.vj.hit.kind, null);
  assert.equal(step.vj.warp.kind, null);
  assert.equal(step.vj.drift.on, false);
  assert.equal(step.vj.hold, false);
  assert.equal(step.vj.drain, 0);
  // a draw of the live loop carries it, a frame of a seed does not
  const f = fakes();
  const r = rig(() => PAGES.base);
  const wired = await r.wire(f.seams);
  await tick();
  r.draw(0.1, 1);
  r.draw(0.1, 2);
  assert.ok(f.log.updates.some((frame) => frame.vj?.moment), 'the live frame carries V');
  await wired.driver.frame(7, 2);
  const still = f.log.updates.at(-1);
  assert.equal(still.vj, undefined, 'the frame of a seed has no vj');
  assert.equal('vj' in still, false);
  await wired.driver.still(7, 2);
  assert.equal(f.log.updates.at(-1).vj, undefined, 'nor a still');
});

await ok('hold_never_skips_more_than_four_draws', async () => {
  const { createHoldGuard } = await load('scene-wire.js');
  // the draw times (ms) of a steady rate, and of a 30 fps loop that is a little fast and jittered
  const steady = (fps) => Array.from({ length: 601 }, (_, i) => (i * 1000) / fps);
  const jittered = [0];
  for (let i = 1; i <= 600; i++) jittered.push(jittered[i - 1] + 33.2 + ((i * 7) % 5) * 0.4 - 0.8);
  const cases = [[24, steady(24)], [25, steady(25)], [30, steady(30)], [45, steady(45)], [60, steady(60)], [144, steady(144)], ['jittered 30', jittered]];
  for (const [rate, times] of cases) {
    const guard = createHoldGuard();
    const painted = [0];
    assert.equal(guard.skip(false, 0), false, 'a draw of a free picture paints');
    for (let i = 1; i < times.length; i++) if (!guard.skip(true, times[i] / 1000)) painted.push(i);
    assert.ok(painted.length > 100, `${rate}: it paints`);
    let most = 0;
    let longest = 0;
    for (let i = 1; i < painted.length; i++) {
      most = Math.max(most, painted[i] - painted[i - 1] - 1);
      longest = Math.max(longest, times[painted[i]] - times[painted[i - 1]]);
    }
    assert.ok(most <= 4, `${rate}: at most 4 skipped draws in a row (${most})`);
    // a gap is over 100 ms only when one interval alone is
    const interval = Math.max(...times.slice(1).map((t, i) => t - times[i]));
    assert.ok(longest <= Math.max(100.001, interval), `${rate}: no gap over 100 ms (${longest.toFixed(1)})`);
    if (rate === 60 || rate === 144) assert.deepEqual(painted.slice(1, 4), [5, 10, 15], `${rate}: draws 5, 10, 15 paint`);
    if (rate === 30) assert.deepEqual(painted.slice(1, 4), [2, 4, 6], `${rate}: the 100 ms rule (with its margin) paints every 2nd`);
    // nothing held: every draw paints
    const free = createHoldGuard();
    for (let i = 1; i <= 50; i++) assert.equal(free.skip(false, times[i] / 1000), false);
  }
});

await ok('ladder_sheds_vj_first', async () => {
  const {
    BUDGET, GROUPS, createBudget, groupOf, ladderOf,
  } = await load('budget.js');
  for (const base of [1, 1.5, 0.668]) {
    const lad = ladderOf(base);
    assert.deepEqual(lad.slice(0, 2), [{ what: 'smaa', value: 0 }, { what: 'drift', value: 0.5 }], `the SMAA rung and the drift at half size lead the ladder of ${base}`);
    assert.equal(groupOf(lad[2].what), 'backdrop', 'then the backdrop: no step switches an effect off');
    assert.deepEqual(ladderOf(base, true).slice(0, 5), [
      { what: 'smaa', value: 0 }, { what: 'drift', value: 0.5 }, { what: 'drift', value: 0 }, { what: 'vjfx', value: 0 }, { what: 'wfx', value: 0 },
    ], `a phone's: the SMAA rung and the four vj rungs, then the lenses' (${base})`);
  }
  assert.equal(GROUPS[0], 'vj');
  assert.equal(groupOf('drift'), 'vj');
  assert.equal(groupOf('vjfx'), 'vj');
  assert.equal(groupOf('wfx'), 'vj');
  assert.equal(BUDGET.version, 12);
  const phone = createBudget({ coarse: true });
  phone.size(390, 844, 3);
  assert.deepEqual([phone.drift, phone.vjfx, phone.wfx, phone.levels.drift], [0, false, false, 0], 'a phone starts with every vj rung shed');
  assert.equal(phone.sky, 0.5, 'and with the backdrop start it had before the vj rungs');
  assert.equal(phone.step, 9, 'the SMAA rung, the vj rungs, the lenses and the edge smoothing shed, one backdrop step down');
  const desk = createBudget();
  desk.size(1920, 1080, 1);
  assert.deepEqual([desk.drift, desk.vjfx, desk.wfx], [1, true, true], 'a desktop starts with all of it');
  // the ladder gives the rungs up in order and a rung given up stays given up
  const down = createBudget();
  down.size(1920, 1080, 1);
  down.hold(2, 30);
  assert.deepEqual([down.drift, down.vjfx, down.wfx, down.lenses, down.sky], [0.5, true, true, 3, 1], 'the whole vj group, nothing of the backdrop yet');
  down.hold(1000, 30);
  assert.deepEqual([down.drift, down.vjfx, down.wfx, down.lenses], [0.5, true, true, 3], 'and every effect at the end');
  // an older kept tier is not read
  const kept = createBudget({ start: { v: 4, key: '', step: 5, fps: 30 } });
  kept.size(1920, 1080, 1);
  assert.equal(kept.step, 0, 'a kept tier of version 4 names other steps: not used');
});

await ok('the_lens_and_the_strips_read_the_pictures_uv', async () => {
  const lens = readFileSync(new URL(`${THEME}/tsl/lens.js`, import.meta.url), 'utf8');
  const post = readFileSync(new URL(`${THEME}/tsl/post.js`, import.meta.url), 'utf8');
  // inside the lens and the strips the picture is read at the uv they are handed (`vuv` once the VJ's
  // stages warp it), never at `screenUV`, which is only their default
  const body = lens.slice(lens.indexOf('function apply('));
  assert.match(body, /function apply\(toned, amount, reads, suv = screenUV, slot = null, style0 = null\)/);
  const bands = readFileSync(new URL(`${THEME}/tsl/bands.js`, import.meta.url), 'utf8');
  assert.match(bands, /return function strips\(toned, amount, suv = S\.screenUV\)/);
  assert.equal(body.replace(/suv = screenUV/g, '').includes('screenUV'), false, 'no screenUV in the lens');
  assert.equal(bands.slice(bands.indexOf('return function strips')).replace(/suv = S\.screenUV/g, '').includes('screenUV'), false, 'no screenUV in the strips');
  assert.match(post, /lens\.apply\(toned, amount, reads, vuv, slot\)/);
  assert.match(readFileSync(new URL(`${THEME}/tsl/lens-plans.js`, import.meta.url), 'utf8'), /lens\.apply\(toned, amount, reads, vuv, slot, style\)/);
  assert.match(post, /lens\.strips\(toned, st\.barcode, vuv\)/);
});

await ok('debug_words_parse', async () => {
  const { debugOf, readoutLines } = await load('debug.js');
  const asked = (words) => debugOf(`?vg-debug=${words}`);
  assert.equal(asked('nosky').vj, null, 'no vj word, no vj');
  assert.equal(debugOf(''), null, 'no vg-debug, no readout');
  assert.deepEqual(asked('vj:off').vj, {
    off: true, part: null, moment: null, hit: null, warp: null, journey: null, title: false, memoryOff: false,
  });
  assert.deepEqual(asked('part:drop,moment:shatter,hit:white,warp:portal,title,memory:off').vj, {
    off: false, part: 'drop', moment: 'shatter', hit: 'white', warp: 'portal', journey: null, title: true, memoryOff: true,
  });
  for (const word of ['part:build', 'part:newtrack', 'moment:drift', 'moment:bullet', 'hit:freeze', 'warp:flash', 'warp:drift']) {
    const [key, name] = word.split(':');
    assert.equal(asked(word).vj[key], name, word);
    assert.deepEqual(asked(word).unknown, [], `${word} is known`);
  }
  assert.deepEqual(asked('moment:nope').unknown, ['moment:nope'], 'an unknown name stays in unknown');
  assert.equal(asked('moment:nope').vj, null);
  assert.deepEqual(asked('hit:shatter,warp:white,part:warp,vj:on').unknown, ['hit:shatter', 'warp:white', 'part:warp', 'vj:on'], 'a name of the wrong kind');
  assert.deepEqual(asked('nosky,moment:wire,lens:ikeda,bogus').unknown, ['bogus'], 'beside the other words');
  assert.deepEqual(asked('title').unknown, []);
  // the readout's line
  const read = (vj, perf) => readoutLines({
    perf: { motion: 'full', ...perf }, fps: 60, canvas: [10, 10], dpr: '1', switches: [], vj,
  });
  const base = { part: 'drop', tension: 0.456, moment: 'shatter', hit: null, drift: true, tokens: 2.34, level: 1 };
  assert.ok(read(null, { vj: base }).includes('vj drop t0.46 · moment shatter · hit - · drift on · tokens 2.3'));
  assert.ok(read(null, { vj: { ...base, part: null, moment: null, drift: false } }).includes('vj - t0.46 · moment - · hit - · drift off · tokens 2.3'));
  assert.ok(read({ moment: 'shatter' }, { vj: { ...base, level: 0 } }).some((l) => l.endsWith('· held by Still')), 'a forced word under Still');
  assert.ok(!read(null, { vj: { ...base, level: 0 } }).some((l) => l.includes('held by Still')), 'no forced word: nothing held');
  assert.deepEqual(read({ off: true }, { vj: null }).filter((l) => l.startsWith('vj')), ['vj off']);
  assert.deepEqual(read(null, {}).filter((l) => l.startsWith('vj')), [], 'no state yet: no line');
});

await ok('names_are_frozen_and_disjoint', async () => {
  const state = await load('vj/state.js');
  const {
    PARTS, MOMENTS, HITS, WARPS, JERKY, HEAVY, RARE, EVENTS,
  } = state;
  const { CATEGORIES } = await load('vj/categories.js');
  assert.equal('CATEGORIES' in state, false, 'the categories are in vj/categories.js');
  assert.equal(/^import /m.test(readFileSync(new URL(`${THEME}/vj/state.js`, import.meta.url), 'utf8')), false, 'state.js is a leaf: it imports nothing');
  assert.deepEqual(PARTS, ['build', 'drop', 'groove', 'break', 'newtrack']);
  assert.deepEqual(MOMENTS, ['bullet', 'stutter', 'rewind', 'planet', 'shatter', 'screens', 'inverse', 'blackout', 'wire', 'drift', 'rise']);
  assert.deepEqual(HITS, ['white', 'black', 'plug', 'negative', 'strobe', 'tear', 'freeze', 'blinders', 'strobe-run', 'ring-burst', 'sweep', 'camflash', 'crash', 'roll']);
  assert.deepEqual(WARPS, ['streaks', 'portal', 'fold', 'flash', 'drift', 'dip', 'windows', 'zoom', 'ink']);
  assert.deepEqual(JERKY, ['stutter', 'strobe', 'freeze', 'tear', 'shatter', 'strobe-run', 'roll']);
  assert.deepEqual(HEAVY, ['shatter', 'screens', 'planet', 'wire']);
  assert.deepEqual(RARE, { moment: ['planet', 'screens'], warp: ['portal'], hit: ['plug'], object: ['eclipsehole'] });
  assert.deepEqual(Object.keys(CATEGORIES), ['shot', 'lens', 'object', 'river', 'light', 'moment', 'hit', 'warp', 'veil']);
  assert.equal(CATEGORIES.moment, MOMENTS);
  for (const list of [PARTS, MOMENTS, HITS, WARPS, JERKY, HEAVY, EVENTS, ...Object.values(RARE), ...Object.values(CATEGORIES)]) {
    assert.ok(Object.isFrozen(list), 'every list is frozen');
  }
  assert.ok(Object.isFrozen(RARE) && Object.isFrozen(CATEGORIES));
  for (const [name, list] of Object.entries(CATEGORIES)) {
    assert.ok(list.length > 0, name);
    assert.equal(new Set(list).size, list.length, `${name}: no name twice`);
  }
  // the kinds are apart: a hit is not a moment nor a warp, a part is none of them; the one name that
  // is two kinds is `drift`, a moment and a warp
  const all = [...MOMENTS, ...HITS, ...WARPS];
  const twice = all.filter((w, i) => all.indexOf(w) !== i);
  assert.deepEqual(twice, ['drift'], 'only drift is both a moment and a warp');
  for (const part of PARTS) assert.ok(!all.includes(part), `${part} is a part only`);
  for (const w of HITS) assert.ok(!MOMENTS.includes(w) && !WARPS.includes(w), `${w} is a hit only`);
  // the subsets are of the kinds
  for (const w of JERKY) assert.ok(MOMENTS.includes(w) || HITS.includes(w), `${w} jerky`);
  for (const w of HEAVY) assert.ok(MOMENTS.includes(w), `${w} heavy`);
  assert.ok(RARE.moment.every((w) => MOMENTS.includes(w)) && RARE.hit.every((w) => HITS.includes(w)) && RARE.warp.every((w) => WARPS.includes(w)));
  assert.deepEqual(EVENTS, ['vj-part', 'vj-swap', 'vj-moment', 'vj-hit', 'vj-warp', 'vj-journey', 'vj-accent', 'vj-title', 'vj-cut']);
});

await ok('the_memory_is_loaded_at_the_mount_and_saved_every_minute_on_pagehide_and_on_unmount', async () => {
  const spy = () => {
    const calls = { load: 0, save: 0 };
    return {
      calls, store: null, pick: (c, ranked) => ranked[0], see() {}, rareOk: () => false, size: () => 0,
      load() { calls.load++; }, save() { calls.save++; },
    };
  };
  const f = fakes();
  const memory = spy();
  const r = rig(() => PAGES.base);
  await r.wire({ ...f.seams, memory });
  await tick();
  assert.deepEqual([memory.calls.load, memory.calls.save], [1, 0], 'loaded at the mount');
  r.draw(1, 100);
  assert.equal(memory.calls.save, 0, 'the first tick does not save, whatever the page\'s clock reads');
  r.draw(1, 104);
  assert.equal(memory.calls.save, 1, 'the scene the page opened on, soon after');
  r.draw(1, 130);
  assert.equal(memory.calls.save, 1, 'then not before a minute more');
  r.draw(1, 165);
  assert.equal(memory.calls.save, 2, 'every 60 s of the page\'s clock');
  r.draw(1, 200);
  assert.equal(memory.calls.save, 2);
  r.draw(1, 229);
  assert.equal(memory.calls.save, 3);
  const state = (value) => {
    Object.defineProperty(r.document, 'visibilityState', { value, configurable: true });
    r.document.dispatchEvent(new r.window.Event('visibilitychange'));
  };
  state('visible');
  assert.equal(memory.calls.save, 3, 'not when the page turns visible');
  state('hidden');
  assert.equal(memory.calls.save, 4, 'when the page turns hidden');
  r.window.dispatchEvent(new r.window.Event('pagehide'));
  assert.equal(memory.calls.save, 5, 'on pagehide');
  r.control.abort();
  assert.equal(memory.calls.save, 6, 'on unmount');
  // memory:off neither loads nor saves
  const off = spy();
  const r2 = rig(() => PAGES.base);
  await r2.wire({ ...f.seams, memory: off, vjAsked: { off: false, memoryOff: true } });
  await tick();
  r2.draw(1, 61);
  r2.draw(1, 130);
  r2.window.dispatchEvent(new r2.window.Event('pagehide'));
  r2.control.abort();
  assert.deepEqual([off.calls.load, off.calls.save], [0, 0], 'memory:off: no load, no save');
});

await ok('the_layers_are_handed_the_timewarps_camera_and_the_budgets_vj_levels', async () => {
  const f = fakes();
  const r = rig(() => PAGES.base);
  const wired = await r.wire(f.seams);
  await tick();
  r.draw(0.1, 1);
  r.draw(0.1, 2);
  const live = f.log.updates.at(-1);
  assert.ok(live.cam && live.u && Number.isFinite(live.t), 'cam, u and t');
  assert.equal(live.u.light, 1, 'the Motion level reaches the layers\' u');
  assert.ok(live.budget.drift !== undefined && live.budget.vjfx !== undefined, 'the layers see the drift and vjfx levels');
  assert.equal(wired.driver.perf().drift, 1);
  assert.equal(wired.driver.perf().vjfx, true);
  // `vj:off`: no vj in the readout's state
  const r2 = rig(() => PAGES.base);
  const w2 = await r2.wire({ ...f.seams, vjAsked: { off: true, memoryOff: false } });
  await tick();
  r2.draw(0.1, 1);
  r2.draw(0.1, 2);
  assert.equal(w2.driver.perf().vj, null);
  assert.equal(w2.driver.perf().vjfx, true);
  const r3 = rig(() => PAGES.base);
  const w3 = await r3.wire(f.seams);
  await tick();
  r3.draw(0.1, 1);
  r3.draw(0.1, 2);
  assert.equal(w3.driver.perf().vj.moment, null);
  assert.equal(w3.driver.perf().vj.level, 1);
});

/** The wire with layers that show targets and note a new scene's colours: `{ r, looks, asks, go }`; `go(n)` draws `n` times. */
async function cabled(model, options) {
  const f = fakes();
  const looks = [];
  const asks = { targets: 0 };
  const makeLayers = (gpu, made) => {
    const layers = f.seams.makeLayers(gpu, made);
    layers.asked = made.kind;
    layers.build = (seed, kind) => { layers.seed = seed; layers.asked = kind; };
    layers.recolour = (palette, look) => looks.push(look);
    Object.defineProperty(layers, 'targets', { get() { asks.targets++; return ['ground', 'trees', 'sky', 'lights', 'camera', 'colours']; } });
    return layers;
  };
  const r = rig(model, options);
  await r.wire({ ...f.seams, makeLayers });
  await tick();
  r.seen.loop.pace(); // (the loop reads the Motion level there)
  let seconds = 1;
  return {
    r, looks, asks, go: (n) => { for (let i = 0; i < n; i++) r.draw(0.05, seconds += 0.05); },
  };
}

await ok('a_scene_that_starts_in_still_keeps_the_places_of_the_colours', async () => {
  const { LOOKS } = await load('vj/patch.js');
  const { r, looks, go } = await cabled(() => PAGES.base, { prefs: { motion: 'still' } });
  go(3);
  r.events.at(-1).patch.colour.turn = 2;
  r.vg.steps.dispatchEvent(new CustomEvent('explore', { detail: { kind: 'scene' } }));
  go(20);
  assert.equal(r.events.at(-1).patch.live, false, 'no cables in Still');
  assert.deepEqual(looks, [LOOKS[2]]);
});

await ok('a_new_tracks_fade_draws_no_cables_for_the_world_it_leaves', async () => {
  const page = structuredClone(PAGES.base);
  const { r, asks, go } = await cabled(() => page);
  go(3);
  const { patch } = r.events.at(-1);
  r.vg.steps.dispatchEvent(new CustomEvent('explore', { detail: { kind: 'scene' } }));
  go(40);
  const [plugs, cables] = [patch.plugs, patch.signature];
  page.host.track.headline = 'Another';
  go(4);
  assert.equal(r.events.at(-1).director.trackFade, true);
  assert.deepEqual([patch.plugs, patch.signature], [plugs, cables], 'the world that fades keeps its cables');
  go(20);
  assert.equal(r.events.at(-1).director.trackFade, false);
  assert.equal(patch.plugs, plugs + 1, 'the new one draws its own, once');
  assert.ok(asks.targets <= patch.plugs, `the targets are listed for a new scene alone (${asks.targets})`);
});

await ok('with_no_analysis_the_cables_are_not_live', async () => {
  const { createFeed } = await load('scene-wire.js');
  const feed = createFeed();
  let ms = 0;
  const step = () => feed.step(1 / 30, ms += 33, { page: PAGES.base }).patch;
  for (let i = 0; i < 5; i++) step();
  assert.ok(step().loud !== null, 'the scene has its cables');
  assert.equal(step().live, false, 'and every layer reads what it did without them');
  feed.capture({ capture: 'running', sink: 'x', why: null });
  assert.equal(step().live, true);
  feed.capture({ capture: 'unavailable', sink: null, why: 'x' });
  assert.equal(step().live, false);
});

await ok('the_song_fixture_runs_through_the_director_and_the_vj', async () => {
  const { KINDS, songOf, runFeed } = await import('./fixtures/vj-songs.mjs');
  assert.deepEqual(KINDS, ['edm', 'flat', 'calm', 'dense', 'silence']);
  const edm = songOf('edm', { seed: 3 });
  assert.deepEqual(edm.parts.map((p) => [p.part, p.to - p.from]), [['intro', 16], ['build', 16], ['drop', 32], ['break', 16], ['drop', 32]]);
  assert.ok(Math.abs(edm.seconds - 112 * 4 * 60 / edm.bpm) < 1e-9);
  // the same song twice is the same; another seed differs
  const a = [...songOf('edm', { seed: 3, bars: 4 }).steps(30)];
  const b = [...songOf('edm', { seed: 3, bars: 4 }).steps(30)];
  assert.deepEqual(a.map((s) => s.values.loud), b.map((s) => s.values.loud));
  const c = [...songOf('edm', { seed: 4, bars: 4 }).steps(30)];
  assert.notDeepEqual(a.map((s) => s.values.loud), c.map((s) => s.values.loud));
  // the rate: the same seconds at 30, 60 and 144 a second; a frame about 30 a second
  for (const rate of [30, 60, 144]) {
    const steps = [...songOf('dense', { bars: 4 }).steps(rate)];
    const seconds = steps.at(-1).t;
    assert.ok(Math.abs(seconds - songOf('dense', { bars: 4 }).seconds) < 1.5 / rate + 1e-6, `${rate}: the song's length`);
    const frames = steps.filter((s) => s.frame).length / seconds;
    assert.ok(frames > 25 && frames < 35, `${rate}: about 30 frames a second (${frames.toFixed(1)})`);
    for (const key of ['t', 'dt', 'frame', 'raw', 'values']) assert.ok(key in steps[0], key);
  }
  // the parts' loudness orders: a drop is louder than a break
  const run = runFeed(songOf('edm', { seed: 1 }), { rate: 30 });
  const sections = new Set(run.steps.map((s) => s.section));
  for (const want of ['intro', 'build', 'drop', 'break']) assert.ok(sections.has(want), `the director hears a ${want}`);
  const at = (part) => run.steps.filter((s) => edm.partAt(s.t) === part).map((s) => s.values.loud);
  const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
  assert.ok(mean(at('drop')) > 2 * mean(at('break')), 'a drop is much louder than a break');
  assert.ok(run.steps.some((s) => s.events.some((e) => e.type === 'beat')), 'beats');
  assert.ok(run.steps.some((s) => s.events.some((e) => e.type === 'peak')), 'peaks in the drops');
  // flat has no section change after the start, silence is silent, dense is a drop
  const flat = runFeed(songOf('flat', { bars: 32 }), { rate: 30 });
  assert.ok(flat.steps.filter((s) => s.t > 10).every((s) => s.section === 'build' || s.section === 'intro'), 'flat has no drop');
  const quiet = runFeed(songOf('silence', { bars: 8 }), { rate: 30 });
  assert.ok(quiet.steps.every((s) => s.values.loud < 0.36 && !s.events.some((e) => e.type === 'kick')), 'silence has no kick');
  assert.ok(runFeed(songOf('dense', { bars: 16 }), { rate: 60 }).steps.at(-1).section === 'drop');
  // the VJ's V is the feed's, neutral under the seam's stub, the level following the Motion level
  assert.equal(run.V, run.feed.vj.V);
  assert.equal(runFeed(songOf('calm', { bars: 4 }), { motion: 'calm' }).V.level, 0.5);
  assert.equal(runFeed(songOf('calm', { bars: 4 }), { motion: 'still' }).V.level, 0);
  // `vj:off` never steps it
  assert.equal(runFeed(songOf('calm', { bars: 4 }), { motion: 'calm', force: { off: true } }).V.level, 1);
});


await ok('hold_under_30_percent_jitter_never_passes_100_ms', async () => {
  const { createHoldGuard } = await load('scene-wire.js');
  // a deterministic jitter: each interval is the nominal one times 0.7 to 1.3
  const jitterOf = (seed) => {
    let x = seed;
    return () => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return 0.7 + 0.6 * (x / 4294967296);
    };
  };
  for (const fps of [24, 30, 45, 60]) {
    for (let seed = 1; seed <= 30; seed++) {
      const next = jitterOf(seed * 7919 + fps);
      const times = [0];
      for (let i = 1; i <= 400; i++) times.push(times[i - 1] + (next() * 1000) / fps);
      const guard = createHoldGuard();
      guard.skip(false, 0);
      let drawnAt = 0;
      let most = 0;
      let run = 0;
      let longest = 0;
      for (let i = 1; i < times.length; i++) {
        if (guard.skip(true, times[i] / 1000)) {
          run++;
          most = Math.max(most, run);
        } else {
          longest = Math.max(longest, times[i] - drawnAt);
          drawnAt = times[i];
          run = 0;
        }
      }
      assert.ok(most <= 4, `${fps} fps seed ${seed}: at most 4 skipped in a row (${most})`);
      assert.ok(longest <= 100 + 1e-6, `${fps} fps seed ${seed}: the picture is held at most 100 ms (${longest.toFixed(1)})`);
      assert.ok(most >= 1, `${fps} fps: it still holds`);
    }
  }
});

await ok('events_of_a_skipped_draw_reach_the_next_painted_frame', async () => {
  const f = fakes();
  const r = rig(() => PAGES.base);
  const wired = await r.wire(f.seams);
  await tick();
  const plan = { held: false, mark: null };
  r.vg.steps.addEventListener('step', (e) => {
    const { detail } = e;
    detail.vj.hold = plan.held;
    if (plan.mark) detail.events.push({ type: 'vj-swap', cat: 'lens', item: plan.mark });
  });
  r.draw(0.04, 1);
  r.draw(0.04, 1.04);
  const painted = f.log.updates.length;
  plan.held = true;
  plan.mark = 'carried';
  r.draw(0.04, 1.08);
  assert.equal(f.log.updates.length, painted, 'the held draw is skipped');
  plan.held = false;
  plan.mark = 'own';
  r.draw(0.04, 1.12);
  assert.equal(f.log.updates.length, painted + 1, 'the next draw paints');
  const items = f.log.updates.at(-1).events.filter((e) => e.type === 'vj-swap').map((e) => e.item);
  assert.deepEqual(items, ['carried', 'own'], 'the skipped draw\'s events come first, then its own');
  plan.mark = 'later';
  r.draw(0.04, 1.16);
  assert.deepEqual(f.log.updates.at(-1).events.filter((e) => e.type === 'vj-swap').map((e) => e.item), ['later'], 'and only once');
  wired.driver.tier();
  r.control.abort();
});

await ok('a_page_gap_ends_every_effect_and_performs_the_owed_switch', async () => {
  const f = fakes();
  const r = rig(() => PAGES.base);
  await r.wire({ ...f.seams, vjAsked: { warp: 'streaks', memoryOff: true } });
  await tick();
  const seen = { warp: null, jumps: 0, step: null };
  r.vg.steps.addEventListener('step', (e) => {
    seen.step = e.detail;
    seen.warp = e.detail.vj.warp.kind;
    seen.jumps += e.detail.events.filter((ev) => ev.type === 'reseed' && ev.jump).length;
  });
  let seconds = 1;
  for (let i = 0; i < 200 && !seen.warp; i++) {
    seconds += 0.1;
    r.draw(0.1, seconds);
  }
  assert.equal(seen.warp, 'streaks', 'the forced warp started');
  assert.equal(seen.jumps, 0, 'its world change is still owed');
  // the page was away for 30 s: the loop's own step is capped, the page clock is not
  r.draw(0.05, seconds + 30);
  assert.equal(seen.warp, null, 'the page gap ended the warp');
  assert.equal(seen.jumps, 1, 'and performed the world change it owed');
  r.control.abort();
});

/** A rig with a forced warp running; `every` draws seconds apart (dt 0.05) until it is up. */
async function warpRig(every) {
  const f = fakes();
  const r = rig(() => PAGES.base);
  await r.wire({ ...f.seams, vjAsked: { warp: 'streaks', memoryOff: true } });
  await tick();
  const seen = { warp: null, jumps: 0, started: 0, ended: 0, seconds: 1 };
  r.vg.steps.addEventListener('step', (e) => {
    const was = seen.warp;
    seen.warp = e.detail.vj.warp.kind;
    if (!was && seen.warp) seen.started++;
    if (was && !seen.warp) seen.ended++;
    seen.jumps += e.detail.events.filter((ev) => ev.type === 'reseed' && ev.jump).length;
  });
  for (let i = 0; i < 400 && !seen.warp; i++) {
    seen.seconds += every;
    r.draw(0.05, seen.seconds);
  }
  return { r, seen };
}

await ok('a_slow_frame_is_not_a_gap_a_steady_0_8_fps_fires_and_ends_a_word', async () => {
  const { r, seen } = await warpRig(1.25);
  assert.equal(seen.warp, 'streaks', 'a forced word fires at 0.8 fps');
  for (let i = 0; i < 400 && !seen.ended; i++) {
    seen.seconds += 1.25;
    r.draw(0.05, seen.seconds);
  }
  assert.ok(seen.ended >= 1, 'and it ends by its own length');
  assert.ok(seen.jumps >= 1, 'with its world change');
  r.control.abort();
});

await ok('a_single_1_5_s_frame_does_not_end_a_warp', async () => {
  const { r, seen } = await warpRig(0.1);
  assert.equal(seen.warp, 'streaks');
  const jumps = seen.jumps;
  seen.seconds += 1.5;
  r.draw(0.05, seen.seconds);
  assert.equal(seen.warp, 'streaks', 'a world-build frame leaves the warp running');
  assert.equal(seen.jumps, jumps, 'and does not perform the owed change early');
  r.control.abort();
});

await ok('a_hidden_tab_of_2_s_ends_every_effect_and_performs_the_owed_switch', async () => {
  const { r, seen } = await warpRig(0.1);
  assert.equal(seen.warp, 'streaks');
  assert.equal(seen.jumps, 0);
  r.seen.watch.onVisible(false);
  seen.seconds += 2;
  r.draw(0.05, seen.seconds);
  assert.equal(seen.warp, null, 'the away page ended the warp');
  assert.equal(seen.jumps, 1, 'and performed the owed change');
  r.control.abort();
});

await ok('the_away_flag_clears_at_the_next_draw', async () => {
  const { r, seen } = await warpRig(0.1);
  r.seen.watch.onVisible(false);
  r.seen.watch.onVisible(true);
  seen.seconds += 0.1;
  r.draw(0.05, seen.seconds);
  // a later slow frame, the page present: not a gap
  const started = seen.started;
  for (let i = 0; i < 400 && seen.warp !== 'streaks'; i++) {
    seen.seconds += 0.1;
    r.draw(0.05, seen.seconds);
  }
  const jumps = seen.jumps;
  seen.seconds += 1.5;
  r.draw(0.05, seen.seconds);
  assert.equal(seen.warp, 'streaks', 'one slow frame after the return is not a gap');
  assert.equal(seen.jumps, jumps);
  assert.ok(seen.started >= started);
  r.control.abort();
});

// ---- the camera through a journey (motion.js's shot step against `V.journey`) -----------------------------

/** The rig's input: a director in `section` (the section's number `count`), the VJ's `V`, this step's events. */
const camIn = (section, count, V, events = []) => ({
  aspect: 1.6, features: { loud: 0.5 }, director: { section, sections: count }, vj: V, events,
});

await ok('no_drop_cut_on_the_step_a_journey_lands', async () => {
  const { createRig } = await load('motion.js');
  const { createV } = await load('vj/state.js');
  for (const cut of ['punch']) {
    const V = createV();
    const rig = createRig({ seed: 9, force: { shot: 'skim', cut } });
    for (let i = 0; i < 120; i++) rig.step(1 / 30, camIn('build', 1, V));
    // the drop enters while a journey owns the camera, and the journey lands later
    V.journey.kind = 'climb';
    for (let i = 0; i < 45; i++) rig.step(1 / 30, camIn('drop', 2, V));
    V.journey.kind = null;
    const fov = rig.cam.fov;
    rig.step(1 / 30, camIn('drop', 2, V));
    assert.ok(Math.abs(rig.cam.fov - fov) < 4, `${cut}: the landing step takes no cut (${(rig.cam.fov - fov).toFixed(2)})`);
    // the same drop without a journey cuts at once
    const plain = createRig({ seed: 9, force: { shot: 'skim', cut } });
    const W = createV();
    for (let i = 0; i < 120; i++) plain.step(1 / 30, camIn('build', 1, W));
    const rest = plain.cam.fov;
    plain.step(1 / 30, camIn('drop', 2, W));
    assert.ok(Math.abs(plain.cam.fov - rest) > 4, `${cut}: a drop cuts (${(plain.cam.fov - rest).toFixed(2)})`);
  }
});

await ok('a_shot_swap_waits_for_a_journey_to_land', async () => {
  const { SHOTS, createRig } = await load('motion.js');
  const { createV } = await load('vj/state.js');
  const V = createV();
  const rig = createRig({ seed: 9 });
  for (let i = 0; i < 10; i++) rig.step(1 / 30, camIn('build', 1, V));
  const was = rig.shotName();
  const item = SHOTS.find((x) => x !== was);
  V.journey.kind = 'climb';
  rig.step(1 / 30, camIn('build', 1, V, [{ type: 'vj-swap', cat: 'shot', item }]));
  for (let i = 0; i < 20; i++) rig.step(1 / 30, camIn('build', 1, V));
  assert.equal(rig.shotName(), was, 'no shot swap while the journey owns the camera');
  V.journey.kind = null;
  rig.step(1 / 30, camIn('build', 1, V));
  assert.equal(rig.shotName(), item, 'the swap shows when the journey lands');
});

console.log(`voidgarden-vj-seams: ${n} ok`);
