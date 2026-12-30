/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the drawn kinds share: a light made of lamps and beams that stand in the air, the air itself, a surface with relief, and
// the music as things with weight. Everything a kind draws is lit by the same lamps and seen through the same air, and the
// air's glow stops at what stands in front of it, because each fragment adds up only the light between it and the camera.
//
//   createKit(ctx, kind) -> the kit
//   uniforms (`U`)   `axis` (the axis' x offset, its height, the flight line's two phases), `cam`, `camR`, `camU` (the camera and its
//                    right and up), `bass`, `mid`, `high`, `loud`, `swing` (a bass spring), `t` (the scene's seconds), `turn`
//                    (beats gone by, each one a step that overshoots and settles), `dens` (the air's thickness), `tilt`, `seed`
//   lamps            `lamp(i, x, y, z, reach, colour, gain, size)`: lamp `i` at a world place; at `reach` units its light is half.
//                    Lamp 0 is the hero's. `beam(i, x, z, width, gain)`: a leaning shaft of light through the room at the axis' height
//   `U.form`, `U.far`, `U.forms`   how far the visit has gone over to its second form, 0 to 1, how big the change of the music is that takes it,
//                         and the numbers of the two (./forms.js)
//   song (`U.play`)   the song's parts, its beat and its last hits (./score.js), as numbers for `update` and as uniforms
//   heard(i, delay)  the level of band `i` (0 to 15, a spring that overshoots) `delay` seconds ago: what stands further off answers later
//   front(z, speed, width)   the light of the last kicks running ahead along the flight
//   rnd(id, k)       the number `k` of cell `id`, the same on the CPU (`rndJs`); `caustic(p, time)` the net of light under water
//   rel(uv)          the relief texture: `vec4(height, slope x, slope y, cells)`; tiles at 1, filtered far away
//   n3(p)            smooth noise in space, one texture read; `n3js` its twin
//   rough3(p, n, scale, k)   the normal `n` leaned by the relief seen from three sides, and its height: `{ n, h, c }`
//   light(m), air(col, p), seal(col, alpha)   the lit colour, the same through the air, the material's last step
//   leaf(p, n)       the light a thin sheet has on the side that is seen, its other side's light shining through: for a small thing's corners;
//   seen(p, far, near)     the way from the eye to `p`: `{ V, dist, near }`, `near` 1 from `near` units off, 0 from `far`
//   starsAt(p)       a sky of cells with one star in most of them, at `p` (a cell is a unit): `{ d, own, on, id }`, the way to it, its own number, whether it
//                    is there, the cell
//   glowIn(p, name)  what is in the air before the corner `p` by its lamps and shafts, as `name` for the pixels
//   glowAt(p)        the glow of the lamps and the beams in the air before `p`, for the same: `air` then has only to thin its colour (`thin`)
//   lampGlow(p)      the lamps' glow in the air before `p`: a small thing takes it at its corners and hands it to `air`
//   sky(rd), amb(n, p), env(r, p, rough)      the kind's own: the far air, the light from all round, what a mirror sees
//   body(name, geometry, { place, colour, ... })     a mesh whose vertices stand where `place` says
//   tube(columns, stretches), rowZ, cards(...), dome()    grids along the flight, soft sprites, the far air behind everything

export const LAMPS = 7;
export const BEAMS = 3;
const KICKS = 4;
/** Where a lamp's light ends, in its reaches. */
const FAR = 5;
const HEAR = Object.freeze({ bands: 16, rows: 64, rate: 40 });
const REL = 256;
const TAU = Math.PI * 2;
const NONE = Object.freeze([]);

import { shownIn } from './forms.js';
import { all } from './kit.js';
import { createScore } from './score.js';
import { clamp, ease, mod as modOf, near as nearTo } from '../num.js';
import { sstOf } from '../tsl/lib.js';
import { ALL, geometryOf, gridOf } from '../shapes.js';
import { luma } from '../palette.js';

const mix32 = (x, y) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

let shared = null;
/** The two tables, made once a page: the relief (height, its slope, cells) and the noise in space; in steps small enough for a frame
 * (./places.js takes them as the page rests). */
export function* kindSteps(T) {
  if (shared) return;
  const n = REL;
  const rel = new Uint16Array(n * n * 4);
  const vol = new Uint16Array(n * n * 4);
  const half = T.DataUtils.toHalfFloat;
  const raw = new Float32Array(n * n);
  const q5 = (f) => f * f * f * (f * (f * 6 - 15) + 10);
  const d5 = (f) => 30 * f * f * (f * (f - 2) + 1);
  const pts = Array.from({ length: 14 * 14 }, (_, i) => [mix32(i, 901), mix32(i, 377)]);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let h = 0; let gx = 0; let gy = 0; let total = 0;
      for (let o = 0, f = 5, a = 0.5; o < 5; o++, f *= 2, a *= 0.52) {
        const u = (x / n) * f; const v = (y / n) * f;
        const i = Math.floor(u); const j = Math.floor(v);
        const fx = u - i; const fy = v - j;
        const at = (p, q) => mix32((p % f) + o * 131, (q % f) + o * 57);
        const A = at(i, j); const B = at(i + 1, j); const C = at(i, j + 1); const D = at(i + 1, j + 1);
        const k = A - B - C + D; const sx = q5(fx); const sy = q5(fy);
        h += a * (A + (B - A) * sx + (C - A) * sy + k * sx * sy);
        gx += a * f * d5(fx) * (B - A + k * sy);
        gy += a * f * d5(fy) * (C - A + k * sx);
        total += a;
      }
      let near = 9;
      const cu = (x / n) * 14; const cv = (y / n) * 14;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const px = Math.floor(cu) + i; const py = Math.floor(cv) + j;
          const p = pts[((py + 14) % 14) * 14 + ((px + 14) % 14)];
          near = Math.min(near, (px + p[0] - cu) ** 2 + (py + p[1] - cv) ** 2);
        }
      }
      const at = (y * n + x) * 4;
      rel[at] = half(h / total);
      rel[at + 1] = half(gx / total / 16);
      rel[at + 2] = half(gy / total / 16);
      rel[at + 3] = half(Math.min(1, Math.sqrt(near)));
      raw[y * n + x] = mix32(x + 7, y + 3);
    }
    if (y % 8 === 7) yield;
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const at = (y * n + x) * 4;
      vol[at] = half(raw[y * n + x]);
      vol[at + 1] = half(raw[((y + 17) % n) * n + ((x + 37) % n)]);
    }
  }
  const make = (data, mips) => {
    const t = new T.DataTexture(data, n, n, T.RGBAFormat, T.HalfFloatType);
    t.wrapS = T.RepeatWrapping;
    t.wrapT = T.RepeatWrapping;
    t.magFilter = T.LinearFilter;
    t.minFilter = mips ? T.LinearMipmapLinearFilter : T.LinearFilter;
    t.generateMipmaps = mips;
    t.anisotropy = mips ? 2 : 1;
    t.needsUpdate = true;
    return t;
  };
  shared ??= { rel: make(rel, true), vol: make(vol, false), raw };
}

