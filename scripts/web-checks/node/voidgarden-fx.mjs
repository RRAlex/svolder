/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Void Garden's fx layers (themes/voidgarden/layers/beacons.js,
// layers/post.js, tsl/post.js), the parts that need no GPU: the accents' gate (no flash limit: a
// party screen, so every accent the music asks for fires at any tempo; none in Calm or while muted;
// 0.1 s apart, for the look), the strength of
// each post effect for a frame (the budget's grit step, then the bloom's second octave; Calm; the
// bisect switches; the haze that follows the changed-path cue), the director's mix eased by time
// constants, the groove a frame carries, the beacons' placement (deterministic, on the terrain,
// within the pool), the integers packed for the compute passes, the heights table an eruption
// lands on, and the particle counts under the budget and the caps. Run: node voidgarden-fx.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PAGES, fakes, rig } from './fixtures/wired-scene.mjs';
import { createBudget } from '../../../bins/svolderd/web/themes/voidgarden/budget.js';
import { createLightRig } from '../../../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';
import { debugOf, shedOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import {
  ACCENT_GAP_S, FAMILIES, createAccents,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/post.js';
import {
  BEACON, BITS, POOLS, cellsAt, countsOf, erupts, eruptSlice, TABLE, heightTable, heightsOf, packInts, packStatic,
  SHAPE_LISTS, UNFOLD, calmness, placeBeacons, unfold, widthClass, worldKinds,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/beacons.js';
import {
  EFFECTS, GRIT, BLOOM2, createMix, createSurge, cueOf, eventsOf, grooveOf, levelsOf, mixOf,
} from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';
import * as POST from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const near = (got, want, eps, what) =>
  assert.ok(Math.abs(got - want) <= eps, `${what}: ${got} is not within ${eps} of ${want}`);

const RATES = [30, 60, 144];

/** The accents asked for on every step of `seconds` seconds at `rate` steps a second. */
function spam(rate, seconds, options = {}) {
  const accents = createAccents();
  const dt = 1 / rate;
  const fired = [];
  let t = 0;
  const kinds = ['barcode', 'mosh', 'vhs', 'sort', 'flare'];
  for (let i = 0; i < Math.round(seconds * rate); i++) {
    t += dt;
    for (const kind of kinds) {
      if (accents.fire(kind, { t, ...options })) fired.push({ t, kind });
    }
    accents.step(dt);
  }
  return { fired, accents };
}

ok('the accent gate holds only the look gap (0.1 s), at 30, 60 and 144 steps a second', () => {
  assert.equal(ACCENT_GAP_S, 0.1);
  for (const rate of RATES) {
    const { fired } = spam(rate, 12);
    assert.ok(fired.length >= 90, `${rate}/s: ${fired.length} accents in 12 s (the old rule gave 36 at most)`);
    for (const kind of ['barcode', 'mosh', 'vhs', 'sort', 'flare']) {
      const mine = fired.filter((f) => f.kind === kind).map((f) => f.t);
      assert.ok(mine.length >= 100 / 5 - 2, `${rate}/s: ${kind} fired ${mine.length}`);
      for (let i = 1; i < mine.length; i++) {
        assert.ok(mine[i] - mine[i - 1] >= ACCENT_GAP_S - 1e-9, `${rate}/s: two ${kind} ${mine[i] - mine[i - 1]} s apart`);
      }
    }
  }
});

ok('a hat and a peak in one step fire both accents: the barcode never shuts the peak\'s out', () => {
  let both = 0;
  for (let i = 1; i < 41; i++) {
    const accents = createAccents();
    accents.onEvents([{ type: 'beat', beat: i * 4 + 1 }, { type: 'hat', amp: 0.8 }, { type: 'peak', flash: true }],
      { section: 'drop', bpm: 174, t: 1 + i * 2 });
    accents.step(0.05);
    const l = accents.levels();
    if (l.barcode > 0 && l.mosh + l.vhs + l.sort + l.flare > 0) both++;
  }
  assert.equal(both, 40);
});

ok('a second eruption spawns into another quarter of the pool and leaves the first\'s particles alive', () => {
  assert.equal(POOLS.eruptGapS, 0.25);
  for (const count of [POOLS.eruptions, 260, 100]) {
    let at = 0;
    const owned = [];
    for (let k = 0; k < POOLS.slices; k++) {
      const sl = eruptSlice(count, at);
      owned.push(new Set(Array.from({ length: sl.n }, (_, j) => (sl.start + j) % count)));
      at = sl.next;
    }
    for (let a = 0; a < owned.length; a++) {
      for (let b = a + 1; b < owned.length; b++) {
        assert.equal([...owned[a]].filter((v) => owned[b].has(v)).length, 0, `${count}: slices ${a} and ${b} overlap`);
      }
    }
    // the fifth eruption is the first to cut the first one's quarter
    const fifth = eruptSlice(count, at);
    assert.equal(fifth.start, 0);
  }
});

ok('accents the music calls for at 174 bpm all fire (a downbeat accent a beat, 0.345 s apart)', () => {
  const accents = createAccents();
  let fired = 0;
  for (let i = 1; i <= 60; i++) {
    const before = accents.state.fires;
    accents.onEvents([{ type: 'peak', flash: true }], { section: 'drop', t: i * (60 / 174), bpm: 174 });
    fired += accents.state.fires - before;
    accents.step(60 / 174);
  }
  assert.equal(fired, 60);
});

ok('no accent in Calm or while muted', () => {
  for (const options of [{ calm: true }, { mute: true }]) {
    const { fired } = spam(60, 5, options);
    assert.equal(fired.length, 0, JSON.stringify(options));
  }
});

ok('the accents come from the section\'s own family, in turn', () => {
  for (const [section, family] of Object.entries(FAMILIES)) {
    const accents = createAccents();
    let t = 0;
    const seen = [];
    for (let i = 0; i < family.length * 2; i++) {
      t += 1;
      accents.onEvents([{ type: 'section', section }], { section, t, bpm: 120 });
      accents.step(0.1);
      seen.push(...Object.entries(accents.levels()).filter(([k, v]) => k !== 'ca' && v > 0).map(([k]) => k));
    }
    assert.ok(accents.state.fires === family.length * 2, `${section}: ${accents.state.fires}`);
    assert.deepEqual([...new Set(seen)].filter((k) => !family.includes(k)), [], section);
  }
});

ok('an accent rises over 0.09 s, falls over the last of its length, and is gone after it', () => {
  const accents = createAccents();
  accents.fire('vhs', { t: 1, dur: 1 });
  near(accents.levels().vhs, 0, 1e-9, 'at the start');
  accents.step(0.09);
  assert.ok(accents.levels().vhs > 0.95);
  accents.step(0.4);
  near(accents.levels().vhs, 1, 1e-9, 'held');
  accents.step(0.35);
  assert.ok(accents.levels().vhs < 0.9 && accents.levels().vhs > 0);
  accents.step(0.3);
  assert.equal(accents.levels().vhs, 0);
});

ok('a peak that flashes kicks the chromatic split, which decays by time', () => {
  for (const rate of RATES) {
    const accents = createAccents();
    accents.onEvents([{ type: 'peak', flash: true }], { section: 'drop', t: 1 });
    assert.equal(accents.levels().ca, 1);
    for (let i = 0; i < rate; i++) accents.step(1 / rate);
    near(accents.levels().ca, Math.exp(-3), 1e-6, `${rate}/s`);
  }
});

ok('the events of a frame: the director\'s, or the peaks the rig\'s number shows, each flashing', () => {
  const ctx = {};
  const state = { peak: 0 };
  assert.deepEqual(eventsOf(ctx, { events: [{ type: 'kick' }] }, state), [{ type: 'kick' }]);
  assert.equal(eventsOf(ctx, { u: { peak: 0.1 }, t: 1 }, state).length, 0);
  const [peak] = eventsOf(ctx, { u: { peak: 1 }, t: 2 }, state);
  assert.deepEqual(peak, { type: 'peak', flash: true });
  assert.equal(eventsOf(ctx, { u: { peak: 1 }, t: 3 }, state).length, 0, 'a held peak is one peak');
  const again = { peak: 0 };
  const same = eventsOf(ctx, { u: { peak: 1 }, t: 2 }, again);
  assert.equal(same[0], peak, 'the other layer of the same frame gets the same answer');
});

ok('every flash of the fx layers (accents, the beacons\' surge, the chroma kick) follows every peak', () => {
  for (const rate of RATES) {
    const accents = createAccents();
    const surge = createSurge();
    const dt = 1 / rate;
    let t = 0;
    let next = 0.3;
    let peaks = 0;
    let lit = 0;
    for (let i = 0; i < Math.round(20 * rate); i++) {
      t += dt;
      const events = [];
      // a peak every 0.3 s (200 bpm): 66 in 20 s, none refused
      if (t >= next - 1e-9) {
        next += 0.3;
        peaks++;
        events.push({ type: 'peak', flash: true });
      }
      accents.onEvents(events, { section: 'drop', t, bpm: 200 });
      const before = surge.state.level;
      const level = surge.step(dt, events, false);
      if (level > before) lit++;
      accents.step(dt);
    }
    assert.ok(peaks >= 65, `${rate}/s: ${peaks} peaks`);
    assert.equal(lit, peaks, `${rate}/s: every peak surges the beacons`);
  }
});

ok('a peak without its flash (an explore effect outside Full) lights nothing; Calm lights nothing; the surge decays by time', () => {
  const surge = createSurge();
  surge.step(0.1, [{ type: 'peak', flash: false }], false);
  assert.equal(surge.state.level, 0);
  surge.step(0.1, [{ type: 'peak', flash: true }], true);
  assert.equal(surge.state.level, 0, 'Calm');
  const accents = createAccents();
  accents.onEvents([{ type: 'peak', flash: false }], { section: 'drop', t: 1, calm: false });
  assert.equal(accents.state.ca, 0, 'a refused peak does not kick the split');
  for (const rate of RATES) {
    const s = createSurge();
    s.step(0, [{ type: 'peak', flash: true }], false);
    for (let i = 0; i < rate; i++) s.step(1 / rate, [], false);
    near(s.state.level, 0.8 * Math.exp(-1.3), 1e-9, `${rate}/s`);
  }
});

ok('a seed\'s start leaves nothing of the frames before it: the mix, the accents, the surge', () => {
  const mix = createMix();
  for (let i = 0; i < 100; i++) mix.step(0.1, 'drop');
  mix.reset();
  assert.deepEqual(mix.state, createMix().state);
  const accents = createAccents();
  accents.fire('mosh', { t: 1 });
  accents.state.ca = 1;
  accents.reset();
  assert.deepEqual(accents.levels(), { barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 });
  assert.equal(accents.fire('vhs', { t: 1.01 }), true, 'the gap is forgotten too');
});

// ------------------------------------------------------------------ the live path
await (async () => {
  const made = fakes();
  const r = rig(() => PAGES.base);
  r.wire(made.seams);
  await new Promise((resolve) => setTimeout(resolve, 0));
  ok('the wire hands the layers the director\'s events, state, section and cues, and no limiter', () => {
    r.draw(0.1, 1);
    r.draw(0.1, 2);
    const f = made.log.updates.at(-1);
    assert.ok(Array.isArray(f.events), 'events');
    assert.equal(typeof f.director.groove.kick, 'number', 'the director\'s state');
    assert.equal(f.section, f.director.section);
    assert.equal(typeof f.cues, 'object');
    assert.equal(f.flash, undefined, 'no flash limiter on the frame');
  });
  r.control.abort();
})();

// ------------------------------------------------------------------ the strengths of the effects
const quiet = { energy: 0.3, kick: 0 };
const base = () => ({
  u: { loud: 0.5, bass: 0.4, frost: 0, haze: 0 },
  groove: quiet,
  mix: { bg: 1, exposure: 1, lift: 0 },
  accents: { barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 },
  signal: { vhs: 0, block: 0, sort: 0 },
  budget: { grit: true, bloom2: true },
});

ok('every effect has a strength and the lists name effects that exist', () => {
  const { strengths } = levelsOf(base());
  assert.deepEqual(Object.keys(strengths).sort(), [...EFFECTS].sort());
  for (const name of [...GRIT, ...BLOOM2]) assert.ok(EFFECTS.includes(name), name);
});

ok('the_budget_turns_the_bloom_s_second_octave_off_and_the_grit_effects_only_on_a_phone', () => {
  for (const coarse of [false, true]) {
    const budget = createBudget({ coarse });
    if (coarse) budget.size(390, 844, 3);
    else budget.size(1920, 1080, 1);
    budget.forceDrawMs(40);
    let seconds = 0;
    const seen = [];
    for (let i = 0; i < 2400; i++) {
      seconds += 1 / 30;
      budget.sample({ ms: 20, seconds });
      const input = base();
      input.budget = { grit: budget.grit, bloom2: budget.bloom2 };
      input.accents = { barcode: 1, mosh: 1, vhs: 1, sort: 1, flare: 0, ca: 0 };
      input.u.frost = 1;
      const { strengths } = levelsOf(input);
      seen.push([budget.step, budget.grit, budget.bloom2,
        GRIT.every((k) => strengths[k] === 0) && strengths.grain === 1 && strengths.dither > 0,
        strengths.halation > 0]);
    }
    assert.equal(budget.step, budget.steps, 'the whole ladder');
    assert.deepEqual(seen[0].slice(1), [true, true, false, true]);
    const first = seen.find((s) => !s[2]);
    assert.deepEqual(first.slice(1), [true, false, false, false], 'halation off, the grit still drawn');
    assert.ok(first[0] > 1, 'after the quiet steps');
    const second = seen.find((s) => !s[1]);
    if (!coarse) {
      assert.equal(second, undefined, 'a desktop draws its grit down to the last step');
      continue;
    }
    assert.deepEqual(second.slice(1), [false, false, true, false], 'then a phone\'s grit off');
    assert.ok(second[0] > first[0]);
  }
});

ok('Calm draws no accent and no pumping; Full does', () => {
  const full = base();
  full.accents = { barcode: 1, mosh: 1, vhs: 1, sort: 1, flare: 1, ca: 1 };
  const calm = { ...full, calm: true };
  const f = levelsOf(full).strengths;
  const c = levelsOf(calm).strengths;
  for (const k of ['barcode', 'mosh', 'vhs', 'sort']) {
    assert.ok(f[k] > 0, k);
    assert.equal(c[k], 0, `${k} in Calm`);
  }
  assert.ok(c.anamorphic < f.anamorphic);
  assert.ok(c.chroma < f.chroma);
});

ok('the bisect switches zero one effect and leave the rest', () => {
  const input = base();
  const all = levelsOf(input).strengths;
  const some = levelsOf({ ...input, off: new Set(['bloom', 'chroma']) }).strengths;
  assert.equal(some.bloom, 0);
  assert.equal(some.chroma, 0);
  for (const k of EFFECTS.filter((e) => e !== 'bloom' && e !== 'chroma')) assert.equal(some[k], all[k], k);
});

ok('the heat haze follows the changed-path cue and the 1-bit grade the mute', () => {
  const input = base();
  assert.equal(levelsOf(input).strengths.haze, 0);
  input.u.haze = 1;
  assert.equal(levelsOf(input).strengths.haze, 1);
  input.u.haze = 0.4;
  near(levelsOf(input).strengths.haze, 0.4, 1e-9, 'half');
  assert.equal(levelsOf(base()).strengths.dither, 0);
  const muted = base();
  muted.u.frost = 1;
  near(levelsOf(muted).strengths.dither, 0.6, 1e-9, 'muted');
});

ok('the link\'s cues drive the VHS, the datamosh and the sort when no accent does', () => {
  const input = base();
  input.signal = { vhs: 1, block: 1, sort: 0.8 };
  const s = levelsOf(input).strengths;
  assert.equal(s.vhs, 1);
  assert.equal(s.mosh, 1);
  assert.equal(s.sort, 0.8);
});

// ------------------------------------------------------------------ the director's mix
ok('the director\'s mix: a section sets the lights\' gain and the exposure; unknown reads as a build', () => {
  assert.ok(mixOf('drop').bg > mixOf('build').bg && mixOf('build').bg > mixOf('break').bg);
  assert.ok(mixOf('break').bg > mixOf('intro').bg);
  assert.ok(mixOf('drop').exposure > mixOf('intro').exposure);
  assert.deepEqual(mixOf('nonsense'), mixOf('build'));
});

ok('the mix eases by a time constant: the same state after two seconds at every step rate', () => {
  const ends = RATES.map((rate) => {
    const mix = createMix();
    for (let i = 0; i < 2 * rate; i++) mix.step(1 / rate, 'drop');
    return { ...mix.state };
  });
  for (const e of ends) for (const k of Object.keys(e)) near(e[k], ends[0][k], 1e-9, k);
  assert.ok(ends[0].bg > 0.55 && ends[0].bg < 1, 'eased, not jumped');
});

ok('the groove of a frame: the director\'s when handed in, else one from the rig\'s numbers', () => {
  const groove = {
    kick: 0.7, snare: 0.2, hat: 0.1, energy: 0.8, bar: 0.25, down: 0.03,
  };
  const g = grooveOf({
    u: {}, director: { groove, beat: 9.5, bpm: 128, hits: [4, 2, 1], section: 'drop' }, section: 'drop',
  });
  assert.deepEqual(
    [g.kick, g.energy, g.beat, g.bpm, g.kn, g.sn, g.section],
    [0.7, 0.8, 9.5, 128, 4, 2, 'drop'],
  );
  const f = grooveOf({ u: { time: 8, bass: 0.9, mid: 0.2, high: 0.5, loud: 0.5 } });
  assert.equal(f.beat, 16);
  assert.equal(f.bpm, 120);
  near(f.kick, 0.78, 1e-9, 'kick');
  assert.equal(f.snare, 0);
  assert.equal(f.section, 'build');
});

// ------------------------------------------------------------------ the beacons' placement
const hills = {
  height: (x, z) => 3 + 0.08 * x + 1.5 * Math.sin(z / 6) + 0.8 * Math.cos(x / 5),
  riverX: (z) => 4 * Math.sin(z / 40),
};

ok('the placement is the seed\'s and the cell\'s: the same twice, another seed differs', () => {
  const cells = cellsAt(-200);
  const a = placeBeacons({ seed: 7, cells, terrain: hills });
  const b = placeBeacons({ seed: 7, cells, terrain: hills });
  const c = placeBeacons({ seed: 8, cells, terrain: hills });
  assert.ok(a.length > 5);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map((m) => m.x), c.map((m) => m.x));
  // a cell keeps its cluster when the window moves on by one
  const next = placeBeacons({ seed: 7, cells: cells.slice(1), terrain: hills });
  const shared = a.filter((m) => m.z < -BEACON.cell * (cells[1] + 0.2) - 1e-9);
  for (const m of next.slice(0, 3)) assert.ok(shared.some((s) => s.x === m.x && s.z === m.z));
});

ok('every member stands on the terrain (the water level at least) and within the pool', () => {
  for (const seed of [1, 7, 23]) {
    const members = placeBeacons({ seed, cells: cellsAt(-300), terrain: hills });
    assert.ok(members.length <= BEACON.members);
    for (const m of members) {
      const want = Math.max(hills.height(m.x, m.z), 0) + (m.kind === 4 ? 0.25 : 0);
      near(m.y, want, 1e-9, `seed ${seed} kind ${m.kind}`);
    }
  }
});

ok('without a terrain the ground is flat and the river straight', () => {
  const members = placeBeacons({ seed: 7, cells: cellsAt(0) });
  assert.ok(members.length > 0);
  for (const m of members) assert.equal(m.kind === 4 ? m.y - 0.25 : m.y, 0);
});

ok('the window of cells follows the camera: one behind, six ahead', () => {
  assert.deepEqual(cellsAt(0), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(cellsAt(-95), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(cellsAt(-300)[0], 2);
  assert.equal(cellsAt(-300).length, BEACON.behind + BEACON.ahead + 1);
});

ok('the packed integers read back: kind, light mode, wet, width, index, size, shapes', () => {
  const members = placeBeacons({ seed: 7, cells: cellsAt(-100), terrain: hills });
  for (const m of members) {
    const p = packInts(m);
    assert.ok(Number.isInteger(p) && p < 2 ** 24);
    const bits = (shift, width) => Math.floor(p / 2 ** shift) % 2 ** width;
    assert.equal(bits(BITS.kind, 3), m.kind);
    assert.equal(bits(BITS.lm, 2), m.lm);
    assert.equal(bits(BITS.wet, 1), m.wet);
    assert.equal(bits(BITS.j, 6), m.j);
    assert.equal(bits(BITS.n, 6), m.n);
    // decoded as the shader does (beacons.js: wq / 10 - 1), not with packInts' own helper
    near(bits(BITS.wq, 5) / 10 - 1, m.w, 0.051, 'the width, decoded');
    // a crystal's shape field also carries its form (four a form)
    const start = m.kind === 0 ? m.shape % 4 : m.shape;
    assert.ok(Number.isInteger(start) && start >= 0 && start < SHAPE_LISTS[m.kind].length,
      `kind ${m.kind} starts at ${start} of its ${SHAPE_LISTS[m.kind].length} shapes`);
  }
  assert.equal(widthClass(-1), 0);
  assert.equal(widthClass(1), 20);
});

ok('the bodies cycle the sculpted shapes of their kind, and only the pillars are ever a crystal or an octahedron', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(SHAPE_LISTS)),
    { 0: [0, 5], 1: [6, 7, 8], 2: [3], 3: [1, 4, 2, 3], 4: [0], 5: [1, 4, 2] });
  const seen = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    for (const m of placeBeacons({ seed, cells: cellsAt(-600), terrain: hills })) {
      seen.add(`${m.kind}:${m.shape}`);
    }
  }
  assert.ok([...seen].some((k) => k.startsWith('3:') && k !== '3:0'), 'the obelisks start at other shapes');
});

