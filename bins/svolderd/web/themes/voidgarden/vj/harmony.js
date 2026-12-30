/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The chord and the key the music is in, from the analysis frames. Pure: no DOM, no clock, no
// randomness, nothing allocated in a step. The analysis runs once per frame and counts the frames'
// own times, so the same frames give the same chords at any step rate.
//
//   createHarmony()   `{ step(dt, frame, { beat, silent }), chroma, reset() }`
//     step            returns one reused `{ chord, minor, sure, changed, key, keyMinor, keySure,
//                     keyChanged }`; `chord` and `key` are pitch classes 0-11 (C is 0) or null,
//                     `sure` 0-1, `changed` and `keyChanged` true for one step. `frame` is a
//                     decoded frame (`left`, `right`: 240 bands) or null; `beat` the director's
//                     running beat count, or null.
//     chroma          the fast chroma, 12 values with the strongest at 1 (all 0 while it hears
//                     nothing), one reused array
//   BAND_PC, CHROMA_LO, CHROMA_HI, bandChroma(left, right, out)
//                     the plain band chroma the marks layer names its key from
//
// The frame's peaks are read (a tone's frequency is finer than the band it falls in), the notes
// only a lower peak's higher overtones make are taken out, and what is left is folded into 12 pitch
// classes, corrected by how far the music is tuned off. That chroma is matched against the 24 major
// and minor triads.

import { BANDS, bandCentreHz } from '../../../core/viz-model.js';
import { clamp, mod } from '../num.js';

/** Every number is a proposal. Times are seconds of frames; levels are dB. */
export const HARMONY = Object.freeze({
  /** Peaks are looked for between these; the lower ones only to know whose overtones are whose. */
  peakLoHz: 45,
  peakHiHz: 2100,
  /** The lowest peak that counts as a chord note (below, the bands cannot tell semitones apart). */
  noteLoHz: 122,
  /** A note higher than this counts less, by topHz / hz: the top is melody and overtones. */
  topHz: 500,
  /** A peak stands this far over the dips beside it, and this close to the frame's strongest. */
  prominenceDb: 9,
  rangeDb: 30,
  /** A peak at 5, 7, 9 or 10 times a lower one (notes only the lower note's timbre makes,
   * so one note is not read as a chord) has this much of its amplitude / h taken off. */
  overtone: 1.3,
  overtoneCents: 40,
  /** The fast chroma's time constant: about a beat. */
  fastS: 0.25,
  /** How long the tuning is averaged. */
  tuneS: 4,
  /** A template's overtones: the h-th partial counts `partial ** (h - 1)`. */
  partial: 0.45,
  /** A chord is named at all only when its match, the share of the chroma in its three notes and
   * the weakest of them against the strongest reach these. */
  match: 0.8,
  share: 0.66,
  weakest: 0.2,
  /** A new chord must match this much better than the one held, this long. */
  margin: 0.07,
  holdS: 0.35,
  /** ...and this many times as long when it shares two notes with the one held. */
  alike: 2,
  /** The held chord is let go after this long with no chord near it. */
  loseS: 1.2,
  /** A confirmed change waits at most this long for its beat. */
  waitS: 0.6,
  /** The key's chroma: a mean over the time chords are heard. */
  keyS: 12,
  /** No key before this much of chords; the profile match and its lead over the next key. */
  keyHeardS: 8,
  keyMatch: 0.6,
  keyLead: 0.04,
  /** The held key must be led by another this long (the lead asked is twice as large for the
   * relative key), and the new one must be the leader for the last `keySameS` of it. Time the
   * held key is back counts twice against it. */
  keyHoldS: 30,
  keySameS: 4,
  /** Silence this long ends the song: chord and key start again. */
  forgetS: 5,
  /** No frame for this long counts as silence. */
  staleS: 0.25,
});

/** The chroma's range, Hz: a quarter tone under C2 to a quarter tone under C7. */
export const CHROMA_LO = 65.41 * 2 ** (-1 / 24);
export const CHROMA_HI = 2093 * 2 ** (-1 / 24);

