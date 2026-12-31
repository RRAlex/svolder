/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The play of the irregular panes, the `voronoi` lens: what the music does to a window of coloured glass (tsl/lens-panes.js draws it). No pane is ever
// still: each goes round a middle of its own while the whole window sways, faster with the music's energy. On a bar's start they all swing on towards
// another arrangement, some quicker than others, pass it a little and settle. More and smaller panes open between the others as the music gets denser.
// A kick lets the sun through single panes, others each time; a snare sends a front of light from where it lands. Nothing here is a clock: ages and
// ways grow with the step.
//
//   PANES                  the numbers
//   createPanes()          a slot's record, at rest
//   fineOf(dense)          how fine the glass is, 0 (few and large) to 1, for how dense the music is, 0 to 1
//   stepPanes(r, st, dt, dense, bar, bpm, events, k, asp, energy)   moves the record `r` of the slot state `st` on: `bar` whether a bar starts in this step,
//                          `k` the motion level (0.5: half of everything; 0: the window stands and nothing lights), `asp` the picture's width in heights
//
// The record: `way` (how far the panes have gone round, in radians), `first` and `last` (how far behind it the quickest and the slowest pane is:
// two springs, each with its speed), `fine` and `goal` (the fineness now, and the one the last bar asked for), `open` (how far the panes between the others have
// opened, 0 to 1: at rest it is one of the two), `narrow` and `far` (the shape's, as the use began: the panes do not grow with a sphere that breathes),
// `wave` (the seconds of the last snare's front, -1: none), `at` (where it began: heights from the
// lens's middle, y up), `runs` (its seconds a height), and the kick's as the mosaic's: `lift`, `no`, `age`, `amp`, `base`.

import { clamp, near, smooth, springOver } from '../num.js';
import { landAt, stepLift } from './lens-mosaic.js';

export const PANES = Object.freeze({
  /** How dense the music is where the glass is coarsest and where it is finest, and how fast it gets there (e-folds a second). */
  from: Object.freeze([0.3, 0.66]),
  turnRate: 1.7,
  /** The seconds the panes between the others take to open, one after another. */
  openS: 1.5,
  /** The panes' way round their middles: radians a second with no energy and what full energy adds, and a bar's swing the same way. */
  drift: Object.freeze([0.14, 0.42]),
  swing: Object.freeze([1.5, 1]),
  /** The two springs of a swing: turns a second and damping (the quickest pane's, the slowest's). */
  first: Object.freeze([0.8, 0.6]),
  last: Object.freeze([0.46, 0.72]),
  /** A front of light: how long a pane it has reached glows, the least seconds it takes a height, how soon the next may start, and how long it is followed. */
  glowS: 0.17,
  runs: 0.5,
  nextS: 0.38,
  frontS: 1.1,
  /** The sun behind a pane sinks at this rate (e-folds a second). */
  sink: 4.2,
});

const NONE = -1;

export function createPanes() {
  return {
    on: false, sd: 0, way: 0, first: 0, firstV: 0, last: 0, lastV: 0, fine: 0, goal: 0, open: 0, wave: NONE, at: [0, 0], runs: 0.3,
    level: 1, lift: 0, no: 0, age: 9, amp: 0, base: 0, points: 0, ox: 0, oy: 0, slow: 0.3, flipS: 0, turnS: 0, narrow: 1, far: 1,
  };
}

export const fineOf = (dense) => smooth((dense - PANES.from[0]) / (PANES.from[1] - PANES.from[0]));

function begin(r, st, dense) {
  r.on = true;
  r.sd = st.sd;
  r.narrow = st.narrow;
  r.far = st.far;
  r.way = r.first = r.firstV = r.last = r.lastV = 0;
  r.fine = r.goal = fineOf(dense);
  r.open = r.goal < 0.5 ? 0 : 1;
  r.wave = NONE;
  r.lift = r.no = r.amp = r.base = r.points = 0;
  r.age = 9;
}

const by = new Float64Array(4);
/** One step of the spring `[turns a second, damping]` on the way `x` and its speed `v`: the new way (the speed in `by[0]`). */
function pull([hz, z], dt, x, v) {
  springOver(hz, z, dt, by);
  const to = x * by[0] + v * by[1];
  by[0] = x * by[2] + v * by[3];
  return to;
}

export function stepPanes(r, st, dt, dense, bar, bpm, events, k, asp, energy = 0.5) {
  if (st.name !== 'voronoi') { r.on = false; return; }
  if (!r.on || r.sd !== st.sd) begin(r, st, dense);
  r.level = k;
  if (dt <= 0) return;
  const lively = Number.isFinite(energy) ? Math.min(1, Math.max(0, energy)) : 0.5;
  let on = (PANES.drift[0] + PANES.drift[1] * lively) * k * dt;
  if (bar && k > 0) {
    const swing = (PANES.swing[0] + PANES.swing[1] * lively) * k;
    on += swing;
    r.first -= swing;
    r.last -= swing;
    r.goal = fineOf(dense);
  }
  r.way += on;
  r.first = pull(PANES.first, dt, r.first, r.firstV);
  r.firstV = by[0];
  r.last = pull(PANES.last, dt, r.last, r.lastV);
  r.lastV = by[0];
  if (k > 0) {
    r.fine += (r.goal - r.fine) * near(dt, PANES.turnRate);
    // (a little past the middle either way before it changes its mind)
    const more = r.goal > (r.open > 0.5 ? 0.42 : 0.58);
    r.open = clamp(r.open + ((more ? 1 : -1) * dt) / PANES.openS);
  }
  if (r.wave >= 0) {
    r.wave += dt;
    if (r.wave > PANES.frontS) r.wave = NONE;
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
  // (a snare in a roll waits for the front before it to be through)
  if (snare > 0 && (r.wave < 0 || r.wave > PANES.nextS)) {
    landAt(r, st, asp, bpm);
    // (along a strip it runs from the strip's end)
    if (st.shapeName === 'strips') r.oy = r.oy < 0 ? -0.5 : 0.5;
    r.at[0] = r.ox - (st.cx - 0.5) * asp;
    r.at[1] = -r.oy - (st.cy - 0.5);
    r.runs = Math.max(r.slow, PANES.runs);
    r.wave = 0;
  }
  r.lift = stepLift(r, kick, k, PANES.sink);
  if (r.lift < 0.01) r.lift = 0;
}
