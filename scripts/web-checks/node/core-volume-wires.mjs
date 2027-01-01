/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the volume as each theme wires it: the theme's REAL wire (Paper's and Signal's
// volume-wire.js, Night drive's and Void Garden's dash-wire.js, Ember's knob.js) over the core's real
// store, hand and actions. Every way a hand has there (keys, buttons, the wheel, a dial, a finger on the
// slider) is the gesture it should be in what is posted, whatever the volume reads, and the step the core
// draws is the one on the screen. A `+` kept down stops 2 steps ahead of a device that walks its volume,
// and a tap, the wheel and a `−` never do. Ember's knob on the computer's volume keeps its own way.
// Run: node core-volume-wires.mjs
import assert from 'node:assert/strict';
import { page as domPage } from './dom.mjs';
import { level, tick, volumePage, wordsOf } from './volume-rig.mjs';
import * as freeze from '../../../bins/svolderd/web/core/freeze.js';
import { volume as paperVolume } from '../../../bins/svolderd/web/themes/paper/draw/volume.js';
import { volumeBox } from '../../../bins/svolderd/web/themes/signal/draw/volume.js';

const dom = domPage('<div id="nightdrive"><span id="nd-switch"></span><div id="nd-dash"></div></div>'
  + '<div id="voidgarden"><div id="vg-dash"></div><div id="vg-card" hidden></div></div><div id="p-volume"></div>'
  + '<div id="sg-open"><div id="sg-volume"></div></div><div id="ember"></div>');
const { document: doc, window: win } = dom;
win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
Object.assign(globalThis, {
  window: win,
  document: doc,
  HTMLElement: win.HTMLElement,
  customElements: win.customElements,
  Node: win.Node,
  AbortController: win.AbortController,
  CSS: { escape: (text) => String(text) },
  requestAnimationFrame: () => 0,
  cancelAnimationFrame() {},
});
const { wireVolume: wirePaper } = await import('../../../bins/svolderd/web/themes/paper/volume-wire.js');
const { wireDevice: wirePaperDevice } = await import('../../../bins/svolderd/web/themes/paper/device-wire.js');
const { wireVolume: wireSignal } = await import('../../../bins/svolderd/web/themes/signal/volume-wire.js');
const { dropPresses, steadyVolume, whilePressed } = await import('../../../bins/svolderd/web/core/page-mood.js');
const { wireDash: wireNight } = await import('../../../bins/svolderd/web/themes/nightdrive/dash-wire.js');
const { wireDash: wireVoid } = await import('../../../bins/svolderd/web/themes/voidgarden/dash-wire.js');
const { ember } = await import('../../../bins/svolderd/web/themes/ember/bind.js');
await import('../../../bins/svolderd/web/themes/ember/knob.js');
const { PARTS } = await import('../../../bins/svolderd/web/themes/ember/draw/parts.js');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const press = (by, shape = {}) => ({ do: 'press', by, ...shape });
const act = { act: (_field, _value, call) => call(act.actions) };

const mouse = (type, more = {}, extra = {}) => Object.assign(new win.MouseEvent(type, {
  bubbles: true, cancelable: true, button: 0, buttons: 1, ...more,
}), { isPrimary: true, pointerId: 1, pointerType: 'mouse', ...extra });

/** The hands on the two buttons `el(by)`: the pointer (the first press, then the steps of the core's hold)
 * and Enter (the first, then the ones the system repeats, each with the click a browser makes of it). */
function onButtons(core, el) {
  let step = null;
  core.repeat = (_event, options) => { step = options.step; step(options.el, false); return { end() {} }; };
  return {
    button(by, held) {
      if (held) step(el(by), true);
      else el(by).dispatchEvent(mouse('pointerdown'));
    },
    enter(by, held) {
      el(by).dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', repeat: held, bubbles: true, cancelable: true }));
      el(by).dispatchEvent(new win.MouseEvent('click', { bubbles: true, detail: 0 }));
    },
  };
}

const keyOn = (el) => (name, repeat = false) => el().dispatchEvent(
  new win.KeyboardEvent('keydown', { key: name, repeat, bubbles: true, cancelable: true }),
);
const arrows = (key) => (by, held) => key(by > 0 ? 'ArrowUp' : 'ArrowDown', held);