/** The pitch class of each band's centre, -1 for a band the chroma leaves out: it counts whole
 * octaves, C2 (65.4 Hz) up to just under C7, so every pitch class has the same number of bands
 * (under it the bands are wider than a semitone, over it the harmonics blur). */
export const BAND_PC = new Int8Array(BANDS);
for (let i = 0; i < BANDS; i++) {
  const f = bandCentreHz(i);
  const pc = Math.round(12 * Math.log2(f / 440)) + 9;
  BAND_PC[i] = f < CHROMA_LO || f >= CHROMA_HI ? -1 : mod(pc, 12);
}

/** The two sides' bands (the louder of each) as 12 pitch classes in `out`: what stands over the
 * mean of the bands, squared (the bands are dB-mapped, so every one has a high floor). */
export function bandChroma(left, right, out) {
  out.fill(0);
  let mean = 0;
  let n = 0;
  for (let i = 0; i < BANDS; i++) {
    if (BAND_PC[i] < 0) continue;
    mean += Math.max(left[i], right[i]);
    n++;
  }
  mean /= n;
  for (let i = 0; i < BANDS; i++) {
    const pc = BAND_PC[i];
    if (pc < 0) continue;
    const w = Math.max(0, Math.max(left[i], right[i]) - mean);
    out[pc] += w * w;
  }
  return out;
}

const BYTE_DB = 72 / 255;
/** A band byte as an amplitude; 0 is silence. */
const AMP = new Float64Array(256);
for (let b = 1; b < 256; b++) AMP[b] = 10 ** ((b * BYTE_DB - 72) / 20);

let LO = 0;
while (bandCentreHz(LO) < HARMONY.peakLoHz) LO++;
let HI = LO;
while (bandCentreHz(HI) < HARMONY.peakHiHz) HI++;

const MAX_PEAKS = 64;
/** How far to each side of a peak its dips are looked for, bands. */
const SIDE = 12;

/** The 24 triads as unit vectors: 0-11 major by root, 12-23 minor. */
const TRIADS = [];
for (let c = 0; c < 24; c++) {
  const t = new Float64Array(12);
  const root = c % 12;
  for (const note of [0, c < 12 ? 4 : 3, 7]) {
    for (let h = 1; h <= 6; h++) {
      t[(root + note + Math.round(12 * Math.log2(h))) % 12] += HARMONY.partial ** (h - 1);
    }
  }
  const norm = Math.hypot(...t);
  for (let j = 0; j < 12; j++) t[j] /= norm;
  TRIADS.push(t);
}

/** A triad's notes as 12 bits. */
const bits = (c) => [0, c < 12 ? 4 : 3, 7].reduce((m, n) => m | (1 << ((c + n) % 12)), 0);
const NOTES_OF = Array.from({ length: 24 }, (_, c) => bits(c));
/** How many notes triads `a` and `b` share. */
function common(a, b) {
  let m = NOTES_OF[a] & NOTES_OF[b];
  let n = 0;
  for (; m; m &= m - 1) n++;
  return n;
}

