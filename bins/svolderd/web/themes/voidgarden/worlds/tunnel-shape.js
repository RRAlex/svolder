/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The land tube's shape and its life on the music, pure (no clock, no random, nothing allocated per step). The tube's
// cross-section is the bounding ellipse (worlds/tunnel.js `TUBE`) scaled at each angle by a form's reach, the flight line
// takes a slow extra bend, light rings run down the tube on each kick, streaks rush past on each beat, and the wall opens
// into windows onto the outside and into side bores (forks).
//
//   FORMS, FORM_MIN        the section forms (round, square, hex, flower) and the least reach of each (1 = the ellipse)
//   SECTION                the forms' constants (`[mean, swing]`: reach = mean - swing * cos(n phi), the flower's plus), shared with
//                          the shader's twin (tsl/tunnel.js)
//   sectionScale(w, phi)   the reach (0 to 1) of the section `w` (four weights, one per form, summing to 1) at the angle `phi`
//                          round the wall (0 the floor, pi the roof): the sum of each form's reach times its weight
//   BEND                   the extra wave of the flight line: `{ amp, len, ramp, lead }`; `bendPhase(ph)` its phase from the line's two
//   RING, SHAPE            the rings' numbers (alive at most, seconds, units a second, width in units); the shape's others
//   forkAt(seed, z, out), winCell(seed, slot, out)
//                          the fork plan (the side bore of the cell ahead of depth `z`) and a forced window's angle and size:
//                          `{ on, z, ang, half, len }`, pure of the seed
//                          The bend is a function of depth, `shape.bendAt(z)`: a turn (a phrase boundary's) starts `lead` units past the camera,
//                          beyond the fill window, and eases over `ramp` units of depth, so the line the set pieces stand on
//                          inside the window never changes; `shape.bend` is its value at the camera
//   createShape()          the live shape: `{ w, bend, ringZ, ringE, ... }`, with
//                          `reset(seed)`, `force(form, win, fork)`, `step(dt, inp)` and `ripple(z)`; `inp` is
//                          `{ live, level, events, loud, bass, camZ }`
//
// Everything that launches rolls on the step's events: a kick makes a ring (and its ripple), a beat a few streaks, a phrase
// boundary (a `section` event, or the `GRID_BARS`th bar start after one, counted off the beats as the lenses do) may change the form, open a window
// or turn the bend. Nothing launches while `live` is false (silent, paused or muted) or `level` is 0 (Still, reduced
// motion), and what is on show then ends; Calm's `level` 0.5 halves every launch.

import { GRID_BARS } from '../layers/lens.js';

export const FORMS = Object.freeze(['round', 'square', 'hex', 'flower']);

/** Each form's reach at angle phi: `mean - swing * cos(n phi)` (the flower `mean + swing * cos`). The floor is phi 0. */
export const SECTION = Object.freeze({
  square: Object.freeze({ n: 4, mean: 0.92, swing: 0.08 }),
  hex: Object.freeze({ n: 6, mean: 0.933, swing: 0.067 }),
  flower: Object.freeze({ n: 6, mean: 0.88, swing: 0.12 }),
});

/** The least reach of each form (the share of the ellipse the section keeps at its flattest or deepest). */
export const FORM_MIN = Object.freeze([1, 0.84, 0.866, 0.76]);

export function sectionScale(w, phi) {
  const c4 = Math.cos(4 * phi);
  const c6 = Math.cos(6 * phi);
  return w[0]
    + w[1] * (SECTION.square.mean - SECTION.square.swing * c4)
    + w[2] * (SECTION.hex.mean - SECTION.hex.swing * c6)
    + w[3] * (SECTION.flower.mean + SECTION.flower.swing * c6);
}

/** The bend: a third wave on the flight line of this amplitude (units) and wavelength, scaled by the bend 0 to 1 at the depth
 * (`shape.bendAt(z)`), while the line's first two waves shrink by `shrink` of themselves at bend 1: the line's reach stays the
 * two waves' (14 units), which the land ring's width (`TUBE.arc`) is made for. A turn of the bend starts `lead` units ahead of
 * the camera (past the fill's window, worlds/fill-kit.js `WINDOW.ahead`) and eases over `ramp` units of depth. */
export const BEND = Object.freeze({
  amp: 7, len: 211, shrink: 0.5, ramp: 210, lead: 420, behind: 100,
});
export const bendPhase = (ph) => ph.p1 + 2 * ph.p2;

/** The rings: at most `max` alive, each `life` seconds, running `speed` units a second down the flight, `width` units wide;
 * their ripple is `ripple` of the tube's half height at the most. */
