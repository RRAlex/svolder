/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The VU slab's plan: what an appearance of the centre kind `monolith` is (its forms, body, size and place), when it
// enters, morphs and leaves (on the 8-bar grid, from the bar starts), and the burst a drop makes of its bars. Pure:
// numbers in, numbers out, nothing allocated per step.
//
//   FORMS, BODIES                      the names (`slab:<form>` and `slabbody:<body>` are the debug words)
//   appearanceOf(seed, sections, i)    the i-th appearance of a section: `{ forms, body, size, ahead, side, yaw, steps }`
//   createSlab(seed, sections, ask)    the run's state: `{ plan, amt, target, formIdx, gridBar, phase, ... }`
//   slabBar(st)                        one bar start: returns 0 (nothing), ENTER, LEAVE or MORPH (only on a grid bar)
//   slabSection(st)                    a new section: the grid counts from its entry again
//   slabStep(st, dt)                   the envelope (`amt` 0 to 1) and the morph (`morph` 0 to 1) move by `dt` seconds
//   createBurst() / burstStart / burstStep    the drop's burst: particles out of the bars and back to them
//   formNow(st, out)                  the pair of forms drawn and the share between them
//   placeOn(form, t, v, out)           a point of a form (canonical size: height 1), `t` along the bars, `v` up

import { hashStr, mulberry } from '../../rng.js';
import { GRID_BARS } from '../lens.js';

export const FORMS = Object.freeze(['pane', 'strip', 'ribbon', 'ring', 'shards', 'ground']);
export const BODIES = Object.freeze(['frosted', 'clear', 'tinted', 'none']);
/** The grid, in bars from its section's entry, an appearance enters, morphs and leaves on (the lens's: `GRID_BARS`). */
export const GRID = GRID_BARS;
export const NONE = 0;
export const ENTER = 1;
export const LEAVE = 2;
export const MORPH = 3;
/** Bars across a form. */
export const BARS = 36;
/** Seconds an enter or leave takes, and a morph. */
export const RISE_S = 2.4;
export const MORPH_S = 3.2;
/** Particles of a burst, how far they fly (canonical units), and the bars' length of the settling. */
export const PARTICLES = 96;
export const BURST_REACH = 0.55;
export const SETTLE_BARS = 2;

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const pick = (list, u) => list[Math.min(list.length - 1, Math.floor(u * list.length))];

/** The i-th appearance of `seed` in section `sections`. `ask` (`{ form, body }`) holds a form or a body. */
export function appearanceOf(seed, sections, index, ask = null) {
  const rng = mulberry(hashStr(`slab:${seed}:${sections}:${index}`));
  const steps = 2 + Math.floor(rng() * 3);
  const first = pick(FORMS, rng());
  const forms = [first];
  for (let i = 1; i < steps; i++) forms.push(rng() < 0.6 ? pick(FORMS, rng()) : forms[i - 1]);
  const bodyDraw = pick(BODIES, rng());
  const big = rng();
  const sideU = rng();
  const yaw = (rng() - 0.5) * 0.8;
  if (ask?.form && FORMS.includes(ask.form)) forms.fill(ask.form);
  const form = forms[0];
  // a ground of bars has no body to hold; a ring is round the path, so it is not put to the side
  const body = ask?.body && BODIES.includes(ask.body) ? ask.body : (forms.includes('ground') && forms.every((f) => f === 'ground') ? 'none' : bodyDraw);
  const size = 1.9 + 21 * big ** 2.2;
  const ring = forms.includes('ring');
  const side = ring ? 0 : (sideU < 0.5 ? -1 : 1) * (0.28 + 0.5 * ((sideU * 7.3) % 1));
  return {
    forms, form, body, size, ahead: 23 + 22 * clamp((size - 1.9) / 21), side, yaw, steps,
  };
}

/** A run's state for `seed` and `sections`. Its first appearance enters at the entry, grid bar 0 (`gridBar` -1 until the first
 * bar start, as the lens counts: the entry's own grid bar changes nothing, a run is whole steps from it). */
export function createSlab(seed, sections, ask = null) {
  return {
    seed, sections, ask, index: 0, plan: appearanceOf(seed, sections, 0, ask), amt: 0, target: 1, formIdx: 0, from: 0, to: 0,
    morph: 1, gridBar: -1, young: true, stepsLeft: 0, restLeft: 0, phase: 'run', enters: 1,
  };
}

