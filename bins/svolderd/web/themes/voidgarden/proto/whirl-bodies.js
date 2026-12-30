/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What stands in the whirlpool's water (./whirl.js) in two of its builds (./whirl-forms.js): the waterspout with the cloud it hangs from, and the rings of
// rocks and arches. Each is one mesh whose corners are worked out on the card.
//
//   spoutOf(kit, P, at)   the column, the cloud over it and two more columns far off
//   rocksOf(kit, P, at)   the rocks: one ring inside the other, each growing as the way comes nearer
//   wallOf(kit, P, at)    where two whirls meet: the water that stands up over the ridge between them, its spray and the drops that fly from it
// `at` is what the water knows: `{ mid, from, size, share, pose, glow, level, ringN }`: the middle (x, z, the water's turn, the bearing of the way from it), how far
// the rings have come, how big a body is for the change of the music, how much of it there is, the pose's two rows, the light of the middle, the
// water's level at a logarithm, and the noise that closes round a turn.

import { hazeOf, otherOf } from './finish.js';
import { BEAR, RC, ROCKS, SPOUT, TWIN } from './whirl-forms.js';

const TAU = Math.PI * 2;

/** A grid whose triangles come row after row of the first number. */
const rowsFirst = (kit, us, vs) => {
  const g = kit.grid(vs, us);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setXY(i, p.getY(i), p.getX(i));
  return g;
};

/** The colour of the set that is least like its accent and the sky's, as bright as that: the light of a pair's second whirl. */
export function unlike(kit, name) {
  const { S } = kit;
  const { dot, max, min, mix, normalize, select, smoothstep, vec3, vec4 } = S;
  return S.varying(S.Fn(() => {
    const first = normalize(kit.u.colAccent.add(0.001)).toVar();
    const sky = normalize(kit.sh.env.horC.add(0.001)).toVar();
    const best = vec4(0, 0, 0, 9).toVar();
    for (const c of [kit.u.colA, kit.u.colB, kit.sh.env.zenC]) {
      const like = max(dot(normalize(c.add(0.001)), first), dot(normalize(c.add(0.001)), sky)).toVar();
      best.assign(select(like.lessThan(best.w), vec4(c.div(dot(c, vec3(0.34)).add(0.03)).mul(0.62), like), best));
    }
    // (in a set of one colour none is unlike: then it is what that colour lacks)
    const c = first.div(max(first.x, max(first.y, first.z))).toVar();
    const lacks = vec3(max(c.x, max(c.y, c.z)).add(min(c.x, min(c.y, c.z)))).sub(c).mul(0.8).add(0.06).toVar();
    return mix(best.xyz, lacks.div(dot(lacks, vec3(0.34)).add(0.03)).mul(0.5), smoothstep(0.78, 0.92, best.w));
  })(), `${name}Unlike`);
}

