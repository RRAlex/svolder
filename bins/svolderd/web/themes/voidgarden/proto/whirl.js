/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The whirlpool (`land:whirl`): the whole country turns down into one slow funnel and the flight circles in. Black rock is
// dragged round in long bent ribs, dark water runs between them with foam drawn out along the turn, and far down in the
// throat there is a light that lamps the walls from below. Lanterns ride round on the water, which is what tells its size.
//
// The funnel looks the same at every scale (all its shapes are drawn in the turn and the logarithm of the distance), so
// flying in is the same picture growing: the middle stays `RC` from the camera at the bearing `BEAR`, and the ground turns
// and grows past by the distance flown. It never arrives and never repeats, for its noise goes on for ever inward.
//
// It plays the song (./score.js, ./act-row.js). What it is at a moment is one row of numbers, its pose (`POSE`), and every part of the song has one:
//   groove   the funnel; each kick is a ring wall of water that runs from your feet down the throat, a snare tips half of the lanterns
//   build    the water turns faster and sinks deeper, the day goes, and the light in the throat shrinks to one burning point
//   breath   the turning stops
//   drop     the throat comes up: the water stands as a mountain with the light on top and the flight goes round it; then act by act a wheel of
//            standing arms, terraces, a crown, the deep throat with a pillar of light, and the mountain again
//   break    the water lies flat and dark, nearly still, and the lanterns lift off it, one close by
// The flight's own ring (`l` = 0) is at the same height in all of them, so nothing comes up under the camera.
//
// It has four builds (./whirl-forms.js), of which a visit shows two: the funnel, the waterspout, the rings of rocks and the pair of whirls. All of them play the
// same acts, each as it can: `asBuilt` bends the pose to the builds that are there.

import { createPoses } from './act-row.js';
import { hazeOf } from './finish.js';
import { hash2, noise2 } from './noise.js';
import { rocksOf, spoutOf, unlike, wallOf } from './whirl-bodies.js';
import { BEAR, BENT, BUILDS, RC, ROCKS, TWIN, headingAt, planOf, ridgeAt, gatesAt, ringsAt, rockNear, sharesOf, sizeOf } from './whirl-forms.js';
import { noiseOf } from '../tsl/lib.js';
import { ease, mod, sst } from '../num.js';

export { RC };
/** How high the stone's ribs stand, a share of the distance from the middle. */
const RIB = 0.05;
/** The walls: `TOP` over the level of the flight's own ring far out, falling as `(RC / r) ** POW`. */
const TOP = 15;
const POW = 0.92;
const DEEP = 0.2;
/** The mountain's height, about; how far out from the flight's ring the acts' own shapes begin and are whole (logarithms). */
const PEAK = 60;
const NEAR = Object.freeze([-0.14, -0.5]);
/** The terraces: how many to one step of the logarithm. The crown: its ring's place and width, its height, its points. */
const STAIRS = 2.3;
const RISER = 0.76;
const CROWN = Object.freeze({ at: -0.98, wide: 0.17, high: 33, points: 12 });
/** The wheel's arms: how many, how far they wind in, how thin they are, and where they stand: highest half way in, so that the near ones hide none behind them. */
const ARMS = Object.freeze({ count: 6, wind: 4.2, thin: 4.5, at: -0.92, wide: 0.42, high: 40 });

/** What the whirlpool is at a moment. `over` 1 the funnel (more: deeper), 0 flat, -1 the mountain; `arms`, `stairs`, `crown` how much of the
 * standing arms, terraces and crown there is; `tight` how fast the throat's light dies with the distance from it, `glow` its strength; `beam` the
 * pillar of light; `day` the light of the sky; `calm` still water; `lift` the lanterns off it and `lamps` their light; `look` the level the view
 * is measured from; `spin` and `flow` how fast the water turns (radians a second) and runs inward by itself; `surge` how much of that comes on the beat;
 * `bear` the bearing of the middle, in a drop from where the camera looks when the act lands: what stands there is in every picture, a phone's too;
 * `other` how deep the second whirl of a pair is, as `over`. */
export const POSE = Object.freeze(['over', 'arms', 'stairs', 'crown', 'tight', 'glow', 'beam', 'day', 'calm', 'lift', 'lamps', 'look', 'spin', 'flow', 'surge', 'bear', 'other']);
const pose = (o) => Float64Array.from(POSE, (k) => ({ ...TODAY, ...o })[k]);
const TODAY = Object.freeze({
  over: 1, arms: 0, stairs: 0, crown: 0, tight: 0.085, glow: 1, beam: 0, day: 1, calm: 0, lift: 0, lamps: 1, look: -13, spin: 0, flow: 0, surge: 0, bear: BEAR, other: 1,
});
export const PARTS = Object.freeze({
  quiet: pose({}),
  groove: pose({ glow: 1.1, spin: 0.1, flow: 0.05, surge: 0.8 }),
  build: pose({ over: 1.75, tight: 0.42, glow: 6, beam: 0.5, day: 0.42, lamps: 0.35, look: -19, spin: 0.95, flow: 0.55, bear: 0.36, other: 1.75 }),
  rest: pose({ over: 0.16, tight: 0.05, glow: 0.35, day: 0.62, calm: 1, lift: 1, lamps: 1.7, look: 3, spin: 0.012, other: 0.16 }),
});
export const FORMS = Object.freeze({
  mountain: pose({ over: -1, arms: 0.05, tight: 0.03, glow: 2.4, beam: 1, day: 1, lamps: 1.5, look: 33, spin: -0.4, flow: -0.4, surge: 1, bear: 0.17, other: 1.2 }),
  wheel: pose({ over: 0.5, arms: 1, tight: 0.022, glow: 2.2, beam: 0.25, day: 1, look: 4, spin: 0.5, surge: 1, bear: 0.22, other: -0.5 }),
  terraces: pose({ over: -0.46, stairs: 1, tight: 0.018, glow: 2.2, beam: 0.35, day: 0.9, lamps: 1.5, look: 15, spin: 0.16, surge: 1, bear: 0.2 }),
  crown: pose({ over: 0.35, crown: 1, tight: 0.034, glow: 4, beam: 0.6, day: 0.8, look: 8, spin: 0.35, surge: 1, bear: 0.22, other: -0.8 }),
  throat: pose({ over: 1.6, tight: 0.05, glow: 3.4, beam: 2, day: 0.42, look: -8, spin: 0.9, flow: 0.6, surge: 1, bear: 0.26, other: -0.9 }),
});
const K = Object.fromEntries(POSE.map((k, i) => [k, i]));
/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  mountain: { climb: 1, loud: 1 }, // a melody that rises, loud: the water stands up
  wheel: { dense: 1, tempo: 1 }, // many hits, and quick: the arms go round
  terraces: { tune: 1, kick: 0 }, // a clear tune, and a snare that leads: step by step
  crown: { bright: 1, hats: 1 }, // bright and full of hats: many points
  throat: { bass: 1, bright: 0 }, // heavy and dark: deep down
});

/** The level of the water at the logarithm `L`, without its rock and swell, as the camera's own ring has it 0. */
const funnel = (L) => TOP - TOP * Math.exp(-L * POW);
const mount = (L) => { const h = TOP * (Math.exp(-Math.min(L, 0) * POW) - 1); return PEAK * (1 - Math.exp(-h / PEAK)); };
const stair = (L) => { const x = L * STAIRS; return (Math.floor(x) + sst(RISER, 1, x - Math.floor(x))) / STAIRS; };
/** The level at `L` in the pose `p`. */
export const levelOf = (p, L) => {
  const over = p[K.over];
  const l = L + (stair(L) - L) * p[K.stairs] * sst(NEAR[0], NEAR[1], L);
  if (l > 0) return funnel(l) * Math.min(1, Math.max(0.15, over));
  return over > 0 ? funnel(l) * over : mount(l) * -over;
};
/** The level of a pair's second whirl at its own logarithm `L`. */
export const secondOf = (p, L) => { const over = p[K.other]; return L > 0 ? funnel(L) * Math.min(1, Math.max(0.15, over)) : over > 0 ? funnel(L) * over : mount(L) * -over; };
/** The most that stands on that level at `L`. */
export const standing = (p, L) => {
  return sst(NEAR[0], NEAR[1], L) * Math.max(0, p[K.arms]) * ARMS.high * Math.exp(-(((L - ARMS.at) / ARMS.wide) ** 2)) + p[K.crown] * CROWN.high * 1.5 * Math.exp(-(((L - CROWN.at) / CROWN.wide) ** 2)) + (p[K.stairs] > 0 ? p[K.stairs] * 4 * sst(NEAR[0], NEAR[1], L) : 0);
};

/** The pose `p` as the builds have it that are there, `shares` of each (./whirl-forms.js `BENT`). */
function asBuilt(p, P, shares, second) {
  p[K.other] = (p[K.other] > 0 ? 0.92 * p[K.other] * P.deep : 0.85 * p[K.other]) * P.second * second;
  for (const key of ['over', 'look', 'bear']) {
    let sum = 0;
    for (let i = 0; i < shares.length; i++) if (shares[i] > 0) sum += shares[i] * BENT[key][i](p[K[key]], P);
    p[K[key]] = sum;
  }
}

