/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The points of the computer's EQ: the writes of `api/v1/host/eq/points`. Each point has one request
// in flight with the newest values waiting; its live updates are sent at most 20 a second and its
// last value always, at release (`done: true`). What is asked is held (see computer.js) until the
// host's model has been read after the writes.

import { NO_ANSWER, refusal } from './api.js';
import {
  addedAt, FLAT_POINT, fullAnswer, HAND, idAt, indexOfId, maxPoints, nextFree, pointAt,
} from './computer.js';
import { computerSteps, stepAgainst } from './tone-drag.js';
import { parse, thousandsReading } from './words.js';
import { REFUSED } from './write.js';

const NOT_A_NUMBER = 'Not a number.';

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
 * The actions on the points over `store`, writing with `post`, saying things with `toast`; `held` is
 * the pending values of computer.js, `writes` the core's `createWrites`, `structural` what an answer
 * of an add or a removal means and `computer` the point in hand (a removal of that point clears it);
 * `timing` replaces the clock.
 */
export function createPointActions({
  store, post, toast, held, writes, structural, computer = null, timing = {},
}) {
  const { turnedAway } = writes;
  const clock = {
    now: () => globalThis.performance.now(),
    later: (fn, ms) => setTimeout(fn, ms),
    cancel: (id) => clearTimeout(id),
    ...timing,
  };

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

  const pointActions = {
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
      return pointActions.addPoint(pointAt(nextFree(listed), 0));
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
      return pointActions.setPoint(at, { [param]: next }, { done: true, ref });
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
      return pointActions.setPoint(n, { [param]: next }, { done: true, ref });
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

  return pointActions;
}
