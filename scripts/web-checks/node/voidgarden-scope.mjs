/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's scope (themes/voidgarden/scope.js and the wave stream under it):
// the frame's sample window decoded (`w`: base64 of 1024 signed bytes, left then right), the trigger
// on a rising zero crossing (steady tones from 60 Hz up stand still), the live wave reaching the
// scope through the feed, the afterglow, the five placements' geometry in bounds, the stereo
// figure no smaller than the ring, the trace's size and place the sphere's, the director's pick pure from
// its inputs, no line without a sound,
// and the other themes' streams staying the plain one. Run: node voidgarden-scope.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page } from './dom.mjs';
import { createCore } from '../../../bins/svolderd/web/core/core.js';
import { VizModel, decode } from '../../../bins/svolderd/web/core/viz-model.js';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { createDirector } from '../../../bins/svolderd/web/themes/voidgarden/director.js';
import { debugOf, readoutLines } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import {
  PLACEMENTS, SCOPE, Scope, createRibbon, fadePlacement, layout, placementOf, traceOf,
  triggerOf,
} from '../../../bins/svolderd/web/themes/voidgarden/scope.js';
import { fixtureView } from '../../../bins/svolderd/web/themes/voidgarden/scope-fixture.js';
import { recorded } from './voidgarden-rig.mjs';
import { cases, n } from './tally.mjs';

const { ok, okLater: okAsync } = cases(process.argv[2]);
const near = (got, want, eps, what) =>
  assert.ok(Math.abs(got - want) <= eps, `${what}: ${got} is not within ${eps} of ${want}`);

const b64 = (bytes) => Buffer.from(Uint8Array.from(bytes, (v) => v & 255)).toString('base64');
/** A window of two sines (left, right), `period` samples long, from `phase` radians, as the daemon
 * sends them: full scale 127, rounded. */
const sine = (period, phase, amp = 0.6, rphase = 1.1) => {
  const w = new Int8Array(1024);
  for (let i = 0; i < 512; i++) {
    w[i] = Math.round(127 * amp * Math.sin((2 * Math.PI * i) / period + phase));
    w[512 + i] = Math.round(127 * amp * 0.9 * Math.sin((2 * Math.PI * i) / period + phase + rphase));
  }
  return w;
};
/** What the daemon makes of a steady sine of `hz` heard at 48 kHz: the last 2048 samples before
 * `end`, averaged in fours, at gain 127, rounded (the same wave on both channels). */
const steady = (hz, end, amp = 0.6) => {
  const w = new Int8Array(1024);
  for (let i = 0; i < 512; i++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += Math.sin((2 * Math.PI * hz * (end - 2048 + 4 * i + k)) / 48000);
    w[i] = Math.round(127 * amp * (sum / 4));
    w[512 + i] = w[i];
  }
  return w;
};
const wire = (w, extra = {}) => ({
  ...recorded()[0], t: 1, ...(w ? { w: b64([...w]) } : {}), ...extra,
});

// --- the wave on the wire -------------------------------------------------------------------------

ok('decode_reads_w_as_1024_signed_bytes_left_then_right_and_null_without_it', () => {
  const bytes = Array.from({ length: 1024 }, (_, i) => (i < 512 ? (i % 256) - 128 : 127 - (i % 256)));
  bytes[0] = -128;
  const f = decode(wire(Int8Array.from(bytes)));
  assert.ok(f.wave instanceof Int8Array);
  assert.equal(f.wave.length, 1024);
  assert.equal(f.wave[0], -128, 'two’s complement');
  assert.equal(f.wave[1], -127);
  assert.equal(f.wave[255], 127);
  assert.equal(f.wave[511], 127, 'the left half ends at 511');
  assert.equal(f.wave[512], 127, 'the right half starts at 512');
  assert.equal(f.wave[1023], -128);
  assert.equal(decode(wire(null, { w: b64(new Array(512).fill(1)) })).wave, null, 'the old 512 is refused');
  assert.equal(decode(wire(null)).wave, null, 'a frame without w');
  assert.equal(decode(wire(null, { w: '' })).wave, null);
  assert.equal(decode(wire(null, { w: b64([1, 2, 3]) })).wave, null, 'a window of the wrong size');
  assert.equal(decode(wire(null, { w: '***' })).wave, null, 'not base64');
  assert.ok(decode(wire(null, { w: 7 })), 'the frame itself still decodes');
});

