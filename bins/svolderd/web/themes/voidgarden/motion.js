/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The motion levels: Full, Calm and Still, and the pace each draws at; and the rig that turns the
// feed into what the scene draws from: the scene's clock (the draws' seconds, scaled by the level
// and by the cues), the uniform values the layers read (features, cues eased by time constants,
// the track change's fade) and the camera's flight. Pure and deterministic: the seconds, the
// feed and the seed are handed in, so a frame is the same for the same (seed, t, feed); the only
// randomness is the seeded hash of (seed, kind, time cell): the flicker of the accents is a
// function of time, the same at 30 or 144 steps a second.
//
//   motionOf(prefs, reduced)       the level in use: the kept one, else Calm under reduced motion
//   paceOf({ motion, silent, playing, coarse })   the least ms between two draws
//   keepFrame({ sinceMs, frameMs, paceMs, atMost })   whether a frame the screen offers is drawn
//   createRig({ seed })            `step(dt, input)` -> `{ u, cam }`; `reseed(seed)`; `seed`

import { SWING, swingScale } from './pointer.js';
import { hashStr, mulberry } from './rng.js';

/** The levels, in the menu's order. */
export const MOTIONS = ['full', 'calm', 'still'];

/** The least ms between draws at each level (0 is every frame): Calm ten a second, Still one. */
const BASE_PACE = { full: 0, calm: 100, still: 1000 };

/** The least ms between draws while the music is silent or the player is not playing, on a coarse
 * pointer (a phone): a desktop keeps its level's own pace. */
export const IDLE_PACE = 1000 / 30;

/** The scene's time scale at each level (Calm and Still run at half time; the accents are
 * Full's). */
const TIME_SCALE = { full: 1, calm: 0.5, still: 0.5 };

/** The level in use: the kept one, else Calm under reduced motion and Full otherwise. */
export function motionOf(prefs, reduced) {
  const kept = prefs?.get?.('motion', null);
  if (MOTIONS.includes(kept)) return kept;
  return reduced ? 'calm' : 'full';
}

/** The least ms between two draws at `motion`; on a `coarse` pointer a silent or paused scene is
 * drawn at 30 a second at most. */
export function paceOf({
  motion, silent = false, playing = true, coarse = false,
}) {
  const base = BASE_PACE[motion] ?? 0;
  return coarse && (silent || !playing) ? Math.max(base, IDLE_PACE) : base;
}

/** `atMost` keeps a pace as a ceiling: a draw once 90 % of the pace has passed. */
export const AT_MOST = 0.9;

/** Whether a frame the screen offers is drawn under a pace of `paceMs` (a pace the loop does not
 * time itself: under 100 ms): the one whose time is nearest the pace's, so a screen at 72 Hz draws
 * every second frame and not every third. `sinceMs` is the time since the last draw, `frameMs` the
 * time since the last frame was offered. */
export const keepFrame = ({
  sinceMs, frameMs, paceMs, atMost = false,
}) => !(paceMs > 0) || (atMost ? sinceMs >= paceMs * AT_MOST : sinceMs + frameMs / 2 >= paceMs);

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
/** `1 - exp(-dt * rate)`: the share of the way to a target a time constant covers in `dt`
 * seconds. */
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);

/** The flight by section: altitude, speed factor, field of view. */
export const FLY = Object.freeze({
  intro: { alt: 6, v: 1, fov: 55 },
  build: { alt: 10, v: 0.95, fov: 54 },
  drop: { alt: 2.6, v: 1.3, fov: 60 },
  break: { alt: 16, v: 0.6, fov: 50 },
});

/**
 * The camera's shots. A shot is chosen per section from the seed and the music (no clock: it also
 * ends when the music has given it enough: a share of loudness and flux integrated over the scene's
 * time), with a song's own character (`songOf`) that sets how high, how fast, how wide and how often
 * a wild cut is. The shots move the flight's altitude, speed and field of view, and turn, shift or
 * push the camera round the hero through the drag's swing machinery, so they keep its clearance and
 * compose with a drag.
 */
export const SHOTS = Object.freeze(['skim', 'aerial', 'orbit', 'dolly', 'roll', 'track']);

/** The wild cuts, on a drop now and then: a whip-pan, a snap to top-down, a field-of-view punch. */
export const CUTS = Object.freeze(['whip', 'topdown', 'punch']);

/** How much of a shot each Motion level shows (the rest is the plain flight). */
export const SHOT_LEVEL = Object.freeze({ full: 1, calm: 0.5, still: 0 });

