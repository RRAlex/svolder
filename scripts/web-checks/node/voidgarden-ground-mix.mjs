/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's ground mix (themes/voidgarden/layers/ground-mix.js, the grid world's `gridOf` and the
// land's worlds): the lattice of the grid world and of the wireframe, contour and glyph lands lies in patches of a slow
// noise mask. The lattice's share of the ground spreads wide over the seeds, the mask drifts with time and is the same
// for the same seed and time, scale and threshold differ per kind of ground, the bass opens the ground and silence
// leaves it drifting slowly. Run: node voidgarden-ground-mix.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BREATHE, DRIFT, MIX_KINDS, SOFT, drawMix, maskAt, maskNode,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/ground-mix.js';
import { createTerrain, noise2, terrainNodes } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { gridOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/grid.js';
import { hashStr, mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T0 = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);

const { ok } = cases(process.argv[2]);
const out = [0, 0, 0];
const noise = (x, y) => noise2(x, y, out);
const SEEDS = 200;

/** The share of a 48 x 48 patch of ground, 800 units across, where the lattice weighs over a half. */
const share = (g, t = 10, bass = 0, ox = -400, oz = -1200) => {
  let c = 0;
  const N = 48;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (maskAt(noise, ox + (i / N) * 800, oz + (j / N) * 800, t, g, bass) > 0.5) c++;
    }
  }
  return c / (N * N);
};
const stats = (v) => {
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return { min: Math.min(...v), max: Math.max(...v), mean, sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) };
};
const fmt = (s) => `min ${s.min.toFixed(2)} max ${s.max.toFixed(2)} mean ${s.mean.toFixed(2)} sd ${s.sd.toFixed(2)}`;

ok('the lattice share of the ground spreads over 200 seeds, for the grid world and for each line land', () => {
  const grid = Array.from({ length: SEEDS }, (_, s) => share(gridOf(s).mix));
  const sg = stats(grid);
  console.log('  grid world share', fmt(sg));
  assert.ok(sg.min < 0.2 && sg.max > 0.8, 'mostly ground and mostly lattice visits both occur');
  assert.ok(sg.sd > 0.2, `a wide range, never one value: sd ${sg.sd}`);
  assert.ok(grid.filter((v) => v > 0.4 && v < 0.6).length < SEEDS * 0.3, 'a half and half is not the common visit');
  for (const kind of ['wire', 'contour', 'glyph']) {
    const rng = mulberry(hashStr(`share${kind}`));
    const v = Array.from({ length: SEEDS }, () => share(drawMix(rng, kind)));
    const s = stats(v);
    console.log(`  ${kind} share`, fmt(s));
    assert.ok(s.min < 0.25 && s.max > 0.75 && s.sd > 0.18, `${kind}: ${fmt(s)}`);
  }
});

ok('a land world carries the mix of its own kind of ground, drawn from the seed', () => {
  const kindOf = { wireframe: 'wire', 'contour lines': 'contour', 'glyph field': 'glyph' };
  const seen = {};
  for (let seed = 0; seed < 60; seed++) {
    const t = createTerrain(seed);
    for (let m = 0; m < 24; m++) {
      const e = t.entry(m);
      assert.equal(e.g.length, 4);
      const kind = kindOf[e.landName];
      if (!kind) continue;
      const K = MIX_KINDS[kind];
      assert.ok(e.g[0] >= K.scale[0] && e.g[0] <= K.scale[1], `${e.landName} scale ${e.g[0]}`);
      assert.ok(e.g[1] >= K.thr[0] && e.g[1] <= K.thr[1], `${e.landName} thr ${e.g[1]}`);
      seen[kind] = (seen[kind] ?? 0) + 1;
      assert.deepEqual(createTerrain(seed).entry(m).g, e.g, 'the same seed draws the same mix');
    }
  }
  assert.ok(seen.wire > 5 && seen.contour > 5 && seen.glyph > 5, JSON.stringify(seen));
});