ok('the_model_holds_the_last_window_between_frames_and_none_after_a_frame_without_one', () => {
  const m = new VizModel();
  const w = sine(60, 0);
  assert.equal(m.wave, null);
  m.push(wire(w, { t: 1000 }), 0);
  m.step(0);
  assert.deepEqual([...m.wave], [...w]);
  m.step(10);
  m.step(20);
  assert.deepEqual([...m.wave], [...w], 'held with no new frame');
  m.push(wire(null, { t: 1033 }), 33);
  m.step(33);
  assert.equal(m.wave, null, 'an older daemon’s frames carry none');
  m.push(wire(w, { t: 1066 }), 66);
  m.step(66);
  m.clear();
  assert.equal(m.wave, null);
});

// --- the trigger -----------------------------------------------------------------------------------

ok('a_steady_tone_lands_on_the_same_phase_every_frame', () => {
  const traces = [];
  for (let k = 0; k < 12; k++) traces.push(traceOf(sine(57.3, k * 0.9 + 0.3)));
  for (const t of traces) {
    near(t.l[0], 0, 0.03, 'the trace starts at the crossing');
    assert.ok(t.l[3] > 0.05, 'rising');
    for (let i = 0; i < SCOPE.N; i++) near(t.l[i], traces[0].l[i], 0.05, `left sample ${i}`);
    for (let i = 0; i < SCOPE.N; i++) near(t.r[i], traces[0].r[i], 0.05, `right sample ${i}`);
  }
});

ok('steady_tones_from_60_hz_up_stand_still_frame_to_frame_as_the_daemon_makes_them', () => {
  // frames 1/30 s apart (1600 samples) from an arbitrary start: the bass and the kick are the
  // music's energy, so 440, 220, 110 and 60 Hz are the ones that must not jump
  for (const hz of [440, 220, 110, 60]) {
    const ref = traceOf(steady(hz, 70001));
    let still = 0;
    const frames = 200;
    for (let k = 0; k < frames; k++) {
      const t = traceOf(steady(hz, 70001 + 977 + k * 1600 + (k % 7) * 3));
      let worst = 0;
      for (let i = 0; i < SCOPE.N; i++) worst = Math.max(worst, Math.abs(t.l[i] - ref.l[i]));
      if (worst < 0.12) still++;
    }
    assert.ok(still >= frames * 0.95, `${hz} Hz stood still in ${still} of ${frames} frames`);
  }
  // two periods of 100 Hz fit in what is drawn (256 samples at 12 kHz = 21 ms)
  assert.ok(SCOPE.N / 120 >= 2, 'at least two periods of 100 Hz');
});

ok('the_trigger_looks_in_the_first_half_only_and_free_runs_without_a_crossing', () => {
  const rising = new Int8Array(1024);
  for (let i = 0; i < 512; i++) rising[i] = i < 300 ? -50 : 50;
  assert.equal(triggerOf(rising), 0, 'a crossing after the first half does not count');
  const late = new Int8Array(1024);
  for (let i = 0; i < 512; i++) late[i] = i < 200 ? -50 : 50;
  const lateAt = triggerOf(late);
  assert.ok(lateAt > 199 && lateAt < 200, `a crossing at 200 counts: ${lateAt}`);
  const early = new Int8Array(1024);
  for (let i = 0; i < 512; i++) early[i] = i < 20 ? -50 : 50;
  const at = triggerOf(early);
  assert.ok(at > 19 && at < 20, `at ${at}`);
  assert.equal(triggerOf(new Int8Array(1024)), 0, 'silence');
  const falling = new Int8Array(1024);
  for (let i = 0; i < 512; i++) falling[i] = i < 20 ? 50 : -50;
  assert.equal(triggerOf(falling), 0, 'only a rising crossing');
});

ok('noise_round_zero_does_not_fire_the_trigger_but_the_real_rise_does', () => {
  const w = new Int8Array(1024);
  // +-2 of noise for 100 samples, then a swing down to -40 and up through zero at 150
  for (let i = 0; i < 100; i++) w[i] = i % 2 ? 2 : -2;
  for (let i = 100; i < 512; i++) w[i] = i < 150 ? -40 : 40;
  const at = triggerOf(w);
  assert.ok(at > 149 && at < 150, `the rise at 150, not the noise: ${at}`);
});

ok('a_trace_is_the_windows_own_samples_between_two_of_them_never_more', () => {
  const w = sine(40, 0.2);
  const t = traceOf(w);
  assert.equal(t.l.length, SCOPE.N);
  const at = triggerOf(w);
  for (let i = 0; i < SCOPE.N; i += 17) {
    const j = Math.floor(at + i);
    const lo = Math.min(w[j], w[j + 1]) / 127;
    const hi = Math.max(w[j], w[j + 1]) / 127;
    assert.ok(t.l[i] >= lo - 1e-6 && t.l[i] <= hi + 1e-6, `sample ${i}`);
  }
  assert.ok(at + SCOPE.N <= SCOPE.HALF, 'the trace stays inside the window');
  assert.ok(SCOPE.SEARCH + SCOPE.N <= SCOPE.HALF, 'whatever the crossing, so it does');
});

