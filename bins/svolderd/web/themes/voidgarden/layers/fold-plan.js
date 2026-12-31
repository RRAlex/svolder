/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ground that folds up: which visits have it, its clock, the bend itself and what the camera does. Pure: no GPU and no
// clock of its own (the layer hands in the beat and the events); a seed and a time give one picture.
//
// Through a build the country ahead of the camera, with its river, trees, towers and streets, hinges up round a wide arc:
// first the horizon lifts, then the land stands as a wall, and by the last bars it hangs upside down over the camera. The
// windows go out in the last beats before the drop; the drop snaps the land flat and a wave runs out through the ground.
// A song that only goes on has no build to offer: there it rises from a phrase line on, and falls eight bars later as if a drop had come.
//
// The bend is one function of a place on the flat land. The land is a sheet that leaves the level `FOLD.hinge` units ahead of
// the camera, follows an arc of radius `FOLD.radius` through the angle `turn` and goes straight on from there; a point's
// height stands on the sheet's normal. tsl/fold.js is its twin for the shaders: every layer that stands on the land takes it
// from there, what is placed whole on the CPU takes `foldMatrix`.
//
//   FOLD, MIRROR_TURN           the numbers
//   foldWord(search)            the address's `fold:<on|off|0..1>`, or null; `isFoldWord(word)`
//   foldDraw(seed)              whether a city visit of this seed folds if it can (a share of them)
//   landFolds(terrain)          whether a land is low enough round the flight to fold without meeting itself, and dry enough for a town
//   readFolds(terrain)          the same as a generator: it yields after each row of the land with the heights it read there, and ends with
//                               the answer as soon as that is known
//   sheetAt(s, turn, out)       the sheet `s` units past the hinge: `{ c, k, along, up }`, the cosine and sine of its slope,
//                               how far ahead of the hinge and how high it lies there
//   foldPoint(eye, u, x, y, z, out)   where the flat land's point is seen; `u` `{ turn, waveR, waveH }`
//   foldMatrix(eye, u, x, z, out)     the rigid move of what stands at (x, z), 16 numbers by columns
//   skyShut(dir, eye, turn)     how far the sheet stands before the sky in the direction `dir` (0 open to 1 shut)
//   riseAt(q)                   the share of the full angle at the share `q` of the rise
//   snapAt(age)                 what is left of the angle `age` seconds after the drop: past level once, then flat
//   aimFold(cam, state, out)    the camera with the fold's move on it (`cam` itself while the land is flat)
//   heldFold(share)             the state of a fold held at that share of its angle (stills)
//   foldInput(frame, out)       the clock's input read from a layer's frame
//   createFold()                `{ state, step(input), cut() }`

import { hashStr, mulberry } from '../rng.js';
import { clamp, lerp as mix, sst } from '../num.js';
import { askedWords } from '../address.js';

export const FOLD = Object.freeze({
  share: 0.62, // of the city visits that can fold (no liquid blobs, a low dry land: a quarter of them): 1 in 6 of all
  hinge: 17, // units ahead of the camera the land leaves the level
  radius: 50, // of the arc: the land overhead hangs at twice this
  peak: 3.02, // the full angle, radians: a little short of level overhead, so the far end falls away behind
  calm: 1.15, // Calm's: the land stands up as a wall, nothing hangs overhead
  bars: 8, // from flat to the full angle
  room: 8, // the scene has at least this many bars left when a fold begins: a build is 8 to 16
  late: 6, // a fold begins in the first bars of a build only
  settles: 6, // without a build it begins on the first phrase line after so many bars of the visit
  heave: 0.12, // how far each beat pushes it ahead of an even rise, radians (at most 0.4 of this)
  creep: 0.05, // the slow sway at the top, radians
  layBars: 2, // a fold without a drop lies down over this
  layS: 1.4, // and in this many seconds when something hurries it
  snap: 7.5, // the fall after a drop: per second, and its ring, radians a second
  ring: 6.6,
  under: 0.45, // the share of the ring kept below level
  hushS: 0.22, // the windows go out over this once the drop is heard coming
  wave: Object.freeze({ speed: 150, height: 6.5, decay: 1.5, width: 11, lasts: 3.2 }),
  after: 8, // bars after the drop the scene stays for
  quietS: 1.5, // this long without music lets the land down
  gapS: 1, // a step longer than this ends it at once (the page's own are a tenth of a second at most)
  look: Object.freeze({ pitch: 0.5, fov: 80, calmPitch: 0.24, roll: 0.05 }),
});

