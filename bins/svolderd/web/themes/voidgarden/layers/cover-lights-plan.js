/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lights become the cover: when, and where every light goes. Pure: no GPU, no DOM, no clock of its own, seeded hashes
// only. The lights climb the towers they leave, run together into a few arms that wind the same way about a middle, and
// settle there from the middle outward as the track's cover, which hangs in a ring of sparks. On the drop it is cut along its
// own shapes into panes of glass that fly past; every light of the picture leaves its pane, rises with the others into a
// veil over the skyline, left to right as it lay in the picture, and the veil falls as rain, one side first: each drop
// lights a window, and the topmost stay in the sky as stars.
//
//   LIGHTS, FLOW                  the numbers: the effect's, and the lights' ways (tsl/cover-lights.js reads both)
//   lightsWord(search)            the address's `coverlights:<on|off|seconds>`, or null
//   isLightsWord(word)
//   lightsVisit(seed, kind)       whether this visit is one that shows it
//   gridOf(aspect, side)          the lights across and down of a cover `aspect` wide
//   analyse(rgba, cols, rows)     the cover's colours as they will shine and its shapes: `{ color, tone, shard, depth, shards, gain }`
//   reliefOf(look)                four bytes a light for the glass: how deep in its shape, how high the picture stands there
//   quadsOf(positions, normals, q, e)   the wall quads of a tower form's geometry
//   windowOn(tower, forms, a, b, c, out)   a window of the facade of `tower`, as the city's shader lays them out
//   movesOf(look, seed)           how each shard flies: `{ cx, cy, vx, vy, vz, spin, own, leave, wide }`
//   STRIDE, seat(...)             the per-light table: where it lives, its place in the picture, how its shard flies
//   leadersOf(...)                the rows of the few bright lights that run ahead
//   land(...)                     the per-light rest places, written at the burst
//   lampsOf(look, moves, count)   the picture as a few lamps; `restLamps(...)` where each one's lights come to rest
//   lampsAt(lamps, state, pose, out)   those lamps at a moment: places and light, for what they shine on
//   createLights()                -> `{ step(input), cut(), state }`, the effect's clock
//   heldLights(s, out)            a still's state `s` seconds in

import { GLASS, joinShapes, depthOf } from './cover-glass-plan.js';
import { hashStr, mulberry } from '../rng.js';
import { clamp, near as nearTo, smooth as ease, sst as smooth } from '../num.js';
import { askedWords } from '../address.js';
import { linear } from '../palette.js';

export const LIGHTS = Object.freeze({
  share: 1 / 8, // of the visits with a city or stars
  kinds: Object.freeze(['ground', 'mirror', 'sky']), // worlds with an open sky
  side: 112, // lights along the cover's longer side (12544 for a square one)
  lite: 76, // a phone's
  dust: 1600, // sparks of the ring
  liteDust: 700,
  starsAbove: 0.25, // the mood's stars this strong count as stars (a visit without a city needs them)
  away: 26, // the picture's distance from the camera, units
  tall: 0.74, // of the screen's height it takes
  wide: 0.8, // of the screen's width at most
  gather: 3.1, // seconds until the picture stands
  fly: 1.9, // seconds one light takes to its seat
  spread: 1.15, // the lights leave over this long
  hangLeast: 1.2, // the picture is seen this long before anything may burst it
  hangMost: 7, // and no drop by then: it bursts on the next bar line
  end: 6.6, // seconds after the burst until the last light is out
  shards: 34,
  passing: 0.32, // of the shards fly past the camera
  leaders: 220, // bright lights that run ahead, each with a long curved trail
  liteLeaders: 80,
  lamps: 12, // the picture's light on the land, as this many lamps
  liteLamps: 8,
  dim: 0.66, // how much of the scene's light the picture takes while it hangs
  wait: 4, // bars of the scene that must be left for it to start
  phrase: 8, // bars: a song without a build gathers it on a phrase line and lets it burst half a phrase on
  settles: 6, // on the first such line after so many bars of the visit
  whole: 8, // and with this many of the scene left: half a phrase until the burst, as long for what follows it
});

/** The lights' ways. In: `arms` streams that wind `whirl` radians about the picture's middle, all the same way, entering
 * `mouth` half heights out. Out: a light leaves its pane, rises for `rise` seconds to the veil `lift` units over its window,
 * and the veil falls from `fall` seconds after the burst on, over `sweep` seconds from one side to the other, each drop
 * `drop` seconds long. A shard is thrown `kick` seconds ahead of its glide, which it eases into at the rate `eases`. */
export const FLOW = Object.freeze({
  arms: 6, whirl: 2.5, mouth: 1.95, turn: 0.34, rise: 1.5, lift: 11, tall: 3.2, fall: 2.35, sweep: 1.25, drop: 0.8, kick: 0.17, eases: 6.5,
});

