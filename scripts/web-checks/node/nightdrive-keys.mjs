/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Night drive's one key of the whole page, `↑` and `↓`
// (themes/nightdrive/volume-keys.js), bound from its key table (themes/nightdrive/key-table.js) by
// the core's real binding (core/keys.js), as nightdrive.js does: a press steps the volume once and
// keeps the page from scrolling, the system's own repeat is no second press, nothing steps while a
// control has the focus, while something stands over the page, with a modifier or once another
// listener has taken the key, and the release ends the held key. A key kept down says so to the volume's
// asker, a notch of the wheel never, and a turn of the wheel begun in a popup ends with it. A jsdom page (apt
// `node-jsdom`).
// Run: node nightdrive-keys.mjs
import assert from 'node:assert/strict';
import { page } from './dom.mjs';
import { createKeys } from '../../../bins/svolderd/web/core/keys.js';
import { KEYS } from '../../../bins/svolderd/web/themes/nightdrive/key-table.js';
import { wireVolumeKeys } from '../../../bins/svolderd/web/themes/nightdrive/volume-keys.js';
import { steadyWheel } from '../../../bins/svolderd/web/core/page-mood.js';
import { repeat } from '../../../bins/svolderd/web/core/repeat.js';
import { wireDash } from '../../../bins/svolderd/web/themes/nightdrive/dash-wire.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

/** Night drive's page with its volume keys wired and its table bound; `steps` holds the nudges. */
function rig() {
  const p = page('<div id="nightdrive"><button id="minus">−</button><input id="field"></div>');
  const { window, document } = p;
  globalThis.AbortController = window.AbortController;
  const steps = [];
  const over = { page: false };
  const mount = new window.AbortController();
  const volume = wireVolumeKeys({
    page: document.getElementById('nightdrive'), nudge: (delta) => steps.push(delta),
    writable: () => true, wheelSteps: () => ({ steps: 0, rest: 0 }), covered: () => over.page,
    signal: mount.signal,
  });
  const keys = createKeys({ document, base: () => ({ canWrite: true }) });
  const table = KEYS.map((entry) => (
    entry.id === 'volume' ? { ...entry, run: (event) => volume.key(event) } : entry));
  keys.bind(table, { signal: mount.signal });
  const press = (name, init = {}, on = document.body) => p.key(name, { on, ...init });
  const release = (name) => window.dispatchEvent(new window.KeyboardEvent('keyup', { key: name }));
  return {
    ...p, steps, over, press, release, volume,
    stop() { mount.abort(); window.close(); },
  };
}

ok('up_and_down_step_the_volume_once_a_press_and_keep_the_page_from_scrolling', () => {
  const r = rig();
  const up = r.press('ArrowUp');
  r.release('ArrowUp');
  const down = r.press('ArrowDown');
  r.release('ArrowDown');
  assert.deepEqual(r.steps, [1, -1]);
  assert.equal(up.defaultPrevented && down.defaultPrevented, true);
  r.press('ArrowLeft');
  r.press('ArrowRight');
  assert.equal(r.steps.length, 2, 'left and right are not read');
  r.stop();
});

ok('the_systems_own_repeat_is_no_second_press_and_the_release_ends_the_key', () => {
  const r = rig();
  r.press('ArrowUp');
  const again = r.press('ArrowUp', { repeat: true });
  const held = r.press('ArrowUp');
  assert.deepEqual(r.steps, [1], 'the page repeats at its own pace');
  assert.equal(again.defaultPrevented && held.defaultPrevented, true, 'a held arrow still does not scroll');
  r.release('ArrowUp');
  r.press('ArrowUp');
  assert.deepEqual(r.steps, [1, 1]);
  r.release('ArrowUp');
  r.stop();
});

ok('nothing_steps_while_a_control_has_the_focus_or_something_stands_over_the_page', () => {
  const r = rig();
  r.document.getElementById('minus').focus();
  const onButton = r.press('ArrowUp');
  r.document.getElementById('field').focus();
  r.press('ArrowUp');
  assert.deepEqual(r.steps, []);
  assert.equal(onButton.defaultPrevented, false, 'the key is the control\'s');
  r.document.activeElement.blur();
  r.over.page = true;
  const covered = r.press('ArrowUp');
  assert.deepEqual(r.steps, []);
  assert.equal(covered.defaultPrevented, false);
  r.over.page = false;
  r.press('ArrowUp');
  assert.deepEqual(r.steps, [1]);
  r.release('ArrowUp');
  r.stop();
});

