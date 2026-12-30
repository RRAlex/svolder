/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's beacons layer: the lights the music lifts, and the particles it throws. Ten kinds of
// beacon stand in clusters on the ground ahead (pillars that fire on the kick, masts that run a
// 16th chaser on the hats, a lighthouse that sweeps once a bar, obelisks that swell with sustained
// mids, a runway of lamps along the river, a ring of stones that lights its next stone on each
// snare, rows of lasers that sweep the crowd, towers that strobe on the 16ths, arcs of light that
// rise and fall with the music, spotlights that wander the sky). The pillars' and obelisks' beams
// move as a whole: base and top both rise and fall over a wide range with the music. Their instance
// data is written by compute passes each frame (a sculpted body, a lamp, a beam), from the groove the
// director hands in and the audio, and drawn as instanced bodies, soft lamps, beams and their
// reflections on the water. Eruptions and sparks are stateful particles in compute: an eruption rises
// from the ground ahead and lands on the terrain (a heights table the pass reads); sparks leave the
// hero's place on each hit. The ground is `ctx.terrain` (`height`, `riverX`), flat when the land layer
// has not set it. Optional seams the context may carry: `ctx.hero.at` (`{ x, y, z, size }`, where the
// sparks leave from; else ahead of the camera) and `ctx.fx` (the layers' shared scratch).
// A frame carries the director's `events`, `director`, `section`.
//
//   BEACON                       the numbers of the placement
//   placeBeacons({ seed, cells, terrain, kinds, near, stone })   the members of the clusters in `cells` (`stone`: the pillars are no crystals)
//   worldKinds(seed, world)      the four kinds a world of the seed's flight draws
//   kindsFor(name, seed, world)  the kinds the `beacon:<kind>` word keeps, else the world's
//   worldOf(frame), needsPlace   the world a frame shows; whether the clusters are placed anew
//   pillarBeam, obeliskBeam      where a beam's base and top stand over its source, from the music
//   beamPlace(S, side, quad, drawn)   the place across a beam at a fragment, 0 to 1
//   laserDir, spotDir, arcApex   the fan, the sky light's direction and the arc's apex height
//   crystalFormOf(roll, open)    the crystal form a cluster of pillars takes (cluster, spire, shards)
//   growthOf(distance, h)        a crystal's growth (0 to 1) as the camera closes in on it
//   glintStep(prev, dt, events, level)  the facets' glint envelope: raised by the hat events only
//   chimneyLamps(theta)          the heights of a chimney's four lamps (shares of its height, uneven)
//   climbLevel(bass, k)          how lit the chimney's lamp `k` is at the bass level `bass`
//   chimneyTopOf(members, cam)   the top of the nearest chimney ahead of the camera, or null
//   strobeOn(beat, j, slot)      whether a tower's lamp is lit on the 16th grid
//   strobeLit(beat, j, slot, am) its level: the strobe in full, a steady mean in calm
//   unfold(beat, calm)           the stone rings' lean, continuous across the 8-bar flips
//   packStatic(members, slots)   the per-slot arrays the compute passes read
//   countsOf(q, caps)            how many eruption and spark particles are drawn
//   eruptSlice(count, at)        the quarter of the eruption pool the next eruption spawns into
//   heightsOf(terrain, at)       the heights table an eruption lands on
//   beaconsLayer(ctx)            the layer factory

import { hashStr, mulberry, shuffle } from '../rng.js';
import { ASKED } from '../debug.js';
import { afterCompiles } from '../gpu.js';
import { computeAhead } from './ahead.js';
import {
  ALL_KINDS, kindOfName, CRYSTAL_FORMS, CHIMNEY_FORMS, hazeOf, airReading, AIR_K,
} from './beacon-kinds.js';
import { crystalSource, growsCrystals } from '../crystals.js';
import { crystalShade, crystalBend, crystalDetail } from '../tsl/crystal.js';
import { lineLight, pixelSize, streakLine } from '../tsl/atmo/edge.js';
import { faceNormal, wholeMod } from '../tsl/lib.js';
import { shading } from './sky.js';
import {
  createMix, createSurge, eventsOf, grooveOf,
} from '../tsl/post.js';
import { clamp, smooth } from '../num.js';

const TAU = Math.PI * 2;

/** A body's grid: profile rows and sides. */
const BODY = Object.freeze({ rows: 10, sides: 12 });

/** The placement's numbers: a cell's length along the flight, the cells kept ahead and behind, the
 * members the pool holds, the river's half width, the heights table's cells and size, and how far
 * from the start a cluster always stands (`near`). */
export const BEACON = Object.freeze({
  cell: 90, ahead: 6, behind: 1, members: 160, river: 9, tableCells: 96, tableStep: 1, near: 105,
});

/** The particle pools: 520 eruption particles and 260 sparks, their gravity and drag. */
export const POOLS = Object.freeze({
  eruptions: 520, sparks: 260, gravity: 9, drag: 0.8, landedS: 0.6, eruptGapS: 0.25, slices: 4,
  // a fountain's particles: the least and the most speed and life, and the share of the speed that goes sideways
  speed: Object.freeze([6, 28]), life: Object.freeze([1.6, 3.4]), aside: 0.55,
});

const FLAT = Object.freeze({ height: () => 0, riverX: () => 0 });

/** The members of a layer not placed since its build. */
const NONE = Object.freeze([]);

/** The body shapes a kind cycles through, one step each 4-bar phrase from the member's start (0
 * crystal, 1 monolith, 2 ring, 3 lantern, 4 obelisk, 5 octahedron; the masts' own 6 slim, 7 stacked, 8 twisted shaft). */
export const SHAPE_LISTS = Object.freeze({
  0: [0, 5], 1: [6, 7, 8], 2: [3], 3: [1, 4, 2, 3], 4: [0], 5: [1, 4, 2],
});
const KINDS = ALL_KINDS;

/** The beats a stone ring takes to lean out or back (3, or 10 in Calm); it flips each 8 bars. */
export const UNFOLD = Object.freeze({ half: 32, ease: 3, easeCalm: 10 });

/** How Calm the groove reads, 0 to 1, from the motion amount `am`: eased across `am` .4 to .6, so
 * the unfold and the morph widths never step when `am` crosses the middle inside an ease. */
export function calmness(am) {
  return 1 - smooth((am - 0.4) / 0.2);
}

/**
 * The stone rings' unfold, 0 upright to 1 leaning out, at beat `beat`: it flips each 8 bars (32
 * beats) and eases to its new side over a few beats, so it is continuous everywhere (out for 8
 * bars, back for 8, never a jump).
 */
export function unfold(beat, calm = 0) {
  const b = Math.max(0, Number.isFinite(beat) ? beat : 0);
  const k = Math.floor(b / UNFOLD.half);
  const f = (b - k * UNFOLD.half) / (UNFOLD.ease + (UNFOLD.easeCalm - UNFOLD.ease) * (+calm));
  const e = smooth(f);
  const was = k > 0 ? (k - 1) % 2 : 0;
  return was + ((k % 2) - was) * e;
}

/** The kinds world `world` of a seed's flight draws, four of the ten: a function of the seed and
 * the index alone. World 0, where every track opens, gets the sculpted four (obelisks, stone
 * rings, pillars and the lighthouse); later worlds take four of the ten from the seed. */
export function worldKinds(seed, world = 0) {
  if (world === 0) return [3, 5, 0, 2];
  const r = mulberry(hashStr(`kinds:${seed}:${world}`));
  return shuffle(KINDS.slice(), r).slice(0, 4);
}

/** The kinds the `beacon:<kind>` word `name` keeps (that one kind), else the world's four. */
export function kindsFor(name, seed, world = 0) {
  const id = name ? kindOfName(name) : null;
  return id === null ? worldKinds(seed, world) : [id];
}

/** The world a live frame shows: the director's index, 0 for a frame with no director (a still). */
export const worldOf = (frame) => frame?.director?.world ?? 0;

/** The steps the ground's ease (`ctx.land.mirror.groundEase`, 0 to 1: the grid's squash and the data's
 * rise while a journey moves them) is read in: the clusters follow it a step at a time. */
export const GROUND_STEPS = 32;

/** The ground's ease of the terrain on `ctx` as a whole step (`GROUND_STEPS` once it is at rest). */
export const groundKeyOf = (ctx) => Math.round((ctx.land?.mirror?.groundEase ?? 1) * GROUND_STEPS);

/** Whether the clusters are placed anew: a new seed, a new window of cells, a new terrain, a new
 * world (which draws other kinds) or a new step of the ground's ease. `placed` holds what the last
 * placement used (`first` null: none since a build). */
export function needsPlace(placed, {
  seed, first, terrain, world, ground = GROUND_STEPS,
}) {
  return seed !== placed.seed || first !== placed.first || terrain !== placed.terrain
    || world !== placed.world || ground !== (placed.ground ?? GROUND_STEPS);
}

/** Where a beam stands, in units: the pillars' (a base lift, a shortest and a longest length) and
 * the obelisks'. A beam's base rises off its source and its top climbs with the music, so the whole
 * beam moves, not only its top. */
export const BEAM = Object.freeze({
  pillar: Object.freeze({ min: 8, max: 240, lift: 50 }),
  obelisk: Object.freeze({ min: 4, max: 150, lift: 18 }),
});

/** The beams' first lengths: the pillars' (70 to 125 on the kick) and the obelisks'
 * (3 to 33 on the mids), for the range the new beams are measured against. */
export const LEGACY_BEAM = Object.freeze({
  pillar: (on) => 70 + 55 * on,
  obelisk: (sw) => 3 + 30 * sw,
});

/** A pillar's beam over its crystal's top: `y0` the base and `y1` the top, from the kick gate `on`,
 * the energy `E`, the surge `F` and a slow wobble `wob` (0 to 1) of the member. */
export function pillarBeam({ on, E, F = 0, wob = 0.5 }) {
  const d = clamp(0.1 + 0.5 * E + 0.5 * on + 0.3 * F) * (0.8 + 0.2 * wob);
  const y0 = BEAM.pillar.lift * d * d;
  return { y0, y1: y0 + BEAM.pillar.min + (BEAM.pillar.max - BEAM.pillar.min) * d };
}

/** An obelisk's beam over its top, from the sustained mids `sw` and the energy `E`. */
export function obeliskBeam({ sw, E, F = 0 }) {
  const d = clamp(0.1 + 0.9 * sw + 0.3 * E + 0.2 * F);
  const y0 = BEAM.obelisk.lift * d * d;
  return { y0, y1: y0 + BEAM.obelisk.min + (BEAM.obelisk.max - BEAM.obelisk.min) * d };
}

/** The bearing a crowd laser member's fan is centred on: toward the flight line `AIM_AHEAD` units
 * ahead of it (the flight runs toward -z along the river). */
const AIM_AHEAD = 40;
const aimedRot = (m, terrain) => Math.atan2(-AIM_AHEAD, (terrain.flightX ?? terrain.riverX)(m.z - AIM_AHEAD) - m.x);

/** The unit direction of a heading `yaw` and elevation `el`. */
const aim = (yaw, el) => [Math.cos(yaw) * Math.cos(el), Math.sin(el), Math.sin(yaw) * Math.cos(el)];

/** A crowd laser's heading at time `t`: it sweeps `+-0.9` rad around the member's bearing `rot`
 * (the second laser of a member, `side` -1, the other way) and sits low over the crowd in quiet
 * music, rising with the energy `E` and the kick `on`. Returns `{ yaw, el, len, dir }`. */
export function laserDir({ t, E, on, j, ph, rot, side }) {
  const d = clamp(0.5 * E + 0.7 * on);
  const yaw = rot + side * 0.9 * Math.sin(t * (0.5 + 0.6 * E) + ph + j * 0.6);
  const el = 0.04 + 0.95 * d;
  return { yaw, el, len: 70 + 50 * d, dir: aim(yaw, el) };
}

/** The apex height of an arc spanning `h`, over its ends: it rises and falls with the music. */
export function arcApex(h, { E, on, F = 0 }) {
  return 1 + 0.9 * h * clamp(0.5 * E + 0.8 * on + 0.3 * F);
}

/** A spotlight's heading at time `t`: it wanders in bearing (faster with the energy `E`) and in
 * elevation; the second light of a member (`slot` 1) turns the other way. */
export function spotDir({ t, E, ph, slot }) {
  const s = slot ? -1 : 1;
  const yaw = ph + s * t * (0.12 + 0.3 * E) + 0.8 * Math.sin(t * 0.17 + ph);
  const el = 0.35 + 0.9 * (0.5 + 0.5 * Math.sin(t * 0.23 + ph * 2 + slot * 2));
  return { yaw, el, len: 90, dir: aim(yaw, el) };
}

/** The strobe: the lamp `slot` of tower `j` is lit for `duty` of each 16th (`rate` a beat). */
export const STROBE = Object.freeze({ rate: 4, duty: 0.22 });
export const strobeOn = (beat, j, slot) => {
  const f = beat * STROBE.rate + slot * 0.25 + j * 0.37;
  return f - Math.floor(f) < STROBE.duty;
};

/** The lamp's level, 0 to 1, with the layer's amount `am` (1 full, below 1 calm) and whether the music is
 * live: full and live strobes on the 16ths, calm (and silence, pause, mute) holds the duty's mean steadily,
 * so nothing blinks at 8 Hz. */
export const strobeLit = (beat, j, slot, am = 1, live = true) => (am < 1 || !live ? STROBE.duty : +strobeOn(beat, j, slot));

/** The strobe is live while the director's beat events keep coming (the clock runs on in silence, pause and
 * mute, the events do not): `state.since` counts the seconds since the last one. */
export const STROBE_LIVE_S = 1.5;
export function strobeLive(state, dt, events) {
  state.since += dt;
  for (let i = 0; i < events.length; i++) if (events[i].type === 'beat') state.since = 0;
  return state.since < STROBE_LIVE_S;
}

