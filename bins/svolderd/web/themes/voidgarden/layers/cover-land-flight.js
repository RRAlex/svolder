/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The camera over the cover's landscape (layers/cover-land-plan.js): it climbs from the flight until the picture is seen
// whole, sways over it while it plays, dives on the drop and flies low along a lane that winds through the columns, climbs out
// over the far edge and hands back to the flight. At Calm it only glides over the top. Pure: a pose is a function of the
// stage's state, the place and the flight's own camera, so nothing here can drift.
//
//   createFlight(field)      `{ lay(place, standsAt, heightAt), offLane(x, z), pose(cam, s, place, aspect), parkZ(s, place, z), held }`
//     lay       once the field is placed: the lane's height, clear of the columns under it (`standsAt(x, z)`, columns) and,
//               beyond the far edge, of the land (`heightAt(x, z)`, units)
//     offLane   the units the column (x, z) is off the lane
//     pose      moves `cam` (the flight's: x, y, z, look point, fov, roll) as far as the stage has taken it; `held` is that share
//     parkZ     where the flight itself waits meanwhile, just short of the far edge, or null while it flies on
//   SHARE_HELD              the share from which the picture is the stage's alone

import { COVER_LAND } from './cover-land-plan.js';
import { clamp, lerp as mix, sst as smooth } from '../num.js';

export const SHARE_HELD = 0.999;
const STEPS = 200;
/** How far past the far edge the lane is laid (the picture's depth is 1). */
const REACH = 1.3;
/** The camera's height over the tops under it. */
const OVER = 2.6;
const DEG = Math.PI / 180;

