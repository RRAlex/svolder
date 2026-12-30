/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the drawn lands share: one light (the scene's own sun, sky, fog and mist, a glossy term that mirrors the sky, the
// hero's light), noise with its slope, the meshes' grids, sprites that face the camera, and the music as things with
// weight: springs that overshoot and settle, and lists of the last hits with their age.
//
//   createKit(ctx) -> `{ ctx, T, S, U, sh, reset(P), update(ctx, frame, s), pulse, ... }`
//     line(z)                  the flight line in TSL; `lineSlope(z)` its slope
//     fbm(p, oct, turn)        noise of `oct` octaves and its slope: `vec3(value 0-1, d/dx, d/dy)`
//     heap(p, oct)             the same of heaped noise: round crowns, sharp creases
//     exact(p)                 the lattice noise as the CPU has it: for a shape that a pixel's shader looks up again
//     normalOf(place, a, b, da, db)   the normal of a surface `place(a, b)` from its neighbours
//     bump(n, t1, t2, g, k)    `n` leaned by the slope `g` (vec2) along the tangents
//     light(m)                 the colour of a lit point; `m` is `{ p, n, vd, alb, rough, f0, ao, gloss, thru, emit }`
//     finish(col, p, V, dist, mist, alpha)  fog, mist (`mistOf(p, name)`, a vertex's), frost and the fade: the material's colour node
//     grid(us, vs)             a grid of the parameters `us` by `vs` (the position's x and y)
//     rows(stretches), rowZ(v, step)   rows that stay on the same places of the world
//     placed(name, p, colour, opts)   a material of what stands at `p`
//     mesh(geometry, material, count)
//     water(name, y, opts)     still water to the horizon
//     cards(count, centre, size, colour, opts)   soft sprites facing the camera
//   `U.form`, `U.far`, `U.forms`   how far the visit has gone over to its second form, 0 to 1, how big the change of the music is that takes it, and
//                            the numbers of the two (./forms.js)
//   `song` (`U.play`)        the song's parts, its beat and its last hits (./score.js), as numbers for `update` and as uniforms
//   springs and hits (`pulse`): `bass`, `mid`, `high` (eased), `swing` (a bass spring, overshoots), `level` (the Motion
//   level), `silent`, `kicks`, `snares`, `hats`: arrays of `{ age, amp, n }`, newest first

import { shownIn } from './forms.js';
import { hash2, noise2 } from './noise.js';
import { createScore } from './score.js';
import { placeRings, plays } from '../tsl/pattern.js';
import { clamp, mod } from '../num.js';
import { gridOf } from '../shapes.js';
import { frameLevel } from '../layers/marks.js';

/** `normalize` for what may have shrunk to nothing: of no length at all it gives none, not a number that is none. */
export const unitOf = (S) => (v0) => S.Fn(([v]) => v.mul(S.inverseSqrt(S.dot(v, v).add(1e-14))))(v0);

/** `n` values from `a` to `b`, spread by the exponent `e` (over 1: finer near `a`). */
export const spread = (n, a, b, e = 1) => Float32Array.from({ length: n }, (_, i) => a + (b - a) * (i / (n - 1)) ** e);

/** Take all the steps of a generator at once. */
export const all = (steps) => { while (!steps.next().done); };

/** The numbers of a table `{ cells, fine, of, data }`, in steps: `of(x, y)`, three of them, over `cells` by `cells` units, `fine`
 * texels each. They are the same for every land, so a page works them out once. */
function* fill(T, table) {
  if (table.data) return;
  const { cells, fine, of } = table;
  const n = cells * fine;
  const out = new Uint16Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    const v = of(((k % n) + 0.5) / fine, (Math.floor(k / n) + 0.5) / fine);
    for (let c = 0; c < 3; c++) out[k * 4 + c] = T.DataUtils.toHalfFloat(v[c]);
    if (k % 6000 === 5999) yield;
  }
  table.data ??= out;
}

