/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The frame moments and the warps' frame parts, drawn in the post chain (tsl/post.js), made once with
// the chain:
//   shatter   the frame held at the start is cracked (bright thin lines spread from an impact for a
//             beat), then breaks into pieces that go over 1 to 2 s, in one of five breaks (`SHARD_PATTERNS`: falling
//             shards, a honeycomb turning on the spot, plates leaving row by row, rings blown out from the impact,
//             slanted pieces drawn into it), never the same twice running; the live scene
//             (darkened for the gap) behind them (the held picture is `held[0]`, captured once at the start)
//   planet    the picture curls into a globe: a polar remap of the coordinates, ground at the middle,
//             sky at the rim, mirrored about the vertical axis so there is no seam
//   screens   4, 9 or 16 tiles of the one frame (a seeded grid), each a crop (magnified about 1.43x at most)
//             with its own mirror and a strong tint opposite its neighbours', a wide black seam; each tile
//             shows the frame held at the start until its own delay, and the tiles shuffle on each beat
//   wire      a pass of its own: the scene's depth as thick neon edges coloured by depth, a faint scan grid,
//             the land as contour lines of height, on black
//   streaks   radial light rays from the middle and a pull toward it, at their peak when the world
//             changes (the warp's switch)
//   portal    after the switch a lit ring opens from the middle: the new world inside, the old frame
//             (held up to the switch) outside
//   fold      after the switch the old frame folds away like a page, lit along its crease, the new
//             world under it
// The flash warp is a `white` hit of tsl/hits.js; the camera half of planet, streaks, portal and fold
// is vj/timewarp.js. The four heavy kinds (`HEAVY`: shatter, planet, screens, wire) and the three warps
// (streaks, portal, fold) obey the budget's `vjfx`, read once when the moment or the warp starts (one
// that began with it on runs to its end, one that began without it draws nothing); Still
// (`V.level` 0) draws none. No picture is held while a drift runs (`V.drift.on`): the drift
// owns the held pair.
//
//   createMomentStage(parts)   `parts` and the returned stage are those of tsl/drift.js; `strengths`
//                              has `shatter`, `planet`, `screens`, `wire`, `streaks`, `portal` and
//                              `fold`, 0 at rest; `params` has `prog` (the moment's age over its
//                              length), `prog2` (the warp's, from its switch to its end), `seed` and
//                              `held` (1 once a picture is held for the effect)
//   looksOf(V, vjfx, out)      what `V` asks of the stage, written into `out` (`createLooks()`): the
//                              strengths, `prog`, `prog2`, `seed`, `on` (the kind in force, apart
//                              from its strength) and `capture` (a portal or a fold is switched: the
//                              old world is to be held, once); `out` also holds the `vjfx` each
//                              running kind started with
//   shardTable(seed, out, pattern)
//                              the 40 shards of a break (site, way, turn, delay), into the float
//                              array `out` the stage uploads at the start of a shatter
//   patternOf(seed, last, heard, since)
//                              which break (`SHARD_PATTERNS`) a moment of `seed` is, never the `last`: the
//                              one the music calls (`BREAK_CALLS`), the seed's own while it is not known
//   shardAt(x, y, age, tab, aspect, out)
//                              the shard drawn at a screen point `age` seconds into a shatter: `{ hit, id,
//                              qx, qy, margin, alpha }` (`q` the point's place in the held frame)
//   crackAt, impactOf          the crack lines' front over the first beat and the impact point of a seed
//   planetUv(x, y, k, out)     the curl's source point at strength k (0: the point itself)
//   tileOf(x, y, seed, out, grid, shuffle)
//                              the tile of a screen point: `{ tile, u, v, flip, hue, wake, edge }`, the source
//                              point of its crop, the hue turn, when it wakes (of the moment) and the
//                              distance to its seam; `gridOf(seed)` is 2, 3 or 4 tiles a side
//
// The shards' maths is written once (`shardCore`) and run on numbers here and on shader nodes in the
// stage, so the pure half is the shader's own: each shard is a Voronoi cell of the table's sites that
// moves by its own way and turns about its site, and a pixel is mapped back through each nearby
// shard's move to see whether it lies in the shard's cell. The curl and the tiles are written twice, in the same
// constants. A stage at rest costs what the base chain did: the work is under `If(strength > 0)` on a
// `toVar`, so `uv` and `color` of a neutral `V` do nothing. `held.swap()` changes `held[0]`: the held
// texture nodes are pointed at it each update. `uv`'s node is the composite's `vuv`.

import { HEAVY } from '../vj/state.js';
import { streakPeak } from '../vj/timewarp.js';
import { clamp as clamp01, ease as easeAt, sst as smooth } from '../num.js';
import { acesOf } from './lib.js';
import { chosen, createTurns } from '../by-ear.js';

/** The stage's strengths, by name. */
export const MOMENT_STRENGTHS = Object.freeze([
  'shatter', 'planet', 'screens', 'wire', 'streaks', 'portal', 'fold', 'bullet',
]);
/** The colour drained while a bullet moment holds time (the share of grey at its fullest). */
export const BULLET_DRAIN = 0.4;

const HEAVY_SET = new Set(HEAVY);
const WARP_KINDS = new Set(['streaks', 'portal', 'fold']);
const TAU = 6.28318530718;

/** The shards: a grid of `cols` x `rows` sites (the Voronoi cell of a site is a shard), moved by the
 * break's pattern (`shardTable`) by `dx` / `dy` screens (y down, times `SHARD_FALL` of the squared time),
 * turned by `rot` radians (times `SHARD_TURN` of the time) and starting `delay` (of the moment) late;
 * `reach` is a shard's largest radius from its site (screen heights). A shard's true neighbours must be
 * among the eight around it in the grid. `jitter` and `jitterY` are the random part of a site's place
 * across and down (of a cell), `dx`, `dyMin`, `dy` and `rot` the ranges of a falling shard. */
export const SHARD = Object.freeze({
  cols: 8, rows: 5, jitter: 0.65, jitterY: 0.45, dx: 0.5, dyMin: 0.35, dy: 0.9, rot: 2.4, delay: 0.35, reach: 0.34,
});
/** A shatter's timeline (seconds): the cracks spread over `crackS` (the held frame whole), the gap opens as
 * the shards start (each `delay` late, up to `SHARD.delay`) and each falls for `fallS`. */
export const SHATTER_S = Object.freeze({ crackS: 0.5, fallS: 1.5 });
/** The wire's depth edge: the jump of the view depth across a pixel, a share of it, from none to full. */
export const DEPTH_EDGE = Object.freeze([0.06, 0.3]);
/** The wire's contours: a line each `step` world units of height; and the view distance over which an edge's
 * brightness falls to a third (near bright, far dim). */
