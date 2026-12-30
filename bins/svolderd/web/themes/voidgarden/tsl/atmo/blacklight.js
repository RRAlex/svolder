/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The blacklight's shading, written in TSL (layers/atmo/blacklight.js builds its draws from these). The module is
// handed the two vendored namespaces and the layers' shared `lib`, so evaluating it touches no GPU.
//
//   haloMesh(ctx)                 -> { mesh, at, radius, level, inks }: one camera-facing quad of fluorescent glow with a
//                                    ring, at the point `at` (a Vector3 uniform), `radius` units wide (a uniform) and
//                                    brightness `level` (a uniform), in the two colours `inks` (uniforms); the centre
//                                    piece's glow, placed from its record
//   blacklightHook(ctx, parts)    -> `(colour, full, tex) => node`: a dark room where every thing glows in its own colour: the
//                                    picture goes down into the visit's dark, what has a hue keeps it at full strength,
//                                    what is grey takes one of the visit's inks (one near, another toward the top of the
//                                    picture, the third in the brightest points; under the `lamps` one from each side of
//                                    the picture, over the things' own hues too), what wears the near ink high up takes
//                                    the far one and the other way round, and every edge is drawn in
//                                    the colour of the thing it outlines (a 3x3 Sobel of the square root of the luminance
//                                    read from `tex`, plus a wider ring for the glow; with `tex` null, the derivatives of
//                                    the colour's); `parts` is `{ amount, beat, lamps, inks: { main, second, accent, dark } }`
//                                    (uniform nodes, the numbers 0 to 1, the colours linear)
//   blacklightAhead(ctx, parts)   -> `(colour, rise) => node`: what that picture makes of a (linear) colour seen `rise` above the horizon
//                                    (radians), linear too, for a scene that is seen before it is on show; `parts` is `{ amount, inks }`

import { uprightOf } from '../upright.js';

/** The luminance weights of a colour (the display's). */
const LUMA = [0.2126, 0.7152, 0.0722];

/** The centre piece's halo: a camera-facing quad (turned about the view axis, so it always faces the camera), a soft
 * bright core and a ring that turns slowly between the two inks. */
export function haloMesh(ctx) {
  const { T, S, u } = ctx;
  const {
    vec3, vec4, float, normalize, cross, positionGeometry, cameraPosition, uniform, uv, exp, smoothstep, mix, sin,
    length: len,
  } = S;
  const at = uniform(new T.Vector3());
  const radius = uniform(1);
  const level = uniform(0);
  const inks = [uniform(new T.Color(1, 1, 1)), uniform(new T.Color(1, 1, 1))];
  const material = new T.MeshBasicNodeMaterial();
  const toCam = normalize(cameraPosition.sub(at));
  const side = normalize(cross(vec3(0, 1, 0), toCam));
  const up = cross(toCam, side);
  material.positionNode = at.add(side.mul(positionGeometry.x.mul(radius).mul(2)))
    .add(up.mul(positionGeometry.y.mul(radius).mul(2)));
  const d = len(uv().sub(0.5)).mul(2);
  const core = exp(d.mul(d).mul(-3.4)).mul(0.7);
  const ring = exp(d.sub(0.62).mul(d.sub(0.62)).mul(-90)).mul(0.9);
  const tint = mix(inks[0], inks[1], sin(u.time.mul(0.6).add(d.mul(3))).mul(0.5).add(0.5));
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
  return {
    mesh, at, radius, level, inks,
  };
}

/** The inks as the display shows them, and what a thing glows in: `far` how much of the far ink its place has, `up` how far it is up in the
 * picture, `lamps` 0 to 1 and `lamp(light)` the ink the lamps give a surface of that brightness. */
