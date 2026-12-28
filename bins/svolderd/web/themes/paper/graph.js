/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hands on the EQ graph, which are the core's (core/band-hand.js) on Paper's plot: what the sheet
// draws while a band is held, and the value a write answered put into the band table. The tone section
// is held from the press until every write of a drag is answered.

import { wireBandGraph } from '../../core/band-hand.js';
import { heldGraph } from './draw/tone.js';
import { place } from './place.js';
import { WORDS } from './words.js';

/**
 * Wire the graph of the sheet in `root` until `signal` aborts. `keep` is `{ take(), drop() }`, the
 * holds on the tone section (a drag and an open list may hold it together); `refuse()` says why a
 * viewer who may not write cannot.
 */
export function wireGraph({
  root, core, live, keep, refuse, signal,
}) {
  const box = root.querySelector('#p-tone');
  if (!box) return;

  /** The curve as the held values make it, without what belongs to the curve read. */
  function curve(graph, held) {
    const path = graph.querySelector('.p-curve');
    path.setAttribute('d', held.d);
    path.classList.remove('faint');
    for (const name of ['.p-gap', '.p-fit', '.p-sr']) graph.querySelector(name)?.remove();
  }

  /** The band's cell in the table shows the value a write answered. */
  function answer(band, param, text) {
    const cell = box.querySelector(`#p-bands tr[data-band="${band}"] .p-w[data-param="${param}"]`)
      ?.parentElement?.querySelector('.p-val');
    if (cell) cell.textContent = text;
  }

  wireBandGraph({
    core, live, keep, refuse, signal, box, heldGraph, curve, place, answer, words: WORDS.point,
    graph: '#p-graph', point: '.pt', label: 'p-dlab',
    usable: () => core.computer.side() !== 'computer',
  });
}
