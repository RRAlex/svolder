/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The frozen waves' builds as numbers: which one a visit gets and from what in the music, its proportions, and what of each the flight and the
// checks read. ./waves.js draws the water, ./waves-bodies.js the open sea's light, the ice and its plates. No three, no DOM.
//
//   hang     huge waves stopped as they break, the flight in the trough between two
//   tunnel   inside one of them: its lip comes down on the other side of the way, a tube of glass water with torn windows
//   swell    the open sea: long swells one behind the other under a low light, whose path lies on them
//   ice      the sea is frozen flat, and its broken plates stand along the way (from or to a tunnel they come and go in half of the change: `platesTurn`)
//
// One sheet of water is all four: the wave's own section, how far its lip is closed, and how much of it lies open. As a visit goes over, the
// change begins far ahead and comes to you (`turnedAt`). The measures of the music are the song's character when the place is made (./mood.js), each 0 to 1.

import { hash2, noise } from './noise.js';
import { clamp, lerp, sst } from '../num.js';
import { shareOf, sized } from './forms.js';

/** The builds, and what of each measure speaks for one: loud and full breaks the waves; heavy bass with long notes closes round you; soft and slow lies
 * open; bright and dense is hard and sharp. */
export const BUILDS = Object.freeze({
  hang: { by: { loud: 0.9, dense: 0.8 } },
  tunnel: { by: { bass: 0.9, hum: 0.6 } },
  swell: { by: { loud: 0.2, tempo: 0.2 } },
  ice: { by: { bright: 0.7, dense: 0.7 } },
});
const ORDER = Object.keys(BUILDS);

/** The proportions: `[from, to, measure, reason]`; the measure runs from the first number to the second. */
export const PROPORTIONS = Object.freeze({
  round: [13.5, 18.5, 'bass', 'heavy bass opens the tunnel wide'],
  torn: [0.25, 0.8, 'dense', 'many drum hits tear windows into it'],
  wind: [0.3, 1.5, 'tune', 'a clear tune winds its ribs'],
  long: [128, 74, 'tempo', 'a fast song shortens the swells'],
  heave: [0.72, 1.3, 'bass', 'heavy bass makes them high'],
  caps: [0.1, 0.8, 'loud', 'loud music whips them white'],
  many: [0.5, 1, 'dense', 'many drum hits are many plates'],
  tall: [0.8, 1.3, 'loud', 'loud music pushes the plates up high'],
  clear: [0.25, 0.9, 'bright', 'bright sound makes the ice clear, dull is frosted'],
});

const TAU = Math.PI * 2;
/** From one crest to the next; how far across the wave's trough lies before the flight line; its foot; the lean of the lip's arc there. */
export const PERIOD = 96;
export const LINE = 4;
export const BASE = 34;
export const LEAN = 0.44;
/** How far ahead of the camera what the acts raise begins and is whole. */
export const AHEAD = Object.freeze([8, 62]);
/** The tunnel's section: how far its lip turns, how high the arc's foot is and how far across its middle, for its radius. */
export const TUBE = Object.freeze({ turn: 3.62, foot: 1.2, middle: 0.905 });
/** A lip that nobody is under is thrown out and stopped in the air, with the hollow of its wave open below it: how far it turns at the most (over 2.7 it would
 * come round to its own foot, and from outside the wave would be a closed roll), how long it is on a wave that has not and that has broken, how thick the
 * sheet is there, and the crest height at which it has its full size: a wave laid low has a small lip. */
export const LIP = Object.freeze({ turn: 2.2, long: [9, 27], wide: [11, 15], whole: 18, least: 0.22 });
/** A crest's horns and dips: how close along it, how high, and from what crest height on they are there and whole. */
export const HORN = Object.freeze([0.047, 7, 6, 20]);
/** The plates: so many units between two rows, rows, places in a row (two by the way, two behind them, and the
 * pieces at the feet of the first two); `lane` what is left open beside the way; `thick` from the thinnest to the thickest, the pieces at the feet `bit` of it. */
export const PLATES = Object.freeze({ step: 10, rows: 24, slots: 6, near: [17, 27], back: [38, 70], lane: 11, thick: [1.7, 4.6], bit: 0.4 });

