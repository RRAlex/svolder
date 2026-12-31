/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's land types and drift (themes/voidgarden/layers/land.js,
// land-morph.js): every land type is reachable and drawn per seed and per world; each shapes the
// height as it should (art modes only the colour); the drift's knobs are a pure function of the seed
// and the song's moments, applied one quantum at a time and only when the cache has settled; the
// ground under a drift never rises into the camera; the walls take a palette hue per section; the
// crossfeed cue reaches the land; `?vg-debug=land:<type>` and `morph:1`. Run: node voidgarden-land-types.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { quiet } from './fixtures/stand-ins.mjs';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import {
  ARCHETYPES, LANDS, RIPPLE, archOfWord, createTerrain, formOfWord, landLayer, landOfWord, rippleBand,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { CELL_CLEAR } from '../../../bins/svolderd/web/themes/voidgarden/layers/land-types.js';
import {
  ARCH_WORDS, FORCED_S, LAND_WORDS, MORPH_AMOUNT, MORPH_GAP_S, MORPH_Q, MORPH_STEP_QUANTA, askedArch, askedLand, askedRipple, createMorph, createWall, leanOf,
  targetOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/land-morph.js';
import { kindsOf } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const here = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const WORLDS = 24;

/** Heights of `t` on a grid down its flight, for comparing two terrains. */
const sample = (t, oct = 5) => {
  const out = [];
  for (let m = 1; m < 4; m++) {
    for (let k = -300; k <= 300; k += 75) {
      const z = -m * 1800 + k;
      for (let dx = -120; dx <= 120; dx += 30) out.push(t.height(t.riverX(z) + dx, z, oct));
    }
  }
  return out;
};
const meanDiff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

ok('the land table and the debug words agree, one per type', () => {
  assert.equal(LANDS.length, 18);
  assert.deepEqual(LANDS.map((l) => l.word), [...LAND_WORDS]);
  LAND_WORDS.forEach((w, i) => assert.equal(landOfWord(w), i));
  assert.equal(landOfWord('nope'), -1);
});

ok('every land type is reachable from the seeds, and plain is the common one', () => {
  const seen = new Array(LANDS.length).fill(0);
  for (let seed = 0; seed < 120; seed++) {
    const t = createTerrain(seed);
    for (let m = 0; m < WORLDS; m++) seen[t.entry(m).land]++;
  }
  seen.forEach((c, id) => assert.ok(c > 60, `land ${LANDS[id].name}: ${c}`));
  assert.ok(seen[0] > seen[1] * 2, 'plain is drawn three times as often as one other type');
});

ok('a land type is a function of the seed and the world: the same seed draws the same chain', () => {
  const chain = (seed) => Array.from({ length: WORLDS }, (_, m) => createTerrain(seed).entry(m).land);
  for (const seed of [1, 7, 33, 4242]) assert.deepEqual(chain(seed), chain(seed));
  const distinct = new Set();
  for (let seed = 0; seed < 40; seed++) distinct.add(chain(seed).join(','));
  assert.ok(distinct.size >= 38, `${distinct.size} different chains over 40 seeds`);
  // the archetypes the bag draws are untouched by the land stream
  const a = createTerrain(9);
  const b = createTerrain(9, { lands: false });
  for (let m = 0; m < 12; m++) {
    assert.equal(a.entry(m).archBase, b.entry(m).arch);
    assert.equal(a.entry(m).floraBase, b.entry(m).floraBase);
  }
  // no non-plain type twice in a row
  for (let seed = 0; seed < 60; seed++) {
    const t = createTerrain(seed);
    for (let m = 2; m < WORLDS; m++) {
      const [p, q] = [t.entry(m - 1).land, t.entry(m).land];
      assert.ok(q === 0 || p !== q, `seed ${seed} world ${m}: ${LANDS[q].name} twice`);
    }
  }
});

ok('forceLand keeps one type in every world (the debug word)', () => {
  for (let id = 0; id < LANDS.length; id++) {
    const t = createTerrain(5, { forceLand: id });
    for (let m = 0; m < 8; m++) assert.equal(t.entry(m).land, id);
    assert.equal(t.entry(3).landName, LANDS[id].name);
  }
});

ok('each shape type changes the ground, an art mode leaves the height alone and sets its colour weight', () => {
  const heights = {};
  for (const seed of [3, 11, 20]) {
    const plain = sample(createTerrain(seed, { forceLand: 0 }));
    LANDS.forEach((L, id) => {
      const mine = sample(createTerrain(seed, { forceLand: id }));
      assert.ok(mine.every(Number.isFinite), `${L.name} finite`);
      assert.ok(Math.min(...mine) > -20 && Math.max(...mine) < 120, `${L.name} in range: ${Math.min(...mine)} ${Math.max(...mine)}`);
      heights[L.word] = Math.max(heights[L.word] ?? 0, meanDiff(mine, plain));
    });
  }
  for (const w of ['dunes', 'terraces', 'canyon', 'ice', 'islands', 'blocks']) {
    assert.ok(heights[w] > 0.4, `${w} reshapes the height: ${heights[w]}`);
  }
  for (const w of ['wire', 'contour', 'glyph']) assert.equal(heights[w], 0, `${w} is colour only`);
  const e = (word) => createTerrain(1, { forceLand: landOfWord(word) }).entry(2);
  assert.deepEqual(e('wire').m, [1, 0, 0, 0]);
  assert.deepEqual(e('contour').m, [0, 1, 0, 0]);
  assert.deepEqual(e('glyph').m, [0, 0, 1, 0]);
  assert.deepEqual(e('blocks').d, [0, 0, 0, 1]);
  assert.deepEqual(e('islands').d, [0, 0, 1, 0]);
});

ok('blocks step in squares and islands rise from the water as plateaus', () => {
  const t = createTerrain(5, { forceLand: landOfWord('blocks') });
  const z0 = -3 * 1800 + 400;
  // two points in one 2.37-unit cell, away from the river, read the same height (to a block step)
  let same = 0;
  let pairs = 0;
  for (let i = 0; i < 60; i++) {
    const z = z0 + Math.floor(i / 6) * 7.7;
    const cx = t.riverX(z) + 70 + (i % 6) * 17.3;
    const x = (Math.floor(cx / 2.37) + 0.5) * 2.37;
    const zc = (Math.floor(z / 2.37) + 0.5) * 2.37;
    const a = t.height(x - 0.9, zc - 0.9, 5);
    const b = t.height(x + 0.9, zc + 0.9, 5);
    assert.ok(Math.abs(a - b) <= 1.2 + 1e-9, `a cell is flat to one block step: ${a} ${b}`);
    pairs++;
    if (a === b) same++;
  }
  assert.ok(same > pairs * 0.7, `${same} of ${pairs} cells are flat`);
  const isle = createTerrain(5, { forceLand: landOfWord('islands') });
  const hs = sample(isle);
  assert.ok(Math.max(...hs) > 14, `an island stands high: ${Math.max(...hs)}`);
  assert.ok(hs.filter((v) => v < 0.3).length > hs.length * 0.2, 'and water lies round them');
});

const NEW_WORDS = ['crater', 'crystal', 'coral', 'lava', 'salt', 'city', 'voxel', 'ribbon'];
const OLD_COUNT = 10;

ok('old seeds keep their old picks: the old stream is untouched, new types only substitute', () => {
  const chain = (seed, opt) => {
    const t = createTerrain(seed, opt);
    return Array.from({ length: 40 }, (_, m) => t.entry(m).land);
  };
  const old = [];
  for (let s = 0; s < 40; s++) old.push(chain(s, { newTypes: false }).join(','));
  // the digest of the picks of seeds 0..39 as the ten-type table drew them
  assert.equal(createHash('sha256').update(old.join('|')).digest('hex').slice(0, 16), 'fc37b9e69f7581b6');
  let kept = 0;
  let swapped = 0;
  for (let s = 0; s < 40; s++) {
    const now = chain(s, {});
    const was = chain(s, { newTypes: false });
    now.forEach((id, m) => {
      if (id < OLD_COUNT) { assert.equal(id, was[m], `seed ${s} world ${m} keeps its pick`); kept++; } else swapped++;
    });
  }
  assert.ok(kept > 600 && swapped > 400, `${kept} kept, ${swapped} new`);
});

ok('the archetypes 10 -> 16: the ten are drawn as before, a world takes a later one from a stream of its own', () => {
  assert.equal(ARCHETYPES.length, 16);
  const rows = (seed, opt) => {
    const t = createTerrain(seed, opt);
    return Array.from({ length: 40 }, (_, m) => t.entry(m));
  };
  // the digest of seeds 0..39's archetypes, coast sides and flora as the ten archetypes drew them
  const old = [];
  for (let s = 0; s < 40; s++) {
    old.push(rows(s, { newTypes: false }).map((e) => `${e.arch}${e.b[1]}${e.flora}`).join(','));
  }
  assert.equal(createHash('sha256').update(old.join('|')).digest('hex').slice(0, 16), 'd6f99049f0f8e58a');
  const seen = new Array(ARCHETYPES.length).fill(0);
  for (let s = 0; s < 120; s++) {
    const now = rows(s, {});
    const was = rows(s, { newTypes: false });
    now.forEach((e, m) => {
      seen[e.arch]++;
      assert.equal(e.archBase, was[m].arch, `seed ${s} world ${m}: the bag's pick`);
      assert.equal(e.flora, was[m].flora, `seed ${s} world ${m}: the flora`);
      if (e.arch < 10) assert.deepEqual([e.arch, e.b[1]], [was[m].arch, was[m].b[1]], `seed ${s} world ${m} kept`);
      else assert.ok(['a', 'b', 'c'].every((k) => e[k].every(Number.isFinite)), 'a later row');
      if (m >= 2) assert.notEqual(e.arch, now[m - 1].arch, `seed ${s} world ${m}: one archetype twice`);
    });
    assert.equal(now[0].arch, now[1].arch, 'the first two entries are one world');
  }
  seen.forEach((c, id) => assert.ok(c > 150, `archetype ${ARCHETYPES[id].name}: ${c}`));
  const names = new Set();
  for (let s = 0; s < 400; s++) names.add(kindsOf(s).archetype);
  for (const A of ARCHETYPES.slice(10)) assert.ok(names.has(A.name), `kindsOf sees ${A.name}`);
  // each later row is a row of the terms there are: the same four numbers in a, b and c, in the ranges the
  // ten span (no new term, no new cost)
  for (const A of ARCHETYPES.slice(10)) {
    for (const k of ['a', 'b', 'c']) {
      assert.equal(A[k].length, 4);
      A[k].forEach((v, i) => {
        const span = ARCHETYPES.slice(0, 10).map((o) => o[k][i]);
        assert.ok(v >= Math.min(...span) && v <= Math.max(...span), `${A.name} ${k}${i} ${v}`);
      });
    }
  }
});

ok('the new land words exist in order after the old ten, and kindsOf names them', () => {
  assert.deepEqual([...LAND_WORDS].slice(OLD_COUNT), NEW_WORDS);
  const names = new Set();
  for (let s = 0; s < 400; s++) names.add(kindsOf(s).land);
  for (const w of NEW_WORDS) assert.ok(names.has(LANDS[landOfWord(w)].name), `kindsOf sees ${w}`);
});

ok('each new type shapes the ground in its own way', () => {
  // on the river-follow form (the valley's walls): on plains the cell types fade at the plains' wall height (a
  // look-run item), so their shapes are measured where they stand in full
  const stats = (word, seed = 3) => {
    const t = createTerrain(seed, { forceForm: 0, forceLand: landOfWord(word) });
    const hs = [];
    for (let m = 1; m < 4; m++) for (let k = -400; k <= 400; k += 4) {
      const z = -m * 1800 + k;
      for (let dx = 60; dx <= 260; dx += 5) hs.push(t.height(t.riverX(z) + dx, z, 5));
    }
    return hs;
  };
  const plain = stats('plain');
  const lo = (a) => Math.min(...a);
  const hi = (a) => Math.max(...a);
  const sd = (a) => {
    const m = a.reduce((x, y) => x + y, 0) / a.length;
    return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length);
  };
  for (const w of NEW_WORDS) {
    const hs = stats(w);
    assert.ok(hs.every(Number.isFinite), `${w} finite`);
    assert.ok(lo(hs) > -20 && hi(hs) < 120, `${w} in range ${lo(hs)} ${hi(hs)}`);
    assert.ok(meanDiff(hs, plain) > 0.4, `${w} reshapes the height: ${meanDiff(hs, plain)}`);
  }
  assert.ok(Math.min(...stats('crater').map((v, i) => v - plain[i])) < -5, 'craters cut bowls');
  assert.ok(Math.max(...stats('crystal').map((v, i) => v - plain[i])) > 8, 'crystals spike above the ground');
  assert.ok(Math.max(...stats('coral').map((v, i) => v - plain[i])) > 3, 'coral domes rise above the ground');
  assert.ok(sd(stats('salt')) < sd(plain) * 0.6, 'salt flats are flat');
  assert.ok(sd(stats('lava')) < sd(plain) * 0.8, 'lava fields are flat plates');
  assert.ok(sd(stats('ribbon')) > 1, 'ribbons ripple');
  // a city block is flat on top: two points of one cell away from the streets read the same height
  const city = createTerrain(5, { forceLand: landOfWord('city') });
  let flat = 0;
  for (let i = 0; i < 80; i++) {
    const z = -3 * 1800 + 400 + i * 3.7;
    const x = city.riverX(z) + 90 + (i % 7) * 11.3;
    const sz = city.params.ter2[2];
    const cx = (Math.floor(x / 7.7 + sz * 0.37) + 0.5 - sz * 0.37) * 7.7;
    const cz = (Math.floor(z / 7.7 + sz * 0.53) + 0.5 - sz * 0.53) * 7.7;
    if (Math.abs(city.height(cx - 1, cz - 1, 5) - city.height(cx + 1, cz + 1, 5)) < 1e-6) flat++;
  }
  assert.ok(flat > 50, `city blocks are flat on top: ${flat} of 80`);
});