/** How much of a peak's shake each level shows. */
const SHAKE_LEVEL = { full: 1, calm: 0, still: 0 };

/** Each section's liking for each shot (times the song's own). */
const SECTION_W = Object.freeze({
  intro: { skim: 1, aerial: 1.2, orbit: 0.8, dolly: 1.4, roll: 0.4, track: 0.7 },
  build: { skim: 0.9, aerial: 0.8, orbit: 1.3, dolly: 1, roll: 0.8, track: 1.2 },
  drop: { skim: 1.5, aerial: 0.6, orbit: 1, dolly: 0.7, roll: 1.3, track: 1.5 },
  break: { skim: 0.5, aerial: 1.6, orbit: 1.4, dolly: 1.1, roll: 0.3, track: 0.5 },
});
const FAST = ['skim', 'roll', 'track'];

/** The most the speed factor can reach (the tiles are drawn a few a frame). */
const SPEED_MAX = 2.2;
const SPEED_MIN = 0.3;

/** How fast a shot gives way where it would not keep the clearance (a share a second), and the
 * highest the aerial flies (units, after the volume's stand-back). */
const SHOT_GIVE = 0.9;
/** ...but never faster than this many units a second along the shot's own reach (an orbit's arc at
 * the pivot, the side and the push): a long reach gives way at a lower share a second, so the
 * camera never moves a unit in a frame off the flight because the land asked it to step back. */
const GIVE_SPEED = 22;
const ALT_MAX = 60;

/** A song's camera character, from its seed: height and pace multipliers, a field-of-view bias,
 * the orbit's span (degrees), the roll's range (radians), how often a drop is cut, how long a shot
 * dwells, and a liking for each shot. */
export function songOf(seed) {
  const r = mulberry(hashStr(`cam:${seed}`));
  return {
    height: 0.55 + r() * 1.3,
    pace: 0.6 + r() * 1.0,
    fov: -6 + r() * 14,
    span: 55 + r() * 65,
    rollMax: 0.25 + r() * 0.5,
    cutRate: 0.12 + r() * 0.55,
    dwell: 0.6 + r() * 0.8,
    like: SHOTS.map(() => 0.4 + r() * 1.2),
  };
}

/** The shot a section takes: `prev` is left out, a loud moment leans to the fast shots and a quiet
 * one to the slow. Pure: the same inputs, the same shot. */
export function pickShot({
  seed, song = songOf(seed), section = 'intro', count = 0, n = 0, prev = null, loud = 0.35,
}) {
  const w = SECTION_W[section] ?? SECTION_W.build;
  const weights = SHOTS.map((name, i) => {
    if (name === prev) return 0;
    const lean = FAST.includes(name) ? 0.6 + loud : 1.6 - loud;
    return song.like[i] * w[name] * lean;
  });
  let x = mulberry(hashStr(`shot:${seed}:${section}:${count}:${n}`))() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < SHOTS.length; i++) {
    x -= weights[i];
    if (x < 0) return SHOTS[i];
  }
  return SHOTS[SHOTS.length - 1];
}

/** The numbers of a shot for a song: `alt` (units over the ground, the clearance wins), `v` speed
 * factor, `fov` degrees (`fov2` where a dolly ends), `side` and `push` (units), `yaw` and `pitch`
 * (degrees; the orbit's amplitude and the raised view), `roll` (radians), `rate` (how fast the
 * orbit and roll turn per second of the music's share), `until` (the music it lasts). */
export function shotOf({ seed, song = songOf(seed), name, section = 'intro', count = 0, n = 0 }) {
  const r = mulberry(hashStr(`shotp:${seed}:${name}:${section}:${count}:${n}`));
  const sign = () => (r() < 0.5 ? -1 : 1);
  const h = song.height;
  const sh = {
    name, alt: 6, v: 1, fov: 55, fov2: 55, side: 0, push: 0, yaw: 0, pitch: 0, roll: 0, rate: 0.2,
    until: (5 + r() * 20) * song.dwell,
  };
  const fov = (lo, span) => lo + r() * span + song.fov;
  if (name === 'skim') {
    Object.assign(sh, { alt: (1.2 + r() * 1.6) * h, v: 1.5 + r() * 1.2, fov: fov(66, 18) });
  } else if (name === 'aerial') {
    Object.assign(sh, { alt: (22 + r() * 26) * h, v: 0.45 + r() * 0.7, fov: fov(38, 14) });
  } else if (name === 'orbit') {
    Object.assign(sh, {
      alt: (8 + r() * 14) * h, v: 0.3 + r() * 0.5, fov: fov(48, 12), yaw: song.span * (0.6 + 0.4 * r()) * sign(),
      pitch: 6 + r() * 18, rate: 0.05 + r() * 0.04,
    });
  } else if (name === 'dolly') {
    sh.alt = (4 + r() * 8) * h;
    sh.v = 0.5 + r() * 0.5;
    sh.fov = fov(58, 8);
    sh.fov2 = sh.fov - (12 + r() * 12);
    sh.push = 6 + r() * 4;
  } else if (name === 'roll') {
    Object.assign(sh, {
      alt: (5 + r() * 9) * h, v: 0.8 + r() * 0.8, fov: fov(52, 14), roll: song.rollMax * (0.6 + 0.4 * r()) * sign(),
      rate: 0.15 + r() * 0.2,
    });
  } else {
    Object.assign(sh, {
      alt: (2.2 + r() * 5) * h, v: 1.1 + r() * 1.0, fov: fov(56, 16), side: (7 + r() * 9) * sign(),
    });
  }
  sh.fov2 = name === 'dolly' ? sh.fov2 : sh.fov;
  return sh;
}

