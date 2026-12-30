/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the marks layer shows, as plain numbers (the drawing is layers/marks.js): the track's
// analysis as small pieces of the world. Each piece is placed in the world ahead of the flight
// when it starts (never on the screen) and stays where it is, so the flight carries it past:
//
//   - river lights, one on each beat, drifting on the water and pulsing with the beat;
//   - the bar number, cut into the land beside the river as a giant numeral;
//   - two beacons on the banks, the L/R meters, each with its peak left hanging as a light;
//   - the key as a constellation in the sky (the page names no key: the chroma's strongest
//     note of the bands, slowly averaged, with a minor third deciding minor or major);
//   - the genre of the tags written once per track in mist over the water, drifting apart;
//   - the section, bar and tempo in tiny type along the horizon;
//   - fireflies on the banks, as many as the onsets are dense;
//   - the track's title, once a track at most, when the conductor asks (`vj-title`): 4 to 6 s, as star
//     letters in the sky, as letters lying on the land ahead, or as lights over the river tracing
//     them (the seed picks); every piece stands in the world ahead of the camera and fades in and out
//     of the haze, never on the screen and never in Still;
//   - the loudness as a thin ribbon of light laid along the flight for a few bars of a build or
//     a drop, then faded.
// The pieces but the beat lights and the fireflies are moments: the section's change and the bars'
// downbeats start them (a seeded roll), at most `MARKS.maxMoments` live at once, each kind with a
// rest between two of its own. Pure: the numbers are a function of the seed, the time, the
// camera, the world's shape and the events and features handed to `step`; no clock, no
// randomness but the seeded hashes, and nothing allocates in a step (the buffers are made once).
//
//   createMarkPlan()      `{ out, reset(seed), step(input), moments(), keyOf(), chroma, state }`
//   MARKS                 the numbers (capacities, lives, distances)
//   CHARS, charIndex(c)   the glyph atlas's characters, and a character's cell (-1: none)
//   STAR_FONT, starsOf(label)   the dot font (every atlas character, `m` for the key) and the key's letters as dots
//   titleGlyphs(text, out)   the track's title as atlas cells (`out`: a Uint8Array of 24), the count
//   keyName(note, minor)  `Am`, `C#`, `F#m`
//   genreText(track)      the genre line of a track of the page model, or ''
//   FLAT_WORLD            a straight river on flat ground (what a step has with no terrain)
//
// `step` input: `{ t, dt, cam, events, director, live, track, world, q, calm }`: `cam` the camera's
// place, `events` the conductor's events of this step, `director` its state, `live` (the feed's
// step: `features`, `bands`, `running`, `silent`) or none, `track` the page model's track or none,
// `level` the Motion level (1 Full, 0.5 Calm, 0 Still; 1 when absent), `world` the river's and the ground's functions, `q` the budget's particle share, `calm` whether the Motion level is not Full.

import { BAND_PC, bandChroma } from '../vj/harmony.js';
import { leadOf } from '../flight-drive.js'; // what stands ahead of a fast flight stands further out
import { clamp, mod, near as nearTo, sst as smooth } from '../num.js';
import { churn } from '../rng.js';

export { BAND_PC, CHROMA_LO, CHROMA_HI } from '../vj/harmony.js';

/** The plan's numbers. */
export const MARKS = Object.freeze({
  /** Capacities: lights (sprites) and glyph quads. */
  lights: 416,
  glyphs: 96,
  /** The most moments alive at once. */
  maxMoments: 3,
  beatLights: 10,
  stars: 48,
  ribbonPoints: 48,
  /** Fireflies: a cell's length along the flight, the fireflies a cell holds, the cells kept. */
  cell: 14,
  perCell: 6,
  cells: 12,
  /** Distances ahead of the camera, units: a piece is placed `spawn` ahead, is gone when it is
   * nearer than `near`, and fades in toward `far`. */
  near: 12,
  far: 250,
  /** How long a piece lives, seconds, and the least between two of a kind's starts. */
  life: Object.freeze({
    beat: 7, numeral: 10, beacons: 12, stars: 10, horizon: 9, genre: 9, ribbon: 7,
  }),
  gap: Object.freeze({
    numeral: 14, beacons: 22, stars: 30, horizon: 30, ribbon: 24, genre: 1e9,
  }),
  /** The chance a bar's downbeat starts a moment (Full motion; a Calm level has the half of it). */
  chance: 0.22,
  /** The title: the glyphs it keeps, the glyphs the dot forms show, the dots they have, its life
   * in seconds (`lifeMin` to `lifeMax`, from the seed), and how far ahead of the camera its letters on the land,
   * its stars and its river lights stand (`landZ`, `starZ`, `riverZ`: close, so it reads large in the frame). */
  title: Object.freeze({
    glyphs: 24, starGlyphs: 14, riverGlyphs: 12, dots: 224, lifeMin: 4, lifeMax: 6,
    landZ: 72, starZ: 125, riverZ: 84,
  }),
});

/** The atlas's characters, in cell order (eight columns), and the cell of one. */
export const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ.-/#:·';
export const ATLAS = Object.freeze({ cols: 8, rows: 6, cell: 48 });
export const charIndex = (c) => CHARS.indexOf(c);

