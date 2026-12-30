/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The glass body's plan: what an appearance of the centre kind `monolith` is (its body, size and place), which form it takes
// when, and the splinters a drop throws out of it. The music chooses: how heavy, dense, bright and loud the song is right now, and what
// part of it plays; the seed breaks ties. Pure: numbers in, numbers out, nothing allocated per step.
//
//   FORMS, BODIES                      the names (`slab:<form>` and `slabbody:<body>` are the debug words)
//   MUSIC                              what music brings each form (measures of proto/mood.js), and the parts it is made for
//   fit(by, mood)                      how well such a wish suits the music, 0 to 1
//   takeBest(names, how)               the name `how` gives most
//   formFor(seed, turn, heard, past)   the form for the music `heard` (`{ mood, part }` or null), never one of the last three (`past`)
//   appearanceOf(seed, sections, i, ask, heard)    the i-th appearance of a section: `{ body, size, ahead, side, yaw, steps }`
//   createSlab(seed, sections, ask, heard)         the run's state: `{ plan, form, from, past, amt, target, morph, gridBar, phase, ... }`
//   slabBar(st, heard)                 one bar start: returns 0 (nothing), ENTER, LEAVE, MORPH (another form) or NEXT (another appearance, out of this one)
//   slabDrop(st, heard)                the drop hits: a form made for it, at once
//   slabSection(st)                    a new section: the grid counts from its entry again
//   slabStep(st, dt)                   the envelope (`amt` 0 to 1) and the morph (`morph` 0 to 1) move by `dt` seconds
//   createBurst() / burstStart / burstStep    the drop's burst: splinters out of the strips and back to them
//   formNow(st, out)                   the pair of forms drawn and the share between them

import { hashStr, mulberry } from '../../rng.js';
import { GRID_BARS } from '../lens.js';
import { COLS, FORMS, onLine } from './slab-shape.js';
import { clamp, ease } from '../../num.js';

export { FORMS };
export const BODIES = Object.freeze(['frosted', 'clear', 'tinted', 'none']);
/** The grid, in bars from its section's entry, an appearance changes on (the lens's: `GRID_BARS`), and the one its form changes on. */
export const GRID = GRID_BARS;
export const FORM_GRID = GRID_BARS / 2;
export const NONE = 0;
export const ENTER = 1;
export const LEAVE = 2;
export const MORPH = 3;
export const NEXT = 4;
/** Seconds an enter or leave takes, and a morph; a drop's is as long as its flight. */
export const RISE_S = 1.1;
export const MORPH_S = 1.3;
/** Particles of a burst, how far they fly (canonical units), and the bars' length of the settling. */
export const PARTICLES = 96;
export const BURST_REACH = 1.15;
export const SETTLE_BARS = 2;

export const MUSIC = Object.freeze({
  pane: { by: { dense: 0.35, loud: 0.45, tune: 0.4 }, parts: ['groove', 'quiet', 'build', 'break'] },
  strip: { by: { hum: 0.75, bass: 0.7, tempo: 0.3 }, parts: ['groove', 'quiet', 'break'] },
  ribbon: { by: { tune: 0.8, hum: 0.6, dense: 0.35 }, parts: ['groove', 'break', 'quiet'] },
  ring: { by: { loud: 0.75, bright: 0.65, tempo: 0.6 }, parts: ['drop', 'groove'] },
  shards: { by: { dense: 0.8, minor: 0.8, bright: 0.6 }, parts: ['drop', 'groove'] },
  ground: { by: { bass: 0.85, dense: 0.6, loud: 0.7 }, parts: ['drop', 'groove'] },
  pair: { by: { bass: 0.7, dense: 0.35, tempo: 0.5 }, parts: ['groove', 'build'] },
  row: { by: { dense: 0.65, tempo: 0.7, loud: 0.65 }, parts: ['drop', 'groove'] },
  circle: { by: { loud: 0.85, bass: 0.65, hum: 0.4 }, parts: ['drop'] },
  tower: { by: { tune: 0.6, loud: 0.7, minor: 0.4 }, parts: ['drop', 'build', 'groove'] },
  helix: { by: { bright: 0.75, tempo: 0.75, tune: 0.65 }, parts: ['drop', 'build', 'groove'] },
});

const pick = (list, u) => list[Math.min(list.length - 1, Math.floor(u * list.length))];

export function fit(by, mood) {
  if (!mood) return 0.5;
  let sum = 0;
  let n = 0;
  for (const name of Object.keys(by)) { sum += 1 - Math.abs((mood[name] ?? 0.5) - by[name]); n++; }
  return sum / n;
}