export function spoutOf(kit, P, { mid, share, size, pose, glow, ringN, moved }) {
  const { S, U, sh, sst } = kit;
  const {
    Fn, If, float, vec2, vec3, positionGeometry, varying, varyingProperty, instanceIndex, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, abs, fract, cross, clamp, select, cameraPosition,
  } = S;
  const { thin, cloud, wide, others } = SPOUT;
  const [A0, A1, A2] = pose;
  const JOIN = 0.56; // (the share of the rows the column has)
  const TOP = 86;
  const FLARE = 34;
  const R = thin * P.thick;
  const COUNT = 2 + others.length;
  const nth = float(instanceIndex);
  // how far down the column has come, the cloud first
  const come = sst(0.3, 1, share);
  const hung = sst(0, 0.5, share);
  const spin = moved.mul(3.2).add(U.t.mul(0.5));
  /** `t` along the skin from the foot up the column and out under the cloud, `a` round it, `far` 1 a sheath, which has no cloud, `wider` how much, `to` how
   * far out the cloud goes. */
  const skin = Fn(([t, a, far, wider, to]) => {
    const up = clamp(t.div(JOIN), 0, 1).toVar();
    const out = clamp(t.sub(JOIN).div(1 - JOIN), 0, 1).mul(float(1).sub(far)).toVar();
    const most = mix(float(TOP), float(cloud + 14), far).toVar();
    const y = pow(up, 1.3).mul(most).toVar();
    const tip = float(1).sub(come).mul(cloud).toVar();
    // the water it is wound of: ropes that climb, thick ones and thin
    const wound = a.sub(y.mul(0.042)).add(spin).toVar();
    const w = wound.div(TAU).toVar();
    const rope = pow(sin(wound.mul(3).add(sin(y.mul(0.06)).mul(1.2))).mul(0.5).add(0.5), 1.6).toVar();
    const small = ringN(vec2(w.mul(9), y.mul(0.055).add(U.t.mul(-0.5))), float(9)).x.toVar();
    const flare = pow(up, 7).mul(FLARE).toVar();
    const skirt = exp(y.div(-7)).mul(2.3).add(1).toVar();
    const r0 = float(R).mul(size).mul(wider).mul(rope.mul(0.42).add(small.mul(0.5)).add(0.58)).mul(skirt).mul(U.swing.mul(0.16).add(1)).toVar();
    r0.mulAssign(sst(tip.sub(1), tip.add(26), max(y, tip)).mul(select(come.lessThan(0.999), float(1), float(0))).add(select(come.lessThan(0.999), float(0), float(1))));
    const r = r0.add(flare).toVar();
    // under the cloud: it goes out by the same share each row, in bands that wind in
    const rim = max(r, 0.01).toVar();
    r.assign(rim.mul(pow(to.div(rim), out)));
    const lie = sst(FLARE + 6, 130, r).mul(sst(0, 0.12, out)).toVar();
    const wind = a.sub(U.t.mul(0.035)).add(moved.mul(0.5)).toVar();
    const lg = max(r, 1).log().toVar();
    const band = sin(wind.mul(3).add(lg.mul(8.5))).mul(0.5).add(0.5).toVar();
    const heap = ringN(vec2(wind.div(TAU).mul(13).add(lg.mul(1.6)), lg.mul(3.4)), float(13)).x.toVar();
    const roof = float(cloud - TOP).mul(float(1).sub(exp(r.sub(FLARE + R).max(0).div(-40)))).add(sst(140, 520, r).mul(16)).toVar();
    const h = max(y, tip).add(roof).sub(lie.mul(band.mul(band).mul(11).add(heap.sub(0.5).mul(15)))).add(float(1).sub(hung).mul(150)).toVar();
    // the column leans and swings, its foot stands
    const go = clamp(h.div(cloud), 0, 1.2).toVar();
    const free = sin(go.mul(Math.PI)).toVar();
    const lean = vec2(sin(go.mul(4.1).add(U.t.mul(0.31))).mul(free).mul(15).add(go.mul(go).mul(-16 * P.side)), cos(go.mul(3.3).add(U.t.mul(0.23))).mul(free).mul(9)).mul(P.bend).toVar();
    return vec3(cos(a).mul(r).add(lean.x), h.sub(3), sin(a).mul(r).add(lean.y));
  });
  const foot = Fn(([k]) => {
    const [o1, o2] = others.map(([b, d]) => vec2(U.cam.x.add(Math.sin(b) * d * P.side), U.cam.z.sub(Math.cos(b) * d)));
    return select(k.greaterThan(others.length - 0.5), mid.xy, select(k.lessThan(0.5), o2, o1));
  });
  const m = kit.material('spout', { transparent: true, side: 1 }); // (seen from outside it and from under)
  const t = positionGeometry.x;
  const a = positionGeometry.y;
  const vN = varyingProperty('vec3', 'spN');
  const vQ = varyingProperty('vec4', 'spQ');
  const vAt = varyingProperty('vec3', 'spAt');
  const haze = hazeOf(kit, 'sp');
  m.positionNode = Fn(() => {
    // (from far to near: the columns far off, the great one with its cloud, and its sheath: the same column, wider, of torn water)
    const shell = S.step(COUNT - 1.5, nth).toVar();
    const alone = S.step(nth, others.length - 0.5).toVar();
    // (those far off hang from a small cloud of their own, a little under the great one)
    const to = mix(float(wide), float(170), alone).toVar();
    const wider = mix(mix(float(1), float(0.6), alone), exp(t.mul(-3)).mul(0.5).add(1.42), shell).toVar();
    const p = skin(t, a, shell, wider, to).toVar();
    const dt = skin(t.add(0.008), a, shell, wider, to).sub(p);
    const da = skin(t, a.add(0.06), shell, wider, to).sub(p);
    vN.assign(normalize(cross(dt, da).add(vec3(0, 1e-5, 0)))); // (under its tip the column is one point, which has no side of its own)
    const o = foot(nth);
    const at = vec3(p.x.add(o.x), p.y.sub(alone.mul(sst(60, cloud, p.y)).mul(7)), p.z.add(o.y)).toVar();
    vAt.assign(at);
    vQ.assign(S.vec4(t, a, length(p.xz), shell));
    haze.at(at);
    return at;
  })();
  const high = otherOf(kit, 'sp').mul(0.6); // (up in the column its light goes over into the set's colour that is least like the sky)
  m.colorNode = Fn(() => {
    const at = vAt;
    const V = at.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const n0 = normalize(vN).toVar();
    const out = sst(JOIN - 0.03, JOIN + 0.1, vQ.x).toVar();
    const y = at.y;
    const r = vQ.z;
    const wound = vQ.y.sub(y.mul(0.042)).add(spin).toVar();
    const w = wound.div(TAU).toVar();
    // threads of white water that climb the column; under the cloud the same threads lie in its bands
    const lg = max(r, 1).log().toVar();
    const wind = vQ.y.sub(U.t.mul(0.035)).add(moved.mul(0.5)).toVar();
    const u1 = mix(w.mul(11), wind.div(TAU).mul(11).add(lg.mul(4.6)), out).toVar();
    const v1 = mix(y.mul(0.06).sub(U.t.mul(1.1)), lg.mul(5), out).toVar();
    const t1 = ringN(vec2(u1, v1), float(11)).toVar();
    const t2 = ringN(vec2(u1.mul(43 / 11).add(t1.x), v1.mul(3.1)), float(43)).toVar();
    const t3 = ringN(vec2(u1.mul(131 / 11).add(t2.x), v1.mul(8.3)), float(131)).toVar();
    const thread = t1.x.mul(0.5).add(t2.x.mul(0.32)).add(t3.x.mul(0.18)).toVar();
    const tan = normalize(vec3(sin(vQ.y).negate(), 0, cos(vQ.y))).toVar();
    const along = normalize(cross(n0, tan)).toVar();
    const n = normalize(n0.sub(tan.mul(t1.y.mul(0.16).add(t2.y.mul(0.12)).add(t3.y.mul(0.07)))).sub(along.mul(t2.z.mul(0.12)))).toVar();
    const nv = max(dot(n, vd.negate()), 0).toVar();
    const edge = max(dot(n0, vd.negate()), 0).toVar();
    const white = sst(0.44, 0.7, thread).toVar();
    // the column: water drawn thin, light goes up in it from the foot and comes through where it is thinnest; its folds stay dark
    const lamp = mix(mix(kit.u.colAccent, kit.u.colA, sst(4, 60, y)), high, sst(26, 100, y).mul(0.75)).toVar();
    const rise = exp(max(y, 0).mul(A1.x.mul(0.16)).negate()).toVar();
    const { kick, snare, beat } = U.play;
    const ringY = y.sub(max(kick.x, 0).mul(95)).div(9).toVar();
    // (as bright as it can be with its folds still seen)
    const lampOn = A1.y.div(A1.y.mul(0.34).add(0.66)).toVar();
    const pulse = exp(ringY.mul(ringY).negate()).mul(kick.y).mul(beat.w).mul(exp(max(kick.x, 0).mul(-1.1))).toVar();
    const fine = vec3(0.5, 0, 0).toVar();
    If(out.lessThan(0.999), () => { fine.assign(ringN(vec2(u1.mul(331 / 11).add(t3.x.mul(2)), v1.mul(15)), float(331))); });
    const vein = pow(max(float(1).sub(abs(thread.sub(0.5)).mul(7)), 0), 2).mul(fine.x.mul(1.1).add(0.3)).toVar();
    const water = mix(kit.u.colBase.mul(0.3).add(kit.u.colB.mul(0.3)), mix(vec3(0.8), kit.u.colA, 0.24), S.saturate(white.mul(fine.x.mul(0.9).add(0.25)))).toVar();
    const inner = pow(edge, 1.7).mul(0.8).add(0.14).toVar();
    const skinC = mix(mix(sh.env.horC, high, 0.45), vec3(1), 0.3).mul(pow(float(1).sub(edge), 2.2)).mul(fine.x.mul(0.6).add(0.3)).toVar();
    const col = lamp.mul(rise.mul(U.bass.mul(0.8).add(0.9)).mul(lampOn).mul(inner).mul(thread.mul(0.85).add(0.1).add(vein.mul(0.8))).add(pulse.mul(inner).mul(2.2))).add(skinC.mul(0.55)).toVar();
    // (the sheath takes what light there is)
    col.addAssign(vQ.w.mul(mix(sh.env.horC.add(sh.env.zenC), lamp, 0.45)).mul(0.55));
    // the cloud: dark and heavy, lit from under it by the column and from its edge by the sky, its bands one behind the other
    const under = max(n.y.negate(), 0).toVar();
    const near = exp(r.sub(30).max(0).div(-62)).toVar();
    const lowC = mix(kit.u.colB, kit.u.colA, sst(0.35, 0.7, t1.x)).toVar();
    const sky = sh.env.horC.mul(1.1).add(sh.env.zenC.mul(0.25)).toVar();
    const side = pow(float(1).sub(under), 1.6).toVar();
    const fold = thread.mul(1.2).add(t2.x.mul(0.5)).toVar();
    const cloudC = kit.u.colBase.mul(0.2).add(lowC.mul(0.09)).mul(fold)
      .add(sky.mul(side.mul(1.25).add(0.1)).mul(sst(40, 260, r).mul(0.9).add(0.2)).mul(fold.mul(fold).mul(0.75)))
      .add(lamp.mul(near).mul(lampOn).mul(under.mul(0.6).add(side.mul(0.9))).mul(fold.mul(fold).mul(0.75))).toVar();
    // a snare is lightning in it, on another side each time
    const where = snare.z.mul(2.4).add(0.7).toVar();
    const strike = mid.xy.add(vec2(cos(where), sin(where)).mul(snare.z.mul(0.618).fract().mul(90).add(60))).toVar();
    const flash = snare.y.mul(beat.w).mul(S.step(0, snare.x)).mul(exp(max(snare.x, 0).mul(-6))).mul(sin(max(snare.x, 0).mul(70)).mul(0.25).add(0.75)).toVar();
    const off = length(at.xz.sub(strike)).toVar();
    cloudC.addAssign(mix(lamp, vec3(1), 0.45).mul(flash).mul(exp(off.div(-42)).mul(2.6)).mul(thread.mul(thread).mul(2.2).add(0.1)));
    const all = cloudC.mul(A1.w.mul(0.6).add(0.4)).toVar();
    If(out.lessThan(0.999), () => {
      const lit = kit.light({ p: at, n, vd, alb: water, rough: mix(float(0.22), float(0.7), white), f0: float(0.04), gloss: float(1).sub(white.mul(0.7)), rim: 0.5 }).mul(A1.w).add(col);
      all.assign(mix(lit, all, out));
    });
    const seen = haze.over(all, at).toVar();
    // the skin is thin at its outline, torn at the foot; the sheath is only its threads; far out the cloud is lost in the haze
    const body = sst(0.02, 0.42, edge.add(thread.sub(0.5).mul(0.3))).mul(sst(0, 0.1, vQ.x));
    const torn = sst(0.5, 0.72, t1.x.mul(0.55).add(t2.x.mul(0.3)).add(fine.x.mul(0.15))).mul(fine.x.mul(0.7).add(0.25)).mul(sst(0, 0.3, edge)).mul(sst(80, 34, y)).mul(sst(0.05, 0.16, vQ.x)).mul(0.62);
    const soft = mix(mix(body, torn, vQ.w), float(1), sst(JOIN - 0.09, JOIN + 0.01, vQ.x).mul(float(1).sub(vQ.w))).mul(float(1).sub(vQ.w.mul(sst(JOIN - 0.14, JOIN - 0.03, vQ.x))));
    const reach = mix(float(1), sst(1, 0.86, vQ.x.add(thread.mul(0.12)).sub(0.05)), out).mul(float(1).sub(out.mul(vQ.w)));
    return S.vec4(seen.xyz, soft.mul(reach).mul(sst(0, 0.12, share)));
  })();
  const rows = kit.spread(84, 0, JOIN, 1).slice(0, -1);
  // (rows from the cloud's edge inward and then down: what is behind is drawn first)
  const skinRows = Float32Array.from([...rows, ...kit.spread(72, JOIN, 1)]);
  return kit.mesh(rowsFirst(kit, skinRows.reverse(), kit.spread(113, -Math.PI, Math.PI)), m, COUNT, 9);
}

