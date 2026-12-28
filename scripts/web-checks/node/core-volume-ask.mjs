/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the step a page asked the volume for (core/volume-ask.js), which Signal, Paper,
// Night drive and Ember keep alike: the step shown until the device answers or the ask is old, the
// step a change starts from, the timer that ends a stale ask; and Night drive's dash starting from
// the reading, not the ask, once the device has answered and another hand moved it.
// Run: node core-volume-ask.mjs
import { createStore } from '../../../bins/svolderd/web/core/store.js';
import { createHold, createVolumeActions } from '../../../bins/svolderd/web/core/volume-actions.js';
import { createWrites } from '../../../bins/svolderd/web/core/write.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASK_MS, LATE_MS, ackAsk, askExpiry, baseOf, createVolumeAsker, noteReading, shownRaw,
} from '../../../bins/svolderd/web/core/volume-ask.js';
import { page as domPage } from './dom.mjs';
import { DAC, computerRig } from './nightdrive-rig.mjs';
import { wireDash } from '../../../bins/svolderd/web/themes/nightdrive/dash-wire.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const v = (raw, target = null) => ({ raw, target });
const asked = (raw, at, answered = false) => ({ raw, at, answered });

await ok('shown_raw_is_the_ask_until_the_device_answers_or_the_ask_is_old', () => {
  assert.equal(shownRaw(v(50), { asked: null, now: 0 }), 50, 'no ask: the reading');
  assert.equal(shownRaw(v(50), { asked: asked(50, 0), now: 10 }), 50, 'reading equals the ask');
  assert.equal(shownRaw(v(50), { asked: asked(60, 0), now: ASK_MS }), 50, 'an ask older than ASK_MS');
  assert.equal(shownRaw(v(50), { asked: asked(60, 0, true), now: 10 }), 50,
    'answered and not gliding shows the reading');
  assert.equal(shownRaw(v(50, 70), { asked: asked(60, 0, true), now: 10 }), 60,
    'gliding keeps the ask');
  assert.equal(shownRaw(v(50), { asked: asked(60, 0), now: 10 }), 60, 'unanswered keeps the ask');
  assert.equal(shownRaw(v(null), { asked: asked(60, 0), now: 10 }), null, 'unread stays unread');
});

await ok('a_change_starts_from_the_ask_while_it_is_shown_else_from_the_reading', () => {
  const view = (a, now = 10) => ({ asked: a, now });
  assert.equal(baseOf(v(50), view(asked(60, 0)), 1), 60, 'a raise from the ask');
  assert.equal(baseOf(v(50), view(asked(60, 0)), -1), 50, 'a lowering from the level');
  assert.equal(baseOf(v(50), view(asked(40, 0)), -1), 40, 'a lowering below the ask goes on from it');
  assert.equal(baseOf(v(50), view(asked(60, 0, true)), 1), 50, 'another hand moved it after the answer');
  assert.equal(baseOf(v(50), view(asked(60, 0), ASK_MS), 1), 50, 'an old ask is forgotten');
  assert.equal(baseOf(v(50, 70), view(null), 1), 70, 'a raise in a climb goes on from its target');
  assert.equal(baseOf(v(50, 70), view(null), -1), 50);
});

await ok('a_level_on_its_way_down_keeps_the_ask_and_is_the_step_a_change_starts_from', () => {
  const mine = { raw: 60, at: 0, before: [80], acked: true, since: 5, until: 5 + LATE_MS };
  const view = { asked: mine, now: ASK_MS * 3 };
  // the reports of the way there, as the device says them, long after the answer
  for (const raw of [79, 70, 61]) {
    noteReading(view, raw, 60);
    assert.equal(shownRaw(v(raw, 60), view), 60, `on the way at ${raw}`);
    assert.equal(baseOf(v(raw, 60), view, 1), 60);
    assert.equal(baseOf(v(raw, 60), view, -1), 60);
  }
  noteReading(view, 60, null);
  assert.equal(shownRaw(v(60), view), 60);
  // another hand takes it over: its level is the one shown, and gone on from
  const taken = { asked: { ...mine, before: [80] }, now: 100 };
  noteReading(taken, 70, 30);
  assert.equal(shownRaw(v(70, 30), taken), 70);
  assert.equal(baseOf(v(70, 30), taken, 1), 30, 'a raise goes from where it ends');
  // a page that asked nothing shows the level it hears, and raises from where that ends
  assert.equal(shownRaw(v(70, 30), { asked: null, now: 0 }), 70);
  assert.equal(baseOf(v(70, 30), { asked: null, now: 0 }, 1), 30);
});

await ok('a_raise_never_starts_above_the_device_once_it_was_at_the_step_asked_or_answered_it', () => {
  const at = (a) => ({ asked: { at: 0, ...a }, now: 10 });
  // the device has read the 43 asked and is elsewhere since, before the write's answer
  assert.equal(baseOf(v(20), at({ raw: 43, seen: true }), 1), 20, 'another hand lowered it');
  assert.equal(baseOf(v(20), at({ raw: 43, seen: true }), -1), 20);
  assert.equal(baseOf(v(60), at({ raw: 43, seen: true }), 1), 43, 'raised: the step asked is the lower');
  assert.equal(baseOf(v(43), at({ raw: 43, seen: true }), 1), 43);
  // a climb after that, or after the answer: to where it goes, when that is the lower
  assert.equal(baseOf(v(20, 25), at({ raw: 43, seen: true }), 1), 25);
  assert.equal(baseOf(v(20, 25), at({ raw: 43, acked: true, answered: true }), 1), 25);
  assert.equal(baseOf(v(42, 60), at({ raw: 60, acked: true, answered: true }), 1), 60, 'the ask\'s own climb');
  assert.equal(baseOf(v(42, 70), at({ raw: 60, acked: true, answered: true }), 1), 60, 'an older climb read late');
});

