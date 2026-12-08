/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The fill of a non-ground world, as pure functions of a seed: which surface the walls (or the sea, the sky) show along
// the flight, and where the set pieces stand. A world registers its fill once (worlds/fill/<world>.js); the kit
// (worlds/fill-kit.js) draws it. Pure: seeded `rng.js` hashes only, no clock, no random, no allocation beyond what the
// caller asks for. The same seed gives the same schedule and the same pieces in every window of the flight, so a still
// shows them and a live run shows the same ones.
//
//   BLEND, BAR_Z, CELL, CLEAR     the blend length (units), one bar of flight (units), the placer's cell (units), the
//                                 clearance round the flight line (units)
//   registerFill(world, spec)     the fill of a world: `{ surfaces, pieces, life, window }` (see below); returns the spec
//   fillOf(world)                 the registered spec or null; `surfaceNames(world)`, `pieceNames(world)` its names
//   surfaceAt(seed, world, z, section, out)
//                                 -> `{ a, b, mix }`: the surface (index into `surfaceNames`) just before depth `z` and the
//                                 one just after it, and the blend from `a` to `b` (0 to 1, over `BLEND` units across
//                                 a run's boundary; `a` is `b` inside a run). A run lasts 2 to 6 bars; a block of 12
//                                 bars is cut into runs by a seeded pattern and its surfaces are a seeded shuffle, so
//                                 no 12 bars hold one surface (when the world has two or more). `section` salts a
//                                 block's pick: a number, or `(block) => number` (the kit fixes it per block the first
//                                 time the block is read, so a new section never changes a block on show). `out` is
//                                 written in place when given
//   densityOf(loud, energy)       0 to 1: how full the music asks the world to be
//   placePieces(seed, world, z0, z1, density, out)
//                                 -> `[{ kind, z, x, y, rot, scale }]`: the set pieces of the cells `z0` to `z1` cover.
//                                 `x` and `y` are offsets from the flight line (and the camera's height), never inside
//                                 `CLEAR` plus the piece's own size of it (a `place: 'around'` piece is on the line); a cell holds none or one, the odds follow
//                                 `density`, and a piece never moves with the window asked for. `out` (an array) is
//                                 emptied and refilled when given
//   fillCell(into, seed, world, cell, density, only)
//                                 the placer's one cell, written into `into` (`{ kind, z, x, y, rot, scale }`); false for
//                                 none. `only` names the one kind a forced word allows (and lets a debug-only kind in)
//   surfaceWord(w), pieceWord(w)  the debug words: `<world>:<surface>` -> `{ world, surface }` and `piece:<name>` -> name
//                                 (or null), over the registered fills
//
// A fill spec:
//   surfaces  `{ name: (ctx, uvw) => colour }`: TSL functions in the order that `surfaceAt`'s indices follow. `uvw` is
//             what the world's own colour hook hands them (its wall coordinates); the world's shader blends `a` and `b`
//             (fill-kit.js `blendSurfaces`), so the shared land shader never grows a branch
//   pieces    `{ name: { geometry(T), material(ctx), weight, radius, size: [lo, hi], reach: [lo, hi], arc: [from, to],
//             place, spin, anchor, extras, debugOnly } }`: one instanced draw each. `radius` is the geometry's own half
//             size at scale 1; `reach` the extra distance past the clearance; `arc` the angles (radians round the flight
//             line, 0 = to the right, pi/2 = up) a piece may take; `place` 'side' (off the line, the default) or 'around'
//             (on the line: x = y = 0, the geometry keeps its own opening of at least `CLEAR` for the camera: gates,
//             arches, catwalks, rooms); `spin` false (default true) keeps the piece facing the flight; `anchor` 'camera'
//             (the default: the flight's height), 'line' (the flight's own lift) or 'floor' (the world's floor under it);
//             `mirror` true puts about half the placements at the mirrored angle (pi minus it: the other side of the flight line); `extras` true draws the kind only while the world's effects (`wfx`) are on (the kit builds and warms it only then); `debugOnly` keeps it out of
//             play unless `piece:<name>` forces it
//   life      `[() => ({ name, build(ctx, seed, kit), update(ctx, frame, kit), dispose(ctx) })]`: factories, because a
//             world made ahead and the live one each build their own
//   window    `{ ahead, behind }`: how far along the flight (units, ahead = toward -z) pieces are placed (default 384, 96)
//   scheduleWord  the one surface word that runs the schedule instead of forcing that surface (a world's test word)

import { hashStr } from '../rng.js';

export const BLEND = 24;
export const BAR_Z = 64;
export const CELL = 48;
export const CLEAR = 12;
const BLOCK_BARS = 12;

