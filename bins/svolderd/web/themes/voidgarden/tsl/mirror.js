/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The mirror world's maths and post hook (worlds/mirror.js builds the world from them): the finished picture is
// drawn twice about the horizon, the lower half as the scene gave it and the upper half as its reflection, so the
// land hangs over the land. Screen coordinates are y down (`screenUV`: 0 at the top, 1 at the bottom).
//
//   horizonY(cam)             where the true horizon is on the screen (y down, 0 to 1 and beyond) for the camera
//                             `{ x, y, z, lookX, lookY, lookZ, fov }`: a camera level with it looks at 0.5, looking
//                             up lowers it (y grows), looking down raises it
//   lineY(cam)                the line the mirror is drawn about: the horizon kept between LINE_MIN and LINE_MAX
//                             (a camera looking steeply down has its horizon above the picture: the line stays at
//                             the clamp, and the picture folds over itself there, the land through the land)
//   mirrorSide(x, y, h, roll, aspect)
//                             the mirror line, the horizon `h` at roll 0, turned by `roll` about the centre of
//                             the screen like the true horizon of a rolled camera (the picture is measured
//                             in aspect-corrected units, so a turn is a turn): `{ d, x, y }`, `d` the signed
//                             distance of the point from the line (positive on the lower side, the side that is
//                             drawn as it is), `x, y` the point reflected across it
//   createMirrorHook(S, parts, rich)
//                             `(texture) => node`; `parts` is `{ h, roll, aspect, time, tint }` (uniform nodes);
//                             `rich` adds a ripple that grows away from the line, a fade and a tint to the
//                             reflection and a glint along the line; plain is the reflection and a thin line

const RAD = Math.PI / 180;

/** The mirror line stays on the screen: the horizon of a camera looking steeply down is above the top of the
 * picture, where a mirror would not show, so the line is kept between these. */
export const LINE_MIN = 0.28;
export const LINE_MAX = 0.72;

export const lineY = (cam) => Math.min(LINE_MAX, Math.max(LINE_MIN, horizonY(cam)));

export function horizonY(cam) {
  const run = Math.hypot(cam.lookX - cam.x, cam.lookZ - cam.z);
  const rise = cam.lookY - cam.y;
  return 0.5 + (rise / Math.max(run, 1e-6)) / (2 * Math.tan((cam.fov * RAD) / 2));
}


export function mirrorSide(x, y, h, roll, aspect, into = { d: 0, x: 0, y: 0 }) {
  const px = (x - 0.5) * aspect;
  const py = y - 0.5;
  const nx = -Math.sin(roll);
  const ny = Math.cos(roll);
  const d = px * nx + py * ny - (h - 0.5);
  into.d = d;
  into.x = (px - 2 * d * nx) / aspect + 0.5;
  into.y = py - 2 * d * ny + 0.5;
  return into;
}

export function createMirrorHook(S, parts, rich) {
  const {
    vec2, vec3, vec4, float, mix, sin, cos, exp, abs, step, clamp, screenUV,
  } = S;
  const { h, roll, aspect, time, tint } = parts;
  return (tex) => {
    const uv = screenUV;
    const px = uv.x.sub(0.5).mul(aspect);
    const py = uv.y.sub(0.5);
    const n = vec2(sin(roll).negate(), cos(roll));
    const d = px.mul(n.x).add(py.mul(n.y)).sub(h.sub(0.5));
    const rx = px.sub(d.mul(2).mul(n.x));
    const ry = py.sub(d.mul(2).mul(n.y));
    let ruv = vec2(rx.div(aspect).add(0.5), ry.add(0.5));
    const above = step(d, 0);
    if (rich) {
      const away = clamp(d.negate().mul(2.2), 0, 1);
      ruv = ruv.add(vec2(sin(d.mul(70).add(time.mul(1.6))).mul(0.0045), 0).mul(away));
    }
    const at = mix(uv, clamp(ruv, 0.001, 0.999), above);
    let colour = tex.sample(at).rgb;
    if (rich) {
      const fade = float(1).sub(clamp(d.negate().mul(1.1), 0, 1).mul(0.45));
      colour = mix(colour, colour.mul(tint).mul(1.25), above.mul(0.55)).mul(mix(float(1), fade, above));
    } else {
      colour = colour.mul(mix(float(1), float(0.9), above));
    }
    const line = exp(abs(d).mul(rich ? -70 : -140)).mul(rich ? 0.5 : 0.25);
    return vec4(colour.add(vec3(tint).mul(line)), 1);
  };
}

