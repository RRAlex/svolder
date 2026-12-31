/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the snare's crystals stand (themes/voidgarden/proto/arc-build.js `WILD`), in plain node: one cluster after the other on uneven places of each side, no two alike, few of them, never in the flight's
// way, in water, in a hole or in a wall; what is chosen holds for the visit, also while the eye climbs; none touches the lens. Told from the instances as the layer lays them, in every place that has them.
//   node voidgarden-crystals-wild.mjs [name]      (`name`: only the cases whose name holds it)
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { createLayers } = await import(`${VG}layers.js`);
const { KIND } = await import(`${VG}proto/arc-pieces.js`);
const { BUILDS } = await import(`${VG}proto/arc-build.js`);
const { pairOf } = await import(`${VG}proto/forms.js`);
const { createTune } = await import(`${VG}proto/arc-tune.js`);
const { MEASURES, moodFor } = await import(`${VG}proto/mood.js`);
const { default: arches } = await import(`${VG}proto/arches.js`);
const { default: clouds } = await import(`${VG}proto/clouds.js`);
const { default: waves } = await import(`${VG}proto/waves.js`);
const { rock, sea, weights } = await import(`${VG}proto/clouds-plan.js`);
const { createRig } = await import(`${VG}motion.js`);
const { createDirector } = await import(`${VG}director.js`);
const { Features } = await import(`${VG}features.js`);
const { sharesAt } = await import(`${VG}proto/waves-forms.js`);
const { OPEN } = await import(`${VG}proto/sea-forms.js`);
const { SEA } = await import(`${VG}worlds/sky.js`);
const { RADIUS, SPONGE_TUBE } = await import(`${VG}worlds/tunnel-sponge.js`);
const { mulberry, hashStr } = await import(`${VG}rng.js`);
const T = await import(`${VG}vendor/three.webgpu.js`);
const S = await import(`${VG}vendor/three.tsl.js`);
const { BANDS } = await import(new URL('../../../bins/svolderd/web/core/viz-model.js', import.meta.url).href);

const { ok } = cases(process.argv[2]);
const VISITS = Array.from({ length: 400 }, (_, i) => Math.floor(mulberry(hashStr(`wild visit ${i}`))() * 10000) / 100);
const mood = (more) => moodFor({}, { ...Object.fromEntries(MEASURES.map((name) => [name, 0.5])), sure: 1, key: 1, ...more }, 1);
const CALM = mood({ dense: 0.05, loud: 0.2, bass: 0.3, bright: 0.2, tempo: 0.2 });
const BUSY = mood({ dense: 0.95, loud: 0.95, bass: 0.95, bright: 0.8, tempo: 0.8 });
const SONGS = [['calm', CALM], ['busy', BUSY]];

/** The places: the layers' world, and for a drawn one its name and what of it the layer reads. */
const PLACES = {
  underwater: { world: 'underwater', open: true },
  sky: { world: 'sky', open: true },
  space: { world: 'space', open: true },
  mirror: { world: 'mirror', open: true, reach: 60 }, // (the picture is folded there: only what is near is seen)
  data: { world: 'data', open: true },
  arches: { world: 'ground', place: 'arches', open: true, land: arches },
  clouds: { world: 'ground', place: 'clouds', open: true, land: clouds },
  waves: { world: 'ground', place: 'waves', open: true, land: waves },
  sea2: { world: 'underwater', place: 'sea2', room: OPEN },
  library: { world: 'tunnel', place: 'library', room: { a: 11, b: 6.2, below: 0.2, holdX: 5.5 } },
  'carved tunnel': { world: 'tunnel', room: SPONGE_TUBE, wall: { a: RADIUS, b: RADIUS } }, // (the flight keeps to its middle)
  tunnel: { world: 'tunnel', room: { a: 34, b: 22, below: 0.55, holdX: 17 } },
};

