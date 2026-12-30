/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Ideas for a scene's colours. palette.js (`sceneColours`) drafts a set of its own for every scene from them: a kind of set
// (how far its colours stand apart, how light and how strong they are), turned to the cover, moved a little everywhere, and
// a way of using colour (which of them are strong, pale or nearly gone). Data only: nothing here is worn as it stands.
//
//   KINDS   one row a kind: `name`; `colours`, four `[L, C, h]` in OKLCH: a wide one, its counterpart, a centre piece's and the
//           small lights'; `dark`, the shadow under them; `turn`, how far (degrees) the whole set may be turned round the
//           wheel to meet the cover (a print's inks and a sunset are known by their hues and hardly turn; 180 is any way);
//           `feel`, the music it leans to: -1 quiet, 0 any, 1 loud
//   WAYS    one row a way of using colour: `name`; `use`, for the four colours `[l, c]`: what is added to the lightness and
//           what the chroma is multiplied by; `lights`, the least chroma of the small lights; `dark`, added to the shadow's
//           lightness; `run`, the hues walk round the wheel in even steps from the first; `feel` as above; `lands`, the
//           kinds of world it suits most

const kind = (name, colours, dark, turn, feel) => Object.freeze({
  name, colours: Object.freeze(colours.map((c) => Object.freeze(c))), dark: Object.freeze(dark), turn, feel,
});

export const KINDS = Object.freeze([
  kind('print', [[0.8, 0.14, 200], [0.64, 0.26, 350], [0.92, 0.18, 105], [0.97, 0.01, 100]], [0.13, 0.03, 290], 20, 1),
  kind('split', [[0.7, 0.17, 250], [0.76, 0.17, 60], [0.72, 0.18, 25], [0.93, 0.06, 85]], [0.15, 0.06, 265], 180, 0),
  kind('four', [[0.66, 0.18, 295], [0.8, 0.15, 160], [0.74, 0.18, 40], [0.88, 0.16, 100]], [0.14, 0.06, 285], 180, 0),
  kind('stranger', [[0.62, 0.17, 265], [0.7, 0.16, 235], [0.8, 0.13, 205], [0.78, 0.18, 55]], [0.14, 0.06, 262], 180, 0),
  kind('pairs', [[0.68, 0.22, 5], [0.78, 0.15, 175], [0.82, 0.16, 85], [0.6, 0.19, 280]], [0.14, 0.05, 330], 180, 0),
  kind('golden', [[0.84, 0.16, 85], [0.72, 0.18, 40], [0.58, 0.19, 350], [0.45, 0.17, 290]], [0.15, 0.07, 280], 20, 0),
  kind('white', [[0.94, 0.03, 230], [0.74, 0.11, 225], [0.55, 0.13, 250], [0.72, 0.21, 35]], [0.11, 0.03, 250], 180, -1),
  kind('poster', [[0.63, 0.24, 28], [0.52, 0.21, 262], [0.88, 0.18, 95], [0.96, 0.02, 90]], [0.14, 0.05, 265], 18, 1),
  kind('neon', [[0.89, 0.24, 130], [0.67, 0.27, 355], [0.62, 0.22, 255], [0.9, 0.12, 195]], [0.09, 0.03, 280], 180, 1),
  kind('sorbet', [[0.85, 0.1, 50], [0.88, 0.1, 165], [0.76, 0.12, 305], [0.94, 0.05, 95]], [0.24, 0.08, 270], 180, -1),
  kind('velvet', [[0.55, 0.1, 210], [0.5, 0.17, 15], [0.8, 0.13, 80], [0.9, 0.05, 85]], [0.13, 0.04, 220], 45, -1),
  kind('shell', [[0.82, 0.12, 190], [0.76, 0.13, 270], [0.8, 0.14, 335], [0.9, 0.1, 120]], [0.17, 0.05, 260], 180, 0),
]);

const way = (name, use, {
  lights = 0, dark = 0, run = false, feel = 0, lands = [],
} = {}) => Object.freeze({
  name, use: Object.freeze(use.map((u) => Object.freeze(u))), lights, dark, run, feel, lands: Object.freeze(lands),
});

export const WAYS = Object.freeze([
  // two big fields and a spark
  way('fields', [[0, 1], [0, 1], [0.02, 1], [0, 1]], { lands: ['ground', 'sky', 'mirror'] }),
  // everything strong, on the deepest shadow
  way('blaze', [[0.02, 1.25], [0.01, 1.2], [0.03, 1.2], [0, 1.3]], { dark: -0.04, feel: 1, lands: ['grid', 'data', 'tunnel'] }),
  // small strong colours on near black
  way('jewels', [[-0.16, 0.7], [-0.2, 0.75], [0.05, 1.3], [0, 1.5]], {
    lights: 0.13, dark: -0.05, feel: 0.4, lands: ['space', 'underwater', 'tunnel', 'data'],
  }),
  // almost white, one strong colour
  way('pale', [[0.2, 0.28], [0.1, 0.5], [0, 1.25], [0.05, 0.6]], { dark: 0.06, feel: -0.8, lands: ['sky', 'ground', 'mirror'] }),
  // colour only in the lights
  way('lamps', [[-0.06, 0.16], [-0.1, 0.24], [0.04, 1.25], [0, 1.4]], {
    lights: 0.15, dark: -0.03, feel: -0.2, lands: ['ground', 'grid', 'mirror', 'space'],
  }),
  // low and deep, the lights pale
  way('dusk', [[-0.13, 0.9], [-0.18, 0.95], [-0.02, 1], [0.05, 0.7]], { feel: -0.6, lands: ['underwater', 'sky', 'ground'] }),
  // one light field against one deep one
  way('halves', [[0.14, 0.8], [-0.19, 1.1], [0.02, 1.1], [0, 1.2]], { feel: 0.3, lands: ['mirror', 'grid', 'sky'] }),
  // a slow walk round the wheel, near to far
  way('run', [[0.02, 1.1], [-0.06, 1.05], [0.06, 1.1], [0, 1.2]], { lights: 0.1, run: true, lands: ['underwater', 'space', 'tunnel', 'sky'] }),
]);
