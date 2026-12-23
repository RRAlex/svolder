/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The type lens's feed (the pure half; the shader is tsl/lens-type.js): the track's title and artist as a few words at
// a time, set large on up to three lines, and the layout of those lines. The words change only on beat events: a snare
// cuts to the next words, every second bar start does the same when no snare came, a drop turns the layout over and a
// kick pops the type. A still, a frame of a seed, Still motion and a frame with no VJ carry none of the live track: they
// draw a fixed fixture title in a fixed layout that nothing moves.
//
//   TYPE                              the sizes
//   TEXT_STYLES                       the two text lens styles
//   FIXTURE                           `{ title, artist }`, the words a still draws
//   createGlyphFeed()                 `{ state, text, step(dt, input) }`: `state` is `{ n, kick, cut, cutSeed, role,
//                                     lay }` the shader reads (`n` the cells shown, 0 for none; `lay` 3 lines of
//                                     `[start, len, x0, y, hmax, w, align]`); `text` the cells of the shown words;
//                                     `input` is `{ live, level, events, title, artist, sd }` (`sd`: the seed of the
//                                     lens use showing the type, 0 to 1, -1 for none; it picks the layout and the size; `level`: the Motion level,
//                                     1 Full, 0.5 Calm, 0 Still; `live`: a frame of the live VJ, time passing or not; a
//                                     still never carries a VJ). A step allocates nothing.

import { titleGlyphs, TITLE_SPACE } from './marks-plan.js';

export const TYPE = Object.freeze({
  /** Lines at once, the values per line, the cells of the shown words, words kept, groups kept, cells per word. */
  lines: 3, per: 7, textMax: 36, words: 16, groups: 16, wordMax: 12,
  /** Where the lines and the ASCII ramps start in the shader's one array (the text starts at 0): a lens style reads one
   * uniform buffer, and the stage has a dozen. */
  layAt: 36, rampAt: 57,
  /** The kick's pop and the snare's cut fade at these rates (per second). */
  kickRate: 6, cutRate: 4,
  /** A group of words changes on a bar start (a beat that is a multiple of four) after this many bars with no snare. */
  holdBars: 2,
  /** Layouts the drop's turn cycles through. */
  layouts: 4,
});

/** The lens styles that set text: they take turns, one never twice in a row in a track. */
export const TEXT_STYLES = Object.freeze(['type', 'ascii']);

/** The words a still draws. */
export const FIXTURE = Object.freeze({ title: 'Midnight Run', artist: 'The Fixtures' });

/** Words per group, cycled; a track starts at a place of its own in it. */
const SIZES = [2, 1, 3, 1, 2, 1];

const scratch = new Uint8Array(96);
const hashOf = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

function createWords() {
  return {
    cells: new Float32Array(TYPE.words * TYPE.wordMax),
    len: new Uint8Array(TYPE.words),
    role: new Uint8Array(TYPE.words),
    count: 0,
    first: new Uint8Array(TYPE.groups),
    size: new Uint8Array(TYPE.groups),
    groups: 0,
  };
}

/** Add the words of `text` (role 0 the title, 1 the artist) to `W`. */
function addWords(W, text, role) {
  const n = titleGlyphs(text, scratch);
  let i = 0;
  while (i < n && W.count < TYPE.words) {
    while (i < n && scratch[i] === TITLE_SPACE) i++;
    let m = 0;
    const at = W.count * TYPE.wordMax;
    while (i < n && scratch[i] !== TITLE_SPACE) {
      if (m < TYPE.wordMax) W.cells[at + m++] = scratch[i];
      i++;
    }
    if (m > 0) {
      W.len[W.count] = m;
      W.role[W.count] = role;
      W.count++;
    }
  }
}

/** Fill `W` from a track and cut its words into groups of one to three of the same role. */
function fill(W, title, artist, offset) {
  W.count = 0;
  W.groups = 0;
  addWords(W, title, 0);
  addWords(W, artist, 1);
  let w = 0;
  let k = offset;
  while (w < W.count && W.groups < TYPE.groups) {
    let m = SIZES[k % SIZES.length];
    let j = 1;
    while (j < m && w + j < W.count && W.role[w + j] === W.role[w]) j++;
    m = j;
    W.first[W.groups] = w;
    W.size[W.groups] = m;
    W.groups++;
    w += m;
    k++;
  }
}

/** The layouts: 0 left and low, 1 centred, 2 right and high, 3 stepped. The middle of the block, the left edge (a
 * fraction of the width, the stepped one gains `STEP` a line), the alignment about it, the width the lines may take. */
