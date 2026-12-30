/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Which beat of the count's four is the music's own one. The director counts beats from wherever it began to listen, so its bar
// line is on any of the four; a passage that is to open on the one has to hear it. Music changes on the one: the chord, the
// drums, the level. Each beat is held against the one before it (the notes), and against that one and the same beat of the bar before (the
// sound), and what is new counts for its place in the bar (notes only as far as a chord is heard at all: under drums alone the chroma is
// noise). What stops counts little: a bar often ends on an empty beat before the music comes in on the one. The snare says which pair
// of places it can be. The director (director.js) runs the one detector there is and moves its count by it. Pure: no DOM, no
// clock, no randomness; a step allocates nothing.
//
//   ONE                  the numbers
//   createDownbeat()     `{ step(pos, input), one, sure, reset(), shift(n) }`: `pos` the beat position, `input` `{ dt, chroma, heard, raw, snare }`
//                        (`chroma` vj/harmony.js's 12 notes or null, `heard` how sure its chord is, 0 to 1, `raw` the features now, `snare` whether one was heard in this
//                        step); `one` the place (0 to 3) of the music's one in the count, `sure` 0 to 1 how far it leads the next
//                        best, less while little was heard; `phrase` the bar (0 to 7) of the phrase that runs and `phraseSure` the
//                        same for it; `shift(n)` when the count jumped by `n` beats, `doubt()` when it may have lost its place: what was
//                        heard so far is kept, but counts no more than a bar or two of what comes

import { clamp, mod } from '../num.js';

export const ONE = Object.freeze({
  /** What the evidence keeps from one beat to the next: about 10 bars are remembered. */
  keep: 0.975,
  /** The weights of a new chord, of a new sound and of the backbeat. */
  notes: 1,
  sound: 2.2,
  snare: 0.05,
  /** What a sound that stops counts, of one that begins. */
  stops: 0.25,
  /** The least change of the notes, and of the sound, that is a change at all. */
  notesFloor: 0.12,
  soundFloor: 0.1,
  /** How much better another place must be to take over, and the least evidence there must be. */
  lead: 1.25,
  least: 0.25,
  /** How sure the one has to be for the count to be moved to it (director.js). */
  move: 0.3,
  /** The evidence from which `sure` is the whole lead. */
  enough: 1.5,
  /** The most the evidence is once the place may have been lost. */
  doubt: 0.4,
  /** The bars of a phrase, and what the evidence for its first keeps from one bar to the next. */
  phrase: 8,
  phraseKeep: 0.96,
  /** A snare counts for its beat this far into it: one heard later is the next beat's. */
  late: 0.6,
});

const NOTES = 12;
const PARTS = 4;

