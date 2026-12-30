/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the music decides of the choices a scene, a rush or a passage makes once and holds: how a rush is flown, which figure the camera turns, the sun's
// way, the sea's mood, the grid's scheme, the looks of a rhythm passage's lens, the centre piece. Each goes by one thing a listener hears, its names
// in a row from the least of it to the most (proto/mood.js `amongSongs`: 0 the least among real songs, 1 the most). The seed parts what fits about as
// well, and is alone while the song is not known yet (`MOOD.known`) and in a still. What was shown lately waits: each pick since a name was last shown
// lifts it by `EAR.turn`, so a song that goes on alike still goes through them all, those near its own first and most often.
//
//   EAR                       the numbers
//   heardOf(score, seed)      the song's measures as places among real songs, or null while they are not known (`score`: proto/score.js, or null)
//   along(row, at)            how well each name of `row` suits the place `at`, as a function of the name: 1 at its own place in the row
//   chosen(ranked, fit, since)   the name of `ranked` (the seed's order) to show: `since(name)` the picks since it was shown, 0 the one shown last,
//                             which never comes twice running
//   createTurns()             counts them for a page: `since(cat, name)`, `see(cat, name)`
//   createLean()              `step(dt, l, r)`, `side`: the side that is louder than the song usually has it, over the last bar or so: 1 right, -1 left, 0 neither
//   sideOf(lean, seed)        that side, or the seed's where there is none: 1 or -1

import { MOOD, amongSongs, moodOf } from './proto/mood.js';
import { hashStr, mulberry } from './rng.js';

export const EAR = Object.freeze({
  /** What fits within this is parted by the seed's order. */
  alike: 0.12,
  /** What a name gains with each pick that was another. */
  turn: 0.07,
  /** A side is louder by so much of both together (a third of a decibel): less is not heard. */
  lean: 0.02,
  /** The seconds the lean is heard over, and those of the song's usual one. */
  leanS: 2,
  usualS: 40,
});

export const heardOf = (score, seed) => (score?.heard?.sure >= MOOD.known ? amongSongs(moodOf(score, seed)) : null);

export function along(row, at) {
  return (name) => 1 - Math.abs((row.indexOf(name) + 0.5) / row.length - at);
}

export function chosen(ranked, fit, since) {
  let best = ranked[0];
  let most = -Infinity;
  for (let i = 0; i < ranked.length; i++) {
    const waits = since(ranked[i]);
    if (waits === 0 && ranked.length > 1) continue;
    const v = fit(ranked[i]) + EAR.alike * (1 - i / ranked.length) + EAR.turn * waits;
    if (v > most) { most = v; best = ranked[i]; }
  }
  return best;
}

export function createTurns() {
  const cats = new Map();
  return {
    since(cat, name) {
      const c = cats.get(cat);
      return c ? (c.at.has(name) ? c.n - c.at.get(name) : c.n) : 1;
    },
    see(cat, name) {
      let c = cats.get(cat);
      if (!c) cats.set(cat, (c = { n: 0, at: new Map() }));
      c.at.set(name, ++c.n);
    },
    clear() { cats.clear(); },
  };
}

export function createLean() {
  let now = 0;
  let usual = 0;
  let heard = 0;
  return {
    get side() { return heard >= EAR.leanS && Math.abs(now - usual) >= EAR.lean ? Math.sign(now - usual) : 0; },
    step(dt, l, r) {
      if (!(dt > 0) || !(l + r > 0.02)) return;
      heard += dt;
      const lean = (r - l) / (r + l);
      // (the first seconds are the mean of what was heard so far)
      now += (lean - now) * Math.max(1 - Math.exp(-dt / EAR.leanS), Math.min(1, dt / heard));
      usual += (lean - usual) * Math.max(1 - Math.exp(-dt / EAR.usualS), Math.min(1, dt / heard));
    },
    forget() { now = 0; usual = 0; heard = 0; },
  };
}

export const sideOf = (lean, seed) => lean || (mulberry(hashStr(seed))() < 0.5 ? -1 : 1);
