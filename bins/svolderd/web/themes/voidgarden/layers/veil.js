/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's veil layer: one soft film over the finished picture (layers/veil-kinds.js: the names and the seeded pick;
// tsl/veil.js: the bodies). About one section in three shows one, held for the whole section. A veil is a pass of its
// own, a full-screen quad drawn over what the post chain left on the canvas, made only while a veil shows (or waits
// for the next section) and let go when it has gone: nothing of it is in the post composite. It is seeded scene
// content: the pick is the track's seed (not the world's: a world change keeps the passes) and the section's number alone,
// a still shows the veil of section 0, and nothing live (the VJ, the clock, the music) enters it.
//
// The veil of the next section is known (the pick is pure), so it is made at a quiet point of the section, the first
// half bar `AHEAD_BARS` bars after it began (never on the frame a section changes: that frame holds the world change, the
// swing and the centre swap), and drawn once at no strength on the canvas (the first draw builds the pipeline); the
// section change only swaps it in, so the first frame it shows builds nothing. A section that changes before that point
// makes its veil when it starts, at no strength. A section change fades the veil on show out over `OUT_S` and the next in over `IN_S`
// (a still shows it whole); one veil is on show at a time.
//
//   IN_S, OUT_S                  the fade-in and fade-out, seconds
//   veilLayer(ctx, { asked, bodies, shaders })
//                                the layer factory; `asked` the debug word's name (`veil:<name>`, `none` for none),
//                                `bodies` the names that have a body, `shaders` their table (the checks' fakes)
//
// The layer carries `state` (`{ name, k, next, made, warmed, wanted, drawAmount }`: the veil on show and how far in it is,
// the name made ahead, how many passes were made and how many drawn once ahead, the name the section wants, the strength
// of the last draw) and `warm()`
// (draw what waits once at no strength; the render wrapper calls it after the chain's draw) and `force(word)`.

import { ASKED } from '../debug.js';
import { BODIES, SHADERS, createVeilMaterial } from '../tsl/veil.js';
import { pickVeil as pickVeilName, veilSeed } from './veil-kinds.js';
import { createBurst } from '../vj/cadence.js';
import { createAhead } from './ahead.js';

