/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the content seams of Void Garden 0.43.0 (task 3.1): the objects' six groups and every new
// kind's name (layers/objects-plan.js, the group modules layers/objects/*.js), the worlds' preference for
// groups, the lens slots' levels (tsl/post.js) and uniforms (tsl/lens.js), the budget's `lenses` rung, the
// eclipse's `u.dim`, `ctx.lightCue`, and the debug words `lenses:<n>`. Each case names what
// it guards and fails on the code before the seams.
// Run: node voidgarden-content.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const PLAN = await import(`${WEB}layers/objects-plan.js`);
const POST = await import(`${WEB}tsl/post.js`);
const LENS = await import(`${WEB}tsl/lens.js`);
const { createBudget, ladderOf, groupOf } = await import(`${WEB}budget.js`);
const { debugOf } = await import(`${WEB}debug.js`);
const { createLib } = await import(`${WEB}tsl/lib.js`);
const LENSLAYER = await import(`${WEB}layers/lens.js`);
const { createLayers } = await import(`${WEB}layers.js`);
const { createRig } = await import(`${WEB}motion.js`);
const MODULES = {};
for (const g of ['space', 'fire', 'flyers', 'art', 'film', 'lightshow']) {
  MODULES[g] = await import(`${WEB}layers/objects/${g}.js`).catch(() => null);
}
const CUE = await import(`${WEB}layers/light-cue.js`).catch(() => null);
// the beacons lane (3.7) owns layers/beacon-kinds.js: absent before the merge, the assertion is skipped
const BEACONS = await import(`${WEB}layers/beacon-kinds.js`).catch(() => null);

const CAM = { x: 0, y: 7, z: 0 };
const FLAT = { riverX: () => 0, half: () => 6, ground: () => 0 };
/** One plan step at scene time `t` with a running feed and a flat world. */
const stepPlan = (plan, t, events = []) => plan.step({
  t, dt: 1 / 30, cam: CAM, events, director: { beat: t * 2 }, live: { running: true, silent: false, features: { l: 0.5, r: 0.5, loud: 0.5 } },
  world: FLAT, q: 1, calm: false, moonUp: false, worldKind: null,
});

let n = 0;
let failed = 0;
/** A case that throws prints FAIL and the run goes on, so one run shows every red. */
const ok = (name, fn) => {
  try {
    fn();
    n++;
    console.log('ok', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '-', String(e.message).split('\n')[0]);
  }
};

const NEW = {
  space: ['asteroids', 'ringed', 'station', 'meteors', 'eclipse', 'eclipsehole'],
  fire: ['fireworks', 'fountains', 'geysers', 'torches'],
  flyers: ['drones', 'fireflies', 'mantas', 'paperplanes', 'balloons'],
  art: ['gyroscope', 'monolith', 'polyhedra', 'dancers', 'speakers'],
  film: ['car', 'tvs'],
  lightshow: ['lasers', 'searchlights', 'mirrorball', 'ledwall'],
};
const OLD = ['moon', 'planet', 'stars', 'blackhole', 'comet', 'fire', 'smoke', 'embers', 'lanterns', 'flock', 'kites',
  'jellyfish', 'lissajous', 'mobile', 'sculpture', 'bike', 'tower'];

ok('six_groups_with_every_new_kind_registered_once', () => {
  assert.deepEqual(Object.keys(PLAN.CATEGORIES), ['space', 'fire', 'flyers', 'art', 'film', 'lightshow']);
  for (const [g, kinds] of Object.entries(NEW)) {
    for (const k of kinds) assert.ok(PLAN.CATEGORIES[g].includes(k), `${g}: ${k}`);
    assert.deepEqual(MODULES[g]?.KINDS, kinds, `objects/${g}.js names its kinds`);
  }
  assert.equal(new Set(PLAN.NAMES).size, PLAN.NAMES.length);
  assert.equal(PLAN.NAMES.length, OLD.length + Object.values(NEW).flat().length);
  // the old kinds keep their place in NAMES (a kind's seeds hash its index)
  assert.deepEqual(PLAN.NAMES.slice(0, OLD.length).sort(), [...OLD].sort());
  assert.deepEqual(PLAN.NAMES.slice(0, OLD.length), PLAN.NAMES.filter((k) => OLD.includes(k)));
});

