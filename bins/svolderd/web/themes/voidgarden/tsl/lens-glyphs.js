/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The text lens's style in TSL (the glyphs style of tsl/lens.js): a grid of letters over the lens's shape in three
// cell sizes (a big cell where the picture is bright, a small one in the shadows), each cell a character of the marks
// layer's signed-distance atlas. A row is a line of code symbols or, in the live view, a line of the track's title and
// artist; a use is either text over the dimmed picture or a cut-out where the picture shows only inside the letters
// (from the use's seed). Blocks of rows slip sideways on a snare, on a drop the grid turns into wide lines that scroll
// across; along every row a bright head types on, its newest letter white with a coloured fringe.
//
//   createGlyphUniforms(T, S, atlas)   `{ atlas, text, n, slip, slipSeed, sweep, sweepPh, set(feed) }`: the style's
//                                      uniforms (`feed` from layers/glyph-lens.js `createGlyphFeed().state`/`.text`)
//   glyphsStyle(env)                   writes the style into `env.lc` and `env.sa`: `S`, `lib`, `u`, `G` (the uniforms),
//                                      `seed` (the use's), `sp` (the pixel, y down, 0 at the top), `res`, `px`, `sceneTex`,
//                                      `at`, `lum`, `toned`, `lc`, `sa`, `ink`, `white`, `wrap`
//
// y convention: `sp` and the picture's uv are y down (0 at the top of the picture); the atlas rows run up, so a cell's
// own y is flipped (`1 - fract(...)`) and the letters stand upright.

import { ATLAS, CHARS } from '../layers/marks-plan.js';
import { GLYPH } from '../layers/glyph-lens.js';

/** The first punctuation cell of the atlas (after the digits and the letters) and how many there are. */
const PUNCT_AT = 36;
const PUNCT = CHARS.length - PUNCT_AT;

/** The cell's smallest size in pixels at the reference height (the style scales with the drawing buffer through `px`). */
const CELL = [8, 12];

/** The brightness over which a cell grows to the big size, to the middle one. */
const BIG_OVER = 0.6;
const MID_OVER = 0.33;

/** The glyph's window in its atlas cell (the face's own margins around a letter). */
const WINDOW = [0.52, 0.64];

/** The columns a typing head runs along before it starts over, and the trail it leaves. */
const RUN = 56;
const TRAIL = 12;

export function createGlyphUniforms(T, S, atlas = null) {
  const { uniform, uniformArray } = S;
  const text = uniformArray(new Array(GLYPH.textMax).fill(-1), 'float');
  const g = {
    atlas,
    text,
    n: uniform(0),
    slip: uniform(0),
    slipSeed: uniform(0),
    sweep: uniform(0),
    sweepPh: uniform(0),
    /** Copy a feed's state and cells in (the node's `array` is read each frame). */
    set(state, cells) {
      g.n.value = state.n;
      g.slip.value = state.slip;
      g.slipSeed.value = state.slipSeed;
      g.sweep.value = state.sweep;
      g.sweepPh.value = state.sweepPh;
      if (state.n > 0) for (let i = 0; i < GLYPH.textMax; i++) text.array[i] = cells[i];
    },
  };
  return g;
}

