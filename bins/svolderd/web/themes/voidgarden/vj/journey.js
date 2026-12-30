/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The runner of a journey: the continuous move of the camera between two worlds that have one (a world
// module's `journey: { from, kind }`, worlds/index.js `journeyBetween`), in place of a warp. The conductor
// starts one for a world change and steps it; the world changes in its middle. Pure and time-based: the
// clock is the sum of the `dt` handed to `step`.
//
//   JOURNEYS            the journeys by kind: `{ dur }` seconds at Full
//   MOVES               the camera's move of each kind: `(pose, k, reverse, t)`, `pose` the camera as it stands
//                       (a copy the move may change in place), `k` how far along (0 to 1), `reverse` for the
//                       way back, `t` the page's time. Each is a straight pass of the camera for now; its lane
//                       gives it its own move, which must keep the camera continuous (no step over 2 units in a
//                       30th of a second). The one object the page and the runner both read: a lane replaces
//                       the entry of its kind
//   journeyPose(cam, J, t)
//                       -> the camera `cam` with the move of `V.journey` (`J`) applied at the time `t`: one
//                       scratch object, the same each call, `cam` itself when no journey runs. The one path the
//                       camera takes through a move (the page's, `createJourneyCam`'s, and the runner's)
//   createJourney()     -> `{ step(dt, { from, to, cam, t }) -> { cam, k, done, kind }, reset() }`
//   createJourneyCam()  -> `{ pose(cam, J, t, epoch, seam) -> cam, reset() }`: the page's camera through a journey. A
//                       world change swaps the terrain under the flight, and the flight line of the new world
//                       is not the old one's, so the rig's camera jumps by the difference at the switch (tens of
//                       units). `pose` keeps that jump: when `epoch` (the layers' build count) changes during a
//                       journey it takes the offset between the camera it gave last and the one the rig gives
//                       now (the position and the look-at point) and eases it to nothing over the second
//                       half of the journey (the first half is the cover's); on the way out of the tunnel, and on the way in
//                       where nothing covers it, it takes the new camera as it is. With the `seam` (the layers' terrain) it
//                       also keeps the camera `CLEAR` over that land (`FLOOR_CLEAR` over the world's own `floorAt`) while a journey moves it. One object per mount
//   COVERS, coverOf(J, out, to)
//                       the cover of the switch, in the post chain (tsl/post.js): each kind names its colour (the
//                       dissolve and the glyph rise draw in their own layer, layers/journey-cover.js: the post chain
//                       asks with `to` 'post' and gets 0 for them), and `coverOf` writes `{ strength, r, g, b, lit }` for the journey's `k` into `out`: 0 at the
//                       ends, 1 over the middle (the world changes under it), a smooth rise and fall. The land
//                       never vanishes in one frame: the picture goes to the cover's colour first
//
// `step` runs the journey between the worlds `from` and `to` (kinds): the first step of a pair starts it, `k`
// rises 0 to 1 over the journey's length, `done` is true on the step that reaches 1 (the runner is then ready for
// the next pair). `cam` is the live camera (or null) and comes back moved by the journey as the one same object
// each time (nothing is allocated a step). With no journey between the two worlds it answers `done` at once with
// `cam` handed back as it is and `kind` null.

import { sst } from '../num.js';
import { journeyBetween } from '../worlds/index.js';
import { approachMove } from '../worlds/tunnel.js';
import { diveMove } from '../worlds/underwater.js';
import { flipMove } from '../worlds/mirror.js';
import { moveDissolve } from '../worlds/grid.js';
import { moveGlyphRise } from '../worlds/data.js';
import { climbMove } from '../worlds/sky.js';
import { climbFurtherMove } from '../worlds/space.js';

export const JOURNEYS = Object.freeze({
  climb: Object.freeze({ dur: 7 }),
  'climb-further': Object.freeze({ dur: 7 }),
  dive: Object.freeze({ dur: 5 }),
  approach: Object.freeze({ dur: 8 }),
  dissolve: Object.freeze({ dur: 5 }),
  flip: Object.freeze({ dur: 3 }),
  'glyph-rise': Object.freeze({ dur: 6 }),
});

const straight = () => {};

export const MOVES = {
  climb: climbMove,
  'climb-further': climbFurtherMove,
  dive: diveMove,
  approach: approachMove,
  dissolve: moveDissolve,
  flip: flipMove,
  'glyph-rise': moveGlyphRise,
};

/** Write `cam` moved by the journey `kind` at `k` into `out`. */
function moveInto(out, cam, kind, k, reverse, t) {
  Object.assign(out, cam);
  MOVES[kind](out, k, reverse, t);
  return out;
}

const scratch = {};

export function journeyPose(cam, J, t = 0) {
  if (!J.kind) return cam;
  return moveInto(scratch, cam, J.kind, J.k, J.reverse, t);
}

/** Where in a journey the world changes (a fraction of it), the conductor's. */
const SWITCH = 0.5;

/** The colour each journey covers the switch with (display colour, 0 to 1): the sky's cloud, the dark of
 * space, the sea's green, the tunnel's black, a grid's pale line, the mirror's glint, the data's green. `lit`: where the post chain draws the cover in the scene's
 * own light (tsl/hits.js `journeyCover`), 1 as banks of cloud (3: streaming up past a dive), 2 as the lamps of the bore the flight is in: a cover lasts seconds, and one flat colour so long is a white screen or a
 * black one. What the way in shows last is held round the opening while the tunnel breaks open (tsl/way-out.js), so its lamps go on streaming past. */
export const COVERS = Object.freeze({
  climb: Object.freeze({ r: 0.43, g: 0.45, b: 0.48, lit: 1 }),
  'climb-further': Object.freeze({ r: 0.03, g: 0.04, b: 0.1, lit: 1 }),
  dive: Object.freeze({ r: 0.08, g: 0.3, b: 0.4, lit: 3 }),
  approach: Object.freeze({
    r: 0.02, g: 0.02, b: 0.03, lit: 2, from: 0.38, to: 0.48, fallFrom: 0.52, fallTo: 0.64,
    back: Object.freeze([0.44, 0.49, 0.515, 0.56]),
  }), // the cover rises late, so the hillside shows first, and clears early, so the tube's first metres show
  dissolve: Object.freeze({ r: 0.55, g: 0.85, b: 0.95, own: true }),
  flip: Object.freeze({ r: 0.46, g: 0.46, b: 0.48, lit: 1 }),
  'glyph-rise': Object.freeze({ r: 0.04, g: 0.16, b: 0.08, own: true }),
});

/** The cover's strength: rises over k 0.18 to 0.46, full to 0.54, falls to 0.82 (a kind's `from`, `to`, `fallFrom` and `fallTo` move those on its forward journey only: the approach's rises 0.38 to 0.48, is full to 0.52 and falls to 0.64; its reverse keeps the numbers above).
 * The way out of the tunnel has none (`J.clear`: its pass draws the change, tsl/way-out.js), and without that pass a short one (`back`); on the way in
 * it stays until that pass breaks it open (`J.open`).
 * The dissolve's and the glyph rise's covers are
 * their own (`own`: layers/journey-cover.js draws them from the effect, in the palette's two colours): `coverOf(J, out, 'post')`,
 * what the post chain asks, gives them no flat colour (strength 0); the camera and the cover layer read the whole. */
export function coverOf(J, out, to = null) {
  const c = J.kind ? COVERS[J.kind] : null;
  if (!c) {
    out.strength = 0;
    out.lit = 0;
    return out;
  }
  out.lit = c.lit ?? 0;
  const fwd = !J.reverse; // the kind's own timing is for the forward journey
  if (c.back && (!fwd || J.clear)) {
    out.strength = fwd ? (J.open ? 0 : sst(c.from, c.to, J.k)) : J.clear ? 0 : sst(c.back[0], c.back[1], J.k) * (1 - sst(c.back[2], c.back[3], J.k));
    out.r = c.r;
    out.g = c.g;
    out.b = c.b;
    return out;
  }
  out.strength = to === 'post' && c.own ? 0 : sst((fwd && c.from) || 0.18, (fwd && c.to) || 0.46, J.k) * (1 - sst((fwd && c.fallFrom) || 0.54, (fwd && c.fallTo) || 0.82, J.k));
  out.r = c.r;
  out.g = c.g;
  out.b = c.b;
  return out;
}

const AXES = ['x', 'y', 'z', 'lookX', 'lookY', 'lookZ'];
const POS = ['x', 'y', 'z'];
const LOOK = ['lookX', 'lookY', 'lookZ'];
/** The most the camera, and its look-at point, may move in 1/30 s through a swap (units): the rig's own catch-up
 * after a terrain swap (a drop of tens of units to the new ground) never moves faster than this a second / 30. */
export const MAX_STEP = 1.6;
/** A flight faster than that (`cam.v`, units a second) may move this much over its own speed: a journey's lift and fall, and the catch-up. */
const OWN_STEP = 1.3;
/** The most such a flight's view turns past the switch and until the camera has caught up, degrees a second: ground that lifts the camera or lets it go shows in its place, not in where it looks. */
const VIEW_TURN = 55;

/** How far over the seam's land a journey's camera stays (units), and over a world's own floor (`seam.floorAt`: the
 * sky's sea level, say; null for the land). */
export const CLEAR = 2.4;
export const FLOOR_CLEAR = 2;

/** The most the floor may lift the camera over where the move puts it, in the `FLOOR_EASE` frames (1/30 s at Full)
 * nearest the journey's start or end (its own `dur`, Calm's stretch in it): `FLOOR_RATE` a frame since the start or left to the end, plus `FLOOR_SLOPE` a
 * unit the camera is held back from that place (`behind`, across the land); no limit further in. A rig sitting on its
 * own hard floor (1.1 under the line) is lifted and set down over about six frames, never in one; a camera held back
 * over a hill keeps its clearance to the end and comes down by the step-limited catch-up after it. */
export const FLOOR_RATE = 0.2;
export const FLOOR_EASE = 9;
export const FLOOR_SLOPE = 2;
const floorCap = (J, behind) => {
  if (!J.kind) return FLOOR_SLOPE * behind; // after the end: the ease's last frame, so the catch-up lands on the rig with no lift
  const f = 30 * (J.dur > 0 ? J.dur : JOURNEYS[J.kind]?.dur ?? 1) * Math.min(J.k, 1 - J.k);
  return f < FLOOR_EASE ? FLOOR_RATE * f + FLOOR_SLOPE * behind : Infinity;
};
/** Below this cover the clamp is step-limited like the swap's catch-up (a hill tracked after the swap shows). */
const COVER_FREE = 0.5;
const coverScratch = {};

/** Raise `o` toward `CLEAR` over the land of `seam` (and `FLOOR_CLEAR` over its `floorAt`) at its place, while a journey
 * moves it (the eased offset holds the old world's place, which is a hillside in the new one); the lift is capped by
 * `floorCap` (`behind`: how far across the land the camera is held back from `o`). */
function clearOf(o, J, seam, behind = 0, on = !!J.kind) {
  if (!seam || !on) return;
  o.y = Math.max(o.y, lineAt(seam, o.x, o.z, o.y, floorCap(J, behind)));
}

/** The lowest `y` the floor allows at (`x`, `z`) for a camera the move puts at `y`: the land + `CLEAR` (the world's
 * floor + `FLOOR_CLEAR`), no more than `cap` over `y`. */
function lineAt(seam, x, z, y, cap) {
  let floor = seam.height(x, z) + CLEAR;
  if (seam.floorAt) floor = Math.max(floor, seam.floorAt(x, z) + FLOOR_CLEAR);
  return Math.min(floor, y + cap);
}
/** How many halvings `rise` searches the share of the move it can make with. */
const RISE_SEARCH = 10;

export function createJourneyCam() {
  const out = {};
  const last = {
    x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0,
  };
  const off = {
    x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0,
  };
  let seen = null;
  let have = false;
  let lag = false;
  let lastT = null;
  let active = false;
  let step = MAX_STEP;
  const clear = () => { for (const key of AXES) off[key] = 0; };
  const keep = (c) => {
    for (const key of AXES) last[key] = c[key];
    have = true;
  };
  const offset = () => {
    for (const key of AXES) if (off[key] !== 0) return true;
    return false;
  };
  /** `o`'s (default `out`'s) `keys` moved no further than `MAX_STEP` from where they were last; whether it held them back. */
  const limit = (keys, o = out) => {
    let d = 0;
    for (const key of keys) d += (o[key] - last[key]) ** 2;
    d = Math.sqrt(d);
    if (d <= step) return false;
    const f = step / d;
    for (const key of keys) o[key] = last[key] + (o[key] - last[key]) * f;
    return true;
  };
  /** The view of `o` turned no further than `most` radians from where it was last, its place and its distance kept; whether it held it back. */
  const steady = (o, most) => {
    const ax = last.lookX - last.x;
    const ay = last.lookY - last.y;
    const az = last.lookZ - last.z;
    const bx = o.lookX - o.x;
    const by = o.lookY - o.y;
    const bz = o.lookZ - o.z;
    const la = Math.sqrt(ax * ax + ay * ay + az * az);
    const lb = Math.sqrt(bx * bx + by * by + bz * bz);
    if (!(la > 0 && lb > 0)) return false;
    const angle = Math.acos(Math.min(1, Math.max(-1, (ax * bx + ay * by + az * bz) / (la * lb))));
    if (angle <= most || angle > 3) return false;
    const p = (lb * Math.sin(angle - most)) / (la * Math.sin(angle));
    const q = Math.sin(most) / Math.sin(angle);
    o.lookX = o.x + ax * p + bx * q;
    o.lookY = o.y + ay * p + by * q;
    o.lookZ = o.z + az * p + bz * q;
    return true;
  };
  /** `o`'s place clamped to the floor (`clearOf`) and moved no further than `MAX_STEP` from where it was last, the
   * floor first: where the plain held-back step would end under the floor's line, the camera takes the furthest share
   * of its move along the land whose line it can still reach within the step and climbs with what is left toward the
   * line just past it (straight up by the step when even its own place's line is out of reach). Whether it held the
   * camera back. */
  const rise = (o, J, seam) => {
    const free = o.y;
    const on = !!seam && (!!J.kind || lag); // a camera still catching up to the rig after the end keeps the floor
    const behind = Math.sqrt((o.x - last.x) ** 2 + (o.z - last.z) ** 2);
    clearOf(o, J, seam, behind, on);
    const dx = o.x - last.x;
    const dy = o.y - last.y;
    const dz = o.z - last.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d <= step) return false;
    const f = step / d;
    const cap = floorCap(J, behind);
    o.x = last.x + dx * f;
    o.y = last.y + dy * f;
    o.z = last.z + dz * f;
    if (!on || o.y >= lineAt(seam, o.x, o.z, free, cap)) return true;
    const here = lineAt(seam, last.x, last.z, free, cap);
    let lo = 0;
    if (here - last.y > step) {
      o.x = last.x;
      o.y = last.y + step;
      o.z = last.z;
      return true;
    }
    let hi = f;
    for (let i = 0; i < RISE_SEARCH; i++) {
      const g = (lo + hi) / 2;
      const x = last.x + dx * g;
      const z = last.z + dz * g;
      const y = Math.max(last.y + dy * g, lineAt(seam, x, z, free, cap));
      if ((x - last.x) ** 2 + (y - last.y) ** 2 + (z - last.z) ** 2 <= step * step) lo = g;
      else hi = g;
    }
    o.x = last.x + dx * lo;
    o.z = last.z + dz * lo;
    const need = Math.max(last.y + dy * lo, lineAt(seam, o.x, o.z, free, cap));
    // what is left of the step climbs toward the line where the search stopped (a wall ahead): never a dead stop
    const left = step * step - (o.x - last.x) ** 2 - (o.z - last.z) ** 2;
    const top = last.y + Math.sqrt(Math.max(0, left));
    o.y = Math.max(need, Math.min(top, lineAt(seam, last.x + dx * hi, last.z + dz * hi, free, cap)));
    return true;
  };
  return {
    /** Forget the offset, the last camera and the clock. */
    reset() {
      clear();
      have = false;
      lastT = null;
      lag = false;
      seen = null;
    },

    pose(cam, J, t = 0, epoch = 0, seam = null) { // the seam's ground keeps the camera over it
      const moved = journeyPose(cam, J, t);
      const dt = lastT === null ? 1 / 30 : Math.min(0.25, Math.max(1e-3, t - lastT));
      lastT = t;
      step = Math.max(MAX_STEP * 30, OWN_STEP * (cam.v ?? 0)) * dt; // a fast flight's own pace
      if (!J.kind || !active) clear(); // a journey ends and starts with no offset
      active = !!J.kind;
      if (epoch !== seen) {
        const first = seen === null;
        seen = epoch;
        // into the tunnel and out of it the picture is cut at the change (what was held goes on round the new world): so is the camera
        const cut = J.kind === 'approach' && (J.reverse || J.clear);
        if (cut) have = false;
        const take = !first && J.kind && have;
        for (const key of AXES) off[key] = take ? last[key] - moved[key] : 0;
        lag = take;
      }
      const w = J.kind && J.k > SWITCH ? 1 - sst(SWITCH, 1, J.k) : J.kind ? 1 : 0;
      const covered = coverOf(J, coverScratch).strength >= COVER_FREE;
      const turn = (J.kind ? J.k > SWITCH : lag) && have && cam.v > 0 ? (VIEW_TURN * dt * Math.PI) / 180 : Infinity;
      if (!lag && (w === 0 || !offset())) {
        // in view the floor's rise is step-limited; a held-back rise leaves the camera behind: it catches up next calls
        if (!covered && seam && have && J.kind) lag = rise(moved, J, seam);
        else clearOf(moved, J, seam);
        if (turn < Infinity && steady(moved, turn)) lag = true;
        keep(moved);
        return moved;
      }
      Object.assign(out, moved);
      for (const key of AXES) out[key] += off[key] * w;
      // a held-back step leaves the camera behind the rig's: it catches up over the next calls. Under the cover the floor
      // rises at once (the swap frame lifts tens of units); in view it is clamped first, so it is step-limited too.
      if (covered) {
        const held = limit(POS);
        lag = limit(LOOK) || held;
        clearOf(out, J, seam);
      } else {
        const held = rise(out, J, seam); // the floor's clamp, step-limited
        lag = limit(LOOK) || held;
      }
      if (turn < Infinity && steady(out, turn)) lag = true;
      keep(out);
      return out;
    },
  };
}

export function createJourney() {
  let from = null;
  let to = null;
  let age = 0;
  let move = null;
  const pose = {};
  const out = { cam: null, k: 0, done: true, kind: null };

  return {
    /** Forget the journey in hand (the next `step` starts its pair afresh). */
    reset() {
      move = null;
      from = null;
      to = null;
    },

    step(dt, { from: a, to: b, cam = null, t = 0 }) {
      if (move === null || a !== from || b !== to) {
        const j = journeyBetween(a, b);
        from = a;
        to = b;
        age = 0;
        move = null;
        out.kind = null;
        if (j) {
          move = { kind: j.kind, reverse: j.reverse, dur: JOURNEYS[j.kind].dur };
          out.kind = j.kind;
        }
      }
      if (move === null) {
        out.cam = cam;
        out.k = 1;
        out.done = true;
        from = null;
        to = null;
        return out;
      }
      age += dt;
      const k = Math.min(1, age / move.dur);
      if (cam) {
        out.cam = moveInto(pose, cam, move.kind, k, move.reverse, t);
      } else {
        out.cam = null;
      }
      out.k = k;
      out.done = k >= 1;
      if (out.done) {
        move = null;
        from = null;
        to = null;
      }
      return out;
    },
  };
}
