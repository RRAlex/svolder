/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How a song builds its scene. It begins as it is, with nothing held back; then every new part of it puts one thing on top, and that stays. A drop that falls while nothing is on
// top yet brings the first one with it. Each thing plays one voice of the music that nothing else on top plays. When there are as many as a picture carries, the next part gives one
// of them its next form instead.
//
//   VOICES   the things, each with what it plays (a measure of ./arc-parts.js) and the music that calls it:
//     waves    the kick: light that runs over whatever the ground is made of, a pattern in its wake
//     rows     the snare: bodies that stand on both sides of the way, each pair answering the one before
//     sparks   the hats: a field of small lights on every surface, others with each hat
//     bows     the bass: great bows behind the centre, as many alight as there is bass
//     tune     the melody: a line in the sky that draws it
//     moons    the bar: companions of the centre piece that step round it
//   Which comes is what the new part brought (what of its voices rose), then the song's mood; the seed only breaks ties. A part heard before adds nothing: its own
//   thing steps to the front, at once. Where the player tells how long the song is, everything is there by `ARC.by` of it, so a short song adds faster and a page
//   opened in the middle, or whose player jumps on, begins with as much as belongs there; a stream goes by the parts alone. Another scene keeps the count and which voices play, and draws them its own way.
//
//   createArc()   `step({ dt, parts, score, seed, at, length, count })` (`at` and `length` the player's place and the song's length in seconds, or null; `count` how many things
//                 were there at this place the last time the song was heard, or null, ./arc-known.js), and then
//     `things`   `[{ voice, step, came, key, front }]` in the order they came: `step` its form counted from 0, `came` the beat it (or its form) came on, `front` whether the
//                part that plays is the one that brought it
//     `unison`   0 to 1: how far all of them play as one (a drop's first beats, twice as long at the biggest drop yet); `answer` after that, 0 to 1: they take turns beat by beat
//     `added`    the thing that came in this step, or null
//     `reset()`

import { fitOf } from './forms.js';
import { clamp } from '../num.js';

export const ARC = Object.freeze({
  /** The things a picture carries before one of them changes instead. */
  full: 5,
  /** The share of a song by which all have come. */
  by: 0.62,
  /** The most that come with one part, where a short song leaves no time for one by one. */
  atOnce: 2,
  /** A song in which nothing new has come for so many beats: the next phrase counts as a part; half as many when it is two
   * things behind its length, a third when three, twice as many when it is ahead. */
  long: 96,
  phrase: 16,
  /** In a stream a part that comes back adds after so many parts that added nothing. */
  idle: 2,
  /** A place in the song so many seconds from the last one told is a jump. */
  jump: 6,
  /** The beats all play as one on a drop, and on the biggest yet; then the beats they answer each other. */
  unison: Object.freeze([4, 8]),
  answer: 16,
  /** A drop is the biggest yet when it is this near to the loudest one before it. */
  big: 0.97,
  /** What weighs how much in the choice: what rose with the part, how much of it there is, the mood, the seed; and each form a thing has had already. */
  weigh: Object.freeze({ rise: 1, there: 0.35, mood: 0.7, seed: 0.06, had: 0.5 }),
});

const voice = (plays, by) => Object.freeze({ plays, by: Object.freeze(by) });
export const VOICES = Object.freeze({
  waves: voice('kick', { bass: 1, dense: 0.8, tune: 0.2 }),
  rows: voice('snare', { tempo: 0.75, loud: 0.9, minor: 1 }),
  sparks: voice('hats', { bright: 1, dense: 1, bass: 0.3 }),
  bows: voice('bass', { hum: 1, bass: 0.9, bright: 0.2 }),
  tune: voice('tune', { tune: 1, dense: 0.2, hum: 0.6 }),
  moons: voice('loud', { minor: 0, tempo: 0.3, loud: 0.5 }),
});
export const NAMES = Object.freeze(Object.keys(VOICES));

/** A number in [0, 1) of the seed's for the voice `i` and the choice `n`. */
const tie = (seed, i, n) => { const x = Math.sin(seed * 12.9898 + i * 78.233 + n * 37.719) * 43758.5453; return x - Math.floor(x); };