/** What the whirlpool plays: `{ pose, spin, flow, lifted, acts, step(song, view, P, second) }`: `spin` and `flow` what the water has turned and run in by itself,
 * `lifted` how far the lanterns are off it. `view` is the bearing the camera looks at, towards the side of the middle; `P` the visit's numbers with the `shares` of
 * its builds (none: the funnel as it is written here), `second` how big the second whirl is for the change of the music. */
export function createPlay(seed, side) {
  const poses = createPoses({ seed, name: 'whirl', parts: PARTS, forms: FORMS, calls: CALLS, first: 'mountain', clocks: 4 });
  const { pose: now, acts } = poses;
  const self = { pose: now, spin: 0, flow: 0, lifted: 0, acts, step: null };
  let looks = 0;
  const run = (clock, dt, song) => {
    // on the beat the water is thrown on, then it runs out
    const f = song.pos - Math.floor(song.pos);
    const on = (1 + now[K.surge] * (2.6 * Math.exp(-f * 3.4) - 0.74)) * (1 - song.breath) * song.level;
    clock[0] += dt * side * now[K.spin] * on;
    clock[1] += dt * now[K.flow] * on;
    // the lanterns rise slowly, and are down again at once
    clock[2] += (now[K.lift] - clock[2]) * (1 - Math.exp(-dt / (now[K.lift] > clock[2] ? 1.8 : 0.5)));
    // the middle comes to where the camera looks, while an act comes and bursts; then it stands
    const moves = acts.drop < 1 ? 0 : acts.since > 0 ? Math.exp(-acts.since / 0.16) : acts.from === null ? 1 : acts.go;
    clock[3] += (looks - clock[3]) * (1 - Math.exp(-dt * 14 * moves));
    if (acts.drop < 1) clock[3] *= acts.drop > 0 ? Math.exp(-dt / 2) : 0;
  };
  // (the view takes a second to follow the hit: it is asked for more at first)
  const coming = (act) => { if (acts.from === null) act[K.look] += 62 * Math.exp(-acts.age / 0.5); };
  self.step = (song, view = 0, P = null, second = 1) => {
    looks = Math.min(0.7, Math.max(-0.7, view));
    poses.step(song, run, coming);
    // the light holds its breath too, as a spark
    now[K.glow] *= 1 - 0.3 * song.breath;
    now[K.day] *= 1 - 0.45 * song.breath;
    // and the view begins to look up to where the water will stand
    now[K.look] += 22 * song.breath;
    if (P) asBuilt(now, P, P.shares, second);
    now[K.bear] += acts.clock[3] * acts.drop * (P ? 1 - P.shares[2] : 1);
    self.spin = acts.clock[0];
    self.flow = acts.clock[1];
    self.lifted = acts.clock[2];
    return self;
  };
  return self;
}

/** Lattice noise that repeats after `per` cells of its first number. */
const ringOf = (per) => { const at = (ix, iy) => hash2(mod(ix, per), iy); return (x, y) => noise2(x, y, undefined, at); };
const [ring9, ring23] = [ringOf(9), ringOf(23)];
const TAU = Math.PI * 2;
/** The grid `a` with the corners and faces of `b` after its own, told by the third number of a corner: 0 `a`, 1 `b`. */
function withSecond(T, a, b) {
  const [pa, pb] = [a, b].map((g) => g.getAttribute('position'));
  const all = new Float32Array((pa.count + pb.count) * 3);
  for (let i = 0; i < pa.count; i++) all.set([pa.getX(i), pa.getY(i), 0], i * 3);
  for (let i = 0; i < pb.count; i++) all.set([pb.getX(i), pb.getY(i), 1], (pa.count + i) * 3);
  const Attribute = pa.constructor;
  a.setAttribute('position', new Attribute(all, 3));
  // (into a typed array: the two lists spread into a plain one took a frame and more)
  const [ia, ib] = [a.index.array, b.index.array];
  const faces = new Uint32Array(ia.length + ib.length);
  faces.set(ia);
  for (let i = 0; i < ib.length; i++) faces[ia.length + i] = ib[i] + pa.count;
  a.setIndex(new T.BufferAttribute(faces, 1));
}
/** Rock ribs at the turn `a` and the logarithm `l` of the funnel's own frame: 0 water to 1 their backs. */
const ribs = (P, a, l) => {
  const w = (a / TAU) * 5 + l * 1.15;
  const n = 0.65 * ring9((w / 5) * 9, l * 2.3 + P.off) + 0.35 * ring23((w / 5) * 23, l * 5.1 + P.off + 50);
  return sst(0.5, 0.78, n);
};

/** How much of the stone's ribs there is in each build, and how much higher the open water runs. */
const STONE = Object.freeze([1, 0, 0, 0]);
const RUNS = Object.freeze([1, 2.3, 1.5, 1]);
const mean = (P, of) => { let sum = 0; for (let i = 0; i < of.length; i++) sum += P.shares[i] * of[i]; return sum; };

/** How far on the camera's shots are told of what stands there. */
const SOON = Object.freeze([0, 7, 14, 21]);
/** The same for a camera this high, which is on its way up between the arches: every gate it comes to while it is up there. */
const HIGH = 34;
const LATER = Object.freeze(Array.from({ length: 13 }, (_, i) => i * 13));

