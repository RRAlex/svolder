/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ink layer: the life of the `ink` transition on the page. Its plan is layers/ink-plan.js, its passes tsl/ink.js; the
// passes belong to the post chain (`ctx.chain.ink`), this layer says when there are any and writes what they draw.
//
//   planned    the conductor means to leave the scene through ink (`V.ink`): the passes are made and compiled, part by part,
//              while the scene goes on; nothing of them is drawn
//   running    `V.warp` is an ink: its age, its drops and the two scenes' colours are handed on every frame
//   let go     the ink went before its end (a pause before the change, a gap, a new track, a new shape of the picture): what is
//              on show thins out over `LET_GO_S`, and no world changes for it
//   none       the passes are freed
//
// The picture's shape is the one thing an ink cannot follow (its grids are cut to it): a new shape while one runs lets go of
// it, and `lost` tells the conductor to keep the world if the hearts were still closed. A new size of the same shape goes on.
//
// `ctx.ink` is what the conductor reads (`input.ink`): `{ ready, busy, lost }`. The module's contract is layers.js's:
// `{ name, group, object, build(seed), update(frame), dispose() }`.

import { INK, bigNow, dropsOf, inkColours } from './ink-plan.js';

/** The seconds an ink that is let go of takes to thin out, and one that lost its picture's shape. */
export const LET_GO_S = Object.freeze({ calm: 0.8, shape: 0.35 });
/** How much two shapes (width over height) may differ and be the same one. */
const SHAPE_EPS = 0.01;
/** The beat of an ink whose change never comes: its hearts stay closed. */
const NEVER = 1e6;

export function inkLayer(ctx) {
  const { T } = ctx;
  const status = { ready: false, busy: false, lost: false };
  const colours = [new T.Color(), new T.Color()];
  // what the passes read, written in place
  const state = {
    on: false, seed: null, drops: null, age: 0, change: INK.lead.long, beat: 0.5, switched: false, strength: 1, hold: 1, colours, whole: false,
  };
  let made = null; // the shape the passes were made for
  let going = 0; // the seconds an ink let go of still has, of `gone`
  let gone = LET_GO_S.calm;

  const free = () => {
    if (made !== null) ctx.chain?.ink?.(null);
    made = null;
    going = 0;
    state.on = false;
    state.seed = null;
    status.ready = false;
  };

  /** A new ink: its drops, its tempo, and the colours of the scene it leaves and of the one it opens onto. */
  const begin = (W, frame) => {
    const beat = (W.dur - W.switchAt) / INK.out;
    const change = Math.round(W.switchAt / beat);
    state.seed = W.seed;
    state.beat = beat;
    state.change = change;
    state.drops = dropsOf(W.seed, change);
    const old = frame.palette;
    const [a, b] = inkColours(old, frame.coming?.() ?? old);
    colours[0].set(a);
    colours[1].set(b);
    going = 0;
    state.hold = 1;
    state.strength = 1;
    status.lost = false;
  };

  const letGo = (seconds) => {
    gone = seconds;
    going = seconds;
    if (!state.switched) state.change = NEVER;
  };

  ctx.ink = status;
  /** For the checks: whether the passes are there, what they were told last, and their own word. */
  const probe = () => {
    const pass = ctx.chain?.inkPass?.probe() ?? null;
    return {
      made: made !== null, ...status, on: state.on, age: state.age, hold: state.hold, switched: state.switched, drops: state.drops?.length ?? 0,
      pass: pass && { steps: pass.steps, held: pass.held, quality: pass.quality, bytes: pass.bytes },
    };
  };
  ctx.inkProbe = probe;

  return {
    name: 'ink',
    group: 'post',
    object: null,
    build() {},
    update(frame) {
      const V = frame.vj;
      const W = V?.warp?.kind === 'ink' ? V.warp : null;
      const still = frame.whole === true;
      const shape = frame.cam?.aspect ?? ctx.camera?.aspect ?? 1.6;
      status.busy = bigNow(ctx);
      if (!W && status.lost) status.lost = false;
      if (!W && !V?.ink && !(going > 0) && !state.on) {
        if (made !== null) free();
        return;
      }
      const reshaped = made !== null && Math.abs(shape / made - 1) > SHAPE_EPS;
      if (reshaped && !state.on) free();
      if (made === null && W && status.lost) return; // the rest of an ink that lost its shape: nothing is made for it
      if (made === null) {
        made = shape;
        ctx.chain?.ink?.(state, frame.budget?.drift < 1 ? 'light' : 'full');
      }
      status.ready = ctx.chain?.inkPass?.ready === true;

      if (W && !status.lost && (W.seed !== state.seed || (still && !W.switched))) begin(W, frame);
      if (W && !status.lost) {
        state.on = true;
        state.age = W.age;
        state.switched = W.switched;
        state.whole = still;
        if (reshaped) {
          status.lost = true;
          letGo(LET_GO_S.shape);
        }
      } else if (state.on && !(going > 0)) {
        // the conductor's ink is over: at its end nothing of it is on the picture, before it the rest thins out
        const over = state.switched && state.age >= (state.change + INK.out - 0.25) * state.beat;
        if (over || still || V?.level === 0) going = 0;
        else letGo(LET_GO_S.calm);
        if (!(going > 0)) state.on = false;
      }
      if (going > 0) {
        const dt = Math.min(0.25, Math.max(0, frame.dt ?? 0));
        going = Math.max(0, going - dt);
        state.age += dt;
        state.hold = going / gone;
        if (going === 0) state.on = false;
      }
      // a pause after the change: the drops push no more, what is there flows out
      const pushing = frame.cues?.pause || frame.cues?.mute ? 0 : 1;
      state.strength += (pushing - state.strength) * (1 - Math.exp(-4 * Math.max(0, frame.dt ?? 0)));
      ctx.chain?.ink?.(state);
    },
    probe,
    dispose() {
      free();
      ctx.ink = null;
      ctx.inkProbe = null;
    },
  };
}
