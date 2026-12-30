/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Songs for the live VJ's harnesses (0.43.0 tasks 1.1, 1.2, 1.6, 1.7): synthetic music made of frames
// (what the analysis stream sends, decoded), with a kick on the beat, a snare on 2 and 4 and hats on
// the eighths in the parts that call for them, and the loudness of each part. Deterministic: the
// seed only varies the tempo a little and which off-beat hats are dropped. Not a test.
//
//   KINDS                   the song kinds: `edm` (intro 16 bars, build 16, drop 32, break 16, drop
//                           32; a song of more `bars` than that goes on with the cycle after the intro), `flat` (constant mid loudness, a kick on every beat), `calm` (quiet,
//                           sparse), `dense` (loud, everything on every beat), `silence` (nothing)
//   songOf(kind, { seed, bars, bpm })
//                           `{ kind, seed, bpm, bars, seconds, parts, partAt(t), frameAt(t),
//                           steps(rate) }`: `steps(rate)` yields `{ t, dt, frame, raw, values }` per
//                           step at `rate` a second (a frame arrives about 30 a second, the steps in
//                           between carry `frame: null`); `raw` and `values` are the features' own
//                           objects (read them before the next step)
//   runFeed(song, { rate, motion, afford, force, memory, wallMs })
//                           the song through the real director and the live VJ (the feed's modules,
//                           no page): `{ feed, steps: [{ t, dt, frame, raw, values, events, section }],
//                           V }`, `V` the feed's state after the last step. `motion` (`full`, `calm`,
//                           `still`) sets the VJ's level, `afford` what the budget affords it.
//   MIX                     the kinds of an evening's songs, in their order
//   storeOf()               a browser's store that nothing else sees
//   createEvening({ seed, force, songs, from })
//                           songs one after another as the page plays them, with a memory: `{ feed, memory, steps(seconds, { rate, level,
//                           afford, between }) }`, `steps` yields `{ t, dt, events, tokens }` after each step (`tokens` what the VJ had before
//                           it); `between(t)` is called after the director's step and before the VJ's. `songs`: the list, else `MIX` without
//                           end; `from`: `createFeed` and `createMemory` of another copy of the theme
import { Features } from '../../../../bins/svolderd/web/themes/voidgarden/features.js';
import { levelOf } from '../../../../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';
import { hashStr, mulberry } from '../../../../bins/svolderd/web/themes/voidgarden/rng.js';
import { createFeed } from '../../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { createMemory } from '../../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { frame as makeFrame, rmsByte } from '../voidgarden-rig.mjs';

export const KINDS = Object.freeze(['edm', 'flat', 'calm', 'dense', 'silence']);
export const MIX = Object.freeze(['edm', 'flat', 'dense', 'edm', 'calm', 'flat', 'edm', 'dense']);

/** The frames a second the stream sends. */
const FRAME_RATE = 30;

/** The edm's parts, in bars. */
const EDM = [
  ['intro', 16], ['build', 16], ['drop', 32], ['break', 16], ['drop', 32],
];

/** What each part sounds like: the amplitude of the RMS (the feature `loud` is about 3.2 x it), the
 * dB of the kick's body, the snare's and the hats' peaks (null: they do not play) and how deep the
 * hits dip between (`dyn`, dB: the spectral flux follows it, a quiet part is steady). */
const LOOK = {
  intro: { amp: 0.05, kick: null, snare: null, hat: -52, dyn: 5 },
  build: { amp: 0.11, kick: -28, snare: -34, hat: null, dyn: 14 },
  drop: { amp: 0.21, kick: -20, snare: -26, hat: -36, dyn: 26 },
  break: { amp: 0.05, kick: null, snare: null, hat: -50, dyn: 5 },
  flat: { amp: 0.12, kick: -26, snare: null, hat: null, dyn: 6 },
  calm: { amp: 0.04, kick: null, snare: null, hat: -56, dyn: 4 },
  dense: { amp: 0.24, kick: -18, snare: -24, hat: -32, dyn: 26 },
  silence: { amp: 0, kick: null, snare: null, hat: null, dyn: 0 },
};

