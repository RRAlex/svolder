/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The land's terrain cache: what the land's shading reads of the terrain that does not depend on
// the light or the frame (the height, the normal from three samples, the material's noise),
// drawn into textures tile by tile as the flight reaches them, so a pixel reads a few texture taps
// instead of the terrain's noise. Five levels, nested around the camera like the land's rings:
// each a square of 16 x 16 tiles of 32 x 32 texels, its texel twice the finer one's, its window
// ahead of the camera; a tile lives in the slot of its index modulo 16 (a toroidal window, so the
// window moves by drawing only the tiles that come into it). A texel is a pure function of (seed,
// level, its place, the level's octaves): the same TSL terrain function the vertices take, at the
// level's octaves and normal step. The shading blends a level into the next coarser one over its
// outer tile, so no edge shows. The cache is three array textures, a level a layer of each: a shader that
// reads all five levels binds three textures of the 16 a stage is sure of (WebGPU's limit, WebGL2's floor),
// and the rest are free for what a world lays over the land. A level's three layers are drawn together, a
// rectangle of tiles a pass, and one drawing (`pen`) serves the five levels: a pass costs the script the
// same whatever it draws, and each drawing's shader is text to be written and compiled.
//
//   CACHE, RES                 the layout: levels, texels per tile, tiles per side, finest texel
//   FILL_PER_FRAME             the least tiles a frame draws while the land shows
//   fillOf(move, rings, dt)    the tiles a frame draws when the camera moved `move` units since the
//                              last frame (more at speed, fewer on the budget's weak steps, more in a longer frame of `dt` seconds)
//   moveLimit(rings, dt)       the most units the camera may move in a frame of `dt` seconds for the cache to keep up
//   aheadOf(move)              how far ahead of the camera the windows sit at that move
//   levelTexel(k), levelTile(k)   a level's texel and tile, units
//   levelOct(top, k)           a level's octaves at the most `top` (the cache always draws at TOP)
//   levelStep(k, z)            a level's normal step at depth `z` (never under 16 ulps of z)
//   windowOf(k, x, z, fx, fz)  the tile at the centre of a level's window for a camera at (x, z)
//                              looking along (fx, fz)
//   headingOf(cam, out)        the way the camera looks over the ground, written into `out.x` and `out.z` (a length of 1; down the flight when it looks straight down)
//   slotOf(t), slotRects(list) a tile index's slot (0 .. 15); tiles grouped into slot rectangles
//   tileWorld(k, tz)           the world (flip) a tile row is drawn in
//   cacheTexel(terrain, k, gx, gz, top)   a texel's height and normal on the mirror
//   cacheBytes(packed)         the memory the cache's textures take
//   createLandCache(ctx, nodes, sh, write)   -> `{ update(frame, terrain), prefill(terrain),
//                              sample(rel, only), stats(), reset(), dispose() }`; `sample` gives
//                              the shading's nodes (`only` 'h': the height alone); `prefill` makes
//                              the cache's second set for the terrain of the world made ahead (null
//                              lets it go): `update` fills it a few tiles a frame at the camera's
//                              windows, and swaps it in when the terrain it is given has its key;
//                              `write(terrain, z)` puts a terrain's world numbers on the
//                              drawings' uniforms
//   SIDE, STRIP, follow(kept, want, rects, strip), createRelief(ctx, nodes, count)   the smooth relief under the land, kept at the
//                              corners of its rings (see there)

import { clamp, frac as fr, mod as modOf, sst } from '../num.js';

/** The layout: levels, texels per tile side, tiles per window side, the tiles shown of them (the
 * outer ring is drawn ahead), the finest texel in units, and how far ahead of the camera a window's
 * centre sits (a share of its shown half). */
export const CACHE = Object.freeze({
  levels: 5, tile: 32, tiles: 16, shown: 14, texel: 0.125, ahead: 0.5,
});

/** Texels per window side. */
export const RES = CACHE.tile * CACHE.tiles;

/** The tiles drawn in a frame while the land shows at a plain pace (a seek or a new seed draws what is
 * in view at once). At speed a frame draws more (`fillOf`). */
export const FILL_PER_FRAME = 8;

/** The camera's move in a frame (units) under which a frame draws `FILL_PER_FRAME`; over it each unit
 * more adds `FILL_PER_UNIT` tiles, to at most `FILL_MAX` (`FILL_WEAK` on the budget's weak land steps,
 * `rings` under `WEAK_RINGS`: the flight there is capped lower, motion.js `speedCap`). The windows sit
 * further ahead as the move grows, from `CACHE.ahead` to `AHEAD_FAST` of the shown half over `AHEAD_SPAN`
 * units of move. */
export const FILL_FROM = 0.75;
export const FILL_PER_UNIT = 18;
export const FILL_MAX = 32;
export const FILL_WEAK = 20;
export const WEAK_RINGS = 0.6;
export const AHEAD_FAST = 0.8;
export const AHEAD_SPAN = 1.25;

/** A frame longer than `FRAME_S` (seconds) draws more: what a flight needs is tiles a second, so a frame that lasts twice as long has twice the
 * tiles to draw and as much more time to do it. Per `FRAME_S` over the first: this many on the full steps and on the weak ones; a frame over
 * `FRAME_MOST_S` counts as that long. */
export const FRAME_S = 1 / 60;
const FRAME_MOST_S = 1 / 15;
const MORE_FULL = 40;
const MORE_WEAK = 28;

/** The most tiles a frame of `dt` seconds draws on the land budget's `rings` share. */
export function fillMost(rings = 1, dt = FRAME_S) {
  const over = Math.min(dt, FRAME_MOST_S) / FRAME_S - 1;
  const weak = rings < WEAK_RINGS;
  return (weak ? FILL_WEAK : FILL_MAX) + (over > 0 ? Math.round(over * (weak ? MORE_WEAK : MORE_FULL)) : 0);
}

/** The tiles a frame of `dt` seconds draws for a camera that moved `move` units since the last frame, on the land
 * budget's `rings` share. */
export function fillOf(move, rings = 1, dt = FRAME_S) {
  const more = Math.ceil(Math.max(0, move - FILL_FROM) * FILL_PER_UNIT);
  return Math.min(FILL_PER_FRAME + more, fillMost(rings, dt));
}

/** The most the camera may move in a frame (units) for the cache to keep up on the budget's `rings` share: the move at which a frame
 * of `dt` seconds draws its most tiles. The flight's speed holds under it (the rig reads it with the frame's own length), so a speed the
 * cache cannot follow is never flown and no hole shows. */
export function moveLimit(rings = 1, dt = FRAME_S) {
  return FILL_FROM + (fillMost(rings, dt) - FILL_PER_FRAME) / FILL_PER_UNIT;
}

/** How far ahead of the camera the windows sit (a share of a window's shown half) for that move. */
export function aheadOf(move) {
  const q = Math.min(1, Math.max(0, (move - FILL_FROM) / AHEAD_SPAN));
  return CACHE.ahead + (AHEAD_FAST - CACHE.ahead) * q;
}

/** The most tiles a frame draws into the second set while the next world's land is made ahead. */
export const PREFILL_PER_FRAME = 32;