export const land = {
  name: 'whirl',
  forms: BUILDS,
  lift: 15,
  /** (the flight stays under the arches' crowns) */
  roof: (P) => (P.forms?.includes('ring') ? 15 : null),
  /** The look goes down into the throat. */
  level: (P) => P.play.pose[K.look],
  plan: (seed, line, r, forms = null, mood = null) => {
    const P = planOf(r, forms, mood);
    P.shares = sharesOf(P, null);
    P.play = createPlay(seed, P.side);
    asBuilt(P.play.pose, P, P.shares, 1);
    return P;
  },
  centre: (P, s, out = [0, 0]) => {
    const to = headingAt(P, s.z) + P.side * P.play.pose[K.bear];
    out[0] = P.line(s.z) + Math.sin(to) * RC;
    out[1] = s.z - Math.cos(to) * RC;
    return out;
  },
  /** The second whirl's middle, on the other side of the way. */
  twin: (P, s) => {
    const to = headingAt(P, s.z) + P.side * (P.play.pose[K.bear] - TWIN.bear * P.apart);
    return [P.line(s.z) + Math.sin(to) * RC * TWIN.far, s.z - Math.cos(to) * RC * TWIN.far];
  },
  /** Where the funnel's own frame stands: `[turn, growth]` for the distance flown and what the water moves by itself. */
  frame: (P, s, out = [0, 0]) => {
    out[0] = (P.side * s.z * Math.sin(BEAR)) / RC + P.play.spin;
    out[1] = (s.z * Math.cos(BEAR)) / RC + P.play.flow;
    return out;
  },
  /** The flight asks for the ground ahead with no `detail`. It never comes to what stands in the middle, which goes on before it: such places
   * are told as they will be when it is there, at its own ring's level. */
  height(P, s, x, z, detail) {
    const [cx, cz] = land.centre(P, s);
    const [turn, grow] = land.frame(P, s);
    const r = Math.max(Math.hypot(x - cx, z - cz), 6);
    const l = Math.log(r / RC);
    const p = P.play.pose;
    const rock = ribs(P, Math.atan2(z - cz, x - cx) + turn, l + grow);
    // (water that turns fast brings the next rib at once: the flight keeps over the highest)
    const fast = Math.min(1, Math.abs(p[K.spin]) * 1.6);
    const first = levelOf(p, l);
    let h = first + standing(p, l);
    const pair = P.shares[3];
    if (pair > 0) {
      const [mx, mz] = land.twin(P, s);
      const r2 = Math.max(Math.hypot(x - mx, z - mz), 6);
      const ridge = ridgeAt(r, r2, pair);
      if (r2 < r * pair * TWIN.far) h = secondOf(p, Math.log(r2 / (RC * TWIN.far)));
      h += (Math.max(first, TWIN.ridge) + TWIN.crest * pair - h) * ridge;
      // (the flight keeps higher here, to look down into both)
      if (detail === undefined) h += 7 * pair;
    }
    if (detail === undefined && h > 2) h += (2 - h) * sst(20, 36, s.z - z);
    return Math.max(-60, h + r * RIB * (rock + (1 - rock) * fast) * mean(P, STONE) + 1.4 + (mean(P, RUNS) - 1) * 1.1);
  },
  solid: (P, s, x, y, z) => P.shares[2] > 0 && rockNear(P, s, x, y, z, land.centre(P, s), 0, (l) => levelOf(P.play.pose, l), P.shares[2]),
  /** (a shot that moves in on the middle comes to what stands there; one gives way slowly: it is told what will stand where it is a little further on) */
  blocked: (P, s, x, y, z) => (s.z - z > 10 && y < land.height(P, s, x, z, 1) + 9) || (P.shares[2] > 0 && (y > HIGH ? LATER : SOON).some((d) => {
    const then = { ...s, z: s.z - d };
    return rockNear(P, then, x + P.line(then.z) - P.line(s.z), y, z - d, land.centre(P, then), 3, (l) => levelOf(P.play.pose, l));
  })),
  build(kit, P) {
    const {
      S, T, U, sh, sst: sstN, nodes,
    } = kit;
    const {
      Fn, float, vec2, vec3, uniform, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, abs, fract, cross, clamp, If, cameraPosition,
    } = S;
    const has = (name) => (P.forms ? P.forms.includes(name) : name === 'funnel');
    const [SPUN, STONY, TWO] = [has('spout'), has('ring'), has('pair')];
    // the middle: its place, what its water has turned, the bearing of the way from it; the same of a pair's second, whose turns are counted the other way
    // round; how far each has grown
    const mid = uniform(new T.Vector4());
    const mid2 = uniform(new T.Vector4(0, 0, 0, 0));
    const grow = uniform(new T.Vector2());
    const middle = vec3(mid.x, 0, mid.y);
    // the share of each build; how much stone there is, how high the open water runs, how deep the second whirl is, how big the build that comes; how far
    // the rings of rocks have come
    const W = uniform(new T.Vector4(1, 0, 0, 0));
    const B0 = uniform(new T.Vector4(1, 1, 1, 1));
    const from = uniform(0);
    const gates = uniform(new T.Vector2(1e6, 1e6)); // (which gates come up, which stand on)
    const nth = TWO ? positionGeometry.z : float(0);
    const of = (a, b, k) => (TWO ? mix(a, b, k) : a);
    // the pose, and the rings that run through the water: where each is (a logarithm), how strong, how wide, how much light it carries
    const A0 = uniform(new T.Vector4(1, 0, 0, 0)); // over, arms, stairs, crown
    const A1 = uniform(new T.Vector4(0.085, 1, 0, 1)); // tight, glow, beam, day
    const A2 = uniform(new T.Vector3(0, 0, 1)); // calm, lift, lamps
    const RINGS = 4;
    const rings = S.uniformArray(Array.from({ length: RINGS }, () => new T.Vector4(-9, 0, 26, 0)), 'vec4');
    const off = U.seed;
    /** `ringOf` in the shading, with its slope: `ringN(place, per)` is `vec3(value, d/dx, d/dy)`. */
    const ringN = noiseOf(S, (x, y, per) => nodes.lattice(x.sub(floor(x.div(per)).mul(per)), y));
    const ribN = Fn(([a, l]) => {
      const w = a.div(TAU).mul(5).add(l.mul(1.15)).toVar();
      const n = ringN(vec2(w.mul(9 / 5), l.mul(2.3).add(off)), float(9)).x.mul(0.65).add(ringN(vec2(w.mul(23 / 5), l.mul(5.1).add(off).add(50)), float(23)).x.mul(0.35));
      return sstN(0.5, 0.78, n);
    });
    const pulseAt = (l) => {
      let sum = vec2(0);
      for (let i = 0; i < RINGS; i++) {
        const e = rings.element(i);
        const d = l.sub(e.x).toVar();
        sum = sum.add(exp(d.mul(d).mul(e.z.negate())).mul(e.yw));
      }
      return sum;
    };
    const inward = (l) => sstN(NEAR[0], NEAR[1], l);
    /** The water's level at `l` in the pose, without rock and swell: `levelOf`; `over` how deep, `steps` how much of it is terraces. */
    const levelIn = (l0, over, steps) => {
      const x = l0.mul(STAIRS).toVar();
      const st = floor(x).add(sstN(RISER, 1, fract(x))).div(STAIRS);
      const l = (steps ? mix(l0, st, steps.mul(inward(l0))) : l0).toVar();
      const e = exp(l.mul(-POW)).toVar();
      const bass = U.swing.mul(2.2);
      const fun = float(TOP).sub(e.mul(bass.add(TOP)));
      const up = float(PEAK).mul(float(1).sub(exp(max(e.sub(1), 0).mul(bass.add(TOP)).div(-PEAK))));
      return S.select(l.greaterThan(0), fun.mul(clamp(over, 0.15, 1)), S.select(over.greaterThan(0), fun.mul(over), up.mul(over.negate())));
    };
    const level = (l) => levelIn(l, A0.x, A0.z);
    /** How the line where two whirls meet bends and shifts at a place, in units. */
    const shiftAt = (x, z) => kit.exact(vec2(x.mul(0.021).add(U.t.mul(0.05)), z.sub(U.cam.z).mul(0.021).add(P.off))).x.sub(0.5).mul(22).add(kit.exact(vec2(x.mul(0.083), z.sub(U.cam.z).mul(0.083).add(U.t.mul(0.2)))).x.sub(0.5).mul(6)).mul(sstN(0.3, 0.9, W.w));
    /** The level with a pair's second whirl, seen from the whirl `k` at its `l` and the place `x`, `z`, and how far that place is on its own side of the crest
     * between them, in units: `vec2(level, own)`. */
    const levelOfTwo = (l, k, x, z) => {
      const far = of(mid2, mid, k);
      const r = exp(l).toVar();
      const r2 = max(length(vec2(x, z).sub(far.xy)), 6).div(RC).div(mix(float(TWIN.far), float(1), k)).toVar();
      const l1 = mix(l, r2.log(), k);
      const l2 = mix(r2.log(), l, k).toVar();
      const first = mix(r, r2, k);
      // (they meet in a line that bends and shifts, both of them the same one)
      const own = mix(r2, r, k).sub(first.mul(W.w)).mul(RC).toVar();
      const one = level(l1).toVar();
      const h = mix(one, levelIn(l2, B0.z, null), k).toVar();
      // (only by the ridge is there anything of it to work out)
      If(abs(own).lessThan(TWIN.wide * 2.4 + 14), () => {
        own.addAssign(shiftAt(x, z));
        const d = own.div(TWIN.wide).toVar();
        const ridge = max(exp(d.mul(d).negate()).sub(0.004), 0).mul(sstN(0, 0.15, W.w)).toVar();
        // (what is thrown together there is broken water, no smooth back)
        const chop = kit.exact(vec2(x.mul(0.13), z.mul(0.13).add(U.t.mul(0.5)))).x.sub(0.5).mul(5).add(kit.exact(vec2(x.mul(0.41).add(9), z.mul(0.41).sub(U.t.mul(0.8)))).x.sub(0.5).mul(2.2));
        h.assign(mix(h, max(one, TWIN.ridge).add(W.w.mul(chop.add(TWIN.crest).mul(sstN(1.02, 0.7, first)))), ridge));
      });
      return vec2(h, own.mul(mix(float(1), float(-1), k)));
    };
    /** The wheel's standing arms at the turn and growth `w`, `G`: 0 between them, 1 on their crests; and how high they are at `l`. */
    const armAt = (w, G) => pow(sin(w.mul(TAU * ARMS.count).add(G.mul(ARMS.wind))).mul(0.5).add(0.5), ARMS.thin);
    const armHigh = (l) => { const d = l.sub(ARMS.at).div(ARMS.wide); return exp(d.mul(d).negate()).mul(ARMS.high); };
    /** The crown's wall, with its points. */
    const crownAt = (l, A) => {
      const d = l.sub(CROWN.at).div(CROWN.wide);
      const points = sin(A.mul(CROWN.points).add(sin(A.mul(3)).mul(0.8))).mul(0.5).add(0.5).toVar();
      const own = sin(A.mul(5).add(1.3)).mul(0.5).add(sin(A.mul(7)).mul(0.5)).mul(0.24).add(0.52);
      return exp(d.mul(d).negate()).mul(pow(points, 3.2).mul(own).add(sin(A.mul(2).add(0.6)).mul(0.05)).add(0.56));
    };
    /** The surface of the whirl `k` (0, 1 a pair's second) at the turn `a` and the logarithm `l` as seen from the camera, and how far that is on its own side of the
     * crest between two. */
    const placed = Fn(([a, l, k]) => {
      const M = of(mid, mid2, k).toVar();
      const size = of(float(RC), float(RC * TWIN.far), k);
      const r = exp(l).mul(size).toVar();
      const A = a.add(M.z).toVar();
      const G = l.add(of(grow.x, grow.y, k)).toVar();
      const aw = of(a, M.w.mul(2).sub(a), k).toVar();
      const [ca, sa] = [cos(aw).toVar(), sin(aw).toVar()];
      const lev = (TWO ? levelOfTwo(l, k, M.x.add(ca.mul(r)), M.y.add(sa.mul(r))) : vec2(level(l), 999)).toVar();
      // (towards the crest between two whirls each gives up what is its own, so both are the same water there)
      const mine = TWO ? mix(float(1), sstN(1, 26, lev.y), sstN(0, 0.15, W.w)).toVar() : float(1);
      // (stone is worked out where there is some)
      const rock = float(0).toVar();
      const crag = float(0).toVar();
      If(B0.x.greaterThan(0.001), () => {
        rock.assign(ribN(A, G).mul(float(1).sub(A2.x.mul(0.6))).mul(B0.x).mul(mine));
        If(rock.greaterThan(0), () => { crag.assign(ringN(vec2(A.div(TAU).mul(41).add(G.mul(7)), G.mul(13).add(off)), float(41)).x.sub(0.5).mul(rock).mul(0.7)); });
      });
      // the water's own long swell, arms that wind in
      const w = A.div(TAU).toVar();
      const swell = sin(w.mul(TAU * 7).add(G.mul(16)).sub(U.t.mul(0.55))).mul(0.5).add(sin(w.mul(TAU * 11).add(G.mul(29)).sub(U.t.mul(0.8)).add(rock.mul(2))).mul(0.3)).toVar();
      const still = float(1).sub(A2.x.mul(0.85));
      const stands = float(0).toVar();
      If(A0.y.add(A0.w).greaterThan(0.001), () => { stands.assign(armAt(w, G).mul(A0.y).mul(inward(l)).mul(armHigh(l)).add(crownAt(l, A).mul(A0.w).mul(CROWN.high)).mul(mine)); });
      const h = lev.x.add(stands).add(r.mul(rock.mul(RIB).add(crag.mul(0.04)).add(swell.mul(0.011).mul(B0.y).mul(mine).mul(float(1).sub(rock)).mul(still)).add(pulseAt(l).x.mul(0.05))));
      // the mountain closes over the throat
      const shut = r.mul(float(1).sub(clamp(of(A0.x, B0.z, k).negate(), 0, 1).mul(sstN(-2.2, -2.74, l))));
      return S.vec4(M.x.add(ca.mul(shut)), max(h, -170), M.y.add(sa.mul(shut)), lev.y);
    });
    const place = (a, l, k) => placed(a, l, k).xyz;
    /** How far the crest between two whirls is from the second's middle along `dir`, 0 where it never comes, and how squarely that way meets it (1 to 0). While it opens
     * the crest is a ring round it. */
    const crestFrom = (dir) => {
      const to = mid.xy.sub(mid2.xy).toVar();
      const D = length(to).toVar();
      const c = dot(dir, to).div(D).toVar();
      const q = max(W.w, 0.001).mul(TWIN.far).toVar();
      const q2 = q.mul(q).toVar();
      const b = q2.mul(D).mul(c).toVar();
      const e = b.mul(b).add(float(1).sub(q2).mul(q2).mul(D).mul(D)).toVar();
      const under = b.add(S.sqrt(max(e, 0))).toVar();
      return vec2(S.select(e.greaterThan(0).and(under.greaterThan(0.01)), q2.mul(D).mul(D).div(max(under, 0.01)), 0), S.sqrt(max(e, 0)).div(q.mul(D)));
    };
    /** How far out the second whirl reaches at the turn `a`: to that crest and a little over it. */
    const reach = (a) => {
      const aw = mid2.w.mul(2).sub(a);
      const far = crestFrom(vec2(cos(aw), sin(aw))).toVar();
      return S.select(far.x.greaterThan(0), far.x.add(W.w.mul(24).div(max(far.y, 0.08))).mul(1.012).div(RC * TWIN.far).log(), float(9));
    };
    /** The rocks' feet round a place at `a`, `l`: how near the next one is (1 at its foot, 0 away from it; more where the water runs against it), the wake of the water
     * that has run by one, and how much of the rock is seen through the water. */
    const feetAt = (a, l) => {
      const { step, slots, leg } = ROCKS;
      const own = (k, j, i) => nodes.lattice(k.mul(13).add(j.mul(101)).add(i * 7 + P.off), k.mul(31).add(j.mul(5)).add(i * 57 + 3));
      const k = S.round(l.add(from).div(step)).toVar();
      const at0 = k.mul(step).sub(from).toVar();
      const cell = TAU / slots;
      const turned = a.sub(mid.w).add(at0.mul(P.side * Math.tan(BEAR))).toVar();
      const near = float(0).toVar();
      const wake = float(0).toVar();
      const sunk = float(0).toVar();
      const out = exp(l.sub(at0)).toVar();
      for (const back of [0, 1]) {
        const slot = S.round(turned.div(cell)).sub(back * P.side).toVar();
        const j = slot.sub(floor(slot.div(slots)).mul(slots)).toVar();
        const gate = float(1).sub(min(j, 1)).toVar();
        const there = max(gate, S.step(own(k, j, 1), P.many)).mul(S.step(at0, ROCKS.out)).mul(sstN(-2.35, -1.7, at0)).toVar();
        const arch = max(gate, S.step(own(k, j, 2), 0.36));
        const wide = mix(mix(float(0.26), float(0.44), own(k, j, 5)), float(ROCKS.gate), gate).mul(0.5).mul(arch);
        const thick = mix(mix(float(0.7), float(1.15), own(k, j, 7)), float(1), gate).mul(leg).toVar();
        const off0 = turned.sub(slot.add(float(1).sub(gate).mul(own(k, j, 4).sub(0.5)).mul(0.34)).mul(cell)).toVar();
        // (a gate is straight and nearly as wide as its ring: its feet stand outside the round the water runs in)
        const px = sin(off0).mul(out).toVar();
        const pz = cos(off0).mul(out).sub(1).toVar();
        const psi = at0.mul(P.side * Math.tan(BEAR)).sub(P.side * BEAR).add(float(1).sub(gate).mul(own(k, j, 8).sub(0.5)).mul(0.9)).toVar();
        const across = px.mul(cos(psi)).sub(pz.mul(sin(psi))).toVar();
        const along = pz.mul(cos(psi)).add(px.mul(sin(psi))).toVar();
        const d = length(vec2(abs(across).sub(wide), along)).sub(thick.mul(1.45)).toVar();
        // (the water comes from the other side; each foot leaves a streak that widens)
        const down = off0.mul(out).mul(P.side).toVar();
        const against = sstN(0.05, -0.12, down).toVar();
        near.assign(max(near, sstN(against.mul(0.075).add(0.035), 0, d).mul(there)));
        sunk.assign(max(sunk, sstN(0.17, 0.01, d).mul(there)));
        const bow = wide.mul(cos(psi)).toVar();
        const lane = abs(abs(out.sub(1).sub(bow.mul(bow).mul(0.5))).sub(wide.mul(abs(sin(psi))))).div(down.max(0).mul(0.16).add(0.05)).toVar();
        wake.assign(max(wake, exp(lane.mul(lane).negate()).mul(sstN(-0.04, 0.12, down)).mul(exp(down.max(0).mul(-1.5))).mul(there)));
      }
      return vec3(near, wake, sunk).mul(W.z);
    };
    const STEP = 0.032;
    const step = TWO ? STEP * 2 : STEP; // (two whirls have a grid half as fine)
    const at = (v, by) => v.sub(fract(by.div(step)).mul(step));
    const ls = kit.rows([[-2.752, -1.024, 0.032], [-1.024, -0.352, 0.016], [-0.352, 0.352, 0.008], [0.352, 1.568, 0.016]]);
    const as = kit.rows([[-3.168, -1.056, 0.032], [-1.056, -0.352, 0.016], [-0.352, 0.352, 0.008], [0.352, 1.056, 0.016], [1.056, 3.136, 0.032]]);
    const own = of(mid, mid2, nth).toVar();
    // the camera's own bearing from the middle is the grid's finest part
    const a = at(positionGeometry.y, own.w.add(own.z)).add(own.w).toVar();
    const l0 = at(positionGeometry.x, of(grow.x, grow.y, nth)).toVar();
    const l = TWO ? mix(l0, min(l0, reach(a)), nth).toVar() : l0;
    const m = kit.material('whirl');
    const feet0 = STONY ? Fn(() => feetAt(a, l))().toVar() : null;
    const put = placed(a, l, nth).toVar();
    // (it runs up on the side of a rock it comes from, and falls away behind it)
    const p0 = STONY ? put.xyz.add(vec3(0, exp(l).mul(RC).mul(feet0.x.mul(0.03).sub(feet0.y.mul(0.008))), 0)).toVar() : put.xyz;
    const wp = varying(p0, 'wAt');
    const nv = varying(normalize(cross(place(a.add(0.012), l, nth).sub(put.xyz), place(a, l.add(0.012), nth).sub(put.xyz))).mul(of(float(1), float(-1), nth)), 'wN');
    // its own turn and logarithm, which whirl it is, and how far it is from the crest between two
    const q = varying(S.vec4(l, a, nth, put.w), 'wQ');
    const feet = STONY ? varying(feet0, 'wF') : vec3(0);
    const haze = hazeOf(kit, 'w').of(p0); // (the haze is worked out at the corners)
    m.positionNode = p0;
    // (the ribs are broad: the corners know them well enough)
    const ribs0 = varying(Fn(() => {
      const rock = float(0).toVar();
      If(B0.x.greaterThan(0.001), () => { rock.assign(ribN(a.add(of(mid.z, mid2.z, nth)), l.add(of(grow.x, grow.y, nth))).mul(B0.x)); });
      return rock;
    })(), 'wRibs');
    // (a stronger light than the funnel's own is held back where it is brightest, so the water keeps its threads)
    const glow = (r) => {
      const g = exp(max(r.sub(6), 0).mul(A1.x.negate())).mul(U.bass.mul(1.5).add(0.75)).mul(A1.y).toVar();
      return g.div(g.mul(clamp(A1.y.sub(1.2), 0, 1.2).mul(0.36)).add(1));
    };
    // (the second whirl has a light of the set's other colour)
    const second = TWO ? unlike(kit, 'w') : null;
    m.colorNode = Fn(() => {
      if (TWO) S.Discard(q.w.lessThan(-0.4).and(W.w.greaterThan(0.001)));
      const V = wp.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const near = sstN(85, 12, dist).toVar();
      const kn = TWO ? S.step(0.5, q.z).toVar() : float(0);
      const M = of(mid, mid2, kn).toVar();
      const over = of(A0.x, B0.z, kn).toVar();
      const A = q.y.add(M.z).toVar();
      const G = q.x.add(of(grow.x, grow.y, kn)).toVar();
      const r = exp(q.x).mul(RC).toVar();
      const w = A.div(TAU).toVar();
      const n0 = normalize(nv).toVar();
      const mine = TWO ? mix(float(1), sstN(1, 26, q.w), sstN(0, 0.15, W.w)).toVar() : float(1);
      const rock = ribs0.mul(mine).toVar();
      // (a mountain of water covers all but the highest of it)
      const under = clamp(over.negate(), 0, 1).mul(0.46).toVar();
      const stoneK = sstN(under.add(0.12), under.add(0.42), rock).mul(float(1).sub(A2.x.mul(0.85))).toVar();
      const aw = of(q.y, M.w.mul(2).sub(q.y), kn).toVar();
      const rad = vec3(cos(aw), 0, sin(aw)).toVar();
      const tan = vec3(sin(aw).negate(), 0, cos(aw)).mul(of(float(1), float(-1), kn)).toVar();
      // foam and current: threads drawn out along the turn, at two scales, always slipping past each other
      const e = w.mul(5).add(G.mul(1.15)).toVar();
      const t1 = ringN(vec2(e.mul(14 / 5).add(U.t.mul(0.05)), G.mul(24).add(off)), float(14)).toVar();
      // (threads finer than the picture's own points are left out, and not worked out)
      const wide = dist.mul(0.0017).div(r).mul(abs(dot(vd, rad)).div(max(abs(dot(vd, n0)), 0.05)).add(0.5)).toVar();
      const [in2, in3] = [sstN(0.75, 0.3, wide.mul(61)).toVar(), sstN(0.75, 0.3, wide.mul(143)).toVar()];
      const t2 = vec3(0.5, 0, 0).toVar();
      const t3 = vec3(0.5, 0, 0).toVar();
      If(in2.greaterThan(0), () => {
        t2.assign(mix(t2, ringN(vec2(e.mul(37 / 5).sub(U.t.mul(0.09)), G.mul(61).add(t1.x.mul(3))), float(37)), in2));
        If(in3.greaterThan(0), () => { t3.assign(mix(t3, ringN(vec2(e.mul(97 / 5), G.mul(143).add(t2.x.mul(2))), float(97)), in3)); });
      });
      // (the finest are only there close by)
      const t4 = vec3(0.5, 0, 0).toVar();
      If(near.greaterThan(0.12), () => { t4.assign(ringN(vec2(e.mul(251 / 5), G.mul(371).add(t3.x.mul(2))), float(251))); });
      const thread = t1.x.mul(0.45).add(t2.x.mul(0.35)).add(t3.x.mul(0.2)).add(t4.x.sub(0.5).mul(0.22).mul(near)).toVar();
      const shore = sstN(0, 0.12, rock).mul(sstN(0.4, 0.16, rock)).toVar();
      const lace = pow(max(float(1).sub(abs(thread.sub(0.5)).mul(11)), 0), 2);
      // broad arms of white that wind in: what the eye follows down
      const arms = sstN(0.35, 0.95, sin(w.mul(TAU * 4).add(G.mul(9)).add(t1.x.mul(2.4)))).mul(sstN(0.42, 0.56, thread)).toVar();
      const ring = pulseAt(q.x).toVar();
      // what stands: its crests are thin, the light comes through them, and white water runs off them
      // (what an act does not raise is not worked out)
      const wall = float(0).toVar();
      If(A0.w.greaterThan(0.001), () => { wall.assign(crownAt(q.x, A).mul(A0.w).mul(mine)); });
      const stood = sstN(0.12, 0.4, wall).toVar();
      const drawn = float(0).toVar();
      If(stood.greaterThan(0), () => {
        drawn.assign(ringN(vec2(w.mul(149).add(t1.x.mul(1.5)), wall.mul(2.4).sub(U.t.mul(0.7))), float(149)).x.mul(0.65).add(ringN(vec2(w.mul(389).add(t1.x.mul(3)), wall.mul(5).sub(U.t.mul(1.3))), float(389)).x.mul(0.35)));
      });
      const crest = float(0).toVar();
      If(A0.y.greaterThan(0.001), () => { crest.assign(armAt(w, G).mul(clamp(A0.y.mul(3), 0, 1)).mul(sstN(4, 22, armHigh(q.x))).mul(mine)); });
      const riser = float(0).toVar();
      If(A0.z.greaterThan(0.001), () => {
        const tread = fract(q.x.mul(STAIRS)).toVar();
        riser.assign(sstN(RISER - 0.1, RISER + 0.06, tread).mul(sstN(1.02, 0.97, tread).mul(0.4).add(0.6)).mul(A0.z).mul(inward(q.x)));
      });
      // of two whirls one has the light in it, the other is dark under its foam
      const lightK = TWO ? mix(float(1), mix(float(P.litFirst ? 2.1 : 0.06), float(P.litFirst ? 0.06 : 2.1), kn), sstN(0, 0.35, W.w)).toVar() : float(1);
      const churn = vec3(0.5, 0, 0).toVar();
      const boil = float(0).toVar();
      const thin = float(0).toVar();
      const darkK = TWO ? S.saturate(float(1).sub(lightK)).mul(mine).toVar() : float(0);
      const foam = S.saturate(lace.mul(0.45).add(arms.mul(0.85)).add(sstN(0.55, 0.7, thread).mul(0.25)).add(shore.mul(sstN(0.4, 0.6, thread))).add(ring.x.mul(0.8).mul(t2.x)).add(sstN(30, 9, r).mul(0.4).mul(t2.x))
        .add(riser.mul(t2.x.mul(1.1))).sub(A0.z.mul(inward(q.x)).mul(float(1).sub(riser)).mul(0.35)).add(sstN(0.75, 1.05, crest).mul(t2.x).mul(0.9))).mul(float(1).sub(stood)).add(stood.mul(sstN(0.52, 0.7, drawn.add(sstN(0.5, 1.1, wall).mul(0.2))).mul(0.75))).mul(P.foam).mul(float(1).sub(stoneK)).mul(float(1).sub(A2.x.mul(0.9))).toVar();
      // (close by it is seen to be bubbles, with the water between them)
      const crumb = float(0.5).toVar();
      const close = sstN(0.35, 1, near).toVar();
      If(close.greaterThan(0), () => {
        crumb.assign(mix(crumb, kit.fbm(wp.xz.mul(1.7).add(vec2(t1.x, t2.x).mul(1.6)), 3).x, sstN(0, 0.3, close)));
        foam.mulAssign(mix(float(1), sstN(0.36, 0.62, crumb).mul(0.85).add(0.2), close));
      });
      // white water round the rocks' feet and in their wakes, and where two whirls throw theirs against each other
      if (STONY) {
        const lap = float(0.5).toVar();
        If(feet.x.add(feet.y).greaterThan(0.01), () => { lap.assign(kit.fbm(wp.xz.mul(0.55).add(vec2(0, U.t.mul(0.4))), 4).x); });
        // (round a foot the water is torn open: dark, with the stone under it, then the ring it throws up)
        const torn = lap.sub(0.5).mul(1.7).add(t2.x.sub(0.5).mul(0.9)).add(t3.x.sub(0.5).mul(0.5)).add(crumb.sub(0.5).mul(near).mul(0.9)).toVar();
        const collar = sstN(0.42, 0.86, feet.x.mul(0.95).add(torn)).mul(sstN(0.02, 0.3, feet.x)).mul(lap.mul(0.9).add(0.45)).toVar();
        const trail = sstN(0.42, 0.8, feet.y.mul(0.72).add(thread.sub(0.5).mul(1.1)).add(lap.sub(0.5).mul(0.6)).add(0.1)).mul(sstN(0.05, 0.3, feet.y)).toVar();
        foam.mulAssign(float(1).sub(sstN(0.05, 0.6, feet.z).mul(0.94)));
        foam.assign(S.saturate(max(foam, max(collar, trail.mul(0.85)))));
      }
      if (TWO) {
        foam.assign(S.saturate(foam.mul(darkK.mul(0.7).add(1)).add(lace.mul(darkK).mul(0.5))));
        // white water where they meet: lace torn open by what boils up under it, finer and finer as it comes near
        const by = exp(abs(q.w).div(-13)).mul(W.w).toVar();
        by.assign(max(by.sub(0.1), 0).mul(1.11));
        If(by.greaterThan(0), () => {
          churn.assign(mix(churn, kit.fbm(wp.xz.mul(0.21).add(vec2(0, U.t.mul(0.35))), 4), sstN(0, 0.15, by)));
          const cells = kit.heap(wp.xz.mul(0.34).add(churn.yz.mul(0.5)).add(vec2(U.t.mul(0.12), 0)), 2).x;
          // (on the line itself nothing else is seen)
          const open = float(0.92).sub(by.mul(0.5)).sub(exp(abs(q.w).div(-3.6)).mul(0.42)).toVar();
          boil.assign(sstN(open, open.add(0.2), churn.x.mul(0.6).add(sstN(0.45, 0.1, cells).mul(0.34)).add(crumb.sub(0.5).mul(near.mul(0.8)))));
          foam.assign(max(foam, boil.mul(crumb.sub(0.5).mul(near).mul(1.1).add(0.86))));
          thin.assign(by.mul(sstN(0.35, 0.62, churn.x)).mul(float(1).sub(boil)));
        });
      }
      // the open sea has white tops of its own, drawn out by the wind that turns
      if (SPUN) foam.assign(max(foam, sstN(0.6, 0.78, t1.x.mul(0.55).add(t3.x.mul(0.5))).mul(W.y).mul(0.55)));
      // stone, where it comes through: beds bent with the turn, cracked across
      const g1 = float(0.5).toVar();
      const c1 = vec3(0.5, 0, 0).toVar();
      const c2 = vec3(0.5, 0, 0).toVar();
      If(stoneK.greaterThan(0), () => {
        g1.assign(kit.fbm(wp.xz.mul(0.11).add(wp.y.mul(0.2)), 2).x);
        c1.assign(ringN(vec2(w.mul(173), G.mul(47).add(off)), float(173)));
        c2.assign(ringN(vec2(w.mul(419), G.mul(131)), float(419)));
      });
      const bed = sin(G.mul(210).add(c1.x.mul(5))).toVar();
      const slopeR = mix(t1.z.mul(0.09).add(t2.z.mul(0.11).mul(near)).add(t3.z.mul(0.07).mul(near)).add(t4.z.mul(0.05).mul(near)), c1.z.mul(0.42).add(c2.z.mul(0.34).mul(near)).add(bed.mul(0.25)), stoneK);
      const slopeA = mix(t1.y.mul(0.03).add(t2.y.mul(0.05).mul(near)), c1.y.mul(0.42).add(c2.y.mul(0.34).mul(near)), stoneK);
      const flat = float(1).sub(A2.x.mul(0.86).mul(float(1).sub(stoneK)));
      const n = normalize(n0.sub(rad.mul(slopeR).mul(flat)).sub(tan.mul(slopeA).mul(flat)).sub(TWO ? vec3(churn.y, 0, churn.z).mul(0.5) : 0)).toVar();
      const stone = mix(vec3(0.028, 0.03, 0.036), vec3(0.12, 0.112, 0.108), c1.x.mul(0.5).add(c2.x.mul(0.3)).add(bed.mul(0.1))).toVar();
      stone.assign(mix(stone, kit.u.colB.mul(0.16), g1.mul(0.5)));
      const deep = mix(kit.u.colBase.mul(0.42), kit.u.colA.mul(0.09).add(kit.u.colBase.mul(0.3)), sstN(0.3, 0.75, t1.x)).toVar();
      // (two waters that do not mix: the second whirl's is the set's other colour, as far as the crest between them)
      const white = mix(vec3(0.74), kit.u.colA, 0.22).toVar();
      if (TWO) {
        const its = kn.mul(mine.mul(0.75).add(0.25)).toVar();
        deep.assign(mix(deep, second.mul(0.13).add(kit.u.colBase.mul(0.15)), its).mul(float(1).sub(darkK.mul(0.72))));
        white.assign(mix(white, mix(vec3(0.74), second, 0.62), its).mul(float(1).sub(darkK.mul(0.45))));
      }
      // the rocks go on under the water: their stone is seen through it round each foot, bent by the current
      if (STONY) deep.assign(mix(deep, mix(vec3(0.3, 0.28, 0.26), kit.u.colA, 0.45).mul(t2.x.mul(0.9).add(0.15)), sstN(0.2, 1, feet.z.add(t1.x.sub(0.5).mul(0.5))).mul(0.5)));
      const alb = mix(mix(deep, white, foam), stone, stoneK).toVar();
      const wet = sstN(0.62, 0.2, rock);
      const rough = mix(mix(float(0.14), float(0.8), foam), mix(float(0.75), float(0.24), wet), stoneK).add(float(1).sub(near).mul(0.16));
      const ao = mix(float(1), c1.x.mul(0.6).add(0.5), stoneK).mul(sstN(-90, 10, wp.y).mul(0.6).add(0.4)).toVar();
      // the light in the throat: it catches what faces down the funnel, and shows through the thin of the water
      const down = max(dot(n, rad.negate().add(vec3(0, -0.35, 0))), 0).toVar();
      const lamp = mix(kit.u.colAccent, kit.u.colA, sstN(8, 46, r)).toVar();
      if (TWO) lamp.assign(mix(lamp, mix(second, second.mul(0.7).add(kit.u.colAccent.mul(0.2)), sstN(10, 60, r)), kn));
      // (on the mountain it stands on top: it lies on all that looks up to it)
      const lit = mix(down, max(n.y, 0).mul(0.5).add(0.3), clamp(over.negate().mul(SPUN ? W.y.mul(4).add(1) : 1), 0, 1));
      const emit = lamp.mul(glow(r).mul(lightK).add(TWO ? exp(r.mul(-0.03)).mul(max(lightK.sub(1), 0)).mul(A1.y).mul(U.bass.mul(0.8).add(0.8)).mul(1.5) : 0)).mul(lit.mul(1.1).add(0.22)).mul(alb.mul(1.6).add(float(1).sub(stoneK).mul(t2.x.mul(0.35).add(0.05))))
        .add(lamp.mul(ring.y).mul(float(1).sub(stoneK)).mul(t1.x.mul(0.32).add(t2.x.mul(0.12))))
        .add(lamp.mul(crest.mul(crest).add(riser.mul(1.3))).mul(float(1).sub(stoneK.mul(0.8))).mul(t2.x.mul(0.8).add(0.12)).mul(A1.y).mul(0.3))
        // (the crown stands round the light: it glows through the wall, in threads the water has drawn up it)
        .add(mix(kit.u.colAccent, kit.u.colA, sstN(0.3, 1.1, wall)).mul(stood).mul(pow(drawn, 3).mul(2.6).add(sstN(0.62, 1.05, wall).mul(0.5)).add(0.05)).mul(min(A1.y, 2.6)).mul(0.5));
      const col = kit.light({
        p: wp, n, vd, alb, rough, f0: float(0.035), ao, gloss: mix(float(1).sub(foam.mul(0.8)).mul(1.1), wet.mul(0.7), stoneK).mul(float(1).sub(darkK.mul(0.6))),
      }).mul(A1.w).mul(float(1).sub(darkK.mul(float(1).sub(foam)).mul(0.5))).add(emit).toVar();
      // (the dark one's foam has a gleam of its own colour, and light comes through the thin of the ridge)
      if (TWO) col.addAssign(mix(kit.u.colA, second, kn).mul(foam.mul(darkK).mul(U.mid.mul(0.12).add(0.1)).add(thin.mul(max(n0.y, 0).oneMinus().mul(0.7).add(0.3)).mul(dot(sh.env.horC.add(sh.env.zenC), vec3(0.3)).mul(0.9).add(0.05)))));
      return haze.over(col, wp);
    })();
    // (faces smaller than a few points of the picture have the card work out many of them twice: with a second whirl every other line of the grid is enough.
    // The second's corners come after the first's)
    const every = (list, n) => Float32Array.from(list.filter((_, i) => i % n === 0 || i === list.length - 1));
    const net = TWO ? kit.grid(every(ls, 2), every(as, 2)) : kit.grid(ls, as);
    const one = net.index.count;
    if (TWO) withSecond(T, net, kit.grid(every(ls, 2), every(as, 2)));
    const sheet = kit.mesh(net, m);
    sheet.userData.plays = P.play;

    // where the light stands: the height of its foot, how high its vapour goes, the burning point's height, how strong that is
    const core = uniform(new T.Vector4(-66, 74, -26, 0));
    // vapour that stands in the throat with the light in it
    const vapour = kit.cards('vapour', 34, (i) => {
      const h = kit.lib.h11(i.mul(1.9));
      const h2 = kit.lib.h11(i.mul(3.3).add(4));
      const up = fract(h2.add(U.t.mul(0.021)));
      const an = h.mul(TAU).add(U.t.mul(0.1)).add(up.mul(2.4));
      // (round a waterspout's foot it is the spray it tears off the sea)
      const rr = mix(up.mul(up).mul(34).add(7), up.mul(26).add(17), W.y);
      const M = of(mid, mid2, S.step(1, i.mod(2)).mul(W.w));
      return vec3(M.x.add(cos(an).mul(rr)), up.mul(mix(core.y, float(17), W.y)).add(core.x), M.y.add(sin(an).mul(rr)));
    }, (i) => kit.lib.h11(i.mul(5.1)).mul(10).add(15), (i, qv, dist) => {
      const up = fract(kit.lib.h11(i.mul(3.3).add(4)).add(U.t.mul(0.021)));
      const n = kit.fbm(qv.mul(1.5).add(i.mul(7.3)).add(vec2(U.t.mul(0.05), U.t.mul(-0.07))), 3).x;
      const body = kit.disc(qv).mul(sstN(0.3, 0.75, n.add(0.12)));
      // (of two whirls the dark one has little of it)
      const of2 = S.step(1, i.mod(2)).mul(W.w).toVar();
      const lit = TWO ? mix(float(1), mix(float(P.litFirst ? 1.3 : 0.3), float(P.litFirst ? 0.3 : 1.3), S.step(1, i.mod(2))), W.w) : float(1);
      return S.vec4(mix(mix(TWO ? mix(kit.u.colAccent, unlike(kit, 'v'), of2) : kit.u.colAccent, kit.u.colA, up.mul(TWO ? of2.oneMinus() : 1)), sh.env.horC.add(kit.u.colA.mul(0.5)), W.y.mul(0.6)).mul(U.bass.mul(0.8).add(0.6)).mul(float(1).sub(W.y.mul(0.35))).mul(float(1).sub(up).mul(0.8).add(0.2)), body.mul(lit).mul(sin(up.mul(Math.PI))).mul(0.2).mul(min(A1.y, 1.4)).mul(float(1).sub(clamp(A1.x.sub(0.09).mul(3), 0, 0.75))));
    }, { order: 12 });

    // the pillar of light over it, and the burning point it comes from (with no light in them they have no size)
    const pillarM = kit.material('pillar', { transparent: true, additive: true });
    const px = positionGeometry.x;
    const py = positionGeometry.y;
    const HIGH = 230;
    pillarM.positionNode = vec3(middle.x, core.x.add(py.mul(HIGH)), middle.z).add(U.camR.mul(px).mul(py.mul(20).add(11)).mul(S.step(0.01, A1.z)));
    const pq = varying(vec2(px, py), 'pillarQ');
    pillarM.colorNode = Fn(() => {
      const x = abs(pq.x).toVar();
      const run = kit.fbm(vec2(pq.x.mul(2.2).add(9), pq.y.mul(5).sub(U.t.mul(0.9))), 2).x;
      const shaft = exp(x.mul(x).mul(-90)).mul(0.9).add(exp(x.mul(x).mul(-9)).mul(run.mul(run).mul(1.1).add(0.12)).mul(0.6)).mul(sstN(1, 0.6, x));
      const up = sstN(0, 0.05, pq.y).mul(pow(max(float(1).sub(pq.y), 0), 1.6));
      const tone = mix(mix(kit.u.colAccent, kit.u.colA, pq.y), vec3(1), exp(x.mul(x).mul(-160)).mul(0.5));
      return S.vec4(kit.lib.frost(tone, kit.u.frost).mul(kit.u.fade), shaft.mul(up).mul(A1.z));
    })();
    const pillar = kit.mesh(new T.PlaneGeometry(2, 1, 2, 6).translate(0, 0.5, 0), pillarM, null, 11);
    const spark = kit.cards('spark', 1, () => vec3(middle.x, core.z, middle.z), () => S.step(0.01, core.w).mul(21), (i, qv) => {
      const r = length(qv).toVar();
      const rays = pow(abs(sin(S.atan(qv.y, qv.x).mul(3).add(0.6))), 24).mul(0.35).add(1);
      const light = exp(r.mul(-34)).mul(9).add(exp(r.mul(-9)).mul(0.9).mul(rays)).add(kit.disc(qv).mul(0.08));
      return S.vec4(mix(mix(kit.u.colAccent, kit.u.colA, 0.35), vec3(1), exp(r.mul(-22))), light.mul(core.w).mul(sstN(1, 0.7, r)));
    }, { order: 13 });

    // what the drop throws up out of the throat: heavy drops and torn sheets, that rise, hang and fall back
    const SPRAY = 340;
    const thrown = uniform(new T.Vector4(99, 4, 1, 1)); // its age, how far out it starts, how much of its way up and out it takes
    const spray = kit.cards('spray', SPRAY, (i) => {
      const own = kit.lib.h11(i.mul(1.71).add(2)).toVar();
      const an = kit.lib.h11(i.mul(3.17).add(5)).mul(TAU).add(thrown.x.mul(own.sub(0.3)));
      const out = own.mul(own).mul(52).add(7).mul(thrown.x).mul(thrown.w).add(thrown.y);
      const high = kit.lib.h11(i.mul(7.3).add(1)).mul(95).add(62).mul(float(1.25).sub(own.mul(0.6))).mul(thrown.z);
      const up = vec3(cos(an).mul(out), high.mul(thrown.x).sub(thrown.x.mul(thrown.x).mul(52)).add(thrown.y.mul(0.6)).sub(8), sin(an).mul(out));
      if (!SPUN) return middle.add(up);
      // round a waterspout's foot some always fly: torn off it, up and out and down again
      const life = fract(kit.lib.h11(i.mul(5.9).add(4)).add(U.t.mul(own.mul(0.25).add(0.22)))).toVar();
      const round = kit.lib.h11(i.mul(3.17).add(5)).mul(TAU).add(U.t.mul(0.9)).add(life.mul(1.7)).toVar();
      const to = life.mul(own.mul(24).add(8)).add(17).toVar();
      const fly = vec3(cos(round).mul(to), life.mul(float(1).sub(life)).mul(own.mul(own).mul(110).add(26)).sub(2), sin(round).mul(to));
      return middle.add(mix(up, fly, S.step(50, thrown.x)));
    }, (i) => mix(pow(kit.lib.h11(i.mul(6.3)), 4).mul(1.3).add(0.24).mul(SPUN ? mix(float(1), float(0.42), S.step(50, thrown.x)) : 1), kit.lib.h11(i.mul(4.4)).mul(5).add(4).add(thrown.x.mul(S.step(thrown.x, 50)).mul(6)), S.step(i, 45)), (i, qv, dist, at0) => {
      const sheet = S.step(i, 45.5);
      const n = kit.fbm(qv.mul(1.7).add(i.mul(3.7)).add(vec2(0, thrown.x.min(9).mul(-0.9))), 3).x;
      const body = mix(kit.disc(qv), kit.disc(qv).mul(sstN(0.36, 0.66, n)), sheet);
      const lampC = mix(kit.u.colAccent, kit.u.colA, sstN(0, 60, at0.y));
      const glint = pow(max(dot(normalize(vec3(qv, 0.5)), normalize(vec3(0.3, 0.6, 0.7))), 0), 9);
      const tint = mix(lampC, sh.env.horC.add(sh.env.zenC).mul(0.6), 0.35).toVar();
      const mistC = mix(tint, vec3(0.8), 0.4);
      return S.vec4(mix(tint.mul(glint.mul(4).add(1.5)), mistC.mul(SPUN ? mix(float(0.55), float(0.34), W.y) : 0.55), sheet), body.mul(SPUN ? mix(sstN(4.2, 1.6, thrown.x), W.y, S.step(50, thrown.x)) : sstN(4.2, 1.6, thrown.x)).mul(mix(float(0.95), float(0.5).mul(thrown.z), sheet)));
    }, { order: 15 });

    // lanterns on the water: each rides its own ring inward, and the hats flicker them
    const LAMPS = 46;
    const close = uniform(new T.Vector4(0, 0, 0, 0));
    /** How far lantern `i` is tipped by the last snare: every other one, the others by the next. */
    const tipped = (i) => {
      const { snare } = U.play;
      return S.select(i.add(snare.z).mod(2).lessThan(0.5), snare.y.mul(exp(snare.x.mul(-4.5))).mul(sin(snare.x.mul(11))).mul(S.step(0, snare.x)), 0).mul(U.play.beat.w);
    };
    const ride = (i) => {
      const own = kit.lib.h11(i.mul(2.77).add(1));
      const k = S.step(0.5, i.mod(2)).mul(S.step(0.5, W.w));
      const L0 = fract(own.add(grow.x.div(3.4)).sub(U.t.mul(0.004))).mul(3.4).sub(2.35).toVar();
      const L = TWO ? mix(L0, min(L0, float(-0.75)), k).toVar() : L0; // (it goes under at the crest between two)
      const an = kit.lib.h11(i.mul(4.13).add(9)).mul(TAU).sub(of(mid.z, mid2.z, k)).add(U.t.mul(0.02)).toVar();
      const high = kit.lib.h11(i.mul(8.3).add(3)).mul(30).add(3).mul(A2.y).add(abs(tipped(i)).mul(1.7));
      const on = place(an, L, k).add(vec3(0, sin(U.t.mul(0.9).add(i.mul(2.3))).mul(A2.y.mul(0.6).add(0.12)).add(0.62).add(high), 0));
      // the first of them comes close by in the quiet
      return mix(on, close.xyz, S.select(i.lessThan(0.5), close.w, float(0)));
    };
    const grown = (i) => S.select(i.lessThan(0.5), close.w.mul(0.35), float(0)).add(A2.y.mul(0.55)).add(1);
    const lamps = kit.cards('lanterns', LAMPS * 2, (i) => ride(floor(i.div(2))), (i) => S.select(i.mod(2).lessThan(0.5), float(0.62), float(3.1)).mul(grown(floor(i.div(2)))), (i, q0, dist) => {
      const halo = i.mod(2).greaterThan(0.5);
      const lean = tipped(floor(i.div(2))).mul(0.9).add(sin(U.t.mul(0.7).add(i)).mul(A2.y).mul(0.08)).toVar();
      const qv = vec2(q0.x.sub(q0.y.mul(lean)), q0.y.add(q0.x.mul(lean))).toVar();
      const flick = kit.lib.h11(floor(i.div(2)).mul(9.1)).toVar();
      const live = sin(U.t.mul(flick.mul(3).add(2)).add(flick.mul(40))).mul(0.12).add(0.75).add(U.high.mul(flick.greaterThan(0.5).select(0.7, 0.2)));
      // a paper lamp: a soft-edged body lit from inside, darker at its rims
      const bx = abs(qv.x).mul(1.4).toVar();
      const by = abs(qv.y).mul(1.05).toVar();
      const box = sstN(1, 0.62, pow(bx.mul(bx).mul(bx).add(by.mul(by).mul(by)).add(1e-5), 1 / 3)).toVar();
      // the flame stands low in it, thin hoops hold the paper
      const by1 = sstN(30, 13, dist).toVar();
      const hoop = float(1).sub(pow(abs(sin(qv.y.mul(11).add(qv.x.mul(qv.x).mul(1.6)))), 14).mul(by1).mul(0.55));
      const flame = exp(length(vec2(qv.x.mul(2.6), qv.y.add(0.42).mul(1.5))).mul(-4)).mul(sstN(40, 14, dist));
      const paper = box.mul(sstN(1.1, 0, length(qv.sub(vec2(0, -0.25)))).mul(1.5).add(0.45)).mul(hoop).add(flame.mul(box).mul(1.6));
      const tint = mix(kit.u.colAccent, vec3(1, 0.72, 0.42), 0.55);
      const fade = sstN(300, 150, dist).mul(sstN(1.5, 6, dist));
      return S.vec4(tint.mul(live).mul(A2.z).mul(float(1).sub(by1.mul(0.8))).mul(S.select(halo, float(0.55), paper.mul(1.5))), S.select(halo, pow(kit.disc(qv), 2).mul(0.5).mul(kit.above(qv, 3.1, 0.62, 1.8)), box).mul(fade));
    }, { order: 14 });

    const at0 = { mid, mid2, W, from, crestFrom, shiftAt, size: B0.w, pose: [A0, A1, A2], level, ringN, nodes, moved: mid.z };
    const bodies = [];
    // the wall between two whirls: how high it stands, and how much of the last snare is in it
    const stands0 = uniform(0);
    const snared = uniform(0);
    if (SPUN) bodies.push([1, spoutOf(kit, P, { ...at0, share: W.y })]);
    if (STONY) bodies.push([2, rocksOf(kit, P, { ...at0, share: W.z, gates })]);

    if (TWO) for (const mesh of wallOf(kit, P, { ...at0, share: W.w, high: stands0, hit: snared })) bodies.push([3, mesh]);

    return {
      objects: [sheet, ...bodies.map(([, mesh]) => mesh), vapour, pillar, spark, spray, lamps, kit.birds({ flocks: 2, wing: 0.7, wide: 34, up: (k) => float(20).add(k.mul(9)), ahead: (k) => k.mul(46).add(78), seed: 1.3 })],
      place,
      update(frame, s, pulse, song) {
        const { play } = P;
        const { cam } = frame;
        sharesOf(P, s, P.shares);
        const grown = P.forms ? sizeOf(P, P.forms[1], s) : 1;
        play.step(song, Number.isFinite(cam?.lookX) ? P.side * (Math.atan2(cam.lookX - cam.x, cam.z - cam.lookZ) - headingAt(P, s.z)) : 0, P, sizeOf(P, 'pair', s));
        const p = play.pose;
        const over = p[K.over];
        const { acts } = play;
        const [cx, cz] = land.centre(P, s);
        const [tw, gr] = land.frame(P, s);
        // whole turns of the noise's own period are dropped; the growth keeps its place (float32 holds it to 0.001 for hours)
        mid.value.set(cx, cz, tw % TAU, Math.atan2(s.z - cz, P.line(s.z) - cx));
        grow.value.set(gr, gr / TWIN.far + 31);
        from.value = ringsAt(s.z);
        if ((s.form ?? 0) <= 0) gatesAt(P, s);
        gates.value.set(P.gates.come, P.gates.stay);
        if (TWO) {
          const [mx, mz] = land.twin(P, s);
          mid2.value.set(mx, mz, (tw + 2) % TAU, Math.atan2(s.z - mz, P.line(s.z) - mx));
        }
        W.value.fromArray(P.shares);
        // the wall stands as deep as the whirls turn, lies down in a rest and holds its breath; a snare throws it up
        const hit = song.snares?.find((h) => h.age >= 0 && h.n >= 0);
        snared.value = hit ? song.strength(hit) * song.beat * song.level * Math.exp(-hit.age * 2.6) * (1 - Math.exp(-hit.age * 22)) : 0;
        stands0.value = TWIN.wall * P.wall * sst(0.12, 0.8, Math.max(Math.abs(over), Math.abs(p[K.other]))) * (1 - 0.5 * song.breath);
        // (what is not there draws no corners: its material is made with the others all the same)
        if (TWO) net.setDrawRange(0, P.shares[3] > 0 ? Infinity : one);
        for (const [i, mesh] of bodies) mesh.geometry.setDrawRange(0, P.shares[i] > 0 ? Infinity : 0);
        B0.value.set(mean(P, STONE), mean(P, RUNS), p[K.other], grown);
        A0.value.set(over, p[K.arms], p[K.stairs], p[K.crown]);
        // (a waterspout stands before its light, which is in it)
        // (the spout has its own light over the water's: together they would be white)
        A1.value.set(p[K.tight], p[K.glow] / (1 + 0.18 * P.shares[1] * Math.max(0, p[K.glow] - 1.1)), p[K.beam] * (1 - P.shares[1]), p[K.day]);
        A2.value.set(p[K.calm], play.lifted, p[K.lamps]);
        // the hit throws the throat's water up, a crown the drops off its points
        if (acts.first) thrown.value.set(acts.drop > 0 ? acts.stood : 99, 4, 1, 1); else thrown.value.set(acts.on === 'crown' && acts.drop > 0 ? acts.stood : 99, 35, 0.5, 0.35);
        spray.count = (thrown.value.x < 4.2 && song.level > 0) || P.shares[1] > 0 ? SPRAY : 0;
        const foot = Math.max(-66, levelOf(p, -2.5));
        const hot = Math.min(1.6, Math.max(0, (p[K.glow] - 1) / 3));
        core.value.set(foot, over < 0 ? 40 : 74, over < 0 ? foot + 7 : -26 * over + p[K.crown] * 24, hot);
        const lift = play.lifted * play.lifted;
        close.value.set(s.x - P.side * 3.9 + 0.5 * Math.sin(s.t * 0.31), s.y - 0.2 + 0.5 * Math.sin(s.t * 0.43), s.z - 11.5, ease(lift));

        // a kick's ring runs from your feet down the throat, or from the mountain's top down to you; without a beat it comes up out of the throat, soft
        const to = song.beat * song.level;
        let i = 0;
        for (let k = 0; i < 3 && k < song.kicks.length; k++) {
          const h = song.kicks[k];
          if (h.age < 0 && h.n >= 0) continue;
          const amp = h.n < 0 ? 0 : song.strength(h);
          const run = h.age * 1.9;
          const far = over > 0 ? -0.18 - run : -2.65 + run;
          const l = far + (-2.1 + h.age * 1.15 - far) * (1 - to);
          const hard = Math.min(1, Math.abs(over) * 4) * Math.exp(-h.age * 0.4) * 1.5;
          const soft = Math.exp(-h.age * 0.75);
          rings.array[i++].set(l, amp * (soft * 0.7 + (hard - soft * 0.7) * to) * sst(0.02, -0.25, l), 26 + 44 * to, amp * soft * (1 + 0.6 * to));
        }
        while (i < 3) rings.array[i++].set(-9, 0, 26, 0);
        // and one of light when an act is there: from the light outward
        const l = -2.7 + acts.stood * 2.3;
        const big = (acts.first ? 2 : 0.9) * acts.drop * Math.exp(-acts.stood * 1.3);
        rings.array[3].set(l, big * sst(-0.05, -0.4, l), 18, big * 3);
      },
    };
  },
};
export default land;
