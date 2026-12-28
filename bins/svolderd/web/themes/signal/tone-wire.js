/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the tone and the choices: the graph's points are the core's (core/band-hand.js), with a
// pinch of two fingers for the Q; the input and the list it opens are too (core/control-hands.js), and
// the mode chips are here. Every write goes through `core.actions`; the choices are logged by `act`. A
// viewer who may not write taps the same chips and the core says why nothing happens.
//
// The open area is held from the press until every write of a drag is answered, and the shelf while a
// list is open, so what comes from elsewhere meanwhile is drawn from the newest model afterwards,
// never under the hand.

import { wireBandGraph } from '../../core/band-hand.js';
import { createControlHands } from '../../core/control-hands.js';
import { heldGraph } from './draw/tone.js';
import { closeList, openList } from './lists.js';
import { placeOpen } from './place.js';
import { WORDS } from './words.js';

/** Wire the tone of the open area and the choices of the shelf in `root` until `signal` aborts;
 * `keep` holds the open area, `shelfKeep` the shelf. */
export function wireTone({
  root, core, live, act, keep, shelfKeep, signal,
}) {
  const box = root.querySelector('#sg-open');
  const shelf = root.querySelector('#sg-shelf');
  const store = core.model;
  const { REACH, grab } = core.eq.bands;

  const inert = () => Boolean(store.device()?.inert);

  /** A tap that cannot write: the core turns it away and says why (a guest, a page whose writes
   * are off); the mode asked is the one it is already in. */
  const refuse = () => core.actions.setMode(store.part('tone')?.mode);

  // A list closed by a press outside it gives its hold back only after that press is over, so the
  // redraw cannot replace the chip under the click that follows.
  const release = core.freeze.createRelease(root.ownerDocument, shelfKeep, signal);

  // ---- the chips ----
  const hands = createControlHands({
    core, act, keep: shelfKeep, release, openList, signal,
    device: () => store.device(), target: () => store.shown(),
  });

  /** A tap on a choice: the shelf's input, or the mode under the curve. */
  function onChoice(event) {
    const el = event.target.closest?.('[data-act]');
    if (!el || !el.closest('#sg-choices, #sg-mode')) return;
    const device = store.device();
    if (!device) return;
    const { act: what } = el.dataset;
    if (what === 'choice' || what === 'choice-list') {
      hands.press(el);
    } else if (what === 'mode') {
      if (device.inert) {
        refuse();
        return;
      }
      core.toneNote.clicked(el.dataset.mode);
      act.act('mode', el.dataset.mode, (a) => a.setMode(el.dataset.mode, { device: store.shown() }))
        .catch(() => {});
    }
  }
  shelf.addEventListener('click', onChoice, { signal });
  box.addEventListener('click', onChoice, { signal });

  // ---- the graph ----

  // Another device is shown: a list is closed and every hold is let go (a hold given back later would
  // drop one taken since); the graph's own hand ends its drags after that.
  live.onSwitch(() => {
    closeList();
    keep.reset();
  });

  /** The curve and its shade as the held values make them, without what belongs to the curve read. */
  function curve(graph, held) {
    for (const [name, d] of [['.sg-curve', held.d], ['.sg-shade', held.shade]]) {
      const path = graph.querySelector(name);
      path.setAttribute('d', d);
      path.classList.remove('faint');
    }
    for (const name of ['.sg-gap', '.sg-fit', '.sg-sr']) graph.querySelector(name)?.remove();
  }

  /** The two fingers of a pinch going, and its drag: `{ ids, entry }`. */
  let fingers = null;
  const { drags, pointsIn, begin } = wireBandGraph({
    core, live, keep, refuse, signal, box, heldGraph, curve, place: placeOpen, words: WORDS.point,
    graph: '#sg-graph', point: '.sg-pt', label: 'sg-dlab',
    ended: (entry) => { if (fingers?.entry === entry) fingers = null; },
  });

  // A pinch: two fingers on the graph set the Q of a band, spread apart to widen the bell and
  // together to narrow it (twice as far apart halves the Q). A finger already on a point makes the
  // pinch of its band; two fingers elsewhere on the graph pinch the band nearest their midpoint. The
  // page neither zooms nor scrolls while the two are down. Touches are read from the touch events,
  // as a finger's pointer events are the one-finger drag's.
  const spacing = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const touchOf = (list, id) => [...list].find((t) => t.identifier === id) ?? null;
  box.addEventListener('touchstart', (event) => {
    const graph = event.target.closest?.('#sg-graph');
    if (!graph || event.touches.length !== 2 || !store.part('tone')?.readings) return;
    const [a, b] = event.touches;
    if (a.target.closest?.('#sg-graph') !== graph || b.target.closest?.('#sg-graph') !== graph) return;
    if (fingers) {
      if (event.cancelable) event.preventDefault();
      return;
    }
    const rect = graph.getBoundingClientRect();
    const middle = {
      x: (a.clientX + b.clientX) / 2 - rect.left, y: (a.clientY + b.clientY) / 2 - rect.top,
    };
    const old = drags.active;
    const band = old ? old.band : grab(pointsIn(graph, rect), middle, { reach: REACH.touch, wide: true });
    if (band === null) return;
    if (event.cancelable) event.preventDefault();
    if (inert()) {
      refuse();
      return;
    }
    if (!drags.readable(band)) return;
    // The finger that grabbed the point is let go of as a drag, and the two make a pinch of its band.
    old?.drag.release();
    const entry = begin(graph, band, rect, { gesture: 'pinch', press: { distance: spacing(a, b) }, pointer: null });
    fingers = { ids: [a.identifier, b.identifier], entry };
  }, { signal, passive: false });
  box.addEventListener('touchmove', (event) => {
    if (!fingers) return;
    const [a, b] = fingers.ids.map((id) => touchOf(event.touches, id));
    if (!a || !b) return;
    if (event.cancelable) event.preventDefault();
    fingers.entry.drag.spread(spacing(a, b));
  }, { signal, passive: false });
  const lift = (event) => {
    if (!fingers || ![...event.changedTouches].some((t) => fingers.ids.includes(t.identifier))) return;
    const { entry } = fingers;
    fingers = null;
    entry.drag.release();
  };
  box.addEventListener('touchend', lift, { signal });
  box.addEventListener('touchcancel', lift, { signal });
}
