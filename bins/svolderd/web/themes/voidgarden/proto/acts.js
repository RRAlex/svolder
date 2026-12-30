/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a drawn place that plays the song in strokes needs, whatever it draws: which part it plays, the strokes of the coming beats, a
// drop's figures (./figures.js picks them by the song), and a memory. The song is ./score.js's; ./lute-play.js, ./cave-play.js and ./stairs-play.js are the places.
//
// A stroke is a moment and what happens on it. The strokes are planned a little ahead, so that a move can end on them, and are kept with
// their times; the numbers that need a memory are kept in a log. A step reads both at the song's own time: held time holds the place,
// time that runs back takes it back.
//
//   createActs({ seed, name, calls, turn, numbers, beat, change, remember })   `{ now, strokes, mode, figure, on, step(song), put, follow, figureIn(n), reset() }`
//     `calls`     a drop's figures with the music that calls for each (./figures.js); `turn` the beats each stays where the song does not say (score.js `figureAt`), twice as long in Calm
//     `numbers`   what the log keeps of the place's own, as they are at rest
//     `beat(song, at, mode, n, b, figure)`   called once for every beat `at` of a build or a drop, `AHEAD` beats before it: puts its strokes.
//                 In a drop `n` is the figure's number, 0 the drop's own hit, `b` the beat in it and `figure` its name (null for the first)
//     `change(mode, was, song)`   the part changes; `live` are the numbers as they are kept, for it to write
//     `remember(live, song, dt, mode, n, b, was, len)`   the log's next entry: `live` the numbers, the last ones in it, `len` the figure's beats
//     `now`       the place's numbers at the song's time; `on` how much of all this is played, 0 to 1; `mode` one of `MODES`; `figure` a name or null, `way` its side
//     `strokes`   `{ at, pos, amp, what, how, side, mark }`: the second, the beat (NaN: a hit that was heard), the strength, and what the place wants to know
//   `put(song, pos, amp, what, how, side)`   a stroke on the beat `pos`
//   `follow(song, hits, kind, much, what, how, side)`   the new hits of `hits` as strokes, those expected too: they move with their hit until it is heard;
//               `kind` 0 or 1: whose hits these are; without a `side` they take the sides 0 and 1 in turn

import { createChooser } from './figures.js';
import { SCORE, figureAt as turnsAt } from './score.js';
import { clamp } from '../num.js';

export const MODES = Object.freeze(['free', 'groove', 'build', 'drop', 'break']);
export const [FREE, GROOVE, BUILD, DROP, BREAK] = MODES.keys();
/** Strokes are planned so many beats ahead. */
export const AHEAD = 1.3;
export const LONG_AGO = 99;

/** Strokes of one beat of a build that has come so far: one, then two, then four. */
export const partsOf = (build) => (build < 0.5 ? 1 : build < 0.8 ? 2 : 4);

const STROKES = 64;
const LOG = 480;
const [NOW, ON, MODE, FIGURE, WAY] = [0, 1, 2, 3, 4];
const OWN = 5;

/** `live[at]` goes to `aim` over about `tau` seconds. */
export function ease(live, at, aim, dt, tau) {
  live[at] += (aim - live[at]) * (1 - Math.exp(-dt / tau));
}

