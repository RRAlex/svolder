/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The song's memory: which stretch of the song is playing now, and whether it was heard before in this track. It keeps
// no recording: each beat leaves 23 bytes (the 12 notes' shares and how clear they are, eight coarse bands, the hits on
// the beat's two halves, the section it was given), in a ring that forgets its oldest. The last four bars are held
// against every earlier place in the ring at once: each beat adds its likeness to the running sum of its lag, so a
// stretch that comes back stands out at one lag, whatever the tempo did in between (beats are compared, never seconds)
// and wherever the bar line fell.
//
//   createSong()   `step(dt, { frame, chroma, director, events })` returns one object, rewritten in place:
//                  `section`   the number of this stretch of the song (1, 2, 3...; the same one when it comes back), null
//                              until four bars were heard (a song under 90 a minute: two, here and below)
//                  `times`     how often this section was heard, 1 the first time
//                  `returned`  true for one step, on a bar line, when a section heard before is back
//                  `strength`  1 at the first time, a bit more at each return, never past `1 + SONG.more`
//                  `reset()` forgets everything; `state` is for the checks and the readout: `near` and `far` (how well the
//                  last four bars are explained by this section and by the best other one, 0 to 1), `beats` (kept now) and
//                  `bytes` (what the memory takes)
//
// `frame` is the newly decoded analysis frame or null, `director` the director's live state and `events` its events of this step.
// `chroma` is not read: the notes are worked out here from the whole frame, tune and bass included. The chords' own chroma
// (vj/harmony.js) leaves those out, and two parts of a song in one key look alike without them.
//
// A section ends when the last four bars look like nothing in it; it gets a new number, or its old one when it is a
// section heard before. A return needs four whole bars of proof, and that something else was there in between for
// `SONG.away` beats: a loop that goes on is no return, a short break inside a section is none, and a slow filter is none
// (each four bars still look like the four before). What happens to the memory:
//
//   a new track          forgets all of it, and counts from 1 again
//   a pause, a mute, silence, a gap in the frames, a jump of the tempo
//                        keep all of it, and the section; nothing is said until four whole bars have been heard again
//   a seek               is not announced: the place it lands in is recognised as any other after four bars
//   a tempo misread for a while (half, double, two thirds), beats that stop   nothing: the memory's own beat goes on at the
//                        song's tempo; the director's beats only set it right when they fall near one of its own
//
// Pure: no DOM, no clock but the `dt` handed in, no randomness; a step allocates nothing.

import { BANDS, bandCentreHz } from '../../../core/viz-model.js';
import { SCENE, barOf } from './scenes.js';
import { clamp as clamp01, mod } from '../num.js';

/** The numbers (a look run edits this object). A likeness is 0 to 1; a length is in the memory's own beats, 90 to 180 a minute (a
 * song under 90 is kept in half beats, so its lengths are half as many bars: 5 to 11 seconds for the four bars at any tempo). */
