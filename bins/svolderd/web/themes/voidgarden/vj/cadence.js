/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cadence of the glitch family: the noisy-block (datamosh) and the CRT-lines (crt, vhs) looks, the tear and the
// pixel sort. They are bursts on the snare, never a layer that stays on: a burst rises on a snare hit and is gone
// within a fraction of a second, and between the hits the picture is clean. The family also comes rarely: the
// accents (layers/post.js) fire only inside a window, a few bars opened on an 8-bar boundary with a chance that
// depends on the song's part and stretches by a seeded spread; the lenses of the family are picked less (layers/lens.js
// weights) and follow the same burst. Live input only: a still, or a frame of a seed, carries no snare, so none of it
// enters `frame(seed, t)`. Pure: no DOM, no clock and no unseeded random: the windows' draws are seeded hashes.
//
//   GLITCH_ACCENTS, GLITCH_STYLES   the accents (`mosh`, `vhs`, `sort`) and the lens styles of the family
//   TUNING                          every number a look run may change
//   isGlitchStyle(name)             whether a lens style is of the family
//   createBurst()                   `{ level, step(dt, amp), reset() }`: the snare's burst, 0 to 1; `step` raises it to
//                                   a level that follows the hit's amplitude `amp` (0 for no hit) and lets it fall
//   createCadence({ seed })         the accents' side of it (layers/post.js hands over its `fire`: `attach(fire, families)`):
//                                   `open` whether a window is open now; `onEvents(events, section, bpm, options)` one
//                                   step's director events: the windows roll and a snare in an open window fires the
//                                   section's next glitch accent; `step(events, section)` the windows alone, returning the
//                                   loudest snare of the step (0 for none); `turn(family, state, entry)` the next accent
//                                   of a family's turns, a glitch kind passed over (at a section's entry the next other
//                                   kind comes instead); `barcode(t, dur)` whether a hat may show the strips at `t`;
//                                   `reset(seed)`

import { drawOf } from '../rng.js';

export const GLITCH_ACCENTS = Object.freeze(['mosh', 'vhs', 'sort']);
export const GLITCH_STYLES = Object.freeze(['crt', 'vhs', 'datamosh', 'tear', 'sort']);

export const TUNING = {
  /** The least snare amplitude that makes a burst. */
  snareMin: 0.35,
  /** The burst's fall, per second: a burst is under a tenth after about 0.4 s. */
  burstFall: 6,
  /** The chance a window opens on an 8-bar boundary, by part: the build tenses, the drop releases, the rest is clean. */
  openChance: { build: 0.3, drop: 0.45 },
  /** The window's length in bars, `[least, most]`, drawn from the seed. */
  windowBars: [2, 4],
  /** The grid, bars: counted from a section's entry, the lenses' grid (layers/lens.js) too. */
  gridBars: 8,
  /** The side strips (the barcode accent): after one shows for `dur` seconds, the next may come `dur` times `[least, most]`
   * later, drawn from the seed for each: on screen about half as long as when a hat made one each time. */
  barcodeGap: [1, 3],
  /** A glitch lens style is picked at this share of its plain weight (layers/lens.js). */
  lensWeight: 0.35,
  /** The chance the conductor offers the tear (a glitch hit) when it picks a hit: about one hit in three of its turns. */
  tearChance: 0.35,
};

const STYLE_SET = new Set(GLITCH_STYLES);
export const isGlitchStyle = (name) => STYLE_SET.has(name);

const isGlitchAccent = (kind) => GLITCH_ACCENTS.includes(kind);

/** The snare's burst: `level` 0 to 1. */
export function createBurst() {
  const b = {
    level: 0,
    step(dt, amp = 0) {
      b.level *= Math.exp(-dt * TUNING.burstFall);
      if (amp >= TUNING.snareMin) b.level = Math.max(b.level, Math.min(1, 0.55 + 0.45 * amp));
      else if (b.level < 0.01) b.level = 0;
      return b.level;
    },
    reset() {
      b.level = 0;
    },
  };
  return b;
}

