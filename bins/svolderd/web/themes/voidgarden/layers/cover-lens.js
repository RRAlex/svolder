/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover lens: the track's cover seen through the moving lens's shape, with one of six effects, for a few
// bars now and then: duotone, halftone, tiles and kaleidoscope sit in slot 1's lens; the tint colours the whole frame;
// the reflection lies in the ground's and the tunnel walls' colour. It is the live VJ's alone (the conductor offers it
// as a `vj-cover-lens` event); the seeded scene's `pickLens` never returns it, so `frame(seed, t)` and the stills never
// show it. It is a pass of its own, a quad drawn over the finished picture (tsl/cover-lens.js), made while an offer
// waits or the cover shows and let go once it has faded out (the reflection draws no pass: it is a uniform of the land).
//
// This is the pure half (the node checks import it) and the layer.
//
//   COVER_BARS                   the bars an offer asks for (2 to 4; the slow effects hold twice that, `barsFor` in cover-effects.js)
//   reflectAllowed(budget, coarse)  whether the reflection may show: not on a coarse pointer, nor at the ladder's last step
//   lensUsable(state)            whether slot 1's lens (layers/lens.js `createLens().state`) gives the cover a shape:
//                                on, mostly faded in, and not the frame-wide, edge or strip shapes
//   placePass(un, state, lens)   the pass's shape (its uniforms `un`) put where the director's `state` has it
//   createCoverLens()            `{ state, force(effect), reset(), step(dt, input) }`: the director; `state` is what
//                                the pass reads: `{ on, amt, effect, shape, cx, cy, r, rot, ph, sd, seed, wedges, wedgesPrev,
//                                wmix, turn, tint, vary, rough, off, clk, glass }` (the kaleidoscope's pieces and their share over the
//                                lens's folded picture, the tint's mix,
//                                the reflection's roughness and shift, the appearance's own numbers)
//   glassOf(state, out)          the fold the cover's kaleidoscope asks of slot 1's lens (`out` `{ n, k, turn }`, filled in place): the wedges'
//                                count, how far the lens's picture is folded (it follows the cover's strength in and out, and goes
//                                down and up again across a change of count) and the turn
//   coverLensLayer(ctx)          the layer factory (ctx.coverTexture the cover, ctx.lensState slot 1's lens)

import {
  COVER_EFFECTS, GLASS, barsFor, needsLens,
} from './cover-effects.js';
import { SHAPES } from './lens.js';
import { FORM_SHAPES } from './lens-forms.js';
import { createCoverLensMaterial } from '../tsl/cover-lens.js';
import { writeForms } from '../tsl/lens-forms.js';
import {
  coverFixture, imageOfCover, reflectOf, writeImage,
} from '../tsl/cover-blend.js';
import { ASKED } from '../debug.js';
import { isGlitchStyle } from '../vj/cadence.js';
import { createAhead, overCanvas } from './ahead.js';
import { clamp, mod, near } from '../num.js';

/** The bars one is held for: `[least, most]`. */
export const COVER_BARS = Object.freeze([2, 4]);

/** The bars an offer waits for a lens to give it a shape before it is let go. */
const WAIT_BARS = 8;

/** The shapes that give the cover no place: they cover the frame whole or run along its edge. */
const NO_SHAPE = new Set(['full', 'strips', 'letterbox']);

const TAU = 6.28318530718;

/** The kaleidoscope's pieces: `[least, most]`, and how long a change of count takes, seconds. */
const WEDGES = [3, 8];
const WEDGE_FADE_S = 0.6;

/** The tint's mix with the picture: `[floor, most]`, between which the mids and highs move it. */
const TINT_MIX = [0.12, 0.35];

const hash32 = (a, b) => {
  let x = Math.imul((a + 1) ^ Math.imul(b + 1, 2654435761), 2246822507);
  x = Math.imul(x ^ (x >>> 15), 3266489909);
  return ((x ^ (x >>> 13)) >>> 0) / 4294967296;
};

const KALEIDO = COVER_EFFECTS.indexOf('kaleido');

/** What the cover's kaleidoscope asks of slot 1's lens (see the header): `out.k` is 0 when it asks nothing. */
export function glassOf(st, out) {
  if (st.effect !== KALEIDO || st.amt <= 0.003) {
    out.k = 0;
    return out;
  }
  out.n = st.wmix < 0.5 ? st.wedgesPrev : st.wedges;
  out.k = st.amt * Math.abs(2 * st.wmix - 1);
  // within one round and never negative: the shader reads the glass as on from `w` >= GLASS_ON, and half the runs turn backwards
  out.turn = mod(st.turn, TAU);
  return out;
}

