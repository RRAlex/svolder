/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the liquid ground (themes/voidgarden/layers/melt-plan.js): a melt starts on a downbeat after a drop's
// warning (at once on a late drop) and sets on a line of 8 bars or before the scene changes; a transition over it hurries
// it; nothing moves while held; not every drop melts, never one after another; the water's edge stays; solid ground and a
// melt that has set keep the land's own height; and over the real director and VJ no melt is dropped with the old scene
// in full view. Songs are fixtures/vj-songs.mjs's. Run: node voidgarden-melt.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { songOf, stepFeed } from './fixtures/vj-songs.mjs';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { cases } from './tally.mjs';

const {
  MELT, createMelt, crustOf, frontOf, heldMelt, isMeltWord, meltHeight, meltInput, meltRoll, meltUniforms, meltWave, meltWeight,
  meltGround,
} = await import(process.env.MELT_PLAN ?? '../../../bins/svolderd/web/themes/voidgarden/layers/melt-plan.js');

const LAYERS = process.env.MELT_LAYERS ?? '../../../bins/svolderd/web/themes/voidgarden/layers';
const { createObjectPlan } = await import(`${LAYERS}/objects-plan.js`);
const { createMarkPlan } = await import(`${LAYERS}/marks-plan.js`);
const ART = await import(`${LAYERS}/objects/art.js`);
const LS = await import(`${LAYERS}/objects/lightshow.js`);
const { meltLayer } = await import(`${LAYERS}/melt.js`);

const only = process.argv[2];
const { ok, okLater } = cases(only);
const BPM = 120;
const DT = 0.05;

/** A melt clock fed from beat `from`; `until(beat, extra)` steps it there in small steps and returns the state. */
function driver(m, seed, from = 2) {
  let beat = from;
  const step = (extra = {}) => m.step({ seed, dt: DT, beat, ...extra });
  step();
  return {
    get beat() { return beat; },
    step(extra) {
      beat += (DT * BPM) / 60;
      return step(extra);
    },
    until(to, extra) {
      while (beat < to - 1e-9) this.step(extra);
      return m.state;
    },
  };
}
const seedThatMelts = () => { for (let s = 0; ; s++) if (meltRoll(s, 0)) return s; };
const drop = { events: [{ type: 'vj-part', part: 'drop' }] };
const warned = { pendingDrop: true };
const inDrop = { inDrop: true };

/** The numbers of a held melt at share `p`, centred on the origin. */
const uniforms = (p) => meltUniforms(heldMelt(7, p), 0, 0);

/** A melt under way from a warned drop, the driver at beat `to`. */
function melting(to = 13, extra = {}) {
  const s = seedThatMelts();
  const m = createMelt();
  const d = driver(m, s);
  d.until(9.3);
  d.until(11, { ...warned, energy: 0.9 });
  d.until(to, { ...inDrop, energy: 0.9, ...extra });
  assert.equal(m.state.on, true);
  return { m, d, s };
}

ok('starts_on_the_downbeat_after_the_warning_and_sets_on_a_line_of_eight', () => {
  const s = seedThatMelts();
  const m = createMelt();
  const d = driver(m, s);
  d.until(9.3, { energy: 0.9 });
  d.step({ ...warned, energy: 0.9 });
  assert.equal(m.state.on, false, 'not on the warning\'s own step');
  d.until(11.95, { ...warned, energy: 0.9 });
  assert.equal(m.state.on, false, 'not before the bar line');
  d.until(12.15, { ...warned, energy: 0.9, grid: 2 });
  assert.equal(m.state.on, true);
  assert.ok(m.state.t < 0.1 && m.state.big, 'bar 3 begins the melt');
  assert.equal((2 + m.state.len) % 8, 0, 'it ends on a line of the section\'s grid');
  assert.ok(m.state.len >= 6);
  // the late event counts no second drop, and the section's own grid moves the end
  d.until(16.1, { ...inDrop, ...drop, grid: -1 });
  d.until(17, { ...inDrop, grid: 0 });
  assert.equal(m.state.n, 1);
  assert.equal((0 + m.state.len - 1) % 8, 0, `the end follows the grid (${m.state.len})`);
  const end = (3 + m.state.len) * 4;
  d.until(end - 0.3, { ...inDrop, grid: 0 });
  assert.equal(m.state.on, true);
  d.until(end + 0.3, { ...inDrop, grid: 0 });
  assert.equal(m.state.on, false);
});

