/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The light of the open worlds (../proto/lights-open.js where it stands, ../proto/lights.js what draws it, ../proto/lights-live.js when it plays): one set of
// meshes and materials for all eight, made with the page's first build and never again, so that a scene which begins compiles nothing for it. The ground, a tunnel's walls and the
// seabed answer it in their own shader and the haze in the post composite (../proto/lights-answer.js). A drawn place has a light of its own, and this one rests there.
//
//   standLightsLayer(ctx)   the factory; reads `ctx.world` (which world is on show), `ctx.terrain` (how it lies), `ctx.score` and `ctx.stands` (when), `ctx.shading`
//   ctx.standLights         the light of the open world on show, null in a drawn place (whose own is `ctx.stage`)
//   probe()                 -> `{ place, able, said, beat }` for the checks

import { answerOf, tellAnswer } from '../proto/lights-answer.js';
import { chooseLight } from '../proto/lights-forms.js';
import { openHost } from '../proto/lights-host.js';
import { createStand } from '../proto/lights-live.js';
import { createLights } from '../proto/lights.js';
import { lightsAsked } from '../proto/index.js';
import { moodOf } from '../proto/mood.js';

export const standLightsLayer = (ctx) => {
  const { T } = ctx;
  const object = new T.Group();
  const word = lightsAsked(globalThis.location?.search);
  const held = word && !word.live ? word : null; // (a light the address asks for stands for good)
  const s = { x: 0, y: 0, z: 0, t: 0, form: 0 };
  let host = null;
  let lights = null;
  let thrown = null;
  let stand = null;
  let next = null; // the seed of a visit whose light is not planned yet
  let able = null;

  function make() {
    host = openHost(ctx);
    thrown = answerOf(ctx);
    lights = createLights(host, { all: { stroke: 'ray', sheet: 'veil', outline: 'square' } }, thrown);
    for (const o of lights.objects) object.add(o);
  }
  const after = (k, n) => { thrown.burning.value = n; host.after(k, n); };
  function begin(seed) {
    next = null;
    ctx.standLights = lights;
    host.seed = seed;
    able = lights.show.at();
    if (!Object.values(able).some((forms) => forms.length)) return;
    if (!held) { stand = createStand({ pick: ctx.stands, place: host.place, seed, sets: [{ form: null, able, lights, after }] }); return; }
    const own = chooseLight(held.idea ? { [held.idea]: able[held.idea] } : able, moodOf(ctx.score, seed), seed);
    if (own) lights.show.turn(able[own.idea].includes(held.form) ? held.form : own.form, held.move ?? own.move, own.idea);
    stand = own && { update(c, frame, at) { lights.update(c, frame, at); tellAnswer(c, lights.burns); }, dispose() {}, said: own };
  }

  return {
    name: 'standlights', group: 'air', object,
    build(seed, still) {
      stand?.dispose(ctx);
      stand = null;
      next = null;
      if (!lights) make();
      lights.rest();
      ctx.standLights = null;
      if (thrown) thrown.burning.value = 0;
      tellAnswer(ctx, null);
      host.place = ctx.world.place ? null : ctx.world.kind;
      if (host.place && !still) next = seed;
    },
    update(frame) {
      // (a tunnel's wall is there with its first frame)
      if (next !== null) begin(next);
      if (!stand) return;
      s.x = frame.cam.x;
      s.y = frame.cam.y;
      s.z = frame.cam.anchorZ ?? frame.cam.z;
      s.t = frame.u?.time ?? 0;
      stand.update(ctx, frame, s);
    },
    hide() {
      stand?.dispose(ctx);
      stand = null;
      lights?.rest();
    },
    probe: () => ({ place: host?.place ?? null, able, said: stand?.said ?? null, beat: lights?.beat ?? 0 }),
    dispose() {
      stand?.dispose(ctx);
      stand = null;
      for (const o of lights?.objects ?? []) { o.geometry.dispose(); o.material.dispose(); }
      lights = null;
      ctx.standLights = null;
    },
  };
};
