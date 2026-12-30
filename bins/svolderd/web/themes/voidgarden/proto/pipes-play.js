/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The stone organ plays the song (./score.js, ./act-row.js), in every build of ./pipes-forms.js alike: what plays are ranks of columns beside the
// flight, a rank `RANK.wide` units, the first `RANK.clear` from the flight's line, so nothing ever rises in its way. No three, no DOM.
//
//   groove   a kick pushes the columns up on one side, the next one on the other, a snare across from it; the ranks answer their bands a little
//   build    the ranks rise round the flight, one a beat, near ones low and far ones high, and the light in the joints climbs with them
//   breath   all stands
//   drop     the hit runs out from under the flight as one ring; then the melody plays: each rank is a band of the sound and stays up as long as it
//            sounds, in a figure of ranks that is another one every few beats (`FIGURES`)
//   break    the land sinks to low wet stones; the note that is the strongest raises the columns round one place

import { createPoses, landing, stepped } from './act-row.js';
import { clamp, near } from '../num.js';

export const RANK = Object.freeze({
  /** Ranks a side, a rank's width, and where the first begins. */
  count: 8, wide: 6.5, clear: 8,
  /** How high the first rank of the build's stair stands and how much higher each further one is; how high a rank sounds, the first and by how much more. */
  stair: Object.freeze([2.6, 2.7]), sing: Object.freeze([5, 1.5]),
  /** The most any of it stands over the land. */
  most: 27,
});
/** The bands' last levels: so many steps back, so far apart (seconds): a rank further ahead plays what sounded before. */
export const LAG = Object.freeze({ steps: 4, s: 0.11 });
const BANDS = RANK.count * 2;

/** A pose: how high the land stands, how far the build's stair is out, how loud the ranks sing, the light in the joints, the light of day, the figures. */
export const KEYS = Object.freeze(['high', 'stair', 'sing', 'glow', 'day', 'steps', 'gate', 'walls', 'fan', 'push']);
export const K = Object.freeze(Object.fromEntries(KEYS.map((name, i) => [name, i])));
const pose = (of) => Float64Array.from(KEYS, (name) => of[name] ?? 0);
export const PARTS = Object.freeze({
  quiet: pose({ high: 1, glow: 1, day: 1 }),
  groove: pose({ high: 1, sing: 0.3, glow: 1, day: 1, push: 1 }),
  build: pose({ high: 1, stair: 1, sing: 0.12, glow: 1.3, day: 0.5, push: 0.4 }),
  rest: pose({ high: 0.28, glow: 0.4, day: 0.62 }),
});
export const FIGURES = Object.freeze({
  ring: pose({ high: 1, sing: 1, glow: 1.6, day: 1.15, push: 1 }),
  steps: pose({ high: 1, sing: 0.55, glow: 1.25, day: 0.9, steps: 1, push: 0.6 }),
  gate: pose({ high: 1, sing: 0.6, glow: 1.25, day: 0.9, gate: 1, push: 0.6 }),
  walls: pose({ high: 1, sing: 0.7, glow: 1.25, day: 0.9, walls: 1, push: 0.6 }),
  fan: pose({ high: 1, sing: 0.45, glow: 1.25, day: 0.9, fan: 1, push: 0.6 }),
});

/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  ring: { tune: 1, dense: 0 }, // a clear tune over few drums: the ranks alone sing it
  steps: { climb: 1, tempo: 1 }, // a melody that rises, a quick song: up the steps
  gate: { kick: 1, bass: 1 }, // a heavy, bare kick: one gate after another
  walls: { hum: 1, bright: 0 }, // long, dark bass notes: high walls
  fan: { bright: 1, hats: 1 }, // bright and full of hats: many blades
});

/** The levels of `count` bands from low to high, a few bins of the analysis apart: quick to come, and gone in about `down` seconds. The high ones are weak, so they
 * count for more. */
export function createEar(count, down = 0.2) {
  const level = new Float32Array(count);
  return {
    level,
    step(dt, pulse) {
      const on = pulse.silent || !pulse.bins ? 0 : pulse.level;
      const [come, go] = [near(dt, 1 / 0.03), near(dt, 1 / down)];
      for (let i = 0; i < count; i++) {
        const at = Math.round(3 + i * 2.7);
        const v = clamp(((pulse.bins?.[at] ?? 0) * 0.6 + (pulse.bins?.[at + 1] ?? 0) * 0.4) * (0.8 + at * 0.016) * 1.25 - 0.12) * on;
        level[i] += (v - level[i]) * (v > level[i] ? come : go);
      }
    },
  };
}

/** What the organ plays: `{ pose, acts, stair, hop, bands, step(song, pulse) }`: `stair` how many of the build's ranks are out, `hop` the beats of the drop,
 * stepped, `bands` each rank's level now and `LAG.steps` - 1 times before, the lowest band last (it is the outermost rank). */
export function createPlay(seed) {
  const poses = createPoses({ seed, name: 'pipes', parts: PARTS, forms: FIGURES, calls: CALLS, first: 'ring', clocks: 4 });
  const { pose: now, acts } = poses;
  const bands = new Float32Array(BANDS * LAG.steps);
  const ear = createEar(BANDS, 0.16);
  const past = Array.from({ length: 48 }, () => ({ at: -99, level: new Float32Array(BANDS) }));
  const s = { newest: 0, clock: 0 };
  const self = { pose: now, acts, stair: 0, hop: 0, bands, step: null };
  // the stair's own count: out, where this beat began, where it ends, the beat; a rank stands ON the beat
  const run = (c, dt, song) => {
    const beat = Math.floor(song.pos);
    if (song.build <= 0) {
      c[0] = Math.max(0, c[0] - dt * 12);
      c[1] = c[0];
      c[2] = c[0];
    } else {
      if (beat !== c[3]) {
        c[1] = c[2];
        c[2] = Math.max(c[2], Math.min(BANDS, Math.ceil(BANDS * 1.1 * song.build)));
      }
      c[0] = c[1] + (c[2] - c[1]) * landing(song.pos - beat);
    }
    c[3] = beat;
  };
  self.step = (song, pulse) => {
    poses.step(song, run);
    now[K.day] *= 1 - 0.4 * song.breath;
    now[K.glow] *= 1 - 0.5 * song.breath;
    self.stair = acts.clock[0];
    self.hop = stepped(acts.beat, 0.5);
    if (song.held) return self;
    const dt = clamp(song.now - s.clock, 0, 0.1);
    s.clock = song.now;
    ear.step(dt, pulse);
    s.newest = (s.newest + 1) % past.length;
    past[s.newest].at = song.now;
    // (from the nearest rank, high, to the outermost, low)
    for (let i = 0; i < BANDS; i++) past[s.newest].level[i] = ear.level[BANDS - 1 - i];
    let k = 0;
    for (let lag = 0; lag < LAG.steps; lag++) {
      while (k < past.length - 1 && past[(s.newest - k + past.length) % past.length].at > song.now - lag * LAG.s) k++;
      const from = past[(s.newest - k + past.length) % past.length].level;
      for (let i = 0; i < BANDS; i++) bands[i * LAG.steps + lag] = from[i];
    }
    return self;
  };
  return self;
}

/** How far up what plays may stand at `d` across from the flight's line: for the flight's clearance. */
export function playedHigh(play, d) {
  if (!play) return 0;
  const p = play.pose;
  const most = Math.max(p[K.stair] * Math.min(1, play.stair / 4), p[K.steps], p[K.gate], p[K.walls], p[K.fan], 0.5 * p[K.sing]);
  return most * RANK.most * clamp((Math.abs(d) - RANK.clear + 0.5) / 6);
}
