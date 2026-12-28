/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for presses of `+` and `−` while another hand lowers the volume: the core's real asker
// (core/volume-ask.js), volume actions and store, in virtual time, before a model of the daemon: one
// device write at a time, a climb's steps among them, one reading per 50 ms on the stream, and the
// daemon's rule for a press (the body's `from`): no further than the press itself from where the device
// is, or from a climb's target. Whatever the order, with the stream's readings up to 300 ms late, the
// device is never louder than the presses made add up to from the other hand's level, and with no other
// hand no press is lost: a drag ends where it was asked to, below three quarters and into the climb
// above, and what is shown moves only its way. A `+` kept down is the same as so many taps, since this
// device does not walk its volume (one that does: core-volume-held.mjs).
// The random orders of `+` number 300 (`PRESS_RUNS=N` for more). Run: node core-volume-press.mjs
import assert from 'node:assert/strict';
import { createStore } from '../../../bins/svolderd/web/core/store.js';
import { createVolumeActions } from '../../../bins/svolderd/web/core/volume-actions.js';
import {
  LATE_MS, askExpiry, createVolumeAsker, noteReading, shownRaw,
} from '../../../bins/svolderd/web/core/volume-ask.js';
import { createWrites } from '../../../bins/svolderd/web/core/write.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

/** The highest step a raise reaches at once; above it the daemon climbs. */
const SAFE = 75;
/** The stream's reading, and a climb's step, in ms. */
const STREAM = 50;
const CLIMB = 100;

/**
 * A page and a daemon with a device at `level` (climbing to `climb`), from 0 to 100. In ms: a device
 * write takes `write`, a request and a reading `net` each way, a write's answer `answer`, and the
 * stream's ticks stand at `phase`. `late()` is how much later than that a reading comes; none comes
 * before the one made before it. `at(ms, run)` plans something, `play(until)` runs what is planned.
 * `louder()` is by how many steps the device was ever louder than asked, `level()` where it is,
 * `end()` where the presses made end, `shown()` the step the page shows, `track` every step it showed.
 */
