/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the world outside as the end of a passage shows it (themes/voidgarden/layers/outside.js, tsl/outside.js, layers/sky.js
// `coming`, layers/atmo/ahead.js): it has the light of the scene that is coming, so no colour jumps when the worlds change places, its
// atmosphere too, and nothing of it touches the scene on show; it opens, comes nearer and stands where the passage runs, in the tunnel and in a
// drawn room, and no number of it jumps on the way.
// Run: node voidgarden-outside.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const { okLater: ok } = cases(process.argv[2]);
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const { createLib } = await import(`${WEB}tsl/lib.js`);
const { shading } = await import(`${WEB}layers/sky.js`);
const { createTerrain } = await import(`${WEB}layers/land.js`);
const { airAhead } = await import(`${WEB}layers/atmo/ahead.js`);
const { ROLES, createInks } = await import(`${WEB}layers/atmo/blacklight.js`);
const { createOutside } = await import(`${WEB}layers/outside.js`);
const { leaveOf } = await import(`${WEB}vj/way-out.js`);
const { GROUNDS, groundOf } = await import(`${WEB}tsl/outside.js`);
const { END_AT } = await import(`${WEB}tsl/tunnel-ends.js`);
const { MANNERS, mannerOf } = await import(`${WEB}vj/way-out.js`);
const { MODULES } = await import(`${WEB}worlds/index.js`);
const { PLACES, hostOfWorld } = await import(`${WEB}proto/places.js`);

const COVERS = [['#7fe0ff', '#ff7a4d', '#ffd36b'], ['#c13a2b', '#1f4f8a', '#e9d8a6'], ['#2e7d4f', '#e0a030', '#8a3ad0'], ['#e8e8f0', '#30343c', '#d01048']];
const COLOURS = ['horC', 'midC', 'zenC', 'skyB', 'sunC', 'lightC', 'light2C', 'ambC', 'albT', 'grassC', 'folC', 'midT'];
const NUMBERS = ['sunI', 'glowI', 'fogD', 'fogK', 'mist', 'mistY', 'cloud', 'stars', 'aur', 'neb', 'sun2', 'ecl', 'blood', 'moonOn', 'exposure', 'rake'];

function page(hexes, seed, kind) {
  const lib = createLib(T, S, 'webgl2');
  const u = lib.uniformBlock();
  const ctx = { T, S, gpu: {}, caps: { tier: 'webgl2', floatTargets: true }, lib, u, world: { kind }, terrain: null, atmo: {}, camera: null };
  const light = shading(ctx);
  lib.setUniforms(u, { colRate: 1 }, hexes);
  lib.visit(seed);
  light.reset(seed);
  return { ctx, light };
}
const frame = (z, more = {}) => ({
  dt: 1 / 60, section: 'build', events: [], cues: {}, budget: { wfx: true }, palette: COVERS[0], cam: { x: 0, y: 4, z },
  u: { time: 30, loud: 0.5, mid: 0.4, light: 1, flood: 0 }, director: { beat: 8, bpm: 120 }, vj: { level: 1 }, ...more,
});
const written = (env) => [...COLOURS.map((k) => [k, env[k].value.toArray()]), ...NUMBERS.map((k) => [k, [env[k].value]]), ['sunDir', env.sunDir.value.toArray()]];

await ok('the_opening_has_the_light_the_scene_begins_with_so_nothing_jumps_at_the_change', async () => {
  const seen = new Set();
  for (const [i, hexes] of COVERS.entries()) {
    for (const kind of ['ground', 'mirror', 'sky', 'underwater']) {
      const seed = 31.7 + i * 7.3;
      const here = page(COVERS[(i + 1) % COVERS.length], 5, 'tunnel');
      here.light.sync(frame(-900));
      const before = JSON.stringify(written(here.light.env));
      const river = createTerrain(seed);
      const { coming } = here.light;
      for (const z of [-820, -900]) coming.write({ seed, kind, hexes, river: { riverX: river.riverX } }, frame(z));
      assert.equal(JSON.stringify(written(here.light.env)), before, 'the scene on show keeps its own');
      const there = page(hexes, seed, kind);
      there.ctx.terrain = { riverX: river.riverX };
      there.light.sync(frame(-900));
      for (const [name, value] of written(there.light.env)) {
        const mine = written(coming.env).find(([k]) => k === name)[1];
        value.forEach((v, j) => assert.ok(Math.abs(v - mine[j]) < 0.02 + 0.06 * Math.abs(v), `${kind}, cover ${i}: ${name} ${mine.map((x) => x.toFixed(3))} in the opening, ${value.map((x) => x.toFixed(3))} in the scene`));
      }
      seen.add(written(coming.env).slice(0, 2).flatMap(([, v]) => v.map((x) => x.toFixed(3))).join());
    }
  }
  assert.ok(seen.size >= COVERS.length, `${seen.size} skies for ${COVERS.length} covers`);
});

await ok('its_atmosphere_is_over_it_too', async () => {
  const { ctx, light } = page(COVERS[1], 5, 'tunnel');
  const next = { seed: 12.4, kind: 'ground', hexes: COVERS[2] };
  const { coming } = light;
  coming.write(next, frame(-10));
  const spread = ({ value: c }) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
  assert.ok(spread(coming.env.horC) > 0.03);
  const noir = airAhead(ctx, 'noir', next);
  noir(coming.env, frame(-10), 1);
  assert.ok(spread(coming.env.horC) < 1e-3 && spread(coming.env.zenC) < 1e-3, 'black and white is grey');
  for (const name of ['storm', 'neonrain', 'blacklight', 'snow', 'ash', 'sandstorm']) {
    coming.write(next, frame(-10));
    const was = JSON.stringify(written(coming.env));
    airAhead(ctx, name, next)?.(coming.env, frame(-10), 1);
    assert.ok(coming.env.horC.value.toArray().every(Number.isFinite), name);
    if (name === 'blacklight') assert.notEqual(JSON.stringify(written(coming.env)), was, name);
  }
  assert.equal(airAhead(ctx, 'fine-weather', next), null, 'one that writes no light');
});

await ok('the_colours_of_its_atmosphere_are_the_ones_the_visit_will_have', async () => {
  const MADE = { storm: 'createStorm', neonrain: 'createNeonRain', snow: 'createSnow', ash: 'createAsh', sandstorm: 'createSandstorm' };
  for (const [name, maker] of Object.entries(MADE)) {
    const { [maker]: create } = await import(`${WEB}layers/atmo/${name}.js`);
    for (const seed of [12.4, 31.7]) {
      // the scene that comes, in its own colours, under the atmosphere itself
      const there = page(COVERS[2], seed, 'ground');
      const asked = new Map();
      const { tones } = there.ctx.lib;
      there.ctx.lib.tones = (key, spec, material) => { const set = tones(key, spec, material); asked.set(key, set); return set; };
      there.ctx.lib.visit(seed);
      there.ctx.shading = there.light;
      Object.assign(there.ctx.atmo, { root: new T.Group(), wfx: false, warm: false });
      create().build(there.ctx, seed);
      if (name === 'ash') asked.set(`heat:${seed}`, there.ctx.lib.own('heat'));
      // and the sight of it out of the passage before
      const here = page(COVERS[0], 5, 'tunnel');
      const ahead = new Map();
      const { tonesFor, ownFor } = here.ctx.lib;
      here.ctx.lib.tonesFor = (hexes, key, spec) => { const set = tonesFor(hexes, key, spec); ahead.set(key, set); return set; };
      here.ctx.lib.ownFor = (hexes, thing, visit) => { const set = ownFor(hexes, thing, visit); ahead.set(`${thing}:${visit}`, set); return set; };
      assert.ok(airAhead(here.ctx, name, { seed, hexes: COVERS[2] }), name);
      assert.ok(ahead.size > 0 && [...ahead.keys()].every((key) => asked.has(key)), `${name}: ${[...ahead.keys()]} out of the passage, ${[...asked.keys()]} in the scene`);
      for (const [key, set] of ahead) {
        for (const role of ROLES) {
          const [a, b] = [set[role].toArray(), asked.get(key)[role].value.toArray()];
          assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 0.02), `${name}, ${key}: its ${role} is ${a.map((v) => v.toFixed(3))} out of the passage, ${b.map((v) => v.toFixed(3))} in the scene`);
        }
      }
    }
  }
});

