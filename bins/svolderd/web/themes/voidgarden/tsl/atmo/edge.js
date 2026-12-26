/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Analytic edges for thin procedural features. A feature narrower than a pixel flickers as it moves and a hard step
// shows as a staircase; these helpers give every edge a ramp one pixel wide (the screen-space derivative `fwidth`, or a
// footprint the caller knows) and keep a thin line at least `MIN_PX` pixels wide, dimming it by the share it lost so
// its light is the one the unwidened line gave. The module is handed the TSL namespace `S`, so evaluating it touches no GPU.
//
//   MIN_PX                          the narrowest a line is drawn, in pixels
//   STRETCH                         { gain, from, to }: a rain streak is up to `1 + gain` times longer as its speed on the
//                                   screen goes from `from` to `to` screen heights a second
//   pixelSize(S, viewZ)             -> world units one pixel spans at the view depth `viewZ` (a positive distance)
//   widen(S, width, px)             -> { width, keep }: `width` raised to `MIN_PX` pixels, and the share of its light kept
//   aaStep(S, edge, x, fw)          -> 1 where `x >= edge`, 0 below, with a ramp `fw` wide (`fw` defaults to `fwidth(x)`)
//   aaBelow(S, edge, x, fw)         -> 1 where `x <= edge`: the other side of `aaStep`
//   lineCover(S, d, half, fw)       -> a line `half` either side of the point where `d` is 0, `d` the distance to it,
//                                      `fw` the distance one pixel spans: the box-filtered coverage, 0 to 1, with the
//                                      light of the unwidened line (a sum across of `2 * half / fw` whatever its offset)
//   rampEdge(S, d, mid, half, fw)   -> smoothstep of a distance field `d` across `mid`, the ramp at least 1.5 `fw` wide
//   wrapWidth(S, t, n)              -> `fwidth` of an angle-like `t` that wraps at +-`n` / 2, without the spike at the wrap
//   streakLine(S, half, px, bell)   -> { quad, shape }: a streak's quad width (world units) and the per-vertex shape
//   lineLight(S, shape, u, bell)    -> the light across a streak at `u` (0 to 1 across its quad), from its `shape`
//   streakTail(S, along, stretch)   -> the rain's colour fade along a streak (1 at the head, `1 - TAIL` from `1 / stretch` on)
//   streakAlong(S, along)           -> the head's rise and the tail's fall of a streak, `along` 0 at the head to 1 at the tail
//   screenSpeed(S, pv, vv, f, aspect) -> the speed on the screen, in screen heights a second, of a point at the view-space
//                                      position `pv` moving at `vv` for a projection scale `f` (x, y) and screen `aspect`
//   stretchOf(S, speed)             -> the factor a streak is lengthened by at that screen speed
//   rainStretch(S, head, speed, slant) -> that factor for a rain drop's head, from the fall's velocity and the camera

/** The narrowest a thin line is drawn, in pixels. */
export const MIN_PX = 1.5;

/** The motion stretch of a rain streak: up to `1 + gain` times its length between `from` and `to` screen heights a second. */
export const STRETCH = Object.freeze({ gain: 0.4, from: 0.5, to: 4 });

/** The head's rise over the first `HEAD` of a streak and the tail's fall over its last `TAIL`. */
export const ENDS = Object.freeze({ head: 0.04, tail: 0.12 });

/** World units one pixel spans at a view depth (`viewZ` > 0) for the camera's projection and the target's height in pixels. */
export const pixelSize = (S, viewZ) => viewZ.mul(2).div(S.cameraProjectionMatrix.element(1).y.mul(S.screenSize.y));

/** `width` raised to `MIN_PX` pixels (`px` one pixel's size): the width to draw and the share of its light it keeps. */
export function widen(S, width, px) {
  const wide = S.max(width, px.mul(MIN_PX));
  return { width: wide, keep: width.div(wide) };
}

/** 1 where `x >= edge`, 0 below, the ramp `fw` wide across the edge. */
export function aaStep(S, edge, x, fw = null) {
  const w = S.max(fw ?? S.fwidth(x), 1e-5);
  return S.clamp(x.sub(edge).div(w).add(0.5), 0, 1);
}

/** 1 where `x <= edge`, 0 above. */
export const aaBelow = (S, edge, x, fw = null) => S.float(1).sub(aaStep(S, edge, x, fw));

/** A line of half width `half` about the place `d` is 0: the box-filtered coverage of a pixel `fw` wide, the line drawn at
 * least `MIN_PX` pixels wide and dimmed by what it lost. */
export function lineCover(S, d, half, fw) {
  const { width, keep } = widen(S, half.mul(2), fw);
  const cover = S.clamp(width.mul(0.5).sub(S.abs(d)).div(S.max(fw, 1e-5)).add(0.5), 0, 1);
  return cover.mul(keep);
}

/** `smoothstep` of a distance field `d` across `mid`, the ramp `half` either side or, where the field's slope asks for more,
 * 0.75 `fw` (so its whole width is at least a pixel and a half of the field's change). */
