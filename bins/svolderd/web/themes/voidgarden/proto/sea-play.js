/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the sea plays (./kind-sea2.js draws it, in every one of its forms): the fish are one body. Pure numbers: no three, no clock.
//
//   groove   the schools swim in their own places and open on the kick, the jellyfish draw together on the snare
//   build    all fish gather into one ball ahead that grows tighter and faster; the day goes, and what is left of it narrows to one shaft on the ball
//   breath   the light holds back
//   drop     on its first beat the ball goes off to all sides; then figure by figure (./swarm.js) rings round the flight, two streams beside it, a wall
//            that opens in its middle, a spiral
//   break    the fish are far off and low, and one great ray comes over the flight, slowly
//
//   createPlay(seed)   `{ pose, acts, swarm, step(song, room), reset(), ray, ball, shaft, lit }`, told for the song's own time
//     `room`   what the place gives: `eye` the camera in the room `[x, y]`, `z`, `swing` the bass spring, `side`, `low`, `high`, `wide` its room for
//              fish, `flocks` the schools now, `{ x, y, ahead, wide, high, long, share, fish }` each
//     `ray`    the great ray `[x, y, ahead, how much of it]`; `ball` the ball's middle `[x, y, ahead]`; `shaft` how far the light is on it alone,
//              `lit` how much light the fish have of their own

import { createPoses, flown, stepped } from './act-row.js';
import { createSwarm } from './swarm.js';

const TAU = Math.PI * 2;
const { sin, cos, floor } = Math;

/** The numbers of a moment: how much of each figure there is, `tight` how small the ball, `speed` how fast they swim, `beam` how far the light is
 * narrowed to one shaft, `day` how much of the day there is, `ray` how much of the great ray. */
export const KEYS = Object.freeze(['school', 'ball', 'burst', 'ring', 'streams', 'wall', 'spiral', 'far', 'tight', 'speed', 'beam', 'day', 'ray']);
export const K = Object.freeze(Object.fromEntries(KEYS.map((name, i) => [name, i])));
/** The keys that are figures of the swarm. */
export const SHOWN = Object.freeze(KEYS.slice(0, 8));
const pose = (of) => Float64Array.from(KEYS, (name) => ({ day: 1, speed: 1, ...of })[name] ?? 0);
export const PARTS = Object.freeze({
  quiet: pose({ school: 1 }),
  groove: pose({ school: 1, speed: 1.2 }),
  build: pose({ ball: 1, tight: 1, speed: 3.4, beam: 1, day: 0.4 }),
  rest: pose({ far: 1, speed: 0.35, day: 0.62, ray: 1 }),
});
export const FIGURES = Object.freeze({
  burst: pose({ burst: 1, tight: 1, speed: 1.6, day: 1.35 }),
  ring: pose({ ring: 1, speed: 1.7, day: 1.12 }),
  streams: pose({ streams: 1, speed: 1.9, day: 1.12 }),
  wall: pose({ wall: 1, speed: 1.4, day: 1.12 }),
  spiral: pose({ spiral: 1, speed: 1.7, day: 1.12 }),
});

/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  burst: { loud: 1, kick: 1 }, // a loud, bare kick: off to all sides again
  ring: { hum: 1, hats: 0 }, // long bass notes and no hats: round and round
  streams: { dense: 1, tempo: 1 }, // many hits, and quick: they run
  wall: { bass: 1, bright: 0 }, // heavy and dark: a wall
  spiral: { bright: 1, hats: 1 }, // bright and full of hats: a fine screw
});

/** The fish: so many in each of the three schools; the nearest one comes to the camera, units. */
export const FISH = Object.freeze({ schools: 3, each: 150, least: 4.6 });
/** The ball: its middle ahead, its radius loose and tight. */
const BALL = Object.freeze({ at: Object.freeze([0, 2.2, 27]), loose: 7.6, tight: 3 });
/** The great ray's pass, seconds, and how high over the flight it goes, units. */
export const RAY = Object.freeze({ pass: 17, over: 6.6, least: 8.6, from: 74, to: -16 });
const ROOM = Object.freeze({ eye: Object.freeze([0, 0]), z: 0, swing: 0, side: 60, low: -9, high: 28, wide: 1, flocks: null });

