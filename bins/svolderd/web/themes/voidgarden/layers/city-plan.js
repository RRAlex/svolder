/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The city's plan as plain numbers (layers/city.js draws it, tsl/city.js shades it): whether a visit has a city, how
// it is laid out, where the towers of one stretch of the flight stand, and what the music lights. Pure: seeded hashes
// only, no clock; the terrain is handed in as plain functions.
//
//   CITY_SHARE                  the share of visits with a city, per world kind (none for the other kinds)
//   LAYOUTS, STYLES, FORMS      the three layouts, the three window styles, the six tower forms
//   CELL, AHEAD                 the stretch of one cell of towers along the flight and how many cells are built
//   pickCity(seed, kind, asked) -> `{ on, layout, held, seed, kind }` (`asked`: `on`, `off` or a layout's name, which
//                               `held` says)
//   districtOf(city, ci)        the forms and the style of the district the cell is in
//   towersOf(city, ci, env)     the towers of the cell `ci` (cell `ci` covers z from -(ci+1)*CELL to -ci*CELL):
//                               `[{ x, base, z, w, d, h, turn, form, style, seed }]`; `env` `{ kind, heightAt,
//                               riverX, riverS, flightX, seaAt }`. No tower stands in water, in the flight's lane or
//                               in another of its cell. `seed` is a multiple of 1/4096 (the shader rounds back to it)
//   footOf(env, tower)          `{ lo, hi }`, the ground under a tower's turned footprint
//   APRON, apronOf(env, tower)  the ground's heights on the rings round a tower's feet
//   holdsOne(tower, members)    whether one of `members` stands where the tower would
//   sinkOf(cam, tower)          the share of its height a tower keeps with the camera at `cam` (`{ x, y, z }`): one in
//                               the camera's path gives way from far ahead (tsl/city.js has the same sum for the
//                               vertices)
//   STREETS                     the street plan of a city that folds (layers/fold.js): blocks between avenues along the flight
//                               and a cross street at every cell's edge
//   blocksOf(city, ci, env)     the towers of the cell `ci` on that plan (`towersOf` gives them for a `city.grand`)
//   overWater(t, env)           whether that tower can be seen in water
//   settleCity(city, env)       -> `{ city, cells }`: over land, `city` (of `pickCity`) stays a city only with
//                               `TOWERS_MIN` towers near the flight's path; else another layout, else none. `cells`
//                               holds the towers of the cells it read (`ci` -> list) for the layout kept
//   createCityMusic()           -> `{ state, reset(seed), step(dt, input) }`, `input` `{ events, level, silent, bass }`

import { hashStr, mulberry } from '../rng.js';
import { near as nearTo } from '../num.js';

export const CITY_SHARE = Object.freeze({ ground: 0.3, mirror: 0.3, sky: 0.55 });
export const LAYOUTS = Object.freeze(['downtown', 'avenue', 'spires']);
export const STYLES = Object.freeze(['glass', 'masonry', 'ribbon']);
export const FORMS = Object.freeze(['slab', 'stepped', 'twisted', 'needle', 'gate', 'drum']);
export const CELL = 10;
/** How far under the cloud a tower of the sky world starts, so its foot never shows. */
export const SKY_DEEP = 16;
export const AHEAD = 25;
/** Cells a district is long, the clear half-width of the flight's lane over land and over cloud. */
export const DISTRICT = 7;
export const LANE = Object.freeze({ land: 11, sky: 15 });
/** The least ground height a footprint may touch (the water is at 0) and the most it may differ under one tower. */
export const DRY = 0.15;
export const STEEP = 7;
/** How far under the lowest ground a tower's base lies, and the octaves the ground is read at (the drawn land's are finer). */
export const BURIED = 0.8;
/** The share of the footprint's height range a base lies deeper by: the drawn land dips between the samples of a slope. */
export const SLOPE_BURIED = 0.4;
const OCTAVES = 6;
/** A tower in the camera's path sinks below the eye: `gap` units round its footprint it has given way wholly; `side`
 * units further to a side of the eye, or `ahead` units further along the flight (-z), it is whole (behind the eye
 * `side` counts too). `under` is how far under the eye its highest point (`MAST` of its height) then stays. */
export const SINK = Object.freeze({ gap: 2.5, side: 3, ahead: 40, under: 1.2 });
export const MAST = 1.3;
/** Waves at once, the wave modes (outward, upward, sideways), and the beats between a change of the mode's order. */
export const WAVES = 2;
export const WAVE_MODES = 3;
export const PHRASE = 16;
export const DECAY = Object.freeze({ wave: 1.1, hat: 7, drop: 0.9, bass: 5 });