export function takeBest(names, how) {
  let best = names[0];
  let most = -Infinity;
  for (const name of names) { const x = how(name); if (x > most) { most = x; best = name; } }
  return best;
}

const GLASS = Object.freeze(['frosted', 'clear', 'tinted']);
const BODY = Object.freeze({ frosted: { hum: 0.75, bright: 0.35 }, clear: { bright: 0.75, dense: 0.6 }, tinted: { bass: 0.8, loud: 0.65 } });
/** What the part of the song adds to a form made for it, and the most the seed adds. */
const PART = 0.25;
const LOT = 0.08;
export function formFor(seed, turn, heard, past = []) {
  const rng = mulberry(hashStr(`slab-form:${seed}:${turn}`));
  const mood = heard?.mood ?? null;
  // (with nothing heard the seed is all there is)
  const lot = mood ? LOT : 1;
  return takeBest(FORMS.filter((f) => !past.includes(f)), (f) => fit(MUSIC[f].by, mood) + (heard?.part && MUSIC[f].parts.includes(heard.part) ? PART : 0) + lot * rng());
}

/** The size of an appearance (units: the height of a pane in a groove), and what loud music adds. */
const SMALLEST = 12;
const GROWS = 8;
/** The i-th appearance of `seed` in section `sections`: loud music brings a bigger one. */
export function appearanceOf(seed, sections, index, ask = null, heard = null) {
  const rng = mulberry(hashStr(`slab:${seed}:${sections}:${index}`));
  const steps = 1 + Math.floor(rng() * 3);
  const lot = rng();
  const mood = heard?.mood ?? null;
  // the glass: milky where the bass hums, clear where the song is bright, coloured where it is heavy (light without glass only when asked for)
  const bodyDraw = mood ? takeBest(GLASS, (name) => fit(BODY[name], mood) + LOT * ((lot * 7.7 + name.length * 0.31) % 1)) : pick(GLASS, lot);
  const big = 0.55 * rng() + 0.45 * (mood?.loud ?? rng());
  const sideU = rng();
  const yaw = (rng() - 0.5) * 0.7;
  const size = SMALLEST + GROWS * big;
  return {
    body: ask?.body && BODIES.includes(ask.body) ? ask.body : bodyDraw, size, ahead: 24 + 7 * clamp((size - SMALLEST) / GROWS), side: (sideU < 0.5 ? -1 : 1) * (0.55 + 0.45 * ((sideU * 7.3) % 1)), yaw, steps,
  };
}

const askedForm = (ask) => (ask?.form && FORMS.includes(ask.form) ? ask.form : null);

/** A run's state for `seed` and `sections`. Its first appearance enters at the entry, grid bar 0 (`gridBar` -1 until the first
 * bar start, as the lens counts: the entry's own grid bar changes nothing, a run is whole steps from it). */
export function createSlab(seed, sections, ask = null, heard = null) {
  const form = askedForm(ask) ?? formFor(`${seed}:${sections}`, 0, heard);
  return {
    seed, sections, ask, index: 0, turn: 0, plan: appearanceOf(seed, sections, 0, ask, heard), form, from: form, past: [form], amt: 0, target: 1,
    morph: 1, morphS: MORPH_S, gridBar: -1, young: true, runs: 0, phase: 'run', enters: 1,
  };
}

/** A new section: its entry is the grid's bar 0 again (the first bar start from here is on it). */
export function slabSection(st) {
  st.gridBar = -1;
}

function turnTo(st, heard, seconds) {
  st.turn++;
  const form = askedForm(st.ask) ?? formFor(`${st.seed}:${st.sections}`, st.turn, heard, st.past);
  if (form === st.form) return false;
  st.from = st.form;
  st.form = form;
  st.past.push(form);
  if (st.past.length > 3) st.past.shift();
  st.morph = 0;
  st.morphS = seconds;
  return true;
}

const rests = (heard) => heard?.part === 'quiet' || heard?.part === 'break';
function enter(st, heard) {
  st.index++;
  st.plan = appearanceOf(st.seed, st.sections, st.index, st.ask, heard);
  st.runs = 0;
  st.phase = 'run';
  st.target = 1;
  st.enters++;
}

/** One bar start. Every 4th bar of a section brings another form, every 8th that ends a run another appearance; where the song itself rests
 * the body goes for 4 bars and comes back as the next. */