/** The table as a texture that repeats. */
const tableOf = (T, table) => {
  all(fill(T, table));
  const n = table.cells * table.fine;
  const tex = new T.DataTexture(table.data, n, n, T.RGBAFormat, T.HalfFloatType);
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
};

const NOISE_CELLS = 32;
const PUFF_CELLS = 24;
const own = (x, y, cells) => hash2(mod(x, cells), mod(y, cells));

/** The lattice noise and its slope. */
const tiled = (x, y) => own(x, y, NOISE_CELLS);
const noiseAt = (x, y) => { const out = [0, 0, 0]; noise2(x, y, out, tiled); return out; };

/** Round heads crowded together, one a unit, and their slope. */
const puffAt = (x, y) => {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  let [w, gx, gy, h] = [0, 0, 0, 0];
  for (let a = ix - 1; a <= ix + 1; a++) {
    for (let b = iy - 1; b <= iy + 1; b++) {
      const q = own(a, b, PUFF_CELLS);
      const dx = x - a - q;
      const dy = y - b - own(a + 7, b + 11, PUFF_CELLS);
      const r = dx * dx + dy * dy;
      const k = Math.exp(q * 1.6 - r * 7);
      w += k;
      h += k * r;
      gx += dx * k;
      gy += dy * k;
    }
  }
  return [clamp(1 - (h / w) * 1.7), (gx / w) * -3.4, (gy / w) * -3.4];
};

const GRAIN = { cells: NOISE_CELLS, fine: 8, of: noiseAt, data: null };
const HEADS = { cells: PUFF_CELLS, fine: 10, of: puffAt, data: null };

/** What every land's kit needs worked out, in steps small enough for a frame (./places.js takes them as the page rests). */
export function* kitSteps(T) {
  yield* fill(T, GRAIN);
  yield* fill(T, HEADS);
}

const HITS = 6;
const NONE = Object.freeze([]);

/** The music with weight: springs and the last hits. */
export function createPulse() {
  const list = () => Array.from({ length: HITS }, () => ({ age: 99, amp: 0, n: 0 }));
  const p = {
    bass: 0, mid: 0, high: 0, loud: 0.35, swing: 0, vel: 0, level: 1, silent: true, beat: 0, bins: null,
    kicks: list(), snares: list(), hats: list(), counts: { kick: 0, snare: 0, hat: 0 },
  };
  const add = (hits, kind, amp) => {
    const h = hits.pop();
    h.age = 0;
    h.amp = amp;
    h.n = p.counts[kind]++;
    hits.unshift(h);
  };
  /** Forget what was heard: a land built again starts from rest. */
  p.reset = () => {
    Object.assign(p, { bass: 0, mid: 0, high: 0, loud: 0.35, swing: 0, vel: 0, silent: true, beat: 0, bins: null });
    Object.assign(p.counts, { kick: 0, snare: 0, hat: 0 });
    for (const hits of [p.kicks, p.snares, p.hats]) for (const h of hits) Object.assign(h, { age: 99, amp: 0, n: 0 });
  };
  p.step = (frame) => {
    const dt = clamp(frame.dt ?? 0, 0, 0.1);
    p.level = frameLevel(frame);
    p.silent = Boolean(frame.cues?.mute || frame.cues?.pause) || p.level <= 0;
    const u = frame.u ?? {};
    const ease = (k) => 1 - Math.exp(-dt * k);
    const on = p.silent ? 0 : p.level;
    p.bass += ((u.bass ?? 0) * on - p.bass) * ease(9);
    p.mid += ((u.mid ?? 0) * on - p.mid) * ease(9);
    p.high += ((u.high ?? 0) * on - p.high) * ease(12);
    p.loud += ((u.loud ?? 0) * on - p.loud) * ease(4);
    // a spring of a second's length, a little under its damping: it passes its mark once and settles
    for (let left = dt; left > 0; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      p.vel += (42 * (p.bass - p.swing) - 5.5 * p.vel) * h;
      p.swing += p.vel * h;
    }
    for (const hits of [p.kicks, p.snares, p.hats]) for (const h of hits) h.age += dt;
    if (!p.silent) {
      for (const e of frame.events ?? NONE) {
        if (e.type === 'kick') add(p.kicks, 'kick', (e.amp ?? 1) * p.level);
        else if (e.type === 'snare') add(p.snares, 'snare', (e.amp ?? 1) * p.level);
        else if (e.type === 'hat') add(p.hats, 'hat', (e.amp ?? 1) * p.level);
        else if (e.type === 'beat') p.beat = e.beat ?? p.beat + 1;
      }
    }
    p.bins = frame.live?.bins ?? frame.bins ?? null;
  };
  return p;
}

