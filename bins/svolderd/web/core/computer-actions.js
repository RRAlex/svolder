/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a theme does to the computer: the writes of the routes under `api/v1/host/`: its volume,
// mute, EQ mode, bypass, crossfeed, loudness and preset, each lane with one request in flight and the
// newest value waiting (computer-lanes.js), with the points of its EQ (computer-points.js) and its
// tube stage (computer-tube.js). A preset that another device plays too is the daemon's question:
// `ask` puts it to the person and a yes repeats the call with `confirm: true`. The preset calls name
// the device whose list they act on (`options.device`).

import { refusal } from './api.js';
import { createLanes } from './computer-lanes.js';
import { createPointActions } from './computer-points.js';
import { createTubeActions } from './computer-tube.js';
import { NO_DEVICE, REFUSED } from './write.js';

/** The crossfeed fields that are numbers: a model or preset pick replaces them while queued. */
const CROSSFEED_NUMBERS = ['amount_pct', 'crossover_hz', 'delay_ms'];

/**
 * The computer's actions over `store`, writing with `post`, saying things with `toast`; `held` is
 * the pending values of computer.js, `writes` the core's `createWrites`, `ask` the core's question and
 * `computer` the point in hand (a removal of that point clears it); `timing` replaces the clock.
 */
export function createComputerActions({
  store, post, toast, held, writes, ask = null, computer = null, timing = {},
}) {
  const { turnedAway, finish, target, write } = writes;
  const { lane, mergedLane, hearers } = createLanes({ post, toast, held, writes });

  /** What an answer of a structural write (add, remove, preset) means: a refusal is toasted, and
   * the computer's model is read again either way. */
  function structural(answer) {
    held.resync();
    if (answer.status === 401) return { ok: false, ...answer };
    const why = refusal(answer);
    if (why === null) return { ok: true, ...answer };
    toast(why);
    return { ok: false, ...answer, error: why };
  }

  // What waits to be sent: a step of so many percent, a level (`null`) or nothing (`undefined`).
  // Steps that wait add up, and so does a step on a level that waits.
  let waiting;
  const volumeLane = lane('volume', 'api/v1/host/volume', (pct) => {
    const step = waiting;
    waiting = undefined;
    // A step goes as one: `from` beside `pct` names where it was counted from, and svolderd takes
    // the difference from what the sink reads as it writes, whatever this page had read.
    return typeof step === 'number' ? { pct, from: Math.max(0, pct - step) } : { pct };
  }, (why) => {
    waiting = undefined;
    toast(why);
  });

  /** Ask for `pct`, a level, or, with `step`, the level so many percent from the volume drawn. */
  function askVolume(pct, step = null) {
    const away = turnedAway();
    if (away) return Promise.resolve(away);
    if (step === null) waiting = null;
    // A hundred down ends at 0 from anywhere: a held key beside a slow write adds no more.
    else if (waiting !== null) waiting = Math.max(-100, (waiting ?? 0) + step);
    return volumeLane(pct);
  }
  const muteLane = lane('mute', 'api/v1/host/mute', (muted) => ({ muted }));
  const modeLane = lane('mode', 'api/v1/host/eq', (on) => ({ on }));
  const bypassLane = lane('bypass', 'api/v1/host/bypass', (on) => ({ on }));

  // A stepper's or a slider's repeat asks with `done: false`, its end (and a single change) with
  // `done: true`: the body's is the newest's.
  const crossfeed = mergedLane('crossfeed', 'api/v1/host/crossfeed');
  const loudness = mergedLane('loudness', 'api/v1/host/loudness');

  /** A preset of a device's list was changed: a success has the computer read its list
   * again. */
  function presetChanged(answer) {
    if (answer.ok) held.resync();
    return answer;
  }

  const computerActions = {
    ...createTubeActions({ post, held, writes, hearers }),
    ...createPointActions({
      store, post, toast, held, writes, structural, computer, timing,
    }),

    /** Ask for the volume `pct`: rounded, held to 0 to 100 (never a boost), one request at a time
     * with the newest waiting. With `from` it is a step, `pct - from`, and not a level. */
    setVolume(pct, { from = null } = {}) {
      const level = Math.round(Number(pct));
      if (!Number.isFinite(level)) return Promise.resolve({ ok: false, status: 0, error: REFUSED });
      const step = from === null ? null : level - from;
      return askVolume(Math.min(100, Math.max(0, level)), step);
    },

    /** One step (`+1` or `-1`) from the volume as drawn. A sink another program boosted above 100
     * is not raised further, and a step down writes 100. Nothing is written before the first
     * read. */
    async step(delta) {
      const now = held.get('volume')?.value ?? store.page().host?.computer?.volume?.pct ?? null;
      if (now === null) return { ok: false, status: 0, inert: true };
      const by = delta > 0 ? 1 : -1;
      if (now > 100) {
        if (delta > 0) return { ok: true, status: 0, noop: true };
        return askVolume(100, by);
      }
      const next = Math.min(100, Math.max(0, now + by));
      // Down at 0 still goes: another hand may have turned the computer up since it was read.
      if (next === now && by > 0) return { ok: true, status: 0, noop: true };
      return askVolume(next, by);
    },

    /** A step of `delta` from the volume as drawn: one step (`+1`, `-1`) is `step`'s; a larger one
     * (a page key) is the volume as drawn plus it, held to 0 to 100. Nothing is written before the
     * first read. */
    async nudge(delta) {
      if (Math.abs(delta) === 1) return computerActions.step(delta);
      const away = turnedAway();
      if (away) return away;
      const at = held.get('volume')?.value ?? store.page().host?.computer?.volume?.pct ?? null;
      if (!Number.isFinite(delta)) return { ok: false, status: 0, error: REFUSED };
      if (at === null) return { ok: false, status: 0, inert: true };
      const next = Math.round(Math.min(100, Math.max(0, at + delta)));
      // A step down is asked whole; one up that the top cut short, as far as it got.
      return askVolume(next, delta < 0 ? Math.round(delta) : next - at);
    },

    setMute: (muted) => muteLane(Boolean(muted)),

    /** Mute, or unmute when it is muted: as drawn, or as `was` has it, for a key that was pressed
     * (`mutedAtPress`, page-mood.js). A guest or a read-only page is turned away with its words;
     * nothing is written before the volume's first read. */
    async toggleMute(was) {
      const away = turnedAway();
      if (away) return away;
      const read = store.page().host?.computer?.volume;
      if (!read && held.get('volume') === null) return { ok: false, status: 0, inert: true };
      const muted = was ?? held.get('mute')?.value ?? read?.muted ?? false;
      return muteLane(!muted);
    },
    setMode: (mode) => modeLane(mode === 'eq'),

    /** Turn the bypass on or off: every stage off as one change, brought back as it was. One
     * request at a time, the newest waiting. */
    setBypass: (on) => bypassLane(Boolean(on)),

    /** Change the crossfeed: `fields` is any of `on`, `model`, `preset`, `amount_pct`,
     * `crossover_hz`, `delay_ms`; `done` is false while a stepper repeats and true at its end
     * (and for a single change). The newest value of each field wins; one request at a time. */
    setCrossfeed(fields, { done = true } = {}) {
      // the daemon applies a body as model, then preset, then numbers: a model or preset picked now
      // replaces what was queued before it (the latest intent wins), and a number asked after the
      // pick goes on top of it
      const current = store.page().host?.computer?.eq?.crossfeed?.model;
      const changes = 'model' in fields && fields.model !== (crossfeed.shown().model ?? current);
      // (a pick of the model in view is no change: the host keeps the numbers for it)
      const drop = changes ? ['preset', ...CROSSFEED_NUMBERS]
        : ('preset' in fields ? CROSSFEED_NUMBERS : []);
      return crossfeed.ask({ ...fields, done }, fields, drop);
    },
    /** The crossfeed fields this viewer has asked for and the model has not yet answered. */
    crossfeedAsked: crossfeed.asked,
    /** `fn(words)` hears each refusal of a crossfeed write; returns the way to stop. */
    onCrossfeedRefusal: crossfeed.onRefusal,

    /** Change the loudness: `fields` is any of `on`, `strength_pct`, `reference_pct` and
     * `reference_now` (true: the volume the host reads now); `done` is false while a drag or a
     * repeat goes on and true at its end (and for a single change). The newest value of each
     * field wins; one request at a time. `reference_now` is one-shot: it is sent but not held as a
     * value, and of it and a reference typed the one asked last wins. */
    setComputerLoudness(fields, { done = true } = {}) {
      const { reference_now: now, ...values } = fields;
      const replaced = [];
      if ('reference_pct' in fields) replaced.push('reference_now');
      if (now) replaced.push('reference_pct');
      return loudness.ask({ ...fields, done }, values, replaced);
    },
    /** The loudness fields this viewer has asked for and the model has not yet answered. */
    loudnessAsked: loudness.asked,
    /** `fn(words)` hears each refusal of a loudness write; returns the way to stop. */
    onLoudnessRefusal: loudness.onRefusal,

    /** Recall the preset `name` on the computer. When a connected device plays it too the daemon
     * hands back a question: it is asked, a yes flattens that device and applies (`confirm`), a no
     * sends nothing (`declined: true`). `asker(question)` puts the question in the theme's own words
     * and resolves true or false (the core's card by default). */
    async recallPreset(name, { confirm = false, asker = null, device } = {}) {
      const away = turnedAway();
      if (away) return away;
      // the daemon looks the device up by its name, not by the segment of an address
      let named = device;
      try {
        named = device && decodeURIComponent(device);
      } catch {
        named = device;
      }
      const body = {
        name, ...(named ? { device: named } : {}), ...(confirm ? { confirm: true } : {}),
      };
      const answer = await post('api/v1/host/eq/preset', body);
      const question = answer.status === 409 && answer.ask?.kind === 'both_sides';
      const askIt = asker ?? ask;
      if (question && !confirm && askIt) {
        if (!(await askIt(answer.ask.question))) {
          return { ok: false, status: 409, declined: true, ask: answer.ask };
        }
        const done = await computerActions.recallPreset(name, { confirm: true, device });
        if (done.ok && device) store.refresh(device);
        return done;
      }
      return structural(answer);
    },

    /** Rename the preset `from` of the device's list; the computer's list is read again. */
    async renamePreset(from, to, options) {
      return presetChanged(await write('presets/rename', { from, to }, options, REFUSED));
    },

    /** Delete the preset `name` of the device's list; the computer's list is read again. */
    async deletePreset(name, options) {
      return presetChanged(await write('presets/delete', { name }, options, REFUSED));
    },

    /** Save the computer's EQ as a preset of the device's list (`from: computer`). */
    async savePreset(name, options) {
      const away = turnedAway();
      if (away) return away;
      const url = target(options);
      if (!url) return { ok: false, status: 0, error: NO_DEVICE };
      const done = finish(url, await post(`api/v1/devices/${url}/presets`,
        { name, from: 'computer' }));
      held.resync();
      return done;
    },
  };

  return computerActions;
}
