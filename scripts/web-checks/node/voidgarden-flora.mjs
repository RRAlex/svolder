// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for Void Garden's flora and water kinds (themes/voidgarden/layers/flora-kinds.js,
// water-kinds.js, with the shapes in flora.js, the pick in river.js and the words in debug.js): the
// tables have the new kinds under unique words, every new tree kind has a turned or ribbon shape that
// is finite and inside its box, a forced row (`flora:<kind>`) plants only its own kinds on the
// mirror, the density still thins evenly with the budget, a forced water word picks its row, and the
// water's pick is the one the conductor names. Run: node voidgarden-flora.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hashStr, mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import {
  CLASSIC, FLORA, FLORA_WORDS, KELP, KINDS, LAND_ROWS, floraRowOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/flora-kinds.js';
import {
  WATER, WATER_WORDS, waterIndexOf, waterRowOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/water-kinds.js';
import {
  LATHE, SINK, floraLayer, lathe, ribbons, treesAround,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/flora.js';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { kindsOf } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

const AHEAD = { x: 0, z: -1 };
const camAt = (t, z) => ({ x: t.riverX(z), z });

ok('the flora table has 14 rows under unique words, the new kinds each in a row', () => {
  assert.equal(FLORA.length, 14);
  assert.equal(new Set(FLORA_WORDS).size, 14);
  assert.deepEqual(KINDS, { mushroom: 8, kelp: 9, cable: 10, lightpost: 11, cactus: 12 });
  for (const kind of Object.values(KINDS)) {
    assert.ok(FLORA.some((r) => r.f[1] === kind), `kind ${kind} leads a row`);
  }
  for (const r of FLORA) {
    assert.ok(r.f[0] > 0 && r.f[0] <= 1 && r.f[3] > 0.5 && r.f[3] < 1.6, JSON.stringify(r));
    assert.ok(Number.isInteger(r.f[1]) && Number.isInteger(r.f[2]));
  }
  assert.ok(Object.isFrozen(FLORA) && Object.isFrozen(FLORA_WORDS));
});

ok('kelp is named for the underwater world', () => {
  assert.equal(KELP.kind, 9);
  assert.equal(KELP.word, 'kelp');
  assert.equal(FLORA[KELP.row].f[1], 9);
  assert.equal(floraRowOf('kelp'), KELP.row);
  assert.equal(floraRowOf('nonsense'), -1);
});

ok('the water table has 8 rows under unique words and kinds, the old four first', () => {
  assert.equal(WATER.length, 8);
  assert.equal(new Set(WATER_WORDS).size, 8);
  for (const w of ['ice', 'oil', 'lava', 'data']) assert.ok(WATER_WORDS.includes(w), w);
  assert.deepEqual(WATER.slice(0, 4).map((w) => w.k), [0, 0, 0, 0]);
  assert.deepEqual(WATER.slice(4).map((w) => w.k).sort(), [1, 2, 3, 4]);
  for (const w of WATER) assert.equal(w.w.length, 4);
  assert.equal(waterRowOf('lava'), WATER_WORDS.indexOf('lava'));
  assert.equal(waterRowOf('nope'), -1);
});

ok('the water pick is the conductor\'s name for the seed', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const i = waterIndexOf(seed);
    assert.equal(kindsOf(seed).water, WATER[i].name);
    seen.add(i);
  }
  assert.equal(seen.size, 8, 'every row comes up over 200 seeds');
});

ok('the new lathe shapes are 8 rings of 6, finite, inside their box, the foot on the ground', () => {
  for (const kind of [8, 11, 12]) {
    const { position, bark } = lathe(kind);
    assert.equal(position.length, LATHE.rings * LATHE.around * 3);
    assert.equal(bark.length, LATHE.rings * LATHE.around);
    let top = 0;
    for (let i = 0; i < position.length; i += 3) {
      const [x, y, z] = [position[i], position[i + 1], position[i + 2]];
      assert.ok([x, y, z].every(Number.isFinite));
      assert.ok(Math.hypot(x, z) <= 1.05 && y >= -1e-9 && y <= 1.0001, `kind ${kind}: ${x} ${y} ${z}`);
      top = Math.max(top, y);
    }
    assert.ok(top > 0.95, `kind ${kind} stands to 1`);
    if (kind !== 12) assert.ok(bark.some((b) => b === 1) && bark.some((b) => b === 0), `kind ${kind} has two parts`);
  }
  // the lamp is a thin pole under a wider head; the mushroom a thin stem under a wide cap
  const lamp = lathe(11).position;
  const radius = (ring) => Math.hypot(lamp[ring * 18], lamp[ring * 18 + 2]);
  assert.ok(radius(3) < 0.1 && radius(5) > 2 * radius(3), 'pole then head');
  const cap = lathe(8).position;
  const capR = (ring) => Math.hypot(cap[ring * 18], cap[ring * 18 + 2]);
  assert.ok(capR(2) < 0.2 && capR(4) > 0.6, 'stem then cap');
});

