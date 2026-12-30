/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The acts of a drawn place in a drop, and the clocks a place keeps of its own. No three, no DOM, no wall clock.
//
// A drop is a row of acts: the first begins on the drop's own hit, and as long after as the score says (`figureAt`: 4 beats in a loud part, 8 in a
// calm one) the next one is whole ON the beat. Which act it is the song decides (./figures.js) as it is first asked for, and it is kept with the drop's number and its own, so time that is
// held or runs back (score.js) holds the acts and takes them back; a scene that begins in the middle of a drop joins in.
//
//   createActs({ seed, name, calls, first, clocks })   `calls` the acts with the music that calls for each (./figures.js), `first` the one of the hit (it comes again
//                                                later); `clocks` how many numbers the place sums up itself
//     step(song, run)   `run(clock, dt, song)` adds to the place's numbers, only while time runs. Rewritten in place:
//       `drop`      how much of a drop is played, 0 to 1: all of it from its hit, let go slowly when it is over
//       `from`, `to`, `go`   the acts it is between: `to` has come `go` of the way, 1 on its beat, a little past it just after, then 1. `from`
//                   null: what the place was before the hit
//       `no`, `way`   the number of `to` in its drop, and the side of that drop, -1 or 1: one for all its acts, as two of them are there at once
//       `beat`      beats since the drop's hit; `into`, `len` the beats into the figure that is on and its length; `since` the seconds since `to` was whole (0 while it comes)
//       `on`        the act that was whole last, `stood` for how many seconds, `first` whether that is the one of the hit
//       `age`       the age of the played drop's hit, seconds
//       `clock`     the place's numbers at the song's time
//   createPoses({ seed, name, parts, forms, calls, first, clocks })   a place that is one row of numbers at a moment, its pose: `parts` its poses in the parts of
//                         the song `{ quiet, groove, build, rest }`, `forms` those of its acts, `calls` the music that calls for each
//     step(song, run, coming)   moves `pose` on; `coming(act, acts, was)` may change the act's own pose first (`was` what the place is without one)
//   flown(acts, push, speed)   a `run` for a swarm (./swarm.js): `clock[0]` the way it has flown, `speed()` a second and `push` times as much more right after a
//                         kick of a drop, `clock[1]` how long a break has gone on
//   blend(out, a, b, k)   `out` = `a` to `b` by `k`, number for number
//   landing(x)            0 to 1, slow at first and fastest at its end: a move that ends on the beat
//   stepped(beat, way)    the whole beats of `beat`, each step taken in the last `way` of a beat: a count that goes on by moves that end on the beat

import { createChooser } from './figures.js';
import { SCORE, figureAt } from './score.js';
import { clamp } from '../num.js';

export const ACTS = Object.freeze({
  /** The last beats before a turn in which the next act comes (Calm takes twice as long); how far past its mark it goes, how fast that swings
   * (radians a second) and dies (seconds). */
  way: 1,
  over: 0.09,
  swing: 15,
  settle: 0.13,
  /** The first act stands so many seconds after the hit, and goes so far past its mark. */
  burst: 0.3,
  burstOver: 0.16,
  /** A drop that is over lets go in about so many seconds; with less than this left of it no act follows the last one. */
  letGo: 0.9,
  gone: 0.05,
  /** A drop the director has not called one is played when a build this far on came before it. */
  built: SCORE.built,
  /** How much further on than it is heard a build is shown. */
  climb: 1.12,
});

const ROWS = 480;
const FIXED = 4;
const [NOW, TAKEN, DROP, TOP] = [0, 1, 2, 3];

export const landing = (x) => clamp(x) ** 2.6;

export function blend(out, a, b, k) {
  for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * k;
  return out;
}

export const stepped = (beat, way = 0.6) => Math.floor(beat) + landing((beat - Math.floor(beat) - 1 + way) / way);

export const flown = (acts, push, speed) => (clock, dt, song) => {
  const [kick] = song.kicks;
  const more = kick.age >= 0 && kick.age < 1 ? acts.drop * kick.amp * push * Math.exp(-kick.age * 7) : 0;
  clock[0] += dt * speed() * (1 + more) * (song.quiet ? 0.5 : 1);
  clock[1] = song.rest > 0.02 ? clock[1] + dt : 0;
};

export function createPoses({ seed, name, parts, forms, calls, first, clocks = 0, turn = SCORE.turn }) {
  const acts = createActs({ seed, name, calls, first, clocks, turn });
  const pose = Float64Array.from(parts.quiet);
  const was = Float64Array.from(pose);
  const act = Float64Array.from(pose);
  const self = { pose, acts };
  self.step = (song, run = null, coming = null) => {
    acts.step(song, run);
    const calm = song.level < 1 ? 0.5 : 1;
    blend(was, parts.quiet, parts.groove, song.beat * song.level);
    // (few songs' builds are heard to their very end)
    const build = Math.min(1, song.build * ACTS.climb);
    blend(was, was, parts.build, build * (0.35 + 0.65 * build * (3 - 2 * build)) * calm);
    blend(was, was, parts.rest, song.rest * song.rest * (3 - 2 * song.rest));
    if (acts.drop > 0) {
      blend(act, acts.from === null ? was : forms[acts.from], forms[acts.to], acts.go);
      coming?.(act, acts, was);
      // Calm goes half as far
      if (calm < 1) blend(act, was, act, calm);
      blend(pose, was, act, acts.drop);
    } else pose.set(was);
    return self;
  };
  return self;
}