ok('each new type reads as its own land: over half the look\'s view moves by over a unit from plain', () => {
  // on the river-follow form, as the case above (seeds 7 and 3 draw plains, where the cell types fade)
  for (const seed of [7, 3]) {
    const plain = createTerrain(seed, { forceForm: 0, forceLand: 0 });
    for (const w of NEW_WORDS) {
      const t = createTerrain(seed, { forceForm: 0, forceLand: landOfWord(w) });
      let n = 0;
      let moved = 0;
      // the view of the look's camera: a world's middle, 120 units either side of the river
      for (let z = -1500; z <= -1230; z += 3) {
        for (let dx = -120; dx <= 120; dx += 3) {
          const x = t.riverX(z) + dx;
          n++;
          if (Math.abs(t.height(x, z, 5) - plain.height(x, z, 5)) > 1) moved++;
        }
      }
      assert.ok(moved / n > 0.5, `seed ${seed} ${w}: ${((moved / n) * 100).toFixed(0)} % moved`);
    }
  }
});

ok('no cell stands by the flight line, where the camera passes; they stand in full away from it', () => {
  // the flight line leaves the river on the offset and away forms: the cells clear the line, not the channel
  for (const form of ['follow', 'offset', 'away']) {
    for (const w of NEW_WORDS) {
      const forceForm = formOfWord(form);
      const t = createTerrain(4, { forceForm, forceLand: landOfWord(w) });
      const plain = createTerrain(4, { forceForm, forceLand: 0 });
      let near = 0;
      let far = 0;
      for (let z = -3000; z <= -1000; z += 2.5) {
        for (const dx of [-CELL_CLEAR[0], -CELL_CLEAR[0] / 2, 0, CELL_CLEAR[0] / 2, CELL_CLEAR[0]]) {
          const x = t.flightX(z) + dx;
          near = Math.max(near, Math.abs(t.height(x, z, 5) - plain.height(x, z, 5)));
        }
        const x = t.flightX(z) + 80;
        far = Math.max(far, Math.abs(t.height(x, z, 5) - plain.height(x, z, 5)));
      }
      assert.ok(near < 1e-9, `${form} ${w}: nothing within ${CELL_CLEAR[0]} units of the line: ${near}`);
      assert.ok(far > 2, `${form} ${w}: the cells stand away from it: ${far}`);
    }
  }
});

