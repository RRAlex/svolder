/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// When the light that stands in a place (./lights.js) plays, and which. It is an instrument of the show: every song with a beat has it, in its drops, through its
// builds and in every second phrase of a groove, and how long it rests between is the music's: a full, fast, dense song has it more often than a calm one. No look
// (a form with a move in a place) comes again among the last ones, and no form twice running where the place has another.
// It plays in one of two ranks. One that `leads` has the drop to itself: it begins only when nothing else is on and the drop's room (vj/drop-room.js) lets
// one begin, and it tells the room; at most every second drop is given to it, the others belong to the passes. One that goes `with` plays beside what does not hide it (a rush, a turn of the
// camera, a passage) and gives way to what does. Pure: no clock, no DOM.
//
//   LIGHTS                 the numbers, in beats
//   fullOf(mood)           how loud, dense and fast a song is, 0 to 1
//   createPick()           one for a page (`ctx.stands`):
//     `ask({ song, seed, mood, place, able, beat, bar, part, drop, into, build, room, busy, beside, left, loud, sure })`   once a beat: what begins now,
//                `{ idea, form, move, beats, rank }`, or null. `song` tells one song from the next (its `seed` where it is not given), `part` is where the song is
//                ('drop', 'build', 'groove', anything else: nothing plays), `beat` its count and `bar` the bar's number in it, `drop` the number of the drop it is in and `into`
//                the beats since its hit, `build` how far a build has come, `able` the forms the place `place` (its name and build) has room for (./lights-places.js), `busy` what else has the
//                picture now (its name, or true), `beside` the same of what a light may not even go beside, `left` the beats there are for it, `loud`
//                how loud it is now of the loudest the song has been, `sure` whether the drop is known to be one (its first hit may turn out to be a fill)
//     `wants(the same)`   whether one would lead if the drop's clear beats were over: the beats before it are then kept free
//     `why`      why the last answer was no
//     `plan({ place, forms, able, mood, seed })`   the idea each of a visit's forms is to have, before any of it is heard (`able` one for each form): what is made ahead
//     `last`     what was on last; `due` the ideas the visit on show was planned with
//     `near`     a light would lead the drop that is as good as there: no rush of the camera opens; `holds` one is to lead or does: nothing else begins; `leads` it is on;
//     `plays`    one is on in either rank
//     `idea`     which one plays, or played last: `bars`, `frames` or `panels`

import { chooseLight } from './lights-forms.js';
import { clamp, lerp, mod } from '../num.js';

export const LIGHTS = Object.freeze({
  after: 4, // the drop's own clean beats
  bar: 4, // it begins on a bar's one
  every: 16, // in a groove on a phrase's second bar only: its round is then full on the next phrase's one
  beats: 32, // two rounds
  least: 16, // or one: where there is no room for two, and in a groove
  short: 6, // what a drop must have left for one that leads
  apart: Object.freeze([24, 8]), // from the end of one to the next, in a calm song and in a full one
  again: 4, // the same within a drop, and after one that was cut short
  leads: 2, // of how many drops one is led
  build: 0.3, // how far a build has come when it begins
  looks: 14, // how many of the last looks do not come again
  loud: Object.freeze({ leads: 0.7, groove: 0.5 }), // how loud it is as it begins, of the loudest the song has been
});

/** How far off its line a beat may be heard. */
const NEAR = 0.2;

export const fullOf = (mood) => clamp(0.45 * mood.loud + 0.35 * mood.dense + 0.2 * mood.tempo);

