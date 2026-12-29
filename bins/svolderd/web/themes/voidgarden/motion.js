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
//   motionOf(prefs)                the level in use: the kept one, else Full (what the system asks for is not read)
//   paceOf({ motion, silent, playing, coarse })   the least ms between two draws
//   keepFrame({ sinceMs, frameMs, paceMs, atMost })   whether a frame the screen offers is drawn
//   createRig({ seed })            `step(dt, input)` -> `{ u, cam }`; `reseed(seed)`; `seed`

import { SWING, swingScale } from './pointer.js';
import { hashStr, mulberry } from './rng.js';
import { levelOf } from './layers/light-rig.js';
import { moveLimit } from './layers/land-cache.js';
import { barOf } from './vj/scenes.js';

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

/** The level in use: the kept one, else Full, also when the system asks for reduced motion. */
export function motionOf(prefs) {
  const kept = prefs?.get?.('motion', null);
  if (MOTIONS.includes(kept)) return kept;
  return 'full';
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
const smooth3 = (x) => x * x * (3 - 2 * x);
/** `1 - exp(-dt * rate)`: the share of the way to a target a time constant covers in `dt`
 * seconds. */
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);

/** The flight by section: altitude, speed factor, field of view. */
export const FLY = Object.freeze({
  intro: { alt: 6, v: 1.1, fov: 55 },
  build: { alt: 10, v: 1.15, fov: 54 },
  drop: { alt: 2.6, v: 2, fov: 62 },
  break: { alt: 16, v: 0.9, fov: 46 },
});

/**
 * The camera's shots. A shot is chosen per section from the seed and the music (no clock: it also
 * ends when the music has given it enough: a share of loudness and flux integrated over the scene's
 * time), with a song's own character (`songOf`) that sets how high, how fast, how wide and how often
 * a wild cut is. The shots move the flight's altitude, speed and field of view, and turn, shift or
 * push the camera round the hero through the drag's swing machinery, so they keep its clearance and
 * compose with a drag.
 */
export const SHOTS = Object.freeze([
  'skim', 'aerial', 'orbit', 'dolly', 'roll', 'track', 'crane', 'spiral', 'handheld', 'chase', 'dutch',
  'race', 'slalom',
]);

/** The shots that look down a tunnel's tube: the others turn the view off its axis or climb out of it (the
 * aerial, the crane, the spiral and the orbit), so inside a tube they give way to these. */
export const TUBE_SHOTS = Object.freeze([
  'skim', 'dolly', 'roll', 'track', 'handheld', 'chase', 'dutch', 'race', 'slalom',
]);

/** The cuts that keep the view down the tube (the others turn it round or down). */
const TUBE_CUTS = Object.freeze(['punch', 'barrel', 'zoom']);

/** The wild cuts, on a drop now and then: a whip-pan, a snap to top-down, a field-of-view punch, a
 * barrel roll, a zoom-through (the lens closes in, then bursts open) and a reverse (the view snaps round
 * to look back at the hero from beyond it). */
export const CUTS = Object.freeze(['whip', 'topdown', 'punch', 'barrel', 'zoom', 'reverse']);

/** How much of a shot each Motion level shows (the rest is the plain flight). */
export const SHOT_LEVEL = Object.freeze({ full: 1, calm: 0.5, still: 0 });

/** How much of a peak's shake each level shows. */
const SHAKE_LEVEL = { full: 1, calm: 0, still: 0 };

/** Each section's liking for each shot (times the song's own). */
const SECTION_W = Object.freeze({
  intro: {
    skim: 1, aerial: 1.2, orbit: 0.8, dolly: 1.4, roll: 0.4, track: 0.7,
    crane: 1.4, spiral: 0.6, handheld: 0.7, chase: 0.5, dutch: 0.4, race: 0, slalom: 0,
  },
  build: {
    skim: 0.9, aerial: 0.8, orbit: 1.3, dolly: 1, roll: 0.8, track: 1.2,
    crane: 1, spiral: 1.2, handheld: 1, chase: 0.9, dutch: 0.8, race: 1.0, slalom: 1.1,
  },
  drop: {
    skim: 1.5, aerial: 0.6, orbit: 1, dolly: 0.7, roll: 1.3, track: 1.5,
    crane: 0.6, spiral: 1, handheld: 1.3, chase: 1.5, dutch: 1.3, race: 2.4, slalom: 1.5,
  },
  break: {
    skim: 0.5, aerial: 1.6, orbit: 1.4, dolly: 1.1, roll: 0.3, track: 0.5,
    crane: 0.8, spiral: 0.8, handheld: 0.4, chase: 0.2, dutch: 0.2, race: 0.15, slalom: 0.3,
  },
});
const FAST = ['skim', 'roll', 'track', 'chase', 'handheld', 'race', 'slalom'];

/** A build's dolly zoom (the VJ's tension, or the seeded build's own progress over `BUILD_BARS` bars, 0
 * to 1): the flight speeds up by up to `DOLLY_SPEED` of itself while the lens narrows by up to
 * `DOLLY_FOV`; the drop releases both (the lens opens faster, at `RELEASE_RATE`). */
const DOLLY_SPEED = 0.25;
const DOLLY_FOV = 0.16;
const BUILD_BARS = 4;
const RELEASE_RATE = 1.8;

/** The tension the VJ's `V` puts on the camera: its build's, scaled by the Motion level (Still
 * none), 0 with no `V`. */
const buildTension = (vj) => (vj && vj.part === 'build' ? clamp(vj.tension) * clamp(vj.level ?? 1) : 0);

/** The speed factor's floor (an orbit or a crane still drifts forward) and ceiling; the ceiling the
 * budget's weakest land step allows (the land cache draws fewer tiles a frame there); a drop's base
 * (the flight's speed factor on a drop, before the tempo and the surges). */
export const SPEED_MIN = 0.8;
export const SPEED_MAX = 3.8;
export const SPEED_WEAK = 2.6;
export const DROP_BASE = 2;

/** The most speed factor a shot's own speed gives on a calm passage: the break holds about its 0.9 and the intro
 * glides, whatever the seeded shot (a skim's 2.7 is for a drop). The tempo's gain on a loud passage comes on top. */
export const CALM_SHOT_V = Object.freeze({ break: 0.9, intro: 1.3 });

/** The land budget's `rings` share (budget.js) at and under which the speed cap is `SPEED_WEAK`, and at
 * and over which it is `SPEED_MAX` (between, in line). */
/** The speed factor above which the flight's climb over rising ground quickens with it. */
const CLIMB_SPEED = 2.2;

const RINGS_WEAK = 0.4;
const RINGS_FULL = 1;

/** The speed factor's ceiling for the land budget's `rings` share (1 with none). */
export function speedCap(rings = 1) {
  const q = clamp((rings - RINGS_WEAK) / (RINGS_FULL - RINGS_WEAK));
  return lerp(SPEED_WEAK, SPEED_MAX, q);
}

/** The tempo's share of the speed: from `TEMPO_FROM` bpm a loud passage flies faster (up to `TEMPO_GAIN[0]`
 * more by `TEMPO_MID`), and on toward `TEMPO_TO` and beyond (up to `TEMPO_GAIN[1]` more again). `energy`
 * (0 to 1) scales it; no tempo (0 bpm) or no energy is 1. */
export const TEMPO_FROM = 100;
export const TEMPO_MID = 130;
export const TEMPO_TO = 170;
export const TEMPO_GAIN = Object.freeze([0.35, 0.4]);
export function tempoGain(bpm, energy) {
  if (!(bpm > 0) || !(energy > 0)) return 1;
  const a = smooth3(clamp((bpm - TEMPO_FROM) / (TEMPO_MID - TEMPO_FROM)));
  const b = smooth3(clamp((bpm - TEMPO_MID) / (TEMPO_TO - TEMPO_MID)));
  return 1 + clamp(energy) * (TEMPO_GAIN[0] * a + TEMPO_GAIN[1] * b);
}

/** The surge a peak adds to a drop's speed (a share of the factor), and how long it lasts (seconds). */
const SURGE = 0.3;
const SURGE_S = 1.4;