ok('the new ribbon shapes are finite triangles over their own vertices, strands inside a box', () => {
  for (const kind of [9, 10, 12]) {
    const { position, index, bark } = ribbons(kind);
    assert.ok(position.length > 60 && index.length > 30, `kind ${kind}: ${position.length} ${index.length}`);
    assert.equal(bark.length * 3, position.length);
    assert.ok(index.length % 3 === 0 && index.every((i) => i >= 0 && i < position.length / 3));
    for (let i = 0; i < position.length; i += 3) {
      assert.ok(position.slice(i, i + 3).every(Number.isFinite));
      assert.ok(Math.hypot(position[i], position[i + 2]) <= 1.3 && position[i + 1] >= -0.1
        && position[i + 1] <= 1.3, `kind ${kind}: ${position.slice(i, i + 3)}`);
    }
  }
  // kelp strands rise (the top is high), cables arch over (the top is mid height and wide)
  const high = (k) => Math.max(...ribbons(k).position.filter((_, i) => i % 3 === 1));
  assert.ok(high(9) > 0.85, 'kelp tall');
  assert.ok(high(10) > 0.4 && high(10) < 1.1, 'cables arch');
});

ok('a forced row plants only its own kinds, on the mirror, still clear of the water', () => {
  for (const [word, kinds] of [['mushrooms', [8, 2]], ['kelp', [9, 6]], ['cables', [10, 3]],
    ['lightposts', [11, 2]], ['cacti', [12, 3]]]) {
    const row = floraRowOf(word);
    assert.ok(row >= 0, word);
    const t = createTerrain(11);
    const found = treesAround(t, 11, camAt(t, -300), AHEAD, 1, ['near', 'far'], row);
    assert.ok(found.near.length > 30, `${word}: ${found.near.length} near`);
    const pair = FLORA[row].f;
    assert.deepEqual([pair[1], pair[2]].sort(), [...kinds].sort(), `${word}: the row's pair`);
    for (const tree of [...found.near, ...found.far]) {
      assert.ok(tree.kind === pair[1] || tree.kind === pair[2], `${word}: kind ${tree.kind}`);
    }
    for (const tree of found.near) {
      assert.ok(Math.abs(tree.y - (t.height(tree.x, tree.z, 4) - SINK)) < 1e-9);
    }
    assert.ok(found.near.some((x) => x.kind === pair[1]), `${word}: its own kind stands`);
  }
});

ok('the new kinds thin evenly with the budget, a subset at each rung', () => {
  const t = createTerrain(11);
  const row = floraRowOf('mushrooms');
  const run = (share) => treesAround(t, 11, camAt(t, -300), AHEAD, share, ['near'], row).near;
  const full = run(1);
  const half = run(0.5);
  const quarter = run(0.25);
  assert.ok(half.length < full.length && half.length > full.length * 0.3, `${half.length}/${full.length}`);
  assert.ok(quarter.length < half.length && quarter.length > full.length * 0.1);
  const keys = new Set(full.map((x) => `${x.x},${x.z}`));
  for (const x of quarter) assert.ok(keys.has(`${x.x},${x.z}`));
});

ok('without a forced row nothing changes: the world\'s own pair plants', () => {
  const t = createTerrain(11);
  const a = treesAround(t, 11, camAt(t, -300), AHEAD);
  const b = treesAround(t, 11, camAt(t, -300), AHEAD, 1, ['near', 'far', 'spire'], null);
  assert.deepEqual(a, b);
});

