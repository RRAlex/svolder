/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The crystal's shading, as one function of nodes: a faceted body that bends the background through itself (the
// refracted view ray reads the sky and the fog's colour, a hair apart for each channel, so the facets' edges split the
// light; or, where the caller hands in the frame copy, the picture behind it, bent the same way), reflects the sky at
// grazing angles, carries a glint of the sun, and lets single facets catch light on a beat. Every facet draws its own
// look: a hash of the facet's normal picks its depth of tone and whether it is a facet that glints. Pure nodes: the caller
// owns the geometry, the fog and the colour finish, and adds fog and the scene's last step to the colour returned.
//
//   crystalShade(ctx, opts)   the colour (vec3 node, linear, before fog) of a crystal's fragment
//     opts.pos      vec3 node   the fragment's world position
//     opts.normal   vec3 node   the facet's unit normal, turned to face the viewer (a flat one: ./lib.js `faceNormal`)
//     opts.view     vec3 node   the unit direction from the camera to the fragment
//     opts.tint     vec3 node   the light's colour (a palette role: the crystal holds no colour of its own)
//     opts.glow     float node  the inner light, 0 to 2 or so (a member's own level: the kick swells it)
//     opts.glint    float node  the beat's glints, 0 to 1 (a hat event's decay; 0 when nothing has hit)
//     opts.seed     float node  a number of the instance, so two crystals do not share their facets' picks (default 0)
//     opts.sh       the shading of the sky layer (`ctx.shading` when the layer has made it)
//     opts.seen     optional `(bend: vec2 node) => vec3 node`: the frame copy read at the screen position bent by `bend`
//                   (screenUV units, y down; `crystalBend` makes it); without it the refraction reads the sky's colour along the bent ray
//     opts.axis     optional vec3 node   the crystal's own axis (unit, default up) the fine bands run along
//     opts.detail   optional float node  0 to 1, how much of the fine banding resolves at this pixel (`crystalDetail`; default
//                   made here, which takes screen derivatives: a caller that shades inside a branch makes it outside and hands it in)
//   crystalBend(ctx, normal)  the screen offset (vec2 node) the refraction of the facet `normal` (world) bends the picture behind by
//   crystalDetail(ctx, pos, axis)   the share (float node, 0 to 1) of the fine banding that a pixel can resolve

/** The relative index of the glass for the red, green and blue rays: the split of a facet's edge. */
const ETA = Object.freeze([1 / 1.5, 1 / 1.56, 1 / 1.62]);

/** The share of a facet in 1 that is of the glinting kind (hashes above `1 - GLINT_SHARE`). */
export const GLINT_SHARE = 0.38;

/** The banding's rate along the crystal's axis, radians per unit. */
const BAND_RATE = 34;

/** The screen offset of the picture seen through a facet of world normal `normal`: the normal turned into view space (the
 * offset follows the screen, not the world's axes), up on screen where the facet faces up. */
export function crystalBend(ctx, normal) {
  const { vec2, vec4 } = ctx.S;
  const nv = ctx.S.cameraViewMatrix.mul(vec4(normal, 0)).xyz;
  return vec2(nv.x.mul(0.045), nv.y.negate().mul(0.045));
}

/** How much of the fine banding a pixel resolves: 1 while a band is wider than about 1.5 pixels, 0 once it is under a pixel
 * (where the unfiltered bands would crawl). Takes screen derivatives, so it is made outside any branch. */
export function crystalDetail(ctx, pos, axis = null) {
  const { S } = ctx;
  const ph = pos.y.mul(BAND_RATE);
  const along = axis ? S.dot(pos, axis).mul(BAND_RATE) : ph;
  const w = S.abs(S.dFdx(along)).add(S.abs(S.dFdy(along)));
  return S.float(1).sub(S.smoothstep(0.6, 1.6, w));
}

export function crystalShade(ctx, opts) {
  const { S, lib } = ctx;
  const sh = opts.sh ?? ctx.shading;
  const {
    float, vec3, mix, dot, max, pow, floor, sin, abs, clamp, reflect, smoothstep,
  } = S;
  const n = opts.normal;
  const vd = opts.view;
  const tint = opts.tint;
  const seed = opts.seed ?? float(0);
  const glow = opts.glow ?? float(0.5);
  const glint = opts.glint ?? float(0);
  // a facet is a plane: its normal rounded to a coarse grid names it (the same on every pixel of it)
  const facet = lib.h13(floor(n.mul(3.5).add(0.5)).add(seed.mul(7.31)));
  const cosi = clamp(dot(n, vd.negate()), 0, 1);
  const fr = pow(float(1).sub(cosi), 3);
  // the ray through the glass: bent by each channel's own index, so the facets' edges split into colour
  const bent = (eta) => {
    const k = float(1).sub(float(eta * eta).mul(float(1).sub(cosi.mul(cosi))));
    return vd.mul(eta).add(n.mul(cosi.mul(eta).sub(max(k, 0).sqrt())));
  };
  let inside;
  if (opts.seen) {
    inside = opts.seen(crystalBend(ctx, n));
  } else {
    const dr = bent(ETA[0]);
    const dg = bent(ETA[1]);
    const db = bent(ETA[2]);
    inside = vec3(sh.skyBase(dr).x, sh.skyBase(dg).y, sh.skyBase(db).z);
  }
  // the depth of a facet's tone, a fine banding along the crystal's growth, and the facet's own tint
  const depth = facet.mul(0.8).add(0.2);
  const axis = opts.axis ?? null;
  const height = axis ? S.dot(opts.pos, axis) : opts.pos.y;
  const band = sin(height.mul(BAND_RATE).add(facet.mul(9))).mul(0.5).add(0.5);
  // the bands fade to their mean (0.9125) where a pixel cannot resolve them
  const detail = opts.detail ?? crystalDetail(ctx, opts.pos, axis);
  const fine = mix(float(0.9125), mix(float(0.86), float(1), band.mul(band)), detail);
  let col = inside.mul(tint.mul(0.3).add(0.525)).mul(depth).mul(fine);
  // the light caught inside: the ray that leaves toward the sun lights the facet's core, and the member's own light (strongest
  // looking straight in, swelling with its level) colours it from within
  const core = pow(max(dot(bent(ETA[1]), sh.env.sunDir), 0), 5);
  col = col.add(sh.env.sunC.mul(sh.env.sunI).mul(core).mul(depth).mul(0.7));
  col = col.add(tint.mul(glow).mul(float(0.05).add(cosi.mul(0.16))).mul(fine));
  // the sky on the surface at grazing angles, and the sun's glint on the facets turned to it
  const rv = reflect(vd, n);
  col = col.add(sh.skyBase(rv).mul(fr).mul(1.1));
  col = col.add(sh.env.sunC.mul(sh.env.sunI).mul(pow(max(dot(rv, sh.env.sunDir), 0), 28)).mul(0.9));
  // the beat's glints: only the glinting facets, each at its own moment so they do not blink together
  const kind = smoothstep(1 - GLINT_SHARE, 1, facet);
  const own = clamp(glint.mul(1.6).sub(facet.mul(0.6)), 0, 1);
  const spark = kind.mul(own).mul(abs(sin(facet.mul(40))).mul(0.4).add(0.6));
  col = col.add(mix(tint, vec3(1, 1, 1), 0.55).mul(spark).mul(float(1.8).add(fr.mul(1.5))));
  return col;
}
