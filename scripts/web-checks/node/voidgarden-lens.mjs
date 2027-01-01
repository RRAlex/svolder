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
  BARS, DITHERS, DOTS, PRINT, barOf, barSdf, ditherOf, halftoneOf, inksOf, printLight,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/lens-print.js';
import { barNode, printLightNode } from '../../../bins/svolderd/web/themes/voidgarden/tsl/lens-print.js';
import {
  IKEDA_PURE_ALPHA, SHAPES, STYLES, STRIPS_ALPHA, createLens, prepareAhead, noisyOf, pickLens, pickExtraLens, shapeSdf, spiralOf, stayBars,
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
import { onNumbers } from './fixtures/stand-ins.mjs';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { lensOfStyle, rankLenses } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import { lensOver } from './fixtures/lens-walk.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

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
  for (const want of ['thermal', 'dither', 'type', 'kaleidoscope', 'mirror', 'split', 'crt', 'sort',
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

ok('the band is a bar of five forms, bounded, longer than it is thick, never the same bar for two seeds', () => {
  const forms = new Set();
  const shares = [];
  for (let sd = 0.013; sd < 1; sd += 0.031) {
    const p = { cx: 0.5, cy: 0.5, r: 0.2, rot: 0, ph: 0, asp: 1.6, sd };
    forms.add(BARS[barOf(sd).form]);
    const xs = [];
    const ys = [];
    for (let y = -1.5; y <= 2.5; y += 0.01) {
      for (let x = -1.5; x <= 2.5; x += 0.02) if (shapeSdf('band', x, y, p) < 0) { xs.push(x * 1.6); ys.push(y); }
    }
    const long = Math.max(...xs) - Math.min(...xs);
    const thick = Math.max(...ys) - Math.min(...ys);
    assert.ok(long > 0.9 && long < 1.9, `seed ${sd.toFixed(3)} ${BARS[barOf(sd).form]}: ${long} long`);
    assert.ok(long > 1.4 * thick, `seed ${sd.toFixed(3)} ${BARS[barOf(sd).form]}: ${long} by ${thick}`);
    const share = inside('band', p);
    assert.ok(share > 0.015 && share < 0.22, `seed ${sd.toFixed(3)} ${BARS[barOf(sd).form]} covers ${share}`);
    shares.push(share.toFixed(4));
  }
  assert.equal(forms.size, BARS.length);
  assert.ok(new Set(shares).size > shares.length * 0.8, 'the bars differ');
});

ok('the shader\'s bar and printed light are the layer\'s, evaluated on numbers', () => {
  const { S, val } = onNumbers();
  for (let sd = 0.013; sd < 1; sd += 0.037) {
    for (const ph of [0, 2.7]) {
      for (let x = -1.1; x < 1.2; x += 0.13) {
        for (const y of [-0.3, -0.06, 0, 0.04, 0.21]) {
          near(val(barNode(S, { x: S.float(x), y: S.float(y) }, S.float(0.2), S.float(sd), S.float(ph))), barSdf(x, y, 0.2, sd, ph), 1e-9,
            `seed ${sd} at ${x}, ${y}`);
        }
      }
    }
  }
  for (const at of [0, 0.05, 0.3, 1, 2]) {
    for (const [mean, dev] of [[0, 0], [0.05, 0.02], [0.4, 0.3]]) {
      near(val(printLightNode(S, S.float(at), S.float(mean), S.float(dev))), printLight(at, mean, dev), 1e-9, 'the light');
    }
  }
});

ok('a dark scene, a day and a fog fill the poster\'s inks: levelled to the lens each has four steps at least', () => {
  // the light (linear) over a lens: a night's ground, hills and haze, where the display's levels are all under a tenth; a day; a fog
  for (const [name, lights] of Object.entries({
    night: [0.0005, 0.002, 0.004, 0.01, 0.02, 0.04, 0.06], day: [0.01, 0.05, 0.1, 0.2, 0.4, 0.7, 1], fog: [0.1, 0.12, 0.15, 0.18, 0.2, 0.24, 0.28],
  })) {
    const roots = lights.map(Math.sqrt);
    const mean = roots.reduce((a, v) => a + v) / roots.length;
    const dev = roots.reduce((a, v) => a + Math.abs(v - mean), 0) / roots.length;
    const steps = roots.map((v) => Math.round(printLight(v, mean, dev) * PRINT.steps));
    assert.ok(new Set(steps).size >= 4, `${name}: steps ${steps}`);
    assert.ok(steps.every((v, i) => !i || v >= steps[i - 1]), `${name}: lighter is never a darker ink`);
  }
  // a bare field stays one ink: its grain is no picture
  assert.equal(Math.round(printLight(0.1, 0.1, 0.002) * PRINT.steps), Math.round(printLight(0.105, 0.1, 0.002) * PRINT.steps));
  assert.ok(printLight(0.05, 0.05, 0.002) * PRINT.steps < 1.2, 'and over a black field that ink is a dark one');
});

ok('the dotted lenses are rare: dither and halftone together under one lens in twelve, each with looks of its own', () => {
  let dotted = 0;
  let all = 0;
  for (const [noisy, energy] of [[0.1, 0.2], [0.3, 0.5], [0.5, 0.5], [0.7, 0.8], [0.9, 0.9]]) {
    for (const p of picks(noisy, energy, 150)) {
      all++;
      if (p.style === 'dither' || p.style === 'halftone') dotted++;
    }
  }
  assert.ok(dotted > 0 && dotted / all < 1 / 12, `${dotted} of ${all}`);
  const seeds = Array.from({ length: 200 }, (_, i) => (i + 0.5) / 200);
  assert.equal(new Set(seeds.map(ditherOf)).size, DITHERS.length);
  assert.equal(new Set(seeds.map((sd) => `${halftoneOf(sd).dot}${halftoneOf(sd).paper}`)).size, DOTS.length * 2);
  assert.equal(new Set(seeds.map((sd) => inksOf(sd).join())).size, 3);
});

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
  assert.ok(shapeSdf('blob', 0.5, 0.5, p) < 0 && shapeSdf('blob', 0.5 + 0.5 / 1.6, 0.5, p) > 0);
  // the strips are the side bands (layers/bands.js): at its start (the phase 0) a band has some area and leaves the middle out
  for (const sd of [0.1, 0.35, 0.6, 0.85]) {
    let sides = 0;
    for (let y = 0; y <= 1; y += 0.02) {
      for (let x = 0; x <= 1; x += 0.02) {
        if (shapeSdf('strips', x, y, { ...p, r: 0.07, sd }) < 0) sides++;
      }
    }
    assert.ok(sides > 5, `a band of seed ${sd} has some area (${sides})`);
    assert.ok(shapeSdf('strips', 0.5, 0.5, { ...p, r: 0.07, sd }) > 0, 'and leaves the middle');
  }
  for (const [x, y] of [[0, 0], [0.5, 0.5], [1, 1], [0.2, 0.9]]) assert.ok(shapeSdf('full', x, y, p) < 0);
  // the areas: a shape is a part of the picture, not all of it and not none
  for (const [shape, lo, hi] of [['ring', 0.02, 0.25], ['circle', 0.02, 0.3], ['triangle', 0.02, 0.3],
    ['hexagon', 0.02, 0.3], ['blob', 0.02, 0.3], ['sphere', 0.02, 0.3]]) {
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
    trace.push({ t, bar: input.bar, was, on: lens.state.on, shape: lens.state.shapeName, amt: lens.state.amt, sd: lens.state.sd });
  }
  return { trace, barS };
}

ok('a lens starts and stops only on a bar\'s start', () => {
  const { trace } = runBars({ seconds: 300 });
  let changes = 0;
  let sd = null;
  for (const t of trace) {
    // a lens that ends may be followed on the same bar by the next (a rest of no grid steps): a new pick counts as a change
    if (t.on !== t.was || (t.on && sd !== null && t.sd !== sd)) {
      changes++;
      assert.ok(t.bar, `a change at ${t.t.toFixed(2)} s, not on a bar`);
    }
    sd = t.on ? t.sd : null;
  }
  assert.ok(changes > 10, `${changes} changes`);
});

ok('a full-frame lens lasts one bar, whatever the section', () => {
  let fulls = 0;
  for (const section of ['drop', 'build', 'intro', 'break']) {
    for (let seed = 1; seed <= 12; seed++) {
      const { trace, barS } = runBars({ seed, seconds: 400, section });
      let start = null;
      let sd = null;
      let shape = null;
      for (const t of trace) {
        // a run ends when the lens goes off or the next pick follows on the same bar
        if (t.on !== t.was || (t.on && sd !== null && t.sd !== sd)) {
          if (start !== null && shape === 'full') {
            fulls++;
            assert.ok(t.t - start <= barS * 1.1, `${section}/${seed}: full ran ${(t.t - start) / barS} bars`);
          }
          start = t.on ? t.t : null;
        }
        sd = t.on ? t.sd : null;
        shape = t.on ? t.shape : null;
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
  const bands = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/bands.js', import.meta.url), 'utf8');
  assert.ok(/mask\.mul\(amount\.min\(1\)\)\.mul\(STRIPS_ALPHA\)/.test(bands), 'the strips are not capped');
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

ok('the director over several seeds: toon is on for fewer bars than the others (the 8-bar grid is its floor: 8 against 8 or 16)', () => {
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
  // the grid's floor is 8 bars and the others average about 9.6 (8, or 16 now and then): 0.65 of that is under the floor, so
  // the toon is held to the one step of 8 (never 16) and the bound is the grid's
  assert.ok(per('toon') < 8.5, `toon ${per('toon')}: never extended to 16`);
  assert.ok(per('toon') <= 0.9 * mean, `toon ${per('toon')} vs ${mean}`);
});


// the song's parts in the layers
const PINNED_PICKS = '7e1d56e2d791bf0f';
// The traces pin covers slot 1's run: 34 styles, 14 shapes, the re-weighted picks, CHANCE, the shorter BARS rests
// and the extras' no-repeat. Its run lengths are the base's for the same picks: the motion draws its own stream.
// (With those reverted on a scratch copy the base's digest b1cb93d121132e35 comes back.) The four look lenses join the
// picks with their own weights: with those weights 0 the picks are the 30-style base's (checked on a scratch copy).
// The pins moved with the cadence (vj/cadence.js): the glitch styles' weights, the flower's and the strips' weights, the
// 8-bar grid of the runs and rests and the one-accent lens count; they pin the new path from here.
// The text lenses move both pins: type takes only the full frame (its size draws), and a draw that lands
// on the text style shown last takes the other one. The forms' rotation moves the traces: a draw on the form shown last takes the
// next shape of a seeded order, and no two slots draw one form; an extra slot never draws the type (it has only the full frame).
const PINNED_TRACES = 'bc7b9df804bb12de';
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
    // the director with a neutral V runs the same lenses, shapes and sizes as one with none (a live VJ draws a glitch lens
    // only with a snare, so the strength `amt` is the one thing that may differ)
    const noAmt = (trace) => trace.map(({ amt, ...rest }) => rest);
    assert.deepEqual(noAmt(a), noAmt(partsRun({ seed, bars: 24, V: createV() }).trace), `seed ${seed}`);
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
  assert.notEqual(lens.state.name, 'kaleidoscope', 'a swap between two bar starts waits for the grid');
  lens.step(1 / 30, input({ bar: true }));
  assert.equal(lens.state.name, 'kaleidoscope', 'the section\'s first bar start is on the grid');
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

// more styles and shapes, up to three lenses at once, the lens's motion
import * as LENS from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';

const NEW_STYLES = ['trails', 'liquid', 'melt', 'ascii', 'tear', 'voronoi', 'neon', 'infrared', 'tunnel', 'echo',
  'mosaic', 'ripple', 'emboss', 'duotone', 'swirl'];
const NEW_SHAPES = ['spiral', 'star', 'diagonal', 'concentric', 'letterbox'];

ok('thirty_four_styles_and_nineteen_shapes', () => {
  assert.equal(STYLES.length, 34);
  assert.equal(SHAPES.length, 19);
  for (const s of NEW_STYLES) assert.ok(STYLES.includes(s), s);
  for (const s of NEW_SHAPES) assert.ok(SHAPES.includes(s), s);
  // the old numbers stay: the shader's and the seeds' places
  assert.equal(STYLES.indexOf('shatter'), 14);
  assert.equal(SHAPES.indexOf('full'), 8);
  assert.equal(new Set(STYLES).size, 34);
  assert.equal(new Set(SHAPES).size, 19);
  assert.deepEqual(SHAPES.slice(14), ['ink', 'leaf', 'shards', 'smoke', 'arms'], 'the new forms come last: every old number stays');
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
  assert.equal(dense.drop[3], 0, `a dense drop never shows three: one main and one accent ${dense.drop}`);
  assert.ok(dense.drop[2] / t > 0.1, `and often two ${dense.drop}`);
  assert.equal(dense.build[3], 0);
  // the rung (budget.lenses) cuts the slots; asserted inside sim at every step
  for (const rung of [2, 1]) sim({ sections: ['drop'], music: [0.9, 0.9, 0.5], rung, minutes: 4 });
});

ok('lenses_come_more_often_than_before', () => {
  // the share of time a lens is on, for a dense, a middling and a calm track (the 0.42 director: 0.75, 0.60, 0.38); the
  // sections here are 8 bars, one step of the grid, so a lens starts at each entry and runs the section
  const dense = sim({ sections: ['drop', 'build', 'drop', 'drop', 'build'], music: [0.9, 0.9, 0.5] }).share;
  const mid = sim({ sections: ['build', 'drop', 'break', 'build'], music: [0.5, 0.6, 0.3] }).share;
  assert.ok(dense > 0.88, `dense ${dense}`);
  assert.ok(mid > 0.72, `mid ${mid}`);
  // one seed moves 0.03 with any change of a pick's draws, so the cadence is guarded by the mean of 48 seeds (sd 0.007; 0.449 without
  // and 0.442 with the type's one-bar full frame and the forms)
  let total = 0;
  for (let seed = 1; seed <= 48; seed++) total += sim({ seed, sections: ['intro', 'break', 'build', 'intro'], music: [0.1, 0.25, 0.05] }).share;
  const mean = total / 48;
  console.log(`  calm share, mean of 48 seeds: ${mean.toFixed(4)}`);
  assert.ok(mean > 0.429 && mean < 0.469, `calm mean ${mean} (the wave's base: 0.449)`);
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
  lens.want(2); // an extra lens runs at once (the music's own count is one or two lenses, drawn once a section)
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
    lens.want(2);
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
  const lo = { tw: 9, w: 9, speed: 9, half: 9 };
  const hi = { tw: -9, w: -9, speed: -9, half: -9 };
  for (let i = 0; i < 1000; i++) {
    const sd = (i + 0.5) / 1000;
    const a = spiralOf(sd);
    assert.deepEqual(a, spiralOf(sd), 'pure');
    arms.add(a.arms);
    dirs.add(a.dir);
    for (const k of ['tw', 'w', 'speed', 'half']) { lo[k] = Math.min(lo[k], a[k]); hi[k] = Math.max(hi[k], a[k]); }
  }
  assert.deepEqual([...arms].sort(), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...dirs].sort(), [-1, 1]);
  assert.ok(hi.tw - lo.tw > 0.45 && hi.w - lo.w > 0.11 && hi.speed - lo.speed > 0.1 && hi.half - lo.half > 0.7, JSON.stringify({ lo, hi }));
  assert.ok(hi.tw <= 1.3 && hi.half <= 4.6, 'the arms wind no closer than 1.3 periods a pitch, and reverse soon');
  assert.ok(lo.w > 0.1 && hi.w < 0.25, 'an arm never fills the turn nor vanishes');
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
  for (const c of ['7.31', '13.7', '29.1', '53.3', '97.1', '71.9', '0.11', '0.13', '0.42', '3.8', '1.7', '1.15', '0.8', '0.04']) {
    assert.ok(tsl.includes(c), `the shader has ${c}`);
  }
});

// The spiral, measured on its own distances: the arm a circle of radius `rho` (screen heights) crosses, followed
// from frame to frame by the angle of its middle.
const SPIRAL_R = 0.2;
const spiralAt = (sd, ph) => {
  const p = { cx: 0.5, cy: 0.5, r: SPIRAL_R, rot: 0, ph, sd, asp: 1.6 };
  return (x, y) => shapeSdf('spiral', 0.5 + x / 1.6, 0.5 + y, p);
};
const onCircle = (f, rho) => (a) => f(rho * Math.cos(a), rho * Math.sin(a));
const wrapTo = (a, period) => a - period * Math.round(a / period);

/** The two edges (angles) of an arm on the circle `rho`. */
function armEdges(f, rho) {
  const g = onCircle(f, rho);
  const N = 72;
  const edge = (lo, hi) => {
    const inLo = g(lo) < 0;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if ((g(m) < 0) === inLo) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  let start = null;
  for (let i = 0; i < 3 * N; i++) {
    const a = (i / N) * 2 * Math.PI;
    const b = ((i + 1) / N) * 2 * Math.PI;
    if (start === null) {
      if (g(a) >= 0 && g(b) < 0) start = edge(a, b);
    } else if (g(a) < 0 && g(b) >= 0) return [start, edge(a, b)];
  }
  return null;
}

/** An arm's winding at the distance `rho`: how its middle's angle moves from just inside to just outside. */
function winding(f, rho, arms) {
  const mid = (d) => { const e = armEdges(f, d); return (e[0] + e[1]) / 2; };
  return wrapTo(mid(rho + 0.03 * SPIRAL_R) - mid(rho - 0.03 * SPIRAL_R), (2 * Math.PI) / arms);
}

ok('the spiral bends as it turns: its arms reverse, both ways at once in an S, at an even width, with no jump', () => {
  const R = SPIRAL_R;
  const still = [];
  const noS = [];
  const ratios = [];
  let jump = 0;
  let slope = [9, -9];
  for (let i = 0; i < 40; i++) {
    const rnd = mulberry(hashStr(`spiral-${i}`));
    const sd = rnd();
    const a0 = rnd();
    const sp = spiralOf(sd);
    const whole = (2 * sp.w * R * 0.9) / sp.tw;
    // the hub is solid
    assert.ok(spiralAt(sd, 3)(0.9 * 0.04 * sp.arms * R, 0) < 0, `solid at the centre, ${sp.arms} arms`);
    for (const bpm of [90, 128, 175]) {
      const secs = (8 * 4 * 60) / bpm;
      const signs = new Set();
      let sShape = false;
      let last = null;
      for (let n = 0; n <= secs * 30; n++) {
        const f = spiralAt(sd, (n / 30) * 0.7 + a0 * 6.28);
        const e = armEdges(f, 1.4 * R);
        const m = (e[0] + e[1]) / 2;
        if (last !== null) jump = Math.max(jump, Math.abs(wrapTo(m - last, (2 * Math.PI) / sp.arms)));
        last = m;
        if (n % 6 !== 0) continue;
        const w = winding(f, 1.4 * R, sp.arms);
        if (Math.abs(w) > 0.004) signs.add(Math.sign(w));
        if (!sShape && n % 18 === 0) {
          const along = new Set();
          for (let rho = 0.6; rho < 2.1; rho += 0.2) {
            const v = winding(f, rho * R, sp.arms);
            if (Math.abs(v) > 0.008) along.add(Math.sign(v));
          }
          sShape = along.size === 2;
        }
        if (n % 30 !== 0) continue;
        // across the arm at an edge: the distance grows by 1 a screen height, and the arm is as wide as ever
        for (const rho of [1.5 * R, 1.9 * R]) {
          const [a] = armEdges(f, rho);
          const x = rho * Math.cos(a);
          const y = rho * Math.sin(a);
          const h = 1e-5;
          const gx = (f(x + h, y) - f(x - h, y)) / (2 * h);
          const gy = (f(x, y + h) - f(x, y - h)) / (2 * h);
          const g = Math.hypot(gx, gy);
          slope = [Math.min(slope[0], g), Math.max(slope[1], g)];
          let d = 0.001;
          while (d < 1 && f(x - (gx / g) * d, y - (gy / g) * d) < 0) d += 0.001;
          ratios.push(d / whole);
        }
      }
      if (signs.size < 2) still.push(`${i}@${bpm}`);
      if (!sShape) noS.push(`${i}@${bpm}`);
    }
  }
  assert.deepEqual(still, [], 'every use reverses at a fixed distance');
  assert.deepEqual(noS, [], 'and winds both ways at once, at some moment');
  // the arm keeps its width: all but an elbow's end measure close to `2 w pitch / tw`, over every use and moment
  ratios.sort((x, y) => x - y);
  const q = (at) => ratios[Math.floor(at * (ratios.length - 1))];
  assert.ok(q(0.01) > 0.65 && q(0.9) < 1.4, `widths ${q(0.01)} to ${q(0.9)} of the arm's own, over ${ratios.length}`);
  assert.ok(slope[0] > 0.8 && slope[1] < 1.2, `the distance's slope at an edge ${slope}`);
  assert.ok(jump < 0.09, `no jump in a 30th of a second: ${jump}`);
});

ok('the spiral takes no steady turn of the lens\'s own, which would hide its reversals', () => {
  const rots = (shape) => {
    const lens = createLens();
    lens.reset(5);
    lens.force('thermal', shape);
    const seen = [];
    for (let i = 0; i < 120; i++) {
      lens.step(1 / 30, { section: 'drop', bpm: 128, energy: 0.9, flat: 0.5, flux: 0.5, entered: i === 0 });
      seen.push(lens.state.rot);
    }
    assert.equal(lens.state.shapeName, shape);
    return Math.max(...seen) - Math.min(...seen);
  };
  assert.ok(rots('spiral') < 1e-9, `the spiral's angle moved ${rots('spiral')}`);
  assert.ok(rots('hexagon') > 0.5, 'the other shapes turn');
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
      if (key === 'Loop') return (end, body) => { body(make()); return make(); }; // (its index under any name)
      return make();
    },
  });
  return { count, S, make };
}

const tslLensOf = (counter) => {
  const { S, make } = counter;
  return createTslLens({
    S, lib: make(), u: make(), L: make(), st: make(), sceneTex: make(), prevTex: make(),
    res: make(), px: make(), encode: make(), lum: make(), bayer4: make(), at: make(), barSeed: make(),
  });
};

ok('the lens: a style fixed at build writes that style alone, a slot a plain number draws no loop', () => {
  const generic = nodeCounter();
  tslLensOf(generic).apply(generic.make(), generic.make(), generic.make(), generic.make(), generic.make());
  assert.ok(generic.count.ifs >= STYLES.length + SHAPES.length - 2, `the chain: ${generic.count.ifs} branches`);
  for (let style = 0; style < STYLES.length; style++) {
    const fixed = nodeCounter();
    tslLensOf(fixed).apply(fixed.make(), fixed.make(), fixed.make(), fixed.make(), 0, style);
    assert.ok(fixed.count.ifs <= generic.count.ifs - STYLES.length + 6 + 12,
      `style ${STYLES[style]} fixed: ${fixed.count.ifs} branches against the chain's ${generic.count.ifs}`);
    assert.ok(fixed.count.nodes < generic.count.nodes * 0.7,
      `style ${STYLES[style]} fixed: ${fixed.count.nodes} nodes against the chain's ${generic.count.nodes}`);
  }
  for (const slot of [1, 2]) {
    const fixed = nodeCounter();
    tslLensOf(fixed).apply(fixed.make(), fixed.make(), fixed.make(), fixed.make(), slot, 23);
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

/** The cache with fake pipelines, drawing into `PLAIN` at first: a call of each `pending` ends a compile; `built` the
 * plans in the order they were made, each with the target it was compiled for. */
const PLAIN = { name: 'plain' };
const WORLD = { name: 'world' };
function fakePlans({ max = 3, webgpu = true } = {}) {
  const amts = [0, 0, 0];
  const styles = [0, 0, 0];
  const pending = [];
  const disposed = [];
  const built = [];
  const plans = createLensPlans({
    slots: 3, max,
    amt: (i) => amts[i], style: (i) => styles[i],
    on: () => webgpu,
    target: PLAIN,
    build: (s) => ({ pipe: { s }, dispose() { disposed.push(s.join()); } }),
    compile: (entry, done) => { built.push(`${entry.pipe.s.join()} ${entry.target.name}`); pending.push(done); },
  });
  const set = (a, s) => { for (let i = 0; i < 3; i++) { amts[i] = a[i]; styles[i] = s[i]; } };
  return { plans, set, pending, disposed, built };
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

ok('the lens plans of both targets are freed with the chain, one still compiling when its compile settles', () => {
  const { plans, set, pending, disposed } = fakePlans();
  set([1, 0, 0], [23, 0, 0]);
  plans.choose(null, true);
  pending.splice(0).forEach((done) => done());
  plans.warm(WORLD); // built for the other target, compiling
  plans.dispose();
  assert.deepEqual(disposed, ['23,-1,-1'], 'the one that was made, not the one whose compile is in flight');
  assert.equal(plans.size, 0, 'both left the cache at once');
  pending.splice(0).forEach((done) => done());
  assert.deepEqual(disposed, ['23,-1,-1', '23,-1,-1'], 'exactly one dispose after it settles');
});

ok('the world\'s composites compile before the lens plan: warmWorld warms the plan only once its own compile is done', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/post.js', import.meta.url), 'utf8');
  const warm = src.slice(src.indexOf('warmWorld(hook) {'), src.indexOf('releaseWorld() {'));
  const at = warm.indexOf('lensPlans.warm(next ? worldTarget : aaTarget)');
  assert.ok(at > warm.indexOf('const done = Promise.all('), 'after what is compiled for the hook is asked for');
  const before = warm.slice(0, at).split('\n').pop();
  assert.match(before, /^ +done\.then\(\(\) => \{ if \(ahead === made\) $/, 'when that is done, while still ahead');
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

ok('a lens composite is made once for a target, whatever worlds come and go, the next one\'s plan too', () => {
  const { plans, set, pending, disposed, built } = fakePlans();
  const end = () => pending.splice(0).forEach((done) => done());
  set([1, 0, 0], [23, 0, 0]);
  plans.choose(null, true);
  end();
  const plain = plans.choose(null, true);
  assert.equal(plain.target, PLAIN);
  plans.warm(WORLD); // the plan drawn now, for the target a world change brings
  assert.equal(plans.ready([23, -1, -1]), true, 'the ones in use are untouched');
  end();
  plans.setTarget(WORLD);
  const taken = plans.choose(null, true);
  assert.equal(taken?.target, WORLD, 'the one made ahead draws at once (a lens in a world is a lens composite)');
  plans.prepare([24, -1, -1]); // a plan asked for in this world
  end();
  for (const target of [PLAIN, WORLD, PLAIN]) {
    plans.warm(target);
    plans.setTarget(target);
    assert.equal(plans.choose(null, true), target === PLAIN ? plain : taken, 'back in one it knows: its own');
  }
  assert.equal(plans.ready([24, -1, -1]), false, 'a plan made for the other target only is not ready for this one');
  assert.deepEqual(built, ['23,-1,-1 plain', '23,-1,-1 world', '24,-1,-1 world'], 'each once');
  assert.deepEqual(disposed, []);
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
  assert.match(src, /prepareAhead\(post, lens\.next, budget, off\);/,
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
    let bars = 0;
    let swapped = false;
    const all = [lens.state, lens.slots[0], lens.slots[1]];
    const sd = [-1, -1, -1];
    let held = null;
    for (let i = 0; i < 30 * 200; i++) {
      t = i / 30;
      const bar = t >= barAt;
      if (bar) {
        barAt += 1.875;
        bars++;
      }
      const events = [];
      // the swap enters on a grid bar (every 8th bar from the section's entry), where it is applied at once
      if (!swapped && bar && (bars - 1) % 8 === 0 && t > 40 && (lens.next[0] >= 0 || lens.next[1] >= 0 || lens.next[2] >= 0)) {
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

// ---- the lens forms (one outline, a morph on the beats) and the kaleidoscope's axes

// NEW-FORMS-CASES-BEGIN
import {
  FORM_FLOATS, FORM_SHAPES, createForm, formFill, formOutline, outlineR, startForm, stepForm,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/lens-forms.js';
import { outlineNode } from '../../../bins/svolderd/web/themes/voidgarden/tsl/lens-forms.js';
import {
  detailOf, drawShape, FLAT_WORLDS, pickExtraLens as pickExtra, plainShapeWeights, STYLES as ALL_STYLES, SHAPES as ALL_SHAPES,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';

const FORMS_ALL = ['star', 'blob', 'ink', 'leaf', 'shards', 'smoke', 'arms'];
const NEW_FORMS = ['ink', 'leaf', 'shards', 'smoke', 'arms'];

/** Slot 1's director for `seconds`, a bar event each 2 s and a beat event each 0.5 s (a kick on each), `at(i)` more input. */
function runForms(seed, seconds, { force = null, beats = true, section = 'drop', each = null } = {}) {
  const lens = createLens();
  lens.reset(seed);
  if (force) lens.force('thermal', force);
  const dt = 1 / 30;
  let beat = 0;
  for (let i = 0; i < seconds * 30; i++) {
    const events = [];
    const bar = beats && i % 60 === 0;
    if (beats && i % 15 === 0) {
      events.push({ type: 'beat', beat: beat++, bpm: 120 });
      events.push({ type: 'kick', amp: 1 });
    }
    lens.step(dt, {
      section, bpm: 120, energy: 0.7, flat: 0.5, flux: 0.3, entered: i === 0, bar, kick: 0.4, bass: 0.5, events,
    });
    if (each) each(lens, i);
  }
  return lens;
}

ok('forms: over 600 seeded picks every new form and the flower appear, never the same form twice in a row, the flower in its share', () => {
  const secs = ['intro', 'build', 'drop', 'break'];
  const count = {};
  let n = 0;
  let last = null;
  for (let i = 0; i < 600; i++) {
    const args = {
      seed: i, index: i, section: secs[i % 4], noisy: ((i * 37) % 100) / 100, energy: ((i * 53) % 100) / 100,
      bar: last === null ? [] : [SHAPES.indexOf(last)],
    };
    const p = i % 3 === 2 ? pickExtraLens({ ...args, avoid: [], slot: 1 }) : pickLens(args);
    if (!p) continue;
    n++;
    count[p.shape] = (count[p.shape] ?? 0) + 1;
    if (FORMS_ALL.includes(p.shape)) {
      assert.notEqual(p.shape, last, `pick ${i}: ${p.shape} twice in a row`);
      last = p.shape;
    }
  }
  for (const f of FORMS_ALL) assert.ok((count[f] ?? 0) > 0, `${f} never picked: ${JSON.stringify(count)}`);
  const share = (count.star ?? 0) / n;
  assert.ok(share >= 0.03 && share <= 0.06, `the flower is ${share.toFixed(3)} of ${n} picks (1.1's band 0.03 to 0.06)`);
  console.log(`  flower ${share.toFixed(3)} of ${n} picks; ${NEW_FORMS.map((f) => `${f} ${((count[f] ?? 0) / n).toFixed(3)}`).join(', ')}`);
});

ok('forms: over 80 seeds x 12 minutes no slot draws again a form it drew last (both ends of a morph), no two slots draw one form, and a hidden record counts for nothing', () => {
  const sections = ['drop', 'build', 'drop', 'break'];
  const seen = new Set();
  let appearances = 0;
  let repeats = 0;
  let together = 0;
  let frames = 0;
  let hiddenMoves = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const lens = createLens();
    lens.reset(seed);
    const last = [[], [], []]; // the forms a slot drew last: the one shown and, in a morph, the one it was leaving
    const pick = [null, null, null];
    const hid = [null, null, null];
    let sec = 0;
    for (let i = 0; i < 12 * 600; i++) {
      const entered = i % 160 === 0;
      if (entered) sec++;
      const events = [];
      if (i % 5 === 0) events.push({ type: 'beat', beat: i / 5, bpm: 120 }, { type: 'kick', amp: 1 });
      lens.step(0.1, {
        section: sections[sec % 4], bpm: 120, energy: 0.7, flat: 0.5, flux: 0.3, entered, bar: i % 20 === 0, kick: 0.3, bass: 0.4, events,
      });
      const drawn = [];
      [lens.state, ...lens.slots].forEach((st, k) => {
        const f = st.form;
        const now = f.on && (st.on || st.amt > 0) ? (f.morphing ? f.shapeB : f.shapeA) : null;
        if (now !== null) {
          if (st.sd !== pick[k]) {
            appearances++;
            if (last[k].includes(now)) repeats++;
            pick[k] = st.sd;
          }
          last[k] = f.morphing ? [now, f.shapeA] : [now];
          seen.add(now);
          drawn.push(now);
          hid[k] = null;
        } else if (f.on) {
          // hidden: its record must not move
          const key = `${f.shapeA}${f.shapeB}${f.m}${f.beats}${f.nextAt}`;
          if (hid[k] !== null && hid[k] !== key) hiddenMoves++;
          hid[k] = key;
        }
      });
      frames++;
      if (new Set(drawn).size < drawn.length) together++;
    }
  }
  for (const f of FORM_SHAPES) assert.ok(seen.has(f), `${f} never shown`);
  assert.ok(appearances > 1000, `${appearances} form picks`);
  assert.equal(repeats, 0, `${repeats} of ${appearances} form picks repeat the form their slot drew last`);
  assert.equal(together, 0, `${together} of ${frames} frames show one form on two slots`);
  assert.equal(hiddenMoves, 0, 'a record that is not drawn does not move');
  console.log(`  ${repeats} of ${appearances} form picks repeat the slot's last drawn form (80 seeds x 12 min); ${together} of ${frames} frames show a form twice`);
});

ok('forms: an extra slot never draws the type (it has only the whole frame), and the shape it draws has a weight in its style\'s row', () => {
  let n = 0;
  for (const section of ['intro', 'build', 'drop', 'break']) {
    for (const lastText of [null, 'ascii', 'type']) {
      for (let seed = 0; seed < 60; seed++) {
        for (const [noisy, energy] of [[0.1, 0.2], [0.9, 0.9], [0.5, 0.5]]) {
          const p = pickExtra({
            seed, slot: 1 + (seed % 2), index: seed, section, noisy, energy, lastText, avoid: [],
          });
          n++;
          assert.notEqual(p.style, 'type', `${section} ${lastText} ${seed}: an extra drew the type`);
          const w = plainShapeWeights(p.style)[ALL_SHAPES.indexOf(p.shape)];
          assert.ok(w > 0, `${p.style} draws ${p.shape}, which its row gives no weight`);
        }
      }
    }
  }
  assert.ok(n > 2000);
});

ok('forms: a draw that lands on a barred shape goes to the next of a seeded order, every other draw is the plain one', () => {
  const w = [1, 1, 1, 1];
  const hits = [0, 0, 0, 0];
  for (let i = 0; i < 4000; i++) {
    let calls = 0;
    const base = mulberry(i);
    const rnd = () => { calls++; return base(); };
    const k = drawShape(w, rnd, [0]);
    assert.notEqual(k, 0);
    hits[k]++;
    const plain = mulberry(i);
    const p = drawShape(w, plain, []);
    if (p !== 0) {
      assert.equal(k, p, 'a draw off the barred shape is kept');
      assert.equal(calls, 1, 'no draw spent');
    } else assert.equal(calls, 2);
  }
  // every weight kept: the barred share is spread, none lost, each of the three about a third
  for (const k of [1, 2, 3]) assert.ok(hits[k] > 1100 && hits[k] < 1560, `shape ${k} ${hits[k]}`);
  assert.equal(drawShape([0, 0, 5, 0], mulberry(1), [2]), 2, 'nothing else allowed: the draw stands');
});

ok('forms: a morph moves the outline continuously over one to two bars of beats, ends on the new form, and does not advance without beats', () => {
  const lens = createLens();
  lens.reset(3);
  lens.force('thermal', 'star');
  const f = lens.state.form;
  const A = 0.7;
  const dt = 1 / 30;
  let beat = 0;
  let prev = null;
  let started = -1;
  let ended = -1;
  let beatsIn = 0;
  let maxStep = 0;
  let startShape = f.shapeA;
  for (let i = 0; i < 30 * 90 && ended < 0; i++) {
    const events = [];
    if (i % 15 === 0) events.push({ type: 'beat', beat: beat++, bpm: 120 });
    lens.step(dt, { section: 'drop', bpm: 120, energy: 0.7, events, kick: 0, bass: 0.3 });
    if (f.morphing && started < 0) started = i;
    if (started >= 0 && events.length) beatsIn++;
    const now = formOutline(f, A);
    if (prev !== null && started >= 0) maxStep = Math.max(maxStep, Math.abs(now - prev));
    prev = now;
    if (started >= 0 && !f.morphing) ended = i;
  }
  assert.ok(started > 0 && ended > started, 'a morph begins and ends');
  assert.notEqual(f.shapeA, startShape, 'it ends on another form');
  assert.ok(beatsIn >= 4 && beatsIn <= 9, `${beatsIn} beats in the morph (a bar is 4)`);
  assert.ok(maxStep < 0.04, `the outline moved ${maxStep.toFixed(4)} in one step`);
  // no beat: a morph in flight holds, and none begins
  const held = createLens();
  held.reset(3);
  held.force('thermal', 'star');
  const g = held.state.form;
  let b2 = 0;
  for (let i = 0; i < 30 * 40 && !g.morphing; i++) {
    held.step(dt, { section: 'drop', bpm: 120, energy: 0.7, events: i % 15 === 0 ? [{ type: 'beat', beat: b2++, bpm: 120 }] : [] });
  }
  assert.ok(g.morphing, 'a morph in flight');
  for (let i = 0; i < 30; i++) held.step(dt, { section: 'drop', bpm: 120, energy: 0.7, events: [] });
  const m0 = g.m;
  for (let i = 0; i < 30 * 60; i++) held.step(dt, { section: 'drop', bpm: 120, energy: 0.7, events: [] });
  assert.ok(Math.abs(g.m - m0) < 1e-6 && g.morphing, `no beat, no advance (${m0} to ${g.m})`);
  const none = runForms(9, 120, { force: 'star', beats: false });
  assert.equal(none.state.form.shapeA, 'star');
  assert.ok(!none.state.form.morphing && none.state.form.m === 0, 'with no beat events no morph begins');
});

ok('forms: the kaleidoscope and the mirror are about one detailed scene in three and rare on flat backdrops; axes 1 to 6 are drawn at a section and a pick, eased over a beat', () => {
  const shares = {};
  const axesSeen = new Set();
  for (const detail of [1, 0]) {
    let scenes = 0;
    let hit = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const lens = createLens();
      let seen = false;
      const was = [null, null, null];
      for (const { input, bar, ends } of lensOver(lens, seed, { detail })) {
        [lens.state, ...lens.slots].forEach((st, k) => {
          assert.ok(Number.isInteger(st.axes) && st.axes >= 1 && st.axes <= 6, `axes ${st.axes}`);
          assert.ok(Number.isInteger(st.axesGoal) && st.axesGoal >= 1 && st.axesGoal <= 6 && st.fold >= 0 && st.fold <= 1);
          axesSeen.add(st.axes);
          if (st.amt > 0.05 && (st.name === 'kaleidoscope' || st.name === 'mirror')) seen = true;
          const w0 = was[k];
          if (w0 !== null && st.sd === w0.sd) {
            // one pick: its goal moves only at a section's entry, its axes only after the fold is down, the fold never snaps
            if (st.axesGoal !== w0.goal) assert.ok(input.entered, `seed ${seed}: the axes' goal changed off a section's entry`);
            if (st.axes !== w0.axes) assert.ok(st.fold === 0 && st.axes === st.axesGoal, `seed ${seed}: the axes snapped (fold ${st.fold})`);
            assert.ok(Math.abs(st.fold - w0.fold) <= (128 / 30) * (1 / 30) * 1.001, `seed ${seed}: the fold jumped ${w0.fold} to ${st.fold}`);
          }
          was[k] = { sd: st.sd, goal: st.axesGoal, axes: st.axes, fold: st.fold };
        });
        if (ends && (bar + 1) % 32 === 0) {
          scenes++;
          if (seen) hit++;
          seen = false;
        }
      }
    }
    shares[detail] = hit / scenes;
  }
  assert.ok(shares[1] >= 0.28 && shares[1] <= 0.45, `detailed scenes ${shares[1].toFixed(3)}`);
  assert.ok(shares[0] <= 0.1, `flat backdrops ${shares[0].toFixed(3)}`);
  assert.deepEqual([...axesSeen].sort(), [1, 2, 3, 4, 5, 6]);
  assert.ok(FLAT_WORLDS.every((k) => detailOf(k) === 0) && detailOf('ground') === 1 && detailOf(undefined) === 1);
  assert.deepEqual([...FLAT_WORLDS].sort(), ['sky', 'space']);
  for (const k of ['ground', 'underwater', 'tunnel', 'grid', 'data', 'mirror']) assert.equal(detailOf(k), 1, k);
  const tsl = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/lens.js', import.meta.url), 'utf8');
  assert.match(tsl, /const n = axes;/, 'the shader folds by the axes it is handed');
  console.log(`  kaleidoscope/mirror in ${shares[1].toFixed(3)} of detailed 32-bar scenes, ${shares[0].toFixed(3)} of flat ones`);
});

ok('forms: petals 3 to 12 and the inner curve spread over seeds; one seed and section give one form', () => {
  const petals = new Set();
  let lo = 9;
  let hi = 0;
  const out = new Float32Array(FORM_FLOATS);
  const d = { ph: 0, grow: 0, wph: 0, sph: 0, kick: 0, bass: 0, energy: 0 };
  for (let sd = 0; sd < 1; sd += 1 / 400) {
    formFill('star', sd, d, out);
    petals.add(out[0]);
    lo = Math.min(lo, out[2]);
    hi = Math.max(hi, out[2]);
  }
  assert.deepEqual([...petals].sort((a, b) => a - b), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.ok(lo < 0.7 && hi > 1.7, `the curve ${lo.toFixed(2)} to ${hi.toFixed(2)}`);
  const trace = (seed) => {
    const out2 = [];
    runForms(seed, 60, { each: (lens, i) => { if (i % 30 === 0) out2.push([lens.state.shapeName, lens.state.sd, ...lens.state.form.a]); } });
    return JSON.stringify(out2);
  };
  assert.equal(trace(5), trace(5), 'the same seed and section give the same forms');
  assert.notEqual(trace(5), trace(6));
});

ok('forms: the shader writes the outline the layer does (the same arithmetic, evaluated on numbers)', () => {
  const { S, val } = onNumbers();
  const d = {
    ph: 1.3, grow: 0.6, wph: 2.1, sph: 0.9, kick: 0.5, bass: 0.7, energy: 0.6, mid: 0.5,
  };
  const out = new Float32Array(FORM_FLOATS);
  let worst = 0;
  for (const shape of FORM_SHAPES) {
    for (let sd = 0.05; sd < 1; sd += 0.13) {
      formFill(shape, sd, d, out);
      const at = (k) => ({
        x: S.float(out[4 * k]), y: S.float(out[4 * k + 1]), z: S.float(out[4 * k + 2]), w: S.float(out[4 * k + 3]),
      });
      for (let a = -3.1; a < 3.15; a += 0.37) {
        worst = Math.max(worst, Math.abs(outlineR(a, out) - val(outlineNode(S, S.float(a), at))));
      }
    }
  }
  assert.ok(worst < 1e-5, `the shader's outline differs from the layer's by ${worst}`);
});

ok('forms: every form is a point of the one outline, bounded and not the same as another', () => {
  const out = new Float32Array(FORM_FLOATS);
  const d = { ph: 0.4, grow: 0.5, wph: 1, sph: 1, kick: 0.5, bass: 0.5, energy: 0.5 };
  const shapes = new Set();
  for (const shape of FORM_SHAPES) {
    formFill(shape, 0.37, d, out);
    const r = [];
    for (let a = -3.14; a <= 3.14; a += 0.1) {
      const v = outlineR(a, out);
      assert.ok(v >= 0.12 && v < 1.8 && Number.isFinite(v), `${shape} ${v}`);
      r.push(v.toFixed(3));
    }
    shapes.add(r.join());
  }
  assert.equal(shapes.size, FORM_SHAPES.length, 'seven different outlines');
  // the ink is mirrored about its axis
  formFill('ink', 0.5, d, out);
  for (const a of [0.3, 1.1, 2.5]) assert.ok(Math.abs(outlineR(a, out) - outlineR(-a, out)) < 1e-6, 'the ink blot is bilateral');
});

ok('forms: the ink grows on kicks, the leaf wobbles with the bass, and nothing grows while muted', () => {
  const sizeOf = (shape, drive) => {
    const lens = createLens();
    lens.reset(2);
    lens.force('thermal', shape);
    const dt = 1 / 30;
    let area = 0;
    for (let i = 0; i < 30 * 6; i++) {
      lens.step(dt, drive(i));
      if (i >= 30 * 4) {
        for (let a = -3; a < 3; a += 0.2) area += formOutline(lens.state.form, a);
      }
    }
    return area;
  };
  const kicks = (i) => ({ section: 'drop', bpm: 120, energy: 0.6, kick: 0.3, bass: 0.3, events: i % 15 === 0 ? [{ type: 'kick', amp: 1 }] : [] });
  const quiet = () => ({ section: 'drop', bpm: 120, energy: 0.6, kick: 0, bass: 0.3, events: [] });
  const muted = (i) => ({ ...kicks(i), mute: true });
  const mutedQuiet = () => ({ ...quiet(), mute: true });
  assert.ok(sizeOf('ink', kicks) > sizeOf('ink', quiet) * 1.1, 'kicks grow the blot');
  assert.ok(Math.abs(sizeOf('ink', muted) - sizeOf('ink', mutedQuiet)) < 1e-4, 'muted: kicks grow nothing');
  const wob = (bass) => {
    const lens = createLens();
    lens.reset(2);
    lens.force('thermal', 'leaf');
    let lo = 9;
    let hi = 0;
    for (let i = 0; i < 30 * 4; i++) {
      lens.step(1 / 30, { section: 'drop', bpm: 120, energy: 0.6, bass, events: [] });
      const v = formOutline(lens.state.form, 0.4);
      if (i > 30) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
    return hi - lo;
  };
  assert.ok(wob(0.9) > 2 * wob(0.05), `the leaf wobbles ${wob(0.9).toFixed(3)} on bass against ${wob(0.05).toFixed(3)} without`);
});
ok('forms: the leaf has no side of its own: its outline is mirrored about both axes, for every seed, bass and moment of the wobble', () => {
  const name = FORM_SHAPES[3]; // its number among the forms
  const out = new Float32Array(FORM_FLOATS);
  let worst = 0;
  for (let sd = 0; sd <= 1; sd += 0.05) {
    for (const bass of [0, 0.5, 1]) {
      for (let wph = 0; wph < 6.3; wph += 0.35) {
        formFill(name, sd, {
          ph: 0.4, grow: 0.5, wph, sph: 1, kick: 0, bass, energy: 0.5, mid: 0.3,
        }, out);
        for (let a = 0; a <= 1.58; a += 0.04) {
          const r = outlineR(a, out);
          for (const b of [-a, Math.PI - a, a - Math.PI]) worst = Math.max(worst, Math.abs(outlineR(b, out) - r));
        }
      }
    }
  }
  assert.ok(worst < 1e-5, `the outline of ${name} differs from its mirror by ${worst}`);
  assert.equal(name, 'leaf');
});
ok('forms: the word formmorph:1 keeps a form lens morphing by the time alone (a still has no beat events), and without it nothing moves; morph:1 stays the land\'s', () => {
  assert.equal(debugOf('?vg-debug=formmorph:1,lens:thermal,shape:star').formMorph, true);
  assert.equal(debugOf('?vg-debug=morph:1,lens:thermal,shape:star').formMorph, false);
  assert.equal(debugOf('?vg-debug=lens:thermal,shape:star').formMorph, false);
  assert.deepEqual(debugOf('?vg-debug=formmorph:1,shape:star').unknown, []);
  const run = (hold, dt, seconds) => {
    const lens = createLens();
    lens.reset(4);
    lens.force('thermal', 'star');
    lens.holdMorph(hold);
    const shapes = new Set();
    for (let t = 0; t <= seconds; t += dt) {
      lens.step(dt, { section: 'drop', bpm: 120, energy: 0.6, events: null, t });
      shapes.add(lens.state.form.morphing ? lens.state.form.shapeB : lens.state.form.shapeA);
    }
    return { shapes: shapes.size, outline: formOutline(lens.state.form, 0.7), m: lens.state.form.m };
  };
  assert.ok(run(true, 1 / 30, 120).shapes >= 3, 'with the word the forms follow one another');
  assert.equal(run(false, 1 / 30, 120).shapes, 1, 'without it nothing moves with no beat');
  // pure in t: a coarse step and a fine one reach the same outline at the same time
  const fine = run(true, 1 / 30, 16.5);
  const coarse = run(true, 0.5, 16.5);
  assert.ok(Math.abs(fine.outline - coarse.outline) < 0.02 && Math.abs(fine.m - coarse.m) < 0.01, `${fine.outline} against ${coarse.outline}, ${fine.m} against ${coarse.m}`);
  assert.ok(fine.m > 0 && fine.m < 1 || run(true, 1 / 30, 15).m > 0, 'the morph is in flight in the middle of a period');
});
ok('forms: the forms read as their names: a leaf has two pointed tips, shards have straight broken facets, an ink blot is lumpy and mirrored, smoke has a soft edge and no rim', () => {
  const out = new Float32Array(FORM_FLOATS);
  const d = {
    ph: 0.4, grow: 0.5, wph: 1, sph: 1, kick: 0, bass: 0.4, energy: 0.5, mid: 0.3,
  };
  // the leaf: the longest radius is at both tips, across it is under half of that, and each tip is a point
  for (let sd = 0.05; sd < 1; sd += 0.1) {
    formFill('leaf', sd, d, out);
    for (const at of [0, Math.PI]) {
      const tip = outlineR(at, out);
      assert.ok(tip > 1.25, `the tip reaches ${tip}`);
      assert.ok(outlineR(1.5707963, out) < 0.52 * tip, `across ${outlineR(1.5707963, out)} against the tip ${tip}`);
      // a corner: the radius falls in proportion to the angle off the tip (a round end falls with its square)
      for (const e of [-0.02, 0.02]) assert.ok((tip - outlineR(at + e, out)) / Math.abs(e) > 0.8, 'the tip is a point');
    }
    for (let a = 0.05; a < 1.55; a += 0.05) assert.ok(outlineR(a, out) < outlineR(a - 0.05, out), `narrowing from the tip, no knob at ${a}`);
  }
  // the shards: between two corners of the toothed outline the edge is a straight line in the plane
  let worstEdge = 0;
  for (let sd = 0.05; sd < 1; sd += 0.1) {
    formFill('shards', sd, d, out);
    const teeth = out[11];
    const step = (Math.PI * 2) / teeth;
    for (let i = 0; i < teeth; i++) {
      const a0 = -Math.PI + i * step;
      const pt = (f) => {
        const a = a0 + f * step;
        const r = outlineR(a, out);
        return [r * Math.cos(a), r * Math.sin(a)];
      };
      const [p0, p1, pm] = [pt(0.0001), pt(0.9999), pt(0.5)];
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const dist = Math.abs((p1[0] - p0[0]) * (p0[1] - pm[1]) - (p0[0] - pm[0]) * (p1[1] - p0[1])) / len;
      worstEdge = Math.max(worstEdge, dist);
    }
  }
  assert.ok(worstEdge < 2e-3, `a shard's edge bows ${worstEdge}`);
  // the ink: mirrored, lumpy (many turns in the half of the outline), a ragged edge
  formFill('ink', 0.37, d, out);
  let turns = 0;
  let prev = outlineR(0, out);
  let slope = 0;
  for (let a = 0.02; a <= Math.PI; a += 0.02) {
    const v = outlineR(a, out);
    const sl = Math.sign(v - prev);
    if (sl !== 0 && slope !== 0 && sl !== slope) turns++;
    if (sl !== 0) slope = sl;
    prev = v;
  }
  assert.ok(turns >= 5, `${turns} lumps and inlets along half the blot`);
  // the smoke: a soft edge, a form's edge softer than a pixel nowhere else; the shader keeps the rim off a soft edge
  formFill('smoke', 0.4, d, out);
  assert.ok(out[13] >= 0.04, `the smoke's edge is ${out[13]} soft`);
  const tsl = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/lens.js', import.meta.url), 'utf8');
  assert.match(tsl, /mul\(float\(1\)\.sub\(smoothstep\(0\.02, 0\.04, soft\)\)\)/, 'no rim on a soft form');
  assert.match(tsl, /If\(morph\.greaterThan\(0\.0005\)/, 'the second outline only while a morph runs');
});

ok('a lens that shows the picture as it is has no outline: the rim is as strong as the lens changes the picture, and the liquid bends its own edge', () => {
  const tsl = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/lens.js', import.meta.url), 'utf8');
  assert.match(tsl, /const told = lc\.sub\(picture\);/, 'the rim does not ask what the lens changes');
  assert.match(tsl, /\.mul\(smoothstep\(RIM\[0\], RIM\[1\], length\(told\)\)\)/, 'the rim is not weighed by it');
  const [from, whole] = /const RIM = Object\.freeze\(\[([\d.]+), ([\d.]+)\]\)/.exec(tsl).slice(1).map(Number);
  assert.ok(from >= 0.03 && whole > from, `the rim begins at ${from}: a grain's change is none`);
  assert.match(tsl, /style\.equal\(0\)\.or\(style\.equal\(LIQUID\.style\)\)/, 'the liquid has the pale line');
  // its waves move the picture by more than a hundredth of its height at rest, and more on a beat
  const [wave, beat] = /wave: ([\d.]+), beat: ([\d.]+)/.exec(tsl).slice(1).map(Number);
  assert.ok(wave >= 0.015 && beat >= wave, `the waves reach ${wave}, ${beat} more on a beat`);
});

ok('forms: the ink grows on the kick but does not sit full: a kick a beat for a minute stays under 0.8', () => {
  const lens = createLens();
  lens.reset(2);
  lens.force('thermal', 'ink');
  const f = lens.state.form;
  let top = 0;
  let first = f.grow;
  let after4 = 0;
  for (let i = 0; i < 600; i++) {
    const events = i % 5 === 0 ? [{ type: 'beat', beat: i / 5 }, { type: 'kick', amp: 1 }] : [];
    lens.step(0.1, { section: 'drop', bpm: 120, energy: 0.6, kick: 0.3, events });
    if (i === 20) after4 = f.grow;
    top = Math.max(top, f.grow);
  }
  assert.ok(after4 > first + 0.15, `four kicks grow the blot ${first} to ${after4}`);
  assert.ok(top < 0.8 && top > 0.55, `the growth tops at ${top}`);
});

ok('forms: the mids and the vocals move the flower, the shards, the arms and the blob, and the smoke drifts faster with them', () => {
  const out = new Float32Array(FORM_FLOATS);
  const moved = (shape) => {
    const base = { ph: 0.4, grow: 0.5, wph: 1, sph: 1, kick: 0, bass: 0.3, energy: 0.5 };
    formFill(shape, 0.37, { ...base, mid: 0.1 }, out);
    const lo = [...out];
    formFill(shape, 0.37, { ...base, mid: 0.9 }, out);
    return lo.some((v, i) => Math.abs(v - out[i]) > 1e-4);
  };
  for (const shape of ['star', 'blob', 'shards', 'arms']) assert.ok(moved(shape), `${shape} does not follow the mids`);
  const sph = (mid) => {
    const f = createForm();
    startForm(f, 'smoke', 0.3, 99);
    for (let i = 0; i < 30; i++) stepForm(f, 0.1, { ph: 0, kick: 0, bass: 0.3, energy: 0.5, mid }, null, 1, () => 0.5);
    return f.sph;
  };
  assert.ok(sph(0.9) > 1.2 * sph(0.1), `${sph(0.9)} against ${sph(0.1)}`);
});

import { writeForms as writeLensForms } from '../../../bins/svolderd/web/themes/voidgarden/tsl/lens-forms.js';

ok('forms: with no cover kaleidoscope asking, every slot\'s mix vec4 is (morph, axes, fold, 0) as the lens\'s own state has it (the glass fold leaves nothing)', () => {
  const F = { v: Array.from({ length: 33 }, () => ({ value: { set(...a) { this.n = a; } } })) };
  const lens = runForms(3, 40, { force: 'blob' });
  const state = lens.state;
  assert.equal(state.glass, undefined, 'the lens state has no glass of its own');
  writeLensForms(F, state, lens.slots);
  assert.deepEqual(F.v[10].value.n, [state.form.on ? state.form.m : 0, state.axes, state.fold, 0]);
  for (let i = 0; i < lens.slots.length; i++) {
    assert.deepEqual(F.v[11 * (i + 1) + 10].value.n, [lens.slots[i].form.on ? lens.slots[i].form.m : 0, lens.slots[i].axes, lens.slots[i].fold, 0]);
  }
  state.glass = { n: 5, k: 0, turn: 2 };
  writeLensForms(F, state, lens.slots);
  assert.deepEqual(F.v[10].value.n, [state.form.on ? state.form.m : 0, state.axes, state.fold, 0], 'a glass of 0 changes nothing');
});

// NEW-FORMS-CASES-END

console.log(`voidgarden-lens: ${n} ok`);