await ok('a_reading_before_the_answer_settles_the_ask_when_the_answer_comes', () => {
  const view = { asked: { raw: 41, at: 0 } };
  assert.equal(noteReading(view, 41), false, 'before the answer a reading changes nothing yet');
  ackAsk(view, view.asked);
  assert.deepEqual([view.asked.acked, view.asked.answered], [true, true]);
  const other = { asked: { raw: 41, at: 0 } };
  noteReading(other, 30);
  ackAsk(other, other.asked);
  assert.equal(other.asked.answered, undefined, 'a reading of another step does not answer the ask');
  const late = { asked: { raw: 41, at: 0 } };
  ackAsk(late, late.asked);
  assert.equal(late.asked.answered, undefined);
  assert.equal(noteReading(late, 41), true, 'after the answer the reading answers the ask');
  assert.equal(late.asked.answered, true);
  assert.equal(noteReading({ asked: null }, 41), false);
});

await ok('a_reading_of_a_step_before_the_ask_is_late_in_its_order_and_until_late_ms_after_the_answer', () => {
  const at = (raw, before) => ({ asked: { raw, at: 0, before }, now: 0 });
  const view = at(43, [40, 41, 42]);
  ackAsk(view, view.asked, 100);
  assert.equal(noteReading(view, 42), true);
  view.now = 100 + LATE_MS - 1;
  assert.deepEqual([shownRaw(v(42), view), baseOf(v(42), view, 1)], [43, 43], 'read late: the ask stands');
  view.now += 1;
  assert.deepEqual([shownRaw(v(42), view), baseOf(v(42), view, 1)], [42, 42], 'nothing is on its way any more');
  view.now = 200;
  noteReading(view, 41);
  assert.deepEqual([shownRaw(v(41), view), baseOf(v(41), view, 1)], [41, 41], 'the device was past 41: another hand');
  // the step asked was read: no earlier one comes after it
  const read = at(43, [40, 41, 42]);
  noteReading(read, 43);
  noteReading(read, 42);
  ackAsk(read, read.asked, 100);
  assert.equal(baseOf(v(42), read, 1), 42);
  // the way back passes a step again: read once, it may be the first time
  const back = at(42, [41, 42, 43]);
  ackAsk(back, back.asked, 100);
  for (const raw of [42, 43]) {
    noteReading(back, raw);
    assert.equal(shownRaw(v(raw), back), 42);
  }
  // a climb's reading stands for its target
  const climb = at(86, [85]);
  ackAsk(climb, climb.asked, 100);
  noteReading(climb, 77, 85);
  assert.equal(baseOf(v(77, 85), climb, 1), 86);
});

await ok('the_page_shows_another_hands_level_late_ms_after_the_answer_though_it_could_be_a_late_reading', () => {
  const real = globalThis.setTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  try {
    let now = 0;
    let redraws = 0;
    const view = { asked: { raw: 43, at: 0, before: [41, 42] } };
    const expiry = askExpiry({
      view, now: () => now, redraw: () => { redraws++; }, signal: new AbortController().signal,
    });
    const fire = () => { const { fn, ms } = timers.pop(); now += ms; fn(); };
    ackAsk(view, view.asked, now);
    expiry.arm(LATE_MS);
    fire();
    assert.deepEqual([view.asked?.raw, redraws], [43, 0], 'nothing was read since: the ask stands');
    fire();
    assert.deepEqual([view.asked, redraws, now >= ASK_MS], [null, 1, true], 'for ASK_MS at most');
    now = 0;
    view.asked = { raw: 43, at: 0, before: [41, 42] };
    ackAsk(view, view.asked, now);
    expiry.arm(LATE_MS);
    noteReading(view, 42);
    fire();
    assert.deepEqual([view.asked, redraws, now < ASK_MS], [null, 2, true]);
  } finally {
    globalThis.setTimeout = real;
  }
});

/** `run({ fire })` with the timers held: `fire()` runs the one armed last and answers its delay. */
async function withTimers(run) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  let armed = null;
  globalThis.setTimeout = (fn, ms) => { armed = { fn, ms }; return armed; };
  globalThis.clearTimeout = (one) => { if (one === armed) armed = null; };
  try {
    await run({ next: () => armed?.ms, fire: () => { const { fn } = armed; armed = null; fn(); } });
  } finally {
    Object.assign(globalThis, real);
  }
}

