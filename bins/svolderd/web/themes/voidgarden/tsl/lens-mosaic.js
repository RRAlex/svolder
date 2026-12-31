/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The mosaic lens in TSL (the `mosaic` style of tsl/lens.js): the picture laid in small square tiles that stand on the screen, each one colour of it, with a
// thin joint between them in that colour a little darker. At rest it is flat. layers/lens-mosaic.js says what the music does to the tiles, and only what moves
// has depth and light: a tile that turns over is a slab turned about its middle (it grows narrow, shows its edge, then its lit back in one of the scene's
// colours, then the picture again), the four of a tile that splits turn half as far and come up with their own piece of the picture, and a tile a kick
// lifts comes forward over its joint, lit, with a bright rim.
//
// A pixel at rest does little: all that is one number for the whole lens is worked out by `writeMosaic`, and a kick, a wave and a change of size each
// have a branch of their own that no pixel enters while there is none.
//
//   TILE                     the numbers
//   createMosaicUniforms(T, S, slots)   `{ v, all }`: plain vec4 uniforms (they lie in the one buffer all plain uniforms share, as the forms' do), eight a slot
//                            and four for all (the light, the scene's three colours at full light)
//   writeMosaic(U, state, slots, frame)   puts the director's slots into them; `frame`: `w`, `h` (the picture's size) and `colours` (three, in linear light)
//   mosaicReader(S, U, slot) `(k) => node`: the `k`-th vec4 of a slot (a plain number, a loop index node, or none for slot 1)
//   mosaicStyle(env)         writes the style into `env.lc`: `S`, `at` (that reader), `all` (`U.all`), `sp` (the pixel, y down), `read(p)` (the scene at a
//                            point of the picture as the screen shows it), `folded(p)` (where the cover's glass shows that point) and `lc`. It reads the picture
//                            nowhere else: with the whole picture under it the composite draws none of its own (`hides` in tsl/lens.js)
//
// In the shader a length is a share of a tile's side.

import { TILES, tileSide } from '../layers/lens-mosaic.js';
import { clamp as held, frac, lerp } from '../num.js';

export const TILE = Object.freeze({
  /** The joint between two tiles: its width in the reference pixel (at least one real pixel, and whole ones), and how much darker than its tile it is at the
   * most: less where the tiles are fine and there is more of it, so all the joints together take about `veil` of the picture's light. */
  joint: 1,
  dark: 0.46,
  veil: 0.075,
  /** A hair of light along the edges of a tile at rest that face the light: 0 none, 0.8 one that is just seen. (One of the two stays, then this goes.) */
  hair: 0,
  /** The rim of a tile that moves: a share of its side, and the least and most in pixels. */
  rim: Object.freeze([0.1, 0.6, 1.6]),
  /** Half a slab's thickness, a share of half its side; how much narrower its far end looks. */
  thick: 0.2,
  far: 0.2,
  /** The share of the tiles a kick lifts. */
  lifted: 0.1,
});

/** The uniforms of one slot. */
export const SLOT = 8;

export function createMosaicUniforms(T, S, slots) {
  const list = (n) => Array.from({ length: n }, () => S.uniform(new T.Vector4(0, 0, 0, 0)));
  return { v: list(slots * SLOT), all: list(4) };
}

/** Which of the scene's three colours a number between 0 and 1 calls for. */
export const pick = (h) => (h < 0.42 ? 1 : h < 0.84 ? 2 : 3);

/** How light the joint of tiles of the side `side` is, `joint` pixels wide. */
const shadeOf = (side, joint) => 1 - Math.min(TILE.dark, (TILE.veil * side) / (2 * joint));

function put(U, i, st, { w, h }) {
  const r = st.tiles;
  const v = (k) => U.v[i * SLOT + k].value;
  const side = tileSide(r.narrow, h, r.coarse);
  // the joint is whole pixels wide: one that is odd has its middle in the middle of a pixel, so the tiles are laid half a pixel on
  // (and it goes by the fine tile, which a narrow shape keeps small in a tall picture)
  const joint = Math.max(1, Math.round(TILE.joint * Math.min(h / 800, tileSide(r.narrow, h, TILES.levels - 1) / TILES.fine)));
  // (and a hair less, so the middle of a joint is always the same tile's)
  const on = (joint % 2) * 0.495;
  const x = Math.floor(w / 2) + on;
  const y = Math.floor(h / 2) + on;
  v(0).set(1 / side, -x / side, -y / side, 0.5 - joint / 2 / side);
  // the light comes from above, from the left or the right by the use's seed (y down)
  v(1).set(frac(st.sd * 3.7) < 0.5 ? -0.62 : 0.62, -0.785, side, shadeOf(side, joint));
  v(2).set(r.wave[0], r.wave[1], r.turn, r.lift);
  v(3).set((r.ox * h) / side, (r.oy * h) / side, (r.slow * side) / h, r.share);
  v(4).set(1 / r.flipS, 1 / r.turnS, r.join ? 1 : 0, 1 / held(side * TILE.rim[0], TILE.rim[1], TILE.rim[2]));
  // a wave runs from one of the scene's colours into another round its ring
  const first = frac(r.ox * 7.31 + r.oy * 4.17);
  v(5).copy(U.all[pick(first)].value).w = frac(st.sd * 61 + r.no * 0.618034);
  v(6).copy(U.all[pick(frac(first + 0.42))].value).w = shadeOf(side / 2, joint);
  v(7).set(side / w, side / h, x / w, y / h);
}