/** The parts of a song of `kind` over `bars`: `[{ part, from, to }]` in bars. */
function partsOf(kind, bars) {
  if (kind === 'edm') {
    const out = [];
    let at = 0;
    for (const [part, length] of EDM) {
      out.push({ part, from: at, to: at + length });
      at += length;
    }
    // a longer song goes on with the cycle after its intro: build 16, drop 32, break 16, drop 32
    while (bars && bars > at) {
      for (const [part, length] of EDM.slice(1)) {
        out.push({ part, from: at, to: at + length });
        at += length;
      }
    }
    return bars && bars < at ? out.filter((p) => p.from < bars).map((p) => ({ ...p, to: Math.min(p.to, bars) })) : out;
  }
  return [{ part: kind, from: 0, to: bars ?? 64 }];
}

/** A number in [0, 1) from two integers (a 32-bit hash). */
function noise(a, b) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export function songOf(kind, { seed = 1, bars = null, bpm = 128 } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`no song kind ${kind}`);
  const rand = mulberry(hashStr(`song:${kind}:${seed}`));
  const tempo = bpm + Math.round((rand() - 0.5) * 4);
  const parts = partsOf(kind, bars);
  const total = parts.at(-1).to;
  const beatS = 60 / tempo;
  const barS = beatS * 4;
  const seconds = total * barS;
  // the eighths whose hat is dropped, a different set for each seed
  const gaps = Array.from({ length: 4096 }, () => rand() < 0.15);

  const partAt = (t) => {
    const bar = t / barS;
    return parts.find((p) => bar >= p.from && bar < p.to)?.part ?? parts.at(-1).part;
  };

  function frameAt(t) {
    const part = partAt(t);
    const look = LOOK[part];
    const bar = t / barS;
    const beat = t / beatS;
    const phase = beat % 1;
    const inPart = parts.find((p) => p.part === part && bar >= p.from && bar < p.to) ?? parts.at(-1);
    // a build rises over its length
    const rise = part === 'build' ? 0.55 + 0.9 * ((bar - inPart.from) / Math.max(1, inPart.to - inPart.from)) : 1;
    const amp = look.amp * rise;
    const kickEnv = Math.exp(-phase * 7);
    const snareOn = look.snare !== null && Math.floor(beat) % 2 === 1;
    const snareEnv = snareOn ? Math.exp(-phase * 9) : 0;
    const eighth = Math.floor(beat * 2);
    const hatPhase = (beat * 2) % 1;
    const hatOn = look.hat !== null && !gaps[eighth % gaps.length];
    const hatEnv = hatOn ? Math.exp(-hatPhase * 14) : 0;
    const floor = amp === 0 ? -200 : -62;
    const cell = Math.round(t * FRAME_RATE);
    const db = (hz) => {
      if (amp === 0) return -200;
      // a steady shimmer on every band (real music is never still), so a quiet part's flux stays low
      let v = floor + (noise(cell, Math.round(hz)) - 0.5) * 8;
      if (hz < 150 && look.kick !== null) v = Math.max(v, look.kick - look.dyn * (1 - kickEnv));
      if (hz >= 150 && hz < 2000 && look.snare !== null) v = Math.max(v, look.snare - look.dyn * (1 - snareEnv));
      if (hz >= 2000 && look.hat !== null) v = Math.max(v, look.hat - look.dyn * (1 - hatEnv));
      return v;
    };
    const rms = rmsByte(amp * (0.85 + 0.15 * kickEnv));
    const over = (part === 'drop' || part === 'dense') && phase < 0.04 ? 255 : 0;
    return makeFrame({
      t: t * 1000,
      left: db,
      right: db,
      levels: [rms, rms, over, over],
      beat: look.kick !== null && phase < 1 / (FRAME_RATE * beatS) && t >= 0,
      bpm: amp === 0 ? null : tempo,
      phase: Math.round(phase * 255),
    });
  }

  return {
    kind,
    seed,
    bpm: tempo,
    bars: total,
    seconds,
    parts,
    partAt,
    frameAt,
    *steps(rate = 30) {
      const features = new Features();
      const dt = 1 / rate;
      const count = Math.floor(seconds * rate);
      let nextFrame = 0;
      for (let i = 0; i < count; i++) {
        const t = (i + 1) * dt;
        let frame = null;
        if (t >= nextFrame) {
          frame = frameAt(nextFrame);
          nextFrame += 1 / FRAME_RATE;
          features.observe(frame);
        }
        features.step(dt, { gate: 1, mute: false });
        yield {
          t, dt, frame, raw: features.raw, values: features.values,
        };
      }
    },
  };
}