/** How a block of 12 bars is cut into runs (each 2 to 6 bars). */
const PATTERNS = Object.freeze([
  [6, 6], [4, 4, 4], [3, 3, 3, 3], [2, 2, 2, 2, 2, 2], [5, 4, 3], [2, 4, 6], [3, 5, 4], [6, 3, 3], [4, 2, 6], [2, 6, 4],
  [3, 3, 6], [5, 5, 2],
].map((p) => Object.freeze(p)));

// an integer hash of a few numbers (a murmur finaliser chained): the schedule and the placer draw from it with no
// string, closure or generator per call
const mix = (h) => {
  let x = h | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
};
const seedKey = (seed) => Math.floor(seed * 4096) | 0;
/** The draw `i` (0 to 1) of the stream `base`. */
const draw = (base, i) => mix(base + Math.imul(i + 1, 0x9e3779b1)) / 4294967296;

const FILLS = new Map();
const KEYS = new Map();
// the names of each registered fill, made once (the placer and the schedule read them every step)
const NAMES = new Map();
const NONE = Object.freeze([]);

export function registerFill(world, spec) {
  FILLS.set(world, spec);
  KEYS.set(world, hashStr(world));
  NAMES.set(world, { surfaces: Object.keys(spec.surfaces ?? {}), pieces: Object.keys(spec.pieces ?? {}) });
  return spec;
}
export const fillOf = (world) => FILLS.get(world) ?? null;
export const surfaceNames = (world) => NAMES.get(world)?.surfaces ?? NONE;
export const pieceNames = (world) => NAMES.get(world)?.pieces ?? NONE;

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

const SHUFFLE = new Int32Array(64);

/** The surface of run `r` of block `b`: slot `r` (wrapping) of a seeded shuffle of `0..n-1`. */
function pickIn(sk, wk, section, b, r, n) {
  const base = mix(mix(mix(sk ^ wk) ^ (section | 0)) ^ b ^ 0x5eed);
  for (let i = 0; i < n; i++) SHUFFLE[i] = i;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(draw(base, i) * (i + 1));
    const held = SHUFFLE[i];
    SHUFFLE[i] = SHUFFLE[j];
    SHUFFLE[j] = held;
  }
  return SHUFFLE[r % n];
}

function runOf(sk, wk, bar, out) {
  const b = Math.floor(bar / BLOCK_BARS);
  const pattern = PATTERNS[mix(mix(sk ^ wk) ^ b ^ 0x9a77) % PATTERNS.length];
  const into = bar - b * BLOCK_BARS;
  let start = 0;
  let r = 0;
  while (r < pattern.length - 1 && into >= start + pattern[r]) {
    start += pattern[r];
    r++;
  }
  out.block = b;
  out.run = r;
  out.start = b * BLOCK_BARS + start;
  out.len = pattern[r];
  return out;
}

const RUN = { block: 0, run: 0, start: 0, len: 0 };

export function surfaceAt(seed, world, z, section = 0, out = { a: 0, b: 0, mix: 0 }) {
  const n = Math.min(surfaceNames(world).length, SHUFFLE.length);
  out.a = 0;
  out.b = 0;
  out.mix = 0;
  if (n < 1) return out;
  const at = Math.abs(z) / BAR_Z;
  const half = BLEND / BAR_Z / 2;
  const sec = typeof section === 'function' ? section : null;
  // the run just before the point and the run just after it: the same run is one surface, two runs a blend across
  // their boundary (the same going either way along the flight)
  const sk = seedKey(seed);
  const wk = KEYS.get(world);
  let run = runOf(sk, wk, Math.max(0, at - half), RUN);
  const keyLo = run.block * 8 + run.run;
  out.a = pickIn(sk, wk, sec ? sec(run.block) : section, run.block, run.run, n);
  run = runOf(sk, wk, at + half, RUN);
  if (run.block * 8 + run.run === keyLo) {
    out.b = out.a;
    return out;
  }
  out.b = pickIn(sk, wk, sec ? sec(run.block) : section, run.block, run.run, n);
  if (out.a !== out.b) {
    const m = clamp((at - run.start) / (2 * half) + 0.5);
    out.mix = m * m * (3 - 2 * m);
  }
  return out;
}

/** The run the point `u` (along the schedule, units) is in: surface `a`, the one of the run after it `b`, and where this run
 * ends (`end`, units). The kit moves `u` (it ends a run early at a section change or after a time cap); the order of the
 * surfaces is `surfaceAt`'s. `section` is as in `surfaceAt`. `out` is written in place when given. */