// --- the scope: head, afterglow, fallback ----------------------------------------------------------

ok('the_afterglow_is_the_last_six_traces_fading_by_place_and_by_age', () => {
  const sc = new Scope();
  let now = 0;
  for (let k = 0; k < 10; k++) {
    sc.step(1 / 60, sine(50 + k * 3, k), now);
    now += 1 / 30;
  }
  const t = sc.traces();
  assert.equal(t.length, SCOPE.TRACES);
  assert.equal(SCOPE.TRACES, 6);
  assert.equal(t[0].weight, 1);
  for (let i = 1; i < t.length; i++) assert.ok(t[i].weight < t[i - 1].weight, `trace ${i} is fainter`);
  near(t[1].weight, SCOPE.FADE, 0.01, 'one place back, just demoted');
  near(t[2].weight, SCOPE.FADE ** 2 * Math.exp(-(1 / 30) / SCOPE.AGE_S), 0.01, 'two back, a frame old');
  // the music stops: nothing new, the afterglow dies away by age while the head holds
  const w = sc.last;
  for (let k = 0; k < 120; k++) { now += 1 / 60; sc.step(1 / 60, w, now); }
  assert.ok(sc.traces()[1].weight < 0.01, 'old traces are gone');
  assert.equal(sc.traces().length, SCOPE.TRACES, 'the count is the same');
});

ok('the_same_window_is_held_not_pushed_again_and_the_head_eases_toward_a_new_one', () => {
  const sc = new Scope();
  const a = sine(50, 0);
  const b = sine(31, 2, 0.3);
  sc.step(1 / 60, a, 0);
  const first = Float32Array.from(sc.head.l);
  assert.deepEqual([...first], [...traceOf(a).l], 'the first window is taken at once');
  for (let k = 1; k < 5; k++) sc.step(1 / 60, a, k / 60);
  assert.equal(sc.ghosts.length, 0, 'the same window is no new trace');
  assert.deepEqual([...sc.head.l], [...first], 'held');
  sc.step(1 / 60, b, 0.1);
  const target = traceOf(b).l;
  const moved = sc.head.l.some((v, i) => v !== first[i]);
  assert.ok(moved, 'it moved');
  assert.ok(sc.head.l.some((v, i) => Math.abs(v - target[i]) > 1e-3), 'not all the way in one draw');
  for (let k = 0; k < 20; k++) sc.step(1 / 60, b, 0.1 + k / 60);
  for (let i = 0; i < SCOPE.N; i++) near(sc.head.l[i], target[i], 0.01, `settled ${i}`);
  assert.equal(sc.ghosts.length, 1);
});

/** How bright the ribbon's brightest point is. */
const brightest = (ribbon) => { let top = 0; for (let i = 1; i < ribbon.aC.length; i += 3) top = Math.max(top, ribbon.aC[i]); return top; };

ok('with_no_window_no_line_is_drawn', () => {
  const sc = new Scope();
  const ribbon = createRibbon();
  for (let k = 0; k < 30; k++) sc.step(1 / 60, null, k / 60);
  assert.equal(sc.live, false);
  assert.equal(sc.shown, 0, 'nothing to show');
  for (const placement of PLACEMENTS) {
    layout(placement, sc.traces(), { cx: 0, cy: 0.1, r: 0.3, aspect: 1.6, height: 800, px: 1, level: 1, shown: sc.shown }, ribbon);
    assert.equal(brightest(ribbon), 0, `${placement}: no mark stands in the picture`);
  }
});

ok('a_window_brings_the_trace_in_and_when_none_comes_it_fades_in_its_last_shape', () => {
  const sc = new Scope();
  let now = 0;
  const run = (win, seconds) => { const out = []; for (let k = 0; k < seconds * 60; k++) { now += 1 / 60; sc.step(1 / 60, typeof win === 'function' ? win(k) : win, now); out.push(sc.shown); } return out; };
  const inward = run((k) => sine(52 + (k % 5), k), 0.8);
  assert.ok(inward[0] < 0.2 && inward.at(-1) > 0.95, 'it comes in, not at once');
  assert.ok(inward.every((v, i) => i === 0 || v >= inward[i - 1]), 'and only grows');
  const shape = () => Math.max(...sc.head.l.map(Math.abs));
  const was = shape();
  const half = run(null, 0.15);
  assert.ok(half.at(-1) > 0.1 && half.at(-1) < 0.9, `on its way out (${half.at(-1)})`);
  assert.ok(shape() > was * 0.5, 'it goes as the wave it was, never as a level line');
  const out = run(null, 1.2);
  assert.equal(out.at(-1), 0, 'and is gone');
  assert.ok(out.every((v, i) => i === 0 || v <= out[i - 1]));
  assert.equal(shape(), 0, 'then it holds nothing');
});