/** The streets of a city that folds, units: the avenues' spacing (the flight line runs between two), the cross streets', how
 * far to a side they reach, the half widths of the plain and the wide ones, the lamps' and the cars' spacing, the cross
 * streets from one bridge to the next and a bridge's half width. */
export const STREETS = Object.freeze({
  avenue: 12, cross: CELL, reach: 78, wide: Object.freeze([0.75, 1.35]), narrow: Object.freeze([0.5, 0.85]), lamp: 5, gap: 8,
  bridge: 4, deck: 0.9,
});
/** The blocks to each side, the share of them built on, the lowest and the tallest tower, how high over the water any top may
 * stand (the land folds with a radius of 50: what is higher would meet the land across the bend), and the length of flight one
 * centre of tall towers serves. */
export const BLOCKS = Object.freeze({ side: 6, built: 0.9, low: 3.2, tall: 21, top: 40, centre: 90 });

export function pickCity(seed, kind, asked = null) {
  // the mirror is the ground seen twice: it draws as the ground does, so the same seed has the same city in both
  const r = mulberry(hashStr(`city:${seed}\u0000${kind === 'mirror' ? 'ground' : kind}`));
  const share = CITY_SHARE[kind] ?? 0;
  const drawn = r() < share;
  const at = Math.floor(r() * LAYOUTS.length);
  const layout = LAYOUTS.includes(asked) ? asked : LAYOUTS[Math.min(at, LAYOUTS.length - 1)];
  const on = share > 0 && (asked === 'off' ? false : asked !== null ? true : drawn);
  return { on, layout, held: LAYOUTS.includes(asked), seed: Number(seed) || 0, kind };
}

export function districtOf(city, ci) {
  const d = Math.floor(ci / DISTRICT);
  const r = mulberry(hashStr(`district:${city.seed}:${d}`));
  const style = Math.floor(r() * STYLES.length);
  // two or three forms make a district, so the skyline changes as the flight goes on
  const first = Math.floor(r() * FORMS.length);
  const step = 1 + Math.floor(r() * (FORMS.length - 1));
  const count = 2 + (r() < 0.45 ? 1 : 0);
  const forms = [];
  for (let k = 0; k < count; k++) forms.push((first + k * step) % FORMS.length);
  return { style, forms, tall: 0.75 + r() * 0.6 };
}