ok('the stone rings lean out and back over 8 bars each way, continuous at every flip', () => {
  for (const calm of [false, true]) {
    let was = unfold(0, calm);
    assert.equal(was, 0, 'upright at the start');
    let top = 0;
    for (let beat = 0.01; beat <= 64 * 3; beat += 0.01) {
      const v = unfold(beat, calm);
      assert.ok(Math.abs(v - was) < 0.02, `a step of ${Math.abs(v - was)} at beat ${beat}`);
      assert.ok(v >= 0 && v <= 1);
      top = Math.max(top, v);
      was = v;
    }
    assert.equal(top, 1, 'it reaches out');
  }
  for (let k = 1; k < 6; k++) {
    near(unfold(32 * k - 1e-6), unfold(32 * k + 1e-6), 1e-4, `across beat ${32 * k}`);
  }
  assert.equal(unfold(31.99), 0);
  assert.equal(unfold(32 + UNFOLD.ease + 1), 1, 'out for the rest of the 2nd 8 bars');
  assert.equal(unfold(64 + UNFOLD.ease + 1), 0, 'and back for the next 8');
  assert.ok(unfold(33, true) < unfold(33, false), 'Calm eases slower');
});

ok('a world draws four of the ten kinds, the first one the sculpted four, a cluster always near', () => {
  assert.deepEqual(worldKinds(5, 0), [3, 5, 0, 2]);
  const sets = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const ks = worldKinds(seed, 1);
    assert.equal(new Set(ks).size, 4);
    assert.ok(ks.every((k) => [0, 1, 2, 3, 4, 5, 6, 8, 9, 10].includes(k)));
    sets.add([...ks].sort().join());
    for (const m of placeBeacons({ seed, cells: cellsAt(0), terrain: hills, kinds: ks })) {
      assert.ok(ks.includes(m.kind), `seed ${seed}: kind ${m.kind} is not in ${ks}`);
    }
  }
  assert.ok(sets.size > 1, 'the worlds differ');
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const kinds = worldKinds(seed, 0);
    const members = placeBeacons({
      seed, cells: cellsAt(0), terrain: hills, kinds, near: { z: -105, kind: kinds[0] },
    });
    const there = members.filter((m) => m.kind === kinds[0] && Math.abs(m.cz + 105) < 15);
    assert.ok(there.length > 0, `seed ${seed}: a ${kinds[0]} cluster stands at -105`);
  }
});

