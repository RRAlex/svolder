/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The song as a drawn place plays it: one seam for all of them. The world runtime steps the one of the page (worlds/index.js), whatever
// world is on show, so a scene that begins in the middle of a drop knows of it; kit.js and kind-kit.js hand it on. It hears the song
// itself: the hits of a layer's cable (vj/patch-view.js) are the layer's own. It measures
// nothing: the parts, the beat, the music's own one and the hits are the director's, the VJ's and the rhythm's, put together here
// into what a scene that acts needs to know: how far a build is, when the drop fell, how deep a break is, and where the beat is.
//
// Everything is told for the frame's own time. The seam keeps a log of the last seconds, so while the VJ holds the time (bullet), jumps
// back (stutter) or runs it backwards (rewind, vj/timewarp.js) a scene that is drawn from these numbers holds, jumps and runs back with it.
//
//   createScore()   `step(frame)`, `reset()`, `write(uniforms)`, `uniforms(S, T)` (what `write` fills) and, rewritten in place each step:
//     `part`     'quiet' (no beat), 'groove', 'build', 'drop' or 'break'
//     `now`      the song's clock at the frame's time, seconds: what `at` below is on
//     `pos`      the beat position, counted so that every fourth is the music's one (from a drop on its own one: nothing says it surer); `bps` the beats a second; `bar` the bar of the
//                phrase (0 to 7)
//     `build`    how far a build is, 0 to 1: it only grows while one goes on
//     `drop`     `{ no, on, sure, at, pos, age }`: the number of the last drop (0: none yet), whether it goes on, whether the director calls it
//                one too (it does so a few beats later), the second and the beat it fell on, its age in seconds
//     `fell`     the same drop for the show around the scene (vj/drop-room.js), by the song's own clock, whatever time is on show: `{ no, on, beat }`,
//                `on` whether the acts play it (act-row.js) and neither a break nor a silence longer than a breath is on, `beat` the beats since it fell
//     `down`     the age of the last downbeat, seconds
//     `turn`     the beats a pattern that begins now stays: `SCORE.turn` in a loud, dense part, a build and from a drop's hit, `SCORE.calm` in a calm
//                one. It changes on a bar's one only. `drop.figure` and `drop.slow` (for who goes half as fast, in Calm) are the pattern of the
//                drop that is on: `{ n, at, len }`, its number from the hit's 0, the beat since the hit it began on and its beats (`figureAt`)
//     `breath`   how far the song holds its breath, 0 to 1: the beat of nothing before a drop, a sudden stop
//     `rest`     how deep a break is, 0 to 1: the beat has gone and the level with it. Music that never had a beat is quiet, no break
//     `beat`     how surely a beat plays, 0 to 1
//     `kicks`, `snares`, `hats`   the last hits, newest first: `{ at, age, amp, n, lead }`. A kick or a snare that the bar has had in this place
//                is there `lead` seconds before it sounds, its age below 0 until it does: what is to land on it can start
//     `slip`     beats the count jumped by in this step (another tempo, another one): what is planned for a beat goes along
//     `tellDrop(ahead)`  a drop falls in so many beats, by the song's own clock: the song was heard before (arc-known.js)
//     `run`      grows with every `reset`, `songs` with every song that ends
//     `level`    the Motion level; `quiet` whether nothing may answer the music (paused, muted, Still)
//     `held`     whether the time is held or runs back
//     `form`     how far the visit on show has gone over from the place's first form to its second (./forms.js), 0 to 1: begun by a
//                change of section or late in the visit by a phrase, even in beats, whole on a bar's one
//     `far`      how big the change of the music is that takes it over, `TURN.least` to 1: how far what can go part of the way should go. It is
//                heard in the first bars of the change and stands from then on
//     `mood`     the song's character over its last bars, 0 to 1 each (./mood.js `MEASURES`: bass, bright, dense, loud, tempo, minor, tune, hum),
//                with `sure`: how much of the song it knows, with a kick, another beat or none. While it knows too little, they are the visit's seed's own
//   `before(place, seed)`, `been(place, seed, form)`   the form the last visit of a place in this song began in (null: none yet), and that the
//             visit `seed` begins in `form` now; asked again for a visit that has begun, `before` answers as it did then (./forms.js)
//   `visit(goes, seed)`   a visit begins now; `goes` whether its place has a second form, `seed` what its measures are made up from
//                while nothing is known
//   `stay(on)`   while on, a visit that goes over from one form to the other waits (something stands in the form on show)
//   `heard`    the measures as they are heard now, whatever time is on show: a place that is made ahead chooses by them (./mood.js `moodOf`)
//   `lately`   the same over the last beats alone, `side` which side has been louder in them (-1 the left, 1 the right), and `tune` the melody's line
//              (./arc-tune.js `at`): what a drop's next figure is chosen by (./figures.js)
//
// The uniforms: `song` (build, the drop's age, the last downbeat's age, rest), `beat` (the beat's phase, the bar's phase, the bar of the
// phrase, how surely it plays), `kick`, `snare` and `hat` (age, strength, number, the age of the one before), `mood` (bass, bright, dense, loud)
// and `tone` (tempo, minor, tune, hum).

import { DROP as ROOM } from '../vj/drop-room.js';
import { createTune } from './arc-tune.js';
import { TURN } from './forms.js';
import { MEASURES, createMood, moodFor } from './mood.js';
import { clamp, mod, smooth } from '../num.js';

