/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the volume ask as each theme wires it: the theme's REAL volume wire (Paper's
// volume-wire.js, Signal's volume-wire.js, Night drive's dash-wire.js, Ember's knob.js) over that
// theme's real view shape, one ask (the Home key) and one nudge (an arrow key, the `−` button) each
// reaching the core's `setVolume`. Paper's view has a getter-only `now`: the asker must not write
// into a view. A drag of Paper's needle and Signal's knob goes through the core's real actions as
// well, to what is posted. Each hand that can keep a `+` down says so to the asker: before a device that
// walks its volume it stops 2 steps ahead, and a tap, the wheel and a `−` never do.
// Run: node core-volume-wires.mjs
import assert from 'node:assert/strict';
import { page as domPage } from './dom.mjs';
import { DAC, computerRig } from './nightdrive-rig.mjs';

const dom = domPage('<div id="root"></div>');
Object.assign(globalThis, {
  window: dom.window,
  document: dom.document,
  HTMLElement: dom.window.HTMLElement,
  customElements: dom.window.customElements,
  Node: dom.window.Node,
  AbortController: dom.window.AbortController,
});
const { wireVolume: wirePaper } = await import('../../../bins/svolderd/web/themes/paper/volume-wire.js');
const { wireVolume: wireSignal } = await import('../../../bins/svolderd/web/themes/signal/volume-wire.js');
const { wireDash } = await import('../../../bins/svolderd/web/themes/nightdrive/dash-wire.js');
const { ember } = await import('../../../bins/svolderd/web/themes/ember/bind.js');
await import('../../../bins/svolderd/web/themes/ember/knob.js');
const { PARTS } = await import('../../../bins/svolderd/web/themes/ember/draw/parts.js');
const { ASK_MS } = await import('../../../bins/svolderd/web/core/volume-ask.js');
const { createActions } = await import('../../../bins/svolderd/web/core/actions.js');
const { createStore } = await import('../../../bins/svolderd/web/core/store.js');
const { createHold } = await import('../../../bins/svolderd/web/core/volume-actions.js');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const level = (raw, more = {}) => ({
  raw, lo: 0, hi: 100, cap: null, target: null, muted: false, ...more,
});

/** A fake `listeners` box: the handlers the wire registered, called with an event whose target
 * answers `closest` with `el`. */
function fakeBox(el) {
  const listeners = {};
  const box = {
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    querySelector: () => null,
    closest: () => null,
    focus() {},
  };
  const fire = (type, init = {}) => {
    for (const fn of listeners[type] ?? []) {
      fn({
        target: { closest: () => el, matches: () => true }, altKey: false, ctrlKey: false, metaKey: false,
        preventDefault() {}, detail: 0, ...init,
      });
    }
  };
  return { box, fire };
}

/** The core a Paper/Signal wire reads: a device at `vol`, and the writes that reached it. */
function stubCore(vol) {
  const sent = [];
  const core = {
    model: { part: () => vol, device: () => ({ inert: false }), shown: () => 'dac' },
    computer: { side: () => 'device' },
    actions: {
      setVolume: (step, o) => {
        sent.push(o.from === undefined ? [step, o.device] : [step, o.device, o.from]);
        return Promise.resolve({ ok: true });
      },
      stopClimb() {},
    },
    repeat: () => ({ end() {} }),
  };
  const act = { act: (_name, _step, fn) => fn(core.actions) };
  const live = { onReading() {}, onSwitch() {}, draw() {}, freeze() {} };
  return { core, act, live, sent };
}

await ok('paper_a_getter_only_now_view_takes_an_ask_and_a_nudge', async () => {
  const { core, act, live, sent } = stubCore(level(50));
  const { box, fire } = fakeBox({ dataset: {} });
  // Paper's view (paper.js): `now` is a getter, nothing may write it
  const view = { asked: null, get now() { return Date.now(); } };
  const control = new AbortController();
  wirePaper({
    root: { querySelector: () => box }, core, live, act, view, signal: control.signal,
  });
  fire('keydown', { key: 'Home' });
  await tick();
  assert.deepEqual(sent, [[0, 'dac']], 'Home asks the lowest step');
  fire('keydown', { key: 'ArrowUp' });
  await tick();
  assert.deepEqual(sent.at(-1), [1, 'dac', 0], 'an arrow nudges, from the step asked, and names it');
  control.abort();
});

