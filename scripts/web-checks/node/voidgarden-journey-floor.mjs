// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the journey camera's ground floor (vj/journey.js clearOf): the floor eases in at
// the start of a journey and out at its end (no one-frame lift or drop of the rig's hard floor), and once the cover
// is below one half the floor never steps the camera more than 2 units in a 30th of a second, over every journey
// kind and 20 seed pairs; the camera stays over the floor's clearance line (eased like the floor) all through a
// journey while keeping that step cap. Run: node voidgarden-journey-floor.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { JOURNEY_V, createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { createModules } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import {
  CLEAR, FLOOR_CLEAR, FLOOR_EASE, FLOOR_RATE, FLOOR_SLOPE, JOURNEYS, coverOf, createJourneyCam,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const mods = createModules();

ok('the_floor_eases_in_at_a_journey_start_and_out_at_its_end', () => {
  // a rig sitting on its hard floor (1.3 over flat ground): the clamp wants 2.4, 1.1 u higher
  const seam = { height: () => 0, floorAt: null };
  const rig = () => ({
    x: 0, y: 1.3, z: 0, lookX: 0, lookY: 1, lookZ: -10,
  });
  for (const kind of Object.keys(JOURNEYS)) {
    const frames = Math.round(JOURNEYS[kind].dur * 30);
    const cam = createJourneyCam();
    const free = createJourneyCam();
    let prevLift = 0;
    let worst = 0;
    let peak = 0;
    for (let i = 0; i <= frames; i++) {
      const J = i < frames ? { kind, k: i / frames } : { kind: null, k: 1 };
      const lift = cam.pose(rig(), J, i / 30, 0, seam).y - free.pose(rig(), J, i / 30, 0, null).y;
      worst = Math.max(worst, Math.abs(lift - prevLift));
      peak = Math.max(peak, lift);
      prevLift = lift;
    }
    worst = Math.max(worst, Math.abs(prevLift));
    assert.ok(peak > 0.05, `${kind}: the floor does lift the rig (${peak.toFixed(2)} u)`);
    assert.ok(worst < 0.3, `${kind}: the floor's lift changes ${worst.toFixed(2)} u in one frame`);
  }
});

const seamOf = (kind, seed) => {
  const t = createTerrain(seed);
  const seam = { height: t.height, riverX: t.riverX, floorAt: null };
  const f = kind === 'ground' ? null : mods[kind].flight(seam);
  seam.flightX = f?.flightX ?? ((z) => seam.riverX(z));
  seam.flightY = f?.flightY ?? (() => 0);
  seam.floorAt = f?.floorAt ?? null;
  return seam;
};
const stepRig = (rig, terrain, i) => rig.step(1 / 30, {
  motion: 'full', features: { loud: 0.45}, cues: {},
  director: { section: 'build', groove: { energy: 0.4, bar: (i / 30) % 1, kick: 0 }, beat: i / 15 },
  events: [], aspect: 1.6, terrain,
});

/** The worst step (units per 1/30 s) of the camera while the cover is below one half, one pair of seeds. */
function worstLowCover(kind, mod, reverse, s) {
  const { from } = mod.journey;
  const a = reverse ? kind : from;
  const b = reverse ? from : kind;
  const first = seamOf(a, s);
  const second = seamOf(b, s * 7.31 + 0.5);
  const rig = createRig({ seed: s });
  const cam = createJourneyCam();
  const dur = JOURNEYS[mod.journey.kind].dur;
  const J = { kind: mod.journey.kind, from, to: kind, reverse, age: 0, dur, k: 0, switched: false };
  let terrain = first;
  let epoch = 0;
  const warm = 30 * (20 + (s % 7) * 9);
  for (let i = 0; i < warm; i++) stepRig(rig, terrain, i);
  let prev = null;
  let worst = 0;
  const c = {};
  for (let i = 0; i < Math.round(dur * 30) + 60; i++) {
    J.k = Math.min(1, i / 30 / dur);
    if (J.k >= 0.5 && terrain === first) { terrain = second; epoch++; }
    stepRig(rig, terrain, warm + i);
    const o = cam.pose(rig.cam, J.k < 1 ? J : { kind: null }, i / 30, epoch, terrain);
    const p = { x: o.x, y: o.y, z: o.z };
    coverOf(J, c);
    if (prev && J.k > 0.5 && J.k < 1 && c.strength < 0.5) {
      worst = Math.max(worst, Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z));
    }
    prev = p;
  }
  return worst;
}

