/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The things of the clock tower's acts (kind-machine.js `createPlay`), which every form of it has: the toothed rings, which stand across the way and
// turn about the centre piece in `sphere`, the bells of `bell`, the coloured window of `face`, the pendulums of a break, and the sparks of a hit.
//
//   actThings({ kit, side, tools, sunAt, ring, called })   `sunAt(p, n)` the form's sun on a place; `ring` how big the rings are while they stand across
//       the way, 0 for a form that has none there. Gives `{ objects, update(play, song) }`

import {
  BELLS, DIAL, MODULE, PENDULUM, RING, RINGTEETH, STEP, TAU, TEETH,
} from './tower-forms.js';

const SPARKS = 220;

export function actThings({ kit, side: stand, tools, sunAt, ring = 1, called = 'machine' }) {
  const { T, S, U, u, sst } = kit;
  const {
    float, vec2, vec3, vec4, max, min, abs, mix, normalize, length, pow, exp, sin, cos, floor, fract, mod, varying, positionGeometry, normalGeometry, cameraPosition, instanceIndex, select, atan,
  } = S;
  const {
    W1, W2, hang, windowZ, heart, turn, hitAge, glowing, ahead, view, warm, stroke, dial, glassAt, metal, wheelOf, mesh2,
  } = tools;
  const world = (p) => kit.toWorld(p);
  const gp = positionGeometry; const gn = normalGeometry;
  // the toothed rings the flight goes through, each with a pinion at its side
  const ringR = (RINGTEETH * MODULE) / 2;
  const pinR = (TEETH[2] * MODULE) / 2;
  const ringG = wheelOf('ring');
  const ri = float(instanceIndex);
  const rc = kit.cell(ri, RING, 0);
  const rDir = select(mod(rc.id, 2).equal(0), float(1), float(-1));
  const rA = turn.mul(STEP / ringR).mul(rDir);
  const rPhi = kit.rnd(rc.id, 211).mul(0.7).add(0.35).add(select(kit.rnd(rc.id, 212).greaterThan(0.5), float(0), float(Math.PI - 1.4)));
  const isPin = S.step(3.5, S.attribute('part', 'float'));
  const rAng = mix(rA, mesh2(rA, RINGTEETH, rPhi, TEETH[2]), isPin);
  const rTurn = (v) => vec2(v.x.mul(cos(rAng)).sub(v.y.mul(sin(rAng))), v.x.mul(sin(rAng)).add(v.y.mul(cos(rAng))));
  // the sphere: the rings leave their places for the centre piece, each smaller than the last, and turn about it, across and over
  const rank = mod(rc.id, 4);
  const inner = rank.mul(-0.105).add(0.74);
  const over1 = sst(0.4, 1, W1.y);
  const [yaw, over] = [rank.mul(0.9).add(W1.z.mul(TAU / 8).mul(rDir)).mul(over1), rank.mul(0.55).add(W1.z.mul(TAU / 12).mul(W1.w)).mul(over1)];
  const tilted = (v) => {
    const a = vec3(v.x.mul(cos(yaw)).add(v.z.mul(sin(yaw))), v.y, v.z.mul(cos(yaw)).sub(v.x.mul(sin(yaw)))).toVar();
    return vec3(a.x, a.y.mul(cos(over)).sub(a.z.mul(sin(over))), a.y.mul(sin(over)).add(a.z.mul(cos(over))));
  };
  const rq = rTurn(gp).mul(mix(float(1), W1.y.oneMinus().max(0), isPin)).add(vec2(cos(rPhi), sin(rPhi)).mul(ringR + pinR + 0.03).mul(isPin));
  const rLocal = mix(vec3(0, 0.6, rc.z), heart.xyz, W1.y).add(tilted(vec3(rq, gp.z.mul(mix(float(1), W1.y.oneMinus().max(0), isPin)))).mul(mix(float(ring), inner, W1.y)));
  const rPut = stand.put(rLocal, mix(rc.z, heart.z, W1.y));
  const rAt = varying(world(rPut), 'ringAt');
  const rN = varying(tilted(vec3(rTurn(gn), gn.z)), 'ringN');
  const rQ = varying(vec4(gp, isPin), 'ringQ');
  const rF = varying(abs(gn.z), 'ringF');
  const rings = kit.body(`${called}-rings`, ringG, {
    place: world(rPut), count: 4, side: T.FrontSide,
    colour: () => {
      const p = rAt;
      const { V, near } = view(p);
      const r = length(rQ.xy).toVar();
      const n0 = normalize(rN).toVar();
      const face = sst(0.6, 0.95, rF);
      const rim = sst(ringR - 0.45, ringR + 0.3, r).mul(rQ.w.oneMinus());
      // a scale engraved round its face: long and short strokes, and a line of light let into the brass
      const a = atan(rQ.y, rQ.x).mul(RINGTEETH / TAU).toVar();
      const d = abs(fract(a.mul(2)).sub(0.5)).toVar();
      const long = select(mod(floor(a.mul(2)), 10).lessThan(1), float(0.62), float(0.3));
      const mark = sst(0.44, 0.47, d).mul(sst(0.02, -0.02, r.sub(ringR - 1.42 + 0.08).sub(long))).mul(sst(ringR - 1.4, ringR - 1.36, r)).mul(face).mul(near.mul(0.7).add(0.3)).mul(rQ.w.oneMinus());
      const line = exp(r.sub(ringR - 0.62).mul(16).pow2().negate()).mul(face).mul(rQ.w.oneMinus());
      const m0 = metal(p, rQ.xyz, n0, V, rQ.w.oneMinus().mul(0.9), rim, near);
      const lathe = sin(r.mul(30)).mul(near).mul(face).mul(0.05);
      const n = normalize(m0.n.add(vec3(rQ.xy.div(max(r, 0.01)), 0).mul(lathe)));
      const run = kit.heard(floor(fract(a.div(RINGTEETH).add(0.5)).mul(15.99)), ahead(p.z)).max(0);
      const glow = mix(u.colAccent, u.colA, run).mul(line).mul(run.mul(3.2).add(0.22).mul(glowing.mul(0.6).add(0.4)).add(W1.y.mul(1.6)));
      return kit.seal(kit.air(kit.light({ p, n, V, alb: m0.alb, rough: m0.rough, f0: m0.f0.mul(mark.mul(0.85).oneMinus()), emit: glow.add(m0.f0.mul(0.35).add(m0.alb).mul(sunAt(p, n))) }), p), null, p);
    },
  });

  // what hangs from the roof: the bells, cast in bronze, with mouldings and a band of leaves round the shoulder, and the clappers in them
  const lathed = kit.turned([
    [0.01, -0.9], [1.1, -0.92], [1.62, -1.12], [1.86, -1.5], [1.93, -1.72], [2.02, -1.76], [2.03, -1.86], [1.97, -1.92], [2.02, -2.3], [2.09, -2.36], [2.1, -2.46], [2.05, -2.52],
    [2.13, -3.4], [2.28, -4.4], [2.52, -5.3], [2.6, -5.36], [2.63, -5.5], [2.62, -5.6], [2.86, -6.1], [3.3, -6.7], [3.86, -7.22], [4.02, -7.42], [4.04, -7.56], [3.9, -7.68], [3.66, -7.62], [3.2, -7.1], [2.6, -6.1], [2.1, -4.9], [1.75, -3], [1.6, -1.7], [1, -1.3], [0.01, -1.25],
  ].reverse(), 72);
  const bellG = kit.merge([
    [lathed, 0],
    [kit.turned([[0.01, -1.2], [0.16, -1.3], [0.17, -6.2], [0.34, -6.5], [0.62, -7.05], [0.62, -7.5], [0.4, -7.9], [0.16, -8.1], [0.12, -8.6], [0.01, -8.7]].reverse(), 20), 2],
    // the headstock, its straps, and the rods up to the roof
    [kit.block(5.4, 0.95, 1.3, 0.16).translate(0, 0.1, 0), 3],
    ...[-0.8, 0.8].flatMap((x) => [[kit.block(0.26, 2.1, 1.5, 0.06).translate(x, -0.2, 0), 4], [new T.TorusGeometry(0.42, 0.13, 10, 20).translate(x * 0.62, -0.72, 0), 4]]),
    ...[-2.95, 2.95].flatMap((x) => [[kit.block(0.34, 15, 0.5, 0.07).translate(x, 7.2, 0), 5], [new T.CylinderGeometry(0.5, 0.5, 0.5, 20).rotateZ(Math.PI / 2).translate(x, 0.1, 0), 5]]),
  ]);
  const bi0 = float(instanceIndex);
  const bAtOf = (k) => select(bi0.lessThan(0.5), float(BELLS[0][k]), select(bi0.lessThan(1.5), float(BELLS[1][k]), float(BELLS[2][k])));
  const bBig = bAtOf(2);
  const bSide = select(bi0.lessThan(0.5), float(1), float(-1));
  const hung = S.attribute('part', 'float');
  // (the clapper lies over the other way; the rods stand)
  const bLean = hang.y.mul(bSide).mul(select(hung.greaterThan(4.5), float(0), select(hung.greaterThan(1.5).and(hung.lessThan(2.5)), float(1.52), float(1))));
  const lean2 = (v) => vec3(v.x.mul(cos(bLean)).sub(v.y.mul(sin(bLean))), v.x.mul(sin(bLean)).add(v.y.mul(cos(bLean))), v.z);
  const bellAt = stand.put(lean2(gp).mul(bBig).mul(S.step(0.002, W2.x)).add(vec3(bAtOf(1), W2.x.oneMinus().mul(19).add(select(bi0.lessThan(0.5), float(9.4), float(10.4))), hang.x.sub(bAtOf(0)))), hang.x.sub(bAtOf(0)));
  const lAt = varying(world(bellAt), 'bellAt');
  const lN = varying(kit.bend(lean2(gn), bellAt.z), 'bellN');
  const lQ = varying(vec4(gp, hung), 'bellQ');
  const bells = kit.body(`${called}-bells`, bellG, {
    place: world(bellAt), count: 3, side: T.DoubleSide,
    colour: () => {
      const p = lAt;
      const { V, near } = view(p);
      const n0 = normalize(lN).toVar();
      const isBell = sst(0.5, 0.4, lQ.w).toVar();
      const wood = sst(0.4, 0.2, abs(lQ.w.sub(3))).toVar();
      const r = length(lQ.xz).toVar();
      const a = atan(lQ.z, lQ.x).toVar();
      // the band of leaves round the shoulder, letters round the waist
      const y = lQ.y.negate().toVar();
      const leaf = vec2(fract(a.mul(18 / TAU)).sub(0.5).mul(2), y.sub(2.95).div(0.42)).toVar();
      const cutLeaf = sst(0.12, -0.04, abs(leaf.x).add(abs(leaf.y).mul(0.8)).sub(0.72).add(sin(leaf.y.mul(9)).mul(0.07))).mul(sst(1.1, 0.9, abs(leaf.y)));
      const word = floor(a.mul(44 / TAU)).add(80).toVar();
      const stroke2 = abs(fract(a.mul(44 / TAU)).sub(0.5)).toVar();
      const letter = sst(0.34, 0.28, stroke2).mul(sst(0.36, 0.3, abs(y.sub(5.02).sub(kit.rnd(word, 226).sub(0.5).mul(0.2))))).mul(sst(0.14, 0.2, abs(stroke2.sub(kit.rnd(word, 227).mul(0.3))))).mul(S.step(0.16, kit.rnd(word, 228)));
      const raised = max(cutLeaf, letter).mul(isBell).mul(sst(80, 30, length(p.sub(cameraPosition)))).toVar();
      const m0 = metal(p, lQ.xyz.mul(0.9), n0, V, isBell.mul(0.85).add(sst(3.5, 4, lQ.w).mul(0.2)), sst(3.5, 3.95, r).max(raised).mul(isBell), near);
      const patina = sst(0.45, 0.7, kit.rel(vec2(a.mul(0.3), y.mul(0.07))).x).mul(raised.oneMinus()).mul(isBell).mul(0.55).toVar();
      const oak = vec3(0.12, 0.066, 0.034).mul(kit.rel(vec2(lQ.x.mul(0.05), lQ.y.mul(0.6).add(lQ.z.mul(0.5)))).x.add(0.45));
      const alb = mix(mix(m0.alb, vec3(0.05, 0.13, 0.11), patina), oak, wood).mul(raised.mul(0.6).add(1));
      const strokeLit = stroke.mul(hang.z).toVar();
      const inside = select(S.frontFacing, float(0), float(1)).mul(isBell);
      const emit = strokeLit.mul(inside.mul(sst(1, 7.4, y).mul(1.6).add(0.2)).add(sst(1.5, 2, lQ.w).mul(sst(2.5, 2.2, lQ.w)).mul(2)));
      return kit.seal(kit.air(kit.light({
        p, n: m0.n, V, alb, rough: mix(m0.rough.sub(isBell.mul(0.06)), float(0.7), max(wood, patina)), f0: mix(m0.f0.mul(raised.mul(0.5).add(1)), vec3(0.04), max(wood, patina.mul(0.8))),
        emit: emit.add(m0.f0.mul(0.35).add(alb).mul(sunAt(p, n0))),
      }), p), null, p);
    },
  });

  // the pendulums: one to each half bay, a lens of brass on a long rod; each swings a little after the one before it, so a wave goes through the row.
  // Near the flight they are drawn up under the roof
  const LONG = 16.4;
  const bobG = kit.merge([
    [kit.turned([[0.01, -0.5], [0.6, -0.48], [1.5, -0.34], [2.2, -0.14], [2.42, -0.1], [2.5, -0.02], [2.5, 0.02], [2.42, 0.1], [2.2, 0.14], [1.5, 0.34], [0.6, 0.48], [0.01, 0.5]], 56).rotateX(Math.PI / 2).scale(1.4, 1.4, 1.4).translate(0, -LONG, 0), 0],
    [new T.CylinderGeometry(0.1, 0.1, LONG - 3.4, 10).translate(0, -(LONG - 3.4) / 2, 0), 1],
    [kit.block(0.6, 1.6, 0.36, 0.06).translate(0, -LONG + 4, 0), 0],
    [new T.CylinderGeometry(0.34, 0.34, 0.36, 6).translate(0, -LONG - 3.75, 0), 1],
    [new T.CylinderGeometry(0.09, 0.09, 1, 8).translate(0, -LONG - 3.75, 0), 1],
  ]);
  const pc = kit.cell(float(instanceIndex), PENDULUM, -1);
  const pzAt = pc.z.add(PENDULUM / 2);
  const drawn = W2.z.mul(sst(17, 27, U.cam.z.sub(pzAt)));
  const pLean = cos(heart.w.mul(Math.PI / 2).add(pc.id.mul(Math.PI / 6))).mul(0.54).mul(drawn);
  const sway = (v) => vec3(v.x.mul(cos(pLean)).sub(v.y.mul(sin(pLean))), v.x.mul(sin(pLean)).add(v.y.mul(cos(pLean))), v.z);
  const pendAt = stand.put(sway(gp).mul(S.step(0.002, drawn)).add(vec3(0, drawn.oneMinus().mul(22).add(16.2), pzAt)), pzAt);
  const dAt = varying(world(pendAt), 'pendAt');
  const dN = varying(kit.bend(sway(gn), pzAt), 'pendN');
  const dQ = varying(vec4(gp, hung), 'pendQ');
  const pendulums = kit.body(`${called}-pendulums`, bobG, {
    place: world(pendAt), count: 6, side: T.FrontSide,
    colour: () => {
      const p = dAt;
      const { V, near } = view(p);
      const q = vec2(dQ.x, dQ.y.add(LONG)).toVar();
      const r = length(q).toVar();
      const lens = sst(0.5, 0.3, dQ.w).mul(sst(3.6, 3.52, r)).toVar();
      const n0 = normalize(dN).toVar();
      const m0 = metal(p, dQ.xyz, n0, V, float(0.9), sst(3.2, 3.42, r).mul(lens), near);
      const lathe = sin(r.mul(30)).mul(near).mul(lens).mul(0.05);
      const n = normalize(m0.n.add(vec3(q.div(max(r, 0.05)), 0).mul(lathe)));
      // its rim keeps the light of the lamps, and a line let into it glows
      const line = exp(r.sub(2.85).mul(15).pow2().negate()).mul(lens);
      // (a rose is cut into it, and the light in the line runs out over the brass)
      const round = atan(q.y, q.x).toVar();
      const rose = max(cos(round.mul(12)).mul(0.5).add(0.5).mul(1.15).add(0.95).sub(r).abs().oneMinus().sub(0.86).mul(7), 0).add(max(abs(r.sub(0.62)).oneMinus().sub(0.94).mul(16), 0));
      // (turned brass gleams in two fans that stand still while it swings)
      const fan = pow(abs(cos(round.sub(0.9))), 5).mul(sst(0.5, 1.2, r)).mul(lens);
      const emit = warm.mul(line).mul(2.2).add(warm.mul(m0.f0).mul(lens).mul(exp(abs(r.sub(2.85)).mul(-1.3)).mul(0.8).add(fan.mul(0.55)).mul(rose.min(1).mul(0.75).oneMinus()))).mul(W2.z.min(1));
      return kit.seal(kit.air(kit.light({ p, n, V, alb: m0.alb, rough: m0.rough, f0: m0.f0, emit: emit.add(m0.f0.mul(0.6).add(m0.alb).mul(sunAt(p, n))) }), p), null, p);
    },
  });

  // the window: a clock of coloured glass in an iron rim, as wide as the hall is high; the hand goes on by an hour a beat, and its glass lights behind it
  const HIGH = 11.4;
  const faceG = kit.merge([
    [new T.CircleGeometry(HIGH - 0.2, 72), 0], [new T.TorusGeometry(HIGH, 0.55, 14, 96), 1], [new T.TorusGeometry(HIGH - 0.75, 0.16, 8, 96).translate(0, 0, 0.25), 2],
  ]);
  const fTurn = W2.y.oneMinus().mul(2.2);
  const fRot = (v) => vec3(v.x.mul(cos(fTurn)).sub(v.y.mul(sin(fTurn))), v.x.mul(sin(fTurn)).add(v.y.mul(cos(fTurn))), v.z);
  const faceAt = stand.put(fRot(gp).mul(max(W2.y, 0)).add(vec3(0, 1.3, windowZ)), windowZ);
  const fAt = varying(world(faceAt), 'faceAt');
  const fN = varying(fRot(gn), 'faceN');
  const fQ = varying(vec4(gp, hung), 'faceQ');
  const window = kit.body(`${called}-window`, faceG, {
    place: world(faceAt), count: 1, side: T.DoubleSide,
    colour: () => {
      const p = fAt;
      const { V, near, dist } = view(p);
      const isGlass = sst(0.5, 0.4, fQ.w).toVar();
      const q = fQ.xy.div(HIGH).toVar();
      const r = length(q).toVar();
      const a = atan(q.x, q.y).div(TAU).toVar(); // (round from twelve, as the hand goes)
      const petal = cos(a.mul(TAU * 12)).mul(0.03).toVar();
      const pic = dial(q.mul(DIAL.r), dist.mul(0.0001).add(0.006), 0, W1.z.mul(TAU / 12)).toVar();
      const glass = kit.rel(q.mul(1.7).add(floor(a.mul(12).add(0.5)).mul(0.37))).toVar();
      // the lead between the panes: round the petals, and between the hours
      const cut = (at) => abs(r.add(petal).sub(at));
      const wide = dist.mul(0.00011).add(0.004);
      const lead = sst(wide, wide.mul(2.2), min(min(cut(0.34), cut(0.71)), abs(fract(a.mul(12)).sub(0.5)).mul(r).mul(0.52)));
      const through = glassAt(a, r).mul(glass.x.mul(1.1).add(0.4)).mul(lead.mul(0.9).add(0.1)).mul(pic.mul(0.95).add(0.05)).mul(sst(1.02, 0.1, r).mul(0.8).add(0.6)).mul(1.5);
      const m0 = metal(p, fQ.xyz, normalize(fN).toVar(), V, sst(1.5, 2, fQ.w), float(0.4), near);
      const iron = kit.light({ p, n: m0.n, V, alb: m0.alb, rough: m0.rough, f0: m0.f0 });
      return kit.seal(kit.air(mix(iron, through, isGlass), p), null, p);
    },
  });

  // the hit: the works start so hard that they throw sparks, off both walls and in over the way
  const sparkOf = (i) => {
    const s0 = select(mod(i, 2).lessThan(0.5), float(-1), float(1));
    const h = vec3(kit.lib.h11(i.mul(1.31).add(3)), kit.lib.h11(i.mul(2.17).add(5)), kit.lib.h11(i.mul(3.73).add(7)));
    const at = vec3(s0.mul(12.6), floor(h.z.mul(3)).mul(3.4).sub(4), U.cam.z.sub(floor(i.div(2).mod(5)).mul(15)).sub(15));
    const v = vec3(s0.mul(h.x.mul(h.x).mul(17).add(3)).negate(), h.y.mul(15).add(1), h.z.sub(0.5).mul(16));
    const t = max(hitAge.sub(h.y.mul(0.22)), 0);
    return { h, t, v, at: at.add(v.mul(float(1).sub(exp(t.mul(-1.9))).div(1.9))).sub(vec3(0, t.mul(t).mul(8), 0)), way: v.mul(exp(t.mul(-1.9))).sub(vec3(0, t.mul(16), 0)) };
  };
  const sparks = kit.cards(`${called}-sparks`, SPARKS, (i) => world(sparkOf(i).at), (i) => sparkOf(i).h.x.mul(0.035).add(0.035), (i, q, dist) => {
    const a = sparkOf(i);
    return mix(vec3(1, 0.82, 0.55), u.colAccent, sst(0.1, 0.8, a.t).mul(0.7)).mul(kit.disc(q)).mul(exp(a.t.mul(-2.6))).mul(S.step(0.001, a.t)).mul(sst(2, 6, dist)).mul(9);
  }, { up: normalize(sparkOf(float(instanceIndex)).way), tall: 7, order: 31 });

  return {
    objects: [rings, bells, pendulums, window, sparks],
    /** What is not there is not drawn. */
    update({ acts }, song) {
      rings.count = ring > 0 || W1.value.y > 0.002 ? 4 : 0;
      bells.count = W2.value.x > 0.002 ? BELLS.length : 0;
      window.count = W2.value.y > 0.002 ? 1 : 0;
      pendulums.count = W2.value.z > 0.002 ? 6 : 0;
      sparks.count = acts.drop > 0 && acts.age < 1.9 && song.level === 1 ? SPARKS : 0;
    },
    /** Whether the ring that stands across the way is at `(x, y, z)`. */
    solid: (x, y, z) => ring > 0 && Math.abs(((z % RING) + RING * 1.5) % RING - RING / 2) < 1.2 && Math.hypot(x, y - 0.6) > ((RINGTEETH * MODULE) / 2) * ring - 2,
  };
}