await ok('signal_one_ask_and_one_nudge_reach_the_core', async () => {
  const { core, act, live, sent } = stubCore(level(50));
  const { box, fire } = fakeBox({ dataset: {} });
  const view = { asked: null, now: Date.now(), state: 'open' };
  const control = new AbortController();
  wireSignal({
    root: { querySelector: () => box }, core, live, act, view, keep: { take() {}, drop() {} },
    signal: control.signal,
  });
  fire('keydown', { key: 'Home' });
  await tick();
  assert.deepEqual(sent, [[0, 'dac']]);
  fire('keydown', { key: 'ArrowUp' });
  await tick();
  assert.deepEqual(sent.at(-1), [1, 'dac', 0], 'a nudge names the step it was counted from');
  control.abort();
});

/** The writes of a rig: `wait()` is the promise a write returns, `land(raw)` answers the newest: the
 * device is at `raw`. */
function answers() {
  const waiting = [];
  return {
    wait: () => new Promise((resolve) => { waiting.push(resolve); }),
    land: async (raw) => { waiting.at(-1)({ ok: true, landed: { raw }, sent: raw }); await tick(); await tick(); },
  };
}

/** Night drive's dash over the rig's real store, its volume at `raw` with `more`; `clock` is
 * performance.now. */
function dashOn(raw, more = {}) {
  const { window: w, document: d } = domPage(
    '<div id="nightdrive"><span id="nd-switch"></span><div id="nd-dash"></div></div>',
  );
  Object.assign(globalThis, { document: d, window: w });
  const volume = { ...level(raw, more), text: `${raw}`, unit: 'dB', mute: 'mute' };
  const rig = computerRig({ device: { ...DAC, volume }, side: 'device' });
  const sent = [];
  const froms = [];
  const { wait, land } = answers();
  const control = new w.AbortController();
  const view = { state: 'open', phone: () => false, asked: null };
  const wired = wireDash({
    root: d.getElementById('nightdrive').parentNode,
    core: rig.core,
    live: { freeze() {}, thaw() {}, draw() {} },
    act: {
      act: async (_name, step, run) => {
        sent.push(step);
        run({ setVolume: (_step, options) => { froms.push(options.from); } });
        return wait();
      },
    },
    view,
    signal: control.signal,
  });
  wired.draw(rig.store.page());
  const press = (act) => d.querySelector(`[data-act="${act}"]`).click();
  return {
    sent, froms, view, press, land, stop: () => control.abort(), core: rig.core, doc: d, window: w,
  };
}

await ok('night_drive_one_ask_and_one_nudge_reach_the_core', async () => {
  const r = dashOn(50);
  r.press('volume-up');
  await tick();
  assert.deepEqual(r.sent, [51]);
  r.press('volume-up');
  await tick();
  assert.deepEqual(r.sent, [51, 52], 'a raise goes on from the step asked');
  r.stop();
});

await ok('night_drive_a_press_at_the_floor_behind_a_stale_raise_is_sent', async () => {
  const real = globalThis.performance.now;
  let at = 1000;
  globalThis.performance.now = () => at;
  try {
    const r = dashOn(0);
    r.press('volume-up');
    await tick();
    assert.deepEqual(r.sent, [1], 'the raise is in flight, never answered');
    at += ASK_MS + 1;
    r.press('volume-down');
    await tick();
    assert.deepEqual(r.sent, [1, 0], 'the floor queues behind the raise: the device ends at the floor');
    r.stop();
  } finally {
    globalThis.performance.now = real;
  }
});

