/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hero's oscilloscope, without a canvas or a GPU: the sound's own window (the frame's `w`,
// 512 signed bytes a channel, ~42.7 ms, the capture averaged in fours) triggered on a rising zero
// crossing, held and eased between frames, an afterglow of the last traces, and where on the
// screen the trace is drawn (five placements, all but the sides' at the sphere and of its size). Pure: the time is passed in,
// nothing is random, the same input gives the same numbers. No sample is ever made up: a trace is the window's own samples (a
// crossing's place is found between two of them), and without a sound to draw (no window, or a silent one) there is no trace.
//
//   triggerOf(win)            where the left channel rises through zero (after it has been below
//                             `-HYST`) in the first `SEARCH` samples, as a place between samples
//                             (0 when it does not: only then does the trace free-run). The window
//                             is 42.7 ms, so a tone down to about 48 Hz has a crossing in the
//                             first half and stands still; a lower one free-runs
//   traceOf(win, out)         the window's two channels from that place, `SCOPE.N` samples each, as
//                             -1..1: `out` is `{ l, r }` (new by default); returns `out`
//   new Scope()               `step(dt, win, now)` takes the window the model holds (the same
//                             object until a frame brings a new one); `traces()` the head and its
//                             afterglow as `[{ l, r, weight }]`; `gain`, `live`, and `shown`, 0..1, how much of it is drawn
//   placementOf(input)        the director's pick: `{ seed, section, count, width, prev }`
//   fadePlacement(state, want, dt)   the change of placement: out, switch, in
//   layout(placement, traces, view, out)   the ribbon's vertices (see there)
//   createRibbon()            the buffers and the index of the ribbon mesh
//   SCOPE, PLACEMENTS         the numbers and the placements' names

import { hashStr, mulberry } from './rng.js';
import { clamp, sst as smooth } from './num.js';

export const SCOPE = Object.freeze({
  /** Samples drawn of a channel, from the trigger: 256 is 21 ms, two periods at 100 Hz. */
  N: 256,
  /** Samples a channel of the window has (12 kHz, 42.7 ms). */
  HALF: 512,
  /** The trigger looks for the crossing in the first this many samples (the window's first half,
   * so the trace after it ends inside the window). */
  SEARCH: 256,
  /** The trigger arms below this many bytes under zero (of 127): a crossing is a rise through
   * zero from below it, so noise round zero does not fire it. */
  HYST: 3,
  /** Traces on the screen: the head and its afterglow. */
  TRACES: 6,
  /** Lines a placement draws (the sides draw two). */
  LINES: 2,
  /** How fast the head follows a new window, seconds. */
  EASE_S: 0.022,
  /** What each older trace keeps of the one before, and how fast an old trace fades with time. */
  FADE: 0.6,
  AGE_S: 0.4,
  /** The display gain: it brings the window's peak (kept 2 s) to about `AIM`, within 1 and `MAX_GAIN`. */
  AIM: 0.8,
  MAX_GAIN: 3,
  PEAK_FALL_S: 2,
  /** A window this old is no longer live, seconds. */
  LIVE_S: 0.5,
  /** The change of placement takes this long each way, seconds. */
  SWITCH_S: 0.35,
  /** The trace comes in and goes in this long, seconds; it is there for a peak over `HEARD[1]` and not under `HEARD[0]`. */
  SHOW_S: 0.4,
  HEARD: Object.freeze([0.012, 0.05]),
  /** The stereo figure is opened to at least this share of its height (its width is what the two sides differ by, and most mixes
   * differ by little), by at most `SIDE_GAIN`; one that stays narrower has its light down with its width, to `NARROW`. */
  OPEN: 0.5,
  SIDE_GAIN: 12,
  NARROW: 0.12,
  /** The sphere's radius on screen (clip y units) under which its trace starts to go, and at which there is none. */
  FAR: Object.freeze([0.1, 0.035]),
});

export const PLACEMENTS = Object.freeze(['above', 'ring', 'stereo', 'under', 'sides']);

const mix01 = (a, b, x) => a + (b - a) * clamp(x);

/** The window's sample at the place `pos` of the channel starting at `base`, between two samples. */
function sampleAt(win, base, pos) {
  const p = clamp(pos, 0, SCOPE.HALF - 1);
  const i = Math.min(SCOPE.HALF - 2, Math.floor(p));
  const f = p - i;
  return (win[base + i] * (1 - f) + win[base + i + 1] * f) / 127;
}

export function triggerOf(win) {
  let armed = false;
  for (let i = 1; i < SCOPE.SEARCH; i++) {
    const a = win[i - 1];
    const b = win[i];
    if (a < -SCOPE.HYST) armed = true;
    if (armed && a < 0 && b >= 0) return i - 1 + (-a) / (b - a);
  }
  return 0;
}

export function traceOf(win, out = { l: new Float32Array(SCOPE.N), r: new Float32Array(SCOPE.N) }) {
  const at = triggerOf(win);
  for (let i = 0; i < SCOPE.N; i++) {
    out.l[i] = clamp(sampleAt(win, 0, at + i), -1, 1);
    out.r[i] = clamp(sampleAt(win, SCOPE.HALF, at + i), -1, 1);
  }
  return out;
}

const blank = () => ({ l: new Float32Array(SCOPE.N), r: new Float32Array(SCOPE.N) });

export class Scope {
  constructor() {
    this.head = blank();
    this.target = blank();
    this.ghosts = [];
    this.spare = [];
    this.last = null;
    this.lastAt = -Infinity;
    this.now = 0;
    this.gain = 1;
    this.peak = 0;
    this.live = false;
    this.seen = false;
    this.shown = 0;
    // the traces() result, rewritten in place each call
    this.out = [];
    this.pool = Array.from({ length: SCOPE.TRACES }, () => ({ l: null, r: null, weight: 0, age: 0 }));
  }

  /** One draw of `dt` seconds at time `now`: `win` is the model's window (Int8Array(1024) or null). A
   * window that is not the one before is new: the head goes into the afterglow and eases toward it
   * (the first one is taken at once). With none the trace keeps its shape while it goes, and then holds nothing. */
  step(dt, win, now) {
    this.now = now;
    if (win && win !== this.last) {
      this.last = win;
      this.lastAt = now;
      traceOf(win, this.target);
      if (!this.seen) {
        this.head.l.set(this.target.l);
        this.head.r.set(this.target.r);
        this.seen = true;
      } else {
        const g = this.spare.pop() ?? { ...blank(), at: 0 };
        g.l.set(this.head.l);
        g.r.set(this.head.r);
        g.at = now;
        this.ghosts.unshift(g);
        while (this.ghosts.length > SCOPE.TRACES - 1) this.spare.push(this.ghosts.pop());
      }
    } else if (!win) {
      this.last = null;
    }
    this.live = Boolean(win) && now - this.lastAt < SCOPE.LIVE_S;
    const k = 1 - Math.exp(-Math.max(0, dt) / SCOPE.EASE_S);
    let top = 0;
    for (let i = 0; i < SCOPE.N; i++) {
      this.head.l[i] += (this.target.l[i] - this.head.l[i]) * k;
      this.head.r[i] += (this.target.r[i] - this.head.r[i]) * k;
      top = Math.max(top, Math.abs(this.target.l[i]), Math.abs(this.target.r[i]));
    }
    this.peak = Math.max(top, this.peak - Math.max(0, dt) / SCOPE.PEAK_FALL_S);
    this.gain = clamp(SCOPE.AIM / Math.max(this.peak, 1e-3), 1, SCOPE.MAX_GAIN);
    const want = this.live ? smooth(SCOPE.HEARD[0], SCOPE.HEARD[1], this.peak) : 0;
    const by = Math.max(0, dt) / SCOPE.SHOW_S;
    this.shown = want > this.shown ? Math.min(want, this.shown + by) : Math.max(want, this.shown - by);
    if (!win && this.shown === 0 && this.seen) this.clear();
  }

  /** Holds no sound any more: the next window is taken at once. */
  clear() {
    for (const t of [this.head, this.target]) { t.l.fill(0); t.r.fill(0); }
    while (this.ghosts.length) this.spare.push(this.ghosts.pop());
    this.seen = false;
    this.peak = 0;
  }

  /** The head, then the afterglow newest first, each with its weight (0 to 1): the head's is 1, an
   * older one's falls by `FADE` for each place back and with its age. The array and its entries are
   * the scope's own and are rewritten by the next call (nothing is allocated). */
  traces() {
    const { out, pool } = this;
    const head = pool[0];
    head.l = this.head.l;
    head.r = this.head.r;
    head.weight = 1;
    head.age = 0;
    out.length = 1;
    out[0] = head;
    for (let i = 0; i < this.ghosts.length; i++) {
      const g = this.ghosts[i];
      const e = pool[i + 1];
      const age = Math.max(0, this.now - g.at);
      e.l = g.l;
      e.r = g.r;
      e.weight = SCOPE.FADE ** (i + 1) * Math.exp(-age / SCOPE.AGE_S);
      e.age = age;
      out[i + 1] = e;
    }
    return out;
  }
}

/** How likely each placement is in each section, before the music's say. */
const LIKE = Object.freeze({
  intro: { above: 3, ring: 1, stereo: 0.5, under: 2, sides: 1 },
  build: { above: 1, ring: 2, stereo: 1.5, under: 1, sides: 3 },
  drop: { above: 1, ring: 3, stereo: 3, under: 1, sides: 2 },
  break: { above: 2, ring: 1, stereo: 1, under: 3, sides: 1 },
});

/**
 * The placement for a section: from the track's seed, the section and how many sections there have
 * been, and the stereo width (0 mono .. 1; a narrow mix draws the figure rarely). `prev` is the
 * one before, which is not picked again. Pure.
 */
export function placementOf({
  seed = 0, section = 'intro', count = 0, width = 0.5, prev = null,
}) {
  const like = LIKE[section] ?? LIKE.build;
  const rng = mulberry(hashStr(`scope:${seed}:${section}:${count}`));
  const weights = PLACEMENTS.map((name) => {
    if (name === prev) return 0;
    return like[name] * (name === 'stereo' && width < 0.12 ? 0.2 : 1);
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let x = rng() * total;
  for (let i = 0; i < PLACEMENTS.length; i++) {
    x -= weights[i];
    if (x < 0) return PLACEMENTS[i];
  }
  return PLACEMENTS[0];
}

/** One step of the change of placement over `dt` seconds: `state` is `{ shown, mix }` (null `shown`
 * takes `want` at once). The shown one fades out, the next takes its place, fades in. */
export function fadePlacement(state, want, dt) {
  if (state.shown === null || state.shown === undefined) {
    state.shown = want;
    state.mix = 1;
  } else if (state.shown !== want) {
    state.mix -= dt / SCOPE.SWITCH_S;
    if (state.mix <= 0) {
      state.shown = want;
      state.mix = 0;
    }
  } else {
    state.mix = Math.min(1, state.mix + dt / SCOPE.SWITCH_S);
  }
  return state;
}

/** How far each placement reaches from the hero, across and up and down, in radii. The stereo figure
 * is (|a| + |b|) * 1.1 r at most 2.2 r at full scale, so it never has to clamp. */
const REACH = Object.freeze({
  ring: [1.25, 1.25], stereo: [2.2, 2.2], under: [1.9, 0.8], above: [1.45, 1.75], sides: [0, 0],
});

const NO_REACH = Object.freeze([0, 0]);

const VERTS = SCOPE.TRACES * SCOPE.LINES * SCOPE.N * 2;

/** The ribbon mesh's numbers: `aP` the clip position and `aC` (tone, alpha, side) of each vertex,
 * and the index (a quad between two points of a line). */
export function createRibbon() {
  const index = [];
  for (let l = 0; l < SCOPE.TRACES * SCOPE.LINES; l++) {
    for (let i = 0; i < SCOPE.N - 1; i++) {
      const o = (l * SCOPE.N + i) * 2;
      index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
  }
  return {
    stats: {
      minX: 0, maxX: 0, minY: 0, maxY: 0, clipped: 0, r: 0,
    },
    aP: new Float32Array(VERTS * 2),
    aC: new Float32Array(VERTS * 3),
    index: new Uint32Array(index),
    count: VERTS,
  };
}

const LIMIT = 0.98;

/** `v` held within `bound`, counting a clamp in `put.stats`. */
function put(v, bound) {
  if (v > bound) { put.stats.clipped++; return bound; }
  if (v < -bound) { put.stats.clipped++; return -bound; }
  return v;
}

/** One line's points, reused by every `layout`. */
const SCRATCH = {
  xs: new Float32Array(SCOPE.N),
  ys: new Float32Array(SCOPE.N),
  tone: new Float32Array(SCOPE.N),
  edge: new Float32Array(SCOPE.N),
};

/**
 * Fill `out` (createRibbon) with the ribbon of `traces` drawn in `placement`. `view`: `cx`, `cy` the
 * hero's place in clip units, `r` its radius on screen (clip y units), `aspect` the canvas's width
 * over its height, `height` its height in pixels, `px` the pixel scale, `t` seconds, `level` 0..1,
 * `gain` the display gain, `shown` 0..1 how much of the trace is there (`Scope`), `mix` 0..1 the placement's fade.
 * Returns `out.stats`, `{ minX, maxX, minY, maxY, clipped, r }` (rewritten by each call; copy it to
 * keep it): the reach of the points and how many had to be clamped into the screen. Nothing is
 * allocated.
 */
export function layout(placement, traces, view, out) {
  const {
    cx = 0, cy = 0, aspect = 1.6, height = 800, px = 1, t = 0, level = 0, gain = 1, shown = 1, mix = 1,
  } = view;
  const reach = REACH[placement] ?? NO_REACH;
  const rx = reach[0];
  const ry = reach[1];
  const size = view.r ?? 0.3;
  let r = clamp(size, 0.05, 0.5);
  if (rx) r = Math.min(r, ((LIMIT - Math.abs(cx)) * aspect) / rx);
  if (ry) r = Math.min(r, (LIMIT - Math.abs(cy)) / ry);
  r = Math.max(r, 0.05);
  const resX = height * aspect;
  const { stats } = out;
  stats.minX = Infinity;
  stats.maxX = -Infinity;
  stats.minY = Infinity;
  stats.maxY = -Infinity;
  stats.clipped = 0;
  stats.r = r;
  // (the sides stand at the screen's own edges: they have no sphere to be far from)
  const there = shown * mix * (rx ? smooth(SCOPE.FAR[1], SCOPE.FAR[0], size) : 1);
  const N = SCOPE.N;
  const { xs, ys, tone, edge } = SCRATCH;
  const lines = placement === 'sides' ? 2 : 1;
  out.aP.fill(0);
  out.aC.fill(0);

  put.stats = stats;
  // the stroke is drawn finer round a small sphere, as the sphere's own wires are
  const thick = rx ? clamp(r / 0.28, 0.45, 1) : 1;
  // the stereo figure's own display gain across, and its light
  let across = 1;
  let spread = 1;
  if (placement === 'stereo') {
    let mid = 1e-4;
    let side = 1e-5;
    for (let g = 0; g < SCOPE.TRACES && g < traces.length; g++) {
      const { l, r: right } = traces[g];
      for (let i = 0; i < N; i++) {
        mid = Math.max(mid, Math.abs(l[i] + right[i]));
        side = Math.max(side, Math.abs(l[i] - right[i]));
      }
    }
    across = clamp((SCOPE.OPEN * mid) / side, 1, SCOPE.SIDE_GAIN);
    spread = mix01(SCOPE.NARROW, 1, (across * side) / (SCOPE.OPEN * mid));
  }

  for (let g = 0; g < SCOPE.TRACES; g++) {
    const trace = traces[g];
    for (let line = 0; line < SCOPE.LINES; line++) {
      const base = (g * SCOPE.LINES + line) * N * 2;
      if (!trace || line >= lines) continue;
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        const a = clamp(trace.l[i] * gain, -1, 1);
        const b = clamp(trace.r[i] * gain, -1, 1);
        let x;
        let y;
        let e = smooth(0, 0.14, u) * smooth(1, 0.86, u);
        let v = a;
        if (placement === 'above') {
          const ang = Math.PI * (0.84 - 0.68 * u);
          const rr = r * (1.34 + a * 0.36 * (0.6 + 0.4 * level) * e);
          x = cx + (Math.cos(ang) * rr) / aspect;
          y = cy + Math.sin(ang) * rr;
        } else if (placement === 'ring') {
          const ang = u * Math.PI * 2 - Math.PI / 2;
          e = 1;
          const rr = r + a * 0.22 * r * smooth(0, 0.1, u) * smooth(1, 0.9, u);
          x = cx + (Math.cos(ang) * rr) / aspect;
          y = cy + Math.sin(ang) * rr;
        } else if (placement === 'stereo') {
          const s = r * 2.2 * 0.5;
          x = cx + ((a - b) * across * s) / aspect;
          y = cy + (a + b) * s;
          v = (Math.abs(a) + Math.abs(b)) * 0.7;
          e = smooth(0, 0.08, u) * smooth(1, 0.92, u);
        } else if (placement === 'under') {
          const ang = Math.PI * (0.15 + 0.7 * u) + t * 0.6;
          const rr = r * 1.05 + a * 0.2 * r;
          x = cx + (Math.cos(ang) * rr * 1.5) / aspect;
          y = cy - 0.2 * r - Math.sin(ang) * rr * 0.45;
        } else {
          const side = line === 0 ? -1 : 1;
          const c = side < 0 ? a : b;
          v = c;
          x = side * (0.86 + c * 0.09);
          y = -0.9 + u * 1.8 + (trace.age ?? 0) * 0.3;
        }
        xs[i] = put(x, LIMIT);
        ys[i] = put(y, LIMIT);
        stats.minX = Math.min(stats.minX, xs[i]);
        stats.maxX = Math.max(stats.maxX, xs[i]);
        stats.minY = Math.min(stats.minY, ys[i]);
        stats.maxY = Math.max(stats.maxY, ys[i]);
        tone[i] = clamp(0.5 + 0.5 * v);
        edge[i] = e;
      }
      const hw = (g === 0 ? 5 : 3.5) * px * thick;
      for (let i = 0; i < N; i++) {
        const i0 = Math.max(0, i - 1);
        const i1 = Math.min(N - 1, i + 1);
        let dx = (xs[i1] - xs[i0]) * resX;
        let dy = (ys[i1] - ys[i0]) * height;
        // a square root, not Math.hypot: the builtin call boxes its numbers, three for each point
        const len = Math.sqrt(dx * dx + dy * dy) + 1e-5;
        dx /= len;
        dy /= len;
        const ox = (-dy * hw * 2) / resX;
        const oy = (dx * hw * 2) / height;
        // where the figure turns back on itself in a small place its light would pile up: a short step carries less
        const step = placement === 'stereo' ? spread * 0.8 * Math.min(1, 0.06 + len / (hw * 6)) : 1;
        const alpha = trace.weight * edge[i] * there * step;
        for (let s = 0; s < 2; s++) {
          const side = s ? 1 : -1;
          const vtx = base + i * 2 + s;
          out.aP[vtx * 2] = xs[i] + ox * side;
          out.aP[vtx * 2 + 1] = ys[i] + oy * side;
          out.aC[vtx * 3] = tone[i];
          out.aC[vtx * 3 + 1] = alpha;
          out.aC[vtx * 3 + 2] = side;
        }
      }
    }
  }
  if (stats.minX === Infinity) {
    stats.minX = 0;
    stats.maxX = 0;
    stats.minY = 0;
    stats.maxY = 0;
  }
  return stats;
}
