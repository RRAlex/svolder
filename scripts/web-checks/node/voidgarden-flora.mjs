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
import { Group, Mesh, own, quiet } from './fixtures/stand-ins.mjs';
import { hashStr, mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import {
  CLASSIC, FLORA, FLORA_WORDS, KELP, KINDS, LAND_ROWS, SPIRE_COVERS, SPIRE_FORMS, SPIRE_WORDS, floraRowOf,
  SPIRE_ARCH, SPIRE_LAND_COVER, spireOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/flora-kinds.js';
import {
  WATER, WATER_WORDS, waterIndexOf, waterRowOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/water-kinds.js';
import {
  GRIDS, LATHE, LEAFY, PLANTED, SINK, SPIRE, TRUNK, crown, floraLayer, keptCells, lathe, ribbons, spireShape, treesAround,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/flora.js';
import { ARCHETYPES, LANDS, createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { kindsOf } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

const AHEAD = { x: 0, z: -1 };
const camAt = (t, z) => ({ x: t.riverX(z), z });

const aroundOf = (kind) => (kind === 5 ? LATHE.around : LATHE.round);

ok('every turned plant stands upright: its profile runs up from the foot, taller than wide, on a thin stem', () => {
  for (const kind of [5, 8, 11, 12]) {
    const { position } = lathe(kind);
    const ring = (r) => Array.from({ length: aroundOf(kind) }, (_, a) => {
      const i = (r * aroundOf(kind) + a) * 3;
      return { y: position[i + 1], r: Math.hypot(position[i], position[i + 2]) };
    });
    const all = Array.from({ length: LATHE.rings }, (_, r) => ring(r));
    const high = Math.max(...all.flat().map((c) => c.y));
    const wide = 2 * Math.max(...all.flat().map((c) => c.r));
    assert.ok(all[0].every((c) => c.y === 0), `kind ${kind}: the first ring is on the ground`);
    assert.ok(high >= 0.95, `kind ${kind}: ${high} high`);
    assert.ok(kind > 7 || high > 0.7 * wide, `kind ${kind}: ${high} high, ${wide} wide`);
    assert.ok(all[1].every((c) => c.r <= 0.25), `kind ${kind}: a stem or a point at the foot`);
  }
});

ok('a leafy tree is grown: wood with a foot under the ground, a heart inside it and cards of leaves out to its rim, round as a whole and no two sides alike', () => {
  assert.deepEqual([...LEAFY], [0, 1, 2, 6]);
  for (const kind of LEAFY) {
    const { position, index, bark, leaf, out } = crown(kind);
    const n = bark.length;
    assert.ok(position.length === n * 3 && out.length === n * 3 && leaf.length === n * 4, `kind ${kind}: ${n}`);
    assert.ok([...position, ...leaf, ...out].every(Number.isFinite));
    assert.ok(index.length % 3 === 0 && index.every((i) => i >= 0 && i < n));
    assert.ok(n < 520, `kind ${kind}: ${n} corners a tree, of which 1700 may stand near`);
    const at = Array.from({ length: n }, (_, i) => ({
      x: position[i * 3], y: position[i * 3 + 1], z: position[i * 3 + 2], bark: bark[i], u: leaf[i * 4], v: leaf[i * 4 + 1], own: leaf[i * 4 + 2], deep: leaf[i * 4 + 3], out: out.slice(i * 3, i * 3 + 3),
    }));
    assert.ok(at.every((c) => Math.abs(Math.hypot(...c.out) - 1) < 1e-6), 'it looks one way at every corner');
    const wood = at.filter((c) => c.bark === 1);
    const heart = at.filter((c) => c.bark === 0 && c.deep < 0);
    const cards = at.filter((c) => c.bark === 0 && c.deep >= 0);
    assert.ok(Math.min(...wood.map((c) => c.y)) <= -0.09, `kind ${kind}: its foot goes on under the ground`);
    assert.ok(heart.length > 10 && cards.length > 100 && cards.every((c) => Math.abs(c.u) <= 1 && Math.abs(c.v) <= 1.1));
    const top = Math.max(...at.map((c) => c.y));
    assert.ok(top > 0.9 && top < 1.25, `kind ${kind}: ${top} high`);
    const reach = (list) => Math.max(...list.map((c) => Math.hypot(c.x, c.z)));
    assert.ok(reach(heart) < 0.85 * reach(cards), `kind ${kind}: the heart is inside, ${reach(heart)} of ${reach(cards)}`);
    // its outline differs from side to side
    const sides = Array.from({ length: 8 }, (_, k) => reach(cards.filter((c) => Math.floor(((Math.atan2(c.z, c.x) / Math.PI + 1) / 2) * 7.999) === k)));
    assert.ok(Math.max(...sides) > 1.08 * Math.min(...sides), `kind ${kind}: ${sides.map((v) => v.toFixed(2))}`);
    assert.ok(new Set(cards.map((c) => c.own)).size > 18, 'each card has a number of its own');
    assert.deepEqual(crown(kind), crown(kind), 'the same each time');
  }
});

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

ok('the new lathe shapes are 8 round rings, finite, inside their box, the foot on the ground, smooth all round', () => {
  for (const kind of [8, 11, 12]) {
    const { position, bark, out } = lathe(kind);
    assert.ok(LATHE.round >= 12);
    assert.equal(position.length, LATHE.rings * LATHE.round * 3);
    assert.equal(bark.length, LATHE.rings * LATHE.round);
    assert.equal(out.length, position.length);
    for (let i = 0; i < out.length; i += 3) {
      assert.ok(Math.abs(Math.hypot(out[i], out[i + 1], out[i + 2]) - 1) < 1e-6);
      // (it looks out from the axis, not in)
      assert.ok(Math.hypot(position[i], position[i + 2]) < 0.02 || out[i] * position[i] + out[i + 2] * position[i + 2] > -0.3 * Math.hypot(position[i], position[i + 2]), `kind ${kind}, corner ${i / 3}`);
    }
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
  const radius = (ring) => Math.hypot(lamp[ring * LATHE.round * 3], lamp[ring * LATHE.round * 3 + 2]);
  assert.ok(radius(3) < 0.1 && radius(5) > 2 * radius(3), 'pole then head');
  const cap = lathe(8).position;
  const capR = (ring) => Math.hypot(cap[ring * LATHE.round * 3], cap[ring * LATHE.round * 3 + 2]);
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

ok('a bare tree and a palm stand on a round trunk whose foot goes on under the ground, on a slope too', () => {
  const n = TRUNK.around * TRUNK.rings.length;
  for (const kind of [3, 4]) {
    const { position } = ribbons(kind);
    const corners = Array.from({ length: n }, (_, i) => position.slice(i * 3, i * 3 + 3));
    const ringOf = (r) => corners.slice(r * TRUNK.around, (r + 1) * TRUNK.around);
    const middle = (ring) => [0, 2].map((k) => ring.reduce((sum, c) => sum + c[k], 0) / ring.length);
    for (let r = 0; r < TRUNK.rings.length; r++) {
      const ring = ringOf(r);
      const [mx, mz] = middle(ring);
      // round from every side: no turned view of a ring is under half as wide as another
      const across = [0, 0.5, 1, 1.5, 2, 2.5, 3].map((a) => {
        const v = ring.map((c) => (c[0] - mx) * Math.cos(a) + (c[2] - mz) * Math.sin(a));
        return Math.max(...v) - Math.min(...v);
      });
      assert.ok(Math.min(...across) > 0.5 * Math.max(...across), `kind ${kind} ring ${r}: ${across}`);
    }
    // the steepest ground a tree is kept on (a normal of 0.8 up, a slope of 0.75) still covers the lowest ring, for a tree of 12
    for (const c of ringOf(0)) {
      assert.ok(c[1] - SINK / 12 < -Math.hypot(c[0], c[2]) * 0.75, `kind ${kind}: a foot's corner at ${c}`);
    }
    assert.ok(Math.hypot(...middle(ringOf(0))) < 0.02, `kind ${kind}: the foot is under the trunk`);
    // every branch grows out of the trunk: its foot is under the trunk's top, near its axis, and no point
    const top = Math.max(...corners.map((c) => c[1]));
    const strip = 7 * 2;
    for (let at = n; at * 3 < position.length; at += strip * 2) {
      const [a, b, c, d] = [0, 1, 2, 3].map((i) => position.slice((at + i) * 3, (at + i) * 3 + 3));
      const foot = a.map((v, i) => (v + b[i]) / 2);
      const near0 = corners.reduce((best, e) => (Math.abs(e[1] - foot[1]) < Math.abs(best[1] - foot[1]) ? e : best));
      assert.ok(foot[1] <= top, `kind ${kind}: a branch starts at ${foot[1]}, over the trunk's ${top}`);
      assert.ok(Math.hypot(foot[0] - near0[0], foot[2] - near0[2]) < 0.12, `kind ${kind}: a branch starts beside the trunk`);
      const across = [a[0] - b[0], a[2] - b[2]];
      const next = [c[0] - d[0], c[2] - d[2]];
      const turn = (across[0] * next[0] + across[1] * next[1]) / (Math.hypot(...across) * Math.hypot(...next));
      assert.ok(turn > 0.99, `kind ${kind}: a branch twists at its foot (${turn})`);
    }
  }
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

ok('a far tree leans and breathes with the music as a near one does', () => {
  const src = source('flora.js');
  const [near, far] = [src.slice(src.indexOf('function treeMesh('), src.indexOf('const makeFar =')), src.slice(src.indexOf('const makeFar ='), src.indexOf('const farSets ='))];
  for (const [name, part] of [['near', near], ['far', far]]) {
    for (const what of [/ctx\.u\.to\?\.trees\?\.bend/, /\bLEAN\b/, /u\.time\.mul\(1\.1\)\.add\((a|at)\.x\.mul\(0\.06\)\)\.add\((a|at)\.z\.mul\(0\.04\)\)/, /u\.bass\.mul\(0\.1\)\.add\(0\.05\)/, /u\.time\.mul\(2\.3\)/]) {
      assert.match(part, what, `the ${name} trees`);
    }
  }
});

ok('no attribute of a tree has a name that a shader language keeps for itself', () => {
  const src = source('flora.js');
  const names = [...src.matchAll(/setAttribute\('(\w+)'/g)].map((m) => m[1]);
  assert.ok(names.length >= 5, `${names}`);
  const kept = ['in', 'out', 'inout', 'flat', 'smooth', 'sample', 'common', 'partition', 'active', 'filter', 'input', 'output', 'half', 'fixed', 'texture', 'mod', 'mix', 'fract', 'var', 'let', 'fn', 'loop', 'ptr', 'array', 'override'];
  for (const name of names) assert.ok(!kept.includes(name), `the attribute ${name}`);
  for (const [, name] of src.matchAll(/attribute\('(\w+)'/g)) assert.ok(names.includes(name) || name === 'position', `nothing sets the attribute ${name}`);
});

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
  const trees = src.slice(src.indexOf('// (in the tree\'s own measure'), src.indexOf('Discard(shape'));
  assert.ok(trees.length > 100 && !/mushroom|kelp|cactus|lamp|cable/.test(trees), 'trees\' sprite has no plant shapes');
  assert.ok(/mesh\.visible = kind < 8/.test(src), 'a plant mesh starts hidden');
  assert.ok(/m\.kind >= 8\) m\.mesh\.visible = n > 0/.test(src), 'visible while it has instances');
  assert.ok(/set\.sprite\.visible = n > 0/.test(src), 'the far plants show while they have instances');
});

ok('the plants past the trees stay out of the first compile (the page compiles them after its first draw)', () => {
  // stand-ins for the GPU side (a TSL node, a buffer) that read as 0
  const far = [];
  const warms = [];
  const ctx = {
    T: own({ Mesh, Group }), S: quiet(), lib: quiet(), u: quiet(),
    sprites: { make: () => { const s = { visible: true, count: 0, material: quiet() }; far.push(s); return s; } },
    skyWarm: (on) => warms.push(on),
  };
  const layer = floraLayer(ctx);
  const plants = layer.object.children.filter((o) => o instanceof Mesh && !o.visible);
  assert.equal(plants.length, 6, 'the plants\' meshes start hidden (mushroom, lightpost, cactus turned; kelp, cable, cactus ribbons)');
  assert.equal(far.length, 2, 'the trees\' and the plants\' far sprites');
  assert.deepEqual([far[0].visible, far[1].visible], [true, false]);
  ctx.skyWarm(true);
  assert.deepEqual(warms, [true], 'the sky\'s own warm still runs');
  assert.ok(plants.every((m) => !m.visible) && !far[1].visible, 'the first compile shows no plant mesh and not the plants\' far sprite');
  ctx.skyWarm(false);
  assert.deepEqual(warms, [true, false]);
});

// ---------------------------------------------------------------- the rock spires
const SPIRE_MAX = GRIDS.spire.n * GRIDS.spire.n;
const spiresAt = (t, seed, ask = null, z = -600) => treesAround(t, seed, camAt(t, z), AHEAD, 1,
  ['spire'], null, ask).spires;

ok('a spire is a grid of 10 rings of 8 corners: a unit direction, a ring height and an id each', () => {
  const { position, bark } = spireShape();
  assert.equal(position.length, SPIRE.rings * SPIRE.around * 3);
  assert.equal(bark.length, SPIRE.rings * SPIRE.around);
  for (let i = 0; i < bark.length; i++) {
    const [x, y, z] = position.slice(i * 3, i * 3 + 3);
    assert.ok(Math.abs(Math.hypot(x, z) - 1) < 1e-9 && y >= 0 && y <= 1);
    assert.equal(bark[i], i);
  }
});

ok('every archetype and land type has spires; forms and covers are in range and the words list them', () => {
  assert.deepEqual(SPIRE_FORMS, ['needles', 'slabs', 'columns']);
  assert.deepEqual(SPIRE_COVERS, ['bare', 'moss', 'frost']);
  assert.deepEqual(SPIRE_WORDS, [...SPIRE_FORMS, ...SPIRE_COVERS]);
  const forms = new Set();
  const covers = new Set();
  for (const A of ARCHETYPES) {
    for (const L of LANDS) for (const line of [10, 20]) {
      const pick = spireOf({ name: A.name, landName: L.name }, line);
      assert.ok(pick.form >= 0 && pick.form < 3 && pick.cover >= 0 && pick.cover < 3, A.name);
      forms.add(pick.form);
      covers.add(pick.cover);
    }
    assert.ok(spireOf({ name: A.name, landName: 'plain' }, 30).form >= 0, `${A.name} has a form`);
  }
  assert.equal(forms.size, 3);
  assert.equal(covers.size, 3);
});

ok('the pick follows the landscape: needles cold, slabs on plateaus, columns by the coast; frost on ice, bare in the dry', () => {
  const at = (name, landName = 'plain', line = 20) => spireOf({ name, landName }, line);
  assert.equal(at('needle range').form, 0);
  assert.equal(at('canyon').form, 0);
  assert.equal(at('mesas').form, 1);
  assert.equal(at('tablelands').form, 1);
  assert.equal(at('coast').form, 2);
  assert.equal(at('sea cliffs').form, 2);
  assert.equal(at('valley', 'ice shelves').cover, 2, 'ice frosts');
  assert.equal(at('valley', 'lava fields').cover, 0, 'lava is bare');
  assert.equal(at('valley').cover, 1, 'green is moss');
  assert.equal(at('valley', 'plain', 13).cover, 2, 'a low snow line frosts the moss');
  assert.equal(at('mesas', 'plain', 13).cover, 0, 'bare rock stays bare');
});

ok('each land\'s spires: the same seed gives the same pick, all three forms and covers come up over 200 seeds', () => {
  const forms = new Set();
  const covers = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const t = createTerrain(seed);
    const a = spiresAt(t, seed);
    assert.deepEqual(a, spiresAt(createTerrain(seed), seed));
    for (const sp of a) {
      forms.add(Math.floor(sp.look / 4));
      covers.add(sp.look % 4);
      assert.ok(Number.isInteger(sp.look) && sp.look >= 0 && sp.look < 12);
    }
  }
  assert.deepEqual([...forms].sort(), [0, 1, 2], 'needles, slabs and columns');
  assert.deepEqual([...covers].sort(), [0, 1, 2], 'bare, moss and frost');
});

ok('a spire word forces a form or a cover everywhere, and both at once', () => {
  const t = createTerrain(11);
  for (const [form, cover] of [[0, null], [1, null], [2, null], [null, 1], [null, 2], [1, 2]]) {
    const ask = { form, cover };
    const found = spiresAt(t, 11, ask);
    assert.ok(found.length > 20, `${found.length} spires`);
    for (const sp of found) {
      if (form !== null) assert.equal(Math.floor(sp.look / 4), form);
      if (cover !== null) assert.equal(sp.look % 4, cover);
    }
  }
  const d = debugOf('?vg-debug=spire:slabs,spire:frost');
  assert.deepEqual(d.spire, { form: 1, cover: 2 });
  assert.deepEqual(debugOf('?vg-debug=spire:needles').spire, { form: 0, cover: null });
  assert.deepEqual(debugOf('?vg-debug=spire:moss').spire, { form: null, cover: 1 });
  assert.equal(debugOf('?vg-debug').spire, null);
  assert.deepEqual(debugOf('?vg-debug=' + SPIRE_WORDS.map((w) => `spire:${w}`).join(',')).unknown, []);
  assert.deepEqual(debugOf('?vg-debug=spire:domes').unknown, ['spire:domes']);
});

ok('the placement is the same under every form but columns, whose clusters add 2-4 pieces and stay under the cap', () => {
  for (const seed of [11, 7, 42]) {
    const t = createTerrain(seed);
    const needles = spiresAt(t, seed, { form: 0, cover: null });
    const slabs = spiresAt(t, seed, { form: 1, cover: null });
    const columns = spiresAt(t, seed, { form: 2, cover: null });
    assert.ok(needles.length > 15);
    assert.deepEqual(needles.map((s) => [s.x, s.y, s.z, s.size, s.turn, s.tint]),
      slabs.map((s) => [s.x, s.y, s.z, s.size, s.turn, s.tint]), 'needles and slabs stand where the same sites are');
    assert.ok(columns.length > needles.length && columns.length <= SPIRE_MAX);
    const sites = new Set(needles.map((s) => `${s.x},${s.z}`));
    assert.equal(columns.filter((s) => sites.has(`${s.x},${s.z}`)).length, needles.length, 'every site stays');
    assert.ok(columns.length <= needles.length * 5, `${columns.length} of ${needles.length}`);
  }
  assert.equal(SPIRE_MAX, 676);
});

ok('spires stand uneven: size and tint spread above a floor, a cluster\'s pieces are all different', () => {
  const t = createTerrain(11);
  const spread = (list, key) => {
    const mean = list.reduce((a, s) => a + s[key], 0) / list.length;
    return Math.sqrt(list.reduce((a, s) => a + (s[key] - mean) ** 2, 0) / list.length) / mean;
  };
  const found = spiresAt(t, 11, { form: 0, cover: null });
  assert.ok(spread(found, 'size') > 0.2, `size spread ${spread(found, 'size')}`);
  assert.ok(spread(found, 'tint') > 0.4, `tint spread ${spread(found, 'tint')}`);
  const columns = spiresAt(t, 11, { form: 2, cover: null });
  let clusters = 0;
  for (let i = 0; i < columns.length;) {
    let j = i + 1;
    while (j < columns.length && columns[j].turn !== columns[i].turn && Math.hypot(columns[j].x - columns[i].x,
      columns[j].z - columns[i].z) < columns[i].size * 0.4 && j - i < 5) j++;
    const cluster = columns.slice(i, j);
    if (cluster.length >= 3) {
      clusters++;
      for (const key of ['size', 'turn', 'tint']) {
        assert.equal(new Set(cluster.map((s) => s[key])).size, cluster.length, `a cluster repeats a ${key}`);
      }
    }
    i = j;
  }
  assert.ok(clusters > 5, `${clusters} clusters seen`);
});

ok('the spire tables are whole: every archetype has a row, every cover key is a land, all five covers apply, an unknown name throws', () => {
  assert.deepEqual(Object.keys(SPIRE_ARCH).sort(), ARCHETYPES.map((a) => a.name).sort());
  const lands = LANDS.map((l) => l.name);
  for (const key of Object.keys(SPIRE_LAND_COVER)) assert.ok(lands.includes(key), `'${key}' is no land`);
  assert.deepEqual(Object.keys(SPIRE_LAND_COVER).sort(),
    ['crater field', 'dunes', 'ice shelves', 'lava fields', 'salt flats']);
  for (const [land, cover] of Object.entries(SPIRE_LAND_COVER)) {
    for (const name of Object.keys(SPIRE_ARCH)) {
      assert.equal(spireOf({ name, landName: land }, 30).cover, cover, `${land} under ${name}`);
    }
  }
  assert.throws(() => spireOf({ name: 'salt flat', landName: 'plain' }, 20), /no spire row/);
});

ok('the cap holds: a world dense in spires fills SPIRE_MAX and never passes it, clusters included', () => {
  for (const seed of [3, 11]) {
    const t = createTerrain(seed);
    const dense = Object.create(t);
    dense.blendAt = (z) => {
      const b = t.blendAt(z);
      return { ...b, c: b.c.map((v, i) => (i === 1 ? 100 : v)) };
    };
    const found = treesAround(dense, seed, camAt(t, -600), AHEAD, 1, ['spire'], null,
      { form: 2, cover: null }).spires;
    assert.equal(found.length, SPIRE_MAX, `${found.length} spires, the cap is ${SPIRE_MAX}`);
  }
});

ok('a cluster\'s pieces keep the main spire\'s clearance of the flight line, and stand apart from the main column', () => {
  let pieces = 0;
  let off = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const t = createTerrain(seed);
    const w = t.params.ter[3] * 2.6;
    const mains = new Set(spiresAt(t, seed, { form: 0, cover: null }).map((s) => `${s.x},${s.z}`));
    let main = null;
    for (const sp of spiresAt(t, seed, { form: 2, cover: null })) {
      if (mains.has(`${sp.x},${sp.z}`)) { main = sp; continue; }
      pieces++;
      const g = t.groundX(sp.z);
      if (g !== t.riverX(sp.z)) {
        off++;
        assert.ok(Math.abs(sp.x - g) >= w, `seed ${seed}: a piece ${Math.abs(sp.x - g)} from the flight line, clearance ${w}`);
      }
      const reach = Math.hypot(sp.x - main.x, sp.z - main.z) / main.size;
      assert.ok(reach >= 0.179 && reach <= 0.301, `a piece ${reach} sizes from its main spire`);
    }
  }
  assert.ok(pieces > 500 && off > 100, `${pieces} pieces, ${off} off a displaced flight line`);
});

ok('the spire shader: a planar slanted cut, a smooth normal, pixel-wide cracks, frost as the ground lies', () => {
  const src = source('flora.js');
  assert.ok(/const cut = ring\.greaterThan\(7\.5\)/.test(src) && /cutY/.test(src), 'rings 8 and 9 sit on a slanted cut plane');
  assert.ok(!/pow\(t, 5\)|pow\(t, 10\)/.test(src), 'no tapering of the whole top and no spread slant');
  assert.ok(/kind === 7 \? normalize\(vN\)/.test(src), 'a spire shades with its smooth normal, not a facet normal');
  assert.ok(/wJoint[^\n]*dFdx\(crackN\)/.test(src) && /wBed[^\n]*dFdx\(band\)/.test(src), 'the crack widths follow the pixel');
  assert.ok(/tsst\(140, 100, dist\)/.test(src), 'the cracks fade out with distance');
  assert.ok(/tsst\(0\.45, 0\.8, n\.y/.test(src) && /vec3\(0\.62, 0\.66, 0\.72\)/.test(src), 'frost lies on up-facing faces in the ground\'s snow albedo');
  assert.ok(/kind === 7 \? 0 : 1/.test(src), 'a spire does not sway');
});

ok('the crystal grove is shaded by crystalShade and glints only on hat events: none in silence, pause or mute, none at Still', () => {
  const src = source('flora.js');
  assert.ok(/import \{[^}]*crystalShade[^}]*\} from '\.\.\/tsl\/crystal\.js'/.test(src), 'the grove imports 4.3\'s shading');
  assert.ok(/kind === 5\) \{[^}]*crystalShade\(ctx/.test(src.replace(/\n/g, ' ')), 'kind 5 is shaded by it');
  const ctx = {
    T: own({ Mesh, Group }), S: quiet(), lib: quiet(), u: quiet(),
    sprites: { make: () => ({ visible: true, count: 0, material: quiet() }) },
    skyWarm: () => {},
  };
  const layer = floraLayer(ctx);
  const run = (events, light = 1) => {
    layer.update({ dt: 0.016, events, u: { light } });
    return layer.glintNow();
  };
  assert.equal(run([]), 0, 'silent: no glint');
  assert.equal(run([{ type: 'kick' }, { type: 'snare' }, { type: 'peak', flash: true }]), 0, 'only a hat raises it');
  assert.equal(run([{ type: 'hat' }]), 1, 'a hat event glints');
  const later = run([]);
  assert.ok(later < 1 && later > 0.5, `it decays (${later})`);
  for (let i = 0; i < 120; i++) run([]);
  assert.ok(layer.glintNow() < 0.01, 'and is gone after a second or two without a hat');
  assert.equal(run([{ type: 'hat' }], 0), 0, 'Still (light 0): no glint');
  assert.equal(run([{ type: 'hat' }], 1) > 0 && run([], 0), 0, 'and it drops at once when the light goes');
});

ok('a still is pure: building a world clears the grove\'s glint, a hat before it leaves nothing', () => {
  const ctx = {
    T: own({ Mesh, Group }), S: quiet(), lib: quiet(), u: quiet(),
    sprites: { make: () => ({ visible: true, count: 0, material: quiet() }) },
    skyWarm: () => {},
  };
  const layer = floraLayer(ctx);
  layer.update({ dt: 0.016, events: [{ type: 'hat' }], u: { light: 1 } });
  assert.equal(layer.glintNow(), 1, 'the hat glints');
  layer.build(7);
  layer.update({ dt: 0, events: [], u: { light: 1 } });
  assert.equal(layer.glintNow(), 0, 'a frame made after build (dt 0, no events) shows no glint');
});

ok('every tree kind builds its colour: no shading branch leaves the one colour variable undefined', () => {
  let undef = 0;
  const stream = () => ({ next: () => ({ value: quiet(), done: false }) });
  const quiet = () => new Proxy(function standIn() {}, {
    get: (_, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => 0
      : key === Symbol.iterator ? stream : quiet()),
    apply: () => quiet(),
    construct: () => quiet(),
  });
  const S = new Proxy({
    Fn: (cb) => (...a) => cb(a),
    mix: (first) => { if (first === undefined) undef++; return quiet(); },
  }, { get: (t, k) => (k in t ? t[k] : quiet()[k]) });
  const ctx = {
    T: own({ Mesh, Group }), S, lib: quiet(), u: quiet(),
    sprites: { make: () => ({ visible: true, count: 0, material: quiet() }) },
    skyWarm: () => {},
  };
  floraLayer(ctx);
  assert.equal(undef, 0, 'no mix reads an undefined colour');
});

ok('the spire mesh is ONE instanced mesh: no pipeline per form, the cover is an instance value', () => {
  const src = source('flora.js');
  assert.equal((src.match(/treeMesh\(7,/g) ?? []).length, 1, 'one spire mesh');
  assert.ok(!/kind === 7 &&[^\n]*form|spireForm\s*===/.test(src), 'the form is no compile-time branch');
});

/** A terrain that counts how often its height is asked for. */
const counted = (seed) => {
  const t = createTerrain(seed);
  const height = t.height;
  const asked = { n: 0 };
  t.height = (...a) => { asked.n++; return height(...a); };
  return { t, asked };
};

ok('the cells kept from one planting to the next give the same trees: along a flight, through turns, thinning and the land\'s drift', () => {
  let trees = 0;
  let rocks = 0;
  for (const seed of [2, 11, 23]) {
    const t = createTerrain(seed);
    const kept = keptCells();
    for (let i = 0; i < 60; i++) {
      const z = -200 - i * 7;
      const turn = Math.round(3 * Math.sin(i * 0.4)) * (Math.PI / 12);
      const forward = { x: Math.sin(turn), z: -Math.cos(turn) };
      const share = i % 20 < 15 ? 1 : 0.5;
      if (i % 9 === 8) t.setMorph([i / 60, (i % 7) / 7, 0.3, i / 90]);
      const cam = { x: t.riverX(z) + 3 * Math.sin(i), z };
      const only = i % 3 === 0 ? ['near', 'far', 'spire'] : ['near'];
      const lane = i % 2 === 0;
      for (const name of ['near', 'far', 'spire']) kept.renew(name, t, null, lane, Infinity);
      const found = treesAround(t, seed, cam, forward, share, only, null, null, lane, kept);
      assert.deepEqual(found, treesAround(t, seed, cam, forward, share, only, null, null, lane), `seed ${seed}, step ${i}`);
      trees += found.near.length + found.far.length;
      rocks += found.spires.length;
    }
  }
  assert.ok(trees > 5000 && rocks > 100, `${trees} trees, ${rocks} spires`);
});

ok('a wood is worked out some cells a frame, the near ones first, and comes out the same as in one piece; a flight on is one frame\'s work', () => {
  const all = ['near', 'far', 'spire'];
  for (const seed of [3, 11, 27]) {
    const { t, asked } = counted(seed);
    const kept = keptCells();
    const plant = (z, ...more) => treesAround(t, seed, camAt(t, z), AHEAD, 1, all, null, null, true, ...more);
    const near = plant(-300).near.length;
    let frames = 0;
    let found = null;
    let had = 0;
    do {
      kept.left = PLANTED;
      kept.whole = true;
      asked.n = 0;
      found = plant(-300, kept);
      assert.ok(asked.n <= 3 * PLANTED, `seed ${seed}: ${asked.n} heights for ${PLANTED} cells`);
      const has = found.near.length + found.far.length;
      assert.ok(has >= had, `seed ${seed}: the wood only grows`);
      assert.ok(found.far.length === 0 || found.near.length === near, `seed ${seed}: a far tree before the near ones are all there`);
      had = has;
      frames++;
    } while (!kept.whole && frames < 60);
    assert.ok(kept.whole && frames > 1 && frames <= 30, `seed ${seed}: whole after ${frames} frames`);
    assert.deepEqual(found, plant(-300), `seed ${seed}: the same wood`);
    kept.left = PLANTED;
    const on = plant(-306, kept);
    assert.ok(kept.whole, `seed ${seed}: six units on are one frame's work`);
    assert.deepEqual(on, plant(-306), `seed ${seed}: the same wood further on`);
  }
});

ok('a cell kept is of its own land: another land under the same cells is planted anew', () => {
  const kept = keptCells();
  for (const seed of [4, 5, 4]) {
    const t = createTerrain(seed);
    const at = (...more) => treesAround(t, seed, { x: 0, z: -300 }, AHEAD, 1, ['near', 'far'], ...more);
    assert.deepEqual(at(null, null, false, kept), at(), `seed ${seed}`);
    const row = floraRowOf('cacti');
    assert.deepEqual(at(row, null, false, kept), at(row), `seed ${seed}, a forced row`);
    const rocks = (...more) => treesAround(t, seed, { x: 0, z: -300 }, AHEAD, 1, ['spire'], null, ...more);
    assert.deepEqual(rocks(null, false, kept), rocks(null), `seed ${seed}, the spires`);
    const ask = { form: 2, cover: 1 };
    assert.deepEqual(rocks(ask, false, kept), rocks(ask), `seed ${seed}, a forced look of the spires`);
  }
});

ok('when the land drifts the trees take its new lie a few at a time, and end as a forest planted anew', () => {
  const { t, asked } = counted(23);
  const kept = keptCells();
  const plant = (...more) => treesAround(t, 23, camAt(t, -300), AHEAD, 1, ['near', 'far', 'spire'], null, null, false, ...more);
  const before = plant(kept);
  assert.equal(kept.renew('far', t, null, false, 100), false, 'nothing is owed while the land lies still');
  t.setMorph([0.8, 0.3, 0.4, 0.2]);
  assert.deepEqual(plant(kept), before, 'they stand as they stood until they are looked at');
  let frames = 0;
  for (const name of ['near', 'far', 'spire']) {
    for (let done = false; !done; frames++) {
      asked.n = 0;
      done = kept.renew(name, t, null, false, 100);
      assert.ok(asked.n <= 300, `${asked.n} heights for 100 trees`);
    }
  }
  assert.ok(frames > 10, `${frames} frames`);
  const after = plant(kept);
  assert.notDeepEqual(after, before);
  assert.deepEqual(after, plant());
});

/** The flora layer over the terrain of `seed` with nothing drawn, and what a frame at `z`, turned by `turn`, asks of the land and shows. */
function forest(seed) {
  const { t, asked } = counted(seed);
  const land = { mirror: t };
  const layer = floraLayer({
    T: new Proxy({ Mesh, Group }, { get: (x, k) => (k in x ? x[k] : quiet()[k]) }), S: quiet(), lib: quiet(), u: quiet(),
    sprites: { make: () => ({ visible: true, count: 0, material: quiet() }) },
    skyWarm: () => {}, land,
  });
  layer.build(seed);
  const at = (z, { turn = 0, looping = true } = {}) => {
    asked.n = 0;
    const x = land.mirror.riverX(z);
    layer.update({
      dt: 0.016, looping, events: [], u: { light: 1 }, budget: { flora: 1 },
      cam: { x, z, lookX: x + 10 * Math.sin(turn), lookZ: z - 10 * Math.cos(turn) },
    });
    return { asked: asked.n, stands: layer.object.children.reduce((sum, o) => sum + (o.count ?? 0), 0) };
  };
  return { at, layer, land };
}

ok('the layer asks the land for the few cells a step brings, not for the whole forest', () => {
  const { at } = forest(11);
  const whole = at(-300, { looping: false }).asked;
  assert.ok(whole > 1000, `the first planting asks ${whole} times`);
  let steps = 0;
  let most = 0;
  for (let z = -304; z > -420; z -= 4) {
    const n = at(z).asked;
    steps += n;
    most = Math.max(most, n);
  }
  assert.ok(steps > 0, 'the flight brings new cells');
  assert.ok(most < 0.2 * whole, `${most} at most in a step, ${whole} for the whole forest`);
});

ok('a new land\'s wood comes over some live frames, a still\'s at once, and a wood that stands is left until its next one is whole', () => {
  const still = forest(11).at(-300, { looping: false }).stands;
  const { at, layer, land } = forest(11);
  const come = () => {
    const stands = [];
    for (let i = 0; i < 40; i++) stands.push(at(-300).stands);
    return stands;
  };
  const first = come();
  assert.ok(first[0] > 0 && first[0] < still, `${first[0]} of ${still} in the first frame`);
  assert.ok(first.every((v, i) => i === 0 || v >= first[i - 1]), 'it only grows');
  assert.equal(first.at(-1), still, 'and is the whole wood');
  // the view swings round: every cell is a new one
  const swung = [];
  for (let i = 0; i < 40; i++) swung.push(at(-300, { turn: Math.PI }));
  const change = swung.findIndex((f) => f.stands !== still);
  assert.ok(change > 1, `another wood after ${change} frames`);
  assert.ok(swung.slice(0, change).every((f) => f.asked > 0), 'worked out meanwhile');
  assert.equal(new Set(swung.slice(change).map((f) => f.stands)).size, 1, 'and there in one frame');
  // another land: nothing of the old wood is left on it
  land.mirror = createTerrain(12);
  layer.build(12);
  const next = come();
  assert.ok(next[0] < next.at(-1), `${next[0]} of ${next.at(-1)} in the next land's first frame`);
  assert.equal(next.at(-1), forest(12).at(-300, { looping: false }).stands);
});

console.log(`${n} passed`);
