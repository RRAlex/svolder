/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the glass body dances. The drum hits the page hears (proto/score.js) are steps: a kick bows a body, wrings it a quarter turn, slams its
// strips together; the snare is answered by another body, or parts the strips. Between the hits a pose holds. Every number of the pose runs on
// a spring, so what is heavy swings past and settles, and the head of a body follows its foot. Before a hit that is expected a body draws back.
// Pure: a function of what it was stepped with.
//
//   FIGURES                    the dances by name: the music that brings each (`by`, ./slab-plan.js `fit`), the forms that can do it (`of`), and
//                              `go(d, b, n, g)`, which writes the goals of body `b` of `n`
//   LOOKS                      the ways the spectrum is drawn in the glass, by name: the shares `[bars, middle, rising, line, lamps]`
//   createDance(seed)          the dance: the pose's numbers `x` (slab-shape.js `POSE`), what the shape reads, and the hits' light
//   danceBar(d, form, music)   a bar begins: after 4 of them in a groove, 2 in a drop, another figure and another look
//   danceDrop(d, form, music)  the drop hits: the strips fly apart and are slammed together on its fourth beat
//   danceStep(d, dt, form, music, amp, light)   `amp` how far it moves (1 at Full, 0 still), `light` whether hits flash
//   heatAt(d, form, j, v, out) the light of the hits on strip `j` at the height `v`: the kick's climbs from the foot, the snare's opens from the
//                              middle, a hat is one strip
// `music` is the score, or null where there is none.

import { hashStr, mulberry } from '../../rng.js';
import {
  AT, CAST, COLS, LAGS, LATE, MOST, N, POSE, bodyOf, onLine,
} from './slab-shape.js';
import { fit, takeBest } from './slab-plan.js';
import { clamp, ease, near, springOver } from '../../num.js';

const { turn, twist, lean, side, bend, arch, fold, louvre, gap, hop, tall, wide, sky, tumble, fan, swell } = AT;
const PI = Math.PI;

/** The springs: swings a second, and how soon they settle (1 is without a swing past). */
const SPRING = Object.freeze({
  turn: [2.3, 0.5], twist: [2.2, 0.34], lean: [2.8, 0.45], side: [2.5, 0.42], bend: [2.3, 0.36], arch: [2.3, 0.38], fold: [2.6, 0.46], louvre: [2.8, 0.6],
  gap: [3.2, 0.55], hop: [3, 0.5], tall: [3.1, 0.36], wide: [2.6, 0.5], sky: [1.6, 0.9], tumble: [1.7, 0.6], fan: [2.4, 0.42], swell: [2.6, 0.32],
});
/** How fast the lag of one fifth of a body's height is made up (a second). */
const FOLLOW = 26;
/** Bars a figure is danced, in a groove and in a drop. */
export const BARS_OF = Object.freeze({ drop: 2, groove: 4, build: 4, break: 4, quiet: 4 });
/** The least seconds between two steps: a roll of kicks is one. */
const APART = 0.2;
/** The beats a drop's flight takes, and its reach (canonical units). */
export const FLIGHT = 3;
const OUT_S = 0.09;
const REACH = 0.85;

export const LOOKS = Object.freeze({
  bars: { by: { loud: 0.7, bass: 0.6 }, w: [1, 0, 0, 0, 0] },
  middle: { by: { bass: 0.9, hum: 0.7 }, w: [0, 1, 0, 0, 0] },
  rising: { by: { tune: 0.7, dense: 0.8 }, w: [0, 0, 1, 0, 0] },
  line: { by: { tune: 0.9, dense: 0.2, hum: 0.6 }, w: [0, 0, 0, 1, 0] },
  lamps: { by: { dense: 0.7, tempo: 0.7, bright: 0.6 }, w: [1, 0, 0, 0, 1] },
  echo: { by: { bright: 0.8, tempo: 0.8, loud: 0.8 }, w: [0, 1, 0, 0, 1] },
});

