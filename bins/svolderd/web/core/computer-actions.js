/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a theme does to the computer: the writes of the routes under `api/v1/host/`: its volume,
// mute, EQ mode, preset and points. Each lane (the volume, the mute, the mode, each point) has one
// request in flight with the newest value waiting; a point's live updates are sent at most 20 a
// second and its last value always, at release (`done: true`). What is asked is held (see
// computer.js) until the host's model has been read after the writes. A preset that another device
// plays too is the daemon's question: `ask` puts it to the person and a yes repeats the call with
// `confirm: true`. The preset calls name the device whose list they act on (`options.device`).

import { NO_ANSWER, newest, refusal } from './api.js';
import {
  addedAt, FLAT_POINT, fullAnswer, HAND, idAt, indexOfId, maxPoints, nextFree, pointAt,
} from './computer.js';
import { computerSteps, stepAgainst } from './tone-drag.js';
import { parse, thousandsReading } from './words.js';
import { NO_DEVICE, REFUSED } from './write.js';

const NOT_A_NUMBER = 'Not a number.';
/** The crossfeed fields that are numbers: a model or preset pick replaces them while queued. */
const CROSSFEED_NUMBERS = ['amount_pct', 'crossover_hz', 'delay_ms'];

/** What a cell's text means for a field held to `[low, high]`: a number, `null` for none, or `{ error }` when a comma
 * could be a decimal mark or a thousands separator and the range does not tell which (`1,000` in a frequency is 1000,
 * `20,500` is 20.5; `20,000` and `2,000` as a gain are asked again; when neither is in range the decimal one
 * is returned and held to the range like any number out of it). */
function readTyped(typed, low, high) {
  const decimal = parse(typed);
  const thousands = thousandsReading(typed);
  if (decimal === null || thousands === null) return decimal;
  const inside = (x) => x >= low && x <= high;
  if (inside(decimal) !== inside(thousands)) return inside(decimal) ? decimal : thousands;
  if (!inside(decimal)) return decimal;
  const kilo = thousands % 1000 === 0 ? `${thousands / 1000}k` : String(thousands);
  return { error: `Write ${decimal} or ${kilo}.` };
}
/** What a write to a point that moved or is gone says; the page reads the points again. The daemon
 * words that refusal "the point in slot N has moved or is gone" (`locate` in
 * crates/svolder-host/src/eq/control.rs, pinned by a test there); `movedPoint` matches it. */
const POINT_MOVED = 'That point moved. Try again.';
const movedPoint = (answer) => answer.status === 409 && /moved or is gone/.test(answer.error ?? '');
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;
/** A hand's `value` for a field that reads `present`, held to its range as the daemon holds it
 * (`hold` in crates/svolder-host/src/eq/points.rs): a value beyond the range stretches it as far as
 * itself, so an edit moves it by what was asked and never further out. */
const holdTo = (value, low, high, present) => (
  Math.min(Math.max(value, Math.min(low, present)), Math.max(high, present))
);

/**
 * The computer's actions over `store`, writing with `post`, saying things with `toast`; `held` is
 * the pending values of computer.js, `writes` the core's `createWrites`, `ask` the core's question and
 * `computer` the point in hand (a removal of that point clears it); `timing` replaces the clock.
 */
