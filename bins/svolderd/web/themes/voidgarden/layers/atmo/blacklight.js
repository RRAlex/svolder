/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The blacklight atmosphere: a dark room where every thing glows in a colour of the scene's own palette, pulsing on the beat.
// A visit wears three of the palette's hues and its dark (`inksOf`: which three, and which of them leads, is the visit's
// seed's), never a colour of its own and never one hue all over: the two on the wide areas stand far apart on the wheel.
// The body takes the sky's and the land's lights to the visit's fluorescent colours each frame (`GLOW` says which light takes
// which, `FACES` what a visit's lit face changes in it),
// drives the palette's two colours (the river, the walls and the sparks read them: `u.colA`, `u.colB`) to the visit's two on
// the wide areas, at full strength, and puts a glow, a halo, on the centre piece wherever the `ctx.hero` record says it is
// (`at` and its size: whatever kind of centre piece shows), so a phone with the world effects off still reads blacklight.
// With the effects on (`ctx.atmo.wfx`) a post hook of its own (tsl/atmo/blacklight.js `blacklightHook`, one more pass in the chain's world-hook
// seam, existing only while the blacklight shows) takes the picture down into the dark, keeps the coloured parts glowing and
// outlines each thing in its own colour. The pulse rolls on the beat events (`frame.events`), never on a free clock: nothing
// pulses in silence, and nothing at Motion Still (the frame's level is 0), half as much in Calm. A
// blacklight that rolls into a visit at a section change has the body only (a hook changed mid-visit would compile at once).
//
//   createBlacklight()   the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), warm(ctx, on), extras }`
//   inksOf(hexes, key)   the visit's four colours `[L, C, h]` by role (`ROLES`: main, second, accent, dark) from the
//                        palette's hexes (palette.js `HEX`); the same palette and key give the same four. A hue that would
//                        go brown where it is dim leaves the golds for its neighbours
//   FACES                the one big thing with a lit face, by visit
//   GLOW                 the role each of the sky's and the land's lights glows in, and how strongly

import { clean, HEX, hueGap, luma, oklchLinear, oklchOf } from '../../palette.js';
import { hashStr, mulberry } from '../../rng.js';
import { blacklightHook, haloMesh } from '../../tsl/atmo/blacklight.js';
import { turnColour } from '../../tsl/lib.js';
import { patternOn } from '../../tsl/pattern.js';
import { LIGHTS } from './noir.js';
import { release } from './drift.js';
import { frameLevel } from '../marks.js';

/** The size the halo takes from a centre piece of size `size` as the atmosphere rolls in (`k`, 0 to 1): eased down to at most 5, so a big piece's
 * halo does not flood the lower half. Other readers of the piece's size are not touched. */
export const haloSizeOf = (size, k) => size - k * Math.max(0, size - 5);

/** How much of the picture's turn into the inks it leaves out while the song's own loop runs: the loop's three colours are seen in the dark room. */
const BESIDE = 0.55;

/** The roles of a visit's colours: the near things' and the land's light, the sky's and the far things', the brightest
 * points', and the room's dark. */
export const ROLES = Object.freeze(['main', 'second', 'accent', 'dark']);

/** Each role's lightness and chroma: light and at full strength over a near black. */
const INKS = Object.freeze({
  main: Object.freeze([0.8, 0.27]), second: Object.freeze([0.68, 0.26]), accent: Object.freeze([0.9, 0.18]), dark: Object.freeze([0.2, 0.1]),
});
/** How far a role's lightness goes toward its palette colour's own, and the least share of its chroma it keeps. */
const OWN_L = 0.2;
const VIVID = 0.75;
/** The two colours on the wide areas stand at least this far apart on the wheel (degrees), and in lightness. */
export const APART = 90;
const APART_L = 0.07;
/** The violet side of the wheel (degrees): with one colour in `VIOLET`, the other stays out of the whole side `COOL`, or the
 * two and their mixes read as one violet. */