export const CONTOUR = Object.freeze({ step: 1.5 });
export const WIRE_NEAR = 45;
/** An edge's brightness at view distance `z`: near 1, far toward 0. */
export const wireNear = (z) => Math.exp(-z / WIRE_NEAR);
/** A shard's fall (screens, y down) and turn at the end of its fall time. */
export const SHARD_FALL = 1.2;
export const SHARD_TURN = 1.12;
/** The gap between the shards at its widest, a share of a shard's size. */
export const SHARD_GAP = 0.1;
/** The gap's opening: 0 until the cracks are done, full a moment after the first shard starts. */
export const gapOf = (age) => smooth(SHATTER_S.crackS - 0.1, SHATTER_S.crackS + 0.2, age);
/** The dark behind the shards (0 to 1): up as the gap opens, gone a second later. */
export const darkOf = (age) => smooth(SHATTER_S.crackS - 0.1, SHATTER_S.crackS + 0.15, age)
  * (1 - smooth(SHATTER_S.crackS + 0.4, SHATTER_S.crackS + 1.4, age));
/** The crack lines' front (screen heights from the impact) at `age`: past the far corner by the end of the beat. */
export const crackAt = (age) => 1.4 * clamp01(age / SHATTER_S.crackS);
/** The cracks' gain: bright over the beat, the shards' rim after it. */
export const crackGain = (age) => 1 - smooth(SHATTER_S.crackS * 0.9, SHATTER_S.crackS + 0.6, age);
/** The impact point of a break of `seed`, in the frame, written into `out` (`x`, `y`). */
export function impactOf(seed, out = {}) {
  out.x = 0.3 + 0.4 * hashOf(21, 1, seed);
  out.y = 0.3 + 0.4 * hashOf(21, 2, seed);
  return out;
}
/** The curl: the radius (in screen heights) at which the rim reaches the sky. */
export const PLANET = Object.freeze({ reach: 0.5, spin: 0.12 });
/** The tiles' crop: the zoom's range (1 over the zoom is the magnification: at most about 1.43: zoom >= 0.7), the tiles' grids
 * (a side), the share of the moment over which the tiles wake, the seam (of a tile's half width) and the hue. */
export const TILES = Object.freeze({
  zoom: 0.7, zoomRange: 0.3, grids: [2, 3, 4], wake: 0.45, seam: [0.41, 0.45], jitter: 0.5,
});
/** Tiles a side for a moment's seed (4, 9 or 16 tiles). */
export const gridOf = (seed) => TILES.grids[Math.min(TILES.grids.length - 1, Math.floor(hashOf(seed, 41, 7) * TILES.grids.length))];

// the hash of tsl/lib.js (h13), in float32 steps
const f32 = Math.fround;
const fract32 = (v) => f32(v - Math.floor(v));

/** The theme's h13 (tsl/lib.js) of three numbers, as the shader computes it. */
export function hashOf(x, y, z) {
  const ax = fract32(f32(x * 0.1031));
  const ay = fract32(f32(y * 0.1031));
  const az = fract32(f32(z * 0.1031));
  const d = f32(f32(f32(ax * f32(az + 31.32)) + f32(ay * f32(ay + 31.32))) + f32(az * f32(ax + 31.32)));
  const bx = f32(ax + d);
  const by = f32(ay + d);
  const bz = f32(az + d);
  return fract32(f32(f32(bx + by) * bz));
}

/** A moment's or a warp's seed as the integer (0 to 1023) the shards and tiles are hashed with. */
export const seedOf = (n) => (Number(n) >>> 0) % 1024;

const numberOps = {
  add: (a, b) => f32(a + b),
  sub: (a, b) => f32(a - b),
  mul: (a, b) => f32(a * b),
  div: (a, b) => f32(a / b),
  sqrt: (a) => f32(Math.sqrt(a)),
  cos: (a) => f32(Math.cos(a)),
  sin: (a) => f32(Math.sin(a)),
  min: (a, b) => (a < b ? a : b),
  max: (a, b) => (a > b ? a : b),
  lt: (a, b) => a < b,
  gt: (a, b) => a > b,
  and: (a, b) => a && b,
  let: (v) => {
    let box = v;
    return { get: () => box, set: (w) => { box = w; } };
  },
  when: (c, fn) => { if (c) fn(); },
};

/** The distance from the impact (screen heights of a 16:9 frame) at which a wave of delays is over. */
const WAVE = 1.3;
const fromImpact = (x, y, hit) => Math.min(1, Math.hypot(((x - hit.x) * 16) / 9, y - hit.y) / WAVE);

/** In cells: the plates' unevenness across and down, the rings' pull (the share of its distance a site at
 * the impact keeps) and the distance past which a site stays, and the slant's shift. */
const PLATE = Object.freeze([1.0, 0.75]);
const RING = Object.freeze({ pull: 0.33, radius: 3.5 });
const SLANT = 0.25;

// Where a pattern puts the site of grid place (`i`, `j`), in cells, into `at`
const SITES = {
  shards: (i, j, seed, hit, at) => {
    at.x = i + (1 - SHARD.jitter) / 2 + SHARD.jitter * hashOf(i, j, seed);
    at.y = j + (1 - SHARD.jitterY) / 2 + SHARD.jitterY * hashOf(i, j, seed + 137);
  },
  // every second row half a step on
  honeycomb: (i, j, seed, hit, at) => {
    at.x = i + 0.25 + 0.5 * (j % 2);
    at.y = j + 0.5;
  },
  // the columns and the rows of uneven width: rectangles
  plates: (i, j, seed, hit, at) => {
    at.x = i + 0.5 + PLATE[0] * (hashOf(i, 61, seed) - 0.5);
    at.y = j + 0.5 + PLATE[1] * (hashOf(j, 67, seed) - 0.5);
  },
  // drawn toward the impact: small pieces there, large ones around
  rings: (i, j, seed, hit, at) => {
    const dx = i + 0.5 - hit.x * SHARD.cols;
    const dy = j + 0.5 - hit.y * SHARD.rows;
    const t = Math.min(1, Math.hypot(dx, dy) / RING.radius);
    const g = RING.pull + (1 - RING.pull) * t;
    at.x = i + 0.5 - dx * (1 - g);
    at.y = j + 0.5 - dy * (1 - g);
  },
  // every second diagonal shifted along itself: long pieces on the slant
  slant: (i, j, seed, hit, at) => {
    const shift = (i + j) % 2 ? SLANT : -SLANT;
    at.x = i + 0.5 + shift;
    at.y = j + 0.5 + shift;
  },
};

// How the shard at site (`x`, `y`, in the frame) of grid place (`i`, `j`) goes: `dx`, `dy`, `rot`, `delay`
const fall = (i, j, seed, x, y, hit, m) => {
  m.dx = (hashOf(i, j, seed + 11) - 0.5) * SHARD.dx;
  m.dy = SHARD.dyMin + hashOf(i, j, seed + 23) * SHARD.dy;
  m.rot = (hashOf(i, j, seed + 37) - 0.5) * SHARD.rot;
  m.delay = hashOf(i, j, seed + 53) * SHARD.delay;
};