ok('a world\'s kinds are pure in (seed, world): world 0 sculpted whatever was built before', () => {
  const first = new Map();
  for (const seed of [11, 12, 13, 14, 15]) first.set(seed, [worldKinds(seed, 0), worldKinds(seed, 3)]);
  for (const seed of [15, 14, 13, 12, 11]) {
    placeBeacons({ seed: seed + 100, cells: cellsAt(0), terrain: hills });
    assert.deepEqual(worldKinds(seed, 0), [3, 5, 0, 2], `seed ${seed}`);
    assert.deepEqual([worldKinds(seed, 0), worldKinds(seed, 3)], first.get(seed));
  }
  assert.ok([11, 12, 13, 14, 15].some((s) => worldKinds(s, 3).join() !== worldKinds(s, 4).join()));
});

ok('the TSL unfold formula agrees with the JS unfold at sample beats, Calm eased not switched', () => {
  const sm = (v) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
  // the nodes of beacons.js unfoldNode, term for term, with the exported constants
  const tsl = (bt, calm) => {
    const k = Math.floor(bt / UNFOLD.half);
    const f = (bt - k * UNFOLD.half) / (UNFOLD.ease + (UNFOLD.easeCalm - UNFOLD.ease) * calm);
    const was = k > 0.5 ? (k + 1) % 2 : 0;
    return was + ((k % 2) - was) * sm(f);
  };
  for (const calm of [0, 0.3, 1]) {
    for (let b = 0; b < 140; b += 0.37) near(tsl(b, calm), unfold(b, calm), 1e-9, `beat ${b} calm ${calm}`);
  }
  near(calmness(0.2), 1, 1e-9); near(calmness(0.8), 0, 1e-9); near(calmness(0.5), 0.5, 1e-9);
  // am crossing .5 inside an ease: the unfold moves under .1 per .01 of am (a switch would jump ~.5)
  let was = unfold(34, calmness(0.7));
  for (let am = 0.7; am > 0.3; am -= 0.01) {
    const now = unfold(34, calmness(am));
    assert.ok(Math.abs(now - was) < 0.1, `am ${am.toFixed(2)} steps ${now - was}`);
    was = now;
  }
});