ok('each_group_module_has_the_contract_and_stubs_draw_nothing', () => {
  for (const g of Object.keys(NEW)) {
    const m = MODULES[g];
    const make = m[`create${g[0].toUpperCase()}${g.slice(1)}`];
    const mod = make();
    assert.deepEqual(mod.kinds, NEW[g]);
    assert.equal(typeof mod.build, 'function');
    assert.equal(typeof mod.update, 'function');
    // a module with nothing ready makes nothing; one with kinds ready builds its own objects (a context it needs)
    if (m.READY.length === 0) assert.equal(mod.build({}), null, `${g}: a stub makes nothing`);
    for (const k of m.READY) assert.ok(m.KINDS.includes(k), `${g}: a ready kind is the module's own`);
  }
});

ok('obj_words_of_the_new_kinds_parse', () => {
  for (const k of Object.values(NEW).flat()) {
    const d = debugOf(`?vg-debug=obj:${k}`);
    assert.equal(d.obj, k);
    assert.deepEqual(d.unknown, [], k);
  }
});

ok('a_forced_new_kind_starts_and_draws_nothing_and_a_stub_is_never_picked_by_the_music', () => {
  const dt = 1 / 30;
  const cam = { x: 0, y: 7, z: 0 };
  const WORLD = { riverX: () => 0, half: () => 6, ground: () => 0 };
  const live = { running: true, silent: false, features: { l: 0.5, r: 0.5, loud: 0.5 } };
  const step = (plan, t, events, worldKind = null) => plan.step({
    t, dt, cam, events, director: { beat: t * 2 }, live, world: WORLD, q: 1, calm: false, moonUp: false, worldKind,
  });
  for (const k of Object.values(NEW).flat()) {
    const plan = PLAN.createObjectPlan();
    plan.reset(3);
    plan.force(k, true);
    for (let i = 1; i < 120; i++) step(plan, i * dt, []);
    assert.ok(plan.moments().includes(k), `${k} started`);
    // the plan itself draws no new kind: a module draws it (none draws it here), a stub draws nothing at all
    assert.equal(plan.out.lights.n + plan.out.puffs.n + plan.out.bodies.n + plan.out.glyphs.n, 0, `${k}: the plan alone draws nothing`);
  }
  // the music over many seeds and every world never starts a stub, drops included
  const stubs = new Set(Object.values(NEW).flat().filter((k) => !PLAN.READY.includes(k)));
  for (const worldKind of [null, 'space', 'underwater', 'grid', 'data', 'sky']) {
    for (let seed = 1; seed <= 12; seed++) {
      const plan = PLAN.createObjectPlan();
      plan.reset(seed);
      let beat = 0;
      for (let i = 1; i < 30 * 70; i++) {
        const t = i * dt;
        const ev = [];
        if (i % 15 === 0) ev.push({ type: 'beat', beat: ++beat, bpm: 120 });
        if (i % 600 === 0) ev.push({ type: 'section', section: ['build', 'drop', 'break', 'drop'][(i / 600) % 4] });
        step(plan, t, ev, worldKind);
        for (const k of plan.moments()) assert.ok(!stubs.has(k), `${k} on its own in ${worldKind}`);
      }
    }
  }
});

ok('ready_is_the_union_of_the_modules_ready_kinds_and_a_stub_is_a_new_kind_outside_it', () => {
  const union = Object.keys(NEW).flatMap((g) => [...MODULES[g].READY]);
  assert.deepEqual([...PLAN.READY].sort(), [...union].sort(), 'PLAN.READY is the union of the modules\' READY');
  assert.equal(new Set(union).size, union.length, 'no kind is ready in two modules');
  for (const k of PLAN.READY) assert.ok(Object.values(NEW).flat().includes(k), `${k} is a new kind`);
  const stubs = Object.values(NEW).flat().filter((k) => !PLAN.READY.includes(k));
  for (const k of stubs) assert.ok(!PLAN.candidatesOf({ pool: PLAN.NAMES, section: 'drop', worldKind: null }).kinds.includes(k), `stub ${k} offered`);
});

