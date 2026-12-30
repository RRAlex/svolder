/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the clouds (./clouds.js) are drawn from: pure numbers, no three, no clock. The clouds have four builds (`FORMS`):
//   peaks    a sea of cloud with black mountain tops standing out of it
//   towers   thunderheads that stand up out of it on both sides, the flight in the canyons between them
//   torn     the sea is torn open along the flight, and a lit land lies far below
//   whirl    one mountain, and the whole sea winds round it in arms and climbs it
//
//   pairOf(names)         the numbers of a visit's two builds
//   proportions(mood, r)  the numbers a build is drawn from, each with what in the music sets it (`TABLE`)
//   weights(P, k, to)     how much of each form there is on the way `k` (0 to 1) from the first to the second
//   sea(P, W, t, x, z)    the cloud's height; `rock(P, d, z)` the peaks'; `towersOf(P, n)` the towers of the cell `n`
//   middle(P, s)          where the one mountain stands: it keeps its distance, the flight circles it; `turnOf(P, z)` how far round it is

import { folds, held, K } from './clouds-play.js';
import { hash2, noise } from './noise.js';
import { sst } from '../num.js';
import { sized } from './forms.js';

export const [PEAKS, TOWERS, TORN, WHIRL] = [0, 1, 2, 3];

/** Every number a listener's ear sets, and what it hears: `[from, to, measure]` (0 to 1 of the song's mood). */
export const TABLE = Object.freeze({
  swell: [0.75, 1.3, 'bass'], // heavy: the cloud heaps higher
  wide: [27, 46, 'bass'], // heavy: fatter towers, broader peaks
  tall: [0.8, 1.35, 'bright'], // bright: they reach higher
  many: [0.42, 0.53, 'dense'], // busy drums: more peaks (the noise they rise from)
  sharp: [1.6, 2.1, 'bright'], // bright: keener ridges
  snow: [0.35, 1, 'bright'],
  open: [0.66, 0.4, 'loud'], // quiet: more of the land shows
  arms: [2, 4, 'tempo'], // fast: more arms
  close: [30, 23, 'loud'], // loud: the walls stand nearer
});
/** The builds, and the music each is for (./forms.js). */
export const FORMS = Object.freeze({
  peaks: { by: { bright: 1, bass: 0.2 } }, // bright and hard-edged, thin in the bass
  towers: { by: { bass: 1, loud: 1 } }, // thunder: heavy and loud
  torn: { by: { loud: 0, dense: 0.1, minor: 0.1 } }, // quiet, open, major
  whirl: { by: { tempo: 1, dense: 1 } }, // fast, and drums that go round
});

export const CLEAR = 27;
/** The way from one pair of towers to the next. */
export const CELL = 74;
export const ROWS = 2;
/** The mountain: how far off it stands and at what bearing, its foot's radius and its height over the cloud. */
export const FAR = 205;
export const BEAR = 0.38;
export const FOOT = 88;
/** The canopy of cloud the arms go over into, wound round the summit: from how far out to how near, and how high it hangs there. */
export const CANOPY = Object.freeze({ from: 150, to: 20, low: 38, high: 80 });

const { abs, sin, cos, sqrt, floor, round, min, max } = Math;

const ORDER = Object.keys(FORMS);
export const pairOf = (names) => names.map((name) => ORDER.indexOf(name));

export function proportions(mood, r) {
  const P = sized(TABLE, mood, r, {}, { loose: 0.16, wild: true });
  P.arms = round(P.arms);
  P.side = r() < 0.5 ? -1 : 1;
  return P;
}
export function weights(P, k, to = {}) {
  const part = (f) => (P.pair[0] === f ? 1 - k : 0) + (P.pair[1] === f ? k : 0);
  to.peaks = part(PEAKS);
  to.towers = part(TOWERS);
  to.torn = part(TORN);
  to.whirl = part(WHIRL);
  return to;
}