export const rampEdge = (S, d, mid, half, fw) => {
  const h = S.max(half, fw.mul(0.75));
  return S.smoothstep(mid.sub(h), mid.add(h), d);
};

/** `fwidth` of `t` where `t` wraps at +-`n` / 2 (an angle): the smaller of its own and that of its fraction, each of which
 * is smooth where the other jumps. */
export const wrapWidth = (S, t, n) => S.min(S.fwidth(t), S.fwidth(S.fract(t.div(n))).mul(n));

/** The geometry of a streak line from the half width `half` (world units) of the unwidened one at one pixel's size `px`:
 * `bell` 0 is a flat line (box-filtered edges, half width at least `MIN_PX / 2` pixels), 1 a bell that falls from its peak
 * to nothing at `half` (at least `MIN_PX` pixels, so its width at half the peak is at least 1.5). The quad is the line plus a
 * pixel either side; `shape` (x: the half width, y: the quad, z: one pixel's size, all world units) goes to the fragment as a
 * varying, which divides by the fragment's own pixel size. An end behind the camera has a negative pixel's size: it stays so in
 * `shape` (linear along the line, so right in front of the camera), and the quad there is the line's own width. */
export function streakLine(S, half, px, bell) {
  const ahead = S.max(px, 0);
  const quad = S.max(half, ahead.mul(bell ? MIN_PX : MIN_PX * 0.5)).add(ahead).mul(2);
  return { quad, shape: S.varying(S.vec3(half, quad, px), 'lineShape') };
}

/** The light across a streak: `u` 0 to 1 across its quad, `shape` from `streakLine`. The pixel's size is the fragment's own
 * (world units, linear along the streak, so it interpolates exactly even where the two ends lie at different depths); the
 * sum across is the unwidened line's whatever the sub-pixel position. */
export function lineLight(S, shape, u, bell) {
  const base = shape.x.div(shape.z);
  const h = S.max(base, bell ? MIN_PX : MIN_PX * 0.5);
  const x = S.abs(u.sub(0.5).mul(shape.y).div(shape.z));
  const prof = bell ? S.float(1).sub(S.smoothstep(0, h, x)) : S.clamp(h.sub(x).add(0.5), 0, 1);
  return prof.mul(base.div(h));
}

/** The head's rise and the tail's fall of a streak, `along` 0 at the head to 1 at the tail. */
export const streakAlong = (S, along) => S.smoothstep(0, ENDS.head, along)
  .mul(S.float(1).sub(S.smoothstep(1 - ENDS.tail, 1, along)));

/** The rain's fade along a streak lengthened by `stretch`: the first `1 / stretch` of it (the length it has with none) fades
 * from 1 to `1 - TAIL` as it always did, the lengthening carries on at that last light: a longer streak does not give more
 * than a faint tail more. */
export const TAIL = 0.85;
export const streakTail = (S, along, stretch) => S.float(1).sub(S.min(along.mul(stretch), 1).mul(TAIL));

/** The soft rain streak: its quad's width in world units (`width` the streak's unwidened width, `at` where it is) and the
 * light 0 to 1 over its quad (`ux` 0 to 1 across it, `along` 0 at the head to 1 at the tail). */
export function streakEdges(S, at, width, along, ux) {
  const px = pixelSize(S, S.cameraViewMatrix.mul(S.vec4(at, 1)).z.negate());
  const line = streakLine(S, width.mul(0.5), px, false);
  return { width: line.quad, cover: lineLight(S, line.shape, ux, false).mul(streakAlong(S, along)) };
}

/** The speed on the screen, in screen heights a second, of a point at view-space `pv` (looking down -z) moving at the
 * view-space velocity `vv`: the derivative of `f * pv.xy / -pv.z`, x scaled by the aspect. */
export function screenSpeed(S, pv, vv, f, aspect) {
  const dist = pv.z.negate();
  const lift = vv.z.div(dist.mul(dist));
  const dx = vv.x.div(dist).add(pv.x.mul(lift)).mul(f.x).mul(aspect);
  const dy = vv.y.div(dist).add(pv.y.mul(lift)).mul(f.y);
  return S.sqrt(dx.mul(dx).add(dy.mul(dy))).mul(0.5);
}

/** The factor a rain streak is lengthened by at a speed on the screen of `speed` screen heights a second. */
export const stretchOf = (S, speed) => S.smoothstep(STRETCH.from, STRETCH.to, speed).mul(STRETCH.gain).add(1);

/** The factor a falling streak's head at the world position `head` is lengthened by: its speed on the screen, from the fall's
 * velocity `(speed * slant, -speed, 0)` in world units a second and the camera that draws it. */
export function rainStretch(S, head, speed, slant) {
  const pv = S.cameraViewMatrix.mul(S.vec4(head, 1));
  const vv = S.cameraViewMatrix.mul(S.vec4(speed * slant, -speed, 0, 0));
  const proj = S.cameraProjectionMatrix;
  const aspect = S.screenSize.x.div(S.screenSize.y);
  return stretchOf(S, screenSpeed(S, pv, vv, { x: proj.element(0).x, y: proj.element(1).y }, aspect));
}
