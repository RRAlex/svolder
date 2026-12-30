/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The endless zoom (`V.warp.kind` 'zoom', its state in `V.zoom`): while the music builds, the scene holds a copy of itself in a
// thick glass drop, and that copy another; the view falls in, faster and turning, a lunge a beat. The drop changes the world
// with no cut: a deep copy becomes the new scene and is thrown out over the screen. The conductor (vj/conductor.js) begins it
// and ends it, tsl/zoom.js draws it. Pure: no DOM, no clock, no randomness.
//
// The fall is one number, `phase`, in falls: the copy number `floor(phase) + 1` is the next to fill the screen, and does at the
// next whole number. Below 0 the first drop comes in from the vanishing point as a bead. The way it ends is a stage:
//
//   fall    the build runs; the speed follows the tension and the time spent
//   throw   the drop: the world has changed, the new scene (copy `last`) comes out by the next bar line and rings past its size once
//           (a drop so early that the scene is not old enough to change throws the scene itself)
//   land    a build that never dropped: the same change, eased out over `landBeats`, no ring
//   close   no change of world (a breakdown, silence, a pause, Calm, a track's fade): the nearest whole copy, the glass thins away
//
//   ZOOM                        every number, with its reason
//   restZoom(Z)                 `Z` (`V.zoom`) at rest, in place
//   beginZoom(Z, { seed, side }) the first drop appears; `side` which way it turns (1 the picture to the left, -1 to the right, 0 the seed's own)
//   stepZoom(Z, dt, input)      one step: `{ bpm, beat, tension, kick, hush }` (`hush`: the music holds its breath, so does the fall);
//                               true once the last stage is over
//   leaveZoom(Z, stage, fresh, beats)  begin 'throw', 'land' or 'close'; `fresh`: the world changes with it; `beats` how long it takes
//   throwNow(beat)              the beats to the next bar line when a throw may begin at `beat`, else 0: it waits a little
//   throwSoon(beat)             the beats to the next beat line but no less than `throwLeast`: the throw of a drop heard on its hit
//   zoomSuits(here, next)       whether two worlds (`{ kind, colours }`) make a pair: another kind, other colours, not a plain one
//   zoomPose(Z, out)            what is drawn: `{ first, base: { log, angle }, levels: [{ on, scale, angle, reach, glass, fresh, away }],
//                               speed }`, `log` the natural log of the scale of the scene behind the drops, `fresh` whether a copy shows
//                               the new scene
//   zoomStill(t, out)           the state `t` seconds into a made-up run at 120 a minute, for a still
import { hashStr, mulberry } from '../rng.js';
import { clamp, lerp, mod, near as nearTo, sst as smooth } from '../num.js';