ok('the_default_pick_offers_only_old_kinds_or_ready_ones', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const plan = PLAN.createObjectPlan();
    plan.reset(seed);
    for (const section of ['intro', 'build', 'drop', 'break']) {
      for (const worldKind of [null, 'space', 'underwater', 'grid', 'data']) {
        for (const k of PLAN.candidatesOf({ pool: plan.state.pool, section, worldKind }).kinds) {
          assert.ok(OLD.includes(k) || PLAN.READY.includes(k), `${k} offered (seed ${seed}, ${section}, ${worldKind})`);
        }
      }
    }
  }
});

ok('the_three_biggest_kinds_and_the_laser_cue_fan_fit_the_lights_table_together_with_room', () => {
  // put.light drops a light silently once the table is full: the peaks of the kinds that can be alive at once
  // (OBJECTS.maxLive of them, old and new alike, the spectrum at full) and the cue fan, which draws beside them,
  // must sum within 0.9 of it
  const caps = { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000 };
  const gpu = { T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
  const run = (kind, cue = null) => {
    const layers = createLayers(gpu, { seed: 3 });
    const objects = layers.list.find((l) => l.name === 'objects');
    if (cue) layers.ctx.lightRig = () => ({ cue });
    const rig = createRig({ seed: 3 });
    rig.step(1 / 30, {});
    if (kind) objects.probe().plan.force(kind);
    let peak = 0;
    let beat = 0;
    for (let i = 1; i <= 30 * 24; i++) {
      rig.cam.z -= 0.2;
      rig.cam.lookZ = rig.cam.z - 45;
      const events = i % 15 === 0 ? [{ type: 'beat', beat: ++beat, bpm: 120 }] : [];
      layers.update({
        t: i / 30, dt: 1 / 30, cam: rig.cam, u: rig.u, budget: { q: 1 }, palette: null, seed: 3,
        director: { beat: i / 15 }, events, live: { running: true, silent: false, features: { l: 0.5, r: 0.5, loud: 0.5 }, bins: new Float32Array(64).fill(1) },
      });
      peak = Math.max(peak, objects.probe().shown.lights);
    }
    layers.dispose();
    return peak;
  };
  const peaks = {};
  for (const k of PLAN.NAMES) peaks[k] = run(k);
  for (const [k, v] of Object.entries(peaks)) assert.ok(v < PLAN.OBJECTS.lights, `${k} alone fills the table (${v})`);
  // the fan alone: the light show module on a plan where nothing is alive, the rig's laser cue at full
  const plan = PLAN.createObjectPlan();
  plan.reset(3);
  const show = MODULES.lightshow.createLightshow();
  show.build({ land: { mirror: { height: () => 0, riverX: () => 0 } }, lightRig: () => ({ cue: { kind: 'laser', amp: 1 } }), seed: 3 });
  let fan = 0;
  for (let i = 1; i <= 90; i++) {
    stepPlan(plan, i / 30);
    show.update({ dt: 1 / 30, u: { light: 1, bass: 0 }, live: null, events: [] }, plan.draw);
    fan = Math.max(fan, plan.out.lights.n);
  }
  assert.ok(fan > 0, 'the cue fan draws');
  const sum3 = (list) => list.sort((x, y) => y - x).slice(0, PLAN.OBJECTS.maxLive).reduce((x, y) => x + y, 0);
  // the fan draws only while the lasers kind is not alive: lasers among the three means no fan beside them
  const withLasers = sum3(Object.values(peaks));
  const withFan = sum3(Object.entries(peaks).filter(([k]) => k !== 'lasers').map(([, v]) => v)) + fan;
  const room = 0.9 * PLAN.OBJECTS.lights;
  assert.ok(withLasers <= room, `three biggest ${withLasers} > ${room} (0.9 of the table): put.light could drop lights`);
  assert.ok(withFan <= room, `three biggest without lasers + the fan ${withFan} > ${room} (0.9 of the table): put.light could drop lights`);
});

ok('worlds_prefer_their_groups_over_200_seeds', () => {
  const all = PLAN.NAMES; // every kind ready, as the lanes will make them
  const share = (kinds, weights, ofKinds) => {
    let a = 0;
    let b = 0;
    kinds.forEach((k, i) => { b += weights[i]; if (ofKinds.includes(k)) a += weights[i]; });
    return b ? a / b : 0;
  };
  const SPACE = PLAN.CATEGORIES.space;
  const better = { space: 0, underwater: 0, grid: 0, data: 0 };
  for (let seed = 1; seed <= 200; seed++) {
    const plan = PLAN.createObjectPlan();
    plan.reset(seed);
    const pool = plan.state.pool;
    const at = (worldKind, section = 'build') => PLAN.candidatesOf({ pool, section, worldKind, ready: all });
    const none = at(null);
    const sp = at('space');
    if (share(sp.kinds, sp.weights, SPACE) > share(none.kinds, none.weights, SPACE)) better.space++;
    assert.ok(sp.kinds.every((k) => SPACE.includes(k) || pool.includes(k)));
    for (const [world, wanted] of [['underwater', ['mantas', 'jellyfish']], ['grid', ['bike', 'car']], ['data', ['tower']]]) {
      const w = at(world);
      for (const k of wanted) assert.ok(w.kinds.includes(k), `${world} offers ${k} (seed ${seed})`);
      assert.ok(!none.kinds.includes('mantas') || pool.includes('mantas'));
      if (share(w.kinds, w.weights, wanted) > share(none.kinds, none.weights, wanted)) better[world]++;
    }
    // the light show: anywhere on drops, nowhere else
    for (const world of [null, 'space', 'underwater', 'grid', 'data', 'ground', 'tunnel', 'mirror', 'sky']) {
      const drop = at(world, 'drop');
      for (const k of NEW.lightshow) assert.equal(drop.kinds.includes(k), PLAN.kindFitsWorld(k, world), `${k} on a drop in ${world}`); // 0.43.0 R.2b-fix hook (the grounded ones skip the landless worlds)
      for (const section of ['intro', 'build', 'break']) {
        const o = at(world, section);
        for (const k of NEW.lightshow) assert.ok(!o.kinds.includes(k), `${k} not in ${section}`);
      }
    }
  }
  for (const [w, c] of Object.entries(better)) assert.equal(c, 200, `${w} raises its share on every seed`);
});

ok('without_a_world_and_with_no_kind_ready_the_pick_is_the_old_one', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const plan = PLAN.createObjectPlan();
    plan.reset(seed);
    const pool = plan.state.pool;
    for (const section of ['intro', 'build', 'drop', 'break']) {
      const c = PLAN.candidatesOf({ pool, section, ready: [] });
      assert.deepEqual(c.kinds, pool.filter((k) => OLD.includes(k)), `${seed} ${section}`);
    }
  }
  for (const k of PLAN.READY) assert.ok(Object.values(NEW).flat().includes(k), `${k} is a new kind`);
});

