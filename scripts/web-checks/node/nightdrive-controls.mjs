/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Night drive's controls (themes/nightdrive/controls-wire.js) with a stand-in
// page: a scale's writes are one run in flight per device and control, so a step asked for after another
// device is shown never goes to the device shown before.
// Run: node nightdrive-controls.mjs
import assert from 'node:assert/strict';
import { wireControls } from '../../../bins/svolderd/web/themes/nightdrive/controls-wire.js';
import { wireSheet } from '../../../bins/svolderd/web/themes/nightdrive/sheet-wire.js';
import { page } from './dom.mjs';
import { scaleCases, scaleStage } from './controls-rig.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const stage = () => scaleStage(({
  shown, control, actions, hand, act, wrap, handlers, signal,
}) => {
  const core = {
    model: {
      shown: () => shown.name,
      device: () => ({ controls: [control] }),
      page: () => ({ viewer: { writes: true } }),
    },
    actions,
  };
  const keep = { hand: () => hand, around: (fn) => fn(), dropLater() {}, take() {} };
  const live = { onSwitch: (fn) => handlers.switch.push(fn), onReading() {}, draw() {} };
  wireControls({
    core, live, act, sheet: { keep, release() {}, wrap, isOpen: () => true }, signal,
  });
});

await scaleCases(ok, stage);

await ok('shift_tab_on_a_scale_of_the_sheet_goes_to_the_control_before_it', async () => {
  const jsdom = page('<div id="nightdrive"></div><div id="nd-sheet-wrap"><button id="first">Mode</button>'
    + '<div id="scale" role="slider" tabindex="0"></div><button id="last">Preset</button></div>');
  const before = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: jsdom.window, document: jsdom.document });
  try {
    const controller = new jsdom.window.AbortController();
    wireSheet({
      root: jsdom.document.body,
      core: {
        model: { page: () => ({}), device: () => null, shown: () => null },
        freeze: { keeper: () => ({ reset() {} }), createRelease: () => () => {} },
        eq: { table: () => ({}) },
      },
      live: { onSwitch() {} },
      act: {},
      view: {},
      signal: controller.signal,
    });
    const scale = jsdom.document.getElementById('scale');
    scale.focus();
    const tab = new jsdom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    scale.dispatchEvent(tab);
    // not prevented: the browser moves the focus to the control before, the trap leaves it alone
    assert.equal(tab.defaultPrevented, false);
    assert.equal(jsdom.document.activeElement, scale);
    controller.abort();
  } finally {
    Object.assign(globalThis, before);
  }
});

console.log(`nightdrive-controls.mjs: ${n} passed`);
