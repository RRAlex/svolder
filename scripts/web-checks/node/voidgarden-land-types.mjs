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
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { LANDS, createTerrain, landOfWord } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import {
  FORCED_S, LAND_WORDS, MORPH_AMOUNT, MORPH_GAP_S, MORPH_Q, MORPH_STEP_QUANTA, askedLand, createMorph, createWall, leanOf,
  targetOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/land-morph.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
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
  assert.equal(LANDS.length, 10);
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
  // the archetypes a seed draws are untouched by the land stream
  const a = createTerrain(9);
  const b = createTerrain(9, { lands: false });
  for (let m = 0; m < 12; m++) {
    assert.equal(a.entry(m).arch, b.entry(m).arch);
    assert.equal(a.entry(m).flora, b.entry(m).flora);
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

console.log(`voidgarden-land-types.mjs: ${n} passed`);