ok('a_late_drop_starts_at_once_and_a_warning_that_passes_starts_nothing', () => {
  const s = seedThatMelts();
  const late = createMelt();
  const d = driver(late, s);
  d.until(9.3);
  d.step({ ...inDrop, ...drop });
  assert.equal(late.state.on, true, 'no wait for a bar line');
  const falsely = createMelt();
  const e = driver(falsely, s);
  e.until(9.3);
  e.step(warned);
  e.until(30);
  assert.equal(falsely.state.on, false);
  assert.equal(falsely.state.n, 0, 'and it is not counted');
});

ok('it_fits_the_scene_and_waits_for_the_next_when_there_is_no_room', () => {
  const s = seedThatMelts();
  const m = createMelt();
  const d = driver(m, s);
  d.until(9.3);
  d.step({ ...warned, energy: 0.9 });
  d.until(12.2, { ...warned, left: 6, energy: 0.9 });
  assert.equal(m.state.len, 6, 'set by the change');
  d.until(17, { ...inDrop, grid: 3, left: 2 });
  assert.equal(m.state.len, 2, 'a change that comes nearer moves the end');
  const tight = createMelt();
  const e = driver(tight, s);
  e.until(9.3);
  e.step(warned);
  e.until(14, { ...warned, left: 2 });
  assert.equal(tight.state.on, false);
  tight.cut();
  e.until(18, { ...inDrop, left: 12, busy: true });
  assert.equal(tight.state.on, false, 'nothing starts under a transition');
  e.until(20.2, { ...inDrop, left: 12 });
  assert.equal(tight.state.on, true, 'the new scene takes it');
});

ok('a_transition_hurries_it_without_a_jump', () => {
  const { m, d } = melting(20);
  assert.ok(m.state.len - m.state.t > 3);
  d.step({ ...inDrop, busy: true });
  assert.ok(m.state.len - m.state.t <= MELT.rush + 0.01, `${m.state.len - m.state.t}`);
  assert.ok(crustOf(m.state) < 0, 'the crust starts from the centre');
  d.until(20 + 4 * MELT.rush + 0.5, { ...inDrop, busy: true });
  assert.equal(m.state.on, false);
  // half set already: the crust goes on from where it is
  const half = melting(13);
  half.d.until((3 + half.m.state.len - 1.25) * 4, inDrop);
  const before = crustOf(half.m.state);
  half.d.step({ ...inDrop, busy: true });
  assert.ok(Math.abs(crustOf(half.m.state) - before) < 20, `${before} -> ${crustOf(half.m.state)}`);
});

ok('a_held_melt_does_not_move', () => {
  const { m, d } = melting(14);
  const was = JSON.stringify(m.state);
  d.until(40, { hold: true, events: [{ type: 'kick', amp: 1 }] });
  assert.equal(JSON.stringify(m.state), was);
});

ok('a_kick_raises_a_ring_and_the_waves_freeze_as_it_sets', () => {
  const { m, d } = melting(14);
  d.step({ ...inDrop, events: [{ type: 'kick', amp: 1 }] });
  d.until(16, inDrop);
  const u = meltUniforms(m.state, 0, 0);
  const ring = u.pulses.find((p) => p.amp > 0.2);
  assert.ok(ring, 'a ring runs');
  const still = { ...u, pulses: [] };
  assert.ok(meltWave(u, ring.radius, 0) - meltWave(still, ring.radius, 0) > 0.2, 'and it lifts the liquid');
  const end = (3 + m.state.len) * 4;
  d.until(end - 0.4, inDrop);
  const phase = m.state.phase;
  d.until(end - 0.2, inDrop);
  assert.ok(m.state.phase - phase < 0.05, `frozen (${m.state.phase - phase})`);
});

ok('a_small_drop_melts_a_patch', () => {
  const s = seedThatMelts();
  const m = createMelt();
  const d = driver(m, s);
  d.step({ ...warned, energy: 0.4 });
  d.until(4.2, { ...warned, energy: 0.4 });
  assert.equal(m.state.big, false);
  assert.ok(m.state.len >= 3 && m.state.len <= 7, `${m.state.len} bars`);
  d.until(10, inDrop);
  assert.ok(frontOf(m.state) <= MELT.small.radius + MELT.frontSoft);
});

