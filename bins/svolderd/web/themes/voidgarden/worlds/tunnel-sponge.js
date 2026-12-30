/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sponge corridor: the tunnel world's second kind. A visit of the tunnel is the land tube or the sponge corridor, picked
// from the seed (the debug words `tube:sponge` and `tube:land` force one). A sponge visit draws one full-screen raymarch
// pass (tsl/sponge.js: a section carved out of a lattice of Menger sponges) in place of the land's walls, along the same
// flight line, so every layer that draws over the world (particles, streaks, lenses, cover, post) draws over it.
//
//   FORMS                  the carved section's forms, in the weights' order: round, square, hex, flower
//   SHARE                  the share of tunnel visits that are the sponge (my number, your call)
//   STEPS, tierOf(back), stepsOf(back)
//                          the ray's steps per tier of the backdrop's share of the resolution (strong 64, mid 40, weak 24)
//   RING, RIPPLE, DRIFT, SECTION   the kick ring's, the wall ripple's, the drift's and the morph's numbers
//   SPONGE_TUBE            the cross-section the camera roams (motion.js reads `a`, `b`, `below`, `holdX` of the seam's `tube`)
//   kindOf(seed)           'sponge' | 'land' by the seed alone
//   visitOf(seed, out)     the visit's numbers: cell, twist, fold offsets, their drift phases, the first form
//   driftAt(visit, t, loud, out)   the cell, twist and fold now: the visit's own plus a swing that grows with the loudness
//   createSchedule(seed, first, forced)   the section's morph: forms change only on a phrase boundary
//   createRings()          the kick rings: at most `RING.max` alive, each `RING.life` seconds
//   createGovernor()       the frame-time fall-back to the land tube, from the next visit and held `GOVERN.holdS`
//   noteFrame(frame)       the budget and clock a visit's pick reads (none while a still is made)
//   resetPage()            a new mount's start: governor, SEEN, VISIT and UPCOMING as at page load
//   noteDrawMs(ms)         a live draw's cost (the budget's own read: the larger of the CPU's and the GPU's ms) for the governor
//   stillSpan(budget, fn)  (stillBegin(budget), stillEnd() around it) a still picks from its own budget and never asks the governor
//   pickKind(seed, search) the kind a visit gets: the word, else the seed's pick when the budget affords the sponge
//   UPCOMING               the kind and first form of the tunnel visit last built (the cave mouth reads it)
//   isSpongeWord(w)        a `tube:`, `spongeform:` or `spongecell:` debug word
//   createSponge(deps)     the visit's controller, which worlds/tunnel.js hands the visit to
//
// Phrase boundaries come from `section` events and the bar starts (a beat event with `beat % 4 === 0`) on the lens's grid
// (`GRID_BARS`); with no events the form holds. Pure apart from the visit's own state: the section is a function of the seed
// and the events, the drift of the seed and the music's loudness, so a still shows the visit's first numbers.

import { hashStr, mulberry } from '../rng.js';
import { askedWord } from './looks.js';
import { GRID_BARS } from '../layers/lens.js';
import { frameLevel } from '../layers/marks.js';
import { createSpongeMaterial } from '../tsl/sponge.js';
import { BUDGET } from '../budget.js';
import { barsOf, plays } from '../tsl/pattern.js';
import { clamp, near } from '../num.js';
import { BACK_LAYER } from '../backdrop.js';

const TAU = Math.PI * 2;

export const FORMS = Object.freeze(['round', 'square', 'hex', 'flower']);
export const KINDS = Object.freeze(['sponge', 'land']);

/** The share of tunnel visits that are the sponge (my number, your call). */
export const SHARE = 0.5;

/** The ray's steps per tier of the backdrop's share of the resolution (1 gives 64, 0.75 gives 40, 0.5 gives 24), and the least share the sponge
 * draws at. */
