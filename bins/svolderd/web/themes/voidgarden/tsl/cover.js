/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The covers of the dissolve and glyph-rise journeys: the effect itself, over the switch of the world.
//
// The glyph rise's is a cover: three layers of glyph rain at three sizes, rising, their density growing with the cover's
// strength, drawn in the palette's two colours along a gradient that runs across the screen at an angle of the visit, over a
// dark gradient of the same two colours that is opaque at the peak (so the world changes unseen).
//
// The dissolve's carries the two scenes and nothing else: the finished picture breaks into four layers of lines at four
// scales and four angles. Each line shows one colour across its width, the picture read at the line's centre (so it streams
// along the line); what is between the lines is the picture as it stands. Before the switch both read the old scene, live.
// At the switch the old picture is held, and lines and what is between them go from the held picture to the new scene's,
// live; then the lines thin out. It is a pass of its own over the finished picture, made while the journey runs.
//
//   COVER                       the layers' numbers, and the dissolve's times in the journey (`rise`, `take`, `thin`: k
//                               from and to)
//   coverVariant(seed, n, out)  the visit's variant (the journey `n` of the layer built for `seed`): `{ angle, grad, phase, flip }`
//   dissolveState(k, out)       the dissolve at `k` of its journey: `{ s, take }`, the lines' strength (0 to 1) and the new
//                               scene's share of what they read (1 before the switch: the live picture is the old scene's)
//   dissolvePixel(v, x, y, s, take, t, live, held, out)
//                               the dissolve at the screen point (`x` across in screen heights from the centre, `y` down
//                               from the centre) for the lines' strength `s`, the share `take` and the time `t`; `live` and
//                               `held` are the two pictures, functions `(x, y) -> [r, g, b]`: written into `out` and
//                               returned. The pure twin of the pass (the checks sample it)
//   createDissolve(T, S)        the pass: `{ state, warmSteps(renderer, target), before(renderer), draw(renderer, target),
//                               dispose() }`; `state` is written by the caller (`{ on, s, take, t, angle, phase }`)
//   coverPixel(kind, v, pal, x, y, s, t, out)
//                               the glyph rise's cover at the screen point (`y` up from the centre) for the strength `s`
//                               and the time `t`, palette `pal` (two sRGB triples): written into `out` as `[r, g, b, alpha]`
//                               and returned. The pure twin of its shader (the checks sample it)
//   coverMaterial(T, S, kind, U, cols)
//                               the material of the glyph rise's full-screen quad: `U` `{ strength, t, aspect, angle, grad,
//                               phase, flip }` uniforms, `cols` `{ a, b }` the palette's colour nodes
//
// y convention: the glyph quad's `uv()` has y up (0 at the bottom), its glyphs rise (a pattern moving toward larger y) and
// the strings of a column read downward. The dissolve's pass reads `screenUV` (y down), as its twin does.

import { hashStr } from '../rng.js';