export function footOf(env, t) {
  const cos = Math.cos(t.turn);
  const sin = Math.sin(t.turn);
  let lo = Infinity;
  let hi = -Infinity;
  // corners, edge middles and the centre
  for (let i = 0; i < 9; i++) {
    const u = (i % 3 - 1) * 0.5 * t.w;
    const v = (Math.floor(i / 3) - 1) * 0.5 * t.d;
    const h = env.heightAt(t.x + u * cos + v * sin, t.z - u * sin + v * cos, OCTAVES);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  return { lo, hi };
}

/** The ground round a tower's feet, for the light its windows throw there: rings `APRON.pads` units out from the walls
 * (the first just inside them), each through `APRON.round`'s points of the footprint. */
export const APRON = Object.freeze({
  pads: Object.freeze([-0.1, 1.3, 4]),
  round: Object.freeze([[-0.5, -0.5], [0, -0.5], [0.5, -0.5], [0.5, 0], [0.5, 0.5], [0, 0.5], [-0.5, 0.5], [-0.5, 0]]
    .map(Object.freeze)),
});

/** The ground's height (the water's where it is under water) at each point of the rings about `t`, ring by ring. */
export function apronOf(env, t, out = new Float32Array(APRON.pads.length * APRON.round.length)) {
  const cos = Math.cos(t.turn);
  const sin = Math.sin(t.turn);
  let i = 0;
  for (const pad of APRON.pads) {
    for (const [u, v] of APRON.round) {
      const dx = u * t.w * cos + v * t.d * sin;
      const dz = -u * t.w * sin + v * t.d * cos;
      const k = 1 + pad / Math.hypot(dx, dz);
      out[i++] = Math.max(env.heightAt(t.x + dx * k, t.z + dz * k, OCTAVES), 0);
    }
  }
  return out;
}

/** Whether one of `members` (`{ x, z }`) stands in `t`'s footprint, or within `pad` of it. */
export function holdsOne(t, members, pad = 0.6) {
  const cos = Math.cos(t.turn);
  const sin = Math.sin(t.turn);
  for (let i = 0; i < members.length; i++) {
    const dx = members[i].x - t.x;
    const dz = members[i].z - t.z;
    if (Math.abs(dx * cos - dz * sin) <= t.w / 2 + pad && Math.abs(dx * sin + dz * cos) <= t.d / 2 + pad) return true;
  }
  return false;
}

export const baseOf = (g) => g.lo - BURIED - SLOPE_BURIED * (g.hi - g.lo);

export function sinkOf(cam, t) {
  const reach = t.h * MAST;
  const low = Math.min(1, Math.max(cam.y - SINK.under - t.base, 0) / Math.max(reach, 1e-3));
  const inner = 0.5 * Math.hypot(t.w, t.d) + SINK.gap;
  const on = cam.z - t.z;
  const across = (Math.abs(t.x - cam.x) - inner) / SINK.side;
  const along = (Math.abs(on) - inner) / (on > 0 ? SINK.ahead : SINK.side);
  const x = Math.min(1, Math.max(across, along, 0));
  return low + (1 - low) * x * x * (3 - 2 * x);
}

export function towersOf(city, ci, env) {
  if (city.grand && env.kind !== 'sky') return blocksOf(city, ci, env);
  const rnd = mulberry(hashStr(`towers:${city.seed}:${city.layout}:${ci}`));
  const dist = districtOf(city, ci);
  const sky = env.kind === 'sky';
  const lay = city.layout;
  const out = [];
  const count = lay === 'downtown' ? 5 + Math.floor(rnd() * 3) : lay === 'avenue' ? 4 : 2 + (rnd() < 0.5 ? 1 : 0);
  // a downtown's clump: one side of the cell carries the tall middle
  const heart = (ci % 2 ? 1 : -1) * (sky ? 30 + rnd() * 26 : 15 + rnd() * 16);
  for (let k = 0; k < count; k++) {
    const side = lay === 'downtown' ? Math.sign(heart) * (k === count - 1 ? -1 : 1) : k % 2 ? 1 : -1;
    const a = rnd();
    const b = rnd();
    const c = rnd();
    const e = rnd();
    const z = -(ci * CELL + (lay === 'avenue' ? (Math.floor(k / 2) * 0.5 + 0.2 + a * 0.08) : a) * CELL);
    let w = 1.3 + b * 1.5;
    let h = 3.5 + c * c * 11;
    let off = 0;
    let middle = 0;
    if (lay === 'downtown') {
      const spread = e * e * (sky ? 22 : 12) * (rnd() < 0.5 ? -1 : 1);
      middle = Math.max(0, 1 - Math.abs(spread) / (sky ? 22 : 12));
      off = Math.abs(heart) + spread;
      h = 3 + c * 6 + middle * middle * (5 + b * 8);
    } else if (lay === 'avenue') {
      off = (sky ? 22 : 9) + (k >= 2 ? (sky ? 16 : 7) : 0) + e * 3;
      h = 6 + ((ci + k) % 3) * 2.4 + c * 4 + (k >= 2 ? 4 : 0);
    } else {
      off = (sky ? 20 : 9) + e * e * (sky ? 62 : 14);
      w = 1.1 + b * 0.9;
      h = 9 + c * 16;
    }
    h *= dist.tall;
    const form = dist.forms[Math.floor(rnd() * dist.forms.length)];
    const turn = rnd() < 0.6 ? 0 : (rnd() - 0.5) * 0.9;
    const own = Math.floor(rnd() * 4096) / 4096;
    const d = w * (0.65 + rnd() * 0.55);
    if (FORMS[form] === 'gate') w *= 1.5;
    if (FORMS[form] === 'needle') h *= 1.1;
    const lane = env.flightX(z);
    if (sky) w = w * 1.6 + (lay === 'spires' ? 1.1 : 0);
    const half = Math.max(w, d) * 0.5;
    const t = { x: 0, base: 0, z, w, d, h, above: 0, turn, form, style: dist.style, seed: own };
    if (sky) {
      t.x = lane + side * (Math.max(LANE.sky, off) + half);
      t.base = env.seaAt(t.x, z) - SKY_DEEP;
      t.h = SKY_DEEP + 3 + h * 1.5;
    } else {
      const mid = env.riverX(z);
      const fork = env.riverS(z);
      // from the channel's middle out to the first dry ground, then the layout's own distance
      let bank = fork + 0.75;
      while (bank < fork + 24 && env.heightAt(mid + side * bank, z) < 0.2) bank += 0.75;
      if (bank >= fork + 24) continue;
      t.x = mid + side * (bank + w * 0.8 + Math.max(0, off - 9) + e * 1.5);
      if (Math.abs(t.x - lane) < LANE.land + half) t.x = lane + side * (LANE.land + half + e * 3);
      // never in water, never on a wall too steep to carry a base: a few steps further out find a place
      let g = footOf(env, t);
      for (let step = 0; step < 4 && (g.lo < DRY || g.hi - g.lo > STEEP); step++) {
        t.x += side * 2.5;
        g = footOf(env, t);
      }
      if (g.lo < DRY || g.hi - g.lo > STEEP || Math.abs(t.x - lane) < LANE.land + half) continue;
      t.base = baseOf(g);
      t.above = h;
      t.h += g.hi - t.base;
    }
    if (out.some((o) => Math.hypot(o.x - t.x, o.z - t.z) < half + Math.max(o.w, o.d) * 0.5)) continue;
    out.push(t);
  }
  return out;
}

/** The octaves a block's footing is read at: a coarse look, the base goes deeper by the slope. */
const BLOCK_OCTAVES = 4;

export function blocksOf(city, ci, env) {
  const out = [];
  const rnd = mulberry(hashStr(`blocks:${city.seed}:${ci}`));
  const dist = districtOf(city, ci);
  const z0 = -(ci + 0.5) * CELL;
  // the tall middle of the town wanders from one side of the flight to the other
  const heart = (n) => {
    const r = mulberry(hashStr(`heart:${city.seed}:${n}`));
    return { x: (r() < 0.5 ? -1 : 1) * (20 + r() * 34), z: -(n + 0.25 + r() * 0.5) * BLOCKS.centre, wide: 20 + r() * 14 };
  };
  const at = Math.floor(-z0 / BLOCKS.centre);
  const hearts = [heart(at - 1), heart(at), heart(at + 1)];
  const put = (ax, z, w, d, h, turn) => {
    const form = rnd() < 0.78 ? dist.forms[Math.floor(rnd() * dist.forms.length)] : Math.floor(rnd() * FORMS.length);
    const t = {
      x: env.flightX(z) + ax, base: 0, z, w: FORMS[form] === 'gate' ? w * 1.2 : w, d, h: 0, above: h, turn, form,
      style: rnd() < 0.7 ? dist.style : Math.floor(rnd() * STYLES.length), seed: Math.floor(rnd() * 4096) / 4096,
    };
    if (Math.abs(ax) < LANE.land + 0.5 * Math.hypot(t.w, t.d)) return;
    // the corners and the middle
    let lo = env.heightAt(t.x, z, BLOCK_OCTAVES);
    let hi = lo;
    for (let i = 0; i < 4; i++) {
      const y = env.heightAt(t.x + (i % 2 ? 0.5 : -0.5) * t.w, z + (i > 1 ? 0.5 : -0.5) * t.d, BLOCK_OCTAVES);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    if (lo < DRY * 2 || hi - lo > STEEP || hi > BLOCKS.top - BLOCKS.low) return;
    t.base = baseOf({ lo, hi });
    t.above = Math.min(h, BLOCKS.top - hi);
    t.h = t.above + hi - t.base;
    t.wet = overWater(t, env);
    out.push(t);
  };
  for (let j = -BLOCKS.side; j <= BLOCKS.side; j++) {
    const a = rnd();
    const b = rnd();
    const c = rnd();
    const kind = rnd();
    if (j === 0 || a > BLOCKS.built) continue;
    const ax = j * STREETS.avenue + (Math.abs(j) === 1 ? Math.sign(j) * 1.6 : 0);
    let core = 0;
    for (const m of hearts) core = Math.max(core, Math.exp(-(((ax - m.x) / m.wide) ** 2) - ((z0 - m.z) / 30) ** 2));
    const h = BLOCKS.low + b * 3 + (BLOCKS.tall - BLOCKS.low - 3) * core * (0.45 + 0.55 * c);
    if (kind < 0.5 || core > 0.6) {
      const w = 4.4 + b * 2.2 + core * 1.4;
      put(ax, z0, w, w * (0.72 + c * 0.3), h, 0);
    } else if (kind < 0.8) {
      const w = 2.4 + c * 0.8;
      put(ax - 2.3, z0, w, 3.6 + b * 2, h * (0.7 + 0.5 * c), 0);
      put(ax + 2.3, z0, w, 3.6 + c * 2, h * (0.7 + 0.5 * b), 0);
    } else {
      // low houses round a yard
      for (let k = 0; k < 4; k++) put(ax + (k % 2 ? 2.4 : -2.4), z0 + (k > 1 ? 2 : -2), 2 + b, 1.9 + c, BLOCKS.low * (0.7 + rnd() * 0.9), 0);
    }
  }
  return out;
}

/** Whether the tower `t` can be seen in water: some lies between it and the flight coming up to it, on the tower's half of
 * the way, where its reflection is. */
export function overWater(t, env) {
  for (const far of [12, 30, 70, 140]) {
    const x = env.flightX(t.z + far) - t.x;
    for (let k = 0.1; k < 0.6; k += 0.15) if (env.heightAt(t.x + x * k, t.z + far * k, BLOCK_OCTAVES) < DRY) return true;
  }
  return false;
}

/** A visit over land is a city visit only with this many towers within `NEAR` units across of the flight's path, in
 * the first `NEAR_CELLS` cells. */
export const TOWERS_MIN = 10;
export const NEAR = 60;
export const NEAR_CELLS = 20;

/** The plans a visit's city may stand on, in the order they are tried. */
export const layoutsOf = (city) => (city.held ? [city.layout] : [city.layout, ...LAYOUTS.filter((l) => l !== city.layout)]);
/** How many towers of the cell list `list` stand near the flight. */
export const nearOf = (list, env) => list.reduce((n, t) => n + (Math.abs(t.x - env.flightX(t.z)) <= NEAR ? 1 : 0), 0);

/** `made`: the lists worked out before for this very city and land (`layout:cell` to list), or null. */
export function settleCity(city, env, made = null) {
  // over cloud no place is ever refused
  if (!city.on || env.kind === 'sky') return { city, cells: new Map() };
  for (const layout of layoutsOf(city)) {
    const next = { ...city, layout };
    const cells = new Map();
    let near = 0;
    for (let ci = -1; ci < NEAR_CELLS; ci++) {
      const list = made?.get(`${layout}:${ci}`) ?? towersOf(next, ci, env);
      cells.set(ci, list);
      if (ci >= 0) near += nearOf(list, env);
    }
    if (near >= TOWERS_MIN) return { city: next, cells };
  }
  return { city: { ...city, on: false }, cells: new Map() };
}

const modesOf = (rnd) => Math.floor(rnd * WAVE_MODES) % WAVE_MODES;

export function createCityMusic() {
  const state = {
    waves: Array.from({ length: WAVES }, () => ({ age: 99, mode: 0, k: 0, x: 0 })),
    hat: 0, flip: 0, drop: 0, bass: 0, live: 0, next: 0, beats: 0, mode: 0, section: '',
  };
  let seed = 0;
  return {
    state,
    reset(s) {
      seed = Number(s) || 0;
      for (const w of state.waves) w.age = 99, w.k = 0;
      state.hat = 0;
      state.drop = 0;
      state.bass = 0;
      state.live = 0;
      state.next = 0;
      state.beats = 0;
      state.flip = 0;
      state.mode = modesOf(mulberry(hashStr(`citywave:${seed}`))());
    },
    step(dt, {
      events = [], level = 1, silent = false, bass = 0, section = '',
    }) {
      const live = level > 0 && !silent;
      for (const w of state.waves) {
        w.age += dt;
        w.k = w.age < 4 && live ? w.k : 0;
      }
      state.hat *= Math.exp(-dt * DECAY.hat);
      state.drop *= Math.exp(-dt * DECAY.drop);
      state.live = live ? Math.min(1, level) : 0;
      const to = live ? bass : 0;
      state.bass += (to - state.bass) * nearTo(dt, DECAY.bass);
      if (!live) {
        state.hat = 0;
        state.drop = 0;
        state.bass = 0;
        return state;
      }
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type === 'beat') {
          state.beats++;
          if (state.beats % PHRASE === 0) state.mode = (state.mode + 1 + (state.beats / PHRASE) % 2) % WAVE_MODES;
          const w = state.waves[state.next];
          state.next = (state.next + 1) % WAVES;
          w.age = 0;
          w.mode = state.mode;
          w.k = level;
          w.x = (state.beats % 2 ? 1 : -1);
        } else if (e.type === 'hat') {
          state.hat = level;
          state.flip = 1 - state.flip;
        } else if ((e.type === 'section' && e.section === 'drop') || (e.type === 'peak' && section === 'drop')) {
          state.drop = level;
        }
      }
      return state;
    },
  };
}
