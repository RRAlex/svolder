/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The objects layer's lightshow group: lasers, searchlights, the mirror ball and the LED wall (task 3.4).
// Kinds listed in `KINDS` are known to the plan (their names parse as `?vg-debug=obj:<name>` and a forced one
// starts) but are not picked by the music until they are in `READY`: a kind that draws nothing is never started
// on its own. The module's contract (objects.js builds and steps every group the same way):
//
//   KINDS                 the group's kinds that this module draws, names in objects-plan.js's CATEGORIES
//   READY                 the kinds of `KINDS` that draw something now
//   TAKES                 the plan's old kinds (flock, bike, tower, comet, planet, blackhole ...) this module draws
//                         itself through `out.put` and `out.moment(kind)`: the plan then writes nothing for them
//   TRAITS                `{ life, size, sky, moving }` for the plan: a kind's life in seconds, its size
//                         factor, the depth of a kind in the sky (it follows the camera) and the kinds that
//                         move across the world on their own
//   createLightshow()      `{ kinds, build(ctx), update(frame, out) }`: `build` makes what the module draws (it may
//                         return a three object for the group) once for a mount; `update` runs after the plan's step
//                         each frame and writes into the plan's tables through `out` (`out.put.light / puff /
//                         body / glyph`, `out.moment(kind)` the piece of a kind (`on`, `born`, `life`, `x`, `y`,
//                         `z`, `size`, `side`, `k`), `out.vis(kind)` its fade and reach 0 to 1, `out.react`
//                         `{ pulse, loud }`, `out.t`, `out.cam`, `out.qs` the budget's share of the count)

//
// Four kinds, all additive lights: lasers fan from the horizon (they also fan, unstarted, while the light rig's
// `laser` cue plays: `lightCueOf(ctx)`), searchlights sweep the sky from the bank, a mirror ball throws spots that
// lie on the terrain, and an LED wall's columns follow the spectrum's bins (`frame.live.bins`). The group runs on
// a clock that goes at the motion level (Calm half, Still stopped) and allocates nothing per step.
import { hx } from '../marks-plan.js';
import { lightCueOf } from '../light-cue.js';

export const KINDS = Object.freeze(['lasers', 'searchlights', 'mirrorball', 'ledwall']);
export const READY = Object.freeze([...KINDS]);
export const TAKES = Object.freeze([]);
export const TRAITS = Object.freeze({
  life: Object.freeze({ lasers: 24, searchlights: 24, mirrorball: 26, ledwall: 26 }),
  size: Object.freeze({
    lasers: 2.2, searchlights: 2.4, mirrorball: 2.4, ledwall: 2.6,
  }),
  sky: Object.freeze({}),
  moving: Object.freeze([]),
});

const TAU = Math.PI * 2;
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** The beat kick's decay rate, per second: a beat's push is gone in about half a second. */
export const KICK_RATE = 8;
/** How fast the LED wall's columns ease toward the bins at Full motion, per second (Calm half, Still holds). */
export const WALL_RATE = 12;

/** The LED wall's size: columns across, rows up. */
export const WALL = Object.freeze({ cols: 16, rows: 10, dx: 1.9, dy: 1.6 });
/** How far above the terrain a mirror-ball spot lies, units: about its sprite's radius, so the disc does not sink into the land. */
export const SPOT_LIFT = 1.2;

/** The land's height at (x, z) as the objects layer reads it (water is 0), 0 without a terrain. */
export function groundOf(terrain, x, z) {
  return terrain ? Math.max(0, terrain.height(x, z, 5)) : 0;
}

/** The wall's column levels (0 to 1) from the spectrum's bins: each column the mean of its share of the bins. */
export function columnLevels(bins, cols, out) {
  const per = bins.length / cols;
  for (let c = 0; c < cols; c++) {
    let sum = 0;
    const a = Math.floor(c * per);
    const b = Math.max(a + 1, Math.floor((c + 1) * per));
    for (let i = a; i < b; i++) sum += bins[i];
    out[c] = clamp01((sum / (b - a)) * 1.4);
  }
  return out;
}

// ---- the four kinds: `(put, m, v, st, cnt, frame)`; `st` = { clock, level, pump, terrain, cols }

