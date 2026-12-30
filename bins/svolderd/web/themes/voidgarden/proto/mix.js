/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What of the rest of the show comes into a drawn place. When each comes is the song's (./meets.js, ./guests.js). For looking, the address can hold it: `?vg-debug=mix:off` keeps
// all of it out, `mix:city+beacons` lets those in alone and keeps them there from the visit's first bar to its last, `mix:on` is as if nothing were asked.
//
//   MEETS               what can come, and the places that have something to do for it: a land holds it (./mix-stand.js), black and white keeps a colour there (./mix-noir.js).
//                       `beacons` and `city` are layers of the page (layers.js), `fire` is the record's own (./grooves-fire.js), `noir` a guest
//   WAITS               those of them that come by the address's word alone
//   mixWord(text)       the things the word `mix:<text>` names, or null
//   letIn(name, place)  whether the thing may come into the place
//   asksFor(name, how)  whether the address holds it there, in the way `how` of ./meets.js where a place has two: in the arches `lamps` for searchlights, else strings of light
//   hiddenOn(place, all)   the layers of `all` the place hides

import { askedWords } from '../address.js';

export const MEETS = Object.freeze({
  beacons: Object.freeze(['arches', 'pipes', 'stairs']),
  city: Object.freeze(['grooves', 'pipes']),
  fire: Object.freeze(['grooves']),
  noir: Object.freeze(['grooves', 'clouds', 'whirl', 'instrument', 'machine', 'library']),
});
export const WAITS = Object.freeze([]);
const LAMPS = 'lamps';

/** (a plus sign in an address comes as a space) */
const partsOf = (text) => (text ?? '').split(/[+ ]/);
export function mixWord(text) {
  if (text === 'on') return Object.keys(MEETS);
  if (text === 'off') return [];
  const list = partsOf(text).filter((name) => name !== LAMPS);
  return list.length > 0 && list.every((name) => Object.hasOwn(MEETS, name)) ? list : null;
}

const word = askedWords(globalThis.location?.search).find((w) => w.startsWith('mix:'))?.slice(4);
const held = word === 'on' ? null : mixWord(word);
const lamps = partsOf(word).includes(LAMPS);

const all = Object.keys(MEETS).filter((name) => !WAITS.includes(name));
export const letIn = (name, place, names = held ?? all) => names.includes(name) && MEETS[name]?.includes(place) === true;
export const asksFor = (name, how = null) => held !== null && held.includes(name) && how !== (lamps ? 'strings' : 'lamps');
export const hiddenOn = (place, layers, names = held ?? all) => (names.some((name) => letIn(name, place, names)) ? Object.freeze(layers.filter((name) => !letIn(name, place, names))) : layers);
