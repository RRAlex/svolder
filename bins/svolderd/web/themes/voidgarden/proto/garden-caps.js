/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The giant garden's wood of mushrooms (./garden.js): stems like trunks in three ranks on both sides, and over the flight their caps, one over the
// other, seen from below: the gills run out from the stem with light deep between them, another colour from one mushroom to the next. A kick runs out through
// the gills as a ring.
//
// Every mushroom is one sheet round its own axis: up the stem, out along the gills, over the rim and back over the cap to its middle.

import { unitOf } from './kit.js';

const TAU = Math.PI * 2;
/** One in so many units of the way in each rank and on each side; the groups drawn ahead and behind; those with a fine rim. */
export const WOOD = Object.freeze({ slot: 18, ahead: 12, behind: 2, fine: 6 });
/** The ranks: how far out the first and the last of it stand, how high (from, to), how broad the cap (from, to). The last one is of young ones. */
const RANKS = Object.freeze([
  Object.freeze({ out: [18, 24], high: [25.5, 33], cap: [11, 18] }),
  Object.freeze({ out: [37, 50], high: [27, 43], cap: [13, 23] }),
  Object.freeze({ out: [62, 88], high: [31, 54], cap: [16, 27] }),
  Object.freeze({ out: [15, 27], high: [9, 19], cap: [3.4, 6.2] }),
]);
/** Where along its sheet a mushroom's stem ends, its gills, its rim. */
const [STEM, GILL, RIM] = [0.3, 0.68, 0.74];
const GILLS = 66;

