/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the page's hand on the volume (core/volume-hand.js, with core/volume-actions.js and the
// real store) in virtual time, before a stand-in for svolderd that takes each number once and counts from
// one goal: what goes out and when, what comes again after a lost request or answer, a drag's one post
// at a time, letting go, the ten seconds, a raise given up that arrives after all, one that comes too late,
// the two messages, runs of svolderd, and what is drawn meanwhile.
// Random plays with posts and answers that are lost, late and swapped, a stream that is late, and another
// hand: every gesture is taken once and in its order, and the picture ends at the goal (`HAND_RUNS=N` for
// more); and plays with an svolderd that stands still, which is never louder than what the page drew. That
// svolderd counts as the stand-in does is the table's business (core-volume-gestures.mjs).
// Run: node core-volume-hand.mjs
import assert from 'node:assert/strict';
import { createStore } from '../../../bins/svolderd/web/core/store.js';
import { createVolumeActions } from '../../../bins/svolderd/web/core/volume-actions.js';
import {
  KEPT_MS, NOT_LOWERED, POSTS, POST_MAX, createVolumeHand,
} from '../../../bins/svolderd/web/core/volume-hand.js';
import { counted, mayRaise, pointerAt } from '../../../bins/svolderd/web/core/volume-gestures.js';
import { REOPEN_MS } from '../../../bins/svolderd/web/core/stream.js';
import { NO_ANSWER } from '../../../bins/svolderd/web/core/api.js';
import { createWrites } from '../../../bins/svolderd/web/core/write.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

/** The harness's clock, in place of the page's timers. */
let now = 0;
let plans = [];
let seq = 0;
globalThis.setTimeout = (run, ms = 0) => {
  const plan = { at: now + ms, seq: seq++, run };
  plans.push(plan);
  return plan;
};
globalThis.clearTimeout = (plan) => { plans = plans.filter((on) => on !== plan); };
/** How long the computer slept: the clock goes on then, and no timer does. */
let slept = 0;
Date.now = () => now + slept;
/** Let every promise that can settle do so. */
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
/** Let `ms` pass. */
async function pass(ms) {
  await settle();
  const end = now + ms;
  for (;;) {
    const [plan] = plans.filter((on) => on.at <= end).sort((a, b) => a.at - b.at || a.seq - b.seq);
    if (!plan) break;
    now = plan.at;
    plans = plans.filter((on) => on !== plan);
    plan.run();
    await settle();
  }
  now = end;
}

const MAYBE = 'not done: svolderd was started again meanwhile';
/** What svolderd does of a gesture that it may have done before. */
const twice = (does) => {
  if (does.do === 'pull') return { do: 'most', raw: does.raw };
  return mayRaise(does) ? null : does;
};

/** The stand-in for svolderd: `take(body)` is the answer to a post, `goal()` what the stream says. */
function daemon(level, { run = 'r1' } = {}) {
  const volume = { lo: 0, hi: 100, cap: null, raw: level, target: null };
  const hands = new Map();
  const done = [];
  let count = 1;
  const goal = () => ({
    device: 'A', raw: volume.raw, n: count, run,
    hands: [...hands].map(([from, { taken, missed }]) => ({ from, taken, ...(missed ? { missed } : {}) })),
  });
  return {
    volume,
    done,
    goal,
    /** svolderd starts again: it knows no page any more. */
    again(next) { run = next; hands.clear(); count = 1; },
    /** Another hand leaves the volume at `raw`. */
    turn(raw) { volume.raw = raw; count++; },
    take({ from, run: named, gestures }) {
      const again = named === undefined ? !hands.has(from) && gestures[0]?.n > 1 : named !== run;
      const hand = hands.get(from) ?? { taken: 0, pointer: null };
      hands.set(from, hand);
      for (const { n: number, ...does } of gestures) {
        if (number <= hand.taken) continue;
        hand.taken = number;
        hand.missed = undefined;
        count++;
        const real = again ? twice(does) : does;
        if (!real) {
          hand.missed = { n: number, text: MAYBE };
          continue;
        }
        const at = counted({ goal: volume.raw, pointer: hand.pointer }, [real], volume);
        hand.pointer = at.pointer;
        volume.raw = at.goal;
        done.push({ from, n: number, ...real });
      }
      return { status: 200, taken: hand.taken, goal: goal() };
    },
  };
}

/** A page over `d` whose posts go where `net(body, io)` takes them (to `d` at once unless given). */
function page(d, { net = async (body) => d.take(body), hear = true, viewer = {}, name = 'p' } = {}) {
  const store = createStore({
    v: 1, viewer: { signed_in: true, guest: false, writes: true, ...viewer },
    fleet: { devices: [] }, shown: 'A', device: { url: 'A', volume: { ...d.volume } }, followed: {},
  }, { fetch: async () => ({ status: 0, json: async () => ({}) }) });
  const posts = [];
  const said = [];
  const loads = [];
  const post = (path, body, io) => {
    posts.push({ at: now, path, body, io, numbers: body.gestures?.map((on) => on.n) });
    return net(body, io, posts.at(-1));
  };
  const toast = (text) => said.push(text);
  const hand = createVolumeHand({
    store, post, toast, name, reload: () => loads.push(now),
  });
  const writes = createWrites({ store, post, toast });
  const actions = createVolumeActions({ store, writes, hand });
  const on = { device: 'A' };
  /** The stream says where the volume is and goes. */
  const tell = () => {
    store.emit('volume', { device: 'A', raw: d.volume.raw, target: null });
    store.emit('goal', d.goal());
  };
  if (hear) tell();
  return {
    store, hand, posts, said, loads, tell,
    press: (by, options) => actions.pressVolume(by, { ...on, ...options }),
    touch: (raw) => actions.setVolume(raw, on),
    hold: (raw) => actions.holdVolume(raw, on),
    pull: (raw) => actions.pullVolume(raw, on),
    stop: () => actions.stopClimb(on),
    step: () => hand.step('A'),
  };
}
/** A way to svolderd that never answers. */
const silent = () => new Promise(() => {});
/** One that fails at once. */
const broken = async () => ({ status: 0, error: NO_ANSWER });
/** An svolderd `d` that stands still: every post reaches it and waits, also one the page gave up. `thaw(oldest)`
 * has it take them all, the oldest first or the newest, and every one after that at once. */