const VIOLET = Object.freeze([265, 345]);
const COOL = Object.freeze([215, 360]);
const within = (h, [from, to]) => h > from && h < to;
/** The hue the room's dark takes for `h`: a near black is brown in the golds, so they go to the wine reds or the greens, and
 * the violets to the blues or the wine reds. */
const darkOf = (h) => {
  if (h > 15 && h < 118) return h < 66 ? 12 : 120;
  if (within(h, VIOLET)) return h < 305 ? 262 : 348;
  return h;
};
/** A gold goes brown or olive where it is dim: on a wide area it leans into the reds or the greens (`[L, C, h]`). */
const wide = ([L, C, h]) => [L, C, h > 42 && h < 80 ? 42 - (h - 42) / 3 : h >= 80 && h < 118 ? 118 + (118 - h) / 3 : h];

const violets = (a, b) => (within(a, VIOLET) && within(b, COOL)) || (within(b, VIOLET) && within(a, COOL));
/** True when two hues share the wide areas without reading as one. */
const farApart = (a, b) => hueGap(a, b) >= APART && !violets(a, b);

export function inksOf(hexes, key) {
  const r = mulberry(hashStr(`inks:${key}`));
  // the lead's hue, its neighbour's, the accent's and the far side's (150 degrees from the lead: one far pair always is)
  const own = [HEX.lit, HEX.secondary, HEX.accent, HEX.split].map((i) => oklchOf(hexes[i] ?? hexes[HEX.lit]));
  const pairs = [];
  let most = [0, 1];
  let gap = -1;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (i === j) continue;
      const [a, b] = [wide(own[i])[2], wide(own[j])[2]];
      if (farApart(a, b)) pairs.push([i, j]);
      if (hueGap(a, b) > gap) [gap, most] = [hueGap(a, b), [i, j]];
    }
  }
  const [near, far] = pairs[Math.floor(r() * pairs.length)] ?? most;
  const picked = [wide(own[near]), wide(own[far])];
  // the small lights take one of the two left, not one that mixes into violet with a wide area's
  const left = own.filter((_, i) => i !== near && i !== far);
  const fit = left.filter((c) => !violets(c[2], picked[0][2]) && !violets(c[2], picked[1][2]));
  picked.push((fit.length ? fit : left)[Math.floor(r() * (fit.length || 2))]);
  // the room's dark lies under both wide colours and stands away from both: a hue of the two left, leaned a little where it
  // comes close to one of them
  let away = -1;
  for (const [, c, h] of left) {
    for (const lean of [0, 15, -15, 30, -30, 45, -45]) {
      const hue = darkOf((h + lean + 360) % 360);
      const least = Math.min(hueGap(hue, picked[0][2]), hueGap(hue, picked[1][2]));
      if (least > away) [away, picked[3]] = [least, [0, c, hue]];
    }
  }
  const tilt = (r() - 0.5) * 0.08;
  const out = ROLES.map((role, i) => {
    const [L, C] = INKS[role];
    const [l, c, h] = picked[i];
    return i === 3 ? [L, Math.min(C, Math.max(c, C * 0.7)), h] : clean(L + (l - L) * OWN_L + (i < 2 ? tilt : 0), Math.min(C, Math.max(c * 1.25, C * VIVID)), h);
  });
  if (Math.abs(out[0][0] - out[1][0]) < APART_L) {
    // the second goes darker, or the main one beside a yellow, which keeps its light (`clean`)
    const darker = (i) => clean(out[1 - i][0] - APART_L, out[i][1], out[i][2]);
    const low = darker(1)[0] < out[0][0] - APART_L / 2 ? 1 : 0;
    out[low] = darker(low);
  }
  return out;
}

