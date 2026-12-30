/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Where the parts of a song begin, told while they begin (./arc-plan.js builds the scene by them). The director calls a section only when it is sure, some
// bars late; a thing that is to come with a part has to come within its first bar. So each beat is held as it sounded (its bands, its notes, its hits, its
// loudness), and after every beat the last two, four and eight are held against the sixteen before them: a very big change is believed after two beats, a clear one
// after a bar, a smaller one after two bars. A drop is a part at once, on its first beat.
// A part heard before is known again by the same measures, and by the song's own memory (vj/song.js) where that is surer.
//
//   createParts()   `step({ bands, loud, events, score, song })`, once a frame, returns one object, rewritten in place:
//       `no`      how many parts have begun in this song (0: too little heard yet; 1: what it begins with), `key` which one it is (the same number when it comes back)
//       `began`   true for the one step in which a part is known to have begun, `at` the beat it began on, `back` whether it was heard before
//       `known`   true for the one step in which a part that seemed new turns out to have been heard before
//       `rise`    what came in with it: `{ kick, snare, hats, bass, tune, loud }`, -1 to 1 each, against the part before
//       `voices`  how much there is of each now, 0 to 1
//     `reset()` for another song; `beats()` how many it has heard, `change(k, after, before, from)` how far the beats from the `k`th on are from those before it (none
//     before the `from`th), 0 where too few are held, and `voicesOver(a, b, to)` how much there is of each voice in the beats `a` to `b`, for who looks back (./arc-known.js)
//   changeOf(a, b, n)   how far two stretches are from each other, of which the second has `n` beats (0: the same; about 1: another part)

import { BANDS, bandCentreHz } from '../../../core/viz-model.js';
import { mod } from '../num.js';

export const PARTS = Object.freeze({
  /** After how many beats a change of what size is believed. */
  sure: Object.freeze([[2, 0.95], [4, 0.5], [8, 0.42]]),
  /** What it is held against, and the shortest part, beats. */
  before: 16,
  least: 16,
  /** The beats after which what a song begins with is its first part; the next may come after as many. */
  opens: 8,
  /** A change that falls so many bars after the part's beginning is likelier to be one: eight, four, two, any other number; `soon` while it is heard for a bar at most. */
  phrase: Object.freeze([1.2, 1.1, 1, 0.85]),
  soon: Object.freeze([1.4, 1.2, 1, 0.85]),
  /** A part is one heard before when it is this near to it, and nearer to it than to the part it follows by this share. */
  same: 0.4,
  nearer: 0.7,
  /** The beats a part is remembered by. */
  kept: 32,
  most: 24,
});

const COARSE = 24;
const PER = BANDS / COARSE;
/** The pitch class of each band over its five octaves, -1 for the rest. */
const PITCH = Int8Array.from({ length: BANDS }, (_, i) => { const n = 12 * Math.log2(bandCentreHz(i) / 440) + 9; return n < -24.5 || n >= 35.5 ? -1 : mod(Math.round(n), 12); });
const [CHROMA, HITS, LOUD, SIZE] = [COARSE, COARSE + 12, COARSE + 16, COARSE + 17];
const RING = 40;

export function changeOf(a, b, n = 16) {
  let bands = 0;
  let notes = 0;
  let hits = 0;
  for (let i = 0; i < COARSE; i++) bands += Math.abs(a[i] - b[i]);
  for (let i = CHROMA; i < HITS; i++) notes += (a[i] - b[i]) ** 2;
  for (let i = HITS; i < LOUD; i++) hits += Math.abs(a[i] - b[i]);
  // (a chord is no part: the notes count in full over two bars, the hits over one)
  return (4.2 * bands) / COARSE + 0.35 * Math.sqrt(notes) * Math.min(1, n / 8) + 0.175 * hits * Math.min(1, n / 4) + Math.abs(a[LOUD] - b[LOUD]);
}

