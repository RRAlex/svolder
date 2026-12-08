/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Void Garden's lenses (themes/voidgarden/layers/lens.js, with the
// strength in tsl/post.js and the force switch in debug.js): the pick of a lens from a seed and the
// music is pure; the Ikeda comes to noisy dense tracks and drops, the soft styles to quiet ones; every
// style and every shape is reachable; the shapes' signed distances have the bounds their names say; one
// lens at a time, none in Calm or while muted, the sphere's shapes follow the sphere, and a forced
// one stays on; the budget's grit step drops the lens (and the old barcode accent still draws).
// Run: node voidgarden-lens.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  IKEDA_PURE_ALPHA, SHAPES, STYLES, STRIPS_ALPHA, createLens, prepareAhead, noisyOf, pickLens, shapeSdf, spiralOf, stayBars,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { createAccents } from '../../../bins/svolderd/web/themes/voidgarden/layers/post.js';
import {
  EFFECTS, GRIT, createMix, levelsOf,
} from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';

import { createLens as createTslLens, createLensUniforms } from '../../../bins/svolderd/web/themes/voidgarden/tsl/lens.js';
import { lensPlanKey } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import {
  LENS_ON, createLensPlans, planOfLevels,
} from '../../../bins/svolderd/web/themes/voidgarden/tsl/lens-plans.js';

