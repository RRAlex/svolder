/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The flight out of the tunnel (the `approach` journey run back), told in beats. Its end opens and comes nearer, thrown on by every beat;
// on a bar line the world outside takes the place of the tunnel, seen through the opening, and the wall, held as it was last seen, goes on
// rushing past round it (tsl/way-out.js); four beats later, on the next bar line, the last of the wall is thrown past the edges and we are
// outside. A drop that falls on the way throws it open at once. The way in ends alike: the camera flies into the dark of the cave mouth
// (worlds/cave-mouth.js), and on a bar line that dark breaks open onto the tunnel. The conductor (vj/conductor.js) steps it. Pure: no clock, no randomness.
//
//   OUT                      every number, with its reason
//   lengthOf(bpm, slow, least)  how long the whole flight takes (seconds): whole bars, as many on either side of the change; `slow` Calm's
//                            stretch, `least` seconds it may not be under (the way in: the camera has a mouth to be steered into)
//   stride(p, beats)         how far a way of so many beats has come at its share `p`: each beat throws it on
//   nearOf(k, beats)         how far ahead the tunnel's end stands at `k` of the journey, as a share of where it stands otherwise
//   leaveOf(k)               how far the tunnel's end has opened onto the outside at `k` of the journey, 0 to 1
//   MANNERS, mannerOf(music, last)   how the wall goes, picked by what is heard: `music` `{ bass, high, mid, loud, width, flux, kick, snare, hat, energy }`
//                            (means over some seconds, as the features and the groove give them), `last` the names of the flights before this one, whose manner it does not take again. The result
//                            (one object a flight, `J.manner`): `name`, `seconds` about how long the flight takes, `round` and `deep` the plates
//                            round the tube and along a unit of depth, `torn` how unevenly they go and `loose` how long one takes (plates), `tilt`
//                            how far a loose one is out of its place, `arms` and `wave` a star the opening is drawn to (how many, how far in plates),
//                            `hold` its size before the last throw, `over` how much further that throw carries the edge (plates)
//   startOut(J), stepOut(J, dt, { bpm, beat, soft, fell, held })
//                            the beats since the change into `J.out` (-1 before it): it keeps to the beats heard; `soft` (Calm) goes evenly;
//                            `fell` a drop was heard: the last throw comes now, from wherever the opening is (`J.burst`; not at Calm); `held` the world outside is still waited for: only the
//                            place in the beat is kept
//   openOf(out, soft)        `{ grow, last }`: how far the opening has come toward the picture's edge (0 to 1), and how far the last throw has
//                            taken it past that (0 to 1)
//   goneAt(out, soft, burst) whether the last throw is over
//   radiusOf(out, from, reach, soft, caught, hold)   the opening's size from `from`, where the picture's far corner is `reach` away (tsl/way-out.js's
//                            measure); `caught` its size when a drop threw it open, 0 for none; `hold` the manner's

import { clamp as clamp01, smooth } from '../num.js';

export const OUT = Object.freeze({
  /** About how long the flight takes, seconds, before it is fitted to the bars (`least` the way in, `most` the slowest way out). */
  seconds: 8, least: 6.6, most: 9,
  /** The end's distance when the worlds change places, a share of the usual: the opening takes a third of the picture, and there is wall
   * left round it to break. */
  near: 0.44,
  /** The beats the outside takes to fill the picture, up to the last throw, and how much of a beat that throw lasts. */
  beats: 4, last: 0.7,
  /** The throw of a drop goes the whole way at once, so it takes longer: the wall is seen to burst. */
  burst: 1,
  /** The opening's size just before the last throw, a share of the way to the far corner: the wall still holds the corners. */
  hold: 0.8,
  /** And after it: well past the corner, however torn the edge is. */
  gone: 2.6,
  /** Which share of a beat's way is even, the rest being thrown at its start. */
  even: 0.4,
  /** The change is due in the middle of the journey. How long before that a bar line may bring it, how long after it any beat does, and then
   * any moment (shares of the journey): the tempo is never known to the last digit. */
  early: 0.06, beat: 0.02, late: 0.09,
  /** How far the journey has to be for a drop to throw it open: before that the tunnel's end has hardly opened. */
  open: 0.12,
  /** The tension of a build from which the flight starts, to be thrown open by the drop it leads to; in most music that is two to six bars
   * later. From the share `from` of the journey on it only creeps on, over so many bars to the share `to`; if no drop came, the next bar line
   * brings the change then. */
  build: 0.9, wait: Object.freeze({ from: 0.34, to: 0.435, bars: 5 }),
  /** A breakdown this quiet is left by a softer change. */
  hush: 0.16,
});

