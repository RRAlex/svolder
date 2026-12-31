/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The solid pieces of what the song puts on top (../layers/arc.js; ./arc-build.js lays them): the stones of an arch, the drums of a column, crystals, books, metal, rocks
// and drops. All are one mesh, a body of rings whose sides, ends and bevels are told by its own numbers, so a row of any of them is one draw. The light of the music sits
// in the joints between two pieces and in their cracks, and falls from there on the faces round it; everything else is lit by the scene's own sun and sky and stands in its air.
//
//   KIND                     what a piece is made of
//   PIECE                    a piece's numbers as `put` reads them, each with what it is when nothing is said
//   createPieces(ctx, { name, most, around, rings, PX, THICK, OPEN })   `most` pieces of `around` corners and `rings` rings between their ends (24 will do for a stone
//                            that is one of many; one that is looked at has more); `PX` a pixel's size a metre away, `THICK` the air of a place without a fog of its own,
//                            `OPEN` 1 in a place that has the sky's fog
//     `mesh`                 what to add to the scene
//     `begin()`, `put(p)`, `end()`   lays a frame's pieces: `p` is copied, so one object does for all of them
//     `count`                how many lie there
//   skySeen(S, env, tight, strength)   `(d)` the sky's light from the direction `d` as a smooth thing shows it, with a sun as tight and as strong as asked (./arc-threads.js too)

import { faceNormal, sstOf, turnedBy } from '../tsl/lib.js';
import { ALL, geometryOf } from '../shapes.js';

export const KIND = Object.freeze({ stone: 0, crystal: 1, metal: 2, book: 3, drop: 4, rock: 5, shell: 6, mirror: 7, glass: 8, ring: 9 }); // (a shell is half a ball of metal, its flat side down; a mirror is a ball set with small flat mirrors, a glass one of clear glass with a fire in it; a ring lies round y, `hx` wide, `hy` half as high as it is and `hz` half as thick)
/** The rows of mirrors a ball has from pole to pole. */
export const MIRRORS = 24;

/** `x`, `y`, `z` its middle, `own` its own number (0 to 1), `qx` to `qw` how it is turned; `hx`, `hy`, `hz` half its size (y runs from its foot to its top), `bevel` how wide its
 * worn edges are; `sides` 3, 4, 6, 8 or 24 (round); `tip` and `foot` how much of its length draws in to a point above and below, `tipR` how wide it still is at its top; `narrow`
 * how much of its width it loses on the way up, `wedge` how much longer it is on its +x side, `twist` how far its top is turned against its foot, `slant` how far its top is broken
 * off slantwise, `chip` how rough its outline is (metres); `r`, `g`, `b` its light; `down`, `up` how bright its ends are, `seam` its cracks, `heart` its inside (of a ball of mirrors: `heart` its lamps, `seam` the few that flash, `up` which; of glass: `heart` its fire; of a ring: `heart` the light that runs in it, `up` how far round it is, `seam` all of its groove); `dark` how
 * much light its lower end gets (1 all). */
export const PIECE = Object.freeze({
  x: 0, y: 0, z: 0, own: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 1, hy: 1, hz: 1, bevel: 0.1, sides: 4, tip: 0, foot: 0, tipR: 0.04, narrow: 0, wedge: 0, twist: 0, slant: 0, chip: 0,
  kind: 0, r: 0, g: 0, b: 0, down: 0, up: 0, seam: 0, heart: 0, dark: 1,
});
const FLOATS = 32;

/** The sky as a smooth thing shows it: the horizon's band, the zenith, the sun's glow. */
export const skySeen = (S, env, tight, strength) => (d) => S.mix(env.horC, env.zenC, S.saturate(S.abs(d.y).mul(1.6))).add(env.horC.mul(S.exp(S.abs(d.y).mul(-9))).mul(0.6)).add(env.sunC.mul(env.sunI).mul(S.pow(S.max(S.dot(d, env.sunDir), 0), tight)).mul(strength));

