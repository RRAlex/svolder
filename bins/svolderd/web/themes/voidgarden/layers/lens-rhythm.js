/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lens in a rhythm passage (vj/rhythm.js): it plays the passage's cues. A passage has three looks, chosen long before it
// opens (so their style is compiled in time): two are the same shape at two places and sizes, the turn's is another shape, larger,
// in the middle. The style is one for the whole passage, so its colour holds and the places are the rhythm. A cue comes in by one of five ways and leaves faster than it came. Pure: the
// numbers are functions of the song's seed, the passage's number and the voice's strength; a step allocates nothing.
//
//   PLAY_STYLES, PLAY_SHAPES     the styles and shapes a passage may take: those that read at once, at full strength
//   STYLES_BY_SOUND, SHAPES_BY_DRUMS   the same in a row: from flat colour to fine grain as the sound gets brighter, from round to pointed as more
//                                drums fall
//   lookOf(h, no, detail, ear)   `[a, b, turn]`, each `{ style, shape, r, cx, cy, rot, sd }` (names; y up, r in heights); `ear`
//                                `{ heard, turns }` (by-ear.js), or null: the song's own order
//   createLensPlay(parts)        `{ plans, ready(rhythm, detail), play(st, twin, voice, dt, rung, aspect), stop(), styles }`: `plans` the sets of styles
//                                (a number per slot, -1 none) the coming passage draws, for the chain to compile ahead; `play`
//                                writes slot 1's state `st` (and `twin`, slot 2's, for a cue that splits); in a picture taller than wide
//                                (`aspect` under 1) the two places are one above the other

import { draw, entryOf } from '../vj/rhythm.js';
import { lerp, strideOf } from '../num.js';
import { along, chosen, createTurns } from '../by-ear.js';

/** The styles that read in a sixteenth from across a room: each turns its place into another light or another make at once. Not the
 * faint ones that only bend or shift the picture (echo, ripple, fisheye, swirl, split, colorsplit), no slow ones (trails, melt), none that
 * is harsh when it blinks (the black-and-white Ikeda, the text, the toon), no glitch style (they follow the snare) and not the
 * edge-tracing one (the city redraws for it). */
export const PLAY_STYLES = Object.freeze([
  'thermal', 'kaleidoscope', 'posterize', 'halftone', 'infrared', 'tunnel', 'duotone', 'mosaic', 'voronoi', 'emboss', 'mirror',
]);
/** The shapes with a clear edge. */
export const PLAY_SHAPES = Object.freeze(['circle', 'hexagon', 'triangle', 'band', 'star', 'diagonal', 'circle', 'shards']);
export const STYLES_BY_SOUND = Object.freeze([
  'duotone', 'thermal', 'infrared', 'posterize', 'mirror', 'tunnel', 'kaleidoscope', 'voronoi', 'mosaic', 'emboss', 'halftone',
]);
export const SHAPES_BY_DRUMS = Object.freeze(['circle', 'hexagon', 'band', 'diagonal', 'triangle', 'star', 'shards']);
/** The styles that fold a scene and need one with detail. */
const FOLDS = new Set(['kaleidoscope', 'mirror']);

const GROW = 0;
const IRIS = 1;
const SLICE = 2;
const FLICK = 3;
const SPLIT = 4;
/** The least strength at which a cue is drawn at all. */
const SEEN = 0.02;

/** In a picture taller than wide: a look's size by the picture's width, and its place to the side as one to the side and up. */
const UPRIGHT = Object.freeze({ r: 1.45, across: 0.4, up: 0.95 });

const TAU = Math.PI * 2;

/** The `n`-th of a list in an order of the song's own, with no repeat until all were taken. */
function nth(list, h, n, salt) {
  const len = list.length;
  const step = strideOf(len, draw(h, 1, salt));
  return list[(Math.floor(draw(h, 2, salt) * len) + n * step) % len];
}

function styleOf(h, n, detail) {
  let k = n;
  let style = nth(PLAY_STYLES, h, k, 40);
  while (detail < 0.5 && FOLDS.has(style)) style = nth(PLAY_STYLES, h, ++k + 7, 40);
  return style;
}