/** The octaves the cache draws at, whatever the budget's step: the per-pixel cost does not depend on
 * them (a pixel reads texels), and a step change then never leaves a tile of the old count to redraw,
 * so no patchwork of two counts shows. The steps lighten the land through the detail normals, the
 * rings and the fill rate. */
export const TOP = 8;

/** The share of the way to its target the windows' reach eases per update (of `FRAME_S`; a longer one by its length). */
const REACH_EASE = 0.04;

/** The share of the way to the camera's heading the windows' heading eases per update, and the move (units)
 * in one update that counts as a seek. */
const HEADING_EASE = 0.1;
const SEEK = 40;

/** The distance between two flips of the world (land.js SEGMENT). */
const SEGMENT = 1800;

/** `share` of the way in an update of `FRAME_S`, for an update of `dt` seconds: the windows move with the seconds, whatever the frame rate. */
const easeOver = (share, dt) => (dt > FRAME_S ? 1 - (1 - share) ** (Math.min(dt, FRAME_MOST_S) / FRAME_S) : share);

/** The most tiles a level lacks when its window moved two tiles on in one long frame (two rows and a column of its shown square): they are
 * drawn at once and taken off the frame's own number; a level that lacks more is drawn anew (a seek, a new seed). */
const CATCH_UP = 3 * CACHE.shown;

/** The rank a tile that is not drawn at all gets ahead of a stale one. */
const GONE = 1e8;

/** What a level's rank drops by per level while the second set fills: the coarser first. */
const LEVEL_RANK = 1e5;

/** Level `k`'s texel, units. */
export const levelTexel = (k) => CACHE.texel * 2 ** k;

/** Level `k`'s tile, units. */
export const levelTile = (k) => CACHE.tile * levelTexel(k);

/** How many octaves under the budget's most a level takes: the finest two all, then one fewer per
 * two levels (the mockup's octaves by distance, one fewer per doubling of 1 + .02 d: the levels serve from
 * about 0, 30, 60, 120 and 240 units out). */
const OCT_DROP = Object.freeze([0, 0, 1, 1, 2]);

/** Level `k`'s octaves when the budget allows `top`, never under 3. */
export const levelOct = (top, k) => clamp(top - OCT_DROP[k], 3, top);

/** Level `k`'s normal step at depth `z`: half its texel (the mockup's step, .04 + .003 d, at the distance
 * the level begins to serve), and never under 16 ulps of a float at `z` (the flight does not rebase
 * z). */
export const levelStep = (k, z) => Math.max(levelTexel(k) / 2, Math.abs(z) * 2e-6);

export function headingOf(cam, out) {
  const x = cam.lookX - cam.x;
  const z = cam.lookZ - cam.z;
  const len = Math.hypot(x, z);
  out.x = len < 1e-6 ? 0 : x / len;
  out.z = len < 1e-6 ? -1 : z / len;
}

/** The tile at the centre of level `k`'s window for a camera at (x, z) looking along (fx, fz)
 * (unit, in the xz plane): the window sits ahead, by `ahead` (`CACHE.ahead`) of its shown half. Written into
 * `out` (`{ cx, cz }`, a new one when none is handed in). */
export function windowOf(k, x, z, fx, fz, out = { cx: 0, cz: 0 }, ahead = CACHE.ahead) {
  const tau = levelTile(k);
  const half = (CACHE.shown / 2) * tau;
  out.cx = Math.round((x + fx * ahead * half) / tau);
  out.cz = Math.round((z + fz * ahead * half) / tau);
  return out;
}

/** The slot of tile index `t` along an axis. */
export const slotOf = (t) => modOf(t, CACHE.tiles);

/** The world nearest the tile row `tz` of level `k` (the flip its centre is nearest): the world a
 * texel of the tile is drawn in, so a tile is the same whichever draw makes it. */
export function tileWorld(k, tz) {
  const zc = (tz * CACHE.tile + CACHE.tile / 2) * levelTexel(k);
  return Math.max(0, Math.floor(-zc / SEGMENT + 0.5));
}

/** A texel's height and normal on the mirror (`terrain`, createTerrain's): texel (gx, gz) of level
 * `k`, its centre at ((g + .5) texel), the level's octaves at `top`, the normal from three samples
 * one step apart. */
export function cacheTexel(terrain, k, gx, gz, top) {
  const s = levelTexel(k);
  const x = (gx + 0.5) * s;
  const z = (gz + 0.5) * s;
  const oct = levelOct(top, k);
  const e = levelStep(k, z);
  const h = terrain.height(x, z, oct);
  const nx = h - terrain.height(x + e, z, oct);
  const nz = h - terrain.height(x, z + e, oct);
  const len = Math.hypot(nx, e, nz);
  return { h, n: [nx / len, e / len, nz / len] };
}

/** The bytes the cache's textures take: per level, the height and normal (four half floats, or
 * four bytes packed where float targets are absent) and the material's two RGBA8. */
export const cacheBytes = (packed) => CACHE.levels * RES * RES * ((packed ? 4 : 8) + 4 + 4);

/** The shown tiles of a window side around centre `c` are [c - 7, c + 7), the resident ones
 * [c - 8, c + 8). */
const SHOWN_HALF = CACHE.shown / 2;
const RESIDENT_HALF = CACHE.tiles / 2;

/** Whether the rectangle of tiles `r` ({x0, x1, z0, z1}) lies in the resident window of centre
 * (cx, cz). */
const inWindow = (r, cx, cz) => r.x0 >= cx - RESIDENT_HALF && r.x1 <= cx + RESIDENT_HALF
  && r.z0 >= cz - RESIDENT_HALF && r.z1 <= cz + RESIDENT_HALF;

/** The slots a list of tiles takes, one byte a slot (rows of `CACHE.tiles`), reused by every grouping. */
const GRID = new Uint8Array(CACHE.tiles * CACHE.tiles);

/** Group the first `count` tiles of `list` (each {tx, tz}) into slot rectangles written into `pool`
 * (its records reused, a new one only past its end): runs of neighbouring slots in a row, merged
 * down the rows where they span the same slots. Returns how many. */
function rectsInto(list, count, pool) {
  const side = CACHE.tiles;
  GRID.fill(0);
  for (let i = 0; i < count; i++) GRID[slotOf(list[i].tz) * side + slotOf(list[i].tx)] = 1;
  let n = 0;
  for (let y = 0; y < side; y++) {
    let x = 0;
    while (x < side) {
      if (!GRID[y * side + x]) {
        x++;
        continue;
      }
      let x1 = x + 1;
      while (x1 < side && GRID[y * side + x1]) x1++;
      let above = -1;
      for (let j = 0; j < n; j++) {
        const r = pool[j];
        if (r.x0 === x && r.x1 === x1 && r.y1 === y) {
          above = j;
          break;
        }
      }
      if (above >= 0) {
        pool[above].y1 = y + 1;
      } else {
        const r = pool[n] ?? (pool[n] = {
          x0: 0, x1: 0, y0: 0, y1: 0,
        });
        r.x0 = x;
        r.x1 = x1;
        r.y0 = y;
        r.y1 = y + 1;
        n++;
      }
      x = x1;
    }
  }
  return n;
}

/** Group the tiles `list` (each {tx, tz}) into slot rectangles: runs of neighbouring slots in a
 * row, merged down the rows where they span the same slots. */
export function slotRects(list) {
  const pool = [];
  return pool.slice(0, rectsInto(list, list.length, pool));
}

