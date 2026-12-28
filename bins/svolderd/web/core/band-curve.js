/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A device's EQ bands by its own step tables: their values, where their points stand on the plot, and
// the curve they make while one is held. The maths of a curve is tone-curve.js's. Pure numbers in and
// out.

import {
  POINTS, VIEW_HEIGHT, VIEW_WIDTH, logFreqs, markerPoint, responseDb, xOf, yOf,
} from './tone-curve.js';

const FREQS = logFreqs(POINTS);

// The value of step `raw` in `rows` (`[[value, words], …]`), or null for one that is not a number.
function entry(rows, raw) {
  const row = Number.isInteger(raw) ? rows?.[raw] : null;
  return row && typeof row[0] === 'number' && Number.isFinite(row[0]) ? row[0] : null;
}

/**
 * The bands of a device's `tone` as `[{ f0, gainDb, q }]` by its step tables `steps`, while those in
 * `held` (a `Map` of band number to `{ f, g, q }` raw steps) are in the hand: the others as the model
 * reads them; null when a band is not read in full.
 */
export function bandsOf(tone, steps, held) {
  const bands = [];
  for (const [i, read] of (tone?.readings?.bands ?? []).entries()) {
    const raws = held.get(i + 1);
    const [f, g, q] = raws ? [raws.f, raws.g, raws.q] : read ?? [];
    const band = {
      f0: entry(steps.bands?.[i]?.f, f), gainDb: entry(steps.gain, g), q: entry(steps.q, q),
    };
    if (band.gainDb === null || band.q === null || !(band.f0 > 0)) return null;
    bands.push(band);
  }
  return bands;
}

const inPlot = ({ x, y }) => ({ x: x / VIEW_WIDTH, y: y / VIEW_HEIGHT });

/** The points on a device's graph, one per band the model marks: where it stands as a fraction of
 * the plot (`x`, `y` from 0 to 1, from the top left). */
export function pointsOf(tone) {
  return (tone?.markers ?? []).map((m) => ({ band: m.band, ...inPlot({ x: xOf(m.hz), y: yOf(m.db) }) }));
}

/**
 * The graph while band `band` (1-based) is held at `raws` (`{ f, g, q }`): the `response` of the
 * bands at the curve's frequencies and the held band's `point` as fractions of the plot, or null
 * when a band is not read in full (nothing is drawn then).
 */
export function heldCurve(tone, steps, band, raws) {
  const bands = bandsOf(tone, steps, new Map([[band, raws]]));
  return bands && {
    response: responseDb(bands, FREQS),
    point: inPlot(markerPoint('eq', bands[band - 1])),
  };
}