export function rocksOf(kit, P, { mid, from, size, share, pose, glow, level, gates, nodes }) {
  const { S, U, u, sh, sst } = kit;
  const {
    Fn, If, float, vec2, vec3, positionGeometry, varyingProperty, instanceIndex, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, abs, cross, clamp, select, cameraPosition, sign, sqrt,
  } = S;
  const [, A1] = pose;
  const N = ROCKS.rings * ROCKS.slots;
  const nth = float(instanceIndex);
  const own = (k, j, n) => nodes.lattice(k.mul(13).add(j.mul(101)).add(n * 7 + P.off), k.mul(31).add(j.mul(5)).add(n * 57 + 3));
  const vN = varyingProperty('vec3', 'rkN');
  const vAt = varyingProperty('vec3', 'rkAt');
  const vQ = varyingProperty('vec4', 'rkQ'); // its own place, and how thick it is
  const vO = varyingProperty('vec4', 'rkO'); // its numbers, the water's level, its size
  const haze = hazeOf(kit, 'rk');
  const vS = varyingProperty('vec2', 'rkS'); // how its beds are tilted, how high over the water
  const m = kit.material('rocks', { side: 1 }); // (the grid's corners run the other way round a leg)
  m.positionNode = Fn(() => {
    const u = positionGeometry.y;
    const v = positionGeometry.x;
    const j = nth.mod(ROCKS.slots).toVar();
    const k = floor(from.add(ROCKS.out).div(ROCKS.step)).sub(floor(nth.div(ROCKS.slots).add(0.01))).toVar();
    const l = k.mul(ROCKS.step).sub(from).toVar();
    const r = exp(l).mul(RC).toVar();
    const gate = float(1).sub(min(j, 1)).toVar();
    const there = max(gate, S.step(own(k, j, 1), P.many)).toVar();
    const arch = max(gate, S.step(own(k, j, 2), 0.36)).toVar();
    const h7 = own(k, j, 7).toVar();
    const tall = mix(float(0.75), float(1.2), own(k, j, 3)).mul(P.tall).toVar();
    const wide = mix(mix(float(0.26), float(0.44), own(k, j, 5)), float(ROCKS.gate), gate).mul(0.5).toVar();
    const h6 = own(k, j, 6).toVar();
    const high = mix(select(arch.greaterThan(0.5), mix(float(0.24), float(0.6), h6).mul(tall), mix(float(0.12), float(0.92), pow(h6, 1.8)).mul(P.tall)), max(tall, 0.9).mul(ROCKS.high), gate).toVar();
    // (no arch is even: its crown lies to one side, one leg is the heavier)
    const skew = h7.sub(0.5).mul(P.side).toVar();
    const leg = mix(mix(float(0.7), float(1.15), h7), float(1), gate).mul(ROCKS.leg).toVar();
    const seed = h7.mul(40).add(j.mul(7)).toVar();
    /** The skin at `v0` along it and `u0` round it, for its distance from the middle. */
    const skin = (v0, u0) => {
      const f = u0.mul(TAU).toVar();
      const [cf, sf] = [cos(f).toVar(), sin(f).toVar()];
      // an arch: along a bow, its crown heavier than its legs, the legs wide at the water
      const E = 0.3;
      const th = v0.mul(Math.PI + 2 * E).sub(E).toVar();
      const c = cos(th).toVar();
      const s = sin(th).toVar();
      const sp = max(s, 0).toVar();
      const bow = vec2(sign(c).negate().mul(pow(abs(c), 0.72)).mul(wide).add(sp.mul(skew).mul(wide).mul(0.55)), select(s.greaterThan(0), pow(sp, 0.8).mul(high), s.mul(2.9))).toVar();
      const o = normalize(vec2(c.negate(), sp.mul(wide).div(high).mul(1.15).add(0.001))).toVar();
      const top = sst(0.45, 1, s).toVar();
      const base = sst(0.34, 0, s).toVar();
      const heavy = c.mul(skew).mul(0.7).add(1).toVar();
      // (a foot is no boot: spurs run out of it, shallow bays are cut into it)
      const spur = base.mul(max(kit.exact(vec2(cf.mul(1.6).add(seed), sf.mul(1.6).add(c.mul(3)))).x.sub(0.42).mul(1.9), -0.16)).toVar();
      const thick = leg.mul(heavy).mul(select(cf.greaterThan(0), top.mul(1.15).add(1), float(0.92)).add(spur)).toVar();
      const deep = leg.mul(heavy).mul(top.mul(0.35).add(spur).add(1.15)).toVar();
      const A = vec3(bow.add(o.mul(cf).mul(thick)), sf.mul(deep)).toVar();
      const nA = vec3(o.mul(cf), sf).toVar();
      // a stack: wide at its foot, waisted, its top broken off flat
      const yy = mix(float(-0.75), high, min(v0.mul(1.12), 1)).toVar();
      const shut = sqrt(max(float(1).sub(pow(clamp(v0.sub(0.86).div(0.14), 0, 1), 2)), 0)).toVar();
      const waist = sst(0.1, 0.45, v0).mul(sst(0.95, 0.6, v0)).toVar();
      const rr = leg.mul(1.5).mul(float(1.4).sub(v0.mul(0.62)).sub(waist.mul(0.16)).add(sst(0.55, 0.2, v0).mul(kit.exact(vec2(cf.mul(1.6).add(seed), sf.mul(1.6))).x.sub(0.42).mul(1.5).max(-0.16)))).mul(shut).toVar();
      const B = vec3(cf.mul(rr).add(yy.mul(h7.sub(0.5)).mul(0.3)), yy, sf.mul(rr).mul(0.85)).toVar();
      const nB = vec3(cf.mul(shut), float(1).sub(shut), sf.mul(shut)).toVar();
      const p = mix(B, A, arch).toVar();
      const n = mix(nB, nA, arch).toVar();
      // worn by the sea: great hollows, upright joints that split it into blocks, beds that stand out one over the other
      const ex = p.x.mul(0.8).add(p.z.mul(0.6)).toVar();
      const ez = p.z.mul(0.8).sub(p.x.mul(0.6)).toVar();
      const g1 = kit.exact(vec2(ex.mul(6).add(seed), p.y.mul(5).add(ez.mul(4)))).x.sub(0.5).toVar();
      const joint = kit.exact(vec2(ex.mul(11).add(seed), ez.mul(11).add(p.y.mul(2.4)))).x.sub(0.5).toVar();
      const blocks = abs(joint).mul(2).toVar();
      // (thick beds and thin ones, a little tilted)
      const dip = p.y.add(p.x.mul(skew).mul(0.34)).toVar();
      const bed = kit.exact(vec2(dip.mul(11).add(kit.exact(vec2(dip.mul(5.3), seed.add(3))).x.mul(4.2)).add(g1.mul(1.3)), seed)).x.toVar();
      const ledge = sst(0.36, 0.62, bed).sub(0.5).toVar();
      const flatN = vec3(n.x, n.y.mul(0.5), n.z);
      return p.add(flatN.mul(leg).mul(g1.mul(0.95).add(sst(0, 0.34, blocks).sub(0.8).mul(0.36 * P.rough)).add(ledge.mul(0.34))));
    };
    const p = skin(v, u).toVar();
    const dv = skin(v.add(0.012), u).sub(p);
    const du = skin(v, u.add(0.02)).sub(p);
    const nl = normalize(cross(du, dv).add(vec3(0, 1e-7, 0))).toVar(); // (a rock that is not there is one point)
    // where it stands: the rings lie still, the way comes to them, so each keeps its own bearing in the world
    const slot = j.add(float(1).sub(gate).mul(own(k, j, 4).sub(0.5)).mul(0.34)).mul(TAU / ROCKS.slots).toVar();
    const a = mid.w.add(slot).sub(l.mul(P.side * Math.tan(BEAR))).toVar();
    const yaw = mid.w.sub(P.side * BEAR).add(slot).add(float(1).sub(gate).mul(own(k, j, 8).sub(0.5)).mul(0.9)).toVar();
    const ex = vec3(sin(yaw).negate(), 0, cos(yaw)).toVar();
    const ez = vec3(cos(yaw), 0, sin(yaw)).toVar();
    // (the smallest, far in, come up out of the water; so do all of them as the build begins)
    // (./whirl-forms.js `risen` has the same: a gate by the camera does not move)
    const gateUp = P.forms?.[1] === 'ring' ? sst(0, 0.45, share).mul(S.step(k, gates.x.add(0.5))) : mix(sst(0.5, 0.95, share), sst(0, 0.15, share), S.step(gates.y.sub(0.5), k));
    const rise = mix(sst(0, 1, share.mul(1.5).sub(own(k, j, 9).mul(0.5))), gateUp, gate).mul(sst(ROCKS.out, ROCKS.out - 0.2, l)).toVar();
    // (a rock that has not risen is a small one: the wall of a deep throat falls away before a great one's foot)
    const up = there.mul(sst(-2.35, -1.7, l)).mul(size).mul(sst(0, 0.4, rise)).toVar();
    const low = level(l).toVar();
    const at = vec3(mid.x.add(cos(a).mul(r)), low, mid.y.add(sin(a).mul(r))).add(ex.mul(p.x).add(ez.mul(p.z)).add(vec3(0, p.y.sub(float(1).sub(rise).mul(high.add(0.3))), 0)).mul(r.mul(up))).toVar();
    vN.assign(ex.mul(nl.x).add(vec3(0, nl.y, 0)).add(ez.mul(nl.z)));
    vAt.assign(at);
    vQ.assign(S.vec4(p, leg));
    vO.assign(S.vec4(seed, low, r, yaw.sub(Math.PI / 2)));
    // (the water at this corner, not at the rock's middle: it lies on a slope)
    const cr = max(length(at.xz.sub(mid.xy)), 6);
    vS.assign(vec2(skew, at.y.sub(level(cr.div(RC).log()))));
    haze.at(at);
    return at;
  })();
  const other = otherOf(kit, 'rk');
  m.colorNode = Fn(() => {
    const at = vAt;
    const V = at.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const n0 = normalize(vN).toVar();
    // its grain is its own; how fine it is seen goes by how big the rock is from here
    const seen = vO.z.div(dist).toVar();
    const q = vQ.xyz;
    // (one number across for all faces: where a face lies along it only the beds are seen, and those lie flat)
    const across = q.x.mul(0.8).add(q.z.mul(1.2)).toVar();
    const dir = vec3(cos(vO.w).mul(-0.8).add(sin(vO.w).mul(-1.2)), 0, sin(vO.w).mul(-0.8).add(cos(vO.w).mul(1.2))).toVar();
    const near = sst(0.12, 0.7, seen).toVar();
    const close = sst(0.7, 2.6, seen).toVar();
    const g1 = kit.fbm(vec2(across.mul(24).add(vO.x), q.y.mul(26)), 4).toVar();
    const crack = kit.heap(vec2(across.mul(21).add(vO.x).add(g1.y.mul(0.5)), q.y.mul(8).add(g1.x.mul(1.9))), 2).toVar();
    const g2 = vec3(0.5, 0, 0).toVar();
    If(close.greaterThan(0.05), () => { g2.assign(kit.fbm(vec2(across.mul(190).add(q.y.mul(40)), q.y.mul(230)), 3)); });
    // beds: hard ones stand out light, soft ones are cut back dark, thin lines between
    const dip = q.y.add(q.x.mul(vS.x).mul(0.34)).toVar();
    const lie = dip.mul(11).add(kit.exact(vec2(dip.mul(5.3), vO.x.add(3))).x.mul(4.2)).add(g1.x.mul(1.1)).toVar();
    const bed = kit.exact(vec2(lie, vO.x)).toVar();
    // (fine lines only in some of them)
    const line = kit.exact(vec2(dip.mul(96).add(g1.x.mul(3)), vO.x.add(9))).toVar();
    line.assign(mix(vec3(0.5, 0, 0), line, sst(0.4, 0.62, kit.exact(vec2(lie.mul(0.5).add(3), vO.x.add(20))).x)));
    // each bed is split into blocks of its own, some of them lighter, some fallen in
    const bedNo = floor(lie).toVar();
    const inBed = S.fract(lie).toVar();
    const bh = nodes.lattice(bedNo, vO.x.floor().add(17)).toVar();
    const jx = across.mul(bh.mul(12).add(9)).add(g1.x.mul(1.3)).add(bh.mul(23)).toVar();
    const block = nodes.lattice(floor(jx).add(bedNo.mul(57)), 5).toVar();
    const inJ = S.fract(jx).toVar();
    const joint = max(sst(0.09, 0, min(inJ, float(1).sub(inJ))).mul(sst(0.2, 0.5, block)), sst(0.13, 0, min(inBed, float(1).sub(inBed))).mul(0.8)).mul(near).mul(sst(0.36, 0.6, g1.x.add(block.mul(0.2)))).toVar();
    const slope = g1.y.mul(0.34).add(crack.y.mul(0.16)).add(block.sub(0.5).mul(0.5)).mul(near).add(g2.y.mul(0.2).mul(close)).toVar();
    const rise = g1.z.mul(0.3).add(crack.z.mul(0.12)).add(line.y.mul(0.16)).mul(near).add(g2.z.mul(0.2).mul(close)).toVar();
    const n = normalize(n0.sub(dir.mul(slope)).sub(vec3(0, rise.mul(0.8), 0))).toVar();
    // (a crack opens and closes along its way; most of them are no more than a crease)
    const open = sst(0.42, 0.72, kit.exact(vec2(across.mul(13).sub(vO.x), q.y.mul(9))).x.add(g1.x.sub(0.5).mul(0.5))).toVar();
    const split = sst(open.mul(0.15).add(0.03), open.mul(0.03), crack.x).mul(open.mul(0.85).add(0.15)).mul(near).toVar();
    const wetY = vS.y.div(vO.z.mul(0.09).add(2)).toVar();
    const wet = sst(1.15, 0.35, wetY.add(g1.x.sub(0.5))).toVar();
    const dark = mix(vec3(0.1, 0.095, 0.098), kit.u.colB.mul(0.24), 0.5).toVar();
    const pale = mix(vec3(0.4, 0.375, 0.35), kit.u.colAccent.mul(0.42).add(0.06), 0.34).toVar();
    const alb = mix(dark, pale, S.saturate(sst(0.3, 0.68, bed.x).mul(0.6).add(g1.x.mul(0.6)).add(line.x.sub(0.5).mul(0.35)).add(g2.x.sub(0.5).mul(0.4)).add(block.sub(0.5).mul(0.5).mul(near)).sub(0.1))).toVar();
    // what grows on top, where the spray does not reach
    const green = sst(0.5, 0.8, n0.y.add(g1.x.sub(0.5).mul(0.6))).mul(sst(1.4, 2.6, wetY)).toVar();
    alb.assign(mix(alb, mix(kit.u.colA, kit.u.colB, g2.x).mul(g2.x.mul(0.35).add(0.12)).add(0.015), green.mul(0.9)));
    alb.mulAssign(float(1).sub(wet.mul(0.66)).mul(float(1).sub(split.mul(0.35))).mul(float(1).sub(joint.mul(0.6))));
    // white water climbs it where the current runs against it, and hangs in rags round the rest
    const run = vec3(sin(vO.w.add(Math.PI / 2)).negate(), 0, cos(vO.w.add(Math.PI / 2))).toVar();
    const against = max(dot(n0, run).mul(-P.side), 0).toVar();
    const froth = float(0).toVar();
    If(wetY.lessThan(0.95), () => {
      const lap = kit.fbm(vec2(across.mul(30).add(U.t.mul(0.5)), q.y.mul(34).sub(U.t.mul(1.1))), 4).x.toVar();
      froth.assign(sst(0.12, -0.1, wetY.sub(against.mul(0.5).add(0.3).mul(sst(0.36, 0.7, lap)))).mul(sst(0.34, 0.5, lap.add(sst(0.3, 0, wetY).mul(0.26)))));
    });
    alb.assign(mix(alb, mix(vec3(0.86), sh.env.horC, 0.2), froth));
    const ao = sst(-0.2, 1.1, wetY).mul(0.45).add(0.55).mul(float(1).sub(joint.mul(0.5))).mul(crack.x.mul(0.3).add(0.8)).min(1).toVar();
    // the light of the middle lies on the sides that look in, the other colour of the set on those that look away from the sun
    const L = vec3(mid.x, -4, mid.y).sub(at).toVar();
    const ld = length(L).toVar();
    const inward = max(dot(n, L.div(ld)).mul(0.8).add(0.2), 0).toVar();
    const lamp = mix(kit.u.colAccent, kit.u.colA, sst(12, 70, ld)).toVar();
    const lit = lamp.mul(inward).mul(exp(ld.mul(-0.016))).mul(A1.y.min(3.2)).mul(U.bass.mul(0.7).add(0.75)).mul(1.5).toVar();
    const away = max(dot(n, normalize(vec3(sh.env.sunDir.x.negate(), 0.35, sh.env.sunDir.z.mul(-0.3).add(0.75)))), 0).toVar();
    // (one that stands beside the camera is a dark frame, not a bright wall)
    const beside = sst(22, 80, dist).mul(0.8).add(0.2).toVar();
    const emit = alb.add(0.02).mul(lit.add(mix(other, sh.env.horC.add(sh.env.zenC.mul(0.5)), 0.2).mul(away).mul(0.72).mul(beside))).mul(ao).toVar();
    const col = kit.light({ p: at, n, vd, alb, rough: mix(mix(float(0.85), float(0.24), wet), float(0.8), froth), f0: float(0.04), ao: max(ao, froth), gloss: wet.mul(float(1).sub(froth)).mul(0.9), rim: 0.34 }).mul(A1.w).mul(beside.mul(0.6).add(0.4)).add(emit);
    return haze.over(col, at);
  })();
  return kit.mesh(kit.grid(kit.spread(53, 0, 1), kit.spread(33, 0, 1)), m, N, 0);
}