export const RING = Object.freeze({
  max: 3, life: 1.2, speed: 240, width: 7, ripple: 0.12, ahead: 30,
});

export const SHAPE = Object.freeze({
  /** streaks: the most alive, per beat, how far ahead they start (units) and the speed assumed before the camera has moved */
  streaks: 24, perBeat: 3, ahead: 240, fallback: 80,
  /** windows: how many at once, a visit's odds of having them, the bars one stays, and the cell of the forced ones (units) */
  windows: 2, visitOdds: 1 / 3, stayBars: [4, 8], winAt: [130, 250],
  /** forks: the plan's cell (units; a fork in each, 2.25 to 6.75 phrases apart) and how far ahead one shows */
  forkCell: 1152, forkReach: 600, forkPin: 70,
  /** the odds a phrase boundary changes the form, opens a window, turns the bend */
  formOdds: 0.5, windowOdds: 0.5, bendOdds: 0.4,
  /** morph and window ease, in bars */
  morphBars: [1, 2], easeBars: 0.7,
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (v) => {
  const x = clamp(v, 0, 1);
  return x * x * (3 - 2 * x);
};

/** A number 0 to 1 from two whole numbers (a murmur finaliser chained). */
const h2 = (a, b) => {
  let x = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b)) | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};
const seedOf = (seed) => Math.floor(seed * 4096) | 0;

/** The side bore of the plan's cell `cell` (`{ on, z, ang, half, len }`; `on` always, a fork in each cell): the angle is on a
 * side wall (the section's `phi`, either side). */
export function forkCell(seed, cell, out) {
  const s = seedOf(seed);
  const side = h2(s, cell * 7 + 1) < 0.5 ? -1 : 1;
  out.on = true;
  out.z = (cell + 0.25 + 0.5 * h2(s, cell * 7 + 2)) * SHAPE.forkCell;
  out.ang = side * (1.05 + 0.35 * h2(s, cell * 7 + 3));
  out.half = 0.55;
  out.len = 15;
  return out;
}

/** The fork ahead of depth `z` (the nearest one no further behind than a camera's own length, within reach), else `on` false. */
export function forkAt(seed, z, out) {
  const top = Math.floor((z + 60) / SHAPE.forkCell);
  for (let c = top; c >= top - 1; c--) {
    forkCell(seed, c, out);
    if (out.z <= z + 60 && out.z >= z - SHAPE.forkReach) return out;
  }
  out.on = false;
  return out;
}

/** The forced window `slot` (`tubewin:on`): `{ on, z, ang, half, len }` (its angle and size from the seed; the shape puts it ahead of the camera). */
export function winCell(seed, cell, out) {
  const s = seedOf(seed);
  const side = h2(s, cell * 11 + 4) < 0.5 ? -1 : 1;
  out.on = true;
  out.z = 0;
  out.ang = side * (0.5 + 1.7 * h2(s, cell * 11 + 6));
  out.half = 0.38 + 0.17 * h2(s, cell * 11 + 7);
  out.len = 22 + 14 * h2(s, cell * 11 + 8);
  return out;
}