export const COVER = Object.freeze({
  dissolve: Object.freeze({
    scales: Object.freeze([5, 9, 16, 30]), widths: Object.freeze([0.3, 0.4, 0.5, 0.6]),
    rise: Object.freeze([0.18, 0.46]), take: Object.freeze([0.5, 0.7]), thin: Object.freeze([0.66, 0.92]),
  }),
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

export function dissolveState(k, out = {}) {
  const { rise, take, thin } = COVER.dissolve;
  out.s = sst(rise[0], rise[1], k) * (1 - sst(thin[0], thin[1], k));
  out.take = k < take[0] ? 1 : sst(take[0], take[1], k);
  return out;
}

/** Layer `l`'s drift across its own lines, in line periods a second. */
const driftOf = (l) => (0.35 + 0.2 * l) * (l % 2 ? -1 : 1);

export function dissolvePixel(v, x, y, s, take, t, live, held, out) {
  const { scales, widths } = COVER.dissolve;
  const picture = (px, py) => {
    const n = live(px, py);
    const o = take < 1 ? held(px, py) : n;
    return [mix(o[0], n[0], take), mix(o[1], n[1], take), mix(o[2], n[2], take)];
  };
  let c = picture(x, y);
  const ramp = Math.min(1, s * 3);
  for (let l = 0; l < 4; l++) {
    const ang = v.angle + l * 0.55;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const q = (x * cos + y * sin) * scales[l] + t * driftOf(l) + v.phase * (l + 1);
    const d = fract(q) - 0.5;
    const w = widths[l] * s ** 0.6;
    const line = (1 - sst(w - 0.08, w, Math.abs(d) * 2)) * ramp;
    if (line <= 0) continue;
    const centre = picture(x - (cos * d) / scales[l], y - (sin * d) / scales[l]);
    c = [mix(c[0], centre[0], line), mix(c[1], centre[1], line), mix(c[2], centre[2], line)];
  }
  out[0] = c[0];
  out[1] = c[1];
  out[2] = c[2];
  return out;
}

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
  out[0] = r;
  out[1] = gr;
  out[2] = b;
  out[3] = alpha;
  return out;
}

/** The dissolve's pass: what the chain draws over its finished picture (`target`) while the journey runs. Each draw keeps a
 * copy of that picture as the chain made it and lays the lines over it in `target`; the held picture is the copy of the last
 * draw before the switch, kept once. Its targets and materials live as long as the object does. */
export function createDissolve(T, S) {
  const {
    vec2, vec4, fract: fr, abs, float, mix: mx, min, pow, sin, cos, smoothstep, clamp: cl, screenUV, texture,
  } = S;
  const state = {
    on: false, s: 0, take: 1, t: 0, angle: 0, phase: 0,
  };
  const U = {
    s: S.uniform(0), take: S.uniform(1), t: S.uniform(0), angle: S.uniform(0), phase: S.uniform(0), aspect: S.uniform(1.6),
  };
  const target = () => new T.RenderTarget(1, 1, { depthBuffer: false });
  const live = target();
  const old = target();
  const quadOf = (name, fragment) => {
    const material = new T.NodeMaterial();
    material.name = `vg-dissolve-${name}`;
    material.fragmentNode = fragment;
    return new T.QuadMesh(material);
  };
  let copy = null;
  let keep = null;
  let lines = null;
  // whether `live` holds the picture of the last draw, and whether `old` holds the one of the last draw before the switch
  let fresh = false;
  let held = false;

  const build = (picture) => {
    if (lines) return;
    copy = quadOf('copy', texture(picture.texture, screenUV).level(0));
    keep = quadOf('keep', texture(live.texture, screenUV).level(0));
    const nowTex = texture(live.texture);
    const oldTex = texture(old.texture);
    const asp = vec2(U.aspect, 1);
    const read = (p) => {
      const uv = cl(p.div(asp).add(0.5), 0, 1);
      return mx(oldTex.sample(uv).level(0).rgb, nowTex.sample(uv).level(0).rgb, U.take);
    };
    const { scales, widths } = COVER.dissolve;
    lines = quadOf('lines', S.Fn(() => {
      const p = screenUV.sub(0.5).mul(asp);
      const c = read(p).toVar();
      const ramp = min(float(1), U.s.mul(3));
      for (let l = 0; l < 4; l++) {
        const ang = U.angle.add(l * 0.55);
        const dir = vec2(cos(ang), sin(ang));
        const q = p.x.mul(dir.x).add(p.y.mul(dir.y)).mul(scales[l]).add(U.t.mul(driftOf(l))).add(U.phase.mul(l + 1));
        const d = fr(q).sub(0.5);
        const w = pow(U.s, float(0.6)).mul(widths[l]);
        const line = float(1).sub(smoothstep(w.sub(0.08), w, abs(d).mul(2))).mul(ramp);
        c.assign(mx(c, read(p.sub(dir.mul(d.div(scales[l])))), line));
      }
      return vec4(c, 1);
    })());
  };
  const draw = (renderer, quad, to) => {
    renderer.setRenderTarget(to);
    quad.render(renderer);
  };

  return {
    state,
    /** Set by the chain once `warmSteps` have compiled. */
    ready: false,
    /** The draws of the pass's three materials, as `draw` and `before` make them (`picture`: the chain's target), one a
     * function: each run under a compile's renderer compiles one (the renderer compiles one at a time). */
    warmSteps(renderer, picture) {
      build(picture);
      return [[copy, live], [keep, old], [lines, picture]].map(([quad, to]) => () => draw(renderer, quad, to));
    },
    /** Before the chain draws over the last picture: at the switch, hold it. */
    before(renderer) {
      if (!state.on || state.take >= 1) {
        held = false;
        return;
      }
      if (held || !fresh) return;
      if (old.width !== live.width || old.height !== live.height) old.setSize(live.width, live.height);
      draw(renderer, keep, old);
      renderer.setRenderTarget(null);
      held = true;
    },
    /** After the chain drew its picture into `picture`: the lines over it. */
    draw(renderer, picture) {
      fresh = state.on && state.s > 0;
      if (!fresh) return;
      build(picture);
      if (live.width !== picture.width || live.height !== picture.height) live.setSize(picture.width, picture.height);
      draw(renderer, copy, live);
      U.s.value = state.s;
      // with no picture held (a still, a gap over the switch) the lines read the live one alone
      U.take.value = held ? state.take : 1;
      U.t.value = state.t;
      U.angle.value = state.angle;
      U.phase.value = state.phase;
      U.aspect.value = picture.width / Math.max(1, picture.height);
      draw(renderer, lines, picture);
      renderer.setRenderTarget(null);
    },
    dispose() {
      for (const quad of [copy, keep, lines]) quad?.material.dispose();
      live.dispose();
      old.dispose();
    },
  };
}

/** The material of the glyph rise's full-screen quad (clip space, no camera): drawn last, over everything, never depth tested. */
export function coverMaterial(T, S, kind, U, cols) {
  const {
    float, vec2, vec4, floor, fract: fr, max, min, mix: mx, step, pow, sin, cos, smoothstep, clamp: cl, uv,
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
  material.colorNode = vec4(rgb, 1);
  material.opacityNode = alpha;
  return material;
}
