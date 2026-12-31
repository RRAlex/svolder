/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The drawn lands' debug words: each land stands in the ground's place for every seed while the address asks for it
// (`?vg-debug=land:<word>`). With no such word nothing but this module loads here; the lands of a live set are ./places.js's.
//
//   PROTO_LANDS, isProtoWord(word)   the words, `land:waves` and the seven others, `lights:<form>` for the light in them and `arc:<what>` for what the song puts on top
//   lightsAsked(search)              the light asked for in a drawn land or room (./lights.js), or null
//   protoAsked(search)               the land's word the address asks for, or null
//   loadProto(search)                a promise of the factory `() => world module` that replaces the ground's, or null

import { askedWords } from '../address.js';

export const PROTO_LANDS = Object.freeze(['waves', 'pipes', 'grooves', 'garden', 'clouds', 'whirl', 'stairs', 'arches']);

/** The light that stands in a drawn place (./lights-forms.js): `lights:auto`, `lights:<idea>`, `lights:<idea>-<form>` and either of them with `-<move>` stand for good; `lights:live` comes with
 * the music, as in a live set (./lights-live.js). */
const LIGHTS = /^lights:(?:auto|(live)|(bars|frames|panels)(?:-(row|stair|fan|ring|nave|nest|gates|swing|screen|leaves))?(?:-(jump|run|answer|breathe|stack|cross))?)$/;
export const isLightsWord = (word) => LIGHTS.test(word);

/** What a song puts on top of the scene (./arc-plan.js): `arc:on` as in a live set, `arc:off` none of it; `arc:all` or one thing's name stands there for good, with `-1` and so on in a later form; `arc:moons-mirror` the stones made of that (./arc-build.js `BODIES`). */
const ARC = /^arc:(?:(on)|(off)|(?:(all)|(waves|rows|sparks|bows|tune|moons))(?:-(\d)|(?<=moons)-(rock|crystal|metal|mirror|glass|gyro))?)$/;
export const isArcWord = (word) => ARC.test(word);

export const isProtoWord = (word) => (word.startsWith('land:') && PROTO_LANDS.includes(word.slice(5))) || isLightsWord(word) || isArcWord(word);

export const protoAsked = (search) => askedWords(search).find((w) => w.startsWith('land:') && isProtoWord(w))?.slice(5) ?? null;

/** The light the address asks for: `{ idea, form, move, live }`, the first three null where the music is to choose; null for none. */
export function lightsAsked(search) {
  const word = askedWords(search).find(isLightsWord);
  if (!word) return null;
  const [, live = null, idea = null, form = null, move = null] = LIGHTS.exec(word);
  return { idea, form, move, live: live !== null };
}

/** What the address asks of the song's additions: `{ on, off, all, voice, step }`, or null. */
export function arcAsked(search) {
  const word = askedWords(search).find(isArcWord);
  if (!word) return null;
  const [, on, off, all, voice = null, step = 0, body = null] = ARC.exec(word);
  return { on: Boolean(on), off: Boolean(off), all: Boolean(all), voice, step: Number(step), body };
}

/** The code of the light `asked` for, or null. */
export const lightsOf = (asked) => (!asked ? null : asked.live ? import('./lights-live.js') : import('./lights.js'));

export async function loadProto(search) {
  const word = protoAsked(search);
  if (!word) return null;
  const asked = lightsAsked(search);
  const [{ createProtoWorld }, land, lights] = await Promise.all([import('./world.js'), import(`./${word}.js`), lightsOf(asked)]);
  return () => createProtoWorld(land.default, lights?.createLand, asked);
}
