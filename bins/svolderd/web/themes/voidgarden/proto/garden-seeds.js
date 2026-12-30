/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What flies in the giant garden, in every one of its builds (./garden-play.js moves it): the seeds with their parachutes, the one drop of dew that
// hangs near in a break, and the small drops that jump on the snare.

import { K, SEEDS } from './garden-play.js';
import { CLEAR } from './garden-plan.js';
import { unitOf } from './kit.js';

/** How high over the lane's ground the middle of the seeds' room lies, units. */
export const MIDDLE = 7;
const TAU = Math.PI * 2;

/** How a drop at `at` with the normal `n0` is seen: `V` from the eye to it, `dist` its length, `vd` its way, the face `n`, and `nv` how far that is turned to the eye. */
const seenOf = (S, at, n0) => {
  const V = at.sub(S.cameraPosition).toVar();
  const dist = S.length(V).toVar();
  const vd = V.div(dist).toVar();
  const n = unitOf(S)(n0).toVar();
  return { V, dist, vd, n, nv: S.max(S.dot(n, vd.negate()), 0).toVar() };
};

/** The look of a drop: a lens with the sky upside down in it and the sun gathered at its foot. `at` its place, `n0` its normal. */
export const lensOf = (kit, finish) => (at, n0) => {
  const { S, U, sh, sst: sstN } = kit;
  const { float, vec3, max, mix, pow, dot, abs, reflect, refract } = S;
  const normalize = unitOf(S);
  const { V, dist, vd, n, nv } = seenOf(S, at, n0);
  const fres = float(0.03).add(pow(float(1).sub(nv), 4).mul(0.9)).toVar();
  const r = reflect(vd, n);
  const inside = refract(vd, n, 0.75).toVar();
  const flip = vec3(inside.x.negate(), inside.y.negate().add(0.15), inside.z.negate().mul(0.4).add(inside.z.mul(0.6)));
  const skyIn = sh.skyBase(normalize(flip)).mul(sstN(-0.25, 0.8, inside.y.negate()).mul(0.6).add(0.12)).add(sh.env.grassC.mul(0.35).mul(sstN(0.2, -0.3, flip.y)));
  const L = sh.env.sunDir;
  const caustic = pow(max(dot(inside, L), 0), 14).mul(2.4).add(pow(max(dot(n.negate(), L), 0), 10).mul(0.8));
  const glint = pow(max(dot(r, L), 0), 500).mul(14);
  const col = mix(skyIn, sh.skyBase(normalize(vec3(r.x, abs(r.y), r.z))), fres).add(sh.env.sunC.mul(sh.env.sunI).mul(caustic.add(glint))).add(mix(kit.u.colA, kit.u.colAccent, n.y.mul(0.5).add(0.5)).mul(U.high.mul(0.5).add(0.04)).mul(pow(nv, 3)));
  return finish(col.mul(sstN(1.05, 0.7, float(1).sub(nv)).mul(0.5).add(0.5)), at, V, dist, sh.mistI(V, dist));
};