export const GLOW = Object.freeze({
  sunC: Object.freeze(['accent', 0.9]),
  horC: Object.freeze(['second', 0.8]),
  midC: Object.freeze(['second', 0.45]),
  zenC: Object.freeze(['dark', 0.75]),
  skyB: Object.freeze(['second', 0.6]),
  ambC: Object.freeze(['dark', 0.8]),
  lightC: Object.freeze(['main', 1]),
  light2C: Object.freeze(['second', 1]),
  albT: Object.freeze(['main', 0.8]),
  grassC: Object.freeze(['main', 0.9]),
  folC: Object.freeze(['accent', 0.9]),
  wsC: Object.freeze(['second', 0.9]),
  wdC: Object.freeze(['dark', 0.8]),
});

/** The one big thing with a lit face, by visit: the sky low over the land, or the land itself. What its lights glow in instead of
 * `GLOW`'s, and how much of the sun is left. */
export const FACES = Object.freeze([
  Object.freeze({ name: 'sky', sun: 0.4, lights: Object.freeze({ horC: ['second', 2.6], midC: ['main', 1.2], skyB: ['second', 1.7] }) }),
  Object.freeze({ name: 'land', sun: 1.1, lights: Object.freeze({
    sunC: ['main', 1.2], ambC: ['second', 1.2], horC: ['second', 1.8], midC: ['second', 0.9], skyB: ['second', 1], albT: ['main', 1.1], grassC: ['main', 1.4],
  }) }),
]);

/** The worlds with no land under a sky, where one surface of a colour of its own (a gas, a wall, the water) fills the picture: two
 * lamps light it from two sides, each in its colour. */
const LAMPS = Object.freeze(['space', 'tunnel', 'underwater']);

/** The brightest a light raised for the lit face gets (its luminance), unless it was brighter before. */
const MOST = 0.42;

/** A light taken `k` of the way to the colour `ink` (linear) at its own brightness times `gain`. */
function glow(c, ink, gain, k) {
  const l = luma(c);
  const by = Math.min(l * gain, Math.max(l, MOST)) / Math.max(luma(ink), 0.12);
  c.r += (ink.r * by - c.r) * k;
  c.g += (ink.g * by - c.g) * k;
  c.b += (ink.b * by - c.b) * k;
}

/** The face the visit `seed` lights, one of `FACES`. */
export const faceOf = (seed) => FACES[hashStr(`face:${seed}`) % FACES.length];

/** The sky's and the land's lights in the inks of a visit whose lit face is `face`, `k` of the way. */
export function glowLights(env, ink, face, k) {
  for (let i = 0; i < LIGHTS.length; i++) {
    const [role, gain] = face.lights[LIGHTS[i]] ?? GLOW[LIGHTS[i]];
    glow(env[LIGHTS[i]].value, ink[role], gain, k * 0.85);
  }
  env.stars.value = Math.max(env.stars.value, 0.5 * k);
  env.sunI.value *= 1 - (1 - face.sun) * k;
}

/** The visit's colours now: `goal` and `base` (eased toward it as the palette's own colours are), and `ink`, turned by the
 * palette cue as they are. */
export function createInks(T, key) {
  const four = () => Object.fromEntries(ROLES.map((role) => [role, new T.Color()]));
  const [goal, base, ink] = [four(), four(), four()];
  const rgb = [0, 0, 0];
  const hsl = { h: 0, s: 0, l: 0 };
  let from = null;
  /** Aim at the palette `hexes`. */
  const aim = (hexes) => {
    from = hexes;
    inksOf(hexes, key).forEach(([L, C, h], i) => {
      oklchLinear(L, C, h, rgb);
      goal[ROLES[i]].setRGB(rgb[0], rgb[1], rgb[2]);
    });
  };
  return {
    ink,
    /** Move to the palette `hexes` (none: the one before, at first the uniform block `u`'s own), `rate` of the way, turned by
     * the palette cue. */
    move(hexes, rate, u) {
      const fresh = from === null;
      if (hexes && hexes !== from) aim(hexes);
      else if (fresh) aim([u.baseA, u.baseB, u.baseAccent, u.baseBase].map((c) => `#${c.getHexString()}`));
      for (let i = 0; i < ROLES.length; i++) {
        const role = ROLES[i];
        base[role].lerp(goal[role], fresh ? 1 : rate);
        turnColour(ink[role], base[role], u.palShift, T.SRGBColorSpace, hsl);
      }
    },
  };
}

