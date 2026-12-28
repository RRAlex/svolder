/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the shelf's controls: a band's value stepped with `−` and `+` or typed (Enter writes
// it, Escape puts the old one back) and the loudness strength's two steppers; the switches, the
// choices and the scales are the core's (core/control-hands.js). Every write goes through
// `core.actions`. A viewer who may not write taps the same words and the core says why nothing happens.
//
// The shelf is held while a value is being typed, while a list is open and while a scale is in
// hand (a drag, a burst of keys, the write still to be answered), so a change from elsewhere does
// not move what is under the hand: it is drawn from the newest model once the hand is away.

import { createControlHands } from '../../core/control-hands.js';
import { openList } from './lists.js';
import { placeOpen } from './place.js';

/** The shelf's steppers a long press repeats: a band's value and the loudness strength. */
const STEPPERS = '[data-act="band"][data-step], [data-act="loudness"][data-step]';

/** Wire the shelf's controls in `root` until `signal` aborts; `keep` is the shelf's count of holds and
 * `release()` gives one back once the press that closed a list is over
 * (`core.freeze.createRelease`). */
export function wireControls({
  root, core, live, act, view, keep, release, signal,
}) {
  const box = root.querySelector('#sg-shelf');
  const { BAND_PARAM } = core.eq.bands;
  const hands = createControlHands({
    core, act, keep, release, openList, signal, device: () => view.device(), target: () => view.target(),
  });

  // ---- a value typed ----
  let typing = null;
  box.addEventListener('focusin', (event) => {
    const field = event.target.closest?.('input.sg-val');
    if (!field || typing === field) return;
    typing = field;
    keep.take();
  }, { signal });
  box.addEventListener('focusout', (event) => {
    const field = event.target.closest?.('input.sg-val');
    if (!field || typing !== field) return;
    typing = null;
    // What was typed and not sent is put back; a value sent shows once the device has it.
    field.value = field.defaultValue;
    keep.dropLater();
  }, { signal });
  box.addEventListener('keydown', (event) => {
    const field = event.target.closest?.('input.sg-val');
    if (!field) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      field.value = field.defaultValue;
      field.blur();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const { band, param } = field.dataset;
      core.actions.setBand(Number(band), BAND_PARAM[param], { value: field.value },
        { device: view.target() });
      field.blur();
    }
  }, { signal });

  const letGo = hands.scales({
    box, match: '.sg-scale', knob: 'sg-sknob', place: placeOpen, row: '.sg-level', words: '.sg-sval',
  });
  // Another device is shown, or another hop chosen.
  const away = () => {
    letGo();
    typing = null;
    keep.reset();
  };
  live.onSwitch(away);
  live.onChoice(away);

  // ---- the words ----
  /** One step of the stepper `el`: a band's value or the loudness strength. */
  function stepOnce(el) {
    if (el.dataset.act === 'band') {
      core.actions.setBand(Number(el.dataset.band), BAND_PARAM[el.dataset.param],
        { step: Number(el.dataset.step) }, { device: view.target() });
    } else {
      core.actions.setLoudness({ step: Number(el.dataset.step) }, { device: view.target() });
    }
  }

  // A held stepper is the core's hold: one step at the press, then, after a pause, steps at a
  // steady pace, as the volume's. The shelf is drawn again from each answer, so the hold follows
  // the pointer, not the button: it steps the button of the same id while one is there, and ends
  // with the pointer's release or cancel anywhere, the window losing focus, the page hidden or its
  // stream lost, another device shown, no such button left, or the cap.
  let hold = null;
  live.onSwitch(() => hold?.end());
  /** A press on a stepper of the shelf, or on the Loudness button's round ones under the curve. */
  function onPress(event) {
    const first = event.target.closest?.(STEPPERS);
    if (!first || !event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    hold?.end();
    hold = core.repeat(event, {
      root,
      el: first,
      step: stepOnce,
      live: () => !view.device()?.inert && view.state !== 'lost' && view.state !== 'waiting',
      signal,
    });
  }
  const open = root.querySelector('#sg-open');
  for (const area of [box, open]) {
    area.addEventListener('pointerdown', onPress, { signal });
    // A long press on a phone must not open the context menu over a held stepper.
    area.addEventListener('contextmenu', (event) => {
      if (event.target.closest?.(STEPPERS)) event.preventDefault();
    }, { signal });
  }
  // The round `−` and `+` under the curve: a click with no pointer is a key, one step.
  open.addEventListener('click', (event) => {
    const el = event.target.closest?.(STEPPERS);
    if (el && event.detail === 0) stepOnce(el);
  }, { signal });

  box.addEventListener('click', (event) => {
    const el = event.target.closest?.('[data-act]');
    // the input under the band table is the tone wiring's (tone-wire.js)
    if (!el || el.closest('#sg-choices')) return;
    if (el.matches(STEPPERS)) {
      // A press of the pointer stepped already; a click with no pointer is a key: one step.
      if (event.detail === 0) stepOnce(el);
      return;
    }
    hands.press(el);
  }, { signal });
}
