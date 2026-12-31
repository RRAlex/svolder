/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The side data bands: the Ikeda field drawn in a few rectangles at the picture's sides, by the barcode accent (a hat in
// a drop) and by the lens shape `strips`. Pure: a band's form, side, height and morph come from a seed and from how far
// into its life it is, never from a clock of its own.
//
//   FORMS                      the four forms: a thin band, a split pair, a sweep (a band travelling across) and a
//                              beat column (a column that steps to a new place and height on each beat event)
//   bandsAt(out, o, s, life, w, beat, spark)
//                              writes two rectangles at out[o..o+7] (`[ax, ay, hx, hy]` each): the anchors ax, ay in
//                              [0, 1] put a rectangle's centre at ax * aspect + (1 - 2 ax) * hx across and
//                              ay + (1 - 2 ay) * hy up (screen heights, y up), so 0 and 1 sit flush to an edge; hx and
//                              hy are the half sizes in heights, a negative hx is no rectangle. `s` in [0, 1) is the
//                              appearance's seed, `life` in [0, 1] how far through it the band is, `w` the base width
//                              in heights, `beat` the beat events counted since it began, `spark` the hats' sparkle
//   sideOf(s), girthOf(s)       the side an appearance stands on (0 left, 1 right), and how wide it is, in base widths
//   bandsSdf(x, y, p)          the signed distance (heights, negative inside) of a lens `strips` shape at (x, y), y up
//   playAt(out, h, no, look, amp, edge)   the rectangles of a rhythm passage's cue (vj/rhythm.js), written at out[0..7]
//   `edge` (of both)           in a drop's first beats the scene has the picture (vj/drop-room.js `clear`): a band that would travel, step,
//                              turn or stand inside it lies on the edge it belongs to, and one that began so stays so to its end
//   createBands()              the music's side of it: counts beat events (the beat column's steps) and hat sparkle,
//                              and fills the rectangles the shader reads
//   STRIPS_SHAPE, BARCODE_W    the strips' number in SHAPES, the barcode accent's base width

import { draw } from '../vj/rhythm.js';
import { clamp, sst as smooth } from '../num.js';
import { churn } from '../rng.js';

export const FORMS = Object.freeze(['thin', 'pair', 'sweep', 'beat']);
export const STRIPS_SHAPE = 7;
export const BARCODE_W = 0.058;
/** The share of appearances whose band turns from a column into a bar (or back) during its life. */
export const SWAP_SHARE = 0.4;
/** How much of its size a turning band gives up at the middle of the turn (half), so the pivot reads as a fold into the
 * corner and the mid-turn rectangle never stands as a block: the turn's peak is a quarter of the area it would be. */
const TURN_FOLD = 0.5;
const PHI = 0.61803398875;
const LENS_RATE = 0.9;
/** A lens's bands are wider than the accent's (its `r` times this) and at least this tall (half height, in heights). */
export const LENS_W = 1.5;
export const LENS_TALL = 0.3;

/** A number in [0, 1) from the seed `s` and a stream index `i`. */
function unit(s, i) {
  return (churn(Math.imul((s * 4294967296) >>> 0, 0x9E3779B1) ^ Math.imul(i + 1, 0x85EBCA6B)) >>> 0) / 4294967296;
}

/** A seed whose appearance has form `f` and turns (`turn`) or stays what it is (for a word that holds one). */
export function seedOfForm(f, turn = false) {
  for (let i = 1; ; i++) {
    const s = (i * PHI) % 1;
    if (formOf(s) === f && turns(s) === turn) return s;
  }
}

/** Whether the appearance seeded `s` turns from a column into a bar (or back) during its life. */
export const turns = (s) => unit(s, 6) < SWAP_SHARE;

/** The side of the picture the appearance seeded `s` stands at (0 left, 1 right), and how wide it is, in base widths. */
export const sideOf = (s) => (unit(s, 1) < 0.5 ? 0 : 1);
export const girthOf = (s) => 0.7 + 0.9 * unit(s, 2);

/** The form of the appearance seeded `s`. */
export const formOf = (s) => Math.min(3, Math.floor(unit(s, 0) * 4));

/** One rectangle at out[o..o+3]: a column `[ax, ay, a, b]` grown by `m` (a grows and b shrinks, or the reverse) and
 * turned into a bar by `k` in [0, 1]. The widths are capped at 0.2 (a column stays slim) and the heights at 0.5 (the
 * frame's height); the bar is 1.8 times as long as the column is tall, at most 0.85 (about 95 % of a 16:9 width). A
 * turn pivots at a corner: the first half slides the column along its edge to the corner at the side's edge, the second
 * half slides the bar from that corner to where the turn ends (`ay` across), so a turning band never leaves its edge. */