await ok('a_step_asked_stays_shown_through_its_climb_whatever_was_read_late', () => withTimers(({ fire }) => {
  let now = 0;
  let redraws = 0;
  const view = { asked: { raw: 82, at: 0, before: [71] }, get now() { return now; } };
  const expiry = askExpiry({
    view, now: () => now, redraw: () => { redraws++; }, signal: new AbortController().signal,
  });
  expiry.arm();
  const reads = (at, raw, target) => { now = at; noteReading(view, raw, target); return shownRaw(v(raw, target), view); };
  now = 30;
  ackAsk(view, view.asked, now);
  expiry.arm(LATE_MS);
  const shown = [reads(60, 71, null), reads(160, 75, 82), reads(500, 77, 82)];
  now = 580;
  fire();
  shown.push(shownRaw(v(77, 82), view));
  // a slow device climbs for longer than an ask stands
  now = ASK_MS + 50;
  shown.push(reads(now, 80, 82));
  fire();
  shown.push(shownRaw(v(80, 82), view));
  assert.deepEqual([shown, redraws], [[82, 82, 82, 82, 82, 82], 0]);
  assert.equal(baseOf(v(80, 82), view, 1), 82);
  // the climb is stopped where it is
  assert.equal(reads(now + 100, 80, null), 80);
  fire();
  assert.deepEqual([view.asked, redraws], [null, 1]);
}));

await ok('another_hands_level_read_before_the_answer_is_drawn_late_ms_after_it', () => withTimers(async ({ next, fire }) => {
  let now = 0;
  let redraws = 0;
  const view = { asked: null, get now() { return now; } };
  const { signal } = new AbortController();
  let answer;
  const asker = createVolumeAsker({
    view, signal, volume: () => ({ ...v(40), lo: 0, hi: 100, cap: null }), inert: () => false, refuse() {}, now: () => now,
    write: () => new Promise((resolve) => { answer = resolve; }),
    expiry: askExpiry({ view, now: () => now, redraw: () => { redraws++; }, signal }),
  });
  asker.nudge(1);
  now = 60;
  noteReading(view, 20);
  assert.equal(shownRaw(v(20), view), 41, 'the write is not answered');
  now = 200;
  answer({ ok: true, landed: { raw: 41 } });
  await new Promise((resolve) => { setImmediate(resolve); });
  now += LATE_MS - 1;
  assert.equal(shownRaw(v(20), view), 41, 'it may be from before the write');
  assert.ok(next() <= LATE_MS + 50, `${next()}`);
  now = 200 + next();
  fire();
  assert.deepEqual([view.asked, redraws], [null, 1]);
}));

await ok('a_step_asked_stays_shown_when_another_hand_moves_its_climb_on', () => withTimers(({ fire }) => {
  let now = 30;
  const view = { asked: { raw: 82, at: 0, before: [71] }, get now() { return now; } };
  const expiry = askExpiry({ view, now: () => now, redraw() {}, signal: new AbortController().signal });
  ackAsk(view, view.asked, now);
  expiry.arm(LATE_MS);
  noteReading(view, 71);
  noteReading(view, 77, 90);
  now = 580;
  fire();
  assert.equal(shownRaw(v(77, 90), view), 82);
}));

await ok('a_step_asked_that_was_passed_before_is_not_taken_for_reached', () => {
  // up to 42 and back to 41: the 41 read before the answer is the first one
  const back = { asked: { raw: 41, at: 0, before: [40, 41, 42] }, now: 100 };
  noteReading(back, 41);
  assert.equal(ackAsk(back, back.asked, 100), false);
  noteReading(back, 42);
  assert.equal(shownRaw(v(42), back), 41);
});

await ok('after_another_hands_level_no_reading_is_one_of_the_pages_own_steps_read_late', () => {
  const view = { asked: { raw: 43, at: 0, before: [40, 41, 42] }, now: 100 };
  noteReading(view, 20);
  ackAsk(view, view.asked, 100);
  noteReading(view, 42);
  assert.deepEqual([shownRaw(v(42), view), baseOf(v(42), view, 1)], [42, 42]);
});

await ok('a_raise_the_page_dropped_is_no_base_for_the_next_press', async () => {
  const view = { asked: null };
  const sent = [];
  const waits = [];
  let shows = 0;
  const asker = createVolumeAsker({
    view,
    signal: new AbortController().signal,
    volume: () => ({ raw: 40, target: null, lo: 0, hi: 300, cap: null }),
    inert: () => false,
    refuse: () => {},
    write: (step) => { sent.push(step); return new Promise((resolve) => { waits.push(resolve); }); },
    show: () => { shows++; },
    now: () => 0,
  });
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  asker.nudge(1);
  waits.shift()({ ok: false, status: 0, dropped: true, raw: 41 });
  await settle();
  assert.equal(view.asked, null, 'nothing stands for a step that was not sent');
  assert.equal(shows, 2, 'and the reading is shown again');
  asker.nudge(1);
  assert.equal(sent.at(-1), 41, 'one press, one step');
  // a press queued behind a write: the call that runs the queue answers for the dropped one
  asker.nudge(1);
  assert.equal(sent.at(-1), 42);
  const last = { ok: false, status: 0, dropped: true, raw: 42 };
  waits[1]({ ok: true, queued: true, run: Promise.resolve(last) });
  waits[0](last);
  await settle();
  assert.equal(view.asked, null);
});