ok('the static arrays: a slot per member, kind 7 where nothing stands, in two arrays', () => {
  const members = placeBeacons({ seed: 7, cells: cellsAt(0), terrain: hills });
  const packed = packStatic(members, 4);
  assert.deepEqual(Object.keys(packed).sort(), ['a', 'b']);
  assert.equal(packed.a.length, BEACON.members * 4 * 4);
  const m = members[1];
  const o = (1 * 4 + 2) * 4;
  assert.deepEqual(Array.from(packed.a.slice(o, o + 3)).map((v) => Math.fround(v)),
    [m.x, m.y, m.z].map(Math.fround));
  assert.equal(packed.b[o], packInts(m));
  const empty = (members.length * 4) * 4;
  assert.equal(packed.b[empty], 7);
});

// ------------------------------------------------------------------ the particles
ok('the particle counts follow the budget\'s share and never pass the caps', () => {
  const caps = { maxParticles: 40000 };
  const full = countsOf(1, caps);
  assert.deepEqual(full, { eruptions: POOLS.eruptions, sparks: POOLS.sparks });
  let q = 1;
  for (let step = 0; step < 6; step++) {
    q *= 0.78;
    const c = countsOf(q, caps);
    assert.ok(c.eruptions < full.eruptions && c.sparks < full.sparks);
    near(c.eruptions, Math.ceil(POOLS.eruptions * q), 0, 'eruptions');
  }
  assert.ok(countsOf(0.3, caps).eruptions >= 1);
  assert.deepEqual(countsOf(1, { maxParticles: 100 }), { eruptions: 100, sparks: 100 });
  assert.ok(countsOf(5, caps).eruptions <= POOLS.eruptions);
});

