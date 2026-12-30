/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The world module a drawn kind stands in with (worlds/index.js has the contract). It hides the land, the sky and all that
// stands on them, flies a line of its own and hands the rig a room to roam (the seam's `tube`), whose axis follows the
// camera's height, so a kind is drawn in the room's own numbers: x across from the flight line, y up from the axis, z the world's.
//
// A kind is `{ name, forms, room, path, build(kit, seed, random, forms, mood) }`:
//   forms  its builds and the music that brings each (./forms.js), of which a visit shows two; optional. `build` is handed the names of the
//          visit's two and `mood`, the song's character when it is made (./mood.js); `s.form` is how far the visit has gone over from the first to
//          the second, 0 to 1, and `s.far` how big the change of the music is that takes it
//   room   `{ a, b, below, holdX }`: the half width and half height the camera roams (motion.js reads it as a tube)
//   path   `{ wave1, len1, wave2, len2 }`: the flight line's two waves
//   build  -> `{ objects, update(s, kit), rest(), dispose(), solid(x, y, z), room }`: the meshes, what moves on the CPU, that from its start again, what
//          else is to be freed, (for the checks) whether something stands at a place of the room, and, for a kind whose forms leave the camera different
//          rooms, the room of the moment: it stands in for the kind's own and `update` changes it

import { hashStr, mulberry } from '../rng.js';
import { TURN, pairOf } from './forms.js';
import { createKit } from './kind-kit.js';
import { moodOf, usual } from './mood.js';
import { KIND_OFF } from './places.js';
import { clamp } from '../num.js';
import { addBody, removeBody } from '../backdrop.js';

const TAU = Math.PI * 2;
const FOLLOW = 1.2;
const HOLD = 2.5;

export function createKindWorld(kind, host, lights = null, asked = null) {
  let { room } = kind;
  const way = { p1: 0, p2: 0 };
  const path = (z) => kind.path.wave1 * Math.sin((z * TAU) / kind.path.len1 + way.p1) + kind.path.wave2 * Math.sin((z * TAU) / kind.path.len2 + way.p2);
  const s = {
    x: 0, y: 0, z: 0, ref: 0, t: 0, dt: 0, axisX: 0, axisY: 0, form: 0, far: TURN.least, path,
  };
  let held = null;
  let kit = null;
  let made = null;
  let twin = null;
  let stage = null; // the light that stands in it (./lights.js)
  let kept = null; // the twin made ahead (its meshes, its two forms and the measures it was made by), for the build that follows
  let seam = null;
  let was = null;
  let background = null;
  const line = { flightX: path, flightY: () => 0 };
  const pairFor = (ctx, seed, mood) => pairOf(kind, seed, mood, undefined, ctx.still ? null : ctx.score?.before(kind.name, seed));
  const probe = () => ({ s, kit, made, kind, place: kind.name });
  return {
    name: host,
    drawn: kind.name,
    fill: null,
    off: KIND_OFF,
    journey: null,
    flight: () => line,
    formsOf: (ctx, seed) => pairFor(ctx, seed, moodOf(ctx.score, seed))?.names ?? null,
    airy: () => made?.airy?.() ?? 1,
    /** For the checks: the state, the kit and the meshes. */
    probe,
    build(ctx, seed) {
      const random = mulberry(hashStr(`kind:${kind.name}:${seed}`));
      way.p1 = random() * TAU;
      way.p2 = random() * TAU;
      held = null;
      Object.assign(s, { x: 0, y: 0, z: 0, t: 0, axisX: 0, axisY: 0, form: 0, far: TURN.least });
      const mood = kept?.mood ?? moodOf(ctx.score, seed);
      if (ctx.still) delete mood.usual; // (a still takes nothing from the page's memory)
      const pair = kept ? kept.pair : pairFor(ctx, seed, mood);
      seam = ctx.terrain ?? null;
      if (seam) {
        was = seam.height;
        seam.height = () => (held === null ? 0 : s.axisY - room.b * 1.6);
        seam.tube = room;
        seam.roamY = 0;
      }
      kit ??= createKit(ctx, kind, lights?.extraOf?.(kind.name, pair?.names ?? null, mood) ?? lights?.EXTRA ?? 0);
      kit.reset(way, seed, pair);
      if (ctx.live !== true) {
        kit.song.visit(pair !== null, seed);
        // (a still takes nothing from the page's memory, and leaves nothing in it)
        if (pair && !ctx.still) kit.song.been(kind.name, seed, pair.names[0]);
        if (!ctx.still) usual.heard(seed, mood);
      }
      made = kept?.made ?? kind.build(kit, seed, random, pair?.names ?? null, mood);
      stage = kept ? kept.stage : lights?.createRoom(kit, kind.name, pair?.names ?? null, mood, seed, asked, ctx) ?? null;
      ctx.stage = stage;
      twin = { made, pair, mood, stage };
      room = made.room ?? kind.room;
      if (seam) seam.tube = room;
      if (kept) made.rest?.(); // (what it carries from frame to frame begins here, whatever the twin was shown)
      kept = null;
      for (const o of made.objects) addBody(ctx, o);
      // (what stands in the light is drawn at the picture's own resolution)
      for (const o of stage?.objects ?? []) ctx.scene.add(o);
      background = ctx.scene.background?.clone?.() ?? null;
      ctx.scene.background?.set?.(0x020304);
    },
    handOver(at) {
      if (!made) return;
      kept = twin;
      for (const o of [...made.objects, ...(stage?.objects ?? [])]) at.scene.remove(o);
      made = null;
      stage = null;
    },
    update(ctx, frame) {
      ctx.shading.sync(frame);
      const { cam } = frame;
      const dt = frame.dt || 0;
      const rise = cam.y - (seam?.roamY ?? 0);
      const across = cam.x - path(cam.z);
      if (held === null) {
        held = rise;
        s.axisX = 0;
      } else {
        const k = 1 - Math.exp(-dt / FOLLOW);
        held = clamp(held + (rise - held) * k, rise - HOLD, rise + HOLD);
        s.axisX = clamp(s.axisX - s.axisX * k, across - room.holdX, across + room.holdX);
      }
      s.axisY = held + room.below * room.b;
      s.x = cam.x;
      s.y = cam.y;
      s.z = cam.z;
      s.ref = cam.anchorZ ?? cam.z; // (the flight's place: while time is held the camera leaves it)
      s.t = frame.u?.time ?? 0;
      s.dt = dt;
      kit.update(ctx, frame, s);
      made.update?.(s, kit);
      ctx.placed = probe;
      stage?.update(ctx, frame, s);
    },
    dispose(ctx) {
      if (made) {
        for (const o of made.objects) removeBody(ctx, o);
        made.dispose?.();
      }
      for (const o of stage?.objects ?? []) removeBody(ctx, o);
      stage?.dispose();
      ctx.stage = null;
      stage = null;
      made = null;
      // (what is handed over is in `kept`, and is drawn with the kit it was made with)
      twin = null;
      if (!kept) {
        kit?.dispose();
        kit = null;
      }
      if (seam && was) {
        seam.height = was;
        seam.tube = null;
        seam.roamY = 0;
      }
      seam = null;
      was = null;
      if (background) ctx.scene.background?.copy?.(background);
      background = null;
    },
  };
}