ok('nothing_steps_with_a_modifier_or_once_another_listener_took_the_key', () => {
  const r = rig();
  for (const mods of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
    const event = r.press('ArrowUp', mods);
    assert.equal(event.defaultPrevented, false, JSON.stringify(mods));
  }
  assert.deepEqual(r.steps, []);
  r.document.body.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
  r.press('ArrowDown');
  assert.deepEqual(r.steps, [], 'a key already handled is left alone');
  r.stop();
});

ok('the_keys_go_with_the_mount', () => {
  const r = rig();
  r.press('ArrowUp');
  r.release('ArrowUp');
  const { document } = r;
  r.stop();
  document.body.dispatchEvent(new r.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  assert.deepEqual(r.steps, [1]);
});

/** Night drive's real dash over a fake core whose side the test changes; `steps` and `writes` are
 * what was asked of the computer and of the device. */
function dashRig() {
  const p = page('<div id="root"><div id="nightdrive"><span id="nd-switch"></span><div id="nd-dash"></div></div></div>');
  const { window, document } = p;
  Object.assign(globalThis, { document, window, AbortController: window.AbortController });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  const device = {
    name: 'D', url: 'D', family: 'dac', inert: false, playing: null, controls: [],
    volume: {
      text: '40', unit: 'dB', muted: false, raw: 40, lo: 0, hi: 300, mute: 'mute',
    },
  };
  const model = {
    v: 1, viewer: { signed_in: true, guest: false, writes: true }, fleet: { devices: [{ url: 'D', family: 'dac' }], hops: [] },
    shown: 'D', device, host: null,
  };
  const steps = [];
  const writes = [];
  const over = { side: 'computer' };
  const mount = new window.AbortController();
  const core = {
    model: {
      page: () => model, device: () => device, shown: () => 'D', part: () => device.volume, on: () => () => {},
    },
    computer: {
      view: () => null, side: () => over.side, on: () => () => {}, flip() {}, bypassOf: () => null, levelsOf: () => null,
    },
    actions: {
      canWrite: () => true,
      computer: { step: async (delta) => { steps.push(delta); } },
      pressVolume: async (by, { held }) => { writes.push([by, Boolean(held)]); return { ok: true }; },
    },
    eq: { bands: { wheelSteps: () => ({ steps: 0, rest: 0 }) } },
    frame: { covered: () => false },
    volume: { step: () => 40 },
    repeat,
  };
  const dash = wireDash({
    root: document.getElementById('root'), core, live: { freeze() {}, thaw() {}, draw() {} },
    act: { act: (_, __, run) => run(core.actions) }, view: { state: 'open', phone: () => false },
    signal: mount.signal,
  });
  dash.draw(model);
  return { ...p, dash, over, steps, writes, stop() { mount.abort(); window.close(); } };
}

const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

for (const hand of ['pointer', 'arrow']) {
  const r = dashRig();
  if (hand === 'pointer') {
    const event = new r.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
    for (const [key, value] of Object.entries({ pointerId: 7, isPrimary: true, pointerType: 'mouse' })) {
      Object.defineProperty(event, key, { value });
    }
    r.document.querySelector('[data-act="volume-up"]').dispatchEvent(event);
  } else {
    r.dash.volumeKey(new r.window.KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }));
  }
  await later(600);
  const held = r.steps.length;
  assert.ok(held >= 2, `${hand}: the computer's volume steps while held`);
  // the computer's controls go away: the side is the device's with no flip said
  r.over.side = 'dac';
  await later(400);
  assert.deepEqual(r.writes, [], `${hand}: no write to the device`);
  assert.equal(r.steps.length, held, `${hand}: the hold is over`);
  r.stop();
  n++;
  console.log('ok', `a_key_held_on_the_computers_side_ends_when_the_side_goes_back_to_the_device_${hand}`);
}

