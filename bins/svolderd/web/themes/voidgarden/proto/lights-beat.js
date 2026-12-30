/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The song's own kicks and snares as the light of a place flashes on them (./lights-forms.js `createFigure`): the last of each that has fallen, counted from where the
// light began, in beats. A song without a snare has every second kick for one, so there is always a voice and its answer. Pure: the song (./score.js) in, numbers out.
//
//   createHits()   `{ begin(score), step(score) }`; `step` gives `{ k, ks, ka, s, ss, sa }`: the number of the last kick (-1: none yet), the beats since and how hard it
//                  was (0 to 1), and the same of the snare

import { clamp, lerp, mod } from '../num.js';

/** So many beats without a snare the kicks are both voices. */
const ALONE = 6;
/** A hit that fell so many beats before the light began is its first. */
const EARLY = 0.4;
const NEVER = 99;

export function createHits() {
  const at = { k: -1, ks: NEVER, ka: 0, s: -1, ss: NEVER, sa: 0 };
  const from = { kick: null, snare: null, pos: 0 };
  /** The newest of `list` that has fallen, and of the beats `on` (0 the even, 1 the odd ones) where it is asked for. */
  const newest = (score, list, on = null) => {
    for (const h of list) {
      if (h.age < 0 || h.amp <= 0) continue;
      if (on === null || mod(Math.round(score.pos - h.age * score.bps), 2) === on) return h;
    }
    return null;
  };
  const amp = (score, h) => lerp(0.7, 1, clamp(score.strength ? score.strength(h) : h.amp)) * (h.known === false && h.age > 0.2 ? 0 : 1);
  const self = {
    begin(score) {
      const first = (h) => (h === null ? 0 : h.age * score.bps < EARLY ? h.n : h.n + 1);
      from.kick = first(newest(score, score.kicks));
      from.snare = first(newest(score, score.snares));
      from.pos = Math.round(score.pos);
      return self.step(score);
    },
    step(score) {
      const snare = newest(score, score.snares);
      const both = snare === null || snare.age * score.bps > ALONE;
      const tell = (h, no, name) => {
        const on = h !== null && no >= 0;
        at[name] = on ? no : -1;
        at[`${name}s`] = on ? h.age * score.bps : NEVER;
        at[`${name}a`] = on ? amp(score, h) : 0;
      };
      if (both) {
        const count = (h) => (h === null ? -1 : Math.floor((Math.round(score.pos - h.age * score.bps) - from.pos) / 2));
        const [even, odd] = [newest(score, score.kicks, 0), newest(score, score.kicks, 1)];
        tell(even, count(even), 'k');
        tell(odd, count(odd), 's');
      } else {
        const kick = newest(score, score.kicks);
        tell(kick, kick === null ? -1 : kick.n - from.kick, 'k');
        tell(snare, snare.n - from.snare, 's');
      }
      return at;
    },
  };
  return self;
}