export function createArc() {
  const out = { things: [], unison: 0, answer: 0, added: null };
  const s = {};
  function reset() {
    out.things.length = 0;
    Object.assign(out, { unison: 0, answer: 0, added: null });
    Object.assign(s, { songs: null, no: 0, last: 0, idle: 0, n: 0, begun: false, heard: 0, fell: 0, dropAt: -1e9, loud: 0, best: 0, big: false, pos: null, from: null, at: null });
  }
  reset();

  /** Which voice a part that brought `rise` calls: one that is not there yet, or, when the picture is full, one that is and changes. */
  function choose(parts, mood, seed) {
    const full = out.things.length >= ARC.full;
    let best = null;
    let most = -Infinity;
    NAMES.forEach((name, i) => {
      const there = out.things.find((x) => x.voice === name);
      if (full ? !there : there) return;
      const { plays, by } = VOICES[name];
      const w = ARC.weigh;
      const v = w.rise * clamp(parts.rise[plays] ?? 0) + w.there * (parts.voices[plays] ?? 0) + w.mood * fitOf(by, mood) + w.seed * tie(seed, i, s.n) - (there ? w.had * there.step + (there === out.added ? 9 : 0) : 0);
      if (v > most) { most = v; best = name; }
    });
    return best;
  }

  function add(parts, score, seed, pos) {
    const name = choose(parts, score.heard, seed);
    if (!name) return;
    s.n++;
    const there = out.things.find((x) => x.voice === name);
    if (there) Object.assign(there, { step: there.step + 1, came: pos, key: parts.key });
    else out.things.push({ voice: name, step: 0, came: pos, key: parts.key, front: true });
    out.added = there ?? out.things[out.things.length - 1];
  }

  function step({ parts, score, seed = 0, at = null, length = null, count = null }) {
    out.added = null;
    if (s.songs !== score.songs) { reset(); s.songs = score.songs; }
    const pos = score.pos;
    if (score.slip) { s.last += score.slip; s.dropAt += score.slip; for (const x of out.things) x.came += score.slip; }
    // where in the song the page was opened, or where its player jumped to (a page that was away comes back at another place too)
    if (at !== null) {
      if (s.from === null || Math.abs(at - s.at) > ARC.jump) { s.from = at; s.begun = false; }
      s.at = at;
    }
    const place = at !== null && length > 30 ? clamp(at / length) : null;
    const wanted = place === null ? null : Math.floor((place / ARC.by) * ARC.full + 0.35);
    if (score.beat > 0.3 || parts.no) s.heard = Math.max(s.heard, parts.no);
    // a page opened in the middle of a song has what that place would have
    if (!s.begun && parts.no) {
      s.begun = true;
      s.no = parts.no;
      s.last = pos;
      if (place !== null && s.from > 25) while (out.things.length < Math.min(count ?? wanted, ARC.full)) add(parts, score, seed, pos - 64);
      out.added = null;
    } else if (parts.began && parts.no !== s.no) {
      s.no = parts.no;
      const behind = wanted === null ? 0 : wanted - s.n;
      let n = parts.back ? (wanted === null ? (++s.idle > ARC.idle ? 1 : 0) : behind > 0 ? 1 : 0) : 1 + (behind > 1 ? 1 : 0);
      if (n) { s.idle = 0; s.last = pos; }
      for (n = Math.min(n, ARC.atOnce); n > 0; n--) add(parts, score, seed, pos);
    } else if (s.begun && pos - s.last >= ARC.long / (wanted === null ? 1 : clamp(wanted - s.n, 0.5, 3)) && Math.floor(pos / ARC.phrase) !== Math.floor((s.pos ?? pos) / ARC.phrase) && score.beat > 0.5) {
      s.last = pos;
      add(parts, score, seed, pos);
    }
    // a drop: all as one, and then in turns; one that falls while nothing is on top brings the first thing with it
    if (score.fell.on && score.fell.no !== s.fell) {
      s.fell = score.fell.no; s.dropAt = pos; s.loud = 0; s.big = false;
      if (!out.things.length) { s.last = pos; add(parts, score, seed, pos); }
    }
    for (const x of out.things) x.front = x.key === parts.key;

    const since = pos - s.dropAt;
    if (since >= 0 && since < 2.5) {
      s.loud = Math.max(s.loud, parts.voices.loud);
      if (since > 1.5 && !s.big && s.loud >= s.best * ARC.big) { s.big = true; s.best = Math.max(s.best, s.loud); }
    }
    const one = ARC.unison[s.big ? 1 : 0];
    const on = score.fell.on && since >= 0 && !score.quiet;
    out.unison = on && since < one ? 1 : 0;
    out.answer = on && since >= one && since < one + ARC.answer ? 1 : 0;
    s.pos = pos;
    return out;
  }
  return Object.assign(out, { step, reset });
}