await ok('the_expiry_clears_a_stale_ask_once_and_redraws', () => {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const pending = new Map();
  let next = 1;
  globalThis.setTimeout = (fn, ms) => { pending.set(next, { fn, ms }); return next++; };
  globalThis.clearTimeout = (id) => { pending.delete(id); };
  try {
    const view = { asked: asked(60, 0) };
    let now = 0;
    let redraws = 0;
    const control = new AbortController();
    const expiry = askExpiry({ view, now: () => now, redraw: () => { redraws++; }, signal: control.signal });
    expiry.arm();
    expiry.arm();
    assert.equal(pending.size, 1, 'arming again replaces the timer');
    const [{ fn, ms }] = [...pending.values()];
    assert.ok(ms > ASK_MS);
    now = ASK_MS - 1;
    fn();
    assert.deepEqual([view.asked?.raw, redraws], [60, 0], 'not yet old');
    now = ASK_MS + 50;
    fn();
    assert.deepEqual([view.asked, redraws], [null, 1]);
    expiry.arm();
    control.abort();
    assert.equal(pending.size, 0, 'an abort stops it');
  } finally {
    Object.assign(globalThis, real);
  }
});

/** Night drive's dash over the real store and listener, the device's volume at `raw`; the act's answer is
 * held until `release()` so a case can put the stream's reading before or after it. */
function dashRig(raw, landed) {
  const { window, document } = domPage('<div id="nightdrive"><span id="nd-switch"></span><div id="nd-dash"></div></div>');
  Object.assign(globalThis, { document, window });
  const volume = (at) => ({ text: `${at}`, unit: 'dB', muted: false, raw: at, lo: 0, hi: 100, mute: 'mute', target: null });
  const rig = computerRig({ device: { ...DAC, volume: volume(raw) }, side: 'device' });
  const { core, store } = rig;
  const sent = [];
  let release = () => {};
  const control = new window.AbortController();
  const view = { state: 'open', phone: () => false, asked: null };
  const named = [];
  core.actions.setVolume = (step, options) => { named.push([step, options.from]); };
  const act = {
    act: async (_name, step, run) => {
      sent.push(step);
      run(core.actions);
      await new Promise((resolve) => { release = resolve; });
      return landed === undefined ? { ok: true } : { ok: true, landed: { raw: landed } };
    },
  };
  const wired = wireDash({
    root: document.getElementById('nightdrive').parentNode, core, live: { freeze() {}, thaw() {}, draw() {} }, act, view,
    signal: control.signal,
  });
  wired.draw(store.page());
  const up = () => document.querySelector('[data-act="volume-up"]').click();
  const tick = () => new Promise((resolve) => { window.setTimeout(resolve, 0); });
  return {
    store, view, sent, named, volume, up, tick, stop: () => control.abort(), release: () => release(),
  };
}

await ok('night_drive_order_answer_then_the_streams_reading_then_another_hand', async () => {
  const r = dashRig(40);
  r.up();
  await r.tick();
  assert.deepEqual(r.sent, [41]);
  r.release();
  await r.tick();
  assert.equal(r.view.asked.acked, true);
  // the stream reads the step asked: the ask is answered
  r.store.emit('volume', { raw: 41, text: '41' });
  assert.equal(r.view.asked.answered, true);
  // another hand turns it down, folded as a part (no listener runs): the next step goes on from it
  r.store.applyPart(r.store.shown(), 'volume', r.volume(30));
  r.up();
  await r.tick();
  assert.equal(r.sent.at(-1), 31, 'from the reading, not from the ask of 41');
  assert.deepEqual(r.named, [[41, 40], [31, 30]], 'each names the step it was counted from');
  r.stop();
});

await ok('night_drive_order_the_streams_reading_then_the_answer', async () => {
  const r = dashRig(40);
  r.up();
  await r.tick();
  // the stream's reading of the step asked comes before the write's answer: nothing is answered yet
  r.store.emit('volume', { raw: 41, text: '41' });
  assert.equal(r.view.asked.answered, undefined);
  r.release();
  await r.tick();
  assert.equal(r.view.asked.acked, true);
  assert.equal(r.view.asked.answered, true, 'the reading of the step came first: the answer settles it');
  r.store.applyPart(r.store.shown(), 'volume', r.volume(30));
  r.up();
  await r.tick();
  assert.equal(r.sent.at(-1), 31, 'from the reading, as when the answer comes first');
  r.stop();
});

await ok('night_drive_order_the_streams_reading_another_hands_reading_then_the_answer', async () => {
  const r = dashRig(40);
  r.up();
  await r.tick();
  r.store.emit('volume', { raw: 41, text: '41' });
  // another hand turns it down after the device read the step asked; both readings precede the answer
  r.store.applyPart(r.store.shown(), 'volume', r.volume(30));
  r.store.emit('volume', { raw: 30, text: '30' });
  r.release();
  await r.tick();
  r.up();
  await r.tick();
  assert.equal(r.sent.at(-1), 31, 'the newer reading is another hand\'s: from it, not from the ask');
  r.stop();
});

await ok('night_drive_the_reading_of_the_landed_step_before_the_answer_settles_the_ask', async () => {
  const r = dashRig(40, 42);
  r.up();
  await r.tick();
  r.store.emit('volume', { raw: 42, text: '42' });
  r.release();
  await r.tick();
  assert.equal(r.view.asked.raw, 42, 'the daemon landed the write on another step');
  assert.equal(r.view.asked.answered, true, 'the device had read the step it landed on');
  r.stop();
});

