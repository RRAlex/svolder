/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover as a landscape, as plain numbers (layers/cover-land.js runs it, tsl/cover-land.js draws it, cover-land-flight.js
// flies it): which visits have it, the field of glass columns the cover becomes, when it comes up and goes, and how tall
// every column stands. Pure: seeded draws only, no clock but the seconds handed in, and nothing allocated in a step.
//
// Its life: the field rises out of the valley as a build begins (or a section comes back, or on a phrase line of a scene
// that has neither), the picture seen whole from the air; it plays with the music and grows with the tension; in a hush it
// lies down flat, a mosaic; on the drop it shoots up and the camera flies low through it for four bars; then it goes under
// and the land comes back. Once a visit.
//
//   COVER_LAND                  the numbers
//   pickCoverLand(seed, heard)  whether a visit that could have it does (`COVER_LAND.share`): not in the quietest part of what is `heard` (by-ear.js
//                               `heardOf`), its columns stand up with the sound; by the seed where nothing is
//   fitsVisit(facts)            whether a visit could: `{ kind, taken, city, blobs, melt, bars, cover, scene, wfx, level }`
//   fieldOf(aspect, light)      `{ cells, cols, rows, pitch, halfX, halfZ }` for a picture `aspect` wide to its height; `light`
//                               the phone's coarser field
//   dressCover(rgba, field)     the picture (RGBA bytes, `cols` by `rows`, top row first) as `{ pixels, kinds }`, two
//                               `cells` by `cells` RGBA float tables: linear colour and height share; how grey, how whole, the
//                               top's lean. Row 0 is the picture's bottom, the nearest one
//   createOutlines(cells)       the columns' outlines, made in slices: `step(rows)` until `done`; `table` holds 8 corners a
//                               column (`cells` * 8 by `cells`, RGBA: x, z off the column's grid place in cells, the neighbour
//                               the edge that starts there faces, and in the first two the column's middle, x then z); no two
//                               alike, and neighbours fit
//   middleOf(ix, iz, out)       a column's middle off its grid place, in cells
//   createStage()               when: `state`, `step(dt, heard)`, `cut()` (see `heard` there)
//   createHeights(field, dressed)   how tall: `step(...)` writes `table` (RGBA: height, light, how far it is up, unused)
//   demoOf(t, out)              a made-up track with one build and one drop, for stills and the checks

import { hashStr, mulberry } from '../rng.js';
import { clamp, near as ease, sst as smooth } from '../num.js';
import { linear } from '../palette.js';

export const COVER_LAND = Object.freeze({
  share: 0.8, // of the ground's visits that are free for it: how often there is one is the pick's (scene-pick.js `carries`)
  cells: Object.freeze({ full: 96, light: 60 }), // columns along the picture's long side
  long: 150, // the long side, units
  ahead: 62, // from the camera to the near edge as it rises
  sunk: 14, // how far under the field's foot the land goes
  rise: Object.freeze({ spread: 1.15, least: 1.3 }), // the ring's seconds from the middle to an edge, the least before a drop is taken
  stand: Object.freeze([5, 11]), // a full column's height before the drop, by the tension
  flat: 0.25, // and lying down
  tall: 17, // and after the drop
  hush: Object.freeze({ under: 0.45, back: 0.72, from: 0.1, afterS: 0.09 }), // a hush: the loudness against its mean
  standBars: Object.freeze([4, 16]), // on a phrase line with no build after this many bars, and never longer than
  waitBars: 8, // a scene with no build: up on the first phrase line from this bar on
  runBeats: 16, // the flight through it
  runS: Object.freeze([6.4, 9.6]),
  leaveAt: 0.82, // where in the flight the field begins to go under
  leaveS: 2.6,
  rings: 4,
  ringSpeed: 62, // cells a second
  carve: Object.freeze({ low: 0.2, from: 2.6, to: 10, wall: 0.45 }), // the lane: columns this low within `from` units, the sides at least `wall`
});

/** Corners an outline has, and how far a column's middle is moved off the grid (cells). */
export const CORNERS = 8;
export const JITTER = 0.5;

export const hash = (i) => {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

export const pickCoverLand = (seed, heard = null) => (heard ? heard.loud >= 1 - COVER_LAND.share : mulberry(hashStr(`coverland:${seed}`))() < COVER_LAND.share);

export function fitsVisit({
  kind = 'ground', taken = false, city = false, blobs = false, melt = false, bars = false, cover = false, scene = 0, wfx = true, level = 1,
}) {
  return kind === 'ground' && cover && scene >= 1 && wfx && level > 0 && !taken && !city && !blobs && !melt && !bars;
}

export function fieldOf(aspect = 1, light = false) {
  const cells = light ? COVER_LAND.cells.light : COVER_LAND.cells.full;
  const a = clamp(aspect, 0.4, 2.5);
  const cols = a >= 1 ? cells : Math.max(16, Math.round(cells * a));
  const rows = a >= 1 ? Math.max(16, Math.round(cells / a)) : cells;
  const pitch = COVER_LAND.long / cells;
  return {
    cells, cols, rows, pitch, halfX: (cols * pitch) / 2, halfZ: (rows * pitch) / 2,
  };
}

/** Smooth hills over the field, 0 to 1: what a picture of one tone stands as. */
function hills(x, z) {
  const v = 0.5 + 0.24 * Math.sin(x * 0.13 + 1.7 * Math.sin(z * 0.06 + 1)) + 0.2 * Math.sin(z * 0.17 - 1.3 * Math.sin(x * 0.07 + 2))
    + 0.12 * Math.sin((x - z) * 0.31 + 0.6);
  return clamp(v);
}

export function dressCover(rgba, field) {
  const { cells, cols, rows } = field;
  const count = cols * rows;
  const pixels = new Float32Array(cells * cells * 4);
  const kinds = new Float32Array(cells * cells * 4);
  const lights = new Float32Array(count);
  const bins = new Uint32Array(256);
  let mean = 0;
  for (let k = 0; k < count; k++) {
    const a = rgba[k * 4 + 3] / 255; // a see-through picture lies on black
    const l = (0.3 * rgba[k * 4] + 0.55 * rgba[k * 4 + 1] + 0.15 * rgba[k * 4 + 2]) * a;
    lights[k] = l / 255;
    bins[Math.min(255, Math.floor(l))]++;
    mean += linear(l / 255) / count;
  }
  // the picture's own range, less its rarest pixels
  const at = (share) => {
    let sum = 0;
    for (let v = 0; v < 256; v++) {
      sum += bins[v];
      if (sum >= share * count) return v / 255;
    }
    return 1;
  };
  const lo = at(0.02);
  const range = Math.max(at(0.98) - lo, 0.12);
  const plain = 1 - smooth(0.12, 0.42, at(0.94) - at(0.06));
  // a bright picture is dyed deeper and a dark one lifted: glass of any cover keeps room for its light and its shade
  const dye = mean > 0.26 ? (0.26 / mean) ** 0.8 : mean < 0.05 ? Math.min(2.6, (0.05 / Math.max(mean, 1e-4)) ** 0.6) : 1;
  for (let z = 0; z < rows; z++) {
    for (let x = 0; x < cols; x++) {
      const k = z * cols + x;
      const o = (rows - 1 - z) * cells + x;
      const a = rgba[k * 4 + 3] / 255;
      const r = rgba[k * 4] * a;
      const g = rgba[k * 4 + 1] * a;
      const b = rgba[k * 4 + 2] * a;
      const most = Math.max(r, g, b);
      const grey = most > 0 ? 1 - (most - Math.min(r, g, b)) / most : 1;
      pixels[o * 4] = linear(r / 255) * dye;
      pixels[o * 4 + 1] = linear(g / 255) * dye;
      pixels[o * 4 + 2] = linear(b / 255) * dye;
      const own = clamp((lights[k] - lo) / range) ** 1.2;
      const h = own + (hills(x, z) * 0.85 - own) * plain * 0.75;
      pixels[o * 4 + 3] = clamp(h * 0.93 + 0.07 * hash(o + 0.5));
      // near black counts as grey: its hue is noise
      kinds[o * 4] = Math.max(smooth(0.8, 0.96, grey), 1 - smooth(6, 26, most));
      const border = Math.min(x, z, cols - 1 - x, rows - 1 - z);
      kinds[o * 4 + 1] = smooth(-0.4, 1, (border + 0.5) / 5 + (hash(o * 1.7 + 9) - 0.6) * 0.9);
      const broken = hash(o * 2.3 + 4) > 0.86 ? 3 : 1;
      kinds[o * 4 + 2] = (hash(o * 3.1) - 0.5) * 0.3 * broken;
      kinds[o * 4 + 3] = (hash(o * 5.3) - 0.5) * 0.3 * broken;
    }
  }
  return { pixels, kinds };
}

export function middleOf(ix, iz, out) {
  out.x = JITTER * (hash(ix * 1.37 + iz * 91.3) - 0.5);
  out.z = JITTER * (hash(ix * 47.1 + iz * 2.93 + 5) - 0.5);
  return out;
}

/** The neighbours that can cut a column's outline. */
const AROUND = [];
for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if ((a || b) && Math.abs(a) + Math.abs(b) < 4) AROUND.push([a, b]);

export function createOutlines(cells) {
  const wide = cells * CORNERS;
  const table = new Float32Array(wide * cells * 4);
  const MOST = 24;
  // the outline being cut: corners, and the neighbour the edge from each to the next one faces
  let px = new Float64Array(MOST);
  let pz = new Float64Array(MOST);
  let pn = new Int16Array(MOST);
  let qx = new Float64Array(MOST);
  let qz = new Float64Array(MOST);
  let qn = new Int16Array(MOST);
  const me = { x: 0, z: 0 };
  const you = { x: 0, z: 0 };
  let row = 0;

  function cut(n, nx, nz, reach, code) {
    let m = 0;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const dp = px[k] * nx + pz[k] * nz - reach;
      const dq = px[j] * nx + pz[j] * nz - reach;
      if (dp <= 0) {
        qx[m] = px[k];
        qz[m] = pz[k];
        qn[m++] = pn[k];
      }
      if ((dp <= 0) !== (dq <= 0)) {
        const f = dp / (dp - dq);
        qx[m] = px[k] + (px[j] - px[k]) * f;
        qz[m] = pz[k] + (pz[j] - pz[k]) * f;
        qn[m++] = dp <= 0 ? code : pn[k];
      }
    }
    [px, qx] = [qx, px];
    [pz, qz] = [qz, pz];
    [pn, qn] = [qn, pn];
    return m;
  }

  const lengthOf = (k, n) => Math.hypot(px[(k + 1) % n] - px[k], pz[(k + 1) % n] - pz[k]);

  function outline(ix, iz) {
    middleOf(ix, iz, me);
    px[0] = -2; pz[0] = -2;
    px[1] = 2; pz[1] = -2;
    px[2] = 2; pz[2] = 2;
    px[3] = -2; pz[3] = 2;
    pn.fill(0, 0, 4);
    let n = 4;
    const gap = 0.02 + 0.022 * hash(iz * cells + ix + 0.37);
    for (let i = 0; i < AROUND.length; i++) {
      const [a, b] = AROUND[i];
      middleOf(ix + a, iz + b, you);
      const dx = a + you.x - me.x;
      const dz = b + you.z - me.z;
      const len = Math.hypot(dx, dz);
      n = cut(n, dx / len, dz / len, len / 2 - gap, (b + 2) * 5 + a + 2);
    }
    // a corner too many goes where its edge is the shortest; one too few comes in the middle of the longest
    while (n > CORNERS) {
      let least = 0;
      for (let k = 1; k < n; k++) if (lengthOf(k, n) < lengthOf(least, n)) least = k;
      for (let k = least; k < n - 1; k++) {
        px[k] = px[k + 1];
        pz[k] = pz[k + 1];
        pn[k] = pn[k + 1];
      }
      n--;
    }
    while (n < CORNERS) {
      let most = 0;
      for (let k = 1; k < n; k++) if (lengthOf(k, n) > lengthOf(most, n)) most = k;
      const j = (most + 1) % n;
      const mx = (px[most] + px[j]) / 2;
      const mz = (pz[most] + pz[j]) / 2;
      for (let k = n; k > most + 1; k--) {
        px[k] = px[k - 1];
        pz[k] = pz[k - 1];
        pn[k] = pn[k - 1];
      }
      px[most + 1] = mx;
      pz[most + 1] = mz;
      pn[most + 1] = pn[most];
      n++;
    }
    for (let k = 0; k < CORNERS; k++) {
      const o = (iz * wide + ix * CORNERS + k) * 4;
      table[o] = me.x + px[k];
      table[o + 1] = me.z + pz[k];
      table[o + 2] = pn[k];
      table[o + 3] = k === 0 ? me.x : k === 1 ? me.z : 0;
    }
  }

  return {
    cells,
    table,
    get done() { return row >= cells; },
    step(rows = cells) {
      for (let n = 0; n < rows && row < cells; n++, row++) for (let x = 0; x < cells; x++) outline(x, row);
      return row >= cells;
    },
  };
}

/**
 * When the field comes and goes. `step(dt, heard)`, `heard`: `ok` (the visit has it and nothing big runs), `ready` (made and
 * compiled), `live` (the music is heard and the Motion level moves), `calm`, `bpm`, `loud`, `part`, `tension`, `pending` (the
 * director hears a drop coming), `drop` (a drop's own event), `beat` and `bar` (a beat, a bar line, this step), `returned` (a
 * section heard before is back), `bars` (bars of the visit), `grid` (bars from the section's start), `long` (the picture's depth
 * against a square one's). `state`: `phase` (`off`, `rise`, `stand`, `run`, `leave`), `t` seconds since it began, `since`
 * seconds since the drop (negative before), `run` the flight's share, `leave` seconds since it began to go, `press` how flat
 * it lies, `relief`, `amp`, `glow` for the heights, `strength` of the drop, `done` once it is over.
 */
export function createStage() {
  const state = {
    phase: 'off', t: 0, since: -1, run: 0, runS: 8, leave: -9, press: 0, relief: 0, amp: 0, glow: 0.7, strength: 1, done: false,
    calm: false, bars: 0,
  };
  const C = COVER_LAND;
  let mean = 0;
  let hush = 0;
  let owed = -1;
  let warned = false;

  function off(done) {
    state.phase = 'off';
    state.t = 0;
    state.since = -1;
    state.run = 0;
    state.leave = -9;
    state.press = 0;
    state.done = done;
    state.bars = 0;
    hush = 0;
    owed = -1;
    warned = false;
  }

  function shoot(strength, heard) {
    state.phase = 'run';
    state.since = 0;
    state.run = 0;
    state.strength = strength;
    state.press = 0;
    state.runS = clamp((C.runBeats * 60) / Math.max(heard.bpm || 120, 40), C.runS[0], C.runS[1])
      * clamp(heard.long ?? 1, 0.65, 1) * (state.calm ? 1.5 : 1);
  }

  return {
    state,
    /** Over at once: the land is back in the next picture. */
    cut() { off(true); },
    /** A new visit. */
    reset() { off(false); },
    step(dt, heard) {
      const s = state;
      s.calm = heard.calm === true;
      const pace = s.calm ? 0.65 : 1;
      if (s.phase === 'off') {
        if (s.done || !heard.ok || !heard.ready || !heard.live || !heard.bar) return s;
        // a phrase line, or half a phrase on when something else held that one
        const n = heard.bars ?? 0;
        const line = n >= C.waitBars && (heard.grid ?? 0) % (n >= C.waitBars + 2 ? 4 : 8) === 0;
        // not into a drop's first bars: a phrase further on, a long one takes it
        const early = heard.part === 'newtrack' || (heard.part === 'drop' && !line);
        if (early || !(heard.part === 'build' || heard.returned || line)) return s;
        s.phase = 'rise';
        s.t = 0;
        s.bars = 0;
        mean = heard.loud;
        hush = 0;
        owed = -1;
        warned = heard.pending === true;
        return s;
      }
      s.t += dt * pace;
      if (s.phase === 'rise' || s.phase === 'stand') {
        if (s.t > 3) s.phase = 'stand';
        if (heard.bar) s.bars++;
        // a hush lays the field down; what comes back after it is the drop
        const low = heard.loud < mean * C.hush.under && mean > C.hush.from;
        if (low) hush += dt;
        else mean += (heard.loud - mean) * ease(dt, 0.4);
        const back = hush >= C.hush.afterS && heard.loud > mean * C.hush.back;
        if (!low && !back && hush > 0) hush = Math.max(0, hush - dt * 0.5);
        if (heard.pending && !warned && owed < 0) owed = 0;
        warned = heard.pending === true;
        if (owed >= 0) owed += dt;
        const down = low || owed >= 0;
        s.press += ((down ? 1 : 0) - s.press) * ease(dt, down ? 13 : 3);
        const beatS = 60 / Math.max(heard.bpm || 120, 40);
        const landed = heard.drop || back || (owed >= 0 && (heard.beat || owed > beatS));
        if (landed && s.t >= C.rise.least) shoot(1, heard);
        else if (heard.bar && s.t >= 3 && !low) {
          // no drop came: the phrase line takes its place, a little less
          const line = heard.part !== 'build' && s.bars >= C.standBars[0] && (heard.grid ?? s.bars) % 4 === 0;
          if (line || s.bars >= C.standBars[1]) shoot(0.82, heard);
        }
      } else {
        s.since += dt;
        s.run += dt / s.runS;
        if (s.phase === 'run' && s.run >= C.leaveAt) {
          s.phase = 'leave';
          s.leave = 0;
        }
        if (s.phase === 'leave') {
          s.leave += dt * pace;
          if (s.leave >= C.leaveS) {
            off(true);
            return s;
          }
        }
      }
      const tension = heard.tension ?? 0;
      if (s.since < 0) {
        const up = C.stand[0] + (C.stand[1] - C.stand[0]) * tension;
        s.relief = up * (1 - s.press) + C.flat * s.press;
        s.amp = (0.6 + 1.1 * tension) * (1 - s.press);
        s.glow = 0.62 + 0.2 * s.press;
      } else {
        s.relief = C.tall * s.strength * (s.calm ? 0.7 : 1);
        s.amp = 1.15 * (s.calm ? 0.5 : 1);
        s.glow = 0.9 + 0.55 * Math.exp(-s.since * 2.4) * s.strength;
      }
      return s;
    },
  };
}

/** The ring that brings the field up, in seconds since it left the middle, and its share of a column `r` from the middle (1 at
 * an edge): a spring to 1, and down again as the ring of the way back closes in. The shaders have the same sums. */
export const RISE_AT = 0.35;
export const LEAVE_SPREAD = 0.7;
export function upOf(front, leave, r, calm = false) {
  const a = Math.max(front - r * COVER_LAND.rise.spread, 0);
  const spring = 1 - Math.exp(-4.5 * a) * Math.cos((calm ? 1.5 : 8) * a);
  const b = Math.max(leave - (1 - r) * LEAVE_SPREAD, 0);
  return spring * (1 - smooth(0, 0.8, b));
}
/** How far the land under a place is gone: just ahead of the columns on the way down, just after them on the way back. */
export function goneOf(front, leave, r) {
  const a = front - r * COVER_LAND.rise.spread + 0.22;
  const b = leave - (1 - r) * LEAVE_SPREAD - 0.25;
  return smooth(0, 0.45, a) * (1 - smooth(0, 0.7, b));
}
/** The way back's shape (`goneOf`) over the place (dx, dz) from the field's middle: the land climbs again under its ragged edge. */
export const EDGE = Object.freeze([-7.5, 3]);
export const shoreOf = (field, dx, dz) => 1 - smooth(EDGE[0], EDGE[1], Math.max(Math.abs(dx) - field.halfX, Math.abs(dz) - field.halfZ));

/**
 * How tall every column stands. `lane` (a share per column, `cells` squared: cover-land-flight.js) carves the flight's way
 * through the picture after the drop, `wall` lifts the darkest ones beside it. `step(dt, now, s, music, eye, whole)`: `now` the
 * music's seconds, `s` a stage's state, `music` `{ left, right }` (240 bands a side, or null), `eye` `{ x, y, z }` the camera over
 * the field (cells across, units over the foot, cells away) or null; `whole`: no springs, the heights as they would settle.
 * `kick(x, z, amp)` starts a ring at a column, `spark(amp)` lights some.
 */
export function createHeights(field, dressed) {
  const { cells, cols, rows } = field;
  const C = COVER_LAND;
  const count = cells * cells;
  const table = new Float32Array(count * 4);
  const pos = new Float32Array(count);
  const vel = new Float32Array(count);
  const share = new Float32Array(count); // the picture's own
  const low = new Float32Array(count).fill(1); // the lane's
  const wall = new Float32Array(count);
  const whole = new Float32Array(count);
  const radius = new Float32Array(count);
  const band = new Uint8Array(count);
  const side = new Float32Array(count);
  const stiff = new Float32Array(count);
  const luck = new Float32Array(count);
  const swellX = new Float32Array(cells);
  const swellZ = new Float32Array(cells);
  const rings = Array.from({ length: C.rings }, () => ({ x: 0, z: 0, age: 99, amp: 0 }));
  let next = 0;
  let flash = 0;
  let turn = 0;
  for (let z = 0; z < rows; z++) {
    for (let x = 0; x < cols; x++) {
      const i = z * cells + x;
      share[i] = dressed.pixels[i * 4 + 3];
      whole[i] = dressed.kinds[i * 4 + 1];
      const dx = (x - (cols - 1) / 2) / (cols / 2);
      const dz = (z - (rows - 1) / 2) / (rows / 2);
      radius[i] = Math.hypot(dx, dz);
      side[i] = smooth(-0.3, 0.3, dx);
      // patches of the picture share a band of the spectrum, so a sound runs through neighbours: two waves of a turning field,
      // folded so no edge shows
      const v = 0.5 + 0.2 * Math.sin(x * 0.11 + 1.3 * Math.sin(z * 0.07)) + 0.2 * Math.sin(z * 0.13 - 1.1 * Math.sin(x * 0.06 + 2))
        + 0.14 * Math.sin((x + z) * 0.17);
      band[i] = clamp(Math.abs(((v * 1.6) % 1) * 2 - 1) * 200 + 8 * hash(i + 0.5), 0, 239);
      stiff[i] = 10.5 + 5 * hash(i * 1.9 + 3);
      luck[i] = hash(i * 7.3 + 1);
    }
  }

  return {
    table,
    /** The lane through the picture: `at(x, z)` the units a column is off the flight's line. */
    carve(at) {
      for (let z = 0; z < rows; z++) {
        for (let x = 0; x < cols; x++) {
          const i = z * cells + x;
          const d = at(x, z);
          low[i] = C.carve.low + (1 - C.carve.low) * smooth(C.carve.from, C.carve.to, d);
          wall[i] = C.carve.wall * smooth(C.carve.from, C.carve.to * 0.8, d) * (1 - smooth(C.carve.to * 1.4, C.carve.to * 3.4, d));
        }
      }
    },
    /** How tall the column (`x`, `z`) stands after a drop of strength 1, without the music. */
    standsAt(x, z) {
      if (x < 0 || z < 0 || x >= cols || z >= rows) return 0;
      const i = z * cells + x;
      return (Math.max(share[i], wall[i]) * low[i] * C.tall + 0.5) * (whole[i] * 0.85 + 0.15);
    },
    kick(x, z, amp) {
      const r = rings[next++ % rings.length];
      r.x = x;
      r.z = z;
      r.age = 0;
      r.amp = amp;
    },
    spark(amp) {
      flash = Math.max(flash, amp);
      turn++;
    },
    rest() {
      for (const r of rings) r.age = 99;
      flash = 0;
      turn = 0;
      next = 0;
      pos.fill(0);
      vel.fill(0);
    },
    step(dt, now, s, music, eye, settled = false) {
      const front = s.t - RISE_AT;
      flash *= Math.exp(-dt * 9);
      for (let k = 0; k < rings.length; k++) rings[k].age += dt;
      for (let k = 0; k < cells; k++) {
        swellX[k] = Math.sin(k * 0.19 + now * 1.1);
        swellZ[k] = Math.sin(k * 0.16 - now * 0.8) * 0.05;
      }
      const left = music?.left ?? null;
      const right = music?.right ?? null;
      const run = s.since >= 0;
      const lively = s.calm ? 0.5 : 1;
      // the springs in steps they are steady at
      const subs = settled ? 0 : Math.max(1, Math.min(6, Math.ceil(dt * 45)));
      const h = subs ? Math.min(dt, 0.13) / subs : 0;
      const damp = s.calm ? 1.9 : 0.8;
      for (let z = 0; z < rows; z++) {
        for (let x = 0; x < cols; x++) {
          const i = z * cells + x;
          const up = front < -0.01 ? 0 : upOf(front, s.leave, radius[i], s.calm);
          const o = i * 4;
          // the drop runs out from the middle: until it is there a column lies as the last beat left it
          let relief = s.relief;
          let tall = share[i];
          if (run) {
            const on = smooth(0, 0.08, s.since - radius[i] * 0.32);
            relief = C.flat + (s.relief - C.flat) * on;
            tall += (Math.max(tall, wall[i]) * low[i] - tall) * on;
          }
          let target = tall * relief * (1 + swellX[x] * swellZ[z]);
          if (left) {
            const j = band[i];
            const v = left[j] + (right[j] - left[j]) * side[i];
            target += v * v * (tall * 0.75 + 0.25 * low[i]) * s.amp * 6 * lively;
          }
          let light = 0;
          for (let k = 0; k < rings.length; k++) {
            const r = rings[k];
            if (r.age > 2.6) continue;
            const f = (Math.hypot(x - r.x, z - r.z) - r.age * C.ringSpeed) * 0.2;
            if (f > 2.4 || f < -2.4) continue;
            const g = Math.exp(-f * f - r.age * 1.7) * r.amp;
            target += g * 3.2 * lively * (0.35 + 0.65 * low[i]);
            light += g;
          }
          if (settled) {
            pos[i] = target;
            vel[i] = 0;
          } else {
            const w = stiff[i];
            for (let n = 0; n < subs; n++) {
              vel[i] += ((target - pos[i]) * w * w - vel[i] * w * damp) * h;
              pos[i] += vel[i] * h;
            }
          }
          let tip = (pos[i] + 0.5) * (whole[i] * 0.85 + 0.15) - (1 - whole[i]) * 1.2;
          if (eye) {
            // a column in the camera's way gives way before it
            const d = Math.hypot(x - eye.x, z - eye.z) * field.pitch;
            if (d < 9) {
              const most = eye.y - 1.7 + 7 * smooth(2.4, 9, d);
              if (tip > most) tip = most;
            }
          }
          table[o] = tip * up - (1 - up) * C.sunk * 0.8;
          table[o + 1] = light + (luck[i] > 0.965 && ((i + turn) & 3) === 0 ? flash : 0);
          table[o + 2] = up;
        }
      }
    },
  };
}

/** The made-up track: its tempo, the beat it rises on and the beat of its drop. */
const DEMO = Object.freeze({ bpm: 124, rise: 2, drop: 18, beats: 52 });
/** The seconds after which the made-up track begins again: the field's whole life, at Calm too, and a little land. */
export const DEMO_S = (DEMO.beats * 60) / DEMO.bpm;
const demoRnd = (k) => hash(k * 9.7 + 0.3);

/** What is heard at `t` seconds into the made-up track, `dt` after the step before, into `out` (`createDemo()`). */
export const createDemo = () => ({
  left: new Float32Array(240), right: new Float32Array(240), bpm: DEMO.bpm, beat: false, bar: false, kick: 0, hat: 0, loud: 0, part: 'break',
  tension: 0, drop: false, pending: false,
});
export function demoOf(t, dt, out) {
  const beat = (t * DEMO.bpm) / 60;
  const was = ((t - dt) * DEMO.bpm) / 60;
  const n = Math.floor(beat);
  const dropped = beat >= DEMO.drop;
  const hushed = !dropped && beat >= DEMO.drop - 1;
  out.beat = Math.floor(was) !== n;
  out.bar = out.beat && (n - DEMO.rise) % 4 === 0;
  out.part = dropped ? 'drop' : beat >= DEMO.rise ? 'build' : 'break';
  out.tension = dropped ? 0 : clamp((beat - DEMO.rise + 1) / (DEMO.drop - DEMO.rise));
  out.drop = out.beat && n === DEMO.drop;
  out.pending = false;
  const phase = beat - n;
  out.kick = out.beat && !hushed ? (dropped ? 1 : 0.6) : 0;
  out.hat = !hushed && Math.floor(was * 2) !== Math.floor(beat * 2) ? 0.7 : 0;
  out.loud = dropped ? 0.8 : hushed ? 0.05 : 0.35 + 0.3 * out.tension;
  const thump = Math.exp(-phase * 5) * (dropped ? 1 : 0.55);
  const note = Math.floor(beat * 2);
  const gain = hushed ? 0.08 : dropped ? 1 : 0.55 + 0.3 * out.tension;
  for (let i = 0; i < 240; i++) {
    const x = i / 239;
    const tone = Math.max(0, 1 - Math.abs(x - 0.2 - 0.5 * demoRnd(note + 9)) * 14) * 0.75;
    const v = Math.exp(-x * 9) * (0.25 + 0.75 * thump) + (0.2 + 0.25 * demoRnd(i * 0.31 + note)) * (1 - x * 0.6) * 0.75 + tone;
    out.left[i] = clamp(v * gain);
    out.right[i] = clamp((v * 0.92 + 0.05) * gain);
  }
  return out;
}