/** The angle by which the towers' reflections in the water have faded. */
export const MIRROR_TURN = 0.12;

export const isFoldWord = (w) => w === 'fold:on' || w === 'fold:off' || /^fold:(0(\.\d+)?|1(\.0+)?)$/.test(w);

/** The address's fold word: `on` (every city visit on the ground folds at each build), `off`, or a share of the angle held. */
export function foldWord(search) {
  const w = askedWords(search).find(isFoldWord);
  return w ? w.slice(5) : null;
}

export const foldDraw = (seed) => mulberry(hashStr(`fold:${seed}`))() < FOLD.share;

/** Where `landFolds` reads the land: how far along the flight and to a side, the steps, the height that is too high (under the
 * arc's radius by a tower) with the share of the places that may be, and the least share that is dry (`dry` high) within
 * `town` of the flight: the city stands there, and a lake folded up is an empty wall. */
const FITS = Object.freeze({
  from: -40, to: -1300, dz: 45, side: 100, dx: 20, high: 36, most: 0.02, town: 80, dry: 0.25, least: 0.75,
});

/** The places read, those near the flight, and how many of them may be too high and how many wet. */
const ROWS = Math.ceil((FITS.from - FITS.to) / FITS.dz);
const ACROSS = Math.floor((2 * FITS.side) / FITS.dx) + 1;
const HIGH_MOST = ROWS * ACROSS * FITS.most;
const WET_MOST = ROWS * (Math.floor((2 * FITS.town) / FITS.dx) + 1) * (1 - FITS.least);

export function* readFolds(terrain) {
  let over = 0;
  let wet = 0;
  for (let z = FITS.from; z > FITS.to; z -= FITS.dz) {
    const lane = (terrain.flightX ?? terrain.groundX ?? terrain.riverX)(z);
    for (let x = -FITS.side; x <= FITS.side; x += FITS.dx) {
      const h = terrain.height(lane + x, z, 3);
      if (h > FITS.high) over++;
      else if (Math.abs(x) <= FITS.town && !(h > FITS.dry)) wet++;
    }
    yield ACROSS;
    if (over > HIGH_MOST || wet > WET_MOST) return false;
  }
  return true;
}

export function landFolds(terrain) {
  const read = readFolds(terrain);
  let row = read.next();
  while (!row.done) row = read.next();
  return row.value;
}

export function sheetAt(s, turn, out = {}) {
  const side = turn < 0 ? -1 : 1;
  const top = Math.abs(turn);
  const th = clamp(s / FOLD.radius, 0, top);
  const rest = Math.max(s - top * FOLD.radius, 0);
  const c = Math.cos(th);
  const k = Math.sin(th);
  out.c = c;
  out.k = k * side;
  out.along = Math.min(s, 0) + k * FOLD.radius + rest * c;
  out.up = ((1 - c) * FOLD.radius + rest * k) * side;
  return out;
}

const sheet = {};

/** The drop's wave at a distance `d` from under the camera. */
export function waveAt(u, d) {
  if (!u.waveH) return 0;
  const x = (d - u.waveR) / FOLD.wave.width;
  return u.waveH * Math.exp(-x * x);
}

export function foldPoint(eye, u, x, y, z, out = {}) {
  sheetAt(eye.z - z - FOLD.hinge, u.turn, sheet);
  const h = y + waveAt(u, Math.hypot(x - eye.x, z - eye.z));
  out.x = x;
  out.y = sheet.up + h * sheet.c;
  out.z = eye.z - FOLD.hinge - sheet.along + h * sheet.k;
  return out;
}

