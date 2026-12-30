/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lights of the cover in TSL (layers/cover-lights-plan.js holds the table each one reads and the numbers of their ways):
// one instanced shape a light, which is a window pane on a facade, a streak in flight, a bead of the hanging picture, a drop
// of the rain, or a star. Its whole way is a function of the effect's two clocks, so a frame holds no state. The few that run
// ahead are drawn as long ribbons whose points are the light's own places a moment ago, so a trail bends as the way does.
// Everything here only adds light; what is solid is the glass (tsl/cover-glass.js).
//
//   poseUniforms(T, S)           the picture's place and the clocks, which the glass reads too
//   bendAt(S, uni, q, s)         how far the hanging picture stands out at `q` (half heights) at the second `s`, units
//   createCoverLightsNodes(ctx, pose)  -> `{ uni, material() }`, the table read as the attributes `cl0`..`cl7` (four floats
//                                each); a shape's `position` is across (-1..1) and along (-1 the tail, 1 the head)

import { FLOW, LIGHTS } from '../layers/cover-lights-plan.js';

/** A ribbon's length, seconds, and the longest a common streak is drawn (of its distance), in flight and falling. */
const TRAIL_S = 0.34;
const STREAK = Object.freeze({ flight: 0.0085, rain: 0.026, gap: 0.03 });

export const poseUniforms = (T, S) => {
  const { uniform } = S;
  return {
    t: uniform(0), since: uniform(-1), tear: uniform(1), draw: uniform(0), kick: uniform(0), bands: uniform(new T.Vector3()),
    origin: uniform(new T.Vector3()), right: uniform(new T.Vector3(1, 0, 0)), up: uniform(new T.Vector3(0, 1, 0)),
    out: uniform(new T.Vector3(0, 0, 1)), half: uniform(10), wide: uniform(1), rows: uniform(112), fade: uniform(1),
    tint: uniform(new T.Color(1, 1, 1)),
  };
};

export function bendAt(S, uni, q, s) {
  const x = q.x.div(uni.wide);
  // a wide shallow bowl toward the eye, and a slow swell that runs over it
  const swell = S.sin(q.x.mul(2.1).add(s.mul(1.3))).add(S.sin(q.y.mul(1.7).sub(s.mul(1.05)))).mul(0.016);
  return x.mul(x).mul(0.2).add(q.y.mul(q.y).mul(0.05)).sub(0.08).add(swell).mul(uni.half);
}

/** `v` turned by `a` round a shard's own axis, which lies near the picture's plane, so that it shows its face and its edge;
 * `m` the shard's middle and turn. */
export function shardTurn(S, m) {
  const { vec3, sin, cos, cross, dot, normalize } = S;
  const at = m.x.mul(17.3).add(m.y.mul(29.1));
  const axis = normalize(vec3(cos(at), sin(at), 0.3));
  return (v, a) => v.mul(cos(a)).add(cross(axis, v).mul(sin(a))).add(axis.mul(dot(axis, v).mul(cos(a).oneMinus())));
}

/** The seconds a shard has turned for, `s` seconds after the burst, and the way it has gone in its own speeds (the plan's
 * `kickedBy` and `flownBy`). */
export const kickedBy = (S, s) => s.add(S.exp(s.mul(-FLOW.eases)).oneMinus().mul(FLOW.kick));
export const flownBy = (S, s) => kickedBy(S, s).mul(s.mul(-0.09).add(1));