export function createActs({ seed = 0, name = '', calls, turn = SCORE.turn, numbers = [], beat, change = null, remember }) {
  const size = OWN + numbers.length;
  const figures = Object.keys(calls);
  const chooser = createChooser({ name, seed, calls });
  const strokes = Array.from({ length: STROKES }, () => ({ at: 0, pos: NaN, amp: 0, what: null, how: 0, side: 0, hits: null, n: -1, much: 1, mark: NaN }));
  const log = new Float64Array(LOG * size);
  const ring = { head: 0, size: 0 };
  const live = new Float64Array(size);
  const own = live.subarray(OWN);
  const now = new Float64Array(size);
  const s = {};
  const self = { now: now.subarray(OWN), live: own, strokes, mode: 'free', figure: null, way: 1, on: 0 };
  let begun = 0;
  let heard = null; // the song

  const turnOf = (song, x) => turnsAt(song, x, song.level < 1, turn);

  /** The name of the figure `n` of the drop that is on; null for its own first beats. */
  self.figureIn = (n) => (n > 0 ? chooser.of(heard, s.drop, n).name : null);
  /** The side that begins in the figure `n` of the drop on show, -1 the left or the low, 1 the right or the high (./figures.js `sideOf`). */
  self.wayIn = (n) => (n > 0 ? chooser.of(heard, s.drop, n).way : 1);

  self.reset = () => {
    Object.assign(s, { mode: FREE, beat: null, last: null, run: null, kick: -1, snare: -1, drop: 0 });
    chooser.reset();
    for (const k of strokes) Object.assign(k, { at: -LONG_AGO, pos: NaN, amp: 0, what: null, how: 0, side: 0, hits: null, n: -1, much: 1, mark: NaN });
    begun = 0;
    ring.head = 0;
    ring.size = 0;
    live.fill(0);
    live[FIGURE] = -1;
    own.set(numbers);
    tell(live, 0);
  };

  function push(at, pos, amp, what, how, side) {
    const k = strokes[begun % STROKES];
    begun++;
    k.at = at;
    k.pos = pos;
    k.amp = amp;
    k.what = what;
    k.how = how;
    k.side = side;
    k.hits = null;
    k.n = -1;
    k.much = 1;
    k.mark = NaN;
    return k;
  }

  function put(song, pos, amp, what = null, how = 0, side = 0) {
    // (the drop's own hit is where it was heard, not where the count has it)
    const at = pos === song.drop.pos && song.drop.on ? song.drop.at : song.now + (pos - song.pos) / song.bps;
    return push(at, pos, amp * song.level, what, how, side);
  }
  self.put = put;

  function follow(song, hits, kind, much, what = null, how = 0, side = null) {
    const key = kind ? 'snare' : 'kick';
    const seen = s[key];
    for (let i = 3; i >= 0; i--) {
      const h = hits[i];
      if (h.n <= seen || h.age > 0.3) continue;
      const k = push(h.at, NaN, much * song.strength(h), what, how, side ?? h.n % 2);
      k.hits = hits;
      k.n = h.n;
      k.much = much;
      s[key] = Math.max(s[key], h.n);
    }
  }
  self.follow = follow;

  function modeOf(song) {
    if (song.quiet) return FREE;
    if (song.drop.on && (song.drop.sure || s.mode === BUILD || s.mode === DROP)) return DROP;
    if (song.rest > 0.5) return BREAK;
    if (song.part === 'build' && song.build > 0.1) return BUILD;
    return song.beat > 0.35 ? GROOVE : FREE;
  }

  /** What was planned goes along with the beat, a hit that was expected with its own. */
  function move(song) {
    const t = song.now;
    const pos = song.pos;
    const bps = song.bps;
    if (s.beat !== null) s.beat += song.slip;
    for (const k of strokes) {
      if (k.pos === k.pos) {
        k.pos += song.slip;
        if (k.at > t) k.at = t + (k.pos - pos) / bps;
      } else if (k.hits !== null) {
        let found = false;
        for (let i = 0; i < 4 && !found; i++) { const h = k.hits[i]; if (h.n === k.n) { found = true; k.at = h.at; k.amp = k.much * song.strength(h); } }
        if (!found || t - k.at > 0.3) k.hits = null;
      }
    }
  }

  function plan(song, dt) {
    const t = song.now;
    const pos = song.pos;
    const drop = song.drop;
    move(song);
    const was = s.mode;
    s.mode = modeOf(song);
    if (s.mode !== was) {
      // (a drop takes the place of all that was planned, the strokes a held breath kept silent too)
      for (const k of strokes) if (k.pos === k.pos && (k.at > t || s.mode === DROP)) { k.at = -LONG_AGO; k.pos = NaN; k.amp = 0; k.what = null; }
      s.beat = null;
      change?.(s.mode, was, song);
    }
    if (s.mode !== GROOVE) { s.kick = song.kicks[0].n; s.snare = song.snares[0].n; }
    if (s.mode === DROP && drop.no !== s.drop) { s.drop = drop.no; s.beat = null; }
    if (s.mode === BUILD || s.mode === DROP) {
      // (a drop that is known late begins where it is)
      s.beat ??= s.mode === DROP && pos - drop.pos < 0.5 ? drop.pos : Math.ceil(pos);
      while (s.beat - pos < AHEAD) {
        if (s.mode === BUILD) beat(song, s.beat, BUILD, 0, 0, null);
        else {
          const next = turnOf(song, s.beat - drop.pos);
          const n = next.n;
          beat(song, s.beat, DROP, n, next.b, self.figureIn(n));
        }
        s.beat++;
      }
    }
    const since = pos - drop.pos;
    const on = turnOf(song, Math.max(0, since));
    const n = s.mode === DROP ? on.n : 0;
    live[NOW] = t;
    live[MODE] = s.mode;
    const kept = n > 0 ? chooser.of(song, s.drop, n) : null;
    live[FIGURE] = kept?.i ?? -1;
    live[WAY] = kept?.way ?? 1;
    ease(live, ON, s.mode === FREE ? 0 : 1, dt, s.mode === DROP && since < 1 ? 0.01 : 0.35);
    remember(own, song, dt, s.mode, n, s.mode === DROP ? on.b : 0, was, on.len);
  }

  function tell(from, a) {
    for (let i = 0; i < size; i++) now[i] = from[a + i];
    self.on = now[ON];
    self.mode = MODES[now[MODE]];
    self.figure = now[FIGURE] < 0 ? null : figures[now[FIGURE]];
    self.way = now[WAY];
  }

  function step(song) {
    if (song.run !== s.run) { self.reset(); s.run = song.run; }
    heard = song;
    if (!song.held) {
      const dt = s.last === null ? 0 : clamp(song.now - s.last, 0, 0.1);
      s.last = song.now;
      plan(song, dt);
      log.set(live, ring.head * size);
      ring.head = (ring.head + 1) % LOG;
      ring.size = Math.min(LOG, ring.size + 1);
      tell(live, 0);
    } else if (ring.size) {
      let a = 0;
      for (let k = 0; k < ring.size; k++) {
        a = ((ring.head - 1 - k + LOG) % LOG) * size;
        if (log[a] <= song.now) break;
      }
      tell(log, a);
    }
    return self;
  }
  self.step = step;
  self.reset();
  return self;
}