await ok('ember_one_ask_and_one_nudge_reach_the_core', async () => {
  const sent = [];
  const mount = new AbortController();
  ember.signal = mount.signal;
  ember.core = {
    actions: {
      setVolume: (step, o = {}) => { sent.push([step, o.from]); return Promise.resolve({ ok: true }); },
      canWrite: () => true,
    },
    model: { shown: () => 'dac', part: () => null },
    climb: { cancel() {}, paint() {} },
  };
  const knob = dom.document.createElement('sv-knob');
  Object.assign(knob.dataset, {
    lo: '0', hi: '100', raw: '50', target: '', cap: '', risk: '', inert: 'false', computer: 'false',
  });
  knob.innerHTML = '<svg class="dial"></svg>';
  dom.document.body.append(knob);
  const dial = knob.querySelector('svg.dial');
  const key = (name) => dial.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true }));
  key('Home');
  await tick();
  assert.deepEqual(sent, [[0, undefined]]);
  key('ArrowUp');
  await tick();
  assert.deepEqual(sent, [[0, undefined], [1, 0]], 'a nudge names the step it was counted from');
  ember.signal = null;
  mount.abort();
});

/** Each theme's wire over a volume a hand can move: `up()` and `down()` are its keys for one step,
 * `read(raw, target)` a reading of the stream, `land(raw)` the answer to the newest write, `sent()` the steps
 * asked of the core and `froms()` the steps they name as counted from. */
const themes = {
  paper: () => slider(wirePaper, {}),
  signal: () => slider(wireSignal, { keep: { take() {}, drop() {} } }),
  night_drive: () => {
    const r = dashOn(40);
    return {
      up: () => r.press('volume-up'),
      down: () => r.press('volume-down'),
      land: r.land,
      read: (raw, target = null) => {
        r.core.model.applyPart(r.core.model.shown(), 'volume', { ...level(raw), target, text: `${raw}`, unit: 'dB', mute: 'mute' });
        r.core.model.emit('volume', { raw, target });
      },
      sent: () => r.sent,
      froms: () => r.froms,
      stop: r.stop,
    };
  },
  ember: (computer = false) => {
    const sent = [];
    const froms = [];
    const { wait, land } = answers();
    const mount = new AbortController();
    Object.assign(globalThis, {
      document: dom.document, window: dom.window, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    });
    ember.signal = mount.signal;
    ember.core = {
      actions: {
        setVolume: (step, o) => { sent.push(step); froms.push(o.from); return wait(); },
        computer: { setVolume: (step) => { sent.push(step); return wait(); } },
        canWrite: () => true,
      },
      model: { shown: () => 'dac', part: () => null },
      climb: { cancel() {}, paint() {} },
    };
    const knob = dom.document.createElement('sv-knob');
    Object.assign(knob.dataset, {
      lo: '0', hi: '100', raw: '40', target: '', cap: '', risk: '', inert: 'false', computer: String(computer),
    });
    knob.innerHTML = '<svg class="dial"><path class="track"></path></svg><p class="sub"></p>'
      + '<div class="notes"><div class="slot"></div><div class="rest"></div></div>';
    dom.document.body.append(knob);
    const dial = knob.querySelector('svg.dial');
    const key = (name) => dial.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true }));
    return {
      knob,
      up: () => key('ArrowUp'),
      down: () => key('ArrowDown'),
      land,
      wheel: () => knob.querySelector('svg.dial').dispatchEvent(
        new dom.window.WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }),
      ),
      read: (raw, target = null) => knob.update({
        raw, target, risk: null, cap: null, text: `${raw}`, muted: false, aria: `${raw}`, notes: [],
      }),
      sent: () => sent,
      froms: () => froms,
      stop: () => { knob.remove(); ember.signal = null; mount.abort(); },
    };
  },
};

/** Paper's or Signal's wire, its writes never answered. */
function slider(wire, more) {
  const vol = level(40);
  const { core, act, live, sent } = stubCore(vol);
  const froms = [];
  const { wait, land } = answers();
  core.actions.setVolume = (step, o) => { sent.push(step); froms.push(o.from); return wait(); };
  let hear = () => {};
  live.onReading = (_name, fn) => { hear = fn; };
  const { box, fire } = fakeBox({ dataset: {} });
  const control = new AbortController();
  const view = { asked: null, get now() { return Date.now(); }, state: 'open' };
  wire({ root: { querySelector: () => box }, core, live, act, view, signal: control.signal, ...more });
  return {
    up: () => fire('keydown', { key: 'ArrowUp' }),
    down: () => fire('keydown', { key: 'ArrowDown' }),
    land,
    read: (raw, target = null) => { Object.assign(vol, { raw, target }); hear(); },
    sent: () => sent,
    froms: () => froms,
    stop: () => control.abort(),
  };
}