export function wallOf(kit, P, { mid, mid2, W, crestFrom, shiftAt, share, pose, level, high, hit }) {
  const { S, U, u, sh, sst } = kit;
  const {
    Fn, float, vec2, vec3, positionGeometry, varyingProperty, instanceIndex, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, abs, fract, cross, cameraPosition,
  } = S;
  const [, A1] = pose;
  const { along: ALONG, far: FAR, ridge: RIDGE, crest: CREST } = TWIN;
  // (which end of the ridge is the flight's: the rows are drawn from the other)
  const near = Math.sign(Math.sin(Math.atan2(FAR * Math.cos(-TWIN.bear / 2), -FAR * Math.sin(-TWIN.bear / 2)) - Math.atan2(FAR * Math.cos(-TWIN.bear / 2) - Math.cos(TWIN.bear / 2), Math.sin(TWIN.bear / 2) - FAR * Math.sin(-TWIN.bear / 2)))) * P.side;
  const second = unlike(kit, 'wa');
  /** The ridge at `f` along it (-1 the far end, 1 the near one): `vec4(x, y, z, how far along in units)`, and the way across it, from the second whirl to the first. */
  const dirAt = (f) => { const to = mid.xy.sub(mid2.xy); const a = S.atan(to.y, to.x).add(f.mul(ALONG * near)).toVar(); return vec2(cos(a), sin(a)); };
  const foot = Fn(([f]) => {
    const d = dirAt(f).toVar();
    const r0 = crestFrom(d).x.toVar();
    const r = r0.toVar();
    // (the crest bends with the water: two steps bring the foot onto it)
    for (let i = 0; i < 2; i++) {
      const at = mid2.xy.add(d.mul(r)).toVar();
      const own = r.div(FAR).sub(length(at.sub(mid.xy)).mul(W.w)).add(shiftAt(at.x, at.y));
      r.subAssign(own.div(W.w.mul(0.8).add(1 / FAR)));
    }
    r.assign(max(r, 1));
    const at = mid2.xy.add(d.mul(r)).toVar();
    const l1 = max(length(at.sub(mid.xy)), 6).div(RC).log();
    return S.vec4(at.x, max(level(l1), RIDGE).add(W.w.mul(CREST)), at.y, f.mul(r0.mul(ALONG)));
  });
  /** How high the water stands at `s` units along: jets that come and go, a snare that runs through them from the near end. */
  const tallAt = Fn(([f, s]) => {
    const env = sst(-1, -0.45, f).mul(sst(0.62, 0.05, f)).toVar();
    const j1 = kit.exact(vec2(s.mul(0.052).add(U.t.mul(0.13)), U.t.mul(0.34).add(P.off))).x.toVar();
    const j2 = kit.exact(vec2(s.mul(0.17).sub(U.t.mul(0.2)), U.t.mul(0.8).add(7))).x.toVar();
    const j3 = kit.exact(vec2(s.mul(0.55), U.t.mul(1.7).add(31))).x;
    return env.mul(high).mul(sst(0.2, 0.8, j1).mul(0.6).add(sst(0.1, 0.9, j2).mul(0.36)).add(j3.sub(0.5).mul(0.1)).add(0.22).add(hit.mul(j2.mul(0.6).add(0.25))));
  });
  const N = 3;
  const nth = float(instanceIndex);
  const m = kit.material('wall', { transparent: true, side: 2 });
  const vAt = varyingProperty('vec3', 'waAt');
  const haze = hazeOf(kit, 'wa');
  const vQ = varyingProperty('vec4', 'waQ'); // along, up (0 to 1), how high it stands, the layer (-1 the second whirl's side, 1 the first's)
  const vN = varyingProperty('vec3', 'waN');
  /** The curtain over the foot `o`, `d` the way across the ridge there, `tall0` how high it stands. */
  const skin = (o, d, tall0, v, layer) => {
    const tall = tall0.mul(float(1).sub(abs(layer).mul(0.3))).toVar();
    // drawn up out of both waters at its foot, thin over it, thrown apart at the top; the whole of it sways
    const open = layer.mul(exp(v.mul(-5)).mul(8).add(v.mul(v).mul(11)).add(1)).toVar();
    const fold = kit.exact(vec2(o.w.mul(0.16).add(layer.mul(5)), v.mul(tall).mul(0.05).sub(U.t.mul(0.9)))).x.sub(0.5).mul(v.mul(6).add(2));
    const sway = sin(o.w.mul(0.045).add(U.t.mul(0.37))).mul(v.mul(v)).mul(tall).mul(0.2);
    const off = open.add(fold).add(sway).toVar();
    return S.vec4(o.x.add(d.x.mul(off)), o.y.sub(3).add(v.mul(tall.add(3))), o.z.add(d.y.mul(off)), tall);
  };
  m.positionNode = Fn(() => {
    const layer = nth.sub(1).toVar();
    const f = positionGeometry.x.toVar();
    const v = positionGeometry.y.toVar();
    const [o, o1] = [foot(f).toVar(), foot(f.add(0.014)).toVar()];
    const [d, d1] = [dirAt(f).toVar(), dirAt(f.add(0.014)).toVar()];
    const [high0, high1] = [tallAt(f, o.w).toVar(), tallAt(f.add(0.014), o1.w).toVar()];
    const p = skin(o, d, high0, v, layer).toVar();
    const df = skin(o1, d1, high1, v, layer).xyz.sub(p.xyz);
    const dv = skin(o, d, high0, v.add(0.05), layer).xyz.sub(p.xyz);
    vN.assign(normalize(cross(df, dv)));
    vAt.assign(p.xyz);
    vQ.assign(S.vec4(o.w, v, p.w, layer));
    haze.at(p.xyz);
    return p.xyz;
  })();
  // the light in it: each side has its own whirl's, the one with the light in it by far the more
  const lampOf = (side) => mix(second.mul(P.litFirst ? 0.35 : 1.5), mix(u.colAccent, u.colA, 0.4).mul(P.litFirst ? 1.5 : 0.35), side);
  m.colorNode = Fn(() => {
    const at = vAt;
    const V = at.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const [s, v, tall, layer] = [vQ.x, vQ.y, vQ.z, vQ.w];
    const y = v.mul(tall).toVar();
    // threads thrown up side by side, fine ones in broad ones, that slow down as they rise
    const run = U.t.mul(1.5).add(s.mul(0.02));
    const t1 = kit.fbm(vec2(s.mul(0.15).add(layer.mul(9)), y.mul(0.06).sub(run.mul(0.8))), 3).toVar();
    const t2 = kit.fbm(vec2(s.mul(0.5).add(t1.x.mul(2)).add(layer.mul(5)), y.mul(0.2).sub(run.mul(1.7))), 3).toVar();
    // (what is torn off is clots and foam, no longer drawn out)
    const t3 = kit.fbm(vec2(s.mul(1.5).add(t2.x), y.mul(1.1).sub(run.mul(3))), 2).toVar();
    const thread = t1.x.mul(0.46).add(t2.x.mul(0.34)).add(t3.x.mul(0.2)).toVar();
    // whole at its foot, then torn: bays that go down between plumes, and clots over them
    const hole = pow(v, 1.4).mul(0.36).add(0.2).add(abs(layer).mul(0.08)).toVar();
    const body = sst(hole, hole.add(0.15), thread).mul(sst(1, 0.7, v)).mul(mix(float(0.96), float(0.62), abs(layer))).toVar();
    body.mulAssign(sst(0, 0.05, v).mul(sst(3, 12, tall)).mul(sst(0, 0.2, share)));
    const seen = vec3(0).toVar();
    // (most of it is torn away: only what is seen is lit)
    S.If(body.greaterThan(0.004), () => {
      const nv0 = normalize(vN).toVar();
      const n0 = S.select(dot(nv0, vd).greaterThan(0), nv0.negate(), nv0).toVar();
      const d = normalize(vec3(n0.x, 0, n0.z)).toVar();
      const across = vec3(d.z.negate(), 0, d.x).toVar();
      const n = normalize(n0.sub(across.mul(t1.y.mul(0.55).add(t2.y.mul(0.45)).add(t3.y.mul(0.3)))).add(vec3(0, t1.z.mul(-0.3).sub(t2.z.mul(0.35)).sub(t3.z.mul(0.25)).add(0.2), 0))).toVar();
      const thick = sst(hole.add(0.02), hole.add(0.3), thread).toVar();
      const side = layer.mul(0.5).add(0.5).toVar();
      const lamp = lampOf(side).toVar();
      const rise = exp(y.mul(-0.045)).toVar();
      // light comes up through it from its foot, and through where it is thin; the sun stands behind the threads
      const back = pow(max(dot(vd, sh.env.sunDir), 0), 5).toVar();
      const thru = lamp.mul(rise.mul(1.1).add(0.1)).mul(U.bass.mul(0.6).add(0.75)).mul(A1.y.min(2.6)).mul(thread.mul(thread).mul(2.1)).add(sh.env.sunC.mul(sh.env.sunI).mul(back).mul(float(1).sub(thick)).mul(0.8)).add(lamp.mul(hit).mul(thread).mul(0.8)).toVar();
      const alb = mix(mix(u.colA, second, float(1).sub(side)).mul(0.3).add(0.12), vec3(0.86), thick.mul(0.75).add(0.1)).toVar();
      const col = kit.light({ p: at, n, vd, alb, rough: float(0.55), f0: float(0.03), gloss: float(0.5), rim: 0.5, thru, ao: sst(0.25, 0.62, t2.x.mul(0.6).add(t1.x.mul(0.4))).mul(0.7).add(0.3) }).mul(A1.w.mul(0.7).add(0.3)).toVar();
      seen.assign(haze.over(col, at).xyz);
    });
    return S.vec4(seen, body);
  })();
  const curtain = kit.mesh(kit.grid(kit.spread(121, -1, 0.62), kit.spread(21, 0, 1)), m, N, 10);

  // what flies from it: drops thrown to both sides, and the fine spray that hangs over it
  const DROPS = 260;
  const MIST = 64;
  const own = (i, k) => kit.lib.h11(i.mul(k).add(k * 0.7));
  const flyAt = (i) => {
    const mistK = S.step(DROPS - 0.5, i).toVar();
    const f = own(i, 3.37).mul(1.42).sub(0.92).toVar();
    const o = foot(f).toVar();
    const d = dirAt(f).toVar();
    const tall = tallAt(f, o.w).toVar();
    const life = fract(own(i, 7.13).add(U.t.mul(mix(own(i, 1.9).mul(0.3).add(0.36), float(0.09), mistK)))).toVar();
    const to = mix(float(-1), float(1), S.step(0.5, own(i, 5.21))).toVar();
    const up = mix(life.mul(float(1).sub(life)).mul(4).mul(own(i, 2.3).mul(0.8).add(0.55)), pow(life, 0.6).mul(own(i, 2.9).mul(0.7).add(0.35)), mistK).mul(tall);
    const out = to.mul(mix(life.mul(own(i, 4.7).mul(26).add(5)), life.mul(17).add(2), mistK));
    return vec3(o.x.add(d.x.mul(out)), o.y.add(up).sub(1), o.z.add(d.y.mul(out)));
  };
  const spray = kit.cards('wallspray', DROPS + MIST, flyAt, (i) => mix(pow(own(i, 6.3), 6).mul(0.55).add(0.13), own(i, 4.4).mul(11).add(8), S.step(DROPS - 0.5, i)), (i, q, dist, at) => {
    const mistK = S.step(DROPS - 0.5, i).toVar();
    const life = fract(own(i, 7.13).add(U.t.mul(mix(own(i, 1.9).mul(0.3).add(0.36), float(0.09), mistK)))).toVar();
    const side = S.step(0.5, own(i, 5.21));
    const lamp = lampOf(side);
    const sky = sh.env.horC.add(sh.env.zenC).mul(0.5).toVar();
    const n = kit.fbm(q.mul(1.4).add(i.mul(3.7)).add(vec2(0, U.t.mul(-0.12))), 3).x;
    const glint = pow(max(dot(normalize(vec3(q, 0.5)), normalize(vec3(0.3, 0.6, 0.7))), 0), 9);
    const drop = mix(sky, lamp, 0.4).mul(glint.mul(4).add(1.1));
    const fog = mix(sky.mul(1.2).add(0.16), lamp, 0.24).mul(n.mul(0.9).add(0.5));
    const alpha = mix(kit.disc(q).mul(0.95), kit.disc(q).mul(sst(0.3, 0.7, n)).mul(0.5).mul(sst(6, 22, dist)), mistK);
    return S.vec4(mix(drop, fog, mistK), alpha.mul(sin(life.mul(Math.PI))).mul(sst(2, 12, high)).mul(sst(0.2, 0.7, share)));
  }, { additive: false, order: 11 });
  return [curtain, spray];
}