export function createDownbeat() {
  const score = new Float32Array(4);
  const notes = new Float32Array(NOTES);
  const notesWas = new Float32Array(NOTES);
  const sound = new Float32Array(PARTS);
  const soundWas = new Float32Array(PARTS);
  const bars = new Float32Array(PARTS * 4);
  const phrases = new Float32Array(ONE.phrase);
  const s = {
    beat: null, time: 0, count: 0, snare: false, was: 0, lost: 0, turned: 0, one: 0, sure: 0, heard: 0, heardWas: 0, first: 0, phraseSure: 0,
  };

  /** How far the largest of `list`, at `best`, leads the next, less while it is small (what they all have says nothing). */
  function leadOf(list, best) {
    let next = 0;
    let all = list[best];
    for (let i = 0; i < list.length; i++) {
      if (i !== best && list[i] > next) next = list[i];
      if (list[i] < all) all = list[i];
    }
    const top = list[best] - all;
    return top > 0 ? clamp(1 - (next - all) / top) * clamp(top / ONE.enough) : 0;
  }

  /** Bring `list` down to where its largest is `ONE.doubt`. */
  function lessen(list) {
    let top = 0;
    for (let i = 0; i < list.length; i++) if (list[i] > top) top = list[i];
    if (top > ONE.doubt) for (let i = 0; i < list.length; i++) list[i] *= ONE.doubt / top;
  }

  /** The bar the beat `b` is in, by the music's own one. */
  const barOf = (b) => (((Math.floor((b - s.one) / 4)) % ONE.phrase) + ONE.phrase) % ONE.phrase;

  /** The beat `b` is over: what was new in it. */
  function close(b) {
    const at = mod(b, 4);
    const n = s.time > 0 ? 1 / s.time : 0;
    let fresh = 0;
    for (let i = 0; i < NOTES; i++) {
      const v = notes[i] * n;
      fresh += Math.abs(v - notesWas[i]);
      notesWas[i] = v;
      notes[i] = 0;
    }
    const heard = s.heard * n;
    fresh *= Math.min(1, heard + s.heardWas) / 6;
    s.heardWas = heard;
    s.heard = 0;
    // (the notes take a beat or two to turn into the new chord's: only the first is the one)
    const turns = Math.max(0, fresh - s.turned);
    s.turned = fresh;
    let more = 0;
    let less = 0;
    for (let i = 0; i < PARTS; i++) {
      const v = sound[i] * n;
      const bar = v - bars[at * PARTS + i];
      const beat = v - soundWas[i];
      if (bar > 0) more += Math.max(0, Math.min(bar, beat)); else less -= Math.min(0, Math.max(bar, beat));
      bars[at * PARTS + i] = v;
      soundWas[i] = v;
      sound[i] = 0;
    }
    // (a change of the sound goes on for a bar: only its first beat is the one)
    const begins = Math.max(0, more - s.was) + ONE.stops * Math.max(0, less - s.lost);
    s.was = more;
    s.lost = less;
    s.count++;
    for (let i = 0; i < 4; i++) score[i] *= ONE.keep;
    if (at === s.one) {
      // the bar in which most is new is a phrase's first
      const bar = barOf(b);
      for (let i = 0; i < ONE.phrase; i++) phrases[i] *= ONE.phraseKeep;
      if (s.count > 5) phrases[bar] += ONE.notes * Math.max(0, turns - ONE.notesFloor) + ONE.sound * Math.max(0, Math.min(1, begins) - ONE.soundFloor);
      let first = s.first;
      for (let i = 0; i < ONE.phrase; i++) if (phrases[i] > phrases[first]) first = i;
      if (phrases[first] > phrases[s.first] * ONE.lead) s.first = first;
      s.phraseSure = leadOf(phrases, s.first);
    }
    if (s.count > 5) {
      if (turns > ONE.notesFloor) score[at] += ONE.notes * (turns - ONE.notesFloor);
      if (begins > ONE.soundFloor) score[at] += ONE.sound * Math.min(1, begins);
      if (s.snare) { score[(at + 1) % 4] += ONE.snare; score[(at + 3) % 4] += ONE.snare; }
    }
    s.snare = false;
    s.time = 0;
    let best = 0;
    for (let i = 1; i < 4; i++) if (score[i] > score[best]) best = i;
    if (best !== s.one && score[best] > ONE.least && score[best] > score[s.one] * ONE.lead) s.one = best;
    s.sure = leadOf(score, s.one);
  }

  return {
    score,
    get one() { return s.one; },
    get sure() { return s.sure; },
    get phrase() { return s.beat === null ? 0 : (barOf(s.beat) - s.first + ONE.phrase) % ONE.phrase; },
    get phraseSure() { return s.phraseSure; },
    step(pos, input) {
      const b = Math.floor(pos);
      if (s.beat !== null && b !== s.beat) close(s.beat);
      s.beat = b;
      const dt = input.dt;
      const chroma = input.chroma;
      const raw = input.raw;
      s.time += dt;
      if (chroma) {
        for (let i = 0; i < NOTES; i++) notes[i] += chroma[i] * dt;
        s.heard += input.heard * dt;
      }
      if (raw) {
        sound[0] += raw.loud * dt;
        sound[1] += raw.bass * dt;
        sound[2] += raw.mid * dt;
        sound[3] += raw.high * dt;
      }
      if (input.snare && pos - b < ONE.late) s.snare = true;
    },
    shift(n) {
      const by = mod(n, 4);
      if (by === 0) return;
      for (let k = 0; k < by; k++) {
        const last = score[3];
        for (let i = 3; i > 0; i--) score[i] = score[i - 1];
        score[0] = last;
      }
      // (a one that goes round to the next bar takes the phrase's first with it)
      if (s.one + by >= 4) {
        const last = phrases[ONE.phrase - 1];
        for (let i = ONE.phrase - 1; i > 0; i--) phrases[i] = phrases[i - 1];
        phrases[0] = last;
        s.first = (s.first + 1) % ONE.phrase;
      }
      s.one = (s.one + by) % 4;
      s.beat = null;
      s.count = 0;
      s.time = 0;
      s.snare = false;
      s.heard = 0;
      notes.fill(0);
      sound.fill(0);
    },
    doubt() {
      lessen(score);
      lessen(phrases);
      // (what begins now began because the music was moved or let go on)
      s.count = 0;
      s.sure = leadOf(score, s.one);
      s.phraseSure = leadOf(phrases, s.first);
    },
    reset() {
      score.fill(0);
      notes.fill(0);
      notesWas.fill(0);
      sound.fill(0);
      soundWas.fill(0);
      bars.fill(0);
      phrases.fill(0);
      s.first = 0; s.phraseSure = 0;
      s.beat = null; s.time = 0; s.count = 0; s.snare = false; s.was = 0; s.lost = 0; s.turned = 0; s.one = 0; s.sure = 0; s.heard = 0; s.heardWas = 0;
    },
  };
}
