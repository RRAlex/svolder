/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The Crossfeed tab's part of the Sound popup: it reads the crossfeed of the computer's model
// (`host.computer.eq.crossfeed`, the daemon's own view) with what this viewer has asked laid over
// it, draws it (draw.js) into the popup's frame and writes the changes through the core's lane
// (`actions.computer.setCrossfeed`: one request at a time, the fields merged, the newest value
// wins). The view that comes back is the truth: an answer of a write and an update of the stream
// may come in either order, and what is shown is the model's as soon as the writes have settled.
//
// The steppers are tab.js's, the model and preset menus the core's lists (list.js). A refusal is
// shown in the tab's own words until the next change; the values go back to what the daemon holds.
//
// The part draws only while it is the tab shown (`frame` is the Sound popup's view of it, which
// swallows what the other tab draws), and holds nothing the page does not: it follows the model
// and the core's events while open.

import { heldStepper, isOff, soundTab } from '../sound/tab.js';
import {
  WORDS, modelOptions, pageHtml, presetOptions, shownView, stepped, switchHtml,
} from './draw.js';

export { HOLD_MS, REPEAT_MS } from '../sound/tab.js';

/** The id of the slot the page is put in. */
export const SLOT = 'popup-sound-xf-slot';

/** The Crossfeed part: `{ show(), hide(), onKey(event) }` over `core`, drawn into
 * `frame` (the tab's view of the popup's frame: `draw`, `put`, `el`, `name`). */
export function wire({ core, frame }) {
  const actions = core.actions.computer;
  const tab = soundTab({
    core,
    frame,
    stage: 'crossfeed',
    slot: SLOT,
    shownView,
    asked: actions.crossfeedAsked,
    onRefusal: actions.onCrossfeedRefusal,
    html: (cf, said) => pageHtml({ cf, ...said }),
    head: switchHtml,
    press(button) {
      const { act } = button.dataset;
      if (steps.click(button)) return;
      if (act === 'on') {
        const cf = tab.view();
        if (cf && !isOff(button)) send({ on: !cf.on });
      } else if (act === 'model' || act === 'preset') {
        menu(button, act);
      }
    },
  });
  const send = (fields, done = true) => tab.send(() => actions.setCrossfeed(fields, { done }));
  const steps = heldStepper({
    tab, frame, stepped, send,
  });

  function menu(opener, kind) {
    const cf = tab.view();
    if (!cf || isOff(opener)) return;
    const model = kind === 'model';
    tab.list({
      opener,
      label: model ? WORDS.modelLabel : WORDS.presetLabel,
      options: () => (model ? modelOptions : presetOptions)(tab.view() ?? cf),
      choose: (value) => send({ [kind]: value }),
    });
  }

  return {
    show: tab.show,
    hide() {
      tab.hide();
      steps.end();
    },
    onKey: tab.listKey,
  };
}