/** Fade-in and fade-out of a veil at a section change, seconds. */
export const IN_S = 1.2;
/** The bars into a section at which the next section's veil is made, on a half bar. */
export const AHEAD_BARS = 2;
export const OUT_S = 0.5;
/** How fast a veil gives way to a hit or a lens, and comes back, per second; and how much of it stays meanwhile. */
export const DUCK_RATE = 4;
export const DUCK_LEFT = 0.15;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const veilLayer = (ctx, {
  asked: askedWord = ASKED?.veil ?? null, bodies = BODIES, shaders = SHADERS, pick: pickVeil = pickVeilName,
} = {}) => {
  const { T, S, gpu } = ctx;
  let asked = askedWord;
  const size = new T.Vector2();
  // the veils with a body: a pick is made among them
  const AVAILABLE = Object.freeze(bodies.slice());
  let seed = null;
  // the track the passes belong to: the seed of world 0 of its set (the director's `worldSeed(0)`), read again at the first
  // update after every build and when the director's seed changes; null until then. The picks are keyed on it, so a world change keeps them.
  let trackKey = null;
  let dirSeed = null;
  // the section the pick was made for (null: none yet), and the name it wants
  let section = null;
  let wanted = null;
  // the veil on show `{ name, pass, quad, k, warmed }`; the one made ahead (same shape, never drawn at strength)
  let current = null;
  let ahead = null;
  let made = 0;
  let warmed = 0;
  let hidden = false;
  let live = false;
  let level = 1;
  // the next section's pick, made once when a section starts (no pick per frame); the seconds into the section; whether the
  // half bar that makes the next pass has come
  let nextPick = null;
  let sectionAge = 0;
  const waits = createAhead(ctx);
  let looping = false; // whether the last update was a live frame's
  let aheadDue = false;
  // the focus: a veil is an accent, so it gives way (`duck`, 0 to 1) to a hit, to an extra lens and, in a breakdown, to the
  // lens; and the scanlines (a CRT look) come only with the snare (`burst`). A frame with no VJ (a still) shows it whole.
  let duck = 0;
  const burst = createBurst();
  const state = {
    name: null, k: 0, next: null, made: 0, warmed: 0, wanted: null, drawAmount: 0, duck: 0,
  };

  const forced = () => {
    if (!asked) return undefined;
    return asked !== 'none' && AVAILABLE.includes(asked) ? asked : null;
  };

  /** Make the pass of the veil `name`: a material and a quad. */
  function make(name) {
    const pass = createVeilMaterial({ T, S, u: ctx.u, bloom: ctx.chainTextures?.bloom ?? null }, name, shaders);
    made++;
    return {
      name, pass, quad: new T.QuadMesh(pass.material), k: 0, warmed: false, // `warmed`: drawn once, unseen
    };
  }

  function free(rec) {
    if (rec) waits.free(rec, () => rec.pass.material.dispose());
  }

  /** Draw `rec` once on the canvas at strength `amount` (no tone mapping or colour conversion: the picture is already
   * display values; no clear, so the canvas keeps what the chain drew). */
  function drawAt(rec, amount) {
    const { renderer } = gpu;
    renderer.getDrawingBufferSize(size);
    rec.pass.uniforms.res.value.copy(size);
    rec.pass.uniforms.amount.value = amount;
    state.drawAmount = amount;
    const { autoClear, toneMapping, outputColorSpace } = renderer;
    renderer.autoClear = false;
    renderer.toneMapping = T.NoToneMapping;
    renderer.outputColorSpace = T.ColorManagement.workingColorSpace;
    rec.quad.render(renderer);
    renderer.autoClear = autoClear;
    renderer.toneMapping = toneMapping;
    renderer.outputColorSpace = outputColorSpace;
  }

  const drawUnseen = (rec) => drawAt(rec, 0);

  /** Draw a pass once at no strength (alpha 0, so unseen) on the real target, once it is compiled: its pipeline is built while
   * it waits and not on the frame it first shows. Whether it may be shown. */
  function warm(rec) {
    if (rec.warmed) return true;
    if (!waits.ready(rec, drawUnseen, looping)) return false;
    drawUnseen(rec);
    rec.warmed = true;
    warmed++;
    state.warmed = warmed;
    return true;
  }

  /** Draw what waits, then the veil on show, over what the post chain left on the canvas. */
  function over() {
    if (hidden) return;
    if (ahead) warm(ahead);
    if (!current || !warm(current)) return;
    const amount = current.k * (1 - (1 - DUCK_LEFT) * duck) * (current.name === 'scanlines' && live ? burst.level * level : 1);
    if (amount < 0.003) return;
    drawAt(current, amount);
  }

  /** Put `name` on show (`k` 0 to 1 where it starts): the pass made ahead when it is that one, else a new one. */
  function take(name, k) {
    if (ahead && ahead.name === name) {
      current = ahead;
      ahead = null;
    } else {
      current = make(name);
    }
    current.k = k;
    current.pass.uniforms.seed.value = veilSeed(trackKey ?? seed, section ?? 0);
  }

  function drop() {
    free(current);
    current = null;
  }

  /** The step's focus: the snare's burst (for the scanlines) and how far the veil gives way. */
  function focus(frame) {
    const vj = frame.vj ?? null;
    const dt = frame.dt ?? 0;
    live = vj !== null && (vj.level ?? 1) > 0;
    level = live ? clamp01(vj.level ?? 1) : 1;
    let snare = 0;
    if (live && frame.events) {
      for (let i = 0; i < frame.events.length; i++) {
        if (frame.events[i].type === 'snare') snare = Math.max(snare, frame.events[i].amp ?? 1);
      }
    }
    burst.step(dt, snare);
    let goal = 0;
    // no live VJ (a still, a frame of a seed): nothing is carried over from a live hit
    if (!live) duck = 0;
    else {
      const slots = ctx.lensSlots;
      let extra = false;
      if (slots) for (let i = 0; i < slots.length; i++) extra = extra || slots[i].on || slots[i].amt > 0.05;
      const lensOn = Boolean(ctx.lensState && (ctx.lensState.on || ctx.lensState.amt > 0.05));
      if (vj.hit?.kind || extra || (vj.part === 'break' && lensOn)) goal = 1;
    }
    duck += (goal - duck) * (1 - Math.exp(-dt * DUCK_RATE));
    if (duck < 0.003 && goal === 0) duck = 0;
    state.duck = duck;
  }

  function sync() {
    state.name = current?.name ?? null;
    state.k = current?.k ?? 0;
    state.next = ahead?.name ?? null;
    state.made = made;
    state.warmed = warmed;
    state.wanted = wanted;
  }

  return {
    name: 'veil',
    group: 'post',
    object: null,
    state,
    /** Whether a pass exists (on show or made ahead). */
    get built() { return current !== null || ahead !== null; },
    hide() { hidden = true; },
    /** A build (a world change, or a track's start): the passes are kept and the pick is asked again at the next update,
     * which lets them go when the track is a new one. A still takes the veil of section 0 at once, whole, and carries
     * nothing. */
    build(next, still = false) {
      if (still) {
        drop();
        if (ahead) {
          free(ahead);
          ahead = null;
        }
        trackKey = null;
      }
      // the next update reads the track's key again (a build may hand over another director)
      dirSeed = null;
      seed = next;
      duck = 0;
      burst.reset();
      state.duck = 0;
      section = null;
      wanted = null;
      nextPick = null;
      sectionAge = 0;
      aheadDue = false;
      if (still) {
        const f = forced();
        wanted = f !== undefined ? f : pickVeil(seed, 0, AVAILABLE);
        section = 0;
        if (wanted) take(wanted, 1);
      }
      sync();
    },
    /** Drawn over the post chain's picture by layers.js (the passes in the layers' order). */
    over,
    update(frame) {
      hidden = false;
      looping = frame.looping === true;
      focus(frame);
      const f = forced();
      const sections = frame.director?.sections ?? 0;
      const dt = frame.dt ?? 0;
      const dir = frame.director;
      if (dir && (trackKey === null || !dir.worldSeed || dir.seed !== dirSeed)) {
        dirSeed = dir.seed;
        const key = dir.worldSeed ? dir.worldSeed(0) : seed;
        if (trackKey !== null && key !== trackKey) {
          drop();
          if (ahead) {
            free(ahead);
            ahead = null;
          }
          section = null;
        }
        trackKey = key;
      }
      const pickKey = trackKey ?? seed;
      if (section !== sections) {
        section = sections;
        sectionAge = 0;
        aheadDue = false;
        wanted = f !== undefined ? f : pickVeil(pickKey, sections, AVAILABLE);
        nextPick = f !== undefined ? null : pickVeil(pickKey, sections + 1, AVAILABLE);
      }
      sectionAge += dt;
      // the veil on show is not the wanted one: it fades out, then the wanted one is put on show and fades in
      if (current && current.name !== wanted) {
        current.k = dt > 0 ? current.k - dt / OUT_S : 0;
        if (current.k <= 0) drop();
      }
      if (!current && wanted) take(wanted, dt > 0 ? 0 : 1);
      else if (current && dt > 0 && current.k < 1 && (current.warmed || !looping)) current.k = Math.min(1, current.k + dt / IN_S);
      // a wait that is not what is wanted or next is let go
      if (ahead && ahead.name !== (current && current.name !== wanted ? wanted : nextPick)) {
        free(ahead);
        ahead = null;
      }
      // the next section's veil is made at the first half bar (the third beat of a bar) `AHEAD_BARS` bars into the section (a
      // still, a forced word and a frame that does not advance time make nothing ahead)
      if (!aheadDue && dt > 0 && f === undefined && nextPick && sectionAge >= (AHEAD_BARS * 240) / Math.max(frame.director?.bpm ?? 120, 30)) {
        const events = frame.events;
        if (events) {
          for (let i = 0; i < events.length; i++) {
            if (events[i].type === 'beat' && (events[i].beat ?? 0) % 4 === 2) {
              aheadDue = true;
              break;
            }
          }
        }
      }
      if (aheadDue && !ahead && nextPick && nextPick !== current?.name && !(current && current.name !== wanted)) ahead = make(nextPick);
      sync();
    },
    /** Keep the veil `word` (a name or `none`; null lets the picks go on) from the next build, as the debug word does (for the
     * checks). */
    force(word) {
      asked = word;
    },
    /** Draw what waits once at no strength (the checks call it where the render wrapper would). */
    warm() {
      if (ahead) warm(ahead);
      if (current) warm(current);
      sync();
    },
    dispose() {
      drop();
      if (ahead) free(ahead);
      ahead = null;
      sync();
    },
  };
};
