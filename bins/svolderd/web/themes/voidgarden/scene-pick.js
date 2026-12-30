/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What `N` and the live VJ (vj/conductor.js) show, and with `stay` what `S` shows: the world of the track's set to take next. First the kind of scene (never the one on
// show; the ground with `PICK.groundWeight` against the other kinds together counted as one each, which is a
// quarter of the presses) and the sky it should start in (any of the moods but the one on show), each leaning to
// what the memory (vj/memory.js, the categories `world:<kind>` the live VJ writes) saw longest ago; then, among
// the set's next worlds of that kind, the one whose sky matches and whose land, plants, water and colours were
// seen longest ago. No land of the last `PICK.landsApart` scenes and no colour program or sky of the scene on
// show. The choice is of a world index, so its seed alone still gives its picture. Pure: seeded draws from the
// caller's text, no clock (the memory's own times are only compared with each other).
//
// What a world of the plain ground, its mirror or the sky carries (blobs, a city, one that folds, the lights that become the cover,
// the cover's landscape) is its seed's; the pick wants one of them by `PICK.carries` and looks among the set's worlds for it first,
// so each has its turn however few of these worlds are left beside the drawn places.
//
// The drawn places (proto/places.js) take part where the caller names them: the five kinds of scene as kinds beside the others,
// the eight lands as the ground, `PICK.drawnLands` of its visits. None comes back within `PICK.landsApart` scenes, and the
// sea and the other sea never follow each other. No world under water starts in the mood it never has (`NOT_AT_SEA`).
//
// `S` stays (`stay`): the kind on show and, where the scene has a valley (`VALLEYS`), its land; the sky, the colours and the rest as above.
//
//   pickScene({ worldAt, from, shown, memory, section, text, weigh, fixed, kinds, without, places, stay }) -> the index (> `from`) of the
//   world to show; `shown` the scenes shown, newest first (`{ kind, seed }`, the one on show first; none at a page's start: what the
//   memory saw last stands in for them); `weigh` how much the
//   music leans to each kind (worlds/index.js `kindWeights`; it shares the other kinds' weight between them and
//   leaves the ground's share), `fixed` the kind every world shows (the debug word's), or null, `kinds` the kinds
//   that may be picked, or null for all, `without` kinds left out, `unready` kinds left out for now (with the plain ground among
//   them the drawn lands stand for it),
//   `places` the drawn places that may be picked (none by default); `weather` says the weather a world would show (`weatherOf`), and
//   none of the last `PICK.weathersApart` is picked again, or null where it is not known
//   searchScene(the same)     -> the same pick as a generator, for whoever cannot stand still for all of it: it yields after each small part of the work with what that took
//   (in heights of a land read: a count, the same on every machine) and returns the index. How it is cut changes nothing about the answer as long as the memory stands
//   weatherOf({ kind, seed }) -> the weather (layers/atmosphere-kinds.js) a page that opens on that world shows, or null (a drawn
//   place has none); `look` says the colouring a track opens on that index with (`lookOf`), and none of the last `PICK.looksApart` is picked again
//   lookOf(index) -> which of a track's colourings its scenes start from where it opens on that index, from 0
//   landOf({ kind, seed }) -> the name of a world's land: a drawn land's own, else its seed's
//   samePlace(a, b) -> whether two scenes `{ kind, seed }` are one place, however it is drawn
//   openingOf(draw, count) -> the index a track's opening scene is looked for after: `draw` the page load's number,
//   `count` how many tracks the page has opened
//   kindsOf(seed) -> the kinds of the world a seed makes: `{ land, archetype, sky, flora, water, colours }`,
//   each a name (the memory's `world:<kind>` categories)
//   carriesOf({ kind, seed }) -> what a world has room for: 'blobs', 'fold', 'lights', 'city', 'cover' or 'plain', a word each
//   PICK                                                      the numbers

import { hashStr, mulberry } from './rng.js';
import { createMood } from './layers/sky.js';
import { MOODS, MOOD_FOR, PROGRAMS, programOf } from './layers/sky-kinds.js';
import { ATMOS, pickAtmo } from './layers/atmosphere-kinds.js';
import { ARCHETYPES, LANDS, createTerrain } from './layers/land.js';
import { FLORA } from './layers/flora-kinds.js';
import { WATER, waterIndexOf } from './layers/water-kinds.js';
import { KIND_PLACES, LAND_PLACES, PLACES, hostOfWorld } from './proto/places.js';
import { pickCity } from './layers/city-plan.js';
import { pickCoverLand } from './layers/cover-land-plan.js';
import { LIGHTS, lightsVisit } from './layers/cover-lights-plan.js';
import { foldDraw, readFolds } from './layers/fold-plan.js';
import { pickLiquid } from './layers/liquid-kinds.js';
import { NOT_AT_SEA } from './layers/sky-kinds.js';
import { WORLD_KINDS } from './worlds/index.js';

