/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The objects layer's fire group: fireworks on the beat, spark fountains, lava geysers and torches (task 3.3).
// Kinds listed in `KINDS` are known to the plan (their names parse as `?vg-debug=obj:<name>` and a forced one
// starts) but are not picked by the music until they are in `READY`: a kind that draws nothing is never started
// on its own. The module's contract (objects.js builds and steps every group the same way):
//
//   KINDS                 the group's kinds that this module draws, names in objects-plan.js's CATEGORIES
//   READY                 the kinds of `KINDS` that draw something now
//   TAKES                 the plan's old kinds (flock, bike, tower, comet, planet, blackhole ...) this module draws
//                         itself through `out.put` and `out.moment(kind)`: the plan then writes nothing for them
//   TRAITS                `{ life, size, sky, moving }` for the plan: a kind's life in seconds, its size
//                         factor, the depth of a kind in the sky (it follows the camera) and the kinds that
//                         move across the world on their own
//   createFire()  `{ kinds, build(ctx), update(frame, out) }`: `build` makes what the module draws (it may
//                         return a three object for the group) once for a mount; `update` runs after the plan's step
//                         each frame and writes into the plan's tables through `out` (`out.put.light / puff /
//                         body / glyph`, `out.moment(kind)` the piece of a kind (`on`, `born`, `life`, `x`, `y`,
//                         `z`, `size`, `side`, `k`), `out.vis(kind)` its fade and reach 0 to 1, `out.react`
//                         `{ pulse, loud }`, `out.t`, `out.cam`, `out.qs` the budget's share of the count)

import { hx } from '../marks-plan.js';

export const KINDS = Object.freeze(['fireworks', 'fountains', 'geysers', 'torches']);
export const READY = Object.freeze(['fireworks', 'fountains', 'geysers', 'torches']);
export const TAKES = Object.freeze([]);
export const TRAITS = Object.freeze({
  life: Object.freeze({ fireworks: 22, fountains: 24, geysers: 24, torches: 26 }),
  size: Object.freeze({ fireworks: 2.2, fountains: 2, geysers: 2.2, torches: 2 }),
  sky: Object.freeze({}),
  moving: Object.freeze([]),
});

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const fract = (x) => x - Math.floor(x);

/** The fireworks: bursts at most this many at once, how long a burst lives, its rocket's climb, the fall of a spark. */
export const SLOTS = 5;
export const BURST_LIFE = 3.4;
const CLIMB = 0.9;
const FIRE_G = 3.2;
/** Fireworks hues (the palette's two colours, a cool white, and the warm ramp's gold and red). */
const SHELL_HUE = Object.freeze([0.05, 0.95, 1.5, 4.9, 4.45, 0.5]);
/** How far into its burst the one a firework starts with is (a still shows an open burst). */
const PRIMED = CLIMB + 0.8;

/** The geyser's cycle: a rest and an eruption, seconds. */
const ERUPT = 2.4;

/** The first of the burst slots, `starts` their launch times, whose burst is over at `a`; -1 when all are lit. */
export function freeSlot(starts, a) {
  for (let s = 0; s < starts.length; s++) if (a - starts[s] > BURST_LIFE) return s;
  return -1;
}

/**
 * The group's drawing for one mount. Fireworks keep a ring of burst slots (the sparks are functions of
 * the slot's start and the age, so a step only reads them); a beat event launches one by a seeded roll into a slot
 * whose burst is over. Nothing launches without a beat event (silence, a pause, a mute) or in Still.
 */
