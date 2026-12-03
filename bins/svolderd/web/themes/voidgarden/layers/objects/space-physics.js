/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The space group's pure numbers (task 3.6): the eclipse's geometry, the eclipse-to-black-hole sequence, the
// comet's tail, the meteor's burn and the planet's ring shadow. Nothing here reads a clock or a random; every
// function is a function of its arguments, so a still and the node harness see the same numbers the shaders
// are fed. Lengths of the eclipse are in units of the sun's radius.
//
//   coverage(Rs, Rm, d)      the fraction of the sun's disc the moon hides (two discs, centres `d` apart)
//   contactGap(Rs, Rm, d)    the width of the thinnest sliver of sun left at a contact (second and third
//                            contact of a total or an annular eclipse), or -1 when not at a contact
//   beadsLevel(Rs, Rm, d)    0 to 1: Baily's beads, only inside the contact window (0 < gap < BEAD_WINDOW)
//   dimOf(cover)             the sky's dimming (0 to 1) for a covered fraction
//   passOf(s, out)           the annular eclipse (kind `eclipse`): `s` 0 to 1 over the pass
//   sequenceOf(s, out)       the eclipse that becomes a black hole (kind `eclipsehole`): `s` 0 to 1
//   PHASES                   the sequence's phases in order
//   tailPoint(out, head, sun, s, len, curve, vel)   a point of a comet's tail: away from the sun
//   meteorOf(s, out)         a meteor's burn at its life `s`: `{ lit, size, heat }`
//   ringShadow(P, L, n, rin, rout)   whether a point of a planet's lit side lies in its ring's shadow

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The width (in sun radii) below which a sliver of sun breaks into beads. */
export const BEAD_WINDOW = 0.06;

/** The part of the sun (radius `Rs`) the moon (radius `Rm`, centre `d` away) hides, 0 to 1: the lens of two
 * overlapping discs. */
export function coverage(Rs, Rm, d) {
  if (d >= Rs + Rm) return 0;
  if (d <= Math.abs(Rs - Rm)) return Rm >= Rs ? 1 : (Rm * Rm) / (Rs * Rs);
  const a = (d * d + Rs * Rs - Rm * Rm) / (2 * d * Rs);
  const b = (d * d + Rm * Rm - Rs * Rs) / (2 * d * Rm);
  const k = (-d + Rs + Rm) * (d + Rs - Rm) * (d - Rs + Rm) * (d + Rs + Rm);
  const area = Rs * Rs * Math.acos(clamp(a, -1, 1)) + Rm * Rm * Math.acos(clamp(b, -1, 1))
    - 0.5 * Math.sqrt(Math.max(0, k));
  return clamp(area / (Math.PI * Rs * Rs));
}

/** The thinnest sliver of the sun that is left when the moon's limb is near the sun's (a moon inside the sun's
 * disc leaves a ring, a moon larger than the sun leaves a crescent that closes): its width, or -1 where the
 * eclipse is partial or the sun is covered. */
export function contactGap(Rs, Rm, d) {
  if (Rm <= Rs) return d <= Rs - Rm ? Rs - Rm - d : -1;
  const w = Rs + d - Rm;
  return w > 0 ? w : -1;
}

/** Baily's beads, 0 to 1: nothing outside the contact window, where the sliver is narrower than the lunar
 * limb's valleys; rising from the contact itself and gone by the window's end. */
export function beadsLevel(Rs, Rm, d) {
  const w = contactGap(Rs, Rm, d) / Rs;
  if (w <= 0 || w >= BEAD_WINDOW) return 0;
  return smooth(0, 0.012, w) * (1 - smooth(0.03, BEAD_WINDOW, w));
}

/** The sky's dimming for the covered fraction `c` of the sun: a sun more than half hidden still lights the day
 * (an annulus dims the day a good half), the last of it takes the day away. */
export const dimOf = (c) => 0.92 * c ** 2.4;

const ease = (x) => x * x * (3 - 2 * x);

/** (passOf, sequenceOf and meteorOf write their result into the caller's `out` record and return it: no step
 * allocates.)
 * The annular eclipse of the kind `eclipse` at its progress `s` (0 to 1): the moon (a little smaller than the
 * sun) crosses the sun's face on a straight line through its centre and rests near it for a while (a cubic
 * path, slow in the middle), then leaves. `x` is the moon centre's signed place along its path. */
export function passOf(s, out) {
  const Rm = 0.93;
  const x = 2.4 * (1 - 2 * clamp(s)) ** 3;
  const d = Math.abs(x);
  const cover = coverage(1, Rm, d);
  const ring = 1 - smooth(0.7, 0.95, cover);
  out.x = x; out.off = 0; out.d = d; out.Rm = Rm; out.cover = cover; out.beads = beadsLevel(1, Rm, d);
  // the corona shows faintly in an annulus (the ring's glare drowns it) and fully only at totality
  out.corona = 0.08 * smooth(0.5, 0.9, cover);
  out.ring = ring;
  out.dim = dimOf(cover);
  // the fade of the whole pass at its ends
  out.fade = smooth(0, 0.04, s) * (1 - smooth(0.94, 1, s));
  return out;
}