// ---------------------------------------------------------------- the cost
// real three nodes on a renderer that records each pass: the cache's drawing and its target
const T = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js');
const S = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.tsl.js');
const { terrainNodes } = await import('../../../bins/svolderd/web/themes/voidgarden/layers/land.js');
const { createLandCache } = await import('../../../bins/svolderd/web/themes/voidgarden/layers/land-cache.js');
const { shading } = await import('../../../bins/svolderd/web/themes/voidgarden/layers/sky.js');

const recorded = () => {
  const passes = [];
  let target = null;
  let layer = 0;
  const renderer = {
    autoClear: true,
    backend: {},
    getRenderTarget: () => target,
    setRenderTarget: (rt, at = 0) => { target = rt; layer = at; },
    render: (mesh) => passes.push({ mesh, target, layer, at: `${target.viewport.x} ${target.viewport.y}`, size: target.viewport.z * target.viewport.w }),
  };
  const ctx = { T, S, gpu: { renderer }, caps: { tier: 'webgpu', floatTargets: true }, u: {} };
  ctx.lib = { uniformBlock: () => ({}) };
  const nodes = terrainNodes(ctx);
  return { cache: createLandCache(ctx, nodes, shading(ctx)), passes, nodes };
};
/** Whether level `L`'s four worlds hold a cell type (what its drawing must then take). */
const cellsIn = (L) => L.worlds.some((w) => ['e', 'f'].some((k) => {
  const v = w[k];
  return v.x + v.y + v.z + v.w > 0;
}));

