/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Where a visit's crystals come from: about one visit in three holds any, and then from one source only. Pure: the answer is
// the seed's and the world's, so every layer of a scene agrees on it without asking the others. A layer that is not the source
// draws what else it has in the crystals' place: stone pillars, the music's choice of stone or metal among the song's pieces,
// another surface on a tunnel's wall. The cave is the one place left as it is: its crystals are its lamps.
//
//   CRYSTALS                       the share of visits that hold crystals, the ground's (which also has its crystal groves and
//                                  crystal land, about one world in eight), and a tunnel's share of them that is its walls'
//   crystalSource(seed, kind, pillars)
//                                  -> 'beacons' (the crystal pillars; `pillars`: the world draws pillars), 'arc' (the song's
//                                  crystals), 'walls' (the tunnel's geode), 'own' (the cave, whose banks have crystals), or null
//   growsCrystals(terrain, z)      whether the land at depth `z` is the crystal land or grows the crystal groves

import { hashStr, mulberry } from './rng.js';

export const CRYSTALS = Object.freeze({ share: 1 / 3, ground: 0.25, walls: 0.5 });

/** The flora row of the crystal groves (layers/flora-kinds.js). */
const GROVE = 5;

/** The last seed's two draws (the tunnel's wall asks every frame). */
const kept = { seed: null, u: 0, v: 0 };

export function crystalSource(seed, kind, pillars = false) {
  if (seed !== kept.seed) {
    const r = mulberry(hashStr(`crystals:${seed}`));
    Object.assign(kept, { seed, u: r(), v: r() });
  }
  if (kind === 'cave') return 'own';
  if (kept.u >= (kind === 'ground' ? CRYSTALS.ground : CRYSTALS.share)) return null;
  if (kind === 'tunnel') return kept.v < CRYSTALS.walls ? 'walls' : 'arc';
  return pillars ? 'beacons' : 'arc';
}

export function growsCrystals(terrain, z) {
  const at = terrain?.blendAt?.(z);
  return at ? [at.A, at.B].some((e) => e.flora === GROVE || e.landName === 'crystal') : false;
}