const tables = (T) => {
  all(kindSteps(T));
  return shared;
};

/** The relief alone (its height, its slope across and up, its cells), for a surface outside the drawn places. */
export const reliefOf = (T) => tables(T).rel;

/** `n3` on the CPU. */
export function n3js(T, x, y, z) {
  const { raw } = tables(T);
  const X = Math.floor(x); const Y = Math.floor(y); const Z = Math.floor(z);
  const fx = ease(x - X); const fy = ease(y - Y); const fz = ease(z - Z);
  const at = (i, j) => raw[modOf(j, REL) * REL + modOf(i, REL)];
  const layer = (k) => {
    const i = X + 37 * k; const j = Y + 17 * k;
    const a = at(i, j) + (at(i + 1, j) - at(i, j)) * fx;
    const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
    return a + (b - a) * fy;
  };
  const a = layer(Z);
  return a + (layer(Z + 1) - a) * fz;
}

/** The hue `h` moved off `from` to at least `least` turns away, on the side of `toward`. */
const apart = (h, from, least, toward) => {
  const near = (a, b) => ((((a - b) % 1) + 1.5) % 1) - 0.5;
  const d = near(h, from);
  if (Math.abs(d) >= least) return h;
  const side = Math.sign(Math.abs(near(toward, from)) < 0.06 ? -1 : near(toward, from)) || 1;
  return modOf(from + side * least, 1);
};

/** The solid shapes, for any scene: `merge(parts)`, `turned(profile, seg)`, `block(x, y, z, r, seg)`. */
export const shapesOf = (T) => {
  const bound = (g) => { g.boundingSphere = new T.Sphere(new T.Vector3(), 1e6); return g; };
  /** The parts `[geometry, tag]` as one geometry with a `part` attribute; each keeps its own normals, and its faces turn outward by them. */
  const merge = (parts) => {
    let n = 0; let m = 0;
    for (const [g] of parts) { n += g.attributes.position.count; m += g.index ? g.index.count : g.attributes.position.count; }
    const position = new Float32Array(n * 3); const normal = new Float32Array(n * 3); const part = new Float32Array(n); const index = new Uint32Array(m);
    let a = 0; let k = 0;
    for (const [g, tag] of parts) {
      const c = g.attributes.position.count;
      position.set(g.attributes.position.array, a * 3);
      normal.set(g.attributes.normal.array, a * 3);
      if (tag.length) part.set(tag, a); else part.fill(tag, a, a + c);
      const ix = g.index ? g.index.array : Uint32Array.from({ length: c }, (_, i) => i);
      const P = g.attributes.position.array; const N = g.attributes.normal.array;
      for (let i = 0; i + 2 < ix.length; i += 3) {
        const [p, q, r] = [ix[i] * 3, ix[i + 1] * 3, ix[i + 2] * 3];
        const ax = P[q] - P[p]; const ay = P[q + 1] - P[p + 1]; const az = P[q + 2] - P[p + 2];
        const bx = P[r] - P[p]; const by = P[r + 1] - P[p + 1]; const bz = P[r + 2] - P[p + 2];
        const out = (ay * bz - az * by) * (N[p] + N[q] + N[r]) + (az * bx - ax * bz) * (N[p + 1] + N[q + 1] + N[r + 1]) + (ax * by - ay * bx) * (N[p + 2] + N[q + 2] + N[r + 2]);
        index[k++] = ix[i] + a;
        index[k++] = ix[out < 0 ? i + 2 : i + 1] + a;
        index[k++] = ix[out < 0 ? i + 1 : i + 2] + a;
      }
      a += c;
    }
    return geometryOf(T, { position, normal, part }, index, ALL);
  };
  /** A turned form: `profile` rows of `[radius, y]`, corners rounded by their own points. */
  const turned = (profile, seg) => bound(new T.LatheGeometry(profile.map(([x, y]) => new T.Vector2(x, y)), seg));
  /** A box whose edges are cut by `r`. */
  const block = (x, y, z, r, seg = 1) => {
    const m = 2 * seg + 1;
    const g = new T.BoxGeometry(x, y, z, m, m, m);
    const P = g.attributes.position; const N = g.attributes.normal;
    const size = [x, y, z];
    for (let i = 0; i < P.count; i++) {
      const at = [P.getX(i), P.getY(i), P.getZ(i)].map((v, k) => Math.round((v / size[k] + 0.5) * m));
      const q = at.map((v, k) => (v <= seg ? -size[k] / 2 + (r * v) / seg : size[k] / 2 - (r * (m - v)) / seg));
      const core = q.map((v, k) => clamp(v, -(size[k] / 2 - r), size[k] / 2 - r));
      const d = q.map((v, k) => v - core[k]);
      const l = Math.hypot(...d) || 1;
      P.setXYZ(i, core[0] + (d[0] / l) * r, core[1] + (d[1] / l) * r, core[2] + (d[2] / l) * r);
      N.setXYZ(i, d[0] / l, d[1] / l, d[2] / l);
    }
    return bound(g);
  };
  return { bound, merge, turned, block };
};

