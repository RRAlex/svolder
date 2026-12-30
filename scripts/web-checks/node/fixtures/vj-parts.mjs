// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// A `V` for the harnesses of the song's parts in the layers: the neutral state of
// vj/state.js with a part and a tension, and a `fresh` that takes the first item of a ranked list not
// yet `seen` (the memory's body in miniature). `seen` calls are recorded in `V.log`, the ranked lists asked in `V.asked`.
import { createHash } from 'node:crypto';
import { createV } from '../../../../bins/svolderd/web/themes/voidgarden/vj/state.js';

export function vOf({
  part = null, tension = 0, level = 1, shown = [],
} = {}) {
  const V = createV();
  const seen = new Set(shown.map(([cat, item]) => `${cat}:${item}`));
  V.part = part;
  V.tension = tension;
  V.level = level;
  V.log = [];
  V.asked = [];
  V.fresh = (cat, ranked) => {
    V.asked.push([cat, ranked]);
    return ranked.find((item) => !seen.has(`${cat}:${item}`)) ?? ranked[0];
  };
  V.seen = (cat, item) => { seen.add(`${cat}:${item}`); V.log.push([cat, item]); };
  return V;
}

/** A `vj-swap` event. */
export const swap = (cat, item) => ({ type: 'vj-swap', cat, item });

/** A short digest of `value` (numbers to five places): a pin of what the code before the VJ picked. */
export const digestOf = (value) => createHash('sha1')
  .update(JSON.stringify(value, (k, v) => (typeof v === 'number' ? Number(v.toFixed(5)) : v)))
  .digest('hex')
  .slice(0, 16);

/** How long the barcode is on screen (a share of the time) and when it starts, of the accents `a`, on eighth-note hats at 128 bpm: on from the level `from`; the hat after a barcode that is not yet over passes. */
export function barcodeRun(a, from = 0.02) {
  const starts = [];
  let shown = 0;
  let t = 0;
  for (let i = 0; i < 128 * 4; i++) {
    t = i * (60 / 128 / 2);
    const before = a.state.lastAt.barcode;
    a.onEvents([{ type: 'hat', amp: 0.8 }], { section: 'drop', bpm: 128, t });
    if (a.state.lastAt.barcode !== before) starts.push(t);
    for (let k = 0; k < 7; k++) {
      a.step((60 / 128 / 2) / 7);
      if (a.levels().barcode > from) shown += (60 / 128 / 2) / 7;
    }
  }
  return { starts, shown: shown / t };
}
