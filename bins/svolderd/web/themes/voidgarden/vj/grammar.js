/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The song grammar: which part of the song the music is in (`PARTS` of vj/state.js) and how tense it
// is. Pure: no DOM, no clock; `sdt` is the step's seconds.
//
//   createGrammar({ seed })   `step(sdt, { director, values, events })` -> `{ part, tension, partAge,
//                             lift }`: the part now, its tension (0 to 1), its age in seconds and whether
//                             a drop began as a lift. The object returned is the same each step (nothing
//                             is allocated a step); `events` is the director's events of the step.
//
// The parts: `newtrack` the first 4 bars after a track's reseed; `drop` the first 4 bars of a `drop`
// section, then `groove`; `build` while the section is `build` (its tension is the bars into it over a
// seeded 8 to 16, eased, plus the flux's trend), and a build of 16 bars with no drop turns `groove`;
// `break` for `break` and `intro`. A *lift* (a peak and an energy rise of `LIFT_RISE` over 4 bars, in a
// groove at least 16 bars after the last drop) starts a small `drop`. Bars are the director's beats / 4,
// so the parts follow the tempo and never a clock.

import { hashStr, mulberry } from '../rng.js';

export const NEWTRACK_BARS = 4;
export const DROP_BARS = 4;
export const BUILD_MAX_BARS = 16;
export const LIFT_RISE = 0.15;
/** The least bars between a drop and a lift. */
const LIFT_HOLDOFF_BARS = 16;
const TENSION_EASE_S = 1;

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (x) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};

export function createGrammar({ seed = 0 } = {}) {
  const out = {
    part: 'break', tension: 0, partAge: 0, lift: false,
  };
  let rng = mulberry(hashStr(`gram:${seed}`));
  let partBeat = 0;
  let buildBars = 12;
  let partSection = null;
  let newtrackFrom = null;
  let fluxFast = 0;
  let fluxSlow = 0;
  let sinceDrop = 99;
  let bar = null;
  let peaked = false;
  const energyRing = [0, 0, 0, 0, 0];
  let ringFilled = 0;

  const enter = (part, beat) => {
    out.part = part;
    out.partAge = 0;
    out.lift = false;
    partBeat = beat;
    if (part === 'build') buildBars = 8 + Math.floor(rng() * 9);
  };

  return {
    seed,
    step(sdt, { director, values, events }) {
      const beat = director.beat;
      out.partAge += sdt;
      const section = director.section;
      let reseeded = false;
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type === 'reseed' && !e.jump) reseeded = true;
        else if (e.type === 'peak') peaked = true;
      }
      if (reseeded) {
        rng = mulberry(hashStr(`gram:${director.seed}`));
        newtrackFrom = beat;
        partSection = null;
        sinceDrop = 99;
        ringFilled = 0;
        enter('newtrack', beat);
      }
      const flux = values?.flux ?? 0;
      fluxFast += (flux - fluxFast) * (1 - Math.exp(-sdt / 1.5));
      fluxSlow += (flux - fluxSlow) * (1 - Math.exp(-sdt / 8));

      const barNow = Math.floor(beat / 4);
      const downbeat = bar !== null && barNow !== bar;
      bar = barNow;
      if (downbeat) {
        sinceDrop++;
        energyRing.copyWithin(0, 1);
        energyRing[4] = director.groove.energy;
        if (ringFilled < 5) ringFilled++;
      }

      const bars = (beat - partBeat) / 4;
      if (newtrackFrom !== null && bars < NEWTRACK_BARS) {
        out.tension = 0;
        return out;
      }
      newtrackFrom = null;

      // a part follows the section it was derived from until the section changes
      if (section !== partSection) {
        partSection = section;
        const want = section === 'drop' ? 'drop' : section === 'build' ? 'build' : 'break';
        if (want === 'drop') sinceDrop = 0;
        enter(want, beat);
      }

      // the parts' own turns
      if (out.part === 'drop' && (beat - partBeat) / 4 >= DROP_BARS) enter('groove', beat);
      else if (out.part === 'build' && (beat - partBeat) / 4 >= BUILD_MAX_BARS) enter('groove', beat);
      if (downbeat) {
        if (out.part === 'groove' && sinceDrop >= LIFT_HOLDOFF_BARS && peaked && ringFilled >= 5
          && energyRing[4] - energyRing[0] >= LIFT_RISE) {
          sinceDrop = 0;
          enter('drop', beat);
          out.lift = true;
        }
        peaked = false;
      }

      // tension: a build's rise (eased) and the flux's trend; zero elsewhere, eased down
      let target = 0;
      if (out.part === 'build') {
        const rise = smooth((beat - partBeat) / 4 / buildBars);
        target = clamp(rise + 0.2 * clamp((fluxFast - fluxSlow) * 2, -1, 1) * (0.3 + rise));
      }
      const k = 1 - Math.exp(-sdt / TENSION_EASE_S);
      out.tension = target > out.tension ? target : out.tension + (target - out.tension) * k;
      out.partAge = (beat - partBeat) * (60 / (director.bpm || 120));
      return out;
    },
  };
}