export const ZOOM = Object.freeze({
  /** Of the builds that end in a change of scene, the share that falls: rare enough to stay an event. */
  share: 1 / 4,
  /** A copy's size in its parent: smaller and the way between two copies is empty, larger and the nest reads as rings. */
  scale: 0.4,
  /** Where the fall begins (a bead of 2.5 % of the picture) and the beats the first drop takes to arrive. */
  from: -3, openBeats: 4,
  /** Falls a beat at no tension and at full, and the beats after which the time alone counts as full tension. */
  rate: Object.freeze([0.1, 0.65]), rampBeats: 40,
  /** How much of a beat's way lies at its start (the lunge): the decay a beat. */
  lunge: 2,
  /** A copy's turn in its parent (radians) and the twist toward the middle, at no tension and at full. */
  turn: Object.freeze([0.14, 0.44]), swirl: Object.freeze([0, 0.2]),
  /** The least falls between the picture and the copy that becomes the new scene: it changes while small (28 % at most). */
  wait: 1.4,
  /** The throw: the least and the most beats it takes (it begins where the next bar line is that far off, so the new scene fills the
   * screen on the one), its beats in a still, its speed at the end over its mean speed, and the ring past the new scene's size (beats). */
  throwIn: Object.freeze([0.8, 2.6]), throwLeast: 0.6, throwBeats: 1.6, throwEnd: 1.6, ringBeats: 0.28, settleBeats: 1.8,
  /** The landing (two bars, so it ends on a bar line) and the closing, in beats. */
  landBeats: 8, closeBeats: 3,
  /** The way back to the scene is shorter than the way on while the fall is under this share of a copy. */
  backUnder: 0.35,
  /** A drop is often a breath of silence after the build: the fall hangs this long (seconds) before it gives up. */
  hushS: 1.3,
  /** How far the scene behind a drop still comes nearer once the drop has passed it: the constant of its slowing, falls. */
  ease: 0.35,
  /** The drop in its picture: its half size as a share, wide open as it fills the screen (its rim leaves over the corners). */
  reach: Object.freeze([0.94, 1.75]), openFrom: 0.5,
  /** The bars a debug word's fall lasts in any music. */
  forcedBars: 6,
  /** The build's tension its world and pass are made at, and the one it begins at: the last half of a build, some 5 to 8 bars; a
   * whole build of it would tire. */
  prepareAt: 0.15, startAt: 0.3,
  /** The bars of a scene before a fall may begin (it is seen as itself first), the last it may begin on, and the last it may run to:
   * the change comes by the scene's most. */
  firstBar: 4, lastStart: 18, lastBar: 22,
  /** The most seconds of a way out one frame takes: a picture that stood while the new world was built goes on from where it stood. */
  frameS: 0.1,
  /** The light at the heart of the fall, as it opens and at full tension. */
  heat: Object.freeze([0.35, 1]),
});

/** The worlds that are too plain to be the end of a fall: the sea, and the mirror, nearly empty in its first seconds. */
export const PLAIN = Object.freeze(['underwater', 'mirror']);

/** The copies the pass draws in front of the scene, at most. */
export const LEVELS = 4;
/** The log of the way between two copies. */
export const STEP = -Math.log(ZOOM.scale);
/** No copy is the last. */
const NONE = 1e6;

export function restZoom(Z) {
  Z.stage = null;
  Z.coming = false;
  Z.nextSeed = 0;
  Z.nextKind = '';
  Z.seed = 0;
  Z.beats = 0;
  Z.stageBeats = 0;
  Z.phase = ZOOM.from;
  Z.speed = 0;
  Z.push = 0;
  Z.turn = 0;
  Z.side = 1;
  Z.swirl = 0;
  Z.last = NONE;
  Z.fresh = false;
  Z.rest = 1;
  Z.over = 0;
  Z.kick = 0;
  Z.light = 0;
  Z.quiet = 0;
  Z.heat = 0;
  Z.fromPhase = 0;
  Z.fromSpeed = 0;
  Z.long = 0;
  return Z;
}

export function beginZoom(Z, { seed = 0, side = 0 } = {}) {
  restZoom(Z);
  Z.stage = 'fall';
  Z.seed = seed;
  Z.side = Math.sign(side) || (mulberry(hashStr(`zoom:${seed}`))() < 0.5 ? -1 : 1);
  Z.turn = ZOOM.turn[0] * Z.side;
  return Z;
}

/** The share of a beat's way done at `x` of it: most of it at its start. */
const lunged = (x) => (1 - Math.exp(-ZOOM.lunge * x)) / (1 - Math.exp(-ZOOM.lunge));

/** From `a` (leaving at the slope `va`) to `b` (arriving at `vb`), at `u` 0 to 1. */
function hermite(a, va, b, vb, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return a * (2 * u3 - 3 * u2 + 1) + va * (u3 - 2 * u2 + u) + b * (3 * u2 - 2 * u3) + vb * (u3 - u2);
}

const LONG = Object.freeze({ throw: ZOOM.throwBeats, land: ZOOM.landBeats, close: ZOOM.closeBeats });

export function throwNow(beat) {
  const left = 4 - mod(beat, 4);
  return left >= ZOOM.throwIn[0] && left <= ZOOM.throwIn[1] ? left : 0;
}

