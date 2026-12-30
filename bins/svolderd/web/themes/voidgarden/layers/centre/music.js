/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the dancing centre pieces hear, and how they choose. Pure: numbers in, numbers out.
//
//   createDrums()                 what has been struck so far; `hearDrums(d, dt, music)` counts on: returns KICK, SNARE and HAT as bits, or 0.
//                                 `d.k`, `d.s`, `d.h` the hits counted, `d.kAge` ... the seconds since, `d.kAmp` ... how hard (0 to 1),
//                                 `d.wind` 0 to 1 over the last fifth of a second before a kick that is expected, `d.parted` whether
//                                 the snare came last, `d.beats` the place in beats, `d.bps` the beats a second
//   createLevels(n)               `n` levels (0 to 1) of the spectrum, each against what its own part of the sound has been lately:
//                                 `step(bins, dt, gain)` moves `now`, up fast and down slowly
//   createSwing(SPRING, homeOf)   `(d, dt, amp)`: every number of `SPRING` (`{ name: [hz, z] }`) in `d` on its spring toward `d.goal`, its speed in
//                                 `d.v`; with `amp` below 1 the goal is so much nearer to `homeOf(name, d)`
//   choose(kind, table, how)      the name of `table` the music brings: `table[name]` is `{ by, parts? }` (the measures of proto/mood.js
//                                 it suits and the parts of a song it is made for); `how` is `{ seed, turn, heard, past, only, score }`:
//                                 `heard` `{ mood, part }`, `past` names not to come again yet, `only(name)` whether it can come at
//                                 all, `score` (proto/score.js) whose songs are remembered. What the song before showed first is
//                                 held back, and none of its first three opens this one; what this song has shown more often than the
//                                 rest comes less. The seed breaks ties
//   danced(kind, score)           what this song and the one before have shown of `kind`: `{ now, last }`, names in the order they came

import { hashStr, mulberry } from '../../rng.js';
import { fit, takeBest } from './slab-plan.js';
import { clamp, ease, near, springOver } from '../../num.js';

export const KICK = 1;
export const SNARE = 2;
export const HAT = 4;
/** The least seconds between two steps: a roll of kicks is one. */
const APART = 0.2;

export const createDrums = () => ({
  k: 0, s: 0, h: 0, kAge: 9, sAge: 9, hAge: 9, kAmp: 0, sAmp: 0, hAmp: 0, wind: 0, parted: false, beats: 0, bps: 2, beat: -1, heardK: -1, heardS: -1, heardH: -1,
});

/** The hit of `list` that sounds now and was not counted yet: its strength, or 0. */
function struck(d, key, list, most, music) {
  const hit = list[0].age >= 0 ? list[0] : list[1];
  if (d[key] < 0) d[key] = hit.n;
  if (hit.n === d[key] || hit.age < 0 || hit.age >= most) return 0;
  d[key] = hit.n;
  return music.strength(hit);
}

/** The same from the pattern (../../vj/pattern.js), on its strikes and not after the hits were heard. */
function playPattern(d, pattern, bps) {
  let bits = 0;
  for (const { type, amp } of pattern.struck) {
    if (type === 'bass') continue;
    const n = type[0];
    d[n]++; d[`${n}Age`] = 0; d[`${n}Amp`] = amp;
    if (n !== 'h') d.parted = n === 's';
    bits |= n === 'k' ? KICK : n === 's' ? SNARE : HAT;
  }
  d.wind = ease(clamp(1 - pattern.voices[0].soon / bps / 0.2));
  return bits;
}

/** Counts what was struck since the last step, and stands in for drums that do not come while there is a beat. */
export function hearDrums(d, dt, music) {
  d.kAge += dt; d.sAge += dt; d.hAge += dt;
  d.wind = 0;
  if (!music) return 0;
  d.bps = music.bps > 0.5 ? music.bps : 2;
  d.beats = music.pos;
  if (music.pattern) return playPattern(d, music.pattern, d.bps);
  const beat = Math.floor(music.pos);
  const onBeat = beat !== d.beat && d.beat >= 0 && music.beat > 0.5;
  d.beat = beat;
  let bits = 0;
  let amp = struck(d, 'heardK', music.kicks, 0.3, music);
  if (amp > 0.12 ? d.kAge > APART : onBeat && d.kAge * d.bps > 1.7) { d.k++; d.kAge = 0; d.kAmp = Math.max(amp, 0.5); d.parted = false; bits |= KICK; }
  amp = struck(d, 'heardS', music.snares, 0.3, music);
  if (amp > 0.12 ? d.sAge > APART : onBeat && (beat & 1) && d.sAge * d.bps > 3.5) { d.s++; d.sAge = 0; d.sAmp = Math.max(amp, 0.5); d.parted = true; bits |= SNARE; }
  const hats = d.heardH;
  amp = struck(d, 'heardH', music.hats, Infinity, music);
  if (hats >= 0 && d.heardH !== hats) { d.h++; d.hAge = 0; d.hAmp = amp; bits |= HAT; }
  const next = music.kicks[0];
  if (next.age < 0) d.wind = ease(clamp(1 + next.age / 0.2)) * Math.min(1, next.amp * 1.4);
  return bits;
}

