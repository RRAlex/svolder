/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The veils in TSL: a soft film laid over the finished picture. Each veil is a pass of its own, a full-screen quad drawn
// over what the post chain left on the canvas and alpha-blended, made only while that veil shows (layers/veil.js).
// Nothing of it is in the post composite. A veil's body is a function `(parts) => { rgb, alpha }` of nodes: the
// colour of the film and how much of it covers the picture at each pixel (0 to 1, before `parts.amount`).
//
// Screen-space maths: a veil that depends on a place reads `screenUV` (y down on both backends: 0 at the top, 1 at
// the bottom) and states which way it counts; one that is the same everywhere (the grain) reads the pixel's own
// coordinate and has no up or down.
//
//   SHADERS                          the bodies by name (the table a new veil adds a row to)
//   BODIES                           the names with a body, in order (the veils the layer can show)
//   GRAIN                            the grain's numbers (tunable at the look run)
//   createVeilMaterial(parts, name, shaders = SHADERS)
//                                    `{ material, uniforms }`: `parts` are `T`, `S`, `u` (the scene's uniforms: the
//                                    time and the palette's colours), `bloom` (optional: the bloom's first level as a
//                                    texture, `ctx.chainTextures.bloom`); `uniforms` carries `amount` (0 to 1, the
//                                    veil's strength now), `res` (the drawing buffer's size) and `seed` (0 to 1, a
//                                    number for each track's section, set when the veil is put on show) beside a
//                                    body's own. A body is handed `amount`, `res`, `seed` and `bloom(uv)`, a function
//                                    of a `screenUV`-style uv (y down) to the bloom's colour (black without one)

/** The grain's numbers: the film's cell in pixels, how many times a second it changes, how much of the picture the
 * densest speck covers. */
export const GRAIN = Object.freeze({ cell: 1.6, hz: 24, alpha: 0.16 });

/** The grain: specks of white and black, a new set 24 times a second, the same everywhere on the screen. */
function grain({ S, u, seed }) {
  const {
    vec2, vec3, float, dot, fract, floor, sin, abs, step, screenCoordinate,
  } = S;
  const hash = (p) => fract(sin(dot(p, vec2(12.9898, 78.233))).mul(43758.5453));
  const cell = floor(screenCoordinate.xy.div(GRAIN.cell));
  // the set changes 24 times a second and is held while Calm or Still slows the picture (u.calm): a speck set a second reads as a flicker;
  // the step wraps so a long session keeps the hash's precision
  const frameStep = S.mod(floor(u.time.mul(GRAIN.hz)), 997).mul(S.step(u.calm, 0.5));
  const n = hash(cell.add(frameStep.mul(vec2(17.13, 5.71))).add(seed.mul(331.7))).sub(0.5).mul(2);
  return {
    rgb: vec3(step(float(0), n)),
    alpha: abs(n).mul(GRAIN.alpha),
  };
}

/** The leaks', scanlines', dirt's and corners' numbers: strengths are the most of the picture each covers. */
export const LEAKS = Object.freeze({ alpha: 0.42, blobs: 3, radius: 0.34, drift: 0.07 });
export const SCANLINES = Object.freeze({ period: 3, dark: 0.2, band: 0.05, bandHz: 0.043 });
export const DIRT = Object.freeze({ base: 0.07, lit: 0.6, bigCells: 6, smallCells: 17 });
export const CORNERS = Object.freeze({ alpha: 0.45, from: 0.5, breathe: 0.12 });

/** The palette's pair as display values (the picture's own space). */
const display = (S, v) => S.pow(S.max(v, S.vec3(0)), S.vec3(0.4545));

/** Drifting light leaks: soft glows entering from the left, right and top edges, wandering slowly along them (y
 * down: the top edge is y 0). In the visit's own two colours (`own`, a set of `lib.own`), a little of the scene's second in them. */
function leaks({
  S, u, seed, res, own,
}) {
  const {
    vec2, vec3, float, screenUV, sin, exp, max, mix, length,
  } = S;
  const warm = mix(display(S, own.main), display(S, own.second), 0.4);
  let glow = float(0);
  const t = u.time;
  for (let i = 0; i < LEAKS.blobs; i++) {
    const ph = seed.mul(6.2831).add(i * 2.1);
    const along = sin(t.mul(0.05 + i * 0.013).add(ph)).mul(0.5).add(0.5);
    // blob 0 on the left edge, 1 on the right, 2 on the top: the other coordinate wanders
    const wander = sin(t.mul(0.09 - (i % 3) * 0.01).add(ph)).mul(LEAKS.drift);
    const edge = [
      () => vec2(float(-0.02).add(wander), along.mul(0.8).add(0.1)),
      () => vec2(float(1.02).add(wander), along.mul(0.7).add(0.15)),
      () => vec2(along.mul(0.8).add(0.1), float(-0.02).add(wander)),
    ][i % 3]();
    // the glow is round on the screen and its radius is a share of the shorter side, so a portrait phone gets the same
    // glow as a landscape screen of the same shorter side, not a wash over the width
    const d = length(screenUV.sub(edge).mul(res)).div(S.min(res.x, res.y));
    glow = max(glow, exp(d.mul(d).div(-(LEAKS.radius * LEAKS.radius))));
  }
  const tint = mix(warm, display(S, u.colB), 0.18);
  return { rgb: tint, alpha: glow.mul(LEAKS.alpha) };
}