await ok('a_reading_of_another_step_before_the_answer_keeps_the_ask_and_a_later_one_after_the_step_changes_nothing', () => {
  const view = { asked: { raw: 41, at: 0 } };
  noteReading(view, 30);
  assert.equal(ackAsk(view, view.asked), false, 'our write came after that reading');
  assert.equal(view.asked.answered, undefined);
  const seen = { asked: { raw: 41, at: 0 } };
  noteReading(seen, 41);
  noteReading(seen, 30);
  assert.equal(ackAsk(seen, seen.asked), true, 'the step was read once, a later reading changes nothing');
  assert.equal(seen.asked.answered, true);
});

/** The core's asker over a volume reading `vol` (mutable), a clock `t.at`, and writes that wait for
 * `release(answer)`. */
function askerRig(vol, { guest = false } = {}) {
  const t = { at: 1000 };
  const view = { asked: null };
  const sent = [];
  const refused = [];
  const shows = [];
  const releases = [];
  const asker = createVolumeAsker({
    view,
    signal: new AbortController().signal,
    volume: () => vol,
    inert: () => guest,
    refuse: (step, device) => refused.push([step, device]),
    write: (step, device, from) => {
      sent.push(from === undefined ? [step, device] : [step, device, from]);
      return new Promise((resolve) => { releases.push(resolve); });
    },
    show: () => shows.push(view.asked?.raw ?? null),
    now: () => t.at,
    shown: () => 'dac',
  });
  return {
    asker, view, sent, refused, shows, t, answer: (a, i = releases.length - 1) => releases[i](a),
  };
}
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const reading = (raw, more = {}) => ({
  raw, target: null, lo: 0, hi: 100, cap: null, ...more,
});

await ok('asker_a_refused_write_ends_the_ask_that_waited_behind_it', async () => {
  const r = askerRig(reading(40));
  r.asker.nudge(1);
  r.asker.nudge(1);
  r.asker.nudge(1);
  let end;
  const run = new Promise((resolve) => { end = resolve; });
  r.answer({ ok: true, queued: true, run }, 1);
  r.answer({ ok: true, queued: true, run }, 2);
  await tick();
  end({ ok: false, status: 0 });
  r.answer({ ok: false, status: 0 }, 0);
  await tick();
  assert.equal(r.view.asked, null);
  r.asker.nudge(1);
  assert.equal(r.sent.at(-1)[0], 41, 'one step from the level');
});

await ok('asker_same_ask_union_equal_to_shown_equal_to_fresh_equal_to_stale_different', () => {
  const r = askerRig(reading(50));
  r.asker.ask(50);
  assert.equal(r.sent.length, 0, 'equal to the shown level: nothing to change');
  r.asker.ask(60);
  assert.deepEqual(r.sent, [[60, 'dac']], 'a different step is sent, to the shown device');
  r.t.at += ASK_MS - 1;
  r.asker.ask(60);
  assert.equal(r.sent.length, 1, 'equal to a fresh ask in flight: no flood');
  r.t.at += 1;
  r.asker.ask(60);
  assert.equal(r.sent.length, 2, 'a lost ask older than ASK_MS is sent again');
  assert.equal(r.view.asked.at, r.t.at, 'the new ask is stamped by the handed clock');
  r.asker.ask(50);
  assert.equal(r.sent.length, 3, 'back to the level while another ask waits is a new ask');
});

await ok('asker_a_climb_may_be_stopped_by_asking_its_level_and_another_hands_step_is_new', () => {
  const r = askerRig(reading(50, { target: 70 }));
  r.asker.ask(50);
  assert.equal(r.sent.length, 1, 'the level during a glide is an ask');
  const down = askerRig(reading(50, { target: 30 }));
  down.asker.ask(50);
  assert.equal(down.sent.length, 1, 'so is the level on its way down');
  const q = askerRig(reading(50));
  q.asker.ask(60);
  q.view.asked.acked = true;
  q.view.asked.answered = true;
  q.asker.ask(60);
  assert.equal(q.sent.length, 2, 'answered, and the device reads another step: the same ask is new');
});

await ok('asker_clamps_to_range_and_cap_at_and_above_the_cap', () => {
  const r = askerRig(reading(50, { cap: 60 }));
  r.asker.ask(61);
  r.asker.ask(60);
  r.asker.ask(99.6);
  r.asker.ask(-5);
  assert.deepEqual(r.sent.map(([s]) => s), [60, 0], 'above the cap sends the cap; at the cap is the same ask');
  const wide = askerRig(reading(50, { hi: 80 }));
  wide.asker.ask(200);
  assert.equal(wide.sent[0][0], 80, 'above the range sends the top');
  const open = askerRig(reading(50, { cap: undefined }));
  open.asker.ask(99);
  assert.equal(open.sent[0][0], 99, 'no cap: no clamp');
});

