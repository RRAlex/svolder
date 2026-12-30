/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What two of the frozen waves' builds (./waves-forms.js) have of their own: the open sea with its low light, and the ice with the plates that stand on it.
//
//   lowOf(kit, P)            the low light: the way to it, its colour, how much of a disc of its own it has
//   openSea(kit, P, at)      `{ height(x, z, gone), colour(...) }` of the open sea
//   ice(kit, P, at)          `{ height(x, z), colour(...) }` of the frozen floor
//   lampOf(kit, P, low, at)  the light itself, half sunk in the horizon
//   platesOf(kit, P, at)     the plates of ice
//   eyeOf(kit, P, now)       the eye of the wave: what stands where the way through the water ends, `{ mesh, step(place, z, song) }`
// `at` is what the water knows: `{ A0, A1, A2, from, now, share, size, runAt }`: the pose's rows, the nearer of the flight's and the camera's place, the water's
// seconds, how much of the build there is at a place, how big it is for the change of the music, and the kicks that run away.

import { hazeOf, otherOf } from './finish.js';
import { held, vivid } from './shades.js';
import { AHEAD, PLATES, SEA } from './waves-forms.js';
import { clamp, lerp, near as nearTo, sst as sst1 } from '../num.js';

const LUMA = [0.2126, 0.7152, 0.0722];

const TAU = Math.PI * 2;

/** The low light's direction for the sun's, `[x, y, z]`, as the flight heads for `yaw`: the sun's own way where that is before you, else a little beside
 * your way. `{ dir, own }`: `own` how much of a disc it must have of its own, as the sky shows none there. */
export function lowFrom(sun, yaw, side, disc) {
  const to = Math.atan2(sun[0], -sun[2]);
  const off = Math.atan2(Math.sin(to - yaw), Math.cos(to - yaw));
  const t = sst1(1.02, 0.86, Math.abs(off));
  const way = yaw + lerp(0.26 * side, off, t);
  const up = lerp(0.06, clamp(sun[1], 0.05, 0.26), t);
  return { dir: [Math.sin(way) * Math.sqrt(1 - up * up), up, -Math.cos(way) * Math.sqrt(1 - up * up)], own: 1 - t * clamp(disc) };
}

export function lowOf(kit, P) {
  const { S, T, sh, u } = kit;
  const { env } = sh;
  const { mix, varying } = S;
  const dir = S.uniform(new T.Vector4(0, 0.06, -1, 1));
  const tone = S.Fn(() => {
    const own = mix(u.colAccent, env.horC, 0.25).toVar();
    const lit = own.div(S.max(own.x, S.max(own.y, own.z)).add(0.08)).mul(1.15);
    return mix(env.sunC.mul(env.sunI).mul(1.1), lit, dir.w.mul(0.75));
  });
  const colour = varying(tone(), 'lowC');
  let yaw = null;
  /** (the sky's own sun follows the way's heading as slowly) */
  const follow = (z, dt) => {
    const to = Math.atan2(P.line(z - 150) - P.line(z), 150);
    yaw = yaw === null ? to : yaw + (to - yaw) * nearTo(dt, 0.1);
    const s = env.sunDir.value;
    const at = lowFrom([s.x, s.y, s.z], yaw, P.side, env.sunDisc.value);
    dir.value.set(...at.dir, at.own);
  };
  return { dir, colour, tone, follow };
}