/** The cut a drop takes, or null: `rate` is the song's share of drops cut; `force` always cuts. */
export function cutOf({ seed, song = songOf(seed), count = 0, force = false }) {
  const r = mulberry(hashStr(`cut:${seed}:${count}`));
  const chance = r();
  const kind = CUTS[Math.floor(r() * CUTS.length)];
  const dir = r() < 0.5 ? -1 : 1;
  return force || chance < song.cutRate ? { kind, dir } : null;
}

/** How long a tear lasts after the link drops, seconds. */
const TEAR_S = 1;

/** The drag's swing round the sphere (the range is pointer.js's SWING): the distance of the pivot
 * on the view line (the hero's, about) and the least height over the ground the camera keeps. */
export const SWING_PIVOT = 24;
const SWING_CLEAR = 1.3;
const UP = Object.freeze([0, 1, 0]);
const AHEAD = Object.freeze([0, 4, 9, 15, 23, 33, 45]);
const ABREAST = Object.freeze([-3, 0, 3]);
const CORNERS = Object.freeze([-2.1, 0, 2.1]);

/** The accents' flicker is drawn on a time grid, cells a second: the static's level, the tear's
 * on/off, and the tear's row (a new one every 0.09 s). */
const GRID = { static: 30, tear: 24, tearY: 1 / 0.09, shake: 45 };

/** A sample rate above this reads as high-resolution audio: the scene's grain shows. */
const HIGH_RATE_HZ = 48000;

/** `v` turned `angle` radians about the unit `axis` (Rodrigues), into `out`. */
function turn(v, axis, angle, out) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
  const x = axis[1] * v[2] - axis[2] * v[1];
  const y = axis[2] * v[0] - axis[0] * v[2];
  const z = axis[0] * v[1] - axis[1] * v[0];
  out[0] = v[0] * c + x * s + axis[0] * d * (1 - c);
  out[1] = v[1] * c + y * s + axis[1] * d * (1 - c);
  out[2] = v[2] * c + z * s + axis[2] * d * (1 - c);
  return out;
}

/** The ground the camera flies over: `riverX(z)` the river's x at depth z, `height(x, z)` the
 * ground's height. The land layer replaces this; the default is flat. */
const FLAT = Object.freeze({ riverX: () => 0, height: () => 0 });

/**
 * The rig: one per scene. `step(dt, input)` moves everything by `dt` seconds of the page's clock
 * and returns the live `{ u, cam }` (the same objects each time, never copied). `input`: `motion`,
 * `features` (the smoothed values), `cues`, `director` (its `state`), `events` (this step's),
 * `aspect`, `mouse` `{ x, y }` (-1 to 1 from the canvas's centre), `swing` `{ x, y }` (the
 * drag's offset, -1 to 1 of the range), `flood` (0 to 1: the light a click lets in), `terrain`.
 * `force` (the page's debug words): `{ shot: a shot's name kept on (`plain` for the old flight, no shots), cut: true to cut on each pick
 * and each peak }`.
 */
