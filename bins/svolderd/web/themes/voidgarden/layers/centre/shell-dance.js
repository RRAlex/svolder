/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the sphere dances. Its shell is cut into plates (shell.js); a dance opens it, turns it and throws it off, and it is a whole
// globe again within the bar. The drum hits are its steps: the snare opens, the kick shuts (or the other figures below). A build
// loosens the plates and lets the light inside leak out between them, the last breath clenches it, the drop throws the whole shell off
// and catches it again. Which pose and which figure come when, the music says; the seed only breaks ties. With no beat it is a globe.
// Pure: a function of what it was stepped with.
//
//   MUSIC                    the poses by name: the music that brings each (`by`), the parts of a song it is made for, how
//                            large it is drawn when it is open (`wide`), and `turns` for the two that turn plates over instead of opening
//   FIGURES                  what the hits do, by name: the music that brings each, `open(d)` the goal from 0 (shut) to 1, `flip(d, bits, beat)`
//                            whether the plates turn over now, and the beats that takes
//   createShellDance(seed)   the dance: `open`, `fling`, `flip`, `inside`, `spin`, `gap`, `shake`, `size`, `core`, `dark`, `pose`, `figure`,
//                            `shut` while it is a whole globe (the pose may be aimed anew)
//   shellBar(d, music)       a bar begins: after a few of them another pose and figure
//   shellDrop(d, music)      the drop hits: the shell flies off and is caught
//   reachOf(d, more)         how far from the middle its plates are now, in the shut globe's radii (`more`: thrown off by that much at least)
//   shellStep(d, dt, music, amp, lights)   `amp` how far it moves (1 at Full, 0 still), `lights` whether hits flash
//   shellRest(d)             shut, whole and still
// `music` is the score (proto/score.js), or null where there is none; `d.ask` `{ form, move }` holds what a debug word asks for.

import { hashStr, mulberry } from '../../rng.js';
import { choose, createDrums, createSwing, hearDrums, KICK, SNARE } from './music.js';
import { clamp, mod, near } from '../../num.js';

const PI = Math.PI;
const TAU = PI * 2;

export const MUSIC = Object.freeze({
  // like a flower
  bloom: { by: { tune: 0.75, bright: 0.65, hum: 0.4 }, parts: ['groove', 'break'], wide: 1.02 },
  // the skin comes off in strips, from the top down
  peel: { by: { tune: 0.65, minor: 0.65, dense: 0.25 }, parts: ['groove', 'quiet'], wide: 1.15 },
  // hoops of a gyroscope round the light
  rings: { by: { tempo: 0.8, bright: 0.6, loud: 0.55 }, parts: ['groove', 'drop'], wide: 1.22 },
  // sliced, and the slices turn on each other
  slices: { by: { bass: 0.8, dense: 0.6, tempo: 0.45 }, parts: ['groove', 'drop'], wide: 1.25 },
  // eight pieces that go round the light and round themselves
  moons: { by: { loud: 0.85, bass: 0.65, hum: 0.35 }, parts: ['drop', 'groove'], wide: 1.15 },
  // through its own middle: the inside is the outside
  inside: { by: { minor: 0.8, hum: 0.75, bass: 0.45 }, parts: ['break', 'groove'], wide: 1.12, turns: true },
  // every plate turns over where it is, one row after the other
  shutters: { by: { dense: 0.8, bright: 0.7, tempo: 0.6 }, parts: ['groove', 'build'], wide: 1.12, turns: true },
});

const at = (d, n) => mod(d.beats, n);
export const FIGURES = Object.freeze({
  // the snare opens it, the kick shuts it
  clap: { by: { loud: 0.7, bass: 0.55, tempo: 0.4 }, open: (d) => (d.parted ? 1 : 0), flip: (d, bits) => bits & SNARE, beats: 0.9 },
  // open on the one, shut on the three
  door: { by: { bass: 0.8, tempo: 0.3, dense: 0.3 }, open: (d) => (at(d, 4) < 2.2 ? 1 : 0), flip: (d, bits, beat) => beat && !(beat & 1), beats: 1.5 },
  // wider with every beat, shut on the one
  stairs: { by: { dense: 0.65, bright: 0.6, tempo: 0.55 }, open: (d) => Math.floor(at(d, 4)) / 3, flip: (d, bits, beat) => beat > 0, beats: 0.85 },
  // every kick bursts it open, and it is shut before the next
  gulp: { by: { tempo: 0.85, loud: 0.75 }, open: (d) => (d.kAge * d.bps < 0.5 ? 0.95 : 0), flip: (d, bits) => bits & KICK, beats: 0.8 },
  // the snare throws the shell off, the kick catches it
  throw: { by: { loud: 0.85, bright: 0.55, bass: 0.65 }, open: () => 0.12, flip: (d, bits, beat) => beat && !(beat & 3), beats: 1.8, throws: true },
  // it opens all through the bar like a breath
  breathe: { by: { hum: 0.75, tune: 0.65, tempo: 0.25 }, open: (d) => 0.5 - 0.5 * Math.cos((at(d, 4) / 4) * TAU), flip: (d, bits, beat) => beat && !(beat & 3), beats: 3.4 },
});