ok('not_every_drop_melts_and_never_one_after_another', () => {
  let count = 0;
  const N = 3000;
  const m = createMelt();
  let beat = 0;
  let was = false;
  for (let i = 0; i < N; i++) {
    // a new scene's seed for each drop: the memory of the one before stays
    const seed = 100 + i;
    for (const extra of [{}, warned, inDrop, {}]) {
      beat += 0.5;
      m.step({ seed, beat, dt: DT, ready: false, ...extra });
    }
    m.cut();
    const melts = m.state.waiting;
    if (melts) { count++; assert.ok(!was, `drop ${i} after a melt`); }
    was = melts;
    for (let k = 0; k < 40; k++) { beat += 1; m.step({ seed, beat, dt: DT, ready: false }); }
  }
  assert.ok(count / N > 0.3 && count / N < 0.45, `share ${count / N}`);
});

ok('the_waters_edge_stays_and_tall_walls_come_down', () => {
  const u = uniforms(0.5);
  for (const [x, z] of [[3, 4], [-40, 12], [70, -90]]) {
    assert.equal(meltHeight(u, x, z, 0), 0, 'the water stays');
    assert.equal(meltHeight(u, x, z, MELT.wet[0]), MELT.wet[0], 'the shore stays');
    assert.ok(Math.abs(meltHeight(u, x, z, 8) - 8) > 0.5, 'high ground slumps');
    assert.ok(meltHeight(u, x, z, 30) < 9, 'a wall comes down');
  }
});

ok('solid_before_the_front_and_the_same_land_once_set', () => {
  for (const p of [0, 1]) {
    const u = uniforms(p);
    for (let x = -300; x <= 300; x += 37) assert.equal(meltHeight(u, x, -x * 0.7, 6.5), 6.5, `share ${p} at ${x}`);
  }
  const mid = uniforms(0.82);
  assert.ok(mid.crust > 0 && meltWeight(mid, 2, 2, 6) === 0, 'the centre has set');
  assert.ok(meltWeight(mid, mid.crust + 20, 0, 6) > 0.9, 'and past the crust it is still liquid');
});

ok('another_world_ends_it_and_a_breakdown_sets_it_early', () => {
  const { m, d } = melting(17);
  const long = m.state.len;
  d.step({ ...inDrop, events: [{ type: 'vj-part', part: 'break' }] });
  assert.ok(m.state.len < long && m.state.len - m.state.t <= m.state.size.outBars + 1);
  d.step({ ok: false });
  assert.equal(m.state.on, false);
  d.until(60);
  assert.equal(m.state.on, false, 'nothing waits for the ground to come back');
  assert.ok(isMeltWord('melt:on') && isMeltWord('melt:0.5') && !isMeltWord('melt:2'));
});

/** A song through the real director and VJ with the melt's clock as its layer runs it (variants taken as ready). */
function live(kind, opts, world, tally) {
  const song = songOf(kind, opts);
  const feed = createFeed({ world });
  feed.director.state.seed = opts.seed * 7.31;
  const m = createMelt();
  const input = {};
  let built = null;
  for (const step of song.steps(30)) {
    const state = feed.director.state;
    const events = stepFeed(feed, step);
    const scene = `${state.seed}:${world ?? state.worldKind}`;
    const busy = Boolean(feed.vj.V.warp.kind || feed.vj.V.journey.kind);
    if (built !== null && scene !== built) {
      if (m.state.on) {
        if (busy) tally.covered++;
        else tally.bare++;
      }
      m.cut();
    }
    built = scene;
    meltInput({
      seed: state.seed, dt: step.dt, director: state, events, vj: feed.vj.V, u: { light: 1 }, live: { silent: false },
    }, null, input);
    input.ok = (world ?? state.worldKind) === 'ground';
    const was = { on: m.state.on, n: m.state.n, starts: m.state.starts };
    m.step(input);
    tally.drops += Math.max(0, m.state.n - was.n);
    tally.melts += m.state.starts - was.starts;
    if (was.on && !m.state.on && input.ok) tally.set++;
  }
}

ok('over_the_real_feed_no_melt_is_dropped_in_full_view', () => {
  const tally = { drops: 0, melts: 0, set: 0, covered: 0, bare: 0 };
  for (let seed = 1; seed <= 12; seed++) {
    live('edm', { seed, bars: 300, bpm: 118 + (seed % 4) * 6 }, seed % 2 ? 'ground' : null, tally);
  }
  console.log('   ', JSON.stringify(tally));
  assert.ok(tally.melts >= 8, `melts ${tally.melts}`);
  assert.equal(tally.bare, 0, 'no rebuild cuts a melt outside a transition');
  assert.ok(tally.set / tally.melts > 0.85, `set ${tally.set} of ${tally.melts}`);
});