/** The state of a drawn land with the eye at `z`: the first of its forms, at rest. */
const stateAt = (z) => ({ x: 0, y: 9, z, t: 0, form: 0, far: 0.4 });
/** The layer in a place: `seeds` 24 visits whose crystals are the song's, `visit(seed, mood)` begins one, `draw(z, more)` a frame of it with the eye at `z`, which returns the crystals of the snare as they lie there. */
function stage(name) {
  const { world, place = null, land = null, room = null, wall = room, reach = room ? 56 : 99 } = PLACES[name];
  const layers = createLayers(bareGpu(T, S, 'webgpu', { caps: { neighbours: true, maxParticles: 160000 } }), { seed: 5, world });
  const { ctx } = layers;
  const layer = layers.list.find((l) => l.name === 'arc');
  const bands = { left: new Float32Array(BANDS).fill(0.5), right: new Float32Array(BANDS).fill(0.5) };
  const real = ctx.terrain;
  const way = (z) => 10 * Math.sin(z / 54) + 4 * Math.sin(z / 21);
  let score = null;
  let step = 0;
  let clock = 0;
  let P = null;
  const laid = [];
  const self = {
    name, ctx, layer, room: wall, reach, line: null, P: null,
    visit(seed, heard, turn = null) {
      ctx.world.place = place;
      if (room) ctx.terrain = { flightX: way, flightY: () => 0, height: () => 9 + (room.below - 1.6) * room.b, tube: room, axis: { axisX: 0, axisY: 9 + room.below * room.b } };
      if (land) {
        P = land.plan(seed, way, mulberry(hashStr(`proto:${seed}`)), pairOf(land, seed, heard, null).names, heard);
        P.line = way;
        ctx.terrain = { flightX: way, flightY: () => land.lift ?? 0, height: (x, z, detail) => land.height(P, stateAt(z), x, z, detail) };
        self.P = P;
      }
      if (!room && !land) ctx.terrain = real;
      self.line = ctx.terrain.flightX ?? ctx.terrain.riverX;
      score = { songs: 7, pos: 100, bps: 2, slip: 0, beat: 1, quiet: false, level: 1, heard, fell: { no: 0, on: false, beat: 0 }, kicks: [], snares: [{ age: 99, amp: 1, n: 4 }], hats: [], tune: createTune() };
      clock = 3;
      step = turn;
      layer.build(seed);
      // (whichever of its three forms is of crystal)
      if (step === null) {
        for (step = 0; step < 3; step++) {
          self.draw(-120, { dt: 1, frames: 8 }); // (the layer follows how high the flight is)
          const got = self.draw(-120);
          if (got.crystals.length && got.crystals.length === got.pieces && got.crystals.every((c) => c.narrow < 0.2)) break;
        }
      }
      return step < 3 ? self : null;
    },
    seeds: [],
    get step() { return step; },
    /** The same crystals in the form that has a tube from each to the next. */
    joined() { if (step % 2 === 0) step += 3; return self; },
    /** `since` the seconds since the last snare, `n` its number; the eye `side` metres beside the way and `high` over the flight's own height. */
    draw(z, { since = 9, n = 4, frames = 1, heard = null, dt = 0, side = 0, high = 9 } = {}) {
      if (heard) score.heard = heard;
      const cam = { x: self.line(z) + side, y: high + (ctx.terrain.flightY?.(z) ?? 0), z };
      self.cam = cam;
      ctx.camera.position.set(cam.x, cam.y, z);
      ctx.camera.rotation.set(0, 0, 0);
      ctx.camera.updateMatrixWorld();
      for (let f = 0; f < frames; f++) {
        ctx.score = score;
        score.snares = [{ age: since, amp: 1, n }];
        score.tune.step(bands, score, 1 / 60);
        const things = [{ voice: 'rows', step, came: 0, key: 1, front: false }];
        // (the plan is told what is there, so its own step cannot change it)
        const plan = ctx.arc.step;
        ctx.arc.step = () => {};
        laid.length = 0;
        ctx.arc.things.splice(0, 9, ...things);
        layer.update({ dt, u: { time: clock }, cam, live: { bands, raw: { loud: 0.6 } }, events: [], track: null, place: null, director: { world: 1 } });
        ctx.arc.step = plan;
      }
      const crystals = [];
      const pieces = laid.length;
      for (const [some, i] of laid) {
        const { array } = some.mesh.geometry.attributes.pA.data;
        const o = i * 32;
        if (array[o + 19] !== KIND.crystal) continue;
        const [x, y, zz, own, qx, qy, qz, qw, hx, hy, hz] = array.subarray(o, o + 11);
        const up = [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)];
        crystals.push({ x, y, z: zz, own, up, hx, hy, hz, tip: [x + up[0] * hy, y + up[1] * hy, zz + up[2] * hy], narrow: array[o + 16], glow: array[o + 23] + array[o + 25] + array[o + 26] });
      }
      const [places] = layer.tables();
      const tubes = Array.from({ length: layer.probe().threads }, (_, k) => Array.from({ length: 29 }, (__, i) => [...places.slice((k * 48 + i) * 4, (k * 48 + i) * 4 + 4)]));
      return { crystals, pieces, tris: layer.solid().pieces.reduce((a, some) => a + (some.count * some.mesh.geometry.index.count) / 3, 0), tubes };
    },
  };
  // (which piece of which table was laid after which)
  layer.build(5);
  for (const some of layer.solid().pieces) { const { put } = some; some.put = (p) => { laid.push([some, some.count]); return put(p); }; }
  for (const seed of VISITS) if (self.seeds.length < 24 && self.visit(seed, CALM) && self.visit(seed, BUSY)) self.seeds.push(seed);
  assert.equal(self.seeds.length, 24, `${name}: too few visits with crystals`);
  return self;
}