export const PICK = Object.freeze({
  /** The ground's weight against the other six or seven kinds at 1 each: 3 gives it a quarter of the presses. */
  groundWeight: 3,
  /** The weight of a sky the part of the song does not call for (its own moods weigh 1): less often, never left out. */
  offPartSky: 0.4,
  /** The scenes a land stays away for: no two alike in any run of this many and one. */
  landsApart: 4,
  /** The share of the ground's visits on a drawn land. */
  drawnLands: 0.48,
  /** What a visit is wanted to carry, by the world's kind, as shares. */
  carries: Object.freeze({
    ground: Object.freeze({ blobs: 0.42, city: 0.04, fold: 0.24, lights: 0.1, cover: 0.16, plain: 0.04 }),
    mirror: Object.freeze({ blobs: 0.58, city: 0.14, lights: 0.14, plain: 0.14 }),
    sky: Object.freeze({ city: 0.45, lights: 0.2, plain: 0.35 }),
  }),
  /** The worlds looked at that do not carry what is wanted, should none that does fit. */
  spare: 12,
  /** The worlds of the set looked through at most, and how many that fit are enough (all, or with the sky asked). */
  scan: 1200,
  /** `S` looks this far for the first world that is the same place: a rare land of a rare kind can be missing among `scan`. */
  scanStay: 12000,
  enough: 48,
  enoughSky: 6,
  /** The weathers seen last that a page does not open on again. */
  weathersApart: 3,
  /** The colourings of a track (palette.js `looksOf`, nine at most) its openings take by turns, and those a page does not open on again. */
  looks: 9,
  looksApart: 3,
  /** The numbers an opening scene is looked for among: five digits at most, to be read off the screen and typed. */
  openings: 98000,
});

/** What the parts of a search take, in heights of a land read (about as long as so many): the look at a world of the set, the kinds of a world, what it carries,
 * its land made to be read, and the choice among those found. */
const COST = Object.freeze({ world: 1, kinds: 14, word: 4, land: 8, choice: 40 });

/** The kinds of scene and the skies, by name. */
const ABSTRACT = WORLD_KINDS.filter((k) => k !== 'ground');
const SKIES = MOODS.map((m) => m.name);
const LOOKS = Object.freeze(Array.from({ length: PICK.looks }, (_, i) => String(i)));
/** The categories of a world that score it by how long ago they were seen (the sky and the kind are chosen first). */
const SCORED = Object.freeze(['land', 'archetype', 'flora', 'water', 'colours']);

const ALL_KINDS = Object.freeze([...WORLD_KINDS, ...Object.keys(PLACES)]);

const isDrawn = (kind) => Object.hasOwn(PLACES, kind);

const KINDS_CACHE = new Map();
const KINDS_CACHE_MAX = 64;

/** The kinds of the world a seed makes, from the pure pickers (the terrain's first world, the mood a
 * sky starts in, the river's water, the colour program): names, so the memory can tell what was shown. Only
 * what the world seed decides: the sky is the mood it starts in (any of them), and the palette pair is left
 * out, being the track's (from its cover or text). The water is layers/water-kinds.js's pick. */
export function kindsOf(seed) {
  const cached = KINDS_CACHE.get(seed);
  if (cached) return cached;
  const e = createTerrain(seed).entry(0);
  const out = {
    land: LANDS[e.land].name,
    archetype: ARCHETYPES[e.arch].name,
    sky: MOODS[createMood({ seed }).index].name,
    flora: FLORA[e.flora].name,
    water: WATER[waterIndexOf(seed)].name,
    colours: programOf(seed, null),
  };
  if (KINDS_CACHE.size >= KINDS_CACHE_MAX) KINDS_CACHE.clear();
  KINDS_CACHE.set(seed, out);
  return out;
}

/** What a world has room for as long as its land does not fold. */
function flatCarries({ kind, seed }) {
  if (pickLiquid(seed, kind).shown) return 'blobs';
  const city = pickCity(seed, kind).on;
  const lights = lightsVisit(seed, kind);
  if (lights && (city || MOODS[createMood({ seed }).index].stars > LIGHTS.starsAbove)) return 'lights';
  if (kind === 'ground' && !city && !lights && pickCoverLand(seed)) return 'cover';
  return city ? 'city' : 'plain';
}

const FOLDS = new Map();
const FOLDS_MAX = 2048;
/** Whether the land of a seed folds: a generator that yields the heights read. Each land is read once; one that is known yields the same again, so that how long a
 * search takes hangs on what is asked alone, not on what was asked before. */