export const SCORE = Object.freeze({
  /** How long before it sounds an expected hit is announced, seconds; how likely it must be; how near a heard one must fall to be it. */
  leadS: 0.24,
  sure: 0.5,
  matchS: 0.13,
  /** An expected hit that did not come fades from here over so long, seconds. */
  missS: 0.05,
  missFadeS: 0.12,
  /** The phrase a build is thought to end on, and the least of it, beats. */
  phrase: 32,
  buildLeast: 20,
  /** The VJ's tension alone takes a build this far. */
  tense: 0.6,
  /** A build that begins in a break is believed at once this much; one in a song that plays on has to rise first. */
  fromBreak: 0.7,
  /** A snare roll: so many snares a second and at most so many kicks in the bar. A bar with more kicks than that plays on: no build. */
  roll: Object.freeze([2.5, 1]),
  /** The drop is heard on its one when a kick there is so many times as loud as the seconds before it and as the loudest of the last beats, at the end of a build (this far on). A kick
   * that ends a break is one when the level is then back where it was before (this share of it): a build begins softer. */
  jump: 1.25,
  over: 1.15,
  /** One the director hears first begins on the next beat; its one is the last such kick, when that is so many beats back at most. */
  since: 7,
  loud: 0.3,
  ripe: 0.75,
  again: 0.95,
  /** A song that beat holds its breath when its level is under this share of what it was; the kick that ends so many beats of it is a drop. */
  silent: 0.12,
  gap: Object.freeze([0.55, 9]),
  /** The beats in which the director has to call it a drop too, those it has for one that is remembered, and the most a drop is played, beats. */
  proof: 9,
  proofTold: 18,
  /** One the director has not called a drop is played when a build this far on came before it (act-row.js). */
  built: 0.25,
  dropBeats: 64,
  /** The beats an act of a drop stays before the next one, in every place: while the music is loud and dense, and while it is calm. */
  turn: 4,
  calm: 8,
  /** Loud and dense: the level over this share of the song's top and at least `full`, and so many drum hits a beat. Calm: under either of the lower
   * ones. Between them it stays what it was. The other reading has to hold so many beats before it counts. */
  loudShare: Object.freeze([0.6, 0.72]),
  full: 0.22,
  hits: Object.freeze([0.7, 0.9]),
  hold: 4,
  /** A break: so many beats without a kick or a snare and the level under this share of its top, or so many beats far under it (longer in a build);
   * it is over when the level is back at a share of that top (after a small fall, after a deep one), or when it has risen from its lowest and the
   * drums are in it. */
  noHit: 3,
  fallen: 0.62,
  low: 0.4,
  lowBeats: Object.freeze([1.5, 5]),
  back: Object.freeze([0.72, 0.5]),
  risen: 1.3,
  drums: 4,
  hadBeats: 16,
  /** A break this long is quiet music, beats. */
  breakMost: 128,
  /** Music without a kick makes the song known as well, so many beats after the last one: each beat of its tempo counts, and with no tempo this many a
   * second. Sound that stands still for so many seconds is a stream that stalls and counts nothing. */
  plain: 8,
  plainS: 1,
  stallS: 0.5,
});

const HITS = 20;
const SLOTS = 480;
/** The least between two entries of the log, seconds. */
const LOG_S = 1 / 48;
const [TIME, NOW, POS, BPS, BUILD, REST, BEAT, PART, DROP, DROP_ON, DROP_AT, DROP_POS, BAR, DROP_SURE, BREATH, FORM, FAR, SURE, KEY, TURN_NOW] = Array(20).keys();
/** The log's three numbers of each count of figures (number, beat since the hit, beats), and where the measures begin. */
const [FIGURE, SLOW, MOOD_AT] = [20, 23, 26];
const N = MOOD_AT + MEASURES.length;
const PARTS = Object.freeze(['quiet', 'groove', 'build', 'drop', 'break']);
const NONE = Object.freeze([]);
const NO_DIRECTOR = Object.freeze({});
const AGES = 99;

const ease = (dt, s) => 1 - Math.exp(-dt / s);

const ON = { n: 0, b: 0, len: 0 };
const say = (n, b, len) => { ON.n = n; ON.b = b; ON.len = len; return ON; };
/** The figure of the drop that is on at `x` beats since its hit: `{ n, b, len }`, its number, the beat in it and its beats. `calm` asks for the count
 * that goes half as fast. A `turn` of the caller's own, and a song that counts no figures, have every figure that long. One that has not begun is
 * thought to stay as long as the song says now. The answer is one object, written again by the next call. */
export function figureAt(song, x, calm = false, turn = SCORE.turn) {
  const slow = calm ? 2 : 1;
  const f = turn === SCORE.turn ? (calm ? song.drop.slow : song.drop.figure) : null;
  if (!f) {
    const len = turn * slow;
    const n = Math.max(0, Math.floor(x / len));
    return say(n, x - n * len, len);
  }
  if (x < f.at + f.len) {
    // (a place that joins late, or looks back: the one before)
    const back = x < f.at ? Math.min(f.n, Math.ceil((f.at - x) / f.len)) : 0;
    return say(f.n - back, x - f.at + back * f.len, f.len);
  }
  const len = (song.turn ?? turn) * slow;
  const on = Math.floor((x - f.at - f.len) / len);
  return say(f.n + 1 + on, x - f.at - f.len - on * len, len);
}

