/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The song's character over its last bars, for whatever a drawn place chooses by the music: its forms, its proportions, its guests.
// Slow numbers from 0 to 1, put together from what the page hears already (features.js, the director's hits and tempo, vj/harmony.js);
// ./score.js steps them and keeps them in its log.
//
//   MEASURES           their names:
//     `bass`    how heavy the low end is            `bright`  where the sound's middle lies, from dull to bright
//     `dense`   how many drum hits fall             `loud`    how loud the song is
//     `tempo`   slow to fast                        `minor`   0 major, 1 minor, 0.5 while the key is not known
//     `tune`    how clearly notes and chords are heard     `hum`  how much bass goes on between the beats (long notes)
//               Each is half what it is among all music and half where it lies in this song's own range so far, so two songs differ and
//               so do two parts of one song. (`tempo` and `minor` do not change within a song: they are the first alone.)
//   MIDDLE             a mood that leans to neither side: each measure halfway
//   MOOD               the numbers
//   createMood()       `{ now, lately, side, change, step(beats, input), forget() }`: `now` the measures with `sure` (0 to 1, how much of the song has been
//                      heard, whatever plays in it; under `MOOD.seeded` the visit's seed decides) and `key` (how sure `minor` is); `lately` the same over the last few beats alone, for what
//                      is chosen beat by beat (./figures.js); `side` which side has been louder in them, -1 the left, 1 the right; `change` how much the last bars
//                      differ from those before them, 0 to 1
//     `input`          `{ raw, hits, bpm, harmony, beaten, plain, on }`: the features, the drum hits of this step, whether kicks tell the song's beat, the beats of this
//                      step that count where they do not (./score.js), whether there is music to hear
//   moodFor(out, heard, seed)   writes the measures a place goes by into `out`: the music's, and the seed's own as far as nothing is known
//   moodOf(song, seed)          the same, of this moment, for a place that is made with `seed` (`song`: ./score.js, or null), with `usual`
//                      `{ mid, spread }`: how bright the songs before it were, for what is chosen against them and not against all music
//   HOUR               the numbers of that
//   createUsual()      -> `{ of(seed), heard(seed, mood) }`: a slow running mean and spread of `bright` over the visits' moods; `of` what a
//                      visit `seed` is judged by (a visit that was heard is answered as it was judged), `heard` that it has come on show
//   usual              the page's own, kept as long as the page
//   amongSongs(mood, out)   the same measures as places among real songs, 0 the least of them, 0.5 the middle one, 1 the most: what calls for much bass or for a tune asks for more than
//                      most songs have. (Most songs are loud and heavy, few have a clear tune.) What the seed made up stays as it is
//   SPREAD             each measure's value at the shares `SHARES` of all moments of real songs
//   isMoodWord(word)   whether `word` is a debug word that holds a measure: `mood:bass@0.9`

import { hashStr, mulberry } from '../rng.js';
import { clamp, smooth } from '../num.js';
import { askedWords } from '../address.js';

export const MOOD = Object.freeze({
  /** What is little and what is much of each, among all music: the features' own units, drum hits a beat, beats a minute. */
  range: Object.freeze({
    bass: Object.freeze([0.1, 0.85]), bright: Object.freeze([0.15, 0.6]), dense: Object.freeze([0, 4]), loud: Object.freeze([0.05, 0.85]),
    tempo: Object.freeze([70, 174]), minor: Object.freeze([0, 1]), tune: Object.freeze([0, 0.9]), hum: Object.freeze([0.05, 0.75]),
  }),
  /** The beats a measure looks back over, the longer look it is held against to tell how big a change is (a break is heard bars after it began), and the
   * short one of `lately`. */
  slow: 8,
  before: 48,
  lately: 2,
  /** The beats the drum hits are evened out over. */
  even: 4,
  /** The song's own range counts for so much, once so many bars are heard, and for less when it is narrower than this share of the whole one: a song
   * that goes on as it began has none. Bars without a kick count for it once the song is known by them: a short opening is no part of it. */
  own: 0.5,
  ownBars: 24,
  narrow: 0.3,
  /** The bars after which a song's character is known; under `seeded` of that the seed decides alone, from `known` on the music does. */
  sureBars: 8,
  seeded: 0.4,
  known: 0.8,
  /** A change this big between the bars before and the last ones is the biggest. */
  most: 0.6,
  /** How fast the bass between the beats may rise again, a beat: what it falls to is the hum. */
  humRise: 0.04,
});
export const MEASURES = Object.freeze(Object.keys(MOOD.range));
export const MIDDLE = Object.freeze(Object.fromEntries(MEASURES.map((name) => [name, 0.5])));
const K = MEASURES.length;
const FIXED = Object.freeze([MEASURES.indexOf('tempo'), MEASURES.indexOf('minor')]);
/** What a change of the music is told by. */
const HEARD_IN = Object.freeze(['bass', 'dense', 'loud', 'bright'].map((name) => MEASURES.indexOf(name)));