function room({
  level: first = 40, climb: heading = null, write = 100, net = 5, answer = net, phase = 0, late = () => 0,
} = {}) {
  let now = 0;
  let seq = 0;
  const plans = [];
  const at = (ms, run) => {
    const plan = { at: Math.max(now, ms), seq: seq++, run };
    plans.push(plan);
    return plan;
  };
  /** The page's timers, on the room's clock. */
  const timers = {
    setTimeout: (run, ms) => at(now + ms, run),
    clearTimeout: (plan) => {
      const i = plans.indexOf(plan);
      if (i >= 0) plans.splice(i, 1);
    },
  };

  // ---- the daemon ----
  let level = first;
  let climb = heading;
  let busy = false;
  let stepping = false;
  let told = false;
  let made = 0;
  let sum = 0;
  let end = () => (heading ?? first) + sum;
  let worst = 0;
  let ceiling = () => (heading ?? first) + made;
  const queue = [];
  let hear = () => {};
  let heard = 0;
  const tell = () => {
    if (told) return;
    told = true;
    const tick = phase + STREAM * Math.ceil((now - phase) / STREAM);
    at(tick, () => {
      told = false;
      const reading = { device: 'A', raw: level, target: climb };
      heard = Math.max(heard, now + net + late());
      at(heard, () => hear(reading));
    });
  };
  const move = (to) => {
    level = to;
    worst = Math.max(worst, level - ceiling());
    tell();
  };
  /** A level asked for, by the volume rule: at once up to `SAFE` or below the level, else a climb. */
  const glide = (raw) => (raw <= Math.max(SAFE, level) ? { to: raw, climb: null }
    : { to: Math.max(SAFE, level), climb: raw });
  const pressed = (raw, by) => {
    const from = climb !== null && by >= 0 ? climb : level;
    return raw < from ? raw : Math.max(0, Math.min(raw, from + by));
  };
  const next = () => {
    if (busy || queue.length === 0) return;
    busy = true;
    const { judge, done } = queue.shift();
    const got = judge();
    at(now + write, () => {
      busy = false;
      climb = got.climb;
      move(got.to);
      done(got);
      next();
    });
  };
  const send = (judge, done = () => {}) => { queue.push({ judge, done }); next(); };
  /** The climb's next step, a write like any other. The climb is on until its last one is answered: a
   * raise that comes before that moves its target on. */
  const climbing = () => {
    if (climb !== null && !busy) {
      const to = Math.min(level + 1, climb);
      busy = true;
      stepping = true;
      at(now + write, () => {
        busy = false;
        stepping = false;
        if (to === climb) climb = null;
        move(to);
        next();
      });
    }
    at(now + CLIMB, climbing);
  };
  const volume = (judge, done) => {
    const got = stepping && queue.length === 0 ? judge() : null;
    if (!got || got.climb === null) {
      send(judge, done);
      return;
    }
    climb = got.climb;
    done(got);
  };
  at(CLIMB, climbing);

  // ---- the page ----
  const posts = [];
  /** The posts the daemon refused: a level outside the range. */
  const refused = [];
  const store = createStore({
    shown: 'A', viewer: { signed_in: true, writes: true },
    device: { url: 'A', volume: { raw: first, lo: 0, hi: 100, cap: null, target: heading } },
  }, { fetch: async () => ({ status: 200, json: async () => ({}) }), signedOut() {} });
  store.setState('open');
  const actions = createVolumeActions({
    store, toast() {}, writes: createWrites({ store, post: async () => ({}), toast() {} }),
    post: (_path, body) => new Promise((resolve) => {
      posts.push(body);
      if (body.raw < 0 || body.raw > 100) {
        refused.push(body);
        at(now + net + answer, () => resolve({ status: 400, error: 'out of range' }));
        return;
      }
      at(now + net, () => volume(
        () => glide(typeof body.from === 'number' ? pressed(body.raw, body.raw - body.from) : body.raw),
        (got) => at(now + answer, () => resolve({
          status: 200, ...(got.climb === null ? { landed: { raw: got.to } } : { climbing: { target: got.climb } }),
        })),
      ));
    }),
  });
  const view = { asked: null };
  const { signal } = new AbortController();
  const asker = createVolumeAsker({
    view, signal, volume: () => store.part('volume', 'A'),
    inert: () => false, refuse() {}, now: () => now, shown: () => 'A',
    expiry: askExpiry({ view, now: () => now, redraw() {}, signal }),
    write: (step, device, from) => actions.setVolume(step, { device, from }),
  });
  hear = (reading) => {
    store.emit('volume', reading);
    noteReading(view, reading.raw, reading.target);
  };

  const shown = () => shownRaw(store.part('volume', 'A'), { asked: view.asked, now });
  const track = [shown()];

  return {
    posts,
    refused,
    track,
    shown,
    at,
    ask: (raw) => asker.ask(raw),
    /** A press of `+`: `held` for one that a button or a key kept down repeats. */
    press: (held = false) => { made++; sum++; asker.nudge(1, undefined, held); },
    down: () => { sum--; asker.nudge(-1); },
    /** Another hand sets the device to `raw`: from then on only the presses the device had not taken
     * by then may raise it. */
    lower: (raw) => send(() => {
      const taken = (climb ?? level) - (heading ?? first);
      ceiling = () => raw + made - taken;
      end = () => raw + sum - taken;
      return { to: raw, climb: null };
    }),
    reading: () => store.part('volume', 'A').raw,
    level: () => level,
    end: () => end(),
    louder: () => worst,
    async play(until) {
      const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
      Object.assign(globalThis, timers);
      try {
        for (;;) {
          plans.sort((a, b) => a.at - b.at || a.seq - b.seq);
          if (plans.length === 0 || plans[0].at > until) break;
          const plan = plans.shift();
          now = plan.at;
          plan.run();
          await new Promise((resolve) => { setImmediate(resolve); });
          if (shown() !== track.at(-1)) track.push(shown());
        }
      } finally {
        Object.assign(globalThis, real);
      }
      now = until;
    },
  };
}

await ok('a_press_queued_behind_one_another_hand_overtook_is_one_step_more', async () => {
  const r = room({ level: 44, net: 60 });
  r.at(0, r.press);
  r.at(10, () => r.lower(20));
  // the first press is on its way; the page has read the other hand's level
  r.at(230, () => { assert.equal(r.reading(), 20); assert.equal(r.posts.length, 1); r.press(); });
  await r.play(3000);
  assert.deepEqual(r.posts, [{ raw: 45, from: 44 }, { raw: 46, from: 45 }]);
  assert.equal(r.level(), 22, 'two presses from 20');
  assert.equal(r.louder(), 0);
});

