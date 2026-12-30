/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sea, seen from inside: a moving skin of light overhead with the sky in its round window, shafts that lean through the
// water, a floor of rippled sand between reefs with the light's net running over it, kelp, a ball of fish that opens on the
// kicks, slow rays in the murk, jellyfish that are lamps, and bubbles that leave the floor with the bass.
//
// It has four forms (./sea-forms.js has their numbers and what in the music brings each): that open water, a wood of kelp (./sea-kelp.js), a canyon
// of coral (./sea-canyon.js) and the deep where no light comes from above (./sea-deep.js). What the one has shrinks or sinks as what the other has
// grows, thing by thing, the near ones first (`grow`).
//
// The room's numbers: y 0 the flight's axis, the sand near `FLOOR`, the skin at `SKIN`.

import { canyonOf } from './sea-canyon.js';
import { deepOf } from './sea-deep.js';
import { FLOOR, FORMS, OPEN, ROOMS, SKIN, SWIM, liveOf, schoolsOf, sizesOf, sq } from './sea-forms.js';
import { woodOf } from './sea-kelp.js';
import { FISH, K, createPlay } from './sea-play.js';
import { opposite } from './shades.js';
import { smooth as ease } from '../num.js';

const JELLY = Object.freeze({ step: 26, count: 12, arms: 9 });
const MANTA = 4;
const TAU = Math.PI * 2;