/** The depth past which the next black starts the flight's depth over (32-bit floats lose the ground's fine relief far out). */
const HOME_FROM = 50000;

/** The lens' top end is a soft one: from `LENS_KNEE` degrees under the range's top the lens eases into it (a punch or a breathe on a wide
 * drop lens shows, scaled down, and is never cut off flat by the range); the bottom is the range's. */
const LENS_KNEE = 8;
const softTop = (x) => {
  const k = LENS_RANGE[1] - LENS_KNEE;
  const y = x > k ? k + LENS_KNEE * Math.tanh((x - k) / LENS_KNEE) : x;
  return clamp(y, LENS_RANGE[0], LENS_RANGE[1]);
};

/** The tempo's reading: the seconds without a beat event after which the music has no tempo, the
 * beats it takes to count one, and the loudness range the energy reads (0 at `ENERGY_LO`, 1 at
 * `ENERGY_HI`). */
const TEMPO_LOST_S = 3;
const TEMPO_BEATS = 4;
const ENERGY_LO = 0.2;
const ENERGY_HI = 0.8;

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

/** How much more a break's pick likes the aerial and the orbit while the song's part is a break. */
const BREAK_BOOST = 5;
const BOOSTED = ['aerial', 'orbit'];

/** How much more a build's or a drop's pick likes the race and the slalom while the song's part is one of those. */
const RUSH_BOOST = 2.2;
const RUSHED = ['race', 'slalom'];

/** The weight of each shot for a section: `prev` is left out, a loud moment leans to the fast shots
 * and a quiet one to the slow, `boost` (the VJ's break) favours the aerial and the orbit. */
function shotWeights(song, section, prev, loud, boost, rush = false) {
  const w = SECTION_W[section] ?? SECTION_W.build;
  return SHOTS.map((name, i) => {
    if (name === prev) return 0;
    const lean = FAST.includes(name) ? 0.6 + loud : 1.6 - loud;
    return song.like[i] * w[name] * lean * (boost && BOOSTED.includes(name) ? BREAK_BOOST : 1)
      * (rush && RUSHED.includes(name) ? RUSH_BOOST : 1);
  });
}

/** The shot a section takes: `prev` is left out, a loud moment leans to the fast shots and a quiet
 * one to the slow. Pure: the same inputs, the same shot. */
export function pickShot({
  seed, song = songOf(seed), section = 'intro', count = 0, n = 0, prev = null, loud = 0.35, boost = false, rush = false,
}) {
  const weights = shotWeights(song, section, prev, loud, boost, rush);
  let x = mulberry(hashStr(`shot:${seed}:${section}:${count}:${n}`))() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < SHOTS.length; i++) {
    x -= weights[i];
    if (x < 0) return SHOTS[i];
  }
  return SHOTS[SHOTS.length - 1];
}

/** The shots in the seeded order of a pick: the first is `pickShot`'s, the others drawn by the same
 * weights from a stream of their own (the previous shot is not in it). */
export function rankShots(input) {
  const {
    seed, song = songOf(seed), section = 'intro', count = 0, n = 0, prev = null, loud = 0.35, boost = false, rush = false,
  } = input;
  const first = pickShot({
    seed, song, section, count, n, prev, loud, boost, rush,
  });
  const weights = shotWeights(song, section, prev, loud, boost, rush);
  const rnd = mulberry(hashStr(`shotrank:${seed}:${section}:${count}:${n}`));
  const rest = SHOTS.filter((name) => name !== first && name !== prev);
  const ranked = [first];
  while (rest.length) {
    const w = rest.map((name) => weights[SHOTS.indexOf(name)]);
    let x = rnd() * w.reduce((a, b) => a + b, 0);
    let i = 0;
    for (; i < rest.length - 1; i++) {
      x -= w[i];
      if (x < 0) break;
    }
    ranked.push(rest.splice(i, 1)[0]);
  }
  return ranked;
}

/** The lens' bands by song part (degrees): a drop opens wide for speed, a break closes to a telephoto; the
 * widest a lens ever gets (the lens and hole maths read `camera.fov`: the rig clamps to it and layers.js's `aimCamera`
 * clamps the final lens again, after a journey's or the timewarp's widening); the share of shots
 * that carry a vertigo (a dolly zoom), the share of the subject's distance it moves over, its length in bars
 * and the breathe's size (degrees) on a strong beat. */
export const WIDE_FOV = Object.freeze([85, 95]);
export const TELE_FOV = Object.freeze([33, 38]);
export const FOV_MAX = 120;
/** The rig's own lens range (degrees): the calm telephoto to the drop's wide; a journey or the timewarp may widen
 * it past (to `FOV_MAX`), the rig never does. */
export const LENS_RANGE = Object.freeze([32, 98]);
const VERT_CHANCE = 0.3;
const VERT_PUSH = Object.freeze([0.3, 0.42]);
const VERT_BARS = 1;
const BREATHE = Object.freeze([2, 4]);
const BREATHE_S = 0.6;

/** The numbers of a shot for a song: `alt` (units over the ground, the clearance wins; `alt2` where a
 * crane or a spiral ends), `v` speed factor, `fov` degrees (`fov2` where a dolly or a crane ends), `side`
 * and `push` (units), `yaw` and `pitch` (degrees; the orbit's amplitude and the raised view; `grow` 1
 * widens the turn as the shot climbs), `roll` (radians; `tilt` the held part), `hand` (the handheld's
 * tremor), `rate` (how fast the orbit and roll turn per second of the music's share), `until` (the music
 * it lasts), `ramp` (a race's extra speed over the shot), `weave` (a slalom's side swing, units), `wide` and
 * `tele` (the lens' number in the drop's and the break's band), `vert` (the share of the shot's music a vertigo
 * starts at, 2 for none), `vsign` (in or out) and `vmag` (the share of the subject's distance it moves). */
