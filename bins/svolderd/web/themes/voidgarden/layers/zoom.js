/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The endless zoom's layer: it hands the post chain the fall (`V.zoom`, vj/zoom.js) to draw (tsl/zoom.js), from the moment one is
// coming, so the pass is compiled before it shows, until it is over, when the pass is let go. It draws nothing itself: with no
// fall there is no pass, no picture kept and no cost. The module's contract is layers.js's.
//
//   zoomLayer(ctx)            the layer; `ctx.zoomRest` (0 to 1) is how far the accents have made way for a fall,
//                             `ctx.zoomFalls` whether one is on
//   bigEffect(ctx)            whether another big effect belongs to this visit (a city, blobs, molten ground, the lights of the cover): then none is picked
//   restAccents(levels, rest, signal)   the post chain's levels with the lens, glitch and tape accents taken out by `rest`; what the
//                             link itself does to the picture (`signal`: `{ vhs, block, sort }`) stays
//   liteOf(budget)            whether the budget takes the small form of the pass

import { clamp } from '../num.js';

/** Seconds the accents take to make way, and to come back. */
const REST_S = 0.35;

export const bigEffect = (ctx) => ctx?.city === true || ctx?.liquid?.shown === true || ctx?.melt?.lifting === true || ctx?.melt?.coming === true || ctx?.coverLights?.up === true;

export const liteOf = (budget) => (budget?.drift ?? 1) < 1 || (budget?.post ?? 1) < 1 || budget?.bloom2 === false;

export function restAccents(levels, rest, signal) {
  if (!(rest > 0)) return levels;
  const left = 1 - rest;
  const s = levels.strengths;
  s.barcode *= left;
  s.lens *= left;
  s.vhs = Math.max(signal.vhs, s.vhs * left);
  s.mosh = Math.max(signal.block, s.mosh * left);
  s.sort = Math.max(signal.sort, s.sort * left);
  for (let i = 0; i < levels.lenses.length; i++) levels.lenses[i].amt *= left;
  return levels;
}

export function zoomLayer(ctx) {
  const group = new ctx.T.Group();
  group.name = 'zoom';
  // what the pass draws, written in place each frame
  const state = {
    on: false, Z: null, t: 0, dt: 0, switched: false, colours: null, lite: false,
  };
  let made = false;
  ctx.zoomRest = 0;
  ctx.zoomFalls = false;

  /** Once a fall: it keeps the form it began with. */
  const take = (budget) => {
    state.lite = liteOf(budget);
    state.colours ??= [ctx.u.colA.value, ctx.u.colB.value, ctx.u.colAccent.value];
    made = true;
  };

  const letGo = () => {
    if (made) ctx.chain?.zoom?.(null);
    made = false;
  };

  return {
    name: 'zoom',
    group: 'post',
    object: group,
    build() {},
    update(frame) {
      const V = frame.vj ?? null;
      const Z = (V !== null && V.level > 0 ? V.zoom : null) ?? null; // (a hand-made state may have none)
      const falls = Z !== null && Z.stage !== null;
      ctx.zoomFalls = falls;
      ctx.zoomRest = clamp(ctx.zoomRest + ((falls ? 1 : -1) * (frame.dt || (frame.whole ? REST_S : 0))) / REST_S);
      if (!falls && Z?.coming !== true) {
        letGo();
        return;
      }
      if (!made) take(frame.budget);
      state.on = falls;
      state.Z = Z;
      state.t = frame.t ?? 0;
      state.dt = frame.whole ? Infinity : frame.dt ?? 0; // (a still has what eases at its end)
      state.switched = V.warp.switched === true;
      ctx.chain?.zoom?.(state);
    },
    dispose() {
      letGo();
      ctx.zoomRest = 0;
      ctx.zoomFalls = false;
    },
  };
}