/** The numbers on springs: swings a second, and how soon they settle (1 is without a swing past). */
const SPRING = Object.freeze({
  open: [1.9, 0.5], fling: [1.05, 0.62], size: [2, 0.45], gap: [4, 0.5], shake: [3, 0.9], core: [3, 0.8],
});
const NUMBERS = Object.freeze(Object.keys(SPRING));
/** Bars a pose is danced, by the part of the song. */
export const BARS_OF = Object.freeze({ drop: 2, groove: 4, build: 4, break: 4, quiet: 4 });
/** How far open the shell is still taken as shut: another pose can begin. */
const SHUT = 0.05;

export function createShellDance(seed = 0) {
  const random = mulberry(hashStr(`shell-dance:${seed}`));
  const d = {
    ...createDrums(), seed, ask: null, part: 'quiet', v: {}, goal: {}, open: 0, fling: 0, size: 1, gap: 0, shake: 0, core: 0,
    pose: 'bloom', want: 'bloom', figure: 'clap', past: [], pastFigures: [], turn: 0, left: 0, begun: false,
    // the turns made and asked for: plates over in place, plates through the middle, and the seconds one takes
    flip: 0, flipTo: 0, inside: 0, insideTo: 0, takes: 0.5,
    spin: 0, spinTo: 0, way: random() < 0.5 ? -1 : 1, beatNo: -1, dark: 0, flash: 0, shut: true,
  };
  for (const name of NUMBERS) { d.v[name] = 0; d.goal[name] = d[name]; }
  return d;
}

export function shellRest(d) {
  for (const name of NUMBERS) { d[name] = name === 'size' ? 1 : 0; d.v[name] = 0; }
  d.flip = d.flipTo = d.inside = d.insideTo = d.spin = d.spinTo = 0;
  d.dark = 0; d.flash = 0; d.shut = true; d.begun = false; d.left = 0; d.want = d.pose;
}

const heard = { mood: null, part: 'quiet' };
function next(kind, d, table, past, keep, music) {
  heard.mood = music?.mood ?? null;
  heard.part = d.part;
  const name = choose(`sphere-${kind}`, table, {
    seed: d.seed, turn: d.turn, heard, past, score: music,
  });
  past.push(name);
  if (past.length > keep) past.shift();
  return name;
}

export function nextDance(d, music) {
  d.turn++;
  d.want = d.ask?.form ?? next('pose', d, MUSIC, d.past, 3, music);
  d.figure = d.ask?.move ?? next('figure', d, FIGURES, d.pastFigures, 2, music);
  d.left = BARS_OF[d.part] ?? 4;
  d.begun = true;
}

export function shellBar(d, music) {
  if (--d.left <= 0) nextDance(d, music);
}

export function shellDrop(d, music) {
  d.part = 'drop';
  nextDance(d, music);
  d.v.fling = 13; d.v.size = 3; d.v.core = 16;
  d.open = 0; d.v.open = 0;
  d.pose = d.want;
  d.flash = 1;
}

function goals(d, music) {
  const g = d.goal;
  g.open = 0; g.fling = 0; g.size = 1; g.gap = 0; g.shake = 0; g.core = 0.25;
  if (!music || music.beat < 0.3) return;
  const P = MUSIC[d.pose];
  const F = FIGURES[d.figure];
  if (d.part === 'build') {
    // the plates come loose and tremble, and light leaks out between them
    const b = clamp(music.build);
    g.gap = 0.14 * b * (0.6 + 0.4 * Math.exp(-d.kAge * 9)); g.shake = b * b; g.size = 1 - 0.14 * b; g.core = 0.3 + 0.9 * b;
    return;
  }
  const calm = d.part === 'quiet' || d.part === 'break';
  const wide = calm ? 0.55 : d.part === 'drop' ? 1.12 : 1;
  if (d.want === d.pose && !P.turns) g.open = wide * (calm ? FIGURES.breathe : F).open(d);
  // open it is larger than the shut globe, and the more so in a drop; what turns its plates swells as they go over
  const going = P.turns ? Math.abs(Math.sin((d.flip + d.inside) * PI)) : clamp(d.open, 0, 1.2);
  g.size = (1 + (P.wide - 1) * going) * (d.part === 'drop' ? 1.2 : 1);
  g.core = 0.3 + 0.9 * clamp(Math.max(g.open, d.fling));
}