const FORM_SET = new Set(FORM_SHAPES);
const NO_SLOTS = Object.freeze([]);

/** Whether the reflection may show: not on a phone (a coarse pointer), not at the budget's last step (the weakest rung) and
 * not in the sky and space worlds (the land it lies in is off there); `budget` the frame's (`step` and `steps` of the ladder;
 * none known is the top), `worldKind` the world on show's kind. */
export const reflectAllowed = (budget, coarse, worldKind = null) => !coarse && worldKind !== 'sky' && worldKind !== 'space'
  && !(budget && budget.steps > 0 && budget.step >= budget.steps);

/** Whether slot 1's lens `state` is one the cover sits in: on, in a shape that has a place, and not a glitch style (a
 * glitch lens falls away with each snare's burst, so it would end the cover at once). A ducked lens still holds it. */
export const lensHeld = (state) => Boolean(state && state.on && !NO_SHAPE.has(state.shapeName) && !isGlitchStyle(state.name));

/** Whether slot 1's lens `state` gives the cover a shape now: held, and mostly faded in. */
export const lensUsable = (state) => lensHeld(state) && state.amt > 0.5;

/** Whether the pass of `effect` has drawn: `ready` is a boolean, or a function of the effect's name. */
const isReady = (ready, effect) => (typeof ready === 'function' ? ready(effect) : ready);

/** Put the pass's shape (its uniforms `un`) where the director's `state` has it; `lens` is slot 1's state or null. */
export function placePass(un, state, lens) {
  un.shape.value = state.shape;
  un.c.value.set(state.cx, state.cy);
  un.r.value = state.r;
  un.rot.value = state.rot;
  un.ph.value = state.ph;
  un.lensSeed.value = state.sd;
  // a form lens: the pass draws its outline, the morph and the folds included
  if (lens && FORM_SET.has(SHAPES[state.shape])) writeForms(un.forms, lens, NO_SLOTS);
}

/** The director of the cover lens. `step(dt, input)`: `events` (the step's), `lens` (slot 1's state or null),
 * `live` (a live frame: stills and a missing VJ are not), `calm`, `mute`, `reflect` (the reflection may show), `ready` (a boolean, or a
 * function of the effect's name: the pass that draws it has drawn once, unseen; an effect starts only then, so no pipeline is
 * built on its first shown frame). */
