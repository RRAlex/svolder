// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the river's pulses of the theme Void Garden (themes/voidgarden/layers/river-pulse.js,
// with the layer's reading in river.js and the force word in debug.js): the pick of a pattern from a seed,
// a section and the music is pure and varies per song; the pattern changes only when a section enters
// (never on a bar clock); the beats start pulses in the colour of their band; each pattern lays its
// pulses where its name says; a seed and a time give the same pulses (the stills); the budget's cap, the
// Calm level and the forced word hold; the flux is read by the water.
// Run: node voidgarden-river.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BANDS, MAX_PULSES, PATTERNS, TRAIN_STRETCH, bandOf, createRiverPulses, pickPattern, pulseNow, trainOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/river-pulse.js';
import { debugOf, readoutLines } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

const SECTIONS = ['intro', 'build', 'drop', 'break'];
const riverX = (z) => 3 * Math.sin(z / 90);
const cam = { x: 1, y: 6, z: -500 };

/** The share of each pattern over many seeds and section numbers, for a music. */
function shares(section, noisy, energy, seeds = 300) {
  const c = Object.fromEntries(PATTERNS.map((p) => [p, 0]));
  for (let seed = 1; seed <= seeds; seed++) {
    for (let index = 0; index < 4; index++) c[pickPattern({ seed, index, section, noisy, energy })]++;
  }
  const total = seeds * 4;
  return Object.fromEntries(PATTERNS.map((p) => [p, c[p] / total]));
}

const beatEvents = (beat) => [{ type: 'beat', beat, bpm: 120 }];
const groove = (o = {}) => ({ kick: 0, snare: 0, hat: 0, energy: 0.6, bpm: 120, ...o });

/** Step `beats` beats of a feed of events from a fresh river of `seed`; returns the river. */
function run(seed, beats, { force = null, input = {} } = {}) {
  const r = createRiverPulses();
  if (force) r.force(force);
  r.reset(seed);
  let t = 0;
  for (let b = 1; b <= beats; b++) {
    t = b * 0.5;
    r.step({
      t, cam, events: beatEvents(b), groove: groove({ kick: b % 2 ? 0.8 : 0, snare: b % 2 ? 0 : 0.8 }),
      section: 'build', noisy: 0.2, riverX, hero: { x: 12, z: -540 }, ...input,
    });
  }
  return { r, t };
}

ok('four patterns, each named once; three bands', () => {
  assert.deepEqual([...PATTERNS], ['chase', 'strobe', 'spread', 'ripples']);
  assert.equal(new Set(PATTERNS).size, PATTERNS.length);
  assert.deepEqual([...BANDS], ['bass', 'mid', 'high']);
  assert.ok(MAX_PULSES >= 4 && MAX_PULSES % 2 === 0);
});

ok('a pick is pure and every pattern is reachable', () => {
  const a = pickPattern({ seed: 9, index: 2, section: 'drop', noisy: 0.7, energy: 0.8 });
  assert.equal(a, pickPattern({ seed: 9, index: 2, section: 'drop', noisy: 0.7, energy: 0.8 }));
  const all = new Set();
  for (const section of SECTIONS) {
    for (const [noisy, energy] of [[0.1, 0.2], [0.8, 0.9], [0.4, 0.5]]) {
      for (let seed = 1; seed < 80; seed++) all.add(pickPattern({ seed, index: 1, section, noisy, energy }));
    }
  }
  assert.equal(all.size, PATTERNS.length);
});

ok('the music picks: a noisy dense drop strobes most, a quiet break ripples most, a steady clean drop chases', () => {
  const drop = shares('drop', 0.85, 0.9);
  const quiet = shares('break', 0.05, 0.1);
  const steady = shares('drop', 0.15, 0.7);
  const top = (s) => Object.entries(s).sort((a, b) => b[1] - a[1])[0][0];
  assert.equal(top(drop), 'strobe', JSON.stringify(drop));
  assert.equal(top(quiet), 'ripples', JSON.stringify(quiet));
  assert.equal(top(steady), 'chase', JSON.stringify(steady));
  // and every pattern keeps a share in each case: no music is stuck on one
  for (const s of [drop, quiet, steady]) for (const p of PATTERNS) assert.ok(s[p] > 0.01, `${p} ${s[p]}`);
});

