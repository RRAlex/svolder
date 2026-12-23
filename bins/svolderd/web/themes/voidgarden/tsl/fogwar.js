/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The fog of war's shader half (layers/fogwar.js owns the spots). Two parts:
//  - the blur: the scene, smoothed in two passes of its own at a quarter of the frame (a horizontal one that also takes the scene
//    down to that size, then a vertical one). They draw only while the fog shows, so a picture at rest pays nothing for them;
//  - the colour step, inside the hit stage's colour step while the `blackout` moment shows: the picture becomes the blurred copy of
//    the scene through the chain's display curve, drained of colour, washed in the palette and dimmed, and the openings (the spots,
//    one texture) and the drop's lift open windows back onto the real picture, with a faint halo just outside each spot and a bright
//    glint at the middle of a hat sparkle. The one texture sample and the blur's one are all the composite reads for it.
//
//   FOG_LOOK                the look's numbers (tunable)
//   createFogShader(parts)  `{ look, blurK, passes, color(c, q, strength, maskTex) }` or null where the backend has no shader nodes
//                           (a node harness) or the chain gave no `parts.pass`: `look` a vec4 uniform `(dim, tint, halo, lift)`
//                           (the moment's look and the drop's lift; layers/fogwar.js), `blurK` the blur's size factor, `passes` the
//                           two blur passes (they draw while `autoUpdate` is true), `color` returns the picture `c` (display-referred,
//                           vignetted) under the fog at `strength`; `maskTex` the openings (layers/fogwar.js `rasterize`: red the
//                           reveal, green the halo, blue the glint, sampled at the screen's own y down)

export const FOG_LOOK = Object.freeze({
  desat: 0.72, // the blurred copy's colour drained toward grey (the palette's wash is laid on after)
  blurStep: 0.008, // the blur's tap spacing, screen heights (a gaussian of about 0.018 sigma over 9 taps)
  blurSigma: 2.2, // that gaussian's sigma, in tap spacings
  blurTaps: 4, // taps each side of the centre
  halo: 0.12, // the halo's strength
  glint: 0.45, // a hat sparkle's glint, a share of white
});

export function createFogShader(parts) {
  const { S, T, u, uniforms } = parts;
  if (!S.dot || !S.cos || !S.uniform || !S.texture || !T?.Vector4 || !parts.pass) return null;
  const {
    vec2, vec3, vec4, mix, max, clamp, dot, uniform, uv,
  } = S;
  const look = uniform(new T.Vector4(0.4, 0.8, 0.5, 0));
  const blurK = uniform(1);
  const luma = vec3(0.2126, 0.7152, 0.0722);
  const taps = FOG_LOOK.blurTaps;
  const weights = [];
  let total = 0;
  for (let i = -taps; i <= taps; i++) {
    const w = Math.exp(-0.5 * (i / FOG_LOOK.blurSigma) ** 2);
    weights.push(w);
    total += w;
  }
  const at = (tex, p) => tex.sample(p).level(0);
  // the blur's tap spacing: along y a share of the height, along x the same on the screen
  const stepOf = () => {
    const r = blurK.mul(FOG_LOOK.blurStep);
    return { x: r.mul(uniforms.res.y).div(uniforms.res.x), y: r };
  };
  // pass 1: each tap is the mean of a 4 x 4 block of the scene (four taps of the bilinear filter), so the quarter size
  // loses no bright point between the taps
  const across = parts.pass.shared(S.Fn(() => {
    const p = uv();
    const s = stepOf();
    const tx = vec2(1).div(uniforms.res);
    const sum = vec3(0).toVar();
    for (let i = -taps; i <= taps; i++) {
      const c = vec2(p.x.add(s.x.mul(i)), p.y);
      const block = at(parts.sceneTex, c.add(tx.mul(vec2(-1, -1)))).rgb
        .add(at(parts.sceneTex, c.add(tx.mul(vec2(1, -1)))).rgb)
        .add(at(parts.sceneTex, c.add(tx.mul(vec2(-1, 1)))).rgb)
        .add(at(parts.sceneTex, c.add(tx)).rgb);
      sum.addAssign(block.mul(0.25 * weights[i + taps] / total));
    }
    return vec4(sum, 1);
  })(), 0.25);
  const down = parts.pass.shared(S.Fn(() => {
    const p = uv();
    const s = stepOf();
    const sum = vec3(0).toVar();
    for (let i = -taps; i <= taps; i++) {
      sum.addAssign(at(across, vec2(p.x, p.y.add(s.y.mul(i)))).rgb.mul(weights[i + taps] / total));
    }
    return vec4(sum, 1);
  })(), 0.25);
  const passes = [across, down];
  for (const pass of passes) parts.pass.once(pass);

  return {
    look,
    blurK,
    passes,
    color(c, q, strength, maskTex) {
      const seen = parts.display(at(down, q).rgb, uniforms.exposure);
      const grey = mix(seen, vec3(dot(seen, luma)), FOG_LOOK.desat);
      // the palette's wash: the colour the grade gives the shadows, drawn from the palette's second colour
      const wash = clamp(u.colB.div(max(dot(u.colB, luma), 0.05)), 0, 2.5);
      const dark = grey.mul(mix(vec3(1), wash, look.y)).mul(look.x);
      const open = S.texture(maskTex, q);
      const hue = mix(u.colAccent, mix(u.colA, vec3(1), 0.4), look.z);
      const fogged = dark.add(hue.mul(open.g.mul(FOG_LOOK.halo)));
      const reveal = max(open.r, look.w);
      const glint = mix(vec3(1), u.colAccent, 0.35).mul(open.b.mul(FOG_LOOK.glint));
      return mix(c, mix(fogged, c, reveal).add(glint), strength);
    },
  };
}
