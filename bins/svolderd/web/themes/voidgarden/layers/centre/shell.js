/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sphere's shell: a globe of triangular glass plates whose edges are its wires. Shut, it is the wire globe over a dark body; the
// dance (shell-dance.js) opens it, and then every plate goes its way as one stiff piece, its inside in the sphere's second hue, lit by
// the light in the middle. The shader moves the plates: a pose is a few numbers, whatever the count.
//
//   POSES                        the poses that open, in the order of their weights
//   POLES                        where each pose opens to: how much toward the camera, up and to the side
//   shellData(detail, rims)      the plates of an icosphere: `position` the points on the unit sphere, `aC` a plate's middle and its own
//                                random number, `aB` two of the corner weights, the face (0 inside, 1 rim, 2 outside) and the layer
//                                (0 outer, 1 inner); the insides come first, the outsides last, so what is behind is drawn before
//   shellUniforms(T, S)          the dance's numbers in the shader
//   wearShell(U, d, more)        writes the dance `d` into them, the shell thrown off by `more` at least
//   plateMove(S, U, time)        `(p, c, h) => place`: where the point `p` of the plate with the middle `c` and the number `h` is now
//   shellMaterial(env)           the glass of the plates. `env`: `T`, `S`, `lib`, `u`, `U`, `light` the scene's (sky.js `shading`), `px`, and `skin`,
//                                which gives for the plate's point: `{ place, hue, other, wire (rgb, alpha), tone }`; `thick` the plates' depth
//   coreMaterial(env)            the light in the middle: `hue`, `show` how much of it

import { faceNormal } from '../../tsl/lib.js';

export const POSES = Object.freeze(['bloom', 'peel', 'rings', 'slices', 'moons']);
const PI = Math.PI;
const TAU = PI * 2;

export function shellData(T, detail, rims = true) {
  const source = new T.IcosahedronGeometry(1, detail);
  const flat = source.index ? source.toNonIndexed() : source;
  const p = flat.getAttribute('position').array;
  const plates = p.length / 9;
  const per = rims ? 24 : 6;
  const position = new Float32Array(plates * per * 3);
  const aC = new Float32Array(plates * per * 4);
  const aB = new Float32Array(plates * per * 4);
  const random = (i) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
  let v = 0;
  const put = (i, corner, face, layer) => {
    const from = (i * 3 + corner) * 3;
    position.set([p[from], p[from + 1], p[from + 2]], v * 3);
    const m = [0, 1, 2].map((k) => (p[i * 9 + k] + p[i * 9 + 3 + k] + p[i * 9 + 6 + k]) / 3);
    const l = Math.hypot(...m);
    aC.set([m[0] / l, m[1] / l, m[2] / l, random(i)], v * 4);
    aB.set([corner === 0 ? 1 : 0, corner === 1 ? 1 : 0, face, layer], v * 4);
    v++;
  };
  for (let i = 0; i < plates; i++) for (const c of [0, 2, 1]) put(i, c, 0, 1);
  for (let i = 0; rims && i < plates; i++) {
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) for (const [c, layer] of [[a, 0], [a, 1], [b, 0], [b, 0], [a, 1], [b, 1]]) put(i, c, 1, layer);
  }
  for (let i = 0; i < plates; i++) for (const c of [0, 1, 2]) put(i, c, 2, 0);
  source.dispose();
  if (flat !== source) flat.dispose();
  return { position, aC, aB, plates };
}

export function shellUniforms(T, S) {
  const f = (v = 0) => S.uniform(v);
  return {
    // the frame of the pose (its y axis is the way it opens) and the way back
    aim: S.uniform(new T.Matrix3()), back: S.uniform(new T.Matrix3()),
    w: POSES.map(() => f(0)), open: f(0), fling: f(0), flip: f(0), inside: f(0), spin: f(0), gap: f(0), shake: f(0), core: f(0), flash: f(0), dark: f(0), loose: f(0),
  };
}

export function wearShell(U, d, more = 0) {
  for (let i = 0; i < POSES.length; i++) U.w[i].value = POSES[i] === d.pose ? 1 : 0;
  U.open.value = d.open;
  const fling = Math.max(d.fling, more);
  U.fling.value = fling;
  U.flip.value = d.flip;
  U.inside.value = d.inside;
  U.spin.value = d.spin;
  U.gap.value = d.gap;
  U.shake.value = d.shake;
  U.core.value = d.core;
  U.flash.value = d.flash;
  U.dark.value = d.dark;
  // how far it is from a shut globe: the body between the wires turns from a dim glass into a solid one
  const turning = Math.max(Math.abs(Math.sin(d.flip * PI)), Math.abs(Math.sin(d.inside * PI)));
  U.loose.value = Math.min(1, Math.max(d.open * 3, fling * 4, d.gap * 5, turning * 2, 0));
}

