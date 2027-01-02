/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How a song builds its scene. It begins as it is, with nothing held back; then every new part of it puts one thing on top, and that stays. A drop that falls while nothing is on
// top yet brings the first one with it. Each thing plays one voice of the music that nothing else on top plays. When there are as many as a picture carries, the next part gives one
// of them its next form instead. One thing is a guest: it comes for the part that calls for it most, beside those
// that stay, and leaves with the next (`GUEST`). And what stands at both sides of the way keeps its place among those
// that stay, but goes back into the ground with the next part and comes again with its own or with a drop
// (`WAYSIDE`).
// The ball of mirrors is a guest of its own: it is there while it is called (../vj/ball-or-wheel.js), also where nothing
// else is on top yet, and the other guest makes room for it first.
//
//   VOICES   the things, each with what it plays (a measure of ./arc-parts.js) and the music that calls it:
//     waves    the kick: light that runs over whatever the ground is made of, a pattern in its wake
//     rows     the snare: bodies that stand on both sides of the way, each pair answering the one before
//     sparks   the hats: a field of small lights on every surface, others with each hat
//     bows     the bass: great bows behind the centre, as many alight as there is bass
//     tune     the melody: a line in the sky that draws it
//     moons    the bar: companions of the centre piece that step round it; the guest
//   Which comes is what the new part brought (what of its voices rose), then the song's mood; the seed only breaks ties. A part heard before adds nothing: its own
//   thing steps to the front, at once. Where the player tells how long the song is, everything is there by `ARC.by` of it, so a short song adds faster and a page
//   opened in the middle, or whose player jumps on, begins with as much as belongs there; a stream goes by the parts alone. Another scene keeps the count and which voices play, and draws them its own way.
//
//   createArc()   `step({ dt, parts, score, seed, at, length, count, guest, call })` (`at` and `length` the player's place and the song's length in seconds, or null; `count` how many things
//                 were there at this place the last time the song was heard, or null, `guest` whether the guest was there as the part that plays now began, or null, ./arc-known.js;
//                 `call` whether the ball of mirrors is to be there), and then
//     `things`   `[{ voice, step, came, key, front, left }]` in the order they came, the guest last (the ball of
//                mirrors is one too, with `body: 'mirror'`): `step` its form counted from 0, `came` the beat it (or its form) came on, `front`
//                whether the part that plays is the one that brought it, `left` the beat the guest left on (it is
//                there for `GUEST.go` beats more) or the columns did (`WAYSIDE.go`; they keep their place), null for
//                all that is there
//     `kept`     how many of them stay; `visit` whether the guest is there and has not left, null while the ball of
//                mirrors has its place; `mirror` whether that is there, also while it leaves
//     `unison`   0 to 1: how far all of them play as one (a drop's first beats, twice as long at the biggest drop yet); `answer` after that, 0 to 1: they take turns beat by beat
//     `added`    the thing that came in this step, or null
//     `reset()`

import { fitOf } from './forms.js';
import { clamp } from '../num.js';

export const ARC = Object.freeze({
  /** The things a picture carries before one of them changes instead. */
  full: 5,
  /** The share of a song by which all have come. */
  by: 0.62,
  /** The most that come with one part, where a short song leaves no time for one by one. */
  atOnce: 2,
  /** A song in which nothing new has come for so many beats: the next phrase counts as a part; half as many when it is two
   * things behind its length, a third when three, twice as many when it is ahead. */
  long: 96,
  phrase: 16,
  /** In a stream a part that comes back adds after so many parts that added nothing. */
  idle: 2,
  /** A place in the song so many seconds from the last one told is a jump. */
  jump: 6,
  /** The beats all play as one on a drop, and on the biggest yet; then the beats they answer each other. */
  unison: Object.freeze([4, 8]),
  answer: 16,
  /** A drop is the biggest yet when it is this near to the loudest one before it. */
  big: 0.97,
  /** What weighs how much in the choice: what rose with the part, how much of it there is, the mood, the seed; and each form a thing has had already. */
  weigh: Object.freeze({ rise: 1, there: 0.35, mood: 0.7, seed: 0.06, had: 0.5 }),
});

