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
import {
  LANDLESS, LOW, PACE, PACES, TOPS, bendLimit, createDrive, gaitAt, speedAt, topOf,
} from './flight-drive.js';
import { HOWS, HOWS_BY_DRUMS, barLine, createGait } from './flight-gait.js';
import { along, sideOf } from './by-ear.js';
import { createAcro, offersOf } from './flight-acro.js';
import { createRoll } from './flight-roll.js';
import { KIND_HOSTS } from './proto/kinds.js';
import { clamp, ease as smooth3, lerp, near as ease } from './num.js';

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

/** `1 - exp(-dt * rate)`: the share of the way to a target a time constant covers in `dt`
 * seconds. */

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
/** How far a wave has to be closed round the camera (0 to 1) to count as something one flies through. */
const HOLLOW = 0.7;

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

/** The flight by the drive (flight-drive.js): a peak's surge in any part, a build's dolly, a race's charge (shares of the speed); the
 * shot's own speed bends the music's by its `SHOT_BEND` power, between `SHOT_SPAN`; full heat lifts the lower end by `SHOT_HOT`, so a gliding
 * shot holds hard music back only a little. */
const DRIVE_SURGE = 0.1;
const DRIVE_DOLLY = 0.2;
const DRIVE_RACE = 0.25;
const SHOT_BEND = 0.5;
const SHOT_SPAN = Object.freeze([0.75, 1.7]);
const SHOT_HOT = 0.2;
/** The gaits (flight-gait.js): how far a shot bends the cruise, what a peak adds to it, the share of the top a build's ramp reaches, and the breath after a rush: how
 * much under the cruise the flight falls and how fast that goes (a second). */
const CRUISE_SPAN = Object.freeze([0.93, 1.08]);
const CRUISE_SURGE = 0.06;
/** The most of the top a cruise takes, where the land budget's weak step lowers the top: a rush is felt there too. */
const CRUISE_MOST = 0.62;
const RAMP_TOP = 0.92;
const BREATH = 0.14;
const BREATH_S = 2.2;
/** The shot each way of a rush takes (one of the list, seeded), and the crest of the way that climbs first: its height (units) and the
 * bars it goes up and down over. */
const RUSH_SHOTS = Object.freeze({
  low: Object.freeze(['skim']), race: Object.freeze(['race']), weave: Object.freeze(['slalom']), beside: Object.freeze(['chase', 'track']), crest: Object.freeze(['skim', 'race']),
  aside: Object.freeze(['race', 'skim']), under: Object.freeze(['skim', 'race']),
});
/** The shot a long rush turns to on a phrase boundary, once it has flown this many bars on the one before. */
const RUSH_NEXT = Object.freeze({ skim: 'race', race: 'skim', slalom: 'race', chase: 'track', track: 'chase' });
const RUSH_TURN_BARS = 8;
/** The bars of a world up to which one of its shots is kept for a rush. */
const RUSH_KEPT_BARS = 16;
const CREST = 15;
const CREST_BARS = Object.freeze([1.5, 4]);
/** The ways of a rush in which the camera turns over: any but the weave, which has a lean of its own. */
const TURN_HOWS = Object.freeze(HOWS.filter((how) => how !== 'weave'));
/** A rush seen to the side: how far out the view hangs (degrees: no further than the flight keeps its speed for), the bars from its start to the
 * change of side and to the end; one seen from under: how far it looks up (radians); how fast either comes and goes (a second). */
const ASIDE = 34;
const ASIDE_BARS = Object.freeze([0.5, 4, 7.5]);
const UNDER = 0.42;
const GLANCE = 1.1;
/** One rush in this many ends in a look back over what was flown through. */
const BACK_IN = 3;
/** In a rush the camera leans this much further into an ordinary bend, eased in at `LEAN_IN` a second; under Calm no tilt goes past `CALM_TILT` (radians; it
 * bends into it over the last `CALM_KNEE`). */
const RUSH_LEAN = 0.6;
const LEAN_IN = 1.5;
const CALM_TILT = (15 * Math.PI) / 180;
const CALM_KNEE = (5 * Math.PI) / 180;
const calmTilt = (r) => {
  const over = Math.abs(r) - (CALM_TILT - CALM_KNEE);
  return over > 0 ? Math.sign(r) * (CALM_TILT - CALM_KNEE + CALM_KNEE * Math.tanh(over / CALM_KNEE)) : r;
};
/** The places in a bar at which the bend ahead is read. */
const BEND_AT = Object.freeze([0.3, 0.5, 0.7]);
/** How much of a forest (land.js's blend) makes the land one to fly low through. */
const FOREST = 0.5;
/** Where the land ahead is read for water (units along the line and to its sides), and the share of it that makes it open water. */
const WATER_ALONG = Object.freeze([60, 160, 260, 360]);
const WATER_BESIDE = Object.freeze([-24, -12, 0, 12, 24]);
const WATER = 0.35;
/** A view a figure tilts stays within these (radians, down and up). */
const LOOK_RANGE = Object.freeze([-1.2, 1]);
/** A figure's own look down adds less and less from the first of these on, and nothing at the second (radians): from high over a valley the
 * corners of a turned picture would show where no land is drawn. */
const FIGURE_DOWN = Object.freeze([0.45, 0.72]);
const figureDown = (by) => {
  const [from, to] = FIGURE_DOWN;
  return -by <= from ? by : -(from + (to - from) * (1 - Math.exp((from + by) / (to - from))));
};
/** A drop the director has pending counts from this many seconds on. */
const DROP_SOON_S = 0.3;
/** The seconds ahead a fast flight reads the ground, and the samples past the plain look-ahead. */
const LEAD_S = 1.25;
const FAR_SAMPLES = 6;
/** The climb over rising ground at speed: a damped spring's rate up and down (a second), and how much faster it rises at the top speed. */
const CLIMB_UP = 6;
const CLIMB_DOWN = 2;
const CLIMB_RUSH = 0.35;
/** How far a sample's need falls a unit of distance (0.05 at a plain pace), as the units a second it falls by at speed. */
const EASE_IN = 1.5;
/** The share of the cache's most move a frame the flight takes. Up to `FRAME_SOON` of that the speed rises as soon as the music asks; over it (a slow frame rate) as gently as the
 * plain factor's does, a second: the cache's reach ahead grows with the speed and has to come along. */
const FRAME_SHARE = 0.92;
const FRAME_SOON = 0.8;
const FRAME_RISE = 1.4;
/** What a view turned a quarter round or more takes off the speed (what stands beside the flight passes the fastest there, and the land
 * ahead has to be drawn when the view comes home), from how far off the flight's line (its cosine) that begins, how fast the speed falls, and how fast it
 * is let go once the view is home (a second). */
const TURNED = 0.2;
const TURNED_COS = 0.8;
const TURNED_FALL = 2.4;
const TURNED_HOME = 1;
/** The most units a second while a journey runs (the journey camera's own lift and fall come on top), how fast
 * the speed falls to it, and how fast it may rise again after one (units a second, a second). */