for (const [name, make] of Object.entries(themes)) {
  await ok(`${name}_a_press_after_another_hand_lowered_the_volume_goes_on_from_there`, async () => {
    const r = make();
    try {
      for (let i = 0; i < 3; i++) r.up();
      await tick();
      assert.equal(r.sent().at(-1), 43);
      // the device reads the step asked, then another hand's, before the write is answered
      r.read(43);
      r.read(20);
      r.up();
      await tick();
      assert.equal(r.sent().at(-1), 21, `${r.sent()}`);
    } finally {
      r.stop();
    }
  });
}

for (const [name, make] of Object.entries(themes)) {
  await ok(`${name}_a_step_of_its_own_read_after_the_next_ones_answer_costs_no_press`, async () => {
    const r = make();
    try {
      for (const raw of [41, 42]) {
        r.up();
        await tick();
        await r.land(raw);
      }
      r.read(41);
      r.up();
      await tick();
      assert.deepEqual([r.sent().at(-1), r.froms().at(-1)], [43, 42]);
      await r.land(43);
      // the device reads it; what it reads after that is another hand's, though the page asked it once
      r.read(43);
      r.read(42);
      r.up();
      await tick();
      assert.deepEqual([r.sent().at(-1), r.froms().at(-1)], [43, 42], 'another hand turned it down to 42');
      await r.land(43);
      r.read(20);
      r.up();
      await tick();
      assert.deepEqual([r.sent().at(-1), r.froms().at(-1)], [21, 20]);
    } finally {
      r.stop();
    }
  });
}

for (const [name, make] of Object.entries(themes)) {
  await ok(`${name}_a_climbs_reading_heard_late_stands_for_where_it_goes`, async () => {
    const r = make();
    try {
      for (let i = 0; i < 5; i++) r.up();
      await tick();
      await r.land(45);
      // from below any step the page asked
      r.read(30, 45);
      r.up();
      await tick();
      assert.deepEqual([r.sent().at(-1), r.froms().at(-1)], [46, 45]);
      await r.land(46);
      // still the climb to 45, heard after the answer that moved it on
      r.read(31, 45);
      r.up();
      await tick();
      assert.deepEqual([r.sent().at(-1), r.froms().at(-1)], [47, 46]);
    } finally {
      r.stop();
    }
  });
}

await ok('ember_a_drag_right_after_another_goes_on_from_where_that_one_ended', async () => {
  const r = themes.ember();
  try {
    for (const raw of [41, 42, 43]) {
      r.up();
      await tick();
      await r.land(raw);
    }
    r.read(41);
    r.knob.touch();
    r.knob.move(1);
    await tick();
    assert.deepEqual([r.sent().at(-1), r.froms().at(-1)], [44, 43]);
    // a step above three quarters may be the target of a climb, which a touch ends: not gone on from
    r.knob.asker.ask(90);
    r.knob.touch();
    r.knob.move(1);
    await tick();
    assert.deepEqual([r.sent().at(-1), r.froms().at(-1)], [42, 41]);
  } finally {
    r.stop();
  }
});

await ok('ember_the_computers_volume_goes_on_from_the_reading_after_an_answer_whatever_it_reads', async () => {
  // its writes name no step they were counted from: a press above another hand's level would undo it
  const r = themes.ember(true);
  try {
    for (const raw of [41, 42, 43]) {
      r.up();
      await tick();
      await r.land(raw);
    }
    r.read(41);
    r.up();
    await tick();
    assert.equal(r.sent().at(-1), 42);
    r.read(20);
    r.down();
    await tick();
    assert.equal(r.sent().at(-1), 19);
    r.knob.touch();
    assert.equal(r.knob.view.asked, null);
  } finally {
    r.stop();
  }
});