export function throwSoon(beat) {
  const left = 1 - mod(beat, 1);
  return left >= ZOOM.throwLeast ? left : left + 1;
}

export function leaveZoom(Z, stage, fresh = stage !== 'close', beats = LONG[stage]) {
  const p = Z.phase;
  const whole = Math.max(0, Math.floor(p));
  if (stage === 'close') Z.last = p < 0 || p - whole < ZOOM.backUnder ? whole : whole + 1;
  else {
    Z.last = Math.max(1, Math.ceil(p + ZOOM.wait));
    Z.fresh = fresh;
    Z.light = !fresh ? 0 : stage === 'throw' ? 1 : 0.35;
  }
  Z.stage = stage;
  Z.long = beats;
  Z.stageBeats = 0;
  Z.fromPhase = p;
  Z.fromSpeed = Z.push;
  return Z;
}

export function stepZoom(Z, dt, input) {
  const bps = Math.max(input.bpm || 120, 30) / 60;
  const beats = dt * bps;
  const was = Z.phase;
  const wasOver = Z.over;
  Z.beats += beats;
  Z.kick = Math.max(clamp(input.kick ?? 0), Z.kick * Math.exp(-dt * 5));
  Z.light *= Math.exp(-beats * 1.1);
  if (Z.stage === 'fall') {
    const pull = Math.max(clamp(input.tension ?? 0), clamp(Z.beats / ZOOM.rampBeats));
    // a breath held, not a stop: the fall hangs, then goes on from where it is
    Z.quiet += ((input.hush ? 1 : 0) - Z.quiet) * nearTo(dt, 7);
    const rate = lerp(ZOOM.rate[0], ZOOM.rate[1], pull ** 1.5) * (1 - Z.quiet);
    Z.push = rate;
    if (Z.phase < 0) {
      // the first drop comes in and hangs there; from then on the fall is the music's
      const x = clamp(Z.beats / ZOOM.openBeats);
      Z.phase = Math.min(0, ZOOM.from * (1 - x) ** 2);
      Z.push = (-2 * ZOOM.from * (1 - x)) / ZOOM.openBeats;
    } else {
      const to = mod(input.beat ?? Z.beats, 1);
      const from = to - beats;
      // (over a beat line the way is the end of one beat and the start of the next)
      Z.phase += rate * (from < 0 ? 1 - lunged(clamp(from + 1)) + lunged(to) : lunged(to) - lunged(from));
    }
    const k = nearTo(dt, 1.2);
    Z.turn += (lerp(ZOOM.turn[0], ZOOM.turn[1], pull) * Z.side - Z.turn) * k;
    Z.swirl += (lerp(ZOOM.swirl[0], ZOOM.swirl[1], pull ** 2) * Z.side - Z.swirl) * k;
    Z.heat += (lerp(ZOOM.heat[0], ZOOM.heat[1], pull) * clamp(Z.beats / ZOOM.openBeats) - Z.heat) * k;
  } else if (Z.stage) {
    Z.stageBeats += Math.min(dt, ZOOM.frameS) * bps;
    const long = Z.long;
    const way = Z.last - Z.fromPhase;
    const u = clamp(Z.stageBeats / long);
    // leave at the fall's own speed (a slope no steeper than keeps the way one way), arrive fast or at rest
    const leave = clamp(Z.fromSpeed * long, 0, 2.5 * Math.max(way, 0));
    const end = Z.stage === 'throw' ? ZOOM.throwEnd * way : 0;
    // (a drop that is only a bead goes back to nothing where it is: the scene behind it never moved)
    if (Z.stage !== 'close' || Z.fromPhase >= 0) Z.phase = u >= 1 ? Z.last : hermite(Z.fromPhase, leave, Z.last, end, u);
    Z.rest = 1 - smooth(0, Z.stage === 'throw' ? 0.35 : 0.8, u);
    Z.swirl *= Math.exp(-beats * (Z.stage === 'throw' ? 2.2 : 0.8));
    Z.heat *= Math.exp(-beats * (Z.stage === 'throw' ? 1.8 : 0.8));
    const after = Z.stageBeats - long;
    if (Z.stage === 'throw' && after > 0) {
      // past its own size at the speed it came with, and back
      const x = after / ZOOM.ringBeats;
      const speed = (STEP * end) / long;
      Z.over = ((speed * ZOOM.ringBeats) / Math.E) * x * Math.exp(1 - x) * (1 - smooth(0.4, 1, after / ZOOM.settleBeats));
    }
    if (after >= (Z.stage === 'throw' ? ZOOM.settleBeats : 0)) {
      Z.over = 0;
      Z.speed = 0;
      return true;
    }
  }
  if (dt > 0) Z.speed = (Z.phase - was + (Z.over - wasOver) / STEP) / dt;
  return false;
}

