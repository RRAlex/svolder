/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The live VJ over a director whose state is set by hand, two beats a second, with a camera that flies on.
//
//   synth({ kinds, seed, kindAt, seedAt, energy, section, memory, level, afford })
//                    -> `{ vj, d, run(seconds), jumps, out }`: `d` the director's state, `jumps` the worlds asked for (`{ index, cover, kind }`), `out` the
//                    events with the beat they came `at`. World `w` is of `kinds` in turn (`kindAt(w)`) with the seed `seedAt(w)`
//   journeyTurn()    a memory in which every warp was shown not long ago: a journey, not shown yet, is the pick
import { createVj } from '../../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { createMemory } from '../../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { WARPS } from '../../../../bins/svolderd/web/themes/voidgarden/vj/state.js';

export function journeyTurn() {
  const memory = createMemory();
  for (const warp of WARPS) memory.see('warp', warp, 0);
  return memory;
}

export function synth({
  kinds, energy = 0.5, section = 'build', memory = createMemory(), level = 1, afford = { drift: 1, vjfx: true }, seed = 5,
  kindAt = (w) => kinds[((w % kinds.length) + kinds.length) % kinds.length], seedAt = (w) => seed + w * 1.3,
}) {
  const vj = createVj({ seed, memory });
  const d = {
    seed: seedAt(0), beat: 0, bpm: 120, section, peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy, kick: 0, snare: 0, hat: 0 }, worldKind: kinds[0],
    worldSeed: seedAt, worldAt: (w) => ({ kind: kindAt(w), seed: seedAt(w) }),
  };
  const values = { loud: 0.6, flux: 0.2 };
  const jumps = [];
  const out = [];
  const cam = { x: 0, y: 4, z: 0, lookX: 0, lookY: 3, lookZ: -34 };
  const run = (seconds) => {
    for (let i = 0; i < Math.round(seconds * 30); i++) {
      d.beat += (1 / 30) * 2;
      cam.z -= 1;
      const events = [];
      vj.step(1 / 30, {
        director: d, values, events, level, afford, wallMs: 0, cam,
        jump: (index, cover, kind) => {
          jumps.push({ index, cover, kind });
          d.world = index;
          d.worldKind = kind ?? d.worldAt(index).kind;
        },
      });
      for (const e of events) out.push({ at: d.beat, ...e });
    }
  };
  return { vj, d, run, jumps, out };
}
