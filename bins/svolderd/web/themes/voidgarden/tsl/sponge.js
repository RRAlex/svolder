/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sponge corridor's draw: one full-screen raymarch material (worlds/tunnel-sponge.js owns the visit's numbers and
// the mesh). The corridor is a section carved out of a lattice of Menger sponges: every tile is a cube of half-size
// `cell` units whose faces hold the sponge's cross-shaped tunnels, each level of them a third the size of the one before
// (a cube minus the central cross of each cell, at four scales). The carved section (round, square, hex or flower, four
// weights that sum to 1) runs along the flight line, so the camera flies down it; the lattice turns about the axis by
// `twist` radians a unit and slides along it toward the camera with the music's `flow` (the camera flies the other way, so the
// flow adds to the flight's speed).
//
//   SPONGE_STEPS             the most steps a ray takes (a uniform says how many this tier takes)
//   LEVELS                   the Menger levels the distance estimate folds
//   latticeZ(z, flow)        the depth the lattice is read at for the world depth `z` (a number or a node): a feature at lattice depth `c`
//                            stands at world depth `c + flow`, so it moves toward +z, the camera, as `flow` grows
//   FAR                      the ray's longest reach (units); past it the pixel is the fog
//   createSpongeMaterial(ctx, path)
//                            -> `{ material, U }`: `path` = `{ wave1, len1, wave2, len2 }` is the flight line's shape
//                            (worlds/tunnel.js `tubePath`); `U` the plain scalar and vec4 uniforms the world writes:
//                            `centre` (axis x offset, axis y, path phase 1, phase 2), `shape` (section radius, tile
//                            half-size, twist a unit, flow), `fold` (x y z offsets of the cross lattices), `forms`
//                            (weights of round, square, hex, flower), `ringZ` and `ringK` (world z and strength of the
//                            kick rings, three used), `dyn` (wall ripple as a share of the radius, steps, ring half
//                            width)
//
// The pass writes colour and depth: the depth is the hit's perspective depth (`viewZToPerspectiveDepth`, the value the
// depth buffer holds on both backends), a miss writes just in front of the sky's far depth, so the particles, lenses,
// cover and the air pass's depth haze read the corridor as geometry. The quad is the backdrop's (BACK_LAYER): at a
// backdrop share under 1 it is drawn at that share and its depth comes back through the prime quad (tsl/post.js).
//
// y convention: the ray is built from the quad's own clip position (the vertex stage's xy, y up on both backends), so no
// screen-space y is read; the world's y is up.

import { reflectRgb } from './cover-blend.js'; // 0.46.0 5.1 hook

export const SPONGE_STEPS = 64;
export const LEVELS = 4;
export const FAR = 140;
/** A miss's depth: nearer than the sky dome's far plane (0.9999999), so the dome never draws over the fog. */
export const MISS_DEPTH = 0.999999;

const TAU = Math.PI * 2;

export const latticeZ = (z, flow) => (typeof z === 'number' ? z - flow : z.sub(flow));