/** Paper's or Signal's volume, drawn and wired: the track is 100 px wide, a step a pixel. */
function slider(p, id, draw, wire, names, more) {
  const { core } = p;
  const box = doc.getElementById(id);
  const section = box.querySelector('#sg-volume') ?? box;
  const view = {
    get now() { return Date.now(); }, state: 'open', phone: () => false, step: () => core.volume.step(), computer: core.computer,
  };
  section.innerHTML = draw(view);
  const track = () => section.querySelector(names.track);
  track().getBoundingClientRect = () => ({ left: 0, width: 100 });
  box.setPointerCapture = () => {};
  const switched = [];
  const live = {
    onReading() {}, onSwitch: (fn) => switched.push(fn), draw() {}, freeze() {},
  };
  const control = new AbortController();
  act.actions = core.actions;
  const buttons = onButtons(core, (by) => section.querySelector(`[data-act="volume-${by > 0 ? 'up' : 'down'}"]`));
  wire({
    root: { querySelector: () => box }, core, live, act, view, signal: control.signal, keep: { take() {}, drop() {} }, ...more,
  });
  const slid = () => section.querySelector(names.slider);
  const key = keyOn(slid);
  const at = (type, on) => (step) => on().dispatchEvent(mouse(type, { clientX: step }));
  return {
    hands: { ...buttons, key: arrows(key) },
    home: () => key('Home'),
    page: (by) => key(by > 0 ? 'PageUp' : 'PageDown'),
    said: () => [Number(slid().getAttribute('aria-valuenow')), section.querySelector(names.num).textContent],
    down: (step, on = names.track) => at('pointerdown', () => section.querySelector(on))(step),
    move: at('pointermove', track),
    up: at('pointerup', track),
    grip: names.grip,
    switched: () => switched.forEach((fn) => fn()),
    stop: () => control.abort(),
  };
}

const themes = {
  paper(p) {
    const made = slider(p, 'p-volume', (view) => paperVolume(p.store.page(), p.store.device(), view), wirePaper,
      { track: '#p-ruler', slider: '#p-needle', grip: '#p-needle', num: '.p-num' });
    // its buttons step on a click alone: a pointer kept down on one is one step
    delete made.hands.button;
    return made;
  },
  signal: (p) => slider(p, 'sg-open', (view) => volumeBox(p.store.device(), view), wireSignal,
    { track: '#sg-vtrack', slider: '#sg-vtrack', grip: '#sg-knob', num: '.sg-num' }),
  night_drive(p) {
    const { core, store } = p;
    const control = new AbortController();
    act.actions = core.actions;
    Object.assign(core.computer, {
      view: () => null, bypassOf: () => null, on: () => () => {}, offered: () => false,
    });
    core.eq = { bands: { wheelSteps: () => 1 } };
    core.frame = { covered: () => false, toast() {} };
    const buttons = onButtons(core, (by) => doc.querySelector(`#nd-dash [data-act="volume-${by > 0 ? 'up' : 'down'}"]`));
    const wired = wireNight({
      root: doc.body, core, act, live: { freeze() {}, thaw() {}, draw() {} }, view: { state: 'open', phone: () => false }, signal: control.signal,
    });
    wired.draw(store.page());
    return { hands: buttons, stop: () => control.abort() };
  },
  void_garden(p) {
    const { core } = p;
    const control = new AbortController();
    Object.assign(core.computer, { view: () => null, on: () => () => {}, offered: () => false });
    Object.assign(core, {
      freeze, prefs: null, frame: { covered: () => false, fade() {} }, driver: { controls: {} },
      lifecycle: { watchVisible: () => ({ stop() {} }) }, router: { state: () => ({}) },
    });
    const buttons = onButtons(core, (by) => doc.querySelector(by > 0 ? '#vg-vup' : '#vg-vdown'));
    const wired = wireVoid({
      page: doc.getElementById('voidgarden'), core, signal: control.signal, prefs: null, steps: new EventTarget(),
    }, { now: Date.now });
    return {
      hands: { ...buttons, key: (by, held) => wired.nudge(by, undefined, held) },
      said: () => [null, doc.getElementById('vg-vol').textContent.replace(/ ?dB$/, '')],
      stop: () => control.abort(),
    };
  },
  ember(p, computer = null) {
    const { core, store } = p;
    const mount = new AbortController();
    ember.signal = mount.signal;
    ember.core = core;
    const box = doc.getElementById('ember');
    box.innerHTML = PARTS.volume(store.device(), store.page(), { computer });
    const knob = box.querySelector('sv-knob');
    const dial = knob.querySelector('svg.dial');
    // the dial is 260 by 220, so its centre is at (130, 116) and its track has a radius of 80
    dial.getBoundingClientRect = () => ({ left: 0, top: 0, width: 260, height: 220 });
    dial.setPointerCapture = () => {};
    doc.createRange = () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ left: -9, right: -9, top: -9, bottom: -9 }) });
    const buttons = onButtons(core, (by) => knob.querySelector(`.step[data-step="${by}"]`));
    const off = [
      store.on('volume', (data) => knob.update(data)),
      core.volume.on(() => knob.follow()),
    ];
    const key = keyOn(() => dial);
    const at = (type) => (x, y) => dial.dispatchEvent(mouse(type, { clientX: x, clientY: y }));
    return {
      knob,
      hands: { ...buttons, key: arrows(key), page_key: (by, held) => knob.step(by, held) },
      home: () => key('Home'),
      page: (by) => key(by > 0 ? 'PageUp' : 'PageDown'),
      wheel: (by) => dial.dispatchEvent(new win.WheelEvent('wheel', { deltaY: -100 * by, bubbles: true, cancelable: true })),
      said: () => [null, knob.querySelector('.big .num').textContent],
      down: at('pointerdown'),
      move: at('pointermove'),
      up: at('pointerup'),
      stop: () => {
        off.forEach((end) => end());
        ember.signal = null;
        mount.abort();
        box.replaceChildren();
      },
    };
  },
};