export function createScore() {
  const list = () => Array.from({ length: HITS }, () => ({ at: -AGES, age: AGES, amp: 0, n: -1, lead: 0, known: true, eighth: NaN }));
  const log = new Float64Array(SLOTS * N);
  const ring = { head: 0, size: 0 };
  const live = new Float64Array(N);
  const peaks = new Float64Array(4); // the loudest of each of the last beats, from half a beat before it
  const s = {};
  const mood = createMood();
  /** The last visit of each place in this song: its seed, the form it began in and the one before it. */
  const been = new Map();
  const heardThen = { ...mood.now }; // the measures as they were heard at the frame's time
  const input = { raw: null, hits: 0, bpm: 120, harmony: null, beaten: false, plain: 0, on: false };
  const Q = {
    heard: mood.now, lately: mood.lately, side: 0, tune: createTune(),
    part: 'quiet', now: 0, pos: 0, bps: 2, bar: 0, build: 0, breath: 0, rest: 0, beat: 0, down: AGES, level: 1, quiet: true, held: false, run: 0, songs: 0, form: 0, far: TURN.least, mood: { ...mood.now },
    turn: SCORE.calm,
    drop: { no: 0, on: false, sure: false, at: -AGES, pos: -AGES, age: AGES, figure: { n: 0, at: 0, len: SCORE.turn }, slow: { n: 0, at: 0, len: SCORE.turn * 2 } },
    fell: { no: 0, on: false, beat: AGES },
    kicks: list(), snares: list(), hats: list(),
  };

  Q.reset = () => {
    Q.run++;
    Q.slip = 0;
    Object.assign(s, { clock: 0, last: null, pos: null, fading: false, drop: 0, played: 0 });
    Q.visit(false, 0);
    forget();
    ring.head = 0;
    ring.size = 0;
    live.fill(0);
    for (const hits of [Q.kicks, Q.snares, Q.hats]) for (const h of hits) Object.assign(h, { at: -AGES, age: AGES, amp: 0, n: -1, lead: 0, known: true, eighth: NaN });
    Object.assign(Q, { part: 'quiet', now: 0, pos: 0, bps: 2, bar: 0, build: 0, breath: 0, rest: 0, beat: 0, down: AGES, level: 1, quiet: true, held: false });
    Object.assign(Q.drop, { no: 0, on: false, sure: false, at: -AGES, pos: -AGES, age: AGES });
    Q.turn = SCORE.calm;
    Object.assign(Q.fell, { no: 0, on: false, beat: AGES });
  };
  /** What is known of the song goes: another one begins. */
  function forget() {
    Q.songs++;
    mood.forget();
    been.clear();
    Object.assign(s, {
      partWas: null, building: false, believed: 0, from: 0, build: 0, rest: 0, restFor: 0, beat: 0, had: 0, plain: 0, untold: false, bpmWas: null, sound: 0, stood: 0, hitPos: -AGES, leap: -AGES, slow: 0, bar: null, barKicks: 0, barSnares: 0,
      oneKnown: false, phrase: null, rolling: false, kicking: false, dropOn: false, dropAt: -AGES, dropPos: -AGES, dropSure: false, met: false, gone: 0, due: null, told: null, knownDrop: 0, one: 0, own: false,
      mean: 0, peak: 0, ended: -AGES, topWas: 0, half: null, hush: 0, breath: 0, lowFor: 0, resting: false, restTop: 0, restLow: 0,
      vol: 0, top: 0, rate: 0, full: false, against: 0, turn: SCORE.calm, turnBar: null,
      figure: { n: 0, at: 0, len: SCORE.turn }, halved: { n: 0, at: 0, len: SCORE.turn * 2 },
    });
  }
  Q.tellDrop = (ahead) => { s.told = Math.round((s.pos ?? 0) + ahead); };
  Q.before = (place, seed) => {
    const last = been.get(place);
    return !last ? null : last.seed === seed ? last.before : last.form;
  };
  Q.been = (place, seed, form) => {
    const last = been.get(place);
    if (last?.seed !== seed) been.set(place, { seed, form, before: last?.form ?? null });
  };
  Q.stay = (on) => { s.stays = on; };
  Q.visit = (goes, seed) => {
    Object.assign(s, { goes, seed, stays: false, form: 0, far: TURN.least, came: null, formTo: null, formFrom: null, formPos: null });
    Q.form = 0;
    Q.far = TURN.least;
    live[FORM] = 0;
    live[FAR] = TURN.least;
    // (time that runs back past its beginning finds it at its beginning)
    for (let k = 0; k < SLOTS; k++) { log[k * N + FORM] = 0; log[k * N + FAR] = TURN.least; }
    moodFor(Q.mood, heardThen, seed);
  };
  Q.reset();

  const push = (hits, at, amp, lead, known, eighth) => {
    const h = hits.pop();
    h.n = hits[0].n + 1;
    h.at = at;
    h.amp = amp;
    h.lead = lead;
    h.known = known;
    h.eighth = eighth;
    hits.unshift(h);
  };

  /** A hit that was heard: the one expected here, or a new one. */
  function heard(hits, now, amp) {
    for (let i = 0; i < 2; i++) {
      const h = hits[i];
      if (Math.abs(now - h.at) > SCORE.matchS) continue;
      if (!h.known) { h.known = true; h.amp = Math.max(h.amp * 0.6, amp); }
      return;
    }
    // (one still on its way in is of a later eighth: the new one goes under it, so its own beat stays the newest)
    push(hits, now, amp, 0, true, NaN);
    if (hits[1].at > now) {
      const a = hits[0]; const b = hits[1];
      hits[0] = b; hits[1] = a;
      const n = a.n; a.n = b.n; b.n = n;
    }
  }

  /** The hits the bar has had on the eighth that comes next. */
  function expect(hits, likely, count, bps, now, level) {
    const next = Math.floor(count * 2 + 1e-6) + 1;
    const to = (next / 2 - count) / bps;
    const p = likely[mod(next, 8)];
    if (to > SCORE.leadS || p < SCORE.sure) return;
    for (let i = 0; i < 2; i++) if (hits[i].eighth === next || Math.abs(hits[i].at - now - to) < 0.09) return;
    push(hits, now + to, (0.5 + 0.5 * p) * level, to, false, next);
  }

  function restart(f, len) {
    f.n = 0;
    f.at = 0;
    f.len = len;
  }

  /** The drop falls at `now`, on the beat `pos`; `one` the beat known to be the song's own one, or null. */
  function begin(now, pos, sure, one) {
    s.drop++;
    // what the count was off by, it is put right by
    const off = one === null ? 0 : mod(Math.round(one), 4);
    if (off) { s.own = true; s.one = mod(s.one + off, 4); s.pos -= off; pos -= off; Q.slip -= off; s.from -= off; s.hitPos -= off; s.leap -= off; s.ended -= off; along(-off); }
    s.dropOn = true;
    s.dropPos = Math.round(pos);
    s.dropAt = now;
    s.dropSure = sure;
    // (a drop never waits: its first figure begins on the hit and turns fast, whatever was read before it)
    s.full = true;
    s.against = 0;
    s.turn = SCORE.turn;
    restart(s.figure, SCORE.turn);
    restart(s.halved, SCORE.turn * 2);
    s.gone = 0;
    s.met = true;
    s.due = null;
    s.told = null;
  }

  /** The count jumped by `beats`: the visit's numbers go along. */
  function along(beats) {
    if (s.came !== null) s.came += beats;
    if (s.formPos !== null) s.formPos += beats;
    if (s.formFrom !== null) s.formFrom += beats;
    if (s.formTo !== null) s.formTo += beats;
  }

  /** The visit goes over from one form to the other: at the beat `pos`, `turns` whether the section changes now, `phrase` whether a phrase the music is
   * sure of begins now, `sure` whether the music's one is known. A drop's first beats are its act's: a change due there begins after them, and
   * one on its way stands still. */
  function goOver(pos, turns, phrase, sure, level, quiet) {
    s.came ??= pos;
    const was = s.formPos ?? pos;
    s.formPos = pos;
    if (!s.goes || s.form >= 1) return;
    const kept = s.stays || (s.dropOn && pos - s.dropPos < ROOM.form);
    if (s.formFrom === null) {
      const stood = pos - s.came + 0.5; // (a visit begins on a bar's one, or as near as a frame can)
      if (quiet || !((turns && stood >= TURN.after * 4) || (phrase && stood >= TURN.late * 4))) return;
      s.formFrom = pos;
    }
    // (how big the change of the music is is heard where it is, whether the place may go over yet or not)
    if (!quiet && pos - s.formFrom < TURN.heard * 4) s.far = Math.max(s.far, TURN.least + (1 - TURN.least) * mood.change);
    if (quiet || kept) { if (s.formTo !== null) s.formTo += pos - was; return; } // (it waits while nothing may answer)
    s.formTo ??= pos + TURN.over * 4 * (level < 1 ? TURN.calm : 1);
    if (sure) { s.formTo = Math.round(s.formTo / 4) * 4; if (s.formTo - pos < 1 && s.form < 0.9) s.formTo += 4; }
    if (pos >= s.formTo) s.form = 1;
    else if (pos > was) s.form = Math.max(s.form, 1 - ((1 - s.form) * (s.formTo - pos)) / (s.formTo - was));
  }

  /** Loud and dense, or calm, by what is heard; and from a bar's one, how long a pattern that begins stays. `beats` what has passed. */
  function weigh(beats, pos, loud, hits, still, rising) {
    s.vol += (loud - s.vol) * (1 - Math.exp(-beats));
    s.top = Math.max(s.vol, s.top * Math.exp(-beats / 192));
    s.rate = s.rate * Math.exp(-beats / SCORE.hold) + hits / SCORE.hold;
    const share = s.vol / Math.max(s.top, 1e-3);
    const is = still ? false : rising ? true
      : share >= SCORE.loudShare[1] && s.vol >= SCORE.full && s.rate >= SCORE.hits[1] ? true
        : share < SCORE.loudShare[0] || s.vol < SCORE.full || s.rate < SCORE.hits[0] ? false : s.full;
    s.against = is === s.full ? 0 : s.against + beats;
    // (a build waits for nothing but its bar's one; a song's first loud bars have nothing to hold against)
    if (is !== s.full && (rising || s.against >= SCORE.hold)) { s.full = is; s.against = 0; }
    const bar = Math.floor(pos / 4 + 1e-6);
    if (bar !== s.turnBar) { s.turnBar = bar; s.turn = s.full ? SCORE.turn : SCORE.calm; }
    if (!s.dropOn) return;
    countOn(s.figure, pos - s.dropPos, s.turn);
    countOn(s.halved, pos - s.dropPos, s.turn * 2);
  }

  /** What makes a song known whose kicks tell no beat: `input.plain`, the beats of this step that count for it (0: its kicks do, one has just fallen, or nothing
   * sounds), and `input.bpm`, its tempo: with none told, the one the song before left is not taken for its own. */
  function hearPlain(d, dt, bps, kick) {
    const sound = (input.raw?.loud ?? 0) + (input.raw?.cent ?? 0);
    s.stood = sound === s.sound ? s.stood + dt : 0;
    s.sound = sound;
    const timed = Number.isFinite(d.beatIn);
    input.plain = 0;
    if (kick || s.had >= 8) s.plain = 0;
    else if (input.on && s.stood <= SCORE.stallS) {
      const beats = dt * (timed ? bps : SCORE.plainS);
      s.plain += beats;
      if (s.plain > SCORE.plain) input.plain = beats;
    }
    s.untold = s.had < 8 && (s.untold || input.plain > 0); // (one stray kick does not bring the other song's tempo back)
    input.bpm = s.untold && !timed && d.bpm === s.bpmWas ? 120 : d.bpm || 120;
  }

  /** The figures of `f` that have begun by `x` beats since the hit, each `len` beats from its own beginning. */
  function countOn(f, x, len) {
    while (x >= f.at + f.len - 1e-6) { f.n++; f.at += f.len; f.len = len; }
  }

  function listen(frame) {
    const d = frame.director ?? NO_DIRECTOR;
    if (d.trackFade && !s.fading) forget();
    s.bpmWas ??= d.trackFade ? d.bpm ?? 120 : NaN; // (no song was before the page's first one)
    s.fading = Boolean(d.trackFade);
    const V = frame.vj ?? null;
    const rhythm = frame.rhythm?.song ? frame.rhythm : null;
    const had = rhythm?.song ?? null;
    if (Number.isFinite(d.time)) s.clock = d.time; else s.clock += Math.max(frame.dt ?? 0, 0);
    const now = s.clock;
    const dt = s.last === null ? 0 : clamp(now - s.last, 0, 0.25);
    s.last = now;
    const level = Math.min(V?.level ?? 1, frame.u?.light ?? 1);
    const quiet = Boolean(frame.cues?.mute || frame.cues?.pause) || d.still === true || level <= 0;
    const bps = clamp((d.bpm || 120) / 60, 0.5, 4);
    let count = rhythm && rhythm.pos !== 0 ? rhythm.pos : null;
    if (count === null) count = Number.isFinite(d.beatIn) ? Math.round((d.beat ?? 0) + d.beatIn * bps) - d.beatIn * bps : d.beat ?? now * bps;
    // the music's own one, or the last drop's while that goes on
    if (had && (!s.own || (!s.dropOn && s.rest > 0.5))) { s.own = false; s.one = had.one; }
    let pos = count - s.one;
    Q.slip = 0;
    if (s.pos !== null) {
      // the count jumped (another tempo, another one): what waits for a beat goes along
      const slip = Math.round(pos - s.pos - dt * bps);
      if (slip !== 0) { Q.slip = slip; s.from += slip; s.dropPos += slip; s.hitPos += slip; s.leap += slip; s.ended += slip; if (s.due !== null) s.due += slip; if (s.told !== null) s.told += slip; along(slip); }
    }
    s.pos = pos;

    // the hits, those to come first
    for (const hits of [Q.kicks, Q.snares]) for (let i = 0; i < 2; i++) if (!hits[i].known && hits[i].at > now) hits[i].at = now + (hits[i].eighth / 2 - count) / bps;
    if (had?.heard && !quiet && had.fast > 0.45 * had.top) {
      expect(Q.kicks, had.heard[0], count, bps, now, level);
      expect(Q.snares, had.heard[1], count, bps, now, level);
    }
    let kick = false;
    if (!quiet) {
      for (const e of frame.events ?? NONE) {
        if (e.type === 'kick') { heard(Q.kicks, now, clamp(e.amp ?? 1, 0.35, 1) * level); kick = true; s.barKicks++; s.had = Math.min(64, s.had + 1); s.hitPos = pos; } else if (e.type === 'snare') { heard(Q.snares, now, clamp(e.amp ?? 1, 0.35, 1) * level); s.barSnares++; s.hitPos = pos; } else if (e.type === 'hat') heard(Q.hats, now, clamp(e.amp ?? 1, 0.3, 1) * level);
      }
    }
    const bar = Math.floor(pos / 4);
    if (bar !== s.bar) {
      s.rolling = (s.barSnares * bps) / 4 >= SCORE.roll[0] && s.barKicks <= SCORE.roll[1];
      s.kicking = s.barKicks > SCORE.roll[1];
      s.barKicks = 0;
      s.barSnares = 0;
      s.bar = bar;
    }

    const part = V?.part ?? (d.section === 'intro' ? 'break' : d.section ?? 'break');
    const word = V?.partHeld === true ? part : null;
    const loud = frame.live?.raw?.loud ?? frame.u?.loud ?? 0;
    const off = pos - s.hitPos;

    // the breath: a song that beat is silent for a moment
    const silent = !quiet && s.had >= 8 && s.mean > 0.08 && loud < SCORE.silent * s.mean + 0.012;
    const held = s.hush;
    s.hush = silent ? s.hush + dt * bps : 0;
    const breathes = word === null && s.hush > 0.3 && s.hush < SCORE.gap[1];
    s.breath += ((breathes ? 1 : 0) - s.breath) * ease(dt, breathes ? 0.07 : 0.03);
    if (s.breath < 1e-3) s.breath = 0;

    // a build
    // (after a break the first hits are its beginning: the director is sure of it seconds later)
    const wakes = word === null && part === 'break' && d.pending === 'build' && s.had >= SCORE.hadBeats && off < 1;
    const building = (part === 'build' || wakes || (s.building && part === 'break' && d.pending === 'build')) && !quiet && !s.dropOn && (word === null || word === 'build');
    if (building) {
      if (!s.building) {
        s.from = word ? Math.ceil(pos / 4) * 4 : pos;
        s.believed = word ? 1 : (s.rest > 0.4 || s.partWas === 'break') && s.had >= SCORE.hadBeats ? SCORE.fromBreak : 0;
      }
      if (word) s.believed = 1;
      else if (had?.rising || s.rolling) s.believed += (1 - s.believed) * ease(dt, 1.2);
      else s.believed *= Math.exp(-dt / (s.kicking ? 2.5 : 30));
      const anchor = had?.anchor != null ? had.anchor - had.one : 0;
      const end = word ? s.from + SCORE.phrase : anchor + Math.ceil((s.from - anchor + SCORE.buildLeast) / SCORE.phrase) * SCORE.phrase;
      const phrase = pos < end ? 0.92 * clamp((pos - s.from) / (end - s.from)) : 0.92 + 0.08 * clamp((pos - end) / SCORE.phrase);
      const to = Math.max(word ? 0 : (V?.tension ?? 0) * SCORE.tense, phrase) * smooth(s.believed / 0.55);
      s.build += Math.max(0, to - s.build) * ease(dt, 0.35);
      if (s.believed < 0.12) s.build *= Math.exp(-dt / 2);
    } else {
      s.believed = 0;
      s.build *= Math.exp(-dt / (s.dropOn ? 0.15 : 1.2));
      if (s.build < 1e-3) s.build = 0;
    }
    s.building = building;
    s.partWas = quiet ? null : part;

    const half = Math.floor(pos + 0.5);
    if (half !== s.half) { peaks.copyWithin(1, 0); peaks[0] = s.peak; s.peak = 0; s.half = half; }
    s.peak = Math.max(s.peak, loud);

    // the drop: on its one when a kick there jumps out of what was before, else on the next one after the director hears it
    const leaps = kick && loud > SCORE.loud && loud > SCORE.jump * s.slow && s.peak > SCORE.over * Math.max(peaks[0], peaks[1], peaks[2], peaks[3]);
    if (leaps) { s.leap = pos - (mod(pos + 0.3, 1) - 0.3); if (s.rest > 0.5) s.ended = s.leap; }
    const again = word === null && Boolean(had) && pos - s.ended < 3 && had.fast > SCORE.again * s.topWas;
    // (the director's word in the middle of a build needs such a kick too: a hole in the frames looks like a drop to it)
    const coming = word === null && (d.pending === 'drop' || d.section === 'drop') && !(s.build > 0.1 && s.build < SCORE.ripe && pos - s.leap > SCORE.since);
    if (s.told !== null && (quiet || word !== null || s.dropOn || pos > s.told + 1)) s.told = null;
    if (s.told !== null && pos >= s.told) {
      // (one that fell here the last time the song was heard)
      begin(now - (pos - s.told) / bps, s.told, false, s.told);
      s.knownDrop = s.drop;
      pos = s.pos;
    } else if (word === null && !quiet && held >= SCORE.gap[0] && held <= SCORE.gap[1] && !silent && loud > SCORE.loud && loud > 0.85 * s.mean && !(s.dropOn && pos - s.dropPos < 16)) {
      // (after a breath, wherever the count thinks it is)
      begin(now, pos, coming || s.build > 0.3 || loud > SCORE.jump * s.mean, pos);
      pos = s.pos;
    } else if (!s.dropOn && !quiet) {
      if (word === 'drop') s.due ??= Math.ceil(pos / 4 - 1e-6) * 4;
      else if (word === null && leaps && !s.met && s.build > SCORE.ripe) {
        begin(now - Math.max(0, pos - s.leap) / bps, s.leap, coming, s.leap);
        pos = s.pos;
      } else if ((coming || again) && !s.met) s.due ??= Math.ceil(pos - 0.1);
      else if (word === null) s.due = null;
      if (s.due !== null && pos >= s.due) {
        begin(now - (pos - s.due) / bps, s.due, true, word === null && pos - s.leap < SCORE.since ? s.leap : null);
        pos = s.pos;
      }
    } else if (s.dropOn) {
      if (coming || word === 'drop') s.dropSure = true;
      const beats = pos - s.dropPos;
      if (!s.dropSure && beats > (s.knownDrop === s.drop ? SCORE.proofTold : SCORE.proof)) { s.dropOn = false; s.met = false; } else if (beats >= SCORE.dropBeats || quiet || (s.restFor > 2 && word === null) || (s.gone > 3 && s.dropSure && word === null) || (word !== null && word !== 'drop')) s.dropOn = false;
    }
    s.gone = coming ? 0 : s.gone + dt * bps;
    if (s.gone > 8 && !s.dropOn) s.met = false;
    // (a drop has its own beat: nothing rests at its start)
    if (s.dropOn && pos - s.dropPos < 4) { s.rest = 0; s.restFor = 0; }
    s.slow += (loud - s.slow) * ease(dt, loud > s.slow ? 1.6 : 0.8);
    if (!silent) s.mean += (loud - s.mean) * ease(dt, 2);

    // a break
    const fell = had ? had.fast < SCORE.fallen * had.top || part === 'break' : loud < 0.25;
    const low = Boolean(had) && had.fast < SCORE.low * had.top;
    s.lowFor = low && !quiet ? s.lowFor + dt * bps : 0;
    if (!s.resting) {
      const ripe = building && s.build > 0.12;
      s.resting = !quiet && s.had >= SCORE.hadBeats && !(s.dropOn && pos - s.dropPos < 4) && ((off >= SCORE.noHit && fell && !ripe) || s.lowFor > SCORE.lowBeats[ripe ? 1 : 0]);
      if (s.resting) { s.topWas = had?.top ?? 0; s.restTop = s.topWas * SCORE.back[low ? 1 : 0]; s.restLow = had?.fast ?? 0; }
    } else if (quiet || (s.dropOn && pos - s.dropPos < 4) || (had ? had.fast > s.restTop || (had.fast > SCORE.risen * s.restLow && s.barKicks + s.barSnares >= SCORE.drums) : off < 1)) s.resting = false;
    else if (had) s.restLow = Math.min(s.restLow, had.fast);
    const still = word === 'break' || (word === null && s.resting);
    s.restFor = still ? s.restFor + dt * bps : 0;
    if (word === null && s.restFor > SCORE.breakMost) { s.had = 0; s.resting = false; }
    s.rest += ((still ? 1 : 0) - s.rest) * ease(dt, still ? 0.6 : 0.35);
    if (s.rest < 1e-3) s.rest = 0;
    s.beat += ((!quiet && s.had > 1 && off < 4.5 && word !== 'break' ? 1 : 0) - s.beat) * ease(dt, 0.9);
    if (quiet) s.hitPos = -AGES;
    let turns = false;
    input.hits = 0;
    for (const e of frame.events ?? NONE) {
      if (e.type === 'section') turns = true;
      else if (e.type === 'kick' || e.type === 'snare' || e.type === 'hat') input.hits++;
    }
    input.raw = frame.live?.raw ?? null;
    input.harmony = frame.live?.harmony ?? null;
    input.beaten = s.had >= 8;
    input.on = !quiet && loud > 0.01;
    hearPlain(d, dt, bps, kick);
    mood.step(dt * bps, input);
    Q.side = mood.side;
    weigh(dt * bps, pos, loud, input.hits, quiet || word === 'break' || word === 'quiet' || s.rest > 0.5, building);
    // (once the one was known the count keeps it, through a break whose bars nothing tells)
    if (s.own || (d.one?.sure ?? 0) >= TURN.sure) s.oneKnown = true;
    const phrase = d.one?.phrase ?? null;
    const starts = phrase === 0 && s.phrase !== 0 && s.phrase !== null && d.one.phraseSure >= TURN.sure;
    s.phrase = phrase;
    goOver(pos, turns, starts, s.oneKnown, level, quiet);

    const anchor = s.own ? s.dropPos : had?.anchor != null ? had.anchor - had.one : 0;
    live[TIME] = frame.u?.time ?? now;
    live[NOW] = now;
    live[POS] = pos;
    live[BPS] = bps;
    live[BUILD] = s.build;
    live[REST] = s.rest;
    live[BEAT] = s.beat;
    live[PART] = s.dropOn ? 3 : s.rest > 0.5 ? 4 : s.build > 0.06 && building ? 2 : s.beat > 0.5 ? 1 : 0;
    live[DROP] = s.drop;
    live[DROP_ON] = s.dropOn ? 1 : 0;
    live[DROP_AT] = s.dropAt;
    live[DROP_SURE] = s.dropSure ? 1 : 0;
    live[DROP_POS] = s.dropPos;
    live[BREATH] = s.breath;
    live[FORM] = s.form;
    live[FAR] = s.far;
    live[SURE] = mood.now.sure;
    live[KEY] = mood.now.key;
    live[TURN_NOW] = s.turn;
    keep(FIGURE, s.figure);
    keep(SLOW, s.halved);
    for (let i = 0; i < MEASURES.length; i++) live[MOOD_AT + i] = mood.now[MEASURES[i]];
    live[BAR] = Math.floor(mod(pos - anchor, SCORE.phrase) / 4);
    Q.level = level;
    Q.quiet = quiet;
    const f = Q.fell;
    if (s.dropOn && (s.dropSure || s.build > SCORE.built || s.knownDrop === s.drop)) s.played = s.drop;
    f.no = s.drop;
    f.on = s.dropOn && s.played === s.drop && s.rest < 0.5 && s.hush <= SCORE.gap[1] && !quiet;
    f.beat = pos - s.dropPos;
  }

  function keep(at, f) {
    live[at] = f.n;
    live[at + 1] = f.at;
    live[at + 2] = f.len;
  }
  function read(f, from, at, len) {
    f.n = from[at];
    f.at = from[at + 1];
    f.len = from[at + 2] || len;
  }

  /** The numbers at the scene's time `time`, from the log. */
  function recall(time) {
    let a = -1;
    for (let k = 0; k < ring.size; k++) {
      const at = ((ring.head - 1 - k + SLOTS) % SLOTS) * N;
      a = at;
      if (log[at + TIME] <= time) break;
    }
    if (a < 0) return tell(live, 0, 0);
    return tell(log, a, clamp(time - log[a + TIME], 0, 0.1));
  }

  function tell(from, at, on) {
    Q.now = from[at + NOW] + on;
    Q.bps = from[at + BPS];
    Q.pos = from[at + POS] + on * Q.bps;
    Q.build = from[at + BUILD];
    Q.breath = from[at + BREATH];
    Q.form = from[at + FORM];
    Q.far = from[at + FAR];
    heardThen.sure = from[at + SURE];
    heardThen.key = from[at + KEY];
    for (let i = 0; i < MEASURES.length; i++) heardThen[MEASURES[i]] = from[at + MOOD_AT + i];
    moodFor(Q.mood, heardThen, s.seed);
    Q.rest = from[at + REST];
    Q.beat = from[at + BEAT];
    Q.part = PARTS[from[at + PART]];
    Q.bar = from[at + BAR];
    Q.turn = from[at + TURN_NOW] || SCORE.calm;
    read(Q.drop.figure, from, at + FIGURE, SCORE.turn);
    read(Q.drop.slow, from, at + SLOW, SCORE.turn * 2);
    Q.drop.no = from[at + DROP];
    Q.drop.on = from[at + DROP_ON] === 1;
    Q.drop.sure = from[at + DROP_SURE] === 1;
    Q.drop.at = from[at + DROP_AT];
    Q.drop.pos = from[at + DROP_POS];
    Q.drop.age = Q.drop.no > 0 ? Math.max(0, Q.now - Q.drop.at) : AGES;
    Q.down = mod(Q.pos, 4) / Q.bps;
    for (const hits of [Q.kicks, Q.snares, Q.hats]) for (let i = 0; i < HITS; i++) hits[i].age = Q.now - hits[i].at;
  }

  Q.step = (frame) => {
    hear(frame);
    Q.tune.step(frame.live?.bands ?? null, Q, frame.dt ?? 0);
    return Q;
  };
  function hear(frame) {
    listen(frame);
    Q.held = !(frame.dt > 0) && ring.size > 0 && !Q.quiet;
    if (Q.held) {
      recall(frame.u?.time ?? 0);
      return;
    }
    const newest = ((ring.head - 1 + SLOTS) % SLOTS) * N;
    if (ring.size === 0 || live[TIME] < log[newest + TIME] || live[TIME] - log[newest + TIME] >= LOG_S) {
      if (ring.size > 0 && live[TIME] < log[newest + TIME]) { ring.size = 0; ring.head = 0; }
      log.set(live, ring.head * N);
      ring.head = (ring.head + 1) % SLOTS;
      ring.size = Math.min(SLOTS, ring.size + 1);
    }
    tell(live, 0, 0);
  }

  /** How strongly the hit `h` is felt now: an expected one that did not come fades. */
  Q.strength = (h) => (h.known ? h.amp : h.amp * (1 - clamp((h.age - SCORE.missS) / SCORE.missFadeS)));

  Q.uniforms = (S, T) => ({
    song: S.uniform(new T.Vector4(0, AGES, AGES, 0)), beat: S.uniform(new T.Vector4()),
    kick: S.uniform(new T.Vector4(AGES, 0, 0, AGES)), snare: S.uniform(new T.Vector4(AGES, 0, 0, AGES)), hat: S.uniform(new T.Vector4(AGES, 0, 0, AGES)),
    mood: S.uniform(new T.Vector4(0.5, 0.5, 0.5, 0.5)), tone: S.uniform(new T.Vector4(0.5, 0.5, 0.5, 0.5)),
  });
  const hit = (to, hits) => {
    // (the newest that has begun at this time: in a rewind the later ones have not yet)
    let i = 0;
    while (i < HITS - 2 && hits[i].age < -hits[i].lead - 1e-6) i++;
    to.value.set(hits[i].age, Q.strength(hits[i]), hits[i].n, hits[i + 1].age);
  };
  Q.write = (to) => {
    to.song.value.set(Q.build, Math.min(Q.drop.age, AGES), Q.down, Q.rest);
    to.beat.value.set(mod(Q.pos, 1), mod(Q.pos, 4) / 4, Q.bar, Q.beat);
    hit(to.kick, Q.kicks);
    hit(to.snare, Q.snares);
    hit(to.hat, Q.hats);
    const m = Q.mood;
    to.mood.value.set(m.bass, m.bright, m.dense, m.loud);
    to.tone.value.set(m.tempo, m.minor, m.tune, m.hum);
  };
  return Q;
}
