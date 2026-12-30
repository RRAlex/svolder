/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How often Void Garden shows crystals, in plain node: a visit holds them about one time in three and from one source only (themes/voidgarden/crystals.js), fewer stand
// at once, and a visit without them keeps its things. The beacons and the song's additions are read from the layers themselves, on a stand-in for the graphics card.
//   node voidgarden-crystals.mjs [name]      (`name`: only the cases whose name holds it)
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { createLayers } = await import(`${VG}layers.js`);
const { KIND } = await import(`${VG}proto/arc-pieces.js`);
const { NAMES } = await import(`${VG}proto/arc-plan.js`);
const { createTune } = await import(`${VG}proto/arc-tune.js`);
const { MEASURES, moodFor } = await import(`${VG}proto/mood.js`);
const { CRYSTAL, SHAPE_LISTS, placeBeacons, cellsAt, worldKinds } = await import(`${VG}layers/beacons.js`);
const { surfaceAt, surfaceNames } = await import(`${VG}worlds/fill.js`);
await import(`${VG}worlds/fill/tunnel.js`);
const { createTerrain } = await import(`${VG}layers/land.js`);
const { mulberry, hashStr } = await import(`${VG}rng.js`);
const T = await import(`${VG}vendor/three.webgpu.js`);
const S = await import(`${VG}vendor/three.tsl.js`);
const { BANDS } = await import(new URL('../../../bins/svolderd/web/core/viz-model.js', import.meta.url).href);

const { ok } = cases(process.argv[2]);
const VISITS = 300;
const PLACED = ['space', 'sky', 'underwater', 'tunnel', 'grid', 'mirror', 'data', 'ground'];
const CRYSTAL_SHAPES = [0, 5];

const draws = (text) => mulberry(hashStr(text));
const visitOf = (world, i) => { const r = draws(`visit:${world}:${i}`); return { seed: Math.floor(r() * 10000) / 100, index: 1 + (i % 8), r }; };
const moodOf = (r) => moodFor({}, { ...Object.fromEntries(MEASURES.map((name) => [name, r()])), sure: 1, key: 1 }, 1);

/** The layers of `world`, and `arc(visit, on)`: what the song puts there in that visit with `on` on top. */
function stage(world) {
  const gpu = bareGpu(T, S, 'webgpu', { caps: { neighbours: true, maxParticles: 160000 } });
  const layers = createLayers(gpu, { seed: 5, world });
  const { ctx } = layers;
  const layer = layers.list.find((l) => l.name === 'arc');
  const bands = { left: new Float32Array(BANDS).fill(0.5), right: new Float32Array(BANDS).fill(0.5) };
  const hit = (age) => ({ age, amp: 1, n: 4 });
  return {
    ctx,
    list: layers.list,
    arc({ seed, index, r }, on) {
      const score = { songs: 7, pos: 100.2, bps: 2, slip: 0, beat: 1, quiet: false, level: 1, heard: moodOf(r), fell: { no: 0, on: false, beat: 0 }, kicks: [hit(0.1)], snares: [hit(0.1)], hats: [hit(0.05)], tune: createTune() };
      ctx.camera.position.set(0, 9, -120);
      ctx.camera.updateMatrixWorld();
      layer.build(seed);
      for (let f = 0; f < 40; f++) {
        score.pos += 1 / 30;
        ctx.score = score;
        score.tune.step(bands, score, 1 / 60); // (as the score does)
        if (ctx.arc && f === 1) ctx.arc.things.splice(0, 9, ...on.map(([voice, step]) => ({ voice, step, came: 0, key: 1, front: true })));
        layer.update({ dt: 1 / 60, u: { time: 3 + f / 60 }, cam: { x: 0, y: 9, z: -120 }, live: { bands, raw: { loud: 0.6 } }, events: [], track: null, place: null, director: { world: index } });
      }
      const { pieces, great } = layer.solid();
      const all = [];
      for (const some of [...pieces, great]) for (let b = 0; b < some.count; b++) all.push(some.at(b));
      return all;
    },
  };
}

/** Some of the song's additions, in some of their forms. */
const someOf = (r) => NAMES.map((v) => [r(), v]).sort().slice(0, Math.floor(r() * (NAMES.length + 1))).map(([, v]) => [v, Math.floor(r() * 3)]);
/** Whether a member of the beacons shows a crystal in some phrase. */
const crystalOf = (m) => (m.kind === 0 ? !m.stone : (m.kind === 3 || m.kind === 5) && SHAPE_LISTS[m.kind].some((s) => CRYSTAL_SHAPES.includes(s)));