export const STRIDE = 32;
const hash = (n, k) => {
  const x = Math.sin(n * 12.9898 + k * 78.233 + 4.1414) * 43758.5453;
  return x - Math.floor(x);
};

export const isLightsWord = (w) => w === 'coverlights:on' || w === 'coverlights:off' || /^coverlights:\d+(\.\d+)?$/.test(w);

export function lightsWord(search) {
  const w = askedWords(search).find(isLightsWord);
  return w ? w.slice(12) : null;
}

export const lightsVisit = (seed, kind) => LIGHTS.kinds.includes(kind)
  && mulberry(hashStr(`cover-lights:${seed}:${kind}`))() < LIGHTS.share;

export function gridOf(aspect, side = LIGHTS.side) {
  const a = clamp(Number.isFinite(aspect) && aspect > 0 ? aspect : 1, 0.5, 2);
  return a >= 1 ? [side, Math.round(side / a)] : [Math.round(side * a), side];
}

/** The cover (`rgba`, `cols` by `rows`) as lights: `color` linear triples, lifted when the cover is dark and held down when
 * it is white, `tone` as the cover has them; `shard` the number of the shape each light belongs to (one area each, following
 * the picture's own edges); `depth` how deep in its shape a light lies; `shards` `{ x, y, n, r, g, b }` (middles, in lights,
 * and mean colours); `gain` what the colours were scaled by. */
export function analyse(rgba, cols, rows, count = LIGHTS.shards) {
  const n = cols * rows;
  const color = new Float32Array(n * 3);
  const tone = new Float32Array(n * 3);
  const lumas = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) {
      tone[i * 3 + j] = rgba[i * 4 + j] / 255;
      color[i * 3 + j] = linear(rgba[i * 4 + j] / 255);
    }
    lumas[i] = 0.2126 * color[i * 3] + 0.7152 * color[i * 3 + 1] + 0.0722 * color[i * 3 + 2];
    mean += lumas[i];
  }
  mean /= n;
  const top = Float32Array.from(lumas).sort()[Math.floor(n * 0.97)];
  // a dark cover's brightest parts are raised to a light's; a white one is held where its shapes still show
  const lift = clamp(0.4 / Math.max(top, 0.02), 1, 5);
  const hold = clamp(0.4 / Math.max(mean * lift, 1e-3), 0.4, 1);
  const gain = lift * hold;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) color[i * 3 + j] = Math.min(1, color[i * 3 + j] * gain + 0.004);
  }

  // the shapes: clusters in place and colour, so their borders run along the picture's own edges
  const across = Math.max(1, Math.round(Math.sqrt((count * cols) / rows)));
  const down = Math.max(1, Math.round(count / across));
  const seeds = [];
  for (let gy = 0; gy < down; gy++) {
    for (let gx = 0; gx < across; gx++) {
      const k = seeds.length;
      const x = ((gx + 0.2 + 0.6 * hash(k, 1)) / across) * cols;
      const y = ((gy + 0.2 + 0.6 * hash(k, 2)) / down) * rows;
      const at = (Math.min(rows - 1, Math.floor(y)) * cols + Math.min(cols - 1, Math.floor(x))) * 3;
      seeds.push({ x, y, r: tone[at], g: tone[at + 1], b: tone[at + 2], n: 0 });
    }
  }
  const step = Math.sqrt(n / seeds.length);
  const shard = new Uint16Array(n);
  const sums = new Float64Array(seeds.length * 6);
  for (let round = 0; round < 5; round++) {
    sums.fill(0);
    for (let i = 0; i < n; i++) {
      const x = i % cols;
      const y = Math.floor(i / cols);
      let best = 0;
      let near = Infinity;
      for (let k = 0; k < seeds.length; k++) {
        const s = seeds[k];
        const dx = (x - s.x) / step;
        const dy = (y - s.y) / step;
        const d2 = dx * dx + dy * dy;
        if (d2 > near || d2 > 4) continue;
        const cr = tone[i * 3] - s.r;
        const cg = tone[i * 3 + 1] - s.g;
        const cb = tone[i * 3 + 2] - s.b;
        const d = d2 + 14 * (cr * cr + cg * cg + cb * cb);
        if (d < near) { near = d; best = k; }
      }
      shard[i] = best;
      const o = best * 6;
      sums[o] += x;
      sums[o + 1] += y;
      sums[o + 2] += tone[i * 3];
      sums[o + 3] += tone[i * 3 + 1];
      sums[o + 4] += tone[i * 3 + 2];
      sums[o + 5] += 1;
    }
    for (let k = 0; k < seeds.length; k++) {
      const o = k * 6;
      const m = sums[o + 5];
      const s = seeds[k];
      s.n = m;
      if (!m) continue;
      s.x = sums[o] / m;
      s.y = sums[o + 1] / m;
      s.r = sums[o + 2] / m;
      s.g = sums[o + 3] / m;
      s.b = sums[o + 4] / m;
    }
  }
  let joined = joinShapes(shard, cols, rows);
  for (let least = GLASS.least * 1.5; joined.count > GLASS.most && least < n / 8; least *= 1.5) joined = joinShapes(shard, cols, rows, least);
  const parts = Array.from({ length: joined.count }, () => ({ x: 0, y: 0, n: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < n; i++) {
    const s = parts[joined.label[i]];
    s.x += i % cols;
    s.y += Math.floor(i / cols);
    s.r += color[i * 3];
    s.g += color[i * 3 + 1];
    s.b += color[i * 3 + 2];
    s.n++;
  }
  for (const s of parts) for (const k of ['x', 'y', 'r', 'g', 'b']) s[k] /= s.n;
  return { cols, rows, color, tone, shard: joined.label, depth: depthOf(joined.label, cols, rows), shards: parts, gain };
}

/** Four bytes a light: how deep inside its shape it lies (0 at the cut), how high the picture stands there (its brightness,
 * softened over the neighbours), the same softened wider, and 255. Rows from the picture's foot, as a texture has them. */
export function reliefOf({ cols, rows, color, depth }) {
  const n = cols * rows;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) luma[i] = Math.sqrt(0.2126 * color[i * 3] + 0.7152 * color[i * 3 + 1] + 0.0722 * color[i * 3 + 2]);
  const blur = (src) => {
    const mid = new Float32Array(n);
    const out = new Float32Array(n);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        mid[i] = 0.5 * src[i] + 0.25 * (src[x > 0 ? i - 1 : i] + src[x < cols - 1 ? i + 1 : i]);
      }
    }
    for (let i = 0; i < n; i++) out[i] = 0.5 * mid[i] + 0.25 * (mid[i >= cols ? i - cols : i] + mid[i < n - cols ? i + cols : i]);
    return out;
  };
  const near = blur(blur(luma));
  let wide = near;
  for (let r = 0; r < 6; r++) wide = blur(wide);
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const o = (n - cols - i + 2 * (i % cols)) * 4;
    out[o] = Math.round(depth[i] * 255);
    out[o + 1] = Math.round(clamp(near[i]) * 255);
    out[o + 2] = Math.round(clamp(wide[i]) * 255);
    out[o + 3] = 255;
  }
  return out;
}

