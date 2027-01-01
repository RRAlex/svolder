/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The motion image drift stage: the previous frame is kept without a keyframe and advected per block
// by exact motion vectors (the camera's move and the depth), so the old world's colours smear along
// the new world's motion; a keyframe snap or an ease-out resolves it. A stage of the post chain
// (tsl/post.js), made once with the chain.
//
//   createDriftStage(parts)   `parts`: `{ T, S, lib, u, renderer, held, uniforms, sceneAt, depthTex, camera }`
//                             (`held` is the chain's pair of half-float targets, `uniforms` its
//                             `prevViewProj`, `viewProjInv`, `res`, `px`; `sceneAt(p)` reads the scene
//                             pass's colour, `depthTex` is its depth; `camera` the scene's). Without `held` the
//                             stage is neutral (the seams' fake parts); with `held` and no `depthTex` it
//                             throws (a wiring break must show). Returns `{ strengths, uv(node) -> node,
//                             color(node, uvNode) -> node, update(V, frame), setLevel(n), resize(w, h),
//                             render(renderer), dispose(), passes }`.
//   `strengths`               the stage's uniforms by name: `drift` (how much of the old picture shows,
//                             0 at rest) and `bleed` (how much of the new one is let through whole)
//   `uv(node)`                the composite's coordinates through the stage (identity)
//   `color(node, uvNode)`     the scene's colour at `uvNode` through the stage (the old picture
//                             over the new)
//   `update(V, frame)`        the strengths and the episode from `V.drift` (vj/state.js)
//   `setLevel(n)`             the budget's drift rung (1, 0.5, 0): at 0 no drift starts, none is
//                             captured or drawn (one already running goes on to its end)
//   `render(renderer)`        the stage's own pass, run before the chain: on a keyframe `held.capture()`
//                             keeps the scene as it was drawn last (the old world), then each frame
//                             the blocks' vectors are written (a texel a block) and the held picture
//                             is advected once by them into the other target and the pair swaps; with
//                             no episode it draws nothing; a camera that jumped since the last render
//                             (a cut, a teleport: `cameraJumped`) leaves the held picture where it is
//                             for that render
//   `passes`                  how many advects have been drawn (a counter, for the checks)
//   `field`                   the target of the vector field (for the checks' dispose count)
//
// All uv here are y-down, like the shader's `screenUV` on both backends; the pure half takes and gives
// y-down uv too.
//
// The vector of a block: the depth at the block's centre (the scene pass's, 16 px of the held
// target) is unprojected with this render's camera and projected with the last one's; a pixel
// takes the old picture from where its block's point was, so every pixel of a block moves alike. A
// depth at the far plane is a direction (its two unprojected points on one ray), so a rotation
// smears the sky and a dolly leaves it. Where the vector leaves the frame or differs from a
// neighbouring block's (a disocclusion, an edge) the new picture bleeds into the held one. The
// pure half below is the shader's vector in plain numbers, for the checks.
// With a neutral `V` the strength is 0 and nothing is drawn; `color` does its work under an `If`
// on a `toVar`, so a stage at rest costs what the base chain did.

import { sst as smooth } from '../num.js';

/** The block of the vector field, pixels of the held target. */
export const BLOCK = 16;
/** The depth at and over which a point is a direction (the far plane; the buffer's clear value). */
export const FAR_DEPTH = 0.99999;
/** The part of the new picture that enters the held one in a frame where a block's vector leaves
 * the frame (all of it) or differs from a neighbour's (this share, over `EDGE_PX` to `EDGE_FULL_PX`). */
const EDGE_RATE = 0.5;
const EDGE_PX = 2;
const EDGE_FULL_PX = 7;
/** How far the bleed of the whole picture rises by the end of a drift. */
const BLEED_MAX = 0.5;
/** The length of the ease-out, seconds. */
const EASE_S = 1;
/** A camera move between two renders over this is a jump (a cut, a teleport, an altitude snap): metres
 * of its position, radians of its heading. Where the renders are far apart, on a slow page, it is no jump
 * to come as far as a flight of `JUMP_MS` metres a second does in that time (none is as fast). */
export const JUMP_M = 4;
export const JUMP_MS = 120;
export const JUMP_RAD = 0.5;

/** Whether a camera that moved `metres` and turned `radians` in the `seconds` since the last render jumped. */
export function cameraJumped(metres, radians, seconds = 0) {
  return !(metres <= Math.max(JUMP_M, JUMP_MS * seconds) && radians <= JUMP_RAD);
}

