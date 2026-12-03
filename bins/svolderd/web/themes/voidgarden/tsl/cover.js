/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover of the dissolve and glyph-rise journeys: not one flat colour over the screen but the effect itself grown
// to hide the switch. The dissolve's is four layers of lines at four scales and four angles (the world turning to
// lines), each thickening with the cover's strength until the finest fill most of the screen; the glyph rise's is three
// layers of glyph rain at three sizes, rising, their density growing the same way. Both are drawn in the palette's two
// colours along a gradient that runs across the screen at an angle of the visit, over a dark gradient of the same two
// colours that is opaque at the peak (so the world changes unseen), the layers each a little brighter than the last (depth).
//
//   COVER                       the layers' numbers
//   coverVariant(seed, n, out)  the visit's variant (the journey `n` of the layer built for `seed`): `{ angle, grad, phase, flip }`
//   coverPixel(kind, v, pal, x, y, s, t, out)
//                               the cover at the screen point (`x` across in screen heights from the centre, `y` up from
//                               the centre) for the strength `s` (0 to 1) and the time `t`, palette `pal` (two sRGB
//                               triples): written into `out` as `[r, g, b, alpha]` and returned. The pure twin of the
//                               shader below (the checks sample it; the browser checks read the shader's own pixels)
//   coverMaterial(T, S, kind, U, cols)
//                               the material of the full-screen quad for `kind`: `U` `{ strength, t, aspect, angle, grad,
//                               phase, flip }` uniforms, `cols` `{ a, b }` the palette's colour nodes
//
// y convention: the quad's `uv()` has y up (0 at the bottom); the glyphs rise (a pattern moving toward larger y) and the
// strings of a column read downward. Nothing here reads `screenUV`.

import { hashStr } from '../rng.js';

export const COVER = Object.freeze({
  dissolve: Object.freeze({ scales: [5, 9, 16, 30], widths: [0.3, 0.4, 0.5, 0.6] }),
  'glyph-rise': Object.freeze({ cells: [0.085, 0.052, 0.03], density: [0.6, 0.72, 0.86] }),
});

export const COVER_KINDS = Object.freeze(Object.keys(COVER));

const TAU = Math.PI * 2;

export function coverVariant(seed, n, out = {}) {
  const h = (k) => (hashStr(`cover\u0000${seed}\u0000${n}\u0000${k}`) % 100000) / 100000;
  out.angle = h(1) * Math.PI;
  out.grad = h(2) * TAU;
  out.phase = h(3);
  out.flip = h(4) < 0.5 ? 1 : 0;
  return out;
}

const fract = (x) => x - Math.floor(x);
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const sst = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hash = (a, b) => fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
const mix = (a, b, w) => a + (b - a) * w;

export function coverPixel(kind, v, pal, x, y, s, t, out) {
  const A = pal[0];
  const B = pal[1];
  const g = clamp(0.5 + (x * Math.cos(v.grad) + y * Math.sin(v.grad)) * 0.9);
  const colourAt = (c, bright) => {
    const w = clamp(c);
    return [mix(A[0], B[0], w) * bright, mix(A[1], B[1], w) * bright, mix(A[2], B[2], w) * bright];
  };
  const base = colourAt(v.flip ? 1 - g : g, 0.2);
  let r = base[0];
  let gr = base[1];
  let b = base[2];
  let alpha = sst(0.3, 0.75, s);
  const ramp = Math.min(1, s * 3);
  if (kind === 'dissolve') {
    const { scales, widths } = COVER.dissolve;
    for (let l = 0; l < 4; l++) {
      const ang = v.angle + l * 0.55;
      const along = (x * Math.cos(ang) + y * Math.sin(ang)) * scales[l];
      const q = along + t * (0.35 + 0.2 * l) * (l % 2 ? -1 : 1) + v.phase * (l + 1);
      const f = Math.abs(fract(q) - 0.5) * 2;
      const w = widths[l] * s ** 0.6;
      const line = (1 - sst(w - 0.08, w, f)) * ramp;
      const c = colourAt((v.flip ? 1 - g : g) + (l - 1.5) * 0.2, 0.5 + (0.5 * l) / 3);
      r = mix(r, c[0], line);
      gr = mix(gr, c[1], line);
      b = mix(b, c[2], line);
      alpha = Math.max(alpha, line);
    }
  } else {
    const { cells, density } = COVER['glyph-rise'];
    for (let l = 0; l < 3; l++) {
      const qx = x / cells[l];
      const col = Math.floor(qx);
      const sp = 0.5 + hash(col, 11 + l) * 1.3;
      const ry = y / cells[l] - t * sp * (1 + l * 0.4);
      const row = Math.floor(ry);
      const fx = fract(qx);
      const fy = fract(ry);
      const h = hash(col * 7.3 + l, row);
      const present = h < density[l] * s ** 0.8 ? 1 : 0;
      const gx = Math.floor(fx * 3);
      const gy = Math.floor((1 - fy) * 5);
      const bit = fract(h * (13.7 + gx * 4.1 + gy * 9.3) * 91.3) > 0.45 ? 1 : 0;
      const inside = fx > 0.12 && fx < 0.88 && fy > 0.1 && fy < 0.9 ? 1 : 0;
      const trail = fract(ry * 0.06 + hash(col, 5)) ** 3;
      const a = present * bit * inside * ramp;
      const c = colourAt((v.flip ? 1 - g : g) + (hash(col, 3) - 0.5) * 0.5, 0.45 + 0.55 * trail + 0.2 * l);
      r = mix(r, c[0], a);
      gr = mix(gr, c[1], a);
      b = mix(b, c[2], a);
      alpha = Math.max(alpha, a);
    }
  }
  out[0] = r;
  out[1] = gr;
  out[2] = b;
  out[3] = alpha;
  return out;
}