/** Whether an event erupts: a drop's entry, or a peak in a drop, past the gap. No flash limit: it
 * erupts unless the director marked it no flash (`e.flash === false`, an explore effect outside
 * Full); a beat, a kick or a hat never erupts. */
export function erupts(e, { section, gapOk }) {
  const entry = e.type === 'section' && e.section === 'drop';
  const peak = e.type === 'peak' && section === 'drop';
  return (entry || peak) && gapOk && e.flash !== false;
}

/** The slice of the eruption pool the next eruption spawns into: a quarter of the `count` drawn,
 * rotating from `at`, so a new eruption never cuts the previous fountains off mid-flight (the
 * last three stay alive: particles live 1.6 to 3.4 s). Returns `{ start, n, next }`. */
export function eruptSlice(count, at) {
  const n = Math.max(1, Math.floor(count / POOLS.slices));
  const start = count > 0 ? at % count : 0;
  return { start, n, next: count > 0 ? (start + n) % count : 0 };
}

/** The most particles of the two pools drawn under the budget's share `q` and the caps. */
export function countsOf(q, caps) {
  const cap = caps?.maxParticles ?? 40000;
  const share = (n) => Math.max(1, Math.min(n, cap, Math.ceil(n * clamp(q, 0, 1))));
  return { eruptions: share(POOLS.eruptions), sparks: share(POOLS.sparks) };
}

/** The cells of the heights' table from its middle outward, ring by ring. */
let ringed = null;
function cellsOutward() {
  const n = BEACON.tableCells;
  const ring = (i) => Math.max(Math.abs((i % n) - n / 2), Math.abs(Math.floor(i / n) - n / 2));
  ringed ??= Uint16Array.from({ length: n * n }, (_, i) => i).sort((a, b) => ring(a) - ring(b) || a - b);
  return ringed;
}

/** No ground: what a cell of the table holds until its height is there, so nothing lands on it. */
const NO_GROUND = -1e4;

/** A table of the terrain's heights on a square grid of `BEACON.tableCells` cells of `BEACON.tableStep` around (`x`, `z`), row by
 * row, made from its middle outward: `{ values, more(count) }`, `more` the next `count` cells, whether any were left to make. */
export function heightTable(terrain, { x, z }) {
  const n = BEACON.tableCells;
  const step = BEACON.tableStep;
  const values = new Float32Array(n * n).fill(NO_GROUND);
  const x0 = x - (n * step) / 2;
  const z0 = z - (n * step) / 2;
  const order = cellsOutward();
  let at = 0;
  return {
    values,
    more(count) {
      const end = Math.min(order.length, at + count);
      if (at === end) return false;
      for (; at < end; at++) {
        const i = order[at];
        values[i] = terrain.height(x0 + (i % n) * step, z0 + Math.floor(i / n) * step);
      }
      return true;
    },
  };
}

/** The whole table at once. */
export function heightsOf(terrain, at) {
  const table = heightTable(terrain, at);
  table.more(Infinity);
  return table.values;
}

/** How many of its cells the table has as an eruption starts: a square of 40, more than its own particles can reach; and how many
 * come with each frame after, for the ones of the last eruptions that still fly further out. */
export const TABLE = Object.freeze({ first: 1600, more: 850 });

/** The cells (indices along the flight) that hold beacons for a camera at depth `z`. */
export function cellsAt(z) {
  const first = Math.max(0, Math.floor(-z / BEACON.cell)) - BEACON.behind;
  const out = [];
  for (let ci = Math.max(0, first); ci <= Math.max(0, first) + BEACON.ahead + BEACON.behind; ci++) {
    out.push(ci);
  }
  return out;
}

/** What a stone pillar's form is raised by in its shape's number (`cf`, a cluster or a spire, plus this). */
const STONE = 3;

/** The crystals: the weights of the forms (cluster, spire, shards; the shards only where the sky is open, else the other two
 * share the weight), the crystals a cluster and a field of shards hold, and the sky's open worlds. */
export const CRYSTAL = Object.freeze({
  weights: Object.freeze([0.35, 0.4, 0.25]),
  cluster: Object.freeze([2, 3]),
  shards: Object.freeze([3, 4]),
  open: Object.freeze(['ground', 'mirror', 'sky']),
});

/** Whether the sky is open in a world of kind `kind` (null, a world not named: yes). */
export const skyOpen = (kind) => kind == null || CRYSTAL.open.includes(kind);

/** The crystal form (an index of `CRYSTAL_FORMS`) a roll `roll` (0 to 1) picks; the shards need `open` sky. */
export function crystalFormOf(roll, open = true) {
  const w = CRYSTAL.weights;
  const total = open ? w[0] + w[1] + w[2] : w[0] + w[1];
  const x = roll * total;
  return x < w[0] ? 0 : x < w[0] + w[1] ? 1 : 2;
}

/** A crystal grows as the camera closes in, inside the view: from nothing at `GROW.far` units away to its whole size at
 * `GROW.near` (a member's own stagger `h`, 0 to 1, shifts it by up to `GROW.spread` units), eased out. Only the crystal's size
 * grows: its lamp and its beam stand from the far fog on, as before. */
export const GROW = Object.freeze({ far: 110, near: 40, spread: 20 });
export function growthOf(distance, h = 0) {
  const t = clamp((GROW.far + h * GROW.spread - distance) / (GROW.far - GROW.near));
  return 1 - (1 - t) * (1 - t) * (1 - t);
}

/** The facets' glints: the envelope `prev` decays at `GLINT.rate` a second, and each hat event of `events` raises it to
 * `level` (0 at Still: nothing glints). Nothing else raises it, so none rise in silence, pause or mute. */
export const GLINT = Object.freeze({ rate: 7 });
export function glintStep(prev, dt, events, level = 1) {
  if (!(level > 0)) return 0;
  let g = prev * Math.exp(-Math.max(0, dt) * GLINT.rate);
  for (let i = 0; i < events.length; i++) if (events[i].type === 'hat') g = Math.max(g, level);
  return g;
}

/** The beams' haze: the light a beam throws into the air about it grows with the air (the sky's fog and mist and the composite's
 * haze, `hazeOf`: 0.2 in clear air to 1.5 in thick haze), and its halo's half width at a share `t` of the beam's length is
 * `HALO.base + HALO.grow * t` units times that (a cone that opens along the beam). */
export const HALO = Object.freeze({ base: 0.2, grow: 0.9, share: 0.22 });
export { hazeOf };
export const haloHalf = (hz, t) => (HALO.base + HALO.grow * t) * hz;

/** A chimney's four lamps as shares of its height, the last at the top: the gaps between them are 1 + .5 cos(theta + k pi / 2)
 * of a quarter, so they never come out even (the widest gap is at least twice the narrowest), and `theta` is the chimney's own. */
export function chimneyLamps(theta) {
  const out = [0, 0, 0, 1];
  let at = 0;
  for (let k = 0; k < 3; k++) {
    at += (1 + 0.5 * Math.cos(theta + (k * Math.PI) / 2)) / 4;
    out[k] = at;
  }
  return out;
}

/** The phase of a chimney's lamp pattern: the cluster's `ph` and the member's index `j` (`tower` shifts it for the towers). */
export const chimneyTheta = (ph, j, tower = 0) => ph * 1.7 + j * 2.4 + tower * 1.3;

/** How lit a chimney's lamp `k` (0 the lowest) is at the bass level `bass` (0 to 1): the lamps come on from the bottom up as
 * the bass rises, each over a fifth of its range, and go out from the top down as it falls. */
export const CLIMB = Object.freeze({ first: 0.1, step: 0.2, width: 0.1 });
export function climbLevel(bass, k) {
  const at = CLIMB.first + CLIMB.step * k;
  return smooth((bass - (at - CLIMB.width)) / (2 * CLIMB.width));
}

/** How far a chimney's sparks are seen, units, and the share of the half field of view (the vertical one) a chimney's top must
 * lie inside, from the look direction. */
export const SPARK_VIEW = Object.freeze({ reach: 100, cone: 0.8 });

/** The top of the nearest chimney (a mast) whose top is in the view cone of the camera `cam` (`x`, `y`, `z`, `lookX`, `lookY`,
 * `lookZ`, `fov` in degrees; within `SPARK_VIEW.cone` of the half field of view of the look direction) between 14 and
 * `SPARK_VIEW.reach` units away, written into `out` (`{ x, y, z }`), or null. */
export function chimneyTopOf(members, cam, out = { x: 0, y: 0, z: 0 }) {
  const fx = cam.lookX - cam.x;
  const fy = (cam.lookY ?? cam.y) - cam.y;
  const fz = cam.lookZ - cam.z;
  const fl = Math.hypot(fx, fy, fz);
  if (!(fl > 1e-6)) return null;
  const cosCone = Math.cos(((cam.fov ?? 55) * Math.PI / 360) * SPARK_VIEW.cone);
  let best = null;
  let bd = SPARK_VIEW.reach * SPARK_VIEW.reach;
  for (const m of members) {
    if (m.kind !== 1) continue;
    const dx = m.x - cam.x;
    const dy = m.y + m.h - cam.y;
    const dz = m.z - cam.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 14 * 14 || d2 > bd) continue;
    const d3 = Math.sqrt(d2 + dy * dy);
    if ((dx * fx + dy * fy + dz * fz) / (d3 * fl) < cosCone) continue;
    bd = d2;
    best = m;
  }
  if (!best) return null;
  out.x = best.x;
  out.y = best.y + best.h;
  out.z = best.z;
  return out;
}

/** How a cluster's light is made: the palette, an RGB cycle, or spectral. */
const lightMode = (r) => (r < 0.55 ? 0 : r < 0.8 ? 1 : 2);

/**
 * The members of the clusters in cells `cells`, placed from `seed` on `terrain`: each member is
 * `{ kind, j, n, x, y, z, h, w, ph, rot, cx, cy, cz, lm, wet, shape }`. A cell holds one cluster
 * (or none); the same seed and cell give the same cluster. At most `BEACON.members` members.
 * `kinds` (default the world's four, `worldKinds(seed)`) are the kinds a cell draws from; `near`
 * (`{ z, kind }`) makes the cell of depth `z` hold a cluster of `kind` at `z` always. A pillar cluster takes a crystal form
 * (`cf`, an index of `CRYSTAL_FORMS`; `crystalform` forces one, `open` is whether the sky is open for the shards) and its
 * members' `w` is the crystal's size and `h` its height ratio; a mast cluster takes a silhouette (its `shape`, an index of
 * `CHIMNEY_FORMS`; `chimney` forces one).
 */
