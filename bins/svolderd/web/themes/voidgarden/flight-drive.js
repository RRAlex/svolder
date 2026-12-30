/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How fast the camera flies: what the music does now (its loudness, how hard and how often it hits, its bass, its movement and its
// tempo) as one number, the heat (0 to 1), and the speed that heat gives in each kind of world. No word of the song's parts is read:
// a verse with hard kicks flies as fast as a drop with the same kicks. Pure: no DOM, no clock, no randomness.
//
//   PACES            the settings by name: `now` (null: the flight of motion.js's own factor), `fast`, `faster`
//   PACE             the name of the setting in force when none is asked
//   TOPS             the share of the ground's speed range each kind of world takes
//   LOW              the speed (units a second) of quiet and sparse music, in every world and setting
//   tempoHeat(bpm, hard)   the tempo's share (0 to 1): from 70 bpm; hard kicks at a slow tempo count twice the beats
//   topOf(P, kind, rings)  the most units a second in a world of `kind` on the land budget's `rings` share
//   speedAt(P, heat, kind) the units a second a heat alone asks for, before the shot, the surges and the limits (`rush:off`)
//   gaitAt(P, heat, beat, kind)   the units a second of the glide and the cruise (flight-gait.js): a glide while no beat plays (`beat` 0),
//                    about half the top while one does (1), a little more the hotter it is
//   bendLimit(P, bend)     the most units a second through a bend of `bend` (radians a unit)
//   leadOf(v)        how much further ahead (units) what is placed in front of a camera at `v` units a second goes, so
//                    it is seen for as long as at a plain pace; 0 up to `LEAD_FROM`
//   createDrive()    `{ step(dt, f, events, bpm, audible), heat, push, hard, rate, reset() }`: `step` takes the
//                    smoothed features and the step's events; `heat` rises within a beat or two and falls over a few
//                    seconds, `push` (0 to 1) is a kick's own shove, gone before the next, `beat` (0 to 1) how surely a beat plays:
//                    three hits at ordinary loudness, held for a bar without one

import { clamp, ease as smooth3, near as ease } from './num.js';

/** The settings. `top`: the ground's most, units a second at Full; `cruise`: the share of it full heat asks for (the rest is the
 * shot's, a peak's surge and a build's); `curve`: the heat's power (over 1 the middle stays slower); `up`
 * and `down`: how fast the speed follows, a second; `push`: the most a kick adds; `yaw`: the most the view turns with a bend, radians a
 * second; `bank`: the most the camera leans into one, radians; `fov`: the degrees the lens opens by at the top; `sink`: the share of its height the
 * flight gives up at the top. */
export const PACES = Object.freeze({
  now: null,
  fast: Object.freeze({
    top: 84, cruise: 0.84, curve: 1.05, up: 2.8, down: 1, push: 0.07, yaw: 0.8, bank: 0.38, fov: 9, sink: 0.4,
  }),
  faster: Object.freeze({
    top: 116, cruise: 0.86, curve: 1, up: 3.4, down: 1, push: 0.1, yaw: 1.05, bank: 0.48, fov: 13, sink: 0.5,
  }),
});
export const PACE = 'fast';

export const LOW = 6;

/** A kind that is not listed takes the ground's. */
export const TOPS = Object.freeze({
  ground: 1, mirror: 0.9, grid: 1, tunnel: 0.95, data: 0.8, sky: 0.76, space: 0.76, underwater: 0.58,
});
/** The kinds with no land under the flight: the land budget and the land's fill hold nothing there. */
export const LANDLESS = Object.freeze(['sky', 'space']);

/** The heat's parts: each one's weight (they sum to 1) and the range it reads. */
const PART = Object.freeze({
  loud: 0.36, hard: 0.24, rate: 0.12, bass: 0.1, flux: 0.05, tempo: 0.13,
});
const LOUD = Object.freeze([0.12, 0.55]);
const RATE = Object.freeze([0.6, 4.6]);
const BASS = Object.freeze([0.25, 0.75]);
/** The loudness under which nothing is heat and over which all of it is. */
const GATE = Object.freeze([0.12, 0.34]);
/** What a hit of each kind counts in the rate of hits. */
const COUNTS = Object.freeze({ kick: 1, snare: 1, hat: 0.3 });
/** How long a kick's hardness holds with no other (seconds: over two beats of a half-time bar) and how fast it goes after that. */
const HOLD_S = 1.7;
const LET_GO = 1.1;
const RATE_S = 0.9;
/** What a hit adds to how surely a beat plays (a snare half of it), the amplitude that counts in full, the least a beat holds with no hit
 * (seconds; a bar and a little when the tempo is known), and how fast it goes after that and follows, a second. */
const SURE_HIT = 0.36;
const SURE_AMP = 0.28;
const SURE_S = 1.4;
const SURE_BEATS = 4.6;
const SURE_GO = 1.6;
const SURE_UP = 5;
const SURE_DOWN = 2;
/** The heat's own ease, a second, up and down; the loudness' hold between two kicks. */
const HEAT_UP = 5;
const HEAT_DOWN = 0.75;
const LEVEL_UP = 14;
const LEVEL_DOWN = 0.9;

/** The tempo's range, and the bpm around which hard kicks begin to count twice the beats. */
const TEMPO = Object.freeze([70, 170]);
const HALF = Object.freeze([118, 96]);

export function tempoHeat(bpm, hard) {
  if (!(bpm > 0)) return 0;
  const half = smooth3(clamp((HALF[0] - bpm) / (HALF[0] - HALF[1]))) * smooth3(clamp((hard - 0.25) / 0.35));
  return clamp((bpm * (1 + half) - TEMPO[0]) / (TEMPO[1] - TEMPO[0]));
}

/** The share of the top the land budget's weakest step allows, and the `rings` shares between which it rises to the whole. */
const WEAK_TOP = 0.74;
const RINGS = Object.freeze([0.4, 1]);

export function topOf(P, kind, rings = 1) {
  const q = LANDLESS.includes(kind) ? 1 : clamp((rings - RINGS[0]) / (RINGS[1] - RINGS[0]));
  return P.top * (TOPS[kind] ?? 1) * (WEAK_TOP + (1 - WEAK_TOP) * q);
}

export function speedAt(P, heat, kind) {
  const full = P.top * P.cruise * (TOPS[kind] ?? 1);
  return LOW + (full - LOW) * clamp(heat) ** P.curve;
}

/** The cruise's share of the top, at no heat and at full; how much of the top heat without a beat gives the glide. */
const CRUISE = Object.freeze([0.42, 0.49]);
const GLIDE_HEAT = 0.1;
/** The least share of the ground's top a kind's cruise is taken of (under water a cruise at half its low top would be slower than a walk). */
const CRUISE_TOP = 0.7;

export function gaitAt(P, heat, beat, kind) {
  const top = P.top * (TOPS[kind] ?? 1);
  const q = clamp(heat);
  const glide = LOW + GLIDE_HEAT * top * q;
  const of = Math.max(top, CRUISE_TOP * P.top);
  return glide + (of * (CRUISE[0] + (CRUISE[1] - CRUISE[0]) * q) - glide) * smooth3(clamp(beat));
}

export const bendLimit = (P, bend) => P.yaw / Math.max(Math.abs(bend), 1e-6);

const LEAD_FROM = 30;
const LEAD_S = 1.2;
export const leadOf = (v) => (v > LEAD_FROM ? (v - LEAD_FROM) * LEAD_S : 0);

export function createDrive() {
  const s = {
    level: 0, hard: 0, age: 99, rate: 0, shove: 0, sure: 0, hit: 99,
  };
  const self = {
    heat: 0,
    push: 0,
    beat: 0,
    /** The last kicks' hardness, and the hits a second, for the checks. */
    get hard() { return s.hard; },
    get rate() { return s.rate; },
    reset() {
      s.level = 0;
      s.hard = 0;
      s.age = 99;
      s.rate = 0;
      s.shove = 0;
      s.sure = 0;
      s.hit = 99;
      self.heat = 0;
      self.push = 0;
      self.beat = 0;
    },
    step(dt, f, events, bpm, audible) {
      // the channels' levels follow the sound at once, where the loudness takes seconds
      const l = Number.isFinite(f.l) && Number.isFinite(f.r) ? (f.l + f.r) / 2 : f.loud ?? 0.35;
      const level = audible ? l : 0;
      s.level += (level - s.level) * ease(dt, level > s.level ? LEVEL_UP : LEVEL_DOWN);
      s.age += dt;
      if (s.age > HOLD_S) s.hard *= Math.exp(-dt * LET_GO);
      s.rate *= Math.exp(-dt / RATE_S);
      s.hit += dt;
      if (s.hit > Math.max(SURE_S, bpm > 0 ? (SURE_BEATS * 60) / bpm : 0)) s.sure *= Math.exp(-dt * SURE_GO);
      if (events && audible) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          const n = COUNTS[e.type];
          if (n === undefined) continue;
          s.rate += n / RATE_S;
          if (e.type === 'hat') continue;
          const amp = clamp(Number.isFinite(e.amp) ? e.amp : 0.5);
          s.sure = Math.min(1, s.sure + SURE_HIT * (e.type === 'kick' ? 1 : 0.5) * clamp(amp / SURE_AMP));
          s.hit = 0;
          if (e.type !== 'kick') continue;
          // a softer kick after a hard one lowers it by a share, so one ghost note is not a quiet bar
          s.hard = amp > s.hard ? amp : s.hard + (amp - s.hard) * 0.3;
          s.age = 0;
          s.shove = Math.max(s.shove, amp);
        }
      }
      const gate = smooth3(clamp((s.level - GATE[0]) / (GATE[1] - GATE[0])));
      const heat = gate * (PART.loud * clamp((s.level - LOUD[0]) / (LOUD[1] - LOUD[0]))
        + PART.hard * smooth3(clamp(s.hard / 0.75))
        + PART.rate * clamp((s.rate - RATE[0]) / (RATE[1] - RATE[0]))
        + PART.bass * clamp(((f.bass ?? 0) - BASS[0]) / (BASS[1] - BASS[0]))
        + PART.flux * clamp(f.flux ?? 0)
        + PART.tempo * tempoHeat(bpm, s.hard));
      self.heat += (heat - self.heat) * ease(dt, heat > self.heat ? HEAT_UP : HEAT_DOWN);
      self.beat += (s.sure * gate - self.beat) * ease(dt, s.sure * gate > self.beat ? SURE_UP : SURE_DOWN);
      s.shove *= Math.exp(-dt * 6);
      self.push += (s.shove * gate - self.push) * ease(dt, 20);
      return self.heat;
    },
  };
  return self;
}
