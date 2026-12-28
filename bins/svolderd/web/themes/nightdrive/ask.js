/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Night drive's inline ask (the core's form for a name and question that asks once) in Night drive's
// classes and its sheet's words, and what the sheet's presets and slots ask. The sheet scrolls inside
// itself, so an ask is brought into view.

import { createPresetAsks, dressAsk } from '../../core/preset-asks.js';
import { openList } from './lists.js';
import { SHEET } from './words.js';

export { closeAsk } from '../../core/inline-ask.js';

const { askForm, askQuestion } = dressAsk({
  classes: {
    box: 'nd-askbox', form: 'nd-form', input: 'nd-input', button: 'nd-btn nd-pill', set: 'nd-set',
    question: 'nd-question', danger: 'danger',
  },
  words: SHEET,
  scroll: true,
});

/** The asks of the sheet (sheet-wire.js: its element `wrap` and its holds), which open in the section
 * their word is in, until `signal` aborts. */
export const sheetAsks = ({ wrap, keep, release }, signal) => createPresetAsks({
  look: { askForm, askQuestion, openList },
  words: SHEET,
  keep,
  signal,
  within: (el) => el?.closest('.nd-sec')?.querySelector('.nd-ask') ?? wrap.querySelector('.nd-ask'),
  asked: () => keep.dropLater(),
  listed: release,
});