/** The most tiles a level may want at once (its resident window). */
const SLOTS = CACHE.tiles * CACHE.tiles;
/** The numbers of a world the drawing takes, four at a time (`terrain.entry`). */
const WORLD_PARTS = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f']);

/**
 * The cache on `ctx`'s renderer for the terrain `nodes` (terrainNodes) and the shading `sh`
 * (sky.js `shading`). Its textures are made at the first update (a hidden land takes no memory).
 * `update(frame, terrain)` moves the windows with the camera and draws the tiles they need:
 * a level whose shown tiles are not all drawn and whose last shown ones left the window (a seek, a
 * new seed) draws them at once; else a few a frame, the nearest first, then the ring ahead.
 * With `frame.whole` (a still) nothing is left for later frames: the ring ahead is drawn too.
 * `sample(rel)` gives, for the camera-relative place `rel` (vec2 node), the shading's nodes
 * `{ h, n, r1, rs, st, snow, gc, cl }`.
 */
export function createLandCache(ctx, nodes, sh, write = null) {
  const { T, S } = ctx;
  const to = { x: 0, z: -1 };
  const renderer = ctx.gpu?.renderer;
  const {
    Fn, If, float, int, vec2, vec3, vec4, ivec2, uniform, floor, mod, max, min, clamp: clampN,
    normalize, sin, select, abs, mix, screenCoordinate, texture, property, outputStruct,
  } = S;
  const { W } = nodes;
  const tile = CACHE.tile;

  /** Float targets need EXT_color_buffer_float on WebGL2 (phones may lack it): then the height and
   * normal are packed into RGBA8 (16-bit height, the normal's stereographic projection in 8-bit)
   * and read with four loads. The float texel is (height, normal x, z, y). */
  const packed = ctx.caps?.floatTargets === false || (ctx.caps?.tier === 'webgl2'
    && !renderer?.backend?.extensions?.has?.('EXT_color_buffer_float'));
  const H_MIN = -64;
  const H_SPAN = 256;

  // the set on show: one target of three array textures, a level a layer (null: not made yet), and the shading's node of each
  // texture (made once; a swap of the sets re-points them)
  let rt = null;
  const texNodes = [null, null, null];
  /** What a level holds: the tile in each slot (its x and z indices; `kon` 0: none) and the drift's key it was drawn at, the shown tiles, the window's
   * centre, and the centre at which the level last needed nothing (`idle`: whether there is one). */
  const newSet = () => ({
    kx: new Float64Array(SLOTS),
    kz: new Float64Array(SLOTS),
    kon: new Uint8Array(SLOTS),
    eps: new Float64Array(SLOTS),
    shown: null,
    shownRect: {
      x0: 0, x1: 0, z0: 0, z1: 0,
    },
    cx: 0,
    cz: 0,
    idle: false,
    idleX: 0,
    idleZ: 0,
  });
  // per level: the shading's uniforms and the drawing's
  const levels = [];
  for (let k = 0; k < CACHE.levels; k++) {
    levels.push({
      k,
      s: levelTexel(k),
      tau: levelTile(k),
      // the shading: the camera's place in the window's layer (uv) and the shown square
      // relative to the camera (min x, min z, max x, max z; empty: nothing shown)
      off: uniform(new T.Vector2()),
      rect: uniform(new T.Vector4(1e9, 1e9, -1e9, -1e9)),
      // what the drawing takes for this level (`pen`): the window's first texel, the level's octaves, the first world's index
      // and the four worlds
      org: new T.Vector2(),
      oct: 8,
      m0: 0,
      worlds: Array.from({ length: 4 }, () => Object.fromEntries(WORLD_PARTS.map((part) => [part, new T.Vector4()]))),
      ...newSet(),
      win: { cx: 0, cz: 0 },
      // the level came out of the second set unfinished: it fills over the next frames
      soft: false,
      // the planning's records, made once: the resident window's tiles (the shown square's first),
      // the shown ones not held, and this frame's tiles to draw
      tiles: null,
      missing: new Array(SLOTS).fill(null),
      todo: new Array(SLOTS).fill(null),
      // whether the four worlds need the drawing with the cell types' block
      cells: false,
    });
  }
  for (const L of levels) {
    L.tiles = Array.from({ length: SLOTS }, () => ({
      L, tx: 0, tz: 0, slot: 0, held: false, fresh: false, rank: 0,
    }));
  }
  /** The slot rectangles a draw fills, reused. */
  const rectPool = [];

  /** The drawing's numbers, those of the level it draws (`take`): its texel, the window's first texel, its octaves, the first
   * world's index and the four worlds. One drawing serves the five levels, so its shader is built once. */
  const pen = {
    su: uniform(levelTexel(0)),
    org: uniform(new T.Vector2()),
    oct: uniform(8),
    m0: uniform(0),
    worlds: Array.from({ length: 4 }, () => Object.fromEntries(WORLD_PARTS.map((part) => [part, uniform(new T.Vector4())]))),
  };
  const take = (L) => {
    pen.su.value = L.s;
    pen.org.value.copy(L.org);
    pen.oct.value = L.oct;
    pen.m0.value = L.m0;
    for (let i = 0; i < pen.worlds.length; i++) for (const part of WORLD_PARTS) pen.worlds[i][part].value.copy(L.worlds[i][part]);
  };

  /** The drawing's nodes: the texel's global index from its slot, its place, and the world of its tile row (one of four entries
   * around the window). */
  const texelPlace = () => {
    const sc = floor(screenCoordinate.xy);
    const g = pen.org.add(mod(sc.sub(pen.org), RES)).toVar();
    const p = g.add(0.5).mul(pen.su).toVar();
    const tz = floor(g.y.div(tile));
    const zc = tz.mul(tile).add(tile / 2).mul(pen.su);
    const m = max(floor(zc.negate().div(SEGMENT).add(0.5)), 0);
    const mi = clampN(m.sub(pen.m0), 0, 2).toVar();
    const pick = (f, at) => select(at.equal(0), pen.worlds[0][f],
      select(at.equal(1), pen.worlds[1][f], select(at.equal(2), pen.worlds[2][f], pen.worlds[3][f])));
    const next = mi.add(1);
    const Wt = {
      riv: W.riv, ter: W.ter, ter2: W.ter2,
      arA: pick('a', mi), arB: pick('a', next), ar2A: pick('b', mi), ar2B: pick('b', next),
      ar3A: pick('c', mi), ar3B: pick('c', next), ar4A: pick('d', mi), ar4B: pick('d', next),
      ar6A: pick('e', mi), ar6B: pick('e', next), ar7A: pick('f', mi), ar7B: pick('f', next),
      ar5A: W.ar5A, ar5B: W.ar5B, mo: W.mo, fm: W.fm, fm2: W.fm2, fm3: W.fm3,
      arZ: pen.m0.add(mi).mul(-SEGMENT),
    };
    return { p, fns: nodes.forWorld(Wt) };
  };

  const encodeH = (h) => {
    const v = clampN(h.sub(H_MIN).div(H_SPAN), 0, 0.99999).mul(65535).toVar();
    const hi = floor(v.div(256));
    return vec2(hi.div(255), floor(v.sub(hi.mul(256))).div(255));
  };

  /** The drawing of a level (the one `take` took), one pass into its layer of the three textures: (A) the height and the normal, (B) the rock's mix and band, the
   * strata, the snow's place, (C) the grass's shade, the strata's shade. With `cells` false it leaves the cell types' block out of its
   * graph (land.js heightFrom). */
  const drawing = (cells) => {
    const nd2 = sh.nd2;
    const sstN = sh.sst;
    const b = property('vec4', 'rock');
    const c = property('vec4', 'grass');
    const a = Fn(() => {
      const { p, fns } = texelPlace();
      const e = max(pen.su.mul(0.5), abs(p.y).mul(2e-6));
      const zt = fns.zTerms(p.y);
      const zt2 = fns.zTerms(p.y.add(e));
      const h = fns.heightFrom(p.x, p.y, zt, 8, pen.oct, cells).toVar();
      const hx = fns.heightFrom(p.x.add(e), p.y, zt, 8, pen.oct, cells);
      const hz = fns.heightFrom(p.x, p.y.add(e), zt2, 8, pen.oct, cells);
      const n = normalize(vec3(h.sub(hx), e, h.sub(hz))).toVar();
      const r1 = nd2(p.mul(0.45)).x.mul(0.6).add(nd2(p.mul(1.7)).x.mul(0.4));
      const rs = sin(h.mul(2.3).add(nd2(p.mul(0.04)).x.mul(7)));
      const st = nd2(vec2(p.x.mul(0.7).add(p.y.mul(0.5)), h.mul(2.6))).x.mul(0.6)
        .add(nd2(vec2(p.y.mul(0.9).sub(p.x.mul(0.3)), h.mul(5.1))).x.mul(0.4));
      const snow = sstN(W.ter2.y.sub(3), W.ter2.y.add(3),
        h.add(nd2(p.mul(0.15)).x.sub(0.5).mul(7)));
      b.assign(vec4(r1, rs.mul(0.5).add(0.5), st, snow));
      const gc = nd2(p.mul(0.23).add(5)).x.mul(0.45).add(0.55)
        .mul(nd2(p.mul(1.9)).x.mul(0.4).add(0.8));
      c.assign(vec4(gc.div(1.2), nd2(p.mul(0.2)).x, 0, 1));
      // packed: the normal's stereographic projection (as fine on a cliff as on the flat)
      if (packed) return vec4(encodeH(h), n.xz.div(n.y.add(1)).mul(0.5).add(0.5));
      return vec4(h, n.x, n.z, n.y);
    })();
    const m = new T.NodeMaterial();
    m.fragmentNode = outputStruct(a, b, c);
    m.depthTest = false;
    m.depthWrite = false;
    const quad = new T.QuadMesh(m);
    quad.userData.cells = cells;
    return quad;
  };

  /** The drawing without and with the cell types' block (null: not made yet). */
  let quads = null;

  /** Draw a variant of the drawing into one texel of the first level's slot 0 (no tile is held when the textures are made, so the
   * texel is drawn over before it shows): its shader compiles with the land, not at the first flip into a cell type. */
  const warmOne = (quad) => {
    rt.viewport.set(0, 0, 1, 1);
    renderer.setRenderTarget(rt);
    quad.render(renderer);
    renderer.backend?.gl?.flush?.();
  };

  /** A set's target: three array textures, drawn together, a layer a level. */
  const makeRt = () => {
    const made = new T.RenderTarget(RES, RES, {
      count: 3, depth: CACHE.levels, type: T.UnsignedByteType, depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
      minFilter: T.LinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping,
    });
    const [heights] = made.textures;
    heights.type = packed ? T.UnsignedByteType : T.HalfFloatType;
    heights.minFilter = heights.magFilter = packed ? T.NearestFilter : T.LinearFilter;
    return made;
  };

  /** Point the shading's nodes at the set on show. */
  const aim = () => {
    for (let i = 0; i < texNodes.length; i++) if (texNodes[i]) texNodes[i].value = rt.textures[i];
  };

  const makeRts = () => {
    if (rt) return;
    rt = makeRt();
    aim();
  };
  const makeQuads = () => {
    makeRts();
    quads = [drawing(false), drawing(true)];
  };

  /** The shading's node of texture `i`: one node, whose value follows the set on show. */
  const texOf = (i) => (texNodes[i] ??= texture(rt.textures[i]));

  let terrain = null;
  let seed = null;
  const counts = {
    tiles: 0, draws: 0, sync: 0, caught: 0, frames: 0,
  };
  /** The tiles of the levels that caught up in this frame. */
  let caught = 0;

  /** Write level `L`'s numbers for the drawing, for the window of centre (cx, cz): its first texel, its
   * octaves and the four worlds from the one before its nearest tile row's. */
  const prepare = (L, cx, cz) => {
    const x0 = cx - RESIDENT_HALF;
    const z0 = cz - RESIDENT_HALF;
    const z1 = cz + RESIDENT_HALF;
    L.org.set(x0 * tile, z0 * tile);
    L.oct = levelOct(TOP, L.k);
    const m0 = Math.max(0, Math.min(tileWorld(L.k, z0), tileWorld(L.k, z1 - 1)) - 1);
    L.m0 = m0;
    // the drawing with the cell block only while one of the four worlds has a cell type
    let cells = false;
    for (let i = 0; i < L.worlds.length; i++) {
      const w = L.worlds[i];
      const e = terrain.entry(m0 + i);
      w.a.fromArray(e.a);
      w.b.fromArray(e.b);
      w.c.fromArray(e.c);
      w.d.fromArray(e.d);
      w.e.fromArray(e.e);
      w.f.fromArray(e.f);
      const ev = w.e;
      const fv = w.f;
      if (ev.x + ev.y + ev.z + ev.w + fv.x + fv.y + fv.z + fv.w > 0) cells = true;
    }
    L.cells = cells;
  };

  /** Draw the first `count` of `list` (tiles of level `L`) into their slots, by slot rectangles. */
  const draw = (L, list, count) => {
    if (!count) return;
    const rects = rectsInto(list, count, rectPool);
    take(L);
    for (let ri = 0; ri < rects; ri++) {
      const r = rectPool[ri];
      rt.viewport.set(r.x0 * tile, r.y0 * tile, (r.x1 - r.x0) * tile, (r.y1 - r.y0) * tile);
      renderer.setRenderTarget(rt, L.k);
      quads[L.cells ? 1 : 0].render(renderer);
      // Firefox on Mesa GL may drop a draw issued right after a pass of ours: flush after each
      // (the rule for a compute pass; the WebGPU tier has no GL)
      renderer.backend?.gl?.flush?.();
      counts.draws++;
    }
    for (let i = 0; i < count; i++) {
      const t = list[i];
      L.kx[t.slot] = t.tx;
      L.kz[t.slot] = t.tz;
      L.kon[t.slot] = 1;
      L.eps[t.slot] = epoch;
    }
    counts.tiles += count;
  };

  // the terrain's drift (`terrain.morph.key`) is the epoch each slot's tile was drawn at: a drift
  // step makes every tile stale, but a stale tile still holds its place (it counts as shown, so the
  // window moves as in a plain flight) and is only queued for a redraw, the nearest first, a few a
  // frame; what shows is the old tile until then, a step off
  let epoch = 0;
  let pending = 0;
  // how far ahead the windows sit now (eased: a window that jumped would redraw its tiles at once) and
  // where the camera was at the last update
  let reach = CACHE.ahead;
  let lastX = NaN;
  let lastZ = NaN;
  let lastT = NaN;
  let headX = NaN;
  let headZ = NaN;

  /** Fill level `L`'s tile record `t` for tile (tx, tz): its slot, whether its slot holds it
   * (`held`) at this drift (`fresh`). */
  const look = (L, t, tx, tz) => {
    const slot = slotOf(tz) * CACHE.tiles + slotOf(tx);
    const held = L.kon[slot] === 1 && L.kx[slot] === tx && L.kz[slot] === tz;
    t.tx = tx;
    t.tz = tz;
    t.slot = slot;
    t.held = held;
    t.fresh = held && L.eps[slot] === epoch;
  };

  /** Level `L` shows the square of tiles [x0, x1) by [z0, z1) (its own record, rewritten). */
  const show = (L, x0, x1, z0, z1) => {
    const r = L.shownRect;
    r.x0 = x0;
    r.x1 = x1;
    r.z0 = z0;
    r.z1 = z1;
    L.shown = r;
  };

  /** The tiles to draw of every level this frame, ranked: the records, and how many. */
  const queue = new Array(CACHE.levels * SLOTS).fill(null);
  let queued = 0;
  /** The most tiles a frame draws (a long frame's at speed), the best of them, in rank order (the
   * earlier first on a tie). */
  const best = new Array(Math.max(fillMost(1, FRAME_MOST_S), PREFILL_PER_FRAME)).fill(null);
  /** Whether the planning is for the second set: a level does not draw what it lacks at once. */
  let pacing = false;

  /** Level `L`'s window for the camera (x, z, looking along fx, fz): the tiles it still needs,
   * ranked (the shown ones missing, nearest first; then the ring ahead, the side the camera looks
   * first), added to `queue`; how many. A level with nothing left to show (a seek, a new seed)
   * draws its shown tiles at once. Nothing is allocated: the level's records are rewritten. */
  const plan = (L, cam, fx, fz) => {
    const { cx, cz } = windowOf(L.k, cam.x, cam.z, fx, fz, L.win, reach);
    L.cx = cx;
    L.cz = cz;
    prepare(L, cx, cz);
    const x0 = cx - SHOWN_HALF;
    const x1 = cx + SHOWN_HALF;
    const z0 = cz - SHOWN_HALF;
    const z1 = cz + SHOWN_HALF;
    // the shown square's tiles first (row by row), then the resident ring around it
    let n = 0;
    let missing = 0;
    for (let tz = z0; tz < z1; tz++) {
      for (let tx = x0; tx < x1; tx++) {
        const t = L.tiles[n++];
        look(L, t, tx, tz);
        if (!t.held) L.missing[missing++] = t;
      }
    }
    const inner = n;
    for (let tz = cz - RESIDENT_HALF; tz < cz + RESIDENT_HALF; tz++) {
      for (let tx = cx - RESIDENT_HALF; tx < cx + RESIDENT_HALF; tx++) {
        if (tx >= x0 && tx < x1 && tz >= z0 && tz < z1) continue;
        look(L, L.tiles[n++], tx, tz);
      }
    }
    if (!missing) {
      show(L, x0, x1, z0, z1);
    } else if (!pacing && !(L.shown && inWindow(L.shown, cx, cz))) {
      // a level the second set left unfinished, with a coarser level shown to stand in for it, fills a few
      // tiles a frame (below) instead of in this step
      let backed = false;
      for (let j = L.k + 1; j < CACHE.levels; j++) if (levels[j].shown) backed = true;
      if (!(L.soft && backed)) {
        draw(L, L.missing, missing);
        if (missing > CATCH_UP) counts.sync++;
        else {
          counts.caught++;
          caught += missing;
        }
        for (let i = 0; i < missing; i++) L.missing[i].held = true;
        show(L, x0, x1, z0, z1);
        L.soft = false;
      }
    }
    // (the second set's planning leaves the live level's flag alone)
    if (!missing && !pacing) L.soft = false;
    const from = queued;
    for (let i = 0; i < inner; i++) {
      const t = L.tiles[i];
      // a tile the window has no copy of goes before every stale one (the shown square keeps up)
      if (t.fresh) continue;
      const dx = (t.tx + 0.5) * L.tau - cam.x;
      const dz = (t.tz + 0.5) * L.tau - cam.z;
      // a square root, not Math.hypot (the builtin call boxes its numbers)
      // the second set and a level finishing after the swap draw the coarsest level first: nothing stands in for it
      t.rank = Math.sqrt(dx * dx + dz * dz) - (t.held ? 0 : GONE) - (pacing || L.soft ? L.k * LEVEL_RANK : 0);
      queue[queued++] = t;
    }
    // the ring around the shown square is the live fill's, not the second set's
    for (let i = inner; i < (pacing ? inner : n); i++) {
      const t = L.tiles[i];
      if (t.fresh) continue;
      const ahead = ((t.tx + 0.5) * L.tau - cam.x) * fx + ((t.tz + 0.5) * L.tau - cam.z) * fz;
      t.rank = 1e6 - ahead - (t.held ? 0 : GONE);
      queue[queued++] = t;
    }
    return queued - from;
  };

  /** The `limit` least ranks of the queue into `best`, in order (a tie keeps the queue's
   * order, as a stable sort would); how many. */
  const pickBest = (limit) => {
    let count = 0;
    if (limit <= 0) return 0;
    for (let i = 0; i < queued; i++) {
      const t = queue[i];
      if (count === limit && t.rank >= best[count - 1].rank) continue;
      let j = count < limit ? count++ : count - 1;
      while (j > 0 && best[j - 1].rank > t.rank) {
        best[j] = best[j - 1];
        j--;
      }
      best[j] = t;
    }
    return count;
  };

  // the second set: its target, and per level what makes a set (`newSet`), for the terrain of the world made ahead
  const SET = Object.keys(newSet());
  let spare = null;

  /** Swap level `L`'s set with `B`'s. */
  const exchange = (L, B) => {
    for (let i = 0; i < SET.length; i++) {
      const f = SET[i];
      const v = L[f];
      L[f] = B[f];
      B[f] = v;
    }
  };

  /** Swap the set on show with the second one. */
  const trade = () => {
    for (let k = 0; k < levels.length; k++) exchange(levels[k], spare.sets[k]);
    const was = rt;
    rt = spare.rt;
    spare.rt = was;
  };

  /** Free the second set's textures and let go of its terrain. */
  const freeSpare = () => {
    if (!spare) return;
    const own = spare.rt;
    spare = null;
    own?.dispose();
  };

  /** Draw the tiles the levels' windows need (`limit` of them) at the camera, level by level in the
   * order their first tile ranks. */
  const work = (cam, fx, fz, limit) => {
    queued = 0;
    caught = 0;
    if (!quads) {
      makeQuads();
      for (const quad of quads) warmOne(quad);
    }
    for (let k = levels.length - 1; k >= 0; k--) {
      const L = levels[k];
      // a level whose window holds every tile it needs at these octaves has nothing to do
      // until the window moves
      const at = windowOf(L.k, cam.x, cam.z, fx, fz, L.win, reach);
      if (L.idle && L.idleX === at.cx && L.idleZ === at.cz) continue;
      L.idle = plan(L, cam, fx, fz) === 0;
      L.idleX = L.cx;
      L.idleZ = L.cz;
    }
    pending = queued;
    const chosen = pickBest(Math.max(limit - caught, 0));
    for (let i = 0; i < chosen; i++) {
      const L = best[i].L;
      let seen = false;
      for (let j = 0; j < i; j++) if (best[j].L === L) seen = true;
      if (seen) continue;
      let count = 0;
      for (let j = i; j < chosen; j++) if (best[j].L === L) L.todo[count++] = best[j];
      draw(L, L.todo, count);
    }
  };

  /** The camera the world made ahead will have: the live camera's depth (it carries across the
   * switch) on the new terrain's ground line (the flight line the land follows by default). */
  const ahead = {
    x: 0, z: 0, lookX: 0, lookZ: 0,
  };

  // the live state while the second set fills
  let heldTerrain = null;
  let heldEpoch = 0;
  let heldPending = 0;

  /** Fill the second set a few tiles at the windows of the camera `cam` will have in the new world
   * (its terrain's numbers on the drawings for the while: the land's `sync` of the frame puts the live
   * ones back, as does a throw here). */
  const fillSpare = (cam) => {
    spare.sets ??= levels.map(newSet);
    spare.rt ??= makeRt();
    const t = spare.terrain;
    ahead.z = cam.z;
    ahead.x = t.groundX(cam.z);
    ahead.lookZ = cam.lookZ;
    ahead.lookX = t.groundX(cam.lookZ);
    headingOf(ahead, to);
    heldTerrain = terrain;
    heldEpoch = epoch;
    heldPending = pending;
    terrain = t;
    epoch = spare.epoch;
    let done = false;
    trade();
    pacing = true;
    try {
      write?.(t, cam.z);
      work(ahead, to.x, to.z, PREFILL_PER_FRAME);
      done = true;
    } finally {
      pacing = false;
      trade();
      terrain = heldTerrain;
      epoch = heldEpoch;
      pending = heldPending;
      if (!done && terrain) write?.(terrain, cam.z);
    }
  };

  return {
    packed,
    levels,

    /** Make a second set for `next`, the terrain of the world made ahead (null: let go of it, and
     * free the set). The same chain again does nothing. */
    prefill(next) {
      const key = next ? (next.key ?? next.seed) : null;
      if (spare ? spare.key === key : next === null) return;
      freeSpare();
      if (next) spare = { terrain: next, key, epoch: next.morph?.key ?? 0, sets: null, rt: null };
    },

    /** Fill the second set a few tiles (the land's update calls it before its own `sync`, which puts the
     * live terrain's numbers back on the drawings' uniforms). */
    fillAhead(frame) {
      // (a set for the chain on show is freed by the next `update`)
      if (!spare || spare.key === seed || !renderer?.setRenderTarget || !quads) return;
      const wasTarget = renderer.getRenderTarget();
      const wasClear = renderer.autoClear;
      renderer.autoClear = false;
      try {
        fillSpare(frame.cam);
      } finally {
        renderer.setRenderTarget(wasTarget);
        renderer.autoClear = wasClear;
      }
    },

    /** The second set: null, or its chain's key, terrain and how many tiles it holds (for the checks). */
    prefilled() {
      if (!spare) return null;
      let tiles = 0;
      for (const B of spare.sets ?? []) for (let i = 0; i < SLOTS; i++) tiles += B.kon[i];
      return { key: spare.key, terrain: spare.terrain, made: spare.sets !== null, tiles };
    },

    /** Move the windows to the camera of `frame` and draw what they need, for the mirror's
     * `terrain`. The cache is keyed on the terrain's chain of worlds (its `key`, else its seed):
     * another object of the same chain (a `build` of it) keeps the tiles. */
    update(frame, next) {
      // a renderer that cannot draw into a target (the node checks' stand-in) draws no tile
      if (!renderer?.setRenderTarget) return;
      terrain = next;
      const drift = next.morph?.key ?? 0;
      if (drift !== epoch) {
        epoch = drift;
        for (const L of levels) L.idle = false;
      }
      let reseeded = false;
      if ((next.key ?? next.seed) !== seed) {
        // another seed (or another chain of worlds of it: a check's forced land): no tile of the
        // last one is kept
        seed = next.key ?? next.seed;
        reseeded = true;
        if (spare?.sets && spare.key === seed) {
          // the second set was drawn for this chain: it takes the place of the first, no tile is drawn now
          trade();
          aim();
          for (const L of levels) L.soft = L.shown === null;
          epoch = spare.epoch;
        } else {
          for (const L of levels) {
            L.kon.fill(0);
            L.shown = null;
            L.idle = false;
          }
        }
        freeSpare();
      } else if (spare && spare.key === seed) {
        freeSpare();
      }
      const { cam } = frame;
      headingOf(cam, to);
      const wasTarget = renderer.getRenderTarget();
      const wasClear = renderer.autoClear;
      renderer.autoClear = false;
      // a seek (a first frame, a new place or seed, a still) starts the windows from rest: the plain reach, the camera's own
      // heading, so the same place always gets the same windows; in flight the heading eases (a bend of the flight line would turn
      // a window's offset, which is longer at speed, by tiles in a frame) and the camera's move sets the tiles drawn and the reach
      const moved = Number.isFinite(lastX) ? Math.hypot(cam.x - lastX, cam.z - lastZ) : Infinity;
      let move = 0;
      const dt = frame.dt > 0 ? frame.dt : FRAME_S;
      // (a still, drawn with no time step at another time, is a seek whatever the distance)
      // (and so is the first frame of another seed: the heading and the reach of the seed before it are not kept)
      const still = (frame.dt === 0 && frame.t !== lastT) || reseeded;
      lastT = frame.t;
      if (moved > SEEK || still) {
        headX = to.x;
        headZ = to.z;
        reach = ctx.fold?.visit ? AHEAD_FAST : CACHE.ahead;
      } else {
        move = moved;
        const turn = easeOver(HEADING_EASE, dt);
        headX += (to.x - headX) * turn;
        headZ += (to.z - headZ) * turn;
        const hl = Math.hypot(headX, headZ) || 1;
        headX /= hl;
        headZ /= hl;
        reach += (Math.max(aheadOf(move), ctx.fold?.visit ? AHEAD_FAST : 0) - reach) * easeOver(REACH_EASE, dt); // land that folds is seen further ahead than along the ground
      }
      lastX = cam.x;
      lastZ = cam.z;
      // the best few, drawn level by level in the order their first tile ranks
      work(cam, headX, headZ, fillOf(move, frame.budget?.rings ?? 1, dt));
      // a still draws its whole windows, the ring around the shown squares too: land past the coarsest window reads that ring
      // (the texture wraps), and would show the tiles of the still before
      for (let i = 0; frame.whole && pending > 0 && i < CACHE.levels * SLOTS; i++) work(cam, headX, headZ, FILL_PER_FRAME);
      renderer.setRenderTarget(wasTarget);
      renderer.autoClear = wasClear;
      // the shading's uniforms: the camera's place in each window's texture, the shown square
      for (const L of levels) {
        const span = L.s * RES;
        L.off.value.set(fr(cam.x / span), fr(cam.z / span));
        const r = L.shown;
        if (r && inWindow(r, L.cx, L.cz)) {
          L.rect.value.set(r.x0 * L.tau - cam.x, r.z0 * L.tau - cam.z, r.x1 * L.tau - cam.x,
            r.z1 * L.tau - cam.z);
        } else {
          L.rect.value.set(1e9, 1e9, -1e9, -1e9);
        }
      }
      counts.frames++;
    },

    /** The shading's nodes at the camera-relative place `rel`: the finest level whose shown square
     * holds it, blended into the next coarser one over its outer tile (less a texel). With `only`
     * 'h' just the height is read (one target: the water's depth). */
    sample(rel, only = null) {
      const all = only !== 'h';
      // a level's weight falls to 0 a texel inside its shown square, so the filter never reaches a
      // tile outside it (the ring drawn ahead, or a slot not yet drawn)
      const weights = levels.map((L) => {
        const r = L.rect;
        const m = min(min(rel.x.sub(r.x), r.z.sub(rel.x)), min(rel.y.sub(r.y), r.w.sub(rel.y)));
        return clampN(m.sub(L.s).div(L.tau), 0, 1);
      });
      const k0 = int(CACHE.levels - 1).toVar();
      const w0 = weights[CACHE.levels - 1].toVar();
      for (let k = CACHE.levels - 2; k >= 0; k--) {
        If(weights[k].greaterThan(0), () => {
          k0.assign(k);
          w0.assign(weights[k]);
        });
      }
      const read = (kNode) => {
        const A = vec4(0).toVar();
        const B = vec4(0).toVar();
        const C = vec4(0).toVar();
        // a build that runs after the targets are freed (a theme left while a compile is in flight) reads nothing
        if (!rt) return { A, B, C };
        const uv = vec2(0).toVar();
        const place = (L) => () => { uv.assign(L.off.add(rel.div(L.s * RES))); };
        let chain = If(kNode.equal(0), place(levels[0]));
        for (let k = 1; k < CACHE.levels; k++) chain = chain.ElseIf(kNode.equal(k), place(levels[k]));
        const tap = (i) => texOf(i).sample(uv).depth(kNode).level(0);
        if (packed) {
          const t = uv.mul(RES).sub(0.5).toVar();
          const i0 = floor(t).toVar();
          const f = t.sub(i0).toVar();
          const at = (dx, dy) => {
            const v = texOf(0).load(
              ivec2(int(mod(i0.x.add(dx), RES)), int(mod(i0.y.add(dy), RES)))).depth(kNode);
            const h = v.x.mul(255 * 256).add(v.y.mul(255)).div(65535).mul(H_SPAN).add(H_MIN);
            const sp = v.zw.mul(2).sub(1).toVar();
            const d = sp.dot(sp).add(1);
            return vec4(h, sp.x.mul(2).div(d), sp.y.mul(2).div(d), float(1).sub(sp.dot(sp)).div(d));
          };
          A.assign(mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y));
        } else {
          A.assign(tap(0));
        }
        if (all) {
          B.assign(tap(1));
          C.assign(tap(2));
        }
        return { A, B, C };
      };
      const fine = read(k0);
      const A = fine.A.toVar();
      const B = fine.B.toVar();
      const C = fine.C.toVar();
      If(w0.lessThan(1), () => {
        const coarse = read(min(k0.add(1), CACHE.levels - 1));
        A.assign(mix(coarse.A, A, w0));
        if (!all) return;
        B.assign(mix(coarse.B, B, w0));
        C.assign(mix(coarse.C, C, w0));
      });
      if (!all) return { h: A.x };
      const n = normalize(vec3(A.y, A.w, A.z));
      return {
        h: A.x, n, r1: B.x, rs: B.y.mul(0.5).add(0.5), st: B.z, snow: B.w, gc: C.x.mul(1.2),
        cl: C.y,
      };
    },

    /** The shading's node of texture `i`, a level a layer (its value follows the set on show). */
    tex: (i) => texOf(i),

    /** The target of the set on show, a level a layer of its three textures (null: not made yet), for the checks. */
    get target() { return rt; },

    /** Whether every tile the windows need is drawn (the drift's next quantum may be applied). */
    settled: () => pending === 0,

    /** The targets alone, nothing drawn: a shader wired before the land's first update (a page that opened away from it) reads them. */
    ensure() {
      if (renderer?.setRenderTarget) makeRts();
    },

    /** Whether the targets exist (the first update or `ensure` made them): a shader may read the cache. */
    ready: () => rt !== null,

    /** What the cache has done: tiles drawn, draws, levels drawn at once (`sync`) and the ones that caught up by a row or two (`caught`), frames; its memory. */
    stats: () => ({ ...counts, bytes: cacheBytes(packed) * (spare?.sets ? 2 : 1), packed }),

    /** Every drawing of every level, each a function that draws it into one texel: for the land made ready before it is shown. */
    firstDraws() {
      const draws = [];
      if (!renderer?.setRenderTarget || quads) return draws;
      makeQuads();
      for (const quad of quads) draws.push(() => warmOne(quad));
      return draws;
    },

    /** No tile counts as drawn, the second set's neither: the next `update` draws what is shown at once. */
    forget() {
      seed = null;
      freeSpare();
    },

    /** Drop every texture and every record of what they hold, for a lost context: the next
     * `update` makes the targets again and draws what is shown at once. */
    reset() {
      freeSpare();
      for (const q of quads ?? []) q.material.dispose();
      quads = null;
      rt?.dispose();
      rt = null;
      for (const L of levels) {
        L.kon.fill(0);
        L.shown = null;
        L.idle = false;
      }
      seed = null;
      pending = 0;
      lastX = NaN;
      lastT = NaN;
      headX = NaN;
      reach = CACHE.ahead;
    },

    dispose() {
      this.reset();
    },
  };
}

