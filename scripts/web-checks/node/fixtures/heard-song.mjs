/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A song as a drawn place's chooser hears it (themes/voidgarden/proto/figures.js), made by hand: no sound, no beat of its own. Not a test.
//
//   rawOf(asks)          the measures (proto/mood.js) that stand at `asks` among real songs, 0.5 where it says nothing
//   heardSong(asks, more)   a song in a drop, two beats a second, sixteen beats in: `asks` any of `HEARD` but `more` (what it says nothing of is in the middle,
//                        its drums silent), `more` whatever else the song has
import { MEASURES, SHARES, SPREAD } from '../../../../bins/svolderd/web/themes/voidgarden/proto/mood.js';
import { CHOICE } from '../../../../bins/svolderd/web/themes/voidgarden/proto/figures.js';

const BPS = 2;
const LIST = 20;

export const rawOf = (asks = {}) => Object.assign(Object.fromEntries(MEASURES.map((name) => {
  const at = asks[name] ?? 0.5;
  let i = 1;
  while (i < SHARES.length - 1 && at > SHARES[i]) i++;
  const [a, b] = [SPREAD[name][i - 1], SPREAD[name][i]];
  return [name, a + ((b - a) * (at - SHARES[i - 1])) / (SHARES[i] - SHARES[i - 1])];
})), { sure: 1, key: 1 });

/** The last hits of a drum that is struck `each` beats, `amp` strong; none for 0. */
const hits = (each, amp = 1) => Array.from({ length: LIST }, (_, i) => (each > 0 && amp > 0 ? { at: 0, age: (i * each) / BPS + 0.01, amp, n: 1000 - i, lead: 0, known: true } : { at: -99, age: 99, amp: 0, n: -1, lead: 0, known: true }));

export function heardSong(asks = {}, more = {}) {
  const { kick = null, hats = 0, climb = 0.5 } = asks;
  const [low, high] = CHOICE.kick;
  const share = kick === null ? 0 : low + (high - low) * kick;
  return {
    pos: 16, bps: BPS, level: 1, quiet: false, held: false, run: 1, songs: 1, now: 8,
    drop: { no: 1, on: true, sure: true, at: 0, pos: 0, age: 8 }, lately: rawOf(asks), side: 0,
    kicks: hits(1, share), snares: hits(1, kick === null ? 0 : 1 - share), hats: hits(hats > 0 ? 1 / (CHOICE.hats * hats) : 0),
    tune: { at: (beats) => ({ y: 0.5 + (beats < 1 ? (climb - 0.5) * 2 * CHOICE.climb.far : 0), k: 1 }) },
    ...more,
  };
}