/** The accents' side of the cadence: the windows of the glitch bursts, the glitch accents' turns, the barcode's spacing. */
export function createCadence({ seed = 0 } = {}) {
  const w = {
    open: false, seed, endBar: 0, gridBar: -1, absBar: 0, glitchTurn: 0, barcodeAt: 0, barcodes: 0,
  };
  let fire = null;
  let glitchFamilies = {};

  /** Roll a window at the grid bar `w.gridBar` in `section` (a pick is a hash of the seed and the bar). */
  function roll(section) {
    const chance = TUNING.openChance[section] ?? 0;
    if (chance <= 0) return;
    if (drawOf(`glitch:open:${w.seed}:${w.absBar}`) >= chance) return;
    const [lo, hi] = TUNING.windowBars;
    w.open = true;
    w.endBar = w.gridBar + lo + Math.floor(drawOf(`glitch:len:${w.seed}:${w.absBar}`) * (hi - lo + 1));
  }

  /** The step's events: the loudest snare of the step, 0 for none. The bars count from the section's entry, as the
   * lenses' do: a window closes when its bars are over or the section leaves the build and the drop, and the bar start
   * on the grid (every `gridBars`th, the first after the entry included) rolls the next. In a drop's first bars (`room`,
   * vj/drop-room.js) no window is open, and the grid begins on the first bar after them. */
  function step(events, section, room = null) {
    const kept = room?.alone === true;
    if (kept) w.open = false;
    let snare = 0;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'snare') snare = Math.max(snare, e.amp ?? 1);
      else if (e.type === 'section') {
        w.open = false;
        w.gridBar = -1;
      } else if (e.type === 'beat' && (e.beat ?? 0) % 4 === 0) {
        w.gridBar++;
        w.absBar = Math.floor((e.beat ?? 0) / 4);
        if (w.open && w.gridBar >= w.endBar) w.open = false;
        if (kept) w.gridBar = -1;
        else if (!w.open && w.gridBar % TUNING.gridBars === 0) roll(section);
      }
    }
    if (w.open && section !== 'build' && section !== 'drop') w.open = false;
    return snare >= TUNING.snareMin ? snare : 0;
  }

  return {
    get open() { return w.open; },
    step,
    /** Take the accents' `fire` and the sections' families (the accents each draws from, in turn). */
    attach(fireFn, familyMap) {
      fire = fireFn;
      glitchFamilies = Object.fromEntries(Object.entries(familyMap).map(([name, kinds]) => [name, kinds.filter(isGlitchAccent)]));
    },
    reset(next = w.seed) {
      Object.assign(w, {
        seed: next, open: false, endBar: 0, gridBar: -1, absBar: 0, glitchTurn: 0, barcodeAt: 0, barcodes: 0,
      });
    },
    /** One step's director events: the windows roll, and a snare in an open window fires the section's next glitch accent,
     * a burst of a third of a second or so. `options` are the accents' (`t`, `calm`, `mute`). */
    onEvents(events, section, bpm, options) {
      const snare = step(events, section, options.room);
      if (snare <= 0 || !w.open || options.calm || options.mute) return;
      const family = glitchFamilies[section] ?? glitchFamilies.build;
      if (family.length === 0) return;
      const kind = family[w.glitchTurn++ % family.length];
      fire(kind, { ...options, dur: (0.5 * 60) / bpm + 0.15, k: Math.min(1, 0.6 + 0.4 * snare) });
    },
    /** The next accent of `family`'s turns (`state.turn` counts them): a glitch kind comes on the snare, so its turn is
     * passed over ('' for none); at a section's `entry` the next kind that is not a glitch one comes instead, so the
     * entry still has its accent. */
    turn(family, state, entry) {
      for (let i = 0; i < family.length; i++) {
        const kind = family[state.turn++ % family.length];
        if (!isGlitchAccent(kind)) return kind;
        if (!entry) return '';
      }
      return '';
    },
    /** Whether a hat at `t` may show the strips for `dur` seconds: not before the last one has shown, and then a seeded
     * spread of `dur` times `barcodeGap` after it. */
    barcode(t, dur) {
      if (t < w.barcodeAt) return false;
      const [lo, hi] = TUNING.barcodeGap;
      w.barcodeAt = t + dur * (lo + (hi - lo) * drawOf(`barcode:${w.seed}:${w.barcodes++}`));
      return true;
    },
  };
}
