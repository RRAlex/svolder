/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The volume of the device `dac` for the harnesses of the wires: the core's real store, hand and actions,
// with a post nobody answers. Not a test: core-volume-wires.mjs and others import it.
import { createActions } from '../../../bins/svolderd/web/core/actions.js';
import { createStore } from '../../../bins/svolderd/web/core/store.js';
import { createVolumeHand } from '../../../bins/svolderd/web/core/volume-hand.js';

/** Let what a hand did be posted. */
export const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/** The words of step `raw`. */
export const wordsOf = (raw) => `${raw} dB`;

/** A volume of 100 steps at `raw`. */
export const level = (raw, more = {}) => ({
  key: 'volume', mute: 'mute', raw, lo: 0, hi: 100, cap: null, target: null, target_text: null, muted: false,
  text: raw === null ? '–' : wordsOf(raw), unit: 'dB', aria: '', silence: false, risk: null, marks: [], notes: [], sub: null,
  room: false, readout: String(raw), texts: Array.from({ length: 101 }, (_, step) => wordsOf(step)),
  db: Array.from({ length: 101 }, (_, step) => step), ...more,
});

/**
 * The page over that device: `core` has `model`, `actions` and `volume` as the core gives them. `did()` is
 * what the hand did, each gesture once; `read(raw, target)` is a reading of the stream and `goal(raw)` the
 * word of svolderd that it has all of it and where the volume goes.
 */
export function volumePage(raw, { more = {}, viewer = {}, device = {} } = {}) {
  const posts = [];
  const toasts = [];
  const shown = {
    name: 'DAC', url: 'dac', family: 'dac', inert: false, card: null, controls: [], tone: null, facts: {}, playing: null,
    volume: level(raw, more), ...device,
  };
  const store = createStore({
    v: 1, viewer: { signed_in: true, guest: false, writes: true, read_only: null, ...viewer },
    fleet: { devices: [shown], hops: [] }, shown: 'dac', device: shown, followed: {}, card: null,
    host: { track: null, route: null, computer: null }, strip: null,
  }, { signedOut() {}, fetch: async () => ({ status: 200, json: async () => ({}) }) });
  store.setState('open');
  const post = (path, body) => { posts.push([path, body]); return new Promise(() => {}); };
  const toast = (text) => toasts.push(text);
  const hand = createVolumeHand({ store, post, toast, name: 'page' });
  const actions = createActions({
    store, post, toast, hand, history: { pushState() {} }, location: { assign() {} }, needs: () => [],
  });
  const core = {
    model: store, actions, volume: { step: hand.step, own: hand.own, on: hand.on }, computer: { side: () => 'device' },
    climb: { cancel() {}, paint() {} },
  };
  let count = 0;
  const made = () => {
    const all = new Map();
    for (const [path, body] of posts) {
      if (!path.endsWith('/volume/gestures')) continue;
      for (const { n, ...does } of body.gestures) all.set(n, does);
    }
    return all;
  };
  return {
    core, store, posts, toasts,
    did: () => [...made().values()],
    read(to, target = null, also = {}) {
      store.emit('volume', { ...store.part('volume'), raw: to, target, text: wordsOf(to), device: 'dac', ...also });
    },
    goal(to) {
      count += 1;
      store.emit('goal', {
        device: 'dac', raw: to, n: count, run: 'run', hands: [{ from: 'page', taken: Math.max(0, ...made().keys()) }],
      });
    },
  };
}
