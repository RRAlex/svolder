/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The air in TSL, two parts (layers/shafts.js writes their numbers):
//   the haze lives IN the post composite (tsl/post.js calls `air.apply(c, uv)` once, where the scene is read, in linear
//   light before bloom and tone): what is far is veiled toward a colour of the palette's dark base (one depth tap at the
//   scene's own coordinates), and the shafts' light, drawn by a pass of their own, is added with four more. So every
//   step the chain puts after the scene read (the folds, the covers, the hits, the vignette, the edge pass, the grain
//   and the dither) comes after the air.
//   the shafts' pass (`createShaftsMaterial`) is a small full-screen material drawn into the half-size target `air.target`
//   only while shafts are shown: soft streaks fanning from a light's place on the screen, thinning with the distance
//   from it, faded out where the depth tap says something near stands (no shaft through a wall) and stopped by what stands before
//   the light (`lightOpen`, `pathOpen`).
//
// Screen-space maths: `screenUV` is y down on both backends (0 at the top); `light` and `horizon` are in that convention
// (uv, y from the top).
//
//   AIR                         the numbers the air starts from
//   LIGHT                       the veil's ease on bright pixels (`from`, `to`: linear luminance)
//   linearDepth(S, d, near, far)  the eye distance of a depth value `d` (0..1) of a perspective camera
//   createAir({ T, S, depthTex, near, far, sound })
//                               `{ uniforms, target, apply(c, uv), over(c, uv), draw }`: the composite's air, and the same for a
//                               colour a lens reads anywhere in the picture. `uniforms`: `level` (0..1, the
//                               haze), `colour` (linear, the haze's colour), `density`, `cap`, `sky`, `band`, `horizon`, `ownFog`
//                               (a land world's own fog, per unit: the haze leaves out what it gives), `shaftOn` (1 while the
//                               shafts' target is drawn this frame), and the light that flashes in a place (proto/lights-answer.js)
//                               or that the song's additions throw on it (proto/arc-ground.js); `sound(c)` what the light read from the target goes
//                               through (tsl/post.js `soundColour`: nothing endless comes in past the scene's own guard);
//                               `target` the shafts' half-size target (1 x 1 while
//                               none is shown); `draw` set by layers/shafts.js: the post chain calls it after the scene's
//                               pass, before the composite
//   createShaftsMaterial(parts) `{ material, uniforms }`: `parts` are `T`, `S`, `lib`, `depth` (the scene pass's depth texture),
//                               `near`, `far`; `uniforms` carries `level`, `colour` (linear), `aspect`, `light`, `beam`
//                               (strength), `count` (the fan's streak scale), `decay`, `reach`, `phase` (the drift)

import { createGround } from '../proto/arc-ground.js';
import { createAirFlash } from '../proto/lights-answer.js';
import { uprightOf } from './upright.js';

/** The numbers the pass starts from (layers/shafts.js writes them per world). */
export const AIR = Object.freeze({
  density: 0.006, cap: 0.4, sky: 0.12, band: 5, count: 5, decay: 1.6, reach: 90, beam: 0.18,
});

/** The shafts' drift: noise phase per second at full Motion, and the second octave's share of it. */
export const DRIFT = Object.freeze({ rate: 0.07, second: 1.7 });

/** The shafts opening by depth: nearer than `OPEN.from` of the reach they are gone, whole beyond `OPEN.to`. */
export const OPEN = Object.freeze({ from: 0.08, to: 0.4 });

/** The shafts stopped by what stands before their light (`lightOpen`, `pathOpen`): `taps` depth reads on the way from a pixel to the
 * light, `disc` the radius (screen heights) over which the light itself is looked at and `discTaps` the reads there, `behind` the
 * range (times the distance of what covers the light) from which a surface lies behind it, `pass` the range (times the air before
 * the pixel) over which a thing on the way takes the light in front, `sky` the range (of the far plane) that is sky. */