export const STEPS = Object.freeze({ strong: 64, mid: 40, weak: 24 });
export const BACK_LEAST = 0.5;
export const tierOf = (back) => (back >= 0.99 ? 'strong' : back >= 0.7 ? 'mid' : 'weak');
export const stepsOf = (back) => STEPS[tierOf(back)];

export const RING = Object.freeze({ max: 3, life: 1.2, speed: 34 });
/** The wall ripple's most (a share of the section's radius). */
export const RIPPLE = Object.freeze({ max: 0.12, ease: 6 });
/** The drift: its rate (Hz) and the swings round the visit's numbers (the cell is a multiplier of the tile's half-size). */
export const DRIFT = Object.freeze({
  hz: 0.05, cell: [0.8, 1.5], cellSwing: 0.1, twist: [0.06, 0.29], twistSwing: 0.05, fold: 0.15, foldSwing: 0.05,
});
/** The tile's half-size at a cell multiplier of 1 (units), the section's mean radius (units) and the twist's unit (10 units). */
export const TILE = 3;
export const RADIUS = 8;
export const TWIST_PER = 10;
export const SECTION = Object.freeze({ chance: 0.5, bars: [1, 2] });

/** The cross-section the camera roams: the corridor's own size, so motion.js's orbit stays clear of the walls. */
export const SPONGE_TUBE = Object.freeze({
  a: 5.2, b: 4.2, below: 0.55, hold: 1.5, follow: 1.2, holdX: 3,
});

/** The fall-back: a median frame time over `limitMs` for `windowS` seconds at the backdrop's lowest share (`lowBack` or less) puts the land tube in
 * place from the next visit, held `holdS` seconds (my numbers, your call). */
export const GOVERN = Object.freeze({
  limitMs: 22, windowS: 2, holdS: 300, lowBack: 0.6,
});

export const CELLS = Object.freeze(['small', 'large']);

export const isSpongeWord = (w) => w === 'tube:sponge' || w === 'tube:land'
  || (w.startsWith('spongeform:') && FORMS.includes(w.slice(11))) || (w.startsWith('spongecell:') && CELLS.includes(w.slice(11)));

/** The kind the seed picks, whatever the budget: `SHARE` of the seeds are the sponge. */
export const kindOf = (seed) => (hashStr(`sponge:kind:${seed}`) % 10000 < SHARE * 10000 ? 'sponge' : 'land');

/** The visit's numbers (written into `out`): the first form, the cell, twist and fold the visit starts on, and the phases of their swings. */
export function visitOf(seed, out = {}) {
  const rng = mulberry(hashStr(`sponge:visit:${seed}`));
  out.form = Math.min(FORMS.length - 1, Math.floor(rng() * FORMS.length));
  out.cell = DRIFT.cell[0] + (DRIFT.cell[1] - DRIFT.cell[0]) * rng();
  out.twist = DRIFT.twist[0] + (DRIFT.twist[1] - DRIFT.twist[0]) * rng();
  out.fold ??= [0, 0, 0];
  out.phase ??= [0, 0, 0, 0, 0];
  for (let i = 0; i < 3; i++) out.fold[i] = (rng() * 2 - 1) * DRIFT.fold;
  for (let i = 0; i < 5; i++) out.phase[i] = rng() * TAU;
  return out;
}

/** The cell, twist and fold at the visit's time `t` (seconds of music time): the visit's own numbers swung by `DRIFT.hz`, the swing's size
 * following the loudness `loud` (0 to 1). */
export function driftAt(visit, t, loud, out = {}) {
  const k = clamp(loud, 0, 1);
  const w = TAU * DRIFT.hz * t;
  out.cell = visit.cell + DRIFT.cellSwing * k * Math.sin(w + visit.phase[0]);
  out.twist = visit.twist + DRIFT.twistSwing * k * Math.sin(w + visit.phase[1]);
  out.fold ??= [0, 0, 0];
  for (let i = 0; i < 3; i++) out.fold[i] = visit.fold[i] + DRIFT.foldSwing * k * Math.sin(w + visit.phase[2 + (i % 3)] + i);
  return out;
}

