/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's land layer: the terrain, its shading, and the JS mirror the other layers place by.
// The terrain is one function of the world, `height(x, z)`: eroded noise with derivatives, carved
// by a winding river that may fork, shaped by the world's archetype (canyon, mesas, coast, ...).
// The same function runs here (pure, in doubles: the camera's clearance, where a tree stands, where
// a waterfall falls) and in the vertex stage (`terrainNodes`, in TSL, on nested world-snapped
// grids), so what is placed on the CPU sits on what is drawn. A seed fixes the river, the heights
// and a chain of worlds along the flight; each world is blended into the next over 100 units.
//
//   createTerrain(seed)    -> the mirror: `{ params, entry(m), refAt(z, m?), blendAt(z),
//                          height(x, z, oct = 5), heightWith(ref, x, z, oct), riverX(z),
//                          riverS(z) }`
//   RIPPLE, rippleBand     the kick's light band: its numbers and the JS mirror of its strength
//   SEGMENT, WATER_LEVEL   the distance between two worlds along z, the water's height (0)
//   ARCHETYPES, LANDS      the world tables (the flora and water tables: flora-kinds.js, water-kinds.js)
//   terrainNodes(ctx)      the same function in TSL (`riverX`, `riverS`, `height(oct)`) and its
//                          world uniforms
//   landLayer(ctx)         the layer factory: sets `ctx.terrain = { height, riverX }` and
//                          `ctx.land` (the mirror, the terrain's nodes, `sync(frame)` which
//                          writes the world's uniforms, the rings' placement)

import { hashStr, mulberry, shuffle } from '../rng.js';
import { grooveOf } from '../tsl/post.js';
import { CLASSIC, LAND_ROWS, NEW_SHARE } from './flora-kinds.js';
import { createLandCache, createRelief, headingOf } from './land-cache.js';
import { CELL_CLEAR, cellNodes, cellShapes } from './land-types.js';
import { leadOf } from '../flight-drive.js';
import {
  ARCH_WORDS, FORM_WORDS, LAND_WORDS, MORPH_AMOUNT, MORPH_Q, askedArch, askedLand, askedGround, askedRipple, createMorph, createWall,
} from './land-morph.js';
import { shading } from './sky.js';
import { drawMix, maskNode } from './ground-mix.js';
import { reflectRgb } from '../tsl/cover-blend.js';
import { faceNormal, noiseOf } from '../tsl/lib.js';
import { answerRgb } from '../proto/lights-answer.js';
import { patternShare, placeRings, plays, runs } from '../tsl/pattern.js';
import { afterCompiles } from '../gpu.js';
import { clamp, frac as fr, lerp, sst } from '../num.js';
import { hash2 as latticeHash, noise2 } from '../proto/noise.js';
import { gridOf } from '../shapes.js';

export { latticeHash, noise2 };

/** The water's height: land under it is river bed. */
export const WATER_LEVEL = 0;

/** The groove's light band that runs out from each kick: `height` scales the strength (a kick's brightness), `speed` is
 * how far the front has run (units) per unit of its age, `grow` and `width` give the band's width, `decay` how fast it
 * fades with age, and `fade` is the distances (far, near) over which it fades out toward the horizon. */
export const RIPPLE = Object.freeze({
  height: 0.5, speed: 38, grow: 4.4, width: 1.8, decay: 2.2, fade: Object.freeze([115, 30]),
});

/**
 * The ripple band's strength (the shader's `band`, before the colour) at distance `kd` from the kick's place, `age`
 * seconds after the kick, for a ripple of `strength` (its `rip.w`) and a point `dist` from the camera, with the
 * constants `K` (`RIPPLE` by default; the same function is in the land's fragment stage).
 */
export function rippleBand(kd, age, strength, dist, K = RIPPLE) {
  const x = (kd - age * K.speed) / (age * K.grow + K.width);
  return Math.exp(-x * x) * strength * Math.exp(-age * K.decay) * sst(K.fade[0], K.fade[1], dist);
}

/** The energy the debug word `ripple:<age>` lights the band with, and the band's place (z) and strength it holds: a
 * full kick at that energy, born ahead of the camera at `camZ`. */
export const STILL_ENERGY = 0.5;
export const stillRippleZ = (camZ) => camZ - 16 - 10 * STILL_ENERGY;
export const stillRippleStrength = () => (0.4 + 0.8 * STILL_ENERGY) * RIPPLE.height;

/** The distance between the flips of the world along the flight, units. */
export const SEGMENT = 1800;

/** The half-length of a flip: the old world is blended into the new over twice this. */
const FLIP = 50;

const TAU = Math.PI * 2;

/** The worlds: `a` fork amount, basin width, mesa terraces, islets; `b` canyon steepness, coast
 * side (0 none, else set to -1 or 1 by the seed), plateau lift, fork frequency; `c` rift, spires,
 * cliff steps, forest density; `wf` the chance of a waterfall per cell. */
export const ARCHETYPES = Object.freeze([
  { name: 'valley', a: [0.5, 0, 0, 0.25], b: [0, 0, 0, 0.005], c: [0.3, 0.2, 0.3, 0.85], wf: 0.3 },
  { name: 'canyon', a: [0.3, 0, 0.3, 0], b: [1, 0, 3, 0.004], c: [0.6, 0.5, 0.7, 0.25], wf: 0.8 },
  { name: 'braided delta', a: [1, 0.55, 0, 0.35], b: [0, 0, 0, 0.008], c: [0, 0, 0, 0.6], wf: 0 },
  { name: 'archipelago', a: [0.7, 1.7, 0, 1], b: [0, 0, 0, 0.005], c: [0, 0.6, 0.2, 0.9], wf: 0.2 },
  { name: 'mesas', a: [0.4, 0.35, 1, 0], b: [0.35, 0, 3.5, 0.004], c: [0.3, 0.8, 0.5, 0.2],
    wf: 0.5 },
  { name: 'coast', a: [0.55, 0.5, 0, 0.7], b: [0, 1, 0, 0.005], c: [0.2, 0.4, 0.8, 0.5], wf: 0.5 },
  { name: 'gorge country', a: [0.35, 0, 0, 0.1], b: [0.6, 0, 1.5, 0.004], c: [1, 0.3, 0.6, 0.4],
    wf: 0.9 },
  { name: 'spire forest', a: [0.5, 0.3, 0, 0.3], b: [0.2, 0, 0, 0.005], c: [0.1, 1, 0.1, 1],
    wf: 0.2 },
  { name: 'highland woods', a: [0.45, 0.15, 0, 0.15], b: [0.3, 0, 2, 0.005], c: [0.2, 0.15, 1,
    0.95], wf: 0.6 },
  { name: 'fjord', a: [0.3, 0.2, 0, 0.4], b: [0.9, 1, 0, 0.004], c: [0.8, 0.3, 0.4, 0.55],
    wf: 0.7 },
  // the later rows (ids 10 on, drawn by ARCH_SHARE): the same terms in other proportions
  { name: 'twin rivers', a: [1, 0.25, 0, 0.1], b: [0.25, 0, 0.8, 0.007], c: [0.1, 0.2, 0.3, 0.8],
    wf: 0.4 },
  { name: 'tablelands', a: [0.3, 0.5, 0.8, 0], b: [0.5, 0, 3, 0.004], c: [0.4, 0.3, 0.9, 0.3],
    wf: 0.6 },
  { name: 'lake district', a: [0.6, 1.3, 0, 0.6], b: [0, 0, 0, 0.006], c: [0, 0.1, 0.3, 0.85],
    wf: 0.3 },
  { name: 'badlands', a: [0.3, 0.1, 0.6, 0], b: [0.8, 0, 2.5, 0.004], c: [0.9, 0.6, 0.8, 0.2],
    wf: 0.3 },
  { name: 'sea cliffs', a: [0.3, 0.3, 0, 0.5], b: [0.6, 1, 1.5, 0.004], c: [0.3, 0.2, 1, 0.4],
    wf: 0.8 },
  { name: 'needle range', a: [0.3, 0, 0, 0.05], b: [0.7, 0, 2, 0.005], c: [0.5, 1, 0.5, 0.5],
    wf: 0.7 },
]);

/** The archetypes the bag draws (the first ten); a world takes one of the later rows in place of
 * the bag's pick by this chance (one in sixteen each), from a stream of its own, so every world that
 * keeps its pick is the one the ten drew. */
const ARCH_BAG = 10;
const ARCH_SHARE = (ARCHETYPES.length - ARCH_BAG) / ARCHETYPES.length;

/** The land types, one per world from the seed (the archetype's shape under it): `d` the weights of
 * dunes, ice shelves, floating islands and blocks (read by the height), `m` the weights of the art
 * modes wireframe, contour lines and glyph field (read by the colour), `over` the archetype's
 * numbers it sets (terraces and canyon use the ones the archetypes already have). 0 is the plain
 * archetype. */
export const LANDS = Object.freeze([
  { name: 'plain', word: LAND_WORDS[0], d: [0, 0, 0, 0], m: [0, 0, 0, 0] },
  { name: 'dunes', word: LAND_WORDS[1], d: [1, 0, 0, 0], m: [0, 0, 0, 0] },
  { name: 'terraces', word: LAND_WORDS[2], d: [0, 0, 0, 0], m: [0, 0, 0, 0],
    over: { a2: 1.1, b2: 3.5 } },
  { name: 'canyon', word: LAND_WORDS[3], d: [0, 0, 0, 0], m: [0, 0, 0, 0],
    over: { b0: 1, b2: 3, c0: 0.8, a1: 0 } },
  { name: 'ice shelves', word: LAND_WORDS[4], d: [0, 1, 0, 0], m: [0, 0, 0, 0] },
  { name: 'floating islands', word: LAND_WORDS[5], d: [0, 0, 1, 0], m: [0, 0, 0, 0] },
  { name: 'wireframe', word: LAND_WORDS[6], d: [0, 0, 0, 0], m: [1, 0, 0, 0], mix: 'wire' },
  { name: 'contour lines', word: LAND_WORDS[7], d: [0, 0, 0, 0], m: [0, 1, 0, 0], mix: 'contour' },
  { name: 'blocks', word: LAND_WORDS[8], d: [0, 0, 0, 1], m: [0, 0, 0, 0] },
  { name: 'glyph field', word: LAND_WORDS[9], d: [0, 0, 0, 0], m: [0, 0, 1, 0], mix: 'glyph' },
  // the cell types (land-types.js): `e` = crater, crystal, coral, lava; `f` = salt, city, voxel, ribbon
  { name: 'crater field', word: LAND_WORDS[10], d: [0, 0, 0, 0], m: [0, 0, 0, 0], e: [1, 0, 0, 0] },
  { name: 'crystal', word: LAND_WORDS[11], d: [0, 0, 0, 0], m: [0, 0, 0, 0], e: [0, 1, 0, 0] },
  { name: 'coral', word: LAND_WORDS[12], d: [0, 0, 0, 0], m: [0, 0, 0, 0], e: [0, 0, 1, 0] },
  { name: 'lava fields', word: LAND_WORDS[13], d: [0, 0, 0, 0], m: [0, 0, 0, 0], e: [0, 0, 0, 1] },
  { name: 'salt flats', word: LAND_WORDS[14], d: [0, 0, 0, 0], m: [0, 0, 0, 0], f: [1, 0, 0, 0] },
  { name: 'city grid', word: LAND_WORDS[15], d: [0, 0, 0, 0], m: [0, 0, 0, 0], f: [0, 1, 0, 0] },
  { name: 'voxel', word: LAND_WORDS[16], d: [0, 0, 0, 0], m: [0, 0, 0, 0], f: [0, 0, 1, 0] },
  { name: 'ribbon ridges', word: LAND_WORDS[17], d: [0, 0, 0, 0], m: [0, 0, 0, 0], f: [0, 0, 0, 1] },
]);

/** The ids of the land types a seed draws from: plain three times, so a world is often as the
 * archetype made it. */
