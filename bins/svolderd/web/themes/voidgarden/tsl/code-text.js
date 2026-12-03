/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Shared shader parts of the worlds' looks (the tunnel's data wall, the data world's streams and cubes, the journey
// cover's glyphs): a colour made of three float uniforms, a cheap 2D hash, and a cell of code, a character of the marks
// layer's atlas with the kind of token it belongs to.
//
//   colourUniform(S, rgb)      -> `{ r, g, b, node, set(linearRgb) }`: a vec3 node of three float uniforms (no vector
//                                 value type needed), written in place with `set`
//   hash21(S, x, y)            a number 0 to 1 from a cell's two coordinates (a sine hash: small whole numbers only)
//   codeCell(S, atlas, id, f, tick, soft, opts)
//                              -> `{ cover, kind }` for the cell `id` (vec2, whole numbers: x the column of the line, y
//                                 the line) at `f` (vec2, 0 to 1 across the cell, y up): `cover` the glyph's coverage
//                                 0 to 1 and `kind` 0 a keyword, 1 a number, 2 a comment, 3 a name, 4 punctuation; a
//                                 line is a comment with the chance `opts.comment` (its first two characters `//`),
//                                 runs `opts.min` to `opts.max` characters, and is made of tokens of five cells:
//                                 `tick` changes the characters (the cell's own count of changes)
//   KIND_LIGHT                 the brightness of each kind `[keyword, number, comment, name, punctuation]`
//   inkOf(S, kind, cols)       the colour of a kind from `cols` (`{ a, b, c }` vec3 nodes): keywords the first colour,
//                                 numbers the third, comments the second dimmed, names the two mixed, punctuation pale

import { ATLAS, CHARS } from '../layers/marks-plan.js';

export const KIND_LIGHT = Object.freeze([1, 0.95, 0.38, 0.62, 0.55]);

export function colourUniform(S, rgb = [1, 1, 1]) {
  const r = S.uniform(rgb[0]);
  const g = S.uniform(rgb[1]);
  const b = S.uniform(rgb[2]);
  return {
    r, g, b, node: S.vec3(r, g, b),
    set(v) { r.value = v[0]; g.value = v[1]; b.value = v[2]; },
  };
}

export const hash21 = (S, x, y) => S.fract(S.sin(x.mul(127.1).add(y.mul(311.7))).mul(43758.5453));

const DIGIT_AT = 0;
const LETTER_AT = 10;
const LETTERS = 26;
const PUNCT_AT = 36;
const PUNCT = CHARS.length - PUNCT_AT;
const SLASH = CHARS.indexOf('/');

export function codeCell(S, atlas, id, f, tick, soft, opts = {}) {
  const {
    float, vec2, floor, mod, select, smoothstep, max,
  } = S;
  const comment = opts.comment ?? 0.14;
  const lo = opts.min ?? 4;
  const hi = opts.max ?? 22;
  const line = id.y;
  const col = id.x;
  const lineHash = hash21(S, line, float(7.3));
  const isComment = lineHash.lessThan(comment);
  const length = floor(hash21(S, line, float(2.1)).mul(hi - lo).add(lo));
  const indent = floor(hash21(S, line, float(5.9)).mul(3)).mul(2);
  const at = col.sub(indent);
  const inside = at.greaterThanEqual(0).and(at.lessThan(length));
  const token = floor(at.div(5));
  const tokenHash = hash21(S, token.add(line.mul(13)), float(3.7));
  const kind = select(isComment, float(2), select(tokenHash.lessThan(0.2), float(0), select(tokenHash.lessThan(0.34), float(1),
    select(tokenHash.lessThan(0.42), float(4), float(3)))));
  const pick = hash21(S, at.add(tick.mul(17)), line.add(tick.mul(5)));
  // the character by kind: keywords and names are letters (names also digits), numbers digits, punctuation its marks
  const letter = floor(pick.mul(LETTERS)).add(LETTER_AT);
  const digit = floor(pick.mul(10)).add(DIGIT_AT);
  const name = floor(pick.mul(36));
  const punct = floor(pick.mul(PUNCT)).add(PUNCT_AT);
  const body = select(kind.lessThan(0.5), letter, select(kind.lessThan(1.5), digit, select(kind.lessThan(2.5), letter,
    select(kind.lessThan(3.5), name, punct))));
  const idx = select(isComment.and(at.lessThan(2)), float(SLASH), body);
  const c = mod(idx, ATLAS.cols);
  const r = floor(idx.div(ATLAS.cols));
  const uvAt = vec2(c.add(f.x).div(ATLAS.cols), float(ATLAS.rows - 1).sub(r).add(f.y).div(ATLAS.rows));
  const d = S.texture(atlas, uvAt).r;
  const edge = smoothstep(float(0.5).sub(soft.mul(0.45)).sub(0.04), float(0.54).add(soft.mul(0.1)), d);
  return { cover: select(inside, edge, float(0)), kind, line: max(lineHash, 0) };
}

export function inkOf(S, kind, cols) {
  const { mix, select, float, vec3 } = S;
  const pale = vec3(0.85, 0.9, 0.95);
  return select(kind.lessThan(0.5), cols.a, select(kind.lessThan(1.5), mix(cols.c, vec3(1, 1, 1), 0.35),
    select(kind.lessThan(2.5), cols.b.mul(KIND_LIGHT[2]), select(kind.lessThan(3.5), mix(cols.a, cols.b, 0.5).mul(float(KIND_LIGHT[3])),
      pale.mul(KIND_LIGHT[4])))));
}