ok('the_floor_never_steps_the_camera_over_2_u_once_the_cover_is_below_half_over_every_kind_and_20_seed_pairs', () => {
  let runs = 0;
  let worst = 0;
  for (const [kind, mod] of Object.entries(mods)) {
    if (!mod.journey) continue;
    for (const reverse of [false, true]) {
      for (let s = 1; s <= 20; s++) {
        runs++;
        const w = worstLowCover(kind, mod, reverse, s);
        worst = Math.max(worst, w);
        assert.ok(w <= 2, `${kind}${reverse ? ' reversed' : ''} seed ${s}: stepped ${w.toFixed(2)} u`);
      }
    }
  }
  assert.ok(runs >= 100, `ran ${runs} journeys`);
  console.log(`  ${runs} runs, worst low-cover step ${worst.toFixed(2)} u`);
});

/** The floor's ease at the ends: the most it lifts the camera, in the FLOOR_EASE frames nearest the start or the end
 * FLOOR_RATE a frame plus FLOOR_SLOPE a unit the camera is held back across the land (`behind`), no limit further in. */
const easeOf = (kind, k, behind) => {
  const f = 30 * JOURNEYS[kind].dur * Math.min(k, 1 - k);
  return f < FLOOR_EASE ? FLOOR_RATE * f + FLOOR_SLOPE * behind : Infinity;
};
/** The clearance line under a place: the land + CLEAR, the world's own floor + FLOOR_CLEAR. */
const lineOf = (seam, x, z) => {
  const f = seam.height(x, z) + CLEAR;
  return seam.floorAt ? Math.max(f, seam.floorAt(x, z) + FLOOR_CLEAR) : f;
};

/** The usual drive of the rig (the other cases') and a louder one, whose pair 74.91 / 303.6 takes the tunnel's
 * approach up a 3.6 u step in the land in view (a wall the camera must climb, not stop at). */
const DRIVES = {
  usual: { loud: 0.45, energy: 0.4, warm: (s) => 30 * (20 + (s % 7) * 9) },
  loud: { loud: 0.5, energy: 0.5, warm: (s) => Math.round(30 * (15 + (s % 5) * 7)) },
  // (a drop at 128 bpm: the flight rushes until the journey takes it down to the journey's own pace)
  rush: { loud: 0.6, energy: 0.8, warm: (s) => 30 * (12 + (s % 4) * 3), rush: true },
};
const WALL = [74.91, 303.6];

/** One pair of seeds: the least room over the eased clearance line through the journey, the worst step while the
 * cover is below one half (the journey and the 2 s after it) and the frames in view the camera stood still while the
 * same camera with no floor (`free`) moved. Where `free` is under the line, the eased line is the line, or the ease's
 * most over `free` near the ends (held back by the distance from the camera's last place to `free`). */
function floorRun(kind, mod, reverse, sa, sb, drive = DRIVES.usual) {
  const { from } = mod.journey;
  const first = seamOf(reverse ? kind : from, sa);
  const second = seamOf(reverse ? from : kind, sb);
  const rig = createRig({ seed: sa });
  const cam = createJourneyCam();
  const free = createJourneyCam();
  const dur = JOURNEYS[mod.journey.kind].dur;
  const J = { kind: mod.journey.kind, from, to: kind, reverse, age: 0, dur, k: 0, switched: false };
  const none = { kind: null };
  const V = drive.rush ? Object.assign(createV(), { part: 'drop', partAge: 9, level: 1 }) : null;
  const beatOf = (i) => (i / 30) * (128 / 60);
  const step1 = drive.rush ? (i) => rig.step(1 / 30, {
    motion: 'full', features: { loud: drive.loud, bass: 0.7, flux: 0.4 }, cues: {},
    director: { section: 'drop', sections: 1, bpm: 128, groove: { energy: drive.energy, bar: (beatOf(i) / 4) % 1, kick: 0 }, beat: beatOf(i) },
    events: Math.floor(beatOf(i)) !== Math.floor(beatOf(i - 1)) ? [{ type: 'beat', beat: Math.floor(beatOf(i)), bpm: 128 }, { type: 'kick', amp: 1 }] : [],
    aspect: 1.6, terrain, vj: V,
  }) : (i) => rig.step(1 / 30, {
    motion: 'full', features: { loud: drive.loud }, cues: {},
    director: { section: 'build', groove: { energy: drive.energy, bar: (i / 30) % 1, kick: 0 }, beat: i / 15 },
    events: [], aspect: 1.6, terrain,
  });
  let terrain = first;
  let epoch = 0;
  const warm = drive.warm(sa);
  for (let i = 0; i < warm; i++) step1(i);
  let prev = null;
  let prevFree = null;
  let room = Infinity;
  let roomAt = 0;
  let step = 0;
  let stepAt = 0;
  let stalls = 0;
  let stallAt = 0;
  let over = 0;
  let own = null;
  let pace = Infinity;
  const c = {};
  for (let i = 0; i < Math.round(dur * 30) + 60; i++) {
    J.k = Math.min(1, i / 30 / dur);
    if (J.k >= 0.5 && terrain === first) { terrain = second; epoch++; }
    if (V) V.journey.kind = J.k < 1 ? J.kind : null;
    step1(warm + i);
    const now = J.k < 1 ? J : none;
    if (V && J.k > 0.3 && J.k < 0.9) pace = Math.min(pace, rig.flightV());
    const f = free.pose(rig.cam, now, i / 30, epoch, null);
    const fp = { x: f.x, y: f.y, z: f.z };
    const o = cam.pose(rig.cam, now, i / 30, epoch, terrain);
    const p = { x: o.x, y: o.y, z: o.z };
    coverOf(now, c);
    if (now.kind) {
      const line = lineOf(terrain, p.x, p.z);
      const behind = prev ? Math.hypot(fp.x - prev.x, fp.z - prev.z) : 0;
      const eased = line > fp.y ? Math.min(line, fp.y + easeOf(J.kind, J.k, behind)) : line;
      if (p.y - eased < room) { room = p.y - eased; roomAt = J.k; }
    }
    if (prev && c.strength < 0.5) {
      const d = Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      if (d > step) { step = d; stepAt = J.k; }
      // (the flight's own move, with its kicks, its climbs and its weave)
      over = Math.max(over, d - Math.max((1.35 * rig.flightV()) / 30, 1.05 * Math.hypot(rig.cam.x - own.x, rig.cam.y - own.y, rig.cam.z - own.z)));
      const moved = Math.hypot(fp.x - prevFree.x, fp.y - prevFree.y, fp.z - prevFree.z);
      if (now.kind && moved > 0.05 && d < 1e-3) { stalls++; stallAt = J.k; }
    }
    prev = p;
    prevFree = fp;
    own = { x: rig.cam.x, y: rig.cam.y, z: rig.cam.z };
  }
  return { room, roomAt, step, stepAt, stalls, stallAt, over, pace };
}