const manner = (seconds, round, deep, torn, loose, tilt, arms, wave, hold, over) => Object.freeze({ seconds, round, deep, torn, loose, tilt, arms, wave, hold, over });
/** The wall in tiles; in a few slabs that fall away one by one; in long splinters; in sand; as a shutter whose edge stays whole; as a star. */
export const MANNERS = Object.freeze({
  plates: manner(8, 20, 1.7, 1.5, 1.1, 0.05, 0, 0, 0.8, 0),
  slabs: manner(8, 8, 0.75, 1.5, 0.7, 0.13, 0, 0, 0.62, 0.9),
  splinters: manner(6.5, 30, 0.5, 1.2, 0.6, 0.09, 0, 0, 0.7, 0.8),
  sand: manner(7.5, 52, 4.6, 5.5, 3.2, 0.03, 0, 0, 0.86, 2),
  shutter: manner(9.5, 14, 1.1, 0.15, 1.6, 0.02, 0, 0, 0.74, 0.4),
  star: manner(7, 24, 2, 0.8, 1, 0.05, 5, 1.6, 0.72, 1.6),
});
/** Where what is heard lies in most music, over some seconds: 0 and 1 of what the manners are picked by. */
const HEARD = Object.freeze({
  bass: [0.6, 0.9], high: [0.8, 1], mid: [0.7, 0.92], loud: [0.45, 0.82], width: [0.08, 0.34], flux: [0.15, 0.55], kick: [0.09, 0.18], snare: [0.06, 0.2], hat: [0, 0.1], energy: [0.75, 1],
});
/** How much each is asked for by it. */
const ASKS = Object.freeze({
  plates: (m) => 0.42 + 0.2 * m.mid,
  slabs: (m) => 0.5 * m.bass + 0.5 * m.kick,
  splinters: (m) => 0.6 * m.snare + 0.35 * m.flux + 0.15 * m.loud,
  sand: (m) => 0.45 * m.high + 0.6 * m.hat + 0.05,
  shutter: (m) => 0.95 - 0.45 * m.energy - 0.4 * m.loud,
  star: (m) => 0.55 * m.width + 0.3 * m.mid + 0.07,
});

export function lengthOf(bpm, slow = 1, least = 0, seconds = OUT.seconds) {
  const two = 480 / Math.max(bpm || 120, 30);
  return two * Math.max(1, Math.ceil(least / two - 1e-6), Math.round((seconds * slow) / two - 0.1));
}

export function mannerOf(music, last = []) {
  const m = {};
  for (const [key, [lo, hi]] of Object.entries(HEARD)) m[key] = Number.isFinite(music?.[key]) ? clamp01((music[key] - lo) / (hi - lo)) : 0.5;
  let name = 'plates';
  let most = -Infinity;
  for (const key of Object.keys(MANNERS)) {
    if (last.includes(key)) continue;
    const asked = ASKS[key](m);
    if (asked > most) {
      most = asked;
      name = key;
    }
  }
  const at = MANNERS[name];
  // within its manner it goes by the same music: louder is faster and more ragged, brighter is finer, more bass throws the plates further
  const loud = m.energy - 0.5;
  return {
    ...at,
    name,
    seconds: Math.min(OUT.most, at.seconds * (1 - 0.45 * loud)),
    round: Math.max(5, Math.round(at.round * (0.8 + 0.4 * m.high))),
    torn: at.torn * (0.75 + 0.5 * m.energy),
    tilt: at.tilt * (0.7 + 0.6 * m.bass),
    arms: at.arms > 0 ? 3 + Math.round(4 * m.mid) : 0,
    wave: at.wave * (0.7 + 0.6 * m.energy),
  };
}

export function stride(p, beats) {
  const b = clamp01(p) * beats;
  const i = Math.min(Math.floor(b), beats - 1);
  const f = b - i;
  return (i + OUT.even * f + (1 - OUT.even) * (1 - (1 - f) ** 3)) / beats;
}

export const nearOf = (k, beats) => OUT.near ** stride(k / 0.5, Math.max(1, Math.round(beats)));

export const leaveOf = (k) => smooth((k - 0.01) / 0.19);

export function startOut(J) {
  J.out = 0;
  J.burst = false;
}

export function stepOut(J, dt, { bpm = 120, beat = false, soft = false, fell = false, held = false }) {
  if (!(J.out >= 0)) return;
  const next = J.out + (dt * Math.max(bpm, 30)) / 60;
  if (held) {
    J.out = beat ? 0 : next % 1;
    return;
  }
  // a beat heard a little early is a whole number too
  const whole = Math.ceil(next);
  J.out = !soft && beat && whole - next < 0.4 ? whole : next;
  if (fell && !soft && J.out < OUT.beats) {
    J.out = OUT.beats;
    J.burst = true;
  }
}

export function openOf(out, soft = false) {
  if (!(out >= 0)) return { grow: 0, last: 0 };
  if (soft) return { grow: smooth(out / OUT.beats), last: smooth((out - OUT.beats * 0.75) / OUT.beats) };
  return { grow: stride(out / OUT.beats, OUT.beats), last: 1 - (1 - clamp01((out - OUT.beats) / OUT.last)) ** 2 };
}

/** Whether the last throw is over. */
export const goneAt = (out, soft = false, burst = false) => out >= (soft ? OUT.beats * 1.75 : OUT.beats + (burst ? OUT.burst : OUT.last));

export function radiusOf(out, from, reach, soft = false, caught = 0, held = OUT.hold) {
  if (caught > 0) return caught * Math.max(1, (reach * OUT.gone) / caught) ** (1 - (1 - clamp01((out - OUT.beats) / OUT.burst)) ** 2);
  const { grow, last } = openOf(out, soft);
  const hold = Math.max(reach * held, from * 1.2);
  return from * (hold / from) ** grow * ((reach * OUT.gone) / hold) ** last;
}
