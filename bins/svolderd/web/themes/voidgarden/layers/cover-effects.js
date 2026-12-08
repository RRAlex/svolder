/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover lens's effects and the debug word that forces one (no imports: debug.js reads it).
//
//   COVER_EFFECTS         the three effects, in the order of the shader's numbers: duotone, halftone, tiles
//   COVER_GAP_S           the least time between two offers of the cover lens, seconds
//   coverEffectOf(word)   the effect a `cover-lens:<effect>` word names, or null

export const COVER_EFFECTS = Object.freeze(['duotone', 'halftone', 'tiles']);

/** The least time between two offers, seconds. */
export const COVER_GAP_S = 120;

/** The effect a `cover-lens:<effect>` word names, or null. */
export const coverEffectOf = (word) => {
  const name = typeof word === 'string' && word.startsWith('cover-lens:') ? word.slice(11) : null;
  return COVER_EFFECTS.includes(name) ? name : null;
};
