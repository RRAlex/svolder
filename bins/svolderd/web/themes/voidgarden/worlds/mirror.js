/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The mirror world, reachable with `?vg-debug=world:mirror` and by flipping the camera (`flip`): the land drawn
// twice, the picture mirrored about the horizon so the land hangs over the land. The mirror is the body (a post hook of
// its own, in force from the build, which a still needs: one sample and a few operations); while the budget's `wfx`
// allows, the reflection also ripples, fades with its distance from the line and takes the palette's tint, with a
// glint along the line. A build picks the hook the last visit's `wfx` said (the plain one before any), so after the
// first visit the chain compiles one hook; the world's first frame changes it only when `wfx` says otherwise. The
// module's contract is worlds/index.js's;
// what it keeps lives in the factory's closure.
//
//   createMirror()   the module
//   flipMove         the flip's move of the camera (vj/journey.js `MOVES.flip`): one full turn of the roll
//                    (`FLIP_TURN`), the other way round when reversed, the camera itself not moved; the cover is
//                    white over the switch, when the picture is upside down
//   FLIP_TURN        a full turn

import { createMirrorHook, lineY } from '../tsl/mirror.js';

export const FLIP_TURN = Math.PI * 2;

const ease = (k) => {
  const x = Math.min(Math.max(k, 0), 1);
  return x * x * (3 - 2 * x);
};

export function flipMove(pose, k, reverse) {
  pose.roll = (pose.roll ?? 0) + (reverse ? -FLIP_TURN : FLIP_TURN) * ease(k);
}

export const createMirror = () => {
  let parts = null;
  let wfx = null;
  const hooks = {};
  return Object.freeze({
    name: 'mirror',
    off: Object.freeze([]),
    journey: Object.freeze({ from: 'ground', kind: 'flip' }),
    flight: () => null,
    build(ctx) {
      const { S, u } = ctx;
      if (!hooks.uniforms) {
        hooks.uniforms = {
          h: S.uniform(0.5), roll: S.uniform(0), aspect: S.uniform(1.6), time: u.time, tint: u.colB,
        };
        hooks.plain = createMirrorHook(S, hooks.uniforms, false);
        hooks.rich = createMirrorHook(S, hooks.uniforms, true);
      }
      parts = hooks.uniforms;
      ctx.world.post = hooks.rich && hooks.wfx ? hooks.rich : hooks.plain;
      wfx = null;
    },
    update(ctx, frame) {
      if (!parts) return;
      const c = frame.cam;
      parts.h.value = lineY(c);
      parts.roll.value = c.roll ?? 0;
      parts.aspect.value = c.aspect ?? 1.6;
      if (wfx !== null) return;
      wfx = frame.wfx !== false;
      hooks.wfx = wfx;
      const want = wfx ? hooks.rich : hooks.plain;
      if (ctx.world.post !== want) {
        ctx.world.post = want;
        ctx.chain?.applyWorld?.();
      }
    },
    dispose() {
      parts = null;
      wfx = null;
    },
  });
};
