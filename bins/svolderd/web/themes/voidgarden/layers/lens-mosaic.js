/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The mosaic lens's play: what the music does to its tiles (tsl/lens-mosaic.js draws them). The tiles lie still on the screen and come in three sizes, each
// a quarter of the one before: large in a calm part, finer as the music gets denser, and never coarser than the lens's shape has room for (a narrow one
// has two sizes, or one). The size is judged on a bar's start and held to the next. A change
// runs outward from one point: every tile in its turn splits into four that turn over, or four turn over and join. A snare sends a wave from where it
// lands: tile after tile turns over once. A kick lifts single tiles, others each time. Nothing here is a clock: ages grow with the step.
//
//   TILES                  the numbers
//   createTiles()          a slot's record, at rest
//   levelOf(dense, was)    the size (0 large, 1, 2 fine) for how dense the music is, 0 to 1; `was` the size now (-1: none), which holds a little past its edge
//   tileSide(narrow, h, coarse)   a tile's side in whole pixels, for the size `coarse` in a shape whose narrowest part is `narrow` (screen heights) in a
//                          picture `h` pixels tall; `leastOf(narrow, h)` the coarsest size that shape has room for
//   stepTiles(r, st, dt, dense, bar, bpm, events, k, asp, h)   moves the record `r` of the slot state `st` on: `bar` whether a bar starts in this step, `k` the
//                          motion level (0.5: half the tiles turn, the lift is half; 0: nothing new begins), `asp` the picture's width in heights,
//                          `h` its height in pixels (0: not known)
//   landAt(r, st, asp, bpm)   the next point something begins from (`ox`, `oy`), and how fast it runs from there (`slow`): the panes' too (lens-panes.js)
//   stepLift(r, kick, k, sink)   a kick (its strength, 0: none) on the record `r`, whose `age` has grown by this step: how high its tiles stand now
//   A wave and a change never meet on one tile: what begins while another runs starts from the same point and runs as fast, and one that would come
//   sooner than a tile takes to turn waits (a change) or is left out (a wave).
//
// The record: `coarse` (the size, or the larger of the two while they change), `turn` (the seconds a change runs, -1: none), `join` (it goes to the
// larger one), `ox`, `oy` (where the last one began: heights from the picture's middle, y down), `wave` (the seconds of two waves, -1: none), `slow`
// (seconds a height), `flipS` and `turnS` (how long one tile takes), `share` (of the tiles that turn), `lift` and `no` (the last kick: how high its
// tiles stand, 0 to 1, and which ones), `want` (the size the last bar asked for, null: none waits), `level` (the motion level).

import { clamp, lerp, smooth } from '../num.js';
import { sideOf } from './bands.js';
import { rv } from './lens-forms.js';

export const TILES = Object.freeze({
  /** The sizes there are; how dense the music is where the middle one and the fine one begin, and how far the size now holds past that. */
  levels: 3,
  /** A fine tile's side in the reference pixel (of a picture 800 tall); it is never under `least` real ones. */
  fine: 6,
  least: 6,
  /** About so many tiles lie across the shape's narrowest part at the least, by their size: large ones only in the biggest shapes, so a lens never looks
   * coarse. */
  across: Object.freeze([22, 10, 10]),
  from: Object.freeze([0.36, 0.56]),
  hold: 0.04,
  /** The seconds a wave takes to its farthest tile. */
  crossS: 0.42,
  /** The most seconds a tile takes to turn over once and to split or join, and the most of a beat. */
  flipS: 0.36,
  turnS: 0.48,
  ofBeat: 0.9,
  /** The seconds between two that follow each other over one tile, beyond the turn itself. */
  gapS: 0.03,
  /** A lifted tile: the seconds it rises, how fast it sinks (e-folds a second), and how soon after a kick the next one lifts the same tiles again. */
  riseS: 0.05,
  sink: 6.5,
  sameS: 0.28,
});

const NONE = -1;

export function createTiles() {
  return {
    on: false, sd: 0, coarse: 1, turn: NONE, join: false, ox: 0, oy: 0, wave: [NONE, NONE], slow: 0.3, flipS: TILES.flipS, turnS: TILES.turnS, share: 1,
    lift: 0, no: 0, age: 9, amp: 0, base: 0, since: 9, points: 0, want: null, level: 1, narrow: 1,
  };
}

export function levelOf(dense, was = -1) {
  let level = 0;
  for (let i = 0; i < TILES.from.length; i++) if (dense > TILES.from[i] + (was < 0 ? 0 : was > i ? -TILES.hold : TILES.hold)) level = i + 1;
  return level;
}

/** The fine tile's side in pixels. */
const fineOf = (narrow, h) => Math.max(TILES.least, Math.min(Math.round(TILES.fine * Math.max(0.7, h / 800)), Math.floor((narrow * h) / (TILES.across[0] * 2 ** (TILES.levels - 1)))));

export const tileSide = (narrow, h, coarse) => fineOf(narrow, h) * 2 ** (TILES.levels - 1 - coarse);

export function leastOf(narrow, h) {
  let coarse = 0;
  if (h > 0) while (coarse < TILES.levels - 1 && tileSide(narrow, h, coarse) > (1.1 * narrow * h) / TILES.across[coarse]) coarse++;
  return coarse;
}