/** The theme `name` over a volume at `raw`; `play(r, p)` has its hands and the page. */
async function on(name, raw, options, play) {
  const p = volumePage(raw, options);
  const r = themes[name](p);
  try {
    await play(r, p);
  } finally {
    r.stop();
  }
}

const NAMES = Object.keys(themes);
const TRACKS = ['paper', 'signal'];

for (const name of NAMES) {
  await ok(`${name}_every_step_of_a_hand_is_a_press_whatever_the_volume_reads`, async () => {
    const hands = await new Promise((done) => { on(name, 40, {}, (r) => done(Object.keys(r.hands))); });
    for (const hand of hands) {
      await on(name, 40, {}, async (r, p) => {
        r.hands[hand](1, false);
        // the device reads the step asked, then another hand's
        p.read(41);
        p.read(20);
        r.hands[hand](1, false);
        r.hands[hand](-1, false);
        await tick();
        assert.deepEqual(p.did(), [press(1), press(1), press(-1)], hand);
      });
    }
  });

  await ok(`${name}_a_press_down_at_the_lowest_step_and_one_before_any_reading_are_sent`, async () => {
    for (const raw of [0, null]) {
      await on(name, raw, {}, async (r, p) => {
        r.hands.enter(-1, false);
        await tick();
        assert.deepEqual(p.did(), [press(-1)], String(raw));
      });
    }
  });

  await ok(`${name}_a_plus_kept_down_stops_2_steps_ahead_of_a_device_that_walks`, async () => {
    const hands = await new Promise((done) => { on(name, 40, {}, (r) => done(Object.keys(r.hands))); });
    for (const hand of hands) {
      const steps = async (more, by, held) => {
        let did = 0;
        await on(name, 40, { more }, async (r, p) => {
          r.hands[hand](by, false);
          for (let i = 0; i < 6; i++) r.hands[hand](by, held);
          await tick();
          assert.ok(p.did().every((one) => one.do === 'press' && one.by === by));
          did = p.did().length;
        });
        return did;
      };
      assert.equal(await steps({ walk_step_ms: 300 }, 1, true), 2, `${hand}: +`);
      assert.equal(await steps({ walk_step_ms: 300 }, 1, false), 7, `${hand}: taps`);
      assert.equal(await steps({ walk_step_ms: 300 }, -1, true), 7, `${hand}: a − kept down`);
      assert.equal(await steps({}, 1, true), 7, `${hand}: a device that does not walk`);
    }
  });

  await ok(`${name}_a_viewer_who_may_not_write_is_told_so_and_nothing_goes_out`, async () => {
    await on(name, 40, { viewer: { guest: true, writes: false, signed_in: false }, device: { inert: true } }, async (r, p) => {
      r.hands.enter?.(1, false);
      r.hands.key?.(1, false);
      r.home?.();
      if (TRACKS.includes(name)) r.down(60);
      await tick();
      assert.deepEqual(p.posts, []);
      // Ember's knob takes nothing at all from one who may not write
      if (name !== 'ember') assert.ok(p.toasts.length > 0);
    });
  });
}

for (const name of ['paper', 'signal', 'ember']) {
  await ok(`${name}_home_is_the_lowest_level_whatever_is_drawn_and_a_page_key_one_press`, async () => {
    const [up, down] = name === 'ember' ? [8, -8] : [10, -10];
    await on(name, 40, {}, async (r, p) => {
      r.home();
      r.home();
      r.page(1);
      r.page(-1);
      await tick();
      assert.deepEqual(p.did(), [
        { do: 'level', raw: 0, shown: 40 }, { do: 'level', raw: 0, shown: 0 }, press(up), press(down),
      ]);
    });
    await on(name, null, {}, async (r, p) => {
      r.home();
      await tick();
      assert.deepEqual(p.did(), [{ do: 'level', raw: 0, shown: 100 }], 'before any reading it only lowers');
    });
  });
}

for (const name of ['paper', 'signal', 'void_garden', 'ember']) {
  await ok(`${name}_draws_the_step_the_core_draws`, async () => {
    await on(name, 40, {}, async (r, p) => {
      const said = (step) => assert.deepEqual(r.said(), [r.said()[0] === null ? null : step, String(step)]);
      said(40);
      r.hands.key(1, false);
      r.hands.key(1, false);
      said(42);
      await tick();
      // svolderd says where it goes: another hand has turned it down before
      p.goal(22);
      said(22);
      p.read(20);
      p.read(22);
      said(22);
      p.goal(70);
      said(70);
    });
  });
}

