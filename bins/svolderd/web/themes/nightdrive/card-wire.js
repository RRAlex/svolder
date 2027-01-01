/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The page's state on the page itself: the mood of the page (`data-mood` on the root, which the CSS dims by),
// the card in the middle of the scene while the shown device is out of reach, and the quiet line that
// says what is not as usual (the stream lost, the page reading again or resting, no music analysis). The
// dash is out of reach (`inert`) while the device is out of reach, and the whole page but its words while the
// stream is lost. `Use this computer` on the card flips the page to the computer's side. `Try now` asks the
// daemon to connect to the shown device through the core (a viewer who may not write taps it and the core
// says why nothing happens); the seconds to the next try count down once a second while the page is on show.

import {
  drawCard, heldCard, inertOf, moodOf, quietOf, wireCard as wireHeld,
} from '../../core/page-mood.js';

/**
 * Wire the states in `root` (`#nd-cardbox`, `.nd-quiet`, `#nd-dash`, `#nd-sheet-wrap`) to `core`, `view` (its `state`
 * and `capture`) and `act` until `signal` aborts. Returns `{ draw(page) }`.
 */
export function wireCard({
  root, core, view, act, signal,
}) {
  const page = root.querySelector('#nightdrive');
  const box = root.querySelector('#nd-cardbox');
  const line = root.querySelector('.nd-quiet');
  const dash = root.querySelector('#nd-dash');
  const wrap = root.querySelector('#nd-sheet-wrap');
  const scene = root.querySelector('.nd-scene');
  const card = wireHeld({
    box, core, signal, retry: 'nd-retry',
    connect: (device) => act.act('connect', true, (actions) => actions.connect({ device })),
    use: (event) => core.computer.use(event, { focus: () => root.querySelector('#nd-side-computer') }),
  });

  function draw(model) {
    const mood = moodOf(model, view.state, view.capture);
    page.dataset.mood = mood;
    const held = mood === 'unreachable' ? heldCard(model) : null;
    const html = drawCard('nd', 'nd-card', held, {
      quiet: inertOf(model), computer: core.computer.offered(model), now: Date.now(),
    });
    card.put(held, html);
    box.hidden = html === '';
    const said = quietOf(mood, view.state, view.capture);
    if (line.textContent !== said) line.textContent = said;
    line.hidden = said === '';
    // out of reach: the dash. Lost: the whole page but its words (the top line and the quiet line stay in the
    // accessibility tree so they are read out) and the frame, which is outside the page: the scene, the dash, the
    // card and the sheet
    const lost = mood === 'lost';
    dash.inert = lost || mood === 'unreachable';
    wrap.inert = lost;
    // the sheet, while it stands, keeps the scene out of reach whatever the mood says
    scene.inert = lost || page.dataset.sheet === 'open';
    box.inert = lost;
  }

  return { draw };
}