/** Whether the kick counted last is body `b`'s, of `n`; and the way it sends it. */
const mine = (d, b, n) => n === 1 || d.k % n === b;
const way = (d, b) => ((d.k + b) & 1 ? 1 : -1);

export const FIGURES = Object.freeze({
  // from side to side, a step a kick, drawn back before each
  bow: {
    by: { bass: 0.8, tempo: 0.5, dense: 0.3 }, of: ['pane', 'strip', 'shards', 'pair', 'row', 'tower', 'circle'],
    go(d, b, n, g) {
      const s = way(d, b) * (n === 1 || mine(d, b, n) || n === 2 ? 1 : 0.35);
      const back = 1 - 1.5 * d.wind;
      d.goal[g + side] = 0.2 * s * back;
      d.goal[g + bend] = 0.95 * s * back;
      d.goal[g + turn] += 0.35 * s;
      d.goal[g + arch] = d.parted ? -0.5 : 0.1;
    },
  },
  // a quarter turn a kick; the head comes after the foot
  wring: {
    by: { tempo: 0.6, dense: 0.6, loud: 0.6 }, of: ['pane', 'shards', 'pair', 'row', 'circle', 'tower'],
    go(d, b, n, g) {
      const s = b & 1 ? -1 : 1;
      d.goal[g + turn] += s * (PI / 4 + (d.k - d.k0) * (PI / 2) - 0.4 * d.wind);
      d.goal[g + twist] = s * (d.parted ? 1.5 : 0.35);
      d.goal[g + swell] = -0.12;
    },
  },
  // folded like a screen on one kick, thrown open on the next
  fold: {
    by: { bass: 0.6, dense: 0.35, minor: 0.7 }, of: ['pane', 'strip', 'ribbon', 'pair', 'row'],
    go(d, b, n, g) {
      const shut = (d.k + b) & 1;
      d.goal[g + fold] = shut ? 1.22 : 0.16 + 0.3 * d.wind;
      d.goal[g + tall] *= shut ? 1.16 : 0.94;
      d.goal[g + turn] += shut ? 0.5 : -0.15;
      d.goal[g + arch] = shut ? -0.2 : 0.15;
    },
  },
  // the snare parts the strips, the kick slams them together
  split: {
    by: { dense: 0.6, bright: 0.7, loud: 0.7 }, of: ['pane', 'ribbon', 'pair', 'row', 'ground', 'tower', 'ring', 'strip'],
    go(d, b, n, g) {
      const apart = d.parted ? 1 : 0;
      d.goal[g + gap] = apart * (n === 1 ? 1.15 : 0.7) * (1 - 0.3 * d.wind);
      d.goal[g + louvre] += apart * 0.75 * (b & 1 ? -1 : 1);
      d.goal[g + fan] = apart * 0.42;
      d.goal[g + turn] += 0.3 * way(d, b) * (1 - apart);
    },
  },
  // one strip after another turns over, from one edge to the other
  blinds: {
    by: { bright: 0.7, dense: 0.7, tempo: 0.6 }, of: ['pane', 'strip', 'ribbon', 'ring', 'ground', 'row', 'tower', 'helix'],
    go(d, b, n, g) {
      d.goal[g + louvre] += PI * (d.s - d.s0) + 0.25 * d.wind;
      d.goal[g + turn] += 0.22 * way(d, b);
      d.goal[g + bend] = 0.25 * way(d, b);
    },
  },
  // turned over once a bar, one body after the other, landing on the beat
  flip: {
    by: { bass: 0.7, loud: 0.8, tempo: 0.35 }, of: ['pane', 'shards', 'pair', 'row', 'circle'],
    go(d, b, n, g) {
      const beats = d.beats - d.beats0;
      const turns = Math.floor((beats + 0.55 - ((b * (n > 4 ? 2 : 1)) % 4)) / 4) + 1;
      d.goal[g + tumble] += PI * Math.max(0, turns);
      d.goal[g + turn] += 0.4 * (b & 1 ? -1 : 1);
      d.goal[g + bend] = 0.4 * way(d, b);
    },
  },
  // a wave of glass and light runs up it from every kick, and across it from the snare
  run: {
    by: { bass: 0.7, hum: 0.6, tune: 0.6 }, of: ['strip', 'ribbon', 'pane', 'tower', 'helix', 'ground', 'ring'], waves: 1,
    go(d, b, n, g) {
      d.goal[g + turn] += 0.55 * way(d, b) * (n === 1 ? 0.6 : 1);
      d.goal[g + side] = -0.08 * way(d, b);
    },
  },
  // off the ground on its kick, down with weight, and turned on in the air
  jump: {
    by: { tempo: 0.7, bass: 0.5, bright: 0.6 }, of: ['shards', 'pair', 'row', 'circle', 'pane', 'strip'],
    go(d, b, n, g) {
      const up = mine(d, b, n) && d.kAge < 0.2 ? 1 : 0;
      d.goal[g + hop] = 0.34 * up - 0.06 * d.wind;
      d.goal[g + tall] *= 1 + 0.12 * up - 0.14 * d.wind;
      d.goal[g + turn] += (PI / 4) * (b & 1 ? -1 : 1) * Math.floor((d.k - d.k0 + (n - 1 - b)) / n);
      d.goal[g + side] = 0.1 * way(d, b);
    },
  },
  // like the keys of a piano: the kick's body stands up tall, the snare's too, the others duck
  keys: {
    by: { dense: 0.8, tune: 0.5, loud: 0.7 }, of: ['shards', 'row', 'circle', 'pair'],
    go(d, b, n, g) {
      const up = mine(d, b, n) || (d.parted && (d.k + (n >> 1)) % n === b);
      d.goal[g + tall] *= up ? 1.3 : 0.6;
      d.goal[g + wide] *= up ? 0.95 : 1.15;
      d.goal[g + arch] = up ? -0.12 : 0.22;
      d.goal[g + turn] += up ? 0.5 : 0;
    },
  },
  // every strip as high as its own part of the sound
  skyline: {
    by: { dense: 0.7, bass: 0.6, loud: 0.6 }, of: ['ground', 'pane', 'strip', 'ribbon', 'ring', 'tower', 'helix'],
    go(d, b, n, g) {
      d.goal[g + sky] = 1;
      d.goal[g + gap] = 0.18;
      d.goal[g + turn] += 0.45 * way(d, b);
      d.goal[g + bend] = 0.2 * way(d, b);
    },
  },
  // turned on by every kick, wrung and let go by the snare
  spin: {
    by: { tempo: 0.7, loud: 0.8, hum: 0.5 }, of: ['ring', 'helix', 'tower', 'circle'], orbits: 1,
    go(d, b, n, g) {
      d.goal[g + turn] += (d.k - d.k0) * (PI / 4) - 0.25 * d.wind;
      d.goal[g + twist] = d.parted ? 1.9 : -0.5;
      d.goal[g + swell] = d.parted ? -0.2 : 0.12;
    },
  },
  // opens like a flower on the kick and shuts
  bloom: {
    by: { tune: 0.7, loud: 0.7, bass: 0.7 }, of: ['ring', 'circle', 'tower', 'helix', 'pair'], orbits: 1,
    go(d, b, n, g) {
      const open = d.k & 1;
      d.goal[g + (n === 1 ? bend : arch)] = open ? (n === 1 ? 0.95 : -0.75) : 0.28 - 0.3 * d.wind;
      d.goal[g + swell] = open ? 0.35 : -0.15;
      d.goal[g + wide] *= open ? 1.2 : 0.86;
      d.goal[g + gap] = open ? 0.35 : 0;
      d.goal[g + turn] += (d.k - d.k0) * (PI / 8);
      d.goal[g + louvre] += d.parted ? 0.7 : 0.1;
    },
  },
});
const NAMES = Object.keys(FIGURES);