const WORD = new RegExp(`^mood:(${MEASURES.join('|')})@(0|1|0?\\.\\d+)$`);
export const isMoodWord = (word) => WORD.test(word);
const ASKED = (() => {
  const words = askedWords(globalThis.location?.search).map((w) => WORD.exec(w)).filter(Boolean);
  return words.length ? Object.fromEntries(words.map((m) => [m[1], Number(m[2])])) : null;
})();

export function createMood() {
  const slow = new Float64Array(K);
  const before = new Float64Array(K);
  const last = new Float64Array(K);
  const low = new Float64Array(K);
  const high = new Float64Array(K);
  const x = new Float64Array(K);
  const s = { beats: 0, bars: 0, plain: 0, hum: 0, hits: 0 };
  const now = { sure: 0, key: 0 };
  const lately = { sure: 0, key: 0 };
  for (const name of MEASURES) { now[name] = 0.5; lately[name] = 0.5; }
  const self = { now, lately, side: 0, change: 0 };
  const [BASS, BRIGHT, DENSE, LOUD, TEMPO, MINOR, TUNE, HUM] = MEASURES.keys();

  self.forget = () => {
    Object.assign(s, { beats: 0, bars: 0, plain: 0, hum: 0, hits: MOOD.range.dense[1] / 2 });
    for (const name of MEASURES) { now[name] = 0.5; lately[name] = 0.5; }
    now.sure = 0;
    now.key = 0;
    lately.sure = 0;
    lately.key = 0;
    self.side = 0;
    self.change = 0;
    before.fill(0);
    slow.fill(0);
    last.fill(0);
  };

  /** The value `at` of the measure `i`, half where it lies in the song's own range so far, by `own`. */
  function heard(i, at, own) {
    if (FIXED.includes(i)) return at;
    const wide = high[i] - low[i];
    const within = clamp((at - (low[i] + high[i]) / 2) / Math.max(wide, MOOD.narrow) + 0.5);
    return at + (within - at) * own * clamp(wide / MOOD.narrow);
  }

  self.step = (beats, { raw, hits, bpm, harmony, beaten, plain = 0, on }) => {
    if (!on || !(beats > 0)) return self;
    const bass = raw?.bass ?? 0;
    s.hum = Math.min(bass, s.hum + MOOD.humRise * beats);
    x[BASS] = bass;
    x[BRIGHT] = raw?.cent ?? 0.4;
    // (a step holds one hit or none: their number is evened out first)
    s.hits += (hits / beats - s.hits) * (1 - Math.exp(-beats / MOOD.even));
    x[DENSE] = s.hits;
    x[LOUD] = raw?.loud ?? 0;
    x[TEMPO] = bpm;
    const key = harmony?.keySure ?? 0;
    x[MINOR] = 0.5 + (harmony?.key == null ? 0 : harmony.keyMinor ? 0.5 : -0.5) * key;
    x[TUNE] = harmony?.sure ?? 0;
    x[HUM] = s.hum;
    // (the first bars are the mean of what was heard so far, not a climb from nothing)
    s.beats += beats;
    const a = Math.max(1 - Math.exp(-beats / MOOD.slow), beats / s.beats);
    const b = Math.max(1 - Math.exp(-beats / MOOD.before), beats / s.beats);
    const c = Math.max(1 - Math.exp(-beats / MOOD.lately), beats / s.beats);
    if (beaten) s.bars += beats / 4; else s.plain += plain / 4;
    now.key += (key - now.key) * a;
    now.sure = clamp((s.bars + s.plain) / MOOD.sureBars);
    const ranged = s.bars + Math.max(0, s.plain - MOOD.sureBars);
    const own = MOOD.own * clamp(ranged / MOOD.ownBars);
    let sum = 0;
    let most = 0;
    for (let i = 0; i < K; i++) {
      const [from, to] = MOOD.range[MEASURES[i]];
      const v = i === TEMPO ? clamp(Math.log(x[i] / from) / Math.log(to / from)) : (x[i] - from) / (to - from);
      slow[i] += (clamp(v) - slow[i]) * a;
      before[i] += (clamp(v) - before[i]) * b;
      last[i] += (clamp(v) - last[i]) * c;
      const at = clamp(slow[i]);
      if (ranged < MOOD.sureBars / 2) { low[i] = at; high[i] = at; } else { low[i] = Math.min(low[i], at); high[i] = Math.max(high[i], at); }
      now[MEASURES[i]] = heard(i, at, own);
      lately[MEASURES[i]] = heard(i, last[i], own);
      if (HEARD_IN.includes(i)) { const d = Math.abs(clamp(before[i]) - at); sum += d; most = Math.max(most, d); }
    }
    lately.sure = now.sure;
    lately.key = now.key;
    const both = (raw?.l ?? 0) + (raw?.r ?? 0);
    if (both > 0.02) self.side += ((raw.r - raw.l) / both - self.side) * c;
    self.change = clamp((0.6 * most + (0.4 * sum) / HEARD_IN.length) / MOOD.most);
    return self;
  };
  self.forget();
  return self;
}