/** How fast a level forgets what was loud (a second), the least span it is drawn over, its rise and fall, and the floor it rests on. */
const FORGET = 0.11;
const LEAST = 0.16;
const ATTACK = 38;
const FALL = 6.5;

export function createLevels(n) {
  const now = new Float32Array(n);
  const most = new Float32Array(n).fill(LEAST);
  const least = new Float32Array(n);
  return {
    now,
    step(bins, dt, gain = 1) {
      const up = near(dt, ATTACK);
      const down = near(dt, FALL);
      for (let i = 0; i < n; i++) {
        const raw = bins ? bins[Math.min(63, Math.floor((i / (n - 1)) * 58 + 1.5))] ?? 0 : 0;
        most[i] = Math.max(raw, most[i] + (LEAST - most[i]) * Math.min(1, FORGET * dt));
        least[i] = Math.min(raw, least[i] + (raw - least[i]) * Math.min(1, FORGET * 1.5 * dt));
        const goal = clamp(clamp((raw - least[i] * 0.8) / Math.max(LEAST, most[i] - least[i] * 0.8)) ** 1.35 * gain);
        now[i] += (goal - now[i]) * (goal > now[i] ? up : down);
      }
    },
  };
}

/** What the part of the song adds to a dance made for it, the most the seed adds, and what one of the last song's loses. */
const PART = 0.25;
const LOT = 0.08;
const HELD = 0.16;
/** The last song's dances that do not open the next one, and how many of them are held back all through it. */
const OPENERS = 3;
const KEPT = 5;
/** What a dance loses for each time this song has shown it more often than the one it has shown least: a long song widens. */
const WORN = 0.14;

const SONGS = new WeakMap();
export function danced(kind, score) {
  let kinds = SONGS.get(score);
  if (!kinds) SONGS.set(score, kinds = {});
  const m = (kinds[kind] ??= { song: score.songs, now: [], last: [], times: {} });
  if (m.song !== score.songs) {
    m.song = score.songs;
    m.times = {};
    // (a song that showed nothing of the kind leaves the one before it to be told from)
    if (m.now.length) { m.last = m.now; m.now = []; }
  }
  return m;
}

export function choose(kind, table, {
  seed, turn, heard = null, past = [], only = null, score = null,
}) {
  const rng = mulberry(hashStr(`${kind}:${seed}:${turn}`));
  const mood = heard?.mood ?? null;
  const memory = mood && score ? danced(kind, score) : null;
  const names = Object.keys(table).filter((name) => only === null || only(name));
  let free = names.filter((name) => !past.includes(name));
  if (memory && memory.now.length === 0) {
    const fresh = free.filter((name) => memory.last.indexOf(name) < 0 || memory.last.indexOf(name) >= OPENERS);
    if (fresh.length) free = fresh;
  }
  if (free.length === 0) free = names;
  // (with nothing heard the seed is all there is)
  const lot = mood ? LOT : 1;
  const times = (one) => memory?.times[one] ?? 0;
  const least = Math.min(...free.map(times));
  const name = takeBest(free, (one) => {
    const { by, parts } = table[one];
    const before = memory ? memory.last.indexOf(one) : -1;
    return fit(by, mood) + (parts && heard?.part && parts.includes(heard.part) ? PART : 0) + lot * rng() - (before >= 0 && before < KEPT ? HELD * (1 - before / KEPT) : 0)
      - WORN * (times(one) - least);
  });
  if (memory) {
    memory.times[name] = times(name) + 1;
    if (!memory.now.includes(name)) memory.now.push(name);
  }
  return name;
}

export function createSwing(SPRING, homeOf) {
  const names = Object.keys(SPRING);
  const over = new Float64Array(4);
  return (d, dt, amp) => {
    for (const name of names) {
      const [hz, z] = SPRING[name];
      springOver(hz, z, dt, over);
      const home = homeOf(name, d);
      const goal = home + (d.goal[name] - home) * amp;
      const x = d[name] - goal;
      const v = d.v[name];
      d[name] = goal + x * over[0] + v * over[1];
      d.v[name] = x * over[2] + v * over[3];
    }
  };
}
