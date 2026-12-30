/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the ribbon dances. The drum hits the page hears are steps: a kick pumps the band and sends light down it, the snare cracks it like
// a whip or cuts it into its strands, which the next kick joins again, the hats ruffle its hems. A build winds it up, the last breath
// rolls it tight, and the drop throws it open as a fan. Which form, which figure and which drawing of the spectrum come when, the
// music says; the seed only breaks ties. Pure: a function of what it was stepped with.
//
//   MUSIC                     the forms (ribbon-shape.js): the music that brings each and the parts of a song it is made for
//   FIGURES                   the dances by name: the music that brings each (`by`) and `go(d, g)`, which writes the goals `g`
//   LOOKS                     the ways the spectrum is drawn on the cloth, by name: the music, and its place in the shader's weights
//   createRibbonDance(seed)   the dance: what the shape reads, the lights on their way down the band, the form and its change
//   ribbonBar(d, music)       a bar begins: after a few of them another form, figure and look
//   ribbonDrop(d, music)      the drop hits: the band is thrown open as a fan, for two bars
//   ribbonStep(d, dt, music, amp, light)   `amp` how far it moves (1 at Full, 0 still), `light` whether hits flash
//   ribbonPose(d, seed)       a pose for a picture that does not move
//   heatOf(d, s)              the light of the hits at the place `s` (0 the head, 1 the tail)
// `music` is the score (proto/score.js), or null where there is none; `d.ask` `{ form, move, look }` holds what a debug word asks for.

import { hashStr, mulberry } from '../../rng.js';
import { choose, createDrums, createSwing, HAT, hearDrums, KICK, SNARE } from './music.js';
import { FORMS, TURNS, WHIPS } from './ribbon-shape.js';
import { clamp, ease, near as nearTo } from '../../num.js';

const PI = Math.PI;

export const MUSIC = Object.freeze({
  snake: { by: { tune: 0.7, hum: 0.5, dense: 0.25 }, parts: ['groove', 'quiet', 'break'] },
  coil: { by: { tempo: 0.75, bright: 0.6, dense: 0.6 }, parts: ['groove', 'build'] },
  loops: { by: { loud: 0.7, tempo: 0.55, bass: 0.6 }, parts: ['groove', 'drop'] },
  knot: { by: { minor: 0.8, tune: 0.6, dense: 0.35 }, parts: ['groove', 'break'] },
  bow: { by: { bright: 0.8, minor: 0.15, loud: 0.5 }, parts: ['groove', 'drop'] },
  rose: { by: { hum: 0.8, tune: 0.7, loud: 0.25 }, parts: ['quiet', 'break', 'build'] },
  cage: { by: { dense: 0.85, bright: 0.65, tempo: 0.6 }, parts: ['groove', 'drop'] },
  ring: { by: { bass: 0.8, hum: 0.65, loud: 0.6 }, parts: ['drop', 'groove'] },
  folds: { by: { bass: 0.7, dense: 0.5, tempo: 0.5 }, parts: ['groove', 'build'] },
  fan: { by: { loud: 0.85, bass: 0.6 }, parts: ['drop'] },
});
if (FORMS.some((name) => !MUSIC[name])) throw new Error('a form without its music');

export const LOOKS = Object.freeze({
  bars: { by: { loud: 0.65, bass: 0.65 } },
  river: { by: { dense: 0.75, tune: 0.6 } },
  thread: { by: { tune: 0.85, dense: 0.2 } },
  sequins: { by: { bright: 0.8, tempo: 0.7 } },
  hems: { by: { bass: 0.8, hum: 0.8 } },
  arrows: { by: { tempo: 0.8, loud: 0.8 } },
});
export const LOOK_NAMES = Object.freeze(Object.keys(LOOKS));