/** Before anything is heard: the middle of `bright` and its spread, counted like so many songs; after `most` songs the oldest fade out; no spread is
 * taken for narrower than `narrow`. */
export const HOUR = Object.freeze({ mid: 0.45, spread: 0.18, worth: 4, most: 32, narrow: 0.015 });

export function createUsual() {
  let [mid, vary, n] = [HOUR.mid, HOUR.spread ** 2, HOUR.worth];
  const judged = new Map();
  const now = () => ({ mid, spread: Math.max(Math.sqrt(vary), HOUR.narrow) });
  return {
    of: (seed) => judged.get(seed) ?? now(),
    heard(seed, mood) {
      // (what the seed made up says nothing of the songs)
      if (judged.has(seed) || !(mood.sure >= MOOD.known)) return;
      judged.set(seed, mood.usual ?? now());
      if (judged.size > 64) judged.delete(judged.keys().next().value);
      n = Math.min(n + 1, HOUR.most);
      const off = mood.bright - mid;
      mid += off / n;
      vary = (1 - 1 / n) * (vary + (off * off) / n);
    },
  };
}
export const usual = createUsual();

const drawn = new Map();
/** The measures the seed makes up. */
function madeUp(seed) {
  if (!drawn.has(seed)) {
    const random = mulberry(hashStr(`mood:${seed}`));
    drawn.set(seed, MEASURES.map(() => random()));
    if (drawn.size > 64) drawn.delete(drawn.keys().next().value);
  }
  return drawn.get(seed);
}

export function moodFor(out, heard, seed) {
  const k = smooth((heard.sure - MOOD.seeded) / (MOOD.known - MOOD.seeded));
  const own = madeUp(seed);
  for (let i = 0; i < K; i++) {
    const name = MEASURES[i];
    out[name] = ASKED?.[name] ?? own[i] + (heard[name] - own[i]) * k;
  }
  out.sure = heard.sure;
  out.key = heard.key;
  return out;
}

export const SHARES = Object.freeze([0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]);
export const SPREAD = Object.freeze({
  bass: [0, 0.35, 0.69, 0.83, 0.91, 0.94, 1], bright: [0, 0.24, 0.33, 0.43, 0.58, 0.75, 1], dense: [0, 0.19, 0.3, 0.49, 0.8, 0.98, 1], loud: [0, 0.34, 0.56, 0.74, 0.85, 0.93, 1],
  tempo: [0, 0.5, 0.61, 0.64, 0.66, 0.7, 1], minor: [0, 0.05, 0.23, 0.5, 0.89, 0.98, 1], tune: [0, 0.002, 0.01, 0.06, 0.27, 0.54, 1], hum: [0, 0.06, 0.34, 0.65, 0.82, 0.93, 1],
});
const placeOf = (row, v) => {
  let i = 1;
  while (i < row.length - 1 && v > row[i]) i++;
  return SHARES[i - 1] + (SHARES[i] - SHARES[i - 1]) * clamp((v - row[i - 1]) / (row[i] - row[i - 1]));
};
export function amongSongs(mood, out = {}) {
  const k = smooth(((mood.sure ?? 1) - MOOD.seeded) / (MOOD.known - MOOD.seeded));
  for (const name of MEASURES) out[name] = ASKED?.[name] ?? mood[name] + (placeOf(SPREAD[name], mood[name]) - mood[name]) * k;
  return out;
}

const NOTHING = createMood().now;
export const moodOf = (song, seed) => Object.assign(moodFor({}, song?.heard ?? NOTHING, seed), { usual: usual.of(seed) });
