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
//   STAR_FONT, starsOf(label)   the key's letters as dots
//   keyName(note, minor)  `Am`, `C#`, `F#m`
//   genreText(track)      the genre line of a track of the page model, or ''
//   FLAT_WORLD            a straight river on flat ground (what a step has with no terrain)
//
// `step` input: `{ t, dt, cam, events, director, live, track, world, q, calm }`: `cam` the camera's
// place, `events` the conductor's events of this step, `director` its state, `live` (the feed's
// step: `features`, `bands`, `running`, `silent`) or none, `track` the page model's track or none,
// `world` the river's and the ground's functions, `q` the budget's particle share, `calm` whether the Motion level is not Full.

import { BANDS, bandCentreHz } from '../../../core/viz-model.js';

/** The plan's numbers. */
export const MARKS = Object.freeze({
  /** Capacities: lights (sprites) and glyph quads. */
  lights: 192,
  glyphs: 64,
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
});

/** The atlas's characters, in cell order (eight columns), and the cell of one. */
export const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ.-/#:·';
export const ATLAS = Object.freeze({ cols: 8, rows: 6, cell: 48 });
export const charIndex = (c) => CHARS.indexOf(c);

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** A hash of up to three integers, in [0, 1): the one source of the plan's randomness. */
export function hx(a, b = 0, c = 0) {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77)
    ^ Math.imul(c | 0, 0xc2b2ae3d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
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
export const keyName = (note, minor) => `${NOTES[((note % 12) + 12) % 12]}${minor ? 'm' : ''}`;

/** The chroma's range, Hz: a quarter tone under C2 to a quarter tone under C7. */
export const CHROMA_LO = 65.41 * 2 ** (-1 / 24);
export const CHROMA_HI = 2093 * 2 ** (-1 / 24);
/** How far the leading pitch class must stand over an even share to be a key. */
const KEY_CONF = 0.2;
/** The pitch class of each band's centre, -1 for a band the chroma leaves out: it counts whole
 * octaves, C2 (65.4 Hz) up to just under C7, so every pitch class has the same number of bands
 * (under it the bands are wider than a semitone, over it the harmonics blur). */
export const BAND_PC = new Int8Array(BANDS);
for (let i = 0; i < BANDS; i++) {
  const f = bandCentreHz(i);
  const pc = Math.round(12 * Math.log2(f / 440)) + 9;
  BAND_PC[i] = f < CHROMA_LO || f >= CHROMA_HI ? -1 : ((pc % 12) + 12) % 12;
}

/** The time constant of the chroma's slow mean, seconds. */
const CHROMA_S = 7;

/** The key's letters as dots: seven rows of five columns, a letter by name, `#` and `m`. */
export const STAR_FONT = Object.freeze({
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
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
  }));
  const acc = new Float32Array(12);
  const frameChroma = new Float32Array(12);
  const state = {
    seed: 0, sk: 0, section: 'intro', bpm: 120, first: -1, bar: 0, dens: 0, genreShown: false,
    ring: 0, now: 0, key: null, hold: 0, lastBeat: 0, live: null, track: null, trackSeen: null, genre: '',
  };
  let cam = { x: 0, y: 0, z: 0 };
  let world = FLAT_WORLD;
  let calm = false;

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
    frameChroma.fill(0);
    // the bands are dB-mapped, so every one has a high floor: what counts is what stands over the
    // frame's mean
    let mean = 0;
    let n = 0;
    for (let i = 0; i < BANDS; i++) {
      if (BAND_PC[i] < 0) continue;
      mean += Math.max(left[i], right[i]);
      n++;
    }
    mean /= n;
    for (let i = 0; i < BANDS; i++) {
      const pc = BAND_PC[i];
      if (pc < 0) continue;
      const w = Math.max(0, Math.max(left[i], right[i]) - mean);
      frameChroma[pc] += w * w;
    }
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

  function startNumeral(bar) {
    if (!canStart('numeral')) return;
    const z = cam.z - 78;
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
  }

  function startBeacons() {
    if (!canStart('beacons')) return;
    const z = cam.z - 110;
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
    m.z = cam.z - 85;
    m.x = world.riverX(m.z);
    m.y = 2.4;
    m.size = 3;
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
    const z = cam.z - 70 - hx(state.sk, n, 61) * 30;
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
    const i = lights.n++;
    lights.pos[i * 4] = x;
    lights.pos[i * 4 + 1] = y;
    lights.pos[i * 4 + 2] = z;
    lights.pos[i * 4 + 3] = hue;
    lights.size[i] = size;
    lights.lit[i] = lit > 1 ? 1 : lit;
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
    text, x, y, z, size, mode, hue, alpha, spread = 1, soft = 0, drift = 0, seed = 0,
  ) {
    if (alpha < 0.01) return;
    const n = text.length;
    const advance = size * 0.7 * spread;
    for (let i = 0; i < n; i++) {
      const ch = text[i];
      const cell = charIndex(ch);
      if (cell < 0 || glyphs.n >= MARKS.glyphs) continue;
      const k = glyphs.n++;
      const cx = x + (i - (n - 1) / 2) * advance + (hx(seed, i, 1) - 0.5) * 2 * drift * size;
      const cy = y + (hx(seed, i, 2) - 0.2) * drift * size;
      glyphs.g0[k * 4] = cx;
      glyphs.g0[k * 4 + 1] = cy;
      glyphs.g0[k * 4 + 2] = z;
      glyphs.g0[k * 4 + 3] = size;
      glyphs.g1[k * 4] = (cell % ATLAS.cols) / ATLAS.cols;
      glyphs.g1[k * 4 + 1] = 1 - (Math.floor(cell / ATLAS.cols) + 1) / ATLAS.rows;
      glyphs.g1[k * 4 + 2] = mode;
      glyphs.g1[k * 4 + 3] = soft;
      glyphs.g2[k * 4] = hue;
      glyphs.g2[k * 4 + 1] = alpha;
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
    const k = 1 - Math.exp(-dt * 12);
    for (let s = 0; s < 2; s++) {
      beacon.lvl[s] += (clamp((s === 0 ? targetL : targetR) * 1.4) - beacon.lvl[s]) * k;
      if (beacon.lvl[s] >= beacon.pk[s]) {
        beacon.pk[s] = beacon.lvl[s];
        beacon.hold[s] = 1.1;
      } else if ((beacon.hold[s] -= dt) < 0) {
        beacon.pk[s] = Math.max(beacon.lvl[s], beacon.pk[s] - dt * 0.5);
      }
      const x = s === 0 ? beacon.xl : beacon.xr;
      const g = (s === 0 ? beacon.gl : beacon.gr) + 0.5;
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
    // small and far: it also goes as it comes near
    const near = smooth(60, 130, cam.z - m.z);
    putText(m.text, m.x, m.y, m.z, m.size, 1, 1.2,
      envelope(a, m.life, 1, 2) * reach(m.z) * near * 0.8, 1, 0, 0, 0);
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
      const slot = cells[((c % MARKS.cells) + MARKS.cells) % MARKS.cells];
      if (slot.c !== c) {
        slot.c = c;
        for (let j = 0; j < MARKS.perCell; j++) {
          const z = -(c + hx(state.sk, c, 100 + j)) * MARKS.cell;
          const x = world.riverX(z) + (hx(state.sk, c, 120 + j) * 2 - 1) * 30;
          slot.base[j * 4] = x;
          slot.base[j * 4 + 1] = world.ground(x, z) + 0.7 + hx(state.sk, c, 140 + j) * 3.2;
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
        light(slot.base[j * 4] + Math.sin(t * 0.7 + ph) * 1.2, slot.base[j * 4 + 1]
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
    if (moment.ribbon.on) writeRibbon(t, live?.features?.loud ?? 0.4);
    const density = clamp(state.dens / 2.5 / 5) * clamp(q) * (calm ? 0.5 : 1);
    writeFireflies(t, density);
    return out;
  }

  return {
    out, reset, step, moments, keyOf, state, chroma: acc,
  };
}
