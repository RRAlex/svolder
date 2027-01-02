/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ball of mirrors as it is drawn (./arc-ball.js says what its mirrors do, ./arc-build.js where it hangs). Two meshes:
//
//   the ball    its skin, a smooth ball whose rows and columns of flat mirrors are worked out where they are seen, so that none of them flickers however small it is; and every mirror that can
//               leave it once more as a plate of its own, with a front, a back and four sides, that is nowhere while it sits in its row. Where a plate is off the skin has a hole.
//   the glints  what trails behind the bands, out of focus: a disc of light for each, wide where it is far before or behind the ball, its colours apart toward the edge of the picture
//
// One hard light from one side and a thin one from behind on the other make all the light there is on it; the dark between them is the scene's own, seen in the mirrors.
//
//   createBall(ctx, { PX, THICK, OPEN })   (as ./arc-pieces.js has them)
//     `meshes`, `play` (./arc-ball.js)
//     `begin()`, `put(o)`, `end()`   a frame: `o` holds `x`, `y`, `z`, `r` (its radius), `q` how it is turned, `colours` (the scene's three), `come`, `key` and `rim` (the ways to the two lights),
//                                    `wind` (what trails goes that way), `lens` (how much narrower it is drawn, and along which way), `light`, `time`

import { sstOf, turnedBy } from '../tsl/lib.js';
import { ALL, geometryOf } from '../shapes.js';
import { skySeen } from './arc-pieces.js';
import { BALL, SIGNS, createBallPlay, rowsOf, stepOf } from './arc-ball.js';

const TAU = Math.PI * 2;
const BANDS = BALL.bands.length;
/** The small plates and the discs of light that trail behind a band. */
export const DUST = 40;
export const GLINTS = 72;
/** Half a mirror's height, and how thick half a plate is, in radii of the ball; how late the last mirror of a band is behind its first. */
const HALF = (Math.PI / BALL.rows / 2) * 0.93;
const THIN = 0.018;
/** How much of its depth is taken out of it: it is drawn as a long lens shows it, so that a band is not twice as large before the ball as behind it. */
const FLAT = 0.5;
const LATE = 0.55;
/** How much of its place a hole in the frame has, across. */
const BORE = 0.82;
/** How much of the way the haze of the place lies between it and the eye. */
const HAZE = 0.22;
/** Where a band opens (a radian); a number of its own for anything that is one of many. */
const opens = (b) => (b * 2.4 + 0.9) % TAU;
const sign = (b) => (BALL.bands[b].place % 2 ? 1 : -1);
const own = (a, b = 0) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
const share = (b, a) => { const v = ((opens(b) - a) * sign(b)) / TAU; return v - Math.floor(v); };

const signOf = (voice, row, column) => (voice === null ? 0 : SIGNS[voice][row][column]);

/** The skin and the plates in one shape. `bN` the way a plate's face looks (along its row, up, out), `bT` where it sits (how far round, how high, half its width, its own number), `bK` its
 * band, how far behind the band's head (over 1: it only trails), its row off the band's middle, its size (0: the skin), `bS` the sixteenth it plays, and after the point its part of the sign. */
