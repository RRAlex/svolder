/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The volume from the scene: the wheel over the big volume number and the arrow keys `↑` and `↓` (the one key of the
// whole page in the theme's key table, which binds it: this module holds what a press does). Both step the volume
// as `−` and `+` do (`nudge`, dash-wire.js: the device's own step, or 1 % of the computer's volume), so the cap, the
// pacing, the refusals and the glide stay where they are.
//
// The wheel steps on a notch over the number; anywhere else on the scene it is the mountains' (tune-wire.js), and the
// first wheel over a number that has faded only wakes the HUD, and a control with the focus does not stop it. The keys
// step when nothing has the keyboard focus, never while something stands over the page (the sheet, a question, a popup or a menu: the frame's `covered`); a key held repeats as a held `+` does (the core's pause and pace); a key
// wakes a faded dash like any key. `←` and `→` are not read here, and a control that has the focus keeps its own keys.

import { isPagesOwn, nameVolume } from '../../core/page-mood.js';
import { REPEAT_AFTER_MS, REPEAT_EVERY_MS } from '../../core/repeat.js';

const KEYS = { ArrowUp: 1, ArrowDown: -1 };

/**
 * Wire the wheel and the arrow keys of `page` (`#nightdrive`) to `nudge(delta, target, held)` until `signal` aborts (`target`
 * is left to it; `held` is true for a step that a key kept down repeats, never for the wheel's). `writable()` says
 * whether a held key may repeat and `side()` whose volume is stepped (a held key ends when it changes); `wheelSteps` is the core's (`core.eq.bands`: the rolled notch, up positive); `covered()` is
 * the frame's (`core.frame.covered`: something stands over the page). Returns `{ end(), key(event) }`: `end` ends a
 * key held down, and `key` is what a press of `↑` or `↓` does, which the theme's key table binds as the page's key
 * (key-table.js, nightdrive.js).
 */
export function wireVolumeKeys({
  page, nudge, writable, side = () => null, wheelSteps, covered, signal,
}) {
  const doc = page.ownerDocument;
  const win = doc.defaultView;
  let held = null;
  let first = 0;
  let every = 0;
  let rest = 0;

  /** Nothing to step the volume for from the keys: a control has the focus, or `covered`. */
  const busy = () => {
    const at = doc.activeElement;
    if (at && at !== doc.body && at !== doc.documentElement) return true;
    return covered();
  };

  function end() {
    clearTimeout(first);
    clearInterval(every);
    held = null;
  }

  /** A press of `↑` or `↓`, as the theme's key table hands it in (`core.keys.bind`: never with
   * Ctrl, Alt or Meta, in a field or in the menu). */
  function key(event) {
    const delta = KEYS[event.key];
    if (delta === undefined || event.shiftKey || event.defaultPrevented) return;
    if (busy()) return;
    event.preventDefault();
    // the system's own repeat is not a second press: the page repeats at its own pace
    if (event.repeat || held === event.key) return;
    end();
    held = event.key;
    const at = side();
    nudge(delta);
    first = setTimeout(() => {
      every = setInterval(() => {
        if (!writable() || side() !== at || doc.hidden || busy()) end();
        else nudge(delta, undefined, true);
      }, REPEAT_EVERY_MS);
    }, REPEAT_AFTER_MS);
  }
  win.addEventListener('keyup', (event) => { if (event.key === held) end(); }, { signal, capture: true });
  win.addEventListener('blur', end, { signal });
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) end(); }, { signal });
  signal.addEventListener('abort', end, { once: true });

  /** Whether `event` is over the volume's number, and nothing else is there. */
  const onNumber = ({ clientX, clientY, target }) => {
    const figure = page.querySelector('.nd-vol .nd-odb');
    if (!figure || covered() || !page.querySelector('.nd-scene')?.contains(target)) return false;
    const box = figure.getBoundingClientRect();
    return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
  };
  // (the number is the other side's once the side has changed)
  nameVolume((event) => (onNumber(event) ? `number ${side()}` : null), () => true, signal);

  // The wheel over the volume's number: up is louder. It is not the keyboard's: a control that has the focus does not
  // stop it. It is marked handled (`preventDefault`, which keeps the mountains' wheel out) but not stopped, so the HUD's
  // and the dash's wake still hear it; this runs first, so a faded number is seen as it was and that wheel only wakes.
  // A turn begun in a popup that has closed meanwhile is not the number's (`steadyWheel`, core/page-mood.js).
  win.addEventListener('wheel', (event) => {
    if (event.ctrlKey || isPagesOwn(event) || !onNumber(event)) return;
    event.preventDefault();
    if (page.classList.contains('nd-faded')) return;
    const got = wheelSteps(rest, event.deltaY, event.deltaMode);
    rest = got.rest;
    if (got.steps !== 0) nudge(got.steps > 0 ? 1 : -1);
  }, { signal, capture: true, passive: false });

  return { end, key };
}