export function createComputerActions({
  store, post, toast, held, writes, ask = null, computer = null, timing = {},
}) {
  const { turnedAway, finish, target, write } = writes;
  const clock = {
    now: () => globalThis.performance.now(),
    later: (fn, ms) => setTimeout(fn, ms),
    cancel: (id) => clearTimeout(id),
    ...timing,
  };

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

  const volumeLane = lane('volume', 'api/v1/host/volume', (pct) => ({ pct }));
  const muteLane = lane('mute', 'api/v1/host/mute', (muted) => ({ muted }));
  const modeLane = lane('mode', 'api/v1/host/eq', (on) => ({ on }));
  const bypassLane = lane('bypass', 'api/v1/host/bypass', (on) => ({ on }));

  // Crossfeed: one lane for every field, because the daemon takes the fields of one request
  // together. What has not been sent yet is one body, the fields merged newest-last, and `done` is
  // the newest's (false while a stepper repeats); what is asked (held) is that body too, until the
  // model has been read after the writes. A refusal goes to the popup that listens (its own words),
  // else to a toast.
  const asked = { body: null, shown: {} };
  const refusals = new Set();
  // what was asked is forgotten with its hold
  held.listen((type) => {
    if (type === 'settled' && held.get('crossfeed') === null) asked.shown = {};
  });
  const crossfeedLane = lane('crossfeed', 'api/v1/host/crossfeed', () => {
    const { body } = asked;
    asked.body = null;
    return body;
  }, (why) => {
    asked.shown = {};
    asked.body = null;
    if (refusals.size === 0) toast(why);
    else refusals.forEach((fn) => fn(why));
  });

  // Loudness: one lane too, the fields of one request merged newest-last. A "use current volume"
  // (`reference_now`) is one-shot: it is sent but not held as a value, and a reference typed after
  // it (or before it) replaces it, the latest intent winning. A refusal goes to the popup that
  // listens (its own words), else to a toast.
  const loud = { body: null, shown: {} };
  const loudRefusals = new Set();
  held.listen((type) => {
    if (type === 'settled' && held.get('loudness') === null) loud.shown = {};
  });
  const loudnessLane = lane('loudness', 'api/v1/host/loudness', () => {
    const { body } = loud;
    loud.body = null;
    return body;
  }, (why) => {
    loud.shown = {};
    loud.body = null;
    if (loudRefusals.size === 0) toast(why);
    else loudRefusals.forEach((fn) => fn(why));
  });

  // Tube: one lane in order. A change names one thing (`api/v1/host/tube` takes one wire change),
  // so the changes go one request at a time in the order they were asked; a knob change that
  // waits behind a request takes the knobs of the next one that waits (the newest value of each
  // knob wins). What is asked is held, as the fields of the tube view it will show, until the
  // model has been read after the writes. A refusal drops what waits and goes to the popup that
  // listens (its own words), else to a toast.
  const tube = { items: [], running: false, shown: {} };
  const tubeRefusals = new Set();
  held.listen((type) => {
    if (type === 'settled' && held.get('tube') === null) tube.shown = {};
  });

  /** The fields of the tube view that `change` is about, as the page will show them. */
  function tubeShownBy(change) {
    switch (change.kind) {
      case 'on': return { on: true };
      case 'off': return { on: false };
      case 'voicing': return { voicing: change.word };
      case 'knobs': return { ...change.values };
      case 'tube_type': return Number.isInteger(Number(change.word)) ? { tube: Number(change.word) } : {};
      case 'number': return { number: change.n };
      case 'drive_follows_volume': return { drive_follows_volume: change.on };
      default: return {};
    }
  }

  async function tubeRun() {
    tube.running = true;
    let last = { ok: true, status: 0 };
    while (tube.items.length > 0) {
      const item = tube.items.shift();
      item.sent = true;
      const answer = await post('api/v1/host/tube', item.change);
      const why = answer.status === 401 ? null : refusal(answer);
      if (why === null) {
        last = { ok: answer.status !== 401, ...answer };
        item.resolve(last);
        continue;
      }
      last = { ok: false, ...answer, error: answer.error || REFUSED };
      item.resolve(last);
      for (const rest of tube.items.splice(0)) rest.resolve({ ...last, dropped: true });
      tube.shown = {};
      held.drop('tube');
      if (tubeRefusals.size === 0) toast(last.error);
      else tubeRefusals.forEach((fn) => fn(last.error));
      held.resync();
      break;
    }
    tube.running = false;
    if (last.ok) await held.release('tube');
    return last;
  }

  /** Per point as the caller numbers it (1-based): the id (slot) of the point it names, found when
   * its first change came and kept until the edit ends, so another front end's re-sort that moves
   * the point to another place cannot send the changes to a neighbour; whether the hand is still on
   * it (`live`, false once its last value was asked); what waits to be sent, what the drag has
   * asked, who waits for it. When the point goes under a live edit, what the hand asks until its
   * end is not sent (`ended`). */
  const points = new Map();
  const POINT_EVERY_MS = 50;
  const POINT_FIELDS = ['type', 'f', 'g', 'q'];

  // A hold that ended under a drag (a preset was loaded, which renumbers the slots, or the point
  // was removed): the point the drag held is another point now, or none, so what it goes on
  // asking is not sent. A removed point's value is held no longer: its slot may be a new point's.
  held.listen((type, extra) => {
    if (type !== 'ended' && type !== 'gone') return;
    for (const state of points.values()) {
      if (state.id === null || `point:${state.id}` !== extra.key) continue;
      const { waiters } = state;
      Object.assign(state, {
        id: null, ended: state.live, fields: {}, values: {}, done: false, waiters: [],
      });
      waiters.forEach((resolve) => resolve({ ok: true, status: 0, gone: true }));
    }
    if (type === 'gone') held.drop(extra.key);
  });

  const modelPoints = () => store.page().host?.computer?.eq?.points ?? [];
  /** Point `n` (1-based) as this viewer sees it: the model's, the values being changed laid over. */
  const currentOf = (n) => ({
    ...(modelPoints()[n - 1] ?? FLAT_POINT),
    ...held.get(`point:${idAt(modelPoints(), n)}`)?.value,
  });

  /** Where the point an edit began on (`ref`, as the row that was drawn carries it: `slot` or
   * `slot@loads`) is listed now: `n` when none is given, `null` once it is gone or a preset has
   * been loaded since, which renumbers the slots. */
  function rowOf(n, ref) {
    if (ref === undefined) return n;
    const [slot, loads] = String(ref).split('@').map(Number);
    const now = store.page().host?.computer?.eq?.loads;
    if (loads !== undefined && Number.isInteger(now) && now !== loads) return null;
    return indexOfId(modelPoints(), slot);
  }

  /** The answer (and the toast) to a change whose point is no longer there. */
  function pointGone() {
    toast(POINT_MOVED);
    return { ok: false, status: 0, error: POINT_MOVED, moved: true };
  }

  function pointOf(n) {
    if (!points.has(n)) {
      points.set(n, {
        id: null, live: false, ended: false, fields: {}, done: false, values: {}, waiters: [],
        inflight: false, last: -Infinity, timer: null,
      });
    }
    return points.get(n);
  }

  /** Send what waits for point `n`, if nothing is in flight and the pace allows; else wait. */
  function pump(n) {
    const state = pointOf(n);
    if (state.inflight) return;
    const pending = Object.keys(state.fields).length > 0;
    if (!pending && !state.done) return;
    const wait = state.done ? 0 : Math.max(0, state.last + POINT_EVERY_MS - clock.now());
    if (wait > 0) {
      state.timer ??= clock.later(() => {
        state.timer = null;
        pump(n);
      }, wait);
      return;
    }
    if (state.timer !== null) {
      clock.cancel(state.timer);
      state.timer = null;
    }
    const at = indexOfId(modelPoints(), state.id ?? n);
    if (at === null) {
      // the point is gone (another front end removed it): the edit ends, writing nothing, and what the drag
      // goes on asking until its release lands on no point
      const { waiters: waiting } = state;
      held.drop(`point:${state.id}`);
      Object.assign(state, {
        id: null, ended: state.live, fields: {}, values: {}, done: false, waiters: [],
      });
      waiting.forEach((resolve) => resolve({ ok: true, status: 0, gone: true }));
      return;
    }
    const body = pending ? state.fields : { ...state.values };
    const { done, waiters } = state;
    state.fields = {};
    state.done = false;
    state.waiters = [];
    state.inflight = true;
    state.last = clock.now();
    // the point is named by its slot, which it keeps whatever place the table lists it in, so a
    // re-sort the page has not read yet cannot send the write to another point
    const slot = modelPoints()[at - 1]?.slot;
    sendPoint(at, n, state, slot === undefined ? { ...body, done } : { ...body, done, slot }, done, waiters);
  }

  async function sendPoint(at, n, state, body, done, waiters) {
    // the point this write is for: an edit ended while it is on its way has let go of it
    const sent = state.id;
    let result;
    try {
      const answer = await post(`api/v1/host/eq/points/${at}`, body);
      const why = answer.status === 401 ? null : refusal(answer);
      if (why === null) {
        result = { ok: answer.status !== 401, ...answer };
      } else {
        const moved = movedPoint(answer);
        const said = moved ? POINT_MOVED : why;
        toast(said);
        result = { ok: false, ...answer, error: said, moved };
      }
    } catch {
      result = { ok: false, status: 0, error: NO_ANSWER };
    }
    state.inflight = false;
    waiters.forEach((resolve) => resolve(result));
    if (state.id !== sent) {
      // this write's edit is over (its point removed, or a preset loaded): its answer changes
      // nothing, and an edit begun since goes on
      pump(n);
      return;
    }
    if (!result.ok) {
      const rest = state.waiters;
      const id = state.id ?? n;
      // a point that moved or went ends the edit: what the hand goes on asking is not sent
      Object.assign(state, {
        id: null, ended: Boolean(result.moved) && state.live, fields: {}, done: false, values: {}, waiters: [],
      });
      rest.forEach((resolve) => resolve(result));
      held.drop(`point:${id}`);
      held.resync();
      return;
    }
    if (Object.keys(state.fields).length === 0 && !state.done) {
      if (done) {
        const id = state.id ?? n;
        state.values = {};
        state.id = null;
        held.release(`point:${id}`);
      }
    } else {
      pump(n);
    }
  }

  /** A preset of a device's list was changed: a success has the computer read its list
   * again. */
  function presetChanged(answer) {
    if (answer.ok) held.resync();
    return answer;
  }

  const computerActions = {
    /** Point `n` (1-based) as this viewer sees it: the model's, or the flat point when the list
     * has none, with the values being changed laid over. */
    current: (n) => currentOf(n),

    /** Where the point of a row drawn as `n` with `ref` (`toneOf`'s) is listed now, or `null`
     * once it is gone, which is said. */
    follow(n, ref) {
      const at = rowOf(n, ref);
      if (at === null) pointGone();
      return at;
    },

    /** Whether an edit of point `n` may begin: not while another point's is unanswered under the
     * same row number, which is said (a value asked now would be written to that one). */
    free(n) {
      const { id = null } = points.get(n) ?? {};
      if (id === null || id === idAt(modelPoints(), n)) return true;
      pointGone();
      return false;
    },

    /** Ask for the volume `pct`: rounded, held to 0 to 100 (never a boost), one request at a time
     * with the newest waiting. */
    setVolume(pct) {
      const step = Math.round(Number(pct));
      if (!Number.isFinite(step)) return Promise.resolve({ ok: false, status: 0, error: REFUSED });
      return volumeLane(Math.min(100, Math.max(0, step)));
    },

    /** One step (`+1` or `-1`) from the volume as drawn. A sink another program boosted above 100
     * is not raised further, and a step down writes 100. Nothing is written before the first
     * read. */
    async step(delta) {
      const now = held.get('volume')?.value ?? store.page().host?.computer?.volume?.pct ?? null;
      if (now === null) return { ok: false, status: 0, inert: true };
      if (now > 100) {
        if (delta > 0) return { ok: true, status: 0, noop: true };
        return computerActions.setVolume(100);
      }
      const next = Math.min(100, Math.max(0, now + (delta > 0 ? 1 : -1)));
      if (next === now) return { ok: true, status: 0, noop: true };
      return computerActions.setVolume(next);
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
      return computerActions.setVolume(at + delta);
    },

    setMute: (muted) => muteLane(Boolean(muted)),

    /** Mute, or unmute when it is muted as drawn. A guest or a read-only page is turned away with
     * its words; nothing is written before the volume's first read. */
    async toggleMute() {
      const away = turnedAway();
      if (away) return away;
      const read = store.page().host?.computer?.volume;
      if (!read && held.get('volume') === null) return { ok: false, status: 0, inert: true };
      const muted = held.get('mute')?.value ?? read?.muted ?? false;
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
      const changes = 'model' in fields && fields.model !== (asked.shown.model ?? current);
      // (a pick of the model in view is no change: the host keeps the numbers for it)
      const drop = changes ? ['preset', ...CROSSFEED_NUMBERS]
        : ('preset' in fields ? CROSSFEED_NUMBERS : []);
      const queued = { ...(asked.body ?? {}) };
      const shown = { ...asked.shown };
      for (const field of drop) {
        delete queued[field];
        delete shown[field];
      }
      asked.body = { ...queued, ...fields, done };
      asked.shown = { ...shown, ...fields };
      return crossfeedLane({ ...asked.shown });
    },
    /** The crossfeed fields this viewer has asked for and the model has not yet answered. */
    crossfeedAsked: () => held.get('crossfeed')?.value ?? {},
    /** `fn(words)` hears each refusal of a crossfeed write; returns the way to stop. */
    onCrossfeedRefusal(fn) {
      refusals.add(fn);
      return () => refusals.delete(fn);
    },

    /** Change the tube stage: `change` is one wire change (`{ kind: 'on' }`, `{ kind: 'knobs',
     * values: { amount: 3 } }`, `{ kind: 'voicing', word: 'set' }`, `preset`, `roll`, `reset`,
     * `tube_type`, `number`, `drive_follows_volume`). The changes go one request at a time in
     * order; a knobs change not yet sent takes the next knobs change's values. */
    setTube(change) {
      const away = turnedAway();
      if (away) return Promise.resolve(away);
      tube.shown = { ...tube.shown, ...tubeShownBy(change) };
      held.set('tube', { ...tube.shown });
      return new Promise((resolve) => {
        const tail = tube.items.at(-1);
        if (tail && !tail.sent && tail.change.kind === 'knobs' && change.kind === 'knobs') {
          tail.change = { kind: 'knobs', values: { ...tail.change.values, ...change.values } };
          const before = tail.resolve;
          tail.resolve = (answer) => {
            before(answer);
            resolve(answer);
          };
        } else {
          tube.items.push({ change, resolve, sent: false });
        }
        if (!tube.running) tubeRun();
      });
    },
    /** The tube fields this viewer has asked for and the model has not yet answered. */
    tubeAsked: () => held.get('tube')?.value ?? {},
    /** `fn(words)` hears each refusal of a tube write; returns the way to stop. */
    onTubeRefusal(fn) {
      tubeRefusals.add(fn);
      return () => tubeRefusals.delete(fn);
    },

    /** Change the loudness: `fields` is any of `on`, `strength_pct`, `reference_pct` and
     * `reference_now` (true: the volume the host reads now); `done` is false while a drag or a
     * repeat goes on and true at its end (and for a single change). The newest value of each
     * field wins; one request at a time. */
    setComputerLoudness(fields, { done = true } = {}) {
      const queued = { ...(loud.body ?? {}) };
      const shown = { ...loud.shown };
      if ('reference_pct' in fields) delete queued.reference_now;
      if (fields.reference_now) {
        delete queued.reference_pct;
        delete shown.reference_pct;
      }
      const values = { ...fields };
      delete values.reference_now;
      loud.body = { ...queued, ...fields, done };
      loud.shown = { ...shown, ...values };
      return loudnessLane({ ...loud.shown });
    },
    /** The loudness fields this viewer has asked for and the model has not yet answered. */
    loudnessAsked: () => held.get('loudness')?.value ?? {},
    /** `fn(words)` hears each refusal of a loudness write; returns the way to stop. */
    onLoudnessRefusal(fn) {
      loudRefusals.add(fn);
      return () => loudRefusals.delete(fn);
    },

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

    /** Add the point `{ type, f, g, q }` (type PK, LSC or HSC). */
    async addPoint(point) {
      const away = turnedAway();
      if (away) return away;
      const body = {
        type: String(point?.type ?? 'PK').toUpperCase(), f: point?.f, g: point?.g, q: point?.q,
      };
      const points = modelPoints();
      const answer = structural(await post('api/v1/host/eq/points', body));
      // the new point is listed with the others by frequency
      return answer.ok ? { ...answer, n: addedAt(points, Number(body.f)) } : answer;
    },

    /** `+ Add point`: a PK of Q 1 and 0 dB in the widest gap between the points. A full table adds
     * nothing and says so (`full: true`, the `max`, the words "N is the most"); a computer with
     * no EQ adds nothing. */
    async addNext() {
      const away = turnedAway();
      if (away) return away;
      const eq = store.page().host?.computer?.eq;
      if (!eq) return { ok: false, status: 0, error: REFUSED, none: true };
      const count = Math.max(eq.points?.length ?? 0, 1);
      const max = maxPoints(eq);
      if (count >= max) return fullAnswer(max);
      const listed = Array.from({ length: count }, (_, i) => currentOf(i + 1));
      return computerActions.addPoint(pointAt(nextFree(listed), 0));
    },

    /** Remove point `n` (1-based). Once it is removed, when it was the point in hand none is, and a
     * point in hand listed after it is the one before (`computer.repick` says so). `ref`, as for
     * `cell`, names the point of a row that was drawn. */
    async removePoint(row, { ref } = {}) {
      const away = turnedAway();
      if (away) return away;
      if (!Number.isInteger(row) || row < 1) return { ok: false, status: 0, error: REFUSED };
      const n = rowOf(row, ref);
      if (n === null) return pointGone();
      const slot = modelPoints()[n - 1]?.slot;
      const answer = await post(`api/v1/host/eq/points/${n}/remove`, slot === undefined ? {} : { slot });
      const result = structural(movedPoint(answer) ? { ...answer, error: POINT_MOVED, moved: true } : answer);
      // the point in hand goes with it, and one listed after it is listed one place higher
      const at = result.ok ? computer?.picked() ?? null : null;
      if (at === n) computer.repick(null);
      else if (at !== null && at > n) computer.repick(at - 1);
      return result;
    },

    /**
     * What was typed in the cell of point `n`'s `param` (`typed`; `shown` is the text the cell
     * showed before it was edited). Not a number is toasted and writes nothing; so does a value
     * equal to the cell's own text or to the point's current value before it is held to the hand
     * range (a point beyond the range is not moved by retyping its number, nor by a number further
     * out); the value is first rounded to the places `HAND` gives its field. Otherwise it, held
     * between the hand range and where the point is, is written as a last value. `ref` names the
     * point of the row the value was typed in (`toneOf`'s `ref`): the value follows that point to where it is
     * listed now, and writes nothing once it is gone or a preset has been loaded.
     */
    async cell(n, param, typed, shown, ref) {
      const away = turnedAway();
      if (away) return away;
      if (!Number.isInteger(n) || n < 1 || !HAND[param]) return { ok: false, status: 0, error: REFUSED };
      const [low, high, places] = HAND[param];
      const value = readTyped(typed, low, high);
      if (value === null) {
        toast(NOT_A_NUMBER);
        return { ok: false, status: 0, error: NOT_A_NUMBER, invalid: true };
      }
      if (typeof value === 'object') {
        toast(value.error);
        return { ok: false, status: 0, error: value.error, invalid: true };
      }
      const at = rowOf(n, ref);
      if (at === null) return pointGone();
      const typedValue = round(value, places);
      const current = currentOf(at)[param];
      const next = holdTo(typedValue, low, high, current);
      // (a point at the range's end is written again: only one beyond it has nowhere to go)
      if (typedValue === parse(shown ?? '') || typedValue === current
        || (next === current && (current < low || current > high))) {
        return { ok: true, status: 0, nothing: true };
      }
      return computerActions.setPoint(at, { [param]: next }, { done: true, ref });
    },

    /**
     * One step of the hand's grid on point `n`'s `param`, up (`delta` 1) or down (`-1`), written as
     * a last value. A step never goes against its key: a point at the end of the hand range, or
     * beyond it, goes no further out (`nothing: true`). `ref`, as for `cell`, names the point of a
     * row that was drawn.
     */
    stepPoint(row, param, delta, { ref } = {}) {
      const away = turnedAway();
      if (away) return Promise.resolve(away);
      if (!Number.isInteger(row) || row < 1 || !HAND[param]) {
        return Promise.resolve({ ok: false, status: 0, error: REFUSED });
      }
      const n = rowOf(row, ref);
      if (n === null) return Promise.resolve(pointGone());
      const next = stepAgainst(computerSteps(), currentOf(n), param, delta);
      if (next === null) return Promise.resolve({ ok: true, status: 0, nothing: true });
      return computerActions.setPoint(n, { [param]: next }, { done: true, ref });
    },

    /**
     * Change point `n` (1-based): `fields` is any of `type`, `f`, `g`, `q`. With `done: false` (a
     * drag in motion) the update is sent at most 20 a second per point, the newest values
     * replacing the ones waiting, and the call resolves with the answer of the request that
     * carried them; with `done: true` it is sent at once after the request in flight, and with no
     * fields it sends what the drag moved once more as the last value (a point that was only
     * tapped has moved nothing and sends nothing). `ref`, as for `cell`, names the point of a row
     * that was drawn.
     */
    setPoint(n, fields = {}, { done = false, ref } = {}) {
      if (!Number.isInteger(n) || n < 1) {
        return Promise.resolve({ ok: false, status: 0, error: REFUSED });
      }
      const away = turnedAway();
      if (away) return Promise.resolve(away);
      const at = rowOf(n, ref);
      if (at === null) return Promise.resolve(pointGone());
      n = at;
      const state = pointOf(n);
      // another point's edit still runs under this row number: the value has nowhere to go
      if (ref !== undefined && state.id !== null && state.id !== idAt(modelPoints(), n)) {
        return Promise.resolve(pointGone());
      }
      if (state.ended) {
        if (done) state.ended = false;
        return Promise.resolve({ ok: true, status: 0, gone: true });
      }
      const given = Object.entries(fields).filter(([key]) => POINT_FIELDS.includes(key));
      if (given.length > 0 || done) state.live = !done;
      if (given.length > 0) state.id ??= idAt(modelPoints(), n);
      for (const [key, value] of given) {
        state.fields[key] = value;
        state.values[key] = value;
      }
      if (given.length > 0) held.set(`point:${state.id}`, { ...state.values });
      const moved = Object.keys(state.values).length > 0;
      if (!done && given.length === 0) return Promise.resolve({ ok: true, status: 0, queued: true });
      if (done && !moved) return Promise.resolve({ ok: true, status: 0, nothing: true });
      if (done) state.done = true;
      return new Promise((resolve) => {
        state.waiters.push(resolve);
        pump(n);
      });
    },
  };

  return computerActions;
}