await ok('a_press_after_a_lowering_read_before_the_writes_answer_is_one_step', async () => {
  const r = room({ write: 20, answer: 60 });
  const heard = [];
  for (const ms of [0, 10, 20]) r.at(ms, r.press);
  r.at(105, () => r.lower(20));
  for (let ms = 1; ms < 400; ms++) r.at(ms, () => { if (heard.at(-1) !== r.reading()) heard.push(r.reading()); });
  // the write is answered, and the reading could still be from before it: one press
  r.at(400, () => {
    assert.deepEqual(heard, [40, 41, 20], 'the page never read 43');
    assert.equal(r.shown(), 43);
    r.press();
  });
  // long after: one more
  r.at(2500, () => { assert.equal(r.level(), 21); r.press(); });
  await r.play(4000);
  assert.deepEqual(r.posts, [
    { raw: 41, from: 40 }, { raw: 43, from: 41 }, { raw: 44, from: 43 }, { raw: 22, from: 21 },
  ]);
  assert.equal(r.level(), 22);
  assert.equal(r.louder(), 0);
});

await ok('a_held_press_over_a_slow_write_goes_on_from_another_hands_lowering', async () => {
  for (const [write, net] of [[100, 5], [40, 60], [250, 5]]) {
    const r = room({ write, net });
    for (let i = 0; i < 20; i++) r.at(i * 90, r.press);
    r.at(925, () => r.lower(20));
    await r.play(6000);
    assert.equal(r.louder(), 0, `${write} ms a write, ${net} ms away: ${JSON.stringify(r.posts)}`);
    assert.ok(r.level() < 40, `it ended at ${r.level()}`);
  }
});

await ok('a_press_during_a_climb_is_one_step_from_its_target_or_from_the_lowering_that_ended_it', async () => {
  const on = room({ level: 82, climb: 95 });
  on.at(10, on.press);
  await on.play(4000);
  assert.deepEqual(on.posts, [{ raw: 96, from: 95 }]);
  assert.equal(on.level(), 96, 'the climb goes one step further');
  // another hand ends the climb; the page has not read it yet
  const ended = room({ level: 82, climb: 95, write: 20, net: 60 });
  ended.at(0, () => ended.lower(20));
  ended.at(30, ended.press);
  await ended.play(4000);
  assert.deepEqual(ended.posts, [{ raw: 96, from: 95 }]);
  assert.equal(ended.level(), 21);
  assert.equal(ended.louder(), 0);
});

await ok('a_press_behind_a_level_asked_for_goes_on_from_that_level', async () => {
  // on its way: the press is one step from it
  const down = room();
  down.at(0, () => down.ask(0));
  down.at(10, down.press);
  await down.play(2000);
  assert.deepEqual([down.posts, down.level()], [[{ raw: 0 }, { raw: 1, from: 0 }], 1]);
  // still waiting: the level and the press go out as one level
  const waits = room();
  waits.at(0, () => waits.ask(50));
  waits.at(10, () => waits.ask(60));
  waits.at(20, waits.press);
  await waits.play(2000);
  assert.deepEqual([waits.posts, waits.level()], [[{ raw: 50 }, { raw: 61 }], 61]);
});

await ok('a_press_down_behind_a_level_still_waiting_never_raises_another_hands_lowering', async () => {
  for (const [presses, other, level, last] of [
    [1, 20, 19, { raw: 59, from: 60 }],
    [3, 20, 17, { raw: 57, from: 60 }],
    [1, null, 59, { raw: 59, from: 60 }],
  ]) {
    const r = room({ level: 70, write: 250 });
    r.at(0, () => r.ask(64));
    r.at(10, () => r.ask(60));
    for (let i = 0; i < presses; i++) r.at(20 + i, r.down);
    if (other !== null) r.at(30, () => r.lower(other));
    await r.play(3000);
    const said = `${presses} down, another hand: ${other}`;
    assert.equal(r.level(), level, said);
    assert.deepEqual(r.posts, [{ raw: 64 }, last], said);
  }
});

