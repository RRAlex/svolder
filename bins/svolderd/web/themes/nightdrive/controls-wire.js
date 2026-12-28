/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the sheet's Controls, which are the core's (core/control-hands.js), and on the device's own
// presets: its slots (recalled, or written over after a question) and built-in settings. Every write goes
// through `core.actions` and is logged by `act`. A viewer who may not write taps the same words and the
// core says why nothing happens.
//
// The sheet is held while a scale is in hand (a drag, a burst of keys, the write still to be answered),
// while a list or a question is open, so a change from elsewhere does not move what is under the hand: it
// is drawn from the newest model once the hand is away. What is written is written to the device that
// was shown when the word was tapped.

import { sheetAsks } from './ask.js';
import { createControlHands } from '../../core/control-hands.js';
import { inertOf } from '../../core/page-mood.js';
import { openList } from './lists.js';
import { metersInPlace } from './draw/meters.js';
import { placeSheet } from './place.js';

/** Wire the controls of the sheet (`sheet.wrap`) until `signal` aborts. */
export function wireControls({
  core, live, act, sheet, signal,
}) {
  const store = core.model;
  const { keep, release, wrap } = sheet;
  const inert = () => inertOf(store.page());
  const asks = sheetAsks(sheet, signal);
  const hands = createControlHands({
    core, act, keep, release, openList, signal, inert, device: () => store.device(), target: () => store.shown(),
  });
  const letGo = hands.scales({
    box: wrap, match: '#nd-controls .nd-scale', knob: 'nd-knob', place: placeSheet, row: '.nd-level', words: '.nd-val',
  });
  // Another device is shown: the list, the scale in hand and the waiting writes of the old one go (the sheet
  // resets the holds).
  live.onSwitch(letGo);

  // ---- the amp's meters: a reading is put into the needles in place, the sheet is not drawn again ----
  live.onReading('meters', (data) => {
    if ((data.device ?? store.shown()) !== store.shown() || !sheet.isOpen()) return;
    if (!metersInPlace(wrap, store.device())) live.draw('sheet');
  });

  // ---- the words ----
  wrap.addEventListener('click', (event) => {
    const el = event.target.closest?.('#nd-controls [data-act], #nd-slots [data-act]');
    if (!el) return;
    const device = store.device();
    if (!device) return;
    const what = el.dataset.act;
    // a word that cannot write does nothing, but for the viewer the core turns away: that call is made so the
    // toast says why
    if (el.getAttribute('aria-disabled') === 'true' && !inert()) return;
    const opened = { device: store.shown() };
    if (what === 'slot') {
      const slot = Number(el.dataset.slot);
      act.act('slot', slot, (a) => a.recallSlot(slot, opened)).catch(() => {});
      return;
    }
    if (what === 'setting') {
      act.act('setting', el.dataset.name, (a) => a.applySetting(el.dataset.name, opened)).catch(() => {});
      return;
    }
    if (what === 'slot-save-list') {
      asks.saveSlot(el, device.device_presets?.slots,
        (slot) => act.act('slot', slot, (a) => a.saveSlot(slot, true, opened)));
      return;
    }
    hands.press(el);
  }, { signal });
}
