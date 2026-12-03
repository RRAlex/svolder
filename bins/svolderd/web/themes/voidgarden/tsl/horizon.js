/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The grid world's horizon: one backdrop quad far ahead (the world places it, `HORIZON.distance` units in front of the
// camera at its own height), its material one of three looks drawn in the scheme's colours; the fourth look, none, makes
// no quad at all. Each is additive light (the dark of the picture around it shows what is behind), cut at the horizon
// line so nothing hangs below it, and faded by the world's `mix`. The material exists only while the world shows.
//
//   HORIZON                      the quad's size and distance (units) and, for each look, the height of its centre above the camera
//   horizonMaterial(T, S, kind, cols, mixU)
//                                -> the material of `kind` ('sun', 'planet', 'mountains'): `cols` `{ near, far, sun }` vec3
//                                   nodes (the scheme's), `mixU` the world's look-in uniform (0 to 1)
//
// y convention: the quad's own coordinates are world units, x across and y up from its centre; `positionWorld.y -
// cameraPosition.y` is the height over the camera, which the horizon cut reads (the land's far edge sits just below it).

export const HORIZON = Object.freeze({
  distance: 330,
  width: 1200,
  height: 260,
  lift: Object.freeze({ sun: 10, planet: 74, mountains: 14 }),
});

export function horizonMaterial(T, S, kind, cols, mixU) {
  const {
    vec2, vec4, float, abs, fract, max, mix, sin, smoothstep, step, exp, length, select, uv, positionWorld, cameraPosition,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  material.fog = false;
  const p = uv().sub(0.5).mul(vec2(HORIZON.width, HORIZON.height));
  const tri = (x) => abs(fract(x).sub(0.5)).mul(2);
  let ink;
  if (kind === 'sun') {
    // a disc, its top the scheme's sun colour and its bottom the far colour, cut by slits that widen downward, with a halo
    const R = 46;
    const c = p.sub(vec2(0, 0));
    const d = length(c);
    const body = float(1).sub(smoothstep(R - 1.2, R, d));
    const down = clamp01(S, c.y.negate().div(R).mul(0.5).add(0.5));
    const slit = step(0.0, tri(c.y.div(7.5)).sub(down.mul(down).mul(0.95).sub(0.12)));
    const cut = select(c.y.lessThan(R * 0.05), slit, float(1));
    const halo = exp(d.sub(R).div(30).max(0).negate()).mul(0.28).mul(float(1).sub(body));
    ink = mix(cols.sun, cols.far, down).mul(body.mul(cut)).add(cols.near.mul(halo));
  } else if (kind === 'planet') {
    // a banded globe lit from the upper left, and a tilted ring passing in front of it and behind
    const R = 40;
    const rot = vec2(p.x.mul(0.94).add(p.y.mul(0.34)), p.y.mul(0.94).sub(p.x.mul(0.34)));
    const d = length(p);
    const body = float(1).sub(smoothstep(R - 1, R, d));
    const stripes = sin(p.y.mul(0.42).add(sin(p.x.mul(0.06)).mul(2.2))).mul(0.5).add(0.5);
    const lightSide = clamp01(S, p.x.mul(-0.5).add(p.y.mul(0.6)).div(R).mul(0.5).add(0.55));
    const globe = mix(cols.far, cols.sun, stripes.mul(0.7)).mul(lightSide.mul(0.85).add(0.1));
    const reach = length(vec2(rot.x, rot.y.div(0.28)));
    const band = smoothstep(R * 1.35, R * 1.42, reach).mul(float(1).sub(smoothstep(R * 2.05, R * 2.12, reach)));
    const gap = step(0.0, sin(reach.mul(0.55)).add(0.55));
    const ringInk = cols.near.mul(band.mul(gap).mul(0.75));
    const front = step(0.0, rot.y.negate());
    const behind = ringInk.mul(front.add(float(1).sub(front).mul(float(1).sub(body))));
    const halo = exp(d.sub(R).div(26).max(0).negate()).mul(0.2).mul(float(1).sub(body));
    ink = globe.mul(body).add(behind).add(cols.far.mul(halo));
  } else {
    // a ridge of triangle waves with a wire mesh under it, faint toward its foot, and a second ridge behind
    const ridge = (x, k) => tri(x.div(90).add(k)).mul(22).add(tri(x.div(37).add(k.mul(1.7))).mul(12))
      .add(tri(x.div(17.3).add(k.mul(2.3))).mul(5)).sub(14);
    const h1 = ridge(p.x, float(0.31));
    const h2 = ridge(p.x.mul(0.8), float(0.77)).add(10);
    const depth = h1.sub(p.y);
    const inside = step(0.0, depth);
    const wire = max(
      float(1).sub(smoothstep(0.0, 0.05, tri(p.x.add(p.y.mul(0.9)).div(26)).mul(0.5))),
      float(1).sub(smoothstep(0.0, 0.05, tri(p.x.sub(p.y.mul(0.9)).div(26)).mul(0.5))),
    );
    const fade = exp(depth.div(34).negate());
    const edge = exp(abs(depth).div(0.9).negate());
    const back = exp(abs(h2.sub(p.y)).div(0.8).negate()).mul(step(0.0, p.y.sub(h1)));
    ink = cols.near.mul(wire.mul(fade).mul(inside).mul(0.5).add(edge.mul(1.1)))
      .add(cols.far.mul(back.mul(0.5)));
  }
  // nothing hangs below the horizon line: the cut is just under the camera's height, soft
  const above = smoothstep(-5, 1, positionWorld.y.sub(cameraPosition.y));
  material.colorNode = vec4(ink.mul(above).mul(mixU), 1);
  return material;
}

const clamp01 = (S, x) => S.clamp(x, 0, 1);