// ---- the lenses

const lensIn = (amt, extra = {}) => ({
  style: 5, shape: 1, amt, pure: 1, r: 0.2, cx: 0.4, cy: 0.5, rot: 0, ph: 0, pulse: 0, ...extra,
});
const base = () => ({
  u: {}, groove: { energy: 0.5, kick: 0.2 }, mix: POST.mixOf('drop'),
  accents: { barcode: 0.8, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 }, signal: { vhs: 0, block: 0, sort: 0 },
  budget: { grit: true, bloom2: true }, lens: lensIn(0.6, { pure: 0 }),
});

ok('lens_slots_follow_the_budgets_rung_and_stay_empty_at_rest', () => {
  const at = (lenses, rung, extra = {}) => POST.levelsOf({ ...base(), lenses, budget: { grit: true, bloom2: true, lenses: rung }, ...extra });
  assert.deepEqual(at(null, 3).lenses, [], 'nothing handed in, no slot');
  assert.deepEqual(at([], 3).lenses, []);
  const two = [lensIn(0.7), lensIn(0.4)];
  assert.equal(at(two, 3).lenses.length, 2, 'rung 3: slots 2 and 3');
  assert.equal(at(two, 2).lenses.length, 1, 'rung 2: slot 2 only');
  assert.equal(at(two, 1).lenses.length, 0, 'rung 1: the one lens');
  assert.equal(at(two, undefined).lenses.length, 2, 'no rung is the top');
  // calm draws none, a switched-off lens draws none
  assert.ok(at(two, 3, { calm: true }).lenses.every((l) => l.amt === 0));
  assert.ok(at(two, 3, { off: new Set(['lens']) }).lenses.every((l) => l.amt === 0));
  // slot 1 is today's lens and the other effects do not move with the slots
  const withSlots = at(two, 3);
  const without = POST.levelsOf(base());
  assert.deepEqual(withSlots.strengths, without.strengths, 'strengths equal the base with the new slots');
  assert.deepEqual(withSlots.lens, without.lens);
});

