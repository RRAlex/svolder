/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// When the pattern (./pattern.js) runs: the song brings it. In a part whose drums repeat, once their loop is learnt, it begins on a phrase line (eight bars, from the last
// drop on) and has the picture for 16 to 32 bars: the more exactly the drums repeat the longer, and a part that changes, or a scene whose time is over, lets it go at the next line. Then the rest of the show
// has its turn, and it comes again: sooner when something new began in the song. It never plays without a loop: when the drums stop it is gone at the next bar line, when they
// play something else for good at the next fourth bar.
// Pure: no clock, no chance; a step allocates nothing.
//
//   WHEN              the numbers
//   createWhen(word)  `word` null (the song decides), 'on' (whenever a loop is known) or 'off'; `{ step(song, pattern, how), runs, near, bars, said }`
//     step            once a frame, after the pattern's: `song` the score (proto/score.js), `pattern` gives `fit` and `known`; `how`: `{ busy, turned, owes }`, whether something
//                     else has the picture and may not be cut, whether a part of the song changes with this step, and whether the scene is to change as soon as it may
//     runs, bars      whether it runs, and for how many bars it has
//     near            it is about to begin, at the next bar line: what would stand in its way does not start any more
//     said            `{ no, why, ended, not, rest }`: how often it ran in this song, why it last began and ended and did not begin at the last line, the bars it rests now

import { createLines } from './pattern.js';

export const WHEN = Object.freeze({
  /** The bars of a phrase, and the least and the most it runs. */
  phrase: 8,
  least: 16,
  most: 32,
  /** How much of what is heard the loop must be (`fit`) for it to begin, and to go on; the bars the loop must have been known. */
  begins: 0.62,
  goes: 0.4,
  learnt: 4,
  /** What the loop must be of what is heard for it to go on past 16 bars, and past 24. */
  holds: Object.freeze([0.68, 0.78]),
  /** The bars of rest after it: at the least, when the song has gone on to something new, and when it plays the same as before; none is longer than the run was. */
  rest: Object.freeze({ least: 8, same: 16 }),
  /** How many bars before a line a change of the song still counts there. */
  turned: 2,
});

export function createWhen(word = null) {
  const s = {};
  const lines = createLines();
  const self = { runs: false, near: false, bars: 0, said: { no: 0, why: null, ended: null, not: null, rest: 0 } };
  function forget(song) {
    Object.assign(s, { songs: song?.songs ?? null, from: 0, to: -1e6, turn: -1e6, due: null, fresh: true, lost: 0, ran: 0 });
    if (self.runs) self.said.ended = 'another song';
    Object.assign(self, { runs: false, near: false, bars: 0 });
    Object.assign(self.said, { no: 0, why: null, not: null, rest: 0 });
  }
  function end(at, why) {
    self.runs = false;
    self.said.ended = why;
    s.to = at;
    s.ran = Math.round((at - s.from) / 4);
    s.fresh = false;
  }
  /** Why it cannot begin at a phrase line now, or null. */
  function not(song, pattern, busy, owes, rested, known) {
    if (song.part !== 'groove' && song.part !== 'drop') return 'no part for it';
    if (known < WHEN.learnt) return 'no loop is known';
    if (pattern.fit < WHEN.begins) return 'the drums do not repeat';
    if (rested < self.said.rest) return 'it rests';
    if (owes) return 'the scene is about to change';
    return busy ? 'something else has the picture' : null;
  }
  /** Whether at the bar line `at` it still waits for the scene to change: one phrase, no more (a page may be held on one scene). */
  const waits = (at) => s.due !== null && at - s.due < WHEN.phrase * 4;
  const steady = (song) => song.part !== 'break' && song.part !== 'quiet';

  function barLine(song, pattern, busy) {
    const at = lines.line * 4;
    const ofPhrase = lines.phrase;
    const turned = s.turn > at - WHEN.turned * 4;
    self.near = false;
    if (self.runs) {
      const bars = Math.round((at - s.from) / 4);
      s.lost = pattern.fit < WHEN.goes ? s.lost + 1 : 0;
      if (!steady(song)) end(at, 'a break');
      else if (s.lost >= 2 && ofPhrase % 4 === 0) end(at, 'the loop is lost');
      else if (ofPhrase === 0 && bars >= WHEN.least) {
        // (the next line would be past the most)
        if (bars > WHEN.most - WHEN.phrase) end(at, 'its time is over');
        else if (turned) end(at, 'the music changes');
        else if (s.due >= s.from && s.due !== null) end(at, 'the scene is over');
        else if (pattern.fit < WHEN.holds[bars < WHEN.least + WHEN.phrase ? 0 : 1]) end(at, 'the drums vary');
      }
      if (self.runs) return;
    }
    self.said.rest = Math.min(s.fresh ? WHEN.rest.least : WHEN.rest.same, s.ran);
    const rested = Math.round((at - s.to) / 4);
    if (ofPhrase === 0) self.said.not = not(song, pattern, busy, waits(at), rested, pattern.known);
    if (ofPhrase === 0 && self.said.not === null) {
      Object.assign(self, { runs: true, bars: 0 });
      self.said.no++;
      self.said.why = song.part === 'drop' ? 'the drop has its loop' : 'the drums repeat';
      s.from = at;
      s.lost = 0;
    } else self.near = ofPhrase === WHEN.phrase - 1 && not(song, pattern, false, waits(at + 4), rested + 1, pattern.known + 1) === null;
  }

  self.step = (song, pattern, { busy = false, turned = false, owes = false } = {}) => {
    if (word === 'off') return self;
    if (word === 'on') { self.runs = pattern.voices.some((o) => o.n > 0); return self; }
    if (song.songs !== s.songs) forget(song);
    if (song.slip) for (const key of ['from', 'to', 'turn', 'due']) if (s[key] !== null) s[key] += song.slip;
    if (song.held) return self;
    if (song.quiet) { if (self.runs) end(song.pos, 'a pause'); self.near = false; return self; }
    if (turned) { s.turn = song.pos; s.fresh = true; }
    if (!owes) s.due = null; else s.due ??= Math.floor(song.pos / 4) * 4;
    if (lines.step(song)) barLine(song, pattern, busy);
    if (self.runs) self.bars = Math.max(0, (song.pos - s.from) / 4);
    return self;
  };
  return self;
}