ok('the cache draws a level with the cell block only while one of its four worlds has a cell type', () => {
  const fly = (terrain, z0, frames) => {
    const { cache, passes } = recorded();
    const variants = { cells: 0, plain: 0 };
    for (let f = 0; f <= frames; f++) {
      const z = z0 - f * 9;
      passes.length = 0;
      cache.update({ cam: { x: terrain.riverX(z), y: 9, z, lookX: terrain.riverX(z), lookY: 4, lookZ: z - 34 } },
        terrain);
      for (const p of passes) {
        if (p.size === 1) continue;
        const L = cache.levels[p.layer];
        assert.equal(p.mesh.userData.cells, cellsIn(L), `level ${L.k} at z ${z}`);
        variants[p.mesh.userData.cells ? 'cells' : 'plain']++;
      }
    }
    return variants;
  };
  const plain = fly(createTerrain(7, { newTypes: false }), -100, 120);
  assert.ok(plain.plain > 0 && plain.cells === 0, `no cell world, no cell block: ${JSON.stringify(plain)}`);
  const crystal = fly(createTerrain(7, { forceLand: landOfWord('crystal') }), -100, 60);
  assert.ok(crystal.cells > 0 && crystal.plain === 0, `crystal: ${JSON.stringify(crystal)}`);
  // a seed of both: across its flips both drawings serve
  const mixed = fly(createTerrain(7), -100, 900);
  assert.ok(mixed.cells > 0 && mixed.plain > 0, `seed 7: ${JSON.stringify(mixed)}`);
});

ok('the cache is keyed on the chain of worlds: another chain of a seed is drawn anew, a rebuild kept', () => {
  const { cache } = recorded();
  const at = (t) => ({ cam: { x: t.riverX(-1200), y: 9, z: -1200, lookX: t.riverX(-1234), lookY: 4, lookZ: -1234 } });
  const plain = createTerrain(7, { forceLand: 0 });
  cache.update(at(plain), plain);
  const s0 = cache.stats().sync;
  cache.update(at(plain), createTerrain(7, { forceLand: 0 }));
  assert.equal(cache.stats().sync, s0, 'a rebuilt terrain of the same chain keeps its tiles');
  const crystal = createTerrain(7, { forceLand: landOfWord('crystal') });
  cache.update(at(crystal), crystal);
  assert.equal(cache.stats().sync, s0 + 5, 'another chain of the seed: every level drawn anew');
  // another ground form of the seed moves the channel and the dry valley: its tiles are its own
  const away = createTerrain(7, { forceForm: formOfWord('away'), forceLand: landOfWord('crystal') });
  assert.notEqual(away.key, crystal.key);
  cache.update(at(away), away);
  assert.equal(cache.stats().sync, s0 + 10, 'another form of the seed: every level drawn anew');
});

ok('both drawings are drawn once when the land is built (their shaders compile then, not at a flip)', () => {
  const { cache, passes } = recorded();
  const t = createTerrain(7, { newTypes: false });
  cache.update({ cam: { x: t.riverX(-100), y: 9, z: -100, lookX: t.riverX(-100), lookY: 4, lookZ: -134 } }, t);
  const warm = passes.filter((p) => p.size === 1).map((p) => p.mesh.userData.cells);
  assert.deepEqual(warm.sort(), [false, true]);
  assert.equal(new Set(passes.map((p) => p.mesh)).size, 2, 'the five levels are drawn by the same two');
});

ok('a rectangle of tiles is one pass into the level\'s layer of the three textures', () => {
  const { cache, passes } = recorded();
  const t = createTerrain(7, { newTypes: false });
  let drawn = 0;
  const layers = new Set();
  for (let z = -100; z > -400; z -= 9) {
    passes.length = 0;
    cache.update({ cam: { x: t.riverX(z), y: 9, z, lookX: t.riverX(z), lookY: 4, lookZ: z - 34 } }, t);
    const seen = passes.filter((p) => p.size > 1).map((p) => `${p.layer} ${p.at}`);
    assert.ok(passes.every((p) => p.target === cache.target), 'one target for the five levels');
    for (const p of passes) if (p.size > 1) layers.add(p.layer);
    assert.equal(new Set(seen).size, seen.length, `each rectangle once at z ${z}`);
    drawn += seen.length;
  }
  assert.ok(drawn > 30, `${drawn} rectangles`);
  assert.deepEqual([...layers].sort(), cache.levels.map((L) => L.k), 'every level draws, each into its own layer');
  assert.equal(cache.target.textures.length, 3);
  for (const t of cache.target.textures) assert.ok(t.isArrayTexture && t.image.depth === cache.levels.length, 'a layer a level');
});