export function slabBar(st, heard = null) {
  st.gridBar++;
  if (st.gridBar % FORM_GRID !== 0) return NONE;
  if (st.young) {
    st.young = false;
    return NONE;
  }
  if (st.phase === 'rest') {
    enter(st, heard);
    turnTo(st, heard, 0.01);
    return ENTER;
  }
  if (st.gridBar % GRID === 0 && ++st.runs >= st.plan.steps) {
    if (rests(heard)) {
      st.phase = 'rest';
      st.target = 0;
      return LEAVE;
    }
    enter(st, heard);
    turnTo(st, heard, MORPH_S);
    return NEXT;
  }
  return turnTo(st, heard, MORPH_S) ? MORPH : NONE;
}

export function slabDrop(st, heard, seconds) {
  if (st.phase === 'rest') { enter(st, heard); st.amt = 1; }
  st.target = 1;
  st.young = false;
  return turnTo(st, { mood: heard?.mood ?? null, part: 'drop' }, seconds) ? MORPH : NONE;
}

/** The envelope and the morph by `dt` seconds. */
export function slabStep(st, dt) {
  const d = clamp(dt, 0, 0.25);
  st.amt = st.target > st.amt ? Math.min(st.target, st.amt + d / RISE_S) : Math.max(st.target, st.amt - d / RISE_S);
  if (st.morph < 1) st.morph = Math.min(1, st.morph + d / st.morphS);
}

export const easeOf = ease;

/** The form pair a point is drawn with into `out`: `a` and `b` the names, `k` the share of the way from `a` to `b`. */
export function formNow(st, out) {
  out.b = st.form;
  out.a = st.morph < 1 ? st.from : st.form;
  out.k = st.morph < 1 ? st.morph : 1;
  return out;
}

/** The size a form is shown at against its plan's (a wide one is smaller), and how far beside the flight line it stands (of its size; 0 for one the
 * flight goes through or toward). */
export const FORM_SCALE = Object.freeze({
  pane: 1, strip: 0.95, ribbon: 0.95, ring: 0.88, shards: 0.95, ground: 0.95, pair: 0.95, row: 0.92, circle: 0.98, tower: 0.86, helix: 0.84,
});
export const besideOf = (form) => (onLine(form) ? 0 : form === 'strip' || form === 'ribbon' ? 0.45 : 0.72);

/** The burst: particles with a seeded outward vector each, a timer, and the envelope `env` (0 to 1 to 0) the bars and the
 * particles follow. */
export function createBurst(seed = 0) {
  const rng = mulberry(hashStr(`slab-burst:${seed}`));
  const dir = new Float32Array(PARTICLES * 3);
  const bar = new Uint8Array(PARTICLES);
  const hv = new Float32Array(PARTICLES);
  for (let i = 0; i < PARTICLES; i++) {
    const a = rng() * Math.PI * 2;
    const z = rng() * 2 - 1;
    const r = Math.sqrt(1 - z * z);
    dir[i * 3] = Math.cos(a) * r;
    dir[i * 3 + 1] = Math.abs(z) * 0.8 + 0.2;
    dir[i * 3 + 2] = Math.sin(a) * r;
    bar[i] = Math.floor(rng() * COLS);
    hv[i] = 0.35 + rng() * 0.65;
  }
  return {
    dir, bar, hv, t: 0, dur: 0, on: false, env: 0,
  };
}

/** A burst starts (none while one runs); it lasts `SETTLE_BARS` bars of `bpm`. Returns whether it started. */
export function burstStart(b, bpm) {
  if (b.on) return false;
  b.on = true;
  b.t = 0;
  b.dur = clamp(SETTLE_BARS * 240 / (bpm > 30 ? bpm : 120), 2.4, 7);
  return true;
}

/** The burst by `dt` seconds: `env` rises fast and falls to exactly 0 at `dur`, when the burst is over. */
export function burstStep(b, dt) {
  if (!b.on) { b.env = 0; return; }
  b.t += clamp(dt, 0, 0.25);
  if (b.t >= b.dur) {
    b.on = false;
    b.env = 0;
    return;
  }
  const x = b.t / b.dur;
  b.env = x < 0.12 ? ease(x / 0.12) : ease(1 - (x - 0.12) / 0.88);
}

/** One particle's offset from its bar (canonical units) at the burst's `env`: out along its vector, with a swirl. */
export function burstOffset(b, i, out) {
  const k = b.env * BURST_REACH * b.hv[i];
  const sw = Math.sin(b.t * 3 + i) * 0.05 * b.env;
  out.x = b.dir[i * 3] * k + sw;
  out.y = b.dir[i * 3 + 1] * k;
  out.z = b.dir[i * 3 + 2] * k - sw;
  return out;
}