function frozen(d) {
  let held = [];
  return {
    net: (body, io) => {
      if (!held) return Promise.resolve(d.take(structuredClone(body)));
      return new Promise((done) => {
        io.signal?.addEventListener('abort', () => done({ status: 0, aborted: true }));
        held.push(() => done(d.take(structuredClone(body))));
      });
    },
    async thaw(oldest = true) {
      const all = (oldest ? held : held?.reverse()) ?? [];
      held = null;
      for (const take of all) {
        take();
        await settle();
      }
    },
  };
}

// ---------------------------------------------------------------------- what goes out

await ok('a_press_is_drawn_at_once_and_sent_in_the_same_turn', async () => {
  const d = daemon(40);
  const p = page(d);
  const answer = p.press(1);
  assert.equal(p.step(), 41, 'drawn before anything is sent');
  await settle();
  assert.deepEqual(p.posts.map((on) => [on.at, on.path, on.body]), [[now, 'api/v1/devices/A/volume/gestures',
    { from: 'p', run: 'r1', gestures: [{ n: 1, do: 'press', by: 1 }] }]]);
  assert.deepEqual(await answer, { ok: true, status: 200, raw: 41 });
  assert.equal(d.volume.raw, 41);
});

await ok('every_way_of_the_hand_is_a_gesture_of_its_own', async () => {
  const d = daemon(40);
  const p = page(d);
  p.press(-8);
  p.touch(50);
  p.hold(50);
  p.pull(52);
  p.stop();
  await settle();
  assert.deepEqual(p.posts[0].body.gestures, [
    { n: 1, do: 'press', by: -8 }, { n: 2, do: 'level', raw: 50, shown: 32 }, { n: 3, do: 'hold', raw: 50 },
    { n: 4, do: 'pull', raw: 52 }, { n: 5, do: 'stop' },
  ]);
  assert.equal(p.posts.length, 1, 'what one turn makes goes together');
});

await ok('nothing_is_skipped_that_seems_to_change_nothing', async () => {
  const d = daemon(0);
  const p = page(d);
  // another hand has turned it up, and the page has not heard
  d.turn(30);
  assert.equal(p.step(), 0);
  await p.touch(0);
  assert.equal(d.volume.raw, 0, 'Home at the bottom is sent');
  d.turn(30);
  await p.press(-1);
  assert.equal(d.volume.raw, 29, 'a press down at the bottom is sent');
});

await ok('a_post_carries_all_that_has_no_answer_oldest_first', async () => {
  const d = daemon(40);
  const p = page(d, { net: silent });
  p.press(1);
  await settle();
  p.press(1);
  await settle();
  assert.deepEqual(p.posts.map((on) => on.numbers), [[1], [1, 2]]);
  assert.equal(p.step(), 42);
});

await ok('no_more_than_two_posts_are_out_and_what_waits_goes_with_the_next', async () => {
  const d = daemon(40);
  const open = [];
  const p = page(d, { net: (body) => new Promise((done) => { open.push(() => done(d.take(body))); }) });
  for (let i = 0; i < 5; i++) {
    p.press(-1);
    await settle();
  }
  assert.equal(POSTS, 2);
  assert.deepEqual(p.posts.map((on) => on.numbers), [[1], [1, 2]]);
  assert.equal(p.step(), 35, 'drawn all the same');
  open[0]();
  await settle();
  assert.deepEqual(p.posts.at(-1).numbers, [2, 3, 4, 5]);
});

await ok('a_post_is_no_longer_than_svolderd_takes_and_the_rest_goes_with_the_next', async () => {
  const d = daemon(40);
  const sizes = [];
  const p = page(d, {
    net: async (body) => {
      sizes.push(JSON.stringify(body).length);
      return sizes.at(-1) > POST_MAX ? { status: 413, error: 'too long' } : d.take(body);
    },
  });
  for (let i = 0; i < 500; i++) {
    p.press(1);
    p.press(-1);
  }
  const down = p.press(-15);
  assert.equal(p.step(), 25);
  await pass(100);
  assert.deepEqual([d.volume.raw, p.step(), p.said], [25, 25, []]);
  assert.equal((await down).ok, true);
  assert.deepEqual(d.done.map((on) => on.n), Array.from({ length: 1001 }, (_, i) => i + 1));
  assert.ok(sizes.every((size) => size <= POST_MAX), `${sizes}`);
  assert.ok(sizes[0] > POST_MAX - 50, `the first is full: ${sizes}`);
});

await ok('a_drag_has_one_post_out_and_only_its_newest_step_in_the_next', async () => {
  const d = daemon(40);
  const open = [];
  const p = page(d, { net: (body) => new Promise((done) => { open.push(() => done(d.take(body))); }) });
  p.hold(40);
  await settle();
  for (const raw of [42, 45, 44, 47]) {
    p.pull(raw);
    await settle();
  }
  assert.equal(p.posts.length, 2, 'the first step does not wait for the hold');
  assert.equal(p.step(), 47);
  open[0]();
  await settle();
  assert.equal(p.posts.length, 2);
  open[1]();
  await settle();
  assert.deepEqual(p.posts.at(-1).body.gestures, [{ n: 3, do: 'pull', raw: 47 }]);
  p.pull(50);
  await settle();
  assert.equal(p.posts.length, 3);
  // a press does not wait for a drag's post
  p.press(-1);
  await settle();
  assert.deepEqual(p.posts.at(-1).body.gestures.map((on) => on.do), ['pull', 'pull', 'press']);
  assert.equal(p.step(), 49);
});

await ok('a_held_raise_stays_two_steps_ahead_of_a_device_that_walks_and_nothing_else_does', async () => {
  const d = daemon(40);
  const p = page(d);
  p.store.emit('volume', { device: 'A', walk_step_ms: 300 });
  for (let i = 0; i < 6; i++) p.press(1, { held: true });
  assert.equal(p.step(), 42);
  p.press(1);
  assert.equal(p.step(), 43, 'a tap goes on');
  for (let i = 0; i < 6; i++) p.press(-1, { held: true });
  assert.equal(p.step(), 37, 'nor does a held lowering wait');
});