const tube = { height: () => 0, flightX: (z) => Math.sin(z / 90) * 6, tube: { a: 34, b: 22, below: 0.1 }, axis: { axisX: 0, axisY: 30 } };
const room = { ...tube, height: () => 30 - 1.6 * 22, axis: undefined };
const flight = (k, more = {}) => ({ kind: 'approach', reverse: true, dur: 8, k, nextSeed: 12.4, nextKind: 'ground', switched: false, manner: null, ...more });

await ok('under_black_light_the_opening_wears_the_visits_two_inks_as_the_scene_will', async () => {
  const { ctx } = page(COVERS[0], 5, 'tunnel');
  ctx.terrain = tube;
  const outside = createOutside(ctx);
  const J = flight(0.3);
  const run = (ahead, more = {}, wfx = true) => {
    Object.assign(ctx.atmo, { ahead, wfx });
    outside.update({ ...frame(-300), coming: () => COVERS[2], ...more }, null);
    for (let i = 0; i < 90; i++) outside.update({ ...frame(-300), coming: () => COVERS[2], ...more }, J);
    return outside.U.black.value;
  };
  assert.equal(run('blacklight'), 1);
  const inks = createInks(T, J.nextSeed);
  inks.move(COVERS[2], 1, { palShift: 0 });
  for (const role of ROLES) assert.deepEqual(outside.U.inks[role].value.toArray(), inks.ink[role].toArray(), role);
  assert.equal(run('storm'), 0, 'no other air has them');
  assert.equal(run(null), 0);
  assert.equal(run('blacklight', {}, false), 0, 'without its pass the scene has only its lights');
  assert.equal(run('blacklight', { budget: { wfx: false } }), 0, 'nor where the pass is shed');
  outside.dispose();
});

