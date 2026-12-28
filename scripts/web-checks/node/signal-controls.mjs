/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Signal's controls (themes/signal/controls-wire.js) with a stand-in
// page: a scale's writes are one run in flight per device and control, so a step asked for after another
// device is shown never goes to the device shown before.
// Run: node signal-controls.mjs
import { wireControls } from '../../../bins/svolderd/web/themes/signal/controls-wire.js';
import { scaleCases, scaleStage } from './controls-rig.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const stage = () => scaleStage(({
  shown, control, actions, hand, act, wrap, handlers, signal,
}) => {
  const core = {
    eq: { bands: { BAND_PARAM: {} } },
    hold: { repeat() { return { end() {} }; } },
    actions,
  };
  const view = { device: () => ({ controls: [control] }), target: () => shown.name, state: 'open' };
  const keep = { hand: () => hand, reset() {}, around: (fn) => fn(), dropLater() {}, take() {} };
  const live = { onSwitch: (fn) => handlers.switch.push(fn), onChoice() {}, onReading() {}, draw() {} };
  wireControls({
    root: { querySelector: () => wrap }, core, live, act, view, keep, release() {}, signal,
  });
});

await scaleCases(ok, stage);

console.log(`signal-controls.mjs: ${n} passed`);