/** What the director hears of a song's `step`, `now` seconds in. */
export const heardOf = (step, now = step.t) => ({
  frame: step.frame, raw: step.raw, values: step.values, now: now * 1000, offsetMs: 0, mute: false, pause: false,
});

/** One `step` of a song through a `feed` (scene-wire.js `createFeed`), `now` seconds in: the director's events. `more` is what else its show is told. */
export function stepFeed(feed, step, more = {}, now = step.t) {
  const events = feed.director.step(step.dt, heardOf(step, now));
  feed.vj.step(step.dt, {
    director: feed.director.state, values: step.values, events, level: 1, afford: { drift: 1, vjfx: true }, wallMs: now * 1000,
    jump: (i, c) => feed.director.jump(i, c), ...more,
  });
  return events;
}

export function runFeed(song, {
  rate = 30, motion = 'full', afford = { drift: 1, vjfx: true }, force = null, memory, wallMs = 0,
} = {}) {
  const feed = createFeed(memory ? { force, memory } : { force });
  const level = levelOf(motion);
  const out = [];
  let first = true;
  for (const step of song.steps(rate)) {
    if (first) {
      feed.director.state.seed = 12.34;
      first = false;
    }
    const events = feed.director.step(step.dt, heardOf(step));
    if (!force?.off) {
      feed.vj.step(step.dt, {
        director: feed.director.state,
        values: step.values,
        events,
        level,
        afford,
        wallMs: wallMs + step.t * 1000,
        jump: (index, cover) => feed.director.jump?.(index, cover),
      });
    }
    out.push({
      t: step.t,
      dt: step.dt,
      frame: step.frame,
      raw: { ...step.raw },
      values: { ...step.values },
      events,
      section: feed.director.state.section,
    });
  }
  return { feed, steps: out, V: feed.vj.V };
}

export function storeOf() {
  const kept = new Map();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
}

export function createEvening({
  seed, force = null, songs = null, from: made = { createFeed, createMemory },
}) {
  const memory = made.createMemory({ store: storeOf() });
  const feed = made.createFeed({ memory, force });
  const { director, vj } = feed;
  director.state.seed = 12.34 + seed;
  const songAt = (track) => {
    if (songs) return songs[track];
    const kind = MIX[track % MIX.length];
    return songOf(kind, { seed: seed + track, bars: kind === 'edm' ? null : 90 });
  };
  function* steps(seconds, {
    rate = 20, level = 1, afford = { drift: 1, vjfx: true, wfx: true }, between = null,
  } = {}) {
    let from = 0;
    for (let track = 0; from < seconds && (!songs || track < songs.length); track++) {
      const song = songAt(track);
      if (track > 0) director.track(`t${track}`, `a${seed + track}`);
      for (const step of song.steps(rate)) {
        const t = from + step.t;
        if (t > seconds) break;
        const events = director.step(step.dt, heardOf(step, t));
        between?.(t);
        const { tokens } = vj;
        vj.step(step.dt, {
          director: director.state, values: step.values, events, level, afford,
          wallMs: t * 1000, jump: (i, c, k) => director.jump(i, c, events, k),
        });
        yield { t, dt: step.dt, events, tokens };
      }
      from += song.seconds;
    }
  }
  return { feed, memory, steps };
}