export function createDance(seed = 0) {
  const random = mulberry(hashStr(`slab-dance:${seed}`));
  const d = {
    x: new Float32Array(N * MOST), v: new Float32Array(N * MOST), goal: new Float32Array(N * MOST), home: new Float32Array(3 * MOST), lag: new Float32Array(LATE.length * MOST * LAGS),
    louvre: new Float32Array(COLS), level: new Float32Array(COLS), away: new Float32Array(COLS * 3), spin: new Float32Array(COLS),
    kickOf: new Float32Array(MOST), kickAge: new Float32Array(MOST), hat: new Float32Array(COLS), lot: new Float32Array(NAMES.length + 8),
    crawl: random(), push: 0, cross: 0, crossAt: 9, run: 0, runAt: 9, orbit: random() * PI, orbitTo: 0, scatter: 0, flight: -1, bps: 2,
    k: 0, s: 0, h: 0, kAge: 9, sAge: 9, sAmp: 0, wind: 0, parted: false, beats: 0, k0: 0, s0: 0, beats0: 0, heardK: -1, heardS: -1, heardH: -1, beat: -1,
    figure: 'bow', look: 'bars', lookWas: 'bars', lookAt: 1, pastFigure: '', pastLook: '', left: 0, part: 'quiet', flow: random(), slam: 0, form: 'pane', grown: 1, slim: 1, open: 1,
  };
  d.orbitTo = d.orbit;
  for (let i = 0; i < d.lot.length; i++) d.lot[i] = random();
  for (let j = 0; j < COLS; j++) {
    const a = random() * PI * 2;
    const r = 0.45 + 0.55 * random();
    d.away[j * 3] = Math.cos(a) * r * REACH * 1.25; d.away[j * 3 + 1] = (Math.sin(a) * 0.6 + 0.42) * r * REACH; d.away[j * 3 + 2] = (random() * 1.3 - 0.35) * REACH;
    d.spin[j] = (random() - 0.5) * 5;
  }
  for (let b = 0; b < MOST; b++) { d.x[b * N + tall] = 1; d.x[b * N + wide] = 1; }
  d.kickAge.fill(9);
  return d;
}

