/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the presets: a tone preset applied, saved under a name, renamed or deleted, and the
// device's own presets, a slot recalled or written over, a built-in setting applied. Names are
// asked for in a form and the two things that cannot be undone in a question (ask.js); a slot is
// written only when its question is answered `save`, with `confirm: true`; nothing is sent
// before. Every write goes through `core.actions`. A viewer who may not write taps the same words
// and the core says why nothing happens.
//
// A section with a form, a question or a list open is held, so a change from elsewhere does not
// take the words from under it; it is drawn from the newest model when the last one closes. What
// is asked is asked of the device that was shown when it opened.

import { closeAsk, sectionAsks } from './ask.js';
import { closeList } from './lists.js';

/** Wire the two presets sections of the sheet in `root` until `signal` aborts. */
export function wirePresets({
  root, core, live, act, signal,
}) {
  const store = core.model;

  /** Wire one section: `name` is its element's name, `onWord(el, device, asks)` hears a tap on a word. */
  function wireSection(name, onWord) {
    const box = root.querySelector(`#p-${name}`);
    if (!box) return;
    const keep = core.freeze.keeper(live, name);
    const asks = sectionAsks({ box, keep, signal });
    // Another device is shown: what is open for the old one is closed.
    live.onSwitch(() => {
      closeList();
      closeAsk();
      keep.reset();
    });
    box.addEventListener('click', (event) => {
      const el = event.target.closest?.('[data-act]');
      if (!el) return;
      const device = store.device();
      if (!device) return;
      // A word that cannot write does nothing, but for the viewer the core turns away: that call
      // is made so the toast says why.
      if (el.getAttribute('aria-disabled') === 'true' && !device.inert) return;
      onWord(el, device, asks);
    }, { signal });
  }

  const target = () => ({ device: store.shown() });

  wireSection('presets', (el, device, asks) => {
    const { act: what, name } = el.dataset;
    if (what === 'preset') {
      act.act('preset', name, (a) => a.recallPreset(name, target())).catch(() => {});
      return;
    }
    const opened = target();
    if (what === 'preset-save') {
      asks.save(el, (text) => act.act('preset', text, (a) => a.savePreset(text, opened)));
    } else if (what === 'preset-edit') {
      asks.edit(el, device.presets?.rows, {
        rename: (from, text) => act.act('preset', text, (a) => a.renamePreset(from, text, opened)),
        remove: (from) => act.act('preset', from, (a) => a.deletePreset(from, opened)),
      });
    }
  });

  wireSection('device-presets', (el, device, asks) => {
    const { act: what } = el.dataset;
    if (what === 'slot') {
      const slot = Number(el.dataset.slot);
      act.act('slot', slot, (a) => a.recallSlot(slot, target())).catch(() => {});
    } else if (what === 'setting') {
      const { name } = el.dataset;
      act.act('setting', name, (a) => a.applySetting(name, target())).catch(() => {});
    } else if (what === 'slot-save-list') {
      const opened = target();
      asks.saveSlot(el, device.device_presets?.slots,
        (slot) => act.act('slot', slot, (a) => a.saveSlot(slot, true, opened)));
    }
  });
}