ok('the mask drifts with time, and the same seed and t give the same mask', () => {
  let moved = 0;
  for (let seed = 0; seed < 40; seed++) {
    const g = gridOf(seed).mix;
    const grid = (t) => Array.from({ length: 400 }, (_, i) => maskAt(noise, -200 + (i % 20) * 20, -300 + Math.floor(i / 20) * 20, t, g));
    const a = grid(12);
    assert.deepEqual(grid(12), a);
    const later = grid(32);
    const near = grid(12.2);
    const d = (u, v) => u.reduce((s, x, i) => s + Math.abs(x - v[i]), 0) / u.length;
    if (d(a, later) > 0.05) moved++;
    assert.ok(d(a, near) < 0.03, `a fifth of a second moves the mask a little: ${d(a, near)}`);
  }
  assert.ok(moved >= 36, `20 s moves the patches in ${moved} of 40 seeds`);
  assert.ok(DRIFT[0] >= 0.5 && DRIFT[1] <= 3, 'a slow drift: units a second');
});

ok('scale and threshold differ per kind of ground and per visit', () => {
  const means = {};
  for (const kind of Object.keys(MIX_KINDS)) {
    const rng = mulberry(hashStr(`kind${kind}`));
    const v = Array.from({ length: SEEDS }, () => drawMix(rng, kind));
    means[kind] = { scale: stats(v.map((g) => g[0])), thr: stats(v.map((g) => g[1])) };
    assert.ok(means[kind].scale.sd > 0.15 * means[kind].scale.mean * 0.5, `${kind} scale varies per visit`);
    assert.ok(means[kind].thr.sd > 0.05, `${kind} threshold varies per visit`);
  }
  const scales = Object.values(means).map((m) => m.scale.mean).sort((a, b) => a - b);
  for (let i = 1; i < scales.length; i++) assert.ok(scales[i] > scales[i - 1] * 1.2, `scale means differ: ${scales}`);
  const thrs = new Set(Object.values(means).map((m) => m.thr.mean.toFixed(2)));
  assert.ok(thrs.size >= 3, `threshold means differ: ${[...thrs]}`);
  assert.deepEqual(MIX_KINDS.grid.scale, [0.010, 0.024]);
});

ok('bass opens the ground, and silence leaves the mask drifting with no jump', () => {
  let opens = 0;
  let worst = 0;
  for (let seed = 0; seed < SEEDS; seed++) {
    const g = gridOf(seed).mix;
    const quiet = share(g, 10, 0);
    const loud = share(g, 10, 1);
    assert.ok(loud <= quiet + 1e-9, `bass never closes the ground: ${quiet} -> ${loud}`);
    if (quiet - loud > 0.02) opens++;
    // silence: bass 0 all along; the share a tenth of a second apart moves by little
    for (let t = 0; t < 3; t += 0.5) worst = Math.max(worst, Math.abs(share(g, t, 0) - share(g, t + 0.1, 0)));
  }
  console.log(`  bass opened the ground in ${opens} of ${SEEDS} seeds; silent share moves at most ${worst.toFixed(3)} in 0.1 s`);
  assert.ok(opens > SEEDS * 0.7, `opens ${opens}`);
  assert.ok(worst < 0.03, `no jump in silence: ${worst}`);
  assert.ok(BREATHE > 0 && BREATHE < 0.15 && SOFT > 0);
});

ok('the mask is a node of the land\'s noise and the land weighs its art modes by it', () => {
  const nodes = terrainNodes({ T: T0, S, lib: null, u: {} });
  const m = maskNode(S, nodes.nd2, S.vec2(1, 2), S.float(3), S.vec4(0.02, 0.5, 1, 0), S.float(0.2));
  assert.ok(m.isNode);
  const src = readFileSync(new URL(`${WEB}layers/land.js`, import.meta.url), 'utf8');
  assert.match(src, /const wire = bz\.ar5\.x\.mul\(patch\)/);
  assert.match(src, /const contour = bz\.ar5\.y\.mul\(patch\)/);
  assert.match(src, /const glyph = bz\.ar5\.z\.mul\(patch\)/);
  const grid = readFileSync(new URL(`${WEB}worlds/grid.js`, import.meta.url), 'utf8');
  assert.match(grid, /U\.mix\.mul\(patch\)/);
});

console.log(`voidgarden-ground-mix.mjs: ${n} passed`);
