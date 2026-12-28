/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the sheet's presets: a tone preset applied, saved under a name, renamed or deleted. A
// name is asked for in a form and the thing that cannot be undone in a question (ask.js); nothing is
// sent before the answer. Every write goes through `core.actions`. A viewer who may not write taps
// the same words and the core says why nothing happens.
//
// The computer's presets are the same list (the person's own renamed, deleted and saved the same way); a preset
// recalled there that a connected device plays too is asked the same way as a delete, in the section's own place.
//
// The sheet is held while a form, a question or a list is open, so a change from elsewhere does not
// take the words from under it; it is drawn from the newest model when the last one closes. What is
// asked is asked of the device that was shown when it opened.

import { sheetAsks } from './ask.js';
import { presetsOf } from './draw/sheet.js';
import { inertOf } from '../../core/page-mood.js';
import { presetOf } from '../../core/preset-asks.js';
import { SHEET } from './words.js';

/** Wire the presets of the sheet (`sheet.wrap`) until `signal` aborts. */
export function wirePresets({
  core, act, sheet, signal,
}) {
  const store = core.model;
  const { wrap } = sheet;
  const asks = sheetAsks(sheet, signal);
  const onComputer = () => core.computer.side() === 'computer';

  /** What holds the presets of the side shown: the device, or the computer's tone shaped like one. */
  const holder = (device) => {
    if (!onComputer()) return device;
    const tone = core.computer.toneOf(store.page());
    return tone ? { ...device, presets: presetsOf(tone) } : device;
  };

  /** Rename or delete: the preset the bands are on if it is the person's own, else a list of the
   * person's own to choose from. */
  const ownPreset = (el, { presets }, label, then) => asks.ownPreset(
    el, presets?.rows, presetOf(presets)?.name, label, then);

  wrap.addEventListener('click', (event) => {
    const el = event.target.closest?.('#nd-presets [data-act]');
    if (!el) return;
    const device = store.device();
    if (!device) return;
    const what = el.dataset.act;
    // A word that cannot write does nothing, but for the viewer the core turns away: that call is
    // made so the toast says why.
    if (el.getAttribute('aria-disabled') === 'true' && !inertOf(store.page())) return;
    const opened = { device: store.shown() };
    if (what === 'preset') {
      const { name } = el.dataset;
      act.act('preset', name, (a) => (onComputer() ? a.computer.recallPreset(name, { asker: asks.bothSides(el, core.ask) })
        : a.recallPreset(name, opened))).catch(() => {});
    } else if (what === 'preset-save') {
      asks.save(el, (text) => act.act('preset', text, (a) => (onComputer() ? a.computer.savePreset(text)
        : a.savePreset(text, opened))));
    } else if (what === 'preset-rename') {
      ownPreset(el, holder(device), SHEET.whichRename, (name) => asks.rename(el, name,
        (text) => act.act('preset', text, (a) => (onComputer() ? a.computer.renamePreset(name, text, opened)
          : a.renamePreset(name, text, opened)))));
    } else if (what === 'preset-delete') {
      ownPreset(el, holder(device), SHEET.whichDelete, (name) => asks.remove(el, name,
        () => act.act('preset', name, (a) => (onComputer() ? a.computer.deletePreset(name, opened)
          : a.deletePreset(name, opened)))));
    }
  }, { signal });
}
