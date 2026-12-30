/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sea's wood of giant kelp (./kind-sea2.js): ropes in bundles from the floor to the skin, on each rope blades on their floats, golden where
// the light comes through them; at the skin they lie along it and are a roof with gaps.

import { SKIN, sq } from './sea-forms.js';
import { unitOf } from './kit.js';

const TAU = Math.PI * 2;
const WOOD = Object.freeze({ step: 5.6, stands: 44, near: 13, ropes: 3, blades: 27 });

export function woodOf(kit, sea) {
  const { S, U, u, sst } = kit;
  const {
    float, vec2, vec3, vec4, max, abs, mix, dot, length, pow, exp, sin, cos, floor, fract, cross, varying, positionGeometry, cameraPosition, instanceIndex, select,
  } = S;
  const normalize = unitOf(S);
  const { grow, has, height, meander, share, sun, world, N } = sea;
  const kick = U.play.kick;

  const stand = (i) => {
    const c = kit.cell(i, WOOD.step * N.close, 2);
    const h = (k) => kit.rnd(c.id, 120 + k);
    const side = select(S.mod(c.id, 2).lessThan(0.5), float(-1), float(1));
    const row = S.mod(floor(c.id.div(2)), 3).toVar();
    const x = side.mul(select(row.lessThan(0.5), h(1).mul(4).add(12), select(row.lessThan(1.5), h(1).mul(10).add(20), h(1).mul(22).add(36)))).add(meander(c.z).mul(0.7));
    return { id: c.id, z: c.z.add(h(2).mul(5)), x: x.toVar(), h, side, g: grow(['kelp'], h(3), c.z) };
  };
  /** The place `v` (0 the floor, 1 the end) up the rope `k` of a stand. */
  const rope = (st, k, foot, v) => {
    const a = k.mul(TAU / WOOD.ropes).add(st.h(4).mul(6));
    const reach = v.mul(st.g).toVar();
    const rise = reach.mul(float(SKIN + 5).sub(foot)).toVar();
    const top = float(SKIN - 0.7).sub(foot);
    // what is longer than the water is deep lies along the skin
    const over = max(rise.sub(top.sub(4)), 0).toVar();
    const y = rise.sub(over.mul(over).div(over.add(4.5)).mul(1)).min(top.add(sin(v.mul(60).add(k)).mul(0.15)));
    const sway = sin(U.t.mul(0.42).add(st.z.mul(0.07)).sub(v.mul(2.2))).mul(v.mul(1.9)).mul(U.swing.mul(0.5).add(0.75));
    const flow = over.mul(1.15);
    const twist = a.add(v.mul(2.4));
    const spread = v.mul(1.9).add(0.4);
    // no rope is straight: each leans its own way and bows in the current
    const bow = sin(v.mul(st.h(5).mul(2.6).add(2.2)).add(st.h(6).mul(6))).mul(v).mul(2.6);
    return vec3(st.x.add(cos(twist).mul(spread)).add(sway).add(bow.mul(st.side)).add(flow.mul(0.75)), foot.add(y), st.z.add(sin(twist).mul(spread)).add(sway.mul(0.6)).add(bow.mul(0.7)).add(flow.mul(0.6)));
  };

  // the ropes
  const g = positionGeometry;
  const ri = float(instanceIndex);
  const rs = stand(floor(ri.div(WOOD.ropes)));
  const rk = ri.sub(floor(ri.div(WOOD.ropes)).mul(WOOD.ropes));
  const rFoot = height(rs.x, rs.z).sub(0.5).toVar();
  const r0 = rope(rs, rk, rFoot, g.y).toVar();
  const round = vec3(cos(g.x), 0, sin(g.x));
  const thick = float(0.15).sub(g.y.mul(0.05)).mul(sst(0, 0.2, rs.g)).add(exp(g.y.mul(-70)).mul(0.6));
  const rP = world(r0.add(round.mul(thick)));
  const rAt = varying(rP, 'ropeAt');
  const rN = varying(round, 'ropeN');
  const rGlow = kit.glowIn(rP, 'rope');
  const ropes = kit.body('sea2-ropes', kit.grid(kit.span(5, 0, TAU), kit.span(20, 0, 1)), {
    place: rP, count: WOOD.stands * WOOD.ropes,
    colour: () => {
      const p = rAt;
      const V = normalize(p.sub(cameraPosition)).toVar();
      const n = normalize(rN).toVar();
      const grain = kit.rel(vec2(p.x.add(p.z), p.y.mul(0.25)).mul(0.4)).x;
      const alb = mix(vec3(0.42, 0.29, 0.09), u.colAccent.mul(0.45), 0.25).mul(grain.mul(0.8).add(0.5));
      const col = kit.light({ p, n, V, alb, rough: float(0.55), emit: alb.mul(sun(p, n, 0.4)), gloss: float(0.4) });
      return kit.seal(kit.thin(col, p, rGlow), null, p);
    },
  });

  // the blades: long straps with ruffled edges on a float each, that bend with the swell along their whole length. Those of the near stands have fine
  // edges, the far ones few corners
  const each = WOOD.ropes * WOOD.blades;
  const bladesOf = (tag, from, stands, us, vs) => {
    const bi = float(instanceIndex);
    const bStand = floor(bi.div(each));
    const st = stand(bStand.add(from));
    const rest = bi.sub(bStand.mul(each)).toVar();
    const bk = floor(rest.div(WOOD.blades));
    const bj = rest.sub(bk.mul(WOOD.blades));
    const own = fract(sin(st.id.mul(12.99).add(rest.mul(78.23))).mul(4375.5)).toVar();
    const own2 = fract(own.mul(57.31)).toVar();
    const bFoot = height(st.x, st.z).sub(0.5).toVar();
    // closer together toward the light
    const bv = pow(bj.add(own.mul(0.7)).add(1.2).div(WOOD.blades + 1.6), 0.72).toVar();
    const root = rope(st, bk, bFoot, bv).toVar();
    const ang = bj.mul(Math.PI).add(bk.mul(1.7)).add(own.mul(1.9)).toVar();
    const flat = sst(SKIN - 5, SKIN - 1.5, root.y).toVar();
    const long = own2.mul(5.5).add(6.5).mul(st.g.min(1)).mul(flat.mul(0.2).add(1)).mul(sst(0, 0.18, bv).mul(0.45).add(0.55)).toVar();
    const out = normalize(vec3(cos(ang).add(0.6), 0, sin(ang).add(0.5))).toVar();
    const over = normalize(cross(out, vec3(0, 1, 0))).toVar();
    const s = g.x;
    const t = g.y;
    const swell = U.t.mul(0.85).add(st.z.mul(0.11)).add(root.y.mul(0.09));
    // it leaves the rope upward, falls over in an arc, and a wave of the swell runs out along it
    const lift = mix(own.mul(0.8).add(0.35), float(0.12), flat).toVar();
    const fall = mix(own2.mul(0.7).add(0.95), float(0.12), flat).toVar();
    const kicked = kick.y.mul(exp(kick.x.mul(-3)));
    const spineAt = (b) => {
      const wave = sin(swell.sub(b.mul(4.6)).add(own.mul(2))).mul(b).mul(0.1).add(kicked.mul(sin(kick.x.mul(9).sub(b.mul(5)))).mul(b).mul(0.05)).toVar();
      const side = sin(swell.mul(0.8).sub(b.mul(3.4)).add(own.mul(9))).mul(b).mul(0.12);
      return root.add(out.mul(b.mul(long).mul(float(1).sub(b.mul(b).mul(fall).mul(0.3))))).add(over.mul(side.mul(long))).add(vec3(0, b.mul(lift).sub(b.mul(b).mul(fall)).add(wave).mul(long), 0));
    };
    const c0 = spineAt(t).toVar();
    const along = normalize(spineAt(t.add(0.04)).sub(spineAt(t.sub(0.04)))).toVar();
    const up = normalize(cross(over, along)).toVar();
    // a thin stem, the float, the strap: soon broad, narrow only at its very end
    const wide = exp(sq(t.sub(0.075).mul(34)).negate()).mul(0.2).add(sst(0.1, 0.27, t).mul(pow(max(float(1).sub(pow(t, 3)), 0), 0.6)).mul(own2.mul(0.25).add(0.72))).add(0.025).mul(long.mul(0.05).add(0.45)).toVar();
    // its edges are longer than its middle: they stand in ruffles, up on one side where they hang on the other
    const ruffle = (a, b) => sin(b.mul(27).add(own.mul(20)).add(a.mul(0.9)).sub(U.t.mul(0.7))).add(sin(b.mul(43).add(own.mul(33)).sub(a.mul(1.3))).mul(0.5)).mul(a.mul(abs(a))).mul(sst(0.12, 0.3, b)).mul(0.36);
    const h0 = ruffle(s, t).toVar();
    const turnA = t.mul(own.sub(0.5)).mul(2.6).toVar();
    const flatway = over.mul(cos(turnA)).add(up.mul(sin(turnA))).toVar();
    const stand1 = up.mul(cos(turnA)).sub(over.mul(sin(turnA))).toVar();
    const b0 = c0.add(flatway.mul(s.mul(wide).mul(float(1).sub(abs(h0).mul(0.35))))).add(stand1.mul(h0.mul(wide))).toVar();
    const bP = world(b0);
    const bAt = varying(bP, `${tag}At`);
    const e = 0.03;
    const slopeS = ruffle(s.add(e), t).sub(ruffle(s.sub(e), t)).div(2 * e);
    const slopeT = ruffle(s, t.add(e * 0.5)).sub(ruffle(s, t.sub(e * 0.5))).div(e).mul(wide).div(max(long, 0.1));
    const bN = varying(normalize(stand1.sub(flatway.mul(slopeS)).sub(along.mul(slopeT))), `${tag}N`);
    const bV = varying(vec4(s, t, own, root.y), `${tag}V`);
    const bGlow = kit.glowIn(bP, tag);
    return kit.body(`sea2-${tag}`, kit.grid(us, vs), {
      place: bP, count: stands * each,
      colour: () => {
        const p = bAt;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const dist = length(p.sub(cameraPosition)).toVar();
        const near = sst(46, 10, dist).toVar();
        const n1 = normalize(bN).toVar();
        const n = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const bulb = exp(sq(bV.y.sub(0.075).mul(30)).negate()).toVar();
        const crease = kit.rel(vec2(bV.x.mul(0.07), bV.y.mul(0.42)).add(bV.z)).toVar();
        // rucks that run out from the middle, and a paler rib down it
        const ruck = sin(bV.y.mul(86).sub(abs(bV.x).mul(9)).add(crease.x.mul(11))).mul(0.5).add(0.5).mul(near).mul(sst(0.08, 0.3, abs(bV.x))).toVar();
        const rib = sst(0.13, 0.03, abs(bV.x)).toVar();
        const gold = mix(vec3(0.5, 0.36, 0.07), vec3(0.28, 0.34, 0.08), sst(0.35, 0.65, bV.z));
        const rust = mix(u.colAccent.mul(0.5).add(vec3(0.08, 0.03, 0)), u.colB.mul(0.45), sst(0.6, 0.9, bV.z));
        const alb = mix(gold, rust, sst(0.25, 0.9, crease.x.add(bV.y.mul(0.45)).add(float(N.warm).mul(0.5)).sub(0.35))).mul(crease.x.mul(0.7).add(0.56)).mul(ruck.mul(-0.3).add(1.05)).toVar();
        // thin toward its edges: the light comes through there, less through the rib and the rucks
        const thin = sst(0.1, 1, abs(bV.x)).mul(0.7).add(0.55).mul(rib.mul(-0.45).add(1)).toVar();
        const seen = max(sun(p, n.negate(), 0.7), sun(p, n, 0.4)).toVar();
        const thru = alb.mul(alb.mul(1.3).add(0.55)).mul(vec3(2.5, 2.2, 1.15)).mul(thin).mul(bulb.mul(0.8).add(1)).toVar();
        const toward = pow(max(dot(V, sea.toSun), 0), 2.5).mul(2.8).add(1.15);
        // (what is left of the wood in the deep is its own lamp: the floats, and a thread along both edges with the kick running down it)
        const lamp = has('deep') ? mix(u.colAccent, u.colA, sst(0.35, 0.65, bV.z)).mul(bulb.mul(0.9).add(sst(0.84, 0.97, abs(bV.x)).mul(kit.front(p.z, 62, 11, 1.1).mul(0.8).add(0.3)))).add(alb.mul(N.gleam(n)).mul(0.8)).mul(share('deep')).mul(N.lamps) : vec3(0);
        const col = kit.light({ p, n: normalize(n.add(vec3(crease.y.mul(0.2), bulb.mul(bV.x), crease.z.mul(0.2)))), V, alb, rough: float(0.34), f0: vec3(0.04), thru, emit: thru.mul(seen).mul(toward).add(lamp), gloss: float(0.6), ao: float(0.9) });
        return kit.seal(kit.thin(col, p, bGlow), null, p);
      },
    });
  };
  const blades = [
    bladesOf('blade', 0, WOOD.near, [-1, -0.72, -0.35, 0, 0.35, 0.72, 1], [0, 0.04, 0.075, 0.11, 0.16, ...kit.span(17, 0.21, 0.94), 0.98, 1]),
    bladesOf('frond', WOOD.near, WOOD.stands - WOOD.near, [-1, 0, 1], [0, 0.075, 0.16, 0.28, 0.42, 0.56, 0.7, 0.85, 1]),
  ];
  return { objects: [ropes, ...blades] };
}
