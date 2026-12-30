/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Six made-up songs for the rhythm's harness (voidgarden-rhythm.mjs): parts of bars with their drums written as sixteenths,
// their loudness and how it rises, played as the frames the analysis stream sends (30 a second), so the real features,
// director and live VJ hear them. Deterministic. Not a test.
//
//   SONGS                  the names: house, dnb, rock, hiphop, ambient, ballad
//   songNamed(name)        `{ name, bpm, parts, bars, seconds, partAt(t), beatAt(k), frameAt(t) }`: `beatAt(k)` the second the
//                          beat `k` sounds at, `partAt(t)` the part (`{ name, from, to, ... }`, bars)
//   part(name, bars, amp, more), songOf({ bpm, parts })   a song of one's own
//   playRhythm(song, { rate, strength, level, seed, each, vj, from, before, hold, power, objects,
//                          rushes })
//                          the song through a feed's director and VJ and a rhythm, the VJ told of the passages as the page
//                          does: `each({ t, dt, events, director, V, rhythm, song, values, raw, gait, harmony })` per step, `t` the song's own second; returns
//                          the feed's modules. `from`: the second the listening begins at (the beat count starts there, on any
//                          beat of the bar); `before`: seconds of silence before the song, the count running; `hold` (a function of the song's second) and
//                          `power`: what else holds the picture; `objects`: whether the scene shows them (vj/rhythm.js);
//                          `rushes`: whether the camera rushes (flight-gait.js) and a rush holds the passages, as on the page; `seams`: a function
//                          that gives what else the page tells the VJ each step; `begin(feed)` is called before the first step; `force`:
//                          the address's VJ words (vj/conductor.js)
import { Features } from '../../../../bins/svolderd/web/themes/voidgarden/features.js';
import { createDrive } from '../../../../bins/svolderd/web/themes/voidgarden/flight-drive.js';
import { barLine, createGait } from '../../../../bins/svolderd/web/themes/voidgarden/flight-gait.js';
import { createFeed } from '../../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { createHarmony } from '../../../../bins/svolderd/web/themes/voidgarden/vj/harmony.js';
import { createMemory } from '../../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { createRhythm } from '../../../../bins/svolderd/web/themes/voidgarden/vj/rhythm.js';
import { frame as makeFrame, rmsByte } from '../voidgarden-rig.mjs';

const FRAME_RATE = 30;
const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const OFFS = '..x...x...x...x.';
const EIGHTHS = 'x.x.x.x.x.x.x.x.';
const ROLL = 'x.x.x.x.x.x.x.x.';
const NONE = '................';

/** A part: `amp` the RMS amplitude (`loud` is about 3.2 times it), `to` what it rises to, the drums' sixteenths, `deep` how far
 * the sound falls between hits, dB (the flux follows it), `chords` a triad a bar (pitch classes, C is 0), over and over. */
export const part = (name, bars, amp, more = {}) => ({
  name, bars, amp, to: amp, kick: NONE, snare: NONE, hat: NONE, deep: 14, ...more,
});
const drop = (name, bars, amp, more) => part(name, bars, amp, { deep: 26, ...more });