ok('the ring vertices\' low height and the cloud sea read the terrain without the cell block', () => {
  const { nodes } = recorded();
  assert.notEqual(nodes.height(3, { cells: false }), nodes.height(3), 'two functions');
  assert.equal(nodes.height(3, { cells: false }), nodes.height(3, { cells: false }), 'each built once');
  assert.equal(nodes.height(3), nodes.height(3));
  const strip = (rel) => here(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const land = strip('../../../bins/svolderd/web/themes/voidgarden/layers/land.js');
  assert.match(land, /const hLow = nodes\.height\(3, \{ cells: false \}\)/);
  assert.match(strip('../../../bins/svolderd/web/themes/voidgarden/worlds/sky.js'),
    /const hLow = ctx\.land\.nodes\.height\(3, \{ cells: false \}\)/);
  // the mirror's shapes make no function per call
  const shaped = land.slice(land.indexOf('function shaped('), land.indexOf('function blendAt('));
  assert.ok(shaped.length > 100 && !/=>/.test(shaped), 'no closure in the mirror\'s shaped()');
});

// ---------------------------------------------------------------- the drift
const events = (...types) => types.map((type) => ({ type }));

/** A song's moments as the director gives them: the sections in turn, a morph event now and then. */
const song = (seed, secs, { settled = () => true, calm = false } = {}) => {
  const m = createMorph(seed);
  const sections = ['intro', 'build', 'drop', 'break', 'drop', 'outro'];
  const trace = [];
  let t = 0;
  for (let i = 0; i < secs * 30; i++) {
    const section = sections[Math.floor(t / 20) % sections.length];
    const ev = i % 300 === 150 ? events('morph') : [];
    const moved = m.step(1 / 30, { section, events: ev, calm, settled: settled(i) });
    t += 1 / 30;
    trace.push({ moved, applied: m.applied.slice(), v: m.v.slice() });
  }
  return { m, trace };
};

ok('the drift is a pure function of the seed and the moments: the same song twice, a different seed differs', () => {
  const a = song(7, 120).trace.map((x) => x.applied.join());
  const b = song(7, 120).trace.map((x) => x.applied.join());
  assert.deepEqual(a, b);
  const c = song(8, 120).trace.map((x) => x.applied.join());
  assert.notDeepEqual(a, c);
  assert.deepEqual(leanOf(3), leanOf(3));
  assert.notDeepEqual(leanOf(3), leanOf(4));
  // the knobs differ per song in kind, not only in size: the favourite knob is the song's
  const favourites = new Set();
  for (let seed = 0; seed < 30; seed++) {
    const lean = leanOf(seed);
    favourites.add(lean.indexOf(Math.max(...lean.slice(0, 3))));
  }
  assert.equal(favourites.size, 3, 'ridge songs, flood songs and terrace songs');
});

ok('no knob moves without a moment, and no fixed bar clock sets one: the first section is no moment', () => {
  const m = createMorph(7);
  for (let i = 0; i < 900; i++) m.step(1 / 30, { section: 'build', events: [] });
  assert.deepEqual(m.applied, [0, 0, 0, 0]);
  assert.equal(m.moments, 0);
  m.step(1 / 30, { section: 'drop', events: [] });
  assert.equal(m.moments, 1, 'a new section is a moment');
  m.step(1 / 30, { section: 'drop', events: events('morph') });
  assert.equal(m.moments, 2, 'and so is a morph event');
  m.step(1 / 30, { section: 'drop', events: events('beat', 'kick', 'peak') });
  assert.equal(m.moments, 2, 'a beat, a kick or a peak is not');
  // the moments' times are the song's: two songs with different events move at different times
  const when = (evAt) => {
    const mm = createMorph(5);
    const at = [];
    for (let i = 0; i < 600; i++) {
      const before = mm.moments;
      mm.step(1 / 30, { section: 'build', events: i === evAt ? events('morph') : [] });
      if (mm.moments !== before) at.push(i);
    }
    return at;
  };
  assert.deepEqual(when(100), [100]);
  assert.deepEqual(when(333), [333]);
});

ok('the applied knobs move a few quanta at a time, a quantum a gap, and only while the cache is settled', () => {
  const { trace } = song(11, 200);
  let last = [0, 0, 0, 0];
  let moves = 0;
  let lastMove = -99;
  trace.forEach((x, i) => {
    x.applied.forEach((v, k) => {
      assert.ok(Math.abs(v - last[k]) <= MORPH_STEP_QUANTA / MORPH_Q + 1e-12, `step ${i} knob ${k}`);
      assert.ok(Math.abs(v * MORPH_Q - Math.round(v * MORPH_Q)) < 1e-9, 'rounded to 1 / Q');
    });
    if (x.moved) {
      assert.ok((i - lastMove) / 30 >= MORPH_GAP_S - 1e-9, `gap at ${i}: ${(i - lastMove) / 30}`);
      lastMove = i;
      moves++;
    }
    last = x.applied;
  });
  assert.ok(moves > 20, `it does move: ${moves}`);
  // an unsettled cache applies nothing, however long
  const held = song(11, 200, { settled: () => false });
  assert.ok(held.trace.every((x) => !x.moved && x.applied.every((v) => v === 0)));
  // the cost bound: at most one quantum per gap, so the tiles redrawn per second are bounded
  assert.ok(moves <= Math.ceil(200 / MORPH_GAP_S), `${moves} moves in 200 s`);
});

ok('the drift is slow: the continuous knobs follow with a time constant of seconds, Calm asks a third', () => {
  const m = createMorph(7);
  m.step(1 / 30, { section: 'build' });
  m.step(1 / 30, { section: 'drop', events: [] });
  const goal = m.target.slice();
  assert.ok(Math.max(...goal) > 0.1, 'a drop asks for something');
  for (let i = 0; i < 30; i++) m.step(1 / 30, { section: 'drop' });
  const k = Math.max(...m.v) / Math.max(...goal);
  assert.ok(k < 0.2 && k > 0, `after a second it is ${k} of the way`);
  const full = targetOf(7, 3, 'drop', leanOf(7), false);
  const calm = targetOf(7, 3, 'drop', leanOf(7), true);
  full.forEach((v, i) => assert.ok(Math.abs(calm[i] - v * 0.35) < 1e-12));
});

ok('a section\'s lean: a drop raises ridges, a break floods', () => {
  let ridge = 0;
  let flood = 0;
  for (let seed = 0; seed < 60; seed++) {
    const lean = leanOf(seed);
    for (let k = 0; k < 8; k++) {
      ridge += targetOf(seed, k, 'drop', lean)[0] - targetOf(seed, k, 'break', lean)[0];
      flood += targetOf(seed, k, 'break', lean)[1] - targetOf(seed, k, 'drop', lean)[1];
    }
  }
  assert.ok(ridge > 0 && flood > 0);
});

ok('?vg-debug=morph:1 runs the cycle at once: every knob reaches its extreme in a few seconds', () => {
  const m = createMorph(7, { forced: true });
  const peak = [0, 0, 0, 0];
  for (let i = 0; i < 30 * FORCED_S * 4; i++) {
    m.step(1 / 30, { section: 'build' });
    m.applied.forEach((v, k) => { peak[k] = Math.max(peak[k], v); });
  }
  assert.ok(peak[0] > 0.8 && peak[1] > 0.8 && peak[2] > 0.8 && peak[3] > 0.5, peak.join());
});

ok('the terrain takes the drift: ridges rise, valleys flood, slopes step; zero is the terrain as it was', () => {
  const t = createTerrain(5, { forceLand: 0 });
  const base = sample(t);
  t.setMorph([0, 0, 0, 0]);
  assert.deepEqual(sample(t), base);
  t.setMorph([1, 0, 0, 0]);
  const up = sample(t);
  assert.ok(up.every((v, i) => v >= base[i] - 1e-9), 'ridges only raise');
  assert.ok(Math.max(...up.map((v, i) => v - base[i])) > 3, 'and they do');
  assert.ok(Math.max(...up.map((v, i) => v - base[i])) <= MORPH_AMOUNT.ridge + 1e-9, 'by at most the knob\'s reach');
  t.setMorph([0, 1, 0, 0]);
  const down = sample(t);
  assert.ok(down.every((v, i) => v <= base[i] + 1e-9) && down.some((v, i) => v < base[i] - 2), 'a flood only lowers');
  t.setMorph([0, 0, 1, 0]);
  const step = sample(t);
  assert.ok(step.some((v, i) => Math.abs(v - base[i]) > 0.5), 'steps change the slopes');
  t.setMorph([1, 0, 0, 0]);
  const k1 = t.morph.key;
  t.setMorph([1, 0, 0, 1]);
  assert.notEqual(t.morph.key, k1, 'the key follows the knobs');
  t.setMorph([0.5001, 0, 0, 0]);
  const k2 = t.morph.key;
  t.setMorph([0.5, 0, 0, 0]);
  assert.equal(t.morph.key, k2, 'rounded to 1 / Q, the same knobs are the same key');
  assert.deepEqual(t.morph.v.slice(), [0.5, 0, 0, 0]);
});

ok('one quantum of the drift moves the ground by a fraction of a unit (tiles a quantum apart meet without a crack)', () => {
  let worst = 0;
  for (const seed of [2, 9, 17]) {
    for (const id of [0, landOfWord('dunes'), landOfWord('islands')]) {
      const t = createTerrain(seed, { forceLand: id });
      for (const knob of [0, 1, 2, 3]) {
        const at = [knob === 3 ? 1 : 0, 0, 0, 0];
        at[knob] = knob === 3 ? 0.5 : 0.5;
        t.setMorph(at);
        const a = sample(t);
        at[knob] += 1 / MORPH_Q;
        t.setMorph(at);
        const b = sample(t);
        worst = Math.max(worst, ...a.map((v, i) => Math.abs(v - b[i])));
      }
    }
  }
  if (process.env.VG_NUMBERS) console.log('worst one-quantum step', worst);
  assert.ok(worst < 0.5, `a quantum moves the ground by ${worst}`);
});

ok('a drift never lifts ground into the camera: the flight keeps its clearance over every land type, drift at its worst and ramping', () => {
  const worst = { under: 99, wall: -99 };
  let flown = 0;
  for (const [seed, id] of [[1, 0], [2, 1], [3, 4], [4, 5], [5, 8], [6, 2], [7, 3], [8, 0], [9, 5], [10, 1]]) {
    for (const ramp of [false, true]) {
      const terrain = createTerrain(seed, { forceLand: id });
      const rig = createRig({ seed });
      const drive = createMorph(seed, { forced: true });
      if (!ramp) terrain.setMorph([1, 0.4, 0.6, 0.5]);
      for (let i = 0; i < 30 * 40; i++) {
        // the music's drift at its fastest: a quantum every 0.1 s, the forced cycle
        if (ramp && drive.step(1 / 30, { section: 'drop', settled: true })) terrain.setMorph(drive.applied);
        rig.step(1 / 30, { motion: 'full', aspect: 1.6, terrain, features: { loud: 0.6 }, cues: { volume: 0.5 } });
        const c = rig.cam;
        assert.ok(Number.isFinite(c.x + c.y + c.z), `finite, seed ${seed}`);
        worst.under = Math.min(worst.under, c.y - Math.max(terrain.height(c.x, c.z), 0));
        for (const [ox, oz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
          worst.wall = Math.max(worst.wall, Math.max(terrain.height(c.x + ox, c.z + oz), 0) - c.y);
        }
        flown++;
      }
    }
  }
  if (process.env.VG_NUMBERS) console.log(JSON.stringify(worst), flown);
  assert.ok(worst.under >= 1.3 - 1e-6, `never under the ground: ${worst.under}`);
  assert.ok(worst.wall <= 0.5, `no ground above the camera within 3 units: ${worst.wall}`);
});

// ---------------------------------------------------------------- the walls
ok('the walls take a palette hue per section: one draw a section, never close to the one before, per seed', () => {
  for (const seed of [1, 7, 90]) {
    const w = createWall(seed);
    const w2 = createWall(seed);
    const seq = [w.t];
    for (let i = 0; i < 40; i++) seq.push(w.next());
    const seq2 = [w2.t];
    for (let i = 0; i < 40; i++) seq2.push(w2.next());
    assert.deepEqual(seq, seq2, 'pure');
    for (let i = 1; i < seq.length; i++) assert.ok(Math.abs(seq[i] - seq[i - 1]) >= 0.25, `seed ${seed} section ${i}`);
    assert.ok(new Set(seq).size >= 4, `the whole span is used: ${[...new Set(seq)]}`);
    assert.ok(seq.every((t) => t >= 0 && t <= 1));
  }
  assert.notDeepEqual(
    Array.from({ length: 8 }, () => 0).map((_, i) => createWall(1).next() + i),
    Array.from({ length: 8 }, () => 0).map((_, i) => createWall(2).next() + i),
    'seeds differ',
  );
  const src = here('../../../bins/svolderd/web/themes/voidgarden/layers/land.js');
  assert.ok(/wall\.next\(\)/.test(src) && /wallC\.mul\(0\.34\)/.test(src), 'the cliff colour reads the section\'s hue');
});

// ---------------------------------------------------------------- the crossfeed cue
ok('u.cross reaches the land: a mist along the river on crossfeed, and the uniform stays uploaded', () => {
  const src = here('../../../bins/svolderd/web/themes/voidgarden/layers/land.js');
  assert.ok(/u\.cross/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'the land reads u.cross');
  const rig = createRig({ seed: 1 });
  for (let i = 0; i < 90; i++) rig.step(1 / 30, { motion: 'full', cues: { cross: true } });
  assert.ok(rig.u.cross > 0.9, `the cue eases in: ${rig.u.cross}`);
  for (let i = 0; i < 150; i++) rig.step(1 / 30, { motion: 'full', cues: { cross: false } });
  assert.ok(rig.u.cross < 0.02, 'and out');
});

// ---------------------------------------------------------------- the debug words
ok('?vg-debug=land:<type> and morph:1 are words of the address', () => {
  assert.deepEqual(debugOf('?vg-debug=land:dunes,morph:1').unknown, []);
  assert.deepEqual(askedLand('?vg-debug=land:dunes,morph:1'), { land: 'dunes', morph: true });
  for (const w of LAND_WORDS) assert.equal(askedLand(`?vg-debug=land:${w}`).land, w);
  assert.deepEqual(debugOf('?vg-debug=land:swamp').unknown, ['land:swamp']);
  assert.deepEqual(askedLand('?vg-debug=land:swamp'), { land: null, morph: false });
  assert.deepEqual(askedLand('?vg-debug=nosky'), { land: null, morph: false });
  assert.deepEqual(askedLand(''), { land: null, morph: false });
  assert.equal(debugOf(''), null);
});

ok('?vg-debug=arch:<name> keeps one of the sixteen archetypes in every world, the seed\'s other draws kept', () => {
  assert.equal(ARCH_WORDS.length, ARCHETYPES.length);
  assert.equal(new Set(ARCH_WORDS).size, ARCH_WORDS.length);
  for (const [id, w] of ARCH_WORDS.entries()) {
    assert.deepEqual(debugOf(`?vg-debug=arch:${w}`).unknown, [], w);
    assert.equal(askedArch(`?vg-debug=arch:${w},land:dunes`), w);
    assert.equal(archOfWord(w), id);
    for (const seed of [7, 3]) {
      const t = createTerrain(seed, { forceArch: id });
      const free = createTerrain(seed);
      for (let m = 0; m < 24; m++) {
        assert.equal(t.entry(m).arch, id, `${w} seed ${seed} world ${m}`);
        assert.equal(t.entry(m).name, ARCHETYPES[id].name);
        assert.equal(t.entry(m).land, free.entry(m).land, `${w}: the land types are the seed's`);
        assert.equal(t.entry(m).flora, free.entry(m).flora, `${w}: the trees are the seed's`);
      }
      assert.notEqual(t.key, free.key, 'the forced archetype has tiles of its own');
    }
  }
  assert.deepEqual(debugOf('?vg-debug=arch:swamp').unknown, ['arch:swamp']);
  assert.equal(askedArch('?vg-debug=arch:swamp'), null);
  assert.equal(askedArch(''), null);
});

// the kick's light band over the ground: the numbers before (the 0.45 tuning) and after, on a camera 6 units up looking down the flight
const RIPPLE_BASE = Object.freeze({ height: 1, speed: 48, grow: 6, width: 2.5, decay: 1.6, fade: [150, 40] });
/** The band's peak strength and the share of the frame it lights over one kick's life (a strength-1 kick, the place 22 ahead). */
const rippleStats = (K) => {
  let peak = 0;
  let lit = 0;
  let all = 0;
  const cam = [0, 6];
  for (let age = 0.05; age <= 1.5; age += 0.05) {
    for (let z = 4; z <= 160; z += 2) {
      for (let x = -80; x <= 80; x += 4) {
        const kd = Math.hypot(x, z - 22);
        const dist = Math.hypot(x, z, cam[1]);
        const b = rippleBand(kd, age, K.height, dist, K);
        peak = Math.max(peak, b);
        const weight = 1 / (z * z);
        all += weight;
        if (b > 0.04) lit += weight;
      }
    }
  }
  return { peak, share: lit / all };
};
ok('the_kick_ripple_is_about_half_as_high_and_takes_less_of_the_frame', () => {
  const before = rippleStats(RIPPLE_BASE);
  const after = rippleStats(RIPPLE);
  console.log(`  ripple peak ${before.peak.toFixed(3)} -> ${after.peak.toFixed(3)}, share of the frame lit ${before.share.toFixed(4)} -> ${after.share.toFixed(4)}`);
  assert.ok(Math.abs(after.peak / before.peak - 0.5) < 0.06, `the peak is about half (${(after.peak / before.peak).toFixed(2)})`);
  assert.ok(after.share < before.share * 0.6, `the lit share falls (${before.share} -> ${after.share})`);
  assert.equal(rippleBand(10, 0, 0, 20), 0, 'no strength, no band');
  const src = here('../../../bins/svolderd/web/themes/voidgarden/layers/land.js');
  assert.match(src, /\* RIPPLE\.height/, 'the kick\'s strength is scaled by RIPPLE.height');
  assert.match(src, /rip\.z\.mul\(RIPPLE\.speed\)/, 'the shader reads the same numbers');
});

/** A stand-in for the vendored namespaces: every property is the stand-in, every call returns it. */
/** A land layer built with real vectors and uniforms in the standing-in namespaces, for the address `search`; its
 * `ctx.land.light(frame)` sets the groove's uniforms. */
const grooveLayer = (search) => {
  class V4 {
    constructor(x = 0, y = 0, z = 0, w = 0) { Object.assign(this, { x, y, z, w }); }
    set(x, y, z, w) { Object.assign(this, { x, y, z, w }); return this; }
  }
  const Tp = new Proxy(quiet(), { get: (t, k) => (k === 'Vector4' ? V4 : t[k]) });
  const Sp = new Proxy(quiet(), { get: (t, k) => (k === 'uniform' ? (v) => ({ value: v }) : t[k]) });
  const was = globalThis.location;
  globalThis.location = { search };
  try {
    const ctx = { T: Tp, S: Sp, lib: quiet(), u: quiet(), sprites: quiet() };
    const layer = landLayer(ctx);
    layer.build(7);
    return ctx;
  } finally {
    if (was === undefined) delete globalThis.location; else globalThis.location = was;
  }
};
const kickFrame = (energy) => ({
  cam: { x: 0, y: 6, z: -300 }, dt: 0, u: { calm: 0 },
  director: { groove: { kick: 0, snare: 0, hat: 0, energy, bar: 0, down: 0 }, beat: 0, bpm: 120, hits: [0, 0], section: 'build' },
});
ok('?vg-debug=ripple:<age> seeds the kick\'s band at that age in a still: the band is there at the tuned height, and without the word none', () => {
  assert.deepEqual(debugOf('?vg-debug=ripple:0.15').unknown, [], 'a word of the address');
  assert.deepEqual(debugOf('?vg-debug=ripple:abc,ripple:9').unknown, ['ripple:abc', 'ripple:9']);
  assert.equal(askedRipple('?vg-debug=ripple:0.15'), 0.15);
  assert.equal(askedRipple('?vg-debug=ripple:0'), 0);
  assert.equal(askedRipple('?vg-debug=world:tunnel'), null);
  const on = grooveLayer('?vg-debug=ripple:0.15');
  on.land.light(kickFrame(0));
  const rip = on.land.groove.rip.value;
  assert.equal(rip.z, 0.15, 'the age');
  assert.ok(Math.abs(rip.w - 0.8 * RIPPLE.height) < 1e-9, `the strength (a middling kick): ${rip.w}`);
  assert.ok(Math.abs(rip.y - (-300 - 21)) < 1e-9, 'born 21 units ahead of the camera');
  on.land.light(kickFrame(0));
  assert.equal(on.land.groove.rip.value.z, 0.15, 'the age holds from frame to frame');
  assert.ok(on.land.groove.gr.value.z > 0, 'and the band is lit although the music is silent');
  // the band's height at the front, where the shader reads it: strength x the age's decay
  const front = rippleBand(0.15 * RIPPLE.speed, 0.15, rip.w, 25);
  assert.ok(Math.abs(front - rip.w * Math.exp(-0.15 * RIPPLE.decay)) < 1e-9 && front > 0.2, `band height ${front}`);
  const off = grooveLayer('');
  off.land.light(kickFrame(0));
  assert.equal(off.land.groove.rip.value.w, 0, 'without the word no band in a still');
});

{
  // the real layers over a stand-in for the card, a new section every eight seconds, at two steps of the budget
  const THEME = '../../../bins/svolderd/web/themes/voidgarden';
  const [T, S, { createLayers }, { createRig }, { bareGpu }] = await Promise.all([
    import(`${THEME}/vendor/three.webgpu.js`), import(`${THEME}/vendor/three.tsl.js`), import(`${THEME}/layers.js`), import(`${THEME}/motion.js`), import('./fixtures/bare-gpu.mjs')]);
  const drifts = (rings) => {
    const layers = createLayers(bareGpu(T, S, 'webgpu', { caps: { compute: true }, compile: () => Promise.resolve() }), { seed: 42, centre: 'sphere' });
    const { ctx } = layers;
    ctx.drawn = true;
    layers.build(42, 'ground');
    const rig = createRig({ seed: 42 });
    let steps = 0;
    let was = '';
    for (let i = 1; i <= 24 * 30; i++) {
      const section = ['build', 'drop', 'break'][Math.floor(i / 240) % 3];
      const director = { seed: 42, beat: i / 15, bpm: 120, section, groove: { energy: 0.7 } };
      rig.step(1 / 30, { motion: 'full', features: { loud: 0.5, bass: 0.5 }, cues: {}, director, events: [], aspect: 16 / 9, terrain: ctx.terrain });
      layers.update({
        t: i / 30, dt: 1 / 30, cam: rig.cam, u: { ...rig.u, time: i / 30, light: 1, loud: 0.5, bass: 0.5 }, events: [], director, section, cues: {},
        looping: true, seed: 42, live: { silent: false }, budget: { wfx: true, vjfx: true, water: 1, flora: 1, rings },
      });
      const now = ctx.land.morph.applied.join();
      if (was && now !== was) steps++;
      was = now;
    }
    return steps;
  };
  ok('the_drift_waits_where_the_budget_has_thinned_the_rings_a_step_there_hops', () => {
    const [full, first, thin] = [drifts(1), drifts(0.75), drifts(0.55)];
    console.log(`  the drift's steps in 24 seconds: ${full} on full rings, ${first} at the budget's first ring step, ${thin} after it`);
    assert.ok(full >= 3 && first >= 3);
    assert.equal(thin, 0);
  });
}

console.log(`voidgarden-land-types.mjs: ${n} passed`);
