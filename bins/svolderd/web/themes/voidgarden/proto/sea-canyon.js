/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sea's canyon (./kind-sea2.js): two walls of reef with ledges and overhangs that close toward the light, and what grows on them: plates like
// tables, fans cut like lace, tufts of tentacles, groups of tubes, domes with a maze on them; every kind in colours of its own.

import { FLOOR, sq } from './sea-forms.js';
import { unitOf } from './kit.js';

const TAU = Math.PI * 2;
const TOP = 27;

/** A sea fan's net, and nothing drawn beside it: `q` across the fan, out from its foot, its own number and its size. Branches fork outward, three times (`arms`:
 * how many of them, how wide; `soft` their edge), with a finer net between them (`net`: its edge, its scale, how much of it), which far off (`far[0]` units) is
 * even. */
export function fanOf(kit, q, dist, { arms, soft, net: [edge, scale, much], far: [far, even] }) {
  const { S, sst } = kit;
  const { float, vec2, abs, fract, max } = S;
  const wob = kit.rel(vec2(q.x.mul(0.3), q.y.mul(0.35)).add(q.z)).toVar();
  const twig = ([k, w]) => { const f = abs(fract(q.x.mul(k).add(wob.x.mul(1.7))).sub(0.5)).mul(2); return sst(float(w), float(w).mul(soft), f.mul(q.y.mul(q.w)).div(k)); };
  const branch = max(twig(arms[0]), max(twig(arms[1]).mul(sst(0.25, 0.3, q.y)), twig(arms[2]).mul(sst(0.5, 0.56, q.y)))).toVar();
  const net = sst(0.42, edge, kit.rel(vec2(q.x.mul(q.y).mul(0.5), q.y.mul(0.5)).mul(q.w.mul(scale)).add(q.z)).w).mul(much);
  const rim = sst(1, 0.9, q.y.add(wob.x.mul(0.2)).sub(0.05));
  S.Discard(max(branch, net.mul(sst(far, 20, dist)).add(sst(20, far, dist).mul(even))).mul(rim).lessThan(0.45));
  return { branch, wob };
}