/** The ground a crystal grows out of, as the place itself draws it. */
function groundOf(st, x, z) {
  const t = st.ctx.terrain;
  if (st.name === 'clouds') { const W = weights(st.P, 0, {}); return Math.max(sea(st.P, W, stateAt(z), x, z), W.peaks > 0 ? rock(st.P, x - st.line(z), z) - 130 * (1 - W.peaks) : -90); }
  // (the back of a wave is told with what the flight keeps over it, the open sea and the ice as they are)
  if (st.name === 'waves') { const [, , swell, frozen] = sharesAt(st.P, stateAt(z), 0); return t.height(x, z, 4) - 0.6 * (1 - Math.min(swell + frozen, 1)); }
  if (st.name === 'space') return t.flightY(z);
  if (st.room) return t.axis.axisY - st.room.b * (st.ctx.world.place ? 0.92 : (st.room.a === RADIUS ? 1 : 0.94) * Math.sqrt(Math.max(1 - ((x - st.line(z)) / st.room.a) ** 2, 0.1)));
  if (st.name === 'sky') return t.floorAt(x, z) - SEA.puff; // (where no billow lies)
  if (st.name === 'arches') return t.height(x, z) - 1.2; // (its height is told with what the flight keeps over it)
  return t.floorAt ? t.floorAt(x, z) : t.height(x, z);
}

/** The clusters of a frame, as they are laid one after the other, the middle block of each first: `[{ x, z, off, side, high, blocks }]`; a splinter that lies about is no block. */
function clustersOf(st, crystals) {
  const list = [];
  for (const c of crystals) {
    if (c.hz < c.hx * 0.9) continue;
    // where it comes out of the ground (in space, where there is none: near its lower end)
    let k = -0.8;
    const at = () => [c.x + c.up[0] * c.hy * k, c.y + c.up[1] * c.hy * k, c.z + c.up[2] * c.hy * k];
    if (st.name !== 'space') for (k = -1; k < 1 && at()[1] < groundOf(st, at()[0], at()[2]); k += 0.02);
    const [x, , z] = at();
    // (one that leans over an edge comes out lower down, alone: the next is of the same cluster again)
    const g = list.slice(-3).findLast((v) => Math.hypot(x - v.x, z - v.z) < (st.room ? 1 : 2.2) + v.blocks[0].hx * 1.3);
    if (g) g.blocks.push(c); else list.push({ x, z, off: Math.abs(x - st.line(z)), side: x < st.line(z) ? -1 : 1, blocks: [c] });
  }
  for (const g of list) g.high = Math.max(...g.blocks.map((b) => b.hy)) * 2;
  return list.filter((g) => g.blocks.length > 1);
}

/** How much of a block is over the ground. */
function overGround(st, c) {
  if (st.name === 'space') return c.hy * 2;
  let k = -1;
  while (k < 1 && c.y + c.up[1] * c.hy * k < groundOf(st, c.x + c.up[0] * c.hy * k, c.z + c.up[2] * c.hy * k)) k += 0.04;
  return c.hy * (1 - k);
}

/** How far the eye is from the skin of a block: a rod with round ends. */
function skinOf(c, eye) {
  const rel = [eye.x - c.x, eye.y - c.y, eye.z - c.z];
  const k = Math.max(-c.hy, Math.min(c.hy, rel[0] * c.up[0] + rel[1] * c.up[1] + rel[2] * c.up[2]));
  return Math.hypot(...rel.map((v, i) => v - c.up[i] * k)) - c.hx;
}

/** The clusters of a long flight, each once, as they stand when they are 40 m ahead. */
function flown(st, metres = 460) {
  const all = new Map();
  for (let d = 0; d < metres; d += 12) {
    const z = -120 - d;
    for (const g of clustersOf(st, st.draw(z).crystals)) if (z - g.z > 12 && z - g.z < 46) { const key = `${g.side} ${Math.round(g.z)}`; if (!all.has(key) && ![...all.values()].some((o) => o.side === g.side && Math.abs(o.z - g.z) < 1.5)) all.set(key, g); }
  }
  return [...all.values()].sort((a, b) => b.z - a.z);
}
const stages = Object.fromEntries(Object.keys(PLACES).map((name) => [name, stage(name)]));
const each = (fn, many) => { for (const st of Object.values(stages)) for (const [song, heard] of SONGS) for (const seed of st.seeds.slice(0, many)) fn(st.visit(seed, heard), `${st.name}, ${song}, ${seed}`, heard, seed); };