/** The wall quads of a form's unit geometry (tsl/city.js `formGeometry`): corners `a b c d` (bottom left, bottom right, top
 * right, top left), the outward normal, the footprint edge `ex, ez` and the area. Roofs are left out. */
export function quadsOf(positions, normals, q, e) {
  const out = [];
  const at = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const count = positions.length / 9;
  for (let t = 0; t < count;) {
    const i = t * 3;
    if (q[i * 3 + 1] < -0.5 || q[(i + 1) * 3 + 1] < -0.5) { t += 1; continue; }
    const a = at(i);
    const c = at(i + 1);
    const b = at(i + 2);
    const d = at(i + 4);
    const ex = e[i * 2];
    const ez = e[i * 2 + 1];
    const wide = Math.hypot(ex, ez);
    const high = c[1] - a[1];
    if (wide > 0.12 && high > 0.02) out.push({ a, b, c, d, nx: normals[i * 3], nz: normals[i * 3 + 2], ex, ez, area: wide * high });
    t += 2;
  }
  return out;
}

/** The city shader's window sizes by style: wide, high, and the margin of a pane across. */
const PANE = Object.freeze([[0.36, 0.5, 0.16], [0.5, 0.68, 0.16], [1.15, 0.56, 0.03]]);

/** A window of `tower` (`{ x, base, z, w, d, h, turn, form, style }`), `forms[tower.form]` its quads: the face by `a`, the
 * place on it by `b` and `c`, snapped to the facade's grid. `out`: `{ x, y, z, nx, nz, w, h }` (its middle, the face's
 * normal, the pane's size). */