const LAND_BAG = Object.freeze([0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

/** The cell types (ids 10 on): a world swaps its pick for one of them by this chance, from a bag
 * and a stream of their own, so every world that keeps its pick is the one the ten types drew. */
const CELL_BAG = Object.freeze([10, 11, 12, 13, 14, 15, 16, 17]);
const CELL_SHARE = 0.38;

/** The id of the land type a `?vg-debug=land:<word>` names, or -1. */
export const landOfWord = (word) => LANDS.findIndex((l) => l.word === word);

/** The archetype's id of a debug word (`arch:<word>`), or -1. */
export const archOfWord = (word) => ARCH_WORDS.indexOf(word);

/** The ground's forms, one per seed (what the river is to the flight): `follow` the river under the flight line
 * (the land as it was), `offset` the river 45 to 100 units to a side of the line, `away` a river that swings 140
 * to 260 units off the line and back, `plains` no river and low open country, `open` no river and rolling country
 * with a dry valley or a ridge under the line, `lake` the river opening into lakes under the line. `share` is the
 * chance of the form (they sum to 1). */
export const FORMS = Object.freeze([
  { name: 'follow', word: FORM_WORDS[0], share: 0.15 },
  { name: 'offset', word: FORM_WORDS[1], share: 0.15 },
  { name: 'away', word: FORM_WORDS[2], share: 0.2 },
  { name: 'plains', word: FORM_WORDS[3], share: 0.15 },
  { name: 'open', word: FORM_WORDS[4], share: 0.2 },
  { name: 'lake', word: FORM_WORDS[5], share: 0.15 },
]);

/** The id of the form a `?vg-debug=ground:<word>` names, or -1. */
export const formOfWord = (word) => FORMS.findIndex((f) => f.word === word);

/** Whether the ground of `seed` has water under its flight line: its form (as the address's `ground:<form>` forces
 * it) is `follow` or `lake`. A dive into the river starts and ends only there. */
export function wetLine(seed) {
  const word = askedGround(globalThis.location?.search);
  const name = formOf(seed, word ? formOfWord(word) : -1).name;
  return name === 'follow' || name === 'lake';
}

/** The form id the sea's seabed takes for `seed` (`force` as `formOf`'s): a river-less form stays, one with a river is plains. */
export const dryForm = (seed, force = -1) => (formOf(seed, force).none ? force : FORMS.findIndex((f) => f.name === 'plains'));

/** The ground forms' numbers: the `away` swing's spatial frequency, the lakes' noise frequency, the half-width,
 * ridge height and floor height of the dry valley or ridge under the flight line, the cut of the relief at
 * `flat` 1, the half-width of the low country along the flight line. */
const AWAY_F = 0.0013;
const LAKE_F = 0.0016;
const GL_W = 30;
/** The probes of the ground level under the flight line, and their spacing. */
const GROUND_PROBES = 9;
const GROUND_STEP = 10;
const GL_RIDGE = 6;
const GL_FLOOR = 1.4;
const FLAT_CUT = 0.95;
const COR_W = 95;
const TAME_CUT = 1;

/** The form of `seed`: its own stream, so no other draw of the seed moves. `{ id, name, off, away, awayPh,
 * flat, lake, gl, none, reach, cor }`: the channel's offset and swing (and the swing's phase), the relief's cut, the lakes'
 * widening, the flight line's feature (-1 a dry valley, 1 a ridge, 0 none) and whether the ground has no river
 * (the ground stands `reach` of the way up the valley wall's rise). `force` is a form's id or -1. */
export function formOf(seed, force = -1) {
  const r = mulberry(hashStr(`rf${seed}`));
  const u = r();
  const side = r() < 0.5 ? -1 : 1;
  const a = r();
  const b = r();
  const c = r();
  let id = 0;
  if (force >= 0) id = force;
  else {
    let acc = 0;
    id = FORMS.length - 1;
    for (let i = 0; i < FORMS.length; i++) {
      acc += FORMS[i].share;
      if (u < acc) { id = i; break; }
    }
  }
  const f = {
    id, name: FORMS[id].name, off: 0, away: 0, awayPh: 0, flat: 0, lake: 0, gl: 0, none: 0, reach: 0, cor: 0,
  };
  const pick = (v) => Math.floor(v * 3) - 1;
  if (f.name === 'offset') {
    f.off = side * (45 + a * 55);
    f.cor = 0.8;
    f.gl = pick(b);
  } else if (f.name === 'away') {
    f.away = side * (140 + a * 120);
    f.awayPh = b * TAU;
    f.cor = 0.8;
    f.gl = pick(c);
  } else if (f.name === 'plains') {
    f.none = 1;
    f.reach = 0.3;
    f.flat = 0.82 + a * 0.1;
  } else if (f.name === 'open') {
    f.none = 1;
    f.reach = 0.5;
    f.flat = 0.35 + a * 0.25;
    f.cor = 0.5;
    f.gl = b < 0.5 ? -1 : 1;
  } else if (f.name === 'lake') {
    f.lake = 7 + a * 7;
  }
  return f;
}

/** The next of `list` from a shuffled bag (`bag` is refilled when empty), never `avoid` right after
 * it. */
function bagNext(bag, list, rng, avoid) {
  if (!bag.length) {
    const a = shuffle(list.slice(), rng);
    if (a[0] === avoid && a.length > 1) a.push(a.shift());
    bag.push(...a);
  }
  return bag.shift();
}

const ZERO4 = Object.freeze([0, 0, 0, 0]);
const indices = (n) => Array.from({ length: n }, (_, i) => i);

const NO_EVENTS = Object.freeze([]);
/** The least share of the ground's rings the drift runs on: on thinner ones a step swaps the ground tile by tile in hops one sees. */
const DRIFT_RINGS = 0.75;

/** The cell of the blocks land (units; not a multiple of a half, which the cache's texel centres and steps land on) and the height a block steps by. */
const BLOCK = 2.37;
const BLOCK_H = 1.2;

/** The float lattice hash of two numbers, in [0, 1): what places a tree in a cell (a hash of the
 * shape a GPU computes without an integer, whose last digits differ from one GPU to the next, so
 * only the CPU reads it). */
export function hash2(x, y) {
  let a = fr(x * 0.1031);
  let b = fr(y * 0.1031);
  const c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d;
  b += d;
  return fr((a + b) * (c + d));
}

/** The river's lateral frequencies. */
const RIVER_F = Object.freeze([0.0105, 0.023, 0.0047]);

/**
 * The terrain of `seed`: its parameters (the river's phases and swing, the noise's scale, relief
 * and the valley's size, the snow line and the seed offset), the chain of worlds, and the
 * functions of (x, z) that read them. `entry(m)` is the m-th world of the chain: entries 0 and 1
 * are one archetype with the coast on a side of its own (a seed's first world flips at z = 0),
 * and from entry 2 on a world follows the one before it, never the same archetype twice. `hash` is
 * the noise's lattice hash: the integer one the GPU reproduces bit for bit, or a stand-in (the node
 * proof hands in the reference terrain's float hash to compare against its heights).
 */
export function createTerrain(seed, {
  hash = latticeHash, lands = true, forceLand = -1, forceForm = -1, forceArch = -1, newTypes = true,
} = {}) {
  const r = mulberry(hashStr(`rv${seed}`));
  const riv = [r() * TAU, r() * TAU, r() * TAU, 16 + r() * 12];
  const ter = [1 / (34 + r() * 10), 24 + r() * 10, 26 + r() * 12, 4.6 + r() * 2];
  const ter2 = [0, 12 + r() * 8, 3 + r() * 40, 0];
  // the ground's form (`lands: false` is the reference terrain: the river under the flight line)
  const form = formOf(seed, lands ? forceForm : 0);
  const params = { riv, rivF: RIVER_F, ter, ter2, form };
  const archBag = [];
  const archIds = indices(ARCH_BAG);
  const floraIds = indices(CLASSIC);
  const first = bagNext(archBag, archIds, r, -1);
  const make = (arch, rng, flora) => {
    const A = ARCHETYPES[arch];
    const b = A.b.slice();
    if (A.b[1]) b[1] = rng() < 0.5 ? -1 : 1;
    return {
      arch, archBase: arch, name: A.name, a: A.a.slice(), b, c: A.c.slice(), wf: A.wf, flora, land: 0,
      landName: LANDS[0].name, d: [0, 0, 0, 0], m: [0, 0, 0, 0], e: [0, 0, 0, 0], f: [0, 0, 0, 0],
      g: [0, 0, 0, 0],
    };
  };
  // the later archetypes: a chance, a row and a coast side drawn in every world from their own
  // stream; `archOf` is the row a world takes (-1: the bag's), `withArch` puts it in an entry
  const archSwap = mulberry(hashStr(`ra${seed}`));
  const archOf = (before) => {
    const take = archSwap();
    const which = archSwap();
    if (lands && forceArch >= 0) return forceArch;
    if (!lands || !newTypes || take >= ARCH_SHARE) return -1;
    const n = ARCHETYPES.length - ARCH_BAG;
    const i = Math.floor(which * n);
    return ARCH_BAG + (ARCH_BAG + i === before ? (i + 1) % n : i);
  };
  const withArch = (e, id) => {
    const side = archSwap() < 0.5 ? -1 : 1;
    if (id < 0) return e;
    const A = ARCHETYPES[id];
    e.arch = id;
    e.name = A.name;
    e.a = A.a.slice();
    e.b = A.b.slice();
    if (A.b[1]) e.b[1] = side;
    e.c = A.c.slice();
    e.wf = A.wf;
    return e;
  };
  // the land type: its own stream and bag, so the archetypes and trees a seed draws stay as they
  // were; `lands: false` is the plain archetype (the reference terrain's)
  const landRng = mulberry(hashStr(`rl${seed}`));
  const landBag = [];
  const cellRng = mulberry(hashStr(`rc${seed}`));
  const cellBag = [];
  // the ground mix of each world's lattice (layers/ground-mix.js), from its own stream so no other draw moves
  const mixRng = mulberry(hashStr(`rg${seed}`));
  let basePrev = -1;
  const landOf = (e, id) => {
    const L = LANDS[id];
    e.land = id;
    e.landName = L.name;
    e.d = L.d.slice();
    e.m = L.m.slice();
    e.g = drawMix(mixRng, L.mix ?? 'wire');
    e.e = (L.e ?? ZERO4).slice();
    e.f = (L.f ?? ZERO4).slice();
    const o = L.over;
    if (o) {
      if (o.a1 !== undefined) e.a[1] = o.a1;
      if (o.a2 !== undefined) e.a[2] = o.a2;
      if (o.b0 !== undefined) e.b[0] = o.b0;
      if (o.b2 !== undefined) e.b[2] = o.b2;
      if (o.c0 !== undefined) e.c[0] = o.c0;
    }
    return e;
  };
  // the later flora rows: a world takes one in place of the bag's pair, from a stream of its own, so
  // the bag's picks (and the plain reference terrain's) stay as they were
  const floraSwap = mulberry(hashStr(`rf${seed}`));
  // (the dry-land rows only: kelp is the water's; never the row the world before took)
  const swapFlora = (base, before = -1) => {
    const take = floraSwap();
    const which = floraSwap();
    if (!lands || take >= NEW_SHARE) return base;
    const i = Math.floor(which * LAND_ROWS.length);
    const row = LAND_ROWS[i];
    return row === before ? LAND_ROWS[(i + 1) % LAND_ROWS.length] : row;
  };
  // the ten types' stream is drawn as it always was (`basePrev` is its own last pick); the cell
  // stream draws a chance and a type in every world, so both stay a function of the seed alone
  const drawLand = (avoid) => {
    if (forceLand >= 0) return forceLand;
    if (!lands) return 0;
    const base = bagNext(landBag, LAND_BAG, landRng, basePrev);
    basePrev = base;
    const swap = cellRng() < CELL_SHARE;
    const cell = bagNext(cellBag, CELL_BAG, cellRng, avoid);
    return newTypes && swap && cell !== avoid ? cell : base;
  };
  // the first two entries draw as the first world does: the side behind, the tree pair, the side
  // ahead; both take the second tree pair of the bag
  const floraBag = [];
  const sideBehind = make(first, r, 0);
  const pair = bagNext(floraBag, floraIds, r, 0);
  const sideAhead = make(first, r, 0);
  sideBehind.floraBase = bagNext(floraBag, floraIds, r, pair);
  sideBehind.flora = swapFlora(sideBehind.floraBase);
  sideAhead.floraBase = sideBehind.floraBase;
  sideAhead.flora = sideBehind.flora;
  const firstArch = archOf(-1);
  withArch(sideBehind, firstArch);
  withArch(sideAhead, firstArch);
  const firstLand = drawLand(-1);
  landOf(sideBehind, firstLand);
  landOf(sideAhead, firstLand);
  const chain = [sideBehind, sideAhead];
  const next = mulberry(hashStr(`rw${seed}`));
  const nextFlora = [];
  const LAP = 256;

  /** World `m` of the chain (it wraps after 256). */
  function entry(m) {
    const k = m < chain.length || m < 2 + LAP ? m : 2 + ((m - 2) % LAP);
    while (chain.length <= k) {
      const prev = chain[chain.length - 1];
      const arch = bagNext(archBag, archIds, next, prev.archBase);
      const base = bagNext(nextFlora, floraIds, next, prev.floraBase);
      const e = make(arch, next, base);
      e.floraBase = base;
      e.flora = swapFlora(base, prev.flora);
      withArch(e, archOf(prev.arch));
      chain.push(landOf(e, drawLand(prev.land)));
    }
    return chain[k];
  }

  /** The blend between world `m` and `m + 1` around z = -m * SEGMENT (the nearest flip to `z`
   * unless `m` is given). */
  function refAt(z, m = Math.max(0, Math.round(-z / SEGMENT))) {
    return { m, arZ: -m * SEGMENT, A: entry(m), B: entry(m + 1) };
  }

  const ar = [0, 0, 0, 0];
  const ar2 = [0, 0, 0, 0];
  const ar3 = [0, 0, 0, 0];
  const ar4 = [0, 0, 0, 0];
  const ar5 = [0, 0, 0, 0];
  const ar6 = [0, 0, 0, 0];
  const ar7 = [0, 0, 0, 0];
  // the drift's knobs (land-morph.js), rounded to 1 / MORPH_Q: the land cache redraws on a change
  const mo = [0, 0, 0, 0];
  const morph = { v: mo, key: 0, n: 0 };
  const nz = [0, 0, 0];
  const lo = [0, 0, 0];
  const cellNoise = (px, py) => noise2(px, py, lo, hash);

  function blend(ref, z) {
    const w = sst(ref.arZ + FLIP, ref.arZ - FLIP, z);
    for (let i = 0; i < 4; i++) {
      ar[i] = lerp(ref.A.a[i], ref.B.a[i], w);
      ar2[i] = lerp(ref.A.b[i], ref.B.b[i], w);
      ar3[i] = lerp(ref.A.c[i], ref.B.c[i], w);
      ar4[i] = lerp(ref.A.d[i], ref.B.d[i], w);
      ar5[i] = lerp(ref.A.m[i], ref.B.m[i], w);
      ar6[i] = lerp(ref.A.e[i], ref.B.e[i], w);
      ar7[i] = lerp(ref.A.f[i], ref.B.f[i], w);
    }
  }

  /** The flight line over the ground: the river's winding before the form moves the channel off it. */
  const groundXAt = (z) => riv[3] * (
    Math.sin(z * RIVER_F[0] + riv[0]) + 0.5 * Math.sin(z * RIVER_F[1] + riv[1])
    + 0.25 * Math.sin(z * RIVER_F[2] + riv[2])
  );
  /** The channel's x: the flight line, moved by the form's offset and swing. */
  const riverXAt = (z) => groundXAt(z) + form.off + form.away * Math.sin(z * AWAY_F + form.awayPh);
  /** How far the lakes widen the channel at `z` (0 outside a lake). */
  const lakeAt = (z, sz) => (form.lake > 0
    ? form.lake * sst(0.52, 0.64, noise2(z * LAKE_F, sz * 2.3 + 9, lo, hash)) : 0);

  /** The ground level the flight line runs over at `z`: the mean of the ground (never below the water) under the
   * line over the stretch ahead, so the camera's look can be measured from it. 0 where the river is under the line. */
  const groundYAt = (z) => {
    if (!form.none && !form.off && !form.away && !form.gl) return 0;
    let sum = 0;
    for (let i = 0; i < GROUND_PROBES; i++) {
      const zz = z - i * GROUND_STEP;
      sum += Math.max(heightWith(refAt(zz), groundXAt(zz), zz, 3), 0);
    }
    return sum / GROUND_PROBES;
  };

  /** The half-separation of the fork's two channels at `z` (0 where the river is one). */
  function riverSAt(ref, z) {
    blend(ref, z);
    return ar[0] * ter[3] * 3.4 * sst(0.36, 0.68, noise2(z * ar2[3], ter2[2] * 1.7 + 3, lo, hash))
      * (1 - form.none);
  }

  /** The terrain's height at (x, z) in `ref`'s blend with `oct` octaves of noise. */
  function heightWith(ref, x, z, oct) {
    const sz = ter2[2];
    const c = riverXAt(z);
    const s = riverSAt(ref, z);
    const dx = x - c;
    const dr0 = Math.min(Math.abs(dx - s), Math.abs(dx + s));
    const isl = sst(s - 0.5 * ter[3], s - 1.5 * ter[3], Math.abs(dx))
      * sst(ter[3] * 1.1, ter[3] * 2.2, s);
    const reg = 0.65 + 0.6 * noise2(z * 0.0023, sz, lo, hash);
    const amp = ter[1] * reg * (1 + 0.8 * ar2[0]) * (1 - FLAT_CUT * form.flat);
    const bw = ter[3] * (1 + ar[1] * 3) * (1 + lakeAt(z, sz));
    // blocks: the noise is read at the centre of a cell, so the ground steps in squares
    const qx = ar4[3] > 0.01 ? lerp(x, (Math.floor(x / BLOCK) + 0.5) * BLOCK, ar4[3]) : x;
    const qz = ar4[3] > 0.01 ? lerp(z, (Math.floor(z / BLOCK) + 0.5) * BLOCK, ar4[3]) : z;
    let px = qx * ter[0] + sz;
    let py = qz * ter[0] + sz;
    let a = 0;
    let b = 1;
    let ddx = 0;
    let ddy = 0;
    for (let i = 0; i < oct; i++) {
      const n = noise2(px, py, nz, hash);
      ddx += nz[1];
      ddy += nz[2];
      a += (b * n) / (1 + ddx * ddx + ddy * ddy);
      b *= 0.5;
      const nx = 1.6 * px + 1.2 * py;
      py = -1.2 * px + 1.6 * py;
      px = nx;
    }
    const m = a * 0.62;
    const wallTo = Math.max(ter[2] * reg * (1 + ar[1] * 1.5),
      form.lake > 0 ? bw * 0.9 + ter[2] * reg * 0.5 : 0);
    // no river: the ground stands at a fixed place on the valley wall's rise instead of at a distance from the channel
    const dr = lerp(dr0, bw * 0.9 + (wallTo - bw * 0.9) * form.reach, form.none);
    const bank = sst(bw * 0.75, bw * 1.35, dr);
    let wall = Math.pow(sst(bw * 0.9, wallTo, dr), lerp(1, 0.5, ar2[0]))
      * (1 - 0.62 * isl);
    // the flight line's own low country, where the river is not under it
    let tame = form.none;
    if (form.cor > 0) {
      const cu = form.cor * sst(COR_W, 0, Math.abs(x - groundXAt(z)));
      wall *= 1 - cu;
      tame = Math.max(tame, cu);
    }
    const mm = m - 0.2;
    const base = -1.5 + 2 * bank + amp * 0.35 * Math.pow(wall, 1.5) + ar2[2] * 8 * wall;
    const il = ar[3] * Math.max(noise2(x * 0.045 + sz + 5, z * 0.045 + sz + 5, lo, hash) - 0.52, 0)
      * 30 * (1 - wall * 0.7);
    let h = base + amp * 0.5 * (mm + Math.sqrt(mm * mm + 0.003)) * 1.25 * wall
      + il * (0.8 + 0.4 * m);
    // the low country has gentler steps and rifts (a stair of mesas under the flight line is not open country)
    const terrace = ar[2] * (1 - TAME_CUT * tame);
    if (terrace > 0.01 && h > 1) {
      const hs = h / 6;
      h = lerp(h, 6 * (Math.floor(hs) + sst(0.55, 1, hs - Math.floor(hs))), terrace);
    }
    if (Math.abs(ar2[1]) > 0.01) {
      h = lerp(h, -2 + il * 1.2, sst(bw * 1.5, bw * 6, dx * Math.sign(ar2[1])) * Math.abs(ar2[1]));
    }
    if (ar3[2] > 0.01) {
      h += sst(0.47, 0.53, noise2(x * 0.011 + sz + 21, z * 0.011 + sz + 21, lo,
        hash)) * ar3[2] * 7 * wall;
    }
    if (ar3[0] > 0.01) {
      const rv = Math.abs(noise2(x * 0.0045 + z * 0.0012 + sz * 0.7 + 40,
        z * 0.0062 + sz * 0.7 + 40, lo, hash)
        - 0.5);
      const rk = ar3[0] * sst(0.05, 0.022, rv) * sst(0.15, 0.6, wall) * (1 - TAME_CUT * tame);
      h = lerp(h, -3.5 + rv * 20, rk);
    }
    if (form.gl !== 0) {
      const u = sst(GL_W, 0, Math.abs(x - groundXAt(z))) * bank;
      h = form.gl > 0 ? h + GL_RIDGE * u : lerp(h, GL_FLOOR + 0.5 * m, u);
    }
    return shaped(h, x, z, x - groundXAt(z), wall, sz);
  }

  /** The land type's shapes and the drift on `h`: dunes, ice shelves, floating islands, blocks, the
   * cell types (`dg` the distance from the flight line), then the morph's ridges, flood and terrace
   * steps. Each is skipped at a weight of zero (the GPU's twin skips it too). */
  function shaped(hIn, x, z, dg, wall, sz) {
    let h = hIn;
    if (ar4[0] > 0.01) {
      const u = (x * 0.55 + z * 0.3) * 0.045
        + 2.2 * noise2(x * 0.007 + sz + 60, z * 0.007 + sz + 60, lo, hash);
      const t = TAU * u;
      const dune = Math.pow(0.5 + 0.5 * Math.sin(t + 0.9 * Math.sin(t)), 1.6);
      const crest = 7 * (0.6 + 0.8 * noise2(x * 0.004 + sz + 80, z * 0.004 + sz + 80, lo, hash));
      h = lerp(h, 1.2 + crest * dune, ar4[0] * wall);
    }
    if (ar4[1] > 0.01) {
      const g = noise2(x * 0.0055 + sz + 90, z * 0.0055 + sz + 90, lo, hash) * 4.2;
      const shelf = 2.5 + 3.5 * (Math.floor(g) + sst(0.88, 1, g - Math.floor(g)));
      const rv = Math.abs(noise2(x * 0.03 + sz + 95, z * 0.03 + sz + 95, lo, hash) - 0.5);
      h = lerp(h, shelf - 5 * sst(0.03, 0.01, rv), ar4[1] * wall);
    }
    if (ar4[2] > 0.01) {
      const q = noise2(x * 0.009 + sz + 110, z * 0.009 + sz + 110, lo, hash);
      const mask = sst(0.535, 0.55, q);
      const top = 20 + 8 * noise2(x * 0.02 + sz + 130, z * 0.02 + sz + 130, lo, hash);
      h = lerp(h, -3 + (top + 3) * mask, ar4[2] * wall);
    }
    if (ar4[3] > 0.01) h = lerp(h, Math.floor(h / BLOCK_H) * BLOCK_H, ar4[3]);
    h = cellShapes(h, x, z, dg, wall, sz, ar6, ar7, hash, cellNoise);
    if (mo[0] > 0) {
      const rn = Math.abs(noise2(x * 0.01 + mo[3] * 0.1 + sz + 140, z * 0.01 + mo[3] * 0.04 + sz + 150,
        lo, hash) - 0.5);
      h += mo[0] * MORPH_AMOUNT.ridge * sst(0.14, 0, rn) * wall;
    }
    if (mo[1] > 0) h -= mo[1] * MORPH_AMOUNT.flood * sst(9, 1.5, h);
    if (mo[2] > 0 && h >= 1) {
      const hs = h / 6;
      h = lerp(h, 6 * (Math.floor(hs) + sst(0.55, 1, hs - Math.floor(hs))), mo[2]);
    }
    return h;
  }

  /** The world around `z` as the blend of its two neighbours: the blend `w` (0 the world behind, 1
   * the one ahead), the two entries and the blended forest and spire numbers `c`. */
  function blendAt(z) {
    const ref = refAt(z);
    blend(ref, z);
    return {
      ref, w: sst(ref.arZ + FLIP, ref.arZ - FLIP, z), A: ref.A, B: ref.B, c: ar3.slice(),
    };
  }

  return {
    seed,
    /** The chain's key: the seed and the options that change its worlds or its ground form (the land
     * cache's tiles are a function of it). */
    key: `${seed}/${forceLand}/${forceForm}/${forceArch}/${+lands}/${+newTypes}`,
    params,
    entry,
    refAt,
    blendAt,
    morph,
    /** Set the drift's knobs (the four of land-morph.js): each rounded to 1 / MORPH_Q, `morph.key`
     * a number that changes with them (the land cache redraws on it). */
    setMorph(v) {
      let key = 0;
      for (let i = 0; i < 4; i++) {
        const q = Math.round(clamp(v[i]) * MORPH_Q);
        mo[i] = q / MORPH_Q;
        key = key * (MORPH_Q + 1) + q;
      }
      if (key !== morph.key) morph.n++;
      morph.key = key;
    },
    heightWith,
    riverX: riverXAt,
    lakeAt: (z) => lakeAt(z, ter2[2]),
    /** The flight line over the ground (the camera's, unless a world has its own) and its lift. */
    groundX: groundXAt,
    groundY: groundYAt,
    flightX: groundXAt,
    flightY: () => 0,
    riverS: (z) => riverSAt(refAt(z), z),
    /** The height at (x, z) with `oct` octaves of noise (the seam's five by default). */
    height: (x, z, oct = 5) => heightWith(refAt(z), x, z, oct),
  };
}

/** The terrain's nested grids, nearest first: cells across, spacing, octaves of noise. Each is
 * cut away where the finer one lies; spacing times cells over two is how far it reaches. */
const RINGS = Object.freeze([
  { n: 360, sp: 0.4, oct: 7 }, { n: 300, sp: 1.2, oct: 6 }, { n: 210, sp: 4, oct: 5 },
]);

/** The most octaves a fragment may take at the ring share `share` (8, 8, 7, 6), and how much of
 * the detail normals it keeps (1, .7, .45, 0): the fragment's cost follows the budget's step. */
export const fragmentSteps = (share) => ({
  top: share >= 0.75 ? 8 : share >= 0.55 ? 7 : 6,
  det: share >= 1 ? 1 : share >= 0.75 ? 0.7 : share >= 0.55 ? 0.45 : 0,
});

/** The octaves a fragment `dist` from the camera takes: `top` near, one fewer per doubling of
 * (1 + .02 dist), never under 3. It reads the distance only, so a ring's edge is no seam. */
export const fragmentOct = (top, dist) => clamp(
  top - Math.floor(Math.log2(1 + 0.02 * dist)), 3, top,
);

/** The step of the fragment's normal samples at `dist` from the camera and depth `z`: it widens
 * with the distance and never falls under 16 ulps of a float at `z` (the flight does not rebase
 * z, so far out a fixed step would quantise to noise). */
export const fragmentStep = (dist, z) => Math.max(0.04 + 0.003 * dist, Math.abs(z) * 2e-6);

/** The fragment's terrain normal from three samples of `terrain` (the mirror) at (x, z) seen from
 * `dist` away, as the shader takes it, without the detail normals. */
export function fragmentNormal(terrain, x, z, dist, top) {
  const oct = fragmentOct(top, dist);
  const e = fragmentStep(dist, z);
  const h = terrain.height(x, z, oct);
  const nx = h - terrain.height(x + e, z, oct);
  const nz = h - terrain.height(x, z + e, oct);
  const len = Math.hypot(nx, e, nz);
  return [nx / len, e / len, nz / len];
}

/** A square grid of `n` cells of `sp` units, centred on the origin, in the xz plane. Its rows nearest the camera are drawn first (it looks toward -z, the
 * rows' high end), so the depth test turns away the land behind a near bank before its fragments run. */
function gridGeometry(T, n, sp) {
  const at = Array.from({ length: n + 1 }, (_, i) => (i - n / 2) * sp);
  return gridOf(T, at, at, { lies: true, back: true });
}

/**
 * The terrain in TSL: the world's uniforms (`W`, written each frame from the camera's world) and
 * the functions of (x, z) the mirror has, so a vertex and the CPU agree: `riverX`, `riverS`,
 * `height(oct)` (a function of two float nodes); `forWorld(W)` gives the same functions on another
 * world's numbers (the cache draws a tile in the world nearest it).
 */
export function terrainNodes(ctx) {
  if (ctx.land?.nodes) return ctx.land.nodes;
  const { T, S } = ctx;
  const sh = shading(ctx);
  const { sst } = sh;
  const { Fn, float, uniform } = S;
  const word = (n) => S.uint(n);
  /** `latticeHash` in TSL: the same 32-bit integer arithmetic, so the same bits. */
  const lattice = Fn(([ix, iy]) => {
    const mixed = S.uint(S.int(ix)).mul(word(0x1f3d5b79))
      .add(S.uint(S.int(iy)).mul(word(0x2a6e4c0b))).add(word(0x6b43a9b5)).toVar();
    mixed.assign(mixed.bitXor(mixed.shiftRight(word(15))));
    mixed.assign(mixed.mul(word(0x2c1b3c6d)));
    mixed.assign(mixed.bitXor(mixed.shiftRight(word(12))));
    mixed.assign(mixed.mul(word(0x297a2d39)));
    mixed.assign(mixed.bitXor(mixed.shiftRight(word(15))));
    return float(mixed.shiftRight(word(8))).div(16777216);
  });
  const nd2 = noiseOf(S, lattice);
  const v4 = () => uniform(new T.Vector4());
  const W = {
    riv: v4(), ter: v4(), ter2: v4(), arA: v4(), arB: v4(), ar2A: v4(), ar2B: v4(), ar3A: v4(),
    ar3B: v4(), ar4A: v4(), ar4B: v4(), ar5A: v4(), ar5B: v4(), mo: v4(), arZ: uniform(0),
    fm: v4(), fm2: v4(), fm3: v4(),
    ar6A: v4(), ar6B: v4(), ar7A: v4(), ar7B: v4(),
    gmA: v4(), gmB: v4(),
  };
  const nodes = { W, lattice, nd2, forWorld: (world) => terrainFns(world, {
    S, sst, nd2, lattice,
  }) };
  Object.assign(nodes, nodes.forWorld(W));
  return nodes;
}

/** The terrain's functions of (x, z) on the world `W` (its numbers as nodes: the camera's
 * uniforms, or a tile's world picked per texel): `riverX`, `riverS`, `blend`, `zTerms`,
 * `heightFrom`, `height(oct)`. */
function terrainFns(W, {
  S, sst, nd2, lattice,
}) {
  const {
    Fn, If, float, vec2, mix, sin, abs, max, min, sign, step, floor, fract, pow, sqrt, select,
  } = S;
  const groundX = (z) => W.riv.w.mul(
    sin(z.mul(RIVER_F[0]).add(W.riv.x))
      .add(sin(z.mul(RIVER_F[1]).add(W.riv.y)).mul(0.5))
      .add(sin(z.mul(RIVER_F[2]).add(W.riv.z)).mul(0.25)),
  );
  /** The channel's offset from the flight line at `z` (the form's offset and swing). */
  const riverOff = (z) => W.fm.x.add(W.fm.y.mul(sin(z.mul(AWAY_F).add(W.fm2.x))));
  const riverX = (z) => groundX(z).add(riverOff(z));
  /** The world's blend at `z`: `{ ar, ar2, ar3 }` as vec4 nodes. */
  const blend = (z) => {
    const w = sst(W.arZ.add(FLIP), W.arZ.sub(FLIP), z);
    return {
      ar: mix(W.arA, W.arB, w), ar2: mix(W.ar2A, W.ar2B, w), ar3: mix(W.ar3A, W.ar3B, w),
      ar4: mix(W.ar4A, W.ar4B, w), ar5: mix(W.ar5A, W.ar5B, w),
      ar6: mix(W.ar6A, W.ar6B, w), ar7: mix(W.ar7A, W.ar7B, w),
    };
  };
  const riverSIn = (ar, ar2, z) => ar.x.mul(W.ter.w).mul(3.4)
    .mul(sst(0.36, 0.68, nd2(vec2(z.mul(ar2.w), W.ter2.z.mul(1.7).add(3))).x))
    .mul(float(1).sub(W.fm2.z));
  const riverS = (z) => {
    const { ar, ar2 } = blend(z);
    return riverSIn(ar, ar2, z);
  };
  /** What the height reads of `z` alone: the blended world, the river's place and width, the
   * regional scale. A fragment's three samples share the one of their `z` (the step in x). */
  const zTerms = (z) => {
    const b = blend(z);
    const ar = b.ar.toVar();
    const ar2 = b.ar2.toVar();
    const ar3 = b.ar3.toVar();
    const ar4 = b.ar4.toVar();
    const ar6 = b.ar6.toVar();
    const ar7 = b.ar7.toVar();
    const g0 = groundX(z).toVar();
    const c = g0.add(W.fm.x).add(W.fm.y.mul(sin(z.mul(AWAY_F).add(W.fm2.x)))).toVar();
    const s = riverSIn(ar, ar2, z).toVar();
    const reg = nd2(vec2(z.mul(0.0023), W.ter2.z)).x.mul(0.6).add(0.65).toVar();
    const amp = W.ter.y.mul(reg).mul(ar2.x.mul(0.8).add(1)).mul(float(1).sub(W.fm.z.mul(FLAT_CUT))).toVar();
    // the lakes widen the channel, the wall's foot moves out with it
    const lk = float(0).toVar();
    If(W.fm.w.greaterThan(0), () => {
      lk.assign(W.fm.w.mul(sst(0.52, 0.64, nd2(vec2(z.mul(LAKE_F), W.ter2.z.mul(2.3).add(9))).x)));
    });
    const bw = W.ter.w.mul(ar.y.mul(3).add(1)).mul(lk.add(1)).toVar();
    const wallTo = max(W.ter.z.mul(reg).mul(ar.y.mul(1.5).add(1)),
      bw.mul(0.9).add(W.ter.z.mul(reg).mul(0.5)).mul(step(0.0001, W.fm.w))).toVar();
    return {
      ar, ar2, ar3, ar4, ar6, ar7, mo: W.mo, c, s, reg, amp, bw, wallTo, g0,
    };
  };
  const cellTypes = cellNodes(S, { nd2, lattice });
  /** The height at (x, z) given the terms of z: `top` octaves of noise, or (with `oct` a float
   * node) the first `oct` of them, the rest skipped, so a far pixel pays for fewer. `cells` false
   * leaves the cell types' block out of the graph (a height that only needs the relief). */
  const heightFrom = (x, z, zt, top, oct = null, cells = true) => {
    const sz = W.ter2.z;
    const {
      ar, ar2, ar3, ar4, ar6, ar7, mo, c, s, reg, amp, bw, wallTo, g0,
    } = zt;
    const dx = x.sub(c).toVar();
    const dr0 = min(abs(dx.sub(s)), abs(dx.add(s)));
    // no river: the ground stands at a fixed place on the wall's rise
    const dr = mix(dr0, bw.mul(0.9).add(wallTo.sub(bw.mul(0.9)).mul(W.fm2.w)), W.fm2.z).toVar();
    const isl = sst(s.sub(W.ter.w.mul(0.5)), s.sub(W.ter.w.mul(1.5)), abs(dx))
      .mul(sst(W.ter.w.mul(1.1), W.ter.w.mul(2.2), s));
    // blocks: the noise is read at the centre of a cell, so the ground steps in squares
    const qx = mix(x, floor(x.div(BLOCK)).add(0.5).mul(BLOCK), ar4.w);
    const qz = mix(z, floor(z.div(BLOCK)).add(0.5).mul(BLOCK), ar4.w);
    const p = vec2(qx.mul(W.ter.x).add(sz), qz.mul(W.ter.x).add(sz)).toVar();
    const a = float(0).toVar();
    const d = vec2(0, 0).toVar();
    for (let i = 0; i < top; i++) {
      const b = 0.5 ** i;
      const octave = () => {
        const n = nd2(p).toVar();
        d.addAssign(n.yz);
        a.addAssign(n.x.mul(b).div(d.dot(d).add(1)));
        p.assign(vec2(p.x.mul(1.6).add(p.y.mul(1.2)), p.x.mul(-1.2).add(p.y.mul(1.6))));
      };
      if (oct) If(oct.greaterThan(i), octave);
      else octave();
    }
    const m = a.mul(0.62).toVar();
    const bank = sst(bw.mul(0.75), bw.mul(1.35), dr);
    const wall = pow(
      sst(bw.mul(0.9), wallTo, dr),
      mix(float(1), float(0.5), ar2.x),
    ).mul(float(1).sub(isl.mul(0.62))).toVar();
    // the flight line's own low country, where the river is not under it
    const tame = W.fm2.z.toVar();
    If(W.fm3.x.greaterThan(0), () => {
      const cu = W.fm3.x.mul(sst(COR_W, 0, abs(x.sub(g0))));
      wall.mulAssign(float(1).sub(cu));
      tame.assign(max(tame, cu));
    });
    const mm = m.sub(0.2);
    const base = float(-1.5).add(bank.mul(2))
      .add(amp.mul(0.35).mul(pow(wall, 1.5))).add(ar2.z.mul(8).mul(wall));
    // the world's features that are not there (a weight of zero) cost no noise sample
    const il = float(0).toVar();
    If(ar.w.notEqual(0), () => {
      il.assign(ar.w
        .mul(max(nd2(vec2(x.mul(0.045).add(sz).add(5), z.mul(0.045).add(sz).add(5))).x.sub(0.52),
          0))
        .mul(30).mul(float(1).sub(wall.mul(0.7))));
    });
    const h = base.add(amp.mul(0.5).mul(mm.add(sqrt(mm.mul(mm).add(0.003)))).mul(1.25).mul(wall))
      .add(il.mul(m.mul(0.4).add(0.8))).toVar();
    // mesa terraces
    const hs = h.div(6);
    const terraced = float(6).mul(floor(hs).add(sst(0.55, 1, fract(hs))));
    const terrace = ar.z.mul(float(1).sub(tame.mul(TAME_CUT)));
    h.assign(mix(h, terraced, terrace.mul(step(0.01, terrace)).mul(step(1, h))));
    // the coast: land falls to a sea on one side
    const coast = sst(bw.mul(1.5), bw.mul(6), dx.mul(sign(ar2.y))).mul(abs(ar2.y))
      .mul(step(0.01, abs(ar2.y)));
    h.assign(mix(h, il.mul(1.2).sub(2), coast));
    // cliff steps
    If(ar3.z.greaterThanEqual(0.01), () => {
      h.addAssign(sst(0.47, 0.53, nd2(vec2(x.mul(0.011).add(sz).add(21),
        z.mul(0.011).add(sz).add(21)))
        .x).mul(ar3.z).mul(7).mul(wall));
    });
    // the rift
    If(ar3.x.greaterThanEqual(0.01), () => {
      const rv = abs(nd2(vec2(
        x.mul(0.0045).add(z.mul(0.0012)).add(sz.mul(0.7)).add(40),
        z.mul(0.0062).add(sz.mul(0.7)).add(40),
      )).x.sub(0.5));
      const rk = ar3.x.mul(sst(0.05, 0.022, rv)).mul(sst(0.15, 0.6, wall)).mul(float(1).sub(tame.mul(TAME_CUT)));
      h.assign(mix(h, rv.mul(20).sub(3.5), rk));
    });
    // the flight line's dry valley or ridge
    If(W.fm2.y.notEqual(0), () => {
      const gu = sst(GL_W, 0, abs(x.sub(g0))).mul(bank);
      h.assign(select(W.fm2.y.greaterThan(0), h.add(gu.mul(GL_RIDGE)),
        mix(h, m.mul(0.5).add(GL_FLOOR), gu)));
    });
    // the land type's shapes, then the drift's (the mirror's `shaped`)
    const at = (sx, sy, ox, oy) => nd2(vec2(sx.mul(ox[0]).add(sz).add(ox[1]), sy.mul(oy[0])
      .add(sz).add(oy[1]))).x;
    If(ar4.x.greaterThan(0.01), () => {
      const u = x.mul(0.55).add(z.mul(0.3)).mul(0.045)
        .add(at(x, z, [0.007, 60], [0.007, 60]).mul(2.2));
      const t = u.mul(TAU);
      const dune = pow(sin(t.add(sin(t).mul(0.9))).mul(0.5).add(0.5), 1.6);
      const crest = at(x, z, [0.004, 80], [0.004, 80]).mul(0.8).add(0.6).mul(7);
      h.assign(mix(h, crest.mul(dune).add(1.2), ar4.x.mul(wall)));
    });
    If(ar4.y.greaterThan(0.01), () => {
      const g = at(x, z, [0.0055, 90], [0.0055, 90]).mul(4.2);
      const shelf = floor(g).add(sst(0.88, 1, fract(g))).mul(3.5).add(2.5);
      const rv = abs(at(x, z, [0.03, 95], [0.03, 95]).sub(0.5));
      h.assign(mix(h, shelf.sub(sst(0.03, 0.01, rv).mul(5)), ar4.y.mul(wall)));
    });
    If(ar4.z.greaterThan(0.01), () => {
      const mask = sst(0.535, 0.55, at(x, z, [0.009, 110], [0.009, 110]));
      const top = at(x, z, [0.02, 130], [0.02, 130]).mul(8).add(20);
      h.assign(mix(h, top.add(3).mul(mask).sub(3), ar4.z.mul(wall)));
    });
    If(ar4.w.greaterThan(0.01), () => {
      h.assign(mix(h, floor(h.div(BLOCK_H)).mul(BLOCK_H), ar4.w));
    });
    // the cell types (land-types.js), one gated block
    if (cells) {
      If(ar6.x.add(ar6.y).add(ar6.z).add(ar6.w).add(ar7.x).add(ar7.y).add(ar7.z).add(ar7.w)
        .greaterThan(0.01), () => cellTypes(h, x, z, x.sub(g0), wall, sz, ar6, ar7));
    }
    If(mo.x.greaterThan(0), () => {
      const rn = abs(nd2(vec2(
        x.mul(0.01).add(mo.w.mul(0.1)).add(sz).add(140),
        z.mul(0.01).add(mo.w.mul(0.04)).add(sz).add(150),
      )).x.sub(0.5));
      h.addAssign(mo.x.mul(MORPH_AMOUNT.ridge).mul(sst(0.14, 0, rn)).mul(wall));
    });
    If(mo.y.greaterThan(0), () => {
      h.subAssign(mo.y.mul(MORPH_AMOUNT.flood).mul(sst(9, 1.5, h)));
    });
    If(mo.z.greaterThan(0), () => {
      const hs2 = h.div(6);
      const stepped = floor(hs2).add(sst(0.55, 1, fract(hs2))).mul(6);
      h.assign(mix(h, stepped, mo.z.mul(step(1, h))));
    });
    return h;
  };
  const heights = new Map();
  /** The terrain's height as a function `(x, z) => node` with `oct` octaves of noise (`cells`
   * false: without the cell types, see heightFrom). */
  const height = (oct, { cells = true } = {}) => {
    const key = `${oct}${cells ? '' : ' relief'}`;
    if (heights.has(key)) return heights.get(key);
    const fn = Fn(([x, z]) => heightFrom(x, z, zTerms(z), oct, null, cells));
    heights.set(key, fn);
    return fn;
  };
  return {
    riverX, groundX, riverOff, riverS, blend, height, heightFrom, zTerms,
  };
}

/** The numbers of `terrain`'s world around depth `z`, written to the uniforms of `W`. */
function writeWorld(W, terrain, z) {
  const ref = terrain.refAt(z);
  const { params } = terrain;
  W.riv.value.set(...params.riv);
  W.ter.value.set(...params.ter);
  W.ter2.value.set(...params.ter2);
  W.arA.value.set(...ref.A.a);
  W.arB.value.set(...ref.B.a);
  W.ar2A.value.set(...ref.A.b);
  W.ar2B.value.set(...ref.B.b);
  W.ar3A.value.set(...ref.A.c);
  W.ar3B.value.set(...ref.B.c);
  W.ar4A.value.set(...ref.A.d);
  W.ar4B.value.set(...ref.B.d);
  W.ar5A.value.set(...ref.A.m);
  W.ar5B.value.set(...ref.B.m);
  W.ar6A.value.set(...ref.A.e);
  W.ar6B.value.set(...ref.B.e);
  W.ar7A.value.set(...ref.A.f);
  W.ar7B.value.set(...ref.B.f);
  W.gmA.value.set(...ref.A.g);
  W.gmB.value.set(...ref.B.g);
  W.mo.value.set(...terrain.morph.v);
  const { form } = params;
  W.fm.value.set(form.off, form.away, form.flat, form.lake);
  W.fm2.value.set(form.awayPh, form.gl, form.none, form.reach);
  W.fm3.value.set(form.cor, 0, 0, 0);
  W.arZ.value = ref.arZ;
  return ref;
}

/** The world's land hooks of a context (the identity where there is no world: a layer built alone). */
const NO_HOOKS = Object.freeze({ vertex: (node) => node, colour: (node) => node });
const hooksOf = (ctx) => ctx.world ?? NO_HOOKS;

/** The factory of the layer. */
export const landLayer = (ctx) => {
  const { T, S } = ctx;
  const sh = shading(ctx);
  const nodes = terrainNodes(ctx);
  const { W } = nodes;
  const {
    Fn, vec2, vec3, max, normalize, uniform, varying, positionLocal, positionGeometry,
  } = S;
  let terrain = createTerrain(0);
  const facing = { x: 0, z: -1 };
  // the drift of the height field and the hue of the walls, per song (land-morph.js)
  const asked = {
    ...askedLand(globalThis.location?.search), form: askedGround(globalThis.location?.search),
    arch: askedArch(globalThis.location?.search),
    ripple: askedRipple(globalThis.location?.search),
  };
  /** The seed's terrain with the page's asked land, form and arch. */
  const terrainOf = (seed, dry = false) => createTerrain(seed, {
    forceLand: asked.land ? landOfWord(asked.land) : -1,
    forceForm: dry ? dryForm(seed, asked.form ? formOfWord(asked.form) : -1) : asked.form ? formOfWord(asked.form) : -1,
    forceArch: asked.arch ? archOfWord(asked.arch) : -1,
  });
  // the terrain made ahead for the next world's seed (its cache set fills from it), until `build` takes it
  let early = null;
  // the terrain of a next world that was asked for before one was made ahead with its materials; whoever makes that world's takes this one
  let asking = null;
  const nextTerrain = (seed, dry) => (!dry && asking?.seed === seed ? asking.terrain : terrainOf(seed, dry));
  const momentIn = { section: null, events: [], calm: false, settled: true };
  let drive = createMorph(0);
  let wall = createWall(0);
  let wallSection = null;
  let wallEase = wall.t;
  let lastTime = null;
  const wallC = (ctx.lib?.waveColour?.(new T.Color()) ?? uniform(new T.Color()));
  // the terrain's height, normal and material noise, drawn into textures as the flight reaches them
  const cache = createLandCache(ctx, nodes, sh, (t, z) => writeWorld(W, t, z));
  // the smooth relief under it at the rings' corners, kept too (null, and worked out at each corner, where no float texture can be drawn into)
  const relief = cache.packed ? null : createRelief(ctx, nodes, RINGS.length);
  // the seam the other layers place by: it delegates, so it survives a reseed
  const seam = {
    height: (x, z, oct) => terrain.height(x, z, oct),
    // the settled ground (a world that eases the ground sets it): what the beacons rank their places by
    rankHeight: (x, z, oct) => (terrain.rankHeight ?? terrain.height)(x, z, oct),
    riverX: (z) => terrain.riverX(z),
    // the camera's flight line: the ground's (a world may replace it: worlds/index.js)
    flightX: (z) => terrain.groundX(z),
    flightY: () => 0,
    groundY: (z) => terrain.groundY(z),
    ground: { flightX: (z) => terrain.groundX(z), flightY: () => 0, groundY: (z) => terrain.groundY(z) },
  };
  ctx.terrain = seam;
  ctx.land = {
    nodes,
    get mirror() { return terrain; },
    /** The terrain of the next world, of the seed `seed`, which its `build` will take. */
    coming(seed) {
      if (early?.seed === seed) return early.terrain;
      if (asking?.seed !== seed) asking = { seed, terrain: terrainOf(seed) };
      return asking.terrain;
    },
    /** For the checks: the groove's light uniforms (`rip` is the kick's ripple, x, z, age, strength) and the step
     * that sets them from a frame. */
    get groove() { return groove; },
    light: (frame) => lightFromGroove(frame),
    /** For the checks: `{ top, det }` held in place of the budget's fragment step (null: the
     * budget's), so a check can thin the rings and keep the shading's octaves. */
    pin: null,
    get world() { return terrain.refAt(0); },
    /** For the checks: draw `next` (a createTerrain, with its own land types and drift) in place of
     * the seed's. A `build` takes the seed's again. */
    use(next) {
      terrain = next;
      ctx.terrain = seam;
      writeWorld(W, terrain, 0);
    },
    /** The song's drift (land-morph.js `createMorph`) and the walls' hue (`createWall`). */
    get morph() { return drive; },
    get wall() { return wall; },
    /** The walls' colour uniform now (the palette's two blended by the section's hue). */
    wallColour: wallC,
    /** The terrain cache (its levels and what it has drawn), for the checks. */
    cache,
    relief,
    /** For the checks: true shades the land straight from the terrain per fragment (the cache's
     * reference, the mockup's per-fragment land) instead of from the cache. */
    direct: false,
    /** Take the world's land hooks (`ctx.world.vertex(node)` of the ring's world position, `.colour(node)` of its
     * colour): the ring materials are wired again when a hook changed since they were last wired, else nothing. */
    applyWorld() {
      const hooks = hooksOf(ctx);
      if (hooks.vertex === wiredWith.vertex && hooks.colour === wiredWith.colour) return;
      ctx.land.dropMelt();
      wiredWith.vertex = hooks.vertex;
      wiredWith.colour = hooks.colour;
      // the materials warmed for these hooks (`warmWorld`) take the rings' places: nothing is built or compiled now
      const warmed = ahead && ahead.vertex === hooks.vertex && ahead.colour === hooks.colour ? ahead : null;
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i];
        if (warmed) {
          r.take(warmed.rings[i]);
        } else {
          r.wire();
        }
        r.direct?.dispose();
        r.direct = null;
      }
      if (warmed) ahead = null;
      else ctx.land.releaseWorld();
    },
    /** Wire one material per ring with `hooks` (the next world's) for the meshes it returns, which a scratch scene
     * compiles while the world on show draws; the next `applyWorld` with the same hooks takes them. */
    warmWorld(hooks, seed) {
      cache.ensure();
      ctx.land.releaseWorld();
      if (seed !== undefined && seed !== null) {
        early = { seed, dry: hooks.vertex?.dry === true, terrain: nextTerrain(seed, hooks.vertex?.dry === true) };
        cache.prefill(early.terrain);
      }
      if (hooks.vertex === wiredWith.vertex && hooks.colour === wiredWith.colour) return [];
      ahead = { vertex: hooks.vertex, colour: hooks.colour, rings: rings.map((r) => r.warm(hooks)) };
      return ahead.rings.map((w) => w.mesh);
    },
    /** Free the materials warmed and not taken (`after`: a promise they are compiling for; freed once it settles). */
    releaseWorld(after) {
      if (early) {
        early = null;
        cache.prefill(null);
      }
      if (!ahead) return;
      const rings = ahead.rings;
      ahead = null;
      const free = () => { for (const w of rings) w.material.dispose(); };
      if (after) after.then(free, free);
      else free();
    },
    /** The land-as-bars hook on show (set by `adoptBars`, null: today's land). */
    bars: null,
    /** The world's land hooks `{ vertex, colour }` the ring materials are wired with (`next`: the world made ahead's, when there is one). */
    hooks: (next = false) => {
      const h = next && ahead ? ahead : hooksOf(ctx);
      return { vertex: h.vertex, colour: h.colour };
    },
    /** Spare materials, one per ring, wired with `hooks` and the kind's `bars` (`make()` -> `{ vertex, colour }`, one pair per
     * ring; the colour hook runs after the world's): `{ vertex, colour, rings: [{ material }] }`, to be shown by `adoptBars`
     * once the hooks are the land's own. The caller disposes the materials. */
    warmBars(bars, hooks) {
      const set = rings.map((r) => {
        const m = bars.make();
        return r.warm({ vertex: hooks.vertex, colour: (n) => m.colour(hooks.colour(n)), bars: m.vertex });
      });
      return { vertex: hooks.vertex, colour: hooks.colour, rings: set };
    },
    /** Meshes of the rings' current grids showing the set's materials, for a scratch scene to compile. */
    placeBars: (set) => rings.map((r, i) => {
      const m = new T.Mesh(r.mesh.geometry, set.rings[i].material);
      m.frustumCulled = false;
      return m;
    }),
    /** Spare materials, one per ring, wired with the hooks on show and the liquid ground's `melt` (`{ vertex, colour }`):
     * `{ vertex, colour, rings: [{ material }] }` for `adoptMelt`, to be compiled ahead (`placeBars`). */
    warmMelt(melt) {
      const hooks = { vertex: hooksOf(ctx).vertex, colour: hooksOf(ctx).colour };
      return { ...hooks, rings: rings.map((r) => r.warm({ ...hooks, melt })) };
    },
    /** Whether a `warmMelt` set was made with the hooks the rings wear now. */
    meltFits: (set) => set.vertex === wiredWith.vertex && set.colour === wiredWith.colour,
    /** Show a `warmMelt` set, when the rings wear their own materials for the hooks it was made with: whether it did. */
    adoptMelt(set) {
      if (ctx.land.melting) return true;
      if (ctx.land.bars || !ctx.land.meltFits(set)) return false;
      rings.forEach((r, i) => r.keep(set.rings[i]));
      ctx.land.melting = true;
      return true;
    },
    dropMelt() {
      if (!ctx.land.melting) return;
      ctx.land.melting = false;
      rings.forEach((r) => r.unkeep());
    },
    melting: false,
    /** Show the set's materials in place of the rings' own (kept, put back by `dropBars`): nothing is wired or compiled now. */
    adoptBars(bars, set) {
      ctx.land.dropMelt(); // the two share the rings' one kept place
      rings.forEach((r, i) => r.keep(set.rings[i]));
      ctx.land.bars = bars;
    },
    /** Meshes wearing the rings' own materials (the kept ones while a spare set is on show), in no scene: a compile of them warms the
     * pipelines the swap back to the own materials would otherwise make at its draw. */
    parked: () => rings.map((r) => {
      const m = new T.Mesh(r.mesh.geometry, (r.kept ?? r).material);
      m.frustumCulled = false;
      return m;
    }),
    ringGeometry: (i) => rings[i]?.mesh.geometry, // the grid ring `i` has now: a refit makes a new one
    /** Let the hook go: the rings' own materials come back as they were wired. */
    dropBars() {
      ctx.land.bars = null;
      rings.forEach((r) => r.unkeep());
    },
    /** For the checks: the rings' share as the budget sets it (the rings' grids are made again at a new one). */
    fit: (share) => fit(share),
    /** Write the world's uniforms for the camera's depth (every layer that reads the terrain's
     * nodes calls it, so a hidden land leaves them current). */
    sync: (frame) => writeWorld(W, terrain, frame.cam.z),
    /** Where the rings are and what each cuts away. */
    get rings() {
      return rings.map((r) => ({
        cx: r.cx, cz: r.cz, half: r.half, sp: r.sp, inner: r.uInner.value.toArray(),
      }));
    },
  };

  // the hero's light on the land: its place and strength (xyz, w) and colour, written each frame
  const hero = { at: uniform(new T.Vector4()), colour: (ctx.lib?.waveColour?.(new T.Color()) ?? uniform(new T.Color())) };
  // the fragment's budget step: its most octaves, the share of the detail normals
  const frag = { top: uniform(8), det: uniform(1) };
  // the groove's light: the last kick's ripple (x, z, age, strength), the energy and the bar phase
  // (y, z), and the light's colour
  const groove = {
    rip: uniform(new T.Vector4(0, 0, 9, 0)), gr: uniform(new T.Vector4()),
    colour: (ctx.lib?.waveColour?.(new T.Color()) ?? uniform(new T.Color())),
  };
  const ripple = { kn: null };
  const object = new T.Group();
  // the world's land hooks (`ctx.world.vertex` / `.colour`: the identity at rest) the ring materials were wired with
  const wiredWith = { vertex: hooksOf(ctx).vertex, colour: hooksOf(ctx).colour };
  // the materials warmed for the next world's hooks
  let ahead = null;
  const pattern = plays('place') ? placeRings(ctx) : null;
  const beside = pattern ? S.float(1).sub(patternShare(ctx).on) : null; // (what the lights throw on the land makes way for the pattern's light on it)
  const rings = RINGS.map((spec, i) => {
    const uRing = uniform(new T.Vector2());
    // the ring's centre less the camera's, in doubles: the cache is read by the place relative to
    // the camera, small numbers whatever the depth of the flight
    const uRel = uniform(new T.Vector2());
    const uInner = uniform(new T.Vector4(0, 0, 0, i ? 1 : 0));
    const hOf = nodes.height(spec.oct);
    const hLow = nodes.height(3, { cells: false });
    const material = new T.MeshBasicNodeMaterial();
    material.side = T.DoubleSide;
    const q = vec2(positionLocal.x.add(uRing.x), positionLocal.z.add(uRing.y));
    // the vertex's height from the terrain cache (a few taps, where the terrain's octaves of noise
    // cost the most of the land's frame at full density), or from the terrain itself before the
    // cache has targets; built at the first draw, after the first update made them
    const rel = vec2(positionGeometry.x.add(uRel.x), positionGeometry.z.add(uRel.y));
    const world = Fn(() => {
      const h = cache.ready() ? cache.sample(rel, 'h').h : hOf(q.x, q.y);
      return vec3(q.x, max(h, WATER_LEVEL), q.y);
    })();
    // the shading reads the terrain per fragment (`terrainColour`): only the position and the
    // smooth low-octave height the occlusion compares against ride the vertices
    const vLo = varying(relief ? relief.low(i, positionGeometry.xz) : hLow(q.x, q.y), 'vLo');
    // (the geometry's own place: positionLocal is the moved one once the position node is set)
    const vRel = varying(vec2(positionGeometry.x.add(uRel.x), positionGeometry.z.add(uRel.y)),
      'vRel');
    // the position and the colour through the world's land hooks (the identity for the ground: the nodes
    // are the land's own)
    let colour;
    const wire = (into, hooks = hooksOf(ctx)) => {
      const base = hooks.vertex(world);
      const molten = hooks.melt?.vertex(base); // the liquid ground's own materials
      const placed = molten?.position ?? hooks.bars?.(base) ?? base;
      into.positionNode = placed;
      const vW = varying(placed, 'vW');
      // the height mist summed at the vertex (its noise is tens of units across, a cell a few tenths)
      const toCam = placed.sub(S.cameraPosition);
      const vMist = varying(sh.mistI(toCam, S.length(toCam)), 'vMist');
      const vE = varying(toCam, 'vE');
      const colourOf = (direct) => {
        const lit = hooks.colour(Fn(() => terrainColour({
          ctx, sh, nodes, cache, direct, frag, hero, groove, vW, vLo, vRel, vMist, wallC,
          melt: molten && { colour: hooks.melt.colour, m: molten.weight },
        }))());
        // the cover's reflection in the ground and the tube's walls (a branch skipped at 0)
        const look = normalize(vW.sub(S.cameraPosition));
        const flat = faceNormal(S, vE);
        // (and the light that stands in the place, on whatever the land is there: ground, wall or seabed)
        const seen = pattern ? pattern(lit.rgb, vW) : lit.rgb;
        const mirrored = reflectRgb(ctx, seen, vW, flat, look);
        return Fn(() => {
          // (nothing of this ring where the finer one inside it lies)
          const off = S.abs(vW.xz.sub(uInner.xy));
          S.Discard(uInner.w.greaterThan(0.5).and(max(off.x, off.y).lessThan(uInner.z)));
          return S.vec4(answerRgb(ctx, mirrored, vW, flat, look, beside), lit.a);
        })();
      };
      into.colorNode = colourOf(false);
      return colourOf;
    };
    colour = wire(material);
    // the checks' reference: the same material reading the terrain per fragment, made when asked
    const reference = () => {
      const m = ring.material.clone();
      m.colorNode = colour(true);
      return m;
    };
    const mesh = new T.Mesh(gridGeometry(T, 2, spec.sp), material);
    mesh.frustumCulled = false;
    object.add(mesh);
    const ring = {
      spec, mesh, material, reference, direct: null, uRing, uRel, uInner, sp: spec.sp, half: 1,
      cx: 0, cz: 0, share: -1, kept: null,
      /** Wire the ring's own material with the world's hooks again (while a spare is on show, the kept own one: the spare stays as it is). */
      wire() {
        const own = ring.kept ?? { material: ring.material };
        const wired = wire(own.material);
        own.material.needsUpdate = true;
        if (ring.kept) ring.kept.colour = wired;
        else colour = wired;
      },
      /** A material wired with `hooks` for a mesh of its own (not on show), and what takes it over later. */
      warm(hooks) {
        const spare = new T.MeshBasicNodeMaterial();
        spare.side = T.DoubleSide;
        const colourOf = wire(spare, hooks);
        const place = new T.Mesh(mesh.geometry, spare);
        place.frustumCulled = false;
        return { material: spare, colour: colourOf, mesh: place };
      },
      /** Show the warmed material in place of the ring's. */
      take(warm) {
        if (ring.kept) { // a spare is on show: the kept own material is the one that is replaced
          ring.kept.material.dispose();
          ring.kept.material = warm.material;
          ring.kept.colour = warm.colour;
          return;
        }
        ring.material.dispose();
        ring.material = warm.material;
        colour = warm.colour;
      },
      /** Show the spare material, keeping the ring's own (and the colour it was wired with) to put back (`unkeep`). */
      keep(warm) {
        ring.kept = { material: ring.material, colour };
        show(warm.material, warm.colour);
      },
      /** Put the kept material back: it was wired with the hooks `wiredWith` holds, which `applyWorld` compares. */
      unkeep() {
        const kept = ring.kept;
        if (!kept) return;
        ring.kept = null;
        show(kept.material, kept.colour);
      },
    };
    // the material the mesh draws now, so a swap inside a frame (after the land's update) never draws the one let go
    const show = (material, wired) => {
      ring.material = material;
      colour = wired;
      ring.direct?.dispose();
      ring.direct = null;
      mesh.material = material;
    };
    return ring;
  });
  /** The hero's light (the place it published last frame, the weight of the loudness and the bass,
   * the palette pair's colours mixed by the centroid) for the fragments. */
  const lightFromHero = ({ u: rig }) => {
    const at = ctx.hero?.pos;
    if (!at) {
      hero.at.value.w = 0;
      return;
    }
    hero.at.value.set(at[0], at[1], at[2], 0.3 + 0.7 * (rig.loud ?? 0) + 0.4 * (rig.bass ?? 0));
    hero.colour.value.copy(ctx.u.colA.value).lerp(ctx.u.colB.value, rig.cent ?? 0.4)
      .multiplyScalar(1.5);
  };
  /** The groove's light: a band that runs out from each kick (born on the kick counter's change,
   * `riverX` of a place ahead of the camera, as the mockup puts it), a swell on the bar. */
  const lightFromGroove = (frame) => {
    const { cam, dt = 0, u: rig } = frame;
    const g = grooveOf(frame);
    const am = rig.calm > 0.5 ? 0.2 : 1;
    const { rip, gr } = groove;
    // the debug word `ripple:<age>`: a middling kick's band of that age stays ahead of the camera (a still has no
    // kick to wait for), lit at a middling energy
    const energy = asked.ripple === null ? g.energy : STILL_ENERGY;
    if (asked.ripple !== null) {
      const z = stillRippleZ(cam.z);
      rip.value.set(terrain.groundX(z), z, asked.ripple, stillRippleStrength() * am);
      ripple.kn = g.kn;
    } else if (g.kn !== ripple.kn) {
      if (ripple.kn !== null) {
        const z = cam.z - 16 - 10 * g.energy - leadOf(cam.v ?? 0) * 0.7; // the band opens in view of a fast flight
        rip.value.set(terrain.groundX(z), z, 0, runs(ctx) && pattern ? 0 : (0.4 + 0.8 * g.energy) * Math.max(g.kick, 0.5) * am * RIPPLE.height * (frame.director?.groove?.gain ?? 1)); // (no band beside the pattern's rings)
      }
      ripple.kn = g.kn;
    }
    if (asked.ripple === null) rip.value.z += dt;
    gr.value.set(0, g.bar, energy * am, 0);
    groove.colour.value.copy(ctx.u.colA.value);
  };
  /** The song's moments: a new section takes a new hue for the walls, and with the section and the
   * director's morph events moves the height field's drift (in the scene's seconds, so a pause or
   * Still holds it). The mirror and the GPU take the drift's applied knobs only when the cache has
   * redrawn the last step. */
  const moments = (frame) => {
    const now = frame.u?.time ?? 0;
    const dt = lastTime === null ? 0 : Math.min(0.25, Math.max(0, now - lastTime));
    lastTime = now;
    const section = frame.section ?? frame.director?.section ?? null;
    if (section !== wallSection) {
      if (wallSection !== null) wall.next();
      wallSection = section;
    }
    wallEase += (wall.t - wallEase) * (1 - Math.exp(-dt / 1.5));
    wallC.value.copy(ctx.u.colA.value).lerpHSL(ctx.u.colB.value, wallEase);
    // (a step redraws the cache, a few tiles a frame: the next waits until that is done)
    momentIn.section = section;
    momentIn.events = frame.events ?? NO_EVENTS;
    momentIn.calm = (frame.u?.calm ?? 0) > 0.5;
    momentIn.settled = cache.settled() && (frame.budget?.rings ?? 1) >= DRIFT_RINGS;
    const moved = drive.step(dt, momentIn);
    if (moved) terrain.setMorph(drive.applied);
  };
  const fit = (share) => {
    for (const r of rings) {
      if (r.share === share) continue;
      r.share = share;
      const n = 2 * Math.round((r.spec.n * Math.sqrt(share)) / 2);
      r.sp = (r.spec.sp * r.spec.n) / n;
      r.half = (n * r.sp) / 2;
      // a compile of a spare on this grid may still be running: its programs would be built on this frame if the grid went now
      const old = r.mesh.geometry;
      afterCompiles(ctx.gpu?.renderer, () => old.dispose());
      r.mesh.geometry = gridGeometry(T, n, r.sp);
    }
  };

  return {
    name: 'land',
    group: 'base',
    object,
    build(seed) {
      // a new world lights nothing until the hero publishes its place again
      hero.at.value.w = 0;
      groove.rip.value.set(0, 0, 9, 0);
      ripple.kn = null;
      // the terrain made ahead for this seed is the land's now (its cache set swaps in at the next update)
      const dry = ctx.world?.kind === 'underwater';
      if (early && early.seed === seed && early.dry === dry) {
        terrain = early.terrain;
        early = null;
      } else {
        terrain = nextTerrain(seed, dry);
        if (early) {
          early = null;
          cache.prefill(null);
        }
      }
      asking = null;
      drive = createMorph(seed, { forced: asked.morph });
      wall = createWall(seed);
      wallSection = null;
      wallEase = wall.t;
      lastTime = null;
      ctx.terrain = seam;
      writeWorld(W, terrain, 0);
      // the rings keep the budget's share across a build (the first one starts at the whole)
      if (rings[0].share < 0) fit(1);
    },
    update(frame) {
      const { cam, budget } = frame;
      cache.fillAhead(frame);
      sh.sync(frame);
      moments(frame);
      ctx.land.sync(frame);
      lightFromHero(frame);
      const share = budget?.rings ?? 1;
      fit(share);
      // the detail normals follow the budget's land detail (or, without one, the rings' share)
      const byRings = fragmentSteps(share);
      const steps = ctx.land.pin ?? { top: byRings.top, det: budget?.det ?? byRings.det };
      frag.top.value = steps.top;
      frag.det.value = steps.det;
      lightFromGroove(frame);
      cache.update(frame, terrain);
      for (const r of rings) {
        if (ctx.land.direct && !r.direct) r.direct = r.reference();
        r.mesh.material = ctx.land.direct ? r.direct : r.material;
      }
      headingOf(cam, facing);
      rings.forEach((r, i) => {
        const step2 = r.sp * 2;
        r.cx = Math.round((cam.x + facing.x * r.half * 0.6) / step2) * step2;
        r.cz = Math.round((cam.z + facing.z * r.half * 0.6) / step2) * step2;
        r.uRing.value.x = r.cx;
        r.uRing.value.y = r.cz;
        r.uRel.value.set(r.cx - cam.x, r.cz - cam.z);
        if (i) {
          const inner = rings[i - 1];
          r.uInner.value.set(inner.cx, inner.cz, inner.half - 2 * r.sp, 1);
        }
      });
      relief?.update(terrain, rings);
    },
    /** The land made ready while the world hides it (layers/unseen.js): the cache's drawings one by one; no tile counts as drawn. */
    unseenDraws: () => [...cache.firstDraws(), ...(relief?.firstDraws() ?? [])],
    unseenDone: () => {
      cache.forget();
      relief?.forget();
    },
    /** The fragment's step this frame (for the checks). */
    fragment: () => ({ top: frag.top.value, det: frag.det.value }),
    dispose() {
      for (const r of rings) {
        r.mesh.geometry.dispose();
        // a spare on show is the kind's to free (`kept` holds the ring's own)
        (r.kept ? r.kept.material : r.material).dispose();
        r.kept = null;
        r.direct?.dispose();
      }
      ctx.land.releaseWorld();
      cache.dispose();
      relief?.dispose();
    },
  };
};