export function foldMatrix(eye, u, x, z, out = new Array(16)) {
  sheetAt(eye.z - z - FOLD.hinge, u.turn, sheet);
  const { c, k } = sheet;
  const w = waveAt(u, Math.hypot(x - eye.x, z - eye.z));
  out[0] = 1;
  out[1] = out[2] = out[3] = out[4] = out[7] = out[8] = out[11] = out[12] = 0;
  out[5] = c;
  out[6] = k;
  out[9] = -k;
  out[10] = c;
  out[13] = sheet.up + w * c + k * z;
  out[14] = eye.z - FOLD.hinge - sheet.along + w * k - c * z;
  out[15] = 1;
  return out;
}

/** The sheet's steps `skyShut` looks along. */
const SHUT_STEPS = 24;
const SHUT_SOFT = 0.09;

export function skyShut(dir, eye, turn) {
  if (turn < 0.02) return 0;
  const ahead = -dir.z;
  const at = Math.atan2(dir.y, ahead);
  // the elevations the sheet fills, seen from the camera: from its foot up to its highest point on the arc and past it
  let top = -9;
  let was = null;
  for (let i = 0; i <= SHUT_STEPS; i++) {
    sheetAt((i / SHUT_STEPS) * (turn * FOLD.radius + 90), turn, sheet);
    let e = Math.atan2(sheet.up - eye.y, FOLD.hinge + sheet.along);
    if (was !== null && e < was - Math.PI) e += Math.PI * 2;
    was = e;
    top = Math.max(top, e);
  }
  const over = at < -Math.PI / 2 ? at + Math.PI * 2 : at;
  // a light far to a side stands clear of the sheet's ends only when it is nearly level
  return sst(-SHUT_SOFT, SHUT_SOFT, top - over) * sst(0.02, 0.3, turn);
}

export const riseAt = (q) => {
  const t = clamp(q);
  return 0.1 * t + 0.9 * t ** 1.7 * (2.4 - 1.4 * t);
};

export function snapAt(age) {
  if (age <= 0) return 1;
  const v = Math.exp(-age * FOLD.snap) * Math.cos(age * FOLD.ring) * (1 + age * 3);
  return v < 0 ? v * FOLD.under : v;
}

const fresh = () => ({
  on: false, // the land is not flat, or its wave still runs
  phase: 'rest', // rest, rise, snap, lay
  turn: 0, // the angle now, radians
  k: 0, // its share of the full angle, 0 to 1
  q: 0, // how far the rise is, 0 to 1
  bars: 0, // since the phase began
  age: 0, // seconds since the phase began
  from: 0, // the angle and the camera's share the phase began at
  fromView: 0,
  view: 0, // the camera's share of the move
  hush: 0, // 1: the windows are out
  flash: 0, // the drop's light in the windows and the streets
  waveR: 0,
  waveH: 0,
  calm: false, // Calm's fold: a wall, laid down softly
  owns: false, // the scene stays for this fold
  t: 0, // seconds of the fold in all, for its slow sway
  folds: 0, // how many this visit had
});

const peakOf = (level) => (level < 1 ? FOLD.calm : FOLD.peak);

/** The camera's share of the move at the share `k` of the angle: it follows once the horizon has lifted. */
const viewOf = (k) => sst(0.04, 0.85, k);

/** What is left of the camera's move `age` seconds after a drop: it falls back with weight, no slower than the land by much. */
const settle = (age) => Math.exp(-age * 6) * (1 + age * 6);

export function heldFold(share, level = 1) {
  const s = fresh();
  const k = clamp(share);
  s.on = k > 0;
  s.phase = 'rise';
  s.q = k;
  s.k = k;
  s.turn = peakOf(level) * k;
  s.view = viewOf(k);
  s.calm = level < 1;
  s.owns = true;
  return s;
}

