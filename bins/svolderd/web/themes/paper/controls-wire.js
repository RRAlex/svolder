/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the controls of the sheet, which are the core's (core/control-hands.js) on Paper's
// words, lists and scales. The section is held while a list is open and while a scale is in hand.

import { createControlHands } from '../../core/control-hands.js';
import { openList } from './lists.js';
import { place } from './place.js';

/** Wire the controls of the sheet in `root` until `signal` aborts. */
export function wireControls({
  root, core, live, act, signal,
}) {
  const box = root.querySelector('#p-controls');
  if (!box) return;
  const store = core.model;
  const keep = core.freeze.keeper(live, 'controls');
  const hands = createControlHands({
    core, act, keep, release: () => keep.release(), openList, signal,
    device: () => store.device(), target: () => store.shown(),
  });
  const letGo = hands.scales({
    box, match: '.p-scale', knob: 'p-mark', place, row: '.p-row', words: '.p-line .p-w, .p-line .p-val',
  });
  // Another device is shown.
  live.onSwitch(() => {
    letGo();
    keep.reset();
  });

  box.addEventListener('click', (event) => {
    const el = event.target.closest?.('[data-act]');
    if (el) hands.press(el);
  }, { signal });
}