export const POLES = Object.freeze({
  bloom: [0.85, 0.6, 0.15], peel: [0.35, 0.95, 0.2], rings: [0.45, 0.8, 0.4], slices: [0.15, 0.8, 0.6], moons: [0.3, 0.9, 0.3], inside: [0.2, 0.9, 0.45], shutters: [0.1, 1, 0.25],
});

export function plateMove(S, U, time) {
  const {
    float, vec2, vec3, sin, cos, floor, abs, mix, dot, cross, normalize, smoothstep, acos, atan, max, select, fract, sign, sqrt, clamp,
  } = S;
  const round = (v, a) => {
    const c = cos(a); const s = sin(a);
    return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
  };
  const about = (v, axis, a) => {
    const c = cos(a);
    return v.mul(c).add(cross(axis, v).mul(sin(a))).add(axis.mul(dot(axis, v)).mul(float(1).sub(c)));
  };
  /** A turn that goes over the shell as a wave: the whole ones made, and the one on its way, sooner where `rank` is low. */
  const wave = (x, rank) => { const k = floor(x); return k.add(smoothstep(0, 1, clamp(x.sub(k).mul(1.7).sub(rank.mul(0.7)), 0, 1))); };

  return (p0, c0, h) => {
    const q = U.aim.mul(c0).toVar();
    const p = U.aim.mul(p0).toVar();
    const low = q.y.mul(0.5).add(0.5).toVar();
    // along the row the plate stands in
    const row = normalize(cross(vec3(0.001, 1, 0.002), q)).toVar();
    // plates that turn over where they are, and plates that go through the middle to the other side
    const over = wave(U.flip, float(1).sub(low)).mul(PI).toVar();
    const through = wave(U.inside, float(1).sub(low)).mul(PI).toVar();
    let off = about(p.sub(q), row, over);
    off = about(off, q, through);
    // thrown off, each tumbles its own way
    const far = max(U.fling, 0).mul(h.mul(1.1).add(0.55)).toVar();
    const tilt = normalize(vec3(fract(h.mul(7.13)), fract(h.mul(13.7)), fract(h.mul(29.3))).sub(0.5).add(0.001)).toVar();
    off = about(off, tilt, max(U.fling, 0).mul(h.sub(0.5)).mul(9)).toVar();
    const middle = q.mul(cos(through)).add(row.mul(sin(through)).mul(0.45)).add(q.mul(abs(sin(over)).mul(0.14))).toVar();
    const P = middle.add(off).toVar();
    const e = U.open;

    // petals: the shell cut from the top into `n` strips; below the arc `s0` it stays a globe, over it a strip has the curvature `k`
    const s = acos(clamp(q.y.negate(), -1, 1)).toVar();
    const petals = (n, s0, k, twist) => {
      const phi = atan(q.z, q.x).add(s.mul(twist));
      const mid = floor(phi.div(TAU).mul(n)).add(0.5).div(n).mul(TAU).sub(s.mul(twist)).toVar();
      const v = round(P, mid).toVar();
      const L = max(s.sub(s0), 0).toVar();
      const half = L.mul(k).mul(0.5).toVar();
      const sinc = select(abs(half).lessThan(0.001), float(1), sin(half).div(select(abs(half).lessThan(0.001), float(1), half)));
      const stem = s.min(s0).toVar();
      const way = stem.add(half);
      const to = vec2(sin(stem), cos(stem).negate()).add(vec2(cos(way), sin(way)).mul(L.mul(sinc)));
      const a = L.mul(k).sub(L).toVar(); // the plate leans as its strip does there
      const dx = v.x.sub(sin(s)); const dy = v.y.add(cos(s));
      return round(vec3(to.x.add(dx.mul(cos(a))).sub(dy.mul(sin(a))), to.y.add(dx.mul(sin(a))).add(dy.mul(cos(a))), v.z), mid.negate());
    };
    const bloom = petals(6, 0.6, float(1).sub(e.mul(1.02)), 0);
    const peel = petals(5, mix(float(PI), float(0.7), clamp(e, 0, 1.15)), float(-1.15), 0.75);

    // hoops: five bands of the globe, each turned its own way about the light
    const band = floor(clamp(low, 0, 0.9999).mul(5)).toVar();
    const odd = band.mod(2).mul(2).sub(1).toVar();
    const wide = float(1).sub(abs(band.sub(2)).mul(0.5)).toVar(); // 1 the middle one, 0 the caps
    const hoop = round(P, U.spin.mul(odd));
    const lean = odd.mul(wide.mul(0.55).add(0.5)).mul(e);
    const rings = about(about(hoop, vec3(1, 0, 0), lean), vec3(0, 0, 1), lean.mul(0.6)).mul(wide.mul(0.85).add(0.05).mul(e).add(1));

    // slices that part and turn on each other
    const cut = floor(clamp(q.y.mul(0.5).add(0.5), 0, 0.9999).mul(5)).toVar();
    const turn = cut.mod(2).mul(2).sub(1);
    const slices = round(P, U.spin.mul(turn)).add(vec3(turn.mul(0.22).mul(e), cut.sub(2).mul(0.5).mul(e), 0));

    // eight pieces, each round its own middle and all round the light
    const d = sign(q.add(0.00001)).mul(1 / Math.sqrt(3)).toVar();
    const piece = about(P.sub(d.mul(0.6)), d.mul(sign(d.x.mul(d.y).mul(d.z))), U.spin).add(d.mul(e.mul(1.15).add(0.6)));
    const moons = round(piece, U.spin.mul(sign(d.y)));

    let at = P;
    for (const [i, pose] of [bloom, peel, rings, slices, moons].entries()) at = at.add(pose.sub(P).mul(U.w[i]));
    // loose in a build, away in a throw
    const tremble = sin(h.mul(61).add(time.mul(53))).mul(U.shake).mul(0.035);
    at = at.add(q.mul(U.gap.mul(h.mul(0.8).add(0.6)).add(tremble).add(far)));
    return U.back.mul(at);
  };
}

