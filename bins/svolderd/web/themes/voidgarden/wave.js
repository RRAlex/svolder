/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The wave on a drop: instead of every colour easing to the drop's split harmony at once, the new colours arrive
// as a front that sweeps from the horizon to the camera in about a bar. The colours' front is in tsl/lib.js
// (`waveColour`, `waveSet`), the seam that runs along it in tsl/seam.js; this module says when it starts and how far it is.
//
//   WAVE                    the numbers: the bar's bounds in seconds, how long a wave waits for a transition
//   createWave()            `step(dt, ctx)` reads one step (`ctx`: `drop` the music is in one, `busy` a world's
//                           transition runs, `full` the page may sweep (Full motion, playing), `bpm`) and returns
//                           `{ split, start, k }`: whether the drop's harmony holds, whether the front starts now,
//                           its progress 0-1 (null: no front); `switched()` the world changed (a running front
//                           is over); the result is one object written in place
//   horizonOf(camera, v)    the horizon's height on the screen, 0 (top) to 1; `v` a scratch Vector3

export const WAVE = Object.freeze({
  barMinS: 1.2,
  barMaxS: 2.6,
  /** A drop's front waits this long at most for the transition it came with. */
  holdS: 3,
});

export function createWave() {
  let phase = 'idle';
  let was = false;
  let t = 0;
  let waited = 0;
  let dur = 2;
  const out = { split: false, start: false, k: null };
  return {
    step(dt, { drop, busy, full, bpm }) {
      const rising = drop && !was;
      was = drop;
      out.start = false;
      if (!drop) phase = 'idle';
      else if (rising) {
        phase = full ? 'pending' : 'done';
        waited = 0;
      } else if (!full && phase !== 'idle') phase = 'done';
      if (phase === 'pending') {
        waited += dt;
        if (!busy || waited >= WAVE.holdS) {
          phase = 'run';
          t = 0;
          dur = Math.min(WAVE.barMaxS, Math.max(WAVE.barMinS, 240 / (bpm > 0 ? bpm : 120)));
          out.start = true;
        }
      } else if (phase === 'run') {
        t += dt;
        if (t >= dur) phase = 'done';
      }
      out.split = phase === 'run' || phase === 'done';
      out.k = phase === 'run' ? Math.min(1, t / dur) : null;
      return out;
    },
    switched() {
      if (phase === 'run') phase = 'done';
    },
  };
}

export function horizonOf(camera, v) {
  camera.getWorldDirection(v);
  v.y = 0;
  if (v.lengthSq() < 1e-6) return 0.5;
  v.normalize().multiplyScalar(1000).add(camera.position);
  v.project(camera);
  const h = 0.5 - v.y / 2;
  return Number.isFinite(h) ? Math.min(0.75, Math.max(0.25, h)) : 0.5;
}
