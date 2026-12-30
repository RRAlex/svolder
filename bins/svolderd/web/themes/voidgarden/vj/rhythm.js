/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The rhythm: short passages at a song's peaks in which the overlays play the beat. Most of a song has none. A passage is
// 4 or 8 bars long, one thing leads it (the lens, the objects in the world or the side bands), it plays a figure of one bar
// with a turn in every fourth, and it leaves a clean picture for a bar or two when it ends. Pure: no DOM, no clock, no
// randomness but the seeded hashes; a step allocates nothing (a passage's plan is written into arrays made once).
//
//   RHYTHM            every number, in one table (docs/design/web-voidgarden-rhythm.md gives the reasons)
//   STRENGTHS         the three strengths' own numbers: `gentle` (a real drop only), `middle`, `lively`
//   FIGURES           the figures: the eighths of a bar a cue falls on, those of the turn bar, and which of the passage's
//                     looks each takes
//   LEADS             what may lead: 'lens', 'objects', 'bands'
//   ENTRIES           how a cue comes in: 'grow', 'iris', 'slice', 'flick', 'split' (a consumer draws it)
//   draw(h, no, i), leadOf(h, no), entryOf(h, no, turn)   a passage's seeded numbers: the song's hash `h` and its number
//                     (who leads is `leadOf`'s order, less who the scene does not show)
//   createRhythm({ strength })   `{ out, step(dt, input), reset(seed), strength }`
//
// `step` input: `director` (its state; `beatIn` is the seconds to the beat clock's next beat), `V` (the live VJ's state),
// `raw` and `values` (the features), `events` (the director's of this step), `level` (the
// Motion level: 1 Full, 0.5 Calm, 0 Still), `shed` (the budget draws no overlays now), `objects`
// (false: the scene shows none, so they do not lead), `hold` (not now: something else has the picture,
// so no passage opens and one that runs leaves on the next beat; a drop heard meanwhile, or cut before the half of its passage,
// keeps its passage for when the hold is over) and
// `power` (0 to 1, the most a passage may be now, see `powerOf`; absent: 1).
//
// `out`, rewritten in place each step:
//   `on`      a passage runs, or its first cue is on its way in
//   `hush`    the overlays that do not lead hold still and stay away: the passage and the clean bars after it
//   `kind`    'drop', 'groove' or 'build'; `bars` its length, `bar` the bar it is in (-1 before its downbeat)
//   `left`    the bars left until the passage ends, counted down (0: none runs)
//   `lead`    who leads, `answer` who answers (null: nobody); `power` 0 to 1 how strong the passage is
//   `no`      the number of the passage (the seed of its looks); `nextNo`, `nextLead`, `nextAnswer` the coming one's, known
//             long before it opens, so what it shows is made ready in time; `hash` the song's (with `no`, for `draw`)
//   `voices`  two records, the lead's and the answer's: `lead`, `n` (the cue's number, -1 none yet), `amp` (0 gone, 1 there,
//             over 1 the overshoot on the beat), `stay` (how long it stays, seconds), `look` (0, 1, or 2 for the turn's), `entry`, `cut` (it took over from the
//             cue before with no gap), `step` (0 to 1: how far through the passage), `out` (it is leaving), `at` (its beat)
//   `pos`     the beat position the cues are timed by; `level` the Motion level
//   `song`    what the rhythm hears of the song, for whoever else plays it (proto/score.js): `one` the place (0 to 3) of the music's own one
//             in the count and `sure` how clear it is, `anchor` the beat the phrases are counted from (null: none), `heard` how likely a kick
//             (0) and a snare (1) falls on each eighth of the count's bar, `fast` the level now and `top` the loudest of late, `rising`
//             whether the music has risen bar after bar over the last four
//
// In a drop the scene has the picture first (`V.room`, vj/drop-room.js): a passage the lens plays in makes way on the hit, and the drop's own
// comes when its first bars are over; the bands at the edge and the objects of the scene play from the hit on.
//
// A cue is timed by the beat clock's prediction: it starts before its beat, and its overshoot is on the beat.

import { RUSH, RUSHES, restOf } from '../flight-gait.js';
import { churn, hashStr } from '../rng.js';
import { DROP, within } from './drop-room.js';
import { densityOf, hotOf } from './surprise.js';
import { clamp, mod } from '../num.js';