/** The rings of a body from its foot to its top: how far up between the two ends, and which part of an end it is (3 the middle, 2 the rim, 1 where its side begins). */
function bodyOf(T, around, rings) {
  const list = [[0, -3], [0, -2], [0, -1], ...Array.from({ length: rings }, (_, i) => [rings > 1 ? i / (rings - 1) : 0.5, 0]), [1, 1], [1, 2], [1, 3]];
  const pos = [];
  const ring = [];
  const index = [];
  list.forEach(([y, part], j) => {
    for (let i = 0; i <= around; i++) { pos.push(i, y, part); ring.push(j / (list.length - 1)); }
    if (j) for (let i = 0; i < around; i++) { const a = (j - 1) * (around + 1) + i; const b = a + around + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
  });
  return geometryOf(T, { position: pos, aRing: ring }, index, ALL);
}

export function createPieces(ctx, { name, most, around = 24, rings = 5, PX, THICK, OPEN }) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, If, float, vec2, vec3, vec4, attribute, positionGeometry, varyingProperty, mix, max, min, abs, sin, cos, exp, pow, floor, fract, dot, cross, normalize, length, cameraPosition,
  } = S;
  const sh = ctx.shading;
  const { env } = sh;
  const plain = around < 16; // (a body for what is small or far has one grain, not five)
  const still = vec3(0.5, 0, 0);
  const sst = sstOf(S);
  const geometry = bodyOf(T, around, rings);
  const table = new T.InstancedInterleavedBuffer(new Float32Array(most * FLOATS), FLOATS);
  table.setUsage(T.DynamicDrawUsage);
  const [A, Q, H, F, G, C, L, M] = ['pA', 'pQ', 'pH', 'pF', 'pG', 'pC', 'pL', 'pM'].map((word, i) => {
    geometry.setAttribute(word, new T.InterleavedBufferAttribute(table, 4, i * 4));
    return attribute(word, 'vec4');
  });
  const vP = varyingProperty('vec3', 'pcP');
  const vE = varyingProperty('vec3', 'pcE'); // the same, seen from the camera
  const vN = varyingProperty('vec3', 'pcN');
  const vL = varyingProperty('vec4', 'pcL'); // the place on it, metres from its middle; its own number
  const vH = varyingProperty('vec4', 'pcH'); // half its size; its kind, and a quarter more when it has a point
  const vU = varyingProperty('vec4', 'pcU'); // the way round it, metres; 1 on an end; 1 on an edge; how much light gets there
  const vC = varyingProperty('vec4', 'pcC'); // its light; how far from the middle of its side, metres
  const vG = varyingProperty('vec4', 'pcG'); // the light of its lower end, its upper end, its cracks, its heart
  const spin = turnedBy(S);

  /** A rock's outline: how far from its middle it reaches in the direction `d`, lumps with flat broken sides. */
  const rockAt = (d, own) => {
    const s = own.mul(57);
    const lump = lib.vn(d.mul(1.35).add(s)).mul(0.62).add(lib.vn(d.mul(3.1).add(s.mul(1.7))).mul(0.24)).add(0.52).toVar();
    // (planes that cut it, each somewhere else)
    for (const [i, x, y, z] of [[0, 0.8, 0.4, 0.45], [1, -0.7, 0.5, 0.5], [2, 0.1, -0.8, 0.59], [3, -0.35, 0.3, -0.89], [4, 0.6, -0.35, -0.72]]) {
      const c = vec3(x, y, z).add(vec3(sin(own.mul(40 + i * 11)), cos(own.mul(31 + i * 7)), sin(own.mul(23 + i * 5))).mul(0.35));
      const at = max(dot(d, normalize(c)), 0.05);
      lump.assign(min(lump, float(0.74).add(fract(own.mul(9.7 + i * 3.1)).mul(0.14)).div(at)));
    }
    return lump;
  };

  const laid = Fn(() => {
    const own = A.w;
    const kind = G.w;
    const y0 = positionGeometry.y;
    const part = positionGeometry.z;
    const end = abs(part);
    const up = S.step(0.5, part);
    const { x: hx, y: hy, z: hz } = H;
    // (a worn edge is never thinner than the picture can show)
    const worn = max(H.w, min(length(A.xyz.sub(cameraPosition)).mul(PX).mul(2.6), min(hx, hz).mul(0.3))).toVar();
    // round the body: straight sides with a worn corner between them
    const m = float(around).div(F.x);
    const i = positionGeometry.x;
    const side = floor(i.div(m).add(0.001)).toVar();
    const j = i.sub(side.mul(m)).toVar();
    const half = float(Math.PI).div(F.x);
    const s = S.tan(half).toVar();
    const bev = min(worn.div(min(hx, hz)), s.mul(0.45)).toVar();
    const corner = S.step(j, 0.5).toVar();
    const t = mix(s.negate().add(bev), s.sub(bev), S.saturate(j.sub(1).div(max(m.sub(2), 1)))).toVar();
    const rise0 = S.step(0.001, F.y);
    const fall0 = S.step(0.001, F.z);
    // how far up it is
    const lip = min(worn.div(hy.mul(2)), 0.2).toVar();
    const lo = max(F.z, lip.mul(1.6));
    const hi = float(1).sub(max(F.y, lip.mul(1.6)));
    const endLip = mix(mix(lip, F.z.mul(0.04), fall0), mix(lip, F.y.mul(0.04), rise0).oneMinus(), up);
    const v = S.select(end.lessThan(0.5), mix(lo, hi, y0), S.select(end.lessThan(1.5), endLip, up)).toVar();
    const a = side.mul(half).mul(2).add(S.select(corner.greaterThan(0.5), half.negate(), 0)).toVar();
    const out = vec2(cos(a), sin(a)).toVar();
    const across = S.select(corner.greaterThan(0.5), out.mul(float(1).div(cos(half)).sub(bev.mul(sin(half)).mul(0.55))), out.add(vec2(out.y.negate(), out.x).mul(t))).toVar();
    const wide = min(
      S.select(F.y.greaterThan(0.001), mix(float(1), F.w, S.saturate(v.sub(F.y.oneMinus()).div(max(F.y, 0.001)))), float(1)),
      S.select(F.z.greaterThan(0.001), mix(float(1), float(0.05), S.saturate(F.z.sub(v).div(max(F.z, 0.001)))), float(1)),
    ).mul(S.select(end.greaterThan(2.5), 0, S.select(end.greaterThan(1.5), mix(bev.oneMinus(), 0.85, mix(fall0, rise0, up)), 1))).mul(float(1).sub(G.x.mul(v))).toVar();
    const flatEnd = S.step(1.5, end).mul(float(1).sub(mix(fall0, rise0, up))).toVar();
    const l = vec3(across.x.mul(wide).mul(hx), v.mul(2).sub(1).mul(hy), across.y.mul(wide).mul(hz)).toVar();
    const n = mix(vec3(out.x.div(hx), 0, out.y.div(hz)), vec3(0, up.mul(2).sub(1), 0), flatEnd).toVar();
    n.assign(normalize(n));
    const per = side.add(S.select(corner.greaterThan(0.5), 0, t.div(s).mul(0.5).add(0.5))).mul(s).mul(2).mul(hx.add(hz).mul(0.5));
    const edge = max(S.select(F.x.lessThan(12), corner, 0), S.step(0.5, end).mul(S.step(end, 2.5)).mul(0.8)).toVar();
    If(kind.greaterThan(3.5), () => {
      // round ones: a drop, a rock
      const ring = attribute('aRing', 'float').mul(Math.PI).toVar();
      const turn = i.div(around).mul(Math.PI * 2).toVar();
      const at = (p, q) => vec3(sin(p).mul(cos(q)), cos(p).negate(), sin(p).mul(sin(q)));
      const d = at(ring, turn).toVar();
      const size = vec3(hx, hy, hz);
      If(kind.greaterThan(5.5).and(kind.lessThan(6.5)), () => {
        // half a ball: its flat side first, hollow in the middle, then its dome
        const part0 = ring.div(Math.PI).toVar();
        const under = S.step(part0, 0.3).toVar();
        const w = S.saturate(part0.sub(0.3).div(0.7)).mul(Math.PI / 2).toVar();
        const r = mix(cos(w), part0.div(0.3), under).toVar();
        l.assign(vec3(r.mul(cos(turn)), mix(sin(w), r.oneMinus().mul(0.3), under), r.mul(sin(turn))).mul(size));
        n.assign(mix(normalize(vec3(cos(w).mul(cos(turn)), sin(w), cos(w).mul(sin(turn)))), vec3(0, -1, 0), under));
        flatEnd.assign(under);
      }).ElseIf(kind.greaterThan(4.5).and(kind.lessThan(5.5)), () => {
        const p0 = d.mul(rockAt(d, own)).toVar();
        const t1 = normalize(cross(d, vec3(0.31, 0.2, 0.93))).toVar();
        const t2 = cross(d, t1).toVar();
        const d1 = normalize(d.add(t1.mul(0.06))).toVar();
        const d2 = normalize(d.add(t2.mul(0.06))).toVar();
        const c = cross(d1.mul(rockAt(d1, own)).sub(p0), d2.mul(rockAt(d2, own)).sub(p0)).toVar();
        n.assign(normalize(c.mul(S.sign(dot(c, d))).div(size)));
        l.assign(p0.mul(size));
      }).ElseIf(kind.greaterThan(8.5), () => {
        // a ring: a band with rounded edges, once round
        const [cx, sx] = [cos(ring.mul(2)).toVar(), sin(ring.mul(2)).toVar()];
        const soft = (v1) => S.sign(v1).mul(pow(abs(v1).add(1e-5), 0.45));
        const wide1 = hx.add(soft(cx).mul(hz)).toVar();
        l.assign(vec3(wide1.mul(cos(turn)), soft(sx).mul(hy), wide1.mul(sin(turn))));
        const [no, nu] = [S.sign(cx).mul(pow(abs(cx), 1.55)).div(hz).toVar(), S.sign(sx).mul(pow(abs(sx), 1.55)).div(hy).toVar()];
        n.assign(normalize(vec3(no.mul(cos(turn)), nu, no.mul(sin(turn)))));
      }).Else(() => { l.assign(d.mul(size)); n.assign(normalize(d.div(size))); });
      edge.assign(0);
    }).Else(() => {
      const turned = (p) => { const [co, si] = [cos(G.y.mul(v)).toVar(), sin(G.y.mul(v)).toVar()]; return vec3(p.x.mul(co).sub(p.z.mul(si)), p.y, p.x.mul(si).add(p.z.mul(co))); };
      l.assign(turned(l));
      n.assign(turned(n));
      // broken off slantwise, longer on its outer side, worn
      const lean = l.x.div(hx).mul(cos(own.mul(40))).add(l.z.div(hz).mul(sin(own.mul(40))));
      l.y.addAssign(lean.mul(v).mul(v).mul(G.z).mul(hy).add(l.y.mul(L.w).mul(l.x).div(hx)));
      If(M.x.greaterThan(0.001), () => {
        const worn = sh.nd2(vec2(l.x.add(l.z.mul(1.7)).mul(0.8).add(own.mul(90)), l.y.sub(l.z).mul(0.7).add(own.mul(37)))).x.sub(0.62);
        l.addAssign(n.mul(worn).mul(M.x));
      });
    });
    vN.assign(spin(Q, n));
    vL.assign(vec4(l.x, S.select(kind.greaterThan(5.5).and(kind.lessThan(6.5)), l.y.mul(2).sub(hy), l.y), l.z, own));
    vH.assign(vec4(hx, hy, hz, kind.add(max(rise0, fall0).mul(0.25))));
    vU.assign(S.select(kind.greaterThan(6.5).and(kind.lessThan(7.5)), Q, vec4(per, flatEnd, edge, mix(M.y, float(1), S.saturate(v.mul(1.4)))))); // (a ball has no sides: its mirrors have to know how it is turned)
    vC.assign(vec4(C.xyz, S.select(corner.greaterThan(0.5), s.negate(), t).mul(abs(out.x).mul(hz).add(abs(out.y).mul(hx)))));
    vG.assign(vec4(C.w, L.x, L.y, L.z));
    const p = A.xyz.add(spin(Q, l)).toVar();
    vP.assign(p);
    vE.assign(p.sub(cameraPosition));
    return p;
  });

  const LUMA = vec3(0.3, 0.55, 0.15);
  const seen = skySeen(S, env, 24, 0.7);
  /**
   * A ball of small flat mirrors in rows, each set a little askew. Each shows one piece of what is round it: the sky over it, the dark ground under it, and now and then one of the lamps that
   * go round the place, in the scene's colours; then it flashes. Where a mirror is too small for the picture it gives way to a smooth ball, so nothing flickers.
   */
  const mirrors = (vd, n0, px, own, c) => {
    const d = normalize(vL.xyz).toVar();
    const rows = float(MIRRORS);
    const lat = S.asin(S.clamp(d.y, -1, 1)).div(Math.PI).add(0.5).mul(rows).toVar();
    const row = floor(lat).toVar();
    const up = row.add(0.5).div(rows).sub(0.5).mul(Math.PI).toVar();
    const many = max(floor(cos(up).mul(rows).mul(2).add(0.5)), 3).toVar();
    const shift = lib.h11(row.add(own.mul(13)));
    const lon = fract(S.atan(d.z, d.x).div(Math.PI * 2).add(0.5).add(shift)).mul(many).toVar();
    const col = floor(lon).toVar();
    const luck = lib.h11(row.mul(7.13).add(col.mul(1.37)).add(own.mul(91))).toVar();
    const askew = lib.h11(luck.mul(57.3).add(col)).sub(0.5).mul(0.09).toVar();
    const [a, b] = [col.add(0.5).div(many).sub(shift).sub(0.5).mul(Math.PI * 2).add(askew.div(max(cos(up), 0.2))).toVar(), up.add(luck.sub(0.5).mul(0.08)).toVar()];
    const flat = spin(vU, vec3(cos(b).mul(cos(a)), sin(b), cos(b).mul(sin(a)))).toVar();
    // how large one is in the picture, and how far its edge is, metres
    const cell = vH.x.mul(Math.PI).div(rows).toVar();
    const nv = max(dot(n0, vd.negate()), 0.04).toVar();
    const pixel = px.div(max(nv, 0.25)).toVar();
    const whole = sst(1.4, 3, cell.div(pixel)).toVar();
    const edge = min(min(fract(lon), fract(lon).oneMinus()).mul(cos(up)).mul(rows).mul(2).div(many), min(fract(lat), fract(lat).oneMinus())).mul(cell).toVar();
    const gap = cell.mul(0.055).toVar();
    const joint = sst(gap.add(pixel.mul(0.7)), gap.mul(0.5), edge).mul(min(gap.mul(2.4).div(pixel), 1)).mul(whole).toVar();
    const n = normalize(mix(n0, flat, whole)).toVar();
    const r = S.reflect(vd, n).toVar();
    const patch = sh.nd2(vec2(r.x.mul(2.6).sub(r.z.mul(1.9)).add(own.mul(3)), r.y.mul(2.4).add(r.x.mul(0.7)))).x.toVar();
    const sky = seen(r).toVar();
    const under = env.albT.mul(0.5).add(0.12).mul(env.ambC.mul(0.5).add(env.zenC.mul(0.16))).toVar();
    const base = mix(under, mix(sky, vec3(dot(sky, LUMA)), 0.25), sst(-0.16, 0.06, r.y)).mul(sst(0.28, 0.72, patch).mul(1.15).add(0.12)).mul(mix(float(1), luck.mul(0.75).add(0.6), whole)).toVar();
    // the lamps: three in the scene's colours and the bar's own light, each on its way round
    const power = vG.w.mul(1.2).add(0.8).toVar();
    for (const [k, tint, high] of [[0, c, 0.5], [1, u.colA, 0.15], [2, u.colB, 0.75], [3, c.mul(0.35).add(0.5), -0.1]]) {
      const at = u.time.mul(0.11 + k * 0.03).add(k * 1.63).add(own.mul(6)).toVar();
      base.addAssign(tint.mul(sst(0.955, 0.988, dot(r, normalize(vec3(sin(at), high, cos(at)))))).mul(power).mul(k === 3 ? 1.5 : 2.3));
    }
    // and with every beat a few of them, others each time, catch the light at once
    base.addAssign(mix(vec3(1), c, 0.45).mul(sst(0.945, 0.95, fract(luck.add(vG.y)))).mul(vG.z).mul(whole).mul(2.6));
    return mix(base.mul(nv.mul(0.25).add(0.8)), env.zenC.mul(0.03).add(0.004), joint);
  };
  /**
   * A ball of clear glass: what is behind it stands upside down in it, coloured veils lie in it, and in its middle a small fire burns that is as large and as bright as the music's bass. The glass
   * draws it wide and parts its colours toward the rim.
   */
  const glass = (vd, n0, own, c) => {
    const nv = max(dot(n0, vd.negate()), 0.02).toVar();
    const flat = nv.mul(nv).oneMinus().toVar();
    // the way through it: in, past the middle, out on the other side
    const r = S.refract(vd, n0, 0.69).toVar();
    const half = dot(n0, r).negate().toVar();
    const mid = n0.add(r.mul(half)).toVar();
    const out = n0.add(r.mul(half.mul(2))).toVar();
    const on = S.refract(r, out.negate(), 1.45).toVar();
    const patch = sh.nd2(vec2(on.x.mul(2.2).sub(on.z.mul(1.7)).add(own.mul(3)), on.y.mul(2.6))).x.toVar();
    const lum = max(dot(c, LUMA), 0.05).toVar();
    const tint = mix(vec3(1), c.div(lum).mul(0.45), 0.35).toVar();
    const behind = mix(env.albT.mul(env.ambC).mul(0.4), seen(on), sst(-0.2, 0.1, on.y)).mul(sst(0.3, 0.7, patch).mul(0.85).add(0.1)).mul(tint).mul(mix(0.12, 0.8, sst(0.05, 0.6, nv))).toVar();
    // the veils
    const turn = u.time.mul(0.13).add(own.mul(20));
    const veil = sh.nd2(vec2(mid.x.mul(cos(turn)).add(mid.z.mul(sin(turn))).mul(2.4).add(own.mul(11)), mid.y.mul(1.5).add(patch.mul(0.6)))).x.toVar();
    const line = sst(0.09, 0.02, abs(veil.sub(0.52))).mul(sst(1, 0.5, length(mid))).toVar();
    behind.addAssign(mix(u.colA, u.colB, sst(0.3, 0.7, patch)).mul(line.mul(0.65).add(sst(0.5, 0.8, veil).mul(0.1))));
    // the fire, how far each colour of it passes from the middle
    const fire = vG.w.toVar();
    const wide = fire.mul(0.0032).add(0.002).toVar();
    const near = vec3(flat.div(1.9), flat.div(2.1), flat.div(2.36)).toVar();
    const core = exp(near.div(wide.mul(3)).negate()).toVar();
    const halo = exp(near.div(wide.mul(15)).negate()).toVar();
    behind.addAssign(mix(c, vec3(lum.mul(1.6)), 0.55).mul(core).mul(fire.mul(2.2).add(0.6)).add(c.mul(halo).mul(fire.mul(0.55).add(0.06))));
    // the sun drawn together on the far side, and the fire once more in the rim
    behind.addAssign(env.sunC.mul(env.sunI).mul(pow(max(dot(out, env.sunDir.negate()), 0), 26)).mul(0.55));
    behind.addAssign(c.mul(sst(0.3, 0.12, nv)).mul(sst(0, 0.1, nv)).mul(fire.mul(0.8).add(0.08)));
    return behind;
  };
  /** A ring of bright metal, turned on a lathe, with a groove round its outside and its inside in which the light runs: a head and what it leaves behind (`up` says how far round it is), and marks as on an instrument. */
  const hoop = (vd, n0, px, own, c, alb, rough) => {
    const l = vL.xyz;
    const round = S.atan(l.z, l.x).div(Math.PI * 2).add(0.5).toVar();
    const up = abs(l.y).div(vH.y).toVar();
    const side = sst(0.55, 0.8, up).oneMinus().toVar();
    const pixel = px.div(vH.y).toVar();
    const groove = sst(float(0.34).add(pixel), 0.26, up).toVar();
    const tick = S.step(fract(round.mul(48)), 0.16).mul(sst(0.42, 0.46, up)).mul(side).mul(sst(0.02, 0.012, px.div(vH.x))).toVar();
    const lathe = lib.h11(floor(l.y.div(vH.y).mul(9)).add(own.mul(31))).sub(0.5).mul(0.25).toVar();
    alb.assign(mix(vec3(0.055), u.colBase.mul(0.2).add(0.03), 0.5).mul(lathe.add(1)).mul(groove.mul(0.8).oneMinus()).mul(tick.mul(0.85).oneMinus()));
    rough.assign(0.24);
    const r = S.reflect(vd, n0).toVar();
    const about = sh.nd2(vec2(r.x.mul(2.8).sub(r.z.mul(2.1)).add(own.mul(3)), r.y.mul(2.2))).x.toVar();
    const shine = mix(env.albT.mul(0.12), seen(r), sst(-0.3, 0.15, r.y)).mul(sst(0.3, 0.7, about).mul(1.1).add(0.12)).mul(groove.oneMinus()).mul(tick.mul(0.7).oneMinus()).toVar();
    const back = fract(vG.y.sub(round)).toVar();
    const run = exp(back.mul(-3.2)).add(exp(back.mul(-50)).mul(1.5)).toVar();
    const lum = dot(c, LUMA).toVar();
    const hot = mix(c, vec3(lum.mul(1.5)), sst(0.05, 0, back).mul(0.7)).toVar();
    return shine.mul(1.25).add(hot.mul(groove).mul(run.mul(vG.w.mul(4.2).add(1.1)).add(vG.z.mul(1.1)).add(0.12))).add(c.mul(exp(up.mul(-2.8)).mul(run).mul(vG.w.add(0.2)).mul(0.5)));
  };
  const painted = Fn(() => {
    const V = vP.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const flat = faceNormal(S, vE).toVar();
    flat.mulAssign(S.select(dot(flat, vd).greaterThan(0), float(-1), float(1)));
    const ball = vH.w.greaterThan(6.5).toVar();
    const kind = S.select(ball, floor(vH.w.add(0.5)), S.select(vH.w.greaterThan(5.5), float(2), vH.w)).toVar();
    const U = S.select(ball, vec4(0, 0, 0, 1), vU).toVar();
    const own = vL.w;
    const l = vL.xyz;
    const near = sst(70, 8, dist).toVar();
    const px = dist.mul(PX).toVar();
    const n0 = normalize(vN).toVar();
    // (only a pointed or a round one needs its faces' own direction: a thin edge is too narrow to tell one)
    n0.mulAssign(S.select(dot(n0, flat).lessThan(-0.2).and(fract(vH.w).greaterThan(0.1).or(vH.w.greaterThan(3.5))), float(-1), float(1)));
    n0.assign(normalize(mix(n0, flat, sst(0.92, 0.82, dot(n0, flat)).mul(S.step(0.1, fract(vH.w))))).add(vec3(1e-6, 0, 0)));
    const onEnd = sst(0.5, 0.9, U.y).toVar();
    // the place on its skin, metres; a small piece has its grain as fine as a large one
    const uv = S.select(vH.w.greaterThan(3.5).and(vH.w.lessThan(5.5)), vec2(dot(l, vec3(0.8, 0.3, 0.5)), dot(l, vec3(-0.4, 0.85, 0.35))).mul(float(2.1).div(vH.x)), mix(vec2(U.x, l.y), l.xz, S.step(0.5, U.y)).mul(max(float(0.85).div(S.sqrt(vH.x.mul(vH.z))), 1))).toVar();
    const t1 = normalize(cross(vec3(0.02, 1, 0.013), n0)).toVar();
    const t2 = normalize(cross(n0, t1)).toVar();
    const c = vC.xyz.toVar();
    const lum = dot(c, LUMA).toVar();
    const hot = (k) => mix(c, c.mul(0.5).add(lum.mul(0.75)), S.saturate(k.sub(0.7).mul(0.7))).mul(k);
    const sun = env.sunC.mul(env.sunI).toVar();
    const edge = U.z;

    // what it is made of
    const alb = vec3(0.1).toVar();
    const n = n0.toVar();
    const rough = float(0.8).toVar();
    const gloss = float(0.12).toVar();
    const glow = vec3(0).toVar(); // light of its own
    const ao = U.w.toVar();
    const crack = float(0).toVar();
    const big = sh.nd2(uv.mul(plain ? 0.8 : 0.55).add(own.mul(43))).toVar();
    const mid = plain ? big : still.toVar();
    if (!plain) If(ball.not().and(kind.lessThan(0.5).or(kind.greaterThan(1.5)).or(onEnd.greaterThan(0))), () => { mid.assign(sh.nd2(uv.mul(1.9).add(vec2(big.x.mul(0.9), own.mul(71))))); });
    const fine = still.toVar();
    const close = sst(34, 8, dist).toVar();
    if (!plain) If(close.greaterThan(0.01).and(ball.not()), () => { fine.assign(sh.nd2(uv.mul(6.7).add(own.mul(29)))); });
    // how far the joint at either end is, metres, and the light that comes out of it
    const reach = float(-2.2).div(vH.y.mul(0.35).add(0.1).min(0.7)).toVar();
    const joint = exp(vH.y.sub(l.y).mul(reach)).mul(vG.y).add(exp(vH.y.add(l.y).mul(reach)).mul(vG.x)).mul(onEnd.oneMinus()).toVar();
    // (an end is broken open: the light stands in its middle, ragged)
    const hole = length(vec2(l.x.div(vH.x), l.z.div(vH.z))).toVar();
    const ends = onEnd.mul(S.select(l.y.greaterThan(0), vG.y, vG.x)).mul(sst(0.2, 0.75, mid.x.mul(0.9).add(big.x.mul(0.35)).sub(hole.mul(0.85))).mul(1.5).add(exp(hole.mul(-2.6)).mul(0.22))).toVar();

    If(kind.greaterThan(8.5), () => { glow.assign(hoop(vd, n0, px, own, c, alb, rough)); gloss.assign(1); }).ElseIf(kind.greaterThan(7.5), () => { glow.assign(glass(vd, n0, own, c)); alb.assign(vec3(0.01)); gloss.assign(0.9); rough.assign(0.06); }).ElseIf(ball, () => { glow.assign(mirrors(vd, n0, px, own, c)); alb.assign(vec3(0.01)); gloss.assign(0); }).ElseIf(kind.lessThan(0.5).or(kind.greaterThan(4.5)), () => {
      // stone: broad stains, a worn rim, cracks
      const rock = S.step(4.5, kind).toVar();
      const b = big;
      const tone = b.x.mul(0.6).add(mid.x.mul(0.35)).add(own.sub(0.5).mul(0.35)).toVar();
      alb.assign(mix(vec3(0.05, 0.047, 0.045), vec3(0.4, 0.375, 0.345), S.saturate(tone.mul(1.15).sub(0.08))).mul(mix(vec3(1), env.albT, 0.6)).mul(mix(1, 0.42, rock)));
      const wear = sst(0.35, 0.95, edge.add(fine.x.sub(0.5).mul(0.5))).toVar();
      alb.assign(mix(alb, alb.mul(1.7).add(0.03), wear.mul(0.7)));
      const grown = sst(0.56, 0.74, b.x.mul(0.5).add(mid.x.mul(0.28)).add(n0.y.mul(0.3)).add(0.08)).mul(rock.oneMinus()).toVar();
      alb.assign(mix(alb, env.grassC.mul(fine.x.mul(0.8).add(0.35)), grown.mul(0.75)));
      const deep = mix(0.18, 0.3, rock).toVar();
      n.assign(normalize(n0.sub(t1.mul(b.y.mul(deep).add(mid.y.mul(deep).mul(1.2)).add(fine.y.mul(close).mul(deep))).add(t2.mul(b.z.mul(deep).add(mid.z.mul(deep).mul(1.2)).add(fine.z.mul(close).mul(deep)))))));
      // cracks: where two broad noises meet, a hair at rest, wide open on the hit
      const q = uv.mul(0.95).add(mid.yz.mul(0.09)).add(own.mul(17)).toVar();
      const w1 = abs((plain ? big : sh.nd2(q)).x.sub(0.5)).toVar();
      const w2 = float(0.5).toVar();
      if (!plain) If(close.greaterThan(0.01), () => { w2.assign(abs(sh.nd2(q.mul(2.3).add(5.1)).x.sub(0.5)).add(close.oneMinus().mul(0.1))); });
      const open = S.saturate(vG.z).mul(0.034).add(0.01).add(px.mul(0.2)).toVar();
      crack.assign(max(sst(open, open.mul(0.35), w1), sst(open.mul(1.3), open.mul(0.4), w2).mul(sst(0.2, 0.08, w1))).mul(mix(onEnd.oneMinus(), 1, rock)));
      const round = exp(w1.mul(-15)).mul(0.36).toVar();
      alb.mulAssign(crack.mul(0.85).oneMinus());
      ao.mulAssign(mid.x.mul(0.4).add(0.72));
      glow.addAssign(hot(crack.mul(vG.z).mul(1.7)).add(c.mul(round.mul(vG.z)).mul(alb.mul(1.3).add(0.03))));
    }).ElseIf(kind.lessThan(1.5), () => {
      // crystal: the sky in its faces, and through them the planes inside it, that jump at every edge as you go by
      n.assign(normalize(flat.sub(t1.mul(big.y).add(t2.mul(big.z)).mul(0.018))));
      const r = S.refract(vd, n, 0.64).toVar();
      const deep = float(0).toVar();
      const scale = vec3(float(1).div(vH.x), float(2.4).div(vH.y.add(vH.x)), float(1).div(vH.z)).toVar();
      for (const [i, x, y, z] of [[0, 0.62, 0.55, 0.56], [1, -0.71, 0.35, 0.61], [2, 0.2, 0.9, -0.38]]) {
        const w = vec3(x, y, z).add(vec3(sin(own.mul(30 + i * 9)), 0, cos(own.mul(21 + i * 13))).mul(0.4)).toVar();
        const at = fract(dot(l.mul(scale), w).mul(0.34 + i * 0.17).add(dot(r, w).mul(0.75 + i * 0.35)).add(own.mul(7 + i))).toVar();
        deep.addAssign(at.mul(at).mul(sst(1, 0.93, at)).mul(0.5 - i * 0.08));
      }
      const face = S.saturate(dot(n, vd).negate()).toVar();
      const inner = pow(deep, 1.7).mul(2.1).add(0.03).toVar();
      const through = mix(seen(r), env.zenC.add(env.horC).mul(0.35), 0.2).toVar();
      alb.assign(vec3(0.02));
      gloss.assign(1);
      rough.assign(0.06);
      const veins = sst(0.62, 0.75, big.x).mul(0.3).toVar();
      // (its planes part the light: each sends another of the scene's colours back)
      const other = mix(u.colA, u.colB, S.step(0.5, fract(deep.mul(3.7).add(own.mul(5))))).toVar();
      const tint = mix(mix(c.div(max(lum, 0.05)).mul(0.5), other.div(max(dot(other, LUMA), 0.08)).mul(0.5), S.saturate(deep.mul(1.3)).mul(0.6)), vec3(0.6), 0.22).toVar();
      glow.addAssign(through.mul(tint).mul(inner.add(veins.mul(0.5)).add(0.07)));
      // its own light, from the middle out, brightest where it is thick
      const heart = vG.w.mul(inner.mul(1.5).add(0.16)).mul(face.mul(face).mul(0.95).add(0.12)).mul(mix(1.25, 0.6, S.saturate(l.y.div(vH.y).mul(0.5).add(0.5)))).toVar();
      glow.addAssign(hot(heart).add(hot(joint.add(ends))));
      // its edges
      const line = sst(0.72, 1, edge).mul(near.mul(0.7).add(0.3)).toVar();
      glow.addAssign(through.mul(line).mul(0.7).add(c.mul(line).mul(vG.w.mul(0.8).add(0.08))));
    }).ElseIf(kind.lessThan(2.5), () => {
      // metal: dark, brushed along its length; a channel of light runs up the middle of each side (round a shell it runs in rings)
      const round = vH.w.greaterThan(5.5).toVar();
      const brush = plain ? still : sh.nd2(vec2(uv.x.mul(9).add(own.mul(50)), uv.y.mul(0.5))).toVar();
      const tall = l.y.div(1.15).add(own).toVar();
      const ring = min(fract(tall), fract(tall).oneMinus()).mul(1.15).toVar();
      const wide = S.select(round, float(0.03), min(vH.x.add(vH.z).mul(0.035), 0.06)).toVar();
      const inset = sst(wide.mul(3), wide.mul(6), vH.y.sub(abs(l.y))).mul(onEnd.oneMinus()).mul(S.select(round, float(1), S.step(edge, 0.02))).toVar();
      const off = S.select(round, ring, abs(vC.w)).toVar();
      const groove = mix(1, sst(wide.add(px), wide.mul(1.9).add(px.mul(1.4)), off), inset).toVar();
      const plate = lib.h11(S.select(round, floor(tall), float(0)).add(own.mul(40))).toVar();
      alb.assign(mix(vec3(dot(u.colBase, vec3(0.34))), u.colBase, 0.4).mul(0.12).add(0.012).mul(plate.mul(0.7).add(0.7)).mul(mid.x.mul(0.6).add(0.7)));
      const worn = sst(0.5, 1, edge.add(mid.x.sub(0.5).mul(0.6))).toVar();
      alb.assign(mix(alb, vec3(0.26).mul(env.albT), worn.mul(0.5)).mul(groove.mul(0.8).add(0.2)));
      rough.assign(plate.mul(0.18).add(brush.x.mul(0.14)).add(mid.x.mul(0.12)).add(0.14));
      n.assign(normalize(n0.sub(t1.mul(brush.y).mul(near).mul(0.05)).sub(t1.mul(big.y).add(t2.mul(big.z)).mul(0.06))));
      // (what it mirrors has light and dark in it, as a place has)
      const back = S.reflect(vd, n).toVar();
      const about = sh.nd2(vec2(back.x.mul(3.1).sub(back.z.mul(2.3)).add(own.mul(3)), back.y.mul(2.2))).x.toVar();
      // (a worn edge mirrors all of it at once: one steady line of light)
      gloss.assign(groove.mul(mix(sst(0.32, 0.72, about).mul(1.1).add(0.08), float(0.85), sst(0, 0.3, edge))).mul(mid.x.mul(0.4).add(0.75)));
      const seam = sst(wide.add(px.mul(0.7)), wide.mul(0.45), off).mul(min(wide.div(px), 1)).mul(inset).toVar();
      crack.assign(seam);
      glow.addAssign(hot(seam.mul(vG.z).mul(1.7)).add(c.mul(exp(off.div(wide).mul(-0.55)).mul(vG.z).mul(inset).mul(0.13))));
    }).ElseIf(kind.lessThan(3.5), () => {
      // a book: its spine turned to the flight, leather with bands and lettering of gold; leaves on its other sides
      const fx = l.x.div(vH.x).toVar();
      const fz = l.z.div(vH.z).toVar();
      const spine = S.step(abs(fx), fz).toVar();
      const thick = abs(l.y).div(vH.y).toVar();
      const board = sst(0.74, 0.8, thick).toVar();
      const dye = mix(mix(u.colA, u.colB, S.step(0.4, fract(own.mul(7.3)))), u.colAccent, S.step(0.72, fract(own.mul(11.9)))).toVar();
      const leather = mix(dye, vec3(dot(dye, LUMA)), 0.3).mul(0.5).add(0.02).mul(mid.x.mul(0.5).add(fine.x.mul(0.35)).add(0.45)).mul(own.mul(0.5).add(0.7)).toVar();
      const leaf = sst(0.2, 0.7, abs(fract(l.y.mul(17)).sub(0.5)).mul(2)).mul(near).mul(0.4).toVar();
      const paper = vec3(0.62, 0.54, 0.41).mul(float(0.95).sub(leaf)).mul(mid.x.mul(0.3).add(0.75));
      const ridge = min(min(abs(abs(fx).sub(0.34)), abs(abs(fx).sub(0.72))), abs(fx).sub(2).abs()).mul(vH.x).toVar();
      const band = sst(vH.x.mul(0.03).add(px), vH.x.mul(0.014), ridge).toVar();
      const word = sst(0.5, 0.58, sh.nd2(vec2(fx.mul(24), l.y.div(vH.y).mul(2.6).add(own.mul(60)))).x).mul(sst(0.26, 0.24, abs(fx))).mul(sst(0.5, 0.42, abs(thick.sub(0.05)))).mul(sst(0.05, 0.1, abs(abs(l.y.div(vH.y)).sub(0.12)))).toVar();
      const gold = max(band, word).mul(spine).toVar();
      alb.assign(mix(paper, leather, max(spine, board)));
      alb.assign(mix(alb, vec3(0.62, 0.43, 0.16), gold.mul(0.85)));
      alb.assign(mix(alb, alb.mul(1.5).add(0.02), sst(0.6, 1, edge).mul(spine).mul(0.6)));
      rough.assign(mix(0.62, 0.3, gold));
      gloss.assign(mix(0.12, 0.7, gold).mul(spine));
      n.assign(normalize(n0.sub(t1.mul(mid.y.mul(0.1).add(fine.y.mul(close).mul(0.08))).add(t2.mul(mid.z.mul(0.1).add(fine.z.mul(close).mul(0.08)))))));
      crack.assign(gold);
      glow.addAssign(hot(gold.mul(vG.z).mul(1.6)).add(c.mul(spine.mul(vG.z).mul(0.05))));
    }).Else(() => {
      // a drop: the world upside down in it, a bright rim
      const r = S.refract(vd, n0, 0.75).toVar();
      alb.assign(vec3(0.02));
      gloss.assign(1);
      rough.assign(0.05);
      const rim = pow(S.saturate(dot(n0, vd).add(1)), 2).toVar();
      glow.addAssign(seen(vec3(r.x, r.y.negate(), r.z)).mul(0.75).mul(mix(vec3(1), c.div(max(lum, 0.05)).mul(0.5), 0.5)).add(hot(vG.w.mul(rim.oneMinus().mul(0.8).add(0.3)))));
    });
    // light out of the joints, on the faces beside them and on the ends themselves
    If(ball.not().and(kind.lessThan(0.5).or(kind.greaterThan(1.5))), () => {
      const skin = alb.mul(1.9).add(0.05).mul(dot(n, n0).mul(2.2).sub(1.25).max(0.2)).toVar();
      glow.addAssign(c.mul(joint).mul(skin).mul(1.5).add(hot(ends)));
    });

    // the scene's light on it
    const ndl = dot(n, env.sunDir).toVar();
    const back = max(dot(n, normalize(vec3(env.sunDir.x.negate(), 0.55, env.sunDir.z.negate()))), 0);
    const col = alb.mul(sun.mul(max(ndl, 0)).mul(1.5).mul(ao.mul(0.5).add(0.5))
      .add(env.ambC.mul(max(n.y.mul(0.5).add(0.5), 0)).add(env.light2C.mul(0.3).add(u.colB.mul(0.1)).mul(back)).mul(ao))
      .add(env.zenC.mul(0.9).add(env.horC.mul(0.6)).mul(n.y.mul(0.68).add(0.42).max(0.03)).mul(ao))).toVar();
    const nv = max(dot(n, vd.negate()), 0.02).toVar();
    const h = normalize(env.sunDir.sub(vd));
    const a2 = pow(max(rough, 0.07), 4).toVar();
    const nh = max(dot(n, h), 0).toVar();
    const d = nh.mul(nh).mul(a2.sub(1)).add(1);
    const fres = pow(nv.oneMinus(), 5).toVar();
    const f0 = mix(0.04, 0.42, gloss.mul(S.step(kind, 2.5)).mul(S.step(1.5, kind))).toVar();
    col.addAssign(sun.mul(min(a2.div(d.mul(d).mul(3.1416)).mul(f0.add(fres.mul(0.5))).mul(sst(-0.05, 0.2, ndl)).mul(0.5), 6)).mul(ao));
    const r = S.reflect(vd, n).toVar();
    const sky = seen(r).toVar();
    sky.assign(mix(sky, vec3(dot(sky, LUMA)), S.step(1.5, kind).mul(S.step(kind, 2.5)).mul(0.72))); // (metal has a grey of its own)
    col.addAssign(sky.mul(f0.add(fres.mul(f0.oneMinus()))).mul(gloss.mul(1.1).add(0.12)).mul(ao).mul(rough.mul(-0.5).add(1.1)));
    // a rim of the sky behind it
    col.addAssign(env.horC.add(env.sunC.mul(0.2)).mul(pow(nv.oneMinus(), 3)).mul(0.22).mul(ao).mul(rough));
    col.addAssign(glow);
    const thin = exp(dist.mul(THICK).negate());
    const veiled = mix(env.horC.mul(0.55), col, thin).toVar();
    If(OPEN.greaterThan(0.5), () => { veiled.assign(sh.fog(col, V, dist, vP.y, float(0))); });
    return vec4(lib.frost(veiled, u.frost).mul(u.fade), 1);
  });

  const material = new T.MeshBasicNodeMaterial();
  material.name = name;
  material.positionNode = laid();
  material.colorNode = painted();
  const mesh = new T.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = -0.5; // (before the place, which they hide: what lies behind them is then never worked out)
  mesh.count = 0;

  const { array } = table;
  const self = {
    mesh,
    count: 0,
    most,
    begin() { self.count = 0; },
    put(p) {
      if (self.count >= most) return false;
      let at = self.count++ * FLOATS;
      array[at++] = p.x; array[at++] = p.y; array[at++] = p.z; array[at++] = p.own;
      array[at++] = p.qx; array[at++] = p.qy; array[at++] = p.qz; array[at++] = p.qw;
      array[at++] = p.hx; array[at++] = p.hy; array[at++] = p.hz; array[at++] = p.bevel;
      array[at++] = p.sides; array[at++] = p.tip; array[at++] = p.foot; array[at++] = p.tipR;
      array[at++] = p.narrow; array[at++] = p.twist; array[at++] = p.slant; array[at++] = p.kind;
      array[at++] = p.r; array[at++] = p.g; array[at++] = p.b; array[at++] = p.down;
      array[at++] = p.up; array[at++] = p.seam; array[at++] = p.heart; array[at++] = p.wedge;
      array[at++] = p.chip; array[at] = p.dark;
      return true;
    },
    end() { mesh.count = self.count; if (self.count) table.needsUpdate = true; },
    /** A piece's numbers as they lie there, for the checks: its middle, half its size, its sides and bevel, its light and how bright it is. */
    at(i) { const o = i * FLOATS; return { x: array[o], y: array[o + 1], z: array[o + 2], hx: array[o + 8], hy: array[o + 9], hz: array[o + 10], bevel: array[o + 11], sides: array[o + 12], kind: array[o + 19], light: array[o + 20] + array[o + 21] + array[o + 22], glow: array[o + 23] + array[o + 24] + array[o + 25] + array[o + 26] }; },
    dispose() { geometry.dispose(); material.dispose(); },
  };
  return self;
}