/** The name of `row` the music calls for, its order parted by the song's own. */
function byEar(row, at, h, no, salt, cat, turns) {
  const ranked = row.map((_, i) => nth(row, h, no + i, salt));
  return chosen(ranked, along(row, at), (name) => turns.since(cat, name));
}

/** The three looks of the passage `no`. */
export function lookOf(h, no, detail = 1, ear = null) {
  const u = (i) => draw(h, no, 20 + i);
  let style = styleOf(h, no, detail);
  let shape = nth(PLAY_SHAPES, h, no * 2, 41);
  let turn = nth(PLAY_SHAPES, h, no * 2 + 1, 41);
  if (ear) {
    const { heard, turns } = ear;
    style = byEar(STYLES_BY_SOUND.filter((name) => detail >= 0.5 || !FOLDS.has(name)), heard.bright, h, no, 40, 'style', turns);
    shape = byEar(SHAPES_BY_DRUMS, heard.dense, h, no, 41, 'shape', turns);
    turn = byEar(SHAPES_BY_DRUMS.filter((name) => name !== shape), heard.dense, h, no, 42, 'shape', turns);
  }
  if (turn === shape) turn = shape === 'circle' ? 'hexagon' : 'circle';
  const side = u(0) < 0.5 ? -1 : 1;
  const wide = 0.27 + 0.06 * u(1);
  const lift = 0.1 * (u(2) - 0.5);
  // a call on one side, its answer on the other: one larger, one smaller, not on one level
  const a = {
    style, shape, r: wide * 1.12, cx: 0.5 - side * (0.2 + 0.05 * u(3)), cy: 0.52 + lift, rot: TAU * u(4), sd: u(5),
  };
  const b = {
    style, shape, r: wide * 0.86, cx: 0.5 + side * (0.22 + 0.05 * u(6)), cy: 0.5 - lift + 0.08 * (u(7) - 0.5), rot: a.rot + Math.PI / 5, sd: a.sd,
  };
  const c = {
    style, shape: turn, r: wide * 1.3, cx: 0.5, cy: 0.52, rot: TAU * u(8), sd: u(9),
  };
  return [a, b, c];
}