ok('the words: flora:<kind> and water:<kind> are known, other names are not', () => {
  const d = debugOf('?vg-debug=flora:cacti,water:lava');
  assert.equal(d.flora, 'cacti');
  assert.equal(d.water, 'lava');
  assert.deepEqual(d.unknown, []);
  for (const w of FLORA_WORDS) assert.equal(debugOf(`?vg-debug=flora:${w}`).flora, w);
  for (const w of WATER_WORDS) assert.equal(debugOf(`?vg-debug=water:${w}`).water, w);
  const bad = debugOf('?vg-debug=flora:tulips,water:wine');
  assert.equal(bad.flora, null);
  assert.equal(bad.water, null);
  assert.deepEqual(bad.unknown, ['flora:tulips', 'water:wine']);
  assert.equal(debugOf('?vg-debug').flora, null);
});

ok('a seed keeps its classic picks: the bag and the first draw of the water are as they were', () => {
  let swapped = 0;
  let worlds = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const plain = createTerrain(seed, { lands: false });
    const full = createTerrain(seed);
    for (let m = 0; m < 6; m++) {
      const e = full.entry(m);
      assert.ok(e.floraBase >= 0 && e.floraBase < 9, `the bag draws only the first nine: ${e.floraBase}`);
      if (e.flora !== e.floraBase) {
        assert.ok(e.flora >= 9 && e.flora < FLORA.length);
        swapped++;
      }
      worlds++;
    }
    assert.equal(plain.entry(0).flora, plain.entry(0).floraBase, 'the plain reference has no swaps');
    // the same chain of classic picks whether or not the later rows are drawn
    assert.equal(full.entry(3).floraBase, createTerrain(seed).entry(3).floraBase);
  }
  assert.ok(swapped / worlds > 0.3 && swapped / worlds < 0.5, `${swapped} of ${worlds} worlds`);
  let later = 0;
  for (let seed = 1; seed <= 600; seed++) if (waterIndexOf(seed) >= 4) later++;
  assert.ok(later / 600 > 0.28 && later / 600 < 0.42, `${later} of 600 rivers`);
});

// the base's (f0c732ea4) flora of each world, recorded once from it
const BASE_FLORA = {
  3: [6, 6, 5, 0, 2, 4], 7: [3, 3, 6, 7, 1, 5], 8: [2, 2, 4, 2, 6, 7], 11: [4, 4, 6, 0, 2, 4], 42: [0, 0, 1, 2, 5, 6],
};

ok('as they were: the bag\'s picks and the plain terrain are the base\'s, the water\'s first draw is the old formula', () => {
  for (const [seed, rows] of Object.entries(BASE_FLORA)) {
    const full = createTerrain(Number(seed));
    const plain = createTerrain(Number(seed), { lands: false });
    rows.forEach((row, m) => {
      assert.equal(full.entry(m).floraBase, row, `seed ${seed} world ${m}: the bag`);
      assert.equal(plain.entry(m).flora, row, `seed ${seed} world ${m}: the plain terrain`);
      if (full.entry(m).flora !== row) assert.ok(LAND_ROWS.includes(full.entry(m).flora));
    });
  }
  let classic = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const old = Math.floor(mulberry(hashStr(`water:${seed}`))() * 4);
    const row = waterIndexOf(seed);
    if (row < 4) {
      assert.equal(row, old, `seed ${seed}`);
      classic++;
    }
  }
  assert.ok(classic > 150, `${classic} classic rivers`);
});

ok('a dry-land world never plants the kelp forest; the pool is the later rows without it', () => {
  assert.ok(!LAND_ROWS.includes(KELP.row) && LAND_ROWS.length === FLORA.length - CLASSIC - 1);
  assert.ok(LAND_ROWS.every((r) => r >= CLASSIC && r < FLORA.length));
  for (let seed = 1; seed <= 200; seed++) {
    const t = createTerrain(seed);
    for (let m = 0; m < 8; m++) assert.notEqual(t.entry(m).flora, KELP.row, `seed ${seed} world ${m}`);
  }
  // the word still reaches it
  assert.equal(floraRowOf('kelp'), KELP.row);
});