// turning on the spot, one after another from the impact outward
const spin = (i, j, seed, x, y, hit, m) => {
  m.dx = 0;
  m.dy = 0;
  m.rot = ((i + j) % 2 ? 1 : -1) * (3 + hashOf(i, j, seed + 37));
  m.delay = SHARD.delay * fromImpact(x, y, hit);
};
// out sideways, row by row from the top, every second row the other way
const rows = (i, j, seed, x, y, hit, m) => {
  m.dx = j % 2 ? -1 : 1;
  m.dy = 0;
  m.rot = 0;
  m.delay = (SHARD.delay * j) / (SHARD.rows - 1);
};
// blown out from the impact, the near ones first
const blown = (i, j, seed, x, y, hit, m) => {
  m.dx = (x - hit.x) * 1.3;
  m.dy = (y - hit.y) * 1.3;
  m.rot = (hashOf(i, j, seed + 37) - 0.5) * SHARD.rot;
  m.delay = SHARD.delay * fromImpact(x, y, hit);
};
// drawn into the impact with a swirl, the near ones first
const drawn = (i, j, seed, x, y, hit, m) => {
  m.dx = (hit.x - x) * 0.83;
  m.dy = (hit.y - y) * 0.83;
  m.rot = 1.2 + hashOf(i, j, seed + 37);
  m.delay = SHARD.delay * fromImpact(x, y, hit);
};

// a break: its sites and its way to go
const BREAKS = {
  shards: [SITES.shards, fall],
  honeycomb: [SITES.honeycomb, spin],
  plates: [SITES.plates, rows],
  rings: [SITES.rings, blown],
  slant: [SITES.slant, drawn],
};

/** The breaks' names. */
export const SHARD_PATTERNS = Object.freeze(Object.keys(BREAKS));

/** What in the music calls each break (by-ear.js `heardOf`): a loud song lets the shards fall, a bright one turns the
 * honeycomb, many drum hits send the plates off row by row, a heavy bass blows the rings out, a tune draws
 * the slant in. */
export const BREAK_CALLS = Object.freeze({
  shards: 'loud', honeycomb: 'bright', plates: 'dense', rings: 'bass', slant: 'tune',
});

/** The break for a moment of `seed`, never the `last` one again: the one the music calls most (`heard`, the measures as
 * places among real songs), where one that has waited longer is ahead by a little (`since(name)`, the breaks since it
 * was shown); the seed's own while nothing is `heard`. */
export function patternOf(seed, last = null, heard = null, since = () => 1) {
  const n = SHARD_PATTERNS.length;
  let k = Math.floor(hashOf(seed, 5, 29) * n);
  if (heard) {
    const ranked = SHARD_PATTERNS.map((_, i) => SHARD_PATTERNS[(k + i) % n]);
    return chosen(ranked, (name) => heard[BREAK_CALLS[name]], (name) => (name === last ? 0 : Math.max(since(name), 1)));
  }
  if (n > 1 && SHARD_PATTERNS[k] === last) k = (k + 1 + Math.floor(hashOf(seed, 7, 29) * (n - 1))) % n;
  return SHARD_PATTERNS[k];
}

/** The table of a break's shards for `seed` and `pattern`, into the float array `out` (8 floats a shard,
 * row by row): the site (`x`, `y` in the frame) and the way (`dx`, `dy`) at `[k*8]`, the turn, the delay
 * at `[k*8 + 4]`. */
export function shardTable(seed, out, pattern = 'shards') {
  const { cols, rows } = SHARD;
  const [site, way] = BREAKS[pattern];
  const hit = impactOf(seed);
  const at = { x: 0, y: 0 };
  const m = {
    dx: 0, dy: 0, rot: 0, delay: 0,
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = (j * cols + i) * 8;
      site(i, j, seed, hit, at);
      const x = at.x / cols;
      const y = at.y / rows;
      way(i, j, seed, x, y, hit, m);
      out[k] = x;
      out[k + 1] = y;
      out[k + 2] = m.dx;
      out[k + 3] = m.dy;
      out[k + 4] = m.rot;
      out[k + 5] = m.delay;
      out[k + 6] = 0;
      out[k + 7] = 0;
    }
  }
  return out;
}

/**
 * The shard drawn at the screen point (`x`, `y`) at progress `prog`, on the ops `o` (numbers or shader
 * nodes) and the table `tab` (`site(k)` -> `{ x, y }`, `move(k)` -> `{ dx, dy, rot, delay }`; `k` is
 * `row * cols + column`): each shard is moved (its fall and its turn about its site) and the point is
 * taken back through the inverse of that move; it is in the shard when that rest point is nearer its
 * site than the sites of the shard's eight neighbours and inside the frame. Shards are tried in order,
 * the last to cover the point wins; one farther than `reach` from the point is skipped. Returns
 * `{ hit, id, qx, qy, margin, alpha }` (`hit` 1 or 0, `q` the rest point in the frame, `margin` the
 * distance of the rest point to its shard's edge, in cells, `alpha` the shard's own fade).
 */
function shardCore(o, x, y, age, aspect, tab) {
  const { cols, rows, reach } = SHARD;
  const hit = o.let(0);
  const id = o.let(-1);
  const qx = o.let(0);
  const qy = o.let(0);
  const margin = o.let(0);
  const alpha = o.let(0);
  const ramp = o.min(o.max(o.div(o.sub(age, SHATTER_S.crackS - 0.1), 0.3), 0), 1);
  const gapE = o.mul(o.mul(o.mul(ramp, ramp), o.sub(3, o.mul(ramp, 2))), SHARD_GAP);
  const reach2 = reach * reach;
  for (let k = 0; k < cols * rows; k++) {
    const i = k % cols;
    const j = Math.floor(k / cols);
    const s = tab.site(k);
    const m = tab.move(k);
    const f = o.div(o.max(o.sub(o.sub(age, SHATTER_S.crackS), m.delay), 0), SHATTER_S.fallS);
    const fall = o.mul(o.mul(f, f), SHARD_FALL);
    const vx = o.mul(o.sub(o.sub(x, s.x), o.mul(m.dx, fall)), aspect);
    const vy = o.sub(o.sub(y, s.y), o.mul(m.dy, fall));
    o.when(o.lt(o.add(o.mul(vx, vx), o.mul(vy, vy)), reach2), () => {
      const a = o.mul(o.mul(m.rot, f), SHARD_TURN);
      const ca = o.cos(a);
      const sa = o.sin(a);
      const g = o.add(o.add(1, gapE), o.mul(f, 0.21));
      const rx = o.mul(o.add(o.mul(vx, ca), o.mul(vy, sa)), g);
      const ry = o.mul(o.sub(o.mul(vy, ca), o.mul(vx, sa)), g);
      const px = o.add(s.x, o.div(rx, aspect));
      const py = o.add(s.y, ry);
      // the distance of the rest point to the bisector of each neighbour, in cells (the least: the margin)
      const pcx = o.mul(px, cols);
      const pcy = o.mul(py, rows);
      const scx = o.mul(s.x, cols);
      const scy = o.mul(s.y, rows);
      let edge = 9;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ni = i + di;
          const nj = j + dj;
          if ((di === 0 && dj === 0) || ni < 0 || ni >= cols || nj < 0 || nj >= rows) continue;
          const n = tab.site(nj * cols + ni);
          const dx = o.sub(o.mul(n.x, cols), scx);
          const dy = o.sub(o.mul(n.y, rows), scy);
          const len2 = o.add(o.mul(dx, dx), o.mul(dy, dy));
          const along = o.add(o.mul(o.sub(pcx, scx), dx), o.mul(o.sub(pcy, scy), dy));
          edge = o.min(edge, o.div(o.sub(o.mul(len2, 0.5), along), o.sqrt(len2)));
        }
      }
      const inFrame = o.and(o.and(o.gt(px, 0), o.lt(px, 1)), o.and(o.gt(py, 0), o.lt(py, 1)));
      o.when(o.and(o.gt(edge, 0), inFrame), () => {
        hit.set(1);
        id.set(k);
        qx.set(px);
        qy.set(py);
        margin.set(edge);
        const t = o.min(o.max(o.div(o.sub(f, 0.62), 0.38), 0), 1);
        alpha.set(o.sub(1, o.mul(o.mul(t, t), o.sub(3, o.mul(t, 2)))));
      });
    });
  }
  return { hit, id, qx, qy, margin, alpha };
}