export function capsOf(kit, P, field) {
  const {
    S, U, sh, sst,
  } = kit;
  const {
    Fn, float, vec2, vec3, vec4, attribute, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, length, floor, abs, fract, select, cameraPosition, saturate,
  } = S;
  const normalize = unitOf(S);
  const {
    lat, G, wind, grow, fold, A, live, finish, of,
  } = field;

  /** The light of a mushroom of the own number `own`: one of the set's three colours. */
  const hueOf = (own) => {
    const spark = mix(kit.u.colB, kit.u.colB.add(kit.u.colAccent).mul(0.5), 0.25).mul(1.5);
    return select(own.lessThan(0.4), kit.u.colAccent, select(own.lessThan(0.74), kit.u.colA, spark));
  };
  const powerOf = (own) => U.bass.mul(0.75).add(0.7).add(sin(U.t.mul(0.6).add(own.mul(20))).mul(0.1)).mul(A.glow);

  /** The numbers of the mushroom (group, side, rank): `z`, its place across `d`, its height, its cap's half width, its kind, own numbers. */
  const standing = (n, s, rank) => {
    const id = n.mul(8).add(rank.mul(2)).add(s.mul(0.5)).add(0.5).add(30011).toVar();
    const a = lat(id, float(601)).toVar();
    const b = lat(id, float(602)).toVar();
    const c = lat(id, float(603)).toVar();
    const e = lat(id, float(604)).toVar();
    const pick = (key, i) => { const v = (r) => float(RANKS[r][key][i]); return select(rank.lessThan(0.5), v(0), select(rank.lessThan(1.5), v(1), select(rank.lessThan(2.5), v(2), v(3)))); };
    const span = (key, k) => mix(pick(key, 0), pick(key, 1), k);
    const z = n.add(0.5).add(e.sub(0.5).mul(0.7)).add(rank.mul(0.31)).mul(WOOD.slot).toVar();
    const g = grow(['caps'], c, z).mul(S.step(lat(id, float(608)), P.many)).toVar();
    // first it shoots up, then its cap opens
    const up = sst(0, 0.7, g).mul(g.max(1)).toVar();
    const open = sst(0.42, 1, g).mul(0.8).add(0.2).mul(sst(0, 0.12, g)).toVar();
    return { id, a, b, c, e, z, g, up, open, d: s.mul(span('out', a)).toVar(), high: span('high', b).mul(live.grown.mul(P.tall)).max(pick('high', 0)).toVar(), cap: span('cap', c).mul(P.wide).toVar() };
  };

  const at = attribute('aWood', 'vec4');
  const m = standing(at.x.add(floor(U.cam.z.div(WOOD.slot))), at.y, at.z);
  const own = lat(m.id, float(605)).toVar();
  const turn = lat(m.id, float(606)).mul(TAU).toVar();
  // flat parasols, bells, and funnels whose gills run down the stem
  const kind = lat(m.id, float(607)).toVar();
  const dome = select(kind.lessThan(0.55), kind.mul(0.5).add(0.2), select(kind.lessThan(0.8), kind.mul(1.6).sub(0.45), kind.mul(-0.9).add(0.42))).toVar();
  const R = m.cap.mul(select(kind.greaterThan(0.55).and(kind.lessThan(0.8)), float(0.72), float(1))).mul(m.open).toVar();
  const D = R.mul(dome).toVar();
  const H = m.high.mul(m.up).toVar();
  const thick = R.mul(0.055).add(m.high.mul(0.026)).mul(sst(0, 0.3, m.g)).toVar();
  const push = wind(m.d, m.z, float(1)).toVar();
  const inward = fold(m.d, H, R).toVar();
  const foot = G(m.d, m.z).sub(1).toVar();
  /** The sheet at `u` round it and `v` along it, in the world. */
  const sheet = Fn(([u, v]) => {
    const w = u.mul(TAU).toVar();
    const q = saturate(v.sub(STEM).div(GILL - STEM)).toVar();
    const t = saturate(v.sub(RIM).div(1 - RIM)).toVar();
    const lip = saturate(v.sub(GILL).div(RIM - GILL)).toVar();
    const inner = thick.div(max(R, 0.01)).toVar();
    const under = (rho) => H.add(D.mul(0.8).mul(float(1).sub(pow(rho, 2)))).sub(R.mul(0.075).mul(sin(pow(rho, 0.8).mul(Math.PI))));
    const rho = select(v.greaterThan(RIM), float(1).sub(pow(t, 1.35)), select(v.greaterThan(STEM), mix(inner, 1, q), inner)).toVar();
    const s = saturate(v.div(STEM)).toVar();
    // the stem: a bulb at its foot; some have a thin skirt that hangs from under the cap in folds, its hem ragged
    const hang = saturate(float(0.88).sub(s).div(0.88 - 0.7305)).mul(S.step(0.7305, s)).toVar();
    const folds = sin(w.mul(7).add(turn)).mul(0.16).add(sin(w.mul(12).add(turn.mul(3))).mul(0.1)).mul(hang).add(1);
    const skirt = pow(hang, 1.5).mul(folds).mul(sst(0.35, 0.8, m.e)).mul(0.72);
    const trunk = thick.mul(exp(s.mul(-9)).mul(0.8).add(1).sub(s.mul(0.22)).add(skirt)).mul(sin(w.mul(5).add(s.mul(3))).mul(0.05).add(1));
    const r = select(v.lessThan(STEM), trunk, rho.mul(R).mul(sin(lip.mul(Math.PI)).mul(0.012).add(1))).toVar();
    const top = H.add(R.mul(0.05)).add(D.mul(float(1).sub(pow(rho, 2.3))));
    const y = select(v.lessThan(STEM), under(inner).mul(s), select(v.lessThan(GILL), under(rho), mix(under(float(1)), top, lip))).toVar();
    // no rim is round or level
    const edge = rho.mul(rho).mul(S.step(STEM, v)).toVar();
    r.mulAssign(edge.mul(sin(w.mul(2).add(turn)).mul(0.06).add(sin(w.mul(5).add(turn.mul(3))).mul(0.032)).add(sin(w.mul(11).add(turn.mul(7))).mul(0.012))).add(1));
    const x = cos(w).mul(r).toVar();
    const zz = sin(w).mul(r).toVar();
    y.addAssign(R.mul(0.055).mul(edge).mul(sin(w.mul(3).add(turn.mul(2)))));
    y.addAssign(x.mul(m.e.sub(0.5).mul(0.3).add(at.y.mul(inward).div(H.add(6)).mul(0.8))).add(zz.mul(m.b.sub(0.5).mul(0.3))).mul(S.step(STEM, v)));
    const bow = y.div(max(H, 0.01)).toVar();
    const lean = bow.mul(bow).toVar();
    const sway = push.mul(H).mul(lean);
    return vec3(
      kit.line(m.z).add(m.d).add(x).add(cos(turn).mul(lean.mul(1.6).sub(bow)).mul(H).mul(0.12)).add(sway.mul(0.16)).sub(at.y.mul(inward).mul(lean)),
      foot.add(y),
      m.z.add(zz).add(sin(turn).mul(lean.mul(1.6).sub(bow)).mul(H).mul(0.14)).add(sway.mul(0.12)),
    );
  });
  const u = positionGeometry.x;
  const v = positionGeometry.y;
  const p0 = sheet(u, v);
  const pAt = varying(p0, 'woodAt');
  // (its normal is taken within the part of the sheet a corner lies in, so the rim stays an edge)
  const v1 = select(v.lessThan(STEM), min(v.add(0.0024), STEM - 0.001), select(v.lessThan(GILL), min(v.add(0.02), GILL - 0.001), min(v.add(0.012), 0.985)));
  const v0 = select(v.lessThan(STEM), max(v.sub(0.0024), 0), select(v.lessThan(GILL), max(v.sub(0.02), STEM + 0.002), select(v.lessThan(RIM), max(v.sub(0.012), GILL), max(v.sub(0.012), GILL))));
  const pN = varying(normalize(S.cross(sheet(u, v1).sub(sheet(u, v0)), sheet(u.add(0.012), v).sub(sheet(u.sub(0.012), v)))), 'woodN');
  const flat = select(v.lessThan(STEM), float(0), select(v.lessThan(RIM), mix(thick.div(max(R, 0.01)), 1, saturate(v.sub(STEM).div(GILL - STEM))), float(1).sub(pow(saturate(v.sub(RIM).div(1 - RIM)), 1.35))));
  const pQ = varying(vec4(cos(u.mul(TAU)).mul(flat), sin(u.mul(TAU)).mul(flat), v, m.g), 'woodQ');
  const pS = varying(vec4(own, R, p0.y.sub(foot).div(max(H, 0.01)), u), 'woodS');
  const mist = kit.mistOf(p0, 'wood');
  const mat = kit.material('wood');
  mat.positionNode = p0;
  mat.colorNode = Fn(() => {
    const V = pAt.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const n0 = normalize(pN).toVar();
    n0.assign(n0.mul(select(dot(n0, vd).greaterThan(0), float(-1), float(1))));
    const rho = length(pQ.xy).toVar();
    const part = pQ.z.toVar();
    const isGill = S.step(STEM, part).mul(S.step(part, (GILL + RIM) / 2)).toVar();
    const isTop = S.step((GILL + RIM) / 2, part).toVar();
    const isStem = S.step(part, STEM).toVar();
    const own1 = floor(pS.x.mul(4096).add(0.5)).div(4096).toVar();
    const glow = hueOf(own1).mul(powerOf(own1)).toVar();
    const hue = mix(hueOf(fract(own1.mul(1.7).add(0.37))), glow, 0.25).toVar();
    const col = vec3(0).toVar();
    const sun = sh.env.sunC.mul(sh.env.sunI).toVar();
    // the kicks' rings run out along the gills
    const ring = (age, amp) => exp(rho.sub(age.mul(1.5)).mul(6).pow2().negate()).mul(exp(age.mul(-1.6))).mul(amp);
    const wave = ring(U.play.kick.x, U.play.kick.y).add(ring(U.play.kick.w, U.play.kick.y).mul(0.6)).mul(U.play.beat.w).toVar();

    S.If(isGill.greaterThan(0.5), () => {
      // the gills: every second one begins half way out; the light is deep between them and strongest at the stem
      const ang = S.atan(pQ.y, pQ.x).div(TAU).toVar();
      const wavy = kit.fbm(vec2(ang.mul(40), rho.mul(2.2)).add(own1.mul(50)), 2).x.sub(0.5).mul(0.6);
      const px = dist.mul(0.0013).mul(GILLS).div(max(rho.mul(pS.y).mul(TAU), 0.05)).toVar();
      const saw = (k) => abs(fract(ang.mul(k).add(wavy)).sub(0.5)).mul(2);
      const long = saw(GILLS).toVar();
      const both = saw(GILLS * 2).toVar();
      const out = sst(0.34, 0.42, rho.add(wavy.mul(0.08))).toVar();
      const blade0 = mix(long, both, out).toVar();
      const blade1 = mix(float(0.5), blade0, sst(0.55, 0.16, px.mul(out.add(1)))).toVar();
      const deep = pow(float(1).sub(blade1), 1.4).toVar();
      const skin = kit.fbm(vec2(ang.mul(90), rho.mul(9)).add(own1.mul(30)), 1).x.toVar();
      const inner = exp(rho.mul(-2.1)).mul(1.5).add(0.12).toVar();
      const edge = sst(0.8, 1, rho).toVar();
      // light through the flesh: the day above the cap, more at its thin edge, less where another cap lies over it
      const day = sun.mul(max(sh.env.sunDir.y, 0).mul(1.4).add(pow(max(dot(vd, sh.env.sunDir), 0), 4).mul(1.3)).add(0.05)).add(sh.env.zenC.mul(0.55)).add(sh.env.horC.mul(0.25)).toVar();
      const flesh = mix(vec3(0.6, 0.52, 0.42), hue, 0.8).toVar();
      const lit = glow.mul(inner.add(0.12).add(wave.mul(1.5))).mul(deep.mul(2.1).add(0.14)).toVar();
      lit.addAssign(flesh.mul(day).mul(edge.mul(0.75).add(0.2)).mul(blade1.mul(0.55).add(0.35)).mul(skin.mul(0.7).add(0.55)).mul(A.day));
      // the folds' own shade, and what the ground throws back
      lit.addAssign(flesh.mul(sh.env.ambC.mul(0.5).add(glow.mul(0.05))).mul(blade1.mul(0.8).add(0.2)));
      col.assign(lit);
    }).Else(() => {
      const ang = pS.w.toVar();
      const long = kit.fbm(vec2(ang.mul(38), pS.z.mul(5).add(own1.mul(40))), 3).toVar();
      const near = sst(70, 12, dist).toVar();
      const round = normalize(vec3(n0.z, 0.001, n0.x.negate())).toVar();
      // three skins: warts on a smooth one, rings of another shade, scales that lie outward
      const skinOf = fract(own1.mul(5.3)).toVar();
      const wart = float(0).toVar();
      S.If(isTop.greaterThan(0.5), () => {
        S.If(skinOf.lessThan(0.4), () => { wart.assign(sst(0.76, 0.85, kit.puff(pQ.xy.mul(4.4).add(own1.mul(30))).x).mul(sst(0.97, 0.8, rho))); })
          .ElseIf(skinOf.lessThan(0.7), () => { wart.assign(sst(0.35, 0.65, sin(rho.mul(26).add(long.x.mul(3))).mul(0.5).add(0.5)).mul(0.5)); })
          .Else(() => { wart.assign(sst(0.5, 0.62, kit.fbm(vec2(ang.mul(60), rho.mul(11)), 2).x).mul(sst(0.05, 0.6, rho)).mul(0.6)); });
      });
      const n = normalize(n0.add(round.mul(long.y.mul(0.34).mul(isStem).mul(near))).add(vec3(long.y, 0, long.z).mul(0.1).mul(isTop))).toVar();
      const up = pS.z.toVar();
      const bark = mix(vec3(0.62, 0.56, 0.47), hue.mul(0.7).add(0.05), 0.3).mul(long.x.mul(1.1).add(0.3)).mul(mix(float(0.45), float(1), sst(0, 0.25, up)));
      const cap = mix(hue.mul(mix(float(0.3), float(0.75), rho)), mix(vec3(0.72, 0.67, 0.58), glow, select(skinOf.lessThan(0.4), float(0), float(0.55))), wart).mul(long.x.mul(0.5).add(0.72));
      const alb = mix(cap, bark, isStem).toVar();
      // the cap's light runs down the stem, and the small ones at its foot light it from below
      const above = glow.mul(exp(float(0.94).sub(up).mul(3.6).negate()).mul(0.85).add(wave.mul(0.2)).add(0.035)).mul(isStem);
      const rimK = isTop.mul(sst(0.82, 1, rho));
      const back = pow(max(dot(vd, sh.env.sunDir), 0), 3);
      const lit = kit.light({
        p: pAt, n, vd, alb, rough: mix(float(0.3), float(0.8), isStem), ao: mix(float(1), sst(0, 0.5, up).mul(0.45).add(0.3), isStem), gloss: isTop.mul(0.45),
        thru: hue.mul(sun).mul(back.mul(1.4).add(0.12)).mul(rimK.mul(1.1).add(isTop.mul(0.12))), emit: alb.add(0.04).mul(above).mul(long.x.mul(0.6).add(0.7)).mul(1.6).add(glow.mul(rimK).mul(0.35)),
      }).toVar();
      col.assign(lit.mul(A.day.mul(0.6).add(0.4)));
    });
    return finish(col, pAt, V, dist, mist);
  })();

  const lines = (nu, parts) => {
    const vs = [];
    for (const [a, b, n] of parts) {
      if (Array.isArray(n)) vs.push(...n.map((s) => a + (b - a) * s));
      else for (let i = 0; i < n; i++) vs.push(a + ((b - a) * i) / n);
    }
    vs.push(1);
    return kit.grid(kit.spread(nu, 0, 1), Float32Array.from(vs));
  };
  const mesh = (geometry, list) => {
    const table = kit.table(geometry, 'aWood', list.length);
    list.forEach((row, i) => table.array.set(row, i * 4));
    return kit.mesh(geometry, mat, list.length);
  };
  const [near, far] = [[], []];
  for (let g = WOOD.behind; g >= -WOOD.ahead; g--) {
    for (let rank = 0; rank < RANKS.length; rank++) {
      for (const s of [-1, 1]) (rank === 0 && g > WOOD.behind - WOOD.fine ? near : far).push([g, s, rank, 0]);
    }
  }
  const fine = mesh(lines(121, [[0, STEM, [0, 0.03, 0.07, 0.13, 0.22, 0.34, 0.48, 0.62, 0.7295, 0.7306, 0.74, 0.755, 0.775, 0.8, 0.83, 0.88, 0.94]], [STEM, GILL, 12], [GILL, RIM, 4], [RIM, 1, 9]]), near);
  const plain = mesh(lines(45, [[0, STEM, [0, 0.07, 0.24, 0.5, 0.7295, 0.7306, 0.75, 0.79, 0.88]], [STEM, GILL, 7], [GILL, RIM, 2], [RIM, 1, 6]]), far);

  // what falls from the gills: spores that sink through the light
  const spore = (i, k) => kit.lib.h11(i.mul(2.17).add(k * 13.1 + 1.9));
  const SPORES = 240;
  const wrapped = (i, k, span) => { const h = spore(i, k).mul(span); return floor(U.cam.z.sub(h).add(10).div(span)).mul(span).add(h); };
  const dust = kit.cards('spores', SPORES, (i) => {
    const z = wrapped(i, 1, 110).toVar();
    const fall = fract(spore(i, 2).sub(U.t.mul(spore(i, 3).mul(0.016).add(0.014)))).toVar();
    const x = spore(i, 4).sub(0.5).mul(2).toVar();
    return vec3(kit.line(z).add(x.mul(abs(x)).mul(34)).add(sin(U.t.mul(0.5).add(i)).mul(0.9)), fall.mul(26).add(0.6), z.add(cos(U.t.mul(0.4).add(i.mul(1.7))).mul(0.8)));
  }, (i) => spore(i, 5).mul(spore(i, 5)).mul(0.13).add(0.035).mul(grow(['caps'], spore(i, 6), U.cam.z)), (i, q, dist) => {
    const c = hueOf(spore(i, 7)).mul(powerOf(spore(i, 7)));
    return vec4(c.mul(kit.disc(q)).mul(1.5).mul(sst(1.2, 5, dist)).mul(sst(100, 40, dist)), 1);
  }, { order: 28 });

  return {
    objects: of(['caps'], fine, plain, dust),
    /** The great caps' light on the ground at `p` (rgb): of the first rank, both sides. */
    light: Fn(([p]) => {
      const sum = vec3(0).toVar();
      const g = floor(p.z.div(WOOD.slot)).toVar();
      for (const s of [-1, 1]) {
        for (const k of [-1, 0, 1]) {
          const c = standing(g.add(k), float(s), float(0));
          const o = lat(c.id, float(605));
          const e = vec2(p.x.sub(kit.line(c.z)).sub(c.d), p.z.sub(c.z)).toVar();
          sum.addAssign(hueOf(o).mul(powerOf(o)).mul(c.g).mul(exp(dot(e, e).div(c.cap.mul(c.cap)).mul(-1.1))));
        }
      }
      return sum.mul(1.5);
    }),
  };
}
