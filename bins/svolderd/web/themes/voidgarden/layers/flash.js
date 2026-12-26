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
//   QUIET_BARS                   the bars of live running before the pass is made at a half bar
//   flashLayer(ctx, { bodies })  the layer factory; `state` is `{ kind, level, made, warmed, built, captured, cx, cy }` (the
//                                pattern in force, its strength, the passes made and drawn once ahead, the copies taken, the
//                                centre place written)
//
// The centre piece's place (the record `ctx.hero.at`, projected with the frame's camera, y down as `screenUV`) is
// written to the pass each frame for the patterns that start from it (`ring-burst`).
//
// The camera flash's held picture (the hit's `hold`, set at Full where the budget affords the heavy VJ items): on the hit's
// first frame a capture quad copies the finished canvas (tsl/flash.js `createCapture`), made and drawn once with the pass,
// and the flash then fades over that copy at the full draw rate, the live picture coming back as it dies.

import { // 0.44.0 5.4 hook (darkOf, createCapture)
  FLASH_NAMES, createFlashMaterial, createCapture, levelOf, darkOf, BODIES,
} from '../tsl/flash.js';
import { JERKY } from '../vj/state.js'; // 0.44.0 5.4 hook
import { createAhead } from './ahead.js';

export const QUIET_BARS = 1;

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
    kind: null, level: 0, made: 0, warmed: 0, built: false, captured: 0, cx: 0.5, cy: 0.5,
  };
  const ahead = createAhead(ctx);
  let looping = false; // whether the last update was a live frame's

  function drop() {
    const gone = [pass?.material, cap?.material, cap?.texture, cap?.source];
    if (capQuad) ahead.free(capQuad, () => {});
    if (quad) ahead.free(quad, () => { for (const r of gone) r?.dispose(); });
    pass = null;
    quad = null;
    cap = null;
    capQuad = null;
    captured = false;
    warmed = false;
  }

  /** The pass of the first flash hit (once, not per step). 0.44.0 5.4 hook (split out of update for the allocation scan) */
  function make() {
    // the held picture (0.44.0 5.4 hook): the copy's quad and the pass that shows it; none where the renderer has no canvas target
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

  function drawNow(q) { // 0.44.0 5.4 hook (the quad is a parameter: the copy's and the pass's)
    const renderer = gpu.renderer;
    renderer.getDrawingBufferSize(size);
    pass.uniforms.res.value.copy(size);
    const autoClear = renderer.autoClear;
    const toneMapping = renderer.toneMapping;
    const outputColorSpace = renderer.outputColorSpace;
    renderer.autoClear = false;
    renderer.toneMapping = T.NoToneMapping;
    renderer.outputColorSpace = T.ColorManagement.workingColorSpace;
    q.render(renderer);
    renderer.autoClear = autoClear;
    renderer.toneMapping = toneMapping;
    renderer.outputColorSpace = outputColorSpace;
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
    const un = pass.uniforms; // 0.44.0 5.4 hook
    if (nowKind >= 0 && un.hold.value > 0.5 && !captured) { // the held picture is copied once, on the hit's first frame
      drawNow(capQuad);
      captured = true;
      state.captured++;
    } else if (un.hold.value < 0.5) {
      captured = false;
    }
    if (nowKind >= 0 && (un.level.value > 0.003 || un.dark.value > 0.003)) drawNow(quad);
  }

  return {
    name: 'flash',
    group: 'post',
    object: null,
    state,
    get built() { return pass !== null; },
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
      // a jerky pattern stops when Motion drops to Calm in its length, as the hits stage does for 0.43.0's strobe
      const shown = hit && hit.kind && (V.level ?? 1) > 0 && !((V.level ?? 1) < 1 && JERKY.includes(hit.kind)); // 0.44.0 5.4 hook
      const index = shown ? FLASH_NAMES.indexOf(hit.kind) : -1;
      nowKind = index;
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
        return;
      }
      const un = pass.uniforms;
      if (index < 0) {
        un.dark.value = 0; // 0.44.0 5.4 hook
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
      un.dark.value = warmed ? darkOf(hit.kind, p, (hit.seed % 1024) / 1024) * (hit.k ?? 1) : 0; // 0.44.0 5.4 hook
      if (hit.seed !== heldSeed) {
        heldSeed = hit.seed;
        captured = false;
      }
      un.hold.value = warmed && capQuad && hit.kind === 'camflash' && hit.hold === true && (V.level ?? 1) >= 1 ? 1 : 0; // 0.44.0 5.4 hook (held at Full only)
      un.phase.value = p;
      un.seed.value = (hit.seed % 1024) / 1024;
      state.level = un.level.value;
      const at = ctx.hero?.at;
      const cam = frame.camera;
      if (at && cam && !(at.size <= 0)) { // 0.46.0 3.6 hook (a centre of size 0 is no centre: it keeps its old start)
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
