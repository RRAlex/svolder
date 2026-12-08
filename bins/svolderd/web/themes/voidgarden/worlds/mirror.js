/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The mirror world, reachable with `?vg-debug=world:mirror` and by flipping the camera (`flip`): the land drawn
// twice, the picture mirrored about the horizon so the land hangs over the land. The mirror is the body (a post hook of
// its own, in force from the build, which a still needs: one sample and a few operations); while the budget's `wfx`
// allows, the reflection also ripples, fades with its distance from the line and takes the palette's tint, with a
// glint along the line. One hook serves both: `rich` is a uniform (1 while `wfx` allows, the last visit's word at
// a build), so the first frame never swaps the hook and the chain compiles it once. The mirror has four forms
// (tsl/mirror.js `FORMS`: the horizon, side to side, four ways, a kaleidoscope turning): the fill kit's schedule picks
// the form on show along the flight (worlds/fill/mirror.js; `?vg-debug=mirror:<form>` forces one) and the hook draws it
// from uniforms (a form, the next form, the blend, the kaleido's turn), so a change of form never compiles. The
// kaleido turns at the Motion level and holds still at Still. The module's contract is worlds/index.js's; what it
// keeps lives in the factory's closure.
//
//   createMirror()   the module
//   flipMove         the flip's move of the camera (vj/journey.js `MOVES.flip`): one full turn of the roll
//                    (`FLIP_TURN`), the other way round when reversed, the camera itself not moved; the cover is
//                    white over the switch, when the picture is upside down
//   FLIP_TURN        a full turn

import { createMirrorHook, lineY } from '../tsl/mirror.js';
import { frameLevel } from '../layers/marks.js';
import fill from './fill/mirror.js';

/** The kaleido's turn: radians a second at rest (about one slice in nine seconds), a little more with the loudness. */
export const TURN_RATE = 0.12;

export const FLIP_TURN = Math.PI * 2;

const ease = (k) => {
  const x = Math.min(Math.max(k, 0), 1);
  return x * x * (3 - 2 * x);
};

export function flipMove(pose, k, reverse) {
  pose.roll = (pose.roll ?? 0) + (reverse ? -FLIP_TURN : FLIP_TURN) * ease(k);
}

/** The kaleido's turn at the start of a visit and its way round, from the seed (a number 0 to 1 of the seed's own). */
const phaseOf = (seed) => {
  const k = Math.sin((Number(seed) || 0) * 12.9898 + 4.1414) * 43758.5453;
  return k - Math.floor(k);
};

export const createMirror = () => {
  let parts = null;
  let wfx = null;
  let way = 1;
  let turn = 0;
  const hooks = {};
  let self = null;
  /** The form on show for this frame: the kit's run when the mirror's own fill is the live one, else the first (a fill
   * switched off). A world made ahead (`ctx.world.kind` is not `mirror`) keeps what its build set. The kaleido's turn. */
  const forms = (ctx, frame) => {
    const rec = ctx.fill?.live;
    if (rec && rec.module === self) {
      const s = ctx.fill.surface;
      parts.formA.value = s.a;
      parts.formB.value = s.b;
      parts.blend.value = s.mix;
    } else if (ctx.world?.kind === 'mirror') {
      parts.formA.value = 0;
      parts.formB.value = 0;
      parts.blend.value = 0;
    } else {
      return;
    }
    const dt = Math.min(0.25, Math.max(0, frame.dt ?? 0));
    const level = frameLevel(frame);
    if (level <= 0 || frame.cues?.mute || frame.cues?.pause) return;
    turn += way * dt * level * TURN_RATE * (0.7 + 0.6 * (frame.u?.loud ?? 0));
    parts.turn.value = turn;
  };
  self = Object.freeze({
    name: 'mirror',
    fill,
    off: Object.freeze([]),
    journey: Object.freeze({ from: 'ground', kind: 'flip' }),
    flight: () => null,
    build(ctx, seed) {
      const { S, u } = ctx;
      if (!hooks.uniforms) {
        hooks.uniforms = {
          h: S.uniform(0.5),
          roll: S.uniform(0),
          aspect: S.uniform(1.6),
          time: u.time,
          tint: u.colB,
          rich: S.uniform(1),
          formA: S.uniform(0),
          formB: S.uniform(0),
          blend: S.uniform(0),
          turn: S.uniform(0),
        };
        hooks.post = createMirrorHook(S, hooks.uniforms);
        // the uniforms ride on the hook, where the checks read the form and the turn on show
        hooks.post.parts = hooks.uniforms;
      }
      parts = hooks.uniforms;
      parts.rich.value = hooks.wfx === false ? 0 : 1;
      // the visit's first form (a fill switched off: the horizon), the kaleido's start and its way round
      const pair = ctx.fill?.initialPair?.('mirror', seed);
      parts.formA.value = pair?.a ?? 0;
      parts.formB.value = pair?.b ?? 0;
      parts.blend.value = 0;
      turn = phaseOf(seed) * Math.PI * 2;
      parts.turn.value = turn;
      way = phaseOf(Number(seed) + 1) < 0.5 ? -1 : 1;
      ctx.world.post = hooks.post;
      wfx = null;
    },
    update(ctx, frame) {
      if (!parts) return;
      const c = frame.cam;
      parts.h.value = lineY(c);
      parts.roll.value = c.roll ?? 0;
      parts.aspect.value = c.aspect ?? 1.6;
      forms(ctx, frame);
      if (wfx !== null) return;
      wfx = frame.wfx !== false;
      hooks.wfx = wfx;
      parts.rich.value = wfx ? 1 : 0;
    },
    dispose() {
      parts = null;
      wfx = null;
    },
  });
  return self;
};