/** A palette colour taken `k` of the way to the full strength of `ink`'s hue, times `boost`. */
function fluoresce(c, ink, k, boost) {
  const low = Math.min(ink.r, ink.g, ink.b) * 0.88;
  const by = 0.95 / Math.max(Math.max(ink.r, ink.g, ink.b) - low, 0.05);
  c.r = (c.r + ((ink.r - low) * by - c.r) * k) * boost;
  c.g = (c.g + ((ink.g - low) * by - c.g) * k) * boost;
  c.b = (c.b + ((ink.b - low) * by - c.b) * k) * boost;
}

export function createBlacklight() {
  let parts = null;
  return {
    name: 'blacklight',
    extras: true,

    build(ctx, seed) {
      const { atmo } = ctx;
      const halo = haloMesh(ctx);
      // shown while it is made only to be compiled (its level is 0, it draws nothing): a hidden object is not compiled
      halo.mesh.visible = atmo.warm === true;
      atmo.root.add(halo.mesh);
      parts = { halo, lit: false, pulse: 0, face: faceOf(seed), inks: createInks(ctx.T, seed) };
      if (atmo.wfx && !atmo.rolled) {
        const made = atmo.hook('blacklight', () => {
          const ink = () => ctx.S.uniform(new ctx.T.Color(1, 1, 1));
          const hookParts = { amount: ctx.S.uniform(1), beat: ctx.S.uniform(0), lamps: ctx.S.uniform(0), inks: { main: ink(), second: ink(), accent: ink(), dark: ink() } };
          return { hook: blacklightHook(ctx, hookParts), parts: hookParts };
        });
        atmo.post = made.hook;
      }
    },

    warm(ctx, on) {
      if (parts) parts.halo.mesh.visible = on || parts.lit;
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, u, atmo } = ctx;
      const { ink } = parts.inks;
      parts.inks.move(frame.palette, frame.u?.colRate ?? 1, u);
      const level = frameLevel(frame);
      const events = frame.events;
      parts.pulse *= Math.exp(-(frame.dt ?? 0) * 4);
      if (events) {
        for (let i = 0; i < events.length; i++) if (events[i].type === 'beat') parts.pulse = Math.min(1, level);
      }
      const made = atmo.hooked('blacklight');
      if (made) {
        made.parts.amount.value = k * (1 - BESIDE * patternOn(ctx));
        made.parts.beat.value = parts.pulse;
        made.parts.lamps.value = LAMPS.includes(ctx.world?.kind) ? 1 : 0;
        for (const role in made.parts.inks) made.parts.inks[role].value.copy(ink[role]);
      }
      if (env) {
        glowLights(env, ink, parts.face, k);
      }
      if (u) {
        const boost = 1 + 0.5 * parts.pulse * k;
        fluoresce(u.colA.value, ink.main, 0.9 * k, boost);
        fluoresce(u.colB.value, ink.second, 0.9 * k, boost);
      }
      // the centre piece's halo, wherever the record puts it this frame
      const hero = ctx.hero;
      const { halo } = parts;
      if (hero?.at && hero.t === frame.t && hero.at.size > 0) {
        halo.at.value.set(hero.at.x, hero.at.y, hero.at.z);
        halo.radius.value = haloSizeOf(hero.at.size, k) * 1.8;
        halo.level.value = k * (0.3 + 0.9 * parts.pulse);
        halo.inks[0].value.copy(ink.second);
        halo.inks[1].value.copy(ink.accent);
        parts.lit = true;
      } else {
        parts.lit = false;
      }
      halo.mesh.visible = parts.lit;
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      const { atmo } = ctx;
      release(atmo, [parts.halo.mesh]);
      if (atmo.post === atmo.hooked('blacklight')?.hook) atmo.post = atmo.identity;
      parts = null;
    },
  };
}