/** The shard drawn at (`x`, `y`) (screen units, y down) `age` seconds into the break of the table `tab` (a float
 * array of `shardTable`), for a frame `aspect` wide over high: `{ hit, id, qx, qy, margin, alpha, claims }`. */
export function shardAt(x, y, age, tab, aspect, out = {}) {
  const view = {
    site: (k) => ({ x: tab[k * 8], y: tab[k * 8 + 1] }),
    move: (k) => ({
      dx: tab[k * 8 + 2], dy: tab[k * 8 + 3], rot: tab[k * 8 + 4], delay: tab[k * 8 + 5],
    }),
  };
  // `claims`: how many shards cover the point (`hit` is set once by each)
  let claims = 0;
  let boxes = 0;
  const counting = {
    ...numberOps,
    let: (v) => {
      const box = numberOps.let(v);
      if (boxes++) return box;
      return { get: box.get, set: (w) => { claims++; box.set(w); } };
    },
  };
  const r = shardCore(counting, x, y, age, aspect, view);
  for (const name of Object.keys(r)) out[name] = r[name].get();
  out.claims = claims;
  return out;
}

/** The curl's source point for (`x`, `y`) at strength `k` (0 to 1), into `out`: the picture in polar
 * form (the angle across, the radius up from the ground at the middle to the sky at `PLANET.reach`
 * screen heights), eased in. `aspect` is the width over the height; `spin` turns the globe. */
export function planetUv(x, y, k, out, aspect = 1.6, spin = 0) {
  const dx = (x - 0.5) * aspect;
  const dy = y - 0.5;
  const rho = Math.sqrt(dx * dx + dy * dy);
  const w = fract32(Math.atan2(dy, dx) / TAU + 0.25 + spin);
  const sx = 1 - Math.abs(w * 2 - 1);
  const sy = 1 - Math.min(rho / PLANET.reach, 1);
  const e = easeAt(k);
  out[0] = x * (1 - e) + sx * e;
  out[1] = y * (1 - e) + sy * e;
  return out;
}

/** The tile of (`x`, `y`) for `seed` on a `grid` x `grid` wall, after `shuffle` beats: the tile's number, its crop's
 * source point (`u`, `v`, in the frame), whether the crop is mirrored, the hue it turns by (radians: the
 * checkerboard's two colours half a turn apart), when it wakes (a share of the moment) and the distance to
 * its seam (0 at the middle, 0.5 at the edge). A crop shows 0.7 to 1 of the frame (a magnification of at
 * most about 1.43). */
export function tileOf(x, y, seed, out = {}, grid = 2, shuffle = 0) {
  const s = seed + (shuffle % 64) * 16;
  const tx = Math.min(Math.floor(x * grid), grid - 1);
  const ty = Math.min(Math.floor(y * grid), grid - 1);
  const tile = tx + grid * ty;
  const lu = x * grid - tx;
  const lv = y * grid - ty;
  const zoom = TILES.zoom + TILES.zoomRange * hashOf(tile, 3, s);
  const cx = 0.5 + (hashOf(tile, 5, s) - 0.5) * (1 - zoom);
  const cy = 0.5 + (hashOf(tile, 7, s) - 0.5) * (1 - zoom);
  const flip = hashOf(tile, 9, s) < 0.5 ? 1 : 0;
  out.tile = tile;
  out.flip = flip;
  out.u = cx + ((flip ? 1 - lu : lu) - 0.5) * zoom;
  out.v = cy + (lv - 0.5) * zoom;
  out.zoom = zoom;
  out.hue = ((tx + ty) % 2) * (TAU / 2) + hashOf(13, 11, s) * TAU + (hashOf(tile, 11, s) - 0.5) * TILES.jitter;
  out.wake = hashOf(tile, 13, seed) * TILES.wake;
  out.edge = Math.max(Math.abs(lu - 0.5), Math.abs(lv - 0.5));
  return out;
}

/** The life of a moment of progress `p` (0 to 1): in over the first tenth, out over the last eighth. */
export const lifeOf = (p) => smooth(0, 0.1, p) * (1 - smooth(0.88, 1, p));
/** A shatter's: its shards carry their own timing, so its picture only fades in and out at the ends. */
const shatterLifeOf = (p) => smooth(0, 0.05, p) * (1 - smooth(0.93, 1, p));
/** The streaks' amplitude: a quick rise to the switch, then an eased return over the rest of the warp (the
 * timewarp's `streakPeak`; the rays and the camera follow the one curve). */
export const peakOf = streakPeak;

/** A `looksOf` target: the strengths, `prog`, `prog2`, `seed`, `capture` and `on` by kind, and the `latch`
 * (the kind, seed and age last seen, and the `vjfx` it started with, of the moment and of the warp). */
export function createLooks() {
  const looks = {
    prog: 0,
    prog2: 0,
    age: 0,
    seed: 0,
    capture: false,
    on: {},
    latch: {
      moment: {
        kind: null, seed: 0, age: 0, fx: true,
      },
      warp: {
        kind: null, seed: 0, age: 0, fx: true,
      },
    },
  };
  for (const name of MOMENT_STRENGTHS) {
    looks[name] = 0;
    looks.on[name] = false;
  }
  return looks;
}

