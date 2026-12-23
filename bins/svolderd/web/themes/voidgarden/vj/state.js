/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The live VJ's names and its one preallocated state `V`. The VJ (vj/conductor.js) is stepped in the
// feed right after the director from the seed and the music's events and writes `V`; the layers, the
// camera (vj/timewarp.js) and the post stages (tsl/drift.js, tsl/hits.js, tsl/moments.js) read it.
// `frame(seed, t)` and the stills never see it: no `V` is a neutral one. Pure: no DOM, no clock, and no
// imports (the layer modules may import these names; the categories, which import them, are in
// vj/categories.js).
//
//   PARTS      the song's parts: build, drop, groove, break, newtrack
//   MOMENTS    the crazy moments (2 to 8 s): bullet, stutter, rewind, planet, shatter, screens, inverse,
//              blackout, wire, drift, rise
//   HITS       the full-page hits: white, black, plug, negative, strobe, tear, freeze, and the effects' blinders,
//              strobe-run, ring-burst, sweep, camflash, crash, roll (a hit with no body draws nothing and holds
//              its slot: the pick, the budget's cost and the memory are the real ones)
//   WARPS      the transitions between worlds: streaks, portal, fold, flash, drift, dip
//   JERKY      the kinds Calm never picks; HEAVY the frame moments the `vjfx` rung sheds
//   RARE       the rare specials by category (`moment`, `warp`, `hit`, `object`)
//   EVENTS     the event types the conductor pushes into a step's `events`
//   createV()  the state; `neutral(V)` puts every field back at rest, in place
//
// `V`: `level` (the Motion level, 1 Full / 0.5 Calm / 0 Still), `part`, `tension` (0 to 1) and
// `partAge` (s), `drain` (colour drained toward grey, 0 to 1), `moment` / `hit` (`{ kind, age, dur, k,
// seed }`: the kind in force or null, its age and length in seconds, its strength `k` and a seed; `k` is
// the conductor's: 1, or 0.5 at Calm, the one halving every consumer leaves to it),
// `warp` (the same with a `seed`, `switchAt`, the age the world changes at, and `switched`), `journey` (`{ kind, from,
// to, reverse, age, dur, k, switched }`: the continuous move between two worlds, `from` and `to` world kinds,
// `reverse` for the way back, `k` how far along it is (0 to 1), `switched` once the world has changed (in its
// middle); the camera takes the move from vj/journey.js `journeyPose`; a world change is a journey or a warp,
// never both), `drift` (`{ on, age,
// dur, k, resolve: 'snap' | 'ease', capture }`: `capture` asks the post chain for one keyframe),
// `hold` (a flag that holds the picture and skips the draw; the freeze hit holds by its own pattern, `holdOf`), `tokens` (the
// surprise budget's, for the readout), `fresh(cat, ranked)` (the item to show: the freshest of a ranked
// list) and `seen(cat, item)` (the item was shown). On a neutral `V` `fresh` gives `ranked[0]` and
// `seen` does nothing.
//
// The events (`type`): `vj-part` `{ part }`, `vj-swap` `{ cat, item }`, `vj-moment` `{ kind }`, `vj-hit`
// `{ kind }`, `vj-warp` `{ kind }`, `vj-journey` `{ kind, from, to }`, `vj-accent` `{ amp }`, `vj-title`.

export const PARTS = Object.freeze(['build', 'drop', 'groove', 'break', 'newtrack']);
export const MOMENTS = Object.freeze([
  'bullet', 'stutter', 'rewind', 'planet', 'shatter', 'screens', 'inverse', 'blackout', 'wire', 'drift', 'rise',
]);
export const HITS = Object.freeze([
  'white', 'black', 'plug', 'negative', 'strobe', 'tear', 'freeze',
  'blinders', 'strobe-run', 'ring-burst', 'sweep', 'camflash', 'crash', 'roll',
]);
/** The moments with no body yet, one name a line (vj/timewarp.js, motion.js): they pick and run their length and show
 * nothing. A body removes its own line. */
export const NO_BODY_MOMENTS = Object.freeze([
]);
export const WARPS = Object.freeze(['streaks', 'portal', 'fold', 'flash', 'drift', 'dip']); // 0.46.0 2.6 hook (dip: fade through black)
export const JERKY = Object.freeze(['stutter', 'strobe', 'freeze', 'tear', 'shatter', 'strobe-run', 'roll']);
export const HEAVY = Object.freeze(['shatter', 'screens', 'planet', 'wire']);
export const RARE = Object.freeze({
  moment: Object.freeze(['planet', 'screens']),
  warp: Object.freeze(['portal']),
  hit: Object.freeze(['plug']),
  object: Object.freeze(['eclipsehole']),
});

export const EVENTS = Object.freeze([
  'vj-part', 'vj-swap', 'vj-moment', 'vj-hit', 'vj-warp', 'vj-journey', 'vj-accent', 'vj-title',
]);

/** A neutral `V`'s `fresh` and `seen`. */
const freshNeutral = (cat, ranked) => ranked[0];
const seenNeutral = () => {};

/** Put `V` back at rest, in place (nothing is allocated). */
export function neutral(V) {
  V.level = 1;
  V.part = null;
  V.tension = 0;
  V.partAge = 0;
  V.drain = 0;
  V.moment.kind = null;
  V.moment.age = 0;
  V.moment.dur = 0;
  V.moment.k = 0;
  V.moment.seed = 0;
  V.hit.kind = null;
  V.hit.age = 0;
  V.hit.dur = 0;
  V.hit.k = 0;
  V.hit.seed = 0;
  V.hit.hold = false; // 0.44.0 5.4 hook
  V.warp.kind = null;
  V.warp.age = 0;
  V.warp.dur = 0;
  V.warp.k = 0;
  V.warp.seed = 0;
  V.warp.switchAt = 0;
  V.warp.switched = false;
  V.journey.kind = null;
  V.journey.from = null;
  V.journey.to = null;
  V.journey.age = 0;
  V.journey.dur = 0;
  V.journey.k = 0;
  V.journey.switched = false;
  V.journey.reverse = false;
  V.drift.on = false;
  V.drift.age = 0;
  V.drift.dur = 0;
  V.drift.k = 0;
  V.drift.resolve = 'snap';
  V.drift.capture = false;
  V.hold = false;
  V.tokens = 0;
  V.fresh = freshNeutral;
  V.seen = seenNeutral;
  return V;
}

/** A new `V`, neutral. */
export function createV() {
  return neutral({
    moment: {}, hit: {}, warp: {}, journey: {}, drift: {},
  });
}