/** A new section: its entry is the grid's bar 0 again (the first bar start from here is on it). */
export function slabSection(st) {
  st.gridBar = -1;
}

/** One bar start. Only a grid bar changes anything: the end of a run starts the leave, the end of a rest the next appearance,
 * and a run's inner grid bars the next form. */
export function slabBar(st) {
  st.gridBar++;
  if (st.gridBar % GRID !== 0) return NONE;
  if (st.young) {
    st.young = false;
    return NONE;
  }
  if (st.phase === 'run') {
    st.stepsLeft++;
    if (st.stepsLeft >= st.plan.steps) {
      st.phase = 'rest';
      st.target = 0;
      st.restLeft = 1;
      return LEAVE;
    }
    if (st.plan.forms[st.stepsLeft] !== st.plan.forms[st.formIdx]) {
      st.from = st.plan.forms[st.formIdx];
      st.to = st.plan.forms[st.stepsLeft];
      st.formIdx = st.stepsLeft;
      st.morph = 0;
      return MORPH;
    }
    st.formIdx = st.stepsLeft;
    return NONE;
  }
  if (--st.restLeft > 0) return NONE;
  st.index++;
  st.plan = appearanceOf(st.seed, st.sections, st.index, st.ask);
  st.phase = 'run';
  st.stepsLeft = 0;
  st.formIdx = 0;
  st.morph = 1;
  st.target = 1;
  st.enters++;
  return ENTER;
}

/** The envelope and the morph by `dt` seconds. */
export function slabStep(st, dt) {
  const d = clamp(dt, 0, 0.25);
  st.amt = st.target > st.amt ? Math.min(st.target, st.amt + d / RISE_S) : Math.max(st.target, st.amt - d / RISE_S);
  if (st.morph < 1) st.morph = Math.min(1, st.morph + d / MORPH_S);
}

const ease = (x) => x * x * (3 - 2 * x);
export const easeOf = ease;

/** The form pair a point is drawn with into `out`: `a` and `b` the names, `k` the share of the way from `a` to `b`. */
export function formNow(st, out) {
  const morphing = st.morph < 1;
  out.a = morphing ? st.from : st.plan.forms[st.formIdx];
  out.b = morphing ? st.to : out.a;
  out.k = morphing ? ease(st.morph) : 1;
  return out;
}

const SHARDS = 6;
const SHARD = [
  [-0.34, 0.0, 0.22, 0.5, -0.2], [0.05, 0, -0.05, 1, 0.12], [0.36, 0, 0.18, 0.7, 0.28],
  [-0.15, 0, -0.3, 0.82, -0.08], [0.22, 0, -0.34, 0.58, 0.2], [-0.5, 0, -0.12, 0.64, 0.34],
];

/** The point of `form` at `t` (0 to 1 along the bars) and `v` (0 to 1 up the bar), at a canonical size (the pane is 1 high),
 * written into `out`. Its y is up from the foot (a ring's foot is its lowest point). */
export function placeOn(form, t, v, out) {
  switch (form) {
    case 'strip':
      out.x = (t - 0.5) * 1.5; out.y = v * 0.2; out.z = 0;
      break;
    case 'ribbon': {
      const a = (t - 0.5) * 2.1;
      out.x = Math.sin(a) * 0.62; out.y = v * 0.72; out.z = (Math.cos(a) - 1) * 0.62;
      break;
    }
    case 'ring': {
      const a = t * Math.PI * 2;
      const r = 0.34 + v * 0.26;
      out.x = Math.cos(a) * r; out.y = 0.6 + Math.sin(a) * r; out.z = 0;
      break;
    }
    case 'shards': {
      const k = Math.min(SHARDS - 1, Math.floor(t * SHARDS));
      const s = SHARD[k];
      const local = (t * SHARDS - k) - 0.5;
      const lean = s[4] * v * s[3];
      out.x = s[0] + local * 0.2 + lean; out.y = v * s[3]; out.z = s[2];
      break;
    }
    case 'ground':
      out.x = (t - 0.5) * 1.8; out.y = v * 0.5; out.z = 0;
      break;
    default:
      out.x = (t - 0.5) * 0.3; out.y = v; out.z = 0;
  }
  return out;
}

/** The scale an object of `form` takes on its plan's size (a strip and a ring are read against the pane's height). */
export const FORM_SCALE = Object.freeze({
  pane: 1, strip: 1, ribbon: 1, ring: 1.1, shards: 1, ground: 1,
});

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
    bar[i] = Math.floor(rng() * BARS);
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