export function windowOn(tower, forms, a, b, c, out = {}) {
  const quads = forms[tower.form];
  let total = 0;
  for (const s of quads) total += s.area;
  let pick = a * total;
  let quad = quads[0];
  for (const s of quads) {
    quad = s;
    pick -= s.area;
    if (pick <= 0) break;
  }
  const [cw, ch, margin] = PANE[tower.style] ?? PANE[0];
  const faceW = Math.hypot(quad.ex * tower.w, quad.ez * tower.d);
  const cols = Math.max(1, Math.floor(faceW / cw + 0.5));
  const rows = Math.max(3, Math.floor(tower.h / ch));
  const u = (Math.min(cols - 1, Math.floor(b * cols)) + 0.5) / cols;
  const y0 = quad.a[1];
  const y1 = quad.c[1];
  const v = y0 + (y1 - y0) * c;
  const vc = clamp((Math.floor(v * rows) + 0.49) / rows, y0, y1);
  const k = (vc - y0) / (y1 - y0);
  const px = [0, 0, 0];
  for (let j = 0; j < 3; j++) {
    const lo = quad.a[j] + (quad.b[j] - quad.a[j]) * u;
    const hi = quad.d[j] + (quad.c[j] - quad.d[j]) * u;
    px[j] = lo + (hi - lo) * k;
  }
  const cs = Math.cos(tower.turn);
  const sn = Math.sin(tower.turn);
  const lx = px[0] * tower.w;
  const lz = px[2] * tower.d;
  const mx = quad.nx / tower.w;
  const mz = quad.nz / tower.d;
  const len = Math.hypot(mx, mz) || 1;
  out.nx = (mx * cs + mz * sn) / len;
  out.nz = (-mx * sn + mz * cs) / len;
  out.x = tower.x + lx * cs + lz * sn + out.nx * 0.05;
  out.y = tower.base + vc * tower.h;
  out.z = tower.z - lx * sn + lz * cs + out.nz * 0.05;
  out.w = (faceW / cols) * (1 - 2 * margin);
  out.h = (tower.h / rows) * 0.58;
  return out;
}

const spot = {};
/** A window of the towers `list` whose face looks toward `cam`, into `spot`; null after a few tries. `at` (0..1): the part of
 * the list to look in, `span` how much of it; `free`: how many more each tower takes (none: any number). */
function seen(list, forms, n, k, cam, at = 0.5, span = 1, free = null) {
  for (let i = 0; i < 6; i++) {
    // past an end of the list it turns back, so no tower there takes all
    const u = clamp(1 - Math.abs(1 - Math.abs(at + (hash(n, k + i * 5) - 0.5) * span * (1 + i * 0.4))), 0, 0.9999);
    const which = Math.floor(u * list.length);
    if (free && free[which] <= 0) continue;
    const t = list[which];
    windowOn(t, forms, hash(n, k + i * 5 + 1), hash(n, k + i * 5 + 2), hash(n, k + i * 5 + 3), spot);
    spot.top = t.base + t.h;
    if (spot.nx * (cam.x - spot.x) + spot.nz * (cam.z - spot.z) > 0) {
      if (free) free[which]--;
      return spot;
    }
  }
  return null;
}

/** A direction of the sky ahead, into `out` at `o`: `a` radians to the right, `y` its height. */
function skyward(out, o, a, y) {
  const flat = Math.sqrt(1 - y * y);
  out[o] = Math.sin(a) * flat;
  out[o + 1] = y;
  out[o + 2] = -Math.cos(a) * flat;
}

/** How each shard of `look` flies, from `seed`: its middle (half heights), its speed across and up (half heights a second)
 * and toward the camera (units a second), its turn (radians a second), when its lights leave it (seconds). */
export function movesOf(look, seed = 0) {
  const { cols, rows, shards } = look;
  const rnd = mulberry(hashStr(`cover-lights-shards:${seed}`));
  const half = rows / 2;
  const wide = cols / rows;
  const long = Math.max(1, wide);
  return shards.map((s) => {
    const cx = (s.x + 0.5 - cols / 2) / half;
    const cy = (rows / 2 - s.y - 0.5) / half;
    const angle = Math.atan2(cy, cx) + (rnd() - 0.5) * 0.9;
    const passing = rnd() < LIGHTS.passing;
    const vz = passing ? 24 + rnd() * 14 : -4 + rnd() * 12;
    // a passing shard reaches the camera's plane beside it, never in its middle
    const reach = passing ? (0.5 + rnd() * 0.4) * long * vz / LIGHTS.away : 0.32 + rnd() * 0.6;
    const vx = Math.cos(angle) * reach - (passing ? cx * vz / LIGHTS.away : 0);
    const vy = Math.sin(angle) * reach - (passing ? cy * vz / LIGHTS.away : 0);
    const spin = (rnd() < 0.5 ? -1 : 1) * (0.55 + rnd() * 1.35);
    const own = rnd();
    const leave = passing ? (LIGHTS.away - 8) / vz - FLOW.kick : 0.7 + rnd() * 0.4;
    return { cx, cy, vx, vy, vz, spin, own, leave, wide, passing };
  });
}

/** The arm (0..`FLOW.arms` - 1) a place at the angle `a` round the picture's middle is fed by. */
export const armOf = (a) => ((Math.round((a * FLOW.arms) / (Math.PI * 2)) % FLOW.arms) + FLOW.arms) % FLOW.arms;

