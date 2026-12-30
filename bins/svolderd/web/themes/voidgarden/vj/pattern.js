/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The pattern: one short loop of the song that everything in the picture plays, each thing in its own way. What the drums and the bass do on the
// sixteenths of a bar is heard over four bars and becomes a loop of one or two bars with up to four voices. A voice strikes where the song has its hits
// and nowhere else, and each strike has a place from 0 to 1: where in the loop it lies, so a loop is a figure the eye can learn. The loop holds. Every
// four bars one small thing about it changes, by what changed in the music; after sixteen it is home again. A build winds it tighter, a drop sets all
// voices together for a bar, a break leaves one.
//
// It runs on the beat count (proto/score.js `pos`), not on the hits as they are heard, which come 50 to 110 ms after they sound. What is told is worked
// out from the place in the song alone, so held time holds it and time that runs back runs it back. Pure: no DOM, no clock, no chance; a step allocates nothing.
//
//   createLines()          the bar lines of a song, told as early as the strikes: `step(song)` says whether a bar begins with it; `line` its number, `phrase` which of the eight
//                          bars of a phrase it is. (The score's phrase and its bars part by a hair, so which bar it is is read in the middle of one)
//   PATTERN, VOICES        the numbers; the voices' names, 'kick', 'snare', 'hat', 'bass'
//   (`said.change`)        what can change about one voice: 'turn' (its places run the other way), 'step' (they move on by one of eight), 'double' and
//                          'half' (its figure takes half a bar, or two), 'three' (it takes three beats against the bar's four); a voice also 'joins' and 'rests'
//   createPattern()        `{ step(song, events, raw), voices, struck, cell(out, i, n, how), said, lead, bar, slow }`
//     step                 once a frame: `song` the score, `events` the director's, `raw` the features
//     voices[v]            `{ rests, n, x, ago, amp, soon, to }`: the last `PATTERN.echoes` strikes, newest first: their places (-1: everywhere at once), the
//                          beats since, how hard; `n` how many of them there are; `soon` the beats to the next one and `to` its place
//     struck               what strikes with this step, `[{ type, amp }]`: for a thing that listens to the director's events
//     cell(out, i, n, how) what the cell `i` of a row of `n` shows: `out.lit` 0 to 1 by how many strikes ago it was its voice's place (clean steps, they
//                          change on a strike alone), `out.now` 0 to 1 the flash of a strike, gone in half a beat, `out.ago` the beats since, `out.voice`.
//                          `how`: `{ voices, lag, wide }`: a mask of voices (all), the sixteenths a wave takes to come here (0), the cells one strike covers (1)
//     bar, slow            where the bar is, 0 to 1, and the four bars: the slow movement under the strikes
//     lead                 the voice that leads: the lowest that plays
//     known, fit           for how many bars a loop is known, and how much of what the last four bars had it is, 0 to 1 (./pattern-when.js asks)
//     said                 `{ no, round, kind, change, voice, why, part }` of the newest plan: 'home', 'part', 'wind', 'lone'; `round` counts the times it began from home, `fours` the lines of four bars and the drops, whatever changes there

import { clamp, mod } from '../num.js';

export const VOICES = Object.freeze(['kick', 'snare', 'hat', 'bass']);
const [KICK, SNARE, HAT, BASS] = [0, 1, 2, 3];
const V = VOICES.length;

