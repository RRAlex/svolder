/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Where a centre kind sits: the spot the camera's shots expect the centre piece at (23 units down the flight line, at
// the height the sphere hangs at). Pure: numbers in, numbers out, nothing allocated per call.
//
//   SPOT_AHEAD                    the distance down the flight line, world units
//   spotAt(z, cam, terrain, out)   writes `out.x/y/z` (and `out.ground`, the ground's height on the line): the spot on the
//                                 flight line at `z`, for the flight `cam` (`x`, `y`, `z`, `anchorY`, `anchorZ`) over
//                                 `terrain` (`height`, `flightX` or `riverX`, `tube`); returns `out`
//   spotOf(cam, terrain, out)      the spot `SPOT_AHEAD` units down the line from the camera's anchor
//   recordAt(out, { t, sdt }, size, at, foot)
//                                 writes the record of a piece that has no swarm (../centre.js `createHeroRecord`): so big, its middle
//                                 `at`, its light from `foot`

/** Units down the flight line the centre piece hangs at (the camera's shots pivot on this spot). */
export const SPOT_AHEAD = 23;

/** The height over the ground the sphere hangs at: its floor, and the rise the shots count on. */
const HANG = 4.1;
const LIFT = 0.6;

const FLAT = Object.freeze({ height: () => 0, riverX: () => 0 });

export function spotAt(z, cam, terrain, out) {
  const t = terrain ?? FLAT;
  const cy = cam.anchorY ?? cam.y;
  const x = (t.flightX ?? t.riverX)(z);
  const ground = Math.max(t.height(x, z), 0);
  out.x = x;
  out.z = z;
  out.ground = ground;
  out.y = (t.tube ? cy - 1 : Math.max(ground + HANG, cy * 0.35 + HANG)) + LIFT;
  return out;
}

export const spotOf = (cam, terrain, out) => spotAt((cam.anchorZ ?? cam.z) - SPOT_AHEAD, cam, terrain, out);

export function recordAt(out, { t, sdt }, size, at, foot = at) {
  out.t = t;
  out.sdt = sdt;
  out.at.x = at.x;
  out.at.y = at.y;
  out.at.z = at.z;
  out.at.size = size;
  out.pos[0] = foot.x;
  out.pos[1] = foot.y;
  out.pos[2] = foot.z;
  out.hs = size;
  out.form = 0;
  out.swarm = 0;
  out.kick = 0;
  out.lift = 0;
  out.px = 1;
  out.foc = 1;
}
