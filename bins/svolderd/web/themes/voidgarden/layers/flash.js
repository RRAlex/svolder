/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's flash layer: the live VJ's flash patterns (`blinders`, `strobe-run`, `ring-burst`, `sweep`, `camflash`;
// vj/state.js HITS) drawn by one pass of their own, a full-screen quad added over the post chain's picture (tsl/flash.js).
// The pass is made once at a quiet point, the first half bar (the third beat of a bar) `QUIET_BARS` bar after the live VJ
// began to run, compiled in the background (ahead.js) and then drawn once at no strength; it is kept until `dispose()` (a
// world change, a rebuild or a long quiet leaves it), so a flash hit's own frames build nothing. An idle pass draws nothing.
// A flash hit that comes before the quiet point makes the pass and is seen from the moment it is compiled, if it still runs.
// Nothing of it is in the post composite or the hits stage. It is the live VJ's alone: a still, or a frame of a seed,
// carries no `V`, so nothing is made or drawn.
//
// Two of what it draws are seams (tsl/seam.js): the `sweep`, and the drop's colour front (wave.js; `ctx.front`, written by
// layers.js each frame). While one is on the screen the finished picture is copied each frame, for the seam to bend. The sweep goes
// from the colours of the scene that was left to those of the one on show for `OLD_S` seconds after a change, else between the
// scene's own two; the front goes from the colours before the drop to the drop's.
//
//   OLD_S                        how long after a change of scene the sweep still has the old scene's colours
//   QUIET_BARS                   the bars of live running before the pass is made at a half bar
//   flashLayer(ctx, { bodies })  the layer factory; `state` is `{ kind, level, made, warmed, built, captured, cx, cy }` (the
//                                pattern in force, its strength, the passes made and drawn once ahead, the copies taken for
//                                a held picture, the centre place written), `seam` (the strongest seam's strength)
//
// The centre piece's place (the record `ctx.hero.at`, projected with the frame's camera, y down as `screenUV`) is
// written to the pass each frame for the patterns that start from it (`ring-burst`).
//
// The camera flash's held picture (the hit's `hold`, set at Full where the budget affords the heavy VJ items): on the hit's
// first frame a capture quad copies the finished canvas (tsl/flash.js `createCapture`), made and drawn once with the pass,
// and the flash then fades over that copy at the full draw rate, the live picture coming back as it dies.

import { // darkOf, createCapture
  FLASH_NAMES, createFlashMaterial, createCapture, levelOf, darkOf, BODIES,
} from '../tsl/flash.js';
import {
  ROWS, SEAM, apartOf, frontLevel, leanOf, strideOf,
} from '../tsl/seam.js';
import { JERKY } from '../vj/state.js';
import { createAhead, overCanvas } from './ahead.js';

export const QUIET_BARS = 1;
export const OLD_S = 6;

/** How far a colour is from grey, for its own light. */
const spreadOf = (c) => { const top = Math.max(c.r, c.g, c.b); return top > 1e-4 ? (top - Math.min(c.r, c.g, c.b)) / top : 0; };

/** The beat of a seam that has come the share `p` of its beats: 1 as one falls, dying away before the next. */
const beatOf = (p) => { const b = p * SEAM.beats; return Math.exp(-5 * (b - Math.floor(b))); };

export const flashLayer = (ctx, { bodies = BODIES } = {}) => {
  const { T, S, gpu } = ctx;
  const size = new T.Vector2();
  const spot = new T.Vector3();
  let pass = null;
  let quad = null;
  let capQuad = null; // draws the copy of the finished picture the camera flash holds (made with the pass)
  let cap = null;
  let captured = false;
  let heldSeed = -1;
  let warmed = false;
  let live = 0; // seconds the live VJ has run
  let hidden = false;
  let made = 0;
  let nowKind = -1;
  const state = {
    kind: null, level: 0, made: 0, warmed: 0, built: false, captured: 0, cx: 0.5, cy: 0.5, seam: 0,
  };
  // the colours of the scene that was left, and the seconds since (the sweep comes from them for a while)
  const left = new T.Color();
  let since = Infinity;
  let turning = false;
  const ahead = createAhead(ctx);
  let looping = false; // whether the last update was a live frame's
  const scratch = new T.Color();
  let tilt = { lean: 0, bow: 0 };
  let sweptSeed = -1;

  function drop() {
    const gone = [pass?.material, pass?.fields, cap?.material, cap?.texture, cap?.source];
    if (capQuad) ahead.free(capQuad, () => {});
    if (quad) ahead.free(quad, () => { for (const r of gone) r?.dispose(); });
    pass = null;
    quad = null;
    cap = null;
    capQuad = null;
    captured = false;
    warmed = false;
  }

  /** The pass of the first flash hit (once, not per step). split out of update for the allocation scan */
  function make() {
    // the held picture: the copy's quad and the pass that shows it; none where the renderer has no canvas target
    cap = gpu.renderer?.getCanvasTarget && S.viewportTexture && T.FramebufferTexture
      ? createCapture({ T, S, renderer: gpu.renderer }) : null;
    pass = createFlashMaterial({
      T, S, u: ctx.u, bodies, frozen: cap?.texture ?? null,
    });
    quad = new T.QuadMesh(pass.material);
    capQuad = cap ? new T.QuadMesh(cap.material) : null;
    made++;
    state.made = made;
  }

  function drawNow(q) { // the quad is a parameter: the copy's and the pass's
    const renderer = gpu.renderer;
    renderer.getDrawingBufferSize(size);
    pass.uniforms.res.value.copy(size);
    overCanvas(T, renderer, q);
  }

  /** Whether both quads are compiled. The copy takes nothing from the canvas meanwhile: outside a frame the canvas holds no
   * finished picture, and asking WebGPU for it there shows an empty one. */
  function compiled() {
    if (cap) cap.copying = !looping;
    const shows = ahead.ready(quad, drawNow, looping);
    const copies = !capQuad || ahead.ready(capQuad, drawNow, looping);
    if (!shows || !copies) return false;
    if (cap) cap.copying = true;
    return true;
  }

  /** Draw the pass over what the chain left: once at no strength when it is new and compiled, then at the pattern's strength. */
  function over() {
    if (hidden || !pass) return;
    if (!warmed) {
      pass.uniforms.level.value = 0;
      if (!compiled()) return;
      if (capQuad) drawNow(capQuad); // sizes the copy: the pipeline of both is built on a frame that shows nothing
      drawNow(quad);
      warmed = true;
      state.warmed++;
      return;
    }
    const un = pass.uniforms;
    if (nowKind >= 0 && un.hold.value > 0.5 && !captured) { // the held picture is copied once, on the hit's first frame
      drawNow(capQuad);
      captured = true;
      state.captured++;
    } else if (un.hold.value < 0.5) {
      captured = false;
    }
    const seam = state.seam > 0.003 && capQuad !== null;
    if (seam && un.hold.value < 0.5) drawNow(capQuad); // the picture as it is now, for the seam to bend (a held one is that already)
    if (seam || (nowKind >= 0 && (un.level.value > 0.003 || un.dark.value > 0.003))) drawNow(quad);
  }

  /** A colour as the screen has it, into a uniform's vector. */
  const paint = (to, c) => {
    scratch.copy(c).convertLinearToSRGB();
    to.value.set(scratch.r, scratch.g, scratch.b);
  };

  /** Of two colours of a scene the first, or the second where that is more of a colour: a pale one in a seam reads as grey. */
  const strongerOf = (a, b) => (spreadOf(b) > spreadOf(a) * 1.4 ? b : a);

  /** Write the two seams for this frame: the sweep of the hit at `p` of its length and `level`, and the drop's colour front. */
  function seams(p, level, hit, fresh) {
    const u = ctx.u;
    const un = pass.uniforms.seam;
    if (level > 0) {
      const s = (hit.seed % 1024) / 1024;
      const right = s < 0.5;
      const at = strideOf(p) * 1.36 - 0.18;
      if (fresh) {
        tilt = leanOf(s);
        paint(un.from, since < OLD_S ? left : u.colB.value);
        paint(un.to, strongerOf(u.colA.value, (u.colAccent ?? u.colA).value));
      }
      un.line.value.set(right ? at : 1 - at, right ? 1 : -1, tilt.lean, tilt.bow);
      un.beats.value.x = beatOf(p);
      pass.fields?.write(ROWS.sweep, -0.5, 0.5, s * 97, u.time.value);
    }
    const wave = ctx.front ?? null;
    const k = wave ? wave.k : null;
    // where the picture goes black before a drop the seam goes with it
    const seen = Math.min(1, ctx.env?.exposure?.value ?? 1);
    const strong = frontLevel(k) * seen;
    if (strong > 0) {
      un.front.value.set(wave.horizon, wave.r);
      paint(un.frontFrom, strongerOf((u.colA.old ?? u.colB).value, (u.colB.old ?? u.colB).value));
      paint(un.frontTo, strongerOf((u.colAccent ?? u.colA).value, u.colA.value));
      un.beats.value.y = beatOf(k);
      const wide = size.x / Math.max(1, size.y) / 2;
      const apart = apartOf(wave.r);
      pass.fields?.write(ROWS.above, apart - wide, apart + wide, 23, u.time.value);
      pass.fields?.write(ROWS.below, -apart - wide, -apart + wide, 23, u.time.value);
    }
    un.levels.value.set(level * seen, strong);
    state.seam = Math.max(level * seen, strong);
  }

  return {
    name: 'flash',
    group: 'post',
    object: null,
    state,
    get built() { return pass !== null; },
    /** The pass's uniforms, for the checks (null before it is made). */
    get uniforms() { return pass?.uniforms ?? null; },
    hide() { hidden = true; },
    over,
    build() {
      nowKind = -1;
    },
    update(frame) {
      hidden = false;
      looping = frame.looping === true;
      const V = frame.vj ?? null;
      const hit = V?.hit;
      // a jerky pattern stops when Motion drops to Calm in its length, as the hits stage does for its strobe
      const shown = hit && hit.kind && (V.level ?? 1) > 0 && !((V.level ?? 1) < 1 && JERKY.includes(hit.kind));
      const index = shown ? FLASH_NAMES.indexOf(hit.kind) : -1;
      nowKind = index;
      const change = V !== null && Boolean(V.warp?.kind || V.journey?.kind);
      since = change ? 0 : since + (frame.dt ?? 0);
      if (change && !turning) left.copy(strongerOf(ctx.u.colA.value, ctx.u.colB.value));
      turning = change;
      const running = V !== null && (V.level ?? 1) > 0;
      if (running) live += frame.dt ?? 0;
      let quiet = false;
      if (running && !pass && live >= (QUIET_BARS * 240) / Math.max(frame.director?.bpm ?? 120, 30)) {
        const events = frame.events;
        for (let i = 0; events && i < events.length; i++) if (events[i].type === 'beat' && (events[i].beat ?? 0) % 4 === 2) quiet = true;
      }
      if (!pass && (index >= 0 || quiet)) {
        make();
      }
      state.built = pass !== null;
      state.kind = index >= 0 ? hit.kind : null;
      if (!pass) {
        state.level = 0;
        state.seam = 0;
        return;
      }
      const un = pass.uniforms;
      if (index < 0) {
        if (warmed && running) seams(0, 0, null, false);
        else state.seam = 0;
        sweptSeed = -1;
        un.dark.value = 0;
        un.hold.value = 0;
        un.level.value = 0;
        un.kind.value = -1;
        state.level = 0;
        return;
      }
      const p = hit.dur > 0 ? hit.age / hit.dur : 1;
      const level = levelOf(hit.kind, p, (hit.seed % 1024) / 1024) * (hit.k ?? 1);
      un.kind.value = index;
      un.level.value = warmed ? level : 0;
      un.dark.value = warmed ? darkOf(hit.kind, p, (hit.seed % 1024) / 1024) * (hit.k ?? 1) : 0;
      if (hit.seed !== heldSeed) {
        heldSeed = hit.seed;
        captured = false;
      }
      un.hold.value = warmed && capQuad && hit.kind === 'camflash' && hit.hold === true && (V.level ?? 1) >= 1 ? 1 : 0; // held at Full only
      un.phase.value = p;
      un.seed.value = (hit.seed % 1024) / 1024;
      state.level = un.level.value;
      const swept = hit.kind === 'sweep';
      if (warmed) seams(p, swept ? un.level.value : 0, hit, swept && hit.seed !== sweptSeed);
      else state.seam = 0;
      sweptSeed = swept && warmed ? hit.seed : -1;
      const at = ctx.hero?.at;
      const cam = frame.camera;
      if (at && cam && !(at.size <= 0)) { // a centre of size 0 is no centre: it keeps its old start
        spot.set(at.x, at.y, at.z).project(cam);
        un.centre.value.set(spot.x * 0.5 + 0.5, 0.5 - spot.y * 0.5);
        state.cx = un.centre.value.x;
        state.cy = un.centre.value.y;
      }
    },
    dispose() {
      drop();
    },
  };
};