export function createParts() {
  const ring = Array.from({ length: RING }, () => new Float64Array(SIZE));
  const now = new Float64Array(SIZE);
  const was = new Float64Array(SIZE);
  const fresh = new Float64Array(SIZE);
  const known = [];
  const s = {};
  const out = {
    no: 0, key: 0, began: false, back: false, known: false, at: 0,
    rise: { kick: 0, snare: 0, hats: 0, bass: 0, tune: 0, loud: 0 }, voices: { kick: 0, snare: 0, hats: 0, bass: 0, tune: 0, loud: 0 },
  };

  function reset() {
    Object.assign(s, { n: 0, frames: 0, pos: null, songs: null, start: 0, fell: 0, judged: true, section: null });
    known.length = 0;
    now.fill(0);
    Object.assign(out, { no: 0, key: 0, began: false, back: false, known: false, at: 0 });
    for (const k of Object.keys(out.rise)) { out.rise[k] = 0; out.voices[k] = 0; }
  }
  reset();

  /** The mean of the beats `from` to `to` (not included), into `sum`. */
  const mean = (sum, from, to) => {
    sum.fill(0);
    for (let b = from; b < to; b++) { const r = ring[b % RING]; for (let i = 0; i < SIZE; i++) sum[i] += r[i] / (to - from); }
    return sum;
  };
  const voicesOf = (m, to) => {
    let bass = 0; let mid = 0; let most = 0;
    for (let i = 0; i < 6; i++) bass += m[i] / 6;
    for (let i = 9; i < 18; i++) mid += m[i] / 9;
    for (let i = CHROMA; i < HITS; i++) most = Math.max(most, m[i]);
    to.kick = Math.min(1, m[HITS] + m[HITS + 3] * 0.5);
    to.snare = Math.min(1, m[HITS + 1] * 1.6);
    to.hats = m[HITS + 2];
    to.bass = Math.min(1, bass * 1.5);
    to.tune = Math.min(1, mid * 0.9 + most * 0.6);
    to.loud = m[LOUD];
    return to;
  };
  const [vNow, vWas] = [{}, {}];

  /** The part heard before that the last `n` beats sound like, or null. `other` how far they are from what was just there. */
  function knownAs(n, other) {
    let best = null;
    let least = Math.min(PARTS.same, other * PARTS.nearer);
    for (const p of known) {
      if (p.key === out.key) continue;
      const d = changeOf(p.sound, fresh, n);
      if (d < least) { least = d; best = p; }
    }
    return best;
  }

  function begin(start, n, drop) {
    mean(was, Math.max(s.start, start - PARTS.before, 0), Math.max(start, 1));
    mean(fresh, start, s.n);
    const old = out.no ? knownAs(n, changeOf(was, fresh, n)) : null;
    out.no++;
    out.began = true;
    out.back = old !== null;
    if (old) out.key = old.key;
    else {
      if (known.length >= PARTS.most) known.shift();
      out.key = out.no;
      known.push({ key: out.key, sound: Float64Array.from(fresh), n, section: null });
    }
    s.start = start;
    s.judged = old !== null || drop;
    voicesOf(fresh, vNow);
    voicesOf(was, vWas);
    for (const k of Object.keys(out.rise)) out.rise[k] = Math.max(-1, Math.min(1, out.no > 1 ? vNow[k] - vWas[k] : vNow[k]));
  }

  function close() {
    const r = ring[s.n % RING];
    if (s.frames) for (let i = 0; i < SIZE; i++) r[i] = i >= HITS && i < LOUD ? Math.min(1, now[i]) : now[i] / s.frames; else r.fill(0);
    let sum = 0;
    for (let i = CHROMA; i < HITS; i++) sum += r[i] / 12;
    let l = 0;
    for (let i = CHROMA; i < HITS; i++) { r[i] -= sum; l += r[i] ** 2; }
    l = Math.sqrt(l) || 1;
    for (let i = CHROMA; i < HITS; i++) r[i] /= l;
    now.fill(0);
    s.frames = 0;
    s.n++;
  }

  /** What the part sounds like is learned over its first bars; `out.voices` follows the last bar. */
  function learn() {
    voicesOf(mean(fresh, Math.max(0, s.n - 4), s.n), vNow);
    for (const k of Object.keys(out.voices)) out.voices[k] = vNow[k];
    const own = known.find((p) => p.key === out.key);
    if (!own || own.n >= PARTS.kept) return;
    const r = ring[(s.n - 1) % RING];
    own.n++;
    for (let i = 0; i < SIZE; i++) own.sound[i] += (r[i] - own.sound[i]) / own.n;
  }

  function judge(song) {
    const here = known.find((p) => p.key === out.key);
    if (!here) return;
    let old = null;
    if (!s.judged && s.n - s.start >= 12) {
      s.judged = true;
      mean(fresh, s.start, s.n);
      old = knownAs(12, Infinity);
    }
    if (song?.returned) old ??= known.find((p) => p.section === song.section && p.key !== out.key) ?? null;
    if (song && song.section !== null && s.n - s.start >= 20) here.section ??= song.section;
    if (!old || out.back) return;
    known.splice(known.indexOf(here), 1);
    out.key = old.key;
    out.back = true;
    out.known = true;
  }

  function step({ bands = null, loud = 0, events = [], score, song = null }) {
    out.began = false;
    out.known = false;
    if (s.songs !== score.songs) { reset(); s.songs = score.songs; }
    const beat = Math.floor(score.pos);
    // (the count may jump: only what is counted here goes on by one a beat)
    const next = s.pos !== null && beat !== s.pos && !(score.slip && beat - s.pos === score.slip);
    s.pos = beat;
    if (next && s.frames > 2) {
      close();
      learn();
      judge(song);
      const fell = score.fell.no !== s.fell && score.fell.on;
      const mark = mod(beat, 4); // how many beats ago the bar began
      if (!fell && !out.no && s.n >= PARTS.opens) {
        out.at = beat - s.n;
        begin(0, s.n, false);
      } else if (!fell && s.n >= 8) {
        let best = null;
        const least = out.no === 1 ? PARTS.opens : PARTS.least;
        for (const [n, size] of PARTS.sure) {
          const start = s.n - n;
          if (start < 4 || (start - s.start < least && out.no) || (n - mark) % 4 !== 0) continue;
          mean(was, Math.max(s.start, start - PARTS.before), start);
          mean(fresh, start, s.n);
          const bars = Math.round((start - s.start) / 4);
          const v = (changeOf(was, fresh, n) * (n > 4 ? PARTS.phrase : PARTS.soon)[bars % 8 === 0 ? 0 : bars % 4 === 0 ? 1 : bars % 2 === 0 ? 2 : 3]) / size;
          if (v > 1 && (!best || v > best.v)) best = { v, n };
        }
        if (best) { out.at = beat - best.n; begin(s.n - best.n, best.n, false); }
      }
    }
    if (score.fell.on && score.fell.no !== s.fell) {
      s.fell = score.fell.no;
      if (s.n - s.start >= 8 || !out.no) { out.at = beat; mean(fresh, Math.max(0, s.n - 1), Math.max(1, s.n)); begin(s.n, 1, true); s.judged = false; }
    }
    if (bands?.left && !score.quiet) {
      const { left, right } = bands;
      for (let i = 0; i < BANDS; i++) {
        const v = Math.max(left[i], right[i]);
        now[Math.floor(i / PER)] += v / PER;
        if (PITCH[i] >= 0) now[CHROMA + PITCH[i]] += v;
      }
      now[LOUD] += loud;
      s.frames++;
    }
    const late = score.pos - beat >= 0.375;
    for (const e of events) {
      if (e.type === 'kick') now[HITS + (late ? 3 : 0)] = 1;
      else if (e.type === 'snare') now[HITS + 1] = 1;
      else if (e.type === 'hat') now[HITS + 2] += 0.5;
    }
    return out;
  }
  const first = () => Math.max(0, s.n - RING);
  function change(k, after = 8, before = 8, from = 0) {
    const a = Math.max(k - before, from, first());
    const b = Math.min(k + after, s.n);
    return k - a < 2 || b - k < 2 ? 0 : changeOf(mean(was, a, k), mean(fresh, k, b), b - k);
  }
  const voicesOver = (a, b, to) => voicesOf(mean(fresh, Math.max(a, first()), Math.min(b, s.n)), to);
  return { step, reset, out, beats: () => s.n, change, voicesOver };
}