export function createCoverLightsNodes(ctx, pose = poseUniforms(ctx.T, ctx.S)) {
  const { T, S } = ctx;
  const {
    Fn, float, vec2, vec3, vec4, varying, positionGeometry, cameraPosition, sin, cos, exp, abs, min, max, mix, pow, round, atan, fract,
    length, normalize, cross, dot, step, smoothstep, select, clamp,
  } = S;
  const uni = pose;

  const material = () => {
    const read = (i) => S.attribute(`cl${i}`, 'vec4');
    const H = read(0);
    const Q = read(1);
    const C = read(2);
    const R = read(3);
    const M = read(4);
    const F = read(5);
    const N = read(6);
    const W = read(7);
    const { t, since, half, right, up, out, origin } = uni;
    const g = positionGeometry.xy;
    const own = Q.z;
    // its place in the picture, a little off the grid: strewn lights, no screen
    const stray = vec2(fract(own.mul(91.7)), fract(own.mul(517.3))).sub(0.5).mul(float(1.5).div(uni.rows));
    const lies = Q.xy.add(select(C.w.lessThan(0.5), vec2(0), stray)).toVar();
    const ease = (x) => x.mul(x).mul(x).mul(x.mul(x.mul(6).sub(15)).add(10));
    const sat = (x) => clamp(x, 0, 1);
    const inPlane = (p) => right.mul(p.x).add(up.mul(p.y)).add(out.mul(p.z));
    const sky = (dir) => cameraPosition.add(dir.mul(190));
    const cubic = (a, b, c, d, k) => {
      const j = k.oneMinus();
      return a.mul(j.mul(j).mul(j)).add(b.mul(j.mul(j).mul(k).mul(3))).add(c.mul(j.mul(k).mul(k).mul(3))).add(d.mul(k.mul(k).mul(k)));
    };
    const UP = vec3(0, 1, 0);
    const fromSky = H.w.greaterThan(1.5);
    const toGround = R.w.greaterThan(2.5);
    const toSky = R.w.greaterThan(1.5).and(R.w.lessThan(2.5));
    const home = select(fromSky, sky(H.xyz), H.xyz);
    const dust = C.w.lessThan(0.5);
    const lead = C.w.lessThan(-0.5);
    const picture = dust.select(float(0), float(1));
    const after = since.greaterThanEqual(0);
    const tt = after.select(t.sub(since), t);
    const luma = dot(C.xyz, vec3(0.3, 0.6, 0.1));
    const band = select(F.w.lessThan(0.5), uni.bands.x, select(F.w.lessThan(1.5), uni.bands.y, uni.bands.z));

    // the arm that feeds the light's place, and that place round the picture's middle
    const theta = select(dust, Q.x, atan(lies.y, lies.x)).toVar();
    const reach = select(dust, Q.y, length(lies)).toVar();
    const slot = float((Math.PI * 2) / FLOW.arms);
    const arm = round(theta.div(slot)).mul(slot).toVar();
    const apart = theta.sub(arm).toVar();
    const spread = own.sub(0.5);

    /** The ring of sparks waves toward the eye and away: how far at the angle `ang`, at the second `s`. */
    const ringZ = (ang, s) => sin(ang.mul(2).add(s.mul(0.6))).mul(1.1);

    /** The way in, at the second `s`: up the tower, along the arm's stream, round the middle, to the seat. */
    const gatherAt = (s) => {
      const u = sat(s.sub(Q.w).div(LIGHTS.fly));
      const w = smoothstep(0.26, 1, u);
      const j = w.oneMinus();
      // all wind the same way: one turning body, which carries each light to its own place
      const ang = arm.add(apart.mul(w.mul(0.5).add(0.5))).sub(j.mul(FLOW.whirl)).add(select(dust, s.mul(FLOW.turn).mul(w), float(0)));
      const rad = mix(spread.mul(0.34).add(FLOW.mouth), reach, w).mul(half);
      const flat = vec2(cos(ang), sin(ang)).mul(rad);
      // it settles with a small swing, which runs outward with the lights as they come
      const sat0 = max(s.sub(Q.w).sub(LIGHTS.fly), 0);
      const swing = exp(sat0.mul(-4.5)).mul(sin(sat0.mul(12))).mul(0.5);
      const seatZ = bendAt(S, uni, Q.xy, s).add(luma.sqrt().mul(0.34)).add(band.mul(0.4)).add(swing).add(0.08);
      const V = origin.add(inPlane(vec3(flat, select(dust, ringZ(ang, s), seatZ).mul(w).sub(j.mul(7)))));
      // the stream: the roofs' height first, then a place all lights of the arm pass, then the arm's mouth
      const a0 = arm.add(apart.mul(0.5)).sub(FLOW.whirl);
      const a1 = a0.sub(0.5);
      const mouth = spread.mul(0.34).add(FLOW.mouth).mul(half);
      const gate = origin.add(inPlane(vec3(cos(a0).mul(mouth), sin(a0).mul(mouth), -7)));
      const far = origin.add(inPlane(vec3(cos(a1).mul(mouth).mul(1.2), sin(a1).mul(mouth).mul(1.2), own.mul(3).sub(26))));
      const pass = vec3(far.x, max(far.y, own.mul(2.5).add(2.5)), far.z);
      const lift = select(fromSky, home.add(pass.sub(home).mul(0.3)), home.add(UP.mul(N.z.mul(1.5).add(3))));
      const A = cubic(home, lift, pass, vec3(gate.x, max(gate.y, own.add(1.5)), gate.z), ease(sat(u.div(0.72))));
      return mix(A, V, smoothstep(0.24, 0.62, u));
    };

    const turn = shardTurn(S, M);
    const local = vec3(lies.sub(M.xy).mul(half), 0);
    const vel = vec3(F.x.mul(half), F.y.mul(half), M.z).mul(uni.tear);
    /** The shard the light is part of, `s` seconds after the burst. */
    const shardAt = (s) => {
      const gone = vel.mul(flownBy(S, s));
      const middle = vec3(M.x.mul(half), M.y.mul(half), 0);
      return origin.add(inPlane(middle.add(turn(local, M.w.mul(uni.tear).mul(kickedBy(S, s)))).add(gone))).sub(UP.mul(s.mul(s).mul(1.3)));
    };
    const riseS = own.mul(0.3).add(FLOW.rise);
    const fallsAt = N.w.mul(FLOW.sweep).add(own.mul(0.12)).add(FLOW.fall);
    /** The place after the burst: in its shard until that lets go, then up into the veil over the skyline and down. */
    const afterAt = (s) => {
      // a spark is flung wide along the ring and is gone
      const ang = theta.add(tt.mul(FLOW.turn)).add(s.mul(uni.tear.mul(0.9).add(FLOW.turn)));
      const rad = reach.mul(s.mul(uni.tear).mul(own.mul(0.5).add(0.55)).add(1)).mul(half);
      const flung = origin.add(inPlane(vec3(cos(ang).mul(rad), sin(ang).mul(rad), ringZ(theta.add(tt.mul(FLOW.turn)), tt).add(s.mul(own.mul(5).sub(1)).mul(uni.tear)))));
      const k = ease(sat(s.sub(F.z).div(riseS)));
      const from = shardAt(min(s, F.z));
      const f = sat(s.sub(fallsAt).div(FLOW.drop));
      const over = Q.y.mul(FLOW.tall).add(FLOW.lift).mul(f.mul(f).oneMinus());
      // it comes down aslant, all of it the same way
      const wind = vec3(over.mul(0.16).add(fract(own.mul(37.7)).sub(0.5).mul(over).mul(0.34)), 0, 0);
      const goal = select(toSky, sky(R.xyz), R.xyz.add(UP.mul(over)).add(wind));
      const go = from.add(inPlane(vel.mul(vec3(0.3, 0.3, 0.08)))).add(UP.mul(4.5));
      const come = goal.add(UP.mul(7)).add(from.sub(goal).mul(0.22));
      return select(dust, flung, cubic(from, go, come, goal, k));
    };

    // a ribbon's points are where its light was up to `TRAIL_S` ago
    const back = select(lead, g.y.oneMinus().mul(0.5).mul(TRAIL_S), float(0));
    // (a spark is struck out of its round at the drop: its tail begins there, or it would have an elbow)
    const at = (d) => select(since.sub(d).greaterThanEqual(0).or(dust.and(after)), afterAt(max(since.sub(d), 0)), gatherAt(max(t.sub(d), 0)));
    const here = at(back).toVar();
    const before = at(back.add(STREAK.gap)).toVar();

    // what it is right now
    const flown = sat(tt.sub(Q.w).div(LIGHTS.fly));
    const settled = smoothstep(0.86, 1, flown).mul(picture);
    const risen = sat(since.sub(F.z).div(riseS));
    const fell = sat(since.sub(fallsAt).div(FLOW.drop));
    const landed = select(toSky, smoothstep(0.88, 1, risen), step(0.999, fell).mul(step(0.98, risen))).mul(picture);
    const leaving = smoothstep(0.03, 0.12, flown).oneMinus();
    const isWindow = select(after, toSky.or(toGround).select(float(0), landed), fromSky.select(float(0), leaving)).toVar();
    const isStar = select(after, toSky.select(landed, float(0)), fromSky.select(leaving, float(0))).toVar();
    const bead = select(after, smoothstep(0, 0.1, since).oneMinus().mul(picture), settled).toVar();
    const ripple = select(after, toGround.select(landed, float(0)), float(0)).toVar();
    const streak = max(float(1).sub(isWindow).sub(isStar).sub(bead).sub(ripple), 0).toVar();

    const view = normalize(cameraPosition.sub(here));
    const away = length(cameraPosition.sub(here));
    const move = here.sub(before);
    const len = length(move);
    const along = normalize(move.add(up.mul(1e-4)));
    const side = normalize(cross(along, view).add(right.mul(1e-5)));
    const flatUp = normalize(cross(view, side));
    // most are small and quiet, a few are bright
    const loud = pow(own, 5);
    const falling = select(after, smoothstep(0.02, 0.4, fell), float(0));
    // a light is drawn long where its neighbours go its way (up the tower, round the picture, down as rain), else as a point
    const same = select(after, select(dust, float(1), max(falling, toSky.select(float(0), float(0.12)))), max(smoothstep(0.1, 0.2, flown).oneMinus().mul(fromSky.select(float(0.1), float(1))), smoothstep(0.4, 0.62, flown)).max(0.1));
    const stretch = select(lead, float(0), min(len.mul(falling.mul(1.3).add(0.6)), away.mul(mix(float(STREAK.flight), float(STREAK.rain), falling)).mul(own.mul(0.8).add(0.6))).mul(same));
    const width = clamp(away.mul(select(after, float(0.0016), float(0.00125))), 0.012, 0.2).mul(select(lead, g.y.mul(0.5).add(0.5).mul(1.5).add(0.25), loud.mul(1.1).add(0.8).mul(falling.mul(-0.35).add(1))));
    const camX = normalize(cross(vec3(0, 1, 0), view));
    const camY = cross(view, camX);
    const cell = half.mul(2).div(uni.rows);
    const beadR = cell.mul(loud.mul(0.5).add(own.mul(0.12)).add(0.34)).mul(band.mul(0.6).add(1));
    const starR = away.mul(own.mul(own).mul(0.0018).add(0.0011));
    // the window pane on its face
    const turnY = select(after, N.y, N.x);
    const size = select(after, W.zw, W.xy);
    const paneX = vec3(cos(turnY), 0, sin(turnY).negate()).mul(size.x.mul(0.62));
    const paneY = UP.mul(size.y.mul(0.62));

    // a drop that meets the ground or the water runs out in a ring that lies there
    const sinceLand = max(since.sub(fallsAt).sub(FLOW.drop), 0).toVar();
    const wideR = exp(sinceLand.mul(-3)).oneMinus().mul(loud.mul(2).add(own.mul(0.2)).add(0.16)).add(0.07);
    const lying = vec3(g.x, g.y.mul(0.09), g.y.negate()).mul(wideR);

    const round2 = camX.mul(g.x).add(camY.mul(g.y));
    const offset = round2.mul(beadR.mul(bead).add(starR.mul(isStar)))
      .add(paneX.mul(g.x).add(paneY.mul(g.y)).mul(isWindow)).add(lying.mul(ripple))
      .add(side.mul(g.x.mul(width)).add(select(lead, vec3(0), flatUp.mul(g.y.mul(width.add(stretch))))).sub(along.mul(stretch)).mul(streak));
    const world = here.add(offset);
    // once it winds round the picture it is drawn close to the eye, along the same line of sight: nothing of the land cuts it
    const u = sat(t.sub(back).sub(Q.w).div(LIGHTS.fly));
    const front = select(after, smoothstep(0, 0.7, select(dust, float(0), risen)).oneMinus(), smoothstep(0.3, 0.6, u));
    const mat = new T.MeshBasicNodeMaterial();
    mat.positionNode = cameraPosition.add(world.sub(cameraPosition).mul(mix(float(1), float(0.09), front)));

    // colour: the hue of its place in the picture, as light
    const hue = max(C.xyz, uni.tint.mul(0.05));
    const lit = hue.div(max(max(hue.r, hue.g), max(hue.b, 0.25)));
    const twinkle = sin(t.mul(own.mul(5).add(2)).add(own.mul(300))).mul(0.3).add(0.7);
    const quiet = mix(float(0.3), float(1.5), loud);
    // one that runs ahead is quiet while it crosses the open, and bright on the way up and round the picture
    const ran = sat(tt.sub(back).sub(Q.w).div(LIGHTS.fly));
    const shows = max(smoothstep(0.12, 0.24, ran).oneMinus(), smoothstep(0.44, 0.62, ran)).mul(0.88).add(0.12);
    const flight = lit.mul(select(lead, shows.mul(1.15), quiet)).mul(select(dust, float(1), smoothstep(0, 0.3, flown).mul(0.6).add(0.4)));
    const rain = lit.mul(mix(float(0.9), float(1.05), falling)).mul(loud.mul(1.3).add(0.6));
    // a bead settles with a flash that dies down, and breathes with its band; a slow swell of light runs over all of them
    const flash = exp(max(tt.sub(Q.w).sub(LIGHTS.fly), 0).mul(-4.5));
    const wave = pow(sin(Q.x.mul(2.2).add(Q.y.mul(1.5)).sub(t.mul(1.5))).mul(0.5).add(0.5), 5);
    const beadC = C.xyz.mul(loud.mul(1.2).mul(twinkle).add(0.1).add(wave.mul(0.34)).add(band.mul(0.55)).add(uni.draw.mul(0.2))).add(lit.mul(flash.mul(0.5)));
    // a room lights up as its light arrives, flares, and goes on as the city's own
    const room = lit.mul(select(after, exp(sinceLand.mul(-3.2)).mul(1.1).add(0.34), float(0.8))).mul(own.mul(0.6).add(0.55));
    // most stars are faint
    const starC = mix(lit, vec3(0.8, 0.86, 1), 0.35).mul(twinkle.mul(own.mul(own).mul(1.5).add(0.12)));
    const col = beadC.mul(bead).add(room.mul(isWindow)).add(lit.mul(exp(sinceLand.mul(-3.2)).mul(loud.mul(0.9).add(0.55))).mul(ripple)).add(starC.mul(isStar)).add(select(after, select(dust, flight, rain), flight).mul(streak));
    // the ring's sparks die as they fly; windows and stars go out one after another; the glass holds its lights till it lets go
    const gone = select(dust, smoothstep(0.05, 0.85, since.add(own.mul(0.25))).oneMinus(), smoothstep(LIGHTS.end - 2, LIGHTS.end - 0.1, since.add(own.mul(1.2))).oneMinus());
    const held = select(dust, float(0), smoothstep(0.02, 0.12, since).mul(smoothstep(-0.02, 0.1, since.sub(F.z)).oneMinus()));
    const born = smoothstep(0, 0.25, t.sub(Q.w.mul(0.7)));
    const close = smoothstep(2.5, 9, away);
    const vG = varying(g, 'clG');
    const vShape = varying(vec4(bead.add(isStar), isWindow, streak, ripple), 'clS');
    const vC = varying(col.mul(born).mul(select(after, gone.mul(held.oneMinus()), float(1))).mul(close).mul(uni.fade), 'clC');
    const vLong = varying(vec2(stretch.div(width), select(lead, float(1), float(0))), 'clL');
    mat.colorNode = Fn(() => {
      const q = vG;
      const r2 = dot(q, q);
      const dotM = pow(max(float(1).sub(r2), 0), 2).mul(1.5);
      const square = max(abs(q.x), abs(q.y));
      const paneM = smoothstep(0.55, 1, square).oneMinus().mul(q.y.mul(0.22).add(0.86));
      const y = max(abs(q.y).mul(vLong.x.add(1)).sub(vLong.x), 0);
      const streakM = pow(max(float(1).sub(length(vec2(q.x, y))), 0), 1.5).mul(1.7).mul(q.y.mul(0.42).add(0.58));
      // a ribbon: bright at its head, thinning to nothing
      const head = q.y.mul(0.5).add(0.5);
      const ribbonM = pow(max(float(1).sub(q.x.mul(q.x)), 0), 2).mul(head.mul(head)).mul(smoothstep(1, 0.985, head));
      const r1 = r2.sqrt();
      const ringM = smoothstep(0.55, 0.86, r1).mul(smoothstep(1, 0.88, r1)).add(max(float(1).sub(r2), 0).mul(0.16));
      const mask = dotM.mul(vShape.x).add(paneM.mul(vShape.y)).add(mix(streakM, ribbonM, vLong.y).mul(vShape.z)).add(ringM.mul(vShape.w));
      return vec4(min(vC.mul(mask), vec3(1.6)), 0);
    })();
    mat.transparent = true;
    mat.depthWrite = false;
    mat.side = T.DoubleSide;
    mat.blending = T.CustomBlending;
    mat.blendSrc = T.OneFactor;
    mat.blendDst = T.OneMinusSrcAlphaFactor;
    mat.blendSrcAlpha = T.OneFactor;
    mat.blendDstAlpha = T.OneMinusSrcAlphaFactor;
    return mat;
  };
  return { uni, material };
}