ok('two songs differ: the same sections of other seeds pick other patterns', () => {
  const song = (seed) => SECTIONS.map((section, index) => pickPattern({
    seed, index, section, noisy: 0.4, energy: 0.6,
  })).join(',');
  const songs = new Set();
  for (let seed = 1; seed <= 40; seed++) songs.add(song(seed));
  assert.ok(songs.size >= 15, `${songs.size} different songs of 40`);
});

ok('the pattern changes only when a section enters: 400 beats on no section event keep it', () => {
  const r = createRiverPulses();
  r.reset(77);
  const first = r.pattern;
  for (let b = 1; b <= 400; b++) {
    r.step({
      t: b * 0.5, cam, events: beatEvents(b), groove: groove({ kick: 0.7 }), section: 'build', riverX,
    });
    assert.equal(r.pattern, first, `beat ${b}`);
  }
  // sections entering ask again: over many sections the pattern is not one thing
  const seen = new Set();
  const names = ['drop', 'break', 'build', 'drop', 'intro', 'break', 'drop', 'build'];
  names.forEach((section, i) => {
    r.step({
      t: 300 + i, cam, events: [{ type: 'section', section }], groove: groove(), section, noisy: 0.5, riverX,
    });
    seen.add(r.pattern);
  });
  assert.ok(seen.size >= 2, [...seen].join());
});

ok('a beat is drawn in its band: the kick bass, the snare mid, the hat high, and a quiet beat by its place', () => {
  assert.equal(bandOf({ kick: 0.9, snare: 0.2, hat: 0.1 }), 0);
  assert.equal(bandOf({ kick: 0.2, snare: 0.9, hat: 0.1 }), 1);
  assert.equal(bandOf({ kick: 0.1, snare: 0.2, hat: 0.9 }), 2);
  const quiet = new Set();
  for (let beat = 0; beat < 64; beat++) quiet.add(bandOf({ beat, seed: 5 }));
  assert.equal(quiet.size, 3);
  assert.equal(bandOf({ beat: 1, seed: 5 }), 1);
  assert.equal(bandOf({ beat: 3, seed: 5 }), 1);
  // a pulse carries the band of its beat
  const r = createRiverPulses();
  r.reset(1);
  r.force('chase');
  r.step({ t: 1, cam, events: beatEvents(1), groove: groove({ hat: 0.9 }), riverX });
  assert.equal(r.pulses.find((p) => p.amp > 0).band, 2);
});

ok('chase: a front a beat from just ahead of the camera, running down the river', () => {
  const { r, t } = run(3, 6, { force: 'chase' });
  const live = r.pulses.filter((p) => p.amp > 0);
  assert.equal(live.length, 6);
  for (const p of live) {
    assert.equal(p.kind, 0);
    assert.ok(Math.abs(p.oz - (cam.z - 4)) < 1e-9);
    assert.ok(p.speed > 20);
  }
  const out = new Float64Array(8);
  const p = live[0];
  pulseNow(p, p.born + 1, out);
  assert.ok(out[2] > 20 && out[3] > 0);
  assert.ok(t > 0);
});

ok('strobe: three bars of light in place ahead of the flight, short lived, no running', () => {
  const { r } = run(3, 1, { force: 'strobe' });
  const live = r.pulses.filter((p) => p.amp > 0);
  assert.equal(live.length, 3);
  assert.deepEqual(live.map((p) => p.speed), [0, 0, 0]);
  assert.equal(new Set(live.map((p) => p.oz)).size, 3);
  for (const p of live) assert.ok(p.oz < cam.z && p.life < 1);
  assert.ok(new Set(live.map((p) => p.band)).size > 1, 'the bars take different bands');
});