/** The look of the drop that hangs near: the garden in it upside down, the sky below with its light, the blades hanging in from above. */
const skyDropOf = (kit, finish) => (at, n0) => {
  const { S, sh, u, sst: sstN } = kit;
  const { float, vec3, max, mix, pow, dot, abs, floor, fract, reflect } = S;
  const normalize = unitOf(S);
  const { V, dist, vd, n, nv } = seenOf(S, at, n0);
  // where on the drop: across and up, seen from here, and the way the light took through it
  const right = normalize(vec3(vd.z.negate(), 0, vd.x)).toVar();
  const ax = dot(n, right).toVar();
  const ay = n.y.sub(dot(n, vd).mul(vd.y)).toVar();
  const bent = max(float(1.02).sub(ax.mul(ax)).sub(ay.mul(ay)), 0.04).sqrt().toVar();
  const lx = ax.negate().div(bent).mul(0.9).toVar();
  const ly = ay.negate().div(bent).mul(0.8).add(0.16).toVar();
  const d = normalize(vd.mul(1.1).add(right.mul(lx)).add(vec3(0, ly, 0))).toVar();
  const sky = sh.skyBase(normalize(vec3(d.x, abs(d.y).add(0.03), d.z))).toVar();
  const L = sh.env.sunDir;
  const sunIn = pow(max(dot(d, normalize(vec3(L.x, abs(L.y).mul(0.6).add(0.1), L.z))), 0), 60).mul(1.6);
  // the blades that stand round the drop, in two rows
  const row = (k, tall, seed) => {
    const x = lx.mul(k).add(seed);
    const id = floor(x);
    const h = kit.lib.h11(id.mul(1.31).add(seed)).mul(0.7).add(0.3).mul(tall);
    const f = abs(fract(x).sub(kit.lib.h11(id.add(seed * 3)).mul(0.3).add(0.35)));
    return sstN(0.03, -0.03, ly.sub(h.mul(float(1).sub(f.mul(2.6)))));
  };
  const under = sstN(0.03, -0.02, ly);
  const ground = mix(sh.env.grassC.mul(0.3), u.colB.mul(0.22), sstN(-0.1, -0.9, ly)).add(u.colA.mul(0.02));
  const scene = mix(mix(mix(sky.mul(1.35).add(sh.env.sunC.mul(sunIn)), sky.mul(0.55).add(sh.env.grassC.mul(0.16)), row(4.2, 0.62, 7)), sh.env.grassC.mul(0.2).add(sky.mul(0.08)), row(6.5, 0.42, 3)), ground, under).toVar();
  // dark where the light is bent away, a bright line at the very edge, the light gathered at the foot
  const edge = sstN(0.42, 0.1, nv);
  const r = reflect(vd, n);
  const seen = sh.skyBase(normalize(vec3(r.x, abs(r.y).add(0.02), r.z)));
  const foot = pow(max(ay.negate(), 0), 3).mul(sstN(0.12, 0.42, nv)).mul(sstN(0.75, 0.45, nv)).mul(1.4);
  const glint = pow(max(dot(r, L), 0), 380).mul(12).add(pow(max(dot(n, normalize(vec3(-0.45, 0.66, 0).add(vd.mul(-0.75)))), 0), 420).mul(3));
  const col = scene.mul(edge.mul(-0.75).add(1)).add(seen.mul(pow(float(1).sub(nv), 4).mul(1.1).add(0.03))).add(mix(sh.env.sunC, u.colAccent, 0.4).mul(foot)).add(sh.env.sunC.mul(glint));
  return finish(col, at, V, dist, sh.mistI(V, dist));
};