/** What `terrainColour` reads of the terrain, straight from it per fragment (the cache's reference
 * for the checks): the height and the normal from three samples, the mockup's octaves by distance
 * (`fragmentOct`) and step (`fragmentStep`), and the material's noise at the fragment. */
function directSample({
  S, sh, nodes, frag, vW, dist,
}) {
  const { sst, nd2 } = sh;
  const { W } = nodes;
  const {
    vec2, vec3, max, normalize, sin, abs, clamp, floor, log2,
  } = S;
  const oct = clamp(frag.top.sub(floor(log2(dist.mul(0.02).add(1)))), 3, frag.top);
  const e = max(dist.mul(0.003).add(0.04), abs(vW.z).mul(2e-6));
  const ztH = nodes.zTerms(vW.z);
  const ztZ = nodes.zTerms(vW.z.add(e));
  const h = nodes.heightFrom(vW.x, vW.z, ztH, 8, oct).toVar();
  const hx = nodes.heightFrom(vW.x.add(e), vW.z, ztH, 8, oct);
  const hz = nodes.heightFrom(vW.x, vW.z.add(e), ztZ, 8, oct);
  const p = vW.xz;
  return {
    h,
    n: normalize(vec3(h.sub(hx), e, h.sub(hz))),
    r1: nd2(p.mul(0.45)).x.mul(0.6).add(nd2(p.mul(1.7)).x.mul(0.4)),
    rs: sin(h.mul(2.3).add(nd2(p.mul(0.04)).x.mul(7))).mul(0.25).add(0.75),
    st: nd2(vec2(p.x.mul(0.7).add(p.y.mul(0.5)), h.mul(2.6))).x.mul(0.6)
      .add(nd2(vec2(p.y.mul(0.9).sub(p.x.mul(0.3)), h.mul(5.1))).x.mul(0.4)),
    snow: sst(W.ter2.y.sub(3), W.ter2.y.add(3), h.add(nd2(p.mul(0.15)).x.sub(0.5).mul(7))),
    gc: nd2(p.mul(0.23).add(5)).x.mul(0.45).add(0.55).mul(nd2(p.mul(1.9)).x.mul(0.4).add(0.8)),
    cl: nd2(p.mul(0.2)).x,
  };
}

