/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's conductor, from the features: the beat (the frame's flags, tempo and phase through
// the core's BeatClock), groove hits from band onsets, the section (intro, build, drop, break) with
// hysteresis and a 3.5 s pending rule, morph and peak triggers, the track change's fade and new
// seed. Void Garden keeps no flash limit (a party screen): every peak and drop flashes on Full.
// Pure: no DOM, no timers, no randomness; the clock is the sum of the
// `dt` seconds handed to `step`, so the same input gives the same events at any step rate.
//
//   createDirector({ memory, visit, draw, kinds })   the conductor (`memory` the VJ's, vj/memory.js, which the explore keys lean by): `state` (live, read by the layers), `step(dt, input)`
//                          returns the events of this step, `open(title, artist)` shows the page's first track
//                          at once, `track(title, artist)` starts a
//                          reseed, `reset()` starts afresh
// A track opens on the scene `visit` names, `{ at, set }`: the world `at` of its set `set` (`HOME`, the default, is its
// own first one), or on null one picked for this page load (`draw` its number) and this turn of the track by
// scene-pick.js, among `kinds` for the page's first track (null: every kind). `state.world` and `state.set` (0 the
// track's first set, else the one `visit` names) are the `visit` of the scene on show, `state.opened`
// is the world of the last opening and `state.away` whether that is another scene than the track's own first one.
//
// `step` input: `{ frame, raw, values, now, offsetMs, mute, pause }`: `frame` the newly decoded
// frame or null, `raw` and `values` the features' raw and smoothed numbers, `now` the page clock in
// ms and `offsetMs` the daemon's minus the page's (as `VizModel` has them).
// `state.scope` is the scope's placement (scope.js `placementOf`), picked afresh when the seed or
// the section changes, from the seed, the section, how many sections there have been
// (`state.sections`) and the stereo width then.
//   jump(index, cover, events, kind)   the world `index` of the track's set at
//                          once (`cover` 'warp', 'drift' or 'journey': no fade; the `reseed` event with `jump:
//                          true` goes into `events` when given, else the next step carries it; refused during
//                          a fade) or through the track change's fade (`'fade'`); `worldSeed(index)` is
//                          the seed such a jump takes; `kind` (the debug word's journey) names the world kind
//                          shown instead of the set's own
// The beats are counted once, here, and the count is the music's: a `beat` event's number is `state.beat` rounded, and both are a
// multiple of 4 on the music's own one as soon as it is heard which beat that is (vj/downbeat.js; the count then goes on by the one, two
// or three beats it was short). `state.one` says where in the bar the music is: `{ beat, bar, phrase, sure, phraseSure }`, `beat` and `bar`
// 0 to 1 through the beat and the bar as the clock foresees them, `phrase` the bar (0 to 7) of the eight that run, `sure` and `phraseSure`
// 0 to 1 how sure each is: under `ONE.move` nothing is to wait for the one. `chroma` and `heard` in the `step` input are the notes and how
// sure a chord is heard (vj/harmony.js, as the step before left them; null: none).
// `state.beatIn` is the seconds to the next beat by the beat clock's tempo and phase (null with none): what lands on a beat starts before it.
// `state.world` is the set's world now, `state.worldKind` the kind of the world on show (worlds/index.js; it
// changes with `state.seed`), `state.worldSeed(index)` the seed world `index` has and `state.worldAt(index)` its
// `{ kind, seed }` (functions: the VJ reads the worlds it may jump to; a kind may be a drawn place, proto/places.js), `state.places` the
// drawn places that may be picked now, `state.unready` the kinds to keep away from for now (the caller's lists), `state.trackFade` is true from `track()`
// to its reseed and `state.still` says the step was paused or muted.
// Events: `{ type: 'beat' | 'kick' | 'snare' | 'hat' | 'peak' | 'morph' | 'section' | 'reseed', ... }`.