export function seedsOf(kit, P, field) {
  const { S, T, U, sh, sst: sstN } = kit;
  const {
    Fn, float, vec2, vec3, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, length, floor, abs, cross, cameraPosition, instanceIndex, select,
  } = S;
  const normalize = unitOf(S);
  const { G, A, other, finish } = field;
  const own = (i, n) => kit.lib.h11(i.mul(3.17).add(n * 11.3 + 1.7));
  const { swarm } = P.play;

  // the seeds: where each one is, which way it is headed and how much of it there is, from the swarm's table (./swarm.js)
  const table = new T.DataTexture(swarm.table, 2, SEEDS.count, T.RGBAFormat, T.FloatType);
  table.minFilter = T.NearestFilter;
  table.magFilter = T.NearestFilter;
  table.needsUpdate = true;
  const row = (k) => S.textureLoad(table, S.ivec2(k, S.int(instanceIndex)));
  const at = row(0).toVar();
  const head = row(1).toVar();
  const z = at.z.add(U.cam.z).toVar();
  const middle = vec3(at.x.add(kit.line(z)), at.y.add(MIDDLE), z).toVar();
  // it hangs from its parachute, which the wind of its flight presses back
  const axis = normalize(vec3(0, 0.62, 0).sub(head.xyz.mul(0.8))).toVar();
  const e1 = normalize(cross(axis, vec3(0.31, 0.02, 1))).toVar();
  const e2 = cross(axis, e1).toVar();
  const size = head.w.mul(0.5).add(0.85).mul(at.w).toVar();
  const turn = head.w.mul(40).add(U.t.mul(head.w.sub(0.5)).mul(1.4)).toVar();
  const no = float(instanceIndex).mul(3).div(SEEDS.count).floor();
  const kicked = exp(max(U.play.kick.x, 0).mul(-6)).mul(U.play.kick.y).mul(U.play.beat.w);

  const fm = kit.material('fluff', { transparent: true });
  const w0 = positionGeometry.x;
  const r0 = positionGeometry.y;
  const spoke = e1.mul(cos(w0.add(turn))).add(e2.mul(sin(w0.add(turn))));
  const f0 = middle.add(spoke.mul(r0.mul(size))).add(axis.mul(r0.mul(r0).mul(0.42).mul(size))).toVar();
  const fa = varying(f0, 'fluffAt');
  const fq = varying(S.vec4(w0, r0, head.w, no), 'fluffQ');
  const fs = varying(at.w, 'fluffS');
  fm.positionNode = f0;
  /** What a seed's third of the swarm is coloured in: the sun's own light, the garden's second colour, the accent. */
  const hueOf = (k) => select(k.lessThan(0.5), sh.env.sunC, select(k.lessThan(1.5), other.mul(0.9), kit.u.colAccent.add(0.1)));
  fm.colorNode = Fn(() => {
    const V = fa.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    // thirty hairs, each of its own length, fine at their ends; from afar a soft disc
    const near = sstN(46, 14, dist).toVar();
    const spokes = fq.x.div(TAU).mul(30).toVar();
    const wob = kit.lib.h11(floor(spokes).add(floor(fq.z.mul(97)).mul(31))).toVar();
    const across = abs(S.fract(spokes).sub(0.5)).mul(2).mul(fq.y).toVar();
    const hair = sstN(0.17, 0.05, across).mul(sstN(wob.mul(0.25).add(0.75), wob.mul(0.25).add(0.68), fq.y)).toVar();
    const alpha = mix(sstN(1, 0.2, fq.y).mul(0.3), hair.mul(0.85), near).add(sstN(0.16, 0.06, fq.y).mul(0.7)).toVar();
    const back = pow(max(dot(vd, sh.env.sunDir), 0), 4).mul(1.7).add(0.5);
    const hue = hueOf(floor(fq.w.add(0.5))).toVar();
    const col = hue.mul(sh.env.sunI).mul(back).mul(0.5).add(sh.env.horC.mul(0.4)).add(hue.mul(kicked.mul(0.8).add(0.16)).mul(A.glow.mul(0.6).add(0.4))).toVar();
    // (many far ones lie over each other: there each of them gives less, or a whole swarm is one white line)
    const end = finish(col.mul(near.mul(0.58).add(0.42)), fa, V, dist, sh.mistI(V, dist));
    return S.vec4(end.xyz, S.saturate(alpha).mul(sstN(0, 0.5, fs)).mul(sstN(1.5, 4.5, dist)).mul(sstN(150, 95, dist)).mul(end.w));
  })();
  const fluff = kit.mesh(kit.grid(Float32Array.from({ length: 25 }, (_, i) => (i / 24) * TAU), Float32Array.from([0.01, 0.3, 0.65, 1])), fm, SEEDS.count, 27);
  fluff.geometry.userData.table = table;

  // under it a stalk and the seed itself
  const pm = kit.material('pip');
  const t0 = positionGeometry.y;
  const thick = select(t0.greaterThan(0.72), sin(sstN(0.7, 1, t0).mul(Math.PI)).mul(0.085).add(0.004), float(0.013)).mul(size);
  const round = e1.mul(cos(positionGeometry.x)).add(e2.mul(sin(positionGeometry.x))).toVar();
  const p0 = middle.sub(axis.mul(t0.mul(1.25).mul(size))).add(round.mul(thick)).toVar();
  const pa = varying(p0, 'pipAt');
  const pN = varying(round, 'pipN');
  const pq = varying(vec2(t0, no), 'pipQ');
  pm.positionNode = p0;
  pm.colorNode = Fn(() => {
    const V = pa.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const seed = sstN(0.7, 0.8, pq.x).toVar();
    const hue = hueOf(floor(pq.y.add(0.5)));
    const col = kit.light({ p: pa, n: normalize(pN), vd, alb: mix(vec3(0.5, 0.48, 0.4), vec3(0.16, 0.09, 0.04), seed), rough: float(0.5), mirror: vec3(0), emit: hue.mul(seed).mul(kicked.mul(0.5).add(0.06)) });
    return finish(col, pa, V, dist, sh.mistI(V, dist));
  })();
  const pips = kit.mesh(kit.grid(Float32Array.from({ length: 6 }, (_, i) => (i / 5) * TAU), Float32Array.from([0, 0.4, 0.7, 0.76, 0.83, 0.9, 0.96, 1])), pm, SEEDS.count);

  // the drop that hangs near: round, a little longer upward, trembling with the bass
  const hang = S.uniform(new T.Vector4(0, 0, -20, 0));
  const lens = skyDropOf(kit, finish);
  const bm = kit.material('bead', { side: T.FrontSide });
  const g = positionGeometry;
  const shake = sin(U.t.mul(5.3)).mul(U.swing).mul(0.05);
  const bz = U.cam.z.add(hang.z);
  const b0 = vec3(kit.line(bz).add(hang.x), hang.y.add(MIDDLE), bz).add(vec3(g.x.mul(shake.add(1)), g.y.mul(float(1.04).sub(shake)).add(max(g.y, 0).pow(3).mul(0.16)), g.z.mul(shake.add(1))).mul(hang.w)).toVar();
  const ba = varying(b0, 'beadAt');
  const bN = varying(positionGeometry, 'beadN');
  bm.positionNode = b0;
  bm.colorNode = Fn(() => lens(ba, bN))();
  const bead = kit.mesh(new T.IcosahedronGeometry(1, 6), bm);

  // the dew that jumps on the snare: each time from other places beside the way, up in an arc and down again
  const LEAPS = 90;
  const REACH = 62;
  const leaps = kit.cards('leaps', LEAPS, (i) => {
    const hit = U.play.snare.z;
    const h = (k) => kit.lib.h11(i.mul(1.73).add(S.mod(hit, 61).mul(7.31)).add(k * 13.7));
    const age = max(U.play.snare.x.sub(h(1).mul(0.06)), 0).toVar();
    const s = select(h(2).lessThan(0.5), float(-1), float(1));
    const d = s.mul(h(3).mul(CLEAR + 2).add(3)).toVar();
    // (its place stays while the flight goes by)
    const q = h(4).mul(REACH);
    const lz = U.cam.z.sub(S.mod(U.cam.z.sub(q).add(3), REACH)).add(3).toVar();
    const y = G(d, lz).add(h(5).mul(3.6).add(0.4)).add(age.mul(h(6).mul(6).add(5.5))).sub(age.mul(age).mul(9.5));
    return vec3(kit.line(lz).add(d).add(age.mul(h(7).sub(0.5)).mul(3)), y, lz);
  }, (i) => own(i, 8).mul(0.13).add(0.07).mul(sstN(0, 0.05, U.play.snare.x)).mul(sstN(1.25, 0.8, U.play.snare.x)).mul(min(U.play.snare.y.mul(1.4), 1)).mul(U.play.beat.w), (i, q, dist) => {
    const r = length(q).toVar();
    const lit1 = exp(length(q.sub(vec2(0.3, 0.38))).mul(-8)).mul(3).add(exp(length(q.add(vec2(0.2, 0.45))).mul(-4.5)).mul(0.7)).add(pow(r, 5).mul(0.5)).add(0.08);
    const c = mix(sh.env.sunC, select(own(i, 9).lessThan(0.5), other, kit.u.colAccent), 0.35);
    return S.vec4(c.mul(lit1).mul(sh.env.sunI.mul(0.6).add(0.5)).mul(sstN(1, 0.92, r)).mul(sstN(1.5, 5, dist)), 1);
  }, { order: 28 });

  /** A mesh is drawn while there is something of it (its geometry's range is empty otherwise; the renderer keeps all it made for it). */
  const show = (mesh, on) => mesh.geometry.setDrawRange(0, on ? Infinity : 0);
  return {
    objects: [fluff, pips, bead, leaps],
    update(frame, s, pulse, song) {
      const { drop, pose } = P.play;
      const flies = pose[K.home] < 1;
      if (flies) table.needsUpdate = true;
      for (const mesh of [fluff, pips]) show(mesh, flies);
      hang.value.set(drop[0], drop[1], -drop[2], drop[3]);
      show(bead, drop[3] > 0.01);
      show(leaps, song.snares[0].age < 1.4 && song.snares[0].amp > 0);
    },
    dispose: () => table.dispose(),
  };
}