/** Writes the homes of lights into `data`: the arm a light belongs to comes from one side of the city, or from the sky. */
function homes(data, { cam, towers, forms }) {
  const near = towers.filter((t) => t.h > 1.5 && t.z < cam.z - 22 && t.z > cam.z - 120).sort((p, q) => q.z - p.z);
  const left = near.filter((t) => t.x < cam.x);
  const right = near.filter((t) => t.x >= cam.x);
  return (o, n, angle) => {
    const gate = (armOf(angle) * Math.PI * 2) / FLOW.arms - FLOW.whirl;
    const side = Math.cos(gate) < 0 ? left : right;
    const list = side.length > 3 ? side : near;
    const from = list.length > 0 && Math.sin(gate) < 0.75;
    const at = from ? seen(list, forms, n, 40, cam) : null;
    if (at) {
      data[o] = at.x;
      data[o + 1] = at.y;
      data[o + 2] = at.z;
      data[o + 3] = 1;
      data[o + 24] = Math.atan2(at.nx, at.nz);
      data[o + 26] = Math.max(0, at.top - at.y) + 1 + 2 * hash(n, 9);
      data[o + 28] = at.w;
      data[o + 29] = at.h;
    } else {
      skyward(data, o, Math.cos(gate) * 0.75 + (hash(n, 8) - 0.5) * 0.8, 0.12 + 0.5 * hash(n, 9) ** 1.4);
      data[o + 3] = 2;
      data[o + 28] = 0.2;
      data[o + 29] = 0.2;
    }
  };
}

/**
 * The table of the lights, written into `data` (`STRIDE` floats a light; returns how many): per light
 *   0..3   home: a window's place (or a direction of the sky), and which (1 window, 2 sky)
 *   4..7   its place in the picture (in half heights, x right and y up; a spark's: angle and distance), a number of its
 *          own, when it leaves (seconds)
 *   8..11  its colour, and 1 for a light of the picture, 0 for a spark of the ring, -1 for one that runs ahead
 *   12..15 rest: a window's place or a sky direction, and which (`land`)
 *   16..19 its shard: the middle (half heights), its speed toward the camera, its turn (radians a second)
 *   20..23 its shard's speed across and up (half heights a second), when it leaves the shard, the band it breathes with
 *          (0 bass, 1 the middle, 2 the highs)
 *   24..27 the way the home window looks and the rest window's (radians), how far to the home's roof, and its place in the
 *          falling veil (0 first, 1 last)
 *   28..31 the home pane's size and the rest pane's
 * `look`: `analyse`'s; `moves`: `movesOf`'s; `from`: `{ cam, towers, forms, dust }`.
 */
export function seat(data, look, moves, { cam, towers = [], forms = null, dust = LIGHTS.dust }) {
  const { cols, rows, color, shard, depth } = look;
  const half = rows / 2;
  const home = homes(data, { cam, towers, forms });
  let n = 0;
  // the ring's sparks first: the picture covers them
  for (let i = 0; i < dust; i++, n++) {
    const o = n * STRIDE;
    data.fill(0, o, o + STRIDE);
    const angle = (hash(n, 20) - 0.5) * Math.PI * 2;
    home(o, n, angle);
    // three bands, the outer ones thinner
    const lane = hash(n, 25);
    const r = (lane < 0.5 ? 1.24 : lane < 0.8 ? 1.42 : 1.62) + (hash(n, 21) - 0.5) * 0.13;
    const at = Math.floor(hash(n, 22) * cols * rows) * 3;
    data.set([angle, r * Math.max(1, (cols / rows) * 0.92), hash(n, 23), 0.35 + LIGHTS.spread * hash(n, 24)], o + 4);
    data.set([color[at], color[at + 1], color[at + 2], 0], o + 8);
  }
  for (let i = 0; i < cols * rows; i++, n++) {
    const o = n * STRIDE;
    data.fill(0, o, o + STRIDE);
    const qx = ((i % cols) + 0.5 - cols / 2) / half;
    const qy = (rows / 2 - Math.floor(i / cols) - 0.5) / half;
    home(o, n, Math.atan2(qy, qx));
    const m = moves[shard[i]];
    // the picture fills from its middle outward; the lights of one distance come strung along their arm
    const start = LIGHTS.spread * clamp(0.6 * (Math.hypot(qx, qy) / 1.42) + 0.4 * hash(n, 12));
    data.set([qx, qy, hash(n, 13), start], o + 4);
    data.set([color[i * 3], color[i * 3 + 1], color[i * 3 + 2], 1], o + 8);
    data.set([m.cx, m.cy, m.vz, m.spin], o + 16);
    // a shard empties from its cut inward
    const leave = m.leave + (m.passing ? 0.12 : 0.5) * (0.65 * depth[i] + 0.35 * hash(n, 14));
    const l = 0.2126 * color[i * 3] + 0.7152 * color[i * 3 + 1] + 0.0722 * color[i * 3 + 2];
    data.set([m.vx, m.vy, leave, l < 0.06 ? 0 : l < 0.22 ? 1 : 2], o + 20);
  }
  return n;
}

/** The rows of the `count` lights that run ahead, into `data`: they live and leave as the sparks do, a little earlier, and
 * go round the picture with them. */
