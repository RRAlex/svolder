/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The fade of a theme that draws its controls over a scene: after a time with no input a class goes
// on the page (the stylesheet fades by it, opacity only: what fades stays in the accessibility tree
// and the tab order) and any input takes it off again. The press that wakes a faded control is only
// that: `wireDeafPress` keeps it, and the click it ends in, from the key under the finger.

/** The input that wakes what faded. */
const WAKERS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'focusin'];

/** How often what is about to fade looks again at what keeps it up, ms. */
export const LOOK_MS = 500;

/** How long after the release of a press that only woke the page its click may still come, ms. */
const CLICK_MS = 100;

/** Run `fn` after `ms` milliseconds; returns the way to cancel it. */
export function runLater(fn, ms) {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
}

/** The idle time the person kept, in seconds, 1 to 600; `usual` when none or not a number. */
export function fadeAfter(prefs, usual) {
  const kept = prefs?.get?.('fade-after', usual);
  return typeof kept === 'number' && Number.isFinite(kept) ? Math.min(600, Math.max(1, kept)) : usual;
}

/**
 * The fade of `root` (its class `cls`) after `after` seconds with none of `WAKERS` on `doc`; `after`
 * is a number or a function of the moment. `now()` is the clock in ms and `schedule(fn, ms)` runs
 * `fn` later and gives the way to cancel it. `kept()` says whether something keeps it up (a held
 * key, an open list, the focus, a mouse over it): it is asked when the idle time is over. Returns
 * `{ wake, hold, faded, woke, watch, stop }`: `hold(true)` keeps it up (and shows it) until
 * `hold(false)`; `woke(event)` says whether `event` is the input that woke it just now; `watch(fn)`
 * calls `fn('fade')` when it fades and `fn('wake', event)` at every input that wakes it (`event` is
 * absent for a wake from the code), after the class has changed.
 */
export function createIdleFade({
  after,
  root,
  cls,
  doc = globalThis.document,
  now = () => globalThis.performance.now(),
  schedule = runLater,
  kept = () => false,
}) {
  const idle = () => (typeof after === 'function' ? after() : after) * 1000;
  let last = now();
  let held = false;
  let faded = false;
  let cancel = null;
  let by = null;
  const watchers = [];
  const tell = (...args) => watchers.forEach((fn) => fn(...args));

  function arm(ms = Math.max(0, idle() - (now() - last))) {
    if (cancel || held || faded) return;
    cancel = schedule(tick, ms);
  }

  function tick() {
    cancel = null;
    if (held || faded) return;
    if (now() - last < idle()) {
      arm();
      return;
    }
    if (kept()) {
      arm(LOOK_MS);
      return;
    }
    faded = true;
    root.classList.add(cls);
    tell('fade');
  }

  function wake(event) {
    last = now();
    if (faded) {
      faded = false;
      by = event ?? null;
      root.classList.remove(cls);
    }
    tell('wake', event);
    arm();
  }

  const listening = WAKERS.map((type) => {
    const fn = (event) => wake(event);
    doc?.addEventListener(type, fn, { capture: true, passive: true });
    return [type, fn];
  });
  arm();

  return {
    wake,
    faded: () => faded,
    woke: (event) => by === event,
    watch: (fn) => watchers.push(fn),
    hold(on) {
      if (on === held) return;
      held = on;
      if (on) {
        cancel?.();
        cancel = null;
        wake();
      } else {
        last = now();
        arm();
      }
    },
    stop() {
      for (const [type, fn] of listening) doc?.removeEventListener(type, fn, { capture: true });
      cancel?.();
      cancel = null;
      held = false;
      faded = false;
      root.classList.remove(cls);
    },
  };
}

/**
 * The press on `dash` that `woke(event)` says only woke it goes no further, and neither does its
 * click, whenever it comes: the press is deaf from its start until just after its release. Any
 * other press starts as a plain one. Returns `{ end }`, which ends the deaf time: a key press is no
 * press of a pointer.
 */
export function wireDeafPress({ dash, woke, signal }) {
  const doc = dash.ownerDocument;
  let deaf = false;
  let letGo = null;
  const swallow = (event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  doc.addEventListener('pointerdown', () => { deaf = false; }, { capture: true, signal });
  dash.addEventListener('pointerdown', (event) => {
    if (!woke(event)) return;
    deaf = true;
    swallow(event);
  }, { capture: true, signal });
  const released = () => {
    if (!deaf) return;
    clearTimeout(letGo);
    letGo = setTimeout(() => { deaf = false; }, CLICK_MS);
  };
  doc.addEventListener('pointerup', released, { capture: true, signal });
  doc.addEventListener('pointercancel', released, { capture: true, signal });
  dash.addEventListener('click', (event) => {
    if (deaf) swallow(event);
  }, { capture: true, signal });
  signal.addEventListener('abort', () => clearTimeout(letGo), { once: true });
  return { end: () => { deaf = false; } };
}
