/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the volume: the knob dragged or stepped with the keys, a press on the track, and the
// `−`, `+` and `Mute` buttons. Every write goes through `core.actions` (the cap, the pacing, the
// refusals and the glide stay where they are) and is logged by `act`.
//
// The knob stands at the step the core draws (`core.volume.step`), which has every gesture in it at
// once. A drag takes a hold of the open area (`keep`, shared with the tone's), so what the device
// reports meanwhile is drawn when the hand lets go, from the newest reading, never from the one at the touch.

import { climbing } from '../../core/volume-gestures.js';
import { fractionOf, rawAt, showVolume } from './draw/volume.js';
import { dragAlong, sliderKeys } from '../../core/gestures.js';
import { keyClicks } from '../../core/repeat.js';
import { mutedAtPress } from '../../core/page-mood.js';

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

  // A drag along the track, from the knob or from a press elsewhere on it.
  let gripped = false;

  /** The knob and its words at the step drawn, in place. Under a finger that rests the knob stays:
   * where another hand has moved the volume, it goes there with the finger's next move or its release. */
  function show() {
    const v = volume();
    const at = section();
    if (!v || !at || (gripped && !core.volume.own(core.volume.step()))) return;
    showVolume(at, v, view);
  }

  signal.addEventListener('abort', core.volume.on((url) => {
    if (url === store.shown()) show();
  }), { once: true });

  /** What the hand did, logged with the step it leaves drawn. A viewer who may not write is told so by
   * the core, and the knob does not move. */
  const did = (call) => {
    if (volume()) act.act('volume', () => core.volume.step(), call).catch(() => {});
  };
  const press = (by, held) => did((actions) => actions.pressVolume(by, { held }));

  // The device the drag began on: every gesture of the drag goes to it. Where the pointer is, and how far
  // from it the knob stands.
  let device = null;
  let at = null;
  let offset = 0;
  dragAlong(box, {
    signal,
    pick: (event) => event.target.closest?.('#sg-vtrack'),
    onStart(where) {
      const v = volume();
      gripped = false;
      if (!v || v.raw === null || v.raw === undefined) return;
      if (inert()) {
        core.actions.refuse();
        return;
      }
      gripped = true;
      device = store.shown();
      const onKnob = rawAt(v, where) === core.volume.step();
      if (climbing(v, core.volume.step())) core.actions.stopClimb({ device });
      keep.take();
      // A press on the knob takes it from where it stands once a climb has ended.
      offset = onKnob ? fractionOf(v, core.volume.step()) - where : 0;
      at = rawAt(v, where + offset);
      if (at !== core.volume.step()) did((actions) => actions.setVolume(at, { device }));
      core.actions.holdVolume(at, { device });
    },
    onMove(where) {
      const v = volume();
      const to = gripped && v ? rawAt(v, where + offset) : at;
      if (to === at) return;
      at = to;
      did((actions) => actions.pullVolume(to, { device }));
    },
    onEnd() {
      if (!gripped) return;
      gripped = false;
      keep.drop();
      show();
      box.querySelector('#sg-vtrack')?.focus({ preventScroll: true });
    },
  });

  // Another device is shown: a drag still going ends, so it never writes to the one now shown (the
  // shared hold is reset by the tone's own switch handler, so it is not given back here).
  live.onSwitch(() => {
    gripped = false;
  });

  sliderKeys(box, {
    signal,
    match: '#sg-vtrack',
    step: (delta, _track, held) => press(delta, held),
    home: () => did((actions) => actions.setVolume(volume().lo)),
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
      step: (el, held) => press(el.dataset.act === 'volume-up' ? 1 : -1, held),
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
  const wasMuted = mutedAtPress(box, '[data-act="mute"]', () => volume()?.muted, signal);
  box.addEventListener('click', (event) => {
    const word = event.target.closest?.('[data-act]');
    if (!word || !word.closest('#sg-volume')) return;
    const v = volume();
    // A press of the pointer stepped already (above); a click with no pointer is a key: one step.
    if (word.matches(STEPS)) {
      if (event.detail === 0) press(word.dataset.act === 'volume-up' ? 1 : -1, clicks.held(event));
    } else if (word.dataset.act === 'mute' && v) {
      const value = !wasMuted(word, event);
      act.act('mute', value, (actions) => actions.setControl(word.dataset.key, { value }))
        .catch(() => {});
    }
  }, { signal });
}