/** A still's own budget (`STILL`: null outside a still): the pick reads it, never the live frames' levels or the governor. */
let STILL = null;

/** What the visit pick reads: the budget's levels as the last live frame left them, and the page's clock. */
export const SEEN = { back: 1, rings: 1, coarse: undefined, t: 0 };

export function noteFrame(frame) {
  if (!frame || STILL) return;
  const b = frame.budget;
  if (b) {
    SEEN.back = Number.isFinite(b.back) ? b.back : 1;
    SEEN.rings = Number.isFinite(b.rings) ? b.rings : 1;
  }
  if (Number.isFinite(frame.t)) SEEN.t = frame.t;
}

export function stillBegin(budget) {
  STILL = { back: Number.isFinite(budget?.back) ? budget.back : 1, rings: Number.isFinite(budget?.rings) ? budget.rings : 1, coarse: undefined, t: 0 };
}

export function stillEnd() {
  STILL = null;
}

/** Runs `fn` as a still's span: `budget` is the still's own for its length, and no throw leaves it set. */
export function stillSpan(budget, fn) {
  stillBegin(budget);
  try {
    return fn();
  } finally {
    stillEnd();
  }
}

/** Whether the page is a phone (a finger for a pointer): the weakest class, which has the land tube. */
const phoneClass = () => globalThis.matchMedia?.('(pointer: coarse)')?.matches === true;

/** Whether the budget affords the sponge: not a phone, the backdrop's share of the resolution at 0.5 or more, and none of the rungs below the
 * backdrop's last share given up (the land's rings at their last step, then the particles, the post chain, the hero and the frame's own
 * resolution: all those pick the land tube). A page paced at 30 is no reason: a weak desktop has the sponge. */
export const affords = (seen = SEEN) => !(seen.coarse ?? phoneClass()) && seen.back >= BACK_LEAST && seen.rings > BUDGET.ringsLast + 1e-6;

export function createGovernor() {
  const size = 256;
  const ring = new Float32Array(size);
  let n = 0;
  let from = 0;
  let until = -1;
  let tripped = 0;
  const reset = () => { n = 0; };
  return {
    /** One draw's cost `ms` (the budget's read) at the backdrop's share `back`, at the page time `now` (seconds). */
    feed(ms, back, now) {
      if (now < until || !(back <= GOVERN.lowBack) || !(ms > 0)) {
        reset();
        return;
      }
      if (n === 0) from = now;
      if (n < size) ring[n++] = Math.min(ms, 250);
      if (now - from < GOVERN.windowS) return;
      const sample = ring.subarray(0, n);
      sample.sort();
      const median = n % 2 ? sample[(n - 1) / 2] : 0.5 * (sample[n / 2 - 1] + sample[n / 2]);
      reset();
      if (median > GOVERN.limitMs) {
        until = now + GOVERN.holdS;
        tripped++;
      }
    },
    /** Whether the land tube is held now. */
    held: (now) => now < until,
    get tripped() { return tripped; },
    reset() { reset(); until = -1; tripped = 0; },
  };
}

/** The page's one governor: the fall-back outlives a visit. */
export const governor = createGovernor();

/** Whether a sponge visit is on show: only its draws feed the governor. */
const VISIT = { on: false };

/** A live draw's cost `ms`: it feeds the governor while a sponge visit is on show. */
export function noteDrawMs(ms) {
  if (VISIT.on && !STILL) governor.feed(ms, SEEN.back, SEEN.t);
}

/** A new mount's start: the governor (its hold is in the last mount's clock), what the pick last saw, the visit on show and the
 * upcoming visit's record all begin as at page load. */
export function resetPage() {
  governor.reset();
  Object.assign(SEEN, { back: 1, rings: 1, coarse: undefined, t: 0 });
  VISIT.on = false;
  Object.assign(UPCOMING, { sponge: false, form: 0 });
}

