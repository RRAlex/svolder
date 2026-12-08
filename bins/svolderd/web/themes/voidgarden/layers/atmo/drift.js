/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the weather atmospheres (snow.js, ash.js, sandstorm.js) share: grading the sky's and the land's light toward a
// tint at the same brightness, the visit's seeded numbers, the Motion level, and freeing a module's objects (at once
// for a live one, handed back for one made ahead).
//
//   tintTo(c, tint, a, boost, floor)
//                               take the colour `c` `a` of the way to `tint` (`[r, g, b]`, any brightness) at the
//                               brightness `c` has now times `boost`, but at least `floor` (a night's dark colour is
//                               lifted to it, scaled by `a`)
//   gradeColours(env, rows, k)  `tintTo` for each row `[name, tint, amount, boost, floor]` of the sky's colours `env`,
//                               scaled by the roll-in `k`
//   fogTo(env, tint, k)         the fog's tint (unit brightness) `k` of the way to `tint`
//   luma(c)                     the brightness of a colour
//   seedNumber(name, seed)      the small number a field's lattice is moved by for the visit `seed` of `name`
//   windOf(name, seed, speed, spread)
//                               the visit's wind `[x, z]` in units a second: sideways (along x), its sign and a
//                               small slant from the seed
//   countOf(ctx, full, light)   how many particles: `light` on the WebGL2 tier, else `full`
//   release(atmo, meshes)       take `meshes` out of the group and free them: at once, or into `atmo.held` for the
//                               world runtime to free once the compile that reads them has settled

import { hashStr, mulberry } from '../../rng.js';

export const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

export function tintTo(c, tint, a, boost = 1, floor = 0) {
  if (!(a > 0)) return;
  const want = 0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2];
  const f = Math.max(luma(c) * boost, floor * a) / want;
  c.r += (tint[0] * f - c.r) * a;
  c.g += (tint[1] * f - c.g) * a;
  c.b += (tint[2] * f - c.b) * a;
}

export function gradeColours(env, rows, k) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    tintTo(env[row[0]].value, row[1], row[2] * k, row[3] ?? 1, row[4] ?? 0);
  }
}

export const seedNumber = (name, seed) => (hashStr(`${name}:${seed}`) % 4096) / 64;

export function windOf(name, seed, speed, spread = 0.3) {
  const rng = mulberry(hashStr(`wind:${name}:${seed}`));
  const sign = rng() < 0.5 ? -1 : 1;
  return [sign * speed * (0.85 + rng() * 0.3), (rng() - 0.5) * 2 * speed * spread];
}

export function fogTo(env, tint, k) {
  const c = env.fogT.value;
  c.r += (tint[0] - c.r) * k;
  c.g += (tint[1] - c.g) * k;
  c.b += (tint[2] - c.b) * k;
}

export const countOf = (ctx, full, light) => (ctx.gpu?.tier === 'webgl2' ? light : full);

export function release(atmo, meshes) {
  // a build made ahead (`atmo.held`) hands its frees to the world runtime, which defers them until the compile that
  // reads them has settled; freeing a render object at once frees the programs in flight
  const held = atmo.held ?? null;
  for (const mesh of meshes) {
    if (!mesh) continue;
    atmo.root.remove(mesh);
    if (held) held.push(mesh.geometry, mesh.material, mesh);
    else {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose?.();
    }
  }
}