export function createFlight(field) {
  const { halfX, halfZ, cols, rows, pitch } = field;
  const lane = new Float32Array(STEPS + 1);
  const need = new Float32Array(STEPS + 1);
  const wide = Math.min(halfX * 0.36, 27);
  /** The lane's step to the side at `k` (0 the near edge, 1 the far one). */
  const sideAt = (k) => wide * (0.05 - Math.sin(k * 5.6 + 0.1) * smooth(-0.05, 0.3, k) * (1 - 0.6 * smooth(0.85, 1.2, k)));
  const slopeAt = (k) => (sideAt(k + 0.01) - sideAt(k - 0.01)) / 0.02;
  const high = {};
  const low = {};

  function laneAt(k) {
    const v = clamp(k / REACH) * STEPS;
    const n = Math.min(STEPS - 1, Math.floor(v));
    return lane[n] + (lane[n + 1] - lane[n]) * (v - n);
  }

  /** The share of the picture's depth flown at `r` of the flight: slowly at first, out of the dive. */
  const wayOf = (r) => -0.02 + (1.14 * (r - 0.09 * (1 - Math.exp(-9 * r)))) / 0.91;

  const flight = {
    held: 0,
    sideAt,
    laneAt,
    wayOf,
    offLane(x, z) {
      const k = (z + 0.5) / rows;
      const across = (x - (cols - 1) / 2) * pitch - sideAt(k);
      const slope = slopeAt(k) / (2 * halfZ);
      return Math.abs(across) / Math.hypot(1, slope);
    },
    lay(place, standsAt, heightAt) {
      for (let n = 0; n <= STEPS; n++) {
        const k = (n / STEPS) * REACH;
        const x = sideAt(k);
        const cx = Math.round(x / pitch + (cols - 1) / 2);
        const cz = Math.round(k * rows - 0.5);
        let top = 0;
        for (let a = -1; a <= 1; a++) for (let b = -2; b <= 2; b++) top = Math.max(top, standsAt(cx + a, cz + b));
        if (k > 0.8) {
          const z = place.z + halfZ - k * 2 * halfZ;
          for (let a = -4; a <= 4; a += 4) top = Math.max(top, (heightAt(place.x + x + a, z) - place.y + 0.8) * smooth(0.8, 0.95, k));
        }
        need[n] = top;
      }
      for (let n = 0; n <= STEPS; n++) {
        let sum = 0;
        let w = 0;
        for (let d = -16; d <= 16; d++) {
          const g = Math.exp(-(d * d) / 70);
          sum += need[clamp(n + d, 0, STEPS)] * g;
          w += g;
        }
        lane[n] = Math.max(sum / w, need[n] - 0.5);
      }
      for (let pass = 0; pass < 8; pass++) for (let n = 1; n < STEPS; n++) lane[n] = Math.max(lane[n], (lane[n - 1] + lane[n + 1]) / 2 - 0.02);
    },
    parkZ(s, place, z) {
      if (flight.held < SHARE_HELD || s.phase === 'leave' || s.phase === 'off') return null;
      return Math.min(z, place.z + halfZ - wayOf(COVER_LAND.leaveAt) * 2 * halfZ);
    },
    pose(cam, s, place, aspect = 1.6) {
      if (s.phase === 'off') {
        flight.held = 0;
        return cam;
      }
      const q = smooth(0.15, 3, s.t) * (s.phase === 'leave' ? 1 - smooth(0.1, COVER_LAND.leaveS - 0.1, s.leave) : 1);
      flight.held = q;
      if (q <= 0) return cam;
      const calm = s.calm;
      const run = s.run;
      // over the picture: as far off as it takes to see its whole width, coming slowly nearer
      const fov = 56;
      const seen = Math.tan((fov / 2) * DEG) * aspect;
      const near = 1 - Math.exp(-Math.max(0, s.t - 3) * 0.07);
      const back = halfZ + 32 - 22 * near;
      const up = 78 - 20 * near;
      const far = clamp((halfX * 1.1) / (seen * Math.hypot(back, up)), 0.62, 2);
      const over = calm && s.since >= 0 ? smooth(0, 1, run) : 0;
      high.x = place.x + 0.44 * halfX * Math.sin(s.t * 0.36 - 0.9) * smooth(1.6, 4.4, s.t);
      high.y = place.y + up * far * (1 - 0.42 * over);
      high.z = place.z + back * far - 2.1 * halfZ * over;
      const lookZ = place.z - 3 - 2 * halfZ * over;
      if (calm || s.since < 0) {
        cam.x = mix(cam.x, high.x, q);
        cam.y = mix(cam.y, high.y, q);
        cam.z = mix(cam.z, high.z, q);
        cam.lookX = mix(cam.lookX, place.x, q);
        cam.lookY = mix(cam.lookY, place.y + 2, q);
        cam.lookZ = mix(cam.lookZ, lookZ, q);
        cam.roll = mix(cam.roll, (calm ? 0 : 0.05) * Math.sin(s.t * 0.42), q);
        cam.fov = mix(cam.fov, fov, q);
        return cam;
      }
      const k = wayOf(run);
      const ahead = 0.17 * Math.min(1, 75 / halfZ);
      const out = smooth(0.84, 1.16, k);
      const tall = (v) => place.y + laneAt(v) + OVER + 7 * smooth(0.86, 1.2, v);
      low.x = place.x + sideAt(k);
      low.y = tall(k);
      low.z = place.z + halfZ - k * 2 * halfZ;
      const lookX = place.x + sideAt(k + ahead);
      const lookY = tall(k + ahead) - 1.1 + 1.2 * out;
      const lookLow = low.z - ahead * 2 * halfZ;
      const drop = smooth(0, 1.05, s.since);
      const turn = smooth(0.05, 0.95, s.since);
      cam.x = mix(cam.x, mix(high.x, low.x, drop), q);
      cam.y = mix(cam.y, mix(high.y, low.y, drop), q);
      cam.z = mix(cam.z, mix(high.z, low.z, drop), q);
      cam.lookX = mix(cam.lookX, mix(place.x, lookX, turn), q);
      cam.lookY = mix(cam.lookY, mix(place.y + 2, lookY, turn), q);
      cam.lookZ = mix(cam.lookZ, mix(lookZ, lookLow, turn), q);
      // it leans into the lane's bends
      const bend = (slopeAt(k + 0.05) - slopeAt(k - 0.05)) / (2 * halfZ);
      const roll = mix(0.05 * Math.sin(s.t * 0.42), clamp(-bend * 0.75, -0.3, 0.3) * (1 - out), smooth(0.4, 1.4, s.since));
      cam.roll = mix(cam.roll, roll, q);
      cam.fov = mix(cam.fov, mix(fov, 72 + 14 * Math.exp(-2.2 * s.since), drop), q);
      return cam;
    },
  };
  return flight;
}