export const RHYTHM = Object.freeze({
  /** The lengths, bars. */
  bars: Object.freeze({ drop: 8, groove: 4, build: 4 }),
  /** A cue's way in: a share of a beat, held between two times (seconds), and its way out. */
  inBeats: 0.25,
  inS: Object.freeze([0.07, 0.125]),
  outS: 0.07,
  /** The overshoot on the beat and the time it takes to settle, seconds. */
  over: 0.16,
  settleS: 0.17,
  /** The size a cue that takes over from the one before starts at (one out of an empty picture starts at nothing). */
  cutFrom: 0.4,
  /** The least time between two changes: three a second. */
  gapS: 1 / 3,
  /** The part of a song's bars that passages may take, and the most and the first bars kept for them. */
  share: 1 / 3,
  bank: Object.freeze({ cap: 12, start: 8 }),
  /** How many bars a groove has been hot before a passage, and what counts as hot (surprise.js `hotOf`). */
  hotBars: 2,
  hotLoud: 0.3,
  /** How strong a passage is, 0 to 1: a build, a groove (from the first number, up to the second when it is hot and loud), a song's
   * first drop, a later one, and a later one as loud as any before it. */
  power: Object.freeze({ build: 0.5, groove: Object.freeze([0.4, 0.7]), first: 0.6, drop: 0.7, biggest: 1 }),
  /** A drop is as loud as the loudest before it from this share of it. */
  asLoud: 0.94,
  /** Below the first power a passage plays the plain figures only, below the second never four on the floor. */
  plainBelow: 0.4,
  fourFrom: 0.6,
  /** A build's rise: how much the bars' measure must gain over four bars, and in how many of the four it must grow. */
  rise: 0.1,
  riseBars: 3,
  /** The build's phrase: its last four bars (or two, when something else held the picture), counted in eights from the last drop (or the song's first bar). */
  phrase: 8,
  /** The loudness a drop that was expected must reach within its first bar. */
  landed: 0.46,
  /** The least bars from a passage's start to a drop's (but a build's own drop). */
  apart: 8,
  /** How many bars after a drop is heard its passage may still open (something else may hold the picture until then). */
  late: 5,
  /** The music has fallen when it is under this share of its loudest lately (which is forgotten over `topS` seconds): nothing
   * opens there, and what plays leaves on the next beat when it is under the second share. */
  fallen: Object.freeze([0.8, 0.6]),
  topS: 20,
  /** A drop after a passage with no fall between them is a new one when it is this many times as loud. */
  risen: 1.12,
  /** After this much silence the music begins again: its phrases are counted from there, seconds; and the least loudness that is music. */
  silentS: 1,
  heardFrom: 0.02,
  /** The bars a song plays before its first passage. */
  firstBar: 8,
  /** The camera rushes up a build and on a drop, but not within this many bars of its last rush (flight-gait.js): a build or a drop has
   * a passage only where that cannot happen before it ends, or where the flight has no rushes. A drop's comes after the rush else, or,
   * when none has come this many beats after it could, without one; the last bar (`rushLoss`) of a drop's passage may go to a rush, which
   * it leaves to on a beat. A groove's keeps clear of the rush that a groove brings by itself. */
  rushRest: 8,
  rushWait: 5,
  rushLoss: 1,
  /** How likely a hit was heard on an eighth before a figure counts on it. */
  heard: 0.5,
});

/** Per strength: which passages there are, the least bars from one groove passage's start to the next groove passage's (`every`) and
 * from any other passage's start to a groove passage's (`after`), the clean bars after a passage, from which power (0 to 1) two may
 * answer each other (over 1: never) and in how many passages of a song (`pairs`). */
export const STRENGTHS = Object.freeze({
  gentle: Object.freeze({ drop: true, build: false, groove: false, every: 32, after: 32, air: 2, answers: 2, pairs: 0, plain: true }),
  middle: Object.freeze({ drop: true, build: true, groove: true, every: 16, after: 12, air: 2, answers: 0.9, pairs: 2, plain: false }),
  lively: Object.freeze({ drop: true, build: true, groove: true, every: 8, after: 8, air: 1, answers: 0.55, pairs: 4, plain: false }),
});

export const LEADS = Object.freeze(['lens', 'objects', 'bands']);
export const ENTRIES = Object.freeze(['grow', 'iris', 'slice', 'flick', 'split']);
const [GROW] = [0];

/** The figures: `bar` and `turn` the eighths (0 to 7) of a plain bar and of a phrase's fourth, `looks` the look of each cue
 * over two bars (0, 1; the turn's last cue takes 2), `gate` whether a cue leaves again half way to the next (else it stays
 * until the next takes over). */
export const FIGURES = Object.freeze({
  one: Object.freeze({ bar: Object.freeze([0]), turn: Object.freeze([0, 4]), looks: '01', gate: true }),
  oneThree: Object.freeze({ bar: Object.freeze([0, 4]), turn: Object.freeze([0, 4, 6]), looks: '0101', gate: false }),
  back: Object.freeze({ bar: Object.freeze([2, 6]), turn: Object.freeze([2, 4, 6]), looks: '0101', gate: true }),
  tresillo: Object.freeze({ bar: Object.freeze([0, 3, 6]), turn: Object.freeze([0, 3]), looks: '001001', gate: false }),
  four: Object.freeze({ bar: Object.freeze([0, 2, 4, 6]), turn: Object.freeze([0, 4]), looks: '01010101', gate: false }),
  kicks: Object.freeze({ bar: Object.freeze([]), turn: Object.freeze([0]), looks: '01010101', gate: false }),
});
/** The build's own four bars: a cue a bar, a bar, two, then a beat each with the last beat empty. */
const BUILD = Object.freeze([Object.freeze([0]), Object.freeze([0]), Object.freeze([0, 4]), Object.freeze([0, 2, 4])]);
const BUILD_END = 3;
/** The two that answer: one on one, the other on three; in the turn both, and out. In a hot groove they trade beat by beat, one with
 * the kick, the other with the snare, and the turn is the slower one. */
const CALL = Object.freeze([0]);
const REPLY = Object.freeze([4]);
const TRADE = Object.freeze([Object.freeze([0, 4]), Object.freeze([2, 6])]);

const MAX_CUES = 48;
const EIGHTHS = 8;

/** A number in [0, 1) for the passage `no` of the song's hash `h` and a stream `i`. */
export function draw(h, no, i) {
  return (churn(Math.imul(h ^ Math.imul(no + 1, 0x9E3779B1), 0x85EBCA6B) ^ Math.imul(i + 1, 0xC2B2AE35)) >>> 0) / 4294967296;
}