function put(out, o, ax, ay, a, b, m, k) {
  const wide = Math.min(0.2, a * Math.exp(m));
  const tall = Math.min(0.5, b * Math.exp(-m));
  const bar = Math.min(0.85, 1.8 * tall);
  const corner = ax < 0.5 ? 0 : 1;
  const k1 = smooth(0, 0.5, k);
  const k2 = smooth(0.5, 1, k);
  out[o] = ax + (ay - ax) * k2;
  out[o + 1] = ay + (corner - ay) * k1 + (ax - corner) * k2;
  const fold = 1 - TURN_FOLD * Math.sin(Math.PI * k);
  out[o + 2] = (wide + (bar - wide) * k) * fold;
  out[o + 3] = (tall + (wide - tall) * k) * fold;
}

const off = (out, o) => {
  out[o] = 0; out[o + 1] = 0; out[o + 2] = -1; out[o + 3] = -1;
};
/** What stands when no band is running (nothing shows then; a strength held by hand draws the plain strips): a full-height
 * strip at each side. */
export function idle(out, o) {
  out[o] = 0; out[o + 1] = 0.5; out[o + 2] = BARCODE_W / 2; out[o + 3] = 0.5;
  out[o + 4] = 1; out[o + 5] = 0.5; out[o + 6] = BARCODE_W / 2; out[o + 7] = 0.5;
}

export function bandsAt(out, o, s, life, w, beat = 0, spark = 0, tall = 0.16, edge = false) {
  const form = formOf(s);
  const side = sideOf(s);
  let a = 0.5 * w * girthOf(s) * (1 + 0.6 * spark);
  let b = tall + (0.5 - tall) * unit(s, 3);
  let ay = unit(s, 4);
  const dir = unit(s, 5) < 0.5 ? -1 : 1;
  const k = turns(s) && !edge
    ? smooth(0.35 + 0.3 * unit(s, 7) - 0.1, 0.35 + 0.3 * unit(s, 7) + 0.1, life) : 0;
  const m = (life * 2 - 1) * 0.9 * dir;
  let ax = side;
  if (form === 2 && !edge) ax = side + (1 - 2 * side) * smooth(0, 1, life);
  if (form === 3) {
    const n = beat & 63;
    const q = unit(s, 20 + n);
    if (!edge) ax = side ? 1 - q * 0.3 : q * 0.3;
    b = 0.2 + 0.3 * unit(s, 100 + n);
    ay = unit(s, 180 + n);
    a *= 1.5;
  }
  put(out, o, ax, ay, a, b, m, k);
  if (form === 1) put(out, o + 4, 1 - side, unit(s, 8), a * 0.8, tall + (0.5 - tall) * unit(s, 9), -m, k);
  else off(out, o + 4);
  return form;
}

/** The life (0 to 1, back and forth) of a lens's band at the lens's phase `ph`. */
export const lensLife = (ph) => 0.5 - 0.5 * Math.cos(ph * LENS_RATE);

/** The distance to the union of the rectangles at out[o..o+7], at (x, y) of the picture (0 to 1, y up). */
export function rectsSdf(out, o, x, y, asp) {
  let d = Infinity;
  for (let i = 0; i < 2; i++) {
    const r = o + i * 4;
    const hx = out[r + 2];
    const hy = out[r + 3];
    const qx = Math.abs(x * asp - (out[r] * asp + (1 - 2 * out[r]) * hx)) - hx;
    const qy = Math.abs(y - (out[r + 1] + (1 - 2 * out[r + 1]) * hy)) - hy;
    d = Math.min(d, Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0));
  }
  return d;
}

// ---- the bands in a rhythm passage

/** What the bands draw in a passage: posts that shoot up, bars that shoot in from a side, blocks at two corners. */
const PLAYS = 3;
const rect = (out, o, ax, ay, hx, hy) => { out[o] = ax; out[o + 1] = ay; out[o + 2] = hx; out[o + 3] = hy; };

/** The two rectangles of a cue of the passage `no` (`h` the song's hash) at the strength `amp`: `look` 0 on one side, 1 on the
 * other, 2 (the turn's) on both. They grow out of an edge to their full length and a little over their width on the beat. */
