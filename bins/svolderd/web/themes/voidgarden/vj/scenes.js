/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene clock: how long a world stays, in bars, and where it may change. A world stays 12 to 24 bars (the least is
// drawn from the seed for each scene, the most is hard: the change STARTS by the 24th bar), and it changes only on a phrase
// boundary: the first downbeat of a drop, or the first after a breakdown, whenever one comes inside those bars; a drop may
// come sooner, from the scene's 8th bar on. When none
// has come by bar 16 a bar of the 8-bar grid counted from the last section's start (the grid the lenses and the glitch
// windows keep, vj/cadence.js `gridBars`) will do; a build or a breakdown waits for what follows. With nothing to be found
// (a beatless track, or a section that never ends) the 24th bar is the change. A drop the director has pending (its
// `section` event comes `PENDING_S` late) is the boundary from the beat grid: the first downbeat after it began, never the
// late event. Bars come from the director's `beat` events when the beat phase handed in is on a bar line (`barOf`), never a clock of their own; when no beat
// event has come for a while, the director's own beat count stands in for them. No bar counts while the music is quiet,
// paused, muted, gapped or at Still. Pure: no DOM, no clock but the `dt` handed in, seeded draws only.
//
//   SCENE                      the numbers: `minBars` (the range the least is drawn from; a section's start may change a world from
//                              the range's low end, the grid from the drawn least), `dropBars` (the least before a drop), `maxBars`, `graceBars` (the bars a change may wait past it while a drop is pending or a build, breakdown or drop runs; 0), `retryBars`, `gridFrom`, `gridBars`
//   SCENE.graceBars            the bars a change may wait past the most for a drop that is pending (0: none)
//   createScenes({ seed })     `step(dt, events, beat, ctx)` reads one step (`ctx`: `active` whether bars count, `section`,
//                              `pending` the director's, `leadBars` the bars a slower transition takes off the most);
//                              `bars` the bars of the world on show; `want` the least of this scene; `boundary` whether the
//                              last bar start was on the grid, or a section has just started (held until the next bar starts);
//                              `entry` whether this bar is the first of a drop or the first after a breakdown; `barStarted`
//                              whether a bar started in the last step; `due(part)` whether the world may change now (stays true
//                              once it is, until `changed()`); `last(part)` whether this is the last bar a change that is due
//                              may start in; `changed()` the world changed (a new scene starts, with a
//                              new least); `reset(seed)` a new track; `gridBar` the bar of the section's grid (-1 just
//                              after a section); `left(part)` the bars before the scene may change, as the grid and the most
//                              stand now (a drop not yet seen may come sooner); `most(part)` the bars until it has to

import { drawOf } from '../rng.js';
import { TUNING as CADENCE } from './cadence.js';
import { mod } from '../num.js';

/** The numbers (a look run edits this object; tests do too). */
export const SCENE = {
  /** The least bars a scene stays is drawn from this range, per scene. */
  minBars: [12, 16],
  /** The least bars a scene stays before a drop may change it. */
  dropBars: 8,
  /** The bar the change must start by (the bars are counted from the switch before; the partial bar the switch falls in is
   * the first, so the last whole bar to decide in is one earlier). */
  maxBars: 24,
  /** Bars before the most that the change is decided in, for a change that something holds up (a crazy moment that began a
   * bar before, a hit still running) to be tried again on the next downbeats and still start by the most (a moment lasts up to
   * 4 bars). */
  retryBars: 4,
  /** A change on the grid, not on a section start, comes from this bar of the scene on. */
  gridFrom: 16,
  /** The phrase grid: bars from a section's start (one source with the lenses and the glitch windows). */
  gridBars: CADENCE.gridBars,
  /** The bars a change may wait past `maxBars` while a drop is pending or a build, a breakdown or a drop runs (what follows
   * is the drop). The most is a cap: 0. */
  graceBars: 0,
  /** Seconds without a beat event after which the director's beat count counts the bars. */
  beatLostS: 3,
};

/** Whether a build, a breakdown or a drop is running (the grace is read then, not only while the drop is pending). */
const RUNNING = new Set(['build', 'break', 'drop']);

/** Whether the beat count `beat` (the director's `state.beat`, the phase the conductor's `floor(beat / 4)` bar and its downbeat
 * read) is on a bar line: THE one grid of a bar start, shared by the scene clock and the shots (lane 2.1's changes read it
 * too). A beat event's own number (`e.beat`) is the same count. */
export function barOf(beat) {
  return Math.round(beat) % 4 === 0;
}

/** Whether a step's events hold a section event (a loop: nothing is allocated per step). */
function hasSection(events) {
  for (let i = 0; i < events.length; i++) if (events[i].type === 'section') return true;
  return false;
}

export function createScenes({ seed = 0 } = {}) {
  const s = {
    seed, scenes: 0, bars: 0, want: 0, gridBar: -1, boundary: false, entry: false, since: 0, beatBar: null, owed: false,
    afterBreak: false, arm: false, drop: false, seen: false, byPending: false, waiting: false, lead: 0, started: false, counted: false,
  };
  const draw = () => {
    const [lo, hi] = SCENE.minBars;
    s.want = lo + Math.floor(drawOf(`scene:len:${s.seed}:${s.scenes}`) * (hi - lo + 1));
  };
  draw();

  /** A bar starts: the grid counts it always, the scene only while the music plays. The first bar after a start the
   * director saw coming (or announced) is the entry; it holds until the next bar starts. */
  function bar(active) {
    if (active) s.bars++;
    s.gridBar++;
    s.entry = s.arm;
    s.arm = false;
    s.boundary = s.entry || s.gridBar % SCENE.gridBars === 0;
    s.started = true;
  }

  return {
    get bars() { return s.bars; },
    get want() { return s.want; },
    get boundary() { return s.boundary; },
    get entry() { return s.entry; },
    get scenes() { return s.scenes; },
    get barStarted() { return s.started; },
    get gridBar() { return s.gridBar; },
    left(part) {
      if (s.owed) return 0;
      const cap = SCENE.maxBars - 1 - SCENE.retryBars - s.lead + (s.waiting || RUNNING.has(part) ? SCENE.graceBars : 0);
      let k = Math.max(1, Math.max(s.want, SCENE.gridFrom) - s.bars);
      while (mod(s.gridBar + k, SCENE.gridBars) !== 0) k++;
      return Math.max(0, Math.min(k, cap - s.bars));
    },
    /** The bars until the scene has to change, whatever holds it up. */
    most: (part) => SCENE.maxBars - 1 - s.lead + (s.waiting || RUNNING.has(part) ? SCENE.graceBars : 0) - s.bars,
    step(dt, events, beat = 0, ctx = null) {
      const active = ctx === null || ctx.active !== false;
      s.started = false;
      s.lead = ctx?.leadBars ?? 0;
      s.since += dt;
      // a drop pending (or a section pending after a breakdown) is a start coming: the next downbeat is its first
      const pending = active ? ctx?.pending ?? null : null;
      s.waiting = pending !== null && (pending === 'drop' || (s.afterBreak && pending !== 'break'));
      if (s.waiting) {
        s.drop = pending === 'drop';
        if (!s.seen) {
          s.seen = true;
          s.arm = true;
          s.byPending = true;
        }
      } else if (s.seen) {
        s.seen = false;
        if (s.byPending && !hasSection(events)) { // it passed without a section: no start came
          s.byPending = false;
          s.arm = false;
        }
      }
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type === 'section') {
          s.gridBar = -1;
          if (e.section === 'break') {
            s.afterBreak = true;
          } else {
            if (e.section === 'drop' || s.afterBreak) {
              if (!s.byPending) { // not met while pending: this event is the start
                s.arm = true;
                s.drop = e.section === 'drop';
              }
              s.boundary = true;
            }
            s.afterBreak = false;
          }
          s.byPending = false;
        } else if (e.type === 'beat' && barOf(beat)) {
          bar(active);
          s.since = 0;
          s.counted = true;
        }
      }
      const at = Math.floor(beat / 4);
      if (!active) s.since = 0;
      else if (!s.counted && s.since > SCENE.beatLostS && s.beatBar !== null && at !== s.beatBar) bar(true);
      s.counted = false;
      s.beatBar = at;
    },
    /** Whether the world may change now: past 8 bars on a drop's start, past 12 on the first bar after a breakdown; from the grid's bar 16 and the scene's least on a grid bar in a groove
     * or a drop (never in a breakdown, where the director has not yet left it); or at the most (less the lead of a slower transition). Once it is, it stays so until `changed()` (a change
     * that something held up is tried again). */
    due(part) {
      if (s.owed) return true;
      const cap = SCENE.maxBars - 1 - SCENE.retryBars - s.lead + (s.waiting || RUNNING.has(part) ? SCENE.graceBars : 0);
      if (s.bars >= cap) s.owed = true;
      else if (s.entry && s.bars >= (s.drop ? SCENE.dropBars : SCENE.minBars[0])) s.owed = true;
      else if (!s.waiting && !s.afterBreak && s.boundary && s.bars >= Math.max(s.want, SCENE.gridFrom) && (part === 'groove' || part === 'drop')) s.owed = true;
      return s.owed;
    },
    /** The last bar an owed change may start in (less the lead of a slower transition): nothing holds it up any longer. */
    last(part) {
      return s.owed && s.bars >= SCENE.maxBars - 1 - s.lead + (s.waiting || RUNNING.has(part) ? SCENE.graceBars : 0);
    },
    /** Long enough for a drop that nothing announced to change the world at once, off the bar line: the range's lower end, whatever
     * this scene drew; `drop`: long enough for a drop that was seen coming. */
    ready(drop = false) {
      return s.bars >= (drop ? SCENE.dropBars : SCENE.minBars[0]);
    },
    changed() {
      s.scenes++;
      s.bars = -1; // the bar the switch falls in is not a whole one of the new scene
      s.owed = false;
      draw();
    },
    reset(next = s.seed) {
      Object.assign(s, {
        seed: next, scenes: 0, bars: 0, gridBar: -1, boundary: false, entry: false, since: 0, beatBar: null, owed: false,
        afterBreak: false, arm: false, drop: false, seen: false, byPending: false, waiting: false, lead: 0, started: false, counted: false,
      });
      draw();
    },
  };
}
