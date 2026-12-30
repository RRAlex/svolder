/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the checks of the drawn places' forms (voidgarden-forms1.mjs to forms7.mjs) ask alike of every place: which form begins, by the seed and by the music, the
// proportions, the acts of a drop, and rest in silence. It loads the page's modules, which read the address once: a check sets `location` before it imports this.
//
//   seedsOf(count, round)   seeds spread over 0 to `round`; `nothing(seed)` the mood with nothing heard, `music(more, seed)` with measures as the music would give them,
//                           all in the middle but those named; `mean`, `pairs(names)` every two in both orders, `lineOf(seed)` a flight line that winds
//   visitOf(land, seed, forms, mood)   a land as a visit has it, with nothing drawn: `{ P, s }`, its plan and the state the flight would hand on
//   beginsEvenly(place, most, say)     with nothing heard each of the four forms begins 17 % to `most` of the visits and every two of them meet; `say(first)` is told
//   bringsItsOwn(place)                the music a form is for brings it
//   followsTheMusic(name, PROPORTIONS, sizes, loose)   each proportion goes with its measure and the seed bends it a little (`loose(key)` more than that)
//   heardIn(song, from)     what a song is heard as at the end of every eighth bar from bar `from` on, once it is known
//   actsStand(name, { FIGURES, createPlay }, playIt)   in a drop the acts stand on their beats; `playIt(song, options)` plays a song to the place
//   keepsStill(name, { PARTS, KEYS }, playIt, also)    without a beat and at Still nothing plays, Calm goes about half as far
//   seedFor(place, pair, from)         the nearest seed whose own visit has the forms `pair`
//   apart(file, word, name)            the case `name` of the check `file` in a process of its own, in which FORMS_DRAWN is `word`

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { part, playRhythm, songNamed, songOf } from './rhythm-songs.mjs';

const VG = new URL('../../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { pairOf } = await import(`${VG}proto/forms.js`);
const { MEASURES, moodFor, moodOf } = await import(`${VG}proto/mood.js`);
const { SCORE, createScore } = await import(`${VG}proto/score.js`);
const { mulberry } = await import(`${VG}rng.js`);

export const seedsOf = (count, round = 1000) => Array.from({ length: count }, (_, i) => (i * 7.31 + 0.17) % round);
export const nothing = (seed) => moodOf(null, seed);
export const music = (more, seed = 1) => moodFor({}, { ...Object.fromEntries(MEASURES.map((name) => [name, 0.5])), sure: 1, key: 1, ...more }, seed);
export const mean = (list) => list.reduce((x, y) => x + y) / list.length;
export const pairs = (names) => names.flatMap((a) => names.filter((b) => b !== a).map((b) => [a, b]));
export const lineOf = (seed) => (z) => 26 * Math.sin(z * 0.011 + seed) + 9 * Math.sin(z * 0.031 + seed * 2);

export function visitOf(land, seed, forms, mood = nothing(seed)) {
  const P = Object.assign(land.plan(seed, lineOf(seed), mulberry(seed * 977 + 13), forms, mood), { mood, forms });
  P.line = lineOf(seed);
  return { P, s: { x: P.line(0), z: 0, form: 0, far: 1, t: 0 } };
}

/** A beat in four, four chords, and three songs of a character each. */
export const BEAT = Object.freeze({ kick: 'x...x...x...x...', snare: '....x.......x...' });
export const CHORDS = Object.freeze([[0, 4, 7], [5, 9, 0], [7, 11, 2], [0, 4, 7]]);
export const own = {
  anthem: songOf({ bpm: 128, parts: [part('a', 24, 0.05, { ...BEAT, chords: CHORDS, deep: 8 }), part('b', 24, 0.24, { ...BEAT, hat: 'x.x.x.x.x.x.x.x.', chords: CHORDS, deep: 10 })] }, 'anthem'),
  tune: songOf({ bpm: 150, parts: [part('a', 40, 0.12, { ...BEAT, chords: CHORDS, deep: 6 })] }, 'tune'),
  bare: songOf({ bpm: 80, parts: [part('a', 40, 0.06, { kick: 'x.......x.......', deep: 24 })] }, 'bare'),
};
export const songs = () => [...['house', 'dnb', 'rock', 'hiphop', 'ballad'].map((name) => [name, songNamed(name)]), ...Object.entries(own)];

export function beginsEvenly(place, most, say = () => {}) {
  const { name, forms } = place;
  const words = Object.keys(forms);
  assert.equal(words.length, 4);
  const first = {};
  const both = new Set();
  for (const seed of seedsOf(4000)) {
    const { names: [a, b] } = pairOf(place, seed, nothing(seed), null);
    assert.notEqual(a, b, 'the two of a visit differ');
    first[a] = (first[a] ?? 0) + 1 / 4000;
    both.add(`${a} ${b}`);
  }
  say(first);
  for (const word of words) assert.ok(first[word] > 0.17 && first[word] < most, `${name}: ${word} begins ${(first[word] * 100).toFixed(1)} % of the visits`);
  assert.equal(both.size, 12, `${name}: every form becomes every other`);
}

export function bringsItsOwn(place) {
  for (const [word, { by }] of Object.entries(place.forms)) {
    assert.ok(Object.keys(by).length >= 2 && Object.keys(by).every((k) => MEASURES.includes(k)), `${word} asks two measures of the music`);
    const got = seedsOf(200).filter((seed) => pairOf(place, seed, music(by, seed), null).names[0] === word).length;
    // (the seed parts forms that suit it nearly alike)
    assert.ok(got >= 190, `${place.name}: ${word} begins ${got} of 200 visits to its own music`);
  }
}

export function followsTheMusic(name, PROPORTIONS, sizes, loose = () => 0) {
  for (const [key, [a, b, measure, why]] of Object.entries(PROPORTIONS)) {
    assert.ok(MEASURES.includes(measure) && why.length > 8, `${name} ${key}: a measure and a reason`);
    const at = (v) => seedsOf(80).map((seed) => sizes(seed, music({ [measure]: v }, seed))[key]);
    const [low, mid, high] = [0, 0.5, 1].map((v) => mean(at(v)));
    const way = Math.sign(b - a);
    assert.ok((mid - low) * way > 0.3 * Math.abs(b - a) && (high - mid) * way > 0.3 * Math.abs(b - a), `${name} ${key} goes with ${measure}: ${low.toFixed(2)} ${mid.toFixed(2)} ${high.toFixed(2)}`);
    for (const v of at(0.5)) assert.ok(Math.abs(v - (a + b) / 2) <= 0.13 * Math.abs(b - a) + loose(key), `${name} ${key}: the seed bends it a little (${v})`);
    assert.deepEqual(at(0.3), at(0.3), 'the same song and seed, the same place');
  }
}

export function heardIn(song, from = 15) {
  const Q = createScore();
  const out = [];
  let next = from;
  playRhythm(song, {
    each({ t, dt, V, rhythm, events, values, raw, director, harmony }) {
      Q.step({ dt, u: { time: t, loud: values.loud, light: 1 }, director, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony } });
      if ((t * song.bpm) / 240 > next) { next += 8; if (Q.heard.sure >= 1) out.push({ ...Q.heard }); }
    },
  });
  return out;
}

