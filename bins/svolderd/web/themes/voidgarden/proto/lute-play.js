/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the great lute plays (kind-instrument.js draws it): which hammers strike when, and how bright the day is, from the song as
// proto/score.js tells it. Pure numbers: no three, no DOM, no clock.
//
// The song is played in strokes. A stroke is a moment, the columns it strikes (eight strings, and the twelve threads of light between the
// staves that sound with them) and how it goes on from row to row down the hall:
//   groove   the kick is the low strings and the left of the bowl, the snare the high ones and the right, each running off down the hall
//   build    the day goes out; one string after another begins to sing, its hammers rolling faster and faster
//   breath   every hammer stands close under its string, all is dark
//   drop     every row at once on its one and the day back down the whole hall; then a figure every `SCORE.turn` beats (`FIGURES`), the rays of the
//            roses swinging to their next place as it changes
//   break    the hammers hang, one string swings wide and slow over the flight
//   free     music without a beat, or nothing that may answer: `on` is 0, the scene moves by its bands alone
//
// The strokes and the numbers that need a memory are kept with their times, and a step reads them at the song's own time: held time holds the
// lute and time that runs back takes it back.
//
//   createLute({ seed, turn })   (`turn` the beats a figure stays) `{ table, on, day, tilt, flip, lamp, mode, figure, step(song, view), reset(), strokes }`
//     `table`   `COLS` by `ROWS + 1` texels of four numbers. Row `mod(id, ROWS)` is the hammers' row `id` (it stands at `id * ROW`):
//               a string or a thread has `(age, strength)` of its last two strokes there, a hammer `(its turn, the glow of its felt)`. The last row
//               is the columns' own: how brightly and how widely each sounds by itself, and where a slow swing has it (x, y)
//     `on`      how much of all this is played, 0 to 1
//     `day`     `[before, now, front]`: the light of day behind and ahead of a front `front` units down the hall
//     `tilt`    the lean of the rays; `flip` 0 or 1: which way round the threads are coloured
//     `lamp`    two numbers a table row: how much light its strokes throw, and from where (-1 the low strings, 1 the high ones)
//   `view`      `{ z, ref }`: the camera's place along the hall, and the flight's

import { hashStr, mulberry } from '../rng.js';
import { HEARD, hear, sideOf } from './figures.js';
import {
  BREAK, BUILD, DROP, GROOVE, LONG_AGO, createActs, ease,
} from './acts.js';
import { SCORE } from './score.js';
import { clamp, lerp as mix, mod, smooth } from '../num.js';

export const STRINGS = 8;
export const THREADS = 12;
export const ROW = 76 / 3;
export const ROWS = 16;
/** The table's columns: the strings, the threads, the hammers. */
export const HAMMER = STRINGS + THREADS;
export const COLS = HAMMER + STRINGS;

export const LUTE = Object.freeze({
  /** A stroke goes on by a row in this part of a beat; the rows up to `near` units ahead are struck on the beat itself. */
  step: 0.25,
  near: 27,
  /** A hammer's turn at rest, hanging in a break, waiting in a held breath and at the string. */
  rest: -0.3,
  hang: -0.5,
  wait: 0.12,
  hit: 0.3,
  /** Its way up, the drawing back before it, and its way down, seconds. */
  up: 0.12,
  back: 0.2,
  down: 0.11,
  /** How much of the day is left in a groove, under a drop's figures (which are light themselves), at a build's end, in a break. */
  groove: 0.8,
  figures: 0.45,
  /** And how much brighter than day the drop's own hit is. */
  flash: 1.4,
  dark: 0.07,
  dim: 0.36,
  /** How strong a kick or a snare of a groove is beside a stroke of a drop. */
  hits: 0.8,
  /** The day comes back down the hall this fast, units a second. */
  dawn: 260,
  /** From these parts of a build on the roll goes in halves and in quarters of a beat. */
  roll: Object.freeze([0.3, 0.66]),
  /** The slow swing of a break: how wide, units, and its turns a second. */
  swing: 2.7,
  sway: 0.3,
  /** The rays' lean at rest, and how far to each side a drop swings them. */
  tilt: Object.freeze([0.34, -0.36]),
  rays: Object.freeze([0.52, 0.2]),
  /** A melody goes up or down from this far off half on; it is clear enough for a string of its own from here on. */
  leans: 0.12,
  clear: 0.3,
  /** A stroke is seen for so long, seconds. */
  rings: 4,
});
/** The figures of a drop, and the music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  steps: { dense: 1, tempo: 1 }, // many hits, and quick: row against row, two strokes a beat
  answer: { kick: 0, loud: 1 }, // the snare leads: low and high answer each other
  cross: { hum: 1, bass: 1 }, // long, heavy bass notes: the halves change places
  run: { kick: 1, hats: 0 }, // a bare kick without hats: each stroke runs down the hall
  sweep: { climb: 1, tune: 1 }, // a clear melody that rises: string after string
  fan: { bright: 1, hats: 1 }, // bright and full of hats: four quick pairs a beat
});
export const FIGURES = Object.freeze(Object.keys(CALLS));

const TAU = Math.PI * 2;
/** What the lute remembers (./acts.js). */
const [DAY, SANG, SWAY, WIDE, TILT_X, TILT_Z, FLIP, WAS, PICK, SING] = Array(10).keys();
const ALL_ROWS = -1;
const CLIMB = HEARD.indexOf('climb');
const heard = new Float64Array(HEARD.length);
/** The rows of hammers that are drawn, counted from the one behind the camera's. */
const STRUCK = 7;