ok('the heights table is the terrain\'s on its grid, row by row, around the eruption', () => {
  const at = { x: 12, z: -40 };
  const table = heightsOf(hills, at);
  const cells = BEACON.tableCells;
  assert.equal(table.length, cells * cells);
  const x0 = at.x - (cells * BEACON.tableStep) / 2;
  const z0 = at.z - (cells * BEACON.tableStep) / 2;
  for (const [ix, iz] of [[0, 0], [10, 3], [48, 48], [95, 95], [7, 90]]) {
    near(table[iz * cells + ix], hills.height(x0 + ix, z0 + iz), 1e-5, `cell ${ix},${iz}`);
  }
});

ok('the table an eruption starts with holds all the ground its own particles can reach, and the next updates make the rest', () => {
  // the furthest a particle gets sideways: the most speed at the flattest rise (0.35), held back by the drag for the longest life
  const { speed, life, aside, drag } = POOLS;
  const reach = (Math.cos(0.35) * speed[1] * aside * (1 - Math.exp(-drag * life[1]))) / drag;
  const cells = BEACON.tableCells;
  const half = Math.ceil(reach / BEACON.tableStep) + 1; // (a read takes the four cells round it)
  assert.ok(half < cells / 2, `${half} of ${cells / 2}`);
  const at = { x: 12, z: -40 };
  const whole = heightsOf(hills, at);
  const table = heightTable(hills, at);
  assert.equal(table.more(TABLE.first), true);
  for (let iz = cells / 2 - half; iz <= cells / 2 + half; iz++) {
    for (let ix = cells / 2 - half; ix <= cells / 2 + half; ix++) assert.equal(table.values[iz * cells + ix], whole[iz * cells + ix], `cell ${ix},${iz}`);
  }
  assert.ok(table.values.some((h) => h < -1000), 'nothing lands on a cell that is not made yet');
  let updates = 0;
  while (table.more(TABLE.more)) updates++;
  assert.deepEqual(table.values, whole);
  assert.ok(updates <= 10, `${updates} updates`);
});