/** `parts`: the lens's `STYLES`, `SHAPES`, `FORM_SHAPES`, `startForm` and `fitShape`, and `createForm`'s records come with the states. */
export function createLensPlay({
  STYLES, SHAPES, FORM_SHAPES, startForm, fitShape = () => {},
}) {
  const plans = [new Int8Array(3).fill(-1), new Int8Array(3).fill(-1)];
  const own = {
    no: -1, looks: null, coming: null, comingNo: -1, comingHash: 0, led: false, playing: -1, n: -1, amt: 0, style: null,
  };

  const turns = createTurns();
  function choose(h, no, detail, vj) {
    const heard = vj?.heard?.() ?? null;
    const looks = lookOf(h, no, detail, heard && { heard, turns });
    turns.see('style', looks[0].style);
    // (the turn's first: the passage's own shape is the one that must not come again at once)
    turns.see('shape', looks[2].shape);
    turns.see('shape', looks[0].shape);
    return looks;
  }

  /** Choose the coming passage's looks while the one before runs or rests, and say which styles it draws. */
  function ready(rhythm, detail, rung = 3, vj = null) {
    const h = rhythm.hash;
    const led = rhythm.nextLead === 'lens' || rhythm.nextAnswer === 'lens';
    if (rhythm.nextNo !== own.comingNo || h !== own.comingHash || led !== own.led) {
      if (own.coming && own.comingHash === h && rhythm.nextNo !== own.comingNo) { own.looks = own.coming; own.no = own.comingNo; }
      // (who leads it may change while it waits: the looks stay)
      if (rhythm.nextNo !== own.comingNo || h !== own.comingHash) own.coming = choose(h, rhythm.nextNo, detail, vj);
      own.comingNo = rhythm.nextNo;
      own.comingHash = h;
      own.led = led;
      plans[0].fill(-1);
      plans[1].fill(-1);
      if (led) {
        plans[0][0] = STYLES.indexOf(own.coming[0].style);
        // a cue that splits is drawn by two slots at once
        if (rung >= 2 && (entryOf(h, rhythm.nextNo) === SPLIT || entryOf(h, rhythm.nextNo, true) === SPLIT)) plans[1][0] = plans[1][1] = plans[0][0];
      }
    }
    if (rhythm.on && own.no !== rhythm.no) { own.looks = choose(h, rhythm.no, detail, vj); own.no = rhythm.no; }
  }

  /** Put a slot on the look `l`. */
  function dress(st, l) {
    st.name = l.style;
    st.shapeName = l.shape;
    st.style = STYLES.indexOf(l.style);
    st.shape = SHAPES.indexOf(l.shape);
    st.pure = 0;
    st.sd = l.sd;
    fitShape(st, l.shape, l.r, l.sd);
    startForm(st.form, FORM_SHAPES.includes(l.shape) ? l.shape : null, l.sd, 64);
    st.fold = 1;
  }

  /**
   * Draw the voice's cue into slot 1's state `st`; `twin` (slot 2's) takes the second half of a split where the budget's `rung`
   * draws two. A cue that is gone leaves both at nothing. `aspect`: the picture's width in heights.
   */
  function play(st, twin, voice, dt, rung, aspect = 1.6) {
    const a = voice.amp;
    twin.on = false;
    twin.amt = 0;
    if (a < SEEN || own.looks === null) {
      st.on = false;
      st.amt = 0;
      own.style = null;
      return;
    }
    const l = own.looks[voice.look];
    const way = voice.entry === SPLIT && rung < 2 ? GROW : voice.entry;
    if (voice.n !== own.n || own.playing !== own.no) {
      own.n = voice.n;
      own.playing = own.no;
      own.amt = 0;
      dress(st, l);
      if (way === SPLIT) dress(twin, l);
    }
    own.amt += dt;
    own.style = l.style;
    const side = l.cx < 0.5 ? -1 : 1;
    const upright = aspect < 1;
    const r = upright ? l.r * Math.min(1, aspect * UPRIGHT.r) : l.r;
    const cx = upright ? 0.5 + (l.cx - 0.5) * UPRIGHT.across : l.cx;
    const cy = upright ? 0.5 + (l.cx - 0.5) * UPRIGHT.up : l.cy;
    const grown = Math.max(a, 0.02);
    st.on = true;
    st.amt = 1;
    st.pulse = 0;
    st.ph = 0.35 * own.amt + l.sd * TAU;
    st.r = r * grown;
    st.cx = cx;
    st.cy = cy;
    st.rot = l.rot;
    if (way === IRIS) {
      // blades that turn as they open
      st.rot = l.rot + (1 - a) * 1.7 * side;
    } else if (way === SLICE) {
      // cut in along its own line
      st.r = r * lerp(0.55, 1, grown);
      st.rot = l.rot + (voice.out ? -0.2 : 0.35) * (1 - a);
      st.cx = cx + (1 - a) * (voice.out ? -side : side) * 0.85;
      st.cy = cy + (1 - a) * 0.18;
    } else if (way === FLICK) {
      // thrown in from its own side, and past its place on the beat
      st.r = r * lerp(0.8, 1, grown);
      st.cx = cx + (1 - a) * side * (voice.out ? -0.5 : 0.8);
      st.rot = l.rot + (1 - a) * 2.4 * side;
      if (voice.out) st.r = r * grown;
    } else if (way === SPLIT) {
      const far = 0.16 * a;
      st.r = r * 0.78 * grown;
      st.cx = cx - far;
      twin.on = true;
      twin.amt = 1;
      twin.pulse = 0;
      twin.ph = st.ph;
      twin.r = st.r;
      twin.rot = -st.rot;
      twin.cx = cx + far;
      twin.cy = cy;
    }
  }

  return {
    plans,
    ready,
    play,
    /** The passage is over: the next cue is a first one. */
    stop() { own.n = -1; own.playing = -1; own.style = null; },
    /** Whether the passage's cue on show splits over two slots. */
    splits: (voice, rung) => voice.entry === SPLIT && rung >= 2,
    get style() { return own.style; },
  };
}