/** The centre of the block `px` lies in (`px` in pixels of a target with blocks of `block`). */
export function blockOf(px, block = BLOCK) {
  return Math.floor(px / block) * block + block / 2;
}

/**
 * The vector of the pixel `uv` ([0..1], y down) whose depth is `depth` (the buffer's, 0 to 1; with
 * `webgpu` its clip depth is the buffer's, else 2 x it - 1), as the old picture's place minus the
 * pixel's, in uv (y down): `viewProjInv` is this render's camera's inverse and `prevViewProj` the last
 * render's (column-major arrays of 16, a three Matrix4's `elements`). A depth at the far plane
 * gives the vector of a direction (no translation). Writes `out` ([x, y]) and returns it.
 */
export function reproject(uv, depth, viewProjInv, prevViewProj, out, webgpu = false) {
  const nx = uv[0] * 2 - 1;
  const ny = (1 - uv[1]) * 2 - 1;
  const clipZ = (d) => (webgpu ? d : d * 2 - 1);
  const un = (z, o) => {
    const m = viewProjInv;
    for (let r = 0; r < 4; r++) o[r] = m[r] * nx + m[4 + r] * ny + m[8 + r] * z + m[12 + r];
    return o;
  };
  const h = un(clipZ(depth), [0, 0, 0, 0]);
  let x;
  let y;
  let z;
  let w;
  if (depth >= FAR_DEPTH) {
    // a direction: this point less one nearer on the same ray, projected with w = 0
    const g = un(clipZ(depth - 0.5), [0, 0, 0, 0]);
    x = h[0] / h[3] - g[0] / g[3];
    y = h[1] / h[3] - g[1] / g[3];
    z = h[2] / h[3] - g[2] / g[3];
    w = 0;
  } else {
    x = h[0];
    y = h[1];
    z = h[2];
    w = h[3];
  }
  const p = prevViewProj;
  const px = p[0] * x + p[4] * y + p[8] * z + p[12] * w;
  const py = p[1] * x + p[5] * y + p[9] * z + p[13] * w;
  const pw = p[3] * x + p[7] * y + p[11] * z + p[15] * w;
  if (!(pw > 1e-6)) {
    out[0] = 0;
    out[1] = 0;
    return out;
  }
  out[0] = (px / pw * 0.5 + 0.5) - uv[0];
  out[1] = (1 - (py / pw * 0.5 + 0.5)) - uv[1];
  return out;
}

const centre = [0, 0];
/**
 * The vector of the pixel (`x`, `y`) of a `w` x `h` target: the one of its block's centre, read from
 * `depthAt(u, v)` there (`reproject`'s uv and depth). Writes `out` and returns it.
 */
export function blockVector(x, y, w, h, block, depthAt, viewProjInv, prevViewProj, out, webgpu = false) {
  centre[0] = blockOf(x, block) / w;
  centre[1] = blockOf(y, block) / h;
  return reproject(centre, depthAt(centre[0], centre[1]), viewProjInv, prevViewProj, out, webgpu);
}

/**
 * How much of the old picture shows (`hold`, 0 to 1) and how much of the new one is let through whole
 * (`bleed`, 0 to `BLEED_MAX`) at `age` seconds of a drift of `dur`. A `snap` holds the old picture
 * whole until `dur`, then it is gone in one frame; an `ease` holds it until the last second and
 * eases it out over that (over all of it when the drift is shorter). The bleed rises with the age.
 * Writes `out` (made when absent) and returns it.
 */
export function driftEnvelope(age, dur, resolve, out = { hold: 0, bleed: 0 }) {
  const a = Number.isFinite(age) ? age : 0;
  const d = Number.isFinite(dur) ? Math.max(0, dur) : 0;
  if (a >= d || d <= 0) {
    out.hold = 0;
    out.bleed = 0;
    return out;
  }
  const x = Math.max(0, a) / d;
  let hold = 1;
  if (resolve === 'ease') {
    const ease = Math.min(EASE_S, d);
    hold = 1 - smooth(d - ease, d, a);
  }
  out.hold = hold;
  out.bleed = BLEED_MAX * x * x;
  return out;
}

