/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Where things stand on a theme's page. Markup carries no `style` attribute (the page's content
// policy forbids it), so a mark on a track, a knob or a point on the graph names its place as a
// fraction of its box, and this sets it through the style object, which the policy allows.

import { esc } from './html.js';

/** A fraction of a box (0 to 1) as a percentage, or nothing for a value that is not a number. */
function percent(text) {
  const value = Number(text);
  return text === '' || text === null || text === undefined || !Number.isFinite(value)
    ? null : `${(value * 100).toFixed(2)}%`;
}

/**
 * Put every `[data-at]` of `root` at that fraction of its box's width (an element with the class
 * `widthClass` takes it as its width from the start, the others as their left edge) and every
 * `[data-x]` with a `[data-y]` at those fractions of its box's width and height.
 */
export function placeFractions(root, { widthClass }) {
  for (const el of root.querySelectorAll('[data-at]')) {
    const at = percent(el.dataset.at);
    if (at === null) continue;
    if (el.classList.contains(widthClass)) el.style.width = at;
    else el.style.left = at;
  }
  for (const el of root.querySelectorAll('[data-x][data-y]')) {
    const left = percent(el.dataset.x);
    const top = percent(el.dataset.y);
    if (left !== null) el.style.left = left;
    if (top !== null) el.style.top = top;
  }
}

/**
 * Put a reading of an amp's meters in place in `box` without drawing its section again: the needles,
 * their words and the line of the amp's state. `scale`, `mark` and `state` are the selectors of a
 * meter's scale, its needle and that line. Says whether it could (the same meters as were drawn).
 */
export function metersInPlace(box, device, { scale, mark, state }) {
  const list = device?.meters?.meters ?? [];
  const scales = [...(box.querySelectorAll?.(scale) ?? [])];
  if (scales.length === 0 || scales.length !== list.length
    || scales.some((s, i) => s.dataset.key !== list[i].key)) return false;
  list.forEach((x, i) => {
    const needle = scales[i].querySelector(mark);
    const read = typeof x.fraction === 'number';
    if (read) {
      needle.dataset.at = x.fraction.toFixed(5);
      needle.style.left = `${(x.fraction * 100).toFixed(2)}%`;
    } else delete needle.dataset.at;
    needle.classList.toggle('off', !read);
    const text = box.querySelector(`[data-meter="${CSS.escape(x.key)}"]`);
    if (text && text.textContent !== x.text) text.textContent = x.text;
  });
  const line = box.querySelector(state);
  if (line) line.innerHTML = device.meters.state ? `<i>${esc(device.meters.state)}</i>` : '';
  return true;
}