// The daemon goes from another hand's level by the press alone, so each press names the step it was
// counted from: the step asked before it, though the page reads the other hand's level by then.
for (const [name, up] of [...Object.keys(themes).map((theme) => [theme, 'up']), ['ember', 'wheel']]) {
  await ok(`${name}_a_press_by_${up === 'up' ? 'key' : up}_names_the_step_it_was_counted_from`, async () => {
    const r = themes[name]();
    try {
      r[up]();
      await tick();
      r.read(20);
      r[up]();
      await tick();
      assert.deepEqual([r.sent(), r.froms()], [[41, 42], [40, 41]]);
    } finally {
      r.stop();
    }
  });
}

/** Paper's or Signal's wire over the real store and actions, the volume shown at `raw` of 100
 * steps: the finger goes `down(at)` on the needle at step `at`, `move(to)` and `up()`, `read(raw)`
 * is a reading of the stream, `posts` the bodies posted for the volume. `lands(raw)` is the step
 * the daemon answers a level asked for with (optional). */
function finger(wire, raw, more = {}, lands = null) {
  const window = new EventTarget();
  const posts = [];
  const volume = { ...level(raw), key: 'volume', text: `${raw}` };
  const viewer = { signed_in: true, guest: false, writes: true, read_only: null };
  const device = { name: 'DAC', url: 'dac', volume, controls: [], tone: null, facts: {} };
  const store = createStore({
    v: 1, viewer, fleet: { devices: [], hops: [] }, shown: 'dac', device, followed: {}, card: null,
    host: null, strip: null,
  }, { signedOut() {}, fetch: async () => ({ status: 200, json: async () => ({}) }) });
  store.setState('open');
  const actions = createActions({
    store,
    post: async (path, body) => {
      if (path.endsWith('/volume')) posts.push(body);
      if (body.hold || !lands) return { ok: true, status: 204 };
      return { ok: true, status: 200, landed: { raw: lands(body.raw) } };
    },
    toast() {},
    history: { pushState() {} },
    location: { assign() {} },
    needs: () => [],
    held: createHold(window),
  });
  const track = {
    dataset: {}, closest: () => null, getBoundingClientRect: () => ({ left: 0, width: 100 }),
  };
  const { box, fire } = fakeBox(track);
  box.setPointerCapture = () => {};
  const readings = [];
  const live = {
    onReading: (_name, fn) => readings.push(fn), onSwitch() {}, draw() {}, freeze() {},
  };
  const act = { act: (_name, _step, fn) => fn(actions) };
  const core = { model: store, computer: { side: () => 'device' }, actions, repeat: () => ({ end() {} }) };
  const control = new AbortController();
  const view = { asked: null, get now() { return Date.now(); }, state: 'open' };
  wire({ root: { querySelector: () => box }, core, live, act, view, signal: control.signal, ...more });
  const at = (type, clientX) => {
    window.dispatchEvent(Object.assign(new Event(type), { isPrimary: true }));
    fire(type, { pointerId: 1, isPrimary: true, pointerType: 'touch', clientX });
  };
  return {
    posts,
    down: async (step) => { at('pointerdown', step); await tick(); },
    move: async (step) => { at('pointermove', step); await tick(); },
    up: async (step) => { at('pointerup', step); await tick(); },
    read: (to) => {
      store.applyPart('dac', 'volume', { ...volume, raw: to, text: `${to}` });
      for (const fn of readings) fn();
    },
    stop: () => control.abort(),
  };
}