/** The turns that are kept when a figure ends: the nearest half turn to where each number is going. */
function settleHome(d) {
  for (let b = 0; b < MOST; b++) {
    d.home[b * 3] = Math.round(d.goal[b * N + turn] / PI) * PI;
    d.home[b * 3 + 1] = Math.round(d.goal[b * N + tumble] / PI) * PI;
    d.home[b * 3 + 2] = Math.round(d.goal[b * N + louvre] / PI) * PI;
  }
}

const able = [];
/** Another figure and another look, by the music; `form` the form it is danced in. */
export function nextFigure(d, form, music) {
  settleHome(d);
  const mood = music?.mood ?? null;
  able.length = 0;
  for (const name of NAMES) if (FIGURES[name].of.includes(form) && name !== d.figure && name !== d.pastFigure) able.push(name);
  if (able.length === 0) able.push(...NAMES.filter((name) => FIGURES[name].of.includes(form)));
  const figure = takeBest(able, (name) => fit(FIGURES[name].by, mood) + 0.09 * d.lot[(NAMES.indexOf(name) + d.k) % d.lot.length]);
  d.pastFigure = d.figure;
  d.figure = figure;
  able.length = 0;
  for (const name of Object.keys(LOOKS)) if (name !== d.look && name !== d.pastLook) able.push(name);
  const look = takeBest(able, (name) => fit(LOOKS[name].by, mood) + 0.09 * d.lot[(name.length * 3 + d.k) % d.lot.length]);
  d.pastLook = d.look;
  d.lookWas = d.look;
  d.look = look;
  d.lookAt = 0;
  d.k0 = d.k; d.s0 = d.s; d.beats0 = Math.floor(d.beats + 0.5);
  d.left = BARS_OF[d.part] ?? 4;
}