export function createCoverLens() {
  const state = {
    on: false, amt: 0, effect: 0, shape: 1, cx: 0.5, cy: 0.5, r: 0.2, rot: 0, ph: 0, sd: 0, seed: 0,
    wedges: 3, wedgesPrev: 3, wmix: 1, turn: 0, tint: TINT_MIX[0], vary: 0, rough: 0.3, off: 0, clk: 0, glass: GLASS,
  };
  const run = {
    pending: false, wait: 0, effect: 0, bars: 0, active: false, forced: -1, age: 0, n: 0, beat: 0, spin: 0.3, shift: 0.01, rewedged: 0,
  };

  /** A new count of wedges (a different one) for the kaleidoscope, faded to over `WEDGE_FADE_S`. */
  const rewedge = () => {
    const pick = WEDGES[0] + Math.floor(hash32(run.n, 100 + run.rewedged++) * (WEDGES[1] - WEDGES[0] + 1));
    state.wedgesPrev = state.wedges;
    state.wedges = pick === state.wedges ? WEDGES[0] + ((pick - WEDGES[0] + 1) % (WEDGES[1] - WEDGES[0] + 1)) : pick;
    state.wmix = 0;
  };

  const start = (effect, bars) => {
    run.active = true;
    run.bars = bars;
    state.effect = effect;
    // this appearance's own numbers, drawn from its count and the beat it began on
    const h = (i) => hash32(run.n * 977 + run.beat, i);
    run.n++;
    run.rewedged = 0;
    state.wedges = WEDGES[0] + Math.floor(h(1) * (WEDGES[1] - WEDGES[0] + 1));
    state.wedgesPrev = state.wedges;
    state.wmix = 1;
    state.turn = h(2) * TAU;
    run.spin = (0.15 + 0.3 * h(3)) * (h(4) < 0.5 ? -1 : 1);
    state.vary = h(5);
    state.rough = 0.18 + 0.3 * h(6);
    state.off = h(7);
    run.shift = (0.004 + 0.012 * h(8)) * (h(9) < 0.5 ? -1 : 1);
    state.tint = TINT_MIX[0];
    state.clk = 0;
  };

  /** Put the shape where slot 1's lens is now (or on a circle of its own when forced with no lens), while the cover is on. */
  const place = (lens) => {
    if (!run.active) return;
    if (lensHeld(lens)) { // a ducked lens still gives its place
      state.shape = SHAPES.indexOf(lens.shapeName);
      state.cx = lens.cx;
      state.cy = lens.cy;
      state.r = lens.r;
      state.rot = lens.rot;
      state.ph = lens.ph;
      state.sd = lens.sd;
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
    /** The state a review card's still shows at the time `t`: fully shown, its animated numbers from `t` alone (`lens` places it). */
    at(t, lens) {
      if (!run.active) return;
      run.age = t;
      place(lens);
      state.amt = 1;
      state.clk = t;
      state.turn = (t * run.spin * 1.2 + state.vary * TAU) % TAU;
      state.off = (t * run.shift) % 2;
      state.seed = Math.floor(t * 2) % 997;
      state.tint = (TINT_MIX[0] + TINT_MIX[1]) / 2;
    },
    /** Move the shape to where the lens is now (the layer calls it at draw time, after the lens has moved). */
    place,
    /** Whether an offer waits for a shape or the cover shows (the layer keeps its pass while so). */
    get busy() { return run.pending || run.active || run.forced >= 0 || state.amt > 0; },
    /** The effect that shows or waits to show (a name of COVER_EFFECTS). */
    get effectName() { return COVER_EFFECTS[run.pending ? run.effect : state.effect]; },
    /** The effect the pass draws now: the one that shows (or is fading out), else the one that waits. */
    get shownName() {
      if (run.active || state.amt > 0.003) return COVER_EFFECTS[state.effect];
      return COVER_EFFECTS[run.forced >= 0 ? run.forced : run.effect];
    },
    /** Nothing waiting, nothing showing, and the appearance count back to the start (a build, a still or the cover's loss
     * leaves no trace in the next one). */
    reset() {
      Object.assign(run, { pending: false, wait: 0, bars: 0, active: false, age: 0, n: 0, beat: 0, rewedged: 0 });
      state.clk = 0;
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
      events = null, lens = null, live = false, calm = false, mute = false, mid = 0.3, high = 0.3, reflect = true, ready = true, room = null,
    }) {
      // (a drop's first bars are the scene's: vj/drop-room.js)
      const kept = room?.alone === true && run.forced < 0;
      const allowed = live && !calm && !mute && !kept;
      let bar = false;
      let section = false;
      if (events) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === 'beat') {
            run.beat = e.beat ?? 0;
            if (run.beat % 4 === 0) bar = true;
            if (run.active) state.seed = (state.seed + 1) % 997;
          } else if (e.type === 'section') {
            section = true;
          } else if (e.type === 'vj-cover-lens' && allowed && run.forced < 0) {
            // where the reflection is not drawn the offer is the tint instead (no slot goes empty)
            const name = e.effect === 'reflect' && !reflect ? 'tint' : e.effect;
            const effect = COVER_EFFECTS.indexOf(name);
            if (effect >= 0 && !run.active) {
              run.pending = true;
              run.wait = WAIT_BARS;
              run.effect = effect;
              run.bars = barsFor(name, clamp(Math.round(e.bars ?? COVER_BARS[0]), COVER_BARS[0], COVER_BARS[1]));
            }
          }
        }
      }
      const usable = lensUsable(lens);
      if (kept && live && !calm && !mute) {
        // (it comes back after them, with the bars it had left)
        if (run.active) { run.active = false; run.pending = true; run.wait = WAIT_BARS; run.effect = state.effect; }
      } else if (!allowed) {
        run.pending = false;
        run.active = false;
      } else if (run.forced >= 0) {
        if (!run.active && isReady(ready, COVER_EFFECTS[run.forced]) && (reflect || COVER_EFFECTS[run.forced] !== 'reflect')) start(run.forced, 0);
      } else {
        if (bar) {
          if (run.active && --run.bars <= 0) run.active = false;
          else if (run.pending && !usable && --run.wait <= 0) run.pending = false;
        }
        if (run.pending && isReady(ready, COVER_EFFECTS[run.effect]) && (usable || !needsLens(COVER_EFFECTS[run.effect]))) {
          run.pending = false;
          start(run.effect, run.bars);
        }
        // the lens the cover sits in ran out: the cover goes with it (the tint and the reflection need none)
        if (run.active && needsLens(COVER_EFFECTS[state.effect]) && !lensHeld(lens)) run.active = false;
      }
      // the reflection is not drawn on the weakest tier
      if (run.active && !reflect && COVER_EFFECTS[state.effect] === 'reflect') run.active = false;
      // the kaleidoscope's count changes on a section's start and now and then on a bar's; not while the last change still fades
      if (run.active && state.wmix >= 1 && COVER_EFFECTS[state.effect] === 'kaleido' && (section || (bar && hash32(run.n, run.beat) < 0.4))) rewedge();
      run.age += dt;
      place(lens);
      if (run.active) {
        state.clk += dt;
        state.turn = (state.turn + dt * run.spin * (0.6 + 1.4 * clamp(mid))) % TAU;
        state.wmix = Math.min(1, state.wmix + dt / WEDGE_FADE_S);
        state.off = (state.off + dt * run.shift) % 2;
        const drive = clamp((mid + high) * 0.6);
        const goalTint = TINT_MIX[0] + (TINT_MIX[1] - TINT_MIX[0]) * drive;
        state.tint += (goalTint - state.tint) * near(dt, 1.5);
      }
      state.on = run.active;
      const goal = run.active ? 1 : 0;
      state.amt += (goal - state.amt) * (1 - Math.exp(-dt * (goal > state.amt ? 14 : 7)));
      if ((state.amt < 0.003 || kept) && !run.active) state.amt = 0;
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
  // a pointer that is coarse is a phone's: no reflection there
  const coarse = Boolean(globalThis.matchMedia?.('(pointer: coarse)')?.matches);
  // the picture a review card's still shows as the cover (drawn by code), made when asked
  let fixture = null;
  // the pass was made and has not drawn yet (its first draw, at no strength, builds the pipeline for the canvas)
  let warmed = true;
  const ahead = createAhead(ctx);
  let looping = false; // whether the last update was a live frame's
  // set by the layers' `hide` (a bisect switch): the wrapped render draws nothing until the next update
  let hidden = false;
  // the texture the reflection's colour grid was read from
  let gridFrom = null;
  // the director's input, one object for every step
  // what the kaleidoscope asks of the lens (slot 1's state carries it to the lens chain's uniforms)
  const glassAsk = { n: 3, k: 0, turn: 0 };
  const putGlass = (on) => {
    if (!ctx.lensState) return;
    ctx.lensState.glass = glassAsk;
    if (on) glassOf(director.state, glassAsk);
    else glassAsk.k = 0;
  };
  const stepIn = {
    events: null, lens: null, live: false, calm: false, mute: false, mid: 0.3, high: 0.3, reflect: true, ready: true, room: null,
  };
  /** Whether the effect `name` may start: its pass (of the right kind) has drawn once unseen; the reflection has no pass. */
  const readyFor = (name) => name === 'reflect' || (pass !== null && warmed && pass.tintOnly === (name === 'tint'));

  /** Make the pass (a material and a quad) and start compiling it: the tint's (it multiplies) or the shapes' (they blend). */
  function make(tex, tintOnly) {
    pass = createCoverLensMaterial({
      T, S, u: ctx.u, texture: tex, image: reflectOf(ctx), tintOnly,
    });
    pass.tintOnly = tintOnly;
    texture = tex;
    quad = new T.QuadMesh(pass.material);
    warmed = false;
  }

  function drop() {
    const material = pass?.material;
    if (quad) ahead.free(quad, () => material.dispose());
    pass = null;
    quad = null;
    texture = null;
  }

  /** Draw the quad once at strength `amt` on the canvas. */
  function drawAt(amt) {
    const st = director.state;
    const { renderer } = gpu;
    renderer.getDrawingBufferSize(size);
    const un = pass.uniforms;
    un.res.value.copy(size);
    un.amt.value = amt;
    placePass(un, st, ctx.lensState);
    un.effect.value = st.effect;
    un.seed.value = st.seed;
    un.wedges.value = st.wedges;
    un.wedgesPrev.value = st.wedgesPrev;
    un.wmix.value = st.wmix;
    un.turn.value = st.turn;
    un.tint.value = st.tint;
    un.vary.value = st.vary;
    un.clk.value = st.clk;
    un.glass.value = st.glass;
    overCanvas(T, renderer, quad);
  }

  const drawUnseen = () => drawAt(0);

  /** Draw the pass over what the post chain left on the canvas. A new pass is compiled in the background (ahead.js) and first
   * draws once at no strength (alpha 0, so unseen) on the real target: nothing of it is built on the frame it first shows. */
  function over() {
    const st = director.state;
    if (!quad || hidden) return;
    // the pass of the other kind (the tint's against the shapes') waits to be made again
    if (pass.tintOnly !== (director.shownName === 'tint')) return;
    if (!warmed) {
      director.place(ctx.lensState ?? null);
      if (!ahead.ready(quad, drawUnseen, looping)) return;
      drawUnseen();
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
    hide() {
      hidden = true;
      putGlass(false);
      if (ctx.coverReflect) ctx.coverReflect.amt.value = 0;
    },
    /** Drawn over the post chain's picture by layers.js (the passes in the layers' order: the whip blur, this one, the flash, the veil). */
    over,
    build() {
      director.reset();
      director.force(ASKED?.coverLens ?? ASKED?.coverCard ?? null);
    },
    update(frame) {
      hidden = false;
      looping = frame.looping === true;
      // a review card's still shows a picture drawn by code, never the live cover
      if (ASKED?.coverCard && !fixture && T?.CanvasTexture && globalThis.document) {
        fixture = new T.CanvasTexture(coverFixture());
        fixture.colorSpace = T.NoColorSpace;
        fixture.wrapS = T.MirroredRepeatWrapping;
        fixture.wrapT = T.MirroredRepeatWrapping;
        fixture.generateMipmaps = false;
        fixture.minFilter = T.LinearFilter;
        fixture.needsUpdate = true;
      }
      const tex = (ASKED?.coverCard ? fixture : ctx.coverTexture) ?? null;
      const mirror = ctx.S ? reflectOf(ctx) : null;
      if (!tex) {
        if (pass) drop();
        director.reset();
        if (mirror) mirror.amt.value = 0;
        gridFrom = null;
        putGlass(false);
        return;
      }
      const vj = frame.vj ?? null;
      stepIn.events = frame.events ?? null;
      stepIn.lens = ctx.lensState ?? null;
      stepIn.room = vj?.room ?? null;
      stepIn.live = (vj !== null && (frame.dt ?? 0) > 0) || (ASKED?.coverCard ?? null) !== null;
      stepIn.calm = (frame.u?.calm ?? 0) > 0.5 || (vj?.level ?? 1) <= 0.5;
      stepIn.mute = Boolean(frame.cues?.mute) || Boolean(frame.cues?.pause);
      stepIn.mid = frame.u?.mid ?? 0.3;
      stepIn.high = frame.u?.high ?? 0.3;
      // the reflection is off on a phone (a coarse pointer), at the budget's last step and in the sky and space worlds (the land is
      // off there); a forced word shows it
      stepIn.reflect = reflectAllowed(frame.budget, coarse, ctx.world?.kind) || Boolean(ASKED?.coverLens ?? ASKED?.coverCard);
      // an effect starts once its pass has drawn unseen (the reflection has none); a still has no frames to wait for
      stepIn.ready = ASKED?.coverCard ? true : readyFor;
      const st = director.step(frame.dt ?? 0, stepIn);
      if (ASKED?.coverCard) director.at(frame.t ?? 0, ctx.lensState ?? null);
      putGlass(true);
      const mirrored = director.shownName === 'reflect';
      if (mirror) {
        mirror.amt.value = mirrored ? st.amt : 0;
        mirror.rough.value = st.rough * (1 + 0.3 * Math.sin(st.clk * 0.6));
        mirror.ph.value = st.clk * 0.8;
        mirror.off.value = st.off;
        // the cover is read into the image only while an effect is on its way (never for a still or an idle cover)
        if (gridFrom !== tex && director.busy) {
          writeImage(mirror, imageOfCover(tex.image));
          gridFrom = tex;
        }
      }
      if (director.busy && !mirrored) {
        const tinted = director.shownName === 'tint';
        // the other kind of pass is made once the one that fades out is gone
        if (pass && pass.tintOnly !== tinted && st.amt < 0.003) drop();
        if (!pass) make(tex, tinted);
        else if (tex !== texture) {
          if (pass.uniforms.cover) pass.uniforms.cover.value = tex;
          texture = tex;
        }
      } else if (pass) {
        drop();
      }
    },
    dispose() {
      putGlass(false);
      drop();
      fixture?.dispose?.();
      fixture = null;
    },
  };
};
