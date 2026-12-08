/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover lens: the track's cover seen through the moving lens's shape, with one of three effects, for a few
// bars now and then. It is the live VJ's alone (the conductor offers it as a `vj-cover-lens` event); the seeded
// scene's `pickLens` never returns it, so `frame(seed, t)` and the stills never show it. It is a pass of its own,
// a quad drawn over the finished picture (tsl/cover-lens.js), made while an offer waits or the lens shows and
// let go once it has faded out.
//
// This is the pure half (the node checks import it) and the layer.
//
//   COVER_BARS                   how long one is held (2 to 4 bars; the effects and the offers' gap are in cover-effects.js)
//   lensUsable(state)            whether slot 1's lens (layers/lens.js `createLens().state`) gives the cover a shape:
//                                on, mostly faded in, and not the frame-wide, edge or strip shapes
//   createCoverLens()            `{ state, force(effect), reset(), step(dt, input) }`: the director; `state` is what
//                                the pass reads: `{ on, amt, effect, shape, cx, cy, r, rot, ph, seed }`
//   coverLensLayer(ctx)          the layer factory (ctx.coverTexture the cover, ctx.lensState slot 1's lens)

import { COVER_EFFECTS } from './cover-effects.js';
import { SHAPES } from './lens.js';
import { createCoverLensMaterial } from '../tsl/cover-lens.js';
import { ASKED } from '../debug.js';

/** The bars one is held for: `[least, most]`. */
export const COVER_BARS = Object.freeze([2, 4]);

/** The bars an offer waits for a lens to give it a shape before it is let go. */
const WAIT_BARS = 8;

/** The shapes that give the cover no place: they cover the frame whole or run along its edge. */
const NO_SHAPE = new Set(['full', 'strips', 'letterbox']);

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** Whether slot 1's lens `state` gives the cover a shape now. */
export const lensUsable = (state) => Boolean(state && state.on && state.amt > 0.5 && !NO_SHAPE.has(state.shapeName));

/** The director of the cover lens. `step(dt, input)`: `events` (the step's), `lens` (slot 1's state or null),
 * `live` (a live frame: stills and a missing VJ are not), `calm`, `mute`. */
export function createCoverLens() {
  const state = {
    on: false, amt: 0, effect: 0, shape: 1, cx: 0.5, cy: 0.5, r: 0.2, rot: 0, ph: 0, seed: 0,
  };
  const run = {
    pending: false, wait: 0, effect: 0, bars: 0, active: false, forced: -1, age: 0,
  };

  const start = (effect, bars) => {
    run.active = true;
    run.bars = bars;
    state.effect = effect;
  };

  /** Put the shape where slot 1's lens is now (or on a circle of its own when forced with no lens), while the cover is on. */
  const place = (lens) => {
    if (!run.active) return;
    if (lensUsable(lens)) {
      state.shape = SHAPES.indexOf(lens.shapeName);
      state.cx = lens.cx;
      state.cy = lens.cy;
      state.r = lens.r;
      state.rot = lens.rot;
      state.ph = lens.ph;
    } else {
      state.shape = 1;
      state.cx = 0.5 + 0.2 * Math.sin(run.age * 0.4);
      state.cy = 0.5 + 0.12 * Math.sin(run.age * 0.55);
      state.r = 0.26;
      state.rot = 0;
      state.ph = run.age * 0.7;
    }
  };

  return {
    state,
    /** Move the shape to where the lens is now (the layer calls it at draw time, after the lens has moved). */
    place,
    /** Whether an offer waits for a shape or the cover shows (the layer keeps its pass while so). */
    get busy() { return run.pending || run.active || state.amt > 0; },
    /** Nothing waiting, nothing showing. */
    reset() {
      Object.assign(run, { pending: false, wait: 0, bars: 0, active: false, age: 0 });
      state.on = false;
      state.amt = 0;
      state.seed = 0;
    },
    /** Keep the cover on with `effect` (a name of COVER_EFFECTS), or `null` to let the VJ offer it. */
    force(effect = null) {
      run.forced = effect === null ? -1 : COVER_EFFECTS.indexOf(effect);
      if (run.forced < 0) run.active = false;
    },
    step(dt, {
      events = null, lens = null, live = false, calm = false, mute = false,
    }) {
      const allowed = live && !calm && !mute;
      let bar = false;
      if (events) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === 'beat') {
            if ((e.beat ?? 0) % 4 === 0) bar = true;
            if (run.active) state.seed = (state.seed + 1) % 997;
          } else if (e.type === 'vj-cover-lens' && allowed && run.forced < 0) {
            const effect = COVER_EFFECTS.indexOf(e.effect);
            if (effect >= 0 && !run.active) {
              run.pending = true;
              run.wait = WAIT_BARS;
              run.effect = effect;
              run.bars = clamp(Math.round(e.bars ?? COVER_BARS[0]), COVER_BARS[0], COVER_BARS[1]);
            }
          }
        }
      }
      const usable = lensUsable(lens);
      if (!allowed) {
        run.pending = false;
        run.active = false;
      } else if (run.forced >= 0) {
        if (!run.active) start(run.forced, 0);
      } else {
        if (bar) {
          if (run.active && --run.bars <= 0) run.active = false;
          else if (run.pending && !usable && --run.wait <= 0) run.pending = false;
        }
        if (run.pending && usable) {
          run.pending = false;
          start(run.effect, run.bars);
        }
        // the lens the cover sits in ran out: the cover goes with it
        if (run.active && !usable) run.active = false;
      }
      run.age += dt;
      place(lens);
      state.on = run.active;
      const goal = run.active ? 1 : 0;
      state.amt += (goal - state.amt) * (1 - Math.exp(-dt * (goal > state.amt ? 14 : 7)));
      if (state.amt < 0.003 && !run.active) state.amt = 0;
      return state;
    },
  };
}