for (const name of TRACKS) {
  await ok(`${name}_a_finger_on_the_handle_holds_it_and_pulls_it_along`, async () => {
    await on(name, 60, {}, async (r, p) => {
      r.down(60, r.grip);
      for (const step of [60.2, 58, 58.3, 41, 45]) {
        r.move(step);
        await tick();
      }
      r.up(45);
      assert.deepEqual(p.did(), [{ do: 'hold', raw: 60 }, { do: 'pull', raw: 58 }],
        'what waits behind the post that is out is one place');
      assert.equal(p.core.volume.step(), 45);
    });
  });

  await ok(`${name}_a_finger_elsewhere_is_a_touch_at_that_level_and_then_a_drag`, async () => {
    await on(name, 60, { more: { cap: 80 } }, async (r, p) => {
      r.down(30);
      r.up(30);
      r.down(95);
      await tick();
      assert.deepEqual(p.did(), [
        { do: 'level', raw: 30, shown: 60 }, { do: 'hold', raw: 30 }, { do: 'level', raw: 80, shown: 30 }, { do: 'hold', raw: 95 },
      ]);
    });
  });

  await ok(`${name}_a_finger_on_a_climbing_handle_ends_the_climb_and_holds_it_where_the_volume_is`, async () => {
    await on(name, 40, {}, async (r, p) => {
      p.goal(90);
      p.read(50, 90);
      assert.equal(r.said()[0], 90);
      r.down(90, r.grip);
      assert.equal(r.said()[0], 50);
      r.move(90);
      r.move(88);
      await tick();
      assert.deepEqual(p.did(), [{ do: 'stop' }, { do: 'hold', raw: 50 }, { do: 'pull', raw: 48 }]);
    });
  });

  await ok(`${name}_the_handle_stays_under_a_finger_that_rests_until_it_moves_or_lets_go`, async () => {
    for (const other of [90, 20]) {
      await on(name, 60, {}, async (r, p) => {
        const said = () => r.said()[0];
        r.down(60, r.grip);
        r.move(50);
        await tick();
        p.goal(50);
        assert.equal(said(), 50);
        // another hand's word, and its reading
        p.goal(other);
        p.read(other);
        assert.equal(said(), 50, `${other}: the finger rests`);
        r.up(50);
        assert.equal(said(), other, `${other}: let go`);
        r.down(other, r.grip);
        await tick();
        p.goal(other);
        p.goal(40);
        assert.equal(said(), other);
        r.move(other + 1);
        assert.equal(said(), p.core.volume.step(), `${other}: moved on`);
        assert.ok(said() <= 40, 'and nothing is drawn that no hand asked for');
      });
    }
  });

  await ok(`${name}_a_finger_that_pulls_above_another_hands_lower_volume_draws_that_volume`, async () => {
    await on(name, 60, {}, async (r, p) => {
      r.down(60, r.grip);
      r.move(62);
      await tick();
      p.goal(62);
      // the pull is taken and changes nothing: only the goal says so
      r.move(65);
      await tick();
      p.goal(30);
      assert.equal(r.said()[0], 30);
      r.move(66);
      assert.equal(r.said()[0], 30, 'and at once with the next');
    });
  });

  await ok(`${name}_a_drag_ends_where_another_device_is_shown`, async () => {
    await on(name, 60, {}, async (r, p) => {
      r.down(60, r.grip);
      r.switched();
      r.move(80);
      await tick();
      assert.deepEqual(p.did(), [{ do: 'hold', raw: 60 }]);
    });
  });
}

await ok('ember_a_notch_of_the_wheel_is_a_press_also_on_a_device_that_walks_and_at_the_ends', async () => {
  for (const raw of [40, 0, 100]) {
    await on('ember', raw, { more: { walk_step_ms: 300 } }, async (r, p) => {
      for (let i = 0; i < 5; i++) r.wheel(1);
      r.wheel(-1);
      await tick();
      assert.deepEqual(p.did(), [...Array(5).fill(press(1)), press(-1)], String(raw));
    });
  }
});

await ok('ember_a_turn_of_the_dial_is_presses_and_a_click_on_the_ring_a_level', async () => {
  await on('ember', 40, {}, async (r, p) => {
    // up and down in the centre: 240 px are the whole range
    r.down(130, 116);
    r.move(130, 109);
    r.move(130, 109 - 12);
    r.move(130, 109 + 12);
    r.up(130, 121);
    await tick();
    assert.equal(p.did().reduce((sum, one) => sum + one.by, 0), -2);
    assert.ok(p.did().every((one) => one.do === 'press'));
  });
  await on('ember', 40, {}, async (r, p) => {
    // the top of the ring is the middle of the range
    r.down(130, 36);
    r.up(130, 36);
    await tick();
    assert.deepEqual(p.did(), [{ do: 'level', raw: 50, shown: 40 }]);
  });
});

