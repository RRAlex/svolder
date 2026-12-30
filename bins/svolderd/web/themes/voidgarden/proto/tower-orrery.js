/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The planets (a form of the clock tower, ./tower-forms.js): the works are a model of the heavens. Suns stand on columns to both sides of the way, each
// on a great toothed wheel that lies flat, and long brass arms carry its planets round it: banded ones, one with a ring, one of seas and
// land, one of ice, a moon with its craters, each lit from its own sun. The night about them is a chart: its stars joined by lines of gold.
//
// The planets go a step on every beat. `stair` calls them all to the way, where they climb and fall on both sides; `days` lets them race.

import { byMusic, createRoles } from './roles.js';
import {
  STEP, TAU,
} from './tower-forms.js';
import { mod as modOf } from '../num.js';

/** How far apart the suns stand, on alternate sides, and how far from the way; how many there are. */
const APART = 46;
const ASIDE = 27;
const SUNS = 7;
/** The planets of a sun: how far out, how high, how big, how fast. */
const PLANETS = Object.freeze([[6.4, 1.6, 0.85, 4.2], [9.6, -1.2, 1.35, 2.6], [13.6, 3.4, 2.15, 1.6], [19, -10.6, 1.7, 1.05], [23.6, 12.6, 2.9, 0.7]]);
const LOW = -13.4;

