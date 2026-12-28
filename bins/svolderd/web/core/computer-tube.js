/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tube stage's writes: the route `api/v1/host/tube`.

import { refusal } from './api.js';
import { REFUSED } from './write.js';

/** The tube's actions, writing with `post`; `held` is the pending values of computer.js, `writes` the
 * core's `createWrites` and `hearers` who hears a refusal (computer-lanes.js). */
export function createTubeActions({ post, held, writes, hearers }) {
  const { turnedAway } = writes;

  // Tube: one lane in order. A change names one thing (`api/v1/host/tube` takes one wire change),
  // so the changes go one request at a time in the order they were asked; a knob change that
  // waits behind a request takes the knobs of the next one that waits (the newest value of each
  // knob wins). What is asked is held, as the fields of the tube view it will show, until the
  // model has been read after the writes. A refusal drops what waits and goes to the popup that
  // listens (its own words), else to a toast.
  const tube = { items: [], running: false, shown: {} };
  const tubeRefusals = hearers();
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
      tubeRefusals.say(last.error);
      held.resync();
      break;
    }
    tube.running = false;
    if (last.ok) await held.release('tube');
    return last;
  }

  return {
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
    onTubeRefusal: tubeRefusals.on,
  };
}
