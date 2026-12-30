/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The world module a drawn land stands in for the ground with (worlds/index.js has the contract). It hides the river
// valley and all that stands on it, puts the land's own height on the terrain the camera, the hero and the plans read,
// and makes the land's meshes when the world is built.
//
// A land is `{ name, forms, altMax, plan(seed, line, random, forms, mood), height(P, s, x, z, detail), blocked(P, s, x, y, z), solid, hollow, level, lift, build(kit, P) }`:
//   forms     its builds and the music that brings each (./forms.js), of which a visit shows two; optional
//   plan      the numbers of the visit; `line(z)` is the flight line, `forms` the names of the visit's two, `mood` the song's character when it is
//             made (./mood.js). The plan carries them on as `P.forms`, `P.formNo` (their numbers) and `P.mood` (the first two null for a land of one form)
//   height    the ground under a place, what the flight keeps its clearance over; `detail` (a number of octaves) comes with it when somebody else asks
//   blocked   whether something stands or hangs near a place (the camera's turns give way to it); optional
//   solid     whether something may really be there (what the checks hold the camera to; `blocked` when a land has none)
//   hollow    how far the land is closed round the flight now, 0 to 1 (inside a wave the view may turn slowly round); optional
//   altMax    how high over the ground the flight may go under what hangs over it; optional
//   roof      the same for the visit `P`, null for none, when it is not one number for every form; optional
//   level     the level the look is measured from (the mean of the ground ahead, when a land has none)
//   lift      units the flight is raised by (`flightY`); optional
//   build     the meshes: `{ objects, update(frame, s, pulse, song) }` (`pulse` the springs and hits of ./kit.js, `song` ./score.js's numbers)
// `s` is the land's state of the moment, `{ x, z, t, form, far }` (the camera's place, the scene's seconds, how far the visit has gone over from the
// first form to the second, 0 to 1, and how big the change of the music is that takes it) and what the land adds.
// The meshes made ahead are the ones shown (`handOver`). A land's own `update` never runs on them before that, so what it keeps
// from frame to frame (the last hits it has seen, where its next light falls) starts from rest.

import { hashStr, mulberry } from '../rng.js';
import { TURN, pairOf } from './forms.js';
import { createKit } from './kit.js';
import { hiddenOn, letIn } from './mix.js';
import { createStand } from './mix-stand.js';
import { moodOf, usual } from './mood.js';
import { LAND_OFF } from './places.js';
import { addBody, removeBody } from '../backdrop.js';

/** How high over the ground the flight may go in the visit `P` to a land, null for no limit. */
export const roofOf = (land, P) => land.roof?.(P) ?? land.altMax ?? null;

