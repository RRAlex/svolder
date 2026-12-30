/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The bells (a form of the clock tower, ./tower-forms.js): the open chamber at its top. Old stone with flaking limewash and tall pointed openings on both sides, slats across
// them, and the morning behind: it falls through the ones on the left in stripes, through the air and over the oak boards. Bells hang in frames of
// timber along both walls, each with its great wheel and a rope that runs down through the floor, its grip of wool.
//
// The bells ring on the beat, one after the other down the chamber; `stair` swings them right round, up over their own heads.

import { byMusic, createRoles } from './roles.js';
import {
  TAU, WALL, FLOOR,
} from './tower-forms.js';

const PIER = 24;
/** An opening: half as wide as it is, where its sides stop and its point begins, how low it goes; how far apart its slats are. */
const OPEN = Object.freeze({ x: 7, spring: 4, sill: -6.4, slat: 2.1 });
const ROOF = 21;
const BELL = Object.freeze({ x: 14.2, y: 3.6, size: 0.62 });
const ROW = 14;

export default {
  dens: 0.0052,
  build({ kit, side: stand, tools, size, seed, mood }) {
    const { T, S, U, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, exp, sin, cos, floor, fract, mod, varying, positionGeometry, normalGeometry, instanceIndex, select, clamp, step, atan,
    } = S;
    const {
      W0, W1, heart, sun, hall, ahead, view, metal, sign0, actAmb, actEnv,
    } = tools;
    const world = (p) => kit.toWorld(p);
    const g = positionGeometry; const gn = normalGeometry;
    const [across, along] = [U.tilt.x, U.tilt.y];
    const sunward = normalize(vec3(across.negate(), 1, along.negate()));
    const own1 = Math.floor(Math.abs(seed)) + 5;
    const roles = createRoles(kit, { ...byMusic(mood, kit.rndJs(own1, 203), kit.rndJs(own1, 204)), ways: ['evening', 'morning', 'morning'], wood: 65 });
    const dawn = mix(roles.light, vec3(1, 0.86, 0.66).mul(0.85), 0.3);
    const sky0 = roles.high;
    const shine = sun.mul(0.6).add(0.4).min(1.6);

    // ---- the light ----
    /** The morning outside, in the direction `rd`: the left warm, the right cool, cloud in it. */
    const outside = (rd) => {
      const warm = sst(0.75, -0.75, rd.x).toVar();
      const low = exp(max(rd.y, 0).mul(-2.6)).toVar();
      const base = roles.ramp(low.mul(warm.mul(0.45).add(0.6)).min(1)).mul(0.74).add(dawn.mul(warm.mul(low)).mul(0.16));
      const uv = vec2(atan(rd.x, rd.z).mul(0.55), rd.y.mul(1.4)).add(vec2(U.t.mul(0.0012), 0)).toVar();
      const c = kit.rel(uv).x.mul(0.65).add(kit.rel(uv.mul(2.9)).x.mul(0.35)).toVar();
      // (clouds, lit from below on the morning's side)
      const cloud = mix(mix(roles.high, roles.low, 0.3).mul(0.42), mix(roles.small, dawn, 0.62).mul(0.82), sst(0.5, 0.74, c).mul(warm.mul(0.5).add(0.4)));
      return mix(base, cloud, sst(0.45, 0.66, c).mul(0.72)).mul(shine);
    };
    kit.sky = (rd) => mix(sky0, dawn, sst(0.7, -0.7, rd.x)).mul(0.22).mul(hall.mul(0.6).add(0.4));
    /** How far `(z from the middle, y)` is inside the pointed arch, in units. */
    const arch = (q, wide = OPEN.x) => {
      const x = abs(q.x).toVar();
      // (two arcs, each about the other side's foot)
      const point = float(2 * wide).sub(length(vec2(x.add(wide), max(q.y.sub(OPEN.spring), 0))));
      return min(select(q.y.greaterThan(OPEN.spring), point, float(wide).sub(x)), q.y.sub(OPEN.sill));
    };
    const pierOf = (z) => mod(z, PIER).sub(PIER / 2);
    /** What comes through an opening at `q`: the slats leave stripes, the stone post in its middle stands dark. */
    const through = (q, soft) => {
      const d = arch(q).toVar();
      const slat = abs(fract(q.y.div(OPEN.slat)).sub(0.5)).mul(OPEN.slat);
      return sst(soft.negate(), soft, d).mul(sst(float(0.36).sub(soft), float(0.36).add(soft), slat)).mul(sst(float(0.3).sub(soft), float(0.3).add(soft), abs(q.x)));
    };
    const sunAt = (p, n) => {
      const r = kit.toRoom(p).toVar();
      const down = r.x.add(WALL).div(across).toVar();
      const q = vec2(pierOf(r.z.add(down.mul(along))), r.y.add(down)).toVar();
      const lit = through(q, down.mul(0.009).add(0.05));
      return dawn.mul(lit).mul(max(dot(n, sunward), 0)).mul(U.loud.mul(1.2).add(2.7)).mul(sun.min(sun.mul(0.45).add(0.55)));
    };
    kit.amb = (n, p) => {
      const r = kit.toRoom(p).toVar();
      const sides = mix(sky0.mul(0.4), dawn.mul(0.55), sst(0.8, -0.8, n.x)).mul(sst(ROOF + 4, 2, r.y).mul(0.65).add(0.35));
      const up = dawn.mul(max(n.y.negate(), 0)).mul(exp(r.y.sub(FLOOR).mul(-0.05))).mul(0.3);
      return sides.add(up).mul(0.78).mul(hall).mul(sun.mul(0.4).add(0.6).min(1.3)).add(actAmb(n, p));
    };
    kit.env = (r, p, rough) => {
      const soft = rough.mul(0.5).add(0.07).toVar();
      const at = kit.toRoom(p).toVar();
      const far = float(WALL).sub(at.x.mul(r.x.sign())).div(max(abs(r.x), 0.05)).toVar();
      const q = vec2(pierOf(at.z.add(r.z.mul(far))), at.y.add(r.y.mul(far))).toVar();
      const open = sst(soft.mul(-5), soft.mul(5), arch(q)).mul(sst(0.05, 0.3, abs(r.x)));
      return outside(r).mul(open).mul(1.25).add(mix(sky0, dawn, 0.5).mul(0.1).mul(hall)).add(actEnv(r, p));
    };

    // ---- the chamber: floor of boards, piers of pale stone, the openings, the rafters' dusk ----
    const shellAt = (v, z) => {
      const x = select(v.lessThan(1), mix(float(-WALL), float(WALL), clamp(v, 0, 1)), select(v.lessThan(2), float(WALL), select(v.lessThan(3), mix(float(WALL), float(-WALL), v.sub(2)), float(-WALL))));
      const y = select(v.lessThan(1), float(FLOOR), select(v.lessThan(2), mix(float(FLOOR), float(ROOF), v.sub(1)), select(v.lessThan(3), float(ROOF).add(abs(v.sub(2.5)).mul(-2).add(1).mul(9)), mix(float(ROOF), float(FLOOR), v.sub(3)))));
      return vec3(x, y, z);
    };
    const shz = stand.within(kit.rowZ(g.y, 4));
    const shP = shellAt(g.x, shz);
    const shAt = varying(world(shP), 'chamberAt');
    const shQ = varying(vec4(shP, g.x), 'chamberQ');
    const shell = kit.body('machine-chamber', kit.grid(Float32Array.of(0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.25, 2.5, 2.75, 3, 3.5, 4), kit.rows([[-32, 72, 2], [72, 300, 6]])), {
      place: world(shP), order: 3,
      colour: () => {
        const p = shAt;
        const { V, near, dist } = view(p);
        const q = shQ;
        const s = select(q.x.greaterThan(0), float(1), float(-1)).toVar();
        const isFloor = step(q.w, 1).toVar();
        const isRoof = step(2, q.w).mul(step(q.w, 3)).toVar();
        const wall = isFloor.oneMinus().mul(isRoof.oneMinus()).toVar();
        const wq = vec2(pierOf(q.z), q.y).toVar();
        const col = vec3(0).toVar();
        const face = select(isRoof.greaterThan(0.5), normalize(vec3(s.negate().mul(0.45), -0.9, 0)), select(isFloor.greaterThan(0.5), vec3(0, 1, 0), vec3(s.negate(), 0, 0)));
        const n0 = normalize(kit.bend(face, q.z)).toVar();
        const d = arch(wq).toVar();
        const soft = dist.mul(0.0011).add(0.02).toVar();
        const open = sst(soft.negate(), soft, d).mul(wall).toVar();
        // ---- solid parts
        const alb = vec3(0).toVar();
        const n = n0.toVar();
        const rough = float(0.8).toVar();
        const ao = float(1).toVar();
        S.If(isFloor.greaterThan(0.5), () => {
          // oak boards, worn pale down the middle
          const board = q.x.div(1.7).add(20).toVar();
          const id = floor(board).toVar();
          const e = abs(fract(board).sub(0.5)).toVar();
          const cross = fract(q.z.div(13).add(kit.rnd(id, 121))).toVar();
          const line = kit.rel(vec2(q.x.mul(0.31).add(id.mul(0.37)), q.z.mul(0.012))).toVar();
          const fine = kit.rel(vec2(q.x.mul(1.3), q.z.mul(0.05).add(id.mul(0.21)))).toVar();
          const tone = line.x.mul(0.6).add(fine.x.mul(0.35)).add(kit.rnd(id.add(floor(q.z.div(13).add(kit.rnd(id, 121))).mul(7)), 122).mul(0.3)).toVar();
          const gap = sst(0.47, 0.49, e).max(sst(0.006, 0.003, min(cross, cross.oneMinus()))).mul(sst(150, 60, dist)).toVar();
          alb.assign(mix(vec3(0.19, 0.095, 0.045), vec3(0.72, 0.48, 0.28), tone).mul(gap.mul(-0.85).add(1)).mul(sst(16, 4, abs(q.x)).mul(0.35).add(0.75)));
          n.assign(normalize(n0.add(vec3(line.y.mul(0.1), 0, 0).mul(near))));
          rough.assign(tone.mul(0.25).add(0.3));
          ao.assign(sst(0, 5, float(WALL).sub(abs(q.x))).mul(0.55).add(0.45));
        }).ElseIf(isRoof.greaterThan(0.5), () => {
          // the boards of the roof, high up, between its rafters
          const rows = abs(fract(q.y.div(1.1)).sub(0.5)).toVar();
          const line = kit.rel(vec2(q.y.mul(0.4), q.z.mul(0.02)));
          alb.assign(mix(vec3(0.1, 0.055, 0.035), vec3(0.36, 0.22, 0.13), line.x).mul(sst(0.49, 0.44, rows).mul(0.7).add(0.3)));
          ao.assign(0.55);
        }).Else(() => {
          // old stone: no two courses are as high, no two stones as long; limewash in one of the scene's colours clings to it in flakes
          const yy = q.y.sub(FLOOR).add(sin(q.y.mul(1.37)).mul(0.36)).add(sin(q.y.mul(0.61).add(1)).mul(0.5)).toVar();
          const course = floor(yy.div(2.15)).toVar();
          const longS = kit.rnd(course.add(40), 126).mul(2.9).add(2.5).toVar();
          const wob = kit.rel(vec2(q.z.mul(0.06), q.y.mul(0.06))).toVar();
          const c = vec2(yy.div(2.15).add(wob.y.mul(0.05)), q.z.div(longS).add(kit.rnd(course.add(40), 127).mul(7)).add(wob.z.mul(0.04))).toVar();
          const e = float(0.5).sub(abs(fract(c).sub(0.5))).mul(vec2(2.15, longS)).toVar();
          const id = floor(c.x).mul(13).add(floor(c.y).mul(5)).toVar();
          const own = kit.rnd(id, 123).toVar();
          const grit = kit.rel(vec2(q.z, q.y).mul(0.13)).toVar();
          const big = kit.rel(vec2(q.z.mul(0.021).add(s.mul(0.31)), q.y.mul(0.03))).toVar();
          const seam = sst(float(0.22).add(grit.x.mul(0.16)), 0.05, min(e.x, e.y)).mul(sst(130, 50, dist)).toVar();
          const roll = d.negate().toVar();
          const rock = mix(mix(vec3(0.3, 0.27, 0.25), vec3(0.62, 0.55, 0.47), own.mul(0.6).add(grit.x.mul(0.5))), vec3(0.5, 0.3, 0.2), sst(0.8, 0.95, own).mul(0.5));
          // where the wash still holds: high up and beside the mouldings; near the floor and under the sills the damp has had it
          const hold = big.x.mul(1.1).add(grit.x.mul(0.36)).add(sst(FLOOR, FLOOR + 13, q.y).mul(0.3)).sub(0.2).toVar();
          const wash = sst(0.66, 0.7, hold).toVar();
          const lip = sst(0.62, 0.665, hold).mul(wash.oneMinus()).toVar(); // (the flakes' shadow)
          const lime = mix(vec3(0.72, 0.68, 0.6), mix(roles.other, roles.low, 0.2).mul(1.05), 0.6).mul(big.y.mul(0.5).add(0.86)).mul(grit.x.mul(0.3).add(0.8));
          alb.assign(mix(rock.mul(seam.mul(-0.7).add(1)), lime, wash).mul(lip.mul(-0.5).add(1)));
          // from the sills run salt and dark water; moss sits in the seams low down
          const runs = sst(0.52, 0.7, kit.rel(vec2(wq.x.mul(0.19).add(floor(q.z.div(PIER)).mul(0.17)), q.y.mul(0.012))).x).mul(sst(OPEN.x + 1.6, OPEN.x - 0.5, abs(wq.x))).mul(sst(OPEN.sill - 0.2, OPEN.sill - 1.4, q.y)).toVar();
          alb.assign(mix(alb, select(grit.y.greaterThan(0), vec3(0.82, 0.8, 0.74), vec3(0.07, 0.06, 0.055)), runs.mul(0.55)));
          const moss = sst(0.42, 0.72, grit.x.mul(0.45).add(seam.mul(0.26)).add(sst(FLOOR + 6.5, FLOOR, q.y).mul(0.5)).add(big.z.mul(0.22))).mul(sst(FLOOR + 9, FLOOR + 2, q.y)).toVar();
          alb.assign(mix(alb, mix(vec3(0.05, 0.085, 0.025), vec3(0.2, 0.27, 0.07), grit.x).mul(mix(vec3(1), roles.other.mul(1.7), 0.25)), moss.mul(0.9)));
          const mould = sst(1.7, 1.62, roll).toVar();
          const slope = sin(clamp(roll.div(1.65), 0, 1).mul(TAU * 1.5)).mul(mould).toVar();
          const away = normalize(vec3(0, max(q.y.sub(OPEN.spring), 0).mul(1.2), wq.x)).toVar();
          n.assign(normalize(n0.add(away.mul(slope).mul(0.75)).sub(vec3(0, grit.y, grit.z).mul(0.2).mul(near)).add(vec3(0, sign0(fract(c.x).sub(0.5)), sign0(fract(c.y).sub(0.5)).mul(step(e.y, e.x))).mul(seam).mul(wash.oneMinus()).mul(0.45)).add(vec3(0, big.y, big.z).mul(lip).mul(0.6)).add(vec3(0, wob.y, wob.z).mul(0.12))));
          rough.assign(mix(float(0.86), float(0.7), wash));
          ao.assign(sst(FLOOR - 1, FLOOR + 6, q.y).mul(0.45).add(0.55).mul(mix(float(1), sst(-0.05, 0.4, roll).mul(0.4).add(0.6), mould)));
        });
        S.If(open.lessThan(1), () => { col.assign(kit.light({ p, n, V, alb, rough, f0: vec3(0.04), ao, gloss: isFloor.mul(1).add(0.35), emit: sunAt(p, n).mul(alb) })); });
        // ---- the opening: its deep reveal, the slats, the morning
        S.If(open.greaterThan(0), () => {
          const slant = V.zy.div(max(abs(V.x), 0.06)).toVar();
          const deep = wq.add(slant.mul(2.2)).toVar(); // (the outer edge of the wall)
          const out = arch(deep).toVar();
          const mid = wq.add(slant.mul(1.1)).toVar();
          const post = sst(0.34, 0.3, abs(mid.x)).toVar();
          // the slats lean outward: seen from below one sees their undersides
          const lift = mid.y.div(OPEN.slat).toVar();
          const bar = abs(fract(lift).sub(0.5)).mul(OPEN.slat).toVar();
          const thick = float(0.34).add(abs(slant.y).mul(0.2).min(0.5));
          const w = dist.mul(0.0012).add(0.02);
          const slat = sst(thick.add(w), thick.sub(w), bar).mul(sst(150, 80, dist).mul(0.5).add(0.5)).toVar();
          const view0 = outside(V).toVar();
          const stone = mix(vec3(0.5, 0.45, 0.39), vec3(0.74, 0.68, 0.6), kit.rel(vec2(q.z.add(q.x), q.y).mul(0.09)).x).mul(mix(sky0.mul(0.55), dawn.mul(1.05), step(0, q.x).mul(0.5).add(0.25))).mul(shine);
          const oak = vec3(0.3, 0.2, 0.135).mul(kit.rel(vec2(q.z.mul(0.03), lift.floor().mul(0.31).add(q.y.mul(0.12)))).x.mul(0.7).add(0.5)).mul(mix(sky0, dawn, 0.6)).mul(shine).mul(0.8);
          const c0 = mix(view0, oak, slat).toVar();
          c0.assign(mix(c0, stone.mul(0.8), post));
          c0.assign(mix(stone, c0, sst(-0.04, 0.04, out)));
          const rim = sst(0.5, 0, d).mul(0.25);
          col.assign(mix(col, c0.add(dawn.mul(rim).mul(shine)), open));
        });
        return kit.seal(kit.air(col, p), null, p);
      },
    });

    // ---- the timber: posts and braces before the piers, tie beams, rafters; the frames the bells hang in ----
    const timber = [];
    const put = (geometry, x, y, z, tag = 0) => timber.push([geometry.translate(x, y, z), tag]);
    for (const s of [-1, 1]) {
      put(kit.block(1.3, ROOF - FLOOR, 1.5, 0.12), s * (WALL - 0.9), (ROOF + FLOOR) / 2, 0);
      // a curved brace from the post to the beam
      const brace = new T.TorusGeometry(8.2, 0.55, 4, 14, Math.PI / 2).rotateZ(s > 0 ? 0 : Math.PI / 2);
      put(brace, s * (WALL - 9.9), 7.7, 0);
      put(kit.block(23, 1.2, 1.2, 0.12).rotateZ(-s * 0.46), s * 9.9, 26.4, 0);
      // the long beams the bells' axles lie on
      put(kit.block(1.1, 1.3, PIER, 0.1), s * (BELL.x - 3.4), 14.2, -PIER / 2);
      put(kit.block(1.1, 1.3, PIER, 0.1), s * (WALL - 0.7), 14.2, -PIER / 2);
    }
    put(kit.block(2 * WALL, 1.6, 1.4, 0.14), 0, 16.7, 0);
    put(kit.block(1.1, 9, 1.1, 0.12), 0, 21.5, 0);
    for (const x of [-13, -6, 6, 13]) for (const z of [-0.78, 0.78]) put(new T.SphereGeometry(0.2, 10, 6), x, 16.7, z, 1);
    const tc = kit.cell(float(instanceIndex), PIER, 1);
    const tP = stand.put(vec3(g.x, g.y, tc.z.add(g.z)), tc.z);
    const tAt = varying(world(tP), 'timberAt');
    const tN = varying(kit.bend(gn, tP.z), 'timberN');
    const tQ = varying(vec4(g, S.attribute('part', 'float')), 'timberQ');
    const beams = kit.body('machine-timber', kit.merge(timber), {
      place: world(tP), count: 13, order: 1,
      colour: () => {
        const p = tAt;
        const { V, near } = view(p);
        const n1 = normalize(tN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const q = tQ;
        const iron = step(0.5, q.w).toVar();
        const lengthy = select(abs(q.x).greaterThan(WALL - 2.2), q.y, select(q.y.lessThan(15).and(q.y.greaterThan(13.4)), q.z, q.x));
        const side = select(abs(q.x).greaterThan(WALL - 2.2), q.x.add(q.z), q.y.add(q.z.mul(0.7)));
        const line = kit.rel(vec2(side.mul(0.33), lengthy.mul(0.016))).toVar();
        const crack = sst(0.68, 0.76, kit.rel(vec2(side.mul(0.6), lengthy.mul(0.02).add(0.4))).x).mul(near);
        const alb = mix(mix(vec3(0.15, 0.075, 0.04), vec3(0.58, 0.36, 0.2), line.x).mul(crack.mul(-0.7).add(1)), vec3(0.03), iron).toVar();
        const n = normalize(n0.add(vec3(0, line.y, line.z).mul(0.16).mul(near)));
        return kit.seal(kit.air(kit.light({ p, n, V, alb, rough: mix(float(0.62), float(0.35), iron), f0: mix(vec3(0.04), vec3(0.4), iron), ao: sst(ROOF + 8, 13, q.y).mul(0.4).add(0.6), emit: sunAt(p, n).mul(alb.add(iron.mul(0.1))) }), p), null, p);
      },
    });

    // ---- the bells in their frames, their wheels and ropes ----
    const profile = [
      [0.01, 1.2], [0.7, 1.18], [1.5, 0.9], [1.9, 0.42], [2.05, 0.1], [2.1, -0.25], [2.16, -0.3], [2.16, -0.42], [2.1, -0.48], [2.2, -1.5], [2.38, -2.7], [2.7, -3.8], [2.8, -3.9], [2.8, -4.02], [3.1, -4.6], [3.62, -5.2], [4.05, -5.6], [4.1, -5.78], [3.95, -5.88],
      [3.7, -5.8], [3.2, -5.2], [2.6, -4.2], [2.2, -2.8], [1.95, -1.2], [1.8, 0], [1.2, 0.7], [0.01, 0.8],
    ].reverse();
    const bell = [[kit.turned(profile, 52), 0]];
    bell.push([kit.turned([[0.01, 0.6], [0.14, 0.6], [0.16, -3.8], [0.4, -4.3], [0.66, -4.9], [0.6, -5.5], [0.3, -5.9], [0.12, -6.7], [0.01, -6.8]].reverse(), 18), 1]);
    // the headstock, straps, the axle
    bell.push([kit.block(5.2, 1.5, 1.9, 0.2).translate(0, 2.2, 0), 2]);
    for (const x of [-1.1, 1.1]) bell.push([kit.block(0.32, 2.4, 2.1, 0.06).translate(x, 2, 0), 3]);
    bell.push([new T.CylinderGeometry(0.3, 0.3, 8.6, 14).rotateZ(Math.PI / 2).translate(0, 2.3, 0), 3]);
    // the wheel the rope runs over: a felloe with a groove, spokes
    const wheelX = -3.5;
    bell.push([kit.turned([[5.1, -0.32], [5.5, -0.36], [5.52, -0.2], [5.34, 0], [5.52, 0.2], [5.5, 0.36], [5.1, 0.32]], 64).rotateZ(Math.PI / 2).translate(wheelX, 2.3, 0), 4]);
    for (let k = 0; k < 4; k++) bell.push([kit.block(0.26, 10.4, 0.5, 0.06).rotateX((k / 4) * Math.PI).translate(wheelX, 2.3, 0), 4]);
    const bellG = kit.merge(bell);
    const belOf = (i) => { const c = kit.cell(floor(i.div(2)), ROW, 1); const s = mod(i, 2).mul(2).sub(1); return { s, id: c.id, z: c.z.add(s.mul(ROW / 4)) }; };
    /** How far a bell has swung: each a little after the one before it, over to one side ON the beat; in `stair` right round. */
    const beat = heart.w;
    const swingOf = (b) => {
      const by = b.id.mul(0.25).add(b.s.mul(0.25)).toVar();
      const t = beat.add(by).toVar();
      const own = kit.heard(mod(b.id.mul(3).add(b.s).add(30), 12).add(1), ahead(b.z)).max(0);
      const free = cos(U.t.mul(1.7).add(by.mul(9))).mul(own.mul(0.35).add(0.06));
      const much = W1.x.max(0).toVar();
      const rung = cos(t.mul(Math.PI)).mul(size.swing).mul(ringing);
      const round = W1.z.mul(TAU / 4).mul(W1.w).add(by.mul(2));
      return mix(free.mul(ringing.oneMinus()).add(rung), round, sst(0.05, 0.95, much));
    };
    const ringing = S.uniform(0);
    const bi = belOf(float(instanceIndex));
    const big = float(BELL.size * size.bells).mul(kit.rnd(bi.id.mul(2).add(bi.s), 124).mul(0.24).add(0.88));
    const bA = swingOf(bi).toVar();
    const tag = S.attribute('part', 'float');
    const isTongue = step(abs(tag.sub(1)), 0.25);
    // (the clapper lies over further; all turn about the axle)
    const lean = bA.mul(isTongue.mul(0.3).add(1));
    const AXLE = 2.3;
    const swing = (v) => vec3(v.x, v.y.mul(cos(lean)).sub(v.z.mul(sin(lean))), v.y.mul(sin(lean)).add(v.z.mul(cos(lean))));
    const bL = swing(g.sub(vec3(0, AXLE, 0))).mul(big);
    // (the wheel is on the side of the wall)
    const bP0 = vec3(bi.s.mul(float(BELL.x).sub(bL.x)), bL.y.add(14.2 - 0.9), bi.z.add(bL.z));
    const bP = stand.put(bP0.sub(vec3(0, float(10.4).sub(big.mul(4)), 0)), bi.z);
    const bAt = varying(world(bP), 'chimeAt');
    const bN = varying(kit.bend(swing(gn).mul(vec3(bi.s.negate(), 1, 1)), bi.z), 'chimeN');
    const bQ = varying(vec4(g, tag), 'chimeQ');
    const bK = varying(vec2(kit.heard(mod(bi.id.mul(3).add(bi.s).add(30), 12).add(1), ahead(bi.z)).max(0), bi.id.mul(2).add(bi.s)), 'chimeK');
    const bells = kit.body('machine-chimes', bellG, {
      place: world(bP), count: 26, order: 0,
      colour: () => {
        const p = bAt;
        const { V, near, dist } = view(p);
        const n1 = normalize(bN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const q = bQ;
        const isBell = step(q.w, 1.5).toVar();
        const wood = step(abs(q.w.sub(2)), 0.3).add(step(3.5, q.w)).toVar();
        const a = atan(q.z, q.x).toVar();
        const y = q.y.negate().toVar();
        const r = length(q.xz).toVar();
        // rings of leaves and letters stand out of the bronze
        const leaf = vec2(fract(a.mul(16 / TAU)).sub(0.5).mul(2), y.sub(0.95).div(0.36)).toVar();
        const cut = sst(0.12, -0.04, abs(leaf.x).add(abs(leaf.y).mul(0.8)).sub(0.74)).mul(sst(1.1, 0.9, abs(leaf.y)));
        const line = sst(0.09, 0.04, abs(abs(y.sub(0.95)).sub(0.5))).max(sst(0.09, 0.04, abs(y.sub(3.2)))).max(sst(0.09, 0.04, abs(y.sub(2.9))));
        const raised = max(cut, line).mul(step(q.w, 0.5)).mul(sst(90, 30, dist)).toVar();
        const m0 = metal(p, q.xyz.mul(0.9), n0, V, float(0.85), sst(3.5, 3.95, r).max(raised), near);
        const patina = sst(0.42, 0.66, kit.rel(vec2(a.mul(0.32), y.mul(0.08).add(bK.y.mul(0.13)))).x).mul(raised.oneMinus()).mul(step(q.w, 0.5)).mul(0.7).toVar();
        const grain = kit.rel(vec2(q.x.add(q.z).mul(0.06), q.y.mul(0.5).add(q.z.mul(0.3)))).x;
        const paint = mix(select(mod(bK.y, 3).lessThan(1), roles.small, roles.high), vec3(0.35, 0.12, 0.06), 0.35).mul(0.5);
        const oak = mix(vec3(0.2, 0.1, 0.05), vec3(0.62, 0.38, 0.2), grain);
        const alb = mix(mix(m0.alb, mix(vec3(0.1, 0.34, 0.29), roles.high.mul(0.4), 0.25), patina), mix(oak, paint, step(3.5, q.w).mul(sst(0.3, 0.55, grain)).mul(0.75)), wood).toVar();
        const f0 = mix(m0.f0.mul(raised.mul(0.5).add(1)), vec3(0.04), max(wood, patina.mul(0.85)));
        // struck, its mouth and the clapper keep the light for a moment
        const mouth = sst(1.6, 5.6, y).mul(isBell).mul(bK.x).mul(0.8);
        return kit.seal(kit.air(kit.light({ p, n: m0.n, V, alb, rough: mix(m0.rough.sub(0.08), float(0.6), max(wood, patina)), f0, emit: sunAt(p, n0).mul(alb.add(f0.mul(0.4))).add(mix(roles.small, dawn, 0.4).mul(mouth).mul(f0.add(0.1))) }), p), null, p);
      },
    });

    // ---- the ropes: down from each wheel through the floor, with a grip of undyed wool ----
    const rope = kit.merge([
      [new T.CylinderGeometry(0.11, 0.11, 24, 8, 1, true), 0],
      [kit.turned([[0.11, -2.4], [0.3, -2.1], [0.36, -1.4], [0.36, 1.4], [0.3, 2.1], [0.11, 2.4]], 16), 1],
    ]);
    const oi = belOf(float(instanceIndex));
    const oBig = float(BELL.size * size.bells).mul(kit.rnd(oi.id.mul(2).add(oi.s), 124).mul(0.24).add(0.88));
    const oA = swingOf(oi).toVar();
    const pull = sin(oA).mul(oBig).mul(4.2);
    const oTag = S.attribute('part', 'float');
    const oX = float(BELL.x).add(oBig.mul(3.5));
    const oP = stand.put(vec3(oi.s.mul(oX.add(g.x)), g.y.add(mix(float(-0.6), pull.add(-4.6), oTag)), oi.z.add(oBig.mul(5.4)).add(g.z)), oi.z);
    const oAt = varying(world(oP), 'ropeAt');
    const oN = varying(kit.bend(gn, oi.z), 'ropeN');
    const oQ = varying(vec4(g, oTag), 'ropeQ');
    const oK = varying(oi.id.mul(2).add(oi.s).add(200), 'ropeK');
    const ropes = kit.body('machine-ropes', rope, {
      place: world(oP), count: 26, order: 0,
      colour: () => {
        const p = oAt;
        const { V, near } = view(p);
        const n1 = normalize(oN).toVar();
        const a = atan(oQ.z, oQ.x);
        const lay = fract(oQ.y.mul(1.1).add(a.div(TAU))).toVar();
        // undyed wool with one dyed band, worn grey where the hands go
        const band = sst(0.8, 0.86, abs(oQ.y.sub(1.1))).oneMinus().mul(step(0.5, oQ.w));
        const dyed = mix(select(mod(oK, 2).lessThan(1), roles.other, roles.small), vec3(0.4, 0.34, 0.28), 0.35).mul(0.62);
        const fuzz = kit.rel(vec2(a.mul(0.5), oQ.y.mul(0.35))).x;
        const wool = mix(vec3(0.66, 0.58, 0.47).mul(sst(0.2, -1.4, oQ.y).mul(-0.3).add(1)), dyed, band).mul(fuzz.mul(0.7).add(0.62));
        const alb = mix(vec3(0.62, 0.48, 0.32), wool, step(0.5, oQ.w)).mul(abs(lay.sub(0.5)).mul(near).mul(0.9).add(0.6));
        return kit.seal(kit.air(kit.light({ p, n: n1, V, alb, rough: float(0.9), f0: vec3(0.03), gloss: float(0.2), emit: sunAt(p, n1).mul(alb).add(alb.mul(dawn).mul(0.1).mul(shine)) }), p), null, p);
      },
    });

    const wrap = (v, c, w) => mod(v.sub(c), w).sub(w / 2).add(c);
    const motes = kit.cards('machine-chaff', 240, (i) => vec3(
      wrap(kit.rnd(i, 251).mul(30).add(sin(U.t.mul(0.3).add(i))), U.cam.x, 30), wrap(kit.rnd(i, 252).mul(22).add(U.t.mul(0.3)), U.cam.y, 22), wrap(kit.rnd(i, 253).mul(54), U.cam.z.sub(25), 54),
    ), (i) => kit.rnd(i, 254).mul(0.018).add(0.011), (i, q, dist, p) => {
      const r = kit.toRoom(p).toVar();
      const down = r.x.add(WALL).div(across);
      const lit = sst(-0.6, 0.8, arch(vec2(pierOf(r.z.add(down.mul(along))), r.y.add(down))));
      return dawn.mul(kit.disc(q)).mul(sst(1, 4, dist)).mul(sst(50, 24, dist)).mul(lit.mul(1.6).add(0.14)).mul(shine).mul(stand.stands(p.z));
    });

    return {
      objects: [shell, beams, bells, ropes, motes],
      sunAt,
      ring: 0,
      mask: (q) => through(vec2(q.y.add(q.x.mul(along.div(across))), q.x.div(across).negate()), float(0.12)).mul(1.7),
      roles,
      rest: () => roles.rest(),
      update(s, { song }) { roles.step(s.dt); ringing.value = song.beat * song.level * (1 - song.breath); },
      beam: () => roles.light.value,
      beams(s) {
        const { m } = kit;
        const { x: to, y: on } = U.tilt.value;
        const bay = Math.floor(s.z / PIER + 0.2);
        // (a chamber as pale as this one is full of light already: the drop's own adds less)
        const { x: sun1 } = W0.value;
        const day = Math.min(sun1, 0.65 + sun1 * 0.35);
        return [0, 1, 2].map((k) => {
          const z = (bay - k + 0.5) * PIER;
          const fade = Math.min(1, Math.max(0, (s.z + 0.7 * PIER - z) / 10)) * Math.min(1, Math.max(0, (z - s.z + 3.1 * PIER) / 24));
          return [-WALL + to * 2.6, z + on * 2.6, 7, 0.86 * fade * (0.8 + 0.3 * m.loud) * day, z];
        });
      },
      lamps(s) {
        // the light that comes up from the lit boards
        const { m } = kit;
        const { x: to, y: on } = U.tilt.value;
        const bay = Math.floor(s.z / PIER + 0.4);
        return [0, 1, 2, 3, 4, 5].map((k) => {
          const z = (bay - k + 0.5) * PIER;
          const down = 2.6 - FLOOR;
          const near = Math.min(1, Math.max(0, (s.z - z + 24) / 14)) * Math.min(1, Math.max(0, (z - s.z + 5 * PIER) / 34));
          const c = roles.tone(0, 0.2).clone();
          c.r = c.r * 0.4 + 0.6; c.g = c.g * 0.4 + 0.46; c.b = c.b * 0.4 + 0.3;
          return [Math.min(15, Math.max(-15, -WALL + to * down)), FLOOR + 2.2, z + on * down, 10, c, (0.5 + 0.35 * m.loud) * near * Math.min(W0.value.x, 0.5 + W0.value.x * 0.5), 3];
        });
      },
      // the chamber's end: a gable of cut stones
      mouth: {
        loop: [[-WALL, FLOOR], [WALL, FLOOR], [WALL, ROOF], [0, ROOF + 9], [-WALL, ROOF]],
        face: ({ p, n, V, dist, q }) => {
          const e = fract(q.x.div(3.4)).toVar();
          const own = kit.rnd(floor(q.x.div(3.4)).add(60), 123).toVar();
          const grit = kit.rel(vec2(q.x.mul(0.11), q.y.add(q.z).mul(0.11))).toVar();
          const seam = sst(0.03, 0.012, min(e, e.oneMinus())).mul(sst(120, 40, dist)).toVar();
          const alb = mix(vec3(0.34, 0.31, 0.28), vec3(0.72, 0.66, 0.57), own.mul(0.45).add(grit.x.mul(0.6))).mul(seam.mul(-0.6).add(1));
          return { p, n: normalize(n.add(vec3(grit.y, grit.z, 0).mul(0.14))), V, alb, rough: float(0.8), f0: vec3(0.03), ao: seam.mul(-0.4).add(1) };
        },
      },
      solid: (x, y) => y < FLOOR + 1 || y > 8.8 || Math.abs(x) > 10,
    };
  },
};
