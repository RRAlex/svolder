/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How far into the model's track it is, from what its player said, on the daemon's clock (clock.js).

import { daemonNow, elapsedUs, timeWords } from './clock.js';

/** How far into `track` it is at `daemonNowMs` by the daemon's clock, in microseconds, or `null`
 * when the player gave no position. */
export function elapsedOf(track, daemonNowMs) {
  const p = track.progress;
  if (!p) return null;
  return elapsedUs({
    status: track.status,
    position: p.position_us,
    rate: p.rate_milli,
    readAt: p.read_at_ms,
    length: track.length_us,
  }, daemonNowMs);
}

/** The progress of `track` at this browser's `localMs`: `{ elapsed, length }` in microseconds, `null`
 * for a track with none. `part` is the player's part of the model, which says when it was made. */
export function progressOf(part, track, localMs) {
  if (!track.progress || !Number.isFinite(part.now_ms)) return null;
  return { elapsed: elapsedOf(track, daemonNow(part.now_ms, localMs)), length: track.length_us };
}

/** `1:42 / 5:29`, or the elapsed time alone for a track of no known length. */
export const progressWords = ({ elapsed, length }) => `${timeWords(elapsed)}${length ? ` / ${timeWords(length)}` : ''}`;