function* foldsOf(seed) {
  yield COST.land;
  let land = FOLDS.get(seed);
  if (land) {
    yield* land.read;
    return land.folds;
  }
  const rows = readFolds(createTerrain(seed));
  land = { read: [], folds: false };
  let row = rows.next();
  for (; !row.done; row = rows.next()) {
    land.read.push(row.value);
    yield row.value;
  }
  land.folds = row.value;
  if (FOLDS.size >= FOLDS_MAX) FOLDS.clear();
  FOLDS.set(seed, land);
  return land.folds;
}

/** Whether the world `at` carries `wanted`. Its land is read last, and only where the answer hangs on it: a city that may fold, asked for a fold or for what it has when
 * it does not. */
function* carriesIt(at, wanted) {
  yield COST.word;
  const flat = flatCarries(at);
  if (wanted !== 'fold' && wanted !== flat) return false;
  const may = at.kind === 'ground' && flat !== 'blobs' && pickCity(at.seed, at.kind).on && foldDraw(at.seed);
  if (!may) return wanted === flat;
  return (yield* foldsOf(at.seed)) === (wanted === 'fold');
}

/** Runs a search to its end: its answer. */
function endOf(search) {
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}

export const carriesOf = (at) => (endOf(carriesIt(at, 'fold')) ? 'fold' : flatCarries(at));

export const landOf = ({ kind, seed }) => (LAND_PLACES.includes(kind) ? kind : kindsOf(seed).land);

/** The kinds whose land is what makes the place. */
const VALLEYS = Object.freeze(['ground', 'mirror']);
export const samePlace = (a, b) => a.kind === b.kind && (!VALLEYS.includes(a.kind) || landOf(a) === landOf(b));

/** For each of `items`, 1 + how many of them the memory saw since it (one never seen: since all those seen). */
function ranks(memory, cat, items) {
  const at = items.map((item) => memory?.at(cat, item) ?? -Infinity);
  return at.map((mine) => 1 + at.filter((other) => other > mine).length);
}

/** One of `items` by `weights`, from the draw `u` in [0, 1). */
function weighted(items, weights, u) {
  let left = u * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) {
    left -= weights[i];
    if (left < 0) return items[i];
  }
  return items[items.length - 1];
}

/** The weather a page's first scene shows when it is the world `{ kind, seed }` (the atmosphere's pick at rest), or null. */
export const weatherOf = ({ kind, seed }) => (isDrawn(kind) ? null : pickAtmo(seed, 0, kind));

/** The colouring a track opens on world `index` with. */
export const lookOf = (index) => index % PICK.looks;

/** Where in a track's set its opening scene is looked for: another place for every page load and every track of it. */
export const openingOf = (draw, count) => Math.floor(mulberry(hashStr(`opening:${draw}:${count}`))() * PICK.openings);

/** The `n` of `items` the memory saw last, the latest first. */
function latest(memory, cat, items, n) {
  const seen = items.map((item) => ({ item, at: memory?.at(cat, item) })).filter((s) => s.at !== undefined);
  return seen.sort((a, b) => b.at - a.at).slice(0, n).map((s) => s.item);
}

/** What the next scene stays away from: the kind, sky and colours of the scene on show and the kinds and lands of the last few,
 * from the scenes `shown`, or at a page's start from the memory. */
function lately(shown, memory) {
  if (shown.length) {
    const now = kindsOf(shown[0].seed);
    const last = shown.slice(0, PICK.landsApart);
    return { ...now, kind: shown[0].kind, recent: last.map((s) => s.kind), lands: last.map(landOf) };
  }
  const recent = latest(memory, 'world:kind', ALL_KINDS, PICK.landsApart);
  return {
    kind: recent[0],
    recent,
    sky: latest(memory, 'world:sky', SKIES, 1)[0],
    colours: latest(memory, 'world:colours', PROGRAMS, 1)[0],
    lands: latest(memory, 'world:land', LANDS.map((l) => l.name), PICK.landsApart),
  };
}

export const pickScene = (ask) => endOf(searchScene(ask));