export function zoomSuits(here, next) {
  return next.kind !== here.kind && next.colours !== here.colours && !PLAIN.includes(next.kind);
}

/** How far the scene behind the first drop has come nearer (a log), `f` of a fall after it filled the screen: at first as
 * fast as it came, then slower and slower, as what is farther away does. The very first scene starts from rest. */
function behind(f, first) {
  const x = f / ZOOM.ease;
  return STEP * ZOOM.ease * (first ? 1 - Math.exp(-x * x) : 1 - Math.exp(-x));
}

const newPose = () => ({
  first: 0, speed: 0, fresh: false, dim: 0, base: { log: 0, angle: 0 },
  levels: Array.from({ length: LEVELS }, () => ({
    on: false, scale: 1, angle: 0, reach: ZOOM.reach[0], glass: 1, fresh: false, away: 1,
  })),
});

export function zoomPose(Z, out = newPose()) {
  const n = Math.max(0, Math.floor(Z.phase));
  const f = Z.phase - n;
  out.first = n;
  out.fresh = Z.fresh && n >= Z.last;
  out.speed = Z.speed;
  out.dim = smooth(0, 0.75, f);
  out.base.log = (f > 0 ? behind(f, n === 0) : 0) + Z.over;
  out.base.angle = (-Z.turn * out.base.log) / STEP;
  for (let j = 1; j <= LEVELS; j++) {
    const o = out.levels[j - 1];
    const away = j - f;
    const past = n + j > Z.last;
    const shrink = past ? Z.rest * Z.rest : 1;
    const near = j === 1 ? smooth(ZOOM.openFrom, 1, f) : 0;
    o.away = away;
    o.scale = Math.exp(-STEP * away) * shrink;
    o.on = Z.stage !== null && shrink > 1e-3;
    o.angle = Z.turn * away;
    o.reach = lerp(ZOOM.reach[0], ZOOM.reach[1], near);
    o.glass = 1 - smooth(0.82, 1, f) * (j === 1 ? 1 : 0);
    o.fresh = Z.fresh && n + j >= Z.last;
  }
  return out;
}

/** The made-up run of a still: a build of `STILL.build` beats, then the drop, then a rest. */
export const STILL = Object.freeze({ bpm: 120, build: 26, rest: 4 });

export function zoomStill(t, out) {
  const bps = STILL.bpm / 60;
  const length = (STILL.build + ZOOM.throwBeats + ZOOM.settleBeats + STILL.rest) / bps;
  const at = t % length;
  const dt = 1 / 60;
  const input = {
    bpm: STILL.bpm, beat: 0, tension: 0, kick: 0, hush: false,
  };
  beginZoom(out, { seed: 1 });
  for (let i = 1; i <= Math.floor(at / dt + 1e-6); i++) {
    const beat = i * dt * bps;
    input.beat = beat;
    input.tension = clamp(beat / STILL.build) ** 1.4;
    input.kick = Math.exp(-(beat % 1) * 6);
    if (out.stage === 'fall' && beat >= STILL.build) leaveZoom(out, 'throw');
    if (stepZoom(out, dt, input)) {
      restZoom(out);
      break;
    }
  }
  return out;
}