export function placeBeacons({
  seed, cells, terrain = FLAT, kinds = worldKinds(seed), near = null, open = true, crystalform = null, chimney = null, stone = false,
}) {
  const out = [];
  const ground = (x, z) => Math.max(terrain.height(x, z), 0);
  // places are ranked by the settled ground, so they do not move while the ground eases; heights stand on the current one
  const rank = terrain.rankHeight ?? terrain.height;
  const snap = (x, z, rad, r) => {
    let bx = x;
    let bz = z;
    let bh = rank(x, z);
    for (let k = 0; k < 5; k++) {
      const xx = x + (r() - 0.5) * rad * 2;
      const zz = z + (r() - 0.5) * rad * 2;
      const hh = rank(xx, zz);
      if (hh > bh) {
        bh = hh;
        bx = xx;
        bz = zz;
      }
    }
    return { x: bx, z: bz };
  };
  for (const ci of cells) {
    const r = mulberry(hashStr(`bc${seed}:${ci}`));
    let zc = -(ci * BEACON.cell + 20 + r() * 50);
    let kind = kinds[Math.floor(r() * kinds.length)];
    const here = near && ci === Math.floor(-near.z / BEACON.cell);
    if (here) {
      zc = near.z;
      kind = near.kind;
    }
    if (r() > 0.8 && !here) continue;
    const c0 = (terrain.flightX ?? terrain.riverX)(zc); // the flight line
    const side = r() < 0.5 ? -1 : 1;
    const RV = BEACON.river;
    let ax = c0 + side * (RV + r() * (kind === 2 ? 6 : 34));
    if (kind !== 4 && kind !== 5) {
      let best = -1e9;
      for (let k = 0; k < 6; k++) {
        const x = c0 + side * (RV + r() * (kind === 2 ? 6 : 34));
        const h = rank(x, zc);
        if (h > best) {
          best = h;
          ax = x;
        }
      }
    }
    const members = [];
    let cf = 0;
    // (no crystals here: the pillars are stone, which does not float)
    const bare = kind === 0 && (stone || growsCrystals(terrain, zc));
    if (kind === 0) {
      cf = crystalform !== null ? CRYSTAL_FORMS.indexOf(crystalform) : crystalFormOf(r(), open && !bare);
      if (cf === 0) {
        const n = CRYSTAL.cluster[0] + Math.floor(r() * (CRYSTAL.cluster[1] - CRYSTAL.cluster[0] + 1));
        const lead = snap(ax, zc, 2, r);
        for (let j = 0; j < n; j++) {
          const a = r() * TAU;
          const rr = 1.5 + r() * 2.8;
          const at = j === 0 ? lead : snap(lead.x + Math.cos(a) * rr, lead.z + Math.sin(a) * rr, 1.5, r);
          members.push(j === 0
            ? { x: lead.x, z: lead.z, h: 1.9 + r() * 0.5, w: 1.5 }
            : { x: at.x, z: at.z, h: 1 + r() * 1.1, w: 0.65 + r() * 0.4 });
        }
      } else if (cf === 1) {
        const s = snap(ax, zc, 2, r);
        members.push({ x: s.x, z: s.z, h: 3.1 + r() * 1.3, w: 1.3 });
      } else {
        const lead = snap(ax, zc, 2, r);
        for (let j = 0, n = CRYSTAL.shards[0] + Math.floor(r() * (CRYSTAL.shards[1] - CRYSTAL.shards[0] + 1)); j < n; j++) {
          const at = snap(lead.x + (r() - 0.5) * 20, lead.z + (r() - 0.5) * 20, 3, r);
          members.push({ x: at.x, z: at.z, h: 1.3 + r() * 0.7, w: 0.55 + r() * 0.35 });
        }
      }
    } else if (kind === 1) {
      for (let j = 0, n = 2 + Math.floor(r() * 2); j < n; j++) {
        const s = snap(ax + (r() - 0.5) * 40, zc + (r() - 0.5) * 40, 6, r);
        members.push({ x: s.x, z: s.z, h: 6 + r() * 5, w: 0 });
      }
    } else if (kind === 2) {
      members.push({ x: ax, z: zc, h: 5 + r() * 3, w: 0 });
    } else if (kind === 3) {
      for (let j = 0, n = 3 + Math.floor(r() * 2); j < n; j++) {
        const s = snap(ax + (r() - 0.5) * 22, zc + (r() - 0.5) * 22, 3, r);
        members.push({ x: s.x, z: s.z, h: 3.5 + r() * 4, w: 0.7 + r() * 0.6 });
      }
    } else if (kind === 4) {
      for (const sd of [-1, 1]) {
        for (let j = 0; j < 18; j++) {
          const z = zc - j * 4.5;
          members.push({ x: terrain.riverX(z) + sd * RV * 0.7, z, h: 0, w: sd, rw: true });
        }
      }
    } else if (kind === 5) {
      const cx = c0 + side * (RV + 2.6 + r() * 14);
      for (let j = 0; j < 9; j++) {
        const a = (j / 9) * TAU;
        members.push({
          x: cx + Math.cos(a) * 7.5, z: zc + Math.sin(a) * 7.5, h: 2.2 + r() * 1.6, w: 0,
        });
      }
    } else if (kind === 6) {
      // a row of laser heads across the crowd's side of the flight
      for (let j = 0; j < 5; j++) {
        members.push({ x: ax + (r() - 0.5) * 6, z: zc + (j - 2) * 5, h: 0, w: 0 });
      }
    } else if (kind === 8) {
      for (let j = 0, n = 2 + Math.floor(r() * 2); j < n; j++) {
        const s = snap(ax + (r() - 0.5) * 30, zc + (r() - 0.5) * 30, 4, r);
        members.push({ x: s.x, z: s.z, h: 9 + r() * 8, w: 0 });
      }
    } else if (kind === 9) {
      // an arc starts at each member and lands `h` away, along the member's own bearing
      for (let j = 0; j < 4; j++) {
        members.push({ x: ax + (r() - 0.5) * 10, z: zc + (j - 1.5) * 11, h: 14 + r() * 18, w: 0 });
      }
    } else {
      for (let j = 0, n = 2 + Math.floor(r() * 2); j < n; j++) {
        const s = snap(ax + (r() - 0.5) * 36, zc + (r() - 0.5) * 36, 5, r);
        members.push({ x: s.x, z: s.z, h: 0, w: 0 });
      }
    }
    if (out.length + members.length > BEACON.members) continue;
    const lm = lightMode(r());
    const ph = r() * TAU;
    let shape = Math.floor(r() * (SHAPE_LISTS[kind] ?? [0]).length);
    if (kind === 0) shape += 4 * (cf + (bare ? STONE : 0));
    if (kind === 1 && chimney !== null) shape = CHIMNEY_FORMS.indexOf(chimney);
    let sx = 0;
    let sz = 0;
    for (const m of members) {
      sx += m.x;
      sz += m.z;
    }
    const cx = sx / members.length;
    const cz = sz / members.length;
    const cy = ground(cx, cz);
    members.forEach((m, j) => {
      const y = ground(m.x, m.z) + (m.rw ? 0.25 : 0);
      out.push({
        kind,
        j,
        n: members.length,
        x: m.x,
        y,
        z: m.z,
        h: m.h,
        w: m.w,
        ph,
        rot: kind === 6 ? (r(), aimedRot(m, terrain)) : r() * TAU,
        cx,
        cy,
        cz,
        lm,
        wet: Math.abs(m.x - terrain.riverX(m.z)) < 18 ? 1 : 0,
        shape,
        cf,
        stone: bare,
      });
    });
  }
  return out;
}

/** The bit layout of a member's integers packed in one float (exact below 2^24): the kind (3 bits,
 * and a high bit that adds 8 for the new kinds, 8 to 10), the light mode (2), whether it stands by
 * the water (1), the width class (5), the index in its cluster (6) and the cluster's size (6). */
export const BITS = Object.freeze({ kind: 0, lm: 3, wet: 5, wq: 6, j: 11, n: 17, kindHi: 23 });

/** The width class of `w` (a width of 0.7 to 1.3, or a side, -1 or 1). */
export const widthClass = (w) => Math.round((w + 1) * 10);

/** The integers of a member as one float. */
export const packInts = (m) => (m.kind & 7) + (m.kind >> 3) * 2 ** BITS.kindHi
  + m.lm * 2 ** BITS.lm + m.wet * 2 ** BITS.wet
  + widthClass(m.w) * 2 ** BITS.wq + m.j * 2 ** BITS.j + m.n * 2 ** BITS.n;

/**
 * The arrays the compute passes read, `slots` copies of each member (a pass reads its own element's
 * index, so a member that several slots draw is written once per slot). `a` holds `x, y, z, rot`;
 * `b` holds `ints` (`packInts`), `ph`, `shape` (its start in the kind's list) and `h`. A slot with
 * no member has kind 7, which nothing draws. Two arrays only: the WebGL2 backend runs a pass over at most four
 * storage buffers in all, and a pass writes one or two.
 */
export function packStatic(members, slots) {
  const n = BEACON.members * slots;
  const arrays = { a: new Float32Array(n * 4), b: new Float32Array(n * 4) };
  for (let i = 0; i < BEACON.members; i++) {
    const m = members[i];
    for (let s = 0; s < slots; s++) {
      const o = (i * slots + s) * 4;
      if (!m) {
        arrays.b[o] = 7;
        continue;
      }
      arrays.a.set([m.x, m.y, m.z, m.rot], o);
      arrays.b.set([packInts(m), m.ph, m.shape, m.h], o);
    }
  }
  return arrays;
}

/** The arrays of beams that are held by a land (kind 11, proto/mix-stand.js), rewritten every frame: `a` holds `x, y, z, level`; `b` holds the
 * integers (`f`, a beam's place between the set's colours, in the cluster's index; its width in quarters of a unit in the cluster's size; how many times
 * as wide its end is, in quarters, in the width class; whether it keeps its whole length, in the water's bit), `yaw`, `el` and its length. */
export function packHeld(beams, slots, arrays) {
  beams.forEach((m, i) => {
    const ints = packInts({
      kind: 11, lm: 0, wet: m.whole ? 1 : 0, w: clamp(Math.round(m.end * 4), 0, 31) / 10 - 1, j: Math.round(m.f * HELD), n: clamp(Math.round(m.w * 4), 1, 63),
    });
    for (let s = 0; s < slots; s++) {
      arrays.a.set([m.x, m.y, m.z, m.level], (i * slots + s) * 4);
      arrays.b.set([ints, m.yaw, m.el, m.h], (i * slots + s) * 4);
    }
  });
}
const HELD = 47;

/** The place across a beam at a fragment, 0 to 1 over the width `drawn` there, from the corner's side `side` (-0.5 or 0.5) and the quad's width `quad` at that
 * corner: by the distance from the axis, or the light of a beam wider at one end breaks where the quad's two triangles meet. */
export const beamPlace = (S, side, quad, drawn) => S.varying(side.mul(quad), 'beamAcross').div(drawn).add(0.5);

/** The terrain of the context (flat until the land layer sets one). */
const terrainOf = (ctx) => ctx.terrain ?? FLAT;