/** The smooth relief under the land, at the corners of its rings: the low height (three octaves, no cells) a pixel's occlusion is measured against
 * (land.js). It depends on the place, the land and its drift alone (and on the change of world it stands in, `STRIP_UNITS`), and the rings' corners stand on places that are a whole number of steps apart,
 * so each ring keeps the numbers of its corners in a texture of `SIDE` texels a side, a texel a corner, and reads back what the terrain's function
 * gave there: no filter, no other number. The texture wraps (a corner lives at its index modulo SIDE), so as the ring follows the flight only the
 * strips of corners that come into it are drawn, `STRIP` corners past its edge so that not every step draws one; another land, a step of the
 * drift, a jump and another step between the corners draw them all at once. */
export const SIDE = 512;
export const STRIP = 32;
/** And no further than so many units: the drawing has the numbers of the change of world nearest the camera, right to 850 units off, and the last
 * ring reaches 672. */
const STRIP_UNITS = 160;

function put(rects, n, x0, x1, z0, z1) {
  const r = rects[n] ?? (rects[n] = { x0: 0, x1: 0, z0: 0, z1: 0 });
  r.x0 = x0;
  r.x1 = x1;
  r.z0 = z0;
  r.z1 = z1;
  return n + 1;
}

/** Move the kept square of corners (`{ on, x0, x1, z0, z1 }`, the ends not in it) until it holds `want`. The rectangles to draw for it go into `rects`
 * (its records rewritten); how many are returned. */