export function* searchScene({
  worldAt, from, shown, memory = null, section = 'build', text = '', weigh = null, fixed = null, kinds: open = null, without = [], places = [],
  weather = null, look = null, unready = [], stay = false,
}) {
  const rng = mulberry(hashStr(`pick:${text}`));
  const now = lately(shown, memory);
  const host = hostOfWorld(now.kind);
  const lands = new Set(now.lands);
  const weathers = weather ? latest(memory, 'world:weather', ATMOS, PICK.weathersApart) : [];
  const { recent } = now;
  const looks = look ? latest(memory, 'world:look', LOOKS, PICK.looksApart) : [];
  const allowed = (k) => !without.includes(k) && !unready.includes(k) && (open === null || open.includes(k));
  const free = (list) => list.filter((k) => places.includes(k) && !recent.includes(k) && allowed(k));

  // the kind of scene: the ground keeps its own weight; the others share theirs by how long ago each was seen
  // (the drawn kinds share the others' weight and add none, so the ground keeps its share)
  // (a page's start: none of the last few kinds, nor another one that stands in for the same world)
  const start = !shown.length;
  const plain = ABSTRACT.filter((k) => (start ? !recent.includes(k) : k !== now.kind) && allowed(k));
  const others = [...plain, ...free(KIND_PLACES)].filter((k) => !((start || host === 'underwater') && hostOfWorld(k) === host));
  const seenRank = ranks(memory, 'world:kind', others);
  const fresh = others.map((k, i) => seenRank[i] * seenRank[i] * (weigh?.[hostOfWorld(k)] ?? 1));
  const sum = fresh.reduce((a, b) => a + b, 0);
  const kinds = others.slice();
  // (while the plain ground is not ready, the drawn lands alone stand for it)
  const landsOnly = unready.includes('ground') && !without.includes('ground') && free(LAND_PLACES).length > 0;
  const weights = fresh.map((w) => (w * Math.max(plain.length, 1)) / sum);
  if ((host !== 'ground' && (allowed('ground') || landsOnly)) || !others.length) {
    kinds.push('ground');
    weights.push(PICK.groundWeight);
  }
  const drawn = weighted(kinds, weights, rng());
  let kind = stay ? now.kind : fixed ?? drawn;
  // the ground: a drawn land in its place, the one seen longest ago the likeliest
  const drawnLands = kind === 'ground' && fixed === null && !stay ? free(LAND_PLACES) : [];
  if (drawnLands.length && (landsOnly || rng() < PICK.drawnLands)) kind = weighted(drawnLands, ranks(memory, 'world:kind', drawnLands).map((r) => r * r), rng());
  const onLand = LAND_PLACES.includes(kind);
  const atSea = hostOfWorld(kind) === 'underwater';
  const wants = stay ? null : PICK.carries[kind] ?? null;
  const wanted = wants ? weighted(Object.keys(wants), Object.values(wants), rng()) : null;
  let spare = 0;

  // the sky it starts in
  const skies = SKIES.filter((name) => name !== now.sky);
  const bag = MOOD_FOR[section] ?? MOOD_FOR.build;
  const skyRanks = ranks(memory, 'world:sky', skies);
  const sky = weighted(skies, skies.map((name, i) => (bag.includes(SKIES.indexOf(name)) ? 1 : PICK.offPartSky)
    * skyRanks[i] * skyRanks[i]), rng());

  const seen = new Map();
  const freshness = (cat, item) => {
    let at = seen.get(`${cat}:${item}`);
    if (at === undefined) seen.set(`${cat}:${item}`, at = memory?.at(cat, item) ?? -Infinity);
    return at;
  };
  const found = [];
  let skyFound = 0;
  let fallback = null;
  let other = null;
  for (let i = from + 1; i <= from + (stay && !found.length ? PICK.scanStay : PICK.scan) && skyFound < PICK.enoughSky && found.length < PICK.enough; i++) {
    yield COST.world;
    const at = worldAt(i);
    if (at.kind !== kind) {
      if (!isDrawn(at.kind)) other ??= i;
      continue;
    }
    fallback ??= i;
    // (once the spare ones are all looked at a world counts only if it carries what is wanted: that is asked last then, of the few that suit in all else)
    const spares = wanted === null || spare < PICK.spare;
    let carries = false;
    if (wanted !== null && spares) {
      carries = yield* carriesIt(at, wanted);
      if (!carries) spare++;
    }
    yield COST.kinds;
    const k = kindsOf(at.seed);
    if ((stay ? !samePlace(at, shown[0]) : !onLand && lands.has(k.land)) || (atSea && k.sky === NOT_AT_SEA) || k.sky === now.sky || k.colours === now.colours) continue;
    if (weathers.length && weathers.includes(weather(at))) continue;
    if (looks.length && looks.includes(String(look(i)))) continue;
    if (!spares) {
      carries = yield* carriesIt(at, wanted);
      if (!carries) continue;
    }
    if (k.sky === sky && (wanted === null || carries)) skyFound++;
    found.push({ index: i, k, carries });
  }
  if (!found.length) return fallback ?? other ?? from + 1;

  // the one with the sky asked for, and of those the one whose other kinds were seen longest ago
  yield COST.choice;
  const times = SCORED.map((cat) => found.map((c) => freshness(`world:${cat}`, c.k[cat])));
  let best = found[0].index;
  let most = -Infinity;
  for (let j = 0; j < found.length; j++) {
    let score = (found[j].carries ? 200 : 0) + (found[j].k.sky === sky ? 100 : 0) + rng();
    for (let c = 0; c < SCORED.length; c++) {
      // the share of the candidates seen since this one's
      score += times[c].filter((t) => t > times[c][j]).length / found.length;
    }
    if (score > most) {
      most = score;
      best = found[j].index;
    }
  }
  return best;
}