ok('a_silent_passage_draws_no_level_line_either', () => {
  const sc = new Scope();
  let now = 0;
  const run = (win, seconds) => { for (let k = 0; k < seconds * 60; k++) { now += 1 / 60; sc.step(1 / 60, win(k), now); } };
  run((k) => sine(52, k), 1);
  assert.ok(sc.shown > 0.95);
  run(() => new Int8Array(1024), 3.5);
  assert.equal(sc.live, true, 'windows still come');
  assert.equal(sc.shown, 0, 'and say nothing');
  run((k) => sine(52, k, 0.1), 1);
  assert.ok(sc.shown > 0.9, 'quiet music is not silence');
});

// --- the placements ------------------------------------------------------------------------------

const traceSet = () => {
  const sc = new Scope();
  for (let k = 0; k < 8; k++) sc.step(1 / 60, sine(52 + k, k * 0.7, 0.85, Math.PI / 2), k / 30);
  return sc;
};

ok('every_placement_stays_in_bounds_on_a_wide_and_a_narrow_screen', () => {
  const sc = traceSet();
  const ribbon = createRibbon();
  for (const aspect of [1.78, 1.0, 0.56]) {
    for (const [cx, cy, r] of [[0, 0.1, 0.3], [0.25, -0.1, 0.45], [-0.3, 0.2, 0.5], [0, 0, 0.12]]) {
      for (const placement of PLACEMENTS) {
        const s = layout(placement, sc.traces(), {
          cx, cy, r, aspect, height: 800, px: 1, t: 3.3, level: 0.6, gain: sc.gain, live: true, mix: 1,
        }, ribbon);
        const tag = `${placement} aspect ${aspect} at ${cx},${cy} r ${r}`;
        assert.equal(s.clipped, 0, `${tag}: nothing had to be clamped`);
        assert.ok(s.minX >= -1 && s.maxX <= 1 && s.minY >= -1 && s.maxY <= 1, tag);
        assert.ok(ribbon.aP.every(Number.isFinite) && ribbon.aC.every(Number.isFinite), tag);
        assert.ok(ribbon.aP.every((v) => Math.abs(v) <= 1.05), `${tag}: ribbon edges`);
        assert.ok(s.maxX - s.minX > 0.05 && s.maxY - s.minY > 0.01, `${tag}: it draws something`);
      }
    }
  }
});

ok('the_stereo_figure_never_clips_even_at_full_scale_in_antiphase_in_the_hero_corner', () => {
  const full = new Int8Array(1024);
  for (let i = 0; i < 512; i++) {
    const v = Math.sin(i / 9) > 0 ? 127 : -127;
    full[i] = v;
    full[512 + i] = -v;
  }
  const sc = new Scope();
  for (let k = 0; k < 8; k++) sc.step(1 / 60, k % 2 ? full : sine(40, k, 1, 0), k / 30);
  const ribbon = createRibbon();
  for (const aspect of [1.78, 1.0, 0.56]) {
    for (const [cx, cy, r] of [[0, 0.3, 0.5], [0.25, 0.3, 0.5], [-0.3, -0.3, 0.5], [0, 0, 0.3]]) {
      const s = layout('stereo', sc.traces(), {
        cx, cy, r, aspect, height: 800, px: 1, t: 1, level: 1, gain: SCOPE.MAX_GAIN, live: true, mix: 1,
      }, ribbon);
      assert.equal(s.clipped, 0, `aspect ${aspect} at ${cx},${cy} r ${r}: no flat top`);
    }
  }
});

ok('layout_and_traces_allocate_nothing_a_frame', () => {
  const sc = traceSet();
  const ribbon = createRibbon();
  const view = { cx: 0, cy: 0.1, r: 0.3, aspect: 1.6, height: 800, px: 1, gain: 1, live: true };
  const a = sc.traces();
  const stats = layout('ring', a, view, ribbon);
  assert.equal(sc.traces(), a, 'the same array');
  assert.equal(layout('stereo', a, view, ribbon), stats, 'the stats are the ribbon’s own');
  assert.equal(stats, ribbon.stats);
});

