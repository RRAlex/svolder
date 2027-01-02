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
//   WARPS      the transitions between worlds: streaks, portal, fold, flash, drift, dip, windows, and the endless zoom
//              (`zoom`, begun in a build and not among a change's picks: vj/zoom.js)
//   JERKY      the kinds Calm never picks; HEAVY the frame moments the `vjfx` rung sheds
//   RARE       the rare specials by category (`moment`, `warp`, `hit`, `object`)
//   EVENTS     the event types the conductor pushes into a step's `events`
//   createV()  the state; `neutral(V)` puts every field back at rest, in place
//
// `V`: `level` (the Motion level, 1 Full / 0.5 Calm / 0 Still), `part` (`partHeld`: the debug word holds it), `tension` (0 to 1) and
// `partAge` (s), `drain` (colour drained toward grey, 0 to 1), `one` (how far the picture keeps one colour, 0 to 1:
// vj/one-colour.js), `moment` / `hit` (`{ kind, age, dur, k,
// seed }`: the kind in force or null, its age and length in seconds, its strength `k` and a seed; `k` is
// the conductor's: 1, or 0.5 at Calm, the one halving every consumer leaves to it),
// `warp` (the same with a `seed`, `switchAt`, the age the world changes at, and `switched`), `journey` (`{ kind, from,
// to, reverse, age, dur, k, switched }`: the continuous move between two worlds, `from` and `to` world kinds,
// `reverse` for the way back, `k` how far along it is (0 to 1), `switched` once the world has changed (in its
// middle; on the way into the tunnel or out of it `out` counts the beats since, vj/way-out.js, -1 before it, `burst` that a drop threw it open, `clear` says that no black
// covers it, its pass stands ready, and `open` that the new world is on show; `nextSeed` and `nextKind` name the world a journey leads to; `manner` how the tunnel's wall goes, vj/way-out.js `mannerOf`; `build` that it began in a build,
// whose drop throws it open); the camera takes the move from vj/journey.js `journeyPose`; a world change is a journey or a warp,
// never both), `zoom` (the endless zoom's own state, vj/zoom.js; at rest `stage` is null), `drift` (`{ on, age,
// dur, k, resolve: 'snap' | 'ease', capture }`: `capture` asks the post chain for one keyframe),
// `hold` (a flag that holds the picture and skips the draw; the freeze hit holds by its own pattern, `holdOf`), `tokens` (the
// surprise budget's, for the readout), `fresh(cat, ranked)` (the item to show: the freshest of a ranked
// list) and `seen(cat, item)` (the item was shown). On a neutral `V` `fresh` gives `ranked[0]` and
// `seen` does nothing.
//
// `gait` (the flight's, written by the wire after the rig's step: `glide`, `cruise`, `rush`, or null), `rushLeft` (the bars a rush has still to go, 0
// outside one), `sceneMost` (the bars until the scene has to change), `playing` (a drop's own sequence runs) and `rushHold` (set by whoever needs the picture for itself: no rush opens while it is true; one that runs goes on, or ends with its bar where the drop is lent, `room.lent`). `turn` (written by
// the wire too) names the figure the camera flies (flight-acro.js), or null: words, lenses and rhythm passages keep out of it.
// `rolling` (the wire too) is the way the view rolls slowly (flight-roll.js: 1 to the right, -1 to the left, 0 not at all); nothing keeps out of that.
//
// `room` (the conductor's own, vj/drop-room.js; none on a neutral `V`) says what a drop leaves room for: nothing over the picture at
// first, then one thing at a time; the overlays' layers read it.
//
// The events (`type`): `vj-part` `{ part }`, `vj-swap` `{ cat, item }`, `vj-moment` `{ kind }`, `vj-hit`
// `{ kind }`, `vj-warp` `{ kind }`, `vj-journey` `{ kind, from, to }`, `vj-accent` `{ amp }`, `vj-title`,
// `vj-cut` (a camera cut now). A moment or hit of a drop's sequence carries `seq: true`.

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
export const WARPS = Object.freeze(['streaks', 'portal', 'fold', 'flash', 'drift', 'dip', 'windows', 'zoom', 'ink']); // dip: fade through black
export const JERKY = Object.freeze(['stutter', 'strobe', 'freeze', 'tear', 'shatter', 'strobe-run', 'roll']);
export const HEAVY = Object.freeze(['shatter', 'screens', 'planet', 'wire']);
export const RARE = Object.freeze({
  moment: Object.freeze(['planet', 'screens']),
  warp: Object.freeze(['portal']),
  hit: Object.freeze(['plug']),
  object: Object.freeze(['eclipsehole']),
});

export const EVENTS = Object.freeze([
  'vj-part', 'vj-swap', 'vj-moment', 'vj-hit', 'vj-warp', 'vj-journey', 'vj-accent', 'vj-title', 'vj-cut',
]);

/** A neutral `V`'s `fresh` and `seen`. */
const freshNeutral = (cat, ranked) => ranked[0];
const heardNeutral = () => null;
const leansNeutral = () => 0;
const seenNeutral = () => {};

/** Put `V` back at rest, in place (nothing is allocated). */
export function neutral(V) {
  V.level = 1;
  V.part = null;
  V.partHeld = false; // the address holds the part: `part:<name>`
  V.sceneLeft = null;
  V.sceneOwed = false;
  V.sceneGrid = null;
  V.sceneMost = null; // (the bars until the scene has to change)
  V.playing = false; // (a drop's own sequence of hits and moments runs)
  V.gait = null; // the flight's gait, the bars its rush has still to go, and the VJ's own no
  V.rushLeft = 0;
  V.rushHold = false;
  V.turn = null; // the camera's figure
  V.rolling = 0; // (which way the view rolls slowly)
  V.ink = false; // the scene on show is to be left through ink: its layer makes it ready
  V.tension = 0;
  V.partAge = 0;
  V.drain = 0;
  V.one = 0;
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
  V.hit.hold = false;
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
  V.journey.out = -1;
  V.journey.burst = false;
  V.journey.clear = false;
  V.journey.open = false;
  V.journey.nextSeed = 0;
  V.journey.nextKind = null;
  V.journey.manner = null;
  V.journey.build = false;
  V.zoom.stage = null;
  V.zoom.coming = false;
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
  V.heard = heardNeutral;
  V.leans = leansNeutral;
  return V;
}

/** A new `V`, neutral. */
export function createV() {
  return neutral({
    moment: {}, hit: {}, warp: {}, journey: {}, drift: {}, zoom: {},
  });
}
