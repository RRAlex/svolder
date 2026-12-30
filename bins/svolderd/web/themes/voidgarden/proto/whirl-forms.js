/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The whirlpool's builds as numbers: which one a visit gets and from what in the music, its proportions, and what of each the flight and the
// checks read. ./whirl.js draws them on the graphics card, the spout and the rocks in ./whirl-bodies.js. No three, no DOM.
//
//   funnel   the whole sea turns down into one throat
//   spout    a waterspout: the sea is drawn up into a turning column that opens into the cloud over it
//   ring     rings of rocks and arches, one inside the other, the water running round between them, the way through a gate in each
//   pair     two whirls that turn against each other, one with the light in it and one dark: where they meet the water stands up in a wall, the flight on the ridge under it
//
// All four are one water: a sheet round a middle, how deep it is, and what stands in it. A share of each (`sharesOf`, 0 to 1) says how much of it is
// there, so one grows into another. The measures of the music are the song's character when the place is made (./mood.js), each 0 to 1.

import { hash2 } from './noise.js';
import { clamp, lerp, sst } from '../num.js';
import { shareOf, sized } from './forms.js';

/** The builds, and what of each measure speaks for one: loud and heavy pulls down; fast and bright winds up; many hits and loud are many rocks; a clear tune in
 * quiet music is two voices that turn round each other. */
export const BUILDS = Object.freeze({
  funnel: { by: { bass: 0.7, loud: 0.9 } },
  spout: { by: { bright: 0.6, tempo: 0.9 } },
  ring: { by: { dense: 0.8, loud: 0.7 } },
  pair: { by: { tune: 0.8, loud: 0.1 } },
});
const ORDER = Object.keys(BUILDS);

/** The proportions: `[from, to, measure, reason]`; the measure runs from the first number to the second. */
export const PROPORTIONS = Object.freeze({
  deep: [0.8, 1.22, 'bass', 'heavy bass pulls deeper'],
  thick: [0.72, 1.4, 'bass', 'heavy bass makes a thick column'],
  bend: [0.35, 1.3, 'tune', 'a clear tune bends the column'],
  tall: [0.82, 1.25, 'loud', 'loud music builds the rocks high'],
  many: [0.45, 0.95, 'dense', 'many drum hits are many rocks'],
  rough: [0.7, 1.4, 'bright', 'bright sound is jagged, dull is worn'],
  second: [0.72, 1.18, 'hum', 'long bass notes make the second whirl great'],
  apart: [0.92, 1.12, 'bright', 'bright sound draws the two further apart'],
  wall: [0.78, 1.28, 'loud', 'loud music throws the water between them higher'],
});

export const RC = 92;
/** The way the flight goes by the middle: the bearing the middle has from it. */
export const BEAR = 0.44;
/** The second whirl: how far its bearing is from the first's, how far off it lies for the first's distance. The ridge between the two: how high it lies, what stands
 * on it as a crest, how wide it is. The wall of torn water over it: how high, and how far along the ridge (radians round the second whirl). */
export const TWIN = Object.freeze({ bear: 0.68, far: 1.42, ridge: -3, crest: 5, wide: 17, wall: 40, along: 0.86 });
/** The rocks: rings a step of the logarithm apart, how far out the outermost is, how many rings, how many places in a ring; the gate over the way: its width and height
 * for its distance from the middle, how thick its legs are. */
export const ROCKS = Object.freeze({ step: 0.8, out: 1.36, rings: 5, slots: 8, gate: 0.98, high: 0.68, leg: 0.085 });
/** The spout: its radius, how high its cloud hangs, how far that reaches, the others far off: `[bearing, distance, size]`. */
export const SPOUT = Object.freeze({ thin: 8.5, cloud: 118, wide: 520, others: Object.freeze([[-0.5, 330, 0.62], [0.95, 420, 0.8]]) });