export const SONG = {
  /** The stretch that is compared: four bars. */
  window: 16,
  /** The least likeness at which a stretch counts as the same music. */
  enter: 0.78,
  /** From this likeness a return is said at once; between the two it must hold on the next bar line too. */
  sure: 0.88,
  /** Under this likeness to anything in its own section, the music has left the section. */
  leave: 0.62,
  /** How much better than its own section another one must explain the last four bars. */
  margin: 0.1,
  /** The beats of the four bars that must lie in the older section itself, not in what led into it. */
  proof: 14,
  /** What must have been there in between for a return, and the least between two returns: six bars. */
  away: 24,
  /** How long the music must have left its section before it gets a new number (an old one is looked for first). */
  fresh: 18,
  /** The shortest section. */
  shortest: 8,
  /** Semitones a section may come back higher by (the last chorus's lift), and the likeness that needs. */
  lifts: [1, 2, 3],
  liftEnter: 0.8,
  /** The most the strength gains over 1, and the share of what is left to gain that a return leaves. */
  more: 0.5,
  keep: 0.7,
  /** The weights of the notes, the bands and the hits in how two beats differ. */
  notes: 0.8,
  bands: 0.5,
  hits: 0.06,
  /** The dB between two beats' bands that count as wholly different. */
  bandsDb: 11,
  /** The share of a level change of the whole spectrum that is forgiven. */
  level: 0.25,
  /** How far the notes must stand out of the spectrum to count in full. */
  clear: 0.7,
  /** A section with no repeat inside is left when its sound differs by this (the bands' and the hits' distance). */
  sound: 0.4,
  /** The memory's beat runs at this many a minute or up to twice as many: a tempo under it is kept in half beats, so a tempo read
   * at half or double never moves where a beat begins. */
  slow: 90,
  /** A tempo within this ratio (a natural log) of the song's own is the same tempo. */
  tempo: 0.1,
  /** Beats another tempo (not half or double) must hold before it counts as a jump: a misreading is over sooner. */
  jump: 16,
  /** How far from its own beat a beat of the director's still sets it right, in beats, and how many in a row further off
   * move it all the same. */
  pull: 0.25,
  slips: 4,
  /** A frame at or under this level byte (about -54 dBFS) is silence. */
  quiet: 64,
  /** Seconds of silence, of no frame, or between two frames, that break the run of beats. */
  gap: 1.2,
};

/** The beats kept: 20 minutes at 170 a minute (the memory's own beat, 90 to 180). */
const CAP = 3456;
/** How far back the start of a change is looked for, beats. */
const LOOK = 32;
/** The coarse bands and the bytes of a dB. */
const COARSE = 8;
const PER = BANDS / COARSE;
const BYTES_PER_DB = 255 / 72;
/** Where in a beat its second half's hits begin and end (a hit is found up to a third of a beat after it sounds). */
const HALF = 0.375;
const NEXT = 0.875;
/** The hits' bits of a beat: kick, snare, hats on its first half, then on its second. */
const HIT_BITS = 6;

/** The pitch class of each band from C2 up to just under C7 (whole octaves: each class has the same number of bands), -1
 * for the bands left out. */
const PC = new Int8Array(BANDS);
let pcBands = 0;
for (let i = 0; i < BANDS; i++) {
  const note = 12 * Math.log2(bandCentreHz(i) / 440) + 9;
  PC[i] = note < -24.5 || note >= 35.5 ? -1 : mod(Math.round(note), 12);
  if (PC[i] >= 0) pcBands++;
}

/** The pitch class the notes count band `i` in, -1 for none. */
export const bandClass = (i) => PC[i];

/** How many bits are set in a beat's hits. */
const ONES = Uint8Array.from({ length: 1 << HIT_BITS }, (_, i) => i.toString(2).replaceAll('0', '').length);