export function follow(kept, want, rects, strip = STRIP) {
  let n = 0;
  if (!kept.on || want.x0 >= kept.x1 || want.x1 <= kept.x0 || want.z0 >= kept.z1 || want.z1 <= kept.z0) {
    Object.assign(kept, want);
    kept.on = true;
    return put(rects, n, want.x0, want.x1, want.z0, want.z1);
  }
  if (want.x1 > kept.x1) {
    const to = Math.min(want.x1 + strip, want.x0 + SIDE);
    n = put(rects, n, kept.x1, to, kept.z0, kept.z1);
    kept.x1 = to;
    kept.x0 = Math.max(kept.x0, to - SIDE);
  }
  if (want.x0 < kept.x0) {
    const from = Math.max(want.x0 - strip, want.x1 - SIDE);
    n = put(rects, n, from, kept.x0, kept.z0, kept.z1);
    kept.x0 = from;
    kept.x1 = Math.min(kept.x1, from + SIDE);
  }
  if (want.z1 > kept.z1) {
    const to = Math.min(want.z1 + strip, want.z0 + SIDE);
    n = put(rects, n, kept.x0, kept.x1, kept.z1, to);
    kept.z1 = to;
    kept.z0 = Math.max(kept.z0, to - SIDE);
  }
  if (want.z0 < kept.z0) {
    const from = Math.max(want.z0 - strip, want.z1 - SIDE);
    n = put(rects, n, kept.x0, kept.x1, from, kept.z0);
    kept.z0 = from;
    kept.z1 = Math.min(kept.z1, from + SIDE);
  }
  return n;
}