/** The art modes of a land type over the lit colour `col`: wireframe (palette lines on a dark land),
 * contour lines, a glyph field, and the blocks' edges. Each is weighted by the blended world's
 * weight, so a flip between worlds crossfades. */
function artModes({
  S, sh, nodes, ctx, col, bz, vW, h, dist, n,
}) {
  const { sst } = sh;
  const u = ctx.u.to?.ground ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, mix, abs, min, max, step, smoothstep, floor, fract, If,
  } = S;
  const out = col.toVar();
  // wireframe: a world grid of 3 units, the line a pixel or so wide at any distance
  const wired = (weight) => {
    const gp = vW.xz.div(3);
    const gd = abs(fract(gp.add(0.5)).sub(0.5));
    const wdt = dist.mul(0.0012).add(0.012);
    const wline = float(1).sub(sst(0, wdt, min(gd.x, gd.y))).mul(smoothstep(280, 60, dist));
    const wcol = mix(u.colA, u.colB, sst(0, 18, h)).mul(u.high.mul(0.8).add(1.1));
    out.assign(mix(out, out.mul(0.16).add(wcol.mul(wline)), weight));
  };
  // contour lines: every 1.8 units of height, about a pixel wide (the height a pixel spans is the
  // slope times the distance times a pixel's angle)
  const contoured = (weight) => {
    const hv = h.div(1.8);
    const fw = float(1).sub(n.y.mul(n.y)).sqrt().div(max(n.y, 0.15)).mul(dist).mul(0.0016).div(1.8);
    const cd = abs(fract(hv.add(0.5)).sub(0.5));
    const cline = float(1).sub(sst(0, fw.mul(1.1).add(0.004), cd)).mul(sst(0, 0.6, h));
    const ccol = mix(u.colB, u.colA, sst(0, 20, h)).mul(u.mid.mul(0.6).add(1.1));
    out.assign(mix(out, out.mul(0.22).add(ccol.mul(cline)), weight));
  };
  // the glyph field: cells of 1.4 units, each a 3 x 3 of bits that changes by its own clock
  const written = (weight) => {
    const cell = vW.xz.div(1.4);
    const gid = floor(cell);
    const gl = fract(cell);
    const sub = floor(gl.mul(3));
    const own = nodes.lattice(gid.x, gid.y);
    const tick = floor(u.time.mul(1.2).add(own.mul(5)));
    const bit = step(0.5, nodes.lattice(gid.x.mul(3).add(sub.x).add(tick.mul(7)), gid.y.mul(3).add(sub.y)));
    const sf = fract(gl.mul(3));
    const pip = sst(0, 0.2, sf.x).mul(sst(1, 0.8, sf.x)).mul(sst(0, 0.2, sf.y)).mul(sst(1, 0.8, sf.y));
    const live = step(0.3, own).mul(smoothstep(110, 18, dist)).mul(step(0.2, h));
    const gcol = mix(u.colA, u.colB, own).mul(u.mid.mul(1.1).add(0.6));
    out.assign(mix(out, out.mul(0.3).add(gcol.mul(bit).mul(pip).mul(live)), weight));
  };
  // each mode is worked out only where it has a weight: most lands have none of them or one, and it lies in patches
  If(bz.ar5.x.add(bz.ar5.y).add(bz.ar5.z).greaterThan(0), () => {
    // the lattice's patches: one slow noise mask of the visit (layers/ground-mix.js) weighs all three art modes
    const gm = mix(nodes.W.gmA, nodes.W.gmB, sst(nodes.W.arZ.add(FLIP), nodes.W.arZ.sub(FLIP), vW.z));
    const patch = maskNode(S, nodes.nd2, vW.xz, u.time, gm, u.bass).toVar();
    for (const [share, draw] of [[bz.ar5.x, wired], [bz.ar5.y, contoured], [bz.ar5.z, written]]) {
      const weight = share.mul(patch);
      If(weight.greaterThan(0), () => draw(weight));
    }
  });
  // blocks: dark seams between the cells and a shade each
  const blocks = bz.ar4.w;
  If(blocks.greaterThan(0), () => {
    const bp = vW.xz.div(BLOCK);
    const bd = abs(fract(bp.add(0.5)).sub(0.5));
    const seam = float(1).sub(sst(0, dist.mul(0.0012).add(0.05), min(bd.x, bd.y)));
    const shade = nodes.lattice(floor(bp.x), floor(bp.y)).sub(0.5).mul(0.35).add(1);
    out.assign(out.mul(float(1).sub(seam.mul(0.55).mul(blocks))).mul(mix(float(1), shade, blocks)));
  });
  return out;
}