ok('every place whose columns may be crystal is among these', () => {
  // (the cave's are its own: the song puts none there)
  const has = Object.keys(BUILDS).filter((name) => name !== 'cave' && BUILDS[name].rows.includes('cluster-crystal'));
  assert.deepEqual(has.filter((name) => !stages[name]), []);
});

ok('no two stand opposite each other, and each side has its own uneven places with real gaps', () => {
  each((st, what) => {
    const all = flown(st);
    const sides = [-1, 1].map((side) => all.filter((g) => g.side === side).map((g) => g.z));
    for (const a of sides[0]) for (const b of sides[1]) assert.ok(Math.abs(a - b) > 2.5, `${what}: a pair at ${a.toFixed(1)} and ${b.toFixed(1)}`);
    for (const list of sides) {
      assert.ok(list.length > 5, `${what}: ${list.length} on a side`);
      const gaps = list.slice(1).map((z, i) => list[i] - z);
      const [least, most] = [Math.min(...gaps), Math.max(...gaps)];
      assert.ok(most > least * 2, `${what}: every ${least.toFixed(1)} to ${most.toFixed(1)} m`);
    }
  }, 10);
});

ok('every cluster is its own: two to seven blocks, each with its own lean and length, from knee-high to a giant now and then', () => {
  for (const st of Object.values(stages)) {
    const counts = new Set();
    let [low, giant, all] = [0, 0, 0];
    for (const [song, heard] of SONGS) for (const seed of st.seeds.slice(0, 12)) {
      const list = flown(st.visit(seed, heard));
      const middle = list.map((g) => g.high).sort((a, b) => a - b)[Math.floor(list.length / 2)];
      for (const g of list) {
        const { blocks } = g;
        counts.add(g.blocks.length);
        assert.ok(g.blocks.length >= 2 && g.blocks.length <= 7, `${st.name}, ${song}: ${g.blocks.length} blocks`);
        assert.equal(new Set(blocks.map((b) => b.hy)).size, blocks.length, `${st.name}: two blocks of a length`);
        assert.equal(new Set(blocks.map((b) => `${b.up[0]} ${b.up[2]}`)).size, blocks.length, `${st.name}: two blocks of a lean`);
        all++;
        low += g.high < middle * 0.45;
        giant += g.high > middle * (st.room?.a < 9 ? 1.25 : st.room ? 1.45 : 1.7); // (a roof is over them)
      }
      const highs = list.map((g) => g.high);
      assert.ok(Math.max(...highs) > Math.min(...highs) * 4, `${st.name}, ${song}, ${seed}: ${Math.min(...highs).toFixed(1)} to ${Math.max(...highs).toFixed(1)} m`);
    }
    assert.ok(counts.size >= (st.name === 'space' || st.name === 'carved tunnel' ? 5 : 6), `${st.name}: ${[...counts].sort()} blocks`);
    assert.ok(low / all > 0.06 && giant / all > 0.03 && giant / all < 0.4, `${st.name}: ${low} low and ${giant} giants of ${all}`);
  }
});

ok('some stand near, some far back, and none in the flight\'s way, not even as the snare throws them', () => {
  for (const st of Object.values(stages)) {
    const offs = [];
    for (const [song, heard] of SONGS) for (const seed of st.seeds.slice(0, 12)) {
      st.visit(seed, heard);
      for (let d = 0; d < 300; d += 30) {
        for (const since of [0.05, 9]) for (const n of [4, 5]) for (const c of st.draw(-120 - d, { since, n }).crystals) {
          // (what of it is over the ground)
          const seen = [-0.6, -0.3, 0, 0.5, 1].map((k) => [c.x + c.up[0] * c.hy * k, c.y + c.up[1] * c.hy * k, c.z + c.up[2] * c.hy * k]).filter((p) => st.room || p[1] > groundOf(st, p[0], p[2]) - 0.2);
          const beside = Math.min(...seen.slice(st.room ? 2 : 0).map((p) => Math.abs(p[0] - st.line(p[2])))) - c.hx;
          const free = st.room ? Math.min(st.room.a * 0.3, 5) : 5;
          assert.ok(beside > free, `${st.name}, ${song}, ${seed}: ${beside.toFixed(1)} m beside the way`);
        }
      }
      offs.push(...flown(st, 200).map((g) => g.off));
    }
    offs.sort((a, b) => a - b);
    const at = (k) => offs[Math.floor(k * (offs.length - 1))];
    assert.ok(at(0.9) > at(0.1) * (st.room?.a < 9 ? 1.1 : st.room?.a < 17 ? 1.25 : 1.7), `${st.name}: from ${at(0.1).toFixed(1)} to ${at(0.9).toFixed(1)} m`);
  }
});