export function shotOf({ seed, song = songOf(seed), name, section = 'intro', count = 0, n = 0 }) {
  const r = mulberry(hashStr(`shotp:${seed}:${name}:${section}:${count}:${n}`));
  const sign = () => (r() < 0.5 ? -1 : 1);
  const h = song.height;
  const sh = {
    name, alt: 6, v: 1, fov: 55, fov2: 55, wide: 100, tele: 30, vert: 2, vsign: 1, vmag: 0.35, side: 0, push: 0, yaw: 0, pitch: 0, roll: 0, rate: 0.2,
    alt2: NaN, tilt: 0, hand: 0, grow: 0, ramp: 0, weave: 0,
    until: (7 + r() * 11) * song.dwell,
  };
  const fov = (lo, span) => lo + r() * span + song.fov;
  // the lens' band by song part and the vertigo, from a stream of their own (the shots' numbers above stay)
  const l = mulberry(hashStr(`lens:${seed}:${name}:${section}:${count}:${n}`));
  sh.wide = WIDE_FOV[0] + l() * (WIDE_FOV[1] - WIDE_FOV[0]);
  sh.tele = TELE_FOV[0] + l() * (TELE_FOV[1] - TELE_FOV[0]);
  sh.vert = l() < VERT_CHANCE ? 0.2 + l() * 0.5 : 2;
  sh.vsign = l() < 0.7 ? 1 : -1;
  sh.vmag = VERT_PUSH[0] + l() * (VERT_PUSH[1] - VERT_PUSH[0]);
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
  } else if (name === 'crane') {
    // from near the ground up over the land, the lens narrowing as it rises
    sh.alt = (2.4 + r() * 2) * h;
    sh.alt2 = (20 + r() * 14) * h;
    sh.v = 0.4 + r() * 0.4;
    sh.fov = fov(58, 8);
    sh.fov2 = sh.fov - (8 + r() * 8);
    sh.pitch = 4 + r() * 8;
  } else if (name === 'spiral') {
    // a turn round the hero while climbing
    sh.alt = (4 + r() * 4) * h;
    sh.alt2 = (16 + r() * 12) * h;
    Object.assign(sh, {
      v: 0.3 + r() * 0.4, fov: fov(50, 10), yaw: song.span * (0.9 + 0.5 * r()) * sign(), pitch: 8 + r() * 14,
      rate: 0.07 + r() * 0.05, grow: 1,
    });
  } else if (name === 'handheld') {
    Object.assign(sh, {
      alt: (3 + r() * 4) * h, v: 0.9 + r() * 0.7, fov: fov(56, 12), hand: 0.5 + r() * 0.5, side: (1 + r() * 2) * sign(),
    });
  } else if (name === 'chase') {
    // low and wide beside the hero's line, leaning into the speed
    Object.assign(sh, {
      alt: (1.5 + r() * 1.5) * h, v: 1.8 + r() * 0.8, fov: fov(70, 18), side: (2.5 + r() * 2.5) * sign(),
      roll: 0.05 + r() * 0.05, tilt: 0.05 + r() * 0.05, rate: 0.12,
    });
  } else if (name === 'race') {
    // low and fast along the flight line, the speed ramping up over the shot, the lens opening with it
    Object.assign(sh, {
      alt: (1.6 + r() * 1.4) * h, v: 1.25 + r() * 0.35, ramp: 0.5 + r() * 0.4, fov: fov(60, 12), side: (1 + r() * 2) * sign(),
      tilt: 0.03 + r() * 0.03, roll: 0.03 + r() * 0.03, rate: 0.1,
    });
    sh.fov2 = sh.fov + 6 + r() * 6;
  } else if (name === 'slalom') {
    // weaving from side to side along the line, banking into each turn
    Object.assign(sh, {
      alt: (2.5 + r() * 3) * h, v: 0.9 + r() * 0.4, fov: fov(66, 14), weave: 5 + r() * 3, roll: 0.18 + r() * 0.1,
      rate: 0.16 + r() * 0.06,
    });
  } else if (name === 'dutch') {
    // a held tilt of the horizon with a slow sway
    Object.assign(sh, {
      alt: (4 + r() * 8) * h, v: 0.6 + r() * 0.6, fov: fov(52, 12), roll: 0.04 + r() * 0.04,
      tilt: (0.28 + r() * 0.22) * sign(), rate: 0.1,
    });
  } else {
    Object.assign(sh, {
      alt: (2.2 + r() * 5) * h, v: 1.1 + r() * 1.0, fov: fov(56, 16), side: (7 + r() * 9) * sign(),
    });
  }
  if (Number.isNaN(sh.alt2)) sh.alt2 = sh.alt;
  sh.fov2 = name === 'dolly' || name === 'crane' || name === 'race' ? sh.fov2 : sh.fov;
  return sh;
}

/** The cut a drop takes, or null: `rate` is the song's share of drops cut; `force` always cuts, `only`
 * (a name of CUTS) makes the kind that one. */
export function cutOf({
  seed, song = songOf(seed), count = 0, force = false, only = null,
}) {
  const r = mulberry(hashStr(`cut:${seed}:${count}`));
  const chance = r();
  const drawn = CUTS[Math.floor(r() * CUTS.length)];
  const kind = CUTS.includes(only) ? only : drawn;
  const dir = r() < 0.5 ? -1 : 1;
  return force || chance < song.cutRate ? { kind, dir } : null;
}

/** The cuts' timings (seconds) and sizes: the barrel's turn; the zoom's closing in (degrees of the lens)
 * and burst open; the reverse's look back (degrees) held, then eased round to the flight. */
const BARREL_S = 1.4;
const ZOOM_IN_S = 0.5;
const ZOOM_IN = 26;
const ZOOM_OUT = 20;
const REVERSE_YAW = 165;
const REVERSE_HOLD_S = 1;
const REVERSE_BACK_S = 1.6;

/** The whip: the share of a live shot change (one the music's energy asks for) that waits for the next downbeat and turns on it,
 * and the most it waits (seconds, the shot's change is made without the turn after that). */
export const WHIP_SHARE = 0.35;
export const WHIP_WAIT_S = 3;

/** The race's build into a drop (a live VJ): the share the speed gains and the share it cruises below its top speed uncharged, the degrees the lens opens by and the seconds of a
 * pending drop the charge is full at (a pending drop is the director's warning). */
export const RACE_SPEED = 0.3;
export const RACE_CRUISE = 0.3;
export const RACE_FOV = 12;
export const RACE_PENDING_S = 3.5;

/** A kick's field-of-view punch: the lens opens by `PUNCH_DEG` degrees (a quiet kick to a hard one) and
 * settles in `PUNCH_S` seconds; Calm shows half of it, Still none. */
export const PUNCH_DEG = Object.freeze([1.5, 5]);
export const PUNCH_S = 0.25;

/** The hard cuts: the least beats between two (4 bars), how long a big hit waits for the next downbeat to cut on
 * (seconds), the beats of a phrase a shot change waits for (4 bars) and the seconds it waits past a phrase's length when a beat is
 * counted (the music's own tempo, 60 bpm at the slowest), and how long a shot change that is a cut lands in (seconds, at `SNAP_RATE`). */
export const CUT_BEATS = 16;
export const CUT_ARM_S = 1.2;
export const PHRASE_BEATS = 16;
export const PHRASE_BARS = PHRASE_BEATS / 4;
/** The bars a shot lasts at an ordinary loudness (`SHOT_ENERGY`: the music's give a second, loud 0.6 and flux 0.2), from its seeded draw: with a change only on
 * a phrase boundary (4 bars) and a new shot at every landing, a world of 12 to 24 bars takes 3 or 4 shots, now and then 2 (the
 * cases in voidgarden-camera-moves.mjs print the tables). */
/** The most shots a world takes. */
export const SHOT_MAX = 4;
export const SHOT_BARS = Object.freeze([3.4, 5.6]);
const SHOT_ENERGY = 1.13;
export const PHRASE_SLACK_S = 1;
const SNAP_S = 0.6;
const SNAP_RATE = 5;

/** The composition on a calm passage (an intro or a break): the horizon sits off centre (the view tilts up by
 * `HORIZON_DEG`, which puts the horizon about a fifth of the frame under the top, from about a ninth) and the hero off to a side (the view turns by `FRAME_DEG`
 * away from it, the side seeded per shot). */
export const HORIZON_DEG = 3.5;
export const FRAME_DEG = 4;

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

