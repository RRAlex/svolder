/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Two things play the song in front of everything else: the ball of mirrors (../proto/arc-ball.js) and the wheel of
// glass drops (../layers/drops-plan.js). Which of them is there, and when, is decided here, so that it is never both.
//
// A build calls the ball: its belts fly off one by one as the song climbs and the drop snaps them home, so it comes as
// the build begins, stays over the drop and for some bars after, and goes soon where no drop follows. It is the rarer
// of the two. The wheel comes before a drop, drawn in, bursts open on it and stays for the groove after. In other
// grooves it takes only now and then a run of the song's loop (./pattern-when.js).
//
// Who gets a build is in the build. One that climbs from nothing is long enough for the ball's belts. One that is high
// at once was under way before it was heard: its drop is near, and it is the wheel's. Where one of them cannot come
// (it was there not long ago, the scene has no room for it, no loop is known) the other takes the build. One that is
// there already keeps it, and a build has one of them at the most. Besides, the wheel comes in the bar before a drop
// that is known because the song was heard before, and on the beat of one that nobody saw coming. While a big show has
// the picture there is neither.
// Pure: no clock but the song's, no chance; a step allocates nothing.
//
//   CALLS                     the numbers
//   callWord(text)            the word of the address after `call:`: 'ball' or 'wheel' (there for good), 'off', or null
//   createCalls(word)         `word` one of those, or null: the song decides. `{ step(song, pattern, how), none(why),
//                             ball, wheel, said }`
//     step                    once a frame, after the pattern's: `song` the score (../proto/score.js), `pattern` the
//                             loop (./pattern.js: `known`, and `runs`); `how`: `{ busy, ball, wheel, near, ballThere,
//                             wheelThere }`: whether a big show has the picture, which of the two the scene has room
//                             for, in how many beats a remembered drop falls (or null), and which is in the picture
//                             still, also while it goes
//     none                    neither is there, at once
//     ball, wheel             whether it is to be there now; how it comes and goes is its own
//     said                    `{ ball, wheel }`, each `{ no, why, ended }`: how often it came in this song, why it came
//                             last and why it went
//   stepCalls(ctx, frame)     steps the page's own, `ctx.calls`. The layers say whether the scene has room for theirs,
//                             unsaid is yes: `ctx.wheelFits` (../layers/drops.js: the centre piece has a middle) and
//                             `ctx.ballFits` (the ball finds room in every place, so no layer says it); and whether
//                             theirs is in the picture still: `ctx.arc.mirror` and `ctx.wheel`

import { askedWords } from '../address.js';
import { showOn } from './turns.js';

export const CALLS = Object.freeze({
  /** The ball: from how far on a build calls it, and from how far on it is too late for its belts; for how many beats
   * it stays after the drop, and after a build that no drop followed; for how many seconds it is away at the least, and
   * in a song that has not had it yet. */
  ball: Object.freeze({ build: 0.15, late: 0.55, after: 32, lone: 8, rest: 240, first: 125 }),
  /** The wheel: from how far on a build calls it, for how many bars its loop has to be known, `after` and `lone` as
   * above, and for how many seconds it is away at the least: before a drop that is on its way, on one that nobody saw
   * coming, for a run of the loop. */
  wheel: Object.freeze({
    build: 0.4, learnt: 4, after: 64, lone: 16, rest: Object.freeze({ near: 125, drop: 300, groove: 480 }),
  }),
  /** A build that gets as far as the ball wants in less than so many beats was under way before it was heard. */
  climbs: 1,
  /** A build that is not heard for so many beats is over. */
  apart: 4,
  /** The most either is there, seconds. */
  most: 75,
  /** For so many beats after one was sent away nobody is called: it takes its time to be gone. */
  goes: 4,
});

const WORDS = Object.freeze(['ball', 'wheel', 'off']);
export const callWord = (text) => (WORDS.includes(text) ? text : null);

const LONG_AGO = -1e9;
/** Why one goes whose time is over, by what it was there for. */
const OVER = Object.freeze({ before: 'no drop came', after: 'its time is over', run: 'the loop rests' });
/** What of the state below is a beat of the song's count, and so goes along where that jumps. */
const BEATS = Object.freeze(['pos', 'gone', 'until', 'from', 'last']);
/** The next bar line from the beat `x` on. */
const lineAfter = (x) => Math.ceil(x / 4 - 1e-6) * 4;

