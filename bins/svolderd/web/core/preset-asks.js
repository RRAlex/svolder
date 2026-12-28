/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a theme asks around the presets, on its page: a name for a preset saved or renamed, whether to
// delete one, which slot of the device to write over and whether to, and which of the person's own
// presets is meant. The parts are the core's list (list.js) and inline ask (inline-ask.js):
// `dressAsk` and `dressList` give them a theme's classes, words and place once. The writes are the
// caller's: nothing is sent before the form is filled in or the question answered.

import { askForm, askQuestion, listen as listenAsk } from './inline-ask.js';
import { closeOf, listen as listenList, openList } from './list.js';

/** The inline ask in a theme's `look` (`classes`, `words`, `scroll`, `between`): `{ askForm,
 * askQuestion }`, the question's sentence given as `words`. The page's keys reach an ask through
 * its own `listen`. */
export function dressAsk(look) {
  const heard = (ask) => {
    listenAsk(ask);
    return ask;
  };
  return {
    askForm: (options) => heard(askForm({ ...options, ...look })),
    askQuestion: ({ words, ...options }) => heard(askQuestion({ ...options, text: words, ...look })),
  };
}

/** The core's `openList` in a theme's `look` (`classes`, `root`, `place`), hearing the page's keys. */
export const dressList = (look) => (options) => {
  const list = openList({ ...options, ...look });
  listenList(list);
  return list;
};

/** The preset the bands are on: `{ name, edited }`, or `null` when none is on or recalled. The model
 * names the recalled preset after the bands were changed too, then with a status tail that says so. */
export function presetOf(presets) {
  const on = presets?.rows?.find((r) => r.on);
  if (on) return { name: on.name, edited: false };
  const name = presets?.status?.name;
  if (name === null || name === undefined || name === '') return null;
  return { name, edited: /\bedited\b/.test(presets.status.tail ?? '') };
}

/**
 * The asks of one section until `signal` aborts. `look` holds the theme's `askForm`, `askQuestion`
 * and `openList`, `words` its sentences (`askDelete`, `askSlot`, `saveList`), and `within(opener)`
 * finds the place a form or a question opens in when it opens, `opener` being the word on the page
 * then: its section may have been drawn again since the tap, and the word is found by its id
 * (`null` when it is gone). The section is held (`keep`, core/freeze.js) while something is open:
 * `asked()` gives the hold of a form or a question back and `listed()` that of a list.
 */
export function createPresetAsks({
  look, words, keep, within, asked, listed, signal,
}) {
  const place = (opener) => within(opener.isConnected ? opener
    : opener.ownerDocument.getElementById(opener.id));

  const form = (opener, kind, value, submit) => keep.around(() => look.askForm({
    within: place(opener), kind, value, signal, opener, onClose: asked, submit,
  }));

  /** Ask `sentence`; `go()` is called only on the answer `yes`. */
  const question = (opener, sentence, yes, go, onClose = asked) => keep.around(() => look.askQuestion({
    within: place(opener), words: sentence, yes, no: 'keep', signal, opener, onClose, go,
  }));

  /** Open `options` as a list under `opener`; `then` hears the value chosen. */
  function pick(opener, label, options, then) {
    if (closeOf(opener)) return;
    keep.around(() => look.openList({
      opener, label, options, choose: then, signal, onClose: listed,
    }));
  }

  return {
    pick,

    /** Ask for the name to save under; `submit(text)` saves. */
    save: (opener, submit) => form(opener, 'save', '', submit),

    /** Ask for a new name of the preset `from`; `submit(text)` renames it. */
    rename: (opener, from, submit) => form(opener, 'rename', from, submit),

    /** Ask whether to delete the preset `name`; `go()` deletes it. */
    remove: (opener, name, go) => question(opener, words.askDelete(name), 'delete', go),

    /** Rename or delete: the preset the bands are on (`current`) if it is the person's own, else a
     * list of the person's own among `rows` to choose from. */
    ownPreset(opener, rows, current, label, then) {
      const own = (rows ?? []).filter((r) => !r.built_in);
      if (own.some((r) => r.name === current)) then(current);
      else pick(opener, label, own.map((r) => ({ value: r.name, text: r.name, on: false })), then);
    },

    /** Choose one of the device's `slots` to write over; `write(slot)` is called only once the
     * question about it is answered `save`. */
    saveSlot(opener, slots, write) {
      const options = (slots ?? []).map((s) => ({ value: s.slot, text: s.name, on: false }));
      pick(opener, words.saveList, options, (value) => {
        const slot = options.find((o) => String(o.value) === String(value));
        question(opener, words.askSlot(slot.text), 'save', () => write(slot.value));
      });
    },

    /** The question the daemon hands back (`sentence`) for a preset that the computer and a connected
     * device would both play: resolves true on `apply`, false on `keep` or Escape. Where its place
     * is gone by then (a sheet closed meanwhile) `elsewhere(sentence)` asks it (the core's `ask`). */
    bothSides: (opener, elsewhere) => (sentence) => new Promise((resolve) => {
      if (!place(opener)) {
        resolve(elsewhere(sentence));
        return;
      }
      let said = false;
      question(opener, sentence, 'apply', async () => {
        said = true;
        return { ok: true };
      }, () => {
        asked();
        resolve(said);
      });
    }),
  };
}
