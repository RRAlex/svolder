/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's blur layer for the camera moves: the whip's smear along its turn and the race's streaks (tsl/whipblur.js), one
// pass of its own drawn over the post chain's picture. It is the live VJ's alone (a frame with no `V`, a neutral `V`, a still
// or a seed's frame draws nothing, and none is ever made for them). The pass is made once, at a quiet half bar (a beat event on
// the third beat of a bar) after `LIVE_S` seconds of the VJ running, and kept until `dispose()`: it survives `build()` (a world
// change or a new track), so no frame of a switch or of a move's start makes it. It is compiled in the background (ahead.js)
// and drawn once at no strength before it shows, and a move that comes before that shows no blur. It draws nothing while the post chain keeps no previous picture
// (the budget's grit rung off), and less under a frame hit, a warp or a journey (their own picture wins).
//
//   LIVE_S                       seconds of the VJ running before the pass is made
//   blurLayer(ctx)               the layer factory; `state` is `{ kind, amount, made, warmed, built }`

import { FRAME_KINDS } from '../tsl/hits.js';
import { blurOf, createBlurMaterial } from '../tsl/whipblur.js';
import { createAhead } from './ahead.js';

/** What the blur keeps of its strength under a frame hit, a warp or a journey. */
const UNDER = 0.25;

// the hits that set the picture's light (the whole-frame kinds, and the two that flash it without being one)
const OWN_KINDS = Object.freeze([...FRAME_KINDS, 'strobe-run', 'camflash']);
// the moments that set the picture's light (not hits: V.moment): a blackout (the fog of war) is a dim picture, an inverse flips it
const DIM_MOMENTS = Object.freeze({ blackout: 0, inverse: UNDER });

export const LIVE_S = 2;


export const blurLayer = (ctx) => {
  const { T, S, gpu } = ctx;
  const size = new T.Vector2();
  const want = { kind: -1, amount: 0, dir: 1 };
  let pass = null;
  let quad = null;
  let warmed = false;
  let liveAge = 0;
  let hidden = false;
  let made = 0;
  const state = {
    kind: -1, amount: 0, made: 0, warmed: 0, built: false,
  };
  const ahead = createAhead(ctx);
  let looping = false; // whether the last update was a live frame's

  function drop() {
    const material = pass?.material;
    if (quad) ahead.free(quad, () => material.dispose());
    pass = null;
    quad = null;
    warmed = false;
  }

  function drawNow() {
    const { renderer } = gpu;
    renderer.getDrawingBufferSize(size);
    pass.uniforms.asp.value.set(size.x / Math.max(1, size.y), 1);
    const { autoClear, toneMapping, outputColorSpace } = renderer;
    renderer.autoClear = false;
    renderer.toneMapping = T.NoToneMapping;
    renderer.outputColorSpace = T.ColorManagement.workingColorSpace;
    quad.render(renderer);
    renderer.autoClear = autoClear;
    renderer.toneMapping = toneMapping;
    renderer.outputColorSpace = outputColorSpace;
  }

  /** Draw the pass over what the chain left: once at no strength when it is new and compiled, then at the move's strength. */
  function over() {
    if (hidden || !pass || ctx.chainTextures?.historyOn === false) return;
    if (!warmed) {
      pass.uniforms.amount.value = 0;
      if (!ahead.ready(quad, drawNow, looping)) return;
      drawNow();
      warmed = true;
      state.warmed++;
      return;
    }
    if (want.kind >= 0 && pass.uniforms.amount.value > 0.003) drawNow();
  }

  return {
    name: 'whipblur',
    group: 'post',
    object: null,
    state,
    get built() { return pass !== null; },
    hide() { hidden = true; },
    over,
    build() {
      want.kind = -1;
    },
    update(frame) {
      hidden = false;
      looping = frame.looping === true;
      const V = frame.vj ?? null;
      const live = V !== null && V.part != null && (V.level ?? 1) > 0;
      liveAge = live ? liveAge + (frame.dt ?? 0) : 0;
      const u = frame.u ?? {};
      blurOf(live ? u.whip ?? 0 : 0, live ? u.race ?? 0 : 0, want);
      if (live && !pass && liveAge >= LIVE_S && ctx.chainTextures?.prev) {
        const events = frame.events;
        let half = false;
        if (events) for (let i = 0; i < events.length; i++) if (events[i].type === 'beat' && events[i].beat % 4 === 2) half = true;
        if (half) {
          pass = createBlurMaterial({ T, S, prev: ctx.chainTextures.prev, exposure: ctx.chainTextures.exposure });
          quad = new T.QuadMesh(pass.material);
          made++;
          state.made = made;
        }
      }
      state.built = pass !== null;
      state.kind = want.kind;
      state.amount = 0;
      if (!pass) return;
      const own = V !== null && (OWN_KINDS.includes(V.hit?.kind) || V.warp?.kind || V.journey?.kind);
      const un = pass.uniforms;
      un.kind.value = want.kind;
      un.dir.value = want.dir;
      const moment = V !== null ? DIM_MOMENTS[V.moment?.kind] : undefined;
      un.amount.value = warmed ? want.amount * (moment ?? (own ? UNDER : 1)) : 0;
      state.amount = un.amount.value;
    },
    dispose() {
      drop();
    },
  };
};