await ok('a_level_is_held_to_the_range_and_the_cap_and_a_guest_makes_none', async () => {
  const d = daemon(40);
  const p = page(d);
  p.store.emit('volume', { device: 'A', cap: 60 });
  p.touch(90.4);
  p.pull(-3);
  await settle();
  assert.deepEqual(p.posts[0].body.gestures.map((on) => on.raw), [60, 0]);
  const guest = page(d, { viewer: { guest: true } });
  assert.equal((await guest.press(-1)).ok, false);
  assert.equal(guest.posts.length, 0);
  assert.equal(guest.said.length, 1);
});

// ---------------------------------------------------------------------- what is lost

await ok('a_lost_request_goes_again_at_once_and_then_at_the_streams_pace', async () => {
  const d = daemon(40);
  let fails = 3;
  const p = page(d, { net: async (body) => (fails-- > 0 ? broken() : d.take(body)) });
  const start = now;
  p.press(-1);
  await pass(3 * REOPEN_MS);
  assert.deepEqual(p.posts.map((on) => on.at - start), [0, 0, REOPEN_MS, 2 * REOPEN_MS]);
  assert.equal(d.volume.raw, 39);
  assert.deepEqual(p.said, []);
});

await ok('a_failure_of_svolderds_and_an_answer_that_says_nothing_are_no_refusal', async () => {
  for (const nothing of [{ status: 503, error: 'busy' }, { status: 500 }, { status: 200 }]) {
    const d = daemon(40);
    let first = true;
    const p = page(d, {
      net: async (body) => {
        if (!first) return d.take(body);
        first = false;
        return nothing;
      },
    });
    const pressed = p.press(1);
    await pass(100);
    assert.deepEqual([d.volume.raw, p.posts.length, p.said], [41, 2, []], JSON.stringify(nothing));
    assert.equal((await pressed).ok, true);
  }
});

await ok('the_first_failure_after_an_answer_is_sent_again_at_once', async () => {
  const d = daemon(40);
  let left = 1;
  const p = page(d, { net: async (body) => (left-- > 0 ? broken() : d.take(body)) });
  p.press(1);
  await pass(100);
  assert.equal(d.volume.raw, 41);
  left = 1;
  p.press(1);
  await pass(100);
  assert.equal(d.volume.raw, 42);
});

await ok('a_lost_answer_counts_a_press_once', async () => {
  const d = daemon(40);
  let lose = true;
  const p = page(d, {
    net: async (body) => {
      const answer = d.take(body);
      if (!lose) return answer;
      lose = false;
      return broken();
    },
  });
  p.press(1);
  await settle();
  assert.equal(p.posts.length, 2);
  assert.equal(d.volume.raw, 41);
  assert.equal(p.step(), 41);
});

await ok('a_post_that_hangs_is_followed_by_another_and_gives_its_connection_up', async () => {
  const d = daemon(40);
  const ended = [];
  const p = page(d, {
    net: (body, io) => new Promise((done) => {
      io.signal?.addEventListener('abort', () => { ended.push(body.gestures.length); done({ status: 0, aborted: true }); });
    }),
  });
  const start = now;
  p.press(-1);
  await pass(2 * REOPEN_MS);
  assert.deepEqual(p.posts.map((on) => on.at - start), [0, REOPEN_MS, 2 * REOPEN_MS]);
  assert.equal(ended.length, 1, 'no more than two connections are held');
});

await ok('the_stream_says_what_is_taken_when_no_answer_does', async () => {
  const d = daemon(40);
  const p = page(d, { net: (body) => { d.take(body); return silent(); } });
  const done = p.press(1);
  await settle();
  p.tell();
  assert.deepEqual(await done, { ok: true, status: 200, raw: 41 });
  await pass(2 * REOPEN_MS);
  assert.equal(p.posts.length, 1, 'nothing goes again');
});

await ok('a_goal_of_another_device_moves_nothing_here', async () => {
  const d = daemon(40);
  const p = page(d);
  p.store.emit('goal', { ...d.goal(), device: 'B', raw: 90, n: 99 });
  assert.equal(p.step(), 40);
  p.press(1);
  await settle();
  assert.deepEqual([p.step(), d.volume.raw], [41, 41]);
});

await ok('of_two_goals_the_newer_counts_whichever_came_first', async () => {
  const d = daemon(40);
  const p = page(d);
  const old = d.goal();
  d.turn(50);
  p.store.emit('goal', d.goal());
  p.store.emit('goal', old);
  assert.equal(p.step(), 50);
  const before = d.goal();
  d.again('r2');
  d.turn(20);
  p.store.emit('goal', d.goal());
  assert.equal(p.step(), 20, 'a run not heard of before is newer');
  p.store.emit('goal', { ...before, n: 99 });
  assert.equal(p.step(), 20, 'and one that is over is not');
});

await ok('a_raise_is_not_done_twice_by_an_svolderd_that_started_again', async () => {
  const d = daemon(40);
  let first = true;
  const p = page(d, {
    net: async (body) => {
      const answer = d.take(body);
      if (!first) return answer;
      first = false;
      d.again('r2');
      return broken();
    },
  });
  p.press(1);
  await settle();
  assert.equal(p.posts[1].body.run, 'r1', 'the run it was made in');
  assert.equal(d.volume.raw, 41);
  assert.deepEqual(p.said, [MAYBE]);
  await p.press(1);
  assert.equal(p.posts.at(-1).body.run, 'r2');
  assert.equal(d.volume.raw, 42);
});

await ok('a_drag_is_over_as_svolderd_starts_again', async () => {
  const d = daemon(40);
  const p = page(d);
  p.hold(40);
  p.pull(45);
  await settle();
  assert.equal(p.step(), 45);
  d.again('r2');
  p.tell();
  p.pull(50);
  assert.equal(p.step(), 45, 'svolderd does not know the pointer any more');
  await settle();
  assert.deepEqual([p.step(), d.volume.raw], [45, 45]);
  p.pull(43);
  await settle();
  assert.deepEqual([p.step(), d.volume.raw], [43, 43]);
});