export function createFold() {
  const state = fresh();
  let bar = null;
  let quiet = 0;
  let done = false; // this build had its fold
  let part = null;
  let hurry = false;
  let level = 1;
  let age = 0; // bars of the visit
  let phrased = false; // it falls after its eight bars, no build runs
  let began = 0; // the bar of the visit it began on

  const enter = (phase) => {
    state.phase = phase;
    state.bars = 0;
    state.age = 0;
    state.from = state.turn;
    state.fromView = state.view;
  };
  const rest = () => {
    state.on = false;
    state.phase = 'rest';
    state.turn = state.k = state.q = state.view = state.hush = state.waveR = state.waveH = 0;
    state.owns = false;
  };
  const lay = (now) => {
    hurry = now;
    enter('lay');
    state.owns = false;
  };

  return {
    state,
    /** The visit is over, or the page was away: flat at once. */
    cut() {
      Object.assign(state, fresh());
      bar = null;
      quiet = 0;
      done = false;
      part = null;
      age = 0;
      phrased = false;
    },
    /** One step: `{ dt, beat, bpm, part, pendingDrop, dropped, partBars, grid, room, ok, busy, quiet, level }`, `grid` the bar in
     * the phrases (null: not known). */
    step(input) {
      const { dt } = input;
      if (dt > FOLD.gapS) {
        const { folds } = state;
        rest();
        state.flash = 0;
        state.folds = folds;
        bar = null;
        return state;
      }
      const at = Math.floor(input.beat / 4);
      const down = bar !== null && at !== bar;
      bar = at;
      if (down) age++;
      const line = down && (input.grid ?? null) !== null && input.grid % FOLD.bars === 0;
      if (input.part !== part) {
        part = input.part;
        if (part === 'build') done = false;
      }
      quiet = input.quiet ? quiet + dt : 0;
      const bars = (dt * input.bpm) / 240;
      state.bars += bars;
      state.age += dt;
      state.t += dt;
      state.flash *= Math.exp(-dt * 0.55);
      if (state.flash < 0.004) state.flash = 0;

      if (state.phase === 'rest') {
        if (state.owns && state.bars > FOLD.after) state.owns = false;
        const builds = !done && part === 'build' && input.partBars <= FOLD.late;
        const goesOn = line && part === 'groove' && age >= FOLD.settles && state.folds === 0;
        if (down && (builds || goesOn) && !input.pendingDrop && input.ok && !input.busy && !input.quiet && input.level > 0 && input.room >= FOLD.room) {
          done = true;
          phrased = !builds;
          began = age;
          level = input.level;
          state.t = 0;
          state.on = true;
          state.calm = level < 1;
          state.owns = true;
          state.folds++;
          enter('rise');
        }
      }
      if (state.phase === 'rise') {
        const peak = peakOf(level);
        if (part !== 'groove') phrased = false;
        if (part === 'build') done = true;
        if (input.dropped || (input.pendingDrop && down) || (phrased && down && age - began >= FOLD.bars)) {
          enter('snap');
          state.flash = 1;
        } else if ((part !== 'build' && !phrased && !input.pendingDrop) || !input.ok || quiet > FOLD.quietS || input.level === 0) {
          lay(!input.ok || quiet > 0 || input.level === 0);
        } else {
          // no music, no rise: it waits where it stands
          if (!input.quiet) state.q = Math.min(1, state.q + bars / FOLD.bars);
          const beat = input.beat - Math.floor(input.beat);
          // each beat heaves it on: quick after the beat, waiting before the next
          const push = (1 - Math.exp(-beat * 4)) / (1 - Math.exp(-4)) - beat;
          const live = sst(0, 0.25, state.q) * (input.quiet ? 0 : 1);
          state.turn = Math.max(0, peak * (riseAt(state.q) + (FOLD.heave / FOLD.peak) * push * live * (1 - 0.6 * sst(0.8, 1, state.q)))
            - FOLD.creep * sst(0.9, 1, state.q) * (0.5 - 0.5 * Math.cos(state.t * 0.7)));
          const to = input.pendingDrop ? 1 : 0;
          state.hush += clamp(to - state.hush, -dt / FOLD.hushS, dt / FOLD.hushS);
          state.k = clamp(state.turn / FOLD.peak);
          // (the camera follows the rise, not each beat's heave)
          state.view = viewOf(riseAt(state.q));
        }
      }
      if (state.phase === 'snap') {
        const a = state.age;
        const { calm } = state;
        // Calm: the land goes down with weight, no whip and no wave
        const left = calm ? 1 - sst(0, 1.1, a) : snapAt(a);
        state.turn = state.from * left;
        state.k = clamp(state.turn / FOLD.peak);
        state.view = state.fromView * (calm ? 1 - sst(0, 1.5, a) : settle(a));
        state.hush = 0;
        state.waveR = a * FOLD.wave.speed;
        state.waveH = calm ? 0 : FOLD.wave.height * Math.exp(-a * FOLD.wave.decay) * sst(0, 0.08, a) * sst(FOLD.wave.lasts, FOLD.wave.lasts * 0.6, a)
          * clamp(state.from / 1.5);
        if (a >= FOLD.wave.lasts) {
          rest();
          state.owns = true;
          state.bars = (FOLD.wave.lasts * input.bpm) / 240;
        }
      }
      if (state.phase === 'lay') {
        const p = hurry ? state.age / FOLD.layS : state.bars / FOLD.layBars;
        const left = 1 - sst(0, 1, p);
        state.turn = state.from * left;
        state.k = clamp(state.turn / FOLD.peak);
        state.view = state.fromView * left;
        state.hush = Math.max(0, state.hush - dt / 0.6);
        if (p >= 1) rest();
      }
      return state;
    },
  };
}