/** Solid ground 14 high on both banks; `molten.on` brings it down to 2. */
function flatLand(molten) {
  return {
    riverX: () => 0,
    half: () => 6,
    ground: (x) => (Math.abs(x) < 6 ? 0 : 14),
    lift: (x, z, h) => (molten.on && h > 0 ? h - 12 : h),
  };
}

ok('every_object_standing_on_the_ground_rides_it_and_goes_back', () => {
  const standing = ['fire', 'smoke', 'embers', 'lanterns', 'kites', 'mobile', 'sculpture', 'tower', ...ART.KINDS, ...LS.KINDS,
    'fountains', 'geysers', 'torches', 'fireworks', 'fireflies', 'tvs'];
  const air = ['moon', 'planet', 'flock', 'lissajous', 'jellyfish', 'balloons', 'mantas', 'paperplanes', 'drones', 'station'];
  for (const kind of [...standing, ...air]) {
    const molten = { on: false };
    const plan = createObjectPlan();
    plan.reset(5);
    plan.force(kind);
    const world = flatLand(molten);
    let t = 0;
    const step = () => {
      t += 0.05;
      plan.step({ t, dt: 0.05, cam: { x: 0, y: 7, z: 0 }, world });
      return plan.anchorOf(kind);
    };
    const solid = step().y;
    assert.equal(plan.anchorOf(kind).on, true, kind);
    molten.on = true;
    const down = step().y;
    assert.ok(Math.abs(down - (standing.includes(kind) ? solid - 12 : solid)) < 1e-9, `${kind}: ${solid} -> ${down}`);
    molten.on = false;
    assert.equal(step().y, solid, `${kind} goes back`);
  }
});

ok('an_object_placed_on_molten_ground_stands_on_the_solid_ground_once_it_sets', () => {
  const molten = { on: true };
  const plan = createObjectPlan();
  plan.reset(5);
  plan.force('torches');
  const input = { t: 0.05, dt: 0.05, cam: { x: 0, y: 7, z: 0 }, world: flatLand(molten) };
  plan.step(input);
  assert.equal(plan.anchorOf('torches').y, 2);
  molten.on = false;
  plan.step({ ...input, t: 0.1 });
  assert.equal(plan.anchorOf('torches').y, 14);
});

ok('a_searchlights_lamps_come_down_with_the_ground', () => {
  const terrain = { height: () => 14, riverX: () => 0 };
  const lowest = (melt) => {
    const show = LS.createLightshow();
    show.build({ land: { mirror: terrain }, melt, seed: 1 });
    const ys = [];
    const m = { on: true, born: 0, x: 20, y: 14, foot: 14, base: 14, z: -100, k: 3, side: 1 };
    show.update({ dt: 0.03, u: { light: 1 }, events: [] }, {
      put: { light: (x, y) => ys.push(y) }, moment: (k) => (k === 'searchlights' ? m : { on: false }),
      vis: (k) => (k === 'searchlights' ? 1 : 0), size() {}, qs: 1, cam: { x: 0, y: 7, z: 0 }, cnt: (n) => n,
    });
    return Math.min(...ys);
  };
  assert.ok(Math.abs(lowest(null) - lowest({ lift: (x, z, h) => h - 12 }) - 12) < 1e-9);
});

