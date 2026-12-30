/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The things of the worlds that play the song's own loop (./pattern.js), each in its own way and on its own voice: what is lit is the thing's own light, in its own shape, and
// never a figure laid over it. Every one is asked for by a shader that is built once; its cells stand in a branch that is not taken while the pattern does not run.
//
//   gasPlay(ctx)       space: the gas is lit from within, in shells round the way ahead (the kick) and in arms (the snare), their edges the gas's own:
//                      `(rgb, d, { n, dens, hue }) -> rgb`, `d` the direction from the eye, `n`, `dens`, `hue` the gas's noise, thickness and slow field there
//   seaPlay(ctx)       the cloud sea: light inside the clouds, in rings out from the foot of the centre piece (the kick) and in whole banks of it (the snare), whose borders are the
//                      clouds' own: `(rgb, { p, body, dist }) -> rgb`, `body` how thick the billow is (0 to 1)
//   mirrorPlay(ctx)    the mirror: the seam is lit in stretches out from its middle (the kick), the reflection's shades take another colour in bands away from the seam (the
//                      snare): `(p, fold) -> vec4(seam, its flash, reflection, 0)`, and `.of` its colours, `.on`
//   surfacePlay(ctx)   the water seen from below: rings of light on its underside, a beat after the seabed's (the kick): `(rgb, world) -> rgb`
//   weedPlay(ctx)      the kelp: rows further off with each strike, lit up from the root (the bass): `(rgb, ahead, up) -> rgb`
//   riverPlay(ctx)     the ground's water: a stretch of it is full of light, further off with each strike (the bass): `(water, ahead, side, ripple) -> water`, `ahead` metres
//                      from the camera, `side` across the channel (-1 to 1), `ripple` the water's own (0 to 1)
//   crownPlay(ctx)     what grows: whole trees in groups, their crowns lit from inside (the hats): `(col, x, rim, leaf) -> col`, `x` the tree's own number, `rim` how far its face
//                      turns away, `leaf` 0 on bark
//   sparkPlay(ctx, name, how)   small things by the hundred, each in one of `how.n` groups by its own number `x`: `(x) -> vec4(colour, lit)`;
//                      `.back` what is left of the light of all of them meanwhile, `.swell` and `.light` how much a struck one grows and burns
//   firePlay(ctx, n, own)         the arches: how bright the fire of the arch `n` burns, `own` its own light where the pattern does not run (all voices, eight arches a round)
//   fireLight(ctx, flame)         how those fires look, for the arches' shader; `flame` is the colour of their light without the pattern. The fire of an arch that is struck leaps up as a tall
//                      flame in the colour of the voice that struck it, and its light goes up the arch and out over the water in that colour. `n` is the arch:
//                      `power(n, w)` its light `w` (a factor of `flame`), `flame(n, tint, core)` the colour of the fire itself, `leap(n)` 0 to 1 how high it stands, `burns` the
//                      eight of a round, `(colour, leap)`, which `firePlay` writes
//   fireReach(S, leap, d2)      how much of a fire's light there is `sqrt(d2)` units off it: a lamp at the foot of its arch at rest, and up the whole arch when it leaps (nearer to it no
//                      brighter than at rest)
//   playedBy(ctx, name)         the same for a field of sprites (worlds/field.js), or null where the player `name` does not play

import { mod } from '../num.js';
import { flat, footOf, patternOf, patternOn, patternShare, plays, viewOf } from './pattern.js';

/** `rgb` with `paint` on it, which is not reached while the pattern does not run. */
export const over = (ctx, rgb, paint) => ctx.S.Fn(() => {
  const out = rgb.toVar();
  ctx.S.If(patternShare(ctx).on.greaterThan(0), () => { out.assign(paint(out)); });
  return out;
})();

/** The gas: how far round the way ahead the last shell is (radians, about), how much the gas pushes a shell's edge to and fro, how bright a lit cell is and what the rest keeps. */
const GAS = Object.freeze({ reach: 1.25, torn: 0.34, soft: 0.02, light: 1.5, rest: 0.45 });
export function gasPlay(ctx) {
  const { S } = ctx;
  const view = viewOf(ctx, 'gas', { voices: ['kick', 'snare'], n: 8 });
  const { of, on, through } = patternShare(ctx);
  return (rgb, d, { n, dens, hue }) => over(ctx, rgb, (own) => {
    const pushed = n.sub(0.5).mul(GAS.torn).toVar();
    const x = S.length(d.sub(S.vec3(0, 0.06, -1))).div(GAS.reach).add(pushed);
    const round = S.fract(S.atan(d.x, d.y).div(Math.PI * 2).add(hue.sub(0.5).mul(0.3)).add(view.flow.y));
    // (light needs something to fall on: thick gas is full of it, between the clouds a breath is left)
    const gas = dens.mul(1.35).add(S.smoothstep(0.3, 0.75, n).mul(0.45)).add(0.05).toVar();
    return flat(S, own, view.cell(0, S.max(x, 0), GAS.soft), view.cell(1, round, GAS.soft), of.map((c) => c.mul(gas)), GAS.light, GAS.rest, on);
  });
}