export const JOURNEY_V = 45;
const JOURNEY_FALL = 3;
const JOURNEY_RISE = 14;
/** The share of its roam in a tube that a fast flight takes: it passes more of the wall's ribs, so it keeps a little more room. */
const TUBE_ROOM = 0.9;
/** The speed (units a second) from which it shows: the lens opens, the flight sinks, the camera leans. */
const SHOW_FROM = 36;
/** The lateral push (units a second, a second) that leans the camera by a radian. */
const BANK_PULL = 120;
/** The blur's most from a peak at the top speed. */
const RUSH_BLUR = 0.3;
/** How far beside its line (units) a shot flies at its full height, however fast: only the line itself is kept clear of trees. */
const BESIDE = 5;
/** How much higher over the ground such a shot flies where a forest stands (units): over the crowns. */
const CROWNS = 4.5;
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
 * and burst open; the reverse's look back (degrees), the seconds it is held before a downbeat may take it home and those after
 * which it goes home without one; how far the whip turns the view out at one side and in from the other (degrees: the centre piece
 * is out of the picture there, and the end of the world behind the camera is not in it yet), and how fast its turn dies away. */
const BARREL_S = 1.4;
const ZOOM_IN_S = 0.5;
const ZOOM_IN = 26;
const ZOOM_OUT = 20;
const REVERSE_YAW = 165;
const REVERSE_HOLD_S = 1;
const REVERSE_MOST_S = 3;
const WHIP_DEG = 72;
const WHIP_RATE = 5;
/** The seconds to the whip's middle: the view has just come round to the other side. */
const WHIP_HALF_S = Math.LN2 / WHIP_RATE + 1e-3;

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
/** The camera's own place and tilt go over softly to a shot that lands on a downbeat: for `CROSS_S` seconds their rate
 * swells by `CROSS_RATE` a second, most in the middle, and their speed follows it at `CROSS_SOFT` a second. Ten units
 * take about a second and a half, and nothing starts or stops with a jerk. */
const CROSS_S = 2.4;
const CROSS_RATE = 2;
const CROSS_SOFT = 6;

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
/** How low an orbit lets the ground under the centre piece stand in the picture (a share of the half angle of view under its middle: a slab stands on
 * that ground, the others float over it), and how fast that hold comes and goes with the shot (a second). */
const ORBIT_LOW = 0.9;
const ORBIT_HOLD = 1.2;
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
/** An accent's swoop toward a wall or the ceiling and home again: its share of that reach, and the seconds it takes.
 * While one is on, no accent begins another. */
