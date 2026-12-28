/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Paper's inline ask (the core's form for a name and question that asks once), drawn as ruled lines
// and words (`p-` classes, a middle dot between the two words) with Paper's words, and what a
// section's presets ask, the device's and the computer's.

import { createPresetAsks, dressAsk } from '../../core/preset-asks.js';
import { openList } from './lists.js';
import { WORDS } from './words.js';

export { closeAsk } from '../../core/inline-ask.js';

const { askForm, askQuestion } = dressAsk({
  classes: {
    box: 'p-askbox', form: 'p-form', input: 'p-input', button: 'p-w', question: 'p-question',
  },
  words: WORDS,
  between: ' &middot; ',
});

/** The asks of the section `box` (its holds are `keep`) until `signal` aborts, with `edit` beside
 * them. */
export function sectionAsks({ box, keep, signal }) {
  const release = () => keep.release();
  const asks = createPresetAsks({
    look: { askForm, askQuestion, openList },
    words: WORDS,
    keep,
    signal,
    within: () => box.querySelector('.p-ask'),
    asked: release,
    listed: release,
  });
  return {
    ...asks,
    /** The list of what can be done to the person's own presets among `rows`: each renamed
     * (`rename(from, text)`) or deleted (`remove(from)`), after a form or a question. */
    edit(opener, rows, { rename, remove }) {
      const options = (rows ?? []).filter((r) => !r.built_in).flatMap((r) => [
        { value: `rename:${r.name}`, text: WORDS.rename(r.name), on: false },
        { value: `delete:${r.name}`, text: WORDS.remove(r.name), on: false },
      ]);
      asks.pick(opener, WORDS.editList, options, (value) => {
        const [kind, ...rest] = value.split(':');
        const from = rest.join(':');
        if (kind === 'rename') asks.rename(opener, from, (text) => rename(from, text));
        else asks.remove(opener, from, () => remove(from));
      });
    },
  };
}
