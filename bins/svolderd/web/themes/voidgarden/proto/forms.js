/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The forms of a drawn place: a place has several builds of one idea, a visit begins in one and goes over into another. A land or a kind
// names them with the music that brings each, in the measures of ./mood.js (0 to 1):
//
//   forms: { hall: { by: { loud: 1, dense: 1 } }, flooded: { by: { bass: 1, tempo: 0 } }, ruin: { by: { dense: 0, minor: 1 }, to: ['hall'] } }
//
// `by` says how much of each measure the form is for, `to` what it may become (any other, when it says nothing; a word that is no form
// of its own is a state only a second half has). The first form is the one that fits the music best when the place is made, the second
// the one that would fit if the music turned to its opposite (from loud and full to quiet and bare), for a change of section is what takes the visit over (late in
// the visit a new phrase will do); the seed only parts what fits alike. With nothing heard the measures are the seed's own, so it decides. When the visit goes over is
// the score's (./score.js `visit`, its numbers `TURN` below). A place that names none is one form.
// The score remembers the form each place's last visit began in (`before` and `been`, until another song begins): where another fits nearly as
// well, the next visit begins there instead. A song's first visit is the music's alone, so the same song begins the same way again.
//
//   TURN                      when a visit goes over, and for how long
//   pairOf(place, seed, mood, asked, before) the pair of the visit `seed` to `place` (`{ name, forms }`) in `mood`: `{ names: [a, b], no: [i, j] }`,
//                             the numbers those of `wordsOf`; null for a place with no forms. `asked`: `formAsked`, left out for the address's own;
//                             `before`: the form the place's last visit began in
//   wordsOf(forms)            all the words of a place, its forms first
//   fitOf(by, mood)           how well a form suits the music, 0 to 1
//   sized(table, mood, random, out, options)   a visit's proportions, each of `table` `[from, to, measure]`: from where the measure of `mood` is 0 to where it
//                             is 1, bent a little by the stream `random` (none: not at all); written into `out`
//   shareOf(forms, name, k)   how much of the visit is the form `name` when the pair `forms` has gone over by `k`
//   shownIn(U, song, live, s)   tells a kit's uniforms `U` of the frame `s`: the song (`U.play`), the form and how far it goes (written into `s` too), and
//                             where the camera is, its right and its up
//   formAt(song), farAt(song) how far the visit has gone over, and how big the change is that took it (what the address holds, else the score's)
//   isFormWord(word)          whether `word` is a debug word of the forms: `form:ruin` begins every visit in that form, `form:ruin-nave` names
//                             both, and `@0.5` after either holds the way there, for stills (`?vg-debug=world:library,form:hall-flooded@0.5`)

import { hashStr, mulberry } from '../rng.js';
import { askedWords } from '../address.js';
import { clamp, lerp } from '../num.js';

export const TURN = Object.freeze({
  /** A change of section begins it when the place has been on show for so many bars; it takes so many, in Calm `calm` times as many. */
  after: 8,
  over: 4,
  /** After so many bars it needs no change of section: the next phrase will do, when the director is as sure of its first bar as `sure` below. A scene is
   * 12 to 24 bars, and most of them hear no section change in time to go over whole. */
  late: 12,
  calm: 2,
  /** It ends on a bar's one when the director has been this sure where that is; else it takes its bars from where it begins. */
  sure: 0.3,
  /** The least a change of the music takes the visit over by, and the bars in which its size is heard. */
  least: 0.4,
  heard: 2,
  /** Two forms that fit within this are parted by the seed. */
  alike: 0.12,
  /** The last visit's first form is left out when another fits within this share of the best. */
  again: 0.15,
});

/** The measures that go to the other side when the music does; the others are the song's own. */
const TURNS = Object.freeze(['bass', 'bright', 'dense', 'loud', 'tune', 'hum']);

const WORD = /^form:([a-z]+)(?:-([a-z]+))?(?:@(0|1|0?\.\d+))?$/;
export const isFormWord = (word) => WORD.test(word);

/** What the address asks: `{ names: [a, b or null], at }`, or null. */
export function formAsked(search) {
  const m = askedWords(search).map((w) => WORD.exec(w)).find(Boolean);
  return m ? { names: [m[1], m[2] ?? null], at: m[3] === undefined ? null : Number(m[3]) } : null;
}
const ASKED = formAsked(globalThis.location?.search);

export const wordsOf = (forms) => [...new Set([...Object.keys(forms), ...Object.values(forms).flatMap((form) => form.to ?? [])])];

export function fitOf(by, mood) {
  let sum = 0;
  let n = 0;
  for (const name of Object.keys(by)) { sum += 1 - Math.abs(mood[name] - by[name]); n++; }
  return n > 0 ? sum / n : 0.5;
}

export function pairOf({ name, forms }, seed, mood, asked = ASKED, before = null) {
  if (!forms) return null;
  const words = wordsOf(forms);
  const random = mulberry(hashStr(`forms:${name}:${seed}`));
  const lot = words.map(() => random() * TURN.alike);
  const fit = (w, m) => (forms[w] ? fitOf(forms[w].by, m) : 0.5);
  const best = (list, m) => list.reduce((a, b) => {
    const [x, y] = [a, b].map((w) => fit(w, m) + lot[words.indexOf(w)]);
    return y > x ? b : a;
  });
  const keys = Object.keys(forms);
  let a = asked && words.includes(asked.names[0]) ? asked.names[0] : best(keys, mood);
  if (a === before && a !== asked?.names[0]) {
    const near = keys.filter((w) => w !== a && fit(w, mood) >= (1 - TURN.again) * fit(a, mood));
    if (near.length > 0) a = best(near, mood);
  }
  const other = { ...mood };
  for (const measure of TURNS) other[measure] = 1 - mood[measure];
  const next = (forms[a]?.to ?? keys).filter((word) => word !== a);
  const b = a === asked?.names[0] && words.includes(asked.names[1]) ? asked.names[1] : next.length > 0 ? best(next, other) : a;
  return { names: [a, b], no: [words.indexOf(a), words.indexOf(b)] };
}

export const formAt = (song) => ASKED?.at ?? song.form;
export const farAt = (song) => (ASKED?.at == null ? song.far : 1);

/** `loose`: how much of the way the seed bends a number; `wild`: where nothing is heard the seed alone sets it. */
export function sized(table, mood, random = null, out = {}, { loose = 0.24, wild = false } = {}) {
  for (const [name, [from, to, measure]] of Object.entries(table)) {
    const chance = random ? random() : 0.5;
    const heard = mood?.[measure];
    out[name] = lerp(from, to, heard === undefined && wild ? chance : clamp((heard ?? 0.5) + loose * (chance - 0.5)));
  }
  return out;
}

export const shareOf = (forms, name, k) => (forms?.[0] === name ? 1 - k : 0) + (forms?.[1] === name ? k : 0);

export function shownIn(U, song, live, s) {
  song.write(U.play);
  s.form = live.live === true ? 0 : formAt(song); // (a twin made ahead is at its visit's beginning)
  s.far = farAt(song);
  U.form.value = s.form;
  U.far.value = s.far;
  U.cam.value.set(s.x, s.y, s.z);
  const e = live.camera?.matrixWorld?.elements;
  if (!e) return;
  U.camR.value.set(e[0], e[1], e[2]);
  U.camU.value.set(e[4], e[5], e[6]);
}
