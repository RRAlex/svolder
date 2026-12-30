/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What plays in each kind of part of a made-up song: how loud its bass, its middle and its top are, the notes (pitch classes), the drum hits a beat (a hat may
// come twice) and how loud it is in all.
export const SOUNDS = {
  intro: { bass: 0.05, mid: 0.35, top: 0.05, notes: [0, 4, 7], kick: 0, snare: 0, hat: 0, loud: 0.2 },
  verse: { bass: 0.45, mid: 0.4, top: 0.2, notes: [0, 3, 7], kick: 1, snare: 0, hat: 0, loud: 0.42 },
  chorus: { bass: 0.75, mid: 0.6, top: 0.55, notes: [5, 9, 0], kick: 1, snare: 1, hat: 2, loud: 0.72 },
  bridge: { bass: 0.15, mid: 0.7, top: 0.1, notes: [2, 6, 11], kick: 0, snare: 1, hat: 0, loud: 0.4 },
  solo: { bass: 0.5, mid: 0.75, top: 0.35, notes: [1, 4, 8], kick: 1, snare: 1, hat: 0, loud: 0.6 },
};