/** The numbers on springs: swings a second, and how soon they settle (1 is without a swing past). */
const SPRING = Object.freeze({
  amp: [2.3, 0.34], tight: [1.6, 0.8], split: [2.5, 0.42], open: [2.1, 0.36], yaw: [1.3, 0.5], pitch: [1.3, 0.5], roll: [1.7, 0.42], wide: [2.6, 0.4], lift: [1.5, 0.45], size: [1.7, 0.42],
  wring: [1.5, 0.4], ruffle: [3, 0.6], hems: [2, 0.7], fanLean: [1.8, 0.38], room: [2, 0.5], twirl: [1.4, 0.5],
});
const NUMBERS = Object.freeze(Object.keys(SPRING));
/** Bars a form is danced, by the part of the song; a drop's fan stands for two. */
export const BARS_OF = Object.freeze({ drop: 2, groove: 4, build: 4, break: 4, quiet: 4 });
/** The beats a change of form takes. */
const CHANGE = 2;
/** The seconds a whip, a light and a half turn take from the head to the tail. */
const WHIP_S = 0.42;
const LIGHT_S = 0.5;
const TURN_S = 0.8;
export const LIGHTS = 4;

export const FIGURES = Object.freeze({
  // waves run down it, a push from every kick
  run: { by: { tune: 0.7, hum: 0.6, bass: 0.5 }, step: 2.1, crack: 0.8 },
  // the snare cracks it like a whip
  whip: { by: { loud: 0.8, bass: 0.6, tempo: 0.45 }, step: 0.9, crack: 1.9 },
  // the snare cuts it into strands, the kick joins them
  part: { by: { dense: 0.65, bright: 0.65, loud: 0.6 }, step: 0.9, crack: 0.6, strands: 1.15 },
  // half a turn sent down it on every second beat, one side after the other shows
  turn: { by: { tempo: 0.5, bright: 0.65, dense: 0.4 }, step: 0.8, crack: 0.5, turns: true },
  // pressed together on the kick, thrown wide after it
  pump: { by: { bass: 0.85, tempo: 0.35 }, step: 0.7, crack: 0.7, pump: true },
  // the whole band swings from one side to the other
  sway: { by: { hum: 0.7, minor: 0.6, tempo: 0.3 }, step: 1.1, crack: 0.8, sway: true },
  // the whole band is turned on by every kick
  spin: { by: { tempo: 0.8, loud: 0.7 }, step: 0.9, crack: 0.9, spin: true },
});

export function createRibbonDance(seed = 0) {
  const random = mulberry(hashStr(`ribbon-dance:${seed}`));
  const d = {
    ...createDrums(), seed, ask: null, part: 'quiet',
    v: {}, goal: {}, level: new Float32Array(32), fanLean: 0, room: 1.7, twirl: 0,
    phi: random() * 6, phiTo: 0, over: 0, swirl: random() * 6, swirlTo: 0, spun: 0,
    whipAt: new Float32Array(WHIPS).fill(-1), whipBy: new Float32Array(WHIPS), whipX: new Float32Array(WHIPS), whipY: new Float32Array(WHIPS), whipNo: 0,
    turnAt: new Float32Array(TURNS).fill(-1), turnBy: new Float32Array(TURNS), turnNo: 0,
    lightAt: new Float32Array(LIGHTS).fill(-1), lightBy: new Float32Array(LIGHTS), lightNo: 0, crack: 0, flash: 0, spark: 0,
    floor: -4.7, near: 1, form: { a: 'snake', b: 'snake', k: 1 }, changeS: 1, figure: 'run', look: 'bars', lookWas: 'bars', lookAt: 1, past: [], pastFigures: [], pastLooks: [],
    turn: 0, left: 0, fan: 0, dark: 0, flow: random(), way: random() < 0.5 ? -1 : 1, begun: false,
  };
  for (const name of NUMBERS) { d[name] ??= 0; d.v[name] = 0; d.goal[name] = 0; }
  rest(d);
  for (const name of NUMBERS) d[name] = d.goal[name];
  d.phiTo = d.phi;
  d.swirlTo = d.swirl;
  return d;
}