/** The cell multiplier the address forces (`spongecell:small|large`: the ends of the drift's band), or 0. */
export const askedCell = (search) => {
  const w = askedWord(search, 'spongecell:', CELLS);
  return w === null ? 0 : DRIFT.cell[w === 'small' ? 0 : 1];
};

/** The first form the address forces, or -1. */
export const askedForm = (search) => {
  const w = askedWord(search, 'spongeform:', FORMS);
  return w === null ? -1 : FORMS.indexOf(w);
};

/** The kind a visit gets: the address's word, else the seed's pick when there is a shader to draw it (`gpu`), the budget affords the
 * sponge and the governor holds no fall-back. A still reads its own budget and not the governor: same seed, same pick. */
export function pickKind(seed, search, gpu = true) {
  const asked = askedWord(search, 'tube:', KINDS);
  if (asked) return asked;
  if (askedForm(search) >= 0 || askedCell(search) > 0) return 'sponge';
  if (!gpu || kindOf(seed) !== 'sponge') return 'land';
  if (STILL) return affords(STILL) ? 'sponge' : 'land';
  return affords() && !governor.held(SEEN.t) ? 'sponge' : 'land';
}

/** The tunnel visit last built: the cave mouth cuts its opening to match. */
export const UPCOMING = { sponge: false, form: 0 };

/** The section's morph: `step` reads the frame's events. The form changes only at a phrase boundary (a `section` event, or the bar
 * start that is a multiple of `GRID_BARS` bars counted from the section's entry, the lens's and the slab's grid: bar starts 1, 9, 17): then with `SECTION.chance` it starts a morph to another form (never the one it is
 * on) over 1 or 2 bars. With no events, in silence, or under Still (`level` 0), it holds. `forced` (>= 0) holds one form. */
export function createSchedule(seed, first, forced = -1) {
  const st = {
    from: forced >= 0 ? forced : first, to: forced >= 0 ? forced : first, k: 1, dur: 1, bars: -1, boundaries: 0, morphs: 0,
    weights: [0, 0, 0, 0],
  };
  const settle = () => {
    const e = st.k * st.k * (3 - 2 * st.k);
    for (let i = 0; i < 4; i++) st.weights[i] = (i === st.from ? 1 - e : 0) + (i === st.to ? e : 0);
  };
  const boundary = (level, silent) => {
    st.boundaries++;
    if (forced >= 0 || level <= 0 || silent || st.k < 1) return;
    const rng = mulberry(hashStr(`sponge:section:${seed}:${st.boundaries}`));
    if (rng() >= SECTION.chance) return;
    // one of the three other forms
    const pick = Math.min(2, Math.floor(rng() * 3));
    st.from = st.to;
    st.to = pick >= st.from ? pick + 1 : pick;
    st.k = 0;
    st.dur = SECTION.bars[0] + Math.floor(rng() * (SECTION.bars[1] - SECTION.bars[0] + 1));
    st.morphs++;
  };
  settle();
  return {
    st,
    weights: st.weights,
    get form() { return st.to; },
    get morphing() { return st.k < 1; },
    /** One frame: `dt` seconds, the frame's `events` (or none), the Motion `level`, whether it is `silent` (muted, paused or silence), the tempo `bpm`. */
    step(dt, events, level, silent, bpm) {
      if (events) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === 'section') {
            st.bars = -1;
            boundary(level, silent);
          } else if (e.type === 'beat' && e.beat % 4 === 0 && ++st.bars % GRID_BARS === 0) boundary(level, silent);
        }
      }
      if (st.k < 1 && level > 0 && !silent) {
        const bar = clamp(240 / (bpm > 0 ? bpm : 120), 1.2, 3);
        st.k = Math.min(1, st.k + dt / (st.dur * bar));
        if (st.k >= 1) st.from = st.to;
      }
      settle();
      return st.weights;
    },
  };
}