ok('only_slot_1_can_be_the_pure_black_and_white_ikeda_so_it_and_the_barcodes_stay_half_opaque', () => {
  const l = POST.levelsOf({
    ...base(), lens: lensIn(1, { style: 0, pure: 1 }), lenses: [lensIn(1, { style: 0, pure: 1 }), lensIn(1, { style: 0, pure: 1 })],
  });
  assert.ok(l.lenses.every((s) => s.pure === 0), 'the slots after the first are never pure');
  assert.equal(l.strengths.barcode, 0, 'the barcode gives way to the pure Ikeda');
  assert.ok(LENSLAYER.IKEDA_PURE_ALPHA <= 0.5 && LENSLAYER.STRIPS_ALPHA <= 0.5);
  // the shader reads the pure flag only in slot 1
  const src = readFileSync(new URL(`${WEB}tsl/lens.js`, import.meta.url), 'utf8');
  assert.match(src, /pure: slot === null \|\| slot === 0 \? L\.pure : fixedSlot \? float\(0\) : select\(slot\.equal\(0\), L\.pure, float\(0\)\)/);
});

ok('lens_uniforms_keep_slot_1_scalar_and_add_arrays_for_three_slots', () => {
  assert.equal(LENS.LENS_SLOTS, 3);
  const L = LENS.createLensUniforms(T, S);
  for (const k of ['style', 'shape', 'pure', 'r', 'rot', 'ph', 'pulse', 'seed']) assert.equal(typeof L[k].value, 'number', k);
  assert.ok(L.c.value.isVector2);
  for (const k of ['style', 'shape', 'r', 'rot', 'ph', 'pulse', 'seed', 'amt', 'c']) assert.equal(L.slots[k].array.length, 3, k);
  assert.equal(L.more.value, 0);
  assert.ok(L.slots.amt.array.every((v) => v === 0), 'every slot is off at rest');
});

