/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Which figure of a drop comes next in a drawn place: the song picks it. Every figure names the music that calls for it, as the forms of a place do
// (./forms.js `by`), and the one that fits the last beats best comes. What was not shown for long gets more likely, so a song that goes on as it began
// walks through all of them, and none of the last two comes again at once (in a place with few figures the last one). The seed only parts those that fit nearly alike. No three, no DOM, no wall clock.
//
//   calls: { peaks: { bright: 1, hats: 1 }, tube: { hum: 1, bright: 0 } }
//
//   HEARD              what a figure may ask for, 0 to 1 each: the measures of ./mood.js over the last beats (score.js `lately`) as places among real songs
//                      (0.5 the middle one), and
//     `kick`   who leads the drums: 0 the snare, 1 the kick alone, 0.5 both or none        `hats`   how many hats fall: 0 none, 1 two a beat and more
//     `climb`  the melody: 0 it falls, 1 it rises, 0.5 it stands or none is clear          `more`   0 softer than when the last figure was chosen, 1 louder
//   CHOICE             the numbers
//   hear(song, seed, out)     writes them into `out`, in the order of `HEARD` (`song`: ./score.js; `seed` for what nobody has heard yet)
//   sideOf(song, seed, tie)   which side begins, -1 the left or the low, 1 the right or the high: the side that was louder in the last beats, else the low where the
//                      bass is more than the song is bright, the high the other way round, else `tie`
//   createChooser({ name, seed, calls, first })   `first` the figure of a drop's own hit, its number 0 (none: the first figure is number 1)
//     of(song, no, n)  the figure `n` of the drop `no`: `{ name, i, way }`, `i` its number in `calls`, `way` the drop's side (`sideOf`). It is chosen when it is first
//                      asked for and kept, so held time and time that runs back find it again
//     next(song)       the one that comes now, where nobody counts them
//     reset()          forgets what was chosen

import { hashStr, mulberry } from '../rng.js';
import { MEASURES, MIDDLE, amongSongs, moodFor } from './mood.js';
import { clamp } from '../num.js';

export const CHOICE = Object.freeze({
  /** A figure that was not shown for as many figures as the place has counts for so much more than one that fits as well; at most for so many such rounds. */
  wait: 0.5,
  rounds: 3,
  /** With so many figures or fewer only the last one is ruled out. */
  few: 4,
  /** Two that fit within this are parted by the seed. */
  alike: 0.015,
  /** The beats the drums are counted over, never from before the drop's hit, but these at least. */
  beats: 8,
  least: 2,
  /** The hats a beat that are many; the kick's share of kicks and snares where the snare leads and where the kick does. */
  hats: 2,
  kick: Object.freeze([0.35, 0.85]),
  /** The melody now and so many beats ago, evened out over `wide` beats, and the way it goes that is a whole climb (the line's own height is 1). */
  climb: Object.freeze({ now: 0.5, then: 3, wide: 0.5, far: 0.12 }),
  /** How much louder is a half of `more`. */
  more: 0.25,
  /** A side is louder from this share of both on; bass and brightness differ from this on. */
  side: 0.04,
  lean: 0.12,
  /** The choices kept: some drops of them. */
  kept: 64,
});
export const HEARD = Object.freeze([...MEASURES, 'kick', 'hats', 'climb', 'more']);
const [KICK, HATS, CLIMB, MORE] = ['kick', 'hats', 'climb', 'more'].map((name) => HEARD.indexOf(name));
const [BASS, BRIGHT, LOUD] = ['bass', 'bright', 'loud'].map((name) => HEARD.indexOf(name));

const mine = { ...MIDDLE };
const placed = { ...MIDDLE };
const drums = { n: 0, amp: 0, beats: 0 };
/** The hits of `hits` in the last `beats` beats: how many, how strong together, and the beats they were counted over (a list has no more than its last ones). */
function count(hits, beats, bps) {
  drums.n = 0;
  drums.amp = 0;
  drums.beats = beats;
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    if (h.n < 0 || h.known === false || h.age < 0) continue;
    if (h.age * bps > beats) break;
    drums.n++;
    drums.amp += h.amp;
    if (i === hits.length - 1) drums.beats = Math.max(h.age * bps, 1e-3);
  }
  return drums;
}

