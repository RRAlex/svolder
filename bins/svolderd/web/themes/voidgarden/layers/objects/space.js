/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The objects layer's space group (task 3.6): the asteroid field, the ringed giant, the space station, the meteor
// shower, the annular eclipse and the eclipse that becomes a black hole, and it draws the old comet, planet and
// black hole itself (TAKES): the comet's tail points away from the sun, the planet has a real terminator, an
// atmosphere rim and a ring that shadows it, the black hole is a lensed accretion disk. The numbers are
// space-physics.js (pure), the faces are space-draw.js and tsl/blackhole.js. The group keeps two lag clocks that
// run at the rig's light level: at Still (level 0) every age stops, so every kind keeps its frozen pose (and its
// dimming) and starts nothing new; at Calm (0.5) the slow things (spins, drifts, swirls) go at half speed and the
// moments are softer.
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
//   createSpace()  `{ kinds, build(ctx), update(frame, out) }`: `build` makes what the module draws (it may
//                         return a three object for the group) once for a mount; `update` runs after the plan's step
//                         each frame and writes into the plan's tables through `out` (`out.put.light / puff /
//                         body / glyph`, `out.moment(kind)` the piece of a kind (`on`, `born`, `life`, `x`, `y`,
//                         `z`, `size`, `side`, `k`), `out.vis(kind)` its fade and reach 0 to 1, `out.react`
//                         `{ pulse, loud }`, `out.t`, `out.cam`, `out.qs` the budget's share of the count)

import { hx } from '../marks-plan.js';
import { passOf, sequenceOf, tailPoint, meteorOf, HOLE_R } from './space-physics.js';
import { createEclipseDraw, createPlanetDraw } from './space-draw.js';
import { createHoleDraw, DISK, RS_CRIT } from '../../tsl/blackhole.js';
import { clamp, sst as smooth } from '../../num.js';

export const KINDS = Object.freeze(['asteroids', 'ringed', 'station', 'meteors', 'eclipse', 'eclipsehole']);
export const READY = Object.freeze(['asteroids', 'ringed', 'station', 'meteors', 'eclipse', 'eclipsehole']);
export const TAKES = Object.freeze(['comet', 'planet', 'blackhole']);
export const TRAITS = Object.freeze({
  life: Object.freeze({ asteroids: 26, ringed: 26, station: 26, meteors: 12, eclipse: 40, eclipsehole: 60 }),
  size: Object.freeze({}),
  sky: Object.freeze({ asteroids: 190, ringed: 205, station: 175, meteors: 180, eclipse: 225, eclipsehole: 225 }),
  moving: Object.freeze([]),
});

/** The sun's radius in world units for the eclipse kinds (they are at a sky depth of 225), the length of the pass
 * and of the sequence in seconds (a forced kind repeats them) and the speed of a sequence the VJ starts (it plays
 * once, faster, so the morph lands in the drop). */
export const ECLIPSE = Object.freeze({ sun: 11, passS: 34, sequenceS: 54, liveRate: 1.6 });
const TAU = Math.PI * 2;
const SUN_DEFAULT = Object.freeze({ x: 0, y: 0.05, z: -1 });

