/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on a device's controls, for every theme that draws them in its own words: a scale
// dragged, stepped with the keys or sent to its centre, a switch, a choice's options and the list a
// longer one opens, the power key and its switches. Every write goes through `core.actions` and is
// logged by `act`; a scale writes the step under the hand at once, newest wins (one write in
// flight, the latest waiting). A viewer who may not write taps the same words and the core says
// why nothing happens.
//
// The section is held while a list is open and while a scale is in hand (a drag, a burst of keys,
// the write still to be answered), so a change from elsewhere does not move what is under the hand:
// it is drawn from the newest model once the hand is away.

import { dragAlong, sliderKeys } from './gestures.js';
import { closeList, closeOf } from './list.js';
import { stepWords } from './words.js';

/** How long after the last key or move a scale is let go, so the echo of the last write lands
 * before the section is drawn again (ms). */
const LET_GO_MS = 250;

/** The step a fraction of the scale of `c` is, within its range. */
const rawAt = (c, fraction) => Math.min(c.hi, Math.max(c.lo, Math.round(c.lo + fraction * (c.hi - c.lo))));

/**
 * The hands on the controls of `device()` (the store's facts of a device), whose address is
 * `target()`, until `signal` aborts. `keep` is the `keeper` of the section they stand in, and
 * `release()` gives back the hold of a list that closed; `openList` is the core's in the theme's
 * look; `inert()` says that this viewer may not write.
 */
export function createControlHands({
  core, act, keep, release, openList, signal, device, target, inert = () => Boolean(device()?.inert),
}) {
  const controlOf = (key) => (device()?.controls ?? []).find((c) => c.key === key);

  /** Write `body` to control `key` for `value`, logged, to the device `to` (the one shown now
   * unless said). */
  const write = (key, value, body, to = target()) => act.act(`control:${key}`, value,
    (a) => a.setControl(key, body, { device: to })).catch(() => {});

  /** Write the option `option` of choice `c`, if there is one. */
  const choose = (c, option) => {
    if (option) write(c.key, option.label, JSON.parse(option.json));
  };

  return {
    /** A tap on `el`, whose `data-act` says what it is and `data-key` which control. */
    press(el) {
      const { act: what, key } = el.dataset;
      if (what === 'power' || what === 'power-toggle') {
        const power = device()?.power;
        const one = what === 'power' ? power : (power?.toggles ?? []).find((t) => t.key === key);
        if (one?.json) write(key, one.on !== true, JSON.parse(one.json));
        return;
      }
      const c = controlOf(key);
      if (!c) return;
      if (what === 'choice') {
        choose(c, c.options?.find((o) => o.label === el.dataset.value));
      } else if (what === 'toggle') {
        write(c.key, c.on !== true, JSON.parse(c.json));
      } else if (what === 'centre') {
        if (typeof c.centre === 'number') write(c.key, c.centre, { raw: c.centre });
      } else if (what === 'choice-list') {
        if (inert()) {
          choose(c, c.options?.find((o) => o.on) ?? c.options?.[0]);
          return;
        }
        if (closeOf(el)) return;
        // The hold is taken before the list opens (opening one closes another, whose release must
        // not let the section go) and given back if it cannot open.
        keep.around(() => openList({
          opener: el,
          label: c.label,
          options: (c.options ?? []).map((o) => ({ value: o.label, text: o.label, on: o.on })),
          choose: (label) => choose(c, c.options.find((o) => o.label === label)),
          signal,
          onClose: release,
        }));
      }
    },

    /**
     * Wire the scales in `box` that `match` (a selector) names. A scale's knob has the class `knob`
     * and is put in its place by `place(scale)`; its value's words stand in the first `words` of
     * the `row` it is in. Returns `away()`, for when another device is shown: a list is closed, the
     * scale in hand is let go and the writes waiting for the old device are dropped.
     */
    scales({
      box, match, knob, place, row, words,
    }) {
      let pending = Promise.resolve();
      const hand = keep.hand({ pending: () => pending, ms: LET_GO_MS });
      signal.addEventListener('abort', () => hand.stop(), { once: true });

      /** One write in flight per scale of a device, the latest waiting, each to the device the scale
       * was shown for: a step asked after a switch is the new device's own run, never the old one's.
       * `pending` is the run begun last. */
      const writers = new Map();
      function send(key, raw) {
        const to = target();
        const id = `${to}|${key}`;
        let w = writers.get(id);
        if (!w) {
          w = { busy: null, next: null };
          writers.set(id, w);
        }
        if (w.busy) {
          w.next = raw;
          return;
        }
        w.busy = (async () => {
          let now = raw;
          while (now !== null && !signal.aborted) {
            w.next = null;
            await write(key, now, { raw: now }, to);
            now = w.next;
          }
          w.busy = null;
        })();
        pending = w.busy;
      }

      /** The step the scale shows now. */
      const shownRaw = (scale) => Number(scale.getAttribute('aria-valuenow'));

      /** Show step `raw` on the scale of `c` at once: its knob, its words and its value. */
      function show(scale, c, raw) {
        const mark = scale.querySelector(`.${knob}`)
          ?? scale.appendChild(Object.assign(scale.ownerDocument.createElement('span'), { className: knob }));
        mark.dataset.at = ((raw - c.lo) / (c.hi - c.lo)).toFixed(5);
        place(scale);
        // The device's own words for the step where it gave them, the number where it did not.
        const text = stepWords(c, raw);
        scale.setAttribute('aria-valuenow', String(raw));
        scale.setAttribute('aria-valuetext', text);
        const word = scale.closest(row)?.querySelector(words);
        if (word) word.textContent = text;
      }

      /** Ask for step `raw` of the scale's control: held to the range, shown, sent; a viewer who may
       * not write is told by the core and nothing moves. */
      function ask(scale, raw) {
        const c = controlOf(scale.dataset.key);
        if (!c || typeof c.raw !== 'number') return;
        const step = Math.min(c.hi, Math.max(c.lo, Math.round(raw)));
        if (inert()) {
          core.actions.setControl(c.key, { raw: step }, { device: target() });
          return;
        }
        if (step === shownRaw(scale)) return;
        hand.grip();
        show(scale, c, step);
        send(c.key, step);
      }

      let gripped = null;
      dragAlong(box, {
        signal,
        pick: (event) => event.target.closest?.(match),
        onStart(at, event) {
          const scale = event.target.closest(match);
          const c = controlOf(scale.dataset.key);
          gripped = null;
          if (!c || typeof c.raw !== 'number') return;
          if (inert()) {
            ask(scale, rawAt(c, at));
            return;
          }
          gripped = { scale, c };
          scale.focus({ preventScroll: true });
          ask(scale, rawAt(c, at));
        },
        onMove(at) {
          if (gripped) ask(gripped.scale, rawAt(gripped.c, at));
        },
        onEnd() {
          if (!gripped) return;
          gripped = null;
          hand.letGo();
        },
      });

      sliderKeys(box, {
        signal,
        match,
        step(delta, scale) {
          if (Number.isNaN(shownRaw(scale))) return;
          ask(scale, shownRaw(scale) + delta);
          hand.letGo();
        },
        home(scale) {
          const c = controlOf(scale.dataset.key);
          if (!c) return;
          ask(scale, typeof c.centre === 'number' ? c.centre : c.lo);
          hand.letGo();
        },
      });

      return function away() {
        closeList();
        for (const w of writers.values()) w.next = null;
        gripped = null;
      };
    },
  };
}