export function createShape() {
  const self = {
    /** the section's weights (round, square, hex, flower), summing to 1 */
    w: [1, 0, 0, 0],
    /** the extra bend of the flight line at the camera's depth, 0 to 1 (the line's value at a depth is `bendAt`) */
    bend: 0,
    /** the bend's function of depth: the value before every turn and each turn's start depth and change (`rampN` of them live, the
     * change of an unused one 0) */
    bend0: 0,
    rampN: 0,
    rampZ: new Float64Array(2),
    rampD: new Float64Array(2),
    bendAt(z) {
      let v = self.bend0;
      for (let i = 0; i < self.rampN; i++) v += self.rampD[i] * smooth((self.rampZ[i] - z) / BEND.ramp);
      return v;
    },
    /** the rings: depth, and the envelope (0 to 1) that scales the ripple and the light */
    ringZ: new Float64Array(RING.max),
    ringE: new Float64Array(RING.max),
    /** the streaks: depth, the angle round the wall, the speed along the flight (units a second) and whether alive */
    streakZ: new Float64Array(SHAPE.streaks),
    streakTheta: new Float64Array(SHAPE.streaks),
    streakV: new Float64Array(SHAPE.streaks),
    streakOn: new Uint8Array(SHAPE.streaks),
    /** the openings: the windows (slots 0 and 1) and the fork (slot 2): depth, angle, half angle, half length, openness 0 to 1 */
    openZ: new Float64Array(3),
    openAng: new Float64Array(3),
    openHalf: new Float64Array(3),
    openLen: new Float64Array(3),
    openK: new Float64Array(3),
    /** the debug words' forcing: the form's index (-1 none), the windows and the fork ('on', 'off' or null) */
    forced: -1,
    forcedWin: null,
    forcedFork: null,
    /** the phrase counter and the form shown */
    phrases: 0,
    form: 0,
    /** a visit that has windows (a third of them) */
    hasWindows: false,
    ripple(z) {
      let s = 0;
      for (let i = 0; i < RING.max; i++) {
        const e = self.ringE[i];
        if (e > 0) {
          const x = (z - self.ringZ[i]) / RING.width;
          s += e * Math.exp(-x * x);
        }
      }
      return s;
    },
    reset(seed) {
      st.raw = seed;
      st.seed = seedOf(seed);
      st.bar = -2;
      st.pre = 0;
      st.barS = 2;
      st.kicks = 0;
      st.beats = 0;
      st.kickAcc = 0;
      st.beatAcc = 0;
      st.morphK = 1;
      st.from.set([1, 0, 0, 0]);
      st.to.set([1, 0, 0, 0]);
      st.morphS = 1;
      st.bendEnd = 0;
      st.lastZ = null;
      st.pin = null;
      st.winPin = null;
      st.speed = SHAPE.fallback;
      st.slotLeft[0] = 0;
      st.slotLeft[1] = 0;
      st.slotOn[0] = 0;
      st.slotOn[1] = 0;
      self.w[0] = 1; self.w[1] = 0; self.w[2] = 0; self.w[3] = 0;
      self.bend = 0;
      self.bend0 = 0;
      self.rampN = 0;
      self.rampD.fill(0);
      self.form = 0;
      self.phrases = 0;
      self.hasWindows = h2(st.seed, 77) < SHAPE.visitOdds;
      self.ringE.fill(0);
      self.streakOn.fill(0);
      self.openK.fill(0);
      applyForce();
    },
    /** Force a form (its name or index; null releases), the windows and the fork ('on', 'off', null). */
    force(form, win = null, fork = null) {
      self.forced = typeof form === 'string' ? FORMS.indexOf(form) : (form ?? -1);
      self.forcedWin = win;
      self.forcedFork = fork;
      st.pin = null;
      st.winPin = null;
      applyForce();
    },
    step(dt, inp) {
      const live = inp.live !== false;
      const level = inp.level ?? 1;
      const events = inp.events ?? null;
      const camZ = inp.camZ ?? 0;
      // the flight's own speed, from the camera's depth (a still frame, with no step, keeps the last)
      if (st.lastZ !== null && dt > 0) {
        const v = Math.abs(camZ - st.lastZ) / dt;
        if (v > 1 && v < 2000) st.speed += (v - st.speed) * (1 - Math.exp(-dt * 4));
      }
      st.lastZ = camZ;
      const go = live && level > 0;
      let phrase = false;
      if (go && events) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === 'kick') {
            st.kickAcc += level;
            if (st.kickAcc >= 1) {
              st.kickAcc -= 1;
              launchRing(camZ, inp.bass ?? 0.5, e.amp);
            }
          } else if (e.type === 'beat') {
            if (Number.isFinite(e.bpm) && e.bpm > 30) st.barS = clamp(240 / e.bpm, 1, 4);
            st.beatAcc += level;
            if (st.beatAcc >= 1) {
              st.beatAcc -= 1;
              launchStreaks(camZ, inp.loud ?? 0.3);
            }
            // the bars count from the section's entry, as the lenses' do (the entry is bar -1, the first bar start after it bar 0);
            // until a section has come the bar starts are only counted: the GRID_BARSth is taken as the entry (a track that
            // never leaves 'intro' raises no section event and would never change)
            if ((e.beat ?? 0) % 4 === 0) {
              if (st.bar >= -1) {
                st.bar++;
                if (st.bar > 0 && st.bar % GRID_BARS === 0) phrase = true;
              } else if (++st.pre >= GRID_BARS) {
                st.bar = -1;
                phrase = true;
              }
            }
          } else if (e.type === 'section') {
            st.bar = -1;
            phrase = true;
          }
        }
      }
      if (phrase) onPhrase(camZ);
      advance(dt, go, live, level, camZ);
    },
  };

  const st = {
    raw: 0, seed: 0, bar: -1, pre: 0, barS: 2, kicks: 0, beats: 0, kickAcc: 0, beatAcc: 0,
    ringAge: new Float64Array(RING.max), ringAmp: new Float64Array(RING.max),
    morphK: 1, morphS: 1, from: new Float64Array(4), to: new Float64Array(4), bendEnd: 0,
    pin: null, winPin: null, lastZ: null, speed: SHAPE.fallback, slotLeft: new Float64Array(2), slotOn: new Uint8Array(2),
    cell: { on: false, z: 0, ang: 0, half: 0, len: 0 },
    cell2: { on: false, z: 0, ang: 0, half: 0, len: 0 },
  };

  function setWeights(k) {
    for (let i = 0; i < 4; i++) self.w[i] = st.from[i] + (st.to[i] - st.from[i]) * k;
    // the end of a morph is exact (a one-hot), so a round tube is exactly round
    if (k >= 1) for (let i = 0; i < 4; i++) self.w[i] = st.to[i];
  }

  function applyForce() {
    if (self.forced >= 0) {
      for (let i = 0; i < 4; i++) st.to[i] = i === self.forced ? 1 : 0;
      st.from.set(st.to);
      st.morphK = 1;
      self.form = self.forced;
      setWeights(1);
    }
  }

  function launchRing(camZ, bass, amp) {
    // the oldest (the least envelope) of the three gives way when all are alive
    let slot = -1;
    let least = 2;
    for (let i = 0; i < RING.max; i++) {
      if (self.ringE[i] <= 0) { slot = i; least = -1; break; }
      if (self.ringE[i] < least) { least = self.ringE[i]; slot = i; }
    }
    self.ringZ[slot] = camZ - RING.ahead;
    self.ringE[slot] = 1;
    st.ringAge[slot] = 0;
    st.ringAmp[slot] = clamp(0.35 + 0.65 * bass, 0, 1) * clamp(amp ?? 1, 0.4, 1);
    st.kicks++;
  }

  function launchStreaks(camZ, loud) {
    for (let k = 0; k < SHAPE.perBeat; k++) {
      let slot = -1;
      for (let i = 0; i < SHAPE.streaks; i++) if (!self.streakOn[i]) { slot = i; break; }
      if (slot < 0) return;
      const n = ++st.beats * 5 + k;
      self.streakOn[slot] = 1;
      self.streakZ[slot] = camZ - SHAPE.ahead * (0.6 + 0.4 * h2(st.seed, n * 3 + 1));
      self.streakTheta[slot] = (h2(st.seed, n * 3 + 2) * 2 - 1) * 2.6;
      // rushing toward the camera: the flight's speed times one plus the loudness, with a spread
      self.streakV[slot] = st.speed * (1 + loud) * (0.85 + 0.3 * h2(st.seed, n * 3 + 3));
    }
  }

  function onPhrase(camZ) {
    self.phrases++;
    const p = self.phrases;
    if (self.forced < 0 && h2(st.seed, p * 13 + 1) < SHAPE.formOdds) {
      const next = (self.form + 1 + Math.floor(h2(st.seed, p * 13 + 2) * 3)) % 4;
      const bars = SHAPE.morphBars[0] + Math.floor(h2(st.seed, p * 13 + 3) * (SHAPE.morphBars[1] - SHAPE.morphBars[0] + 1));
      st.from.set(self.w);
      for (let i = 0; i < 4; i++) st.to[i] = i === next ? 1 : 0;
      st.morphK = 0;
      st.morphS = bars * st.barS;
      self.form = next;
    }
    if (self.hasWindows && self.forcedWin === null && h2(st.seed, p * 13 + 4) < SHAPE.windowOdds) {
      for (let s = 0; s < SHAPE.windows; s++) {
        if (st.slotOn[s] || self.openK[s] > 0.001) continue;
        const u = h2(st.seed, p * 13 + 5);
        const side = h2(st.seed, p * 13 + 6) < 0.5 ? -1 : 1;
        self.openZ[s] = camZ - 150 - 90 * u;
        self.openAng[s] = side * (0.5 + 1.7 * h2(st.seed, p * 13 + 7));
        self.openHalf[s] = 0.38 + 0.17 * h2(st.seed, p * 13 + 8);
        self.openLen[s] = 24 + 16 * h2(st.seed, p * 13 + 9);
        const bars = SHAPE.stayBars[0] + Math.floor(h2(st.seed, p * 13 + 10) * (SHAPE.stayBars[1] - SHAPE.stayBars[0] + 1));
        st.slotLeft[s] = bars * st.barS;
        st.slotOn[s] = 1;
        break;
      }
    }
    // a turn of the bend: from `lead` units ahead (beyond the fill's window) over `ramp` units; with two turns still on their way the boundary lets it be
    if (h2(st.seed, p * 13 + 11) < SHAPE.bendOdds && self.rampN < 2) {
      const to = st.bendEnd > 0.5 ? 0 : 1;
      self.rampZ[self.rampN] = camZ - BEND.lead;
      self.rampD[self.rampN] = to - st.bendEnd;
      self.rampN++;
      st.bendEnd = to;
    }
  }

  function advance(dt, go, live, level, camZ) {
    // the rings and streaks: alive things end when the music stops (a pause or mute ends them fast, Still at once)
    const rate = !live ? 4 : 1;
    for (let i = 0; i < RING.max; i++) {
      if (self.ringE[i] <= 0) continue;
      if (level <= 0) { self.ringE[i] = 0; continue; }
      st.ringAge[i] += dt * rate;
      self.ringZ[i] -= RING.speed * dt * (live ? 1 : 0);
      const t = 1 - st.ringAge[i] / RING.life;
      self.ringE[i] = t > 0 ? t * t * st.ringAmp[i] : 0;
    }
    for (let i = 0; i < SHAPE.streaks; i++) {
      if (!self.streakOn[i]) continue;
      if (level <= 0 || !live) { self.streakOn[i] = 0; continue; }
      self.streakZ[i] += self.streakV[i] * dt;
      if (self.streakZ[i] > camZ + 40 || self.streakZ[i] < camZ - SHAPE.ahead - 80) self.streakOn[i] = 0;
    }
    // the form's morph (held while not live, and by Still)
    if (go && st.morphK < 1) {
      st.morphK = Math.min(1, st.morphK + dt / st.morphS);
      setWeights(smooth(st.morphK));
    }
    // a turn the whole view lies past is the line's value now
    while (self.rampN > 0 && camZ + BEND.behind <= self.rampZ[0] - BEND.ramp) {
      self.bend0 += self.rampD[0];
      self.rampZ[0] = self.rampZ[1];
      self.rampD[0] = self.rampD[1];
      self.rampD[1] = 0;
      self.rampN--;
    }
    self.bend = self.bendAt(camZ);
    // the windows: forced ones follow the plan's cells, the scheduled ones open, stay their bars and close
    if (self.forcedWin === 'on') {
      // `tubewin:on`: the two windows stand `winAt` units ahead of the camera, one behind the other (new ones once it has passed)
      if (st.winPin === null || camZ < st.winPin - 60) st.winPin = camZ - SHAPE.winAt[0];
      for (let slot = 0; slot < SHAPE.windows; slot++) {
        winCell(st.raw, slot, st.cell);
        self.openZ[slot] = st.winPin - (SHAPE.winAt[1] - SHAPE.winAt[0]) * slot;
        self.openAng[slot] = st.cell.ang;
        self.openHalf[slot] = st.cell.half;
        self.openLen[slot] = st.cell.len;
        self.openK[slot] = 1;
      }
    } else {
      const ease = dt / (SHAPE.easeBars * st.barS);
      for (let s = 0; s < SHAPE.windows; s++) {
        if (self.forcedWin === 'off' || level <= 0) {
          st.slotOn[s] = 0;
          self.openK[s] = 0;
          continue;
        }
        if (!live) continue;
        if (st.slotOn[s]) {
          st.slotLeft[s] -= dt;
          if (st.slotLeft[s] <= 0) st.slotOn[s] = 0;
        }
        const target = st.slotOn[s] ? 1 : 0;
        self.openK[s] += clamp(target - self.openK[s], -ease, ease);
        if (self.openK[s] < 0.001 && !st.slotOn[s]) self.openK[s] = 0;
      }
    }
    // the fork: the plan's, seeded content (it shows in a still too); `tubefork:on` holds one `SHAPE.forkPin` units ahead of the
    // camera (a new one once the camera has passed it), `tubefork:off` none
    if (self.forcedFork === 'on') {
      if (st.pin === null || camZ < st.pin - 60) st.pin = camZ - SHAPE.forkPin;
      forkCell(st.raw, 0, st.cell2);
      st.cell2.z = st.pin;
    } else if (self.forcedFork === 'off') {
      st.cell2.on = false;
    } else {
      forkAt(st.raw, camZ, st.cell2);
    }
    if (st.cell2.on) {
      self.openZ[2] = st.cell2.z;
      self.openAng[2] = st.cell2.ang;
      self.openHalf[2] = st.cell2.half;
      self.openLen[2] = st.cell2.len;
      self.openK[2] = 1;
    } else {
      self.openK[2] = 0;
    }
  }

  self.reset(0);
  return self;
}
