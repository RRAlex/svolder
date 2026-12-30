/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the clouds play (./clouds.js draws it, ./clouds-plan.js has the builds). Pure numbers: no three, no clock.
//
//   groove   each kick is a light deep in the cloud, a snare a stroke of lightning, and the light walks: left, right, ahead, a bar each
//   build    the cloud rises round the flight until only what is highest stands out, the day goes, the lightning comes closer
//   breath   the light holds
//   drop     the sea tears open along the way, from under the flight to the far end within a beat, and the land below is lit; then act by
//            act walls of cloud with the land between them, round islands of cloud over the open land that swell to the left and the right in turn,
//            rifts across the way, and rollers with light on their crests that move on by one on each beat. What is open jumps wider on each bar's one
//   break    all of it closes to a flat sea of milk with one light in it
//
//   createPlay(seed)   `{ pose, acts, step(song, base), hop, wider, reach, bass, loud, lights(song, s) }`, rewritten in place and told for the song's own time
//     `hop`     the drop's beats, each step taken before its beat; `wider` how much wider the holes are now, 0 to 1; `reach` how far ahead
//               it is torn, units
//     `bass`, `loud`   how much more of it the song has now than in `base`, the measures the visit began with
//     `lights`  the lights in the cloud, `{ x, z, power, size }` each, `x` across from the flight line
//   folds(play, d, z, bill)   what the play adds to the sea's height at a place (`bill` a broad noise there, 0 to 1); the drawing's twin is in ./clouds.js
//   held(form, far)           what a small change of the music leaves out of the second build, 0 to 1

import { createPoses, stepped } from './act-row.js';
import { clamp, sst } from '../num.js';

/** What the sky's floor is at a moment. `rise` how much higher the cloud stands, units; `swell` how high it heaps; `close` how much of a torn sea is
 * shut; `day` how much of the day is there; `storm` how strong the lights in it are, `near` how close they come; `one` the break's own light; `land`
 * how brightly the land below is lit; the drop's shapes: `gap` along the way, `wall` beside it, `isles`, `cross`, `roll`. */
export const POSE = Object.freeze(['rise', 'swell', 'close', 'day', 'storm', 'near', 'one', 'land', 'gap', 'wall', 'isles', 'cross', 'roll']);
export const K = Object.freeze(Object.fromEntries(POSE.map((k, i) => [k, i])));
const TODAY = Object.freeze({ rise: 0, swell: 1, close: 0, day: 1, storm: 1, near: 0, one: 0, land: 1, gap: 0, wall: 0, isles: 0, cross: 0, roll: 0 });
const pose = (o) => Float64Array.from(POSE, (k) => ({ ...TODAY, ...o })[k]);
export const PARTS = Object.freeze({
  quiet: pose({}),
  groove: pose({ storm: 1.15 }),
  build: pose({ rise: 25, swell: 1.3, close: 1, day: 0.26, storm: 1.8, near: 1 }),
  rest: pose({ rise: 2, swell: 0.26, close: 1, day: 0.5, storm: 0.15, one: 1 }),
});
export const FIGURES = Object.freeze({
  tear: pose({ gap: 1, day: 1.1, land: 1.7 }),
  canyon: pose({ gap: 0.85, wall: 1, day: 0.85, land: 1.6, swell: 1.2 }),
  isles: pose({ isles: 1, day: 0.7, land: 2, swell: 0.55 }),
  rifts: pose({ cross: 1, day: 0.9, land: 1.7 }),
  rollers: pose({ roll: 1, day: 0.95, storm: 1.6, swell: 0.45 }),
});

/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  tear: { bright: 1, loud: 1 }, // bright and loud: open to the far end
  canyon: { bass: 1, minor: 1 }, // heavy and in minor: between dark walls
  isles: { kick: 0, hats: 1 }, // the snare leads, many hats: many isles, left and right in turn
  rifts: { dense: 1, tempo: 1 }, // many hits, and quick: one rift after another
  rollers: { hum: 1, hats: 0 }, // long bass notes and no hats: slow rollers
});

/** The shapes' measures, units. `lane` how much of a rise or a roller is left where the flight goes, `from` where it begins beside it, `to` where all of it is there. */
export const SHAPES = Object.freeze({
  lane: 0.3, from: 8, to: 66,
  wall: Object.freeze({ high: 36, from: 20, to: 60 }),
  roll: Object.freeze({ high: 25, long: 64 }),
  gap: Object.freeze({ half: 13, wider: 9 }),
  isle: Object.freeze({ every: 46, off: 34, r: 23 }),
  rift: Object.freeze({ every: 104, half: 25 }),
});
/** The lights: of so many kicks and snares, how far ahead they fall and how close in a build. */
const LIGHTS = Object.freeze({ kicks: 2, snares: 1, ahead: Object.freeze([66, 34]), side: 46 });