/** Writes one light into a layer's pool `{ n, pos, size, lit }`, and one letter (`cell` of the atlas) into `{ n, g0, g1, g2 }`: its number there. */
export function putLight(to, x, y, z, hue, size, lit) {
  const i = to.n++;
  to.pos[i * 4] = x;
  to.pos[i * 4 + 1] = y;
  to.pos[i * 4 + 2] = z;
  to.pos[i * 4 + 3] = hue;
  to.size[i] = size;
  to.lit[i] = lit > 1 ? 1 : lit;
}

export function putGlyph(to, x, y, z, size, cell, hue, alpha, mode, soft) {
  const k = to.n++;
  to.g0[k * 4] = x;
  to.g0[k * 4 + 1] = y;
  to.g0[k * 4 + 2] = z;
  to.g0[k * 4 + 3] = size;
  to.g1[k * 4] = (cell % ATLAS.cols) / ATLAS.cols;
  to.g1[k * 4 + 1] = 1 - (Math.floor(cell / ATLAS.cols) + 1) / ATLAS.rows;
  to.g1[k * 4 + 2] = mode;
  to.g1[k * 4 + 3] = soft;
  to.g2[k * 4] = hue;
  to.g2[k * 4 + 1] = alpha;
  return k;
}

/** A hash of up to three integers, in [0, 1): the one source of the plan's randomness. */
export function hx(a, b = 0, c = 0) {
  return (churn(Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77) ^ Math.imul(c | 0, 0xc2b2ae3d)) >>> 0) / 4294967296;
}

/** A straight river on flat ground: what a step has where no terrain is built. */
export const FLAT_WORLD = Object.freeze({
  riverX: () => 0,
  half: () => 6,
  ground: () => 0,
});

/** The note names, C first. */
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** `Am`, `C#`, `F#m`: a note's name with `m` for a minor key. */
export const keyName = (note, minor) => `${NOTES[mod(note, 12)]}${minor ? 'm' : ''}`;

/** How far the leading pitch class must stand over an even share to be a key. */
const KEY_CONF = 0.2;
/** The time constant of the chroma's slow mean, seconds. */
const CHROMA_S = 7;

/** The dot font: seven rows of five columns, a character by name (the atlas's own set, and `m` for
 * the key's minor). */
export const STAR_FONT = Object.freeze({
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00001', '00010', '00100', '01000', '10000', '10000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '·': ['00000', '00000', '00000', '00100', '00000', '00000', '00000'],
  '#': ['01010', '11111', '01010', '01010', '11111', '01010', '01010'],
  m: ['00000', '00000', '11010', '10101', '10101', '10101', '10101'],
});

/** The dots of `label` (`Am`): flat `[x, y, ...]` in dot units, the label centred on x = 0 and
 * its middle row at y = 0, y up. At most `MARKS.stars` dots (the rest are dropped). */
export function starsOf(label) {
  const out = [];
  const width = label.length * 6 - 1;
  let at = 0;
  for (const ch of label) {
    const rows = STAR_FONT[ch];
    if (rows) {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 5; c++) {
          if (rows[r][c] === '1' && out.length < MARKS.stars * 2) {
            out.push(at + c - (width - 1) / 2, 3 - r);
          }
        }
      }
    }
    at += 6;
  }
  return out;
}

/** The genre line of `track` (the page model's: a `genre` that is a string or a list), upper case
 * and cut to what the atlas has and 16 characters; '' for none. */
export function genreText(track) {
  const g = track?.genre;
  const first = Array.isArray(g) ? g.find((s) => typeof s === 'string' && s.trim()) : g;
  if (typeof first !== 'string') return '';
  let text = '';
  for (const ch of first.toUpperCase()) {
    if (text.length >= 16) break;
    if ((ch === ' ' && !text.endsWith(' ')) || charIndex(ch) >= 0) text += ch;
  }
  return text.trim();
}

/** The cell value of a space in a title's glyphs. */
export const TITLE_SPACE = 255;

/** Letters NFD leaves whole, as the letters they read as. */
const TITLE_FOLD = Object.freeze({
  '\u00d8': 'O', '\u00c6': 'AE', '\u0152': 'OE', '\u0141': 'L', '\u0110': 'D', '\u00d0': 'D',
  '\u00de': 'TH', '\u0126': 'H', '\u0131': 'I',
});

/**
 * The track's `title` as atlas cells into `out` (a Uint8Array of at least `MARKS.title.glyphs`):
 * accents folded (NFD, the marks dropped, a small table for the letters NFD leaves), upper case, the
 * characters the atlas has kept, any run of other characters or whitespace between kept ones one
 * space, at most 24 glyphs (a longer title is cut back to its last whole word). Returns the count.
 */
export function titleGlyphs(text, out) {
  if (typeof text !== 'string') return 0;
  const max = MARKS.title.glyphs;
  const chars = [...text.normalize('NFD').toUpperCase().replace(/[\u00d8\u00c6\u0152\u0141\u0110\u00d0\u00de\u0126\u0131]/g,
    (c) => TITLE_FOLD[c])];
  let n = 0;
  let i = 0;
  for (; i < chars.length && n < max; i++) {
    const ch = chars[i];
    const cell = charIndex(ch);
    if (cell >= 0) out[n++] = cell;
    else if (/[\u0300-\u036f]/.test(ch)) continue;
    else if (n > 0 && out[n - 1] !== TITLE_SPACE) out[n++] = TITLE_SPACE;
  }
  if (n >= max && i < chars.length && charIndex(chars[i]) >= 0 && out[n - 1] !== TITLE_SPACE) {
    // cut mid-word: back up to the last space (a single long word stays as far as it goes)
    let j = n - 1;
    while (j > 0 && out[j] !== TITLE_SPACE) j--;
    if (j > 0) n = j;
  }
  while (n > 0 && out[n - 1] === TITLE_SPACE) n--;
  return n;
}