const LIST = {
  house: {
    bpm: 124,
    parts: [
      part('intro', 16, 0.06, { kick: FOUR, deep: 6 }), part('verse', 16, 0.12, { kick: FOUR, snare: BACK, hat: OFFS }),
      part('break', 16, 0.05, { hat: OFFS, deep: 5 }), part('build', 8, 0.08, { to: 0.15, snare: ROLL, hat: EIGHTHS }),
      drop('drop', 32, 0.22, { kick: FOUR, snare: BACK, hat: OFFS }), part('break', 16, 0.05, { hat: OFFS, deep: 5 }),
      part('build', 8, 0.08, { to: 0.15, snare: ROLL, hat: EIGHTHS }), drop('drop', 32, 0.23, { kick: FOUR, snare: BACK, hat: OFFS }),
      part('outro', 16, 0.06, { kick: FOUR, deep: 6 }),
    ],
  },
  dnb: {
    bpm: 174,
    parts: [
      part('intro', 16, 0.05, { hat: EIGHTHS, deep: 6 }), part('build', 16, 0.08, { to: 0.15, snare: ROLL, hat: EIGHTHS }),
      drop('drop', 32, 0.24, { kick: 'x.........x.....', snare: BACK, hat: EIGHTHS }), part('break', 16, 0.05, { deep: 5 }),
      part('build', 16, 0.08, { to: 0.15, snare: ROLL, hat: EIGHTHS }),
      drop('drop', 48, 0.24, { kick: 'x.........x.....', snare: BACK, hat: EIGHTHS }), part('outro', 16, 0.05, { deep: 5 }),
    ],
  },
  rock: {
    bpm: 132,
    parts: [
      part('intro', 4, 0.1, { hat: EIGHTHS }), part('verse', 16, 0.13, { kick: 'x.......x.x.....', snare: BACK, hat: EIGHTHS }),
      drop('chorus', 8, 0.2, { kick: 'x..x....x.x.....', snare: BACK, hat: EIGHTHS }),
      part('verse', 16, 0.13, { kick: 'x.......x.x.....', snare: BACK, hat: EIGHTHS }),
      drop('chorus', 8, 0.2, { kick: 'x..x....x.x.....', snare: BACK, hat: EIGHTHS }), part('bridge', 8, 0.08, { hat: EIGHTHS, deep: 8 }),
      drop('chorus', 16, 0.21, { kick: 'x..x....x.x.....', snare: BACK, hat: EIGHTHS }),
    ],
  },
  hiphop: {
    bpm: 88,
    parts: [
      part('intro', 4, 0.07, { hat: EIGHTHS, deep: 8 }), part('verse', 16, 0.14, { kick: 'x..x..x...x.....', snare: BACK, hat: EIGHTHS, deep: 18 }),
      drop('hook', 8, 0.18, { kick: 'x..x..x...x.....', snare: BACK, hat: EIGHTHS }),
      part('verse', 16, 0.14, { kick: 'x..x..x...x.....', snare: BACK, hat: EIGHTHS, deep: 18 }),
      drop('hook', 8, 0.18, { kick: 'x..x..x...x.....', snare: BACK, hat: EIGHTHS }), part('outro', 4, 0.07, { deep: 8 }),
    ],
  },
  ambient: { bpm: 70, parts: [part('pad', 24, 0.045, { deep: 4 }), part('pad', 24, 0.06, { deep: 4 }), part('pad', 16, 0.04, { deep: 4 })] },
  ballad: {
    bpm: 72,
    parts: [
      part('verse', 16, 0.055, { deep: 6 }), part('chorus', 8, 0.1, { kick: 'x.......x.......', snare: BACK, deep: 10 }),
      part('verse', 16, 0.06, { deep: 6 }), part('chorus', 8, 0.11, { kick: 'x.......x.......', snare: BACK, deep: 10 }),
      part('chorus', 8, 0.135, { kick: 'x.......x.......', snare: BACK, hat: EIGHTHS, deep: 12 }), part('outro', 8, 0.05, { deep: 6 }),
    ],
  },
};
export const SONGS = Object.freeze(Object.keys(LIST));

const noise = (a, b) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};
/** How long ago the last hit of a pattern was, in seconds, at the sixteenth position `x` of the bar. */
const since = (pattern, x, sixteenth) => {
  for (let k = 0; k < 16; k++) {
    const i = Math.floor(x) - k;
    if (pattern[((i % 16) + 16) % 16] === 'x') return (x - i) * sixteenth;
  }
  return Infinity;
};

export const songNamed = (name) => songOf(LIST[name], name);

export function songOf({ bpm, parts: list }, name = 'song') {
  const beatS = 60 / bpm;
  const barS = beatS * 4;
  let at = 0;
  const parts = list.map((p) => { const out = { ...p, from: at, to: at + p.bars, rise: p.to }; at += p.bars; return out; });
  const seconds = at * barS;
  const partAt = (t) => parts.find((p) => t / barS >= p.from && t / barS < p.to) ?? parts.at(-1);
  function frameAt(t) {
    const p = partAt(t);
    const amp = p.amp + (p.rise - p.amp) * ((t / barS - p.from) / p.bars);
    const x = ((t / barS) % 1) * 16;
    const s16 = barS / 16;
    const kick = Math.exp(-since(p.kick, x, s16) * 13);
    const snare = Math.exp(-since(p.snare, x, s16) * 16);
    const hat = Math.exp(-since(p.hat, x, s16) * 45);
    const db = 20 * Math.log10(amp);
    const cell = Math.round(t * FRAME_RATE);
    const has = (d) => d !== NONE;
    const chord = p.chords?.[Math.floor(t / barS) % p.chords.length] ?? null;
    const band = (hz) => {
      let v = -62 + (noise(cell, Math.round(hz)) - 0.5) * 8;
      if (chord && hz > 125 && hz < 540) {
        const note = 12 * Math.log2(hz / 261.63);
        for (const n of chord) { const off = Math.abs(((note - n) % 12 + 18) % 12 - 6); if (off < 0.25) v = Math.max(v, db - 12); }
      }
      if (hz < 150 && has(p.kick)) v = Math.max(v, db - 7 - p.deep * (1 - kick));
      if (hz >= 150 && hz < 2000 && has(p.snare)) v = Math.max(v, db - 13 - p.deep * (1 - snare));
      if (hz >= 2000 && has(p.hat)) v = Math.max(v, db - 23 - p.deep * (1 - hat));
      return v;
    };
    const rms = rmsByte(amp * (0.85 + 0.15 * kick));
    const phase = (t / beatS) % 1;
    return makeFrame({
      t: t * 1000, left: band, right: band, levels: [rms, rms, 0, 0], beat: phase < 1 / (FRAME_RATE * beatS), bpm, phase: Math.floor(phase * 256),
    });
  }
  return {
    name, bpm, parts, bars: at, seconds, partAt, beatAt: (k) => k * beatS, frameAt,
  };
}

