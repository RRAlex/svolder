/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The room a drop gives its scene. Every drawn place answers a drop with a big move of its own (proto/act-row.js), so the show steps back
// for it: at first nothing lies over the picture, then the passes come back one at a time, on a beat, those that leave the scene readable
// before those that hide it, and the scene stays for a while. Here are the numbers, which pass is what, and the one place that says
// what may begin. Who hears a drop is the song's seam (proto/score.js `fell`): the room counts from the hit the acts count from, begins
// again with a second drop, and is over when the drop is, in a break and when the music stops. Without a seam there is no room and all may
// begin. What the user asks for (`S`, `N`, `E`, a debug word) never asks the room. Pure: no clock, no DOM, no randomness.
//
//   DROP                 the numbers, in beats counted from the drop's hit (0 is its first beat, 4 its fifth)
//   PASSES               what each hit, moment and accent is: 'light', 'readable' or 'hides'
//   createDropRoom()     `hear(score)` (as often as one likes: the last word counts), `expect(coming)`, `may(name)`, `took(name)`, `lend(name)`, `reset()`, and
//     `known`     a seam was heard at all
//     `on`        a drop that the acts play goes on; `no` its number; `beat` the beats since its hit (-1: none)
//     `coming`    a drop is about to be heard: nothing begins on the beat before it
//     `clear`     nothing over the picture now
//     `alone`     what comes now comes alone, and what comes in crowds (the lenses, the glitch bursts, the cover's lens, a lens's passage) not yet
//     `phrase`    a change of scene may begin: a phrase of the drop begins with this bar, or no drop is on
//     `left`      the bars until one may (0: now)
//     `lent`      who has the drop to itself now, or null: `lend(name)` gives it, `lend(null)` takes it back. While it is lent only that one may begin, and it is
//                 `clear` and `alone` for all the others; it comes back by itself with another drop and when the drop is over
//   within(beats, at)    whether `beats` has reached the beat `at` (a beat is heard some milliseconds to either side of its line)

export const DROP = Object.freeze({
  /** So many beats nothing lies over the picture that hides or repaints it. */
  clear: 4,
  /** What hides the scene comes from here on, and until `alone` so many of it at most. */
  hides: 8,
  hiding: 1,
  /** Until here one pass at a time; the lenses and the glitch bursts, which come in crowds, begin here (their bars are counted from it). */
  alone: 16,
  /** The scene stays so long, and then changes only on a phrase of so many beats, counted from the hit. */
  stays: 16,
  phrase: 16,
  /** A place's going over from one form to its other keeps out of the first beats. */
  form: 8,
  /** How soon after the hit a fall through the endless zoom has thrown its new scene out: the one change that comes with a drop. */
  thrown: 1.6,
});

/** How far off its line a beat may be heard, beats. */
const NEAR = 0.2;
/** The beats a drop the director has pending is waited for: the seam begins it on the next one. */
const COMING = 1.5;

/** Light in the scene, at the picture's edge (layers/bands.js keeps the strips there while `clear`) or by the camera's own move; what leaves the scene readable; what hides it. */
export const PASSES = Object.freeze({
  crash: 'light', roll: 'light', rise: 'light', flare: 'light', barcode: 'light',
  sweep: 'readable', 'ring-burst': 'readable', blinders: 'readable', tear: 'readable', freeze: 'readable', drift: 'readable', bullet: 'readable', stutter: 'readable',
  white: 'hides', black: 'hides', plug: 'hides', negative: 'hides', strobe: 'hides', 'strobe-run': 'hides', camflash: 'hides',
  rewind: 'hides', planet: 'hides', shatter: 'hides', screens: 'hides', inverse: 'hides', blackout: 'hides', wire: 'hides',
});

export const within = (beats, at) => beats >= at - NEAR;

export function createDropRoom() {
  const s = { no: 0, run: null, hid: 0 };
  const self = { known: false, on: false, no: 0, beat: -1, coming: false, clear: false, alone: false, phrase: true, left: 0, lent: null };

  function tell() {
    const on = self.on;
    const beat = self.beat;
    if (!on) self.lent = null;
    const lent = self.lent !== null;
    self.clear = on && (lent || !within(beat, DROP.clear));
    self.alone = on && (lent || !within(beat, DROP.alone));
    const into = (beat + NEAR) % DROP.phrase;
    self.phrase = !on || (!lent && within(beat, DROP.stays) && into < 4);
    self.left = self.phrase ? 0 : Math.ceil(Math.max(DROP.stays - beat, DROP.phrase - into) / 4);
  }

  self.reset = () => {
    Object.assign(s, { no: 0, run: null, hid: 0 });
    Object.assign(self, { known: false, on: false, no: 0, beat: -1, coming: false, lent: null });
    tell();
  };

  self.lend = (name) => {
    self.lent = name;
    tell();
  };

  self.hear = (score) => {
    if (!score) return self;
    const fell = score.fell;
    self.known = true;
    if (fell.on && (fell.no !== s.no || score.run !== s.run)) {
      s.no = fell.no;
      s.run = score.run;
      s.hid = 0;
      self.lent = null;
      self.no++;
    }
    self.on = fell.on;
    self.beat = self.on ? fell.beat : -1;
    if (self.on) self.coming = false;
    tell();
    return self;
  };

  /** Whether the director has a drop pending, for so many beats, that the seam has not begun yet: nothing begins just before it. */
  self.expect = (pending, beats) => { self.coming = self.known && !self.on && pending && beats < COMING; };

  /** Whether the pass `name` may begin now. */
  self.may = (name) => {
    if (self.lent !== null) return name === self.lent;
    const is = PASSES[name] ?? 'readable';
    if (is === 'light') return true;
    if (self.coming || self.clear) return false;
    if (!self.alone || is === 'readable') return true;
    return within(self.beat, DROP.hides) && s.hid < DROP.hiding;
  };

  /** The pass `name` has begun. */
  self.took = (name) => { if (self.alone && PASSES[name] === 'hides') s.hid++; };

  self.reset();
  return self;
}