/** The kick rings: ages in seconds (-1: free), the depth each was born at. */
export function createRings() {
  const age = new Float32Array(RING.max).fill(-1);
  const z0 = new Float32Array(RING.max);
  const self = {
    age,
    z0,
    get alive() { let c = 0; for (let i = 0; i < RING.max; i++) if (age[i] >= 0) c++; return c; },
    /** A ring born at depth `z` with `strength`; none when all are alive. */
    spawn(z, strength = 1) {
      for (let i = 0; i < RING.max; i++) {
        if (age[i] < 0) {
          age[i] = 0;
          z0[i] = z;
          self.strength[i] = strength;
          return true;
        }
      }
      return false;
    },
    strength: new Float32Array(RING.max),
    step(dt) {
      for (let i = 0; i < RING.max; i++) {
        if (age[i] < 0) continue;
        age[i] += dt;
        if (age[i] >= RING.life) age[i] = -1;
      }
    },
    kill() { age.fill(-1); },
  };
  return self;
}

/** The meshes a visit left: three keeps a mesh's render objects (and their bindings and node data) until it is disposed. A mesh a world made ahead
 * is retired when the real build takes it and goes after the visit's first `RETIRE_UPDATES` updates (an earlier dispose would take the shared
 * program's use count to 0, and the real visit would build it again), or after `RETIRE_MS` when no visit comes. */
const RETIRE_UPDATES = 4;
const RETIRE_MS = 10000;
const retired = [];

function retire(mesh) {
  const entry = { mesh, left: RETIRE_UPDATES, timer: null };
  retired.push(entry);
  if (typeof setTimeout === 'function') {
    entry.timer = setTimeout(() => settle(entry), RETIRE_MS);
    entry.timer?.unref?.();
  }
}

function settle(entry) {
  const i = retired.indexOf(entry);
  if (i < 0) return;
  retired.splice(i, 1);
  if (entry.timer) clearTimeout(entry.timer);
  entry.mesh.dispose?.();
}

/** One update of a live visit: the retired meshes' count goes down, the spent ones are disposed. */
const tickRetired = () => {
  for (const entry of retired.slice()) if (--entry.left <= 0) settle(entry);
};

/** The retired meshes still waiting (for the checks). */
export const retiredCount = () => retired.length;

const rampOf = (a) => Math.sin(Math.PI * clamp(a, 0, 1));

/** The sponge visit's controller. `deps` is `{ TUBE, tubePath, tubePhases, MOUTH }` from worlds/tunnel.js (`createMaterial`: the
 * checks' stand-in for the raymarch material). */
