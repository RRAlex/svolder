/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The volume actions: what a hand did to the volume of a device, given to the page's hand on it
// (volume-hand.js), which sends it to svolderd. Each call acts on the device its last `options` name
// and resolves once svolderd has the gesture; what is drawn follows at once (`core.volume.step`).

import { NO_DEVICE } from './write.js';

/** How many steps a held raise may be ahead of where a device that walks its volume stands. */
export const HELD_AHEAD = 2;

/** The volume actions over `store`; `writes` is the core's `createWrites` and `hand` its
 * `createVolumeHand`. */
export function createVolumeActions({ store, writes, hand }) {
  /** Do what `does(volume, step)` says to the volume of the device named: `step` is the one drawn. */
  function make(options, does) {
    const url = writes.target(options);
    const away = writes.turnedAway() ?? (url ? null : { ok: false, status: 0, error: NO_DEVICE });
    if (away) return Promise.resolve(away);
    const gesture = does(store.part('volume', url), hand.step(url));
    return gesture ? hand.make(url, gesture) : Promise.resolve({ ok: true, status: 0, held: true });
  }

  /** `raw` as a step of `volume`: rounded, in its range and, for a level asked for, under its cap. */
  const within = (volume, raw, cap = volume?.cap) => {
    const step = Math.min(volume?.hi ?? Infinity, cap ?? Infinity, Math.round(raw));
    return Math.max(volume?.lo ?? -Infinity, step);
  };

  return {
    /** A press of `by` steps, up or down: a button, a key, a notch of a wheel or of a dial.
     * `options.held` is true for one that a button or a key kept down repeats. Before a device that
     * goes to a level step by step (`walk_step_ms`) a held raise asks nothing while the step drawn is
     * `HELD_AHEAD` or more above where the device is, so the volume stops soon after the hand lets go. */
    pressVolume: (by, options) => make(options, (volume, step) => {
      const ahead = options?.held && by > 0 && volume?.walk_step_ms > 0 && step - volume.raw >= HELD_AHEAD;
      return ahead ? null : { do: 'press', by };
    }),

    /** A touch at the level `raw`. Below the step drawn it can only lower, and so it does before the volume
     * was ever read. */
    setVolume: (raw, options) => make(options, (volume, step) => {
      const to = within(volume, raw);
      return { do: 'level', raw: to, shown: step ?? volume?.hi ?? to };
    }),

    /** The pointer took hold of the volume at step `raw`, where it is drawn: nothing is asked, and a
     * drag begins. */
    holdVolume: (raw, options) => make(options, (volume) => ({
      do: 'hold', raw: within(volume, raw, null),
    })),

    /** The pointer that has hold of the volume moved to step `raw`. */
    pullVolume: (raw, options) => make(options, (volume) => ({ do: 'pull', raw: within(volume, raw) })),

    /** A touch that ends a climb: the volume stays where it is. */
    stopClimb: (options) => make(options, () => ({ do: 'stop' })),
  };
}
