/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// An amp's meters in the sheet: a scale for each channel with the class A share shaded and a needle at the
// reading, and the reading's words. Pure: the model in, markup out; the needles are placed by `placeSheet`
// (place.js) and kept current by `metersInPlace` without drawing the sheet again.

import { METERS } from '../words.js';
import { esc } from '../../../core/html.js';
import { metersInPlace as inPlace } from '../../../core/place.js';

/** One meter's needle: where it stands, or hidden while the amp has not read it. */
const needle = (m) => (typeof m.fraction === 'number'
  ? `<span class="nd-needle" data-at="${m.fraction.toFixed(5)}"></span>`
  : '<span class="nd-needle off"></span>');

/** The meters of `device`: a row for each channel; nothing for a device without. */
export function drawMeters(device) {
  const m = device?.meters;
  if (!m || (m.meters ?? []).length === 0) return '';
  const rows = m.meters.map((x) => `<div class="nd-meter"><span class="nd-chan" aria-label="${esc(METERS.channel(x.channel))}">`
    + `${esc(x.channel)}</span><div class="nd-mscale" data-key="${esc(x.key)}">`
    + `<span class="nd-zone" data-at="${Number(x.class_a ?? 0).toFixed(5)}"></span>${needle(x)}</div>`
    + `<span class="nd-mtext" data-meter="${esc(x.key)}">${esc(x.text)}</span></div>`).join('');
  return `<h2 class="nd-lbl">${esc(METERS.title)}</h2>${rows}`
    + `<p class="nd-mstate nd-note">${m.state ? `<i>${esc(m.state)}</i>` : ''}</p>`
    + `<p class="nd-note">${esc(METERS.note)}</p>`;
}

/** Put a reading of the meters in place without drawing the sheet again, if it can be. */
export const metersInPlace = (box, device) => inPlace(box, device, {
  scale: '.nd-mscale', mark: '.nd-needle', state: '.nd-mstate',
});