/** The sources of crystal a visit of `world` draws. */
function sourcesOf(world, at, look, beacons) {
  const found = new Set();
  const { seed, index, r } = at;
  if (beacons) {
    const terrain = world === 'ground' ? createTerrain(seed) : undefined;
    if (terrain) look.ctx.terrain = terrain; // (the land of this visit, for the layers that read it)
    for (let k = 0; k < 6; k++) {
      const members = beacons(seed, index, -120 - k * 90);
      if (members.some(crystalOf)) found.add('beacons');
    }
    if (terrain) for (let k = 0; k < 6; k++) { const b = terrain.blendAt(-180 - k * 90); if ([b.A, b.B].some((e) => e.flora === 5 || e.landName === 'crystal')) found.add('land'); }
  }
  if (world === 'tunnel') {
    const geode = surfaceNames('tunnel').indexOf('geode');
    for (let z = 0; z < 600; z += 10) { const s = surfaceAt(seed, 'tunnel', -z, 0); if (s.a === geode || s.b === geode) found.add('walls'); }
  }
  if (look.arc(at, someOf(r)).some((p) => p.kind === KIND.crystal)) found.add('arc');
  return found;
}

ok('about one visit in three holds crystals at the most, and from one source only', () => {
  for (const world of PLACED) {
    const look = stage(world);
    const layers = look.ctx;
    // (the beacons of a world that draws them, placed by the layer itself)
    const layer = !layers.world.off.includes('beacons') && look.list.find((l) => l.name === 'beacons');
    const beacons = layer ? (seed, index, z) => {
      layer.update({ seed, dt: 0, u: { time: 3 }, cam: { x: 0, y: 9, z, lookX: 0, lookY: 9, lookZ: z - 10, fov: 55 }, director: { world: index }, events: [], camera: layers.camera });
      return layers.beacons.members;
    } : null;
    let any = 0;
    let two = 0;
    for (let i = 0; i < VISITS; i++) {
      const found = sourcesOf(world, visitOf(world, i), look, beacons);
      any += found.size > 0;
      two += found.size > 1;
    }
    assert.ok(any / VISITS <= 0.37, `${world}: crystals in ${any} visits of ${VISITS}`);
    assert.equal(two, 0, `${world}: two sources in ${two} visits of ${VISITS}`);
    assert.ok(any > 0, `${world}: no crystals at all`);
  }
});

ok('fewer crystals stand at once, each larger', () => {
  assert.ok(CRYSTAL.cluster[1] <= 3 && CRYSTAL.shards[1] <= 4, `${CRYSTAL.cluster} in a cluster, ${CRYSTAL.shards} shards`);
  for (const [world, most, laid] of [['space', 17, 75], ['tunnel', 15, 65]]) {
    const look = stage(world);
    for (let i = 0; i < 40; i++) {
      const got = look.arc(visitOf(world, i), [['sparks', 0]]);
      assert.ok(got.length > 8 && got.length <= most, `${world}: ${got.length} splinters`);
      assert.ok(Math.max(...got.map((p) => p.hy)) > (world === 'space' ? 1 : 0.35), `${world}: small splinters`);
    }
    let many = 0;
    for (let i = 0; i < 120; i++) many = Math.max(many, look.arc(visitOf(world, i), [[i % 2 ? 'bows' : 'rows', i % 3]]).filter((p) => p.kind === KIND.crystal).length);
    assert.ok(many > 0 && many <= laid, `${world}: ${many} crystals laid in the arches and columns`);
  }
});

ok('a visit without crystals keeps its things: stone pillars, chips of stone or metal', () => {
  const all = [];
  for (let seed = 1; seed < 60; seed++) all.push(...placeBeacons({ seed, cells: cellsAt(-200), kinds: [0], stone: true }));
  const full = [];
  for (let seed = 1; seed < 60; seed++) full.push(...placeBeacons({ seed, cells: cellsAt(-200), kinds: [0] }));
  assert.ok(all.length > full.length * 0.6 && all.every((m) => m.stone && m.shape >= 12), `${all.length} stone members of ${full.length}`);
  assert.ok(full.every((m) => !m.stone && m.shape < 12));
  // (on the crystal land and among the crystal groves the pillars are stone too)
  const grows = { height: () => 0, riverX: () => 0, blendAt: () => ({ A: { flora: 5 }, B: { flora: 0 } }) };
  assert.ok(placeBeacons({ seed: 3, cells: cellsAt(-200), kinds: [0], terrain: grows }).every((m) => m.stone));
  assert.ok(worldKinds(5, 0).includes(0));
  const look = stage('space');
  const kinds = new Set();
  for (let i = 0; i < 40; i++) {
    const got = look.arc(visitOf('space', i), [['sparks', 0]]);
    assert.ok(got.length > 8, `${got.length} splinters`);
    for (const p of got) kinds.add(p.kind);
  }
  assert.deepEqual([...kinds].sort(), [KIND.stone, KIND.crystal, KIND.metal].sort());
});