export function createProtoWorld(land, createStage = null, asked = null) {
  let stage = null;
  let P = null;
  let made = null;
  let swapped = null;
  let kit = null;
  let kept = null; // the plan and the meshes of the twin made ahead, for the build that follows
  const s = { x: 0, y: 0, z: 0, t: 0, form: 0, far: TURN.least };
  const lineOf = (terrain) => terrain.ground?.flightX ?? terrain.riverX;
  const pairFor = (ctx, seed, mood) => pairOf(land, seed, mood, undefined, ctx.still ? null : ctx.score?.before(land.name, seed));
  const probe = () => ({ P, s, made, land, place: land.name });
  const module = {
    name: 'ground',
    proto: land.name,
    fill: null,
    off: hiddenOn(land.name, LAND_OFF),
    flight: (terrain) => {
      const line = lineOf(terrain);
      return {
        flightX: line,
        flightY: () => land.lift ?? 0,
        // the level the look is measured from: the mean of the land under the line ahead
        groundY: (z) => {
          if (land.level) return land.level(P, s);
          let sum = 0;
          for (let i = 0; i < 6; i++) sum += Math.max(0, land.height(P, s, line(z - i * 12), z - i * 12));
          return sum / 6;
        },
        altMax: roofOf(land, P),
        blocked: land.blocked ? (x, y, z) => land.blocked(P, s, x, y, z) : null,
        hollow: land.hollow ? () => land.hollow(P, s) : null,
      };
    },
    formsOf: (ctx, seed) => pairFor(ctx, seed, moodOf(ctx.score, seed))?.names ?? null,
    /** For the checks: the plan, the state and the meshes. */
    probe,
    build(ctx, seed) {
      const terrain = ctx.terrain;
      Object.assign(s, { x: 0, y: 0, z: 0, t: 0, form: 0, far: TURN.least });
      if (kept) P = kept.P;
      else {
        const mood = moodOf(ctx.score, seed);
        if (ctx.still) delete mood.usual; // (a still takes nothing from the page's memory)
        const pair = pairFor(ctx, seed, mood);
        P = land.plan(seed, lineOf(terrain), mulberry(hashStr(`proto:${land.name}:${seed}`)), pair?.names ?? null, mood);
        Object.assign(P, { mood, forms: pair?.names ?? null, formNo: pair?.no ?? null });
      }
      P.line = lineOf(terrain);
      const mirror = ctx.land?.mirror;
      if (mirror) {
        swapped = { mirror, was: mirror.height };
        mirror.height = (x, z, detail) => land.height(P, s, x, z, detail);
      }
      ctx.land.sync({ cam: { x: 0, y: 0, z: 0 } });
      kit ??= createKit(ctx);
      kit.reset(P);
      if (ctx.live !== true) {
        kit.song.visit(P.forms !== null, seed);
        // (a still takes nothing from the page's memory, and leaves nothing in it)
        if (P.forms && !ctx.still) kit.song.been(land.name, seed, P.forms[0]);
        if (!ctx.still && P.mood) usual.heard(seed, P.mood);
      }
      // (what the land's materials read of the stage is there before they are made)
      stage = kept ? kept.stage : createStage?.(kit, P, land.name, seed, asked, ctx) ?? null;
      kit.over.stage = stage;
      kit.over.ground = (x, z) => land.height(P, s, x, z);
      kit.over.held = letIn('beacons', land.name);
      kit.over.fire = letIn('fire', land.name);
      ctx.stage = stage;
      made = kept?.made ?? land.build(kit, P);
      kept = null;
      // (where the page's own things stand on it, for the layers that draw them)
      ctx.stand = ['beacons', 'city', 'fire'].some((name) => letIn(name, land.name)) ? createStand(land.name, { P, s, kit, made, level: (name) => ctx.meets?.level(name) ?? 0 }) : null;
      for (const o of made.objects) addBody(ctx, o);
      // what hangs over the land is drawn at the picture's own resolution
      for (const o of stage?.objects ?? []) ctx.scene.add(o);
    },
    handOver(at) {
      if (!made) return;
      kept = { P, made, stage };
      for (const o of [...made.objects, ...(stage?.objects ?? [])]) at.scene.remove(o);
      made = null;
      stage = null;
    },
    update(ctx, frame) {
      ctx.land.sync(frame);
      s.x = frame.cam.x;
      s.y = frame.cam.y;
      s.z = frame.cam.anchorZ ?? frame.cam.z;
      s.t = frame.u?.time ?? 0;
      kit.update(ctx, frame, s);
      if (ctx.live !== true) made.update?.(frame, s, kit.pulse, kit.song);
      ctx.stand?.step(frame);
      ctx.placed = probe;
      stage?.update(ctx, frame, s);
    },
    dispose(ctx) {
      if (made) for (const o of made.objects) removeBody(ctx, o);
      made?.dispose?.();
      ctx.stand = null;
      ctx.stage = null;
      for (const o of stage?.objects ?? []) removeBody(ctx, o);
      stage?.dispose();
      stage = null;
      // (what is handed over still reads the kit's tables)
      if (!kept) kit?.free();
      made = null;
      if (swapped) swapped.mirror.height = swapped.was;
      swapped = null;
    },
  };
  return module;
}
