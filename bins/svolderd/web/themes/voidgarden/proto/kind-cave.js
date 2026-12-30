/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A cave of light: a slow river of glowing water runs under the flight and lights wet flowstone from below; its light nets the
// walls, runs ahead of the camera on every kick, and answers the bands further off a little later. Threads of glow worms hang
// from the roof, crystals stand on the banks (the room's lamps), and here and there the roof is open to a shaft of day.
// To a beat its lights are played (./cave-play.js): the river and the crystals answer the kick and the snare, the light goes out from the far
// end through a build and is back as one wave with the drop, and then comes from one of them after another.
//
// The room's numbers: y 0 the flight's axis, the water at `WATER`, the banks from about 10 units across, the roof over 11.

import {
  FORMS, GEM, GIANT, HALL, ICE, giantOf, hallHoles, inGiant, shapes, sizesOf,
} from './cave-forms.js';
import { createCave } from './cave-play.js';
import { createCaveIce, held as heldIn, vivid } from './shades.js';
import { lerp as mix1, smooth, sst as sst1 } from '../num.js';

const WATER = -9.5;
const CRYSTAL = Object.freeze({ step: 44, count: 6, cells: 7 });
const HOLE = Object.freeze({ step: 150, width: 3.6 });
const WORMS = 720;
/** The second form comes from so far ahead and has gone by when it is this far behind; it takes so many units to stand whole. */
const COMES = 330;
/** The room of the camera, and the one between the giant crystals. */
const ROOM = Object.freeze({ a: 14, b: 7.5, below: 0.3, holdX: 8 });
const TIGHT = Object.freeze({ a: 11, b: 6.4, below: 0.12, holdX: 7 });
/** The green of the halls: how many strands and fronds there are in the two nearest, and how many of each hall's hang. */
const VINES = Object.freeze({ count: 480, hang: 140, seen: [225, 165] });
/** The water that falls into a hall: how many ropes of it, half as wide as (units, the least and how much more). */
const FALLS = Object.freeze({ count: 5, wide: [1, 2.6] });
const PAST = 40;
const SOFT = 22;
const NOWHERE = 1e5;
const TAU = Math.PI * 2;