/** The `vjfx` a moment or a warp (`x`, a slot of `V`) started with: read when its kind or seed changes or
 * its age goes back (a new one), kept until it ends. */
function latchOf(latch, x, vjfx) {
  if (!x.kind) {
    latch.kind = null;
    return true;
  }
  if (latch.kind !== x.kind || latch.seed !== x.seed || x.age < latch.age) {
    latch.kind = x.kind;
    latch.seed = x.seed;
    latch.fx = vjfx !== false;
  }
  latch.age = x.age;
  return latch.fx;
}

/**
 * What `V` asks of the stage, written into `out`. A moment's or a warp's strength is the VJ's own `k`
 * (Calm's half is the conductor's) times the kind's life; the heavy kinds and the warps draw only if
 * `vjfx` was on when they started (`latchOf`); a level of 0 (Still) draws none. The
 * portal and the fold draw only after the warp's switch (`V.warp.switched`); from it `capture` is true
 * (the stage takes the held frame on the edge, while the last draw is still the old world).
 */
export function looksOf(V, vjfx, out) {
  for (const name of MOMENT_STRENGTHS) {
    out[name] = 0;
    out.on[name] = false;
  }
  out.prog = 0;
  out.prog2 = 0;
  out.age = 0;
  out.seed = 0;
  out.capture = false;
  if (!V) return out;
  const momentFx = latchOf(out.latch.moment, V.moment, vjfx);
  const warpFx = latchOf(out.latch.warp, V.warp, vjfx);
  if (!(V.level > 0)) return out;
  const m = V.moment;
  if (m.kind && HEAVY_SET.has(m.kind) && momentFx && m.kind in out.on) {
    const p = clamp01(m.age / Math.max(m.dur, 1e-3));
    out.on[m.kind] = true;
    out[m.kind] = clamp01(m.k ?? 1) * (m.kind === 'shatter' ? shatterLifeOf(p) : lifeOf(p));
    out.prog = p;
    out.age = m.age;
    out.seed = seedOf(m.seed);
  } else if (m.kind === 'bullet') {
    // time is held: the colour drains a little while it holds
    out.bullet = clamp01(m.k ?? 1) * BULLET_DRAIN * lifeOf(clamp01(m.age / Math.max(m.dur, 1e-3)));
  }
  const w = V.warp;
  if (w.kind && WARP_KINDS.has(w.kind) && warpFx) {
    const dur = Math.max(w.dur, 1e-3);
    const p = clamp01(w.age / dur);
    const k = clamp01(w.k ?? 1);
    out.on[w.kind] = true;
    if (w.kind === 'streaks') {
      out.streaks = k * peakOf(w.age, w.dur, w.switchAt);
    } else if (w.switched) {
      out[w.kind] = k * (1 - smooth(0.92, 1, p));
      out.prog2 = clamp01((w.age - w.switchAt) / Math.max(w.dur - w.switchAt, 1e-3));
      out.capture = true;
    }
    if (!m.kind || !out.on[m.kind]) out.seed = seedOf(w.seed);
  }
  return out;
}

/** The shader's side of the pure core: the ops of `shardCore` as nodes (`let` a `toVar`, `when` an `If`). */
function shaderOpsOf(S) {
  const f = (v) => (typeof v === 'number' ? S.float(v) : v);
  return {
    add: (a, b) => f(a).add(b),
    sub: (a, b) => f(a).sub(b),
    mul: (a, b) => f(a).mul(b),
    div: (a, b) => f(a).div(b),
    sqrt: (a) => S.sqrt(f(a)),
    cos: (a) => S.cos(f(a)),
    sin: (a) => S.sin(f(a)),
    min: (a, b) => S.min(f(a), f(b)),
    max: (a, b) => S.max(f(a), f(b)),
    lt: (a, b) => f(a).lessThan(b),
    gt: (a, b) => f(a).greaterThan(b),
    and: (a, b) => a.and(b),
    let: (v) => {
      const node = f(v).toVar();
      return { get: () => node, set: (w) => node.assign(w) };
    },
    when: (c, fn) => S.If(c, fn),
  };
}

