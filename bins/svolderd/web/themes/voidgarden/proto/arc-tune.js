/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The melody as a line: how high the note that stands out most is and how much it stands out, beat by beat over the last bars (../layers/arc.js draws it).
//
//   createTune()   `step(bands, score, dt)` once a frame; `at(beats, wide)` `{ y, k }`, how high (0 to 1) and how clear (0 to 1) it was
//                  so many beats ago, evened out over `wide` beats either side; the object is rewritten

import { BANDS, bandCentreHz } from '../../../core/viz-model.js';
import { clamp, mod } from '../num.js';

/** The notes that are looked at, in Hz, how far a note may jump before it has to be clearly louder, in octaves, how long the line takes to a new note, seconds, and the entries a beat keeps. */
export const TUNE = Object.freeze({ from: 220, to: 2600, leap: 0.6, glide: 0.16, each: 12, beats: 20 });

const OCT = Float32Array.from({ length: BANDS }, (_, i) => Math.log2(bandCentreHz(i)));
const LOW = OCT.findIndex((o) => o >= Math.log2(TUNE.from));
const HIGH = OCT.findIndex((o) => o > Math.log2(TUNE.to));
const SPAN = OCT[HIGH] - OCT[LOW];
const N = TUNE.each * TUNE.beats;
const WEIGHT = [0.1, 0.24, 0.32, 0.24, 0.1];

export function createTune() {
  const high = new Float32Array(N).fill(0.4);
  const clear = new Float32Array(N);
  const s = { slot: 0, pos: 0, y: 0.4, k: 0, songs: null };
  const out = { y: 0.4, k: 0 };
  return {
    step(bands, score, dt = 1 / 60) {
      if (s.songs !== score.songs) { s.songs = score.songs; clear.fill(0); s.slot = null; }
      if (bands?.left && !score.quiet) {
        let mean = 0;
        for (let i = LOW; i < HIGH; i++) mean += Math.max(bands.left[i], bands.right[i]) / (HIGH - LOW);
        let best = -1;
        let most = 0;
        for (let i = LOW + 2; i < HIGH - 2; i++) {
          const v = Math.max(bands.left[i], bands.right[i]);
          const over = v - Math.max(mean, (Math.max(bands.left[i - 2], bands.right[i - 2]) + Math.max(bands.left[i + 2], bands.right[i + 2])) / 2) * 0.9;
          const y = (OCT[i] - OCT[LOW]) / SPAN;
          const w = over * (1 - 0.35 * clamp(Math.abs(y - s.y) * SPAN / TUNE.leap - 0.3));
          if (w > most) { most = w; best = y; }
        }
        if (best >= 0) s.y += (best - s.y) * (1 - Math.exp(-dt / TUNE.glide));
        s.k += (clamp(most * 3.2) - s.k) * (1 - Math.exp(-dt / 0.08));
      } else s.k *= Math.exp(-dt * 5);
      s.pos = score.pos * TUNE.each;
      const slot = Math.floor(s.pos);
      if (s.slot === null || Math.abs(slot - s.slot) > N) s.slot = slot - 1;
      for (; s.slot < slot; s.slot++) { const i = mod(s.slot + 1, N); high[i] = s.y; clear[i] = s.k; }
      if (slot < s.slot) s.slot = slot;
      return this;
    },
    at(beats, wide = 0) {
      // (the line is drawn as a hand would: over `wide` beats either side, never a corner)
      out.y = 0;
      out.k = 0;
      for (let q = -2; q <= 2; q++) {
        const w = WEIGHT[q + 2];
        const x = Math.min(s.pos - Math.max(0, beats + (q / 2) * wide) * TUNE.each, s.slot - 1);
        const a = Math.floor(x);
        const f = x - a;
        const i = mod(a, N);
        const j = (i + 1) % N;
        out.y += w * (high[i] + (high[j] - high[i]) * f);
        out.k += w * (clear[i] + (clear[j] - clear[i]) * f);
      }
      return out;
    },
  };
}