/** The thing that comes and goes. A drop calls it, and a part that is as loud as the song has been (`loud` of its loudest) and louder than the one before: by `rise` when it has just
 * been there, by less the longer it was away; after `away` beats any phrase as loud as that will do. It is away for `rest` beats at the least. It leaves with the first part that
 * begins once it has been there for `least` beats (a drop keeps it), after `most` beats with the phrase, with the bar after `long` seconds at any speed, after
 * `still` where no beat is heard, and takes `go` beats to be gone. */
export const GUEST = Object.freeze({ voice: 'moons', loud: 0.9, rise: 0.15, away: 192, rest: 48, least: 32, most: 64, long: 45, still: 30, go: 4 });

/** What stands at both sides of the way. It is there while the part plays that called it, for `least` beats at the
 * least and `most` at the most, no longer than the guest where no beat is heard or a song is slow, and takes `go`
 * beats to be gone; a drop keeps it. It comes again with that part, or with a drop, once it has been away for `rest`
 * beats, and has its next form only then. While nothing else is on top it stays. */
export const WAYSIDE = Object.freeze({ voice: 'rows', least: 16, most: 64, rest: 48, go: 5 });

const voice = (plays, by) => Object.freeze({ plays, by: Object.freeze(by) });
export const VOICES = Object.freeze({
  waves: voice('kick', { bass: 1, dense: 0.8, tune: 0.2 }),
  rows: voice('snare', { tempo: 0.75, loud: 0.9, minor: 1 }),
  sparks: voice('hats', { bright: 1, dense: 1, bass: 0.3 }),
  bows: voice('bass', { hum: 1, bass: 0.9, bright: 0.2 }),
  tune: voice('tune', { tune: 1, dense: 0.2, hum: 0.6 }),
  moons: voice('loud', { minor: 0, tempo: 0.3, loud: 0.5 }),
});
export const NAMES = Object.freeze(Object.keys(VOICES));

/** A number in [0, 1) of the seed's for the voice `i` and the choice `n`. */
const tie = (seed, i, n) => { const x = Math.sin(seed * 12.9898 + i * 78.233 + n * 37.719) * 43758.5453; return x - Math.floor(x); };