await ok('it_opens_comes_nearer_and_stands_where_the_passage_runs', async () => {
  for (const [name, terrain] of [['the tunnel', tube], ['a drawn room', room]]) {
    const { ctx } = page(COVERS[0], 5, 'tunnel');
    ctx.terrain = terrain;
    const camera = new T.PerspectiveCamera(60, 1.6, 0.05, 400);
    camera.position.set(terrain.flightX(-300), 30, -300);
    camera.lookAt(terrain.flightX(-430), 30, -430);
    camera.updateMatrixWorld();
    const outside = createOutside(ctx);
    const at = (J) => { outside.update({ ...frame(-300), camera, coming: () => COVERS[2] }, J); return outside.object.visible; };
    assert.equal(at(null), false, name);
    assert.ok(!ctx.wayOut);
    assert.equal(at(flight(0.3, { reverse: false })), false, 'not on the way in');
    let far = Infinity;
    let open = 0;
    let large = 0;
    for (const k of [0.03, 0.1, 0.2, 0.35, 0.49]) {
      assert.equal(at(flight(k)), true);
      const { mid, open: hole } = outside.U;
      const away = -300 - mid.value.z;
      assert.ok(away < far && hole.value >= open, `${name}: ${away.toFixed(0)} units ahead at ${k}`);
      assert.ok(Math.abs(mid.value.x - terrain.flightX(mid.value.z)) < 1e-6 && Math.abs(mid.value.y - 30) < 1e-6, `${name}: in the passage's middle`);
      if (k > 0.05) assert.ok(ctx.wayOut.on && ctx.wayOut.r > large && Math.abs(ctx.wayOut.x - 0.5) < 0.2 && Math.abs(ctx.wayOut.y - 0.5) < 0.05, `${name}: seen ${ctx.wayOut.r.toFixed(2)} high`);
      [far, open, large] = [away, hole.value, ctx.wayOut.r];
    }
    assert.ok(leaveOf(0.2) === 1 && far < END_AT * 0.5, 'open and near before the change');
    ctx.terrain = { height: () => 0, flightX: () => 0, tube: null };
    assert.equal(at(flight(0.51, { switched: true })), false, 'after the change the scene itself is outside');
    assert.equal(ctx.wayOut, null);
    outside.dispose();
  }
});