await ok('a_press_down_behind_a_raise_still_waiting_is_one_step_below_it', async () => {
  // 20 is on its way, 60 and the presses wait
  for (const [presses, other, level, last] of [
    [1, null, 59, { raw: 59, from: 20 }],
    [3, null, 57, { raw: 57, from: 20 }],
    [1, 10, 49, { raw: 59, from: 20 }],
  ]) {
    const r = room({ level: 70, write: 120 });
    r.at(0, () => r.ask(20));
    r.at(40, () => r.ask(60));
    for (let i = 0; i < presses; i++) r.at(80 + i, r.down);
    if (other !== null) r.at(90, () => r.lower(other));
    await r.play(3000);
    const said = `${presses} down, another hand: ${other}`;
    assert.deepEqual(r.posts, [{ raw: 20 }, last], said);
    assert.equal(r.level(), level, said);
  }
});

await ok('two_presses_up_and_one_down_before_any_reading_end_one_step_up', async () => {
  for (const write of [20, 120, 250]) {
    const r = room({ level: 70, write });
    r.at(0, r.press);
    r.at(1, r.press);
    r.at(2, () => { assert.equal(r.reading(), 70); r.down(); });
    await r.play(3000);
    assert.equal(r.level(), 71, `${write} ms a write: ${JSON.stringify(r.posts)}`);
    assert.equal(r.louder(), 0);
  }
});

await ok('a_press_down_behind_a_level_still_waiting_counts_from_it_once_the_pages_own_step_is_read', async () => {
  // 20 is read, 60 is on its way or still waits
  for (const [at, other, level] of [[200, null, 59], [200, 10, 10]]) {
    const r = room({ level: 70, write: 120 });
    r.at(0, () => r.ask(20));
    r.at(40, () => r.ask(60));
    r.at(at, () => { assert.equal(r.reading(), 20); r.down(); });
    if (other !== null) r.at(at - 5, () => r.lower(other));
    await r.play(3000);
    assert.ok(other === null ? r.level() === level : r.level() <= level,
      `another hand: ${other}: ${r.level()} ${JSON.stringify(r.posts)}`);
  }
});

await ok('quick_presses_down_add_up_when_another_hand_lowers_the_volume', async () => {
  const presses = [0, 48, 74, 118, 140, 185, 225, 273];
  for (const write of [20, 60, 120]) {
    for (const net of [1, 5, 30]) {
      for (const ms of [0, 1, 40, 90, 150, 260]) {
        const r = room({ write, net });
        for (const each of presses) r.at(each, r.down);
        r.at(ms, () => r.lower(15));
        await r.play(4000);
        const said = `${write} ms a write, ${net} ms away, lowered at ${ms}: ${JSON.stringify(r.posts)}`;
        assert.equal(r.level(), r.end(), said);
        assert.equal(r.louder(), 0, said);
      }
    }
  }
});

await ok('quick_presses_down_end_at_the_lowest_step', async () => {
  for (const ms of [1, 40, 90, 150, 200]) {
    for (const write of [20, 60, 120, 250]) {
      const r = room({ level: 12, write, net: 5 });
      for (const each of [0, 48, 74, 118, 140, 185, 225, 273]) r.at(each, r.down);
      r.at(ms, () => r.lower(3));
      await r.play(4000);
      const said = `${write} ms a write, lowered at ${ms}: ${JSON.stringify(r.posts)}`;
      assert.deepEqual([r.level(), r.refused], [Math.max(0, r.end()), []], said);
    }
  }
});

await ok('a_press_down_from_another_hands_raise_goes_on_from_there', async () => {
  // the press lands at 14; another hand's 28 is read before the answer to it
  const r = room({ write: 20, net: 5, answer: 300 });
  r.at(0, r.down);
  r.at(5, () => r.lower(15));
  r.at(120, () => r.lower(28));
  r.at(200, () => { assert.equal(r.reading(), 28); r.down(); });
  await r.play(3000);
  assert.deepEqual(r.posts, [{ raw: 39, from: 40 }, { raw: 27, from: 28 }]);
  assert.equal(r.level(), 27);
});

await ok('another_hands_level_read_before_the_writes_answer_is_shown_soon_after_it', async () => {
  const r = room({ write: 20, answer: 200 });
  r.at(0, r.press);
  r.at(6, () => r.lower(20));
  r.at(60, () => { assert.deepEqual([r.reading(), r.shown()], [20, 41]); });
  await r.play(225 + LATE_MS + 60);
  assert.equal(r.shown(), 20);
  assert.ok(r.track.at(-1) === 20 && r.track.length === 3, `${r.track}`);
});

