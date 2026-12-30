/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sky's tables: the moods (the sun's height and side, the haze, the fog, the cloud, the stars and
// the one sky effect a mood may turn on), the bags of moods each section type draws from, and the
// names of the palette programs, with the pure functions that read them, so the debug words
// (`sky:<mood>`, `program:<name>`) can name them without importing the layer.
//
//   MOODS, MOOD_FOR, START_MOODS, PROGRAMS   the tables
//   NOT_AT_SEA                  the mood no world under water has
//   EFFECTS                     the numbers that turn on a sky effect, one mesh each
//   moodSlug(name)              a name as a word: `golden hour` is `golden-hour`
//   skyAsked(words), programAsked(words), isSkyWord(word)   the debug words' reading
//   programOf(seed, asked)      a seed's palette program, or the one a word asked for
//   effectShown(number, detail) whether an effect's mesh draws
//   TRIPS                       the ways the light may travel over a part of the song
//   tripOf(seed, part)          the one of the `part`-th part of the visit `seed` (never the part before's)
//   TRIPS_BY_SOUND              their names from a dull sound to a bright one: the light goes, comes, stays, falls across, breaks through
//   createWays(ctx)             `(light, live, leans) => trip`: the way of the part `light` (`{ seed, part, trip, still }`, the trip the part before's) is in, by how
//                               bright the sound is and from the side `leans` that is louder (by-ear.js); `tripOf` while the song is not known and in
//                               a still. What the scene that is coming (`live` false) was given, the visit that follows has too
//   tripNamed(name, side)       that one, the sun on the side `side` (1 right, -1 left) of the way
//   tripAt(trip, t, out)        where that light is `t` seconds into the part: what it adds to the sun's side and height, its
//                               share of the sky's strength and of the sun's, how far the horizon has gone to the middle sky's
//                               colour, and what it adds to the cloud
//   depthOf(seed)               how strongly the visit's land steps from near to far: `{ mid, far, from, side, way }`, the side a dark
//                               scene's light goes to and which part takes a second colour where all is of one hue

import { hashStr, mulberry, shuffle } from '../rng.js';
import { along, heardOf, sideOf } from '../by-ear.js';
import { smooth } from '../num.js';

/** A name as a debug word: lower case, every run of other characters a dash. */
export const moodSlug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '');

/** The moods: the sun's height and side (from the heading), its strength and glow, the horizon's
 * lightness and saturation, the zenith's lightness, the fog, the mist, the cloud, the stars, a
 * storm's light (lit), the ambient, and a moon (not a sun) when on. Five more numbers
 * turn on a sky effect, at most one a mood: `aur` the aurora's ribbons, `neb` the nebula's clouds,
 * `sun2` a second sun, `ecl` a dark disc over the sun with its corona, `blood` a red moon. */