export function planOf(r, forms, mood) {
  return sized(PROPORTIONS, mood, r);
}

/** How far the visit has gone over at a place `gone` units ahead of the camera, when it has gone `k` of its way: far off it is ahead of here. */
export const turnedAt = (k, gone) => sst(0, 1, k * 1.5 - 0.5 * (1 - clamp(gone / 210)));
/** How big the second build is for what the music has changed: up to a quarter smaller. */
export const sizeOf = (P, s) => lerp(0.75, 1, clamp(((s?.far ?? 1) - 0.4) / 0.6));
/** `{ hang, tunnel, swell, ice }`, how much of each there is `gone` units ahead, written into `out` in the order of the builds. */
export function sharesAt(P, s, gone, out = [0, 0, 0, 0]) {
  const k = turnedAt(s?.form ?? 0, gone);
  for (let i = 0; i < 4; i++) out[i] = P.forms ? shareOf(P.forms, ORDER[i], k) : i === 0 ? 1 : 0;
  return out;
}

/** How far the ice's plates are in a visit that is `k` of its way: beside the tunnel they have half of the change for themselves, the half in which less of it stands, so the
 * dearest of both is never drawn at once. */
export const platesTurn = (P, k) => (P.forms?.[0] === 'tunnel' && P.forms[1] === 'ice' ? clamp(2 * k - 1) : P.forms?.[0] === 'ice' && P.forms[1] === 'tunnel' ? clamp(2 * k) : k);
/** How much of the plates stands `gone` units ahead, 0 to 1. */
export function platesAt(P, s, gone) {
  const k = turnedAt(platesTurn(P, s?.form ?? 0), gone);
  return shareOf(P.forms, 'ice', k);
}

/** Where the way through the water ends, so many units ahead: the eye of the wave (./waves-bodies.js `eyeOf`): in the tunnel, and in the tube the waves
 * close to in a drop, whose arc is `arc` units long and turns by `turn`; how much of the pipe's own radius it fills. When the next form takes the tunnel's
 * place the eye comes nearer in front of it, `near` at the least, and goes there. */
export const EYE = Object.freeze({ tunnel: 282, near: 120, tube: 186, arc: 74, turn: 3.05, wide: 1.1 });
/** The eye now, `[x, y, how far ahead, its radius, how much of it there is]` written into `out`: `near` the camera's or the flight's place on the way, `high`,
 * `lean`, `gate` and `roof` of the pose, `crest` the middle wave's height there. The tunnel's stands where the tunnel is, else the tube's. */
export function eyeAt(P, s, near, { high, lean, gate, roof }, crest, out = [0, 0, 0, 0, 0]) {
  const gone = P.forms?.[0] === 'tunnel' && P.forms[1] !== 'tunnel' ? clamp((1.5 * (s?.form ?? 0) - 0.25) / 0.42) : 0;
  const end = lerp(EYE.tunnel, EYE.near, gone);
  // (the walls open as soon as the roof is less than whole, and then nothing is left to end in it)
  const tunnel = sst(0.3, 0.52, sharesAt(P, s, end)[1]) * sst(0.9, 0.99, roof) * sst(EYE.near, EYE.near + 24, end);
  const tube = lean * (1 - gate) * (1 - sharesAt(P, s, 100)[1]) * (1 - Math.max(sharesAt(P, s, EYE.tube)[2], sharesAt(P, s, EYE.tube)[3]));
  const inside = tunnel >= tube;
  const ahead = inside ? end : EYE.tube;
  const R = inside ? P.round : EYE.arc / EYE.turn;
  out[0] = P.line(near - ahead) + (inside ? 0 : (BASE - R * Math.cos(LEAN) - LINE) * P.side);
  out[1] = inside ? R * (TUBE.foot - Math.sin(LEAN)) + 0.4 : crest * Math.max(high, 0) - R * Math.sin(LEAN);
  out[2] = ahead;
  out[3] = R * EYE.wide;
  out[4] = Math.max(tunnel, sst(0.75, 1, tube));
  return out;
}

/** The open sea's own height at a place, its swells one behind the other: `now` the water's seconds, `high` how high they stand for their own. The
 * shader has the same (./waves-bodies.js). */