/** How far on the way a place `d` metres ahead is, 0 to 1 at `reach`: each stretch as much longer than the one before as looks as long. */
const away = (S, d, { near, reach }) => S.log(S.max(d, 0).div(near).add(1)).div(Math.log(reach / near + 1));

/** The sea of cloud: the first ring's width and the last ring's end (metres, each ring as much wider than the one before as looks as wide), how far the billows push a border. */
const SEA = Object.freeze({ near: 14, reach: 230, torn: 0.24, soft: 0.012, light: 1.45, rest: 0.55 });
export function seaPlay(ctx) {
  const { S } = ctx;
  const view = viewOf(ctx, 'sea', { voices: ['kick', 'snare'], n: 8 });
  const { of, on } = patternShare(ctx);
  const foot = footOf(ctx);
  return (rgb, { p, body, dist }) => over(ctx, rgb, (own) => {
    const pushed = body.sub(0.5).mul(SEA.torn).toVar();
    const x = away(S, S.length(p.xz.sub(foot)), SEA).add(pushed);
    const bank = S.fract(ctx.shading.nd2(p.xz.mul(0.012).add(S.vec2(7.1, 2.3))).x.mul(1.7).add(pushed.mul(0.5)));
    // (the light is in the cloud: the billows are full of it, the gaps between them are not)
    const full = S.smoothstep(0.2, 0.85, body).mul(1.05).add(0.16);
    const lit = flat(S, own, view.cell(0, S.max(x, 0), SEA.soft), view.cell(1, bank, SEA.soft), of.map((c) => c.mul(full)), SEA.light, SEA.rest, on);
    return S.mix(lit, own, S.smoothstep(SEA.reach * 0.85, SEA.reach * 1.25, dist));
  });
}

export function mirrorPlay(ctx) {
  const { S } = ctx;
  const seam = viewOf(ctx, 'seam', { voices: ['kick'], n: 7 });
  const face = viewOf(ctx, 'reflection', { voices: ['snare'], n: 5 });
  const { of, on } = patternShare(ctx);
  const play = (p, fold) => S.Fn(() => {
    const out = S.vec4(0).toVar();
    S.If(on.greaterThan(0), () => {
      const a = seam.cell(0, S.length(S.vec2(p.x, p.y)).mul(1.05), 0.004).toVar();
      const b = face.cell(0, fold.dist.mul(2), 0.004).toVar();
      out.assign(S.vec4(a.x.mul(a.z), a.y, b.x.mul(b.z), 0));
    });
    return out;
  })();
  return Object.assign(play, { of, on });
}

const SURFACE = Object.freeze({ near: 22, reach: 150, light: 1.5, rest: 0.6 });
export function surfacePlay(ctx) {
  const { S } = ctx;
  const view = viewOf(ctx, 'surface', { voices: ['kick'], n: 8, lag: 4 });
  const { of, on } = patternShare(ctx);
  const foot = footOf(ctx);
  return (rgb, world) => over(ctx, rgb, (own) => {
    const c = view.cell(0, away(S, S.length(world.xz.sub(foot)), SURFACE), 0.006).toVar();
    // (it shimmers where the water does)
    const shine = S.dot(own, S.vec3(0.3, 0.55, 0.15)).mul(1.9).add(0.05);
    return own.mul(S.mix(S.float(1), S.float(SURFACE.rest), on)).add(of[0].mul(c.x).mul(c.z).mul(c.y.mul(0.8).add(1)).mul(shine).mul(SURFACE.light).mul(on));
  });
}

const WEED = Object.freeze({ near: 12, reach: 110, light: 1.3, rest: 0.6 });
export function weedPlay(ctx) {
  const { S } = ctx;
  const view = viewOf(ctx, 'weed', { voices: ['bass|kick'], n: 9 });
  const { of, on } = patternShare(ctx);
  return (rgb, ahead, up) => {
    const at = S.varying(S.vec2(ahead, up));
    return over(ctx, rgb, (own) => {
      const c = view.cell(0, away(S, at.x, WEED), 0).toVar();
      return own.mul(S.mix(S.float(1), S.float(WEED.rest), on)).add(of[1].mul(c.x).mul(c.y.mul(0.8).add(0.8)).mul(at.y.mul(0.8).add(0.3)).mul(WEED.light).mul(on));
    });
  };
}