ok('in the open they stand on dry level ground where there is any, and in a room inside its walls and under its roof', () => {
  const { arches: land } = stages;
  let [wet, all] = [0, 0];
  for (const [, heard] of SONGS) for (const seed of land.seeds) for (const g of flown(land.visit(seed, heard), 300)) {
    all++;
    const dry = [13, 16, 19, 22, 25].some((d) => land.ctx.terrain.height(land.line(g.z) + g.side * d, g.z) > 1.3);
    if (dry && groundOf(land, g.x, g.z) <= 0.01) wet++;
  }
  assert.ok(all > 100 && wet / all < 0.03, `${wet} of ${all} in the water beside dry ground`);
  let [bare, feet] = [0, 0];
  for (const st of Object.values(stages).filter((x) => !x.room && x.name !== 'space')) {
    const { name } = st;
    for (const [, heard] of SONGS) for (const seed of st.seeds.slice(0, 8)) {
      st.visit(seed, heard);
      for (const g of clustersOf(st, st.draw(-200).crystals)) {
        if (-200 - g.z > 90) continue;
        for (const b of g.blocks) {
          // its lower end is under the ground, all round
          const end = [b.x - b.up[0] * b.hy, b.y - b.up[1] * b.hy, b.z - b.up[2] * b.hy];
          const over = end[1] + b.hx * Math.hypot(b.up[0], b.up[2]) - groundOf(st, end[0], end[2]);
          assert.ok(over < 1.5, `${name}, ${seed}: a foot ${over.toFixed(1)} m over the ground`);
          bare += over > 0.1;
          feet++;
        }
      }
    }
    assert.ok(feet > 100 && bare / feet < 0.02, `${name}: ${bare} of ${feet} feet are seen`);
    [bare, feet] = [0, 0];
  }
  for (const st of Object.values(stages).filter((x) => x.room)) {
    const { a, b } = st.room;
    for (const [, heard] of SONGS) for (const seed of st.seeds) {
      st.visit(seed, heard);
      for (const since of [0.05, 9]) for (const n of [4, 5]) for (const c of st.draw(-300, { since, n }).crystals) {
        const [x, y] = [Math.abs(c.tip[0] - st.line(c.tip[2])) / a, (c.tip[1] - st.ctx.terrain.axis.axisY) / b];
        if (st.ctx.world.place) assert.ok(x < 1 && y < 1.02, `${st.name}, ${seed}: a tip at ${x.toFixed(2)} ${y.toFixed(2)}`);
        else assert.ok(y < 0 || x * x + y * y < 1.04, `${st.name}, ${seed}: a tip at ${x.toFixed(2)} ${y.toFixed(2)}`);
      }
    }
  }
});

ok('about a third as many: five to seven in view, more where the drums are busy', () => {
  for (const st of Object.values(stages)) {
    const { reach } = st;
    const means = SONGS.map(([song, heard]) => {
      let [sum, times, inside] = [0, 0, 0];
      for (const seed of st.seeds) {
        st.visit(seed, heard);
        for (let d = 0; d < 300; d += 23) {
          const z = -120 - d;
          const got = clustersOf(st, st.draw(z).crystals).filter((g) => z - g.z > 9 && z - g.z < reach).length;
          assert.ok(got >= 3 && got <= 8, `${st.name}, ${song}, ${seed}: ${got} in view`);
          sum += got;
          inside += got >= 5 && got <= 7;
          times++;
        }
      }
      assert.ok(sum / times >= 4.4 && sum / times <= 7.2, `${st.name}, ${song}: ${(sum / times).toFixed(1)} in view`);
      assert.ok(inside / times > 0.6, `${st.name}, ${song}: five to seven only ${((inside / times) * 100).toFixed(0)} % of the time`);
      return sum / times;
    });
    assert.ok(means[1] > means[0] + 0.7, `${st.name}: ${means.map((v) => v.toFixed(1))}`);
  }
});