export const RAY = Object.freeze({
  taps: 8, disc: 0.06, discTaps: 32, behind: Object.freeze([1.4, 2]), pass: Object.freeze([0.15, 0.5]), sky: Object.freeze([0.95, 0.985]),
});

/** The haze eases off on bright pixels: a light (a beam, a laser, a star, a glyph) is not veiled by what lies behind it. The veil is
 * whole under `LIGHT.from` (linear luminance of the scene's colour) and gone at `LIGHT.to`. */
export const LIGHT = Object.freeze({ from: 0.1, to: 0.5 });

/** The distance in eye space of a depth value `d` (0 at the near plane, 1 at the far) of a perspective camera. */
export function linearDepth(S, d, near, far) {
  return S.float(1).mul(near).mul(far).div(S.float(far).sub(d.mul(far - near)).max(1e-4));
}

// The two functions below are the one text of the rule: the shader hands in TSL's `add, sub, mul, div, min, max, smoothstep`
// as `M` and nodes, the node harness numbers. `depthAt(x, y)` is the eye distance at a place on the screen (uv, y down), a
// large one off the screen (what lies there is open); `clear` the light's own numbers: `x` to `y` the distances from which a surface no longer covers it,
// `z` 1 for a light far ahead (the way to it leads away from the camera), 0 for one overhead (the way to it stays as far from the camera as the pixel's air).

/** How much of the light itself shows (`open`, 0 to 1, over a small disc about it) and how far away what covers it stands (`block`;
 * very far when nothing does). */
export function lightOpen(M, depthAt, light, aspect, clear) {
  let open = 0;
  let sum = 0;
  let whole = 0;
  for (let i = 0; i < RAY.discTaps; i++) {
    const a = i * 2.39996323;
    const q = (i + 0.5) / RAY.discTaps;
    const k = RAY.disc * Math.sqrt(q);
    // the disc's rim counts least, so an edge that crosses it takes the light evenly
    const w = 1 - q * q;
    const z = depthAt(M.add(light.x, M.div(Math.cos(a) * k, aspect)), M.add(light.y, Math.sin(a) * k));
    const o = M.mul(M.smoothstep(clear.x, clear.y, z), w);
    whole += w;
    open = M.add(o, open);
    sum = M.add(M.mul(M.sub(w, o), z), sum);
  }
  return { open: M.min(M.div(open, whole), 1), block: M.div(M.add(sum, 1), M.add(M.max(M.sub(whole, open), 0), 1e-4)) };
}

/** How much light stands in the air before the pixel `at` (its eye distance `zAt`), 0 to 1, by what the way on the screen from it to
 * `light` crosses. `lit` is `lightOpen`'s answer, `reach` the length of air the shafts stand in, `start` (0 to 1) shifts the reads.
 * Two parts, the larger counts. In front: as far as the light itself shows, and no further into the air than the nearest thing on
 * the way lets it (a surface `z` away at the share `f` of the way to a light ahead stands in the light of what lies past `z (1 - f)`: level ground
 * under an open sun never does, a slope beside the sun does). Behind: a pixel past what covers the light (the sky, a further
 * ridge) has the share of the way that does not cover the light itself (the sun: the sky alone, it stands behind the further ridge
 * too), so the shafts start at the ridge and pass its gaps. */
export function pathOpen(M, depthAt, at, light, zAt, lit, clear, reach, start, taps = RAY.taps) {
  const past = (z) => M.max(
    M.smoothstep(clear.x, clear.y, z),
    M.smoothstep(M.mul(lit.block, RAY.behind[0]), M.mul(lit.block, RAY.behind[1]), z),
  );
  const air = M.min(zAt, reach);
  let front = 1;
  let behind = 0;
  for (let i = 0; i < taps; i++) {
    const f = M.div(M.add(start, i), taps);
    const z = depthAt(M.add(at.x, M.mul(M.sub(light.x, at.x), f)), M.add(at.y, M.mul(M.sub(light.y, at.y), f)));
    const free = M.smoothstep(M.mul(air, RAY.pass[0]), M.mul(air, RAY.pass[1]), M.mul(z, M.sub(1, M.mul(f, clear.z))));
    front = M.min(M.max(free, M.smoothstep(clear.x, clear.y, z)), front);
    behind = M.add(M.smoothstep(clear.x, clear.y, z), behind);
  }
  return M.max(M.mul(front, lit.open), M.mul(M.div(behind, taps), past(zAt)));
}