export function createSpongeMaterial(ctx, path) {
  const { T, S, u } = ctx;
  const {
    float, vec2, vec3, vec4, mix, sin, cos, abs, max, min, length, normalize, dot, exp, pow, mod, clamp, smoothstep, select,
    Fn, If, Loop, Break, uniform, varying, positionGeometry, cameraPosition, cameraProjectionMatrixInverse, cameraWorldMatrix,
    cameraViewMatrix, cameraNear, cameraFar, viewZToPerspectiveDepth,
  } = S;
  const U = {
    centre: uniform(new T.Vector4(0, 0, 0, 0)),
    shape: uniform(new T.Vector4(7, 3, 0, 0)),
    fold: uniform(new T.Vector4(0, 0, 0, 0)),
    forms: uniform(new T.Vector4(1, 0, 0, 0)),
    ringZ: uniform(new T.Vector4(0, 0, 0, 0)),
    ringK: uniform(new T.Vector4(0, 0, 0, 0)),
    dyn: uniform(new T.Vector3(0, 40, 1.4)),
  };
  const K1 = TAU / path.len1;
  const K2 = TAU / path.len2;
  /** The flight line's x at depth z (worlds/tunnel.js `tubePath`) plus the axis' offset. */
  const lineX = (z) => sin(z.mul(K1).add(U.centre.z)).mul(path.wave1).add(sin(z.mul(K2).add(U.centre.w)).mul(path.wave2)).add(U.centre.x);

  /** The carved section: positive inside, in units. `xy` is relative to the axis, `z` the depth (for the wall ripple). */
  const section = (xy, z) => {
    const R = U.shape.x.mul(float(1).add(sin(z.mul(0.35).sub(u.time.mul(5))).mul(U.dyn.x)));
    const ax = abs(xy.x);
    const ay = abs(xy.y);
    const len = length(xy);
    const round = R.sub(len);
    const square = R.mul(0.9).sub(max(ax, ay));
    const hex = R.mul(0.92).sub(max(ay, ax.mul(0.8660254).add(ay.mul(0.5))));
    // five petals: the radius swells and shrinks round the axis; the valley keeps 0.64 of the radius
    const petal = R.mul(float(0.82).add(cos(S.atan(xy.y, xy.x).mul(5)).mul(0.18))).sub(len).mul(0.75);
    return round.mul(U.forms.x).add(square.mul(U.forms.y)).add(hex.mul(U.forms.z)).add(petal.mul(U.forms.w));
  };

  /** The distance estimate at the world point `pw`: x the distance (units), y the level that carved there (0 to LEVELS). */
  const de = Fn(([pw]) => {
    const rx = pw.x.sub(lineX(pw.z));
    const ry = pw.y.sub(U.centre.y);
    const hole = section(vec2(rx, ry), pw.z);
    const a0 = pw.z.mul(U.shape.z);
    const c = cos(a0);
    const s = sin(a0);
    const tile = U.shape.y;
    const q0 = vec3(rx.mul(c).sub(ry.mul(s)), rx.mul(s).add(ry.mul(c)), latticeZ(pw.z, U.shape.w)).div(tile);
    const q = mod(q0.add(1), 2).sub(1);
    // the tile: the cube [-1, 1]; each level takes the cross out of every cell of its size
    const d = max(max(abs(q.x), abs(q.y)), abs(q.z)).sub(1).toVar();
    const lvl = float(0).toVar();
    let scale = 1;
    for (let m = 0; m < LEVELS; m++) {
      const a = abs(mod(q.mul(scale).add(1).add(U.fold.xyz.mul(0.5 * m)), 2).sub(1));
      const arm = min(min(max(a.x, a.y), max(a.y, a.z)), max(a.z, a.x)).sub(1 / 3).div(scale);
      lvl.assign(select(arm.negate().greaterThan(d), float(m + 1), lvl));
      d.assign(max(d, arm.negate()));
      scale *= 3;
    }
    return vec2(max(d.mul(tile), hole), lvl);
  });

  const vNdc = varying(positionGeometry.xy, 'spNdc');
  const march = Fn(() => {
    const vp = cameraProjectionMatrixInverse.mul(vec4(vNdc, 1, 1));
    const rd = normalize(cameraWorldMatrix.mul(vec4(normalize(vp.xyz.div(vp.w)), 0)).xyz).toVar();
    const ro = cameraPosition;
    const t = float(0.05).toVar();
    const hit = float(0).toVar();
    const steps = float(0).toVar();
    const glow = float(0).toVar();
    Loop(SPONGE_STEPS, ({ i }) => {
      If(float(i).greaterThanEqual(U.dyn.y), () => { Break(); });
      const dd = de(ro.add(rd.mul(t))).x;
      glow.addAssign(exp(max(dd, 0).mul(-2.2)).mul(0.012));
      If(dd.lessThan(t.mul(0.0007).add(0.0004)), () => {
        hit.assign(1);
        Break();
      });
      If(t.greaterThan(FAR), () => { Break(); });
      t.addAssign(dd.mul(0.8));
      steps.addAssign(1);
    });
    const p = ro.add(rd.mul(t)).toVar();
    // the surface: the gradient by four taps; the level that carved here picks the tint
    const e = t.mul(0.0012).add(0.0006);
    const k = vec2(1, -1);
    const n = normalize(k.xyy.mul(de(p.add(k.xyy.mul(e))).x).add(k.yyx.mul(de(p.add(k.yyx.mul(e))).x))
      .add(k.yxy.mul(de(p.add(k.yxy.mul(e))).x)).add(k.xxx.mul(de(p.add(k.xxx.mul(e))).x)));
    const lvl = de(p).y;
    const ao = pow(clamp(float(1).sub(steps.div(max(U.dyn.y, 1)).mul(1.15)), 0, 1), 2);
    const head = float(1).div(float(1).add(t.mul(t).mul(0.03)));
    const dif = max(dot(n, rd.negate()), 0).mul(head).mul(1.3);
    const hemi = n.y.mul(0.5).add(0.5);
    const rim = pow(clamp(float(1).add(dot(rd, n)), 0, 1), 3);
    const depthTint = clamp(lvl.div(LEVELS), 0, 1);
    const base = mix(u.colA, u.colB, smoothstep(0.1, 0.9, depthTint)).mul(0.5);
    const lit = base.mul(hemi.mul(0.16).add(dif)).add(u.colAccent.mul(rim).mul(0.3)).mul(ao);
    const accentCuts = pow(float(1).sub(depthTint), 6).mul(0.4).mul(u.high.mul(0.6).add(0.4));
    const surf = lit.add(u.colAccent.mul(accentCuts).mul(ao));
    // the kick rings: a bright band along the corridor at each ring's depth
    const ringAt = (zc, kk) => exp(abs(p.z.sub(zc)).mul(-9).div(U.dyn.z)).mul(kk);
    const rings = ringAt(U.ringZ.x, U.ringK.x).add(ringAt(U.ringZ.y, U.ringK.y)).add(ringAt(U.ringZ.z, U.ringK.z));
    const withRings = surf.add(u.colAccent.mul(rings).mul(float(0.4).add(ao).mul(2.2)));
    const fogC = mix(u.colBase.mul(0.9), u.colA.mul(0.05), 0.5);
    const mist = float(1).sub(exp(t.mul(-0.045)));
    const mirrored = reflectRgb(ctx, withRings, p, n, rd); // 0.46.0 5.1 hook (the cover's reflection in the walls)
    const body = mix(mirrored, fogC, mist); // 0.46.0 5.1 hook
    const hazeGlow = mix(u.colB, u.colA, 0.35).mul(glow).mul(float(0.3).add(u.bass.mul(0.5)));
    const colour = select(hit.greaterThan(0.5), body, fogC).add(hazeGlow);
    const view = cameraViewMatrix.mul(vec4(p, 1));
    const depth = select(hit.greaterThan(0.5), viewZToPerspectiveDepth(view.z, cameraNear, cameraFar), float(MISS_DEPTH));
    return vec4(colour, depth);
  });
  const result = march().toVar();
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.DoubleSide;
  material.vertexNode = vec4(positionGeometry.xy, 0, 1);
  material.colorNode = vec4(ctx.lib.frost(result.xyz, u.frost).mul(u.fade), 1);
  material.depthNode = result.w;
  material.depthTest = true;
  material.depthWrite = true;
  material.depthFunc = T.AlwaysDepth;
  return { material, U };
}