ok('the_numbers_and_text_on_the_ground_ride_it_and_the_sky_stays', () => {
  const molten = { on: false };
  const still = createMarkPlan();
  const melted = createMarkPlan();
  const seen = new Set();
  const sections = ['intro', 'build', 'drop', 'break'];
  for (let seed = 1; seed <= 6; seed++) {
    still.reset(seed);
    melted.reset(seed);
    for (let i = 1; i <= 1500; i++) {
      const t = i / 20;
      const events = [];
      if (i % 10 === 0) events.push({ type: 'beat', beat: i / 10, bpm: 120 }, { type: 'kick', amp: 1 }, { type: 'snare', amp: 1 }, { type: 'hat', amp: 1 });
      if (i % 200 === 1) events.push({ type: 'section', section: sections[((i - 1) / 200) % 4] });
      if (i === 100) events.push({ type: 'vj-title' });
      const input = {
        t, dt: 0.05, cam: { x: 0, y: 7, z: -t * 10 }, events, director: { beat: t * 2 },
        track: { headline: `Title ${seed}`, artist: 'A', genre: ['Pop'] }, live: null,
      };
      molten.on = false;
      still.step({ ...input, world: flatLand(molten) });
      // the melted plan places its pieces on molten ground half of the time: the solid ground is what it keeps
      molten.on = i % 400 > 200;
      melted.step({ ...input, world: flatLand(molten) });
      const fall = molten.on ? -12 : 0;
      const a = still.out;
      const b = melted.out;
      assert.equal(a.glyphs.n, b.glyphs.n);
      assert.equal(a.lights.n, b.lights.n);
      const title = still.state.title;
      const land = still.moments();
      for (let g = 0; g < a.glyphs.n; g++) {
        const size = a.glyphs.g0[g * 4 + 3];
        const y = a.glyphs.g0[g * 4 + 1];
        const dy = b.glyphs.g0[g * 4 + 1] - y;
        const onLand = size === 30 || size === Math.fround(2.4) || (title.on && title.form === 1 && y === Math.fround(title.y));
        if (onLand) seen.add(size === 30 ? 'numeral' : size === Math.fround(2.4) ? 'horizon' : 'title');
        else seen.add('air text');
        assert.ok(Math.abs(dy - (onLand ? fall : 0)) < 1e-4, `glyph of size ${size} at ${y} moved ${dy} (${land})`);
      }
      for (let l = 0; l < a.lights.n; l++) {
        const [x, y] = [a.lights.pos[l * 4], a.lights.pos[l * 4 + 1]];
        const dy = b.lights.pos[l * 4 + 1] - y;
        assert.ok(Math.abs(dy) < 1e-4 || Math.abs(dy - fall) < 1e-4, `light moved ${dy}`);
        const firefly = a.lights.size[l] === Math.fround(0.2) && y > 14;
        const meter = Math.abs(x) === 11 && y > 14;
        if (firefly || meter) {
          seen.add(firefly ? 'fireflies' : 'meters');
          assert.ok(Math.abs(dy - fall) < 1e-4, `${firefly ? 'a firefly' : 'a meter'} moved ${dy}`);
        }
      }
    }
  }
  assert.deepEqual([...seen].sort(), ['air text', 'fireflies', 'horizon', 'meters', 'numeral', 'title'], 'every piece was seen');
});

ok('a_visit_with_a_city_never_melts', () => {
  assert.equal(meltGround({}), true);
  assert.equal(meltGround({ world: { kind: 'ground' }, city: false }), true);
  assert.equal(meltGround({ world: { kind: 'ground' }, city: true }), false);
  assert.equal(meltGround({ world: { kind: 'sky' } }), false);
  // the layer itself: a forced melt in a city visit makes no variants and swaps nothing
  for (const looping of [true, false]) {
    let made = 0;
    const ctx = {
      T: {}, S: {}, city: true, gpu: {}, land: { warmMelt: () => { made++; }, adoptMelt: () => { made++; }, meltFits: () => true },
      terrain: { riverX: () => 0 },
    };
    const address = globalThis.location;
    globalThis.location = { search: '?vg-debug=melt:0.45' };
    const layer = meltLayer(ctx);
    globalThis.location = address;
    for (let i = 0; i < 5; i++) layer.update({ looping, dt: 0.05, seed: 1, cam: { x: 0, y: 7, z: -i }, budget: {} });
    assert.equal(made, 0, `looping ${looping}`);
    assert.equal(ctx.melt.lifting, false);
  }
});

