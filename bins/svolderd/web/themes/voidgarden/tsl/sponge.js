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
//   createSpongeMaterial(ctx, path, whole)
//                            -> `{ material, U }`: `path` = `{ wave1, len1, wave2, len2 }` is the flight line's shape
//                            (worlds/tunnel.js `tubePath`); `U` the plain scalar and vec4 uniforms the world writes:
//                            `centre` (axis x offset, axis y, path phase 1, phase 2), `shape` (section radius, tile
//                            half-size, twist a unit, flow), `fold` (x y z offsets of the cross lattices), `forms`
//                            (weights of round, square, hex, flower), `ringZ` and `ringK` (world z and strength of the
//                            kick rings, three used), `dyn` (wall ripple as a share of the radius, steps, ring half
//                            width). `whole` works every level out at every point, needed or not: what the checks hold the
//                            picture against
//
// The pass writes colour and depth: the depth is the hit's perspective depth (`viewZToPerspectiveDepth`, the value the
// depth buffer holds on both backends), a miss writes just in front of the sky's far depth, so the particles, lenses,
// cover and the air pass's depth haze read the corridor as geometry. The quad is the backdrop's (BACK_LAYER): at a
// backdrop share under 1 it is drawn at that share and its depth comes back through the prime quad (tsl/post.js).
//
// y convention: the ray is built from the quad's own clip position (the vertex stage's xy, y up on both backends), so no
// screen-space y is read; the world's y is up.

import { reflectRgb } from './cover-blend.js';
import { wholeMod } from './lib.js';
import { placeRings, plays } from './pattern.js';
import { wallTint } from './tunnel.js';

export const SPONGE_STEPS = 64;
export const LEVELS = 4;
export const FAR = 140;
/** How far a level's cross keeps a point from what it leaves, in its own cells: a third, and a hair for the rounding. */
const CARVES = 0.3334;
/** A miss's depth: nearer than the sky dome's far plane (0.9999999), so the dome never draws over the fog. */
export const MISS_DEPTH = 0.999999;

/** Lamps hang in the corridor, one every `step` units of the lattice, `side` units off its axis, each in another of the scene's three lights: they
 * light the carved faces round them (`wall`, within `reach` units of the eye) and the air before them (`air`; `seen` lamps ahead). `rest` is what each
 * keeps when nothing is played; the bass, the mids and the highs each play every third one, and a kick's ring lights them one after another as it runs in. */
export const LAMP = Object.freeze({ step: 24, seen: 3, side: 3.6, wall: 1.5, air: 0.05, rest: 0.6, reach: 62 });

/** `(id) => { at, light }`: the lamp `id`, its place and its light now; `lineX(z)` the corridor's axis at `z`, `U` the corridor's uniforms. */
export function createLamps({ S, u, U, lineX }) {
  const { vec3, abs, cos, exp, max, select, sin } = S;
  const vivid = (c) => c.div(max(max(c.x, max(c.y, c.z)), 0.1));
  return (id) => {
    const z = id.mul(LAMP.step).add(U.shape.w).toVar();
    const turn = id.mul(2.399);
    const kind = wholeMod(S, id, S.float(3)).toVar();
    const pick = (a, b, c) => select(kind.lessThan(0.5), a, select(kind.lessThan(1.5), b, c));
    const met = (zc, k) => exp(abs(z.sub(zc)).mul(-0.22)).mul(k);
    const struck = met(U.ringZ.x, U.ringK.x).add(met(U.ringZ.y, U.ringK.y)).add(met(U.ringZ.z, U.ringK.z));
    return {
      at: vec3(lineX(z).add(cos(turn).mul(LAMP.side)), U.centre.y.add(sin(turn).mul(LAMP.side * 0.8)), z).toVar(),
      light: pick(vivid(u.colA), vivid(u.colAccent), vivid(u.colB))
        .mul(pick(u.bass, u.mid, u.high).mul(0.9).add(LAMP.rest).add(struck.mul(1.3))).toVar(),
    };
  };
}

const TAU = Math.PI * 2;

export const latticeZ = (z, flow) => (typeof z === 'number' ? z - flow : z.sub(flow));