export default {
  dens: 0.0036,
  build({ kit, side: stand, tools, size, seed, mood }) {
    const { T, S, U, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, floor, fract, mod, varying, positionGeometry, normalGeometry, instanceIndex, select, clamp, step, atan, sqrt,
    } = S;
    const {
      W0, W1, stairZ, turn, sun, glowing, ahead, view, metal, actAmb, actEnv, wheelOf,
    } = tools;
    const world = (p) => kit.toWorld(p);
    const g = positionGeometry; const gn = normalGeometry;
    const BIG = size.planets;
    const own1 = Math.floor(Math.abs(seed)) + 5;
    const roles = createRoles(kit, { ...byMusic(mood, kit.rndJs(own1, 152)), ways: ['night'], wood: 45 });
    const hall = W0.y;
    const gold = mix(vec3(1, 0.72, 0.36), roles.low, 0.3);
    const sunC = mix(vec3(1, 0.78, 0.46), roles.light, 0.6);
    const shine = sun.mul(0.45).add(0.55).min(1.5);

    // ---- the night: three colours of it, a river of dust through it, and the chart ----
    const lean = kit.rndJs(Math.floor(Math.abs(seed)) + 3, 101) * TAU;
    const pole = normalize(vec3(Math.cos(lean) * 0.75, 0.62, Math.sin(lean) * 0.4 - 0.35));
    const airOf = (rd) => mix(mix(roles.high, roles.low, 0.75).mul(0.05), roles.high.mul(0.068), sst(-0.6, 0.75, dot(rd, normalize(vec3(0.5, 0.4, -0.8))))).mul(hall.mul(0.4).add(0.6));
    kit.sky = airOf;
    kit.heaven = (rd) => {
      const col = airOf(rd).toVar();
      // the river: dust and gas along a great circle, lit in the scene's colours
      const h = dot(rd, pole).toVar();
      const a = rd.sub(pole.mul(h)).toVar();
      const across = normalize(S.cross(pole, vec3(0.3, 0.2, 1)));
      const round = atan(dot(a, S.cross(pole, across)), dot(a, across)).div(TAU).toVar();
      const uv = vec2(round.mul(2.2), h.mul(0.8)).toVar();
      const n1 = kit.rel(uv).x.toVar();
      const n2 = kit.rel(uv.mul(3.1).add(n1.mul(0.35))).x.toVar();
      const gas = n1.mul(0.6).add(n2.mul(0.4)).toVar();
      const river = exp(h.mul(h).mul(-9)).toVar();
      const veil = sst(0.36, 0.72, gas).mul(river).toVar();
      const dark = sst(0.46, 0.62, kit.rel(uv.mul(1.9).add(0.43)).x).mul(exp(h.mul(h).mul(-46)));
      col.addAssign(mix(mix(roles.high, roles.small, sst(0.35, 0.6, n1)), roles.low, sst(0.52, 0.78, n2)).mul(veil).mul(dark.mul(-0.85).add(1)).mul(veil.mul(0.6).add(0.3)));
      // the chart: circles of height and of hour about the pole, and the stars on it, joined by lines
      const lat = S.asin(clamp(h, -1, 1)).div(TAU).mul(24).toVar();
      const lon = round.mul(24).toVar();
      const edge = (v, w) => sst(w, w * 0.3, abs(fract(v.add(0.5)).sub(0.5)));
      const thin = cos(lat.mul(TAU / 24)).max(0.12).toVar();
      const lines = max(edge(lat, 0.012), edge(lon, 0.012).mul(sst(5.6, 5.2, abs(lat)))).mul(0.3);
      const tick = edge(lat.mul(1), 0.05).mul(edge(lon.mul(10), 0.09)).mul(0.6);
      const id = floor(lon.add(100)).add(floor(lat.add(20)).mul(31)).toVar();
      const spot = (k) => vec2(kit.rnd(id, 102 + k * 2), kit.rnd(id, 103 + k * 2)).mul(0.7).add(0.15);
      const q = vec2(fract(lon.add(100)), fract(lat.add(20))).toVar();
      const seg = (p, b) => { const w = b.sub(p); const t = clamp(dot(q.sub(p), w).div(dot(w, w)), 0, 1); return length(q.sub(p).sub(w.mul(t)).mul(vec2(thin, 1))); };
      const [s0, s1, s2, s3] = [0, 1, 2, 3].map((k) => spot(k).toVar());
      const has = step(0.58, kit.rnd(id, 111));
      const d = min(min(seg(s0, s1), seg(s1, s2)), seg(s2, s3)).toVar();
      const joined = sst(0.008, 0.002, d).mul(has).mul(0.7);
      const star = (p, k) => { const w = length(q.sub(p).mul(vec2(thin, 1))).toVar(); return exp(w.mul(w).mul(-9000)).mul(1.9 + k * 0.8).add(exp(w.mul(-70)).mul(0.16)); };
      const stars = star(s0, 2).add(star(s1, 0)).add(star(s2, 1)).add(star(s3, 0)).mul(has.mul(0.75).add(0.25));
      const beat = kit.heard(floor(kit.rnd(id, 112).mul(14)), float(0.1)).max(0).toVar();
      col.addAssign(gold.mul(lines.add(tick).add(joined.mul(beat.mul(1.6).add(0.75)))).mul(0.26).mul(hall));
      col.addAssign(mix(vec3(1), gold, 0.4).mul(stars).mul(beat.mul(1.2).add(0.6)));
      // the small stars
      const p = rd.mul(74).toVar();
      const c = floor(p).toVar();
      const i2 = c.x.mul(13).add(c.y.mul(57)).add(c.z.mul(131)).toVar();
      const f = fract(p).sub(vec3(kit.rnd(i2, 113), kit.rnd(i2, 114), kit.rnd(i2, 115)).mul(0.6).add(0.2)).toVar();
      col.addAssign(mix(vec3(0.8, 0.9, 1), roles.low, kit.rnd(i2, 116).mul(0.6)).mul(exp(dot(f, f).mul(-300))).mul(step(0.72, kit.rnd(i2, 117))).mul(kit.rnd(i2, 118).pow(3).mul(1.3).add(0.12)));
      return col;
    };
    kit.amb = (n, p) => mix(roles.high.mul(0.07), mix(roles.high, roles.small, 0.5).mul(0.13), n.y.mul(0.5).add(0.5)).mul(hall.mul(0.6).add(0.4)).add(actAmb(n, p));
    // what the metal sees: the river as a bright band, the suns to both sides
    kit.env = (r, p, rough) => {
      const soft = rough.mul(0.8).add(0.1).toVar();
      const h = dot(r, pole).div(soft.add(0.16)).toVar();
      const band = exp(h.mul(h).negate());
      const s = abs(r.x).sub(0.72).div(soft).toVar();
      const lit = exp(s.mul(s).negate()).mul(exp(r.y.sub(0.1).div(soft.add(0.12)).pow2().negate()));
      return airOf(r).mul(1.2).add(mix(roles.small, roles.low, sst(-0.4, 0.5, r.z)).mul(band).mul(0.42)).add(sunC.mul(lit).mul(1.5).mul(shine)).add(actEnv(r, p));
    };

    // ---- the suns, their columns, wheels and arms ----
    const sunOf = (i) => {
      const c = kit.cell(i, APART, 1);
      const s = mod(c.id, 2).mul(2).sub(1);
      return { id: c.id, s, x: s.mul(ASIDE), z: c.z };
    };
    const own = (id, k) => kit.rnd(id.mul(5).add(k), 121);
    /** Where the planet `k` of a sun is round it. */
    const angleOf = (id, k, fast) => own(id, k).mul(TAU).add(turn.mul(STEP * 0.052).mul(fast)).add(W1.z.mul(W1.w).mul(fast).mul(0.16).mul(sun.sub(1.4).clamp(0, 0.6).mul(1.6)));
    const parts = [];
    const put = (geometry, tag) => parts.push([geometry, tag]);
    // the column: a turned foot, a fluted shaft, collars where the arms turn about it
    put(kit.turned([[0.01, LOW - 19], [0.2, LOW - 18.4], [0.62, LOW - 17.4], [0.7, LOW - 16.8], [0.5, LOW - 16.1], [0.42, LOW - 15.4], [0.9, LOW - 14.8], [1.5, LOW - 13.6], [1.75, LOW - 12], [1.6, LOW - 10], [1.1, LOW - 7.6], [0.86, LOW - 6], [1.3, LOW - 5.4], [1.35, LOW - 5], [1, LOW - 4.4], [1.9, LOW - 3], [3.6, LOW - 2.2], [3.7, LOW - 1.6], [2.6, LOW - 1.2], [2.2, LOW + 1], [2.7, LOW + 1.4], [2.7, LOW + 1.9], [1.1, LOW + 2.6], [0.8, LOW + 4], [0.78, -4], [0.95, -3.7], [0.5, -3.2], [0.42, 0.6]], 36), 0);
    for (const [, y] of PLANETS) put(kit.turned([[0.4, y - 0.62], [0.98, y - 0.56], [1.05, y - 0.4], [1.05, y + 0.4], [0.98, y + 0.56], [0.4, y + 0.62]], 28), 0);
    put(new T.CylinderGeometry(0.36, 0.42, 14, 16, 1, true).translate(0, 7, 0), 0);
    // the arms, each with its planet's pin and a round weight at the short end
    PLANETS.forEach(([r, y, big], k) => {
      const tag = 1 + k;
      put(new T.CylinderGeometry(0.13, 0.17, r, 10, 1).rotateZ(-Math.PI / 2).translate(r / 2, y, 0), tag);
      put(new T.CylinderGeometry(0.17, 0.17, 3.4, 10, 1).rotateZ(-Math.PI / 2).translate(-1.7, y, 0), tag);
      put(new T.SphereGeometry(0.62 + k * 0.07, 18, 12).translate(-3.5, y, 0), tag);
      put(new T.CylinderGeometry(0.1, 0.1, big * 2.7, 8, 1).translate(r, y, 0), tag);
      put(new T.TorusGeometry(big * 1.24, 0.075, 8, 40).translate(r, y, 0), tag);
      for (const t of [0.34, 0.68]) put(kit.turned([[0.1, -0.24], [0.32, -0.2], [0.32, 0.2], [0.1, 0.24]], 14).rotateZ(Math.PI / 2).translate(r * t, y, 0), tag);
    });
    const frameG = kit.merge(parts);
    const fi = sunOf(float(instanceIndex));
    const part = S.attribute('part', 'float');
    const away = W1.x.oneMinus().max(0); // (the planets are called to the way: their arms fold up)
    const fA = PLANETS.reduce((sum, [, , , fast], k) => sum.add(step(abs(part.sub(1 + k)), 0.25).mul(angleOf(fi.id, k, fast))), float(0)).toVar();
    const spin = (v, a) => vec3(v.x.mul(cos(a)).add(v.z.mul(sin(a))), v.y, v.z.mul(cos(a)).sub(v.x.mul(sin(a))));
    const isArm = step(0.5, part);
    const fP = stand.put(spin(vec3(g.x.mul(mix(float(1), away.mul(0.9).add(0.1), isArm)), g.y, g.z), fA).add(vec3(fi.x, 0, fi.z)), fi.z);
    const fAt = varying(world(fP), 'orreryAt');
    const fN = varying(spin(gn, fA), 'orreryN');
    const fQ = varying(vec4(g, part), 'orreryQ');
    const lit = (p, n, at, k) => { const w = at.sub(p).toVar(); const d2 = dot(w, w).toVar(); return max(dot(n, w.div(sqrt(d2))).add(0.12).div(1.12), 0).mul(k).div(d2.mul(0.006).add(1)); };
    const fS = varying(world(stand.put(vec3(fi.x, 1.2, fi.z), fi.z)), 'orreryS');
    const frame = kit.body('machine-orrery', frameG, {
      place: world(fP), count: SUNS, order: 0,
      colour: () => {
        const p = fAt;
        const { V, near } = view(p);
        const n1 = normalize(fN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const m0 = metal(p, fQ.xyz, n0, V, float(0.92), float(0.35), near);
        const emit = sunC.mul(lit(p, m0.n, fS, 3)).mul(shine).mul(m0.f0.mul(0.55).add(m0.alb));
        return kit.seal(kit.air(kit.light({ p, n: m0.n, V, alb: m0.alb, rough: m0.rough.sub(0.05), f0: m0.f0, ao: sst(LOW - 24, LOW - 2, fQ.y), emit }), p), null, p);
      },
    });
    // the great wheels that lie flat under each sun, one large, one small that drives it
    const flatOf = (i) => { const c = sunOf(floor(i.div(2))); return { ...c, small: mod(i, 2) }; };
    const wi = flatOf(float(instanceIndex));
    const wBig = mix(float(1.22), float(0.62), wi.small);
    const wA = turn.mul(STEP / 13.3).mul(mix(float(0.82), float(-1.62), wi.small)).add(wi.id);
    const flat = (v) => vec3(v.x.mul(cos(wA)).sub(v.y.mul(sin(wA))), v.z, v.x.mul(sin(wA)).add(v.y.mul(cos(wA))));
    const keep = step(S.attribute('part', 'float'), 3.5);
    const wP = stand.put(flat(vec3(g.xy.mul(wBig), g.z.mul(1.3)).mul(keep)).add(vec3(wi.x.add(wi.s.mul(wi.small).mul(4)), float(LOW).add(wi.small.mul(2.2)), wi.z.add(wi.small.mul(21.5)))), wi.z);
    const wAt = varying(world(wP), 'orbitwheelAt');
    const wN = varying(flat(gn), 'orbitwheelN');
    const wQ = varying(vec4(g, abs(gn.z)), 'orbitwheelQ');
    const wheels = kit.body('machine-flatwheels', wheelOf('hoop'), {
      place: world(wP), count: SUNS * 2, order: 0,
      colour: () => {
        const p = wAt;
        const { V, near } = view(p);
        const n1 = normalize(wN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const r = length(wQ.xy).toVar();
        const a = atan(wQ.y, wQ.x).mul(24 / TAU).toVar();
        const face = sst(0.6, 0.95, wQ.w);
        // the signs of the year let into its face: twenty-four marks that burn with their bands
        const mark = sst(0.2, 0.14, abs(fract(a).sub(0.5))).mul(sst(0.36, 0.28, abs(r.sub(12.35)))).mul(face).toVar();
        const run = kit.heard(floor(mod(a.add(48), 24).mul(0.6)), ahead(p.z)).max(0);
        const m0 = metal(p, wQ.xyz, n0, V, float(0.9), sst(12.9, 13.5, r), near);
        const emit = mix(roles.small, roles.low, step(0.5, fract(a.mul(0.5)))).mul(mark).mul(run.mul(3).add(0.4)).mul(glowing.mul(0.5).add(0.5));
        return kit.seal(kit.air(kit.light({ p, n: m0.n, V, alb: m0.alb, rough: m0.rough, f0: m0.f0, emit: emit.add(sunC.mul(m0.f0).mul(0.16).mul(shine).mul(face)) }), p), null, p);
      },
    });

    // ---- the planets ----
    const planetG = kit.merge([[new T.SphereGeometry(1, 34, 22), 0], [new T.RingGeometry(1.36, 2.3, 56, 2).rotateX(-Math.PI / 2), 1]]);
    const pi = float(instanceIndex);
    const k5 = mod(pi, PLANETS.length).toVar();
    const ps = sunOf(floor(pi.div(PLANETS.length)));
    const pick = (j) => PLANETS.reduce((sum, row, k) => sum.add(step(abs(k5.sub(k)), 0.25).mul(row[j])), float(0));
    const [pr, py, pb] = [0, 1, 2].map((j) => pick(j).toVar());
    const pa = PLANETS.reduce((sum, [, , , fast], k) => sum.add(step(abs(k5.sub(k)), 0.25).mul(angleOf(ps.id, k, fast))), float(0)).toVar();
    const homeAt = vec3(ps.x.add(cos(pa).mul(pr)), py, ps.z.sub(sin(pa).mul(pr)));
    // called to the way they climb and fall in two rows, one against the other
    const slot = ps.id.mul(PLANETS.length).add(k5);
    const sz0 = ps.z.sub(k5.mul(APART / PLANETS.length));
    const sz = stairZ.add(sz0.sub(stairZ).mul(0.62));
    const out = clamp(W1.x.mul(1.35).sub(kit.rnd(slot, 125).mul(0.35)), 0, 1.1).mul(sst(12, 24, U.cam.z.sub(sz)));
    const round = slot.mul(TAU / 9).add(W1.z.mul(W1.w).mul(TAU / 8));
    const row = mod(slot, 2).mul(2).sub(1);
    const wayAt = vec3(row.mul(abs(cos(round)).mul(4).add(8.4)), sin(round).mul(6.4), sz);
    const pc = mix(homeAt, wayAt, out);
    const pBig = pb.mul(BIG).mul(mix(float(1), float(1.9).div(pb), out.min(1)));
    const tag = S.attribute('part', 'float');
    const ringed = step(abs(k5.sub(4)), 0.25);
    const tip = 0.42;
    const leanG = (v) => vec3(v.x.mul(Math.cos(tip)).sub(v.y.mul(Math.sin(tip))), v.x.mul(Math.sin(tip)).add(v.y.mul(Math.cos(tip))), v.z);
    const pP = stand.put(leanG(g).mul(pBig).mul(mix(float(1), ringed, tag)).add(pc), ps.z);
    const pAt = varying(world(pP), 'planetAt');
    const pN = varying(leanG(gn), 'planetN');
    const pQ = varying(vec4(g, tag), 'planetQ');
    const pK = varying(vec3(k5, slot, out), 'planetK');
    const pS = varying(world(stand.put(vec3(ps.x, 1.2, ps.z), ps.z)), 'planetS');
    const planets = kit.body('machine-planets', planetG, {
      place: world(pP), count: SUNS * PLANETS.length, order: 0,
      colour: () => {
        const p = pAt;
        const { V, near } = view(p);
        const n1 = normalize(pN).toVar();
        const isRing = step(0.5, pQ.w).toVar();
        const n0 = mix(n1, n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))), isRing).toVar();
        const k = floor(pK.x.add(0.5)).toVar();
        const id = floor(pK.y.add(0.5)).toVar();
        // it turns about itself
        const day = turn.mul(0.05).add(id);
        const q0 = normalize(pQ.xyz).toVar();
        const q = vec3(q0.x.mul(cos(day)).sub(q0.z.mul(sin(day))), q0.y, q0.x.mul(sin(day)).add(q0.z.mul(cos(day)))).toVar();
        const lon = atan(q.z, q.x).div(TAU).toVar();
        const uv = vec2(lon.mul(3), q.y.mul(0.8)).toVar();
        const c1 = mix(roles.low, roles.small, kit.rnd(id, 126).mul(0.8)).toVar();
        const c2 = mix(roles.high, roles.small, kit.rnd(id, 127).mul(0.7)).toVar();
        const alb = vec3(0).toVar();
        const rough = float(0.5).toVar();
        const n = n0.toVar();
        const rel3 = kit.rough3(q.mul(2.1).add(id), n0, float(0.14), near.mul(0.4).add(0.6));
        S.If(isRing.greaterThan(0.5), () => {
          const r = length(pQ.xz).toVar();
          const groove = kit.rel(vec2(r.mul(0.42), 0.3)).x.mul(0.6).add(kit.rel(vec2(r.mul(1.7), 0.7)).x.mul(0.5)).toVar();
          alb.assign(mix(c2, mix(c1, vec3(1, 0.9, 0.75), 0.4), groove).mul(sst(0.34, 0.5, groove).mul(0.8).add(0.12)));
        }).ElseIf(k.lessThan(0.5), () => {
          // a moon: pale, with craters
          const cr = kit.rel(uv.mul(0.7)).x.toVar();
          alb.assign(mix(vec3(0.36, 0.34, 0.33), vec3(0.84, 0.8, 0.74), cr));
          n.assign(rel3.n);
          rough.assign(0.8);
        }).ElseIf(k.lessThan(1.5), () => {
          // seas and land under cloud
          const land = sst(0.5, 0.54, kit.rel(uv.mul(0.62).add(id.mul(0.13))).x.mul(0.7).add(rel3.h.mul(0.3))).toVar();
          const cloud = sst(0.5, 0.7, kit.rel(uv.mul(1.4).add(vec2(U.t.mul(0.004), 0.4))).x).toVar();
          alb.assign(mix(mix(c2.mul(0.42), mix(c1.mul(0.6), vec3(0.4, 0.32, 0.18), 0.4), land), vec3(0.95), cloud.mul(0.85)));
          rough.assign(mix(mix(float(0.16), float(0.8), land), float(0.9), cloud));
        }).ElseIf(k.lessThan(3.5).and(k.greaterThan(2.5)), () => {
          // ice, cracked
          const crack = abs(kit.rel(uv.mul(1.1)).x.sub(0.5)).mul(2).toVar();
          alb.assign(mix(c2.mul(0.6).add(0.1), mix(c2, vec3(1), 0.75), sst(0.0, 0.16, crack)));
          rough.assign(0.2);
        }).Else(() => {
          // bands of cloud that shear along each other, and a storm
          const wave = kit.rel(vec2(lon.mul(3).add(q.y.mul(0.6)), q.y.mul(0.5))).x.sub(0.5).toVar();
          const b = q.y.mul(5.2).add(wave.mul(1.5)).add(kit.rel(vec2(lon.mul(6), q.y.mul(1.9))).x.sub(0.5).mul(0.6)).toVar();
          const band = kit.rel(vec2(b.mul(0.13), id.mul(0.21))).x.toVar();
          const eye = length(vec2(fract(lon.add(0.5)).sub(0.5).mul(6.2), q.y.add(0.34).mul(3.4))).toVar();
          const storm = sst(0.62, 0.3, eye).toVar();
          alb.assign(mix(mix(c2, c1, sst(0.34, 0.62, band)), mix(c1, vec3(1, 0.94, 0.84), 0.75), sst(0.55, 0.8, band)).mul(0.86));
          alb.assign(mix(alb, mix(roles.small, vec3(1, 0.85, 0.7), sin(eye.mul(22)).mul(0.2).add(0.3)), storm.mul(0.85)));
          rough.assign(0.42);
        });
        // its own sun on it, soft at the edge of night, and a line of air about it
        const from = mix(pS, U.cam.add(vec3(0, 7, -4)), clamp(pK.z, 0, 1)).toVar();
        const to = normalize(from.sub(p)).toVar();
        const d = dot(n, to).toVar();
        const lightOn = sst(-0.12, 0.85, d).toVar();
        const flatOn = abs(dot(n0, to)).mul(0.6).add(0.4);
        const rim = pow(float(1).sub(abs(dot(n0, V))), 3).mul(sst(-0.5, 0.6, dot(n0, to))).mul(isRing.oneMinus());
        const emit = alb.mul(sunC).mul(mix(lightOn, flatOn, isRing)).mul(2.1).mul(shine).add(mix(c2, sunC, 0.5).mul(rim).mul(1.3).mul(shine));
        return kit.seal(kit.air(kit.light({ p, n, V, alb, rough, f0: vec3(0.04), gloss: isRing.oneMinus(), emit }), p), null, p);
      },
    });

    // ---- the suns themselves, and their light about them ----
    const bi = sunOf(float(instanceIndex));
    const bBand = kit.heard(mod(bi.id.mul(3), 7).add(7).mod(7), ahead(bi.z)).max(0);
    const bR = size.suns;
    const bP = stand.put(g.mul(bBand.mul(0.09).add(bR)).add(vec3(bi.x, 1.2 + 9.6, bi.z)), bi.z);
    const bAt = varying(world(bP), 'sunAt');
    const bN = varying(gn, 'sunN');
    const bK = varying(vec2(bBand, bi.id), 'sunK');
    const suns = kit.body('machine-suns', new T.SphereGeometry(1, 40, 24), {
      place: world(bP), count: SUNS, order: 0, side: T.FrontSide,
      colour: () => {
        const p = bAt;
        const { V } = view(p);
        const n = normalize(bN).toVar();
        const face = abs(dot(n, V)).toVar();
        // cells that boil, darker toward the rim
        const uv = vec2(atan(n.z, n.x).div(TAU).mul(4), n.y).toVar();
        const boil = kit.rel(uv.mul(0.7).add(vec2(U.t.mul(0.005), U.t.mul(0.004)))).x.mul(0.6).add(kit.rel(uv.mul(2.1).sub(vec2(U.t.mul(0.009), 0))).x.mul(0.5)).toVar();
        const hot = mix(mix(roles.low, vec3(1, 0.42, 0.12), 0.45), mix(vec3(1, 0.93, 0.74), roles.low, 0.12), sst(0.3, 0.75, boil.mul(0.7).add(face.mul(0.36))));
        return kit.seal(kit.air(hot.mul(face.mul(0.9).add(0.75)).mul(bK.x.mul(0.7).add(1)).mul(shine).mul(1.7), p), null, p);
      },
    });
    const glows = kit.cards('machine-sunglow', SUNS, (i) => { const c = sunOf(i); return world(stand.put(vec3(c.x, 10.8, c.z), c.z)); }, () => float(15), (i, q, dist) => {
      const r = length(q).toVar();
      const ray = atan(q.y, q.x).toVar();
      const fan = pow(abs(cos(ray.mul(6).add(sin(ray.mul(5)).mul(0.6)))), 4).mul(0.4).add(0.6);
      return sunC.mul(exp(r.mul(-5.2)).mul(0.9).mul(fan).add(exp(r.mul(-13)).mul(1.1))).mul(sst(1, 0.72, r)).mul(sst(2, 9, dist)).mul(shine).mul(0.62);
    }, { order: 28 });

    // ---- the orbits: a line of light round each sun for each planet, brightest behind it ----
    const oi = float(instanceIndex);
    const ok = mod(oi, PLANETS.length).toVar();
    const oc = sunOf(floor(oi.div(PLANETS.length)));
    const pickO = (j) => PLANETS.reduce((sum, r, k) => sum.add(step(abs(ok.sub(k)), 0.25).mul(r[j])), float(0));
    const [oR, oY] = [pickO(0), pickO(1)];
    const oA0 = PLANETS.reduce((sum, [, , , fast], k) => sum.add(step(abs(ok.sub(k)), 0.25).mul(angleOf(oc.id, k, fast))), float(0));
    const oA = oA0.sub(g.x.mul(TAU));
    const mid = vec3(oc.x.add(cos(oA).mul(oR)), oY, oc.z.sub(sin(oA).mul(oR)));
    const least = max(float(0.045), length(world(mid).sub(U.cam)).mul(0.0009));
    const oP = stand.put(mid.add(vec3(cos(oA), 0, sin(oA).negate()).mul(g.y).mul(least)).add(vec3(0, g.y.mul(least).mul(0.6), 0)), oc.z);
    const oAt = varying(world(oP), 'orbitAt');
    const oQ = varying(vec4(g.x, g.y, ok, float(0.045).div(least)), 'orbitQ');
    const orbits = kit.body('machine-orbits', kit.grid(kit.span(96, 0, 1), Float32Array.from([-1, 1])), {
      place: world(oP), count: SUNS * PLANETS.length, additive: true, order: 18,
      colour: () => {
        const { dist } = view(oAt);
        const k = floor(oQ.z.add(0.5));
        const run = kit.heard(k.mul(2.6).add(1), oQ.x.mul(0.5)).max(0);
        const tone = mix(roles.small, roles.low, step(0.5, fract(k.mul(0.5))));
        const trail = exp(oQ.x.mul(-5)).mul(1.5).add(0.22);
        return kit.seal(tone.mul(trail).mul(run.mul(1.5).add(0.6)).mul(oQ.w).mul(float(1).sub(oQ.y.mul(oQ.y))).mul(exp(dist.mul(U.dens).mul(-1.6))).mul(W1.x.oneMinus().max(0)).mul(glowing.mul(0.4).add(0.6)));
      },
    });

    const wrap = (x, c, w) => mod(x.sub(c), w).sub(w / 2).add(c);
    const motes = kit.cards('machine-stardust', 220, (i) => vec3(
      wrap(kit.rnd(i, 251).mul(46).add(sin(U.t.mul(0.2).add(i)).mul(1.6)), U.cam.x, 46), wrap(kit.rnd(i, 252).mul(30).add(U.t.mul(0.15)), U.cam.y, 30), wrap(kit.rnd(i, 253).mul(70), U.cam.z.sub(32), 70),
    ), (i) => kit.rnd(i, 254).mul(0.02).add(0.012), (i, q, dist, p) => mix(sunC, roles.small, step(0.6, kit.rnd(i, 255))).mul(kit.disc(q)).mul(sst(1, 4, dist)).mul(sst(66, 30, dist)).mul(U.high.mul(0.6).add(0.3)).mul(stand.stands(p.z)));

    return {
      objects: [frame, wheels, planets, suns, orbits, glows, motes],
      roles,
      rest: () => roles.rest(),
      update(s) { roles.step(s.dt); },
      sunAt: (p, n) => sunC.mul(max(dot(n, normalize(vec3(-0.5, 0.6, 0.6))), 0)).mul(0.5).mul(shine),
      lamps(s) {
        const { m } = kit;
        const first = Math.floor(s.z / APART) + 1;
        return [0, 1, 2, 3, 4, 5].map((k) => {
          const id = first - k;
          const dir = modOf(id, 2) * 2 - 1;
          const z = id * APART;
          const c = roles.tone(0, 0).clone();
          c.r = c.r * 0.45 + 0.55; c.g = c.g * 0.45 + 0.4; c.b = c.b * 0.45 + 0.24;
          const near = Math.min(1, Math.max(0, (s.z - z + 44) / 20)) * Math.min(1, Math.max(0, (z - s.z + 4.6 * APART) / 40));
          return [dir * ASIDE, 10.8, z, 7, c, (0.8 + 0.8 * Math.max(0, m.x[modOf(id * 3, 7)])) * near * (0.45 + 0.55 * W0.value.x), 1];
        });
      },
      solid: (x, y) => Math.abs(y) > 8.8 || Math.abs(x) > 10,
    };
  },
};
