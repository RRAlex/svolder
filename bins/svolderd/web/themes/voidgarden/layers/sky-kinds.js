/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sky's tables: the moods (the sun's height and side, the haze, the fog, the cloud, the stars and
// the one sky effect a mood may turn on), the bags of moods each section type draws from, and the
// names of the palette programs, with the pure functions that read them, so the debug words
// (`sky:<mood>`, `program:<name>`) can name them without importing the layer.
//
//   MOODS, MOOD_FOR, START_MOODS, PROGRAMS   the tables
//   EFFECTS                     the numbers that turn on a sky effect, one mesh each
//   moodSlug(name)              a name as a word: `golden hour` is `golden-hour`
//   skyAsked(words), programAsked(words), isSkyWord(word)   the debug words' reading
//   programOf(seed, asked)      a seed's palette program, or the one a word asked for
//   effectShown(number, detail) whether an effect's mesh draws

import { hashStr, mulberry } from '../rng.js';

/** A name as a debug word: lower case, every run of other characters a dash. */
export const moodSlug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '');

/** The moods: the sun's height and side (from the heading), its strength and glow, the horizon's
 * lightness and saturation, the zenith's lightness, the fog, the mist, the cloud, the stars, a
 * storm's light (lit), the exposure, the ambient, and a moon (not a sun) when on. Five more numbers
 * turn on a sky effect, at most one a mood: `aur` the aurora's ribbons, `neb` the nebula's clouds,
 * `sun2` a second sun, `ecl` a dark disc over the sun with its corona, `blood` a red moon. */
const mood = (o) => ({ aur: 0, neb: 0, sun2: 0, ecl: 0, blood: 0, ...o });
export const MOODS = Object.freeze([
  mood({ name: 'dusk', el: 0.03, az: 0.12, sun: 1.2, glow: 1.2, hl: 0.34, hs: 0.55, zl: 0.1, fog: 0.004,
    mist: 0.3, cl: 0.25, st: 0.1, lit: 0, ex: 1.15, amb: 0.5, moon: 0 }),
  mood({ name: 'golden hour', el: 0.07, az: -0.05, sun: 1.5, glow: 1.4, hl: 0.4, hs: 0.6, zl: 0.16,
    fog: 0.0048, mist: 0.4, cl: 0.1, st: 0, lit: 0, ex: 1.05, amb: 0.6, moon: 0 }),
  mood({ name: 'night', el: 0.16, az: -0.4, sun: 0.3, glow: 0.5, hl: 0.1, hs: 0.45, zl: 0.025,
    fog: 0.0035, mist: 0.25, cl: 0.12, st: 1, lit: 0, ex: 1.6, amb: 0.35, moon: 1 }),
  mood({ name: 'storm', el: 0.1, az: 0.35, sun: 0.4, glow: 0.5, hl: 0.24, hs: 0.2, zl: 0.07,
    fog: 0.0065, mist: 0.5, cl: 0.95, st: 0, lit: 1, ex: 1.35, amb: 0.45, moon: 0 }),
  mood({ name: 'dawn', el: 0.015, az: -0.18, sun: 1, glow: 1.1, hl: 0.4, hs: 0.4, zl: 0.18,
    fog: 0.005, mist: 0.6, cl: 0.3, st: 0.05, lit: 0, ex: 1.15, amb: 0.6, moon: 0 }),
  mood({ name: 'overcast', el: 0.3, az: 0.05, sun: 0.5, glow: 0.4, hl: 0.36, hs: 0.18, zl: 0.26,
    fog: 0.0058, mist: 0.4, cl: 0.85, st: 0, lit: 0, ex: 1.2, amb: 0.75, moon: 0 }),
  // ribbons of light over a clear, starry night
  mood({ name: 'aurora', el: 0.12, az: -0.3, sun: 0.2, glow: 0.3, hl: 0.1, hs: 0.5, zl: 0.03,
    fog: 0.0035, mist: 0.2, cl: 0.04, st: 1, lit: 0, ex: 1.55, amb: 0.38, moon: 0, aur: 1 }),
  // the sun covered: a dark disc ringed by its corona, the day dimmed
  mood({ name: 'eclipse', el: 0.28, az: 0.1, sun: 0.35, glow: 0.3, hl: 0.14, hs: 0.3, zl: 0.04,
    fog: 0.005, mist: 0.2, cl: 0.08, st: 0.6, lit: 0, ex: 1.5, amb: 0.3, moon: 0, ecl: 1 }),
  // gas clouds lit from inside over the stars
  mood({ name: 'nebula', el: 0.14, az: 0.25, sun: 0.2, glow: 0.3, hl: 0.08, hs: 0.5, zl: 0.03,
    fog: 0.003, mist: 0.15, cl: 0, st: 1, lit: 0, ex: 1.6, amb: 0.36, moon: 0, neb: 1 }),
  // a thick coloured haze under a low, wide sun
  mood({ name: 'neon haze', el: 0.06, az: 0.2, sun: 0.8, glow: 1.6, hl: 0.3, hs: 0.8, zl: 0.12,
    fog: 0.0078, mist: 0.8, cl: 0.35, st: 0.25, lit: 0, ex: 1.2, amb: 0.65, moon: 0 }),
  // two suns, the second lower and to the side
  mood({ name: 'double sun', el: 0.09, az: -0.1, sun: 1.4, glow: 1.3, hl: 0.38, hs: 0.6, zl: 0.15,
    fog: 0.0045, mist: 0.3, cl: 0.12, st: 0, lit: 0, ex: 1.05, amb: 0.6, moon: 0, sun2: 1 }),
  // a red moon over a dim sky
  mood({ name: 'blood moon', el: 0.18, az: 0.3, sun: 0.45, glow: 0.6, hl: 0.12, hs: 0.55, zl: 0.03,
    fog: 0.005, mist: 0.35, cl: 0.3, st: 0.5, lit: 0, ex: 1.55, amb: 0.35, moon: 1, blood: 1 }),
]);