await ok('gestures_of_two_runs_do_not_share_a_post', async () => {
  const d = daemon(40);
  const open = [];
  const p = page(d, { net: (body) => new Promise((done) => { open.push(() => done(d.take(body))); }) });
  p.press(1);
  await settle();
  d.again('r2');
  p.store.emit('goal', d.goal());
  p.press(1);
  p.press(1);
  await settle();
  assert.deepEqual(p.posts.map((on) => [on.body.run, on.numbers]), [['r1', [1]]]);
  open[0]();
  await settle();
  assert.deepEqual([p.posts[1].body.run, p.posts[1].numbers], ['r2', [2, 3]]);
  open[1]();
  await settle();
  assert.equal(d.volume.raw, 42, 'only the one that may have been done before is not');
});

await ok('a_raise_made_before_any_goal_was_heard_is_sent_once', async () => {
  const d = daemon(40);
  let first = true;
  const p = page(d, {
    hear: false,
    net: async (body) => {
      const answer = d.take(body);
      if (!first) return answer;
      first = false;
      d.again('r2');
      return broken();
    },
  });
  p.press(1);
  p.press(1);
  await settle();
  assert.equal('run' in p.posts[0].body, false);
  assert.deepEqual(p.posts[1].body.gestures, [{ n: 3, do: 'most', raw: 42 }]);
  assert.equal(d.volume.raw, 42);
});

// ---------------------------------------------------------------------- letting go

await ok('a_lost_stream_leaves_one_gesture_no_higher_than_what_was_drawn', async () => {
  const d = daemon(40);
  const p = page(d, { net: silent });
  const answers = [p.press(-1), p.press(-1), p.press(1)];
  await settle();
  p.store.setState('lost');
  await settle();
  assert.deepEqual(p.posts.at(-1).body.gestures, [{ n: 4, do: 'most', raw: 39 }]);
  assert.equal(p.step(), 39, 'the picture stays');
  for (const answer of answers) assert.equal((await answer).dropped, true);
  assert.deepEqual(p.said, []);
});

await ok('a_stream_that_rests_leaves_one_gesture_too', async () => {
  const d = daemon(40);
  const p = page(d, { net: silent });
  p.press(3);
  await settle();
  p.store.setState('resting');
  await settle();
  assert.deepEqual(p.posts.at(-1).body.gestures, [{ n: 2, do: 'most', raw: 43 }]);
});

await ok('letting_go_of_a_raise_raises_nothing', async () => {
  const d = daemon(40);
  const p = page(d, { net: async (body) => (body.gestures[0].do === 'most' ? d.take(body) : silent()) });
  p.touch(60);
  await settle();
  p.store.setState('lost');
  await settle();
  assert.equal(d.volume.raw, 40);
  assert.equal(p.step(), 40);
});

await ok('a_raise_that_fails_as_the_stream_is_lost_is_told', async () => {
  for (const back of [0, 500, 5000, 40_000]) {
    const d = daemon(40);
    let net = broken;
    const p = page(d, { net: (...post) => net(...post) });
    p.press(1);
    await settle();
    assert.deepEqual(p.said, [], 'nobody knows yet');
    p.store.setState('lost');
    await pass(back);
    net = async (body) => d.take(body);
    p.store.setState('open');
    p.store.emit('opened');
    p.tell();
    await pass(30_000);
    assert.deepEqual([p.said, d.volume.raw, p.step()], [[NO_ANSWER], 40, 40], `back after ${back}`);
  }
});

await ok('a_raise_under_way_as_the_stream_is_lost_is_told_only_if_it_is_not_done', async () => {
  for (const [how, ends, said] of [['taken', 41, []], ['fails', 40, [NO_ANSWER]], ['hangs', 40, [NO_ANSWER]],
    ['skipped', 40, [NO_ANSWER]]]) {
    const d = daemon(40);
    const held = [];
    let net = (body) => new Promise((done) => { held.push(() => done(d.take(body))); held.push(done); });
    const p = page(d, { net: (...post) => net(...post) });
    p.press(1);
    await settle();
    const [take, end] = held;
    net = async (body) => d.take(body);
    if (how === 'taken') take();
    if (how === 'fails') net = broken;
    if (how === 'hangs') net = silent;
    p.store.setState('lost');
    if (how === 'fails') end({ status: 0, error: NO_ANSWER });
    await pass(3000);
    net = async (body) => d.take(body);
    if (how === 'skipped') take();
    p.store.setState('open');
    p.store.emit('opened');
    p.tell();
    await pass(30_000);
    assert.deepEqual([d.volume.raw, p.step(), p.said], [ends, ends, said], how);
  }
});

await ok('a_raise_let_go_of_unseen_or_taken_down_again_is_not_told', async () => {
  for (const seen of [false, true]) {
    const d = daemon(40);
    let net = broken;
    const p = page(d, { net: (...post) => net(...post) });
    p.press(1);
    if (seen) p.press(-1);
    await settle();
    if (!seen) p.hand.leave();
    p.store.setState(seen ? 'lost' : 'resting');
    await pass(500);
    net = async (body) => d.take(body);
    p.store.setState('open');
    p.store.emit('opened');
    p.tell();
    await pass(30_000);
    assert.deepEqual([d.volume.raw, p.step(), p.said], [40, 40, []], `seen ${seen}`);
  }
});

await ok('the_next_press_after_the_loss_goes_on_from_what_is_drawn', async () => {
  const d = daemon(24);
  const still = frozen(d);
  const p = page(d, { net: still.net });
  p.press(4);
  await settle();
  p.store.setState('lost');
  p.store.setState('open');
  p.press(4);
  assert.deepEqual([p.step(), p.said], [28, [NO_ANSWER]]);
  await settle();
  await still.thaw();
  await pass(30_000);
  assert.deepEqual([d.volume.raw, p.step()], [28, 28]);
});

await ok('letting_go_of_a_volume_that_was_never_read_keeps_the_steps_down', async () => {
  const d = daemon(null);
  const heard = [];
  const p = page(d, { net: async (body) => { heard.push(body.gestures); return new Promise(() => {}); } });
  p.store.emit('volume', { device: 'A', raw: null, target: null });
  const up = p.press(1);
  p.press(-1);
  await settle();
  p.store.setState('lost');
  assert.equal((await up).dropped, true);
  await pass(REOPEN_MS);
  assert.deepEqual(heard.at(-1), [{ n: 2, do: 'press', by: -1 }]);
});