export function createArc() {
  const out = { things: [], kept: 0, visit: false, mirror: false, unison: 0, answer: 0, added: null };
  const s = {};
  const guest = { voice: GUEST.voice, step: -1, came: 0, key: 0, front: false, left: null };
  const ball = { ...guest, body: 'mirror' };
  // the thing of `WAYSIDE`, null before it comes; which part calls it (`key`, as the `no`th), the time it came
  // (`since`), whether its part is `over`
  const side = {};
  function reset() {
    out.things.length = 0;
    Object.assign(out, { kept: 0, visit: false, mirror: false, unison: 0, answer: 0, added: null });
    Object.assign(guest, { step: -1, came: 0, left: null });
    Object.assign(ball, { step: -1, came: 0, left: null });
    Object.assign(side, { thing: null, key: 0, no: 0, since: 0, over: false });
    Object.assign(s, { peak: 0, away: null, since: 0, songs: null, no: 0, last: 0, idle: 0, n: 0, begun: false, heard: 0, fell: 0, dropAt: -1e9, loud: 0, best: 0, big: false, pos: null, from: null, at: null });
  }
  reset();
  const here = () => out.things[out.things.length - 1] === guest;
  const kept = () => out.things.length - (here() || out.mirror ? 1 : 0);
  const rested = (pos) => side.thing.left !== null && pos - side.thing.left >= WAYSIDE.rest;

  /** Which voice a part that brought `rise` calls: one that is not there yet, or, when the picture is full, one that is and changes. */
  function choose(parts, mood, seed, pos) {
    const full = kept() >= ARC.full;
    let best = null;
    let most = -Infinity;
    NAMES.forEach((name, i) => {
      if (name === GUEST.voice) return;
      const there = out.things.find((x) => x.voice === name);
      if (full ? !there || (there === side.thing && !rested(pos)) : there) return;
      const { plays, by } = VOICES[name];
      const w = ARC.weigh;
      const v = w.rise * clamp(parts.rise[plays] ?? 0) + w.there * (parts.voices[plays] ?? 0) + w.mood * fitOf(by, mood) + w.seed * tie(seed, i, s.n) - (there ? w.had * there.step + (there === out.added ? 9 : 0) : 0);
      if (v > most) { most = v; best = name; }
    });
    return best;
  }

  function add(parts, score, seed, pos) {
    const name = choose(parts, score.heard, seed, pos);
    if (!name) return;
    s.n++;
    const there = out.things.find((x) => x.voice === name);
    if (there) Object.assign(there, { step: there.step + 1, came: pos, key: parts.key, left: null });
    const made = there ?? { voice: name, step: 0, came: pos, key: parts.key, front: true, left: null };
    if (!there) out.things.splice(kept(), 0, made);
    if (name === WAYSIDE.voice) {
      Object.assign(side, { thing: made, key: parts.key, no: parts.no, since: score.now ?? 0, over: false });
    }
    out.added = made;
  }

  /** The guest comes (`ago` beats back), and goes. */
  function invite(parts, score, ago = 0) {
    const { pos } = score;
    s.since = score.now ?? 0;
    if (!here()) out.things.push(guest);
    Object.assign(guest, { step: guest.step + 1, came: pos - ago, key: parts.key, left: null });
    out.visit = true;
  }
  function part(pos) {
    guest.left = pos;
    s.away = pos;
    out.visit = false;
  }
  /** The ball of mirrors comes on the first beat (`beat`) from which it is `called` and its place is free, and takes as
   * long to go as the guest. */
  function serve(called, parts, pos, beat) {
    if (!out.mirror) {
      if (!called || !beat || here()) return;
      out.things.push(ball);
      out.mirror = true;
      Object.assign(ball, { step: ball.step + 1, came: Math.floor(pos), key: parts.key, left: null });
      return;
    }
    if (!called) ball.left ??= pos;
    if (ball.left === null || pos - ball.left < GUEST.go) return;
    out.things.pop();
    out.mirror = false;
  }
  /** Whether this moment calls the guest, or sends it away: a part `began`, a drop `fell`, a phrase begins (`line`). Where the song was heard before the record says whether it
   * was there as a part began (`had`); what falls inside a part is heard as at a first play. Where the ball of mirrors
   * has its place (`taken`) it leaves, and does not come. */
  function host(parts, score, had, began, fell, line, taken) {
    const { pos } = score;
    const told = began && !fell && had !== null;
    const { loud = 0 } = parts.voices;
    s.peak = Math.max(s.peak, loud);
    if (out.visit) {
      const been = pos - guest.came;
      if (taken || (told ? !had : began && !fell && been >= GUEST.least) || (line && been >= GUEST.most)) part(pos);
      else {
        const long = (score.now ?? 0) - s.since;
        if (score.beat > 0.5 ? long >= GUEST.long && Math.floor(pos / 4) !== Math.floor((s.pos ?? pos) / 4) : long >= GUEST.still) part(pos); // (no beat, no line to wait for)
      }
      return;
    }
    if (here() && pos - guest.left >= GUEST.go) out.things.pop();
    if (taken) return;
    const away = pos - s.away;
    if (!out.things.length || away < GUEST.rest * (told ? 0.5 : 1)) return;
    if (told) { if (had) invite(parts, score); return; }
    const need = GUEST.rise * (1 - away / GUEST.away);
    if (fell || (loud >= s.peak * GUEST.loud && ((began && parts.rise.loud > Math.max(need, 0)) || (line && need <= 0)))) invite(parts, score);
  }

  /** What stands at both sides of the way goes, and comes again, as a part `began`, a drop `fell` or a bar begins. */
  function tend(parts, score, began, fell, bar) {
    const { thing } = side;
    const { pos } = score;
    if (!thing) return;
    // (its part may be told for one heard before some bars late)
    if (parts.known && side.no === parts.no) side.key = parts.key;
    if (thing.left === null) {
      if (kept() < 2) return;
      const been = pos - thing.came;
      const long = (score.now ?? 0) - side.since;
      if (began && been > 0) side.over = !fell;
      const full = bar && (been > WAYSIDE.most - 4 || long >= GUEST.long);
      const over = side.over && (bar || began) && been >= WAYSIDE.least;
      if (score.beat > 0.5 ? full || over : long >= GUEST.still) thing.left = pos;
    } else if (rested(pos) && (fell || (parts.key === side.key && (began || parts.known)))) {
      Object.assign(thing, { came: pos, left: null });
      Object.assign(side, { since: score.now ?? 0, over: false });
    }
  }

  function step({ parts, score, seed = 0, at = null, length = null, count = null, guest: had = null, call = false }) {
    out.added = null;
    out.visit ??= false;
    if (s.songs !== score.songs) { reset(); s.songs = score.songs; }
    const pos = score.pos;
    const taken = call || out.mirror;
    if (score.slip) {
      s.last += score.slip; s.dropAt += score.slip;
      if (s.away !== null) s.away += score.slip;
      for (const x of out.things) { x.came += score.slip; if ((x.left ?? null) !== null) x.left += score.slip; }
    }
    s.away ??= pos;
    // where in the song the page was opened, or where its player jumped to (a page that was away comes back at another place too)
    if (at !== null) {
      if (s.from === null || Math.abs(at - s.at) > ARC.jump) {
        s.from = at; s.begun = false;
        if (out.visit) part(pos);
        if (side.thing?.left === null && kept() > 1) side.thing.left = pos;
      }
      s.at = at;
    }
    const place = at !== null && length > 30 ? clamp(at / length) : null;
    const wanted = place === null ? null : Math.floor((place / ARC.by) * ARC.full + 0.35);
    if (score.beat > 0.3 || parts.no) s.heard = Math.max(s.heard, parts.no);
    const phrase = score.beat > 0.5 && Math.floor(pos / ARC.phrase) !== Math.floor((s.pos ?? pos) / ARC.phrase);
    const fell = score.fell.on && score.fell.no !== s.fell;
    const began = s.begun && parts.began && parts.no !== s.no;
    // a page opened in the middle of a song has what that place would have
    if (!s.begun && parts.no) {
      s.begun = true;
      s.no = parts.no;
      s.last = pos;
      if (place !== null && s.from > 25) {
        while (kept() < Math.min(count ?? wanted, ARC.full)) add(parts, score, seed, pos - 64);
        // (what stands beside the way is not seen there before its part comes again, or a drop)
        if (side.thing?.came === pos - 64 && kept() > 1) side.thing.left = pos - 64;
        if (had && out.things.length && !taken) invite(parts, score, GUEST.least);
      }
      out.added = null;
    } else if (began) {
      s.no = parts.no;
      const behind = wanted === null ? 0 : wanted - s.n;
      let n = parts.back ? (wanted === null ? (++s.idle > ARC.idle ? 1 : 0) : behind > 0 ? 1 : 0) : 1 + (behind > 1 ? 1 : 0);
      if (n) { s.idle = 0; s.last = pos; }
      for (n = Math.min(n, ARC.atOnce); n > 0; n--) add(parts, score, seed, pos);
    } else if (s.begun && pos - s.last >= ARC.long / (wanted === null ? 1 : clamp(wanted - s.n, 0.5, 3)) && phrase) {
      s.last = pos;
      add(parts, score, seed, pos);
    }
    // a drop: all as one, and then in turns; one that falls while nothing is on top brings the first thing with it
    const bare = kept() === 0;
    if (fell) {
      s.fell = score.fell.no; s.dropAt = pos; s.loud = 0; s.big = false;
      if (bare) { s.last = pos; add(parts, score, seed, pos); }
    }
    tend(parts, score, began, fell, Math.floor(pos / 4) !== Math.floor((s.pos ?? pos) / 4));
    serve(call, parts, pos, s.pos === null || Math.floor(pos) !== Math.floor(s.pos));
    if (!bare) host(parts, score, had, began, fell, phrase, taken);
    if (taken && !out.visit) out.visit = null; // (who would be there without it, nobody knows)
    for (const x of out.things) x.front = x.key === parts.key;

    const since = pos - s.dropAt;
    if (since >= 0 && since < 2.5) {
      s.loud = Math.max(s.loud, parts.voices.loud);
      if (since > 1.5 && !s.big && s.loud >= s.best * ARC.big) { s.big = true; s.best = Math.max(s.best, s.loud); }
    }
    const one = ARC.unison[s.big ? 1 : 0];
    const on = score.fell.on && since >= 0 && !score.quiet;
    out.unison = on && since < one ? 1 : 0;
    out.answer = on && since >= one && since < one + ARC.answer ? 1 : 0;
    s.pos = pos;
    out.kept = kept();
    return out;
  }
  return Object.assign(out, { step, reset });
}