export function canyonOf(kit, sea) {
  const { S, U, u, sst } = kit;
  const {
    float, vec2, vec3, vec4, max, min, mix, dot, length, pow, exp, sin, cos, sqrt, floor, fract, cross, varying, positionGeometry, cameraPosition, instanceIndex, select,
  } = S;
  const normalize = unitOf(S);
  const { sun, world, share, N, grow, reefLook, shaftsAt, through } = sea;
  const off = U.seed;
  const here = share('canyon');

  /** The wall on the side `s` at `z` along and `v` up it (0 its foot, 1 on its top), in the room. */
  const wall = S.Fn(([s, v, z]) => {
    const up = min(v.div(0.8), 1).toVar();
    const back = max(v.sub(0.8), 0).div(0.2).toVar();
    const y0 = mix(float(FLOOR - 3), float(TOP), up).add(kit.n3(vec3(z.mul(0.028), s.mul(5), off)).sub(0.4).mul(11).mul(up)).toVar();
    const big = kit.n3(vec3(z.mul(0.035), s.mul(3), off.add(1)));
    const ledge = kit.n3(vec3(z.mul(0.07), y0.mul(0.14).add(s.mul(9)), off)).toVar();
    const knob = kit.n3(vec3(z.mul(0.24), y0.mul(0.3), s.mul(4).add(off))).toVar();
    // it leans in as it rises, its ledges stand out
    const inward = up.mul(up).mul(4.4).mul(big);
    const x = float(N.wide).add(big.mul(8)).sub(inward).sub(sst(0.45, 0.75, ledge).mul(4.4)).sub(knob.mul(1.7)).add(sst(0.16, 0, up).mul(-3.5)).toVar();
    // no part of it comes nearer than this, whatever the noise adds up to
    x.assign(max(x, 11.6).add(back.mul(back).mul(70)));
    const gone = float(1).sub(here);
    return vec3(s.mul(x.add(gone.mul(30))), mix(float(FLOOR - 6), y0.add(back.mul(3)).add(sst(0, 0.4, back).mul(knob).mul(3)), sst(0, 1, here)), z);
  });
  const g = positionGeometry;
  const sides = float(instanceIndex).mul(2).sub(1);
  const wz = kit.rowZ(g.y, 4);
  const w0 = wall(sides, g.x, wz).toVar();
  const wP = world(w0);
  const wAt = varying(wP, 'wallAt');
  const wN = varying(kit.bend(normalize(cross(wall(sides, g.x.add(0.012), wz).sub(w0), wall(sides, g.x, wz.add(0.7)).sub(w0)).mul(sides.negate())), wz), 'wallN');
  const wV = varying(vec2(g.x, w0.y), 'wallV');
  const wShaft = shaftsAt(wP, 'wall');
  const walls = kit.body('sea2-walls', kit.grid(kit.span(40, 0, 1), kit.rows([[-16, 60, 1], [60, 124, 2], [124, 252, 4]])), {
    place: wP, count: 2, order: 2,
    colour: () => {
      const p = wAt;
      const n0 = normalize(wN).toVar();
      const col = reefLook(p, n0, float(1), wV.y);
      return kit.seal(through(col, p, wShaft), null, p);
    },
  });

  /** The colours of the reef: five main ones, from the set and what stands across from it. */
  const cross1 = u.colA.zxy;
  const hue = (h) => select(h.lessThan(0.24), u.colAccent, select(h.lessThan(0.45), mix(u.colB, vec3(0.5, 0.2, 0.7), 0.25), select(h.lessThan(0.64), cross1, select(h.lessThan(0.82), mix(u.colAccent, vec3(1, 0.72, 0.2), 0.55), u.colA))));
  /** The place of growth `i` of a kind of which `count` stand in `span` units: on a wall, or at its foot. */
  const grown = (count, step, tag, vs) => {
    const i = float(instanceIndex);
    const c = kit.cell(i, step, 2);
    const h = (k) => kit.rnd(c.id, tag + k);
    const s = select(h(0).lessThan(0.5), float(-1), float(1));
    const v = mix(float(vs[0]), float(vs[1]), h(1)).toVar();
    const z = c.z.add(h(2).mul(step)).toVar();
    const at = wall(s, v, z).toVar();
    const n = normalize(cross(wall(s, v.add(0.03), z).sub(at), wall(s, v, z.add(1.4)).sub(at)).mul(s.negate())).toVar();
    const size = grow(['canyon'], h(3), c.z).mul(select(h(4).lessThan(N.many), 1, 0)).toVar();
    return { id: c.id, h, s, v, z, at, n, size };
  };
  const finish = (p, glow, col) => kit.seal(kit.thin(col, p, glow), null, p);

  // plates like tables, one over the other
  const plate = (() => {
    const o = grown(76, 3.3, 140, [0.12, 0.76]);
    const R = o.h(5).mul(2.9).add(1.9).mul(o.size);
    const a = g.x;
    const r = min(g.y, 1);
    const under = sst(1, 1.05, g.y);
    const back2 = max(g.y.sub(1.05), 0).div(0.95).toVar();
    const rho = select(g.y.greaterThan(1.05), float(1).sub(back2), r).toVar();
    const lobes = sin(a.mul(3).add(o.h(6).mul(9))).mul(0.12).add(sin(a.mul(7).add(o.h(7).mul(9))).mul(0.06)).add(1);
    // a bracket: a thick plate that rises outward, more or less, and underneath runs together into a foot in the wall
    const out = normalize(vec3(o.n.x, 0, o.n.z)).toVar();
    const flatAt = out.mul(R.mul(0.7)).add(vec3(cos(a), 0, sin(a)).mul(rho.mul(R).mul(lobes))).toVar();
    const far = dot(flatAt, out).toVar();
    const tilt = o.h(9).mul(0.5).add(0.14);
    const dish = rho.mul(rho).mul(R).mul(0.12).add(sin(a.mul(5).add(o.h(6).mul(20))).mul(rho.mul(rho)).mul(R).mul(0.05));
    const slab = flatAt.add(vec3(0, dish.add(far.mul(tilt)).sub(under.mul(R.mul(0.09).add(0.12))), 0)).toVar();
    const foot = out.mul(-0.9).add(vec3(cos(a).mul(R).mul(0.16), R.mul(-0.62).add(sin(a).mul(R).mul(0.1)), sin(a).mul(R).mul(0.16))).toVar();
    const local = mix(slab, foot, back2.mul(back2).mul(0.55).add(back2.mul(0.45)));
    const p0 = world(o.at.add(local)).toVar();
    const at = varying(p0, 'plateAt');
    const q = varying(vec4(a, rho, under, o.h(8)), 'plateV');
    const slant = varying(out.mul(tilt.negate()), 'plateS');
    const glow = kit.glowIn(p0, 'plate');
    return kit.body('sea2-plates', kit.grid(kit.span(38, 0, TAU), [0, 0.3, 0.6, 0.85, 0.96, 1, 1.05, 1.15, 1.35, 1.6, 1.8, 2]), {
      place: p0, count: 76,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const rays = kit.rel(vec2(q.x.mul(0.35), q.y.mul(0.12)).add(q.w)).toVar();
        const grain = kit.rel(p.xz.mul(0.35)).toVar();
        const n = normalize(vec3(rays.y.mul(0.5).add(grain.y.mul(0.35)), select(q.z.greaterThan(0.5), float(-1), float(1)), rays.z.mul(0.5).add(grain.z.mul(0.35))).add(slant.mul(select(q.z.greaterThan(0.5), float(-1), float(1))))).toVar();
        const rim = sst(0.82, 1, q.y).toVar();
        const c = hue(floor(q.w.mul(64).add(0.5)).div(64)).toVar();
        const alb = mix(c.mul(0.5), c.mul(0.6).add(0.36), rim).mul(grain.w.mul(0.55).add(0.55)).mul(select(q.z.greaterThan(0.5), float(0.75), float(1))).toVar();
        return finish(p, glow, kit.light({ p, n, V, alb, rough: float(0.8), thru: alb.mul(0.4), emit: alb.mul(sun(p, n, 0.25)).mul(1.5).add(alb.mul(N.fill)).add(c.mul(rim).mul(kit.heard(float(5), q.w).mul(0.6).add(0.12))), gloss: float(0.2) }));
      },
    });
  })();

  // fans that stand across the current, cut like lace
  const fan = (() => {
    const o = grown(70, 3.5, 150, [0.06, 0.78]);
    const R = o.h(5).mul(3.4).add(3).mul(o.size);
    const a = g.x;
    const r = g.y;
    const side = normalize(cross(o.n, vec3(0, 1, 0)).add(vec3(0, 0, 0.001)));
    const face = normalize(o.n.add(vec3(0, 0.7, 0)));
    const wide = cos(a.mul(3).add(o.h(6).mul(9))).mul(0.12).add(1);
    const bend = sin(U.t.mul(0.7).add(o.z.mul(0.2)).add(r)).mul(r.mul(r)).mul(0.16).mul(R).mul(U.swing.add(0.7));
    const p0 = world(o.at.sub(o.n.mul(0.4)).add(face.mul(cos(a).mul(r).mul(R).mul(wide))).add(side.mul(sin(a).mul(r).mul(R).mul(wide))).add(cross(side, face).mul(bend.add(sin(a.mul(2)).mul(r).mul(R).mul(0.1))))).toVar();
    const at = varying(p0, 'fanAt');
    const q = varying(vec4(a, r, o.h(8), R), 'fanV');
    const fn = varying(normalize(cross(side, face)), 'fanN');
    const glow = kit.glowIn(p0, 'fan');
    return kit.body('sea2-fans', kit.grid(kit.span(18, -1.25, 1.25), kit.span(8, 0.02, 1)), {
      place: p0, count: 70,
      colour: () => {
        const p = at;
        const dist = length(p.sub(cameraPosition)).toVar();
        const V = normalize(p.sub(cameraPosition)).toVar();
        const { branch } = fanOf(kit, q, dist, { arms: [[2.4, 0.16], [4.8, 0.085], [9.6, 0.05]], soft: 0.4, net: [0.3, 0.34, 0.9], far: [70, 0.6] });
        const n1 = normalize(fn).toVar();
        const n = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const c = hue(floor(q.z.mul(64).add(0.5)).div(64)).toVar();
        const alb = c.mul(branch.mul(0.25).add(0.45)).add(sst(0.8, 1, q.y).mul(0.12)).toVar();
        return finish(p, glow, kit.light({ p, n, V, alb, rough: float(0.8), thru: alb.mul(0.8), emit: alb.mul(max(sun(p, n, 0.5), sun(p, n.negate(), 0.5))).mul(1.9).add(alb.mul(N.fill)), gloss: float(0.1) }));
      },
    });
  })();

  // tubes in groups, each with a dark mouth
  const tube = (() => {
    const EACH = 6;
    const GROUPS = 24;
    const i = float(instanceIndex);
    const grp = floor(i.div(EACH));
    const c = kit.cell(grp, 10, 2);
    const h = (k) => kit.rnd(c.id, 160 + k);
    const j = i.sub(grp.mul(EACH));
    const own = kit.rnd(i, 170);
    const s = select(h(0).lessThan(0.5), float(-1), float(1));
    const v = h(1).mul(0.5).add(0.06);
    const z = c.z.add(h(2).mul(10));
    const at0 = wall(s, v, z).toVar();
    const a = j.mul(2.4).add(h(3).mul(6));
    const size = grow(['canyon'], h(4), c.z).toVar();
    const dir = normalize(vec3(s.mul(-0.55).add(cos(a).mul(0.35)), 1, sin(a).mul(0.45))).toVar();
    const e1 = normalize(cross(dir, vec3(0, 0, 1)));
    const e2 = cross(dir, e1);
    const H = own.mul(3).add(2.2).mul(size);
    const R = own.mul(0.2).add(0.42).mul(size);
    const t = min(g.y, 1);
    const inside = max(g.y.sub(1), 0);
    const r = R.mul(t.mul(0.35).add(0.75)).mul(sin(t.mul(17).add(own.mul(9))).mul(0.05).add(1)).mul(float(1).sub(inside.mul(0.45)));
    const p0 = world(at0.add(vec3(s.negate().mul(0.4), 0, 0)).add(e1.mul(cos(a).mul(0.75))).add(e2.mul(sin(a).mul(0.75))).add(dir.mul(H.mul(t.sub(inside.mul(0.5))))).add(e1.mul(cos(g.x).mul(r))).add(e2.mul(sin(g.x).mul(r)))).toVar();
    const at = varying(p0, 'tubeAt');
    const n0 = varying(e1.mul(cos(g.x)).add(e2.mul(sin(g.x))), 'tubeN');
    const q = varying(vec3(g.y, h(5), g.x), 'tubeV');
    const glow = kit.glowIn(p0, 'tube');
    return kit.body('sea2-tubes', kit.grid(kit.span(12, 0, TAU), [0, 0.2, 0.4, 0.6, 0.8, 0.94, 1, 1.08, 1.5]), {
      place: p0, count: GROUPS * EACH,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const within = sst(1.02, 1.3, q.x).toVar();
        const rough = kit.rel(vec2(q.z.mul(0.16), q.x.mul(0.5)).add(q.y)).toVar();
        const n = normalize(normalize(n0).add(vec3(rough.y, rough.z, rough.y).mul(0.4))).toVar();
        const c = hue(floor(fract(q.y.mul(3.7)).mul(64).add(0.5)).div(64)).toVar();
        const alb = c.mul(0.6).add(sst(0.85, 1, q.x).mul(0.2)).mul(rough.w.mul(0.7).add(0.5)).mul(within.oneMinus()).mul(sst(0, 0.5, q.x).mul(0.6).add(0.4)).toVar();
        return finish(p, glow, kit.light({ p, n, V, alb, rough: float(0.7), emit: alb.mul(sun(p, n, 0.35)).mul(1.5).add(alb.mul(N.fill)).add(c.mul(within).mul(kit.heard(float(2), q.y).mul(0.8).add(0.08))), gloss: float(0.25) }));
      },
    });
  })();

  // tufts of tentacles with light at their tips
  const tuft = (() => {
    const EACH = 26;
    const GROUPS = 46;
    const i = float(instanceIndex);
    const grp = floor(i.div(EACH));
    const c = kit.cell(grp, 5.2, 2);
    const h = (k) => kit.rnd(c.id, 180 + k);
    const j = i.sub(grp.mul(EACH));
    const s = select(h(0).lessThan(0.5), float(-1), float(1));
    const v = h(1).mul(0.66).add(0.06);
    const z = c.z.add(h(2).mul(8));
    const at0 = wall(s, v, z).toVar();
    const size = grow(['canyon'], h(3), c.z).mul(h(4).mul(0.9).add(0.8)).toVar();
    const a = j.mul(2.39996).toVar();
    const rr = sqrt(j.add(0.5).div(EACH)).toVar();
    const n = normalize(vec3(s.negate(), 0.75, h(5).sub(0.5)));
    const e1 = normalize(cross(n, vec3(0, 0, 1)));
    const e2 = cross(n, e1);
    const off1 = e1.mul(cos(a).mul(rr)).add(e2.mul(sin(a).mul(rr))).toVar();
    const t = g.y;
    const sway = vec3(sin(U.t.mul(1.1).add(a).add(t.mul(2))), 0, cos(U.t.mul(0.9).add(a.mul(2)).add(t.mul(2)))).mul(t.mul(t)).mul(0.35);
    const open = sst(0, 1, t).mul(float(1).sub(U.play.snare.y.mul(exp(U.play.snare.x.mul(-4))).mul(0.5)));
    const p1 = at0.add(off1.mul(size.mul(0.9))).add(n.mul(t.mul(size).mul(2.3).mul(float(1.25).sub(rr.mul(0.5))))).add(off1.mul(open.mul(size).mul(1.1))).add(sway.mul(size)).toVar();
    const w = mix(float(0.15), float(0.075), t).add(exp(sq(t.sub(0.95).mul(14)).negate()).mul(0.09)).mul(size);
    const p0 = world(p1).add(U.camR.mul(g.x).mul(w)).toVar();
    const at = varying(p0, 'tuftAt');
    const q = varying(vec3(g.x, t, h(6)), 'tuftV');
    const glow = kit.glowIn(p0, 'tuft');
    return kit.body('sea2-tufts', kit.grid([-1, 0, 1], [0, 0.2, 0.4, 0.6, 0.78, 0.88, 0.95, 1]), {
      place: p0, count: GROUPS * EACH,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const n2 = normalize(U.camR.mul(q.x).sub(V).add(vec3(0, 0.3, 0))).toVar();
        const o = floor(q.z.mul(64).add(0.5)).div(64).toVar();
        const c = hue(o).toVar();
        const tip = sst(0.8, 0.93, q.y).toVar();
        const alb = mix(c.mul(0.35), c.mul(0.55).add(0.25), q.y).toVar();
        return finish(p, glow, kit.light({ p, n: n2, V, alb, rough: float(0.5), thru: alb.mul(0.7), emit: alb.mul(sun(p, n2, 0.6)).mul(1.4).add(alb.mul(N.fill)).add(hue(fract(o.add(0.41))).mul(tip).mul(kit.heard(floor(o.mul(8)).add(4), float(0)).mul(1.3).add(0.3))), gloss: float(0.4) }));
      },
    });
  })();

  // domes with a maze on them
  const dome = (() => {
    const o = grown(56, 4.4, 190, [0.03, 0.55]);
    const R = o.h(5).mul(1.9).add(1.1).mul(o.size);
    const e1 = normalize(cross(o.n, vec3(0, 0.1, 1)));
    const e2 = cross(o.n, e1);
    const ball = vec3(cos(g.x).mul(sin(g.y)), cos(g.y), sin(g.x).mul(sin(g.y)));
    const n1 = e1.mul(ball.x).add(o.n.mul(ball.y)).add(e2.mul(ball.z)).toVar();
    const p0 = world(o.at.sub(o.n.mul(R.mul(0.62))).add(n1.mul(R))).toVar();
    const at = varying(p0, 'domeAt');
    const nn = varying(n1, 'domeN');
    const q = varying(vec4(ball, o.h(8)), 'domeV');
    const glow = kit.glowIn(p0, 'dome');
    return kit.body('sea2-domes', kit.grid(kit.span(22, 0, TAU), kit.span(9, 0, 1.9)), {
      place: p0, count: 56,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const uv = q.xz.mul(0.55).add(q.w).toVar();
        const f = kit.rel(uv.mul(0.6)).toVar();
        const maze = sin(f.x.mul(90)).mul(0.5).add(0.5).toVar();
        const n = normalize(normalize(nn).add(vec3(f.y, 0, f.z).mul(cos(f.x.mul(90))).mul(1.2))).toVar();
        const o1 = floor(q.w.mul(64).add(0.5)).div(64).toVar();
        const alb = mix(hue(o1).mul(0.22), hue(fract(o1.add(0.27))).mul(0.6).add(0.1), sst(0.25, 0.75, maze)).toVar();
        return finish(p, glow, kit.light({ p, n, V, alb, rough: float(0.75), ao: maze.mul(0.6).add(0.4), emit: alb.mul(sun(p, n, 0.2)).mul(1.5).add(alb.mul(N.fill)), gloss: float(0.25) }));
      },
    });
  })();

  return { objects: [walls, plate, fan, tube, tuft, dome] };
}