await okLater('a_small_melt_begins_as_far_ahead_at_30_60_and_144_pictures_a_second', async () => {
  const VENDOR = '../../../bins/svolderd/web/themes/voidgarden/vendor';
  const T = await import(`${VENDOR}/three.webgpu.js`);
  const S = await import(`${VENDOR}/three.tsl.js`);
  const ways = [];
  for (const rate of [30, 60, 144]) {
    let uni = null;
    const ctx = {
      T, S, tier: 'webgpu', caps: {}, u: { bass: S.uniform(0), loud: S.uniform(0) }, city: false, world: { kind: 'ground' }, terrain: { riverX: () => 0 }, gpu: {}, riders: [],
      land: { warmMelt: (nodes) => { uni = nodes.uni; return { rings: [] }; }, placeBars: () => [], adoptMelt: () => true, dropMelt() {}, meltFits: () => true },
    };
    const address = globalThis.location;
    globalThis.location = { search: '?vg-debug=melt:small' };
    const layer = meltLayer(ctx);
    globalThis.location = address;
    const at = (f, dt, beat) => layer.update({ looping: true, dt, seed: 1, cam: { x: 0, y: 7, z: (-10 * f) / rate }, budget: {}, director: { seed: 1, beat, bpm: 120 }, events: [] });
    for (let i = 0; i < 4; i++) at(0, 0, 3);
    for (let f = 1; f <= rate / 6; f++) at(f, 1 / rate, 3.5);
    for (let i = 0; i < 5 && !ctx.melt.lifting; i++) at(rate / 6, 0, 4); // (pictures without time)
    assert.equal(ctx.melt.lifting, true, 'the ground is molten');
    ways.push(-10 / 6 - uni.at.value.y);
    layer.dispose();
  }
  for (const way of ways) assert.ok(Math.abs(way - ways[1]) < 0.05, `the camera a sixth of a second under way, the melt is ${ways.map((x) => x.toFixed(1))} ahead`);
});

// The renderer files the shaders of a mesh drawn many times (`count` over 1) under the mesh's own id, and an empty one without:
// what is compiled ahead must be asked for as it will be drawn, or it is built again in the frame that swaps.
if (!only || 'what_rides_the_ground_is_compiled_as_it_is_drawn'.includes(only)) {
  const VENDOR = '../../../bins/svolderd/web/themes/voidgarden/vendor';
  const T = await import(`${VENDOR}/three.webgpu.js`);
  const S = await import(`${VENDOR}/three.tsl.js`);
  const plant = (count) => {
    const material = new T.MeshBasicNodeMaterial();
    material.positionNode = S.positionLocal;
    const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), material);
    mesh.count = count;
    return mesh;
  };
  const [planted, bare] = [plant(40), plant(0)];
  const plain = new T.Mesh(planted.geometry, new T.MeshBasicNodeMaterial());
  plain.material.positionNode = S.positionLocal;
  const meshes = [planted, bare, plain];
  const own = meshes.map((m) => m.material);
  const compiled = [];
  const ctx = {
    T, S, tier: 'webgpu', caps: {}, u: { bass: S.uniform(0), loud: S.uniform(0) }, city: false, world: { kind: 'ground' }, camera: new T.PerspectiveCamera(), terrain: { riverX: () => 0 },
    gpu: { compile: (scene) => { compiled.push(...scene.children); return Promise.resolve(); } },
    riders: meshes.map((mesh) => ({ mesh, at: () => S.vec3(0, 0, 0) })),
    land: { warmMelt: () => ({ rings: [] }), placeBars: () => [], adoptMelt: () => true, dropMelt() {}, meltFits: () => true },
  };
  const address = globalThis.location;
  globalThis.location = { search: '?vg-debug=melt:0.45' };
  const layer = meltLayer(ctx);
  globalThis.location = address;
  let z = 0;
  const run = async (n) => {
    for (let i = 0; i < n; i++) {
      layer.update({ looping: true, dt: 0.05, seed: 1, cam: { x: 0, y: 7, z: z-- }, budget: {}, director: { seed: 1, beat: 0, bpm: 120 }, events: [] });
      await null;
      await null;
    }
  };
  await run(8);
  assert.equal(ctx.melt.lifting, true, 'the ground is molten');
  assert.equal(compiled.length, 3);
  for (const [i, mesh] of meshes.entries()) {
    const twin = compiled[i];
    assert.notEqual(twin, mesh);
    assert.equal(twin.uuid, mesh.uuid, 'compiled under the id it is drawn by');
    assert.ok(twin.count > 1, 'as one of many');
  }
  assert.notEqual(planted.material, own[0], 'what is planted wears its variant');
  assert.equal(bare.material, own[1], 'an empty mesh keeps its own');
  assert.notEqual(plain.material, own[2], 'and a mesh that is no plant wears its variant');
  bare.count = 3;
  await run(1);
  assert.notEqual(bare.material, own[1], 'planted while the ground is molten: it rides too');
  layer.dispose();
  meshes.forEach((m, i) => assert.equal(m.material, own[i], 'their own come back'));
  console.log('ok', 'what_rides_the_ground_is_compiled_as_it_is_drawn');
}
