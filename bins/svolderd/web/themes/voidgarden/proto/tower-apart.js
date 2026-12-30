/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Taken apart (a form of the clock tower, ./tower-forms.js): inside the open case of a watch as wide as a square. The case is a long round wall far
// out, enamelled and engraved, held by polished ribs; one side of it is open, and through the opening falls one hard light, which the ribs and
// the pieces cut into shafts and shadows. The pieces hang along the way: the enamel dial, the plate with its jewels, bridges, the balance with its
// spring, all with room in the middle for the flight, none of them quite straight or quite round about it. Between them and the wall stand the
// trains: a big wheel under an arm that reaches in from the wall, its axle in a ruby, and the two wheels it drives.
//
// A build draws the pieces together, and the drop throws them apart; `stair` calls the wheels round the way; the balance swings on the beat.

import { shapeOf } from './meeting.js';
import { byMusic, createRoles } from './roles.js';
import {
  MODULE, STEP, TAU, TEETH,
} from './tower-forms.js';
import { lerp, mod as modOf } from '../num.js';

/** How long a watch is along the way, and the places of its pieces in it, 0 to 1. */
const LONG = 156;
const WATCHES = 3;
const HOLE = 12.2;
const PIECE = Object.freeze({ case: 0.03, dial: 0.17, plate: 0.35, bridge: 0.55, spring: 0.7, balance: 0.79, back: 0.93 });
/** The case: how far out its wall is, the half of its opening (radians), and how far apart its ribs stand. It is no circle but a cushion, its corners
 * further out by the power `CUSHION`. */
const CASE = 50;
const OPENS = 0.44;
const CUSHION = 3.4;
const RIB = 39;
/** The outer edge of the dial and of the plate is a circle beside the way: its middle and its radius. */
const DIAL = Object.freeze({ x: 4.6, y: -2.8, r: 19.6 });
const PLATE = Object.freeze({ x: -5.8, y: 3.2, r: 21.6 });
/** The bridges and the back's half plate: from and to (parts of a turn), inner and outer radius. */
const ARMS = Object.freeze([[0.06, 0.4, 12.8, 18.6], [0.46, 0.63, 12.6, 17], [0.7, 0.96, 13.8, 21.5]]);
const BACK = Object.freeze([0.1, 0.56, 17.5, 33]);
/** The trains: their places in a watch, 0 to 1, how much bigger than the tower's their wheels are, and where the small wheels sit. */
const TRAINS = Object.freeze([0.26, 0.24]);
const BIG = 1.9;
const DRIVEN = Object.freeze([0, 1.25, -1.35]);
/** A visit's gold: yellow, red or pale. */
const METALS = Object.freeze([[1, 0.46, 0.29], [1, 0.62, 0.22], [0.96, 0.79, 0.52]]);

const lathes = (kit) => (rows, seg = 112) => kit.turned(rows, seg).rotateX(Math.PI / 2);

/** What the bodies are cut from (./meeting.js keeps them): the same in every visit. */
const SHAPES = Object.freeze({
  'apart-pieces': piecesOf, 'apart-hoops': hoopsOf, 'apart-arms': armsOf, 'apart-axles': axlesOf, 'apart-balance': balanceOf, 'apart-loose': looseOf,
});