for (const [name, wire, more] of [
  ['paper', wirePaper, {}], ['signal', wireSignal, { keep: { take() {}, drop() {} } }],
]) {
  await ok(`${name}_a_press_on_the_step_shown_tells_the_daemon_where_the_finger_is`, async () => {
    const r = finger(wire, 90, more);
    try {
      await r.down(90);
      const { drag } = r.posts[0];
      assert.equal(typeof drag, 'number');
      assert.deepEqual(r.posts, [{ raw: 90, drag, hold: true }], 'nothing is asked');
      // the device turns out to be lower, and the finger goes on down
      r.read(30);
      await r.move(88);
      assert.deepEqual(r.posts.slice(1), [{ raw: 88, drag }], 'the same drag');
      await r.up(88);
      await r.down(30);
      assert.equal(r.posts.length, 3);
      assert.notEqual(r.posts.at(-1).drag, drag, 'the next press is another drag');
    } finally {
      r.stop();
    }
  });

  await ok(`${name}_a_finger_that_comes_down_to_the_level_read_tells_the_daemon_once`, async () => {
    // A knob is turned down to 40 under the finger, which the daemon does not follow above it.
    let turned = false;
    const r = finger(wire, 60, more, (to) => (turned ? to : Math.min(to, 40)));
    try {
      await r.down(60);
      const { drag } = r.posts[0];
      r.read(40);
      // it comes down to that level, rests there and goes up again
      for (const to of [58, 41, 40, 40, 40.2]) await r.move(to);
      const there = { raw: 40, drag, hold: true };
      assert.deepEqual(r.posts.slice(1), [{ raw: 58, drag }, { raw: 41, drag }, there]);
      turned = true;
      await r.move(45);
      r.read(45);
      await r.move(45);
      assert.deepEqual(r.posts.slice(4), [{ raw: 45, drag }], 'it knows where that is');
      await r.up(45);
      await r.down(45);
      const next = r.posts[5].drag;
      assert.notEqual(next, drag);
      assert.deepEqual(r.posts.slice(5), [{ raw: 45, drag: next, hold: true }], 'the next press');
    } finally {
      r.stop();
    }
  });
}

// ---- a `+` kept down before a device that walks its volume ----

/** What a hand on the button `el` of `window` does to the volume, by the real wire: `button(by, held)` is a
 * press of the pointer, or a step the core's repeat takes after one, and `enter(by, held)` a press of Enter,
 * or one the system repeats, with the click a browser makes of it. `el(by)` gives the button. */
function onButtons(core, window, el) {
  let step = null;
  core.repeat = (_event, options) => { step = options.step; step(options.el, false); return { end() {} }; };
  return {
    button(by, held) {
      if (held) step(el(by), true);
      else {
        el(by).dispatchEvent(Object.assign(new window.MouseEvent('pointerdown', {
          bubbles: true, cancelable: true, button: 0,
        }), { isPrimary: true, pointerId: 1, pointerType: 'mouse' }));
      }
    },
    enter(by, held) {
      el(by).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', repeat: held, bubbles: true, cancelable: true }));
      el(by).dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 0 }));
    },
  };
}

/** Each theme's hands on a volume at 40 that says `more`, its writes never answered: `sent()` is the steps
 * asked of the core, and every other entry a hand, `(by, held)`. */
const kept = {
  paper: (more) => sliderHands(wirePaper, 'p-volume', more),
  signal: (more) => sliderHands(wireSignal, 'sg-open', more, { keep: { take() {}, drop() {} } }),
  night_drive: (more) => {
    const r = dashOn(40, more);
    const hands = onButtons(r.core, r.window, (by) => r.doc.querySelector(`[data-act="volume-${by > 0 ? 'up' : 'down'}"]`));
    return { sent: () => r.sent, stop: r.stop, hands };
  },
  ember: (more) => {
    const sent = [];
    const mount = new AbortController();
    Object.assign(globalThis, { document: dom.document, window: dom.window });
    ember.signal = mount.signal;
    ember.core = {
      actions: { setVolume: (step) => { sent.push(step); return new Promise(() => {}); }, canWrite: () => true },
      model: { shown: () => 'dac', part: () => null },
      climb: { cancel() {}, paint() {} },
    };
    const text = (raw) => `${raw} dB`;
    const texts = Array.from({ length: 101 }, (_, raw) => text(raw));
    const box = dom.document.createElement('div');
    box.innerHTML = PARTS.volume({
      inert: false,
      volume: {
        ...level(40), key: 'volume', mute: 'mute', text: text(40), target_text: null, silence: true, risk: null,
        texts, db: texts.map((_, raw) => raw), marks: [], readout: '40', unit: 'dB', sub: null, notes: [],
        room: false, aria: text(40), ...more,
      },
    }, {});
    dom.document.body.append(box);
    const knob = box.querySelector('sv-knob');
    const dial = knob.querySelector('svg.dial');
    const hands = onButtons(ember.core, dom.window, (by) => knob.querySelector(`.step[data-step="${by}"]`));
    const key = (name) => (by, held) => dial.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: name[by > 0 ? 0 : 1], repeat: held, bubbles: true }),
    );
    return {
      sent: () => sent,
      stop: () => { box.remove(); ember.signal = null; mount.abort(); },
      hands: { ...hands, key: key(['ArrowUp', 'ArrowDown']), page_key: (by, held) => knob.step(by, held) },
      wheel: (by) => dial.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: -100 * by, bubbles: true, cancelable: true })),
    };
  },
};