export function shellMaterial({
  T, S, lib, u, U, light, px, skin, thick,
}) {
  const {
    float, vec2, vec3, vec4, mix, exp, pow, max, min, abs, dot, normalize, smoothstep, clamp, fract, length, reflect,
  } = S;
  const m = new T.MeshBasicNodeMaterial();
  const n = S.positionGeometry;
  const c = S.attribute('aC', 'vec4');
  const b = S.attribute('aB', 'vec4');
  const made = skin(n);
  const place = plateMove(S, U, u.time)(made.place.mul(float(1).sub(b.w.mul(thick))), c.xyz, c.w).toVar();
  m.positionNode = place;

  const corner = S.varying(vec3(b.x, b.y, float(1).sub(b.x).sub(b.y)));
  const face = S.varying(b.z);
  const hue = S.varying(made.hue);
  const other = S.varying(made.other);
  const wire = S.varying(made.wire);
  const about = S.varying(vec3(made.tone, c.w, length(place)));
  const outside = smoothstep(1.4, 1.6, face);
  const rim = smoothstep(0.4, 0.6, face).mul(float(1).sub(outside));

  const at = S.positionWorld;
  const V = normalize(S.cameraPosition.sub(at)).toVar();
  const from = S.varying(S.modelWorldMatrix.mul(vec4(place, 1)).xyz.sub(S.cameraPosition));
  const flat = faceNormal(S, from).toVar();
  const facing = flat.mul(dot(flat, V).sign()).toVar();
  // how far the pixel is from the plate's nearest edge: in the plate's own measure (0 to a third), and in pixels
  const near = min(corner.x, min(corner.y, corner.z)).toVar();
  const step = max(S.fwidth(near), 0.0001).toVar();
  const line = max(float(1).sub(smoothstep(px.mul(0.55), px.mul(0.55).add(1), near.div(step))), float(1).sub(smoothstep(0.012, 0.02, near)));
  // a bevel along the edge leans the light away
  const slope = vec2(S.dFdx(near), S.dFdy(near)).div(step);
  const bevel = float(1).sub(smoothstep(0.02, 0.06, near)).toVar();
  const N = normalize(facing.sub(S.cameraWorldMatrix.mul(vec4(slope, 0, 0)).xyz.mul(bevel.mul(0.5)))).toVar();

  const { env } = light;
  const grey = (k) => vec3(dot(k, vec3(0.2126, 0.7152, 0.0722)));
  const sun = mix(env.sunC.mul(env.sunI), grey(env.sunC.mul(env.sunI)), 0.4).toVar();
  const R = reflect(V.negate(), N);
  const rise = smoothstep(-0.2, 0.7, R.y);
  const sky = mix(env.horC, env.zenC, rise).add(sun.mul(pow(max(dot(R, env.sunDir), 0), 24)).mul(0.7));
  const glance = pow(float(1).sub(clamp(dot(N, V), 0, 1)), 4).mul(0.75).add(0.12);
  // (the show's own lamp, from over the camera's shoulder)
  const lamp = pow(max(dot(N, normalize(normalize(vec3(-0.45, 0.72, 0.55)).add(V))), 0), 40).mul(0.5);

  // the glass outside: dark, the sky in it, and a tile of light as loud as its band; finer lines and a dot are cut into it
  const loud = pow(about.x, 1.5).toVar();
  const fine = float(1).sub(smoothstep(0.02, 0.06, step)).toVar();
  const cut = (d) => float(1).sub(smoothstep(0.004, float(0.004).add(step.mul(1.2)), abs(near.sub(d)))).mul(fine);
  const dot0 = smoothstep(0.29, 0.31, near).mul(fine);
  const tile = smoothstep(0.03, 0.2, near).mul(fract(about.y.mul(17)).mul(0.6).add(0.4)).mul(loud).mul(0.55);
  const glass = hue.mul(hue).mul(0.05).add(sky.mul(glance).mul(0.6)).add(vec3(lamp)).add(hue.mul(tile.add(cut(0.11).mul(0.16)).add(dot0.mul(loud.mul(0.8).add(0.12)))));
  // the inside: the second hue, lit by the light in the middle
  const lit = min(U.core.mul(1.2).div(about.z.mul(about.z).mul(0.95).add(0.2)), 1.2).toVar();
  const middle = normalize(S.modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz.sub(at));
  // (what lies flat to the light gets little of it, and no two plates are as clean)
  const falls = max(dot(N, middle), 0).mul(0.75).add(0.25).mul(fract(about.y.mul(29)).mul(0.45).add(0.72));
  const ribs = cut(0.08).add(cut(0.16)).add(cut(0.24)).mul(0.35);
  // (deeper than its light, so it keeps its colour where it is bright)
  const warm = other.mul(other.mul(0.7).add(0.3)).toVar();
  const lining = warm.mul(lit.mul(float(0.62).add(ribs)).mul(falls).add(0.06)).add(sky.mul(glance).mul(0.2));
  const edge = mix(hue, other, 0.35).mul(lit.mul(0.25).add(0.45));
  const glow = exp(near.mul(-34)).mul(0.3).mul(wire.w);
  const body = mix(mix(lining, edge, rim), glass, outside).toVar();
  const strokes = mix(warm.mul(0.85), wire.rgb.add(hue.mul(U.flash.mul(0.35))), outside);
  const drawn = line.mul(mix(U.loose, float(1), outside)).mul(max(wire.w, U.loose.mul(0.5))).toVar();
  const rgb = mix(body.add(hue.mul(glow).mul(outside)), strokes, drawn).mul(float(1).sub(U.dark.mul(0.6)));
  // shut, it is dim glass that lets the far wires through; loose, every plate is a solid piece
  const dim = mix(mix(float(0.1), float(0.34), outside), float(0.97), U.loose);
  m.colorNode = vec4(lib.finish(rgb, u), max(drawn, dim).mul(made.show).mul(u.fade));
  m.transparent = true;
  m.depthWrite = true;
  m.blending = T.NormalBlending;
  return m;
}