export function createCalls(word = null) {
  const s = {
    songs: null, now: 0, pos: 0, // the song, its clock and its beat at the last step
    gone: LONG_AGO, left: { ball: LONG_AGO, wheel: LONG_AGO }, // the beat the last one went on, the second each did
  };
  const told = () => ({ no: 0, why: null, ended: null });
  const self = { ball: word === 'ball', wheel: word === 'wheel', said: { ball: told(), wheel: told() }, step, none };

  function forget(song) {
    Object.assign(s, {
      songs: song?.songs ?? null, fell: song?.fell.no ?? 0, runs: false,
      // the build: the beats it began on and was last heard on, whether it climbs, whether one of them had it
      from: null, last: LONG_AGO, climbs: null, taken: false,
      // the one that is there: the second it came at, the beat its time is over; what it is there for: a
      // drop to come ('before'), the groove after one ('after') or a run of the loop ('run')
      since: 0, until: null, stays: 'before',
    });
    for (const say of Object.values(self.said)) Object.assign(say, { no: 0, why: null });
  }
  function stay(stays, until) {
    s.stays = stays;
    s.until = until;
  }
  function come(name, song, why, stays = 'before', until = null) {
    const say = self.said[name];
    self[name] = true;
    say.no++;
    say.why = why;
    s.since = song.now;
    s.taken = true;
    stay(stays, until);
  }
  function none(why) {
    if (word !== null || !(self.ball || self.wheel)) return;
    const name = self.ball ? 'ball' : 'wheel';
    self[name] = false;
    self.said[name].ended = why;
    s.left[name] = s.now;
    s.gone = s.pos;
  }

  /** The one that is there stays, or goes: a drop `fell`, the run of the loop `ended`, a bar begins (`line`). */
  function keep(song, how, fell, ended, line) {
    const pos = song.pos;
    const own = self.ball ? CALLS.ball : CALLS.wheel;
    const building = song.part === 'build';
    const near = how.near !== null;
    if (how.busy) none('a big show');
    else if (!(self.ball ? how.ball : how.wheel)) none('no room for it');
    else if (line && song.now - s.since >= CALLS.most) none('it was there for long');
    else if (fell) stay('after', pos - song.fell.beat + own.after);
    else if (building && s.climbs !== null && !s.taken) {
      s.taken = true;
      stay('before', null);
    } else if (near && s.stays === 'run') stay('before', null);
    else if (s.stays === 'before') {
      if (building || near) s.until = null;
      else s.until ??= lineAfter(pos + own.lone);
    } else if (near) return; // (nobody leaves in the bar before a drop)
    else if (s.stays === 'run') { if (ended) s.until = pos + 1; } // (a drop may be near on the next beat)
    else if (song.part === 'break') none('a break');
    if (s.until !== null && pos >= s.until) none(OVER[s.stays]);
  }

  function step(song, pattern, how) {
    if (word !== null) return self;
    if (song.slip) for (const key of BEATS) if (s[key] !== null) s[key] += song.slip;
    if (song.songs !== s.songs) {
      none('another song');
      forget(song);
    }
    if (song.held) return self;
    const pos = song.pos;
    const now = song.now;
    if (now < s.now) { // (the clock began anew: what has been away for a minute still has)
      s.left.ball += now - s.now;
      s.left.wheel += now - s.now;
      s.since += now - s.now;
    }
    const line = Math.floor(pos / 4) !== Math.floor(s.pos / 4);
    const runs = pattern.runs === true;
    const began = runs && !s.runs;
    const ended = s.runs && !runs;
    const fell = song.fell.on && song.fell.no !== s.fell;
    s.now = now;
    s.pos = pos;
    s.runs = runs;
    if (fell) s.fell = song.fell.no;

    const building = song.part === 'build';
    if (building) {
      if (s.from === null) {
        s.from = pos;
        s.climbs = null;
        s.taken = false;
      }
      s.last = pos;
      if (s.climbs === null && song.build >= CALLS.ball.build) s.climbs = pos - s.from >= CALLS.climbs;
    } else if (fell || pos - s.last > CALLS.apart) s.from = null;

    if (song.quiet) { none('a pause'); return self; }
    if (self.ball || self.wheel) keep(song, how, fell, ended, line);
    if (self.ball || self.wheel || how.busy || how.ballThere || how.wheelThere) return self;
    if (Math.abs(pos - s.gone) < CALLS.goes) return self;

    const near = how.near !== null;
    const rest = CALLS.wheel.rest;
    const away = now - s.left.wheel;
    const mayWheel = how.wheel && pattern.known >= CALLS.wheel.learnt && away >= rest.near;
    if (building) {
      if (s.taken) return self;
      const mayBall = how.ball && now - s.left.ball >= (self.said.ball.no ? CALLS.ball.rest : CALLS.ball.first);
      const early = s.climbs !== null && song.build < CALLS.ball.late && !near;
      if (early && mayBall && (s.climbs || !mayWheel)) come('ball', song, 'a build');
      else if (mayWheel && (near || song.build >= CALLS.wheel.build)) come('wheel', song, 'a drop is near');
    } else if (!mayWheel) return self;
    else if (fell) {
      if (song.fell.beat >= 1 || away < rest.drop) return self;
      come('wheel', song, 'the drop', 'after', pos - song.fell.beat + CALLS.wheel.after);
    } else if (near) come('wheel', song, 'a drop is known');
    else if (began && away >= rest.groove) come('wheel', song, 'the loop runs', 'run');
    return self;
  }
  forget(null);
  return self;
}

const asked = callWord(askedWords(globalThis.location?.search).find((w) => w.startsWith('call:'))?.slice(5));
const how = { busy: false, ball: true, wheel: true, near: null, ballThere: false, wheelThere: false };

export function stepCalls(ctx, frame) {
  const calls = (ctx.calls ??= createCalls(asked));
  if (frame.whole === true) { calls.none('a still'); return; } // (a picture that stands has no song)
  if (!ctx.score || !ctx.pattern) return;
  const show = showOn(ctx);
  const zoom = frame.vj?.zoom?.stage ?? null;
  how.busy = (show !== null && show !== 'stand') || zoom !== null || frame.vj?.warp?.kind === 'ink';
  how.ball = ctx.ballFits !== false;
  how.wheel = ctx.wheelFits !== false;
  how.near = frame.known?.drop ?? null;
  how.ballThere = ctx.arc?.mirror === true;
  how.wheelThere = ctx.wheel > 0;
  calls.step(ctx.score, ctx.pattern, how);
}