ok('the_composite_loops_the_slots_and_the_gate_costs_one_test_at_rest', () => {
  const src = readFileSync(new URL(`${WEB}tsl/post.js`, import.meta.url), 'utf8');
  assert.match(src, /st\.lens\.greaterThan\(0\.002\)\.or\(lensU\.more\.greaterThan\(0\.002\)\)/);
  assert.match(src, /Loop\(\{ start: 0, end: LENS_SLOTS, name: 'slot' \}/);
  assert.match(src, /amount\.greaterThan\(0\.002\)/);
});

// ---- the budget

ok('the_lenses_rung_is_3_2_1_in_the_vj_group_after_the_vj_rungs', () => {
  const lad = ladderOf(1);
  const at = lad.map((s) => s.what);
  const i = at.indexOf('lenses');
  assert.ok(i >= 0);
  assert.deepEqual(lad.slice(i, i + 2), [{ what: 'lenses', value: 2 }, { what: 'lenses', value: 1 }]);
  assert.equal(groupOf('lenses'), 'vj');
  assert.ok(at.slice(0, i + 2).every((w) => groupOf(w) === 'vj'), 'the rung is shed within the VJ group, before the backdrop');
  const b = createBudget({});
  b.size(1920, 1080, 1);
  assert.equal(b.lenses, 3, 'three lenses at the top');
  b.hold(i + 1, 60);
  assert.equal(b.lenses, 2);
  b.hold(i + 2, 60);
  assert.equal(b.lenses, 1);
  const phone = createBudget({ coarse: true });
  phone.size(390, 844, 3);
  assert.equal(phone.lenses, 1, 'a phone starts with the VJ rungs all shed');
});

// ---- the eclipse's light, the light cue, the words

ok('the_uniform_block_has_dim_at_0_and_the_shading_is_neutral_there', () => {
  const lib = createLib(T, S);
  const u = lib.uniformBlock();
  assert.equal(u.dim.value, 0);
  assert.equal(typeof lib.dimSky, 'function');
  assert.equal(typeof lib.dimLand, 'function');
  const sky = readFileSync(new URL(`${WEB}layers/sky.js`, import.meta.url), 'utf8');
  const land = readFileSync(new URL(`${WEB}layers/land.js`, import.meta.url), 'utf8');
  assert.match(sky, /lib\.dimSky\(u\)\), 1\); \/\/ 0\.43\.0 3\.1 hook/);
  assert.match(land, /lib\.dimLand\(u\)\), 1\); \/\/ 0\.43\.0 3\.1 hook/);
});