ok('spread: a ring from the river centre ahead; ripples: rings from the sphere over the water', () => {
  const s = run(3, 1, { force: 'spread' }).r.pulses.find((p) => p.amp > 0);
  assert.equal(s.kind, 1);
  assert.ok(Math.abs(s.oz - (cam.z - 40)) < 1e-9);
  assert.ok(Math.abs(s.ox - riverX(s.oz)) < 1e-9);
  const rp = run(3, 1, { force: 'ripples' }).r.pulses.find((p) => p.amp > 0);
  assert.equal(rp.kind, 1);
  // the reflection: from the camera toward the sphere's foot by camY / (camY + heroY); hero y 0 is its foot
  const high = run(3, 1, { force: 'ripples', input: { hero: { x: 12, y: 18, z: -540 } } })
    .r.pulses.find((p) => p.amp > 0);
  assert.ok(Math.abs(high.ox - (cam.x + 11 * 0.25)) < 1e-9);
  assert.ok(Math.abs(high.oz - (cam.z - 40 * 0.25)) < 1e-9);
  assert.ok(Math.abs(rp.ox - 12) < 1e-6 && Math.abs(rp.oz + 540) < 1e-6);
  assert.equal(s.solid, 1);
  assert.equal(rp.solid, 0);
  // with no sphere the ripples start ahead of the camera
  const lone = run(3, 1, { force: 'ripples', input: { hero: null } }).r.pulses.find((p) => p.amp > 0);
  assert.ok(lone.oz < cam.z);
});

ok('the first pick of a seed reads the music; a reseed counts as a section entry', () => {
  const quiet = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const r = createRiverPulses();
    r.reset(seed);
    r.step({ t: 0, cam, events: [], groove: groove({ energy: 0.1 }), section: 'break', noisy: 0.05, riverX });
    quiet.add(r.pattern);
    assert.equal(r.pattern, pickPattern({ seed, index: 0, section: 'break', energy: 0.1, noisy: 0.05 }));
  }
  assert.ok(quiet.size >= 2);
  const r = createRiverPulses();
  r.reset(3);
  r.step({ t: 0, cam, events: [], groove: groove(), section: 'build', riverX });
  const idx = r.state.index;
  r.step({ t: 1, cam, events: [{ type: 'reseed', seed: 9 }], groove: groove(), section: 'intro', riverX });
  assert.equal(r.state.index, idx + 1);
});

ok('a frame with events [] and no looping draws pulses (the stills); only a looping frame uses its events', () => {
  const src = readFileSync(
    new URL('../../../bins/svolderd/web/themes/voidgarden/layers/river.js', import.meta.url), 'utf8',
  );
  assert.ok(/frame\.looping && Array\.isArray\(frame\.events\) \? frame\.events : null/.test(src));
  const r = createRiverPulses();
  r.reset(5);
  // what the layer hands a still: the events as an empty list, no looping flag -> events null
  const events = ({ looping, events: e }) => (looping && Array.isArray(e) ? e : null);
  r.step({ t: 20.3, cam, events: events({ events: [] }), groove: groove(), section: 'build', riverX });
  assert.ok(r.pulses.filter((p) => p.amp > 0).length >= 5);
  const live = createRiverPulses();
  live.reset(5);
  live.step({ t: 20.3, cam, events: events({ looping: true, events: [] }), groove: groove(), riverX });
  assert.equal(live.pulses.filter((p) => p.amp > 0).length, 0);
});

ok('a pulse rises fast, falls slowly and is gone at the end of its life', () => {
  const p = { ox: 0, oz: 0, born: 10, amp: 1, kind: 0, band: 0, speed: 40, width: 5, life: 3 };
  const out = new Float64Array(8);
  assert.equal(pulseNow(p, 9.9, out)[3], 0);
  const early = pulseNow(p, 10.1, out)[3];
  const mid = pulseNow(p, 11.5, out)[3];
  const late = pulseNow(p, 12.9, out)[3];
  assert.ok(early > 0.8 && mid < early && late < mid && late > 0);
  assert.equal(pulseNow(p, 13.1, out)[3], 0);
  assert.equal(pulseNow(p, 11, out)[2], 40);
});

