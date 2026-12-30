/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The record (`land:grooves`), so large that it is a country, in four builds (./grooves-forms.js has their shapes and what in the music
// brings each). The ridges are the sound itself: a cutting head ahead writes each band's level into its own ridge as the disc
// passes, so what was heard a few seconds ago goes by below, and beyond the head lies what was cut a turn ago (made up from the
// seed until then). The lacquer is black and wet looking, or coloured and see-through, or marbled: the sun draws a fan of light
// across the grooves, broken into the cover's colours, and a kick sends light down the groove from the head.
//
// The disc's middle moves with the camera, `RC` to one side of it, and the disc turns by the distance flown, so the flight
// is over the same groove for ever. A place on it is `(turn ahead of the camera, distance from the middle)`. The cylinder lies along the
// flight's line, and what was cut at a time stands at the same place of the way in it as on the disc.

import { hazeOf, otherOf } from './finish.js';
import { BREAK, TURNS, FINE, armOf, armSteps, discOf, gemOf, headOf, shardSteps, shardsOf } from './grooves-bodies.js';
import {
  CUT, EDGE, FORMS, GAP, HEAD, HEAP, LABEL_R, RC, RIDGES, ROLL, WAX, floodOf, levelOf as groundOf, planOf,
} from './grooves-forms.js';
import { fireOf } from './grooves-fire.js';
import { K, createPlay } from './grooves-play.js';
import { noise } from './noise.js';
import { clamp, lerp, mod, near as nearTo, sst } from '../num.js';

const SILENT_GAPS = [9, 27, 35];
const TAU = Math.PI * 2;
/** How far the cylinder's mouth, or its end, is ahead while one build becomes the other, units. */
const mouthOf = (change) => 430 - 520 * change;

/** How much of itself a visit's second build is, at the least: a small change of the music cuts it less deep, heaps it lower, opens it less. */
const BIG = 0.6;
const bigOf = (P, name, s) => (P.forms[1] === name ? lerp(BIG, 1, sst(0.4, 1, s.far)) : 1);

/** The wax at `turn` round the cylinder and `v` across its band: two of the cover's colours that run into each other (`run`), and a little of the third. */
const waxAt = ({ S, U, u, sh, sst }, turn, v) => {
  const run = sh.nd2(S.vec2(turn.mul(0.42).add(U.seed), v.mul(1.3))).x;
  return { run, dye: S.mix(S.mix(u.colB, u.colA, sst(0.32, 0.6, run)), u.colAccent, sst(0.66, 0.85, run).mul(0.7)) };
};

/** The share of the build `name` that a place `ahead` units on has: the first gives way to the second from the needle outward, a cylinder comes
 * and goes from afar. */
export function shareAt(P, name, ahead, c = 0) {
  const [a, b] = P.forms;
  if (name !== a && name !== b) return 0;
  if (c <= 0) return name === a ? 1 : 0;
  if (c >= 1) return name === b ? 1 : 0;
  const w = a === 'wax' || b === 'wax' ? (ahead > mouthOf(c) ? 1 : 0) : sst(0, 1, c * 1.5 - 0.5 * Math.min(Math.abs(ahead - HEAD * RC) / 300, 1));
  return name === b ? w : 1 - w;
}

export const land = {
  name: 'grooves',
  /** High enough to see the grooves bend. */
  lift: 5,
  altMax: 27,
  forms: FORMS,
  plan: (seed, line, r, forms, mood) => ({ ...planOf(r, forms, mood), play: createPlay(seed) }),
  height(P, s, x, z) {
    const d = x - P.line(z);
    // by the flight's line, what the flight will be over once it is there (the disc turns under it, the groove bends away from its line); far off
    // beside it, what stands there now
    const far = sst(60, 140, Math.abs(z - s.z)) * sst(12, 30, Math.abs(d));
    const r = (far < 1 ? (RC - P.side * d) * (1 - far) : 0) + (far > 0 ? Math.hypot(x - P.line(s.z) - P.side * RC, z - s.z) * far : 0);
    let sum = 0;
    for (const name of P.forms) {
      const w = shareAt(P, name, s.z - z, s.form);
      if (w > 0) sum += w * groundOf(P, name, r, d, P.play.pose[K.relief], P.play.pose[K.roll]) * (name === 'wax' ? 1 : bigOf(P, name, s));
    }
    return sum;
  },
  /** What it needs worked out, in steps small enough for a frame. */
  * steps(T) {
    discOf(T);
    yield;
    yield* armSteps(T, 1);
    yield* armSteps(T, -1);
    yield* shardSteps(false);
    yield* shardSteps(true);
  },
  build(kit, P) {
    const {
      S, T, U, sh, sst: sstN, nodes,
    } = kit;
    const {
      Fn, If, float, vec2, vec3, vec4, uniform, positionGeometry, varying, mix, max, min, sin, cos, pow, sqrt, exp, dot, normalize, length, floor, abs, fract, cross, select, cameraPosition,
    } = S;
    const side = P.side;
    const has = (name) => P.forms.includes(name);
    const onDisc = has('hills') || has('canyon');
    // (./grooves-fire.js: ./mix-stand.js plays it)
    const fire = onDisc && kit.over.fire ? fireOf(kit) : null;
    const change = uniform(0);
    const big2 = uniform(1);
    const big = (name) => (P.forms[1] === name ? big2 : float(1));
    /** The share the build `name` has of a place `ahead` units on. */
    const shareOf = (name, ahead) => {
      if (!has(name)) return float(0);
      const w = has('wax') ? S.step(change.mul(-520).add(430), ahead).mul(sstN(0, 0.001, change)) : sstN(0, 1, change.mul(1.5).sub(min(abs(ahead.sub(HEAD * RC)).div(300), 1).mul(0.5)));
      return P.forms[1] === name ? w : float(1).sub(w);
    };
    // what is cut into each ridge at each of the disc's `TURNS` places
    const cut = new Float32Array(RIDGES * TURNS);
    const half = new Uint16Array(RIDGES * TURNS);
    const bandOf = Array.from({ length: RIDGES }, (_, i) => Math.min(47, Math.round(2 + Math.abs(i - (RC - LABEL_R) / GAP) * 1.9)));
    for (let t = 0; t < TURNS; t++) {
      const beat = ((t * (TAU / TURNS) * RC) / 11) * (P.bpm / 60);
      const part = 0.55 + 0.6 * noise(t * 0.011 + P.off, 1.5);
      const hit = Math.exp(-(beat - Math.floor(beat)) * 3.2);
      for (let i = 0; i < RIDGES; i++) {
        const low = Math.exp(-bandOf[i] / 9);
        const v = part * (low * (0.3 + 0.7 * hit) + (1 - low) * (0.12 + 0.95 * noise(Math.floor(beat * 2) * 1.7 + P.off, i * 0.63) ** 2) * (0.6 + 0.4 * Math.exp(-((beat * 2) % 1) * 2.2)));
        cut[t * RIDGES + i] = SILENT_GAPS.includes(i) ? 0 : clamp(v);
      }
    }
    // a cutter has weight: the levels are eased along the groove
    for (let pass = 0; pass < 9; pass++) {
      const was = cut.slice();
      for (let t = 0; t < TURNS; t++) {
        const at = t * RIDGES;
        const before = ((t + TURNS - 1) % TURNS) * RIDGES;
        const after = ((t + 1) % TURNS) * RIDGES;
        for (let i = 0; i < RIDGES; i++) cut[at + i] = (was[before + i] + 2 * was[at + i] + was[after + i]) / 4;
      }
    }
    const half1 = (k) => { half[k] = T.DataUtils.toHalfFloat(cut[k]); };
    for (let k = 0; k < cut.length; k++) half1(k);
    const tex = new T.DataTexture(half, RIDGES, TURNS, T.RedFormat, T.HalfFloatType);
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.wrapT = T.RepeatWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    const spin = uniform(0);
    const middle = uniform(new T.Vector3());
    const kicks = S.uniformArray(Array.from({ length: 4 }, () => new T.Vector4(99, 0, 0, 0)), 'vec4');
    const high = uniform(P.high);
    const deep = uniform(CUT.deep * P.deep);
    const wall = uniform(CUT.wall * P.wide + 2);
    const roughK = uniform(P.rough);
    const lacquer = uniform(HEAP.water);
    // what plays (./grooves-play.js)
    const poseA = uniform(new T.Vector4(1, 1, 0, 0)); // relief, glow, whole, hill
    const poseB = uniform(new T.Vector4(0, 0, 0, 99)); // comb, dots, roll, the drop's age
    const poseC = uniform(new T.Vector4(0, 1, 0, 1)); // the count, the drop's side, the needle's lift, the light of day
    const coil = uniform(0); // how far the cylinder has turned

    const { headX, headZ } = headOf(side);
    const levelOf = (i, turn) => S.texture(tex, vec2(i.add(0.5).div(RIDGES), turn.div(TAU))).level(0).x;

    const nz = (x, y) => kit.exact(vec2(x, y)).x;
    /** How high the sound stands at a place: from the needle outward as it is set down. */
    const upAt = (ahead, r) => {
      const far = length(vec2(ahead.sub(HEAD * RC), r.sub(RC)));
      return poseA.x.mul(mix(float(0.08), float(1), sstN(-8, 34, poseB.w.mul(330).sub(far))));
    };
    /** The hills at `(turn on the disc, distance from the middle)`. */
    const hills = (turn, r, on, up) => {
      const g = r.sub(LABEL_R).div(GAP).toVar();
      const i = S.clamp(floor(g), 0, RIDGES - 1).toVar();
      const f = g.sub(i).toVar();
      const v = levelOf(i, turn).toVar();
      const tall = sstN(7, 62, abs(r.sub(RC))).mul(10.5).add(1.1).add(sstN(0, 30, r.sub(RC)).mul(1.5)).mul(high).toVar();
      // the cuts of a drop: every other ridge, dots as on a platter's edge, a swell across the grooves; each a step on with every beat
      // (worked out only while one of them plays)
      If(poseB.x.add(poseB.y).greaterThan(0.001), () => {
        const beside = sstN(6, 20, abs(r.sub(RC)));
        const comb = abs(fract(i.add(poseC.x).mul(0.5)).sub(0.5)).mul(2).mul(1.65).add(0.15);
        const dots = sstN(-0.25, 0.45, sin(turn.mul(110).add(i.add(poseC.x).mul(Math.PI)))).mul(1.5).add(0.12);
        tall.mulAssign(mix(float(1), comb, poseB.x.mul(beside)).mul(mix(float(1), dots, poseB.y.mul(beside))));
      });
      const swell = float(0).toVar();
      If(poseB.z.add(poseA.w).greaterThan(0.001), () => {
        swell.assign(sin(abs(r.sub(RC)).mul(0.11).sub(poseC.x.mul(Math.PI / 2))).mul(0.5).add(0.5).mul(ROLL).mul(poseB.z).add(nz(turn.mul(9).add(U.seed), r.mul(0.02)).mul(9).mul(poseA.w)).mul(sstN(9, 45, abs(r.sub(RC)))));
      });
      // a flat land the tool left standing, its edges worn, and the deep narrow cut between two, which wavers with the sound
      const w = abs(f.sub(0.5).add(v.mul(0.1).mul(sin(turn.mul(96).add(i.mul(2.4)))))).mul(2).toVar();
      const crest = sstN(1.02, 0.62, w).toVar();
      // the note itself, fast ripples along the land's top
      v.addAssign(v.mul(0.11).mul(roughK).mul(sin(turn.mul(128).add(i.mul(1.7))).add(sin(turn.mul(209).add(i)).mul(0.6))));
      return v.mul(0.86).add(0.14).mul(tall).mul(crest).mul(up).add(swell).mul(on).sub(sstN(0.66, 1, w).mul(1.5).mul(on).mul(min(up, 1)));
    };
    /** A place across the canyon: `(how far from the middle of its groove, the walls' waver with it, which groove)`. The one wall has the low half of
     * the bands on its side of the flight's ridge, the other the other's. */
    const acrossCut = Fn(([turn, r]) => {
      const q = r.sub(RC).div(CUT.pitch).toVar();
      const j = floor(q.add(0.5)).toVar();
      const u = q.sub(j).mul(CUT.pitch).toVar();
      const one = S.sign(u).toVar();
      const t = turn.add(j.mul(0.37)).toVar();
      const low = levelOf(float(21), t);
      const mid = levelOf(one.mul(5).add(21), t);
      const fine = levelOf(one.mul(12).add(21), t);
      const sway = sin(t.mul(34).sub(poseC.x.mul(Math.PI / 2))).mul(3).mul(poseB.z);
      // (little of it at the bottom, where the flight is)
      const waver = low.mul(3.4).mul(sin(t.mul(27))).add(mid.mul(2.6).mul(sin(t.mul(58).add(one)))).add(fine.mul(1.5).mul(roughK).mul(sin(t.mul(121).add(one.mul(2))))).add(sway).mul(sstN(3, 11, abs(u)).mul(0.82).add(0.18)).mul(min(poseA.x, 1.35));
      return vec3(u, u.add(waver), j);
    });
    const canyon = (turn, r, on) => {
      const c = acrossCut(turn, r).toVar();
      const u = abs(c.y).toVar();
      const x = S.clamp(u.sub(CUT.floor - 2.5).div(wall.sub(CUT.floor - 2.5)), 0, 1).toVar();
      const slope = mix(x, x.mul(x).mul(float(3).sub(x.mul(2))), 0.62).toVar();
      // the cuts of a drop: the walls in steps, the walls in teeth
      const five = x.mul(4.999).add(fract(poseC.x.mul(0.5)).mul(2).mul(0.5)).toVar();
      slope.assign(mix(slope, min(floor(five).add(sstN(0.55, 1, fract(five))).div(5), 1), poseB.x.mul(sstN(0.16, 0.34, x))));
      slope.mulAssign(float(1).sub(sstN(-0.2, 0.5, sin(turn.mul(64).add(poseC.x.mul(Math.PI)).add(select(c.x.greaterThan(0), 0, Math.PI)))).mul(sstN(0.25, 0.7, x)).mul(0.5).mul(poseB.y)));
      const lip = u.sub(wall).toVar();
      return slope.mul(deep).mul(float(1).sub(poseA.w.mul(0.42))).add(exp(lip.mul(lip).mul(-0.16)).mul(1.5)).mul(on);
    };
    /** The height at `(turn on the disc, distance from the middle)`, `ahead` units on. */
    const relief = Fn(([turn, r, ahead]) => {
      const g = r.sub(LABEL_R).div(GAP).toVar();
      const on = sstN(0, 0.4, g).mul(sstN(RIDGES, RIDGES - 0.4, g)).toVar();
      const y = float(0).toVar();
      const up = upAt(ahead, r).toVar();
      // (the one that has no part here is not worked out)
      for (const [name, of] of [['hills', () => hills(turn, r, on, up)], ['canyon', () => canyon(turn, r, on)]]) {
        if (!has(name)) continue;
        const w = shareOf(name, ahead).toVar();
        If(w.greaterThan(0), () => { y.addAssign(of().mul(w).mul(big(name))); });
      }
      // (it is flat before it breaks)
      if (has('broken')) { const w = shareOf('broken', ahead).toVar(); y.mulAssign(sstN(0.3, 0.05, w)); y.subAssign(sstN(0.36, 0.7, w).mul(34)); }
      const rim = sstN(EDGE + 6, EDGE + 1.5, r).mul(sstN(EDGE - 1, EDGE + 1.5, r)).mul(1.6);
      const label = sstN(LABEL_R - 1.5, LABEL_R - 4, r).mul(1.2);
      return y.add(rim).add(label).sub(sstN(EDGE + 5, EDGE + 14, r).mul(30));
    });

    /** The record's own look at a place of its face: `r` from the middle, `turn` round it, `tan` and `rad` the groove's direction and the one across it,
     * `n` the face's normal, `ahead` units on. `on` tells the build: the hills' ridges, the canyon's walls or a flat piece; `mixed` is the vinyl's
     * mix there where a corner has it already. */
    const mixedN = (r, turn) => {
      const disc = vec2(cos(turn), sin(turn)).mul(r).toVar();
      return kit.fbm(disc.mul(0.013).add(sh.nd2(disc.mul(0.02).add(7)).yz.mul(0.4)), 2).x;
    };
    const record = ({
      p, V, dist, vd, r, turn, tan, rad, n0, ahead, on, w, own = null, mixed = null,
    }) => {
      const near = sstN(70, 12, dist).toVar();
      const far = sstN(260, 90, dist).toVar();
      const g = r.sub(LABEL_R).div(GAP).toVar();
      const i = floor(g).toVar();
      const f = g.sub(i).toVar();
      const v = levelOf(S.clamp(i, 0, RIDGES - 1), turn).toVar();
      const label = sstN(LABEL_R - 3, LABEL_R - 4, r).toVar();
      const body = float(1).sub(label).mul(sstN(EDGE + 1, EDGE, r)).toVar();
      const ridge = abs(f.sub(0.5)).mul(2).toVar();
      const land0 = sstN(0.8, 0.62, ridge);
      // the grooves within the grooves, and the tool's own marks along them
      const fineG = r.mul(3.2).add(v.mul(0.25).mul(sin(turn.mul(420).add(i)))).toVar();
      const landA = float(1).toVar();
      const up = float(1).toVar();
      const cutN = vec3(0, 0, 0).toVar();
      if (on === 'canyon') {
        cutN.assign(acrossCut(turn, r));
        up.assign(S.clamp(p.y.div(deep), 0, 1));
        fineG.assign(cutN.y.mul(2.3));
        landA.assign(mix(float(0.75), float(1), up));
      } else if (on === 'hills') landA.assign(land0);
      else {
        // a piece shows its songs as bands, dull where it was loud, a bright gap between two
        fineG.assign(r.mul(2.6).add(v.mul(0.4).mul(sin(turn.mul(420).add(i)))));
        landA.assign(mix(float(0.35), float(1), sstN(0.02, 0.3, v.add(0.12))));
      }
      const saw = fract(fineG).sub(0.5).toVar();
      const land = landA.mul(body).toVar();
      const thin = sstN(on === 'hills' ? 75 : 95, 18, dist).mul(land).toVar();
      const micro = saw.mul(2).mul(thin);
      const inkN = sstN(0.5, 0.36, abs(saw)).mul(thin).toVar();
      const wear = kit.fbm(vec2(r.mul(0.55), turn.mul(RC * 0.05)), 2).toVar();
      // (scratches only as far as a pixel still holds them)
      const scratch = vec3(0.5, 0, 0).toVar();
      const held = sstN(110, 60, dist).toVar();
      If(held.greaterThan(0), () => { scratch.assign(mix(scratch, kit.fbm(vec2(r.mul(2.1), turn.mul(RC * 0.35)), on === 'canyon' ? 1 : 2), held)); });
      const finest = on === 'broken' ? fract(r.mul(15.6)).sub(0.5).mul(sstN(20, 5, dist)).mul(land).mul(0.55) : 0;
      const n = normalize(normalize(n0).add(rad.mul(micro.mul(0.42).add(finest).add(wear.y.mul(0.05)).add(scratch.y.mul(0.06).mul(near)))).add(tan.mul(scratch.z.mul(0.05).mul(near)))).toVar();
      // black lacquer, a little of the cover's colour in it, or vinyl with more; the label is printed paper
      const lac = kit.u.colBase.mul(0.05).add(vec3(0.004)).add(kit.u.colB.mul(0.006)).toVar();
      const seenThrough = vec3(0).toVar();
      const L = sh.env.sunDir;
      const sun = sh.env.sunC.mul(sh.env.sunI).toVar();
      if (P.vinyl > 0) {
        const swirl = (mixed ?? mixedN(r, turn)).toVar();
        // (the pieces are of more than one pressing)
        if (own) swirl.addAssign(own.sub(0.5).mul(0.7));
        const dye = (P.vinyl === 2 ? mix(mix(kit.u.colA, kit.u.colB, sstN(0.44, 0.52, swirl)), kit.u.colAccent, sstN(0.62, 0.66, swirl)) : mix(kit.u.colB, kit.u.colA, sstN(0.3, 0.7, swirl))).toVar();
        lac.addAssign(dye.mul(P.vinyl === 2 ? 0.17 : 0.11));
        const back = pow(max(dot(vd, L), 0), 3).mul(0.7).add(max(dot(n.negate(), L), 0).mul(0.5)).add(0.05);
        seenThrough.assign(dye.mul(sun).mul(back).mul(0.4).mul(body).mul(wear.x.mul(0.5).add(0.6)));
      }
      const ringP = fract(r.div(LABEL_R).mul(P.print)).toVar();
      const print = mix(mix(kit.u.colA, kit.u.colB, sstN(0.44, 0.5, ringP)), kit.u.colAccent, sstN(0.86, 0.9, ringP)).mul(0.5)
        .mul(wear.x.mul(0.5).add(0.6)).mul(sstN(0.02, 0.05, abs(fract(turn.mul(6 / Math.PI)).sub(0.5))).mul(0.35).add(0.65));
      const alb = mix(lac, print, label).toVar();
      const open = on === 'hills' ? sstN(1.02, 0.6, ridge).mul(0.8).add(0.2) : on === 'canyon' ? pow(up, 0.8).mul(0.75).add(0.25) : float(1);
      const ao = mix(float(1), open.mul(mix(float(1), inkN.mul(0.7).add(0.3), thin)), body).toVar();
      // the fan of light grooves throw: a lobe round the groove's own direction, split into the cover's colours
      const h = normalize(L.sub(vd)).toVar();
      const th = dot(tan, h).toVar();
      const arc = sqrt(max(float(1).sub(th.mul(th)), 0)).toVar();
      const nh = max(dot(n, h), 0).toVar();
      const order = dot(rad, L.sub(vd)).mul(2.3).add(r.mul(0.004)).add(wear.x.mul(0.5)).toVar();
      const hue = fract(order);
      const split = mix(mix(kit.u.colA, kit.u.colB, sstN(0, 0.45, hue)), mix(kit.u.colAccent, kit.u.colA, sstN(0.7, 1, hue)), sstN(0.35, 0.75, hue));
      const fan = split.mul(pow(arc, 260).mul(1.1).add(pow(arc, 40).mul(0.34))).mul(pow(nh, 9).mul(0.8).add(pow(nh, 2).mul(0.35))).mul(wear.x.mul(1.5).add(scratch.x.mul(0.8)).sub(0.45)).mul(sun).mul(body).mul(ao).toVar();
      // the fresh cut is still hot, and cools as it goes by; a kick runs back along it
      const cool = float(HEAD * RC).sub(ahead).toVar();
      const fresh = sstN(-1, 1, cool).mul(exp(max(cool, 0).mul(-0.028))).toVar();
      let run = float(0);
      for (let k = 0; k < 4; k++) {
        const e = kicks.element(k);
        const d = cool.sub(e.x.mul(95)).toVar();
        run = run.add(exp(d.mul(d).mul(-0.006)).mul(e.y).mul(exp(e.x.mul(-1.3))));
      }
      run = run.toVar();
      const emit = vec3(0).toVar();
      if (on === 'hills') {
        const bottom = pow(sstN(0.82, 1, ridge), 2.4);
        const lit = bottom.mul(fresh.mul(0.95).add(run.mul(1.5)).add(0.05)).add(fresh.mul(v).mul(v).mul(sstN(0.8, 0.1, ridge)).mul(inkN).mul(0.2)).mul(body).mul(v.mul(0.8).add(0.3)).mul(sstN(80, 20, abs(r.sub(RC))).mul(0.75).add(0.25));
        emit.assign(mix(kit.u.colAccent, kit.u.colA, sstN(0.3, 0.9, fract(i.mul(0.381)))).mul(lit).mul(2.1).mul(far.mul(0.8).add(0.2)));
      } else if (on === 'canyon') {
        // light runs along the bottom, thinner than the floor, and up the walls in the threads the sound has cut
        const own = sstN(0.5, 0.2, abs(cutN.z)).toVar();
        const line = exp(abs(cutN.y).mul(-0.85)).toVar();
        const lit = line.mul(fresh.mul(1.2).add(run.mul(1.7)).add(0.1)).add(inkN.oneMinus().mul(sstN(0.75, 0.1, up)).mul(fresh.mul(0.18).add(run.mul(0.35))).mul(thin));
        emit.assign(mix(kit.u.colAccent, kit.u.colA, sstN(0.05, 0.7, up)).mul(lit).mul(own.mul(0.8).add(0.2)).mul(body).mul(1.7));
        // what the bottom throws on the walls
        emit.addAssign(kit.u.colAccent.mul(exp(up.mul(-5))).mul(fresh.mul(0.16).add(run.mul(0.3)).add(0.015)).mul(own).mul(body).mul(wear.x.add(0.4)));
      }
      // the head's own lamp on the lacquer round it
      if (on !== 'broken') {
        const hx = p.x.sub(middle.x.add(on === 'canyon' ? gemX : headX)).toVar();
        const hz = p.z.sub(middle.z.add(on === 'canyon' ? gemZ : headZ)).toVar();
        const pool = float(1).div(hx.mul(hx).add(hz.mul(hz)).mul(on === 'canyon' ? 0.006 : 0.012).add(1)).toVar();
        emit.addAssign(kit.u.colAccent.mul(pool.mul(pool)).mul(max(n.y, 0).mul(0.25).add(inkN.mul(0.3)).add(0.05)).mul(U.bass.mul(1.4).add(0.8)).mul(body));
        if (fire) emit.addAssign(fire.on({ r, cool, p, up: max(n.y, 0), grain: wear.x }).mul(body));
      }
      if (on === 'broken') {
        const from = vec2(L.z, L.x.negate()).toVar();
        from.mulAssign(select(from.x.mul(side).greaterThan(0), -1, 1));
        const h2 = normalize(normalize(vec3(from.x, 0.55, from.y.mul(0.5).add(0.3))).sub(vd)).toVar();
        const th2 = dot(tan, h2).toVar();
        const run2 = sqrt(max(float(1).sub(th2.mul(th2)), 0)).toVar();
        emit.addAssign(otherC.mul(pow(run2, 14).mul(0.3).add(0.05)).mul(pow(max(dot(n, h2), 0), 5)).mul(wear.x.mul(1.4).add(scratch.x.mul(0.6)).sub(0.3)).mul(body).mul(ao).mul(own ? own.mul(0.9).add(0.35) : 1));
      }
      const rough = mix(wear.x.mul(0.16).add(0.1), float(0.7), label);
      const col = kit.light({
        p, n, vd, alb, rough, f0: float(0.05), ao, gloss: mix(float(0.95), float(0.15), label), emit: fan, thru: P.vinyl > 0 ? seenThrough : null, edge: float(0.6), rim: 0.05,
      }).mul(poseC.w).add(emit.mul(poseA.y));
      return w ? col.mul(w) : col;
    };

    // a broken record is lit from the side as well, in the colour of the set that is least like the sky: light that runs over its grooves
    const otherC = has('broken') ? otherOf(kit, 'b') : null;

    const objects = [];
    if (fire) objects.push(...fire.objects);
    // what only one of the two builds has, with the build it is for: while that one has no part in the picture it draws no corner
    const parts = [];
    const partOf = (name, mesh) => { objects.push(mesh); parts.push([name, mesh.geometry]); };
    // the diamond's place: in the middle of the flight's own groove
    const GEM_AT = HEAD + 0.02;
    const gemX = -side * Math.cos(GEM_AT) * RC;
    const gemZ = -Math.sin(GEM_AT) * RC;
    if (onDisc) {
      const place = Fn(([ahead, r]) => vec3(
        middle.x.sub(cos(ahead).mul(r).mul(side)), relief(ahead.add(spin), r, ahead.mul(RC)).sub(has('wax') ? shareOf('wax', ahead.mul(RC)).mul(60) : 0), middle.z.sub(sin(ahead).mul(r)),
      ));
      const m = kit.material('grooves');
      const ahead = positionGeometry.y.sub(fract(spin.div(FINE * 3)).mul(FINE * 3)).toVar();
      const rr = positionGeometry.x;
      const at0 = place(ahead, rr);
      const at = varying(at0, 'gAt');
      const haze = hazeOf(kit, 'g').of(at0);
      const nrm = varying(kit.normalOf((a, b) => place(a, b), ahead, rr, float(FINE), float(0.3)).mul(-side), 'gN');
      const vq = varying(vec2(ahead, rr), 'gQ');
      const mixed = P.vinyl > 0 ? varying(Fn(() => mixedN(rr, ahead.add(spin)))(), 'gMixed') : null;
      m.positionNode = at0;
      m.colorNode = Fn(() => {
        const V = at.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const tan = normalize(vec3(sin(vq.x).mul(side), 0, cos(vq.x).negate())).toVar();
        const rad = normalize(vec3(cos(vq.x).mul(-side), 0, sin(vq.x).negate())).toVar();
        const of = {
          p: at, V, dist, vd, r: vq.y, turn: vq.x.add(spin).toVar(), tan, rad, n0: nrm, ahead: vq.x.mul(RC).toVar(), mixed,
        };
        if (!(has('hills') && has('canyon'))) return haze.over(record({ ...of, on: has('hills') ? 'hills' : 'canyon' }), at);
        const col = vec3(0).toVar();
        const w = shareOf(P.forms[1], of.ahead).toVar();
        If(w.lessThan(1), () => { col.addAssign(record({ ...of, on: P.forms[0], w: float(1).sub(w) })); });
        If(w.greaterThan(0), () => { col.addAssign(record({ ...of, on: P.forms[1], w })); });
        return haze.over(col, at);
      })();
      if (has('hills') && has('canyon')) objects.push(kit.mesh(discOf(T), m)); else partOf(has('hills') ? 'hills' : 'canyon', kit.mesh(discOf(T), m));

      // the arm: a tapered tube with its collars from a tower off the disc, a flat bevelled shell, the cartridge under it with its
      // four wires, the needle's holder, and the weight behind the tower; in the canyon a diamond on its rod, down in the groove.
      // `aK` the stuff: 0 brushed metal, 1 black, 2 lit, 3 gold, 4 stone
      const armFor = (name, geometry, foot, deg) => {
        const am = kit.material('arm');
        const [sn, cs] = [Math.sin(deg), Math.cos(deg)];
        const turned = (q) => vec3(q.x.mul(cs).sub(q.z.mul(sn)), q.y, q.x.mul(sn).add(q.z.mul(cs)));
        const w = shareOf(name, float(HEAD * RC));
        // (it is lifted out as its build goes)
        const shake = name === 'canyon' ? U.swing.mul(0.5).mul(sin(U.t.mul(31))) : 0;
        const armAt = turned(S.positionGeometry).add(vec3(middle.x.add(foot[0]).add(shake), float(1).sub(w).mul(90).add(poseC.z.mul(name === 'canyon' ? 7 : 11)), middle.z.add(foot[1])));
        const aw = varying(armAt, 'hAt');
        const an = varying(turned(S.normalGeometry), 'hN');
        const at1 = varying(S.attribute('aT', 'float'), 'hT');
        const ak = varying(S.attribute('aK', 'float'), 'hK');
        am.positionNode = armAt;
        am.colorNode = Fn(() => {
          const V = aw.sub(cameraPosition).toVar();
          const dist = length(V).toVar();
          const vd = V.div(dist).toVar();
          const brush = kit.fbm(vec2(at1.mul(900), aw.y.mul(3)), 2).toVar();
          const wear = kit.fbm(vec2(aw.x.mul(0.5).add(aw.z.mul(0.3)), aw.y.mul(0.7)), 3).toVar();
          const n = normalize(normalize(an).add(vec3(brush.y.mul(0.05), wear.y.mul(0.03), brush.y.mul(0.05)))).toVar();
          const black = sstN(0.5, 0.9, ak).mul(sstN(1.5, 1.1, ak)).toVar();
          const lit = sstN(1.5, 1.9, ak).mul(sstN(2.5, 2.1, ak)).toVar();
          const gold = sstN(2.5, 2.9, ak).mul(sstN(3.5, 3.1, ak)).toVar();
          const stone = sstN(3.5, 3.9, ak).toVar();
          const alb = mix(mix(mix(vec3(0.2, 0.205, 0.22), vec3(0.018), black), vec3(0.5, 0.31, 0.1), gold), kit.u.colA.mul(0.03).add(0.01), stone).toVar();
          const down = max(n.y.negate(), 0);
          // the cut below lights it from under
          const hx = aw.x.sub(middle.x.add(foot[0]));
          const hz = aw.z.sub(middle.z.add(foot[1]));
          const under = float(1).div(hx.mul(hx).add(hz.mul(hz)).add(aw.y.mul(aw.y)).mul(name === 'canyon' ? 0.012 : 0.03).add(1)).mul(down.mul(0.9).add(0.12)).mul(U.bass.mul(1.5).add(0.8));
          const emit = kit.u.colAccent.mul(lit.mul(U.mid.mul(1.2).add(1.1)).add(under)).toVar();
          let mirror = null;
          if (name === 'canyon') {
            // light bent through the stone: behind each face many small ones, each of which sends another part of the sky or of the sun's fire
            // back, and the cut's own glow comes up from its tip
            const mid3 = aw.sub(vec3(middle.x.add(foot[0]), 9, middle.z.add(foot[1]))).toVar();
            const round = S.atan(mid3.z, mid3.x).mul(16 / TAU).toVar();
            const slant = mid3.y.mul(0.34);
            const [fa, fb] = [round.add(slant).toVar(), round.sub(slant).toVar()];
            const face = floor(fa).add(floor(fb).mul(37)).toVar();
            const [h1, h2, h3] = [nodes.lattice(face, 5).toVar(), nodes.lattice(face, 91).toVar(), nodes.lattice(face, 407).toVar()];
            const bent = normalize(S.refract(vd, n, float(0.6)).add(vec3(h1.sub(0.5), h2.sub(0.35), h3.sub(0.5)).mul(1.7))).toVar();
            const back = sh.skyBase(normalize(vec3(bent.x, abs(bent.y).add(0.05), bent.z))).toVar();
            const to = max(dot(bent, sh.env.sunDir), 0).toVar();
            const fire = vec3(pow(to, 26), pow(max(to.sub(0.012), 0), 30), pow(max(to.sub(0.03), 0), 36)).mul(sh.env.sunC).mul(sh.env.sunI).mul(1.4);
            const seam = min(abs(fract(fa).sub(0.5)), abs(fract(fb).sub(0.5))).oneMinus().sub(0.5).mul(2).toVar();
            const tint = mix(kit.u.colAccent, kit.u.colA, h2);
            const inside = back.mul(h3.mul(h3).mul(1.7).add(0.04)).add(fire).add(tint.mul(h1.mul(h1).mul(h1)).mul(0.5)).mul(seam.mul(0.25).add(0.8)).toVar();
            emit.addAssign(stone.mul(inside.add(mix(kit.u.colAccent, kit.u.colA, sstN(0, 15, aw.y)).mul(exp(aw.y.mul(-0.3))).mul(U.bass.mul(1.6).add(1.1)))));
            mirror = sh.skyBase(normalize(S.reflect(vd, n).add(vec3(0, 0.1, 0))));
          }
          const col = kit.light({
            p: aw, n, vd, alb, rough: mix(mix(brush.x.mul(0.22).add(0.2), wear.x.mul(0.2).add(0.24), black), float(0.05), stone), f0: mix(mix(mix(float(0.56), float(0.05), black), float(0.7), gold), float(0.17), stone), ao: n.y.mul(0.35).add(0.65), gloss: float(1), emit, mirror,
          });
          return kit.finish(col, aw, V, dist, sh.mistI(V, dist));
        })();
        return kit.mesh(geometry, am);
      };
      if (has('hills')) partOf('hills', armFor('hills', armOf(T, side), [0, 0], 0));
      if (has('canyon')) partOf('canyon', armFor('canyon', gemOf(T), [gemX, gemZ], -side * GEM_AT * 0.8));

      // chips of lacquer off the head, bright, falling behind it
      const cut = P.forms.find((name) => name === 'hills' || name === 'canyon');
      const [cx, cz] = cut === 'hills' ? [headX + side * 2, headZ + 3.6] : [gemX, gemZ + 2];
      objects.push(kit.cards('chips', 150, (i) => {
        const h = kit.lib.h11(i.mul(1.71));
        const h2 = kit.lib.h11(i.mul(2.93).add(5));
        const age = fract(U.t.mul(h.mul(0.25).add(0.4)).add(h2)).toVar();
        const go = age.mul(2.4);
        return vec3(middle.x.add(cx), 1.2, middle.z.add(cz)).add(vec3(h.sub(0.5).mul(9), h2.mul(9).add(3).sub(go.mul(5)), h2.mul(12).add(4)).mul(go));
      }, (i) => kit.lib.h11(i.mul(7.7)).mul(0.13).add(0.05), (i, q, dist) => {
        const h2 = kit.lib.h11(i.mul(2.93).add(5));
        const age = fract(U.t.mul(kit.lib.h11(i.mul(1.71)).mul(0.25).add(0.4)).add(h2));
        return vec4(mix(vec3(1), kit.u.colAccent, 0.7).mul(2.4), kit.disc(q).mul(float(1).sub(age)).mul(U.mid.mul(0.9).add(0.12)).mul(sstN(260, 120, dist)).mul(shareOf(cut, float(HEAD * RC))));
      }));
    }

    if (has('broken')) {
      const m = kit.material('pieces');
      const shard = S.attribute('aShard', 'vec3');
      const many = P.shards > 0.6;
      // how far a piece reaches from its middle
      const wide = ((many ? BREAK.many : BREAK.few) / BREAK.across) * 0.55;
      const [cs, sn] = [cos(spin).toVar(), sin(spin).toVar()];
      /** From the disc's own frame, which turns, to the world's directions. */
      const turned = (v) => vec3(v.x.mul(cs).add(v.z.mul(sn)).mul(-side), v.y, v.z.mul(cs).sub(v.x.mul(sn)).negate());
      const N = S.normalGeometry;
      const vT = S.varyingProperty('vec3', 'bT');
      const vN = S.varyingProperty('vec3', 'bN');
      const vR = S.varyingProperty('vec3', 'bR');
      const vQ = S.varyingProperty('vec4', 'bQ');
      const made = Fn(() => {
        const mid = turned(vec3(shard.x, 0, shard.y)).toVar();
        const rc = length(shard.xy).toVar();
        const ahead = S.atan(mid.z.negate(), mid.x.mul(-side)).mul(RC).toVar();
        const w = shareOf('broken', ahead).toVar();
        const h = (k) => nodes.lattice(shard.z.add(k * 57), float(k * 31).add(U.seed));
        const d = rc.sub(RC).toVar();
        const out = sstN(HEAP.lane + 3, HEAP.full, abs(d)).toVar();
        // (what heaves a piece as a whole begins where none of it reaches into the lane any more)
        const outer = sstN(HEAP.lane + wide, HEAP.full + wide * 0.5, abs(d)).toVar();
        // (together and flat they are the record again)
        const heave = sstN(0.4, 1, w).mul(big('broken')).mul(float(1).sub(poseA.z)).mul(mix(float(0.05), float(1), sstN(-8, 60, poseB.w.mul(260).sub(length(vec2(ahead.sub(HEAD * RC), rc.sub(RC))))))).toVar();
        const swell = sin(abs(rc.sub(RC)).mul(0.09).sub(poseC.x.mul(Math.PI / 2))).mul(8).mul(poseB.z);
        const hopped = max(sin(h(8).mul(TAU).add(poseC.x.mul(Math.PI))), 0).mul(11).mul(poseB.y);
        // most lie tilted, some stand; those near each other lean the same way, so that they heap up as ice does
        const drift = kit.exact(shard.xy.mul(0.017).add(U.seed)).x.toVar();
        const stands = sstN(0.5, 0.75, h(1).add(drift.sub(0.5).mul(0.9))).toVar();
        const lean = mix(mix(h(2).mul(0.36).add(0.05), h(3).mul(0.6).add(0.72), stands), float(1.2), poseB.x).mul(out).add(h(2).sub(0.5).mul(0.3)).mul(heave).toVar();
        // the axis: across the grooves (the far edge up, its face to the flight), or along them (the outer edge up)
        const way = mix(drift.sub(0.5).mul(3.4).add(h(4).sub(0.5).mul(1.1)).add(select(d.greaterThan(0), 0.5, -0.5)), poseC.x.mul(Math.PI / 4), poseB.x).toVar();
        const rad = shard.xy.div(rc).toVar();
        const along = vec2(rad.y.negate(), rad.x).toVar();
        const axis2 = rad.mul(cos(way)).add(along.mul(sin(way)));
        const axis = vec3(axis2.x, 0, axis2.y).toVar();
        const float1 = sin(U.t.mul(0.4).add(h(5).mul(TAU))).toVar();
        const lift = out.mul(stands.mul(h(6).mul(11).add(7)).add(h(6).mul(4)).add(0.4)).add(outer.mul(swell.add(hopped))).add(h(6).sub(0.35).mul(2.8).mul(heave)).add(float1.mul(0.22)).add(U.swing.mul(out.mul(1.4).add(0.25)).mul(h(5))).mul(heave).add(HEAP.level * 0.35);
        const [c, s] = [cos(lean.negate()).toVar(), sin(lean.negate()).toVar()];
        const roll = (v) => v.mul(c).add(cross(axis, v).mul(s)).add(axis.mul(dot(axis, v)).mul(float(1).sub(c)));
        // (each smaller than its cell, one more than the next: the dark between them)
        const less = float(1).sub(heave.mul(h(9).mul(0.07).add(0.035))).toVar();
        const rel = S.positionGeometry.sub(vec3(shard.x, 0, shard.y)).mul(vec3(less, 1, less));
        const at = turned(roll(rel).add(vec3(shard.x, 0, shard.y))).add(vec3(0, lift, 0)).toVar();
        const r = length(S.positionGeometry.xz);
        const p2 = S.positionGeometry.xz.div(max(r, 0.01));
        vN.assign(turned(roll(N)));
        vT.assign(turned(roll(vec3(p2.y.negate(), 0, p2.x))));
        vR.assign(turned(roll(vec3(p2.x, 0, p2.y))));
        vQ.assign(vec4(S.positionGeometry.xz, S.positionGeometry.y, h(7)));
        // (whole, it is the disc's own sheet that shows)
        return select(w.lessThan(0.32), vec3(middle.x, -90, middle.z), at.add(vec3(middle.x, 0, middle.z)));
      });
      const place = made();
      const at = varying(place, 'bAt');
      const mist = kit.mistOf(place, 'b');
      m.positionNode = place;
      m.colorNode = Fn(() => {
        const V = at.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const n0 = normalize(vN).toVar();
        const tan = normalize(vT).toVar();
        const rad = normalize(vR).toVar();
        const face = sstN(-0.12, -0.02, vQ.z).add(sstN(-1.9, -2.2, vQ.z)).toVar();
        const r = length(vQ.xy).toVar();
        const ahead = middle.z.sub(at.z).toVar();
        const col = vec3(0).toVar();
        If(face.greaterThan(0.5), () => {
          col.assign(record({
            p: at, V, dist, vd, r, turn: S.atan(vQ.y, vQ.x).toVar(), tan, rad, n0, ahead, own: vQ.w, on: 'broken',
          }));
        }).Else(() => {
          // the break: glass-black shells, light in its depth where it is thin, and under the pieces the last of the sound
          const shell = kit.fbm(vec2(dot(at, tan).mul(0.5).add(vQ.w.mul(40)), dot(at, rad).mul(0.5).add(at.y.mul(0.8))), 3).toVar();
          const n = normalize(n0.add(tan.mul(shell.y.mul(0.5))).add(vec3(0, 1, 0).mul(shell.z.mul(0.4)))).toVar();
          const dye = P.vinyl > 0 ? mix(kit.u.colA, kit.u.colB, vQ.w) : kit.u.colBase.mul(0.5).add(kit.u.colB.mul(0.12));
          const low = exp(max(at.y.sub(HEAP.water), 0).mul(-0.75)).toVar();
          // (its upper edge catches the light, down in the gap it is dark)
          const depth = sstN(-1.7, -0.1, vQ.z).mul(0.86).add(0.14).toVar();
          const glow = mix(kit.u.colAccent, kit.u.colA, vQ.w).mul(low).mul(U.bass.mul(1.5).add(1.1)).mul(sstN(230, 40, dist)).mul(shell.x.mul(0.8).add(0.3));
          col.assign(kit.light({
            p: at, n, vd, alb: dye.mul(0.1).add(0.006), rough: shell.x.mul(0.2).add(0.12), f0: float(0.06), ao: depth, gloss: float(0.8), emit: glow.mul(poseA.y),
            thru: dye.mul(sh.env.sunC).mul(sh.env.sunI).mul(pow(max(dot(vd, sh.env.sunDir), 0), 2).mul(0.6).add(0.05)).mul(depth), rim: 0.3,
          }));
        });
        return kit.finish(col, at, V, dist, mist);
      })();
      partOf('broken', kit.mesh(shardsOf(T, many), m));
      partOf('broken', kit.water('lacquer', lacquer, { deep: 1.05, ripple: 0.5, order: 0 }));
    }

    if (has('wax')) {
      // the coil: `A` the turn along its band, `v` across it; `coil` is how far it has turned
      const open = float(WAX.open).mul(big('wax')).sub(poseA.z.mul(0.27)).max(0.03).toVar();
      const wide = float(1).sub(open).mul(WAX.pitch);
      const THREADS = 10;
      const STEP = TAU / 150;
      const cols = [-0.045, -0.02, 0];
      for (let i = 0; i < THREADS; i++) for (const f of [0.12, 0.3, 0.5, 0.7, 0.88]) cols.push((i + f) / THREADS);
      cols.push(1, 1.02, 1.045);
      const [from, to] = [Math.floor((-70 / WAX.pitch) * TAU / STEP), Math.ceil((390 / WAX.pitch) * TAU / STEP)];
      const g = kit.grid(Float32Array.from(cols), Float32Array.from({ length: to - from }, (_, i) => (i + from) * STEP));
      const place = Fn(([A, v]) => {
        const turn = A.add(coil).toVar();
        // its borders are worn: they wander a little, in long bends (a short one looks like a corner of the ring)
        const chip = sin(A.mul(0.83).add(U.seed)).add(sin(A.mul(1.37).add(select(v.greaterThan(0.5), 40, 3)))).mul(0.45).mul(abs(v.sub(0.5)).mul(2).pow(6));
        const z = A.div(-TAU).mul(WAX.pitch).sub(v.mul(wide)).add(chip).toVar();
        const from0 = abs(fract(turn.div(TAU).add(0.25)).sub(0.5)).mul(2).toVar();
        // the bass at its floor, the highs over the flight, a band a good stretch of the round
        const band = from0.mul(13).toVar();
        const heard = (d) => levelOf(band.add(d).mul(2.9), z.div(-RC));
        const level = heard(0).mul(0.4).add(heard(-0.7).add(heard(0.7)).mul(0.3)).toVar();
        const th = sin(S.clamp(v, 0, 1).mul(THREADS * Math.PI)).toVar();
        const row = floor(S.clamp(v, 0, 0.999).mul(THREADS)).toVar();
        const comb = abs(fract(row.add(poseC.x).mul(0.5)).sub(0.5)).mul(2).mul(1.6).add(0.2);
        const dots = sstN(-0.25, 0.45, sin(A.mul(26).add(row.add(poseC.x).mul(Math.PI)))).mul(1.5).add(0.15);
        const up = min(poseA.x, 1.8).mul(mix(float(1), comb, poseB.x)).mul(mix(float(1), dots, poseB.y));
        const swell = sin(z.mul(0.09).add(poseC.x.mul(Math.PI / 2))).mul(2.6).mul(poseB.z);
        const relief = th.mul(th).mul(level.mul(3.4).mul(high).add(0.5)).mul(up).add(swell);
        const lip = max(max(v.negate(), v.sub(1)), 0).mul(70);
        const r = float(WAX.radius).sub(relief).add(lip).add(sin(turn.mul(2).add(z.mul(0.021))).add(sin(turn.mul(3).sub(z.mul(0.034)))).mul(0.42));
        return vec3(kit.line(z).add(cos(turn).mul(r)), sin(turn).mul(r).add(WAX.axis), z);
      });
      const m = kit.material('wax');
      const vv = positionGeometry.x;
      // it begins and ends at the mouth: each thread stops there, so the band is cut clean and no triangle is drawn out over the edge
      const turnAt = U.cam.z.negate().div(WAX.pitch).mul(TAU);
      const stop = change.mul(-520).add(430).sub(vv.mul(wide)).div(WAX.pitch).mul(TAU).add(turnAt);
      const A = (P.forms[1] === 'wax' ? max : min)(positionGeometry.y.add(floor(turnAt.div(STEP)).mul(STEP)), stop).toVar();
      const at0 = place(A, vv).toVar();
      const ahead = U.cam.z.sub(at0.z);
      const shown = P.forms[1] === 'wax' ? select(change.greaterThan(0), at0, vec3(at0.x, -200, at0.z)) : at0;
      const at = varying(shown, 'wAt');
      const mist = kit.mistOf(at0, 'w');
      const nrm = varying(kit.normalOf((a, b) => place(a, b), A, vv, float(STEP), float(0.03)), 'wN');
      const vq = varying(vec3(A, vv, ahead), 'wQ');
      m.positionNode = shown;
      m.colorNode = Fn(() => {
        const V = at.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const near = sstN(90, 12, dist).toVar();
        const out = vec3(at.x.sub(kit.line(at.z)), at.y.sub(WAX.axis), 0).div(WAX.radius).toVar();
        const n0 = normalize(nrm).toVar();
        n0.mulAssign(S.sign(dot(n0, vd)).negate());
        const A1 = vq.x.toVar();
        const v = vq.y.toVar();
        const wear = kit.fbm(vec2(A1.mul(6), at.z.mul(0.16)), 3).toVar();
        const tool = kit.fbm(vec2(A1.mul(1.6), at.z.mul(3.4)), 2).toVar();
        const th = sin(S.clamp(v, 0, 1).mul(THREADS * Math.PI)).toVar();
        const groove = float(1).sub(abs(th)).toVar();
        const n = normalize(n0.add(vec3(0, 0, 1).mul(tool.z.mul(0.16).mul(near).add(wear.z.mul(0.06)))).add(normalize(cross(out, vec3(0, 0, 1))).mul(wear.y.mul(0.07)))).toVar();
        // paler where it is worn
        const { run, dye: dye0 } = waxAt(kit, A1, v);
        const dye = dye0.toVar();
        const alb = mix(dye.mul(0.34).add(0.02), vec3(0.3).mul(dye.add(0.5)), sstN(0.5, 0.85, wear.x).mul(0.4)).mul(groove.mul(-0.35).add(1)).toVar();
        const L = sh.env.sunDir;
        const sun = sh.env.sunC.mul(sh.env.sunI).toVar();
        // the day through the wax: strongest where the sun stands behind it, darker in the threads that stand thick
        const behind = max(dot(out, L), 0).toVar();
        const thinness = groove.mul(0.75).add(0.35).mul(wear.x.mul(0.6).add(0.62)).toVar();
        const sky = sh.env.zenC.mul(max(out.y, 0).mul(0.6)).add(sh.env.horC.mul(0.35)).toVar();
        const thru = dye.mul(sun.mul(behind.mul(1.5).add(pow(max(dot(vd, L), 0), 5).mul(1.1)).add(0.1)).add(sky.mul(0.8))).mul(thinness).toVar();
        // and through the opening between its turns, as bands of sun on the far wall
        const qa = max(L.x.mul(L.x).add(L.y.mul(L.y)), 0.002).toVar();
        const o2 = at.xy.sub(vec2(kit.line(at.z), WAX.axis)).mul(0.985).toVar();
        const qb = dot(o2, L.xy).toVar();
        const t = qb.negate().add(sqrt(max(qb.mul(qb).sub(qa.mul(dot(o2, o2).sub(WAX.radius ** 2))), 0))).div(qa).toVar();
        const q = o2.add(L.xy.mul(t)).toVar();
        const zq = at.z.add(L.z.mul(t));
        const phase = fract(zq.div(-WAX.pitch).sub(S.atan(q.y, q.x).sub(coil).div(TAU))).toVar();
        const patchS = sstN(float(0.97).sub(open), float(1.05).sub(open), phase).mul(sstN(1.02, 0.95, phase)).mul(sstN(150, 60, t)).toVar();
        const lit = alb.mul(sun).mul(max(dot(n, L), 0)).mul(patchS).mul(3.2);
        // the fresh cut is still hot, and cools as it goes by; a kick runs back along the cylinder as one ring
        const cool = float(HEAD * RC + 14).sub(vq.z).toVar();
        const fresh = sstN(-1, 1, cool).mul(exp(max(cool, 0).mul(-0.05))).toVar();
        let ring = float(0);
        for (let k = 0; k < 4; k++) {
          const e = kicks.element(k);
          const d = cool.sub(e.x.mul(95)).toVar();
          ring = ring.add(exp(d.mul(d).mul(-0.008)).mul(e.y).mul(exp(e.x.mul(-1.3))));
        }
        const hot = mix(kit.u.colAccent, kit.u.colA, run).mul(pow(groove, 3)).mul(fresh.mul(1.5).add(ring.mul(1.6)).add(max(poseA.y.sub(1), 0).mul(0.35))).mul(poseA.y).toVar();
        const emit = thru.add(lit).toVar();
        const deepV = max(max(v.negate(), v.sub(1)), 0).mul(22).toVar();
        const lipE = sstN(0, 0.06, deepV).toVar();
        const layers = kit.fbm(vec2(A1.mul(5), deepV.mul(9).add(A1.mul(0.7))), 3).toVar();
        emit.assign(mix(emit, dye.mul(sun.mul(behind.mul(0.5).add(0.16)).add(sky.mul(0.5))).mul(layers.x.mul(1.5).add(0.1)).mul(sstN(0, 0.35, deepV)).mul(sstN(1.05, 0.75, deepV).mul(0.75).add(0.25)), lipE));
        const col = kit.light({
          p: at, n, vd, alb, rough: wear.x.mul(0.2).add(0.24), f0: float(0.045), ao: groove.mul(-0.45).add(1).mul(0.5), gloss: float(0.55), emit, rim: 0.1,
        }).mul(poseC.w).add(hot.mul(float(1).sub(lipE)));
        return kit.finish(col, at, V, dist, mist);
      })();
      partOf('wax', kit.mesh(g, m));
    }
    const flood = has('wax') ? floodOf(P.dry) : -24;
    objects.push(kit.water('plinth', flood, { deep: 1, ripple: flood > -15 ? 0.6 : 0.25, order: 0, glow: flood > -15 ? (at, dist, vd, n) => {
      const r = S.reflect(vd, n).toVar();
      r.y.assign(abs(r.y));
      const o = vec2(at.x.sub(kit.line(at.z)), at.y.sub(WAX.axis)).toVar();
      const qa = max(dot(r.xy, r.xy), 0.0005).toVar();
      const qb = dot(o, r.xy).toVar();
      const t = min(qb.negate().add(sqrt(max(qb.mul(qb).sub(qa.mul(dot(o, o).sub(WAX.radius ** 2))), 0))).div(qa), 260).toVar();
      const q = o.add(r.xy.mul(t)).toVar();
      const z = at.z.add(r.z.mul(t)).toVar();
      const turn = S.atan(q.y, q.x).sub(coil).div(TAU).toVar();
      const v = fract(z.div(-WAX.pitch).sub(turn)).div(float(1).sub(max(float(WAX.open).mul(big('wax')).sub(poseA.z.mul(0.27)), 0.03))).toVar();
      const inside = sstN(WAX.radius + 1, WAX.radius - 1, length(o)).mul(sstN(1.02, 0.97, v)).mul(sstN(-0.02, 0.03, v));
      const A1 = floor(z.div(-WAX.pitch).sub(turn)).add(turn).mul(TAU);
      const { dye } = waxAt(kit, A1, v);
      const out = vec3(q, 0).div(WAX.radius);
      const lit = dye.mul(sh.env.sunC.mul(sh.env.sunI).mul(max(dot(out, sh.env.sunDir), 0).mul(1.1).add(0.08)).add(sh.env.zenC.mul(0.3)).add(sh.env.horC.mul(0.2)));
      const fres = pow(float(1).sub(max(dot(n, vd.negate()), 0)), 4).mul(0.85).add(0.06);
      return lit.mul(poseC.w).mul(abs(sin(v.mul(10 * Math.PI))).mul(-0.5).add(0.85)).mul(inside).mul(fres).mul(shareOf('wax', U.cam.z.sub(z)));
    } : null }));

    // dust that hangs in the light: what tells how large it is
    if (has('canyon') || has('wax')) {
      objects.push(kit.cards('dust', 220, (i) => {
        const [h, h2, h3] = [kit.lib.h11(i.mul(1.37)), kit.lib.h11(i.mul(2.71).add(3)), kit.lib.h11(i.mul(4.13).add(9))];
        const z = U.cam.z.sub(fract(h.add(U.cam.z.div(150))).mul(150)).toVar();
        const sway = sin(U.t.mul(h2.mul(0.3).add(0.15)).add(h3.mul(TAU)));
        return vec3(kit.line(z).add(h2.sub(0.5).mul(34)).add(sway.mul(1.6)), h3.mul(24).add(1.5).add(sin(U.t.mul(0.21).add(h.mul(9)))), z);
      }, (i) => kit.lib.h11(i.mul(7.7)).pow(3).mul(0.14).add(0.03), (i, q, dist) => {
        const h2 = kit.lib.h11(i.mul(5.3).add(2));
        const lit0 = sh.env.sunC.mul(sh.env.sunI).mul(0.5).add(mix(kit.u.colAccent, kit.u.colA, h2).mul(0.5));
        return vec4(lit0, kit.disc(q).mul(sin(U.t.mul(h2.add(0.4)).add(h2.mul(40))).mul(0.4).add(0.6)).mul(sstN(3, 9, dist)).mul(sstN(140, 60, dist)).mul(0.55));
      }));
    }

    let last = null;
    const smooth = new Float32Array(RIDGES);
    return {
      objects,
      cut,
      fire,
      dispose: () => tex.dispose(),
      played: P.play,
      update(frame, s, pulse, song) {
        const form = s.form;
        const { play } = P;
        play.step(song);
        const p = play.pose;
        const { acts } = play;
        poseA.value.set(p[K.relief], p[K.glow], p[K.whole], p[K.hill]);
        poseB.value.set(p[K.comb], p[K.dots], p[K.roll], acts.drop > 0.02 && song.level > 0 ? acts.age : 99);
        poseC.value.set(play.hop, acts.way, play.lift, p[K.day]);
        change.value = form;
        big2.value = bigOf(P, P.forms[1], s);
        for (const [name, geometry] of parts) geometry.setDrawRange(0, (P.forms[0] === name ? form < 1 : form > 0) ? Infinity : 0);
        // (the lake the pieces lie in rises with them, where no disc covers it)
        if (has('broken') && has('wax')) lacquer.value = HEAP.water - 34 * (1 - sst(0.3, 0.8, P.forms[1] === 'broken' ? form : 1 - form));
        middle.value.set(P.line(s.z) + side * RC, 0, s.z);
        const turn = -s.z / RC + play.turned;
        spin.value = turn % TAU;
        coil.value = side * (s.z / 62 - s.t * 0.05 - play.turned * 2.6);
        const dt = clamp(frame.dt ?? 0, 0, 0.1);
        const beaten = song.beat > 0.3 && !song.quiet;
        for (let i = 0; i < 4; i++) {
          const h = beaten ? song.kicks[i] : pulse.kicks[i];
          kicks.array[i].set(Math.max(0, h.age), h.age < 0 ? 0 : beaten ? song.strength(h) : h.amp, 0, 0);
        }
        const head = Math.floor((turn + HEAD) / FINE);
        if (last === null || pulse.silent || !pulse.bins) { last = head; return; }
        // (what is cut stays cut: nothing is written while the time is held, or where the disc turns back)
        if (song.held || head <= last) return;
        const k = nearTo(dt, 8);
        for (let i = 0; i < RIDGES; i++) smooth[i] += (clamp((pulse.bins[bandOf[i]] ?? 0) * (0.75 + bandOf[i] * 0.012)) * pulse.level - smooth[i]) * k;
        for (let t = Math.max(last + 1, head - 40); t <= head; t++) {
          const row = mod(t, TURNS);
          for (let i = 0; i < RIDGES; i++) {
            cut[row * RIDGES + i] = SILENT_GAPS.includes(i) ? 0 : smooth[i];
            half1(row * RIDGES + i);
          }
          tex.needsUpdate = true;
        }
        last = head;
      },
    };
  },
};
export default land;