/** How far past the globe an open pose reaches, and the share of the smaller that counts when the shell is open and thrown off at once. */
const REACH = Object.freeze({
  bloom: [1.78, 0.5], peel: [1.8, 0.4], rings: [1, 0.85], slices: [1.08, 0.75], moons: [1.22, 0.9], inside: [0.1, 0.5], shutters: [0.3, 0.5],
});
const THROWN = 1.8;
export function reachOf(d, more = 0) {
  const [wide, both] = REACH[d.pose];
  const open = wide * Math.max(d.open, 0) ** 0.85;
  const thrown = THROWN * Math.max(d.fling, more, 0) ** 0.85;
  return d.size * (1 + Math.max(open, thrown) + both * Math.min(open, thrown));
}

/** `x` toward `to` in even steps of one turn in `seconds`. */
const walk = (x, to, dt, seconds) => (x < to ? Math.min(to, x + dt / seconds) : Math.max(to, x - dt / seconds));

/** Every number on its spring, about its rest when there is little of the dance. */
const swing = createSwing(SPRING, (name) => (name === 'size' ? 1 : 0));

export function shellStep(d, dt, music, amp, lights) {
  if (!(dt > 0)) return 0;
  const bits = hearDrums(d, dt, music);
  const part = music?.part ?? 'quiet';
  if (part !== d.part) { d.part = part; nextDance(d, music); } else if (!d.begun) nextDance(d, music);
  const beat = music ? Math.floor(music.pos) : -1;
  // (the beats are counted from 1 in a bar's turn: 4 is the one)
  const stepped = beat !== d.beatNo && d.beatNo >= 0 && music.beat > 0.3 ? 4 + mod(beat, 4) : 0;
  d.beatNo = beat;
  const F = FIGURES[d.figure];
  const P = MUSIC[d.pose];
  const calm = d.part === 'quiet' || d.part === 'break';
  if (P.turns && d.want === d.pose && d.part !== 'build' && music?.beat > 0.3) {
    const how = calm ? FIGURES.breathe : F;
    if (how.flip(d, bits, stepped)) {
      d.takes = how.beats / d.bps;
      if (d.pose === 'inside') d.insideTo += 1; else d.flipTo += 1;
    }
  }
  if (F.throws && bits & SNARE && !calm && d.part !== 'build') d.v.fling += 10.5 * d.sAmp * amp;
  if (bits & KICK) {
    // the kick catches what is out
    if (d.fling > 0.15 && d.part !== 'drop') d.v.fling -= 5 * amp;
    if (lights) d.flash = Math.max(d.flash, 0.3 * d.kAmp * (calm ? 0.5 : 1));
  }
  if (bits & SNARE && lights) d.flash = Math.max(d.flash, 0.5 * d.sAmp * (calm ? 0.5 : 1));
  // another pose waits until the shell is shut, every plate its right side out
  if (d.want !== d.pose) {
    if (d.insideTo % 2) d.insideTo += 1;
    if (d.flipTo % 2) d.flipTo += 1;
    if (Math.abs(d.open) < SHUT && Math.abs(d.v.open) < 1.5 && d.inside === d.insideTo && d.flip === d.flipTo) {
      d.pose = d.want; d.open = 0; d.v.open = 0;
      d.inside = d.insideTo = d.flip = d.flipTo = 0;
    }
  }
  // (two turns over are none: the count starts again)
  if (d.flip === d.flipTo && d.flip % 2 === 0) d.flip = d.flipTo = 0;
  if (d.inside === d.insideTo && d.inside % 2 === 0) d.inside = d.insideTo = 0;
  d.shut = d.open < 0.001 && d.fling < 0.001 && d.gap < 0.001 && d.flipTo === 0 && d.insideTo === 0 && d.spinTo === 0;
  goals(d, music);
  const breath = clamp(music?.breath ?? 0);
  if (breath > 0) { d.goal.size *= 1 - 0.3 * breath; d.goal.gap *= 1 - breath; d.goal.open *= 1 - breath; d.goal.core *= 1 - 0.9 * breath; }
  d.dark = breath;
  swing(d, dt, amp);
  d.fling = Math.max(d.fling, -0.04);
  d.open = Math.max(d.open, 0);
  if (amp > 0) {
    d.flip = walk(d.flip, d.flipTo, dt, d.takes); d.inside = walk(d.inside, d.insideTo, dt, d.takes);
  }
  // the pieces go round while it is open, and are home by whole turns when it shuts
  const rate = d.bps * (d.pose === 'slices' ? 0 : TAU / 8);
  if (d.goal.open > 0.05 || d.open > 0.4) {
    d.spinTo += dt * rate * d.way * amp;
    if (stepped && d.pose === 'slices') d.spinTo += (PI / 2) * d.way * amp;
  } else d.spinTo = TAU * Math.round(d.spinTo / TAU);
  d.spin += (d.spinTo - d.spin) * near(dt, 9);
  if (d.open < 0.002 && Math.abs(d.spin - d.spinTo) < 0.02) { d.spin = d.spinTo = 0; }
  d.flash *= Math.exp(-dt * 8);
  return bits;
}
