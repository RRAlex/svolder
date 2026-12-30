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
// checks: it stands in for the VJ's journey (or, of kind `windows`, for its warp).
//
// The windows warp is drawn by a pass of the post chain's too (`ctx.chain.windows`, tsl/windows.js): while it runs, this layer
// hands the chain the warp's state. So is the flight out of the tunnel and into it (`ctx.chain.wayOut`, tsl/way-out.js): from the start of that journey on, so
// its pass is compiled when the worlds change places, which this layer hears of by its `build`. The world outside, as the tunnel's end shows it until then, is
// ./outside.js.

import {
  COVER_KINDS, coverMaterial, coverVariant, dissolveState,
} from '../tsl/cover.js';
import { ease } from '../num.js';
import { coverOf } from '../vj/journey.js';
import { MANNERS, OUT, radiusOf } from '../vj/way-out.js';
import { flownOf, reachOf, stateOf } from '../tsl/way-out.js';
import { frameLevel } from './marks.js';
import { createOutside } from './outside.js';

export function journeyCoverLayer(ctx) {
  const { T, S } = ctx;
  const group = new T.Group();
  group.name = 'journey-cover';
  const U = {
    strength: S.uniform(0), t: S.uniform(0), aspect: S.uniform(1.6), angle: S.uniform(0), grad: S.uniform(0),
    phase: S.uniform(0), flip: S.uniform(0),
  };
  const outside = createOutside(ctx);
  group.add(outside.object);
  const variant = {};
  const scratch = { strength: 0 };
  // what the post chain's dissolve draws, written in place each step
  const lines = {
    s: 0, take: 1, t: 0, angle: 0, phase: 0,
  };
  // the windows warp's pass (tsl/windows.js), written in place each step
  const panes = {
    seed: 0, age: 0, dur: 1, switchAt: 0, switched: false, k: 1, colours: null,
  };
  let paned = false;
  const windows = (W) => {
    if (W?.kind !== 'windows') {
      if (paned) ctx.chain?.windows?.(null);
      paned = false;
      return;
    }
    paned = true;
    panes.seed = W.seed;
    panes.age = W.age;
    panes.dur = W.dur;
    panes.switchAt = W.switchAt;
    panes.switched = W.switched;
    panes.k = W.k;
    panes.colours ??= [ctx.u.colA.value, ctx.u.colB.value, ctx.u.colAccent.value];
    ctx.chain?.windows?.(panes);
  };
  // the way out of the tunnel (tsl/way-out.js), written in place each step
  const colour = () => new T.Color();
  const way = stateOf(true);
  let leaves = false;
  let fast = 0;
  let caught = 0; // the opening's size when a drop threw it open
  let ready = false; // the pass is compiled and takes the change (`J.clear`): one that comes later must not hold a picture that nothing would open again
  /** The flight out of the tunnel and into it: before the change it keeps where the opening stands and the colours, after it the opening grows. */
  const wayOut = (J, frame) => {
    if (J?.kind !== 'approach') {
      if (leaves) ctx.chain?.wayOut?.(null);
      leaves = false;
      way.changed = false;
      return;
    }
    if (!leaves) {
      leaves = true;
      way.changed = false;
      for (const key of ['oldA', 'oldB', 'newA', 'newB']) way[key] ??= colour();
      way.seed = seed % 97;
      way.manner = J.manner ?? MANNERS.plates;
      way.over = 0;
    }
    ready = J.clear === true;
    const { u } = ctx;
    const screen = (to, c) => to.copy(c).convertLinearToSRGB();
    way.time = frame.u?.time ?? 0;
    if (!way.changed) {
      const spot = J.reverse ? ctx.wayOut : null;
      // (the dark of the cave mouth, and a tunnel without a round at its end, open from the middle)
      way.from.x = spot?.on ? Math.min(0.8, Math.max(0.2, spot.x)) : 0.5;
      way.from.y = spot?.on ? Math.min(0.8, Math.max(0.2, spot.y)) : 0.5;
      way.from.r = spot?.on ? Math.min(0.5, Math.max(0.08, spot.r)) : 0.14;
      way.at.r = way.from.r;
      screen(way.oldA, u.colA.value);
      screen(way.oldB, (u.colAccent ?? u.colB).value);
    } else {
      const soft = (frame.vj?.level ?? 1) < 1;
      const aspect = frame.cam?.aspect ?? ctx.camera?.aspect ?? 1.6;
      const out = Math.max(0, J.out);
      const was = way.at.r;
      caught = J.burst ? caught || was : 0;
      // its middle goes to the picture's as it grows
      const t = J.burst ? Math.min(1, (out - OUT.beats) / OUT.burst) : Math.min(1, out / 3);
      const home = ease(t);
      way.at.x = way.from.x + (0.5 - way.from.x) * home;
      way.at.y = way.from.y + (0.5 - way.from.y) * home;
      way.at.r = Math.max(was, radiusOf(out, way.from.r, reachOf(way.at, aspect), soft, caught, way.manner.hold));
      const last = Math.min(1, Math.max(0, (out - OUT.beats) / (J.burst ? OUT.burst : OUT.last)));
      way.over = way.manner.over * (soft ? Math.min(1, Math.max(0, out / OUT.beats - 0.75)) : last * last);
      const dt = Math.max(frame.dt ?? 1 / 60, 1 / 240);
      // what the picture smears over is a share of a sixtieth, so it looks the same at any rate
      const now = (flownOf(way.from.r, way.at.r) - flownOf(way.from.r, was)) / dt / 60;
      fast += (now - fast) * Math.min(1, dt * 20);
      way.speed = Math.min(0.9, fast * 2.2);
      way.beat = soft ? 0.3 : Math.exp(-(out - Math.floor(out)) * 3.2) * (out < 5 ? 1 : 0);
      way.stay = Math.max(0, 1 - out / 0.6);
      screen(way.newA, u.colA.value);
      screen(way.newB, (u.colAccent ?? u.colB).value);
    }
    ctx.chain?.wayOut?.(way);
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
      windows: paned ? ctx.chain?.windowsReady === true : null,
    }),
  };

  return {
    name: 'cover',
    group: 'post',
    object: group,
    // a world change builds the layers under a running cover: the quad and its compiled material stay, only the seed moves
    build(next) {
      seed = next;
      if (leaves) {
        way.changed = ready;
        fast = 0;
      }
      if (!mesh) make();
    },
    update(frame) {
      windows(forced?.kind === 'windows' ? forced : frame.vj?.warp);
      const J = forced ?? frame.vj?.journey ?? null;
      outside.update(frame, J);
      wayOut(J, frame);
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
      windows(null);
      wayOut(null);
      stop();
      group.remove(outside.object);
      outside.dispose();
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