export function openSea(kit, P, { A0, A1, A2, now, runAt }, low) {
  const { S, U, u, sh, sst } = kit;
  const { If, float, vec2, vec3, mix, max, min, sin, pow, exp, dot, normalize, abs } = S;
  const { first: a, second: b } = SEA;
  const k1 = TAU / P.long;
  const k2 = k1 / b.short;
  const height = (x, z, gone) => {
    const ahead = sst(AHEAD[0], AHEAD[1], gone).toVar();
    const g = kit.exact(vec2(x.mul(0.0048).add(U.seed), z.mul(0.0095))).x;
    const s1 = pow(sin(z.mul(k1).add(x.mul(k1 * a.slant * P.side)).add(now.mul(a.speed))).mul(0.5).add(0.5), a.sharp);
    const s2 = pow(sin(z.mul(k2 * 0.8).add(x.mul(k2 * b.slant * P.side)).add(now.mul(b.speed))).mul(0.5).add(0.5), b.sharp);
    const third = kit.exact(vec2(x.mul(0.045).add(U.seed), z.mul(0.06))).x.toVar();
    const own = s1.mul(a.tall).mul(g.mul(1.1).add(0.35)).add(s2.mul(b.tall)).mul(P.heave).add(third.mul(SEA.third));
    // the acts: a valley between two seas, peaks that change places on the beat, one far swell with the light in it
    const beside = abs(x.sub(kit.line(z))).toVar();
    const valley = sst(12, 74, beside).mul(A0.w.mul(9).add(A1.x.mul(22)));
    // (two seas that cross and stand: long sharp crests that rise to points where they meet, hollow between, none as high as the next)
    const r1 = float(1).sub(abs(sin(z.mul(TAU / 124).add(A2.z.mul(Math.PI / 2)).add(x.mul(0.022)).add(third.mul(0.8))))).toVar();
    const r2 = float(1).sub(abs(sin(x.mul(TAU / 116).add(z.mul(0.012)).sub(third.mul(0.9))))).toVar();
    const peak = pow(r1, 1.7).mul(r2.mul(r2).mul(0.72).add(0.28)).mul(third.mul(0.9).add(0.45)).mul(sst(7, 30, beside)).mul(A1.y).mul(33);
    const lone = gone.sub(118).div(34);
    return own.mul(mix(min(A0.x, 1), A0.x, ahead)).add(valley.add(peak).mul(ahead)).add(exp(lone.mul(lone).negate()).mul(A2.y).mul(17));
  };
  /** The sea's colour at a pixel, before the haze. `n0` its own normal, `gone` how far ahead. */
  const colour = ({ at, n0, vd, dist, gone }) => {
    const near = sst(110, 12, dist).toVar();
    const mid = sst(330, 90, dist).toVar();
    // the wind on it: three sizes of ripple, long across the wind, that die with the distance
    const w1 = kit.fbm(vec2(at.x.mul(0.13).add(U.t.mul(0.11)), at.z.mul(0.24).add(U.t.mul(0.22))), 3).toVar();
    const w2 = kit.fbm(vec2(at.x.mul(0.62).sub(U.t.mul(0.3)), at.z.mul(1.05).add(U.t.mul(0.35)).add(w1.x.mul(2))), 3).toVar();
    const w3 = vec3(0.5, 0, 0).toVar();
    If(near.greaterThan(0.01), () => { w3.assign(kit.fbm(vec2(at.x.mul(2.6).add(U.t.mul(0.7)), at.z.mul(4.1).add(w2.x.mul(1.5))), 2)); });
    const slope = w1.yz.mul(vec2(0.1, 0.2)).mul(mid.mul(0.75).add(0.25)).add(w2.yz.mul(vec2(0.11, 0.2)).mul(mid)).add(w3.yz.mul(vec2(0.13, 0.22)).mul(near)).toVar();
    const n = normalize(n0.sub(vec3(slope.x, 0, slope.y))).toVar();
    n.assign(normalize(n.sub(vd.mul(max(dot(n, vd), 0).mul(1.05)))));
    // how thin the water is under a crest, and what light comes through it there
    const crest = sst(3, 13 * P.heave + 2, at.y.sub(A1.x.mul(6))).toVar();
    const to = max(dot(normalize(vec3(vd.x, 0, vd.z)), normalize(vec3(low.dir.x, 0, low.dir.z))), 0).toVar();
    const steep = max(dot(n0, vd.negate()), 0).toVar();
    const deep = mix(u.colBase.mul(0.35), mix(u.colB, u.colBase, 0.35).mul(0.2), w1.x).toVar();
    const thin = mix(u.colB, u.colA, crest.mul(0.8).add(w1.x.mul(0.3)));
    const thru = thin.mul(crest.mul(crest).mul(0.75).add(0.035)).mul(steep.mul(1.5).add(0.25)).mul(low.colour.mul(pow(to, 3).mul(0.9).add(0.22)).add(sh.env.zenC.mul(0.4))).mul(w2.x.mul(1.1).add(0.35)).mul(A1.w).toVar();
    // light that swells in the deep with the bass, in veins
    const vein = pow(max(float(1).sub(abs(w1.x.sub(0.5)).mul(6)), 0), 3).mul(w2.x);
    thru.addAssign(mix(u.colA, u.colAccent, w2.x).mul(vein).mul(U.bass.mul(0.5).add(0.05)).mul(mid));
    // the kicks run away over the sea, crest after crest
    const run = runAt(at.z, float(0)).y.add(runAt(at.z, float(1)).y).toVar();
    thru.addAssign(mix(thin, u.colAccent, 0.4).mul(run).mul(crest.mul(0.7).add(0.12)).mul(w2.x.mul(w2.x).mul(2.2)).mul(0.6));
    // white water: tops that break, drawn out down the back of the swell; all of it where a sea has fallen
    const lace = kit.heap(vec2(at.x.mul(0.21).add(w1.x.mul(2.2)), at.z.mul(0.12).add(w2.x.mul(0.35))), 3).x.toVar();
    const cap = sst(0.8, 1.12, crest.add(w1.x.sub(0.5).mul(1.1)).add(P.caps * 0.3 - 0.1)).toVar();
    const streak = sst(0.6, 0.78, kit.fbm(vec2(at.x.mul(0.045).add(at.z.mul(0.02)), at.z.mul(0.42).add(w1.x.mul(3))), 3).x).mul(0.22 + 0.3 * P.caps);
    const foam = S.saturate(cap.mul(sst(0.5, 0.18, lace)).mul(w2.x.mul(0.9).add(0.35)).add(streak.mul(w2.x)).add(A1.z.mul(sst(AHEAD[0], AHEAD[1], gone)).mul(sst(0.55, 0.25, lace.add(w2.x.sub(0.5).mul(0.4)))).mul(0.9))).mul(mid.mul(0.8).add(0.2)).toVar();
    const alb = mix(deep, mix(vec3(0.86), u.colA, 0.14), foam).toVar();
    // the path of the low light: a hard glitter in a broad glow, broken by every ripple
    const h = normalize(low.dir.xyz.sub(vd)).toVar();
    const nh = max(dot(n, h), 0).toVar();
    const flat = normalize(vec3(n0.x.mul(0.5), n0.y, n0.z.mul(0.5)));
    const wideP = pow(max(dot(normalize(flat.sub(vec3(slope.x, 0, slope.y).mul(0.5))), h), 0), 26).toVar();
    const glit = pow(nh, 340).mul(9).add(pow(nh, 70).mul(1.1)).toVar();
    const path = low.colour.mul(glit.add(wideP.mul(w2.x.mul(0.35).add(0.05)))).mul(float(1).sub(foam.mul(0.7))).mul(pow(to, 4)).toVar();
    // (a hat glints in it)
    path.mulAssign(U.high.mul(w3.x).mul(0.9).add(1));
    return kit.light({ p: at, n, vd, alb, rough: mix(mix(float(0.24), float(0.12), near), float(0.85), foam), f0: float(0.025), gloss: float(1).sub(foam.mul(0.9)).mul(1.1), rim: 0.1, thru: thru.mul(float(1).sub(foam.mul(0.6))) }).add(path);
  };
  return { height, colour };
}