export function danceBar(d, form, music) {
  if (--d.left <= 0) nextFigure(d, form, music);
}

export function danceDrop(d, form, music) {
  d.flight = 0;
  d.part = 'drop';
  nextFigure(d, form, music);
}

/** What was struck since the last step: counts the kicks, the snares and the hats, and stands in for drums that do not come while there is a beat. */
function hear(d, dt, music, light) {
  d.kAge += dt; d.sAge += dt;
  for (let b = 0; b < MOST; b++) d.kickAge[b] += dt;
  const fall = Math.exp(-dt * 13);
  for (let j = 0; j < COLS; j++) d.hat[j] *= fall;
  d.wind = 0;
  if (!music) return 0;
  d.bps = music.bps > 0.5 ? music.bps : 2;
  d.beats = music.pos;
  let struck = 0;
  const beat = Math.floor(music.pos);
  const onBeat = beat !== d.beat && d.beat >= 0 && music.beat > 0.5;
  d.beat = beat;
  let amp = 0;
  const [k0, k1] = music.kicks;
  const k = k0.age >= 0 ? k0 : k1;
  if (d.heardK < 0) d.heardK = k.n;
  if (k.n !== d.heardK && k.age >= 0 && k.age < 0.3) { d.heardK = k.n; amp = music.strength(k); }
  if (amp > 0.12 ? d.kAge > APART : onBeat && d.kAge * d.bps > 1.7) {
    d.k++; d.kAge = 0; d.parted = false; struck |= 1;
    const a = Math.max(amp, 0.5);
    const n = CAST[d.form];
    for (let b = 0; b < n; b++) if (n === 1 || (d.k % n) === b || n === 8 && (d.k + 4) % n === b) { d.kickOf[b] = light ? a : 0; d.kickAge[b] = 0; }
  }
  amp = 0;
  const [s0, s1] = music.snares;
  const s = s0.age >= 0 ? s0 : s1;
  if (d.heardS < 0) d.heardS = s.n;
  if (s.n !== d.heardS && s.age >= 0 && s.age < 0.3) { d.heardS = s.n; amp = music.strength(s); }
  if (amp > 0.12 ? d.sAge > APART : onBeat && (beat & 1) && d.sAge * d.bps > 3.5) { d.s++; d.sAge = 0; d.sAmp = light ? Math.max(amp, 0.5) : 0; d.parted = true; struck |= 2; }
  const [h0, h1] = music.hats;
  const h = h0.age >= 0 ? h0 : h1;
  if (d.heardH < 0) d.heardH = h.n;
  if (h.n !== d.heardH && h.age >= 0) { d.heardH = h.n; d.h++; struck |= 4; if (light) { d.hat[(d.h * 11) % COLS] = 1; d.hat[(d.h * 11 + 1) % COLS] = 0.5; } }
  // a hit that is expected: the last fifth of a second before it
  if (k0.age < 0) d.wind = ease(clamp(1 + k0.age / 0.2)) * Math.min(1, k0.amp * 1.4);
  return struck;
}

/** The share of its size a part of the song gives the body: small and slim where it is quiet, grown through a build, wide open in a drop. */
function sizeOf(d, music) {
  const b = music?.build ?? 0;
  switch (d.part) {
    case 'drop': d.grown = 1.22; d.slim = 1.12; break;
    case 'build': d.grown = 0.5 + 0.9 * b * b; d.slim = 1 - 0.5 * b; break;
    case 'break': d.grown = 0.78; d.slim = 0.86; break;
    case 'quiet': d.grown = 0.66; d.slim = 0.8; break;
    default: d.grown = 1; d.slim = 1;
  }
  const breath = clamp(music?.breath ?? 0);
  if (breath > 0) { d.slim *= 1 - 0.88 * breath; d.grown *= 1 - 0.3 * breath; }
  // (it comes up out of its place, and goes back into it)
  d.grown *= 0.04 + 0.96 * d.open; d.slim *= 0.25 + 0.75 * d.open;
}