/** A lateness of `ms` for one reading in `each`, none for the others. */
const lateness = (ms, each = 1) => { let i = 0; return () => (i++ % each === 0 ? ms : 0); };

await ok('a_reading_of_the_pages_own_earlier_step_after_the_next_ones_answer_costs_no_step', async () => {
  // 41 is read before the second write lands, and heard after its answer
  const r = room({ write: 20, net: 2, phase: 45, late: lateness(40, 2) });
  const heard = [];
  r.at(20, r.press);
  r.at(50, r.press);
  r.at(80, () => { heard.push(r.level(), r.reading(), r.shown()); });
  r.at(95, () => { heard.push(r.level(), r.reading(), r.shown()); r.press(); });
  await r.play(3000);
  assert.deepEqual(heard, [42, 40, 42, 42, 41, 42], 'the device, the reading and what is shown, before and after it');
  assert.deepEqual(r.posts, [{ raw: 41, from: 40 }, { raw: 42, from: 41 }, { raw: 43, from: 42 }]);
  assert.equal(r.level(), 43);
});

await ok('a_drag_ends_where_it_was_asked_to_and_what_is_shown_goes_only_its_way_however_late_the_readings', async () => {
  const drags = {
    up: [40, [[25, 1]]],
    down: [40, [[25, -1]]],
    up_and_back: [40, [[15, 1], [8, -1]]],
    down_and_back: [40, [[15, -1], [8, 1]]],
    // past three quarters, where the daemon climbs, and in the climb from its start
    'up into the climb': [70, [[25, 1]]],
    'up in the climb': [80, [[12, 1]]],
  };
  for (const [name, [level, parts]] of Object.entries(drags)) {
    for (const [ms, each] of [[0, 1], [20, 1], [80, 1], [300, 1], [40, 3], [150, 3], [300, 3]]) {
      for (const gap of [9, 16, 25, 90, 130]) {
        for (const write of [15, 20, 60, 250]) {
          for (const phase of [0, 20, 40]) {
            const r = room({ level, write, net: 2, phase, late: lateness(ms, each) });
            const moves = parts.flatMap(([count, way]) => Array(count).fill(way));
            moves.forEach((way, i) => r.at(20 + i * gap, way > 0 ? r.press : r.down));
            await r.play(12000);
            const what = `${name}, 1 reading in ${each} ${ms} ms late, a move each ${gap} ms, ${write} ms a write, at ${phase}`;
            assert.equal(r.level(), r.end(), `${what}: ${JSON.stringify(r.posts)}`);
            assert.equal(r.louder(), 0, what);
            const turns = r.track.slice(2).filter((step, i) => (step > r.track[i + 1]) !== (r.track[i + 1] > r.track[i]));
            assert.equal(turns.length, parts.length - 1, `${what}: shown ${r.track}`);
          }
        }
      }
    }
  }
});

await ok('a_press_down_before_the_page_has_read_a_climb_ends_it_where_the_device_is', async () => {
  for (const write of [20, 60, 100]) {
    for (const ms of [0, 100, 300]) {
      const r = room({ level: 70, write, net: 2, late: lateness(ms) });
      for (let i = 0; i < 12; i++) r.at(20 + i * 16, r.press);
      let was = null;
      r.at(205, () => { was = r.level(); r.down(); });
      await r.play(8000);
      assert.ok(r.level() < Math.max(was, SAFE), `from ${was} it went to ${r.level()}: ${JSON.stringify(r.posts)}`);
      assert.equal(r.louder(), 0);
    }
  }
});

await ok('another_hand_at_one_of_the_pages_own_steps_is_gone_on_from_by_the_press_alone_and_shown_soon', async () => {
  for (const ms of [0, 80, 300]) {
    for (const to of [41, 45, 49]) {
      for (const pause of [0, 30, 120, 400, 900]) {
        const r = room({ write: 20, net: 2, late: lateness(ms) });
        for (let i = 0; i < 10; i++) r.at(20 + i * 16, r.press);
        r.at(230, () => { assert.equal(r.level(), 50); r.lower(to); });
        r.at(255 + pause, () => { assert.equal(r.level(), to); r.press(); });
        await r.play(255 + pause + 1500);
        const what = `to ${to}, readings ${ms} ms late, a press ${pause} ms after: ${JSON.stringify(r.posts)}`;
        assert.equal(r.louder(), 0, what);
        assert.equal(r.level(), to + 1, what);
        assert.equal(r.shown(), to + 1, what);
      }
      // with no press after it the page shows the other hand's level, and counts from it
      const r = room({ write: 20, net: 2, late: lateness(ms) });
      for (let i = 0; i < 10; i++) r.at(20 + i * 16, r.press);
      r.at(230, () => r.lower(to));
      r.at(230 + LATE_MS + 100, () => { assert.equal(r.shown(), to, `to ${to}, ${ms} ms late`); r.press(); });
      await r.play(3000);
      assert.deepEqual(r.posts.at(-1), { raw: to + 1, from: to });
    }
  }
});

