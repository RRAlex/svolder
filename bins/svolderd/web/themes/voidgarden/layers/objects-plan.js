/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the objects layer shows, as plain numbers (the drawing is layers/objects.js): things in
// the world that come and go at the music's moments. A seed picks two or three of five
// categories for its world, and a moment (a section's change, or a seeded roll on a bar's
// downbeat) starts one object of those categories, placed in the world ahead of the flight when
// it starts, far enough ahead (150 to 200 units, past the haze) that it is on the screen for many
// seconds as the flight carries it by; it fades in out of the haze and goes before it reaches the
// camera. The space kinds are at a fixed sky distance (their depth follows the camera, their place
// across the world stays), so they read as far away. Most objects are made of lights (round
// sprites of world size); the bodies (moon, planet, the black hole's shadow) are shaded discs, the
// smoke is grey puffs that cover, the tower's text is the marks layer's glyphs. Each moves to the
// music (its scale, its light and its motion read the beat's pulse and the loudness) and is a
// function of its anchor and its age alone.
//
//   space   moon, planet (ringed), stars (a field), blackhole (a disc, a lensed ring and starlets
//           pushed out of their places), comet
//   fire    fire (a bank fire), smoke (a column), embers (rising, swirling)
//   flyers  lanterns, flock, kites, jellyfish
//   art     lissajous (a three-dimensional ribbon), mobile (arms and hanging balls), sculpture
//           (a sine surface that moves to the beat)
//   film    bike (a neon light-trail rider racing along the bank), tower (a see-through mainframe
//           with scrolling code)
//
// At most `OBJECTS.maxLive` live at once, each kind with a rest between two of its own. Pure: the
// numbers are a function of the seed, the time, the camera, the world's shape and the events
// handed to `step`; no clock and no randomness but the seeded hashes, nothing allocates in a step.
//
//   createObjectPlan()   `{ out, draw, reset(seed), step(input), force(name, near), moments(), cats(),
//                          anchorOf(name), state }` (`draw`: the writers and readers a group module's update uses)
//   OBJECTS              the numbers
//   CATEGORIES, NAMES    the six groups and their kinds, every kind's name (the new kinds drawn by
//                        objects/<group>.js too)
//   READY                the new kinds the music may pick (a name parses and forces as soon as it is in NAMES)
//   WORLD_PREFERS        per world kind (the worlds' names as strings): the groups and kinds it favours
//   KIND_WORLDS          the worlds a kind may appear in (grounded kinds: none without land; fireworks: not underwater)
//   kindFitsWorld(kind, worldKind)   whether a kind may show in a world (candidatesOf and the conductor's swap use it)
//   candidatesOf(input)  the kinds a pick may take and their weights (pure: the planner's, for the checks)
//   rankObjects(input)   the kinds in the seeded order of a pick, today's first
//
// `step` input: `{ t, dt, cam, events, director, live, world, q, calm, moonUp, worldKind, vj }` as the marks
// plan's (`moonUp`: the sky's own moon or blood moon is up, so the moon kind is not started; `eclUp`: the eclipse mood's disc is up, so the eclipse kinds are not; `worldKind`: the world on
// show (its kind's name) for the groups it prefers; `vj`: the live VJ's
// state: its fresh-first choice picks the kind and a `vj-swap` of `object` starts one at once).
//
// `out`: `lights` (additive sprites: pos xyz + hue, size, lit; a hue of 4 to 5 is a warm fire
// colour whatever the cover), `puffs` (grey normal-blended sprites that cover), `bodies` (shaded
// discs: pos xyz + size, light direction + style 0 moon / 1 planet / 2 black shadow, hue, ambient,
// seed, alpha), `glyphs` (the tower's text quads, as the marks layer's) and `hole` (the black
// hole's place and radius in the world for the lens: `{ on, x, y, z, r }`).

import {
  hx, FLAT_WORLD, CHARS, putGlyph, putLight,
} from './marks-plan.js';
import { RARE } from '../vj/state.js';
import { createObjectPlay } from './objects-rhythm.js';
import { leadOf } from '../flight-drive.js';
import * as SPACE from './objects/space.js';
import * as FIRE from './objects/fire.js';
import * as FLYERS from './objects/flyers.js';
import * as ART from './objects/art.js';
import * as FILM from './objects/film.js';
import * as LIGHTSHOW from './objects/lightshow.js';
import { clamp, frac as fract, near as ease, sst as smooth } from '../num.js';

/** The plan's numbers. */
export const OBJECTS = Object.freeze({
  /** The lights table's capacity, and the most objects alive at once. */
  lights: 768,
  puffs: 64,
  bodies: 8,
  glyphs: 80,
  maxLive: 3,
  /** Distances behind the camera's z, units: gone when nearer than `near`, fading in toward
   * `far`. */
  near: 14,
  far: 280,
  /** The chance a bar's downbeat starts an object, and a section's change (a Calm level has half
   * of it). */
  barChance: 0.16,
  sectionChance: 0.6,
});

/** The groups and the kinds each holds: the first kinds are the old ones (drawn here), then each
 * group module's own (objects/<group>.js). The light show is a group of its own that plays on drops. */
export const CATEGORIES = Object.freeze({
  space: Object.freeze(['moon', 'planet', 'stars', 'blackhole', 'comet', ...SPACE.KINDS]),
  fire: Object.freeze(['fire', 'smoke', 'embers', ...FIRE.KINDS]),
  flyers: Object.freeze(['lanterns', 'flock', 'kites', 'jellyfish', ...FLYERS.KINDS]),
  art: Object.freeze(['lissajous', 'mobile', 'sculpture', ...ART.KINDS]),
  film: Object.freeze(['bike', 'tower', ...FILM.KINDS]),
  lightshow: Object.freeze([...LIGHTSHOW.KINDS]),
});
const CAT_NAMES = Object.keys(CATEGORIES);
// the old kinds first, in their old order (a kind's seeds hash its place here), then each group's new ones
const MODULE_KINDS = [SPACE, FIRE, FLYERS, ART, FILM, LIGHTSHOW].flatMap((m) => m.KINDS);
export const NAMES = Object.freeze([
  ...CAT_NAMES.flatMap((c) => CATEGORIES[c].filter((k) => !MODULE_KINDS.includes(k))), ...MODULE_KINDS,
]);

/** The groups a seed chooses two or three of for its song (the light show is not one: it joins on drops). */
const PICK_CATS = Object.freeze(['space', 'fire', 'flyers', 'art', 'film']);

const MODULES = [SPACE, FIRE, FLYERS, ART, FILM, LIGHTSHOW];
/** The new kinds the music may pick: those a group module has filled in. */
export const READY = Object.freeze(MODULES.flatMap((m) => m.READY));
const NEW_KINDS = new Set(MODULES.flatMap((m) => m.KINDS));
/** The old kinds a group module draws itself: the plan writes nothing for them. */
const TAKEN = Object.freeze(MODULES.flatMap((m) => m.TAKES));
const traitOf = (name) => Object.assign({}, ...MODULES.map((m) => m.TRAITS[name]));

/** How much more a world's own kinds weigh in a pick, and which they are (keys: the worlds' kind names,
 * worlds/index.js WORLD_KINDS): `groups` whole groups, `kinds` single kinds of any group. */
export const WORLD_PREFERS = Object.freeze({
  space: Object.freeze({ groups: ['space'], kinds: [] }),
  underwater: Object.freeze({ groups: [], kinds: ['mantas', 'jellyfish'] }),
  grid: Object.freeze({ groups: [], kinds: ['bike', 'car'] }),
  data: Object.freeze({ groups: [], kinds: ['tower'] }),
  sky: Object.freeze({ groups: [], kinds: ['balloons', 'paperplanes', 'flock', 'kites'] }),
});
const PREFER = 3;