/**
 * Light along a ray from (x, y, z) in direction (dx, dy, dz): `n` lights out to `len`, growing from size `s0` to `s1`
 * (in the kind's unit, scaled by `k`). A sprite is never smaller than the spacing, so a thinned beam stays solid.
 */
function beam(put, x, y, z, dx, dy, dz, len, n, hue, s0, s1, lit0, lit1, k) {
  const floor = (len / n) * 2 / k;
  for (let j = 1; j <= n; j++) {
    const f = j / n;
    put.light(x + dx * len * f, y + dy * len * f, z + dz * len * f, hue, Math.max(floor, s0 + (s1 - s0) * f), lit0 + (lit1 - lit0) * f);
  }
}

/** A laser beam's length, units. */
const LASER_LEN = 80;

/** The fan: five beams from one point on the horizon, each sweeping its own way, flashing on the beat. */
function fan(put, ox, oy, oz, v, st, cnt, seed) {
  const n = cnt(30, 12);
  const beams = st.qsHalf ? 3 : 5;
  const flash = 0.55 + 0.45 * st.pump;
  for (let i = 0; i < beams; i++) {
    const az = 0.95 * Math.sin(st.clock * 0.8 + i * 1.3 + seed) + (i - (beams - 1) / 2) * 0.4;
    const el = 0.85 + 0.3 * Math.sin(st.clock * 0.6 + i * 2.1);
    const ce = Math.cos(el);
    beam(put, ox, oy, oz, Math.sin(az) * ce, Math.sin(el), 0.3 * Math.cos(az) * ce, LASER_LEN, n,
      i % 2 ? 0.95 : 0.05, 0.9, 1.3, v * flash, v * flash * 0.45, TRAITS.size.lasers);
  }
  put.light(ox, oy + 0.5, oz, 1.6, 1.8 + st.pump, v * 0.8);
}

function lasers(put, m, v, st, cnt) {
  fan(put, m.x, m.y + 0.5, m.z, v, st, cnt, hx(7, m.k, 1) * TAU);
}

/** Three lamps on the bank, each a widening cone of pale light sweeping across the sky. */
function searchlights(put, m, v, st, cnt) {
  const n = cnt(30, 12);
  for (let i = 0; i < 3; i++) {
    const bx = m.x + (i - 1) * 13;
    const by = Math.max(m.y, groundOf(st.terrain, bx, m.z));
    const ph = st.clock * (0.32 + 0.1 * i) * (i === 1 ? -1 : 1) + hx(7, m.k, 20 + i) * TAU;
    const tilt = 0.28 + 0.22 * Math.sin(st.clock * 0.27 + i * 2);
    beam(put, bx, by + 0.4, m.z, Math.sin(tilt) * Math.cos(ph), Math.cos(tilt), Math.sin(tilt) * Math.sin(ph), 80, n,
      1.7, 1.2, 3.8, v * 0.4, v * 0.15, TRAITS.size.searchlights);
    put.light(bx, by + 0.6, m.z, 1.9, 1.6 + 0.8 * st.pump, v * 0.8);
  }
}

/** A faceted ball hung over the bank, its spots wheeling over the land (each lies on the terrain). */
function mirrorball(put, m, v, st, cnt) {
  const cy = m.y + 22;
  for (let r = 0; r < 3; r++) {
    const y = cy + (r - 1) * 2;
    const R = r === 1 ? 3.9 : 3;
    for (let i = 0; i < 8; i++) {
      const th = (i / 8) * TAU + st.clock * 0.7 + r;
      put.light(m.x + R * Math.cos(th), y, m.z + R * Math.sin(th), 1.7,
        0.9, v * (0.4 + 0.5 * Math.max(0, Math.sin(st.clock * 4 + i * 2.3 + r))));
    }
  }
  put.light(m.x, cy, m.z, 1.9, 2.4 + 0.8 * st.pump, v * 0.9);
  const S = cnt(30, 12);
  for (let j = 0; j < S; j++) {
    const az = st.clock * 0.35 + j * 2.399963;
    const r = 6 + 42 * Math.sqrt((j + 0.5) / S);
    const x = m.x + r * Math.cos(az);
    const z = m.z + r * Math.sin(az);
    put.light(x, groundOf(st.terrain, x, z) + SPOT_LIFT, z, (j % 3) * 0.45 + 0.1, 1.1,
      v * (0.35 + 0.35 * Math.max(0, Math.sin(st.clock * 3 + j * 1.7)) + 0.25 * st.pump));
  }
}

