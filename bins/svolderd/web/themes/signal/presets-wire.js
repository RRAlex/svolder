/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the shelf's presets: a tone preset applied, saved under a name, renamed or deleted,
// and the device's own presets, a slot recalled or written over, a built-in setting applied. A name
// is asked for in a form and the two things that cannot be undone in a question (ask.js); a slot is
// written only when its question is answered `Save`, with `confirm: true`; nothing is sent before.
// Every write goes through `core.actions`. A viewer who may not write taps the same words and the
// core says why nothing happens.
//
// The shelf is held while a form, a question or a list is open, so a change from elsewhere does not
// take the words from under it; it is drawn from the newest model when the last one closes. What is
// asked is asked of the device that was shown when it opened.

import { presetOf } from '../../core/preset-asks.js';
import { closeAsk, shelfAsks } from './ask.js';
import { closeList } from './lists.js';
import { SHELF } from './words.js';

/** Wire the presets of the shelf in `root` until `signal` aborts; `keep` is the shelf's count of
 * holds and `release()` gives one back once the press that closed a list is over
 * (`core.freeze.createRelease`). */
export function wirePresets({
  root, core, live, act, view, keep, release, signal,
}) {
  const box = root.querySelector('#sg-shelf');
  const target = () => ({ device: view.target() });

  const asks = shelfAsks({
    shelf: box, keep, release, signal,
  });

  // Another device is shown, or another hop chosen: what is open for the old one is closed.
  const away = () => {
    closeList();
    closeAsk();
    keep.reset();
  };
  live.onSwitch(away);
  live.onChoice(away);

  /** The preset the bands are on if it is the person's own, else a list of the person's own. */
  const ownPresetOf = (el, { presets }, label, then) => asks.ownPreset(
    el, presets?.rows, presetOf(presets)?.name, label, then);

  box.addEventListener('click', (event) => {
    const el = event.target.closest?.('[data-act]');
    if (!el) return;
    const device = view.device();
    if (!device) return;
    const what = el.dataset.act;
    // A word that cannot write does nothing, but for the viewer the core turns away: that call is
    // made so the toast says why.
    if (el.getAttribute('aria-disabled') === 'true' && !device.inert) return;
    const opened = target();
    if (what === 'preset') {
      act.act('preset', el.dataset.name, (a) => a.recallPreset(el.dataset.name, opened)).catch(() => {});
    } else if (what === 'preset-save') {
      asks.save(el, (text) => act.act('preset', text, (a) => a.savePreset(text, opened)));
    } else if (what === 'preset-rename') {
      ownPresetOf(el, device, SHELF.whichRename, (name) => asks.rename(el, name,
        (text) => act.act('preset', text, (a) => a.renamePreset(name, text, opened))));
    } else if (what === 'preset-delete') {
      ownPresetOf(el, device, SHELF.whichDelete, (name) => asks.remove(el, name,
        () => act.act('preset', name, (a) => a.deletePreset(name, opened))));
    } else if (what === 'slot') {
      const slot = Number(el.dataset.slot);
      act.act('slot', slot, (a) => a.recallSlot(slot, opened)).catch(() => {});
    } else if (what === 'setting') {
      act.act('setting', el.dataset.name, (a) => a.applySetting(el.dataset.name, opened)).catch(() => {});
    } else if (what === 'slot-save-list') {
      asks.saveSlot(el, device.device_presets?.slots,
        (slot) => act.act('slot', slot, (a) => a.saveSlot(slot, true, opened)));
    }
  }, { signal });
}