function rest(d) {
  const g = d.goal;
  for (const name of NUMBERS) g[name] = 0;
  g.amp = 1; g.wide = 1; g.size = 1; g.room = 1.7;
}

const heard = { mood: null, part: 'quiet' };
/** One of `table` for the music, none of the last `keep` shown (`past`). */
function next(kind, d, table, past, keep, music, only) {
  heard.mood = music?.mood ?? null;
  heard.part = d.part;
  const name = choose(`ribbon-${kind}`, table, {
    seed: d.seed, turn: d.turn, heard, past, only, score: music,
  });
  past.push(name);
  if (past.length > keep) past.shift();
  return name;
}

/** Another form, by a change that runs from the head to the tail in `seconds`. */
function changeTo(d, form, seconds) {
  const f = d.form;
  if (form === f.b) return;
  // (back to the form it still leaves: the change turns round where it is)
  const back = form === f.a && f.k < 0.5;
  f.a = back || f.k >= 0.5 ? f.b : f.a;
  f.b = form;
  f.k = back ? 1 - f.k : 0;
  d.changeS = Math.max(0.05, seconds);
}

const free = (name) => name !== 'fan';
export function nextDance(d, music, form = null) {
  d.turn++;
  const picked = d.ask?.form ?? form ?? next('form', d, MUSIC, d.past, 3, music, free);
  changeTo(d, picked, d.begun ? CHANGE / d.bps : 0.05);
  d.begun = true;
  d.figure = d.ask?.move ?? next('figure', d, FIGURES, d.pastFigures, 2, music, null);
  const look = d.ask?.look ?? next('look', d, LOOKS, d.pastLooks, 2, music, null);
  if (look !== d.look) { d.lookWas = d.look; d.look = look; d.lookAt = 0; }
  d.left = BARS_OF[d.part] ?? 4;
}

export function ribbonBar(d, music) {
  if (d.fan > 0) { d.fan--; if (d.fan === 0) nextDance(d, music); return; }
  if (--d.left <= 0) nextDance(d, music);
}

export function ribbonDrop(d, music) {
  d.part = 'drop';
  d.turn++;
  d.fan = 3; // (the bar it falls in, and two more)
  changeTo(d, d.ask?.form ?? 'fan', 0.16);
  d.figure = d.ask?.move ?? next('figure', d, FIGURES, d.pastFigures, 2, music, null);
  // shut, then thrown open past its full width
  d.open = 0.04; d.v.open = 7;
  d.size = Math.min(d.size, 0.8); d.v.size = 5;
  d.flash = 1;
}

function whip(d, by, x, y) {
  const j = d.whipNo++ % WHIPS;
  d.whipAt[j] = -0.1; d.whipBy[j] = by; d.whipX[j] = x; d.whipY[j] = y;
}
function light(d, by) {
  const j = d.lightNo++ % LIGHTS;
  d.lightAt[j] = -0.08; d.lightBy[j] = by;
}
function halfTurn(d) {
  const j = d.turnNo++ % TURNS;
  if (d.turnAt[j] >= 0) d.over += PI * d.turnBy[j];
  d.turnAt[j] = 0; d.turnBy[j] = d.way;
}