export const SEA = Object.freeze({
  first: Object.freeze({ slant: 0.2, tall: 11.5, sharp: 2.1, speed: 0.36 }),
  second: Object.freeze({ short: 0.57, slant: -0.55, tall: 2.6, sharp: 1.4, speed: 0.52 }),
  third: 1.2,
});
export function seaAt(P, x, z, now) {
  const { first: a, second: b } = SEA;
  const k1 = TAU / P.long;
  const k2 = k1 / b.short;
  const g = noise(x * 0.0048 + P.off, z * 0.0095);
  const s1 = (Math.sin(z * k1 + x * k1 * a.slant * P.side + now * a.speed) * 0.5 + 0.5) ** a.sharp;
  const s2 = (Math.sin(z * k2 * 0.8 + x * k2 * b.slant * P.side + now * b.speed) * 0.5 + 0.5) ** b.sharp;
  return (s1 * a.tall * (g * 1.1 + 0.35) + s2 * b.tall) * P.heave + noise(x * 0.045 + P.off, z * 0.06) * SEA.third;
}
/** The frozen floor's height. */
export const floorAt = (P, x, z) => noise(x * 0.07 + P.off, z * 0.07) * 0.5;

const own = (P, k, q, n) => hash2(k * 13 + q * 101 + n * 7 + P.off, k * 31 + q * 5 + n * 57 + 3);
/** The plate `q` of the row `k`: `{ z, out, high, wide, thick, lean, tip, turn }`: its foot (`out` from the way, the sign its side), its size, how far it leans in
 * over the way, tips towards you and is turned from facing the way; null where there is none. ./waves-bodies.js has the same numbers. */
export function plateOf(P, k, q) {
  if (own(P, k, q, 1) > P.many) return null;
  const bit = q > 3;
  const near = q < 2 || bit;
  const [a, b] = near ? PLATES.near : PLATES.back;
  const h3 = own(P, k, q, 3);
  const high = (bit ? lerp(1.5, 7, h3 ** 2) : near ? lerp(11, 31, h3 ** 1.6) : lerp(20, 56, h3 ** 1.5)) * P.tall;
  const wide = high * lerp(0.4, 0.85, own(P, k, q, 4));
  const lean = lerp(0.02, 0.46, own(P, k, q, 6));
  const turn = lerp(0.35, 1.35, own(P, k, q, 8));
  // (one that stands across the way or leans in stands further off: the way stays open)
  const out = Math.max(lerp(a, b, own(P, k, q, 2)), PLATES.lane + 0.5 * wide * Math.sin(turn) + 12 * lean);
  return {
    z: (k + (own(P, k, q, 9) - 0.5) * 0.7) * PLATES.step, out: (q % 2 === 0 ? 1 : -1) * P.side * out, high, wide,
    thick: lerp(...PLATES.thick, own(P, k, q, 5)) * (bit ? PLATES.bit : 1), lean, tip: lerp(-0.22, 0.5, own(P, k, q, 7)), turn,
  };
}

/** Whether a plate stands within `room` of a place `dx` beside the way: it is taken for a leaning board as high and wide as it can be. */
export function plateNear(P, pose, K, share, dx, y, z, room) {
  if (y < 0 || Math.abs(dx) > 90) return false;
  const mid = Math.round(z / PLATES.step);
  for (let k = mid - 3; k <= mid + 3; k++) {
    for (let q = 0; q < PLATES.slots; q++) {
      const p = plateOf(P, k, q);
      if (!p || Math.sign(p.out) !== Math.sign(dx || 1)) continue;
      const high = p.high * Math.min(1, pose[K.high]) * share;
      if (y > high + room) continue;
      const foot = Math.abs(p.out) - p.lean * y;
      const reach = (p.wide / 2) * (1 - 0.5 * clamp(y / Math.max(high, 1)));
      const half = p.thick / 2 + 0.35; // (its faces are not quite even)
      const across = Math.abs(Math.sin(p.turn)) * reach + half + room;
      const along = Math.abs(Math.cos(p.turn)) * reach + half + room;
      if (Math.abs(Math.abs(dx) - foot) < across && Math.abs(z - p.z - p.tip * y) < along) return true;
    }
  }
  return false;
}