function inksAt(S, inks, { far, up, lamps, lamp }) {
  const { vec3, float, dot, mix, smoothstep, max, min, pow, normalize } = S;
  const weights = vec3(...LUMA);
  const shown = (ink) => pow(max(ink, vec3(0)), vec3(1 / 2.2));
  // the two on the wide areas at full strength: most of what is grey in them taken out
  const strong = (c) => {
    const high = max(c.r, max(c.g, c.b));
    const grey = min(c.r, min(c.g, c.b)).mul(0.8);
    return c.sub(grey).div(max(high.sub(grey), 0.02)).mul(high);
  };
  const main = strong(shown(inks.main));
  const second = strong(shown(inks.second));
  const accent = shown(inks.accent);
  const pureOf = (c) => {
    const low = min(c.r, min(c.g, c.b)).mul(0.92);
    return c.sub(low).div(max(max(c.r, max(c.g, c.b)).sub(low), 0.02));
  };
  // one light can lie over the sky and the land alike: up in the picture what wears the near ink takes the far one, and down
  // in it the other way round (not under the lamps)
  const like = (a, b) => smoothstep(0.85, 0.95, dot(normalize(a.add(1e-3)), normalize(b.add(1e-3))));
  const nearHue = pureOf(main);
  const farHue = pureOf(second);
  const placed = (c) => float(1).sub(mix(like(pureOf(c), farHue), like(pureOf(c), nearHue), up).mul(float(1).sub(lamps)));
  /** What `c` glows in: its own hue at full strength (less so far away, and `own` of it), or the ink of its place. */
  const glowOf = (c, own) => {
    const high = max(c.r, max(c.g, c.b));
    const low = min(c.r, min(c.g, c.b));
    const pure = pureOf(c);
    const hued = smoothstep(0.1, 0.34, high.sub(low).div(max(high, 0.04)));
    const light = dot(c, weights);
    const ink = mix(mix(mix(main, second, far), lamp(light, main, second), lamps), accent, smoothstep(lamps.mul(-0.2).add(0.75), lamps.mul(-0.1).add(0.95), light).mul(0.8));
    return mix(ink, pure, hued.mul(float(0.9).sub(far.mul(0.4))).mul(own).mul(placed(c)));
  };
  return { shown, placed, glowOf };
}

/** The blacklight's picture for a colour that is seen ahead (see the header): the hook's, without its lamps and its wider ring. */
export function blacklightAhead(ctx, { amount, inks }) {
  const { S } = ctx;
  const { vec3, float, dot, mix, smoothstep, max, min, abs, pow, sqrt, dFdx, dFdy } = S;
  return (colour, rise) => {
    const none = float(0);
    // (the places of the hook, for a view that looks at the horizon)
    const { shown, placed, glowOf } = inksAt(S, inks, { far: smoothstep(-0.14, 0.24, rise), up: smoothstep(-0.07, 0.14, rise), lamps: none, lamp: (light, main) => main });
    const seen = shown(min(colour, vec3(1))).toVar();
    const luma = dot(seen, vec3(...LUMA)).toVar();
    const high = max(seen.r, max(seen.g, seen.b));
    const vivid = smoothstep(0.1, 0.32, high.sub(min(seen.r, min(seen.g, seen.b)))).mul(smoothstep(0.1, 0.4, luma));
    const stays = placed(seen).toVar();
    const ink = glowOf(seen, float(1)).toVar();
    const level = min(pow(luma, 1.1).mul(1.1), 1.1);
    const turned = vivid.mul(float(1).sub(stays)).mul(smoothstep(0.14, -0.07, rise));
    const kept = mix(shown(inks.dark).mul(0.6).add(ink.mul(mix(level, high, turned))), seen.mul(1.12), vivid.mul(stays).mul(0.92));
    const light = sqrt(luma.add(1e-4)).toVar();
    const edge = smoothstep(0.1, 0.38, abs(dFdx(light)).add(abs(dFdy(light))).mul(8));
    const lit = kept.mul(float(1).sub(edge.mul(0.85))).add(ink.mul(edge).mul(0.95)).toVar();
    const held = mix(lit, lit.div(max(max(lit.r, max(lit.g, lit.b)), 1)), 0.85);
    return mix(colour, pow(max(held, vec3(0)), vec3(2.2)), amount);
  };
}