{
  const r = dashRig();
  // a browser clicks the focused button at each keydown of Enter that nothing prevented
  const enter = (repeat) => {
    const el = r.document.querySelector('[data-act="volume-up"]');
    const down = new r.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
    el.dispatchEvent(down);
    if (!down.defaultPrevented) el.dispatchEvent(new r.window.MouseEvent('click', { bubbles: true, detail: 0 }));
  };
  enter(false);
  enter(true);
  assert.equal(r.steps.length, 2, 'held on its side it steps');
  r.over.side = 'dac';
  enter(true);
  assert.deepEqual(r.writes, [], 'no write to the device');
  r.stop();
  n++;
  console.log('ok', 'a_held_enter_writes_nothing_to_the_device_once_the_side_has_changed');
}

{
  const r = dashRig();
  r.over.side = 'dac';
  r.dash.volumeKey(new r.window.KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }));
  await later(900);
  r.window.dispatchEvent(new r.window.KeyboardEvent('keyup', { key: 'ArrowUp' }));
  assert.ok(r.writes.length > 4 && r.writes.every(([by, held], i) => by === 1 && held === i > 0), `${r.writes}`);
  r.stop();
  n++;
  console.log('ok', 'an_arrow_kept_down_is_one_press_and_then_the_steps_of_a_hold');
}

ok('a_notch_of_the_wheel_over_the_number_is_never_a_held_press', () => {
  const p = page('<div id="nightdrive"><div class="nd-scene"><p class="nd-vol"><b class="nd-odb">−20</b></p></div></div>');
  globalThis.AbortController = p.window.AbortController;
  const mount = new p.window.AbortController();
  const asked = [];
  wireVolumeKeys({
    page: p.document.getElementById('nightdrive'), nudge: (...args) => asked.push(args), writable: () => true,
    wheelSteps: (rest, dy) => ({ steps: dy < 0 ? 1 : -1, rest: 0 }), covered: () => false, signal: mount.signal,
  });
  // jsdom lays nothing out: every box is the point 0, 0, which the wheel's is too
  for (let i = 0; i < 5; i++) {
    p.document.querySelector('.nd-odb').dispatchEvent(new p.window.WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
  }
  assert.deepEqual(asked.map(([by, , held]) => [by, held === true]), Array(5).fill([1, false]));
  mount.abort();
  p.window.close();
});

ok('a_turn_of_the_wheel_begun_in_a_popup_that_has_closed_makes_it_no_louder', () => {
  const p = page('<div id="nightdrive"><div class="nd-scene"><p class="nd-vol"><b class="nd-odb">−20</b></p></div></div>'
    + '<div id="popup"></div>');
  globalThis.AbortController = p.window.AbortController;
  const mount = new p.window.AbortController();
  const steps = [];
  let open = true;
  let side = 'computer';
  p.document.elementFromPoint = () => p.document.querySelector(open ? '#popup' : '.nd-odb');
  steadyWheel(p.document);
  wireVolumeKeys({
    page: p.document.getElementById('nightdrive'), nudge: (by) => steps.push(by), writable: () => true, side: () => side,
    wheelSteps: (rest, dy) => ({ steps: dy < 0 ? 1 : -1, rest: 0 }), covered: () => open, signal: mount.signal,
  });
  let now = 10_000;
  /** The steps that the notches `way` make, one each 60 ms: over the popup while it is open, then over the number. */
  const turn = (...way) => {
    steps.length = 0;
    for (const deltaY of way) {
      now += 60;
      const event = new p.window.WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
      Object.defineProperty(event, 'timeStamp', { value: now });
      p.document.elementFromPoint(0, 0).dispatchEvent(event);
    }
    return [...steps];
  };
  const [UP, DOWN] = [-100, 100];
  assert.deepEqual(turn(UP, UP, UP), [], 'the popup lies over the number');
  open = false;
  assert.deepEqual(turn(UP, UP, UP, UP), [], 'and has closed in the middle of the turn');
  assert.deepEqual(turn(DOWN), [-1], 'quieter is heard at once');
  now += 1000;
  assert.deepEqual(turn(UP, UP), [1, 1], 'the next turn is the number\'s');
  side = 'device';
  assert.deepEqual(turn(UP, UP), [], 'the computer has gone in the middle of the turn: the number is the device\'s');
  mount.abort();
  p.window.close();
});

console.log(`nightdrive-keys.mjs: ${n} passed`);