export function createActs({ seed = 0, name = '', calls, first = Object.keys(calls)[0], clocks = 0, turn: every = SCORE.turn }) {
  const N = FIXED + clocks;
  const live = new Float64Array(N);
  const told = new Float64Array(N);
  const log = new Float64Array(ROWS * N);
  const ring = { head: 0, size: 0 };
  const s = { run: null, last: null };
  const mine = live.subarray(FIXED);
  const self = { drop: 0, from: null, to: first, go: 0, no: 0, way: 1, beat: 0, into: 0, len: every, since: 0, age: 99, on: first, stood: 99, first: true, top: 0, clock: told.subarray(FIXED) };
  const rest = () => {
    self.from = null;
    self.to = first;
    self.on = first;
    self.go = 0;
    self.no = 0;
    self.way = 1;
    self.beat = 0;
    self.into = 0;
    self.len = every;
    self.since = 0;
    self.age = 99;
    self.stood = 99;
    self.first = true;
  };

  const chooser = createChooser({ name, seed, calls, first });

  self.reset = () => {
    live.fill(0);
    told.fill(0);
    ring.head = 0;
    ring.size = 0;
    s.last = null;
    chooser.reset();
    self.drop = 0;
    self.top = 0;
    rest();
  };

  /** The numbers as they were at the song's time `now`. */
  function recall(now) {
    let newer = -1;
    for (let k = 0; k < ring.size; k++) {
      const at = ((ring.head - 1 - k + ROWS) % ROWS) * N;
      if (log[at + NOW] <= now || k === ring.size - 1) {
        const span = newer < 0 ? 0 : log[newer + NOW] - log[at + NOW];
        const f = span > 0 ? clamp((now - log[at + NOW]) / span) : 0;
        for (let i = 0; i < N; i++) told[i] = f > 0 && i !== TAKEN ? log[at + i] + (log[newer + i] - log[at + i]) * f : log[at + i];
        return;
      }
      newer = at;
    }
  }

  function tell(Q) {
    const no = told[TAKEN];
    self.drop = told[DROP];
    self.top = told[TOP];
    if (no === 0) { rest(); return; }
    const calm = Q.level < 1;
    // (from the score's own drop while it is still the one that is played)
    const beat = Math.max(0, Q.pos - Q.drop.pos);
    const on = figureAt(Q, beat, calm, every);
    const i = on.n;
    const into = on.b;
    const turn = on.len;
    self.into = into;
    self.len = turn;
    const lead = Math.min(turn, ACTS.way * (calm ? 2 : 1) * (Q.bps > 2.6 ? 1.5 : 1));
    self.beat = beat;
    self.age = Q.drop.age;
    self.first = i === 0;
    self.stood = i === 0 ? self.age : into / Q.bps;
    if (self.drop < ACTS.gone) return;
    self.on = chooser.of(Q, no, i).name;
    if (into > turn - lead) {
      self.from = self.on;
      self.no = i + 1;
      self.go = landing((into - turn + lead) / lead);
      self.since = 0;
    } else {
      self.from = i > 0 ? chooser.of(Q, no, i - 1).name : null;
      self.no = i;
      self.since = into / Q.bps;
      const over = calm ? 0 : 1;
      if (i > 0) self.go = 1 + over * ACTS.over * Math.sin(self.since * ACTS.swing) * Math.exp(-self.since / ACTS.settle);
      else {
        const t = self.age / (ACTS.burst * (calm ? 3 : 1));
        self.go = t < 1 ? 1 - (1 - t) ** 3 : 1;
        self.go += over * ACTS.burstOver * Math.sin(Math.min(t, 4) * Math.PI * 0.8) * Math.exp(-t * 0.8);
      }
    }
    const to = chooser.of(Q, no, self.no);
    self.to = to.name;
    self.way = to.way;
  }

  self.step = (Q, run = null) => {
    if (Q.run !== s.run) { self.reset(); s.run = Q.run; }
    if (Q.held) {
      recall(Q.now);
      tell(Q);
      return self;
    }
    const dt = s.last === null ? 0 : clamp(Q.now - s.last, 0, 0.1);
    s.last = Q.now;
    live[NOW] = Q.now;
    const { drop } = Q;
    if (drop.on && drop.no !== live[TAKEN] && (drop.sure || Q.build > ACTS.built)) { live[TAKEN] = drop.no; live[TOP] = Q.build; }
    const on = drop.on && drop.no === live[TAKEN] && !Q.quiet;
    live[DROP] = on ? 1 : live[DROP] * Math.exp(-dt / ACTS.letGo);
    if (live[DROP] < 1e-3) live[DROP] = 0;
    told.set(live);
    tell(Q);
    run?.(mine, dt, Q);
    told.set(live);
    // (two steps at one time are one row)
    const newest = ((ring.head - 1 + ROWS) % ROWS) * N;
    if (ring.size > 0 && log[newest + NOW] >= Q.now) ring.head = (ring.head - 1 + ROWS) % ROWS;
    else ring.size = Math.min(ROWS, ring.size + 1);
    log.set(live, ring.head * N);
    ring.head = (ring.head + 1) % ROWS;
    return self;
  };
  self.reset();
  return self;
}