/** The key profiles (Krumhansl and Kessler), mean taken off and unit length: 0-11 major, 12-23 minor. */
const KEYS = [];
for (const [c, profile] of [
  [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
].entries()) {
  const mean = profile.reduce((a, b) => a + b) / 12;
  const norm = Math.hypot(...profile.map((v) => v - mean));
  for (let k = 0; k < 12; k++) {
    const t = new Float64Array(12);
    for (let j = 0; j < 12; j++) t[(j + k) % 12] = (profile[j] - mean) / norm;
    KEYS[c * 12 + k] = t;
  }
}

/** Whether keys `a` and `b` (0-23) are a major key and its relative minor. */
const relative = (a, b) => {
  const [maj, min] = a < 12 ? [a, b] : [b, a];
  return maj < 12 && min >= 12 && (maj + 9) % 12 === min % 12;
};

export function createHarmony() {
  const out = {
    chord: null, minor: false, sure: 0, changed: false,
    key: null, keyMinor: false, keySure: 0, keyChanged: false,
  };
  const chroma = new Float32Array(12);
  const fast = new Float64Array(12);
  const now = new Float64Array(12);
  const slow = new Float64Array(12);
  const score = new Float64Array(24);
  const keyScore = new Float64Array(24);
  const v = new Uint8Array(BANDS);
  const peakHz = new Float64Array(MAX_PEAKS);
  const peakAmp = new Float64Array(MAX_PEAKS);
  const s = {
    at: null, age: 0, quiet: 0, tuneX: 0, tuneY: 0,
    held: -1, last: -1, cand: -1, candS: 0, lostS: 0,
    pending: -1, pendingBeat: 0, pendingS: 0,
    heardS: 0, key: -1, keyCand: -1, keyCandS: 0, keyOffS: 0, keyNews: false,
  };

  function reset() {
    fast.fill(0);
    slow.fill(0);
    chroma.fill(0);
    s.at = null;
    s.age = s.quiet = s.tuneX = s.tuneY = s.candS = s.lostS = s.pendingS = s.heardS = s.keyCandS = s.keyOffS = 0;
    s.held = s.last = s.cand = s.pending = s.key = s.keyCand = -1;
    s.keyNews = false;
    out.chord = out.key = null;
    out.minor = out.keyMinor = out.changed = out.keyChanged = false;
    out.sure = out.keySure = 0;
  }

  /** The frame's peaks into `peakHz` and `peakAmp`, lowest first; returns how many. */
  function peaks(left, right) {
    for (let i = 0; i < BANDS; i++) v[i] = Math.max(left[i], right[i]);
    let top = 0;
    for (let i = LO; i < HI; i++) if (v[i] > top) top = v[i];
    const floor = Math.max(1, top - HARMONY.rangeDb / BYTE_DB);
    const rise = HARMONY.prominenceDb / BYTE_DB;
    let n = 0;
    for (let i = LO; i < HI && n < MAX_PEAKS; i++) {
      const x = v[i];
      if (x < floor || x < v[i - 1] || x <= v[i + 1]) continue;
      let dipL = x;
      for (let j = i - 1; j >= i - SIDE && j >= 0 && v[j] <= x; j--) if (v[j] < dipL) dipL = v[j];
      let dipR = x;
      for (let j = i + 1; j <= i + SIDE && v[j] <= x; j++) if (v[j] < dipR) dipR = v[j];
      if (x - Math.max(dipL, dipR) < rise) continue;
      // the frequency: the centre of the power on the peak's own slopes
      let sum = AMP[x] * AMP[x];
      let at = sum * i;
      for (let dir = -1; dir <= 1; dir += 2) {
        let prev = x;
        for (let j = i + dir; j >= 0 && j < BANDS && v[j] <= prev && x - v[j] < rise; j += dir) {
          const p = AMP[v[j]] * AMP[v[j]];
          sum += p;
          at += p * j;
          prev = v[j];
        }
      }
      peakHz[n] = bandCentreHz(at / sum);
      peakAmp[n] = AMP[x];
      n++;
    }
    return n;
  }

  /** The frame's notes, the high overtones taken out, into `now`; `k` the tuning mean's step. */
  function notes(left, right, k) {
    now.fill(0);
    const n = peaks(left, right);
    const off = Math.atan2(s.tuneY, s.tuneX) / (2 * Math.PI);
    let x = 0;
    let y = 0;
    let total = 0;
    for (let j = 0; j < n; j++) {
      const hz = peakHz[j];
      if (hz < HARMONY.noteLoHz) continue;
      let a = peakAmp[j];
      for (let i = 0; i < j; i++) {
        const h = Math.round(hz / peakHz[i]);
        if (h !== 5 && h !== 7 && h !== 9 && h !== 10) continue;
        if (Math.abs(1200 * Math.log2(hz / (peakHz[i] * h))) > HARMONY.overtoneCents) continue;
        a -= (HARMONY.overtone * peakAmp[i]) / h;
      }
      if (a <= 0) continue;
      const pos = 12 * Math.log2(hz / 440) + 9;
      x += a * Math.cos(2 * Math.PI * pos);
      y += a * Math.sin(2 * Math.PI * pos);
      total += a;
      // shared between the two nearest notes, nearly all to one that is close
      const p = pos - off;
      const low = Math.floor(p);
      const near = Math.sin((Math.PI / 2) * (p - low)) ** 2;
      const lowPc = mod(low, 12);
      // the higher a peak, the more likely it is melody or overtone
      const w = a * (hz > HARMONY.topHz ? HARMONY.topHz / hz : 1);
      now[lowPc] += w * (1 - near);
      now[(lowPc + 1) % 12] += w * near;
    }
    if (total > 0) {
      s.tuneX += (x / total - s.tuneX) * k;
      s.tuneY += (y / total - s.tuneY) * k;
    }
  }

  /** The best triad for the fast chroma, or -1 when none is clearly there; fills `score`. */
  function match() {
    let norm = 0;
    let sum = 0;
    for (let j = 0; j < 12; j++) {
      norm += fast[j] * fast[j];
      sum += fast[j];
    }
    norm = Math.sqrt(norm);
    let best = 0;
    for (let c = 0; c < 24; c++) {
      let d = 0;
      for (let j = 0; j < 12; j++) d += fast[j] * TRIADS[c][j];
      score[c] = norm > 1e-6 ? d / norm : 0;
      if (score[c] > score[best]) best = c;
    }
    if (score[best] < HARMONY.match) return -1;
    const a = fast[best % 12];
    const b = fast[(best + (best < 12 ? 4 : 3)) % 12];
    const c = fast[(best + 7) % 12];
    if ((a + b + c) / sum < HARMONY.share) return -1;
    if (Math.min(a, b, c) < HARMONY.weakest * Math.max(a, b, c)) return -1;
    return best;
  }

  /** The key's turn, after `dt` seconds of the chord `heard`. */
  function keyStep(dt) {
    s.heardS += dt;
    const k = 1 - Math.exp(-dt / HARMONY.keyS);
    let top = 0;
    for (let j = 0; j < 12; j++) if (fast[j] > top) top = fast[j];
    let mean = 0;
    for (let j = 0; j < 12; j++) {
      slow[j] += (fast[j] / top - slow[j]) * k;
      mean += slow[j] / 12;
    }
    let norm = 0;
    for (let j = 0; j < 12; j++) norm += (slow[j] - mean) ** 2;
    norm = Math.sqrt(norm);
    if (s.heardS < HARMONY.keyHeardS || !(norm > 1e-6)) return;
    let best = 0;
    for (let c = 0; c < 24; c++) {
      let d = 0;
      for (let j = 0; j < 12; j++) d += (slow[j] - mean) * KEYS[c][j];
      keyScore[c] = d / norm;
      if (keyScore[c] > keyScore[best]) best = c;
    }
    let second = -1;
    for (let c = 0; c < 24; c++) if (c !== best && keyScore[c] > second) second = keyScore[c];
    if (s.key < 0) {
      if (keyScore[best] >= HARMONY.keyMatch && keyScore[best] - second >= HARMONY.keyLead) s.key = best;
    } else {
      const lead = HARMONY.keyLead * (relative(best, s.key) ? 2 : 1);
      if (best !== s.key && keyScore[best] >= HARMONY.keyMatch && keyScore[best] - keyScore[s.key] >= lead) {
        if (s.keyCand !== best) {
          s.keyCand = best;
          s.keyCandS = 0;
        }
        s.keyCandS += dt;
        s.keyOffS += dt;
        if (s.keyOffS >= HARMONY.keyHoldS && s.keyCandS >= HARMONY.keySameS) {
          s.key = best;
          s.keyCand = -1;
          s.keyOffS = 0;
          s.keyNews = true;
        }
      } else {
        s.keyCand = -1;
        s.keyOffS = Math.max(0, s.keyOffS - 2 * dt);
      }
    }
    if (s.key >= 0) {
      out.key = s.key % 12;
      out.keyMinor = s.key >= 12;
      out.keySure = clamp((keyScore[s.key] - 0.5) * 2.5);
    }
  }

  /** One frame, `dt` seconds after the one before. */
  function hear(frame, dt, beat) {
    notes(frame.left, frame.right, 1 - Math.exp(-dt / HARMONY.tuneS));
    const k = 1 - Math.exp(-dt / HARMONY.fastS);
    let top = 0;
    for (let j = 0; j < 12; j++) {
      fast[j] += (now[j] - fast[j]) * k;
      if (fast[j] > top) top = fast[j];
    }
    for (let j = 0; j < 12; j++) chroma[j] = top > 1e-4 ? fast[j] / top : 0;
    const best = match();
    if (best >= 0) keyStep(dt);
    if (best >= 0 && best === s.held) {
      s.lostS = 0;
      s.cand = s.pending = -1;
    } else if (best >= 0 && (s.held < 0 || score[best] - score[s.held] >= HARMONY.margin)) {
      s.lostS += dt;
      if (s.cand !== best) {
        s.cand = best;
        s.candS = 0;
      }
      s.candS += dt;
      if (s.pending >= 0 && s.pending !== best) s.pending = -1;
      // a chord with two of the held one's notes is what a passing note looks like: it waits longer
      const need = HARMONY.holdS * (s.held >= 0 && common(best, s.held) === 2 ? HARMONY.alike : 1);
      if (s.candS >= need && s.pending < 0) {
        // the next beat when it is under half a beat off, else now
        const wait = beat !== null && beat - Math.floor(beat) > 0.5;
        s.pending = best;
        s.pendingBeat = wait ? Math.floor(beat) + 1 : -Infinity;
        s.pendingS = 0;
      }
    } else {
      s.lostS += dt;
      s.cand = s.pending = -1;
    }
    if (s.held >= 0 && s.lostS >= HARMONY.loseS && s.pending < 0) s.held = -1;
    if (s.held < 0) {
      out.chord = null;
      out.sure = best < 0 ? 0 : clamp(s.candS / HARMONY.holdS) * 0.4;
    } else {
      out.sure = clamp((score[s.held] - 0.65) * 4) * clamp(1 - s.lostS / HARMONY.loseS);
    }
  }

  /** The pending chord becomes the chord. */
  function take() {
    s.held = s.pending;
    out.chord = s.held % 12;
    out.minor = s.held >= 12;
    out.changed = s.last >= 0 && s.last !== s.held;
    out.sure = clamp((score[s.held] - 0.65) * 4);
    s.last = s.held;
    s.pending = s.cand = -1;
    s.lostS = 0;
  }

  function step(dt, frame, { beat = null, silent = false } = {}) {
    out.changed = false;
    out.keyChanged = false;
    s.age = frame ? 0 : s.age + dt;
    if (silent || s.age > HARMONY.staleS) {
      s.quiet += dt;
      if (s.quiet > HARMONY.forgetS) {
        reset();
      } else {
        fast.fill(0);
        chroma.fill(0);
        s.cand = s.pending = -1;
        s.at = null;
        out.sure = 0;
      }
      return out;
    }
    s.quiet = 0;
    if (frame) {
      const t = Number.isFinite(frame.t) ? frame.t : null;
      const gap = t !== null && s.at !== null ? Math.min(0.25, Math.max(0, (t - s.at) / 1000)) : 1 / 30;
      s.at = t;
      hear(frame, gap, beat);
    }
    if (s.pending >= 0) {
      s.pendingS += dt;
      if (beat === null || beat >= s.pendingBeat || s.pendingS >= HARMONY.waitS) take();
    }
    if (s.keyNews) {
      out.keyChanged = true;
      s.keyNews = false;
    }
    return out;
  }

  return { step, chroma, reset };
}