function goals(d, form, music, amp) {
  const n = CAST[form];
  sizeOf(d, music);
  const swayAt = d.beats * (PI / 4);
  const calm = d.part === 'quiet' || d.part === 'break';
  for (let b = 0; b < n; b++) {
    const g = b * N;
    d.goal.fill(0, g, g + N);
    d.goal[g + turn] = d.home[b * 3]; d.goal[g + tumble] = d.home[b * 3 + 1]; d.goal[g + louvre] = d.home[b * 3 + 2];
    d.goal[g + tall] = 1; d.goal[g + wide] = 1;
    if (calm) {
      // it breathes: a slow sway, the strips a little apart, one body after the other
      const p = swayAt * 0.5 + b * 1.1;
      d.goal[g + bend] = 0.5 * Math.sin(p);
      d.goal[g + twist] = 0.9 * Math.sin(p * 0.5 + 1);
      d.goal[g + turn] += 0.5 * Math.sin(p * 0.5);
      d.goal[g + louvre] += 0.5 + 0.4 * Math.sin(p + 2);
      d.goal[g + gap] = 0.22 + 0.16 * Math.sin(p);
    } else if (d.part === 'build') {
      // wound up tighter with every beat, shaking at the end
      const w = music?.build ?? 0;
      const s = b & 1 ? -1 : 1;
      d.goal[g + twist] = s * w * (form === 'tower' ? 2.5 : 3.1);
      d.goal[g + turn] += s * Math.floor(d.beats - d.beats0) * (PI / 8) * w;
      d.goal[g + side] = 0.12 * w * way(d, b);
      d.goal[g + louvre] += 0.35 * w * way(d, b);
      d.goal[g + swell] = -0.2 * w;
    } else {
      FIGURES[d.figure].go(d, b, n, g);
    }
    // calm: the same dance, smaller
    for (let f = 0; f < N; f++) {
      const still = f === tall || f === wide ? 1 : f === turn ? d.home[b * 3] : f === tumble ? d.home[b * 3 + 1] : f === louvre ? d.home[b * 3 + 2] : 0;
      d.goal[g + f] = still + (d.goal[g + f] - still) * amp;
    }
    d.goal[g + tall] *= d.grown; d.goal[g + wide] *= d.slim;
  }
}

const over = new Float32Array(N * 4);
/** Every number of the pose on its spring by `dt`. */
function swing(d, dt, n) {
  for (let f = 0; f < N; f++) springOver(SPRING[POSE[f]][0], SPRING[POSE[f]][1], dt, over, f * 4);
  for (let b = 0; b < n; b++) {
    for (let f = 0; f < N; f++) {
      const i = b * N + f;
      const x = d.x[i] - d.goal[i];
      const v = d.v[i];
      d.x[i] = d.goal[i] + x * over[f * 4] + v * over[f * 4 + 1];
      d.v[i] = x * over[f * 4 + 2] + v * over[f * 4 + 3];
    }
  }
}

