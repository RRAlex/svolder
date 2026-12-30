/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The drawn places a track's set may show: the eight lands (./index.js), each in the ground's place, and the five kinds of
// scene (./kinds.js), each in the place of its host. A place is a kind of world beside worlds/index.js `WORLD_KINDS`; what
// the other layers read of it is its host's. Which place a world of the set is comes from its seed alone; whether one is
// picked is scene-pick.js's choice, among those whose code the page has and the budget affords.
//
//   PLACES                the places and their hosts
//   LAND_PLACES, KIND_PLACES   the names of the two groups
//   isPlace(kind), hostOfWorld(kind)   whether a kind is a place; the world it stands in for (a world: itself)
//   placeOf(at)           a world `{ kind, seed }` of the set with its place for the kind, where its seed has one
//   infoOf(kind)          what is fixed about a place: `{ name, off, journey, place }`
//   loadPlaces(found, T)  fetches the places' code one after the other, once a page, and works out what never changes in them, in
//                         steps with rests between (`T` three; null: left to the first visit); `found()` after each that arrived. The promise is
//                         that of the first round: what did not come is asked for again later, `AGAIN` minutes after one another, by itself
//   loadPlace(kind)       fetches the code of one place, for a page that opens on it; what never changes in it is worked out by its
//                         first visit. A promise of whether it is here; one that did not come may be asked for again after the first of `AGAIN`
//   placesReady()         the names of those that arrived (one list, longer each time)
//   makePlace(kind)       a new world module of a place that arrived, or null
//   LAND_OFF, KIND_OFF    the layers a drawn land and a drawn kind hide

import { hashStr, mulberry } from '../rng.js';
import { PROTO_LANDS } from './index.js';
import { KIND_HOSTS } from './kinds.js';
import { hiddenOn } from './mix.js';

export const PLACES = Object.freeze({ ...Object.fromEntries(PROTO_LANDS.map((name) => [name, 'ground'])), ...KIND_HOSTS });
export const LAND_PLACES = PROTO_LANDS;
export const KIND_PLACES = Object.freeze(Object.keys(KIND_HOSTS));

/** What stands in the river valley and has no place on a drawn land. */
export const LAND_OFF = Object.freeze(['land', 'river', 'flora', 'cavemouth', 'melt', 'beacons', 'marks', 'objects', 'liquid', 'fold', 'city']);
export const KIND_OFF = Object.freeze(['sky', 'land', 'river', 'flora', 'cavemouth', 'melt', 'beacons', 'marks', 'objects', 'liquid', 'fold', 'city', 'shafts']);

export const isPlace = (kind) => Object.hasOwn(PLACES, kind ?? '');
export const hostOfWorld = (kind) => (isPlace(kind) ? PLACES[kind] : kind);

/** The share of a host's worlds that are places of its own: half of the ground's, the others' evenly with the host. */
const ON_GROUND = 0.5;
const BY_HOST = Object.freeze(Object.keys(PLACES).reduce((out, name) => {
  (out[PLACES[name]] ??= []).push(name);
  return out;
}, {}));

export function placeOf(at) {
  const names = BY_HOST[at.kind];
  if (!names) return at;
  const u = mulberry(hashStr(`place:${at.kind}\u0000${at.seed}`))();
  const share = at.kind === 'ground' ? ON_GROUND : names.length / (names.length + 1);
  if (u >= share) return at;
  return { kind: names[Math.min(Math.floor((u / share) * names.length), names.length - 1)], seed: at.seed };
}

const INFO = Object.freeze(Object.fromEntries(Object.entries(PLACES).map(([place, host]) => [
  place, Object.freeze({ name: host, off: host === 'ground' ? hiddenOn(place, LAND_OFF) : KIND_OFF, journey: null, place }),
])));
export const infoOf = (kind) => (isPlace(kind) ? INFO[kind] : null);

const makers = new Map();
const ready = [];
let loading = null;

export const placesReady = () => ready;

/** What did not come (the daemon was just starting again) is asked for once more after the first of these minutes, then after the second, and so on; after the last not until the
 * page is opened anew. */
export const AGAIN = Object.freeze([2, 5, 15]);
const later = (minutes, then) => { setTimeout(then, minutes * 60000)?.unref?.(); }; // (a check in node does not wait for it)

const failed = new Map(); // by its name: how often a place's code did not come
/** (a browser may remember for good that an address gave nothing: the next time it is another one) */
async function drawnOf(name) {
  const n = failed.get(name) ?? 0;
  try {
    return (await import(`./${PLACES[name] === 'ground' ? '' : 'kind-'}${name}.js${n > 0 ? `?again=${n}` : ''}`)).default;
  } catch (e) {
    failed.set(name, n + 1);
    throw e;
  }
}
const arrived = (name, make) => {
  makers.set(name, make);
  if (!ready.includes(name)) ready.push(name);
};

const single = new Map();
export function loadPlace(name) {
  if (!isPlace(name)) return Promise.resolve(false);
  if (!single.has(name)) {
    single.set(name, Promise.all([drawnOf(name), PLACES[name] === 'ground' ? import('./world.js') : import('./kind-world.js'), import('./lights-live.js')]).then(([drawn, maker, lights]) => {
      arrived(name, PLACES[name] === 'ground' ? () => maker.createProtoWorld(drawn, lights.createLand) : () => maker.createKindWorld(drawn, PLACES[name], lights));
      return true;
    }).catch(() => { later(AGAIN[0], () => single.delete(name)); return false; }));
  }
  return single.get(name);
}

/** A rest between two steps: the page draws in it. */
const REST_MS = 12;
const rest = () => new Promise((done) => { setTimeout(done, REST_MS); });

let made = null; // what they are all made with

/** One round through the places `names`; those that did not come get another, as long as `again` has minutes for it. */
async function round(names, found, T, again) {
  const missing = new Set(names);
  try {
    const work = async (steps) => { while (T && !steps.next().done) await rest(); };
    if (!made) {
      const [{ createProtoWorld }, { createKindWorld }, { kitSteps }, { kindSteps }, lights] = await Promise.all([import('./world.js'), import('./kind-world.js'), import('./kit.js'), import('./kind-kit.js'), import('./lights-live.js')]);
      await work(kitSteps(T));
      await work(kindSteps(T));
      made = { createProtoWorld, createKindWorld, lights };
    }
    const { createProtoWorld, createKindWorld, lights } = made;
    for (const name of names) {
      const host = PLACES[name];
      try {
        const drawn = await drawnOf(name);
        if (drawn.steps) await work(drawn.steps(T));
        arrived(name, host === 'ground' ? () => createProtoWorld(drawn, lights.createLand) : () => createKindWorld(drawn, host, lights));
      } catch {
        continue; // (a place whose code does not come is not picked; the others are)
      }
      missing.delete(name);
      found();
    }
  } catch { /* (nor is any, where what they are all made with does not) */ }
  if (missing.size > 0 && again.length > 0) later(again[0], () => round([...missing], found, T, again.slice(1)));
}

export function loadPlaces(found = () => {}, T = null, again = AGAIN) {
  loading ??= round(Object.keys(PLACES), found, T, again);
  return loading;
}

export const makePlace = (kind) => makers.get(kind)?.() ?? null;
