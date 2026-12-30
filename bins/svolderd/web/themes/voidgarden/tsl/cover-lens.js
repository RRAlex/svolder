/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover lens in TSL: the track's cover (a texture, its long side at most 512 px) seen through the moving
// lens's shape with one of four effects, and the whole frame tinted by it (the sixth effect, the reflection, is in the land's and
// the sponge's own colour: tsl/cover-blend.js).
// It is a pass of its own: a full-screen quad drawn over the finished picture, alpha-blended by the shape's mask
// (the tint's mask is the whole frame), built only while the cover lens shows (layers/cover-lens.js).
// Nothing of it is in the post composite.
//
// Screen-space maths works in screen heights with y UP (`screenUV` is y-down on both backends, so the point's y is
// `1 - screenUV.y`, the way tsl/lens.js reads it). The cover is sampled with the texture's own uv, y up.
//
//   createCoverLensMaterial(parts)   `{ material, uniforms }`: `parts` are `T`, `S`, `u` (the palette's colours),
//                                    `texture` (the cover), `image` (the cover's uniform-array image, tsl/cover-blend.js, for
//                                    the tint) and `tintOnly` (the material of the tint alone: it multiplies the picture
//                                    and draws no shape; the others draw the shape's alpha blend). `uniforms` carries `amt`, `shape`, `c`, `r`, `rot`, `ph`,
//                                    `lensSeed` (the lens's own seed: the band's form is drawn from it),
//                                    `effect` (the place of COVER_EFFECTS), `seed` (the tiles' shuffle number),
//                                    `wedges`, `wedgesPrev`, `wmix` (the kaleidoscope's pieces, the count it leaves and the mix
//                                    to the count it reaches), `turn` (its angle), `tint` (the tint's mix), `vary` (0 to 1,
//                                    the appearance's own draw), `clk` (seconds shown), `res` (the drawing buffer's size),
//                                    `glass` (the share of the kaleidoscope's pieces drawn over the folded picture),
//                                    `forms` (the lens forms' vec4s, tsl/lens-forms.js, written by `writeForms`) and `cover`
//                                    (the texture node).
//   coverOutline(S, a, at, morph)    the form lens's radius at the angle node `a`: the two ends of the outline mixed by `morph`
//                                    (`at(k)` the `k`-th vec4: the first end from 0, the second from FORM_VEC4)

import { FORM_VEC4, createFormUniforms, outlineNode } from './lens-forms.js';
import { barNode } from './lens-print.js';
import { readImageAt } from './cover-blend.js';

/** The shapes the pass draws as they are (the others, spiral, diagonal and concentric, take a circle; the frame-wide ones
 * are never given the cover): names of layers/lens.js SHAPES. */
export const OWN_SHAPES = Object.freeze(['ring', 'circle', 'triangle', 'hexagon', 'band', 'sphere', 'blob', 'star', 'ink', 'leaf', 'shards', 'smoke', 'arms']);

const TAU = 6.28318530718;

/** The form lens's radius (in the shape's size) at the angle node `a`: the outline of the form it leaves and the one it
 * reaches, mixed. */
export const coverOutline = (S, a, at, morph) => S.mix(
  outlineNode(S, a, at),
  outlineNode(S, a, (k) => at(FORM_VEC4 + k)),
  morph,
);

/** How far apart (in the image's own units) the tint's blur taps lie. */
const TINT_BLUR = 0.1;

/** How the cover sits in the shape: the picture spans this many radii across. */
const SPAN = 2.3;

/** The tiles across the cover's square. */
const TILES = 5;

/** The halftone's dots across the frame's height. */
const DOTS = 44;

