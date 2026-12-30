/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The turns of the big shows: the endless zoom, the ink, the lights that become the cover, the folding ground and the cover's
// landscape (the light that stands in a place is no show: it plays in every scene, proto/lights-pick.js). A scene has one of them at most, and one that has just been stays away for some scenes. A show that brings the next scene
// in (the zoom, the ink) counts for that scene too, so no other follows it there. Pure: no clock, scenes are what it counts.
//
//   SHOWS                  their names
//   TURNS                  the numbers
//   showOn(ctx)            the show a layer has on the picture now, or 'stand' while the light of a place leads, or null (the conductor knows its own)
//   createTurns()          -> `{ free, on, took(name), back(name), scene(by) }`
//     free                 `{ [name]: boolean }`, whether a show may begin in the scene on show (one object, rewritten in place)
//     on                   the show this scene had or was brought in by, or null
//     took(name)           a show has begun, or is on
//     back(name)           it was put off before anything of it was seen: its turn is as if never taken
//     scene(by)            another scene stands there, brought in by the show `by` or by none (null)

export const SHOWS = Object.freeze(['zoom', 'ink', 'lights', 'fold', 'cover']);

export const TURNS = Object.freeze({
  /** The scenes from one showing of a show to its next at least: none twice in any four scenes. */
  apart: 4,
});

export const showOn = (ctx) => (ctx?.fold?.on ? 'fold' : ctx?.coverLights?.up ? 'lights' : ctx?.coverLand?.staged ? 'cover' : ctx?.stands?.leads ? 'stand' : null);

export function createTurns() {
  const free = Object.fromEntries(SHOWS.map((name) => [name, true]));
  const last = new Map();
  let at = 0;
  let on = null;
  const before = new Map(); // what stood when each took its turn
  const tell = () => {
    for (const name of SHOWS) free[name] = on === null && at - (last.get(name) ?? -TURNS.apart) >= TURNS.apart;
  };
  const took = (name) => {
    if (on === name || !SHOWS.includes(name)) return;
    before.set(name, { at, on, last: last.get(name) });
    on ??= name; // (a word of the address may start another: the scene stays the first one's)
    last.set(name, at);
    tell();
  };
  return {
    free,
    get on() { return on; },
    took,
    back(name) {
      const was = before.get(name);
      if (!was) return;
      before.delete(name);
      if (was.last === undefined) last.delete(name);
      else last.set(name, was.last);
      if (was.at === at) on = was.on;
      tell();
    },
    scene(by = null) {
      at++;
      on = null;
      if (by === null) tell();
      else took(by);
    },
  };
}