/** The dots of the first `count` glyphs of `glyphs` (at most `limit` glyphs and `MARKS.title.dots`
 * dots; whole glyphs only, a cut title backs up to its last whole word), flat `[x, y, ...]` into
 * `out` in dot units, centred on x = 0 and the middle row at y = 0. Returns `{ dots, glyphs, width }`:
 * the dots written, the glyphs shown and the span. */
function titleDots(glyphs, count, limit, out, result) {
  const dotsIn = (g) => {
    const rows = g === TITLE_SPACE ? null : STAR_FONT[CHARS[g]];
    let add = 0;
    if (rows) for (const r of rows) for (const c of r) if (c === '1') add++;
    return add;
  };
  let shown = 0;
  let nd = 0;
  for (let i = 0; i < Math.min(count, limit); i++) {
    const add = dotsIn(glyphs[i]);
    if (nd + add > MARKS.title.dots) break;
    nd += add;
    shown = i + 1;
  }
  if (shown < count && shown > 0 && glyphs[shown] !== TITLE_SPACE && glyphs[shown - 1] !== TITLE_SPACE) {
    let j = shown - 1;
    while (j > 0 && glyphs[j] !== TITLE_SPACE) j--;
    if (j > 0) shown = j;
  }
  while (shown > 0 && glyphs[shown - 1] === TITLE_SPACE) shown--;
  nd = 0;
  let at = 0;
  for (let i = 0; i < shown; i++) {
    const g = glyphs[i];
    const rows = g === TITLE_SPACE ? null : STAR_FONT[CHARS[g]];
    if (rows) {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 5; c++) {
          if (rows[r][c] === '1') {
            out[nd * 2] = at + c;
            out[nd * 2 + 1] = 3 - r;
            nd++;
          }
        }
      }
    }
    at += g === TITLE_SPACE ? 4 : 6;
  }
  // the span, less the gap after the last glyph, centred
  const span = Math.max(1, at - (shown > 0 && glyphs[shown - 1] !== TITLE_SPACE ? 1 : 0));
  const mid = (span - 1) / 2;
  for (let i = 0; i < nd; i++) out[i * 2] -= mid;
  result.dots = nd;
  result.glyphs = shown;
  result.width = span;
  return result;
}

/** What a section can start, by weight (the rest of the weight starts nothing). */
const PICKS = Object.freeze({
  intro: [['numeral', 0.3], ['stars', 0.3], ['horizon', 0.2]],
  build: [['numeral', 0.2], ['beacons', 0.25], ['horizon', 0.15], ['stars', 0.15]],
  drop: [['beacons', 0.35], ['numeral', 0.3], ['horizon', 0.1], ['stars', 0.1]],
  break: [['stars', 0.4], ['numeral', 0.2], ['horizon', 0.2]],
});

const KINDS = ['numeral', 'beacons', 'stars', 'horizon', 'genre', 'ribbon'];

/** A piece: its start, its life and where it stands. */
const piece = () => ({
  on: false, born: 0, life: 1, x: 0, y: 0, z: 0, size: 1, text: '', side: 1, spare: 0,
  base: 0, stand: null, // what stands on the ground: its height on solid land and the ground under it (`rest`)
});

