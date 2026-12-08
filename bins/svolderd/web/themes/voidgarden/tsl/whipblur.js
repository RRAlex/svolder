/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The camera moves' blur in TSL: the whip's smear along the turn and the race's streaks out of the vanishing point. One pass
// of its own, a full-screen quad added over what the post chain left on the canvas (layers/whipblur.js): the smear is light
// added to the finished picture, so blacks stay black and the chain's vignette, bloom and lenses stay under it. It reads the
// scene pass's copy the chain keeps (this frame's scene, before the grade), toned the way the composite tones it and dimmed at
// the corners, so nothing of it is in the post composite or any stage.
//
// Screen-space maths: `screenUV` is y down on both backends (0 at the top); the whip smears along x, the race along the line
// from a pixel to `centre` (the screen's middle).
//
//   WHIP, RACE                 the numbers: the smear's length (a share of the screen's width) and the strongest light added
//   blurOf(whip, race, out)    pure: `out.kind` (0 the whip, 1 the race, -1 none), `out.amount` (0 to 1) and `out.dir` (the
//                              whip's side, -1 or 1) from the rig's `u.whip` (signed, 1 at the turn's start) and `u.race`
//                              (the race's charge, 0 to 1); the whip wins while it turns
//   createBlurMaterial(parts)  `{ material, uniforms }`: `parts` are `T`, `S`, `prev` (a texture), `exposure` (a uniform node);
//                              `uniforms` carries `kind`, `amount`, `dir` and `centre`

export const WHIP = Object.freeze({ length: 0.24, cover: 0.6, floor: 0.02 });
export const RACE = Object.freeze({ length: 0.22, cover: 0.5, inner: 0.1, outer: 0.7, floor: 0.02 });
const TAPS = 12;

export function blurOf(whip, race, out) {
  const w = Math.abs(whip);
  if (w > WHIP.floor) {
    out.kind = 0;
    out.amount = Math.min(1, w);
    out.dir = whip < 0 ? -1 : 1;
  } else if (race > RACE.floor) {
    out.kind = 1;
    out.amount = Math.min(1, race);
    out.dir = 1;
  } else {
    out.kind = -1;
    out.amount = 0;
    out.dir = 1;
  }
  return out;
}

export function createBlurMaterial({
  T, S, prev, exposure,
}) {
  const {
    vec2, vec3, vec4, float, uniform, screenUV, clamp, smoothstep, mix, length, pow,
  } = S;
  const kind = uniform(-1);
  const amount = uniform(0);
  const dir = uniform(1);
  const centre = uniform(new T.Vector2(0.5, 0.5));
  const asp = uniform(new T.Vector2(1.6, 1));
  const isRace = clamp(kind, float(0), float(1));
  const toCentre = centre.sub(screenUV);
  let sum = vec3(0);
  // each pixel offsets its taps by a hash of one tap spacing (interleaved gradient noise), so the smear is a blur and not copies
  const jitter = S.fract(S.mul(52.9829189, S.fract(S.dot(S.screenCoordinate.xy, vec2(0.06711056, 0.00583715)))));
  for (let i = 0; i < TAPS; i++) {
    const t = jitter.add(i).div(TAPS);
    const whipAt = vec2(dir.mul(amount).mul(WHIP.length).mul(t.sub(0.3)), 0);
    const raceAt = toCentre.mul(amount.mul(RACE.length).mul(t));
    sum = sum.add(S.texture(prev, screenUV.add(mix(whipAt, raceAt, isRace))).level(0).rgb);
  }
  const c = sum.div(TAPS).mul(exposure);
  const toned = S.clamp(c.mul(c.mul(2.51).add(0.03)).div(c.mul(c.mul(2.43).add(0.59)).add(0.14)), 0, 1);
  const vignette = S.clamp(float(1).sub(length(toCentre.mul(asp)).mul(0.9)), 0.25, 1);
  const rgb = pow(toned, vec3(0.4545)).mul(vignette);
  const edge = smoothstep(RACE.inner, RACE.outer, length(toCentre.mul(asp)));
  const alpha = mix(amount.mul(WHIP.cover), amount.mul(RACE.cover).mul(edge), isRace);
  const material = new T.NodeMaterial();
  material.fragmentNode = vec4(rgb, clamp(alpha, float(0), float(1)));
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  return {
    material, uniforms: { kind, amount, dir, centre, asp },
  };
}