export function createSong() {
  // the ring, a slot a beat
  const notes = new Int8Array(CAP * 12);
  const clear = new Uint8Array(CAP);
  const bands = new Uint8Array(CAP * COARSE);
  const hits = new Uint8Array(CAP);
  const slotOf = new Uint8Array(CAP);
  /** The running sum of the likeness over the last `SONG.window` beats, by lag. */
  const sums = new Float32Array(CAP);
  // the sections, a slot each (slot 0: none): the number, how often heard, its beats in the ring, its last beat
  const number = new Uint16Array(256);
  const heard = new Uint8Array(256);
  const count = new Uint16Array(256);
  const last = new Int32Array(256);
  // the beat being gathered
  const noteSum = new Float64Array(12);
  const bandSum = new Float64Array(COARSE);
  // the mean sound of the section, without its last four bars
  const soundBands = new Float64Array(COARSE);
  const soundHits = new Float64Array(HIT_BITS);
  const trace = new Float64Array(LOOK);

  const out = { section: null, times: 0, returned: false, strength: 1 };
  const s = {
    n: 0, run: 0, slot: 0, start: 0, numbers: 0, settled: false, lag: 0, low: 0, left: 0, pending: 0, saidAt: 0, near: 0, far: 0,
    soundN: 0, soundTo: 0, fading: false,
    // the beat being gathered: its frames, hits and the next one's, whether it began on a beat
    frames: 0, bits: 0, nextBits: 0, whole: false, phase: 0,
    tempo: 0, known: false, odd: 0, slips: 0, bar: 0, beatS: 0, silentS: 0, frameS: 0, frameT: null,
  };

  const at = (beat) => beat % CAP;

  /** How alike the beats `i` and `j` are, 0 to 1 (`i`'s notes `lift` semitones over `j`'s). */
  function alike(i, j, lift) {
    const a = i % CAP;
    const b = j % CAP;
    let dot = 0;
    const na = a * 12;
    const nb = b * 12;
    if (lift === 0) for (let p = 0; p < 12; p++) dot += notes[na + p] * notes[nb + p];
    else for (let p = 0; p < 12; p++) dot += notes[na + ((p + lift) % 12)] * notes[nb + p];
    const ca = clear[a];
    const cb = clear[b];
    const most = ca > cb ? ca : cb;
    const least = ca > cb ? cb : ca;
    const cos = dot > 0 && most > 0 ? ((dot / 16129) * least) / most : 0;
    const dn = 1 - cos;
    let mean = 0;
    const ba = a * COARSE;
    const bb = b * COARSE;
    for (let k = 0; k < COARSE; k++) mean += bands[ba + k] - bands[bb + k];
    mean = (mean / COARSE) * SONG.level;
    let db = 0;
    for (let k = 0; k < COARSE; k++) db += Math.abs(bands[ba + k] - bands[bb + k] - mean);
    db /= COARSE * BYTES_PER_DB * SONG.bandsDb;
    if (db > 1) db = 1;
    const any = ONES[hits[a] | hits[b]];
    const dh = any === 0 ? 0 : 1 - ONES[hits[a] & hits[b]] / any;
    const d = Math.sqrt(SONG.notes * (most / 255) * dn * dn + SONG.bands * db * db + SONG.hits * dh * dh);
    return d > 1 ? 0 : 1 - d;
  }

  /** The mean likeness of the last four bars to those `lag` beats before them. */
  function windowAt(lag, lift) {
    let sum = 0;
    for (let i = 0; i < SONG.window; i++) sum += alike(s.n - 1 - i, s.n - 1 - i - lag, lift);
    return sum / SONG.window;
  }

  // ---- the beat being gathered -------------------------------------------------------------------------------------

  function drop() {
    noteSum.fill(0);
    bandSum.fill(0);
    s.frames = 0;
    s.bits = 0;
    s.nextBits = 0;
  }

  /** The run of beats is broken: what is kept stays, what is being compared starts again. */
  function rest() {
    if (s.run === 0 && s.frames === 0 && !s.whole) return;
    drop();
    s.whole = false;
    s.run = 0;
    s.settled = false;
    s.low = 0;
    s.left = 0;
    s.pending = 0;
    sums.fill(0);
  }

  function reset() {
    rest();
    slotOf.fill(0);
    number.fill(0);
    heard.fill(0);
    count.fill(0);
    s.n = 0;
    s.slot = 0;
    s.start = 0;
    s.numbers = 0;
    s.lag = 0;
    s.saidAt = 0;
    s.near = 0;
    s.far = 0;
    s.soundN = 0;
    s.soundTo = 0;
    s.phase = 0;
    s.tempo = 0;
    s.known = false;
    s.odd = 0;
    s.slips = 0;
    s.bar = 0;
    s.beatS = 0;
    s.silentS = 0;
    s.frameS = 0;
    s.frameT = null;
    out.section = null;
    out.times = 0;
    out.returned = false;
    out.strength = 1;
  }

  /** The frame's notes into the beat's, the maths of the sky's constellation: what stands over the frame's mean, squared, by
   * pitch class. */
  function addNotes(left, right) {
    let mean = 0;
    for (let i = 0; i < BANDS; i++) if (PC[i] >= 0) mean += left[i] > right[i] ? left[i] : right[i];
    mean /= pcBands;
    for (let i = 0; i < BANDS; i++) {
      if (PC[i] < 0) continue;
      const over = (left[i] > right[i] ? left[i] : right[i]) - mean;
      if (over > 0) noteSum[PC[i]] += (over * over) / 65025;
    }
  }

  function gather(frame) {
    const left = frame.left;
    const right = frame.right;
    addNotes(left, right);
    for (let k = 0; k < COARSE; k++) {
      let sum = 0;
      for (let i = k * PER; i < (k + 1) * PER; i++) sum += left[i] > right[i] ? left[i] : right[i];
      bandSum[k] += sum / PER;
    }
    s.frames++;
  }

  /** A hit of `kind` (0 kick, 1 snare, 2 hats) at `phase` of the beat. */
  function hit(kind, phase) {
    if (phase < HALF) s.bits |= 1 << kind;
    else if (phase < NEXT) s.bits |= 8 << kind;
    else s.nextBits |= 1 << kind;
  }

  // ---- the sections ------------------------------------------------------------------------------------------------

  function show() {
    out.section = number[s.slot];
    out.times = heard[s.slot];
    out.strength = 1 + SONG.more * (1 - SONG.keep ** (out.times - 1));
  }

  /** The beats from `from` on belong to `slot`. */
  function claim(from, slot) {
    for (let i = from; i < s.n; i++) {
      const old = slotOf[at(i)];
      count[old]--;
      if (last[old] >= from) last[old] = from - 1;
      slotOf[at(i)] = slot;
      count[slot]++;
    }
    last[slot] = s.n - 1;
    s.slot = slot;
    s.start = from;
    s.low = 0;
    s.left = 0;
    s.pending = 0;
    s.soundN = 0;
    s.soundTo = from;
    soundBands.fill(0);
    soundHits.fill(0);
    soundOn();
  }

  /** The section's mean sound takes the beats that have left the last four bars. */
  function soundOn() {
    const to = s.n - SONG.window;
    for (; s.soundTo < to; s.soundTo++) {
      const a = at(s.soundTo);
      for (let k = 0; k < COARSE; k++) soundBands[k] += bands[a * COARSE + k];
      for (let b = 0; b < HIT_BITS; b++) soundHits[b] += (hits[a] >> b) & 1;
      s.soundN++;
    }
  }

  /** How far the sound of the beats `from` to `to` (not included) is from the section's mean, 0 to 1 and over. */
  function soundOff(from, to) {
    if (s.soundN < SONG.shortest) return 0;
    const len = to - from;
    let mean = 0;
    for (let k = 0; k < COARSE; k++) {
      let sum = 0;
      for (let i = from; i < to; i++) sum += bands[at(i) * COARSE + k];
      trace[k] = sum / len - soundBands[k] / s.soundN;
      mean += trace[k];
    }
    mean = (mean / COARSE) * SONG.level;
    let db = 0;
    for (let k = 0; k < COARSE; k++) db += Math.abs(trace[k] - mean);
    db /= COARSE * BYTES_PER_DB * SONG.bandsDb;
    let dh = 0;
    for (let b = 0; b < HIT_BITS; b++) {
      let sum = 0;
      for (let i = from; i < to; i++) sum += (hits[at(i)] >> b) & 1;
      dh += Math.abs(sum / len - soundHits[b] / s.soundN);
    }
    dh /= HIT_BITS;
    return Math.sqrt(db * db + dh * dh);
  }

  /** The beat of the last `LOOK` where the `trace` (its `len` values end at the newest beat) changes most, upward (`sign` 1)
   * or downward (-1); -1 when it hardly changes. */
  function changeOf(len, sign) {
    let total = 0;
    for (let i = 0; i < len; i++) total += trace[i];
    let head = 0;
    let best = 0;
    let cut = -1;
    for (let i = 1; i < len; i++) {
      head += trace[i - 1];
      const step = sign * ((total - head) / (len - i) - head / i);
      const weight = step > 0.15 ? step * step * i * (len - i) : 0;
      if (weight > best) {
        best = weight;
        cut = i;
      }
    }
    return cut < 0 ? -1 : s.n - len + cut;
  }

  /** The likeness of the last beats to those `lag` before them, into `trace`; returns how many. */
  function traceLag(lag, lift) {
    const len = Math.min(LOOK, s.run, s.n - lag, CAP - lag);
    for (let i = 0; i < len; i++) trace[i] = alike(s.n - len + i, s.n - len + i - lag, lift);
    return len;
  }

  /** The likeness of the last beats to the section's mean sound, into `trace`; returns how many. */
  function traceSound() {
    const len = Math.min(LOOK, s.run, s.n - s.start);
    for (let i = 0; i < len; i++) {
      const a = at(s.n - len + i);
      let db = 0;
      for (let k = 0; k < COARSE; k++) db += Math.abs(bands[a * COARSE + k] - soundBands[k] / s.soundN);
      trace[i] = 1 - clamp01(db / (COARSE * BYTES_PER_DB * SONG.bandsDb));
    }
    return len;
  }

  /** The section `slot`, heard before, is what plays, as it did `lag` beats ago. */
  function enter(slot, lag, lift) {
    let from = changeOf(traceLag(lag, lift), 1);
    let own = s.n - 1;
    const least = s.n - Math.min(LOOK, s.run, CAP - lag - 1);
    while (own > least && slotOf[at(own - 1 - lag)] === slot) own--;
    if (from < own) from = own;
    const before = last[slot];
    // a section that is all new and hardly began was this one, not recognised yet
    const now = s.slot;
    const short = heard[now] === 1 && count[now] === s.n - s.start && from - s.start < SONG.window;
    claim(short && s.start < from ? s.start : from, slot);
    if (from - before > SONG.away && s.n - s.saidAt >= SONG.away) {
      heard[slot] = Math.min(255, heard[slot] + 1);
      out.returned = true;
      s.saidAt = s.n;
    }
    s.settled = lift === 0;
    s.lag = lag;
    show();
  }

  /** A section never heard before, from the beat `from` on. */
  function fresh(from) {
    let slot = 1;
    while (slot < 256 && (count[slot] > 0 || slot === s.slot)) slot++;
    if (slot === 256) return;
    number[slot] = ++s.numbers;
    heard[slot] = 1;
    claim(from, slot);
    s.settled = false;
    show();
  }

  /** Whether the music since `from` is an older section some semitones higher, beat for beat from its start: it is entered
   * then. The starts of the older sections are the places looked at, a bar to each side. */
  function lifted(from) {
    let best = SONG.liftEnter;
    let lag = 0;
    let lift = 0;
    let slot = 0;
    const oldest = Math.max(1, s.n - CAP + SONG.window + 4);
    for (let i = oldest; i < from - SONG.window; i++) {
      const here = slotOf[at(i)];
      if (here === 0 || here === s.slot || here === slotOf[at(i - 1)]) continue;
      for (let off = -4; off <= 4; off++) {
        const l = from - i + off;
        const first = s.n - SONG.window - l;
        if (l < SONG.window || first < s.n - CAP || first < 0) continue;
        if (slotOf[at(s.n - 1 - l)] !== here) continue;
        for (let k = 0; k < SONG.lifts.length; k++) {
          const v = windowAt(l, SONG.lifts[k]);
          if (v <= best) continue;
          best = v;
          lag = l;
          lift = SONG.lifts[k];
          slot = here;
        }
      }
    }
    if (slot === 0) return false;
    s.far = best;
    enter(slot, lag, lift);
    return true;
  }

  /** A bar line, with four whole bars heard: where in the song this is. */
  function decide() {
    if (s.slot === 0) {
      s.slot = 1;
      s.numbers = 1;
      number[1] = 1;
      heard[1] = 1;
      claim(s.n - s.run, 1);
      show();
      return;
    }
    let near = 0;
    let nearLag = 0;
    let far = 0;
    let farLag = 0;
    let farSlot = 0;
    const edge = s.left > 0 ? s.left : s.n;
    const top = Math.min(s.n - SONG.window, CAP - SONG.window - 1);
    for (let lag = SONG.window; lag <= top; lag++) {
      const sum = sums[lag];
      const slot = slotOf[at(s.n - 1 - lag)];
      if (slot === s.slot) {
        // (what plays since the section seemed to end is no proof that it goes on)
        if (sum > near && s.n - 1 - lag < edge) {
          near = sum;
          nearLag = lag;
        }
      } else if (sum > far && slot !== 0 && slotOf[at(s.n - SONG.proof - lag)] === slot) {
        far = sum;
        farLag = lag;
        farSlot = slot;
      }
    }
    near /= SONG.window;
    far /= SONG.window;
    s.near = near;
    s.far = far;
    if (far >= SONG.enter && far >= near + SONG.margin) {
      if (far >= SONG.sure || s.pending === farSlot) enter(farSlot, farLag, 0);
      else s.pending = farSlot;
      return;
    }
    s.pending = 0;
    if (near >= SONG.leave) {
      s.low = 0;
      s.left = 0;
      if (near >= SONG.enter) {
        s.settled = true;
        s.lag = nearLag;
      }
      return;
    }
    // nothing in this section sounds like the last four bars: where did it end?
    s.low++;
    let from = -1;
    if (s.settled) from = changeOf(traceLag(s.lag, 0), -1);
    if (from < 0 && soundOff(s.n - SONG.window, s.n) > SONG.sound) {
      from = changeOf(traceSound(), -1);
      // (no change since the run of beats was broken: the music changed in the break)
      if (from < 0 && s.run <= LOOK) from = s.n - s.run;
    }
    if (from < 0 || from - s.start < SONG.shortest) return;
    s.left = from;
    const gone = s.n - from;
    if (gone >= SONG.proof && lifted(from)) return;
    if (gone >= SONG.fresh && s.low > 1) fresh(from);
  }

  /** The beat that was gathered goes into the ring and is held against all the others. */
  function close() {
    if (!s.whole || s.frames === 0) {
      const next = s.nextBits;
      drop();
      s.bits = next;
      s.whole = true;
      return;
    }
    const a = at(s.n);
    const old = slotOf[a];
    if (s.n >= CAP) {
      count[old]--;
      if (count[old] === 0 && old !== s.slot) heard[old] = 0;
    }
    let mean = 0;
    for (let p = 0; p < 12; p++) mean += noteSum[p];
    mean /= 12;
    let norm = 0;
    for (let p = 0; p < 12; p++) norm += (noteSum[p] - mean) ** 2;
    norm = Math.sqrt(norm);
    for (let p = 0; p < 12; p++) notes[a * 12 + p] = norm > 0 ? Math.round(((noteSum[p] - mean) / norm) * 127) : 0;
    clear[a] = mean > 0 ? Math.round(clamp01(norm / (mean * Math.sqrt(12)) / SONG.clear) * 255) : 0;
    for (let k = 0; k < COARSE; k++) bands[a * COARSE + k] = Math.round(bandSum[k] / s.frames);
    hits[a] = s.bits;
    slotOf[a] = s.slot;
    count[s.slot]++;
    last[s.slot] = s.n;
    const next = s.nextBits;
    drop();
    s.bits = next;
    s.n++;
    s.run++;
    const top = Math.min(s.n - 1, CAP - SONG.window - 1);
    const full = s.run > SONG.window;
    const gone = s.n - 1 - SONG.window;
    for (let lag = SONG.window; lag <= top; lag++) {
      sums[lag] += alike(s.n - 1, s.n - 1 - lag, 0);
      if (full && gone >= lag) sums[lag] -= alike(gone, gone - lag, 0);
    }
    soundOn();
  }

  // ---- the beats ---------------------------------------------------------------------------------------------------

  /** The tempo the director reads against the song's own: half or double of it is the same, another one that holds is a
   * jump. */
  function tempoOf(bpm) {
    if (s.tempo === 0) {
      s.tempo = bpm < SONG.slow ? bpm * 2 : bpm;
      rest();
    }
    let off = Math.log(bpm / s.tempo);
    if (off > 0.5) off -= Math.LN2;
    else if (off < -0.5) off += Math.LN2;
    if (Math.abs(off) < SONG.tempo) {
      s.tempo *= Math.exp(off * 0.1);
      s.odd = 0;
      return;
    }
    s.odd++;
    // (before the first section there is nothing to lose: a wrong first reading is put right at once)
    if (s.odd < (s.slot === 0 ? SONG.slips : SONG.jump)) return;
    s.odd = 0;
    s.tempo = bpm < SONG.slow ? bpm * 2 : bpm;
    rest();
  }

  /** A beat of the director's: it sets the memory's own beat right when it falls near one; true when it ends the beat. */
  function pull() {
    const off = s.phase < 0.5 ? s.phase : s.phase - 1;
    if (Math.abs(off) > SONG.pull) {
      // (a misread tempo's beats fall anywhere; at the song's own it is the beat that moved)
      if (s.odd > 0) return false;
      s.slips++;
      if (s.slips < SONG.slips) return false;
    }
    s.slips = 0;
    const ends = s.phase >= 0.5;
    s.phase = 0;
    return ends;
  }

  function step(dt, input) {
    out.returned = false;
    const director = input.director;
    if (director.trackFade) {
      if (!s.fading) reset();
      s.fading = true;
      return out;
    }
    s.fading = false;
    const frame = input.frame;
    if (director.still) {
      rest();
      s.frameT = null;
      return out;
    }
    if (frame) {
      const since = s.frameT === null ? 0 : (frame.t - s.frameT) / 1000;
      s.frameT = frame.t;
      s.frameS = 0;
      s.known = frame.bpm !== null;
      if (since > SONG.gap || since < 0) rest();
      const silent = frame.levels[0] <= SONG.quiet && frame.levels[1] <= SONG.quiet;
      s.silentS = silent ? s.silentS + Math.max(0, since) : 0;
    } else s.frameS += dt;
    if (dt > SONG.gap || s.frameS > SONG.gap || s.silentS > SONG.gap) {
      rest();
      return out;
    }

    const events = input.events;
    let due = false;
    for (let i = 0; i < events.length; i++) if (events[i].type === 'beat') due = true;
    if (due && s.known) {
      tempoOf(director.bpm);
    }
    s.phase += (dt * (s.tempo || director.bpm)) / 60;
    // a frame taken before the beat that this step brings belongs to the beat that ends
    const early = due && frame !== null && frame.bpm !== null && frame.phase > 128 && s.phase > 0.5;
    if (early) {
      gather(frame);
      hitsOf(events, 0.99);
    }
    if (due && pull()) close();
    else if (s.phase >= 1) {
      s.phase -= 1;
      close();
    }
    if (frame && !early) {
      gather(frame);
      hitsOf(events, s.phase);
    }
    // the bar line: the director's, on its beat, or from its count when no beat has come for a while
    s.beatS = due ? 0 : s.beatS + dt;
    const bar = Math.floor(director.beat / 4);
    const line = due ? barOf(director.beat) : s.beatS > SCENE.beatLostS && bar !== s.bar;
    s.bar = bar;
    if (line && s.run >= SONG.window && s.silentS === 0) decide();
    return out;
  }

  function hitsOf(events, phase) {
    for (let i = 0; i < events.length; i++) {
      const type = events[i].type;
      if (type === 'kick') hit(0, phase);
      else if (type === 'snare') hit(1, phase);
      else if (type === 'hat') hit(2, phase);
    }
  }

  reset();
  const kept = [notes, clear, bands, hits, slotOf, sums, number, heard, count, last, noteSum, bandSum, soundBands,
    soundHits, trace];
  const state = {
    get near() { return s.near; },
    get far() { return s.far; },
    get beats() { return Math.min(s.n, CAP); },
    get bytes() { return kept.reduce((sum, a) => sum + a.byteLength, 0); },
  };
  return { step, reset, state };
}