/** The low light itself, half sunk in the horizon: a disc with bands of cloud before it and its glow along the water. */
export function lampOf(kit, P, low, share) {
  const { S, U, u, sst } = kit;
  const { float, vec2, vec3, mix, exp, length, abs } = S;
  const FAR = 400; // (what lies further off than the camera sees is cut away)
  return kit.cards('low', 2, () => {
    const d = low.dir.xz.div(length(low.dir.xz));
    return vec3(U.cam.x.add(d.x.mul(FAR)), U.cam.y.add(11), U.cam.z.add(d.y.mul(FAR)));
  }, (i) => mix(float(150), float(29), S.step(0.5, i)).mul(S.step(0.01, share)), (i, q) => {
    const c = low.tone().toVar();
    const band = kit.fbm(vec2(q.x.mul(1.1).add(4), q.y.mul(9).add(U.t.mul(0.01))), 3).x;
    const r = length(q).toVar();
    const veil = kit.fbm(vec2(q.x.mul(0.7).add(9), q.y.mul(5).add(U.t.mul(0.012))), 3).x;
    const disc = sst(1, 0.955, r).mul(sst(0.4, 0.6, veil.add(q.y.mul(0.3)).add(0.1)).mul(0.88).add(0.12)).mul(q.y.mul(0.35).add(0.7)).mul(low.dir.w);
    const glow = exp(q.y.add(0.1).mul(q.y.add(0.1)).mul(-60)).mul(exp(q.x.mul(q.x).mul(-6))).mul(0.16).add(exp(r.mul(-7)).mul(0.3)).mul(sst(1, 0.3, r)).mul(band.mul(0.9).add(0.45)).mul(low.dir.w.mul(0.8).add(0.2));
    return S.vec4(mix(c, mix(c, vec3(1), q.y.mul(0.2).add(0.2)), S.step(0.5, i)), mix(glow, disc, S.step(0.5, i)).mul(share).mul(u.fade));
  }, { order: 1 });
}

export function ice(kit, P, { A1, runAt, tones, hues, nodes }) {
  const { S, U, u, sh, sst } = kit;
  const { If, float, vec2, vec3, vec4, mix, max, pow, exp, dot, normalize, abs, floor } = S;
  const height = (x, z) => kit.exact(vec2(x.mul(0.07).add(U.seed), z.mul(0.07))).x.mul(0.5);
  const colour = ({ at, n0, vd, dist }) => {
    const near = sst(90, 10, dist).toVar();
    const mid = sst(260, 60, dist).toVar();
    const p = at.xz;
    const g = kit.fbm(p.mul(0.055).add(U.seed), 3).toVar();
    // what is seen lies at three depths under the surface, so it slides as you pass
    const ray = S.refract(vd, vec3(0, 1, 0), 0.76).toVar();
    const down = ray.xz.div(max(ray.y.negate(), 0.2)).toVar();
    const c1 = kit.fbm(p.mul(0.045).add(g.x.mul(0.8)), 3).toVar();
    const c2 = kit.fbm(p.mul(0.17).add(c1.x.mul(1.2)).add(31), 3).toVar();
    const pa = p.add(down.mul(1.6)).toVar();
    const pb = p.add(down.mul(5)).toVar();
    const d1 = kit.fbm(pa.mul(0.045).add(g.x.mul(0.8)), 2).x.toVar();
    const d2 = kit.fbm(pb.mul(0.12).add(77), 2).x.toVar();
    // (cracks part it into plates, great ones and small; each goes down, and its wall is seen through the ice beside it)
    const bent = p.add(c1.yz.mul(0.9)).add(c2.yz.mul(0.5)).toVar();
    // (where a fold is wide only its rim is a crack, what lies in it a plate that froze later)
    const wideAt = kit.puff(bent.mul(0.043)).x.toVar();
    const great = sst(0.1, 0.03, wideAt).mul(sst(0, 0.03, wideAt).mul(0.8).add(0.2)).toVar();
    const small = sst(0.13, 0.02, kit.puff(bent.mul(0.19).add(5)).x).mul(mid).mul(sst(0.4, 0.6, g.x)).toVar();
    const sheet = sst(0.3, 0, kit.puff(bent.add(down.mul(2.4)).mul(0.043)).x).mul(d1.mul(1.3)).toVar();
    // snow the wind has laid in tongues over it
    const drift = kit.fbm(vec2(at.x.mul(0.05).add(at.z.mul(0.02)), at.z.mul(0.016)).add(g.x.mul(0.5)).add(U.seed), 3).toVar();
    const grain = vec3(0.5, 0, 0).toVar();
    If(mid.greaterThan(0.01), () => { grain.assign(mix(grain, kit.fbm(vec2(at.x.mul(1.1).add(at.z.mul(0.7)), at.z.mul(0.62).sub(at.x.mul(0.5))), 4), sst(0, 0.2, mid))); });
    const snow = sst(0.53, 0.63, drift.x.add(grain.x.sub(0.5).mul(0.3)).add(c2.x.sub(0.5).mul(0.16)).add(0.05 - P.clear * 0.42)).toVar();
    // bubbles that froze as they rose, one under the other in columns: a few wide ones, many small, none where the ice is clear or snow lies on it
    const bub = float(0).toVar();
    If(near.greaterThan(0.02).and(snow.lessThan(0.97)), () => {
      const where = sst(0.4, 0.62, kit.fbm(p.mul(0.08).add(9), 3).x).toVar();
      // (under a sixteenth of it no bubble is left)
      const layer = ([d, k, off]) => {
        const q = p.add(down.mul(d)).mul(0.62).toVar();
        const id = floor(q).toVar();
        // (one number a bubble, the rest are its digits further on)
        const h = S.fract(vec4(1, 57.31, 311.7, 1721.3).mul(nodes.lattice(id.x, id.y))).toVar();
        // (a column has bubbles of its own size at each depth)
        const own = S.fract(h.w.add(off * 0.377));
        const wide = pow(h.z, 3.5).mul(0.3).add(0.05).mul(own.mul(0.9).add(0.35)).toVar();
        const o = q.sub(id).sub(h.xy.mul(0.5).add(0.25)).toVar();
        const r = S.length(o).div(wide).toVar();
        // (flat lenses: pale at the rim, a gleam at one side)
        If(r.lessThan(1), () => {
          const lens = sst(1, 0.86, r).mul(sst(0.35, 1, r).mul(0.75).add(0.16).add(sst(0.5, 0.1, S.length(o.div(wide).sub(vec2(0.35, 0.4)))).mul(0.6)));
          bub.addAssign(lens.mul(k).mul(sst(0.75, 0.35, h.x.add(float(1).sub(where).mul(0.8)))));
        });
      };
      If(where.greaterThan(0.0625), () => { [[0.4, 1, 0], [1.1, 0.75, 1], [2.2, 0.5, 2], [3.9, 0.3, 3]].forEach(layer); });
      bub.mulAssign(near);
    });
    const n = normalize(n0.sub(vec3(g.y.mul(0.05).add(c2.y.mul(0.05).mul(mid)).add(grain.y.mul(snow.mul(0.13).add(0.03)).mul(near)).add(drift.y.mul(snow).mul(0.4)), 0, g.z.mul(0.05).add(c2.z.mul(0.05).mul(mid)).add(grain.z.mul(snow.mul(0.13).add(0.03)).mul(near)).add(drift.z.mul(snow).mul(0.28))))).toVar();
    // light under the ice: it swells with the bass, a kick runs away in it
    const under = mix(...hues, sst(0.34, 0.66, d1.mul(0.75).add(c2.x.mul(0.45)).sub(0.1))).toVar();
    under.mulAssign(dot(mix(u.colB, u.colA, 0.5), vec3(...LUMA)).div(dot(under, vec3(...LUMA))));
    const run = runAt(at.z, float(0)).y.add(runAt(at.z, float(1)).y).toVar();
    const lamp = under.mul(sst(0.42, 0.75, d2).mul(U.bass.mul(0.9).add(0.3)).mul(c2.x.mul(c2.x).mul(1.7).add(0.06)).mul(0.7).add(0.03)).add(mix(under, u.colAccent, 0.45).mul(run).mul(d2.mul(c2.x).mul(1.7))).mul(mid.mul(0.8).add(0.2)).toVar();
    const crackC = mix(tones.ramp(g.x.mul(1.4).sub(0.2)).mul(dot(sh.env.horC.add(sh.env.zenC), vec3(...LUMA)).mul(0.4).add(0.1)), under, 0.35).toVar();
    const thru = lamp.mul(sheet.mul(1.2).add(1)).add(crackC.mul(great.mul(0.7).add(small.mul(0.32)).add(sheet.mul(0.2)).add(bub.mul(0.34)))).add(mix(u.colAccent, vec3(1), 0.3).mul(great.add(small.mul(0.5))).mul(run.mul(0.9))).mul(float(1).sub(snow)).mul(A1.w.min(1.25)).toVar();
    thru.assign(held(S, thru, 0.9).mul(1.15));
    const alb = mix(u.colBase.mul(0.25).add(under.mul(0.03)), vec3(0.72, 0.74, 0.78), snow).toVar();
    const rough = mix(float(lerp(0.42, 0.16, P.clear)).add(grain.x.sub(0.4).mul(0.35).mul(near)).max(0.08), float(0.95), snow);
    const col = kit.light({ p: at, n, vd, alb, rough, f0: float(0.03), gloss: float(1).sub(snow).mul(0.85), rim: 0.12, thru }).toVar();
    // the snow takes the sun's colour where it lies to it and in broad fields, its shade's in the hollows and toward its edges
    const lit = sst(-0.3, 0.42, dot(n, sh.env.sunDir).sub(sh.env.sunDir.y.mul(0.75)).add(c1.x.sub(0.5).mul(1.1)).add(grain.x.sub(0.5).mul(0.25)).sub(snow.oneMinus().mul(0.3)));
    const clear = held(S, vivid(S, col, 1.15).mul(mix(vec3(1), under.div(max(dot(under, vec3(...LUMA)), 0.02)), 0.3)), 1).mul(1.15);
    col.assign(mix(clear, held(S, tones.ramp(lit).mul(dot(col, vec3(...LUMA)).mul(6.5).add(0.03)), 1.75).mul(lit.mul(0.45).add(0.6)), snow.mul(0.95)));
    return col;
  };
  return { height, colour };
}