ok('the eruption\'s bilinear read of that table is within 0.05 of the terrain between cells', () => {
  const at = { x: 0, z: 0 };
  const table = heightsOf(hills, at);
  const cells = BEACON.tableCells;
  const read = (x, z) => {
    const gx = Math.min(cells - 1.001, Math.max(0, x / BEACON.tableStep + cells / 2));
    const gz = Math.min(cells - 1.001, Math.max(0, z / BEACON.tableStep + cells / 2));
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const h = (a, b) => table[(iz + b) * cells + ix + a];
    return (h(0, 0) * (1 - fx) + h(1, 0) * fx) * (1 - fz) + (h(0, 1) * (1 - fx) + h(1, 1) * fx) * fz;
  };
  let worst = 0;
  for (let x = -40; x < 40; x += 3.7) for (let z = -40; z < 40; z += 2.9) worst = Math.max(worst, Math.abs(read(x, z) - hills.height(x, z)));
  assert.ok(worst < 0.05, `worst ${worst}`);
});

ok('a slice\'s landed count: a particle whose life ends in the air never lands, so the browser check\'s floor is a share of the slice', () => {
  // the spawn pass's draws (elevation 0.35-1.45 rad, speed 6-28, life 1.6-3.4 s) flown on flat ground
  // the way the step pass flies them (gravity, drag, 0.05 s steps), 4.5 s as the browser check runs
  let seed = 12345;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const slice = Math.floor(POOLS.eruptions / POOLS.slices);
  let landed = 0;
  for (let i = 0; i < slice * 20; i++) {
    const el = rnd() * 1.1 + 0.35, sp = rnd() * 22 + 6; let life = rnd() * 1.8 + 1.6;
    let y = 0.5, vy = Math.sin(el) * sp, hit = false;
    for (let k = 0; k < 90 && life > 0 && !hit; k++) {
      life -= 0.05; vy -= 0.05 * POOLS.gravity; vy *= Math.exp(-0.05 * POOLS.drag); y += vy * 0.05;
      if (y < 0) hit = true;
    }
    if (hit) landed++;
  }
  const expected = landed / 20;
  assert.ok(expected < slice * 0.8 && expected > slice * 0.4, `expected ${expected} of ${slice}`);
  const py = readFileSync(new URL('../voidgarden_fx.py', import.meta.url), 'utf8');
  const m = /er\['landed'\] > ([0-9.]+)( \* er\['slice'\])?/.exec(py);
  assert.ok(m, 'the landed floor is in the check');
  const floor = Number(m[1]) * (m[2] ? slice : 1);
  assert.ok(floor < expected * 0.8, `the check's floor ${floor} is under the expected ${expected} landings`);
});

ok('a drop replayed: every peak flashes, eruptions happen', () => {
  for (const rate of RATES) {
    const accents = createAccents();
    const dt = 1 / rate;
    const steps = 20 * rate;
    let peaks = 0, kicked = 0, peakEruptions = 0, eruptions = 0, spawnAt = -Infinity;
    let nextBeat = 0, nextHat = 0, nextPeak = 0.9, beat = 0;
    for (let i = 0; i < steps; i++) {
      const t = i * dt;
      const events = [];
      if (t >= nextBeat) { events.push({ type: 'beat', beat: beat++ }, { type: 'kick' }); nextBeat += 0.5; }
      if (t >= nextHat) { events.push({ type: 'hat', amp: 0.8 }); nextHat += 0.25; }
      // the director's own peak
      if (t >= nextPeak) {
        peaks++;
        events.push({ type: 'peak', flash: true });
        nextPeak += 2;
      }
      for (const e of events) {
        const gapOk = t - spawnAt > POOLS.eruptGapS;
        if (erupts(e, { section: 'drop', gapOk })) {
          spawnAt = t;
          eruptions++;
          if (e.type === 'peak') peakEruptions++;
        }
      }
      accents.state.ca = 0;
      accents.onEvents(events, { section: 'drop', bpm: 120, t });
      // what the code did for this step's peak: the chroma kick it set
      if (events.some((e) => e.type === 'peak') && accents.state.ca === 1) kicked++;
    }
    assert.equal(peaks, 10, `${rate}/s`);
    assert.equal(kicked, 10, `${rate}/s: every peak kicked the split`);
    assert.equal(peakEruptions, 10, `${rate}/s: every peak erupted`);
    assert.ok(eruptions > 0, `${rate}/s: eruptions`);
  }
});

ok('the director\'s no-flash marks (explore outside Full) stop the accent and the eruption; nothing else does', () => {
  const marked = [{ type: 'peak', flash: false }, { type: 'section', section: 'drop', flash: false }];
  for (const e of marked) {
    const accents = createAccents();
    accents.onEvents([e], { section: 'drop', bpm: 120, t: 1 });
    assert.equal(accents.state.fires, 0, `${e.type} flash false`);
    assert.equal(erupts(e, { section: 'drop', gapOk: true }), false);
  }
  for (const e of [{ type: 'peak', flash: true }, { type: 'peak' }, { type: 'section', section: 'drop', flash: true }]) {
    const accents = createAccents();
    accents.onEvents([e], { section: 'drop', bpm: 120, t: 1 });
    assert.equal(accents.state.fires, 1, JSON.stringify(e));
    assert.equal(erupts(e, { section: 'drop', gapOk: true }), true, JSON.stringify(e));
  }
  assert.equal(erupts({ type: 'kick' }, { section: 'drop', gapOk: true }), false);
});

ok('eruptions come as often as the pool allows: a peak every 0.3 s in a drop all erupt', () => {
  assert.equal(POOLS.eruptGapS, 0.25);
  let spawnAt = -Infinity;
  let n2 = 0;
  for (let k = 0; k < 20; k++) {
    const t = k * 0.3;
    if (erupts({ type: 'peak', flash: true }, { section: 'drop', gapOk: t - spawnAt > POOLS.eruptGapS })) { spawnAt = t; n2++; }
  }
  assert.equal(n2, 20);
});