/** The layer: it draws nothing into the scene; it puts the cover pass over the post chain's picture. */
export const coverLensLayer = (ctx) => {
  const { T, S, gpu } = ctx;
  const director = createCoverLens();
  const size = new T.Vector2();
  let pass = null;
  let quad = null;
  let texture = null;
  // the pass was made and has not drawn yet (its first draw, at no strength, builds the pipeline for the canvas)
  let warmed = true;
  // set by the layers' `hide` (a bisect switch): the wrapped render draws nothing until the next update
  let hidden = false;
  // the director's input, one object for every step
  const stepIn = {
    events: null, lens: null, live: false, calm: false, mute: false,
  };

  /** Make the pass (a material and a quad) and start compiling it. */
  function make(tex) {
    pass = createCoverLensMaterial({
      T, S, u: ctx.u, texture: tex,
    });
    texture = tex;
    quad = new T.QuadMesh(pass.material);
    warmed = false;
  }

  function drop() {
    pass?.material.dispose();
    pass = null;
    quad = null;
    texture = null;
  }

  /** Draw the quad once at strength `amt` on the canvas (no tone mapping or colour conversion, the way the post chain's own pass
   * is drawn: the picture is already display values; no clear, so the canvas keeps what the chain drew). */
  function drawAt(amt) {
    const st = director.state;
    const { renderer } = gpu;
    renderer.getDrawingBufferSize(size);
    const un = pass.uniforms;
    un.res.value.copy(size);
    un.amt.value = amt;
    un.shape.value = st.shape;
    un.c.value.set(st.cx, st.cy);
    un.r.value = st.r;
    un.rot.value = st.rot;
    un.ph.value = st.ph;
    un.effect.value = st.effect;
    un.seed.value = st.seed;
    const { autoClear, toneMapping, outputColorSpace } = renderer;
    renderer.autoClear = false;
    renderer.toneMapping = T.NoToneMapping;
    renderer.outputColorSpace = T.ColorManagement.workingColorSpace;
    quad.render(renderer);
    renderer.autoClear = autoClear;
    renderer.toneMapping = toneMapping;
    renderer.outputColorSpace = outputColorSpace;
  }

  /** Draw the pass over what the post chain left on the canvas. A new pass first draws once at no strength (alpha 0, so
   * unseen) on the real target, so its pipeline is built while an offer waits and not on the frame it first shows. */
  function over() {
    const st = director.state;
    if (!quad || hidden) return;
    if (!warmed) {
      director.place(ctx.lensState ?? null);
      drawAt(0);
      warmed = true;
    }
    if (st.amt < 0.003) return;
    director.place(ctx.lensState ?? null);
    drawAt(st.amt);
  }

  return {
    name: 'coverlens',
    group: 'post',
    object: null,
    director,
    /** Whether the pass exists (made while an offer waits or the cover shows). */
    get built() { return pass !== null; },
    hide() { hidden = true; },
    /** Drawn over the post chain's picture by layers.js (the passes in the layers' order: the whip blur, this one, the flash, the veil). */ // 0.44.0 5.1 hook
    over,
    build() {
      director.reset();
      director.force(ASKED?.coverLens ?? null);
    },
    update(frame) {
      hidden = false;
      const tex = ctx.coverTexture ?? null;
      if (!tex) {
        if (pass) drop();
        director.reset();
        return;
      }
      const vj = frame.vj ?? null;
      stepIn.events = frame.events ?? null;
      stepIn.lens = ctx.lensState ?? null;
      stepIn.live = vj !== null && (frame.dt ?? 0) > 0;
      stepIn.calm = (frame.u?.calm ?? 0) > 0.5 || (vj?.level ?? 1) <= 0.5;
      stepIn.mute = Boolean(frame.cues?.mute) || Boolean(frame.cues?.pause);
      director.step(frame.dt ?? 0, stepIn);
      if (director.busy) {
        if (!pass) make(tex);
        else if (tex !== texture) {
          pass.uniforms.cover.value = tex;
          texture = tex;
        }
      } else if (pass) {
        drop();
      }
    },
    dispose() {
      drop();
    },
  };
};
