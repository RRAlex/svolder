/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The markup the Sound popup's tabs share, as strings (no DOM, no state): the on/off switch, a `−`
// or `+` button and the value it asks for, and the lines and words of a picture on a log axis.
// What the wires share is tab.js.

import { attr, esc } from '../../html.js';
import { fixedEven, hzWords } from '../../words.js';

/** A button that is a switch, with `words` beside it: `act` is its `data-act`, `label` its name when
 * the words are not it, `dim` says it cannot be used now. */
export function switchButton({
  id, on, words, act = 'on', label = null, dim = false,
}) {
  return `<button type="button" class="fpx-switch${on ? ' on' : ''}" role="switch"`
    + `${attr('id', id)}${attr('aria-checked', String(on))}`
    + `${attr('aria-label', label)}${dim ? ' aria-disabled="true"' : ''}`
    + ` data-act="${act}"><span class="fpx-switch-track" aria-hidden="true">`
    + '<span class="fpx-switch-knob"></span></span>'
    + `<span class="fpx-switch-words">${esc(words)}</span></button>`;
}

/** The header's switch of the tab whose view is `view` and whose words are `words`: the state in
 * words beside it, nothing without a view. */
export function headSwitch(view, id, words, dim = false) {
  if (!view) return '';
  const on = view.on === true;
  return switchButton({
    id, on, words: on ? words.on : words.off, label: words.switchLabel, dim,
  });
}

/** The `−` (`dir` -1) or `+` (1) of `field`, which tab.js's `heldStepper` hears. */
export const stepButton = ({
  id, field, dir, label, dim,
}) => `<button type="button" class="fi-btn fpx-step"${attr('id', id)}`
  + `${attr('data-field', field)}${attr('data-dir', String(dir))}`
  + `${attr('aria-label', label)}${dim ? ' aria-disabled="true"' : ''}>${dir < 0 ? '−' : '+'}</button>`;

/** The value a step of `dir` (-1 or 1) from `now` asks for, held to `range` (`{ min, max, step }`;
 * the host rounds it to its step again); `null` when it cannot move that way. */
export function stepIn(range, now, dir) {
  if (!range || !(range.step > 0) || !Number.isFinite(now)) return null;
  const places = 6;
  const raw = Math.round((now + dir * range.step) * 10 ** places) / 10 ** places;
  const next = Math.min(Math.max(raw, range.min), range.max);
  return next === now ? null : next;
}

/** A picture's size, in the units of its viewBox. */
export const PLOT_W = 300;
export const PLOT_H = 120;
/** A coordinate as it is written in a path. */
export const num = (value) => fixedEven(value, 1);
/** Where `hz` is on the log axis that runs from `lo` to `hi`. */
export const xAt = (hz, lo, hi) => (PLOT_W * Math.log(hz / lo)) / Math.log(hi / lo);

/** The path of a curve at the frequencies `hz` (the axis runs over them), `y(i)` high at the `i`th. */
export const linePath = (hz, y) => hz
  .map((f, i) => `${i === 0 ? 'M' : 'L'}${num(xAt(f, hz[0], hz.at(-1)))} ${num(y(i))}`).join('');

/** The grid: a line at each decade between `lo` and `hi`, and one at each height of `heights`. */
export const gridHtml = (lo, hi, heights) => [100, 1000, 10000].filter((f) => f > lo && f < hi)
  .map((f) => `<path class="fpx-grid" d="M${num(xAt(f, lo, hi))} 0V${PLOT_H}"/>`)
  .concat(heights.map((y) => `<path class="fpx-grid" d="M0 ${num(y)}H${PLOT_W}"/>`)).join('');

/** An axis end in words: `20 Hz`, `20 kHz`. */
export const axisWords = (hz) => (hz >= 1000 ? `${Number((hz / 1000).toFixed(1))} kHz` : hzWords(hz));