const mood = (o) => ({ aur: 0, neb: 0, sun2: 0, ecl: 0, blood: 0, ...o });
export const MOODS = Object.freeze([
  mood({ name: 'dusk', el: 0.03, az: 0.12, sun: 1.2, glow: 1.2, hl: 0.34, hs: 0.55, zl: 0.1, fog: 0.004,
    mist: 0.3, cl: 0.25, st: 0.1, lit: 0, amb: 0.5, moon: 0 }),
  mood({ name: 'golden hour', el: 0.07, az: -0.05, sun: 1.5, glow: 1.4, hl: 0.4, hs: 0.6, zl: 0.16,
    fog: 0.0048, mist: 0.4, cl: 0.1, st: 0, lit: 0, amb: 0.6, moon: 0 }),
  mood({ name: 'night', el: 0.16, az: -0.4, sun: 0.3, glow: 0.5, hl: 0.1, hs: 0.45, zl: 0.025,
    fog: 0.0035, mist: 0.25, cl: 0.12, st: 1, lit: 0, amb: 0.35, moon: 1 }),
  mood({ name: 'storm', el: 0.1, az: 0.35, sun: 0.4, glow: 0.5, hl: 0.24, hs: 0.2, zl: 0.07,
    fog: 0.0065, mist: 0.5, cl: 0.95, st: 0, lit: 1, amb: 0.45, moon: 0 }),
  mood({ name: 'dawn', el: 0.015, az: -0.18, sun: 1, glow: 1.1, hl: 0.4, hs: 0.4, zl: 0.18,
    fog: 0.005, mist: 0.6, cl: 0.3, st: 0.05, lit: 0, amb: 0.6, moon: 0 }),
  mood({ name: 'overcast', el: 0.3, az: 0.05, sun: 0.5, glow: 0.4, hl: 0.36, hs: 0.18, zl: 0.26,
    fog: 0.0058, mist: 0.4, cl: 0.85, st: 0, lit: 0, amb: 0.75, moon: 0 }),
  // ribbons of light over a clear, starry night
  mood({ name: 'aurora', el: 0.12, az: -0.3, sun: 0.2, glow: 0.3, hl: 0.1, hs: 0.5, zl: 0.03,
    fog: 0.0035, mist: 0.2, cl: 0.04, st: 1, lit: 0, amb: 0.38, moon: 0, aur: 1 }),
  // the sun covered: a dark disc ringed by its corona, the day dimmed
  mood({ name: 'eclipse', el: 0.28, az: 0.1, sun: 0.35, glow: 0.3, hl: 0.14, hs: 0.3, zl: 0.04,
    fog: 0.005, mist: 0.2, cl: 0.08, st: 0.6, lit: 0, amb: 0.3, moon: 0, ecl: 1 }),
  // gas clouds lit from inside over the stars
  mood({ name: 'nebula', el: 0.14, az: 0.25, sun: 0.2, glow: 0.3, hl: 0.08, hs: 0.5, zl: 0.03,
    fog: 0.003, mist: 0.15, cl: 0, st: 1, lit: 0, amb: 0.36, moon: 0, neb: 1 }),
  // a thick coloured haze under a low, wide sun
  mood({ name: 'neon haze', el: 0.06, az: 0.2, sun: 0.8, glow: 1.6, hl: 0.3, hs: 0.8, zl: 0.12,
    fog: 0.0078, mist: 0.8, cl: 0.35, st: 0.25, lit: 0, amb: 0.65, moon: 0 }),
  // two suns, the second lower and to the side
  mood({ name: 'double sun', el: 0.09, az: -0.1, sun: 1.4, glow: 1.3, hl: 0.38, hs: 0.6, zl: 0.15,
    fog: 0.0045, mist: 0.3, cl: 0.12, st: 0, lit: 0, amb: 0.6, moon: 0, sun2: 1 }),
  // a red moon over a dim sky
  mood({ name: 'blood moon', el: 0.18, az: 0.3, sun: 0.45, glow: 0.6, hl: 0.12, hs: 0.55, zl: 0.03,
    fog: 0.005, mist: 0.35, cl: 0.3, st: 0.5, lit: 0, amb: 0.35, moon: 1, blood: 1 }),
]);

/** The moods a section can bring, by index into MOODS. */
export const MOOD_FOR = Object.freeze({
  intro: [0, 1, 4, 10, 6], build: [4, 5, 1, 0, 9, 8, 10], drop: [1, 0, 3, 2, 9, 7, 11, 6],
  break: [2, 5, 3, 4, 6, 8, 11],
});

/** The mood that is never the sea's: it paints the water violet. */
export const NOT_AT_SEA = 'neon haze';

/** The moods a seed may start in (a world's first mood, by index into MOODS): all of them (the
 * conductor's `kindsOf(seed).sky` names the start). */
export const START_MOODS = Object.freeze(MOODS.map((_, i) => i));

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

const leg = (az, el, sky, sun, turn, cloud = 0) => Object.freeze([az, el, sky, sun, turn, cloud]);
/** Where the light is as a part of the song begins, on the way and at its end: `[side, height, sky, sun, turn, cloud]`, the sun's
 * side and height added to the mood's (radians), the sky's and the sun's strength as shares, the horizon's way to the middle
 * sky's colour, cloud added. */