export function planOf(r, forms, mood) {
  const P = { off: Math.floor(r() * 400), side: r() < 0.5 ? -1 : 1, foam: 0.8 + 0.4 * r(), forms, mood };
  sized(PROPORTIONS, mood, r, P);
  P.gates = { come: 1e6, stay: 1e6 };
  // (of two whirls the near one has the light in it, in a minor key the far one)
  P.litFirst = (mood?.minor ?? 0.5) + 0.5 * (r() - 0.5) < 0.5;
  return P;
}

/** How much of each build there is now, in their order, written into `out`. */
export function sharesOf(P, s, out = [0, 0, 0, 0]) {
  const k = s?.form ?? 0;
  for (let i = 0; i < 4; i++) out[i] = P.forms ? shareOf(P.forms, ORDER[i], k) : i === 0 ? 1 : 0;
  return out;
}
/** How big the second build is for what the music has changed: up to three tenths smaller. */
export const sizeOf = (P, name, s) => (P.forms?.[1] === name ? lerp(0.7, 1, clamp(((s?.far ?? 1) - 0.4) / 0.6)) : 1);

/** What a build makes of the pose of the moment: `over`, how deep the middle lies (1 the funnel, 0 flat, under 0 it stands); `look`, the level the view is
 * measured from; `bear`, the middle's bearing. In the order of the builds. */
export const BENT = Object.freeze({
  over: Object.freeze([
    (v, P) => (v > 0 ? v * P.deep : v),
    (v) => (v > 1 ? -0.09 + 0.8 * (v - 1) : v > 0 ? -0.09 * v : 0.62 * v),
    (v) => (v > 0 ? 0.34 * v : 0.7 * v),
    (v, P) => (v > 0 ? 0.92 * v * P.deep : 0.85 * v),
  ]),
  look: Object.freeze([(v) => v, (v) => 25 + 0.2 * (v + 13), (v) => 7 + 0.5 * (v + 13), (v) => -1 + 0.6 * (v + 13)]),
  bear: Object.freeze([(v) => v, (v) => Math.min(v, 0.2), () => 0.24, (v, P) => (TWIN.bear / 2) * P.apart]), // (the rocks stand round the middle: it keeps its place)
});

/** Where the rocks' rings are for the distance flown: the logarithm at which ring `k` lies is `k * ROCKS.step - ringsAt(z)`. */
export const ringsAt = (z) => (z * Math.cos(BEAR)) / RC;
const own = (P, k, j, n) => hash2(k * 13 + j * 101 + n * 7 + P.off, k * 31 + j * 5 + n * 57 + 3);
/** A rock `j` of the ring `k`: `{ at, wide, high, leg, yaw, skew }`: its turn from the way's own (at 0 the gate the way goes through), the opening's width (0: a stack), its
 * height, a leg's thickness, all for its distance from the middle, how it is turned from its place in the ring, and how far its crown lies to one side; null where there is none. ./whirl-bodies.js has the same numbers. */
export function rockOf(P, k, j) {
  const gate = j === 0;
  if (!gate && own(P, k, j, 1) > P.many) return null;
  const arch = gate || own(P, k, j, 2) < 0.36;
  const tall = P.tall * lerp(0.75, 1.2, own(P, k, j, 3));
  return {
    at: (j + (gate ? 0 : 0.34 * (own(P, k, j, 4) - 0.5))) * (TAU / ROCKS.slots),
    wide: gate ? ROCKS.gate : arch ? lerp(0.26, 0.44, own(P, k, j, 5)) : 0,
    high: (gate ? ROCKS.high * Math.max(tall, 0.9) : arch ? lerp(0.24, 0.6, own(P, k, j, 6)) * tall : lerp(0.12, 0.92, own(P, k, j, 6) ** 1.8) * P.tall),
    leg: ROCKS.leg * (gate ? 1 : lerp(0.7, 1.15, own(P, k, j, 7))),
    yaw: gate ? 0 : 0.9 * (own(P, k, j, 8) - 0.5),
    skew: (own(P, k, j, 7) - 0.5) * P.side,
  };
}
const TAU = Math.PI * 2;