export function createSpongeMaterial(ctx, path, whole = false) {
  const { T, S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, vec2, vec3, vec4, mix, sin, cos, abs, max, min, length, normalize, dot, exp, pow, inverseSqrt, mod, clamp, smoothstep, select,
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
    const hole = round.mul(U.forms.x).add(square.mul(U.forms.y)).add(hex.mul(U.forms.z)).toVar();
    // five petals: the radius swells and shrinks round the axis; the valley keeps 0.64 of the radius
    If(U.forms.w.greaterThan(0), () => {
      hole.addAssign(R.mul(float(0.82).add(cos(S.atan(xy.y, xy.x).mul(5)).mul(0.18))).sub(len).mul(0.75).mul(U.forms.w));
    });
    return hole;
  };

  /** The point (rx, ry) off the axis at the depth `z` in its own tile of the lattice, -1 to 1 along each side. */
  const inTile = (rx, ry, z) => {
    const a0 = z.mul(U.shape.z);
    const c = cos(a0);
    const s = sin(a0);
    const q0 = vec3(rx.mul(c).sub(ry.mul(s)), rx.mul(s).add(ry.mul(c)), latticeZ(z, U.shape.w)).div(U.shape.y);
    return mod(q0.add(1), 2).sub(1).toVar();
  };
  /** Take the cross out of every cell of level `m` and the levels after it at the tile's point `q`: `d` the distance in tiles, `lvl` (where it is
   * asked for) the level that carved there. A level's cross keeps a point at most a third of its own cell away, so where `least(d)`, a distance
   * that stands whatever they carve, is more than that, none of them says anything any more. */
  const carve = (q, d, lvl, least, m = 0) => {
    if (m === LEVELS) return;
    const scale = 3 ** m;
    const cut = () => {
      const a = abs(mod(q.mul(scale).add(1).add(U.fold.xyz.mul(0.5 * m)), 2).sub(1));
      const arm = min(min(max(a.x, a.y), max(a.y, a.z)), max(a.z, a.x)).sub(1 / 3).div(scale);
      lvl?.assign(select(arm.negate().greaterThan(d), float(m + 1), lvl));
      d.assign(max(d, arm.negate()));
      carve(q, d, lvl, least, m + 1);
    };
    if (whole) cut();
    else If(least(d).lessThan(CARVES / scale), cut);
  };
  const tileAt = (q) => max(max(abs(q.x), abs(q.y)), abs(q.z)).sub(1).toVar();
  /** The distance estimate at the world point `pw` (units). */
  const de = Fn(([pw]) => {
    const rx = pw.x.sub(lineX(pw.z)).toVar();
    const ry = pw.y.sub(U.centre.y).toVar();
    const hole = section(vec2(rx, ry), pw.z);
    const out = hole.toVar();
    const lattice = () => {
      const q = inTile(rx, ry, pw.z);
      const d = tileAt(q);
      const wall = hole.div(U.shape.y).toVar();
      carve(q, d, null, (now) => max(now, wall));
      out.assign(max(d.mul(U.shape.y), hole));
    };
    // (in the open corridor the lattice is not asked for)
    if (whole) lattice();
    else If(hole.lessThan(U.shape.y.mul(CARVES)), lattice);
    return out;
  });
  /** The level that carved at the world point `pw` (0 to LEVELS). */
  const levelAt = Fn(([pw]) => {
    const q = inTile(pw.x.sub(lineX(pw.z)), pw.y.sub(U.centre.y), pw.z);
    const lvl = float(0).toVar();
    carve(q, tileAt(q), lvl, (now) => now);
    return lvl;
  });

  const lampAt = createLamps({ S, u, U, lineX });
  // the lamps ahead of the eye, the same for the whole picture: worked out at its corners. A lamp comes up out of the dark and is gone from the
  // air before the eye passes it
  const ahead = Array.from({ length: LAMP.seen }, (_, i) => {
    const lamp = lampAt(latticeZ(cameraPosition.z, U.shape.w).div(LAMP.step).floor().sub(i));
    const near = cameraPosition.z.sub(lamp.at.z).div(LAMP.step);
    const shown = smoothstep(0.15, 0.75, near).mul(smoothstep(LAMP.seen, LAMP.seen - 1.2, near));
    return { at: varying(lamp.at, `spLampAt${i}`), light: varying(lamp.light.mul(shown), `spLampLight${i}`) };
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
      const dd = de(ro.add(rd.mul(t))).toVar();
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
    const n = normalize(k.xyy.mul(de(p.add(k.xyy.mul(e)))).add(k.yyx.mul(de(p.add(k.yyx.mul(e)))))
      .add(k.yxy.mul(de(p.add(k.yxy.mul(e))))).add(k.xxx.mul(de(p.add(k.xxx.mul(e))))));
    const lvl = levelAt(p).toVar();
    const ao = pow(clamp(float(1).sub(steps.div(max(U.dyn.y, 1)).mul(1.15)), 0, 1), 2);
    const head = float(1).div(float(1).add(t.mul(t).mul(0.03)));
    const dif = max(dot(n, rd.negate()), 0).mul(head).mul(1.3);
    const hemi = n.y.mul(0.5).add(0.5);
    const rim = pow(clamp(float(1).add(dot(rd, n)), 0, 1), 3);
    const depthTint = clamp(lvl.div(LEVELS), 0, 1);
    const wall = wallTint(ctx, depthTint, p.z, true);
    const base = wall.mul(0.8);
    const light = ctx.lib.own('wall').accent;
    // the rims brighten each face's own colour; the accent stays in the cuts, for on a face across the wheel it is brown
    const lit = base.mul(hemi.mul(0.16).add(dif)).add(mix(wall.mul(1.5), light, 0.2).mul(rim).mul(0.34)).mul(ao);
    const accentCuts = pow(float(1).sub(depthTint), 6).mul(0.4).mul(u.high.mul(0.6).add(0.4));
    const surf = lit.add(light.mul(accentCuts).mul(ao)).toVar();
    // the lamps on both sides of the point; each one's light has ended where the next but one hangs, and far off the mist has it
    If(hit.greaterThan(0.5).and(t.lessThan(LAMP.reach)), () => {
      const lamps = vec3(0).toVar();
      const slot = latticeZ(p.z, U.shape.w).div(LAMP.step).floor().toVar();
      const stuff = mix(wall, vec3(max(wall.x, max(wall.y, wall.z))), 0.25).mul(0.85).add(0.07);
      for (let i = 0; i < 2; i++) {
        const lamp = lampAt(slot.add(i));
        const to = lamp.at.sub(p).toVar();
        const far = dot(to, to).toVar();
        const ends = max(float(1).sub(to.z.mul(to.z).div(LAMP.step * LAMP.step)), 0).toVar();
        lamps.addAssign(lamp.light.mul(max(dot(n, to).mul(inverseSqrt(far)), 0).mul(0.85).add(0.15)).mul(ends).mul(ends).div(far.mul(0.12).add(1)));
      }
      // (a strong light is held back, and the wall right before the eye stays in the half-light: lit, it would be one flat face across the picture)
      lamps.divAssign(max(lamps.x, max(lamps.y, lamps.z)).mul(0.7).add(1));
      surf.addAssign(stuff.mul(lamps).mul(ao).mul(smoothstep(1, 18, t).mul(0.75).add(0.25)).mul(smoothstep(LAMP.reach, LAMP.reach * 0.7, t)).mul(LAMP.wall));
    });
    // the kick rings: a bright band along the corridor at each ring's depth
    const ringAt = (zc, kk) => exp(abs(p.z.sub(zc)).mul(-9).div(U.dyn.z)).mul(kk);
    const rings = ringAt(U.ringZ.x, U.ringK.x).add(ringAt(U.ringZ.y, U.ringK.y)).add(ringAt(U.ringZ.z, U.ringK.z));
    const withRings = surf.add(u.colAccent.mul(rings).mul(float(0.4).add(ao).mul(2.2)));
    const fogC = mix(u.colBase.mul(0.9), ctx.lib.own('wall').second.mul(0.06), 0.5);
    const mist = float(1).sub(exp(t.mul(-0.045)));
    const played = plays('rows') ? placeRings(ctx)(withRings, p, 2) : withRings; // (the song's own loop, in rings and sectors on the carved faces)
    const mirrored = reflectRgb(ctx, played, p, n, rd); // the cover's reflection in the walls
    const body = mix(mirrored, fogC, mist);
    const hazeGlow = wall.mul(0.75).mul(glow).mul(float(0.3).add(u.bass.mul(0.5)));
    // what the air before the wall holds of the lamps ahead: along the ray, from the eye to where it ends (the two turns
    // `x / sqrt(x * x + 2.47 h * h)` from the lamp's nearest point, over its distance `h`)
    const haze = vec3(0).toVar();
    for (const lamp of ahead) {
      const q = lamp.at.sub(ro).toVar();
      const b = dot(rd, q).toVar();
      const h2 = max(dot(q, q).add(0.6).sub(b.mul(b)), 0.05).toVar();
      const wide = h2.mul(2.47).toVar();
      const on = t.sub(b).toVar();
      haze.addAssign(lamp.light.mul(on.mul(inverseSqrt(on.mul(on).add(wide))).add(b.mul(inverseSqrt(b.mul(b).add(wide)))).mul(inverseSqrt(h2))));
    }
    // (on a hard beat it is held back: a glow round the lamp, not a fog before the walls)
    haze.mulAssign(LAMP.air * 1.5708);
    const colour = select(hit.greaterThan(0.5), body, fogC).add(hazeGlow).add(haze.div(max(haze.x, max(haze.y, haze.z)).mul(2.2).add(1)));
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