const NONE = Object.freeze([]);

export function foldInput(frame, out = {}) {
  const d = frame.director;
  const V = frame.vj;
  const events = frame.events ?? NONE;
  out.dt = frame.dt ?? 0;
  out.bpm = d?.bpm || 120;
  out.beat = d?.beat ?? 0;
  out.part = V?.part ?? (d?.section === 'build' ? 'build' : d?.section === 'drop' ? 'drop' : 'groove');
  out.partBars = ((V?.partAge ?? 0) * out.bpm) / 240;
  out.pendingDrop = d?.pending === 'drop';
  out.dropped = out.part === 'drop';
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type === 'section' && e.section === 'drop') out.dropped = true;
  }
  out.grid = V?.sceneGrid ?? null;
  out.room = V?.sceneLeft ?? Infinity;
  out.busy = Boolean((d?.pending && d.pending !== 'drop') || V?.warp?.kind || V?.journey?.kind || V?.moment?.kind || V?.drift?.on) || frame.turns?.fold === false;
  out.quiet = Boolean(frame.cues?.pause || frame.cues?.mute || d?.still) || (frame.u?.loud ?? 1) < 0.03;
  out.level = V?.level ?? 1;
  return out;
}

const DEG = 180 / Math.PI;

export function aimFold(cam, s, out = {}) {
  const jolt = s.phase === 'snap' ? s.age : -1;
  if (s.view < 1e-4 && (jolt < 0 || jolt > 1.4)) return cam;
  Object.assign(out, cam);
  const v = s.view;
  const dx = cam.lookX - cam.x;
  const dy = cam.lookY - cam.y;
  const dz = cam.lookZ - cam.z;
  const flat = Math.hypot(dx, dz) || 1;
  const far = Math.hypot(flat, dy);
  // the view turns to the flight line and up along the sheet
  const yaw = Math.atan2(dx, -dz) * (1 - v);
  const pitch = mix(Math.atan2(dy, flat), s.calm ? FOLD.look.calmPitch : FOLD.look.pitch, v);
  out.lookX = cam.x + Math.sin(yaw) * Math.cos(pitch) * far;
  out.lookZ = cam.z - Math.cos(yaw) * Math.cos(pitch) * far;
  out.lookY = cam.y + Math.sin(pitch) * far;
  out.roll = (cam.roll ?? 0) * (1 - v) + FOLD.look.roll * v * Math.sin(s.t * 0.5);
  out.fov = mix(cam.fov, FOLD.look.fov, v);
  if (jolt >= 0) {
    // the drop: the lens opens and the camera is thrown by the ground under it
    const k = clamp(s.from / FOLD.peak) * (s.waveH > 0 || jolt < 0.09 ? 1 : 0);
    out.fov += (14 * Math.exp(-jolt * 5) * sst(0, 0.05, jolt) * k);
    const thrown = 1.5 * Math.sin(jolt * 24) * Math.exp(-jolt * 6) * k;
    out.y += thrown;
    out.lookY += thrown * 0.75;
  }
  return out;
}

/** The elevation the camera looks at with the fold's move, degrees (for the checks). */
export const pitchOf = (cam) => Math.atan2(cam.lookY - cam.y, Math.hypot(cam.lookX - cam.x, cam.lookZ - cam.z)) * DEG;