export default {
  shapes: SHAPES,
  dens: 0.0021,
  build({ kit, side: stand, tools, size, seed, mood }) {
    const { T, S, U, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, floor, fract, mod, varying, positionGeometry, normalGeometry, cameraPosition, instanceIndex, select, clamp, step, atan, sqrt,
    } = S;
    const {
      W0, W1, stairZ, heart, turn, sun, hall, glowing, ahead, view, wheelOf, actAmb, actEnv,
    } = tools;
    const world = (p) => kit.toWorld(p);
    const g = positionGeometry; const gn = normalGeometry;
    const own1 = Math.floor(Math.abs(seed)) + 5;
    const lean = kit.rndJs(own1, 131) > 0.5 ? 1 : -1;
    const roles = createRoles(kit, { ...byMusic(mood, kit.rndJs(own1, 143), kit.rndJs(own1, 144)), ways: ['night', 'evening', 'evening'], wood: 80, clear: true });

    // ---- one hard light through the opening ----
    const SUN = [0.55 * lean, 0.5, 0.67];
    // (the opening is beside where the light comes from: it falls past the way, and leaves the one half of the pieces dark)
    const midA = Math.atan2(SUN[1], SUN[0]) - lean * 0.36;
    const mid = [Math.cos(midA), Math.sin(midA)];
    const to = vec3(...SUN);
    const over = vec2(SUN[0], SUN[1]);
    const shine = hall.min(hall.mul(0.35).add(0.65)).mul(0.45).add(0.55); // (as bright as it is, the drop's own light adds less)
    const spin = (v, a) => vec3(v.x.mul(cos(a)).sub(v.y.mul(sin(a))), v.x.mul(sin(a)).add(v.y.mul(cos(a))), v.z);
    // where a piece is: spread along the way, drawn together by a build, thrown apart by the drop
    const near1 = S.uniform(0);
    const spread = near1.mul(-0.52).add(1);
    const placeOf = (i, at) => {
      const c = kit.cell(i, LONG, 1);
      return { id: c.id, z: c.z.add(LONG / 2).sub(at.sub(0.5).mul(LONG).mul(spread)) };
    };
    // each piece turns a little by itself, a tooth to the beat
    const slowOf = (at) => turn.mul(STEP / 60).mul(sin(at.mul(91)));
    /** Where a ray from `q` (the room's) along `d` meets the case: `{ t, h, z }`, how far off, the place on its circle (1 its radius) and along the way. */
    const onCase = (q, d) => {
      const a = max(dot(d.xy, d.xy), 1e-3).toVar();
      const b = dot(q.xy, d.xy).toVar();
      const t = min(sqrt(max(b.mul(b).sub(a.mul(dot(q.xy, q.xy).sub(CASE * CASE))), 0)).sub(b).div(a), 240).toVar();
      return { t, h: q.xy.add(d.xy.mul(t)).div(CASE).toVar(), z: q.z.add(d.z.mul(t)).toVar() };
    };
    const opening = (h, soft) => sst(float(Math.cos(OPENS)).sub(soft), float(Math.cos(OPENS)).add(soft), dot(h, vec2(...mid)));
    /** How much further out than its circle the case is at the angle `a`, and how its face leans there. */
    const cushion = (a) => {
      const [c, s] = [cos(a).toVar(), sin(a).toVar()];
      const [x, y] = [pow(max(abs(c), 1e-3), CUSHION).toVar(), pow(max(abs(s), 1e-3), CUSHION).toVar()];
      const sum = x.add(y).toVar();
      const turn1 = x.mul(s).div(select(abs(c).lessThan(1e-3), float(1e-3), c)).sub(y.mul(c).div(select(abs(s).lessThan(1e-3), float(1e-3), s))).div(sum);
      return { r: pow(sum, -1 / CUSHION), n: normalize(vec3(c.add(s.mul(turn1)), s.sub(c.mul(turn1)), 0)) };
    };
    const byRib = (z) => float(0.5).sub(abs(fract(z.div(RIB)).sub(0.5))).mul(RIB);
    /** How much of the hard light comes to `q`, 0 to 1. `own`: the piece it lies on, which casts none on itself; `NARROW` a thing too thin to show what the arcs throw. */
    const NARROW = 'narrow';
    const lit = (q, own = null) => {
      const at = onCase(q, to);
      const sum = opening(at.h, at.t.mul(0.0005).add(0.004)).mul(sst(float(1.7).sub(at.t.mul(0.012)), at.t.mul(0.012).add(1.75), byRib(at.z))).toVar();
      S.If(sum.greaterThan(0.004).and(length(q.xy).lessThan(CASE + 1)), () => {
        const shade = (piece, inside) => {
          const zf = float(LONG / 2).sub(float(piece - 0.5).mul(LONG).mul(spread));
          const up = mod(zf.sub(q.z), LONG).toVar();
          const w = up.mul(0.018).add(0.07);
          const at2 = q.xy.add(over.mul(up.div(SUN[2])));
          const a = slowOf(float(piece)).negate();
          const p = vec2(at2.x.mul(cos(a)).sub(at2.y.mul(sin(a))), at2.x.mul(sin(a)).add(at2.y.mul(cos(a)))).toVar();
          const dark = inside(p, length(p).toVar(), w).mul(step(1, up));
          sum.mulAssign((own && own !== NARROW ? dark.mul(step(0.01, abs(own.sub(piece)))) : dark).oneMinus());
        };
        const wide = (o) => (p, r, w) => sst(w.negate(), w, r.sub(HOLE)).mul(sst(w, w.negate(), length(p.sub(vec2(o.x, o.y))).sub(o.r)));
        const arc = ([from, end, r0, r1]) => (p, r, w) => {
          const m = ((from + end) / 2) * TAU;
          const c = cos(((end - from) / 2) * TAU);
          return sst(w.negate(), w, r.sub(r0)).mul(sst(w, w.negate(), r.sub(r1))).mul(sst(-0.03, 0.03, dot(p.div(max(r, 0.1)), vec2(Math.cos(m), Math.sin(m))).sub(c)));
        };
        shade(PIECE.dial, wide(DIAL));
        shade(PIECE.plate, wide(PLATE));
        if (own === NARROW) return;
        shade(PIECE.back, arc(BACK));
        shade(PIECE.bridge, (p, r, w) => ARMS.map((a) => arc(a)(p, r, w)).reduce((a, b) => max(a, b)));
      });
      return sum;
    };
    // the air stands full of dust: the shafts are seen in it, and the shadows of the pieces in the shafts
    // (a step is a place on the way `k` 0 to 1: where the light that comes there has passed the case is a root of a square in `k`, worked out once for all steps)
    kit.shafts = (rd, L) => {
      const far = min(L, 104).toVar();
      const a = kit.toRoom(cameraPosition).toVar();
      const w = kit.toRoom(cameraPosition.add(rd.mul(far))).sub(a).toVar();
      const from = fract(fract(S.screenCoordinate.x.mul(0.06711056).add(S.screenCoordinate.y.mul(0.00583715))).mul(52.9829189)).toVar();
      const A = SUN[0] ** 2 + SUN[1] ** 2;
      const across = vec2(dot(a.xy, over), dot(w.xy, over)).toVar();
      const deep = vec3(across.x.mul(across.x).sub(dot(a.xy, a.xy).sub(CASE * CASE).mul(A)), across.x.mul(across.y).sub(dot(a.xy, w.xy).mul(A)).mul(2), across.y.mul(across.y).sub(dot(w.xy, w.xy).mul(A))).toVar();
      const side = vec2(dot(a.xy, vec2(...mid)), dot(w.xy, vec2(...mid))).div(CASE).toVar();
      const inward = (SUN[0] * mid[0] + SUN[1] * mid[1]) / CASE;
      const sum = float(0).toVar();
      const N = 3;
      S.Loop(N, ({ i }) => {
        const k = float(i).add(from).div(N).toVar();
        const t = sqrt(max(deep.z.mul(k).add(deep.y).mul(k).add(deep.x), 0)).sub(across.y.mul(k).add(across.x)).div(A).toVar();
        const z = w.z.mul(k).add(a.z).toVar();
        const on = sst(Math.cos(OPENS) - 0.09, Math.cos(OPENS) + 0.07, side.y.mul(k).add(side.x).add(t.mul(inward))).mul(sst(0.2, 6, byRib(z.add(t.mul(SUN[2])))));
        sum.addAssign(on.mul(k.mul(far).mul(-0.0068).add(1)));
      });
      const dust = kit.n3(cameraPosition.add(rd.mul(26)).mul(vec3(0.09, 0.09, 0.05)).add(vec3(0, U.t.mul(0.05), 0))).mul(0.8).add(0.5);
      const seen = sum.div(N);
      return roles.light.mul(seen.mul(seen.mul(0.75).add(0.25)).mul(far)).mul(dust).mul(0.0025).mul(shine);
    };
    // beyond the case: the sky, and about the light its own bright haze
    const sky = (rd) => {
      const t = rd.y.mul(-0.55).add(rd.x.mul(0.35 * lean)).mul(0.62).add(0.5);
      return roles.ramp(clamp(t, 0, 1)).mul(0.72).mul(shine);
    };
    kit.sky = (rd) => mix(sky(rd).mul(0.62), roles.light.mul(0.3).mul(shine), pow(max(rd.z.negate(), 0), 40).mul(0.3));
    kit.heaven = (rd) => {
      const uv = vec2(atan(rd.x, rd.y).mul(0.5), rd.z.mul(0.8)).add(vec2(U.t.mul(0.0015), 0)).toVar();
      const cloudOf = (at) => kit.rel(at).x.mul(0.6).add(kit.rel(at.mul(2.7)).x.mul(0.27)).add(kit.rel(at.mul(6.1)).x.mul(0.13));
      const c = cloudOf(uv).toVar();
      // (thick where they are high, and bright on the side of the light)
      const thick = sst(0.44, 0.62, c).toVar();
      const edge = clamp(c.sub(cloudOf(uv.add(vec2(0.012 * lean, -0.02)))).mul(9).add(0.5), 0, 1);
      const cloud = mix(mix(roles.high, roles.low, 0.4).mul(0.34), mix(roles.light, roles.low, 0.25).mul(1.05), edge).mul(shine);
      return mix(sky(rd).mul(mix(float(0.7), float(1.25), sst(0.25, 0.6, c))), cloud, thick.mul(0.85).mul(sst(0.97, 0.82, abs(rd.z))));
    };
    kit.amb = (n, p) => {
      const side = dot(n.xy, vec2(...mid)).mul(0.5).add(0.5);
      return mix(roles.high.mul(0.16), mix(sky(vec3(mid[0], mid[1], 0)), roles.light, 0.4).mul(0.34), side.mul(side)).add(roles.low.mul(max(n.y.negate(), 0)).mul(0.07)).mul(shine).mul(sun.mul(0.25).add(0.75)).add(actAmb(n, p));
    };
    /** What the wall is made of where its circle is met at `h` (1 long): bands of enamel between bands of metal. */
    const enamel = roles.other;
    // (which metal is the gold: red gold in a major key, pale gold in a minor one, yellow between)
    const gold = mix(vec3(...METALS[Math.floor(Math.min(0.999, Math.max(0, (mood?.minor ?? 0.5) + 0.5 * (kit.rndJs(own1, 151) - 0.5))) * METALS.length)]), roles.low, 0.08);
    const steel = mix(vec3(0.76, 0.78, 0.82), roles.high, 0.1);
    const bandOf = (z) => mod(floor(z.div(RIB)), 3);
    // what the metal sees: the case about it, with its bright opening, its dark ribs and the lamp that runs along its floor
    kit.env = (r, p, rough) => {
      const at = onCase(kit.toRoom(p).toVar(), r);
      const soft = rough.mul(0.5).add(0.012).toVar();
      const band = bandOf(at.z).toVar();
      const facing = dot(at.h, vec2(...mid)).toVar();
      // (what is not polished sees no one band of the wall but all three)
      const bands = mix(select(band.lessThan(0.5), enamel.mul(0.5), select(band.lessThan(1.5), gold.mul(0.4), steel.mul(0.34))), enamel.mul(0.5).add(gold.mul(0.4)).add(steel.mul(0.34)).div(3), sst(0.08, 0.24, rough));
      const wall = mix(bands, roles.high.mul(0.2), 0.25).mul(facing.mul(-0.32).add(0.5)).toVar();
      wall.addAssign(roles.low.mul(sst(soft.negate(), soft, dot(at.h, vec2(-mid[1] * lean, mid[0] * lean).negate()).sub(0.985))).mul(1.5));
      const rib = sst(soft.mul(5).add(2.2), soft.mul(-4).add(1.5), byRib(at.z)).toVar();
      const out = mix(sky(vec3(mid[0], mid[1], 0)), roles.light, 0.6).mul(2.4);
      const seen = mix(wall, out, opening(at.h, soft.mul(0.6))).mul(rib.mul(-0.8).add(1)).toVar();
      return mix(seen, roles.high.mul(0.12).add(roles.light.mul(0.1)), exp(at.t.mul(-0.0065)).oneMinus()).mul(shine).add(actEnv(r, p));
    };
    /** The hard light on a face: `on` how much of it comes there. */
    const sunlit = (p, n, V, alb, rough, f0, own = null) => {
      const out = vec3(0).toVar();
      const ndl = dot(n, to).toVar();
      S.If(ndl.greaterThan(0.01), () => {
        const nh = max(dot(n, normalize(to.sub(V))), 0).toVar();
        const a = rough.mul(rough).add(0.004).toVar();
        const d = nh.mul(nh).mul(a.mul(a).sub(1)).add(1);
        const spec = min(a.mul(a).div(d.mul(d)), 5);
        out.assign(alb.mul(0.9).add(f0.mul(spec.mul(0.24).add(0.06))).mul(ndl).mul(lit(kit.toRoom(p).toVar(), own)).mul(roles.light).mul(2.3).mul(shine));
      });
      return out;
    };
    const face = ({ p, n, V, alb, rough, f0, emit = null, own = null, ao = null }) => {
      const hard = sunlit(p, n, V, alb, rough, f0, own);
      return kit.seal(kit.air(kit.light({ p, n, V, alb, rough, f0, gloss: float(1), ...(ao ? { ao } : {}), emit: emit ? hard.add(emit) : hard }), p), null, p);
    };

    const blue = vec3(0.05, 0.13, 0.66);
    const ruby = vec3(0.9, 0.025, 0.09);
    /** A ruby has the light inside: it is dark at its edge, and a star of fire turns in its middle as the flight goes by. */
    const fireOf = (n, V, q, run) => {
      const f = pow(abs(dot(n, V)), 2).toVar();
      const star = sin(atan(q.x, q.y).mul(6).add(V.x.mul(9)).add(V.y.mul(7))).mul(0.5).add(0.5);
      return ruby.mul(f.mul(1.5).add(0.22)).add(vec3(1, 0.34, 0.3).mul(pow(f, 4)).mul(star.mul(0.9).add(0.35))).mul(shine).mul(run.mul(1.3).add(0.8));
    };
    /** `v` turned by the angle of `c`, `s` (its cosine and sine) about the line `ax` across the way. */
    const tilted = (v, ax, c, s) => {
      const perp = vec2(ax.y.negate(), ax.x);
      const k = dot(v.xy, perp).toVar();
      return vec3(v.xy.add(perp.mul(k.mul(c).sub(v.z.mul(s)).sub(k))), k.mul(s).add(v.z.mul(c)));
    };

    // ---- the case: its wall, from the one lip of the opening round to the other ----
    const us = Float32Array.from([-1, ...kit.span(72, 0, 1), 2]);
    const cu = clamp(g.x, 0, 1).toVar();
    const lip = step(0.5, abs(g.x.sub(0.5)).sub(0.4)).toVar(); // (the outer edge of a lip)
    const cA = cu.mul(TAU - 2 * OPENS).add(midA + OPENS).toVar();
    const cz = stand.within(kit.rowZ(g.y, 6));
    const cR = cushion(cA).r.mul(CASE).add(lip.mul(5)).toVar();
    const cAt = varying(world(vec3(cos(cA).mul(cR), sin(cA).mul(cR), cz)), 'caseAt');
    const cQ = varying(vec3(cu.mul(TAU - 2 * OPENS).add(OPENS).mul(CASE), cz, lip), 'caseQ');
    const wall = kit.body('machine-case', kit.grid(us, kit.rows([[-36, 60, 6], [60, 330, 18]])), {
      place: world(vec3(cos(cA).mul(cR), sin(cA).mul(cR), cz)), order: 3,
      colour: () => {
        const p = cAt;
        const { V, dist } = view(p);
        const q = cQ.toVar();
        const a = q.x.div(CASE).add(midA).toVar();
        const inward = cushion(a).n.negate().toVar();
        const round = vec3(inward.y, inward.x.negate(), 0).toVar();
        const n = inward.toVar();
        const band = bandOf(q.y).toVar();
        const inZ = fract(q.y.div(RIB)).sub(0.5).mul(RIB).toVar();
        const near = sst(170, 40, dist).toVar();
        const f0 = steel.mul(0.8).toVar();
        const alb = vec3(0.03).toVar();
        const rough = float(0.36).toVar();
        const emit = vec3(0).toVar();
        const cellW = (TAU * CASE) / 9;
        const id = floor(q.x.div(cellW)).toVar();
        const m = vec2(fract(q.x.div(cellW)).sub(0.5).mul(cellW), inZ).toVar();
        const rho = length(m).toVar();
        const th = atan(m.y, m.x).toVar();
        const out = m.div(max(rho, 0.1)).toVar();
        const run = kit.heard(mod(id.mul(1.7).add(floor(q.y.div(RIB)).mul(2)), 14).add(1), ahead(p.z)).max(0).toVar();
        const hair = kit.rel(vec2(q.x.mul(0.004), q.y.mul(0.9))).y.mul(sst(90, 30, dist));
        S.If(q.z.greaterThan(0.02), () => {
          // the lip: as thick as a wall, polished
          n.assign(round.mul(select(q.x.div(CASE).greaterThan(Math.PI), float(1), float(-1))));
          f0.assign(gold);
          rough.assign(0.15);
        }).ElseIf(band.lessThan(0.5), () => {
          // enamel over engraved rosettes: the colour is glass, the lines under it throw fans of light
          const wave = rho.mul(1.9).add(cos(th.mul(12)).mul(0.85)).toVar();
          const cut = sin(wave).toVar();
          n.assign(normalize(inward.add(round.mul(out.x).add(vec3(0, 0, out.y)).mul(cut).mul(0.42).mul(near))));
          const deep = cut.mul(0.2).add(0.8).mul(sst(13.5, 5, rho).mul(0.4).add(0.75));
          alb.assign(enamel.mul(0.42).mul(deep));
          f0.assign(mix(enamel, vec3(1), 0.12).mul(0.5).mul(deep));
          rough.assign(0.3);
          const thread = sst(0.34, 0.2, abs(rho.sub(10.4))).max(sst(0.3, 0.16, abs(rho.sub(1.7))));
          f0.assign(mix(f0, gold, thread));
          emit.assign(mix(enamel, roles.small, 0.5).mul(run).mul(sst(0.2, 0.95, cut)).mul(sst(11, 2, rho)).mul(0.55).mul(glowing.mul(0.5).add(0.5)));
        }).ElseIf(band.lessThan(1.5), () => {
          // gold, a leaf scroll cut into it: winding arms, dark where the ground is matted
          const way = mod(id, 2).mul(2).sub(1);
          const arms = sin(th.mul(2).mul(way).add(S.log(max(rho, 0.4)).mul(5.2))).toVar();
          const leaf = sst(-0.1, 0.28, arms.add(sin(th.mul(way).mul(9).add(rho.mul(1.7))).mul(0.42))).mul(sst(12.6, 11.4, rho)).toVar();
          const edge = sst(0, 0.5, leaf).mul(sst(1, 0.5, leaf)).toVar();
          n.assign(normalize(inward.add(round.mul(out.x).add(vec3(0, 0, out.y)).mul(edge.mul(0.7)).mul(near)).add(vec3(0, 0, hair.mul(0.05)))));
          f0.assign(gold.mul(mix(float(0.3), float(0.95), leaf)));
          rough.assign(mix(float(0.55), float(0.27), leaf));
          alb.assign(gold.mul(0.05).mul(leaf.add(0.4)));
        }).Else(() => {
          // steel, turned: fine rings along it, and the numbers' twelve strokes between two lines
          const ring = sin(q.y.mul(4.2)).mul(near);
          n.assign(normalize(inward.add(vec3(0, 0, ring.mul(0.16).add(hair.mul(0.1))))));
          const s = abs(fract(q.x.div(cellW).mul(6)).sub(0.5)).mul(cellW / 6).toVar();
          const ink = sst(0.42, 0.3, s).mul(sst(6.6, 6.3, abs(inZ))).max(sst(0.3, 0.18, abs(abs(inZ).sub(7.4)))).toVar();
          f0.assign(mix(steel.mul(0.75), blue.mul(0.9).add(0.02), ink));
          rough.assign(mix(float(0.33), float(0.16), ink));
          emit.assign(roles.small.mul(ink).mul(run).mul(0.9).mul(glowing.mul(0.5).add(0.5)));
        });
        // a gold thread beside every rib, and the dark the rib keeps under it
        const beside = byRib(q.y).toVar();
        const line = sst(0.34, 0.24, abs(beside.sub(3.1))).mul(step(q.z, 0.02)).toVar();
        f0.assign(mix(f0, gold, line));
        alb.mulAssign(line.oneMinus());
        const ao = sst(0.8, 6.5, beside).mul(0.55).add(0.45);
        return face({ p, n, V, alb, rough, f0, emit, ao });
      },
    });
    // its ribs: polished hoops, fluted inside like the edge of a coin; before the opening they are its bars
    const rc = kit.cell(float(instanceIndex), RIB, 1);
    const hR = cushion(atan(g.y, g.x));
    const hoopP = stand.put(vec3(g.xy.mul(hR.r), rc.z.add(g.z)), rc.z);
    const hoopAt = varying(world(hoopP), 'hoopAt');
    const hoopN = varying(kit.bend(vec3(hR.n.xy.mul(dot(gn.xy, normalize(g.xy))), gn.z), rc.z), 'hoopN');
    const hoopQ = varying(vec4(g, gn.z), 'hoopQ');
    const hoops = kit.body('machine-hoops', shapeOf(kit, 'apart-hoops', SHAPES['apart-hoops']), {
      place: world(hoopP), count: 9, order: 1,
      colour: () => {
        const p = hoopAt;
        const { V, dist } = view(p);
        const n1 = normalize(hoopN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const a = atan(hoopQ.y, hoopQ.x).toVar();
        const inner = sst(0.75, 0.35, abs(hoopQ.w)).toVar();
        const flute = sin(a.mul(220)).mul(inner).mul(sst(110, 30, dist)).toVar();
        const n = normalize(n0.add(vec3(sin(a).negate(), cos(a), 0).mul(flute).mul(0.5)));
        return face({ p, n, V, own: NARROW, alb: vec3(0.02), rough: mix(float(0.13), float(0.24), inner), f0: mix(steel, gold, inner).mul(flute.mul(0.12).add(0.9)) });
      },
    });

    // ---- the pieces about the way: the toothed ring in the case, dial, plate, bridges and the back's half plate in one body ----
    const tag = S.attribute('part', 'float');
    const is = (v, k) => step(abs(v.sub(k)), 0.25);
    const any = (v, ...ks) => ks.map((k) => is(v, k)).reduce((a, b) => a.add(b));
    const pieceAt = any(tag, 2, 3, 4).mul(PIECE.dial)
      .add(any(tag, 5, 7, 8, 10).mul(PIECE.plate))
      .add(any(tag, 6, 17, 18, 20).mul(PIECE.bridge))
      .add(any(tag, 9, 27, 28, 30).mul(PIECE.back))
      .add(is(tag, 0).mul(PIECE.case)).toVar();
    const slow = slowOf(pieceAt).toVar();
    const c0 = placeOf(float(instanceIndex), pieceAt);
    // (none hangs quite square to the way)
    const leanOf = (at, id) => { const t = kit.rnd(id.mul(5).add(floor(at.mul(40))), 145).sub(0.5).mul(0.46).mul(step(0.1, at)); const f = kit.rnd(id.mul(5).add(floor(at.mul(40))), 146).mul(TAU); return [vec2(cos(f), sin(f)), cos(t), sin(t)]; };
    const rT = leanOf(pieceAt, c0.id);
    // (jewels, screws and their settings are no more than a pixel in the farthest watch: they are not cut there)
    const cut = any(tag, 7, 8, 10, 17, 18, 20, 27, 28, 30).mul(step(230, U.cam.z.sub(c0.z))).oneMinus();
    const rP = stand.put(tilted(spin(g.mul(cut), slow), ...rT).add(vec3(0, 0, c0.z)), c0.z);
    const rAt = varying(world(rP), 'pieceAt');
    const rN = varying(kit.bend(tilted(spin(gn, slow), ...rT), c0.z), 'pieceN');
    const rQ = varying(vec4(g, tag), 'pieceQ');
    const rF = varying(vec3(gn.z, c0.id, pieceAt), 'pieceF');
    const rings = kit.body('machine-pieces', shapeOf(kit, 'apart-pieces', SHAPES['apart-pieces']), {
      place: world(rP), count: WATCHES, order: 0,
      colour: () => {
        const p = rAt;
        const { V, near, dist } = view(p);
        const n1 = normalize(rN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const q = rQ.toVar();
        const part = floor(q.w.add(0.5)).toVar();
        const like = mod(part, 10).toVar(); // (jewels and screws alike wherever they sit)
        // (the dial's own circles, drawn back from where its edge has gone)
        const o = q.xy.toVar();
        for (let k = 0; k < 3; k++) o.assign(q.xy.sub(vec2(DIAL.x, DIAL.y).mul(clamp(length(o).sub(HOLE).div(DIAL.r - HOLE), 0, 1))));
        const r = length(select(part.equal(2), o, q.xy)).toVar();
        const a = select(part.equal(2), atan(o.x, o.y), atan(q.x, q.y)).div(TAU).toVar();
        const front = abs(rF.x).toVar();
        const f0 = steel.toVar();
        const alb = vec3(0.03).toVar();
        const rough = float(0.1).toVar();
        const n = n0.toVar();
        const emit = vec3(0).toVar();
        const radial = normalize(vec3(q.xy, 0)).toVar();
        S.If(part.equal(2), () => {
          // white enamel: minutes, a chapter ring, a second colour inside; deep gloss
          const w = dist.mul(0.0011).add(0.012).toVar();
          const min60 = abs(fract(a.mul(60).add(0.5)).sub(0.5)).div(60).mul(TAU).mul(r).toVar();
          const five = abs(fract(a.mul(12).add(0.5)).sub(0.5)).div(12).mul(TAU).mul(r).toVar();
          const marks = sst(float(0.05).add(w), 0.05, min60).mul(step(17.35, r)).mul(step(r, 17.95)).max(sst(float(0.11).add(w), 0.11, five).mul(step(17.2, r)).mul(step(r, 18.1)));
          const line = sst(float(0.035).add(w), 0.03, abs(r.sub(17.15))).max(sst(float(0.035).add(w), 0.03, abs(r.sub(18.15)))).max(sst(float(0.05).add(w), 0.04, abs(r.sub(13.7))));
          const inner = step(r, 13.7);
          // (rays engraved under the inner band)
          const guil = sin(a.mul(TAU * 72).add(sin(r.mul(7)).mul(1.2))).mul(0.5).add(0.5);
          const age = kit.rel(q.xy.mul(0.021).add(rF.y.mul(0.37))).toVar();
          const crack = sst(0.035, 0, abs(age.x.sub(0.5))).mul(near).mul(0.35);
          const field = mix(vec3(0.9, 0.87, 0.8).mul(age.y.mul(0.12).add(1)), enamel.mul(guil.mul(0.5).add(0.5)), inner).mul(crack.oneMinus());
          alb.assign(mix(field, vec3(0.02, 0.022, 0.05), max(marks, line).mul(0.95)));
          f0.assign(vec3(0.05));
          rough.assign(0.07);
          const hour = floor(a.mul(12).add(12.5)).mod(12);
          const run = kit.heard(hour.mul(1.2).add(1), ahead(p.z)).max(0);
          emit.assign(roles.small.mul(run).mul(inner).mul(guil).mul(0.8).mul(glowing.mul(0.5).add(0.5)));
        }).ElseIf(part.equal(3).or(part.equal(4)).or(part.greaterThan(9).and(like.equal(0))), () => {
          f0.assign(gold);
          alb.assign(gold.mul(0.05));
          rough.assign(0.08);
        }).ElseIf(like.equal(7), () => {
          alb.assign(ruby.mul(0.25));
          f0.assign(vec3(0.09));
          rough.assign(0.04);
          emit.assign(fireOf(n0, V, q.xy, kit.heard(floor(mod(a.mul(23), 13)), ahead(p.z)).max(0)));
        }).ElseIf(like.equal(8), () => {
          // screws, blued over a flame, a slot across each
          f0.assign(mix(blue, vec3(0.2, 0.36, 0.95), pow(abs(n0.y.add(n0.x)).mul(0.6), 2).min(1)).mul(1.5));
          alb.assign(blue.mul(0.12));
          rough.assign(0.11);
        }).ElseIf(part.equal(5).or(part.equal(9)), () => {
          // pearled: rows of little turned discs, each laid half over the last
          const s = select(part.equal(9), float(1.9), float(0.95)).toVar();
          // (of the three rows that may cover a place the last laid is on top)
          const inRow = (j) => {
            const row = floor(q.y.div(s.mul(0.56))).add(j).toVar();
            const off = fract(row.mul(0.5)).toVar();
            return vec2(fract(q.x.div(s).add(off)).sub(0.5), q.y.div(s).sub(row.add(0.5).mul(0.56)));
          };
          const d = inRow(-1).toVar();
          const [over0, over1] = [inRow(0).toVar(), inRow(1).toVar()];
          d.assign(select(length(over1).lessThan(0.64), over1, select(length(over0).lessThan(0.64), over0, d)));
          const pearl = sin(length(d).mul(26)).mul(near).toVar();
          const way = normalize(vec3(d, 0.001)).toVar();
          f0.assign(mix(steel, gold, select(part.equal(9), float(0.85), select(fract(rF.y.mul(0.5)).lessThan(0.25), float(0.1), float(0.7)))));
          rough.assign(0.24);
          n.assign(normalize(n0.add(way.mul(sst(0.04, 0.6, length(d)).mul(0.08).add(pearl.mul(0.04))).mul(sst(0.7, 0.95, front)).mul(near.mul(0.6).add(0.4)))));
          f0.mulAssign(sst(0.65, 0.56, length(d)).mul(0.2).mul(near).add(0.8));
        }).ElseIf(part.equal(6), () => {
          // striped: broad brushed waves side by side, the edge cut and polished
          const x = q.x.mul(0.8).add(q.y.mul(0.6)).div(2.3).toVar();
          const wave = fract(x).sub(0.5).toVar();
          const hair = kit.rel(vec2(x.mul(5), q.y.mul(0.8).sub(q.x.mul(0.6)).mul(0.012))).y.mul(near);
          f0.assign(mix(steel, gold, step(0.5, fract(rF.y.mul(0.5))).mul(0.8)));
          rough.assign(mix(float(0.07), float(0.17), sst(0.7, 0.95, front)));
          n.assign(normalize(n0.add(vec3(0.8, 0.6, 0).mul(wave.mul(0.3).add(hair.mul(0.035))).mul(sst(0.7, 0.95, front)))));
        }).Else(() => {
          // the toothed ring
          rough.assign(0.17);
          f0.assign(mix(gold, steel, 0.25));
          n.assign(normalize(n0.add(radial.mul(sin(r.mul(9)).mul(0.1).mul(near.mul(0.7).add(0.3)).mul(front)))));
        });
        return face({ p, n, V, alb, rough, f0, emit, own: rF.z });
      },
    });

    // ---- the trains: a big wheel and the two it drives, all three on one lean of their own, somewhere between the way and the wall ----
    const names = ['first', 'second', 'third'];
    const rad = TEETH.map((n) => (n * MODULE) / 2);
    const grown = size.parts * BIG;
    const trainOf = (w, k) => {
      const c = placeOf(w, k.mul(TRAINS[0]).add(TRAINS[1]));
      const own = c.id.mul(3).add(k).toVar();
      // (never in the opening, where no arm could hold it)
      const th = k.add(kit.rnd(own, 142).mul(0.7).add(0.15)).div(3).mul(TAU - 2 * OPENS - 0.7).add(midA + OPENS + 0.35).toVar();
      const far = kit.rnd(own, 147).mul(5).add(HOLE + 0.9 + rad[0] * grown).toVar();
      const t = kit.rnd(own, 148).sub(0.5).mul(0.95).toVar();
      return { id: c.id, own, z: c.z, th, at: vec3(cos(th).mul(far), sin(th).mul(far), c.z), ax: vec2(cos(th), sin(th)), t };
    };
    /** The middle of the train's wheel `which` in its own plane, and how far it has turned. */
    const wheelAt = (train, which) => {
      const a0 = turn.mul(STEP / rad[0]).mul(mod(train.own, 2).mul(2).sub(1)).add(train.own);
      if (which === 0) return { at: vec3(0), a: a0 };
      const psi = train.th.add(DRIVEN[which]);
      const [n0, n] = [TEETH[0], TEETH[which]];
      const off = (rad[0] + rad[which]) * grown;
      return { at: vec3(cos(psi).mul(off), sin(psi).mul(off), 0), a: a0.mul(-n0 / n).add(psi.mul((n0 + n) / n)).add(Math.PI - Math.PI / n) };
    };
    const wheels = names.map((name, which) => {
      const i = float(instanceIndex);
      const w = floor(i.div(3)).toVar();
      const k = mod(i, 3).toVar();
      const slot = k.mul(3).add(which).toVar();
      const train = trainOf(w, k);
      const { at: middle, a: ang } = wheelAt(train, which);
      const sz = stairZ.add(train.z.sub(slot.sub(4).mul(9)).sub(stairZ).mul(0.7));
      const out = clamp(W1.x.mul(1.3).sub(kit.rnd(slot.add(train.id.mul(9)), 132).mul(0.3)), 0, 1.1).mul(sst(13, 25, U.cam.z.sub(sz)));
      const round = slot.mul(TAU / 6).add(W1.z.mul(W1.w).mul(TAU / 8));
      const near2 = sst(22, 78, U.cam.z.sub(sz));
      const way = vec3(cos(round).mul(mix(float(10.6), float(12), near2)), sin(round).mul(8.4), sz);
      const grow = mix(float(grown), float(size.parts).mul([0.72, 1.2, 1.6][which]), out.min(1));
      const t = train.t.mul(out.min(1).oneMinus()).toVar();
      const [c, s] = [cos(t).toVar(), sin(t).toVar()];
      const at = mix(train.at.add(tilted(middle, train.ax, c, s)), way, out);
      const local = stand.put(tilted(spin(g, ang).mul(grow), train.ax, c, s).add(at), train.z);
      const vAt = varying(world(local), `gear${which}At`);
      const vN = varying(kit.bend(tilted(spin(gn, ang), train.ax, c, s), at.z), `gear${which}N`);
      const vQ = varying(vec4(g, S.attribute('part', 'float')), `gear${which}Q`);
      const vK = varying(slot, `gear${which}K`);
      return kit.body(`machine-gear${which}`, wheelOf(name), {
        place: world(local), count: WATCHES * 3, side: T.FrontSide,
        colour: () => {
          const p = vAt;
          const { V, near } = view(p);
          const n0 = normalize(vN).toVar();
          const r = length(vQ.xy).toVar();
          const radial = vec3(vQ.xy.div(max(r, 0.01)), 0);
          const n = normalize(n0.add(radial.mul(sin(r.mul(26)).mul(0.08).mul(near.mul(0.7).add(0.3))).mul(sst(0.6, 0.95, abs(n0.z)))));
          const f0 = select(mod(vK, 2).lessThan(0.5), steel, gold).mul(sst(rad[which] * 0.1, rad[which] * 0.4, r).mul(0.3).add(0.7)).toVar();
          const jewel = step(0.5, vQ.w).mul(sst(rad[which] * 0.12, rad[which] * 0.1, r)).toVar();
          const rim = sst(rad[which] - MODULE * 1.4, rad[which] + MODULE * 0.6, r);
          const hot = roles.small.mul(rim).mul(kit.heard(vK.mul(1.5).add(1), ahead(p.z)).max(0)).mul(0.8).mul(glowing.mul(0.5).add(0.5));
          return face({ p, n, V, alb: mix(f0.mul(0.05), ruby.mul(0.3), jewel), rough: mix(float(0.13), float(0.05), jewel), f0: mix(f0, vec3(0.08), jewel), emit: hot.add(ruby.mul(jewel).mul(0.7).mul(shine)) });
        },
      });
    });
    // the arm from the wall over the big wheel, a ruby in its end; and the axles
    const aw = float(instanceIndex);
    const aTrain = trainOf(floor(aw.div(3)), mod(aw, 3));
    const aT = [aTrain.ax, cos(aTrain.t), sin(aTrain.t)];
    const lift = vec3(0, 0, 3.4);
    const aP = stand.put(tilted(spin(g, aTrain.th).add(lift), ...aT).add(aTrain.at), aTrain.z);
    const aAt = varying(world(aP), 'armAt');
    const aN = varying(kit.bend(tilted(spin(gn, aTrain.th), ...aT), aTrain.z), 'armN');
    const aQ = varying(vec4(g, S.attribute('part', 'float')), 'armQ');
    const aF = varying(vec2(abs(gn.z), aTrain.own), 'armF');
    const arms = kit.body('machine-arms', shapeOf(kit, 'apart-arms', SHAPES['apart-arms']), {
      place: world(aP), count: WATCHES * 3, order: 0,
      colour: () => {
        const p = aAt;
        const { V, near } = view(p);
        const n1 = normalize(aN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const n = n0.toVar();
        const part = floor(aQ.w.add(0.5)).toVar();
        const f0 = select(mod(aF.y, 2).lessThan(0.5), gold, steel).toVar();
        const alb = f0.mul(0.04).toVar();
        const rough = float(0.08).toVar();
        const emit = vec3(0).toVar();
        S.If(part.equal(1), () => {
          f0.assign(vec3(0.09)); alb.assign(ruby.mul(0.25)); rough.assign(0.04);
          emit.assign(fireOf(n0, V, aQ.xy, kit.heard(mod(aF.y.mul(3), 13).add(1), ahead(p.z)).max(0)));
        }).ElseIf(part.equal(2), () => { f0.assign(gold); }).ElseIf(part.equal(3), () => {
          f0.assign(blue.mul(1.7)); alb.assign(blue.mul(0.12)); rough.assign(0.11);
        }).Else(() => {
          const x = aQ.x.mul(0.55).add(aQ.y.mul(0.83)).div(2.6).toVar();
          const hair = kit.rel(vec2(x.mul(5), aQ.x.mul(0.83).sub(aQ.y.mul(0.55)).mul(0.012))).y;
          const top = sst(0.7, 0.95, aF.x).toVar();
          rough.assign(mix(float(0.07), float(0.18), top));
          n.assign(normalize(n0.add(vec3(cos(aF.y), sin(aF.y), 0).mul(fract(x).sub(0.5).mul(0.3).add(hair.mul(0.035).mul(near))).mul(top))));
        });
        return face({ p, n, V, alb, rough, f0, emit });
      },
    });
    const xi = float(instanceIndex);
    const xWhich = mod(xi, 3).toVar();
    const xTrain = trainOf(floor(xi.div(9)), mod(floor(xi.div(3)), 3));
    const xAll = [0, 1, 2].map((k) => wheelAt(xTrain, k));
    const pick = (f) => select(xWhich.lessThan(0.5), f(xAll[0]), select(xWhich.lessThan(1.5), f(xAll[1]), f(xAll[2])));
    const xAng = pick((x) => x.a).toVar();
    const xThin = select(xWhich.lessThan(0.5), float(1), float(0.62));
    const xT = [xTrain.ax, cos(xTrain.t), sin(xTrain.t)];
    const xSize = vec3(xThin, xThin, 1).mul(clamp(W1.x.mul(-2).add(1), 0.001, 1));
    const xP = stand.put(tilted(spin(g, xAng).mul(xSize).add(pick((x) => x.at)), ...xT).add(xTrain.at), xTrain.z);
    const xAt = varying(world(xP), 'axleAt');
    const xN = varying(kit.bend(tilted(spin(gn, xAng), ...xT), xTrain.z), 'axleN');
    const xQ = varying(vec4(g, S.attribute('part', 'float')), 'axleQ');
    const axles = kit.body('machine-axles', shapeOf(kit, 'apart-axles', SHAPES['apart-axles']), {
      place: world(xP), count: WATCHES * 9, order: 0,
      colour: () => {
        const p = xAt;
        const { V } = view(p);
        const n1 = normalize(xN).toVar();
        const n = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const gem = step(0.5, xQ.w).toVar();
        return face({ p, n, V, own: NARROW, alb: mix(vec3(0.02), ruby.mul(0.25), gem), rough: mix(float(0.09), float(0.05), gem), f0: mix(steel, vec3(0.09), gem), emit: fireOf(n, V, xQ.xy, float(0.2)).mul(gem) });
      },
    });
    // the glow about the rubies in the arms
    const embers = kit.cards('machine-embers', WATCHES * 3, (i) => {
      const t = trainOf(floor(i.div(3)), mod(i, 3));
      return world(stand.put(tilted(lift.add(vec3(0, 0, 1.6)), t.ax, cos(t.t), sin(t.t)).add(t.at), t.z));
    }, () => float(7.5), (i, q) => ruby.mul(pow(kit.disc(q), 2.2)).mul(0.5).mul(shine), { order: 22 });

    // ---- the balance: a ring of gold with weights on its rim, over it the hairspring of blued steel that breathes with it ----
    const swing = cos(heart.w.mul(Math.PI)).mul(size.swing).mul(1.5).toVar();
    const bc = placeOf(float(instanceIndex), float(PIECE.balance));
    const bT = leanOf(float(PIECE.balance), bc.id);
    const bP = stand.put(tilted(spin(g, swing), ...bT).add(vec3(0, 0, bc.z)), bc.z);
    const bAt = varying(world(bP), 'balanceAt');
    const bN = varying(kit.bend(tilted(spin(gn, swing), ...bT), bc.z), 'balanceN');
    const bQ = varying(vec4(g, S.attribute('part', 'float')), 'balanceQ');
    const balance = kit.body('machine-balance', shapeOf(kit, 'apart-balance', SHAPES['apart-balance']), {
      place: world(bP), count: WATCHES, order: 0,
      colour: () => {
        const p = bAt;
        const { V, near } = view(p);
        const n1 = normalize(bN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const r = length(bQ.xy);
        const n = normalize(n0.add(vec3(normalize(bQ.xy), 0).mul(sin(r.mul(30)).mul(0.08).mul(near)).mul(abs(n0.z))));
        const f0 = mix(gold, blue.mul(1.6).add(0.04), step(0.5, bQ.w));
        return face({ p, n, V, own: NARROW, alb: f0.mul(0.05), rough: float(0.09), f0 });
      },
    });
    const TURNS = 5.5;
    const hc = placeOf(float(instanceIndex), float(PIECE.spring));
    const t0 = g.x; // (along it, from the inner end out)
    const hA = t0.mul(TURNS * TAU).add(swing.mul(t0.oneMinus())).toVar();
    const hOut = mix(float(HOLE + 0.4), float(17.6), t0).add(sin(t0.mul(Math.PI)).mul(swing).mul(0.55));
    const hRise = sin(t0.mul(Math.PI)).mul(2.6).add(t0.mul(3));
    const thick = max(float(0.075), abs(U.cam.z.sub(hc.z)).mul(0.0008));
    const hz = hc.z.add(hRise);
    // (a strip on edge: its four corners round it)
    const corner = fract(g.y.mul(0.25).add(0.125)).mul(4).floor();
    const cw = select(corner.lessThan(0.5).or(corner.greaterThan(2.5)), float(-1), float(1));
    const cv = select(corner.lessThan(1.5), float(-1), float(1));
    const hP = stand.put(vec3(cos(hA).mul(hOut.add(cw.mul(thick))), sin(hA).mul(hOut.add(cw.mul(thick))), hz.add(cv.mul(0.42))), hc.z);
    const hAt = varying(world(hP), 'springAt');
    const hN = varying(vec3(cos(hA).mul(cw), sin(hA).mul(cw), cv.mul(0.35)), 'springN');
    const hT = varying(t0, 'springT');
    const spring = kit.body('machine-hairspring', kit.grid(kit.span(520, 0, 1), Float32Array.from([0, 1, 2, 3, 4])), {
      place: world(hP), count: WATCHES, order: 0,
      colour: () => {
        const p = hAt;
        const { V } = view(p);
        const n1 = normalize(hN).toVar();
        const n = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const f0 = mix(vec3(0.08, 0.2, 0.85), vec3(0.45, 0.3, 0.95), sst(0, 1, hT)).mul(1.35);
        const run = kit.heard(floor(hT.mul(13)).add(1), ahead(p.z)).max(0);
        return face({ p, n, V, own: NARROW, alb: f0.mul(0.1), rough: float(0.13), f0, emit: mix(vec3(0.25, 0.45, 1), roles.small, 0.5).mul(run.mul(1.1).add(0.05)) });
      },
    });

    // small pieces adrift: pins, screws and rubies
    const oi = float(instanceIndex);
    const oc = kit.cell(floor(oi.div(3)), 13, 1);
    const oId = oc.id.mul(3).add(mod(oi, 3));
    const oa = kit.rnd(oId, 135).mul(TAU);
    const oKind = step(0.55, kit.rnd(oId, 136));
    const oTag = S.attribute('part', 'float');
    const own = is(oTag, 0).mul(oKind.oneMinus()).add(is(oTag, 1).mul(oKind));
    const tip = U.t.mul(kit.rnd(oId, 137).sub(0.5).mul(1.6)).add(oId);
    const tumble = (v) => { const w = vec3(v.x, v.y.mul(cos(tip)).sub(v.z.mul(sin(tip))), v.y.mul(sin(tip)).add(v.z.mul(cos(tip)))); return vec3(w.x.mul(cos(oa)).add(w.z.mul(sin(oa))), w.y, w.z.mul(cos(oa)).sub(w.x.mul(sin(oa)))); };
    const oR = kit.rnd(oId, 138).mul(kit.rnd(oId, 149)).mul(24).add(12.6);
    const oz = oc.z.add(kit.rnd(oId, 139).mul(13));
    const oP = stand.put(tumble(g.mul(own)).mul(kit.rnd(oId, 140).mul(0.6).add(0.6)).add(vec3(cos(oa).mul(oR), sin(oa).mul(oR), oz)), oz);
    const oAt = varying(world(oP), 'looseAt');
    const oN = varying(tumble(gn), 'looseN');
    const oQ = varying(vec2(oTag, kit.rnd(oId, 141)), 'looseQ');
    const loose = kit.body('machine-loose', shapeOf(kit, 'apart-loose', SHAPES['apart-loose']), {
      place: world(oP), count: 60, order: 0,
      colour: () => {
        const p = oAt;
        const { V } = view(p);
        const n1 = normalize(oN).toVar();
        const n = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const gem = step(0.5, oQ.x).toVar();
        const f0 = mix(select(oQ.y.lessThan(0.5), blue.mul(1.6), gold), vec3(0.09), gem);
        const fire = pow(abs(dot(n, V)), 2).mul(gem);
        return face({ p, n, V, own: NARROW, alb: mix(f0.mul(0.06), ruby.mul(0.3), gem), rough: mix(float(0.1), float(0.05), gem), f0, emit: ruby.mul(fire).mul(1.1).mul(shine) });
      },
    });

    // the dust itself: it is bright in the shafts, and gone in the shadows
    const motes = kit.cards('machine-dust', 420, (i) => {
      const c = kit.cell(floor(i.div(30)), 9, 1);
      const id = c.id.mul(30).add(mod(i, 30)).toVar();
      const a = kit.rnd(id, 133).mul(TAU).add(U.t.mul(0.01));
      const r = sqrt(kit.rnd(id, 134)).mul(32).add(2);
      const z = c.z.add(kit.rnd(id.mul(1.7), 150).mul(9));
      return world(stand.put(vec3(cos(a).mul(r), sin(a).mul(r).add(sin(U.t.mul(0.2).add(id)).mul(0.6)), z), z));
    }, (i) => kit.rnd(i, 150).mul(0.05).add(0.035), (i, q, dist, at) => roles.light.mul(kit.disc(q)).mul(lit(kit.toRoom(at).toVar())).mul(sst(2, 9, dist)).mul(1.5).mul(shine), { order: 24 });

    return {
      objects: [wall, hoops, rings, ...wheels, arms, axles, balance, spring, loose, embers, motes],
      sunAt: (p, n) => roles.light.mul(max(dot(n, to), 0)).mul(lit(kit.toRoom(p).toVar())).mul(1.1).mul(shine),
      ring: 0,
      roles,
      rest: () => roles.rest(),
      update(s, { song }) {
        roles.step(s.dt);
        const thrown = song.drop.on ? Math.exp(-song.down * 1.4) * song.level : 0;
        near1.value = Math.max(0, song.build * song.beat * song.level) - 0.5 * thrown;
      },
      lamps(s) {
        const { m } = kit;
        const first = Math.floor(s.z / 62) + 1;
        // (low along the wall, on the side the light does not reach)
        return [0, 1].map((k) => {
          const id = first - k;
          const dir = modOf(id, 2) * 2 - 1;
          const a = midA + Math.PI + dir * 0.75;
          const z = id * 62;
          const near = Math.min(1, Math.max(0, (s.z - z + 36) / 18)) * Math.min(1, Math.max(0, (z - s.z + 1.5 * 62) / 30));
          const c = roles.tone(dir > 0 ? 0.15 : 0.6, 0.35).clone();
          return [Math.cos(a) * 33, Math.sin(a) * 33, z, 21, c, (0.3 + 1.1 * Math.max(0, m.x[modOf(id * 5, 13)])) * near * (0.4 + 0.6 * W0.value.y), 2.6];
        });
      },
      // the case's end: a polished rim, milled like a coin
      mouth: {
        loop: Array.from({ length: 96 }, (_, i) => { const t = (i / 96) * TAU; const r = CASE * (Math.abs(Math.cos(t)) ** CUSHION + Math.abs(Math.sin(t)) ** CUSHION) ** (-1 / CUSHION); return [Math.cos(t) * r, Math.sin(t) * r]; }),
        face: ({ p, n, V, dist, q }) => {
          const flute = sin(q.x.mul(5.2)).mul(sst(-0.7, -1, q.y)).mul(sst(110, 40, dist)).toVar();
          return { p, n: normalize(n.add(vec3(n.y, n.x.negate(), 0).mul(flute).mul(0.4))), V, alb: vec3(0.02), rough: float(0.13), f0: gold.mul(flute.mul(0.1).add(0.9)), gloss: float(1), emit: sunlit(p, n, V, vec3(0.02), float(0.13), gold) };
        },
      },
      solid: (x, y) => Math.abs(y) > 8.8 || Math.abs(x) > 10,
    };
  },
};

/** The pieces about the way: the toothed ring in the case, dial, plate, bridges and the back's half plate. */
function* piecesOf(kit) {
  const { T } = kit;
  const lathe = lathes(kit);
  const parts = [];
  const put = (geometry, tag) => parts.push([geometry, tag]);
  /** The outer edge goes over to the circle `o` beside the way, the hole stays: a ring's points each by its radius, a small piece whole by its `at`. */
  const askew = (geometry, o, at = null) => {
    const P0 = geometry.attributes.position;
    for (let i = 0; i < P0.count; i++) {
      const [x, y] = [P0.getX(i), P0.getY(i)];
      const k = Math.min(1, Math.max(0, ((at ?? Math.hypot(x, y)) - HOLE) / (o.r - HOLE)));
      P0.setXY(i, x + o.x * k, y + o.y * k);
    }
    return geometry;
  };
  put(yield* toothed(kit), 0);
  yield;
  // 2 the dial: enamel, its figures, a gold edge
  const flat = (r0, r1, thick, more = []) => lathe([[r0, -thick], [r0 + 0.12, -thick - 0.1], ...more.map((r) => [r, -thick - 0.1]), [r1 - 0.12, -thick - 0.1], [r1, -thick], [r1, thick], [r1 - 0.12, thick + 0.1], ...[...more].reverse().map((r) => [r, thick + 0.1]), [r0 + 0.12, thick + 0.1], [r0, thick], [r0, -thick]]);
  put(askew(flat(HOLE, DIAL.r - 0.6, 0.12, [14, 16, 17.6]), DIAL), 2);
  put(askew(lathe([[DIAL.r - 0.6, -0.4], [DIAL.r - 0.1, -0.34], [DIAL.r, 0], [DIAL.r - 0.1, 0.34], [DIAL.r - 0.6, 0.4], [DIAL.r - 0.6, -0.4]]), DIAL), 3);
  put(lathe([[HOLE - 0.22, -0.3], [HOLE + 0.05, -0.34], [HOLE + 0.05, 0.34], [HOLE - 0.22, 0.3], [HOLE - 0.3, 0], [HOLE - 0.22, -0.3]]), 3);
  yield;
  // the batons of the twelve hours stand on it
  for (let k = 0; k < 12; k++) {
    const long = k % 3 ? 2.1 : 2.8;
    put(askew(kit.block(k % 3 ? 0.34 : 0.62, long, 0.3, 0.07).translate(0, 16.6 - long / 2 + 0.4, 0.36).rotateZ((-k / 12) * TAU), DIAL, 15.6), 4);
  }
  yield;
  // 5 the plate: brushed and pearled, jewels in gold settings, blue screws; 6 the bridges, striped; 9 the back's half plate
  put(askew(flat(HOLE, PLATE.r, 0.7, [15, 18]), PLATE), 5);
  for (const [from, to2, r0, r1] of ARMS) put(arm(T, from * TAU, to2 * TAU, r0, r1, 0.62), 6);
  put(arm(T, BACK[0] * TAU, BACK[1] * TAU, BACK[2], BACK[3], 0.9), 9);
  yield;
  // jewels and screws on plate and bridges: 7 ruby, 8 screw, 10 the gold about a jewel; on the bridges 17, 18, 20
  const setIn = (r, a, big, tag) => {
    const [x, y] = [Math.cos(a) * r, Math.sin(a) * r];
    const on = tag === 'plate';
    const at = on ? 0.8 : tag === 'back' ? 1 : 0.72;
    const more = on ? 0 : tag === 'back' ? 20 : 10;
    const lay = (geometry, no) => put(on ? askew(geometry, PLATE, r) : geometry, no);
    if (big > 0) {
      lay(lathe([[big * 0.34, 0.02], [big * 0.5, 0.16], [big * 0.86, 0.24], [big, 0.06], [big, -0.2], [big * 0.34, -0.2]], 30).translate(x, y, at + 0.06), 7 + more);
      lay(lathe([[big, -0.1], [big * 1.08, 0.16], [big * 1.42, 0.16], [big * 1.5, -0.1]], 34).translate(x, y, at), 10 + more);
    } else {
      const turned = a * 7;
      for (const s of [-1, 1]) lay(half(T, 0.62, 0.075).rotateZ(turned + (s > 0 ? 0 : Math.PI)).translate(x, y, at + 0.02), 8 + more);
      lay(lathe([[0.01, 0.06], [0.6, 0.06], [0.64, -0.1]], 18).translate(x, y, at), 8 + more);
      lay(lathe([[0.62, -0.1], [0.7, 0.1], [0.94, 0.1], [1, -0.1]], 20).translate(x, y, at), 10 + more);
    }
  };
  for (const [r, a, big] of [[14.6, 0.4, 0.62], [17.6, 1.25, 0.95], [14.9, 2.2, 0.55], [18, 3.05, 1.15], [14.4, 3.9, 0.6], [17.4, 4.75, 0.8], [15.2, 5.6, 0.66]]) setIn(r, a, big, 'plate');
  yield;
  for (let k = 0; k < 9; k++) setIn(20, (k / 9) * TAU + 0.12, 0, 'plate');
  yield;
  for (const [r, a, big] of [[15.6, 0.75, 0.8], [15.4, 2.1, 0.62], [14.9, 3.4, 0.66], [17.6, 4.9, 1.2], [16.4, 5.65, 0.6]]) setIn(r, a, big, 'bridge');
  for (const [r, a] of [[17, 0.5], [13.9, 1.5], [17, 2.38], [13.6, 3], [16.2, 3.85], [15.4, 4.5], [20, 5.3], [15, 5.95]]) setIn(r, a, 0, 'bridge');
  yield;
  for (const [r, a, big] of [[25, 1.2, 2], [21, 2.3, 1.1], [28.5, 2.85, 1.4]]) setIn(r, a, big, 'back');
  for (const [r, a] of [[20, 0.85], [30.5, 0.9], [30.6, 1.75], [20, 3.35], [30, 3.35]]) setIn(r, a, 0, 'back');
  yield;
  return kit.merge(parts);
}

/** A rib of the case. */
function hoopsOf(kit) {
  return kit.turned([[CASE + 1, -1.7], [CASE - 3, -1.7], [CASE - 3.6, -1.45], [CASE - 3.9, -0.9], [CASE - 4, 0], [CASE - 3.9, 0.9], [CASE - 3.6, 1.45], [CASE - 3, 1.7], [CASE + 1, 1.7]], 128).rotateX(Math.PI / 2);
}

/** The arm over a train, a ruby in its end, its screws. */
function armsOf(kit) {
  const { T } = kit;
  const lathe = lathes(kit);
  return kit.merge([
    [cock(T), 0],
    [lathe([[0.62, 0.1], [0.95, 0.34], [1.6, 0.46], [1.95, 0.1], [1.95, -2.1], [0.62, -2.1]], 40).translate(0, 0, 1.05), 1],
    [lathe([[1.95, -0.1], [2.05, 0.3], [2.6, 0.3], [2.75, -0.1]], 44).translate(0, 0, 0.95), 2],
    ...[[21, 3.4], [21, -3.4], [8.6, 0]].flatMap(([x, y]) => [
      ...[-1, 1].map((s) => [half(T, 0.95, 0.12).rotateZ(x + (s > 0 ? 0 : Math.PI)).translate(x, y, 0.98), 3]),
      [lathe([[0.95, -0.1], [1.05, 0.14], [1.4, 0.14], [1.5, -0.1]], 34).translate(x, y, 0.95), 2],
    ]),
  ]);
}

/** An axle with its small toothed drum and the ruby it runs in. */
function axlesOf(kit) {
  const { T } = kit;
  const lathe = lathes(kit);
  return kit.merge([
    [lathe([[0.01, -7.6], [0.2, -7.5], [0.24, -6.6], [0.55, -6.2], [0.6, -4], [0.6, 2.6], [0.24, 3], [0.2, 4.6], [0.01, 4.7]], 20), 0],
    ...Array.from({ length: 10 }, (_, k) => [new T.BoxGeometry(0.62, 0.34, 3).translate(0.85, 0, -3.2).rotateZ((k / 10) * TAU), 0]),
    [lathe([[0.3, -0.28], [0.95, -0.28], [1.2, 0], [0.95, 0.28], [0.3, 0.28]], 26).translate(0, 0, -7.1), 1],
  ]);
}

function balanceOf(kit) {
  const { T } = kit;
  const lathe = lathes(kit);
  const bal = [[lathe([[14.2, -0.7], [15.6, -0.7], [15.8, -0.5], [15.8, 0.5], [15.6, 0.7], [14.2, 0.7], [14.05, 0.5], [14.05, -0.5], [14.2, -0.7]]), 0]];
  for (let k = 0; k < 16; k++) {
    const a = ((k + 0.5) / 16) * TAU;
    const long = k % 4 === 0 ? 1.3 : 0.85;
    bal.push([new T.CylinderGeometry(0.42, 0.42, long, 20).rotateZ(-Math.PI / 2).translate(15.8 + long / 2, 0, 0).rotateZ(a), k % 4 === 0 ? 1 : 0]);
  }
  // three short arms stand inward from the ring and hold the spring's stud
  for (let k = 0; k < 3; k++) bal.push([kit.block(1.6, 0.7, 0.5, 0.1).translate(13.4, 0, 0).rotateZ((k / 3) * TAU + 0.5), 0]);
  return kit.merge(bal);
}

function looseOf(kit) {
  const { T } = kit;
  return kit.merge([
    [new T.CylinderGeometry(0.5, 0.5, 0.34, 6).rotateX(Math.PI / 2), 0], [new T.CylinderGeometry(0.2, 0.2, 1.5, 12).rotateX(Math.PI / 2).translate(0, 0, -0.9), 0],
    [new T.TorusGeometry(0.42, 0.24, 10, 18), 1],
  ]);
}

/** The ring in the case with its teeth turned inward: 132 of them, their sides cut straight. */
function* toothed(kit) {
  const [n, per] = [132, 6];
  const rows = [[CASE - 2.5, -1.9], [CASE - 5.2, -1.9], [CASE - 5.5, -1.6], [CASE - 5.5, 1.6], [CASE - 5.2, 1.9], [CASE - 2.5, 1.9]];
  const g = kit.turned(rows, n * per).rotateX(Math.PI / 2);
  yield;
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const [x, y] = [P.getX(i), P.getY(i)];
    const r = Math.hypot(x, y);
    if (r > CASE - 4) continue;
    const u = ((((Math.atan2(y, x) / TAU) * n) % 1) + 1) % 1;
    const k = 1 - (Math.min(1, Math.max(0, (Math.abs(u - 0.5) - 0.17) / 0.17)) * 2.2) / r;
    P.setXY(i, x * (2 - k), y * (2 - k));
  }
  yield;
  g.computeVertexNormals();
  return g;
}

/** An arm that reaches in from the wall: broad at its foot, waisted, round at its end, a long slot through it, its edges cut at a slant. */
function cock(T) {
  const shape = new T.Shape();
  shape.moveTo(36, 8.4);
  shape.bezierCurveTo(24, 8, 17, 3.6, 0, 3.7);
  shape.absarc(0, 0, 3.7, Math.PI / 2, (3 * Math.PI) / 2, false);
  shape.bezierCurveTo(12, -3.9, 21, -5.2, 36, -9.4);
  shape.closePath();
  const slot = new T.Path();
  slot.absarc(17, -0.2, 0.9, Math.PI / 2, (3 * Math.PI) / 2, false);
  slot.absarc(27.5, -0.3, 1.8, -Math.PI / 2, Math.PI / 2, false);
  slot.closePath();
  shape.holes.push(slot);
  const g = new T.ExtrudeGeometry(shape, { depth: 1.5, bevelEnabled: true, bevelThickness: 0.24, bevelSize: 0.24, bevelSegments: 2, steps: 1, curveSegments: 18 });
  return rounded(g.translate(0, 0, -0.75));
}

/** Half of a screw's head: a half disc with its edge cut at a slant, `gap` from the middle of the slot. */
function half(T, r, gap) {
  const shape = new T.Shape();
  const from = Math.asin(gap / r);
  for (let i = 0; i <= 12; i++) { const a = from + (i / 12) * (Math.PI - 2 * from); const [x, y] = [Math.cos(a) * (r - 0.06), Math.sin(a) * (r - 0.06) + 0.03]; if (i) shape.lineTo(x, y); else shape.moveTo(x, y); }
  shape.closePath();
  return new T.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.06, bevelSegments: 1, steps: 1 });
}

/** A piece of a flat ring with round ends, from the angle `a0` to `a1`, its edges cut at a slant. */
function arm(T, a0, a1, r0, r1, thick) {
  const shape = new T.Shape();
  const n = 40;
  const mid = (r0 + r1) / 2; const h = (r1 - r0) / 2;
  const at = [];
  for (let i = 0; i <= n; i++) { const a = lerp(a0, a1, i / n); at.push([Math.cos(a) * r1, Math.sin(a) * r1]); }
  for (let i = 1; i < 14; i++) { const b = (i / 14) * Math.PI; const [c, s] = [Math.cos(a1), Math.sin(a1)]; at.push([c * (mid + Math.cos(b) * h) - s * Math.sin(b) * h * 0.9, s * (mid + Math.cos(b) * h) + c * Math.sin(b) * h * 0.9]); }
  for (let i = n; i >= 0; i--) { const a = lerp(a0, a1, i / n); at.push([Math.cos(a) * r0, Math.sin(a) * r0]); }
  for (let i = 1; i < 14; i++) { const b = Math.PI + (i / 14) * Math.PI; const [c, s] = [Math.cos(a0), Math.sin(a0)]; at.push([c * (mid + Math.cos(b) * h) - s * Math.sin(b) * h * 0.9, s * (mid + Math.cos(b) * h) + c * Math.sin(b) * h * 0.9]); }
  at.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  shape.closePath();
  const g = new T.ExtrudeGeometry(shape, { depth: thick * 2, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.16, bevelSegments: 2, steps: 1 });
  return rounded(g.translate(0, 0, -thick));
}

/** The faces of an edge that meet at less than about 30 degrees share their normal: bent in short straights it mirrors as one curve. The flat of the
 * piece stays flat. */
function rounded(g) {
  const [P, N] = [g.attributes.position, g.attributes.normal];
  const at = new Map();
  const key = (i) => `${Math.round(P.getX(i) * 200)},${Math.round(P.getY(i) * 200)},${Math.round(P.getZ(i) * 200)}`;
  for (let i = 0; i < P.count; i++) { const k = key(i); const l = at.get(k); if (l) l.push(i); else at.set(k, [i]); }
  const out = new Float32Array(P.count * 3);
  for (const same of at.values()) {
    for (const i of same) {
      const [x, y, z] = [N.getX(i), N.getY(i), N.getZ(i)];
      const flat = Math.abs(z) > 0.99;
      let [a, b, c] = [0, 0, 0];
      for (const j of same) { const [u, v, w] = [N.getX(j), N.getY(j), N.getZ(j)]; if (flat === Math.abs(w) > 0.99 && u * x + v * y + w * z > 0.86) { a += u; b += v; c += w; } }
      const l = Math.hypot(a, b, c) || 1;
      out[i * 3] = a / l; out[i * 3 + 1] = b / l; out[i * 3 + 2] = c / l;
    }
  }
  N.array.set(out);
  return g;
}