/** Scanlines: dark rows every `SCANLINES.period` pixels (the pixel row, no up or down) and one faint wide band
 * rolling down the picture (y down: it moves toward the bottom). */
function scanlines({ S, u, res, seed }) {
  const {
    vec3, float, screenCoordinate, screenUV, sin, smoothstep, fract, abs, mix,
  } = S;
  // the period is a whole number of pixels at every size (3 px, 6 px from 1200 px tall, ...): no beat between the rows
  // and the pixel grid, and the rows stay as fine on a phone as on a desktop
  const period = S.max(S.floor(res.y.div(800).add(0.5)), float(1)).mul(SCANLINES.period);
  const row = fract(screenCoordinate.y.div(period).add(seed.mul(7)));
  // each edge is one pixel and a half wide (the rows are a few pixels, so a fixed fraction would be under a pixel)
  const ramp = S.max(float(0.125), float(0.75).div(period));
  const line = smoothstep(float(0.375).sub(ramp), float(0.375).add(ramp), abs(row.sub(0.5)));
  // the band runs from above the picture to below it (at -0.2 to 1.2, half width 0.18), out of sight where it wraps
  const at = fract(u.time.mul(SCANLINES.bandHz).add(seed)).mul(1.4).sub(0.2);
  const band = float(1).sub(smoothstep(float(0), float(0.18), abs(screenUV.y.sub(at))));
  const dark = line.mul(SCANLINES.dark);
  const glow = band.mul(SCANLINES.band);
  const a = dark.add(glow);
  const rgb = mix(vec3(0), vec3(0.85, 0.95, 1), glow.div(a.max(0.0001)));
  return { rgb, alpha: a };
}

/** Dirt on the lens: seeded soft discs and smudges on a jittered grid, always faint, lit where the bloom is bright
 * (it reads the chain's bloom, black without one). The picture-space uv is y down; the discs have no up. */
function dirt({ S, seed, res, bloom }) {
  const {
    vec2, vec3, float, screenUV, floor, fract, sin, dot, smoothstep, length, mix, max, step,
  } = S;
  const hash = (p, k) => fract(sin(dot(p, vec2(12.9898, 78.233)).add(k)).mul(43758.5453));
  const aspect = res.x.div(res.y);
  const p = vec2(screenUV.x.mul(aspect), screenUV.y);
  const layerOf = (cells, k, present, size) => {
    const q = p.mul(cells);
    const id = floor(q).add(seed.mul(91.7).add(k));
    const f = fract(q);
    const centre = vec2(hash(id, 1), hash(id, 2)).mul(0.5).add(0.25);
    const r = hash(id, 3).mul(size).add(size * 0.45);
    const here = step(present, hash(id, 4));
    return float(1).sub(smoothstep(r.mul(0.35), r, length(f.sub(centre)))).mul(here).mul(hash(id, 5).mul(0.6).add(0.4));
  };
  const mask = max(layerOf(DIRT.bigCells, 0, 0.6, 0.3), layerOf(DIRT.smallCells, 40, 0.72, 0.22).mul(0.8));
  const lit = display(S, bloom(screenUV));
  const luma = dot(lit, vec3(0.299, 0.587, 0.114));
  const light = smoothstep(float(0.04), float(0.7), luma);
  const rgb = mix(vec3(0.62, 0.62, 0.6), lit.mul(1.6).add(0.2), light);
  return { rgb, alpha: mask.mul(light.mul(DIRT.lit).add(DIRT.base)) };
}

/** Coloured corners: the palette's pair spilling in from the four corners (left from the first colour, right from the
 * second; no up or down), breathing slowly. */
function corners({ S, u, seed }) {
  const {
    vec2, float, screenUV, smoothstep, length, mix, sin, pow,
  } = S;
  const d = length(screenUV.sub(vec2(0.5, 0.5))).mul(1.4142);
  const breathe = float(1).add(sin(u.time.mul(0.5).add(seed.mul(6.2831))).mul(CORNERS.breathe));
  const edge = pow(smoothstep(float(CORNERS.from), float(1), d.mul(breathe)), float(2));
  const rgb = mix(display(S, u.colA), display(S, u.colB), smoothstep(float(0.2), float(0.8), screenUV.x));
  return { rgb, alpha: edge.mul(CORNERS.alpha) };
}

/** The bodies by name. */
export const SHADERS = Object.freeze({
  grain, leaks, scanlines, dirt, corners,
});

export const BODIES = Object.freeze(Object.keys(SHADERS));

export function createVeilMaterial({
  T, S, u, lib, bloom: bloomTexture = null,
}, name, shaders = SHADERS) {
  const {
    vec3, vec4, float, clamp, uniform, screenUV,
  } = S;
  const amount = uniform(0);
  const res = uniform(new T.Vector2(1, 1));
  const seed = uniform(0);
  const bloom = (uv = screenUV) => (bloomTexture ? S.texture(bloomTexture, uv).level(0).rgb : vec3(0));
  const body = shaders[name]({
    T, S, u, amount, res, seed, bloom, own: name === 'leaks' ? lib.own('leak') : null,
  });
  const material = new T.NodeMaterial();
  material.fragmentNode = vec4(body.rgb, clamp(body.alpha.mul(amount), float(0), float(1)));
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  return { material, uniforms: { amount, res, seed } };
}