/** The blacklight's picture (see the header). `screenSize` is the target's size in pixels. */
export function blacklightHook(ctx, { amount, beat, lamps, inks }) {
  const { S } = ctx;
  const {
    vec2, vec3, vec4, float, dot, mix, smoothstep, clamp, max, min, sqrt, abs, pow, dFdx, dFdy, screenUV, screenSize,
  } = S;
  const weights = vec3(...LUMA);
  return (colour, full, tex) => {
    const seen = colour.rgb;
    const luma = dot(seen, weights);
    // the place in the picture turned back level: the sky's side stays the sky's however the camera is turned
    const place = uprightOf(S, ctx.u?.turned).uv;
    // how far up the picture (y down): near things glow in one ink, the far and high ones in the other
    const far = float(1).sub(smoothstep(0.3, 0.62, place.y));
    // the lamps: one ink from one side of the picture, another from the other, dark where they meet, the brighter parts of a
    // surface turned more to the second
    const side = (light) => smoothstep(0.36, 0.64, place.x.sub(0.5).mul(0.75).add(place.y.sub(0.5).mul(-0.55)).add(0.32).add(light.mul(0.5)));
    const lamp = (light, main, second) => {
      const s = side(light);
      return mix(main, second, s).mul(float(1).sub(s.mul(float(1).sub(s)).mul(1.8)));
    };
    const up = float(1).sub(smoothstep(0.38, 0.56, place.y));
    const { shown, placed, glowOf } = inksAt(S, inks, { far, up, lamps, lamp });
    let edge;
    let halo = float(0);
    let ink;
    if (tex) {
      const about = [];
      const at = (dx, dy) => {
        const c = tex.sample(screenUV.add(vec2(dx, dy).div(screenSize))).level(0).rgb;
        about.push(c);
        return sqrt(dot(c, weights).add(1e-4));
      };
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
      edge = smoothstep(0.1, 0.38, sqrt(gx.mul(gx).add(gy.mul(gy))));
      // the glow: the change over a wider ring, softer
      const wide = abs(at(3, 0).sub(at(-3, 0))).add(abs(at(0, 3).sub(at(0, -3))));
      halo = smoothstep(0.06, 0.32, wide).mul(0.5);
      ink = glowOf(about.reduce((sum, c) => sum.add(c)).div(about.length), float(1).sub(lamps.mul(0.5)));
    } else {
      // a world's own hook moves the picture (`tex` null): the edges come from the colour shown, by the screen's derivatives
      const light = sqrt(luma.add(1e-4));
      edge = smoothstep(0.1, 0.38, abs(dFdx(light)).add(abs(dFdy(light))).mul(8));
      ink = glowOf(seen, float(1).sub(lamps.mul(0.5)));
    }
    const pulse = float(0.95).add(beat.mul(1.1));
    const chroma = max(seen.r, max(seen.g, seen.b)).sub(min(seen.r, min(seen.g, seen.b)));
    // the lit coloured parts stay as they are and a little stronger; the rest goes down into the dark in its own colour
    // (under the lamps only the brightest do)
    const vivid = smoothstep(0.1, 0.32, chroma).mul(smoothstep(mix(0.1, 0.4, lamps), mix(0.4, 0.8, lamps), luma));
    const stays = placed(seen);
    const keep = vivid.mul(stays);
    // (a bright near thing that changes its colour, the river's lines above all, keeps its brightness in the new one)
    const turned = vivid.mul(float(1).sub(stays)).mul(float(1).sub(up));
    // (capped under the lamps, so a bright wall keeps its ink with an edge on top)
    const level = min(pow(luma, mix(1.1, 0.9, lamps)).mul(mix(1.1, 1.75, lamps)), mix(1.1, 0.92, lamps));
    const room = shown(inks.dark).mul(mix(0.6, 0.25, lamps))
      .add(glowOf(seen, float(1).sub(lamps)).mul(mix(level, max(seen.r, max(seen.g, seen.b)), turned)));
    const kept = mix(room, seen.mul(1.12), keep.mul(0.92));
    // an edge stands in its own colour: what lies under it goes dark, so the two do not mix to grey
    const line = edge.add(halo);
    const strength = float(1).sub(lamps.mul(level).mul(0.7));
    const lit = kept.mul(float(1).sub(min(line, 1).mul(strength).mul(0.85)))
      .add(ink.mul(line).mul(pulse).mul(strength)).add(ink.mul(keep).mul(beat).mul(0.25));
    // brighter than the screen can show: scaled down to it, not cut off in each channel, so a beat does not bleach the colour
    const held = mix(lit, lit.div(max(max(lit.r, max(lit.g, lit.b)), 1)), 0.85);
    return vec4(mix(seen, held, amount.mul(float(1).sub(clamp(full, 0, 1)))), 1);
  };
}
