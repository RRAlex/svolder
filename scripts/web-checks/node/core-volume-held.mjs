/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for a held `+`: the core's real asker (core/volume-ask.js) before a device that walks
// its volume a step at a time (the volume's `walk_step_ms`). While a press is held and the ask is 2 steps
// ahead of where the device stands, also in a climb, a further raise asks nothing, so the volume stops
// soon after the release. What was asked is never taken back, a tap is never held back, a held `−` never.
// A device that does not walk is sent every press, held or not, as is the computer's volume
// (core-volume-press.mjs holds the posts of the two against each other).
// Run: node core-volume-held.mjs
import assert from 'node:assert/strict';
import {
  ASK_MS, HELD_AHEAD, createVolumeAsker, noteReading,
} from '../../../bins/svolderd/web/core/volume-ask.js';
import {
  REPEAT_AFTER_MS, REPEAT_EVERY_MS,
} from '../../../bins/svolderd/web/core/repeat.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };
/** How long the device takes for a step, as the Kara's profile says. */
const WALK = 300;

/** An asker over a volume read at `raw` (climbing to `target`) of a device that takes `walk` ms for a step
 * (`null`: its volume does not say), its writes never answered: `sent` is every step asked of the
 * core. */
function asking(raw, { target = null, walk = WALK, counted = true } = {}) {
  const vol = { raw, target, lo: 0, hi: 100, cap: null };
  if (walk !== null) vol.walk_step_ms = walk;
  const sent = [];
  const view = { asked: null };
  let now = 0;
  const asker = createVolumeAsker({
    view, signal: new AbortController().signal, volume: () => vol, inert: () => false, refuse() {},
    write: (step) => { sent.push(step); return new Promise(() => {}); },
    now: () => now, shown: () => 'dac', counted,
  });
  return {
    sent,
    tap: (by = 1) => asker.nudge(by, 'dac'),
    held: (by = 1) => asker.nudge(by, 'dac', true),
    read: (to, climb = null) => {
      Object.assign(vol, { raw: to, target: climb });
      noteReading(view, to, climb);
    },
    wait: (ms) => { now += ms; },
  };
}

await ok('a_held_raise_asks_nothing_while_the_ask_is_2_steps_ahead', () => {
  const r = asking(40);
  for (let i = 0; i < 10; i++) r.held();
  assert.deepEqual(r.sent, [41, 42]);
  r.read(41);
  for (let i = 0; i < 10; i++) r.held();
  assert.deepEqual(r.sent, [41, 42, 43], 'one more for each step the device takes');
});

await ok('taps_are_never_held_back_and_a_hold_after_them_takes_none_back', () => {
  const r = asking(16);
  for (let i = 0; i < 8; i++) r.tap();
  assert.equal(r.sent.at(-1), 24);
  r.read(18);
  const before = [...r.sent];
  for (let i = 0; i < 5; i++) r.held();
  assert.deepEqual(r.sent, before, 'the ask stays 24');
  r.tap();
  assert.equal(r.sent.at(-1), 25, 'a tap goes on from it');
  r.read(23);
  r.held();
  assert.equal(r.sent.at(-1), 25, '2 ahead');
  r.read(24);
  r.held();
  assert.equal(r.sent.at(-1), 26);
});

await ok('a_held_lowering_is_never_held_back', () => {
  const r = asking(40);
  for (let i = 0; i < 6; i++) r.held(-1);
  assert.deepEqual(r.sent, [39, 38, 37, 36, 35, 34]);
  // nor one behind raises the device has not taken: one step below them
  const up = asking(40);
  for (let i = 0; i < 6; i++) up.tap();
  up.held(-1);
  assert.equal(up.sent.at(-1), 45);
});

await ok('in_a_climb_the_2_steps_count_from_where_the_device_stands', () => {
  const r = asking(75, { target: 80 });
  for (let i = 0; i < 6; i++) r.held();
  assert.deepEqual(r.sent, [], 'its target is 5 ahead');
  r.read(79, 80);
  for (let i = 0; i < 6; i++) r.held();
  assert.deepEqual(r.sent, [81]);
  r.tap();
  assert.equal(r.sent.at(-1), 82, 'a tap moves the target on');
});

await ok('an_ask_the_page_shows_no_more_counts_by_the_step_the_device_is_on_its_way_to', () => {
  // ten taps, read on the way and not heard of again: the ask lapses, the walk to it goes on
  const r = asking(40);
  for (let i = 0; i < 10; i++) r.tap();
  r.read(43, 50);
  r.wait(ASK_MS + 1);
  const before = [...r.sent];
  for (let i = 0; i < 5; i++) r.held();
  assert.deepEqual(r.sent, before);
  // another hand's walk counts the same
  const other = asking(40, { target: 60 });
  other.held();
  assert.deepEqual(other.sent, []);
  // where nothing says that the device is on its way, 2 steps from the reading
  const silent = asking(40);
  for (let i = 0; i < 10; i++) silent.tap();
  silent.wait(ASK_MS + 1);
  silent.sent.length = 0;
  for (let i = 0; i < 5; i++) silent.held();
  assert.deepEqual(silent.sent, [41, 42]);
});

await ok('a_held_page_key_asks_nothing_while_its_last_is_on_its_way', () => {
  const r = asking(40);
  for (let i = 0; i < 4; i++) r.held(8);
  assert.deepEqual(r.sent, [48]);
  r.read(47);
  r.held(8);
  assert.deepEqual(r.sent, [48, 56]);
});

await ok('a_volume_that_does_not_walk_is_stepped_by_every_held_press', () => {
  // the computer's volume (`counted` false) has no such field either
  for (const more of [{ walk: null }, { walk: 0 }, { walk: null, counted: false }]) {
    const r = asking(40, more);
    for (let i = 0; i < 5; i++) r.held();
    assert.deepEqual(r.sent, [41, 42, 43, 44, 45], JSON.stringify(more));
  }
});

/** The presses of a `+` held for `hold` ms: the first one, then the repeats. */
const presses = (hold) => {
  const list = [0];
  for (let ms = REPEAT_AFTER_MS + REPEAT_EVERY_MS; ms < hold; ms += REPEAT_EVERY_MS) list.push(ms);
  return list;
};

/** `+` kept down for `hold` ms before a device that walks, the page reading each step: where the volume is
 * at the release and where it ends. `held` false says none of it: every press is a tap. */
function walking(hold, held) {
  const r = asking(40);
  const made = presses(hold);
  let at = 40;
  let due = null;
  let release = null;
  for (let now = 0; now <= hold + 60_000; now += 5) {
    const asks = r.sent.length;
    if (made.includes(now)) (now > 0 && held ? r.held : r.tap)();
    if (r.sent.length > asks && due === null) due = now + WALK;
    if (due !== null && now >= due) {
      at += 1;
      r.read(at);
      due = at < r.sent.at(-1) ? now + WALK : null;
    }
    if (now === hold) release = at;
    r.wait(5);
  }
  return { release, end: at };
}

await ok('a_device_that_walks_300_ms_a_step_stops_2_steps_after_the_release_and_is_no_slower_till_then', () => {
  for (const hold of [1000, 3000, 6000]) {
    const { release, end } = walking(hold, true);
    assert.equal(release, walking(hold, false).release, `${hold} ms`);
    assert.ok(end - release <= HELD_AHEAD, `${end - release} steps after ${hold} ms`);
  }
});

console.log(`${n} core-volume-held checks passed`);