/** The terrain's colour at a point: rock, strata on steep faces, snow, grass on gentle ground, a
 * wet band at the shore, lit by the sun, the sky and the fill, then fogged. */
/** What a weather has laid on the ground at `p` (`env.lay`): how light the ground is there (times its own colour) and how much more the sun
 * lights it for the way it slopes. Ash lies in soft drifts with the bare ground dark between them; sand in ripples across the wind, which
 * are lit on one side, and in wide bands. A level floor has a shape from it, which the light alone cannot give. The drifts and the bands
 * are the ground's own noise (`c`, the terrain cache's sample). */
function laidOn(S, env, sst, nd2, c, p, dist) {
  const { vec2, mix, exp, sin, cos, dot, If } = S;
  const laid = vec2(1, 0).toVar();
  const wide = c.rs.mul(2).sub(1).toVar();
  const small = c.r1.toVar();
  If(env.lay.x.greaterThan(0.001), () => {
    laid.assign(mix(laid, vec2(mix(0.42, 1.3, sst(0.3, 0.7, wide.mul(0.6).add(small.mul(0.4)))), 0), env.lay.x));
  });
  If(env.lay.y.greaterThan(0.001), () => {
    const wind = env.lay.zw;
    const along = dot(p.xz, wind).toVar();
    const over = dot(p.xz, vec2(wind.y.negate(), wind.x)).toVar();
    const at = along.mul(1.5).add(nd2(vec2(along.mul(0.16), over.mul(0.07))).x.mul(7)).toVar();
    const seen = exp(dist.mul(-0.02)).toVar();
    const light = mix(0.55, 1.28, sst(0.2, 0.8, wide)).mul(sin(at).mul(0.24).mul(seen).add(1));
    laid.assign(mix(laid, vec2(light, cos(at).mul(0.3).mul(seen).mul(dot(wind, env.sunDir.xz)).negate()), env.lay.y));
  });
  return laid;
}