/** The group's drawing for one mount. `ctx` is the layer's (`T`, `S`, `lib`, `u`, `env`). */
export const createSpace = () => {
  // the records the physics helpers write into each step
  const passRec = {};
  const seqRec = {};
  const meteorRec = {};
  let ctx = null;
  let eclipse = null;
  let planets = null;
  let holes = null;
  let sunV = null;
  let object = null;
  // the world's sun direction (toward the sun) and scratch points: nothing is made per frame
  const sun = { x: 0, y: 0.05, z: -1 };
  const head = { x: 0, y: 0, z: 0 };
  const tail = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  // the moment each kind was placed for (its start time and key): a new start places it again
  const placed = Object.fromEntries(KINDS.map((k) => [k, { born: -1, k: -1 }]));

  /** Where the new sky kinds sit: along the sky across the world, at the height of the default camera's view. */
  function place(m, k, yLo, yRange, spread) {
    const p = placed[k];
    if (p.born === m.born && p.k === m.k) return;
    p.born = m.born;
    p.k = m.k;
    m.x += m.side * (spread * 0.3 + hx(m.k, 1, 31) * spread);
    m.y = yLo + hx(m.k, 2, 31) * yRange;
  }

  // the lag clocks: the seconds the group has not run (Still: all of a frame; Calm: half of it) and, per kind,
  // their values when the moment was first seen; an age is the plan's age less the lag since
  let lagP = 0;
  let lagC = 0;
  const seen = Object.fromEntries([...KINDS, ...TAKES].map((k) => [k, {
    born: -1, k: -1, p: 0, c: 0,
  }]));

  /** The age of the moment `m` of kind `k`: stopped at Still; `slow` also halves it at Calm. */
  function ageOf(k, m, now, slow) {
    const s = seen[k];
    if (s.born !== m.born || s.k !== m.k) {
      s.born = m.born;
      s.k = m.k;
      s.p = lagP;
      s.c = lagC;
    }
    return now - m.born - (slow ? lagC - s.c : lagP - s.p);
  }

  // the sky's own sun disc, faded while an eclipse shows (the eclipse draws the sun it covers): written only while
  // this module has an eclipse (or just had one)
  let fadedSun = 0;
  function sunTo(v) {
    const d = ctx?.env?.sunDisc;
    if (!d || (v === 0 && fadedSun === 0)) return;
    d.value = 1 - v;
    fadedSun = v;
  }

  // the dimming this module last wrote: it writes `u.dim` only while it has an eclipse (or just had one), so
  // another writer of the uniform (a check) is not overwritten at rest
  let wrote = 0;
  function dimTo(v) {
    if (!ctx?.u?.dim || (v === 0 && wrote === 0)) return;
    ctx.u.dim.value = v;
    wrote = v;
  }

  /** The sun's direction in the world (the sky's own, or the default ahead). */
  function readSun() {
    const v = ctx?.env?.sunDir?.value;
    if (v) {
      const l = Math.hypot(v.x, v.y, v.z) || 1;
      sun.x = v.x / l;
      sun.y = v.y / l;
      sun.z = v.z / l;
    } else {
      sun.x = SUN_DEFAULT.x;
      sun.y = SUN_DEFAULT.y;
      sun.z = SUN_DEFAULT.z;
    }
  }

  /** The planet's light direction in the view: the plan's seeded phase turned toward the sun's side. */
  function lightOf(m, camera, out) {
    let x = m.lx;
    let y = m.ly;
    let z = m.lz;
    if (sunV && camera && ctx?.env?.sunDir) {
      sunV.copy(ctx.env.sunDir.value).transformDirection(camera.matrixWorldInverse);
      x += sunV.x * 0.8;
      y += sunV.y * 0.4;
    }
    z = Math.max(z, 0.3) * 0.6;
    const len = Math.hypot(x, y, z) || 1;
    out.x = x / len;
    out.y = y / len;
    out.z = z / len;
  }
  const lv = { x: 0, y: 0, z: 1 };

  function update(frame, draw) {
    if (!eclipse) return;
    const lvl = frame.u?.light ?? 1;
    let nE = 0;
    let nP = 0;
    let nH = 0;
    let dim = 0;
    let shows = 0;
    const dt = Math.max(0, frame.dt ?? 0);
    lagP += lvl > 0 ? 0 : dt;
    lagC += (1 - Math.min(1, lvl)) * dt;
    const soft = lvl < 1 ? 0.5 : 1;
    const now = draw.t;
    // the beat's pulse and the loudness move nothing at Still
    const pulse = lvl > 0 ? draw.react.pulse : 0;
    const loud = lvl > 0 ? draw.react.loud : 0;
    const cam = draw.cam;
    const camera = frame.camera ?? null;
    readSun();

    // ---- the planet and the ringed giant
    for (let pk = 0; pk < 2; pk++) {
      const k = pk ? 'ringed' : 'planet';
      const m = draw.moment(k);
      const vis = draw.vis(k);
      if (!m.on || vis <= 0 || nP >= 2) continue;
      if (k === 'ringed') place(m, k, 40, 12, 70);
      const R = k === 'ringed' ? (14 + 4 * hx(m.k, 3, 31)) : m.size * (1 + 0.02 * pulse);
      const ph = k === 'ringed' ? hx(m.k, 4, 31) : m.ph;
      lightOf(m, camera, lv);
      planets.set(
        nP++, m.x, m.y, m.z, 2 * 2.6 * R * (1 + 0.012 * pulse),
        k === 'ringed' || ph > 0.4 ? 1 : 0, 0.3 + 0.28 * hx(m.k, 5, 31), (ph - 0.5) * 0.9, hx(m.k, 6, 31),
        k === 'ringed' ? 0.3 + 0.4 * ph : 0.55 + 0.4 * ph, lv.x, lv.y, lv.z, 0.1,
        k === 'ringed' ? 0.55 : 1, k === 'ringed' ? 1 : 0, vis,
      );
    }

    // ---- the annular eclipse (a pass of the moon over the sun) and the eclipse that becomes a black hole
    {
      const m = draw.moment('eclipse');
      const vis = draw.vis('eclipse');
      if (m.on && vis > 0) {
        place(m, 'eclipse', 38, 14, 60);
        const a = ageOf('eclipse', m, now, false);
        const st = passOf(((a / ECLIPSE.passS) % 1 + 1) % 1, passRec);
        const k = vis * st.fade;
        if (k > 0.004) {
          eclipse.set(
            nE++, m.x, m.y, m.z, 2 * 5 * ECLIPSE.sun, st.Rm, st.x, st.off, (hx(m.k, 7, 31) - 0.5) * 1.2,
            st.corona, st.beads, k, hx(m.k, 8, 31) * 10, 1, 1, st.ring + 0.25, a,
          );
        }
        dim = Math.max(dim, st.dim * k * soft);
        shows = Math.max(shows, k);
      }
    }
    {
      const m = draw.moment('eclipsehole');
      const vis = draw.vis('eclipsehole');
      if (m.on && vis > 0) {
        place(m, 'eclipsehole', 38, 14, 55);
        const a = ageOf('eclipsehole', m, now, false);
        const ac = ageOf('eclipsehole', m, now, true);
        // forced: the whole sequence over and over; started by the VJ: once, faster
        const run = (a * (m.forced ? 1 : ECLIPSE.liveRate)) / ECLIPSE.sequenceS;
        const st = sequenceOf(m.forced ? (run % 1 + 1) % 1 : Math.min(run, 1), seqRec);
        const k = vis * st.fade;
        const Sw = ECLIPSE.sun;
        if (st.eclipse > 0.004 && k > 0.004) {
          eclipse.set(
            nE++, m.x, m.y, m.z, 2 * 5 * Sw, st.Rm, st.x, st.off, (hx(m.k, 7, 31) - 0.5) * 1.2,
            st.corona, st.beads, k, hx(m.k, 8, 31) * 10, 1, st.eclipse, clamp(1 - st.cover), a,
          );
        }
        if (st.hole > 0.004 && k > 0.004 && nH < 2) {
          const Rh = HOLE_R * Sw;
          holes.set(
            nH++, m.x, m.y, m.z + 0.05, (2 * DISK.half * Rh) / RS_CRIT, k, st.disk, 0.2 + 0.12 * hx(m.k, 9, 31),
            (hx(m.k, 10, 31) - 0.5) * 0.7, hx(m.k, 11, 31), ac, st.hole, st.hole, st.hole * (0.55 + 0.45 * pulse), 1,
          );
        }
        const h = draw.hole;
        if (h && st.lens > 0.02) {
          h.on = true;
          h.x = m.x;
          h.y = m.y;
          h.z = m.z;
          h.r = HOLE_R * Sw * st.lens * k;
        }
        dim = Math.max(dim, st.dim * k * soft);
        shows = Math.max(shows, k);
      }
    }

    // ---- the black hole: a lensed accretion disk, the shadow, the photon ring, the stars in arcs
    {
      const m = draw.moment('blackhole');
      const vis = draw.vis('blackhole');
      if (m.on && vis > 0.004 && nH < 2) {
        const a = ageOf('blackhole', m, now, false);
        const ac = ageOf('blackhole', m, now, true);
        const R = m.size * smooth(0, 4, a) * (1 + 0.03 * pulse);
        if (R > 0.05) {
          holes.set(
            nH++, m.x, m.y, m.z, (2 * DISK.half * R) / RS_CRIT, vis, smooth(1, 5, a), 0.14 + 0.2 * m.ph,
            (m.ph - 0.5) * 0.8, hx(m.k, 12, 31), ac, 1, 1, 0.6 + 0.4 * pulse + 0.3 * loud, m.ph > 0.5 ? 1 : -1,
          );
          const h = draw.hole;
          if (h) {
            h.on = vis > 0.01;
            h.x = m.x;
            h.y = m.y;
            h.z = m.z;
            h.r = R * vis;
          }
        }
      }
    }

    // ---- the comet: a nucleus in its coma, an ion tail straight away from the sun, a dust tail bent behind
    {
      const m = draw.moment('comet');
      const vis = draw.vis('comet');
      if (m.on && vis > 0) {
        const a = ageOf('comet', m, now, false);
        head.x = m.x + m.vx * a;
        head.y = m.y + m.vy * a;
        head.z = m.z;
        vel.x = m.dx;
        vel.y = m.dy;
        draw.size('comet');
        draw.put.light(head.x, head.y, head.z, 1.8, 2.4 * (1 + 0.2 * pulse), vis * 0.85 * soft);
        draw.put.light(head.x, head.y, head.z, 1.95, 1, vis);
        const n = draw.cnt(24, 8);
        const len = (22 + 14 * loud) * (0.5 + 0.5 * soft);
        for (let i = 1; i <= n; i++) {
          const s = i / n;
          // the ion tail: thin, blue, straight
          tailPoint(tail, head, sun, s, len * 1.25, 0, null);
          draw.put.light(tail.x, tail.y, tail.z, 0.12 + 0.1 * s, 1.5 * (1 - s) + 0.35, vis * (1 - s) ** 1.3 * 0.8);
          // the dust tail: wide, warm, bent away from the motion
          tailPoint(tail, head, sun, s, len * 0.9, 0.35, vel);
          draw.put.light(tail.x, tail.y, tail.z, 4.2 + 0.5 * s, 3.4 * (1 - s * 0.5) + 0.6, vis * (1 - s) ** 1.6 * 0.5);
        }
        draw.size(null);
      }
    }

    // ---- the asteroid field: a belt of tumbling rocks, a glint as each turns its lit face to the sun
    {
      const m = draw.moment('asteroids');
      const vis = draw.vis('asteroids');
      if (m.on && vis > 0) {
        place(m, 'asteroids', 54, 22, 60);
        const ac = ageOf('asteroids', m, now, true);
        const n = draw.cnt(54, 16);
        const tilt = (hx(m.k, 13, 31) - 0.5) * 0.7;
        const ct = Math.cos(tilt);
        const st = Math.sin(tilt);
        for (let i = 0; i < n; i++) {
          const spd = 0.006 + 0.014 * hx(m.k, i, 32);
          const f = (hx(m.k, i, 33) + ac * spd) % 1;
          const bx = (f - 0.5) * 140;
          const by = (hx(m.k, i, 34) - 0.5) * 26;
          const size = 0.6 + 2.2 * hx(m.k, i, 35) ** 3;
          const glint = Math.max(0, Math.sin(ac * (0.4 + 1.6 * hx(m.k, i, 36)) + hx(m.k, i, 37) * TAU)) ** 3;
          const edge = smooth(0, 0.12, f) * (1 - smooth(0.88, 1, f));
          draw.put.light(m.x + bx * ct - by * st, m.y + bx * st + by * ct, m.z + (hx(m.k, i, 38) - 0.5) * 16,
            0.45 + 0.4 * hx(m.k, i, 39), size, vis * edge * (0.22 + 0.7 * glint));
        }
      }
    }

    // ---- the space station: a wheel turning about its hub, solar wings, windows, a strobe on the beat
    {
      const m = draw.moment('station');
      const vis = draw.vis('station');
      if (m.on && vis > 0) {
        place(m, 'station', 56, 14, 50);
        const a = ageOf('station', m, now, false);
        const ac = ageOf('station', m, now, true);
        const bob = Math.sin(a * 0.3) * 1.2;
        const cx = m.x;
        const cy = m.y + bob;
        const tl = 0.5 + 0.5 * hx(m.k, 14, 31);
        const Rw = 12 + 4 * hx(m.k, 15, 31);
        const nw = 24;
        const spinA = ac * 0.35;
        for (let i = 0; i < nw; i++) {
          const ang = (i / nw) * TAU + spinA;
          const ex = Math.cos(ang) * Rw;
          const ey = Math.sin(ang) * Rw * Math.sin(tl);
          const ez = Math.sin(ang) * Rw * Math.cos(tl);
          const on = hx(m.k, i, 40) > 0.25;
          draw.put.light(cx + ex, cy + ey, m.z + ez, on ? 4.7 : 1.1, on ? 0.9 : 0.6, vis * (on ? 0.9 : 0.5));
        }
        for (let sp = 0; sp < 4; sp++) {
          const ang = (sp / 4) * TAU + spinA;
          for (let j = 1; j <= 3; j++) {
            const rr = (j / 3.4) * Rw;
            draw.put.light(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr * Math.sin(tl),
              m.z + Math.sin(ang) * rr * Math.cos(tl), 1.1, 0.5, vis * 0.6);
          }
        }
        // the hub along the axis, and two solar wings
        for (let j = -3; j <= 3; j++) {
          draw.put.light(cx, cy + j, m.z + j * 0.6, 1.4, 1.1, vis * 0.85);
        }
        for (let w = 0; w < 2; w++) {
          const dir = w ? 1 : -1;
          for (let gx = 1; gx <= 4; gx++) {
            for (let gy = -1; gy <= 1; gy++) {
              draw.put.light(cx + dir * (Rw * 0.5 + gx * 2.4), cy + gy * 1.8 + 3, m.z - gx * 0.3, 0.3, 1.2,
                vis * 0.4 * (0.7 + 0.3 * Math.sin(a + gx)));
            }
          }
        }
        draw.put.light(cx, cy + 5.5, m.z, 4.1, 1.7 * (1 + pulse), vis * (0.3 + 0.7 * pulse));
      }
    }

    // ---- the meteor shower: streaks away from a radiant, each burning up as it goes
    {
      const m = draw.moment('meteors');
      const vis = draw.vis('meteors');
      if (m.on && vis > 0) {
        place(m, 'meteors', 52, 18, 40);
        const a = ageOf('meteors', m, now, false);
        const nm = soft < 1 ? 4 : 8;
        for (let j = 0; j < nm; j++) {
          const per = 1.4 + 1.8 * hx(m.k, j, 41);
          const dur = 0.9 + 0.7 * hx(m.k, j, 42);
          const cyc = Math.floor((a + hx(m.k, j, 43) * per) / per);
          const tau = ((a + hx(m.k, j, 43) * per) % per);
          if (tau > dur) continue;
          const s = tau / dur;
          const ms = meteorOf(s, meteorRec);
          // the radiant is up and to one side; each streak leaves it at its own angle
          const ang = (hx(m.k, j, 44 + cyc) - 0.5) * 2.2 + (m.side > 0 ? 0.6 : Math.PI - 0.6);
          const dx = Math.cos(ang);
          const dy = Math.sin(ang) * 0.6 - 0.35;
          const dl = Math.hypot(dx, dy);
          const sx = m.x + (hx(m.k, j, 45 + cyc) - 0.5) * 60;
          const sy = m.y + (hx(m.k, j, 46 + cyc) - 0.2) * 24;
          const sp = 80 + 50 * hx(m.k, j, 47);
          const hxp = sx + (dx / dl) * sp * tau;
          const hyp = sy + (dy / dl) * sp * tau;
          const L = 10 + 14 * hx(m.k, j, 48);
          draw.put.light(hxp, hyp, m.z, 4 + ms.heat, 2.6 * ms.size, vis * ms.lit);
          const nt = draw.cnt(5, 3);
          for (let i = 1; i <= nt; i++) {
            const f = i / nt;
            draw.put.light(hxp - (dx / dl) * L * f * ms.size, hyp - (dy / dl) * L * f * ms.size, m.z,
              4 + ms.heat * (1 - f), 1.6 * (1 - f * 0.6) * ms.size, vis * ms.lit * (1 - f) ** 1.4 * 0.8);
          }
          // the burning body sheds sparks as it comes apart
          if (s > 0.55) {
            for (let q = 0; q < 2; q++) {
              const side = q ? 1 : -1;
              draw.put.light(hxp + (-dy / dl) * side * (s - 0.55) * 9, hyp + (dx / dl) * side * (s - 0.55) * 9, m.z,
                4.1, 0.7, vis * ms.lit * 0.9);
            }
          }
        }
      }
    }

    eclipse.upload(nE);
    planets.upload(nP);
    holes.upload(nH);
    dimTo(dim);
    sunTo(shows);
  }

  return {
    kinds: KINDS,
    build(c) {
      ctx = c;
      const g = new c.T.Group();
      eclipse = createEclipseDraw(c);
      planets = createPlanetDraw(c);
      holes = createHoleDraw(c);
      sunV = new c.T.Vector3();
      g.add(eclipse.object);
      g.add(planets.object);
      g.add(holes.object);
      object = g;
      return object;
    },
    update,
    /** The layer sheds: the eclipse's dimming goes with it. */
    shed() {
      dimTo(0);
      sunTo(0);
    },
    dispose() {
      dimTo(0);
      sunTo(0);
      eclipse?.dispose();
      planets?.dispose();
      holes?.dispose();
    },
  };
};