export function createSponge(deps) {
  const { TUBE, tubePath, tubePhases } = deps;
  let live = false;
  let seam = null;
  let was = null;
  let phases = tubePhases(0);
  let primed = false;
  let mesh = null;
  let built = null;
  let memo = null;
  const visit = visitOf(0);
  const drift = { cell: 1, twist: 0.1, fold: [0, 0, 0] };
  let schedule = createSchedule(0, 0);
  const rings = createRings();
  const axis = {
    axisX: 0, axisY: 0, held: null,
    step(dt, camY, relX) {
      if (axis.held === null) {
        axis.held = camY;
        axis.axisX = relX;
      } else {
        const f = 1 - Math.exp(-dt / SPONGE_TUBE.follow);
        axis.axisX -= axis.axisX * f;
        axis.axisX = clamp(axis.axisX, relX - SPONGE_TUBE.holdX, relX + SPONGE_TUBE.holdX);
        axis.held += (camY - axis.held) * f;
        axis.held = clamp(axis.held, camY - SPONGE_TUBE.hold, camY + SPONGE_TUBE.hold);
      }
      axis.axisY = axis.held + SPONGE_TUBE.below * SPONGE_TUBE.b;
      return axis.axisY;
    },
  };
  const st = {
    t: 0, flow: 0, loud: 0, ripple: 0, last: null, forced: -1, kind: 'land', steps: STEPS.strong, back: 1,
  };
  const mine = () => (primed ? axis.axisY - RADIUS * 0.85 : 0);
  const line = { flightX: (z) => tubePath(z, phases), flightY: () => 0 };

  let shared = null;
  const makeMesh = (ctx) => {
    const { T } = ctx;
    // one material for every build of the module: the world made ahead compiles it and the real build draws it with no node build
    // (the runtime frees what a scratch world made, so this material's `dispose` does nothing)
    if (!shared) {
      shared = (deps.createMaterial ?? createSpongeMaterial)(ctx, TUBE);
      shared.material.dispose = () => {};
    }
    const made = shared;
    const geometry = new T.PlaneGeometry(2, 2);
    mesh = new T.Mesh(geometry, made.material);
    mesh.frustumCulled = false;
    mesh.layers.set(BACK_LAYER);
    mesh.renderOrder = -1;
    mesh.userData.U = made.U;
    ctx.scene.add(mesh);
  };

  const self = {
    get live() { return live; },
    line,
    axis,
    tube: SPONGE_TUBE,
    /** Decide the visit's kind; for the sponge, wire everything and return true (the land tube then does nothing). */
    build(ctx, seed) {
      const search = globalThis.location?.search ?? '';
      // the world made ahead (a scratch stage, `ctx.live` true) keeps its pick for the real build of that seed, which would otherwise read a
      // budget that has moved on
      const staged = ctx.live === true;
      const kind = !staged && memo?.seed === seed ? memo.kind : pickKind(seed, search, Boolean(ctx.S && ctx.gpu?.renderer));
      memo = staged ? { seed, kind } : null;
      st.kind = kind;
      UPCOMING.sponge = kind === 'sponge';
      if (kind !== 'sponge') {
        live = false;
        return false;
      }
      live = true;
      if (!staged) deps.MOUTH.entered = deps.MOUTH.planted; // the real build of a journey's tunnel ends the way in
      visitOf(seed, visit);
      const cell = askedCell(search);
      if (cell > 0) visit.cell = cell;
      st.forced = askedForm(search);
      schedule = createSchedule(seed, visit.form, st.forced);
      UPCOMING.form = schedule.form;
      phases = tubePhases(seed);
      rings.kill();
      Object.assign(st, { t: 0, flow: 0, loud: 0, ripple: 0, last: null });
      driftAt(visit, 0, 0, drift);
      primed = false;
      axis.held = null;
      axis.axisX = 0;
      axis.axisY = 0;
      seam = ctx.terrain ?? null;
      if (seam) {
        was = seam.height;
        seam.height = mine;
        seam.tube = SPONGE_TUBE;
        seam.roamY = 0;
        seam.axis = axis;
      }
      // a fill the kit built for the land tube (a cold build: it builds before the world does) has no walls to stand on
      ctx.fill?.free?.();
      if (ctx.S && ctx.T) makeMesh(ctx);
      built = staged ? 'staged' : 'live';
      if (!staged) VISIT.on = true;
      return true;
    },
    update(ctx, frame) {
      noteFrame(frame);
      if (ctx.live !== true && !STILL && retired.length) tickRetired();
      const cam = frame.cam;
      const dt = Math.min(0.25, Math.max(0, frame.dt || 0));
      axis.step((primed && dt) || 0, cam.y - (seam?.roamY ?? 0), cam.x - tubePath(cam.z, phases));
      primed = true;
      const level = frameLevel(frame);
      const loud = frame.u?.loud ?? 0;
      const silent = frame.cues?.mute === true || frame.cues?.pause === true || loud < 0.02;
      const bpm = frame.director?.bpm ?? 120;
      const energy = frame.director?.groove?.energy ?? 0.3;
      st.loud += (loud - st.loud) * near(dt, 2);
      st.t += dt * level;
      // the flow along the corridor: tempo and energy set its speed (units a second), the Motion level its share
      st.flow += dt * level * (2 + 6 * energy) * clamp(bpm / 120, 0.7, 1.5);
      const weights = schedule.step(dt, frame.events, level, silent, bpm);
      driftAt(visit, st.t, st.loud, drift);
      // the kick ring: one for each kick event, none while silent, paused, muted or at Still; the rest end at once
      if (level <= 0 || silent) rings.kill();
      else if (frame.events) {
        const struck = plays('rows') ? barsOf(ctx, frame.events) : frame.events; // (one ring a bar while the pattern has the walls)
        for (let i = 0; i < struck.length; i++) if (struck[i].type === 'kick') rings.spawn(cam.z - 2, (0.6 + 0.4 * energy) * level);
      }
      rings.step(dt);
      const want = level > 0 && !silent ? RIPPLE.max * clamp(frame.u?.bass ?? 0, 0, 1) * level : 0;
      st.ripple += (want - st.ripple) * (level > 0 && !silent ? near(dt, RIPPLE.ease) : 1);
      const back = frame.budget && Number.isFinite(frame.budget.back) ? frame.budget.back : 1;
      st.back = back;
      st.steps = stepsOf(back);
      const U = mesh?.userData.U;
      if (U) {
        U.centre.value.set(axis.axisX, axis.axisY, phases.p1, phases.p2);
        U.shape.value.set(RADIUS, TILE * drift.cell, drift.twist / TWIST_PER, st.flow);
        U.fold.value.set(drift.fold[0], drift.fold[1], drift.fold[2], 0);
        U.forms.value.set(weights[0], weights[1], weights[2], weights[3]);
        const rz = U.ringZ.value;
        const rk = U.ringK.value;
        rz.set(0, 0, 0, 0);
        rk.set(0, 0, 0, 0);
        if (rings.age[0] >= 0) {
          rz.x = rings.z0[0] - rings.age[0] * RING.speed;
          rk.x = rampOf(rings.age[0] / RING.life) * rings.strength[0];
        }
        if (rings.age[1] >= 0) {
          rz.y = rings.z0[1] - rings.age[1] * RING.speed;
          rk.y = rampOf(rings.age[1] / RING.life) * rings.strength[1];
        }
        if (rings.age[2] >= 0) {
          rz.z = rings.z0[2] - rings.age[2] * RING.speed;
          rk.z = rampOf(rings.age[2] / RING.life) * rings.strength[2];
        }
        U.dyn.value.set(st.ripple, st.steps, 1.4);
      }
    },
    /** A made-ahead world dropped without being taken: its pick is not the next build's (the land tube does the same with `made`). */
    forget(ctx) {
      if (ctx?.live === true && ctx.taken !== true) memo = null;
    },
    /** `ctx` is the stage of a world made ahead (`live`, and `taken` when the real build takes it) or the real context. */
    dispose(ctx) {
      const staged = ctx?.live === true;
      self.forget(ctx);
      if (mesh) {
        const gone = mesh;
        mesh = null;
        gone.parent?.remove(gone);
        gone.geometry.dispose();
        // a made-ahead mesh waits for the visit that takes it; a visit's own is freed now
        if (staged) retire(gone);
        else gone.dispose();
      }
      if (built === 'live') VISIT.on = false;
      if (seam && was) seam.height = was;
      if (seam) {
        seam.tube = null;
        seam.axis = null;
      }
      seam = null;
      was = null;
      live = false;
      built = null;
      UPCOMING.sponge = false;
      UPCOMING.form = 0;
    },
    /** The visit's live numbers, for the checks. */
    probe: () => ({
      kind: 'sponge',
      form: schedule.form,
      weights: schedule.weights.slice(),
      morphing: schedule.morphing,
      cell: drift.cell,
      twist: drift.twist,
      fold: drift.fold.slice(),
      rings: rings.alive,
      ripple: st.ripple,
      steps: mesh ? mesh.userData.U.dyn.value.y : st.steps,
      back: st.back,
      flow: st.flow,
      axis: { x: axis.axisX, y: axis.axisY },
      mesh: Boolean(mesh),
      built,
    }),
  };
  return self;
}
