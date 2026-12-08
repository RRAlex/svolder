/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover lens in TSL: the track's cover (a texture, its long side at most 512 px) seen through the moving
// lens's shape with one of three effects. It is a pass of its own: a full-screen quad drawn over the finished
// picture, alpha-blended by the shape's mask, built only while the cover lens shows (layers/cover-lens.js).
// Nothing of it is in the post composite.
//
// Screen-space maths works in screen heights with y UP (`screenUV` is y-down on both backends, so the point's y is
// `1 - screenUV.y`, the way tsl/lens.js reads it). The cover is sampled with the texture's own uv, y up.
//
//   createCoverLensMaterial(parts)   `{ material, uniforms }`: `parts` are `T`, `S`, `u` (the palette's colours),
//                                    `texture` (the cover). `uniforms` carries `amt`, `shape`, `c`, `r`, `rot`, `ph`,
//                                    `effect` (the place of COVER_EFFECTS), `seed` (the tiles' shuffle number),
//                                    `res` (the drawing buffer's size) and `cover` (the texture node).

/** The shapes the pass draws as they are (the others, which cover the frame or run along its edge, take a circle):
 * names of layers/lens.js SHAPES. */
export const OWN_SHAPES = Object.freeze(['ring', 'circle', 'triangle', 'hexagon', 'band', 'blob', 'sphere', 'star']);

/** How the cover sits in the shape: the picture spans this many radii across. */
const SPAN = 2.3;

/** The tiles across the cover's square. */
const TILES = 5;

/** The halftone's dots across the frame's height. */
const DOTS = 44;

export function createCoverLensMaterial({
  T, S, u, texture,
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
  const seed = uniform(0);
  const res = uniform(new T.Vector2(1, 1));
  const cover = S.texture(texture);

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
    If(shape.equal(0), () => {
      sd.assign(abs(len.sub(r)).sub(r.mul(0.3)));
    });
    If(shape.equal(4), () => {
      sd.assign(abs(qy).sub(r.mul(0.45)));
    });
    If(shape.equal(5), () => {
      const a = atan(qy, qx);
      sd.assign(length(vec2(qx, qy)).sub(r.mul(float(1).add(sin(a.mul(5).add(ph)).mul(0.18)).add(sin(a.mul(3).sub(ph.mul(1.7))).mul(0.1)))));
    });
    If(shape.equal(10), () => {
      const a = atan(qy, qx);
      sd.assign(length(vec2(qx, qy)).sub(r.mul(float(0.5).add(abs(cos(a.mul(2.5))).mul(0.6)))));
    });
    If(shape.equal(2), () => {
      const k = Math.sqrt(3);
      const px = abs(qx).sub(r).toVar();
      const py = qy.add(r.div(k)).toVar();
      If(px.add(py.mul(k)).greaterThan(0), () => {
        const nx = px.sub(py.mul(k)).div(2);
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

    const mask = float(1).sub(smoothstep(aa.negate(), aa, sd)).mul(amt);
    return vec4(max(rgb, 0), clamp(mask, 0, 1));
  });
  const material = new T.NodeMaterial();
  material.fragmentNode = shade();
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  return {
    material,
    uniforms: {
      amt, shape, c, r, rot, ph, effect, seed, res, cover,
    },
  };
}