export function hear(song, seed, out) {
  const m = amongSongs(moodFor(mine, song.lately, seed), placed);
  for (let i = 0; i < MEASURES.length; i++) out[i] = m[MEASURES[i]];
  const beats = clamp(song.pos - song.drop.pos, CHOICE.least, CHOICE.beats);
  const kicks = count(song.kicks, beats, song.bps).amp;
  const both = kicks + count(song.snares, beats, song.bps).amp;
  out[KICK] = both > 0 ? clamp((kicks / both - CHOICE.kick[0]) / (CHOICE.kick[1] - CHOICE.kick[0])) : 0.5;
  const hats = count(song.hats, beats, song.bps);
  out[HATS] = clamp(hats.n / hats.beats / CHOICE.hats);
  const { now, then, wide, far } = CHOICE.climb;
  const { y, k } = song.tune.at(now, wide);
  const was = song.tune.at(then, wide); // (the same object, rewritten)
  out[CLIMB] = 0.5 + 0.5 * clamp((y - was.y) / far, -1, 1) * Math.min(1, 2 * Math.min(k, was.k));
  out[MORE] = 0.5;
  return out;
}

const heard = new Float64Array(HEARD.length);
function leaning(song, m, tie) {
  if (Math.abs(song.side) > CHOICE.side) return Math.sign(song.side);
  const lean = m[BRIGHT] - m[BASS];
  return Math.abs(lean) > CHOICE.lean ? Math.sign(lean) : tie;
}
export const sideOf = (song, seed, tie) => leaning(song, hear(song, seed, heard), tie);

export function createChooser({ name = '', seed = 0, calls, first = null }) {
  const names = Object.keys(calls);
  const asks = names.map((figure) => Object.entries(calls[figure]).map(([measure, value]) => ({ at: HEARD.indexOf(measure), value })));
  const random = mulberry(hashStr(`figures:${name}:${seed}`));
  const lot = names.map(() => random() * CHOICE.alike);
  const kept = Array.from({ length: CHOICE.kept }, () => ({ no: 0, n: 0, i: 0, name: names[0], way: 1, loud: NaN }));
  const self = {};
  let chosen = 0;
  let nexts = 0;

  /** The one chosen `k` choices ago. */
  const ago = (k) => kept[(chosen - 1 - k) % kept.length];
  const many = () => Math.min(chosen, kept.length);
  function find(no, n) {
    for (let k = 0; k < many(); k++) { const x = ago(k); if (x.no === no && x.n === n) return x; }
    return null;
  }
  function waited(i) {
    let k = 0;
    while (k < many() && ago(k).i !== i) k++;
    return k;
  }
  function fits(i) {
    let sum = 0;
    for (const ask of asks[i]) sum += 1 - Math.abs(heard[ask.at] - ask.value);
    return sum / asks[i].length;
  }

  function choose(song, no, n) {
    const before = find(no, n - 1);
    const last = before ?? (chosen > 0 ? ago(0) : null);
    const older = names.length <= CHOICE.few ? null : before ? find(no, n - 2) : chosen > 1 ? ago(1) : null;
    const after = find(no, n + 1); // (the count may have gone on elsewhere for a while: Calm has one of its own)
    hear(song, seed, heard);
    if (before && before.loud === before.loud) heard[MORE] = clamp(0.5 + (0.5 * (heard[LOUD] - before.loud)) / CHOICE.more);
    let best = 0;
    if (n === 0 && first !== null) best = names.indexOf(first);
    else {
      let most = -Infinity;
      for (let i = 0; i < names.length; i++) {
        if (i === last?.i || i === older?.i || i === after?.i) continue;
        const v = fits(i) + lot[i] + CHOICE.wait * Math.min(waited(i) / names.length, CHOICE.rounds);
        if (v > most) { most = v; best = i; }
      }
    }
    const way = before ? before.way : leaning(song, heard, mulberry(hashStr(`way:${name}:${seed}:${no}`))() < 0.5 ? -1 : 1);
    chosen++;
    const x = ago(0);
    x.no = no;
    x.n = n;
    x.i = best;
    x.name = names[best];
    x.way = way;
    // (what the hit was chosen by was the silence before it)
    x.loud = n === 0 ? NaN : heard[LOUD];
    return x;
  }

  self.of = (song, no, n) => {
    const had = find(no, n);
    if (had) return had;
    // (who joins in the middle of a drop asks for this one first: the one before it is chosen first)
    if (n > (first === null ? 1 : 0) && !find(no, n - 1)) choose(song, no, n - 1);
    return choose(song, no, n);
  };
  self.next = (song) => choose(song, -1, nexts++);
  self.reset = () => { chosen = 0; nexts = 0; };
  return self;
}