function bodyOf(T) {
  const list = { position: [], bN: [], bT: [], bK: [], bS: [] };
  const index = [];
  const [around, rings] = [72, 40];
  for (let j = 0; j <= rings; j++) {
    for (let i = 0; i <= around; i++) {
      const [p, q] = [(j / rings) * Math.PI, (i / around) * TAU];
      list.position.push(Math.sin(p) * Math.cos(q), -Math.cos(p), Math.sin(p) * Math.sin(q));
      list.bN.push(0, 0, 0); list.bT.push(0, 0, 0, 0); list.bK.push(0, 0, 0, 0); list.bS.push(0);
      if (i < around && j < rings) { const a = j * (around + 1) + i; const b = a + around + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
    }
  }
  const faces = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  const plate = (seat, kind, step, sign0 = 1) => {
    for (const [x, y, z] of faces) {
      const at = list.position.length / 3;
      // (two ways along the face, so that its corners go round against the clock)
      const u = z ? [1, 0, 0] : x ? [0, 1, 0] : [0, 0, 1];
      const v = [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]];
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        list.position.push(x + u[0] * i + v[0] * j, y + u[1] * i + v[1] * j, z + u[2] * i + v[2] * j);
        list.bN.push(x, y, z); list.bT.push(...seat); list.bK.push(...kind); list.bS.push(step + sign0 * 0.9);
      }
      index.push(at, at + 1, at + 2, at, at + 2, at + 3);
    }
  };
  rowsOf().forEach(({ up, many, shift, band }, row) => {
    if (band < 0) return;
    const b = BALL.bands[band];
    for (let i = 0; i < many; i++) {
      const round = (i + 0.5) / many - shift;
      const a = (round - Math.floor(round)) * TAU;
      plate([a, up, (Math.PI / many) * Math.cos(up) * 0.94, own(row, i)], [band, share(band, a), row - b.from - (b.rows - 1) / 2, 1], stepOf(round), signOf(b.voice, row - b.from, i % 4));
    }
  });
  for (let b = 0; b < BANDS; b++) {
    for (let i = 0; i < DUST; i++) {
      const q = own(b + 40, i);
      const f = 0.8 + ((i + q) / DUST) * 1.3;
      const a = opens(b) - sign(b) * f * TAU;
      plate([a, 0, HALF, q], [b, f, (own(i, b + 7) - 0.5) * BALL.bands[b].rows, 0.55 - 0.3 * own(i, b + 3)], stepOf(a / TAU));
    }
  }
  return geometryOf(T, { position: list.position, bN: [list.bN, 3], bT: [list.bT, 4], bK: [list.bK, 4], bS: [list.bS, 1] }, index, ALL);
}

/** The discs: a corner of each, and where it trails (as `bT` and `bK`). */
function discsOf(T) {
  const list = { position: [], bT: [], bK: [], bS: [] };
  const index = [];
  for (let b = 0; b < BANDS; b++) {
    for (let i = 0; i < GLINTS; i++) {
      const q = own(b + 90, i);
      const f = 0.3 + ((i + q) / GLINTS) ** 1.2 * 2.3;
      const a = opens(b) - sign(b) * f * TAU;
      const at = list.position.length / 3;
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        list.position.push(x, y, 0);
        list.bT.push(a, 0, 0, q); list.bK.push(b, f, (own(i, b + 17) - 0.5) * BALL.bands[b].rows * 1.3, 1); list.bS.push(stepOf(a / TAU) + 0.9);
      }
      index.push(at, at + 1, at + 2, at, at + 2, at + 3);
    }
  }
  return geometryOf(T, { position: list.position, bT: [list.bT, 4], bK: [list.bK, 4], bS: [list.bS, 1] }, index, ALL);
}

