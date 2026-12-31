/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The screen, whichever way up the camera holds it. A pass that paints by its place on the screen (haze about the horizon, light from the
// surface, a glow low in the picture) means the side of the sky and the side of the ground; under a camera that turned over those are
// somewhere else. `u.turned` (tsl/lib.js) is the camera's turn, `(cos, sin, aspect)`, from the camera the layers are drawn with; level is
// `(1, 0, aspect)`, and then every place is the screen's own. Coordinates are `screenUV`'s: y down.
//
//   uprightOf(S, turned, at)   `{ uv, on, way }`: `uv` this pixel's place (or the place `at`) in the picture turned back level (y 0 on the sky's
//                          side, 1 on the ground's), `on(p)` the place on the screen of a place `p` of that level picture, `way(dx, dy)` a step in it as
//                          a step on the screen. With no `turned` (a bench without the block) all three are the plain screen's
//   turnedOf(camera, out)  writes `(cos, sin, aspect)` of a camera's turn about its own view into `out` (a Vector3)

export function uprightOf(S, turned, at = S.screenUV) {
  const { vec2 } = S;
  if (!turned) return { uv: at, on: (p) => p, way: (dx, dy) => vec2(dx, dy) };
  const c = turned.x;
  const s = turned.y;
  const a = turned.z;
  const x = at.x.sub(0.5).mul(a);
  const y = at.y.sub(0.5);
  const way = (dx, dy) => {
    const px = S.float(dx).mul(a);
    const py = S.float(dy);
    return vec2(px.mul(c).sub(py.mul(s)).div(a), px.mul(s).add(py.mul(c)));
  };
  return {
    uv: vec2(x.mul(c).add(y.mul(s)).div(a).add(0.5), y.mul(c).sub(x.mul(s)).add(0.5)),
    on: (p) => way(p.x.sub(0.5), p.y.sub(0.5)).add(0.5),
    way,
  };
}

export function turnedOf(camera, out) {
  const e = camera.matrixWorld.elements;
  // how far the camera's own right and up reach toward the sky
  const len = Math.sqrt(e[1] * e[1] + e[5] * e[5]);
  // (level to the last bit but one is level: the plain picture stays the plain picture)
  if (len < 1e-4 || (e[5] > 0 && Math.abs(e[1]) < 1e-6 * len)) return out.set(1, 0, camera.aspect);
  return out.set(e[5] / len, e[1] / len, camera.aspect);
}