export const PATTERN = Object.freeze({
  /** The strikes a voice leaves behind, and how much of a place is lit by how many strikes ago it was struck. */
  echoes: 6,
  steps: Object.freeze([1, 0.5, 0.27, 0.14, 0.07, 0.03]),
  /** A flash: how long it is full and how fast it falls, beats. */
  hold: 0.1,
  fall: 5.5,
  /** The bars of a part and the parts of a round. */
  part: 4,
  round: 4,
  /** How long after it sounds a hit is heard: what it begins from, and the range it is learned in, seconds; how long before the count a strike is told. */
  lateS: 0.07,
  lateIn: Object.freeze([0.015, 0.115]),
  earlyS: 0.012,
  /** In how many of the last four bars a step must have been struck to come into the loop, and to stay in it. */
  comes: 0.75,
  stays: 0.25,
  /** When the song plays something else: less than this share of a voice's steps, heard or in the loop, are in both, two bars running. */
  strange: 0.3,
  /** The most strikes a voice has in a bar. */
  most: Object.freeze([6, 4, 8, 4]),
  /** How much a strike of the hats counts against one of the kick or the snare when the loop is held against what is heard. */
  hats: 0.25,
  /** How far the bass must rise from one sixteenth to the next for it to have a strike there. */
  bass: 0.1,
  /** What counts as a change of the music from one part to the next: the hits (a share of them), the brightness, the bass. */
  changed: Object.freeze({ dense: 0.2, bright: 0.035, bass: 0.05 }),
  /** From how far on a build the loop is a half, a quarter and an eighth of a bar. */
  wind: Object.freeze([0.35, 0.6, 0.82]),
  /** The sixteenths a drop's voices strike together, on its beats. */
  together: 16,
});

const BARS = 4; // that are listened back to
const RING = 8; // (the one that runs and the one that comes have a place of their own)
const BAR = 16;
const LOOP = 2 * BAR;
const PLANS = 4;
const REACH = 6 * BAR; // how far back strikes are looked for
const ALL = -1;

export const flash = (ago) => (ago < 0 ? 0 : ago <= PATTERN.hold ? 1 : Math.exp((PATTERN.hold - ago) * PATTERN.fall));

export function createLines() {
  let known = 0;
  const self = {
    line: null, phrase: 0,
    step(song) {
      const q = song.pos + PATTERN.earlyS * song.bps;
      const line = Math.floor(q / 4);
      const into = q - line * 4;
      const begins = line !== self.line;
      if (begins) {
        self.line = line;
        known = song.drop.on && Math.abs(line * 4 - song.drop.pos) < 0.5 ? 0 : (known + 1) % 8;
      } else if (into > 1 && into < 3) known = song.bar;
      self.phrase = known;
      return begins;
    },
  };
  return self;
}

const newWay = () => ({ rests: false, turn: false, shift: 0, pace: 1, three: null }); // (`three`: the step it began at)
/** Each voice's own way through the places: the kick runs out in a bar, the snare comes back, the hats go twice as fast, the bass takes two bars. */
const WAYS = Object.freeze([{}, { turn: true }, { pace: 2 }, { pace: 0.5, turn: true }].map((own) => Object.freeze({ ...newWay(), ...own })));
const newPlan = () => ({ from: Infinity, off: 0, len: LOOP, span: BAR, together: 0, on: Array.from({ length: V }, () => new Float32Array(LOOP)), way: Array.from({ length: V }, newWay) });