const silent = (t) => makeFrame({
  t: t * 1000, left: () => -90, right: () => -90, levels: [0, 0, 0, 0], beat: false, bpm: null, phase: 0,
});

export function playRhythm(song, {
  rate = 60, strength = 'middle', level = 1, seed = 12.34, each = null, vj = true, from = 0, before = 0, hold = null, power = 1, objects = true, rushes = true, seams = null, begin = null, force = null,
} = {}) {
  const feed = createFeed({ memory: createMemory(), force });
  const rhythm = createRhythm({ strength });
  const features = new Features();
  const input = { director: null, V: null, raw: features.raw, values: features.values, events: null, level, shed: false, objects, hold: false, power };
  const dt = 1 / rate;
  const harmony = createHarmony();
  const harmonyIn = { beat: null, silent: false };
  const drive = createDrive();
  const gait = createGait();
  const pulse = { downbeat: false, beat: 0, heat: 0, drop: false, tension: 0, section: false, barS: 2, busy: false, seed, audible: true, restart: false };
  let next = 0;
  let heard = 0;
  feed.director.state.seed = seed;
  begin?.(feed);
  const steps = Math.floor((song.seconds - from + before) * rate);
  for (let i = 0; i < steps; i++) {
    const t = (i + 1) * dt;
    let frame = null;
    while (next <= t) { frame = next < before ? silent(next) : { ...song.frameAt(from + next - before), t: next * 1000 }; next += 1 / FRAME_RATE; }
    if (frame) features.observe(frame);
    features.step(dt, { gate: 1, mute: false });
    const events = feed.director.step(dt, { frame, raw: features.raw, values: features.values, now: t * 1000, offsetMs: 0, mute: false, pause: false, chroma: harmony.chroma, heard });
    if (vj) {
      feed.vj.step(dt, {
        director: feed.director.state, values: features.values, events, level, afford: { drift: 1, vjfx: true }, wallMs: t * 1000,
        rhythm: rhythm.out, jump: (index, cover, kind) => feed.director.jump?.(index, cover, events, kind),
        ...seams?.(),
      });
    }
    input.director = feed.director.state;
    input.V = feed.vj.V;
    input.raw = features.raw;
    input.values = features.values;
    input.events = events;
    const V = feed.vj.V;
    input.hold = V.rushLeft > 0 || hold?.(from + t - before) === true;
    rhythm.step(dt, input);
    harmonyIn.beat = feed.director.state.beat ?? null;
    harmonyIn.silent = t < before;
    const chord = harmony.step(dt, frame, harmonyIn);
    heard = chord.sure;
    if (rushes) {
      // the camera's step comes after the feed's: a passage reads the rush as the step before left it
      const d = feed.director.state;
      drive.step(dt, features.values, events, d.bpm || 0, true);
      pulse.downbeat = barLine(events, d.beat);
      pulse.beat = drive.beat;
      pulse.heat = drive.heat;
      pulse.audible = t > before;
      pulse.drop = d.section === 'drop' || (d.pending === 'drop' && d.pendingFor > 0.3);
      pulse.tension = V.part === 'build' && V.tension > 0 ? V.tension : 0;
      pulse.barS = 240 / Math.max(d.bpm || 0, 60);
      pulse.busy = Boolean(V.journey.kind);
      pulse.section = events.some((e) => e.type === 'section');
      gait.step(dt, pulse);
      V.rushLeft = gait.left;
      V.gait = gait.gait;
    }
    each?.({ t: from + t - before, dt, events, director: feed.director.state, V: feed.vj.V, rhythm, song, values: features.values, raw: features.raw, gait, harmony: chord, feed });
  }
  return { feed, rhythm };
}
