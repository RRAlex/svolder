/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ground as a world shows it, for the camera, the beacons and the hero: a world that draws the land at another height than it has tells the land's
// mirror of it while its visit lasts. Pure.
//
//   createStance(heightOf)   -> `{ take(mirror, relief), ease(k), drop() }`: `heightOf(h, relief, k)` is what the world makes of the land's height `h` when
//                            it has come in by `k` (0 to 1, `ease`); `drop` leaves the mirror as it was

export function createStance(heightOf) {
  let mirror = null;
  let was = null;
  let shown = null;
  let ranked = null;
  let come = 1;
  const self = {
    take(of, relief) {
      come = 1;
      if (!of) return;
      const land = of.height;
      mirror = of;
      was = land;
      shown = (x, z, oct) => heightOf(land(x, z, oct), relief, come);
      // the beacons choose their places by the settled ground, so they keep them while the ground eases
      ranked = (x, z, oct) => heightOf(land(x, z, oct), relief, 1);
      mirror.height = shown;
      mirror.rankHeight = ranked;
      mirror.groundEase = 1;
    },
    ease(k) {
      come = k;
      if (mirror) mirror.groundEase = k;
    },
    drop() {
      if (!mirror) return;
      if (mirror.height === shown) mirror.height = was;
      if (mirror.rankHeight === ranked) mirror.rankHeight = null;
      mirror.groundEase = 1;
      mirror = null;
      was = null;
      shown = null;
      ranked = null;
    },
  };
  return self;
}