/** The worlds without ground to stand on: no land (space), a cloud sea (sky), a water body (underwater). */
const WORLD_KINDS_ALL = Object.freeze(['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data']);
const LANDLESS = Object.freeze(['space', 'sky', 'underwater']);
/** The kinds that stand on the ground or burn on it (fires, torches, speaker stacks, the LED wall, the bike,
 * the car...): never picked in a landless world. A kind not listed may show in every world. */
const GROUNDED = Object.freeze([
  'fire', 'smoke', 'embers', 'fountains', 'geysers', 'torches', 'bike', 'tower', 'car', 'tvs', 'dancers',
  'speakers', 'monolith', 'mirrorball', 'ledwall', 'lasers', 'searchlights',
]);
/** The worlds a kind may appear in (one table; a kind not in it shows in all): fireworks go off in the air, so
 * only the water shuts them out. */
export const KIND_WORLDS = Object.freeze({
  ...Object.fromEntries(GROUNDED.map((k) => [k, WORLD_KINDS_ALL.filter((w) => !LANDLESS.includes(w))])),
  fireworks: WORLD_KINDS_ALL.filter((w) => w !== 'underwater'),
});
/** Whether `kind` may show in the world of kind `worldKind` (null, an unknown world or no list: yes). */
export const kindFitsWorld = (kind, worldKind) => {
  const only = KIND_WORLDS[kind];
  return !only || !worldKind || only.includes(worldKind) || !WORLD_KINDS_ALL.includes(worldKind);
};

/** How much a section wants each category (a weight): a calm section the sky, a drop the fire,
 * the bike and the dance. */
const WANT = Object.freeze({
  intro: { space: 1.4, fire: 0.8, flyers: 1.2, art: 0.8, film: 0.5, lightshow: 0 },
  build: { space: 0.8, fire: 1, flyers: 1.2, art: 1.3, film: 1, lightshow: 0 },
  drop: { space: 0.6, fire: 1.4, flyers: 0.8, art: 1.4, film: 1.5, lightshow: 1.6 },
  break: { space: 1.5, fire: 0.9, flyers: 1.3, art: 0.8, film: 0.4, lightshow: 0 },
});
const catOfName = (kind) => CAT_NAMES.find((c) => CATEGORIES[c].includes(kind));

/**
 * The kinds a pick may take, with their weights: `pool` (the seed's groups' kinds), and on a world that
 * prefers kinds (`worldKind`, a name of WORLD_PREFERS) those kinds and groups too, at PREFER times their
 * section's wish; on a drop the light show's kinds join whatever the world. A new kind that is not in `ready`
 * is never offered, `can(kind)` tells a kind that may not start now. Without a world kind and with no new
 * kind ready this is the pool in its order at the section's wish, as the plan always chose.
 */
export function candidatesOf({
  pool, section, worldKind = null, ready = READY, can = () => true,
}) {
  const want = WANT[section] ?? WANT.intro;
  const pref = worldKind && Object.hasOwn(WORLD_PREFERS, worldKind) ? WORLD_PREFERS[worldKind] : null;
  const list = new Set(pool);
  if (pref) {
    for (const g of pref.groups) for (const k of CATEGORIES[g]) list.add(k);
    for (const k of pref.kinds) list.add(k);
  }
  if (section === 'drop') for (const k of CATEGORIES.lightshow) list.add(k);
  const kinds = [];
  const weights = [];
  for (const k of list) {
    if (NEW_KINDS.has(k) && !ready.includes(k)) continue;
    if (RARE.object.includes(k)) continue; // a rare special starts only on the conductor's swap
    if (!kindFitsWorld(k, worldKind)) continue;
    if (!can(k)) continue;
    const cat = catOfName(k);
    const liked = pref && (pref.groups.includes(cat) || pref.kinds.includes(k));
    kinds.push(k);
    weights.push(want[cat] * (liked ? PREFER : 1));
  }
  return { kinds, weights };
}

/**
 * The kinds in the seeded order of a pick, for the fresh-first choice: `kinds` with their `weights`
 * (the section's wish), `u` (0 to 1) the roll of the pick and `rnd` a stream for the order after the
 * first. The first is the kind the roll `u` takes (today's pick); the rest are drawn by the weights.
 */
export function rankObjects({
  kinds, weights, u, rnd,
}) {
  const rest = kinds.slice();
  const w = weights.slice();
  const ranked = [];
  let x = u * w.reduce((a, b) => a + b, 0);
  while (rest.length) {
    let i = 0;
    for (; i < rest.length - 1; i++) {
      x -= w[i];
      if (x <= 0) break;
    }
    ranked.push(rest.splice(i, 1)[0]);
    w.splice(i, 1);
    x = rnd() * w.reduce((a, b) => a + b, 0);
  }
  return ranked;
}

/** An object: its start, its life, its anchor and its numbers. */
const piece = () => ({
  on: false, born: 0, life: 1, x: 0, y: 0, z: 0, size: 1, side: 1, k: 0, ph: 0,
  vx: 0, vy: 0, vz: 0, dx: 0, dy: 0, dz: 0, forced: false, d: 0, lx: 0, ly: 0, lz: 1,
  foot: null, base: 0, // the solid ground under it and its place on solid land (a molten ground moves it)
});

/** The kinds in the sky: their depth follows the camera. */
const SKY = new Set(['moon', 'planet', 'stars', 'blackhole', 'comet', ...Object.keys(traitOf('sky'))]);
/** The kinds in the air over the land, placed by the bank but not standing on it. */
const AIRBORNE = new Set(['flock', 'lissajous', 'jellyfish', 'mantas', 'paperplanes', 'balloons']);
const TAU = Math.PI * 2;

/** The plan. `takes` (the old kinds a module draws itself) is the modules' TAKES and `ready` the new kinds the music
 * and the VJ may start (READY); a check may pass its own. */