export function createMomentStage(parts) {
  const { S, held } = parts;
  const strengths = Object.fromEntries(MOMENT_STRENGTHS.map((name) => [name, S.uniform(0)]));
  const params = {
    prog: S.uniform(0), prog2: S.uniform(0), age: S.uniform(0), seed: S.uniform(0), held: S.uniform(0), heldExp: S.uniform(1),
    grid: S.uniform(2), shuffle: S.uniform(0),
  };
  // the shards of the running shatter (`shardTable`), and the uniform array the shader reads them from
  const table = new Float32Array(SHARD.cols * SHARD.rows * 8);
  let shardVec = null;
  const syncTable = () => {
    if (!shardVec) return;
    for (let i = 0; i < shardVec.length; i++) shardVec[i].set(table[i * 4], table[i * 4 + 1], table[i * 4 + 2], table[i * 4 + 3]);
  };
  const looks = createLooks();
  const state = {
    shatterOn: false, screensOn: false, start: false, switchedOn: false, shuffles: 0, pattern: null,
  };
  // the breaks this page has shown
  const turns = createTurns();
  const waited = (name) => turns.since('break', name);
  let graph = null;
  // the shatter's own pass: the shards are drawn into `shatterRT` (colour and cover) only while a shatter
  // runs, and the composite reads that picture; the shards' maths (40 shards, each against its eight
  // neighbours) inside the composite itself slows every frame, shatter or not
  let shatterRT = null;
  let shatterQuad = null;
  let shatterSize = null;
  // the wire's own pass: the depth drawn as neon edges, a scan grid and contour lines into `wireRT`, only while
  // a wire runs; the composite reads that picture
  let wireRT = null;
  let wireQuad = null;
  let wireInfo = null;
  // the held texture's nodes: pointed at `held[0]`'s texture each update (the pair may swap)
  const heldNodes = [];
  let heldBase = null;
  const retarget = () => {
    const tex = held?.[0]?.texture;
    if (!heldBase || !tex || heldBase.value === tex) return;
    heldBase.value = tex;
    for (const node of heldNodes) node.value = tex;
  };

  /** The shader graph, built once when the composite first asks for the stage's nodes. */
  function build() {
    const {
      S: SS, T, lib, u, uniforms, depthTex, camera, renderer,
    } = parts;
    const {
      vec2, vec3, float, mix, abs, floor, fract, smoothstep, sin, cos, sqrt, exp, pow, min, max, select,
      If, length, dot, screenUV,
    } = SS;
    const { prog, prog2, seed } = params;
    const asp = vec2(uniforms.res.x.div(uniforms.res.y), 1);
    const shaderOps = shaderOpsOf(SS);
    shardVec = Array.from({ length: table.length / 4 }, () => new T.Vector4());
    const shardU = SS.uniformArray(shardVec, 'vec4');
    syncTable();
    const shardTab = {
      site: (k) => ({ x: shardU.element(2 * k).x, y: shardU.element(2 * k).y }),
      move: (k) => ({
        dx: shardU.element(2 * k).z, dy: shardU.element(2 * k).w, rot: shardU.element(2 * k + 1).x, delay: shardU.element(2 * k + 1).y,
      }),
    };
    shatterRT = new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false });
    shatterSize = new T.Vector2();
    wireRT = new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false });
    wireInfo = { texel: SS.uniform(new T.Vector2(1, 1)), scale: SS.uniform(1) };
    const wireNode = SS.texture(wireRT.texture);
    const shatterNode = SS.texture(shatterRT.texture);
    const white = vec3(1, 1, 1);
    const light = SS.pow(mix(u.colA, white, 0.55), vec3(0.4545));
    const ease = (k) => k.mul(k).mul(float(3).sub(k.mul(2)));
    const hash = (a, b, c) => lib.h13(vec3(float(a), float(b), float(c)));

    // the held frame (the scene as it was captured), shown as the composite shows a scene colour (`parts.display`: tone with
    // the roll-off, encode, the S-curve and the grade, at the exposure it was captured with); it has no bloom
    heldBase = SS.texture(held[0].texture);
    const heldAt = (p) => {
      const node = heldBase.sample(p).level(0);
      heldNodes.push(node);
      return node;
    };
    const aces = acesOf(SS);
    const heldColour = (p) => {
      if (parts.display) return parts.display(heldAt(SS.clamp(p, 0, 1)).rgb, params.heldExp);
      const c = SS.pow(aces(heldAt(SS.clamp(p, 0, 1)).rgb.mul(params.heldExp)), vec3(0.4545));
      return mix(c, c.mul(c).mul(float(3).sub(c.mul(2))), 0.3);
    };
    const lum = (c) => dot(c, vec3(0.2126, 0.7152, 0.0722));

    // the curl
    const planetUvNode = (p, k) => {
      const d = p.sub(0.5).mul(asp);
      const rho = length(d);
      const spin = prog.mul(PLANET.spin).add(seed.mul(0.37));
      const w = fract(SS.atan(d.y, d.x).div(TAU).add(0.25).add(spin));
      const sx = float(1).sub(abs(w.mul(2).sub(1)));
      const sy = float(1).sub(min(rho.div(PLANET.reach), 1));
      return mix(p, vec2(sx, sy), ease(k));
    };
    // the tiles of a `grid` x `grid` wall (the pure `tileOf`): the source point of the crop and the hue of
    // the tile of `p`, when it wakes and the distance to its seam
    const tileNodes = (p) => {
      const n = params.grid;
      const tx = min(floor(p.x.mul(n)), n.sub(1));
      const ty = min(floor(p.y.mul(n)), n.sub(1));
      const tile = tx.add(ty.mul(n));
      const lu = p.x.mul(n).sub(tx);
      const lv = p.y.mul(n).sub(ty);
      const sd = seed.add(params.shuffle);
      const zoom = float(TILES.zoom).add(hash(tile, 3, sd).mul(TILES.zoomRange));
      const cx = hash(tile, 5, sd).sub(0.5).mul(float(1).sub(zoom)).add(0.5);
      const cy = hash(tile, 7, sd).sub(0.5).mul(float(1).sub(zoom)).add(0.5);
      const flip = select(hash(tile, 9, sd).lessThan(0.5), float(1), float(0));
      const lx = mix(lu, float(1).sub(lu), flip);
      const parity = tx.add(ty).sub(floor(tx.add(ty).mul(0.5)).mul(2));
      return {
        src: vec2(cx.add(lx.sub(0.5).mul(zoom)), cy.add(lv.sub(0.5).mul(zoom))),
        hue: parity.mul(TAU / 2).add(hash(13, 11, sd).mul(TAU)).add(hash(tile, 11, sd).sub(0.5).mul(TILES.jitter)),
        wake: hash(tile, 13, seed).mul(TILES.wake),
        edge: max(abs(lu.sub(0.5)), abs(lv.sub(0.5))),
      };
    };
    const hueTurn = (c, a) => {
      const ax = vec3(0.57735, 0.57735, 0.57735);
      const ca = cos(a);
      const sa = sin(a);
      return c.mul(ca).add(SS.cross(ax, c).mul(sa)).add(ax.mul(dot(ax, c)).mul(float(1).sub(ca)));
    };

    // each shard of the table, moved and turned, covers the pixel or not; the picture the shard shows is
    // the held frame at its rest point, with a rim of the palette's light; the live scene is behind.
    // The shards' statements (their `If`s and assignments) belong to the pass's own function: built here,
    // inside the composite's, they would land in the composite's stack and leave the pass's variables at 0
    const shatterMaterial = new T.NodeMaterial();
    shatterMaterial.fragmentNode = SS.Fn(() => {
      const sh = shardCore(shaderOps, screenUV.x, screenUV.y, params.age, asp.x, shardTab);
      const cover = sh.hit.get().mul(sh.alpha.get()).mul(params.held);
      const margin = sh.margin.get();
      // the cracks: thin bright lines on the shards' edges, spreading from the impact over the first beat
      // (the front in screen heights), then the shards' own faint rim
      const impact = vec2(hash(21, 1, seed).mul(0.4).add(0.3), hash(21, 2, seed).mul(0.4).add(0.3));
      const front = float(1.4).mul(SS.clamp(params.age.div(SHATTER_S.crackS), 0, 1));
      const reached = float(1).sub(smoothstep(front.sub(0.12), front, length(vec2(sh.qx.get(), sh.qy.get()).sub(impact).mul(asp))));
      const gain = float(1).sub(smoothstep(SHATTER_S.crackS * 0.9, SHATTER_S.crackS + 0.6, params.age));
      const rim = float(1).sub(smoothstep(0.004, 0.035, margin));
      const shardColour = heldColour(vec2(sh.qx.get(), sh.qy.get())).add(light.mul(rim).mul(reached).mul(gain.mul(1.4).add(0.35)));
      return SS.vec4(shardColour, cover.mul(smoothstep(0, 0.012, margin)));
    })();
    shatterQuad = new T.QuadMesh(shatterMaterial);

    // the wire's pass: depth to neon edges (2 to 3 px at 1080p: a tap 1.4 px off each way) coloured by depth
    // (near bright, far dim), a faint scan grid on the black, and the land as contour lines of world height
    const gpu = renderer?.coordinateSystem === T?.WebGPUCoordinateSystem;
    const zmap = gpu ? [1, 0] : [2, -1];
    const wireMaterial = new T.NodeMaterial();
    wireMaterial.fragmentNode = SS.Fn(() => {
      const hue = SS.pow(SS.clamp(u.colA.mul(1.7).add(0.12), 0, 1), vec3(0.4545));
      const here = screenUV;
      const k = wireInfo.scale;
      const off = wireInfo.texel.mul(k.mul(1.4));
      let edge = float(0);
      let nearest = float(1e4);
      let grid = float(0);
      let contour = float(0);
      if (depthTex && camera) {
        const { near, far } = camera;
        const zAt = (p) => float(near * far).div(float(far).sub(depthTex.sample(SS.clamp(p, 0, 1)).level(0).x.mul(far - near)));
        const zc = zAt(here);
        const taps = [zAt(here.add(vec2(off.x, 0))), zAt(here.sub(vec2(off.x, 0))), zAt(here.add(vec2(0, off.y))), zAt(here.sub(vec2(0, off.y)))];
        let jump = float(0);
        nearest = zc;
        for (const z of taps) {
          jump = max(jump, abs(z.sub(zc)).div(min(z, zc)));
          nearest = min(nearest, z);
        }
        edge = smoothstep(DEPTH_EDGE[0], DEPTH_EDGE[1], jump);
        // the world height of the pixel, in steps of CONTOUR.step: a line where it crosses a whole step
        const d = depthTex.sample(here).level(0).x;
        const nd = vec2(here.x.mul(2).sub(1), here.y.oneMinus().mul(2).sub(1));
        const h = uniforms.viewProjInv.mul(SS.vec4(nd, d.mul(zmap[0]).add(zmap[1]), 1));
        const fy = h.y.div(h.w).div(CONTOUR.step);
        const f = fract(fy);
        const w = SS.clamp(SS.fwidth(fy).mul(k.mul(0.9)), 0.02, 0.4);
        const land = float(1).sub(smoothstep(0.9990, 0.9999, d));
        contour = float(1).sub(smoothstep(0, w, min(f, float(1).sub(f)))).mul(land).mul(float(1).sub(edge));
      }
      const cell = float(64).mul(k);
      const px = here.mul(wireInfo.texel.reciprocal());
      const gx = fract(px.x.div(cell));
      const gy = fract(px.y.div(cell).add(prog.mul(2)));
      grid = float(1).sub(smoothstep(0, float(1.2).mul(k).div(cell), min(min(gx, float(1).sub(gx)), min(gy, float(1).sub(gy)))));
      const near01 = exp(nearest.div(-WIRE_NEAR));
      const edgeCol = mix(hue.mul(0.3), mix(hue, white, 0.6), near01).mul(edge).mul(1.6);
      const contourCol = mix(hue.mul(0.25), hue.mul(0.9), near01).mul(contour);
      return SS.vec4(edgeCol.add(contourCol).add(hue.mul(grid).mul(0.07)), 1);
    })();
    wireQuad = new T.QuadMesh(wireMaterial);

    function uv(node) {
      const p = node.toVar();
      If(strengths.planet.greaterThan(0), () => {
        p.assign(planetUvNode(p, strengths.planet));
      });
      If(strengths.screens.greaterThan(0), () => {
        p.assign(mix(p, tileNodes(p).src, ease(strengths.screens)));
      });
      If(strengths.streaks.greaterThan(0), () => {
        // the pull toward the middle: the picture rushes at the viewer as the world changes
        const d = p.sub(0.5);
        p.assign(vec2(0.5, 0.5).add(d.mul(float(1).sub(strengths.streaks.mul(0.32)))));
      });
      return p;
    }

    function color(node, uvNode) {
      const toned = node.toVar();
      const here = screenUV;
      const d0 = here.sub(0.5).mul(asp);
      const rho0 = length(d0);
      const corner = float(0.5).mul(sqrt(asp.x.mul(asp.x).add(1)));

      If(strengths.shatter.greaterThan(0), () => {
        // the shards' picture (their own pass): colour, and the share of the pixel a shard covers
        const shard = shatterNode.sample(here).level(0);
        const dark = smoothstep(SHATTER_S.crackS - 0.1, SHATTER_S.crackS + 0.15, params.age)
          .mul(float(1).sub(smoothstep(SHATTER_S.crackS + 0.4, SHATTER_S.crackS + 1.4, params.age)));
        const behind = toned.mul(float(1).sub(dark.mul(0.8)));
        toned.assign(mix(toned, mix(behind, shard.rgb, shard.a), strengths.shatter));
      });

      If(strengths.screens.greaterThan(0), () => {
        const t = tileNodes(here);
        // a tile shows the frame held at the start until its own delay (a wave across the wall), then the live one
        const wake = smoothstep(t.wake, t.wake.add(0.04), prog);
        const seen = mix(toned, mix(heldColour(t.src), toned, wake), params.held);
        const turned = hueTurn(seen, t.hue);
        const tinted = mix(vec3(lum(turned)), turned, 1.5);
        const line = smoothstep(TILES.seam[0], TILES.seam[1], t.edge);
        toned.assign(mix(toned, tinted.mul(float(1).sub(line)), ease(strengths.screens)));
      });

      If(strengths.portal.greaterThan(0), () => {
        const k = strengths.portal;
        const grow = float(1).sub(pow(float(1).sub(prog2), 3));
        const radius = corner.mul(1.25).mul(grow);
        const width = prog2.mul(0.06).add(0.02);
        const inside = float(1).sub(smoothstep(radius.sub(width.mul(0.5)), radius.add(width.mul(0.5)), rho0));
        const old = heldColour(here);
        const base = mix(mix(toned, old, params.held), toned, inside);
        const z = rho0.sub(radius).div(width);
        const rim = exp(z.mul(z).negate()).mul(float(1).sub(smoothstep(0.5, 0.8, prog2)));
        toned.assign(mix(toned, base.add(light.mul(rim).mul(1.4)), k));
      });

      If(strengths.fold.greaterThan(0), () => {
        const k = strengths.fold;
        // the crease runs across a seeded direction, sweeping from one side of the frame past the other
        const ang = seed.mul(0.37).fract().mul(TAU);
        const n = vec2(cos(ang), sin(ang));
        const ext = float(0.5).mul(abs(n.x).mul(asp.x).add(abs(n.y)));
        const f = ext.mul(float(1).sub(float(2.6).mul(prog2.mul(0.55).add(ease(prog2).mul(0.45)))));
        const dd = dot(d0, n);
        const aa = float(0.003);
        // the page: the old frame up to the crease, its far side turned over onto it (darker, the back)
        const page = float(1).sub(smoothstep(f.sub(aa), f.add(aa), dd));
        const mirrored = here.add(n.mul(f.sub(dd).mul(2)).div(asp));
        // the flap is the page's far side: only where its mirror point is in the frame
        const inFrame = smoothstep(0, 0.004, mirrored.x).mul(float(1).sub(smoothstep(0.996, 1, mirrored.x)))
          .mul(smoothstep(0, 0.004, mirrored.y)).mul(float(1).sub(smoothstep(0.996, 1, mirrored.y)));
        const flapOn = smoothstep(f.mul(2).sub(ext).sub(aa), f.mul(2).sub(ext).add(aa), dd).mul(inFrame);
        const front = heldColour(here);
        const back = heldColour(mirrored).mul(float(0.42).add(exp(dd.sub(f).mul(5)).mul(0.3)));
        const paper = mix(front, back, flapOn.mul(page));
        const crease = exp(abs(dd.sub(f)).div(0.012).negate()).mul(float(1).sub(prog2.mul(prog2)));
        const shade = float(1).sub(float(0.5).mul(exp(max(dd.sub(f), 0).div(-0.09)))
          .mul(float(1).sub(smoothstep(0.6, 1, prog2))).mul(float(1).sub(page)));
        const under = toned.mul(shade);
        const folded = mix(under, paper, page).add(light.mul(crease).mul(1.2));
        toned.assign(mix(toned, mix(toned, folded, params.held), k));
      });

      If(strengths.wire.greaterThan(0), () => {
        // the wire's own pass (colour on black)
        toned.assign(mix(toned, wireNode.sample(here).level(0).rgb, ease(strengths.wire)));
      });

      If(strengths.bullet.greaterThan(0), () => {
        // time held: a little of the colour drained
        toned.assign(mix(toned, vec3(lum(toned)), strengths.bullet));
      });

      If(strengths.streaks.greaterThan(0), () => {
        const k = strengths.streaks;
        const a = SS.atan(d0.y, d0.x).div(TAU).mul(56).add(seed.mul(1.7));
        const idx = floor(a);
        const strength = hash(idx, 17, seed);
        const across = abs(fract(a).sub(0.5));
        // the rays thin out as the pull lets go: narrower and fewer, not cut off
        const ray = float(1).sub(smoothstep(0.02, k.mul(0.7).add(0.3).mul(0.2), across))
          .mul(smoothstep(float(1).sub(k).mul(0.5).add(0.35), 1, strength));
        const reach = smoothstep(0, 0.08, rho0).mul(exp(rho0.mul(-1.1)));
        const wash = exp(rho0.mul(rho0).mul(-5)).mul(k.mul(k));
        const lit = light.mul(ray.mul(reach).mul(1.6).add(wash.mul(0.6))).mul(k);
        toned.assign(mix(toned, light, wash.mul(0.45)).add(lit));
      });
      return toned;
    }
    return { uv, color };
  }

  /** The shards' picture, at the held targets' size. */
  function drawShatter(renderer) {
    renderer.getDrawingBufferSize(shatterSize);
    const w = Math.max(1, Math.floor(shatterSize.x * held.share));
    const h = Math.max(1, Math.floor(shatterSize.y * held.share));
    if (shatterRT.width !== w || shatterRT.height !== h) shatterRT.setSize(w, h);
    renderer.setRenderTarget(shatterRT);
    shatterQuad.render(renderer);
    renderer.setRenderTarget(null);
  }

  /** The wire's picture, at the held targets' size. */
  function drawWire(renderer) {
    renderer.getDrawingBufferSize(shatterSize);
    const w = Math.max(1, Math.floor(shatterSize.x * held.share));
    const h = Math.max(1, Math.floor(shatterSize.y * held.share));
    if (wireRT.width !== w || wireRT.height !== h) wireRT.setSize(w, h);
    wireInfo.texel.value.set(1 / w, 1 / h);
    wireInfo.scale.value = h / 1080;
    renderer.setRenderTarget(wireRT);
    wireQuad.render(renderer);
    renderer.setRenderTarget(null);
  }

  return {
    strengths,
    params,
    /** The running or last shatter's break (`SHARD_PATTERNS`), null before the first. */
    get pattern() { return state.pattern; },
    uv(node) {
      graph ??= build();
      return graph.uv(node);
    },
    color(node, uvNode) {
      graph ??= build();
      return graph.color(node, uvNode);
    },
    update(V, frame) {
      looksOf(V, frame?.budget?.vjfx, looks);
      for (const name of MOMENT_STRENGTHS) strengths[name].value = looks[name];
      params.prog.value = looks.prog;
      params.prog2.value = looks.prog2;
      params.age.value = looks.age;
      params.seed.value = looks.seed;
      // a screens moment: its grid, and its tiles shuffle on each beat
      if (looks.on.screens) {
        if (!state.screensOn) {
          state.shuffles = 0;
          params.grid.value = gridOf(looks.seed);
        }
        const events = frame?.events;
        if (events) for (let i = 0; i < events.length; i++) if (events[i].type === 'beat') state.shuffles++;
        params.shuffle.value = (state.shuffles % 64) * 16;
      }
      const drifting = !!V?.drift?.on;
      if (looks.on.shatter && !state.shatterOn && !drifting) {
        state.start = true;
        state.pattern = patternOf(looks.seed, state.pattern, V.heard?.() ?? null, waited);
        turns.see('break', state.pattern);
        shardTable(looks.seed, table, state.pattern);
        syncTable();
      }
      state.shatterOn = looks.on.shatter;
      // the screens' tiles wait on the frame held at the start
      if (looks.on.screens && !state.screensOn && !drifting) state.start = true;
      state.screensOn = looks.on.screens;
      // a portal or a fold holds the old world once, on the edge of its switch (a drift owns the pair)
      if (looks.capture && !state.switchedOn && !drifting) state.start = true;
      state.switchedOn = looks.capture;
      if (drifting || (!looks.on.shatter && !looks.on.portal && !looks.on.fold && !looks.on.screens)) {
        params.held.value = 0;
        state.start = false;
      }
      retarget();
    },
    render(renderer) {
      if (state.start) {
        retarget();
        // nothing is copied before the first draw: the capture is asked for again next render
        if (held.capture() !== false) {
          state.start = false;
          params.heldExp.value = parts.uniforms?.exposure?.value ?? 1;
          params.held.value = 1;
        }
      }
      // after the capture: the shards show the frame it just took
      if (shatterQuad && strengths.shatter.value > 0) drawShatter(renderer);
      if (wireQuad && strengths.wire.value > 0) drawWire(renderer);
    },
    /** The draws of the shards' and the wire's passes into their targets, one a function that takes nothing: each run under a
     * compile's renderer compiles one. */
    warmSteps: (renderer) => [[shatterRT, shatterQuad], [wireRT, wireQuad]].filter(([, quad]) => quad).map(([to, quad]) => () => {
      renderer.setRenderTarget(to);
      quad.render(renderer);
    }),
    resize() {},
    dispose() {
      shatterQuad?.material?.dispose?.();
      shatterRT?.dispose();
      shatterQuad = null;
      shatterRT = null;
      wireQuad?.material?.dispose?.();
      wireRT?.dispose();
      wireQuad = null;
      wireRT = null;
      wireInfo = null;
      shatterSize = null;
      heldNodes.length = 0;
      heldBase = null;
      graph = null;
    },
  };
}
