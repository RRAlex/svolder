/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the arches play (./arches.js draws it, ./arches-plan.js lays the stones). Pure numbers: no three, no clock.
//
//   groove   a kick sets the lines and bridges swinging, to one side and then the other, and runs out over the water as a ring; the snare's
//            light walks on from arch to arch
//   build    the day goes, and on each beat more stones leave their place and hang in the air
//   breath   they stand
//   drop     they are back in their arches at the hit, the next arch ahead on each beat; then act by act the great arches are other
//            shapes: rings the flight goes through, tall pointed ones, suns of stone rays, one stair of stones that winds round the whole way
//   break    the fires burn low, and stones hang over still water
//
//   createPlay(seed)   `{ pose, acts, step(song), swing, hop, cell(i, to), flare(n, song, near) }`, rewritten in place. All of it is told for the song's own
//                      time: held it holds, run back it runs back
//     `swing`   how far the lines swing now; `hop` how many steps the shapes have gone round, `nod` the drop's beats, stepped: which way the rings stand
//     `cell`    for the cell `i` ahead of the camera (0 the nearest): how loose its stones hang and how much of each shape it is
//     `flare`   the light of the snares on the cell `n`: a hit's own arch is told by its number and the nearest cell ahead when it is first asked for
//
// The visit's own change (./forms.js) goes as far as the music's change is big: `cellForm`, `drops`.

import { createPoses, landing, stepped } from './act-row.js';
import { ARENA, NAVE, RUIN, SUNK } from './arches-plan.js';
import { clamp, smooth } from '../num.js';

/** What the place is at a moment. `loose` how many of its stones hang free; `fire` how strongly the fires burn, `day` how much of the day is there; `still` how flat
 * the water lies; `turn` how far the shapes go round on a beat; the shapes: `ring`, `spire`, `rays`, `stair`. */
export const POSE = Object.freeze(['loose', 'fire', 'day', 'still', 'turn', 'ring', 'spire', 'rays', 'stair']);
export const K = Object.freeze(Object.fromEntries(POSE.map((k, i) => [k, i])));
export const SHAPES = Object.freeze([K.ring, K.spire, K.rays, K.stair]);
const TODAY = Object.freeze({ loose: 0, fire: 1, day: 1, still: 0, turn: 0, ring: 0, spire: 0, rays: 0, stair: 0 });
const pose = (o) => Float64Array.from(POSE, (k) => ({ ...TODAY, ...o })[k]);
export const PARTS = Object.freeze({
  quiet: pose({}),
  groove: pose({ fire: 1.1 }),
  build: pose({ loose: 1, fire: 1.35, day: 0.32 }),
  rest: pose({ loose: 0.62, fire: 0.3, day: 0.55, still: 0.85 }),
});
export const FIGURES = Object.freeze({
  stand: pose({ fire: 2.2, day: 1.15 }),
  rings: pose({ fire: 1.7, day: 0.9, ring: 1, turn: 1 }),
  spires: pose({ fire: 2, day: 1, spire: 1 }),
  suns: pose({ fire: 1.8, day: 0.85, rays: 1, turn: 0.5 }),
  stair: pose({ fire: 1.6, day: 0.8, stair: 1, turn: 1.5 }),
});

/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  stand: { tune: 1, dense: 0 }, // a clear tune over few drums: they stand and burn
  rings: { dense: 1, tempo: 1 }, // many hits, and quick: rings that go round
  spires: { climb: 1, minor: 1 }, // a melody that rises, in minor: tall points
  suns: { bright: 1, hats: 1 }, // bright and full of hats: many rays
  stair: { bass: 1, kick: 1 }, // a heavy, bare kick: one great stair, a stone a step
});

export const PLAY = Object.freeze({
  /** How many cells ahead are back in their arches on the hit itself; each next one is a beat later. */
  first: 2,
  /** A kick's swing of the lines: units, turns a second, how long it lasts, seconds. */
  swing: Object.freeze({ far: 2.6, rate: 0.62, last: 1.5 }),
  /** The snares that still burn, how much brighter their arch is and how long, seconds; how many arches ahead the light walks before it begins again near by. */
  snares: 8,
  flare: 1.6,
  last: 1.33,
  walk: 5,
  /** Of a nave that becomes a ruin (or the other way) this share of the arches always goes; an arena that comes with a small change of the music stands this much
   * lower in its lake, units. */
  least: 0.4,
  low: 9,
});

