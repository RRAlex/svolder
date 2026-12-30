/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The giant garden's grass (./garden.js): blades like trees, broad leaves on their stems, seed heads as large as houses, dew, and the small
// mushrooms of the lane's edge, which the wood of great ones has too.

import { CLEAR } from './garden-plan.js';
import { lensOf } from './garden-seeds.js';
import { unitOf } from './kit.js';

export const CELL = 6.4;
export const PER = 3;
const SPROUTS = 9;
const AHEAD = 34;
const BEHIND = 4;
const WIDE = 13;

/** `{ objects, blade, loose }`: what of it the visit's builds need. */
export function grassOf(kit, P, field) {
  const {
    S, T, U, sh, sst: sstN,
  } = kit;
  const {
    Fn, float, vec2, vec3, attribute, positionGeometry, varying, mix, max, min, sin, cos, pow, sqrt, exp, dot, length, floor, abs, fract, cross, cameraPosition, 
  } = S;
  const normalize = unitOf(S);
  const {
    lat, G, wind, grow, shroom, SLOT, capGlow, has, patch, finish, of, A, live,
  } = field;
  const tall = live.grown.mul(P.tall);
  const lens = lensOf(kit, finish);
  // the grass
  const high = [];
  if (has('grass')) for (let iz = -AHEAD; iz < BEHIND; iz++) for (let ix = -WIDE; ix < WIDE; ix++) for (let j = 0; j < PER; j++) high.push([ix, iz, j, 0]);
  // the low growth of the open lane: many small blades, near the flight only
  const short = [];
  if (has('grass') || has('caps')) for (let iz = -13; iz < 3; iz++) for (let ix = -4; ix < 4; ix++) for (let j = 0; j < SPROUTS; j++) short.push([ix, iz, 100 + j, 0]);
  /** The blades of the table `rows`, the near ones first; `parts` how many pieces one is long. */
  const stand = (rows, parts, mat) => {
    const strip = kit.grid(Float32Array.from([-1, -0.45, 0, 0.45, 1]), kit.spread(parts, 0, 1, 1));
    rows.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
    const cells = kit.table(strip, 'aBlade', rows.length);
    rows.forEach((o, i) => cells.array.set(o, 4 * i));
    return kit.mesh(strip, mat, rows.length);
  };
  /** A place on a blade: `t` up it (0-1), `q` across it (-1 to 1); `(its place, its half-width)`. */
  const blade = Fn(([ix, iz, j, t, q]) => {
    const id = ix.mul(7).add(j).toVar();
    const a = lat(id, iz).toVar();
    const b = lat(id.add(3001), iz).toVar();
    const c = lat(id.add(6007), iz).toVar();
    const e = lat(id.add(9001), iz).toVar();
    const d0 = ix.add(a).mul(CELL).toVar();
    const sgn = S.select(d0.lessThan(0), float(-1), float(1)).toVar();
    const low = j.greaterThan(50);
    const d = S.select(low, d0, d0.add(sgn.mul(CLEAR))).toVar();
    const z = iz.add(b).mul(CELL).toVar();
    const grown = grow(['grass'], b, z).toVar();
    const h = S.select(low, c.mul(c).mul(1.9).add(0.55).mul(grow(['grass', 'caps'], b, z)), c.mul(17).add(17).mul(sstN(10, 62, abs(d)).mul(0.75).add(1)).mul(tall).mul(grown)).toVar();
    // which way it leans: any way but far into the flight's own air
    const w = c.mul(40).toVar();
    const across = sin(w).toVar();
    across.assign(S.select(across.mul(sgn).lessThan(0), across.mul(0.32), across));
    const along = cos(w);
    const lean = e.mul(0.5).add(0.16).toVar();
    const push = wind(d, z, t).toVar();
    const t2 = t.mul(t).toVar();
    const droop = lean.mul(lean).mul(0.75).toVar();
    const fold = S.select(low, float(0), field.fold(d.add(across.mul(lean).mul(h)), h)).toVar();
    const p = vec3(
      kit.line(z).add(d).add(across.mul(lean).mul(h).mul(t2)).add(push.mul(h).mul(t2).mul(0.5)).sub(sgn.mul(fold).mul(t2).mul(t)),
      G(d, z).sub(S.select(low, 0.1, 0.7)).add(h.mul(t.sub(droop.mul(t2).mul(t)))).sub(fold.mul(fold).div(h.mul(3).add(1)).mul(t2).mul(t2)),
      z.add(along.mul(lean).mul(h).mul(t2)).add(push.mul(h).mul(t2).mul(0.35)),
    ).toVar();
    const wide = a.mul(0.75).add(0.5).mul(pow(max(float(1).sub(t), 0), 0.55)).mul(sstN(-0.35, 0.3, t)).mul(S.select(low, float(0.17), h.mul(0.014).add(0.62).mul(sstN(0, 0.6, grown)))).toVar();
    // the blade is folded along its rib and turned about its own stem
    const face = w.mul(2.7).add(t.mul(e.sub(0.5)).mul(2.4)).toVar();
    const dir = vec3(cos(face), 0, sin(face));
    const back = vec3(sin(face).negate(), 0.25, cos(face));
    return p.add(dir.mul(wide).mul(q)).add(back.mul(wide).mul(abs(q)).mul(0.5));
  });
  /** Whether a blade's foot is under a mushroom's cap: it does not grow there. */
  const shaded = Fn(([ix, iz, j]) => {
    const id = ix.mul(7).add(j).toVar();
    const d0 = ix.add(lat(id, iz)).mul(CELL).toVar();
    const s = S.select(d0.lessThan(0), float(-1), float(1)).toVar();
    const d = S.select(j.greaterThan(50), d0, d0.add(s.mul(CLEAR))).toVar();
    const z = iz.add(lat(id.add(3001), iz)).mul(CELL).toVar();
    const under = float(0).toVar();
    for (const k of [-1, 0, 1]) {
      const c = shroom(floor(z.div(SLOT)).add(k), s).toVar();
      const v = vec2(d.sub(c.x), z.sub(c.y)).toVar();
      under.assign(max(under, S.step(dot(v, v), c.z.mul(c.z).mul(0.62))));
    }
    return under;
  });
  const bm = kit.material('grass');
  const bl = attribute('aBlade', 'vec4');
  const iz = bl.y.add(floor(U.cam.z.div(CELL)));
  const q = positionGeometry.x;
  const t = positionGeometry.y;
  const b0 = blade(bl.x, iz, bl.z, t, q).sub(vec3(0, shaded(bl.x, iz, bl.z).mul(400), 0));
  const ba = varying(b0, 'bAt');
  const bN = varying(Fn(() => {
    const u1 = blade(bl.x, iz, bl.z, min(t.add(0.04), 0.99), q);
    const u0 = blade(bl.x, iz, bl.z, max(t.sub(0.04), 0), q);
    const tt = min(t, 0.96);
    return normalize(cross(u1.sub(u0), blade(bl.x, iz, bl.z, tt, min(q.add(0.4), 1)).sub(blade(bl.x, iz, bl.z, tt, max(q.sub(0.4), -1)))));
  })(), 'bN');
  const bq = varying(S.vec4(q, t, lat(bl.x.mul(7).add(bl.z).add(12007), iz), lat(bl.x.mul(7).add(bl.z).add(15013), iz)), 'bQ');
  const bMist = kit.mistOf(b0, 'b');
  const bTurned = varying(patch(bl.x.mul(CELL), iz.mul(CELL)), 'bTurned');
  /** Light and colour of a leaf: `vein` its ribs' slope and shade, `tone` 0-1 its own shade, `age` how dry. */
  const leafLight = ({ at, n0, vd, dist, V, vein, across, tone, age, shade, mist, turned }) => {
    const facing = dot(n0, vd).toVar();
    const n = normalize(S.select(facing.greaterThan(0), n0.negate(), n0)).toVar();
    n.assign(normalize(n.add(across.mul(vein.x))));
    const green = mix(sh.env.grassC.mul(1.1), sh.env.grassC.mul(0.7).add(kit.u.colA.mul(0.16)), tone).toVar();
    green.assign(mix(green, mix(kit.u.colB, kit.u.colAccent, tone).mul(0.42).add(vec3(0.05, 0.03, 0)), age));
    const mottled = kit.fbm(at.xz.mul(0.9).add(at.y.mul(0.7)), 3).toVar();
    const alb = green.mul(mottled.x.mul(0.55).add(0.72)).mul(vein.y).toVar();
    const L = sh.env.sunDir;
    const behind = max(dot(n, L).negate(), 0);
    const toward = pow(max(dot(vd, L), 0), 3);
    const clear = alb.mul(alb.add(0.32)).mul(2.6).mul(sh.env.sunC).mul(sh.env.sunI).mul(behind.mul(0.85).add(toward.mul(0.9)).add(0.12)).mul(shade);
    const col = kit.light({
      p: at, n, vd, alb: alb.mul(0.85), rough: mottled.x.mul(0.25).add(0.3), f0: float(0.04), ao: shade, gloss: float(0.5), thru: clear.add(alb.mul(sh.env.zenC.add(sh.env.horC)).mul(0.22).mul(shade)),
    });
    return finish(col, at, V, dist, mist, turned);
  };
  bm.positionNode = b0;
  bm.colorNode = Fn(() => {
    const V = ba.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const near = sstN(58, 12, dist).toVar();
    const rib = sin(bq.x.mul(21)).toVar();
    const mid = sstN(0.1, 0.03, abs(bq.x)).toVar();
    const flute = cos(bq.x.mul(21)).mul(0.2).mul(near).mul(near);
    const across = normalize(vec3(bN.z, 0.001, bN.x.negate()));
    const y = ba.y;
    const shade = max(sstN(-3, 26, y).mul(0.85).add(0.15), sstN(CLEAR + 1, CLEAR - 3, abs(ba.x.sub(kit.line(ba.z)))).mul(0.55)).mul(sstN(0, 0.35, abs(bq.x)).mul(0.25).add(0.75));
    const dry = S.saturate(sstN(0.82 - 0.2 * P.dry, 1, bq.z).add(sstN(0.8, 1, bq.y).mul(bq.w).mul(0.6)));
    return leafLight({
      at: ba, n0: normalize(bN), vd, dist, V, vein: vec2(flute, rib.mul(0.1).mul(near).add(0.98).add(mid.mul(0.4))), across, tone: bq.w, age: dry, shade, mist: bMist, turned: bTurned,
    });
  })();
  const blades = high.length ? of(['grass'], stand(high, 13, bm)) : [];
  const sprouts = short.length ? of(['grass', 'caps'], stand(short, 13, bm)) : [];

  // broad leaves on their stems, a cup of ribs between a notched outline
  const LEAVES = 72;
  const REACH = 210;
  const pad = kit.grid(kit.spread(13, -1, 1), kit.spread(15, 0, 1));
  const own = (i, n) => kit.lib.h11(i.mul(3.17).add(n * 11.3 + 1.7));
  const along = (i, n, span) => {
    const h = own(i, n).mul(span);
    return floor(U.cam.z.sub(h).add(24).div(span)).mul(span).add(h);
  };
  const leafAt = Fn(([i, u0, v0]) => {
    const z = along(i, 1, REACH).toVar();
    const sgn = S.select(own(i, 2).lessThan(0.5), float(-1), float(1)).toVar();
    const d = sgn.mul(own(i, 3).mul(46).add(17)).toVar();
    const h = own(i, 4).mul(17).add(8).add(abs(d).mul(0.18)).toVar();
    const grown = grow(['grass'], own(i, 9), z).toVar();
    const size = own(i, 5).mul(6).add(5).mul(max(grown, 0.001)).toVar();
    const turn = own(i, 6).mul(6.283).toVar();
    const nod = wind(d, z, float(1)).toVar();
    // the outline: a heart, notched along its edge
    const wide = sin(pow(v0, 0.62).mul(Math.PI)).mul(sin(v0.mul(40)).mul(0.035).add(1)).toVar();
    const x = u0.mul(wide).mul(0.62).toVar();
    const y = v0.sub(0.12).sub(abs(u0).mul(0.14).mul(sstN(0.3, 0, v0))).toVar();
    const cup = x.mul(x).mul(0.75).sub(y.mul(y).mul(0.42)).add(sin(v0.mul(26).add(abs(u0).mul(5))).mul(0.018)).add(nod.mul(y).mul(0.8)).toVar();
    const cx = cos(turn);
    const sx = sin(turn);
    const tip = own(i, 7).mul(0.5).add(0.1);
    const yy = cup.sub(y.mul(tip)).toVar();
    return vec3(kit.line(z).add(d).add(x.mul(cx).sub(y.mul(sx)).mul(size)).add(nod.mul(8)), G(d, z).add(h.mul(grown)).add(yy.mul(size)), z.add(x.mul(sx).add(y.mul(cx)).mul(size)).add(nod.mul(5)));
  });
  const lm = kit.material('leaf');
  const li = float(S.instanceIndex);
  const l0 = leafAt(li, q, t);
  const la = varying(l0, 'lAt');
  const lN = varying(kit.normalOf((a, b) => leafAt(li, a, b), S.clamp(q, -0.93, 0.93), S.clamp(t, 0.06, 0.94), float(0.05), float(0.05)), 'lN');
  const lq = varying(vec3(q, t, own(li, 8)), 'lQ');
  lm.positionNode = l0;
  const lMist = kit.mistOf(l0, 'l');
  lm.colorNode = Fn(() => {
    const V = la.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const near = sstN(120, 20, dist).toVar();
    const main = sstN(0.045, 0.012, abs(lq.x));
    // side ribs sweep up from the middle one, small ones net the space between
    const s = lq.y.sub(abs(lq.x).mul(0.3)).mul(11).toVar();
    const f = fract(s).sub(0.5).toVar();
    const ribs = sstN(0.12, 0.02, abs(f));
    const net = kit.fbm(vec2(lq.x.mul(26), lq.y.mul(34)), 2).x;
    const cells = sstN(0.1, 0, abs(net.sub(0.5))).mul(0.4).mul(near);
    const lines = max(max(main, ribs.mul(0.75)), cells).toVar();
    const across = normalize(vec3(lN.z, 0.001, lN.x.negate()));
    const holes = kit.fbm(vec2(lq.x.mul(3.4).add(lq.z.mul(30)), lq.y.mul(4.2)), 3).x.toVar();
    const eaten = sstN(0.68, 0.71, holes);
    S.Discard(eaten.greaterThan(0.5).and(lq.z.greaterThan(0.45)));
    const burnt = sstN(0.6, 0.69, holes).mul(S.step(0.45, lq.z));
    const shade = sstN(-4, 20, la.y).mul(0.7).add(0.3);
    return leafLight({
      at: la, n0: normalize(lN), vd, dist, V, vein: vec2(f.sign().mul(ribs).mul(0.35), lines.mul(0.55).add(0.8).sub(burnt.mul(0.5))), across, tone: lq.z, age: S.saturate(burnt.add(sstN(0.75, 1, abs(lq.x)).mul(0.25))), shade, mist: lMist, turned: float(0),
    });
  })();
  const leaves = kit.mesh(pad, lm, LEAVES);

  // seed heads: a globe of parachutes on a hollow stem, light all through it
  const HEADS = 9;
  const SEEDS = 130;
  const SPAN = 260;
  const headAt = (i) => {
    const z = along(i, 21, SPAN).toVar();
    const sgn = S.select(own(i, 22).lessThan(0.5), float(-1), float(1));
    const d = sgn.mul(own(i, 23).mul(34).add(20)).toVar();
    const nod = wind(d, z, float(1.2)).toVar();
    const grown = grow(['grass'], own(i, 26), z).toVar();
    const h = own(i, 24).mul(13).add(27).mul(grown).toVar();
    // in a build the near ones nod in under the roof the grass makes, and hang beside the way like lanterns
    const nods = A.fold.mul(sstN(50, 30, abs(d))).toVar();
    const inward = sgn.mul(abs(d).sub(own(i, 29).mul(5).add(9.2))).mul(nods).toVar();
    const sinks = max(h.sub(own(i, 30).mul(6).add(12)), 0).mul(nods).toVar();
    return { d, z, h, nod, grown, inward, sinks, top: vec3(kit.line(z).add(d).sub(inward).add(nod.mul(20)), G(d, z).add(h).sub(sinks), z.add(nod.mul(12))), size: own(i, 25).mul(2.6).add(5.2).mul(grown) };
  };
  const onGlobe = (j) => {
    const y = float(1).sub(j.add(0.5).mul(2 / SEEDS)).toVar();
    const w = j.mul(2.39996).toVar();
    const r = sqrt(max(float(1).sub(y.mul(y)), 0));
    return vec3(cos(w).mul(r), y, sin(w).mul(r));
  };
  const tuftLight = (qv, dist, at, k2) => {
    const r = length(qv).toVar();
    const w = S.atan(qv.y, qv.x);
    const wob = kit.lib.h11(floor(w.mul(3.5014).add(11)).add(floor(k2.mul(97)).mul(23))).toVar();
    const rays = pow(abs(sin(w.mul(17).add(k2.mul(20)))), 5).mul(wob.mul(0.75).add(0.35)).mul(sstN(110, 30, dist)).add(sstN(30, 110, dist).mul(0.32));
    const hair = rays.mul(sstN(wob.mul(0.35).add(0.65), wob.mul(0.35).add(0.3), r)).mul(sstN(0, 0.3, r)).add(sstN(0.16, 0.04, r));
    const vd = normalize(at.sub(cameraPosition));
    const back = pow(max(dot(vd, sh.env.sunDir), 0), 5).mul(2.2).add(0.4);
    return S.vec4(sh.env.sunC.mul(sh.env.sunI).mul(back).mul(0.55).add(sh.env.horC.mul(0.4)).add(kit.u.colA.mul(0.05)), hair.mul(0.36).mul(sstN(250, 130, dist)));
  };
  // (in a drop they have left their heads, all but a few)
  const stays = (i) => S.step(A.gone, own(i, 27).mul(0.94).add(0.03));
  /** What a head glows in as a build goes on. */
  const headHue = (h) => S.select(own(h, 28).lessThan(0.4), kit.u.colAccent, S.select(own(h, 28).lessThan(0.7), kit.u.colA, kit.u.colB)).add(0.06);
  const heads = kit.cards('seeds', HEADS * SEEDS, (i) => {
    const h = headAt(floor(i.div(SEEDS)));
    const j = i.mod(SEEDS);
    return h.top.add(onGlobe(j).mul(h.size));
  }, (i) => { const h = floor(i.div(SEEDS)); return own(h, 25).mul(0.75).add(1.5).mul(grow(['grass'], own(h, 26), along(h, 21, SPAN))).mul(A.glow.sub(1).mul(0.24).add(1)).mul(stays(i)); }, (i, qv, dist, at) => { const c = tuftLight(qv, dist, at, fract(i.mul(0.37))); return S.vec4(c.xyz.mul(mix(vec3(1), headHue(floor(i.div(SEEDS))).mul(1.6), A.glow.sub(1).max(0).mul(0.5).min(0.75))).add(headHue(floor(i.div(SEEDS))).mul(A.glow.sub(1).max(0)).mul(0.19)), c.w); }, { additive: false, order: 26 });
  const stemG = kit.grid(kit.spread(9, 0, 1), kit.spread(12, 0, 1));
  const sm = kit.material('stem');
  const s0 = Fn(() => {
    const h = headAt(li);
    const y = t.toVar();
    const w = q.mul(Math.PI * 2);
    const r = mix(float(0.62), float(0.42), y).mul(sstN(0, 0.2, h.grown)).add(sstN(0.955, 1, y).mul(0.9).mul(sqrt(max(float(1).sub(sstN(0.975, 1, y).mul(1.05)), 0.0001))));
    const bend = y.mul(y);
    return vec3(kit.line(h.z).add(h.d).sub(h.inward.mul(bend)).add(h.nod.mul(20).mul(bend)).add(cos(w).mul(r)), G(h.d, h.z).sub(1).add(h.h.add(1.4).mul(y)).sub(h.sinks.mul(bend.mul(bend))), h.z.add(h.nod.mul(12).mul(bend)).add(sin(w).mul(r)));
  })();
  const sa = varying(s0, 'sAt');
  const sN = varying(vec3(cos(q.mul(Math.PI * 2)), 0.05, sin(q.mul(Math.PI * 2))), 'sN');
  sm.positionNode = s0;
  sm.colorNode = Fn(() => {
    const V = sa.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const fuzz = kit.fbm(vec2(sa.x.add(sa.z).mul(3), sa.y.mul(0.6)), 3).toVar();
    const alb = mix(sh.env.grassC, kit.u.colB.mul(0.3), sstN(20, 2, sa.y).mul(0.6)).mul(fuzz.x.mul(0.6).add(0.7));
    const n = normalize(sN.add(vec3(fuzz.y.mul(0.1), 0, fuzz.y.mul(0.1))));
    const rim = pow(float(1).sub(abs(dot(n, vd))), 3).mul(pow(max(dot(vd, sh.env.sunDir), 0), 2)).mul(1.4);
    const col = kit.light({ p: sa, n, vd, alb, rough: float(0.5), ao: sstN(-3, 22, sa.y).mul(0.8).add(0.2), gloss: float(0.25), thru: alb.mul(sh.env.sunC).mul(sh.env.sunI).mul(rim) });
    return finish(col, sa, V, dist, sh.mistI(V, dist));
  })();
  const stems = kit.mesh(stemG, sm, HEADS);

  // loose seeds, shaken off by the snare and carried by the wind
  const loose = S.uniform(0);
  const drift = kit.cards('adrift', 64, (i) => {
    const z = along(i, 31, 130).toVar();
    const w = U.t.mul(0.11).add(own(i, 32)).toVar();
    const y = own(i, 33).mul(17).add(4).add(sin(U.t.mul(0.37).add(i)).mul(1.6));
    return vec3(kit.line(z).add(fract(w).sub(0.5).mul(76)), y, z.add(sin(w.mul(9)).mul(3)));
  }, (i) => own(i, 34).mul(0.7).add(0.7).mul(grow(['grass'], own(i, 32), U.cam.z)), (i, qv, dist, at) => {
    const c = tuftLight(qv, dist, at, own(i, 35));
    return S.vec4(c.xyz, c.w.mul(0.95).mul(loose.mul(0.8).add(0.35)).mul(sstN(1.5, 6, dist)).mul(sstN(120, 70, dist)));
  }, { additive: false, order: 27 });

  // dew: a lens on a blade
  const DEW = 260;
  const ball = new T.IcosahedronGeometry(1, 2);
  const dm = kit.material('dew', { side: T.FrontSide });
  const dewAt = Fn(([i]) => {
    const jx = floor(own(i, 41).sub(0.5).mul(own(i, 42).mul(8).add(3)).mul(2)).toVar();
    const jz = floor(own(i, 43).mul(16)).toVar();
    const row = floor(U.cam.z.div(CELL).add(1).sub(jz).div(16)).mul(16).add(jz).toVar();
    const tt = own(i, 44).mul(0.62).add(0.2);
    const jj = floor(own(i, 45).mul(PER)).toVar();
    return blade(jx, row, jj, tt, own(i, 46).sub(0.5)).sub(vec3(0, shaded(jx, row, jj).mul(400), 0));
  });
  const dSize = own(li, 47).pow(3).mul(0.85).add(0.17).mul(live.dew.mul(0.6).add(0.6)).mul(grow(['grass'], own(li, 47), U.cam.z));
  const dC = dewAt(li);
  const dRel = S.positionGeometry.mul(vec3(1, 0.86, 1)).add(vec3(0, S.positionGeometry.y.mul(S.positionGeometry.y).mul(0.12), 0));
  const d0 = dC.add(dRel.mul(dSize)).add(vec3(0, dSize.mul(0.55), 0));
  const da = varying(d0, 'dAt');
  const dN = varying(S.positionGeometry, 'dN');
  dm.positionNode = d0;
  dm.colorNode = Fn(() => lens(da, dN))();
  const dew = kit.mesh(ball, dm, DEW);

  // the mushrooms: a stem, thin gills lit from inside, a cap with its warts, bent a little and never round; each big one has
  // three small ones at its foot
  const cap = new T.LatheGeometry([
    [0.15, -0.16], [0.13, 0], [0.1, 0.2], [0.088, 0.42], [0.095, 0.6], [0.13, 0.7], [0.24, 0.735], [0.38, 0.72], [0.52, 0.67], [0.61, 0.605], [0.64, 0.6], [0.645, 0.64], [0.615, 0.73], [0.54, 0.83], [0.42, 0.915], [0.28, 0.97], [0.13, 0.995], [0.0001, 1],
  ].map(([x, y]) => new T.Vector2(x, y)), 36);
  const cm = kit.material('caps');
  const group = floor(li.div(8));
  const j4 = li.mod(4).toVar();
  const cs = S.select(li.mod(8).lessThan(3.5), float(-1), float(1)).toVar();
  const cn = floor(U.cam.z.div(SLOT)).add(1).sub(group).toVar();
  const big0 = shroom(cn, cs).toVar();
  const o1 = lat(cn.mul(8).add(j4).add(cs), float(505)).toVar();
  const o2 = lat(cn.mul(8).add(j4).add(cs), float(506)).toVar();
  const kid = S.select(j4.greaterThan(0.5), float(1), float(0)).toVar();
  const cSize = big0.z.mul(mix(float(1), o1.mul(0.2).add(0.14), kid)).mul(grow(['grass', 'caps'], big0.w, big0.y)).toVar();
  const an = o2.mul(Math.PI * 2);
  const cd = max(abs(big0.x.add(cos(an).mul(big0.z).mul(0.62).mul(kid))), cSize.mul(0.64).add(8.8)).mul(cs).toVar();
  const cz = big0.y.add(sin(an).mul(big0.z).mul(0.7).mul(kid)).toVar();
  const lp = S.positionGeometry;
  const turnA = S.atan(lp.z, lp.x);
  const round = sin(turnA.mul(2).add(o1.mul(9))).mul(0.07).add(sin(turnA.mul(5).add(o2.mul(9))).mul(0.03)).mul(sstN(0.55, 0.7, lp.y)).add(1);
  const sag = sin(turnA.mul(3).add(o2.mul(6))).mul(0.045).mul(sstN(0.2, 0.62, length(lp.xz)));
  const bow = lp.y.mul(lp.y).mul(0.16);
  const c0 = vec3(kit.line(cz).add(cd), G(cd, cz), cz).add(vec3(lp.x.mul(round).add(cos(an).mul(bow)), lp.y.add(sag), lp.z.mul(round).add(sin(an).mul(bow))).mul(cSize)).toVar();
  const ca = varying(c0, 'xAt');
  const cN = varying(S.normalGeometry, 'xN');
  const cq = varying(vec3(lp.y, length(lp.xz), big0.w), 'xQ');
  const cp = varying(lp.xz, 'xP');
  cm.positionNode = c0;
  cm.colorNode = Fn(() => {
    const V = ca.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const n0 = normalize(cN).toVar();
    const top = sstN(0.05, 0.3, n0.y).mul(sstN(0.6, 0.66, cq.x)).toVar();
    const gill = sstN(-0.15, -0.45, n0.y).mul(sstN(0.6, 0.66, cq.x)).toVar();
    const ang = S.atan(cp.y, cp.x).toVar();
    const line = sin(ang.mul(62)).toVar();
    const skin = kit.fbm(vec2(ang.mul(5), cq.y.mul(9)), 3).toVar();
    const spot = kit.puff(cp.mul(5.2).add(cq.z.mul(30))).toVar();
    const wart = sstN(0.74, 0.84, spot.x).mul(top).mul(sstN(0.63, 0.5, cq.y)).toVar();
    const n = normalize(n0.add(vec3(skin.y, 0, skin.z).mul(0.12)).sub(vec3(spot.y, 0, spot.z).mul(wart).mul(0.35)).add(vec3(cos(ang), 0, sin(ang)).mul(line.mul(gill).mul(0.2)))).toVar();
    const flesh = mix(vec3(0.5, 0.45, 0.38), kit.u.colA.mul(0.6), 0.25);
    const hue = mix(kit.u.colAccent, kit.u.colB, cq.z.mul(0.7)).mul(mix(kit.u.colAccent, vec3(1), 0.35)).mul(mix(float(0.62), float(0.2), cq.y.mul(1.4))).toVar();
    const alb = mix(mix(flesh.mul(skin.x.mul(0.5).add(0.5)), hue.mul(skin.x.mul(0.5).add(0.72)), top), vec3(0.75, 0.7, 0.62), wart).toVar();
    const g = capGlow(cq.z).toVar();
    const inner = sstN(0.66, 0.1, cq.y);
    const emit = g.mul(gill).mul(line.mul(0.22).add(0.6)).mul(inner.mul(0.9).add(0.35))
      .add(g.mul(alb).mul(sstN(0.05, 0.6, cq.x).mul(float(1).sub(top)).mul(float(1).sub(gill))).mul(1.3)).toVar();
    // the sun comes through the cap where it is behind it, most at the thin edge
    const thru = hue.add(0.04).mul(sh.env.sunC).mul(sh.env.sunI).mul(pow(max(dot(vd, sh.env.sunDir), 0), 3)).mul(top.add(gill)).mul(sstN(0.2, 0.62, cq.y).mul(1.6).add(0.3));
    const col = kit.light({
      p: ca, n, vd, alb, rough: mix(float(0.75), float(0.24), top.mul(float(1).sub(wart))), ao: sstN(-0.1, 0.3, cq.x).mul(0.7).add(0.3), gloss: top.mul(0.7), thru, emit: emit.add(g.mul(top).mul(sstN(0.55, 0.66, cq.y)).mul(0.5)),
    });
    return finish(col, ca, V, dist, sh.mistI(V, dist));
  })();
  const caps = kit.mesh(cap, cm, 80);


  return {
    objects: [...blades, ...sprouts, ...of(['grass', 'caps'], caps), ...(has('grass') ? of(['grass'], leaves, stems, dew, heads, drift) : [])], blade, loose,
  };
}