/** A wall of lights facing the camera: a column per share of the spectrum, rows lit to its level. */
function ledwall(put, m, v, st, cnt, frame) {
  const cols = WALL.cols;
  const rows = WALL.rows;
  const dx = WALL.dx;
  const dy = WALL.dy;
  const bins = frame.live?.bins;
  const R = st.qsHalf ? 6 : rows;
  if (bins) {
    // the columns ease toward the bins at the motion level and hold at 0 (the first frame takes them as they are)
    columnLevels(bins, cols, st.tgt);
    const k = st.wallLive ? Math.min(1, Math.min(0.1, frame.dt ?? 0) * WALL_RATE * st.level) : 1;
    for (let c = 0; c < cols; c++) st.cols[c] += (st.tgt[c] - st.cols[c]) * k;
    st.wallLive = true;
  } else {
    for (let c = 0; c < cols; c++) st.cols[c] = 0.3 + 0.2 * Math.sin(st.clock * 1.5 + c * 0.5);
    st.wallLive = false;
  }
  for (let c = 0; c < cols; c++) {
    const lvl = st.cols[c];
    const lit = Math.floor(lvl * R + 0.5);
    const x = m.x + (c - (cols - 1) / 2) * dx;
    const hue = c / (cols - 1);
    put.light(x, m.y + 5.4, m.z, hue, 1.0, v * 0.28);
    for (let r = 0; r < lit; r++) {
      const top = r === lit - 1;
      put.light(x, m.y + 7 + r * dy * (rows / R), m.z, top ? hue + 1 : hue, 1.1, v * (0.5 + 0.4 * (r / R)));
    }
  }
}

const DRAWS = { lasers, searchlights, mirrorball, ledwall };

/** The group's drawing for one mount. */
export const createLightshow = () => {
  const st = {
    clock: 0, level: 1, pump: 0, kick: 0, terrain: null, qsHalf: false, wallLive: false,
    cols: new Float32Array(WALL.cols), tgt: new Float32Array(WALL.cols),
  };
  let ctx = null;
  return {
    kinds: KINDS,
    build(c) { ctx = c; return null; },
    update(frame, out) {
      st.level = clamp01(frame.u?.light ?? 1);
      st.clock += Math.min(0.1, frame.dt ?? 0) * st.level;
      st.qsHalf = out.qs < 0.6;
      st.terrain = ctx?.land?.mirror ?? null;
      // the pump is the beat EVENTS' kick (none in silence, pause or mute) and the live bass
      st.kick *= Math.exp(-Math.min(0.1, frame.dt ?? 0) * KICK_RATE);
      const ev = frame.events;
      if (ev) for (let i = 0; i < ev.length; i++) if (ev[i].type === 'beat') st.kick = 1;
      st.pump = st.level * clamp01(0.6 * st.kick + 0.4 * clamp01(frame.u?.bass ?? 0));
      for (let i = 0; i < KINDS.length; i++) {
        const k = KINDS[i];
        const m = out.moment(k);
        const v = out.vis(k);
        if (!m.on || v < 0.01) continue;
        out.size(k);
        DRAWS[k](out.put, m, v, st, out.cnt, frame);
      }
      // the light rig's laser cue fans the lasers by itself, on the far horizon ahead on the flight line
      const cue = ctx ? lightCueOf(ctx) : null;
      if (cue && st.level > 0 && cue.kind === 'laser' && cue.amp > 0.01 && !out.moment('lasers').on) {
        const z = out.cam.z - 190;
        const mirror = ctx.land?.mirror;
        const x = mirror ? (mirror.flightX ?? mirror.riverX)(z) : 0; // 0.43.0 3.11 hook
        out.size('lasers');
        fan(out.put, x, groundOf(st.terrain, x, z) + 0.5, z, cue.amp, st, out.cnt, hx(7, ctx.seed ?? 0, 31) * TAU);
      }
      out.size(null);
    },
  };
};