export function platesOf(kit, P, { A0, A1, A2, from, share, size, runAt, tones, dyed, nodes }) {
  const { S, U, u, sh, sst } = kit;
  const {
    Fn, If, float, vec2, vec3, positionGeometry, varyingProperty, instanceIndex, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, abs, cross, cameraPosition,
  } = S;
  const { step, rows, slots, lane, near: NEAR, back: BACK, thick: THICK, bit: BIT } = PLATES;
  const nth = float(instanceIndex);
  const N = rows * slots + 1; // (and the one that comes up far off in a rest)
  const own = (k, q, n) => nodes.lattice(k.mul(13).add(q.mul(101)).add(n * 7 + P.off), k.mul(31).add(q.mul(5)).add(n * 57 + 3));
  const haze = hazeOf(kit, 'ic');
  const vAt = varyingProperty('vec3', 'icAt');
  const vQ = varyingProperty('vec4', 'icQ'); // its place on the plate (across, up, through), how near its rim
  const vO = varyingProperty('vec4', 'icO'); // its number, its thickness, its height, its light
  const vF = varyingProperty('vec3', 'icF'); // the way its face looks
  const vN = varyingProperty('vec3', 'icN'); // the way it looks here
  const SIDES = 6;
  const m = kit.material('plates');
  m.positionNode = Fn(() => {
    const last = S.step(rows * slots - 0.5, nth).toVar();
    const q = nth.mod(slots).toVar();
    const k = floor(from.div(step)).add(2).sub(floor(nth.div(slots).add(0.01))).toVar();
    const bit = S.step(3.5, q).toVar();
    const back = S.step(1.5, q).sub(bit).toVar();
    const to = S.select(q.mod(2).lessThan(0.5), float(1), float(-1)).toVar();
    const h3 = own(k, q, 3).toVar();
    const h6 = own(k, q, 6).toVar();
    const z0 = mix(k.add(own(k, q, 9).sub(0.5).mul(0.7)).mul(step), from.sub(118), last).toVar();
    const gone = from.sub(z0).toVar();
    const ahead = sst(AHEAD[0], AHEAD[1], gone).toVar();
    const out = mix(mix(float(NEAR[0]), float(NEAR[1]), own(k, q, 2)), mix(float(BACK[0]), float(BACK[1]), own(k, q, 2)), back).toVar();
    const high0 = mix(mix(mix(float(11), float(31), pow(h3, 1.6)), mix(float(20), float(56), pow(h3, 1.5)), back), mix(float(1.5), float(7), h3.mul(h3)), bit).mul(P.tall).toVar();
    high0.assign(mix(high0, float(64), last));
    // the acts: how high it stands, how far it leans in over the way; arches stand one a beat, peaks change places on it
    const arch = mix(float(1), sst(0.36, 0.6, cos(z0.mul(TAU / 46).sub(A2.z.mul(TAU))).mul(0.5).add(0.5)), A0.z.mul(ahead)).toVar();
    const nave = min(A0.y, 1).mul(sst(27, 40, gone)).mul(sst(215, 175, gone)).mul(float(1).sub(back).sub(bit)).toVar();
    const alt = sin(k.add(q).mul(Math.PI).add(A2.z.mul(Math.PI))).mul(0.5).add(0.5);
    const kick = runAt(z0, q.mod(2)).toVar();
    const rise = mix(min(A0.x, 1), mix(A0.x, float(1), 0.45), ahead).mul(A1.x.mul(ahead).mul(0.35).add(1)).mul(mix(float(1), alt.mul(1.5).add(0.25), A1.y.mul(ahead))).toVar();
    const high = mix(high0, max(high0, float(33)), nave.max(A1.x.mul(ahead).mul(float(1).sub(bit)))).mul(rise).mul(arch.mul(0.9).add(0.1)).toVar();
    const there = mix(max(S.step(own(k, q, 1), P.many), S.step(0.5, nave)), A2.y, last).mul(sst(0, 1, share(gone).mul(1.6).sub(h6.mul(0.6)))).mul(size).toVar();
    const wide = high0.mul(mix(float(0.4), float(0.85), own(k, q, 4))).toVar();
    const turn0 = mix(float(0.35), float(1.35), own(k, q, 8)).toVar();
    // (one that stands across the way or leans in stands further off: the way stays open)
    out.assign(max(out, wide.mul(0.5).mul(sin(turn0)).add(lane).add(mix(float(0.02), float(0.46), h6).mul(12))));
    const thick = mix(mix(float(THICK[0]), float(THICK[1]), own(k, q, 5)).mul(mix(float(1), float(BIT), bit)), float(7), last).toVar();
    const lean = mix(mix(float(0.02), float(0.46), h6), float(0.62), nave).mul(float(1).sub(A1.x.mul(ahead).mul(0.85))).add(A0.w.mul(ahead).mul(0.16)).add(kick.x.mul(0.05)).toVar();
    const tip = mix(float(-0.22), float(0.5), own(k, q, 7)).mul(float(1).sub(nave.max(A1.x.mul(ahead)).mul(0.8))).toVar();
    const turn = mix(turn0, float(0.3), A1.x.mul(ahead)).toVar();
    // its own axes: `f` the way its face looks, `w` across it, `h` up it
    const sideS = to.mul(P.side).toVar();
    const f0 = vec3(sideS.negate().mul(cos(turn)), 0, sin(turn)).toVar();
    const h = normalize(vec3(sideS.negate().mul(lean), 1, tip)).toVar();
    const w = normalize(cross(h, f0)).toVar();
    const f = normalize(cross(w, h)).toVar();
    // its outline: broken along six lines; the skin runs from the middle of one face over the rim to the middle of the other
    const an = positionGeometry.y.mul(TAU).toVar();
    const reach = float(9).toVar();
    const reach1 = float(9).toVar(); // (and a little further round, for the way its rim looks)
    for (let i = 0; i < SIDES; i++) {
      const to0 = own(k, q, 11 + i).sub(0.5).mul(0.75).add((i / SIDES) * TAU + 0.3).toVar();
      const off = own(k, q, 21 + i).mul(0.42).add(0.66).toVar();
      reach.assign(min(reach, off.div(max(cos(an.sub(to0)), 0.12))));
      reach1.assign(min(reach1, off.div(max(cos(an.add(0.05).sub(to0)), 0.12))));
    }
    const c = positionGeometry.x.toVar(); // 0 the middle of the face, 1 its rim, 2 the other's rim, 3 its middle
    const onRim = min(c, float(3).sub(c)).min(1).toVar();
    // (the rim is broken: bites out of it, and the two faces do not end alike)
    const bite = kit.exact(vec2(an.mul(3.1).add(h3.mul(40)), h6.mul(30))).x.sub(0.5).mul(0.05).add(kit.exact(vec2(an.mul(8.7), c.mul(0.8).add(h3.mul(70)))).x.sub(0.5).mul(0.07));
    const r = reach.mul(onRim).mul(bite.mul(onRim).add(1)).toVar();
    const px = sin(an).mul(r).mul(wide.mul(0.5)).toVar();
    const py = cos(an).mul(r).mul(high.mul(0.86)).add(high.mul(0.1)).toVar();
    const bevel = sst(0.86, 1, onRim);
    const bent = kit.exact(vec2(px.mul(0.11).add(h3.mul(50)), py.mul(0.09))).toVar();
    const warp = bent.x.sub(0.5).mul(0.7);
    const pz = mix(float(1), float(-1), c.sub(1.02).div(0.96).clamp(0, 1)).mul(thick.mul(0.5)).mul(float(1).sub(bevel.mul(0.2))).add(warp).toVar();
    const x0 = kit.line(z0).add(sideS.mul(mix(out, float(46), last))).toVar();
    const grown = there.toVar();
    const base = vec3(x0, high.mul(grown.oneMinus()).mul(-1.05).sub(0.4), z0).toVar();
    const at = base.add(w.mul(px)).add(h.mul(py)).add(f.mul(pz)).toVar();
    at.assign(mix(vec3(x0, -30, z0), at, S.step(0.01, there)));
    vAt.assign(at);
    haze.at(at);
    vQ.assign(S.vec4(px, py, pz, c));
    vO.assign(S.vec4(h3.mul(90).add(q.mul(7)), thick, high, kick.y.add(last.mul(A2.y).mul(1.2))));
    vF.assign(f);
    // the way it looks here: its faces all but flat, its rim outward
    const on = vec2(sin(an).mul(wide.mul(0.5)), cos(an).mul(high.mul(0.86))).mul(reach);
    const further = vec2(sin(an.add(0.05)).mul(wide.mul(0.5)), cos(an.add(0.05)).mul(high.mul(0.86))).mul(reach1).sub(on).toVar();
    const outward = normalize(w.mul(further.y.negate()).add(h.mul(further.x)).add(f.mul(0.0001)));
    const face = f.mul(S.select(c.lessThan(1.5), float(1), float(-1))).sub(w.mul(bent.y.mul(0.077)).add(h.mul(bent.z.mul(0.063))).mul(S.select(c.lessThan(1.5), float(1), float(-1))));
    vN.assign(normalize(mix(face, outward, S.step(1.01, c).mul(S.step(c, 1.99)))));
    return at;
  })();
  const other = otherOf(kit, 'ic');
  m.colorNode = Fn(() => {
    const at = vAt;
    const V = at.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const near = sst(120, 18, dist).toVar();
    const q = vQ;
    const flat = normalize(vN).toVar();
    flat.assign(S.select(dot(flat, vd).greaterThan(0), flat.negate(), flat));
    const rim = sst(1.02, 1.12, q.w).mul(sst(1.98, 1.88, q.w)).toVar(); // the broken side
    // how far in from its rim, in metres: there the ice is thin, light and frosted, in its middle deep and dark
    const onFace = min(q.w, float(3).sub(q.w)).clamp(0.02, 1).toVar();
    const inward = length(vec2(q.x, q.y.sub(vO.z.mul(0.1)))).mul(float(1).div(onFace).sub(1)).mul(rim.oneMinus()).toVar();
    const up = q.y.div(vO.z).toVar();
    // the face: shells where it broke, frost in ferns, long scratches
    const p = mix(q.xy, vec2(q.x.add(q.y), q.z.mul(3)), rim).toVar();
    const g1 = kit.fbm(p.mul(0.13).add(vO.x), 4).toVar();
    // it broke into flat faces with straight edges, great ones on a great plate: each lies a little turned against the next and holds its own share of light
    const cleft = vec2(0).toVar();
    const step1 = float(0.5).toVar();
    const wideF = vO.z.mul(0.2).clamp(2.2, 8.5);
    const fp = vec2(p.x.add(p.y.mul(0.24)), p.y.mul(0.62)).div(wideF).add(g1.yz.mul(0.05)).add(vO.x).toVar();
    const fc = floor(fp.sub(0.5)).toVar();
    const first = vec2(9, 0).toVar(); // how far the nearest middle is, and its number
    const second = float(9).toVar();
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        const c = fc.add(vec2(i, j)).toVar();
        const h = nodes.lattice(c.x, c.y).toVar();
        const d = length(c.add(0.5).add(vec2(h, S.fract(h.mul(57.31))).sub(0.5).mul(0.66)).sub(fp)).toVar();
        If(d.lessThan(first.x), () => { second.assign(first.x); first.assign(vec2(d, h)); }).Else(() => { second.assign(min(second, d)); });
      }
    }
    cleft.assign(vec2(S.fract(first.y.mul(311.7)), S.fract(first.y.mul(1721.3))).sub(0.5).mul(0.62));
    step1.assign(S.fract(first.y.mul(91.7)));
    const seam = second.sub(first.x).mul(wideF).toVar(); // (metres from the edge between two faces)
    const edge = sst(0.16, 0.02, seam).mul(sst(0.3, 0.7, S.fract(first.y.mul(733.1)).add(g1.x.sub(0.5)))).mul(near.mul(0.7).add(0.3)).mul(rim.oneMinus()).toVar();
    const g2 = vec3(0.5, 0, 0).toVar();
    If(near.greaterThan(0.01), () => { g2.assign(kit.fbm(vec2(p.x.mul(1.7).add(p.y.mul(0.5)), p.y.mul(0.8)), 3)); });
    const right = normalize(cross(vec3(0, 1, 0), flat).add(vec3(0.0001, 0, 0))).toVar();
    const upW = cross(flat, right);
    const n = normalize(flat.sub(right.mul(cleft.x.add(g1.y.mul(0.1)).add(g2.y.mul(0.05).mul(near)))).sub(upW.mul(cleft.y.add(g1.z.mul(0.1)).add(g2.z.mul(0.05).mul(near))))).toVar();
    n.assign(normalize(n.sub(vd.mul(max(dot(n, vd), 0).mul(1.05)))));
    // what is behind it, bent and dyed by the ice the light crosses
    const ray = S.refract(vd, n, 0.78).toVar();
    const cross1 = vO.y.mul(0.55).div(max(abs(dot(ray, vF)), 0.2)).mul(sst(-0.6, 5, inward).mul(0.9).add(0.1)).toVar();
    const through = mix(sh.skyBase(normalize(vec3(ray.x, abs(ray.y).add(0.03), ray.z))), u.colB.mul(0.12), sst(0.08, -0.35, ray.y)).toVar();
    // (each plate has a colour of its own between the two, that goes over into the other up its height: no patches)
    const tint = mix(u.colB, dyed, sst(-0.1, 1.1, up.add(S.fract(vO.x.mul(0.618)).sub(0.5).mul(0.9)).add(g1.x.sub(0.5).mul(0.12)))).toVar();
    const dye = exp(cross1.mul(float(1.15).sub(tint.div(max(tint.x, max(tint.y, tint.z)).add(0.02)))).mul(-0.42)).toVar();
    const sun = sh.env.sunC.mul(sh.env.sunI);
    const toSun = pow(max(dot(ray, sh.env.sunDir), 0), 6).toVar();
    // planes of cracks and dust inside, at two depths
    const inA = q.xy.add(vec2(dot(ray, right), ray.y).mul(1.4)).toVar();
    const inB = q.xy.add(vec2(dot(ray, right), ray.y).mul(4)).toVar();
    const ta = kit.fbm(inA.mul(0.2).add(vO.x).add(11), 2).x.toVar();
    const tb = kit.fbm(inB.mul(vec2(0.13, 0.07)).add(vO.x), 2).x.toVar();
    // (it broke along planes: each is a fine bright line where it meets the face, and a pale fan where it goes in)
    const turnA = vec2(q.x.mul(0.8).add(q.y.mul(0.35)), q.y.mul(0.5).sub(q.x.mul(0.3))).toVar();
    const fold1 = kit.puff(turnA.mul(0.1).add(g1.yz.mul(0.12)).add(vO.x)).x.toVar();
    const fold2 = kit.puff(turnA.add(vec2(dot(ray, right), ray.y).mul(1.6)).mul(0.1).add(g1.yz.mul(0.12)).add(vO.x)).x.toVar();
    const crack = sst(0.05, 0.005, fold1).mul(near.mul(0.6).add(0.4)).mul(sst(0.35, 0.6, ta)).add(sst(0.045, 0, fold2).mul(ta).mul(0.8)).toVar();
    const veil = sst(0.45, 0.02, fold2).mul(ta).add(pow(max(float(1).sub(abs(tb.sub(0.5)).mul(8)), 0), 3).mul(0.25)).toVar();
    // the years it froze in, seen on its broken side
    const years = kit.exact(vec2(q.z.mul(2.6).add(g1.x.mul(1.4)), vO.x)).x.toVar();
    // (frost grows in from the rim, in ferns, and stands along the cracks)
    const fern = g1.x.mul(g1.x).mul(7.5 - 3.5 * P.clear).add(g2.x.mul(1.5)).toVar();
    const frost = S.saturate(sst(1, 0.15, inward.div(fern.add(0.25))).mul(g2.x.mul(0.7).add(0.45)).mul(rim.oneMinus()).add(sst(0.16, 0, fold1).mul(sst(0.5, 0.7, g2.x)).mul(near).mul(0.5)).add(rim.mul(years.mul(0.5).add(0.2)))).toVar();
    const top = sst(0.55, 0.85, flat.y.add(g1.x.sub(0.5).mul(0.5))).toVar();
    const snow = max(top.mul(0.9), sst(2.4, 0.5, at.y.add(g1.x.sub(0.5).mul(4))).mul(0.85)).toVar(); // (and what the wind has piled at its foot)
    // light: from under the ice with the bass, a kick climbs in it, the thin rims hold it
    const foot = exp(max(at.y, 0).mul(-0.085)).toVar();
    const lampC = mix(dyed, u.colAccent, sst(0.75, 0.05, up.add(tb.sub(0.5).mul(0.35)))).toVar();
    const lamp = held(S, lampC.mul(foot.mul(U.bass.mul(1.2).add(0.35)).add(vO.w.mul(ta.mul(1.4)).mul(0.8))).mul(veil.mul(1.4).add(0.35)), 1.7).toVar();
    // (light runs along inside the rim, and each plane it broke along holds its own share of it)
    const held1 = exp(inward.mul(-0.75)).mul(0.9).add(exp(inward.mul(-0.16)).mul(0.35)).toVar();
    const sky = sh.env.horC.add(sh.env.zenC).toVar();
    // (one colour from its dark depth to its pale thin edges: what is thin, faces the light, or is full of dust and small cracks is pale)
    const thin = S.saturate(held1.mul(0.75).add(step1.sub(0.5).mul(0.5)).add(veil.mul(0.45)).add(sst(1.4, 0, seam).mul(0.12)).sub(0.06)).toVar();
    const own = tint.div(max(dot(tint, vec3(...LUMA)), 0.03)).toVar();
    const lum = dot(sky, vec3(...LUMA)).mul(0.36).add(0.035).toVar();
    const body = mix(own.mul(own).mul(0.1), mix(own, vec3(1), 0.42).mul(0.95), thin.mul(thin).mul(0.75).add(thin.mul(0.25))).mul(lum)
      .add(through.mul(dye).mul(0.62)).add(sun.mul(toSun).mul(dye).mul(0.8)).toVar();
    // (where the lamp is strong the ice is the lamp's colour: two strong colours in one place make a white)
    const lampL = dot(lamp, vec3(...LUMA)).toVar();
    const dyeing = mix(tint, lampC, lampL.div(lampL.add(0.12))).toVar();
    const glow = body.mul(float(1).sub(frost.mul(0.7))).div(lampL.mul(3).add(1)).add(lamp).add(tint.mul(veil).mul(sh.env.horC.add(0.12)).mul(0.3))
      .add(mix(own.mul(0.5), mix(other, vec3(0.9), 0.5), 0.55).mul(sst(0.32, 0.02, inward).mul(0.5).mul(rim.oneMinus()).add(rim.mul(0.2)).add(crack.mul(0.55)).add(edge.mul(0.3))).mul(g2.x.mul(1.2).add(0.1)).mul(0.7)).mul(float(1).sub(snow)).toVar();
    const alb = mix(mix(tint.mul(0.09), mix(vec3(0.62, 0.65, 0.7), tint, 0.62), frost.mul(0.7)), vec3(0.8, 0.82, 0.86), snow).toVar();
    const ao = sst(-2, 7, at.y).mul(0.5).add(0.5);
    // (each face passes on its own share of the light, and the middle of a great plate is deep: that is what tells its thickness)
    const share1 = step1.mul(0.62).add(0.66).mul(sst(0.5, 7, inward).mul(-0.34).add(1)).toVar();
    const col = kit.light({ p: at, n, vd, alb, rough: mix(float(0.1), float(0.7), max(frost, snow)), f0: float(0.035), ao, gloss: float(1).sub(max(frost, snow).mul(0.8)).mul(1.3), rim: 0.12, thru: glow.mul(A1.w.mul(0.5).add(0.5)) }).toVar();
    // (its frost and the snow on it are the snow's colours, and the clear ice is no brighter than it keeps its own)
    const lit = sst(-0.5, 0.7, dot(n, sh.env.sunDir).add(g1.x.sub(0.5))).mul(snow.mul(0.45).add(0.55)).toVar();
    col.assign(mix(held(S, vivid(S, col, 1.12).mul(mix(vec3(1), dyeing.div(max(dot(dyeing, vec3(...LUMA)), 0.02)), 0.3)), 1.3).mul(1.45).mul(share1), held(S, mix(tones.ramp(lit), vec3(dot(tones.ramp(lit), vec3(...LUMA))), snow.oneMinus().mul(0.5)).mul(dot(col, vec3(...LUMA)).mul(2.4).add(0.02)), 2.3).mul(lit.mul(0.35).add(0.75)), max(snow, frost.mul(0.7))));
    return haze.over(col.mul(A2.x.mul(0.6).add(0.4)), at);
  })();
  const cs = Float32Array.from([0, 0.55, 0.88, 1, 1.02, 1.5, 1.98, 2, 2.12, 2.45, 3]);
  return kit.mesh(kit.grid(cs, kit.spread(37, 0, 1)), m, N, 0);
}