await ok('a_level_asked_for_at_a_step_read_late_is_sent', async () => {
  const r = room({ write: 20, net: 2, phase: 45, late: lateness(40, 2) });
  r.at(20, () => r.ask(50));
  r.at(50, () => r.ask(60));
  // the device is at 60, the page reads the 50 it was at before
  r.at(95, () => { assert.deepEqual([r.level(), r.reading()], [60, 50]); r.ask(50); });
  await r.play(3000);
  assert.equal(r.level(), 50);
});

await ok('a_plus_kept_down_is_sent_as_taps_are_on_a_device_that_does_not_walk_climb_included', async () => {
  for (const level of [20, 60, 70, 80]) {
    for (const write of [25, 100, 400, 1500]) {
      const [held, taps] = [true, false].map((kept) => {
        const r = room({ level, write });
        for (let i = 0; i < 30; i++) r.at(i === 0 ? 0 : 380 + i * 70, () => r.press(kept && i > 0));
        return r;
      });
      await held.play(60_000);
      await taps.play(60_000);
      const said = `from ${level}, ${write} ms a write`;
      assert.deepEqual([held.posts, held.track], [taps.posts, taps.track], said);
      assert.equal(held.level(), Math.min(100, level + 30), said);
    }
  }
});

/** Numbers from 0 up to 1, the same for the same `seed`. */
function numbers(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RUNS = Number(process.env.PRESS_RUNS ?? 300);

await ok('in_any_order_no_press_is_louder_than_itself_and_none_is_lost_without_another_hand', async () => {
  for (const [other, late] of [[true, false], [false, false], [true, true], [false, true]]) {
    let louder = 0;
    let lost = 0;
    let example = null;
    for (let seed = 1; seed <= RUNS; seed++) {
      const random = numbers(seed);
      const pick = (from) => from[Math.floor(random() * from.length)];
      const held = random() < 0.3;
      const net = pick([1, 5, 60]);
      const setup = {
        // some go above three quarters, where the daemon climbs
        level: pick([40, 40, 70, 78]),
        write: pick([20, 40, 60, 100, 250]),
        net,
        // no faster than the stream: they take the same road
        answer: net + pick([0, 0, 60, 200]),
        phase: Math.floor(random() * STREAM),
      };
      // each reading comes up to `most` later, and a drag goes back some of its way
      const most = late ? pick([20, 100, 300]) : 0;
      const back = late && setup.level === 40 && random() < 0.5;
      const r = room({ ...setup, late: late ? () => (random() < 0.5 ? random() * most : 0) : undefined });
      let ms = 0;
      const count = held ? 18 : 3 + Math.floor(random() * 8);
      for (let i = 0; i < count; i++) {
        r.at(ms, back && i > count / 2 ? r.down : r.press);
        ms += held ? 90 : (late ? 10 : 80) + Math.floor(random() * 320);
      }
      const later = random() < 0.5;
      if (later) r.at(ms + 1500, r.press);
      if (other) r.at(Math.floor(random() * ms), () => r.lower(20));
      await r.play(ms + 9000);
      if (r.louder() > 0) {
        louder++;
        example ??= { seed, held, ...setup, louder: r.louder(), posts: r.posts };
      }
      if (!other && r.level() !== r.end()) {
        lost++;
        example ??= { seed, held, ...setup, level: r.level(), end: r.end(), posts: r.posts };
      }
    }
    assert.deepEqual([louder, lost], [0, 0], `another hand: ${other}, late: ${late}, of ${RUNS}: ${JSON.stringify(example)}`);
  }
});

console.log(`${n} core-volume-press checks passed`);
