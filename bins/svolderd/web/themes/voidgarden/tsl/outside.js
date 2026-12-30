/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The world outside as it is seen through the end of a tunnel: the first sky of the scene that is coming, drawn by that scene's own rules in its
// own light (layers/sky.js `skyPainter` and `coming`), and under it what its land comes to at this distance: a valley between two ranges, water in
// it, lit by the same sun and lost in the same air. So nothing changes its colour when the worlds change places. It stands on a round across the
// tunnel, seen from the camera: what is far does not come nearer with the tunnel's end.
//
//   GROUNDS              what the land is made of, by the kind of the world that is coming: `hills` how high, `water` how much of the valley's
//                        floor, `pale` how white, `lines` the light of a drawn grid on it, `none` 1 where there is no land at all
//   groundOf(kind)       the one for a kind (`ground`'s for a kind without a line of its own)
//   outsideUniforms(ctx) the numbers: `mid` the round's middle (world units), `half` its half width and height, `open` how far it is open (0 to
//                        1), `torn` how ragged its edge is, `teeth` how many teeth it has round, `star` how many arms it is drawn to and how far, `beat` 1 on a beat, dying away, `flown` the way flown, one count over the whole flight, `ground` and `none` as above, `black` how much of the
//                        blacklight's picture is over it and `inks` that picture's four, `seed`
//   outsideMaterial(ctx, U)   the material; its geometry's `position` is (angle, radius 0 to 1.3, 0), 1 the tunnel's wall

import { shading, skyPainter } from '../layers/sky.js';
import { EFFECTS } from '../layers/sky-kinds.js';
import { blacklightAhead } from './atmo/blacklight.js';

const line = (hills, water, pale = 0, lines = 0, none = 0) => Object.freeze({ hills, water, pale, lines, none });
export const GROUNDS = Object.freeze({
  ground: line(1, 0.4), mirror: line(0.8, 1), sky: line(0.5, 0, 1), space: line(0, 0, 0, 0, 1), underwater: line(0.6, 0, 0.1), grid: line(0.7, 0, 0, 1), data: line(0.5, 0, 0, 0.7),
  clouds: line(0.55, 0, 1), waves: line(0.45, 1), garden: line(0.7, 0.35), arches: line(0.9, 0.3, 0.2), whirl: line(0.6, 0.6), stairs: line(1, 0.2, 0.15), pipes: line(0.6, 0.2), grooves: line(0.5, 0),
  sea2: line(0.6, 0, 0.1),
});
export const groundOf = (kind) => GROUNDS[kind] ?? GROUNDS.ground;

/** The camera's height over the land out there, and how far off its two ranges stand (units). */
const EYE = 8;
const RANGES = Object.freeze([Object.freeze([230, 2.3, 0.2, 0.03]), Object.freeze([110, 1.5, 0.2, -0.015])]);

export function outsideUniforms(ctx) {
  const { S, T } = ctx;
  return {
    mid: S.uniform(new T.Vector3(0, 0, -160)), half: S.uniform(new T.Vector2(34, 22)), open: S.uniform(0), torn: S.uniform(0.2), teeth: S.uniform(20), star: S.uniform(new T.Vector2(0, 0)), beat: S.uniform(0), flown: S.uniform(0), seed: S.uniform(0),
    ground: S.uniform(new T.Vector4(1, 0.4, 0, 0)), none: S.uniform(0), black: S.uniform(0), inks: { main: S.uniform(new T.Color(1, 1, 1)), second: S.uniform(new T.Color(1, 1, 1)), accent: S.uniform(new T.Color(1, 1, 1)), dark: S.uniform(new T.Color(0, 0, 0)) },
  };
}

