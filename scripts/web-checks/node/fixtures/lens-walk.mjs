/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lenses (layers/lens.js) over 256 bars of a made-up song at 128 bpm, 30 steps a second: a section every 16 bars, each with an energy of its own, how
// flat the sound is and how much it moves another for each bar and seed.
//
//   lensOver(lens, seed, more)   resets `lens` to `seed` and yields `{ input, bar, ends }` after each step: what the lenses were told (`entered`: a section
//                                begins; the same object every time), the bar, and whether this was the bar's last step; `more` is laid over the input
const SECTIONS = ['intro', 'build', 'drop', 'drop', 'break', 'build', 'drop', 'drop'];
const STEPS = Math.round((240 / 128) * 30);

export function* lensOver(lens, seed, more = {}) {
  lens.reset(seed);
  const input = {
    section: 'build', bpm: 128, energy: 0.6, flat: 0.5, flux: 0.3, entered: false, bar: false, events: [], kick: 0, ...more,
  };
  let next = 0;
  for (let bar = 0; bar < 256; bar++) {
    input.bar = true;
    input.entered = bar % 16 === 0;
    if (input.entered) input.section = SECTIONS[next++ % SECTIONS.length];
    input.energy = input.section === 'drop' ? 0.8 : input.section === 'build' ? 0.5 : 0.25;
    input.flat = ((seed * 7 + bar) % 10) / 10;
    input.flux = 0.3 + ((seed * 3 + bar) % 5) / 10;
    for (let i = 0; i < STEPS; i++) {
      lens.step(1 / 30, input);
      yield { input, bar, ends: i === STEPS - 1 };
      input.bar = false;
      input.entered = false;
    }
  }
}