ok('a seed and a time give the same pulses with no events (the stills), whatever the steps between', () => {
  const state = (seed, t, steps) => {
    const r = createRiverPulses();
    r.reset(seed);
    const input = { cam, groove: groove(), section: 'build', noisy: 0.3, riverX, hero: { x: 4, z: -520 } };
    for (const s of steps) r.step({ ...input, t: s });
    r.step({ ...input, t });
    const out = new Float64Array(8);
    // the pool's slots turn with the history; what is drawn is the set
    return r.pulses.map((p) => [...pulseNow(p, t, out)].map((v) => +v.toFixed(9)))
      .sort((x, y) => x[2] - y[2] || x[5] - y[5]);
  };
  const a = state(5, 20.3, []);
  assert.deepEqual(a, state(5, 20.3, []));
  assert.deepEqual(a, state(5, 20.3, [19.9, 20.0, 20.1]));
  assert.ok(a.some((p) => p[3] > 0), 'a still has pulses on the water');
  assert.notDeepEqual(a, state(5, 21.1, []));
  assert.notDeepEqual(a, state(6, 20.3, []));
});

ok('the budget: a cap of 4 uses four slots, a cap of 0 starts none', () => {
  const half = run(2, 30, { input: { cap: 4 } }).r.pulses;
  assert.ok(half.slice(4).every((p) => p.amp === 0));
  assert.ok(half.slice(0, 4).some((p) => p.amp > 0));
  const none = run(2, 30, { input: { cap: 0 } }).r.pulses;
  assert.ok(none.every((p) => p.amp === 0));
  const full = run(2, 30, { force: 'chase' }).r.pulses;
  assert.equal(full.filter((p) => p.amp > 0).length, MAX_PULSES);
});

ok('Calm: no strobe, half the strength, a slower front', () => {
  const loud = run(3, 1, { force: 'strobe' }).r.pulses.filter((p) => p.amp > 0);
  const calm = run(3, 1, { force: 'strobe', input: { calm: true } }).r.pulses.filter((p) => p.amp > 0);
  assert.equal(calm.length, 1);
  assert.equal(calm[0].kind, 0);
  assert.ok(calm[0].speed > 0);
  assert.ok(calm[0].amp < loud[0].amp * 0.6);
});

ok('a seed change clears the pool; the forced word holds through it', () => {
  const { r } = run(4, 10);
  assert.ok(r.pulses.some((p) => p.amp > 0));
  r.force('spread');
  r.reset(5);
  assert.ok(r.pulses.every((p) => p.amp === 0));
  assert.equal(r.pattern, 'spread');
  r.step({ t: 1, cam, events: [{ type: 'section', section: 'drop' }], groove: groove(), riverX });
  assert.equal(r.pattern, 'spread');
  r.force(null);
  r.reset(5);
  assert.ok(PATTERNS.includes(r.pattern));
});

ok('?vg-debug=river:<pattern> asks one pattern; the readout names it; other words are unaffected', () => {
  for (const p of PATTERNS) assert.equal(debugOf(`?vg-debug=river:${p}`).river, p);
  assert.equal(debugOf('?vg-debug=river:nope').river, null);
  assert.deepEqual(debugOf('?vg-debug=river:nope').unknown, ['river:nope']);
  const d = debugOf('?vg-debug=river:strobe,noland,lens:ikeda');
  assert.deepEqual(d.unknown, []);
  assert.equal(d.river, 'strobe');
  assert.deepEqual(d.switches, ['noland']);
  assert.equal(debugOf('?vg-debug').river, null);
  const lines = readoutLines({
    perf: { river: 'strobe' }, fps: 0, canvas: [1, 1], dpr: 1, switches: [], river: 'strobe',
  });
  assert.ok(lines.includes('river strobe (kept)'));
  assert.ok(readoutLines({
    perf: { river: 'chase' }, fps: 0, canvas: [1, 1], dpr: 1, switches: [],
  }).includes('river chase'));
});