/** Where the numbers are going: the part of the song, the figure, the build and the breath. */
function goals(d, music) {
  rest(d);
  const g = d.goal;
  const F = FIGURES[d.figure];
  const fan = d.form.b === 'fan';
  const since = d.kAge * d.bps; // beats since the kick
  const slow = d.beats * (PI / 8);
  g.open = 1; g.yaw = 0.3 * Math.sin(slow * 0.5 + 1); g.pitch = 0.12 * Math.sin(slow * 0.37);
  const side = d.k & 1 ? 1 : -1;
  if (d.part === 'quiet' || d.part === 'break') {
    // it floats: slow and wide, a little smaller
    g.size = d.part === 'quiet' ? 0.84 : 0.9; g.amp = 0.8 + 0.2 * Math.sin(slow); g.wring = 0.9 * Math.sin(slow * 0.5); g.lift = 0.35 * Math.sin(slow * 0.7); g.roll = 0.08 * Math.sin(slow * 0.5);
    return;
  }
  const drop = d.part === 'drop';
  if (drop) g.size = 1.14;
  // the kick presses it, and it springs back
  g.amp = since < 0.45 ? 0.72 : 1.08;
  g.wide = since < 0.35 ? 1.22 : 1;
  g.ruffle = 0.3 + (d.hAge < 0.12 ? 0.7 : 0);
  if (F.pump) { g.amp = d.k & 1 ? 0.42 : 1.35; g.wide = d.k & 1 ? 1.35 : 0.95; g.lift = d.k & 1 ? -0.4 : 0.35; }
  if (F.sway) { g.roll = 0.3 * side; g.yaw += 0.5 * side; g.lift = 0.3 * side; }
  if (F.spin) { g.yaw += 0.45 * side; g.roll = 0.22 * side; }
  if (F.strands || drop) g.split = d.parted ? (F.strands ?? 0.55) : 0;
  if (F.strands) g.twirl = d.parted ? 2.5 : 0;
  g.hems = d.look === 'hems' ? 0.9 : 0.12;
  if (fan) {
    // the fan beats: shut a little on the snare, wide open on the kick, leaning from side to side
    g.split = 0; g.open = d.parted ? 0.62 : 1; g.fanLean = 0.3 * side; g.yaw *= 0.5; g.pitch = 0; g.roll = 0; g.amp = since < 0.4 ? 1.1 : 0.95;
  }
  if (d.part === 'build') {
    // wound up tighter and tighter
    const b = clamp(music?.build ?? 0);
    g.tight = b; g.wring = 3.4 * b * d.way; g.size = 1 - 0.22 * b; g.split = 0; g.amp = 1 - 0.3 * b * (since < 0.4 ? 1 : 0);
  }
  if (d.wind > 0 && d.part !== 'build') g.amp *= 1 - 0.25 * d.wind;
}

/** Every number on its spring, about its rest when there is little of the dance. */
const swing = createSwing(SPRING, (name, d) => (name === 'amp' || name === 'wide' || name === 'size' ? 1 : name === 'room' ? 1.7 : name === 'open' ? d.goal.open : 0));