export function coreMaterial({
  T, S, lib, u, U, hue, show,
}) {
  const m = new T.MeshBasicNodeMaterial();
  const mv = S.modelViewMatrix.mul(S.vec4(S.positionGeometry, 1)).xyz;
  const n = S.normalize(S.modelViewMatrix.mul(S.vec4(S.normalGeometry, 0)).xyz);
  const face = S.max(S.dot(S.varying(n), S.normalize(S.varying(mv).negate())), 0);
  // a small sun with a hot heart and a darker limb, its skin at work, and the air round it
  const ball = S.smoothstep(0.76, 0.79, face).toVar();
  const skinAt = S.positionGeometry.mul(6).add(S.vec3(0, u.time.mul(0.7), 0));
  const work = lib.vn(skinAt).mul(0.65).add(lib.vn(skinAt.mul(2.7)).mul(0.35));
  const body = S.pow(face, 9).mul(0.75).add(0.25).mul(work.mul(1.1).add(0.42));
  const air = S.pow(face, 4).mul(0.55);
  const k = S.max(U.core, 0.6).mul(U.flash.mul(0.4).add(1));
  m.colorNode = S.vec4(lib.finish(S.mix(hue, hue.mul(hue), ball.mul(0.35)).mul(S.mix(air.mul(0.9), body, ball)).mul(k), u),
    S.max(ball.mul(0.96), air).mul(show).mul(U.loose).mul(S.min(U.core.mul(1.3), 1)).mul(u.fade));
  m.transparent = true;
  m.depthWrite = false;
  m.blending = T.NormalBlending;
  return m;
}
