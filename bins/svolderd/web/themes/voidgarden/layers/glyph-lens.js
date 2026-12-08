/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The text lens's live feed (the pure half; the shader is tsl/lens-glyphs.js): the track's title and artist as atlas
// cells, a row slip that a snare kicks, and a sweep that a drop starts. Everything here is live input: a still, a
// frame of a seed, Still motion and a frame with no VJ carry none of it (the text count is 0, the slip and the sweep
// are 0), so the seeded picture shows code symbols only.
//
//   GLYPH                          the sizes and rates
//   glyphText(title, artist, out)  the text line as atlas cells into `out` (a Float32Array of `GLYPH.textMax`, a
//                                  gap as -1): the title, a gap, the artist, a gap; returns the cells written (0 for none)
//   createGlyphFeed()              `{ state, text, step(dt, input) }`: `state` is `{ n, slip, slipSeed, sweep,
//                                  sweepPh }` the shader reads; `input` is `{ live, level, events, title, artist }`
//                                  (`level`: the Motion level, 1 Full, 0.5 Calm, 0 Still; `live`: a frame of the live VJ,
//                                  time passing or not; a still never carries a VJ). Nothing allocates in a step.

import { titleGlyphs, TITLE_SPACE } from './marks-plan.js';

export const GLYPH = Object.freeze({
  /** The cells of the line, the title's and the artist's share of them, and the gap between and after. */
  textMax: 48, titleMax: 24, artistMax: 20, gap: 2,
  /** A snare's slip fades at this rate (per second); a drop's sweep at this one, and its rows scroll at `sweepSpeed` cells a second at full. */
  slipRate: 5, sweepRate: 0.7, sweepSpeed: 22,
});

const scratch = new Uint8Array(GLYPH.titleMax);

/** Write `n` cells of `scratch` (at most `max`, cut back to a whole word) at `out[at...]`; returns the new end. */
function put(out, at, n, max) {
  let m = Math.min(n, max);
  if (n > max && scratch[m] !== TITLE_SPACE) {
    let j = m - 1;
    while (j > 0 && scratch[j] !== TITLE_SPACE) j--;
    if (j > 0) m = j;
  }
  while (m > 0 && scratch[m - 1] === TITLE_SPACE) m--;
  for (let i = 0; i < m; i++) out[at + i] = scratch[i] === TITLE_SPACE ? -1 : scratch[i];
  return at + m;
}

export function glyphText(title, artist, out) {
  let at = 0;
  const t = titleGlyphs(title, scratch);
  if (t > 0) {
    at = put(out, at, t, GLYPH.titleMax);
    for (let i = 0; i < GLYPH.gap; i++) out[at++] = -1;
  }
  const a = titleGlyphs(artist, scratch);
  if (a > 0) {
    const was = at;
    at = put(out, at, a, GLYPH.artistMax);
    if (at > was) for (let i = 0; i < GLYPH.gap; i++) out[at++] = -1;
    else at = was;
  }
  for (let i = at; i < out.length; i++) out[i] = -1;
  return at;
}

export function createGlyphFeed() {
  const text = new Float32Array(GLYPH.textMax).fill(-1);
  const state = { n: 0, slip: 0, slipSeed: 0, sweep: 0, sweepPh: 0 };
  let title = null;
  let artist = null;
  let made = false;
  return {
    state,
    text,
    step(dt, {
      live = false, level = 1, events = null, title: nextTitle = null, artist: nextArtist = null,
    }) {
      if (!live || !(level > 0)) {
        state.n = 0;
        state.slip = 0;
        state.slipSeed = 0;
        state.sweep = 0;
        state.sweepPh = 0;
        made = false;
        return state;
      }
      if (title !== (nextTitle ?? '') || artist !== (nextArtist ?? '') || !made) {
        made = true;
        title = nextTitle ?? '';
        artist = nextArtist ?? '';
        state.n = glyphText(title, artist, text);
      }
      if (events) {
        for (const e of events) {
          if (e.type === 'snare') {
            state.slip = level;
            state.slipSeed = (state.slipSeed + 1) % 997;
          } else if (e.type === 'section' && e.section === 'drop') {
            state.sweep = level;
          }
        }
      }
      state.slip *= Math.exp(-dt * GLYPH.slipRate);
      if (state.slip < 0.01) state.slip = 0;
      state.sweep *= Math.exp(-dt * GLYPH.sweepRate);
      if (state.sweep < 0.01) state.sweep = 0;
      state.sweepPh = (state.sweepPh + dt * state.sweep * GLYPH.sweepSpeed) % 4096;
      return state;
    },
  };
}