await ok('asker_landed_fold_and_an_older_answer_does_not_move_the_shown_value_back', async () => {
  const r = askerRig(reading(50));
  r.asker.ask(60);
  const first = r.view.asked;
  r.answer({ ok: true, landed: { raw: 55 } });
  await tick();
  assert.equal(r.view.asked.raw, 55, 'the daemon landed on another step: that is the ask');
  assert.notEqual(r.view.asked, first);
  assert.equal(r.view.asked.acked, true);
  // a newer ask replaces it; the answer of the older one does not put it back
  const old = askerRig(reading(50));
  old.asker.ask(60);
  old.asker.ask(70);
  old.answer({ ok: true, landed: { raw: 40 } }, 0);
  await tick();
  assert.equal(old.view.asked.raw, 70, 'the newer ask stays shown');
  assert.equal(old.view.asked.acked, undefined, 'and is not acked by the older answer');
  // a refusal clears the ask and shows
  const bad = askerRig(reading(50));
  bad.asker.ask(60);
  bad.answer({ ok: false });
  await tick();
  assert.equal(bad.view.asked, null);
  assert.equal(bad.shows.at(-1), null);
  // queued/dropped answers change nothing
  const q = askerRig(reading(50));
  q.asker.ask(60);
  q.answer({ ok: true, queued: true });
  await tick();
  assert.equal(q.view.asked.raw, 60);
  assert.equal(q.view.asked.acked, undefined);
});

await ok('asker_a_guest_sends_nothing_and_the_core_says_its_words', () => {
  const r = askerRig(reading(50), { guest: true });
  r.asker.ask(60, 'amp');
  r.asker.nudge(1);
  assert.equal(r.sent.length, 0);
  assert.equal(r.view.asked, null, 'nothing is shown either');
  assert.deepEqual(r.refused, [[60, 'amp'], [51, 'dac']], 'the core is asked, which says why');
});

await ok('asker_a_nudge_names_the_step_it_was_counted_from_and_a_level_asked_for_names_none', () => {
  const vol = reading(50);
  const r = askerRig(vol);
  r.asker.nudge(1);
  r.asker.nudge(1);
  vol.raw = 51;
  r.asker.nudge(-1);
  r.asker.ask(70);
  assert.deepEqual(r.sent, [[51, 'dac', 50], [52, 'dac', 51], [51, 'dac', 52], [70, 'dac']]);
  // a raise during a climb is counted from where that goes, a lowering from where the device is
  const climb = askerRig(reading(82, { target: 95 }));
  climb.asker.nudge(1);
  climb.asker.nudge(-1);
  assert.deepEqual(climb.sent, [[96, 'dac', 95], [81, 'dac', 82]]);
});

await ok('asker_nudge_starts_from_the_ask_and_the_clock_is_handed_in', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/core/volume-ask.js', import.meta.url), 'utf8');
  assert.ok(!/Date\.now|performance\.now/.test(src.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')),
    'the module reads no clock of its own');
  const r = askerRig(reading(50));
  r.asker.nudge(1);
  r.asker.nudge(1);
  assert.deepEqual(r.sent.map(([s]) => s), [51, 52], 'a raise goes on from the step asked');
  r.asker.nudge(-1);
  assert.equal(r.sent.at(-1)[0], 51, 'and so does a lowering, while the reading is from before the presses');
  // another hand's level, or a step that may be a climb's target: from the lower of the two
  const vol = reading(50);
  const other = askerRig(vol);
  other.asker.nudge(1);
  vol.raw = 45;
  noteReading(other.view, 45);
  other.asker.nudge(-1);
  assert.equal(other.sent.at(-1)[0], 44, 'another hand\'s level');
  const high = askerRig(reading(74));
  for (const by of [1, 1, -1]) high.asker.nudge(by);
  assert.deepEqual(high.sent.map(([s]) => s), [75, 76, 73], 'above three quarters');
  const none = askerRig({ raw: null });
  none.asker.nudge(1);
  none.asker.ask(5);
  assert.equal(none.sent.length, 0, 'an unread volume asks nothing');
});

await ok('asker_never_writes_a_theme_view_but_its_asked_a_getter_only_now_is_fine', async () => {
  const view = { asked: null, get now() { return 0; } };
  const asker = createVolumeAsker({
    view,
    signal: new AbortController().signal,
    volume: () => reading(50),
    inert: () => false,
    refuse() {},
    write: async () => ({ ok: true }),
    now: () => 5,
  });
  asker.nudge(1);
  assert.equal(view.asked.raw, 51);
  assert.equal(asker.base(reading(50), 1), 51);
});

await ok('asker_a_level_asked_again_once_the_device_left_it_is_sent', () => {
  const vol = reading(60);
  const r = askerRig(vol);
  const read = (raw) => { vol.raw = raw; noteReading(r.view, raw); };
  r.asker.ask(43);
  read(43);
  r.asker.ask(43);
  assert.equal(r.sent.length, 1, 'the device is there: nothing to ask');
  // another hand turns it up before the write is answered: asking for 43 again lowers it
  read(70);
  r.asker.ask(43);
  assert.deepEqual(r.sent.map(([s]) => s), [43, 43]);
});