/** The stage with nothing to drift (no held targets to draw into): strength 0, everything passes through. */
function neutralStage(S) {
  const strengths = { drift: S.uniform(0), bleed: S.uniform(0) };
  return {
    strengths,
    passes: 0,
    uv: (node) => node,
    color: (node) => node,
    update() {
      strengths.drift.value = 0;
      strengths.bleed.value = 0;
    },
    setLevel() {},
    resize() {},
    render() {},
    dispose() {},
    field: null,
  };
}

export function createDriftStage({
  T, S, renderer, held, uniforms, sceneAt, depthTex, camera,
}) {
  if (!held) return neutralStage(S);
  if (!depthTex) throw new Error('drift stage: held targets without the scene depth');
  const {
    vec2, vec4, float, uniform, mix, max, floor, smoothstep, select, If, screenUV,
  } = S;
  const strengths = { drift: uniform(0), bleed: uniform(0) };
  const env = { hold: 0, bleed: 0 };
  const stage = { passes: 0 };
  // the buffer's depth to clip depth: d * a + b (WebGPU's is the buffer's, WebGL's is 2 x it - 1)
  const gpu = renderer?.coordinateSystem === T?.WebGPUCoordinateSystem;
  const zmap = uniform(new T.Vector2(gpu ? 1 : 2, gpu ? 0 : -1));
  const hres = uniform(new T.Vector2(1, 1));
  const { prevViewProj, viewProjInv } = uniforms;
  // the composite's node reads a 1 x 1 stand-in until a drift draws: the held targets take their memory
  // at the first capture, not when the chain is built
  const blank = new T.DataTexture(new Uint8Array(4), 1, 1);
  blank.needsUpdate = true;
  const oldTex = S.texture(blank);
  const showTex = S.texture(blank);
  const at = (tex, p) => tex.sample(p).level(0);

  // the vector of a block, in uv, from the depth at its centre `c`
  const vectorAt = (c) => {
    const d = at(depthTex, c).x;
    const nd = vec2(c.x.mul(2).sub(1), c.y.oneMinus().mul(2).sub(1));
    const clip = (z) => vec4(nd, z, 1);
    const h = viewProjInv.mul(clip(d.mul(zmap.x).add(zmap.y)));
    const g = viewProjInv.mul(clip(d.sub(0.5).mul(zmap.x).add(zmap.y)));
    const far = d.greaterThanEqual(FAR_DEPTH);
    const world = h.xyz.div(h.w);
    const dir = world.sub(g.xyz.div(g.w));
    const p = prevViewProj.mul(vec4(select(far, dir, world), select(far, float(0), float(1))));
    const ndc = p.xy.div(p.w).mul(0.5).add(0.5);
    const prev = vec2(ndc.x, ndc.y.oneMinus());
    return select(p.w.greaterThan(1e-6), prev.sub(c), vec2(0, 0));
  };

  // the field of vectors, a texel a block (written by its own small pass), then the advect pass reads
  // a pixel's block and its four neighbours'
  const field = new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false });
  field.texture.minFilter = T.NearestFilter;
  field.texture.magFilter = T.NearestFilter;
  const fres = uniform(new T.Vector2(1, 1));
  const fieldTex = S.texture(field.texture);
  const fieldMaterial = new T.NodeMaterial();
  fieldMaterial.fragmentNode = (() => {
    const cell = floor(screenUV.mul(fres));
    const c = cell.mul(BLOCK).add(BLOCK / 2).div(hres).min(0.999);
    return vec4(vectorAt(c), 0, 1);
  })();
  const fieldQuad = new T.QuadMesh(fieldMaterial);

  const advectMaterial = new T.NodeMaterial();
  advectMaterial.fragmentNode = (() => {
    const cell = floor(screenUV.mul(hres).div(BLOCK));
    const vectorOf = (k) => at(fieldTex, cell.add(k).add(0.5).div(fres).clamp(0.0001, 0.9999)).xy;
    const v = vectorOf(vec2(0, 0));
    // the neighbours' vectors: an edge or a disocclusion where they differ
    const jump = (k) => S.length(v.sub(vectorOf(k)).mul(hres));
    const diverge = max(max(jump(vec2(1, 0)), jump(vec2(-1, 0))), max(jump(vec2(0, 1)), jump(vec2(0, -1))));
    const src = screenUV.add(v);
    const outside = select(
      src.x.lessThan(0).or(src.x.greaterThan(1)).or(src.y.lessThan(0)).or(src.y.greaterThan(1)),
      float(1),
      float(0),
    );
    const old = at(oldTex, src.clamp(0, 1)).rgb;
    const fresh = sceneAt(screenUV).rgb;
    const rate = max(outside, smoothstep(EDGE_PX, EDGE_FULL_PX, diverge).mul(EDGE_RATE));
    return vec4(mix(old, fresh, rate), 1);
  })();
  const advectQuad = new T.QuadMesh(advectMaterial);

  let level = 1;
  let wasCapture = false;
  let running = false;
  let wantCapture = false;
  let captured = false;
  // the camera's pose at the last render the stage drew: position, then the z axis of its matrix
  const pose = new Float64Array(6);
  let havePose = false;
  // how old the drift is, and how old it was at that render, seconds
  let age = 0;
  let poseAge = 0;
  // whether the camera jumped since the last pose (stores this one)
  const jumpedNow = () => {
    if (!camera) return false;
    const e = camera.matrixWorld.elements;
    let jumped = false;
    if (havePose) {
      const dx = e[12] - pose[0];
      const dy = e[13] - pose[1];
      const dz = e[14] - pose[2];
      const dot = e[8] * pose[3] + e[9] * pose[4] + e[10] * pose[5];
      const turn = Math.acos(Math.min(1, Math.max(-1, dot)));
      jumped = cameraJumped(Math.sqrt(dx * dx + dy * dy + dz * dz), turn, age - poseAge);
    }
    pose[0] = e[12];
    pose[1] = e[13];
    pose[2] = e[14];
    pose[3] = e[8];
    pose[4] = e[9];
    pose[5] = e[10];
    havePose = true;
    poseAge = age;
    return jumped;
  };

  stage.strengths = strengths;
  stage.uv = (node) => node;
  stage.color = (node, uvNode) => {
    const out = node.toVar();
    If(strengths.drift.greaterThan(0), () => {
      const old = at(showTex, uvNode).rgb;
      out.assign(mix(node, mix(old, node, strengths.bleed), strengths.drift));
    });
    return out;
  };
  stage.setLevel = (n) => {
    level = n;
  };
  stage.update = (V) => {
    const d = V?.drift;
    const on = Boolean(d?.on);
    const live = on && (level > 0 || running);
    if (!live) {
      running = false;
      captured = false;
      wantCapture = false;
      havePose = false;
      strengths.drift.value = 0;
      strengths.bleed.value = 0;
      wasCapture = Boolean(d?.capture);
      return;
    }
    if (!running) {
      running = true;
      captured = false;
      wantCapture = true;
    } else if (d.capture && !wasCapture) {
      wantCapture = true;
    }
    wasCapture = Boolean(d.capture);
    age = Number.isFinite(d.age) ? d.age : 0;
    driftEnvelope(d.age, d.dur, d.resolve, env);
    const k = Number.isFinite(d.k) ? Math.min(1, Math.max(0, d.k)) : 0;
    strengths.drift.value = env.hold * k;
    strengths.bleed.value = env.bleed;
  };
  stage.resize = () => {};
  /** The draws of the stage's two passes, as `render` makes them, one a function: each run under a compile's renderer compiles one. */
  stage.warmSteps = () => [[field, fieldQuad], [held[1], advectQuad]].map(([to, quad]) => () => {
    renderer.setRenderTarget(to);
    quad.render(renderer);
  });
  stage.render = () => {
    if (!running || strengths.drift.value <= 0) return;
    const jumped = jumpedNow();
    if (wantCapture) {
      // the scene as it was drawn last, before this frame's world draws over it (nothing to keep
      // before the first draw: the capture waits)
      if (held.capture() !== false) {
        captured = true;
        wantCapture = false;
      }
    } else if (captured && !jumped) {
      hres.value.set(held[0].width, held[0].height);
      const fw = Math.ceil(held[0].width / BLOCK);
      const fh = Math.ceil(held[0].height / BLOCK);
      if (field.width !== fw || field.height !== fh) field.setSize(fw, fh);
      fres.value.set(fw, fh);
      renderer.setRenderTarget(field);
      fieldQuad.render(renderer);
      oldTex.value = held[0].texture;
      renderer.setRenderTarget(held[1]);
      advectQuad.render(renderer);
      renderer.setRenderTarget(null);
      held.swap();
      stage.passes++;
    }
    showTex.value = held[0].texture;
  };
  stage.field = field;
  stage.dispose = () => {
    blank.dispose();
    advectMaterial.dispose();
    fieldMaterial.dispose();
    field.dispose();
  };
  return stage;
}