await ok('its_edge_and_its_land_follow_the_flight_and_the_world_that_comes', async () => {
  const { ctx } = page(COVERS[0], 5, 'tunnel');
  ctx.terrain = tube;
  const outside = createOutside(ctx);
  const edges = new Set();
  const lands = new Set();
  const kinds = [...Object.keys(MODULES), ...Object.keys(PLACES)].filter((kind) => hostOfWorld(kind) !== 'tunnel');
  for (const [i, kind] of kinds.entries()) {
    const manner = mannerOf({ bass: 0.6 + (i % 4) * 0.1, high: 0.8 + (i % 3) * 0.1, width: 0.1 + (i % 5) * 0.05 }, []);
    outside.update({ ...frame(-300), coming: () => COVERS[1] }, flight(0.3, { nextKind: kind, manner }));
    const { torn, teeth, star, ground, none } = outside.U;
    edges.add([torn.value.toFixed(2), teeth.value, star.value.x].join());
    lands.add([...ground.value.toArray(), none.value].join());
    assert.ok(Object.hasOwn(GROUNDS, kind) || groundOf(kind) === GROUNDS.ground, kind);
    outside.update(frame(-300), null);
  }
  assert.ok(edges.size > 3, `${edges.size} edges`);
  assert.ok(lands.size > 8, `${lands.size} lands for ${kinds.length} worlds`);
  assert.equal(groundOf('space').none, 1, 'no land in space');
});

await ok('nothing_of_it_jumps_wherever_on_its_way_the_flight_begins', async () => {
  // what it is drawn with, one number after another
  const numbers = (U) => Object.entries(U).flatMap(([name, at]) => {
    if (at.value === undefined) return numbers(at).map(([key, v]) => [`${name}.${key}`, v]);
    return typeof at.value === 'number' ? [[name, at.value]] : at.value.toArray().map((v, i) => [`${name}.${i}`, v]);
  });
  const straight = { ...tube, flightX: () => 0 };
  // (the way the camera has come when a flight begins is any length: here every one of them passes a power of two or a round number)
  for (const from of [40, 1020, 2040, 4090, 8180, 9990, 12280, 65530, 99990]) {
    const { ctx } = page(COVERS[0], 5, 'tunnel');
    ctx.terrain = straight;
    const outside = createOutside(ctx);
    const manner = MANNERS.star;
    const step = 0.35;
    let was = null;
    for (let i = 0; i < 300; i++) {
      const cam = { x: 0, y: 4, z: -(from + i * step) };
      // (the light keeps still, so all that is left to move is the flight)
      outside.update({ ...frame(cam.z), cam, camera: null, coming: () => COVERS[2] }, flight(0.05 + i * 0.0014, { manner }));
      const now = new Map(numbers(outside.U));
      if (was) {
        assert.ok(Math.abs(now.get('flown') - was.get('flown') - step) < 1e-6, `begun at ${from}: ${(now.get('flown') - was.get('flown')).toFixed(2)} units flown in a frame of ${step}`);
        for (const [name, v] of now) assert.ok(Math.abs(v - was.get(name)) < 1.2, `begun at ${from}, frame ${i}: ${name} from ${was.get(name)} to ${v}`);
      }
      was = now;
    }
    assert.ok(was.get('flown') < 8192, 'a number the shader still has fine steps for');
    outside.update(frame(-from), null);
    outside.dispose();
  }
});

console.log(`${n} cases`);
