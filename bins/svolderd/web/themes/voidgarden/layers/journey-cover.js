/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The journey cover layer: while a journey whose cover is its own (vj/journey.js `COVERS`, `own`: the dissolve and the glyph
// rise) runs, it is drawn here (tsl/cover.js). The glyph rise's is one full-screen quad in the scene, its glyphs in the
// palette's two colours, thickening to hide the world's switch and thinning away after it. The dissolve's lines read the
// finished picture, so they are a pass of the post chain's (`ctx.chain.dissolve`): this layer hands it what to draw. The
// quad is made once and hidden but while its journey runs, so the scene at rest draws nothing of it and a journey's first
// frame builds nothing (scene-wire.js `warmLate` compiles it after the first picture).
// The module's contract is layers.js's: `{ name, group, object, build(seed), update(frame), dispose() }`.
//
// The glyph rise's strength is the journey's (vj/journey.js `coverOf`); the dissolve's times are its own (tsl/cover.js
// `dissolveState`). The time is the scene's seconds times the Motion level (Still holds the lines and glyphs still, the
// cover itself still rises and falls). `ctx.journeyCover.force(J)` (a journey state `{ kind, k }`, or null) is for the
// checks: it stands in for the VJ's journey.

import {
  COVER_KINDS, coverMaterial, coverVariant, dissolveState,
} from '../tsl/cover.js';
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
  // what the post chain's dissolve draws, written in place each step
  const lines = {
    s: 0, take: 1, t: 0, angle: 0, phase: 0,
  };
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
    if (kind === 'dissolve') ctx.chain?.dissolve?.(null);
    kind = null;
    strength = 0;
    if (mesh) mesh.visible = false;
  };
  const make = () => {
    geometry = new T.PlaneGeometry(1, 1);
    mesh = new T.Mesh(geometry, coverMaterial(T, S, 'glyph-rise', U, { a: ctx.u.colA, b: ctx.u.colB }));
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 10000;
    group.add(mesh);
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
    if (k === 'dissolve') return;
    mesh.visible = true;
  };

  ctx.journeyCover = {
    force(J) { forced = J; },
    /** For the checks: the kind drawn now, the journeys it has covered, the variant and the uniforms in hand. */
    probe: () => ({
      kind, count, variant: { ...variant }, strength, take: kind === 'dissolve' ? lines.take : 1, t: clock, quad: mesh?.visible === true,
    }),
  };

  return {
    name: 'cover',
    group: 'post',
    object: group,
    // a world change builds the layers under a running cover: the quad and its compiled material stay, only the seed moves
    build(next) {
      seed = next; // 0.44.0 1.4 hook
      if (!mesh) make();
    },
    update(frame) {
      const J = forced ?? frame.vj?.journey ?? null;
      const want = J && COVER_KINDS.includes(J.kind) ? J.kind : null;
      if (want !== kind) {
        stop();
        if (want) start(want);
      }
      if (!kind) return;
      const now = frame.u?.time ?? 0;
      if (last !== null) clock += Math.min(0.25, Math.max(0, now - last)) * frameLevel(frame);
      last = now;
      if (kind === 'dissolve') {
        dissolveState(J.k, lines);
        strength = lines.s;
        lines.t = clock;
        lines.angle = variant.angle;
        lines.phase = variant.phase;
        ctx.chain?.dissolve?.(lines);
        return;
      }
      coverOf(J, scratch);
      strength = scratch.strength;
      U.strength.value = strength;
      U.aspect.value = frame.cam?.aspect ?? ctx.camera?.aspect ?? 1.6;
      U.t.value = clock;
    },
    dispose() {
      stop();
      if (mesh) {
        group.remove(mesh);
        geometry.dispose();
        mesh.material.dispose();
        mesh = null;
        geometry = null;
      }
      ctx.journeyCover = null;
    },
  };
}