/** The material of the cover's full-screen quad (clip space, no camera): drawn last, over everything, never depth tested. */
export function coverMaterial(T, S, kind, U, cols) {
  const {
    float, vec2, vec4, floor, fract: fr, abs, max, min, mix: mx, step, pow, sin, cos, smoothstep, clamp: cl, uv,
    positionGeometry,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.vertexNode = vec4(positionGeometry.x.mul(2), positionGeometry.y.mul(2), 0, 1);
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  const p = uv().sub(0.5).mul(vec2(U.aspect, 1));
  const h2 = (a, b) => fr(sin(a.mul(127.1).add(b.mul(311.7))).mul(43758.5453));
  const g = cl(float(0.5).add(p.x.mul(cos(U.grad)).add(p.y.mul(sin(U.grad))).mul(0.9)), 0, 1);
  const gg = mx(g, float(1).sub(g), U.flip);
  const colourAt = (c, bright) => {
    const w = cl(c, 0, 1);
    return mx(cols.a, cols.b, w).mul(bright);
  };
  let rgb = colourAt(gg, float(0.2));
  let alpha = smoothstep(0.3, 0.75, U.strength);
  const ramp = min(float(1), U.strength.mul(3));
  if (kind === 'dissolve') {
    const { scales, widths } = COVER.dissolve;
    for (let l = 0; l < 4; l++) {
      const ang = U.angle.add(l * 0.55);
      const along = p.x.mul(cos(ang)).add(p.y.mul(sin(ang))).mul(scales[l]);
      const q = along.add(U.t.mul((0.35 + 0.2 * l) * (l % 2 ? -1 : 1))).add(U.phase.mul(l + 1));
      const f = abs(fr(q).sub(0.5)).mul(2);
      const w = pow(U.strength, float(0.6)).mul(widths[l]);
      const line = float(1).sub(smoothstep(w.sub(0.08), w, f)).mul(ramp);
      const c = colourAt(gg.add((l - 1.5) * 0.2), float(0.5 + (0.5 * l) / 3));
      rgb = mx(rgb, c, line);
      alpha = max(alpha, line);
    }
  } else {
    const { cells, density } = COVER['glyph-rise'];
    for (let l = 0; l < 3; l++) {
      const qx = p.x.div(cells[l]);
      const col = floor(qx);
      const sp = h2(col, float(11 + l)).mul(1.3).add(0.5);
      const ry = p.y.div(cells[l]).sub(U.t.mul(sp).mul(1 + l * 0.4));
      const row = floor(ry);
      const fx = fr(qx);
      const fy = fr(ry);
      const h = h2(col.mul(7.3).add(l), row);
      const present = step(h, pow(U.strength, float(0.8)).mul(density[l]));
      const gx = floor(fx.mul(3));
      const gy = floor(float(1).sub(fy).mul(5));
      const bit = step(0.45, fr(h.mul(gx.mul(4.1).add(gy.mul(9.3)).add(13.7)).mul(91.3)));
      const inside = step(0.12, fx).mul(step(fx, 0.88)).mul(step(0.1, fy)).mul(step(fy, 0.9));
      const trail = pow(fr(ry.mul(0.06).add(h2(col, float(5)))), float(3));
      const a = present.mul(bit).mul(inside).mul(ramp);
      const c = colourAt(gg.add(h2(col, float(3)).sub(0.5).mul(0.5)), trail.mul(0.55).add(0.45 + 0.2 * l));
      rgb = mx(rgb, c, a);
      alpha = max(alpha, a);
    }
  }
  material.colorNode = vec4(rgb, 1);
  material.opacityNode = alpha;
  return material;
}
