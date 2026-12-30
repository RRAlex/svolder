// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the side data bands (themes/voidgarden/layers/bands.js and its callers: layers/post.js's barcode
// accent, layers/lens.js's `strips` shape): four forms (a thin band, a split pair, a sweep, a beat column), a random
// side and height per appearance, a morph during the band's life on both axes with some appearances turning from a
// column into a bar, the beat column stepping only on beat events, and the shares of the strips and the barcode as
// they were. Run: node voidgarden-bands.mjs [part of a case's name]
import assert from 'node:assert/strict';
import {
  BARCODE_W, FORMS, LENS_TALL, LENS_W, PHI, STRIPS_SHAPE, seedOfForm, turns, bandsAt, bandsSdf, createBands, formOf, lensLife, rectsSdf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/bands.js';
import { createAccents } from '../../../bins/svolderd/web/themes/voidgarden/layers/post.js';
import { SHAPES, shapeSdf } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import { TUNING as CADENCE, createCadence } from '../../../bins/svolderd/web/themes/voidgarden/vj/cadence.js';
import { createStrips, createThreads } from '../../../bins/svolderd/web/themes/voidgarden/tsl/bands.js';
import { read, words } from './fixtures/tsl-numbers.mjs';
import { cases, n } from './tally.mjs';
import { barcodeRun } from './fixtures/vj-parts.mjs';

const { okLater: ok } = cases(process.argv[2]);

const SHOWN_AT_128 = 0.4514956667598687; // a recorded number the share is held to
const seeds = Array.from({ length: 200 }, (_, i) => ((i + 1) * PHI) % 1); // the accents' seeds
const out = new Float32Array(8);

await ok('over_200_appearances_all_four_forms_show_and_sides_and_heights_spread', async () => {
  const count = [0, 0, 0, 0];
  let left = 0;
  let right = 0;
  const heights = [];
  for (const s of seeds) {
    count[bandsAt(out, 0, s, 0, BARCODE_W)]++;
    const f = formOf(s);
    // a column hangs on a side's edge (0 or 1); the beat column's anchors are within 30 % of a side
    assert.ok(f === 3 ? out[0] <= 0.3 || out[0] >= 0.7 : out[0] === 0 || out[0] === 1, `anchor ${out[0]} of form ${f}`);
    assert.ok(out[1] >= 0 && out[1] <= 1, 'a height anchor in range');
    if (out[2] > 0 && formOf(s) === 0) { if (out[0] === 0) left++; else right++; }
    heights.push(out[3]);
  }
  assert.equal(FORMS.length, 4);
  for (let f = 0; f < 4; f++) assert.ok(count[f] >= 30, `${FORMS[f]} in ${count[f]} of 200`);
  assert.ok(left >= 15 && right >= 15, `thin bands: ${left} left, ${right} right`);
  heights.sort((a, b) => a - b);
  assert.ok(heights[10] < 0.25 && heights[190] > 0.4, `half heights from ${heights[10].toFixed(2)} to ${heights[190].toFixed(2)}`);
  // the pair has a rectangle on each side
  let pairs = 0;
  for (const s of seeds) {
    if (formOf(s) !== 1) continue;
    bandsAt(out, 0, s, 0, BARCODE_W);
    assert.ok(out[2] > 0 && out[6] > 0 && out[0] !== out[4], 'two rectangles on the two sides');
    pairs++;
  }
  assert.ok(pairs > 0);
  // the sweep travels from one side to the other (a turning one ends as a bar at its own place: not asked here)
  let swept = 0;
  for (const s of seeds) {
    if (formOf(s) !== 2 || turns(s)) continue;
    const a = new Float32Array(8);
    const b = new Float32Array(8);
    bandsAt(a, 0, s, 0, BARCODE_W);
    bandsAt(b, 0, s, 1, BARCODE_W);
    assert.ok(Math.abs(a[0] - b[0]) >= 0.9, `the sweep crosses (${a[0]} to ${b[0]})`);
    swept++;
  }
  assert.ok(swept >= 10, `${swept} sweeps that stay columns`);
});

await ok('a_bands_size_changes_during_its_life_on_both_axes_and_some_swap_orientation', async () => {
  const a = new Float32Array(8);
  const b = new Float32Array(8);
  let both = 0;
  let swaps = 0;
  let total = 0;
  for (const s of seeds) {
    bandsAt(a, 0, s, 0, BARCODE_W);
    bandsAt(b, 0, s, 1, BARCODE_W);
    total++;
    const dx = Math.abs(a[2] - b[2]) / Math.max(a[2], b[2]);
    const dy = Math.abs(a[3] - b[3]) / Math.max(a[3], b[3]);
    if (dx > 0.1 && dy > 0.1) both++;
    if ((a[2] > a[3]) !== (b[2] > b[3])) swaps++;
  }
  assert.ok(both / total >= 0.9, `both axes changed in ${both} of ${total}`);
  assert.ok(swaps >= 20 && swaps <= 100, `${swaps} of ${total} turn between column and bar`);
  // a grow on one axis is a shrink on the other for a band that does not turn
  let vice = 0;
  let versa = 0;
  for (const s of seeds) {
    bandsAt(a, 0, s, 0, BARCODE_W);
    bandsAt(b, 0, s, 1, BARCODE_W);
    if ((a[2] > a[3]) !== (b[2] > b[3]) || formOf(s) === 3) continue;
    if (b[2] > a[2] && b[3] < a[3]) vice++;
    if (b[2] < a[2] && b[3] > a[3]) versa++;
  }
  assert.ok(vice >= 20 && versa >= 20, `wider and lower ${vice}, narrower and taller ${versa}`);
  // the hats' sparkle widens it
  bandsAt(a, 0, seeds[3], 0.5, BARCODE_W, 0, 0);
  bandsAt(b, 0, seeds[3], 0.5, BARCODE_W, 0, 1);
  assert.ok(b[2] > a[2] || b[3] > a[3] || formOf(seeds[3]) === 3);
  // the lens's strips take the same bands, by the lens's own phase, in the shape's distance (y up)
  const asp = 1.6;
  const p = { cx: 0.5, cy: 0.5, r: 0.12, rot: 0, ph: 0, sd: seeds[7], asp };
  assert.equal(SHAPES[STRIPS_SHAPE], 'strips');
  const flat = [];
  for (let ph = 0; ph < 8; ph += 0.5) {
    p.ph = ph;
    bandsAt(out, 0, p.sd, lensLife(ph), p.r * LENS_W, 0, 0, LENS_TALL);
    for (const [x, y] of [[0.02, 0.5], [0.5, 0.5], [0.98, 0.3], [0.1, 0.9]]) {
      assert.equal(shapeSdf('strips', x, y, p), bandsSdf(x, y, p));
      assert.equal(bandsSdf(x, y, p), rectsSdf(out, 0, x, y, asp));
    }
    flat.push(Math.round(out[2] * 1e4));
  }
  assert.ok(new Set(flat).size > 3, 'the lens band morphs with its phase');
});

await ok('the_strips_and_barcode_shares_equal_the_cadences', async () => {
  // 1.1's numbers (the strips' own share is voidgarden-cadence.mjs's band); the barcode's seeded gap of `dur` times [1, 3] and its 0.6 s; on screen 9.2 s a
  // minute against 17.4 (voidgarden-cadence.mjs asserts the bands); eighth-note hats at 128 bpm show it 0.4515 of the time
  assert.deepEqual(CADENCE.barcodeGap, [1, 3]);
  const run = (seed) => barcodeRun(createAccents({ cadence: createCadence({ seed }) }));
  const now = run(1);
  assert.ok(Math.abs(now.shown - SHOWN_AT_128) < 1e-9, `on screen ${now.shown} of the time (1.1: ${SHOWN_AT_128})`);
  const gaps = now.starts.slice(1).map((x, i) => x - now.starts[i]);
  assert.ok(Math.min(...gaps) >= 0.6 - 1e-9);
  // the running accent carries its own seed, kept while others fire
  const a = createAccents({ cadence: createCadence({ seed: 1 }) });
  a.onEvents([{ type: 'hat', amp: 0.8 }], { section: 'drop', bpm: 128, t: 1 });
  const seed = a.running('barcode').seed;
  a.onEvents([{ type: 'section', section: 'drop', flash: true }], { section: 'drop', bpm: 128, t: 1.2 });
  assert.equal(a.running('barcode').seed, seed);
  assert.equal(a.running('mosh'), null);
});

await ok('with_no_beat_events_the_beat_column_does_not_step', async () => {
  const beat = seeds.filter((s) => formOf(s) === 3);
  assert.ok(beat.length >= 30);
  for (const s of beat) {
    const bands = createBands();
    const at = (events) => {
      bands.onEvents(events);
      bands.step(0.05);
      return Array.from(bands.fill({ age: 0.3, dur: 0.6, seed: s }, null, null).accent);
    };
    const first = at([]);
    for (let i = 0; i < 40; i++) {
      const next = at(i % 3 === 0 ? [{ type: 'hat', amp: 0.9 }] : []);
      assert.equal(next[0], first[0], 'the column stays where it is without a beat');
      assert.equal(next[1], first[1]);
    }
  }
  // and with beats it steps: most beats put it somewhere else
  let moved = 0;
  let steps = 0;
  const bands = createBands();
  let last = null;
  for (let i = 0; i < 60; i++) {
    bands.onEvents([{ type: 'beat', beat: i }]);
    const r = Array.from(bands.fill({ age: 0.3, dur: 0.6, seed: beat[0] }, null, null).accent);
    if (last && (r[0] !== last[0] || r[1] !== last[1])) moved++;
    steps++;
    last = r;
  }
  assert.ok(moved >= steps * 0.8, `${moved} of ${steps} beats moved it`);
});

await ok('a_turning_band_stays_on_its_edge_and_a_beat_is_not_counted_when_quiet_and_each_track_has_its_own_accent_seeds', async () => {
  // a thin band or a pair turning from a column into a bar touches the frame's edge at every point of its life
  const asp = 16 / 9;
  let turning = 0;
  for (const s of seeds) {
    if (formOf(s) > 1 || !turns(s)) continue;
    turning++;
    for (let life = 0; life <= 1.0001; life += 0.02) {
      bandsAt(out, 0, s, Math.min(life, 1), BARCODE_W);
      for (const r of [0, 4]) {
        if (out[r + 2] < 0) continue;
        const [ax, ay, hx, hy] = out.slice(r, r + 4);
        const x = ax * asp + (1 - 2 * ax) * hx;
        const y = ay + (1 - 2 * ay) * hy;
        const flush = Math.min(x - hx, asp - x - hx, y - hy, 1 - y - hy);
        assert.ok(flush < 1e-6 && x - hx > -1e-6 && x + hx < asp + 1e-6 && y - hy > -1e-6 && y + hy < 1 + 1e-6,
          `seed ${s} life ${life.toFixed(2)}: a rectangle off its edge (gap ${flush.toFixed(3)})`);
      }
    }
  }
  assert.ok(turning >= 15, `${turning} turning thin or pair bands`);
  // and no accent's rectangles ever cover more than a fifth of a 16:9 frame (the mean is about 4 %)
  let peak = 0;
  for (const s of seeds) {
    for (let life = 0; life <= 1.0001; life += 0.01) {
      bandsAt(out, 0, s, Math.min(life, 1), BARCODE_W);
      peak = Math.max(peak, (4 * Math.max(out[2], 0) * out[3] + 4 * Math.max(out[6], 0) * out[7]) / asp);
    }
  }
  assert.ok(peak <= 0.2, `peak coverage ${(peak * 100).toFixed(1)} %`);
  // calm, muted or paused: the beat column is not stepped
  const bands = createBands();
  bands.onEvents([{ type: 'beat', beat: 0 }, { type: 'beat', beat: 1 }], true);
  assert.equal(bands.state.beats, 0);
  bands.onEvents([{ type: 'beat', beat: 2 }]);
  assert.equal(bands.state.beats, 1);
  // two tracks (two reset seeds) do not give the same n-th accent the same look
  const first = (track) => {
    const a = createAccents({ cadence: createCadence({ seed: track }) });
    a.reset(track);
    const got = [];
    for (let i = 0; i < 4; i++) {
      a.onEvents([{ type: 'hat', amp: 0.8 }], { section: 'drop', bpm: 128, t: 10 * (i + 1) });
      got.push(a.running('barcode')?.seed);
    }
    return got;
  };
  const one = first(1);
  const two = first(2);
  assert.ok(one.every((x) => x != null) && two.every((x) => x != null), 'the accents fired');
  assert.ok(one.some((x, i) => formOf(x) !== formOf(two[i])) && one.every((x, i) => x !== two[i]), `seeds ${one} vs ${two}`);
  assert.deepEqual(first(1), one, 'the same track, the same seeds');
});

await ok('the_bands_word_holds_a_form', async () => {
  const { debugOf } = await import('../../../bins/svolderd/web/themes/voidgarden/debug.js');
  FORMS.forEach((f, i) => assert.equal(debugOf(`?vg-debug=bands:${f}`).bands, i));
  FORMS.forEach((f, i) => assert.equal(debugOf(`?vg-debug=bands:${f}-turn`).bands, i + 4));
  assert.equal(debugOf('?vg-debug=rest').bands, null);
  for (let f = 0; f < 4; f++) {
    assert.ok(formOf(seedOfForm(f)) === f && !turns(seedOfForm(f)));
    assert.ok(formOf(seedOfForm(f, true)) === f && turns(seedOfForm(f, true)));
  }
});

await ok('the_strips_are_threads_of_light_that_let_the_picture_through_and_stand_as_tall_as_the_music_is_loud', async () => {
  const S = words;
  const RES = [1280, 720];
  const h11 = (x) => S.fract(S.sin(x.mul(127.1)).mul(43758.5453));
  const PICTURE = [0.2, 0.16, 0.24];
  // the accent's column over the picture at the loudness `loud`: what each pixel became
  const drawn = (seed, loud, ink = 0) => {
    const u = { time: S.float(3.7), bass: S.float(loud), mid: S.float(loud), high: S.float(loud), colA: S.vec3(0.9, 0.2, 0.3), colB: S.vec3(0.1, 0.5, 0.8) };
    const res = S.vec2(...RES);
    const threads = createThreads({ S, lib: { h11 }, u, px: S.float(1), res });
    const rect = S.uniform({ x: 0, y: 0.5, z: 0.12, w: 0.3 });
    const strips = createStrips({ S, res, threads, barSeed: S.float(seed), U: { accent: [rect, rect], ink: S.float(ink) } });
    const rows = [];
    for (let y = 150; y <= 570; y += 7) {
      const row = [];
      for (let x = 2; x < 170; x += 1.5) {
        const toned = S.vec3(...PICTURE).toVar();
        strips(toned, S.float(1), S.vec2(x / RES[0], y / RES[1]));
        row.push(read(toned));
      }
      rows.push(row);
    }
    return rows;
  };
  const same = (c) => Math.max(...c.map((v, i) => Math.abs(v - PICTURE[i]))) < 0.02;
  for (const seed of [0.13, 0.47, 0.82]) {
    const loud = drawn(seed, 0.9);
    const inside = loud.slice(12, -12).flatMap((row) => row.slice(0, 104));
    const whole = inside.filter(same).length / inside.length;
    assert.ok(whole > 0.4 && whole < 0.97, `the picture is whole in ${whole.toFixed(2)} of the strip (seed ${seed})`);
    // nothing dark in it: the brightest channel never falls under the picture's
    for (const c of inside) assert.ok(Math.max(...c) > Math.max(...PICTURE) - 0.02, `a dark place: ${c}`);
    // two colours of light
    const red = inside.filter((c) => c[0] - PICTURE[0] > c[2] - PICTURE[2] + 0.08).length;
    const blue = inside.filter((c) => c[2] - PICTURE[2] > c[0] - PICTURE[0] + 0.08).length;
    assert.ok(red > 5 && blue > 5, `${red} of the one colour, ${blue} of the other`);
    // no straight end: the outermost rows hold less light than the middle, and quiet music stands lower
    const light = (rows) => rows.flat().filter((c) => !same(c)).length;
    assert.ok(light(loud.slice(0, 4)) < light(loud.slice(28, 32)) * 0.6, 'the end is a straight edge');
    const quiet = drawn(seed, 0.05);
    assert.ok(light(quiet.slice(0, 12)) < light(loud.slice(0, 12)) * 0.75, 'the threads do not follow the loudness');
  }
  // a passage's cue stands whole
  assert.ok(drawn(0.3, 0, 1).flat().filter((c) => !same(c)).length > drawn(0.3, 0).flat().filter((c) => !same(c)).length * 1.3, 'the cue is as thin as the accent');
});

console.log(`voidgarden-bands.mjs: ${n} ok`);
