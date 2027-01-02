/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Drops of glass and wax with light in them (../layers/drops.js): each is one flat piece turned to the eye on which a
// whole body is worked out: a round head that runs out into a tail, as long as the drop is fast. It has a surface that
// turns away at its edge, so the scene's sky and sun stand in it, its light comes from inside, and it stands in the
// scene's air. What is the same all over a drop (the ways to the lights as it has them, the air before it) is worked
// out at its corners, the scene's light once a picture; the piece lies close round the body, for what it covers beside
// that costs as much. One program, one draw.
//
//   FLOATS        how many numbers a drop has in the table
//   createDrops(ctx, most, { PX, THICK, OPEN })   `PX`, `THICK`, `OPEN` as ../proto/arc-pieces.js has them
//     `mesh`      what to add to the scene
//     `table`     `FLOATS` numbers a drop, the farthest first: its place and how large it is; the way to the end of its
//                 tail and the light in it; its colour and the flash of a strike; the colour its tail runs into and how
//                 much of the drop is there; a number of its own, how much it is wax, how far its tail bends
//     `show(n)`   draws the first `n` of them

import { geometryOf, ALL } from '../shapes.js';
import { sstOf } from './lib.js';

export const FLOATS = 20;
const LUMA = [0.3, 0.55, 0.15];
/** The two bubbles in a large drop: one over the square of how large each is, and how bright it is. */
const BUBBLES = [[178, 0.9], [83, 0.6]];
/** The piece's corners, two and two from its head to the end of its tail: where on the head, how far along the tail. */
const CORNERS = [[-1, 0], [-0.38, 0], [0, 0.4], [0, 0.75], [0, 1]];
/** From how large a pixel on it (in heads) a drop is small: it is drawn on a plain oblong, has no scene in it, and no
 * bubbles. */
const SMALL = Object.freeze({ oblong: 0.09, plain: 0.062, clear: 0.045 });

