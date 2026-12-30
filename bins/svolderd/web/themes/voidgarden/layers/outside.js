/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The daylight at the end of a tunnel: while the flight leaves one (the `approach` journey run back), the scene that is coming opens in the vanishing
// point, in its own light (tsl/outside.js), and comes nearer beat by beat (vj/way-out.js). It stands in any passage that says where its middle runs
// (`ctx.terrain`: `flightX`, `tube`, `axis` or `height`): the tube of worlds/tunnel.js and the drawn rooms (proto/kind-world.js). It draws nothing else, so a scene
// without such a flight costs nothing; it is made with the page, so no flight waits for it.
//
//   createOutside(ctx)   `{ object, update(frame, J), dispose() }`, a part of layers/journey-cover.js. `J` the journey under way or null. While it
//                        runs, `ctx.wayOut` `{ on, x, y, r }` is where the opening stands on the screen (its middle, 0 to 1, y down, and half its height
//                        in screen heights): tsl/way-out.js goes on from there.

import { airAhead } from './atmo/ahead.js';
import { createTerrain } from './land.js';
import { shading } from './sky.js';
import { groundOf, outsideMaterial, outsideUniforms } from '../tsl/outside.js';
import { END_AT } from '../tsl/tunnel-ends.js';
import { hostOfWorld } from '../proto/places.js';
import { MANNERS, leaveOf, nearOf } from '../vj/way-out.js';
import { roundOf } from '../shapes.js';

export function createOutside(ctx) {
  const { T } = ctx;
  const U = outsideUniforms(ctx);
  const mesh = new T.Mesh(roundOf(T, 72, 3), outsideMaterial(ctx, U));
  mesh.name = 'tunnel-outside';
  mesh.frustumCulled = false;
  mesh.visible = false;
  // (before everything else that is laid over the picture: the lamps and the dust in the tunnel stand before it)
  mesh.renderOrder = -5;
  const middle = new T.Vector3();
  const rim = new T.Vector3();
  const spot = { on: false, x: 0.5, y: 0.5, r: 0 };
  const next = { seed: 0, kind: 'ground', hexes: ['#7fe0ff', '#ff7a4d'], river: null };
  let air = null; // the atmosphere over the coming scene: `{ name, write, k }`
  let on = false;
  let from = 0; // where along the flight its way is counted from

  const shut = () => {
    if (mesh.visible) mesh.visible = false;
    if (on) ctx.wayOut = null;
    on = false;
  };

  /** The light of the scene that is coming, into the uniforms the round reads. */
  const light = (frame, J, first) => {
    if (first) {
      Object.assign(next, { seed: J.nextSeed ?? 0, kind: hostOfWorld(J.nextKind ?? 'ground'), hexes: frame.coming?.() ?? frame.palette ?? next.hexes });
      next.river = { riverX: createTerrain(next.seed).riverX };
      const { hills, water, pale, lines, none } = groundOf(J.nextKind);
      U.ground.value.set(hills, water, pale, lines);
      U.none.value = none;
      U.seed.value = Math.abs(next.seed) % 97;
      const { torn, round: teeth, arms, wave } = J.manner ?? MANNERS.plates;
      U.torn.value = 0.05 + 0.09 * Math.min(torn, 3);
      U.teeth.value = teeth;
      U.star.value.set(arms, wave > 0 ? 0.24 : 0);
      air = null;
    }
    const { coming } = shading(ctx);
    coming.write(next, frame);
    // the atmosphere is picked when the scene is made ahead, which may come a moment after the first look at it
    const name = ctx.atmo?.ahead ?? null;
    if (name !== (air?.name ?? null)) air = name === null ? null : { name, write: airAhead(ctx, name, next), k: first ? 1 : 0 };
    if (air?.write) {
      air.k = Math.min(1, air.k + (frame.dt ?? 0) * 1.5);
      air.write(coming.env, frame, air.k);
    }
    // the blacklight's own picture (its pass, where it runs)
    const inks = ctx.atmo?.wfx !== false && frame.budget?.wfx !== false ? air?.write?.inks : null;
    U.black.value = inks ? air.k : 0;
    if (inks) for (const role in U.inks) U.inks[role].value.copy(inks[role]);
  };

  /** Where `camera` sees the opening, of the half height `half`. */
  const spotOf = (camera, half) => {
    spot.on = false;
    if (!camera) return spot;
    middle.copy(U.mid.value);
    rim.set(middle.x, middle.y + half * Math.min(1, U.open.value * 1.5), middle.z);
    middle.project(camera);
    rim.project(camera);
    spot.x = middle.x * 0.5 + 0.5;
    spot.y = 0.5 - middle.y * 0.5;
    spot.r = Math.hypot((rim.x - middle.x) * (camera.aspect ?? 1.6), rim.y - middle.y) * 0.5;
    spot.on = spot.r > 0.01;
    return spot;
  };

  return {
    object: mesh,
    U,
    update(frame, J) {
      const seam = ctx.terrain;
      const { cam } = frame;
      // (once the worlds have changed places there is no passage, and the scene itself is outside)
      if (!J || J.kind !== 'approach' || !J.reverse || !seam?.tube || !cam) { shut(); return; }
      const first = !on;
      on = true;
      // (a new piece of land for every flight, and one count from its start to its end: its numbers stay small and none of them starts over on the way)
      if (first) from = cam.z - (cam.z % 4096);
      light(frame, J, first);
      const away = END_AT * nearOf(J.k, (J.dur * 0.5 * (frame.director?.bpm ?? 120)) / 60);
      const z = cam.z - away + 0.5;
      const x = seam.flightX(z);
      // (a drawn room keeps its floor 1.6 of its half height under its axis)
      U.mid.value.set(x + (seam.axis?.axisX ?? 0), seam.axis?.axisY ?? seam.height(x, z) + seam.tube.b * 1.6, z);
      U.half.value.set(seam.tube.wide ?? seam.tube.a, seam.tube.high ?? seam.tube.b);
      U.open.value = leaveOf(J.k);
      U.flown.value = from - cam.z;
      const beats = (frame.director?.beat ?? 0) % 1;
      U.beat.value = Math.exp(-Math.abs(beats) * 3.2) * Math.min(1, frame.vj?.level ?? 1);
      mesh.visible = true;
      ctx.wayOut = spotOf(frame.camera, U.half.value.y);
    },
    dispose() {
      shut();
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}
