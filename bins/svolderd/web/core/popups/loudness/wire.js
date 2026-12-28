/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The Loudness tab's part of the Sound popup: it reads the loudness of the computer's model
// (`host.computer.eq.loudness`, the daemon's own view) with what this viewer has asked laid over
// it, draws it (draw.js) into the popup's frame and writes the changes through the core's lane
// (`actions.computer.setComputerLoudness`: one request at a time, the fields merged, the newest value
// wins). The view that comes back is the truth: an answer of a write and an update of the stream
// may come in either order, and what is shown is the model's as soon as the writes have settled.
//
// The strength is a slider: while a pointer holds it each value is one request with `done: false`
// (heard, not saved) and its release is one more with `done: true`, at the value reached; a key
// on the slider is exactly one request with `done: true` (the browser's `input` and `change` of a
// key are one request: only a held pointer sends on `input`). The page does not draw the slider
// again while it is dragged, only what follows the host's readings (the picture and the readout)
// and the number beside it. The reference is a stepper (tab.js's); "Use current volume" asks the
// host to take the volume it reads. A refusal is shown in the tab's own words until the next
// change; the values go back to what the daemon holds.
//
// The part draws only while it is the tab shown (`frame` is the Sound popup's view of it, which
// swallows what the other tabs draw), and holds nothing the page does not: it follows the model
// and the core's events while open.

import {
  heldSlider, heldStepper, isOff, soundTab,
} from '../sound/tab.js';
import {
  IDS, pageHtml, readingsHtml, shownView, stepped, switchHtml,
} from './draw.js';

export { HOLD_MS, REPEAT_MS } from '../sound/tab.js';

/** The id of the slot the page is put in. */
export const SLOT = 'popup-sound-ld-slot';

/** The Loudness part: `{ show(), hide(), onKey(event) }` over `core`, drawn into
 * `frame` (the tab's view of the popup's frame: `draw`, `put`, `el`, `name`). */
export function wire({ core, frame }) {
  const doc = frame.el.ownerDocument;
  const store = core.model;
  const actions = core.actions.computer;
  /** Whether the DAC shown has its own loudness on: it is the tone control's mode. */
  const dacOn = () => store.part('tone', store.shown())?.mode === 'loudness';
  const eqNow = () => tab.computer()?.eq ?? null;
  const tab = soundTab({
    core,
    frame,
    stage: 'loudness',
    slot: SLOT,
    shownView,
    asked: actions.loudnessAsked,
    onRefusal: actions.onLoudnessRefusal,
    html: (ld, said) => pageHtml({
      ld, eq: eqNow(), ...said, dac: dacOn(),
    }),
    head: switchHtml,
    put(ld) {
      if (!slider.dragging || !ld) {
        tab.putPage();
        return;
      }
      // the slider stays in the hand: the number beside it and the readings follow
      frame.put(IDS.readout, readingsHtml(ld, eqNow()));
      sayStrength(ld.strength_pct);
    },
    hears: () => [store.on('part', (event) => {
      if (event?.name === 'tone') tab.refresh();
    })],
    press(button) {
      if (steps.click(button) || isOff(button)) return;
      const { act } = button.dataset;
      const ld = tab.view();
      if (act === 'on' && ld) send({ on: !ld.on });
      else if (act === 'now') send({ reference_now: true });
    },
  });
  const send = (fields, done = true) => tab.send(() => actions.setComputerLoudness(fields, { done }));
  const steps = heldStepper({
    tab, frame, stepped, send,
  });
  const slider = heldSlider({ tab, frame });

  /** The strength in the number beside the slider. */
  function sayStrength(pct) {
    const value = doc.getElementById(IDS.strengthValue);
    if (value) value.textContent = `${Math.round(pct)} %`;
  }

  const isStrength = (target) => tab.isOpen() && target?.id === IDS.strength;

  frame.el.addEventListener('pointerdown', (event) => {
    if (isStrength(event.target)) slider.pressing = true;
  });

  frame.el.addEventListener('input', ({ target }) => {
    if (!isStrength(target)) return;
    if (slider.pressing) {
      slider.dragging = true;
      send({ strength_pct: Number(target.value) }, false);
    }
    sayStrength(Number(target.value));
  });

  frame.el.addEventListener('change', ({ target }) => {
    if (!isStrength(target)) return;
    slider.dragging = false;
    send({ strength_pct: Number(target.value) }, true);
  });

  return {
    show() {
      slider.drop();
      tab.show();
    },
    hide() {
      tab.hide();
      steps.end();
      slider.drop();
    },
    onKey: () => false,
  };
}