/** The air of the composite: its uniforms, the shafts' target and the node the composite applies to the scene's colour. */
export function createAir({
  T, S, depthTex, near, far, sound = (c) => c,
}) {
  const {
    vec3, float, uniform, exp, smoothstep, mix, abs, If,
  } = S;
  const level = uniform(0);
  const colour = uniform(new T.Color(0, 0, 0));
  const density = uniform(AIR.density);
  const cap = uniform(AIR.cap);
  const sky = uniform(AIR.sky);
  // the sky's haze band: how fast it thins away from the horizon, per screen height (0: flat over the whole sky)
  const band = uniform(AIR.band);
  const horizon = uniform(0.5);
  const turned = uniform(new T.Vector3(1, 0, 1.6)); // the camera's turn: `horizon` is the level picture's
  const upright = uprightOf(S, turned);
  const ownFog = uniform(0);
  const shaftOn = uniform(0);
  // one texel of the shafts' target (uv): the composite's reads of it smooth its dither away
  const shaftPx = uniform(new T.Vector2(0, 0));
  const flashed = createAirFlash(S, T);
  const ground = createGround(S, T);
  const uniforms = {
    level, colour, density, cap, sky, band, horizon, ownFog, shaftOn, shaftPx, turned, ...flashed.uniforms, ...ground.uniforms,
  };
  /** `out` veiled by what lies between it and the eye: `d` its depth, `z` its distance, `y` its height in the level picture. */
  const veiled = (out, c, d, z, y) => {
    const isSky = smoothstep(0.9999975, 0.9999995, d);
    // far geometry thickens toward the cap (less where the world's own fog already veils it); the sky keeps a band
    // of it about the horizon (flat where `band` is 0)
    const skyBand = exp(abs(y.sub(horizon)).mul(band).negate());
    const land = float(1).sub(exp(z.mul(density).negate())).mul(exp(z.mul(ownFog).negate()));
    const lit = S.dot(c, vec3(0.2126, 0.7152, 0.0722));
    const veil = mix(land, skyBand.mul(sky), isSky).mul(cap).mul(level).mul(float(1).sub(smoothstep(LIGHT.from, LIGHT.to, lit)));
    out.assign(mix(out, vec3(colour), veil));
  };
  const target = new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false });
  let held = false; // a compile runs
  let next = null; // the size asked for meanwhile
  const air = {
    uniforms,
    target,
    draw: null,
    /** The target's size. While a compile runs it waits: a new size frees the texture whose format the pipeline is made with. */
    size(w, h) {
      next = held ? [w, h] : null;
      if (!held && (target.width !== w || target.height !== h)) target.setSize(w, h);
    },
    hold(on) {
      held = on;
      if (!on && next) air.size(...next);
    },
    /** The scene's linear colour `c` read at `uv`, veiled by its depth and lit by the shafts. */
    apply(c, uv) {
      const out = c.toVar();
      // (light on the place, so under its haze)
      ground.add(out, uv, () => linearDepth(S, depthTex.sample(uv).level(0).x, near, far));
      If(level.greaterThan(0), () => {
        const d = depthTex.sample(uv).level(0).x;
        veiled(out, c, d, linearDepth(S, d, near, far), upright.uv.y);
      });
      // what flashes in the place lights the haze behind it, whatever veil the place has
      flashed.add(out, uv, () => linearDepth(S, depthTex.sample(uv).level(0).x, near, far));
      If(shaftOn.greaterThan(0), () => {
        // four reads a texel apart: the pass's dither (four texels wide) goes, the streaks are far softer than that
        const read = (x, y) => S.texture(target.texture, uv.add(shaftPx.mul(S.vec2(x, y)))).level(0).rgb;
        out.addAssign(sound(read(-1, -1).add(read(1, -1)).add(read(-1, 1)).add(read(1, 1)).mul(0.25)));
      });
      return out;
    },
    /** The same for the scene's colour `c` a lens reads at `uv`, wherever in the picture that is: what lies in the haze is as bright in
     * the lens as beside it. A lens reads many times, so the depth and the shafts cost it one read each, and the light the song's
     * additions throw on the ground is left out. The full composite has about 45 such reads, each written out whole by a driver: one
     * branch a read, for a scene without air (with five, software renderers took twice as long to build it). */
    over(c, uv) {
      const out = c.toVar();
      If(level.add(shaftOn).add(float(flashed.uniforms.flashOn)).greaterThan(0), () => {
        const d = depthTex.sample(uv).level(0).x.toVar();
        const z = linearDepth(S, d, near, far).toVar();
        veiled(out, c, d, z, uprightOf(S, turned, uv).uv.y);
        out.addAssign(flashed.of(uv, z).add(sound(S.texture(target.texture, uv).level(0).rgb).mul(shaftOn)));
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
  const clear = uniform(new T.Vector3(far * RAY.sky[0], far * RAY.sky[1], 1));
  const turned = uniform(new T.Vector3(1, 0, 1.6)); // the rays turn with the picture
  const uniforms = {
    level, colour, aspect, light, beam, count, decay, reach, phase, clear, turned,
  };
  const drawn = S.Fn(() => {
    const z = linearDepth(S, S.texture(depth, screenUV).level(0).x, near, far).toVar();
    // the eye distance at a place on the screen, four times the far plane off it
    const depthAt = (x, y) => {
      const q = vec2(x, y);
      const off = S.step(0.5, max(S.abs(q.x.sub(0.5)), S.abs(q.y.sub(0.5))));
      return linearDepth(S, S.texture(depth, q).level(0).x, near, far).add(off.mul(far * 4));
    };
    // the light itself is looked at once a frame, in the vertex stage
    const seen = lightOpen(S, depthAt, light, aspect, clear);
    const lit = S.varying(vec2(seen.open, seen.block));
    // streaks of an angular noise about the light
    const flat = screenUV.sub(light).mul(vec2(aspect, 1));
    const p = vec2(flat.x.mul(turned.x).add(flat.y.mul(turned.y)), flat.y.mul(turned.x).sub(flat.x.mul(turned.y)));
    const r = length(p);
    const dir = p.div(max(r, 1e-3));
    const streak = lib.vn(vec3(dir.mul(count), phase))
      .mul(0.65).add(lib.vn(vec3(dir.mul(count.mul(2.3)).add(7.1), phase.mul(DRIFT.second))).mul(0.35));
    const fan = pow(smoothstep(0.38, 0.82, streak), float(1.4));
    const fall = exp(r.mul(decay).negate()).mul(smoothstep(0.0, 0.08, r));
    // gone where something near stands in front, whole in the open; and only as far as the way to the light is open. The reads
    // start at a place of the pixel's own (a fixed pattern, so nothing crawls), which turns their steps into a grain the composite smooths
    const start = S.fract(S.fract(S.dot(S.screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189));
    const open = smoothstep(reach.mul(OPEN.from), reach.mul(OPEN.to), z)
      .mul(pathOpen(S, depthAt, screenUV, light, z, { open: lit.x, block: lit.y }, clear, reach, start));
    return vec4(vec3(colour).mul(fan.mul(fall).mul(open).mul(beam).mul(level)), 1);
  });
  const material = new T.NodeMaterial();
  material.name = 'vg-air-shafts';
  material.fragmentNode = drawn();
  material.transparent = false;
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = T.NoBlending;
  return { material, uniforms };
}
