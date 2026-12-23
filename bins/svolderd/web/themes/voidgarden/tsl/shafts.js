/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The air in TSL, two parts (layers/shafts.js writes their numbers):
//   the haze lives IN the post composite (tsl/post.js calls `air.apply(c, uv)` once, where the scene is read, in linear
//   light before bloom and tone): what is far is veiled toward a colour of the palette's dark base (one depth tap at the
//   scene's own coordinates), and the shafts' light, drawn by a pass of their own, is added with one more tap. So every
//   step the chain puts after the scene read (the folds, the covers, the hits, the vignette, the edge pass, the grain
//   and the dither) comes after the air.
//   the shafts' pass (`createShaftsMaterial`) is a small full-screen material drawn into the half-size target `air.target`
//   only while shafts are shown: soft streaks fanning from a light's place on the screen, thinning with the distance
//   from it, faded out where the depth tap says something near stands (no shaft through a wall).
//
// Screen-space maths: `screenUV` is y down on both backends (0 at the top); `light` and `horizon` are in that convention
// (uv, y from the top).
//
//   AIR                         the numbers the air starts from
//   LIGHT                       the veil's ease on bright pixels (`from`, `to`: linear luminance)
//   linearDepth(S, d, near, far)  the eye distance of a depth value `d` (0..1) of a perspective camera
//   createAir({ T, S, depthTex, near, far })
//                               `{ uniforms, target, apply(c, uv), draw }`: the composite's air. `uniforms`: `level` (0..1, the
//                               haze), `colour` (linear, the haze's colour), `density`, `cap`, `sky`, `band`, `horizon`, `ownFog`
//                               (a land world's own fog, per unit: the haze leaves out what it gives), `shaftOn` (1 while the
//                               shafts' target is drawn this frame); `target` the shafts' half-size target (1 x 1 while
//                               none is shown); `draw` set by layers/shafts.js: the post chain calls it after the scene's
//                               pass, before the composite
//   createShaftsMaterial(parts) `{ material, uniforms }`: `parts` are `T`, `S`, `lib`, `depth` (the scene pass's depth texture),
//                               `near`, `far`; `uniforms` carries `level`, `colour` (linear), `aspect`, `light`, `beam`
//                               (strength), `count` (the fan's streak scale), `decay`, `reach`, `phase` (the drift)

/** The numbers the pass starts from (layers/shafts.js writes them per world). */
export const AIR = Object.freeze({
  density: 0.006, cap: 0.4, sky: 0.12, band: 5, count: 5, decay: 1.6, reach: 90, beam: 0.18,
});

/** The shafts' drift: noise phase per second at full Motion, and the second octave's share of it. */
export const DRIFT = Object.freeze({ rate: 0.07, second: 1.7 });

/** The shafts opening by depth: nearer than `OPEN.from` of the reach they are gone, whole beyond `OPEN.to`. */
export const OPEN = Object.freeze({ from: 0.08, to: 0.4 });

/** The haze eases off on bright pixels: a light (a beam, a laser, a star, a glyph) is not veiled by what lies behind it. The veil is
 * whole under `LIGHT.from` (linear luminance of the scene's colour) and gone at `LIGHT.to`. */
export const LIGHT = Object.freeze({ from: 0.1, to: 0.5 });

/** The distance in eye space of a depth value `d` (0 at the near plane, 1 at the far) of a perspective camera. */
export function linearDepth(S, d, near, far) {
  return S.float(1).mul(near).mul(far).div(S.float(far).sub(d.mul(far - near)).max(1e-4));
}

/** The air of the composite: its uniforms, the shafts' target and the node the composite applies to the scene's colour. */
export function createAir({
  T, S, depthTex, near, far,
}) {
  const {
    vec3, float, uniform, exp, smoothstep, screenUV, mix, abs, If,
  } = S;
  const level = uniform(0);
  const colour = uniform(new T.Color(0, 0, 0));
  const density = uniform(AIR.density);
  const cap = uniform(AIR.cap);
  const sky = uniform(AIR.sky);
  // the sky's haze band: how fast it thins away from the horizon, per screen height (0: flat over the whole sky)
  const band = uniform(AIR.band);
  const horizon = uniform(0.5);
  const ownFog = uniform(0);
  const shaftOn = uniform(0);
  const uniforms = {
    level, colour, density, cap, sky, band, horizon, ownFog, shaftOn,
  };
  const target = new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false });
  const air = {
    uniforms,
    target,
    draw: null,
    /** The scene's linear colour `c` read at `uv`, veiled by its depth and lit by the shafts. */
    apply(c, uv) {
      const out = c.toVar();
      If(level.greaterThan(0), () => {
        const d = depthTex.sample(uv).level(0).x;
        const z = linearDepth(S, d, near, far);
        const isSky = smoothstep(0.9999975, 0.9999995, d);
        // far geometry thickens toward the cap (less where the world's own fog already veils it); the sky keeps a band
        // of it about the horizon (flat where `band` is 0)
        const skyBand = exp(abs(screenUV.y.sub(horizon)).mul(band).negate());
        const ground = float(1).sub(exp(z.mul(density).negate())).mul(exp(z.mul(ownFog).negate()));
        const lit = S.dot(c, vec3(0.2126, 0.7152, 0.0722));
        const veil = mix(ground, skyBand.mul(sky), isSky).mul(cap).mul(level).mul(float(1).sub(smoothstep(LIGHT.from, LIGHT.to, lit)));
        out.assign(mix(out, vec3(colour), veil));
      });
      If(shaftOn.greaterThan(0), () => {
        out.addAssign(S.texture(target.texture, uv).level(0).rgb);
      });
      return out;
    },
  };
  return air;
}

/** The shafts' pass: a material that writes the shafts' light (linear, premultiplied by `level`) into the target it is drawn to. */
export function createShaftsMaterial({
  T, S, lib, depth, near, far,
}) {
  const {
    vec2, vec3, vec4, float, uniform, exp, smoothstep, screenUV, mix, length, max, pow,
  } = S;
  const level = uniform(0);
  const colour = uniform(new T.Color(1, 1, 1));
  const aspect = uniform(1.6);
  const light = uniform(new T.Vector2(0.5, -0.1));
  const beam = uniform(AIR.beam);
  const count = uniform(AIR.count);
  const decay = uniform(AIR.decay);
  const reach = uniform(AIR.reach);
  const phase = uniform(0);
  const uniforms = {
    level, colour, aspect, light, beam, count, decay, reach, phase,
  };
  const z = linearDepth(S, S.texture(depth, screenUV).level(0).x, near, far);
  // streaks of an angular noise about the light
  const p = screenUV.sub(light).mul(vec2(aspect, 1));
  const r = length(p);
  const dir = p.div(max(r, 1e-3));
  const streak = lib.vn(vec3(dir.mul(count), phase))
    .mul(0.65).add(lib.vn(vec3(dir.mul(count.mul(2.3)).add(7.1), phase.mul(DRIFT.second))).mul(0.35));
  const fan = pow(smoothstep(0.38, 0.82, streak), float(1.4));
  const fall = exp(r.mul(decay).negate()).mul(smoothstep(0.0, 0.08, r));
  // gone where something near stands in front, whole in the open
  const open = smoothstep(reach.mul(OPEN.from), reach.mul(OPEN.to), z);
  const material = new T.NodeMaterial();
  material.name = 'vg-air-shafts';
  material.fragmentNode = vec4(vec3(colour).mul(fan.mul(fall).mul(open).mul(beam).mul(level)), 1);
  material.transparent = false;
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = T.NoBlending;
  return { material, uniforms };
}