await ok('nothing_waits_so_nothing_is_let_go', async () => {
  const d = daemon(40);
  const p = page(d);
  await p.press(1);
  p.store.setState('lost');
  p.hand.leave();
  await settle();
  assert.equal(p.posts.length, 1);
});

await ok('a_page_that_is_left_sends_it_with_a_post_that_outlives_it', async () => {
  const d = daemon(40);
  const p = page(d, { net: silent });
  p.press(-1);
  await settle();
  p.hand.leave();
  assert.deepEqual([p.posts[1].body.gestures, p.posts[1].io], [[{ n: 2, do: 'most', raw: 39 }], { keepalive: true }]);
  p.hand.leave();
  assert.deepEqual(p.posts[2].numbers, [2], 'hidden, then left: the same gesture again');
});

await ok('another_device_shown_leaves_the_first_with_what_was_drawn', async () => {
  const d = daemon(40);
  const p = page(d, { net: silent });
  p.press(-3);
  await settle();
  p.store.replace({ ...p.store.page(), shown: 'B', device: { url: 'B', volume: { ...d.volume, raw: 70 } } });
  await settle();
  assert.equal(p.posts.at(-1).path, 'api/v1/devices/A/volume/gestures');
  assert.deepEqual(p.posts.at(-1).body.gestures, [{ n: 2, do: 'most', raw: 37 }]);
  assert.equal(p.hand.step(), 70, 'nothing of it is drawn on the other');
});

await ok('a_model_read_again_counts_until_the_goal_comes_again', async () => {
  const d = daemon(40);
  const p = page(d);
  p.store.replace({ ...p.store.page(), device: { url: 'A', volume: { ...d.volume, raw: 55 } } });
  assert.equal(p.step(), 55);
  p.store.emit('goal', d.goal());
  assert.equal(p.step(), 40);
});

await ok('without_a_connection_a_lowering_goes_for_ten_seconds_and_then_says_so', async () => {
  const d = daemon(40);
  const p = page(d, { net: broken });
  p.press(-1);
  await settle();
  p.store.setState('lost');
  await pass(3000);
  const last = now;
  const done = p.press(-1);
  assert.equal(p.step(), 38);
  await pass(KEPT_MS - 1);
  assert.deepEqual(p.said, []);
  assert.ok(p.posts.at(-1).at - last > KEPT_MS - 2 * REOPEN_MS, 'to the end');
  await pass(1);
  assert.deepEqual(p.said, [NOT_LOWERED]);
  assert.deepEqual(await done, { ok: false, status: 0, error: NOT_LOWERED });
  assert.equal(p.step(), 40, 'what is drawn is the volume again');
  const { length } = p.posts;
  await pass(20_000);
  assert.equal(p.posts.length, length);
});

await ok('a_lowering_goes_out_as_the_stream_comes_back', async () => {
  const d = daemon(40);
  let up = false;
  const p = page(d, { net: async (body) => (up ? d.take(body) : silent()) });
  p.press(-1);
  await settle();
  p.store.setState('lost');
  await pass(500);
  up = true;
  const start = now;
  p.store.setState('open');
  p.store.emit('opened', null);
  await settle();
  assert.equal(d.volume.raw, 39);
  assert.equal(p.posts.at(-1).at, start);
});

await ok('a_raise_without_a_stream_is_refused_with_a_message', async () => {
  const d = daemon(40);
  const p = page(d);
  p.store.setState('lost');
  assert.deepEqual(await p.press(1), { ok: false, status: 0, error: NO_ANSWER });
  assert.equal((await p.touch(50)).ok, false);
  assert.equal(p.step(), 40);
  assert.equal(p.posts.length, 0);
  assert.deepEqual(p.said, [NO_ANSWER, NO_ANSWER]);
});

// ---------------------------------------------------------------------- told as not done

await ok('a_raise_is_refused_too_while_a_woken_page_waits_for_its_first_reading', async () => {
  for (const state of ['waiting', 'resting']) {
    const d = daemon(40);
    const p = page(d);
    p.store.setState(state);
    const up = await p.press(1);
    p.press(-1);
    await settle();
    assert.deepEqual([up.ok, up.error, p.said, d.volume.raw], [false, NO_ANSWER, [NO_ANSWER], 39], state);
  }
});

await ok('a_drag_that_began_downwards_may_not_be_lower', async () => {
  const d = daemon(40);
  const p = page(d, { net: broken });
  p.hold(40);
  await settle();
  p.pull(30);
  p.pull(35);
  await pass(10_000);
  assert.deepEqual(p.said, [NOT_LOWERED]);
});

await ok('a_press_told_as_not_done_is_not_done_on_top_of_the_next', async () => {
  for (const oldest of [true, false]) {
    for (const wait of [12_000, 25_000]) {
      const d = daemon(50);
      const still = frozen(d);
      const p = page(d, { net: still.net });
      const first = p.press(5);
      await pass(10_000);
      assert.deepEqual([await first, p.said, p.step()], [{ ok: false, status: 0, error: NO_ANSWER }, [NO_ANSWER], 50]);
      await pass(wait - 10_000);
      p.press(5);
      assert.equal(p.step(), 55);
      await pass(500);
      await still.thaw(oldest);
      await pass(3000);
      assert.deepEqual([d.volume.raw, p.step(), p.said.length], [55, 55, 1], `${oldest} ${wait}`);
    }
  }
});

await ok('a_press_told_as_not_done_is_taken_back_with_no_other_after_it', async () => {
  for (const oldest of [true, false]) {
    const d = daemon(50);
    const still = frozen(d);
    const p = page(d, { net: still.net });
    p.press(5);
    await pass(25_000);
    await still.thaw(oldest);
    await pass(3000);
    assert.deepEqual([d.volume.raw, p.step(), p.said], [50, 50, [NO_ANSWER]], `${oldest}`);
  }
});

await ok('a_press_let_go_of_and_given_up_is_not_done_on_top_of_the_next', async () => {
  const d = daemon(50);
  const still = frozen(d);
  const p = page(d, { net: still.net });
  p.press(5);
  await settle();
  p.store.setState('lost');
  await pass(12_000);
  assert.equal(p.step(), 50);
  p.store.setState('open');
  p.press(5);
  await pass(100);
  await still.thaw();
  await pass(3000);
  assert.deepEqual([d.volume.raw, p.step()], [55, 55]);
});