ok('no more is laid than the even pairs took: 74 pieces in the open and 62 in a room, 27 000 triangles, 9 tubes', () => {
  for (const st of Object.values(stages)) {
    for (const [song, heard] of SONGS) for (const seed of st.seeds) {
      st.visit(seed, heard);
      for (let d = 0; d < 300; d += 17) {
        const got = st.draw(-120 - d);
        assert.ok(got.pieces <= (st.room ? 62 : 74) && got.tris <= 27000 && got.tubes.length <= 9, `${st.name}, ${song}, ${seed}: ${got.pieces} pieces, ${got.tris} triangles, ${got.tubes.length} tubes`);
      }
    }
  }
});

ok('the snare throws the blocks apart, and the light passes from one to the next', () => {
  for (const st of Object.values(stages)) {
    st.visit(st.seeds[1], BUSY);
    const z = -200;
    const rest = st.draw(z, { since: 9 }).crystals;
    for (const n of [4, 5]) {
      // (the far ones a little later, so over the first third of a second)
      const blown = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3].map((since) => st.draw(z, { since, n }).crystals);
      const thrown = rest.map((r, i) => Math.max(...blown.map((some) => Math.hypot(...some[i].tip.map((v, k) => v - r.tip[k])))));
      const moved = thrown.filter((v, i) => v > rest[i].hy * 0.1).length;
      assert.ok(blown.every((some) => some.length === rest.length) && moved > rest.length * 0.25, `${st.name}: ${moved} of ${rest.length} move`);
    }
    // (both sides: the hit's own lights up more than the other, and it reaches the far ones later)
    const list = [4, 5].map((n) => clustersOf(st, st.draw(z, { since: 0.35, n }).crystals));
    const glowOf = (gs, side) => { const mine = gs.filter((g) => g.side === side); return mine.reduce((a, g) => a + Math.max(...g.blocks.map((b) => b.glow)), 0) / mine.length; };
    assert.ok(glowOf(list[1], 1) > glowOf(list[0], 1) * 1.5 && glowOf(list[0], -1) > glowOf(list[1], -1) * 1.5, `${st.name}: the light does not go from side to side`);
    const [first, last] = [clustersOf(st, st.draw(z, { since: 0.12, n: 5 }).crystals), clustersOf(st, st.draw(z, { since: 0.6, n: 5 }).crystals)].map((gs) => gs.filter((g) => g.side === 1).sort((a, b) => b.z - a.z).map((g) => g.blocks[0].glow));
    assert.ok(first[0] > first[first.length - 1] * 1.5 && last[last.length - 1] > last[0], `${st.name}: near ${first[0].toFixed(2)} then ${last[0].toFixed(2)}, far ${first.at(-1).toFixed(2)} then ${last.at(-1).toFixed(2)}`);
  }
});

ok('in their second form a tube of gas goes from tip to tip down the way, over the flight and under a roof', () => {
  for (const st of Object.values(stages)) {
    let seen = 0;
    for (const [song, heard] of SONGS) for (const seed of st.seeds) {
      const what = `${st.name}, ${song}, ${seed}`;
      const z = -260;
      const got = st.visit(seed, heard).joined().draw(z);
      const tips = got.crystals.map((c) => c.tip);
      const eye = (at) => 9 + (st.ctx.terrain.flightY?.(at) ?? 0);
      seen += got.tubes.length;
      for (const line of got.tubes) {
        for (const end of [line[0], line[28]]) if (end[2] < z - 8) assert.ok(tips.some((t) => Math.hypot(...t.map((v, i) => v - end[i])) < 1.2), `${what}: a tube ends at ${end.map((v) => v.toFixed(1))}`);
        for (const [x, y, zz] of line) {
          if (st.room) assert.ok(y < st.ctx.terrain.axis.axisY + st.room.b, `${what}: through the roof`);
          if (Math.abs(x - st.line(zz)) < (st.room ? 1.5 : 2.5)) assert.ok(y - eye(zz) > (st.room ? st.room.b * 0.25 : 3) || (st.name === 'space' && y - eye(zz) < -5), `${what}: ${(y - eye(zz)).toFixed(1)} m over the flight`);
        }
      }
    }
    assert.ok(seen > 100, `${st.name}: ${seen} tubes`);
  }
});

/** The tube of a frame that ends where `line` ends, or none. */
const sameTube = (tubes, line) => tubes.find((l) => Math.abs(l[28][2] - line[28][2]) < 0.2 && Math.abs(l[28][0] - line[28][0]) < 0.5);