/** The gates as the rocks come or go. One that stood by the camera then would come up through it, or sink on it: so when the rocks come, a gate this near (a logarithm)
 * stays under until it has gone by, and when they go, one this near stands until it is behind. */
export const GATES = Object.freeze({ come: -1.25, stay: -1.2 });
/** While none has moved yet: up to which ring the gates will come, from which ring on they will stand on. */
export function gatesAt(P, s) {
  P.gates.come = Math.floor((ringsAt(s.z) + GATES.come) / ROCKS.step);
  P.gates.stay = Math.ceil((ringsAt(s.z) + GATES.stay) / ROCKS.step);
}
/** How far the rock `j` of the ring `k` has risen, `share` of the build being there. */
function risen(P, k, j, share) {
  if (j !== 0) return sst(0, 1, share * 1.5 - own(P, k, j, 9) * 0.5);
  if (P.forms?.[1] === 'ring') return k <= P.gates.come ? sst(0, 0.45, share) : 0;
  return k >= P.gates.stay ? sst(0, 0.15, share) : sst(0.5, 0.95, share);
}

/** Whether a rock is within `room` of a place `(x, y, z)`; `middle` where the rings' middle is, `low(l)` the water's level at a logarithm, `share` how much of the rocks there is: they
 * rise out of the water and grow. */
export function rockNear(P, s, x, y, z, middle, room, low, share = 1) {
  const facing = Math.atan2(s.z - middle[1], P.line(s.z) - middle[0]);
  const dx = x - middle[0];
  const dz = z - middle[1];
  const l = Math.log(Math.max(Math.hypot(dx, dz), 1) / RC);
  const from = ringsAt(s.z);
  const mid = Math.round((l + from) / ROCKS.step);
  for (let k = mid - 1; k <= mid + 1; k++) {
    const at = k * ROCKS.step - from;
    if (at > ROCKS.out) continue;
    const far = RC * Math.exp(at);
    const foot = low(at);
    for (let j = 0; j < ROCKS.slots; j++) {
      const rock = rockOf(P, k, j);
      if (!rock) continue;
      const rise = risen(P, k, j, share) * sst(ROCKS.out, ROCKS.out - 0.2, at);
      const r = far * sst(-2.35, -1.7, at) * sst(0, 0.4, rise);
      if (r < 0.5) continue;
      const up = y - foot + (1 - rise) * (rock.high + 0.3) * r;
      const a = facing + rock.at - P.side * Math.tan(BEAR) * at;
      const [cx, cz] = [middle[0] + Math.cos(a) * far, middle[1] + Math.sin(a) * far];
      const yaw = facing - P.side * BEAR + rock.at + rock.yaw;
      const [px, pz] = [x - cx, z - cz];
      const across = -px * Math.sin(yaw) + pz * Math.cos(yaw);
      const along = px * Math.cos(yaw) + pz * Math.sin(yaw);
      const thick = rock.leg * r * 1.7;
      let d;
      if (rock.wide === 0) d = Math.hypot(across, along, Math.max(0, up - rock.high * r)) - thick * 1.35;
      else {
        d = Infinity;
        for (let i = 0; i <= 14; i++) {
          const t = (i / 14) * Math.PI;
          const u = -Math.cos(t);
          d = Math.min(d, Math.hypot(across - (Math.sign(u) * Math.abs(u) ** 0.72 + 0.55 * Math.sin(t) * rock.skew) * (rock.wide / 2) * r, along, up - Math.sin(t) ** 0.8 * rock.high * r) - thick);
        }
      }
      if (d < room) return true;
    }
  }
  return false;
}

/** How much of a place is the ridge between two whirls, 0 to 1: `r1`, `r2` its distances from the two, `big` how much of the second there is. */
export const ridgeAt = (r1, r2, big) => sst(0, 0.15, big) * Math.exp(-(((r2 / TWIN.far - r1 * big) / TWIN.wide) ** 2));
/** The way's heading: the middles keep their bearings from it, so none leaves the picture where the way bends. */
export const headingAt = (P, z) => Math.atan2(P.line(z - 40) - P.line(z), 40);
