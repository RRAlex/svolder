/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The journey cover layer: while a journey whose cover is its own (vj/journey.js `COVERS`, `own`: the dissolve and the glyph
// rise) runs, one full-screen quad in the scene draws the cover (tsl/cover.js): the effect's own lines or glyphs, layered,
// in the palette's two colours, thickening to hide the world's switch and thinning away after it. The quad and its material
// exist only while such a journey runs (made when it starts, freed when it ends), so the scene at rest has nothing of it.
// The module's contract is layers.js's: `{ name, group, object, build(seed), update(frame), dispose() }`.
//
// `coverStrength` is the journey's (vj/journey.js `coverOf`); the time is the scene's seconds times the Motion level (Still
// holds the lines and glyphs still, the cover itself still rises and falls). `ctx.journeyCover.force(J)` (a journey state
// `{ kind, k }`, or null) is for the checks: it stands in for the VJ's journey.

import { COVER_KINDS, coverMaterial, coverVariant } from '../tsl/cover.js';
import { coverOf } from '../vj/journey.js';
import { frameLevel } from './marks.js';

export function journeyCoverLayer(ctx) {
  const { T, S } = ctx;
  const group = new T.Group();
  group.name = 'journey-cover';
  const U = {
    strength: S.uniform(0), t: S.uniform(0), aspect: S.uniform(1.6), angle: S.uniform(0), grad: S.uniform(0),
    phase: S.uniform(0), flip: S.uniform(0),
  };
  const variant = {};
  const scratch = { strength: 0 };
  let seed = 0;
  let count = 0;
  let forced = null;
  let mesh = null;
  let geometry = null;
  let kind = null;
  let clock = 0;
  let strength = 0;
  let last = null;

  const stop = () => {
    if (!mesh) return;
    group.remove(mesh);
    geometry.dispose();
    mesh.material.dispose();
    mesh = null;
    geometry = null;
    kind = null;
    strength = 0;
  };
  const start = (k) => {
    kind = k;
    coverVariant(seed, count++, variant);
    U.angle.value = variant.angle;
    U.grad.value = variant.grad;
    U.phase.value = variant.phase;
    U.flip.value = variant.flip;
    clock = 0;
    last = null;
    geometry = new T.PlaneGeometry(1, 1);
    mesh = new T.Mesh(geometry, coverMaterial(T, S, k, U, { a: ctx.u.colA, b: ctx.u.colB }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 10000;
    group.add(mesh);
  };

  ctx.journeyCover = {
    force(J) { forced = J; },
    /** For the checks: the kind drawn now, the journeys it has covered, the variant and the uniforms in hand. */
    probe: () => ({
      kind, count, variant: { ...variant }, strength, t: clock, quad: Boolean(mesh),
    }),
  };

  return {
    name: 'cover',
    group: 'post',
    object: group,
    // a world change builds the layers under a running cover: the quad and its compiled material stay, only the seed moves
    build(next) {
      seed = next; // 0.44.0 1.4 hook
    },
    update(frame) {
      const J = forced ?? frame.vj?.journey ?? null;
      const want = J && COVER_KINDS.includes(J.kind) ? J.kind : null;
      if (want !== kind) {
        stop();
        if (want) start(want);
      }
      if (!mesh) return;
      coverOf(J, scratch);
      strength = scratch.strength;
      U.strength.value = strength;
      U.aspect.value = frame.cam?.aspect ?? ctx.camera?.aspect ?? 1.6;
      const now = frame.u?.time ?? 0;
      if (last !== null) clock += Math.min(0.25, Math.max(0, now - last)) * frameLevel(frame);
      last = now;
      U.t.value = clock;
    },
    dispose() {
      stop();
      ctx.journeyCover = null;
    },
  };
}