export default {
  name: 'cave',
  forms: FORMS,
  room: ROOM,
  path: Object.freeze({ wave1: 13, len1: 330, wave2: 5, len2: 127 }),
  dens: 0.0085,
  scatter: 0.0042,
  beamGlow: 0.022,
  beams: true,
  build(kit, seed, random = null, names = null, mood = null) {
    const { T, S, U, u, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, fract, cross, varying, positionGeometry, cameraPosition, instanceIndex,
    } = S;
    const off = U.seed;
    const world = (p) => kit.toWorld(p);

    const [first, second] = names ?? ['river', 'river'];
    const both = first !== second;
    const has = (name) => first === name || second === name;
    const size = sizesOf(mood, random ?? undefined);
    /** Where the second form has got to, how much of its size it has, and what the far air is like: ice, hall, crystals. */
    const N = { front: S.uniform(-NOWHERE), big: S.uniform(1), far: S.uniform(new T.Vector3()), veil: S.uniform(1), milk: S.uniform(0) };
    /** How much of the second form stands at `z`, and the share the form `name` has where that is `w`. */
    const wayAt = (z) => (both ? sst(N.front.add(SOFT), N.front.sub(SOFT), z) : float(0));
    const shareOf = (name, w) => (!has(name) ? float(0) : !both ? float(1) : first === name ? float(1).sub(w) : w);
    const bigOf = (name) => (both && second === name ? N.big : float(1));
    /** What stands at `z`: `(ice, hall, crystals, how far into one of the halls)`. */
    const domeAt = (z) => {
      const x = min(abs(z.sub(floorAt(z.div(HALL.step).add(0.5)).mul(HALL.step))).div(HALL.long), 1);
      return pow(max(float(1).sub(pow(x, 2.6)), 1e-4), 0.62);
    };
    const kindsAt = (z) => {
      const w = wayAt(z).toVar();
      const h = shareOf('hall', w).toVar();
      return vec4(shareOf('ice', w), h, shareOf('crystals', w), has('hall') ? domeAt(z).mul(h).mul(bigOf('hall').mul(0.4).add(0.6)) : float(0));
    };

    const cave = createCave({ seed });
    /** What is played (./cave-play.js): `on` how much of it, `level` the lights' own (river, crystals, worms, the air), `out` how far there is light, how
     * brightly its end glows, how much of the river is hidden from the worms' mirror, and the colours' way round. */
    const play = {
      on: S.uniform(0), level: S.uniform(new T.Vector4(1, 1, 1, 1)), out: S.uniform(new T.Vector4(1e4, 0, 0, 0)),
      low: [0, 1, 2].map(() => S.uniform(new T.Vector4(0, 1, 0, 1))), rock: [0, 1].map(() => S.uniform(new T.Vector4(0, 1, 0, 1))),
      gem: S.uniform(new T.Vector4(99, 0, 99, 0)), worm: S.uniform(new T.Vector4(99, 0, 0, 0)),
      sun: S.uniform(1),
    };
    /** The openings in the roof: where, how wide and how bright the day stands in each. */
    const holes = Array.from({ length: 3 }, () => new T.Vector4(0, -NOWHERE, 1, 0));
    const holeP = S.uniformArray(holes, 'vec4');
    const floorAt = (x) => S.floor(x);
    const ahead = (z) => U.cam.z.sub(z);
    /** How much light there is at `z`; what stands higher than the river has it later. */
    const lit = (z, rise = float(0)) => mix(float(1), sst(-12, 12, play.out.x.sub(ahead(z)).sub(rise.mul(1.6))), play.on);
    /** A wave of light at `x` units behind its head. */
    const crest = (x, soft, tail) => sst(soft.negate(), soft.mul(0.3), x).mul(exp(max(x, 0).div(tail).negate()));

    // the river's colour and strength along the flight
    const riverMix = (z) => abs(sst(0.3, 0.7, kit.n3(vec3(z.mul(0.021), off, 3))).sub(play.out.w.mul(0.85)));
    const riverC = (z) => mix(u.colA, mix(u.colA, u.colB, 0.45), riverMix(z)).mul(0.95);
    const away = (z) => abs(z.sub(U.cam.z)).div(70);
    /** The river's light at `z`, as it is seen from `rise` units over it: a wave climbs the walls. */
    const riverE = (z, rise = float(0)) => {
      const heard = kit.heard(float(1), away(z));
      const free = heard.mul(0.85).add(kit.front(z, 38, 9).mul(1.5)).add(0.42);
      const d = ahead(z);
      const waves = play.low.reduce((sum, w) => sum.add(crest(w.x.sub(d).mul(w.y).sub(rise.mul(1.4)), float(7), w.w).mul(w.z)), float(0));
      const end = play.out.x.sub(d).sub(rise.mul(1.6));
      const own = heard.mul(0.55).add(0.45).mul(play.level.x).add(waves.mul(1.7));
      return mix(free, own.mul(sst(-12, 12, end)).add(exp(abs(end.sub(6)).mul(-0.11)).mul(play.out.y)), play.on);
    };
    /** The rings that pass through the rock at `z`. */
    const rings = (z) => play.rock.reduce((sum, w) => sum.add(crest(w.x.sub(ahead(z)).mul(w.y), float(2.4), w.w).mul(w.z)), float(0)).mul(play.on);
    const meander = (z) => sin(z.mul(0.043).add(off)).mul(2.2).add(sin(z.mul(0.017).add(off.mul(2))).mul(1.6));
    /** How far the water of a hall reaches beyond the river's banks. */
    const LAKE = 0.52 * (HALL.wide + 46 * size.wide);
    const hallSide = (id) => S.select(kit.rnd(id, 21).greaterThan(0.5), float(1), float(-1));
    /** The bed and the banks at a place; `k` what stands there (`kindsAt`). */
    const bedOf = S.Fn(([x, z, k]) => {
      const d = max(abs(x.sub(meander(z).mul(k.w.oneMinus()))).sub(k.w.mul(LAKE)), 0);
      const n = kit.n3(vec3(x.mul(0.2), off, z.mul(0.2)));
      const y = sst(6.5, 13, d.add(n.mul(3)).sub(1)).mul(3.4).add(WATER - 1.7).add(n.mul(0.9)).add(sst(12, 24, d).mul(3)).toVar();
      // among the crystals the river has run dry: rubble and a few pools
      if (has('crystals')) y.assign(max(y, mix(float(-99), n.mul(3.4).add(kit.n3(vec3(x.mul(0.61), 7, z.mul(0.61))).mul(1.1)).add(WATER - 1.5), k.z)));
      if (has('hall')) {
        const id = floorAt(z.div(HALL.step).add(0.5)).toVar();
        const q = vec2(x.sub(hallSide(id).mul(HALL.aside)), z.sub(id.mul(HALL.step)).mul(0.8)).toVar();
        const r = length(q).add(n.sub(0.5).mul(5)).toVar();
        y.assign(max(y, exp(r.mul(r).div(-118)).mul(HALL.island + 3).add(WATER - 2.6).add(n.mul(1.6)).mul(k.w).add(k.w.oneMinus().mul(-40))));
      }
      return y;
    });
    const bank = (x, z, k = kindsAt(z)) => bedOf(x, z, k);

    /** `col` at `p` through the air of the cave: over ice and in a hall the lamps' glow in it is thin, or it lies on the colours like milk. */
    const air = (col, p) => kit.air(col, p, N.veil, null, has('ice') ? N.milk : null);
    const airAt = (p) => lit(p.z).mul(mix(float(1), play.level.w, play.on));
    const dark = (rd) => mix(u.colBase.mul(0.35), mix(u.colA, u.colB, 0.7).mul(0.04), sst(0.3, -0.35, rd.y)).add(u.colB.mul(0.006));
    // the day: its light, and the sky of it, paler than the track's colours
    const dayC = mix(U.beamC, vec3(dot(U.beamC, vec3(0.34))).mul(vec3(1.04, 1, 0.94)), 0.5);
    const iceDay = mix(dayC, vec3(dot(dayC, vec3(0.34))).mul(vec3(0.94, 1, 1.08)), 0.72);
    /** What the ice lets through of the day, a unit deep, and the same where the second colour stands: the track's, as cold as ice is (./shades.js). */
    const hues = has('ice') ? createCaveIce(kit, () => [u.colA.value, u.colB.value, u.colAccent.value]) : null;
    const [clear, clear2, ember, frost] = hues?.nodes ?? [vec3(1), vec3(1), vec3(1), vec3(1)];
    kit.sky = (rd) => {
      let c = dark(rd);
      if (has('ice')) c = mix(c, pow(clear, vec3(2.4)).mul(iceDay).mul(sst(-0.6, 0.6, rd.y).mul(0.4).add(0.2)), N.far.x);
      if (has('hall')) c = mix(c, mix(u.colB, dayC, 0.35).mul(0.12), N.far.y);
      if (has('crystals')) c = mix(c, mix(u.colAccent, u.colB, 0.55).mul(0.075), N.far.z);
      return c.mul(mix(float(1), play.level.w, play.on));
    };
    kit.amb = (n, p) => mix(u.colB.mul(0.04), u.colB.mul(0.03).add(u.colA.mul(0.025)), n.y.mul(-0.5).add(0.5)).add(has('crystals') ? mix(u.colAccent, u.colB, sst(0.35, 0.65, kit.n3(p.mul(0.035)))).mul(0.2).mul(shareOf('crystals', wayAt(p.z))) : vec3(0)).mul(airAt(p));
    kit.env = (r, p) => mix(u.colBase.mul(0.3).add(u.colB.mul(0.04)), mix(u.colA, u.colB, 0.3).mul(0.4), sst(0.25, -0.5, r.y)).mul(airAt(p));

    /** The hollows the melt has left in the ice, round the tunnel and along it: 0 in the middle of one, up to 1 at its sharp rim. */
    const cupAt = (phi, z) => kit.relV(vec2(phi.mul(0.216).add(off.mul(0.37)), z.div(ICE.cup * 14)).add(kit.relV(vec2(phi.mul(0.11), z.mul(0.0031))).x.mul(0.09))).w;
    /** The place (room) on the wall at the angle `phi` (0 the floor, a half turn the roof) and depth `z`. */
    const place = S.Fn(([phi, z]) => {
      const sx = sin(phi).toVar();
      const cy = cos(phi).negate().toVar();
      const k = kindsAt(z).toVar();
      const hall = kit.n3(vec3(z.mul(0.0135), off.mul(1.7), 0.5)).toVar();
      const wide = hall.mul(17).add(19).toVar();
      const high = sst(0.25, 0.8, hall).mul(15).add(17).toVar();
      if (has('river')) { wide.mulAssign(size.wide * 0.4 + 0.6); high.mulAssign(size.high * 0.4 + 0.6); }
      if (has('ice')) {
        wide.assign(mix(wide, hall.mul(ICE.more * 1.6).add(ICE.wide * size.wide), k.x));
        high.assign(mix(high, hall.mul(ICE.more).add(ICE.high * size.high), k.x));
      }
      if (has('crystals')) {
        wide.assign(mix(wide, hall.mul(10).add(25 * size.wide), k.z));
        high.assign(mix(high, hall.mul(9).add(22 * size.high), k.z));
      }
      if (has('hall')) {
        wide.assign(mix(wide, float(HALL.wide), k.y).add(k.w.mul(46 * size.wide)));
        high.assign(mix(high, float(HALL.high), k.y).add(k.w.mul(40 * size.high)));
      }
      // broad forms, then flowstone: folds that run down the walls and part into curtains
      const q = vec3(sx.mul(1.5), cy.mul(1.5), z.mul(0.055)).add(vec3(off, 0, 0)).toVar();
      if (has('hall')) q.xy.mulAssign(k.w.mul(1.6).add(1));
      const broad = kit.n3(q).add(kit.n3(q.mul(2.3).add(5)).mul(0.5)).toVar();
      const upper = sst(-0.55, 0.35, cy);
      const along = z.mul(0.42).add(broad.mul(5)).add(sx.mul(2)).toVar();
      const folds = pow(abs(sin(along)), 0.6).add(pow(abs(sin(along.mul(2.7).add(cy.mul(1.3)))), 0.7).mul(0.4)).mul(upper).mul(float(1).sub(cy.mul(cy).mul(0.45)));
      const push = broad.mul(k.w.mul(1.3).add(1)).mul(5.6).add(folds.mul(kit.n3(vec3(z.mul(0.07), sx, 9)).mul(1.7).add(0.35))).toVar();
      if (has('ice')) {
        const cup = cupAt(phi, z).toVar();
        push.assign(mix(push, broad.mul(1.6).add(cup.mul(cup).mul(ICE.deep).mul(bigOf('ice'))), k.x));
      }
      const x = sx.mul(wide.sub(push)).toVar();
      const y = cy.mul(high.sub(push.mul(0.75))).toVar();
      const b = bank(x, z, k).toVar();
      // the floor: the bed and the banks, joined to the wall with a soft foot
      const soft = float(2.2);
      const h = max(soft.sub(abs(y.sub(b))), 0).div(soft);
      return vec3(x, max(y, b).add(h.mul(h).mul(soft).mul(0.25)), z);
    });
    const normalOf = (phi, z, p) => {
      const a = place(phi.add(0.022), z).sub(p);
      const b = place(phi, z.sub(0.55)).sub(p);
      return normalize(cross(a, b));
    };

    /** How far it is from `from` down the line `up` to the wall that stands there: a few steps toward it, the first at `way`. */
    const rootOf = (from, up, way = float(26), steps = 5) => {
      const [wideAt, highAt] = has('crystals') && !has('ice') ? [25 * size.wide + 2, 22 * size.high + 2.4] : [22 * size.wide, 20 * size.high];
      for (let n = 0; n < steps; n++) {
        const at = from.sub(up.mul(way)).toVar();
        const wall = place(S.atan(at.x.div(wideAt), at.y.negate().div(highAt)), at.z);
        const far = max(length(at.xy), 1).toVar();
        way = S.clamp(way.add(length(wall.xy).sub(far).div(max(dot(at.xy, up.xy).div(far).negate(), 0.45))), 6, GIANT.root).toVar();
      }
      return way;
    };

    /** The rock at `p` with the normal `n`: wet stone in bands, lit by the lamps, the river under it and the light it nets on the wall; `flow` the river's
     * light there and the rings' (`flowAt`). */
    const other = (p) => sst(0.39, 0.64, kit.n3(vec3(p.x.mul(0.032), p.y.mul(0.05), p.z.mul(0.013).add(p.y.mul(0.021))).add(off.add(17))));
    // (and in the ice where it is thin and where a second colour of the track stands in it, both slow enough for the corners)
    const flowAt = (p) => { const f = [riverE(p.z, max(p.y.sub(WATER), 0)), rings(p.z)]; return has('ice') ? vec4(...f, kit.n3(vec3(p.x.mul(0.06), p.y.mul(0.06), p.z.mul(0.026)).add(off)), other(p)) : vec2(...f); };
    const leafC = mix(vec3(0.16, 0.34, 0.07), u.colA.mul(0.36), 0.3);
    /** What the shafts throw on a hall's stone at `p`, slow enough for the corners: the way it comes from (x, z) and how much, each shaft's as strong as
     * it is near, and which of the two low colours stands there. */
    const shaftsAt = (p, name) => {
      if (!has('hall')) return null;
      let from = vec3(0);
      for (let i = 0; i < holes.length; i++) {
        const H = holeP.element(i).toVar();
        // (the narrow ones lean)
        const w = H.xy.sub(p.xz).sub(U.tilt.mul(p.y).mul(S.step(H.z, 10.5))).toVar();
        const d2 = dot(w, w).toVar();
        const r2 = H.z.mul(H.z).toVar();
        from = from.add(vec3(w.mul(S.inverseSqrt(d2.add(9))), 1).mul(H.w).mul(r2.mul(4)).div(d2.add(r2.mul(3))));
      }
      return varying(vec4(from, sst(0.35, 0.7, kit.n3(vec3(p.xy.mul(0.022), p.z.mul(0.012))))), name);
    };
    const stone = (at, n0, room, flow, wetter = 0, k = null, shafts = null) => {
      const V = normalize(at.sub(cameraPosition)).toVar();
      const dist = length(at.sub(cameraPosition)).toVar();
      const fine = sst(70, 12, dist).toVar();
      const big = kit.rough3(at, n0, float(0.043), 1.15);
      const n1 = big.n.toVar();
      const mid = kit.rough3(at.add(3.7), n1, float(0.17), 0.55);
      const n2 = mid.n.toVar();
      const tiny = { n: n2.toVar(), h: float(0.5).toVar() };
      // (the finest grain; far off only the river's own rock has it)
      const grain = () => { const g = kit.rough3(at, n2, float(0.83), fine.mul(0.26)); tiny.n.assign(g.n); tiny.h.assign(g.h); };
      if (k === null || !(has('hall') || has('crystals'))) grain();
      else S.If(fine.greaterThan(0).or(max(k.y, k.z).lessThan(0.5)), grain);
      const n = tiny.n;
      const run = kit.n3(at.mul(vec3(0.9, 0.09, 0.9))).toVar();
      const wet = sst(0.42, 0.68, run.mul(0.7).add(mid.h.mul(0.35)).add(wetter)).toVar();
      const band = sst(0.35, 0.65, kit.n3(vec3(at.x.mul(0.05), at.y.mul(0.62).add(big.h.mul(5)), at.z.mul(0.05))));
      const stoneC = mix(vec3(0.3, 0.25, 0.21), vec3(0.62, 0.55, 0.47), band.mul(0.6).add(mid.h.mul(0.5)));
      const alb = stoneC.mul(mix(vec3(1), u.colB.mul(0.9).add(0.3), 0.3)).mul(mix(float(1), float(0.55), wet)).mul(tiny.h.mul(0.5).add(0.72)).toVar();
      const hall = has('hall') && k !== null;
      // moss where the day falls, on what looks up and round the opening
      const near2 = float(0).toVar();
      if (hall) {
        S.If(k.y.greaterThan(0.005), () => {
          for (let i = 0; i < holes.length; i++) {
            const H = holeP.element(i);
            const q = room.xz.sub(H.xy).toVar();
            const far = dot(q, q).div(H.z.mul(H.z).mul(2.4)).toVar();
            S.If(far.lessThan(9), () => { near2.assign(max(near2, exp(far.negate()))); });
          }
          const moss = sst(0.2, 0.55, near2.mul(n.y.mul(0.75).add(0.5)).add(mid.h.mul(0.5)).sub(0.22)).mul(k.y).toVar();
          alb.assign(mix(alb, leafC.mul(tiny.h.mul(1.5).add(0.25)).mul(big.h.mul(0.8).add(0.6)), moss.mul(0.9)));
          wet.mulAssign(moss.oneMinus());
          // (the island lies in full day)
          alb.mulAssign(near2.mul(sst(4, -2, room.y)).mul(mid.h.mul(0.5).add(0.35)).oneMinus());
        });
      }
      const ao = S.clamp(big.h.mul(1.5).add(mid.h.mul(0.9)).sub(0.38), 0.12, 1).toVar();
      const rough = mix(float(0.75), float(0.2), wet);
      // the river's light: a long lamp under the wall
      const rise = max(room.y.sub(WATER), 0).toVar();
      const to = normalize(vec3(room.x.sub(meander(room.z)).negate(), rise.add(0.6).negate(), 0)).toVar();
      const e = riverC(at.z).mul(flow.x).toVar();
      const near = float(1).div(rise.mul(rise).div(26).add(1)).toVar();
      // the light nets only near the water; higher up it is an even glow
      const net = float(0.22).toVar();
      S.If(near.greaterThan(0.09).and(flow.x.greaterThan(0.015)), () => { net.assign(mix(net, kit.caustic(at.xz.add(at.y.mul(vec2(0.55, 0.35))).mul(0.42), U.t.mul(0.55)), sst(0.09, 0.2, near))); });
      const face = max(dot(n, to).mul(0.72).add(0.28), 0).toVar();
      const under = alb.mul(e).mul(face).mul(near).mul(net.mul(1.7).add(0.75)).mul(1.5);
      // the wet stone mirrors the river: bright where the mirrored ray goes down to it
      const r = S.reflect(V, n);
      const shine = e.mul(sst(-0.12, -0.75, r.y)).mul(wet.mul(0.5).add(0.05)).mul(pow(float(1).sub(max(dot(n, V.negate()), 0)), 2).mul(0.9).add(0.1)).mul(near.mul(0.8).add(0.2));
      const line = exp(rise.mul(-1.9)).mul(0.75);
      // the open roof
      const day = vec3(0).toVar();
      S.If(room.y.greaterThan(8), () => {
        const hole = holeAt(room, V).toVar();
        day.assign(U.beamC.mul(hole.x).mul(3.2).mul(run.mul(0.5).add(0.7)));
        if (hall) {
          day.mulAssign(k.y.oneMinus());
          S.If(hole.x.add(hole.y).mul(k.y).greaterThan(0.001), () => { day.addAssign(skyOf(V).mul(hole.x).add(alb.mul(dayC).mul(hole.y).mul(mid.h.mul(1.6).add(0.2)).mul(1.1)).mul(k.y)); });
        }
      });
      // a hall is dark by itself, in two low colours; the shafts light the stone that faces them, and the lake what hangs over it
      if (hall) {
        S.If(k.w.greaterThan(0.002), () => {
          const from = max(dot(vec2(n.x, n.z), shafts.xy).mul(0.85).add(shafts.z.mul(n.y.mul(0.25).add(0.12))), 0);
          const low = mix(u.colB, u.colAccent, shafts.w).mul(n.y.mul(0.3).add(0.5)).mul(0.36);
          const over = e.mul(exp(rise.div(-22))).mul(max(n.y.negate(), 0).mul(0.6).add(0.35)).mul(net.add(0.5)).mul(1.9);
          day.addAssign(alb.mul(low.mul(max(play.sun, 0.55)).add(dayC.mul(from.add(near2.mul(2))).mul(play.sun)).add(over)).mul(k.w).mul(ao));
        });
      }
      // a ring passes: the light stands in the rock's own folds and on its wet
      const ring = mix(u.colAccent, u.colB, play.out.w).mul(flow.y).mul(alb.mul(mid.h.mul(1.6).add(0.25)).mul(1.9).add(pow(float(1).sub(abs(dot(n, V))), 3).mul(wet.mul(0.5).add(0.12))));
      return kit.light({
        p: at, n, V, alb, rough, f0: vec3(0.045), ao, emit: under.mul(ao.mul(0.6).add(0.4)).add(shine.mul(ao)).add(e.mul(line).mul(0.5)).add(day).add(ring.mul(ao)),
      });
    };
    /** Where the roof is open over a shaft of day, and where the thickness of the rock shows in the opening: each 0 to 1, as bright as the day stands in it. */
    const holeAt = (room, V) => {
      const out = vec2(0).toVar();
      const one = (H) => {
        // (beyond its rim there is nothing to work out; along the flight that is nearly everywhere)
        S.If(H.w.greaterThan(0).and(abs(room.z.sub(H.y)).lessThan(H.z.mul(1.1).add(46))), () => {
          const q = room.xz.sub(H.xy).toVar();
          // (the wide ones of the halls stand open straight up, the rest lean as their shafts do)
          const wide = has('hall') ? sst(9, 12, H.z).toVar() : float(0);
          q.addAssign(U.tilt.mul(room.y).mul(wide.oneMinus()));
          S.If(length(q).lessThan(H.z.mul(1.1).add(6.5)), () => {
            const ragged = kit.n3(room.mul(0.5)).sub(0.5).mul(3.4);
            const edge = ragged.add(has('hall') ? wide.mul(kit.n3(vec3(q.mul(0.12), off)).sub(0.5).mul(9)) : float(0)).toVar();
            const low = sst(H.z.mul(1.1), H.z.mul(wide.mul(0.3).add(0.72)), length(q).add(edge)).toVar();
            const up = length(q.add(V.xz.div(max(V.y, 0.2)).mul(5.5))).add(edge.mul(0.8));
            const seen = has('hall') ? mix(low, low.mul(sst(H.z.mul(1.03), H.z, up)), wide).toVar() : low;
            out.assign(max(out, vec2(seen, low.sub(seen)).mul(H.w)));
          });
        });
      };
      for (let i = 0; i < holes.length; i++) one(holeP.element(i));
      return out.mul(sst(8, 11, room.y));
    };
    /** The sky over a hall. */
    const skyOf = (rd) => {
      const uv = rd.xz.div(max(rd.y, 0.1)).mul(0.11).add(vec2(U.t.mul(0.002), off.mul(0.13))).toVar();
      const n = kit.rel(uv).x.mul(0.65).add(kit.rel(uv.mul(3.1).add(0.4)).x.mul(0.35)).toVar();
      const blue = mix(mix(u.colB, vec3(0.2, 0.42, 0.8), 0.45), mix(u.colA, vec3(1, 0.93, 0.82), 0.5), sst(1, 0.45, rd.y)).mul(0.9);
      return mix(blue, dayC.add(0.12).mul(1.25), sst(0.44, 0.62, n)).mul(1.15);
    };

    /** The sheets where the ice at `p` has cracked, met by the ray `d` within `reach` units: how white they are, and how sharply one of them ends in the skin;
     * `patch` bends them. */
    const sheets = (p, d, reach, patch, tight = 1) => {
      const warp = patch.sub(0.5).mul(0.5).toVar();
      const out = vec2(0).toVar();
      for (const [f, wide, salt] of [[vec3(0.8, 0.16, 0.58), 11, 500], [vec3(-0.5, 0.24, 0.83), 17, 700]]) {
        const every = wide * tight;
        const v = dot(f, p).div(every).add(warp).toVar();
        const id = floorAt(v).toVar();
        const at = id.add(kit.rnd(id.add(salt), 92).mul(0.6).add(0.2)).toVar();
        const t = at.sub(v).mul(every).div(dot(f, d)).toVar();
        const edge = abs(at.sub(v)).mul(every).toVar();
        S.If(t.greaterThan(0).and(t.lessThan(reach)).or(edge.lessThan(0.05)), () => {
          const q = p.add(d.mul(t.max(0))).toVar();
          const some = sst(0.42, 0.6, kit.n3(q.mul(0.13).add(salt))).toVar();
          const white = some.mul(kit.rel(vec2(dot(q, vec3(0.6, 0.5, -0.6)), q.y.add(q.x.mul(0.3))).mul(0.06)).x.mul(1.3).sub(0.2).max(0)).mul(float(1).sub(t.div(reach))).mul(S.step(0, t)).max(0);
          out.addAssign(vec2(white, sst(0.05, 0.01, edge).mul(some)));
        });
      }
      return out;
    };
    const secondC = mix(u.colAccent, clear2.mul(max(u.colAccent.x, max(u.colAccent.y, u.colAccent.z))), 0.9);
    const LUMA = vec3(0.2126, 0.7152, 0.0722);
    const held = (c, k) => heldIn(S, c, k);
    /** A lamp's colour `c` where it stands behind the ice (`icy`): the warm one. */
    const seen = new T.Color();
    const through = (c, icy) => { if (icy > 0) c.lerp(seen.setRGB(...ember.value.toArray()).multiplyScalar(Math.max(c.r, c.g, c.b)), icy); return c; };
    /** Snow at `p` with the normal `n`: on its backs its own cold tint, in its hollows the glow of the ice behind it (`two` of the second colour), and a grain that glints
     * here and there. */
    const snowOf = (p, n, day, near, two) => {
      const soft = kit.rel(p.xz.mul(0.017)).x.mul(0.5).add(kit.rel(p.xz.mul(0.071).add(0.3)).x.mul(0.5)).toVar();
      const glint = pow(kit.rel(p.xz.mul(0.61)).x, 14).mul(near).mul(1.2);
      const back = sst(0.25, 0.85, soft.mul(0.75).add(n.y.mul(0.35)).sub(0.1)).toVar();
      const glow = pow(mix(clear, clear2, two), vec3(1.7)).toVar();
      const own = mix(glow.div(dot(glow, LUMA)).mul(0.7), frost.div(dot(frost, LUMA)), sst(0.05, 0.75, back));
      return held(own.mul(dot(day, LUMA)).mul(back.mul(1.6).add(0.8)), 1.5).add(day.mul(glint));
    };
    /** The ice at `p` with the normal `n0`: the day behind it, thick and thin, dust in layers, sheets where it has cracked, light where a lamp or the river is
     * behind it. `cup` 0 to 1 toward the rim of a hollow, where it is thin. */
    const ice = (at, n0, room, flow, cup, sharp = 1) => {
      const V = normalize(at.sub(cameraPosition)).toVar();
      const dist = length(at.sub(cameraPosition)).toVar();
      const near = sst(75, 10, dist).toVar();
      const skin = kit.rough3(at, n0, float(0.21), near.mul(0.16 * sharp).add(0.03));
      const n = skin.n.toVar();
      const inside = S.refract(V, n, float(0.76)).toVar();
      const q1 = at.add(inside.mul(1.1)).toVar();
      const q2 = at.add(inside.mul(4.2)).toVar();
      // where the ice over us is thin the day comes in; it comes from above
      const patch = flow.z;
      const high = sst(-9, 13, room.y).toVar();
      const thin = S.clamp(high.mul(0.72).add(sst(0.3, 0.72, patch).mul(0.55)).sub(0.1), 0, 1).mul(size.thin).toVar();
      // on what looks up lies snow, blown into the hollows
      const snow = sst(0.5, 0.86, n0.y.add(patch.sub(0.5).mul(0.5)).add(skin.h.sub(0.5).mul(0.3))).mul(sharp).toVar();
      const under = riverC(at.z).mul(flow.x).mul(exp(max(room.y.sub(WATER), 0).mul(-0.2))).mul(1.5).toVar();
      const tint = vec3(clear).toVar();
      const body = vec3(0).toVar();
      S.If(snow.lessThan(0.99), () => {
        const dust = sst(0.4, 0.86, kit.n3(vec3(q2.x.mul(0.05), q2.y.mul(0.7).add(patch.mul(7)), q2.z.mul(0.05))).mul(0.75).add(skin.h.mul(0.3))).toVar();
        const deepN = kit.n3(q2.mul(vec3(0.21, 0.13, 0.21))).toVar();
        const crack = vec2(0).toVar();
        S.If(dist.lessThan(70), () => { crack.assign(sheets(at, inside, float(5), patch).mul(sst(70, 45, dist))); });
        const deep = mix(float(2.3), float(1), thin).add(dust.mul(0.6)).sub(cup.mul(cup).mul(1.1)).add(deepN.mul(0.9)).max(0.6).toVar();
        const two = flow.w;
        // (the deeper the darker and the stronger, but the hue stays about what it was)
        const pure = mix(clear, clear2, two).toVar();
        tint.assign(pow(pure, vec3(deep)));
        tint.assign(mix(tint, pure.mul(dot(tint, LUMA).div(dot(pure, LUMA))), 0.55));
        const back = iceDay.mul(play.sun).mul(thin.mul(2.3).add(0.1)).mul(sst(0.25, 0.75, deepN).mul(0.9).add(0.55)).toVar();
        under.addAssign(secondC.mul(two).mul(sst(9, -7, room.y)).mul(sst(0.35, 0.8, deepN)).mul(0.55).mul(play.sun));
        // the worms' part is taken by what is frozen in: bubbles that catch the light, and hold a little of it when all else is dark
        const bubbles = float(0).toVar();
        S.If(near.greaterThan(0), () => {
          bubbles.assign(sst(0.09, 0.02, kit.rel(vec2(q1.z.mul(0.055), q1.y.add(q1.x.mul(0.8)).mul(0.083))).w).mul(near).mul(play.worm.y.mul(exp(play.worm.x.mul(-4.5))).mul(3).add(play.level.z).mul(0.4)));
        });
        const ring = mix(u.colAccent, u.colB, play.out.w).mul(flow.y).mul(crack.x.mul(3).add(cup.mul(0.7)).add(0.12));
        // the bright ice across the tunnel stands in its skin
        const nv = max(dot(n, V.negate()), 0).toVar();
        const lies = pow(nv.oneMinus(), 4).mul(0.42).add(0.06).toVar();
        const shine = clear.mul(iceDay).mul(play.sun).mul(lies).mul(0.8).toVar();
        S.If(lies.greaterThan(0.1), () => { shine.mulAssign(sst(0.34, 0.72, kit.n3(vec3(at.x.mul(0.04), at.y.mul(0.04), at.z.mul(0.02)).add(S.reflect(V, n).mul(1.7))))); }).Else(() => { shine.mulAssign(0.5); });
        body.assign(tint.mul(back.add(under)).add(mix(tint, vec3(1), 0.3).mul(back.add(0.03)).mul(crack.x.mul(0.8).add(crack.y.mul(0.5)).add(bubbles.mul(0.9)))).add(ring).add(shine).add(mix(tint, secondC, two.mul(0.6)).add(0.12).mul(bubbles).mul(play.on).mul(0.62)).mul(snow.oneMinus()));
        // the thin rims of the hollows hold the day's own colour, and so do the edges of what hangs and stands
        body.addAssign(mix(pure, ember, 0.25).add(0.35).mul(dot(back, LUMA).mul(1.4)).mul(sharp < 1 ? nv.oneMinus().mul(nv.oneMinus()).mul(0.45) : cup.mul(cup).mul(cup).mul(0.5)).mul(snow.oneMinus()));
        body.assign(held(body, 1).mul(1.7));
      });
      S.If(snow.greaterThan(0.01), () => { body.addAssign(snowOf(at, n0, iceDay.mul(play.sun).mul(0.5).add(under.mul(0.7)).add(0.01), near, flow.w).mul(snow)); });
      const rough = float(0.14).add(skin.h.mul(0.12));
      // (a warm lamp on cold ice is a grey: what of a colour is left in it counts for more, the more light there is)
      const all = kit.light({ p: at, n, V, alb: mix(mix(tint, ember.add(0.3), 0.6), ember.mul(0.25).add(0.75), snow).mul(snow.mul(0.45).add(0.2)), rough: rough.add(snow.mul(0.5)), f0: vec3(0.03), ao: float(1), emit: body, gloss: snow.mul(-1.4).add(1.5), thru: ember.add(0.12).mul(snow.mul(-0.4).add(0.9)) }).toVar();
      // (what a warm lamp lights is its own colour: added to the ice's it would be a beige)
      const lit = all.sub(body).toVar();
      const warm = max(lit.x.sub(lit.z), 0).toVar();
      all.assign(max(lit.sub(ember.mul(warm.mul(0.06).div(warm.add(0.06)))), 0).add(body.div(warm.mul(warm).mul(14).div(warm.add(0.1)).add(1))));
      return held(vivid(S, all, sst(0.12, 0.5, dot(all, LUMA)).mul(0.6).add(1.05)), 0.6).mul(1.4);
    };
    /** The wall's stuff at a place: `k` what stands there, `cup` the ice's hollows, `shafts` a hall's light there (`shaftsAt`). */
    const matter = (at, n, room, flow, k, cup, shafts, wetter = 0, sharp = 1) => {
      if (!has('ice')) return stone(at, n, room, flow, wetter, k, shafts);
      const col = vec3(0).toVar();
      S.If(k.x.lessThan(0.995), () => { col.assign(stone(at, n, room, flow, wetter, k, shafts)); });
      S.If(k.x.greaterThan(0.005), () => { col.assign(mix(col, ice(at, n, room, flow, cup, sharp), k.x)); });
      return col;
    };

    // the walls
    const phi = positionGeometry.x;
    const z = kit.rowZ(positionGeometry.y, 4);
    const stands = place(phi, z).toVar();
    const at = varying(world(stands), 'caveAt');
    const room = varying(stands, 'caveRoom');
    const nrm = varying(kit.bend(normalOf(phi, z, stands), z), 'caveN');
    const flow = varying(flowAt(stands), 'caveFlow');
    const shafts = shaftsAt(stands, 'caveShafts');
    const kinds = varying(kindsAt(z), 'caveKinds');
    const cupUV = varying(vec2(phi, z), 'caveUV');
    const angles = Float32Array.from({ length: 129 }, (_, i) => (i / 128) * Math.PI * 2);
    const walls = kit.body('cave-walls', kit.grid(angles, kit.rows([[-12, 48, 0.8], [48, 128, 1.6], [128, 300, 4]])), { order: 3,
      place: world(stands),
      colour: () => kit.seal(air(matter(at, normalize(nrm).toVar(), room, flow, kinds, has('ice') ? cupAt(cupUV.x, cupUV.y) : float(0), shafts), at), null, at),
    });

    // the water: light that drifts in threads under a skin that moves
    const wz = kit.rowZ(positionGeometry.y, 4);
    const wK = kindsAt(wz);
    // (in a hall it is a lake, and the sheet reaches to its shores)
    const wPlace = world(vec3(positionGeometry.x.mul(wK.w.mul(1.4).add(1)), WATER, wz));
    const wAt = varying(wPlace, 'waterAt');
    const wKinds = varying(wK, 'waterKinds');
    const wE = varying(riverE(wz), 'waterE');
    const wIce = has('ice') ? varying(vec2(kit.n3(wPlace.mul(0.05).add(off)), other(wPlace)), 'waterIce') : null;
    const water = kit.body('cave-water', kit.grid(kit.span(20, -30, 30), kit.rows([[-12, 300, 4]])), { order: 2,
      place: wPlace,
      colour: () => {
        const p = wAt;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const dist = length(p.sub(cameraPosition)).toVar();
        const calm = sst(110, 8, dist);
        const flow = vec2(0, U.t.mul(1.5));
        const g1 = kit.rel(p.xz.add(flow).mul(0.035)).yz;
        const g2 = kit.rel(p.xz.add(flow.mul(1.6)).mul(vec2(0.13, 0.09)).add(0.37)).yz;
        // (a hall's lake lies stiller than the river)
        const still = has('hall') ? max(wKinds.w, wKinds.y.mul(0.55)).mul(-0.68).add(1) : float(1);
        const n = normalize(vec3(g1.x.mul(0.16).add(g2.x.mul(0.1).mul(calm)).mul(still).negate(), 1, g1.y.mul(0.16).add(g2.y.mul(0.1).mul(calm)).mul(still).negate())).toVar();
        // the glow lies under the skin: it is read where the bent ray reaches it
        const deep = p.xz.add(V.xz.div(max(V.y.negate(), 0.25)).mul(0.7)).add(n.xz.mul(1.6)).toVar();
        const lane = deep.x.sub(kit.lineX(p.z)).sub(U.axis.x).sub(meander(p.z)).toVar();
        const w1 = kit.fbm3(vec3(deep.x.mul(0.16), U.t.mul(0.09), deep.y.add(U.t.mul(1.7)).mul(0.055)), 3).toVar();
        const e = riverC(p.z).mul(wE).toVar();
        const fres = pow(float(1).sub(max(dot(n, V.negate()), 0)), 5).mul(0.9).add(0.03);
        const r = S.reflect(V, n).toVar();
        const skin = vec3(0).toVar();
        const flowing = () => {
          const w2 = kit.fbm3(vec3(deep.x.mul(0.5).add(w1.mul(5)), U.t.mul(0.12).add(4), deep.y.add(U.t.mul(2.4)).mul(0.11).add(w1.mul(3))), 3).toVar();
          const thread = pow(max(float(1).sub(abs(w2.sub(0.5)).mul(5.5)), 0), 3).toVar();
          // what glows in it: grains of two drifting layers, seen only where they meet
          const grain = kit.rel(deep.add(vec2(0, U.t.mul(1.9))).mul(0.093)).w.oneMinus().mul(kit.rel(deep.add(vec2(U.t.mul(0.2), U.t.mul(1.3))).mul(vec2(0.041, 0.037)).add(0.31)).w.oneMinus());
          const spark = pow(grain, 9).mul(9).mul(calm).mul(U.high.mul(1.4).add(0.35));
          const lake = has('hall') ? max(wKinds.w, wKinds.y.mul(0.55)) : float(0);
          const shore = sst(9.5, 5, abs(lane)).toVar();
          const lit0 = e.mul(w1.mul(0.75).add(0.14).add(thread.mul(1.15))).mul(shore.mul(0.8).add(0.2)).mul(1.15)
            .add(mix(e, vec3(length(e)), 0.35).mul(spark).mul(shore))
            // (a dark river mirrors the worms)
            .add(mix(u.colAccent, u.colA, 0.4).mul(spark.mul(2).add(grain.mul(grain).mul(calm).mul(0.12))).mul(play.out.z));
          const wallsSeen = mix(e.mul(0.2), kit.env(r, p, float(0.1)), sst(0.05, 0.6, r.y)).mul(kit.n3(p.mul(vec3(0.35, 1, 0.12)).add(vec3(0, 0, r.x.mul(3)))).mul(1.2).add(0.2));
          let glow = lit0;
          let seen = wallsSeen;
          if (has('hall')) {
            // the lake: clear where the day falls in, the river's threads faint in it; in its skin stand the walls across it, the shaft, the island and the opening
            const at3 = kit.toRoom(p).toVar();
            const clearC = mix(u.colB, u.colA, 0.35).mul(dot(U.beamC, vec3(0.4)));
            const pool = vec3(0).toVar();
            const sky = vec3(0).toVar();
            const roofY = float(HALL.high + 40 * size.high);
            const ry = max(r.y, 0.03).toVar();
            const o = at3.xy.div(vec2(HALL.wide + 46 * size.wide, roofY)).toVar();
            const s = r.xy.div(vec2(HALL.wide + 46 * size.wide, roofY)).toVar();
            const ss = max(dot(s, s), 1e-5).toVar();
            const so = dot(o, s).toVar();
            const reach = min(S.sqrt(max(so.mul(so).sub(ss.mul(dot(o, o).sub(1))), 0)).sub(so).div(ss), 170).toVar();
            const wall = at3.add(r.mul(reach)).toVar();
            const across = mix(u.colB, u.colAccent, sst(0.35, 0.7, kit.n3(vec3(wall.xy.mul(0.022), wall.z.mul(0.012))))).mul(kit.n3(wall.mul(vec3(0.1, 0.07, 0.1))).mul(0.5).add(0.06)).mul(play.sun).mul(0.9).toVar();
            across.assign(mix(across, vec3(dot(across, vec3(0.4, 0.34, 0.3))), 0.36).mul(0.82));
            // (low down the lamps and the wet foot of the wall are brightest)
            across.addAssign(mix(u.colAccent, u.colB, 0.3).mul(exp(max(wall.y.sub(WATER), 0).mul(-0.16))).mul(0.2));
            S.Loop(3, ({ i }) => {
              const H = holeP.element(i).toVar();
              const q = p.xz.sub(vec2(H.x.add(kit.lineX(H.y)).add(U.axis.x), H.y)).toVar();
              S.If(H.w.greaterThan(0).and(H.z.greaterThan(9)).and(abs(q.y).lessThan(HALL.long)), () => {
                pool.addAssign(clearC.mul(exp(dot(q, q).div(H.z.mul(H.z).mul(2.2)).negate())).mul(H.w));
                const up = q.add(r.xz.mul(roofY.sub(WATER).div(ry))).toVar();
                // (the sky is worked out only where the mirrored ray goes out through the opening)
                const open = sst(H.z.mul(1.08), H.z.mul(0.9), length(up)).toVar();
                S.If(open.greaterThan(0), () => { sky.addAssign(skyOf(r).mul(open).mul(H.w)); });
                // where the mirrored ray passes the shaft nearest, and how high up that is
                const rr = max(dot(r.xz, r.xz), 0.02).toVar();
                const t = max(dot(q, r.xz).negate().div(rr), 0).toVar();
                const by = q.add(r.xz.mul(t)).toVar();
                const d2 = dot(by, by).toVar();
                const y = t.mul(r.y).toVar();
                const mound = exp(d2.div(-118)).mul(HALL.island + 2.4).toVar();
                const isle = sst(mound.add(0.4), mound.mul(0.7), y).mul(sst(0, 6, t)).mul(sst(150, 90, d2)).toVar();
                S.If(isle.greaterThan(0), () => { sky.assign(mix(sky, leafC.mul(dayC).mul(kit.n3(vec3(by.mul(0.8), y)).add(0.5)).mul(H.w).mul(0.9), isle)); });
                sky.addAssign(U.beamC.mul(exp(d2.div(H.z.mul(H.z).mul(0.34)).negate())).mul(sst(0, 4, t)).mul(sst(roofY.sub(WATER), roofY.mul(0.7), y)).mul(isle.oneMinus()).mul(H.w).mul(0.5));
              });
            });
            const net = float(0).toVar();
            S.If(max(pool.x, max(pool.y, pool.z)).greaterThan(0.004), () => { net.assign(kit.caustic(deep.mul(0.3), U.t.mul(0.5)).mul(0.9).add(w1.mul(0.7)).add(0.12)); });
            glow = mix(lit0, lit0.mul(0.62).add(pool.mul(net)), lake);
            seen = mix(wallsSeen, across, lake).add(sky.mul(lake));
          }
          skin.assign(mix(glow, seen, max(fres, lake.mul(fres.mul(1.5).add(0.24))).min(0.92)));
        };
        // (nothing of it is seen where the river has frozen)
        if (has('ice')) S.If(wKinds.x.lessThan(0.995), flowing);
        else flowing();
        const paint = u.colBase.mul(0.25).add(0.004).toVar();
        const rough = float(0.13).toVar();
        if (has('ice')) {
          // a frozen skin: the river's light goes on under it, cracks stand in it white, snow has blown over it in long tongues
          S.If(wKinds.x.greaterThan(0.005), () => {
            const c2 = kit.rel(p.xz.mul(0.011).add(0.2)).x.toVar();
            const drift = sst(0.6, 0.86, kit.n3(vec3(p.x.mul(0.24), 3, p.z.mul(0.06))).mul(0.7).add(c2.mul(0.4)).add(sst(4, 10, abs(lane)).mul(0.3))).toVar();
            const crack = vec2(0).toVar();
            S.If(dist.lessThan(100), () => { crack.assign(sheets(p, S.refract(V, vec3(0, 1, 0), float(0.76)), float(3.4), wIce.x, 0.5).mul(calm)); });
            const day = iceDay.mul(play.sun).toVar();
            // (the river's ice is the other one of the two, so both stand in every picture)
            const two = wIce.y.oneMinus().toVar();
            const under = mix(mix(e, vec3(dot(e, LUMA)), 0.6), e.mul(0.4).add(secondC.mul(wE).mul(0.6)), two).mul(w1.mul(0.95).add(pow(max(float(1).sub(abs(w1.sub(0.5)).mul(7)), 0), 3).mul(0.3)).add(0.14)).mul(1.1);
            const frozen = pow(mix(clear, clear2, two), vec3(1.7)).mul(under.add(day.mul(0.18))).add(mix(clear, vec3(0.75, 0.9, 1), 0.45).mul(crack.x.mul(0.75).add(crack.y)).mul(under.add(day.mul(0.4)).add(0.02)));
            const snow = vec3(0).toVar();
            S.If(drift.greaterThan(0.01), () => { snow.assign(snowOf(p, vec3(0, 1, 0), day.mul(0.66).add(e.mul(0.2)), calm, two)); });
            // the bright roof stands in it upside down
            const roof = pow(mix(clear2, clear, two), vec3(1.6)).mul(day).mul(sst(0.35, 0.7, kit.n3(vec3(p.x.mul(0.05).add(r.x.mul(1.5)), 9, p.z.mul(0.03).add(r.z.mul(1.5)))))).mul(fres.mul(1.1).add(0.06));
            const face = mix(frozen.add(roof), snow, drift);
            skin.assign(mix(skin, face, wKinds.x));
            paint.assign(mix(paint, vec3(0.5, 0.58, 0.65).mul(drift), wKinds.x));
            rough.assign(mix(rough, drift.mul(0.6).add(0.2), wKinds.x));
          });
        }
        const col = kit.light({ p, n, V, alb: paint, rough, f0: vec3(0.02), gloss: float(0), emit: skin });
        return kit.seal(air(col, p), null, p);
      },
    });

    // glow worms: a light, and the thread it lets down with drops along it
    const worm = (i) => {
      const { id, z: wz0 } = kit.cell(i, 0.34, 40);
      const a = kit.rnd(id, 31);
      const p = float(Math.PI).add(a.sub(0.5).mul(2.3)).add(kit.rnd(id, 34).sub(0.5).mul(0.2));
      // (in the dark more and more of them are seen)
      const stars = S.clamp(play.level.z.sub(1), 0, 1.5).mul(play.on).mul(0.16);
      const many = sst(0.42, 0.62, kit.n3(vec3(wz0.mul(0.06), p.mul(2.2), off)).add(stars));
      // the thread swings from the roof
      const phase = wz0.mul(0.035).add(kit.rnd(id, 36).mul(2)).toVar();
      const lean = play.worm.z.mul(cos(phase)).sub(play.worm.w.mul(sin(phase))).mul(play.on).toVar();
      const wKind = kindsAt(wz0).toVar();
      const size = many.mul(max(wKind.x.add(wKind.z), wKind.w.mul(0.45)).oneMinus()).mul(0.26).mul(kit.rnd(id, 33).mul(0.7).add(0.5)).mul(play.level.z.sub(1).mul(play.on).mul(0.4).add(1)).toVar();
      return { id, z: wz0, place: place(p, wz0), size, up: vec3(lean, float(1), lean.mul(0.3)) };
    };
    const worms = kit.cards('cave-worms', WORMS, (i) => {
      const w = worm(i);
      return world(w.place.add(vec3(0, -1.5, 0)).sub(vec3(w.up.x, 0, w.up.z).mul(w.size.mul(5.9))));
    }, (i) => worm(i).size, (i, q, dist, p) => {
      const id = S.floor(U.cam.z.div(0.34)).add(40).sub(i);
      const h = kit.rnd(id, 35).toVar();
      const heard = kit.heard(S.floor(h.mul(7)).add(8), dist.div(60)).toVar();
      const since = play.worm.x.sub(dist.div(210)).sub(h.mul(0.05)).toVar();
      const called = sst(0, 0.03, since).mul(exp(max(since, 0).mul(-4.5))).mul(play.worm.y);
      const beat = mix(heard.mul(1.8).add(0.22), heard.mul(0.9).add(0.3).mul(play.level.z).add(called.mul(2.6)), play.on).toVar();
      const y = q.y.mul(7);
      const dot0 = exp(q.x.mul(q.x).mul(4).add(y.sub(5.9).mul(y.sub(5.9)).mul(4)).mul(-2.4)).mul(2.6);
      const beads = pow(sin(y.mul(5.2).add(h.mul(20))).mul(0.5).add(0.5), 6).mul(1.4).add(0.12);
      const thread = exp(q.x.mul(q.x).mul(-150)).mul(beads).mul(sst(5.8, 4.6, y)).mul(sst(-6.8, -1, y.add(h.mul(4)))).mul(sst(60, 20, dist));
      return mix(u.colAccent, u.colA, h).add(0.12).mul(dot0.mul(beat).add(thread.mul(beat.mul(0.5).add(0.2))));
    }, { tall: 7, up: worm(float(instanceIndex)).up });
    worms.userData.plays = { cave, song: kit.song, state: () => [cave.mode, cave.figure, +cave.on.toFixed(2), +cave.out.toFixed(1), ...Array.from(cave.level, (v) => +v.toFixed(2))] }; // (for the checks and the looks: what is played now)

    // hanging and standing stone
    const profile = [[0, -1], [0.05, -0.985], [0.09, -0.93], [0.13, -0.84], [0.19, -0.7], [0.27, -0.55], [0.34, -0.42], [0.45, -0.3], [0.58, -0.2], [0.8, -0.1], [1.15, -0.03], [1.7, 0.05]];
    const drip = kit.turned(profile, 12);
    // what stands is blunt: ledge on ledge, as the drops built it
    const heap = kit.turned([[0, -1], [0.14, -0.996], [0.27, -0.975], [0.35, -0.935], [0.36, -0.88], [0.33, -0.85], [0.46, -0.81], [0.52, -0.74], [0.48, -0.67], [0.6, -0.62], [0.68, -0.52], [0.63, -0.45], [0.78, -0.39], [0.88, -0.27], [0.83, -0.2], [1.02, -0.14], [1.3, -0.05], [2, 0.06]], 20);
    // and a pillar where the two have met: narrow at its waist, fluted
    const waist = [[2.5, -1.02], [1.75, -0.97], [1.42, -0.92], [1.22, -0.85], [1.08, -0.76], [0.98, -0.66], [0.94, -0.56], [0.96, -0.46], [1.04, -0.36], [1.18, -0.26], [1.36, -0.17], [1.62, -0.09], [2.1, -0.03], [3, 0.04]];
    // (the ice's are broken off at a slant, and that takes more rows)
    const rows = has('ice') ? Array.from({ length: 27 }, (_, k) => { const y = -1.02 + (1.06 * k) / 26; const n = Math.max(1, waist.findIndex((p) => p[1] >= y)); const [a, b] = [waist[n - 1], waist[n]]; return [a[0] + (b[0] - a[0]) * Math.min(1, Math.max(0, (y - a[1]) / (b[1] - a[1]))), y]; }) : waist;
    const pillar = kit.turned(rows, has('ice') ? 26 : 40);
    const spike = (name, count, step, where, geometry = drip, rag = 0.9) => {
      const i = float(instanceIndex);
      const c = where(kit.cell(i, step, Math.ceil(12 / step)));
      const g = positionGeometry;
      const y = g.y.mul(c.long);
      const wob = kit.n3(vec3(g.x.mul(2.3), y.mul(0.55), g.z.mul(2.3)).add(c.id.mul(3.7))).sub(0.5);
      const ring = sin(y.mul(3.4).add(wob.mul(5))).mul(0.07).add(1);
      let local = vec3(g.x.mul(c.wide).mul(wob.mul(rag).add(1)).mul(ring), y.mul(c.up), g.z.mul(c.wide).mul(wob.mul(rag).add(1)).mul(ring));
      // (one that is not there has no width, and its normal is still a number)
      const thick = max(c.wide, 1e-3).toVar();
      let n0 = vec3(S.normalGeometry.x.div(thick), S.normalGeometry.y.div(c.long).mul(c.up), S.normalGeometry.z.div(thick));
      if (c.frozen) {
        // a frozen fall: strands side by side round it, and where it has broken a slanted face that is not even
        const a = S.atan(g.z, g.x).toVar();
        const strands = a.mul(5).add(wob.mul(7)).add(c.id).toVar();
        const swell = abs(cos(strands)).toVar();
        local = local.mul(mix(vec3(1), vec3(swell.mul(0.3).add(0.8), 1, swell.mul(0.3).add(0.8)), c.frozen)).toVar();
        n0 = n0.add(vec3(sin(a).negate(), 0, cos(a)).mul(sin(strands).mul(S.sign(cos(strands))).mul(1.1).mul(c.frozen).div(thick)));
        const cut = c.breaks.mul(c.long).add(local.x.mul(0.8)).add(local.z.mul(0.35)).add(kit.n3(vec3(g.x.mul(2.7), c.id, g.z.mul(2.7))).mul(0.8)).toVar();
        const over = local.y.sub(cut).toVar();
        const shut = S.clamp(over.div(c.long.mul(0.16)), 0, 1).oneMinus();
        const broken = S.step(0, over).mul(c.frozen).toVar();
        local = mix(local, vec3(local.x.mul(shut), cut.sub(over.mul(0.02)), local.z.mul(shut)), broken);
        n0 = mix(n0, vec3(-0.8, 1, -0.35), broken);
      }
      const lp = c.root.add(local).toVar();
      const n = normalize(n0);
      const pAt = varying(world(lp), `${name}At`);
      const pRoom = varying(lp, `${name}Room`);
      const pN = varying(n, `${name}N`);
      const pFlow = varying(flowAt(lp), `${name}Flow`);
      const pShafts = shaftsAt(lp, `${name}Shafts`);
      const pKinds = varying(kindsAt(lp.z), `${name}Kinds`);
      return kit.body(name, geometry, {
        place: world(lp), count, colour: () => kit.seal(air(matter(pAt, normalize(pN).toVar(), pRoom, pFlow, pKinds, float(0.95), pShafts, 0.16, 0.5), pAt), null, pAt),
      });
    };
    const hung = spike('caveHung', 150, 1.9, ({ id, z: sz }) => {
      const p = float(Math.PI).add(kit.rnd(id, 41).sub(0.5).mul(2.1));
      const root = place(p, sz).toVar();
      const h = kit.rnd(id, 42);
      // over the lane the tip stays well above the flight
      const roomFor = max(root.y.sub(mix(float(9.2), float(-2), sst(9, 13, abs(root.x)))), 0.6);
      const k = kindsAt(sz).toVar();
      // (icicles are thin and hang in crowds; under the opening of a hall hang few, among the crystals none)
      const much = max(k.z, k.w.mul(0.45)).oneMinus();
      const long = min(h.mul(h).mul(k.w.mul(12).add(11)).add(1.4), roomFor).mul(much).mul(S.select(kit.rnd(id, 49).lessThan(size.many * 0.7 + 0.3), 1, 0.2));
      const sunk = k.x.mul(long.mul(0.06).add(0.4)).toVar();
      return { id, root: root.add(vec3(0, sunk.add(0.35), 0)), long: max(long.add(sunk), 0.05), wide: long.mul(k.x.mul(-0.04).add(0.09)).add(kit.rnd(id, 43).mul(0.3).add(0.24).mul(k.x.mul(-0.35).add(1)).mul(much)), up: float(1) };
    });
    // they stand in families: a tall one and its smaller ones round it
    const stood = spike('caveStood', 96, 2.9, ({ id, z: sz0 }) => {
      const home = floorAt(id.div(4)).toVar();
      const one = id.sub(home.mul(4)).toVar();
      const side = S.select(kit.rnd(home, 45).greaterThan(0.5), float(1), float(-1));
      const turnOf = one.mul(2.1).add(kit.rnd(home, 44).mul(6.3));
      const far = S.min(one, 1).mul(kit.rnd(id, 48).mul(0.9).add(1.5));
      const sz = sz0.add(one.mul(2.9)).sub(4).add(sin(turnOf).mul(far));
      const k = kindsAt(sz).toVar();
      const x = side.mul(kit.rnd(home, 46).mul(5).add(12.5)).add(cos(turnOf).mul(far)).add(meander(sz).mul(k.w.oneMinus())).add(side.mul(k.w).mul(LAKE));
      const long = S.select(one.lessThan(0.5), kit.rnd(home, 47).mul(5).add(2.6), kit.rnd(id, 47).mul(2).add(0.7)).mul(k.w.mul(0.9).add(1)).mul(max(k.x, k.z).oneMinus()).add(0.02);
      return { id, root: vec3(x, bank(x, sz, k).sub(0.3), sz), long, wide: long.mul(0.085).add(max(k.x, k.z).oneMinus().mul(0.34)), up: float(-1) };
    }, heap, 0.3);
    const pillars = spike('cavePillars', 9, 37, ({ id, z: sz }) => {
      const side = S.select(kit.rnd(id, 61).greaterThan(0.5), float(1), float(-1));
      const k = kindsAt(sz).toVar();
      const x = side.mul(kit.rnd(id, 62).mul(3.4).add(14.2)).add(meander(sz).mul(k.w.oneMinus())).add(side.mul(k.w).mul(LAKE));
      // (a hall is higher than any of them)
      const there = max(k.w.mul(4), k.z).min(1).oneMinus().toVar();
      const foot = bank(x, sz, k).sub(k.x.mul(1.5).add(0.4)).toVar();
      const thick = kit.rnd(id, 63).mul(0.5).add(0.95).mul(there).toVar();
      if (!has('ice')) return { id, root: vec3(x, foot, sz), long: there.mul(25).add(0.05), wide: thick, up: float(-1) };
      // in the ice they are falls that froze: they come from the roof, one in three has broken off
      const top = rootOf(vec3(x, 0, sz), vec3(0, -1, 0), float(16), 2).toVar();
      const long = mix(float(25), top.sub(foot).add(1.6), k.x);
      return { id, root: vec3(x, foot, sz), long: there.mul(long).add(0.05), wide: thick.mul(k.x.mul(0.35).add(1)), up: float(-1), frozen: k.x, breaks: S.select(kit.rnd(id, 64).lessThan(0.34), kit.rnd(id, 65).mul(0.3).add(0.28), float(9)) };
    }, pillar);

    // crystals on the banks: light held in clear stone
    const prism = kit.turned([[0, 1], [0.62, 0.8], [1, 0.72], [1.06, 0.1], [0.9, 0]], 6).toNonIndexed();
    prism.computeVertexNormals();
    prism.boundingSphere = new T.Sphere(new T.Vector3(), 1e6);
    const ci = float(instanceIndex);
    const group = S.floor(ci.div(CRYSTAL.count));
    const one = ci.sub(group.mul(CRYSTAL.count));
    const cc = kit.cell(group, CRYSTAL.step, 1);
    const cs = { side: kit.rnd(cc.id, 51), out: kit.rnd(cc.id, 52) };
    const cSide = S.select(cs.side.greaterThan(0.5), float(1), float(-1));
    const cK = kindsAt(cc.z);
    const cx = cSide.mul(cs.out.mul(3).add(12).add(cK.w.mul(LAKE))).add(meander(cc.z).mul(cK.w.oneMinus()));
    const h1 = kit.rnd(cc.id.mul(17).add(one), 53);
    const h2 = kit.rnd(cc.id.mul(17).add(one), 54);
    const turnA = one.mul(2.399).add(h1.mul(1.2));
    const tip = one.div(CRYSTAL.count).mul(0.95).add(h2.mul(0.25));
    const axis = normalize(vec3(cos(turnA).mul(tip), float(1.1).sub(tip.mul(0.55)), sin(turnA).mul(tip)));
    const t1 = normalize(cross(axis, vec3(0.31, 0.2, 0.93)));
    const t2 = cross(axis, t1);
    const longC = float(6.6).sub(tip.mul(3.6)).mul(h1.mul(0.7).add(0.65)).mul(max(cK.x, cK.z).oneMinus());
    const wideC = longC.mul(0.11).add(h2.mul(0.16)).add(0.1);
    const g = positionGeometry;
    const cLocal = t1.mul(g.x.mul(wideC)).add(t2.mul(g.z.mul(wideC))).add(axis.mul(g.y.mul(longC)));
    const cRoot = vec3(cx, bank(cx, cc.z, cK).sub(0.3), cc.z).add(vec3(cos(turnA), 0, sin(turnA)).mul(tip.mul(0.9)));
    const cAt = varying(world(cRoot.add(cLocal)), 'crystalAt');
    const cN = varying(t1.mul(S.normalGeometry.x).add(t2.mul(S.normalGeometry.z)).add(axis.mul(S.normalGeometry.y)), 'crystalN');
    const cUp = varying(g.y, 'crystalUp');
    const cHue = varying(fract(h2.add(cs.out)), 'crystalHue');
    // the last stroke of its bank runs from near to far; one crystal after another takes it up
    const cStroke = S.select(cs.side.greaterThan(0.5), play.gem.zw, play.gem.xy);
    const cSince = cStroke.x.sub(max(ahead(cc.z), 0).div(300)).sub(tip.mul(0.05));
    const cFlare = varying(vec2(sst(0, 0.02, cSince).mul(exp(max(cSince, 0).mul(-3.4))).mul(cStroke.y), lit(cc.z)), 'crystalFlare');
    const crystals = kit.body('cave-crystals', prism, {
      place: world(cRoot.add(cLocal)), count: CRYSTAL.count * CRYSTAL.cells,
      colour: () => {
        const V = normalize(cAt.sub(cameraPosition)).toVar();
        const n = normalize(cN).toVar();
        const c = mix(u.colAccent, u.colAccent.mul(0.55).add(0.3), sst(0.3, 0.7, cHue)).toVar();
        // what is seen inside: the bent ray crosses veils and flaws, brighter toward the foot
        const inside = S.refract(V, n, float(0.66)).toVar();
        const q = cAt.add(inside.mul(0.9)).toVar();
        const veil = kit.fbm3(q.mul(1.9), 3).toVar();
        const flaw = pow(max(float(1).sub(abs(kit.n3(q.mul(vec3(3.1, 1.2, 3.1))).sub(0.5)).mul(9)), 0), 2);
        const heard = kit.heard(float(6), length(cAt.sub(cameraPosition)).div(80)).toVar();
        const beat = mix(heard.mul(1.1).add(U.snare.mul(1.3)).add(0.35), heard.mul(0.8).add(0.5).mul(play.level.y).add(cFlare.x.mul(3.2)).mul(cFlare.y), play.on).toVar();
        const glow = c.mul(veil.mul(1.5).add(flaw.mul(1.2)).add(0.1)).mul(float(1.25).sub(cUp.mul(0.75))).mul(beat);
        const col = kit.light({
          p: cAt, n, V, alb: c.mul(0.12), rough: float(0.12), f0: vec3(0.06), emit: glow, gloss: float(1.6), thru: c.mul(0.5),
        });
        return kit.seal(air(col, cAt), null, cAt);
      },
    });

    const only = [];
    const forged = shapes({ T, bound: kit.bound, merge: kit.merge });
    const part = S.attribute('part');
    if (has('crystals')) {
      // each giant lies across the flight, as ./cave-forms.js `giantOf` says, from its foot in the rock to its point; round the foot grow others
      const giant = (c) => {
        const r = (k) => kit.rnd(c.id, k);
        const thick = r(71).mul(r(71)).mul(2.2).add(1.2).mul(size.thick).toVar();
        const h3 = r(73).toVar();
        const lean = S.select(h3.greaterThan(0.24), mix(float(0.62), float(1.34), h3), mix(float(-0.1), float(0.38), h3.div(0.24))).mul(S.select(r(72).greaterThan(0.5), float(1), float(-1))).toVar();
        const off2 = S.select(r(74).greaterThan(0.42), float(1), float(-1)).mul(r(75).mul(r(75)).mul(7).add(thick).add(GIANT.clear)).toVar();
        const [ca, sa] = [cos(lean).toVar(), sin(lean).toVar()];
        const flip = S.select(r(80).greaterThan(0.36), float(1), float(-1)).mul(S.select(sa.greaterThan(0), float(1), float(-1)));
        const up = normalize(vec3(ca, sa, r(78).sub(0.5).mul(0.7))).mul(flip).toVar();
        const e1 = vec3(sa.negate(), ca, 0);
        return { thick, up, e1, e2: cross(up, e1).toVar(), near: vec3(sa.negate().mul(off2), ca.mul(off2), c.z).toVar() };
      };
      const i = float(instanceIndex);
      const home = floorAt(i.add(0.5).div(GIANT.each)).toVar();
      const j = i.sub(home.mul(GIANT.each)).toVar();
      const c = kit.cell(home, GIANT.step, GIANT.behind);
      const r = (k) => kit.rnd(c.id, k);
      const own = c.id.mul(GIANT.each).add(j).toVar();
      const q = (k) => kit.rnd(own, k);
      const small = S.step(GIANT.beside + 0.5, j).toVar();
      const main = S.step(j, 0.5).toVar();
      const G0 = giant(c);
      const { thick, up, e1, e2 } = G0;
      const turn = j.mul(2.39996).add(r(79).mul(TAU)).toVar();
      const out = e1.mul(cos(turn)).add(e2.mul(sin(turn))).toVar();
      const from = G0.near.add(out.mul(thick).mul(mix(float(0.82), q(83).mul(0.85).add(0.75), small)).mul(main.oneMinus())).toVar();
      const way = rootOf(from, up);
      const axisG = normalize(mix(up, up.mul(0.9).add(out.mul(q(85).mul(0.8).add(q(83).mul(0.5)).add(0.1))).add(vec3(q(86), q(87), q(88)).sub(0.5).mul(0.5)), small)).toVar();
      const reach = way.add(r(76).mul(30).add(9)).toVar();
      const wide = min(thick, reach.div(11)).mul(mix(mix(q(84).mul(0.25).add(0.36), q(84).mul(q(84)).mul(0.24).add(0.17), small), float(1), main)).toVar();
      const grown = shareOf('crystals', wayAt(c.z)).mul(bigOf('crystals')).toVar();
      const sunk = wide.mul(small.mul(0.6).add(1.6)).add(0.5).toVar();
      const long = mix(mix(reach.mul(q(89).mul(0.42).add(0.34)), thick.mul(q(89).mul(1.5).add(0.9)).mul(float(1.45).sub(q(83).mul(0.7))), small), reach, main).mul(grown).add(sunk).toVar();
      const across = wide.mul(sst(0, 0.5, grown)).add(1e-3).toVar();
      const roll = q(90).mul(TAU);
      const s1 = normalize(cross(axisG, vec3(0.31, 0.2, 0.93))).toVar();
      const f1 = s1.mul(cos(roll)).add(cross(axisG, s1).mul(sin(roll))).toVar();
      const f2 = cross(f1, axisG);
      const g3 = positionGeometry;
      const tall = part.mul(long).add(g3.y.mul(across)).toVar();
      const lp = from.sub(up.mul(way.sub(small.mul(thick).mul(1.1)))).add(axisG.mul(tall.sub(sunk))).add(f1.mul(g3.x.mul(across))).add(f2.mul(g3.z.mul(across)));
      const gAt = varying(world(lp), 'gemAt');
      const gP = varying(vec3(g3.x, tall.div(across), g3.z), 'gemP');
      const gA = varying(kit.bend(axisG, c.z), 'gemA');
      const gF = varying(kit.bend(f1, c.z), 'gemF');
      const gOwn = varying(vec4(fract(r(81).mul(3.7).add(small.mul(S.step(0.72, q(82))).mul(0.4))), long.div(across), across, q(91)), 'gemOwn');
      // the strokes of its bank run along it from its foot; the small ones have the worms' part, and alone stay lit at the end of a build
      const stroke = S.select(r(72).greaterThan(0.5), play.gem.zw, play.gem.xy);
      const gS = varying(vec4(stroke.x.sub(max(ahead(c.z), 0).div(300)), stroke.y, lit(c.z), small), 'gemS');
      // the rock has grown up round each foot, broken where the crystal came through
      const boss = giant(kit.cell(i, GIANT.step, GIANT.behind));
      const bossWay = rootOf(boss.near, boss.up);
      const bossAt = boss.near.sub(boss.up.mul(bossWay)).toVar();
      const inward = normalize(vec3(bossAt.xy.negate().div(vec2(25 * size.wide, 22 * size.high)), 0)).toVar();
      const b1 = normalize(cross(inward, vec3(0.1, 0.05, 1))).toVar();
      const b2 = cross(inward, b1).toVar();
      const bossR = min(boss.thick, bossWay.add(9).div(11)).mul(sst(0, 0.5, shareOf('crystals', wayAt(bossAt.z)))).toVar();
      const mound = (a0, k) => {
        const [x, y] = [cos(a0), sin(a0)];
        const n = kit.n3(vec3(x.mul(2.1), y.mul(2.1), k.mul(1.7)).add(bossAt.mul(0.31))).toVar();
        // (it breaks in steps)
        const step1 = floorAt(n.mul(5)).div(5).add(sst(0.6, 1, fract(n.mul(5))).mul(0.2));
        const wideB = mix(float(4.2), float(0.8), pow(k, 0.7)).mul(n.mul(0.7).add(0.65));
        const tallB = pow(k, 1.4).mul(1.7).sub(k.oneMinus().mul(0.9)).add(step1.mul(S.sqrt(k)).mul(1.3));
        return bossAt.add(b1.mul(x).add(b2.mul(y)).mul(wideB.mul(bossR))).add(inward.mul(tallB.mul(bossR)));
      };
      const [ma, mk] = [positionGeometry.x, positionGeometry.y];
      const mP = mound(ma, mk).toVar();
      // (a heap that is not there has no size, and its normal is still a number)
      const mN = normalize(cross(mound(ma.add(0.12), mk).sub(mP), mound(ma, mk.add(0.06)).sub(mP)).add(inward.mul(1e-7))).toVar();
      const mAt = varying(world(mP), 'bossAt');
      const mRoom = varying(mP, 'bossRoom');
      const mNv = varying(mN.mul(S.sign(dot(mN, inward.add(b1.mul(cos(ma)).add(b2.mul(sin(ma))).mul(0.6))))), 'bossN');
      const mFlow = varying(flowAt(mP), 'bossFlow');
      const mShafts = shaftsAt(mP, 'bossShafts');
      const mKinds = varying(kindsAt(mP.z), 'bossKinds');
      const mUp = varying(mk, 'bossUp');
      only.push(kit.body('cave-bosses', kit.grid(kit.span(22, 0, TAU), kit.span(8, 0, 1)), {
        place: world(mP), count: GIANT.count, order: 1,
        colour: () => {
          const lit1 = mix(u.colAccent, u.colB, 0.4).mul(mUp.mul(mUp)).mul(mix(float(0.12), play.level.y.mul(0.12), play.on));
          return kit.seal(air(matter(mAt, normalize(mNv).toVar(), mRoom, mFlow, mKinds, float(0.9), mShafts, 0, 0.5).add(lit1), mAt), null, mAt);
        },
      }));
      const six = (list) => list.map(([x, y, z, d]) => ({ n: vec3(x, y, z), d }));
      const faces = [...six(GEM.sides), ...six(GEM.tips)];
      /** What a ray from `at` (room `from`) meets: the wall across the cave in its two colours, the light over the river's bed, other crystals, the lamps. */
      const seen = (dir, at, from) => {
        const a = max(dot(dir.xy, dir.xy), 0.02).toVar();
        const b = dot(from.xy, dir.xy).toVar();
        const side = S.sqrt(max(b.mul(b).sub(a.mul(dot(from.xy, from.xy).sub(27 * 27))), 1)).sub(b).div(a);
        const t = S.clamp(min(side, S.select(dir.y.lessThan(-0.02), from.y.sub(WATER + 1.5).div(dir.y.negate().max(0.02)), float(99))), 1, 90).toVar();
        const hit = at.add(dir.mul(t)).toVar();
        const rock = kit.n3(hit.mul(vec3(0.19, 0.11, 0.19))).toVar();
        const c3 = mix(u.colAccent, u.colB, sst(0.35, 0.65, kit.n3(hit.mul(0.035)))).mul(sst(0.2, 0.85, rock)).mul(0.3).toVar();
        c3.addAssign(riverC(hit.z).mul(exp(max(from.y.add(dir.y.mul(t)).sub(WATER), 0).mul(-0.16))).mul(rock.mul(0.9).add(0.1)).mul(0.5));
        const lit3 = kit.n3(hit.mul(vec3(0.12, 0.045, 0.12)).add(31)).toVar();
        c3.addAssign(mix(u.colA, u.colAccent, sst(0.6, 0.72, lit3)).mul(sst(0.56, 0.7, lit3)).mul(0.75));
        S.Loop(3, ({ i: k }) => {
          const D = kit.lampP.element(k.add(1)).xyz.sub(at).toVar();
          const d2 = dot(D, D).toVar();
          c3.addAssign(kit.lampC.element(k.add(1)).xyz.mul(pow(max(dot(dir, D.div(S.sqrt(d2))), 0), 60)).mul(float(900).div(d2.add(300))).min(1.6));
        });
        return c3;
      };
      only.push(kit.body('cave-giants', forged.gem(), {
        place: world(lp), count: GIANT.count * GIANT.each, order: 1, side: T.FrontSide,
        colour: () => {
          const V = normalize(gAt.sub(cameraPosition)).toVar();
          const dist = length(gAt.sub(cameraPosition)).toVar();
          const A = normalize(gA).toVar();
          const F = normalize(gF).toVar();
          const G = cross(F, A).toVar();
          const p = gP.toVar();
          const L = gOwn.y;
          const v = vec3(dot(V, F), dot(V, A), dot(V, G)).toVar();
          // the face it is on and the one next to it: the edge between them is cut, and as wide as a pixel far off
          const over = p.y.greaterThan(L.mul(0.5));
          const here = vec3(p.x, S.select(over, p.y.sub(L), p.y.negate()), p.z).toVar();
          const [d1, d2] = [float(99).toVar(), float(99).toVar()];
          const [n1, n2] = [vec3(0, 1, 0).toVar(), vec3(0, 1, 0).toVar()];
          for (const f of faces) {
            const d = float(f.d).sub(dot(f.n, here)).toVar();
            S.If(d.lessThan(d1), () => { d2.assign(d1); n2.assign(n1); d1.assign(d); n1.assign(f.n); }).ElseIf(d.lessThan(d2), () => { d2.assign(d); n2.assign(f.n); });
          }
          const least = dist.mul(0.0011).div(gOwn.z).toVar();
          const cut = max(least.mul(1.4), 0.045).toVar();
          const edge = sst(cut, cut.mul(0.35), d2).mul(float(0.045).div(cut)).toVar();
          const turned = (n) => vec3(n.x, S.select(over, n.y, n.y.negate()), n.z);
          const flat = turned(n1).toVar();
          const skin = kit.rel(vec2(p.x.add(p.z).mul(0.09), p.y.mul(0.045)).add(gOwn.w)).toVar();
          const nl = normalize(mix(flat, turned(n2), sst(cut, 0, d2).mul(0.5)).add(vec3(skin.y, skin.z.mul(0.4), skin.y.negate()).mul(0.035))).toVar();
          const n = F.mul(nl.x).add(A.mul(nl.y)).add(G.mul(nl.z)).toVar();
          // through it: the bent ray, the face it meets on the far side, that one's edge, and the way it goes on from there
          const d = normalize(S.refract(v, nl, float(0.65))).toVar();
          const down = d.y.lessThan(0);
          const po = vec3(p.x, S.select(down, p.y.negate(), p.y.sub(L)), p.z).toVar();
          const dir = vec3(d.x, abs(d.y), d.z).toVar();
          const t = float(24).toVar();
          const nb = vec3(0, 1, 0).toVar();
          for (const f of faces) {
            const den = dot(f.n, dir).toVar();
            S.If(den.greaterThan(1e-3), () => { const s = float(f.d).sub(dot(f.n, po)).div(den); S.If(s.lessThan(t), () => { t.assign(s); nb.assign(f.n); }); });
          }
          t.assign(max(t, 0));
          const back = po.add(dir.mul(t)).toVar();
          const [b1, b2] = [float(99).toVar(), float(99).toVar()];
          for (const f of faces) { const s = float(f.d).sub(dot(f.n, back)).toVar(); b2.assign(min(b2, max(b1, s))); b1.assign(min(b1, s)); }
          const leaves = S.refract(dir, nb.negate(), float(1.54)).toVar();
          leaves.assign(S.select(dot(leaves, leaves).lessThan(0.01), S.reflect(dir, nb), leaves));
          leaves.y.assign(S.select(down, leaves.y.negate(), leaves.y));
          const beyond = normalize(F.mul(leaves.x).add(A.mul(leaves.y)).add(G.mul(leaves.z))).toVar();
          const depth = t.mul(gOwn.z).toVar();
          const farEdge = sst(cut.mul(1.7), cut.mul(0.5), b2).mul(exp(depth.mul(-0.12))).mul(float(0.045).div(cut)).toVar();
          // a third of them are clear as water, the rest wear the track's three colours
          const hue = gOwn.x;
          const tint = mix(mix(u.colAccent, u.colB, sst(0.3, 0.32, hue)), u.colA, sst(0.5, 0.52, hue)).toVar();
          const tone = mix(tint, vec3(0.62, 0.68, 0.74), sst(0.7, 0.72, hue).mul(0.8)).toVar();
          const lets = S.clamp(tone.div(max(max(tone.x, tone.y), tone.z)).mul(0.62).add(0.36), 0, 0.98).toVar();
          const pale = mix(tone, vec3(dot(tone, vec3(0.34))).add(0.22), 0.55).toVar();
          // what is in it: milk that clears from the foot up, and one sheet where it once cracked, thin as a film
          const along = p.y.div(L).toVar();
          const mid = p.add(d.mul(t.mul(0.45))).toVar();
          const cloud = kit.fbm3(vec3(mid.x.mul(1.4), mid.y.mul(0.62), mid.z.mul(1.4)).add(gOwn.w.mul(40)), 2).toVar();
          const milk = sst(0.42, 0.82, cloud.add(sst(0.6, 0.05, along).mul(0.28))).toVar();
          const film = vec3(0.43, 0.76, S.select(gOwn.w.greaterThan(0.5), float(0.49), float(-0.49))).toVar();
          const every = 4.6;
          const cell = floorAt(dot(film, p.add(d.mul(0.4))).div(every)).toVar();
          const tf = cell.add(kit.rnd(cell.add(300), 92).mul(0.6).add(0.2)).mul(every).sub(dot(film, p)).div(dot(film, d)).toVar();
          const pf = p.add(d.mul(tf)).toVar();
          const speck = kit.rel(vec2(pf.x.sub(pf.y.mul(0.4)), pf.z).mul(0.11).add(gOwn.w)).toVar();
          const veil = S.select(tf.greaterThan(0).and(tf.lessThan(t)), sst(0.42, 0.75, speck.x), float(0)).toVar();
          const bow = cos(vec3(0, 2.1, 4.2).add(speck.x.mul(17)).add(dot(d, film).mul(9))).mul(0.5).add(0.5);
          // what is heard in it
          const since = gS.x.sub(p.y.mul(gOwn.z).div(60)).toVar();
          const run = sst(0, 0.03, since).mul(exp(max(since, 0).mul(-5))).mul(gS.y).mul(3);
          const called = exp(max(play.worm.x.sub(gOwn.w.mul(0.1)), 0).mul(-4.5)).mul(play.worm.y).mul(gS.w).mul(1.4);
          const heard = kit.heard(floorAt(hue.mul(6)).add(3), dist.div(80)).toVar();
          const beat = mix(heard.mul(1.1).add(U.snare.mul(0.7)).add(0.42), heard.mul(0.8).add(0.5).mul(play.level.y.mul(1.2).add(0.05)).add(run).add(called).mul(gS.z).add(max(play.level.z.sub(0.9), 0).mul(1.9).add(called.mul(0.6)).mul(gS.w)), play.on).toVar();
          const foot = exp(p.y.mul(gOwn.z).mul(-0.1)).mul(2.2).add(0.4).toVar();
          const glow = mix(tone, pale, milk.mul(0.6)).mul(milk.mul(0.36).add(0.03)).mul(sst(0, 2.2, depth).mul(0.7).add(0.3)).mul(foot).add(mix(tone, bow, 0.45).mul(veil).mul(0.5)).mul(beat);
          const nv = max(dot(n, V.negate()), 0).toVar();
          const fres = pow(nv.oneMinus(), 5).mul(0.94).add(0.05).toVar();
          const air0 = airAt(gAt).toVar();
          const from3 = kit.toRoom(gAt).toVar();
          const through = seen(beyond, gAt, from3).mul(pow(lets, vec3(depth.mul(0.42)))).mul(fres.oneMinus()).mul(milk.mul(-0.6).add(1)).mul(1.7);
          const onIt = vec3(0).toVar();
          S.If(fres.greaterThan(0.07).or(dist.lessThan(45)), () => { onIt.assign(seen(S.reflect(V, n), gAt, from3).mul(fres).mul(2.6)); });
          const rims = mix(pale, vec3(1), 0.35).mul(edge.mul(0.5).add(farEdge.mul(0.3))).mul(sst(0.36, 0.72, kit.n3(gAt.mul(0.31).add(n1.mul(2)))).mul(0.9).add(0.1)).mul(beat.mul(0.5).add(0.35));
          const col = kit.light({ p: gAt, n, V, alb: pale.mul(milk.mul(0.22).add(0.03)), rough: float(0.13), f0: vec3(0.05), emit: glow.add(through.add(onIt).mul(air0)).add(rims.mul(air0)), gloss: float(0.4), thru: pale.mul(0.4) });
          return kit.seal(air(col, gAt), null, gAt);
        },
      }));
    }
    if (has('hall')) {
      // what grows: strands that hang in from the rim of the opening, and ferns on the island under it
      const i = float(instanceIndex);
      const each = VINES.count / 2;
      const inHall = floorAt(U.cam.z.add(HALL.long).div(HALL.step)).sub(floorAt(i.add(0.5).div(each))).toVar();
      const v = S.mod(i, each).toVar();
      const h = (k) => kit.rnd(v.add(inHall.mul(37)), k);
      const mid = vec3(hallSide(inHall).mul(HALL.aside), 0, inHall.mul(HALL.step)).toVar();
      const k = kindsAt(mid.z).toVar();
      // (the next hall's are thinner than a pixel until it is near)
      const seen = sst(...VINES.seen, abs(U.cam.z.sub(mid.z))).toVar();
      const turn = v.mul(2.39996).add(h(101)).toVar();
      const fern = S.step(VINES.hang, v).toVar();
      const g3 = positionGeometry;
      const swing = sin(U.t.mul(0.7).add(v)).mul(0.035).add(U.swing.mul(0.05)).toVar();
      // the rim: in bunches, long and short
      const ring = h(102).mul(0.32).add(0.72).mul(size.hole);
      const top = vec2(mid.x.add(cos(turn).mul(ring)), mid.z.add(sin(turn).mul(ring))).toVar();
      const roofY = float(HALL.high).add(k.w.mul(40 * size.high)).mul(0.9);
      const long = h(103).mul(h(103)).mul(24).add(7).mul(size.green).mul(seen).toVar();
      const a2 = h(104).mul(TAU).toVar();
      const sag = g3.y.mul(g3.y).mul(swing).mul(long);
      const [ox, oz] = [cos(a2).toVar(), sin(a2).toVar()];
      // (each is worked out as what it is: a strand asks nothing of the island's ground)
      const grown = S.Fn(() => {
        const at = vec3(top.x.add(g3.x.mul(ox).mul(8)).sub(g3.z.mul(oz).mul(8)).add(sag), roofY.sub(g3.y.mul(long)), top.y.add(g3.x.mul(oz).mul(8)).add(g3.z.mul(ox).mul(8)).add(sag.mul(0.6))).toVar();
        S.If(fern.greaterThan(0.5), () => {
          // a fern's frond rises and bows over
          const out = S.sqrt(h(105)).mul(12.5).add(0.5).toVar();
          const foot = vec2(mid.x.add(cos(turn).mul(out)), mid.z.add(sin(turn).mul(out).mul(1.2))).toVar();
          const fLong = h(106).mul(h(106)).mul(6.5).add(3).mul(size.green).mul(seen).toVar();
          const reach = sin(g3.y.mul(1.7).add(0.35)).mul(0.62).mul(fLong);
          const rise = sin(g3.y.mul(2.2)).mul(0.75).mul(fLong);
          at.assign(vec3(foot.x.add(ox.mul(reach)).sub(oz.mul(g3.x).mul(fLong.mul(1.6))), bank(foot.x, foot.y, k).add(rise).add(g3.z.mul(fLong)), foot.y.add(oz.mul(reach)).add(ox.mul(g3.x).mul(fLong.mul(1.6)))));
        });
        return at;
      });
      const vPlace = world(grown().toVar().sub(vec3(0, k.y.oneMinus().mul(200), 0)));
      const vN0 = S.normalGeometry;
      const vN = normalize(mix(vec3(vN0.x.mul(ox).sub(vN0.z.mul(oz)), vN0.y, vN0.x.mul(oz).add(vN0.z.mul(ox))), vec3(ox.mul(0.5), 0.8, oz.mul(0.5)).add(vN0.mul(0.5)), fern));
      const vAt = varying(vPlace, 'vineAt');
      const own = varying(vec3(h(107), fract(part.mul(0.618)), S.step(part, 0.5)), 'vineOwn');
      const vLit = varying(kit.leaf(vPlace, vN).add(dayC.mul(play.sun).mul(k.w).mul(max(vN.y, 0).mul(0.7).add(max(vN.y.negate(), 0).mul(0.9)).add(0.16))), 'vineL');
      const vGlow = varying(kit.glowAt(vPlace), 'vineG');
      only.push(kit.body('cave-green', forged.strand(9), {
        place: vPlace, count: VINES.count, order: 4,
        colour: () => {
          const a = mix(leafC, mix(leafC, u.colAccent.mul(0.4), 0.5), sst(0.72, 0.95, own.x)).mul(own.y.mul(0.7).add(0.55)).mul(own.z.mul(-0.6).add(1));
          return kit.seal(kit.thin(a.mul(vLit).mul(1.5), vAt, vGlow), null, vAt);
        },
      }));
    }

    if (has('hall')) {
      // water falls from the rim of the wide opening into the lake, a few ropes of it round the island; the bass runs down them as light
      const id = floorAt(U.cam.z.add(40).div(HALL.step)).toVar();
      const v = float(instanceIndex);
      const h = (k) => kit.rnd(v.add(id.mul(41)), k);
      const down = positionGeometry.y;
      const half = h(112).mul(h(112)).mul(FALLS.wide[1]).add(FALLS.wide[0]).toVar();
      const turn = v.add(h(111).mul(0.7)).mul(TAU / FALLS.count).toVar();
      const zAt = id.mul(HALL.step).toVar();
      const k = kindsAt(zAt).toVar();
      // (it leaves the rim toward the middle and then falls straight)
      const out = float(size.hole * 0.96).sub(S.sqrt(down).mul(2.6)).toVar();
      const foot = world(vec3(hallSide(id).mul(HALL.aside).add(cos(turn).mul(out)), mix(float(HALL.high).add(k.w.mul(40 * size.high)).mul(0.96), float(WATER - 0.3), down), zAt.add(sin(turn).mul(out)))).toVar();
      const to = foot.xz.sub(U.cam.xz).toVar();
      const across = vec2(to.y.negate(), to.x).div(max(length(to), 0.1)).toVar();
      // (none of it right before the eye, nor where there is no hall: there its rope has no width)
      const there = k.w.mul(sst(196, 150, U.cam.z.sub(zAt))).mul(sst(-40, -16, U.cam.z.sub(zAt))).mul(sst(12, 62, length(foot.sub(cameraPosition)))).toVar();
      const side = positionGeometry.x.mul(S.step(0.004, there)).mul(half).mul(down.mul(down).mul(0.5).add(pow(down, 14).mul(2.2)).add(1)).toVar();
      const fAt = varying(vec3(foot.x.add(across.x.mul(side)), foot.y.sub(k.y.oneMinus().mul(200)), foot.z.add(across.y.mul(side))), 'fallAt');
      // (it sways a little as it falls)
      const q = varying(vec4(positionGeometry.xy, v.mul(7.3), kit.n3(vec3(v.mul(7.3), S.sqrt(down).mul(5).sub(U.t.mul(1.2)), 9)).sub(0.5).mul(1.3)), 'fallQ');
      // (how wide it is, how bright the bass is at this height, how much of it there is where the hall is far or only begins)
      const own = varying(vec3(half, kit.heard(float(1), down.mul(0.55)), there), 'fallOwn');
      only.push(kit.body('cave-falls', kit.grid(kit.span(4, -1, 1), kit.span(20, 0, 1)), {
        place: fAt, additive: true, count: FALLS.count, order: 12,
        colour: () => {
          // threads of water: they stretch and run faster the further they have fallen
          const run = S.sqrt(q.y.add(0.01)).toVar();
          const x = q.x.mul(own.x).add(q.w).toVar();
          const wide = kit.n3(vec3(x.mul(1.3).add(q.z), run.mul(13).sub(U.t.mul(2.4)), q.z)).toVar();
          const fine = kit.n3(vec3(x.mul(4.7).add(q.z), run.mul(36).sub(U.t.mul(6.2)), 4)).toVar();
          const edge = sst(1, 0.5, abs(q.x).add(wide.sub(0.5).mul(0.8))).mul(sst(0, 0.03, q.y)).mul(sst(1, 0.9, q.y)).toVar();
          const water = pow(wide.mul(0.62).add(fine.mul(0.58)), 4).mul(1.6).mul(edge).toVar();
          // it breaks into mist on the lake
          const mist = exp(q.y.oneMinus().mul(-11)).mul(sst(1, 0, abs(q.x).add(wide.sub(0.5).mul(0.7)))).mul(sst(1, 0.985, q.y)).mul(fine.mul(0.5).add(0.2)).mul(0.9);
          const second = mix(u.colB, u.colAccent, sst(0.3, 0.9, q.y).mul(0.6));
          const lit = mix(dayC.mul(play.sun).mul(0.7), second.mul(1.4), sst(0.02, 0.35, q.y)).add(second.mul(own.y).mul(1.6));
          const dist = length(fAt.sub(cameraPosition)).toVar();
          return kit.seal(lit.mul(water.add(mist)).mul(own.z).mul(exp(dist.mul(U.dens).negate())));
        },
      }));
    }

    U.tilt.value.set(0.2, -0.16);
    const space = { ...ROOM };
    /** On the CPU: how much of the second form stands at `z`, and the share of the form `name`. */
    const wayJs = (z) => (both ? sst1(N.front.value + SOFT, N.front.value - SOFT, z) : 0);
    const shareJs = (name, z) => (!has(name) ? 0 : !both ? 1 : first === name ? 1 - wayJs(z) : wayJs(z));
    const domeJs = (z) => Math.max(1 - Math.min(Math.abs(z - Math.round(z / HALL.step) * HALL.step) / HALL.long, 1) ** 2.6, 1e-4) ** 0.62;
    /** The meshes of the form `name` are drawn while any of it stands in sight; their programs are built at the start all the same. */
    const inSight = (name, s) => Math.max(shareJs(name, s.z + 30), shareJs(name, s.z - 300)) > 0;
    const of = { 'kind-cave-giants': 'crystals', 'kind-cave-bosses': 'crystals', 'kind-cave-green': 'hall', 'kind-cave-falls': 'hall' };
    const list = [];
    /** The openings ahead and the one behind, of what stands at each place: `[z, x, half its width, how bright, its number, whether it is the river's and lies behind]`. */
    const openings = (s) => {
      list.length = 0;
      const from = (name, step, x, width, bright) => {
        if (!has(name)) return;
        for (let id = Math.floor(s.z / step) + 1; list.length < 9 && id * step > s.z - 330; id--) {
          const k = shareJs(name, id * step);
          if (k > 0.01) list.push([id * step, x(id), width, bright * k, id, id * step >= s.z]);
        }
      };
      from('river', HOLE.step, (id) => (kit.rndJs(id, 21) - 0.5) * 9, HOLE.width, 1);
      if (has('hall')) {
        const big = second === 'hall' ? 0.6 + 0.4 * N.big.value : 1;
        for (const [z, x, width, bright, id] of hallHoles(kit.rndJs, s.z, size.hole)) {
          const k = shareJs('hall', z) * bright;
          if (k > 0.01) list.push([z, x, width * big, k, id, false]);
        }
      }
      list.sort((a, b) => b[0] - a[0]);
      return list;
    };
    return {
      objects: [kit.dome(), walls, water, hung, stood, pillars, crystals, worms, ...only],
      cave,
      room: space,
      numbers: N,
      size,
      rest: () => { cave.reset(); hues?.rest(); N.front.value = -NOWHERE; },
      update(s) {
        const { m, song } = kit;
        hues?.step(U.t.value);
        cave.step(song);
        const { on, level, low, rock, gem, shaft } = cave;
        play.on.value = on;
        play.level.value.set(level[0], level[1], level[3], level[4]);
        play.out.value.set(cave.out, cave.edge, on * Math.max(0, 1 - level[0] * 3 * cave.lit(24)) * level[3], cave.flip);
        for (let i = 0; i < 3; i++) play.low[i].value.set(low[i * 4], low[i * 4 + 1], low[i * 4 + 2], low[i * 4 + 3]);
        for (let i = 0; i < 2; i++) play.rock[i].value.set(rock[i * 4], rock[i * 4 + 1], rock[i * 4 + 2], rock[i * 4 + 3]);
        play.gem.value.set(gem[0], gem[1], gem[2], gem[3]);
        play.worm.value.set(cave.worm[0], cave.worm[1], cave.swing[0], cave.swing[1]);
        N.front.value = !both || s.form <= 0 ? -NOWHERE : s.form >= 1 ? NOWHERE : (s.ref ?? s.z) + PAST - (COMES + PAST) * (1 - s.form);
        // (the glow in the air is thin over ice, and in a hall, where it would lie before all of it)
        N.veil.value = 1 - 0.45 * (shareJs('ice', s.z - 30) + shareJs('hall', s.z - 30));
        N.milk.value = 5.4 * shareJs('ice', s.z - 30);
        N.big.value = mix1(0.55, 1, smooth((s.far - 0.4) / 0.6));
        N.far.value.set(shareJs('ice', s.z - 130), shareJs('hall', s.z - 130), shareJs('crystals', s.z - 130));
        for (const mesh of only) mesh.geometry.setDrawRange(0, inSight(of[mesh.name], s) ? Infinity : 0);
        // (the first half of the plants stands in the hall the flight is in or comes to, the rest in the one after it)
        const green = only.find((mesh) => of[mesh.name] === 'hall');
        if (green) green.count = s.z - (Math.floor((s.z + HALL.long) / HALL.step) - 1) * HALL.step < VINES.seen[0] ? VINES.count : VINES.count / 2;
        // (what the river's form alone has is not drawn where nothing else but ice or crystals is in sight)
        const [icyAll, gemAll] = ['ice', 'crystals'].map((name) => Math.min(shareJs(name, s.z + 30), shareJs(name, s.z - 300)) >= 1);
        for (const mesh of [hung, pillars]) mesh.geometry.setDrawRange(0, gemAll ? 0 : Infinity);
        for (const mesh of [stood, crystals, worms]) mesh.geometry.setDrawRange(0, gemAll || icyAll ? 0 : Infinity);
        const here = (name) => shareJs(name, s.z - 20);
        // (where the river has run dry its water comes after the rubble that covers most of it)
        water.renderOrder = here('crystals') > 0.5 ? 4 : 2;
        U.dens.value = 0.0085 * (1 - 0.34 * here('hall')) * (1 + 0.1 * here('ice'));
        for (const key of ['a', 'b', 'below', 'holdX']) space[key] = mix1(ROOM[key], TIGHT[key], shareJs('crystals', s.z - 12));
        // the day where there is no shaft: through the ice, into a hall
        const day = (level[2] * 0.95 + 1.1 * Math.max(shaft[0], shaft[1])) * cave.lit(40);
        // (ice is bright by itself: over it the strongest day is held back, or its colours are gone)
        play.sun.value = mix1(1 + 0.25 * m.loud, mix1(day, Math.min(day, 1.1 + 0.2 * Math.max(day - 1.1, 0)), here('ice')), on);
        // the nearest crystals are the lamps; the open roofs the shafts
        const first5 = Math.floor(s.z / CRYSTAL.step) + 1;
        for (let i = 0; i < 5; i++) {
          const id = first5 - i;
          const cz = id * CRYSTAL.step;
          const side = kit.rndJs(id, 51) > 0.5 ? 1 : 0;
          const lake = shareJs('hall', cz) * domeJs(cz);
          const icy = shareJs('ice', cz);
          const mx = (Math.sin(cz * 0.043 + U.seed.value) * 2.2 + Math.sin(cz * 0.017 + U.seed.value * 2) * 1.6) * (1 - lake);
          // (in the ice the lamp stands behind the wall)
          const x = (side ? 1 : -1) * (kit.rndJs(id, 52) * 3 + 12 + lake * LAKE + icy * 2.5) + mx;
          const free = 0.55 + 0.7 * m.mid + 0.9 * m.snare;
          const flare = cave.flare(side, s.z - cz);
          const own = (level[1] * (0.5 + 0.7 * m.mid) + 2.1 * flare) * cave.lit(s.z - cz);
          // (among the giants each lamp stands in one of them)
          const grown = shareJs('crystals', cz);
          if (grown > 0.5) {
            const gid = Math.floor(s.z / GIANT.step) + 1 - i * 2;
            const g = giantOf(kit.rndJs, gid, size);
            const [gc, gs] = [Math.cos(g.a), Math.sin(g.a)];
            const gz = gid * GIANT.step - g.tz * g.flip * 13;
            kit.lamp(1 + i, -gs * g.d - gc * g.flip * 13 + s.path(gz) + s.axisX, s.axisY + gc * g.d - gs * g.flip * 13, gz, 7 + 3 * on * Math.min(1, flare), kit.tone(0.8, 0.9), mix1(free, own, on) * 2.3 * (2 * grown - 1), 1.2);
            continue;
          }
          kit.lamp(1 + i, x + s.path(cz) + s.axisX, s.axisY - 5.2 + 3 * icy, cz, 6 + 3 * lake + (4 - 1.2 * icy) * on * Math.min(1, flare), through(kit.tone(0.8, 0.9), icy), mix1(free, own, on) * (1.9 + 1.6 * icy) * (1 - 2 * grown), 0.9);
        }
        openings(s);
        // (the strokes are for those that lie ahead: one behind the flight is not seen)
        let coming = 3;
        for (let i = 0; i < 3; i++) if (list[i]?.[5]) coming--;
        for (let i = 0, j = 0; i < 3; i++) {
          const h = list[i];
          if (!h) { holes[i].set(0, -NOWHERE, 1, 0); kit.beam(i, 0, -NOWHERE, 1, 0); continue; }
          const [hz, x, width, k, , behind] = h;
          const d = s.z - hz;
          // (alone, the next one ahead takes over as the flight leaves the last)
          const alone = mix1(1, d > 0 ? smooth((150 - d) / 45) : smooth((d + 24) / 24), cave.one);
          const open = mix1(1, (level[2] * alone + 2.2 * cave.opens(behind ? -1 : j++, coming)) * cave.lit(d), on);
          holes[i].set(x, hz, width, open * k);
          const wide = width > 10;
          kit.beam(i, x + s.path(hz) + s.axisX, hz, wide ? width * 0.5 : width, (0.75 + 0.35 * m.loud) * open * k * (wide ? 1.35 : 1));
        }
      },
      solid: (x, y, z) => y < WATER + 1 || Math.abs(x) > 12.2 || (shareJs('crystals', z) > 0.02 && inGiant(kit.rndJs, size, x, y, z)),
    };
  },
};