await ok('what_takes_a_press_back_does_not_hold_a_later_volume_down', async () => {
  const d = daemon(50);
  let net = silent;
  const p = page(d, { net: (body, io) => net(body, io) });
  p.press(5);
  await pass(60_000);
  const { length } = p.posts;
  assert.ok(length <= 12, `${length} posts: it is not sent for ever`);
  // long after, another hand has it louder
  net = async (body) => d.take(body);
  d.turn(70);
  p.tell();
  await settle();
  assert.equal(d.volume.raw, 70);
  await p.press(-1);
  assert.deepEqual([d.volume.raw, p.step()], [69, 69]);
});

await ok('a_press_refused_while_it_is_under_way_is_taken_back', async () => {
  const d = daemon(50);
  const why = 'the device is not running';
  const late = [];
  let refuses = true;
  const p = page(d, {
    net: async (body, io, { at }) => {
      if (at === start) return new Promise((done) => { late.push(() => done(d.take(body))); });
      if (!refuses) return d.take(body);
      return { status: 409, error: why };
    },
  });
  const start = now;
  const first = p.press(5);
  await pass(REOPEN_MS);
  assert.deepEqual([await first, p.said, p.step()], [{ ok: false, status: 409, error: why }, [why], 50]);
  const { length } = p.posts;
  assert.equal(length, 3, 'what takes it back is refused as well, and is not sent again by itself');
  await pass(KEPT_MS / 2);
  assert.deepEqual([p.posts.length, p.said], [length, [why]]);
  refuses = false;
  late[0]();
  await settle();
  assert.deepEqual([d.volume.raw, p.step()], [50, 50]);
  p.press(5);
  await settle();
  assert.deepEqual([d.volume.raw, p.step()], [55, 55]);
});

await ok('what_waits_behind_a_refused_post_goes_after_what_takes_it_back', async () => {
  const d = daemon(50);
  const open = [];
  const p = page(d, { net: (body) => new Promise((done) => { open.push([body, done]); }) });
  p.press(5);
  await settle();
  p.press(5);
  await settle();
  p.press(-1);
  assert.equal(p.posts.length, 2);
  // the second post is refused, the first is under way still
  open[1][1]({ status: 409, error: 'no' });
  await settle();
  assert.deepEqual(p.posts[2].body.gestures.map(({ n: _, ...does }) => does), [
    { do: 'most', raw: 50 }, { do: 'press', by: -1 },
  ]);
  assert.equal(p.step(), 49);
  for (const at of [0, 2]) open[at][1](d.take(open[at][0]));
  await settle();
  assert.deepEqual([d.volume.raw, p.step()], [49, 49]);
});

// ---------------------------------------------------------------------- what is too old

await ok('a_touch_up_that_waits_is_let_go_of_when_another_hand_turns_it_down', async () => {
  const d = daemon(50);
  let net = broken;
  const p = page(d, { net: (body, io) => net(body, io) });
  const touch = p.touch(80);
  await pass(3000);
  d.turn(20);
  p.tell();
  assert.deepEqual([await touch, p.said, p.step()], [{ ok: false, status: 0, error: NO_ANSWER }, [NO_ANSWER], 20]);
  net = async (body) => d.take(body);
  await pass(8000);
  assert.deepEqual([d.volume.raw, p.step(), p.said.length], [20, 20, 1]);
  await p.touch(80);
  assert.equal(d.volume.raw, 80, 'one made since is done');
});

await ok('a_touch_up_under_way_as_another_hand_turns_it_down_ends_there', async () => {
  const d = daemon(50);
  const open = [];
  const p = page(d, { net: (body) => new Promise((done) => { open.push(() => done(d.take(body))); }) });
  p.touch(80);
  await settle();
  p.press(1);
  d.turn(20);
  p.tell();
  assert.equal(p.step(), 21, 'the press after it goes on from there');
  for (let at = 0; at < open.length; at++) {
    open[at]();
    await settle();
  }
  assert.deepEqual([d.volume.raw, p.step()], [21, 21]);
});

await ok('a_touch_up_waits_on_where_nobody_else_turned_it_down', async () => {
  const d = daemon(50);
  const open = [];
  const p = page(d, { net: (body) => new Promise((done) => { open.push(() => done(d.take(body))); }) });
  // its own hand
  p.touch(40);
  await settle();
  p.touch(80);
  open[0]();
  await settle();
  assert.equal(d.volume.raw, 40);
  assert.equal(p.step(), 80);
  // a hand that turns it up, and one that leaves it above the touch
  d.turn(90);
  p.tell();
  d.turn(85);
  p.tell();
  assert.deepEqual([p.step(), p.said], [80, []]);
});

await ok('a_raise_is_not_done_after_ten_seconds_by_the_clock', async () => {
  for (const make of [(p) => p.touch(80), (p) => p.press(5), (p) => { p.hold(50); return p.pull(80); }]) {
    const d = daemon(50);
    let net = broken;
    const p = page(d, { net: (body, io) => net(body, io) });
    const raise = make(p);
    await pass(REOPEN_MS / 2);
    slept += 3_600_000;
    d.turn(20);
    net = async (body) => d.take(body);
    await pass(REOPEN_MS);
    assert.deepEqual([(await raise).error, p.said], [NO_ANSWER, [NO_ANSWER]]);
    assert.ok(d.volume.raw <= 20, `${d.volume.raw}`);
    assert.equal(p.step(), d.volume.raw);
  }
});

await ok('a_lowering_is_not_let_go_of_for_its_age', async () => {
  for (const make of [(p) => p.touch(30), (p) => p.press(-20), (p) => { p.hold(50); return p.pull(30); }]) {
    const d = daemon(50);
    let net = broken;
    const p = page(d, { net: (body, io) => net(body, io) });
    const down = make(p);
    await pass(REOPEN_MS / 2);
    slept += 3_600_000;
    net = async (body) => d.take(body);
    await pass(REOPEN_MS);
    assert.deepEqual([(await down).ok, d.volume.raw, p.said], [true, 30, []]);
  }
});