import { BeatClock, VIZ } from '../../core/viz-model.js';
import { hashStr } from './rng.js';
import { placementOf } from './scope.js';
import {
  PICK, lookOf, openingOf, pickScene, samePlace, weatherOf,
} from './scene-pick.js';
import { hostOfWorld, isPlace, placeOf } from './proto/places.js';
import { ONE, createDownbeat } from './vj/downbeat.js';
import { kindWeights, worldOf } from './worlds/index.js';
import { clamp, sst as smooth } from './num.js';

/** The section's loudness thresholds: a candidate is entered past `ENTER` and left past `LEAVE`
 * (the gap is the hysteresis). */
export const SECTION = Object.freeze({
  DROP_ENTER: 0.5, DROP_LEAVE: 0.42, BREAK_ENTER: 0.22, BREAK_LEAVE: 0.28, BUILD_FLUX: 0.45,
  /** How long a different section must hold before it takes over, seconds. */
  PENDING_S: 3.5,
});

/** The least between two hits of a kind, seconds (0.2; hats 0.07), and the onset that makes one. */
const HIT_GAP_S = [0.2, 0.2, 0.07];
const HIT_ONSET = 0.09;
/** The time constant of the slow mean an onset is measured against, seconds (it eases 3 a second). */
const ONSET_MEAN_S = 1 / 3;
/** Decay rates of a hit's envelope (per second; the kick's follows the tempo). */
const SNARE_DECAY = 6;
const HAT_DECAY = 16;

/** The least between two peaks, and between two morphs, seconds. A peak's gap follows the tempo (0.8 of
 * a beat, at most 0.4 s, 0.4 s at the default 120 bpm): a peak on every beat to 200 bpm passes, and a
 * clipping master that holds the flag is no strobe off the beat. */
const PEAK_GAP_S = 0.4;
export const peakGapOf = (bpm) => Math.min(PEAK_GAP_S, (0.8 * 60) / Math.max(bpm, 1));
const MORPH_GAP_S = 3.5;
const MORPH_FLUX = 0.55;

/** The count: how much of the way to the beat it goes on each, how far off the beat a hit with no tempo is still one of the beats that
 * were counted, and how far off a beat of the clock the count has lost its place (a seek), in beats. */
const COUNT_PULL = 0.35;
const COUNT_LOOSE = 0.25;
/** Without a tempo for this long, seconds, every hit counts as a beat again. */
const UNTIMED_S = 8;
/** A tempo this much another one (a share of it) is another music: what was heard of its bars is forgotten. */
const OTHER_TEMPO = 0.06;
/** After this much silence, in seconds and as a level, the music may go on anywhere. */
const QUIET_S = 1;
const QUIET = 0.02;

/** The track change's fade out and back in, per second. */
const FADE_OUT = 2.2;
const FADE_IN = 0.9;
/** A fade that has come back this little is still black: it waits there for a world that compiles. */
const BLACK = 0.05;

/** The section's seeds as text: a track's title and artist, the same text the same seed. */
export function seedOf(title, artist) {
  return (hashStr(`${title ?? ''}\u0000${artist ?? ''}`) % 10000) / 100;
}

/** The scene that is a track's own: the first world of its first set. */
export const HOME = Object.freeze({ at: 0, set: 0 });