export function createKit(ctx) {
  const { T, S, lib, u } = ctx;
  const { nodes } = ctx.land;
  // the terrain's lattice noise, not the sky's: it is the same number on the CPU, so a height can be read on both sides
  // (each noise is a named function of the shader, not written out at every call: a land reads it dozens of times. Only a
  // function of its arguments alone may have a name: the renderer keeps the text of a named one for every material, and a
  // uniform's place differs between them)
  const named = (name, body) => S.Fn(([p]) => body(p)).setLayout({ name, type: 'vec3', inputs: [{ name: 'p', type: 'vec2' }] });
  const exact = named('landNoise', (p) => nodes.nd2(p));
  // a pixel reads its grain from a table that repeats; whatever makes a shape, which the flight and the pixel must find in the
  // same place, takes the number itself (`exact`)
  const grain = tableOf(T, GRAIN);
  const nd2 = (p0) => S.Fn(([p], builder) => (builder.shaderStage === 'fragment' ? S.texture(grain, p.div(NOISE_CELLS)).level(0).xyz : exact(p)))(p0);
  const sh = { ...ctx.shading, nd2 };
  const { env } = sh;
  const made = new Map();
  /** The function `body` under `name`, made once: written out in a pixel's shader, where the noise is a table's. */
  const once = (name, body) => {
    if (!made.has(name)) made.set(name, named(name, body));
    const whole = made.get(name);
    return (p0) => S.Fn(([p], builder) => (builder.shaderStage === 'fragment' ? body(p.toVar()) : whole(p)))(p0);
  };
  const {
    float, vec2, vec3, vec4, uniform, max, min, abs, mix, clamp: clampN, dot, normalize, length, pow, exp, reflect, cross, sqrt,
    cameraPosition,
  } = S;
  const sstN = sh.sst;
  const U = {
    hero: uniform(new T.Vector4()), heroC: lib.waveColour(new T.Color()), camR: uniform(new T.Vector3(1, 0, 0)), camU: uniform(new T.Vector3(0, 1, 0)),
    cam: uniform(new T.Vector3()), t: u.time, bass: uniform(0), mid: uniform(0), high: uniform(0), swing: uniform(0),
    seed: uniform(0), form: uniform(0), far: uniform(0), forms: uniform(new T.Vector2()),
  };
  const pulse = createPulse();
  // (the page's own; made here for a place shown by itself)
  const song = ctx.score ?? createScore();
  const alone = song !== ctx.score;
  U.play = song.uniforms(S, T);
  /** The light that stands in the land (./lights.js), or none: it lights what `light` paints. */
  const over = { stage: null };
  const line = (z) => nodes.groundX(z);
  const lineSlope = (z) => line(z.add(2)).sub(line(z.sub(2))).mul(0.25);

  const fbm = (p0, oct, turn = 0.6) => once(`landFbm${oct}T${Math.round(turn * 100)}`, (p) => fbmOf(p, oct, turn))(p0);
  const fbmOf = (p0, oct, turn) => {
    const sum = vec3(0).toVar();
    let p = p0;
    let a = 0.5;
    let f = 1;
    let total = 0;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    // each octave is turned; its slope is turned back
    let ca = 1;
    let sa = 0;
    for (let i = 0; i < oct; i++) {
      const n = sh.nd2(p).toVar();
      sum.addAssign(vec3(n.x, n.y.mul(ca).add(n.z.mul(sa)).mul(f), n.z.mul(ca).sub(n.y.mul(sa)).mul(f)).mul(a));
      total += a;
      a *= 0.5;
      f *= 2.03;
      p = vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c))).mul(2.03).add(17.3);
      [ca, sa] = [ca * c - sa * s, sa * c + ca * s];
    }
    return sum.div(total);
  };

  /** Heaped noise of `oct` octaves and its slope, as `fbm`: rounded crowns with sharp creases between them. */
  const heap = (p0, oct) => once(`landHeap${oct}`, (p) => heapOf(p, oct))(p0);
  const heapOf = (p0, oct) => {
    const sum = vec3(0).toVar();
    let p = p0;
    let a = 0.55;
    let f = 1;
    let total = 0;
    for (let i = 0; i < oct; i++) {
      const n = sh.nd2(p).toVar();
      const v = n.x.mul(2).sub(1).toVar();
      const r = sqrt(v.mul(v).add(0.03)).toVar();
      sum.addAssign(vec3(r, n.yz.mul(v.div(r)).mul(2 * f)).mul(a));
      total += a;
      a *= 0.55;
      f *= 2.13;
      p = p.mul(2.13).add(23.7);
    }
    return sum.div(total);
  };

  /** Round heads crowded together: `(height, d/dx, d/dy)` at `p`, one a unit, 0 in the folds between them to 1 on a crown. */
  let heads = null;
  const puff = (p) => {
    heads ??= tableOf(T, HEADS);
    return S.texture(heads, p.div(PUFF_CELLS)).level(0).xyz;
  };

  const normalOf = (place, a, b, da, db) => {
    const p0 = place(a.sub(da), b);
    const p1 = place(a.add(da), b);
    const q0 = place(a, b.sub(db));
    const q1 = place(a, b.add(db));
    return normalize(cross(q1.sub(q0), p1.sub(p0)));
  };
  const bump = (n, t1, t2, g, k) => normalize(n.sub(t1.mul(g.x).add(t2.mul(g.y)).mul(k)));

  /** A lit point. `rough` 0 to 1, `f0` the mirror straight on, `gloss` how much of the sky it mirrors, `thru` light that comes
   * through it (rgb), `emit` light of its own (rgb), `edge` how much brighter the mirror gets at flat angles (a broken surface
   * hides its own), `rim` the sky's light round the outline. */
  const light = ({
    p, n, vd, alb, rough = float(0.8), f0 = float(0.04), ao = float(1), gloss = float(0), thru = null, emit = null, mirror = null, edge = 1, rim = 0.3,
  }) => {
    const { stage } = over;
    const sun = env.sunC.mul(env.sunI).toVar();
    const ndl = dot(n, env.sunDir).toVar();
    const dif = max(ndl, 0);
    const fill = max(dot(n, normalize(vec3(env.sunDir.x.negate(), 0.6, env.sunDir.z.negate()))), 0);
    // the side away from the sun is lit by the sky's other colour: a form is never one hue all round
    const ambient = env.ambC.mul(max(n.y.mul(0.5).add(0.45), 0)).add(env.light2C.mul(0.34).add(u.colB.mul(0.1)).mul(fill)).mul(ao);
    const sky = env.zenC.mul(0.9).add(env.horC.mul(0.5));
    let col = alb.mul(sun.mul(dif).mul(1.5).mul(ao.mul(0.5).add(0.5)).add(ambient))
      .add(alb.mul(sky).mul(n.y.mul(0.65).add(0.4)).mul(ao));
    // the sun's gleam: a narrow lobe where it is smooth, wide where it is rough
    const h = normalize(env.sunDir.sub(vd));
    const a = max(rough.mul(rough), 0.004).toVar();
    const nh = max(dot(n, h), 0);
    const d = nh.mul(nh).mul(a.mul(a).sub(1)).add(1);
    const nv = max(dot(n, vd.negate()), 0.02).toVar();
    const fres = f0.add(float(1).sub(f0).mul(pow(float(1).sub(nv), 5)).mul(edge)).toVar();
    const lobe = a.mul(a).div(d.mul(d).mul(3.1416));
    col = col.add(sun.mul(min(lobe.mul(fres).mul(sstN(-0.05, 0.2, ndl)).mul(0.5), 5)).mul(ao));
    // the sky in it
    const r = reflect(vd, n);
    const sky0 = mirror ?? sh.skyBase(normalize(vec3(r.x, abs(r.y).add(0.02), r.z)));
    col = col.add(sky0.mul(fres).mul(gloss).mul(float(1).sub(rough.mul(0.7))).mul(ao));
    // the rim against the sky, and the hero's lamp
    col = col.add(sh.fogCol(vd).mul(pow(float(1).sub(nv), 3)).mul(rim).mul(ao));
    const hv = U.hero.xyz.sub(p);
    const hd = dot(hv, hv).toVar();
    col = col.add(alb.add(fres.mul(gloss).mul(0.5)).mul(U.heroC).mul(U.hero.w).mul(max(dot(n, hv.div(sqrt(hd.add(0.001)))), 0)).mul(float(60).div(hd.add(60))).mul(ao));
    if (stage) col = col.add(stage.light({ p, n, vd, alb, rough, gloss, ao, fres, nv }));
    if (plays('place')) col = placeRings(ctx)(col, p);
    if (thru) col = col.add(thru);
    if (emit) col = col.add(emit);
    return col;
  };

  /** The mist between the camera and a vertex at `p`, for `finish`: its patches are tens of units across, so a vertex's will do. */
  const mistOf = (p, name) => { const V = p.sub(cameraPosition); return S.varying(sh.mistI(V, length(V)), `${name}Mist`); };
  const finish = (col, p, V, dist, mist, alpha = null) => {
    const seen = sh.fog(col, V, dist, p.y, mist);
    return vec4(lib.frost(seen, u.frost).mul(u.fade).mul(lib.dimLand(u)), alpha ?? 1);
  };

  const grid = (us, vs) => gridOf(T, us, vs);

  /** Row offsets behind and ahead of the camera, in stretches `[from, to, step]` (to a whole number of steps): with `rowZ` every row lies
   * on the same places of the world whatever the camera's, so nothing crawls. */
  const rows = (stretches) => {
    const out = [];
    for (const [a, b, step] of stretches) for (let i = Math.round(a / step); i * step < b; i++) out.push(i * step);
    const [, end, last] = stretches[stretches.length - 1];
    out.push(Math.round(end / last) * last);
    return Float32Array.from(out);
  };
  /** The world z of the row `v` ahead of the camera; `step` the coarsest of its rows. */
  const rowZ = (v, step) => S.floor(U.cam.z.div(step)).mul(step).sub(v);

  const material = (name, { side = T.DoubleSide, transparent = false, additive = false } = {}) => {
    const m = new T.MeshBasicNodeMaterial();
    m.name = `land-${name}`;
    m.side = side;
    m.transparent = transparent;
    m.depthWrite = !transparent;
    if (additive) m.blending = T.AdditiveBlending;
    return m;
  };
  /** The material `name` of what stands at `p0`: `colour(at, V, dist, vd, mist)` is what is seen there, `V` the way to it from the camera,
   * `dist` long, in the direction `vd`. */
  const placed = (name, p0, colour, options) => {
    const m = material(name, options);
    const at = S.varying(p0, `${name}At`);
    const mist = mistOf(p0, name);
    m.positionNode = p0;
    m.colorNode = S.Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      return colour(at, V, dist, V.div(dist).toVar(), mist);
    })();
    return m;
  };
  const mesh = (geometry, mat, count = null, order = 0) => {
    geometry.boundingSphere ??= new T.Sphere(new T.Vector3(), 1e6);
    const m = new T.Mesh(geometry, mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    if (count !== null) m.count = count;
    return m;
  };
  /** An instanced table of `n` rows of four numbers as the attribute `name` of `geometry`. */
  const table = (geometry, name, n) => {
    const a = new T.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    a.setUsage(T.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  };

  /** `count` soft sprites that face the camera: `centre(i)` the world place of instance `i` (a float node) and `size(i)` its
   * half-width, `colour(i, q, dist)` a vec4 of the sprite's own place `q` (-1 to 1), run in the fragment. */
  /** How much of a card's glow is left near what it stands over: a card `size` big, its middle `lift` above it, dying
   * out over the last `soft` metres, so the glow ends before the surface cuts it. */
  const above = (q, size, lift, soft) => sh.sst(0, soft, q.y.mul(U.camU.y).mul(size).add(lift));
  const cards = (name, count, centre, size, colour, { additive = true, order = 30 } = {}) => {
    const g = new T.PlaneGeometry(2, 2);
    const m = material(name, { transparent: true, additive });
    const i = float(S.instanceIndex);
    const c = centre(i);
    m.positionNode = c.add(U.camR.mul(S.positionGeometry.x).add(U.camU.mul(S.positionGeometry.y)).mul(size(i)));
    const q = S.varying(S.positionGeometry.xy, `${name}Q`);
    // rounded: a whole number comes back from the interpolation a hair under itself on some pixels
    const iv = S.floor(S.varying(i, `${name}I`).add(0.5));
    const at = S.varying(c, `${name}C`);
    m.colorNode = S.Fn(() => {
      const dist = length(at.sub(cameraPosition)).toVar();
      const v = colour(iv, q, dist, at);
      return vec4(lib.frost(v.xyz, u.frost).mul(u.fade), v.w);
    })();
    return mesh(g, m, count, order);
  };
  const disc = (q) => { const r = dot(q, q); return max(float(1).sub(r), 0).mul(max(float(1).sub(r), 0)); };

  /** Still water at the height `y` out to the horizon: the sky in it under a ripple that dies with distance, dark below.
   * `opts`: `deep` how dark (0-1), `glow(p, dist, vd, n)` light from under it or mirrored in it (rgb), `ripple`, `alpha(p, dist)`. */
  const water = (name, y, { deep = 0.7, glow = null, ripple = 1, alpha = null, order = 2 } = {}) => {
    const m = material(`${name}-water`, { transparent: alpha !== null });
    const place = vec3(U.cam.x.add(S.positionGeometry.x), float(y), U.cam.z.sub(S.positionGeometry.y));
    const at = S.varying(place, `${name}WAt`);
    const mist = mistOf(place, `${name}W`);
    m.positionNode = place;
    m.colorNode = S.Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const calm = sstN(130, 6, dist).toVar();
      const w1 = fbm(at.xz.mul(0.35).add(vec2(U.t.mul(0.12), U.t.mul(-0.2))), 3).yz;
      const w2 = fbm(at.xz.mul(1.9).add(vec2(U.t.mul(-0.33), U.t.mul(0.21))), 2).yz;
      const n = normalize(vec3(w1.x.mul(0.05).add(w2.x.mul(0.035).mul(calm)).mul(-ripple), 1, w1.y.mul(0.05).add(w2.y.mul(0.035).mul(calm)).mul(-ripple))).toVar();
      const body = u.colBase.mul(0.5).add(u.colA.mul(0.03)).mul(1.2 - deep);
      const col = light({
        p: at, n, vd, alb: body, rough: float(0.12), f0: float(0.03), gloss: float(1.15), emit: glow ? glow(at, dist, vd, n) : null,
      });
      return finish(col, at, V, dist, mist, alpha ? alpha(at, dist) : null);
    })();
    return mesh(grid(spread(24, -390, 390), spread(28, -60, 390)), m, null, order);
  };

  /** Flocks of eleven birds that circle over the flight line, what tells how large a land is: `wing` half a bird's span, `wide` how far
   * they stray to the sides, `up(k)` and `ahead(k)` the height of flock `k` and how far ahead of the camera it keeps. */
  const birds = ({ flocks, wing, wide, up, ahead, seed = 0, order = 8 }) => cards('birds', flocks * 11, (i) => {
    const flock = S.floor(i.div(11));
    const j = i.mod(11).toVar();
    const w = U.t.mul(0.045).add(flock.mul(3.1)).add(seed).toVar();
    const own = lib.h11(i.mul(1.93).add(4)).toVar();
    const z = U.cam.z.sub(ahead(flock)).add(S.cos(w).mul(wide * 0.6)).toVar();
    // a loose, bent string, not a drill
    const at = j.sub(5).mul(wing * 2.1).add(own.sub(0.5).mul(wing * 1.6));
    return vec3(line(z).add(S.sin(w).mul(wide)).add(at), up(flock).add(S.sin(U.t.mul(0.4).add(j)).mul(wing * 0.6)).add(own.mul(wing * 1.4)), z.add(abs(j.sub(5)).mul(wing * 1.8)));
  }, () => float(wing), (i, q, dist, at) => {
    const beat = S.sin(U.t.mul(5.5).add(i.mul(1.7))).mul(sstN(-0.2, 0.5, S.sin(U.t.mul(0.5).add(i.mul(0.3))))).toVar();
    const x = abs(q.x).toVar();
    const y = x.mul(1.1).mul(beat.mul(0.55).add(0.28)).sub(x.mul(x).mul(0.45));
    const thick = float(0.13).mul(float(1).sub(x)).add(0.012);
    const seen = sh.fog(vec3(0.02).add(u.colBase.mul(0.3)), at.sub(cameraPosition), dist, at.y, float(0));
    return vec4(seen, sstN(1, 0.75, abs(q.y.sub(y)).div(thick)).mul(sstN(1, 0.96, x)).mul(sstN(4, 14, dist)));
  }, { additive: false, order });

  return {
    over, ctx, T, S, lib, u, sh, exact, env, nodes, U, spread, pulse, song, line, lineSlope, fbm, heap, puff, normalOf, bump, light, finish, mistOf, grid, rows, rowZ, material, placed, mesh, table, cards, above, birds, disc, water,
    sst: sstN, clampN,
    /** Gives the graphics memory back. */
    free: () => { grain.dispose(); heads?.dispose(); },
    reset(P) {
      U.seed.value = P.off ?? 0;
      U.form.value = 0;
      U.forms.value.set(P.formNo?.[0] ?? 0, P.formNo?.[1] ?? 0);
      pulse.reset();
      if (alone) song.reset();
      song.write(U.play);
    },
    update(live, frame, s) {
      pulse.step(frame);
      if (alone) song.step(frame.base ?? frame);
      shownIn(U, song, live, s);
      U.bass.value = pulse.bass;
      U.mid.value = pulse.mid;
      U.high.value = pulse.high;
      U.swing.value = pulse.swing;
      const at = live.hero?.pos;
      if (at) {
        U.hero.value.set(at[0], at[1], at[2], 0.3 + 0.7 * pulse.loud + 0.4 * pulse.bass);
        U.heroC.value.copy(live.u.colA.value).lerp(live.u.colB.value, frame.u?.cent ?? 0.4).multiplyScalar(1.5);
      } else U.hero.value.w = 0;
    },
  };
}