const school = (me, q, out) => {
  const f = q.flocks?.[me.no];
  if (!f) { out.fill(0); out[2] = 30; return; }
  // round a middle that wanders, in the school's own shape, wider as the bass opens it
  const p = q.t * 0.1 + me.no * 2.1;
  const r = (0.36 + 0.68 * me.b) * (0.75 + 0.75 * q.swing);
  const turn = me.a * TAU + q.t * (0.62 + 0.12 * me.c);
  const tilt = (me.c - 0.5) * 1.9;
  out[0] = f.x + sin(p * 1.3) * 2.6 + cos(turn) * cos(tilt) * r * f.wide;
  out[1] = f.y + sin(p * 1.7) * 1.4 + sin(tilt) * r * f.high + 0.4 * sin(turn * 2 + me.b * 6);
  out[2] = f.ahead - 4 * sin(p) - sin(turn) * cos(tilt) * r * f.long;
  out[3] = me.c <= f.share ? f.fish : 0;
};
const far = (me, q, out) => {
  out[0] = 30 * (me.a - 0.5) * (0.5 + 0.5 * q.wide) + 7 * sin(q.t * 0.12 + me.no);
  out[1] = -5.5 + 4 * me.b + 1.2 * sin(q.t * 0.2 + me.no * 2);
  out[2] = 62 + 24 * me.c + 3 * sin(q.t * 0.15);
  out[3] = 0.9;
};

export function createPlay(seed) {
  const poses = createPoses({ seed, name: 'sea', parts: PARTS, forms: FIGURES, calls: CALLS, first: 'burst', clocks: 2 });
  const { pose: now, acts } = poses;
  const swarm = createSwarm({ count: FISH.schools * FISH.each, seed: `sea:${seed}`, least: FISH.least, figures: { school, far } });
  const self = { pose: now, acts, swarm, ray: [0, 0, 80, 0], ball: [...BALL.at], shaft: 0, lit: 0, reset: () => acts.reset() };
  const weights = {};
  const q = { t: 0, age: 99, into: 0, way: 1, at: self.ball, ball: BALL.loose, pace: 1 };

  // the way the fish have swum, a push with each kick of a drop; how long a break has gone on
  const run = flown(acts, 1.5, () => now[K.speed]);
  self.step = (song, room = ROOM) => {
    poses.step(song, run);
    now[K.day] *= 1 - 0.35 * song.breath;
    const [t, still] = acts.clock;
    for (const name of SHOWN) weights[name] = now[K[name]];
    const turn = song.level < 1 ? 8 : 4;
    const into = acts.beat - floor(acts.beat / turn) * turn;
    // a step tighter on each beat of a build
    const step = song.build > 0 && acts.drop <= 0 ? 0.1 * (song.pos - stepped(song.pos, 0.4)) : 0;
    Object.assign(q, room, {
      t, pace: now[K.speed], age: acts.age, way: acts.way,
      into: acts.on === 'wall' ? into : acts.from === 'wall' ? 4 + into : 0,
      ball: BALL.loose + (BALL.tight - BALL.loose) * now[K.tight] + step * BALL.loose,
    });
    swarm.step(weights, q);
    self.shaft = now[K.beam];
    self.lit = Math.max(0.3, now[K.beam], 0.8 * Math.min(1, acts.drop));
    // the great ray: from far ahead to behind the flight, the next time from the other side
    const pass = still / RAY.pass;
    const k = pass - floor(pass);
    const side = floor(pass) % 2 ? -acts.way : acts.way;
    self.ray[0] = room.eye[0] * k + side * (10 - 14 * k);
    self.ray[1] = Math.max(RAY.least, room.eye[1] + RAY.over) + 1.2 * sin(still * 0.5);
    self.ray[2] = RAY.from + (RAY.to - RAY.from) * k;
    self.ray[3] = now[K.ray];
    return self;
  };
  return self;
}