/** The factory of the layer. */
export const beaconsLayer = (ctx) => {
  const {
    T, S, lib, u, caps, gpu,
  } = ctx;
  const {
    float, vec2, vec3, vec4, uniform, mix, select, If, Fn, floor, fract, sin, cos, exp, pow, max, min,
    abs, length, reflect,
    smoothstep, normalize, cross, dot, mod, instanceIndex, positionGeometry,
  } = S;
  /** `unfold` as nodes: `bt` the beat, `calm` the 0 to 1 node of `calmness`. */
  const unfoldNode = (bt, calm) => {
    const k = floor(bt.div(UNFOLD.half));
    const f = bt.sub(k.mul(UNFOLD.half)).div(mix(float(UNFOLD.ease),
      float(UNFOLD.easeCalm), calm));
    const was = select(k.greaterThan(0.5), mod(k.add(1), 2), float(0));
    return mix(was, mod(k, 2), smoothstep(0, 1, S.clamp(f, 0, 1)));
  };
  /** `calmness(am)` as nodes. */
  const calmNode = () => {
    const t = smoothstep(0.4, 0.6, bu.am);
    return float(1).sub(t);
  };
  /** Of a tower's lamp at the place `f` in its flash: whether it is lit (`strobeOn`), and how far its light goes up and down. */
  const flashAt = (f) => [
    select(bu.am.lessThan(1).or(bu.lv.lessThan(0.5)), float(STROBE.duty), select(f.lessThan(STROBE.duty), float(1), float(0))),
    bu.am.mul(0.75).add(0.25),
  ];
  const M = BEACON.members;
  const object = new T.Group();
  const U = (v = 0) => uniform(v);
  /** The groove and the section as the passes read them, written each frame. */
  const bu = {
    kk: U(), sn: U(), ht: U(), dn: U(), E: U(0.3), bt: U(), bp: U(), kn: U(), sqn: U(), sus: U(),
    bg: U(0.55), am: U(1), lv: U(), drop: U(), F: U(), sK: U(), sN: U(), sH: U(), sD: U(), sU: U(),
    bs: U(), gl: U(), cx: U(), cz: U(), air: U(),
  };
  const spec = ctx.audio;

  // ------------------------------------------------------------------ the beacons' passes
  // The WebGL2 backend runs a pass over at most four storage buffers in all (inputs and outputs),
  // so each pass reads the two static arrays of its slots and writes one or two buffers; the
  // nodes of a slot's draw are built once per pass from the same function.
  const statics = (slots) => ({
    a: lib.cpuBuffer(M * slots, 'vec4'), b: lib.cpuBuffer(M * slots, 'vec4'),
  });
  const st = { body: statics(2), lamp: statics(4), beam: statics(2) };
  const out = {
    bodyP: lib.computeBuffer(M * 2, 'vec4'),
    bodyQ: lib.computeBuffer(M * 2, 'vec4'),
    bodyC: lib.computeBuffer(M * 2, 'vec4'),
    bodyS: lib.computeBuffer(M * 2, 'vec4'),
    lampP: lib.computeBuffer(M * 4, 'vec4'),
    lampSz: lib.computeBuffer(M * 4, 'float'),
    lampC: lib.computeBuffer(M * 4, 'vec4'),
    lampR: lib.computeBuffer(M * 4, 'float'),
    beamS: lib.computeBuffer(M * 2, 'vec4'),
    beamE: lib.computeBuffer(M * 2, 'vec4'),
    beamC: lib.computeBuffer(M * 2, 'vec4'),
  };

  /** The colour of a hue, saturation .95 and lightness .6, through the sRGB curve. */
  const hue = (h) => {
    const a = 0.38;
    const f = (n) => {
      const k = mod(float(n).add(h.mul(12)), 12);
      return float(0.6).sub(float(a).mul(max(-1, min(min(k.sub(3), float(9).sub(k)), 1))));
    };
    return vec3(f(0), f(8), f(4)).pow(2.2);
  };
  /** The palette's six lights, lifted. */
  const kc = (i) => mix(u.colA, u.colB, i / 5).mul(1.5);

  /**
   * The light of member `j` of `n` in a cluster of mode `lm` (0 palette `pal`, 1 RGB cycle, 2
   * spectral) and its spectral position (-1 when the light is not spectral); `alt` shifts the hue.
   */
  const light = ({ lm, j, n, ph, pal, alt = 0 }) => {
    const f = select(n.greaterThan(1), j.div(max(n.sub(1), 1)), float(0.5));
    const shift = float(alt);
    const cyc = hue(fract(
      u.time.mul(0.09).mul(bu.am).add(j.mul(0.13)).add(ph).add(shift.mul(0.33)),
    ));
    const sp = hue(f.mul(0.78).add(shift.mul(0.04)));
    const rgb = select(lm.lessThan(0.5), pal, select(lm.lessThan(1.5), cyc, sp));
    return { rgb, spec: select(lm.greaterThan(1.5), f, float(-1)) };
  };

  /** What every pass reads of a slot's statics, and the drives of each kind. */
  const reads = (set, slots) => {
    const i = instanceIndex;
    const a = set.a.element(i);
    const b = set.b.element(i);
    const bits = (shift, width) => mod(floor(b.x.div(2 ** shift)), 2 ** width);
    const slot = float(i).mod(slots);
    const g = bu.bg.mul(bu.E.mul(0.75).add(0.45));
    const am = bu.am;
    const kind = bits(BITS.kind, 3).add(bits(BITS.kindHi, 1).mul(8));
    const j = bits(BITS.j, 6);
    const n = bits(BITS.n, 6);
    const w = bits(BITS.wq, 5).div(10).sub(1);
    const gateK = select(
      bu.drop.greaterThan(0.5).and(wholeMod(S, bu.kn, max(n, 1)).notEqual(j)), bu.kk.mul(0.15), bu.kk,
    );
    const th = bu.bp.mul(TAU).add(b.y);
    const sw = bu.sus.mul(float(1).sub(u.flat.mul(0.5)));
    const sq = wholeMod(S, bu.sqn, max(n, 1));
    const on5 = select(sq.equal(j), bu.sn, float(0));
    const run = max(n.div(2), 1);
    const jj = wholeMod(S, j, run);
    const chase = fract(bu.bt).mul(run);
    const dd = mod(mod(chase.sub(jj), run).add(run), run);
    return {
      x: a.x, y: a.y, z: a.z, rot0: a.w, kind, j, n, ph: b.y, h: b.w, w,
      lm: bits(BITS.lm, 2), wet: bits(BITS.wet, 1), shape: b.z, slot, g, am, gateK, th, sw, sq,
      on5, run, jj, dd,
      k0: gateK.mul(1.6).add(0.18).mul(g).add(bu.F.mul(1.5)),
      k2: float(0.4).add(bu.E.mul(0.5)).add(bu.dn.mul(1.1)).mul(g).add(bu.F.mul(1.5)),
      k3: sw.mul(2).add(0.15).mul(g).add(bu.F.mul(1.5)).add(bu.kk.mul(g).mul(0.5)),
      k5: on5.mul(1.8).add(0.12).add(bu.dn.mul(0.6).mul(bu.E)).mul(g).add(bu.F.mul(1.2)),
      k4: exp(dd.mul(-0.8)).mul(bu.kk.mul(1.2).add(0.5).add(bu.E.mul(0.3))).add(0.1).mul(g)
        .add(bu.F),
    };
  };

  /** A hash of a member's index and its cluster's phase, 0 to 1 (the member's own seed in the passes). */
  const hashOf = (j, ph) => fract(sin(j.mul(12.9898).add(ph.mul(78.233))).mul(43758.5453));
  /** `growthOf` as nodes: the member `r` at `hj` (its stagger), 0 to 1 as the camera closes in. */
  const growNode = (r, hj) => {
    const away = length(vec2(r.x.sub(bu.cx), r.z.sub(bu.cz)));
    const t = S.clamp(float(GROW.far).add(hj.mul(GROW.spread)).sub(away).div(GROW.far - GROW.near), 0, 1);
    const q = float(1).sub(t);
    return float(1).sub(q.mul(q).mul(q));
  };
  /** The pillars' crystal of a member `r`: its form (0 cluster, 1 spire, 2 shards), its size (swelling on the kick, scaled
   * by the member's own size and grown as the camera closes in), the lift of a floating shard (bobbing with the energy), the
   * lean and the top the lamp and the beam stand on. */
  const pillarOf = (r) => {
    const cf = floor(r.shape.div(4));
    const stone = cf.greaterThan(2.5);
    const shard = cf.greaterThan(1.5).and(stone.not());
    const hj = hashOf(r.j, r.ph);
    // (a stone pillar stands whole from the start: it is the crystals that grow)
    const grow = select(stone, float(1), growNode(r, hj));
    const swell = bu.F.mul(0.3).add(bu.am.mul(r.gateK).mul(0.55)).add(1);
    const size = swell.mul(2.1).mul(r.w).mul(grow);
    const bob = sin(u.time.mul(0.6).add(hj.mul(TAU))).mul(0.5).add(0.5)
      .mul(bu.E.mul(1.4).add(0.5)).mul(bu.am);
    const lift = select(shard, hj.mul(6).add(3).add(bob), float(0));
    const lean = hj.sub(0.5).mul(0.7);
    const spin = sin(u.time.mul(0.3).add(hj.mul(5))).mul(0.25).mul(bu.am);
    const tilt = select(shard, lean.mul(1.6).add(spin), select(r.j.greaterThan(0.5), lean, float(0)));
    return {
      cf, shard, stone, size, lift, tilt, top: r.y.add(lift).add(size.mul(r.h)),
      mid: r.y.add(lift).add(size.mul(r.h).mul(0.5)),
    };
  };
  /** A chimney's four lamps as shares of its height (`chimneyLamps` as nodes), from the phase `theta`. */
  const lampsAt = (theta, k) => {
    let at = float(0);
    for (let i = 0; i <= k && i < 3; i++) at = at.add(cos(theta.add(i * Math.PI / 2)).mul(0.5).add(1).div(4));
    return k >= 3 ? float(1) : at;
  };
  /** `climbLevel` as nodes: how lit lamp `k` is at the bass level `bs`. */
  const climbNode = (k) => {
    const at = CLIMB.first + CLIMB.step * k;
    const t = S.clamp(bu.bs.sub(at - CLIMB.width).div(2 * CLIMB.width), 0, 1);
    return t.mul(t).mul(float(3).sub(t.mul(2)));
  };

  /** The nodes of a body slot, as variables set by the kind's block: `P` the place and size, `Q`
   * the turn, the height ratio, the tilt and the unfold, `C` the light, `Sx` the two shapes
   * (a * 8 + b), the morph between them, the twist and the spectral slice. */
  const bodyNodes = () => {
    const r = reads(st.body, 2);
    const phrase = floor(bu.bt.div(16));
    // linear: the shader eases it once (and takes sin(pi * m) of it); 3 beats in Calm
    const calmOf = calmNode();
    const mt = S.clamp(bu.bt.sub(phrase.mul(16)).div(mix(float(1.25), float(3),
      calmOf)), 0, 1);
    // the kind's list of shapes: the shape of the phrase before, the one now, and the morph
    const pick = (list, i) => {
      let node = float(list[list.length - 1]);
      for (let k = list.length - 2; k >= 0; k--) {
        node = select(i.lessThan(k + 0.5), float(list[k]), node);
      }
      return node;
    };
    const idAt = (i) => select(r.kind.equal(0), pick(SHAPE_LISTS[0], i),
      select(r.kind.equal(3), pick(SHAPE_LISTS[3], i), select(r.kind.equal(5),
        pick(SHAPE_LISTS[5], i), select(r.kind.equal(1), float(SHAPE_LISTS[1][0]),
          select(r.kind.equal(2), float(SHAPE_LISTS[2][0]), float(SHAPE_LISTS[4][0]))))));
    const len = select(r.kind.equal(0), float(2), select(r.kind.equal(3), float(4),
      select(r.kind.equal(5), float(3), float(1))));
    const now = r.shape.add(phrase);
    const shape = {
      a: idAt(wholeMod(S, now.add(len).sub(1), len)), b: idAt(wholeMod(S, now, len)),
      m: select(len.greaterThan(1.5), mt, float(0)),
    };
    const fixed = (id) => ({ a: float(id), b: float(id), m: float(0) });
    const P = vec4(0).toVar();
    const Q = vec4(0).toVar();
    const C = vec4(0).toVar();
    const Sx = vec4(0, 0, 0, -1).toVar();
    const gate = mix(float(1), float(1).div(max(r.n, 1)), bu.drop);
    const put = (size, lift, hR, tilt, twist, unfoldBy, rot, lit, glow, sh = shape) => {
      P.assign(vec4(r.x, r.y.add(lift), r.z, size));
      Q.assign(vec4(rot, hR, tilt, unfoldBy));
      C.assign(vec4(lit.rgb, glow));
      Sx.assign(vec4(sh.a.mul(16).add(sh.b), sh.m, twist, lit.spec));
    };
    const first = r.slot.lessThan(0.5);
    // pillars: crystals (a cluster, a spire or floating shards) that grow in as the camera closes, swell on their kick and
    // turn; only the shards' form morphs between a crystal and an octahedron
    If(r.kind.equal(0).and(first), () => {
      const pc = pillarOf(r);
      const form = {
        // (stone: a monolith for a cluster's members, an obelisk for a spire)
        a: select(pc.stone, select(pc.cf.greaterThan(3.5), float(4), float(1)), select(pc.shard, shape.a, float(0))),
        b: select(pc.stone, select(pc.cf.greaterThan(3.5), float(4), float(1)), select(pc.shard, shape.b, float(0))),
        m: select(pc.shard, shape.m, float(0)),
      };
      put(pc.size, pc.lift, r.h, pc.tilt, select(pc.shard, r.gateK.mul(bu.am).mul(0.4), float(0)),
        r.gateK.mul(bu.am).mul(0.25),
        r.rot0.add(bu.am.mul(u.time.mul(0.25).add(bu.sK.mul(7).mul(gate)))),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(0) }), r.k0.mul(1.3).add(0.3), form);
    });
    // masts (the chimneys): a shaft of one of three silhouettes (slim, stacked, twisted), its four lamps lit from the bottom up
    // as the bass rises; the lamp phase rides in the glow slot
    If(r.kind.equal(1).and(first), () => {
      const idx = mod(r.shape, 3);
      const id = idx.add(6);
      put(r.h.mul(0.125), float(0), float(8), float(0), select(idx.equal(2), float(0.5), float(0)), float(0),
        r.rot0,
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(3), alt: 1 }),
        r.ph.mul(1.7).add(r.j.mul(2.4)), { a: id, b: id, m: float(0) });
    });
    // the lighthouse: a tower with a lantern that flashes on the downbeat
    If(r.kind.equal(2).and(first), () => {
      put(r.h.div(3.1), 0, float(3.1), float(0), float(0), float(0), r.ph,
        { rgb: kc(5), spec: float(-1) }, r.g.mul(0.2).add(0.12), fixed(1));
    });
    If(r.kind.equal(2).and(first.not()), () => {
      const s2 = bu.dn.mul(bu.am).mul(0.3).add(1).mul(1.5);
      put(s2, r.h.sub(0.35), float(1.05), float(0), float(0), bu.dn.mul(bu.am).mul(0.3),
        r.rot0.add(bu.am.mul(u.time.mul(0.3).add(bu.sD.mul(3)))),
        light({ lm: r.lm, j: float(0), n: float(1), ph: r.ph, pal: kc(2) }),
        r.k2.mul(1.6).add(0.5), fixed(3));
    });
    // strobing towers: a thin monolith with a lantern that flashes on the 16ths
    If(r.kind.equal(8).and(first), () => {
      put(r.h.div(3.1), 0, float(3.1), float(0), float(0), float(0), r.ph,
        { rgb: kc(4), spec: float(-1) }, r.g.mul(0.2).add(0.1), fixed(1));
    });
    // obelisks: monuments that grow and turn with sustained mids
    If(r.kind.equal(3).and(first), () => {
      const s3 = bu.F.mul(0.15).add(bu.kk.mul(bu.am).mul(0.28)).add(1).mul(r.w).mul(2.5);
      const hR = r.h.mul(r.sw.mul(bu.am).mul(1.1).add(1)).div(s3);
      put(s3, 0, hR, float(0), r.sw.mul(bu.am).mul(0.35), float(0),
        r.rot0.add(bu.am.mul(u.time.mul(0.15).add(bu.sU.mul(1.4)).add(bu.sN.mul(4)))),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(3) }), r.k3.mul(1.3).add(0.3));
    });
    // stones: lift and spin on their snare, lean out over eight bars
    If(r.kind.equal(5).and(first), () => {
      const s5 = r.on5.mul(bu.am).mul(0.2).add(1).mul(1.8);
      const un = unfoldNode(bu.bt, calmNode());
      const tilt = un.mul(0.5).mul(select(mod(r.j, 2).greaterThan(0.5), float(1), float(-1)));
      put(s5, r.on5.mul(bu.am).mul(1.1), r.h.mul(1.1).div(s5), tilt, r.on5.mul(bu.am).mul(0.2),
        un.mul(0.6),
        r.rot0.add(r.j.div(r.n).mul(TAU)).add(bu.am.mul(u.time.mul(0.08).add(bu.sN.mul(6)))),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(5) }), r.k5.mul(1.4).add(0.2));
    });
    return { P, Q, C, Sx };
  };

  /** The colour of a beam a land holds: from the set's first light over its second to its accent, by the beam's own place. */
  const heldLight = (r) => {
    const f = r.j.div(HELD).mul(2);
    return mix(mix(u.colA, u.colB, S.clamp(f, 0, 1)), u.colAccent, S.clamp(f.sub(1), 0, 1)).mul(1.5);
  };
  /** The nodes of a lamp slot: `P` the place, `Z` the size, `C` the light, `R` the reflection's
   * size (0 away from the water). */
  const lampNodes = () => {
    const r = reads(st.lamp, 4);
    const P = vec4(0).toVar();
    const Z = float(0).toVar();
    const C = vec4(0, 0, 0, -1).toVar();
    const lamp = (at, size, inten, lit) => {
      P.assign(vec4(r.x, at, r.z, 0));
      Z.assign(size);
      C.assign(vec4(lit.rgb.mul(inten), lit.spec));
    };
    const s0 = r.slot.lessThan(0.5);
    // pillars: a lamp on the top of every crystal (a floating shard cluster has one, on its lead)
    If(r.kind.equal(0).and(s0), () => {
      const pc = pillarOf(r);
      If(pc.shard.not().or(r.j.lessThan(0.5)), () => {
        lamp(select(pc.shard, pc.mid, pc.top), r.gateK.mul(bu.am).mul(1.6).add(1.3),
          r.k0.mul(3.5).add(0.6), light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(0) }));
      });
    });
    // masts: four lamps up the shaft at uneven heights, each on its own level of the bass; the hats' chaser still runs through them
    If(r.kind.equal(1), () => {
      const theta = r.ph.mul(1.7).add(r.j.mul(2.4));
      const top = r.slot.equal(3);
      const chase = select(mod(floor(bu.bt.mul(4)).add(r.j), 4).equal(r.slot), bu.ht, float(0));
      let lvl = climbNode(0);
      let at = lampsAt(theta, 0);
      for (let k = 1; k < 4; k++) {
        lvl = select(r.slot.greaterThan(k - 0.5), climbNode(k), lvl);
        at = select(r.slot.greaterThan(k - 0.5), lampsAt(theta, k), at);
      }
      const lit = lvl.mul(chase.mul(bu.am).mul(0.9).add(1));
      lamp(r.y.add(r.h.mul(at)), lit.mul(1.4).add(0.5),
        lit.mul(2.8).add(0.12).mul(r.g).add(bu.F.mul(lvl)).mul(2),
        light({
          lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: select(top, kc(3), kc(1)),
          alt: select(top, float(1), float(0)),
        }));
    });
    If(r.kind.equal(2).and(s0), () => {
      lamp(r.y.add(r.h).add(0.5), bu.dn.mul(bu.am).mul(2).add(3), r.k2.mul(2.8).add(1),
        light({ lm: r.lm, j: float(0), n: float(1), ph: r.ph, pal: kc(2) }));
    });
    If(r.kind.equal(3).and(s0), () => {
      lamp(r.y.add(0.4), r.sw.mul(3).add(3), r.k3.mul(1.6),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(5), alt: 1 }));
    });
    If(r.kind.equal(4).and(s0), () => {
      lamp(r.y, float(0.9), r.k4.mul(2.2),
        light({
          lm: r.lm, j: r.jj, n: r.run, ph: r.ph, pal: select(r.w.lessThan(0), kc(4), kc(0)),
          alt: select(r.w.greaterThan(0), float(1), float(0)),
        }));
    });
    If(r.kind.equal(5).and(s0), () => {
      lamp(r.y.add(0.3), r.on5.mul(bu.am).mul(2).add(2.4), r.k5.mul(1.5),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(1), alt: 1 }));
    });
    // laser heads: a small lamp on the kick
    If(r.kind.equal(6).and(s0), () => {
      lamp(r.y.add(1.8), r.gateK.mul(bu.am).mul(1.4).add(1.2), r.k0.mul(1.6).add(0.4),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(1), alt: 1 }));
    });
    // towers: four lamps up the shaft strobing a 16th apart, white-hot (`strobeOn`)
    If(r.kind.equal(8), () => {
      const f = fract(bu.bt.mul(STROBE.rate).add(r.slot.mul(0.25)).add(r.j.mul(0.37)));
      const [lit, amp] = flashAt(f);
      const at = lampsAt(r.ph.mul(1.7).add(r.j.mul(2.4)).add(1.3), 0);
      let hAt = at;
      for (let k = 1; k < 4; k++) {
        hAt = select(r.slot.greaterThan(k - 0.5), lampsAt(r.ph.mul(1.7).add(r.j.mul(2.4)).add(1.3), k), hAt);
      }
      lamp(r.y.add(r.h.mul(hAt)), lit.mul(amp).mul(2.4).add(1.1),
        lit.mul(amp).mul(3.2).add(0.2).mul(r.g).add(bu.F.mul(1.5)),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(4), alt: r.slot }));
    });
    // arcs: a lamp at each end and one at the apex
    If(r.kind.equal(9).and(r.slot.lessThan(2.5)), () => {
      const on = r.gateK.mul(bu.am);
      const d = S.clamp(bu.E.mul(0.5).add(on.mul(0.8)).add(bu.F.mul(0.3)), 0, 1);
      const along = select(r.slot.lessThan(0.5), float(0), select(r.slot.lessThan(1.5), float(1),
        float(0.5)));
      const up = select(r.slot.greaterThan(1.5), d.mul(r.h).mul(0.9).add(1), float(0.6));
      P.assign(vec4(r.x.add(cos(r.rot0).mul(r.h).mul(along)), r.y.add(up),
        r.z.add(sin(r.rot0).mul(r.h).mul(along)), 0));
      Z.assign(on.mul(1.6).add(2));
      C.assign(vec4(light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(2), alt: 1 }).rgb
        .mul(r.k2.mul(1.8).add(0.3)), -1));
    });
    // spotlights: a lamp at the foot
    If(r.kind.equal(10).and(s0), () => {
      lamp(r.y.add(0.6), float(3), r.k2.mul(1.6).add(0.3),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(3) }));
    });
    // beams a land holds: a lamp at the foot, as bright as the beam
    If(r.kind.equal(11).and(s0).and(r.rot0.greaterThan(0.01)), () => {
      lamp(r.y.add(0.3), r.rot0.mul(0.6).add(0.6).mul(S.min(r.n.mul(0.25), 0.7).add(1.2)), r.rot0.mul(1.8), { rgb: heldLight(r), spec: float(-1) });
    });
    // the ring's own heart lamp, once per cluster: the ring's centre is its first stone's place
    // less the ring's radius
    If(r.kind.equal(5).and(r.slot.equal(1)).and(r.j.equal(0)), () => {
      const lit = bu.dn.greaterThan(0.05).or(bu.F.greaterThan(0.05));
      P.assign(vec4(r.x.sub(7.5), r.y.add(0.5), r.z, 0));
      Z.assign(select(lit, float(3.5), float(0)));
      C.assign(vec4(kc(5).mul(bu.dn.mul(bu.E).mul(r.g).add(bu.F).mul(2.8)), -1));
    });
    const wet = select(
      Z.greaterThan(0).and(r.wet.greaterThan(0.5)).and(P.y.greaterThan(0.3)), Z, float(0),
    );
    return { P, Z, C, R: wet };
  };

  /** The nodes of a beam slot: `A` its start and width, `B` its end and width, `C` its light. */
  const beamNodes = () => {
    const r = reads(st.beam, 2);
    const A = vec4(0).toVar();
    const B = vec4(0).toVar();
    const C = vec4(0).toVar();
    const first = r.slot.lessThan(0.5);
    const beam = (x0, y0, z0, w0, x1, y1, z1, w1, lit, k) => {
      A.assign(vec4(x0, y0, z0, w0));
      B.assign(vec4(x1, y1, z1, w1));
      C.assign(vec4(lit.rgb.mul(k), lit.spec));
    };
    const unit = (x) => S.clamp(x, 0, 1);
    /** A heading as a unit direction: `aimNode(yaw, el)` (the nodes of `aim`). */
    const aimNode = (yaw, el) => vec3(cos(yaw).mul(cos(el)), sin(el), sin(yaw).mul(cos(el)));
    // pillars: the beam's base rises off the crystal and its top climbs with the music (`pillarBeam`); the shards carry none
    If(r.kind.equal(0).and(first), () => {
      const pc = pillarOf(r);
      If(pc.shard.not(), () => {
        const top = pc.top;
        const on = r.gateK.mul(bu.am);
        const wob = sin(u.time.mul(0.4).add(r.ph)).mul(0.5).add(0.5);
        const d = unit(bu.E.mul(0.5).add(on.mul(0.5)).add(bu.F.mul(0.3)).add(0.1))
          .mul(wob.mul(0.2).add(0.8));
        const y0 = top.add(d.mul(d).mul(BEAM.pillar.lift));
        beam(r.x, y0, r.z, on.mul(0.9).add(0.6), r.x,
          y0.add(d.mul(BEAM.pillar.max - BEAM.pillar.min).add(BEAM.pillar.min)), r.z,
          on.mul(3).add(1.8).add(d.mul(3)),
          light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(0) }), r.k0.mul(2.6));
      });
    });
    // masts: a plume of light over the top that stands as high as the bass climbs
    If(r.kind.equal(1).and(first), () => {
      const top = r.y.add(r.h);
      beam(r.x, top, r.z, float(0.16), r.x, top.add(bu.bs.mul(26).add(3)), r.z, float(0.7).add(bu.bs.mul(0.9)),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(3), alt: 1 }), bu.bs.mul(0.9).add(0.12).mul(r.g));
    });
    If(r.kind.equal(2), () => {
      const top = r.y.add(r.h).add(0.5);
      const lit = light({ lm: r.lm, j: float(0), n: float(1), ph: r.ph, pal: kc(2) });
      If(first, () => {
        beam(r.x, top, r.z, float(0.4), r.x.add(cos(r.th).mul(90)), top.sub(3.5),
          r.z.add(sin(r.th).mul(90)), float(9), lit, r.k2.mul(1.6));
      });
      If(first.not(), () => {
        beam(r.x, top, r.z, float(0.3), r.x.sub(cos(r.th).mul(40)), top.sub(2.5),
          r.z.sub(sin(r.th).mul(40)), float(4), lit, r.k2.mul(0.4));
      });
    });
    If(r.kind.equal(3).and(first), () => {
      const s3 = r.w.mul(2.5);
      const top = r.y.add(s3.mul(1.2).mul(r.h.mul(r.sw.mul(1.1).add(1)).div(s3)));
      const d = unit(r.sw.mul(0.9).add(bu.E.mul(0.3)).add(bu.F.mul(0.2)).add(0.1));
      const y0 = top.add(d.mul(d).mul(BEAM.obelisk.lift));
      beam(r.x, y0, r.z, r.sw.mul(0.6).add(0.2), r.x,
        y0.add(d.mul(BEAM.obelisk.max - BEAM.obelisk.min).add(BEAM.obelisk.min)), r.z,
        r.sw.mul(2.5).add(1).add(d.mul(2)),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(5), alt: 1 }),
        r.k3.mul(r.sw.mul(0.8).add(0.25)).mul(1.1));
    });
    // crowd lasers: two heads a member, sweeping opposite ways, low in quiet music (`laserDir`)
    If(r.kind.equal(6), () => {
      const side = select(first, float(1), float(-1));
      const on = r.gateK.mul(bu.am);
      const d = unit(bu.E.mul(0.5).add(on.mul(0.7)));
      const yaw = r.rot0.add(side.mul(0.9).mul(sin(u.time.mul(bu.E.mul(0.6).add(0.5))
        .add(r.ph).add(r.j.mul(0.6)))));
      const el = d.mul(0.95).add(0.04);
      const from = vec3(r.x, r.y.add(1.8), r.z);
      const to = from.add(aimNode(yaw, el).mul(d.mul(50).add(70)));
      beam(from.x, from.y, from.z, float(0.1), to.x, to.y, to.z, d.mul(1.2).add(0.6),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(1), alt: side }), r.k0.mul(1.8));
    });
    // strobing towers: a beam up from the lamp that flashes with it (`strobeOn`)
    If(r.kind.equal(8).and(first), () => {
      const f = fract(bu.bt.mul(STROBE.rate).add(r.j.mul(0.37)));
      const [lit, amp] = flashAt(f);
      const top = r.y.add(r.h);
      beam(r.x, top, r.z, float(0.25), r.x, top.add(lit.mul(amp).mul(50).add(8)), r.z,
        lit.mul(amp).mul(1.4).add(0.3),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(4) }),
        lit.mul(amp).mul(2.2).add(0.25).mul(r.g).add(bu.F.mul(1.2)));
    });
    // arcs: up to an apex and down to the partner `h` away along the member's bearing (`arcApex`)
    If(r.kind.equal(9), () => {
      const on = r.gateK.mul(bu.am);
      const d = unit(bu.E.mul(0.5).add(on.mul(0.8)).add(bu.F.mul(0.3)));
      const p0 = vec3(r.x, r.y.add(0.6), r.z);
      const p1 = vec3(r.x.add(cos(r.rot0).mul(r.h)), r.y.add(0.6), r.z.add(sin(r.rot0).mul(r.h)));
      const apex = p0.add(p1).mul(0.5).add(vec3(0, d.mul(r.h).mul(0.9).add(1), 0));
      const lit = light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(2), alt: 1 });
      If(first, () => {
        beam(p0.x, p0.y, p0.z, float(0.3), apex.x, apex.y, apex.z, float(0.9), lit,
          r.k2.mul(1.4));
      });
      If(first.not(), () => {
        beam(apex.x, apex.y, apex.z, float(0.9), p1.x, p1.y, p1.z, float(0.3), lit,
          r.k2.mul(1.4));
      });
    });
    // spotlights: two heads a member, wandering the sky the other way round (`spotDir`)
    If(r.kind.equal(10), () => {
      const s = select(first, float(1), float(-1));
      const t = u.time;
      const yaw = r.ph.add(s.mul(t).mul(bu.E.mul(0.3).add(0.12)))
        .add(sin(t.mul(0.17).add(r.ph)).mul(0.8));
      const el = sin(t.mul(0.23).add(r.ph.mul(2)).add(select(first, float(0), float(2))))
        .mul(0.45).add(0.8);
      const from = vec3(r.x, r.y.add(0.6), r.z);
      const to = from.add(aimNode(yaw, el).mul(90));
      beam(from.x, from.y, from.z, float(0.5), to.x, to.y, to.z, float(7),
        light({ lm: r.lm, j: r.j, n: r.n, ph: r.ph, pal: kc(3), alt: s }), r.k2.mul(1.1));
    });
    // beams a land holds: as long and as bright as their level, and a bead of light runs up each with the kick
    If(r.kind.equal(11).and(r.rot0.greaterThan(0.01)), () => {
      const level = r.rot0;
      const lit = { rgb: heldLight(r), spec: float(-1) };
      const dir = aimNode(r.ph, r.shape);
      const len = r.h.mul(mix(level.mul(0.75).add(0.25), float(1), r.wet));
      const wide = r.n.mul(0.25).mul(mix(level.mul(0.4).add(0.6), float(1), r.wet)).toVar();
      const at = (t) => vec3(r.x, r.y, r.z).add(dir.mul(len.mul(t)));
      const end = at(1);
      If(first, () => {
        beam(r.x, r.y, r.z, wide, end.x, end.y, end.z, wide.mul(r.w.add(1).mul(2.5)), lit, pow(level, 1.25).mul(2.9).div(wide.mul(0.35).add(1)));
      });
      If(first.not().and(r.wet.lessThan(0.5)).and(bu.kk.mul(bu.am).greaterThan(0.06)), () => {
        const up = float(1).sub(bu.kk).mul(0.9);
        const [low, high] = [at(up), at(up.add(0.14))];
        beam(low.x, low.y, low.z, wide.mul(1.4), high.x, high.y, high.z, wide.mul(1.1), lit, level.mul(bu.kk).mul(6).div(wide.mul(0.35).add(1)));
      });
    });
    return { A, B, C };
  };

  /** A pass over `count` slots writing `buffers` (at most two) from the nodes `make` builds. */
  const pass = (count, make) => S.Fn(() => {
    const written = make();
    for (const [buffer, node] of written) buffer.element(instanceIndex).assign(node);
  })().compute(count);
  const bodyPasses = [
    pass(M * 2, () => { const n = bodyNodes(); return [[out.bodyP, n.P], [out.bodyQ, n.Q]]; }),
    pass(M * 2, () => { const n = bodyNodes(); return [[out.bodyC, n.C], [out.bodyS, n.Sx]]; }),
  ];
  const lampPasses = [
    pass(M * 4, () => { const n = lampNodes(); return [[out.lampP, n.P], [out.lampSz, n.Z]]; }),
    pass(M * 4, () => { const n = lampNodes(); return [[out.lampC, n.C], [out.lampR, n.R]]; }),
  ];
  const beamPasses = [
    pass(M * 2, () => { const n = beamNodes(); return [[out.beamS, n.A], [out.beamE, n.B]]; }),
    pass(M * 2, () => { const n = beamNodes(); return [[out.beamC, n.C]]; }),
  ];
  const { bodyP, bodyQ, bodyC, bodyS, lampP, lampSz, lampC, lampR, beamS, beamE, beamC } = out;

  // ------------------------------------------------------------------ what draws them
  const identity = (mesh, n) => {
    const m = new T.Matrix4();
    for (let i = 0; i < n; i++) mesh.setMatrixAt(i, m);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    return mesh;
  };
  const finish = (rgb) => lib.frost(rgb, u.frost).mul(u.fade);
  /** A colour's spectral brightness: the slice `f` of the spectrum (-1 for none). */
  const loudness = (f) => {
    const at = S.int(floor(f.mul(0.84).add(0.08).mul(63).add(0.5)));
    return select(f.lessThan(0), float(1), spec.spectrum(at).mul(1.7).add(0.3));
  };

  // the sculpted bodies: a grid of 10 profile rows by 12 sides, shaped as a crystal, a monolith, a
  // stone ring, a lantern, an obelisk or an octahedron, two of them blended while a phrase changes
  // the shape; flat facets lit by the sun and the sky, fogged. A body the camera is about to pass
  // shrinks and dims and is gone inside 7 units, so it never walls off the view.
  // the frame copy the glass crystals bend (where the budget's `wfx` allows it): made once a frame, and only while a crystal can
  // be on show; the copy's textures are freed when the body goes plain and with the layer
  let copies = [];
  let copying = true;
  /** The viewport node of one glass body, made once with its material: the graph samples it at the bent uv (`.sample`), and each
   * sample node copies the frame once a frame (not at all while no crystal shows) and lists the copy textures it takes. */
  const makeSeen = () => {
    const base = S.viewportTexture();
    copies.push(base.defaultFramebuffer);
    const hook = (node) => {
      const copyBefore = node.updateBefore.bind(node);
      let copied = false;
      node.updateBefore = (frame) => {
        if (!copying && copied) return;
        copied = true;
        copyBefore(frame);
      };
      const original = node.getTextureForReference.bind(node);
      node.getTextureForReference = (reference = null) => {
        const t = original(reference);
        if (!copies.includes(t)) copies.push(t);
        return t;
      };
      return node;
    };
    const cloneOf = base.clone.bind(base);
    base.clone = () => hook(cloneOf());
    return base;
  };
  const makeBody = (glass) => {
    const bodyMaterial = new T.MeshBasicNodeMaterial();
    const seen = glass ? makeSeen() : null;
    {
      const sh = shading(ctx);
      const i = instanceIndex;
      const P = bodyP.element(i);
      const Q = bodyQ.element(i);
      const Cc = bodyC.element(i);
      const Sx = bodyS.element(i);
      const rows = positionGeometry.x;
      const along = positionGeometry.y.div(BODY.sides);
      const ngon = (a, n) => {
        const step = TAU / n;
        return float(Math.cos(step / 2)).div(cos(mod(a, step).sub(step / 2)));
      };
      const table = (j, list) => {
        let node = float(list[list.length - 1]);
        for (let k = list.length - 2; k >= 0; k--) {
          node = select(j.lessThan(k + 0.5), float(list[k]), node);
        }
        return node;
      };
      const lerp = (a, b, t) => float(a).add(float(b - a).mul(t));
      /** The shape `k`'s point at row `j` and along `u`. */
      const bsh = (k, j, uu) => {
        const a = uu.mul(TAU);
        const v = j.div(9);
        const prof = select(v.lessThan(0.15), lerp(0.25, 0.95, v.div(0.15)),
          select(v.lessThan(0.7), lerp(0.95, 0.8, v.sub(0.15).div(0.55)),
            lerp(0.8, 0, v.sub(0.7).div(0.3))));
        const r0 = prof.mul(0.32).mul(ngon(a, 6));
        const y1 = min(j.div(8), 1);
        const r1 = select(j.greaterThan(8.5), float(0),
          lerp(1, 0.66, y1).mul(0.3).mul(ngon(a.add(Math.PI / 4), 4)));
        const y3 = table(j, [0, 0.08, 0.1, 0.3, 0.55, 0.6, 0.64, 0.76, 0.9, 1]);
        const r3 = table(j, [0.22, 0.22, 0.42, 0.5, 0.5, 0.32, 0.46, 0.2, 0.05, 0]).mul(0.5)
          .mul(ngon(a, 6));
        const y4 = select(j.greaterThan(8.5), float(1), j.div(8).mul(0.86));
        const r4 = select(j.greaterThan(8.5), float(0),
          lerp(0.2, 0.13, y4.div(0.86)).mul(ngon(a.add(Math.PI / 4), 4)));
        const y5 = v.add(0.35);
        const r5 = float(1).sub(abs(v.mul(2).sub(1))).mul(0.42).mul(ngon(a, 4));
        // the chimneys' shafts: 6 a slim tapering octagon with a flared lip, 7 three square tiers with ledges, 8 a tapering
        // triangular prism (the pass twists it)
        const lipV = sh.sst(0.78, 0.9, v);
        const r6 = select(j.greaterThan(8.5), float(0),
          lerp(0.27, 0.1, v).mul(lipV.mul(0.45).add(1)).mul(ngon(a, 8)));
        const y7 = table(j, [0, 0.3, 0.3, 0.62, 0.62, 0.92, 0.92, 1, 1, 1]);
        const r7 = table(j, [0.46, 0.46, 0.36, 0.36, 0.27, 0.27, 0.19, 0.19, 0.23, 0])
          .mul(ngon(a.add(Math.PI / 4), 4));
        const r8 = select(j.greaterThan(8.5), float(0), lerp(0.34, 0.13, v).mul(ngon(a, 3)));
        const rad = select(k.lessThan(5.5), select(k.lessThan(0.5), r0, select(k.lessThan(1.5), r1,
          select(k.lessThan(3.5), r3, select(k.lessThan(4.5), r4, r5)))),
        select(k.lessThan(6.5), r6, select(k.lessThan(7.5), r7, r8)));
        const yy = select(k.lessThan(5.5), select(k.lessThan(0.5), v, select(k.lessThan(1.5), y1,
          select(k.lessThan(3.5), y3, select(k.lessThan(4.5), y4, y5)))),
        select(k.lessThan(6.5), v, select(k.lessThan(7.5), y7, v)));
        const ph = v.mul(TAU);
        const q = ngon(ph.add(Math.PI / 4), 4).mul(0.075);
        const r2 = cos(ph).mul(q).add(0.42);
        const torus = vec3(cos(a).mul(r2), sin(a).mul(r2).add(0.56), sin(ph).mul(q));
        return select(k.greaterThan(1.5).and(k.lessThan(2.5)), torus,
          vec3(cos(a).mul(rad), yy, sin(a).mul(rad)));
      };
      const turn = (a, x, y) => vec2(
        cos(a).mul(x).add(sin(a).mul(y)), cos(a).mul(y).sub(sin(a).mul(x)),
      );
      const sa = floor(Sx.x.div(16));
      const sb = Sx.x.sub(sa.mul(16));
      const m = Sx.y;
      const sm = sin(m.mul(Math.PI));
      const blend = m.mul(m).mul(float(3).sub(m.mul(2)));
      const base = mix(bsh(sa, rows, along), bsh(sb, rows, along), blend);
      const unfold = max(sm, Q.w);
      const wide = unfold.mul(0.75).add(1);
      const tall = base.y.mul(float(1).sub(unfold.mul(0.32))).mul(Q.y);
      const spun = turn(Sx.z.mul(tall).add(Q.x).add(sm.mul(Math.PI / 2)), base.x.mul(wide),
        base.z.mul(wide));
      const tilted = turn(Q.z, spun.x, tall);
      const away = length(vec2(P.x.sub(S.cameraPosition.x), P.z.sub(S.cameraPosition.z)));
      const near = sh.sst(7, 26, away);
      const size = P.w.mul(near.mul(0.65).add(0.35));
      const world = vec3(P.x, P.y, P.z).add(vec3(tilted.x, tilted.y, spun.y).sub(vec3(0, 0.12, 0))
        .mul(size));
      bodyMaterial.positionNode = select(P.w.greaterThan(0).and(away.greaterThanEqual(7)), world,
        vec3(0, -1000, 0));
      // the fragment
      const vW = S.varying(world);
      const vE = S.varying(world.sub(S.cameraPosition));
      const vC = S.varying(Cc.rgb.mul(loudness(Sx.w)));
      const vG = S.varying(Cc.w.mul(near.mul(0.7).add(0.3)));
      const vV = S.varying(rows.div(9));
      const vS = S.varying(select(m.lessThan(0.5), sa, sb));
      const vY = S.varying(base.y);
      const vNear = S.varying(near.mul(0.7).add(0.3));
      const vSd = S.varying(P.x.mul(0.37).add(P.z.mul(0.21)));
      const vTh = S.varying(Cc.w);
      bodyMaterial.colorNode = Fn(() => {
        // the kinds are told apart per instance: the crystal's and the chimney's shading run only for their own fragments
        const isChim = abs(vS.sub(7)).lessThan(1.5).toVar();
        const isCrys = abs(vS).lessThan(0.5).or(abs(vS.sub(5)).lessThan(0.5)).toVar();
        const V = vW.sub(S.cameraPosition);
        const dist = length(V);
        const vd = V.div(dist);
        const flat = faceNormal(S, vE);
        const facing = select(dot(flat, vd).greaterThan(0), flat.negate(), flat);
        // what needs screen derivatives is made here, outside the branches: the crystal's banding and the chimney's relief fade
        // away where a pixel cannot resolve them, and the frame copy is read here
        const detail = crystalDetail(ctx, vW);
        const reliefPh = vW.y.mul(23).add(vW.x.mul(5));
        const reliefK = float(1).sub(smoothstep(0.6, 1.6, abs(S.dFdx(reliefPh)).add(abs(S.dFdy(reliefPh)))));
        // a chimney's surface carries a fine relief (courses and streaks) in its normal
        const relief = vec3(sin(reliefPh), 0, cos(vW.y.mul(19).add(vW.z.mul(7)))).mul(reliefK.mul(0.09));
        const n = normalize(facing.add(select(isChim, relief, vec3(0))));
        const dif = max(dot(n, sh.env.sunDir), 0);
        const fr = pow(float(1).sub(max(dot(n, vd.negate()), 0)), 2);
        const alb = vec3(0.045, 0.05, 0.06).mul(sh.env.albT);
        let col = alb.mul(sh.env.sunC.mul(sh.env.sunI).mul(dif).mul(1.4)
          .add(sh.env.ambC.mul(n.y.mul(0.5).add(0.35)))
          .add(sh.env.zenC.mul(0.9).add(sh.env.horC.mul(0.5)).mul(n.y.mul(0.6).add(0.4))));
        const band = select(abs(vS.sub(3)).lessThan(0.5),
          sh.sst(0.1, 0.2, vV).mul(sh.sst(0.62, 0.5, vV)), float(0));
        const grid = select(abs(vS.sub(1)).lessThan(0.5).or(abs(vS.sub(4)).lessThan(0.5)),
          float(1).sub(sh.sst(0, 0.05, abs(fract(vV.mul(6).add(0.5)).sub(0.5)))), float(0));
        const glint = pow(max(dot(reflect(vd, n), sh.env.sunDir), 0), 20).mul(0.5);
        // the chimney's four lamp rings, each as lit as the bass has climbed to it
        const rings = float(0).toVar();
        If(isChim, () => {
          for (let k = 0; k < 4; k++) {
            const off = vY.sub(lampsAt(vTh, k)).div(0.035);
            rings.addAssign(exp(off.mul(off).negate()).mul(climbNode(k)));
          }
        });
        const gEff = select(isChim, vNear, vG);
        col = col.add(vC.mul(gEff).mul(fr.mul(fr).mul(1.6).add(0.03).add(vV.mul(vV).mul(0.1))
          .add(band.mul(1.4)).add(grid.mul(0.9)).add(glint).add(rings.mul(3.2))));
        // the crystals (the pillars' and the obelisks' crystal and octahedron bodies) are shaded as crystal: the picture behind
        // them bent through them when the frame copy is worn, else the sky's colour along the bent ray
        const seenAt = glass ? seen.sample(S.screenUV.add(crystalBend(ctx, facing))).rgb.div(max(u.fade, 0.05)) : null;
        const shaded = col.toVar();
        If(isCrys, () => {
          shaded.assign(col.mul(0.25).add(crystalShade(ctx, {
            pos: vW, normal: facing, view: vd, tint: vC, glow: vG, glint: bu.gl, seed: vSd, sh, detail,
            seen: seenAt ? () => seenAt : undefined,
          })));
        });
        col = shaded;
        col = sh.fog(col, V, dist, vW.y);
        return vec4(finish(col), 1);
      })();
      bodyMaterial.side = T.DoubleSide;
      // with the frame copy the crystal is drawn after the opaque scene, so the copy holds what stands behind it
      bodyMaterial.transparent = glass;
      bodyMaterial.forceSinglePass = glass; // one draw (one pipeline), not a back-face pass and a front-face pass
    }
    return bodyMaterial;
  };
  const bodyGeometry = (() => {
    const g = new T.BufferGeometry();
    const at = [];
    const index = [];
    for (let r = 0; r < BODY.rows; r++) for (let a = 0; a < BODY.sides; a++) at.push(r, a, 0);
    for (let r = 0; r < BODY.rows - 1; r++) {
      for (let a = 0; a < BODY.sides; a++) {
        const i0 = r * BODY.sides + a;
        const i1 = r * BODY.sides + ((a + 1) % BODY.sides);
        index.push(i0, i0 + BODY.sides, i1, i1, i0 + BODY.sides, i1 + BODY.sides);
      }
    }
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(at), 3));
    g.setIndex(index);
    return g;
  })();
  // the body wears the glass variant (the frame copy bent through the crystals) or the plain one: both are kept, and the one not
  // worn is compiled ahead (a parked body in a scene of its own, `count` 0, still visible: a hidden object is not compiled), so a
  // flip of the budget's `wfx` swaps materials only and makes no pipeline at its draw
  const variants = { glass: makeBody(true), plain: makeBody(false) };
  let wears = ctx.atmo?.wfx !== false ? 'glass' : 'plain';
  const bodies = identity(new T.InstancedMesh(bodyGeometry, variants[wears], M * 2), M * 2);
  let parked = null;
  /** Compile the variant not worn, once: its first draw at a flip then finds the pipeline made. */
  function warmAbsent(camera) {
    if (parked || !camera || typeof gpu?.compile !== 'function') return;
    const mesh = new T.InstancedMesh(bodyGeometry, variants[wears === 'glass' ? 'plain' : 'glass'], 1);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = bodies.renderOrder;
    const scene = new T.Scene();
    scene.name = 'vg-beacons-parked';
    scene.add(mesh);
    parked = { scene, mesh, done: Promise.resolve(gpu.compile(scene, camera)).catch(() => {}) };
  }
  function wear(fx) {
    const name = fx ? 'glass' : 'plain';
    if (wears === name) return;
    bodies.material = variants[name];
    if (!fx) for (const t of copies) t.dispose();
    wears = name;
  }

  // the beams: a quad stretched from one end to the other, turned toward the camera around its axis
  const beamMaterial = new T.MeshBasicNodeMaterial();
  {
    const i = instanceIndex;
    const s = beamS.element(i);
    const e = beamE.element(i);
    const c = beamC.element(i);
    const t = positionGeometry.y.add(0.5);
    const axis = e.xyz.sub(s.xyz);
    const along = s.xyz.add(axis.mul(t));
    const side = normalize(cross(axis, S.cameraPosition.sub(along)));
    // a beam is a bell across (the light of the old across-squared profile: a sum of a third of its width) at least 1.5 pixels
    // wide at half its peak at its distance, dimmer by what that took, so a far thin beam is a soft line that does not crawl;
    // its start rises over the first 8 % and its end falls off over the last 10 % of its length
    const px = pixelSize(S, S.cameraViewMatrix.mul(vec4(along, 1)).z.negate());
    const core = mix(s.w, e.w, t).div(3);
    const line = streakLine(S, core, px, true);
    // the haze the beam stands in lights the air about it: a soft cone that opens along the beam, as bright as the air is thick
    const shd = shading(ctx);
    const hz = S.clamp(shd.env.fogD.mul(70).add(0.25).add(bu.air.mul(AIR_K)).add(shd.env.mist.mul(0.7)), 0.2, 1.5);
    const hh = max(float(HALO.base).add(t.mul(HALO.grow)).mul(hz), px.mul(1.5));
    const quad = max(line.quad, hh.mul(4));
    const shape = S.varying(vec3(core, quad, px), 'beamShape');
    beamMaterial.positionNode = along.add(side.mul(positionGeometry.x.mul(quad)));
    const x = beamPlace(S, positionGeometry.x, quad, shape.y);
    const across = x.sub(0.5).mul(quad).div(hh);
    const halo = exp(across.mul(across).mul(-2)).mul(HALO.share).mul(hz);
    // dust drifting through the beam
    const dust = sin(t.mul(55).add(u.time.mul(2.3)).add(s.x.mul(3))).mul(0.12).add(0.88);
    const ends = smoothstep(0, 0.08, S.uv().y).mul(float(1).sub(smoothstep(0.9, 1, S.uv().y)))
      .mul(float(1).sub(S.uv().y.mul(0.6)));
    const fade = lineLight(S, shape, x, true).add(halo).mul(dust).mul(ends);
    beamMaterial.colorNode = vec4(finish(c.rgb.mul(loudness(c.w))).mul(fade).mul(0.5), 1);
    beamMaterial.transparent = true;
    beamMaterial.depthWrite = false;
    beamMaterial.blending = T.AdditiveBlending;
    beamMaterial.side = T.DoubleSide;
  }
  const beams = identity(
    new T.InstancedMesh(new T.PlaneGeometry(1, 1), beamMaterial, M * 2), M * 2,
  );

  // the lamps, and their reflections on the water: the lamp sprites mirrored below the surface and
  // stretched into a streak
  const lampColour = lampC.element(instanceIndex);
  const lamps = ctx.sprites.make({
    count: M * 4,
    position: lampP,
    size: lampSz,
    mode: 'world',
    round: true,
    colour: finish(lampColour.rgb.mul(loudness(lampColour.w)).mul(0.5)),
  });
  const reflMaterial = new T.SpriteNodeMaterial();
  reflMaterial.positionNode = lampP.element(instanceIndex).xyz.mul(vec3(1, -1, 1));
  const streak = lampR.element(instanceIndex);
  reflMaterial.scaleNode = vec2(streak.mul(0.7), streak.mul(2.4));
  reflMaterial.colorNode = vec4(
    finish(lampColour.rgb.mul(loudness(lampColour.w)).mul(0.22)).mul(ctx.lib.spr()), 1,
  );
  reflMaterial.transparent = true;
  reflMaterial.depthWrite = false;
  reflMaterial.blending = T.AdditiveBlending;
  const reflections = new T.Sprite(reflMaterial);
  reflections.count = M * 4;
  reflections.frustumCulled = false;

  // ------------------------------------------------------------------ eruptions and sparks
  const grid = (() => {
    const n = BEACON.tableCells;
    if (gpu.tier === 'webgpu') {
      const buffer = lib.cpuBuffer(n * n);
      return {
        read: (ix, iz) => buffer.element(S.int(iz).mul(n).add(S.int(ix))),
        write: (values) => lib.upload(buffer, values),
      };
    }
    const data = new Float32Array(n * n);
    const texture = new T.DataTexture(data, n, n, T.RedFormat, T.FloatType);
    texture.minFilter = T.NearestFilter;
    texture.magFilter = T.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return {
      read: (ix, iz) => S.textureLoad(texture, S.ivec2(S.int(ix), S.int(iz))).x,
      write(values) {
        data.set(values);
        texture.needsUpdate = true;
      },
    };
  })();
  const fx = {
    // the table's centre and the eruption's origin
    patch: U(new T.Vector3()),
    origin: U(new T.Vector3()),
    count: U(POOLS.eruptions), salt: U(0), dt: U(0), eruptStart: U(0), eruptN: U(POOLS.eruptions),
    sparkAt: U(new T.Vector3()), sparkStart: U(0), sparkN: U(0), sparkSize: U(2), sparkHi: U(0),
    sparkCount: U(POOLS.sparks), sparkSalt: U(0), bal: U(0),
  };
  const ePos = lib.computeBuffer(POOLS.eruptions, 'vec4');
  const eVel = lib.computeBuffer(POOLS.eruptions, 'vec4');
  const eSize = lib.computeBuffer(POOLS.eruptions, 'float');
  const sPos = lib.computeBuffer(POOLS.sparks, 'vec4');
  const sVel = lib.computeBuffer(POOLS.sparks, 'vec4');
  const sSize = lib.computeBuffer(POOLS.sparks, 'float');

  /** The ground at (x, z) from the table, bilinear; the edge cells beyond it. */
  const heightAt = (x, z) => {
    const n = BEACON.tableCells;
    const gx = x.sub(fx.patch.x).div(BEACON.tableStep).add(n / 2);
    const gz = z.sub(fx.patch.z).div(BEACON.tableStep).add(n / 2);
    const cx = S.clamp(gx, 0, n - 1.001);
    const cz = S.clamp(gz, 0, n - 1.001);
    const ix = floor(cx);
    const iz = floor(cz);
    const fxr = cx.sub(ix);
    const fzr = cz.sub(iz);
    const h = (dx, dz) => grid.read(ix.add(dx), iz.add(dz));
    return mix(mix(h(0, 0), h(1, 0), fxr), mix(h(0, 1), h(1, 1), fxr), fzr);
  };

  const eruptSpawn = S.Fn(() => {
    const i = float(instanceIndex);
    const key = i.add(fx.salt.mul(57.3));
    const a = lib.h11(key.mul(1.37)).mul(TAU);
    const el = lib.h11(key.mul(2.11).add(3)).mul(1.1).add(0.35);
    const sp = lib.h11(key.mul(3.7).add(9)).mul(POOLS.speed[1] - POOLS.speed[0]).add(POOLS.speed[0]);
    const life = lib.h11(key.mul(5.3).add(1)).mul(POOLS.life[1] - POOLS.life[0]).add(POOLS.life[0]);
    // only the slice this eruption owns is respawned; the others fly on
    const rel = wholeMod(S, i.sub(fx.eruptStart).add(fx.count), fx.count);
    If(rel.lessThan(fx.eruptN), () => {
      ePos.element(instanceIndex).assign(vec4(fx.origin.x, fx.origin.y.add(0.5), fx.origin.z, life));
      eVel.element(instanceIndex).assign(vec4(cos(a).mul(cos(el)).mul(sp).mul(POOLS.aside), sin(el).mul(sp),
        sin(a).mul(cos(el)).mul(sp).mul(POOLS.aside), 0));
    });
  })().compute(POOLS.eruptions);

  /** A thing in the air a step on: slowed, and moved by its speed. */
  const fly = (p, v) => {
    const drag = exp(fx.dt.mul(-POOLS.drag));
    v.x.mulAssign(drag);
    v.y.mulAssign(drag);
    v.z.mulAssign(drag);
    p.x.addAssign(v.x.mul(fx.dt));
    p.y.addAssign(v.y.mul(fx.dt));
    p.z.addAssign(v.z.mul(fx.dt));
  };
  const eruptStep = S.Fn(() => {
    const p = ePos.element(instanceIndex).toVar();
    const v = eVel.element(instanceIndex).toVar();
    If(p.w.greaterThan(0), () => {
      p.w.subAssign(fx.dt);
      If(v.w.lessThan(0.5), () => {
        v.y.subAssign(fx.dt.mul(POOLS.gravity));
        fly(p, v);
        const ground = heightAt(p.x, p.z);
        If(p.y.lessThan(ground), () => {
          p.y.assign(ground);
          v.assign(vec4(0, 0, 0, 1));
          p.w.assign(min(p.w, POOLS.landedS));
        });
      });
    });
    ePos.element(instanceIndex).assign(p);
    eVel.element(instanceIndex).assign(v);
    eSize.element(instanceIndex).assign(select(p.w.greaterThan(0),
      min(p.w, 1).mul(0.38), float(0)));
  })().compute(POOLS.eruptions);

  const sparkSpawn = S.Fn(() => {
    const i = float(instanceIndex);
    const rel = wholeMod(S, i.sub(fx.sparkStart).add(fx.sparkCount), fx.sparkCount);
    const key = i.add(fx.sparkSalt.mul(31.7));
    If(rel.lessThan(fx.sparkN), () => {
      const a = lib.h11(key.mul(1.91)).mul(TAU);
      const raw = lib.h11(key.mul(2.77).add(4));
      const y = select(fx.sparkHi.greaterThan(0.5), raw.mul(0.8).add(0.2), raw.mul(-0.8).sub(0.2));
      const rr = float(1).sub(y.mul(y)).sqrt();
      const dx = cos(a).mul(rr).add(fx.bal.mul(0.6));
      const dz = sin(a).mul(rr);
      const sp = lib.h11(key.mul(4.1).add(2)).mul(6).add(3).mul(fx.sparkSize).mul(0.5);
      const at = fx.sparkAt;
      const s = fx.sparkSize.mul(1.2);
      sPos.element(instanceIndex).assign(vec4(at.x.add(dx.mul(s)), at.y.add(y.mul(s)),
        at.z.add(dz.mul(s)), lib.h11(key.mul(6.3).add(8)).mul(0.45).add(0.45)));
      sVel.element(instanceIndex).assign(vec4(dx.mul(sp), y.mul(sp), dz.mul(sp), 0));
    });
  })().compute(POOLS.sparks);

  const sparkStep = S.Fn(() => {
    const p = sPos.element(instanceIndex).toVar();
    const v = sVel.element(instanceIndex).toVar();
    If(p.w.greaterThan(0), () => {
      p.w.subAssign(fx.dt);
      fly(p, v);
    });
    sPos.element(instanceIndex).assign(p);
    sVel.element(instanceIndex).assign(v);
    sSize.element(instanceIndex).assign(select(p.w.greaterThan(0),
      min(p.w, 1).mul(fx.sparkSize).mul(0.08), float(0)));
  })().compute(POOLS.sparks);

  const eruptClear = S.Fn(() => {
    ePos.element(instanceIndex).assign(vec4(0));
    eVel.element(instanceIndex).assign(vec4(0));
  })().compute(POOLS.eruptions);
  const sparkClear = S.Fn(() => {
    sPos.element(instanceIndex).assign(vec4(0));
    sVel.element(instanceIndex).assign(vec4(0));
  })().compute(POOLS.sparks);

  const bursts = computeAhead(gpu, [eruptSpawn, eruptStep, sparkSpawn, sparkStep]);

  const band = (pos) => mix(u.colA, u.colB, float(instanceIndex).mod(3).div(2)).mul(1.8)
    .mul(min(pos.element(instanceIndex).w, 1)).mul(0.85);
  const eruptions = ctx.sprites.make({
    count: POOLS.eruptions, position: ePos, size: eSize, mode: 'world', round: true,
    colour: finish(band(ePos)),
  });
  const sparks = ctx.sprites.make({
    count: POOLS.sparks, position: sPos, size: sSize, mode: 'world', round: true,
    colour: finish(band(sPos).mul(1.2)),
  });

  object.add(bodies, beams, lamps, reflections, eruptions, sparks);
  (ctx.standing ??= []).push(
    { mesh: bodies, at: () => bodyP.element(instanceIndex).xyz }, { mesh: beams, at: () => beamS.element(instanceIndex).xyz },
    { mesh: lamps }, { mesh: reflections }, { mesh: eruptions }, { mesh: sparks },
  );
  // the lights and streaks blend over the river (drawn at order 1, writing no depth): they come
  // after it, or the water paints over them
  for (const o of [beams, lamps, reflections, eruptions, sparks]) o.renderOrder = 2;
  // the glass body is drawn after the river (its frame copy holds the water too) and before the lights
  bodies.renderOrder = 1.5;

  // ------------------------------------------------------------------ the layer
  const mix6 = createMix();
  const surge = createSurge();
  const strobe = { since: STROBE_LIVE_S };
  const mastAt = { x: 0, y: 0, z: 0, size: 1.6 };
  let table = null; // the last eruption's heights, while cells of it are still to be made
  const seenPeak = { peak: 0 };
  const airNow = { fogD: 0, air: 0, mist: 0 };
  const state = {
    seed: null, first: null, terrain: null, spawnAt: -1e9, erupts: 0, eruptsAt: 0, sparksAt: 0, sparkSeq: 0,
    members: [], rode: 0, air: 0, eruptions: 0, spinWas: 0, kinds: null, forced: null, world: 0, glint: 0,
  };
  ctx.beacons = state; // the world warp's subjects read its members, scene-wire.js

  /** The kind the debug words keep: `force`'s, `beacon:<kind>`, or the kind a `crystalform:` / `chimney:` word needs. */
  const askedKind = () => state.forced ?? ASKED?.beacon ?? (ASKED?.crystalform ? 'pillars' : ASKED?.chimney ? 'masts' : null);

  /** Place the clusters of the window the camera is in and send them to the passes. */
  function place(seed, z, world = state.world) {
    const terrain = terrainOf(ctx);
    const cells = cellsAt(z);
    // the world's four kinds: a function of the seed and the world's index (0 at a seed's start
    // and in a still), so a seed's frame never depends on what the page built before it
    state.kinds = kindsFor(askedKind(), seed, world);
    state.world = world;
    state.seed = seed;
    state.first = cells[0];
    state.terrain = ctx.terrain;
    state.ground = groundKeyOf(ctx);
    state.members = ctx.stand?.beams ?? placeBeacons({
      seed, cells, terrain, kinds: state.kinds,
      near: { z: -BEACON.near, kind: state.kinds[0] },
      open: skyOpen(ctx.world?.kind),
      stone: askedKind() === null && crystalSource(seed, ctx.world?.kind ?? 'ground', state.kinds.includes(0)) !== 'beacons',
      crystalform: ASKED?.crystalform ?? null,
      chimney: ASKED?.chimney ?? null,
    });
    packs.length = 0;
    for (const [set, slots] of [[st.body, 2], [st.lamp, 4], [st.beam, 2]]) {
      const packed = packStatic(state.members, slots);
      for (const key of Object.keys(packed)) lib.upload(set[key], packed[key]);
      packs.push({ set, slots, a: packed.a, b: packed.b });
    }
    ridden = false;
  }

  // on a molten ground each beacon moves by the height change under its foot (its body, lamps, beams and
  // their reflections all come from the placed heights); once it has set they go back
  const packs = [];
  let ridden = false;
  function ride() {
    if (ctx.stand?.beams) {
      for (const { set, slots, a, b } of packs) {
        if (set === st.body) continue;
        packHeld(state.members, slots, { a, b });
        lib.upload(set.a, a);
        lib.upload(set.b, b);
      }
      return;
    }
    const molten = ctx.melt?.lifting === true;
    if (!molten && !ridden) return;
    ridden = molten;
    state.rode = 0; // (the members moved over half a unit, for the checks)
    for (const { set, slots, a } of packs) {
      for (let i = 0; i < state.members.length; i++) {
        const m = state.members[i];
        const foot = Math.max(m.y, 0);
        const y = molten ? m.y + ctx.melt.lift(m.x, m.z, foot) - foot : m.y;
        if (set === st.body && Math.abs(y - m.y) > 0.5) state.rode++;
        for (let s = 0; s < slots; s++) a[(i * slots + s) * 4 + 1] = y;
      }
      lib.upload(set.a, a);
    }
  }

  /** The origin of an eruption: ahead of the camera on the ground, where the land is. */
  function eruptAt(frame, terrain) {
    const { cam } = frame;
    const fwd = normalize3(cam.lookX - cam.x, 0, cam.lookZ - cam.z);
    const x = cam.x + fwd[0] * 30;
    const z = cam.z + fwd[2] * 30;
    return { x, z, y: Math.max(terrain.height(x, z), 0) };
  }

  const api = {
    name: 'beacons',
    group: 'base',
    object,
    /** What a check reads: the placed members, the pass objects and the particle buffers. */
    state,
    fx,
    statics: st,
    bodyGeometry,
    buffers: { ePos, eVel, sPos, sVel, ...out },
    passes: {
      bodyPasses, lampPasses, beamPasses, eruptClear, sparkClear, eruptSpawn, eruptStep, sparkSpawn,
      sparkStep,
    },
    /** The passes of a first update, for the beacons made ready while a world hides them (layers/unseen.js), the body's other variant
     * compiled beside them (the first update may wear it); the particles' own are compiled once they are on show. */
    unseenPasses() {
      warmAbsent(ctx.camera);
      return [...bodyPasses, ...lampPasses, ...beamPasses, eruptClear, sparkClear];
    },
    /** A seed's start: the spins and the eased mix back at their start and the particles gone, so a
     * frame of the seed reads nothing the frames before it left. The clusters are placed by the next
     * update, not here: the world's build runs after the layers' and puts its flight line and its
     * ground on `ctx.terrain`, which the placement reads (placed now, they would stand on the last
     * world's line and the ground before its hooks). */
    build(seed) {
      for (const key of ['sK', 'sN', 'sH', 'sD', 'sU']) bu[key].value = 0;
      mix6.reset();
      surge.reset();
      strobe.since = STROBE_LIVE_S;
      seenPeak.peak = 0;
      Object.assign(state, { spawnAt: -1e9, eruptsAt: 0, sparksAt: 0, pendingSpawn: false });
      state.sparkSeq = 0;
      state.glint = 0;
      state.clear = true;
      table = null;
      state.seed = seed;
      state.world = 0;
      state.kinds = kindsFor(askedKind(), seed, 0);
      // no window placed: `needsPlace` is true at the next update
      state.first = null;
      state.members = NONE;
    },

    /** Keep one kind (a name of `KIND_NAMES`) on, or all the world's again with null: the clusters
     * are placed anew. The address's `beacon:<kind>` word is the same. */
    force(name) {
      state.forced = name;
      place(state.seed ?? 0, state.cam ?? 0);
    },

    /** Start an eruption at (`x`, `z`): the heights table from the terrain (its middle; the updates make the rest), and the spawn pass. */
    erupt(x, z, y = null) {
      const terrain = terrainOf(ctx);
      const ground = y ?? Math.max(terrain.height(x, z), 0);
      table = heightTable(terrain, { x, z });
      table.more(TABLE.first);
      grid.write(table.values);
      fx.patch.value.set(x, 0, z);
      fx.origin.value.set(x, ground, z);
      fx.salt.value = ++state.erupts;
      const slice = eruptSlice(fx.count.value, state.eruptsAt);
      fx.eruptStart.value = slice.start;
      fx.eruptN.value = slice.n;
      state.eruptsAt = slice.next;
      state.pendingSpawn = true;
    },

    update(frame) {
      const { u: rig, cam, dt = 0 } = frame;
      state.cam = cam.z;
      const terrain = terrainOf(ctx);
      const groove = grooveOf(frame);
      const calm = rig.calm > 0.5;
      const mixed = mix6.step(dt, groove.section);
      const events = eventsOf(ctx, frame, seenPeak);
      // the window of cells follows the camera; a new seed or terrain places it again
      const first = cellsAt(cam.z)[0];
      const world = worldOf(frame);
      if (needsPlace(state, {
        seed: frame.seed, first, terrain: ctx.terrain, world, ground: groundKeyOf(ctx),
      })) {
        place(frame.seed ?? state.seed ?? 0, cam.z, world);
      }
      // (a land that holds them and has none lit now shows and works out nothing, once what the last world left is gone)
      object.visible = !ctx.stand?.beams || state.members.some((m) => m.level > 0);
      if (!object.visible && !state.clear) return;
      ride();
      if (table) {
        if (table.more(frame.whole === true ? Infinity : TABLE.more)) grid.write(table.values);
        else table = null;
      }
      bu.kk.value = calm ? 0.3 : groove.kick;
      bu.sn.value = calm ? 0.3 : groove.snare;
      bu.ht.value = calm ? 0.3 : groove.hat;
      bu.dn.value = calm ? 0 : groove.down;
      bu.E.value = groove.energy;
      bu.bt.value = groove.beat;
      bu.lv.value = strobeLive(strobe, dt, events) ? 1 : 0;
      bu.bp.value = groove.bar;
      bu.kn.value = groove.kn;
      bu.sqn.value = groove.sn;
      bu.sus.value = clamp(rig.mid ?? 0.3);
      bu.bg.value = mixed.bg;
      bu.bs.value = clamp(rig.bass ?? 0);
      bu.cx.value = cam.x;
      bu.cz.value = cam.z;
      if (frame.budget) wear(frame.budget.wfx !== false);
      warmAbsent(frame.camera ?? ctx.camera);
      copying = state.members.some((m) => m.kind === 0 || m.kind === 3);
      state.glint = glintStep(state.glint, dt, events, clamp(rig.light ?? 1));
      bu.gl.value = state.glint;
      bu.am.value = calm ? 0.2 : 1;
      bu.drop.value = groove.section === 'drop' ? 1 : 0;
      bu.F.value = surge.step(dt, events, calm);
      bu.sK.value += dt * bu.kk.value;
      bu.sN.value += dt * bu.sn.value;
      bu.sH.value += dt * bu.ht.value;
      bu.sD.value += dt * bu.dn.value;
      bu.sU.value += dt * bu.sus.value;
      // the particles' own passes first run some frames in: until they are compiled a live frame has no eruption and no spark
      const live = frame.looping === true;
      bursts.tick(live);
      const flying = bursts.ready || (!live && !bursts.making);
      const passes = [...bodyPasses, ...lampPasses, ...beamPasses];
      if (state.clear) {
        passes.push(eruptClear, sparkClear);
        state.clear = false;
      }

      // the particles: the events call for an eruption (a drop's entry, a peak in a drop, at most
      // four a second, each into its own quarter of the pool) and for sparks (a hit)
      const counts = countsOf(frame.budget?.q ?? 1, caps);
      fx.count.value = counts.eruptions;
      fx.sparkCount.value = counts.sparks;
      eruptions.count = counts.eruptions;
      sparks.count = counts.sparks;
      fx.dt.value = dt;
      const hero = ctx.hero?.at ?? null;
      let burst = 0;
      let hi = 0;
      for (const e of events) {
        if (calm || !flying) break;
        const gapOk = frame.t - state.spawnAt > POOLS.eruptGapS;
        if (erupts(e, { section: groove.section, gapOk })) {
          state.spawnAt = frame.t;
          const at = eruptAt(frame, terrain);
          api.erupt(at.x, at.z, at.y);
        }
        if (e.type === 'kick') burst += 12;
        else if (e.type === 'snare') {
          burst += 10;
          hi = 1;
        } else if (e.type === 'hat') {
          burst += 5;
          hi = 1;
        }
      }
      if (burst > 0) {
        // every other burst leaves the top of the nearest chimney ahead (up and out), when one stands in view
        const top = (rig.light ?? 1) > 0 && state.sparkSeq % 2 === 0 ? chimneyTopOf(state.members, cam, mastAt) : null;
        if (top) {
          hi = 1;
          if (ctx.melt?.lifting) { // the chimney rides
            const foot = Math.max(terrain.height(top.x, top.z), 0);
            top.y += ctx.melt.lift(top.x, top.z, foot) - foot;
          }
        }
        const at = top ?? hero ?? {
          x: cam.x + (cam.lookX - cam.x) * 0.4, y: cam.y + 1, z: cam.z + (cam.lookZ - cam.z) * 0.4,
          size: 2,
        };
        fx.sparkAt.value.set(at.x, at.y, at.z);
        fx.sparkSize.value = at.size ?? 2;
        fx.sparkStart.value = state.sparksAt;
        fx.sparkN.value = Math.min(burst, counts.sparks);
        fx.sparkHi.value = hi;
        fx.sparkSalt.value = ++state.sparkSeq;
        state.sparksAt = (state.sparksAt + fx.sparkN.value) % counts.sparks;
        passes.push(sparkSpawn);
      }
      if (state.pendingSpawn && flying) {
        passes.push(eruptSpawn);
        state.pendingSpawn = false;
      }
      if (dt > 0 && flying) passes.push(eruptStep, sparkStep);
      gpu.renderer.compute(passes);
    },
    /** After every layer's update (the air's layer comes later in the order and sets its level in its own update): the beams'
     * haze reads the air as this frame left it, never the last frame's, so a still of a seed is the same each time. */
    late() {
      state.air = airReading(ctx, airNow).air;
      bu.air.value = state.air;
    },
    dispose() {
      beams.geometry.dispose();
      beams.material.dispose();
      // a compile of the parked body may still read its material: let the variants go after it
      const free = () => {
        bodies.geometry.dispose();
        variants.glass.dispose();
        variants.plain.dispose();
        for (const t of copies) t.dispose();
        copies = [];
      };
      if (gpu?.renderer && parked) afterCompiles(gpu.renderer, free);
      else free();
      for (const sprite of [lamps, reflections, eruptions, sparks]) sprite.material.dispose();
    },
  };
  return api;
};

/** A direction `(x, y, z)` as an array of unit length (the first axis when it has none). */
function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z);
  return len > 1e-6 ? [x / len, y / len, z / len] : [0, 0, -1];
}