export function leadersOf(data, look, { cam, towers = [], forms = null, count = LIGHTS.leaders }) {
  const { cols, rows, color } = look;
  const home = homes(data, { cam, towers, forms });
  for (let i = 0; i < count; i++) {
    const o = i * STRIDE;
    const n = 50000 + i;
    data.fill(0, o, o + STRIDE);
    const angle = (hash(n, 20) - 0.5) * Math.PI * 2;
    home(o, n, angle);
    // the brightest of a few picks
    let at = 0;
    for (let k = 0; k < 4; k++) {
      const p = Math.floor(hash(n, 30 + k) * cols * rows) * 3;
      if (color[p] + color[p + 1] + color[p + 2] > color[at] + color[at + 1] + color[at + 2]) at = p;
    }
    data.set([angle, (1.2 + 0.5 * hash(n, 21)) * Math.max(1, (cols / rows) * 0.92), hash(n, 23), LIGHTS.spread * 1.05 * hash(n, 24)], o + 4);
    data.set([color[at], color[at + 1], color[at + 2], -1], o + 8);
  }
  return count;
}

/** Where each of the `n` lights of `data` comes to rest, for a burst seen from `cam`: the picture is laid along the skyline,
 * left to right, and each light goes to a window of a tower well ahead there, which the flight does not reach before the
 * light is out. What finds no window falls on the ground or the water there (`ground(x, z)`: its height) and goes out in a
 * ripple; a few of the upper part become stars. The place's fourth number says which: 1 a window, 2 a star, 3 the ground. */
export function land(data, n, { cam, towers = [], forms = null, wide = 1, ground = () => 0 }) {
  const over = (t) => (t.x - cam.x) / Math.max(1, cam.z - t.z);
  const far = towers.filter((t) => t.h > 1.5 && t.z < cam.z - 34 && t.z > cam.z - 170 && Math.abs(over(t)) < 0.95).sort((p, q) => over(p) - over(q));
  const places = far.map(over);
  // a tower takes about as many as it shows windows; what finds none near its place looks further, then falls to the ground
  const free = far.map((t) => Math.round((t.h / 0.55) * ((t.w + t.d) / 0.42) * 0.7));
  /** The towers that stand at the part `x` (0..1) of the view, as a part of the list. */
  const standing = (x) => {
    const want = (x - 0.5) * 1.7;
    let a = 0;
    let b = places.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (places[m] < want) a = m + 1;
      else b = m;
    }
    return a / Math.max(1, places.length);
  };
  for (let i = 0; i < n; i++) {
    const o = i * STRIDE;
    if (data[o + 11] < 0.5) continue;
    const across = clamp((data[o + 4] / wide + 1) / 2);
    const high = data[o + 5];
    const star = hash(i, 31) < 0.03 + 0.14 * clamp((high - 0.2) / 0.8);
    const at = star || !far.length ? null : seen(far, forms, i, 60, cam, standing(clamp(across + (hash(i, 32) - 0.5) * 0.16)), 0.14, free)
      ?? seen(far, forms, i, 95, cam, 0.5, 1, free);
    if (at) {
      data[o + 12] = at.x;
      data[o + 13] = at.y;
      data[o + 14] = at.z;
      data[o + 15] = 1;
      data[o + 25] = Math.atan2(at.nx, at.nz);
      data[o + 27] = clamp(across + (hash(i, 34) - 0.5) * 0.1);
      data[o + 30] = at.w;
      data[o + 31] = at.h;
    } else if (!star) {
      const deep = 30 + 85 * hash(i, 36) ** 1.4;
      const x = cam.x + ((across - 0.5) * 1.9 + (hash(i, 37) - 0.5) * 0.3) * deep;
      const z = cam.z - deep;
      data[o + 12] = x;
      data[o + 13] = Math.max(0, ground(x, z)) + 0.06;
      data[o + 14] = z;
      data[o + 15] = 3;
      data[o + 25] = 0;
      data[o + 27] = clamp(across + (hash(i, 34) - 0.5) * 0.1);
      data[o + 30] = 0.2;
      data[o + 31] = 0.2;
    } else {
      skyward(data, o + 12, (across - 0.5) * 1.7 + (hash(i, 33) - 0.5) * 0.5, clamp(0.2 + 0.16 * high + 0.4 * hash(i, 35) ** 1.5, 0.06, 0.8));
      data[o + 15] = 2;
      data[o + 25] = 0;
      data[o + 27] = across;
      data[o + 30] = 0.2;
      data[o + 31] = 0.2;
    }
  }
}

/** The picture as `count` lamps: the shards that give the most light, each with the light of the lesser ones nearest to it.
 * A lamp: `{ x, y, wide, move, r, g, b, rest }` (its place in half heights, its colour times its share of the picture). */