export function runAt(seed, world, u, section = 0, out = { a: 0, b: 0, end: 0 }) {
  const n = Math.min(surfaceNames(world).length, SHUFFLE.length);
  out.a = 0;
  out.b = 0;
  out.end = 1e12;
  if (n < 1) return out;
  const sk = seedKey(seed);
  const wk = KEYS.get(world);
  const sec = typeof section === 'function' ? section : null;
  let run = runOf(sk, wk, Math.max(0, u) / BAR_Z, RUN);
  out.a = pickIn(sk, wk, sec ? sec(run.block) : section, run.block, run.run, n);
  const endBar = run.start + run.len;
  out.end = endBar * BAR_Z;
  run = runOf(sk, wk, endBar + 0.001, RUN);
  out.b = pickIn(sk, wk, sec ? sec(run.block) : section, run.block, run.run, n);
  return out;
}

export const densityOf = (loud = 0, energy = 0) => clamp(0.15 + 0.5 * clamp(energy) + 0.55 * clamp(loud));

/** The odds a cell holds a piece at `density`. */
const oddsOf = (density) => 0.2 + 0.7 * clamp(density);

export function fillCell(into, seed, world, cell, density, only = null) {
  const spec = fillOf(world);
  if (!spec?.pieces) return false;
  const base = mix(mix(mix(seedKey(seed) ^ (KEYS.get(world) ?? 0)) ^ cell) ^ 0x91ece);
  // the draws are taken in a fixed order, so a piece never depends on the odds or the kinds in play
  const uExist = draw(base, 0);
  const uKind = draw(base, 1);
  const uAt = draw(base, 2);
  const uAngle = draw(base, 3);
  const uReach = draw(base, 4);
  const uRot = draw(base, 5);
  const uSize = draw(base, 6);
  const uSide = draw(base, 7);
  if (uExist >= oddsOf(density)) return false;
  // the kind: by weight over the kinds in play
  let total = 0;
  let name = null;
  for (const k in spec.pieces) {
    const p = spec.pieces[k];
    if (only ? k !== only : p.debugOnly === true) continue;
    total += p.weight ?? 1;
  }
  if (total <= 0) return false;
  let at = uKind * total;
  for (const k in spec.pieces) {
    const p = spec.pieces[k];
    if (only ? k !== only : p.debugOnly === true) continue;
    name = k;
    at -= p.weight ?? 1;
    if (at < 0) break;
  }
  const p = spec.pieces[name];
  const size = p.size ?? [1, 1];
  const scale = size[0] + (size[1] - size[0]) * uSize;
  const arc = p.arc ?? [0, Math.PI * 2];
  let angle = arc[0] + (arc[1] - arc[0]) * uAngle;
  // a mirrored kind stands on either side: half its placements take the angle reflected about the vertical axis
  if (p.mirror === true && uSide < 0.5) angle = Math.PI - angle;
  const reach = p.reach ?? [0, 20];
  const r = CLEAR + (p.radius ?? 1) * scale + reach[0] + (reach[1] - reach[0]) * uReach;
  const around = p.place === 'around';
  into.kind = name;
  into.z = (cell + 0.15 + 0.7 * uAt) * CELL;
  into.x = around ? 0 : r * Math.cos(angle);
  into.y = around ? 0 : r * Math.sin(angle);
  into.rot = p.spin === false ? 0 : uRot * Math.PI * 2;
  into.scale = scale;
  return true;
}

export function placePieces(seed, world, z0, z1, density, out = []) {
  out.length = 0;
  const lo = Math.floor(Math.min(z0, z1) / CELL);
  const hi = Math.floor(Math.max(z0, z1) / CELL);
  for (let c = lo; c <= hi; c++) {
    const piece = { kind: '', z: 0, x: 0, y: 0, rot: 0, scale: 1 };
    if (fillCell(piece, seed, world, c, density)) out.push(piece);
  }
  return out;
}

/** `<world>:<surface>` of a registered fill: `{ world, surface }`, else null. */
export function surfaceWord(w) {
  const i = typeof w === 'string' ? w.indexOf(':') : -1;
  if (i < 1) return null;
  const world = w.slice(0, i);
  const surface = w.slice(i + 1);
  return surfaceNames(world).includes(surface) ? { world, surface } : null;
}

/** `piece:<name>` of a registered fill: the name, else null. */
export function pieceWord(w) {
  if (typeof w !== 'string' || !w.startsWith('piece:')) return null;
  const name = w.slice(6);
  for (const world of FILLS.keys()) if (pieceNames(world).includes(name)) return name;
  return null;
}