export function actsStand(name, { FIGURES }, playIt) {
  const words = Object.keys(FIGURES);
  for (const seed of [5, 17, 23]) {
    let turns = 0;
    let hits = 0;
    let whole = 0;
    let was = null;
    const seen = new Set();
    playIt(songNamed('house'), {
      seed,
      each({ Q, own: { acts } }) {
        if (!Q.drop.on || acts.drop < 1) { was = null; return; }
        const at = Math.floor(acts.beat / SCORE.turn);
        if (was === null) { hits++; assert.equal(acts.to, words[0], 'the act of the hit is the first'); }
        else if (at === was.at + 1) {
          // whole ON the beat: just before it all but there, at it there
          turns++;
          // (the count of the beats is put right a few times in a song: there it is taken along)
          if (was.go > 0.8 && was.to === acts.on) whole++;
          assert.notEqual(acts.on, was.on, 'never one twice running');
        }
        was = { at, go: acts.go, to: acts.to, on: acts.on };
        seen.add(acts.on);
      },
    });
    assert.ok(whole >= turns * 0.93, `${name}: ${whole} of ${turns} acts stand on their beat`);
    assert.ok(hits === 2 && turns >= 24 && seen.size === words.length, `${name}: ${hits} drops, ${turns} turns, ${[...seen]}`);
  }
}

export function keepsStill(name, { PARTS, KEYS }, playIt, also = () => {}) {
  const quiet = [...PARTS.quiet];
  for (const [song, level] of [[songNamed('ambient'), 1], [songNamed('house'), 0]]) {
    // (the first swell of the song with no beat is heard as two kicks: it counts from 20 seconds on)
    playIt(song, {
      level,
      each({ own: it, t }) {
        if (level > 0 && t < 20) return;
        it.pose.forEach((v, i) => assert.ok(Math.abs(v - quiet[i]) <= (level === 0 ? 0 : 1e-6), `${name}: ${KEYS[i]} stands at ${quiet[i]} (${v})`));
        also(it, level);
      },
    });
  }
  const far = (level) => { let most = 0; playIt(songNamed('house'), { level, each({ own: it, Q }) { if (Q.drop.on && Q.drop.age > 2) most = Math.max(most, ...it.pose.map((v, i) => Math.abs(v - quiet[i]))); } }); return most; };
  const [full, calm] = [far(1), far(0.5)];
  assert.ok(calm < full * 0.75 && calm > 0.2 * full, `${name}: ${calm.toFixed(2)} of ${full.toFixed(2)}`);
}

export const seedFor = (place, pair, from = 1) => { for (let seed = from; ; seed++) if (pairOf(place, seed, nothing(seed), null).names.join() === pair.join()) return seed; };

export function apart(file, word, name) {
  const run = spawnSync(process.execPath, [fileURLToPath(file), name], { env: { ...process.env, FORMS_DRAWN: word }, encoding: 'utf8', timeout: 900000 });
  process.stdout.write(run.stdout.split('\n').filter((line) => line.startsWith('     ')).map((line) => `${line}\n`).join(''));
  assert.notEqual(run.error?.code, 'ETIMEDOUT', `${word} was not drawn within 15 minutes: the machine is too busy, nothing is known`);
  assert.equal(run.status, 0, run.stderr.split('\n').slice(0, 14).join('\n'));
}
