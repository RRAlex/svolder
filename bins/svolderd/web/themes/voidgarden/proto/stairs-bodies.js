/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The basins that are bodies of their own (./stairs.js draws the land): those that wind round the well and those of the broken stairs, and the
// water that falls from their rims. A basin is one shape (./stairs-forms.js `bowl`): its pool, its rounded rim and the stone it hangs on, in one
// opaque skin, so a pixel is lit once.
//
//   createBodies(kit, P, on)   `{ objects: [{ name, mesh }], update(s) }`; `on` is `{ shareOf(name, z), playedAt(z, dx), flowing, toneOf(k), gloom() }`: how much of a
//                              form stands at `z`, what is played there `(fall: vec4, pool: vec4)`, the falls' clock, a colour of the set by a number, how dark
//                              the sky is

import { hazeOf } from './finish.js';
import { LONG, PIECE, RUN, STEP, WELL, bowl, pieceAt, sheet } from './stairs-forms.js';

/** How many feet of falls the sea is lit by, how many clouds of mist stand at each. */
const FEET = 7;
const MISTS = 4;

export function createBodies(kit, P, on) {
  const { S, T, U, sh, sst } = kit;
  const {
    Fn, float, vec2, vec3, vec4, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, abs, fract, cross, cameraPosition, instanceIndex,
  } = S;
  const TAU = Math.PI * 2;
  const rnd = (id, k) => { const i = S.mod(id, 997); return kit.exact(vec2(i.mul(13).add(k * 101), i.mul(7).add(k * 17))).x; };
  const { flowing } = on;
  const pale = (c) => mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), 0.42);

  // ---- where a basin of the well is: `id` counts down the stair
  const rise = P.pitch / P.turn;
  const wellId = (i) => i.add(floor(U.cam.z.add(WELL.behind).negate().div(rise)));
  const wellPhi = (id) => S.mod(id, P.turn).mul((TAU / P.turn) * P.way).add(P.off);
  const inner = (id) => rnd(id, 1).mul(3).add(P.mouth);
  // ---- the pieces of the broken stairs, worked out for the few that are near
  const spare = () => Array.from({ length: PIECE.count }, () => new T.Vector4(0, -900, 0, 0));
  const [placeP, wayP, bendP, stepP] = [0, 1, 2, 3].map(() => S.uniformArray(spare(), 'vec4'));
  /** One of the track's three colours, never two mixed: far apart in hue they would be grey. */
  const pure = (k) => on.toneOf(floor(k.mul(3).add(0.5)).div(3));

  /** What a basin plays that a stroke reaches `after` seconds after its step: the stroke's light runs down the stair, basin after basin. */
  const later = (it, after) => {
    const pool = it.pool.toVar();
    const age = pool.y.div(17).sub(after).toVar();
    const flash = pool.z.mul(sst(0, 0.05, age)).mul(exp(max(age, 0).mul(-6)));
    return { fall: it.fall, pool: vec4(pool.x.mul(0.6).add(flash.mul(1.7)), age.mul(17), pool.z.mul(S.step(0, age)), pool.w) };
  };
  /** What a basin of each form is, from the numbers of its shape: `{ at, n, local, own, tone, falls }`. */
  const forms = {
    well: (i) => {
      const g = positionGeometry;
      const b = S.attribute('bowl', 'vec4');
      const e = S.attribute('edge', 'vec4');
      const id = wellId(i).toVar();
      const zk = id.mul(-rise).toVar();
      const k = on.shareOf('well', zk).toVar();
      const from = inner(id).toVar();
      const to = float(WELL.radius + 2.5);
      const half = to.sub(from).mul(0.5).toVar();
      const wob = kit.exact(vec2(g.x.mul(1.6).add(S.mod(id, 97).mul(3.7)), g.y.mul(1.6).add(5))).x.sub(0.5).toVar();
      const e2 = vec2(e.x, e.y).toVar();
      // the stone draws back to the wall as it goes down, in tongues
      const down = b.z.toVar();
      const deep = rnd(id, 2).mul(5).add(7).add(wob.mul(9)).toVar();
      const r = mix(from.add(half.mul(g.y.mul(g.z).mul(wob.mul(0.16).add(1)).add(1))).add(e2.y.mul(b.x)), to, down.mul(0.82).mul(wob.mul(0.5).add(1))).toVar();
      const sweep = to.sub(r).div(half.mul(2)).mul(0.55 * P.way);
      const phi = wellPhi(id).add(g.x.mul(g.z).mul(0.58).mul(down.mul(-0.35).add(1)).add(sweep).mul(TAU / P.turn)).add(e2.x.mul(b.x).div(r)).toVar();
      const [cs, sn] = [cos(phi).toVar(), sin(phi).toVar()];
      const out = vec3(sn, cs.negate(), 0).toVar();
      const round = vec3(cs, sn, 0);
      const at = vec3(kit.line(zk), WELL.axis, zk).add(out.mul(mix(to.add(4), r, sst(0.94, 1, k)))).add(vec3(0, 0, b.y.sub(down.mul(deep)))).toVar();
      const n = round.mul(e2.x.mul(e.z)).add(out.mul(e2.y.mul(e.z))).add(vec3(0, 0, e.w));
      // (it draws back into the wall where the well ends, and where there is no wall there is none of it)
      return {
        at: mix(vec3(at.x, at.y.sub(900), at.z), at, S.step(0.975, k)), n, id, k,
        // (the pool's own units; how far down the stone; where the water comes in, -1, and leaves, 1)
        local: vec4(g.x.mul(g.z).mul(r).mul((TAU / P.turn) * 0.58), r, b.y.sub(down.mul(deep)), b.w),
        stream: g.x.mul(g.z).mul(P.way).mul(0.8).sub(g.y.mul(g.z).mul(0.45)),
        runs: e2.y.negate().add(e2.x.mul(0.7 * P.way)),
        played: later(on.playedAt(zk, out.x.mul(30)), fract(zk.div(LONG)).mul(RUN.well)),
        tone: pure(id.div(P.turn * 1.45)),
      };
    },
    broken: (i) => {
      const g = positionGeometry;
      const b = S.attribute('bowl', 'vec4');
      const e = S.attribute('edge', 'vec4');
      const no = floor(i.div(PIECE.basins)).toVar();
      const j = i.sub(no.mul(PIECE.basins)).toVar();
      const A = placeP.element(S.int(no)).toVar();
      const B = wayP.element(S.int(no)).toVar();
      const C = bendP.element(S.int(no)).toVar();
      const D = stepP.element(S.int(no)).toVar();
      // the stair winds: a basin looks another way than the one under it, and lies on the arc between (./stairs-forms.js `basinAt`)
      const turned = (a) => { const [c, s] = [cos(a), sin(a)]; return vec3(B.x.mul(c).sub(B.y.mul(s)), 0, B.y.mul(c).add(B.x.mul(s))); };
      const g3 = turned(C.x.mul(j)).toVar();
      const side = vec3(g3.z.negate(), 0, g3.x);
      const back = turned(C.x.mul(0.5).mul(j)).mul(D.x.mul(A.w)).mul(sin(C.x.mul(0.5).mul(j)).div(sin(C.x.mul(0.5))));
      const size = A.w.mul(S.step(j.add(0.5), B.z)).toVar();
      const own = B.w.add(j.mul(0.37)).toVar();
      const wob = kit.exact(vec2(g.x.mul(1.7).add(own.mul(61)), g.y.mul(1.7).add(j.mul(7)))).x.sub(0.5).toVar();
      const e2 = vec2(e.x, e.y).toVar();
      const down = b.z.toVar();
      // (the front of a step stands upright; under the stair the rock is torn off)
      const crag = kit.exact(vec2(g.x.mul(4.7).add(own.mul(23)), g.y.mul(4.7).add(down.mul(3.1)))).x.sub(0.5).toVar();
      const thin = mix(float(1), wob.mul(0.9).add(0.36), sst(0.34, 1.05, down)).add(crag.mul(0.55).mul(sst(0.1, 0.5, down))).toVar();
      // no two of its steps are broken off at the same place
      const a = size.mul(STEP.wide).mul(C.y.mul(C.z.mul(j).add(1))).mul(fract(own.mul(5.3)).mul(0.34).add(0.78));
      const off = fract(own.mul(9.7)).sub(0.5).mul(size).mul(4.5);
      const lx = g.x.mul(g.z).mul(wob.mul(0.1).add(1)).mul(a).mul(thin).add(e2.x.mul(b.x)).toVar();
      const ly = g.y.mul(g.z).mul(wob.mul(0.12).add(1)).mul(size.mul(STEP.deep)).mul(thin).add(e2.y.mul(b.x)).toVar();
      const torn = kit.exact(vec2(g.x.mul(2.3).add(own.mul(17)), g.y.mul(2.3))).x.toVar();
      const deep = size.mul(torn.mul(torn).mul(22).add(9)).mul(D.z).mul(mix(float(0.72), float(1.25), j.div(PIECE.basins - 1))).toVar();
      const height = b.y.sub(down.mul(deep)).toVar();
      const at = A.xyz.add(g3.mul(ly)).sub(back).add(side.mul(lx.add(off))).add(vec3(0, height.add(j.mul(D.y).mul(A.w)), 0)).toVar();
      const n = side.mul(e2.x.mul(e.z)).add(g3.mul(e2.y.mul(e.z))).add(vec3(0, e.w, 0));
      return {
        at: mix(vec3(at.x, -900, at.z), at, S.step(0.01, size)), n, id: own.mul(10).add(j), k: float(1),
        local: vec4(lx, ly.add(j.mul(13)), height, b.w),
        stream: g.y.mul(g.z),
        runs: e2.y,
        played: later(on.playedAt(A.z, A.x.sub(kit.line(A.z))), max(B.z.sub(1).sub(j), 0).mul(RUN.piece)),
        tone: pure(B.w.mul(1.7)).mul(j.mul(0.06).add(0.85)),
      };
    },
  };

  const basins = (name, count) => {
    const m = kit.material(`stair-${name}`);
    const f = forms[name](float(instanceIndex));
    const at = varying(f.at, `${name}At`);
    const N = varying(f.n, `${name}N`);
    const L = varying(f.local, `${name}L`);
    const O = varying(vec4(rnd(f.id, 5), f.stream, f.runs, f.played.fall.x), `${name}O`);
    const light = varying(f.played.pool, `${name}Lamp`);
    const tone = varying(f.tone, `${name}Tone`);
    const haze = hazeOf(kit, name).of(f.at);
    // (under a dark sky the pools light the stone they hang on)
    const dusk = name === 'broken' ? varying(on.gloom(), 'brokenDusk') : null;
    m.positionNode = f.at;
    m.colorNode = Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const near = sst(95, 12, dist).toVar();
      const n0 = normalize(N).toVar();
      const part = L.w;
      const glow = tone.mul(max(O.x.mul(0.3).add(0.5).add(light.x), 0.06)).toVar();
      const col = vec3(0).toVar();
      S.If(part.lessThan(1.01), () => {
        // the pool: lit from where the water comes in, its bed of stones seen dimmer the deeper it lies, light where it is shallow at the shore
        const q = L.xy.add(O.x.mul(90)).toVar();
        const w1 = kit.fbm(q.mul(0.36).add(vec2(U.t.mul(0.1), U.t.mul(-0.16))), 3, 0.2).yz.mul(near).toVar();
        const shore = sst(0.45, 1, part).toVar();
        const bed = kit.heap(q.mul(0.24).add(w1.mul(0.08)), 2).toVar();
        const stones = bed.x.mul(bed.x).mul(max(bed.y.add(bed.z).mul(-0.5).add(0.85), 0.2)).toVar();
        const caustic = pow(max(float(1).sub(abs(kit.fbm(q.mul(0.85).add(w1.mul(0.5)).add(vec2(U.t.mul(0.2), 0)), 2).x.sub(0.5)).mul(7)), 0), 3).toVar();
        const churn = exp(O.y.add(1).mul(-1.7)).toVar();
        const away = O.y.add(1).mul(6).toVar();
        const ring = exp(away.sub(light.y).mul(0.4).pow2().negate()).mul(light.z).toVar();
        // (deep it takes the light's other colours away, at the shore the pale stone shows)
        const clear = pow(glow.add(0.02), vec3(mix(float(1.45), float(0.8), shore))).toVar();
        const swell = sin(away.mul(1.5).sub(flowing.t.mul(2.6)).add(w1.x.mul(4))).mul(exp(away.mul(-0.16))).mul(near).toVar();
        const body = clear.mul(churn.mul(1.5).add(0.34).add(shore.mul(shore).mul(0.7))).mul(stones.mul(shore.mul(0.9).add(0.3)).add(0.5)).mul(swell.mul(0.28).add(1))
          .add(clear.mul(caustic).mul(churn.mul(0.5).add(shore.mul(0.35))).mul(near)).add(glow.mul(ring).mul(0.7)).toVar();
        // foam where it falls in, in patches that drift off
        const lace = kit.fbm(q.mul(0.8).add(vec2(U.t.mul(-0.15), U.t.mul(0.12))), 2).x;
        const foam = S.saturate(sst(0.62, 0.3, lace.add(O.y.add(1).mul(0.42)))).mul(flowing.foam).toVar();
        const lit = pale(sh.env.horC.add(sh.env.zenC)).mul(0.5).add(glow.mul(0.7));
        body.assign(mix(body, lit, foam.mul(0.75)));
        const n = normalize(n0.add(vec3(w1.x, w1.y, w1.x.negate()).mul(0.13)).add(swell.mul(0.05))).toVar();
        // glints that move: what is bright over the pool, broken up by its skin
        const over = name === 'well' ? normalize(vec3(sin(O.x.mul(40)).mul(0.3), 0.22, 1)) : sh.env.sunDir;
        const wave = normalize(n0.add(vec3(w1.x, w1.y, w1.x.add(w1.y).mul(-0.5)).mul(0.55)).add(swell.mul(0.12))).toVar();
        const toward = max(dot(S.reflect(vd, wave), over), 0).toVar();
        const bright = pale(sh.env.horC.add(sh.env.zenC)).mul(0.55).add(pale(sh.env.sunC.mul(sh.env.sunI)).mul(0.45)).toVar();
        // and lines of light that run with the water, here and there
        S.If(near.greaterThan(0.02), () => {
          const lines = kit.fbm(vec2(L.x.mul(0.62).sub(w1.x.mul(0.6)), L.y.mul(0.62)).add(vec2(flowing.t.mul(name === 'well' ? -0.42 * P.way : 0.05), O.x.mul(40).add(flowing.t.mul(0.21)))), 2).x;
          const some = sst(0.42, 0.68, kit.fbm(q.mul(0.13).add(vec2(flowing.t.mul(0.11), 3)), 2).x);
          body.addAssign(bright.mul(0.55).add(glow.mul(0.9)).mul(pow(max(float(1).sub(abs(lines.sub(0.5)).mul(4.6)), 0), 2.2).mul(0.7)).mul(some).mul(near).mul(foam.oneMinus()));
        });
        body.addAssign(bright.mul(pow(toward, 26).mul(0.55).add(pow(toward, 5).mul(0.13))).mul(foam.oneMinus()).mul(near.mul(0.75).add(0.25)));
        col.assign(kit.light({ p: at, n, vd, alb: vec3(0.01), rough: float(0.1).add(foam.mul(0.5)), f0: float(0.035), gloss: float(1), emit: body }));
      }).Else(() => {
        // the stone: laid down in sheets, stained and fluted where water ran, pale and wet round the rim
        const h = L.z.toVar();
        const u1 = L.x.add(L.y.mul(0.6)).toVar();
        const tongue = kit.fbm(vec2(u1.mul(0.5).add(O.x.mul(40)), h.mul(0.09)), 3, 0.15).toVar();
        const strata = kit.fbm(vec2(u1.mul(0.1), h.mul(1.5).add(O.x.mul(9))), 2).toVar();
        const fine = kit.fbm(at.xz.add(at.yy.mul(0.7)).mul(2.3), 2).toVar();
        const t1 = normalize(cross(n0, vec3(0.31, 0.2, 0.93))).toVar();
        const t2 = normalize(cross(n0, t1)).toVar();
        const wall = sst(1.7, 2.1, part).toVar();
        const n = kit.bump(n0, t1, t2, vec2(tongue.y.mul(0.9).mul(wall).add(fine.y.mul(0.3).mul(near)), strata.z.mul(0.3).mul(near).add(fine.z.mul(0.3).mul(near))), 0.85).toVar();
        const rim = sst(2.05, 1.6, part).toVar();
        const stoneC = mix(mix(vec3(0.085, 0.082, 0.08), vec3(0.17, 0.13, 0.095), S.saturate(tongue.x.mul(1.5).sub(0.4)).mul(0.35 + 0.6 * P.warm)), sh.env.grassC.mul(0.7), sst(0.52, 0.72, fine.x.mul(0.4).add(tongue.x.mul(0.7))).mul(sst(-7, 0, h)).mul(0.8));
        const alb = mix(stoneC.mul(strata.x.mul(1.2).add(0.2)).mul(fine.x.mul(0.9).add(0.55)), vec3(0.36, 0.32, 0.27).mul(fine.x.mul(1.1).add(0.25)).mul(strata.x.mul(0.6).add(0.7)), rim.mul(0.75)).toVar();
        // where the water leaves, a film of it runs over the rim and down
        const below = max(h.negate().add(0.3), 0).toVar();
        const run = pow(below.add(0.2), 0.62).toVar();
        const s1 = kit.fbm(vec2(u1.mul(1.15), run.mul(0.7).sub(flowing.t.mul(1.7))), 3, 0.1).toVar();
        const s2 = kit.fbm(vec2(u1.mul(4.1), run.mul(1.3).sub(flowing.t.mul(3.3))), 2, 0.1).x.toVar();
        const film = sst(0.3, 0.75, O.z).mul(sst(0.4, 0.72, s1.x.mul(0.62).add(s2.mul(0.45)).add(O.w).add(exp(below.mul(-0.7)).mul(0.12)))).mul(sst(16, 6, below)).mul(sst(1.15, 1.4, part)).toVar();
        // (over the lip it is one smooth sheet and tears only farther down)
        const torn = sst(0.4, 4, below).toVar();
        const sheetK = sst(0.3, 0.75, O.z).mul(sst(1.12, 1.35, part)).mul(torn.oneMinus()).mul(sst(0.46, 0.6, kit.fbm(vec2(u1.mul(0.33), flowing.t.mul(0.12).add(O.x.mul(9))), 2).x)).toVar();
        film.assign(max(film.mul(mix(sheetK, float(1), torn)), sheetK.mul(0.72)));
        const white = pale(sh.env.sunC.mul(sh.env.sunI)).mul(0.3).add(pale(sh.env.horC.add(sh.env.zenC)).mul(0.4)).add(tone.mul(exp(below.mul(-0.4)).mul(0.36).add(0.12))).mul(mix(s1.x.mul(0.9).add(0.3), s1.x.add(s2).mul(0.95).sub(0.05), torn));
        const ao = sst(-16, -1, h).mul(0.65).add(0.35).mul(mix(float(1), tongue.x.add(0.4), wall)).toVar();
        const lip = exp(abs(part.sub(1.2)).mul(-4)).mul(0.9).add(exp(below.mul(-0.35)).mul(0.1)).toVar();
        const thru = tone.mul(sh.env.sunC).mul(sh.env.sunI).mul(rim).mul(pow(max(dot(vd, sh.env.sunDir), 0), 3)).mul(0.4);
        col.assign(kit.light({
          p: at, n, vd, alb: mix(alb, vec3(0.05), film), rough: mix(float(0.62), float(0.24), max(rim, film)), f0: float(0.04), ao, gloss: rim.mul(0.5).add(film.mul(0.4)).add(0.1), thru,
          emit: glow.mul(dusk ? lip.mul(dusk.add(1)).add(exp(below.mul(-0.1)).mul(ao).mul(dusk).mul(0.72)) : lip).mul(alb.add(0.06)).mul(2.2).add(white.mul(film)),
        }));
      });
      return haze.over(col.mul(flowing.day.mul(0.75).add(0.25)), at);
    })();
    return kit.mesh(bowl(T), m, count);
  };

  /** The water that falls from the rims. */
  const ways = {
    well: (i) => {
      const g = positionGeometry;
      const id = wellId(i).toVar();
      const zk = id.mul(-rise).toVar();
      const has = S.step(0.3, rnd(id, 7)).mul(sst(0.6, 1, on.shareOf('well', zk))).toVar();
      const long = rnd(id, 8).mul(26).add(26).toVar();
      const fell = g.y.mul(long).toVar();
      const r = inner(id).sub(0.75).sub(pow(g.y, 0.55).mul(rnd(id, 9).mul(1.4).add(1.2))).toVar();
      const phi = wellPhi(id).add(g.x.mul(0.44).add(0.5 * P.way).mul(TAU / P.turn)).toVar();
      const out = vec3(sin(phi), cos(phi).negate(), 0).toVar();
      const at = vec3(kit.line(zk), WELL.axis, zk).add(out.mul(r)).add(vec3(0, 0, float(0.45).sub(fell)));
      return { at: mix(vec3(at.x, at.y.sub(900), at.z), at, S.step(0.5, has)), n: out.negate(), across: g.x.mul(r).mul((TAU / P.turn) * 0.44), fell, long, id, played: on.playedAt(zk, out.x.mul(30)), tone: pure(id.div(P.turn * 1.45)) };
    },
    broken: (i) => {
      const g = positionGeometry;
      const A = placeP.element(S.int(i)).toVar();
      const B = wayP.element(S.int(i)).toVar();
      const g3 = vec3(B.x, 0, B.y).toVar();
      const long = max(A.y.sub(PIECE.sea), 1).toVar();
      const fell = g.y.mul(long).toVar();
      const half = A.w.mul(STEP.wide * 0.86).mul(bendP.element(S.int(i)).y).toVar();
      const at = A.xyz.add(g3.mul(A.w.mul(STEP.deep * 0.98).add(0.6).add(pow(g.y, 0.5).mul(A.w.mul(2.6).add(2))))).add(vec3(B.y.negate(), 0, B.x).mul(g.x.mul(half).mul(g.y.mul(0.22).add(1)))).add(vec3(0, float(0.45).sub(fell), 0));
      return { at: mix(vec3(at.x, -900, at.z), at, S.step(0.01, A.w).mul(S.step(0.5, B.z))), n: g3, across: g.x.mul(half), fell, long, id: B.w.mul(100), played: on.playedAt(A.z, A.x.sub(kit.line(A.z))), tone: pure(B.w.mul(1.7)) };
    },
  };
  const falls = (name, count) => {
    const m = kit.material(`fall-${name}`, { transparent: true });
    const f = ways[name](float(instanceIndex));
    const at = varying(f.at, `${name}FAt`);
    const Q = varying(vec4(f.across, f.fell, f.fell.div(f.long), positionGeometry.x), `${name}FQ`);
    const O = varying(vec4(S.mod(f.id, 97), f.played.fall.x, f.played.fall.y, f.played.fall.z), `${name}FO`);
    const more = varying(f.played.fall.w, `${name}FM`);
    const n = varying(f.n, `${name}FN`);
    // (lit in colours of their own, one fall may not show through another that stands before it)
    if (kit.over.held && name === 'broken') Object.assign(m, { depthWrite: true, alphaTest: 0.3 });
    const under = kit.over.held && name === 'broken' ? varying(vec4(f.tone, f.played.pool.x), `${name}FU`) : null;
    const tone = varying(f.tone.mul(f.played.pool.x.add(0.5)), `${name}FT`);
    const haze = hazeOf(kit, `${name}F`).of(f.at);
    m.positionNode = f.at;
    m.colorNode = Fn(() => {
      const vd = normalize(at.sub(cameraPosition)).toVar();
      const down = Q.y;
      const run = pow(down.add(0.2), 0.62).toVar();
      const a = kit.fbm(vec2(Q.x.mul(0.95).add(O.x.mul(5)), run.mul(0.55).sub(flowing.t.mul(1.7))), 3, 0.1).toVar();
      const b = kit.fbm(vec2(Q.x.mul(3.9), run.mul(1.1).sub(flowing.t.mul(3.3))), 2, 0.1).x.toVar();
      const broad = sh.nd2(vec2(Q.x.mul(0.17).add(O.x.mul(3.1)), O.x)).x.toVar();
      const past = O.w.mul(0.4).sub(Q.z).toVar();
      const thick = sst(-0.06, 0.04, past).mul(exp(max(past, 0).mul(-4))).mul(more).toVar();
      // (off the broken stairs it falls far, and all of it lands)
      const [thins, ends] = name === 'broken' ? [0.1, sst(1, 0.9, Q.z)] : [0.22, sst(1, 0.45, Q.z.add(b.sub(0.5).mul(0.3)))];
      const strand = S.saturate(a.x.mul(0.95).add(b.mul(0.6)).add(broad.mul(0.9)).sub(name === 'broken' ? 0.56 : 0.8).sub(Q.z.mul(thins)).add(O.y).add(thick.mul(0.4))).toVar();
      const ragged = sst(1, 0.62, abs(Q.w).add(a.x.sub(0.5).mul(0.7)));
      const alpha = sst(0.08, 0.6, strand).mul(ragged).mul(ends).mul(sst(3, 11, length(at.sub(cameraPosition)))).toVar();
      const L = sh.env.sunDir;
      const lit = pale(sh.env.sunC.mul(sh.env.sunI)).mul(pow(max(dot(vd, L), 0), 4).mul(1.2).add(max(dot(n, L), 0).mul(0.4)).add(0.16));
      const col = vec3(0.85).mul(lit.mul(exp(down.mul(-0.1)).mul(0.7).add(0.35)).add(pale(sh.env.horC).mul(0.3)).add(pale(sh.env.zenC).mul(0.32))).mul(a.x.mul(0.8).add(b.mul(0.9)).add(0.05))
        .add(tone.mul(exp(down.mul(-0.2)).mul(0.7).add(0.12)).mul(a.x.add(0.3))).mul(thick.add(1)).toVar();
      if (under) {
        // the light of the pool it falls into climbs up through the water, as far as the pool plays loud, brightest at its head
        const rise = Q.z.oneMinus().toVar();
        const reach = under.w.mul(0.95).toVar();
        const head = rise.sub(reach).mul(9).toVar();
        const lit2 = sst(0.06, -0.1, rise.sub(reach)).mul(exp(rise.mul(-0.7))).mul(under.w).add(exp(head.mul(head).negate()).mul(under.w).mul(0.9));
        col.addAssign(under.xyz.mul(lit2).mul(a.x.add(b).mul(0.8).add(0.25)).mul(2.4));
      }
      return vec4(haze.over(col.mul(flowing.day), at).xyz, alpha);
    })();
    return kit.mesh(sheet(T), m, count, 6);
  };

  const objects = [];
  if (on.has('well')) objects.push({ name: 'well', mesh: basins('well', WELL.count) }, { name: 'well', mesh: falls('well', WELL.count) });
  if (on.has('broken')) objects.push({ name: 'broken', mesh: basins('broken', PIECE.count * PIECE.basins) }, { name: 'broken', mesh: falls('broken', PIECE.count) });

  /** Where the falls of the pieces end: the nearest of them, `(x, z, how wide, its light)`, and their colours. */
  const feet = S.uniformArray(Array.from({ length: FEET }, () => new T.Vector4(0, 0, 1, 0)), 'vec4');
  let sea = null;
  if (on.has('broken')) {
    // the sea far under them: dark and heaving, white and lit from below where a fall goes in
    sea = kit.water('stairs', PIECE.sea, {
      deep: 0.35,
      ripple: 1.8,
      alpha: (p, dist) => sst(385, 230, dist),
      glow: (p) => {
        const sum = vec3(0).toVar();
        const dusk = on.gloom().toVar();
        S.Loop(FEET, ({ i }) => {
          const F = feet.element(i).toVar();
          const q = p.xz.sub(F.xy).div(F.z).toVar();
          const r2 = dot(q, q).toVar();
          S.If(r2.lessThan(14), () => {
            const tone = pure(F.w.mul(1.7)).toVar();
            const r = pow(r2, 0.5).toVar();
            const lace = kit.fbm(p.xz.mul(0.3).add(F.w.mul(31)), 3).x.toVar();
            const waves = sin(r.mul(9).sub(flowing.t.mul(3))).mul(0.5).add(0.5).mul(exp(r.mul(-1.1)));
            sum.addAssign(tone.mul(dusk.mul(0.7).add(1)).mul(exp(r2.mul(-0.55)).mul(0.55).add(waves.mul(0.24)).mul(sst(3.7, 1.5, r))).add(vec3(0.5).mul(sh.env.horC.add(tone.mul(0.4))).mul(sst(0.4, 0.75, lace.add(exp(r2.mul(-1.3)).mul(0.55)).sub(r.mul(0.1)))).mul(sst(2.6, 0.6, r))));
          });
        });
        return sum;
      },
    });
    objects.push({ name: 'broken', mesh: sea });
    const foot = (i) => { const no = floor(i.div(MISTS)); return { A: placeP.element(S.int(no)), B: wayP.element(S.int(no)), h: (k) => kit.lib.h11(i.mul(1.7).add(k * 5.3)) }; };
    const up = (i) => fract(kit.lib.h11(i.mul(4.39).add(8)).add(flowing.t.mul(0.045)));
    objects.push({ name: 'broken', mesh: kit.cards('stairMist', PIECE.count * MISTS, (i) => {
      const { A, B, h } = foot(i);
      const out = A.w.mul(STEP.deep + 2.6).add(2.6);
      return vec3(A.x.add(B.x.mul(out)).add(h(1).sub(0.5).mul(A.w).mul(24)), float(PIECE.sea).add(up(i).mul(13).mul(A.w)).add(2), A.z.add(B.y.mul(out)).add(h(2).sub(0.5).mul(A.w).mul(16)));
    }, (i) => { const { A, B } = foot(i); return A.w.mul(S.step(0.5, B.z)).mul(up(i).mul(6).add(6)); }, (i, q, dist, p) => {
      const n = kit.fbm(q.mul(1.4).add(i.mul(3.7)).add(vec2(0, U.t.mul(-0.12))), 3).x;
      const vd = normalize(p.sub(cameraPosition));
      const back = pow(max(dot(vd, sh.env.sunDir), 0), 4).mul(0.8).add(0.2);
      const c = pale(sh.env.sunC.mul(sh.env.sunI)).mul(back).mul(0.6).add(sh.env.horC.mul(0.45)).add(on.toneOf(wayP.element(S.int(floor(i.div(MISTS)))).w.mul(1.7)).mul(0.1));
      return vec4(c, kit.disc(q).mul(sst(0.25, 0.8, n)).mul(sin(up(i).mul(Math.PI))).mul(0.42).mul(sst(14, 40, dist)).mul(sst(330, 220, dist)));
    }, { additive: false, order: 9 }) });
  }

  const piece = {};
  const byNear = [];
  return {
    objects,
    /** The pieces round the flight; `share(z)` how much of the broken stairs stands there. */
    update(s, share) {
      if (!on.has('broken')) return;
      const first = Math.floor(-s.z / PIECE.step) - PIECE.behind;
      for (let i = 0; i < PIECE.count; i++) {
        const p = pieceAt(P, first + i, piece);
        const k = share(p.z);
        const z = p.z;
        // they rise into their place as the land falls away under them, and hang there, never quite still
        const lift = (1 - k) ** 2 * -70 + Math.sin(s.t * (0.21 + 0.13 * p.tone) + p.id) * 0.5;
        placeP.array[i].set(P.line(z) + p.x, p.y + lift, z, p.basins && k > 0.01 ? p.size : 0);
        wayP.array[i].set(p.ax, p.az, p.basins, p.tone);
        bendP.array[i].set(Math.abs(p.curl) < 1e-3 ? 1e-3 : p.curl, p.wide, p.taper, 0);
        // (the fewer its basins, the deeper the rock they hang on)
        stepP.array[i].set(p.back, p.up, p.basins < 3 ? 1.5 : 1, 0);
      }
      byNear.length = 0;
      for (let i = 0; i < PIECE.count; i++) if (placeP.array[i].w > 0) byNear.push(i);
      for (let i = 0; i < FEET; i++) {
        const no = byNear[i];
        if (no === undefined) { feet.array[i].set(0, 1e6, 1, 0); continue; }
        const [a, b] = [placeP.array[no], wayP.array[no]];
        const out = a.w * (STEP.deep + 2.6) + 2.6;
        feet.array[i].set(a.x + b.x * out, a.z + b.y * out, 9 * a.w + 2, b.w);
      }
    },
  };
}
