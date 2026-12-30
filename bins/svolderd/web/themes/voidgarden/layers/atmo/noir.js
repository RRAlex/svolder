/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The noir atmosphere: black and white that keeps one colour of the scene's set, hard shadows and grain. The visit's seed
// says which colour (`keptOf`). The body takes the colour out of the sky's and the land's light each frame (the lights are
// written grey, the palette's other colours grey), so a phone with the world effects off still reads black and white. With
// the effects on (`ctx.atmo.wfx`) a post hook of its own (tsl/atmosphere.js `noirHook`, one more pass that exists only
// while noir shows) takes the colour out of everything that is left and keeps the pixels near the kept hue, crushes
// the shadows and adds grain.
//
//   createNoir(places)    the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras, indoors }`
//   keptOf(seed)    the palette colour a visit keeps: `colA`, `colB` or, less often, `colAccent` (fewer things wear it); a scene
//                   whose kept colour is nearly grey keeps its strongest one instead
//   LIGHTS          the names of the sky's colours (`ctx.env`) written grey
//   greyLights(env, k)   writes them so, `k` of the way
//
// In a drawn place the lights keep their colours and the hook alone takes them out of the picture, so the song can bring them back
// (proto/mix-noir.js): the hook is another one there, each place's own, which reads where in the place each thing stands.

import { hashStr } from '../../rng.js';
import { noirHook } from '../../tsl/atmosphere.js';
import { luma } from '../../palette.js';

export const LIGHTS = Object.freeze([
  'sunC', 'horC', 'midC', 'zenC', 'skyB', 'ambC', 'lightC', 'light2C', 'albT', 'grassC', 'folC', 'wsC', 'wdC',
]);

const COLOURS = Object.freeze(['colA', 'colB', 'colAccent']);
export const keptOf = (seed) => COLOURS[[0, 1, 0, 1, 2][hashStr(`noir:${seed}`) % 5]];

/** How much colour the palette colour `c` has (0 to 1). */
const strength = (c) => (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / Math.max(c.r, c.g, c.b, 1e-3);

/** Which of the scene's three colours is kept: `first` (`keptOf`), or a clearly stronger one where that has little colour. `colourOf(name)` gives them. */
export function keptIn(first, colourOf) {
  let kept = first;
  if (strength(colourOf(first)) >= 0.55) return kept;
  for (let i = 0; i < COLOURS.length; i++) if (strength(colourOf(COLOURS[i])) > strength(colourOf(kept)) + 0.1) kept = COLOURS[i];
  return kept;
}

/** A colour taken `k` of the way to its own grey, its blacks pulled down by `deep`. */
function grey(c, k, deep) {
  const l = luma(c);
  const g = l * (1 - deep);
  c.r += (g - c.r) * k;
  c.g += (g - c.g) * k;
  c.b += (g - c.b) * k;
}

/** The lights of the sky and the land, `k` of the way to black and white. */
export function greyLights(env, k) {
  for (let i = 0; i < LIGHTS.length; i++) grey(env[LIGHTS[i]].value, k, 0.08 * k);
  env.ambC.value.multiplyScalar(1 - 0.35 * k);
}

/** Seconds the grey waits at most for what keeps its colour, and how long it then takes to come all the way. */
const WAIT = Object.freeze({ most: 8, over: 2 });

export function createNoir(places = null) {
  let on = false;
  let first = COLOURS[0];
  let key = 'noir';
  let play = null;
  let home = null; // the place it was made for
  let shown = null; // how far the grey has come where a thing keeps its colour
  let waited = 0;
  /** `k` as the picture may have it now: the grey comes once what keeps its colour can be drawn. */
  const heldBack = (k, dt, ready) => {
    waited += dt;
    if (shown === null || k <= shown) shown = k;
    else if (ready || waited > WAIT.most) shown = Math.min(k, shown + dt / WAIT.over);
    return shown;
  };
  return {
    name: 'noir',
    extras: true,
    indoors: true,

    build(ctx, seed) {
      const { atmo } = ctx;
      on = true;
      shown = null;
      waited = 0;
      first = keptOf(seed);
      const place = ctx.world?.place;
      const own = Boolean(places && place && Object.hasOwn(places.PLACES, place) && ctx.chainTextures?.depth && ctx.air);
      key = own ? `noir in ${place}` : 'noir';
      play = own ? places.createNoirPlay(place) : null;
      home = place ?? null;
      if (atmo.wfx && !atmo.rolled) {
        const made = atmo.hook(key, () => {
          const { S, T } = ctx;
          const parts = { amount: S.uniform(1), grain: S.uniform(1), kept: S.uniform(new T.Color(1, 1, 1)) };
          const keeper = own ? places.createKeeper(ctx, place) : null;
          return {
            hook: noirHook(ctx, keeper ? { ...parts, hue: places.PLACES[place].hue, keep: keeper.keep } : parts), parts, keeper, free: () => keeper?.dispose(),
          };
        });
        atmo.post = made.hook;
      }
    },

    update(ctx, frame, asked) {
      if (!on) return;
      const { env, u, atmo } = ctx;
      const kept = u ? keptIn(first, (name) => u[name].value) : first;
      const made = atmo.hooked(key);
      const keeps = Boolean(made?.keeper && atmo.post === made.hook && play && ctx.score);
      const k = keeps ? heldBack(asked, frame.dt ?? 0, made.keeper.ready()) : asked;
      if (made) {
        made.parts.amount.value = k;
        made.parts.grain.value = atmo.wfx ? 1 : 0;
        if (u) made.parts.kept.value.copy(u[kept].value);
      }
      // (the keeper goes with its pass: the budget may have shed it since the hook and the keeper were made)
      if (keeps) {
        ctx.air.keep = made.keeper.draw;
        const at = ctx.placed?.();
        made.keeper.frame(play.step(frame.dt ?? 0, ctx.score, at?.place === home ? at : null)); // (the place before may stand there for a frame)
        atmo.k = k;
        return;
      }
      if (env) greyLights(env, k);
      if (u) for (let i = 0; i < COLOURS.length; i++) if (COLOURS[i] !== kept && u[COLOURS[i]]) grey(u[COLOURS[i]].value, k, 0);
      atmo.k = k;
    },

    dispose(ctx) {
      on = false;
      const made = ctx.atmo.hooked(key);
      if (made?.keeper && ctx.air?.keep === made.keeper.draw) {
        ctx.air.keep = null;
        made.keeper.rest(); // (the keeper stays with the hook, for the visits to come)
      }
      if (ctx.atmo.post === made?.hook) ctx.atmo.post = ctx.atmo.identity;
    },
  };
}
