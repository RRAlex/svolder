/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The volume of a device: written one at a time, the newest waiting, held to the device's range and
// the cap, and a raise is not sent while the stream is lost or waking (the writer is newest-wins
// too, and enforces the volume rule; this is the page's half of it). A touch on the dial ends a
// climb, and the writes after it wait for the daemon's answer. Each call acts on the device its
// last `options` name.

import { newest, refusal } from './api.js';
import { NO_DEVICE, REFUSED } from './write.js';

/**
 * What waits when the step `next` replaces `waiting`, which is then never sent; `sent` is the step on
 * its way before both. Each is `{ raw, from, step }`: what is posted, and the step the page asked,
 * which its next press is counted from. `raw - from` is the presses not sent yet.
 *
 * A press counted from the step waiting is made on top of it: the two are one change from where that
 * one was counted from. On a level asked for, a press up is part of that level. So is a press down
 * where the level was a raise from `sent`: the two go from there, by what they raise it. Where it was
 * a lowering the press goes alone: as a level it would raise a volume another hand has lowered since.
 *
 * A press counted from any other step, another hand's level read since, takes the presses down that
 * waited with it: no lowering is dropped.
 */
const onTop = (waiting, next, sent) => {
  if (next.from === undefined) return next;
  const by = next.raw - next.from;
  if (next.from !== waiting.step) {
    const down = waiting.from === undefined ? 0 : Math.min(0, waiting.raw - waiting.from);
    return { ...next, raw: next.raw + down };
  }
  if (waiting.from !== undefined) return { ...next, raw: waiting.raw + by, from: waiting.from };
  if (by >= 0) return { ...next, from: undefined };
  return waiting.raw > sent.raw ? { ...next, from: sent.raw } : next;
};

/**
 * A step as it is posted. Presses down counted from a level that the presses down before them, `sent`,
 * have gone past by where they `landed`, go from there; `lo` is the lowest step. A level further above
 * `landed` than those presses is another hand's since, and is gone on from as it is.
 */
const posted = ({ raw, from }, sent, landed, lo) => {
  if (typeof from !== 'number') return { raw };
  const passed = raw < from && landed < from && landed >= from + sent.raw - sent.from;
  const start = passed ? landed : from;
  return { raw: Math.max(lo ?? -Infinity, start + raw - from), from: start };
};

/**
 * The volume actions over `store`, writing with `post` and saying things with `toast`; `writes` is
 * the core's `createWrites`. Returns `{ setVolume, stopClimb }`.
 */
export function createVolumeActions({ store, post, toast, writes }) {
  const { turnedAway, finish, target } = writes;
  /** Per device: the volume's sender, whether a run is going, the last answer, the step sent last, the
   * stop's promise. */
  const volumes = new Map();

  /** The volume's state for a device, made when first asked for. */
  function volumeOf(url) {
    let state = volumes.get(url);
    if (state) return state;
    state = {
      running: false, last: null, run: null, sent: null, stopped: Promise.resolve(),
    };
    state.send = newest(async (asked) => {
      const body = posted(asked, state.sent, state.last?.landed?.raw, store.part('volume', url)?.lo);
      const { raw } = body;
      state.sent = body;
      // A touch's volume/stop, which every write after it waits for.
      await state.stopped;
      const held = store.part('volume', url);
      // A raise waiting behind a write goes out only while the page is live: a page that was
      // lost, or is waking, or has since switched to another device, has no gesture behind it. A
      // lowering of a device the page still reads always goes. The state is the page's, not the
      // device's: a wait on any owner's stream drops raises for every device.
      const live = store.state() === 'open' && store.device(url) !== null;
      if (!live && (held?.raw === null || held?.raw === undefined || raw > held.raw)) {
        // A refusal of this run stays the run's answer; the dropped raise says nothing over it.
        if (state.last?.ok !== false || state.last.dropped) {
          state.last = { ok: false, status: 0, dropped: true, raw };
        }
        return null;
      }
      const answer = await post(`api/v1/devices/${url}/volume`, body);
      const why = answer.status === 401 ? null : refusal(answer);
      if (why === null) {
        state.last = { ...finish(url, answer), sent: raw };
        return null;
      }
      state.last = { ok: false, ...answer, error: answer.error || REFUSED };
      return state.last.error;
    }, (why) => {
      // What waited behind the refused write is dropped by the sender; the person is told, and
      // the device's volume is read again.
      toast(why);
      store.refresh(url);
    }, (waiting, next) => onTop(waiting, next, state.sent));
    volumes.set(url, state);
    return state;
  }

  const volumeActions = {
    /** Ask for volume step `raw`: rounded, held to the device's range and cap, written one at a
     * time with the newest waiting. `options.from` is the step a change by steps was counted from
     * (core/volume-ask.js), posted with it, so `raw - from` is how many steps it makes; a level asked
     * for as such has none. The call that starts a run resolves with the last write's answer (`sent`
     * is that write's step, `landed` says the step the daemon chose, `ok: false, dropped: true` a
     * raise that was not sent because the page was not live); one that only queues resolves `queued`,
     * with the `run`'s own promise of that answer. */
    async setVolume(raw, options) {
      const away = turnedAway();
      if (away) return away;
      const url = target(options);
      if (!url) return { ok: false, status: 0, error: NO_DEVICE };
      const held = store.part('volume', url);
      // The themes' asker clamps first (core/volume-ask.js); this is the last guard before the
      // daemon.
      let step = Math.round(raw);
      if (held) {
        if (Number.isFinite(held.hi)) step = Math.min(held.hi, step);
        if (Number.isFinite(held.lo)) step = Math.max(held.lo, step);
        if (held.cap !== null && held.cap !== undefined && step > held.cap) step = held.cap;
      }
      const state = volumeOf(url);
      if (state.running) {
        state.send({ raw: step, from: options?.from, step });
        return { ok: true, status: 0, queued: true, raw: step, run: state.run };
      }
      state.running = true;
      state.last = null;
      // (settled by hand: a wrapper would answer this caller some ticks later)
      let settle;
      state.run = new Promise((resolve) => { settle = resolve; });
      try {
        await state.send({ raw: step, from: options?.from, step });
      } finally {
        state.running = false;
        settle(state.last ?? { ok: true, status: 0, raw: step });
      }
      return state.last ?? { ok: true, status: 0, raw: step };
    },

    /** A touch on the dial ends a climb: the daemon is told, and the volume writes after it wait
     * for its answer. */
    async stopClimb(options) {
      const away = turnedAway();
      if (away) return away;
      const url = target(options);
      if (!url) return { ok: false, status: 0, error: NO_DEVICE };
      const state = volumeOf(url);
      const sent = post(`api/v1/devices/${url}/volume/stop`, {});
      state.stopped = sent.catch(() => {});
      return finish(url, await sent, REFUSED);
    },
  };

  return volumeActions;
}