function terrainColour({
  ctx, sh, nodes, cache, direct, frag, hero, groove, vW, vLo, vRel, vMist, wallC, melt = null,
}) {
  const { S, lib, u } = ctx;
  const { env, sst, nd2, fogCol, fogAt } = sh;
  const { W } = nodes;
  const {
    float, vec2, vec3, vec4, mix, cos, max, normalize, dot, length, clamp, step, pow, abs, exp,
    cameraPosition, sqrt, smoothstep, If,
  } = S;
  const V = vW.sub(cameraPosition);
  const dist = length(V);
  const vd = V.div(dist);
  // the height, the normal and the material's noise: from the terrain cache (drawn per texel from
  // three samples of the terrain at the level's octaves, so the land is crisp whatever the
  // density of the rings), or for the checks straight from the terrain per fragment
  const c = direct ? directSample({
    S, sh, nodes, frag, vW, dist,
  }) : cache.sample(vRel);
  const h = c.h.toVar();
  const gn = c.n.toVar();
  // a detail normal near the camera, the less the lower the budget's step
  const near = exp(dist.mul(-0.028)).mul(frag.det);
  const dn = vec2(0, 0).toVar();
  If(near.greaterThan(0.002), () => {
    const a = nd2(vW.xz.mul(1.7).add(3));
    const b = nd2(vW.xz.mul(4.1).add(11));
    dn.assign(vec2(a.y.mul(0.16).add(b.y.mul(0.07)), a.z.mul(0.16).add(b.z.mul(0.07))));
  });
  const n = normalize(
    gn.add(vec3(dn.x, 0, dn.y).mul(near).mul(gn.y.mul(-0.5).add(1)).mul(step(WATER_LEVEL, h))),
  );
  const laid = laidOn(S, env, sst, nd2, c, vW, dist);
  const dif = max(dot(n, env.sunDir).add(laid.y), 0);
  const fill = max(dot(n, normalize(vec3(env.sunDir.x.negate(), 0.6, env.sunDir.z.negate()))), 0);
  const rock = mix(vec3(0.045, 0.042, 0.04), vec3(0.11, 0.1, 0.092), c.r1).mul(c.rs);
  const snow = c.snow.mul(sst(0.6, 0.85, n.y));
  let alb = mix(rock, vec3(0.62, 0.66, 0.72), snow);
  alb = mix(alb, vec3(0.1, 0.095, 0.085), float(1).sub(sst(0.4, 2.5, h)).mul(0.6));
  // strata on steep faces, grass on gentle ground, a wet band at the shore
  const sl = float(1).sub(n.y);
  const bz = nodes.blend(vW.z);
  // the walls take the section's hue from the palette
  const stone = mix(vec3(0.035, 0.032, 0.03), vec3(0.15, 0.135, 0.12), c.st);
  const hued = mix(wallC.mul(0.1), wallC.mul(0.34), c.st);
  const cl = mix(stone, hued, 0.8).mul(c.cl.mul(0.4).add(0.8));
  const rk = mix(alb, cl, sst(0.3, 0.62, sl).mul(float(1).sub(snow)));
  const forest = bz.ar3.w;
  const gr = sst(0.34, 0.16, sl).mul(sst(0.15, 1.3, h.sub(WATER_LEVEL)))
    .mul(clamp(float(1).sub(bz.ar4.x.add(bz.ar4.y)), 0, 1))
    .mul(sst(W.ter2.y.sub(1), W.ter2.y.sub(8), h)).mul(clamp(forest.mul(1.4).add(0.25), 0, 1));
  const gc = env.grassC.mul(c.gc);
  alb = mix(rk, gc, gr.mul(float(1).sub(snow)))
    .mul(float(1).sub(sst(0.8, 0, h.sub(WATER_LEVEL)).mul(0.5))).mul(env.albT);
  // the distance from the flight line, its sines taken once
  const dxg = vW.x.sub(nodes.groundX(vW.z)).toVar();
  const cellsOut = sst(CELL_CLEAR[0], CELL_CLEAR[1], abs(dxg)).toVar();
  // what only some lands lie in, worked out only there
  const bed = alb.toVar();
  If(bz.ar4.x.add(bz.ar4.y).add(bz.ar7.x).greaterThan(0), () => {
    // dunes lie in sand and ice shelves in ice (flat tops and gentle faces)
    bed.assign(mix(bed, vec3(0.34, 0.26, 0.15).mul(env.albT),
      bz.ar4.x.mul(sst(0.5, 0.85, n.y)).mul(sst(0.3, 1.2, h)).mul(0.75)));
    bed.assign(mix(bed, vec3(0.55, 0.68, 0.8).mul(env.albT),
      bz.ar4.y.mul(sst(0.55, 0.85, n.y)).mul(sst(0.8, 2.5, h)).mul(0.85)));
    // salt flats lie in an off-white salt, as far from the flight line as their cells stand
    bed.assign(mix(bed, vec3(0.85, 0.84, 0.8).mul(env.albT), bz.ar7.x.mul(cellsOut).mul(0.9)));
  });
  alb = bed.mul(mix(1, laid.x, sst(0.35, 0.8, n.y)));
  // the occlusion: the height over the smooth relief under it; in a cell type's world over its low
  // floor instead (the cells press the relief away), so its cones, blocks and columns stand lit and
  // its floor reads as level ground
  const cellW = clamp(dot(bz.ar6, vec4(1)).add(dot(bz.ar7, vec4(1))), 0, 1).mul(cellsOut);
  const ao = clamp(h.sub(mix(vLo, float(1), cellW)).mul(0.12).add(0.45), 0.1, 1);
  const sun = env.sunC.mul(env.sunI);
  const ambient = env.ambC.mul(n.y.mul(0.5).add(0.2).add(fill.mul(0.9))).mul(ao);
  const glare = pow(max(dot(vd, env.sunDir), 0), 5);
  let col = alb.mul(sun.mul(dif).mul(1.5).add(ambient))
    .add(alb.mul(sun).mul(glare).mul(float(1).sub(n.y)).mul(0.6));
  // the open sky's light on the ground, most of it in the shade's hue, so the land keeps a colour of its own under the sky's
  const sky = mix(env.zenC.mul(0.9).add(env.horC.mul(0.5)), env.ambC.mul(1.5), 0.65);
  const rim = pow(float(1).sub(max(dot(n, vd.negate()), 0)), 3);
  // the hero lights the land near it, by the cosine and 60 / (60 + d^2)
  const hv = hero.at.xyz.sub(vW);
  const hd2 = dot(hv, hv);
  const heroLit = alb.mul(hero.colour).mul(hero.at.w)
    .mul(max(dot(n, hv.div(sqrt(hd2.add(0.001)))), 0)).mul(float(60).div(hd2.add(60)));
  col = col.add(alb.mul(sky).mul(n.y.mul(0.65).add(0.35)).mul(ao)).add(heroLit)
    .add(fogCol(vd).mul(rim).mul(0.35));
  // lava fields glow in their cracks: the ground under the plates, by the height less a fifth of
  // the relief under it (the plates stand 1.6 to 2.7 over it, a crack under 1), above the water,
  // where the cells stand in full (not on the slope they fade in by)
  const molten = vec3(0).toVar();
  If(bz.ar6.w.greaterThan(0), () => {
    const crack = sst(0.9, 0, h.sub(vLo.mul(0.2))).mul(sst(-0.4, 0.1, h))
      .mul(sst(CELL_CLEAR[1], CELL_CLEAR[1] + 8, abs(dxg)));
    molten.assign(lib.own('heat').main.mul(1.3).mul(crack).mul(bz.ar6.w));
  });
  col = col.add(molten);
  // the land breathes with the groove: a light band runs out from each kick, a swell on the bar
  const { rip, gr: gv } = groove;
  const kd = length(vW.xz.sub(rip.xy));
  const kr = rip.z.mul(RIPPLE.speed);
  const band = exp(kd.sub(kr).div(rip.z.mul(RIPPLE.grow).add(RIPPLE.width)).pow2().negate()).mul(rip.w)
    .mul(exp(rip.z.mul(-RIPPLE.decay))).mul(gv.z).mul(smoothstep(RIPPLE.fade[0], RIPPLE.fade[1], dist));
  col = col.add(groove.colour.mul(0.04).add(alb.mul(groove.colour).mul(0.5)).mul(band));
  col = col.mul(gv.z.mul(0.07).mul(cos(gv.y.mul(6.2831853))).add(1));
  const lit = col.toVar();
  // crossfeed on: a mist of the two palette colours blended lies along the river, stereo meeting
  const crossed = vec3(0).toVar();
  If(u.cross.greaterThan(0), () => {
    const dxr = dxg.sub(nodes.riverOff(vW.z)); // (the distance from the channel)
    const xmist = exp(dxr.div(18).pow2().negate()).mul(u.cross).mul(smoothstep(160, 20, dist));
    crossed.assign(mix(u.colA, u.colB, 0.5).mul(0.1).mul(xmist));
  });
  // the air before it
  const fogged = fogAt(V, dist, vW.y, direct ? null : vMist, (node) => node.toVar());
  const seen = (own) => {
    const misted = own.add(crossed);
    return fogged(melt ? melt.colour({ col: misted, h, n: gn, p: vW, vd, dist, m: melt.m }) : misted);
  };
  // the art modes and the blocks' seams cost nothing in a world that has none; they are drawn over the land as it is seen, and the
  // air lies over them once more
  If(bz.ar5.x.add(bz.ar5.y).add(bz.ar5.z).add(bz.ar4.w).greaterThan(0.001), () => {
    lit.assign(artModes({
      S, sh, nodes, ctx, col: seen(lit), bz, vW, h, dist, n,
    }));
  });
  return vec4(lib.frost(seen(lit), u.frost).mul(u.fade).mul(lib.dimLand(u)), 1); // the eclipse's dimming
}