/** `more`: lamps beyond the kind's own, for what stands in it (./lights.js). */
export function createKit(ctx, kind, more = 0) {
  const { T, S, lib } = ctx;
  const raw = ctx.u;
  // The track's colours as a kind uses them: the light (its lead, a little paler), the shade (its second, a hue apart from the
  // light and darker), the spark (its accent, always well apart) and the dark. Each has a brightness of its own, so a red cover and a
  // blue one light a scene alike, and no scene is one hue all over.
  const tones = { colA: S.uniform(new T.Color()), colB: S.uniform(new T.Color()), colAccent: S.uniform(new T.Color()), colBase: S.uniform(new T.Color()) };
  const u = Object.assign(Object.create(raw), tones);
  const hslA = {}; const hslB = {}; const hslC = {};
  const level = (c, to) => {
    const l = 0.5 * luma(c) + 0.5 * Math.max(c.r, c.g, c.b);
    return c.multiplyScalar(to / Math.max(l, 0.02));
  };
  const setTones = () => {
    raw.colA.value.getHSL(hslA, T.SRGBColorSpace);
    raw.colB.value.getHSL(hslB, T.SRGBColorSpace);
    raw.colAccent.value.getHSL(hslC, T.SRGBColorSpace);
    const shade = apart(hslB.h, hslA.h, 0.13, 0.63);
    const spark = apart(hslC.h, hslA.h, 0.24, hslA.h + 0.45);
    level(tones.colA.value.setHSL(hslA.h, Math.min(hslA.s, 0.74), 0.72, T.SRGBColorSpace), 0.7);
    // a deep blue or violet reads as paint long before another hue does
    const blue = 1 - 0.38 * Math.max(0, 1 - Math.abs(shade - 0.68) / 0.12);
    level(tones.colB.value.setHSL(shade, Math.min(hslB.s, 0.72) * blue, 0.52, T.SRGBColorSpace), 0.5);
    level(tones.colAccent.value.setHSL(spark, Math.min(hslC.s, 0.85), 0.64, T.SRGBColorSpace), 0.66);
    tones.colBase.value.setHSL(shade, Math.min(hslB.s, 0.55), 0.13, T.SRGBColorSpace);
  };
  setTones();
  const {
    float, int, vec2, vec3, vec4, uniform, uniformArray, max, min, abs, mix, dot, normalize, length, pow, exp, sqrt, inverseSqrt, sin, cos, floor, fract, mod, cross,
    reflect, texture, textureLoad, ivec2, Loop, Fn, cameraPosition,
  } = S;
  const tex = tables(T);
  const v4 = (n) => Array.from({ length: n }, () => new T.Vector4());
  const lampAt = v4(LAMPS + more);
  const lampOf = v4(LAMPS + more);
  const beamAt = v4(BEAMS);
  const kicks = v4(KICKS);
  const lampP = uniformArray(lampAt, 'vec4');
  const lampC = uniformArray(lampOf, 'vec4');
  const beamP = uniformArray(beamAt, 'vec4');
  const kickP = uniformArray(kicks, 'vec4');
  /** How many lamps a pixel asks: all, or with a kind's `lit` those up to the last that burns (it sets every lamp in every frame then). */
  const lit = uniform(0, 'int');
  const EACH = kind.lit || more ? { start: 0, end: lit, type: 'int', condition: '<' } : LAMPS;
  /** The lamps that light the air: the kind's own (what stands in it has its glow round itself). */
  const own = uniform(LAMPS, 'int');
  const INAIR = more ? { start: 0, end: own, type: 'int', condition: '<' } : EACH;
  const U = {
    axis: uniform(new T.Vector4()), cam: uniform(new T.Vector3()), camR: uniform(new T.Vector3(1, 0, 0)), camU: uniform(new T.Vector3(0, 1, 0)),
    bass: uniform(0), mid: uniform(0), high: uniform(0), loud: uniform(0), swing: uniform(0), turn: uniform(0), head: uniform(0), snare: uniform(0),
    own: uniform(1), dens: uniform(kind.dens ?? 0.01), tilt: uniform(new T.Vector2()), beamC: uniform(new T.Color()), seed: uniform(0), form: uniform(0), far: uniform(0), forms: uniform(new T.Vector2()), t: u.time,
  };
  // (the page's own; made here for a scene shown by itself)
  const song = ctx.score ?? createScore();
  const alone = song !== ctx.score;
  U.play = song.uniforms(S, T);
  const heardData = new Float32Array(HEAR.bands * HEAR.rows);
  const heardTex = new T.DataTexture(heardData, HEAR.bands, HEAR.rows, T.RedFormat, T.FloatType);
  heardTex.minFilter = T.NearestFilter;
  heardTex.magFilter = T.NearestFilter;
  heardTex.needsUpdate = true;

  const sst = sstOf(S);
  /** A shader function, written once however often it is called. Its body may read its arguments only: three keeps the text of
   * such a function between materials, with the first one's names of the uniforms and textures in it. */
  const fn = (name, type, inputs, body) => Fn(body).setLayout({ name, type, inputs: Object.entries(inputs).map(([key, of]) => ({ name: key, type: of })) });

  // the flight line and the room
  const K1 = TAU / kind.path.len1;
  const K2 = TAU / kind.path.len2;
  const lineX = (z) => sin(z.mul(K1).add(U.axis.z)).mul(kind.path.wave1).add(sin(z.mul(K2).add(U.axis.w)).mul(kind.path.wave2));
  const slope = (z) => cos(z.mul(K1).add(U.axis.z)).mul(kind.path.wave1 * K1).add(cos(z.mul(K2).add(U.axis.w)).mul(kind.path.wave2 * K2));
  /** The room's place (x across, y from the axis, z the world's) in the world, and back. */
  const toWorld = (p) => vec3(p.x.add(lineX(p.z)).add(U.axis.x), p.y.add(U.axis.y), p.z);
  const toRoom = (p) => vec3(p.x.sub(lineX(p.z)).sub(U.axis.x), p.y.sub(U.axis.y), p.z);
  /** A normal of the room in the world: the room is sheared along the flight line. */
  const bend = (n, z) => normalize(vec3(n.x, n.y, n.z.sub(n.x.mul(slope(z)))));

  /** The number `k` (0 to 255) of cell `id`, 0 to 1: read from a table, so the CPU has the same (`rndJs`). */
  const rnd = (id, k) => textureLoad(tex.vol, ivec2(int(mod(id, REL).add(0.5)), int(k))).x;
  const rel = (uv) => texture(tex.rel, uv);
  const relV = (uv) => texture(tex.rel, uv).level(0);
  const n3 = Fn(([p]) => {
    const i = floor(p).toVar();
    const f0 = fract(p).toVar();
    const f = f0.mul(f0).mul(float(3).sub(f0.mul(2))).toVar();
    const uv = i.xy.add(vec2(37, 17).mul(i.z)).add(f.xy).add(0.5).div(REL);
    const rg = texture(tex.vol, uv).level(0).xy.toVar();
    return mix(rg.x, rg.y, f.z);
  });
  /** Noise in space of `oct` octaves. */
  const fbm3 = (p, oct) => {
    let sum = float(0);
    let a = 0.5;
    let total = 0;
    let q = p;
    for (let i = 0; i < oct; i++) {
      sum = sum.add(n3(q).mul(a));
      total += a;
      a *= 0.5;
      q = q.mul(2.03).add(vec3(17.3, 9.1, 4.7));
    }
    return sum.div(total);
  };
  const rough3 = (p, n, scale, k) => {
    const w0 = pow(abs(n), vec3(4)).toVar();
    const w = w0.div(w0.x.add(w0.y).add(w0.z)).toVar();
    const a = rel(p.zy.mul(scale)).toVar();
    const b = rel(p.xz.mul(scale)).toVar();
    const c = rel(p.xy.mul(scale)).toVar();
    const g = vec3(0, a.z, a.y).mul(w.x).add(vec3(b.y, 0, b.z).mul(w.y)).add(vec3(c.y, c.z, 0).mul(w.z)).toVar();
    return {
      n: normalize(n.sub(g.sub(n.mul(dot(g, n))).mul(k))),
      h: a.x.mul(w.x).add(b.x.mul(w.y)).add(c.x.mul(w.z)),
      c: a.w.mul(w.x).add(b.w.mul(w.y)).add(c.w.mul(w.z)),
    };
  };
  /** `n` leaned by the slope `g` (vec2) along the tangents. */
  const lean = (n, t1, t2, g, k) => normalize(n.sub(t1.mul(g.x).add(t2.mul(g.y)).mul(k)));

  /** The net of light under moving water at `p` (vec2; about 5 units a mesh), 0 to about 1. */
  const caustic = fn('kindCaustic', 'float', { p0: 'vec2', time: 'float' }, ([p0, time]) => {
    // (`mod` written out: a helper called in here would come before or after the material's own by which body is built first, and a
    // pipeline made ahead would not be found again)
    const p = p0.sub(floor(p0.div(TAU)).mul(TAU)).sub(250).toVar();
    const i = p.toVar();
    const c = float(1).toVar();
    for (let n = 0; n < 4; n++) {
      const t = time.mul(1 - 3.5 / (n + 1));
      i.assign(p.add(vec2(cos(t.sub(i.x)).add(sin(t.add(i.y))), sin(t.sub(i.y)).add(cos(t.add(i.x))))));
      const a = p.x.mul(0.005).div(max(abs(sin(i.x.add(t))), 1e-3));
      const b = p.y.mul(0.005).div(max(abs(cos(i.y.add(t))), 1e-3));
      c.addAssign(float(1).div(sqrt(a.mul(a).add(b.mul(b)).add(1e-6))));
    }
    const v = abs(float(1.17).sub(pow(c.div(4), 1.4)));
    return min(pow(v, 8), 2);
  });

  const heard = Fn(([band, delay]) => {
    const row = U.head.sub(S.clamp(delay, 0, 1.45).mul(HEAR.rate)).toVar();
    const r0 = floor(row).toVar();
    const at = (r) => textureLoad(heardTex, ivec2(int(band.add(0.5)), int(mod(r, HEAR.rows).add(0.5)))).x;
    return mix(at(r0), at(r0.add(1)), row.sub(r0));
  });
  const front = (z, speed, width, life = 1.6) => {
    let sum = float(0);
    for (let i = 0; i < KICKS; i++) {
      const k = kickP.element(i);
      const d = k.x.sub(k.y.mul(speed)).sub(z).div(width);
      sum = sum.add(exp(d.mul(d).negate()).mul(k.z).mul(exp(k.y.mul(-life))));
    }
    return sum;
  };

  // the lamps' light on a surface
  // (the half vector h = (l - V) / |l - V| is needed for its angles alone: n.h = (n.l - n.V) / |l - V| and h.l = |l - V| / 2)
  const brdf = (l, n, V, nv, alb, a, f0) => {
    const nl0 = dot(n, l).toVar();
    const nl = max(nl0, 0).toVar();
    const long2 = max(float(2).sub(dot(l, V).mul(2)), 1e-5).toVar();
    const top = max(nl0.sub(dot(n, V)), 0).toVar();
    const nh2 = min(top.mul(top).div(long2), 1);
    const a2 = a.mul(a).toVar();
    const e = nh2.mul(a2.sub(1)).add(1);
    const D = a2.div(e.mul(e).mul(3.1416));
    const vis = float(0.5).div(nl.mul(nv.mul(float(1).sub(a)).add(a)).add(nv.mul(nl.mul(float(1).sub(a)).add(a))).add(1e-3));
    const g1 = float(1).sub(sqrt(long2).mul(0.5)).toVar();
    const g2 = g1.mul(g1).toVar();
    const F = f0.add(vec3(1).sub(f0).mul(g2.mul(g2).mul(g1)));
    return alb.mul(nl).add(F.mul(min(D.mul(vis), 40)).mul(nl));
  };
  /** The lit colour of a point: `p` its world place, `n` its normal, `V` the unit view ray toward it, `alb` its colour, `rough`, `f0`
   * (the mirror straight on, rgb), `ao`, `thru` the light that comes through it (rgb), `emit` its own (rgb), `gloss` the
   * share of its mirror. */
  const light = ({
    p, n, V, alb, rough = float(0.7), f0 = vec3(0.04), ao = float(1), thru = null, emit = null, gloss = float(1),
  }) => {
    const nv = max(dot(n, V.negate()), 0.04).toVar();
    const a0 = max(rough.mul(rough), 0.006).toVar();
    const sum = vec3(0).toVar();
    Loop(EACH, ({ i }) => {
      const P = lampP.element(i).toVar();
      const C = lampC.element(i).toVar();
      const L = P.xyz.sub(p).toVar();
      const d2 = dot(L, L).toVar();
      const r2 = P.w.mul(P.w).toVar();
      // its light ends at `FAR` times its reach
      const end = max(float(1).sub(d2.div(r2.mul(FAR * FAR))), 0).toVar();
      // (nor does it reach a face turned away from it, or shine while it is out)
      const reaches = end.greaterThan(0).and(C.x.add(C.y).add(C.z).greaterThan(0));
      S.If(thru ? reaches : reaches.and(dot(n, L).greaterThan(0)), () => {
        const d = sqrt(d2.add(1e-3)).toVar();
        const l = L.div(d).toVar();
        const e = C.xyz.mul(r2.div(d2.add(r2))).mul(end.mul(end)).toVar();
        // a lamp has a size: its gleam is as wide as it is
        const a = min(a0.add(C.w.div(d).mul(0.4)), 1).toVar();
        sum.addAssign(brdf(l, n, V, nv, alb, a, f0).mul(e));
        if (thru) sum.addAssign(thru.mul(e).mul(max(dot(n, l).negate().mul(0.75).add(0.25), 0)));
      });
    });
    const bd = normalize(vec3(U.tilt.x.negate(), 1, U.tilt.y.negate())).toVar();
    const lean2 = p.y.sub(U.axis.y);
    if (kind.beams && kind.beamLight !== 0) {
      Loop(BEAMS, ({ i }) => {
        const B = beamP.element(i).toVar();
        const q = p.xz.sub(B.xy).add(U.tilt.mul(lean2)).toVar();
        const w = dot(q, q).div(B.z.mul(B.z)).toVar();
        S.If(w.lessThan(5), () => {
          const e = U.beamC.mul(exp(w.negate()).mul(B.w)).toVar();
          sum.addAssign(brdf(bd, n, V, nv, alb, a0, f0).mul(e).mul(2.2));
          if (thru) sum.addAssign(thru.mul(e).mul(max(dot(n, bd).negate(), 0)));
        });
      });
    }
    const r = reflect(V, n).toVar();
    const fr = f0.add(vec3(1).sub(f0).mul(pow(float(1).sub(nv), 5)).mul(float(1).sub(rough.mul(0.8))));
    let col = sum.mul(ao.mul(0.45).add(0.55)).add(alb.mul(kit.amb(n, p)).mul(ao)).add(kit.env(r, p, rough).mul(fr).mul(gloss).mul(ao));
    if (emit) col = col.add(emit);
    return col;
  };

  const erf = (x) => x.div(sqrt(x.mul(x).add(0.75)));
  /** The glow of every lamp in the air over the first `L` units of the ray `rd`. */
  const lampsIn = (rd, L) => {
    const sum = vec3(0).toVar();
    Loop(INAIR, ({ i }) => {
      const P = lampP.element(i).toVar();
      const C = lampC.element(i).toVar();
      S.If(C.x.add(C.y).add(C.z).greaterThan(0), () => {
        const w = P.xyz.sub(cameraPosition).toVar();
        const b = dot(w, rd).toVar();
        // (the two turns `x / sqrt(x * x + 2.47 h * h)` from the lamp's nearest point to either end of the way, over its distance `h`)
        const h2 = max(dot(w, w).sub(b.mul(b)), 0).add(C.w.mul(C.w)).add(0.12).toVar();
        const wide = h2.mul(2.47).toVar();
        const on = L.sub(b).toVar();
        const seen = on.mul(inverseSqrt(on.mul(on).add(wide))).add(b.mul(inverseSqrt(b.mul(b).add(wide)))).mul(inverseSqrt(h2)).mul(1.5708);
        sum.addAssign(C.xyz.mul(P.w.mul(P.w)).mul(seen).mul(exp(max(b, 0).mul(U.dens).negate())));
      });
    });
    return sum.mul(kind.scatter ?? 0.012);
  };
  /** The same on the way to the world place `p`, for a small thing's corners (`air`'s `lamps`): it changes slowly. */
  const lampGlow = (p) => Fn(() => {
    const W = p.sub(cameraPosition).toVar();
    const L = length(W).toVar();
    return lampsIn(W.div(L).toVar(), L);
  })();
  const leaf = (p0, n0) => Fn(() => {
    const p = p0.toVar();
    const n = n0.mul(S.select(dot(n0, cameraPosition.sub(p)).lessThan(0), float(-1), float(1))).toVar();
    const sum = vec3(0).toVar();
    Loop(EACH, ({ i }) => {
      const P = lampP.element(i).toVar();
      const L = P.xyz.sub(p).toVar();
      const d2 = dot(L, L).toVar();
      const r2 = P.w.mul(P.w).toVar();
      const end = max(float(1).sub(d2.div(r2.mul(FAR * FAR))), 0).toVar();
      const to = dot(n, L.div(sqrt(d2.add(1e-3)))).toVar();
      sum.addAssign(lampC.element(i).xyz.mul(r2.div(d2.add(r2))).mul(end.mul(end)).mul(max(to, 0).add(max(to.negate(), 0).mul(0.6)).add(0.08)));
    });
    const bd = normalize(vec3(U.tilt.x.negate(), 1, U.tilt.y.negate()));
    const up = dot(n, bd).toVar();
    Loop(BEAMS, ({ i }) => {
      const B = beamP.element(i).toVar();
      const q = p.xz.sub(B.xy).add(U.tilt.mul(p.y.sub(U.axis.y)));
      sum.addAssign(U.beamC.mul(exp(dot(q, q).div(B.z.mul(B.z)).negate()).mul(B.w)).mul(max(up, 0).mul(2).add(max(up.negate(), 0).mul(1.3)).add(0.25)));
    });
    return sum.add(kit.amb(n, p));
  })();
  /** Every beam along the first `L` units of the ray `rd`: `each` gets its number `i`, its record `B`, how far on the ray `b` its middle is nearest, how far
   * `off` it that is (over its width, squared) and `light(...by)`, what it gives the air on the way, times each of `by`. */
  const throughBeams = (rd, L, each) => {
    const o = cameraPosition.xz.add(U.tilt.mul(cameraPosition.y.sub(U.axis.y))).toVar();
    const d = rd.xz.add(U.tilt.mul(rd.y)).toVar();
    const dd = max(dot(d, d), 1e-4).toVar();
    Loop(BEAMS, ({ i }) => {
      const B = beamP.element(i).toVar();
      const q = o.sub(B.xy).toVar();
      const b = dot(q, d).negate().div(dd).toVar();
      const h = q.add(d.mul(b)).toVar();
      const off = dot(h, h).div(B.z.mul(B.z)).toVar();
      const light = (...by) => {
        const w = B.z.div(sqrt(dd)).toVar();
        const seen = exp(off.negate()).mul(erf(L.sub(b).div(w)).add(erf(b.div(w)))).mul(min(w, 30));
        // a beam the camera stands in is a haze about it, not a wall before it
        const about = sst(-3, 16, b).mul(0.75).add(0.25);
        return by.reduce((sum, x) => sum.mul(x), U.beamC.mul(B.w).mul(seen).mul(about)).mul(exp(max(b, 0).mul(U.dens).negate())).mul(kind.beamGlow ?? 0.05);
      };
      each({ i, B, b, off, light });
    });
  };
  const glowAt = (p0) => Fn(() => {
    const W = p0.sub(cameraPosition).toVar();
    const L = length(W).toVar();
    const rd = W.div(L).toVar();
    const sum = lampsIn(rd, L).toVar();
    throughBeams(rd, L, ({ light }) => sum.addAssign(light(0.9)));
    return sum;
  })();
  /** `col` at `p` thinned by the air, with the glow `glowAt` gave. */
  const thin = (col, p, glow) => {
    const W = p.sub(cameraPosition).toVar();
    const L = length(W).toVar();
    const T0 = exp(L.mul(U.dens).negate()).toVar();
    return col.mul(T0).add(kit.sky(W.div(L)).mul(float(1).sub(T0))).add(glow);
  };
  /** `col` at the world place `p` seen through the air: thinned by it, with the glow of every lamp (`lamps` when it is known) and
   * beam on the way; `over` how much a strong glow puts out of `col` and holds back of itself, so it keeps its own colour. */
  const air = (col, p, glow = 1, lamps = null, over = null) => {
    const W = p.sub(cameraPosition).toVar();
    const L = length(W).toVar();
    const rd = W.div(L).toVar();
    const T0 = exp(L.mul(U.dens).negate()).toVar();
    const sum = (lamps ?? lampsIn(rd, L)).toVar();
    if (kind.beams) {
      throughBeams(rd, L, ({ i, B, b, off, light }) => S.If(off.lessThan(5).and(B.w.greaterThan(0)), () => {
        const mid = cameraPosition.add(rd.mul(S.clamp(b, 0, L))).toVar();
        const dust = n3(mid.mul(vec3(0.5, 0.16, 0.5)).add(vec3(0, U.t.mul(0.1), U.t.mul(0.13)))).mul(0.9).add(0.45);
        // a beam cut by a pattern (`kit.mask`): its rays, as they are where the view crosses its middle
        const cut = kit.mask ? kit.mask(mid.xz.sub(B.xy).add(U.tilt.mul(mid.y.sub(U.axis.y))), i) : 1;
        sum.addAssign(light(dust, cut));
      }));
    }
    if (kit.shafts) sum.addAssign(kit.shafts(rd, L));
    if (over) {
      const strong = dot(sum, vec3(0.3, 0.6, 0.1)).mul(over).toVar();
      // (only the glow itself: where it is weak it would be a grey on another colour)
      const near = mix(float(1), strong.div(strong.add(0.3)), min(over, 1)).toVar();
      return col.mul(T0).add(kit.sky(rd).mul(float(1).sub(T0))).div(strong.mul(near).mul(1.5).add(1)).add(sum.mul(glow).mul(near).div(strong.mul(0.25).add(1)));
    }
    return col.mul(T0).add(kit.sky(rd).mul(float(1).sub(T0))).add(sum.mul(glow));
  };
  const seal = (col, alpha = null) => vec4(lib.frost(max(col, 0), u.frost).mul(u.fade), alpha ?? 1);

  // meshes
  const { bound, merge, turned, block } = shapesOf(T);
  /** A grid of the parameters `us` by `vs` (the position's x and y). */
  const grid = (us, vs) => gridOf(T, us, vs);
  const span = (n, a, b) => Float32Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  /** Row offsets behind and ahead of the camera in stretches `[from, to, step]`; with `rowZ` they lie on the same places of the world. */
  const rows = (stretches) => {
    const out = [];
    for (const [a, b, step] of stretches) for (let i = Math.round(a / step); i * step < b; i++) out.push(i * step);
    out.push(stretches[stretches.length - 1][1]);
    return Float32Array.from(out);
  };
  const rowZ = (v, step) => floor(U.cam.z.div(step)).mul(step).sub(v);
  /** The world z of cell `i` (0 the furthest behind) of a row of things `step` apart, and its number: `{ z, id }`. */
  const cell = (i, step, behind = 1) => {
    const id = floor(U.cam.z.div(step)).add(behind).sub(i);
    return { id, z: id.mul(step) };
  };
  const body = (name, geometry, {
    place, colour, side = T.DoubleSide, transparent = false, additive = false, count = null, order = 0, depth = null, clip = null,
  }) => {
    const m = new T.MeshBasicNodeMaterial();
    m.name = `kind-${name}`;
    m.side = side;
    m.transparent = transparent || additive;
    m.depthWrite = !(transparent || additive);
    if (additive) m.blending = T.AdditiveBlending;
    m.forceSinglePass = true;
    if (clip) m.vertexNode = clip;
    else m.positionNode = place;
    m.colorNode = Fn(colour)();
    if (depth) m.depthNode = depth;
    const mesh = new T.Mesh(geometry, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.name = m.name;
    if (count !== null) mesh.count = count;
    return mesh;
  };
  /** `count` soft sprites that face the camera: `centre(i)` a world place, `size(i)` the half width (or `vec2`), `colour(i, q, dist, at)` a
   * vec3 of light at the sprite's own place `q` (-1 to 1). A far one is never thinner than about a pixel: it fades instead. */
  const cards = (name, count, centre, size, colour, { order = 30, additive = true, alpha = null, up = null, tall = 1 } = {}) => {
    const tag = name.replace(/\W/g, '_');
    const i = float(S.instanceIndex);
    const c = centre(i);
    const s0 = size(i);
    const far = length(c.sub(U.cam));
    const least = far.mul(0.0016);
    const s1 = max(s0, least);
    const q0 = S.positionGeometry.xy;
    const thin = min(s0.div(least), 1);
    const q = S.varying(q0, `${tag}Q`);
    const iv = floor(S.varying(i, `${tag}I`).add(0.5));
    const at = S.varying(c, `${tag}C`);
    const fade = S.varying(thin.mul(thin), `${tag}F`);
    const upV = up ?? U.camU;
    return body(name, new T.PlaneGeometry(2, 2), {
      place: c.add(U.camR.mul(q0.x).add(upV.mul(q0.y).mul(tall)).mul(s1)),
      additive, transparent: true, count, order,
      colour: () => {
        const dist = length(at.sub(cameraPosition)).toVar();
        const col = colour(iv, q, dist, at).mul(additive ? fade.mul(exp(dist.mul(U.dens).negate())) : 1);
        return seal(col, alpha ? alpha(iv, q, dist, at).mul(fade) : null);
      },
    });
  };
  const disc = (q) => { const r = max(float(1).sub(dot(q, q)), 0); return r.mul(r); };
  /** The far air behind everything, drawn after it: it costs only where nothing stands. */
  const dome = () => {
    const g = bound(new T.SphereGeometry(385, 32, 20));
    const at = S.varying(S.positionGeometry.add(U.cam), 'domeAt');
    return body('dome', g, { place: S.positionGeometry.add(U.cam), side: T.BackSide, order: 9, colour: () => seal(air(kit.sky(normalize(at.sub(cameraPosition))), at)) });
  };

  // the music with weight
  const m = {
    bass: 0, mid: 0, high: 0, loud: 0.35, swing: 0, vel: 0, snare: 0, beats: 0, turn: 0, turnV: 0, level: 1, silent: true,
    acc: 0, row: 0, x: new Float32Array(HEAR.bands), v: new Float32Array(HEAR.bands), aim: new Float32Array(HEAR.bands), hits: [], counts: 0,
  };
  const tint = new T.Color();

  const seen = (p, far, near) => {
    const d = p.sub(cameraPosition).toVar();
    const dist = length(d).toVar();
    return { V: d.div(dist).toVar(), dist, near: sst(far, near, dist).toVar() };
  };
  const starsAt = (p0) => {
    const p = p0.toVar();
    const c = S.floor(p).toVar();
    const id = c.x.mul(23).add(c.y.mul(41)).toVar();
    const d = S.fract(p).sub(vec2(rnd(id, 211), rnd(id, 212)).mul(0.8).add(0.1)).toVar();
    return { d, own: rnd(id, 214).toVar(), on: S.step(0.74, rnd(id, 213)), id };
  };
  const glowIn = (p, name) => {
    const W = p.sub(cameraPosition);
    const L = length(W);
    return S.varying(lampGlow(p).add(kit.shafts(W.div(L), L)), `${name}Glow`);
  };

  const kit = {
    ctx, T, S, lib, u, U, kind, m, sst, fn, lineX, slope, toWorld, toRoom, bend, rnd, rndJs: (id, k) => tex.raw[k * REL + modOf(id, REL)], caustic, rel, relV, n3, fbm3, rough3, lean, heard, front, light, air, seal, seen, starsAt, glowIn,
    grid, span, rows, rowZ, cell, bound, merge, turned, block, body, cards, disc, dome, lampAt, lampOf, beamAt, lampP, lampC, beamP, lampGlow, leaf, glowAt, thin,
    cross, HEAR, song,
    /** A kind's own light in the air along the ray `rd` over `L` units (rgb), or null. */
    shafts: null,
    /** A kind's pattern in its beams: `q` (vec2) the place across the beam, 0 to 1 of its light; the beam's number comes after it. */
    mask: null,
    sky: () => vec3(0), amb: () => vec3(0.02), env: () => vec3(0),
    /** Lamp `i` at a world place: `colour` a three Color, `gain` its strength, `size` how big it is. */
    lamp(i, x, y, z, reach, colour, gain, size = 0.3) {
      lampAt[i].set(x, y, z, reach);
      lampOf[i].set(colour.r * gain, colour.g * gain, colour.b * gain, size);
      if (gain > 0 && i >= lit.value) lit.value = i + 1;
    },
    beam(i, x, z, width, gain) { beamAt[i].set(x, z, width, gain); },
    /** The lamp `i` beyond the kind's own, its light as it is; `size` how big it is. */
    more(i, x, y, z, reach, r, g, b, size) { lampAt[LAMPS + i].set(x, y, z, reach); lampOf[LAMPS + i].set(r, g, b, size); },
    /** The kind's own light at `k` of its strength; `n` how many lamps beyond them burn. */
    dim(k, n) {
      U.own.value = k;
      if (k < 1) { for (let i = 0; i < LAMPS; i++) { lampOf[i].x *= k; lampOf[i].y *= k; lampOf[i].z *= k; } U.beamC.value.multiplyScalar(k); }
      own.value = kind.lit ? lit.value : LAMPS;
      lit.value = n > 0 ? LAMPS + n : own.value;
    },
    /** A palette colour on the CPU: `a` to `b` by `k`, or the accent. */
    tone(k, accent = 0) { return tint.copy(u.colA.value).lerp(u.colB.value, k).lerp(u.colAccent.value, accent); },
    reset(way, seed, pair = null) {
      if (alone) song.reset();
      song.write(U.play);
      U.axis.value.set(0, 0, way.p1, way.p2);
      U.seed.value = Math.abs(seed % 97) + 0.5;
      U.form.value = 0;
      U.forms.value.set(pair?.no[0] ?? 0, pair?.no[1] ?? 0);
      Object.assign(m, { bass: 0, mid: 0, high: 0, loud: 0.35, swing: 0, vel: 0, snare: 0, beats: 0, turn: 0, turnV: 0, silent: true, acc: 0, row: 0, counts: 0 });
      m.x.fill(0); m.v.fill(0); m.aim.fill(0); m.hits.length = 0;
      heardData.fill(0);
      heardTex.needsUpdate = true;
      for (const v of [...lampAt, ...lampOf]) v.set(0, 0, 0, 1e-3);
      lit.value = 0;
      for (const v of beamAt) v.set(0, 0, 1, 0);
      for (const v of kicks) v.set(0, 99, 0, 0);
    },
    update(live, frame, s) {
      setTones();
      if (alone) song.step(frame.base ?? frame);
      shownIn(U, song, live, s);
      const dt = clamp(frame.dt ?? 0, 0, 0.1);
      const r = frame.u ?? {};
      m.level = Math.min(frame.vj?.level ?? 1, r.light ?? 1);
      m.silent = Boolean(frame.cues?.mute || frame.cues?.pause) || m.level <= 0;
      const on = m.silent ? 0 : m.level;
      const to = (k, rate) => { m[k] += ((r[k] ?? 0) * on - m[k]) * nearTo(dt, rate); };
      to('bass', 9); to('mid', 8); to('high', 11); to('loud', 4);
      m.snare *= Math.exp(-dt * 5);
      for (const h of m.hits) h.age += dt;
      if (!m.silent) {
        for (const e of frame.events ?? NONE) {
          if (e.type === 'kick') {
            m.hits.unshift({ z: s.z, age: 0, amp: (e.amp ?? 1) * on, n: m.counts++ });
            m.hits.length = Math.min(m.hits.length, KICKS);
          } else if (e.type === 'snare') m.snare = Math.max(m.snare, (e.amp ?? 1) * on);
          else if (e.type === 'beat') m.beats += 1;
        }
      }
      const bins = frame.live?.bins ?? frame.bins ?? null;
      const step = 1 / 120;
      for (let i = 0; i < HEAR.bands; i++) {
        let a = 0;
        if (bins && on > 0) for (let k = 0; k < 4; k++) a = Math.max(a, bins[Math.min(bins.length - 1, Math.floor(((i * 4 + k) * bins.length) / 64))]);
        else if (on > 0) a = [m.bass, m.mid, m.high][Math.min(2, Math.floor(i / 5.5))] * (0.6 + 0.4 * Math.sin(i * 2.4 + s.t * 1.3));
        m.aim[i] = a * on;
      }
      for (let left = dt; left > 1e-6; left -= step) {
        const h = Math.min(left, step);
        m.vel += (42 * (m.bass - m.swing) - 5.5 * m.vel) * h;
        m.swing += m.vel * h;
        // a step of the works: quick, a little past its mark, then still
        m.turnV += (260 * (m.beats - m.turn) - 19 * m.turnV) * h;
        m.turn += m.turnV * h;
        for (let i = 0; i < HEAR.bands; i++) {
          m.v[i] += (190 * (m.aim[i] - m.x[i]) - 13 * m.v[i]) * h;
          m.x[i] += m.v[i] * h;
        }
      }
      m.acc += dt * HEAR.rate;
      while (m.acc >= 1) {
        m.acc -= 1;
        m.row += 1;
        heardData.set(m.x, (m.row % HEAR.rows) * HEAR.bands);
        heardTex.needsUpdate = true;
      }
      U.head.value = Math.max(0, m.row - 1 + m.acc);
      for (const k of ['bass', 'mid', 'high', 'loud', 'swing', 'snare']) U[k].value = m[k];
      U.turn.value = m.turn;
      U.axis.value.x = s.axisX;
      U.axis.value.y = s.axisY;
      for (let i = 0; i < KICKS; i++) {
        const h = m.hits[i];
        if (h) kicks[i].set(h.z, h.age, h.amp, h.n); else kicks[i].set(0, 99, 0, 0);
      }
      U.beamC.value.copy(u.colA.value).lerp(live.env.sunC.value, 0.45);
      const at = live.hero?.pos;
      m.hero = at ?? null;
      lit.value = 0;
      if (at) kit.lamp(0, at[0], at[1], at[2], 5, kit.tone(frame.u?.cent ?? 0.4), 0.7 + 0.9 * m.loud + 0.5 * m.bass, 1.2);
      else kit.lamp(0, s.x, s.y, s.z - 20, 1e-3, kit.tone(0), 0, 1);
    },
    dispose() { heardTex.dispose(); },
  };
  return kit;
}