export function playAt(out, h, no, look, amp, edge = false) {
  const form = Math.floor(draw(h, no, 60) * PLAYS);
  const flip = draw(h, no, 61) < 0.5;
  const w = 0.05 + 0.035 * draw(h, no, 62);
  const a = Math.max(0, Math.min(1, amp));
  const fat = w * (0.5 + 0.5 * amp);
  const first = (look === 0) !== flip;
  off(out, 0);
  off(out, 4);
  if (amp <= 0) return out;
  if (form === 0) {
    const x = edge ? 0 : 0.2 + 0.1 * draw(h, no, 63);
    if (look === 2 || first) rect(out, 0, x, 0, fat, 0.5 * a);
    if (look === 2 || !first) rect(out, look === 2 ? 4 : 0, 1 - x, 1, fat, 0.5 * a);
  } else if (form === 1) {
    const y = edge ? 0 : 0.16 + 0.14 * draw(h, no, 63);
    const long = look === 2 ? 0.8 : 0.5;
    if (look === 2 || first) rect(out, 0, 0, 1 - y, long * a, fat);
    if (look === 2 || !first) rect(out, look === 2 ? 4 : 0, 1, y, long * a, fat);
  } else {
    const tall = 0.24 + 0.1 * draw(h, no, 63);
    if (look === 2 || first) rect(out, 0, 0, 0, fat * 2.1, tall * a);
    if (look === 2 || !first) rect(out, look === 2 ? 4 : 0, 1, 1, fat * 2.1, tall * a);
  }
  return out;
}

const scratch = new Float32Array(8);
export function bandsSdf(x, y, p) {
  const { r, ph = 0, sd = 0, asp = 1.6, beat = 0, spark = 0 } = p;
  bandsAt(scratch, 0, sd, lensLife(ph), r * LENS_W, beat, spark, LENS_TALL);
  return rectsSdf(scratch, 0, x, y, asp);
}

/** The field's seed for a whole passage: the places change, the pattern does not. */
export const codeOf = (rhythm) => draw(rhythm.hash, rhythm.no, 64);
/** The voice of a rhythm passage that is the bands', or null. */
export const playing = (rhythm) => {
  if (!rhythm?.on) return null;
  for (const v of rhythm.voices) if (v.lead === 'bands' && v.n >= 0) return v;
  return null;
};

/** The music's side: `out.accent` (8 floats) for the barcode accent and `out.lens` (24: three slots) for the strips
 * lenses, refilled by `fill` each frame. */
export function createBands() {
  const state = { beats: 0, spark: 0, begun: -1, beat0: 0, cue: -1, edge: false };
  const out = { accent: new Float32Array(8), lens: new Float32Array(24), ink: 0 }; // ink: 1 in the scene's own colour
  idle(out.accent, 0);
  for (let i = 0; i < 24; i += 8) idle(out.lens, i);
  return {
    out,
    state,
    reset() {
      state.beats = 0; state.spark = 0; state.begun = -1; state.beat0 = 0; state.cue = -1; state.edge = false;
    },
    /** Beat events step the beat column; hats make the bands sparkle. Nothing is counted while `quiet` (Calm, muted or
     * paused) or while silent. */
    onEvents(events, quiet = false) {
      if (quiet) return;
      for (const e of events) {
        if (e.type === 'beat') state.beats++;
        else if (e.type === 'hat') state.spark = Math.max(state.spark, clamp(e.amp ?? 1, 0, 1));
      }
    },
    step(dt) { state.spark *= Math.exp(-dt * 6); },
    /** The rectangles of this frame: `barcode` is the running accent (`{ age, dur, seed }`) or null; `lens` and `extra`
     * are the lens director's slot 1 and slots 2 and 3 (an entry is a state with a shape, or absent); `rhythm` (vj/rhythm.js's
     * `out`, or null) has the accent's rectangles in a passage the bands play in; `edge` keeps them at the picture's edge. */
    fill(barcode, lens, extra, rhythm = null, edge = false) {
      const voice = playing(rhythm);
      out.ink = voice ? 1 : 0;
      if (voice) {
        if (voice.n !== state.cue) { state.cue = voice.n; state.edge = false; }
        state.edge ||= edge;
        playAt(out.accent, rhythm.hash, rhythm.no, voice.look, voice.amp, state.edge);
      } else if (barcode) {
        if (barcode.seed !== state.begun) { state.begun = barcode.seed; state.beat0 = state.beats; state.edge = false; }
        state.edge ||= edge;
        bandsAt(out.accent, 0, barcode.seed, clamp(barcode.age / barcode.dur, 0, 1), BARCODE_W,
          state.beats - state.beat0, state.spark, undefined, state.edge);
      } else idle(out.accent, 0);
      for (let i = 0; i < 3; i++) {
        const l = i === 0 ? lens : extra?.[i - 1];
        if (l && l.shape === STRIPS_SHAPE) {
          bandsAt(out.lens, i * 8, l.sd ?? 0, lensLife(l.ph ?? 0), l.r * LENS_W, state.beats, state.spark, LENS_TALL);
        } else idle(out.lens, i * 8);
      }
      return out;
    },
  };
}

export { PHI };