export function createPlay(seed) {
  const poses = createPoses({ seed, name: 'clouds', parts: PARTS, forms: FIGURES, calls: CALLS, first: 'tear' });
  const { pose: now, acts } = poses;
  const fell = new Map(); // by a hit's number: where its light is
  const self = { pose: now, acts, hop: 0, wider: 0, reach: 999, bass: 0, loud: 0 };
  const lights = Array.from({ length: LIGHTS.kicks + LIGHTS.snares + 1 }, () => ({ x: 0, z: 0, power: 0, size: 40 }));

  self.step = (song, base = null) => {
    poses.step(song);
    now[K.day] *= 1 - 0.3 * song.breath;
    // it rises in steps, one on each beat
    if (song.build > 0 && acts.drop <= 0) now[K.rise] = Math.max(0, now[K.rise] + 2.2 * (stepped(song.pos, 0.45) - song.pos) * sst(0, 0.2, song.build) * song.level);
    self.hop = stepped(acts.beat, 0.45);
    self.wider = acts.drop * Math.exp(-song.down / 0.4) * song.level;
    self.reach = acts.drop > 0 && acts.from === null ? 18 + 420 * clamp(acts.beat) ** 1.6 : 999;
    // heavier than when the visit began: it heaps higher
    self.bass = base ? song.mood.bass - base.bass : 0;
    self.loud = base ? song.mood.loud - base.loud : 0;
    return self;
  };

  /** The place of the light of the hit `n`, kept: `kind` 0 a kick, 1 a snare. */
  const placeOf = (kind, n, s, near) => {
    const key = n * 2 + kind;
    let at = fell.get(key);
    if (!at) {
      // left, right, ahead: a bar each
      const way = [-1, 1, 0][Math.floor(n / (kind ? 2 : 4)) % 3];
      const own = ((n * 0.618) % 1 + 1) % 1;
      const ahead = LIGHTS.ahead[0] + (LIGHTS.ahead[1] - LIGHTS.ahead[0]) * near + (way === 0 ? 34 : 0) + 38 * own * (1 - 0.6 * near);
      at = { d: way * LIGHTS.side * (1 - 0.45 * near) * (0.7 + 0.6 * own), z: s.z - ahead };
      fell.set(key, at);
      if (fell.size > 64) fell.delete(fell.keys().next().value);
    }
    return at;
  };
  self.lights = (song, s) => {
    let i = 0;
    const storm = now[K.storm] * (1 - 0.68 * now[K.near]); // (a near one is strong as it is)
    const put = (d, z, power, size) => Object.assign(lights[i++], { x: d, z, power, size });
    for (let k = 0; k < LIGHTS.kicks; k++) {
      const { age, amp, n } = song.kicks[k];
      if (age < 0 || age > 5 || n < 0) { put(0, s.z - 900, 0, 40); continue; }
      const at = placeOf(0, n, s, now[K.near]);
      put(at.d, at.z, 0.75 * storm * amp * (1 - Math.exp(-age * 16)) * Math.exp(-age * 2.1) * 1.3, 38 + 12 * amp);
    }
    for (let k = 0; k < LIGHTS.snares; k++) {
      const { age, amp, n } = song.snares[k];
      if (age < 0 || age > 3 || n < 0) { put(0, s.z - 900, 0, 20); continue; }
      const at = placeOf(1, n, s, now[K.near]);
      const again = age > 0.14 ? 0.8 * Math.exp(-(age - 0.14) * 7) : 0;
      put(at.d, at.z, 1.25 * storm * amp * (Math.exp(-age * 9) + again), 20);
    }
    // at rest a low light wanders under the bank; in a break it is the one that is left
    const idle = 0.14 + 0.08 * Math.sin(s.t * 0.7) + 0.06 * Math.sin(s.t * 1.9 + 1);
    put(34 * Math.sin(s.t * 0.13), s.z - 90 + 26 * now[K.one], idle + now[K.one] * (0.75 + 0.2 * Math.sin(s.t * 0.5)), 38 + 16 * now[K.one]);
    return lights;
  };
  return self;
}

export function folds(play, d, z, bill) {
  const p = play.pose;
  const off = Math.abs(d);
  const { lane, from, to, wall, roll } = SHAPES;
  const side = lane + (1 - lane) * sst(from, to, off);
  let h = p[K.rise] * side;
  if (p[K.wall] > 0) h += p[K.wall] * wall.high * sst(wall.from, wall.to, off) * (0.5 + bill);
  if (p[K.roll] > 0) {
    const q = z / roll.long + play.hop;
    h += p[K.roll] * roll.high * side * side * (1 - Math.abs((q - Math.floor(q)) * 2 - 1)) ** 1.6;
  }
  return h;
}

/** How much of the second build a visit at the way `form` still lacks, because the music has changed by no more than `far`. */
export const held = (form, far) => form * (1 - far);
