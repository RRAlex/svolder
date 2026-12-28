/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the themes' controls harnesses share, not a harness itself: a page with one scale over a
// stand-in core, and the cases every theme's scales are held to.
import assert from 'node:assert/strict';

/**
 * A page with one scale, `balance`, on the device shown (`shown.name`); the calls the core was asked
 * for and the answers still to be given. `wire(parts)` hands the parts to the theme's `wireControls`.
 */
export function scaleStage(wire) {
  const shown = { name: 'A' };
  const calls = [];
  const answers = [];
  const handlers = { switch: [] };
  const listeners = {};
  const scale = {
    dataset: { key: 'balance' },
    attrs: { 'aria-valuenow': '0' },
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; },
    closest() { return this; },
    querySelector() { return this.knob; },
    querySelectorAll() { return []; },
    knob: { dataset: {} },
    appendChild(el) { return el; },
    focus() {},
  };
  const wrap = {
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    setPointerCapture() {},
    querySelector() { return null; },
  };
  const control = { key: 'balance', raw: 0, lo: -10, hi: 10, centre: 0 };
  const actions = {
    setControl(key, body, opts) {
      calls.push({ key, raw: body.raw, device: opts.device });
      return new Promise((resolve) => answers.push(resolve));
    },
  };
  const hand = { grip() {}, letGo() {}, forget() {}, stop() {} };
  const act = { act: (name, value, fn) => fn(actions) };
  const controller = new AbortController();
  wire({
    shown, control, actions, hand, act, wrap, handlers, signal: controller.signal,
  });
  const press = (key) => {
    for (const fn of listeners.keydown) {
      fn({ key, target: scale, altKey: false, ctrlKey: false, metaKey: false, preventDefault() {} });
    }
  };
  const switchTo = (name) => {
    shown.name = name;
    for (const fn of handlers.switch) fn();
  };
  return {
    calls, answers, press, switchTo, scale, controller,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The two cases of a theme's scales, run by the harness's `ok` on the pages its `stage` makes. */
export async function scaleCases(ok, stage) {
  await ok('a_scale_step_asked_after_a_switch_is_written_to_the_new_device_only', async () => {
    const s = stage();
    s.press('ArrowRight');
    assert.deepEqual(s.calls, [{ key: 'balance', raw: 1, device: 'A' }]);
    s.switchTo('B');
    s.press('ArrowRight');
    assert.deepEqual(s.calls.at(-1), { key: 'balance', raw: 2, device: 'B' }, 'the new device has its own run');
    s.answers.forEach((answer) => answer({ ok: true }));
    await settle();
    await settle();
    assert.equal(s.calls.filter((c) => c.device === 'A').length, 1, 'nothing more reaches the old device');
    s.controller.abort();
  });

  await ok('a_scale_keeps_one_write_in_flight_and_the_latest_waiting', async () => {
    const s = stage();
    s.press('ArrowRight');
    s.press('ArrowRight');
    s.press('ArrowRight');
    assert.equal(s.calls.length, 1, 'the second and third wait');
    s.answers[0]({ ok: true });
    await settle();
    await settle();
    assert.deepEqual(s.calls.map((c) => c.raw), [1, 3], 'the newest is written, the one before it is not');
    s.controller.abort();
  });
}