/** The sequence's phases in order. */
export const PHASES = Object.freeze(['approach', 'annular', 'total', 'hold', 'morph', 'hole']);
/** Where each phase starts in `s` (the last ends at 1). */
export const PHASE_AT = Object.freeze([0, 0.16, 0.34, 0.5, 0.62, 0.86]);
/** The moon's radius while annular and at totality, and the black hole's shadow radius, in sun radii (the
 * shadow takes over the totality's black disc at the same size, so the change shows only in the light). */
export const MOON_ANNULAR = 0.92;
export const MOON_TOTAL = 1.06;
export const HOLE_R = MOON_TOTAL;

/** The eclipse that becomes a black hole at its progress `s` (0 to 1): the moon crosses the sun (annular), grows
 * to hide it (total), the dark disc holds with its corona, the corona collapses into a photon ring, an accretion
 * disk and the lensing grow round the disc, and the disc is the black hole. `eclipse` is how much of the eclipse
 * shows (the sun, the moon's disc, the corona), `hole` how much of the black hole. */
export function sequenceOf(s0, out) {
  const s = clamp(s0);
  let i = PHASES.length - 1;
  while (i > 0 && s < PHASE_AT[i]) i--;
  const Rm = MOON_ANNULAR + (MOON_TOTAL - MOON_ANNULAR) * ease(smooth(0.34, 0.5, s));
  // the approach: the moon slides in from beyond the sun's edge to its centre
  const x = 2.1 * (1 - ease(smooth(0, 0.16, s)));
  const off = 0.02 * smooth(0.4, 0.62, s);
  const d = Math.hypot(x, off);
  const cover = coverage(1, Rm, d);
  const morph = smooth(0.62, 0.8, s);
  const hole = smooth(0.7, 0.84, s);
  out.phase = PHASES[i]; out.i = i; out.x = x; out.off = off; out.d = d; out.Rm = Rm; out.cover = cover;
  out.beads = beadsLevel(1, Rm, d);
  out.corona = (0.1 + 0.9 * smooth(0.9, 1, cover)) * (1 - morph);
  // the sun's own light goes with the moon's disc into the hole
  out.eclipse = 1 - smooth(0.76, 0.86, s);
  out.hole = hole;
  out.disk = smooth(0.66, 0.86, s);
  out.lens = smooth(0.62, 0.82, s);
  out.dim = dimOf(cover) * (1 - 0.55 * smooth(0.62, 0.9, s)) * (1 - smooth(0.9, 0.99, s) * 0.6);
  out.fade = smooth(0, 0.03, s) * (1 - smooth(0.94, 1, s));
  return out;
}

/** A point of a comet's tail: the head moved `s * len` (s 0 to 1) away from the sun (`sun` the unit direction
 * toward it), the dust tail's `curve` bending it along the opposite of the comet's motion `vel` as the dust lags
 * (the ion tail has curve 0 and is straight). Written into `out` ({x,y,z}). */
export function tailPoint(out, head, sun, s, len, curve = 0, vel = null) {
  const l = s * len;
  const bend = curve * s * s * len;
  out.x = head.x - sun.x * l - (vel ? vel.x * bend : 0);
  out.y = head.y - sun.y * l - (vel ? vel.y * bend : 0);
  out.z = head.z - sun.z * l - (vel ? vel.z * bend : 0);
  return out;
}

/** A meteor burning up at its life `s` (0 to 1): its light climbs as it hits the air, peaks and falls with
 * its mass; it shrinks and cools from white to red. */
export function meteorOf(s0, out) {
  const s = clamp(s0);
  const mass = 1 - s ** 1.6;
  out.lit = smooth(0, 0.12, s) * mass ** 0.8 * (0.7 + 0.5 * Math.sin(Math.PI * Math.min(1, s * 1.4)));
  out.size = 0.35 + 0.65 * mass;
  out.heat = 1 - smooth(0.15, 0.95, s);
  return out;
}

/** Whether the point `P` (a planet's surface, the planet of radius 1 at the origin) is in the shadow of its ring:
 * the ring lies in the plane with normal `n` between the radii `rin` and `rout`, the light comes from the unit
 * direction `L`. The ray from P toward the light must cross the ring plane inside the ring. */
export function ringShadow(P, L, n, rin, rout) {
  const ln = L.x * n.x + L.y * n.y + L.z * n.z;
  if (Math.abs(ln) < 1e-6) return false;
  const t = -(P.x * n.x + P.y * n.y + P.z * n.z) / ln;
  if (t <= 0) return false;
  const q = { x: P.x + L.x * t, y: P.y + L.y * t, z: P.z + L.z * t };
  const r = Math.hypot(q.x, q.y, q.z);
  return r >= rin && r <= rout;
}