/** Paper's or Signal's wire over a real `−` and `+` and the slider's element, in the box `id`. */
function sliderHands(wire, id, more, extra = {}) {
  const box = dom.document.createElement('div');
  box.id = id;
  box.innerHTML = '<div id="sg-volume"><div id="p-ruler"><div id="p-needle" tabindex="0"></div></div>'
    + '<div id="sg-vtrack" tabindex="0"></div><button id="minus" data-act="volume-down">−</button>'
    + '<button id="plus" data-act="volume-up">+</button></div>';
  dom.document.body.append(box);
  const { core, act, live, sent } = stubCore(level(40, more));
  const steps = () => sent.map(([step]) => step);
  core.actions.setVolume = (step, o) => { sent.push([step, o.device]); return new Promise(() => {}); };
  const [minus, plus, slider] = ['#minus', '#plus', id === 'p-volume' ? '#p-needle' : '#sg-vtrack']
    .map((selector) => box.querySelector(selector));
  // the wire finds no drawing to bring up to date: the steps alone are looked at
  box.querySelector = () => null;
  const hands = onButtons(core, dom.window, (by) => (by > 0 ? plus : minus));
  const control = new AbortController();
  const view = { asked: null, get now() { return Date.now(); }, state: 'open' };
  wire({ root: { querySelector: () => box }, core, live, act, view, signal: control.signal, ...extra });
  // Paper's buttons step on a click alone: a pointer kept down on one is one step
  if (id === 'p-volume') delete hands.button;
  return {
    sent: steps,
    stop: () => { control.abort(); box.remove(); },
    hands: {
      ...hands,
      key: (by, held) => slider.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: by > 0 ? 'ArrowUp' : 'ArrowDown', repeat: held, bubbles: true, cancelable: true,
      })),
    },
  };
}

const WALKS = { walk_step_ms: 300 };
for (const [name, make] of Object.entries(kept)) {
  const names = (() => { const r = make(WALKS); r.stop(); return Object.keys(r.hands); })();
  for (const hand of names) {
    await ok(`${name}_a_plus_kept_down_by_${hand}_stops_2_steps_ahead_of_a_device_that_walks`, async () => {
      const steps = async (more, by, held) => {
        const r = make(more);
        try {
          r.hands[hand](by, false);
          for (let i = 0; i < 6; i++) r.hands[hand](by, held);
          await tick();
          return r.sent();
        } finally {
          r.stop();
        }
      };
      const every = (by) => [1, 2, 3, 4, 5, 6, 7].map((i) => 40 + i * by);
      assert.deepEqual(await steps(WALKS, 1, true), [41, 42], '+');
      assert.deepEqual(await steps(WALKS, 1, false), every(1), 'taps');
      assert.deepEqual(await steps(WALKS, -1, true), every(-1), 'a − kept down');
      assert.deepEqual(await steps({}, 1, true), every(1), 'a device that does not walk');
    });
  }
}

await ok('ember_five_notches_of_the_wheel_are_five_steps_also_on_a_device_that_walks', async () => {
  const r = kept.ember(WALKS);
  try {
    for (let i = 0; i < 5; i++) r.wheel(1);
    await tick();
    assert.deepEqual(r.sent(), [41, 42, 43, 44, 45]);
  } finally {
    r.stop();
  }
});

console.log(`${n} core-volume-wires checks passed`);