export default {
  name: 'sea2',
  forms: FORMS,
  room: OPEN,
  path: Object.freeze({ wave1: 18, len1: 420, wave2: 6, len2: 163 }),
  dens: 0.0135,
  scatter: 0.011,
  build(kit, seed, random, forms, mood) {
    const [first, second] = forms ?? ['open', 'open'];
    const has = (name) => name === first || name === second;
    const N = sizesOf(mood, random);
    const { T, S, U, u, sst } = kit;
    const {
      float, vec2, vec3, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, sqrt, floor, fract, mod, cross, varying, positionGeometry, normalGeometry, cameraPosition, instanceIndex, select,
    } = S;
    const off = U.seed;
    const world = (p) => kit.toWorld(p);
    const change = S.uniform(0);
    const whole = S.uniform(0);
    const stay = S.uniform(1);
    /** What the play (./sea-play.js) makes of the sea: `day` how much of the day there is, `shaft` where all of the light is narrowed to, on the plane the
     * shafts are drawn on, and how far, `ray` the great ray's place and how much of it there is, `lit` how much light the fish have of their own. */
    const play = createPlay(seed);
    const A = { day: S.uniform(1), shaft: S.uniform(new T.Vector3()), ray: S.uniform(new T.Vector4(0, 0, -80, 0)), lit: S.uniform(0) };
    /** What goes on with the music (./sea-forms.js): `lamps` how bright what lives in the deep is. */
    const now1 = liveOf(mood);
    N.lamps = S.uniform(now1.lamps);
    /** How much of a thing of the forms `names` there is, 0 to 1: `own` its own number (0 to 1), `z` its place. */
    const grow = (names, own, z) => {
      const [a, b] = [names.includes(first), names.includes(second)];
      if (a === b) return float(a ? 1 : 0);
      const w = sst(0, 1, change.mul(1.75).sub(float(own).mul(0.4)).sub(S.clamp(U.cam.z.sub(z).div(200), 0, 1).mul(0.35))).mul(select(float(own).lessThan(stay), 1, 0));
      return a ? float(1).sub(w) : w;
    };
    const share = (name) => (first === name ? (second === name ? float(1) : float(1).sub(whole)) : second === name ? whole : float(0));
    /** What is left of the light from above. */
    const lit = has('deep') ? float(1).sub(share('deep')) : float(1);
    // (between the walls of the canyon there is no room for the sand to wander)
    const meander = (z) => sin(z.mul(0.031).add(off)).mul(4.5).mul(float(1).sub(share('canyon')));

    // the water's colours: the palette's first colour pulled a little to the sea, its second in the deep
    // water stays water: a warm cover colours what lives in it, not the sea itself
    const warm = S.clamp(u.colA.x.sub(u.colA.z).mul(1.2), 0, 1);
    const above = mix(u.colA, vec3(0.16, 0.52, 0.62), warm.mul(0.46).add(0.3)).mul(0.6);
    const bright = above.mul(lit).mul(A.day);
    const deep = mix(u.colB, vec3(0.03, 0.2, 0.34), warm.mul(0.4).add(0.36)).mul(0.05).mul(lit.mul(0.62).add(0.38)).mul(A.day.mul(0.6).add(0.4));
    // the sea's second colour, at a brightness of one: the one of the set that stands furthest from the water's. Some of the shafts have it, and
    // the far water to one side
    const from = new T.Color();
    const second1 = S.uniform(new T.Vector3(1, 1, 1)).onRenderUpdate((_, self) => {
      const { r, g, b } = u.colA.value;
      from.setRGB(r * 0.6 + 0.08, g * 0.6 + 0.2, b * 0.6 + 0.26);
      opposite(self.value, from, [u.colAccent.value, u.colB.value, turnedOf(T, u.colA.value)]);
    });
    const LUMA = vec3(0.2126, 0.7152, 0.0722);
    const across = second1.mul(dot(bright, LUMA));
    const toSun = normalize(vec3(U.tilt.x.negate(), 1, U.tilt.y.negate()));
    const sideOf = random() < 0.5 ? -1 : 1;
    kit.sky = (rd) => {
      const up = rd.y.mul(0.5).add(0.5);
      const near = pow(max(dot(rd, toSun), 0), 3);
      const aside = exp(sq(rd.y.sub(0.06).mul(3.2)).negate()).mul(sst(-0.35, 0.85, rd.x.mul(sideOf).sub(rd.z.mul(0.35))));
      return mix(deep, bright.mul(0.26), sst(0.36, 1, up)).add(bright.mul(near).mul(0.42)).add(across.mul(aside).mul(0.2)).mul(U.loud.mul(0.35).add(0.82));
    };
    kit.amb = (n) => mix(deep.mul(1.3), bright.mul(0.42), n.y.mul(0.5).add(0.5));
    kit.env = (r) => mix(deep, bright.mul(0.95), sst(-0.1, 0.85, r.y));

    // the light that comes down: drawn on the skin, slid along the sun's lean
    const down = (p) => p.xz.add(U.tilt.mul(p.y.sub(U.axis.y)));
    const shaftAt = (q) => {
      const a = kit.n3(vec3(q.mul(0.13).add(vec2(U.t.mul(0.09), 0)), U.t.mul(0.16)));
      const b = kit.n3(vec3(q.mul(0.36).add(7), U.t.mul(0.27)));
      return sst(0.47, 0.86, a.mul(0.66).add(b.mul(0.42)));
    };
    /** The one shaft a build leaves, at the place `q` of that plane. */
    const oneShaft = (q, r) => { const v = q.sub(A.shaft.xy); return exp(dot(v, v).div(-r * r)); };
    const falling = (rd, L) => {
      const sum = float(0).toVar();
      const reach = min(L, 74).toVar();
      const N = 9;
      S.Loop(N, ({ i }) => {
        const t = reach.mul(float(i).add(0.55).div(N)).toVar();
        const p = cameraPosition.add(rd.mul(t)).toVar();
        const y = p.y.sub(U.axis.y);
        const q = down(p).toVar();
        sum.addAssign(mix(shaftAt(q), oneShaft(q, 3.3).mul(6.5), A.shaft.z).mul(exp(t.mul(U.dens).mul(-1.25))).mul(sst(-15, 24, y).mul(0.85).add(0.1)).mul(sst(SKIN + 1, SKIN - 1, y)));
      });
      const phase = sq(sq(max(dot(rd, toSun), 0))).mul(0.9).add(0.42);
      // (which shafts are of the second colour, by where they fall)
      const which = sst(0.47, 0.6, kit.n3(vec3(down(cameraPosition.add(rd.mul(reach.mul(0.5)))).mul(0.045), off)));
      return mix(bright.add(0.05), across.mul(1.5).add(0.04), which.mul(0.8)).mul(sum).mul(reach.div(N)).mul(phase).mul(0.021).mul(U.swing.mul(1.1).add(0.75));
    };
    kit.shafts = first === 'deep' && second === 'deep' ? null : !has('deep') ? falling : S.Fn(([rd, L]) => {
      const out = vec3(0).toVar();
      S.If(lit.greaterThan(0.002), () => { out.assign(falling(rd, L)); });
      return out;
    });
    /** The shafts on the way to `p`, worked out at a mesh's corners, for what is broad and has many of them; `through` the air with them. */
    const shaftsAt = (p, tag) => { const W = p.sub(cameraPosition); const L = length(W); return kit.shafts ? varying(kit.shafts(W.div(L), L), `${tag}Shaft`) : vec3(0); };
    const through = (col, p, shafts) => kit.thin(col, p, kit.lampGlow(p).add(shafts));
    /** The sun on a point: leaning light, netted, thinner with depth. */
    const sun = (p, n, soft = 0) => {
      const y = p.y.sub(U.axis.y);
      const net = kit.caustic(down(p).mul(0.34), U.t.mul(0.75)).mul(1.5).add(0.32).mul(mix(float(1), oneShaft(down(p), 5).mul(5).add(0.5), A.shaft.z));
      const f = max(dot(n, toSun).add(soft).div(1 + soft), 0);
      return mix(vec3(1), mix(bright, across.mul(1.2), sst(0.47, 0.6, kit.n3(vec3(down(p).mul(0.045), off))).mul(0.7)).mul(1.6), 0.5).mul(net).mul(f).mul(sst(-24, 30, y).mul(1.1).add(0.35)).mul(U.loud.mul(0.4).add(0.8)).mul(lit);
    };

    // (in the deep everything is a little lit by what lives round it: enough to see a shape by)
    // by two lights of two colours, from below on the one side and from ahead on the other, so it keeps its form
    N.gleam = (n) => u.colA.mul(max(dot(n, normalize(vec3(0.62, -0.42, 0.66))), 0)).mul(0.75).add(mix(u.colAccent, u.colB, 0.35).mul(max(dot(n, normalize(vec3(-0.8, 0.45, 0.4))), 0)).mul(0.6)).add(u.colB.mul(0.05)).mul(U.loud.mul(0.4).add(0.8)).mul(A.day);
    // (between the walls the light is thrown to and fro: no side of a coral is black)
    N.fill = above.mul(0.32).add(u.colAccent.mul(0.1)).add(0.06).mul(lit).mul(A.day);
    // the floor: how much reef stands on it, and how much of its waves is left
    const reefy = share('open').add(share('kelp').mul(0.3)).add(share('canyon').mul(0.12)).add(share('deep').mul(0.22));
    const height = S.Fn(([x, z]) => {
      const d = abs(x.sub(meander(z))).toVar();
      const dune = kit.n3(vec3(x.mul(0.055), z.mul(0.07), off)).mul(3.4).add(kit.n3(vec3(x.mul(0.19), z.mul(0.16), off.add(5))).mul(0.8));
      const ridge = kit.n3(vec3(x.mul(0.043).add(9), z.mul(0.043), off)).toVar();
      const head = kit.n3(vec3(x.mul(0.15), z.mul(0.15), off.add(2))).toVar();
      const open = sst(8, 22, d).toVar();
      const reef = sst(0.4, 0.72, ridge.mul(0.62).add(head.mul(0.38)).add(sst(18, 50, d).mul(0.2))).mul(open).mul(reefy).toVar();
      const crag = kit.n3(vec3(x.mul(0.47), z.mul(0.47), off.add(3))).mul(2.2).add(kit.n3(vec3(x.mul(1.1), z.mul(1.1), 3)).mul(0.8));
      return dune.add(reef.mul(ridge.mul(17).add(4).add(crag))).add(FLOOR - 1.6);
    });
    const reefAt = (y, x, z) => sst(1.2, 3.4, y.sub(FLOOR).sub(kit.n3(vec3(x.mul(0.055), z.mul(0.07), off)).mul(3.4)));
    const wide = Float32Array.from({ length: 121 }, (_, i) => { const k = i / 60 - 1; return Math.sign(k) * (Math.abs(k) * 34 + Math.abs(k) ** 3 * 72); });
    const fz = kit.rowZ(positionGeometry.y, 4);
    const fx = positionGeometry.x;
    const fy = height(fx, fz);
    const fAt = varying(world(vec3(fx, fy, fz)), 'floorAt');
    const fN = varying(kit.bend(normalize(vec3(fy.sub(height(fx.add(0.7), fz)).div(0.7), 1, fy.sub(height(fx, fz.add(0.7))).div(0.7))), fz), 'floorN');
    const fShaft = shaftsAt(world(vec3(fx, fy, fz)), 'floor');
    const fReef = varying(reefAt(fy, fx, fz), 'floorReef');
    /** A reef's own look at `p` (a wall's, all of it): crusts of colour, pale tips, dark hollows, small lives that light with the music. */
    const reefLook = (p, n0, k) => {
      const V = normalize(p.sub(cameraPosition)).toVar();
      const dist = length(p.sub(cameraPosition)).toVar();
      const near = sst(62, 10, dist).toVar();
      const big = kit.rough3(p, n0, float(0.06), k.mul(1.1));
      const mid = kit.rough3(p.add(9), big.n, float(0.24), k.mul(0.8).mul(near.mul(0.6).add(0.4)));
      const crust = kit.n3(p.mul(0.21)).toVar();
      const patch = kit.n3(p.mul(0.9).add(3)).toVar();
      const base = mix(vec3(0.17, 0.13, 0.12), mix(u.colB, vec3(0.3, 0.2, 0.34), 0.4).mul(0.5), sst(0.35, 0.7, big.h));
      const second1 = mix(mix(u.colAccent, vec3(0.8, 0.4, 0.2), 0.25).mul(0.62), u.colA.zxy.mul(0.5), sst(0.44, 0.56, crust));
      const alb = mix(base, second1, sst(0.42, 0.6, patch.mul(0.5).add(mid.c.oneMinus().mul(0.55)))).mul(mid.h.mul(0.8).add(0.5)).add(sst(0.72, 0.9, mid.h).mul(0.12)).mul(0.85).toVar();
      const ao = S.clamp(big.h.mul(1.3).add(mid.h.mul(1.1)).sub(0.42), 0.14, 1).toVar();
      const spot = kit.rel(p.zy.mul(0.17).add(kit.rel(p.zy.mul(0.05)).yz.mul(0.4))).w;
      const polyp = pow(max(float(1).sub(spot.mul(2.1)), 0), 3).mul(near).mul(sst(0.52, 0.66, crust)).mul(sst(0.4, 0.6, patch));
      const glow = mix(u.colAccent, u.colA, patch).mul(polyp).mul(kit.heard(floor(crust.mul(9)).add(4), dist.div(60)).mul(2.4).add(0.15));
      return kit.light({ p, n: mid.n, V, alb, rough: float(0.85), f0: vec3(0.02), ao, emit: alb.mul(sun(p, mid.n, 0.2)).mul(ao).mul(1.9).add(alb.mul(N.fill).mul(ao)).add(glow), gloss: float(0.25) });
    };
    const ground = kit.body('sea2-floor', kit.grid(wide, kit.rows([[-16, 60, 1], [60, 124, 2], [124, 300, 4]])), {
      place: world(vec3(fx, fy, fz)), order: 3,
      colour: () => {
        const p = fAt;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const dist = length(p.sub(cameraPosition)).toVar();
        const near = sst(62, 10, dist).toVar();
        const n0 = normalize(fN).toVar();
        const big = kit.rough3(p, n0, float(0.06), fReef.mul(1.05).add(0.14));
        const mid = kit.rough3(p.add(9), big.n, float(0.24), fReef.mul(0.75).mul(near.mul(0.6).add(0.4)).add(0.05));
        // sand: ripples that bend round each other, and grain
        const w = kit.rel(p.xz.mul(0.021)).toVar();
        const ph = p.z.mul(1.9).add(p.x.mul(0.55)).add(w.x.mul(26)).toVar();
        const ripple = cos(ph).mul(near).mul(0.17);
        const sandN = normalize(mid.n.add(vec3(ripple.mul(0.35), 0, ripple)));
        const grain = kit.rel(p.xz.mul(1.7)).toVar();
        const sandy = mix(vec3(0.62, 0.55, 0.43), vec3(0.4, 0.35, 0.3), w.x).mul(sin(ph).mul(0.09).add(0.9)).mul(grain.x.mul(0.35).add(0.82));
        // the reef: crusts of colour, pale tips, dark hollows
        const crust = kit.n3(p.mul(0.33)).toVar();
        const patch = kit.n3(p.mul(0.9).add(3)).toVar();
        const reefC = mix(vec3(0.16, 0.14, 0.13), mix(mix(u.colB, vec3(0.22, 0.42, 0.44), 0.55).mul(0.55), mix(u.colAccent, u.colA, warm).mul(0.62).add(0.03), sst(0.42, 0.62, crust)), sst(0.4, 0.62, patch.mul(0.55).add(mid.c.oneMinus().mul(0.5))))
          .mul(mid.h.mul(0.8).add(0.5)).add(sst(0.7, 0.9, mid.h).mul(0.12));
        const k = fReef.toVar();
        const alb = mix(sandy, reefC, k).mul(0.8);
        const n = normalize(mix(sandN, mid.n, k)).toVar();
        const ao = mix(float(0.95), S.clamp(big.h.mul(1.3).add(mid.h.mul(1.1)).sub(0.42), 0.14, 1), k);
        // small lives in the crust that light with the music
        const bed = kit.rel(p.xz.mul(0.067).add(p.y.mul(0.05)).add(0.2)).toVar();
        const polyp = pow(max(float(1).sub(kit.rel(p.xz.mul(0.31).add(p.y.mul(0.17))).w.mul(2.1)), 0), 3).mul(k).mul(near).mul(sst(0.58, 0.7, bed.x)).mul(sst(0.75, 0.2, bed.w)).mul(sst(0.45, 0.6, crust));
        const glow = mix(u.colAccent, u.colA, patch).mul(polyp).mul(kit.heard(floor(crust.mul(9)).add(4), dist.div(60)).mul(2.4).add(0.12));
        const col = kit.light({ p, n, V, alb, rough: float(0.85), f0: vec3(0.02), ao, emit: alb.mul(sun(p, n)).mul(ao).mul(1.15).add(glow).add(has('deep') ? alb.mul(share('deep')).mul(u.colB.mul(0.1).add(mix(u.colA, u.colAccent, w.x).mul(kit.front(p.z, 62, 11, 1.1).mul(0.35).add(0.12)))) : vec3(0)), gloss: float(0.25) });
        return kit.seal(through(col, p, fShaft), null, p);
      },
    });

    // (over the deep it is gone: its corners fall together)
    const isSkin = S.step(0.02, lit);
    const skinPlace = vec3(positionGeometry.x.mul(isSkin).add(U.cam.x), U.axis.y.add(SKIN).add(float(1).sub(lit).mul(26)), U.cam.z.sub(positionGeometry.y.mul(isSkin)));
    // the skin from below: the sky in a round window, the deep mirrored outside it
    const sAt = varying(skinPlace, 'skinAt');
    const skin = kit.body('sea2-skin', kit.grid(kit.span(10, -330, 330), kit.span(10, -330, 330)), {
      place: skinPlace, order: 4,
      colour: () => {
        const p = sAt;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const dist = length(p.sub(cameraPosition)).toVar();
        const calm = sst(260, 30, dist).toVar();
        const t = U.t;
        const a = kit.rel(p.xz.mul(0.0105).add(vec2(t.mul(0.008), t.mul(0.011)))).yz;
        const b = kit.rel(p.xz.mul(0.031).add(vec2(t.mul(-0.019), t.mul(0.013))).add(0.4)).yz;
        const c = kit.rel(p.xz.mul(0.093).add(vec2(t.mul(0.031), t.mul(0.027))).add(0.7)).yz;
        const g = a.mul(0.5).add(b.mul(0.42)).add(c.mul(0.26).mul(calm)).mul(U.bass.mul(0.45).add(0.8)).toVar();
        const n = normalize(vec3(g.x.negate(), 1, g.y.negate())).toVar();
        const cosI = max(dot(V, n), 0).toVar();
        const s2 = float(1).sub(cosI.mul(cosI)).mul(1.33 * 1.33).toVar();
        const window0 = sst(1.06, 0.86, s2).toVar();
        const out = normalize(V.mul(1.33).add(n.mul(sqrt(max(float(1).sub(s2), 0)).sub(cosI.mul(1.33))))).toVar();
        const sunAt = pow(max(dot(out, normalize(toSun.mul(vec3(1.5, 1, 1.5)))), 0), 42);
        const sky = mix(bright.mul(1.5).add(0.12), vec3(1.25, 1.22, 1.12).mul(bright.add(0.55)), sst(0.2, 1, out.y)).add(vec3(1.3, 1.2, 1).mul(sunAt).mul(5.5));
        const back = deep.mul(1.1).add(bright.mul(0.1).mul(sst(-0.05, 0.4, n.x.add(n.z)))).add(bright.mul(sq(max(g.x.add(g.y), 0))).mul(0.5));
        return kit.seal(kit.air(mix(back, sky.mul(0.85), window0), p), null, p);
      },
    });

    // the kelp: a stalk of blades, thin and lit through
    const leaves = [];
    for (let k = 0; k < 20; k++) {
      const g = kit.grid(kit.span(4, -1, 1), kit.span(9, 0, 1));
      const P = g.attributes.position;
      const a = k * 2.4;
      const over = new Float32Array(P.count);
      for (let i = 0; i < P.count; i++) {
        const s = P.getX(i); const v = P.getY(i);
        const w = 0.028 * Math.sin(Math.PI * Math.min(1, v * 0.92 + 0.08)) ** 0.8 * (1 - v * 0.3);
        const r = v * 0.13;
        P.setXYZ(i, Math.cos(a) * r - Math.sin(a) * s * w, (k + 0.6) / 20.6 + v * 0.06 - v * v * 0.05 + Math.abs(s) * (0.004 + 0.0045 * Math.sin(v * 21 + s * 1.7 + k)), Math.sin(a) * r + Math.cos(a) * s * w);
        over[i] = s;
      }
      g.computeVertexNormals();
      leaves.push([g, over]);
    }
    const stalk = new T.CylinderGeometry(0.004, 0.006, 1, 8, 16, true);
    stalk.translate(0, 0.5, 0);
    leaves.push([stalk, 2]);
    const ki = float(instanceIndex);
    const kc = kit.cell(ki, 2.3, 7);
    const kSide = select(kit.rnd(kc.id, 11).greaterThan(0.5), float(1), float(-1));
    const kx = kSide.mul(kit.rnd(kc.id, 12).mul(22).add(11.5)).add(meander(kc.z));
    const kMany = sst(0.4, 0.56, kit.n3(vec3(kc.z.mul(0.03), kSide.mul(3), off)));
    const kLong = kit.rnd(kc.id, 13).mul(15).add(9).mul(kMany).mul(grow(['open'], kit.rnd(kc.id, 14), kc.z));
    const kg = positionGeometry;
    const kv = kg.y;
    const sway = vec3(sin(U.t.mul(0.55).add(kc.z.mul(0.11)).add(kv.mul(2.6))), 0, cos(U.t.mul(0.43).add(kc.id).add(kv.mul(2.1)))).mul(kv.mul(kv)).mul(kLong.mul(0.16)).mul(U.swing.mul(0.6).add(0.8));
    const kTurn = kc.id.mul(1.7).add(kv.mul(1.5));
    const kr = vec3(kg.x.mul(cos(kTurn)).sub(kg.z.mul(sin(kTurn))), 0, kg.x.mul(sin(kTurn)).add(kg.z.mul(cos(kTurn))));
    const kn0 = normalGeometry;
    const kLocal = vec3(kx, height(kx, kc.z).sub(0.4).add(kv.mul(kLong)), kc.z).add(kr.mul(9.5)).add(sway);
    const kAt = varying(world(kLocal), 'kelpAt');
    const kN = varying(vec3(kn0.x.mul(cos(kTurn)).sub(kn0.z.mul(sin(kTurn))), kn0.y, kn0.x.mul(sin(kTurn)).add(kn0.z.mul(cos(kTurn)))), 'kelpN');
    const kV = varying(vec2(kv, S.attribute('part', 'float')), 'kelpV');
    const kelp = kit.body('sea2-kelp', kit.merge(leaves), {
      place: world(kLocal), count: 76,
      colour: () => {
        const p = kAt;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const n1 = normalize(kN).toVar();
        const n = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const vein = kit.rel(p.xy.mul(vec2(0.9, 0.16))).x;
        // the rib down the middle of a blade, and fine ones beside it
        const leaf = kV.y.toVar();
        const rib = exp(sq(leaf.mul(9)).negate()).add(sst(0.3, 0.9, sin(abs(leaf).mul(26))).mul(0.22).mul(sst(16, 5, length(p.sub(cameraPosition))))).mul(select(leaf.greaterThan(1.5), float(0), float(1)));
        const alb = mix(vec3(0.2, 0.17, 0.05), mix(vec3(0.3, 0.33, 0.08), u.colB.mul(0.45).add(0.05), 0.35), vein.mul(0.7).add(kV.x.mul(0.5))).mul(rib.mul(0.5).oneMinus());
        const thru = alb.mul(vec3(1.5, 1.6, 0.9));
        const lit1 = thru.mul(sun(p, n.negate(), 0.4)).mul(0.85);
        const col = kit.light({ p, n, V, alb, rough: float(0.42), f0: vec3(0.04), ao: kV.x.mul(0.6).add(0.4), thru, emit: alb.mul(sun(p, n, 0.2)).add(lit1).mul(0.9), gloss: float(0.5) });
        return kit.seal(kit.air(col, p), null, p);
      },
    });

    // the fish: a body that bends as it swims, in balls that turn on themselves and open on the kicks
    const fishG = (() => {
      const g = kit.grid(kit.span(8, 0, TAU), kit.span(11, 0, 1));
      const P = g.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const a = P.getX(i); const v = P.getY(i);
        const tail = v > 0.82 ? (v - 0.82) / 0.18 : 0;
        const r = tail > 0 ? 0.045 : 0.2 * Math.sin(Math.PI * Math.min(1, v * 0.98 + 0.03)) ** 0.75 * (1 - v * 0.35) + 0.012;
        const fin = v > 0.3 && v < 0.62 && Math.cos(a) > 0.8 ? 0.09 * Math.sin(((v - 0.3) / 0.32) * Math.PI) : 0;
        P.setXYZ(i, Math.sin(a) * (tail > 0 ? 0.008 : r * 0.42), Math.cos(a) * (tail > 0 ? 0.04 + tail * 0.2 : r) + fin, v - 0.5 + (tail > 0 ? Math.abs(Math.cos(a)) * tail * 0.08 : 0));
      }
      g.computeVertexNormals();
      return g;
    })();
    const fi = float(instanceIndex);
    const school = floor(fi.div(FISH.each));
    const h1 = kit.rnd(fi, 61); const h2 = kit.rnd(fi, 62);
    const speed = kit.rnd(fi, 63).mul(0.12).add(0.62);
    // where each one is, which way it is headed and how much of it there is: the swarm's table (./swarm.js)
    const swarm = new T.DataTexture(play.swarm.table, 2, FISH.schools * FISH.each, T.RGBAFormat, T.FloatType);
    swarm.minFilter = T.NearestFilter;
    swarm.magFilter = T.NearestFilter;
    swarm.needsUpdate = true;
    const row = (k) => S.textureLoad(swarm, S.ivec2(k, S.int(instanceIndex)));
    const own0 = row(0).toVar();
    const head0 = row(1).xyz.toVar();
    const swims = vec3(own0.x, own0.y, own0.z.add(U.cam.z));
    const sideV = normalize(cross(vec3(0.02, 1, 0.03), head0));
    const upV = cross(head0, sideV);
    const fg = positionGeometry;
    const long = h2.mul(0.35).add(0.85).mul(1.15).mul(own0.w);
    const beatV = sin(fg.z.mul(5).sub(U.t.mul(9).mul(speed)).add(h1.mul(40))).mul(fg.z.add(0.55)).mul(0.11);
    const fLocal = swims.add(sideV.mul(fg.x.add(beatV)).add(upV.mul(fg.y)).sub(head0.mul(fg.z)).mul(long));
    const fishAt = varying(world(fLocal), 'fishAt');
    const fnG = normalGeometry;
    const fishN = varying(sideV.mul(fnG.x).add(upV.mul(fnG.y)).sub(head0.mul(fnG.z)), 'fishN');
    const fishV = varying(vec3(fg.y, fg.z, h1), 'fishV');
    const fishS = floor(varying(school, 'fishS').add(0.5));
    const fish = kit.body('sea2-fish', fishG, {
      place: world(fLocal), count: FISH.schools * FISH.each,
      colour: () => {
        const p = fishAt;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const n = normalize(fishN).toVar();
        const back = sst(-0.02, 0.12, fishV.x);
        const scale = kit.rel(fishV.yx.mul(vec2(2.4, 3.1))).w;
        // a row of small lights along the flank, fine as a thread, gone before the head and the tail
        const dots = sst(0.25, 0.85, sin(fishV.y.mul(82)).mul(0.5).add(0.5)).mul(0.75).add(0.25);
        const line0 = exp(sq(fishV.x.sub(0.03).mul(74)).negate()).mul(sst(-0.36, -0.16, fishV.y)).mul(sst(0.32, 0.02, fishV.y)).mul(dots);
        // (each school has a coat of its own: one silver, one in the spark, one in the shade's colour)
        const coat = select(fishS.lessThan(0.5), u.colA.mul(0.35).add(0.06), select(fishS.lessThan(1.5), u.colAccent.mul(0.75), u.colB.mul(0.7).add(0.05)));
        const silver = mix(mix(vec3(0.72, 0.76, 0.78), coat, select(fishS.lessThan(0.5), float(0), float(0.6))), coat, back).mul(scale.mul(0.4).add(0.7));
        const eye = sst(0.03, 0.018, length(vec2(fishV.x.sub(0.03), fishV.y.add(0.38))));
        const alb = mix(silver, vec3(0.01), eye);
        const beat = kit.heard(floor(fishV.z.mul(6)).add(5), length(p.sub(cameraPosition)).div(70));
        const col = kit.light({ p, n, V, alb: alb.mul(0.55), rough: float(0.24), f0: silver.mul(0.55), emit: alb.mul(sun(p, n, 0.25)).mul(0.95).add(mix(u.colAccent, u.colB, fishV.z).mul(line0).mul(beat.mul(1.15).add(0.06)).mul(float(1).add(share('deep').mul(3)).add(A.lit.mul(2.4)))).add(silver.mul(N.gleam(n)).mul(share('deep')).mul(0.3)).add(alb.mul(A.lit).mul(mix(u.colA, vec3(1), 0.5)).mul(share('kelp').add(share('canyon')).mul(0.9).add(0.5))), gloss: float(1.1) });
        return kit.seal(kit.air(col, p), null, p);
      },
    });

    // the rays: great wings in the murk
    const wing = (() => {
      const g = kit.grid(kit.span(28, -1, 1), kit.span(20, 0, TAU));
      return g;
    })();
    const mi = float(instanceIndex);
    /** How broad the great ray may be in this form. */
    const space0 = float(1).sub(share('canyon').mul(0.42)).sub(share('kelp').mul(0.2));
    const mh = kit.rnd(mi.add(floor(off.mul(3))), 71);
    const mt = U.t.mul(0.05).add(mi.mul(1.9)).add(mh.mul(6));
    const span0 = select(mi.equal(0), float(13), float(5.5).add(mh.mul(3))).mul(max(grow(['open', 'deep'], float(0.4), U.cam.z.sub(60)), 0.001));
    // in a break the first of them is the great one that comes over the flight
    const great = select(mi.equal(0), A.ray.w, 0).toVar();
    const mSpan = mix(span0, float(13).mul(space0), great).toVar();
    const mBase = mix(vec3(sin(mt).mul(15).add(select(mi.equal(0), float(20), float(0))), sin(mt.mul(1.6)).mul(3).add(8).add(mi.mul(1.3)), U.cam.z.sub(46).sub(mi.mul(17)).add(cos(mt.mul(0.8)).mul(12))), vec3(A.ray.x, A.ray.y, U.cam.z.add(A.ray.z)), great);
    const mYaw = cos(mt).mul(0.7).mul(great.oneMinus());
    const wingAt = (s, a) => {
      const e = abs(s);
      const chord = pow(max(float(1).sub(pow(e, 1.35)), 0), 0.9).mul(0.52).add(0.012);
      const lead = pow(e, 1.5).mul(0.42).sub(0.3).sub(exp(e.mul(e).mul(-60)).mul(0.07));
      const thick = pow(max(float(1).sub(e), 0), 1.7).mul(0.1).add(0.006);
      const zc = lead.add(chord.mul(0.5)).sub(cos(a).mul(chord).mul(0.5));
      const flap = sin(U.t.mul(1.05).add(mi.mul(2)).sub(e.mul(1.5))).mul(e.mul(e)).mul(0.34).add(e.mul(0.05));
      return vec3(s, sin(a).mul(thick).add(flap), zc).mul(mSpan);
    };
    const mg = positionGeometry;
    const m0 = wingAt(mg.x, mg.y);
    const m1 = wingAt(mg.x.add(0.02), mg.y).sub(m0);
    const m2 = wingAt(mg.x, mg.y.add(0.08)).sub(m0);
    const yawed = (p) => vec3(p.x.mul(cos(mYaw)).add(p.z.mul(sin(mYaw))), p.y, p.z.mul(cos(mYaw)).sub(p.x.mul(sin(mYaw))));
    const mAt = varying(world(mBase.add(yawed(m0))), 'mantaAt');
    const mN = varying(yawed(normalize(cross(m1, m2))), 'mantaN');
    const mV = varying(vec3(mg.x, mg.y, m0.z.div(mSpan)), 'mantaV');
    const manta = kit.body('sea2-manta', wing, {
      place: world(mBase.add(yawed(m0))), count: MANTA,
      colour: () => {
        const p = mAt;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const n = normalize(mN).toVar();
        const belly = sst(0.1, -0.35, sin(mV.y));
        const spots = kit.rel(mV.xz.mul(0.9)).toVar();
        const alb = mix(vec3(0.035, 0.04, 0.05), vec3(0.6, 0.62, 0.62), belly.mul(sst(0.7, 0.45, spots.x))).add(u.colA.mul(0.03));
        const edge = pow(float(1).sub(max(abs(dot(n, V)), 0)), 3);
        const lights = sq(max(float(1).sub(spots.w.mul(2.6)), 0)).mul(belly).mul(kit.heard(float(3), abs(mV.x).mul(0.7)).mul(1.5));
        // (in the deep a ray is a night sky of its own: lights in rows along the front of its wings and out along its bones)
        const rows = has('deep') ? (() => {
          const e = abs(mV.x);
          const beads = (k) => sst(0.2, 0.9, sin(e.mul(k)).mul(0.5).add(0.5));
          const rim = exp(sq(cos(mV.y).sub(0.93).mul(9)).negate()).mul(beads(150));
          const bone = exp(sq(sin(cos(mV.y).mul(5).add(e.mul(2.4))).mul(5.5)).negate()).mul(beads(74)).mul(sst(0.95, 0.5, e)).mul(0.55);
          return mix(u.colA, u.colAccent, e).mul(rim.add(bone)).mul(kit.heard(float(3), e.mul(0.7)).mul(2.6).add(1.7)).add(alb.mul(N.gleam(n)).mul(0.7)).mul(share('deep')).mul(N.lamps);
        })() : vec3(0);
        const col = kit.light({ p, n, V, alb, rough: float(0.4), f0: vec3(0.03), emit: alb.mul(sun(p, n, 0.1)).add(bright.mul(edge).mul(0.25)).add(u.colAccent.mul(lights)).add(rows) });
        return kit.seal(kit.air(col, p), null, p);
      },
    });

    // the jellyfish: a clear bell with light in its ribs, and long arms
    const jellyBase = (i) => {
      const c = kit.cell(i, JELLY.step, 1);
      const a = kit.rnd(c.id, 81); const b = kit.rnd(c.id, 82); const d = kit.rnd(c.id, 83);
      const side = select(a.greaterThan(0.5), float(1), float(-1));
      return { ...c, a, b, d, size: d.mul(1.5).add(1.3), beat: U.t.mul(1.5).add(b.mul(9)), root: vec3(side.mul(b.mul(13).add(9.5)).add(meander(c.z)), a.mul(26).sub(8).mul(0.62).add(sin(U.t.mul(0.31).add(d.mul(9))).mul(1.3)), c.z.add(d.mul(10))) };
    };
    /** They draw together on the snare, from the top of the bell down, and slowly by themselves. */
    const drawn1 = (v) => { const age = U.play.snare.x.sub(float(v).mul(0.07)); return sst(0, 0.07, age).mul(exp(max(age, 0).mul(-4.2))).mul(U.play.snare.y); };
    const pulse = (b, v = 0) => max(pow(sin(b).mul(0.5).add(0.5), 2.5).mul(0.7), drawn1(v).mul(1.5));
    const ji = float(instanceIndex);
    const jb = jellyBase(ji);
    const bellAt = (a, v) => {
      const k = pulse(jb.beat.sub(v.mul(0.8)), v);
      const r = pow(sin(v.mul(1.72)), 0.82).mul(float(1).sub(k.mul(v).mul(0.3)));
      const frill = sin(a.mul(16)).mul(v.mul(v).mul(v)).mul(0.035);
      return vec3(cos(a).mul(r.add(frill)), cos(v.mul(1.72)).mul(0.86).add(k.mul(0.14)).sub(pow(v, 7).mul(cos(a.mul(16)).mul(0.5).add(0.5)).mul(0.085)), sin(a).mul(r.add(frill))).mul(jb.size);
    };
    const jg = positionGeometry;
    const j0 = bellAt(jg.x, jg.y);
    const jAt = varying(world(jb.root.add(j0)), 'bellAt');
    const jN = varying(normalize(cross(bellAt(jg.x, jg.y.add(0.03)).sub(j0), bellAt(jg.x.add(0.05), jg.y).sub(j0))), 'bellN');
    const jV = varying(vec4of(S, jg.x, jg.y, jb.a, jb.d), 'bellV');
    const jellyC = (h) => mix(u.colAccent, mix(u.colB, u.colA, h), sst(0.2, 0.7, h));
    const bells = kit.body('sea2-bells', kit.grid(kit.span(64, 0, TAU), kit.span(18, 0.02, 1)), {
      place: world(jb.root.add(j0)), count: JELLY.count, transparent: true, order: 20,
      colour: () => {
        const p = jAt;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const dist = length(p.sub(cameraPosition)).toVar();
        const n = normalize(jN).toVar();
        const facing = abs(dot(n, V)).toVar();
        const rim = pow(float(1).sub(facing), 2.2).toVar();
        const rib = pow(abs(cos(jV.x.mul(8))), 22).mul(sst(0.12, 0.4, jV.y)).toVar();
        const ringL = exp(sq(jV.y.sub(0.89).mul(17)).negate());
        const heart = exp(sq(jV.y.mul(3.1)).negate()).mul(pow(abs(cos(jV.x.mul(2))), 3)).mul(1.6);
        const beat = kit.heard(floor(jV.z.mul(8)).add(3), jV.y.mul(0.35).add(dist.div(120))).mul(1.7).add(0.28).add(drawn1(jV.y).mul(1.3));
        const c = jellyC(jV.w).toVar();
        const col = c.mul(rib.mul(1.4).add(ringL.mul(1.3)).add(heart).mul(beat)).add(c.mul(rim).mul(0.9)).add(mix(c, bright, 0.6).mul(0.16)).add(bright.mul(max(dot(n, toSun), 0)).mul(0.14));
        const alpha = S.clamp(rim.mul(0.62).add(rib.mul(0.4)).add(ringL.mul(0.5)).add(heart.mul(0.4)).add(0.11), 0, 0.92).mul(sst(1, 0.93, jV.y)).mul(sst(2.5, 7, dist)).mul(exp(dist.mul(U.dens).mul(-0.8)));
        return kit.seal(col, alpha);
      },
    });
    const ai = float(instanceIndex);
    const owner = floor(ai.div(JELLY.arms));
    const armN = ai.sub(owner.mul(JELLY.arms));
    const jo = jellyBase(owner);
    const ag = positionGeometry;
    const aa = armN.mul(TAU / JELLY.arms).add(jo.a.mul(5));
    const inner = select(mod(armN, 3).equal(0), float(1), float(0));
    const aLong = mix(float(5.5), float(3.4), inner).mul(jo.size).mul(kit.rnd(ai, 84).mul(0.6).add(0.7));
    const flow = (v) => vec3(sin(U.t.mul(1.1).sub(v.mul(5)).add(aa.mul(2))).mul(v).mul(0.5), 0, cos(U.t.mul(0.9).sub(v.mul(4.4)).add(aa)).mul(v).mul(0.5)).mul(jo.size);
    const aR = mix(float(0.78), float(0.18), inner).mul(float(1).sub(pulse(jo.beat.sub(0.8), 1).mul(0.25))).mul(jo.size);
    const aP = jo.root.add(vec3(cos(aa).mul(aR), float(-0.1).mul(jo.size).sub(ag.y.mul(aLong)), sin(aa).mul(aR))).add(flow(ag.y));
    const aw = mix(float(0.02), float(0.2), inner).mul(float(1).sub(ag.y.mul(0.7))).mul(sin(ag.y.mul(26).sub(U.t.mul(2))).mul(inner).mul(0.35).add(1));
    const armAt = varying(world(aP), 'armAt');
    const armV = varying(vec4of(S, ag.x, ag.y, jo.d, inner), 'armV');
    const arms = kit.body('sea2-arms', kit.grid([-1, 0, 1], kit.span(22, 0, 1)), {
      place: world(aP).add(U.camR.mul(ag.x).mul(aw)), count: JELLY.count * JELLY.arms, additive: true, order: 21,
      colour: () => {
        const dist = length(armAt.sub(cameraPosition)).toVar();
        const c = jellyC(armV.z);
        const beads = pow(sin(armV.y.mul(70)).mul(0.5).add(0.5), 5).mul(0.9).add(0.35);
        const ruffle = kit.rel(vec2(armV.x.mul(0.12), armV.y.mul(0.9).sub(U.t.mul(0.03)))).x.mul(1.5);
        const beat = kit.heard(float(4), armV.y.mul(1.1)).mul(1.5).add(0.25);
        return kit.seal(c.mul(mix(beads, ruffle, armV.w)).mul(float(1).sub(armV.x.mul(armV.x))).mul(float(1).sub(armV.y)).mul(beat).mul(0.5).mul(exp(dist.mul(U.dens).negate())).mul(sst(2.5, 7, dist)));
      },
    });

    // specks that drift, and bubbles that leave the floor with the bass
    const box = (i, k, size) => { const f = fract(kit.rnd(i, k).add(kit.rnd(floor(i.div(256)), k + 3))); return f.mul(size); };
    const wrap = (v, c, size) => mod(v.sub(c), size).sub(size / 2).add(c);
    const snow = kit.cards('sea2-snow', 420, (i) => vec3(
      wrap(box(i, 91, 44).add(sin(U.t.mul(0.3).add(i)).mul(0.5)), U.cam.x, 44), wrap(box(i, 92, 30).sub(U.t.mul(0.25)), U.cam.y, 30), wrap(box(i, 93, 60), U.cam.z.sub(24), 60),
    ), (i) => kit.rnd(i, 94).mul(0.028).add(0.012), (i, q, dist, p) => bright.add(0.12).mul(kit.disc(q)).mul(shaftAt(down(p)).mul(2.2).add(0.18)).mul(sst(1, 4, dist)).mul(sst(52, 26, dist)));
    const VENT = 30;
    const bubbleOf = (i) => {
      const g = floor(i.div(60));
      const c = kit.cell(g, 34, 0);
      const h = kit.rnd(i, 96); const k = kit.rnd(i, 97);
      const age = fract(U.t.mul(h.mul(0.07).add(0.13)).add(k));
      const side = select(kit.rnd(c.id, 95).greaterThan(0.5), float(1), float(-1));
      const x = side.mul(kit.rnd(c.id, 98).mul(6).add(9)).add(meander(c.z));
      const spread = age.mul(2.6).add(0.3);
      return {
        age, h, at: vec3(x.add(sin(age.mul(17).add(h.mul(30))).mul(0.35)).add(cos(k.mul(40)).mul(spread)), age.mul(VENT + 8).add(FLOOR + 0.6), c.z.add(sin(k.mul(40)).mul(spread)).add(cos(age.mul(15).add(k.mul(20))).mul(0.35))),
      };
    };
    const bubbles = kit.cards('sea2-bubbles', 360, (i) => world(bubbleOf(i).at), (i) => { const b = bubbleOf(i); return b.h.mul(b.h).mul(0.26).add(0.05).mul(b.age.mul(0.8).add(0.6)).mul(kit.heard(float(1), b.age.mul(3)).mul(0.9).add(0.5)); }, (i, q, dist) => {
      const r2 = dot(q, q).toVar();
      const r = sqrt(max(r2, 1e-5)).toVar();
      const inB = sst(1, 0.93, r);
      const rim = pow(r, 5).mul(1.1);
      const top = exp(length(q.sub(vec2(0.32, 0.45))).mul(-9)).mul(3.4);
      const low = exp(length(q.add(vec2(0.25, 0.5))).mul(-5)).mul(0.8);
      return bright.add(0.14).mul(rim.mul(sst(-1, 0.8, q.y).mul(0.9).add(0.25)).add(top).add(low).add(0.05)).mul(inB).mul(sst(1.5, 5, dist));
    });

    const sea = {
      has, grow, share, height, meander, sun, world, toSun, reefLook, shaftsAt, through, N,
    };
    const space = { ...OPEN };
    const flocks = [first, second].map((name) => schoolsOf(name, random));
    const now = flocks[0].map((p) => ({ ...p }));
    const swim = { ...SWIM[first], eye: [0, 0], z: 0, swing: 0, low: FLOOR + 2.4, high: SKIN - 5, flocks: now };
    fish.userData.plays = play; // (for the checks and the looks: what is played now)
    /** What is drawn of the forms `names`: only while one of them is there (its geometry's range is empty otherwise; the renderer keeps all it made for it). */
    const drawn = [];
    const of = (names, meshes) => { if (names.some(has)) drawn.push([names.includes(first), names.includes(second), meshes]); return names.some(has) ? meshes : []; };
    const more = [
      ...of(['kelp'], has('kelp') ? woodOf(kit, sea).objects : []), ...of(['canyon'], has('canyon') ? canyonOf(kit, sea).objects : []), ...of(['deep'], has('deep') ? deepOf(kit, sea).objects : []),
    ];

    U.tilt.value.set(-0.34, 0.3);
    return {
      objects: [kit.dome(), ground, ...of(['open', 'kelp', 'canyon'], [skin]), ...of(['open'], [kelp]), fish, manta, ...more, bells, arms, snow, bubbles],
      room: space,
      update(s) {
        const { m } = kit;
        change.value = s.form;
        whole.value = ease(s.form);
        stay.value = 0.55 + 0.46 * ease((s.far - 0.4) / 0.6);
        const w = ease(s.form);
        // (the form that is gone, or not yet there, is not drawn; at a small change some of the first one stays)
        const [a, b] = [s.form < 1 || stay.value < 1, s.form > 0];
        for (const [one, two, meshes] of drawn) for (const m of meshes) m.geometry.setDrawRange(0, (one && a) || (two && b) ? Infinity : 0);
        flocks[0].forEach((p, i) => { for (const key of Object.keys(p)) now[i][key] = p[key] + (flocks[1][i][key] - p[key]) * w; });
        for (const key of ['side', 'wide']) swim[key] = SWIM[first][key] * (1 - w) + SWIM[second][key] * w;
        swim.eye[0] = s.x - s.path(s.z) - s.axisX;
        swim.eye[1] = s.y - s.axisY;
        swim.z = s.z;
        swim.swing = m.swing;
        play.step(kit.song, swim);
        swarm.needsUpdate = true;
        liveOf(kit.song.mood, now1);
        A.day.value = play.pose[K.day] * now1.clear;
        N.lamps.value = now1.lamps;
        A.lit.value = play.lit;
        const [bx, by, far] = play.ball;
        const tilt = U.tilt.value;
        A.shaft.value.set(bx + s.path(s.z - far) + s.axisX + tilt.x * by, s.z - far + tilt.y * by, play.shaft);
        A.ray.value.set(play.ray[0], play.ray[1], -play.ray[2], play.ray[3]);
        for (const key of ['a', 'b', 'below', 'holdX']) space[key] = ROOMS[first][key] * (1 - w) + ROOMS[second][key] * w;
        U.tilt.value.set(-0.34 + 0.07 * Math.sin(s.t * 0.05), 0.3 + 0.05 * Math.sin(s.t * 0.037));
        const ahead = Math.floor(s.z / JELLY.step) + 1;
        for (let i = 0; i < 5; i++) {
          const id = ahead - i;
          const a = kit.rndJs(id, 81); const b = kit.rndJs(id, 82); const d = kit.rndJs(id, 83);
          const z = id * JELLY.step;
          const x = (a > 0.5 ? 1 : -1) * (b * 13 + 9.5) + Math.sin(z * 0.031 + U.seed.value) * 4.5;
          const y = (a * 26 - 8) * 0.62 + Math.sin(s.t * 0.31 + d * 9) * 1.3;
          const level = 0.3 + 0.8 * m.x[Math.floor(a * 8) + 3];
          kit.lamp(1 + i, x + s.path(z + d * 10) + s.axisX, y + s.axisY, z + d * 10, 3.6, kit.tone(1 - d, d < 0.4 ? 0.8 : 0), level * 1.1, 0.9);
        }
      },
      rest: () => play.reset(),
      dispose: () => swarm.dispose(),
      solid: (x, y) => y < FLOOR + 3 || y > SKIN,
    };
  },
};

const vec4of = (S, a, b, c, d) => S.vec4(a, b, c, d);
/** A colour with its channels turned on by one. */
const turnedOf = (T, c) => new T.Color(c.b, c.r, c.g);