/** Where the column `c` stands across the lute: -1 the low strings and the left of the bowl, 1 the high ones and the right. */
export const across = (c) => (c < STRINGS ? (c - (STRINGS - 1) / 2) / ((STRINGS - 1) / 2) : (c - STRINGS - (THREADS - 1) / 2) / ((THREADS - 1) / 2));
/** A group of columns: `of(x, thread)` how strongly each is struck; `late(x)` how much later, beats. */
const group = (of, late = () => 0) => Object.freeze({
  w: Float32Array.from({ length: HAMMER }, (_, c) => of(across(c), c >= STRINGS)), late: Float32Array.from({ length: HAMMER }, (_, c) => late(across(c))),
});
const near = (x, at, wide) => smooth(1.6 - Math.abs(x - at) / wide);
const ALL = group(() => 1);
const LOW = group((x) => (x < 0 ? 1 : 0), (x) => 0.03 * (1 + x));
const HIGH = group((x) => (x > 0 ? 1 : 0), (x) => 0.03 * (1 - x));
/** The same with the bowl's keel for the kick and its sides for the snare. */
const KEEL = group((x, thread) => ((thread ? Math.abs(x) < 0.5 : x < 0) ? 1 : 0), (x) => 0.04 * Math.abs(x));
const SIDES = group((x, thread) => ((thread ? Math.abs(x) > 0.5 : x > 0) ? 1 : 0), (x) => 0.04 * (1 - Math.abs(x)));
const ONE = Object.freeze(Array.from({ length: STRINGS }, (_, k) => group((x) => near(x, across(k), 0.15))));
const PAIR = Object.freeze(Array.from({ length: STRINGS / 2 }, (_, k) => group((x) => near(Math.abs(x), (2 * k + 1) / (STRINGS - 1), 0.15))));