export function ribbonStep(d, dt, music, amp, lights) {
  if (!(dt > 0)) return 0;
  const bits = hearDrums(d, dt, music);
  const part = music?.part ?? 'quiet';
  if (part !== d.part) {
    d.part = part;
    if (d.fan === 0) nextDance(d, music);
  } else if (!d.begun) nextDance(d, music);
  const F = FIGURES[d.figure];
  const calm = d.part === 'quiet' || d.part === 'break';
  const breath = clamp(music?.breath ?? 0);
  if (bits & KICK) {
    d.phiTo += F.step * amp * (calm ? 0.5 : 1);
    if (lights) light(d, d.kAmp * (calm ? 0.5 : 1));
    if (!calm) { whip(d, 0.7 * d.kAmp * amp, 0, d.k & 1 ? 1 : -1); d.v.size += 0.9 * amp; }
    if (F.turns && !(d.k & 1)) halfTurn(d);
    if (F.spin) d.spun += (PI / 4) * amp;
  }
  if (bits & SNARE) {
    whip(d, (calm ? 0.5 : 1.35) * F.crack * d.sAmp * amp, 0.4 * (d.s & 1 ? 1 : -1), d.s & 1 ? 1.15 : -1);
    d.swirlTo += 1.2 * amp;
    if (F.turns) halfTurn(d);
    if (lights) d.flash = Math.max(d.flash, 0.45 * d.sAmp);
  }
  if (bits & HAT && lights) d.spark = Math.max(d.spark, 0.4 + 0.6 * d.hAmp);
  goals(d, music);
  if (breath > 0) { d.goal.size *= 1 - 0.38 * breath; d.goal.tight = Math.max(d.goal.tight, breath); d.goal.amp *= 1 - 0.3 * breath; }
  swing(d, dt, amp);
  d.dark = breath;
  // the waves run on by themselves, and faster into a build
  const rate = d.bps * (calm ? 0.45 : 0.8) * (1 + 1.2 * d.tight);
  d.phiTo += dt * rate * amp;
  d.phi += (d.phiTo - d.phi) * nearTo(dt, 7);
  d.swirlTo += dt * 0.5 * amp;
  d.swirl += (d.swirlTo - d.swirl) * nearTo(dt, 6);
  // (whole rounds mean nothing while the strands lie together, or all stand apart: they are not wound up over a song)
  const { a, b, k } = d.form;
  const whole = b === 'cage' && (a === 'cage' || k >= 1);
  if (whole || d.split < 0.03) {
    const round = whole ? 2 * PI : PI;
    const off = round * Math.round(d.swirl / round);
    d.swirl -= off; d.swirlTo -= off;
  }
  for (let j = 0; j < WHIPS; j++) if (d.whipAt[j] >= -0.2 && d.whipBy[j] > 0) { d.whipAt[j] += dt / WHIP_S; if (d.whipAt[j] > 1.3) { if (lights) d.crack = Math.max(d.crack, Math.min(1, d.whipBy[j] * 0.6)); d.whipAt[j] = -1; d.whipBy[j] = 0; } }
  for (let j = 0; j < TURNS; j++) if (d.turnAt[j] >= 0) { d.turnAt[j] += dt / TURN_S; if (d.turnAt[j] >= 1) { d.over += PI * d.turnBy[j]; d.turnAt[j] = -1; } }
  for (let j = 0; j < LIGHTS; j++) if (d.lightBy[j] > 0) { d.lightAt[j] += dt / LIGHT_S; if (d.lightAt[j] > 1.3) { d.lightAt[j] = -1; d.lightBy[j] = 0; } }
  d.crack *= Math.exp(-dt * 11); d.flash *= Math.exp(-dt * 9); d.spark *= Math.exp(-dt * 12);
  if (d.form.k < 1) d.form.k = Math.min(1, d.form.k + dt / d.changeS);
  d.lookAt = Math.min(1, d.lookAt + dt * 1.8);
  d.flow = (d.flow + dt * d.bps * 0.05 + (bits & KICK ? 0.045 * amp : 0)) % 1;
  return bits;
}

export function heatOf(d, s) {
  let h = 0;
  for (let j = 0; j < LIGHTS; j++) {
    if (d.lightBy[j] <= 0) continue;
    const q = (s - d.lightAt[j]) / 0.075;
    // (sharp in front, a glow behind it)
    h += d.lightBy[j] * (q > 0 ? Math.exp(-q * q) : Math.exp(q * 0.42));
  }
  return Math.min(1.2, h) + d.crack * ease(clamp((s - 0.72) / 0.28)) + d.flash * 0.5;
}

/** A still: the seed's form, a little turned, wrung and lit. */
export function ribbonPose(d, seed) {
  const random = mulberry(hashStr(`ribbon-still:${seed}`));
  d.turn = 0;
  d.form.a = d.form.b = d.ask?.form ?? choose('ribbon-form', MUSIC, { seed, turn: 0 });
  d.form.k = 1;
  d.look = d.lookWas = d.ask?.look ?? LOOK_NAMES[Math.floor(random() * LOOK_NAMES.length)];
  d.lookAt = 1;
  rest(d);
  Object.assign(d.goal, { open: 1, yaw: (random() - 0.5) * 0.7, pitch: (random() - 0.5) * 0.2, wring: (random() - 0.5) * 1.6, hems: 0.2 });
  for (const name of NUMBERS) { d[name] = d.goal[name]; d.v[name] = 0; }
  d.phi = d.phiTo = random() * 6;
  for (let i = 0; i < d.level.length; i++) d.level[i] = (0.3 + 0.45 * Math.abs(Math.sin(i * 0.7 + seed))) * (1 - 0.4 * (i / d.level.length));
}