export function danceStep(d, dt, form, music, amp, light) {
  d.form = form;
  if (!(dt > 0)) return 0;
  const struck = hear(d, dt, music, light);
  const n = CAST[form];
  const part = music?.part ?? 'quiet';
  if (part !== d.part) { d.part = part; nextFigure(d, form, music); }
  goals(d, form, music, amp);
  // the hits' weight
  if (struck & 1) {
    for (let b = 0; b < n; b++) if (mine(d, b, n)) { d.v[b * N + tall] -= 2.6 * amp; d.v[b * N + swell] += 2.2 * amp; }
    d.run = amp * (FIGURES[d.figure].waves ? 1 : 0.4); d.runAt = 0;
    d.push += 0.55 * amp;
    if (FIGURES[d.figure].orbits || onLine(form)) d.orbitTo += (PI / 16) * amp;
  }
  if (struck & 2) {
    d.cross = amp * (FIGURES[d.figure].waves ? 1 : 0.45); d.crossAt = 0;
    for (let b = 0; b < n; b++) if (!mine(d, b, n) || n === 1) d.v[b * N + twist] += 5 * amp * (b & 1 ? -1 : 1);
  }
  swing(d, dt, n);
  for (let i = n; i < MOST; i++) { d.x[i * N + tall] = d.x[tall]; d.x[i * N + wide] = d.x[wide]; }
  const k = near(dt, FOLLOW);
  for (let f = 0; f < LATE.length; f++) {
    for (let b = 0; b < n; b++) {
      const at = (f * MOST + b) * LAGS;
      d.lag[at] = d.x[b * N + LATE[f]];
      for (let i = 1; i < LAGS; i++) d.lag[at + i] += (d.lag[at + i - 1] - d.lag[at + i]) * k;
    }
  }
  // strip after strip, from the left and from the right by turns
  for (let j = 0; j < COLS; j++) {
    const b = bodyOf(form, j);
    const p = ((j * n) / COLS) % 1;
    const late = d.s & 1 ? p : 1 - p;
    d.louvre[j] += (d.x[b * N + louvre] - d.louvre[j]) * (1 - Math.exp(-dt * (26 / (1 + 7 * late))));
  }
  d.runAt += dt; d.crossAt += dt;
  d.push *= Math.exp(-dt * 3);
  d.crawl = (d.crawl + dt * (0.05 * amp + d.push * 0.45)) % 1;
  d.orbitTo += dt * 0.04 * amp;
  d.orbit += (d.orbitTo - d.orbit) * near(dt, 5);
  d.lookAt = Math.min(1, d.lookAt + dt * 2.5);
  d.flow = (d.flow + dt * d.bps * 0.07 + (struck & 1 ? 0.06 : 0)) % 1;
  d.slam *= Math.exp(-dt * 6);
  if (d.flight >= 0) {
    d.flight += dt;
    const x = (d.flight - OUT_S) / (FLIGHT / d.bps - OUT_S);
    if (x >= 1) {
      d.flight = -1; d.scatter = 0; d.slam = light ? 1 : 0;
      for (let b = 0; b < n; b++) { d.v[b * N + tall] -= 5 * amp; d.v[b * N + wide] += 4 * amp; }
    } else d.scatter = amp * (x < 0 ? ease(d.flight / OUT_S) : 1 - x ** 2.4);
  } else d.scatter = 0;
  return struck;
}

const after = (age, rate) => (age < 0 ? 0 : Math.exp(-age * rate));
export function heatAt(d, form, j, v, out) {
  const b = bodyOf(form, j);
  out[0] = d.kickOf[b] * after(d.kickAge[b] - 0.15 * v, 7.5) + d.slam;
  out[1] = d.sAmp * after(d.sAge - 0.2 * Math.abs(v - 0.5), 8.5);
  out[2] = d.hat[j];
  return out;
}

/** The dance begun again from standing still. */
export function resetDance(d) {
  d.x.fill(0); d.v.fill(0); d.goal.fill(0); d.home.fill(0); d.lag.fill(0); d.louvre.fill(0); d.hat.fill(0); d.kickOf.fill(0); d.kickAge.fill(9);
  for (let b = 0; b < MOST; b++) { d.x[b * N + tall] = 1; d.x[b * N + wide] = 1; }
  d.scatter = 0; d.flight = -1; d.slam = 0; d.run = 0; d.cross = 0; d.kAge = 9; d.sAge = 9; d.sAmp = 0; d.heardK = -1; d.heardS = -1; d.heardH = -1; d.beat = -1;
}