const MID = Object.freeze([0.64, 0.5, 0.36, 0.5]);
const LEFT = Object.freeze([0.08, 0.5, 0.92, 0.08]);
const ALIGN = Object.freeze([0, 0.5, 1, 0]);
const WIDTH = Object.freeze([0.84, 0.84, 0.84, 0.62]);
const STEP = 0.22;

/** Line `k` of `n` in `layout`, at most `hmax` high, its cells `len` from `start` of the shown text. */
function place(lay, k, n, layout, hmax, start, len) {
  const at = k * TYPE.per;
  lay[at] = start;
  lay[at + 1] = len;
  lay[at + 2] = LEFT[layout] + (layout === 3 ? STEP * k : 0);
  lay[at + 3] = MID[layout] + (k - (n - 1) / 2) * 0.72 * hmax;
  lay[at + 4] = hmax;
  lay[at + 5] = WIDTH[layout];
  lay[at + 6] = ALIGN[layout];
}

export function createGlyphFeed() {
  const W = createWords();
  const text = new Float32Array(TYPE.textMax).fill(-1);
  const state = {
    n: 0, kick: 0, cut: 0, cutSeed: 0, role: 0, lay: new Float32Array(TYPE.lines * TYPE.per),
  };
  let title = null;
  let artist = null;
  let group = 0;
  let layout = 0;
  let layoutBase = 0;
  let bars = 0;
  let fixed = false;
  let useSd = -1;

  /** Write the shown group's words and lines into `state` and `text`. */
  function show() {
    state.lay.fill(0);
    text.fill(-1);
    state.n = 0;
    if (W.groups === 0) return;
    const g = group % W.groups;
    const first = W.first[g];
    const n = W.size[g];
    state.role = W.role[first];
    // a use (its seed `sd`) turns the layout and scales the lines by up to 12 % either way; the fixture has none
    const use = fixed || useSd < 0 ? 0 : Math.floor(useSd * TYPE.layouts);
    const scale = fixed || useSd < 0 ? 1 : 0.88 + 0.24 * ((useSd * 5.3) % 1);
    const hmax = (n === 1 ? 0.46 : n === 2 ? 0.36 : 0.28) * (state.role === 1 ? 0.6 : 1) * scale;
    let at = 0;
    for (let k = 0; k < n; k++) {
      const len = W.len[first + k];
      for (let i = 0; i < len; i++) text[at + i] = W.cells[(first + k) * TYPE.wordMax + i];
      place(state.lay, k, n, (layout + layoutBase + use) % TYPE.layouts, hmax, at, len);
      at += len;
    }
    state.n = at;
  }

  function setTrack(nextTitle, nextArtist, isFixture) {
    title = nextTitle;
    artist = nextArtist;
    fixed = isFixture;
    group = 0;
    layout = 0;
    bars = 0;
    layoutBase = isFixture ? 0 : hashOf(`${nextTitle}|${nextArtist}`) % TYPE.layouts;
    fill(W, nextTitle, nextArtist, isFixture ? 0 : hashOf(nextTitle) % SIZES.length);
    show();
  }

  return {
    state,
    text,
    step(dt, {
      live = false, level = 1, events = null, title: nextTitle = null, artist: nextArtist = null, sd = -1,
    }) {
      if (!live || !(level > 0)) {
        if (!fixed) setTrack(FIXTURE.title, FIXTURE.artist, true);
        state.kick = 0;
        state.cut = 0;
        state.cutSeed = 0;
        return state;
      }
      if (fixed || title !== (nextTitle ?? '') || artist !== (nextArtist ?? '')) {
        setTrack(nextTitle ?? '', nextArtist ?? '', false);
      }
      let moved = false;
      if (sd >= 0 && sd !== useSd) {
        useSd = sd;
        show();
      }
      if (events) {
        for (const e of events) {
          if (e.type === 'kick') {
            state.kick = level;
          } else if (e.type === 'snare') {
            moved = true;
            bars = 0;
            state.cut = level;
            state.cutSeed = (state.cutSeed + 1) % 997;
          } else if (e.type === 'section' && e.section === 'drop') {
            moved = true;
            layout = (layout + 1) % TYPE.layouts;
            state.cut = level;
            state.cutSeed = (state.cutSeed + 1) % 997;
          } else if (e.type === 'beat' && (e.beat ?? 0) % 4 === 0 && ++bars >= TYPE.holdBars) {
            moved = true;
            bars = 0;
          }
        }
      }
      if (moved) {
        group++;
        show();
      }
      state.kick *= Math.exp(-dt * TYPE.kickRate);
      if (state.kick < 0.01) state.kick = 0;
      state.cut *= Math.exp(-dt * TYPE.cutRate);
      if (state.cut < 0.01) state.cut = 0;
      return state;
    },
  };
}