await ok('asker_a_lower_level_asked_again_is_sent_once_something_was_heard_and_the_device_reads_above_it', async () => {
  for (const answered of [true, false]) {
    const vol = reading(60);
    const r = askerRig(vol);
    const read = (raw) => { vol.raw = raw; noteReading(r.view, raw); };
    r.asker.ask(0);
    r.asker.ask(0);
    assert.equal(r.sent.length, 1, 'nothing heard yet: the write on its way does it');
    // another hand turns it up; its reading comes before the write's answer, which says 0
    read(70);
    if (answered) {
      r.answer({ ok: true, landed: { raw: 0 }, sent: 0 });
      await tick();
      r.t.at += 2500;
    }
    r.asker.ask(0);
    assert.deepEqual(r.sent, [[0, 'dac'], [0, 'dac']], `answered: ${answered}`);
    r.asker.ask(0);
    assert.equal(r.sent.length, 2, 'and then waits for that one');
  }
  // a raise asked again is still the one on its way
  const up = askerRig(reading(40));
  up.asker.ask(60);
  noteReading(up.view, 40);
  up.answer({ ok: true, landed: { raw: 60 }, sent: 60 });
  await tick();
  up.asker.ask(60);
  assert.equal(up.sent.length, 1);
});

await ok('asker_a_write_that_landed_on_a_step_passed_before_is_not_taken_for_read', async () => {
  // 41 and 42 landed, another hand turned it down, and the last press took it to 41
  const r = askerRig(reading(40));
  for (let i = 0; i < 3; i++) r.asker.nudge(1);
  noteReading(r.view, 41);
  r.answer({ ok: true, landed: { raw: 41 }, sent: 43 });
  await tick();
  // the 42 on its way before that is heard late
  noteReading(r.view, 42);
  assert.equal(shownRaw(v(42), { asked: r.view.asked, now: r.t.at }), 41);
});

await ok('asker_a_level_read_after_the_answer_is_sent_when_it_is_below_the_one_written_only', async () => {
  for (const [read, sent] of [[50, [60, 50]], [70, [60]]]) {
    const vol = reading(40);
    const r = askerRig(vol);
    r.asker.ask(60);
    r.answer({ ok: true, landed: { raw: 60 }, sent: 60 });
    await tick();
    vol.raw = read;
    noteReading(r.view, read);
    // a touch where it stands: the reading may be from before the write, and raises nothing
    r.asker.ask(read);
    assert.deepEqual(r.sent.map(([s]) => s), sent, `reads ${read}`);
  }
});

await ok('asker_the_target_of_the_climb_the_daemon_answers_is_the_step_asked', async () => {
  const vol = reading(40);
  const r = askerRig(vol);
  // the page shows 40, the device is at 5: the daemon takes the presses on from there
  for (let i = 0; i < 20; i++) r.asker.nudge(1);
  const last = r.sent.length - 1;
  assert.deepEqual(r.sent[last], [60, 'dac', 59]);
  r.answer({ ok: true, climbing: { target: 25 }, sent: 60 }, last);
  await tick();
  assert.deepEqual([r.view.asked.raw, r.view.asked.acked], [25, true]);
  r.asker.nudge(1);
  assert.equal(r.sent.at(-1)[0], 26, 'the next press goes on from where the device goes');
});

await ok('asker_skips_only_a_no_op_or_the_fresh_ask_in_flight', () => {
  // (a) nothing in flight and the level asked: a no-op
  const idle = askerRig(reading(50));
  idle.asker.ask(50);
  assert.equal(idle.sent.length, 0);
  // (a) an answered ask is not in flight: the level is still a no-op
  const done = askerRig(reading(50));
  done.view.asked = { raw: 60, at: 1000, acked: true, answered: true };
  done.asker.ask(50);
  assert.equal(done.sent.length, 0);
  // (b) the ask in flight, while fresh
  const fresh = askerRig(reading(50));
  fresh.asker.ask(60);
  fresh.t.at += ASK_MS - 1;
  fresh.asker.ask(60);
  assert.equal(fresh.sent.length, 1);
  // a stale raise still unanswered: the floor press is sent behind it (the device ends at the floor)
  const stale = askerRig(reading(0));
  stale.asker.ask(1);
  stale.t.at += ASK_MS + 1;
  stale.asker.ask(0);
  assert.deepEqual(stale.sent.map(([s]) => s), [1, 0]);
  // a different step while one is fresh and in flight is sent too
  const other = askerRig(reading(0));
  other.asker.ask(1);
  other.asker.ask(0);
  assert.deepEqual(other.sent.map(([s]) => s), [1, 0]);
});

await ok('asker_the_answer_of_a_run_answers_the_ask_queued_behind_it', async () => {
  const r = askerRig(reading(40));
  r.asker.ask(41);
  r.asker.ask(42);
  let settle;
  r.answer({ ok: true, queued: true, run: new Promise((resolve) => { settle = resolve; }) }, 1);
  await tick();
  r.answer({ ok: true, landed: { raw: 42 } }, 0);
  settle({ ok: true, landed: { raw: 42 }, sent: 42 });
  await tick();
  noteReading(r.view, 42);
  // another hand turns it down: the next raise starts there, not from the step asked
  noteReading(r.view, 5);
  assert.equal(r.asker.base(reading(5), 1), 5);
});

await ok('asker_a_dropped_raise_is_forgotten', async () => {
  const r = askerRig(reading(40));
  r.asker.ask(41);
  r.answer({ ok: false, dropped: true });
  await tick();
  assert.equal(r.view.asked, null);
  r.asker.nudge(1);
  assert.equal(r.sent.at(-1)[0], 41, 'one step from the level, not from the ask that was never sent');
});

