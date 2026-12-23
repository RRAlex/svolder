/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover lens's effects and the debug word that forces one (no imports: debug.js reads it).
//
//   COVER_EFFECTS         the six effects, in the order of the shader's numbers: duotone, halftone, tiles, tint, kaleido, reflect
//   COVER_GAP_S           the least time between two offers of the cover lens, seconds
//   coverEffectOf(word)   the effect a `cover-lens:<effect>` word names, or null
//   coverCardOf(word)     the effect a `cover-card:<effect>` word names, or null: the review cards' word, which shows the cover on a still
//   GLASS                 the kaleidoscope's strength over the lens's folded picture
//   needsLens(effect)     whether the effect sits in slot 1's lens (tint colours the whole frame, reflect lies in the ground)
//   barsFor(effect, bars) the bars the effect is held for, from the offer's 2 to 4 (tint and reflect are slow: twice as long)

export const COVER_EFFECTS = Object.freeze(['duotone', 'halftone', 'tiles', 'tint', 'kaleido', 'reflect']);

/** The least time between two offers, seconds. */
export const COVER_GAP_S = 120;

/** How much of the kaleidoscope's pieces shows over the folded scene: 0 would be clear glass, 1 the opaque cover. */
export const GLASS = 0.4;

const FRAME_WIDE = Object.freeze(['tint', 'reflect']);

/** Whether the effect (a name) needs a lens to sit in. */
export const needsLens = (effect) => !FRAME_WIDE.includes(effect);

/** The bars an effect is held for: the offer's bars, doubled for the slow ones. */
export const barsFor = (effect, bars) => (FRAME_WIDE.includes(effect) ? bars * 2 : bars);

/** The effect a `cover-card:<effect>` word names, or null (the review cards' stills show the effect fully, its animated numbers from the still's time). */
export const coverCardOf = (word) => {
  const name = typeof word === 'string' && word.startsWith('cover-card:') ? word.slice(11) : null;
  return COVER_EFFECTS.includes(name) ? name : null;
};

/** The effect a `cover-lens:<effect>` word names, or null. */
export const coverEffectOf = (word) => {
  const name = typeof word === 'string' && word.startsWith('cover-lens:') ? word.slice(11) : null;
  return COVER_EFFECTS.includes(name) ? name : null;
};