export function outsideMaterial(ctx, U) {
  const { S, T, lib, u } = ctx;
  const {
    Fn, If, float, vec2, vec3, vec4, mix, max, min, abs, sin, cos, atan, exp, pow, dot, fract, length, normalize, fwidth, step, varying, positionGeometry: g, positionWorld, cameraPosition,
  } = S;
  const sh = shading(ctx);
  const { sst, nd2 } = sh;
  const air = sh.coming;
  const { env } = air;
  const glowing = blacklightAhead(ctx, { amount: U.black, inks: U.inks });
  const sky = skyPainter(ctx, air, air.moon, S.uniform(0.5));

  const m = new T.MeshBasicNodeMaterial();
  m.name = 'tunnel-outside';
  m.side = T.DoubleSide;
  m.transparent = true;
  const place = vec2(sin(g.x), cos(g.x).negate()).mul(g.y);
  m.positionNode = U.mid.add(vec3(place.mul(U.half), 0));
  const q = varying(place, 'outQ');

  /** A stone or a leaf of colour `alb` with the normal `n`, in the sun and the shade out there. */
  const lit = (alb, n) => alb.mul(env.sunC.mul(env.sunI).mul(max(dot(n, env.sunDir), 0)).mul(1.5).add(env.ambC.mul(n.y.mul(0.5).add(0.6))).add(env.horC.mul(0.3)));

  const land = (d, base) => {
    const c = base.toVar();
    const flat = max(length(d.xz), 1e-3);
    const el = d.y.div(flat).toVar();
    const az = atan(d.x, d.z.negate()).toVar();
    const stone = env.albT.mul(mix(vec3(0.3, 0.28, 0.26), vec3(0.85), U.ground.z)).toVar();
    const green = mix(env.grassC.mul(1.6).add(env.folC.mul(0.5)), stone, max(U.ground.z, 0.25)).toVar();
    // the ranges, the far one first: a valley opens between their shoulders where the flight goes
    const valley = sst(0.03, 0.55, abs(az)).mul(0.8).add(0.2);
    RANGES.forEach(([dist, wide, high, from], i) => {
      const at = az.mul(wide).add(U.seed.mul(0.37)).add(i * 11.3);
      const n1 = nd2(vec2(at.mul(2), i * 7.7 + 1.5)).toVar();
      const n2 = nd2(vec2(at.mul(7), i * 5.1 + 4.5)).toVar();
      const n3 = nd2(vec2(at.mul(23), el.mul(18).add(i * 3))).toVar();
      const top = n1.x.mul(0.62).add(n2.x.mul(0.26)).add(n3.x.mul(0.08)).mul(high).mul(valley).mul(U.ground.x).add(from);
      const edge = max(fwidth(el), 0.0012);
      const on = sst(edge.negate(), edge, top.sub(el)).toVar();
      If(on.greaterThan(0.001), () => {
        // its slopes: from how its line rises, with gullies running down them
        const slope = n1.y.mul(0.5).add(n2.y.mul(0.5)).add(n3.y.mul(0.35));
        const n = normalize(vec3(slope.mul(-0.9), n3.z.mul(0.12).add(0.65), 0.75));
        const alb = mix(stone, green, sst(0.55, 0.3, n3.x.add(n2.x.mul(0.3))).mul(i === 0 ? 0.5 : 0.8));
        const body = lit(alb, n).toVar();
        // the sun behind it lights its line
        body.addAssign(env.sunC.mul(env.sunI).mul(sst(0.03, 0, top.sub(el))).mul(pow(max(dot(d, env.sunDir), 0), 10)).mul(0.5));
        c.assign(mix(c, air.fog(body, d.mul(dist), float(dist), float(6), float(0)), on));
      });
    });
    // the valley's floor, out to the ranges' feet
    If(el.lessThan(-0.012), () => {
      const far = min(float(EYE).div(el.negate()), 300).toVar();
      const p = vec2(d.x, d.z).div(flat).mul(far).add(vec2(U.seed.mul(3.1), U.flown.negate())).toVar();
      const near = sst(160, 20, far).toVar();
      const n1 = nd2(p.mul(0.035)).toVar();
      const n2 = nd2(p.mul(0.16)).toVar();
      const n = normalize(vec3(n1.y.mul(-0.5).sub(n2.y.mul(near).mul(0.5)), 1.1, n1.z.mul(-0.5).sub(n2.z.mul(near).mul(0.5))));
      const floor = lit(mix(stone, green, sst(0.3, 0.6, n1.x.mul(0.7).add(n2.x.mul(0.3)))), n).toVar();
      // a river in its bends, or water from shore to shore: the sky in it
      const across = abs(d.x.div(flat).mul(far).sub(sin(p.y.mul(0.03)).mul(12))).toVar();
      const wet = sst(0, 2.5, U.ground.y.mul(18).add(step(0.9, U.ground.y).mul(400)).sub(across)).mul(step(0.01, U.ground.y)).toVar();
      const wave = n2.y.mul(0.05).add(sin(p.y.mul(0.9).add(n2.x.mul(5)).add(u.time.mul(1.4))).mul(0.02)).mul(near.mul(0.8).add(0.2));
      const up = normalize(vec3(d.x.add(wave), abs(d.y).add(0.02).add(abs(wave)), d.z)).toVar();
      const mirror = air.skyBase(up).mul(0.82).add(env.sunC.mul(env.sunI).mul(sst(0.988, 0.9995, dot(up, env.sunDir))).mul(1.2));
      floor.assign(mix(floor, mirror, wet));
      // a drawn grid: its lines go out where they are too fine to see
      const cell = abs(fract(p.div(8)).sub(0.5)).toVar();
      const w = far.mul(0.0011).add(0.012);
      const wire = max(sst(float(0.5).sub(w.mul(2)), float(0.5).sub(w), cell.x), sst(float(0.5).sub(w.mul(6)), float(0.5).sub(w.mul(3)), cell.y));
      floor.assign(mix(floor, floor.mul(0.25).add(env.lightC.mul(wire).mul(0.9)), U.ground.w));
      const body = air.fog(floor, d.mul(far), far, float(0), float(0));
      c.assign(mix(c, body, sst(-0.012, -0.03, el)));
    });
    return c;
  };

  m.colorNode = Fn(() => {
    const wall = length(q).toVar();
    // the edge: teeth of the wall's own stuff, no two alike, that draw back as it opens
    const turn = atan(q.x, q.y.negate()).toVar();
    const jag = nd2(vec2(turn.mul(U.teeth).div(Math.PI * 2), U.seed.mul(0.7))).x.sub(0.5).mul(1.1).add(nd2(vec2(turn.mul(U.teeth).mul(0.55), U.seed.add(9))).x.sub(0.5).mul(0.5)).mul(U.torn);
    const arms = sin(turn.mul(U.star.x).add(U.flown.mul(0.03))).mul(U.star.y);
    const hole = U.open.mul(1.5).mul(jag.add(arms).add(1)).toVar();
    const px = max(fwidth(wall), 1e-4).toVar();
    const day = sst(hole.add(px), hole.sub(px).sub(0.01), wall).mul(step(0.001, U.open)).toVar();
    const rim = exp(wall.sub(hole).div(U.open.mul(0.07).add(0.02)).pow2().negate()).mul(step(0.001, U.open)).mul(sst(1.45, 0.8, hole)).toVar();
    const col = vec3(0).toVar();
    If(day.greaterThan(0.002), () => {
      const d = normalize(positionWorld.sub(cameraPosition)).toVar();
      const above = vec3(d.x, max(d.y, 0.002), d.z).toVar();
      col.assign(sky.plain(above));
      for (const name of EFFECTS) {
        If(env[name].greaterThan(0.01), () => {
          const [rgb, alpha] = sky.effects[name](above);
          col.assign(mix(col, rgb, alpha));
        });
      }
      If(U.none.lessThan(0.5), () => { col.assign(land(d, col)); }).Else(() => { // no land: the sky goes on under the horizon
        If(d.y.lessThan(0), () => { col.assign(sky.plain(vec3(d.x, d.y.negate(), d.z))); });
      });
      If(U.black.greaterThan(0.001), () => { col.assign(glowing(col, d.y)); });
    });
    const glow = mix(env.horC.add(env.sunC.mul(env.sunI)), vec3(1), 0.25).mul(U.beat.mul(0.9).add(0.7));
    const light = mix(col, glow, rim.mul(day.oneMinus().mul(0.6).add(0.25)));
    return vec4(lib.frost(light, u.frost).mul(u.fade), max(day, rim.mul(0.85)));
  })();
  return m;
}