await ok('asker_an_ask_queued_behind_another_askers_run_is_answered_by_it', async () => {
  const posts = [];
  const store = createStore({
    shown: 'A', viewer: { signed_in: true, writes: true },
    device: { url: 'A', volume: { raw: 40, lo: 0, hi: 100, cap: 100, target: null } },
  }, { fetch: async () => ({ status: 200, json: async () => ({}) }), signedOut() {} });
  store.setState('open');
  const actions = createVolumeActions({
    store, toast() {}, writes: createWrites({ store, post: async () => ({}), toast() {} }),
    post: async (path, body) => { posts.push(body.raw); await tick(); return { status: 200, ok: true }; },
  });
  let raw = 40;
  const make = (view) => createVolumeAsker({
    view, signal: new AbortController().signal,
    volume: () => ({ raw, target: null, lo: 0, hi: 100, cap: 100 }),
    inert: () => false, refuse() {}, write: (step) => actions.setVolume(step, { device: 'A' }), now: () => 1000,
  });
  const theme = make({ asked: null });
  const view = { asked: null };
  const popup = make(view);
  theme.nudge(1);
  popup.nudge(1);
  for (let i = 0; i < 8; i++) await tick();
  // another hand lowers it
  raw = 5;
  noteReading(view, raw);
  popup.nudge(1);
  for (let i = 0; i < 8; i++) await tick();
  assert.equal(posts.at(-1), 6, `posts ${posts}`);
});

await ok('asker_presses_over_the_real_actions_go_on_from_the_reading_after_another_hand_lowered_it', async () => {
  // the readings of the step asked and of the other hand's come before the write's answer, or after
  for (const answered of [false, true]) {
    const posts = [];
    const answers = [];
    const store = createStore({
      shown: 'A', viewer: { signed_in: true, writes: true },
      device: { url: 'A', volume: { raw: 40, lo: 0, hi: 100, cap: 100, target: null } },
    }, { fetch: async () => ({ status: 200, json: async () => ({}) }), signedOut() {} });
    store.setState('open');
    const actions = createVolumeActions({
      store, toast() {}, writes: createWrites({ store, post: async () => ({}), toast() {} }),
      post: (path, body) => { posts.push(body); return new Promise((resolve) => { answers.push(resolve); }); },
    });
    const vol = reading(40);
    const view = { asked: null };
    const asker = createVolumeAsker({
      view, signal: new AbortController().signal, volume: () => vol, inert: () => false, refuse() {},
      write: (step, device, from) => actions.setVolume(step, { device, from }), now: () => 1000, shown: () => 'A',
    });
    const read = (raw) => { vol.raw = raw; noteReading(view, raw); };
    const land = async (raw) => { answers.shift()({ status: 200, landed: { raw } }); for (let i = 0; i < 3; i++) await tick(); };
    for (let i = 0; i < 3; i++) asker.nudge(1);
    await tick();
    await land(41);
    assert.deepEqual(posts, [{ raw: 41, from: 40 }, { raw: 43, from: 41 }],
      'the newest waited, counted from the step sent before it');
    read(43);
    if (answered) await land(43);
    read(20);
    asker.nudge(1);
    if (!answered) await land(43);
    await tick();
    assert.deepEqual(posts.at(-1), { raw: 21, from: 20 }, `answered first: ${answered}`);
  }
});

await ok('actions_a_level_asked_for_goes_with_the_number_of_the_pointers_hold', async () => {
  const window = new EventTarget();
  const say = (name, isPrimary = true) => window.dispatchEvent(Object.assign(new Event(name), { isPrimary }));
  const posts = [];
  const store = createStore({
    shown: 'A', viewer: { signed_in: true, writes: true },
    device: { url: 'A', volume: { raw: 40, lo: 0, hi: 100, cap: 100, target: null } },
  }, { fetch: async () => ({ status: 200, json: async () => ({}) }), signedOut() {} });
  store.setState('open');
  const actions = createVolumeActions({
    store, toast() {}, writes: createWrites({ store, post: async () => ({}), toast() {} }), held: createHold(window),
    post: async (path, body) => { posts.push(body); return { status: 200, waiting: { raw: body.raw } }; },
  });
  const ask = async (raw, from) => {
    const answer = await actions.setVolume(raw, { device: 'A', from });
    assert.equal(answer.ok, true);
    return posts.at(-1).drag;
  };
  assert.equal(await ask(30), undefined, 'nothing held yet');
  say('pointerdown');
  const first = await ask(39);
  assert.ok(Number.isSafeInteger(first) && first >= 0, `${first}`);
  say('pointerdown', false);
  say('keydown');
  assert.equal(await ask(20), first, 'another finger and a key change nothing while it is held');
  assert.equal(await ask(21, 20), undefined, 'a press is no step of a drag');
  say('pointerup');
  assert.equal(await ask(25), first, 'nor does letting go: its last step comes then');
  say('pointerdown');
  const second = await ask(24);
  assert.notEqual(second, first);
  say('pointercancel');
  say('keydown');
  assert.equal(await ask(35), undefined, 'a level typed is no step of a drag');
});

console.log(`${n} core-volume-ask checks passed`);