export function createDirector({
  memory = null, visit = HOME, draw = 0, kinds = null, places = [],
} = {}) {
  const clock = new BeatClock();
  const down = createDownbeat();
  const downIn = { dt: 0, chroma: null, heard: 0, raw: null, snare: false };
  let timed = false; // a tempo was heard: the beats that come are counted by it
  let untimedFor = 0;
  let silentFor = 0;
  const hits = [0, 1, 2].map(() => ({ since: 9, mean: 0, prev: 0, amp: 0 }));
  let state;
  let pendingSeed;
  let frameGap = 1 / 30;
  let lastFrameAt = null;
  // the explore keys: the track's own seed, the world shown of it and the effect asked for
  let base = null;
  let salt = 0;
  let world = 0;
  let effects = 0;
  let asked = null;
  let queued = [];
  let pendingKind = 'ground';
  // the scenes left behind, newest first: what an explore key stays away from
  let left = [];
  // the tracks opened: each turn of a track is picked anew
  let opened = 0;

  /** The scene on show goes for `next`; the same place drawn anew was not left. */
  const leave = (next) => {
    if (samePlace(next, { kind: state.worldKind, seed: state.seed })) return;
    left = [{ kind: state.worldKind, seed: state.seed }, ...left].slice(0, PICK.landsApart - 1);
  };

  /** World `w` of the track's set: its kind and its seed (the track's own for the first world of the first set). */
  const worldAt = (w) => {
    base ??= state.seed;
    const at = worldOf(base, w, salt);
    return w === 0 && salt === 0 ? at : placeOf(at);
  };
  const worldSeed = (w) => worldAt(w).seed;

  /** Take the set of the track `title` by `artist` and the world of it the track opens on: its `{ kind, seed }`. */
  function opening(title, artist, shown) {
    base = seedOf(title, artist);
    salt = visit?.set ?? 0;
    const from = openingOf(draw, opened++);
    const first = !shown.length;
    world = visit?.at ?? pickScene({
      worldAt, from, shown, memory, section: first ? 'intro' : 'newtrack', text: `open:${base}:${from}`,
      weigh: first ? null : kindWeights('newtrack', state.groove.energy), kinds: first ? kinds : null,
      places: first ? places : state.places,
      weather: first ? weatherOf : null, look: lookOf, unready: first ? [] : state.unready,
    });
    state.opened = world;
    state.away = world > 0 || salt > 0;
    state.world = world;
    state.set = salt;
    const at = worldAt(world);
    // the page's first scene: a drawn place the page does not fetch the code of opens on the world it stands in for
    return first && isPlace(at.kind) && !places.includes(at.kind) ? { kind: hostOfWorld(at.kind), seed: at.seed } : at;
  }

  function reset() {
    base = null;
    salt = 0;
    world = 0;
    effects = 0;
    asked = null;
    queued = [];
    pendingKind = 'ground';
    left = [];
    opened = 0;
    clock.clear();
    down.reset();
    timed = false;
    untimedFor = 0;
    silentFor = 0;
    for (const h of hits) Object.assign(h, { since: 9, mean: 0, prev: 0, amp: 0 });
    pendingSeed = null;
    frameGap = 1 / 30;
    lastFrameAt = null;
    state = {
      time: 0,
      bpm: 120,
      beat: 0,
      beats: -1,
      one: { beat: 0, bar: 0, phrase: 0, sure: 0, phraseSure: 0 },
      beatIn: null,
      groove: { kick: 0, snare: 0, hat: 0, energy: 0.3, bar: 0, down: 0 },
      hits: [0, 0, 0],
      section: 'intro',
      pending: null,
      pendingFor: 0,
      sawDrop: false,
      sections: 0,
      scope: 'above',
      scopeSeed: null,
      scopeSection: null,
      scopeSections: null,
      morph: 0,
      morphs: 0,
      lastMorph: -9,
      lastPeak: -9,
      peak: 0,
      seed: 0,
      fade: 1,
      fadeDir: 0,
      world: 0,
      worldKind: 'ground',
      set: 0,
      opened: 0,
      away: false,
      places: state?.places ?? [],
      unready: state?.unready ?? [],
      trackFade: false,
      still: false,
      worldSeed,
      worldAt,
    };
  }
  reset();

  /** What the loudness and flux call for now, given the section the conductor is in (hysteresis). */
  function candidate(values) {
    const { loud, flux } = values;
    const now = state.section;
    const dropAt = now === 'drop' ? SECTION.DROP_LEAVE : SECTION.DROP_ENTER;
    if (loud > dropAt) return 'drop';
    const quietAt = now === 'break' || now === 'intro' ? SECTION.BREAK_LEAVE : SECTION.BREAK_ENTER;
    if (loud < quietAt && flux < SECTION.BUILD_FLUX) return state.sawDrop ? 'break' : 'intro';
    return 'build';
  }

  function sectionStep(dt, values, events) {
    const want = candidate(values);
    if (want === state.section) {
      state.pending = null;
      state.pendingFor = 0;
      return;
    }
    if (want !== state.pending) {
      state.pending = want;
      state.pendingFor = 0;
    }
    state.pendingFor += dt;
    if (state.pendingFor <= SECTION.PENDING_S) return;
    state.section = want;
    state.sections++;
    state.pending = null;
    state.pendingFor = 0;
    if (want === 'drop') state.sawDrop = true;
    events.push({ type: 'section', section: want, flash: want === 'drop' });
  }

  /** The seconds to the clock's next beat, or null with no tempo or no frames. */
  function beatAhead(now, offsetMs) {
    if (clock.period === null || now - clock.seenAt > VIZ.STALE_MS) return null;
    const ms = clock.nextBeat() - offsetMs - now;
    return (ms < 0 ? ms + Math.ceil(-ms / clock.period) * clock.period : ms) / 1000;
  }

  /** A pulse of the clock: the number of its beat, or null for a hit that is none of the beats counted. */
  function countBeat() {
    const near = Math.round(state.beat);
    const off = Math.abs(state.beat - near);
    if (clock.period === null && timed && (off > COUNT_LOOSE || near <= state.beats)) return null;
    if (clock.period !== null && timed && off > COUNT_LOOSE) down.doubt();
    const n = Math.max(near, state.beats + 1);
    state.beat = Math.abs(n - state.beat) > 0.5 ? n : state.beat + (n - state.beat) * COUNT_PULL;
    state.beats = n;
    return n;
  }

  /** Hear which beat is the music's one, and move the count so that it is the first of its four. */
  function oneStep(dt, { raw, values, chroma, heard, still, events }) {
    const quiet = still || (values?.loud ?? 0) < QUIET;
    if (quiet) {
      if (silentFor < QUIET_S && silentFor + dt >= QUIET_S) down.doubt();
      silentFor += dt;
    } else {
      silentFor = 0;
      downIn.dt = dt;
      downIn.chroma = chroma;
      downIn.heard = heard;
      downIn.raw = raw;
      downIn.snare = false;
      for (let i = 0; i < events.length; i++) if (events[i].type === 'snare') downIn.snare = true;
      down.step(state.beat, downIn);
      if (down.one !== 0 && down.sure >= ONE.move) {
        const by = 4 - down.one;
        down.shift(by);
        state.beat += by;
        state.beats += by;
      }
    }
    const { one } = state;
    const bps = state.bpm / 60;
    const pos = state.beatIn === null ? state.beat : Math.round(state.beat + state.beatIn * bps) - state.beatIn * bps;
    one.beat = pos - Math.floor(pos);
    one.bar = pos / 4 - Math.floor(pos / 4);
    one.phrase = down.phrase;
    one.sure = down.one === 0 ? down.sure : 0;
    one.phraseSure = down.one === 0 ? down.phraseSure : 0;
  }

  function grooveStep(dt, frame, raw, still, events) {
    const src = [raw.bass, raw.mid, raw.high];
    for (let i = 0; i < 3; i++) {
      const h = hits[i];
      h.since += dt;
      if (!frame) continue;
      const v = still ? 0 : src[i];
      const onset = v - h.mean;
      // the slow mean is measured per frame, over the time since the last
      h.mean += (v - h.mean) * (1 - Math.exp(-frameGap / ONSET_MEAN_S));
      if (onset > HIT_ONSET && h.since > HIT_GAP_S[i]) {
        h.since = 0;
        h.amp = clamp(onset * 3);
        state.hits[i]++;
        events.push({ type: ['kick', 'snare', 'hat'][i], amp: h.amp });
      }
    }
    const g = state.groove;
    const decay = (h, k) => h.amp * smooth(0, 0.035, h.since) * Math.exp(-h.since * k);
    g.kick = decay(hits[0], (3 * state.bpm) / 60);
    g.snare = decay(hits[1], SNARE_DECAY);
    g.hat = decay(hits[2], HAT_DECAY);
  }

  function step(dt, {
    frame = null, raw, values, now = 0, offsetMs = 0, mute = false, pause = false,
    chroma = null, heard = 0,
    holdBuild = false, // the page waits for the new world's compile: the black stays until it is there
  }) {
    const events = [];
    const still = pause || mute;
    state.still = still;
    if (queued.length) events.push(...queued.splice(0));
    state.time += dt;
    if (frame) {
      frameGap = lastFrameAt === null ? 1 / 30 : Math.max(state.time - lastFrameAt, 1 / 240);
      lastFrameAt = state.time;
    }

    // the beat: the clock takes the frame, and each beat that is due is one event
    if (frame) {
      clock.observe(frame, now);
      if (frame.bpm) {
        if (timed && Math.abs(frame.bpm / state.bpm - 1) > OTHER_TEMPO) down.reset();
        timed = true;
        untimedFor = 0;
        state.bpm = frame.bpm;
      }
    }
    if (timed) untimedFor += dt;
    if (untimedFor > UNTIMED_S) {
      timed = false;
      untimedFor = 0;
      down.doubt();
    }
    state.beat += (dt * state.bpm) / 60;
    if (!pause && clock.due(now, offsetMs)) {
      const beat = countBeat();
      if (beat !== null) events.push({ type: 'beat', beat, bpm: state.bpm });
    }
    // what lands on a beat starts before it
    state.beatIn = pause ? null : beatAhead(now, offsetMs);

    grooveStep(dt, frame, raw, still, events);
    oneStep(dt, { raw, values, chroma, heard, still, events });
    const g = state.groove;
    const energyTo = still ? 0.1 : clamp(values.loud * 1.6);
    g.energy += (energyTo - g.energy) * (1 - Math.exp(-dt * (energyTo > g.energy ? 0.9 : 0.5)));
    g.bar = (state.beat / 4) % 1;
    g.down = Math.exp(-g.bar * 14);

    if (!still) sectionStep(dt, values, events);

    // morph and peak
    if (!mute) {
      if (frame && raw.peak && !pause && state.time - state.lastPeak > peakGapOf(state.bpm)) {
        state.lastPeak = state.time;
        state.peak = 1;
        events.push({ type: 'peak', flash: true });
      }
      if (values.flux > MORPH_FLUX && state.time - state.lastMorph > MORPH_GAP_S) {
        state.lastMorph = state.time;
        state.morph = 1 - state.morph;
        state.morphs++;
        events.push({ type: 'morph', morph: state.morph });
      }
    }
    // an effect asked for from the page: one of the scene's two (a peak, a morph), the peak's flash
    // when the Motion level is Full
    if (asked) {
      const { flash } = asked;
      asked = null;
      if (effects++ % 2 === 0) {
        state.peak = 1;
        events.push({ type: 'peak', flash, explore: true });
      } else {
        state.morph = 1 - state.morph;
        state.morphs++;
        events.push({ type: 'morph', morph: state.morph, explore: true });
      }
    }
    state.peak *= Math.exp(-dt * 3);
    if (state.seed !== state.scopeSeed || state.section !== state.scopeSection || state.sections !== state.scopeSections) {
      state.scope = placementOf({
        seed: state.seed, section: state.section, count: state.sections,
        width: values?.width ?? 0.5, prev: state.scopeSeed === null ? null : state.scope,
      });
      state.scopeSeed = state.seed;
      state.scopeSection = state.section;
      state.scopeSections = state.sections;
    }

    // the track change: fade out, take the new seed at black, fade back in
    if (state.fadeDir < 0) {
      state.fade -= dt * FADE_OUT;
      if (state.fade <= 0) {
        state.fade = 0;
        state.fadeDir = 1;
        if (pendingSeed !== null) {
          leave({ kind: pendingKind, seed: pendingSeed });
          state.seed = pendingSeed;
          state.worldKind = pendingKind;
          pendingSeed = null;
          state.section = 'intro';
          state.sawDrop = false;
          state.pending = null;
          state.trackFade = false;
          events.push({ type: 'reseed', seed: state.seed });
        }
      }
    } else if (state.fadeDir > 0 && !(holdBuild && state.fade < BLACK)) {
      state.fade += dt * FADE_IN;
      if (state.fade >= 1) {
        state.fade = 1;
        state.fadeDir = 0;
      }
    }
    return events;
  }

  return {
    get state() { return state; },
    step,
    reset,
    /** The page's first track: its opening scene at once, with no fade (no `reseed` event). */
    open(title, artist) {
      const at = opening(title, artist, []);
      state.seed = at.seed;
      state.worldKind = at.kind;
    },
    /** A new track: fade out, reseed to its opening scene, fade back in. */
    track(title, artist) {
      const at = opening(title, artist, [{ kind: state.worldKind, seed: state.seed }, ...left]);
      pendingSeed = at.seed;
      pendingKind = at.kind;
      state.trackFade = true;
      state.fadeDir = -1;
      down.doubt();
    },
    worldSeed,
    worldAt,
    /**
     * The world `index` (0, 1, 2... without end) of the track's set. `cover` 'fade' goes through the track change's fade (the seed is taken at black); 'warp'
     * and 'drift' take it at once, without a fade: the seed changes now and the next step carries the
     * `reseed` event (`jump: true`; the section and the fade stay as they are). Not during a fade. `kind`
     * overrides the world kind shown (the debug word's journey).
     */
    jump(index, cover = 'fade', events = null, kind = null) {
      // a warp or a drift in a track change's fade would drop its seed: the fade owns the change
      if (cover !== 'fade' && state.fadeDir !== 0) return;
      world = index;
      state.world = world;
      const at = worldAt(world);
      const seed = at.seed;
      const shown = kind ?? at.kind;
      if (cover === 'fade') {
        pendingSeed = seed;
        pendingKind = shown;
        if (state.fadeDir >= 0) state.fadeDir = -1;
        return;
      }
      pendingSeed = null;
      leave({ kind: shown, seed });
      state.seed = seed;
      state.worldKind = shown;
      const reseed = { type: 'reseed', seed, jump: true };
      if (events) events.push(reseed);
      else queued.push(reseed);
    },
    /**
     * An explore key of the page: `scene` goes somewhere else and `seed` draws the place on show anew, each a
     * later world of the track's set (the set has no end) reseeded through the fade and picked by scene-pick.js:
     * another kind of scene, or the same place in another sky and other colours, both leaning to what was not
     * seen lately; `effect` one of the scene's effects at the next step. The seeds are a hash of the track's
     * seed, the set and the world: no randomness, so a seed's frame is the same whichever key led to it. `flash`
     * says whether a flash may be drawn (the Motion level is Full).
     */
    explore(kind, { flash = true } = {}) {
      if (kind === 'effect') {
        asked = { flash };
        return;
      }
      if (kind !== 'seed' && kind !== 'scene') return;
      base ??= state.seed;
      const from = world;
      world = pickScene({
        worldAt, from, stay: kind === 'seed', shown: [{ kind: state.worldKind, seed: state.seed }, ...left], memory, places: state.places, unready: state.unready,
        section: state.section, text: `${base}:${salt}:${from}:${state.seed}`,
      });
      state.world = world;
      const at = worldAt(world);
      pendingSeed = at.seed;
      pendingKind = at.kind;
      state.fadeDir = -1;
    },
  };
}
