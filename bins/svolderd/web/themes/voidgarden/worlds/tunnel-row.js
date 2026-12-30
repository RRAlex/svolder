/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The row of the tunnel: what stands on its wall, and the wall's own rings, blocks and panels, are cells with a place along the flight, a place
// round it and a place up their own height, each 0 to 1, and the hits of the music run through these places as waves. Everything asks the same
// function for its cell (`lit` of ../tsl/tunnel-row.js, in the shader), so the whole tunnel plays one figure in step and nothing flashes for itself.
// This file keeps the hits. Pure: a function of the feed it has been stepped with, no clock and no random.
//
//   placeOf(z)     the place along the flight of the depth `z`: `ROW.cells` cells of `ROW.unit` units, then the same places again. It belongs to
//                  the wall, so a cell keeps its step while the camera flies on
//   createRow()    `step(dt, { events, song, push, bpm, camZ, live, level, loud, part })`, `write(uniforms)`, and
//     turn         the beats gone by, for what steps on them
//     kick, snare  the last four hits: beats since, the place each began at, how strong (a kick that comes in from the far end is negative)
//     twist, down  how far a kick winds in one turn round the wall, and whether a snare climbs down (`wayOf`)
//
// A kick lights the cell at the camera on the hit and runs away from it, a cell every eighth of a beat. In a build it comes in from the far end
// and winds round the wall. A snare lights the floor and climbs both sides to the roof, every other cell a step later; from one section to the next it
// climbs down instead. With no kicks to be heard the beats send soft ones. A world's own cable (`push` 'patch') takes the place of both: each of its hits is
// a kick and every second one climbs as well; when it has been silent for two beats the row plays the kicks and snares of the `song` until it speaks.

import { clamp, frac as fract } from '../num.js';

/** `beats` a kick takes through the cells, `climb` a snare up the wall, `odd` how much later every other cell has it, `up` how long either
 * takes up the height of a thing, `fall` how fast a cell goes dark (e-folds a beat), `far` how much weaker a kick has become at the last cell,
 * `silent` the beats without a hit of its cable after which the row plays the song. */
export const ROW = Object.freeze({ cells: 16, unit: 10, beats: 2, climb: 0.5, odd: 0.25, up: 0.125, fall: 3.2, far: 0.35, silent: 2 });
const HITS = 4;

export const placeOf = (z) => fract(Math.floor(-z / ROW.unit) / ROW.cells);

/** How a part of the song moves the waves: [how far a kick winds in one turn round the wall, whether a snare climbs down]. */
export const wayOf = (part, sections) => {
  if (part === 'build') return [1, 1];
  if (part === 'break') return [0.5, 0];
  return [0, sections % 2];
};

export function createRow() {
  const voice = () => ({ age: new Float64Array(HITS).fill(99), at: new Float64Array(HITS), amp: new Float64Array(HITS) });
  const self = { kick: voice(), snare: voice(), twist: 0, down: 0, sections: 0, turn: 0, quiet: 99, struck: 0 };
  const hit = (v, amp, at) => {
    // (a beat and its kick come within a few frames: they are one)
    if (v.age[0] < 0.2) { if (Math.abs(amp) > Math.abs(v.amp[0])) v.amp[0] = amp; return; }
    for (const a of [v.age, v.at, v.amp]) a.copyWithin(1, 0, HITS - 1);
    v.age[0] = 0;
    v.at[0] = at;
    v.amp[0] = amp;
  };
  self.reset = () => {
    for (const v of [self.kick, self.snare]) { v.age.fill(99); v.at.fill(0); v.amp.fill(0); }
    Object.assign(self, { twist: 0, down: 0, sections: 0, turn: 0, quiet: 99, struck: 0 });
  };
  self.step = (dt, { events = null, song = null, push = 'beat', bpm = 120, camZ = 0, live = true, level = 1, loud = 0, part = null }) => {
    if (level <= 0) return self;
    const beats = (dt * clamp(bpm || 120, 40, 240)) / 60;
    for (const v of [self.kick, self.snare]) for (let i = 0; i < HITS; i++) v.age[i] = Math.min(99, v.age[i] + beats);
    self.quiet = Math.min(99, self.quiet + beats);
    if (!live || !events) return self;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'section') self.sections += 1;
      if (e.type === 'patch' && push === 'patch') self.quiet = 0;
    }
    // (a cable that has nothing to say leaves the row to the song)
    const cable = push === 'patch' && self.quiet < ROW.silent;
    const list = push === 'patch' && !cable && song ? song : events;
    for (let i = 0; i < list.length; i++) if (list[i].type === (cable ? 'patch' : 'beat')) self.turn = (self.turn + 1) % 720;
    const [twist, down] = wayOf(part, self.sections);
    // (the way changes between two hits, not in the middle of a wave)
    const drawn = part === 'build';
    const start = drawn ? placeOf(camZ - ROW.unit * (ROW.cells - 1)) : placeOf(camZ);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const strong = (0.45 + 0.55 * Math.min(1, e.amp ?? 1)) * level;
      if (e.type === (cable ? 'patch' : 'kick')) { self.twist = twist; hit(self.kick, drawn ? -strong : strong, start); }
      if (cable ? e.type === 'patch' && self.struck++ % 2 === 1 : e.type === 'snare') { self.down = down; hit(self.snare, strong, start); }
      if (e.type === 'beat' && !cable && self.kick.age[0] > 1.25) {
        const soft = (0.25 + 0.4 * loud) * level;
        self.twist = twist;
        hit(self.kick, drawn ? -soft : soft, start);
      }
    }
    return self;
  };
  /** The hits as they stand, into the shader's uniforms (`rowOf` of ../tsl/tunnel-row.js). */
  self.write = (R) => {
    R.kickAge.value.fromArray(self.kick.age);
    R.kickAt.value.fromArray(self.kick.at);
    R.kickAmp.value.fromArray(self.kick.amp);
    R.snareAge.value.fromArray(self.snare.age);
    R.snareAmp.value.fromArray(self.snare.amp);
    R.way.value.set(self.twist, self.down, self.turn, 0);
  };
  return self;
}