/** The moods a section can bring, by index into MOODS. */
export const MOOD_FOR = Object.freeze({
  intro: [0, 1, 4, 10, 6], build: [4, 5, 1, 0, 9, 8, 10], drop: [1, 0, 3, 2, 9, 7, 11, 6],
  break: [2, 5, 3, 4, 6, 8, 11],
});

/** The moods a seed may start in (a world's first mood, by index into MOODS): the warm, bright two.
 * The other moods arrive through the section bags; adding an index here opens the start to it (the
 * conductor's `kindsOf(seed).sky` names the start). */
export const START_MOODS = Object.freeze([0, 1]);

/** The palette programs, a seed picks one. */
export const PROGRAMS = Object.freeze([
  'complementary split', 'triadic neon', 'iridescent', 'spectral', 'warm/cool duotone',
  'night neon', 'analogous', 'monochrome', 'vapor', 'sunset ramp', 'tetradic',
]);

/** The numbers that turn on a sky effect (the aurora, the nebula, a second sun, an eclipse, a red
 * moon), each drawn by its own mesh. */
export const EFFECTS = Object.freeze(['aur', 'neb', 'sun2', 'ecl', 'blood']);

/** Whether the mesh of an effect whose number is `value` draws, with the budget's sky `detail`
 * (0 drops every effect): while the number is up, however many others are. */
export const effectShown = (value, detail) => detail > 0 && value > 0.01;

const MOOD_SLUGS = MOODS.map((m) => moodSlug(m.name));

/** The mood a debug word holds (`sky:golden-hour` gives `golden-hour`), or null. */
const skyWord = (w) => (w.startsWith('sky:') && MOOD_SLUGS.includes(w.slice(4)) ? w.slice(4) : null);
/** The palette program a debug word holds (`program:sunset-ramp` gives `sunset ramp`), or null. */
const programWord = (w) => (w.startsWith('program:')
  ? PROGRAMS.find((name) => moodSlug(name) === w.slice(8)) ?? null : null);

/** Whether `w` is a sky or a program word. */
export const isSkyWord = (w) => skyWord(w) !== null || programWord(w) !== null;
/** The first held mood's word among `words`, or null. */
export const skyAsked = (words) => words.map(skyWord).find((v) => v !== null) ?? null;
/** The first held program's name among `words`, or null. */
export const programAsked = (words) => words.map(programWord).find((v) => v !== null) ?? null;

/** The palette program of `seed`: `asked` (a name from PROGRAMS) when it is one, else the seed's pick. */
export const programOf = (seed, asked) => (PROGRAMS.includes(asked) ? asked
  : PROGRAMS[Math.floor(mulberry(hashStr(`program:${seed}`))() * PROGRAMS.length)]);