export const TRIPS = Object.freeze({
  dawn: Object.freeze([leg(0.12, 0, 0.62, 0.7, 0.55), leg(0.3, 0.08, 0.9, 1.05, 0.2), leg(0.55, 0.2, 1.15, 1.25, 0)]),
  dusk: Object.freeze([leg(-0.85, 0.24, 1.1, 1.3, 0), leg(-0.45, 0.1, 0.95, 1.15, 0.25), leg(-0.08, 0.01, 0.68, 0.95, 0.7)]),
  rake: Object.freeze([leg(1.05, 0.2, 0.8, 1.35, 0.1), leg(0.85, 0.15, 0.85, 1.35, 0.25), leg(0.6, 0.1, 0.95, 1.3, 0.4)]),
  front: Object.freeze([leg(-0.6, 0.16, 1.1, 1.3, 0), leg(-0.7, 0.18, 0.62, 0.55, 0.45, 0.6), leg(-0.95, 0.24, 1, 1.45, 0.1, 0.15)]),
  still: Object.freeze([leg(0, 0, 1, 1, 0), leg(0, 0, 1, 1, 0), leg(0, 0, 1, 1, 0)]),
});
const TRIP_NAMES = Object.freeze(Object.keys(TRIPS));
export const TRIPS_BY_SOUND = Object.freeze(['dusk', 'dawn', 'still', 'rake', 'front']);
/** The seconds a trip takes: about sixteen bars. */
export const TRIP_S = 34;

export function tripOf(seed, part) {
  const first = Math.floor(mulberry(hashStr(`trip:${seed}`))() * TRIP_NAMES.length);
  // a walk round the ways, two or three on at a time: the part before's never comes again at once
  let at = first;
  for (let i = 1; i <= part; i++) at += 1 + Math.floor(mulberry(hashStr(`trip:${seed}:${i}`))() * 3);
  const name = TRIP_NAMES[at % TRIP_NAMES.length];
  // from the left or from the right
  return { name, legs: TRIPS[name], side: mulberry(hashStr(`trip:side:${seed}:${part}`))() < 0.5 ? -1 : 1 };
}

export const tripNamed = (name, side) => ({ name, legs: TRIPS[name], side: TRIPS[name][1][0] < 0 ? -side : side });

export function createWays(ctx) {
  const told = { key: null, trip: null };
  return (light, live, leans = 0) => {
    // (the scene that is coming stands still in its first light)
    if (!live && light.part > 0) return light.trip;
    const { seed, part } = light;
    const own = tripOf(seed, part);
    if (light.still === true) return own;
    const key = `${seed}:${part}`;
    if (told.key === key) return told.trip;
    const before = part > 0 ? light.trip.name : null;
    const ranked = shuffle([...TRIPS_BY_SOUND], mulberry(hashStr(`trip:${key}`))).filter((name) => name !== before);
    const heard = ctx.recall ? heardOf(ctx.score, seed) : null;
    let trip = own;
    if (heard) trip = tripNamed(ctx.recall('trip', ranked, key, false, along(TRIPS_BY_SOUND, heard.bright)), sideOf(leans, `trip:side:${key}`));
    else if (own.name === before) trip = tripNamed(ranked[0], own.side);
    if (!live) Object.assign(told, { key, trip });
    return trip;
  };
}

export function tripAt(trip, t, out) {
  const x = Math.min(1, Math.max(0, t / TRIP_S)) * 2;
  const i = x < 1 ? 0 : 1;
  const w = (x - i) * (x - i) * (3 - 2 * (x - i));
  for (let j = 0; j < 6; j++) out[j] = trip.legs[i][j] + (trip.legs[i + 1][j] - trip.legs[i][j]) * w;
  out[0] *= trip.side;
  return out;
}

export function depthOf(seed) {
  const r = mulberry(hashStr(`depth:${seed}`));
  return { mid: 0.12 + 0.4 * r(), far: 0.2 + 0.45 * r(), from: 18 + 30 * r(), side: (0.85 + 0.4 * r()) * (r() < 0.5 ? -1 : 1), way: Math.floor(r() * 3) };
}

/** How far apart two hues are round the wheel, 0 to 0.5. */
export const turnOf = (a, b) => Math.abs(((a - b) % 1 + 1.5) % 1 - 0.5);

/** How much of one hue the `hues` (0 to 1 round the wheel) are: 1 within some 40 degrees, 0 from 85 on. */
export function aloneOf(hues) {
  let widest = 0;
  for (let i = 0; i < hues.length; i++) for (let j = 0; j < i; j++) widest = Math.max(widest, turnOf(hues[i], hues[j]));
  return smooth((0.24 - widest) / 0.12);
}