// ------------------------------------------------------------------ the files
ok('the fx files hold no Math.random, Date.now or Points object, and the beacons ask the context for the ground', () => {
  for (const f of ['layers/beacons.js', 'layers/post.js', 'tsl/post.js']) {
    const code = readFileSync(new URL(`../../../bins/svolderd/web/themes/voidgarden/${f}`, import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/Math\.random|Date\.now|\bperformance\./.test(code), f);
    if (f === 'tsl/post.js') assert.ok(!/\bu\.fade\b/.test(code), 'the chain applies no fade: each material does');
    assert.ok(!/\b(?:THREE|T)\.Points\b|new\s+Points\s*\(/.test(code), f);
  }
  const beacons = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/layers/beacons.js', import.meta.url), 'utf8');
  assert.ok(/ctx\.terrain\s*\?\?\s*FLAT/.test(beacons), 'the ground is ctx.terrain with the flat fallback');
});

ok('the composites latch: lean at rest, the full one from the first render with an effect, lean again after a spell at rest', () => {
  const { createRestLatch, REST_RENDERS, REST_EPS } = POST;
  assert.ok(REST_RENDERS >= 10 && REST_RENDERS <= 60 && REST_EPS > 0 && REST_EPS <= 2e-3, `${REST_RENDERS} renders, eps ${REST_EPS}`);
  const latch = createRestLatch();
  assert.equal(latch.step(true), true, 'a page starts lean');
  assert.equal(latch.step(false), false, 'an effect draws the full one at once');
  for (let i = 1; i < REST_RENDERS; i++) assert.equal(latch.step(true), false, `held full ${i} render(s) at rest`);
  assert.equal(latch.step(true), true, `lean after ${REST_RENDERS} renders at rest`);
  // an effect that flickers about zero keeps the full one: no swap a frame
  let swaps = 0;
  let was = latch.lean;
  for (let i = 0; i < 200; i++) {
    const now = latch.step(i % 7 !== 0);
    if (now !== was) swaps++;
    was = now;
  }
  assert.equal(swaps, 1, 'one swap (to full), then held');
});

ok('the lean composite leaves out every effect\'s code, and the latch watches every strength it leaves out', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/post.js', import.meta.url), 'utf8');
  const from = src.indexOf('const compositeOf = (lean, plan = null) =>');
  assert.ok(from > 0, 'the composite is built twice, full and lean');
  const body = src.slice(from, src.indexOf('\n  });\n', from));
  assert.ok(/const vuv = lean \? screenUV : moments\.uv\(hits\.uv\(screenUV\)\);/.test(body), 'the lean one reads the screen\'s own coordinates');
  const effect = /hole\.|holeRemap|st\.(haze|vhs|mosh|sort|barcode|dither|lens)\b|u\.tear|drift\.color|moments\.color|hits\.color|lens\.(apply|strips)|lensU\.more|prevTex/;
  let inLean = false;
  let deep = '';
  let guarded = 0;
  for (const line of body.split('\n')) {
    const opens = /^( +)if \(!lean\) \{$/.exec(line);
    if (opens) { inLean = true; [, deep] = opens; continue; }
    if (inLean && line === `${deep}}`) { inLean = false; continue; }
    if (effect.test(line)) {
      assert.ok(inLean, `an effect outside the lean guard: ${line.trim()}`);
      guarded++;
    }
  }
  assert.ok(guarded >= 20, `${guarded} effect lines guarded`);
  const watched = src.slice(src.indexOf('const watched = ['), src.indexOf('];', src.indexOf('const watched = [')));
  for (const name of ['st.haze', 'st.vhs', 'st.mosh', 'st.sort', 'st.barcode', 'st.dither', 'st.lens', 'lensU.more', 'hole.r', 'u.tear', 'drift, hits, moments']) {
    assert.ok(watched.includes(name), `the latch watches ${name}`);
  }
});

ok('the film finish: the grade is a strength of its own, the depth of field is a calm passage with the music quiet, the cue scales the exposure', () => {
  const { AA, FINISH, aaLevelOf } = POST;
  const strengthsOf = (over = {}) => levelsOf({ ...base(), budget: { grit: true, bloom2: true, fxaa: true }, ...over });
  assert.equal(strengthsOf().strengths.grade, 1);
  assert.equal(strengthsOf({ off: new Set(['grade']) }).strengths.grade, 0, 'the bisect switch');
  // the mix eases toward a section's share: a break holds the depth of field, a drop none
  const settle = (section) => { const m = createMix(); for (let i = 0; i < 600; i++) m.step(0.1, section); return m.state; };
  const dof = (section, energy, budget) => levelsOf({ ...base(), mix: settle(section), groove: { energy, kick: 0 }, budget }).strengths.dof;
  const full = { grit: true, bloom2: true };
  near(dof('break', 0, full), 1, 1e-6, 'a quiet break: all of it');
  assert.ok(dof('intro', 0, full) > 0.5 && dof('intro', 0, full) < 1, 'an intro: a share');
  near(dof('drop', 0, full), 0, 1e-6, 'a drop: none');
  near(dof('build', 0, full), 0, 1e-6, 'a build: none');
  near(dof('break', FINISH.dofEnergy, full), 0, 1e-6, 'a loud break: none');
  assert.ok(dof('break', FINISH.dofEnergy / 2, full) > 0 && dof('break', FINISH.dofEnergy / 2, full) < 1, 'between: a share');
  near(dof('break', 0, { grit: true, bloom2: false }), 0, 1e-6, 'the budget that sheds the second octave sheds the blur');
  assert.equal(levelsOf({ ...base(), mix: settle('break'), groove: { energy: 0, kick: 0 }, off: new Set(['dof']) }).strengths.dof, 0, 'the bisect switch');
  // the blackout cue's multiplier
  const e1 = levelsOf(base()).exposure;
  near(levelsOf({ ...base(), cue: 0.5 }).exposure / e1, 0.5, 1e-9, 'the cue scales the exposure');
  assert.ok(levelsOf({ ...base(), cue: 0 }).exposure > 0, 'a cue of nothing is not black');
  // the edge smoothing's level
  assert.equal(aaLevelOf(null, null), AA.off, 'a frame with no budget');
  assert.equal(aaLevelOf({ fxaa: false }, null), AA.off, 'shed');
  assert.equal(aaLevelOf({ fxaa: true }, null), AA.fxaa);
  assert.equal(aaLevelOf({ fxaa: true }, new Set(['fxaa'])), AA.off, 'the bisect switch');
  assert.deepEqual([...AA.reach], [1, 2.5, 4.5, 8.5, 20.5], 'FXAA 3.11\'s quality preset 12');
});

ok('the depth of field word holds a strength; the readout names the shed edge smoothing', () => {
  assert.equal(debugOf('?vg-debug=dof:1').dof, 1);
  assert.equal(debugOf('?vg-debug=dof:0.5').dof, 0.5);
  assert.equal(debugOf('?vg-debug=dof:0').dof, 0);
  assert.equal(debugOf('?vg-debug=rest').dof, null);
  assert.deepEqual(debugOf('?vg-debug=dof:1,atmo:none').unknown, []);
  assert.deepEqual(debugOf('?vg-debug=dof:2').unknown, ['dof:2']);
  assert.ok(shedOf({ drift: 1, lenses: 3, fxaa: false }).includes('fxaa'));
  assert.ok(!shedOf({ drift: 1, lenses: 3, fxaa: true }).includes('fxaa'));
});

ok('the blackout cue is in the exposure only under the word light:blackout: a drop\'s cues leave the default exposure at 1', () => {
  // a rig in a drop, stepped by beats: 8 bars of its cues (about every 2 bars), the blackout among them (the word forces it)
  const dark = (asked, force) => {
    const rig = createLightRig({ seed: 9, force });
    let beat = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 8 * 4 * 2 * 15; i++) {
      const events = i % 15 === 0 ? [{ type: 'beat', beat: beat++, bpm: 120 }] : [];
      rig.step(1 / 30, { section: 'drop', events, loud: 0.5, level: 1 });
      const cue = cueOf(rig.L.exp, asked);
      lo = Math.min(lo, cue);
      hi = Math.max(hi, cue);
      // the exposure the post draws with: its default is the same as with no cue at all
      if (asked === null) assert.equal(levelsOf({ ...base(), cue }).exposure, levelsOf(base()).exposure, 'the default exposure ignores the rig\'s cue');
    }
    return { lo, hi };
  };
  const live = dark('blackout', 'blackout');
  assert.ok(live.lo < 0.2 && live.hi > 1.5, `the cue is live under the word (${live.lo.toFixed(2)} to ${live.hi.toFixed(2)})`);
  const quiet = dark(null, 'blackout');
  assert.deepEqual([quiet.lo, quiet.hi], [1, 1], 'the cue plays, the default exposure stays at 1 through a drop\'s blackouts');
  assert.deepEqual([cueOf(0.3, 'sky'), cueOf(0.3, null), cueOf(0.3, 'blackout')], [1, 1, 0.3]);
});

ok('a colour of the scene is 0 to the limit in each channel and 0 where it is not a number, on its bits and with no branch', () => {
  // three numbers that answer as a node does, their bits as whole numbers; a float maths a driver answers in its own way for a NaN
  // (a min, a max, a clamp), and a select (a branch at each read of the scene), are not there
  const cast = (From, To) => (v) => vec([...new To(new From(v.x).buffer)]);
  const vec = (x) => ({
    x,
    mul: (b) => vec(x.map((v, i) => v * b.x[i])),
    lessThanEqual: (b) => vec(x.map((v, i) => v <= b.x[i])),
  });
  const S = {
    floatBitsToUint: cast(Float32Array, Uint32Array),
    uintBitsToFloat: cast(Uint32Array, Float32Array),
    min: (a, b) => { assert.ok(a.x.every(Number.isInteger), 'a min of bits, never of floats'); return vec(a.x.map((v, i) => Math.min(v, b.x[i]))); },
    uvec3: (n) => vec([n, n, n]),
    vec3: (b) => vec(b.x.map(Number)),
  };
  const of = (...c) => POST.soundColour(S, vec(c)).x.map((v) => v + 0);
  const { SCENE_MAX } = POST;
  assert.deepEqual(of(0.25, 1, 25), [0.25, 1, 25], 'a colour of the scenes is kept');
  assert.deepEqual(of(60000, Infinity, SCENE_MAX), [SCENE_MAX, SCENE_MAX, SCENE_MAX]);
  assert.deepEqual(of(NaN, 0.5, -Infinity), [0, 0.5, 0]);
  assert.deepEqual(of(-1, -0, 0), [0, 0, 0]);
  assert.ok(SCENE_MAX > 26 && SCENE_MAX < 1000, `the limit ${SCENE_MAX} is over the brightest look and far under a half float's`);
});

ok('nothing in the chain reads the scene past that: one sampler, no other read of its texture, and the shafts\' light goes through it too', () => {
  const dir = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
  const code = (f) => readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  const post = code('tsl/post.js');
  assert.match(post, /return tex === sceneTex \? vec4\(sound\(read\.rgb\), 1\) : read;/);
  assert.match(post, /const sound = S\.Fn\(\(\[c\]\) => soundColour\(S, c\)\)\.setLayout\(/, 'one function of the shader, not a copy at each read');
  assert.match(post, /createAir\(\{[^}]*\bsound\b/);
  assert.match(code('tsl/shafts.js'), /out\.addAssign\(sound\(read\(/);
  for (const f of readdirSync(new URL('tsl/', dir)).filter((x) => x.endsWith('.js'))) {
    const src = code(`tsl/${f}`);
    assert.ok(!/sceneTex\s*\.\s*(sample|level)|texture\(\s*sceneTex/.test(src), `${f} reads the scene's texture itself`);
    // a pass of its own that is handed the scene's colour takes it through the same guard
    if (/texture\(\s*scene\b/.test(src)) assert.ok(/soundColour\(S, /.test(src) && (src.match(/texture\(\s*scene\b/g).length === 1), `${f} reads the scene once, through the guard`);
    // a file that names the texture reads it with the sampler it was handed, not one of its own
    if (f !== 'post.js' && /\bsceneTex\b/.test(src)) assert.ok(!/const at = \(tex/.test(src), `${f} has a sampler of its own`);
  }
});

console.log(`voidgarden-fx.mjs: ${n} passed`);