export function createDrops(ctx, most, { PX, THICK, OPEN }) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, If, Discard, abs, attribute, cameraPosition, clamp, cross, dot, exp, float, fract, inverseSqrt, length, max,
    min, mix, normalize, positionGeometry, pow, saturate, select, sin, sqrt, step, uniform, varyingProperty, vec2, vec3,
    vec4,
  } = S;
  const sh = ctx.shading;
  const { env } = sh;
  const sst = sstOf(S);
  const sq = (x) => x.mul(x);
  const geometry = geometryOf(
    T, { position: CORNERS.flatMap(([head, tail]) => [head, -1, tail, head, 1, tail]) },
    CORNERS.slice(1).flatMap((_, i) => [0, 2, 1, 1, 2, 3].map((k) => i * 2 + k)), ALL,
  );
  const table = new T.InstancedInterleavedBuffer(new Float32Array(most * FLOATS), FLOATS);
  table.setUsage(T.DynamicDrawUsage);
  const [A, B, C, D, E] = ['dA', 'dB', 'dC', 'dD', 'dE'].map((word, i) => {
    geometry.setAttribute(word, new T.InterleavedBufferAttribute(table, 4, i * 4));
    return attribute(word, 'vec4');
  });
  const told = (word, type = 'vec4') => varyingProperty(type, `dr${word}`);
  // the place on it, along and across, in heads; how long it is, how large a pixel is (both in heads), how fast it gets
  // thinner, how far its tail bends; how much of its marks one can see, how much of a comet it is, its own number, and
  // how much of it is there; its two colours, with the flash and the light in it
  const [vP, vG, vE, vC, vD] = [told('P', 'vec2'), told('G'), told('E'), told('C'), told('D')];
  // the ways to the sun, upwards and to a light above it: along it, across it and to the eye; with the first how much
  // it is wax; the air before it, and how much of its light comes through that
  const [vS, vU, vH, vA] = [told('S'), told('U', 'vec3'), told('H', 'vec3'), told('A')];
  // the scene's light: its sun, the sky at the horizon and above, the ground, what falls on wax, a window of the sky
  const [SUN, HOR, ZEN, LOW, AMB, DAY] = Array.from({ length: 6 }, () => uniform(new T.Color()));
  const tint = new T.Color();

  const material = new T.MeshBasicNodeMaterial();
  material.name = 'drops';
  material.transparent = true;
  material.premultipliedAlpha = true;
  material.forceSinglePass = true;
  material.side = T.DoubleSide;
  material.positionNode = Fn(() => {
    const to = A.xyz.sub(cameraPosition).toVar();
    const dist = length(to).toVar();
    const V = to.div(max(dist, 1e-3)).toVar();
    const r = max(A.w, dist.mul(PX).mul(0.9)).toVar();
    const flat = B.xyz.sub(V.mul(dot(B.xyz, V))).toVar();
    const L = length(flat).toVar();
    const X = select(L.greaterThan(1e-4), flat.div(max(L, 1e-4)), normalize(cross(V, vec3(0.03, 1, 0.02)))).toVar();
    const Y = cross(X, V).toVar();
    const len = max(L.div(r), 1.5).toVar();
    const soft = dist.mul(PX).div(r).toVar();
    const thins = mix(float(0.85), float(3), sst(1.4, 7, len)).toVar();
    // its corner: close round the body, or round a small one that is not long, where the many edges of a close piece
    // would cost more than they spare, at the four ends of an oblong
    const [head, side, tail] = [positionGeometry.x, positionGeometry.y, positionGeometry.z];
    const [first, last] = [step(0.99, head.negate()).toVar(), step(0.99, tail).toVar()];
    const pad = soft.mul(0.75).toVar();
    const up = tail.mul(len).toVar();
    // (its tail bends to one side, as the square of how far along it is)
    const aside = E.z.mul(len).mul(len).toVar();
    const wide = pow(max(tail.oneMinus(), 1e-4), thins).mul(tail.mul(thins).add(1));
    const half = mix(wide, float(0.45), first).add(pad).add(abs(aside).mul(0.07)).add(thins.mul(0.04)).add(0.035);
    const close = vec2(head.add(up).add(last.sub(first).mul(pad)), E.z.mul(up).mul(up).add(side.mul(half)));
    const oblong = vec2(
      mix(pad.add(1).negate(), len.add(pad), last),
      mix(min(aside, 0).sub(1).sub(pad), max(aside, 0).add(1).add(pad), side.mul(0.5).add(0.5)),
    );
    const at = select(soft.greaterThan(SMALL.oblong).and(len.lessThan(4)), oblong, close).toVar();
    vP.assign(at);
    vG.assign(vec4(len, soft, thins, E.z));
    vE.assign(vec4(saturate(float(1.3).sub(soft.mul(3))), sst(3, 6, len), E.x, D.w.mul(sq(A.w.div(r)))));
    // (a yellow with little light in it is an olive, in wax above all: it has more than the others, and turns to honey)
    const gold = saturate(min(C.x, C.y).sub(C.z).mul(1.7)).toVar();
    const honey = gold.mul(saturate(C.x.sub(C.y).mul(4).add(1))).mul(saturate(B.w).oneMinus());
    vC.assign(vec4(C.xyz.mul(mix(vec3(1), vec3(1.12, 0.74, 0.5), honey)), C.w));
    vD.assign(vec4(D.xyz, mix(B.w, max(B.w, 1), gold.mul(E.y.mul(0.35).add(0.22)))));

    const as = (way) => vec3(dot(X, way), dot(Y, way), dot(V, way).negate());
    vS.assign(vec4(as(env.sunDir), E.y));
    vU.assign(as(vec3(0, 1, 0)));
    vH.assign(as(normalize(vec3(0.3, 0.9, 0.05).sub(V.mul(0.72)))));
    const thin = exp(dist.mul(THICK).negate()).toVar();
    const air = vec4(env.horC.mul(0.55).mul(thin.oneMinus()), thin).toVar();
    If(OPEN.greaterThan(0.5), () => {
      const seen = sh.fogAt(to, dist, A.y, float(0), (node) => node.toVar());
      const none = seen(vec3(0)).toVar();
      air.assign(vec4(none, seen(vec3(1)).sub(none).y));
    });
    vA.assign(air);
    return A.xyz.add(X.mul(at.x.mul(r))).add(Y.mul(at.y.mul(r)));
  })();

  material.colorNode = Fn(() => {
    const [x, len, soft, g] = [vP.x.toVar(), vG.x.toVar(), vG.y.toVar(), vG.z.toVar()];
    const behind = x.greaterThan(0).toVar(); // (behind its head is its tail)
    const bent = select(behind, vG.w.mul(x), float(0)).toVar();
    const y = vP.y.sub(bent.mul(x)).toVar();
    // its outline: half a ball, and behind it a body that runs out to a point, the thinner the longer it is
    const along = clamp(x.div(len), 0, 0.9999).toVar();
    const left = along.oneMinus().toVar();
    const fall = pow(left, g).toVar();
    const wide = fall.mul(along.mul(g).add(1)).toVar();
    const s = clamp(y.div(max(wide, 1e-3)), -1, 1).toVar();
    const slope = bent.mul(2).mul(s).sub(g.mul(g.add(1)).mul(along).mul(fall).div(left.mul(len))).toVar();
    const lean = inverseSqrt(sq(slope).add(1)).toVar();
    const inside = select(behind, min(wide.sub(abs(y)).mul(lean), len.sub(x)), float(1).sub(length(vec2(x, y))));
    const alpha = saturate(inside.div(soft).add(0.5)).mul(vE.w).toVar();
    alpha.mulAssign(select(behind, saturate(wide.mul(2).div(soft)), float(1)));
    const shown = vec4(0).toVar();
    If(alpha.lessThan(0.02), () => { Discard(); }).Else(() => {
      const [near, long, own] = [vE.x.toVar(), vE.y.toVar(), vE.z.toVar()];
      const [hot, lit, wax] = [vC.w.toVar(), vD.w.toVar(), vS.w.toVar()];
      const glass = wax.oneMinus().toVar();
      // the surface: along it, across it, to the eye
      const n = select(
        behind,
        vec3(slope.negate(), s, sqrt(max(float(1).sub(sq(s)), 0))).mul(lean),
        vec3(x, y, sqrt(max(float(1).sub(sq(x)).sub(sq(y)), 0))),
      ).toVar();
      const nv = saturate(n.z).toVar();
      const [sunny, high, over] = [dot(n, vS.xyz).toVar(), dot(n, vU).toVar(), dot(n, vH).toVar()];
      const edge = nv.oneMinus().toVar();
      const band = sq(edge).toVar();
      const shell = edge.mul(nv).mul(4).toVar();

      // its colour: a veil of the one beside it lies in it, in each another way, and its tail runs into that
      const large = soft.lessThan(SMALL.plain).toVar();
      const veil = float(0).toVar();
      If(large, () => {
        const swirl = sin(x.mul(mix(float(1.9), float(0.7), long)).add(y.mul(1.6)).add(n.z.mul(2.1)).add(own.mul(43)));
        veil.assign(sst(-0.1, 0.9, swirl).mul(0.24));
      });
      const runs = along.mul(along.mul(0.3).add(0.7)).mul(mix(float(0.42), float(0.9), long));
      const c = mix(vC.xyz, vD.xyz, saturate(veil.add(runs))).toVar();
      const pale = c.mul(0.75).add(dot(c, vec3(...LUMA)).mul(0.5).add(0.04)).toVar();
      // (little light goes deep into it: a dark yellow is amber)
      const full = c.mul(mix(c.mul(1.25), vec3(1), saturate(lit.mul(0.9)))).toVar();

      // the light in it: a small bright heart, and its colour round it
      const off = x.sub(0.04).div(select(x.greaterThan(0.04), len.mul(0.5), float(0.92))).toVar();
      const glow = exp(sq(off).add(sq(y)).mul(-2.9)).toVar();
      const core = sq(glow).toVar();
      // light gathers on the side away from where it comes in: the sun's, what comes from above, and the centre's,
      // which comes in at the tail
      const half = saturate(sunny.mul(-0.5).add(0.5)).toVar();
      const gather = sq(half).mul(half).mul(shell.mul(0.9).add(0.1)).toVar();
      const under = sq(saturate(over.mul(-0.5).add(0.6)).toVar()).mul(shell);
      const front = sst(0.1, 0.95, n.x.negate()).mul(shell);
      const above = high.mul(0.5).add(0.5).toVar();
      const body = mix(
        lit.mul(0.32).add(0.03).mul(edge.mul(0.85).add(0.28)),
        glow.mul(0.6).add(0.4).mul(lit.mul(0.95).add(0.02)),
        wax,
      );
      const inner = core.mul(1.05).add(glow.mul(0.15)).mul(lit).mul(lit.mul(0.6).add(0.4))
        .add(under.mul(lit.mul(0.45).add(0.15))).add(gather.mul(lit.mul(0.3).add(0.05))).mul(glass)
        .add(front.mul(lit.mul(0.3).add(0.04))).add(band.mul(lit.mul(0.95).add(0.13)));
      // (glass is darkest where the light comes in, wax where it does not; what burns has its light from inside)
      const shade = mix(above.mul(-0.6).add(1.25), above.mul(0.5).add(0.68), wax);
      const form = mix(shade, float(1), saturate(lit).mul(0.6));
      const col = full.mul(body).add(c.mul(inner)).mul(form).toVar();
      // a strike: the heart burns, its colour fills the body; a small one is a bead of light
      col.addAssign(c.mul(core.mul(3.4).add(band.mul(1.2)).add(0.04).mul(hot)
        .add(near.oneMinus().mul(lit.mul(0.45).add(hot.mul(1.6))))));
      col.addAssign(pale.mul(sq(core)).mul(sq(hot).mul(6.5).add(sq(lit).mul(0.5))).mul(near.mul(0.6).add(0.4)));

      // a small soft window of the sky in it, and the sky at its rim
      const window = sst(0.972, 0.992, over).mul(lit.mul(0.9).add(0.75)).mul(wax.mul(-0.7).add(1)).mul(near);
      col.addAssign(DAY.add(pale.mul(0.25)).mul(window));
      const mirrored = saturate(nv.mul(high).mul(2).sub(vU.z).mul(2.2).add(0.77));
      col.addAssign(mix(LOW, HOR, mirrored).mul(band.mul(edge).mul(0.55).add(0.015)));
      If(large, () => {
        // what shines through it is upside down, and of its colour
        const through = vU.z.add(high.mul(nv.mul(0.9).add(0.35))).toVar();
        const sky = mix(HOR, ZEN, saturate(abs(through)));
        col.addAssign(full.mul(mix(LOW, sky, sst(0.55, -0.28, through))).mul(edge.mul(0.5).add(0.09).mul(glass)));
        // the sun: what of it gathers in glass and falls on wax, and its mark
        const m2 = sq(saturate(nv.mul(sunny).mul(2).sub(vS.z)).toVar()).toVar();
        const m16 = sq(sq(sq(m2))).toVar();
        const mark = sq(sq(sq(m16))).mul(3.4).add(m16.mul(0.1)).mul(wax.mul(-0.5).add(1));
        const falls = saturate(sunny.mul(0.6).add(0.4)).mul(0.25).mul(wax);
        col.addAssign(SUN.mul(c.mul(gather.mul(glass).mul(0.35)).add(full.mul(falls)).add(mark)));
        col.addAssign(full.mul(AMB).mul(above.mul(wax)));
      });
      // bubbles in it: small bright rings that lie deeper than its skin
      If(soft.lessThan(SMALL.clear), () => {
        const seats = fract(vec4(7.31, 13.7, 29.1, 41.3).mul(own)).sub(0.5).toVar();
        const here = vec2(x, y).add(n.xy.mul(0.16)).toVar();
        const [one, other] = BUBBLES.map(([k, bright], i) => {
          const from = here.sub(i ? seats.zw : seats.xy).toVar();
          const ring = saturate(float(1).sub(abs(dot(from, from).mul(k).sub(0.72)).mul(2.6)));
          return ring.mul(from.y.mul(Math.sqrt(k) * 0.5 * bright).add(0.6 * bright));
        });
        col.addAssign(pale.mul(one.add(other).mul(lit.mul(0.8).add(0.16)).mul(nv.mul(glass))));
      });

      // a comet burns out towards the end of its tail
      const ends = alpha.mul(mix(float(1), saturate(left.mul(left.mul(0.3).add(0.7)).mul(1.25)), long)).toVar();
      // (glass with little light in it lets some of what is behind it through)
      const clear = nv.mul(glass).mul(saturate(lit.mul(-1.7).add(1))).mul(max(hot.oneMinus(), 0)).mul(near).mul(0.24);
      const veiled = lib.frost(col.mul(vA.w).add(vA.xyz), u.frost).mul(u.fade);
      shown.assign(vec4(veiled.mul(ends), ends.mul(clear.oneMinus())));
    });
    return shown;
  })();

  /** The scene's light as it is now. */
  function light() {
    const [hor, zen, amb] = [env.horC.value, env.zenC.value, env.ambC.value];
    SUN.value.copy(env.sunC.value).multiplyScalar(env.sunI.value);
    HOR.value.copy(hor).multiplyScalar(1.35);
    ZEN.value.copy(zen);
    LOW.value.copy(env.albT.value).multiply(amb).multiplyScalar(0.3).add(tint.copy(zen).multiplyScalar(0.04));
    AMB.value.copy(amb).multiplyScalar(0.2).add(tint.copy(zen).multiplyScalar(0.12));
    DAY.value.copy(zen).add(hor).multiplyScalar(0.4).addScalar(0.08);
  }

  const mesh = new T.Mesh(geometry, material);
  mesh.name = material.name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  mesh.count = 0;
  return {
    mesh, table: table.array,
    show(n) {
      mesh.count = n;
      if (!(n > 0)) return;
      table.needsUpdate = true;
      light();
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