export function createLute({ seed = 0, turn: beats = SCORE.turn } = {}) {
  const pick = (what, n) => Math.floor(mulberry(hashStr(`${what}:${seed}`))() * n);
  /** The orders the strings can begin to sing in: from the low ones up, from the high ones down, from the middle out, from the sides in. */
  const singing = [(k) => k, (k) => STRINGS - 1 - k, (k) => (k < 4 ? 2 * (3 - k) : 2 * (k - 4) + 1), (k) => (k < 4 ? 2 * k : 2 * (7 - k) + 1)].map((of) => {
    const place = Float32Array.from({ length: HAMMER }, (_, c) => of(c < STRINGS ? c : clamp(Math.round(((across(c) + 1) / 2) * (STRINGS - 1)), 0, STRINGS - 1)));
    return Object.freeze({ place, groups: Object.freeze(Array.from({ length: STRINGS + 1 }, (_, n) => Object.freeze({ w: place.map((p) => (p < n ? 1 : 0)), late: new Float32Array(HAMMER) }))) });
  });
  /** The way the melody of `song` goes, from 0, down, to 1, up. */
  const climbOf = (song) => hear(song, seed, heard)[CLIMB];
  /** The order the strings begin to sing in: with the melody, up or down; where it goes neither way, from the sides in where the low or the left leads, else from the middle. */
  const singingOf = (song) => {
    const climb = climbOf(song);
    return climb > 0.5 + LUTE.leans ? 0 : climb < 0.5 - LUTE.leans ? 1 : sideOf(song, seed, pick('singing', 2) ? 1 : -1) < 0 ? 3 : 2;
  };
  /** The string that swings in the break number `n`, never one at the side: the one the melody is on; the seed's where none is heard. */
  const swingAt = (song, n) => {
    const { y, k } = song.tune.at(0.5, 0.5);
    return 1 + Math.min(STRINGS - 3, Math.floor((k > LUTE.clear ? y : mulberry(hashStr(`swing:${seed}:${n}`))()) * (STRINGS - 2)));
  };

  const acts = createActs({
    seed, name: 'strokes', calls: CALLS, turn: beats, beat: strike, change, remember, numbers: [1, 0, 0, 0, LUTE.tilt[0], LUTE.tilt[1], 0, 1, 0, 0],
  });
  const { now: own, strokes, put } = acts;
  const sounding = new Uint8Array(strokes.length); // the strokes that are still to be seen, or to come
  const s = {};
  const table = new Float32Array(COLS * (ROWS + 1) * 4);
  const self = { table, on: 0, day: new Float32Array(3), tilt: new Float32Array(2), flip: 0, lamp: new Float32Array(ROWS * 2), mode: 'free', figure: null, strokes };

  self.reset = () => {
    Object.assign(s, { breaks: 0, sings: 0, row: 0, breath: 0, keel: false });
    acts.reset();
    tell(null);
  };

  /** The strokes of the beat `at`, the beat `b` of a figure. (How a stroke goes on down the hall: `how` parts of a beat a row; `side`: all
   * rows, the even or the odd ones.) */
  function strike(song, at, mode, n, b, figure) {
    if (mode === BUILD) { buildBeat(song, at); return; }
    if (n === 0) {
      // (brighter than any climb before it: the whole lute on every beat, and once more between two)
      put(song, at, b === 0 ? 1.5 : 1.2, ALL, 0, ALL_ROWS);
      put(song, at + 0.5, 0.9, ALL, 0, ALL_ROWS);
      return;
    }
    // (every change is heard: the whole lute strikes once)
    if (b === 0) put(song, at, 0.8, ALL, 0, ALL_ROWS);
    if (figure === 'steps') {
      put(song, at, 1, ALL, 0, 0);
      put(song, at + 0.5, 1, ALL, 0, 1);
    } else if (figure === 'answer') {
      put(song, at, 1, b % 2 ? HIGH : LOW, 0, ALL_ROWS);
      if (b % 4 === 3) put(song, at + 0.5, 0.8, HIGH, 0, ALL_ROWS);
    } else if (figure === 'cross') {
      put(song, at, 1, LOW, 0, b % 2);
      put(song, at, 1, HIGH, 0, 1 - (b % 2));
    } else if (figure === 'run') put(song, at, 1, ALL, LUTE.step, ALL_ROWS);
    else if (figure === 'sweep') {
      for (let i = 0; i < 4; i++) { const j = mod(b, 4) * 4 + i; const k = j < STRINGS ? j : 2 * STRINGS - 1 - j; put(song, at + i / 4, 1, ONE[acts.wayIn(n) < 0 ? k : STRINGS - 1 - k], 0, ALL_ROWS); }
    } else if (b % 2) put(song, at, 0.9, ALL, 0, ALL_ROWS);
    else for (let i = 0; i < 4; i++) put(song, at + i / 4, 1, PAIR[i], 0, ALL_ROWS);
  }

  /** The strokes of a beat of a build: the strings that sing by now, their hammers in a roll. */
  function buildBeat(song, at) {
    const many = Math.min(STRINGS, 1 + Math.floor(song.build * 1.5 * (STRINGS - 1)));
    const parts = song.build < LUTE.roll[0] ? 1 : song.build < LUTE.roll[1] ? 2 : 4;
    s.sings = Math.max(s.sings, many);
    for (let i = 0; i < parts; i++) put(song, at + i / parts, (0.45 + 0.27 * song.build) * (i ? 0.8 : 1), singing[acts.live[SING]].groups[s.sings], LUTE.step / parts, ALL_ROWS).mark = s.sings;
  }

  function change(mode, was, song) {
    if (mode === BUILD) { acts.live[SANG] = 0; s.sings = 0; acts.live[SING] = singingOf(song); }
    if (mode === BREAK) acts.live[PICK] = swingAt(song, s.breaks++);
    // (a deep song strikes the bowl's keel with the kick, a bright one its low half)
    if (mode === GROOVE) s.keel = sideOf(song, seed, pick('split', 2) ? 1 : -1) < 0;
  }

  function remember(live, song, dt, mode, n, b, was, stay) {
    if (mode === GROOVE) {
      acts.follow(song, song.kicks, 0, LUTE.hits, s.keel ? KEEL : LOW, LUTE.step, ALL_ROWS);
      acts.follow(song, song.snares, 1, LUTE.hits, s.keel ? SIDES : HIGH, LUTE.step, ALL_ROWS);
    }
    const sun = mode === GROOVE ? LUTE.groove : mode === BUILD ? mix(LUTE.groove, LUTE.dark, smooth(song.build * 1.15) ** 0.8) : mode === BREAK ? LUTE.dim : mode === DROP && n > 0 ? LUTE.figures : 1;
    if (mode === DROP && was !== DROP) { live[WAS] = live[DAY] * (1 - 0.9 * s.breath); live[DAY] = 1; }
    ease(live, DAY, sun, dt, mode === BREAK ? 1.1 : 0.45);
    // (a string sounds from its own first stroke on)
    let sings = 0;
    if (mode === BUILD) for (const k of strokes) if (k.mark > sings && k.at <= song.now && k.pos === k.pos) sings = k.mark;
    // (they all ring on under a drop's own first beats, and go one after another)
    if (mode === DROP && n === 0) live[SANG] = (STRINGS + 1) * (1 - b / stay) * song.level;
    else ease(live, SANG, sings, dt, mode === BUILD ? 0.1 : mode === DROP ? 0.05 : 0.8);
    live[SWAY] += dt * LUTE.sway;
    ease(live, WIDE, mode === BREAK ? 1 : 0, dt, mode === BREAK ? 1.6 : 0.25);
    // the rays swing in the last beat of a figure, and stand while the next one plays
    let x = LUTE.tilt[0];
    let z = LUTE.tilt[1];
    if (mode === DROP) {
      const go = smooth(b - stay + 1); // (the next figure's side is not asked for before)
      const much = song.level < 1 ? 0.4 : 1;
      x = mix(lean(n, 0, much), go > 0 ? lean(n + 1, 0, much) : 0, go);
      z = mix(lean(n, 1, much), go > 0 ? lean(n + 1, 1, much) : 0, go);
    }
    ease(live, TILT_X, x, dt, mode === DROP ? 0.04 : 1.2);
    ease(live, TILT_Z, z, dt, mode === DROP ? 0.04 : 1.2);
    live[FLIP] = mode === DROP ? n % 2 : 0;
    s.breath = song.breath;
  }

  /** The lean of the rays in the figure `n` of a drop: from side to side, the first as at rest. */
  function lean(n, axis, much) {
    if (n === 0) return LUTE.tilt[axis];
    const side = (n % 2 ? -1 : 1) * acts.wayIn(n);
    const own = mod(n * 0.618 + 0.3, 1) - 0.5;
    return axis === 0 ? mix(LUTE.tilt[0], side * LUTE.rays[0] * (1 + 0.5 * own), much) : LUTE.tilt[1] + LUTE.rays[1] * 2 * own * much;
  }

  /** The place's numbers, and the columns' own, for the moment. */
  function tell(song) {
    self.on = acts.on;
    self.mode = acts.mode;
    self.figure = acts.figure;
    self.tilt[0] = own[TILT_X];
    self.tilt[1] = own[TILT_Z];
    self.flip = own[FLIP];
    const breath = song?.breath ?? 0;
    const age = song && song.drop.no > 0 ? song.drop.age : LONG_AGO;
    const drop = self.mode === 'drop';
    const flash = drop ? LUTE.flash * Math.exp(-age / 0.6) * song.level : 0;
    self.day[0] = own[WAS];
    self.day[1] = own[DAY] * (1 - 0.9 * breath) + flash;
    self.day[2] = drop && age < 3 ? age * LUTE.dawn : 1e4;
    // the columns' own
    const last = ROWS * COLS * 4;
    const sang = own[SANG] * (1 - breath);
    const ph = own[SWAY] * TAU;
    const order = singing[own[SING]];
    for (let c = 0; c < HAMMER; c++) {
      const k = last + c * 4;
      const sings = clamp(sang - order.place[c]) * (drop ? 1.2 : 0.4 + 0.45 * (song?.build ?? 0));
      const slow = c === own[PICK] ? own[WIDE] : 0;
      table[k] = sings + 0.9 * slow;
      table[k + 1] = sings;
      table[k + 2] = slow * LUTE.swing * Math.cos(ph);
      table[k + 3] = slow * LUTE.swing * 0.45 * Math.sin(ph * 1.07);
    }
  }

  /** The rows of the table as they are at the song's time. */
  function rows(song, view) {
    const now = song.now;
    const bps = song.bps;
    const breath = song.breath;
    const first = Math.floor(view.z / ROW) + 2;
    s.row = first - 2; // (the first ahead)
    // (a held breath stops the roll and the strings)
    const heard = self.mode === 'drop' ? 1 : 1 - breath;
    let many = 0;
    for (let j = 0; j < strokes.length; j++) if (strokes[j].what !== null && strokes[j].amp * heard > 0.02 && now - strokes[j].at < LUTE.rings) sounding[many++] = j;
    const base = self.mode === 'break' ? LUTE.hang : mix(LUTE.rest, LUTE.wait, breath);
    for (let i = 0; i < ROWS; i++) {
      const id = first - i;
      const slot = mod(id, ROWS);
      const odd = mod(id, 2);
      const far = Math.max(0, view.z - id * ROW - LUTE.near) / ROW / bps;
      let light = 0;
      let side = 0;
      for (let c = 0; c < HAMMER; c++) {
        let a0 = LONG_AGO; let w0 = 0; let a1 = LONG_AGO; let w1 = 0; let next = LONG_AGO; let wn = 0;
        for (let j = 0; j < many; j++) {
          const k = strokes[sounding[j]];
          const w = k.amp * heard * k.what.w[c];
          if (w < 0.02 || (k.side !== ALL_ROWS && k.side !== odd)) continue;
          const age = now - k.at - far * k.how - k.what.late[c] / bps;
          if (age < 0) { if (-age < next) { next = -age; wn = w; } } else if (age < a0) { a1 = a0; w1 = w0; a0 = age; w0 = w; } else if (age < a1) { a1 = age; w1 = w; }
        }
        const t = (slot * COLS + c) * 4;
        table[t] = a0; table[t + 1] = w0; table[t + 2] = a1; table[t + 3] = w1;
        if (c >= STRINGS || i > STRUCK) continue;
        const e = w0 * Math.exp(-a0 * 7);
        light += e;
        side += e * across(c);
        const h = (slot * COLS + HAMMER + c) * 4;
        table[h] = hammer(base, a0, w0, next, wn);
        table[h + 1] = w0 * Math.exp(-a0 / 0.13);
      }
      self.lamp[slot * 2] = light / STRINGS;
      self.lamp[slot * 2 + 1] = light > 1e-4 ? side / light : 0;
    }
  }

  /** How far up a stroke of the strength `much` takes a hammer. */
  const upTo = (much) => mix(0.05, LUTE.hit, Math.min(1, much * 1.3));

  /** A hammer's turn, `a` seconds after a stroke of the strength `w` and `next` before the one that comes: it draws back, is thrown up and
   * strikes on the moment, falls and settles. */
  function hammer(base, a, w, next, wn) {
    const fall = a < 0.03 ? 1 : Math.exp(-(a - 0.03) / LUTE.down) - 0.14 * Math.sin((a - 0.03) * 26) * Math.exp(-(a - 0.03) / 0.16);
    let turn = base + (upTo(w) - base) * fall * smooth(w * 8);
    if (next < LUTE.up) turn = mix(turn, upTo(wn), (1 - next / LUTE.up) ** 2);
    else if (next < LUTE.up + LUTE.back) turn -= 0.12 * Math.sin(Math.PI * clamp((LUTE.up + LUTE.back - next) / LUTE.back) ** 0.7);
    return turn;
  }

  self.step = (song, view) => {
    acts.step(song);
    tell(song);
    if (self.on > 1e-3) rows(song, view);
    return self;
  };
  /** For the looks: the nearest rows' hammers, their turns. */
  self.nearest = () => { const slot = mod(s.row ?? 0, ROWS); return Array.from({ length: STRINGS }, (_, c) => +table[(slot * COLS + HAMMER + c) * 4].toFixed(3)); };
  self.reset();
  return self;
}