await ok('ember_a_touch_ends_a_climb_and_its_words_and_they_come_back_if_the_stop_is_lost', async () => {
  await on('ember', 40, {}, async (r, p) => {
    const said = [];
    p.core.climb = { cancel: (to) => said.push(to), paint: () => said.push('painted') };
    p.goal(90);
    p.read(50, 90, { target_text: '90 dB' });
    assert.equal(r.knob.querySelector('.sub').textContent, 'to 90 dB');
    assert.ok(r.knob.querySelector('path.target'), 'the arc of the climb');
    r.down(130, 36);
    r.up(130, 36);
    assert.equal(r.knob.querySelector('path.target'), null);
    // a step of the climb that was on its way
    p.read(51, 90, { target_text: '90 dB' });
    assert.equal(r.knob.querySelector('path.target'), null);
    assert.equal(r.knob.querySelector('.sub').textContent, '');
    await tick();
    assert.deepEqual([p.did(), said], [[{ do: 'stop' }], [90]], 'the click that stops it asks for no level');
    p.store.setState('lost');
    p.store.emit('goal', { device: 'dac', raw: 90, n: 9, run: 'other', hands: [] });
    await tick();
    assert.deepEqual(said, [90, null, 'painted']);
  });
});

await ok('ember_the_computers_volume_keeps_its_own_ask', async () => {
  const p = volumePage(40);
  const sent = [];
  const waiting = [];
  const { computer } = p.core.actions;
  computer.setVolume = (pct) => { sent.push(pct); return new Promise((done) => { waiting.push(done); }); };
  p.core.model = { ...p.store, part: () => null };
  const r = themes.ember(p, {
    side: 'computer', writes: true, volume: { pct: 40, text: '40', unit: '%', muted: false, aria: '', boosted: false },
  });
  const answer = async (pct) => { waiting.at(-1)({ ok: true, status: 200, sent: pct }); await tick(); };
  const read = (pct) => r.knob.update({
    raw: pct, target: null, risk: null, cap: null, text: `${pct} %`, muted: false, aria: '', notes: [], unread: false,
  });
  try {
    for (const pct of [41, 42, 43]) {
      r.hands.key(1, false);
      assert.equal(sent.at(-1), pct);
      await answer(pct);
    }
    read(41);
    r.hands.key(1, false);
    assert.equal(sent.at(-1), 42, 'after the answer the reading counts');
    read(20);
    r.hands.key(-1, false);
    assert.equal(sent.at(-1), 19);
    r.down(130, 116);
    assert.equal(r.knob.view.asked, null, 'a touch goes on from the reading');
    r.home();
    assert.equal(sent.at(-1), 0);
    assert.deepEqual(p.did(), []);
  } finally {
    r.stop();
  }
});

assert.equal(wordsOf(level(3).raw), '3 dB');
/** Paper's volume on a sheet below the card, over the page `p`, both wired by the theme: it stands as far down as
 * the card was last drawn high (`draw(height, html)`), and `click` is a whole press of the mouse or of a finger. */