import { hashStr, mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import { vOf, swap, digestOf } from './fixtures/vj-parts.mjs';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { lensOfStyle, rankLenses } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

const SECTIONS = ['intro', 'build', 'drop', 'break'];

/** The picks of `seeds` seeds, over four pick numbers and every section, for a music. */
function picks(noisy, energy, seeds = 120) {
  const out = [];
  for (let seed = 1; seed <= seeds; seed++) {
    for (const section of SECTIONS) {
      for (let index = 0; index < 4; index++) {
        const p = pickLens({ seed, index, section, noisy, energy });
        if (p) out.push({ ...p, section });
      }
    }
  }
  return out;
}

ok('at least 8 styles and 9 shapes, each named once, the Ikeda first', () => {
  assert.ok(STYLES.length >= 8 && SHAPES.length >= 8);
  assert.equal(new Set(STYLES).size, STYLES.length);
  assert.equal(new Set(SHAPES).size, SHAPES.length);
  assert.equal(STYLES[0], 'ikeda');
  for (const want of ['thermal', 'dither', 'glyphs', 'kaleidoscope', 'mirror', 'split', 'crt', 'sort',
    'slit', 'posterize', 'toon', 'halftone', 'fisheye', 'shatter']) assert.ok(STYLES.includes(want), want);
  for (const want of ['ring', 'circle', 'triangle', 'hexagon', 'band', 'blob', 'sphere', 'strips',
    'full']) assert.ok(SHAPES.includes(want), want);
});

ok('a pick is pure: the same seed, number, section and music give the same lens, other seeds differ', () => {
  const a = pickLens({ seed: 42, index: 3, section: 'drop', noisy: 0.8, energy: 0.9 });
  const b = pickLens({ seed: 42, index: 3, section: 'drop', noisy: 0.8, energy: 0.9 });
  assert.deepEqual(a, b);
  const all = new Set();
  for (let seed = 1; seed < 60; seed++) {
    const p = pickLens({ seed, index: 1, section: 'drop', noisy: 0.6, energy: 0.7 });
    all.add(p ? `${p.style}/${p.shape}` : 'none');
  }
  assert.ok(all.size > 8, `${all.size} different picks over 59 seeds`);
});

ok('the Ikeda is weighted to noisy dense music and drops: far more of the picks than on a quiet track', () => {
  const noisy = picks(0.9, 0.9);
  const quiet = picks(0.1, 0.25);
  const share = (list) => list.filter((p) => p.style === 'ikeda').length / list.length;
  assert.ok(share(noisy) > 0.3, `noisy ${share(noisy)}`);
  assert.ok(share(quiet) < 0.08, `quiet ${share(quiet)}`);
  assert.ok(share(noisy) > 4 * share(quiet));
  // a quiet track draws the soft styles
  const soft = (list) => list.filter((p) => ['mirror', 'fisheye', 'kaleidoscope', 'thermal',
    'posterize', 'halftone'].includes(p.style)).length / list.length;
  assert.ok(soft(quiet) > soft(noisy));
  // a noisy track draws a lens more often than a quiet one
  assert.ok(noisy.length > quiet.length * 1.3, `${noisy.length} against ${quiet.length}`);
  // the ring is the Ikeda's main form
  const ikedas = noisy.filter((p) => p.style === 'ikeda');
  assert.ok(ikedas.filter((p) => p.shape === 'ring').length > ikedas.length * 0.25);
});

ok('the Ikeda is pure black and white only on a drop of a noisy track, tinted and blended elsewhere', () => {
  for (const [noisy, energy] of [[0.9, 0.9], [0.1, 0.2], [0.5, 0.5], [0.7, 0.4]]) {
    for (const p of picks(noisy, energy, 80)) {
      if (p.pure) {
        assert.equal(p.style, 'ikeda');
        assert.equal(p.section, 'drop');
        assert.ok(noisy > 0.55);
      }
    }
  }
  const noisyDrop = picks(0.9, 0.9).filter((p) => p.section === 'drop' && p.style === 'ikeda');
  assert.ok(noisyDrop.length > 10 && noisyDrop.every((p) => p.pure));
  const quiet = picks(0.2, 0.3).filter((p) => p.style === 'ikeda');
  assert.ok(quiet.every((p) => !p.pure));
});

ok('every style and every shape is reachable from some seed and music', () => {
  const styles = new Set();
  const shapes = new Set();
  for (const [noisy, energy] of [[0.9, 0.9], [0.1, 0.2], [0.5, 0.5], [0.8, 0.3], [0.3, 0.9]]) {
    for (const p of picks(noisy, energy, 150)) {
      styles.add(p.style);
      shapes.add(p.shape);
    }
  }
  for (const s of STYLES) assert.ok(styles.has(s), `style ${s} is never picked`);
  for (const s of SHAPES) assert.ok(shapes.has(s), `shape ${s} is never picked`);
});

ok('the noise reads from the flatness first and the flux second, 0 to 1', () => {
  assert.equal(noisyOf(0, 0), 0);
  assert.ok(noisyOf(1, 1) <= 1);
  assert.ok(noisyOf(0.8, 0) > noisyOf(0.2, 0));
  assert.ok(noisyOf(0.3, 0.5) > noisyOf(0.3, 0));
});

/** The inside's share of a unit square of a shape (a 100 by 100 grid), and the signed distance there. */
function inside(shape, p) {
  let n0 = 0;
  for (let j = 0; j < 100; j++) {
    for (let i = 0; i < 100; i++) if (shapeSdf(shape, (i + 0.5) / 100, (j + 0.5) / 100, p) < 0) n0++;
  }
  return n0 / 10000;
}

ok('the shapes\' signed distances have the bounds their names say', () => {
  const p = { cx: 0.5, cy: 0.5, r: 0.2, rot: 0, ph: 0, asp: 1.6 };
  // the ring: a hole at the middle, the ring at the radius, nothing far out
  assert.ok(shapeSdf('ring', 0.5, 0.5, p) > 0, 'the ring has a hole');
  assert.ok(shapeSdf('ring', 0.5 + 0.2 / 1.6, 0.5, p) < 0, 'the ring at its radius');
  assert.ok(shapeSdf('ring', 0.5 + 0.6 / 1.6, 0.5, p) > 0);
  // a sphere's ring clears the sphere: with the director's ring size (1.75 of the sphere's radius)
  const R = 0.1;
  const ringP = { ...p, r: R * 1.75 };
  for (let a = 0; a < 6.3; a += 0.3) {
    assert.ok(shapeSdf('ring', 0.5 + (R * Math.cos(a)) / 1.6, 0.5 + R * Math.sin(a), ringP) > 0,
      'the sphere sits in the ring\'s hole');
  }
  assert.ok(shapeSdf('circle', 0.5, 0.5, p) < 0 && shapeSdf('circle', 0.5 + 0.3 / 1.6, 0.5, p) > 0);
  assert.ok(shapeSdf('sphere', 0.5, 0.5, p) < 0);
  near(shapeSdf('circle', 0.5 + 0.3 / 1.6, 0.5, p), 0.1, 1e-9, 'a circle\'s distance is exact');
  assert.ok(shapeSdf('triangle', 0.5, 0.5, p) < 0 && shapeSdf('triangle', 0.5, 0.95, p) > 0);
  assert.ok(shapeSdf('hexagon', 0.5, 0.5, p) < 0 && shapeSdf('hexagon', 0.5 + 0.4 / 1.6, 0.5, p) > 0);
  assert.ok(shapeSdf('band', 0.05, 0.5, p) < 0 && shapeSdf('band', 0.5, 0.5 + 0.2, p) > 0,
    'the band runs across, not up');
  assert.ok(shapeSdf('blob', 0.5, 0.5, p) < 0 && shapeSdf('blob', 0.5 + 0.5 / 1.6, 0.5, p) > 0);
  assert.ok(shapeSdf('strips', 0.02, 0.5, { ...p, r: 0.07 }) < 0);
  assert.ok(shapeSdf('strips', 0.98, 0.1, { ...p, r: 0.07 }) < 0);
  assert.ok(shapeSdf('strips', 0.5, 0.5, { ...p, r: 0.07 }) > 0);
  for (const [x, y] of [[0, 0], [0.5, 0.5], [1, 1], [0.2, 0.9]]) assert.ok(shapeSdf('full', x, y, p) < 0);
  // the areas: a shape is a part of the picture, not all of it and not none
  for (const [shape, lo, hi] of [['ring', 0.02, 0.25], ['circle', 0.02, 0.3], ['triangle', 0.02, 0.3],
    ['hexagon', 0.02, 0.3], ['band', 0.1, 0.5], ['blob', 0.02, 0.3], ['sphere', 0.02, 0.3]]) {
    const share = inside(shape, p);
    assert.ok(share > lo && share < hi, `${shape} covers ${share}`);
  }
  // the lens turns: the same point is in a turned triangle and not in the first
  const turned = { ...p, rot: Math.PI };
  assert.ok(shapeSdf('triangle', 0.5, 0.5 + 0.17, p) !== shapeSdf('triangle', 0.5, 0.5 + 0.17, turned));
});

function near(got, want, eps, what) {
  assert.ok(Math.abs(got - want) <= eps, `${what}: ${got} is not within ${eps} of ${want}`);
}

/** A director run `seconds` seconds at `rate` steps a second; the trace of its states. */
function run({ seed = 5, seconds = 120, rate = 30, section = 'drop', ...more }) {
  const lens = createLens();
  lens.reset(seed);
  const trace = [];
  const dt = 1 / rate;
  for (let i = 0; i < seconds * rate; i++) {
    lens.step(dt, { section, bpm: 128, energy: 0.8, flat: 0.8, flux: 0.5, entered: i === 0, ...more });
    trace.push({ on: lens.state.on, amt: lens.state.amt, style: lens.state.name, shape: lens.state.shapeName,
      cx: lens.state.cx, cy: lens.state.cy });
  }
  return { lens, trace };
}

ok('a lens runs a few bars, rests, and the next pick follows: one at a time, on for a good part of a noisy drop', () => {
  const { trace } = run({ seconds: 180 });
  const onShare = trace.filter((t) => t.amt > 0.5).length / trace.length;
  assert.ok(onShare > 0.3 && onShare < 0.95, `on ${onShare}`);
  const seen = new Set(trace.filter((t) => t.on).map((t) => `${t.style}/${t.shape}`));
  assert.ok(seen.size >= 3, `${seen.size} lenses in 3 minutes`);
  for (const t of trace) assert.ok(t.amt >= 0 && t.amt <= 1.0000001);
  // a lens is never two at once: the state is one style and one shape
  for (const t of trace) if (t.on) assert.ok(STYLES.includes(t.style) && SHAPES.includes(t.shapeName ?? t.shape));
});

ok('a quiet intro draws fewer lenses than a noisy drop', () => {
  const noisyDrop = run({ seconds: 240, section: 'drop' }).trace.filter((t) => t.amt > 0.5).length;
  const quietIntro = run({ seconds: 240, section: 'intro', flat: 0.1, flux: 0, energy: 0.2 })
    .trace.filter((t) => t.amt > 0.5).length;
  assert.ok(noisyDrop > quietIntro * 1.5, `${noisyDrop} against ${quietIntro}`);
});

ok('the director is the same at 30, 60 and 144 steps a second (the same lenses, in the same order)', () => {
  const order = (rate) => {
    const seen = [];
    for (const t of run({ rate, seconds: 120 }).trace) {
      const key = t.on ? `${t.style}/${t.shape}` : null;
      if (key && seen[seen.length - 1] !== key) seen.push(key);
    }
    return seen.join(' ');
  };
  const a = order(30);
  assert.equal(order(60), a);
  assert.equal(order(144), a);
});

ok('no lens in Calm or while muted, and it fades out when one begins', () => {
  assert.ok(run({ calm: true }).trace.every((t) => t.amt === 0));
  assert.ok(run({ mute: true }).trace.every((t) => t.amt === 0));
  const lens = createLens();
  lens.reset(5);
  let was = 0;
  for (let i = 0; i < 30 * 40; i++) {
    lens.step(1 / 30, { section: 'drop', bpm: 128, energy: 0.8, flat: 0.8, flux: 0.5, entered: i === 0 });
    was = Math.max(was, lens.state.amt);
  }
  assert.ok(was > 0.9, 'it was on');
  for (let i = 0; i < 30; i++) lens.step(1 / 30, { section: 'drop', calm: true });
  assert.equal(lens.state.amt, 0, 'a second in Calm: gone');
});

ok('the ring and the sphere\'s own shape sit on the sphere and follow it; the others drift over the picture', () => {
  const lens = createLens();
  lens.reset(1);
  lens.force('ikeda', 'ring');
  lens.step(0.1, { sphere: { x: 0.3, y: 0.6, r: 0.1 } });
  assert.equal(lens.state.cx, 0.3);
  assert.equal(lens.state.cy, 0.6);
  assert.ok(lens.state.r >= 0.1 * 1.75 - 1e-9, 'the ring clears the sphere');
  lens.step(0.1, { sphere: { x: 0.7, y: 0.4, r: 0.1 } });
  assert.equal(lens.state.cx, 0.7);
  lens.force('thermal', 'sphere');
  lens.step(0.1, { sphere: { x: 0.2, y: 0.5, r: 0.08 } });
  assert.equal(lens.state.cx, 0.2);
  near(lens.state.r, 0.08 * 1.05, 1e-9, 'the sphere shape follows its radius');
  lens.force('thermal', 'hexagon');
  const xs = new Set();
  for (let i = 0; i < 200; i++) {
    lens.step(0.2, { sphere: { x: 0.2, y: 0.5, r: 0.08 } });
    xs.add(lens.state.cx.toFixed(2));
  }
  assert.ok(xs.size > 20, 'a hexagon drifts');
  for (const x of xs) assert.ok(x > 0.2 && x < 0.8);
});

ok('a forced style and shape stay on in any section, in Full, and the music does not change them', () => {
  const lens = createLens();
  lens.reset(9);
  lens.force('fisheye', 'circle');
  for (let i = 0; i < 600; i++) {
    lens.step(1 / 30, { section: SECTIONS[((i / 100) | 0) % 4], entered: i % 100 === 0, flat: i / 600 });
  }
  assert.equal(lens.state.name, 'fisheye');
  assert.equal(lens.state.shapeName, 'circle');
  assert.ok(lens.state.amt > 0.95);
  lens.force(null, null);
  assert.equal(lens.state.name, 'fisheye', 'released, it runs out like any other');
  for (let i = 0; i < 30 * 8; i++) lens.step(1 / 30, { section: 'drop', calm: false });
  assert.ok(lens.state.name !== 'fisheye' || lens.state.shapeName !== 'circle' || !lens.state.on,
    'it ran out');
});

ok('a seed\'s start leaves nothing of the lens before it', () => {
  const { lens } = run({ seconds: 30 });
  lens.reset(7);
  assert.equal(lens.state.amt, 0);
  assert.equal(lens.state.on, false);
});

ok('the lens is a strength of the post chain: its envelope, 0 in Calm, and the budget\'s grit step drops it', () => {
  assert.ok(EFFECTS.includes('lens') && GRIT.includes('lens'));
  const mix = createMix();
  const base = {
    u: { loud: 0.5, bass: 0.5 }, groove: { kick: 0.5, energy: 0.7 }, mix: mix.state,
    accents: { barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 }, signal: { vhs: 0, block: 0, sort: 0 },
    budget: { grit: true, bloom2: true }, lens: { style: 0, shape: 0, amt: 0.8, pure: 0, r: 0.2, cx: 0.5, cy: 0.5 },
  };
  assert.equal(levelsOf(base).strengths.lens, 0.8);
  assert.equal(levelsOf({ ...base, calm: true }).strengths.lens, 0);
  assert.equal(levelsOf({ ...base, budget: { grit: false, bloom2: true } }).strengths.lens, 0);
  assert.equal(levelsOf({ ...base, off: new Set(['lens']) }).strengths.lens, 0);
  assert.equal(levelsOf(base).lens, base.lens, 'the shader reads the director\'s own state, no copy');
  assert.equal(levelsOf({ ...base, lens: undefined }).strengths.lens, 0, 'no lens: at rest');
});

ok('the old barcode accent still comes through its own strength, in the grit step, never in Calm', () => {
  const accents = createAccents();
  accents.fire('barcode', { t: 1, dur: 1 });
  accents.step(0.2);
  const mix = createMix();
  const input = {
    u: {}, groove: { kick: 0, energy: 0.5 }, mix: mix.state, accents: accents.levels(),
    signal: { vhs: 0, block: 0, sort: 0 }, budget: { grit: true, bloom2: true },
  };
  assert.ok(levelsOf(input).strengths.barcode > 0.5);
  assert.equal(levelsOf({ ...input, budget: { grit: false, bloom2: true } }).strengths.barcode, 0);
  assert.equal(levelsOf({ ...input, calm: true }).strengths.barcode, 0);
});

ok('?vg-debug=lens:<style>,shape:<shape> forces a lens; a style alone takes the ring, a bad name is unknown', () => {
  const a = debugOf('?vg-debug=lens:halftone,shape:hexagon');
  assert.deepEqual(a.force, { style: 'halftone', shape: 'hexagon', pure: false });
  assert.deepEqual(a.unknown, []);
  assert.deepEqual(debugOf('?vg-debug=lens:crt').force, { style: 'crt', shape: 'ring', pure: false });
  assert.deepEqual(debugOf('?vg-debug=lens:ikeda,shape:full,pure:1').force, { style: 'ikeda', shape: 'full', pure: true });
  assert.deepEqual(debugOf('?vg-debug=pure:1').unknown, []);
  assert.deepEqual(debugOf('?vg-debug=shape:band').force, { style: 'ikeda', shape: 'band', pure: false });
  const b = debugOf('?vg-debug=lens:nonsense,nosky');
  assert.equal(b.force, null);
  assert.deepEqual(b.unknown, ['lens:nonsense']);
  assert.ok(b.off.has('sky'));
  assert.equal(debugOf('?vg-debug').force, null);
  assert.equal(debugOf(''), null);
});

ok('the lens files hold no clock and no random: seeded streams only', () => {
  for (const f of ['layers/lens.js', 'tsl/lens.js']) {
    const src = readFileSync(new URL(`../../../bins/svolderd/web/themes/voidgarden/${f}`, import.meta.url), 'utf8');
    assert.ok(!/Math\.random|Date\.now|performance\.now/.test(src), f);
  }
});

/** A run with real bar starts (a beat event every fourth beat at 128 bpm), `seconds` long. */
function runBars({ seed = 5, seconds = 240, rate = 30, section = 'drop' }) {
  const lens = createLens();
  lens.reset(seed);
  const barS = 240 / 128;
  const trace = [];
  let nextBar = 0;
  const input = { section, bpm: 128, energy: 0.8, flat: 0.8, flux: 0.5, entered: true, bar: false };
  for (let i = 0; i < seconds * rate; i++) {
    const t = i / rate;
    input.bar = false;
    if (t >= nextBar) {
      input.bar = true;
      nextBar += barS;
    }
    const was = lens.state.on;
    lens.step(1 / rate, input);
    input.entered = false;
    trace.push({ t, bar: input.bar, was, on: lens.state.on, shape: lens.state.shapeName, amt: lens.state.amt });
  }
  return { trace, barS };
}

ok('a lens starts and stops only on a bar\'s start', () => {
  const { trace } = runBars({ seconds: 300 });
  let changes = 0;
  for (const t of trace) {
    if (t.on !== t.was) {
      changes++;
      assert.ok(t.bar, `a change at ${t.t.toFixed(2)} s, not on a bar`);
    }
  }
  assert.ok(changes > 10, `${changes} changes`);
});

ok('a full-frame lens lasts one bar, whatever the section', () => {
  let fulls = 0;
  for (const section of ['drop', 'build', 'intro', 'break']) {
    for (let seed = 1; seed <= 12; seed++) {
      const { trace, barS } = runBars({ seed, seconds: 400, section });
      let start = null;
      for (const t of trace) {
        if (t.on && !t.was) start = t.t;
        if (!t.on && t.was && start !== null) {
          if (t.shape === 'full') {
            fulls++;
            assert.ok(t.t - start <= barS * 1.1, `${section}/${seed}: full ran ${(t.t - start) / barS} bars`);
          }
          start = null;
        }
      }
    }
  }
  assert.ok(fulls > 5, `${fulls} full-frame lenses seen`);
  // and the others still run longer
  const { trace, barS } = runBars({ seconds: 300 });
  let longest = 0;
  let start = 0;
  for (const t of trace) {
    if (t.on && !t.was) start = t.t;
    if (!t.on && t.was) longest = Math.max(longest, t.t - start);
  }
  assert.ok(longest >= 2 * barS, 'the others run for several bars');
});

ok('the pure drop Ikeda can be forced, and a forced drift shape sits at its anchor', () => {
  const lens = createLens();
  lens.reset(1);
  lens.force('ikeda', 'full', true);
  lens.step(0.1, {});
  assert.equal(lens.state.pure, 1);
  lens.force('thermal', 'hexagon', false, { x: 0.3, y: 0.25 });
  for (let i = 0; i < 50; i++) lens.step(0.1, {});
  assert.equal(lens.state.pure, 0);
  assert.equal(lens.state.cx, 0.3);
  assert.equal(lens.state.cy, 0.25);
});

ok('a step of the director makes no closure and no string: none in its source, the pick\'s stream is made at a pick only', () => {
  const src = createLens().step.toString();
  // the step's own text: no arrow, no function, no template string (a pick's stream is made by the
  // maker hoisted out of the step), and a kept lens's steps make the same state as a repeat of them
  assert.ok(!/=>|function\s*\(|`/.test(src), 'the step makes a closure or a string');
  const a = createLens();
  const b = createLens();
  for (const l of [a, b]) {
    l.reset(3);
    l.force('thermal', 'ring');
  }
  const input = { section: 'drop', energy: 0.8, flat: 0.8, flux: 0.5, entered: false, bar: false, sphere: { x: 0.5, y: 0.5, r: 0.1 } };
  for (let i = 0; i < 20000; i++) { a.step(1 / 60, input); b.step(1 / 60, { ...input }); }
  assert.deepEqual({ ...a.state }, { ...b.state });
});

ok('the pure black-and-white Ikeda and the side strips never pass half opaque; the tinted Ikeda stays', () => {
  assert.ok(IKEDA_PURE_ALPHA <= 0.5 && STRIPS_ALPHA <= 0.5);
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/lens.js', import.meta.url), 'utf8');
  assert.ok(/sa\.assign\(IKEDA_PURE_ALPHA\)/.test(src), 'the pure Ikeda is not capped');
  assert.ok(/mask\.mul\(amount\.min\(1\)\)\.mul\(STRIPS_ALPHA\)/.test(src), 'the strips are not capped');
  assert.ok(!/sa\.assign\(0\.97\)|mul\(0\.97\)/.test(src), 'a 0.97 opacity is left');
  assert.ok(/sa\.assign\(0\.88\)/.test(src), 'the tinted Ikeda changed');
});

ok('the toon lens stays about half as long as the others, in every section', () => {
  for (const section of ['intro', 'build', 'drop', 'break']) {
    const mean = (style) => {
      let t = 0;
      for (let i = 0; i <= 20; i++) t += stayBars(style, section, i / 20);
      return t / 21;
    };
    const others = STYLES.filter((s) => s !== 'toon');
    for (const o of others) assert.equal(mean(o), mean('ikeda'), o);
    assert.ok(mean('toon') <= 0.6 * mean('ikeda'), `${section}: ${mean('toon')} vs ${mean('ikeda')}`);
    assert.ok(stayBars('toon', section, 0) >= 1);
  }
});

ok('beside the pure Ikeda the barcode accent gives way: the two b/w covers together stay at half or less', () => {
  const mix = createMix();
  const mk = (amt, pure) => levelsOf({
    u: { loud: 0.5, bass: 0.5 }, groove: { kick: 0.5, energy: 0.7 }, mix: mix.state,
    accents: { barcode: 1, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 }, signal: { vhs: 0, block: 0, sort: 0 },
    budget: { grit: true, bloom2: true }, lens: { style: 0, shape: 7, amt, pure, r: 0.1, cx: 0.5, cy: 0.5 },
  }).strengths;
  for (let a = 0; a <= 1.0001; a += 0.05) {
    const st = mk(a, 1);
    const cover = 1 - (1 - 0.5 * st.lens) * (1 - 0.5 * st.barcode);
    assert.ok(cover <= 0.5 + 1e-9, `amt ${a}: ${cover}`);
  }
  assert.equal(mk(0.7, 0).barcode, 1, 'a tinted or other lens leaves the accent alone');
  assert.equal(mk(0, 1).barcode, 1, 'no lens, the whole accent');
});

ok('the director over several seeds: toon is on for about half as many bars as the others', () => {
  const bars = Object.fromEntries(STYLES.map((s) => [s, 0]));
  const picks = Object.fromEntries(STYLES.map((s) => [s, 0]));
  for (let seed = 1; seed <= 400; seed++) {
    const lens = createLens();
    lens.reset(seed);
    let was = null;
    for (const section of ['build', 'drop', 'break', 'intro']) {
      lens.step(0.01, { section, entered: true, flat: 0.3, flux: 0.1, bpm: 120 });
      for (let b = 0; b < 40; b++) {
        lens.step(2, { section, bar: true, bpm: 120, energy: 0.5, flat: 0.3, flux: 0.1 });
        if (lens.state.on && lens.state.shapeName !== 'full') {
          bars[lens.state.name]++;
          if (was !== lens.state.name) picks[lens.state.name]++;
        }
        was = lens.state.on ? lens.state.name : null;
      }
    }
  }
  const per = (st) => bars[st] / Math.max(picks[st], 1);
  const others = STYLES.filter((x) => x !== 'toon' && picks[x] > 20);
  const mean = others.reduce((a, x) => a + per(x), 0) / others.length;
  assert.ok(picks.toon > 20, `toon runs ${picks.toon}`);
  assert.ok(per('toon') <= 0.65 * mean, `toon ${per('toon')} vs ${mean}`);
});


// the song's parts in the layers
const PINNED_PICKS = 'bc42ab8d279f60f2';
// The traces pin covers slot 1's run: 34 styles, 14 shapes, the re-weighted picks, CHANCE, the shorter BARS rests
// and the extras' no-repeat. Its run lengths are the base's for the same picks: the motion draws its own stream.
// (With those reverted on a scratch copy the base's digest b1cb93d121132e35 comes back.) The four look lenses join the
// picks with their own weights: with those weights 0 the picks are the 30-style base's (checked on a scratch copy).
const PINNED_TRACES = '50fc086c4963c9a4';
/** A director run on bars (a bar event every 2 s at 120 bpm) of `bars` bars; `V` the VJ's state, `events(bar)`
 * the VJ's events of each bar's step. */
function partsRun({ seed = 5, bars = 80, section = 'drop', V = null, events = () => [], noisy = true }) {
  const lens = createLens();
  lens.reset(seed);
  const trace = [];
  const dt = 1 / 30;
  for (let i = 0; i < bars * 60; i++) {
    const bar = i % 60 === 0;
    lens.step(dt, {
      section, bpm: 120, energy: 0.8, flat: noisy ? 0.8 : 0.1, flux: noisy ? 0.5 : 0.05, entered: i === 0, bar,
      vj: V, events: bar ? events(i / 60) : [],
    });
    trace.push({ name: lens.state.name, shape: lens.state.shapeName, r: lens.state.r, on: lens.state.on, amt: lens.state.amt });
  }
  return { lens, trace };
}

ok('empty_memory_picks_are_unchanged', () => {
  const picks = [];
  const traces = [];
  for (let seed = 1; seed <= 40; seed++) {
    for (const section of SECTIONS) {
      for (const [noisy, energy] of [[0.9, 0.9], [0.2, 0.3]]) picks.push(pickLens({ seed, index: 2, section, noisy, energy }));
    }
    const a = partsRun({ seed, bars: 24 }).trace;
    traces.push(a);
    // the director with a neutral V runs the same lenses, shapes and sizes as one with none
    assert.deepEqual(a, partsRun({ seed, bars: 24, V: createV() }).trace, `seed ${seed}`);
  }
  // pinned: the picks of 40 seeds x sections and the director's traces
  assert.equal(digestOf(picks), PINNED_PICKS, 'the old pick path changed');
  assert.equal(digestOf(traces), PINNED_TRACES, 'the old director changed');
  for (let seed = 1; seed <= 40; seed++) {
    for (const section of SECTIONS) {
      for (const [noisy, energy] of [[0.9, 0.9], [0.2, 0.3]]) {
        const args = { seed, index: 2, section, noisy, energy };
        const pick = pickLens(args);
        const ranked = rankLenses(args);
        if (!pick) assert.deepEqual(ranked, []);
        else {
          assert.equal(ranked[0], pick.style);
          assert.equal(new Set(ranked).size, STYLES.length);
          assert.deepEqual(lensOfStyle({ ...args, style: ranked[1] }).style, ranked[1]);
        }
      }
    }
  }
});

ok('fresh_takes_the_first_unseen', () => {
  const rest = vOf();
  const base = partsRun({ seed: 5, bars: 12, V: rest });
  const [, ranked] = rest.asked[0];
  assert.equal(ranked.length, STYLES.length);
  assert.equal(base.trace.find((t) => t.on).name, ranked[0], 'nothing shown: the first of the order');
  const V = vOf({ shown: [['lens', ranked[0]], ['lens', ranked[1]]] });
  const { trace } = partsRun({ seed: 5, bars: 12, V });
  assert.deepEqual(V.asked[0][1], ranked);
  assert.equal(trace.find((t) => t.on).name, ranked[2], 'the shown are walked past');
  assert.deepEqual(V.log[0], ['lens', ranked[2]]);
});

ok('swap_applies_until_the_next_pick', () => {
  const V = createV();
  const lens = createLens();
  lens.reset(7);
  const input = (extra = {}) => ({
    section: 'build', bpm: 120, energy: 0.6, flat: 0.5, flux: 0.2, bar: false, vj: V, ...extra,
  });
  lens.step(1 / 30, input({ entered: true }));
  lens.step(1 / 30, input({ events: [swap('lens', 'kaleidoscope')] }));
  assert.equal(lens.state.name, 'kaleidoscope');
  assert.ok(lens.state.on);
  const shape = lens.state.shapeName;
  for (let i = 0; i < 60; i++) lens.step(1 / 30, input());
  assert.equal(lens.state.name, 'kaleidoscope', 'it holds through its run');
  assert.equal(lens.state.shapeName, shape);
  // it runs out like any lens, and the next pick is the module's own
  let off = false;
  for (let bar = 0; bar < 40 && !off; bar++) {
    lens.step(1 / 30, input({ bar: true }));
    off = !lens.state.on;
  }
  assert.ok(off, 'the swapped lens ends like any other');
  // a forced lens ignores the swap
  const forced = createLens();
  forced.reset(7);
  forced.force('toon', 'circle');
  forced.step(1 / 30, input({ events: [swap('lens', 'mirror')] }));
  assert.equal(forced.state.name, 'toon');
});

ok('tension_tightens_the_lens', () => {
  const rOf = (V) => {
    const lens = createLens();
    lens.reset(3);
    lens.force('toon', 'circle');
    lens.step(1 / 30, { section: 'build', vj: V });
    return lens.state.r;
  };
  const rest = rOf(vOf({ part: 'build', tension: 0 }));
  const tense = rOf(vOf({ part: 'build', tension: 1 }));
  assert.ok(Math.abs(tense / rest - 0.7) < 1e-9, `${tense} against ${rest}`);
  assert.ok(Math.abs(rOf(vOf({ part: 'build', tension: 1, level: 0.5 })) / rest - 0.85) < 1e-9);
  assert.equal(rOf(vOf({ part: 'drop', tension: 1 })), rest);
  assert.equal(rOf(null), rest);
  // the sphere's ring tightens too
  const ringR = (tension) => {
    const lens = createLens();
    lens.reset(3);
    lens.force('ikeda', 'ring');
    lens.step(1 / 30, { section: 'build', sphere: { x: 0.5, y: 0.5, r: 0.2 }, vj: vOf({ part: 'build', tension }) });
    return lens.state.r;
  };
  assert.ok(Math.abs(ringR(1) / ringR(0) - 0.7) < 1e-9);
});

ok('no_vj_input_is_todays_behaviour', () => {
  const a = partsRun({ seed: 11, bars: 40 }).trace;
  const b = partsRun({ seed: 11, bars: 40, V: null, events: () => [swap('lens', 'toon')] }).trace;
  assert.deepEqual(a, b, 'a swap with no V does nothing');
  const G = createV();
  G.part = 'groove';
  G.tension = 1;
  const c = partsRun({ seed: 11, bars: 40, V: G }).trace;
  assert.deepEqual(a.map((t) => t.r), c.map((t) => t.r), 'tension is a build\'s alone');
});

// 0.43.0 task 3.2: more styles and shapes, up to three lenses at once, the lens's motion
import * as LENS from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';

const NEW_STYLES = ['trails', 'liquid', 'melt', 'rain', 'tear', 'voronoi', 'neon', 'infrared', 'tunnel', 'echo',
  'mosaic', 'ripple', 'emboss', 'duotone', 'swirl'];
const NEW_SHAPES = ['spiral', 'star', 'diagonal', 'concentric', 'letterbox'];

ok('thirty_four_styles_and_fourteen_shapes', () => {
  assert.equal(STYLES.length, 34);
  assert.equal(SHAPES.length, 14);
  for (const s of NEW_STYLES) assert.ok(STYLES.includes(s), s);
  for (const s of NEW_SHAPES) assert.ok(SHAPES.includes(s), s);
  // the old numbers stay: the shader's and the seeds' places
  assert.equal(STYLES.indexOf('shatter'), 14);
  assert.equal(SHAPES.indexOf('full'), 8);
  assert.equal(new Set(STYLES).size, 34);
  assert.equal(new Set(SHAPES).size, 14);
});

ok('the_new_shapes_have_the_bounds_their_names_say', () => {
  const p = { cx: 0.5, cy: 0.5, r: 0.2, rot: 0, ph: 0, asp: 1.6 };
  for (const shape of NEW_SHAPES) {
    const share = inside(shape, p);
    assert.ok(share > 0.01 && share < 0.7, `${shape} covers ${share}`);
  }
  // the star: a point on the axis reaches out further than the notch between two points
  const reach = (a) => {
    let lo = 0;
    for (let rr = 0; rr < 0.6; rr += 0.002) {
      if (shapeSdf('star', 0.5 + (rr * Math.cos(a)) / 1.6, 0.5 + rr * Math.sin(a), p) < 0) lo = rr;
    }
    return lo;
  };
  assert.ok(reach(0) > 1.4 * reach(Math.PI / 5), `${reach(0)} against ${reach(Math.PI / 5)}`);
  // the spiral and the concentric rings are open between their arms; the centre of the rings is a gap
  assert.ok(shapeSdf('concentric', 0.5, 0.5, p) > 0, 'a gap at the centre of the rings');
  assert.ok(shapeSdf('concentric', 0.5 + 0.09 / 1.6, 0.5, p) < 0, 'a ring');
  assert.ok(shapeSdf('concentric', 0.5 + 1.5 / 1.6, 0.5, p) > 0, 'nothing far out');
  // diagonal bars: stripes along the diagonal repeat, so a step along the stripe keeps the sign
  const a0 = shapeSdf('diagonal', 0.5 + 0.1 / 1.6, 0.5 + 0.1, p);
  const a1 = shapeSdf('diagonal', 0.5 + 0.12 / 1.6, 0.5 + 0.08, p);
  assert.equal(Math.sign(a0), Math.sign(a1));
  // the letterbox: the top and bottom edges inside, the middle out, whatever the centre
  assert.ok(shapeSdf('letterbox', 0.5, 0.02, { ...p, cy: 0.9 }) < 0);
  assert.ok(shapeSdf('letterbox', 0.5, 0.98, p) < 0);
  assert.ok(shapeSdf('letterbox', 0.5, 0.5, p) > 0);
  // the spiral: one arm, wound, open at the centre's far side of the arm
  const arm = inside('spiral', p);
  assert.ok(arm < 0.3, `${arm}`);
});

/** A director run of `minutes` minutes in sections of 8 bars (120 bpm, steps of 0.1 s): the counts of lenses
 * on at once by section, the share of time with a lens on, and the slot records seen. */
function sim({ seed = 7, sections, music, minutes = 30, want = 0, V = null, rung = 3 }) {
  const lens = createLens();
  lens.reset(seed);
  lens.want(want);
  const by = {};
  let k = 0;
  let sec = sections[0];
  let on = 0;
  let steps = 0;
  const [flat, energy, flux] = music;
  for (let i = 0; i < minutes * 600; i++) {
    const entered = i % 160 === 0;
    if (entered) sec = sections[k++ % sections.length];
    lens.step(0.1, {
      section: sec, bpm: 120, energy, flat, flux, entered, bar: i % 20 === 0, vj: V,
    });
    const slots = lens.slots ?? [];
    const c = (lens.state.on ? 1 : 0) + slots.filter((x) => x.on).length;
    const hist = (by[sec] ??= [0, 0, 0, 0]);
    hist[c]++;
    if (c > 0) on++;
    steps++;
    // the rung: levelsOf cuts the slots
    const lv = levelsOf({
      u: {}, groove: { energy, kick: 0 }, mix: { bg: 1, exposure: 1, lift: 0 }, accents: { barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 },
      signal: { vhs: 0, block: 0, sort: 0 }, budget: { grit: true, bloom2: true, lenses: rung }, lens: lens.state, lenses: lens.slots,
    });
    assert.ok(lv.lenses.length <= rung - 1, `rung ${rung} gives ${lv.lenses.length} extra`);
    for (const x of lv.lenses) assert.equal(x.pure, 0);
  }
  return { by, share: on / steps, lens };
}

ok('count_follows_the_music_under_the_rung', () => {
  const calm = sim({ sections: ['intro', 'break'], music: [0.1, 0.25, 0.05] });
  for (const sec of ['intro', 'break']) {
    const h = calm.by[sec];
    assert.equal(h[2] + h[3], 0, `a calm section never shows two: ${h}`);
  }
  const build = sim({ sections: ['build'], music: [0.5, 0.6, 0.3] }).by.build;
  assert.equal(build[3], 0, `a build never shows three: ${build}`);
  assert.ok(build[2] > 0, 'a build shows two at times');
  const dense = sim({ sections: ['drop', 'build'], music: [0.9, 0.9, 0.5] }).by;
  const t = dense.drop.reduce((a, b) => a + b, 0);
  assert.ok(dense.drop[3] / t > 0.1, `a dense drop shows three ${dense.drop}`);
  assert.ok(dense.drop[2] / t > 0.15, `and often two ${dense.drop}`);
  assert.equal(dense.build[3], 0);
  // the rung (budget.lenses) cuts the slots; asserted inside sim at every step
  for (const rung of [2, 1]) sim({ sections: ['drop'], music: [0.9, 0.9, 0.5], rung, minutes: 4 });
});

ok('lenses_come_more_often_than_before', () => {
  // the share of time a lens is on, for a dense, a middling and a calm track (the 0.42 director: 0.75, 0.60, 0.38)
  const dense = sim({ sections: ['drop', 'build', 'drop', 'drop', 'build'], music: [0.9, 0.9, 0.5] }).share;
  const mid = sim({ sections: ['build', 'drop', 'break', 'build'], music: [0.5, 0.6, 0.3] }).share;
  const calm = sim({ sections: ['intro', 'break', 'build', 'intro'], music: [0.1, 0.25, 0.05] }).share;
  assert.ok(dense > 0.88, `dense ${dense}`);
  assert.ok(mid > 0.72, `mid ${mid}`);
  assert.ok(calm > 0.45, `calm ${calm}`);
});

ok('slots_are_one_set_of_records_and_never_pure', () => {
  const { lens } = sim({ sections: ['drop'], music: [0.9, 0.9, 0.5], minutes: 6 });
  assert.ok(Array.isArray(lens.slots) && lens.slots.length === 2);
  assert.strictEqual(lens.slots[0], lens.slots[0]);
  for (const x of lens.slots) assert.equal(x.pure, 0);
  // two lenses never draw the same style at once
  const l = createLens();
  l.reset(3);
  for (let i = 0; i < 6000; i++) {
    l.step(0.1, { section: 'drop', bpm: 120, energy: 0.9, flat: 0.9, flux: 0.5, entered: i === 0, bar: i % 20 === 0 });
    const names = [l.state, ...l.slots].filter((x) => x.on).map((x) => x.name);
    assert.equal(new Set(names).size, names.length, names.join());
    for (const x of l.slots) if (x.on) assert.ok(!['ring', 'sphere', 'full'].includes(x.shapeName), x.shapeName);
  }
});

ok('the_black_and_white_ikeda_and_the_barcodes_stay_at_most_half_with_three_slots', () => {
  // only slot 1 can be pure: the slot records handed to the shader are never pure, and the barcode gives way to slot 1's
  const pureLens = { ...createLens().state, style: 0, pure: 1, amt: 1 };
  const extra = { ...pureLens, pure: 1 };
  const lv = levelsOf({
    u: {}, groove: { energy: 0.9, kick: 0 }, mix: { bg: 1, exposure: 1, lift: 0 },
    accents: { barcode: 1, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 }, signal: { vhs: 0, block: 0, sort: 0 },
    budget: { grit: true, bloom2: true, lenses: 3 }, lens: pureLens, lenses: [extra, extra],
  });
  assert.equal(lv.strengths.barcode, 0, 'the barcode yields to the pure Ikeda');
  assert.equal(lv.lenses.length, 2);
  for (const x of lv.lenses) assert.equal(x.pure, 0, 'a slot after the first is never pure');
  assert.ok(IKEDA_PURE_ALPHA <= 0.5 && STRIPS_ALPHA <= 0.5);
  // the lens picks keep pure to the Ikeda in a drop of a noisy track, and the extra picks never
  for (let seed = 1; seed < 80; seed++) {
    for (const slot of [1, 2]) {
      const p = LENS.pickExtraLens({ seed, slot, index: 2, section: 'drop', noisy: 0.9, energy: 0.9 });
      assert.equal(p.pure, false);
    }
  }
});

ok('slots_of_allocates_nothing_once_filled', () => {
  const mk = (n) => ({ ...createLens().state, amt: 0.8, style: n });
  const args = (a, b) => ({
    u: {}, groove: { energy: 0.5, kick: 0 }, mix: { bg: 1, exposure: 1, lift: 0 },
    accents: { barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 }, signal: { vhs: 0, block: 0, sort: 0 },
    budget: { grit: true, bloom2: true, lenses: 3 }, lens: createLens().state, lenses: [mk(a), mk(b)],
  });
  const a = levelsOf(args(3, 4)).lenses;
  const first = a[0];
  const b = levelsOf(args(5, 6)).lenses;
  assert.strictEqual(b[0], first, 'the same record, written in place');
  assert.strictEqual(b, a, 'the same list');
  assert.equal(b[0].style, 5);
});

ok('slots_go_dark_when_the_grit_step_is_off', () => {
  const mk = (n) => ({ ...createLens().state, amt: 0.8, style: n });
  const at = (grit) => levelsOf({
    u: {}, groove: { energy: 0.5, kick: 0 }, mix: { bg: 1, exposure: 1, lift: 0 },
    accents: { barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 }, signal: { vhs: 0, block: 0, sort: 0 },
    budget: { grit, bloom2: true, lenses: 3 }, lens: createLens().state, lenses: [mk(3), mk(4)],
  }).lenses.map((x) => x.amt);
  assert.ok(at(true).every((a) => a > 0.7));
  assert.deepEqual(at(false), [0, 0]);
});

ok('a_rung_given_up_applies_at_the_next_start_never_mid_effect', () => {
  const lens = createLens();
  lens.reset(7);
  const input = (i, rung) => ({
    section: 'drop', bpm: 120, energy: 0.95, flat: 0.9, flux: 0.5, entered: i === 0, bar: i % 20 === 0, rung,
  });
  const drawn = (rung) => levelsOf({
    u: {}, groove: { energy: 0.9, kick: 0 }, mix: { bg: 1, exposure: 1, lift: 0 }, accents: { barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 },
    signal: { vhs: 0, block: 0, sort: 0 }, budget: { grit: true, bloom2: true, lenses: rung }, lens: lens.state, lenses: lens.slots,
    lensRung: lens.drawRung(rung),
  }).lenses;
  let i = 0;
  // until an extra lens runs
  while (i < 3000 && !lens.slots.some((x) => x.on)) lens.step(0.1, input(i++, 3));
  assert.ok(lens.slots.some((x) => x.on), 'an extra lens is running');
  const slot = lens.slots.findIndex((x) => x.on);
  // the rung goes to 1: the running extra is still drawn, until it has finished and faded
  assert.ok(drawn(1).length > slot, 'the running extra is still drawn the frame the rung is given up');
  let was = true;
  let stillDrawn = 0;
  let restarts = 0;
  for (let k = 0; k < 4000; k++) {
    lens.step(0.1, input(i++, 1));
    const on = lens.slots.some((x) => x.on);
    if (on && !was) restarts++;
    was = on;
    if (drawn(1).length > 0) stillDrawn++;
    // nothing hidden: what is on or fading is drawn, and what is not drawn is dark
    for (let j = 0; j < lens.slots.length; j++) {
      const x = lens.slots[j];
      if (x.on || x.amt > 0) assert.ok(drawn(1).length > j, `slot ${j + 2} (on ${x.on}, amt ${x.amt}) is drawn while it runs`);
    }
  }
  assert.ok(stillDrawn > 0, 'it was drawn to its end');
  assert.equal(restarts, 0, 'no extra starts past the rung');
  assert.equal(drawn(1).length, 0, 'and once they are gone, the rung cuts as before');
  assert.equal(lens.drawRung(2), 2);
});

ok('the_vj_remembers_the_style_shown_and_no_style_shows_twice_while_fading', () => {
  for (const seed of [3, 4, 5]) {
    const l = createLens();
    l.reset(seed);
    const V = vOf({});
    for (let i = 0; i < 6000; i++) {
      const before = V.log.length;
      l.step(0.1, {
        section: 'drop', bpm: 120, energy: 0.9, flat: 0.9, flux: 0.5, entered: i === 0, bar: i % 20 === 0, vj: V,
      });
      if (V.log.length > before) assert.equal(V.log.at(-1)[1], l.state.name, `seed ${seed} step ${i}`);
      const names = [l.state, ...l.slots].filter((x) => x.on || x.amt > 0).map((x) => x.name);
      assert.equal(new Set(names).size, names.length, `seed ${seed} step ${i}: ${names.join()}`);
    }
  }
});

ok('lenses_word_keeps_that_many_on', () => {
  for (const [want, most] of [[1, 1], [2, 2], [3, 3]]) {
    const lens = createLens();
    lens.reset(9);
    lens.want(want);
    let seen = 0;
    let at = 0;
    for (let i = 0; i < 1500; i++) {
      lens.step(0.1, { section: 'intro', bpm: 120, energy: 0.2, flat: 0.1, flux: 0, entered: i === 0, bar: i % 20 === 0 });
      const c = (lens.state.on ? 1 : 0) + lens.slots.filter((x) => x.on).length;
      seen = Math.max(seen, c);
      if (i > 400 && c === want) at++;
    }
    assert.equal(seen, most, `lenses:${want}`);
    assert.ok(at > 1000, `lenses:${want} is on ${at} of 1100 steps`);
  }
});

/** Steps of the motion for `n` seconds at 30 steps a second; `f(i)` gives the input of step i. */
function moves(m, n, f) {
  const out = [];
  for (let i = 0; i < n * 30; i++) out.push({ ...LENS.stepMotion(m, 1 / 30, f(i)) });
  return out;
}

ok('pulse_follows_beats', () => {
  const m = LENS.seedMotion(LENS.createMotion(), (() => { let x = 0.37; return () => (x = (x * 7.7 + 0.13) % 1); })());
  // a beat's hit: the kick envelope jumps to 1 and decays; the size follows it
  const hit = (i) => ({ kick: i % 15 === 0 ? 1 : Math.exp(-(i % 15) * 0.5), energy: 0.5, k: 1 });
  const run = moves(m, 4, hit);
  const sizeOn = run.filter((_, i) => i % 15 === 0 && i > 0).map((x) => x.size);
  const sizeOff = run.filter((_, i) => i % 15 === 12).map((x) => x.size);
  assert.ok(Math.min(...sizeOn) > Math.max(...sizeOff) + 0.02, `${Math.min(...sizeOn)} against ${Math.max(...sizeOff)}`);
  assert.ok(Math.min(...sizeOn) >= 1 + 0.09, 'the amplitude is the seeded 10 to 30 percent');
  // no kick: no bounce
  const m2 = LENS.seedMotion(LENS.createMotion(), () => 0.5);
  assert.equal(LENS.stepMotion(m2, 1 / 30, { kick: 0, energy: 0.5, k: 1 }).size, 1);
});

ok('spin_rises_with_energy', () => {
  const phaseAfter = (energy, k = 1) => {
    const m = LENS.seedMotion(LENS.createMotion(), () => 0.5);
    for (let i = 0; i < 300; i++) LENS.stepMotion(m, 1 / 30, { kick: 0, energy, k });
    return { sp: m.sp, tp: m.tp };
  };
  const lo = phaseAfter(0.1);
  const hi = phaseAfter(0.95);
  assert.ok(hi.sp > 1.8 * lo.sp, `turn ${hi.sp} against ${lo.sp}`);
  assert.ok(hi.tp > 1.8 * lo.tp, `travel ${hi.tp} against ${lo.tp}`);
  // Still: the energy adds nothing; Calm: half of it
  const still = phaseAfter(0.95, 0);
  assert.ok(Math.abs(still.sp - 10) < 1e-6, `${still.sp}`);
  const calm = phaseAfter(0.95, 0.5);
  assert.ok(Math.abs((calm.sp - 10) - (hi.sp - 10) / 2) < 1e-6);
  // and the director's lens turns faster with the energy
  const rotAfter = (energy) => {
    const lens = createLens();
    lens.reset(4);
    lens.force('toon', 'circle');
    const r0 = lens.state.rot;
    for (let i = 0; i < 300; i++) lens.step(1 / 30, { section: 'drop', energy });
    return Math.abs(lens.state.rot - r0);
  };
  assert.ok(rotAfter(0.95) > 1.8 * rotAfter(0.1));
});

ok('accent_jumps', () => {
  const still = (k) => {
    const m = LENS.seedMotion(LENS.createMotion(), () => 0.6);
    LENS.stepMotion(m, 1 / 30, { kick: 0, energy: 0.5, accent: 0.9, k });
    return m;
  };
  const m = still(1);
  assert.ok(Math.hypot(m.jx, m.jy) > 0.05, `the hop ${m.jx} ${m.jy}`);
  assert.ok(Math.abs(m.jr) > 0.3 && m.js > 0.15);
  // it dies away in about a second
  for (let i = 0; i < 40; i++) LENS.stepMotion(m, 1 / 30, { kick: 0, energy: 0.5, k: 1 });
  assert.ok(Math.hypot(m.jx, m.jy) < 0.01);
  // the next accent goes another way (the golden angle), stronger accents further
  const a = LENS.seedMotion(LENS.createMotion(), () => 0.6);
  LENS.stepMotion(a, 1 / 30, { accent: 1, k: 1 });
  const first = Math.atan2(a.jy, a.jx);
  for (let i = 0; i < 90; i++) LENS.stepMotion(a, 1 / 30, { k: 1 });
  LENS.stepMotion(a, 1 / 30, { accent: 1, k: 1 });
  assert.ok(Math.abs(Math.atan2(a.jy, a.jx) - first) > 1);
  // Calm halves the hop, Still has none
  assert.ok(Math.abs(Math.hypot(still(0.5).jx, still(0.5).jy) * 2 - Math.hypot(still(1).jx, still(1).jy)) < 1e-9);
  assert.equal(still(0).jx, 0);
  assert.equal(still(0).js, 0);
  // through the director: a vj-accent event hops the centre, none does not; Still keeps it put
  const centre = (events, level) => {
    const lens = createLens();
    lens.reset(6);
    lens.force('toon', 'circle');
    const V = createV();
    V.level = level;
    lens.step(1 / 30, { section: 'drop', vj: V });
    const before = { x: lens.state.cx, y: lens.state.cy };
    lens.step(1 / 30, { section: 'drop', vj: V, events });
    return Math.hypot(lens.state.cx - before.x, lens.state.cy - before.y);
  };
  const base = centre([], 1);
  assert.ok(centre([{ type: 'vj-accent', amp: 1 }], 1) > base + 0.04);
  assert.ok(centre([{ type: 'vj-accent', amp: 1 }], 0) < base + 1e-6);
});

ok('motion_is_seeded_per_lens_and_song', () => {
  // the director's motion under the same kick: two songs' lenses move differently
  const moved = (seed) => {
    const lens = createLens();
    lens.reset(seed);
    const out = [];
    for (let i = 0; i < 90; i++) {
      lens.step(1 / 30, { section: 'drop', entered: i === 0, kick: i % 15 === 0 ? 1 : 0.3, energy: 0.6 });
      out.push(lens.state.r, lens.state.cx, lens.state.cy, lens.state.rot);
    }
    return out.map((v) => v.toFixed(5)).join();
  };
  assert.notEqual(moved(1), moved(2));
  assert.equal(moved(1), moved(1));
  const amps = [];
  for (let seed = 1; seed <= 20; seed++) {
    const lens = createLens();
    lens.reset(seed);
    for (let i = 0; i < 2000; i++) lens.step(0.1, { section: 'drop', bpm: 120, energy: 0.8, flat: 0.8, flux: 0.5, entered: i === 0, bar: i % 20 === 0 });
    amps.push(lens.slots.map((x) => x.sd).join());
  }
  assert.ok(new Set(amps).size > 10, 'songs differ');
  const a = LENS.seedMotion(LENS.createMotion(), (() => { let x = 0.1; return () => (x = (x * 13.1 + 0.07) % 1); })());
  const b = LENS.seedMotion(LENS.createMotion(), (() => { let x = 0.6; return () => (x = (x * 13.1 + 0.07) % 1); })());
  assert.notEqual(a.pulse, b.pulse);
  assert.notEqual(a.spin, b.spin);
  // the same draw gives the same motion
  const c = LENS.seedMotion(LENS.createMotion(), (() => { let x = 0.1; return () => (x = (x * 13.1 + 0.07) % 1); })());
  assert.deepEqual(a, c);
});

ok('the_shape_pulses_on_the_kick_through_the_director', () => {
  const rOf = (kick) => {
    const lens = createLens();
    lens.reset(2);
    lens.force('toon', 'circle');
    lens.step(1 / 30, { section: 'drop', kick });
    return lens.state.r;
  };
  assert.ok(rOf(1) > rOf(0) * 1.09);
  assert.equal(rOf(0), 0.22);
});

ok('the spiral varies per use: 1 to 6 arms, both directions, twist, width and spin, pure of the use\'s seed', () => {
  const arms = new Set();
  const dirs = new Set();
  const lo = { tw: 9, w: 9, spin: 9 };
  const hi = { tw: -9, w: -9, spin: -9 };
  for (let i = 0; i < 1000; i++) {
    const sd = (i + 0.5) / 1000;
    const a = spiralOf(sd);
    assert.deepEqual(a, spiralOf(sd), 'pure');
    arms.add(a.arms);
    dirs.add(a.dir);
    for (const k of ['tw', 'w', 'spin']) { lo[k] = Math.min(lo[k], a[k]); hi[k] = Math.max(hi[k], a[k]); }
  }
  assert.deepEqual([...arms].sort(), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...dirs].sort(), [-1, 1]);
  assert.ok(hi.tw - lo.tw > 0.7 && hi.w - lo.w > 0.18 && hi.spin - lo.spin > 1.4, JSON.stringify({ lo, hi }));
  assert.ok(lo.w > 0.1 && hi.w < 0.36, 'an arm never fills the turn nor vanishes');
  // the sdf takes the use's seed: two uses of the shape differ in the picture, one at a rest keeps its own
  const p = { cx: 0.5, cy: 0.5, r: 0.2, rot: 0, ph: 1, asp: 1.6 };
  const at = (sd, ph = 1) => {
    const bits = [];
    for (let i = 0; i < 400; i++) bits.push(shapeSdf('spiral', (i % 20 + 0.5) / 20, (Math.floor(i / 20) + 0.5) / 20, { ...p, sd, ph }) < 0 ? 1 : 0);
    return bits.join('');
  };
  assert.notEqual(at(0.05), at(0.45), 'another use is another spiral');
  assert.equal(at(0.3), at(0.3), 'a use is itself');
  assert.notEqual(at(0.3, 1), at(0.3, 4), 'and it spins');
  // the shader writes the same arithmetic
  const tsl = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/lens.js', import.meta.url), 'utf8');
  for (const c of ['7.31', '13.7', '29.1', '53.3', '0.14', '0.7']) assert.ok(tsl.includes(c), `the shader has ${c}`);
});

ok('the lens director seeds each use of a shape: picks over seeds give different spirals', () => {
  const looks = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const lens = createLens();
    lens.reset(seed);
    for (let i = 0; i < 20 * 15; i++) {
      lens.step(1 / 15, { section: 'drop', bpm: 128, energy: 0.8, flat: 0.8, flux: 0.5, entered: i === 0 });
      if (lens.state.on && lens.state.shapeName === 'spiral') looks.add(JSON.stringify(spiralOf(lens.state.sd)));
    }
  }
  assert.ok(looks.size >= 5, `${looks.size} spirals seen`);
});

// ---- the lens chain's cost: a style fixed at build writes one style's code, not the chain over every style

/** A stand-in for the shader nodes: every property is a node, every call a node, `If` runs its body; the counts
 * are what the graph is made of. */
function nodeCounter() {
  const count = { nodes: 0, ifs: 0 };
  const make = () => new Proxy(function node() {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : make()),
    apply: () => { count.nodes++; return make(); },
  });
  const S = new Proxy({}, {
    get(_, key) {
      if (key === 'If') {
        return (cond, body) => { count.ifs++; body(); return make(); };
      }
      if (key === 'Loop') return (end, body) => { body({ i: make() }); return make(); };
      return make();
    },
  });
  return { count, S, make };
}

const tslLensOf = (counter) => {
  const { S, make } = counter;
  return createTslLens({
    S, lib: make(), u: make(), L: make(), st: make(), sceneTex: make(), prevTex: make(), bloomTex: make(),
    res: make(), px: make(), tone: make(), encode: make(), lum: make(), bayer4: make(), at: make(), barSeed: make(),
  });
};

ok('the lens: a style fixed at build writes that style alone, a slot a plain number draws no loop', () => {
  const generic = nodeCounter();
  tslLensOf(generic).apply(generic.make(), generic.make(), generic.make(), generic.make());
  assert.ok(generic.count.ifs >= STYLES.length + SHAPES.length - 2, `the chain: ${generic.count.ifs} branches`);
  for (let style = 0; style < STYLES.length; style++) {
    const fixed = nodeCounter();
    tslLensOf(fixed).apply(fixed.make(), fixed.make(), fixed.make(), 0, style);
    assert.ok(fixed.count.ifs <= generic.count.ifs - STYLES.length + 6 + 12,
      `style ${STYLES[style]} fixed: ${fixed.count.ifs} branches against the chain's ${generic.count.ifs}`);
    assert.ok(fixed.count.nodes < generic.count.nodes * 0.7,
      `style ${STYLES[style]} fixed: ${fixed.count.nodes} nodes against the chain's ${generic.count.nodes}`);
  }
  for (const slot of [1, 2]) {
    const fixed = nodeCounter();
    tslLensOf(fixed).apply(fixed.make(), fixed.make(), fixed.make(), slot, 23);
    assert.ok(fixed.count.nodes > 0, `slot ${slot} writes its lens`);
  }
  console.log(`  chain ${generic.count.nodes} nodes, ${generic.count.ifs} branches`);
  // the unrolled form takes only the numbers of the styles
  assert.equal(STYLES.length < 64, true);
});

ok('the lens composites are keyed by the styles in force: equal sets one key, no two sets share one', () => {
  const seen = new Map();
  const MOST = 41; // styles 0 to 40: the key holds up to 63
  for (let a = -1; a < MOST; a++) {
    for (let b = -1; b < MOST; b++) {
      for (let c = -1; c < MOST; c++) {
        const key = lensPlanKey([a, b, c]);
        assert.ok(!seen.has(key), `${[a, b, c]} and ${seen.get(key)} share the key ${key}`);
        seen.set(key, [a, b, c]);
      }
    }
  }
  assert.equal(lensPlanKey([-1, -1, -1]), 0, 'no lens in force is key 0');
  assert.equal(lensPlanKey(new Int8Array([23, -1, -1])), lensPlanKey([23, -1, -1]));
});

ok('the lens plan is the lenses the draw draws: a slot counts only over the drawn strength threshold', () => {
  const lensState = { style: 23 };
  const of = (lens, extras) => planOfLevels({ strengths: { lens }, lens: lensState, lenses: extras }, new Int8Array(3));
  assert.deepEqual([...of(1, [{ style: 4, amt: 0.5 }, { style: 9, amt: 1 }])], [23, 4, 9]);
  assert.deepEqual([...of(0, null)], [-1, -1, -1], 'Calm, muted, paused, grit off, the lens switch: strength 0, nothing built');
  assert.deepEqual([...of(LENS_ON, [{ style: 4, amt: LENS_ON }])], [-1, -1, -1], 'the draw\'s own threshold');
  assert.deepEqual([...of(0, [{ style: 4, amt: 0.3 }])], [-1, 4, -1]);
});

/** The cache with fake pipelines: `compiled` finishes a compile by hand. */
function fakePlans({ max = 3, webgpu = true } = {}) {
  const amts = [0, 0, 0];
  const styles = [0, 0, 0];
  const pending = [];
  const disposed = [];
  const plans = createLensPlans({
    slots: 3, max,
    amt: (i) => amts[i], style: (i) => styles[i],
    on: () => webgpu,
    build: (s, hook) => ({ pipe: { s, hook }, dispose() { disposed.push(s.join()); } }),
    compile: (entry, done) => { pending.push(done); },
  });
  const set = (a, s) => { for (let i = 0; i < 3; i++) { amts[i] = a[i]; styles[i] = s[i]; } };
  return { plans, set, pending, disposed };
}

ok('the lens cache evicts the least recently used, never one compiling or drawn last frame', () => {
  const { plans, pending, disposed } = fakePlans();
  plans.prepare([1, -1, -1]); plans.prepare([2, -1, -1]); plans.prepare([3, -1, -1]);
  assert.equal(plans.size, 3);
  plans.prepare([4, -1, -1]);
  assert.equal(plans.size, 3, 'full of entries still compiling: nothing is evicted, the fourth is not built');
  assert.equal(plans.ready([4, -1, -1]), false);
  pending.forEach((done) => done());
  plans.prepare([1, -1, -1]); // 1 is the most recently used now
  plans.prepare([4, -1, -1]);
  assert.deepEqual(disposed, ['2,-1,-1'], 'the least recently used (2) goes, not 1');
  assert.equal(plans.ready([1, -1, -1]), true);
  assert.equal(plans.ready([3, -1, -1]), true);
});

ok('the lens cache keeps the plan that drew last frame', () => {
  const { plans, set, pending, disposed } = fakePlans({ max: 2 });
  set([1, 0, 0], [5, 0, 0]);
  plans.choose(null, true); // builds [5]
  pending.forEach((done) => done());
  assert.ok(plans.choose(null, true), 'drawn once ready');
  plans.prepare([6, -1, -1]);
  pending.forEach((done) => done());
  plans.prepare([7, -1, -1]); // [5] drew this frame: [6] goes
  assert.deepEqual(disposed, ['6,-1,-1']);
  assert.equal(plans.ready([5, -1, -1]), true);
});

ok('what draws: the lens composite once ready, the lean one the moment no lens is, the full one otherwise', () => {
  const { plans, set, pending } = fakePlans();
  set([1, 0, 0], [23, 0, 0]);
  assert.equal(plans.choose(null, true), null, 'not compiled: the full composite');
  pending.forEach((done) => done());
  assert.ok(plans.choose(null, true)?.pipe, 'compiled: its own composite');
  assert.equal(plans.choose(null, false), null, 'another effect in force: the full composite');
  set([0, 0, 0], [23, 0, 0]);
  assert.equal(plans.choose(null, true), 'lean', 'the last lens ended and nothing else: lean at once');
  assert.equal(plans.choose(null, true), 'lean', 'and it stays lean while nothing else is in force');
  assert.equal(plans.choose(null, false), null, 'another effect: the full composite');
  assert.equal(plans.choose(null, true), null, 'no lens before: the rest latch decides (an ended effect keeps its hysteresis)');
  set([1, 0, 0], [23, 0, 0]);
  assert.ok(plans.choose(null, true));
  set([0, 0, 0], [23, 0, 0]);
  assert.equal(plans.choose(null, true, true), null, 'the barcode accent alone (no lens) is not the lean composite\'s picture');
  assert.equal(plans.choose('lens', true), null, 'forced lens with no lens drawn is the full composite, not a lens one');
  set([1, 0, 0], [24, 0, 0]);
  assert.ok(plans.choose('lens', true)?.pipe, 'forced lens draws its entry even before it is compiled');
  assert.equal(plans.choose('full', true), null);
  assert.equal(plans.choose('lean', true), null);
});

ok('after a lens ends the lean composite draws for as long as nothing else is in force (30 frames)', () => {
  const { plans, set, pending } = fakePlans();
  set([1, 0, 0], [23, 0, 0]);
  plans.choose(null, true);
  pending.forEach((done) => done());
  assert.ok(plans.choose(null, true)?.pipe);
  set([0, 0, 0], [23, 0, 0]);
  for (let i = 0; i < 30; i++) assert.equal(plans.choose(null, true), 'lean', `frame ${i} after the lens`);
  assert.equal(plans.choose(null, true, true), null, 'the accent alone: not lean');
  assert.equal(plans.choose(null, true), null, 'and the hold is over once another thing broke it');
});

ok('a plan still compiling when the world changes is freed when its compile settles, once', () => {
  const { plans, set, pending, disposed } = fakePlans();
  set([1, 0, 0], [23, 0, 0]);
  plans.choose(null, true); // built, compiling
  plans.setHook(() => 0);
  assert.deepEqual(disposed, [], 'no dispose while the compile is in flight');
  assert.equal(plans.size, 0, 'it left the cache at once');
  pending.forEach((done) => done());
  pending.length = 0;
  assert.deepEqual(disposed, ['23,-1,-1'], 'exactly one dispose after it settles');
  // the same through warm and release
  set([1, 0, 0], [24, 0, 0]);
  plans.choose(null, true); pending.forEach((done) => done()); pending.length = 0;
  plans.warm(() => 1);
  plans.release();
  assert.deepEqual(disposed, ['23,-1,-1'], 'the set warmed ahead is still compiling: not disposed yet');
  pending.forEach((done) => done());
  pending.length = 0;
  assert.deepEqual(disposed, ['23,-1,-1', '24,-1,-1'], 'released ahead: freed on settle');
  plans.warm(() => 2); plans.setHook(() => 3);
  pending.forEach((done) => done());
  assert.equal(disposed.length, 4, 'a set warmed for another hook is freed when a different hook is set');
});

ok('the world\'s composites compile before the lens plan: warmWorld warms the plan only once its own compile is done', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/post.js', import.meta.url), 'utf8');
  const warm = src.slice(src.indexOf('warmWorld(hook)'), src.indexOf('releaseWorld()'));
  const at = warm.indexOf('lensPlans.warm(next)');
  assert.ok(at > warm.indexOf('made.done ='), 'after the made.done chain is built');
  assert.match(warm.slice(0, at).split('\n').pop(), /made\.done\.then\(\(\) => \{ if \(ahead === made\)/, 'inside the done callback, only while still ahead');
});

ok('lens composites are built on WebGPU only', () => {
  const { plans, set } = fakePlans({ webgpu: false });
  set([1, 0, 0], [23, 0, 0]);
  plans.prepare([23, -1, -1]);
  assert.equal(plans.choose(null, true), null);
  assert.equal(plans.choose('lens', true), null, 'forced lens reports the full composite on WebGL2');
  assert.equal(plans.size, 0, 'nothing built');
  set([0, 0, 0], [23, 0, 0]);
  assert.equal(plans.choose(null, true), 'lean', 'the lean composite still draws once the lens is off');
});

ok('lens composites carry the world hook: a hook change rebuilds them, a set warmed ahead is taken', () => {
  const { plans, set, pending, disposed } = fakePlans();
  set([1, 0, 0], [23, 0, 0]);
  plans.choose(null, true);
  pending.forEach((done) => done());
  assert.equal(plans.choose(null, true).pipe.hook, null);
  const hook = () => 0;
  plans.warm(hook); // the plan drawn now, for the hook a world change brings
  assert.equal(plans.ready([23, -1, -1]), true, 'the set in use is untouched');
  pending.forEach((done) => done());
  plans.setHook(hook);
  assert.deepEqual(disposed, ['23,-1,-1'], 'the old hook\'s set is freed');
  const taken = plans.choose(null, true);
  assert.equal(taken?.pipe.hook, hook, 'the warmed one draws at once (a lens in a world is a lens composite)');
  plans.setHook(() => 1);
  assert.equal(plans.size, 0, 'a hook that was not warmed starts empty');
  assert.equal(plans.choose(null, true), null, 'and the full composite draws until its plan is compiled');
});

// ---- the next lens is made ahead: the director's `next` plan, a bar before the pick

/**
 * A director run with a fake post: the plan `next` held before each step, the plan drawn after it (the lens states'
 * strengths over `LENS_ON`, as `planOfLevels` names them), and the steps a slot's pick starts (its `sd` is drawn at
 * each pick). Counts only after `warm` seconds (the music's smoothing settles). `sections`: `[seconds, section]` pairs
 * the music cycles through, the section's entry at each change.
 */
function aheadRun({
  seed, sections, seconds = 150, warm = 40, bpm = 128, rate = 30, want = 0, flat = 0.8, flux = 0.5, energy = 0.8, vj = null, moving = false,
}) {
  const rnd = mulberry(hashStr(`music:${seed}`));
  const beatS = 60 / bpm;
  const phase = rnd() * 6.28;
  const baseLoud = 0.25 + 0.3 * rnd();
  let smooth = 0.4;
  let mFlat = flat;
  let mFlux = flux;
  let mEnergy = energy;
  const lens = createLens();
  lens.reset(seed);
  lens.want(want);
  const dt = 1 / rate;
  const barS = 240 / bpm;
  const all = [lens.state, lens.slots[0], lens.slots[1]];
  const sd = [-1, -1, -1];
  const drawn = [-1, -1, -1];
  const held = [-1, -1, -1];
  const prepared = new Map(); // plan key -> the time it was first asked for
  const out = {
    picks: 0, same: 0, miss: 0, missEntry: 0, missOther: 0, entries: 0, stepsNext: 0, ahead: [], late: 0, lonely: 0, unpredicted: 0,
  };
  let at = 0;
  let nextBar = 0;
  let sec = 0;
  let secEnd = 0;
  let lastNextBar = -1;
  for (let i = 0; i < seconds * rate; i++) {
    const t = i * dt;
    const entered = i === 0 || t >= secEnd;
    if (entered) {
      const [len, name] = sections[sec++ % sections.length];
      secEnd = t + len;
      at = name;
    }
    const bar = t >= nextBar;
    if (bar) nextBar += barS;
    if (moving) {
      // loudness with slow and bar-scale swings and a pulse on each beat, the energy smoothed as director.js does; flatness and flux move
      const pulse = Math.exp(-8 * ((t % beatS) / beatS));
      const loud = baseLoud + 0.12 * Math.sin((6.2832 * t) / 23 + phase) + 0.08 * Math.sin((6.2832 * t) / 7.3)
        + 0.08 * pulse + 0.05 * (rnd() - 0.5);
      const to = Math.min(1, Math.max(0, loud * 1.6));
      smooth += (to - smooth) * (1 - Math.exp(-dt * (to > smooth ? 0.9 : 0.5)));
      mEnergy = smooth;
      mFlat = Math.min(1, Math.max(0, 0.35 + 0.1 * Math.sin((6.2832 * t) / 17 + phase) + 0.1 * (rnd() - 0.5)));
      mFlux = Math.min(1, Math.max(0, 0.12 + 0.15 * pulse + 0.06 * (rnd() - 0.5)));
    }
    for (let k = 0; k < 3; k++) held[k] = lens.next[k];
    lens.step(dt, {
      section: at, bpm, energy: mEnergy, flat: mFlat, flux: mFlux, entered, bar, vj,
    });
    // the layer's hook, as a fake post sees it
    if (lens.next[0] >= 0 || lens.next[1] >= 0 || lens.next[2] >= 0) {
      const key = lensPlanKey(lens.next);
      if (!prepared.has(key)) prepared.set(key, t);
    }
    let started = false;
    for (let k = 0; k < 3; k++) {
      drawn[k] = all[k].amt > LENS_ON ? all[k].style : -1;
      if (all[k].sd !== sd[k]) {
        if (sd[k] !== -1 && t >= warm) started = true;
        sd[k] = all[k].sd;
      }
    }
    if (t < warm) continue;
    if (entered) out.entries++;
    const anyHeld = held[0] >= 0 || held[1] >= 0 || held[2] >= 0;
    if (anyHeld) out.stepsNext++;
    if (started) {
      out.picks++;
      const eq = held[0] === drawn[0] && held[1] === drawn[1] && held[2] === drawn[2];
      if (eq) {
        out.same++;
        const when = prepared.get(lensPlanKey(drawn));
        if (when === undefined) out.unpredicted++;
        else out.ahead.push(t - when);
        if (when !== undefined && !(when < t)) out.late++;
      } else {
        out.miss++;
        if (entered) out.missEntry++;
        else out.missOther++;
      }
    } else if (anyHeld && bar && !entered) {
      // a plan held across a bar start that began no lens: the prediction named a pick that did not happen
      out.lonely++;
    }
    lastNextBar = nextBar;
  }
  return out;
}

const AHEAD_MUSICS = [
  { flat: 0.8, flux: 0.5, energy: 0.8 },
  { flat: 0.1, flux: 0, energy: 0.2 },
  { flat: 0.4, flux: 0.2, energy: 0.5 },
];

function aheadSweep(label, make) {
  const sum = {
    picks: 0, same: 0, miss: 0, missEntry: 0, missOther: 0, entries: 0, late: 0, lonely: 0, unpredicted: 0, shortest: Infinity, runs: 0,
  };
  for (let seed = 1; seed <= 210; seed++) {
    for (const opts of make(seed)) {
      const r = aheadRun({ seed, ...opts });
      sum.runs++;
      for (const key of ['picks', 'same', 'miss', 'missEntry', 'missOther', 'entries', 'late', 'lonely', 'unpredicted']) sum[key] += r[key];
      for (const a of r.ahead) sum.shortest = Math.min(sum.shortest, a);
    }
  }
  console.log(`# ${label}: ${sum.runs} runs, ${sum.picks} picks, ${sum.same} as predicted, ${sum.miss} missed `
    + `(${sum.missEntry} on a section's own entry bar of ${sum.entries} entries, ${sum.missOther} other), ${sum.lonely} held plans that began no lens`);
  return sum;
}

ok('the next lens is known a bar ahead: `next` before a pick equals the plan drawn on its first frame (200+ seeds, every section, one to three lenses)', () => {
  const sum = aheadSweep('fixed sections', (seed) => {
    const list = [];
    for (const section of SECTIONS) {
      for (const [m, music] of AHEAD_MUSICS.entries()) {
        list.push({ sections: [[1e9, section]], want: (seed + m) % 4, ...music });
      }
    }
    return list;
  });
  assert.ok(sum.picks > 5000, `${sum.picks} picks`);
  assert.equal(sum.miss, 0, `${sum.miss} of ${sum.picks} picks were not the plan held a step before`);
  assert.equal(sum.lonely, 0, 'a held plan is always followed by its pick at the next bar');
  assert.equal(sum.unpredicted, 0, 'every drawn plan was asked of the post before');
});

ok('a section changing on the pick\'s own bar may change the pick: only those are missed, and they are counted', () => {
  const cycle = (seed, [a, b, c, d], bpm = 128) => [{
    bpm,
    sections: [[a, SECTIONS[seed % 4]], [b, SECTIONS[(seed + 1) % 4]], [c, SECTIONS[(seed + 2) % 4]], [d, SECTIONS[(seed + 3) % 4]]],
    want: seed % 3 === 0 ? 2 : 0,
  }];
  const loose = aheadSweep('sections cycling', (seed) => cycle(seed, [9.1, 13.7, 7.3, 11.2]));
  // entries on a bar's start (120 bpm: a bar is two seconds, sixty steps): the pick of that very bar is made with the new section
  const onBar = aheadSweep('sections cycling on bar starts', (seed) => cycle(seed, [10, 16, 8, 14], 120));
  for (const sum of [loose, onBar]) {
    assert.ok(sum.picks > 400, `${sum.picks} picks`);
    assert.equal(sum.missOther, 0, 'every miss is a section change on the pick\'s own bar');
    assert.ok(sum.miss <= sum.entries, `${sum.miss} misses of ${sum.entries} section entries`);
  }
  assert.ok(onBar.miss > 0, 'the on-bar entries do change picks (the counted case exists)');
});

ok('the fake post is asked for the plan at least one bar before the lens shows', () => {
  let shortest = Infinity;
  let asked = 0;
  for (let seed = 1; seed <= 210; seed++) {
    const r = aheadRun({ seed, sections: [[1e9, SECTIONS[seed % 4]]], want: seed % 3 });
    for (const a of r.ahead) {
      shortest = Math.min(shortest, a);
      asked++;
    }
  }
  const barS = 240 / 128;
  assert.ok(asked > 800, `${asked} picks`);
  assert.ok(shortest >= barS - 0.05, `the shortest lead is ${shortest.toFixed(3)} s, a bar is ${barS} s`);
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/layers/post.js', import.meta.url), 'utf8');
  assert.match(src, /prepareAhead\(post, lens\.next, budget, off\); \/\/ 0\.44\.0 5\.2b hook/,
    'the layer hands lens.next to the chain through prepareAhead');
});

ok('with no lens coming `next` is all -1: forced, in Calm, muted, mid-run and after a reset', () => {
  const lens = createLens();
  lens.reset(3);
  assert.deepEqual([...lens.next], [-1, -1, -1]);
  lens.force('thermal', 'circle');
  for (let i = 0; i < 400; i++) {
    lens.step(1 / 30, { section: 'drop', bpm: 128, bar: i % 60 === 0 });
    assert.deepEqual([...lens.next], [-1, -1, -1], 'a forced lens has no next pick');
  }
  lens.force(null, null);
  for (const flag of ['calm', 'mute']) {
    const l = createLens();
    l.reset(8);
    for (let i = 0; i < 900; i++) {
      l.step(1 / 30, { section: 'drop', bpm: 128, energy: 0.8, flat: 0.8, flux: 0.5, entered: i === 0, bar: i % 60 === 0, [flag]: true });
      assert.deepEqual([...l.next], [-1, -1, -1], `${flag}: nothing is drawn`);
    }
  }
  // mid-run: a lens of 4 or more bars shows an all -1 plan on its middle bars
  let quiet = 0;
  let named = 0;
  const l = createLens();
  l.reset(11);
  for (let i = 0; i < 30 * 200; i++) {
    l.step(1 / 30, { section: 'build', bpm: 128, energy: 0.5, flat: 0.4, flux: 0.2, entered: i === 0, bar: i % 56 === 0 });
    if (l.state.on && l.next[0] < 0 && l.next[1] < 0 && l.next[2] < 0) quiet++;
    if (l.next[0] >= 0 || l.next[1] >= 0 || l.next[2] >= 0) named++;
  }
  assert.ok(named > 0 && quiet > 0, `${named} steps named a plan, ${quiet} steps mid-run`);
  l.reset(11);
  assert.deepEqual([...l.next], [-1, -1, -1], 'a reset clears it');
});

ok('the layer\'s hook sits next to the live one and `next` is a plain three-slot Int8Array (nothing allocates per step)', () => {
  const lens = createLens();
  assert.ok(lens.next instanceof Int8Array && lens.next.length === 3);
  const first = lens.next;
  for (let i = 0; i < 300; i++) lens.step(1 / 30, { section: 'drop', bpm: 128, bar: i % 60 === 0, entered: i === 0 });
  assert.equal(lens.next, first, 'the same array every step');
});

ok('the hook asks only while a lens can be drawn and only until the plan is ready: no ask at the grit step, with the lens off, or once compiled', () => {
  const calls = [];
  let ready = false;
  const post = { prepareLens: (p) => calls.push([...p]), lensReady: () => ready };
  const next = Int8Array.of(5, -1, 9);
  const none = new Set();
  prepareAhead(post, next, { grit: true }, none);
  assert.equal(calls.length, 1, 'a plan named and not compiled is asked for');
  assert.deepEqual(calls[0], [5, -1, 9]);
  prepareAhead(post, next, { grit: false }, none);
  assert.equal(calls.length, 1, 'the grit step draws no lens: no ask');
  prepareAhead(post, next, { grit: true }, new Set(['lens']));
  assert.equal(calls.length, 1, 'the lens switched off: no ask');
  prepareAhead(post, Int8Array.of(-1, -1, -1), { grit: true }, none);
  assert.equal(calls.length, 1, 'nothing named: no ask');
  prepareAhead(post, next, undefined, none);
  assert.equal(calls.length, 2, 'a frame with no budget asks');
  ready = true;
  for (let i = 0; i < 100; i++) prepareAhead(post, next, { grit: true }, none);
  assert.equal(calls.length, 2, 'once ready, no more asks');
});

ok('moving music: the share of picks the plan a bar ahead misses (no latching of the music the pick reads), printed and bounded', () => {
  const sum = aheadSweep('moving music', (seed) => [{
    sections: [[1e9, SECTIONS[seed % 4]]], moving: true, seconds: 200, want: seed % 3 === 0 ? 2 : 0,
  }]);
  const rate = sum.miss / sum.picks;
  console.log(`# moving music: ${(rate * 100).toFixed(1)} % of ${sum.picks} picks missed`);
  assert.ok(sum.picks > 1000, `${sum.picks} picks`);
  assert.ok(rate < 0.25, `${(rate * 100).toFixed(1)} % of picks missed`);
});

/** A fake live VJ for the lens: the first of the ranking, as a neutral one, with a swap to name. */
const fakeVj = () => ({ level: 1, part: 'groove', tension: 0, fresh: (cat, ranked) => ranked[0], seen: () => {} });

ok('a VJ swap that changes the lens makes the plan again: no stale plan for a pick that never comes', () => {
  let stale = 0;
  let swaps = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const lens = createLens();
    lens.reset(seed);
    const vj = fakeVj();
    let t = 0;
    let barAt = 0;
    let swapped = false;
    const all = [lens.state, lens.slots[0], lens.slots[1]];
    const sd = [-1, -1, -1];
    let held = null;
    for (let i = 0; i < 30 * 200; i++) {
      t = i / 30;
      const bar = t >= barAt;
      if (bar) barAt += 1.875;
      const events = [];
      if (!swapped && t > 40 && (lens.next[0] >= 0 || lens.next[1] >= 0 || lens.next[2] >= 0)) {
        events.push({ type: 'vj-swap', cat: 'lens', item: 'thermal' });
        swapped = true;
        swaps++;
      }
      lens.step(1 / 30, { section: 'drop', bpm: 128, energy: 0.8, flat: 0.8, flux: 0.5, entered: i === 0, bar, vj, events });
      if (swapped && held === null) held = Int8Array.from(lens.next);
      let started = false;
      for (let k = 0; k < 3; k++) {
        if (all[k].sd !== sd[k]) { if (sd[k] !== -1 && events.length === 0) started = true; sd[k] = all[k].sd; }
      }
      if (swapped && held && started && i > 0) {
        if (held[0] >= 0 || held[1] >= 0 || held[2] >= 0) {
          // the plan held after the swap names a pick: it must be the one that then starts, or the swap's own change
          const drawn = all.map((x) => (x.amt > LENS_ON ? x.style : -1));
          if (held.some((v, k) => v !== drawn[k])) stale++;
        }
        break;
      }
    }
  }
  assert.ok(swaps > 10, `${swaps} swaps made mid-plan`);
  assert.equal(stale, 0, `${stale} plans left named by a swap were not the pick that came`);
});

ok('a count asked for with a live VJ: every slot-1 pick has a style (the fallback pick is ranked from its own draw)', () => {
  let starts = 0;
  let bad = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const lens = createLens();
    lens.reset(seed);
    lens.want(2);
    const vj = fakeVj();
    let sd = -1;
    let barAt = 0;
    for (let i = 0; i < 30 * 150; i++) {
      const t = i / 30;
      const bar = t >= barAt;
      if (bar) barAt += 1.875;
      lens.step(1 / 30, { section: 'build', bpm: 128, energy: 0.3, flat: 0.1, flux: 0, entered: i === 0, bar, vj });
      if (lens.state.sd !== sd) {
        sd = lens.state.sd;
        starts++;
        if (!(lens.state.style >= 0 && STYLES[lens.state.style] === lens.state.name)) bad++;
      }
    }
  }
  assert.ok(starts > 200, `${starts} slot-1 picks`);
  assert.equal(bad, 0, `${bad} of ${starts} picks had no style`);
});

console.log(`voidgarden-lens: ${n} ok`);