export function lampsOf(look, moves, count = LIGHTS.lamps) {
  const all = look.cols * look.rows;
  const list = look.shards.map((s, k) => ({ k, s, power: (s.n / all) * Math.max(s.r, s.g, s.b) })).sort((a, b) => b.power - a.power);
  const lamps = list.slice(0, count).map(({ k, s }) => ({
    move: moves[k], x: moves[k].cx, y: moves[k].cy, share: s.n / all,
    r: (s.r * s.n) / all, g: (s.g * s.n) / all, b: (s.b * s.n) / all, rest: null,
  }));
  for (const { k, s } of list.slice(count)) {
    let near = lamps[0];
    for (const l of lamps) if (Math.hypot(l.x - moves[k].cx, l.y - moves[k].cy) < Math.hypot(near.x - moves[k].cx, near.y - moves[k].cy)) near = l;
    near.share += s.n / all;
    near.r += (s.r * s.n) / all;
    near.g += (s.g * s.n) / all;
    near.b += (s.b * s.n) / all;
  }
  // a mean of many colours is grey: what falls on the land keeps the picture's hues
  for (const l of lamps) {
    const grey = 0.3 * l.r + 0.6 * l.g + 0.1 * l.b;
    for (const c of ['r', 'g', 'b']) l[c] = Math.max(0, grey + (l[c] - grey) * 1.5);
  }
  return lamps;
}

/** Where the lights of each lamp come to rest, from the table `land` wrote: the middle of their windows and of the drops on the
 * ground. */
export function restLamps(lamps, data, n) {
  for (const l of lamps) l.rest = { x: 0, y: 0, z: 0, order: 0, n: 0 };
  for (let i = 0; i < n; i += 7) {
    const o = i * STRIDE;
    if (data[o + 11] < 0.5 || data[o + 15] === 2) continue;
    let near = lamps[0];
    let least = Infinity;
    for (const l of lamps) {
      const d = Math.hypot(l.x - data[o + 4], l.y - data[o + 5]);
      if (d < least) { least = d; near = l; }
    }
    const r = near.rest;
    r.x += data[o + 12];
    r.y += data[o + 13];
    r.z += data[o + 14];
    r.order += data[o + 27];
    r.n++;
  }
  for (const { rest: r } of lamps) if (r.n) for (const k of ['x', 'y', 'z', 'order']) r[k] /= r.n;
}

/** The way a burst shard has gone `s` seconds on, in its own speeds (the drop throws it, then it glides and tires), and how far
 * it has dropped (units). `kickedBy`: the seconds it has turned for. The shaders tell the same (tsl/cover-lights.js). */
export const kickedBy = (s) => s + FLOW.kick * (1 - Math.exp(-s * FLOW.eases));
export const flownBy = (s) => kickedBy(s) * (1 - 0.09 * s);
export const droppedBy = (s) => 1.3 * s * s;

/** The lamps at the moment `state`: for each, `out` gets its place in the world, how wide it is (units), and its light
 * (linear), eight floats. `pose`: `{ origin, right, up, out, half }`, plain three vectors. */
export function lampsAt(lamps, state, pose, out) {
  const { t, since } = state;
  const { origin: O, right: R, up: U, out: F, half } = pose;
  for (let i = 0; i < lamps.length; i++) {
    const l = lamps[i];
    const m = l.move;
    let x = l.x * half;
    let y = l.y * half;
    let z = 0;
    let k = 1;
    if (since < 0) {
      // it comes in along its arm, and shines as its lights arrive
      const r = Math.hypot(l.x, l.y);
      const start = LIGHTS.spread * (0.6 * (r / 1.42) + 0.2);
      const w = smooth(0.3, 1, (t - start) / LIGHTS.fly);
      const a = Math.atan2(l.y, l.x) - FLOW.whirl * (1 - w);
      const d = (FLOW.mouth + (r - FLOW.mouth) * w) * half;
      x = Math.cos(a) * d;
      y = Math.sin(a) * d;
      z = -7 * (1 - w);
      k = 0.25 + 0.75 * w;
      k *= smooth(0.15, 0.6, (t - start) / LIGHTS.fly);
    } else {
      const s = Math.min(since, m.leave + 0.6);
      x += m.vx * half * flownBy(s);
      y += m.vy * half * flownBy(s) - droppedBy(s);
      z = m.vz * flownBy(s);
      k = 1.15;
    }
    const o = i * 8;
    out[o] = O.x + R.x * x + U.x * y + F.x * z;
    out[o + 1] = O.y + R.y * x + U.y * y + F.y * z;
    out[o + 2] = O.z + R.z * x + U.z * y + F.z * z;
    let size = 0.5 * half * Math.sqrt(l.share);
    if (since >= 0) {
      const gone = smooth(0, 1, (since - m.leave - 0.2) / FLOW.rise);
      const { rest } = l;
      if (rest?.n) {
        const fell = clamp((since - FLOW.fall - FLOW.sweep * rest.order) / FLOW.drop);
        const high = rest.y + (FLOW.lift + l.y * FLOW.tall) * (1 - fell * fell);
        out[o] += (rest.x - out[o]) * gone;
        out[o + 1] += (high - out[o + 1]) * gone;
        out[o + 2] += (rest.z - out[o + 2]) * gone;
        size += (9 - size) * gone;
        k *= (1 + 0.6 * gone) * (1 - smooth(0.6, 2.2, (since - FLOW.fall - FLOW.sweep * rest.order) / FLOW.drop));
      } else k *= 1 - gone;
    }
    out[o + 3] = size;
    out[o + 4] = l.r * k;
    out[o + 5] = l.g * k;
    out[o + 6] = l.b * k;
    out[o + 7] = 0;
  }
  return out;
}