ok('the land\'s swap never plants the same later row in two worlds in a row (worlds 0 and 1 are the shared first pair)', () => {
  let swaps = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const t = createTerrain(seed);
    for (let m = 2; m < 10; m++) {
      const a = t.entry(m - 1).flora;
      const b = t.entry(m).flora;
      if (b >= CLASSIC) {
        swaps++;
        assert.notEqual(a, b, `seed ${seed} worlds ${m - 1}, ${m}`);
      }
    }
  }
  assert.ok(swaps > 500, `${swaps} swaps`);
});

const SRC = '../../../bins/svolderd/web/themes/voidgarden/layers/';
const source = (name) => readFileSync(new URL(SRC + name, import.meta.url), 'utf8');

ok('the river has one material per surface kind: no per-surface branch in the shared shader', () => {
  const src = source('river.js');
  assert.ok(!/If\(\s*wk\b/.test(src) && !/\bwk\b/.test(src), 'no one-hot surface uniform');
  assert.ok(/const makeMaterial = \(k\)/.test(src), 'a material per kind');
  assert.ok(/materials\.has\(k\)/.test(src) && /makeMaterial\(k\)/.test(src), 'made when a seed first needs it');
  assert.ok(/mesh\.material = materials\.get\(k\)/.test(src), 'the mesh swaps material');
});

ok('the plants past the trees: their own far sprites and near meshes show only while planted', () => {
  const src = source('flora.js');
  assert.ok(/makeFar\(true\)/.test(src) && /makeFar\(false\)/.test(src), 'two far sprite meshes');
  const trees = src.slice(src.indexOf('} else {\n        const pine'), src.indexOf('Discard(shape'));
  assert.ok(trees.length > 100 && !/mushroom|kelp|cactus|lamp|cable/.test(trees), 'trees\' sprite has no plant shapes');
  assert.ok(/mesh\.visible = kind < 8/.test(src), 'a plant mesh starts hidden');
  assert.ok(/m\.kind >= 8\) m\.mesh\.visible = n > 0/.test(src), 'visible while it has instances');
  assert.ok(/set\.sprite\.visible = n > 0/.test(src), 'the far plants show while they have instances');
});

ok('the plants past the trees stay out of the first compile and are shown for a second one (ctx.plantsWarm), then hidden unless planted', () => {
  // stand-ins for the GPU side (a TSL node, a buffer) that read as 0
  const quiet = () => new Proxy(function standIn() {}, {
    get: (_, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => 0 : quiet()),
    apply: () => quiet(),
    construct: () => quiet(),
  });
  const own = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : quiet()[k]) });
  class Mesh { constructor() { this.visible = true; this.count = 0; } }
  class Group { constructor() { this.children = []; } add(o) { this.children.push(o); } }
  const far = [];
  const warms = [];
  const ctx = {
    T: own({ Mesh, Group }), S: quiet(), lib: quiet(), u: quiet(),
    sprites: { make: () => { const s = { visible: true, count: 0, material: quiet() }; far.push(s); return s; } },
    skyWarm: (on) => warms.push(on),
  };
  const layer = floraLayer(ctx);
  const plants = layer.object.children.filter((o) => o instanceof Mesh && !o.visible);
  const trees = layer.object.children.filter((o) => o instanceof Mesh && o.visible);
  assert.equal(plants.length, 6, 'the plants\' meshes start hidden (mushroom, lightpost, cactus turned; kelp, cable, cactus ribbons)');
  assert.equal(far.length, 2, 'the trees\' and the plants\' far sprites');
  assert.deepEqual([far[0].visible, far[1].visible], [true, false]);
  ctx.skyWarm(true);
  assert.deepEqual(warms, [true], 'the sky\'s own warm still runs');
  assert.ok(plants.every((m) => !m.visible) && !far[1].visible, 'the first compile shows no plant mesh and not the plants\' far sprite');
  ctx.skyWarm(false);
  assert.deepEqual(warms, [true, false]);
  ctx.plantsWarm(true);
  assert.ok(plants.every((m) => m.visible) && far[1].visible, 'the second compile sees every plant mesh and the plants\' far sprite');
  assert.ok(trees.every((m) => m.visible), 'and the trees as they were');
  plants[0].count = 12;
  ctx.plantsWarm(false);
  assert.ok(plants[0].visible, 'a plant planted meanwhile stays shown');
  assert.ok(plants.slice(1).every((m) => !m.visible) && !far[1].visible, 'the others are hidden again, as before the compile');
});

console.log(`${n} passed`);
