/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Signal's inline ask (the core's form for a name and question that asks once) in Signal's classes
// and its shelf's words, and what the shelf's presets ask, the DAC's and the computer's. The shelf is
// long, so an ask is brought into view (clear of the Now playing bar, by its scroll margin).

import { createPresetAsks, dressAsk } from '../../core/preset-asks.js';
import { openList } from './lists.js';
import { SHELF } from './words.js';

export { closeAsk } from '../../core/inline-ask.js';

export const { askForm, askQuestion } = dressAsk({
  classes: {
    box: 'sg-askbox', form: 'sg-form', input: 'sg-input', button: 'sg-btn sg-pill', set: 'sg-set',
    question: 'sg-question', danger: 'danger',
  },
  words: SHELF,
  scroll: true,
});

/** The asks of the shelf `shelf`, which open in the section their word is in (its holds are `keep`,
 * `release()` gives one back once the press that closed a list is over) until `signal` aborts. */
export const shelfAsks = ({
  shelf, keep, release, signal,
}) => createPresetAsks({
  look: { askForm, askQuestion, openList },
  words: SHELF,
  keep,
  signal,
  within: (el) => el?.closest('.sg-box2')?.querySelector('.sg-ask') ?? shelf.querySelector('.sg-ask'),
  asked: () => keep.dropLater(),
  listed: release,
});