export function createBall(ctx, { PX, THICK, OPEN }) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, If, float, int, vec2, vec3, vec4, attribute, positionGeometry, varyingProperty, uniform, mix, max, min, abs, sin, cos, exp, pow, floor, fract, dot, cross, normalize, length, cameraPosition,
  } = S;
  const sh = ctx.shading;
  const { env } = sh;
  const sst = sstOf(S);
  const spin = turnedBy(S);
  const play = createBallPlay();

  const vec4s = (n) => S.uniformArray(Array.from({ length: n }, () => new T.Vector4()), 'vec4');
  const un = {
    at: uniform(new T.Vector3()), r: uniform(1), q: uniform(new T.Vector4(0, 0, 0, 1)), come: uniform(0), time: uniform(0), light: uniform(1),
    lens: uniform(new T.Vector3()), look: uniform(new T.Vector3(0, 0, -1)), key: uniform(new T.Vector3(0, 1, 0)), rim: uniform(new T.Vector3(0, 0, -1)), wind: uniform(new T.Vector3()), head: uniform(0), flash: uniform(0), rise: uniform(0), loose: uniform(0), focus: uniform(20),
    steps: vec4s(BALL.steps), hots: vec4s(BALL.steps), // the voices of each sixteenth
    bandA: vec4s(BANDS), // how far off, how far round, how far out, the light of its landing
    colours: vec4s(BANDS), // a band's own
  };
  const rows = vec4s(BALL.rows); // (the band, and after the point which of its rows)
  rowsOf().forEach(({ up, many, shift, band }, i) => rows.array[i].set(up, many, shift, band < 0 ? -1 : band + (i - BALL.bands[band].from) / 8));
  const signs = vec4s(16); // for each voice and each of its rows the four mirrors of a step
  SIGNS.forEach((sign0, v) => sign0.forEach((row, r) => signs.array[v * 4 + r].set(...row)));
  const bandB = vec4s(BANDS); // how far its round is tilted, toward which side, where it opens, which way it goes
  const voices = vec4s(BANDS); // one of four
  BALL.bands.forEach((b, i) => { bandB.array[i].set(b.tilt, b.side, opens(i), sign(i)); voices.array[i].set(...[0, 1, 2, 3].map((v) => (b.voice === v ? 1 : 0))); });
  const of = (list, i) => list.element(int(i));

  /** How far a mirror is off that is `f` behind its band's head. */
  const offOf = (lift, f) => { const x = S.saturate(lift.mul(1 + LATE).sub(min(f, 1).mul(LATE))).toVar(); return x.mul(x).mul(x.mul(-2).add(3)).toVar(); };
  /** Where what sits or trails at `T0`, `K0` is now, in radii of the ball and turned as it is: its middle, and its three ways: along the row, up, out. `pop` how far it stands out of its row. */
  const fly = (T0, K0, pop) => {
    const A0 = of(un.bandA, K0.x).toVar();
    const B0 = of(bandB, K0.x).toVar();
    const f = K0.y;
    const g = offOf(A0.x, f);
    const a = T0.x.add(A0.y.mul(g)).toVar();
    const luck = T0.w;
    const far = A0.z.mul(min(f, 1).mul(min(f, 1)).mul(0.1).add(max(f.sub(1), 0).mul(0.3)).add(1)).toVar();
    const rest = pop.add(1);
    const r = mix(cos(T0.y).mul(rest), far, g).toVar();
    const h = mix(sin(T0.y).mul(rest), K0.z.mul(HALF * 2.4), g).toVar();
    const l = T0.y.mul(g.oneMinus()).toVar();
    const [ca, sa, cl, sl] = [cos(a), sin(a), cos(l), sin(l)].map((x) => x.toVar());
    const out = vec3(ca.mul(cl), sl, sa.mul(cl)).toVar();
    const along = vec3(sa.negate(), 0, ca).toVar();
    const p = vec3(ca.mul(r), h, sa.mul(r)).toVar();
    // its round is tilted
    const axis = vec3(cos(B0.y), 0, sin(B0.y)).toVar();
    const [ct, st] = [cos(B0.x.mul(g)).toVar(), sin(B0.x.mul(g)).toVar()];
    const tilted = (v) => v.mul(ct).add(cross(axis, v).mul(st)).add(axis.mul(dot(axis, v)).mul(ct.oneMinus()));
    for (const v of [p, out, along]) v.assign(tilted(v));
    // it comes apart toward its end, and in a break all over
    const q3 = vec3(fract(luck.mul(17.3)), fract(luck.mul(31.7)), fract(luck.mul(57.1))).sub(0.5).toVar();
    const apart = max(f.sub(0.82), 0).mul(0.8).add(un.loose.mul(0.22)).mul(g).toVar();
    p.addAssign(q3.mul(apart).mul(sin(un.time.mul(0.5).add(luck.mul(40))).mul(0.3).add(1)));
    // a wave runs along it, and single ones tumble
    const tumble = un.time.mul(luck.sub(0.5).mul(3)).add(luck.mul(40)).mul(S.saturate(apart.mul(2.2)));
    const bend = sin(a.mul(3).sub(un.time.mul(1.9)).add(K0.x.mul(2))).mul(0.42).mul(g).add(tumble).toVar();
    const up = cross(along, out).negate().toVar();
    const [cb, sb] = [cos(bend).toVar(), sin(bend).toVar()];
    const out1 = out.mul(cb).add(up.mul(sb)).toVar();
    up.assign(up.mul(cb).sub(out.mul(sb)));
    return { p, along, up, out: out1, g, far: apart };
  };
  const heard = (band, step) => {
    const mask = of(voices, band).toVar();
    return [dot(of(un.steps, step), mask).toVar(), dot(of(un.hots, step), mask).toVar()];
  };
  /** The wide lens draws what is beside its middle longer toward it: the ball is so much narrower that way, and is round in the picture. And it is flatter along the look. */
  const rounded = (p) => p.sub(un.lens.mul(dot(p, un.lens))).sub(un.look.mul(dot(p, un.look).mul(FLAT)));
  /** What blows back along the flight, metres. */
  const blown = (f, g) => un.wind.mul(max(f.sub(0.5), 0)).mul(max(f.sub(0.5), 0)).mul(g).mul(un.r);

  // ------------------------------------------------------------------ the ball
  const vP = varyingProperty('vec3', 'blP');
  const vD = varyingProperty('vec3', 'blD'); // of the skin: the way from its middle; of a plate: the way its face looks
  const vU = varyingProperty('vec4', 'blU'); // the place on a plate (-1 to 1, twice), which face (0 front, 1 a side, 2 its back), 1 for a plate
  const vX = varyingProperty('vec4', 'blX'); // along its row; its own number
  const vY = varyingProperty('vec4', 'blY'); // up; how far off it is
  const vL = varyingProperty('vec4', 'blL'); // how alight, how white, the light of its band's landing, its size
  const vC = varyingProperty('vec3', 'blC');
  const laid = Fn(() => {
    const N0 = attribute('bN', 'vec3');
    const T0 = attribute('bT', 'vec4');
    const K0 = attribute('bK', 'vec4');
    const S0 = attribute('bS', 'float');
    const [step, sign0] = [floor(S0), fract(S0).div(0.9)];
    const v = positionGeometry.toVar();
    const p = v.toVar();
    vU.assign(vec4(0));
    vD.assign(v);
    vL.assign(vec4(0));
    If(K0.w.greaterThan(0), () => {
      const [lit, hot] = heard(K0.x, step).map((x) => x.mul(sign0).toVar());
      const pop = hot.mul(0.085).mul(S.step(K0.y, 1)).toVar();
      const { p: at, along, up, out, g } = fly(T0, K0, pop);
      const trails = S.step(1.0001, K0.y.add(K0.w.oneMinus()));
      const there = S.select(trails.greaterThan(0.5), sst(0.35, 0.9, g), S.step(0.003, g.add(pop.mul(0.6)))).toVar();
      // (right before the eye it grows small and is gone)
      const clear = sst(0.55, 1.1, length(rounded(spin(un.q, at).mul(un.r).add(blown(K0.y, g))).add(un.at).sub(cameraPosition)).div(un.r)).toVar();
      const wide = T0.z.mul(mix(1, 1.24, g)).mul(K0.w).mul(clear);
      const high = float(HALF).mul(mix(1, 1.12, g)).mul(K0.w).mul(clear);
      const thick = float(THIN).mul(K0.w.mul(0.6).add(0.4)).mul(clear);
      p.assign(at.add(along.mul(v.x).mul(wide)).add(up.mul(v.y).mul(high)).add(out.mul(v.z.mul(thick).add(thick.mul(0.4)))).mul(there));
      vD.assign(spin(un.q, along.mul(N0.x).add(up.mul(N0.y)).add(out.mul(N0.z))));
      vU.assign(vec4(v.x, v.y, S.select(N0.z.greaterThan(0.5), 0, S.select(N0.z.lessThan(-0.5), 2, 1)), 1));
      vX.assign(vec4(spin(un.q, along), T0.w));
      vY.assign(vec4(spin(un.q, up), g));
      vL.assign(vec4(lit, hot, of(un.bandA, K0.x).w, K0.w));
      vC.assign(of(un.colours, K0.x).xyz);
      p.assign(spin(un.q, p).mul(un.r).add(blown(K0.y, g)));
    }).Else(() => { p.assign(spin(un.q, p).mul(un.r)); });
    p.assign(rounded(p).add(un.at));
    vP.assign(p);
    return p;
  });

  const LUMA = vec3(0.3, 0.55, 0.15);
  const seen = skySeen(S, env, 24, 0.7);
  const power = (v, k) => pow(max(v, 0), k);
  /** What a mirror that looks toward `n` has of the two lights: the hard one, large and white, with a dim round about it; the thin one from behind. */
  const lights = (vd, n) => {
    const r = S.reflect(vd, n).toVar();
    const k = dot(r, un.key).toVar();
    const b = dot(r, un.rim).toVar();
    const main = sst(0.94, 0.985, k).mul(1.9).add(power(k, 30).mul(0.35)).add(power(k, 6).mul(0.04));
    const thin = sst(0.9, 0.985, b).mul(1.1).add(power(b, 12).mul(0.1));
    return vec2(main, thin);
  };
  const painted = Fn(() => {
    const V = vP.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const px = dist.mul(PX).toVar();
    const n = vec3(0, 1, 0).toVar();
    const along = vec3(1, 0, 0).toVar();
    const up = vec3(0, 1, 0).toVar();
    const spot = vec2(0).toVar(); // the place on the mirror, -1 to 1
    const half = vec2(1).toVar(); // half its size, metres
    const heat = vec4(0).toVar(); // how alight, how white, its band's landing; what the place where it meets its neighbour has of it
    const c = vec3(1).toVar();
    const luck = float(0).toVar();
    const face = float(0).toVar();
    const walk = float(0).toVar(); // whether its sixteenth plays
    const bare = float(0).toVar(); // 1 where the mirror has left the skin
    const smoothN = vec3(0, 1, 0).toVar();
    If(vU.w.lessThan(0.5), () => {
      // the skin
      const d = normalize(vD).toVar();
      const lat = S.asin(S.clamp(d.y, -1, 1)).div(Math.PI).add(0.5).mul(BALL.rows).toVar();
      const row = min(floor(lat), BALL.rows - 1).toVar();
      const lie0 = of(rows, row).toVar();
      const lon = fract(S.atan(d.z, d.x).div(TAU).add(lie0.z)).mul(lie0.y).toVar();
      const col = floor(lon).toVar();
      const round = fract(col.add(0.5).div(lie0.y).sub(lie0.z)).toVar();
      const a = round.mul(TAU).toVar();
      luck.assign(lib.h11(row.mul(7.13).add(col.mul(1.37)).add(5.1)));
      // the place that plays goes round as a thin line, from pole to pole
      walk.assign(exp(fract(un.head.div(BALL.steps).sub(round.mul(BALL.times))).mul(-36)).mul(sst(1.35, 0.9, abs(lie0.x))));
      If(lie0.w.greaterThan(-0.5), () => {
        const band = floor(lie0.w).toVar();
        const B0 = of(bandB, band).toVar();
        const A0 = of(un.bandA, band).toVar();
        const f = fract(B0.z.sub(a).mul(B0.w).div(TAU)).toVar();
        bare.assign(S.step(0.003, offOf(A0.x, f)));
        const beat = fract(round.mul(BALL.times)).mul(BALL.steps).toVar();
        const sign0 = of(signs, dot(of(voices, band), vec4(0, 4, 8, 12)).add(fract(lie0.w).mul(8))).element(int(fract(beat).mul(4))).mul(dot(of(voices, band), vec4(1))).toVar();
        const [lit, hot] = heard(band, floor(beat)).map((x) => x.mul(sign0));
        heat.assign(vec4(lit, hot, A0.w, 1));
        c.assign(of(un.colours, band).xyz);
      });
      const askew = vec2(lib.h11(luck.mul(57.3).add(col)), lib.h11(luck.mul(91.7).add(row))).sub(0.5).mul(0.11).toVar();
      const [a1, b1] = [a.add(askew.x).toVar(), lie0.x.add(askew.y).toVar()];
      n.assign(spin(un.q, vec3(cos(b1).mul(cos(a1)), sin(b1), cos(b1).mul(sin(a1)))));
      along.assign(spin(un.q, vec3(sin(a).negate(), 0, cos(a))));
      up.assign(spin(un.q, vec3(cos(a).mul(sin(lie0.x)).negate(), cos(lie0.x), sin(a).mul(sin(lie0.x)).negate())));
      smoothN.assign(spin(un.q, d));
      spot.assign(vec2(fract(lon), fract(lat)).mul(2).sub(1));
      half.assign(vec2(cos(lie0.x).mul(Math.PI).div(lie0.y), Math.PI / BALL.rows / 2).mul(un.r));
    }).Else(() => {
      n.assign(normalize(vD));
      smoothN.assign(n);
      along.assign(vX.xyz);
      up.assign(vY.xyz);
      luck.assign(vX.w);
      spot.assign(vU.xy);
      half.assign(vec2(HALF).mul(un.r).mul(vL.w));
      heat.assign(vec4(vL.xyz, 0));
      c.assign(vC);
      face.assign(vU.z);
    });
    const nv = max(dot(smoothN, vd.negate()), 0.05).toVar();
    const pixel = px.div(max(nv, 0.3)).toVar();
    const whole = sst(1.3, 3, half.y.mul(2).div(pixel)).toVar();
    n.assign(normalize(mix(smoothN, n.add(along.mul(spot.x).add(up.mul(spot.y)).mul(vU.w.mul(0.1).add(0.045))), whole))); // (a mirror is a little round itself)
    // its edge is ground down all round: the thin line there looks another way, and has the light when the mirror has not
    const off = half.sub(abs(spot).mul(half)).toVar(); // metres to its edges
    const edge = min(off.x, off.y).toVar();
    const gap = half.y.mul(0.07).mul(heat.w.max(vU.w.oneMinus())).toVar();
    const ground = max(half.y.mul(0.17), pixel.mul(0.8)).toVar();
    const line = sst(gap.add(ground), gap.add(ground.mul(0.35)), edge).mul(whole).mul(S.step(face, 0.5)).toVar();
    const way = S.select(off.x.lessThan(off.y), along.mul(S.sign(spot.x)), up.mul(S.sign(spot.y)));
    const nb = normalize(n.add(way.mul(0.55))).toVar();
    const flat = lights(vd, n).toVar();
    const bent = lights(vd, nb).toVar();
    const two = mix(flat, bent.mul(0.9), line).toVar();
    two.y.mulAssign(mix(sst(0.55, 0.15, nv), 1, vU.w)); // (on the ball itself only along its edge)
    two.x.mulAssign(luck.mul(0.7).add(0.55));
    const day = mix(vec3(1), env.sunC.div(max(dot(env.sunC, LUMA), 0.05)), 0.3).toVar(); // the hard light has a little of the sun's colour
    const behind = mix(vec3(1), c, 0.7).toVar();
    // what is round it, dim: the sky over it, the ground under it
    const r = S.reflect(vd, n).toVar();
    const patch = sh.nd2(vec2(r.x.mul(2.6).sub(r.z.mul(1.9)), r.y.mul(2.4).add(r.x.mul(0.7)))).x.toVar();
    const round = mix(env.albT.mul(0.3), seen(r), sst(-0.2, 0.15, r.y)).mul(sst(0.3, 0.75, patch).mul(0.9).add(0.1)).mul(luck.mul(0.8).add(0.4)).toVar();
    const turned = sst(-0.25, 0.75, dot(smoothN, un.key)).mul(0.9).add(0.1).toVar(); // (away from the light it is nearly black)
    // (a plate has the hard light over the whole of it the more it is turned that way, so a band is bright on one side and dark on the other)
    const plain = max(dot(n, un.key), 0).toVar();
    const col = round.mul(mix(luck.mul(luck).mul(0.13).add(0.025), 0.42, vU.w)).mul(turned).add(day.mul(plain.mul(plain).mul(plain).mul(0.2).mul(vU.w)))
      .add(day.mul(two.x)).add(behind.mul(two.y)).mul(un.light).toVar();
    // the side of a plate: dark metal that only shines where the light meets it
    If(face.greaterThan(0.5).and(face.lessThan(1.5)), () => {
      const k = max(dot(n, un.key), 0).toVar();
      col.assign(day.mul(k.mul(k).mul(0.85)).add(two.y.mul(behind).mul(0.5)).add(round.mul(0.05)).mul(un.light));
    });
    // its own light: white as it is struck, its voice's colour after that, fullest in its middle, and bright in the ground edge
    const lum = dot(c, LUMA).toVar();
    const deep = max(abs(spot.x), abs(spot.y)).toVar();
    const body = deep.mul(deep).mul(-0.75).add(1.22).add(line.mul(0.55)).toVar();
    const lit = heat.x.mul(heat.x.mul(0.5).add(0.5)).mul(luck.mul(0.7).add(0.65)).toVar(); // (no two mirrors give it back alike)
    const front = S.select(face.greaterThan(0.5).and(face.lessThan(1.5)), 0.7, 1).toVar();
    const rich = max(c.sub(min(min(c.x, c.y), c.z).mul(0.55)), 0).toVar(); // (its colour without the grey in it)
    // (off the ball each band glows in its colour, so that it is one band)
    const own = rich.mul(lit.mul(4.2).add(vU.w.mul(0.09))).add(mix(rich, vec3(1), 0.75).mul(heat.y).mul(5)).add(vec3(walk.mul(line.mul(2.4).add(0.07))))
      .add(mix(rich, vec3(1), 0.4).mul(heat.z).mul(un.flash.mul(-0.8).add(1)).mul(1.2)).toVar();
    // the whole ball's flash: white first, then every mirror in one of the scene's colours
    const other = of(un.colours, floor(luck.mul(BANDS - 0.01))).xyz;
    const spark = fract(luck.mul(13.7)).toVar();
    own.addAssign(mix(other.mul(1.7), vec3(1.1), sst(0.6, 1, un.flash).mul(0.22)).mul(un.flash).mul(spark.mul(spark).mul(1.15).add(0.2)));
    col.addAssign(own.mul(body).mul(front));
    // the joint between two of them, as far as the picture can show it
    const joint = sst(gap.add(pixel.mul(0.7)), gap.mul(0.5), edge).mul(min(gap.mul(2.4).div(pixel), 1)).mul(whole).mul(vU.w.oneMinus()).toVar();
    col.mulAssign(joint.mul(0.96).oneMinus());
    // where one has left there is a hole in a dark frame, with walls as deep as a mirror is high, and through it one sees the light inside the ball: fullest in its middle, brighter as the song rises
    // and where the voice strikes
    If(bare.greaterThan(0.5), () => {
      const look = vec2(dot(vd, along), dot(vd, up)).div(nv.max(0.2)).mul(half.y.mul(1.5)).div(half).toVar();
      const ends = S.sign(look).mul(BORE).sub(spot).div(S.select(abs(look).lessThan(1e-3), vec2(1e-3), look)).toVar();
      const deepest = S.saturate(min(ends.x, ends.y)).toVar(); // how far down the look goes before it meets a wall, 1 where it meets none
      const inner = max(dot(smoothN, vd.negate()), 0).toVar();
      const core = inner.mul(inner).mul(inner).toVar();
      const fire = un.rise.mul(0.6).add(0.08).add(heat.x.mul(2.6)).add(walk.mul(0.7)).add(un.flash.mul(2)).toVar();
      const glow = rich.mul(core.mul(1.25).add(0.14)).add(vec3(core.mul(core).mul(0.22))).mul(fire).toVar();
      const wide = pixel.div(half.y).toVar();
      const frame = sst(float(BORE).sub(wide.mul(0.7)), float(BORE).add(wide.mul(0.7)), deep).toVar();
      const hole = mix(glow.mul(deepest.mul(deepest).mul(0.7).add(0.06)), glow, S.step(0.999, deepest));
      const metal = round.mul(0.05).mul(turned).add(day.mul(two.x).mul(0.55)).add(behind.mul(two.y).mul(0.6)).mul(un.light).add(glow.mul(0.03));
      col.assign(mix(mix(glow.mul(0.5), hole, whole), metal, mix(0.3, frame, whole)));
    });
    // (the place's haze lies thinner on it than on the land: its dark is to stay dark)
    const veiled = mix(env.horC.mul(0.55), col, exp(dist.mul(THICK).mul(HAZE).negate())).toVar();
    If(OPEN.greaterThan(0.5), () => { veiled.assign(sh.fog(col, V.mul(HAZE), dist.mul(HAZE), vP.y, float(0))); });
    return vec4(lib.frost(veiled, u.frost).mul(u.fade).add(lum.mul(0)), 1);
  });

  const material = new T.MeshBasicNodeMaterial();
  material.name = 'arc-ball';
  material.positionNode = laid();
  material.colorNode = painted();
  const ball = new T.Mesh(bodyOf(T), material);
  ball.name = 'arc-ball';
  ball.renderOrder = -0.6; // (before the body inside it, which it hides)

  // ------------------------------------------------------------------ the glints
  const gQ = varyingProperty('vec4', 'glQ'); // the place on the disc; its colours' way apart
  const gC = varyingProperty('vec4', 'glC'); // its light; how soft its edge is
  const strewn = Fn(() => {
    const T0 = attribute('bT', 'vec4');
    const K0 = attribute('bK', 'vec4');
    const { p, out, g } = fly(T0, K0, float(0));
    const at = rounded(spin(un.q, p).mul(un.r).add(blown(K0.y, g))).add(un.at).toVar();
    const V = at.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const px = dist.mul(PX).toVar();
    // how far out of focus: as wide as what the lens makes of a point there
    const blur = abs(un.focus.div(dist).sub(1)).mul(0.016).div(PX).toVar();
    const size = blur.add(1.3).toVar();
    const side = normalize(cross(vd, vec3(0, 1, 0)).add(vec3(1e-5, 0, 0))).toVar();
    const over = cross(side, vd).toVar();
    const c = of(un.colours, K0.x).xyz.toVar();
    const [lit, hot] = heard(K0.x, attribute('bS', 'float'));
    const n = spin(un.q, out).toVar();
    const shine = lights(vd, n).toVar();
    const near = sst(1.5, 5, dist);
    const k = shine.x.mul(0.5).add(shine.y.mul(0.5)).add(sst(0.55, 1, fract(T0.w.mul(7.7))).mul(0.45)).add(0.05).toVar();
    const light = mix(vec3(1), c, 0.5).mul(k).add(c.mul(lit.mul(0.7).add(of(un.bandA, K0.x).w.mul(0.8)))).add(hot.mul(0.6)).toVar();
    const there = sst(0.3, 0.95, g).mul(near).mul(un.light).mul(un.come);
    const p0 = at.add(side.mul(positionGeometry.x).add(over.mul(positionGeometry.y)).mul(size).mul(px)).toVar();
    const clip = S.cameraProjectionMatrix.mul(S.cameraViewMatrix).mul(vec4(at, 1)).toVar();
    const from = clip.xy.div(max(clip.w, 0.01)).toVar(); // (from the middle of the picture)
    gQ.assign(vec4(positionGeometry.xy, from.mul(length(from)).mul(0.17)));
    gC.assign(vec4(light.mul(there).mul(float(5).div(size.mul(0.4).add(4))).mul(exp(dist.mul(THICK).negate())).mul(u.fade), float(1.5).div(size)));
    return S.select(there.greaterThan(0.01), p0, un.at);
  });
  const discs = new T.MeshBasicNodeMaterial();
  discs.name = 'arc-glints';
  discs.transparent = true;
  discs.depthWrite = false;
  discs.blending = T.AdditiveBlending;
  discs.positionNode = strewn();
  discs.colorNode = Fn(() => {
    const disc = (q) => { const r = length(q).toVar(); return sst(1, max(gC.w.oneMinus(), 0), r.mul(1.18)).mul(sst(0.45, 0.95, r.mul(1.18)).mul(0.5).add(0.6)); };
    const q = gQ.xy;
    return vec4(gC.xyz.mul(vec3(disc(q.sub(gQ.zw)), disc(q), disc(q.add(gQ.zw)))), 1);
  })();
  const glints = new T.Mesh(discsOf(T), discs);
  glints.name = 'arc-glints';
  glints.renderOrder = 3;
  for (const mesh of [ball, glints]) { mesh.frustumCulled = false; mesh.count = 0; }

  const c0 = new T.Color();
  /** The colours of the bands: each voice has one of the scene's, the bass what lies between two of them. */
  function dye(colours) {
    const [a, b, c] = colours;
    const list = [b, null, a, b, c, c];
    list.forEach((x, i) => {
      if (x) c0.copy(x); else c0.copy(a).lerp(b, 0.5);
      un.colours.array[i].set(c0.r, c0.g, c0.b, 1);
    });
  }
  let there = false;
  return {
    meshes: [ball, glints], play, uniforms: un,
    get count() { return ball.count; },
    begin() { there = false; },
    put(o) {
      there = true;
      un.at.value.set(o.x, o.y, o.z);
      un.r.value = o.r;
      un.q.value.set(o.q[0], o.q[1], o.q[2], o.q[3]);
      un.come.value = o.come;
      un.time.value = o.time;
      un.light.value = o.light;
      un.key.value.set(...o.key);
      un.rim.value.set(...o.rim);
      un.wind.value.set(...o.wind);
      un.lens.value.set(...o.lens);
      un.look.value.copy(un.at.value).sub(ctx.camera.position).normalize();
      un.focus.value = o.focus;
      un.head.value = play.head;
      un.flash.value = play.flash;
      un.rise.value = play.rise;
      un.loose.value = play.loose;
      for (let s = 0; s < BALL.steps; s++) { un.steps.array[s].fromArray(play.level, s * 4); un.hots.array[s].fromArray(play.hot, s * 4); }
      for (let b = 0; b < BANDS; b++) un.bandA.array[b].set(play.lift[b], play.turned[b], play.out[b], play.bang[b]);
      dye(o.colours);
    },
    end() { ball.count = there ? 1 : 0; glints.count = there && play.lift.some((x) => x > 0.01) ? 1 : 0; },
    dispose() { for (const mesh of [ball, glints]) { mesh.geometry.dispose(); mesh.material.dispose(); } },
  };
}
