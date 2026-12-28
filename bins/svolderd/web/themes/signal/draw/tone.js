/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tone curve of the DAC's first screen: the EQ plotted on the core's own plot (1000 by 260, so
// the pointer maps to a frequency and a gain with the core's maps), a dashed line at 0 dB, the
// curve with its shade, a point on each band and the frequencies under it. The points are the
// buttons the drag grabs. Pure: the model in, markup and numbers out.

import { heldCurve, pointsOf } from '../../../core/band-curve.js';
import { VIEW_HEIGHT, VIEW_WIDTH } from '../../../core/tone-curve.js';
import {
  FREQ_MARKS, curveD, fillD, fitWords, frame, freqAt, overlayNote, overlayShapes, path, zeroLine,
} from '../../../core/plot.js';
import { WORDS } from '../words.js';
import { esc } from '../../../core/html.js';

export { VIEW_HEIGHT, VIEW_WIDTH, pointsOf };

/**
 * The graph while band `band` (1-based) is held at `raws` (`{ f, g, q }`): the path of the curve the
 * bands make and the held band's point as fractions of the plot, or `null` when a band is not read
 * in full (nothing is drawn then).
 */
export function heldGraph(tone, steps, band, raws) {
  const held = heldCurve(tone, steps, band, raws);
  return held && { d: curveD(held.response), shade: fillD(held.response), point: held.point };
}

/** The graph: its zero line, the shaded curve, a point for each band (none in Loudness) and the
 * frequencies under it. */
function graph(tone, device, inert) {
  const own = tone.mode === 'eq' || tone.mode === 'flat';
  const steps = device.tone_steps;
  const points = own ? pointsOf(tone).map((p) => {
    const r = tone.bands?.rows?.find((x) => x.band === p.band) ?? {};
    const raw = tone.readings?.bands?.[p.band - 1]?.[1];
    return `<button type="button" id="sg-pt-${p.band}" class="sg-pt${inert ? ' quiet' : ''}"`
      + ` data-band="${p.band}" data-x="${p.x.toFixed(5)}" data-y="${p.y.toFixed(5)}" role="slider"`
      + ` aria-label="${esc(WORDS.point(p.band, r.f, r.g))}" aria-valuemin="0"`
      + ` aria-valuemax="${Math.max(0, (steps?.gain?.length ?? 1) - 1)}"`
      + `${Number.isInteger(raw) ? ` aria-valuenow="${raw}"` : ''} aria-valuetext="${esc(r.g)}"`
      + `${inert ? ' aria-disabled="true"' : ''}></button>`;
  }).join('') : '';
  return plot({ id: 'sg-graph', response: tone.response ?? [], faint: tone.mode === 'flat', points,
    overlay: tone.mode === 'eq' ? tone.overlay : null });
}

/** The plot: the zero line, the shaded curve (faint while the curve is not the one playing), the
 * imported preset's `overlay` (the gap under the target's dotted line, and the fit in words), the
 * buttons of `points` over it and the frequencies under it. The computer's graph is drawn by it
 * too, with no overlay. */
export function plot({ id, response, faint, points, overlay }) {
  const dim = faint ? ' faint' : '';
  const freqs = FREQ_MARKS.map(([hz, text]) => `<span class="sg-flab" data-at="${freqAt(hz).toFixed(5)}">`
    + `${text}</span>`).join('');
  const shapes = overlayShapes(overlay, { target: 'sg-target', gap: 'sg-gap' });
  const fit = fitWords(overlay);
  const drawn = zeroLine('sg-zero') + path(fillD(response), `sg-shade${dim}`) + shapes.gap
    + shapes.target + path(curveD(response), `sg-curve${dim}`);
  return `<div id="${id}" class="sg-graph">${frame(drawn)}${points}`
    + `${fit ? `<span class="sg-fit" title="${esc(overlayNote(overlay))}" aria-hidden="true">${esc(fit)}</span>`
      + `<span class="sg-sr">${esc(overlayNote(overlay))}</span>` : ''}`
    + `<div class="sg-freqs" aria-hidden="true">${freqs}</div></div>`;
}

/** The tone box for the shown device; nothing for a device with no tone control. */
export function toneBox(device) {
  const t = device?.tone;
  if (!t) return '';
  return `<span class="sg-lbl">${esc(WORDS.tone)}</span>${graph(t, device, Boolean(device.inert))}`;
}
