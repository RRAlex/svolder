/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The bookkeeping under the sections of a page: which are held and which missed a draw meanwhile, the
// switch to another device and the store's events. `createLive` (freeze.js) is built on it, and so
// are the themes that draw their sections in their own way.

/**
 * What keeping sections current takes, however they are drawn. `store` is the core's model,
 * `device()` the address of the device the sections show, `draw(name)` draws one: it asks `may(name)`
 * first, and draws nothing when that says no. Every event heard through `onReading` or kept with
 * `until` is let go by `stop`, which `signal` calls when it aborts.
 */
export function createHolds({ store, signal, device, draw }) {
  const holding = new Set();
  const stale = new Set();
  const off = [];
  const switchers = [];
  /** The device the caller named when it was last asked: a change of it is a switch. */
  let seen = device();

  function stop() {
    for (const fn of off.splice(0)) fn();
    switchers.length = 0;
    holding.clear();
    stale.clear();
  }
  signal.addEventListener('abort', stop, { once: true });

  return {
    /** Whether the section `name` may be drawn now; one that is held is drawn when it is let go. */
    may(name) {
      if (holding.has(name)) {
        stale.add(name);
        return false;
      }
      stale.delete(name);
      return true;
    },

    /** Keep the section `name` as it is (`on`, the default) or let it go: what came while it was
     * held is drawn then. */
    freeze(name, on = true) {
      if (on) {
        holding.add(name);
        return;
      }
      holding.delete(name);
      if (stale.has(name)) draw(name);
    },

    frozen: (name) => holding.has(name),

    /** Whether another device is named than when this was last asked. */
    moved() {
      if (device() === seen) return false;
      seen = device();
      return true;
    },

    /** Tell those who hold something of the old device (or side) that it is no longer shown. */
    leave() {
      for (const fn of switchers) fn();
    },

    /** Hear a switch to another device until the caller goes: what was asked of the old one is not
     * asked of this one. */
    onSwitch(fn) {
      switchers.push(fn);
    },

    /** Hear a reading of the store (`state`, `volume`, ...) until the caller goes; returns the way
     * to stop hearing it. */
    onReading(event, fn) {
      const stopHearing = store.on(event, fn);
      off.push(stopHearing);
      return stopHearing;
    },

    /** Call `fn` when the caller goes. */
    until(fn) {
      off.push(fn);
    },

    stop,
  };
}