export function createPattern() {
  // what was heard: how hard each voice was on each sixteenth of each of the last bars, and how low the sound was there
  const heard = Array.from({ length: V }, () => new Float32Array(RING * BAR));
  const low = new Float32Array(BAR);
  const lowN = new Float32Array(BAR);
  const home = newPlan(); // the loop as it was taken, before anything about it changed
  const plans = Array.from({ length: PLANS }, newPlan); // newest first
  const now = { hits: new Float32Array(V), bright: 0, bass: 0, n: 0 };
  const then = { hits: new Float32Array(V), bright: 0, bass: 0, n: 0 };
  const before = new Float32Array(LOOP);
  const strike = VOICES.map((type) => ({ type, amp: 0 }));
  const struckAt = VOICES.map(() => -1);
  const s = {};
  const lines = createLines();
  const self = {
    voices: Array.from({ length: V }, () => ({ rests: true, n: 0, x: new Float32Array(PATTERN.echoes), ago: new Float32Array(PATTERN.echoes), amp: new Float32Array(PATTERN.echoes), soon: 99, to: 0 })),
    said: { no: 0, round: 0, fours: 0, kind: null, change: null, voice: null, why: null, part: 0 },
    struck: [], lead: KICK, bar: 0, slow: 0, known: 0, fit: 0,
  };
  const fits = new Float32Array(BARS); // the last bars, newest first

  function forget(song) {
    for (const list of heard) list.fill(0);
    low.fill(0);
    lowN.fill(0);
    struckAt.fill(-1);
    for (const p of [home, ...plans]) { p.from = Infinity; for (const on of p.on) on.fill(0); }
    for (const m of [now, then]) { m.hits.fill(0); m.bright = 0; m.bass = 0; m.n = 0; }
    Object.assign(s, { songs: song?.songs ?? null, bar: null, bars: 0, late: PATTERN.lateS, since: 0, part: 0, drop: song?.drop.no ?? 0, kind: null, moved: false, fresh: false, tight: 0, turned: 0, jumped: 0, fours: 0, foursAt: 0 });
    Object.assign(self.said, { kind: null, change: null, voice: null, why: null, part: 0 });
    Object.assign(self, { known: 0, fit: 0 });
    fits.fill(0);
  }
  forget(null);

  // ---- what is heard

  /** Moves the list on by `by` places, round its end. */
  const spare = new Float32Array(RING * BAR);
  function shift(list, by) { spare.set(list); for (let i = 0; i < list.length; i++) list[mod(i + by, list.length)] = spare[i]; }
  const slot = (bar, i) => mod(bar, RING) * BAR + i;
  function hear(song, events, raw) {
    const at = (song.pos - s.late * song.bps) * 4;
    for (const e of events ?? []) {
      const v = e.type === 'kick' ? KICK : e.type === 'snare' ? SNARE : e.type === 'hat' ? HAT : -1;
      if (v < 0) continue;
      const step = Math.round(at);
      s.late = clamp(s.late + ((at - step) / 4 / song.bps) * 0.04, ...PATTERN.lateIn);
      const bar = Math.floor(step / BAR);
      const k = slot(bar, step - bar * BAR);
      heard[v][k] = Math.max(heard[v][k], clamp(e.amp ?? 1, 0.4, 1));
      now.hits[v]++;
    }
    const i = mod(Math.floor(at), BAR);
    low[i] += ((raw?.bass ?? 0) - low[i]) * (lowN[i] < 4 ? 0.3 : 0.08);
    lowN[i]++;
    now.bright += raw?.cent ?? 0;
    now.bass += raw?.bass ?? 0;
    now.n++;
  }
  /** The bars there are to listen back to: four, fewer when it was heard anew. */
  const back = () => Math.min(BARS, s.bars);
  /** In how many of the last bars the voice struck on the step `i` (of the even or the odd ones alone), 0 to 1. */
  function often(v, i, odd = null) {
    let hits = 0;
    let of = 0;
    for (let b = 1; b <= back(); b++) {
      if (odd !== null && mod(s.bar - b, 2) !== odd) continue;
      of++;
      if (heard[v][slot(s.bar - b, i)] > 0) hits++;
    }
    return of ? hits / of : 0;
  }
  const loud = (v, i) => { let most = 0; for (let b = 1; b <= back(); b++) most = Math.max(most, heard[v][slot(s.bar - b, i)]); return most; };
  /** The share of the voice's strikes that the song had in the bar `back` bars ago. */
  const kept = (v, back) => { let of = 0; let hits = 0; for (let i = 0; i < BAR; i++) if (home.on[v][i] || home.on[v][i + BAR]) { of++; if (heard[v][slot(s.bar - back, i)] > 0) hits++; } return of ? hits / of : 0; };
  /** Whether the kick or the snare played something else in that bar: of all the steps it has there or in the loop, few are in both. */
  function strange(back) {
    for (const v of [KICK, SNARE]) {
      let both = 0;
      let all = 0;
      let had = 0;
      for (let i = 0; i < BAR; i++) {
        const h = heard[v][slot(s.bar - back, i)] > 0;
        const l = home.on[v][i] > 0 || home.on[v][i + BAR] > 0;
        if (h) had++;
        if (h || l) all++;
        if (h && l) both++;
      }
      if (had > 1 && all > 2 && both < all * PATTERN.strange) return true;
    }
    return false;
  }
  /** How much of the bar that ended the loop is: of all the steps the kick and the snare have there or in the loop, the share both have; of the hats, which are many, the loop's own. */
  function matched() {
    let both = 0;
    let all = 0;
    for (const v of [KICK, SNARE, HAT]) for (let i = 0; i < BAR; i++) {
      const h = heard[v][slot(s.bar - 1, i)] > 0;
      const l = home.on[v][mod((s.bar - 1) * BAR + i - home.off, LOOP)] > 0;
      const weighs = v === HAT ? (l ? PATTERN.hats : 0) : h || l ? 1 : 0;
      all += weighs;
      if (h && l) both += weighs;
    }
    return all >= 1 ? both / all : 0;
  }
  const inBar = (v, back) => { for (let i = 0; i < BAR; i++) if (heard[v][slot(s.bar - back, i)] > 0) return true; return false; };

  // ---- the loop

  /** Take the voice's strikes from what was heard. A step that is in the loop leaves it only when it is hardly heard any more: what is on the edge does not flicker. */
  function takeVoice(v) {
    const on = home.on[v];
    const was = (i) => on[i] > 0;
    let count = 0;
    for (let i = 0; i < BAR; i++) {
      let a = 0;
      let b = 0;
      if (v === BASS) {
        // (the bass strikes where it rises between the kicks: with them it is one sound)
        const free = home.on[KICK][i] === 0 && home.on[KICK][mod(i - 1, BAR)] === 0;
        a = b = free && lowN[i] > 1 && low[i] - low[mod(i - 1, BAR)] > PATTERN.bass ? 0.8 : 0;
      } else {
        const [p, q] = [often(v, i, 0), often(v, i, 1)];
        if (Math.abs(p - q) === 1 && s.bars >= BARS) { a = p; b = q; } else a = b = often(v, i) >= (!s.fresh && (was(i) || was(i + BAR)) ? PATTERN.stays : PATTERN.comes) ? 1 : 0;
        a *= loud(v, i);
        b *= loud(v, i);
      }
      on[i] = a;
      on[i + BAR] = b;
      if (a || b) count++;
    }
    // (too many to be a figure: those between the eighths go first, then those between the beats)
    for (const grid of [2, 4]) if (count > PATTERN.most[v]) for (let i = 0; i < BAR && count > PATTERN.most[v]; i++) if (i % grid && (on[i] || on[i + BAR])) { on[i] = on[i + BAR] = 0; count--; }
    return count;
  }
  /** Take the whole loop: whether it is another one now. When nothing was heard the old one holds. */
  function take() {
    let any = false;
    for (let v = 0; v < 3; v++) if (inBar(v, 1) || inBar(v, 2)) any = true;
    if (!any) return false;
    let other = false;
    home.off = 0;
    for (let v = 0; v < V; v++) {
      before.set(home.on[v]);
      const { rests } = home.way[v];
      Object.assign(home.way[v], WAYS[v]);
      // (one that is not heard now rests, and its strikes are kept for when it is back)
      if (takeVoice(v) === 0) { home.on[v].set(before); home.way[v].rests = true; }
      if (home.way[v].rests !== rests) other = true;
      for (let i = 0; i < LOOP; i++) if ((before[i] > 0) !== (home.on[v][i] > 0)) other = true;
    }
    return other;
  }

  /** A new plan from the step `from` on, like `of`. */
  function begin(from, kind, of, why = null, change = null, voice = null) {
    const p = plans.pop();
    for (let i = plans.length - 1; i >= 0; i--) if (plans[i].from >= from) { plans[i].from = Infinity; plans.push(plans.splice(i, 1)[0]); }
    plans.unshift(p);
    if (p !== of) for (let v = 0; v < V; v++) { p.on[v].set(of.on[v]); Object.assign(p.way[v], of.way[v]); }
    p.from = from;
    p.off = of.off;
    p.len = LOOP;
    p.span = BAR;
    p.together = 0;
    s.kind = kind;
    Object.assign(self.said, { kind, change, voice: voice === null ? null : VOICES[voice], why, part: s.part, no: self.said.no + 1 });
    return p;
  }

  const has = (p, v) => { for (let i = 0; i < LOOP; i++) if (p.on[v][i] > 0) return true; return false; };
  const plays = (p, v) => !p.way[v].rests && has(p, v);
  const lowest = (p) => { for (const v of [KICK, SNARE, BASS, HAT]) if (plays(p, v)) return v; return KICK; };
  /** What the next part changes, `[change, voice, why]`: by what the music did since the part before. */
  function changeOf(p) {
    const per = (m, v) => (m.hits[v] / Math.max(m.n, 1)) * 1000;
    let most = 0;
    let of = KICK;
    let all = 0;
    for (let v = 0; v < 3; v++) { const d = per(now, v) - per(then, v); all += per(then, v); if (Math.abs(d) > Math.abs(most) && plays(p, v)) { most = d; of = v; } }
    const dense = all > 0 ? most / all : 0;
    const bright = now.bright / Math.max(now.n, 1) - then.bright / Math.max(then.n, 1);
    const bass = now.bass / Math.max(now.n, 1) - then.bass / Math.max(then.n, 1);
    const { changed } = PATTERN;
    const top = [HAT, SNARE, KICK].find((v) => plays(p, v)) ?? KICK;
    if (then.n > 0) {
      if (Math.abs(dense) > changed.dense) {
        // (a voice that is as fast or as slow as it can be moves on by a step)
        const change = dense > 0 ? 'double' : 'half';
        return [paceOf(p.way[of], change) === p.way[of].pace ? 'step' : change, of, dense > 0 ? 'more hits' : 'fewer hits'];
      }
      if (Math.abs(bright) > changed.bright) return ['turn', top, bright > 0 ? 'brighter' : 'darker'];
      if (Math.abs(bass) > changed.bass) return ['step', plays(p, BASS) ? BASS : KICK, bass > 0 ? 'more bass' : 'less bass'];
    }
    // (music that stands still: the pattern goes against it, one voice after another)
    s.turned++;
    const list = [SNARE, HAT, BASS, KICK].filter((v) => plays(p, v));
    const v = list.length ? list[s.turned % list.length] : KICK;
    return [s.turned % 2 ? 'three' : 'turn', v, 'the music holds'];
  }
  const paceOf = (way, change) => clamp(way.pace * (change === 'double' ? 2 : 0.5), 0.5, 2);
  function alter(way, change, from) {
    if (change === 'turn') way.turn = !way.turn;
    else if (change === 'step') way.shift = mod(way.shift + 1 / 8, 1);
    else if (change === 'three') way.three = way.three === null ? from : null;
    else way.pace = paceOf(way, change);
  }

  /** Four bars begin at the step `from`: told when it is there. */
  const four = (from) => { s.fours++; s.foursAt = from; };

  /** A bar begins: what the next ones play. */
  function barLine(ofPhrase) {
    const from = s.bar * BAR;
    const p = plans[0];
    if (!s.fresh && s.bars >= BARS && s.since >= 2 && (s.kind === 'home' || s.kind === 'part') && strange(1) && strange(2)) {
      // the song plays something else, and no drop said so: its loop is what these two bars had
      Object.assign(s, { bars: 2, since: 1, part: 0, moved: false, fresh: true, kind: 'home', why: 'it plays something else' });
      self.said.round++;
      four(from);
    }
    if (s.fresh && s.kind === 'home') {
      // (the drop's drums are not the build's: its loop is what its first bar had, set right after two and after four)
      if ((s.bars === 1 || s.bars === 2 || s.bars === BARS) && take()) begin(from, 'home', home, s.why);
      s.since++;
      if (s.bars < BARS) return;
      s.fresh = false;
      s.since = 0;
      four(from);
      s.part = (s.part + 1) % PATTERN.round;
      remember();
      return;
    }
    if (s.bars < BARS) return;
    if (s.kind === null) { if (take()) { s.since = 0; s.part = 0; self.said.round++; four(from); begin(from, 'home', home, 'the loop is known'); remember(); } return; }
    if (s.kind === 'wind' || s.kind === 'lone') return; // (these end by themselves)
    s.since++;
    // a voice the song stopped rests, one it has again joins: the one change of these four bars, so it waits for no part. (Two bars without it say so: one is a fill.)
    for (let v = 0; v < 3 && !s.moved; v++) {
      const { rests } = p.way[v];
      if (!has(home, v) || (rests ? kept(v, 1) < 0.5 : inBar(v, 1) || inBar(v, 2))) continue;
      home.way[v].rests = !rests;
      begin(from, 'part', p, rests ? 'it plays' : 'it is gone', rests ? 'joins' : 'rests', v).way[v].rests = !rests;
      s.moved = true;
    }
    if (s.moved && s.since < PATTERN.part) return;
    if (s.since < PATTERN.part || (ofPhrase % PATTERN.part !== 0 && s.since < 2 * PATTERN.part - 1)) return;
    s.since = 0;
    four(from);
    s.part = (s.part + 1) % PATTERN.round;
    if (s.part === 0) { take(); self.said.round++; begin(from, 'home', home, 'sixteen bars'); } else if (!s.moved) {
      const [change, v, why] = changeOf(p);
      alter(begin(from, 'part', p, why, change, v).way[v], change, from);
    }
    s.moved = false;
    remember();
  }
  /** What the music was in the part that ends, for the next to be held against. */
  function remember() {
    then.hits.set(now.hits);
    Object.assign(then, { bright: now.bright, bass: now.bass, n: now.n });
    now.hits.fill(0);
    Object.assign(now, { bright: 0, bass: 0, n: 0 });
  }

  /** The song's own turns, which wait for no part: a drop, a break, a build. */
  function turns(song, at) {
    if (song.drop.no !== s.drop) {
      s.drop = song.drop.no;
      if (song.drop.on) {
        const from = Math.round(song.drop.pos * 4);
        s.part = 0;
        s.since = Math.floor((at - from) / BAR);
        s.moved = false;
        s.fresh = true;
        s.why = 'the drop has its own';
        self.said.round++;
        four(from);
        s.bars = s.since;
        begin(from, 'home', home, 'the drop').together = PATTERN.together;
        remember();
        return;
      }
    }
    if (s.kind === null) return;
    const beat = Math.ceil(at / 4) * 4;
    if (song.part === 'break' || song.rest > 0.5) {
      if (s.kind !== 'lone') {
        const p = begin(beat, 'lone', home, 'a break');
        const v = lowest(home);
        for (let i = 0; i < V; i++) p.way[i].rests = i !== v;
        p.way[v].pace = 0.5;
      }
      return;
    }
    const tight = song.part === 'build' ? PATTERN.wind.filter((b) => song.build >= b).length : 0;
    if (tight > (s.kind === 'wind' ? s.tight : 0)) {
      s.tight = tight;
      const p = begin(tight > 1 ? beat : Math.ceil(at / 8) * 8, 'wind', home, 'a build');
      p.len = BAR >> tight;
      p.span = tight > 2 ? BAR / 2 : BAR;
      for (let v = 0; v < V; v++) {
        // (the first piece of the loop over and over, each voice on its first step too, in the end all the same way: more strikes to a bar, and the row fills)
        if (!p.way[v].rests && v !== BASS) p.on[v][0] = Math.max(p.on[v][0], 0.8);
        Object.assign(p.way[v], { pace: 1, shift: 0, turn: tight < 2 && p.way[v].turn });
      }
    } else if (s.kind === 'lone' || (s.kind === 'wind' && song.part !== 'build')) {
      s.tight = 0;
      s.since = 0;
      s.part = 0;
      begin(beat, 'home', home, s.kind === 'lone' ? 'the break is over' : 'the build is over');
    }
  }

  // ---- what is told

  const planAt = (step) => { for (let i = 0; i < PLANS; i++) if (plans[i].from <= step) return plans[i]; return null; };
  /** How hard the voice strikes on the step, 0 for not at all. */
  function strikes(p, v, step) {
    const i = step - p.from;
    if (i < p.together) return !home.way[v].rests && i % 4 === 0 ? 1 : 0;
    return p.way[v].rests ? 0 : p.on[v][mod(p.len < BAR ? i : step - p.off, p.len)];
  }
  function placeOf(p, v, step) {
    const i = step - p.from;
    if (i < p.together) return ALL;
    const w = p.way[v];
    const span = w.three !== null ? 12 : p.span / w.pace;
    const x = mod(w.three !== null ? step - w.three : p.len < BAR ? i : step - p.off, span) / span;
    return mod((w.turn ? -x : x) + w.shift, 1);
  }
  function tell(q) {
    const k0 = Math.floor(q);
    if (q >= s.foursAt) self.said.fours = s.fours;
    self.struck.length = 0;
    for (let v = 0; v < V; v++) {
      const to = self.voices[v];
      to.n = 0;
      for (let k = k0; k > k0 - REACH && to.n < PATTERN.echoes; k--) {
        const p = planAt(k);
        if (!p) break;
        const amp = strikes(p, v, k);
        if (!(amp > 0)) continue;
        if (to.n === 0) {
          // (one that was missed by half a beat is no news any more, nor is one that is run back to)
          if (k > struckAt[v] && q - k < 2) { strike[v].amp = amp; self.struck.push(strike[v]); }
          struckAt[v] = k;
        }
        to.x[to.n] = placeOf(p, v, k);
        to.ago[to.n] = (q - k) / 4;
        to.amp[to.n] = amp;
        to.n++;
      }
      for (let i = to.n; i < PATTERN.echoes; i++) { to.x[i] = 0; to.ago[i] = 99; to.amp[i] = 0; }
      to.rests = plans[0].from === Infinity || plans[0].way[v].rests;
      to.soon = 99;
      for (let k = k0 + 1; k <= k0 + LOOP; k++) {
        const p = planAt(k);
        if (!p || !(strikes(p, v, k) > 0)) continue;
        to.soon = (k - q) / 4;
        to.to = placeOf(p, v, k);
        break;
      }
    }
    self.lead = lowest(plans[0]);
    self.bar = mod(q / BAR, 1);
    self.slow = mod((q - s.jumped) / (BAR * PATTERN.part), 1);
  }

  self.step = (song, events = null, raw = null) => {
    if (song.songs !== s.songs) forget(song);
    if (song.slip) {
      // (the count jumped: the loop goes along, and so does what was heard)
      const by = Math.round(song.slip * 4);
      for (const p of [home, ...plans]) {
        p.from += by;
        p.off += by;
        for (const w of p.way) if (w.three !== null) w.three += by;
      }
      for (let v = 0; v < V; v++) { struckAt[v] += by; shift(heard[v], by); }
      shift(low, by);
      shift(lowN, by);
      s.jumped += by;
      s.foursAt += by;
      s.bars = Math.max(s.bars - 1, 0);
      s.bar = null;
    }
    const q = (song.pos + PATTERN.earlyS * song.bps) * 4;
    if (!song.held) {
      if (!song.quiet && song.pos > 0) hear(song, events, raw);
      lines.step(song);
      const bar = Math.floor(q / BAR);
      if (bar !== s.bar) {
        if (s.bar !== null) s.bars = Math.abs(bar - s.bar) === 1 ? Math.min(s.bars + 1, 99) : s.bars;
        s.bar = bar;
        for (const list of heard) list.fill(0, slot(bar + 1, 0), slot(bar + 1, 0) + BAR);
        fits.copyWithin(1, 0);
        fits[0] = s.kind === null ? 0 : matched();
        self.fit = (fits[0] + fits[1] + fits[2] + fits[3]) / BARS;
        self.known = s.kind === null ? 0 : self.known + 1;
        if (!song.quiet) barLine(lines.phrase);
      }
      if (!song.quiet) turns(song, Math.floor(q));
    }
    tell(q);
    return self;
  };

  self.cell = (out, i, n, { voices = 15, lag = 0, wide = 1 } = {}) => {
    out.lit = 0; out.now = 0; out.ago = 99; out.voice = 0;
    for (let v = 0; v < V; v++) {
      if (!(voices & (1 << v))) continue;
      const { x, ago, amp, n: many } = self.voices[v];
      for (let j = 0, k = 0; j < many; j++) {
        const since = ago[j] - lag / 4;
        if (since < 0) continue;
        if (x[j] === ALL || mod(i - Math.floor(x[j] * n + 1e-6), n) < wide) {
          const lit = PATTERN.steps[k] * amp[j];
          out.now = Math.max(out.now, flash(since) * amp[j]);
          if (lit > out.lit) { out.lit = lit; out.ago = since; out.voice = v; }
          break;
        }
        k++;
      }
    }
    return out;
  };
  return self;
}
