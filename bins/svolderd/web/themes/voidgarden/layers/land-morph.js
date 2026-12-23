/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The land's drift within a world, and the walls' hue. Pure: no GPU, no clock of its own (the layer
// hands in the frame's seconds); the numbers are a function of the seed and the moments the music
// gave, in order.
//
// The height field has four slow knobs, `mo = [ridge, flood, step, shift]` (each 0 to 1): ridges
// rise on the high ground, the low ground floods, the slopes step into terraces, and the ridge
// pattern drifts sideways. A moment of the song (a new section, or the director's morph event) draws
// a new target for them: the song's own lean (drawn from the seed: one song is a ridge song, another
// a terrace song) times what the section asks (a drop raises ridges, a break floods). The knobs
// follow the target with a time constant of seconds (slow), and what the terrain and the GPU read is
// the knobs rounded to 1 / MORPH_Q and moved by one step at a time, only while the terrain cache has
// redrawn the last step (`settled`): the redraw is bounded however fast the music asks.
//
//   LAND_WORDS, ARCH_WORDS       the land types' and the archetypes' debug words
//   isLandWord, askedLand, askedArch   the address's land words
//   MORPH_Q, MORPH_AMOUNT        the quantum count and each knob's reach in height units
//   MORPH_TAU_S, MORPH_GAP_S     the follow's time constant and the least between two quanta
//   leanOf(seed)                 the song's lean: [ridge, flood, step, shift] weights
//   targetOf(seed, n, section, lean, calm)   the n-th moment's target
//   createMorph(seed, { forced })   -> `{ step(dt, input), v, applied, target, moments }`
//   createWall(seed)             -> `{ next(), t }`: the walls' hue as a point from the palette's
//                                first colour (0) to its second (1), one draw per section

import { hashStr, mulberry } from '../rng.js';

/** The words of the land types, by id (land.js `LANDS`; `?vg-debug=land:<word>` keeps one). */
export const LAND_WORDS = Object.freeze([
  'plain', 'dunes', 'terraces', 'canyon', 'ice', 'islands', 'wire', 'contour', 'blocks', 'glyph',
  'crater', 'crystal', 'coral', 'lava', 'salt', 'city', 'voxel', 'ribbon',
]);

/** The words of the ground's forms, by id (land.js `FORMS`; `?vg-debug=ground:<word>` keeps one). */
export const FORM_WORDS = Object.freeze(['follow', 'offset', 'away', 'plains', 'open', 'lake']);

/** The words of the archetypes, by id (land.js `ARCHETYPES`: the bag's ten, then the six later rows;
 * `?vg-debug=arch:<word>` keeps one in every world). */
export const ARCH_WORDS = Object.freeze([
  'valley', 'canyon', 'delta', 'archipelago', 'mesas', 'coast', 'gorge', 'spires', 'highlands', 'fjord',
  'twins', 'tablelands', 'lakes', 'badlands', 'cliffs', 'needles',
]);

/** The age words of the kick's ripple: `ripple:<seconds since the kick>`, from 0 to `RIPPLE_AGE_MAX`. */
export const RIPPLE_AGE_MAX = 3;
const rippleAge = (word) => {
  const m = /^ripple:(\d+(?:\.\d+)?)$/.exec(word);
  const age = m ? Number(m[1]) : NaN;
  return age >= 0 && age <= RIPPLE_AGE_MAX ? age : null;
};

/** Whether `word` is one of the land words of the address (`land:<type>`, `ground:<form>`, `arch:<name>`,
 * `morph:1`, `ripple:<age>`). */
export const isLandWord = (word) => word === 'morph:1' || rippleAge(word) !== null
  || (word.startsWith('land:') && LAND_WORDS.includes(word.slice(5)))
  || (word.startsWith('ground:') && FORM_WORDS.includes(word.slice(7)))
  || (word.startsWith('arch:') && ARCH_WORDS.includes(word.slice(5)));

/** The archetype's word the address asks (`arch:<name>`), or null. */
export function askedArch(search) {
  const words = (new URLSearchParams(search ?? '').get('vg-debug') ?? '').split(',')
    .map((w) => w.trim().toLowerCase());
  const w = words.find((x) => x.startsWith('arch:') && isLandWord(x));
  return w ? w.slice(5) : null;
}

/** The ground form's word the address asks (`ground:<form>`), or null. */
export function askedGround(search) {
  const words = (new URLSearchParams(search ?? '').get('vg-debug') ?? '').split(',')
    .map((w) => w.trim().toLowerCase());
  const w = words.find((x) => x.startsWith('ground:') && isLandWord(x));
  return w ? w.slice(7) : null;
}

/** What the address asks of the land: `{ land: a type's word or null, morph: bool }`. */
export function askedLand(search) {
  const words = (new URLSearchParams(search ?? '').get('vg-debug') ?? '').split(',')
    .map((w) => w.trim().toLowerCase());
  const land = words.find((w) => w.startsWith('land:') && isLandWord(w));
  return { land: land ? land.slice(5) : null, morph: words.includes('morph:1') };
}

/** The age of the kick's ripple the address asks (`ripple:<seconds>`), or null: the land holds a band of that age
 * in front of the camera, so a still shows it. */
export function askedRipple(search) {
  const words = (new URLSearchParams(search ?? '').get('vg-debug') ?? '').split(',')
    .map((w) => w.trim().toLowerCase());
  for (const w of words) {
    const age = rippleAge(w);
    if (age !== null) return age;
  }
  return null;
}

/** The knobs are applied rounded to 1 / MORPH_Q. */
export const MORPH_Q = 32;

/** The height each knob reaches at 1: ridges up, the low ground down, terrace steps of 6. */
export const MORPH_AMOUNT = Object.freeze({ ridge: 7, flood: 6 });

/** The follow's time constant, seconds; the least between two applied quanta, seconds. */
export const MORPH_TAU_S = 12;
export const MORPH_GAP_S = 1.2;

/** The most quanta a knob moves in one applied step (a step redraws the cache once). */
export const MORPH_STEP_QUANTA = 4;

const NO_EVENTS = Object.freeze([]);
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** What each section asks of the four knobs. */
const SECTION_LEAN = Object.freeze({
  intro: [0.2, 0.1, 0.1, 0.3],
  build: [0.4, 0.1, 0.8, 0.5],
  drop: [1, 0.2, 0.3, 1],
  break: [0.15, 1, 0.25, 0.4],
  outro: [0, 0.3, 0, 0.2],
});

/** The song's lean: each knob's weight, 0.15 to 1, from the seed alone. One knob is the song's
 * favourite (1), one is held back. */
export function leanOf(seed) {
  const r = mulberry(hashStr(`ll${seed}`));
  const lean = [0.15 + 0.5 * r(), 0.15 + 0.5 * r(), 0.15 + 0.5 * r(), 0.3 + 0.7 * r()];
  lean[Math.floor(r() * 3)] = 1;
  return lean;
}

/** The target of the song's n-th moment, in `section`, under the song's `lean`; `calm` takes a third
 * of it. */
export function targetOf(seed, n, section, lean, calm = false) {
  const r = mulberry(hashStr(`lm${seed}:${n}`));
  const ask = SECTION_LEAN[section] ?? SECTION_LEAN.build;
  return [0, 1, 2, 3].map((i) => clamp(ask[i] * lean[i] * (0.55 + 0.9 * r())) * (calm ? 0.35 : 1));
}

/** The knobs forced by `?vg-debug=morph:1`: one target after another, each held `FORCED_S`. */
const FORCED = Object.freeze([[1, 0, 0, 0.3], [0, 1, 0, 0.6], [0, 0, 1, 0.9], [1, 1, 1, 0]]);
export const FORCED_S = 7;

/**
 * One song's drift. `step(dt, { section, events, calm, settled })` follows the moments (a change of
 * `section`, a `morph` event of `events`), eases the knobs `v` toward the target, and moves the
 * applied (quantised) `applied` by at most one quantum a knob when `settled` and `MORPH_GAP_S` has
 * passed; it returns true when `applied` moved. `forced` runs the cycle of `FORCED` fast, with no
 * gap. */
export function createMorph(seed, { forced = false } = {}) {
  const most = forced ? Infinity : MORPH_STEP_QUANTA;
  const lean = leanOf(seed);
  const state = {
    seed,
    lean,
    moments: 0,
    target: [0, 0, 0, 0],
    v: [0, 0, 0, 0],
    applied: [0, 0, 0, 0],
    section: null,
    since: 0,
    clock: 0,
  };
  const moment = (section, calm) => {
    state.target = forced
      ? FORCED[state.moments % FORCED.length].slice()
      : targetOf(seed, state.moments, section, lean, calm);
    state.moments++;
  };
  return {
    state,
    get v() { return state.v; },
    get applied() { return state.applied; },
    get target() { return state.target; },
    get moments() { return state.moments; },
    step(dt, { section = null, events = NO_EVENTS, calm = false, settled = true } = {}) {
      state.clock += dt;
      state.since += dt;
      let fire = false;
      if (section !== state.section) {
        // the first section a song shows is no moment: the land starts as the seed made it
        if (state.section !== null) fire = true;
        state.section = section;
      }
      for (const e of events) if (e.type === 'morph') fire = true;
      if (forced && state.clock >= state.moments * FORCED_S) fire = true;
      if (fire) moment(section, calm);
      const k = 1 - Math.exp(-dt / (forced ? 2 : MORPH_TAU_S));
      for (let i = 0; i < 4; i++) state.v[i] += (state.target[i] - state.v[i]) * k;
      if (!settled || state.since < (forced ? 0.1 : MORPH_GAP_S)) return false;
      let moved = false;
      for (let i = 0; i < 4; i++) {
        const want = Math.round(state.v[i] * MORPH_Q);
        const at = Math.round(state.applied[i] * MORPH_Q);
        if (want !== at) {
          state.applied[i] = (at + Math.sign(want - at) * Math.min(most, Math.abs(want - at))) / MORPH_Q;
          moved = true;
        }
      }
      if (moved) state.since = 0;
      return moved;
    },
  };
}

/** The walls' hues: one draw per section of the song, a point `t` from the palette's first colour
 * (0) to the second (1) on five stops, never within a quarter of the one before. */
const WALL_STOPS = Object.freeze([0, 0.25, 0.5, 0.75, 1]);
export function createWall(seed) {
  let n = 0;
  let t = 0.5;
  const draw = (index, previous) => {
    const r = mulberry(hashStr(`lw${seed}:${index}`));
    const free = WALL_STOPS.filter((s) => previous === null || Math.abs(s - previous) >= 0.25);
    return free[Math.floor(r() * free.length)];
  };
  t = draw(0, null);
  return {
    get t() { return t; },
    get sections() { return n; },
    /** The hue of the next section. */
    next() {
      n++;
      t = draw(n, t);
      return t;
    },
  };
}