export const createFire = () => {
  const bt = new Float64Array(SLOTS).fill(-1e9);
  const bx = new Float64Array(SLOTS);
  const by = new Float64Array(SLOTS);
  const bz = new Float64Array(SLOTS);
  const bh = new Float64Array(SLOTS);
  const bk = new Int32Array(SLOTS);
  const bv = new Int32Array(SLOTS);
  const st = { born: -1 };

  /** Starts a burst in slot `s`, `age` seconds ago. */
  function launch(m, s, a, beat, age, cx) {
    const k = m.k + beat * 31 + s;
    bt[s] = a - age;
    bx[s] = cx + (m.x - cx) * 0.45 + (hx(k, 1, 1) - 0.5) * 50;
    by[s] = m.y + 14 + hx(k, 2, 1) * 14;
    bz[s] = m.z + (hx(k, 3, 1) - 0.5) * 16;
    bh[s] = SHELL_HUE[Math.floor(hx(k, 4, 1) * SHELL_HUE.length)];
    bk[s] = k;
    bv[s] = Math.floor(hx(k, 5, 1) * 3);
  }

  function fireworks(m, a, vis, out, calm, frame) {
    if (st.born !== m.born) {
      st.born = m.born;
      bt.fill(-1e9);
      launch(m, 0, a, 0, PRIMED, out.cam.x);
    }
    const lv = frame.u?.light ?? 1;
    const ev = frame.events;
    if (lv > 0 && ev) {
      for (let i = 0; i < ev.length; i++) {
        const e = ev[i];
        if (e.type !== 'beat' || hx(m.k, e.beat, 7) >= (calm ? 0.25 : 0.5)) continue;
        const s = freeSlot(bt, a);
        if (s >= 0) launch(m, s, a, e.beat, 0, out.cam.x);
      }
    }
    const n = out.cnt(40, 12);
    for (let s = 0; s < SLOTS; s++) {
      const age = a - bt[s];
      if (age < 0 || age > BURST_LIFE) continue;
      if (age < CLIMB) {
        // the rocket climbs with a short tail of sparks
        const f = age / CLIMB;
        for (let i = 0; i < 4; i++) {
          const g = Math.max(0, f - i * 0.05);
          const y = m.y + (by[s] - m.y) * (1 - (1 - g) * (1 - g));
          out.put.light(bx[s] + Math.sin(g * 9 + s) * 0.3, y, bz[s], 4.6, 1.3 * (1 - i * 0.2),
            vis * (1 - i * 0.22) * 0.9);
        }
        continue;
      }
      const tau = age - CLIMB;
      const life = 1 - tau / (BURST_LIFE - CLIMB);
      const variant = bv[s];
      const speed = (variant === 2 ? 20 : 34) * (calm ? 0.5 : 1);
      const drag = variant === 2 ? 1.2 : 2.2;
      const reach = (1 - Math.exp(-drag * tau)) / drag;
      const fall = variant === 2 ? FIRE_G * 1.6 : FIRE_G;
      for (let i = 0; i < n; i++) {
        const u = hx(bk[s], i, 11);
        const th = hx(bk[s], i, 12) * TAU;
        let dx;
        let dy;
        let dz;
        if (variant === 1) {
          // a ring: a disc facing the camera
          dx = Math.cos(th);
          dy = Math.sin(th);
          dz = (u - 0.5) * 0.2;
        } else {
          // a sphere
          const c = u * 2 - 1;
          const r = Math.sqrt(1 - c * c);
          dx = r * Math.cos(th);
          dy = c;
          dz = r * Math.sin(th);
        }
        const sp = speed * (0.75 + 0.25 * hx(bk[s], i, 13));
        const flick = variant === 2 ? 0.8 : 0.55 + 0.45 * Math.abs(Math.sin(tau * 14 + i * 1.7));
        out.put.light(bx[s] + dx * sp * reach, by[s] + dy * sp * reach - 0.5 * fall * tau * tau * (variant === 2 ? 1 : 0.4),
          bz[s] + dz * sp * reach,
          variant === 2 ? 4.5 + 0.4 * (1 - life) : bh[s] + (hx(bk[s], i, 14) < 0.2 ? 1 : 0),
          (variant === 2 ? 1.3 : 1.6) * (0.5 + life * 0.7), vis * life ** 1.3 * flick * (0.95 + 0.45 * (1 - smooth(0, 0.25, tau))));
      }
      // the burst's flash
      out.put.light(bx[s], by[s], bz[s], bh[s], 20 * Math.exp(-tau * 6) + 1, vis * 0.6 * lv * Math.exp(-tau * 7));
    }
  }

  function fountains(m, a, vis, out, calm) {
    const r = out.react;
    const count = out.qs > 0.6 ? 2 : 1;
    const n = out.cnt(32, 10);
    const power = calm ? 0.7 : 1;
    for (let j = 0; j < count; j++) {
      const x0 = m.x + (j - 0.5 * (count - 1)) * 11;
      const z0 = m.z + j * 3;
      const v = (11 + 4 * r.loud + 3 * r.pulse) * power;
      const T = 2 * v / 13;
      out.put.light(x0, m.y + 0.6, z0, 4.3, 5 + 2 * r.loud, vis * (0.3 + 0.3 * r.pulse));
      for (let i = 0; i < n; i++) {
        const s = fract(a * (0.5 + 0.4 * hx(m.k, i + j * 97, 2)) + hx(m.k, i + j * 97, 1));
        const t = s * T;
        const ang = hx(m.k, i + j * 97, 3) * TAU;
        const sp = 1.2 + 3.2 * hx(m.k, i + j * 97, 4);
        out.put.light(x0 + Math.cos(ang) * sp * t * 0.5, m.y + 0.6 + v * t - 6.5 * t * t, z0 + Math.sin(ang) * sp * t * 0.5,
          4.95 - s * 0.7, 0.7 * (1 - 0.4 * s), vis * (1 - s * s) * 0.9);
      }
    }
  }

  function geysers(m, a, vis, out, calm) {
    const r = out.react;
    const period = 5.2 + 3 * hx(m.k, 1, 21);
    const ph = a % period;
    const open = smooth(0, 0.35, ph) * (1 - smooth(ERUPT - 0.6, ERUPT, ph));
    const surge = open * (calm ? 0.65 : 1) * (0.8 + 0.2 * r.loud + 0.15 * r.pulse);
    const H = 28 * surge;
    // the vent glows even at rest
    out.put.light(m.x, m.y + 0.6, m.z, 4.25, 10 + 6 * surge, vis * (0.25 + 0.45 * surge + 0.15 * r.pulse));
    const n = out.cnt(26, 8);
    for (let i = 0; i < n; i++) {
      const s = fract(a * (0.9 + 0.5 * hx(m.k, i, 2)) + hx(m.k, i, 1));
      out.put.light(m.x + (hx(m.k, i, 3) - 0.5) * 2.4 * (1 - s) + Math.sin(a * 5 + i) * 0.4, m.y + 0.8 + s * H,
        m.z + (hx(m.k, i, 4) - 0.5) * 2.4 * (1 - s), 4.9 - s * 0.7, 2.6 * (1 - 0.5 * s), vis * surge * (1 - s) ** 0.7);
    }
    // blobs thrown out of the column on arcs
    const nb = out.cnt(16, 5);
    for (let i = 0; i < nb; i++) {
      const s = fract(a * 0.7 + hx(m.k, i, 5));
      const t = s * 2.2;
      const ang = hx(m.k, i, 6) * TAU;
      const sp = 2 + 5 * hx(m.k, i, 7);
      out.put.light(m.x + Math.cos(ang) * sp * t, m.y + 1 + (10 + 16 * surge) * t - 10 * t * t, m.z + Math.sin(ang) * sp * t,
        4.3 + 0.3 * s, 2 + 1 * hx(m.k, i, 8), vis * surge * (1 - s * s));
    }
    // a little dark smoke above the vent
    for (let i = 0; i < 4; i++) {
      const s = fract(a * 0.12 + i * 0.25);
      out.put.puff(m.x + Math.sin(a * 0.5 + i) * 1.5 * s, m.y + 4 + s * (14 + H * 0.5), m.z,
        2 + s * 5, vis * 0.3 * Math.sin(Math.PI * s) * (0.3 + 0.7 * surge));
    }
  }

  function torches(m, a0, vis, out, calm) {
    const r = out.react;
    const a = calm ? a0 * 0.5 : a0;
    const count = out.qs > 0.6 ? 3 : 2;
    const nf = out.cnt(7, 4);
    for (let j = 0; j < count; j++) {
      const x0 = m.x + (j - 0.5 * (count - 1)) * 5.5;
      const z0 = m.z + (j % 2) * 2;
      const k = m.k + j * 13;
      const top = m.y + 6.5;
      for (let p = 0; p < 4; p++) out.put.light(x0, m.y + 0.8 + p * 1.4, z0, 4.02, 0.5, vis * 0.35);
      const flare = 1 + 0.5 * r.pulse + 0.3 * r.loud;
      out.put.light(x0, top + 1.5, z0, 4.3, 7 * flare, vis * (0.22 + 0.15 * r.pulse));
      for (let i = 0; i < nf; i++) {
        const s = fract(a * (1.1 + 0.6 * hx(k, i, 2)) + hx(k, i, 1));
        const fl = Math.sin(a * 11 + i * 3 + j) * 0.3 + Math.sin(a * 5.3 + i) * 0.25;
        out.put.light(x0 + fl * (1 - s * 0.5) * 0.8, top + s * 3.6 * flare, z0 + Math.cos(a * 7 + i) * 0.2,
          4.95 - s * 0.9, 1.5 * (1 - s * 0.6) + 0.2, vis * (1 - s) ** 0.7 * 0.9);
      }
    }
  }

  return {
    kinds: KINDS,
    build() { return null; },
    update(frame, out) {
      const calm = (frame.u?.calm ?? 0) > 0.5;
      for (const kind of KINDS) {
        const vis = out.vis(kind);
        if (vis <= 0.001) continue;
        const m = out.moment(kind);
        const a = out.t - m.born;
        out.size(kind);
        if (kind === 'fireworks') fireworks(m, a, vis, out, calm, frame);
        else if (kind === 'fountains') fountains(m, a, vis, out, calm);
        else if (kind === 'geysers') geysers(m, a, vis, out, calm);
        else torches(m, a, vis, out, calm);
        out.size(null);
      }
    },
  };
};

