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
  IKEDA_PURE_ALPHA, SHAPES, STYLES, STRIPS_ALPHA, createLens, noisyOf, pickLens, shapeSdf, stayBars,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { createAccents } from '../../../bins/svolderd/web/themes/voidgarden/layers/post.js';
import {
  EFFECTS, GRIT, createMix, levelsOf,
} from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';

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

console.log(`voidgarden-lens: ${n} ok`);