export function createRig({ seed = 0, force = null } = {}) {
  let seeded = seed;
  let song = songOf(seed);
  const cells = {
    static: { n: NaN, v: 0 }, tear: { n: NaN, v: 0 }, tearY: { n: NaN, v: 0 }, shake: { n: NaN, v: 0 },
  };
  /** The number in [0, 1) of `kind`'s cell at the rig's clock: one per cell, however often
   * asked. */
  const flicker = (kind) => {
    const cell = cells[kind];
    const n = Math.floor(u.gt * GRID[kind] + 1e-9);
    if (cell.n !== n) {
      cell.n = n;
      cell.v = mulberry(hashStr(`rig:${seeded}:${kind}:${n}`))();
    }
    return cell.v;
  };
  const u = {
    time: 0, gt: 0, bass: 0.3, mid: 0.3, high: 0.2, l: 0.35, r: 0.35, width: 0.6, loud: 0.35,
    flux: 0,
    cent: 0.4, flat: 0.2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0,
    static: 0, tear: 0, tearY: 0, fade: 1, calm: 0, colRate: 0, volume: 0.5, flood: 0,
  };
  const cam = {
    x: 0, y: 6, z: 0, lookX: 0, lookY: 3.6, lookZ: -34, fov: 55, roll: 0, aspect: 1.6, dist: 1,
    // where the flight is, before a swing moves the camera: the hero keeps to this
    anchorY: 6, anchorZ: 0,
  };
  const pv = [0, 0, 0];
  const rv = [0, 0, 0];
  const ax = [0, 0, 0];
  let ts = 1;
  let shockAge = 99;
  let staticLevel = 0;
  let tearT = 0;
  const flight = { s: 0, v: 8, alt: 6, cy: 6, mx: 0, my: 0, roll: 0, t: 0 };
  let distF = 1;
  let swingOk = 1;
  let fovE = 55;
  let shotOk = 1;
  const base = { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0 };
  // the shots: the one in force, its music and its eased values, the cut's kick
  const cur = { alt: 6, v: 1, fov: 55, side: 0, push: 0, yaw: 0, pitch: 0, roll: 0 };
  const shot = { sh: null, n: 0, energy: 0, phase: 0, section: '', count: 0, peaks: 0 };
  const kick = { kind: null, dir: 1, age: 99, yaw: 0, pitch: 0, fov: 0, roll: 0 };
  let shakeA = 0;
  const at = [0, 0, 0];
  const look = [0, 0, 0];
  const sw = {
    iyaw: 0, ipitch: 0, syaw: 0, spitch: 0, side: 0, push: 0, rx: 0, rz: 0, fx: 0, fz: 0, short: 0, occ: 0,
    hx: 0, hy: 0, hz: 0, terrain: FLAT,
  };

  function cues(dt, input) {
    const { cues: c = {}, motion = 'full', features: f = {}, director: d = null } = input;
    const calm = motion !== 'full';
    const tsT = (c.mute ? 0 : c.pause ? 0.12 : 1) * TIME_SCALE[motion];
    ts += (tsT - ts) * ease(dt, 3);
    const sdt = dt * ts;
    u.time += sdt;
    u.gt += dt;
    u.calm = calm ? 1 : 0;
    if (!c.mute) {
      for (const k of ['bass', 'mid', 'high', 'l', 'r', 'width', 'loud', 'flux', 'cent', 'flat']) {
        if (Number.isFinite(f[k])) u[k] = f[k];
      }
    }
    for (const e of input.events ?? []) {
      if (e.type === 'peak') {
        shockAge = 0;
        if (force?.cut) cutNow(cutOf({ seed: seeded, song, count: 1e6 + shot.peaks++, force: true }));
      }
    }
    u.peak = d ? clamp(d.peak * (calm ? 0.3 : 1)) : 0;
    shockAge += sdt;
    u.shock = Math.min(1, shockAge / 1.8);
    shakeA = (1 - u.shock) * (1 - u.shock) * (SHAKE_LEVEL[motion] ?? 1);
    u.morph += ((d?.morph ?? 0) - u.morph) * ease(sdt, 0.9);
    const k2 = ease(dt, 2);
    u.frost += ((c.mute ? 1 : 0) - u.frost) * k2;
    u.haze += ((c.changed ? 1 : 0) - u.haze) * k2;
    u.cross += ((c.cross ? 1 : 0) - u.cross) * k2;
    u.grain = (c.rateHz ?? c.inputRateHz ?? 0) > HIGH_RATE_HZ ? 1 : 0;
    // the accents (static, the tear) are Full's; the stream of the seed keeps them reproducible
    staticLevel += ((c.weak && !calm ? 1 : 0) - staticLevel) * k2;
    u.static = staticLevel * (0.45 + 0.55 * flicker('static'));
    if (c.linkDrop && !calm) tearT = TEAR_S;
    if (tearT > 0) {
      tearT -= dt;
      u.tearY = flicker('tearY') * 1.6 - 0.8;
      u.tear = flicker('tear') < 0.7 ? 1 : 0.2;
    } else {
      u.tear = 0;
    }
    if (d) {
      u.fade = d.fade * d.fade * (3 - 2 * d.fade);
    }
    u.flood = clamp(Number.isFinite(input.flood) ? input.flood : 0);
    u.volume = Number.isFinite(c.volume) ? c.volume : 0.5;
    u.colRate = ease(dt, 1.5);
    return { sdt, calm };
  }

  /** Start a cut: a whip-pan, a snap to top-down or a field-of-view punch, drawn from its start. */
  function cutNow(cut) {
    if (!cut) return;
    kick.kind = cut.kind;
    kick.dir = cut.dir;
    kick.age = 0;
  }

  /** The shot's choice and its eased values for this step: a new shot when the section changes or
   * the music has given the last one enough; a cut on a drop the song takes (or each pick under
   * the debug word). Nothing is allocated here but at a pick. */
  function shotStep(dt, sdt, input) {
    const d = input.director ?? null;
    const f = input.features ?? {};
    const section = d?.section ?? 'intro';
    const count = d?.sections ?? 0;
    const loud = Number.isFinite(f.loud) ? f.loud : 0.35;
    const flux = Number.isFinite(f.flux) ? f.flux : 0;
    const first = shot.sh === null;
    const changed = !first && (section !== shot.section || count !== shot.count);
    shot.energy += sdt * (0.25 + loud * 1.2 + flux);
    if (first || changed || shot.energy >= shot.sh.until) {
      const prev = shot.sh?.name ?? null;
      const name = SHOTS.includes(force?.shot) ? force.shot
        : pickShot({ seed: seeded, song, section, count, n: shot.n, prev, loud });
      shot.sh = shotOf({ seed: seeded, song, name, section, count, n: shot.n });
      shot.n++;
      shot.energy = 0;
      shot.phase = 0;
      shot.section = section;
      shot.count = count;
      if (!first) {
        if (changed && section === 'drop') cutNow(cutOf({ seed: seeded, song, count, force: !!force?.cut }));
        else if (force?.cut) cutNow(cutOf({ seed: seeded, song, count: 1e3 + shot.n, force: true }));
      }
    }
    const sh = shot.sh;
    const prog = clamp(shot.energy / sh.until);
    const ps = prog * prog * (3 - 2 * prog);
    shot.phase += sdt * sh.rate * (0.4 + loud * 1.6) * 2 * Math.PI;
    const k = ease(sdt, 0.5);
    cur.alt += (sh.alt - cur.alt) * k;
    cur.v += (clamp(sh.v * song.pace, SPEED_MIN, SPEED_MAX) - cur.v) * k;
    cur.fov += (lerp(sh.fov, sh.fov2, ps) - cur.fov) * k;
    cur.side += (sh.side - cur.side) * k;
    cur.push += (sh.push * ps - cur.push) * k;
    cur.yaw += (sh.yaw * Math.sin(shot.phase) - cur.yaw) * k;
    cur.pitch += (sh.pitch - cur.pitch) * k;
    cur.roll += (sh.roll * Math.sin(shot.phase * 1.3 + 1) - cur.roll) * k;
    // the cut's kick: a function of the time since it began; no cuts below Full
    if (input.motion !== undefined && input.motion !== 'full') kick.kind = null;
    kick.age += sdt;
    kick.yaw = 0; kick.pitch = 0; kick.fov = 0; kick.roll = 0;
    if (kick.kind !== null) {
      const a = kick.age;
      if (kick.kind === 'whip') kick.yaw = kick.dir * 95 * Math.exp(-a * 5);
      else if (kick.kind === 'topdown') {
        const q = clamp((a - 0.4) / 2);
        kick.pitch = 82 * (1 - q * q * (3 - 2 * q));
      } else {
        kick.fov = kick.dir * 26 * Math.exp(-a * 4);
        kick.roll = kick.dir * 0.12 * Math.exp(-a * 3);
      }
      if (a > 3) kick.kind = null;
    }
  }

  function flightStep(dt, sdt, calm, input) {
    const {
      features: f = {}, director: d = null, aspect = 1.6, mouse = { x: 0, y: 0 }, terrain = FLAT,
    } = input;
    const lvl = force?.shot === 'plain' ? 0 : SHOT_LEVEL[input.motion ?? 'full'] ?? 1;
    shotStep(dt, sdt, input);
    const section = d?.section ?? 'intro';
    const fly = FLY[section] ?? FLY.build;
    const tall = aspect < 0.9;
    const vol = Number.isFinite(u.volume) ? u.volume : 0.5;
    distF += (lerp(1.32, 0.8, vol) * (tall ? Math.sqrt(0.9 / aspect) : 1) - distF) * ease(dt, 2);
    const fl = flight;
    fl.t += sdt;
    const loud = f.loud ?? 0.35;
    const vt = (5 + 11 * loud) * lerp(fly.v, cur.v, lvl) * (calm ? 0.5 : 1);
    fl.v += (vt - fl.v) * ease(dt, 0.6);
    fl.s += fl.v * sdt;
    const z = -fl.s;
    const pr = calm ? 0.4 : 1;
    fl.mx += (mouse.x * pr - fl.mx) * ease(dt, 2.5);
    fl.my += (mouse.y * pr - fl.my) * ease(dt, 2.5);
    const altT = lerp(fly.alt, cur.alt, lvl);
    fl.alt += (Math.min(altT * distF * (1 + 0.25 * Math.sin(fl.t * 0.07)), ALT_MAX) - fl.alt) * ease(sdt, 0.35);
    const sway = Math.sin(fl.t * 0.11) * 0.5;
    const rx = terrain.riverX(z);
    const cx = rx + sway + fl.mx * 3 * distF;
    // clearance: a look-ahead along the flight line and both sides; land wants 3.4 above it,
    // water 2.7
    const g0 = Math.max(terrain.height(cx, z), 0);
    let gm = 0;
    for (const k of AHEAD) {
      const zz = z - k;
      const xx = terrain.riverX(zz) + sway + fl.mx * 3 * distF;
      for (const o of ABREAST) {
        const hh = terrain.height(xx + o, zz);
        gm = Math.max(gm, (hh > 0.25 ? hh + 3.4 : 2.7) - k * 0.05);
      }
    }
    const cyT = Math.max(fl.alt + fl.my * 1.5, gm);
    const floor = Math.max(g0 + 2.4, 2.2);
    fl.cy += (cyT - fl.cy) * ease(dt, cyT > fl.cy ? 2.4 : 1.1);
    if (fl.cy < floor) fl.cy += (floor - fl.cy) * ease(dt, 9);
    fl.cy = Math.max(fl.cy, g0 + 1.3);
    // the groove: a bob on the bar, a dip on the kick, a sway over two bars (Full only)
    const g = d?.groove;
    const gr = !calm && g ? g.energy : 0;
    const bob = gr * (0.3 * Math.sin(2 * Math.PI * (g?.bar ?? 0)) - 0.18 * (g?.kick ?? 0));
    const beat = d?.beat ?? 0;
    const sw2 = gr * 0.8 * Math.sin((2 * Math.PI * beat) / 8);
    const lz = z - 34;
    cam.x = cx + sw2;
    cam.y = fl.cy + bob;
    cam.z = z;
    cam.lookX = terrain.riverX(lz) + fl.mx * 4 + sw2 * 0.4;
    cam.lookY = fl.cy * 0.45 + 0.6 + fl.my * 2.5 + bob * 0.5 + gr * 0.12 * (g?.kick ?? 0);
    cam.lookZ = lz;
    const kc = terrain.riverX(z - 30) - 2 * terrain.riverX(z - 15) + rx;
    fl.roll += (clamp(-kc * 0.02, -0.16, 0.16) - fl.mx * 0.04 * pr - fl.roll) * ease(dt, 1.2);
    cam.roll = fl.roll + gr * 0.016 * Math.sin((2 * Math.PI * beat) / 8 + 1)
      + (cur.roll + kick.roll) * lvl;
    // the eased field of view; the cut's punch and the peak's shake ride on it after the easing
    fovE += (lerp(fly.fov, cur.fov, lvl) * (tall ? 1.25 : 1) - fovE) * ease(dt, 0.8);
    cam.fov = fovE + (kick.fov * lvl + 5 * shakeA) * (tall ? 1.25 : 1);
    cam.aspect = aspect;
    cam.dist = distF;
    cam.anchorY = cam.y;
    cam.anchorZ = cam.z;
    swingStep(dt, input.swing, input.motion ?? 'full', terrain, lvl);
    if (shakeA > 1e-3) {
      const v = flicker('shake');
      cam.roll += (v - 0.5) * 0.06 * shakeA;
      cam.lookY += (((v * 7.31) % 1) - 0.5) * 0.9 * shakeA;
    }
  }

  /** The flight's clearance at a spot: the camera's height must reach what the flight asks of the
   * ground round it (a look-ahead along the flight line and both sides: 3.4 over land, 2.7 over
   * water). The river is followed so a sideways spot reads the same valley the flight does. */
  function needAt(terrain, x, z) {
    const rz = terrain.riverX(z);
    let gm = 0;
    for (const k of AHEAD) {
      const zz = z - k;
      const xx = x + terrain.riverX(zz) - rz;
      for (const o of ABREAST) {
        const hh = terrain.height(xx + o, zz);
        gm = Math.max(gm, (hh > 0.25 ? hh + 3.4 : 2.7) - k * 0.05);
      }
    }
    // and the ground just behind and at the corners, for a camera turned off the flight line
    for (const o of CORNERS) {
      const hh = terrain.height(x + o, z + 3);
      gm = Math.max(gm, hh > 0.25 ? hh + 3.4 : 0);
    }
    return gm;
  }

  /** How far rock rises over the line from a camera spot to the hero (about where it flies: 23
   * units ahead of the flight on the river), 7 samples; negative where the hero is in plain view. */
  function occOf(terrain, x, y, z) {
    let worst = -99;
    for (let k = 1; k < 8; k++) {
      const t = k / 8;
      const o = Math.max(terrain.height(x + (sw.hx - x) * t, z + (sw.hz - z) * t), 0)
        - (y + (sw.hy - y) * t);
      if (o > worst) worst = o;
    }
    return worst;
  }

  /** The camera and its look-at placed with `si` of the instant part of the swing (the drag and a
   * cut's kick) and `ss` of the shot's: pushed and shifted along the view line and the right-hand
   * axis first, then turned round the pivot, yaw about the vertical, pitch about the turned
   * right-hand axis, into `at` and `look`. */
  function place(si, ss) {
    const b = base;
    const yaw = ((sw.iyaw * si + sw.syaw * ss) * Math.PI) / 180;
    const pitch = (-(sw.ipitch * si + sw.spitch * ss) * Math.PI) / 180;
    const sd = sw.side * ss;
    const pu = sw.push * ss;
    ax[0] = sw.rx;
    ax[1] = 0;
    ax[2] = sw.rz;
    turn(ax, UP, yaw, ax);
    turnAbout(b.x + sw.rx * sd + sw.fx * pu, b.y, b.z + sw.rz * sd + sw.fz * pu, yaw, pitch, at);
    turnAbout(
      b.lx + sw.rx * sd * 0.6 + sw.fx * pu, b.ly, b.lz + sw.rz * sd * 0.6 + sw.fz * pu, yaw, pitch, look,
    );
  }

  function turnAbout(x, y, z, yaw, pitch, out) {
    rv[0] = x - pv[0];
    rv[1] = y - pv[1];
    rv[2] = z - pv[2];
    turn(rv, UP, yaw, rv);
    turn(rv, ax, pitch, out);
    out[0] += pv[0];
    out[1] += pv[1];
    out[2] += pv[2];
  }

  /** Whether the swing with `si` of the instant part and `ss` of the shot's keeps the clearance and
   * the hero in view. */
  function fits(si, ss) {
    place(si, ss);
    return at[1] >= needAt(sw.terrain, at[0], at[2]) - sw.short
      && occOf(sw.terrain, at[0], at[1], at[2]) <= sw.occ;
  }

  /** The swing: the drag's offset and a cut's kick (the instant part) and the shot's (turn, shift,
   * push, raised view), bounded by the flight's clearance and the hero in view. Only the instant
   * part shrinks at once (bisection; a drag, a cut); the shot's share gives way at a finite rate
   * and comes back by easing only where that fits, so a shot never jumps. The view is kept at 85
   * degrees down at the most, whatever adds to it. The camera never goes under the ground. A drag
   * to the right moves the camera to the left, a drag down raises it. Nothing at rest. */
  function swingStep(dt, swing, motion, terrain, lvl) {
    const k = swingScale(motion);
    const sx = clamp((swing?.x ?? 0) * k, -1, 1);
    const sy = clamp((swing?.y ?? 0) * k, -1, 1);
    sw.iyaw = -sx * SWING.yaw + kick.yaw * lvl;
    sw.ipitch = sy * SWING.pitch + kick.pitch * lvl;
    sw.syaw = cur.yaw * lvl;
    sw.spitch = cur.pitch * lvl;
    sw.side = cur.side * lvl;
    sw.push = cur.push * lvl;
    if (Math.abs(sw.iyaw) < 1e-6 && Math.abs(sw.ipitch) < 1e-6 && Math.abs(sw.syaw) < 1e-6
      && Math.abs(sw.spitch) < 1e-6 && Math.abs(sw.side) < 1e-6 && Math.abs(sw.push) < 1e-6) {
      swingOk = 1;
      shotOk = 1;
      return;
    }
    const b = base;
    b.x = cam.x; b.y = cam.y; b.z = cam.z;
    b.lx = cam.lookX; b.ly = cam.lookY; b.lz = cam.lookZ;
    const dx = b.lx - b.x;
    const dy = b.ly - b.y;
    const dz = b.lz - b.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const flat = Math.hypot(dx, dz) || 1;
    sw.rx = -dz / flat; sw.rz = dx / flat; sw.fx = dx / flat; sw.fz = dz / flat;
    // the hero's place at rest, as the hero layer finds it
    sw.hz = b.z - 23;
    sw.hx = terrain.riverX(sw.hz);
    sw.hy = Math.max(Math.max(terrain.height(sw.hx, sw.hz), 0) + 4.1, b.y * 0.35 + 4.1) + 0.6;
    // the pivot is at the hero's distance (24 units at least: the flight's, further at altitude), so
    // a swing turns round the sphere and never throws it out of the frame
    const pd = clamp(Math.hypot(sw.hx - b.x, sw.hy - b.y, sw.hz - b.z), SWING_PIVOT, 150);
    pv[0] = b.x + (dx / len) * pd;
    pv[1] = b.y + (dy / len) * pd;
    pv[2] = b.z + (dz / len) * pd;
    // the view's tilt down is the flight's own plus the raise: kept under 85 degrees
    const room = 85 - (Math.atan2(-dy, flat) * 180) / Math.PI;
    const raise = sw.ipitch + sw.spitch;
    if (raise > room) {
      const f = Math.max(room, 0) / raise;
      sw.ipitch *= f;
      sw.spitch *= f;
    }
    // what the flight itself falls short of at rest (the groove's dip, a settling climb) is allowed
    sw.terrain = terrain;
    sw.short = Math.max(0, needAt(terrain, b.x, b.z) - b.y);
    sw.occ = Math.max(occOf(terrain, b.x, b.y, b.z), 0) + 0.8;
    // the shot's share: gives way (at a finite rate) where it does not fit with the instant part in
    // full (a drag has the say), else comes back by easing where that fits (the last share that
    // fits is kept)
    const hold = Math.abs(sw.iyaw) < 1e-6 && Math.abs(sw.ipitch) < 1e-6 ? 0 : 1;
    if (!fits(0, shotOk) || (hold && !fits(1, shotOk))) {
      const reach = pd * Math.abs(sw.syaw) * (Math.PI / 180) + Math.abs(sw.side) + Math.abs(sw.push);
      shotOk = Math.max(0, shotOk - Math.min(SHOT_GIVE, GIVE_SPEED / Math.max(reach, 1e-3)) * dt);
    } else if (shotOk < 1) {
      const up = shotOk + (1 - shotOk) * ease(dt, 0.5);
      if (fits(hold, up)) shotOk = up;
    }
    // the instant part, down at once, out slowly (a ridge between can make what fits two stretches:
    // an eased-out value that does not fit is the one that does)
    if (Math.abs(sw.iyaw) < 1e-6 && Math.abs(sw.ipitch) < 1e-6) {
      swingOk = 1;
    } else {
      let target = 1;
      if (!fits(1, shotOk)) {
        let lo = 0;
        let hi = 1;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) / 2;
          if (fits(mid, shotOk)) lo = mid;
          else hi = mid;
        }
        target = lo;
      }
      swingOk = target < swingOk ? target : swingOk + (target - swingOk) * ease(dt, 0.5);
      if (swingOk < target - 1e-6 && !fits(swingOk, shotOk)) swingOk = target;
    }
    place(swingOk, shotOk);
    at[1] = Math.max(at[1], Math.max(terrain.height(at[0], at[2]), 0) + SWING_CLEAR);
    cam.x = at[0]; cam.y = at[1]; cam.z = at[2];
    cam.lookX = look[0]; cam.lookY = look[1]; cam.lookZ = look[2];
  }

  return {
    u,
    cam,
    /** Move the scene `dt` seconds. */
    step(dt, input = {}) {
      const { sdt, calm } = cues(dt, input);
      flightStep(dt, sdt, calm, input);
      return { u, cam };
    },
    /** The shot in force (for the checks and the readout), or null before the first step. */
    shotName() { return shot.sh?.name ?? null; },
    /** The seed the flicker is drawn from. */
    get seed() { return seeded; },
    /** Draw the flicker from another seed. */
    reseed(next) {
      seeded = next;
      song = songOf(next);
      shot.sh = null;
      shot.n = 0;
      kick.kind = null;
      for (const cell of Object.values(cells)) cell.n = NaN;
    },
  };
}
