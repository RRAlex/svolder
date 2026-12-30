/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the giant garden plays (./garden.js draws it, in every one of its builds): all its seeds leave at once. Pure numbers: no three, no clock.
//
//   groove   a gust runs down the garden with each kick, dew jumps on the snare
//   build    the plants bend together over the way till they are a tunnel, the day goes, and the seed heads swell and glow
//   breath   the glow holds back
//   drop     on its first beat every seed leaves its head and shoots up; then they fly in swarms, figure by figure (./swarm.js): three flocks that turn as
//            one, a wheel ahead, two streams, a spiral round the flight
//   break    they sink, slowly, and one drop of dew hangs near with the sky in it
//
//   createPlay(seed)   `{ pose, acts, swarm, step(song, room), reset(), drop }`, told for the song's own time
//     `room`   what the place gives: `eye` the camera in the room `[x, y]`, `z`, `side`, `low`, `high`, `wide` the seeds' room
//     `drop`   the drop of dew `[x, y, ahead, size]`

import { createPoses, flown } from './act-row.js';
import { createSwarm } from './swarm.js';
import { clamp, sst as smooth } from '../num.js';

const { sin, exp, floor } = Math;

/** The numbers of a moment: how much of each figure there is, `fold` how far the plants close over the way, `glow` the light in them, `day` the day's,
 * `gone` how many of the seeds have left their heads, `speed` how fast they fly, `dew` how much of the drop. */
export const KEYS = Object.freeze(['home', 'rise', 'flock', 'wheel', 'streams', 'spiral', 'sink', 'fold', 'glow', 'day', 'gone', 'speed', 'dew']);
export const K = Object.freeze(Object.fromEntries(KEYS.map((name, i) => [name, i])));
/** The keys that are figures of the swarm. */
export const SHOWN = Object.freeze(KEYS.slice(0, 7));
const pose = (of) => Float64Array.from(KEYS, (name) => ({ glow: 1, day: 1, speed: 1, ...of })[name] ?? 0);
export const PARTS = Object.freeze({
  quiet: pose({ home: 1 }),
  groove: pose({ home: 1, glow: 1.12 }),
  build: pose({ home: 1, fold: 1, glow: 2.6, day: 0.55 }),
  rest: pose({ sink: 1, glow: 0.7, day: 0.66, gone: 0.6, speed: 0.45, dew: 1 }),
});
export const FIGURES = Object.freeze({
  rise: pose({ rise: 1, gone: 1, glow: 1.5, day: 1.2, speed: 1.5 }),
  flock: pose({ flock: 1, gone: 1, glow: 1.2, day: 1.08, speed: 2.1 }),
  wheel: pose({ wheel: 1, gone: 1, glow: 1.3, day: 1.02, speed: 1.8 }),
  streams: pose({ streams: 1, gone: 1, glow: 1.2, day: 1.08, speed: 1.9 }),
  spiral: pose({ spiral: 1, gone: 1, glow: 1.3, day: 1.02, speed: 1.8 }),
});

/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  rise: { climb: 1, more: 1 }, // a melody that rises, a song that swells: they shoot up again
  flock: { tune: 1, dense: 0 }, // a clear tune over few drums: they sweep along with it
  wheel: { kick: 1, bass: 1 }, // a heavy, bare kick: one big wheel
  streams: { dense: 1, tempo: 1 }, // many hits, and quick: they run
  spiral: { bright: 1, hats: 1 }, // bright and full of hats: a fine screw
});

export const SEEDS = Object.freeze({ count: 300, least: 3.6 });
/** The drop of dew: beside and over the flight's line, how near it comes, units, and how long it takes, seconds. */
export const DROP = Object.freeze({ x: 3.5, y: 0.7, near: 6.6, far: 17, last: 2.6, size: 0.95 });
const ROOM = Object.freeze({ eye: Object.freeze([0, 0]), z: 0, side: 13, low: -4.4, high: 13, wide: 0.55 });
/** The stretch of the way in which the seeds stand and sink, units. */
const SPAN = 84;

/** A place that stands in the garden while the flight goes by: how far ahead it is, and how much of it to show there. */
const standing = (own, z) => { const d = z - own * SPAN + 6; return d - SPAN * floor(d / SPAN) - 6; };
const seen = (ahead) => smooth(-6, -1, ahead) * smooth(SPAN - 6, SPAN - 22, ahead);
const home = (me, q, out) => {
  const s = me.i % 2 ? 1 : -1;
  out[0] = s * (7.2 + 15 * me.b ** 1.5);
  out[1] = q.low + 1.6 + 6.5 * me.c;
  out[2] = standing(me.a, q.z);
  out[3] = 0;
};
const rise = (me, q, out) => {
  home(me, q, out);
  const go = 1 - exp(-1.5 * q.age);
  const p = me.c * 40 + q.age * 1.7;
  out[0] = out[0] * (1 - 0.22 * go) + go * 1.9 * sin(p);
  out[1] += go * (4 + 9 * me.v) + 0.35 * q.age;
  out[2] += go * 1.6 * sin(p * 0.7 + 1);
  out[3] = seen(out[2]) * smooth(0, 0.12, q.age);
};
const sink = (me, q, out) => {
  const s = me.i % 2 ? 1 : -1;
  const down = me.c * 15 - q.t * 0.8;
  const left = down - 15 * floor(down / 15);
  out[0] = s * (2.5 + 16 * me.b) + 1.3 * sin(q.t * 0.6 + me.c * 30);
  out[1] = q.low + 0.8 + left;
  out[2] = standing(me.a, q.z) + 0.8 * sin(q.t * 0.45 + me.b * 20);
  out[3] = seen(out[2]) * smooth(0, 1.6, left) * smooth(15, 12.5, left);
};

export function createPlay(seed) {
  const poses = createPoses({ seed, name: 'garden', parts: PARTS, forms: FIGURES, calls: CALLS, first: 'rise', clocks: 2 });
  const { pose: now, acts } = poses;
  const swarm = createSwarm({ count: SEEDS.count, seed: `garden:${seed}`, least: SEEDS.least, figures: { home, rise, sink } });
  const self = { pose: now, acts, swarm, drop: [DROP.x, DROP.y, DROP.near, 0], reset: () => acts.reset() };
  const weights = {};
  const q = { t: 0, age: 99, into: 0, way: 1, at: [0, 2, 26], ball: 4, pace: 1 };

  // the way the seeds have flown, a push with each kick of a drop; how long a break has gone on
  const run = flown(acts, 1.4, () => now[K.speed]);
  self.step = (song, room = ROOM) => {
    poses.step(song, run);
    now[K.glow] *= 1 - 0.45 * song.breath;
    // (they lean in early: few songs' builds are heard to their very end)
    now[K.fold] = 1 - (1 - clamp(now[K.fold])) ** 2;
    const [t, still] = acts.clock;
    for (const name of SHOWN) weights[name] = now[K[name]];
    Object.assign(q, room, { t, pace: now[K.speed], age: acts.age, way: acts.way });
    swarm.step(weights, q);
    // (no nearer than its place beside the line, whatever the flight does)
    const side = Math.sign(DROP.x) * acts.way;
    self.drop[0] = room.eye[0] + side * DROP.x + 0.22 * sin(still * 0.8);
    self.drop[1] = room.eye[1] + DROP.y + 0.16 * sin(still * 1.1 + 1);
    self.drop[2] = DROP.near + DROP.far * exp(-still / DROP.last);
    self.drop[3] = DROP.size * now[K.dew] * smooth(0, 1.4, still);
    return self;
  };
  return self;
}