export function glyphsStyle(env) {
  const {
    S, lib, u, G, seed, sp, res, px, sceneTex, at, lum, toned, lc, sa, ink, white, wrap,
  } = env;
  const {
    vec2, vec3, float, mix, clamp, floor, fract, step, smoothstep, mod, select, If, sqrt, max, abs,
  } = S;
  const lvAt = (p) => sqrt(lum(at(sceneTex, vec2(wrap(p.x), wrap(p.y))).rgb)).mul(1.3);
  const base = vec2(px.mul(CELL[0]), px.mul(CELL[1]));

  // rows in blocks of four small rows (one big row): a snare slips some blocks, a drop scrolls all of them
  const blk = floor(sp.y.div(base.y.mul(4)));
  const slipOn = step(0.45, lib.h13(vec3(blk, G.slipSeed, 3.1)));
  const slipDir = lib.h13(vec3(blk, G.slipSeed, 7.7)).sub(0.5).mul(2);
  const scrollDir = select(lib.h13(vec3(blk, seed.mul(19), 9.3)).greaterThan(0.5), float(1), float(-1));
  const shift = slipDir.mul(slipOn).mul(G.slip).mul(base.x).mul(10)
    .add(scrollDir.mul(G.sweepPh).mul(base.x));
  const spx = vec2(sp.x.add(shift), sp.y);
  // a drop's lines are up to twice as wide, easing back with the sweep
  const wide = smoothstep(0, 0.35, G.sweep);
  const bw = vec2(base.x.mul(wide.add(1)), base.y);

  /** The uv of the centre of the cell of size `k` (in small cells) under the pixel, the slip taken back out. */
  const centreOf = (cs) => floor(spx.div(cs)).add(0.5).mul(cs).sub(vec2(shift, 0)).div(res);
  const lB = lvAt(centreOf(bw.mul(4)));
  const lM = lvAt(centreOf(bw.mul(2)));
  const k = select(lB.greaterThan(BIG_OVER), float(4), select(lM.greaterThan(MID_OVER), float(2), float(1)));
  const cs = bw.mul(k);
  const cell = floor(spx.div(cs));
  const lvl = lB.toVar();
  If(k.lessThan(3), () => {
    If(k.lessThan(1.5), () => {
      lvl.assign(lvAt(centreOf(cs)));
    }).Else(() => {
      lvl.assign(lM);
    });
  });

  // what the cell shows: a symbol (a dim cell leans to punctuation) or, on a text row, a letter of the line
  const hC = lib.h13(vec3(cell.x, cell.y, k.mul(7).add(seed.mul(31))));
  const rowH = lib.h11(cell.y.mul(1.31).add(k.mul(17)).add(seed.mul(23)));
  const tick = floor(u.gt.mul(2.5).add(hC.mul(5)));
  const hT = lib.h13(vec3(cell.x, cell.y, tick.mul(1.7).add(k)));
  const hI = fract(hT.mul(13.7));
  const dim = step(lvl.mul(1.3).add(0.12), hT);
  const symbol = select(dim.greaterThan(0.5),
    float(PUNCT_AT).add(floor(hI.mul(PUNCT))), floor(hI.mul(PUNCT_AT)));
  const n = max(G.n, 1);
  const textRow = step(rowH, float(0.3).add(G.sweep.mul(0.65))).mul(step(0.5, G.n));
  const at0 = mod(cell.x.add(floor(rowH.mul(n))).add(1000), n);
  const letter = G.text.element(S.int(at0));
  const isText = textRow.greaterThan(0.5);
  const gap = isText.and(letter.lessThan(-0.5));
  const idx = select(isText, max(letter, 0), symbol);

  // the glyph: its distance in the atlas, read in a window of the cell
  const f = vec2(fract(spx.x.div(cs.x)), float(1).sub(fract(spx.y.div(cs.y))));
  const col = mod(idx, ATLAS.cols);
  const row = floor(idx.div(ATLAS.cols));
  const wnd = (fx) => vec2(
    col.add(float(0.5).add(fx.sub(0.5).mul(WINDOW[0]))).div(ATLAS.cols),
    float(ATLAS.rows - 1).sub(row).add(float(0.5).add(f.y.sub(0.5).mul(WINDOW[1]))).div(ATLAS.rows),
  );
  const dist = (fx) => (G.atlas ? S.texture(G.atlas, wnd(fx)).r : float(0));
  const edge = (d) => smoothstep(float(0.42).sub(lvl.mul(0.1)), 0.52, d);
  const open = select(gap, float(0), float(1));
  const cover = edge(dist(f.x)).mul(open).toVar();

  // along a row a head types on: the newest letter white with a coloured fringe, a fading trail behind it
  const speed = float(5).add(rowH.mul(6));
  const head = mod(floor(u.time.mul(speed).add(rowH.mul(40))), RUN);
  const age = mod(head.sub(mod(cell.x, RUN)).add(RUN), RUN);
  const trail = clamp(float(1).sub(age.div(TRAIL)), 0, 1);
  const isHead = step(age, 0.5);
  const cv3 = vec3(cover, cover, cover).toVar();
  If(isHead.greaterThan(0.5), () => {
    const fringe = float(0.09);
    cv3.assign(vec3(edge(dist(f.x.sub(fringe))).mul(open), cover, edge(dist(f.x.add(fringe))).mul(open)));
  });
  const along = abs(fract(cell.x.mul(0.017).add(hC.mul(0.3))).mul(2).sub(1));
  const inkCol = mix(u.colA, u.colB, along).mul(float(0.55).add(trail.mul(0.9)).add(lvl.mul(0.3)));
  const fg = mix(inkCol, white, isHead.mul(0.85)).mul(1.25);

  // over: the letters on the dimmed picture; cut-out: the picture shows only inside the letters
  const cut = step(fract(seed.mul(17.3).add(0.37)), 0.4);
  const over = mix(toned.mul(0.5), fg, cv3.mul(0.9));
  const hole = mix(toned.mul(0.06).add(ink), toned.mul(1.3).add(fg.mul(0.15)), cv3);
  lc.assign(select(cut.greaterThan(0.5), hole, over));
  sa.assign(0.96);
}
