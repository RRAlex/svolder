/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the volume: the knob dragged or stepped with the keys, a press on the track, and the
// `−`, `+` and `Mute` buttons. Every write goes through `core.actions` (the cap, the pacing, the
// refusals and the glide stay where they are) and is logged by `act`.
//
// The knob shows the step asked for at once (`view.asked`) and the device's own once it reports it
// or `ASK_MS` pass. A drag takes a hold of the open area (`keep`, shared with the tone's), so what
// the device reports meanwhile is drawn when the hand lets go, from the newest reading, never from the one at the touch.

import { askExpiry, createVolumeAsker, noteReading } from '../../core/volume-ask.js';
import { rawAt, showVolume } from './draw/volume.js';
import { dragAlong, sliderKeys } from '../../core/gestures.js';
import { keyClicks } from '../../core/repeat.js';

const STEPS = '[data-act="volume-down"], [data-act="volume-up"]';

/** Wire the volume of the open area in `root` until `signal` aborts. */
export function wireVolume({
  root, core, live, act, view, keep, signal,
}) {
  const box = root.querySelector('#sg-open');
  const store = core.model;
  const volume = () => store.part('volume');
  const section = () => box.querySelector('#sg-volume');
  const inert = () => Boolean(store.device()?.inert);
  const climbing = (v) => v.target !== null && v.target !== undefined && v.raw !== null
    && v.target > v.raw;

  /** The knob and its words from the model and what is asked, in place. */
  function show() {
    const v = volume();
    const at = section();
    if (v && at) showVolume(at, v, view);
  }

  /** The step asked for stops standing in for the reading after `ASK_MS`: the area is drawn again
   * then, from the reading. */
  const expiry = askExpiry({ view, now: Date.now, redraw: () => live.draw('open'), signal });

  /** Ask, nudge and base: the core's asker (core/volume-ask.js). A viewer who may not write is
   * told so by the core and the knob does not move. */
  const asker = createVolumeAsker({
    view,
    signal,
    volume,
    inert,
    refuse: (step, device) => core.actions.setVolume(step, { device }),
    write: (step, device, from) => act.act('volume', step,
      (actions) => actions.setVolume(step, { device, from })),
    hold: (step, device) => core.actions.holdVolume(step, { device }),
    show,
    expiry,
    now: Date.now,
    shown: () => store.shown(),
  });
  const { ask, grip, nudge } = asker;

  live.onReading('volume', () => {
    if (noteReading(view, volume()?.raw, volume()?.target)) show();
  });

  // A drag along the track, from the knob or from a press elsewhere on it.
  let gripped = false;
  // The device the drag began on: every write of the drag goes to it.
  let device = null;
  dragAlong(box, {
    signal,
    pick: (event) => event.target.closest?.('#sg-vtrack'),
    onStart(at) {
      const v = volume();
      gripped = false;
      if (!v || v.raw === null || v.raw === undefined) return;
      if (inert()) {
        ask(rawAt(v, at));
        return;
      }
      gripped = true;
      device = store.shown();
      if (climbing(v)) core.actions.stopClimb();
      keep.take();
      grip(rawAt(v, at), device);
    },
    onMove(at) {
      const v = volume();
      if (gripped && v) grip(rawAt(v, at), device, true);
    },
    onEnd() {
      if (!gripped) return;
      gripped = false;
      keep.drop();
      box.querySelector('#sg-vtrack')?.focus({ preventScroll: true });
    },
  });

  // Another device is shown: what was asked of the old one is not asked of this one, and a drag
  // still going ends, so it never writes to the one now shown (the shared hold is reset by the
  // tone's own switch handler, so it is not given back here).
  live.onSwitch(() => {
    view.asked = null;
    expiry.clear();
    gripped = false;
  });

  sliderKeys(box, {
    signal,
    match: '#sg-vtrack',
    step: (delta, _track, held) => nudge(delta, undefined, held),
    home() {
      const v = volume();
      if (v) ask(v.lo);
    },
  });

  // A held `−` or `+` is the core's hold: one step at the press, then, after a pause, steps at a
  // steady pace. The open area is held (`keep`) while a press lasts, so a reading does not replace
  // the button under the finger; the hold ends with the release, the pointer's cancel or loss, the
  // window losing focus, the page hidden or its stream lost, another device shown, and the button
  // leaving the page.
  let hold = null;
  // Another device shown ends it without giving the shared hold back: the tone's own switch
  // handler resets that.
  let give = true;
  live.onSwitch(() => {
    give = false;
    hold?.end();
    give = true;
  });
  const quiet = () => view.state === 'lost' || view.state === 'waiting';
  box.addEventListener('pointerdown', (event) => {
    const button = event.target.closest?.(STEPS);
    if (!button || !button.closest('#sg-volume') || !event.isPrimary
      || (event.pointerType === 'mouse' && event.button !== 0)) return;
    hold?.end();
    // A press that steps once: a viewer who may not write is told so, once, not on every repeat.
    hold = core.repeat(event, {
      root: box,
      el: button,
      step: (el, held) => nudge(el.dataset.act === 'volume-up' ? 1 : -1, undefined, held),
      live: () => !inert() && !quiet(),
      leave: true,
      cap: Infinity,
      onStart: () => keep.take(),
      onEnd: () => {
        hold = null;
        if (give) keep.drop();
      },
      signal,
    });
  }, { signal });

  // A long press on a phone must not open the context menu over a held button.
  box.addEventListener('contextmenu', (event) => {
    if (event.target.closest?.(STEPS)) event.preventDefault();
  }, { signal });

  const clicks = keyClicks();
  box.addEventListener('keydown', clicks.note, { signal });
  box.addEventListener('click', (event) => {
    const word = event.target.closest?.('[data-act]');
    if (!word || !word.closest('#sg-volume')) return;
    const v = volume();
    // A press of the pointer stepped already (above); a click with no pointer is a key: one step.
    if (word.matches(STEPS)) {
      if (event.detail === 0) nudge(word.dataset.act === 'volume-up' ? 1 : -1, undefined, clicks.held(event));
    } else if (word.dataset.act === 'mute' && v) {
      const value = !v.muted;
      act.act('mute', value, (actions) => actions.setControl(word.dataset.key, { value }))
        .catch(() => {});
    }
  }, { signal });
}
