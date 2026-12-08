/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The veils' names and the seeded pick of a section's veil (layers/veil.js draws them). A veil is a soft film laid
// over the finished picture (grain, light leaks, scanlines, dirt on the lens, coloured corners): about one section in
// three shows one, one at a time, held for the whole section. It is seeded scene content, so the pick is a pure
// function of the seed and the section's number and nothing live (the VJ, the clock, the music) enters it. Pure: no
// DOM, no clock, seeded hashes only.
//
//   VEILS                          the names, in order
//   SHARE                          the share of sections that show a veil
//   veilSeed(seed, section)        -> a number in [0, 1) for the section: the veil's own seed (where its marks sit)
//   pickVeil(seed, section, avail = VEILS)
//                                  -> a name | null: the veil of the section numbered `section` of the track `seed`;
//                                  `avail` the names that have a body (the pick is made among them)

import { hashStr, mulberry } from '../rng.js';

export const VEILS = Object.freeze(['grain', 'leaks', 'scanlines', 'dirt', 'corners']);

/** The share of sections that show a veil. */
export const SHARE = 1 / 3;

const unit = (text) => mulberry(hashStr(text))();

export function pickVeil(seed, section, avail = VEILS) {
  if (avail.length === 0) return null;
  if (unit(`veil:show:${seed}:${section}`) >= SHARE) return null;
  return avail[Math.min(avail.length - 1, Math.floor(unit(`veil:pick:${seed}:${section}`) * avail.length))];
}

/** A number in [0, 1) for the section numbered `section` of the track `seed`: the veil's own seed (where its marks sit). */
export const veilSeed = (seed, section) => unit(`veil:seed:${seed}:${section}`);