ok('a tube stays as it is while the eye climbs from 3 m to 30 and sinks again', () => {
  for (const st of Object.values(stages)) for (const [song, heard] of SONGS) for (const seed of st.seeds.slice(0, 6)) {
    st.visit(seed, heard).joined();
    let had = [];
    let n = 0;
    for (let f = 0; f < 14 * 30; f++) {
      const s = f / 30;
      const { tubes } = st.draw(-150 - s * 14, { dt: 1 / 30, high: 3 + 27 * (0.5 - 0.5 * Math.cos((Math.PI * s) / 7)) });
      for (const line of tubes) {
        for (const p of line) if (Math.hypot(p[0] - st.cam.x, p[1] - st.cam.y, p[2] - st.cam.z) < 3) assert.ok(p[3] < 0.01, `${st.name}, ${song}, ${seed}: a tube ${(p[3] * 2).toFixed(2)} m wide at the lens`);
        const old = sameTube(had, line);
        if (!old) continue;
        n++;
        const most = Math.max(...line.map((p, i) => Math.hypot(p[0] - old[i][0], p[1] - old[i][1], p[2] - old[i][2])));
        assert.ok(most < 0.05, `${st.name}, ${song}, ${seed}: a tube moved ${most.toFixed(1)} m in a frame, ${s.toFixed(1)} s on`);
      }
      had = tubes;
    }
    assert.ok(n > 300, `${st.name}: ${n} tubes followed`);
  }
});

ok('a tube comes thin and grows, and is gone behind the eye', () => {
  for (const st of Object.values(stages)) for (const seed of st.seeds.slice(0, 6)) {
    st.visit(seed, BUSY).joined();
    let had = null;
    const full = st.room ? 0.2 : 0.38;
    for (let d = 0; d < 120; d += 0.5) {
      const z = -200 - d;
      const { tubes } = st.draw(z);
      for (const line of tubes) {
        const old = had && sameTube(had, line);
        const wide = Math.max(...line.map((p) => p[3]));
        if (old) assert.ok(wide - Math.max(...old.map((p) => p[3])) < full * 0.2, `${st.name}, ${seed}: a tube widens by ${(wide - Math.max(...old.map((p) => p[3]))).toFixed(2)} m in a frame`);
        else if (had) assert.ok(wide < full * 0.1, `${st.name}, ${seed}: a tube comes ${(z - line[28][2]).toFixed(0)} m ahead, ${wide.toFixed(2)} m wide`);
      }
      for (const line of had ?? []) if (!sameTube(tubes, line)) assert.ok(Math.min(...line.map((p) => p[2])) > z - 12, `${st.name}, ${seed}: a tube went ${(z - line[28][2]).toFixed(0)} m ahead`);
      had = tubes;
    }
  }
});

ok('no block touches the lens of a shot that flies beside the way: it goes back into the ground before, and is not cut off', () => {
  for (const st of Object.values(stages)) {
    const sides = st.room ? [0.25, 0.4, 0.55].map((k) => k * st.room.a) : [7, 9, 11, 13, 16];
    for (const seed of st.seeds.slice(0, 2)) for (const [i, side] of sides.flatMap((v) => [v, -v]).entries()) {
      const high = (st.room ? [0, 9] : [2.5, 5, 7])[i % (st.room ? 2 : 3)];
      st.visit(seed, BUSY);
      let had = new Map();
      for (let f = 0; f < 200; f++) {
        const z = -200 - f * 0.5;
        // (the snare falls every half second)
        const now = new Map(st.draw(z, { side, high, since: (f % 30) / 60, n: 4 + Math.floor(f / 30) }).crystals.map((c) => [c.own.toFixed(6), c]));
        const what = `${st.name}, ${seed}, ${side.toFixed(0)} m beside, ${high} m high`;
        for (const c of now.values()) assert.ok(skinOf(c, st.cam) > 1, `${what}: a block ${skinOf(c, st.cam).toFixed(1)} m from the eye`);
        for (const [k, o] of had) if (!now.has(k) && z - o.z > 3) assert.ok(overGround(st, o) < 2 && o.hx < 0.6, `${what}: ${overGround(st, o).toFixed(1)} m of a block are cut off ${(z - o.z).toFixed(0)} m ahead`);
        // (what is there from one frame to the next goes at the speed of a snare's throw at the most)
        for (const [k, c] of now) { const o = had.get(k); if (o && z - c.z > 3 && z - c.z < 40 && c.hy !== o.hy) assert.ok(Math.abs(c.hy - o.hy) < 0.6 + c.hy * 0.3, `${what}: a block jumps from ${(o.hy * 2).toFixed(1)} to ${(c.hy * 2).toFixed(1)} m ${(z - c.z).toFixed(0)} m ahead`); }
        had = now;
      }
    }
  }
});

