/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How a write to the computer waits its turn: a lane has one request in flight with the newest value
// waiting, and what it asks is held (see computer.js) until the host's model has been read after the
// writes. The volume, the mute, the mode and the bypass are a lane of one value each; crossfeed,
// loudness and the virtual speakers are a lane of several fields each (`mergedLane`).

import { newest, refusal } from './api.js';
import { REFUSED } from './write.js';

/** The lanes that post with `post` and say a refusal with `toast`; `held` is the pending values of
 * computer.js and `writes` the core's `createWrites`: `{ lane, mergedLane, hearers }`. */
export function createLanes({ post, toast, held, writes }) {
  const { turnedAway } = writes;

  /** The newest-waiting writer of one value of the computer (`key` is its hold): the call that
   * starts a run resolves with its last answer (`sent` is the value of that write), one that only
   * queues resolves `queued`, with the `run`'s own promise of that answer. */
  function lane(key, path, bodyOf, said = toast) {
    const state = { running: false, last: null, run: null };
    state.send = newest(async (value) => {
      const answer = await post(path, bodyOf(value));
      const why = answer.status === 401 ? null : refusal(answer);
      if (why === null) {
        state.last = { ok: answer.status !== 401, ...answer, sent: value };
        return null;
      }
      state.last = { ok: false, ...answer, error: answer.error || REFUSED };
      return state.last.error;
    }, (why) => {
      said(why);
      held.drop(key);
      held.resync();
    });
    return async (value) => {
      const away = turnedAway();
      if (away) return away;
      held.set(key, value);
      if (state.running) {
        state.send(value);
        return { ok: true, status: 0, queued: true, value, run: state.run };
      }
      state.running = true;
      state.last = null;
      // (settled by hand: a wrapper would answer this caller some ticks later)
      let settle;
      state.run = new Promise((resolve) => { settle = resolve; });
      try {
        await state.send(value);
      } finally {
        state.running = false;
        settle(state.last ?? { ok: true, status: 0, value });
      }
      if (state.last?.ok) held.release(key);
      else held.drop(key);
      return state.last ?? { ok: true, status: 0, value };
    };
  }

  /** Who hears a refusal: the popups that listen (it is shown in their own words), else a toast. */
  function hearers() {
    const fns = new Set();
    return {
      say(why) {
        if (fns.size === 0) toast(why);
        else fns.forEach((fn) => fn(why));
      },
      /** `fn(words)` hears each refusal; returns the way to stop. */
      on(fn) {
        fns.add(fn);
        return () => fns.delete(fn);
      },
    };
  }

  /** The lane of a stage's fields (`key` is its hold): one lane for every field, because the daemon
   * takes the fields of one request together. What has not been sent yet is one body, the fields
   * merged newest-last. */
  function mergedLane(key, path) {
    let body = null;
    let shown = {};
    const refusals = hearers();
    // what was asked is forgotten with its hold
    held.listen((type) => {
      if (type === 'settled' && held.get(key) === null) shown = {};
    });
    const send = lane(key, path, () => {
      const next = body;
      body = null;
      return next;
    }, (why) => {
      shown = {};
      body = null;
      refusals.say(why);
    });
    return {
      /** The fields asked since the model was last read after the writes. */
      shown: () => shown,
      /** Ask for `fields`; `values` are those of them that are held, and `replaced` names the fields
       * asked before that go from what waits and from what is held. */
      ask(fields, values = fields, replaced = []) {
        const queued = { ...body };
        const kept = { ...shown };
        for (const field of replaced) {
          delete queued[field];
          delete kept[field];
        }
        body = { ...queued, ...fields };
        shown = { ...kept, ...values };
        return send({ ...shown });
      },
      /** The fields asked and not yet answered by the model. */
      asked: () => held.get(key)?.value ?? {},
      onRefusal: refusals.on,
    };
  }

  return { lane, mergedLane, hearers };
}