/** The way the cues of the passage `no` come in (a number of `ENTRIES`), and, with `turn`, the turn's: never the same one. */
export function entryOf(h, no, turn = false) {
  const main = Math.floor(draw(h, no, 2) * ENTRIES.length);
  return turn ? (main + 1 + Math.floor(draw(h, no, 3) * (ENTRIES.length - 1))) % ENTRIES.length : main;
}

const ORDERS = Object.freeze([[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].map((o) => Object.freeze(o)));
/** Who leads the passage `no`: the three in turn, in an order of the song's own. */
export const leadOf = (h, no) => LEADS[ORDERS[Math.floor(draw(h, 0, 90) * 6)][no % 3]];

const voice = () => ({
  lead: null, n: -1, amp: 0, look: 0, entry: GROW, cut: false, step: 0, out: false, at: 0, stay: 0,
});

export function createRhythm({ strength = 'middle' } = {}) {
  let asked = STRENGTHS[strength] ? strength : 'middle';
  const out = {
    on: false, hush: false, kind: null, bars: 0, bar: -1, left: 0, lead: null, answer: null, power: 0, no: 0, nextNo: 0, nextLead: 'lens', nextAnswer: null, hash: 0,
    voices: [voice(), voice()], pos: 0, level: 0, figure: null,
    song: { one: 0, sure: 0, anchor: null, heard: null, fast: 0, top: 0, rising: false },
  };
  // the cues of the passage that runs, per voice one after another
  const at = new Float32Array(MAX_CUES);
  const off = new Float32Array(MAX_CUES);
  const look = new Int8Array(MAX_CUES);
  const entry = new Int8Array(MAX_CUES);
  const from = new Float32Array(MAX_CUES);
  const span = [{ a: 0, b: 0 }, { a: 0, b: 0 }];
  // what was heard: how likely a kick (0) and a snare (1) falls on each eighth of a bar, and those of the bar that runs
  const heard = [new Float32Array(EIGHTHS), new Float32Array(EIGHTHS)];
  const now = [new Uint8Array(EIGHTHS), new Uint8Array(EIGHTHS)];
  out.song.heard = heard;
  const kicked = new Int8Array(EIGHTHS);
  // the cue during which something larger took the picture, per voice (-1: none)
  const gag = new Int8Array(2).fill(-1);
  // the last bars' measure of level, brightness and hits
  const measure = new Float32Array(6);
  const s = {
    hash: 0, seed: NaN, bar: null, bars: 0, pos: null, start: 0, end: 0, airEnd: -1e9, lastOpen: -1e9, lastGroove: -1e9, bank: RHYTHM.bank.start, n: 0,
    density: 0.3, fast: 0, hot: 0, anchor: null, dropDone: false, sinceSection: 99, part: null, buildDone: false, expected: false, landed: false,
    sum: 0, count: 0, hits: 0, filled: 0, figure: '', quiet: true, dt: 0, silent: 99, first: 0, lastKind: '', lastLead: null, objects: true, passTop: 0, dipped: false, gap: 0, top: 0, heardAt: null, peak: 0, drops: 0, answered: 0, hold: false, clear: 0, rushed: -1, rush: false, ableAt: null, power: 1, clearedFor: 0,
  };

  function clearVoices() {
    for (let i = 0; i < 2; i++) {
      const v = out.voices[i];
      v.lead = null; v.n = -1; v.amp = 0; v.out = false; v.cut = false; v.step = 0; v.at = 0;
    }
  }

  /** Who is next in the song's order and is shown, and is not `not`. */
  function turnOf(not) {
    for (let i = 0; i < LEADS.length; i++) {
      const lead = leadOf(s.hash, out.nextNo + i);
      if (lead !== not && (lead !== 'objects' || s.objects)) return lead;
    }
    return 'lens';
  }

  /** Who leads the passage after this one, and who may answer. */
  function ahead() {
    out.nextLead = out.level > 0 && out.level < 1 ? 'objects' : turnOf(s.lastLead);
    // the one that may answer it: the next in turn (never the same)
    out.nextAnswer = out.level < 1 ? null : turnOf(out.nextLead);
  }

  function reset(seed = 0) {
    s.seed = seed;
    s.hash = hashStr(`rhythm:${seed}`);
    out.hash = s.hash;
    s.bar = null; s.bars = 0; s.pos = null; s.airEnd = -1e9; s.lastOpen = -1e9; s.lastGroove = -1e9; s.bank = RHYTHM.bank.start;
    s.density = 0.3; s.fast = 0; s.hot = 0; s.anchor = null; s.dropDone = false; s.sinceSection = 99; s.part = null;
    s.buildDone = false; s.expected = false; s.landed = false; s.sum = 0; s.count = 0; s.hits = 0; s.filled = 0; s.figure = '';
    s.lastKind = ''; s.lastLead = null; s.passTop = 0; s.dipped = false; s.silent = 99; s.top = 0; s.heardAt = null; s.peak = 0; s.drops = 0; s.answered = 0; s.clear = 0; s.rushed = -1; s.rush = false; s.ableAt = null;
    for (let k = 0; k < 2; k++) { heard[k].fill(0); now[k].fill(0); }
    measure.fill(0);
    out.on = false; out.hush = false; out.kind = null; out.bar = -1; out.left = 0; out.lead = null; out.answer = null; out.nextNo = 0; out.no = 0; out.power = 0;
    clearVoices();
    ahead();
  }

  /** The count jumped by `n` beats: the hits heard so far go with it. */
  function turnHeard(n) {
    const by = mod(n * 2, EIGHTHS);
    for (let k = 0; k < 2; k++) {
      for (let i = 0; i < by; i++) {
        const h = heard[k][EIGHTHS - 1];
        const w = now[k][EIGHTHS - 1];
        heard[k].copyWithin(1, 0);
        now[k].copyWithin(1, 0);
        heard[k][0] = h;
        now[k][0] = w;
      }
    }
  }

  /** The share of a bar's `k` hits (0 kicks, 1 snares) heard on the eighth `i`. */
  const at8 = (k, i) => heard[k][i % EIGHTHS];

  /** The kicks as they were heard, as eighths in `kicked`; the ones closer than the least gap to the one before are left out. */
  function kicksOf(gap8) {
    let n = 0;
    for (let i = 0; i < EIGHTHS && n < 4; i++) {
      if (at8(0, i) < RHYTHM.heard || (n > 0 && i - kicked[n - 1] < gap8)) continue;
      kicked[n++] = i;
    }
    if (n > 1 && kicked[0] + EIGHTHS - kicked[n - 1] < gap8) n--;
    return n;
  }

  /** Choose the figure of a passage: one of those the drums fit, never the one before it. */
  function figureOf(no, gap8, plain, power) {
    const four = at8(0, 0) > RHYTHM.heard && at8(0, 2) > RHYTHM.heard && at8(0, 4) > RHYTHM.heard && at8(0, 6) > RHYTHM.heard;
    const snares = at8(1, 2) > RHYTHM.heard && at8(1, 6) > RHYTHM.heard;
    const n = kicksOf(gap8);
    let broken = false;
    for (let i = 0; i < n; i++) if (kicked[i] % 4 !== 0) broken = true;
    let total = 0;
    let pick = 'oneThree';
    let k = 0;
    for (const name in FIGURES) {
      let w = 0;
      if (name === 'one') w = plain ? 1.2 : 0.5;
      else if (name === 'oneThree') w = 1;
      else if (name === 'back') w = snares ? 1.2 : 0;
      else if (plain) w = 0;
      else if (name === 'tresillo') w = gap8 <= 2 && (four || broken) ? 1.3 : 0;
      else if (name === 'four') w = four && gap8 <= 2 && power >= RHYTHM.fourFrom ? 0.8 : 0;
      else if (name === 'kicks') w = broken && !four && n >= 2 ? 2 : 0;
      if (name === s.figure) w *= 0.15;
      if (w <= 0) continue;
      total += w;
      // each takes the pick over with its share of the weight so far: the same as one draw over them all
      if (draw(s.hash, no, 10 + k++) * total < w) pick = name;
    }
    return pick;
  }

  /** Write one cue of the passage that opens (one too close to the voice's cue before it, in a very fast song, is left out). */
  function cue(beat, l, e) {
    if (s.n >= MAX_CUES || (s.n > s.first && beat - at[s.n - 1] < s.gap - 1e-6)) return;
    at[s.n] = beat;
    off[s.n] = 1e9;
    look[s.n] = l;
    entry[s.n] = e;
    from[s.n] = 0;
    s.n++;
  }

  /** The ends of the cues `a` to `b`: the last one leaves on `end`; the others stay until the next takes over, or with `gate`
   * leave half way to it on an eighth, wherever that keeps three changes a second. */
  function ends(a, b, end, gate) {
    const gap = s.gap;
    for (let i = a; i < b; i++) {
      const next = i + 1 < b ? at[i + 1] : end;
      const len = next - at[i];
      const half = Math.max(0.5, Math.floor(len) / 2);
      if (gate && i + 1 < b && half >= gap && len - half >= gap) off[i] = at[i] + half;
      else off[i] = next;
      if (i + 1 < b) from[i + 1] = off[i] >= next ? RHYTHM.cutFrom : 0;
    }
  }

  /** Write the passage's cues. */
  function write(kind, bars, no, bpm, answer, plain) {
    s.n = 0;
    s.first = 0;
    s.gap = (RHYTHM.gapS * bpm) / 60;
    const main = entryOf(s.hash, no);
    const other = entryOf(s.hash, no, true);
    span[0].a = 0;
    if (kind === 'build') {
      let k = 0;
      for (let b = 0; b < bars; b++) {
        const list = BUILD[Math.max(0, b + BUILD.length - bars)];
        for (let i = 0; i < list.length; i++) cue(b * 4 + list[i] / 2, k++ % 2, main);
      }
      ends(0, s.n, (bars - 1) * 4 + BUILD_END, false);
      span[0].b = s.n;
      span[1].a = s.n;
      span[1].b = s.n;
      out.figure = 'build';
      return;
    }
    if (answer !== null) {
      for (let v = 0; v < 2; v++) {
        span[v].a = s.n;
        s.first = s.n;
        for (let b = 0; b < bars; b++) {
          const turn = b % 4 === 3;
          const list = kind === 'groove' && !turn ? TRADE[v] : v === 0 ? CALL : REPLY;
          for (let i = 0; i < list.length; i++) cue(b * 4 + list[i] / 2, turn ? 2 : b % 2, turn ? other : main);
        }
        // each stays until the other's turn: half of the bar, a beat in a trade
        for (let i = span[v].a; i < s.n; i++) off[i] = Math.min(at[i] + (kind === 'groove' && at[i] < bars * 4 - 4 ? 1 : 2), bars * 4);
        span[v].b = s.n;
      }
      out.figure = kind === 'groove' ? 'trade' : 'answer';
      return;
    }
    const gap8 = Math.max(1, Math.ceil(((RHYTHM.gapS * bpm) / 30) - 1e-3));
    const name = figureOf(no, gap8, plain, out.power);
    s.figure = name;
    out.figure = name;
    const f = FIGURES[name];
    const nk = name === 'kicks' ? kicksOf(gap8) : 0;
    let k = 0;
    for (let b = 0; b < bars; b++) {
      const turn = b % 4 === 3;
      // four on the floor plays two bars at most, then only its one and three
      const list = turn ? f.turn : name === 'four' && b % 4 > 1 ? FIGURES.oneThree.bar : name === 'kicks' ? kicked : f.bar;
      const count = !turn && name === 'kicks' ? nk : list.length;
      if (b % 2 === 0) k = 0;
      for (let i = 0; i < count; i++) {
        const last = turn && i === count - 1;
        cue(b * 4 + list[i] / 2, last ? 2 : f.looks.charCodeAt(k % f.looks.length) - 48, last ? other : main);
        k++;
      }
    }
    ends(0, s.n, bars * 4, f.gate);
    span[0].b = s.n;
    span[1].a = s.n;
    span[1].b = s.n;
  }

  /** How strong a passage of `kind` that opens now may be: the strongest figure waits for the biggest drop. */
  function powerOf(kind) {
    const P = RHYTHM.power;
    let power = P.build;
    if (kind === 'groove') power = P.groove[0] + (P.groove[1] - P.groove[0]) * hotOf(s.density) * clamp((s.fast - RHYTHM.hotLoud) / 0.3);
    else if (kind === 'drop') power = s.drops === 0 ? P.first : s.expected || s.fast >= s.peak * RHYTHM.asLoud ? P.biggest : P.drop;
    return Math.min(power, s.power);
  }

  /** The bar line a drop that was heard late fell on (its passage opens on `start`): the last one before it was heard, or the one
   * before that when the phrases so far say so; `start` itself for one heard within the half beat before it. */
  function dropAt(start) {
    if (start - s.heardAt < 0.5) return start;
    const at = start - 4 * Math.ceil((start - s.heardAt) / 4);
    if (s.anchor === null) return at;
    return (((Math.round((at - s.anchor) / 4) % 4) + 4) % 4) === 1 ? at - 4 : at;
  }

  /** Open the passage of `kind` on the beat `start`; `expected`: a drop that a build led to, opened before it is heard. */
  function open(kind, start, bars, d, S, expected = false) {
    s.expected = expected;
    out.no = out.nextNo;
    out.kind = kind;
    out.lead = out.nextLead;
    out.power = powerOf(kind);
    out.answer = kind !== 'build' && out.nextAnswer !== null && out.power >= S.answers && s.answered < S.pairs ? out.nextAnswer : null;
    if (out.answer !== null) s.answered++;
    out.bars = bars;
    out.bar = -1;
    out.on = true;
    out.hush = true;
    s.start = start;
    s.end = start + bars * 4;
    s.airEnd = s.end + S.air * 4;
    s.lastOpen = start;
    if (kind === 'groove') s.lastGroove = start;
    s.lastKind = kind;
    gag.fill(-1);
    s.lastLead = out.lead;
    s.passTop = s.fast;
    s.dipped = false;
    s.bank -= bars;
    s.landed = false;
    if (kind === 'drop') { s.dropDone = true; s.anchor = expected || s.heardAt === null ? start : dropAt(start); s.drops++; }
    if (kind === 'build') s.buildDone = true;
    write(kind, bars, out.no, d.bpm, out.answer, S.plain || out.power < RHYTHM.plainBelow);
    clearVoices();
    out.voices[0].lead = out.lead;
    out.voices[1].lead = out.answer;
    out.nextNo++;
    ahead();
  }

  /** Leave the passage: its cues go at `end` (a beat), the clean bars follow. */
  function close(end, air) {
    s.end = Math.min(s.end, end);
    for (let i = 0; i < s.n; i++) if (off[i] > s.end - s.start) off[i] = s.end - s.start;
    s.airEnd = s.end + air * 4;
  }

  /** Something else took the picture (a rush of the camera, a big show): the passage goes on the next beat, and the bars it did not
   * play are free again. A drop in which none reached its half has its turn after the hold. */
  function yieldNow(pos, air) {
    const end = Math.max(s.start + 1, Math.ceil(pos));
    if (s.end <= end) return;
    const played = (end - s.start) / 4;
    close(end, air);
    s.bank = Math.min(RHYTHM.bank.cap, s.bank + Math.floor(out.bars - played));
    if (out.kind === 'build' || played >= out.bars / 2) return;
    s.dropDone = false;
    s.landed = true;
    s.lastKind = '';
    if (out.answer !== null) s.answered--;
    if (out.kind === 'drop') s.drops--;
    if (out.voices[0].n >= 0 || pos >= s.start) return;
    // its first cue had not begun: there was none
    out.on = false;
    s.airEnd = -1e9;
    clearVoices();
  }

  /** Whether the lens plays in the next passage, of `kind`. */
  const lensPlays = (kind, S) => out.nextLead === 'lens'
    || (out.nextAnswer === 'lens' && kind !== 'build' && powerOf(kind) >= S.answers && s.answered < S.pairs);

  /** Whether a drop leaves no room yet for the lens on the beat `at`. */
  const early = (room, pos, at) => Boolean(room) && (room.coming || (room.on && !within(room.beat + at - pos, DROP.alone)));

  /** A drop fell on a passage of the lens: it is gone at once, the bars it did not play are free again, and the drop has its own. */
  function makeRoom(pos) {
    const played = Math.max(0, pos - s.start) / 4;
    s.bank = Math.min(RHYTHM.bank.cap, s.bank + Math.max(0, Math.floor(out.bars - played)));
    if (out.answer !== null && played < out.bars / 2) s.answered--;
    if (out.kind === 'drop' && played < out.bars / 2) s.drops--;
    s.end = pos;
    s.airEnd = -1e9;
    s.dropDone = false;
    s.landed = true;
    s.lastKind = '';
    out.on = false;
    out.bar = -1;
    clearVoices();
  }

  /** A bar's start: what was heard in the last one, and how the music rises. */
  function onBar(active) {
    for (let k = 0; k < 2; k++) {
      for (let i = 0; i < EIGHTHS; i++) {
        heard[k][i] += (now[k][i] - heard[k][i]) * 0.4;
        now[k][i] = 0;
      }
    }
    measure.copyWithin(0, 1);
    measure[5] = s.count > 0 ? s.sum / s.count + 0.02 * Math.min(12, s.hits) : 0;
    s.filled = Math.min(6, s.filled + 1);
    s.sum = 0; s.count = 0; s.hits = 0;
    if (!active) return;
    s.bars++;
    if (s.rush) { s.rushed = s.clear > 0 || s.rushed < 0 ? 1 : s.rushed + 1; s.clear = 0; } else s.clear++;
    if (!out.on) s.bank = Math.min(RHYTHM.bank.cap, s.bank + RHYTHM.share);
    s.hot = hotOf(s.density) > 0 && s.fast >= RHYTHM.hotLoud ? s.hot + 1 : 0;
  }

  /** Whether the music has risen bar after bar over the last four. */
  function rising() {
    if (s.filled < 6) return false;
    let up = 0;
    for (let i = 2; i < 6; i++) if (measure[i] > measure[i - 1] + 0.004) up++;
    return up >= RHYTHM.riseBars && measure[5] - measure[1] >= RHYTHM.rise;
  }

  /** What the voice `i` shows at the beat `p` of the passage; `taken`: something larger holds the picture now. */
  function play(i, p, inB, outB, setB, over, bps, taken) {
    const v = out.voices[i];
    const a = span[i].a;
    const b = span[i].b;
    let c = -1;
    for (let k = a; k < b && at[k] - inB * (from[k] > 0 ? 0.7 : 1) <= p; k++) c = k;
    if (c < 0) { v.amp = 0; return; }
    // something larger has the picture: the voice leaves at once and is back with the first cue after it
    if (taken) gag[i] = c;
    if (gag[i] === c) {
      v.amp = Math.max(0, Math.min(1, v.amp) - s.dt / RHYTHM.outS);
      v.out = true;
      return;
    }
    gag[i] = -1;
    v.n = c;
    v.look = look[c];
    v.entry = entry[c];
    v.cut = from[c] > 0;
    v.at = s.start + at[c];
    v.stay = (off[c] - at[c] + inB + outB) / bps;
    v.step = clamp(at[c] / (out.bars * 4));
    v.out = false;
    const lead = inB * (v.cut ? 0.7 : 1);
    if (p < at[c]) {
      // the way in: fast at first, over its size on the beat
      const x = 1 - (at[c] - p) / lead;
      const e = 1 - (1 - x) * (1 - x);
      v.amp = from[c] + (1 + over - from[c]) * e;
    } else if (p < off[c]) {
      const x = clamp((p - at[c]) / setB);
      v.amp = 1 + over * (1 - x) * (1 - x) * Math.cos(x * 4.2);
    } else {
      const x = clamp((p - off[c]) / outB);
      v.amp = 1 - x * x;
      v.out = true;
    }
    if (v.amp < 0.004) v.amp = 0;
  }

  /** Whether something else holds the picture: a crazy moment, a warp or a journey. */
  const busy = (V) => Boolean(V && (V.moment.kind || V.warp.kind || V.journey.kind || V.drift.on));

  /** Whether a build or a drop may bring a rush of the camera before `bars` from the next downbeat are over: `clear` bars have passed
   * since the last one, which was `rushed` bars long (-1: there was none). */
  const mayRush = (V, bars) => Boolean(V && V.gait) && (s.rushed < 0 || s.clear + 1 + bars > RHYTHM.rushRest);

  /** The same for a groove, which brings one by itself: when it is hot after the last one's rest, and in any case after some more bars. */
  function grooveRushes(V, bars) {
    if (!V || !V.gait) return false;
    const R = RUSHES[RUSH];
    const rest = s.rushed < 0 ? RHYTHM.rushRest : restOf(R, s.rushed);
    const end = s.clear + 1 + bars;
    return end > rest && (s.clear < rest + 4 || end > R.due);
  }

  function choose(d, V, S, pos, inB) {
    // (the director's count has the music's own one on the multiples of four)
    const down = 4 * Math.ceil((pos + inB) / 4);
    const section = d.section;
    const pending = d.pending;
    const part = V?.part ?? null;
    // a drop, from the moment it is heard; the one a build led to was opened on its downbeat already
    const drop = pending === 'drop' || (section === 'drop' && s.sinceSection < RHYTHM.late) || (part === 'drop' && s.part !== 'drop');
    // (a groove passage that runs when a drop is heard is that drop's: it was already on its first bars)
    if (drop && out.on && out.kind === 'groove') s.dropDone = true;
    if (!drop) s.heardAt = null;
    else if (s.heardAt === null) s.heardAt = pos;
    const fallen = s.fast < s.top * RHYTHM.fallen[0];
    if (!drop || s.hold || busy(V) || (s.rushed >= 0 && s.clear < RHYTHM.rushRest)) s.ableAt = null;
    else if (s.ableAt === null) s.ableAt = pos;
    if (drop && S.drop && !s.dropDone && part !== 'newtrack' && !(out.on && out.kind === 'drop')) {
      if (s.bank < RHYTHM.bars.groove || busy(V) || fallen || s.hold) return;
      const waits = Boolean(V?.room?.known) && lensPlays('drop', S);
      if (waits && early(V.room, pos, down)) return;
      // (a drop so soon after a passage, or heard in music that has neither fallen nor risen since, is the one that passage played)
      if (s.lastKind !== '' && s.lastKind !== 'build' && ((down - s.lastOpen) / 4 < RHYTHM.apart || !(s.dipped || s.fast > s.passTop * RHYTHM.risen))) {
        s.dropDone = true;
        return;
      }
      if (mayRush(V, RHYTHM.bars.groove - RHYTHM.rushLoss) && !(s.ableAt !== null && pos - s.ableAt >= RHYTHM.rushWait)) return;
      // a passage that runs gives way on the downbeat
      if (out.on && down - pos > inB + 0.3) close(down - inB, 0);
      // (one that had to wait has the shorter passage: its first bars are over)
      else open('drop', down, s.bank >= RHYTHM.bars.drop && ((waits && V.room.on) || down - s.heardAt <= 4) && !mayRush(V, RHYTHM.bars.drop) ? RHYTHM.bars.drop : 4, d, S);
      return;
    }
    if (s.hold || out.on || pos < s.airEnd || s.bars < RHYTHM.firstBar || busy(V) || s.bank < RHYTHM.bars.groove || fallen || pending === 'break') return;
    const bar = Math.round(down / 4);
    const anchor = s.anchor === null ? 0 : Math.round(s.anchor / 4);
    const inPhrase = mod(bar - anchor, RHYTHM.phrase);
    // only on the way to the downbeat: what is heard until then counts
    if (down - pos > inB + 0.5) return;
    if (V?.room?.on && lensPlays('groove', S) && early(V.room, pos, down)) return;
    const left = RHYTHM.phrase - inPhrase;
    // (a build and a groove leave enough of the share for a drop after them)
    if (S.build && !mayRush(V, left) && s.bank >= left + RHYTHM.bars.groove && part === 'build' && !s.buildDone && (left === RHYTHM.bars.build || left === RHYTHM.bars.build / 2) && rising()) {
      open('build', down, left, d, S);
      return;
    }
    // (the second half of a phrase: it ends where the music may change)
    if (S.groove && s.bank >= 2 * RHYTHM.bars.groove && s.fast >= RHYTHM.hotLoud && (part === 'groove' || part === 'drop') && section !== 'break' && section !== 'intro' && s.hot >= RHYTHM.hotBars && !grooveRushes(V, RHYTHM.bars.groove)
      && left === RHYTHM.bars.groove && (down - s.lastOpen) / 4 >= S.after && (down - s.lastGroove) / 4 >= S.every && !(V && V.sceneLeft !== null && V.sceneLeft < RHYTHM.bars.groove)) {
      open('groove', down, RHYTHM.bars.groove, d, S);
    }
  }

  function step(dt, input) {
    const d = input.director;
    const V = input.V;
    const raw = input.raw;
    const values = input.values;
    const events = input.events;
    const level = clamp(input.level ?? 1);
    // a new track starts over; a world change keeps the song's place
    let track = Number.isNaN(s.seed);
    if (events) for (let i = 0; i < events.length; i++) if (events[i].type === 'reseed' && !events[i].jump) track = true;
    if (track) reset(d.seed);
    const objects = input.objects !== false;
    if (level !== out.level || objects !== s.objects) { out.level = level; s.objects = objects; ahead(); }
    const bps = (d.bpm || 120) / 60;
    // the beat position of the clock's own prediction, its whole beats the director's
    const to = d.beatIn ?? null;
    s.tempo = to !== null;
    let pos = to === null ? d.beat : Math.round(d.beat + to * bps) - to * bps;
    if (s.pos !== null) {
      const slip = Math.round(pos - (s.pos + dt * bps));
      // a count that jumps (another tempo, a gap in the frames) takes the passage along with it
      if (slip !== 0) { if (s.heardAt !== null) s.heardAt += slip; if (s.ableAt !== null) s.ableAt += slip; s.start += slip; s.end += slip; s.airEnd += slip; s.lastOpen += slip; s.lastGroove += slip; if (s.anchor !== null) s.anchor += slip; turnHeard(slip); } else if (pos < s.pos) pos = s.pos;
    }
    s.pos = pos;
    out.pos = pos;
    s.quiet = d.still === true || (values?.loud ?? 0) < 0.02;
    // the count may have run before the music did: the phrases are counted from the music's first beat (the smoothed loudness is not
    // to be trusted there: it begins at a middle value and falls slowly)
    s.dt = dt;
    if (s.quiet || s.fast < RHYTHM.heardFrom) s.silent += dt;
    else { if (s.silent > RHYTHM.silentS) { s.anchor = pos; s.bars = 0; } s.silent = 0; }
    s.fast += ((raw?.loud ?? 0) - s.fast) * (1 - Math.exp(-dt / 0.3));
    // (while something else holds the picture the loudest is kept: the music may fall away meanwhile)
    s.top = Math.max(s.fast, s.hold ? s.top : s.top * Math.exp(-dt / RHYTHM.topS));
    s.density += (densityOf(values, d.groove) - s.density) * (1 - Math.exp(-dt / 6));
    s.sum += ((raw?.loud ?? 0) + 0.6 * (raw?.high ?? 0)) * dt;
    s.count += dt;
    let fresh = false;
    if (events) {
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type === 'kick' || e.type === 'snare') {
          now[e.type === 'kick' ? 0 : 1][mod(Math.round(pos * 2), EIGHTHS)] = 1;
          if (e.type === 'snare') s.hits++;
        } else if (e.type === 'section') fresh = true;
      }
    }
    s.sinceSection = fresh ? 0 : s.sinceSection + (input.hold === true ? 0 : (dt * bps) / 4);
    const bar = Math.floor(pos / 4);
    if (s.bar !== null && bar > s.bar) onBar(!s.quiet);
    s.bar = bar;
    // a drop heard under a hold and fallen away by its end is over
    if (s.hold && input.hold !== true && s.fast < s.top * RHYTHM.fallen[0]) s.dropDone = true;
    s.hold = input.hold === true;
    s.rush = Boolean(V && V.rushLeft > 0);
    s.power = input.power ?? 1;
    const heardNow = out.song;
    heardNow.one = 0; // (the director's count has the music's own one on the multiples of four)
    heardNow.sure = d.one?.sure ?? 0;
    heardNow.anchor = s.anchor;
    heardNow.fast = s.fast;
    heardNow.top = s.top;
    heardNow.rising = rising();

    const S = STRENGTHS[level < 1 ? 'gentle' : asked];
    if (level === 0 || (level < 1 && !objects) || s.quiet || input.shed) {
      // nothing plays: what was on is gone at once
      if (out.on || out.hush) { out.on = false; out.hush = false; out.kind = null; out.left = 0; out.lead = null; out.answer = null; s.airEnd = -1e9; clearVoices(); }
      s.part = V?.part ?? null;
      return out;
    }
    const inB = clamp(RHYTHM.inBeats / bps, RHYTHM.inS[0], RHYTHM.inS[1]) * bps;
    const outB = RHYTHM.outS * bps;
    if (d.section !== 'drop' && d.pending !== 'drop' && !(out.on && out.kind === 'drop')) s.dropDone = false;
    if ((V?.part ?? null) !== 'build') s.buildDone = false;

    if (out.on && out.kind === 'drop' && s.expected && !s.landed) {
      // the drop the build led to: the music has to be there within its first bar
      if (s.fast >= RHYTHM.landed || d.pending === 'drop' || d.section === 'drop') s.landed = true;
      else if (pos - s.start >= 3) { close(s.start + 4, 1); s.landed = true; s.dropDone = false; }
    }
    if (out.on && out.kind !== 'build' && (d.section === 'break' || d.pending === 'break') && s.fast < 0.28) close(s.start + 4 * Math.ceil((pos - s.start) / 4), S.air);
    if (s.fast < s.top * RHYTHM.fallen[0]) s.dipped = true;
    // the music fell away under a passage: it does not play on alone
    if (out.on && out.kind !== 'build' && !(s.expected && !s.landed) && s.fast < s.top * RHYTHM.fallen[1]) close(Math.ceil(pos), S.air);
    if (out.on && s.hold) yieldNow(pos, S.air);
    if (V?.room?.on && V.room.no !== s.clearedFor) {
      s.clearedFor = V.room.no;
      if (out.on && (out.lead === 'lens' || out.answer === 'lens')) makeRoom(pos);
    }
    choose(d, V, S, pos, inB);
    if (out.on && out.kind === 'build' && S.drop && !s.dropDone && pos >= s.end - inB && rising() && s.bank >= RHYTHM.bars.groove && !s.hold && !mayRush(V, RHYTHM.bars.groove) && !(V?.room?.known && lensPlays('drop', S))) {
      // the beat after the build's last bar: the drop is expected there (one that was heard already closed the build a little before its beat)
      const start = Math.ceil(s.end - 1e-3);
      open('drop', start, s.bank >= RHYTHM.bars.drop ? RHYTHM.bars.drop : 4, d, S, s.heardAt === null);
    }
    s.part = V?.part ?? null;

    if (out.on && out.bar >= 0) {
      s.passTop = Math.max(s.passTop, s.fast);
      if (out.kind === 'drop') s.peak = Math.max(s.peak, s.fast);
    }
    if (out.on) {
      const p = pos - s.start;
      out.bar = p < 0 ? -1 : Math.min(out.bars - 1, Math.floor(p / 4));
      const over = level < 1 ? 0 : RHYTHM.over;
      const setB = RHYTHM.settleS * bps;
      const taken = busy(V);
      play(0, p, inB, outB, setB, over, bps, taken);
      play(1, p, inB, outB, setB, over, bps, taken);
      if (pos >= s.end + outB) { out.on = false; out.bar = -1; clearVoices(); }
    }
    out.left = out.on ? Math.max(0, (s.end - pos) / 4) : 0;
    // the others leave a beat before the first cue
    out.hush = pos >= s.start - 1 && (out.on || pos < s.airEnd);
    if (!out.on && !out.hush) { out.kind = null; out.lead = null; out.answer = null; }
    return out;
  }

  reset(0);
  s.seed = NaN;
  return {
    out,
    step,
    reset,
    get strength() { return asked; },
    set strength(name) { if (STRENGTHS[name]) asked = name; },
    /** For the checks: the cues of the passage that runs, `[{ voice, at, off, look, entry }]` in beats of the song. */
    cues() {
      const list = [];
      for (let v = 0; v < 2; v++) for (let i = span[v].a; i < span[v].b; i++) list.push({ voice: v, at: s.start + at[i], off: s.start + off[i], look: look[i], entry: entry[i] });
      return list;
    },
    state: s,
  };
}