/**
 * The effect's clock, once a visit. `step({ dt, beat, part, pending, ok, hold, abort, grid, goes })`: `part` 'build' or 'drop' on
 * the step the music says so, `pending` the director's warned section, `ok` it may start now, `hold` nothing moves, `abort` what
 * is up must go, `grid` the bar in the song's phrases (null: not known), `goes` the song just goes on, so a phrase line may begin
 * it. `state`: `{ phase: 'idle' | 'gather' | 'hang' | 'burst' | 'done', t (seconds since it began), since
 * (seconds since the burst, -1 before), soft (it went without a drop: the picture drifts apart), draw (0..1 as the drop
 * nears) }`.
 */
export function createLights() {
  const state = { phase: 'idle', t: 0, since: -1, soft: false, draw: 0 };
  let bar = null;
  let dropped = false;
  let phrased = false; // a phrase line began it: half a phrase on it bursts
  const burst = (soft) => {
    state.phase = 'burst';
    state.since = 0;
    state.soft = soft;
  };
  return {
    state,
    cut() {
      state.phase = 'idle';
      state.t = 0;
      state.since = -1;
      state.soft = false;
      state.draw = 0;
      dropped = false;
    },
    step({
      dt = 0, beat = 0, part = null, pending = null, ok = true, hold = false, abort = false, grid = null, goes = false,
    }) {
      const b = Math.floor(beat / 4);
      const down = bar !== null && b !== bar;
      bar = b;
      if (hold) return state;
      const up = state.phase === 'gather' || state.phase === 'hang';
      if (abort && up) burst(true);
      else if (state.phase === 'idle') {
        const line = down && goes && grid !== null && grid % LIGHTS.phrase === 0;
        if (ok && (part === 'build' || pending === 'drop' || line) && part !== 'drop') {
          state.phase = 'gather';
          state.t = 0;
          phrased = line;
        }
        return state;
      } else if (state.phase === 'done') return state;
      state.t += dt;
      if (state.since >= 0) {
        state.since += dt;
        if (state.since >= LIGHTS.end) state.phase = 'done';
        return state;
      }
      // a drop that comes early is kept until the picture has been seen
      dropped ||= part === 'drop';
      if (state.t >= LIGHTS.gather) state.phase = 'hang';
      const toward = pending === 'drop' || dropped ? 1 : 0;
      state.draw += (toward - state.draw) * nearTo(dt, 2.5);
      const hung = state.t - LIGHTS.gather;
      if (dropped && (part === 'drop' ? hung >= -0.5 : hung >= LIGHTS.hangLeast && down)) burst(false);
      else if (part === 'break' && state.phase === 'hang') burst(true);
      else if (down && hung >= (phrased && toward === 0 && grid % (LIGHTS.phrase / 2) === 0 ? LIGHTS.hangLeast : LIGHTS.hangMost)) burst(false);
      return state;
    },
  };
}

/** When a still's drop comes, seconds. */
export const HELD_DROP = 6;

/** The state `s` seconds into the effect with its drop at `HELD_DROP`. */
export function heldLights(s, out = {}) {
  out.phase = s >= HELD_DROP ? (s >= HELD_DROP + LIGHTS.end ? 'done' : 'burst') : s >= LIGHTS.gather ? 'hang' : 'gather';
  out.t = s;
  out.since = s >= HELD_DROP ? s - HELD_DROP : -1;
  out.soft = false;
  out.draw = s >= HELD_DROP - 1.5 ? clamp((s - HELD_DROP + 1.5) / 1.5) : 0;
  return out;
}

/** The scene's own light under the effect: down while the picture gathers and hangs, back after the burst, never past 1. */
export function dimOf(state) {
  if (state.phase === 'idle' || state.phase === 'done') return 1;
  const down = LIGHTS.dim * ease((Math.min(state.t, state.t - Math.max(state.since, 0)) - 0.4) / (LIGHTS.gather - 0.4));
  return 1 - down * (state.since < 0 ? 1 : 1 - ease((state.since - 0.25) / 1.5));
}