export function createPick() {
  const s = { song: undefined, shows: 0, until: -Infinity, cut: false, part: null, led: -Infinity, drops: 0, drop: null };
  const seen = [];
  const lookOf = (place, a) => `${place} ${a.idea} ${a.form} ${a.move}`;
  const any = (able) => Object.values(able).some((forms) => forms.length > 0);

  /** Why no light may begin here at all, or null. */
  function here({ song, seed, able, part = null, drop = null, into = 0, build = 0, loud = 1 }) {
    const now = song ?? seed;
    if (now !== s.song) Object.assign(s, { song: now, shows: 0, until: -Infinity, cut: false, part: null, led: -Infinity, drops: 0, drop: null });
    if (part === 'drop' && drop !== s.drop) { s.drop = drop; s.drops++; }
    if (!any(able)) return 'no part for it here';
    if (part !== 'drop' && part !== 'build' && part !== 'groove') return 'nothing to play to';
    if (part === 'drop' && into < LIGHTS.after - NEAR) return 'the drop\'s clear beats';
    if (part === 'build' && build < LIGHTS.build) return 'the build is young';
    if (part === 'groove' && loud < LIGHTS.loud.groove) return 'a quiet part';
    return null;
  }
  /** Why it may not lead, or null. */
  function lead({ part = null, into = 0, room = null, busy = false, left = Infinity, loud = 1, sure = true }, soon) {
    if (part !== 'drop') return 'no drop';
    if (s.drops - s.led < LIGHTS.leads) return 'it led the last one';
    if (left < LIGHTS.short) return 'the drop is as good as over';
    if (busy) return busy === true ? 'something else leads' : busy;
    if (soon) return null;
    if (!sure) return 'maybe no drop';
    if (loud < LIGHTS.loud.leads) return 'the song has been louder';
    if (into > LIGHTS.every) return 'the drop has begun without it';
    return room && (!room.may('lights') || (room.clear && !room.lent)) ? 'the drop\'s clear beats' : null;
  }

  const self = {
    last: null, due: [], why: null, near: false, holds: false, leads: false, plays: false, idea: null,
    wants(q) {
      self.why = here({ ...q, part: 'drop', into: LIGHTS.after }) ?? lead({ ...q, part: 'drop' }, true);
      return self.why === null;
    },
    ask(q) {
      self.why = here(q);
      if (self.why !== null) return null;
      const { part, beat, bar = Math.floor(beat / LIGHTS.bar), into = 0 } = q;
      const count = part === 'drop' ? into : beat;
      const wait = s.cut || (part === s.part && part === 'drop') ? LIGHTS.again : lerp(...LIGHTS.apart, fullOf(q.mood));
      if (mod(count + NEAR, LIGHTS.bar) >= 1) self.why = 'not on a bar';
      // (a phrase of a groove is as good as the next: it begins on the second bar of one)
      else if (part === 'groove' && mod(bar, LIGHTS.every / LIGHTS.bar) !== 1) self.why = 'not on its bar';
      else if ((part === 'groove' || part === s.part) && beat < s.until + wait - NEAR) self.why = 'soon after the last';
      if (self.why !== null) return null;
      const not = lead(q, false);
      const rank = not === null ? 'leads' : 'with';
      if (rank === 'with' && q.beside) { self.why = q.beside === true ? 'something else leads' : q.beside; return null; }
      const place = q.place ?? '';
      const was = self.last?.place === place ? self.last : null;
      const same = (a) => was && a.idea === was.idea && a.form === was.form;
      const lately = (a) => seen.includes(lookOf(place, a));
      let got = null;
      for (const no of [(a) => lately(a) || a.idea === was?.idea, (a) => lately(a) || same(a), same, (a) => same(a) && a.move === was.move, () => false]) {
        got ??= chooseLight(q.able, q.mood, `${q.seed}:${s.shows}`, no);
      }
      const beats = part === 'groove' || (q.left ?? Infinity) < LIGHTS.beats ? LIGHTS.least : LIGHTS.beats;
      s.shows++;
      s.part = part;
      s.until = beat + beats;
      s.cut = false;
      self.last = { ...got, place };
      seen.push(lookOf(place, got));
      if (seen.length > LIGHTS.looks) seen.shift();
      if (rank === 'leads') { s.led = s.drops; q.room?.took?.('lights'); }
      return { ...got, beats, rank };
    },
    /** It went before its time, at the beat `beat`: the rest until the next counts from there, and is short. */
    gone(beat) { s.cut = beat < s.until - LIGHTS.bar; s.until = Math.min(s.until, beat); },
    plan({ forms, able, mood, seed }) {
      const ideas = [];
      forms.forEach((form, i) => {
        let got = null;
        // (what was on last does not come again, nor should what may play before this one)
        for (const not of [[self.last?.idea, ...self.due, ...ideas], [self.last?.idea, ...ideas], ideas, []]) {
          got ??= chooseLight(able[i], mood, `${seed}:${i}`, (a) => not.includes(a.idea));
        }
        ideas.push(got?.idea ?? null);
      });
      return ideas;
    },
  };
  return self;
}