/** The size the tiles have, or are on their way to. */
export const sizeOf = (r) => (r.turn < 0 || r.join ? r.coarse : r.coarse + 1);

function begin(r, st, level) {
  r.on = true;
  r.sd = st.sd;
  r.narrow = st.narrow;
  r.coarse = level;
  r.turn = NONE;
  r.join = false;
  r.wave[0] = r.wave[1] = NONE;
  r.lift = 0;
  r.no = 0;
  r.age = 9;
  r.amp = 0;
  r.base = 0;
  r.since = 9;
  r.points = 0;
  r.want = null;
}

/** The next point something begins from, in the lens, and how fast it runs from there. */
export function landAt(r, st, asp, bpm) {
  const n = r.points++;
  const x = 2 * rv(r.sd, 40 + 2 * n) - 1;
  const y = 2 * rv(r.sd, 41 + 2 * n) - 1;
  if (st.shapeName === 'strips') { // on the side the strip stands on
    r.ox = (sideOf(st.sd) - 0.5) * asp;
    r.oy = y * 0.4;
  } else if (st.far === Infinity) {
    r.ox = x * 0.36 * asp;
    r.oy = y * 0.3;
  } else { // (along a bar, else anywhere about the middle)
    const along = st.shapeName === 'band';
    r.ox = (st.cx - 0.5) * asp + (along ? x * 1.4 * Math.cos(st.rot) : x * 0.55) * st.r;
    r.oy = 0.5 - st.cy - (along ? x * 1.4 * Math.sin(st.rot) : y * 0.55) * st.r;
  }
  const corner = Math.hypot(0.5 * asp + Math.abs(r.ox), 0.5 + Math.abs(r.oy));
  r.slow = TILES.crossS / Math.min(corner, st.far * 1.15 + 0.55 * st.r);
  const beat = 60 / Math.max(40, bpm);
  r.flipS = Math.min(TILES.flipS, TILES.ofBeat * beat);
  r.turnS = Math.min(TILES.turnS, TILES.ofBeat * beat);
}

export function stepLift(r, kick, k, sink = TILES.sink) {
  if (kick > 0 && r.age >= TILES.riseS) {
    // (in a roll the same tiles rise again from where they are, and one that rises goes on)
    const same = r.age < TILES.sameS;
    r.base = same ? r.lift : 0;
    if (!same) r.no = (r.no + 1) % 400;
    r.age = 0;
    r.amp = clamp(0.55 + 0.45 * kick) * k;
  }
  return r.age < TILES.riseS ? lerp(r.base, r.amp, smooth(r.age / TILES.riseS)) : r.amp * Math.exp(-sink * (r.age - TILES.riseS));
}

const running = (r) => r.turn >= 0 || r.wave[0] >= 0 || r.wave[1] >= 0;

export function stepTiles(r, st, dt, dense, bar, bpm, events, k, asp, h = 0) {
  if (st.name !== 'mosaic') { r.on = false; return; }
  const least = leastOf(r.on && r.sd === st.sd ? r.narrow : st.narrow, h);
  if (!r.on || r.sd !== st.sd) begin(r, st, Math.max(least, levelOf(dense)));
  if (r.turn < 0) r.coarse = Math.max(r.coarse, least); // (the picture has become smaller)
  r.level = k;
  r.since += dt;
  if (r.turn >= 0) {
    r.turn += dt;
    if (r.turn >= TILES.crossS + r.turnS) {
      if (!r.join) r.coarse++;
      r.turn = NONE;
      r.join = false;
    }
  }
  for (let i = 0; i < 2; i++) {
    if (r.wave[i] >= 0) {
      r.wave[i] += dt;
      if (r.wave[i] >= TILES.crossS + r.flipS) r.wave[i] = NONE;
    }
  }
  r.age += dt;
  let snare = 0;
  let kick = 0;
  if (events && k > 0) {
    for (const e of events) {
      if (e.type === 'snare') snare = Math.max(snare, e.amp ?? 1);
      else if (e.type === 'kick') kick = Math.max(kick, e.amp ?? 1);
    }
  }
  if (bar) r.want = Math.max(least, levelOf(dense, sizeOf(r)));
  // (since what began last: a tile that turns now has turned by then)
  const free = r.since >= (r.turn >= 0 ? r.turnS : r.flipS) + TILES.gapS;
  if (k > 0 && r.want !== null && r.turn < 0 && free) {
    if (r.want !== r.coarse) {
      if (!running(r)) landAt(r, st, asp, bpm);
      r.join = r.want < r.coarse;
      if (r.join) r.coarse--;
      r.turn = 0;
      r.since = 0;
    }
    r.want = null;
  } else if (snare > 0 && free) {
    const i = r.wave[0] < 0 ? 0 : r.wave[1] < 0 ? 1 : -1;
    if (i >= 0) {
      if (!running(r)) { landAt(r, st, asp, bpm); r.share = k; }
      r.wave[i] = 0;
      r.since = 0;
    }
  }
  const up = stepLift(r, r.turn < 0 ? kick : 0, k);
  // the tiles that stand out lie down before they split or join
  r.lift = up * (r.turn >= 0 ? clamp(1 - r.turn / 0.06) : 1);
  if (r.lift < 0.01 && r.age > TILES.riseS) r.lift = 0;
}