/** The eye of the wave, at the end of the tunnel or of the tube: a whirl that the water runs down, its foam drawn into arms, a light at the bottom. A kick
 * sends a ring of light down it, the next one behind it, so there are always two or three on their way; a snare lights the arms from the light outward. It
 * turns with the water's own seconds `now`. */
export function eyeOf(kit, P, now) {
  const { S, T, U, u, sh, sst } = kit;
  const { float, vec2, vec3, vec4, mix, max, min, sin, cos, exp, pow, log, length, atan, abs, Fn } = S;
  const place = S.uniform(new T.Vector4(0, 0, 0, 1)); // its middle, its radius
  const ages = S.uniform(new T.Vector4(99, 99, 99, 99)); // the last kicks and the last snare
  const amps = S.uniform(new T.Vector4(0, 0, 0, 0));
  const there = S.uniform(0);
  const m = kit.material('eye', { transparent: true });
  const g = S.positionGeometry;
  m.positionNode = place.xyz.add(vec3(g.x, g.y, 0).mul(place.w));
  const q = S.varying(g.xy, 'eyeQ');
  m.colorNode = Fn(() => {
    // (its bottom lies a little aside, and wanders)
    const p = q.sub(vec2(sin(now.mul(0.31)), cos(now.mul(0.23))).mul(0.12).mul(max(length(q).oneMinus(), 0))).toVar();
    const r = max(length(p), 0.004).toVar();
    const deep = log(r).negate().toVar(); // 0 at the rim, on down the well
    const px = length(place.xyz.sub(S.cameraPosition)).div(place.w.max(1)).mul(0.002).toVar(); // about a pixel, on the disc
    // the water winds down it: what is further down has turned further
    const turn = deep.mul(1.35).add(now.mul(0.5)).mul(P.side).toVar();
    const way = p.div(r).toVar();
    const wound = vec2(way.x.mul(cos(turn)).sub(way.y.mul(sin(turn))), way.x.mul(sin(turn)).add(way.y.mul(cos(turn)))).toVar();
    const n = kit.fbm(vec2(wound.x.mul(1.9).add(3), wound.y.mul(1.9).add(deep.mul(1.5)).add(now.mul(0.45))), 4, 0.4).toVar();
    const small = kit.fbm(vec2(wound.x.mul(5).add(9), wound.y.mul(5).add(deep.mul(4)).add(now.mul(1.1))), 3).x.toVar();
    const a = atan(wound.y, wound.x).toVar();
    const arm = pow(sin(a.mul(3).add(n.x.sub(0.5).mul(5))).mul(0.5).add(0.5), 2.2).toVar();
    // the wall of the well: water, lit from its bottom, in ridges
    const water = mix(u.colB, u.colA, sst(0.2, 2.2, deep.add(n.x.mul(0.8)))).toVar();
    const ridge = n.y.mul(0.5).add(n.x).toVar();
    const lit = exp(r.mul(-2.4)).toVar();
    const col = u.colBase.mul(0.2).add(water.mul(water.add(0.25)).mul(ridge.mul(0.8).add(0.1)).mul(lit.mul(1.5).add(0.18))).toVar();
    // the foam in its arms, torn
    const foam = arm.mul(sst(0.34, 0.66, small.mul(0.65).add(n.x.mul(0.45)))).mul(sst(0.02, 0.2, r)).toVar();
    const flash = exp(ages.w.sub(r.mul(0.22)).max(0).mul(-4.5)).mul(S.step(r.mul(0.22), ages.w)).mul(amps.w).toVar();
    col.addAssign(mix(vec3(0.8), water, 0.35).mul(foam).mul(lit.mul(0.9).add(0.12)));
    col.addAssign(u.colAccent.mul(arm.mul(0.8).add(foam)).mul(flash).mul(1.3));
    // the kicks' rings on their way down
    for (const k of ['x', 'y', 'z']) {
      const at = exp(ages[k].mul(-1.55)).toVar();
      const wide = at.mul(0.055).add(px.mul(1.2));
      const off = r.sub(at).add(n.x.sub(0.5).mul(at).mul(0.16)).div(wide).toVar();
      const ring = exp(off.mul(off).negate()).add(exp(max(off, 0).mul(-0.35)).mul(S.step(0, off)).mul(0.22));
      col.addAssign(mix(u.colA, u.colAccent, k === 'y' ? 0.75 : 0.15).mul(ring).mul(amps[k]).mul(sst(0.03, 0.12, at)).mul(small.mul(0.9).add(0.55)).mul(1.5));
    }
    // the light at the bottom, with rays that turn against the water
    const rays = kit.fbm(vec2(way.x.mul(2.6).add(now.mul(0.2)), way.y.mul(2.6).sub(now.mul(0.16))), 3).x;
    const heart = exp(r.mul(-17)).mul(2.2).add(exp(r.mul(-5)).mul(rays).mul(1.1)).mul(U.bass.mul(0.6).add(0.7)).toVar();
    col.addAssign(mix(sh.env.sunC, u.colAccent, 0.35).mul(heart));
    // (a bright one keeps its colour)
    col.mulAssign(float(1.6).div(max(col.x, max(col.y, col.z)).add(1.6)).mul(1.35));
    return vec4(kit.lib.frost(col, u.frost).mul(u.fade), sst(1, 0.86, length(q).add(abs(small.sub(0.5)).mul(0.1))).mul(min(there, 1)));
  })();
  const mesh = kit.mesh(kit.grid(Float32Array.of(-1, 1), Float32Array.of(-1, 1)), m, null, 6);
  /** `at` as ./waves-forms.js `eyeAt` has it, `z` the place that is measured from. */
  const step = (at, z, song) => {
    place.value.set(at[0], at[1], z - at[2], at[3]);
    there.value = at[4];
    mesh.visible = at[4] > 0.004;
    const { kicks, snares } = song;
    ages.value.set(kicks[0]?.age ?? 99, kicks[1]?.age ?? 99, kicks[2]?.age ?? 99, snares[0]?.age ?? 99);
    const amp = (h) => (h && h.age >= 0 && h.n >= 0 ? h.amp * song.level : 0);
    amps.value.set(amp(kicks[0]), amp(kicks[1]), amp(kicks[2]), amp(snares[0]));
  };
  return { mesh, step };
}