function paperSheet(p) {
  const sheet = doc.createElement('div');
  sheet.innerHTML = '<button id="above"></button><section id="p-card"></section>';
  const box = doc.getElementById('p-volume');
  box.replaceWith(sheet);
  sheet.append(box);
  const card = sheet.querySelector('#p-card');
  let height = 90;
  Object.defineProperty(box, 'offsetTop', { configurable: true, get: () => height });
  card.innerHTML = '<button class="p-w" data-act="use-computer">use this computer</button>';
  const r = slider(p, 'p-volume', (view) => paperVolume(p.store.page(), p.store.device(), view), wirePaper,
    { track: '#p-ruler', slider: '#p-needle', grip: '#p-needle', num: '.p-num' });
  const control = new AbortController();
  wirePaperDevice({
    root: sheet,
    core: {
      ...p.core, freeze: { keeper: () => ({ take() {}, dropLater() {} }) }, lifecycle: { watchVisible: () => ({ stop() {} }) },
    },
    live: {},
    act,
    signal: control.signal,
  });
  const say = (el, types, detail = 1) => types.forEach((type) => el.dispatchEvent(mouse(type, { clientX: 60, detail })));
  return {
    sheet,
    card,
    ruler: box.querySelector('#p-ruler'),
    word: (name) => box.querySelector(`[data-act="${name}"]`),
    say,
    click: (el) => say(el, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']),
    async draw(now, html) {
      height = now;
      card.innerHTML = html;
      await tick();
    },
    stop() {
      r.stop();
      control.abort();
      delete box.offsetTop;
      sheet.replaceWith(box);
    },
  };
}

await ok('papers_volume_hears_no_press_just_after_the_card_moved_it', async () => {
  const p = volumePage(40);
  const {
    sheet, ruler, word, say, click, draw, stop,
  } = paperSheet(p);
  let above = 0;
  sheet.querySelector('#above').addEventListener('click', () => { above++; });

  await draw(0, '');
  for (const el of [ruler, word('volume-up')]) {
    click(el);
    await tick();
    assert.deepEqual(p.did(), [], `a press aimed at the card that went is heard by nothing: ${el.outerHTML.slice(0, 60)}`);
  }
  click(sheet.querySelector('#above'));
  assert.equal(above, 1, 'what stands above the card did not move');
  say(word('volume-up'), ['click'], 0);
  await tick();
  assert.equal(p.did().at(-1).by, 1, 'a key is heard');

  await new Promise((done) => setTimeout(done, 550));
  // the card moves the sheet again while a press is down: that press is dropped to its end
  const before = p.posts.length;
  await draw(90, '<p>out of reach</p>');
  say(word('volume-up'), ['pointerdown', 'mousedown']);
  await draw(120, '<p>looking for it</p>');
  say(word('volume-up'), ['pointerup', 'mouseup', 'click']);
  await tick();
  assert.equal(p.posts.length, before, 'a press in the middle of two moves is dropped to its end');
  await new Promise((done) => setTimeout(done, 550));
  // the seconds of the card change no height
  await draw(120, '<p>looking for it, 3 s</p>');
  click(word('volume-up'));
  await tick();
  assert.ok(p.posts.length > before, 'after the half second a press is heard, also while the seconds count');
  stop();
});

await ok('a_tap_that_began_on_the_card_makes_it_no_louder_by_what_came_under_the_finger', async () => {
  // (the browser makes the click of a tap of what is under the finger at its end)
  const gestures = (by) => ['api/v1/devices/dac/volume/gestures', { from: 'page', gestures: [{ by, do: 'press', n: 1 }] }];
  const sets = {
    'volume-up': [], 'volume-down': [gestures(-1)], mute: [['api/v1/devices/dac/controls/mute', { value: true }]],
  };
  for (const [name, posts] of Object.entries(sets)) {
    const p = volumePage(40);
    const {
      sheet, card, word, say, draw, stop,
    } = paperSheet(p);
    const lifted = [];
    sheet.addEventListener('pointerup', (event) => lifted.push(event.target.dataset.act), { once: true });
    await draw(90, '<p>out of reach</p>');
    say(card.querySelector('p'), ['pointerdown']);
    await draw(0, '');
    say(word(name), ['pointerup', 'mousedown', 'mouseup', 'click']);
    await tick();
    assert.deepEqual(p.posts, posts, `its click on ${name}: nothing but what is quieter`);
    assert.deepEqual(lifted, [name], 'the release is heard');
    stop();
  }
});

await ok('a_press_of_mute_during_which_the_volume_moves_mutes', async () => {
  const p = volumePage(40);
  const { word, say, draw, stop } = paperSheet(p);
  await draw(0, '');
  say(word('mute'), ['pointerdown', 'mousedown']);
  await draw(20, '<p>a line</p>');
  say(word('mute'), ['pointerup', 'mouseup', 'click']);
  await tick();
  assert.deepEqual(p.posts, [['api/v1/devices/dac/controls/mute', { value: true }]]);
  stop();
});

await ok('paper_quieter_and_mute_are_heard_at_once_after_the_card_moved_them', async () => {
  const p = volumePage(40);
  const on = paperSheet(p);
  await on.draw(0, '');
  on.click(on.word('volume-down'));
  await tick();
  assert.deepEqual(p.did().map(({ by }) => by), [-1], 'quieter, one step');
  on.click(on.word('mute'));
  await tick();
  assert.deepEqual(p.posts.at(-1), ['api/v1/devices/dac/controls/mute', { value: true }], 'mute');
  on.stop();

  const silent = volumePage(40, { more: { muted: true } });
  const off = paperSheet(silent);
  await off.draw(0, '');
  off.click(off.word('mute'));
  await tick();
  assert.deepEqual(silent.posts, [], 'an unmute is dropped as what is louder is');
  off.stop();
});

await ok('a_volume_that_has_moved_hears_no_press_for_a_moment_whatever_moved_it', async () => {
  const at = doc.getElementById('ember');
  const was = at.innerHTML;
  at.innerHTML = '<p>a line</p><button id="above"></button><div><section class="vol"><button id="less"></button>'
    + '<button id="more"></button></section></div><button id="after"></button>';
  const line = at.firstChild;
  const box = at.querySelector('.vol');
  const stands = { around: 50, box: 200, keys: 60 };
  const page = { high: 1800, window: 800, scrolled: 1000 };
  const ofPage = { scrollHeight: 'high', clientHeight: 'window', scrollTop: 'scrolled' };
  for (const [name, of] of Object.entries(ofPage)) {
    Object.defineProperty(doc.documentElement, name, { configurable: true, get: () => page[of] });
  }
  const scrolls = () => doc.dispatchEvent(new win.Event('scroll'));
  Object.defineProperties(box, { offsetTop: { get: () => stands.box }, offsetParent: { value: box.parentElement } });
  Object.defineProperty(box.parentElement, 'offsetTop', { get: () => stands.around });
  for (const key of box.children) {
    Object.defineProperties(key, { offsetTop: { get: () => stands.keys }, offsetParent: { value: box } });
  }
  const control = new AbortController();
  const heard = [];
  at.addEventListener('click', (event) => heard.push(event.target.id));
  const all = () => {
    heard.length = 0;
    for (const el of at.querySelectorAll('button')) {
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((type) => el.dispatchEvent(mouse(type, { detail: 1 })));
    }
    return heard.join(' ');
  };
  const settle = () => new Promise((done) => setTimeout(done, 550));
  const whole = 'above less more after';

  steadyVolume(at, '.vol', (el) => el.id === 'less', control.signal);
  line.textContent = 'the same line, other words';
  await tick();
  assert.equal(all(), whole, 'what does not move it drops nothing');
  const moves = {
    'its line is longer': () => { stands.box += 25; line.textContent = 'a line that wraps'; },
    'a line is hidden': () => { stands.box -= 25; line.hidden = true; },
    'a class changes': () => { stands.box += 110; at.classList.toggle('waiting'); },
    'what it stands in moves': () => { stands.around -= 30; line.textContent = 'a line'; },
    'its keys move in it': () => { stands.keys += 20; line.textContent = ''; },
    'the phone is turned': () => { stands.box += 300; win.dispatchEvent(new win.Event('resize')); },
    'the page at its end is shorter': () => { page.high -= 80; page.scrolled -= 80; line.textContent = 'less'; },
    'the window at the end of the page is higher': () => {
      page.window += 60;
      page.scrolled -= 60;
      win.dispatchEvent(new win.Event('resize'));
    },
    'the page was shorter before anything was said': () => { page.high -= 50; page.scrolled -= 50; scrolls(); },
    'the page was laid out twice, and the browser has scrolled it': async () => {
      // (as it came the page was held still)
      stands.around += 40;
      page.high += 40;
      page.scrolled += 40;
      line.textContent = 'more above';
      await tick();
      assert.equal(all(), whole, 'held still, it hears every press');
      scrolls();
      page.scrolled -= 29;
      line.textContent = 'again';
    },
    'the volume comes from nothing': async () => {
      const home = box.parentElement;
      box.remove();
      await settle();
      home.append(box);
    },
  };
  for (const [what, move] of Object.entries(moves)) {
    await move();
    await tick();
    assert.equal(all(), 'above less after', `${what}: nothing makes it louder, all else is heard`);
    await settle();
    line.textContent += '.';
    await tick();
    assert.equal(all(), whole, `${what}: after the half second every press is heard, also while the page is drawn`);
  }
  const stays = {
    'a person scrolls': () => { page.scrolled -= 300; scrolls(); },
    'a person scrolls, the page is drawn before it is said': () => { page.scrolled += 120; line.textContent = 'drawn'; },
    'then the page is longer below': () => { scrolls(); page.high += 200; line.textContent = 'and so on'; },
    'something comes above, and the browser holds the page still': () => {
      stands.around += 90;
      page.high += 90;
      page.scrolled += 90;
      line.textContent = 'more above';
    },
    'and says so': scrolls,
    'a few pixels': () => { stands.box += 3; page.high += 3; line.textContent = 'rounded'; },
  };
  for (const [what, move] of Object.entries(stays)) {
    move();
    await tick();
    assert.equal(all(), whole, `${what}: it stands where it was, or where the person has put it, and hears every press`);
  }
  stands.box += 3;
  page.high += 3;
  line.textContent = 'rounded again';
  await tick();
  assert.equal(all(), 'above less after', 'a few pixels and a few more are a move');
  await settle();
  // a person's scrolling just after a new layout: the event tells
  page.high += 30;
  line.textContent = 'longer';
  await tick();
  page.scrolled -= 70;
  scrolls();
  assert.equal(all(), whole, 'a person scrolls just after a new layout: every press is heard');
  await settle();
  const meanwhile = {
    'a line comes above it and one goes below': () => { stands.around += 40; line.textContent = 'as long as before'; },
    'the window is higher at the end of the page': () => {
      page.window += 60;
      page.scrolled -= 60;
      win.dispatchEvent(new win.Event('resize'));
    },
  };
  for (const [what, move] of Object.entries(meanwhile)) {
    page.scrolled -= 10;
    move();
    await tick();
    assert.equal(all(), 'above less after', `a person scrolls, and ${what}: a move all the same`);
    await settle();
  }
  const fixed = box.parentElement;
  fixed.style.position = 'fixed';
  line.textContent = 'it does not go with the page any more';
  await tick();
  await settle();
  page.high -= 200;
  page.scrolled -= 200;
  line.textContent = 'a shorter page behind it';
  await tick();
  assert.equal(all(), whole, 'what is fixed stands still while the page behind it is scrolled');
  stands.box += 90;
  line.textContent = 'the last';
  await tick();
  control.abort();
  assert.equal(all(), whole, 'a theme that went drops nothing any more');
  for (const name of Object.keys(ofPage)) delete doc.documentElement[name];
  at.innerHTML = was;
});

await ok('a_right_press_on_a_key_of_the_card_holds_nothing', async () => {
  // (its menu takes the release: the page never sees one)
  const at = doc.getElementById('ember');
  const was = at.innerHTML;
  at.innerHTML = '<button class="key"></button>';
  const control = new AbortController();
  const held = [];
  whilePressed(at, '.key', () => held.push('down'), () => held.push('up'), control.signal);
  at.firstChild.dispatchEvent(mouse('pointerdown', { button: 2, buttons: 2 }));
  assert.deepEqual(held, []);
  at.firstChild.dispatchEvent(mouse('pointerdown'));
  at.firstChild.dispatchEvent(mouse('pointerup'));
  await tick();
  assert.deepEqual(held, ['down', 'up'], 'the next press holds to its end');
  control.abort();
  at.innerHTML = was;
});

await ok('a_finger_that_holds_a_button_is_heard_when_it_lets_go_whatever_press_is_dropped_beside_it', async () => {
  const at = doc.getElementById('ember');
  const was = at.innerHTML;
  at.innerHTML = '<button id="high"></button><button id="low"></button>';
  const [high, low] = at.children;
  const there = ({ target }) => target === low;
  const heard = [];
  const control = new AbortController();
  const made = ['mousedown', 'mouseup', 'click'];
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', ...made]) {
    at.addEventListener(type, (event) => heard.push(`${type} ${event.pointerId ?? 'on'} ${event.target.id}`), { signal: control.signal });
  }
  const finger = (pointerId, isPrimary) => (type, el) => el.dispatchEvent(
    mouse(type, { detail: 1 }, { pointerId, isPrimary, pointerType: 'touch' }),
  );
  const makes = (el) => made.forEach((type) => el.dispatchEvent(new win.MouseEvent(type, { bubbles: true, detail: 1 })));
  const whole = (id, el) => [`pointerdown ${id} ${el}`, `pointerup ${id} ${el}`, ...made.map((type) => `${type} on ${el}`)];
  const said = () => heard.splice(0);

  // the first finger is down before; the second's press is dropped, and nothing of the first's
  const first = finger(2, true);
  const second = finger(3, false);
  first('pointerdown', high);
  dropPresses(win, 60, there);
  second('pointerdown', low);
  assert.deepEqual(said(), ['pointerdown 2 high'], 'the second finger is not heard');
  first('pointerup', high);
  makes(high);
  assert.deepEqual(said(), whole(2, 'high').slice(1), 'the first lets go, and is heard');
  second('pointerup', low);
  assert.deepEqual(said(), [], 'the release of a dropped press is dropped');

  // the other way round: the first finger's press is dropped, a second one elsewhere is heard
  finger(4, true)('pointerdown', low);
  finger(5, false)('pointerdown', high);
  finger(5, false)('pointerup', high);
  assert.deepEqual(said(), whole(5, 'high').slice(0, 2), 'a press elsewhere is heard whole');

  // the time is over, and the first finger is still down: its press is dropped to its end, no longer
  await new Promise((done) => setTimeout(done, 90));
  finger(9, false)('pointerdown', low);
  assert.deepEqual(said(), ['pointerdown 9 low'], 'a press that begins after the time is heard');
  finger(4, true)('pointerup', low);
  makes(low);
  assert.deepEqual(said(), [], 'a dropped press says nothing at its end either');
  await tick();
  finger(6, true)('pointerdown', low);
  finger(6, true)('pointerup', low);
  makes(low);
  assert.deepEqual(said(), whole(6, 'low'), 'then every press is heard');

  // a tap from before that ends after the time, while another finger's dropped press is still down
  finger(10, true)('pointerdown', high);
  dropPresses(win, 30, there);
  finger(11, false)('pointerdown', low);
  await new Promise((done) => setTimeout(done, 50));
  finger(10, true)('pointerup', low);
  makes(low);
  assert.deepEqual(said(), ['pointerdown 10 high', 'pointerup 10 low', ...whole(10, 'low').slice(2)], 'after the time its click is heard too');
  finger(11, false)('pointerup', low);
  assert.deepEqual(said(), [], 'and the other press stays dropped');

  // two quick taps on a busy page: the end of the first is not the end of the second, by the same pointer
  dropPresses(win, 30, there);
  const quick = finger(12, true);
  quick('pointerdown', low);
  quick('pointerup', low);
  makes(low);
  quick('pointerdown', low);
  await new Promise((done) => setTimeout(done, 50));
  quick('pointerup', low);
  makes(low);
  assert.deepEqual(said(), [], 'the second tap is dropped to its end as well');
  await tick();

  // a tap, and then a press that is held for longer than a touch may take to say its click
  dropPresses(win, 30, there);
  quick('pointerdown', low);
  quick('pointerup', low);
  makes(low);
  await tick();
  quick('pointerdown', low);
  await new Promise((done) => setTimeout(done, 450));
  quick('pointerup', low);
  makes(low);
  assert.deepEqual(said(), [], 'a dropped press that is held is dropped to its end');
  await tick();

  // a release that never came does not make the page deaf: the next first finger begins anew
  dropPresses(win, 30, there);
  finger(7, true)('pointerdown', low);
  await new Promise((done) => setTimeout(done, 50));
  finger(8, true)('pointerdown', high);
  finger(8, true)('pointerup', high);
  makes(high);
  assert.deepEqual(said(), whole(8, 'high'), 'a lost release drops nothing after it');
  control.abort();
  at.innerHTML = was;
});

console.log(`${n} core-volume-wires checks passed`);