ok('layout_boxes_no_number_in_its_loops_a_builtin_call_or_a_destructured_array_would', () => {
  // in Chromium's V8, Math.hypot is a builtin call that boxes its two numbers and its result for each of
  // the 1536 points (~70 KiB a draw), and an array destructuring makes an iterator: the layout takes a
  // square root and reads the reach by index
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/scope.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function layout('), src.indexOf('\n}\n', src.indexOf('export function layout(')));
  assert.ok(body.length > 1000, 'the layout is found');
  assert.ok(!/Math\.hypot\(/.test(body), 'no Math.hypot in the layout');
  assert.ok(!/const \[/.test(body), 'no array destructuring in the layout');
  assert.ok(!/\?\? \[/.test(body), 'no array literal made per call');
  assert.ok(/Math\.sqrt\(dx \* dx \+ dy \* dy\)/.test(body), 'the stroke\'s length is a square root');
});

ok('above_the_sphere_the_trace_is_a_crown_of_its_size_that_goes_where_it_goes', () => {
  const ribbon = createRibbon();
  const still = new Scope().traces();
  const at = (cx, cy, r) => ({ ...layout('above', still, { cx, cy, r, aspect: 1.6, height: 800, px: 1, level: 0.5 }, ribbon) });
  const one = at(0, 0, 0.3);
  assert.ok(one.maxY - one.minY > 0.3 * 0.3, `even with no wave in it it is no level line (${one.maxY - one.minY})`);
  assert.ok(one.maxY > 0.3, 'over the sphere');
  assert.ok(Math.abs(one.minX + one.maxX) < 1e-3, 'round its middle');
  assert.ok((one.maxX - one.minX) * 1.6 < 0.3 * 3.2, 'no wider than the sphere needs');
  const small = at(0, 0, 0.15);
  near(small.maxX - small.minX, (one.maxX - one.minX) / 2, 1e-3, 'half the sphere, half the trace');
  const moved = at(-0.4, -0.2, 0.3);
  near(moved.minX - one.minX, -0.4, 1e-3, 'beside it');
  near(moved.maxY - one.maxY, -0.2, 1e-3, 'and below');
});

ok('a_sphere_far_away_has_a_trace_of_its_size_or_none', () => {
  const sc = traceSet();
  const ribbon = createRibbon();
  const view = { cx: 0, cy: 0, aspect: 1.6, height: 800, px: 1, level: 0.5 };
  for (const placement of ['above', 'ring', 'stereo', 'under']) {
    const far = layout(placement, sc.traces(), { ...view, r: 0.07 }, ribbon);
    assert.ok(far.maxX - far.minX < 0.07 * 4.5, `${placement}: no bigger than it (${far.maxX - far.minX})`);
    layout(placement, sc.traces(), { ...view, r: 0.02 }, ribbon);
    assert.equal(brightest(ribbon), 0, `${placement}: a dot in the distance wears none`);
  }
});

ok('the_placements_draw_apart_and_the_head_is_the_brightest', () => {
  const sc = traceSet();
  const ribbon = createRibbon();
  const sums = new Map();
  for (const placement of PLACEMENTS) {
    layout(placement, sc.traces(), {
      cx: 0, cy: 0.1, r: 0.3, aspect: 1.6, height: 800, px: 1, t: 1, level: 0.5, gain: 1, live: true,
    }, ribbon);
    sums.set(placement, Array.from(ribbon.aP.slice(0, 2 * SCOPE.N)).join());
    const head = ribbon.aC[(SCOPE.N / 2) * 2 * 3 + 1];
    const ghost = ribbon.aC[(SCOPE.LINES * SCOPE.N + SCOPE.N / 2) * 2 * 3 + 1];
    if (placement !== 'stereo') assert.ok(head > ghost, `${placement}: ${head} > ${ghost}`);
  }
  assert.equal(new Set(sums.values()).size, PLACEMENTS.length);
  // the sides draw two lines, the others one
  layout('sides', sc.traces(), { aspect: 1.6, height: 800, px: 1, live: true }, ribbon);
  const second = ribbon.aC[(SCOPE.N + 10) * 2 * 3 + 1];
  assert.ok(second > 0, 'the sides’ second line is drawn');
  layout('ring', sc.traces(), { aspect: 1.6, height: 800, px: 1, live: true, r: 0.3 }, ribbon);
  assert.equal(ribbon.aC[(SCOPE.N + 10) * 2 * 3 + 1], 0, 'the ring has no second line');
});

ok('the_stereo_figure_is_drawn_at_least_as_big_as_the_ring', () => {
  const sc = traceSet();
  const ribbon = createRibbon();
  for (const view of [
    { cx: 0, cy: 0.1, r: 0.3, aspect: 1.6 }, { cx: 0.2, cy: 0, r: 0.2, aspect: 1.0 },
    { cx: 0, cy: 0, r: 0.4, aspect: 1.78 },
  ]) {
    const full = { ...view, height: 800, px: 1, t: 0, level: 0.5, gain: sc.gain, live: true };
    const ring = { ...layout('ring', sc.traces(), full, ribbon) };
    const fig = { ...layout('stereo', sc.traces(), full, ribbon) };
    const size = (s) => Math.max(s.maxX - s.minX, s.maxY - s.minY);
    assert.ok(size(fig) >= size(ring) * 0.95, `stereo ${size(fig)} vs ring ${size(ring)} at ${JSON.stringify(view)}`);
    assert.ok(fig.r >= ring.r * 0.99 || size(fig) >= size(ring));
  }
  // quiet music still fills it: the display gain brings a weak window up
  const weak = new Scope();
  for (let k = 0; k < 8; k++) weak.step(1 / 60, sine(52, k * 0.7, 0.15, Math.PI / 2), k / 30);
  assert.ok(weak.gain > 2.5 && weak.gain <= SCOPE.MAX_GAIN);
  const loud = new Scope();
  loud.step(1 / 60, sine(52, 0, 1, 0), 0);
  assert.equal(loud.gain, 1);
});

ok('the_stereo_figure_of_a_nearly_mono_mix_is_an_open_figure_and_no_burnt_bar', () => {
  // music with a middle: three tones on both sides, a little of another only on the left
  const mix = (side) => (k) => {
    const w = new Int8Array(1024);
    for (let i = 0; i < 512; i++) {
      const mid = 0.5 * Math.sin(i / 19 + k) + 0.22 * Math.sin(i / 5.3 + k * 2) + 0.1 * Math.sin(i / 2.1 + k * 3);
      const own = side * Math.sin(i / 8.7 + k * 1.7);
      w[i] = Math.round(127 * (mid + own));
      w[512 + i] = Math.round(127 * (mid - own));
    }
    return w;
  };
  const ribbon = createRibbon();
  /** The figure's width over its height, and the light on its bright spots of 8 by 8 pixels, as a share of the spot. */
  const figure = (win, placement = 'stereo', r = 0.3) => {
    const sc = new Scope();
    for (let k = 0; k < 8; k++) sc.step(1 / 30, win(k), k / 30);
    const s = layout(placement, sc.traces(), { cx: 0, cy: 0, r, aspect: 1.6, height: 800, px: 1, level: 0.6, gain: sc.gain }, ribbon);
    const spots = new Map();
    const { aP, aC } = ribbon;
    for (let l = 0; l < SCOPE.TRACES * SCOPE.LINES; l++) {
      for (let i = 0; i < SCOPE.N - 1; i++) {
        const o = (l * SCOPE.N + i) * 2;
        const [x0, y0] = [(aP[o * 2] + aP[o * 2 + 2]) * 320, (aP[o * 2 + 1] + aP[o * 2 + 3]) * 200];
        const [x1, y1] = [(aP[o * 2 + 4] + aP[o * 2 + 6]) * 320, (aP[o * 2 + 5] + aP[o * 2 + 7]) * 200];
        const wide = Math.hypot((aP[o * 2] - aP[o * 2 + 2]) * 640, (aP[o * 2 + 1] - aP[o * 2 + 3]) * 400);
        for (let q = 0; q < 8; q++) {
          const at = `${Math.floor((x0 + (x1 - x0) * (q / 8)) / 8)},${Math.floor((y0 + (y1 - y0) * (q / 8)) / 8)}`;
          spots.set(at, (spots.get(at) ?? 0) + (aC[o * 3 + 1] * wide * Math.hypot(x1 - x0, y1 - y0)) / 8 / 64);
        }
      }
    }
    // the light of the brightest spots that make up a tenth of the figure
    const sorted = [...spots.values()].sort((p, q) => q - p);
    return { open: ((s.maxX - s.minX) * 1.6) / (s.maxY - s.minY), most: sorted[Math.floor(sorted.length / 10)] };
  };
  const ring = figure(mix(0.03), 'ring').most;
  for (const side of [0.01, 0.03, 0.1, 0.3]) {
    const one = figure(mix(side));
    if (side > 0.02) assert.ok(one.open > 0.3, `a side of ${side}: it is open (${one.open.toFixed(2)})`);
    assert.ok(one.most < ring * 1.6, `a side of ${side}: no spot burns (${one.most.toFixed(2)}, the ring's ${ring.toFixed(2)})`);
  }
  assert.ok(figure(mix(0.03), 'stereo', 0.13).most < ring * 1.6, `nor on a small sphere (${figure(mix(0.03), 'stereo', 0.13).most.toFixed(2)})`);
  assert.ok(figure(mix(0)).most < ring * 1.6, 'one wave on both sides is a line, and a dim one');
  assert.ok(figure(mix(0.3)).most > ring * 0.25, 'an open one is there to be seen');
});

ok('a_change_of_placement_fades_out_switches_and_fades_in', () => {
  const s = { shown: null, mix: 1 };
  fadePlacement(s, 'ring', 0.016);
  assert.deepEqual(s, { shown: 'ring', mix: 1 }, 'the first is taken at once');
  const seen = [];
  for (let i = 0; i < 80; i++) { fadePlacement(s, 'sides', 1 / 60); seen.push([s.shown, s.mix]); }
  assert.ok(seen.some(([p]) => p === 'ring') && seen.some(([p]) => p === 'sides'));
  const at = seen.findIndex(([p]) => p === 'sides');
  assert.ok(seen.slice(0, at).every(([, m], i, a) => i === 0 || m <= a[i - 1][1]), 'out');
  assert.equal(seen[at][1], 0, 'switched at nothing');
  assert.equal(s.mix, 1, 'and back in');
});

// --- the director's pick ----------------------------------------------------------------------------

ok('the_pick_is_pure_from_its_inputs_and_follows_the_section_and_the_music', () => {
  const input = { seed: 12.5, section: 'drop', count: 3, width: 0.5, prev: null };
  assert.equal(placementOf(input), placementOf({ ...input }));
  assert.ok(PLACEMENTS.includes(placementOf(input)));
  const picks = new Set();
  for (let seed = 0; seed < 200; seed++) picks.add(placementOf({ ...input, seed }));
  assert.equal(picks.size, PLACEMENTS.length, 'every placement comes up for some seed');
  for (let seed = 0; seed < 100; seed++) {
    assert.notEqual(placementOf({ ...input, seed, prev: 'ring' }), 'ring', 'not the one before');
  }
  const count = (width) => {
    let k = 0;
    for (let seed = 0; seed < 400; seed++) if (placementOf({ ...input, seed, width }) === 'stereo') k++;
    return k;
  };
  assert.ok(count(0.02) < count(0.5) / 2, 'a mono mix rarely draws the figure');
  assert.notEqual(
    Array.from({ length: 50 }, (_, c) => placementOf({ ...input, section: 'intro', count: c })).join(),
    Array.from({ length: 50 }, (_, c) => placementOf({ ...input, section: 'drop', count: c })).join(),
    'the section weighs in',
  );
});

ok('the_director_holds_the_pick_for_a_section_and_repeats_for_the_same_seed', () => {
  const run = (seed) => {
    const d = createDirector();
    d.state.seed = seed;
    const picks = [];
    const values = { loud: 0.1, flux: 0, width: 0.5 };
    for (let i = 0; i < 60; i++) {
      d.step(0.1, { frame: null, raw: { bass: 0, mid: 0, high: 0 }, values, now: i * 100, offsetMs: 0 });
      picks.push(d.state.scope);
    }
    for (let i = 60; i < 160; i++) {
      d.step(0.1, {
        frame: null, raw: { bass: 0, mid: 0, high: 0 }, values: { ...values, loud: 0.8 }, now: i * 100, offsetMs: 0,
      });
      picks.push(d.state.scope);
    }
    return { picks, sections: d.state.sections };
  };
  const a = run(7.5);
  assert.deepEqual(a, run(7.5), 'the same seed and music, the same picks');
  assert.ok(PLACEMENTS.includes(a.picks[0]));
  assert.ok(a.picks.slice(0, 55).every((p) => p === a.picks[0]), 'held while the section holds');
  assert.ok(a.sections >= 1, 'the drop is a section');
  const other = new Set();
  for (let s = 0; s < 40; s++) other.add(run(s + 0.5).picks[0]);
  assert.ok(other.size > 1, 'seeds differ');
});

ok('the_debug_switch_forces_a_placement_and_the_readout_says_so', () => {
  for (const p of PLACEMENTS) assert.equal(debugOf(`?vg-debug=scope-${p}`).scope, p);
  assert.equal(debugOf('?vg-debug=nosky,scope-ring').scope, 'ring');
  assert.ok(debugOf('?vg-debug=nosky,scope-ring').off.has('sky'));
  assert.equal(debugOf('?vg-debug').scope, null);
  assert.deepEqual(debugOf('?vg-debug=scope-ring').unknown, []);
  assert.deepEqual(debugOf('?vg-debug=scope-wide').unknown, ['scope-wide']);
  const lines = readoutLines({ perf: null, fps: 0, canvas: [1, 1], dpr: '1', switches: [], scope: 'ring' });
  assert.ok(lines.includes('scope: ring (forced)'));
});

// --- the live wave reaches the scope through the feed ---------------------------------------------

ok('a_running_capture_with_two_frames_of_different_w_makes_a_live_scope_with_a_head_and_a_ghost', () => {
  const feed = createFeed();
  const page = JSON.parse(readFileSync(new URL('./fixtures/voidgarden-pages.json', import.meta.url))).pages.base;
  feed.hello(1000, 0);
  feed.capture({ capture: 'running', sink: 'null', why: null });
  const a = sine(110, 0.4, 0.7);
  const b = sine(80, 1.9, 0.5);
  feed.push(wire(a, { t: 1033 }), 33);
  let s = feed.step(0.033, 33, { page });
  assert.equal(s.running, true);
  assert.equal(s.scope.live, true, 'the first frame’s window is live');
  const head = s.scope.traces[0];
  assert.ok(head.l.some((v) => Math.abs(v) > 0.2), 'the head is not flat');
  assert.equal(s.scope.traces.length, 1, 'no ghost yet');
  feed.push(wire(b, { t: 1066 }), 66);
  s = feed.step(0.033, 66, { page });
  assert.equal(s.scope.live, true);
  assert.equal(s.scope.traces.length, 2, 'the head and one ghost after the second frame');
  assert.ok(s.scope.traces[0].l.some((v) => Math.abs(v) > 0.05), 'the head is not flat');
  assert.ok(s.scope.traces[1].l.some((v) => Math.abs(v) > 0.2), 'the ghost is the first window');
  assert.ok(s.scope.traces[1].weight > 0.3 && s.scope.traces[1].weight < 1);
  // the capture stopping empties the scope's input: no window, no live
  feed.capture({ capture: 'unavailable', sink: null, why: 'gone' });
  s = feed.step(0.033, 99, { page });
  assert.equal(s.scope.live, false);
});

// --- the fixture --------------------------------------------------------------------------------------

ok('stills_draw_the_scope_from_a_fixed_recorded_window', () => {
  const a = fixtureView();
  const b = fixtureView();
  assert.equal(a.traces.length, SCOPE.TRACES);
  assert.deepEqual(a.traces.map((t) => [...t.l]), b.traces.map((t) => [...t.l]), 'the same every call');
  assert.equal(a.live, true);
  assert.equal(a.shown, 1, 'wholly there');
  assert.ok(a.traces[0].l.some((v) => Math.abs(v) > 0.05), 'a real picture, not a flat line');
});

// --- the streams ----------------------------------------------------------------------------------

await okAsync('the_wave_stream_opens_only_while_held_and_the_other_themes_stay_on_the_plain_one', async () => {
  const p = page('<div id="theme"></div><div id="toasts"></div>');
  globalThis.window = p.window;
  globalThis.document = p.document;
  const urls = [];
  p.window.EventSource = class {
    static CLOSED = 2;
    constructor(url) { this.url = url; this.readyState = 1; urls.push(url); }
    addEventListener() {}
    close() {}
  };
  p.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  p.window.fetch = async () => ({ status: 200, ok: true, json: async () => ({}) });
  const core = createCore({
    page: {
      v: 1, viewer: { guest: false, writes: true }, fleet: { devices: [], hops: [] }, shown: 'A',
      device: null, followed: {}, card: null, host: null, strip: null,
    },
    themes: [],
    window: p.window,
  });
  assert.deepEqual(urls, [], 'nothing opens before a holder asks');
  assert.notEqual(core.analysisWave, core.analysis);
  const plain = core.analysis.open({});
  assert.deepEqual(urls, ['api/v1/host/frames'], 'a theme holding the plain stream asks for no wave');
  assert.equal(core.analysisWave.holders, 0);
  plain.close();
  const wave = core.analysisWave.open({});
  assert.deepEqual(urls, ['api/v1/host/frames', 'api/v1/host/frames?with=wave']);
  assert.equal(core.analysis.holders, 0, 'the plain one stays shut while the wave one is held');
  wave.close();
  assert.equal(core.analysisWave.holders, 0);
});

ok('through_the_feed_frames_without_w_never_show_a_trace', () => {
  const page = JSON.parse(readFileSync(new URL('./fixtures/voidgarden-pages.json', import.meta.url))).pages.base;
  /** The most that is shown of the trace over 3 s, the frames carrying the window `w` or none. */
  const shown = (w) => {
    const feed = createFeed();
    feed.hello(1000, 0);
    feed.capture({ capture: 'running', sink: 'null', why: null });
    let top = 0;
    for (let i = 1; i <= 90; i++) {
      feed.push(wire(w, { t: 1000 + i * 33 }), i * 33);
      const s = feed.step(0.033, i * 33, { page });
      assert.equal(s.placement, s.director.scope, 'the director’s pick stands');
      top = Math.max(top, s.scope.shown);
    }
    return top;
  };
  assert.equal(shown(null), 0, 'a guest’s page has no line in its picture');
  assert.ok(shown(sine(110, 0.4, 0.7)) > 0.95);
});

console.log(`voidgarden-scope: ${n} passed`);