export function createCoverLensMaterial({
  T, S, u, texture, image = null, tintOnly = false,
}) {
  const {
    vec2, vec3, vec4, float, mix, clamp, abs, floor, fract, smoothstep, sin, cos, mod, select, If, atan, min,
    length, screenUV, uniform, pow, sqrt, max, dot,
  } = S;
  const amt = uniform(0);
  const shape = uniform(1);
  const c = uniform(new T.Vector2(0.5, 0.5));
  const r = uniform(0.2);
  const rot = uniform(0);
  const ph = uniform(0);
  const effect = uniform(0);
  const lensSeed = uniform(0);
  const seed = uniform(0);
  const wedges = uniform(3);
  const wedgesPrev = uniform(3);
  const wmix = uniform(1);
  const turn = uniform(0);
  const tint = uniform(0.12);
  const vary = uniform(0);
  const clk = uniform(0);
  const glass = uniform(1);
  const forms = createFormUniforms(T, S, 1);
  const res = uniform(new T.Vector2(1, 1));
  const cover = tintOnly ? null : S.texture(texture);

  const shade = S.Fn(() => {
    const asp = res.x.div(res.y);
    const aa = float(1.5).div(res.y);
    const yy = float(1).sub(screenUV.y);
    // the point in the shape's frame (heights, y up), then turned by the lens's own angle
    const d = vec2(screenUV.x.sub(c.x).mul(asp), yy.sub(c.y));
    const cr = cos(rot);
    const sr = sin(rot);
    const qx = cr.mul(d.x).add(sr.mul(d.y));
    const qy = cr.mul(d.y).sub(sr.mul(d.x));
    const len = length(d);

    // the signed distance (negative inside): the numbers of layers/lens.js `shapeSdf`
    const sd = len.sub(r).toVar();
    const soft = float(0).toVar();
    If(shape.equal(0), () => {
      sd.assign(abs(len.sub(r)).sub(r.mul(0.3)));
    });
    If(shape.equal(4), () => {
      sd.assign(barNode(S, vec2(qx, qy), r, lensSeed, ph));
    });
    // the lens forms (blob, star, ink, leaf, shards, smoke, arms): the lens's own outline, its morph included
    If(shape.equal(5).or(shape.equal(10)).or(shape.greaterThan(13.5)), () => {
      const a = atan(qy, qx);
      const out = coverOutline(S, a, (k) => forms.v[k], forms.v[2 * FORM_VEC4].x);
      sd.assign(length(vec2(qx, qy)).sub(r.mul(out)));
      soft.assign(mix(forms.v[3].y, forms.v[FORM_VEC4 + 3].y, forms.v[2 * FORM_VEC4].x));
    });
    If(shape.equal(2), () => {
      const k = Math.sqrt(3);
      const px = abs(qx).sub(r).toVar();
      const py = qy.add(r.div(k)).toVar();
      If(px.add(py.mul(k)).greaterThan(0), () => {
        const nx = px.sub(py.mul(k)).div(2).toVar();
        py.assign(px.mul(-k).sub(py).div(2));
        px.assign(nx);
      });
      px.subAssign(clamp(px, r.mul(-2), 0));
      sd.assign(length(vec2(px, py)).negate().mul(select(py.lessThan(0), float(-1), float(1))));
    });
    If(shape.equal(3), () => {
      const kx = -0.866025404;
      const ky = 0.5;
      const kz = 0.577350269;
      const px = abs(qx).toVar();
      const py = abs(qy).toVar();
      const m = min(px.mul(kx).add(py.mul(ky)), 0).mul(2);
      px.subAssign(m.mul(kx));
      py.subAssign(m.mul(ky));
      px.subAssign(clamp(px, r.mul(-kz), r.mul(kz)));
      py.subAssign(r);
      sd.assign(length(vec2(px, py)).mul(select(py.lessThan(0), float(-1), float(1))));
    });

    // the cover's square spans SPAN radii across the shape's centre, the picture upright, mirrored past its edge
    const span = r.mul(SPAN);
    const cuv = vec2(d.x.div(span).add(0.5), d.y.div(span).add(0.5));
    const rgb = vec3(0, 0, 0).toVar();
    const lum = (v) => dot(v, vec3(0.299, 0.587, 0.114));
    // the palette's pair as the cover's display values
    const encode = (v) => pow(v, vec3(0.4545));
    const colA = encode(u.colA);
    const colB = encode(u.colB);

    // duotone: the cover's light mapped onto the pair
    If(effect.equal(0), () => {
      const l = lum(cover.sample(cuv).rgb);
      rgb.assign(mix(colA, colB, smoothstep(0.1, 0.9, l)).mul(float(0.35).add(l.mul(0.85))));
    });
    // halftone: a turned grid of dots in the cover's own colours, sized by its light, on a dark ground
    If(effect.equal(1), () => {
      const cs = float(1).div(DOTS);
      const g = vec2(d.x, d.y).div(cs);
      const a = ph.mul(0.02).add(0.6);
      const gx = cos(a).mul(g.x).add(sin(a).mul(g.y));
      const gy = cos(a).mul(g.y).sub(sin(a).mul(g.x));
      const cell = vec2(floor(gx), floor(gy));
      const f = vec2(fract(gx), fract(gy)).sub(0.5);
      const mid = vec2(cell.x.add(0.5), cell.y.add(0.5));
      const back = vec2(cos(a).mul(mid.x).sub(sin(a).mul(mid.y)), sin(a).mul(mid.x).add(cos(a).mul(mid.y))).mul(cs);
      const tex = cover.sample(vec2(back.x.div(span).add(0.5), back.y.div(span).add(0.5))).rgb;
      const dot2 = sqrt(clamp(lum(tex), 0, 1)).mul(0.62);
      const ink = smoothstep(dot2.add(0.08), dot2.sub(0.08), length(f));
      rgb.assign(mix(colB.mul(0.1), tex.mul(1.15), ink));
    });
    // tiles: the cover cut in a grid whose squares trade places along their rows and columns each beat
    If(effect.equal(2), () => {
      const g = cuv.mul(TILES);
      const f = fract(g);
      const cell = mod(floor(g), TILES);
      const h = (x, y) => fract(sin(x.mul(127.1).add(y.mul(311.7)).add(seed.mul(74.7))).mul(43758.5453));
      const shiftX = floor(h(cell.y, float(1.3)).mul(TILES));
      const shiftY = floor(h(cell.x, float(7.9)).mul(TILES));
      const moved = vec2(mod(cell.x.add(shiftX), TILES), mod(cell.y.add(shiftY), TILES));
      const tex = cover.sample(moved.add(f).div(TILES)).rgb;
      const gap = smoothstep(0.0, 0.05, min(min(f.x, float(1).sub(f.x)), min(f.y, float(1).sub(f.y))));
      rgb.assign(tex.mul(float(0.25).add(gap.mul(0.75))));
    });

    // kaleidoscope: the cover folded into mirrored wedges that turn with the music; a count change cross-fades
    If(effect.equal(4), () => {
      const reach = len.div(span).mul(1.5).mul(float(1).add(sin(turn.mul(2)).mul(0.08)));
      const ang = atan(d.y, d.x).add(turn);
      const fold = (n) => {
        const sec = float(TAU).div(n);
        const a2 = abs(mod(ang, sec).sub(sec.mul(0.5))).add(vary.mul(TAU));
        return cover.sample(vec2(cos(a2).mul(reach).add(0.5), sin(a2).mul(reach).add(0.5))).rgb;
      };
      rgb.assign(mix(fold(wedgesPrev), fold(wedges), wmix));
    });
    // a soft form (the smoke, the ink) has an edge wider than a pixel, as the lens's own
    const reach = max(aa, soft);
    const mask = float(1).sub(smoothstep(reach.negate(), reach, sd)).mul(amt);
    // the kaleidoscope's pieces are glass over the lens's own folded picture; the other effects are opaque
    return vec4(max(rgb, 0), clamp(mask.mul(select(effect.equal(4), glass, float(1))), 0, 1));
  });

  // the tint: the cover's light read as a slow colour field (its image blurred, drifting, warped) mapped onto the palette's
  // colours, and laid over the picture as a multiplication (out = picture * mix(1, gain, k)): blacks stay black, the
  // picture's own light stays, only its colour leans toward the field's
  const shadeTint = S.Fn(() => {
    const asp = res.x.div(res.y);
    const yy = float(1).sub(screenUV.y);
    const way = vary.mul(TAU);
    const drift = vec2(cos(way), sin(way)).mul(clk.mul(0.012));
    const warp = vec2(sin(yy.mul(2.6).add(clk.mul(0.21)).add(vary.mul(9))), cos(screenUV.x.mul(asp).mul(2.2).sub(clk.mul(0.17)))).mul(0.05);
    const at = vec2(screenUV.x.mul(asp).mul(0.5), yy.mul(0.5)).add(0.5).add(drift).add(warp);
    // the picture mirrored past its edge
    const wrap = (p) => float(1).sub(abs(mod(p, 2).sub(1)));
    const tap = (ox, oy) => {
      const lin = readImageAt(S, image, wrap(at.x.add(ox)), wrap(at.y.add(oy)));
      return dot(lin, vec3(0.299, 0.587, 0.114));
    };
    const blur = TINT_BLUR;
    const lin = tap(0, 0).add(tap(blur, 0)).add(tap(-blur, 0)).add(tap(0, blur)).add(tap(0, -blur)).mul(0.2);
    const l = pow(lin, float(0.4545));
    const flip = S.step(0.5, vary);
    const colA = pow(u.colA, vec3(0.4545));
    const colB = pow(u.colB, vec3(0.4545));
    const lo = mix(colA, colB, flip);
    const hi = mix(colB, colA, flip);
    const ramp = mix(mix(lo, hi, smoothstep(0.15, 0.75, l)), pow(u.colAccent, vec3(0.4545)), smoothstep(0.65, 1, l).mul(0.5));
    const rl = max(dot(ramp, vec3(0.299, 0.587, 0.114)), 0.05);
    const gain = clamp(ramp.div(rl).mul(float(0.8).add(l.mul(0.4))), 0.5, 2);
    const k = clamp(amt.mul(tint), 0, 1);
    return vec4(gain.mul(k), k);
  });
  const material = new T.NodeMaterial();
  material.fragmentNode = tintOnly ? shadeTint() : shade();
  if (tintOnly) {
    // src * dst + dst * (1 - alpha): the multiplication above; the canvas's alpha as it is
    material.blending = T.CustomBlending;
    material.blendEquation = T.AddEquation;
    material.blendSrc = T.DstColorFactor;
    material.blendDst = T.OneMinusSrcAlphaFactor;
    material.blendSrcAlpha = T.ZeroFactor;
    material.blendDstAlpha = T.OneFactor;
  }
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  return {
    material,
    uniforms: {
      amt, shape, c, r, rot, ph, lensSeed, effect, seed, wedges, wedgesPrev, wmix, turn, tint, vary, clk, glass, forms, res, cover,
    },
  };
}
