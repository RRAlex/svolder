/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the step a dial asked the computer's volume for (core/volume-ask.js; Ember's knob uses
// it): the step shown until the computer answers or the ask is old, the step a change starts from, the
// timer that ends a stale ask, what is skipped, and the asks queued behind a run. A device's volume is
// core-volume-hand.mjs's.
// Run: node core-volume-ask.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASK_MS, LATE_MS, ackAsk, baseOf, createVolumeAsker, noteReading, shownRaw,
} from '../../../bins/svolderd/web/core/volume-ask.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const asked = (raw, more = {}) => ({ raw, at: 0, ...more });

/** The page's timers, fired by hand. */
let timers = new Map();
let next = 1;
globalThis.setTimeout = (fn, ms) => { timers.set(next, { fn, ms }); return next++; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
const fire = () => { const [[id, { fn }]] = timers; timers.delete(id); fn(); };

/** The asker over a volume at `raw`, a clock `r.now`, and writes that wait for `answer(answer, i)`. */
function rig(raw) {
  timers = new Map();
  const r = { raw, now: 1000, sent: [], shows: 0, view: { asked: null } };
  const waiting = [];
  Object.assign(r, createVolumeAsker({
    view: r.view,
    signal: new AbortController().signal,
    volume: () => ({ raw: r.raw, lo: 0, hi: 100 }),
    write: (step) => { r.sent.push(step); return new Promise((resolve) => { waiting.push(resolve); }); },
    show: () => { r.shows++; },
    now: () => r.now,
  }));
  r.answer = async (answer, i = waiting.length - 1) => { waiting[i](answer); await settle(); };
  r.read = (to) => { r.raw = to; noteReading(r.view, to); };
  return r;
}

await ok('the_step_shown_is_the_ask_until_the_computer_answers_or_the_ask_is_old', () => {
  const shown = (raw, ask, now = 10) => shownRaw(raw, { asked: ask, now });
  assert.equal(shown(50, null), 50);
  assert.equal(shown(50, asked(60)), 60);
  assert.equal(shown(50, asked(60), ASK_MS), 50, 'too old');
  assert.equal(shown(50, asked(60, { answered: true })), 50, 'another hand moved it after the answer');
  assert.equal(shown(50, asked(60, { late: true, until: 11 })), 60);
  assert.equal(shown(50, asked(60, { late: true, until: 10 })), 50, 'nothing came since the answer');
  assert.equal(shown(null, asked(60)), null, 'unread stays unread');
});

await ok('a_change_starts_from_the_ask_while_it_is_shown_a_lowering_from_the_lower_of_the_two', () => {
  const base = (raw, ask, delta, now = 10) => baseOf(raw, { asked: ask, now }, delta);
  assert.equal(base(50, asked(60), 1), 60);
  assert.equal(base(50, asked(60), -1), 50);
  assert.equal(base(50, asked(40), -1), 40);
  assert.equal(base(50, asked(60, { answered: true }), 1), 50);
  assert.equal(base(50, asked(60, { seen: true }), 1), 50, 'it was at 60, and is not any more');
  assert.equal(base(50, asked(60), 1, ASK_MS), 50);
});

// The reading may be up to 2 s old, and another hand may have turned the computer since: a step says
// what it was counted from, so that svolderd can tell it from a level (a drag to a place on the dial).
await ok('a_step_hands_the_write_the_reading_it_was_counted_from_and_a_level_hands_none', () => {
  const wrote = [];
  const { nudge, ask } = createVolumeAsker({
    view: { asked: null },
    signal: new AbortController().signal,
    volume: () => ({ raw: 50, lo: 0, hi: 100 }),
    write: async (...args) => { wrote.push(args); return { ok: true }; },
    show: () => {},
    now: () => 1000,
  });
  nudge(-1);
  assert.deepEqual(wrote.at(-1), [49, { from: 50 }]);
  ask(30);
  assert.deepEqual(wrote.at(-1), [30]);
});

await ok('a_step_down_at_the_low_end_is_still_asked', () => {
  const wrote = [];
  const { nudge } = createVolumeAsker({
    view: { asked: null },
    signal: new AbortController().signal,
    volume: () => ({ raw: 0, lo: 0, hi: 100 }),
    write: async (...args) => { wrote.push(args); return { ok: true }; },
    show: () => {},
    now: () => 1000,
  });
  nudge(1);
  nudge(-1);
  nudge(-1);
  assert.deepEqual(wrote.slice(1), [[0, { from: 1 }], [0, { from: 1 }]]);
});

await ok('a_reading_and_the_answer_settle_the_ask_in_either_order', () => {
  const view = { asked: asked(41) };
  noteReading(view, 30);
  assert.equal(ackAsk(view.asked, 5), false, 'that reading may be from before the write');
  assert.deepEqual([view.asked.late, view.asked.until], [true, 5 + LATE_MS]);
  assert.equal(noteReading(view, 41), true);
  assert.equal(view.asked.answered, true);
  assert.equal(noteReading(view, 30), false);
  const seen = { asked: asked(41) };
  noteReading(seen, 41);
  noteReading(seen, 30);
  assert.equal(ackAsk(seen.asked, 5), true);
  assert.equal(seen.asked.answered, true);
});

await ok('presses_add_up_and_the_module_reads_no_clock_of_its_own', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/core/volume-ask.js', import.meta.url), 'utf8');
  assert.ok(!/Date\.now|performance\.now/.test(src.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')));
  const r = rig(50);
  r.nudge(1);
  r.nudge(1);
  r.nudge(-1);
  assert.deepEqual(r.sent, [51, 52, 49]);
  r.ask(250);
  r.ask(-3.2);
  assert.deepEqual(r.sent.slice(3), [100, 0]);
  const unread = rig(null);
  unread.nudge(1);
  unread.ask(5);
  assert.deepEqual(unread.sent, []);
});

await ok('a_press_goes_on_from_another_hands_level', async () => {
  const r = rig(40);
  for (let i = 0; i < 3; i++) r.nudge(1);
  r.read(43);
  r.read(20);
  r.nudge(1);
  assert.equal(r.sent.at(-1), 21, 'read before the write was answered');
  await r.answer({ ok: true, sent: 21 });
  r.read(21);
  r.read(5);
  r.nudge(1);
  assert.equal(r.sent.at(-1), 6);
});

await ok('a_refused_or_dropped_write_is_no_base_for_the_next_press', async () => {
  const r = rig(40);
  r.nudge(1);
  await r.answer({ ok: false, status: 409 });
  assert.deepEqual([r.view.asked, r.shows], [null, 2]);
  r.nudge(1);
  assert.deepEqual(r.sent, [41, 41]);
});

await ok('an_ask_queued_behind_a_run_is_answered_by_it_for_the_step_it_sent', async () => {
  const r = rig(40);
  r.ask(41);
  r.ask(42);
  await r.answer({ ok: true, queued: true, run: Promise.resolve({ ok: true, sent: 43 }) });
  assert.deepEqual([r.view.asked.raw, r.view.asked.acked], [43, true]);
  await r.answer({ ok: true, sent: 41 }, 0);
  assert.equal(r.view.asked.raw, 43, 'the older answer changes nothing');
});

await ok('an_ask_is_skipped_only_when_it_cannot_change_where_the_computer_ends_up', async () => {
  const idle = rig(50);
  idle.ask(50);
  assert.deepEqual(idle.sent, []);
  const fresh = rig(50);
  fresh.ask(60);
  fresh.now += ASK_MS - 1;
  fresh.ask(60);
  assert.deepEqual(fresh.sent, [60]);
  fresh.now += 1;
  fresh.ask(60);
  assert.deepEqual(fresh.sent, [60, 60], 'a lost one goes again');
  const back = rig(0);
  back.ask(1);
  back.ask(0);
  assert.deepEqual(back.sent, [1, 0], 'behind a raise on its way');
  const above = rig(60);
  above.ask(0);
  above.read(70);
  above.ask(0);
  assert.deepEqual(above.sent, [0, 0], 'another hand turned it up');
  const late = rig(40);
  late.ask(60);
  await late.answer({ ok: true, sent: 60 });
  late.read(50);
  late.ask(50);
  assert.deepEqual(late.sent, [60, 50], 'the reading may be from before the write');
});

await ok('a_stale_ask_ends_by_itself_and_the_reading_is_shown', async () => {
  const r = rig(50);
  r.ask(60);
  assert.equal(timers.size, 1);
  r.now += ASK_MS - 1;
  fire();
  assert.equal(r.view.asked.raw, 60, 'not yet old');
  r.now += 60;
  fire();
  assert.deepEqual([r.view.asked, r.shows, timers.size], [null, 2, 0]);
  // a reading that came before the answer stands once nothing came for LATE_MS
  r.ask(60);
  r.read(30);
  await r.answer({ ok: true, sent: 60 });
  r.now += LATE_MS + 50;
  fire();
  assert.equal(r.view.asked, null);
});

console.log(`${n} core-volume-ask checks passed`);