export function createObjectPlan({ takes = TAKEN, ready = READY } = {}) {
  const beatPlay = createObjectPlay({ ready, fits: kindFitsWorld });
  const taken = new Set(takes);
  const lights = {
    pos: new Float32Array(OBJECTS.lights * 4),
    size: new Float32Array(OBJECTS.lights),
    lit: new Float32Array(OBJECTS.lights),
    n: 0,
  };
  const puffs = {
    pos: new Float32Array(OBJECTS.puffs * 4),
    size: new Float32Array(OBJECTS.puffs),
    lit: new Float32Array(OBJECTS.puffs),
    n: 0,
  };
  const bodies = {
    pos: new Float32Array(OBJECTS.bodies * 4),
    light: new Float32Array(OBJECTS.bodies * 4),
    col: new Float32Array(OBJECTS.bodies * 4),
    n: 0,
  };
  const glyphs = {
    g0: new Float32Array(OBJECTS.glyphs * 4),
    g1: new Float32Array(OBJECTS.glyphs * 4),
    g2: new Float32Array(OBJECTS.glyphs * 4),
    n: 0,
  };
  const hole = {
    on: false, x: 0, y: 0, z: 0, r: 0,
  };
  const out = {
    lights, puffs, bodies, glyphs, hole,
  };
  const moment = Object.fromEntries(NAMES.map((k) => [k, piece()]));
  const lastStart = Object.fromEntries(NAMES.map((k) => [k, -1e9]));
  const state = {
    seed: 0, sk: 0, section: 'intro', first: -1, bar: 0, now: 0, lastBeat: 0, forced: null,
    cats: [], pool: [], qs: 1, camV: 12, prevZ: null, forcedNear: false, beatAt: -1e9, beatBpm: 120,
  };
  const react = { pulse: 0, loud: 0.4, t: 0 };
  // the fade and reach of each live kind this step (what a group module's `update` reads)
  const visOf = Object.fromEntries(NAMES.map((k) => [k, 0]));
  // the ground the bike's trail reads, a few samples to interpolate (made once)
  const bankY = new Float32Array(16);
  let cam = { x: 0, y: 0, z: 0 };
  let world = FLAT_WORLD;
  let calm = false;
  let moonUp = false;
  let eclUp = false;
  /** A kind the sky's own body already stands for: the moon over a moon or a blood moon, an eclipse kind over
   * the eclipse mood's disc (one eclipse in a sky). */
  const skyHas = (kind) => (kind === 'moon' && moonUp) || (eclUp && (kind === 'eclipse' || kind === 'eclipsehole'));
  let worldKind = null;
  let vj = null;
  // the kind a swap into a full sky waits to start
  let pending = null;
  // the size factor of the kind being written: an object 150 or more units off is drawn larger
  let sc = 1;

  function reset(seed) {
    state.seed = seed;
    state.sk = Math.round(seed * 100);
    state.section = 'intro';
    state.first = -1;
    state.bar = 0;
    state.now = 0;
    state.lastBeat = 0;
    state.prevZ = null;
    state.beatAt = -1e9;
    // two or three of the five categories, by seeded order
    const order = PICK_CATS.map((c, i) => [hx(state.sk, i, 500), c]).sort((a, b) => a[0] - b[0]);
    state.cats = order.slice(0, hx(state.sk, 0, 501) < 0.4 ? 3 : 2).map((e) => e[1]);
    state.pool = state.cats.flatMap((c) => CATEGORIES[c]);
    for (const k of NAMES) {
      moment[k].on = false;
      lastStart[k] = -1e9;
    }
    pending = null;
    beatPlay.reset();
    clear();
  }

  function clear() {
    lights.n = 0;
    puffs.n = 0;
    bodies.n = 0;
    glyphs.n = 0;
    hole.on = false;
  }

  /** The moments off, the song's place (section, bars, rests) kept: a budget flap sheds the layer
   * and brings it back to a plan that still knows where the song is. */
  function quiet() {
    for (const k of NAMES) moment[k].on = false;
    pending = null;
    clear();
  }
  reset(0);

  const moments = () => NAMES.filter((k) => moment[k].on);
  const alive = () => {
    let n = 0;
    for (const k of NAMES) if (moment[k].on) n++;
    return n;
  };

  /** How long a kind rests between two of its own, and how long it lives, seconds. */
  const GAP = 26;
  const LIFE = Object.freeze({
    moon: 26, planet: 26, stars: 22, blackhole: 26, comet: 10, fire: 24, smoke: 24, embers: 22,
    lanterns: 26, flock: 24, kites: 24, jellyfish: 24, lissajous: 22, mobile: 22, sculpture: 22,
    bike: 20, tower: 26, ...traitOf('life'),
  });
  /** The kinds that move across the world on their own (a forced one starts again when it is
   * gone instead of living longer). */
  const MOVING = new Set(['comet', 'bike', ...MODULES.flatMap((m) => m.TRAITS.moving)]);
  /** A kite's four corners. */
  const KITE_X = [0, 0.9, 0, -0.9];
  const KITE_Y = [1.3, 0, -1.3, 0];
  /** The depth of a sky kind, and the size factor of the kinds seen from far. */
  const SKY_D = Object.freeze({
    moon: 230, planet: 210, stars: 180, blackhole: 200, comet: 160, ...traitOf('sky'),
  });
  const SIZE = Object.freeze({
    fire: 2, embers: 2, lanterns: 2, flock: 1.9, kites: 1.8, jellyfish: 1.8, lissajous: 1.8,
    mobile: 1.8, sculpture: 1.8, bike: 2, tower: 1.6, comet: 1.4, stars: 1.2, ...traitOf('size'),
  });

  // a passage's piece is drawn grown about its foot (`pop`: 1 its size), all of it at once
  const grown = {
    pop: 1, x: 0, y: 0, z: 0,
  };
  /** The piece that is written now: how far it is grown, and about what. */
  function growOf(k) {
    grown.pop = k === null ? 1 : beatPlay.popOf(k);
    if (grown.pop === 1) return;
    const m = moment[k];
    grown.x = m.x;
    grown.y = m.y;
    grown.z = m.z;
  }
  const light = (x0, y0, z0, hue, size0, lit) => {
    if (lit < 0.01 || lights.n >= OBJECTS.lights) return;
    const g = grown.pop;
    const x = g === 1 ? x0 : grown.x + (x0 - grown.x) * g;
    const y = g === 1 ? y0 : grown.y + (y0 - grown.y) * g;
    const z = g === 1 ? z0 : grown.z + (z0 - grown.z) * g;
    const size = size0 * g;
    putLight(lights, x, y, z, hue, size * sc, lit);
  };
  /** A grey puff of smoke (it covers what is behind it). */
  const puff = (x, y, z, size, lit) => {
    if (lit < 0.004 || puffs.n >= OBJECTS.puffs) return;
    const i = puffs.n++;
    puffs.pos[i * 4] = x;
    puffs.pos[i * 4 + 1] = y;
    puffs.pos[i * 4 + 2] = z;
    puffs.size[i] = size;
    puffs.lit[i] = lit > 1 ? 1 : lit;
  };
  /** A shaded disc: `light` the direction of the light (toward the sun, the camera's view space),
   * `style` 0 moon, 1 planet, 2 the black shadow. */
  const body = (m, x, y, z, size, style, hue, amb, alpha) => {
    if (alpha < 0.004 || bodies.n >= OBJECTS.bodies) return;
    const i = bodies.n++;
    bodies.pos[i * 4] = x;
    bodies.pos[i * 4 + 1] = y;
    bodies.pos[i * 4 + 2] = z;
    bodies.pos[i * 4 + 3] = size;
    bodies.light[i * 4] = m.lx;
    bodies.light[i * 4 + 1] = m.ly;
    bodies.light[i * 4 + 2] = m.lz;
    bodies.light[i * 4 + 3] = style;
    bodies.col[i * 4] = hue;
    bodies.col[i * 4 + 1] = amb;
    bodies.col[i * 4 + 2] = (m.k % 997) / 997;
    bodies.col[i * 4 + 3] = alpha > 1 ? 1 : alpha;
  };
  /** A glyph quad of the atlas (a cell of the marks layer's), upright, `size` high. */
  const glyph = (x, y, z, size, cell, hue, alpha) => {
    if (alpha < 0.01 || cell < 0 || glyphs.n >= OBJECTS.glyphs) return;
    putGlyph(glyphs, x, y, z, size, cell, hue, alpha > 1 ? 1 : alpha, 1, 0);
  };
  /** A place far out over the river, for what turns in the air there. */
  const overRiver = (m) => {
    m.z = cam.z - ahead(m, 165 + hx(state.sk, m.k, 5) * 25);
    m.x = world.riverX(m.z);
    m.y = 11 + hx(state.sk, m.k, 6) * 4;
    m.ph = hx(state.sk, m.k, 1) * TAU;
  };
  /** The count of a part at the budget's share. */
  const cnt = (n, least = 4) => Math.max(least, Math.ceil(n * state.qs));

  /** How much of an object at depth `z` shows: out of the haze toward `far`, and gone near. */
  const reach = (z) => {
    const d = cam.z - z;
    return smooth(OBJECTS.near, OBJECTS.near + 30, d)
      * (1 - smooth(OBJECTS.far - 60, OBJECTS.far, d));
  };
  /** How long an object takes to fade out at the end of its life. */
  const FADE_OUT = 2.5;
  /** How long the objects on show take to leave before a passage the objects lead, seconds. */
  const CLEAR_S = 0.4;
  /** Where a passage's piece stands in the picture: `aside` its most to one side and `low` to `high` its foot under the middle, shares of
   * the half picture; `steps` the places between at which the land is asked; its own size holds `at` units ahead, in a picture `tall`
   * half high and at least `wide` half wide at one unit. */
  const CUE = Object.freeze({ aside: 0.55, low: 0.8, high: 0.3, steps: 5, at: 62, tall: 0.52, wide: 0.6 });
  const envelope = (a, life, fin, fout) => smooth(0, fin / (1 + leadOf(cam.v ?? 0) / 60), a) * (1 - smooth(life - fout, life, a));

  /** Put the anchor on the bank `dist` ahead, `off` beyond the water. */
  function bank(m, dist, off, side) {
    m.z = cam.z - dist;
    m.x = world.riverX(m.z) + side * (world.half(m.z) + off);
    m.y = Math.max(0, world.ground(m.x, m.z));
    m.foot = m.y; // the solid ground under it: what a molten ground moves it from
  }
  /** Stand `m` on the ground as it is now (`world.lift`, absent on solid land): what `place` gave, moved by the change
   * of height under its foot. The sky's kinds and the fliers do not stand on it. */
  function ride(k, m) {
    if (m.foot === null || !world.lift || SKY.has(k) || AIRBORNE.has(k)) return;
    m.y = m.base + world.lift(m.x, m.z, m.foot) - m.foot;
  }
  /** `h`, the solid ground's height at (x, z), as it stands now. */
  const lifted = (x, z, h) => (world.lift ? world.lift(x, z, h) : h);
  /** How far ahead a ground or flight-line object is put: `base` units, or about a third of it when
   * the debug word keeps it on (a look run wants it in reach, not 180 units off). */
  const ahead = (m, base) => (state.forcedNear && m.forced ? base * 0.4 : base + Math.min(leadOf(cam.v ?? 0), 70)); // further out before a fast flight
  /** The bank's x at depth `z` for the bike of `m`. */
  const bankX = (m, z) => world.riverX(z) + m.side * (world.half(z) + 5.5);

  /** The light's direction for a body, from the seed: a phase around the disc, always from the
   * camera's side a little (the layer turns it toward the sun's side). */
  function phase(m) {
    const th = hx(state.sk, m.k, 9) * TAU;
    const x = Math.cos(th) * 0.8;
    const y = Math.sin(th) * 0.45 + 0.15;
    const z = 0.42 + 0.3 * hx(state.sk, m.k, 10);
    const len = Math.hypot(x, y, z);
    m.lx = x / len;
    m.ly = y / len;
    m.lz = z / len;
  }

  // ---- the kinds: `place(m)` at the start, `write(m, a, vis, r)` each step (`a` the age)

  const KIND = {
    moon: {
      place(m) {
        m.x = world.riverX(cam.z - m.d) + m.side * (30 + hx(state.sk, m.k, 1) * 50);
        m.y = 70 + hx(state.sk, m.k, 2) * 24;
        m.size = 14 + hx(state.sk, m.k, 3) * 6;
        phase(m);
      },
      write(m, a, vis, r) {
        const R = m.size * (1 + 0.025 * r.pulse);
        light(m.x, m.y, m.z, 0.7, R * 3.4, vis * (0.1 + 0.1 * r.loud + 0.06 * r.pulse));
        body(m, m.x, m.y, m.z, R, 0, 0.1, 0.1 + 0.05 * r.loud, vis);
      },
    },
    planet: {
      place(m) {
        m.x = world.riverX(cam.z - m.d) + m.side * (24 + hx(state.sk, m.k, 1) * 50);
        m.y = 60 + hx(state.sk, m.k, 2) * 20;
        m.size = 9 + hx(state.sk, m.k, 3) * 4;
        m.ph = hx(state.sk, m.k, 4);
        phase(m);
      },
      write(m, a, vis, r) {
        const R = m.size * (1 + 0.02 * r.pulse);
        light(m.x, m.y, m.z, 0.5, R * 2.7, vis * (0.08 + 0.06 * r.pulse));
        body(m, m.x, m.y, m.z, R, 1, 0.55 + 0.4 * m.ph, 0.12, vis);
        const tl = (m.ph - 0.5) * 0.9;
        const ct = Math.cos(tl);
        const st = Math.sin(tl);
        // the ring: its far half is behind the body's plane (the depth test hides it there)
        const n = cnt(48, 12);
        for (let i = 0; i < n; i++) {
          const ang = (i / n) * TAU + a * 0.06;
          const ex = 2.0 * R * Math.cos(ang);
          const ey = 0.42 * R * Math.sin(ang);
          light(m.x + ex * ct - ey * st, m.y + ex * st + ey * ct, m.z + Math.sin(ang) * R * 0.5,
            0.7 + 0.3 * Math.sin(i * 0.9), R * 0.1, vis * (0.4 + 0.4 * r.loud));
        }
      },
    },
    stars: {
      place(m) {
        m.x = world.riverX(cam.z - m.d);
        m.y = 0;
      },
      write(m, a, vis, r) {
        const n = cnt(56, 12);
        for (let i = 0; i < n; i++) {
          const tw = 0.4 + 0.6 * Math.abs(Math.sin(a * 1.5 + i * 2.3));
          light(m.x + (hx(m.k, i, 1) - 0.5) * 230, 30 + hx(m.k, i, 2) * 80,
            m.z + (hx(m.k, i, 3) - 0.5) * 30, 0.9 + hx(m.k, i, 4) * 0.7,
            1 + hx(m.k, i, 5) * 1, vis * tw * (0.6 + (i % 3 === 0 ? 0.5 * r.pulse : 0.1)));
        }
      },
    },
    blackhole: {
      place(m) {
        m.x = world.riverX(cam.z - m.d) + m.side * (20 + hx(state.sk, m.k, 1) * 40);
        m.y = 50 + hx(state.sk, m.k, 2) * 20;
        m.size = 11 + hx(state.sk, m.k, 3) * 3;
        m.ph = hx(state.sk, m.k, 4);
      },
      write(m, a, vis, r) {
        const R = m.size * smooth(0, 4, a) * (1 + 0.03 * r.pulse);
        const tl = 0.3 + m.ph * 0.5;
        const ct = Math.cos(tl);
        const st = Math.sin(tl);
        // the shadow: a true black disc; the lens pulls the picture in around it
        body(m, m.x, m.y, m.z, R, 2, 0, 0, vis);
        hole.on = vis > 0.01;
        hole.x = m.x;
        hole.y = m.y;
        hole.z = m.z;
        hole.r = R * vis;
        // the accretion disc: inner lights orbit faster and burn whiter; half of it passes behind
        // the shadow (the depth test hides it there)
        const n = cnt(72, 16);
        for (let i = 0; i < n; i++) {
          const f = hx(m.k, i, 1);
          const w = f ** 1.4;
          const rr = R * (1.35 + 2.4 * w);
          const ang = i * 2.399 + (a * 2.2) / (rr / R) ** 1.5;
          const ex = rr * Math.cos(ang);
          const ey = rr * Math.sin(ang) * 0.28;
          light(m.x + ex * ct - ey * st, m.y + ex * st + ey * ct, m.z + Math.sin(ang) * R * 0.4,
            1.45 - 1.25 * w, R * (0.2 + 0.12 * (1 - w)),
            vis * (0.9 - 0.4 * w) * (0.8 + 0.3 * r.pulse));
        }
        // the photon ring hugging the shadow
        const nr = cnt(28, 8);
        for (let i = 0; i < nr; i++) {
          const ang = (i / nr) * TAU + a * 0.2;
          light(m.x + R * 1.12 * Math.cos(ang), m.y + R * 1.12 * Math.sin(ang), m.z + 0.2, 1.8,
            R * 0.2, vis * 0.9 * (0.6 + 0.8 * r.loud));
        }
        // stars behind it, which the lens bends as the picture is pulled in
        const ns = cnt(24, 6);
        for (let i = 0; i < ns; i++) {
          const rb = R * (2.2 + 5 * hx(m.k, i, 7));
          const ang = hx(m.k, i, 8) * TAU;
          light(m.x + rb * Math.cos(ang), m.y + rb * Math.sin(ang), m.z - 2, 1.4, 2,
            vis * 0.6 * (0.5 + 0.5 * Math.abs(Math.sin(a * 2 + i))));
        }
      },
    },
    comet: {
      place(m) {
        m.x = world.riverX(cam.z - m.d) + m.side * (70 + hx(state.sk, m.k, 1) * 30);
        m.y = 50 + hx(state.sk, m.k, 2) * 25;
        m.vx = -m.side * (12 + hx(state.sk, m.k, 3) * 6);
        m.vy = -2.5 - hx(state.sk, m.k, 4) * 2;
        m.vz = 0;
        const len = Math.hypot(m.vx, m.vy);
        m.dx = m.vx / len;
        m.dy = m.vy / len;
      },
      write(m, a, vis, r) {
        const hx0 = m.x + m.vx * a;
        const hy0 = m.y + m.vy * a;
        light(hx0, hy0, m.z, 1.8, 2.4 * (1 + 0.2 * r.pulse), vis * 0.85);
        light(hx0, hy0, m.z, 1.95, 1, vis);
        const n = cnt(26, 8);
        const tail = 20 + 14 * r.loud;
        for (let i = 1; i <= n; i++) {
          const s = i / n;
          const wob = Math.sin(s * 9 + a * 3) * s * 0.9;
          light(hx0 - m.dx * s * tail - m.dy * wob, hy0 - m.dy * s * tail + m.dx * wob, m.z,
            0.15 + 0.6 * s, 3 * (1 - s) + 0.5, vis * (1 - s) ** 1.2 * 0.9);
        }
      },
    },
    fire: {
      place(m) { bank(m, ahead(m, 170 + hx(state.sk, m.k, 5) * 25), 9 + hx(state.sk, m.k, 1) * 8, m.side); },
      write(m, a, vis, r) {
        light(m.x, m.y + 1, m.z, 4.3, 6 + 3 * r.loud, vis * (0.28 + 0.3 * r.pulse + 0.25 * r.loud));
        const n = cnt(30, 8);
        const H = 3.5 + 4 * r.loud + 1.5 * r.pulse;
        for (let i = 0; i < n; i++) {
          const s = fract(a * (0.55 + 0.5 * hx(m.k, i, 2)) + hx(m.k, i, 1));
          const spread = (1 - s) * 1.6;
          // a warm ramp from the white-hot base to the red tips
          light(m.x + (hx(m.k, i, 3) - 0.5) * spread + Math.sin(a * 3 + i * 1.7) * 0.5 * s,
            m.y + 0.3 + s * H, m.z + (hx(m.k, i, 4) - 0.5) * spread,
            4.95 - s * 0.95, 1.1 * (1 - s * 0.7) + 0.2, vis * (1 - s) ** 0.8 * 0.9);
        }
      },
    },
    smoke: {
      place(m) {
        bank(m, ahead(m, 175 + hx(state.sk, m.k, 5) * 20), 10 + hx(state.sk, m.k, 1) * 8, m.side);
        m.vx = -m.side * (2 + hx(state.sk, m.k, 2) * 3);
      },
      write(m, a, vis, r) {
        // grey puffs that cover, born at the bank and widening as they rise
        const n = cnt(48, 24);
        const H = 20 + 10 * r.loud;
        for (let i = 0; i < n; i++) {
          const s = fract(a * 0.15 * (0.7 + 0.6 * hx(m.k, i, 2)) + hx(m.k, i, 1));
          puff(m.x + (hx(m.k, i, 3) - 0.5) * 3 * s + m.vx * s * s * 4,
            m.y + 1 + s * H, m.z + (hx(m.k, i, 4) - 0.5) * 3 * s,
            (2 + s * 7) * (1 + 0.1 * r.pulse),
            vis * 0.5 * Math.sin(Math.PI * s) ** 0.6 * (0.7 + 0.4 * r.loud));
        }
      },
    },
    embers: {
      place(m) {
        bank(m, ahead(m, 160 + hx(state.sk, m.k, 5) * 25), 8 + hx(state.sk, m.k, 1) * 10, m.side);
        m.vx = -m.side * (1 + hx(state.sk, m.k, 2) * 2);
      },
      write(m, a, vis, r) {
        const n = cnt(44, 10);
        for (let i = 0; i < n; i++) {
          const s = fract(a * (0.25 + 0.3 * hx(m.k, i, 2)) + hx(m.k, i, 1));
          light(m.x + Math.sin(a * 1.6 + i) * s * 2.2 + m.vx * s * s * 3,
            m.y + 0.5 + s * (10 + 6 * r.pulse), m.z + Math.cos(a * 1.3 + i * 1.1) * s * 2.2,
            4.9 - s * 0.9, 0.5 + 0.35 * hx(m.k, i, 3),
            vis * (1 - s) * (0.5 + 0.5 * Math.abs(Math.sin(a * 9 + i))) * (0.6 + 0.6 * r.pulse));
        }
      },
    },
    lanterns: {
      place(m) { bank(m, ahead(m, 165 + hx(state.sk, m.k, 5) * 25), 6, m.side); m.y += 2; },
      write(m, a, vis, r) {
        const n = cnt(12, 4);
        for (let i = 0; i < n; i++) {
          const s = fract(a / 22 + hx(m.k, i, 1));
          const x = m.x + (hx(m.k, i, 2) - 0.5) * 34 + Math.sin(a * 0.6 + i * 2) * 1.2;
          const y = m.y + s * 34;
          const z = m.z + (hx(m.k, i, 3) - 0.5) * 40;
          const fade = Math.sin(Math.PI * s) ** 0.6;
          light(x, y, z, 4.35 + 0.15 * (i % 3), 1.8, vis * fade * (0.5 + 0.4 * r.pulse * (i % 2)));
          light(x, y, z, 4.95, 0.7, vis * fade * 0.8);
        }
      },
    },
    flock: {
      place(m) {
        overRiver(m);
      },
      write(m, a, vis, r) {
        const cx = m.x + 22 * Math.sin(a * 0.27 + m.ph);
        const cy = m.y + 5 * Math.sin(a * 0.4);
        const cz = m.z + 18 * Math.cos(a * 0.23);
        const n = cnt(34, 8);
        for (let i = 0; i < n; i++) {
          light(cx + (hx(m.k, i, 1) - 0.5) * 18 + 3 * Math.sin(a * 1.1 + i),
            cy + (hx(m.k, i, 2) - 0.5) * 7 + 1.2 * Math.sin(a * 1.7 + i * 0.7),
            cz + (hx(m.k, i, 3) - 0.5) * 12 + 2.2 * Math.cos(a * 0.9 + i), 1,
            0.7 * (0.7 + 0.5 * Math.abs(Math.sin(a * 7 + i * 1.3))), vis * 0.9 * (0.7 + 0.5 * r.pulse));
        }
      },
    },
    kites: {
      place(m) { bank(m, ahead(m, 165 + hx(state.sk, m.k, 5) * 25), 10, m.side); m.y += 12; },
      write(m, a, vis, r) {
        const kites = state.qs > 0.6 ? 3 : 2;
        for (let j = 0; j < kites; j++) {
          const kx = m.x + (j - 1) * 9 + Math.sin(a * 0.8 + j * 2) * 3;
          const ky = m.y + j * 3 + Math.sin(a * 0.6 + j) * 1.2;
          const kz = m.z + (j - 1) * 6;
          const tilt = Math.sin(a * 0.7 + j) * 0.4;
          const ct = Math.cos(tilt);
          const st = Math.sin(tilt);
          const hue = 0.2 + 0.5 * j;
          const sc2 = 1 + 0.12 * r.pulse;
          // the diamond's four edges, three lights each
          for (let e = 0; e < 4; e++) {
            const ax = KITE_X[e];
            const ay = KITE_Y[e];
            const bx = KITE_X[(e + 1) % 4];
            const by = KITE_Y[(e + 1) % 4];
            for (let p = 0; p < 3; p++) {
              const f = p / 3;
              const lx = (ax + (bx - ax) * f) * sc2;
              const ly = (ay + (by - ay) * f) * sc2;
              light(kx + lx * ct - ly * st, ky + lx * st + ly * ct, kz, hue, 0.4,
                vis * (0.55 + 0.4 * r.loud));
            }
          }
          light(kx, ky, kz, hue + 0.4, 2.2, vis * 0.28);
          for (let i = 1; i <= 8; i++) {
            light(kx + Math.sin(a * 2.2 - i * 0.6 + j) * 0.5 * (i / 8) * (1 + r.loud), ky - 1.4 - i * 0.9,
              kz, hue + 0.2, 0.35, vis * (1 - i / 10) * 0.8);
          }
        }
      },
    },
    jellyfish: {
      place(m) {
        m.z = cam.z - ahead(m, 160 + hx(state.sk, m.k, 5) * 25);
        m.x = world.riverX(m.z);
        m.y = Math.max(0, world.ground(m.x + m.side * 18, m.z)) + 8 + hx(state.sk, m.k, 1) * 4;
      },
      write(m, a, vis, r) {
        const jellies = state.qs > 0.6 ? 2 : 1;
        for (let j = 0; j < jellies; j++) {
          const cx = m.x + (j * 14 - 7) + Math.sin(a * 0.2 + j) * 3;
          const cy = m.y + Math.sin(a * 0.45 + j * 2) * 2 + j * 2;
          const rb = 1.8 + 0.5 * Math.sin(a * 1.6 + j) + 0.7 * r.pulse + 0.5 * r.loud;
          const n = cnt(12, 6);
          // the bell: four rings, each smaller and higher than the one under it (a dome)
          for (let ring = 0; ring < 4; ring++) {
            const rr = rb * Math.cos(ring * 0.42);
            const ry = cy + ring * 0.55;
            for (let i = 0; i < n; i++) {
              const ang = (i / n) * TAU + ring * 0.4;
              light(cx + rr * Math.cos(ang), ry, m.z + j * 4 + rr * Math.sin(ang), 1.2 + 0.1 * ring,
                0.4, vis * (0.75 - 0.08 * ring));
            }
          }
          light(cx, cy + 2.4, m.z + j * 4, 1.6, 1.4, vis * 0.6);
          for (let s = 0; s < 5; s++) {
            const ang = (s / 5) * TAU;
            for (let t = 1; t <= 6; t++) {
              light(cx + rb * 0.7 * Math.cos(ang) + Math.sin(a * 2 - t * 0.8 + s) * 0.4 * (t / 6),
                cy - t * 0.9 * (1 + 0.3 * r.pulse),
                m.z + j * 4 + rb * 0.7 * Math.sin(ang), 0.3, 0.3, vis * (0.9 - t * 0.1) * 0.7);
            }
          }
        }
      },
    },
    lissajous: {
      place(m) {
        overRiver(m);
        m.vx = 2 + Math.floor(hx(state.sk, m.k, 2) * 3);
        m.vy = 3 + Math.floor(hx(state.sk, m.k, 3) * 3);
        m.vz = 2 + Math.floor(hx(state.sk, m.k, 4) * 4);
      },
      write(m, a, vis, r) {
        const n = cnt(90, 20);
        const A = 9 + 3 * r.pulse;
        for (let i = 0; i < n; i++) {
          const s = i / n;
          const u = a * 0.9 - s * 3.6;
          light(m.x + A * Math.sin(m.vx * u + m.ph), m.y + 6 * Math.sin(m.vy * u),
            m.z + 8 * Math.sin(m.vz * u), 0.2 + 1.2 * s, 0.7 * (1.1 - s * 0.6) + 0.15,
            vis * (1 - s) ** 1.2 * (0.6 + 0.5 * r.loud));
        }
      },
    },
    mobile: {
      place(m) {
        bank(m, ahead(m, 160 + hx(state.sk, m.k, 5) * 25), 9, m.side);
        m.y += 16;
        m.ph = hx(state.sk, m.k, 1) * TAU;
      },
      write(m, a, vis, r) {
        for (let i = 0; i < 12; i++) light(m.x, m.y - i * 0.9 + 4, m.z, 0.5, 0.3, vis * 0.5);
        for (let j = 0; j < 3; j++) {
          const L = j === 0 ? 5 : j === 1 ? 3.5 : 2.2;
          const th = a * (0.5 + 0.3 * j) * (j % 2 ? -1 : 1) + j * 2 + m.ph + r.pulse * 0.3;
          const py = m.y - j * 3.4;
          const cx = Math.cos(th);
          const sz = Math.sin(th);
          for (let e = -1; e <= 1; e += 2) {
            for (let p = 1; p <= 3; p++) {
              light(m.x + e * L * (p / 3) * cx, py, m.z + e * L * (p / 3) * sz, 0.4, 0.3, vis * 0.6);
            }
            const bx = m.x + e * L * cx;
            const bz = m.z + e * L * sz;
            for (let p = 1; p <= 3; p++) light(bx, py - p * 0.5, bz, 0.5, 0.25, vis * 0.5);
            light(bx, py - 2.2, bz, 0.3 + 0.5 * j + (e > 0 ? 0.2 : 0), 1.3 * (1 + 0.15 * r.pulse),
              vis * (0.7 + 0.3 * r.loud));
          }
        }
      },
    },
    sculpture: {
      place(m) { bank(m, ahead(m, 155 + hx(state.sk, m.k, 5) * 25), 10 + hx(state.sk, m.k, 1) * 6, m.side); m.y += 3; },
      write(m, a, vis, r) {
        const g = state.qs > 0.6 ? 9 : 7;
        const amp = 1.2 + 2.2 * r.loud + 1.5 * r.pulse;
        for (let i = 0; i < g; i++) {
          for (let j = 0; j < g; j++) {
            const h = Math.sin(i * 0.8 + a * 1.4) * Math.sin(j * 0.7 - a * 1.1);
            light(m.x + (i - (g - 1) / 2) * 1.8, m.y + 1 + amp * h, m.z + (j - (g - 1) / 2) * 1.8,
              0.5 + 0.5 * h, 0.45, vis * (0.4 + 0.45 * Math.abs(h)));
          }
        }
      },
    },
    bike: {
      place(m) {
        // from just behind the camera, a little faster than the flight: it overtakes along the bank
        m.z = cam.z + 4;
        m.vz = -(state.camV + 7 + hx(state.sk, m.k, 1) * 5);
      },
      write(m, a, vis0, r) {
        const zh = m.z + m.vz * a;
        const xh = bankX(m, zh);
        const vis = vis0 * reach(zh);
        const yh = lifted(xh, zh, Math.max(0, world.ground(xh, zh))) + 0.9;
        // the trail streams back along the bank, three rows of light bending with it
        const n = cnt(30, 8);
        const len = 30 + 22 * r.loud;
        const step = len / n;
        const samples = 8;
        for (let s = 0; s < samples; s++) {
          const z = zh + (s / (samples - 1)) * len;
          const bx = bankX(m, z);
          bankY[s] = lifted(bx, z, Math.max(0, world.ground(bx, z))) + 0.9;
        }
        for (let i = 1; i <= n; i++) {
          const f = (i / n) * (samples - 1);
          const i0 = Math.floor(f);
          const y = bankY[i0] + (bankY[Math.min(samples - 1, i0 + 1)] - bankY[i0]) * (f - i0);
          const z = zh + i * step;
          const x = bankX(m, z);
          const fade = (1 - i / n) ** 1.1;
          for (let row = 0; row < 3; row++) {
            light(x, y + row * 0.5 - 0.3, z, row === 1 ? 1.5 : row * 0.5,
              (0.55 * (1 - (i / n) * 0.6) + 0.15) * (0.9 + 0.2 * r.pulse),
              vis * fade * (0.55 + 0.35 * r.pulse));
          }
        }
        // the bike seen from the side: two wheels, a frame, the rider and a headlight (it faces -z)
        const K = 1.7;
        const spin = (a * -m.vz) / (0.55 * K);
        for (let w = -1; w <= 1; w += 2) {
          for (let i = 0; i < 10; i++) {
            const ang = (i / 10) * TAU - spin;
            light(xh, yh - 0.35 + 0.55 * K * Math.sin(ang), zh + w * 0.95 * K + 0.55 * K * Math.cos(ang),
              1.7, 0.22, vis * 0.9);
          }
        }
        for (let i = 0; i <= 6; i++) {
          light(xh, yh + (0.2 + i * 0.1) * K, zh + (0.9 - i * 0.3) * K, 1.2, 0.3, vis * 0.9);
        }
        light(xh, yh + 1.1 * K, zh + 0.3 * K, 1, 0.9, vis * 0.9);
        light(xh, yh + 1.7 * K, zh + 0.1 * K, 1.5, 0.6, vis * 0.9);
        light(xh, yh + 0.5 * K, zh - 1.6 * K, 1.8, 2.4, vis * 0.5 * (0.8 + 0.3 * r.pulse));
      },
    },
    tower: {
      place(m) {
        bank(m, ahead(m, 185 + hx(state.sk, m.k, 5) * 15), 14 + hx(state.sk, m.k, 1) * 6, m.side);
        m.size = 26;
      },
      write(m, a, vis, r) {
        const W = 4;
        const H = m.size;
        // the glass: the twelve edges as dense dots, faint
        const per = state.qs > 0.6 ? 12 : 8;
        for (let c = 0; c < 4; c++) {
          const px = m.x + (c % 2 ? W : -W);
          const pz = m.z + (c < 2 ? W : -W);
          for (let i = 0; i <= per; i++) light(px, m.y + (i / per) * H, pz, 0.3 + 0.1 * c, 0.34, vis * 0.4);
        }
        for (let lv = 0; lv < 2; lv++) {
          const y = m.y + lv * H;
          for (let i = 1; i < 6; i++) {
            const f = (i / 6) * 2 - 1;
            light(m.x + f * W, y, m.z - W, 0.3, 0.3, vis * 0.4);
            light(m.x + f * W, y, m.z + W, 0.3, 0.3, vis * 0.4);
            light(m.x - W, y, m.z + f * W, 0.3, 0.3, vis * 0.4);
            light(m.x + W, y, m.z + f * W, 0.3, 0.3, vis * 0.4);
          }
        }
        // text scrolling up the inside of two panes: four columns by eight lines, a line moves up
        // and out at the top while a new one comes in under it; a fifth of the places are blank,
        // so the lines read as words
        const scroll = a * 1.3;
        const base = Math.floor(scroll);
        const frac = scroll - base;
        const rows = 8;
        const glow = 0.55 + 0.4 * r.pulse + 0.2 * r.loud;
        for (let plane = 0; plane < 2; plane++) {
          for (let row = 0; row < rows; row++) {
            const pos = row + frac;
            const edge = smooth(0, 1, pos) * (1 - smooth(rows - 1, rows, pos));
            const y = m.y + 1.2 + (pos / rows) * (H - 2.4);
            for (let c = 0; c < 4; c++) {
              const word = hx(m.k, plane * 64 + c * 8 + row - base, 31);
              if (word < 0.2) continue;
              const cell = Math.floor(hx(m.k, plane * 64 + c, row - base) * (CHARS.length - 1));
              glyph(m.x + (c - 1.5) * 2.0, y, m.z + (plane ? 1.2 : -1.2), 2.2, cell, 1.2,
                edge * glow * vis * (plane ? 0.45 : 1));
            }
          }
        }
        light(m.x, m.y + H + 1.2, m.z, 1.8, 2.2 * (1 + 0.3 * r.pulse), vis * (0.5 + 0.5 * r.pulse));
      },
    },
  };
  // the new kinds: placed on a bank (a sky kind follows the camera: its `sky` trait), written by their group
  // module's `update` through `draw`, so the plan's own write has nothing to add
  for (const k of NEW_KINDS) {
    KIND[k] = {
      place(m) {
        bank(m, ahead(m, 170 + hx(state.sk, m.k, 5) * 25), 9 + hx(state.sk, m.k, 1) * 8, m.side);
        phase(m);
      },
      write() {},
    };
  }

  function begin(kind, forced = false) {
    const m = moment[kind];
    m.on = true;
    m.born = state.now;
    m.forced = forced;
    m.life = LIFE[kind] * (forced && !MOVING.has(kind) ? 3 : 1);
    lastStart[kind] = state.now;
    m.side = hx(state.sk, state.bar, NAMES.indexOf(kind) * 7 + 1) < 0.5 ? -1 : 1;
    m.k = Math.floor(hx(state.sk, state.bar, 400 + NAMES.indexOf(kind)) * 1e6) + 1;
    m.d = SKY_D[kind] ?? 0;
    if (SKY.has(kind)) m.z = cam.z - m.d;
    m.foot = null;
    KIND[kind].place(m);
    m.base = m.y;
    return m;
  }

  const canStart = (kind) => !moment[kind].on && alive() < OBJECTS.maxLive
    && state.now - lastStart[kind] >= GAP && !skyHas(kind);

  /** Start one object of the seed's categories, by the section's wish and a seeded roll. The VJ's swap
   * waiting for a slot (`pending`) is not overtaken: no own pick while it waits. */
  function startOne() {
    if (state.forced || pending !== null || beatPlay.hush) return;
    let total = 0;
    const { kinds: cand, weights: wts } = candidatesOf({
      pool: state.pool, section: state.section, worldKind, ready, can: canStart,
    });
    for (const w of wts) total += w;
    if (total <= 0) return;
    if (vj) {
      const kinds = cand;
      let order = 0;
      const kind = vj.fresh('object', rankObjects({
        kinds,
        weights: wts,
        u: hx(state.sk, state.bar, 203),
        rnd: () => hx(state.sk, state.bar, 210 + order++),
      }));
      vj.seen('object', kind);
      begin(kind);
      return;
    }
    let r = hx(state.sk, state.bar, 203) * total;
    for (let i = 0; i < cand.length; i++) {
      r -= wts[i];
      if (r <= 0) {
        begin(cand[i]);
        return;
      }
    }
  }

  /** The VJ's swap: the kind it names starts at once. When the sky is full the oldest object's life is
   * cut to its fade-out and the kind starts when that slot frees (`pending`, which the module's own picks
   * wait for); a kind already showing or the moon over the sky's own moon is left alone. */
  function swapIn(kind) {
    if (state.forced || !NAMES.includes(kind) || moment[kind].on || skyHas(kind)) return;
    if (NEW_KINDS.has(kind) && !ready.includes(kind)) return;
    if (alive() < OBJECTS.maxLive) {
      begin(kind);
      return;
    }
    let oldest = null;
    for (const k of NAMES) if (moment[k].on && (oldest === null || moment[k].born < moment[oldest].born)) oldest = k;
    const m = moment[oldest];
    m.life = Math.min(m.life, state.now - m.born + FADE_OUT);
    pending = kind;
  }

  /** How many more objects a fast flight is given: as many on the way as a flight of `PACE_V` units a second meets. */
  const PACE_V = 30;
  const paceOf = () => clamp((cam.v ?? 0) / PACE_V, 1, 3);

  function onBeat(count) {
    const n = Number.isFinite(count) ? count : state.lastBeat + 1;
    state.lastBeat = n;
    if (state.first < 0) state.first = n;
    const idx = n - state.first;
    if (idx % 4 !== 0) return;
    state.bar = idx / 4 + 1;
    if (hx(state.sk, state.bar, 207) < OBJECTS.barChance * (calm ? 0.5 : 1) * paceOf()) startOne();
  }

  function onSection(section) {
    if (!Object.hasOwn(WANT, section)) return;
    state.section = section;
    if (hx(state.sk, state.bar, 209) < OBJECTS.sectionChance * (calm ? 0.5 : 1)) startOne();
  }

  /** Keep one kind in view (the debug word), or none: null. */
  function force(name, near = false) {
    state.forced = NAMES.includes(name) ? name : null;
    state.forcedNear = near;
    pending = null;
    if (state.forced) {
      for (const k of NAMES) if (k !== state.forced) moment[k].on = false;
    }
  }

  /** A passage's cues (vj/rhythm.js): the pieces it brings, places and takes away; what was there before leaves. */
  function playBeat(input) {
    const rhythm = state.forced || (input.light ?? 1) <= 0 ? null : input.rhythm ?? null;
    const was = beatPlay.leads;
    const cue = beatPlay.step(rhythm, worldKind);
    if (beatPlay.leads && !was) {
      // the stage is cleared in the beat before the first cue
      for (const k of NAMES) if (moment[k].on) moment[k].life = Math.min(moment[k].life, state.now - moment[k].born + CLEAR_S);
    }
    if (beatPlay.gone !== null) {
      moment[beatPlay.gone].on = false;
      visOf[beatPlay.gone] = 0;
    }
    if (cue === null) return;
    const m = begin(cue.kind);
    m.side = cue.side;
    m.life = 1e9;
    m.k = cue.k;
    placeCue(m, cue);
  }
  /** Stand a cue's piece where it is seen at once: along the view, inside the picture's own shape, far enough that the flight does not
   * reach it, as large to the eye at any distance, and raised until no land between covers it. */
  function placeCue(m, cue) {
    const dist = SKY.has(cue.kind) ? m.d : clamp(cue.near + state.camV * cue.stay, cue.near, 150);
    const lx = (cam.lookX ?? cam.x) - cam.x;
    const lz = (cam.lookZ ?? cam.z - 1) - cam.z;
    const flat = Math.max(1e-3, Math.hypot(lx, lz));
    const dx = lx / flat;
    const dz = lz / flat;
    // the picture's half height and half width at one unit ahead, and how far the view looks up or down there
    const high = Math.tan(((cam.fov ?? 55) * Math.PI) / 360);
    const wide = high * (cam.aspect ?? 1.6);
    const tilt = ((cam.lookY ?? cam.y) - cam.y) / flat;
    const aside = cue.side * Math.min(cue.across, CUE.aside * wide) * dist;
    m.x = cam.x + dx * dist - dz * aside;
    m.z = cam.z + dz * dist + dx * aside;
    const ground = Math.max(0, world.ground(m.x, m.z));
    let y = ground;
    for (let i = 0; i < CUE.steps; i++) {
      const f = (i + 1) / (CUE.steps + 1);
      const land = Math.max(0, world.ground(cam.x + (m.x - cam.x) * f, cam.z + (m.z - cam.z) * f));
      y = Math.max(y, cam.y + (land - cam.y) / f);
    }
    y = clamp(y, cam.y + (tilt - CUE.low * high) * dist, cam.y + (tilt - CUE.high * high) * dist);
    m.y = y;
    m.foot = ground;
    m.base = m.y;
    beatPlay.size = (dist / CUE.at) * Math.min(1, wide / CUE.wide) * (high / CUE.tall);
  }

  function step(input) {
    const {
      t, dt = 0, events = null, director = null, live = null, q = 1,
    } = input;
    cam = input.cam ?? cam;
    world = input.world ?? FLAT_WORLD;
    calm = Boolean(input.calm);
    moonUp = Boolean(input.moonUp);
    eclUp = Boolean(input.eclUp);
    worldKind = input.worldKind ?? null;
    vj = input.vj ?? null;
    state.now = t;
    state.qs = 0.4 + 0.6 * clamp(q);
    // the flight's speed, for the bike that overtakes it
    if (dt > 0 && state.prevZ !== null) {
      state.camV += (clamp(-(cam.z - state.prevZ) / dt, 0, 130) - state.camV) * ease(dt, 6.32); // the flight's top
    }
    state.prevZ = cam.z;
    clear();
    if (events) {
      for (const e of events) {
        if (e.type === 'beat') { onBeat(e.beat); state.beatAt = t; state.beatBpm = e.bpm > 0 ? e.bpm : 120; }
        else if (e.type === 'section') onSection(e.section);
        else if (e.type === 'vj-swap' && vj && e.cat === 'object') swapIn(e.item);
      }
    }
    playBeat(input);
    if (pending !== null && !beatPlay.hush) {
      if (alive() < OBJECTS.maxLive && !moment[pending].on && !skyHas(pending)) begin(pending);
      if (alive() < OBJECTS.maxLive || moment[pending].on) pending = null;
    }
    if (state.forced && !moment[state.forced].on) begin(state.forced, true);
    const frac = director ? director.beat - Math.floor(director.beat) : 0.5;
    // the pulse follows the beat events: a beat starts it and a beat later it is gone (nothing in silence, pause or
    // mute, at light 0 (Still), or once a rewind of the clock puts the beat in the future)
    react.pulse = (input.light ?? 1) > 0 && t >= state.beatAt && (t - state.beatAt) * state.beatBpm < 60
      ? Math.exp(-frac * 6) : 0;
    if (beatPlay.hush) react.pulse = 0; // in a passage the places are the rhythm: nothing bounces besides
    react.loud = clamp(live?.features?.loud ?? 0.4);
    react.t = t;
    for (const k of NAMES) {
      const m = moment[k];
      if (!m.on) {
        visOf[k] = 0;
        continue;
      }
      const a = t - m.born;
      if (beatPlay.owns(k)) { // a passage's piece comes and goes by its cue
        if (SKY.has(k)) m.z = cam.z - m.d;
        ride(k, m);
        visOf[k] = beatPlay.visOf(k);
        sc = SIZE[k] ?? 1;
        growOf(k);
        if (visOf[k] > 0 && !taken.has(k)) KIND[k].write(m, a, visOf[k], react);
        growOf(null);
        continue;
      }
      const sky = SKY.has(k);
      // the sky's depth follows the camera
      if (sky) m.z = cam.z - m.d;
      // a still object goes before the camera reaches it; the bike is judged by its own fade
      if (a > m.life || (k !== 'bike' && cam.z - m.z < OBJECTS.near)) {
        m.on = false;
        visOf[k] = 0;
        continue;
      }
      ride(k, m);
      const env = envelope(a, m.life, 1.5, m.life - a < CLEAR_S && beatPlay.leads ? CLEAR_S : FADE_OUT);
      const vis = env * (sky || k === 'bike' ? 1 : reach(m.z));
      sc = SIZE[k] ?? 1;
      visOf[k] = vis;
      if (!taken.has(k)) KIND[k].write(m, a, vis, react);
    }
    sc = 1;
    return out;
  }

  // what a group module's `update` writes with and reads (objects/<group>.js): stable, nothing made per step
  const draw = {
    put: { light, puff, body, glyph },
    moment: (k) => moment[k],
    vis: (k) => visOf[k],
    /** Scale what is put by a kind's size trait (SIZE), as the plan does for its own kinds; null: back to 1. */
    size: (k) => { sc = k === null ? 1 : SIZE[k] ?? 1; growOf(k); },
    react,
    get t() { return state.now; },
    get cam() { return cam; },
    get qs() { return state.qs; },
    cnt,
    hole, // a module that draws the black hole writes the lens's place here
    help: { bank, ahead, reach },
  };

  return {
    out,
    draw,
    reset,
    quiet,
    step,
    force,
    moments,
    state,
    cats: () => state.cats,
    anchorOf: (k) => moment[k],
  };
}