/** The tunnel camera's reach: the share of the tube's half width and of its half height the roam's orbit covers. */
const ROAM_X = 0.44;
/** The height the flight holds in a tube (units): a mid height, so a camera leaving it is not low in a valley. */
const TUBE_ALT = 22;
const ROAM_Y = 0.5;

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
 * ground's height, and the world's flight line over it: `flightX(z)` (the river's by default) and `flightY(z)`
 * (a lift of the flight's height, 0 by default). The land layer replaces this; the default is flat. */
const FLAT = Object.freeze({ riverX: () => 0, height: () => 0 });
const NO_LIFT = () => 0;

/**
 * The rig: one per scene. `step(dt, input)` moves everything by `dt` seconds of the page's clock
 * and returns the live `{ u, cam }` (the same objects each time, never copied). `input`: `motion`,
 * `features` (the smoothed values), `cues`, `director` (its `state`), `events` (this step's),
 * `aspect`, `vj` (the live VJ's state: none is today's flight), `mouse` `{ x, y }` (-1 to 1 from the
 * canvas's centre), `swing` `{ x, y }` (the drag's offset, -1 to 1 of the range), `flood` (0 to 1: the light a click lets in), `terrain`.
 * `force` (the page's debug words): `{ shot: a shot's name kept on (`plain` for the old flight, no shots), cut: true to cut on each pick
 * and each peak, part: the song part held (intro, build, drop or break) }`.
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
    // the blur pass's inputs (layers/whipblur.js): the whip's turn rate, signed (1 at its start) and the race's charge
    whip: 0, race: 0,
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
  // the Motion level the punch, the dolly and the cuts read (set each step)
  let level = 1;
  // the bars counted from the last section on the scene clock's grid (a phrase is a fourth of them)
  const grid = { bar: -1 };
  let shockAge = 99;
  let staticLevel = 0;
  let tearT = 0;
  const flight = { s: 0, v: 8, alt: 6, cy: 6, lift: 0, mx: 0, my: 0, roll: 0, t: 0 }; // 0.43.0 2.2a hook (lift)
  let distF = 1;
  // the length of a step on the scene's clock, smoothed (the speed's ceiling follows it)
  let frameS = 1 / 60;
  let swingOk = 1;
  let fovE = 55;
  let shotOk = 1;
  const base = { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0 };
  // the shots: the one in force, its music and its eased values, the cut's kick
  const cur = {
    alt: 6, v: 1, fov: 55, side: 0, push: 0, yaw: 0, pitch: 0, roll: 0, hand: 0, hy: 0, hp: 0, hr: 0, charge: 0,
  };
  // `journeyed`: the last step ran a journey; `owed`: a VJ swap's shot held while a journey runs
  const shot = {
    sh: null, n: 0, energy: 0, phase: 0, section: '', count: 0, peaks: 0, journeyed: false, owed: null, vertDone: true,
    bars: 6, plan: false, wait: 0, world: -1, inWorld: 0, rolling: false, // the whip planned for this shot's change, its wait for a downbeat, the roll hit's barrel in force
  };
  const kick = { kind: null, dir: 1, age: 99, yaw: 0, pitch: 0, fov: 0, roll: 0 };
  // the tempo the beat events give (`beats` counted since they began, `age` seconds since the last, `energy` the
  // loudness it flies faster on) and the surges of a drop's peaks
  // (`audible`: not muted, not paused, not silent; `heard`: audible with a tempo counted: the only time a cut, a punch or a dolly lives)
  const tempo = {
    bpm: 0, beats: 0, beat: 0, age: 99, energy: 0, surge: 0, audible: false, heard: false,
  };
  // the kick's field-of-view punch (its `age`, size in degrees)
  const punch = { age: 99, amp: 0, deg: 0 };
  // the hard cuts: the beat of the last (a cut waits CUT_BEATS after it), the cut a big hit or a drop has armed for the next
  // downbeat (`t` seconds left, `n` counts the arms), the shot change's landing (`snap` seconds left), the landing a mid-bar
  // shot change owes the next downbeat (`owe`, `owet` seconds left)
  const gate = {
    last: -1e9, arm: null, t: 0, n: 0, snap: 0, owe: false, owet: 0, log: [],
  };
  // the dolly zoom through a build (`age` seconds in it, `q` its eased share) and the song part the shot step read
  const build = { age: 0, q: 0, part: 'intro' };
  // the composition on a calm passage (its eased share and the seeded side)
  const comp = { q: 0, side: 1, sx: 0 };
  // the speed factor's parts at the last step (the shot's, the tempo's gain, the factor under its ceiling)
  const pace = {
    base: 1, gain: 1, speed: 1, dolly: 0,
  };
  // the lens: its share of the wide (a drop) and of the telephoto (a break) band, the breathe on a strong beat, the
  // vertigo (a dolly zoom: its age, length, direction, share of the subject's distance and eased shape)
  const lens = {
    wide: 0, tele: 0, age: 99, amp: 0, breath: 0, vAge: -1, vDur: 2, vsign: 1, vmag: 0, vq: 0,
  };
  // the tunnel's camera: how much of a tube is in force, the roam's phase, its offset across the section and the
  // swoop an accent leaves (`n` counts the accents)
  const roam = {
    k: 0, phase: 0, t: 0, rx: 0, ry: 0, swoop: 0, n: 0, p1: 0, p2: 0, p3: 0, dims: null,
  };
  roam.p1 = (hashStr(`roam:${seed}:1`) % 10000) / 10000 * 2 * Math.PI;
  roam.p2 = (hashStr(`roam:${seed}:2`) % 10000) / 10000 * 2 * Math.PI;
  roam.p3 = (hashStr(`roam:${seed}:3`) % 10000) / 10000 * 2 * Math.PI;
  let shakeA = 0;
  const at = [0, 0, 0];
  const look = [0, 0, 0];
  const sw = {
    iyaw: 0, ipitch: 0, syaw: 0, spitch: 0, side: 0, push: 0, rx: 0, rz: 0, fx: 0, fz: 0, short: 0, occ: 0,
    hx: 0, hy: 0, hz: 0, terrain: FLAT, vf: 0, vEff: 0, vDist: 1,
  };

  function cues(dt, input) {
    const { cues: c = {}, motion = 'full', features: f = {}, director: d = null } = input;
    const calm = motion !== 'full';
    // the Motion level the punch, the dolly and the cuts read: the kept one (levelOf, as the lights read it), and the V's own level
    // (the scene's `levelOf(motion)`)
    level = Math.min(levelOf(motion), Number.isFinite(input.vj?.level) ? input.vj.level : 1);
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
    punch.age += dt;
    for (const e of input.events ?? []) {
      if (e.type === 'peak') {
        shockAge = 0;
        roam.n++;
        roam.swoop = 1;
        tempo.surge = 1;
        if (force?.cut) cutNow(cutOf({ seed: seeded, song, count: 1e6 + shot.peaks++, force: true, only: force.cut }), !!input.terrain?.tube);
        else if (!calm && level >= 1) armCut(cutOf({ seed: seeded, song, count: 2e6 + gate.n++ }));
      } else if (e.type === 'beat') {
        tempo.age = 0;
        tempo.beats++;
        // (the bar number the director's beat phase gives: the beat event's own count runs one beat ahead of the bar line)
        tempo.beat = Number.isFinite(d?.beat) ? Math.round(d.beat) : e.beat;
        if (Number.isFinite(e.bpm) && e.bpm > 0) tempo.bpm = tempo.beats > 1 && tempo.bpm > 0 ? lerp(tempo.bpm, e.bpm, 0.3) : e.bpm;
      } else if (e.type === 'kick') {
        // (a kick the music did not make audible punches nothing: muted, paused or silent)
        if (!c.mute && !c.pause && u.loud > ENERGY_LO) {
          punch.age = 0;
          punch.amp = clamp(Number.isFinite(e.amp) ? e.amp : 0.5);
          punch.deg = lerp(PUNCH_DEG[0], PUNCH_DEG[1], punch.amp);
        }
      }
    }
    // the tempo is lost when the beats stop (silence, a pause, a beatless passage): the energy it flies faster on goes with it
    tempo.age += dt;
    if (tempo.age > TEMPO_LOST_S) tempo.beats = 0;
    tempo.audible = !c.mute && !c.pause && u.loud > ENERGY_LO;
    const heard = tempo.beats >= TEMPO_BEATS && tempo.audible;
    tempo.heard = heard;
    tempo.energy += ((heard ? clamp((u.loud - ENERGY_LO) / (ENERGY_HI - ENERGY_LO)) : 0) - tempo.energy) * ease(dt, 1.5);
    tempo.surge *= Math.exp(-sdt / SURGE_S);
    // an armed cut and a landing owed lapse on the page's clock (a mute stops the scene's, which would hold them for good) and with the
    // music: no mute, pause or silence keeps one
    gate.t = Math.max(0, gate.t - dt);
    gate.owet = Math.max(0, gate.owet - dt);
    if (gate.t === 0 || !heard) gate.arm = null;
    if (gate.owet === 0 || !heard) gate.owe = false;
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

  /** A big hit or a drop's start arms `cut` (null: none) for the next downbeat, for `CUT_ARM_S` seconds. */
  function armCut(cut) {
    if (!cut) return;
    gate.arm = cut;
    gate.t = CUT_ARM_S;
  }

  /** Whether a hard cut may land at `beat`: `CUT_BEATS` beats after the last (a track that began again
   * counts from its start). */
  function cutOpen(beat) {
    if (beat < gate.last) gate.last = -1e9;
    return beat - gate.last >= CUT_BEATS;
  }

  /** Start a cut: a whip-pan, a snap to top-down or a field-of-view punch, drawn from its start. */
  function cutNow(cut, tube = false, beat = null) {
    if (!cut || shot.rolling || (tube && !TUBE_CUTS.includes(cut.kind))) return false;
    kick.kind = cut.kind;
    kick.dir = cut.dir;
    kick.age = 0;
    if (beat !== null) cutLanded(beat);
    return true;
  }

  /** A hard cut landed at `beat`: the next waits `CUT_BEATS` (the log keeps the last few, for the checks). */
  function cutLanded(beat) {
    gate.last = beat;
    if (gate.log.length >= 64) gate.log.shift();
    gate.log.push(beat);
  }

  /** Begin the shot `name` for a section's number `count`. */
  function startShot(name, section, count, world = 0) {
    shot.sh = shotOf({ seed: seeded, song, name, section, count, n: shot.n });
    shot.n++;
    shot.energy = 0;
    shot.bars = lerp(SHOT_BARS[0], SHOT_BARS[1], clamp((shot.sh.until / song.dwell - 7) / 11));
    shot.phase = 0;
    shot.section = section;
    shot.count = count;
    shot.vertDone = !(shot.sh.vert <= 1);
    shot.plan = mulberry(hashStr(`whip:${seeded}:${shot.n}`))() < WHIP_SHARE;
    comp.side = mulberry(hashStr(`frame:${seeded}:${shot.n}`))() < 0.5 ? -1 : 1;
    shot.wait = 0;
    // the shots begun in this world (the scene clock's scene), counted from its change
    if (shot.world !== world) {
      shot.world = world;
      shot.inWorld = 0;
    }
    shot.inWorld++;
  }

  /** The slalom's side target: a weave over the shot's phase, leaning to the lower ground ahead (the lower of the two
   * sides 14 units on, so it passes between the hills and not through them). */
  function slalomSide(sh, terrain) {
    const line = terrain.flightX ?? terrain.riverX;
    const zz = -flight.s - 14;
    const xx = line(zz);
    const bias = clamp((terrain.height(xx - sh.weave, zz) - terrain.height(xx + sh.weave, zz)) * 0.15, -1, 1);
    return sh.weave * (Math.sin(shot.phase) + 0.6 * bias);
  }

  /** The shot's choice and its eased values for this step: a new shot when the section changes or
   * the music has given the last one enough; a cut on a drop the song takes (or each pick under
   * the debug word), never on the step a journey lands (the journey was the move); a VJ swap's shot
   * waits for a journey to land. Nothing is allocated here but at a pick. */
  function shotStep(dt, sdt, input) {
    const vj = input.vj ?? null;
    const d = input.director ?? null;
    const f = input.features ?? {};
    const section = force?.part ?? d?.section ?? 'intro';
    const count = d?.sections ?? 0;
    const loud = Number.isFinite(f.loud) ? f.loud : 0.35;
    const flux = Number.isFinite(f.flux) ? f.flux : 0;
    const first = shot.sh === null;
    const tube = input.terrain?.tube ?? null;
    const changed = !first && (section !== shot.section || count !== shot.count);
    // the cuts and the landings are Full's at the full level (level 0 has none)
    const full0 = (input.motion ?? 'full') === 'full' && level >= 1;
    const heard = tempo.heard;
    // the downbeats (a bar's first beat) and the phrase boundaries (a section, or a bar four on) of this step's events
    let downbeat = false;
    let phrase = false;
    let beatNo = tempo.beat;
    const phase = Number.isFinite(d?.beat) ? d.beat : null;
    const sceneClock = input.scenes ?? null;
    if (input.events) {
      for (const e of input.events) {
        // a bar starts on the grid the scene clock reads (`barOf` of the director's beat phase; with no phase, the event's own count)
        if (e.type === 'beat' && (phase !== null ? barOf(phase) : e.beat % 4 === 0)) {
          downbeat = true;
          beatNo = phase !== null ? Math.round(phase) : e.beat;
          grid.bar++;
          // a phrase: the scene clock's boundary, or a fourth bar counted from the last section as it counts them
          if (grid.bar % PHRASE_BARS === 0 || sceneClock?.boundary === true) phrase = true;
        } else if (e.type === 'section') {
          phrase = true;
          grid.bar = -1;
        }
      }
    }
    const beating = tempo.beats >= TEMPO_BEATS;
    // the song's part: the VJ's build, drop or break, else the section's name (a groove or a new track changes nothing)
    const part = vj?.part === 'build' || vj?.part === 'drop' || vj?.part === 'break' ? vj.part : section;
    const rush = part === 'drop' || part === 'build';
    build.part = part;
    // the music's give to a shot is per bar, not per second: a shot lasts its `shot.bars` bars at an ordinary loudness (a loud passage
    // fewer, a quiet one more), whatever the tempo
    const barSec = beating ? 240 / Math.max(tempo.bpm, 30) : 2;
    if (shot.sh) shot.energy += sdt * (shot.sh.until / (shot.bars * barSec)) * clamp((0.45 + loud * 0.8 + flux) / SHOT_ENERGY, 0.85, 1.2);
    // a journey owns the camera: no pick and no cut while it runs (the energy keeps building, the pick follows it)
    const journeying = !!vj?.journey?.kind;
    const landed = shot.journeyed && !journeying;
    shot.journeyed = journeying;
    // inside a tube only the shots that look down it apply: one that does not gives way at once
    const wrong = tube !== null && !first && !force?.shot && !TUBE_SHOTS.includes(shot.sh.name);
    // the roll hit: its barrel turn starts with the hit and the seeded barrel cut stays quiet while it runs
    // a running conductor sets `part`; a neutral V (vj:off) and level 0 fly the seeded path
    const vjLive = vj !== null && vj.part !== null && full0 && (vj.level ?? 1) > 0;
    const rolling = vj !== null && full0 && (vj.level ?? 1) > 0 && vj.hit?.kind === 'roll';
    if (rolling && !shot.rolling) {
      kick.kind = 'barrel';
      kick.dir = vj.hit.seed % 2 === 0 ? 1 : -1;
      kick.age = 0;
    }
    shot.rolling = rolling;
    // a shot change the music asks for waits for a phrase boundary while beats are counted (a section, or a bar four on),
    // and a live one that planned a whip turns on it
    const energyDue = !first && shot.energy >= shot.sh.until;
    let whipNow = false;
    let holding = false;
    if (energyDue && !journeying && !changed && !wrong && !force?.shot && !force?.cut && beating) {
      if (phrase) whipNow = shot.plan && vjLive && tube === null && downbeat && heard;
      else {
        shot.wait += sdt;
        holding = shot.wait < (PHRASE_BEATS * 60) / Math.max(tempo.bpm, 60) + PHRASE_SLACK_S;
      }
    }
    // (a world change that lands starts a shot of its own, with no cut: the journey was the move)
    // a world takes at most `SHOT_MAX` shots: the last runs to the world's change (a section start or an energy change begins none)
    const capped = !first && !wrong && !force?.shot && sceneClock !== null && shot.world === sceneClock.scenes && shot.inWorld >= SHOT_MAX;
    if (capped && changed) {
      shot.section = section;
      shot.count = count;
    }
    if (first || (!journeying && !holding && !capped && (changed || wrong || energyDue || landed))) {
      const prev = shot.sh?.name ?? null;
      let name;
      if (SHOTS.includes(force?.shot)) name = force.shot;
      else if (vj) {
        // the VJ's pick: the freshest of the seeded order, a break favouring the aerial and the orbit, a build or a
        // drop the race and the slalom
        const ranked = rankShots({
          seed: seeded, song, section, count, n: shot.n, prev, loud, boost: vj.part === 'break', rush,
        });
        name = vj.fresh('shot', tube ? ranked.filter((x) => TUBE_SHOTS.includes(x)) : ranked);
        vj.seen('shot', name);
      } else if (tube) {
        name = rankShots({
          seed: seeded, song, section, count, n: shot.n, prev, loud, rush,
        }).find((x) => TUBE_SHOTS.includes(x));
      } else name = pickShot({ seed: seeded, song, section, count, n: shot.n, prev, loud, rush });
      startShot(name, section, count, sceneClock?.scenes ?? 0);
      if (!first && !landed) {
        let armed = false;
        if (changed && section === 'drop') {
          // the drop's change lands wherever the director's timer ends: the seeded cut waits for the next downbeat (a live VJ's
          // whip is the planned one on a phrase boundary, not this)
          const cut = cutOf({ seed: seeded, song, count, force: !!force?.cut, only: force?.cut });
          if (force?.cut) cutNow(cut, tube !== null);
          else if (full0 && heard && !(vjLive && cut?.kind === 'whip')) {
            armCut(cut);
            armed = cut !== null;
          }
        }
        else if (force?.cut) cutNow(cutOf({ seed: seeded, song, count: 1e3 + shot.n, force: true, only: force.cut }), tube !== null);
        else if (whipNow) {
          if (cutOpen(beatNo)) cutNow({ kind: 'whip', dir: mulberry(hashStr(`whipdir:${seeded}:${shot.n}`))() < 0.5 ? -1 : 1 }, false, beatNo);
        }
        // a shot change on a phrase boundary is a cut in itself: the new shot lands in a moment, not a glide, and on a downbeat (one
        // a section brings mid-bar owes it to the next downbeat)
        if (full0 && heard && !armed && !force?.shot && (changed || phrase)) {
          if (!downbeat) {
            gate.owe = true;
            gate.owet = (240 / Math.max(tempo.bpm, 60)) + PHRASE_SLACK_S;
          } else if (cutOpen(beatNo)) {
            gate.snap = SNAP_S;
            cutLanded(beatNo);
          }
        }
      }
    }
    // a big hit or a drop that armed a cut: it lands on this step's downbeat, if the last cut was four bars ago
    if (gate.arm !== null && downbeat && full0 && !journeying && !landed) {
      if (cutOpen(beatNo)) cutNow(gate.arm, tube !== null, beatNo);
      gate.arm = null;
      gate.t = 0;
    }
    // a shot change that came mid-bar lands on the next downbeat (if the last cut was four bars ago)
    if (gate.owe && downbeat && full0 && heard && !journeying && !landed) {
      gate.owe = false;
      if (cutOpen(beatNo)) {
        gate.snap = SNAP_S;
        cutLanded(beatNo);
      }
    }
    // the VJ's swap: the shot it names, held until the next pick (and while a journey runs, until it lands)
    if (vj && input.events) {
      for (const e of input.events) {
        if (e.type === 'vj-swap' && e.cat === 'shot' && SHOTS.includes(e.item) && !force?.shot
          && (tube === null || TUBE_SHOTS.includes(e.item))) shot.owed = e.item;
      }
    }
    if (shot.owed !== null && !force?.shot && sceneClock !== null && shot.world === sceneClock.scenes && shot.inWorld >= SHOT_MAX) shot.owed = null; // (a swap past the world's last shot is let go)
    if (shot.owed !== null && !journeying) {
      startShot(shot.owed, section, count, sceneClock?.scenes ?? 0);
      shot.owed = null;
    }
    const sh = shot.sh;
    const prog = clamp(shot.energy / sh.until);
    const ps = prog * prog * (3 - 2 * prog);
    shot.phase += sdt * sh.rate * (0.4 + loud * 1.6) * 2 * Math.PI;
    const snapping = gate.snap > 0;
    gate.snap = Math.max(0, gate.snap - sdt);
    const k = ease(sdt, snapping ? 0.5 + SNAP_RATE : 0.5);
    const weaving = sh.weave > 0;
    const kw = weaving ? ease(sdt, snapping ? 2 + SNAP_RATE : 2) : k;
    // the race's speed ramp is the whole of it on a drop, less elsewhere
    const ramp = 1 + sh.ramp * (part === 'drop' ? 1 : 0.45) * ps;
    // a race's charge into a drop: the build's tension or the pending drop's approach (a live VJ at Full only)
    const pend = d?.pending === 'drop' && Number.isFinite(d.pendingFor) ? clamp(d.pendingFor / RACE_PENDING_S) : 0;
    const charge = vjLive && sh.name === 'race' ? Math.max(buildTension(vj), pend) : 0;
    cur.charge += (charge - cur.charge) * ease(sdt, 2.5);
    // a live race cruises below its top speed and builds up to it as the charge fills
    const racing = vjLive && sh.name === 'race' ? 1 - RACE_CRUISE * (1 - cur.charge) : 1;
    cur.alt += (lerp(sh.alt, sh.alt2, ps) - cur.alt) * k;
    cur.v += (clamp(sh.v * ramp * song.pace * (1 + RACE_SPEED * cur.charge) * racing, SPEED_MIN, SPEED_MAX) - cur.v) * ease(sdt, 0.5);
    cur.fov += (lerp(sh.fov, sh.fov2, ps) - cur.fov) * k;
    cur.side += (sh.side + (weaving ? slalomSide(sh, input.terrain ?? FLAT) : 0) - cur.side) * kw;
    cur.push += (sh.push * ps - cur.push) * k;
    cur.yaw += (sh.yaw * Math.sin(shot.phase) * (1 - sh.grow * (1 - ps)) - cur.yaw) * k;
    cur.pitch += (sh.pitch - cur.pitch) * k;
    cur.roll += (sh.tilt + (weaving ? sh.roll * Math.cos(shot.phase) : sh.roll * Math.sin(shot.phase * 1.3 + 1)) - cur.roll) * kw;
    // the lens: a drop's wide band, a break's telephoto; the breathe on a strong beat (Full only); the vertigo
    lens.wide += ((part === 'drop' ? 1 : 0) - lens.wide) * ease(sdt, 0.6);
    lens.tele += ((part === 'break' ? 1 : 0) - lens.tele) * ease(sdt, 0.6);
    lens.age += sdt;
    const full = (input.motion ?? 'full') === 'full';
    if (input.events) {
      for (const e of input.events) {
        if (full && (e.type === 'peak' || (e.type === 'beat' && e.beat % 4 === 0))) {
          lens.age = 0;
          lens.amp = lerp(BREATHE[0], BREATHE[1], clamp(loud));
        }
      }
    }
    lens.breath = full && lens.age < BREATHE_S ? lens.amp * Math.sin((Math.PI * lens.age) / BREATHE_S) ** 2 : 0;
    // (a still's director has had no section: its frame is the flight's own)
    if (count > 0 && !shot.vertDone && prog >= sh.vert && lens.vAge < 0 && !journeying && input.motion !== 'still') {
      shot.vertDone = true;
      lens.vAge = 0;
      lens.vsign = sh.vsign;
      lens.vmag = sh.vmag;
      lens.vDur = clamp(240 / (d?.bpm > 30 ? d.bpm : 120), 1.2, 4) * VERT_BARS;
    }
    if (lens.vAge >= 0) {
      lens.vAge += sdt;
      const a = lens.vAge / lens.vDur;
      lens.vq = a < 1 ? smooth3(a) : a < 1.3 ? 1 : a < 2.7 ? 1 - smooth3((a - 1.3) / 1.4) : 0;
      if (a >= 2.7) lens.vAge = -1;
    } else lens.vq = 0;
    // the handheld's tremor: small, fast turns of the view on the scene's time, its amplitude eased in
    // and out so a shot change never jumps
    cur.hand += (sh.hand * (SHAKE_LEVEL[input.motion ?? 'full'] ?? 1) - cur.hand) * k;
    cur.hy = cur.hand * 1.2 * (Math.sin(u.time * 6.1) + 0.6 * Math.sin(u.time * 10.7 + 1.3));
    cur.hp = cur.hand * 0.8 * (Math.sin(u.time * 7.3 + 2.1) + 0.6 * Math.sin(u.time * 12.9));
    cur.hr = cur.hand * 0.014 * (Math.sin(u.time * 5.3 + 0.7) + 0.6 * Math.sin(u.time * 9.1 + 2.9));
    // the cut's kick: a function of the time since it began; no cuts below Full
    if ((input.motion !== undefined && input.motion !== 'full') || level < 1) kick.kind = null;
    kick.age += sdt;
    kick.yaw = 0; kick.pitch = 0; kick.fov = 0; kick.roll = 0;
    u.whip = 0;
    if (kick.kind !== null) {
      const a = kick.age;
      if (kick.kind === 'whip') {
        kick.yaw = kick.dir * 95 * Math.exp(-a * 5);
        u.whip = kick.dir * Math.exp(-a * 5);
      }
      else if (kick.kind === 'topdown') {
        const q = clamp((a - 0.4) / 2);
        kick.pitch = 82 * (1 - q * q * (3 - 2 * q));
      } else if (kick.kind === 'barrel') {
        const q = clamp(a / BARREL_S);
        kick.roll = kick.dir * 2 * Math.PI * q * q * (3 - 2 * q);
      } else if (kick.kind === 'zoom') {
        // the lens closes in, then bursts open and settles
        kick.fov = a < ZOOM_IN_S ? -ZOOM_IN * (a / ZOOM_IN_S) ** 2 : ZOOM_OUT * Math.exp(-(a - ZOOM_IN_S) * 4);
      } else if (kick.kind === 'reverse') {
        const q = clamp((a - REVERSE_HOLD_S) / REVERSE_BACK_S);
        kick.yaw = kick.dir * REVERSE_YAW * (1 - q * q * (3 - 2 * q));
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
    const flightX = terrain.flightX ?? terrain.riverX;
    const flightY = terrain.flightY ?? NO_LIFT;
    shotStep(dt, sdt, input);
    const section = force?.part ?? d?.section ?? 'intro';
    const fly = FLY[section] ?? FLY.build;
    const tall = aspect < 0.9;
    const vol = Number.isFinite(u.volume) ? u.volume : 0.5;
    distF += (lerp(1.32, 0.8, vol) * (tall ? Math.sqrt(0.9 / aspect) : 1) - distF) * ease(dt, 2);
    const fl = flight;
    fl.t += sdt;
    const loud = f.loud ?? 0.35;
    // a build's dolly zoom: the VJ's tension, or the seeded build's progress; the flight speeds up while the lens narrows,
    // and the drop lets both go
    const tension = buildTension(input.vj) * (1 - cur.charge);
    const part = build.part;
    const dollyOn = part === 'build' && lvl > 0 && level > 0 && tempo.audible;
    build.age = dollyOn ? build.age + sdt : part === 'build' ? build.age : 0;
    const barS = 240 / (tempo.bpm > 30 ? tempo.bpm : 120);
    // (eased on the music's time: a pause or a mute holds the lens where it is, and none starts one)
    build.q += ((dollyOn ? clamp(build.age / (BUILD_BARS * barS)) : 0) - build.q) * ease(sdt, dollyOn ? 1.5 : RELEASE_RATE);
    const dolly = input.vj?.part === 'build' ? tension : Math.max(tension, build.q * Math.min(lvl, level));
    // the speed: the shot's (a drop never under its base), the tempo's gain on a loud passage, a drop's surges on its peaks,
    // the dolly's; under the ceiling the land budget's step allows
    const shotV = Math.min(cur.v, CALM_SHOT_V[part] ?? Infinity);
    const base = part === 'drop' ? Math.max(lerp(fly.v, cur.v, lvl), DROP_BASE) : lerp(fly.v, shotV, lvl);
    const gain = tempoGain(tempo.bpm, tempo.energy * lvl);
    // (the frame's move holds under what the land cache draws in a frame: a slow frame rate lowers the ceiling)
    frameS += (sdt - frameS) * (fl.t <= sdt ? 1 : ease(dt, 2));
    const perFrame = (5 + 11 * loud) * (calm ? 0.5 : 1) * Math.max(frameS, 1e-4);
    const speed = Math.min(
      base * gain * (part === 'drop' ? 1 + SURGE * tempo.surge * lvl : 1) * (1 + DOLLY_SPEED * dolly),
      speedCap(input.budget?.rings),
      Math.max(moveLimit(input.budget?.rings) / perFrame, SPEED_MIN),
    );
    pace.base = base;
    pace.gain = gain;
    pace.speed = speed;
    pace.dolly = dolly;
    const vt = (5 + 11 * loud) * speed * (calm ? 0.5 : 1);
    fl.v += (vt - fl.v) * ease(dt, 0.6);
    fl.s += fl.v * sdt;
    const z = -fl.s;
    const pr = calm ? 0.4 : 1;
    fl.mx += (mouse.x * pr - fl.mx) * ease(dt, 2.5);
    fl.my += (mouse.y * pr - fl.my) * ease(dt, 2.5);
    // in a tube the height is the tube's own (it follows the camera), so a shot's altitude only matters on leaving it
    const tube = terrain.tube ?? null;
    const altT = tube ? TUBE_ALT : lerp(fly.alt, cur.alt, lvl);
    fl.alt += (Math.min(altT * distF * (1 + 0.25 * Math.sin(fl.t * 0.07)), ALT_MAX) - fl.alt) * ease(sdt, 0.35);
    const sway = Math.sin(fl.t * 0.11) * 0.5;
    const rx = flightX(z);
    const cx = rx + sway + fl.mx * 3 * distF;
    // clearance: a look-ahead along the flight line and both sides; land wants 3.4 above it,
    // water 2.7
    const g0 = Math.max(terrain.height(cx, z), 0);
    let gm = 0;
    for (const k of AHEAD) {
      const zz = z - k;
      const xx = flightX(zz) + sway + fl.mx * 3 * distF;
      for (const o of ABREAST) {
        const hh = terrain.height(xx + o, zz);
        gm = Math.max(gm, (hh > 0.25 ? hh + 3.4 : 2.7) - k * 0.05);
      }
    }
    const cyT = Math.max(fl.alt + fl.my * 1.5, gm) + flightY(z);
    // 0.43.0 2.2a hook: the first step starts clear of the ground ahead (the flight starts at rest, low)
    if (fl.t <= sdt && cyT > fl.cy) fl.cy = cyT; // 0.43.0 2.2a hook
    const floor = Math.max(g0 + 2.4, 2.2);
    // the climb keeps up with the flight: the faster it goes, the sooner it rises to the ground ahead
    fl.cy += (cyT - fl.cy) * ease(dt, cyT > fl.cy ? 2.4 * Math.max(1, speed / CLIMB_SPEED) : 1.1);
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
    cam.lookX = flightX(lz) + fl.mx * 4 + sw2 * 0.4;
    // 0.43.0 2.2a hook: the look is measured from the ground the line runs over (eased: a cliff is not a jerk of the view)
    const liftT = (terrain.groundY ?? NO_LIFT)(lz); // 0.43.0 2.2a hook
    fl.lift = fl.t <= sdt ? liftT : fl.lift + (liftT - fl.lift) * ease(dt, 0.8); // 0.43.0 2.2a hook
    cam.lookY = fl.lift + (fl.cy - fl.lift) * 0.45 + 0.6 + fl.my * 2.5 + bob * 0.5 + gr * 0.12 * (g?.kick ?? 0); // 0.43.0 2.2a hook
    cam.lookZ = lz;
    // a tunnel (the seam's `tube`: the world's cross-section): the camera roams it, centred on the axis on average
    // (slow orbits round the axis, side drifts, a swoop toward the walls and the ceiling on an accent), where the flight
    // alone would sit it low under the axis; the look stays down the tube. The roam is the Motion level's share;
    // `roamY` is what the tube's axis leaves out when it follows the camera's height
    let roamY = 0;
    // entering a tube takes the roam in over a second or two; leaving it lets it go the same way
    roam.k += ((tube ? 1 : 0) - roam.k) * (fl.t <= sdt ? 1 : ease(dt, 1.2));
    if (tube) roam.dims = tube;
    const tb = roam.k > 1e-3 ? roam.dims : null;
    if (tb) {
      roam.t += sdt;
      roam.phase += sdt * (0.1 + 0.1 * loud);
      roam.swoop *= Math.exp(-sdt * 1.1);
      const th = roam.phase + roam.p3;
      const rho = 0.5 + 0.28 * Math.sin(roam.t * 0.07 + roam.p1);
      const psi = roam.n * 2.39996 + roam.p2;
      const sw2s = roam.swoop * roam.swoop * 0.4;
      const rxm = tb.a * ROAM_X;
      const rym = tb.b * ROAM_Y;
      roam.rx = clamp(rxm * (rho * Math.cos(th) + 0.22 * Math.sin(roam.t * 0.23 + roam.p2) + sw2s * Math.cos(psi)),
        -(tb.holdX - 1), tb.holdX - 1);
      roam.ry = clamp(rym * (rho * Math.sin(th) + 0.18 * Math.sin(roam.t * 0.17 + roam.p2 * 1.7) + sw2s * Math.sin(psi)),
        -0.55 * tb.b, 0.6 * tb.b);
      // only the lift outlives the tube: the roam's offsets across go with it (the ground is not a tube's room)
      const gain = tube ? roam.k * lvl : 0;
      const lift = roam.k * tb.below * tb.b;
      const rxg = roam.rx * gain;
      const ryg = roam.ry * gain;
      const y0 = cam.y;
      cam.x += rxg;
      cam.y = y0 + lift + ryg;
      cam.lookX += rxg * 0.4;
      cam.lookY += (y0 + lift + ryg * 0.4 + fl.my * 2.5 - cam.lookY) * roam.k;
      roamY = lift + ryg;
      if (tube) terrain.roamY = roamY;
    }
    // the composition on a calm passage: the view tilts up (the horizon sits low, off centre) and turns off the hero (it sits to a
    // side); a tube keeps its look down the axis
    comp.q += ((part === 'break' || part === 'intro' ? lvl : 0) - comp.q) * ease(dt, 0.6);
    comp.sx += (comp.side * comp.q - comp.sx) * ease(dt, 1);
    const off = 1 - roam.k;
    cam.lookY += Math.tan((HORIZON_DEG * Math.PI) / 180) * 34 * comp.q * off;
    cam.lookX += Math.tan((FRAME_DEG * Math.PI) / 180) * 34 * comp.sx * off;
    const kc = flightX(z - 30) - 2 * flightX(z - 15) + rx;
    fl.roll += (clamp(-kc * 0.02, -0.16, 0.16) - fl.mx * 0.04 * pr - fl.roll) * ease(dt, 1.2);
    cam.roll = fl.roll + gr * 0.016 * Math.sin((2 * Math.PI * beat) / 8 + 1)
      + (cur.roll + cur.hr + kick.roll) * lvl;
    // the eased field of view; the cut's punch and the peak's shake ride on it after the easing
    // the lens band by song part: the shot's own lens toward its wide (a drop) or telephoto (a break) number, by the
    // Motion level's share
    const sh0 = shot.sh;
    const fb = lerp(fly.fov, cur.fov, lvl);
    const lensT = fb + ((sh0.wide - fb) * lens.wide + (sh0.tele - fb) * lens.tele + RACE_FOV * cur.charge) * lvl;
    u.race = cur.charge * lvl;
    fovE += (lensT * (tall ? 1.25 : 1) * (1 - DOLLY_FOV * dolly) - fovE) * ease(dt, part === 'drop' ? RELEASE_RATE : 0.8);
    // the kick's punch: the lens opens and settles (Calm half, Still none)
    const pop = punch.age < 4 * PUNCH_S ? punch.deg * Math.exp((-4 * punch.age) / PUNCH_S) * level : 0;
    cam.fov = softTop(fovE + (kick.fov * lvl + 5 * shakeA + lens.breath + pop) * (tall ? 1.25 : 1));
    cam.aspect = aspect;
    cam.dist = distF;
    cam.anchorY = cam.y - roamY + (tb ? roam.k * tb.below * tb.b : 0);
    cam.anchorZ = cam.z;
    swingStep(dt, input.swing, input.motion ?? 'full', terrain, lvl);
    // the vertigo: the lens opens (or closes) as the camera moves in (or out) so the subject keeps its size
    if (sw.vEff !== 0) {
      const ratio = sw.vDist / Math.max(sw.vDist - sw.vEff, 0.35 * sw.vDist);
      cam.fov = softTop(2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * ratio) * (180 / Math.PI));
    }
    if (shakeA > 1e-3) {
      const v = flicker('shake');
      cam.roll += (v - 0.5) * 0.06 * shakeA;
      cam.lookY += (((v * 7.31) % 1) - 0.5) * 0.9 * shakeA;
    }
  }

  /** The flight's clearance at a spot: the camera's height must reach what the flight asks of the
   * ground round it (a look-ahead along the flight line and both sides: 3.4 over land, 2.7 over
   * water). The flight line is followed so a sideways spot reads the same valley the flight does. */
  function needAt(terrain, x, z) {
    const line = terrain.flightX ?? terrain.riverX;
    const rz = line(z);
    let gm = 0;
    for (const k of AHEAD) {
      const zz = z - k;
      const xx = x + line(zz) - rz;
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
   * units ahead of the flight on its line), 7 samples; negative where the hero is in plain view. */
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
    sw.syaw = (cur.yaw + cur.hy) * lvl;
    sw.spitch = (cur.pitch + cur.hp) * lvl;
    sw.side = cur.side * lvl;
    sw.push = cur.push * lvl;
    sw.vf = lens.vq * lens.vsign * lens.vmag * lvl;
    sw.vEff = 0;
    if (Math.abs(sw.iyaw) < 1e-6 && Math.abs(sw.ipitch) < 1e-6 && Math.abs(sw.syaw) < 1e-6
      && Math.abs(sw.spitch) < 1e-6 && Math.abs(sw.side) < 1e-6 && Math.abs(sw.push) < 1e-6
      && Math.abs(sw.vf) < 1e-6) {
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
    sw.hx = (terrain.flightX ?? terrain.riverX)(sw.hz);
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
    // the vertigo's dolly: a share of the horizontal distance to the hero, along the flight
    sw.vDist = Math.max(Math.hypot(sw.hx - b.x, sw.hz - b.z), 12);
    sw.push += sw.vf * sw.vDist;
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
    sw.vEff = sw.vf * sw.vDist * shotOk;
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
    /** The shots begun so far (a count that only goes up), for the checks. */
    shotCount() { return shot.n; },
    /** The speed factor's parts at the last step `{ base, gain, speed }` and the build's dolly share `dolly`, for the checks. */
    pace() { return pace; },
    /** The flight's speed now, units a second (the camera's own drift off the line by a shot is not in it), for the checks. */
    flightV() { return flight.v; },
    /** Whether the flight has come so far that its depth is to start over in the next black. */
    far() { return flight.s > HOME_FROM; },
    /** Start the depth over: a jump, for a step whose picture is black. */
    home() { flight.s = 0; },
    /** The beats the hard cuts landed on (the last few), for the checks. */
    cuts() { return gate.log; },
    /** The vertigo's shape now, 0 to 1 (0 with none running), for the checks. */
    vertigo() { return lens.vq; },
    /** The seed the flicker is drawn from. */
    get seed() { return seeded; },
    /** Draw the flicker from another seed. */
    reseed(next) {
      seeded = next;
      song = songOf(next);
      roam.p1 = (hashStr(`roam:${next}:1`) % 10000) / 10000 * 2 * Math.PI;
      roam.p2 = (hashStr(`roam:${next}:2`) % 10000) / 10000 * 2 * Math.PI;
      roam.p3 = (hashStr(`roam:${next}:3`) % 10000) / 10000 * 2 * Math.PI;
      shot.sh = null;
      shot.n = 0;
      grid.bar = -1;
      shot.journeyed = false;
      shot.owed = null;
      shot.world = -1;
      shot.inWorld = 0;
      build.age = 0;
      build.q = 0;
      build.part = 'intro';
      punch.age = 99;
      punch.amp = 0;
      punch.deg = 0;
      gate.owe = false;
      gate.owet = 0;
      gate.snap = 0;
      lens.vAge = -1;
      lens.vq = 0;
      kick.kind = null;
      tempo.beats = 0;
      gate.arm = null;
      gate.t = 0;
      gate.last = -1e9;
      gate.log.length = 0;
      for (const cell of Object.values(cells)) cell.n = NaN;
    },
  };
}