export function createPlay(seed) {
  const poses = createPoses({ seed, name: 'arches', parts: PARTS, forms: FIGURES, calls: CALLS, first: 'stand', clocks: 2 });
  const { pose: now, acts } = poses;
  const lit = new Map(); // by a snare's number: the cell its light fell on
  const self = { pose: now, acts, swing: 0, hop: 0, nod: 0, hang: 0 };

  // how far the shapes have gone round, a step on each beat, and the beats it is summed up to
  const run = (clock) => {
    const at = stepped(acts.beat, 0.45);
    clock[0] += Math.max(0, at - clock[1]) * now[K.turn] * acts.way;
    clock[1] = at;
  };
  self.step = (song) => {
    poses.step(song, run);
    now[K.day] *= 1 - 0.3 * song.breath;
    // more of them on each beat, none between two
    if (song.build > 0 && acts.drop <= 0) now[K.loose] = clamp(now[K.loose] + 0.05 * (stepped(song.pos, 0.4) - song.pos) * smooth(song.build * 4));
    // (how many hung when the drop fell)
    self.hang = PARTS.build[K.loose] * smooth(acts.top * 1.12);
    [self.hop] = acts.clock;
    self.nod = stepped(acts.beat, 0.45);
    self.swing = 0;
    for (const { age, amp, n } of song.kicks) {
      if (age < 0 || age > 6 || n < 0) continue;
      self.swing += (n % 2 ? -1 : 1) * amp * PLAY.swing.far * Math.sin(age * PLAY.swing.rate * 2 * Math.PI) * Math.exp(-age / PLAY.swing.last);
    }
    self.swing *= song.level * (1 - song.breath);
    return self;
  };

  /** How the cell `i` ahead stands, `[loose, ring, spire, rays, stair]` into `to`. */
  self.cell = (i, to) => {
    const far = Math.max(i, 0);
    to[0] = now[K.loose];
    if (acts.drop > 0 && acts.from === null) {
      // back in their arches, the next one ahead on each beat
      const home = far < PLAY.first ? smooth(acts.age / 0.22) : landing((acts.beat - (far - PLAY.first + 1) + 0.7) / 0.7);
      to[0] = self.hang * (1 - home) * acts.drop + to[0] * (1 - acts.drop);
    }
    // a shape comes from the near to the far, all of it whole on the beat
    let late = 1;
    if (acts.drop > 0 && acts.from !== null && acts.go < 1) {
      const x = acts.go ** (1 / 2.6);
      const own = landing(clamp(x * 1.45 - 0.45 * clamp(far / 6)));
      late = own;
    }
    for (let k = 0; k < SHAPES.length; k++) {
      const at = SHAPES[k];
      if (late === 1) to[1 + k] = now[at];
      else to[1 + k] = (FIGURES[acts.from][at] * (1 - late) + FIGURES[acts.to][at] * late) * acts.drop * (acts.go > 0 ? 1 : 0) + (acts.go > 0 ? 0 : now[at]);
    }
    return to;
  };

  /** The light the snares left on the cell `n`: 0 none. `near(age)` the nearest cell ahead at a hit's own second. */
  self.flare = (n, song, near) => {
    let sum = 0;
    for (let k = 0; k < Math.min(PLAY.snares, song.snares.length); k++) {
      const hit = song.snares[k];
      if (hit.n < 0 || hit.age < 0 || hit.age > 8) continue;
      if (!lit.has(hit.n)) lit.set(hit.n, near - (hit.n % PLAY.walk));
      if (lit.get(hit.n) === n) sum += PLAY.flare * hit.amp * Math.exp(-hit.age / PLAY.last);
    }
    if (lit.size > 64) for (const key of lit.keys()) { if (lit.size <= 32) break; lit.delete(key); }
    return Math.min(sum, 2.4);
  };
  return self;
}

// ------------------------------------------------------------------ how far a visit's own change goes
const isPair = (P, a, b) => P.pair.includes(a) && P.pair.includes(b);
/** The way the cell `n` has gone to the second form, for the visit's way `form` and how big the change of the music is, `far`: between a nave and a ruin a small change
 * takes only some of the arches. `own` the cell's number, 0 to 1. */
export function cellForm(P, own, form, far) {
  if (!isPair(P, NAVE, RUIN) || own < PLAY.least) return form;
  // (how far is known from half of the way on)
  return own < far ? clamp(form * 2 - 1) : 0;
}
/** How much of what the ground does goes along: of a ruin's wild banks and of the water's rise. */
export const groundForm = (P, form, far) => (isPair(P, NAVE, RUIN) ? form * far : form);
/** What is not gone of the water's rise and of an arena's height, units, at the visit's way `form`: `[all stones, an arena's walls and wheel]`. */
export function held(P, form, far, to = [0, 0]) {
  const rest = (1 - far) * form;
  to[0] = P.pair.includes(SUNK) ? rest * P.sink * (P.pair[1] === SUNK ? 1 : -1) : 0;
  to[1] = P.pair[1] === ARENA && !P.pair.includes(SUNK) ? -PLAY.low * rest : 0;
  return to;
}