ok('the layer reads the flux (ripple density) and sheds the pulses with the water detail; the step allocates nothing', () => {
  const src = readFileSync(
    new URL('../../../bins/svolderd/web/themes/voidgarden/layers/river.js', import.meta.url), 'utf8',
  );
  assert.ok(/u\.flux/.test(src), 'the water reads u.flux');
  assert.ok(/detail\.greaterThan\(0\.25\)/.test(src), 'the pulses are shed at the last water step');
  assert.ok(/ASKED\?\.river/.test(src));
  const pulse = readFileSync(
    new URL('../../../bins/svolderd/web/themes/voidgarden/layers/river-pulse.js', import.meta.url), 'utf8',
  );
  assert.ok(!/Math\.random|Date\.now|performance\.now/.test(pulse), 'pure');
  const body = pulse.slice(pulse.indexOf('function place'), pulse.indexOf('export function pulseNow'));
  assert.ok(!/=>|\.map\(|\.filter\(|\.forEach\(|\[\.\.\.|\{ *\.\.\./.test(body), 'no closure, copy or spread in a step');
  assert.ok(/state: \(\) =>/.test(src) && /ctx\.river/.test(src));
  assert.ok(!/\bselect\b/.test(src.slice(src.indexOf('} = S;') - 300, src.indexOf('} = S;'))));
});

ok('ripples travel about twice as far as the first look (57 units) and fade out at the end, not cut', () => {
  const rp = run(3, 1, { force: 'ripples' }).r.pulses.find((p) => p.amp > 0);
  const reach = rp.speed * rp.life;
  assert.ok(reach >= 105 && reach <= 125, `reach ${reach}`);
  const out = new Float64Array(8);
  const at = (f) => pulseNow(rp, rp.born + rp.life * f, out)[3];
  // fading: monotone down after the rise, small by the last tenth, then nothing
  let prev = at(0.1);
  for (let f = 0.2; f < 1; f += 0.1) { const a = at(f); assert.ok(a < prev, `rises again at ${f}`); prev = a; }
  assert.ok(at(0.9) < 0.02 * rp.amp, 'cut, not faded');
  assert.equal(at(1.01), 0);
  // the rings' spacing is the shader's, from the flux, not the pulse's speed: it is untouched
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/layers/river.js', import.meta.url), 'utf8');
  assert.ok(/float\(3\.2\)\.sub\(u\.flux\.mul\(2\.2\)\)/.test(src));
  // the calm level halves the speed, still bounded
  const calm = run(3, 1, { force: 'ripples', input: { calm: true } }).r.pulses.find((p) => p.amp > 0);
  assert.ok(calm.speed * calm.life < 1.5 * reach);
});

ok('the rings stay as close together: the train covers at least the first look\'s share of the gap between beats', () => {
  const rp = run(3, 1, { force: 'ripples' }).r.pulses.find((p) => p.amp > 0);
  const BASE_SPEED = 15;
  assert.ok(rp.speed / BASE_SPEED <= TRAIN_STRETCH + 1e-9, 'the stretch follows the speed ratio');
  for (const flux of [0, 0.2, 0.6]) {
    const now = trainOf(rp.width, flux) / (rp.speed / 2); // train length over the gap between beats
    const was = rp.width * (flux * 6 + 1.5) / (BASE_SPEED / 2);
    assert.ok(now >= was - 1e-9, `flux ${flux}: ${now} < ${was}`);
  }
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/layers/river.js', import.meta.url), 'utf8');
  assert.ok(/flux\.mul\(6\)\.add\(1\.5\)\)\.mul\(TRAIN_STRETCH\)/.test(src), 'the shader does not stretch the train');
});

ok('a smaller pool lives shorter: a reused ripple slot has faded before it is reborn', () => {
  for (const cap of [8, 4, 2]) {
    const rp = run(3, 1, { force: 'ripples', input: { cap } }).r.pulses.find((p) => p.amp > 0);
    const reuse = cap / 2; // seconds to the slot's next birth (a beat every half second)
    const out = new Float64Array(8);
    const a = pulseNow(rp, rp.born + Math.min(reuse, rp.life * 0.999), out)[3];
    assert.ok(a <= 0.05 * rp.amp + 1e-9 || reuse >= rp.life, `cap ${cap}: ${a}`);
    assert.ok(rp.life <= reuse + 1e-9 || cap === 8, `cap ${cap} life ${rp.life}`);
  }
});

console.log(`voidgarden-river: ${n} ok`);
