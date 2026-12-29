/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the volume: the needle dragged or stepped with the keys, a press on the ruler, and
// the written words (`− quieter`, `mute`, `louder +`). Every write goes through `core.actions`
// (the cap, the pacing, the refusals and the glide stay where they are) and is logged by `act`.
//
// The needle stands at the step the core draws (`core.volume.step`), which has every gesture in it at
// once. A drag holds the volume section, so what the device reports meanwhile is drawn when the hand
// lets go, from the newest reading, never from the one at the touch.

import { climbing } from '../../core/volume-gestures.js';
import { showVolume } from './draw/volume.js';
import { dragAlong, sliderKeys } from '../../core/gestures.js';
import { keyClicks } from '../../core/repeat.js';
import { fractionOf, rawAt } from './ruler.js';

const KEY_MATCH = '#p-needle';

/** Wire the volume of the sheet in `root` until `signal` aborts. */
export function wireVolume({ root, core, live, act, view, signal }) {
  const box = root.querySelector('#p-volume');
  if (!box) return;
  const store = core.model;

  const volume = () => store.part('volume');
  const inert = () => Boolean(store.device()?.inert);
  /** The computer's side is drawn: the ruler and the words are its own (computer-wire.js). */
  const flipped = () => core.computer.side() === 'computer';

  // A drag along the ruler, from the needle or from a press elsewhere on it.
  let gripped = false;

  /** The needle and its words at the step drawn, in place. Under a finger that rests the needle stays:
   * where another hand has moved the volume, it goes there with the finger's next move or its release. */
  function show() {
    const v = flipped() ? null : volume();
    if (!v || (gripped && !core.volume.own(core.volume.step()))) return;
    if (box.querySelector('#p-needle')) showVolume(box, v, view);
  }

  signal.addEventListener('abort', core.volume.on((url) => {
    if (url === store.shown()) show();
  }), { once: true });

  /** What the hand did, logged with the step it leaves drawn. A viewer who may not write is told so by
   * the core, and the needle does not move. */
  const did = (call) => {
    if (flipped() || !volume()) return;
    act.act('volume', () => core.volume.step(), call).catch(() => {});
  };
  const press = (by, held) => did((actions) => actions.pressVolume(by, { held }));

  // How far from the pointer the needle stands.
  let offset = 0;
  // The device the drag began on: every gesture of the drag goes to it. And where the pointer is.
  let device = null;
  let at = null;
  dragAlong(box, {
    signal,
    pick: (event) => (flipped() ? null : event.target.closest?.('#p-ruler')),
    onStart(where, event) {
      const v = volume();
      gripped = false;
      if (!v || v.raw === null || v.raw === undefined) return;
      if (inert()) {
        core.actions.refuse();
        return;
      }
      gripped = true;
      device = store.shown();
      if (climbing(v, core.volume.step())) core.actions.stopClimb({ device });
      live.freeze('volume', true);
      const onNeedle = Boolean(event.target.closest?.('#p-needle'));
      // A press on the needle keeps its distance from the pointer, so it does not jump.
      offset = onNeedle ? fractionOf(v, core.volume.step()) - where : 0;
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
      live.freeze('volume', false);
      show();
      box.querySelector('#p-needle')?.focus({ preventScroll: true });
    },
  });

  // Another device is shown: a drag still going ends, so it never writes to the one now shown.
  live.onSwitch(() => {
    if (!gripped) return;
    gripped = false;
    live.freeze('volume', false);
  });

  sliderKeys(box, {
    signal,
    match: KEY_MATCH,
    step: (delta, _needle, held) => press(delta, held),
    home: () => did((actions) => actions.setVolume(volume().lo)),
  });

  const clicks = keyClicks();
  box.addEventListener('keydown', clicks.note, { signal });
  box.addEventListener('click', (event) => {
    const word = event.target.closest?.('[data-act]');
    if (!word || flipped()) return;
    const v = volume();
    if (word.dataset.act === 'volume-down') press(-1);
    else if (word.dataset.act === 'volume-up') press(1, clicks.held(event));
    else if (word.dataset.act === 'mute' && v) {
      const value = !v.muted;
      act.act('mute', value, (actions) => actions.setControl(word.dataset.key, { value }))
        .catch(() => {});
    }
  }, { signal });
}