ok('the_camera_keeps_its_clearance_and_the_2_u_step_cap_together_and_never_stalls_over_every_kind_both_ways', () => {
  let runs = 0;
  let room = Infinity;
  let step = 0;
  for (const [kind, mod] of Object.entries(mods)) {
    if (!mod.journey) continue;
    for (const reverse of [false, true]) {
      const pairs = [];
      for (let s = 1; s <= 20; s++) pairs.push([s, s * 7.31 + 0.5, DRIVES.usual]);
      pairs.push([WALL[0], WALL[1], DRIVES.loud]);
      for (const [sa, sb, drive] of pairs) {
        runs++;
        const r = floorRun(kind, mod, reverse, sa, sb, drive);
        const label = `${kind}${reverse ? ' reversed' : ''} seeds ${sa} / ${sb}`;
        assert.ok(r.room >= -1e-6, `${label} k ${r.roomAt.toFixed(2)}: ${(-r.room).toFixed(2)} u under the clearance line`);
        assert.ok(r.step <= 2, `${label} k ${r.stepAt.toFixed(2)}: stepped ${r.step.toFixed(2)} u with the cover below half`);
        assert.equal(r.stalls, 0, `${label} k ${r.stallAt.toFixed(2)}: the camera stood still ${r.stalls} frames in view`);
        room = Math.min(room, r.room);
        step = Math.max(step, r.step);
      }
    }
  }
  assert.ok(runs >= 100, `ran ${runs} journeys`);
  console.log(`  ${runs} runs, least room over the line ${room.toFixed(3)} u, worst low-cover step ${step.toFixed(2)} u`);
});

ok('a_rush_goes_into_a_journey_at_its_pace_with_the_clearance_and_no_step_far_over_the_flights_own', () => {
  let runs = 0;
  let room = Infinity;
  let pace = Infinity;
  for (const [kind, mod] of Object.entries(mods)) {
    if (!mod.journey) continue;
    for (const reverse of [false, true]) {
      for (let s = 1; s <= 8; s++) {
        runs++;
        const r = floorRun(kind, mod, reverse, s, s * 7.31 + 0.5, DRIVES.rush);
        const label = `${kind}${reverse ? ' reversed' : ''} seed ${s}`;
        assert.ok(r.room >= -1e-6, `${label} k ${r.roomAt.toFixed(2)}: ${(-r.room).toFixed(2)} u under the clearance line`);
        assert.ok(r.step <= 2 || r.over <= 0, `${label} k ${r.stepAt.toFixed(2)}: stepped ${r.step.toFixed(2)} u, ${r.over.toFixed(2)} over what the flight's own speed gives`);
        assert.equal(r.stalls, 0, `${label} k ${r.stallAt.toFixed(2)}: the camera stood still ${r.stalls} frames in view`);
        room = Math.min(room, r.room);
        pace = Math.min(pace, r.pace);
      }
    }
  }
  assert.ok(runs >= 40, `ran ${runs} journeys`);
  console.log(`  ${runs} runs into a journey from a rush, least room over the line ${room.toFixed(3)} u, slowest in it ${pace.toFixed(1)} units a second of ${JOURNEY_V}`);
});

console.log(`${n} ok`);