ok('lib_exports_the_table_every_module_shares_and_film_keeps_no_copy', () => {
  for (const tier of ['webgl2', 'webgpu']) {
    const lib = createLib(T, S, tier);
    assert.equal(typeof lib.table, 'function', 'lib.table is exported');
  }
  const lib = createLib(T, S, 'webgl2');
  const tb = lib.table(8);
  assert.equal(typeof tb.read, 'function');
  assert.equal(typeof tb.write, 'function');
  assert.equal(typeof tb.dispose, 'function', 'a table frees its texture');
  assert.ok(tb.texture, 'the WebGL2 table is a float texture');
  tb.write([1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(tb.texture.image.data[6], 7);
  let gone = 0;
  tb.texture.addEventListener('dispose', () => gone++);
  tb.dispose();
  assert.equal(gone, 1);
  const film = readFileSync(new URL(`${WEB}layers/objects/film.js`, import.meta.url), 'utf8');
  assert.doesNotMatch(film, /^function table\(/m, 'film.js uses lib.table');
  assert.doesNotMatch(film, /new T\.DataTexture/, 'film.js builds no table texture of its own');
});

ok('the_light_cue_is_the_rigs_cue_and_a_fresh_seed_or_a_still_sees_none', () => {
  assert.equal(typeof CUE.noteCue, 'undefined', 'no second cue record');
  const idle = CUE.lightCueOf({});
  assert.equal(idle.kind, null, 'no rig, no cue');
  assert.ok(Object.isFrozen(idle));
  assert.strictEqual(CUE.lightCueOf({ lightRig: () => null }), idle);
  const live = { kind: 'laser', amp: 0.8 };
  const ctx = { lightRig: () => ({ cue: live }) };
  assert.strictEqual(CUE.lightCueOf(ctx), live, 'the rig\'s own record');
  // the rig is rebuilt for a seed or a still: its cue is the new rig's, the live play is not remembered
  ctx.lightRig = () => ({ cue: { kind: null, amp: 0 } });
  assert.equal(CUE.lightCueOf(ctx).kind, null);
  const sky = readFileSync(new URL(`${WEB}layers/sky.js`, import.meta.url), 'utf8');
  assert.doesNotMatch(sky, /noteCue/);
  assert.equal(ctx.lightCue, undefined, 'nothing is stored on ctx');
});

ok('a_module_that_takes_an_old_kind_silences_the_plans_own_drawing_of_it', () => {
  // every taken kind is an old one, and each is taken by one module only
  const taken = Object.keys(NEW).flatMap((g) => [...MODULES[g].TAKES]);
  for (const k of taken) assert.ok(OLD.includes(k), `${k} is an old kind`);
  assert.equal(new Set(taken).size, taken.length, 'an old kind is taken by one module only');
  assert.deepEqual([...taken].sort(), ['bike', 'blackhole', 'comet', 'flock', 'planet', 'tower']);
  const run = (takes) => {
    const plan = PLAN.createObjectPlan({ takes });
    plan.reset(5);
    plan.force('flock', true);
    let drawn = 0;
    for (let i = 1; i < 90; i++) {
      stepPlan(plan, i / 30);
      drawn += plan.out.lights.n + plan.out.puffs.n + plan.out.bodies.n + plan.out.glyphs.n;
    }
    assert.ok(plan.moments().includes('flock'), 'flock started');
    return drawn;
  };
  assert.ok(run([]) > 0, 'the plan draws the flock itself');
  assert.equal(run(['flock']), 0, 'a module taking flock leaves the drawing to it');
});

ok('a_dead_kind_reads_vis_0_and_a_module_helper_applies_the_size_trait_and_the_light_phase', () => {
  const plan = PLAN.createObjectPlan();
  plan.reset(9);
  plan.force('eclipse', true);
  for (let i = 1; i < 10; i++) stepPlan(plan, i / 30);
  const m = plan.draw.moment('eclipse');
  assert.ok(m.on);
  assert.ok(Math.hypot(m.lx, m.ly, m.lz) > 0.999 && m.lz !== 1, 'a new kind has its light phase');
  plan.force(null);
  let t = 10 / 30;
  while (plan.draw.moment('eclipse').on && t < 200) { stepPlan(plan, t); t += 1 / 30; }
  assert.ok(!plan.draw.moment('eclipse').on, 'it ended');
  assert.equal(plan.draw.vis('eclipse'), 0, 'a dead kind has no vis');
  assert.equal(plan.draw.vis('geysers'), 0, 'a never-started kind has none');
  // the near branch (the camera reaches a still object) zeroes it too
  const p2 = PLAN.createObjectPlan();
  p2.reset(9);
  p2.force('monolith', true);
  for (let i = 1; i < 60; i++) stepPlan(p2, i / 30);
  assert.ok(p2.draw.vis('monolith') > 0);
  p2.draw.moment('monolith').z = CAM.z - 1;
  stepPlan(p2, 3);
  assert.equal(p2.draw.vis('monolith'), 0);
  // the size trait: `draw.size(kind)` scales what is put until `draw.size(null)`
  const p3 = PLAN.createObjectPlan();
  p3.reset(1);
  p3.draw.size('fire');
  p3.draw.put.light(0, 0, 0, 0.5, 2, 1);
  p3.draw.size(null);
  p3.draw.put.light(0, 0, 0, 0.5, 2, 1);
  assert.deepEqual([...p3.out.lights.size.slice(0, 2)], [4, 2]);
});

ok('the_lenses_word_parses', () => {
  assert.equal(debugOf('?vg-debug=lenses:3').lenses, 3);
  assert.equal(debugOf('?vg-debug=lenses:1').lenses, 1);
  assert.deepEqual(debugOf('?vg-debug=lenses:3').unknown, []);
  assert.equal(debugOf('?vg-debug=lenses:4').lenses, null);
  assert.deepEqual(debugOf('?vg-debug=lenses:4').unknown, ['lenses:4']);
  const kindOf = BEACONS?.beaconKindOf ?? BEACONS?.kindOfName;
  if (kindOf) assert.equal(kindOf('towers'), 8);
  else console.log('skip beacon kind name: layers/beacon-kinds.js is 3.7\'s, not merged yet');
  assert.equal(debugOf('?vg-debug=obj:moon,lenses:2').obj, 'moon');
  assert.equal(debugOf('?vg-debug').lenses, null);
});

console.log(`voidgarden-content: ${n} ok`);
if (failed) {
  console.log(`voidgarden-content: ${failed} FAILED`);
  process.exit(1);
}