// ------------------------------------------------------------------ the cloud
const bill = (x, y) => abs(2 * noise(x, y) - 1);
/** How high the sea stands: heaps of three sizes, `swell` high, lower between towers and over a torn one. */
export const heapsOf = (P, W) => P.swell * (1 - 0.35 * W.towers - 0.25 * W.torn - 0.42 * W.whirl) * (P.play ? P.play.pose[K.swell] * (1 + 0.45 * P.play.bass) : 1);
/** The height the second build lacks when the music has changed only a little: `[the peaks, the towers' share, a torn sea's opening, the mountain]`. */
export function lacking(P, s, to = [0, 0, 0, 0]) {
  const no = held(s.form ?? 0, s.far ?? 1);
  for (let i = 0; i < 4; i++) to[i] = P.pair[1] === i ? no * LACKS[i] : 0;
  return to;
}
const LACKS = Object.freeze([30, 0.45, 0.12, 34]);
export function middle(P, s) {
  return [P.line(s.z) + P.side * sin(BEAR) * FAR, s.z - cos(BEAR) * FAR];
}
export const turnOf = (P, z) => (P.side * z * sin(BEAR + 0.6)) / FAR;
/** The arms that wind in round the mountain, 0 between two to 1 on a crest, and what they add to the sea at the distance `r` and the turn `a`. */
export const TIGHT = 7;
export const armAt = (P, r, a) => 0.5 + 0.5 * sin(P.arms * a - P.side * TIGHT * Math.log(max(r, 12) / 150));
export const armsAt = (P, r, a) => armAt(P, r, a) ** 2 * (6 + 5 * sst(130, 90, r) + 8 * sst(190, 260, r)) * sst(420, 280, r) * sst(18, 55, r) + 7 * sst(110, 40, r) - 4;
export function sea(P, W, s, x, z) {
  const t = s.t;
  let h = 9 * bill(x * 0.021 + P.off + t * 0.012, z * 0.021) + 5.5 * bill(x * 0.058 + P.off, z * 0.058 + t * 0.02) ** 0.7 + 3 * bill(x * 0.17 + P.off, z * 0.17 - t * 0.03) ** 0.7;
  h = h * heapsOf(P, W) - 2.9;
  if (W.whirl > 0) {
    const [cx, cz] = middle(P, s);
    h += W.whirl * armsAt(P, Math.hypot(x - cx, z - cz), Math.atan2(z - cz, x - cx) + turnOf(P, s.z));
  }
  if (P.play) h += folds(P.play, x - P.line(z), z, bill(x * 0.018 + P.off + 20, z * 0.018));
  return h;
}

// ------------------------------------------------------------------ the peaks
export const OCT = 6;
/** The rock at (`d` across from the flight line, z): deep under the cloud but for the peaks, none within `CLEAR`. */
export function rock(P, d, z) {
  const mask = sst(1 - P.many - 0.05, 1.28 - P.many, noise(d * 0.0125 + P.off, z * 0.0125 + 31)) * sst(CLEAR, CLEAR + 26, abs(d));
  if (mask <= 0) return -14;
  return -14 + mask * (22 + 88 * P.tall * ridges(d * 0.021 + P.off, z * 0.021, P.sharp));
}

/** Ridges of rock at a place, 0 to about 1. */
export function ridges(x, y, sharp) {
  let sum = 0;
  let amp = 0.5;
  let w = 1;
  for (let i = 0; i < OCT; i++) {
    let r = 1 - abs(2 * noise(x, y) - 1);
    r *= r * w;
    w = min(1, max(0, r * sharp));
    sum += r * amp;
    amp *= 0.5;
    [x, y] = [(x * 0.8 - y * 0.6) * 2.07 + 13.1, (x * 0.6 + y * 0.8) * 2.07 + 7.7];
  }
  return sum;
}
/** Where in the noise the one mountain stands: on a crest that others run into, so its top is one, broken, with spurs. */
export function crest(P) {
  let best = [0, 0];
  let most = -1;
  for (let i = 0; i < 90; i++) {
    const [x, y] = [P.off + 300 + (i % 10) * 0.37, 77 + floor(i / 10) * 0.41];
    let round = 0;
    for (let k = 0; k < 6; k++) round += ridges(x + 0.5 * cos(k), y + 0.5 * sin(k), P.sharp);
    const score = ridges(x, y, P.sharp) - 0.05 * round;
    if (score > most) { most = score; best = [x, y]; }
  }
  return best;
}

// ------------------------------------------------------------------ the towers
/** The towers of the cell `n`, two on each side: `{ d, z, wide, high, shape, turn, near }`; `d` from the flight line to their middles. */
export function towersOf(P, n) {
  const out = [];
  for (const s of [-1, 1]) {
    for (let row = 0; row < ROWS; row++) {
      const h = (k) => hash2(n * 11 + k * 101 + row * 7, P.off + (s > 0 ? 500 : 900) + k);
      const far = row > 0;
      const small = h(6) < 0.2; // one in five is a young one: a gap in the wall
      const wide = (far ? 1.5 : 1) * (small ? 0.5 : 1) * P.wide * (0.72 + 0.5 * h(1));
      out.push({
        d: s * (far ? 150 + 70 * h(2) : P.close + wide * 1.22 + 15 * h(2) * h(2)),
        z: (n + 0.5 * (s > 0 ? 1 : 0) + 0.34 * (h(3) - 0.5)) * CELL,
        wide,
        high: (far ? 1.25 : 1) * P.tall * (0.72 + 0.62 * h(4)),
        shape: far && h(5) < 0.45 ? 2 : h(5) < 0.7 ? 0 : 1, // (the flat tops only far off: their undersides are thin)
        turn: h(7) * 0.9 - 0.45,
        n: n * 4 + (s > 0 ? 2 : 0) + row,
      });
    }
  }
  return out;
}
/** Whether a tower stands at a place (as wide as it gets, whatever the height). */
export function inTower(P, x, z, room = 0) {
  const d = x - P.line(z);
  if (abs(d) < P.close - 3) return false;
  const c = floor(z / CELL);
  for (let n = c - 1; n <= c + 1; n++) for (const t of towersOf(P, n)) if (sqrt((d - t.d) ** 2 + (z - t.z) ** 2) < t.wide * 1.2 + room) return true;
  return false;
}