ok('on the page\'s own flights, up, round and beside the way, no tube jumps and no block touches the lens', () => {
  for (const st of Object.values(stages)) {
    const [seed] = st.seeds;
    for (const shot of ['crane', 'spiral', 'track', 'orbit']) {
      st.visit(seed, BUSY).joined();
      const what = `${st.name}, ${shot}`;
      const rig = createRig({ seed, force: { shot, cut: false, fly: 'now' } });
      const { state } = createDirector();
      const { values } = new Features();
      let had = [];
      for (let f = 0; f < 600; f++) {
        rig.step(1 / 30, { motion: 'full', features: values, cues: {}, director: state, events: [], aspect: 1.78, terrain: st.ctx.terrain });
        const { x, y, z } = rig.cam;
        // (the snare falls every half second)
        const { tubes, crystals } = st.draw(z, { side: x - st.line(z), high: y - (st.ctx.terrain.flightY?.(z) ?? 0), dt: 1 / 30, since: (f % 15) / 30, n: 4 + Math.floor(f / 15) });
        if (f > 45) {
          for (const c of crystals) assert.ok(skinOf(c, st.cam) > 1, `${what}: a block ${skinOf(c, st.cam).toFixed(1)} m from the eye`);
          for (const line of tubes) {
            const old = sameTube(had, line);
            const most = old ? Math.max(...line.map((p, i) => Math.hypot(p[0] - old[i][0], p[1] - old[i][1], p[2] - old[i][2]))) : 0;
            assert.ok(most < 1.8, `${what}: a tube moved ${most.toFixed(1)} m in a frame, ${(f / 30).toFixed(1)} s on`); // (what a snare throws it: 1.2 m)
          }
        }
        had = tubes;
      }
    }
  }
});

ok('a cluster whose ground was not known when it was first drawn stands right as soon as it is', () => {
  for (const name of ['underwater', 'arches', 'clouds', 'library']) for (const bad of [NaN, undefined, Infinity]) {
    const st = stages[name];
    const [seed] = st.seeds;
    const right = st.visit(seed, BUSY).joined().draw(-150);
    const { step } = st;
    st.visit(seed, BUSY, step);
    const good = st.ctx.terrain;
    st.ctx.terrain = Object.create(good, { height: { value: () => bad }, floorAt: { value: good.floorAt ? () => bad : null } });
    const none = st.draw(-150);
    assert.ok([...none.crystals.flatMap((c) => [c.x, c.y, c.z, c.hy]), ...none.tubes.flat(2)].every(Number.isFinite), `${name}, ${bad}: a place that is no number is drawn`);
    st.ctx.terrain = good;
    assert.deepEqual(st.draw(-150), right, `${name}, ${bad}`);
  }
});

ok('what is chosen holds for the visit: nothing moves, comes or goes in the open, whatever the song does', () => {
  each((st, what, heard) => {
    const { reach } = st;
    let had = null;
    for (let d = 0; d < 90; d += 1.5) {
      const z = -200 - d;
      const now = st.draw(z, { heard: d > 30 ? (heard === CALM ? BUSY : CALM) : null }).crystals;
      if (had) {
        const key = (c) => c.own.toFixed(6);
        const old = new Map(had.map((c) => [key(c), c]));
        const is = new Map(now.map((c) => [key(c), c]));
        for (const [k, c] of is) {
          const o = old.get(k);
          const away = z - c.z;
          if (o) { if (away < reach - 12) assert.ok(Math.hypot(c.x - o.x, c.z - o.z) < 0.02 && Math.abs(c.hy - o.hy) < 0.02, `${what}: one ${away.toFixed(0)} m ahead moved by ${Math.hypot(c.x - o.x, c.z - o.z).toFixed(2)}`); } else assert.ok(away > reach - 12, `${what}: one came ${away.toFixed(0)} m ahead`);
        }
        for (const [k, c] of old) if (!is.has(k)) assert.ok(z - c.z < 1, `${what}: one went ${(z - c.z).toFixed(0)} m ahead`);
      }
      had = now;
    }
  }, 5);
});

ok('the same seed and song give the same picture, and a frame made at once the one the flight comes to', () => {
  each((st, what, heard, seed) => {
    const { step } = st;
    for (let d = 0; d < 130; d += 10) st.draw(-120 - d);
    const live = st.draw(-250).crystals;
    st.visit(seed, heard, step);
    const still = st.draw(-250).crystals;
    assert.deepEqual(still, live, what);
    assert.ok(live.length > 6);
  }, 6);
  const st = stages.space;
  const [a, b] = st.seeds.slice(0, 2).map((seed) => st.visit(seed, BUSY).draw(-250).crystals.map((c) => c.x.toFixed(2)).join());
  assert.notEqual(a, b);
});