await ok('an_old_drag_down_raises_nothing', async () => {
  const d = daemon(50);
  let net = broken;
  const p = page(d, { net: (body, io) => net(body, io) });
  p.hold(50);
  p.pull(30);
  await pass(REOPEN_MS / 2);
  slept += 3_600_000;
  d.turn(20);
  net = async (body) => d.take(body);
  await pass(REOPEN_MS);
  assert.deepEqual([d.volume.raw, p.step()], [20, 20]);
});

// ---------------------------------------------------------------------- what svolderd says

await ok('what_svolderd_could_not_do_is_said_once', async () => {
  const d = daemon(40);
  const p = page(d);
  const why = 'the device has not reported its volume since it connected; try again in a moment';
  const missed = { ...d.goal(), n: 9, hands: [{ from: 'p', taken: 1, missed: { n: 1, text: why } }] };
  const q = page(d, { net: async () => ({ status: 200, taken: 1, goal: missed }) });
  assert.deepEqual(await q.press(1), { ok: false, status: 200, error: why });
  q.store.emit('goal', missed);
  q.store.emit('goal', { ...missed, n: 10 });
  assert.deepEqual(q.said, [why]);
  p.store.emit('goal', { ...missed, hands: [{ from: 'other', taken: 1, missed: { n: 1, text: why } }] });
  assert.deepEqual(p.said, [], 'another page is told its own');
});

await ok('a_raise_the_device_did_not_hear_is_drawn_back_from_the_goal_alone', async () => {
  const d = daemon(40);
  const p = page(d);
  assert.deepEqual(await p.press(1), { ok: true, status: 200, raw: 41 });
  assert.equal(p.step(), 41);
  // the device answered, and the volume did not move: the goal follows it, with no word to the page
  d.turn(40);
  const late = p.press(1);
  p.tell();
  assert.equal(p.step(), 41, 'the press on its way goes on from there');
  await late;
  assert.deepEqual([p.step(), d.volume.raw], [41, 41]);
  d.turn(40);
  p.tell();
  assert.deepEqual([p.step(), p.hand.own(40), p.said], [40, false, []]);
  p.hold(40);
  await p.pull(45);
  assert.equal(p.step(), 45);
  d.turn(40);
  p.tell();
  assert.equal(p.step(), 40, 'so is a step of a drag');
});

await ok('a_pull_above_another_hands_lower_volume_is_drawn_at_that_volume', async () => {
  const d = daemon(50);
  const p = page(d);
  p.hold(50);
  await p.pull(52);
  // another hand turns it down, first without the page's knowing
  d.turn(30);
  const pull = p.pull(55);
  assert.equal(p.step(), 55, 'a wrong picture for as long as svolderd has said nothing');
  assert.deepEqual(await pull, { ok: true, status: 200, raw: 30 });
  assert.deepEqual([p.step(), p.hand.own(30), p.said], [30, true, []]);
  const next = p.pull(56);
  assert.equal(p.step(), 30, 'and once the page knows, at once');
  await next;
  assert.deepEqual([p.step(), d.volume.raw], [30, 30]);
  await p.pull(25);
  await p.pull(28);
  assert.deepEqual([p.step(), d.volume.raw], [28, 28], 'the finger has it again from below that volume');
});

await ok('a_press_before_the_volume_was_ever_read_is_svolderds_to_judge', async () => {
  const d = daemon(40);
  const p = page(d, { hear: false });
  p.store.emit('volume', { device: 'A', raw: null, target: null });
  assert.equal(p.step(), null);
  p.press(-1);
  await settle();
  assert.deepEqual(p.posts[0].body.gestures, [{ n: 1, do: 'press', by: -1 }]);
});

await ok('a_refusal_takes_what_was_sent_with_it_and_is_said', async () => {
  const d = daemon(40);
  const why = 'the volume cap is below every step';
  const p = page(d, { net: async () => ({ status: 409, error: why }) });
  assert.deepEqual(await p.press(1), { ok: false, status: 409, error: why });
  assert.deepEqual([p.said, p.step(), p.posts.length], [[why], 40, 1]);
});

await ok('a_refusal_reads_the_model_again', async () => {
  const d = daemon(40);
  const p = page(d, { net: async () => ({ status: 409, error: 'no' }) });
  const read = [];
  p.store.refresh = (url) => read.push(url);
  await p.press(-1);
  await settle();
  assert.deepEqual([read, p.said], [['A'], ['no']]);
});

await ok('an_svolderd_from_before_the_gestures_gets_a_lower_level_and_the_page_is_loaded_again', async () => {
  for (const [by, sent] of [[-2, [{ raw: 38 }]], [2, []]]) {
    const d = daemon(40);
    const p = page(d, { hear: false, net: async (body) => (body.gestures ? { status: 404 } : { status: 200 }) });
    p.press(by);
    await settle();
    const [, ...rest] = p.posts;
    assert.deepEqual(rest.map((on) => [on.path, on.body]), sent.map((body) => ['api/v1/devices/A/volume', body]));
    assert.equal(p.loads.length, 1);
  }
});

await ok('the_pages_own_step_is_told_from_another_hands', async () => {
  const d = daemon(40);
  const p = page(d);
  assert.equal(p.hand.own(40), false);
  await p.press(1);
  assert.equal(p.hand.own(41), true);
  assert.equal(p.hand.own(45), false);
  d.turn(45);
  p.tell();
  assert.equal(p.hand.own(45), false);
  d.turn(41);
  p.tell();
  assert.equal(p.hand.own(41), false, 'another hand can come to the same step');
});

// ---------------------------------------------------------------------- random plays

/** Numbers of a play, the same for one seed. */
function dice(seed) {
  let s = seed;
  const roll = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { roll, upto: (max) => Math.floor(roll() * (max + 1)), one: (list) => list[Math.floor(roll() * list.length)] };
}

/** Two pages press, touch and drag while another hand turns the volume; every post and answer takes its own
 * time and may be lost, and the stream is late. */