/** `{ low(i, place), update(terrain, rings), firstDraws(), forget(), dispose() }`, or null on a renderer that draws into no texture (the land asks for it
 * only where that can be a float one). `low` is the node of ring `i`'s number at the corner `place` (its own geometry's x and z, a vec2 node); `update`
 * draws what the rings (`{ cx, cz, sp, half }`) lack, with the world's uniforms as they stand; `firstDraws` makes the drawing's shader for the land made
 * ready before it is shown (the list's functions each draw), after which `forget` lets go of what counts as drawn. `pen`, `corner(i)` and `target(i)`
 * are for the checks. */
export function createRelief(ctx, nodes, count) {
  const { T, S } = ctx;
  const renderer = ctx.gpu?.renderer;
  if (!renderer?.setRenderTarget) return null;
  const { vec2, vec4, ivec2, uniform, floor, screenCoordinate, texture } = S;
  // the drawing's numbers: the first corner of the rectangle, the ring's middle corner and its place in the world, the step between two
  const pen = { first: uniform(new T.Vector2()), middle: uniform(new T.Vector2()), centre: uniform(new T.Vector2()), step: uniform(1) };
  const rings = Array.from({ length: count }, () => {
    // (full floats: what the corner itself would have worked out, to the last digit)
    const rt = new T.RenderTarget(SIDE, SIDE, {
      format: T.RedFormat, type: T.FloatType, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter,
    });
    return {
      rt,
      tex: texture(rt.texture),
      // the shading's: the corners a unit, and the middle corner's place in the texture
      per: uniform(1),
      at: uniform(new T.Vector2()),
      step: 0,
      kept: { on: false, x0: 0, x1: 0, z0: 0, z1: 0 },
    };
  });
  const want = { x0: 0, x1: 0, z0: 0, z1: 0 };
  const rects = [];
  let quad = null;
  let land = null;
  let drift = 0;

  const make = () => {
    const at = floor(screenCoordinate.xy);
    const corner = pen.first.add(S.mod(at.sub(pen.first), SIDE));
    // (its place as the ring's corner has it: the middle's, and so many steps from it)
    const place = corner.sub(pen.middle).mul(pen.step).add(pen.centre).toVar();
    const m = new T.NodeMaterial();
    m.fragmentNode = S.Fn(() => vec4(nodes.height(3, { cells: false })(place.x, place.y), 0, 0, 1))();
    m.depthTest = false;
    m.depthWrite = false;
    return new T.QuadMesh(m);
  };
  /** Draw `w` by `h` texels of ring `r`'s texture from (x, y). */
  const pass = (r, x, y, w, h) => {
    r.rt.viewport.set(x, y, w, h);
    renderer.setRenderTarget(r.rt);
    quad.render(renderer);
    // (Firefox on Mesa GL may drop a draw issued right after a pass of ours: flush after each)
    renderer.backend?.gl?.flush?.();
  };
  /** Run `draws` with the renderer as a pass of the theme's own needs it, and put it back. */
  const inside = (draws) => {
    const target = renderer.getRenderTarget();
    const clears = renderer.autoClear;
    renderer.autoClear = false;
    try {
      quad ??= make();
      draws();
    } finally {
      renderer.setRenderTarget(target);
      renderer.autoClear = clears;
    }
  };
  const draw = (r, rect) => {
    pen.first.value.set(rect.x0, rect.z0);
    // a rectangle that runs over the texture's edge goes on at the other one
    for (let z = rect.z0; z < rect.z1;) {
      const y = modOf(z, SIDE);
      const h = Math.min(rect.z1 - z, SIDE - y);
      for (let x = rect.x0; x < rect.x1;) {
        const u = modOf(x, SIDE);
        const w = Math.min(rect.x1 - x, SIDE - u);
        pass(r, u, y, w, h);
        x += w;
      }
      z += h;
    }
  };

  return {
    pen,
    corner: (i) => ({ per: rings[i].per, at: rings[i].at }),
    target: (i) => rings[i].rt,
    low(i, place) {
      const { tex, per, at } = rings[i];
      const cell = S.mod(floor(place.mul(per).add(0.5)).add(at), SIDE);
      return tex.load(ivec2(cell)).x;
    },
    update(terrain, now) {
      const key = terrain.key ?? terrain.seed;
      const moved = terrain.morph?.key ?? 0;
      if (key !== land || moved !== drift) {
        land = key;
        drift = moved;
        for (const r of rings) r.kept.on = false;
      }
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i];
        const { cx, cz, sp, half } = now[i];
        const mx = Math.round(cx / sp);
        const mz = Math.round(cz / sp);
        const reach = Math.round(half / sp);
        if (r.step !== sp) {
          r.step = sp;
          r.kept.on = false;
        }
        r.per.value = 1 / sp;
        r.at.value.set(modOf(mx, SIDE), modOf(mz, SIDE));
        want.x0 = mx - reach;
        want.x1 = mx + reach + 1;
        want.z0 = mz - reach;
        want.z1 = mz + reach + 1;
        const n = follow(r.kept, want, rects, Math.min(STRIP, Math.floor(STRIP_UNITS / sp)));
        if (n === 0) continue;
        pen.middle.value.set(mx, mz);
        pen.centre.value.set(cx, cz);
        pen.step.value = sp;
        inside(() => { for (let k = 0; k < n; k++) draw(r, rects[k]); });
      }
    },
    firstDraws: () => (quad ? [] : [() => inside(() => pass(rings[0], 0, 0, 1, 1))]),
    forget() {
      for (const r of rings) r.kept.on = false;
    },
    dispose() {
      quad?.material.dispose();
      quad = null;
      for (const r of rings) r.rt.dispose();
    },
  };
}