/** The plan. */
export function createMarkPlan() {
  const lights = {
    pos: new Float32Array(MARKS.lights * 4),
    size: new Float32Array(MARKS.lights),
    lit: new Float32Array(MARKS.lights),
    n: 0,
  };
  const glyphs = {
    g0: new Float32Array(MARKS.glyphs * 4),
    g1: new Float32Array(MARKS.glyphs * 4),
    g2: new Float32Array(MARKS.glyphs * 4),
    n: 0,
  };
  const out = { lights, glyphs };

  const beat = Array.from({ length: MARKS.beatLights }, () => ({
    on: false, born: 0, x: 0, y: 0, z: 0, hue: 0, amp: 1, ph: 0,
  }));
  const moment = Object.fromEntries(KINDS.map((k) => [k, piece()]));
  const lastStart = Object.fromEntries(KINDS.map((k) => [k, -1e9]));
  const beacon = {
    xl: 0, xr: 0, zl: 0, gl: 0, gr: 0, lvl: [0, 0], pk: [0, 0], hold: [0, 0],
  };
  const stars = { n: 0, dots: new Float32Array(MARKS.stars * 2), bright: 1 };
  const ribbon = {
    n: 0,
    last: 0,
    px: new Float32Array(MARKS.ribbonPoints),
    py: new Float32Array(MARKS.ribbonPoints),
    pz: new Float32Array(MARKS.ribbonPoints),
    pt: new Float32Array(MARKS.ribbonPoints),
    lateral: 0,
  };
  const cells = Array.from({ length: MARKS.cells }, () => ({
    c: -1e9, base: new Float32Array(MARKS.perCell * 4), thr: new Float32Array(MARKS.perCell),
    foot: new Float32Array(MARKS.perCell),
  }));
  const acc = new Float32Array(12);
  const frameChroma = new Float32Array(12);
  const state = {
    seed: 0, sk: 0, section: 'intro', bpm: 120, first: -1, bar: 0, dens: 0, genreShown: false,
    ring: 0, now: 0, key: null, hold: 0, lastBeat: 0, live: null, track: null, trackSeen: null, genre: '',
  };
  // the track's title: the cells, the dots of the dot forms, the one on show
  const titleCells = new Uint8Array(MARKS.title.glyphs);
  const titleDot = new Float32Array(MARKS.title.dots * 2);
  const dotsOf = { dots: 0, glyphs: 0, width: 1 };
  const title = {
    on: false, form: 0, born: 0, life: 5, text: '', x: 0, y: 0, z: 0, size: 1, side: 1, n: 0, dots: 0, shown: 0,
    key: null, width: 1, wrote: { lights: 0, glyphs: 0 }, base: 0, stand: null,
  };
  state.title = title;
  let level = 1;
  let cam = { x: 0, y: 0, z: 0 };
  let world = FLAT_WORLD;
  let calm = false;
  let towerTitle = false;

  function reset(seed) {
    state.seed = seed;
    state.sk = Math.round(seed * 100);
    state.section = 'intro';
    state.first = -1;
    state.bar = 0;
    state.dens = 0;
    state.genreShown = false;
    state.ring = 0;
    state.now = 0;
    state.lastBeat = 0;
    state.genre = '';
    state.trackSeen = null;
    title.on = false;
    title.wrote.lights = 0;
    title.wrote.glyphs = 0;
    for (const b of beat) b.on = false;
    for (const k of KINDS) {
      moment[k].on = false;
      lastStart[k] = -1e9;
    }
    ribbon.n = 0;
    for (const c of cells) c.c = -1e9;
    acc.fill(0);
    lights.n = 0;
    glyphs.n = 0;
  }
  reset(0);

  /** The moments alive now. */
  const moments = () => KINDS.filter((k) => moment[k].on);
  const alive = () => {
    let n = 0;
    for (const k of KINDS) if (moment[k].on) n++;
    return n;
  };

  /** The chroma's slow mean from the two sides' smoothed bands (0 to 1) over `dt`. */
  function chromaStep(left, right, dt) {
    bandChroma(left, right, frameChroma);
    const k = 1 - Math.exp(-dt / CHROMA_S);
    for (let j = 0; j < 12; j++) acc[j] += (frameChroma[j] - acc[j]) * k;
  }

  /** The key the chroma says now: `{ note, minor, conf }` or null while it holds nothing. */
  function keyOf() {
    let best = 0;
    let sum = 0;
    for (let j = 0; j < 12; j++) {
      sum += acc[j];
      if (acc[j] > acc[best]) best = j;
    }
    if (!(sum > 1e-4) || acc[best] / sum < KEY_CONF) return null;
    state.key ??= { note: 0, minor: false, conf: 0 };
    state.key.note = best;
    state.key.minor = acc[(best + 3) % 12] > acc[(best + 4) % 12];
    state.key.conf = acc[best] / sum;
    return state.key;
  }

  // a genre not yet written keeps one place free for it
  const canStart = (kind) => !moment[kind].on
    && alive() < MARKS.maxMoments - (state.genre && !state.genreShown ? 1 : 0)
    && state.now - lastStart[kind] >= MARKS.gap[kind];

  function begin(kind, life) {
    const m = moment[kind];
    m.on = true;
    m.born = state.now;
    m.life = life;
    lastStart[kind] = state.now;
    return m;
  }

  /** The ground's slope at (x, z): the largest rise within 6 units. */
  function slope(x, z) {
    const g = world.ground(x, z);
    return Math.max(
      Math.abs(world.ground(x + 6, z) - g), Math.abs(world.ground(x - 6, z) - g),
      Math.abs(world.ground(x, z + 6) - g), Math.abs(world.ground(x, z - 6) - g),
    );
  }

  // what stands on the ground rides it when it is molten (`world.lift`, absent on solid land)
  const lifted = (x, z, h) => (world.lift ? world.lift(x, z, h) : h);
  /** Keep the solid ground under the places `spots` (flat `[x, z, ...]`) of a piece standing at `p.y`. */
  function stand(p, spots) {
    const solid = [];
    for (let i = 0; i < spots.length; i += 2) solid.push(world.ground(spots[i], spots[i + 1]));
    p.base = p.y;
    p.stand = { spots, solid, top: Math.max(...solid) };
  }
  /** Move a standing piece by the change of the highest ground under it, so none of it goes under. */
  function rest(p) {
    const s = p.stand;
    if (s === null || !world.lift) return;
    let top = -Infinity;
    for (let i = 0; i < s.solid.length; i++) top = Math.max(top, world.lift(s.spots[i * 2], s.spots[i * 2 + 1], s.solid[i]));
    p.y = p.base + top - s.top;
  }

  function startNumeral(bar) {
    if (!canStart('numeral')) return;
    const z = cam.z - 78 - leadOf(cam.v ?? 0);
    const side0 = hx(state.sk, bar, 21) < 0.5 ? -1 : 1;
    let best = null;
    for (const side of [side0, -side0]) {
      for (const off of [14, 22, 32]) {
        const x = world.riverX(z) + side * (world.half(z) + off);
        const g = world.ground(x, z);
        const s = slope(x, z);
        if (g > 0.6 && s < 2.4 && (best === null || s < best.s)) best = { x, g, s };
      }
    }
    if (!best) return;
    const m = begin('numeral', MARKS.life.numeral);
    m.x = best.x;
    m.y = best.g + 0.35;
    m.z = z;
    m.size = 30;
    m.text = String(bar);
    const half = m.text.length * m.size * 0.35;
    stand(m, [m.x, z, m.x - half, z, m.x + half, z, m.x, z - m.size / 2, m.x, z + m.size / 2]);
  }

  function startBeacons() {
    if (!canStart('beacons')) return;
    const z = cam.z - 110 - leadOf(cam.v ?? 0);
    const reach = world.half(z) + 5;
    const rx = world.riverX(z);
    beacon.xl = rx - reach;
    beacon.xr = rx + reach;
    beacon.zl = z;
    beacon.gl = world.ground(beacon.xl, z);
    beacon.gr = world.ground(beacon.xr, z);
    beacon.lvl[0] = 0;
    beacon.lvl[1] = 0;
    beacon.pk[0] = 0;
    beacon.pk[1] = 0;
    beacon.hold[0] = 0;
    beacon.hold[1] = 0;
    begin('beacons', MARKS.life.beacons);
  }

  function startStars() {
    if (!canStart('stars')) return;
    const key = keyOf();
    if (!key) return;
    const dots = starsOf(keyName(key.note, key.minor));
    const m = begin('stars', MARKS.life.stars);
    stars.n = dots.length / 2;
    stars.dots.set(dots);
    stars.bright = 0.6 + 0.4 * clamp(key.conf * 4);
    m.z = cam.z - 170;
    m.side = hx(state.sk, state.bar, 31) < 0.5 ? -1 : 1;
    m.x = world.riverX(m.z) + m.side * 24;
    m.y = 36 + hx(state.sk, state.bar, 32) * 8;
    m.size = 1.9;
  }

  function startHorizon() {
    if (!canStart('horizon')) return;
    const m = begin('horizon', MARKS.life.horizon);
    m.z = cam.z - 180;
    m.side = hx(state.sk, state.bar, 41) < 0.5 ? -1 : 1;
    m.x = world.riverX(m.z) + m.side * 34;
    m.y = world.ground(m.x, m.z) + 5;
    stand(m, [m.x, m.z]);
    m.size = 2.4;
    const bar = Math.max(1, state.bar);
    m.text = `${state.section.toUpperCase()} · BAR ${bar} · ${Math.round(state.bpm)} BPM`;
  }

  function startRibbon(bars) {
    if (!canStart('ribbon')) return;
    const life = Math.min((bars * 4 * 60) / Math.max(60, state.bpm), MARKS.life.ribbon);
    const m = begin('ribbon', life);
    ribbon.n = 0;
    ribbon.last = state.now - 0.15;
    const side = hx(state.sk, state.bar, 51) < 0.5 ? -1 : 1;
    ribbon.lateral = side * (18 + hx(state.sk, state.bar, 52) * 8);
    m.side = ribbon.lateral < 0 ? -1 : 1;
  }

  function startGenre(text) {
    const m = begin('genre', MARKS.life.genre);
    state.genreShown = true;
    m.text = text;
    m.z = cam.z - 85 - leadOf(cam.v ?? 0);
    m.x = world.riverX(m.z);
    m.y = 2.4;
    m.size = 3;
  }

  /** Start the title of the track on show, once a track: the form (stars in the sky, letters on the
   * land, lights over the river) and the place come from the seed, the place is ahead of the
   * camera. Nothing for no title text, a title already shown for this track, Still, or while a tower of the
   * objects layer shows it. */
  function startTitle() {
    const track = state.track;
    if (level <= 0 || !track || towerTitle) return; // a tower shows it
    const key = `${track.headline ?? ''}\u0000${track.artist ?? ''}`;
    if (title.key === key) return;
    const n = titleGlyphs(track.headline, titleCells);
    if (n === 0) return;
    title.key = key;
    title.n = n;
    title.shown++;
    title.on = true;
    title.born = state.now;
    title.stand = null; // only the letters on the land stand on it
    const k = title.shown;
    title.life = MARKS.title.lifeMin
      + hx(state.sk, k, 81) * (MARKS.title.lifeMax - MARKS.title.lifeMin);
    title.form = Math.min(2, Math.floor(hx(state.sk, k, 82) * 3));
    // the other side from the key's stars while they are up
    title.side = moment.stars.on ? -moment.stars.side : (hx(state.sk, k, 83) < 0.5 ? -1 : 1);
    if (title.form === 1) {
      // letters lying on the land beside the river, one glyph about 0.7 of its size wide
      const z = cam.z - MARKS.title.landZ - leadOf(cam.v ?? 0);
      title.z = z;
      title.size = Math.min(8, 56 / (0.7 * n));
      title.text = '';
      for (let i = 0; i < n; i++) {
        title.text += titleCells[i] === TITLE_SPACE ? ' ' : CHARS[titleCells[i]];
      }
      const width = n * 0.7 * title.size;
      title.x = world.riverX(z) + title.side * (world.half(z) + 7 + width / 2);
      const spots = [];
      let g = 0;
      for (let i = 0; i < 5; i++) {
        spots.push(title.x + (i / 4 - 0.5) * width, z);
        g = Math.max(g, world.ground(spots[i * 2], z));
      }
      title.y = g + 0.35;
      stand(title, spots);
    } else if (title.form === 0) {
      titleDots(titleCells, n, MARKS.title.starGlyphs, titleDot, dotsOf);
      title.dots = dotsOf.dots;
      title.width = dotsOf.width;
      title.z = cam.z - MARKS.title.starZ - leadOf(cam.v ?? 0);
      // about 70 units across at the most, a dot's spacing from the width
      title.size = Math.min(1.9, 36 / title.width);
      title.x = world.riverX(title.z) + title.side * 22;
      title.y = 34 + hx(state.sk, k, 84) * 10;
    } else {
      titleDots(titleCells, n, MARKS.title.riverGlyphs, titleDot, dotsOf);
      title.dots = dotsOf.dots;
      title.width = dotsOf.width;
      title.z = cam.z - MARKS.title.riverZ - leadOf(cam.v ?? 0);
      title.size = Math.min(0.6, (1.8 * world.half(title.z)) / title.width);
      title.x = world.riverX(title.z);
      title.y = 1.6 + hx(state.sk, k, 85) * 1.4;
    }
  }

  function startKind(kind) {
    if (kind === 'numeral') startNumeral(state.bar);
    else if (kind === 'beacons') startBeacons();
    else if (kind === 'stars') startStars();
    else if (kind === 'horizon') startHorizon();
  }

  function onBeat(count, bpm) {
    // an event with no count (a hand-made one) is the next beat
    const n = Number.isFinite(count) ? count : state.lastBeat + 1;
    state.lastBeat = n;
    if (Number.isFinite(bpm)) state.bpm = bpm;
    if (state.first < 0) state.first = n;
    const idx = n - state.first;
    // a river light on the beat, into the oldest slot
    const b = beat[state.ring];
    state.ring = (state.ring + 1) % beat.length;
    b.on = true;
    b.born = state.now;
    const z = cam.z - 70 - hx(state.sk, n, 61) * 30 - leadOf(cam.v ?? 0) * 0.7;
    b.z = z;
    b.x = world.riverX(z) + (hx(state.sk, n, 62) - 0.5) * 2 * Math.min(world.half(z), 7);
    b.y = 0.6;
    b.hue = idx % 4 === 0 ? 1.6 : (idx % 3) * 0.5;
    b.amp = idx % 4 === 0 ? 1 : 0.7;
    b.ph = hx(state.sk, n, 63) * 6.28;
    if (idx % 4 !== 0) return;
    state.bar = idx / 4 + 1;
    if (state.track !== state.trackSeen) {
      state.trackSeen = state.track;
      state.genre = genreText(state.track);
    }
    if (!state.genreShown && state.genre && idx >= 4 && alive() < MARKS.maxMoments) {
      startGenre(state.genre);
    }
    if (hx(state.sk, state.bar, 7) >= MARKS.chance * (calm ? 0.5 : 1)) return;
    let r = hx(state.sk, state.bar, 11);
    for (const [kind, w] of PICKS[state.section] ?? PICKS.intro) {
      if (r < w) {
        startKind(kind);
        return;
      }
      r -= w;
    }
  }

  function onSection(section) {
    if (!Object.hasOwn(PICKS, section)) return;
    state.section = section;
    startHorizon();
    if (section === 'build') startRibbon(2);
    else if (section === 'drop') {
      startRibbon(4);
      if (hx(state.sk, state.bar, 71) < 0.5) startBeacons();
    }
  }

  // ---- writing the pieces

  const light = (x, y, z, hue, size, lit) => {
    if (lit < 0.01 || lights.n >= MARKS.lights) return;
    putLight(lights, x, y, z, hue, size, lit);
  };

  /** How much of a piece at depth `z` shows: out of the haze toward `far`, and gone near. */
  const reach = (z) => {
    const d = cam.z - z;
    return smooth(MARKS.near, MARKS.near + 30, d) * (1 - smooth(MARKS.far - 50, MARKS.far, d));
  };

  /** A piece's envelope over its life. */
  const envelope = (a, life, fin, fout) => smooth(0, fin, a) * (1 - smooth(life - fout, life, a));

  /** `text` laid out as glyph quads: centred on x, `size` high, `mode` 0 flat on the ground and 1
   * upright; `spread` widens the spacing, `soft` blurs, `drift` scatters. */
  function putText(
    text, x, y, z, size, mode, hue, alpha, spread = 1, soft = 0, drift = 0, seed = 0, world = 0,
  ) {
    if (alpha < 0.01) return;
    const n = text.length;
    const advance = size * 0.7 * spread;
    for (let i = 0; i < n; i++) {
      const ch = text[i];
      const cell = charIndex(ch);
      if (cell < 0 || glyphs.n >= MARKS.glyphs) continue;
      const cx = x + (i - (n - 1) / 2) * advance + (hx(seed, i, 1) - 0.5) * 2 * drift * size;
      const cy = y + (hx(seed, i, 2) - 0.2) * drift * size;
      const k = putGlyph(glyphs, cx, cy, z, size, cell, hue, alpha, mode, soft);
      glyphs.g2[k * 4 + 2] = world;
    }
  }

  function writeBeatLights(t, frac) {
    const pulse = Math.exp(-frac * 6);
    for (const b of beat) {
      if (!b.on) continue;
      const a = t - b.born;
      const z = b.z + 1.6 * a;
      if (a > MARKS.life.beat || cam.z - z < MARKS.near) {
        b.on = false;
        continue;
      }
      const alpha = envelope(a, MARKS.life.beat, 0.4, 1.8) * reach(z) * b.amp * (0.3 + 0.7 * pulse);
      light(b.x + Math.sin(a * 1.3 + b.ph) * 0.9, b.y + 0.12 * Math.sin(a * 3 + b.ph), z, b.hue,
        0.45 + 0.55 * pulse * b.amp, alpha);
    }
  }

  function writeNumeral(t) {
    const m = moment.numeral;
    const a = t - m.born;
    if (a > m.life || cam.z - m.z < MARKS.near) {
      m.on = false;
      return;
    }
    rest(m);
    putText(m.text, m.x, m.y, m.z, m.size, 0, 0.5,
      envelope(a, m.life, 1.6, 2.6) * reach(m.z) * 0.5, 1, 0.08, 0, 0);
  }

  function writeBeacons(t, dt, features, fallback) {
    const m = moment.beacons;
    const a = t - m.born;
    if (a > m.life || cam.z - beacon.zl < MARKS.near) {
      m.on = false;
      return;
    }
    const env = envelope(a, m.life, 1.2, 2.4) * reach(beacon.zl);
    const targetL = features ? features.l : fallback;
    const targetR = features ? features.r : fallback;
    const k = nearTo(dt, 12);
    for (let s = 0; s < 2; s++) {
      beacon.lvl[s] += (clamp((s === 0 ? targetL : targetR) * 1.4) - beacon.lvl[s]) * k;
      if (beacon.lvl[s] >= beacon.pk[s]) {
        beacon.pk[s] = beacon.lvl[s];
        beacon.hold[s] = 1.1;
      } else if ((beacon.hold[s] -= dt) < 0) {
        beacon.pk[s] = Math.max(beacon.lvl[s], beacon.pk[s] - dt * 0.5);
      }
      const x = s === 0 ? beacon.xl : beacon.xr;
      const g = lifted(x, beacon.zl, s === 0 ? beacon.gl : beacon.gr) + 0.5;
      const hue = s === 0 ? 0 : 1;
      light(x, g - 0.2, beacon.zl, hue, 0.9, env * 0.8);
      for (let j = 0; j < 8; j++) {
        light(x, g + j * 1.1, beacon.zl, hue, 0.45, env * clamp(beacon.lvl[s] * 8 - j + 1));
      }
      light(x, g + beacon.pk[s] * 8 * 1.1, beacon.zl, 1.5, 0.6, env);
    }
  }

  function writeStars(t) {
    const m = moment.stars;
    const a = t - m.born;
    if (a > m.life || cam.z - m.z < MARKS.near) {
      m.on = false;
      return;
    }
    const env = envelope(a, m.life, 1.5, 2.5) * reach(m.z) * stars.bright;
    for (let i = 0; i < stars.n; i++) {
      const tw = 0.45 + 0.55 * Math.abs(Math.sin(t * 1.7 + i * 1.9));
      light(m.x + stars.dots[i * 2] * m.size, m.y + stars.dots[i * 2 + 1] * m.size, m.z, 1.4, 0.5,
        env * tw);
    }
  }

  function writeGenre(t) {
    const m = moment.genre;
    const a = t - m.born;
    if (a > m.life || cam.z - m.z < MARKS.near) {
      m.on = false;
      return;
    }
    const prog = a / m.life;
    putText(m.text, m.x, m.y + prog * 1.6, m.z, m.size, 1, 1.3,
      envelope(a, m.life, 1.2, m.life * 0.6) * reach(m.z) * 0.7, 1 + prog * 1.6, 0.05 + prog * 0.4,
      prog * 0.7, state.sk);
  }

  function writeHorizon(t) {
    const m = moment.horizon;
    const a = t - m.born;
    if (a > m.life || cam.z - m.z < MARKS.near) {
      m.on = false;
      return;
    }
    rest(m);
    // small and far: it also goes as it comes near
    const near = smooth(60, 130, cam.z - m.z);
    putText(m.text, m.x, m.y, m.z, m.size, 1, 1.2,
      envelope(a, m.life, 1, 2) * reach(m.z) * near * 0.8, 1, 0, 0, 0);
  }

  function writeTitle(t) {
    const a = t - title.born;
    const near = title.form === 1 ? title.z : title.z + (title.form === 2 ? 1.6 * a : 0);
    if (a > title.life || level <= 0 || cam.z - near < MARKS.near) {
      title.on = false;
      title.wrote.lights = 0;
      title.wrote.glyphs = 0;
      return;
    }
    const env = envelope(a, title.life, 1.6, 2);
    rest(title);
    const l0 = lights.n;
    const g0 = glyphs.n;
    if (title.form === 1) {
      // palette-coloured and a little see-through with a soft edge; `world` 1 has the layer light it and fog it
      putText(title.text, title.x, title.y, title.z, title.size, 0, 0.9, env * reach(title.z) * 0.6,
        1, 0.16, 0, 0, 1);
    } else if (title.form === 0) {
      const s = title.size;
      const alpha = env * reach(title.z);
      for (let i = 0; i < title.dots; i++) {
        const tw = 0.55 + 0.45 * Math.abs(Math.sin(t * 1.3 + i * 2.1));
        light(title.x + titleDot[i * 2] * s, title.y + titleDot[i * 2 + 1] * s, title.z, 0.8, 0.26 * s + 0.12,
          alpha * tw * 0.7);
      }
    } else {
      // the lights drift down the river as the beat lights do and take a slow pulse
      const s = title.size;
      const z = title.z + 1.6 * a;
      const alpha = env * reach(z);
      const rx = world.riverX(z) - world.riverX(title.z);
      for (let i = 0; i < title.dots; i++) {
        const pulse = 0.65 + 0.35 * Math.sin(t * 2.2 + i * 0.9);
        light(title.x + rx + titleDot[i * 2] * s, title.y + 3 * s + titleDot[i * 2 + 1] * s, z, 0.2 + (i % 3) * 0.35,
          0.8 * s + 0.08, alpha * pulse * 0.75);
      }
    }
    title.wrote.lights = lights.n - l0;
    title.wrote.glyphs = glyphs.n - g0;
  }

  function writeRibbon(t, loud) {
    const m = moment.ribbon;
    const a = t - m.born;
    if (a > m.life) {
      m.on = false;
      return;
    }
    // a point every 0.15 s, laid 55 ahead of where the camera is as it is taken: the line runs
    // along the flight, the loudness its height
    while (t - ribbon.last >= 0.15 && ribbon.n < MARKS.ribbonPoints) {
      ribbon.last += 0.15;
      const i = ribbon.n++;
      const z = cam.z - 55;
      ribbon.pz[i] = z;
      ribbon.px[i] = world.riverX(z) + ribbon.lateral;
      ribbon.py[i] = 15 + loud * 11;
      ribbon.pt[i] = t;
    }
    const env = envelope(a, m.life, 0.4, 1.6);
    for (let i = 0; i < ribbon.n; i++) {
      const old = 1 - smooth(m.life * 0.6, m.life, t - ribbon.pt[i]) * 0.6;
      const z = ribbon.pz[i];
      light(ribbon.px[i], ribbon.py[i], z, 0.2, 0.34, env * old * reach(z) * 0.9);
    }
  }

  function writeFireflies(t, density) {
    const c0 = Math.floor((10 - cam.z) / MARKS.cell);
    const c1 = Math.min(c0 + MARKS.cells - 1, Math.floor((130 - cam.z) / MARKS.cell));
    for (let c = c0; c <= c1; c++) {
      const slot = cells[mod(c, MARKS.cells)];
      if (slot.c !== c) {
        slot.c = c;
        for (let j = 0; j < MARKS.perCell; j++) {
          const z = -(c + hx(state.sk, c, 100 + j)) * MARKS.cell;
          const x = world.riverX(z) + (hx(state.sk, c, 120 + j) * 2 - 1) * 30;
          slot.base[j * 4] = x;
          slot.foot[j] = world.ground(x, z);
          slot.base[j * 4 + 1] = slot.foot[j] + 0.7 + hx(state.sk, c, 140 + j) * 3.2;
          slot.base[j * 4 + 2] = z;
          slot.base[j * 4 + 3] = 0.7 + hx(state.sk, c, 160 + j) * 0.3;
          slot.thr[j] = (j + hx(state.sk, c, 180 + j)) / MARKS.perCell;
        }
      }
      for (let j = 0; j < MARKS.perCell; j++) {
        const on = smooth(slot.thr[j], slot.thr[j] + 0.2, density);
        if (on < 0.01) continue;
        const ph = slot.base[j * 4 + 3] * 40 + j;
        const z = slot.base[j * 4 + 2];
        const blink = 0.4 + 0.6 * Math.abs(Math.sin(t * 3 + ph));
        const rise = lifted(slot.base[j * 4], z, slot.foot[j]) - slot.foot[j];
        light(slot.base[j * 4] + Math.sin(t * 0.7 + ph) * 1.2, slot.base[j * 4 + 1] + rise
          + Math.cos(t * 0.9 + ph) * 0.5, z + Math.cos(t * 0.5 + ph) * 1.2, slot.base[j * 4 + 3],
        0.2, on * blink * reach(z) * 0.9);
      }
    }
  }

  /** One step of the plan; fills `out` and returns it. */
  function step(input) {
    const {
      t, dt = 0, events = null, director = null, live = null, q = 1,
    } = input;
    cam = input.cam ?? cam;
    world = input.world ?? FLAT_WORLD;
    calm = Boolean(input.calm);
    level = Number.isFinite(input.level) ? input.level : 1;
    towerTitle = input.towerTitle === true;
    state.now = t;
    state.live = live;
    state.track = input.track ?? null;
    lights.n = 0;
    glyphs.n = 0;
    if (dt > 0) state.dens *= Math.exp(-dt / 2.5);
    if (live?.running && !live.silent && live.bands && dt > 0) {
      chromaStep(live.bands.left, live.bands.right, dt);
    }
    if (events) {
      for (const e of events) {
        if (e.type === 'beat') onBeat(e.beat, e.bpm);
        else if (e.type === 'section') onSection(e.section);
        else if (e.type === 'vj-title') startTitle();
        else if (e.type === 'kick' || e.type === 'snare' || e.type === 'hat') state.dens += 1;
      }
    }
    const frac = director ? director.beat - Math.floor(director.beat) : 0.5;
    writeBeatLights(t, frac);
    if (moment.numeral.on) writeNumeral(t);
    if (moment.beacons.on) writeBeacons(t, dt, live?.features ?? null, 0.3);
    if (moment.stars.on) writeStars(t);
    if (moment.genre.on) writeGenre(t);
    if (moment.horizon.on) writeHorizon(t);
    if (title.on) writeTitle(t);
    if (moment.ribbon.on) writeRibbon(t, live?.features?.loud ?? 0.4);
    const density = clamp(state.dens / 2.5 / 5) * clamp(q) * (calm ? 0.5 : 1);
    writeFireflies(t, density);
    return out;
  }

  return {
    out, reset, step, moments, keyOf, state, chroma: acc,
  };
}