async function playOne(seed) {
  const { roll, upto, one } = dice(seed);
  const d = daemon(20 + upto(60));
  const loss = one([0, 0.1, 0.25]);
  const slow = one([20, 200, 900]);
  const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
  const fails = () => (roll() < 0.5 ? broken() : silent());
  // Never more than two requests of a page in a row: it gives up after ten seconds, which is another case.
  const row = { p: 0, q: 0 };
  let stream = () => {};
  const net = async (body, io) => {
    const lost = new Promise((done) => {
      io.signal?.addEventListener('abort', () => done({ status: 0, aborted: true }));
    });
    const way = async () => {
      await wait(upto(slow));
      row[body.from] = row[body.from] < 2 && roll() < loss ? row[body.from] + 1 : 0;
      if (row[body.from] > 0) return fails();
      const answer = d.take(structuredClone(body));
      stream();
      await wait(upto(slow));
      return roll() < loss ? fails() : answer;
    };
    return Promise.race([way(), lost]);
  };
  const pages = ['p', 'q'].map((name) => page(d, { net, name }));
  let heard = now;
  /** The stream says where the volume goes, in the order it went there. */
  stream = () => {
    const goal = d.goal();
    heard = Math.max(heard, now + upto(slow));
    setTimeout(() => {
      for (const p of pages) {
        p.store.emit('volume', { device: 'A', raw: goal.raw, target: null });
        p.store.emit('goal', goal);
      }
    }, heard - now);
  };
  /** What each page did, with the answer once it has one. */
  const made = { p: [], q: [] };
  const did = (name, does, answer) => {
    const on = { does, answer: null };
    made[name].push(on);
    answer.then((got) => { on.answer = got; });
  };
  for (let i = 0; i < 25; i++) {
    const name = one(['p', 'q']);
    const p = pages[name === 'p' ? 0 : 1];
    const step = p.step();
    const does = one(['up', 'down', 'touch', 'drag', 'stop', 'knob']);
    if (does === 'up') did(name, 'up', p.press(1 + upto(2)));
    else if (does === 'down') did(name, 'down', p.press(-1 - upto(2)));
    else if (does === 'touch') {
      const raw = upto(100);
      did(name, raw < step ? 'to a lower level' : 'to a level', p.touch(raw));
    } else if (does === 'stop') did(name, 'stop', p.stop());
    else if (does === 'knob') d.turn(upto(100));
    else {
      did(name, 'hold', p.hold(step));
      for (let on = upto(4), raw = step; on > 0; on--) {
        await pass(upto(60));
        raw = Math.max(0, Math.min(100, raw + upto(10) - 5));
        p.pull(raw);
      }
    }
    if (does === 'knob') stream();
    await pass(upto(one([30, 300, 1500])));
  }
  await pass(11_000);
  for (const [at, p] of pages.entries()) {
    const all = made['pq'[at]];
    const own = d.done.filter((on) => on.from === 'pq'[at]);
    const numbers = own.map((on) => on.n);
    assert.deepEqual(numbers, [...new Set(numbers)].sort((a, b) => a - b), `${seed}: each once, in order`);
    // only a touch up is let go of, where another hand turned the volume down meanwhile, and that is said
    const missed = all.filter((on) => !on.answer?.ok);
    assert.ok(missed.every((on) => on.does === 'to a level'), `${seed}: ${JSON.stringify(missed)}`);
    assert.equal(p.said.length > 0, missed.length > 0, `${seed}: ${p.said}`);
    assert.ok(p.said.every((text) => text === NO_ANSWER), `${seed}: ${p.said}`);
    const downs = own.filter((on) => on.do === 'press' && on.by < 0).length;
    const ups = own.filter((on) => on.do === 'press' && on.by > 0).length;
    const count = (does) => all.filter((on) => on.does === does).length;
    if (missed.length === 0) {
      const told = new Set(p.posts.flatMap((on) => on.numbers));
      assert.deepEqual(numbers, [...told].sort((a, b) => a - b), `${seed}: all that was sent`);
      assert.deepEqual(numbers, numbers.map((_, i) => i + 1), `${seed}: none left out`);
      assert.deepEqual([downs, ups], [count('down'), count('up')], `${seed}`);
    } else {
      assert.ok(downs >= count('down') && ups >= count('up'), `${seed}: none left out but those`);
    }
    assert.equal(p.step(), d.volume.raw, `${seed}: the picture is the goal`);
  }
}

await ok('random_plays_take_every_gesture_once_in_its_order', async () => {
  const runs = Number(process.env.HAND_RUNS ?? 300);
  for (let seed = 1; seed <= runs; seed++) {
    plans = [];
    await playOne(seed);
  }
});

/** A page turns the volume up while svolderd stands still now and then, for up to half a minute, and the
 * stream is lost: no post is lost, but it may be taken long after the page gave it up, the newest first. */
async function standStill(seed) {
  const { roll, upto, one } = dice(seed);
  const d = daemon(10);
  let still = frozen(d);
  const p = page(d, { net: (body, io) => still.net(body, io) });
  let top = p.step();
  const look = () => {
    assert.ok(d.volume.raw <= top, `${seed}: ${d.volume.raw}, and never more than ${top} was drawn`);
  };
  for (let i = 0; i < 12; i++) {
    if (roll() < 0.8) p.press(1 + upto(3));
    else p.touch(Math.min(100, p.step() + upto(6)));
    top = Math.max(top, p.step());
    await pass(upto(one([100, 3000, 9000, 14_000])));
    look();
    if (roll() < 0.2) {
      p.store.setState('lost');
      await pass(upto(4000));
      p.store.setState('open');
      if (roll() < 0.5) p.store.emit('opened', null);
    }
    if (roll() < 0.4) {
      await still.thaw(roll() < 0.5);
      look();
      p.tell();
      if (roll() < 0.7) still = frozen(d);
    }
    look();
  }
  await still.thaw(roll() < 0.5);
  p.tell();
  await pass(30_000);
  look();
  assert.equal(p.step(), d.volume.raw, `${seed}: the picture is the goal`);
}

await ok('svolderd_that_stands_still_is_never_louder_than_what_was_drawn', async () => {
  const runs = Number(process.env.HAND_RUNS ?? 300);
  for (let seed = 1; seed <= runs; seed++) {
    plans = [];
    await standStill(seed);
  }
});

console.log(`${n} core-volume-hand checks passed`);