export function writeMosaic(U, state, slots, frame) {
  for (let i = 0; i < 3; i++) {
    const c = frame.colours[i];
    const v = U.all[i + 1].value.set(Math.max(c.r, 0) ** 0.4545, Math.max(c.g, 0) ** 0.4545, Math.max(c.b, 0) ** 0.4545, 0);
    v.multiplyScalar(1 / Math.max(v.x, v.y, v.z, 0.25));
  }
  // the light on what moves, stronger on the beat
  const a = frame.colours[0];
  const beat = 0.16 + 0.12 * state.pulse * state.tiles.level;
  U.all[0].value.set(beat * lerp(a.r, 1, 0.55), beat * lerp(a.g, 1, 0.55), beat * lerp(a.b, 1, 0.55), 0);
  put(U, 0, state, frame);
  for (let i = 0; i < slots.length; i++) put(U, i + 1, slots[i], frame);
}

export function mosaicReader(S, U, slot) {
  if (slot === null || typeof slot === 'number') return (k) => U.v[(slot ?? 0) * SLOT + k];
  return (k) => S.select(slot.equal(0), U.v[k], S.select(slot.equal(1), U.v[SLOT + k], U.v[2 * SLOT + k]));
}

export function mosaicStyle({
  S, at, all, sp, read, folded, lc,
}) {
  const {
    vec2, vec3, float, mix, clamp, abs, floor, fract, step, sin, cos, select, If, min, max, sign, length, dot,
  } = S;
  const soft = (x) => x.mul(x).mul(float(3).sub(x.mul(2)));
  /** A number between 0 and 1 for a tile `c`, another for each `salt` (0 to 1). */
  const chance = (c, salt) => {
    const a = fract(c.mul(vec2(0.1031, 0.1173)).add(vec2(salt, salt.mul(1.7)))).toVar();
    return fract(a.x.add(a.y.mul(7.13)).mul(a.y.add(a.x.mul(5.71)).add(33.3)));
  };
  const lay = at(0).toVar();
  const lit = at(1).toVar();
  const play = at(2).toVar();
  const sun = lit.xy;
  const grid = sp.mul(lay.x).add(lay.yz).toVar();
  // the tile this pixel lies in: the middle of the piece of the picture it shows, and the way to the pixel from the tile's own middle
  const from = floor(grid).add(0.5).toVar();
  const l = grid.sub(from).toVar();
  const reach = vec2(lay.w).toVar(); // half its width and height
  // what a kick, a wave and a change of size make of it
  const hue = vec3(0, 0, 0).toVar(); // one of the scene's colours,
  const tint = float(0).toVar(); // and how much of the tile's own colour it is
  const tilt = float(0).toVar(); // how far it stands on its edge
  const shade = lit.w.toVar(); // how light the joint is
  const flank = float(0).toVar(); // the slab's edge, where it shows, lit from within

  // a tile the last kick lifted: it comes forward over its joint
  If(play.w.greaterThan(0), () => {
    const h = chance(from.sub(0.5), at(5).w).toVar();
    If(h.lessThan(TILE.lifted), () => {
      const own = fract(h.mul(1 / TILE.lifted).mul(7.31));
      hue.assign(select(own.lessThan(0.42), all[1].rgb, select(own.lessThan(0.84), all[2].rgb, all[3].rgb)));
      tint.assign(min(play.w, 0.8));
      reach.addAssign(play.w.mul(float(1).sub(lay.w.mul(2))));
    });
  });

  // a wave or a change of size is on its way
  const start = at(3);
  const late = (c) => min(length(c.sub(start.xy)).mul(start.z), TILES.crossS);
  const turned = float(0).toVar(); // how far this tile has turned over, in radians
  If(play.z.greaterThan(-0.5), () => {
    // a change: this tile is one, or four that turn over
    const pace = at(4);
    const y = abs(pace.z.sub(clamp(play.z.sub(late(from)).mul(pace.y), 0, 1))).toVar();
    If(y.greaterThan(0), () => {
      const q = sign(l).toVar();
      const middle = from.add(q.mul(0.25)).toVar();
      // first the cuts open, then the four turn over one by one
      const order = q.x.mul(q.y).mul(0.5).add(0.5).add(q.y.add(1)).mul(0.09);
      const t = soft(clamp(y.sub(0.2).sub(order).div(0.53), 0, 1)).toVar();
      turned.assign(t.mul(3.14159265));
      // (until its cut is open this piece reaches into its three neighbours of one tile)
      const shut = float(1).sub(soft(clamp(y.mul(4.2), 0, 1))).mul(float(1).sub(lay.w.mul(2)).add(lay.x)).mul(0.5).toVar();
      l.assign(grid.sub(middle).add(q.mul(shut)));
      reach.assign(vec2(lay.w.sub(0.25).add(shut)));
      shade.assign(mix(lit.w, at(6).w, y));
      If(t.greaterThan(0.5), () => { from.assign(middle); });
    });
  });
  const f = float(0).toVar();
  If(max(play.x, play.y).greaterThan(-0.5), () => {
    // a snare's wave: struck, a tile turns over once and settles a little past the end
    const struck = fract(clamp(play.xy.sub(late(grid.sub(l))).mul(at(4).x), 0, 1));
    f.assign(struck.x.add(struck.y));
    If(start.w.lessThan(0.99), () => { f.mulAssign(step(chance(from.sub(0.5), float(0.37)), start.w)); });
    If(f.greaterThan(0), () => {
      const rest = f.sub(1);
      turned.assign(rest.mul(rest).mul(rest.mul(1.9).add(0.9)).add(1).mul(6.2831853));
    });
  });
  If(turned.greaterThan(0), () => {
    // the slab: turned about its upright or its level middle line, whichever lies across the way the wave runs
    const way = grid.sub(l).sub(start.xy).toVar();
    const c = cos(turned).toVar();
    const s = sin(turned).toVar();
    const ac = abs(c).toVar();
    const as = abs(s).toVar();
    const half = reach.x.toVar();
    const thick = half.mul(TILE.thick).toVar();
    const level = abs(way.x).greaterThan(abs(way.y)).toVar();
    const to = sign(select(level, way.x, way.y)).toVar();
    const a = select(level, l, l.yx).mul(vec2(to, 1)).toVar(); // along the way, and across it
    const front = sign(c).mul(s).toVar();
    flank.assign(clamp(thick.mul(as).sub(abs(a.x.add(sign(s).mul(c).mul(half)))).mul(lit.z).add(0.5), 0, 1)
      .mul(clamp(half.sub(abs(a.y)).mul(lit.z).add(0.5), 0, 1)));
    a.x.subAssign(front.mul(thick));
    // (the end that points away looks smaller)
    const depth = clamp(a.x.div(max(ac, 0.08).mul(half)), -1, 1).mul(front);
    a.y.mulAssign(as.mul(depth.add(1)).mul(TILE.far * 0.56).add(1));
    a.x.mulAssign(to);
    l.assign(select(level, a, a.yx));
    reach.mulAssign(select(level, vec2(ac, 1), vec2(1, ac)));
    tilt.assign(as);
    If(f.greaterThan(0), () => {
      const along = clamp(dot(way, sun).mul(start.z).mul(2.6).add(0.45), 0, 1);
      hue.assign(mix(at(5).rgb, at(6).rgb, along.mul(0.85)));
      tint.assign(max(tint, step(c, 0)));
    });
  });

  // the tile in its colour, the joint round it, and light on what moves
  const lies = at(7);
  const q = abs(l).sub(reach).toVar();
  const sd = max(q.x, q.y).mul(lit.z).toVar(); // in pixels, below 0 inside
  const body = read(folded(from.mul(lies.xy).add(lies.zw))).toVar();
  const joint = body.mul(shade).toVar();
  const edge = sign(l).mul(sun);
  const slope = clamp(sd.mul(at(4).w).add(1), 0, 1);
  const rim = slope.mul(select(q.x.greaterThan(q.y), edge.x, edge.y));
  if (TILE.hair > 0) body.addAssign(body.mul(0.5).add(all[0].rgb).mul(max(rim, 0).mul(TILE.hair)));
  If(play.w.greaterThan(0).or(max(max(play.x, play.y), play.z).greaterThan(-0.5)), () => {
    const bright = slope.mul(max(tint, tilt)).toVar();
    // (behind a tile on its edge its own colour stands, a little darker, with some of its light on it: no hole in the picture)
    joint.assign(mix(joint, body.mul(0.72), tilt).add(hue.mul(tilt.mul(0.2).add(flank.mul(0.5)))));
    body.assign(mix(body, hue.mul(dot(l, sun).mul(0.3).add(0.9)), tint).mul(float(1).sub(tilt.mul(0.12))));
    body.addAssign(hue.mul(bright.mul(0.3)));
    // it flashes as it turns, and its rim takes the light
    body.addAssign(all[0].rgb.mul(bright.mul(0.8).add(clamp(tilt.mul(2.6), 0, 1).mul(clamp(float(1.9).sub(tilt.mul(2.1)), 0, 1)))));
  });
  lc.assign(mix(joint, body, clamp(float(0.5).sub(sd), 0, 1)));
}
