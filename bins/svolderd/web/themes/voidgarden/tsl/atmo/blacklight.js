/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The blacklight's shading, written in TSL (layers/atmo/blacklight.js builds its draws from these). The module is
// handed the two vendored namespaces and the layers' shared `lib`, so evaluating it touches no GPU.
//
//   FLUOR                         the fluorescent colours (hot magenta, acid green, cyan), linear
//   haloMesh(ctx)                 -> { mesh, at, radius, level }: one camera-facing quad of fluorescent glow with a
//                                    ring, at the point `at` (a Vector3 uniform), `radius` units wide (a uniform) and
//                                    brightness `level` (a uniform); the centre piece's glow, placed from its record
//   blacklightHook(ctx, parts)    -> `(colour, full, tex) => node`: the picture in violet that keeps its brightness,
//                                    its edges drawn in fluorescent light (a 3x3 Sobel of the square root of its
//                                    luminance read from `tex`, plus a wider ring for the glow; with `tex` null, the
//                                    derivatives of the colour's), its bright saturated
//                                    parts (the river, the centre piece) kept and glowing; `parts` is `{ amount, beat }`
//                                    (uniform nodes, 0 to 1)

/** The fluorescent colours (linear). */
export const FLUOR = Object.freeze([
  Object.freeze([1.0, 0.2, 0.85]), Object.freeze([0.55, 1.0, 0.12]), Object.freeze([0.1, 0.85, 1.0]),
]);

/** The luminance weights of a colour (the display's). */
const LUMA = [0.2126, 0.7152, 0.0722];

/** The centre piece's halo: a camera-facing quad (turned about the view axis, so it always faces the camera), a soft
 * bright core and a ring that turns slowly between magenta and cyan. */
export function haloMesh(ctx) {
  const { T, S, u } = ctx;
  const {
    vec3, vec4, float, normalize, cross, positionGeometry, cameraPosition, uniform, uv, exp, smoothstep, mix, sin,
    length: len,
  } = S;
  const at = uniform(new T.Vector3());
  const radius = uniform(1);
  const level = uniform(0);
  const material = new T.MeshBasicNodeMaterial();
  const toCam = normalize(cameraPosition.sub(at));
  const side = normalize(cross(vec3(0, 1, 0), toCam));
  const up = cross(toCam, side);
  material.positionNode = at.add(side.mul(positionGeometry.x.mul(radius).mul(2)))
    .add(up.mul(positionGeometry.y.mul(radius).mul(2)));
  const d = len(uv().sub(0.5)).mul(2);
  const core = exp(d.mul(d).mul(-3.4)).mul(0.7);
  const ring = exp(d.sub(0.62).mul(d.sub(0.62)).mul(-90)).mul(0.9);
  const tint = mix(vec3(...FLUOR[0]), vec3(...FLUOR[2]), sin(u.time.mul(0.6).add(d.mul(3))).mul(0.5).add(0.5));
  const fade = float(1).sub(smoothstep(0.85, 1, d));
  material.colorNode = vec4(tint.mul(core.add(ring)).mul(fade).mul(level).mul(u.fade), 1);
  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = true;
  material.blending = T.AdditiveBlending;
  material.side = T.DoubleSide;
  const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.name = 'atmo:blacklight:halo';
  material.name = mesh.name;
  return { mesh, at, radius, level };
}

/** The blacklight's picture: the picture's own brightness in violet, its edges drawn in fluorescent light (a 3x3 Sobel of
 * the square root of its luminance, `tex` read a pixel about, with a wider ring for the glow), and its bright saturated
 * parts (the river, the centre piece) kept and lifted. `screenSize` is the target's size in pixels. */
export function blacklightHook(ctx, { amount, beat }) {
  const { S } = ctx;
  const {
    vec2, vec3, vec4, float, dot, mix, smoothstep, clamp, max, min, sqrt, abs, dFdx, dFdy, screenUV, screenSize,
  } = S;
  const weights = vec3(...LUMA);
  return (colour, full, tex) => {
    const seen = colour.rgb;
    const luma = dot(seen, weights);
    // violet that keeps the picture's luminance (its lights are already violet: the body's)
    const base = vec3(2.0, 0.36, 4.4).mul(luma).add(vec3(0.012, 0.002, 0.03));
    let edge;
    let halo = float(0);
    if (tex) {
      const at = (dx, dy) => sqrt(dot(tex.sample(screenUV.add(vec2(dx, dy).div(screenSize))).level(0).rgb, weights).add(1e-4));
      const tl = at(-1, -1);
      const tc = at(0, -1);
      const tr = at(1, -1);
      const ml = at(-1, 0);
      const mr = at(1, 0);
      const bl = at(-1, 1);
      const bc = at(0, 1);
      const br = at(1, 1);
      const gx = tr.add(mr.mul(2)).add(br).sub(tl.add(ml.mul(2)).add(bl));
      const gy = bl.add(bc.mul(2)).add(br).sub(tl.add(tc.mul(2)).add(tr));
      edge = smoothstep(0.1, 0.4, sqrt(gx.mul(gx).add(gy.mul(gy))));
      // the glow: the change over a wider ring, softer
      const wide = abs(at(3, 0).sub(at(-3, 0))).add(abs(at(0, 3).sub(at(0, -3))));
      halo = smoothstep(0.06, 0.3, wide).mul(0.45);
    } else {
      // a world's own hook moves the picture (`tex` null): the edges come from the colour shown, by the screen's derivatives
      const shown = sqrt(luma.add(1e-4));
      edge = smoothstep(0.1, 0.4, abs(dFdx(shown)).add(abs(dFdy(shown))).mul(8));
    }
    const green = smoothstep(0.02, 0.2, seen.g.sub(max(seen.r, seen.b)));
    const ink = mix(vec3(...FLUOR[0]), vec3(...FLUOR[1]), green);
    const pulse = float(0.8).add(beat.mul(1.0));
    const chroma = max(seen.r, max(seen.g, seen.b)).sub(min(seen.r, min(seen.g, seen.b)));
    const keep = smoothstep(0.06, 0.2, chroma).mul(smoothstep(0.12, 0.4, luma));
    const kept = mix(base, seen.mul(vec3(1.3, 1.0, 1.4)), keep.mul(0.9));
    const lit = kept.add(ink.mul(edge.add(halo)).mul(pulse)).add(ink.mul(keep).mul(beat).mul(0.35));
    return vec4(mix(seen, lit, amount.mul(float(1).sub(clamp(full, 0, 1)))), 1);
  };
}