const SWOOP = 0.4;
const SWOOP_S = 3;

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
 * and each peak, part: the song part held (intro, build, drop or break), fly: a name of flight-drive.js's PACES (`PACE` when none),
 * rush: a name of flight-gait.js's RUSHES (`RUSH` when none), turn: what flight-acro.js `turnWord` reads, roll: flight-roll.js's `rollWord` }`.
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
    // the speed of a flight driven by the music, units a second (0 under the plain factor): what is placed ahead of the camera goes
    // further out with it (flight-drive.js `leadOf`)
    v: 0,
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
  const flight = { s: 0, v: 8, alt: 6, cy: 6, lift: 0, mx: 0, my: 0, roll: 0, t: 0 };
  let distF = 1;
  // the speed by what the music does (null: the plain factor), its share of the way to the top and the climb's rate
  const paceName = Object.hasOwn(PACES, force?.fly ?? '') ? force.fly : PACE;
  const drive = createDrive();
  const run = {
    P: null, share: 0, vy: 0, bend: 0, turned: 0, after: false, before: null,
    // the speed asked for and what holds it (null: nothing), the breath after a rush, and the way the rush is flown with its age in bars
    asked: 0, hold: null, breath: 0, how: null, age: 0,
    out: 0, up: 0, side: 1, back: false, // the view's own turn out (degrees) and up (radians) in a rush; a look back owed at its end
    lean: 0, // how much of a rush's further lean is in (0 to 1)
    world: -1, // the scene (the clock's count) that had a rush last
  };
  const gait = createGait({ name: force?.rush });
  // the camera's figures and what they read of a step (rewritten in place)
  const acro = createAcro({ word: force?.turn });
  const figure = {
    downbeat: false, beat: NaN, bpm: 0, heat: 0, gait, full: false, gone: false, busy: false, ends: false, offers: [], bend: 0, sceneLeft: Infinity, seed: 0, restart: false, vj: null,
  };
  // the slow roll of the places one flies through, and what it reads of a step (rewritten in place)
  const slow = createRoll({ word: force?.roll });
  const slowly = {
    downbeat: false, beat: NaN, bpm: 0, heat: 0, loud: 0, cent: 0, part: null, gone: false, full: false, inside: false, busy: false, hold: false, figure: false, left: Infinity, grid: NaN, seed: 0, restart: false,
  };
  const room = {
    kind: 'ground', place: null, room: false, tube: false, mirror: false, roof: false, forest: false, water: false,
  };
  // what the gait reads of a step (rewritten in place)
  const pulse = {
    downbeat: false, beat: 0, heat: 0, drop: false, tension: 0, section: false, barS: 2, busy: false, seed: 0, audible: false, restart: false,
  };
  // the length of a step on the scene's clock, smoothed (the speed's ceiling follows it)
  let frameS = 1 / 60;
  let swingOk = 1;
  let fovE = 55;
  let shotOk = 1;
  const base = { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0 };
  // the shots: the one in force, its music and its eased values, the cut's kick
  const cur = {
    alt: 6, v: 1, fov: 55, side: 0, push: 0, yaw: 0, pitch: 0, roll: 0, hand: 0, hy: 0, hp: 0, hr: 0, charge: 0,
    turn: 0, // the turn the flight's speed goes by: the shot's own, there as soon as its lens and height are
  };
  // `journeyed`: the last step ran a journey; `owed`: a VJ swap's shot held while a journey runs
  const shot = {
    sh: null, n: 0, energy: 0, phase: 0, section: '', count: 0, peaks: 0, journeyed: false, owed: null, vertDone: true,
    bars: 6, plan: false, wait: 0, world: -1, inWorld: 0, rolling: false, // the whip planned for this shot's change, its wait for a downbeat, the roll hit's barrel in force
  };
  const kick = { kind: null, dir: 1, age: 99, yaw: 0, pitch: 0, fov: 0, roll: 0, pan: 0, home: null };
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
    cross: CROSS_S, // the seconds since the camera set out to a shot that landed
  };
  // how fast the parts of the shot's place and its tilt go (a second), for the way over to the next shot's
  const going = {
    side: 0, push: 0, yaw: 0, pitch: 0, roll: 0,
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
  // seconds since an accent's last swoop began (`n` counts the swoops)
  const roam = {
    k: 0, phase: 0, t: 0, rx: 0, ry: 0, swoop: SWOOP_S, n: 0, p1: 0, p2: 0, p3: 0, dims: null,
  };
  roam.p1 = (hashStr(`roam:${seed}:1`) % 10000) / 10000 * 2 * Math.PI;
  roam.p2 = (hashStr(`roam:${seed}:2`) % 10000) / 10000 * 2 * Math.PI;
  roam.p3 = (hashStr(`roam:${seed}:3`) % 10000) / 10000 * 2 * Math.PI;
  let shakeA = 0;
  const at = [0, 0, 0];
  const look = [0, 0, 0];
  const sw = {
    low: 0, // how far an orbit's hold on the centre piece is in
    iyaw: 0, ipitch: 0, syaw: 0, turn: 0, spitch: 0, side: 0, push: 0, rx: 0, rz: 0, fx: 0, fz: 0, short: 0, occ: 0,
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
        if (roam.swoop >= SWOOP_S) {
          roam.n++;
          roam.swoop = 0;
        }
        tempo.surge = 1;
        if (force?.cut) cutNow(cutOf({ seed: seeded, song, count: 1e6 + shot.peaks++, force: true, only: force.cut }), !!input.terrain?.tube);
        else if (!calm && level >= 1) armCut(cutOf({ seed: seeded, song, count: 2e6 + gate.n++ }));
      } else if (e.type === 'beat') {
        tempo.age = 0;
        tempo.beats++;
        tempo.beat = Number.isFinite(d?.beat) ? Math.round(d.beat) : e.beat;
        if (Number.isFinite(e.bpm) && e.bpm > 0) tempo.bpm = tempo.beats > 1 && tempo.bpm > 0 ? lerp(tempo.bpm, e.bpm, 0.3) : e.bpm;
      } else if (e.type === 'kick') {
        // (a kick the music did not make audible punches nothing: muted, paused or silent)
        if (!c.mute && !c.pause && u.loud > ENERGY_LO) {
          punch.age = 0;
          punch.amp = clamp(Number.isFinite(e.amp) ? e.amp : 0.5);
          punch.deg = lerp(PUNCH_DEG[0], PUNCH_DEG[1], punch.amp) * (e.gain ?? 1);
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
    drive.step(dt, f, input.events, tempo.age < TEMPO_LOST_S ? tempo.bpm : 0, !c.mute && !c.pause);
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

  /** The whip `a` seconds after its start: the view turns once through about the camera, out of the picture at one side and in
   * from the other, while the camera stays on its way, clear of what stands at the sides. */
  function whipTurn(a) {
    const rate = Math.exp(-a * WHIP_RATE);
    const turned = 2 * WHIP_DEG * (1 - rate);
    kick.pan = kick.dir * (turned < WHIP_DEG ? turned : turned - 2 * WHIP_DEG);
    u.whip = kick.dir * rate;
  }

  /** Start a cut: a whip-pan, a snap to top-down or a field-of-view punch, drawn from its start. */
  function cutNow(cut, tube = false, beat = null) {
    if (!cut || shot.rolling || (tube && !TUBE_CUTS.includes(cut.kind)) || (slow.name !== null && cut.kind === 'barrel') || acro.name !== null || pulse.ends) return false; // one turn at a time, and none while something else has the drop
    kick.kind = cut.kind;
    kick.dir = cut.dir;
    kick.age = 0;
    kick.home = null;
    if (beat !== null) cutLanded(beat);
    return true;
  }

  /** A hard cut landed at `beat`: the next waits `CUT_BEATS` (the log keeps the last few, for the checks). */
  function cutLanded(beat) {
    gate.last = beat;
    if (gate.log.length >= 64) gate.log.shift();
    gate.log.push(beat);
  }

  /** The shot that began lands on the downbeat `beat`: its lens and height in a moment, its place and tilt on a way of
   * their own (`toward`). */
  function landShot(beat) {
    gate.snap = SNAP_S;
    gate.cross = 0;
    cutLanded(beat);
  }

  /** Move `cur`'s `part` toward `to` at `rate` a second; over to a shot that has just landed softly, from the speed it
   * has. */
  function toward(part, to, rate, sdt) {
    if (!(sdt > 0)) return;
    const was = cur[part];
    const x = gate.cross / CROSS_S;
    if (x < 1) {
      const swell = lerp(0.5, rate, smooth3(x)) + CROSS_RATE * Math.sin(Math.PI * x) ** 2;
      going[part] += (((to - was) * ease(sdt, swell)) / sdt - going[part]) * ease(sdt, CROSS_SOFT);
      cur[part] = was + going[part] * sdt;
    } else {
      cur[part] += (to - was) * ease(sdt, rate);
      going[part] = (cur[part] - was) / sdt;
    }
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

  /** The gait for this step: what the music does and what the VJ says, to flight-gait.js; a rush that opens takes its way of flying, the one
   * least seen of late. The plain factor has no gaits. */
  function gaitStep(dt, input) {
    if (!run.P) {
      if (gait.gait !== 'glide' || gait.count) gait.reset();
      return;
    }
    const d = input.director ?? null;
    const vj = input.vj ?? null;
    pulse.downbeat = barLine(input.events, d?.beat);
    pulse.beat = drive.beat;
    pulse.heat = drive.heat;
    pulse.audible = tempo.audible;
    pulse.drop = (force?.part ?? d?.section) === 'drop' || (d?.pending === 'drop' && d.pendingFor > DROP_SOON_S);
    pulse.tension = vj?.part === 'build' && vj.tension > 0 ? vj.tension : 0;
    pulse.barS = 240 / Math.max(tempo.bpm, 60);
    pulse.busy = !!vj?.journey?.kind || vj?.rushHold === true;
    pulse.ends = !!vj?.room?.lent;
    pulse.seed = seeded;
    pulse.section = false;
    pulse.restart = false;
    if (input.events) {
      for (const e of input.events) {
        if (e.type === 'section') pulse.section = true;
        else if (e.type === 'reseed' && !e.jump) pulse.restart = true;
      }
    }
    const was = gait.gait;
    gait.step(dt, pulse);
    if (was === 'rush' && gait.gait !== 'rush') run.breath = 1;
    run.back = was === 'rush' && gait.gait === 'cruise' && pulse.downbeat && mulberry(hashStr(`back:${seeded}:${gait.count}`))() < 1 / BACK_IN;
    run.breath *= Math.exp(-dt / BREATH_S);
    run.age += dt / pulse.barS;
    if (gait.opened) {
      const first = mulberry(hashStr(`how:${seeded}:${gait.count}`))() * HOWS.length;
      const ranked = HOWS.map((_, i) => HOWS[(Math.floor(first) + i) % HOWS.length]).filter((h) => h !== run.how);
      run.before = run.how;
      // (a positive angle looks to the left: it looks to the louder side first)
      run.side = sideOf(-(vj?.leans?.() ?? 0), `aside:${seeded}:${gait.count}`);
      const heard = vj?.heard?.();
      run.how = vj?.fresh ? vj.fresh('rush', ranked, heard ? along(HOWS_BY_DRUMS, heard.dense) : null) : ranked[0];
      vj?.seen?.('rush', run.how);
      run.age = 0;
    }
  }

  /** A rush's own glance: out to a side and then to the other, or up; quiet while a figure runs. */
  function glanceStep(dt, lvl) {
    const on = gait.gait === 'rush' && lvl >= 1 && level >= 1 && acro.name === null && acro.planned === null && !force?.shot;
    const [from, over, end] = ASIDE_BARS;
    const out = on && run.how === 'aside' && run.age > from && run.age < end && gait.left >= 1 ? ASIDE * (run.age < over ? run.side : -run.side) : 0;
    run.out += (out - run.out) * ease(dt, GLANCE);
    run.up += ((on && run.how === 'under' ? UNDER : 0) - run.up) * ease(dt, GLANCE);
  }

  /** The lean of the bend in the bar ahead (radians, signed), 0 where it is none or two. */
  function bendAhead(terrain) {
    const line = terrain.flightX ?? terrain.riverX;
    const { v } = flight;
    let sum = 0;
    let side = 0;
    for (const at of BEND_AT) {
      const z = -flight.s - at * v * pulse.barS;
      const lean = (-(line(z - 15) - 2 * line(z) + line(z + 15)) / 225) * ((v * v) / BANK_PULL);
      if (side !== 0 && Math.sign(lean) !== side) return 0;
      side = Math.sign(lean);
      sum += lean;
    }
    return sum / BEND_AT.length;
  }

  /** How much of the land ahead is water (0 to 1). */
  function waterAhead(terrain) {
    const line = terrain.flightX ?? terrain.riverX;
    let wet = 0;
    for (const along of WATER_ALONG) {
      const z = -flight.s - along;
      for (const beside of WATER_BESIDE) if (!(terrain.height(line(z) + beside, z) > 0.25)) wet++;
    }
    return wet / (WATER_ALONG.length * WATER_BESIDE.length);
  }

  /** The figure for this step (flight-acro.js): what the music, the scene and the VJ say, after the gait's step. A rush that will show one is
   * not woven: one lean at a time. */
  function acroStep(dt, input, lvl) {
    const { terrain = FLAT, vj = null, director: d = null } = input;
    const live = run.P !== null || (typeof force?.turn === 'string' && force.turn !== 'off');
    figure.downbeat = barLine(input.events, d?.beat);
    figure.beat = d?.beat;
    figure.bpm = tempo.bpm;
    figure.heat = drive.heat;
    figure.full = lvl >= 1 && level >= 1 && (live || typeof force?.turn === 'number');
    figure.gone = !tempo.audible || (gait.gait === 'glide' && !(typeof force?.turn === 'string' && force.turn !== 'more')); // (a word shows its figure to calm music too)
    figure.busy = !!(vj?.journey?.kind || vj?.moment?.kind || vj?.warp?.kind) || input.busy === true || vj?.rushHold === true
      || (acro.name === null && (lens.vAge >= 0 || slow.name !== null)); // (a vertigo runs out first, and the slow roll comes home)
    figure.sceneLeft = input.scenes?.left?.(vj?.part ?? null) ?? Infinity;
    figure.seed = seeded;
    figure.vj = vj;
    figure.restart = false;
    if (input.events) for (const e of input.events) if (e.type === 'reseed' && !e.jump) figure.restart = true;
    if (figure.downbeat) {
      room.kind = terrain.kind ?? 'ground';
      room.place = terrain.place ?? null;
      room.room = Object.hasOwn(KIND_HOSTS, room.place ?? '');
      room.tube = !!terrain.tube;
      room.mirror = room.kind === 'mirror';
      room.roof = terrain.altMax != null;
      room.water = room.kind === 'ground' && room.place === null && waterAhead(terrain) >= WATER;
      room.forest = room.kind === 'ground' && !room.water && (terrain.blendAt?.(-flight.s - 60)?.c[3] ?? 0) > FOREST;
      offersOf(room, figure.offers);
      figure.bend = room.kind === 'mirror' || room.tube ? 0 : bendAhead(terrain);
    }
    acro.step(dt, figure);
    if (gait.opened && (acro.planned !== null || acro.name !== null) && !TURN_HOWS.includes(run.how)) {
      const free = TURN_HOWS.filter((how) => how !== run.before);
      run.how = free[gait.count % free.length];
    }
  }

  /** The slow roll for this step (flight-roll.js), after the figure's: it gives way to one that is on or to come. */
  function slowStep(dt, input) {
    const { terrain = FLAT, vj = null, features: f = {} } = input;
    slowly.downbeat = figure.downbeat;
    slowly.beat = figure.beat;
    slowly.bpm = figure.bpm;
    slowly.heat = figure.heat;
    slowly.loud = Number.isFinite(f.loud) ? f.loud : 0;
    slowly.cent = Number.isFinite(f.cent) ? f.cent : 0;
    slowly.part = force?.part ?? input.director?.section ?? null;
    slowly.gone = !tempo.audible;
    slowly.full = figure.full && typeof force?.turn !== 'number';
    slowly.inside = !!terrain.tube || (terrain.hollow?.() ?? 0) > HOLLOW;
    slowly.busy = !!vj?.journey?.kind;
    slowly.hold = !!vj?.zoom?.stage || kick.kind === 'barrel' || !!pulse.ends; // (the first two turn the picture themselves; a light has the drop)
    slowly.figure = acro.name !== null || acro.planned !== null;
    slowly.left = figure.sceneLeft;
    slowly.grid = input.scenes?.gridBar ?? NaN;
    slowly.seed = seeded;
    slowly.restart = figure.restart;
    slow.step(dt, slowly);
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
    if (rolling && !shot.rolling && acro.name === null && slow.name === null) {
      kick.kind = 'barrel';
      kick.dir = vj.hit.seed % 2 === 0 ? 1 : -1;
      kick.age = 0;
      kick.home = null;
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
    // (where the flight has rushes one of them is kept for the world's first rush, until the world is old)
    const rushing = gait.gait === 'rush';
    const here = sceneClock !== null && shot.world === sceneClock.scenes ? shot.inWorld : 0;
    if (rushing && sceneClock !== null) run.world = sceneClock.scenes;
    const mostShots = run.P && gait.name !== 'off' && sceneClock !== null && run.world !== sceneClock.scenes && sceneClock.bars < RUSH_KEPT_BARS ? SHOT_MAX - 1 : SHOT_MAX;
    const capped = !first && !wrong && !force?.shot && here >= mostShots;
    if (rushing || (capped && here < SHOT_MAX)) shot.wait = 0; // (what is due waits for the first phrase boundary after)
    // a rush takes the shot of its way of flying as it opens and keeps it to its end (a world that lands in it takes it again); past the
    // world's last shot it keeps the one it has
    const rushNow = rushing && gait.opened && !journeying && !force?.shot && here < SHOT_MAX;
    if ((capped || rushing) && changed) {
      shot.section = section;
      shot.count = count;
    }
    const rushTurn = rushing && !rushNow && acro.name === null && phrase && energyDue && run.age >= RUSH_TURN_BARS - 0.5 && gait.left >= 2 && here < SHOT_MAX;
    if (first || rushNow || (!journeying && (rushing ? wrong || landed || rushTurn : !holding && !capped && (changed || wrong || energyDue || landed)))) {
      const prev = shot.sh?.name ?? null;
      let name;
      if (SHOTS.includes(force?.shot)) name = force.shot;
      else if (rushing) {
        const of = RUSH_SHOTS[run.how] ?? RUSH_SHOTS.low;
        name = rushTurn ? RUSH_NEXT[prev] ?? of[0] : of[gait.count % of.length];
        vj?.seen?.('shot', name);
      }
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
        if (full0 && heard && !armed && !force?.shot && (changed || phrase || rushNow || rushTurn)) {
          if (!downbeat) {
            gate.owe = true;
            gate.owet = (240 / Math.max(tempo.bpm, 60)) + PHRASE_SLACK_S;
          } else if (cutOpen(beatNo)) landShot(beatNo);
        }
      }
    }
    // a big hit or a drop that armed a cut: it lands on this step's downbeat, if the last cut was four bars ago
    if (gate.arm !== null && downbeat && full0 && !journeying && !landed) {
      if (cutOpen(beatNo)) cutNow(gate.arm, tube !== null || rushing, beatNo); // (in a rush the view stays on the way ahead)
      gate.arm = null;
      gate.t = 0;
    }
    // a shot change that came mid-bar lands on the next downbeat (if the last cut was four bars ago)
    if (gate.owe && downbeat && full0 && heard && !journeying && !landed) {
      gate.owe = false;
      if (cutOpen(beatNo)) landShot(beatNo);
    }
    // the VJ's cut (a drop's sequence): a wild cut now, 4 bars after the last as any
    if (input.events && full0 && heard && !journeying) {
      for (const e of input.events) {
        if (e.type !== 'vj-cut') continue;
        const at = phase !== null ? Math.floor(phase / 4) * 4 : beatNo;
        if (cutOpen(at)) cutNow(cutOf({ seed: seeded, song, count: 2e3 + shot.n + at, force: true }), tube !== null || rushing, at);
      }
    }
    // a rush now and then ends in a look back over what it flew through
    if (run.back && full0 && heard && !journeying && !landed && tube === null && acro.name === null && cutOpen(beatNo)) {
      cutNow({ kind: 'reverse', dir: gait.count % 2 === 0 ? 1 : -1 }, false, beatNo);
    }
    // the VJ's swap: the shot it names, held until the next pick (and while a journey runs, until it lands)
    if (vj && input.events) {
      for (const e of input.events) {
        if (e.type === 'vj-swap' && e.cat === 'shot' && SHOTS.includes(e.item) && !force?.shot
          && (tube === null || TUBE_SHOTS.includes(e.item))) shot.owed = e.item;
      }
    }
    if (shot.owed !== null && !force?.shot && sceneClock !== null && shot.world === sceneClock.scenes && shot.inWorld >= mostShots) shot.owed = null; // (a swap past the world's last shot is let go)
    if (shot.owed !== null && !journeying && !rushing) {
      startShot(shot.owed, section, count, sceneClock?.scenes ?? 0);
      shot.owed = null;
    }
    const sh = shot.sh;
    const prog = clamp(shot.energy / sh.until);
    const ps = smooth3(prog);
    shot.phase += sdt * sh.rate * (0.4 + loud * 1.6) * 2 * Math.PI;
    const snapping = gate.snap > 0;
    gate.snap = Math.max(0, gate.snap - sdt);
    gate.cross += sdt;
    const k = ease(sdt, snapping ? 0.5 + SNAP_RATE : 0.5);
    const weaving = sh.weave > 0;
    const quick = weaving ? 2 : 0.5;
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
    toward('side', sh.side + (weaving ? slalomSide(sh, input.terrain ?? FLAT) : 0), quick, sdt);
    toward('push', sh.push * ps, 0.5, sdt);
    const yaw = sh.yaw * Math.sin(shot.phase) * (1 - sh.grow * (1 - ps));
    cur.turn += (yaw - cur.turn) * k;
    toward('yaw', yaw, 0.5, sdt);
    toward('pitch', sh.pitch, 0.5, sdt);
    const rock = weaving ? Math.cos(shot.phase) : Math.sin(shot.phase * 1.3 + 1);
    toward('roll', sh.tilt + sh.roll * rock, quick, sdt);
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
    if (count > 0 && !shot.vertDone && prog >= sh.vert && lens.vAge < 0 && !journeying && input.motion !== 'still' && acro.name === null && acro.planned === null) {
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
    kick.yaw = 0; kick.pitch = 0; kick.fov = 0; kick.roll = 0; kick.pan = 0;
    u.whip = 0;
    if (kick.kind !== null) {
      const a = kick.age;
      if (kick.kind === 'whip') whipTurn(a);
      else if (kick.kind === 'topdown') {
        const q = clamp((a - 0.4) / 2);
        kick.pitch = 82 * (1 - smooth3(q));
      } else if (kick.kind === 'barrel') {
        const q = clamp(a / BARREL_S);
        kick.roll = kick.dir * 2 * Math.PI * q * q * (3 - 2 * q);
      } else if (kick.kind === 'zoom') {
        // the lens closes in, then bursts open and settles
        kick.fov = a < ZOOM_IN_S ? -ZOOM_IN * (a / ZOOM_IN_S) ** 2 : ZOOM_OUT * Math.exp(-(a - ZOOM_IN_S) * 4);
      } else if (kick.kind === 'reverse') {
        // the look back goes home in a whip on the next downbeat: the camera is back on its way as the view comes in from the other side
        if (kick.home === null && (a >= REVERSE_MOST_S || (downbeat && a >= REVERSE_HOLD_S))) kick.home = a - sdt;
        if (kick.home !== null) whipTurn(a - kick.home);
        if (kick.pan * kick.dir >= 0) kick.yaw = kick.dir * REVERSE_YAW;
      } else {
        kick.fov = kick.dir * 26 * Math.exp(-a * 4);
        kick.roll = kick.dir * 0.12 * Math.exp(-a * 3);
      }
      if (a > (kick.home ?? 0) + 3) kick.kind = null;
    }
  }

  /** The flight's speed by what the music does (`P`, a setting of flight-drive.js): moves the flight on and returns the units a second
   * asked for. The heat gives the speed; the shot in force, a peak, a build and a kick bend it; the kind of world, the land budget's step, the
   * bends ahead, a journey and the frame's own length hold it. */
  function driveStep(P, dt, sdt, calm, lvl, dolly, input) {
    const fl = flight;
    const terrain = input.terrain ?? FLAT;
    const kind = terrain.kind ?? 'ground';
    const rings = input.budget?.rings;
    const half = calm ? 0.5 : 1;
    const top = topOf(P, kind, rings);
    const shotK = lerp(1, clamp((cur.v / 1.2) ** SHOT_BEND, SHOT_SPAN[0] + SHOT_HOT * drive.heat, SHOT_SPAN[1]), lvl);
    const rushing = gait.gait === 'rush';
    let want;
    if (gait.name === 'off') {
      want = speedAt(P, drive.heat, kind) * shotK
        * (1 + (DRIVE_SURGE * tempo.surge + DRIVE_RACE * cur.charge) * lvl + DRIVE_DOLLY * dolly);
      run.asked = want;
    } else {
      // the glide and the cruise, a breath under it after a rush; a build's ramp up to the rush, and the rush itself
      want = gaitAt(P, drive.heat, drive.beat, kind) * lerp(1, clamp((cur.v / 1.2) ** SHOT_BEND, CRUISE_SPAN[0], CRUISE_SPAN[1]), lvl)
        * (1 - BREATH * run.breath) * (1 + CRUISE_SURGE * tempo.surge * lvl * drive.beat + DRIVE_DOLLY * dolly);
      want = Math.min(want, CRUISE_MOST * top);
      if (rushing) want = Math.max(want, gait.why === 'build' ? lerp(want, RAMP_TOP * top, smooth3(gait.ramp)) : top);
      run.asked = rushing ? want / ((TOPS[kind] ?? 1) * (top / topOf(P, kind))) : want;
    }
    run.asked *= half;
    run.hold = null;
    if (rushing && top < 0.98 * P.top) run.hold = top < 0.98 * topOf(P, kind) ? 'land budget' : 'scene';
    // the bends ahead: the sharpest of the next second's, at which the view turns no faster than the setting lets it
    const line = terrain.flightX ?? terrain.riverX;
    const z = -fl.s;
    let bend = 0;
    for (let i = 0; i < 3; i++) {
      const zz = z - i * fl.v * 0.45;
      bend = Math.max(bend, Math.abs(line(zz - 30) - 2 * line(zz - 15) + line(zz)) / 225);
    }
    run.bend = bend;
    want = Math.min(want, top);
    const turnMost = bendLimit(P, bend);
    if (turnMost < 0.98 * want) run.hold = 'bend';
    want = Math.min(want, turnMost);
    // the frame's move holds under what the land cache draws in a frame, along the line's own slant (nothing where no land is drawn)
    const slant = (line(z - 4) - line(z)) / 4;
    const most = LANDLESS.includes(kind) ? Infinity : (FRAME_SHARE * moveLimit(rings, frameS)) / (Math.max(frameS, 1e-4) * Math.sqrt(1 + slant * slant) * half);
    if (most < 0.98 * want) run.hold = 'frame rate';
    want = Math.min(want, Math.max(most, LOW));
    // a shot turned to the side or back holds it too, and for a moment after it came home (a drag's turn does not)
    const turned = clamp((TURNED_COS - Math.cos((sw.turn * Math.PI) / 180)) / TURNED_COS);
    run.turned = turned > run.turned ? turned : run.turned + (turned - run.turned) * ease(dt, TURNED_HOME);
    want *= 1 - TURNED * run.turned;
    if (run.turned > 0.1) run.hold = 'shot';
    // a journey between two worlds is flown at its own pace, and the speed comes back gently after it
    const journeying = !!input.vj?.journey?.kind;
    if (journeying && want > JOURNEY_V / half) {
      want = JOURNEY_V / half;
      run.hold = 'journey';
    }
    const vt = want * half;
    if (vt > fl.v) {
      const rise = (vt - fl.v) * ease(dt, fl.v < FRAME_SOON * most * half ? P.up : FRAME_RISE);
      fl.v += run.after ? Math.min(rise, JOURNEY_RISE * (rushing ? 2 : 1) * dt) : rise;
      if (vt - fl.v < 2) run.after = false;
    } else fl.v += (vt - fl.v) * ease(dt, fl.v > most * half ? 6 : journeying ? JOURNEY_FALL : run.turned > 0.2 ? TURNED_FALL : P.down);
    if (journeying) run.after = true;
    fl.s += Math.min(fl.v * (1 + (calm ? 0 : P.push * drive.push * (1 - acro.still))), Math.max(most * half, fl.v)) * sdt;
    // (a kind of world with a lower top shows its own top as much as the ground does)
    const own = TOPS[kind] ?? 1;
    const share = clamp((fl.v / half - SHOW_FROM * own) / ((P.top - SHOW_FROM) * own));
    run.share += (share - run.share) * ease(dt, 4);
    return want * half;
  }

  /** How much higher a rush over a crest flies now (units): up over the first bars, then down to its shot's own height. */
  function crestOf() {
    if (!run.P || gait.gait !== 'rush' || run.how !== 'crest') return 0;
    const [up, down] = CREST_BARS;
    return CREST * (run.age < up ? smooth3(run.age / up) : 1 - smooth3(clamp((run.age - up) / (down - up))));
  }

  /** The flight's height toward `to` as a damped spring: it leaves and arrives without a jerk, soon enough for the ground a fast flight sees ahead. */
  function climbStep(dt, to) {
    const fl = flight;
    const w = to > fl.cy ? CLIMB_UP * (1 + CLIMB_RUSH * run.share) : CLIMB_DOWN;
    // (the exact step of a critically damped spring, so the path is the same at any frame rate)
    const d = fl.cy - to;
    const c = run.vy + w * d;
    const e = Math.exp(-w * dt);
    fl.cy = to + (d + c * dt) * e;
    run.vy = (run.vy - w * c * dt) * e;
  }

  /** The height to clear over the ground at (`x`, `z`) beside the flight's line: `over` above it, and above the forest's crowns
   * the further out (`beside`, 0 to 1) the shot stands. 0 over water. */
  function overSide(terrain, x, z, over, beside) {
    const hh = terrain.height(x, z);
    return hh > 0.25 ? hh + over + CROWNS * beside * smooth3(clamp(3 * (terrain.blendAt?.(z)?.c[3] ?? 0))) : 0;
  }

  function flightStep(dt, sdt, calm, input) {
    const {
      features: f = {}, director: d = null, aspect = 1.6, mouse = { x: 0, y: 0 }, terrain = FLAT, motion = 'full',
    } = input;
    const lvl = force?.shot === 'plain' ? 0 : SHOT_LEVEL[input.motion ?? 'full'] ?? 1;
    const flightX = terrain.flightX ?? terrain.riverX;
    const flightY = terrain.flightY ?? NO_LIFT;
    // (Still holds the plain factor: nothing of the music's drive moves them)
    const P = level > 0 && motion !== 'still' ? PACES[paceName] : null;
    run.P = P;
    gaitStep(dt, input);
    acroStep(dt, input, lvl);
    slowStep(dt, input);
    glanceStep(dt, lvl);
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
    let speed = Math.min(
      base * gain * (part === 'drop' ? 1 + SURGE * tempo.surge * lvl : 1) * (1 + DOLLY_SPEED * dolly),
      speedCap(input.budget?.rings),
      Math.max(moveLimit(input.budget?.rings) / perFrame, SPEED_MIN),
    );
    if (P) speed = driveStep(P, dt, sdt, calm, lvl, dolly, input) / ((5 + 11 * loud) * (calm ? 0.5 : 1));
    pace.base = base;
    pace.gain = gain;
    pace.speed = speed;
    pace.dolly = dolly;
    const vt = (5 + 11 * loud) * speed * (calm ? 0.5 : 1);
    if (!P) {
      fl.v += (vt - fl.v) * ease(dt, 0.6);
      fl.s += fl.v * sdt;
      run.share = 0;
    }
    cam.v = P ? fl.v : 0;
    const z = -fl.s;
    const pr = calm ? 0.4 : 1;
    fl.mx += (mouse.x * pr - fl.mx) * ease(dt, 2.5);
    fl.my += (mouse.y * pr - fl.my) * ease(dt, 2.5);
    // in a tube the height is the tube's own (it follows the camera), so a shot's altitude only matters on leaving it
    const tube = terrain.tube ?? null;
    const altT = tube ? TUBE_ALT : lerp(fly.alt, cur.alt, lvl) * (P ? 1 - P.sink * run.share * (1 - clamp(Math.abs(cur.side * lvl) / BESIDE)) : 1);
    fl.alt += (Math.min((altT + crestOf()) * distF * (1 + 0.25 * Math.sin(fl.t * 0.07)), terrain.altMax ?? ALT_MAX) - fl.alt) * ease(sdt, 0.35 + 0.5 * run.share);
    const sway = Math.sin(fl.t * 0.11) * 0.5;
    const rx = flightX(z);
    const cx = rx + sway + fl.mx * 3 * distF;
    // clearance: a look-ahead along the flight line and both sides; land wants 3.4 above it,
    // water 2.7
    const g0 = Math.max(terrain.height(cx, z), 0);
    // (the damped climb of a fast flight trails a steep rise by a little: it aims half a unit higher over land;
    // a tube's height is its own axis, so there it climbs as the plain flight does)
    const over = P && !tube ? 3.9 : 3.4;
    // a fast shot beside its line flies over what stands there, the forest's crowns too
    // (a look aside swings the camera out round what lies ahead)
    const side = P && !tube ? (cur.side + acro.side + SWING_PIVOT * Math.sin((run.out * Math.PI) / 180)) * lvl : 0; // acro, out
    const beside = clamp(Math.abs(side) / BESIDE);
    let gm = 0;
    // at speed the look-ahead reaches as far as the next second and a quarter of flight
    const reach = P ? fl.v * (calm ? 0.5 : 1) * LEAD_S : 0;
    const near = AHEAD.length;
    const last = AHEAD[near - 1];
    const fall = Math.min(0.05, EASE_IN / Math.max(fl.v, 1));
    for (let i = 0, n = near + (reach > last ? FAR_SAMPLES : 0); i < n; i++) {
      const k = i < near ? AHEAD[i] : last + ((reach - last) * (i - near + 1)) / FAR_SAMPLES;
      const less = k * (i < near ? 0.05 : fall);
      const zz = z - k;
      const xx = flightX(zz) + sway + fl.mx * 3 * distF;
      for (const o of ABREAST) {
        const hh = terrain.height(xx + o, zz);
        gm = Math.max(gm, (hh > 0.25 ? hh + over : 2.7) - less);
      }
      if (beside > 0.2) gm = Math.max(gm, overSide(terrain, xx + side, zz, over, beside) - acro.lift * lvl - less);
    }
    const cyT = Math.max(fl.alt + fl.my * 1.5, gm) + flightY(z);
    // the first step starts clear of the ground ahead (the flight starts at rest, low)
    if (fl.t <= sdt && cyT > fl.cy) { fl.cy = cyT; run.vy = 0; }
    const floor = Math.max(g0 + 2.4, 2.2);
    // the climb keeps up with the flight: the faster it goes, the sooner it rises to the ground ahead
    if (P && !tube) climbStep(dt, cyT);
    else fl.cy += (cyT - fl.cy) * ease(dt, cyT > fl.cy ? 2.4 * Math.max(1, speed / CLIMB_SPEED) : 1.1);
    if (fl.cy < floor) { fl.cy += (floor - fl.cy) * ease(dt, 9); run.vy = Math.max(run.vy, 0); }
    fl.cy = Math.max(fl.cy, g0 + 1.3);
    if (tube) run.vy = 0;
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
    // the look is measured from the ground the line runs over (eased: a cliff is not a jerk of the view)
    const liftT = (terrain.groundY ?? NO_LIFT)(lz);
    fl.lift = fl.t <= sdt ? liftT : fl.lift + (liftT - fl.lift) * ease(dt, 0.8);
    cam.lookY = fl.lift + (fl.cy - fl.lift) * 0.45 + 0.6 + fl.my * 2.5 + bob * 0.5 + gr * 0.12 * (g?.kick ?? 0);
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
    roam.swoop += sdt;
    if (tb) {
      roam.t += sdt;
      roam.phase += sdt * (0.1 + 0.1 * loud);
      const th = roam.phase + roam.p3;
      const rho = 0.5 + 0.28 * Math.sin(roam.t * 0.07 + roam.p1);
      const psi = roam.n * 2.39996 + roam.p2;
      const sw2s = roam.swoop < SWOOP_S ? SWOOP * Math.sin((Math.PI * roam.swoop) / SWOOP_S) ** 2 : 0;
      const rxm = tb.a * ROAM_X;
      const rym = tb.b * ROAM_Y;
      roam.rx = clamp(rxm * (rho * Math.cos(th) + 0.22 * Math.sin(roam.t * 0.23 + roam.p2) + sw2s * Math.cos(psi)),
        -(tb.holdX - 1), tb.holdX - 1);
      roam.ry = clamp(rym * (rho * Math.sin(th) + 0.18 * Math.sin(roam.t * 0.17 + roam.p2 * 1.7) + sw2s * Math.sin(psi)),
        -0.55 * tb.b, 0.6 * tb.b);
      // only the lift outlives the tube: the roam's offsets across go with it (the ground is not a tube's room)
      const gain = tube ? roam.k * lvl * (P ? TUBE_ROOM : 1) : 0;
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
    // at speed it leans into the bend as far as the turn pushes, less while the shot holds a tilt of its own
    run.lean += ((gait.gait === 'rush' && lvl >= 1 && level >= 1 ? 1 : 0) - run.lean) * ease(dt, LEAN_IN);
    const lean = P ? clamp((-(kc / 225) * fl.v * fl.v) / BANK_PULL, -P.bank, P.bank) * (1 + RUSH_LEAN * run.lean) * (1 - 0.5 * clamp(Math.abs(cur.roll) / 0.4)) * lvl : 0;
    fl.roll += (clamp(-kc * 0.02, -0.16, 0.16) + lean - fl.mx * 0.04 * pr - fl.roll) * ease(dt, 1.2 + 1.8 * run.share);
    // (a figure has the horizon to itself: the other tilts go quiet for it, so it starts and ends level)
    const own = (1 - acro.still) * (1 - slow.still);
    cam.roll = (fl.roll + gr * 0.016 * Math.sin((2 * Math.PI * beat) / 8 + 1)
      + (cur.roll + cur.hr + kick.roll) * lvl) * own + (acro.roll + slow.roll) * lvl;
    if (lvl < 1) cam.roll = calmTilt(cam.roll);
    // the eased field of view; the cut's punch and the peak's shake ride on it after the easing
    // the lens band by song part: the shot's own lens toward its wide (a drop) or telephoto (a break) number, by the
    // Motion level's share
    const sh0 = shot.sh;
    const fb = lerp(fly.fov, cur.fov, lvl);
    const lensT = fb + ((sh0.wide - fb) * lens.wide + (sh0.tele - fb) * lens.tele + RACE_FOV * cur.charge) * lvl
      + (P ? P.fov * run.share * lvl : 0);
    // (a peak at speed streaks the picture out of the vanishing point for its surge, as a race's charge does; the live VJ's alone)
    const vjOn = input.vj != null && input.vj.part != null && !calm;
    u.race = Math.max(cur.charge, P && vjOn ? RUSH_BLUR * tempo.surge * smooth3(clamp((run.share - 0.5) / 0.5)) : 0) * lvl;
    fovE += (lensT * (tall ? 1.25 : 1) * (1 - DOLLY_FOV * dolly) - fovE) * ease(dt, part === 'drop' ? RELEASE_RATE : 0.8);
    // the kick's punch: the lens opens and settles (Calm half, Still none)
    const pop = punch.age < 4 * PUNCH_S ? punch.deg * Math.exp((-4 * punch.age) / PUNCH_S) * level : 0;
    cam.fov = softTop(fovE + (kick.fov * lvl + 5 * shakeA + lens.breath + pop) * own * (tall ? 1.25 : 1));
    cam.aspect = aspect;
    cam.dist = distF;
    cam.anchorY = cam.y - roamY + (tb ? roam.k * tb.below * tb.b : 0);
    cam.anchorZ = cam.z;
    // (a figure that climbs takes the view along; the centre piece stays where it floats)
    const up = Math.min(acro.lift, Math.max((terrain.altMax ?? ALT_MAX) - fl.alt, 0)) * lvl;
    cam.y += up;
    cam.lookY += up;
    swingStep(dt, input.swing, input.motion ?? 'full', terrain, lvl);
    // the whip's turn, about the place the camera has
    if (kick.pan !== 0) {
      const pan = (kick.pan * lvl * Math.PI) / 180;
      const dx = cam.lookX - cam.x;
      const dz = cam.lookZ - cam.z;
      cam.lookX = cam.x + dx * Math.cos(pan) + dz * Math.sin(pan);
      cam.lookZ = cam.z + dz * Math.cos(pan) - dx * Math.sin(pan);
    }
    // a figure's own look up or down, about the place the camera has
    if (acro.pitch !== 0 || run.up > 1e-4) {
      const ahead = Math.hypot(cam.lookX - cam.x, cam.lookZ - cam.z);
      const tilt = Math.atan2(cam.lookY - cam.y, ahead);
      const by = (acro.pitch + run.up * (terrain.tube ? 0 : 1)) * lvl;
      const to = clamp(tilt + (by < 0 ? figureDown(tilt + by) - figureDown(tilt) : by), Math.min(tilt, LOOK_RANGE[0]), Math.max(tilt, LOOK_RANGE[1]));
      cam.lookY = cam.y + Math.tan(to) * ahead;
    }
    // the vertigo: the lens opens (or closes) as the camera moves in (or out) so the subject keeps its size
    if (sw.vEff !== 0) {
      const ratio = sw.vDist / Math.max(sw.vDist - sw.vEff, 0.35 * sw.vDist);
      cam.fov = softTop(2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * ratio) * (180 / Math.PI));
    }
    if (shakeA > 1e-3) {
      const v = flicker('shake');
      cam.roll += (v - 0.5) * 0.06 * shakeA * own;
      cam.lookY += (((v * 7.31) % 1) - 0.5) * 0.9 * shakeA * own;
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
    if (sw.terrain.blocked?.(at[0], at[1], at[2])) return false;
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
    const aside = run.out * (terrain.tube ? 0 : 1) + cur.hy * (1 - acro.still);
    sw.syaw = (cur.yaw + aside) * lvl;
    sw.turn = (cur.turn + aside) * lvl;
    sw.spitch = (cur.pitch + cur.hp * (1 - acro.still)) * lvl;
    sw.side = (cur.side + acro.side) * lvl;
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
    // the view's tilt down is the flight's own plus the raise: kept under 85 degrees (half a degree sooner on a fast flight, whose ground
    // moves the look a little more in a step)
    const room = (run.P ? 84.5 : 85) - (Math.atan2(-dy, flat) * 180) / Math.PI;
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
    // a look back whose place the land takes, or a tunnel that arrives, goes home at once, from the whip's middle on,
    // behind the blur; one that finds no place is a whip
    if (kick.kind === 'reverse' && kick.yaw !== 0 && (terrain.tube || !fits(1, shotOk))) {
      if (kick.age <= dt) kick.kind = 'whip';
      else kick.home = kick.age - WHIP_HALF_S;
      whipTurn(kick.age - (kick.home ?? 0));
      sw.iyaw -= kick.yaw * lvl;
      kick.yaw = 0;
    }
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
    // an orbit of the music's flight looks down, at its highest, as far as it takes to keep the centre piece over the picture's lower edge
    if (run.P) {
      sw.low += ((shot.sh?.name === 'orbit' ? lvl : 0) - sw.low) * ease(dt, ORBIT_HOLD);
      const ahead = Math.hypot(cam.lookX - cam.x, cam.lookZ - cam.z);
      const tilt = Math.atan2(cam.y - cam.lookY, ahead);
      const foot = Math.max(terrain.height(sw.hx, sw.hz), 0);
      const least = Math.atan2(cam.y - foot, Math.hypot(sw.hx - cam.x, sw.hz - cam.z)) - (ORBIT_LOW * cam.fov * Math.PI) / 360;
      if (least > tilt) cam.lookY = cam.y - Math.tan(tilt + (least - tilt) * sw.low) * ahead;
    }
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
    /** Take the flight to `z` on its line: it waits there while another camera has the picture. */
    carry(z) { flight.s = -z; },
    /** The shot in force (for the checks and the readout), or null before the first step. */
    shotName() { return shot.sh?.name ?? null; },
    /** The shots begun so far (a count that only goes up), for the checks. */
    shotCount() { return shot.n; },
    /** The speed factor's parts at the last step `{ base, gain, speed }` and the build's dolly share `dolly`, for the checks. */
    pace() { return pace; },
    /** The flight's speed now, units a second (the camera's own drift off the line by a shot is not in it), for the checks. */
    flightV() { return flight.v; },
    /** The drive: the setting's name, its heat (0 to 1), the kick's shove, the share of the way to the top and the bend ahead, for the checks and the readout. */
    fly() {
      return {
        name: run.P ? paceName : 'now', heat: drive.heat, push: drive.push, share: run.share, bend: run.bend,
        rush: run.P ? gait.name : 'off', gait: run.P ? gait.gait : null, left: gait.left, length: gait.length, why: gait.why, how: gait.gait === 'rush' ? run.how : null,
        since: gait.since, beat: drive.beat, asked: run.asked, hold: run.hold,
        turn: acro.name, turnLeft: acro.left, turnBars: acro.bars, turnNext: acro.planned, turnWord: force?.turn ?? null,
        roll: slow.name, rollLeft: slow.left, rollBars: slow.bars,
      };
    },
    /** The gait (flight-gait.js) as it stands: `gait`, `left`, `opened`, `count`. */
    gait() { return gait; },
    /** The camera's figure (flight-acro.js) as it stands: `name`, `left`, `roll`, `planned`, `still`. */
    acro() { return acro; },
    /** The slow roll (flight-roll.js) as it stands: `name`, `roll`, `dir`, `left`, `homing`. */
    slow() { return slow; },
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
      gate.cross = CROSS_S;
      lens.vAge = -1;
      lens.vq = 0;
      kick.kind = null;
      tempo.beats = 0;
      run.after = false;
      gate.arm = null;
      gate.t = 0;
      gate.last = -1e9;
      gate.log.length = 0;
      for (const cell of Object.values(cells)) cell.n = NaN;
    },
  };
}