const RIVER = Object.freeze({ near: 9, reach: 130, light: 1.15, rest: 0.75 });
export function riverPlay(ctx) {
  const { S } = ctx;
  const view = viewOf(ctx, 'river', { voices: ['bass|kick'], n: 9 });
  const { of, on } = patternShare(ctx);
  return (water, ahead, side, ripple) => over(ctx, water, (own) => {
    const c = view.cell(0, away(S, ahead, RIVER), 0.006).toVar();
    // (the middle of the channel is deepest: it holds the most of it)
    const body = S.smoothstep(1.15, 0.2, S.abs(side)).mul(ripple.mul(0.75).add(0.4));
    return own.mul(S.mix(S.float(1), S.float(RIVER.rest), on)).add(of[1].mul(c.x).mul(c.z).mul(c.y.mul(0.7).add(1)).mul(body).mul(RIVER.light).mul(on));
  });
}

const CROWN = Object.freeze({ light: 1.1, rest: 0.8 });
export function crownPlay(ctx) {
  const { S } = ctx;
  const spark = sparkPlay(ctx, 'crowns', { n: 6 });
  const { on } = patternShare(ctx);
  return (col, x, rim, leaf) => {
    const c = S.varying(spark(x));
    return over(ctx, col, (own) => own.mul(S.mix(S.float(1), S.float(CROWN.rest), on)).add(c.xyz.mul(c.w).mul(rim.mul(0.85).add(0.28)).mul(leaf).mul(CROWN.light)));
  };
}

export function sparkPlay(ctx, name, { voices = ['hat|kick'], n = 6, lag = 0, swell = 0.9, light = 1.6 } = {}) {
  const { S } = ctx;
  const view = viewOf(ctx, name, { voices, n, lag });
  const { of, on } = patternShare(ctx);
  const play = (x) => S.Fn(() => {
    const out = S.vec4(0).toVar();
    S.If(on.greaterThan(0), () => {
      const c = view.cell(0, x, 0).toVar();
      out.assign(S.vec4(of[2], c.x.mul(c.y.mul(0.6).add(0.7)).mul(on)));
    });
    return out;
  })();
  return Object.assign(play, { back: S.float(1).sub(on.mul(0.4)), swell, light });
}

const FIRE = Object.freeze({ low: 0.1, lit: 0.9, now: 2.1, arches: 8 });
const fire = {};
export function firePlay(ctx, n, own) {
  const on = patternOn(ctx);
  const arch = mod(n, FIRE.arches);
  const burn = ctx.patternFires?.array[arch];
  if (!(on > 0)) {
    if (burn) burn.w = 0;
    return own;
  }
  patternOf(ctx).cell(fire, arch, FIRE.arches);
  if (burn) {
    const { r, g, b } = patternShare(ctx).of[fire.voice % 3].value;
    burn.set(r, g, b, Math.min(1, fire.lit * 0.6 + fire.now * 0.4) * on);
  }
  return own + (FIRE.low + fire.lit * FIRE.lit + fire.now * FIRE.now - own) * on;
}

export const fireReach = (S, leap, d2) => leap.mul(6).add(1).mul(360).div(d2.add(leap.mul(900)).add(70));

export function fireLight(ctx, flame) {
  const { S, T } = ctx;
  if (!plays('arches')) return { burns: null, power: (n, w) => w, flame: (n, tint) => tint, leap: () => S.float(0) };
  const burns = (ctx.patternFires ??= S.uniformArray(Array.from({ length: FIRE.arches }, () => new T.Vector4(1, 1, 1, 0)), 'vec4'));
  const { on } = patternShare(ctx);
  const of = (n) => burns.element(S.int(n.sub(S.floor(n.div(FIRE.arches)).mul(FIRE.arches))));
  return {
    burns,
    power: (n, w) => S.mix(S.vec3(1), of(n).xyz.div(flame), on).mul(w),
    flame: (n, tint, core) => S.mix(tint, S.mix(of(n).xyz, S.vec3(1), core.mul(0.25)).mul(of(n).w.mul(-0.45).add(1)), on), // (the tall one keeps its colour: it is light enough by its size)
    leap: (n) => of(n).w,
  };
}

const FIELDS = Object.freeze({ space: { n: 6 }, sea: { n: 5, swell: 0.12, light: 1.3 } });
export const playedBy = (ctx, name) => (plays(name) ? sparkPlay(ctx, `sparks:${name}`, FIELDS[name]) : null);
