/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre piece's kind `sphere` (the layer that hosts the kinds is layers/centre-host.js): the
// sculpture the music deforms and morphs, hung over the river. Its factory is handed the scene's
// context (`ctx`: the vendored namespaces `T` and `S`, the shared `lib` and `sprites`, the
// capability bag `caps`, the uniform block `u`, the audio buffers, the `scene`, `camera` and
// `terrain`) and returns the kind `{ name, group, object, build(ctx, seed), update(ctx, frame),
// dispose(ctx), record(out), probe(), state() }`.
//
// Fourteen forms: a lattice planet and a noise icosphere (wireframes with a halo), ten forms made
// of particles that follow the spectrum (sphere, torus, cube, helix, spiral, octahedron, ringed
// ball, hourglass, wave sheet, trefoil), a glyph swarm, and the sculpture, fifteen parametric
// and implicit forms of 50000 points that morph into each other. All
// of them deform with the music: the kick squashes and pumps, a twist sways over two bars, each
// bar bends the other way, the snare folds spikes, the hats shimmer, and a burst scatters the
// particles and lets them reform. The particle forms are stateful: each particle's offset from
// its form and its velocity live in compute buffers (a damped spring, stepped by a compute pass
// on both tiers) and the burst is an impulse into that state. `record(out)` writes what the host
// publishes each frame as `ctx.hero`: `{ t, sdt, at: { x, y, z, size }, pos, hs, form, swarm, kick,
// lift, px, foc }` (`at` is where the beacons' sparks leave from; `sdt` the rig's step in seconds).
// The hero's placement, its groove
// and its form schedule are pure (`createHeroState`, `createHeroPlan`), driven by the director's
// events when the frame carries them and by the cue numbers when it does not. The director's
// moments (a peak, a flux morph, a section) are only offered to the hero's life (hero-life.js: the
// seed, growing, a split into orbiting children, fusing, dissolving into motes, a shrink), which
// takes them with the song's own appetite and so decides the form changes too; an explore morph is
// always taken. The wires are drawn in the palette's hues over a darker body (see `wireColour`).
//
//   sphereKind(ctx)               the centre kind `sphere`
//   FORMS, SCULPTS                the fourteen hero forms and the sculpture's fifteen
//   createHeroPlan(seed)          the form schedule: `state`, `onMorph()`, `onSection()`, `to(f)`,
//                                 `sculpt(k)`, `step(sdt)`, `settle()`
//   createHeroState(seed)         the placement and the deformation: `step(input)` -> `{ ... }`
//   createMorphWatch()            a morph trigger read off the eased `u.morph` number
//   createGrooveWatch()           kick, snare and hat envelopes from the band numbers
//   heroCounts(opts)              the particle counts under the budget and the cap
//   crossfadeCounts(n, w, cap)    what both drawings may show at once (a crossfade shares the cap)
//   eqTables(n, seed), eqShape(k, q)   the particles' keys, and a shape's place for a key
//   HERO                          the numbers
//   INSTRUMENT, ringData()        the instrument's counts and its meshes' per-vertex numbers
//   heroScreen(d, view)           the hero's place on screen, as the scope reads it
//   heroInstrument(env)           the spectrum ring and the scope: `{ ring, scope }`

import { hashStr, mulberry, shuffle } from '../rng.js';
import {
  Scope, createRibbon, fadePlacement, layout,
} from '../scope.js';
import { particleCounts } from './particles.js';
import { KID_MAX, createLife } from './hero-life.js';
import { computeAhead } from './ahead.js';
import { turnedOf } from '../tsl/upright.js';
import { ASKED } from '../debug.js';
import { shading } from './sky.js';
import {
  createShellDance, reachOf, shellBar, shellDrop, shellRest, shellStep,
} from './centre/shell-dance.js';
import {
  POLES, coreMaterial, shellData, shellMaterial, shellUniforms, wearShell,
} from './centre/shell.js';
import { clamp, frac as fr, near as ease, sst as smooth } from '../num.js';
import { geometryOf } from '../shapes.js';

export const FORMS = Object.freeze([
  'lattice planet', 'noise icosphere', 'EQ sphere', 'EQ torus', 'EQ cube', 'EQ helix',
  'EQ spiral', 'glyph swarm', 'sculpture',
  'EQ octahedron', 'EQ ringed ball', 'EQ hourglass', 'EQ wave sheet', 'EQ trefoil',
]);
export const SCULPTS = Object.freeze([
  'knot', 'gyroid', 'galaxy', 'lotus', 'lissajous', 'superformula', 'helix', 'moebius', 'nova',
  'swarm', 'hopf', 'vortex', 'orrery', 'nautilus', 'ripple pool',
]);

/** The hero's numbers: particle counts, the size by section, the springs (per second), how long
 * the burst lasts in beats, and how long the forms take to change (seconds). */
export const HERO = Object.freeze({
  eq: 22000,
  sculpt: 50000,
  webgpuFactor: 2,
  minimum: 600,
  size: Object.freeze({ intro: 1.7, build: 2.7, drop: 4, break: 2.1 }),
  omega: 4.5,
  burstSpeed: 14,
  burstSwirl: 3,
  burstBeats: 3.2,
  stepMax: 1 / 20,
  weightRate: 1.6,
  eqMorphS: 2.5,
  sculptMorphS: 4.5,
  morphSide: 0.05,
  fogD: 0.015,
  // the wires' colour: the brightest a wire's strongest channel gets (a peak lifts it), and the
  // share of the palette's hue the rim takes toward the cool one
  wireCap: 0.9,
  rimCool: 0.6,
  // the dark body behind the wires: how much of what is behind the sphere it hides
  bodyDark: 0.55,
  kidDetail: 2,
  // the presence: the share of sections the sphere is away for, the fade's time constant
  // (s) and the disc's radius kept inside the frame, in `hs` units
  absent: 0.5,
  fadeRate: 0.5,
  discK: 1.5,
  // a wide lens makes what is ahead small: wider than the flight's own (degrees) the sphere grows
  // against it, this much at most and this fast (per second: slower than a zoom, which stays one)
  lensFrom: 68,
  lensMost: 1.7,
  lensRate: 1.5,
  // a drop brings the sphere near and to its size of a drop at once: how fast (per second) and the
  // time constant (s) after which it goes back to the section's own, slowly
  rushRate: 5,
  rushS: 2.4,
  // between drops too it is the centre piece, seen at arm's length: how much of the picture's
  // height the shut globe fills at the least, by the part of the song, at a middling loudness
  // (`seenLoud`: how much of it follows the loudness; `beside`: the share of it in a scene
  // with the liquid's risings, which find their room beside it). It comes nearer for that,
  // down to `near` units, and grows for the rest, `grow` times at most; `seenRate` and
  // `goneRate` how fast it comes and goes back (per second). An open shell is measured with
  // all its plates: it fills `open` of the height at the most
  seen: Object.freeze({ intro: 0.3, break: 0.33, build: 0.42, drop: 0.62 }),
  seenLoud: 0.5,
  open: 0.86,
  beside: 0.6,
  near: 14,
  grow: 1.7,
  seenRate: 1.1,
  goneRate: 0.4,
});

const TAU = Math.PI * 2;
/** The share of the shell's dance that Calm keeps. */
const CALM = 0.33;

/** The draws of a section's presence and composition, once when `own.sec` or `own.cnt` changes. */
function drawComposition(own, seed, section, sections) {
  own.sec = section;
  own.cnt = sections;
  const q = mulberry(hashStr(`hero-comp:${seed}:${section}:${sections}`));
  own.pu = sections > 1 ? q() : 1;
  own.tx = q() < 0.45 ? 0 : (0.12 + 0.18 * q()) * (q() < 0.5 ? -1 : 1);
  own.ty = q() < 0.55 ? 0 : (q() - 0.45) * 0.4;
  own.tf = q() < 0.3 && section !== 'drop' ? 1.45 + 0.6 * q() : 1; // (a drop is never far off)
}

/** The particle counts under the budget's factor `q` and the cap: the EQ forms and the sculpture
 * (`n` drawn, `max` held). */
export function heroCounts({ q = 1, caps = null } = {}) {
  const factor = caps?.tier === 'webgpu' ? HERO.webgpuFactor : 1;
  const part = (base) => particleCounts({ base, q, caps, factor, minimum: HERO.minimum });
  return { eq: part(HERO.eq), sculpt: part(HERO.sculpt) };
}

/**
 * What the two particle drawings put on screen at once: each count held to its own `n`, and while
 * both show (a crossfade) to a share of `cap` by their weights `w[2]` (EQ) and `w[3]` (sculpture),
 * so their sum never passes the cap. Returns `{ eq, sculpt }`.
 */
export function crossfadeCounts(n, w, cap = Infinity) {
  const eqOn = w[2] > 0.01;
  const scOn = w[3] > 0.01;
  let eq = eqOn ? n.eq.n : 0;
  let sculpt = scOn ? n.sculpt.n : 0;
  if (eq + sculpt > cap) {
    const share = w[2] / (w[2] + w[3]);
    eq = Math.min(eq, Math.floor(cap * share));
    sculpt = Math.min(sculpt, cap - eq);
  }
  return { eq, sculpt };
}

/** Per-form parameters of the sculpture's form `k`: a few numbers picked from `rng`. */
export function kFor(k, rng) {
  const pick = (a) => a[Math.floor(rng() * a.length)];
  switch (k) {
    case 0: return [...pick([[2, 3], [3, 2], [2, 5], [3, 4], [3, 5], [4, 3]]), 0, 0];
    case 1: return [2.6 + rng() * 1.2, 0, 0, 0];
    case 2: return [2 + Math.floor(rng() * 4), 2.4 + rng() * 2, 0, 0];
    case 3: return [5 + Math.floor(rng() * 5), 0, 0, 0];
    case 4: return [...pick([[3, 2, 5], [1, 4, 3], [5, 4, 3], [3, 5, 7], [2, 3, 4]]), 0];
    case 5: return pick([[6, 1, 1, 1], [7, 0.2, 1.7, 1.7], [4, 0.6, 0.5, 4], [5, 0.3, 0.3, 0.3],
      [8, 0.6, 1, 8], [3, 0.5, 1, 1]]);
    case 6: return [2.2 + rng() * 1.4, 0, 0, 0];
    case 7: return [rng() < 0.6 ? 1 : 3, 0, 0, 0];
    case 10: return [0.85 + rng() * 0.5, 0, 0, 0];
    case 11: return [1.5 + rng() * 2, 0, 0, 0];
    case 12: return [0.4 + rng() * 0.5, 0, 0, 0];
    case 13: return [3.2 + rng() * 1.4, 0, 0, 0];
    case 14: return [1.2 + rng() * 1.2, 2 + Math.floor(rng() * 4), 0, 0];
    default: return [0, 0, 0, 0];
  }
}

/** The EQ shape a form number draws (0..9: sphere, torus, cube, helix, spiral, then octahedron,
 * ringed ball, hourglass, wave sheet, trefoil); the swarm reads the spiral, the wires the
 * sphere. */
export function eqIndex(f) {
  if (f >= 9) return f - 4;
  return Math.max(0, Math.min(4, f - 2));
}
const isEqForm = (f) => (f >= 2 && f <= 6) || f >= 9;

/** The next of `list` from a shuffled bag, refilled when it is empty or holds only `avoid`; an
 * entry that `list` repeats is never picked twice in a row. */
export function bagNext(bag, list, rng, avoid) {
  if (!bag.some((v) => v !== avoid)) {
    bag.push(...shuffle(list.slice(), rng));
  }
  return bag.splice(bag.findIndex((v) => v !== avoid), 1)[0];
}

// every form once, the sculpture twice: its fifteen shapes keep about the share of picks it had
// with ten, while the EQ shapes stay the majority
const FORM_IDS = [...FORMS.map((_, i) => i), 8];
const SCULPT_IDS = SCULPTS.map((_, i) => i);

/**
 * The form schedule of one seed. A morph trigger of the director changes the hero: on the
 * sculpture it starts the morph to the next sculpture form (half the time), otherwise it goes to
 * the next form of a shuffled bag; a section change always goes to the next form. `step(sdt)` moves
 * the weights of the four drawings (lattice, icosphere, EQ forms, sculpture), the glyph swarm's
 * weight, the EQ shapes' morph and the sculpture's morph (about 4.5 s).
 */
export function createHeroPlan(seed) {
  const rng = mulberry(hashStr(`hero:${seed}`));
  const bags = { form: [], sculpt: [] };
  const s = {
    form: 0, w: [1, 0, 0, 0], gly: 0, pqA: 0, pqB: 0, pqT: 1, shA: 0, shB: 0, mt: 0, scM: -1,
    kA: [0, 0, 0, 0], kB: [0, 0, 0, 0], changes: 0, morphs: 0,
    // the instrument's parts (the ring's bars, the band curves, the scope): which are on, and their
    // eased weights; a stream of their own, so the forms' picks do not move
    ring: true, curves: true, scope: true, rw: 1, rcw: 1, sw: 1,
    // the life's dissolve: the wire forms are drawn as motes (the EQ sphere) while it is on
    mote: false,
  };
  const parts = mulberry(hashStr(`hero-parts:${seed}`));
  const targets = () => (s.mote && s.form <= 1 ? [0, 0, 1, 0] : [
    s.form === 0 ? 1 : 0, s.form === 1 ? 1 : 0, s.form >= 2 && s.form <= 7 || s.form >= 9 ? 1 : 0,
    s.form === 8 ? 1 : 0,
  ]);
  function pickSculpt(avoid) {
    return bagNext(bags.sculpt, SCULPT_IDS, rng, avoid);
  }
  function heroTo(f) {
    if (isEqForm(f)) {
      const cur = s.pqT >= 1 ? s.pqB : s.pqA;
      if (s.w[2] > 0.3) {
        s.pqA = cur;
        s.pqB = eqIndex(f);
        s.pqT = 0;
      } else {
        s.pqA = eqIndex(f);
        s.pqB = eqIndex(f);
        s.pqT = 1;
      }
    }
    if (f === 8 && s.form !== 8) {
      s.shA = pickSculpt(s.shA);
      s.kA = kFor(s.shA, rng);
      s.mt = 0;
      s.scM = -1;
    }
    if (f !== s.form) s.changes++;
    s.form = f;
  }
  function sculptMorph() {
    s.scM = 0;
    s.shB = pickSculpt(s.shA);
    s.kB = kFor(s.shB, rng);
  }
  heroTo(0);
  s.w = targets();
  s.gly = s.form === 7 ? 1 : 0;
  s.pqA = s.pqB = eqIndex(s.form);
  s.pqT = 1;
  return {
    state: s,
    onMorph() {
      s.morphs++;
      if (s.form === 8 && s.scM < 0 && rng() < 0.5) sculptMorph();
      else heroTo(bagNext(bags.form, FORM_IDS, rng, s.form));
      // each 8-bar morph the parts may toggle
      if (parts() < 0.5) s.ring = !s.ring;
      if (parts() < 0.4) s.curves = !s.curves;
      if (parts() < 0.4) s.scope = !s.scope;
    },
    /** A section of `type` (intro, build, drop, break): the next form (unless `form` is false: the
     * life did not take it), and the parts it stages. */
    onSection(type = 'build', form = true) {
      if (form) heroTo(bagNext(bags.form, FORM_IDS, rng, s.form));
      s.ring = type !== 'intro' || parts() < 0.5;
      s.curves = parts() < 0.6 || type === 'drop';
      s.scope = type === 'drop' || (type === 'build' ? parts() < 0.7 : parts() < 0.3);
    },
    /** The life's dissolve on or off: a wire form is drawn as the EQ sphere's motes meanwhile. */
    setMote(on) {
      s.mote = on;
      if (on && s.form <= 1) {
        s.pqA = 0;
        s.pqB = 0;
        s.pqT = 1;
      }
    },
    /** Go to the lattice (0) or the icosphere (1) when the hero is another form (a split). */
    wire(k) {
      if (s.form > 1) heroTo(k);
    },
    /** Go to form `f` at once (a test, the debug readout). */
    to(f) {
      heroTo(f);
    },
    /** The sculpture's form `k`, with parameters from the seed's stream, no morph running. */
    sculpt(k) {
      s.shA = k;
      s.kA = kFor(k, rng);
      s.mt = 0;
      s.scM = -1;
    },
    step(sdt) {
      const k = ease(sdt, HERO.weightRate);
      const t = targets();
      for (let i = 0; i < 4; i++) s.w[i] += (t[i] - s.w[i]) * k;
      s.gly += ((s.form === 7 ? 1 : 0) - s.gly) * k;
      s.rw += ((s.ring ? 1 : 0) - s.rw) * k;
      s.rcw += ((s.curves ? 1 : 0) - s.rcw) * k;
      s.sw += ((s.scope ? 1 : 0) - s.sw) * k;
      s.pqT = Math.min(1, s.pqT + sdt / HERO.eqMorphS);
      if (s.scM >= 0) {
        s.scM += sdt / HERO.sculptMorphS;
        s.mt = clamp(s.scM);
        if (s.scM >= 1) {
          s.shA = s.shB;
          s.kA = s.kB;
          s.mt = 0;
          s.scM = -1;
        }
      }
    },
    /** All the weights at their targets and no morph running (a frame read from rest). */
    settle() {
      s.w = targets();
      s.gly = s.form === 7 ? 1 : 0;
      s.rw = s.ring ? 1 : 0;
      s.rcw = s.curves ? 1 : 0;
      s.sw = s.scope ? 1 : 0;
      s.pqT = 1;
      s.pqA = s.pqB;
    },
  };
}

/** A morph trigger read off `u.morph` (the director's toggle, eased): it fires when the number
 * crosses the middle in either direction, with a little hysteresis. `sample(v)` returns 1 or 0. */
export function createMorphWatch() {
  let side = null;
  return {
    sample(v) {
      if (!Number.isFinite(v)) return 0;
      if (side === null) {
        side = v > 0.5 ? 1 : 0;
        return 0;
      }
      if (side === 0 && v > 0.5 + HERO.morphSide) {
        side = 1;
        return 1;
      }
      if (side === 1 && v < 0.5 - HERO.morphSide) {
        side = 0;
        return 1;
      }
      return 0;
    },
    reset() {
      side = null;
    },
  };
}

/** Kick, snare and hat envelopes from the band numbers `u` (bass, mid, high), for a frame that
 * carries no director: an onset over a slow mean starts an envelope, at most one a 0.2 s (hats
 * 0.07 s). `step(dt, u)` returns `{ kick, snare, hat, hits }`. */
export function createGrooveWatch() {
  const gap = [0.2, 0.2, 0.07];
  const decay = [6, 6, 16];
  const hits = [0, 0, 0];
  const h = [0, 1, 2].map(() => ({ since: 9, mean: 0, amp: 0 }));
  const out = { kick: 0, snare: 0, hat: 0, hits };
  return {
    step(dt, u, bpm = 120) {
      const src = [u.bass, u.mid, u.high];
      for (let i = 0; i < 3; i++) {
        const e = h[i];
        e.since += dt;
        const v = Number.isFinite(src[i]) ? src[i] : 0;
        const onset = v - e.mean;
        e.mean += (v - e.mean) * ease(dt, 3);
        if (onset > 0.09 && e.since > gap[i]) {
          e.since = 0;
          e.amp = clamp(onset * 3);
          hits[i]++;
        }
      }
      const env = (e, k) => e.amp * smooth(0, 0.035, e.since) * Math.exp(-e.since * k);
      out.kick = env(h[0], (3 * bpm) / 60);
      out.snare = env(h[1], decay[1]);
      out.hat = env(h[2], decay[2]);
      return out;
    },
  };
}

const FLAT = Object.freeze({ height: () => 0, riverX: () => 0 });

/**
 * The hero's placement and deformation numbers. `step(input)`: `dt` and `sdt` (the page's seconds
 * and the rig's scaled ones), `u` (the rig's numbers), `cam` `{ x, y, z, fov, aspect }` with the
 * camera's `right`, `up` and `forward` vectors, `terrain`, `director` (its state or null),
 * `events` (this step's, or null), `snap`. Returns the live object (the same one each time): `pos`,
 * `hs` (size), `rotX`, `rotY`, `tw`, `bd`, `ex`, `kk`, `sn`, `ht`, `hsd`, `burst`, `bursts`,
 * `swarmKick`.
 */
export function createHeroState(seed) {
  const rng = mulberry(hashStr(`hero-state:${seed}`));
  const plan = createHeroPlan(seed);
  const morphs = createMorphWatch();
  const groove = createGrooveWatch();
  const life = createLife(seed);
  const wander = rng() * TAU;
  const own = {
    bal: 0, hs: 2, hy: null, rotY: rng() * TAU, rotX: 0, rOff: 0, rTgt: 0, bdS: 1, bdA: 0,
    bar: -1, exB: -9, burst: 0, bursts: 0, beat: 0, lastTime: null, peakSeen: 0, pulse: 0,
    // the section's presence and composition: its name and count, the draws (a share for
    // the presence, an offset across and up in half frames, the distance factor), eased
    sec: '', cnt: -1, pu: 0, tx: 0, ty: 0, tf: 1, pres: 1, ox: 0, oy: 0, of: 1,
    lens: 1, rush: 0, reach: 0, lift: 0, near: 1, grown: 1,
  };
  const dv = [0, 0, 0];
  const basis = { right: null, up: null, forward: null, fov: 55, aspect: 1.6, size: 0 };
  const view = { x: 0, y: 0, on: 1, r: 0 };
  const moments = [];
  const out = {
    pos: [0, 5, -20], hs: 2, rotX: 0, rotY: 0, tw: 0, bd: 0, ex: 0, kk: 0, sn: 0, ht: 0, hsd: 0,
    burst: 0, bursts: 0, swarmKick: 0, pulse: 0, lift: 0, section: 'build', energy: 0.3,
    life: life.s, show: 1, fit: 1, pres: 1,
  };

  return {
    plan,
    life,
    own,
    out,
    step(input) {
      const { dt, sdt, u, cam, director = null, snap = false } = input;
      // a probe or a still is the whole sphere (`rest`); a live frame, a first one or a resumed
      // tab's (dt 0), keeps the life where it is
      const rest = input.rest ?? snap;
      // a frame with a director has its events (none this step: an empty list); only a frame
      // without one reads the triggers off the numbers
      const events = input.events ?? (director ? [] : null);
      const terrain = input.terrain ?? FLAT;
      const calm = u.calm > 0.5;
      const am = calm ? 0.3 : 1;
      const loud = Number.isFinite(u.loud) ? u.loud : 0.35;
      const bass = Number.isFinite(u.bass) ? u.bass : 0.3;

      // the director's numbers, or the band numbers' own
      let g;
      let beat;
      let section;
      if (director) {
        // (a part the caller left out is still, never nothing)
        g = { kick: 0, snare: 0, hat: 0, energy: 0.3, bar: 0, down: 0, ...director.groove };
        g.hits = director.hits ?? [0, 0, 0];
        beat = director.beat ?? 0;
        section = director.section;
      } else {
        const w = groove.step(dt, u);
        g = {
          kick: w.kick, snare: w.snare, hat: w.hat, hits: w.hits,
          energy: clamp(loud * 1.6),
        };
        beat = own.beat + (dt * 120) / 60;
        section = loud > 0.5 ? 'drop' : loud < 0.22 ? 'break' : 'build';
      }
      own.beat = beat;

      // the triggers: the director's events, else the numbers' own. Each is a moment the life
      // may take (a peak, a jump of the flux, a section), never a clock of the hero's own; an
      // explore effect (`explore`) is always taken
      let nm = 0;
      const peakNow = Number.isFinite(u.peak) ? u.peak : 0;
      if (events) {
        for (const e of events) {
          if (e.type === 'morph') moments[nm++] = ['morph', section, e.explore === true];
          if (e.type === 'peak') moments[nm++] = ['peak', section, false];
          if (e.type === 'section') {
            const type = e.section ?? section;
            moments[nm++] = ['section', type, false];
          }
        }
      } else {
        if (morphs.sample(u.morph)) moments[nm++] = ['morph', section, false];
        if (own.peakSeen <= 0.9 && peakNow > 0.9) moments[nm++] = ['peak', section, false];
      }
      // the peak's pulse is a flash, never in Calm; no limit. With the director's events it rides
      // every peak event that flashes (`flash`, as the beacons and the post chain read it). Without
      // them it pulses on the peak's rising edge.
      if (!snap && !calm) {
        if (events) {
          if (events.some((e) => e.type === 'peak' && e.flash === true)) own.pulse = 1;
        } else if (own.peakSeen <= 0.9 && peakNow > 0.9) {
          own.pulse = 1;
        }
      }
      own.peakSeen = peakNow;
      own.pulse *= Math.exp(-sdt * 3);
      own.burst = 0;
      const E0 = clamp(Number.isFinite(g.energy) ? g.energy : 0.3);
      const act = life.act;
      if (!snap) {
        for (let i = 0; i < nm; i++) {
          const [kind, type, forced] = moments[i];
          const was = plan.state.changes;
          if (forced) life.force(kind);
          else life.moment(kind, type, E0, calm);
          if (act.wire >= 0) plan.wire(act.wire);
          if (act.burst && !calm) own.burst = 1;
          act.burst = 0;
          if (kind === 'section') {
            plan.onSection(type, act.form === 1 || forced);
            if (!calm) {
              own.burst = 1;
              own.exB = beat;
            }
          } else if (act.form === 1) {
            plan.onMorph();
          }
          act.form = 0;
          act.wire = -1;
          if (plan.state.changes !== was && !calm) own.burst = 1;
        }
      }
      if (rest) {
        life.settle();
        plan.setMote(false);
        plan.settle();
      } else if (snap) {
        life.step({ sdt: 0, energy: E0, flux: u.flux, calm });
        plan.setMote(life.s.moting);
        plan.settle();
      } else {
        life.step({ sdt, energy: E0, flux: u.flux, calm });
        if (act.wire >= 0) plan.wire(act.wire);
        if (act.form) {
          const was = plan.state.changes;
          plan.onMorph();
          if (plan.state.changes !== was && !calm) own.burst = 1;
        }
        if (act.burst && !calm) own.burst = 1;
        act.form = 0;
        act.wire = -1;
        act.burst = 0;
        plan.setMote(life.s.moting);
        if (own.burst) own.bursts++;
        plan.step(sdt);
      }

      // the size, the balance and the height
      // the presence and the composition: a section draws whether the sphere is there (about
      // half of them it is not: it fades out and in, never pops), where it stands (centred,
      // off to a side or up and down) and how far; a still, a probe and Still show it whole
      // and centred, Calm half as much. While the wheel of drops is called, which goes round it
      // (./drops.js), it is there: it comes back as fast as a drop comes, and then leaves as ever
      const sections = director?.sections ?? 0;
      const still = (u.light ?? 1) <= 0.01;
      const live = !rest && !snap && !still && director !== null;
      if (section !== own.sec || sections !== own.cnt) {
        drawComposition(own, seed, section, sections);
      }
      const away = live && !input.wheel && own.pu < HERO.absent * (calm ? 0.5 : 1);
      const cmp = live ? (calm ? 0.5 : 1) : 0;
      if (input.drop && live && !calm) {
        own.rush = 1;
        own.tf = 1;
      }
      const haste = HERO.rushRate * own.rush;
      const fadeK = live ? ease(dt, HERO.fadeRate) : 1;
      const back = input.wheel && live ? ease(dt, HERO.fadeRate + haste) : fadeK;
      own.pres += ((away ? 0 : 1) - own.pres) * back;
      own.ox += (own.tx * cmp - own.ox) * fadeK;
      own.oy += (own.ty * cmp - own.oy) * fadeK;
      own.of += (1 + (own.tf - 1) * cmp - own.of) * (live ? ease(dt, HERO.fadeRate + haste) : 1);
      const sizeBase = HERO.size[own.rush > 0.35 ? 'drop' : section] ?? HERO.size.build;
      const sizeT = calm ? clamp(sizeBase, 1.2, 2.4) : sizeBase;
      own.hs = snap || own.hy === null ? sizeT : own.hs + (sizeT - own.hs) * ease(sdt, 0.5 + haste);
      own.rush *= Math.exp(-sdt / HERO.rushS);
      const hs = own.hs * (0.85 + 0.35 * loud) * (1 + 0.05 * bass);
      const wal = ((u.r ?? 0) - (u.l ?? 0)) / ((u.l ?? 0) + (u.r ?? 0) + 0.05);
      own.bal += (wal - own.bal) * (snap ? 1 : ease(dt, 2));
      // the flight's own place: a drag's swing moves the camera round the hero, never the hero
      const cz = cam.anchorZ ?? cam.z;
      const cy = cam.anchorY ?? cam.y;
      const az = cz - (15 + 4 * own.hs);
      // the hero keeps to the flight line
      const hx = (terrain.flightX ?? terrain.riverX)(az);
      const gy = Math.max(terrain.height(hx, az), 0);
      // in a tube the anchor is the axis' height: the sphere floats on it, not on the tube's floor
      const floor = Math.max(gy + 1.6 + hs * 1.25, cy * 0.35 + hs * 1.1 + 1.5);
      const hyT = (terrain.tube ? cy - 1 : floor)
        + ((u.cent ?? 0.4) - 0.45) * hs * 1.8 + hs * 0.3;
      own.hy = own.hy === null || snap ? hyT : own.hy + (hyT - own.hy) * ease(dt, 1.2);
      const lean = own.bal * hs * 0.6;
      // what sets it aside or lifts it is the level view's right and up, so a
      // camera that turns over leaves it where it floats
      const lr = cam.levelRight ?? cam.right;
      const lu = cam.levelUp ?? cam.up;
      const pos = [
        hx + lr[0] * lean, own.hy + lr[1] * lean, az + lr[2] * lean,
      ];

      // the dance: a wander in the centre third, a push toward the camera on each kick, a turn
      // on each bar
      const dx = pos[0] - cam.x;
      const dy = pos[1] - cam.y;
      const dz = pos[2] - cam.z;
      const dist = Math.max(8, Math.hypot(dx, dy, dz));
      const th = Math.tan((cam.fov * Math.PI) / 360);
      // (on edge the picture is as wide as it was tall: what is set aside keeps inside the
      // shorter of the two)
      const edge = (cam.turned ?? 0) * (cam.turned ?? 0);
      const short = dist * th * Math.min(cam.aspect, 1);
      const hw = dist * th * cam.aspect + (short - dist * th * cam.aspect) * edge;
      const hv = dist * th + (short - dist * th) * edge;
      const E = g.energy;
      const side = clamp(
        hw * 0.2 * (0.75 * Math.sin((TAU * beat) / 16 + wander)
          + 0.25 * Math.sin((TAU * beat) / 40 + 1.3)) * am * (0.5 + 0.5 * E),
        -hw * 0.3, hw * 0.3,
      );
      const rise = hv * 0.12 * Math.sin((TAU * beat) / 24 + wander * 1.7) * am;
      const push = Math.min(dist * 0.32, g.kick * (5 + 3.4 * own.hs) * (0.45 + 0.55 * E) * am);
      const eb = beat - own.exB;
      let ex = calm || eb < 0 || eb > HERO.burstBeats
        ? 0 : smooth(0, 0.4, eb) * (1 - smooth(1, 2.9, eb));
      ex *= clamp(3.2 / hs, 0.5, 1);
      const fwd = cam.forward;
      const pull = push * (1 - 0.85 * ex);
      pos[0] += lr[0] * side + lu[0] * rise - fwd[0] * pull;
      pos[1] += lr[1] * side + lu[1] * rise - fwd[1] * pull;
      pos[2] += lr[2] * side + lu[2] * rise - fwd[2] * pull;

      // the composition: off to a side, up or down, further along the view
      if (own.ox !== 0 || own.oy !== 0 || own.of !== 1) {
        const lx = own.ox * hw;
        const ly = own.oy * hv;
        const lf = dist * (own.of - 1);
        pos[0] += lr[0] * lx + lu[0] * ly + fwd[0] * lf;
        pos[1] += lr[1] * lx + lu[1] * ly + fwd[1] * lf;
        pos[2] += lr[2] * lx + lu[2] * ly + fwd[2] * lf;
      }
      // the lens (the edge below still holds what grows)
      const lens = clamp(th / Math.tan((HERO.lensFrom * Math.PI) / 360), 1, HERO.lensMost);
      own.lens = snap ? lens : own.lens + (lens - own.lens) * ease(sdt, HERO.lensRate);
      // arm's length: nearer along the flight (never along the look, which a drag turns), and
      // grown for what is left
      const off = Math.max(cz - pos[2] - fwd[2] * pull, 1);
      const part = own.rush > 0.35 ? 'drop' : section;
      const share = input.close ? 0 : input.beside ? HERO.beside : 1;
      // (an open shell counts a while longer than it lasts, so the body does not pump)
      const reach = calm || snap ? 0 : input.reach ?? 0;
      own.reach = Math.max(reach, own.reach + (reach - own.reach) * ease(sdt, 0.7));
      const whole = (1.25 * HERO.open) / Math.max(own.reach, 1);
      const seen = live ? Math.min((HERO.seen[part] ?? HERO.seen.build) * (calm ? 0.8 : 1)
        * (1 + HERO.seenLoud * (loud - 0.5)), whole) * share : 0;
      const lacks = (seen * off * th) / (1.25 * hs * own.lens);
      const near = clamp(1 / Math.max(lacks, 1), Math.min(HERO.near / off, 1), 1);
      const grown = clamp(lacks * near, 1, HERO.grow);
      const come = live ? ease(sdt, HERO.seenRate + haste) : 1;
      // (it comes at once and goes slowly)
      const go = live ? ease(sdt, HERO.goneRate * (input.close ? 3 : 1)) : 1;
      own.near += (near - own.near) * (near < own.near ? come : go);
      own.grown += (grown - own.grown) * (grown > own.grown ? come : go);
      if (own.near < 1) {
        const line = terrain.flightX ?? terrain.riverX;
        const z = cz + (pos[2] - cz) * own.near;
        pos[0] = line(z) + (pos[0] - line(pos[2])) * own.near;
        pos[1] = cy + (pos[1] - cy) * own.near;
        pos[2] = z;
      }
      const large = own.lens * own.grown;
      // wherever that is, it stays above the ground there (a view that looks down sets what is
      // further along it lower)
      const foot = Math.max(terrain.height(pos[0], pos[2]), 0) + 0.2 + hs * large * 1.05;
      const lift = terrain.tube ? 0 : Math.max(0, foot - pos[1]);
      own.lift = snap ? lift : own.lift + (lift - own.lift) * ease(sdt, 5);
      pos[1] += own.lift;
      // the frame's edge: the disc is kept whole inside the frame (the body shrinks as it
      // nears an edge and is gone by the time its centre leaves it), so it is never cut;
      // clip y is up, as `heroScreen` reads it
      dv[0] = pos[0] - cam.x;
      dv[1] = pos[1] - cam.y;
      dv[2] = pos[2] - cam.z;
      basis.right = cam.right;
      basis.up = cam.up;
      basis.forward = cam.forward;
      basis.fov = cam.fov;
      basis.aspect = cam.aspect;
      const ball = hs * large * own.reach;
      basis.size = 1;
      heroScreen(dv, basis, view);
      let fit = 0;
      if (view.on) {
        // the room to the nearest edge, in world units there
        const up = Math.max(1 - Math.abs(view.y), 0) / Math.max(view.r, 1e-6);
        const side = (Math.max(1 - Math.abs(view.x), 0) * cam.aspect) / Math.max(view.r, 1e-6);
        // an open shell reaches further than the disc, and it is a ball: whole while its centre is
        // a radius away from the planes the picture's edges lie in (a wide lens draws a ball
        // beside its middle longer toward the edge)
        const clear = Math.min(up / Math.hypot(1, th), side / Math.hypot(1, th * cam.aspect));
        fit = clamp(Math.min(
          Math.min(up, side) / Math.max(hs * large * HERO.discK, 1e-6),
          clear / Math.max(ball, 1e-6),
        ), 0, 1);
      }

      const bar = Math.floor(beat / 4);
      if (bar !== own.bar) {
        if (own.bar >= 0 && !calm && !snap) {
          own.rTgt += 0.3 + 0.45 * E;
          own.bdS = -own.bdS;
          own.bdA = 1;
        }
        own.bar = bar;
      }
      own.rOff += (own.rTgt - own.rOff) * ease(dt, 7);
      own.bdA *= Math.exp(-dt * 1.5);
      own.rotY += sdt * 0.2 * (1 + loud);

      out.pos = pos;
      out.fit = fit;
      out.pres = own.pres;
      out.show = own.pres * fit;
      out.hs = Math.max(hs * large * out.show, 1e-4);
      out.rotY = own.rotY + own.rOff;
      out.rotX = 0.25 * Math.sin((u.time ?? 0) * 0.1);
      out.tw = (1.15 * E * Math.sin((TAU * beat) / 8)) * (calm ? 0.25 : 1);
      out.bd = calm ? 0 : own.bdS * own.bdA * (0.35 + 0.65 * E);
      out.ex = ex;
      out.kk = g.kick * am;
      out.sn = g.snare * am;
      out.ht = g.hat * am;
      out.hsd = (g.hits?.[1] ?? 0) % 1000;
      out.burst = own.burst;
      out.bursts = own.bursts;
      out.pulse = own.pulse;
      out.swarmKick = g.kick * am;
      out.lift = E * am;
      out.section = section;
      out.energy = E;
      return out;
    },
  };
}

/**
 * The keys of the EQ forms' `n` particles (four numbers each: `u` along the form, a random
 * number, the index's parity, the golden angle of the index), shuffled so that the first `k` of
 * them are an even thinning of the whole. Flat xyzw array.
 */
export function eqTables(n, seed) {
  const rng = mulberry(hashStr(`eq:${seed}`));
  const random = new Float32Array(n);
  for (let i = 0; i < n; i++) random[i] = rng();
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const kept = order[i];
    order[i] = order[j];
    order[j] = kept;
  }
  const q = new Float32Array(n * 4);
  for (let to = 0; to < n; to++) {
    const i = order[to];
    q[to * 4] = (i + 0.5) / n;
    q[to * 4 + 1] = random[i];
    q[to * 4 + 2] = i % 2;
    q[to * 4 + 3] = (i * 2.399963) % TAU;
  }
  return { q };
}

/** The place of an EQ particle with keys `q` (`[u, random, parity, angle]`) on shape `k` (0
 * sphere, 1 torus, 2 cube, 3 helix, 4 spiral, 5 octahedron, 6 ringed ball, 7 hourglass, 8 wave
 * sheet, 9 trefoil): the CPU mirror of the compute pass's shapes. */
export function eqShape(k, q) {
  const [u, rn, parity, a] = q;
  const y = -1 + 2 * u;
  switch (k) {
    case 0: {
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      return [Math.cos(a) * rr * 1.25, y * 1.25, Math.sin(a) * rr * 1.25];
    }
    case 1: {
      const tb = fr(u * 233) * TAU;
      const r0 = 1.1 + 0.42 * Math.cos(tb);
      return [r0 * Math.cos(u * TAU), 0.42 * Math.sin(tb), r0 * Math.sin(u * TAU)];
    }
    case 2: {
      const pp = fr(u * 160) * 4;
      const side = Math.floor(pp);
      const f = fr(pp) * 2 - 1;
      return [[f, 1, -f, -1][side] * 0.95, y * 0.95, [-1, f, 1, -f][side] * 0.95];
    }
    case 3: {
      const ha = u * TAU * 4 + parity * Math.PI;
      const hr = 0.6 + (rn - 0.5) * 0.1;
      return [Math.cos(ha) * hr, y * 1.7, Math.sin(ha) * hr];
    }
    case 4: {
      const sr = Math.sqrt(u) * 1.8;
      const sa = u * TAU * 7 + (Math.floor(rn * 3) * TAU) / 3 + sr * 0.6;
      return [Math.cos(sa) * sr, (rn - 0.5) * 0.1 * (1.9 - sr), Math.sin(sa) * sr];
    }
    case 5: {
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      const d = [Math.cos(a) * rr, y, Math.sin(a) * rr];
      const k1 = 1.5 / (Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]));
      return [d[0] * k1, d[1] * k1, d[2] * k1];
    }
    case 6: {
      if (parity < 0.5) {
        const rr = Math.sqrt(Math.max(0, 1 - y * y));
        return [Math.cos(a) * rr * 0.5, y * 0.5, Math.sin(a) * rr * 0.5];
      }
      const R = 1 + rn * 0.75;
      return [Math.cos(a) * R, (fr(u * 37) - 0.5) * 0.05, Math.sin(a) * R];
    }
    case 7: {
      const r = 0.1 + 0.95 * Math.abs(y);
      return [Math.cos(a) * r, y * 1.4, Math.sin(a) * r];
    }
    case 8: {
      const x = (rn * 2 - 1) * 1.6;
      const z = (fr(u * 97) * 2 - 1) * 1.6;
      return [x, 0.3 * Math.sin(x * 2.6) * Math.cos(z * 2.6), z];
    }
    default: {
      const b = u * TAU;
      const c = [
        Math.sin(b) + 2 * Math.sin(2 * b), Math.cos(b) - 2 * Math.cos(2 * b), -Math.sin(3 * b),
      ];
      return [
        c[0] * 0.36 + Math.cos(a) * 0.12, c[1] * 0.36 + Math.sin(a) * 0.12,
        c[2] * 0.36 + (rn * 2 - 1) * 0.12,
      ];
    }
  }
}

/** The sculpture's `n` random keys (four numbers each). */
export function sculptKeys(n, seed) {
  const rng = mulberry(hashStr(`sculpt:${seed}`));
  const a = new Float32Array(n * 4);
  for (let i = 0; i < a.length; i++) a[i] = rng();
  return a;
}

// ------------------------------------------------------------------------------------------------
// the shading: TSL graphs, built once per layer

/** The hero's uniforms, the same on every pass and material. */
function heroUniforms(T, S) {
  const f = (v = 0) => S.uniform(v);
  return {
    w: [f(1), f(0), f(0), f(0)],
    hs: f(2), lev: f(0), gly: f(0), pqA: f(0), pqB: f(0), pqT: f(1),
    tw: f(0), bd: f(0), ex: f(0), sn: f(0), ht: f(0), kk: f(0), hsd: f(0),
    shA: f(0), shB: f(0), mt: f(0), turb: f(0.8), open: f(0.5), bright: f(1.1),
    // the life: the children (x, y, z, size in the hero's units), how much of them is out, and
    // how far the sphere is scattered into motes
    kid: Array.from({ length: KID_MAX }, () => S.uniform(new T.Vector4())), kw: f(0), dis: f(0),
    kA: S.uniform(new T.Vector4()), kB: S.uniform(new T.Vector4()),
    camR: S.uniform(new T.Vector3(1, 0, 0)), hero: S.uniform(new T.Vector3()),
    rot: S.uniform(new T.Matrix3()),
    px: f(1), foc: f(600), focusD: f(20),
    rw: f(1), rcw: f(1), disc: f(0.8), sw: f(1), res: S.uniform(new T.Vector2(1280, 800)),
    scope: S.uniform(new T.Vector3()),
    fogD: f(HERO.fogD), peak: f(0), burst: f(0), dt: f(0), snap: f(1), active: [f(0), f(0)],
  };
}

/** The bars and the curve points (the scope's ribbon is scope.js's). */
export const INSTRUMENT = Object.freeze({ bars: 128, curves: 3, curvePoints: 180 });

/** The geometry data of both meshes, flat arrays. A quad is two corners across (`side` -1, +1) at
 * each of two places along; its four corners make two triangles. */
export function ringData() {
  const aR = [];
  const index = [];
  const quad = (a, b, c, e) => {
    const o = aR.length / 4;
    aR.push(...a, ...b, ...c, ...e);
    index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
  };
  for (let i = 0; i < INSTRUMENT.bars; i++) {
    const u = (i + 0.5) / INSTRUMENT.bars;
    quad([0, u, -1, 0], [0, u, 1, 0], [0, u, -1, 1], [0, u, 1, 1]);
  }
  for (let b = 0; b < INSTRUMENT.curves; b++) {
    for (let j = 0; j < INSTRUMENT.curvePoints; j++) {
      const u0 = j / INSTRUMENT.curvePoints;
      const u1 = (j + 1) / INSTRUMENT.curvePoints;
      quad([1, u0, -1, b], [1, u0, 1, b], [1, u1, -1, b], [1, u1, 1, b]);
    }
  }
  quad([2, 0, -1, 0], [2, 1, -1, 0], [2, 0, 1, 0], [2, 1, 1, 0]);
  return { aR: new Float32Array(aR), index: new Uint32Array(index) };
}

/** The hero's place on screen as the scope reads it: `{ x, y, on, r }` in clip units from the
 * camera's basis (`right`, `up`, `forward`: the view's axes) and the hero's offset `d` from the
 * camera; `on` is 1 in front of the camera, else 0; `r` is the radius of a sphere of `size` world
 * units there, in clip y units (0 without a size). It fills `out` (a new object by default). */
export function heroScreen(d, {
  right, up, forward, fov, aspect, size = 0,
}, out = {}) {
  const depth = d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2];
  const th = Math.tan((fov * Math.PI) / 360);
  const w = Math.max(Math.abs(depth), 0.1);
  out.x = (d[0] * right[0] + d[1] * right[1] + d[2] * right[2]) / (w * th * aspect);
  out.y = (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / (w * th);
  out.on = depth > 0 ? 1 : 0;
  out.r = size / (w * th);
  return out;
}

/** A colour's hue: its strongest channel at 1, and most of its white part (the least channel) taken
 * out. Two hues mixed pass through grey, and a palette's lights are pale. */
function clearHue(S, colour) {
  const top = S.max(S.max(colour.x, colour.y), S.max(colour.z, 0.001));
  const unit = colour.div(top);
  const white = S.min(S.min(unit.x, unit.y), unit.z).mul(0.8);
  return unit.sub(white).div(S.float(1).sub(white));
}

/**
 * The hero's instrument, two meshes: a ring of 128 spectrum bars, three band curves and a faint
 * disc in the plane facing the camera round the hero (type 0, 1, 2 of the ring's `aR`), and an
 * oscilloscope ribbon on screen (its vertices are scope.js's: the CPU lays the traces out each
 * draw, the shader only draws and colours them). `env`: `T`, `S`, `lib`, `u`, `h` the hero's
 * uniforms, `bandC`, `spec`, `fog`. Returns `{ ring, scope, ribbon }`, `ribbon` the numbers the
 * layer fills (scope.js `createRibbon`).
 */
export function heroInstrument({ T, S, lib, u, h, bandC, spec, fog }) {
  const {
    float, vec2, vec3, vec4, sin, cos, select, smoothstep, normalize, abs, floor, exp,
  } = S;
  const data = ringData();
  const geometry = (attribute, name, size, index, count) => {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute(name, new T.BufferAttribute(attribute, size));
    g.setIndex(new T.BufferAttribute(index, 1));
    return g;
  };
  const additive = (m) => {
    m.transparent = true;
    m.depthWrite = false;
    m.blending = T.AdditiveBlending;
    m.side = T.DoubleSide;
    return m;
  };

  // ---- the ring: type 0 spectrum bars (low at the bottom, high at the top, mirrored), type 1
  // three band curves, type 2 a translucent disc
  const ringMaterial = additive(new T.MeshBasicNodeMaterial());
  {
    const r = S.attribute('aR', 'vec4');
    const ty = r.x;
    const along = r.y;
    const sd = r.z;
    const e = r.w;
    const mirror = float(1).sub(abs(along.mul(2).sub(1)));
    // the lows wear the sphere's first hue, the highs the second, as the sound's trace does: half
    // of each would be grey, and more light than a stroke of 1.3 burns white
    const hue = (x) => clearHue(S, bandC(select(x.lessThan(0.5), float(0), float(1))));
    // the bars
    const sBar = spec(mirror);
    const aBar = along.mul(TAU).sub(Math.PI / 2);
    const dr = vec2(cos(aBar), sin(aBar));
    const pBar = dr.mul(e.mul(sBar.mul(1.25).add(0.05)).add(1.62))
      .add(vec2(dr.y.negate(), dr.x).mul(sd.mul(0.022)));
    const cBar = hue(mirror).mul(h.rw).mul(sBar.mul(1.1).add(0.2));
    // the band curves
    const b = floor(e.add(0.5));
    const f = b.add(mirror).div(3);
    const a1 = along.mul(TAU).sub(Math.PI / 2);
    const a2 = a1.add(0.02);
    const r0 = b.mul(0.34).add(2);
    const k = b.mul(0.3).add(1).mul(0.5);
    const f2 = b.add(1).sub(abs(along.add(0.0031831).mul(2).sub(1))).div(3);
    const q1 = vec2(cos(a1), sin(a1)).mul(r0.add(spec(f).mul(k)));
    const q2 = vec2(cos(a2), sin(a2)).mul(r0.add(spec(f2).mul(k)));
    const t = normalize(q2.sub(q1));
    const pCur = q1.add(vec2(t.y.negate(), t.x).mul(sd.mul(0.016)));
    const cCur = hue(b.mul(0.35).add(mirror.mul(0.3))).mul(h.rcw).mul(spec(f).add(0.25));
    // the disc
    const pDisc = vec2(along.mul(2).sub(1), sd).mul(2.75);
    const cDisc = hue(u.cent).mul(h.rcw).mul(h.disc);
    const p = select(ty.lessThan(0.5), pBar, select(ty.lessThan(1.5), pCur, pDisc));
    const c = select(ty.lessThan(0.5), cBar, select(ty.lessThan(1.5), cCur, cDisc));
    const mv = S.modelViewMatrix.mul(vec4(p, 0, 1));
    ringMaterial.positionNode = vec3(p, 0);
    const vC = S.varying(c.mul(fog(mv.z.negate())));
    const vP = S.varying(pDisc.div(2.75));
    const vT = S.varying(ty);
    const rr = S.length(vP);
    const disc = smoothstep(1, 0.93, rr).mul(smoothstep(0.55, 0.95, rr).mul(0.09).add(0.035));
    // a stroke covers what is behind it as far as it is bright, so it keeps its hue on a bright sky
    const stroke = select(vT.greaterThan(1.5), vC.mul(disc), vC).toVar();
    const bright = S.max(stroke.x, S.max(stroke.y, stroke.z)).toVar();
    ringMaterial.blending = T.NormalBlending;
    ringMaterial.colorNode = vec4(
      lib.finish(stroke.div(S.clamp(bright, 1e-3, 1)), u), S.min(bright, 1).mul(u.fade),
    );
  }
  const ring = new T.Mesh(
    geometry(data.aR, 'aR', 4, data.index, data.aR.length / 4), ringMaterial,
  );
  ring.frustumCulled = false;

  // ---- the scope: a ribbon in clip space, laid out by scope.js each draw (the vertices' clip
  // places, and each one's tone, alpha and side across the ribbon)
  const scopeMaterial = additive(new T.MeshBasicNodeMaterial());
  scopeMaterial.depthTest = false;
  const ribbon = createRibbon();
  {
    const p = S.attribute('aP', 'vec2');
    const c = S.attribute('aC', 'vec3');
    scopeMaterial.vertexNode = vec4(p, 0, 1);
    const level = u.loud.mul(0.8).add(0.45);
    // at rest (0.5) it has the first hue and its crests the second: half of each would be grey
    const col = clearHue(S, bandC(smoothstep(0.5, 0.75, c.x))).mul(1.2)
      .mul(h.sw).mul(c.y).mul(level).mul(h.scope.z);
    const vC = S.varying(col);
    const vX = S.varying(c.z);
    const ax = vX.mul(vX);
    // the stroke keeps its colour: the traces lie over each other, and more light would be white
    const m = exp(ax.mul(-26)).mul(0.62).add(exp(ax.mul(-4)).mul(0.17));
    scopeMaterial.colorNode = vec4(lib.finish(vC.mul(m), u), 1);
  }
  const scopeGeometry = new T.BufferGeometry();
  const attribute = (array, size) => new T.BufferAttribute(array, size)
    .setUsage(T.DynamicDrawUsage);
  scopeGeometry.setAttribute(
    'position', new T.BufferAttribute(new Float32Array(ribbon.count * 3), 3),
  );
  scopeGeometry.setAttribute('aP', attribute(ribbon.aP, 2));
  scopeGeometry.setAttribute('aC', attribute(ribbon.aC, 3));
  scopeGeometry.setIndex(new T.BufferAttribute(ribbon.index, 1));
  const scope = new T.Mesh(scopeGeometry, scopeMaterial);
  scope.frustumCulled = false;
  scope.renderOrder = 4;
  return { ring, scope, ribbon };
}
export const sphereKind = (ctx) => {
  const { T, S, lib, sprites, caps } = ctx;
  const u = ctx.u.to?.hero ?? ctx.u; // its cable's levels (layers.js)
  const { float, vec2, vec3, vec4, sin, cos, mix, clamp: sclamp, select, length, normalize } = S;
  const object = new T.Group();
  const h = heroUniforms(T, S);
  const counts = heroCounts({ q: 1, caps });
  const NEQ = counts.eq.max;
  const NSC = counts.sculpt.max;

  // ---- shared pieces of the shading
  const rot2 = (a, x, y) => {
    const c = cos(a);
    const s = sin(a);
    return vec2(c.mul(x).add(s.mul(y)), s.negate().mul(x).add(c.mul(y)));
  };
  const U = shellUniforms(T, S);
  /** The body deform: the kick squashes and pumps, a twist about the vertical, a bend. */
  const deform = (p) => {
    const q = vec3(
      p.x.mul(h.kk.mul(0.34).add(1)), p.y.mul(float(1).sub(h.kk.mul(0.3))),
      p.z.mul(h.kk.mul(0.34).add(1)),
    );
    const a = rot2(q.y.mul(h.tw), q.x, q.z);
    const b = rot2(h.bd.mul(q.y).mul(0.75), a.x, q.y);
    return vec3(b.x, b.y, a.y);
  };
  const nz3 = (p) => vec3(
    lib.vn(p), lib.vn(p.add(vec3(31.7, 11.3, 0))), lib.vn(p.add(vec3(5.1, 47.3, 19.9))),
  ).sub(0.5);
  const spec = (x) => ctx.audio.spectrum(S.int(sclamp(x, 0, 1).mul(62.7).add(0.5)));
  const bandC = (x) => {
    const c = sclamp(x, 0, 1);
    const c0 = u.colA.mul(1.5);
    const c2 = u.colB.mul(1.5);
    const c1 = mix(u.colA, u.colB, 0.5).mul(1.5);
    return select(c.lessThan(0.5), mix(c0, c1, c.mul(2)), mix(c1, c2, c.mul(2).sub(1)));
  };
  const palette = (x) => {
    const t = S.fract(x).mul(4);
    const f = S.fract(t);
    const e = f.mul(f).mul(float(3).sub(f.mul(2)));
    const a = u.colA;
    const m = mix(u.colA, u.colB, 0.5);
    const b = u.colB;
    return select(t.lessThan(1), mix(a, m, e), select(t.lessThan(2), mix(m, b, e),
      select(t.lessThan(3), mix(b, m, e), mix(m, a, e))));
  };
  const fog = (z) => S.exp(z.mul(h.fogD).mul(-0.4));

  // ---- the sculpture's fifteen forms: each `(P, t, K) => vec4(place, colour parameter)`
  const sph = (a, b) => {
    const th = a.mul(TAU);
    const c = float(1).sub(b.mul(2));
    const s = S.sqrt(S.max(float(0), float(1).sub(c.mul(c))));
    return vec3(s.mul(cos(th)), c, s.mul(sin(th)));
  };
  const kc = (a, p, q) => {
    const r = cos(q.mul(a)).add(2);
    return vec3(
      r.mul(cos(p.mul(a))), sin(q.mul(a)).negate().mul(1.1), r.mul(sin(p.mul(a))),
    ).mul(0.5);
  };
  const knot = (P, t, K) => {
    const a = S.fract(P.x.add(t.mul(0.035).mul(P.z.add(0.4)))).mul(TAU);
    const c = kc(a, K.x, K.y);
    const T0 = normalize(kc(a.add(0.01), K.x, K.y).sub(c));
    const n1 = normalize(S.cross(T0, vec3(0.31, 0.83, 0.47)));
    const n2 = S.cross(T0, n1);
    const ang = P.y.mul(TAU).add(t.mul(0.3));
    const ct = P.x.add(sin(ang).mul(0.08));
    const p = c.add(n1.mul(cos(ang)).add(n2.mul(sin(ang))).mul(0.26).mul(P.z.mul(0.2).add(0.8)));
    return vec4(p, ct);
  };
  const gy = (p) => S.dot(sin(p), cos(p.yzx));
  const gyroid = (P, t, K) => {
    const k = K.x;
    const o = vec3(t.mul(0.12), t.mul(0.07), t.mul(-0.05));
    let p = sph(P.x, P.y).mul(1.6).mul(S.pow(P.z, 0.33)).mul(k).add(o);
    for (let n = 0; n < 4; n++) {
      const g = cos(p).mul(cos(p.yzx)).sub(sin(p.zxy).mul(sin(p)));
      p = p.sub(g.mul(gy(p)).div(S.max(S.dot(g, g), 0.1)));
    }
    const cell = S.floor(p.add(1.5708).div(3.1416));
    p = p.sub(o).div(k);
    const L = length(p);
    p = p.mul(S.min(float(1), float(1.65).div(L)));
    const ct = L.mul(0.28).add(P.w.mul(0.1)).add(S.mod(cell.x.add(cell.y).add(cell.z), 2).mul(0.5));
    return vec4(p, ct);
  };
  const galaxy = (P, t, K) => {
    const core = vec4(
      sph(P.x, P.y).mul(0.42).mul(S.pow(P.z, 0.6)).mul(vec3(1, 0.55, 1)), P.z.mul(0.1).add(0.04),
    );
    const arms = K.x;
    const arm = S.floor(S.fract(P.w.mul(7.31)).mul(arms));
    const r = S.pow(P.x, 0.8).mul(1.75).add(0.12);
    const a = arm.div(arms).mul(TAU).add(S.log(r.add(0.3)).mul(K.y).mul(1.6))
      .add(P.y.sub(0.5).mul(1.1).div(r.add(0.5))).sub(t.mul(0.3).div(r.add(0.4)));
    const ct = r.mul(0.35).add(arm.mul(0.13)).add(P.z.mul(0.05));
    const spiral = vec4(
      cos(a).mul(r), P.z.sub(0.5).mul(0.2).mul(S.exp(r.mul(-1.2))), sin(a).mul(r), ct,
    );
    return select(P.w.greaterThan(0.88), core, spiral);
  };
  const lotus = (P, t, K) => {
    const L = S.floor(P.w.mul(4));
    const th = P.x.mul(TAU).add(L.mul(0.37)).add(t.mul(0.05));
    const pr = S.pow(S.abs(cos(K.x.mul(th).mul(0.5))), L.mul(0.25).add(0.6));
    const v = S.sqrt(P.y);
    const op = sclamp(h.open.sub(L.mul(0.12)), 0, 1);
    const R = float(1.75).sub(L.mul(0.32)).mul(pr).mul(v).mul(op.mul(0.55).add(0.45));
    const ct = L.mul(0.22).add(v.mul(0.35));
    const y = v.mul(v).mul(float(1).sub(op)).mul(float(1.5).sub(L.mul(0.2))).add(L.mul(0.18))
      .sub(0.55).add(P.z.sub(0.5).mul(0.025)).add(pr.mul(v).mul(0.2).mul(op));
    return vec4(cos(th).mul(R), y, sin(th).mul(R), ct);
  };
  const lj = (a, d, t, K) => vec3(
    sin(K.x.mul(a).add(d).add(t.mul(0.1))), sin(K.y.mul(a).add(d.mul(0.5))),
    sin(K.z.mul(a).add(d.mul(1.3)).add(1.57)),
  ).mul(1.5);
  const lissajous = (P, t, K) => {
    const k = S.floor(P.w.mul(14));
    const a = S.fract(P.x.add(t.mul(0.025))).mul(TAU);
    const d = k.mul(0.17);
    const c = lj(a, d, t, K);
    const T0 = normalize(lj(a.add(0.01), d, t, K).sub(c));
    const n = normalize(S.cross(T0, vec3(0.2, 1, 0.1)));
    return vec4(c.add(n.mul(P.y.sub(0.5)).mul(0.14)), k.div(14).mul(0.6).add(P.x.mul(0.4)));
  };
  const sf = (a, K, n1) => S.pow(
    S.pow(S.abs(cos(K.x.mul(a).mul(0.25))), K.z).add(S.pow(S.abs(sin(K.x.mul(a).mul(0.25))), K.w)),
    float(-1).div(n1),
  );
  const superformula = (P, t, K) => {
    const th = P.x.mul(TAU).sub(Math.PI);
    const ph = P.y.mul(Math.PI).sub(Math.PI * 0.5);
    const n1 = K.y.mul(sin(t.mul(0.4)).mul(0.35).add(1));
    const r1 = sf(th, K, n1);
    const r2 = sf(ph, K, n1);
    const p = vec3(
      r1.mul(cos(th)).mul(r2).mul(cos(ph)), r2.mul(sin(ph)), r1.mul(sin(th)).mul(r2).mul(cos(ph)),
    ).mul(1.6);
    const L = length(p);
    const fit = S.min(float(1), float(1.9).div(S.max(L, 0.01)));
    return vec4(p.mul(fit), L.mul(0.35).add(P.y.mul(0.4)));
  };
  const helix = (P, t, K) => {
    const st = S.step(0.4, P.w);
    const y1 = P.x.sub(0.5).mul(4.4);
    const a1 = y1.mul(K.x).add(t.mul(0.5)).add(st.mul(Math.PI));
    const strand = vec4(
      vec3(cos(a1).mul(0.75), y1, sin(a1).mul(0.75)).add(sph(P.y, P.z).mul(0.07)),
      st.mul(0.5).add(P.x.mul(0.25)),
    );
    const q = S.floor(P.x.mul(30));
    const y2 = q.add(0.5).div(30).sub(0.5).mul(4.4);
    const a2 = y2.mul(K.x).add(t.mul(0.5));
    const e = vec3(cos(a2).mul(0.75), y2, sin(a2).mul(0.75));
    const rung = vec4(
      mix(e, vec3(e.x.negate(), y2, e.z.negate()), P.y).add(P.z.sub(0.5).mul(0.03)),
      lib.h11(q.mul(7.31)).mul(0.5).add(0.25),
    );
    return select(P.w.lessThan(0.8), strand, rung);
  };
  const moebius = (P, t, K) => {
    const a = P.x.mul(TAU);
    const w = P.y.sub(0.5);
    const hh = a.mul(K.x).mul(0.5).add(t.mul(0.25));
    const c = cos(hh);
    const R = w.mul(c).add(1.35);
    return vec4(
      R.mul(cos(a)), w.mul(sin(hh)).add(P.z.sub(0.5).mul(0.03)), R.mul(sin(a)),
      P.x.add(P.y.mul(0.25)),
    );
  };
  const nova = (P, t) => {
    const dr = sph(S.floor(P.x.mul(24)).add(0.5).div(24), S.floor(P.y.mul(12)).add(0.5).div(12));
    const r = S.fract(P.z.add(t.mul(0.15))).mul(2).add(0.3);
    const rays = vec4(dr.mul(r), r.mul(0.3));
    const d = sph(P.x, P.y);
    const k = S.floor(P.w.sub(0.3).div(0.15));
    const ph = S.fract(t.mul(0.1).add(k.div(3)));
    const shell = vec4(
      d.mul(ph.mul(1.9).add(0.35).add(P.z.sub(0.5).mul(0.04))),
      k.mul(0.2).add(0.2).add(ph.mul(0.3)),
    );
    const heart = vec4(d.mul(0.38).mul(S.pow(P.z, 0.5)), P.z.mul(0.08).add(0.02));
    return select(P.w.lessThan(0.3), rays, select(P.w.lessThan(0.75), shell, heart));
  };
  const fc = (g, t) => vec3(
    sin(t.mul(1.1).add(g.mul(1.3))).mul(1.3), sin(t.mul(0.8).add(g.mul(2.1))).mul(0.75),
    cos(t.mul(0.9).add(g.mul(0.7))).mul(1.3),
  );
  const swarmForm = (P, t) => {
    const g = S.floor(P.w.mul(7));
    const tt = t.mul(0.45).add(g.mul(1.7));
    const c = fc(g, tt);
    const hd = normalize(c.sub(fc(g, tt.sub(0.15))).add(1e-4));
    let o = nz3(P.xyz.mul(4).add(vec3(0, t.mul(0.25), g))).mul(0.9)
      .add(sph(P.x, P.y).mul(0.18).mul(P.z));
    o = o.add(hd.mul(S.dot(o, hd)).mul(1.8));
    return vec4(c.add(o.mul(0.55)), g.div(7).add(P.z.mul(0.1)));
  };
  // a point on the Hopf fibration: the fibre through a quantised point of the sphere, projected
  const hopf = (P, t, K) => {
    const c = float(1).sub(S.floor(P.y.mul(14)).add(0.5).div(14).mul(2));
    const phi = S.floor(P.x.mul(28)).add(0.5).div(28).mul(TAU);
    const psi = P.z.mul(TAU).add(t.mul(0.2));
    const ca = S.sqrt(S.max(float(0), c.add(1).mul(0.5)));
    const sa = S.sqrt(S.max(float(0), float(1).sub(c).mul(0.5)));
    const x4 = sa.mul(sin(psi.add(phi)));
    const p = vec3(ca.mul(cos(psi)), ca.mul(sin(psi)), sa.mul(cos(psi.add(phi))))
      .div(S.max(float(1).sub(x4), 0.18)).mul(K.x);
    const fit = S.min(float(1), float(1.9).div(S.max(length(p), 0.01)));
    return vec4(p.mul(fit), float(1).sub(c).mul(0.35).add(P.w.mul(0.1)));
  };
  const vortex = (P, t, K) => {
    const hgt = P.x;
    const r = hgt.mul(hgt).mul(1.55).add(0.12).mul(P.z.mul(0.4).add(0.8));
    const a = P.y.mul(TAU).add(hgt.mul(K.x).mul(3)).add(t.mul(float(1.1).sub(hgt).mul(0.7)));
    return vec4(
      cos(a).mul(r), hgt.sub(0.5).mul(3.2), sin(a).mul(r), hgt.mul(0.8).add(P.w.mul(0.1)),
    );
  };
  const orrery = (P, t, K) => {
    const k = S.floor(P.w.mul(7));
    const R = k.mul(0.23).add(0.45);
    const tilt = k.mul(K.x).add(0.3);
    const spin = t.mul(0.25).div(k.mul(0.4).add(0.5));
    const onRing = (a, y0) => {
      const x = cos(a).mul(R);
      const z = sin(a).mul(R);
      return vec3(
        x, y0.mul(cos(tilt)).sub(z.mul(sin(tilt))), y0.mul(sin(tilt)).add(z.mul(cos(tilt))),
      );
    };
    const ring = onRing(P.x.mul(TAU).add(spin), P.y.sub(0.5).mul(0.05));
    const bead = onRing(k.mul(1.3).add(spin.mul(1.7)), float(0)).add(sph(P.x, P.y).mul(0.11));
    return vec4(select(P.z.greaterThan(0.93), bead, ring), k.div(7).mul(0.8).add(0.1));
  };
  const nautilus = (P, t, K) => {
    const a = P.x.mul(TAU).mul(K.x).add(t.mul(0.1));
    const r = S.exp(P.x.sub(1).mul(2.64)).mul(1.7);
    const psi = P.y.mul(TAU);
    const c = r.mul(0.5).mul(P.z.mul(0.4).add(0.6));
    const rad = vec3(cos(a), 0, sin(a));
    const lift = sin(psi).mul(c).add(P.x.sub(0.5).mul(0.5));
    const p = rad.mul(r.add(cos(psi).mul(c))).add(vec3(0, lift, 0));
    return vec4(p, P.x.mul(0.8).add(P.z.mul(0.1)));
  };
  const ripples = (P, t, K) => {
    const r = S.sqrt(P.x).mul(1.9);
    const a = P.y.mul(TAU);
    const y = sin(r.mul(K.x).mul(2.2).sub(t.mul(1.1))).mul(S.exp(r.mul(-0.4))).mul(0.3)
      .add(sin(a.mul(K.y).add(t.mul(0.5))).mul(r).mul(0.05));
    return vec4(cos(a).mul(r), y, sin(a).mul(r), r.mul(0.3).add(P.z.mul(0.1)));
  };
  const forms = [knot, gyroid, galaxy, lotus, lissajous, superformula, helix, moebius, nova,
    swarmForm, hopf, vortex, orrery, nautilus, ripples];
  /** The form numbered `k` (a node): an `If` chain over the fifteen. */
  const shape = (k, P, t, K) => {
    const out = vec4(0).toVar();
    let chain = S.If(k.lessThan(0.5), () => {
      out.assign(forms[0](P, t, K));
    });
    for (let n = 1; n < forms.length - 1; n++) {
      chain = chain.ElseIf(k.lessThan(n + 0.5), () => {
        out.assign(forms[n](P, t, K));
      });
    }
    chain.Else(() => {
      out.assign(forms[forms.length - 1](P, t, K));
    });
    return out;
  };
  /** The sculpture's place and colour parameter for particle key `P`: form A, and while a morph
   * runs form B with a turbulence in between. */
  const sculpt = (P, t) => {
    const a = shape(h.shA, P, t, h.kA);
    const res = vec4(a).toVar();
    S.If(h.mt.greaterThan(0), () => {
      const b = shape(h.shB, P, t, h.kB);
      const m0 = sclamp(h.mt.mul(1.5).sub(P.z.mul(0.5)), 0, 1);
      const m = m0.mul(m0).mul(float(3).sub(m0.mul(2)));
      const w = sin(m.mul(Math.PI));
      let p = mix(a.xyz, b.xyz, m);
      p = p.add(nz3(p.mul(1.2).add(vec3(t.mul(0.3), P.w.mul(4), 0))).mul(w).mul(h.turb).mul(2.2));
      const xz = rot2(w.mul(P.w.sub(0.5)).mul(3), p.x, p.z);
      res.assign(vec4(xz.x, p.y, xz.y, mix(a.w, b.w, m)));
    });
    const p = res.xyz.add(
      nz3(res.xyz.mul(1.8).add(vec3(0, 0, t.mul(0.4)))).mul(u.mid.mul(0.2).add(0.04)),
    );
    const swell = u.bass.mul(0.07).add(1).add(h.peak.mul(0.22).mul(P.z.add(0.3)));
    return vec4(p.mul(swell), res.w);
  };

  // ---- the EQ forms' place: ten shapes morphing, the spectrum pushing, the deform
  // a pass names at most four buffers: on WebGL2 every storage buffer a pass touches is a
  // transform feedback output, and four is the most a context gives
  const eqBufs = {
    q: lib.cpuBuffer(NEQ, 'vec4'),
    pos: lib.computeBuffer(NEQ, 'vec4'),
    off: lib.computeBuffer(NEQ, 'vec4'),
    vel: lib.computeBuffer(NEQ, 'vec4'),
  };
  const scBufs = {
    keys: lib.cpuBuffer(NSC, 'vec4'),
    pos: lib.computeBuffer(NSC, 'vec4'),
    off: lib.computeBuffer(NSC, 'vec4'),
    vel: lib.computeBuffer(NSC, 'vec4'),
  };
  /** The life's dissolve: a particle `p` (random number `k`) thrown out and loosened by `h.dis`. */
  const scatter = (p, k) => {
    const L = S.max(length(p), 0.05);
    const loose = nz3(p.mul(1.4).add(vec3(u.time.mul(0.3), k.mul(5), 0)));
    return p.add(p.div(L).mul(h.dis).mul(k.mul(1.6).add(0.3)))
      .add(loose.mul(h.dis).mul(1.8));
  };
  const eqTarget = (i) => {
    const q = eqBufs.q.element(i);
    const shapeOf = (k) => {
      const [u0, rn, par, ang] = [q.x, q.y, q.z, q.w];
      const y = u0.mul(2).sub(1);
      const rr = S.sqrt(S.max(float(0), float(1).sub(y.mul(y))));
      const sphere = vec3(cos(ang).mul(rr).mul(1.25), y.mul(1.25), sin(ang).mul(rr).mul(1.25));
      const tb = S.fract(u0.mul(233)).mul(TAU);
      const r0 = cos(tb).mul(0.42).add(1.1);
      const torus = vec3(r0.mul(cos(u0.mul(TAU))), sin(tb).mul(0.42), r0.mul(sin(u0.mul(TAU))));
      const pp = S.fract(u0.mul(160)).mul(4);
      const side = S.floor(pp);
      const f = S.fract(pp).mul(2).sub(1);
      const pick4 = (a, b2, c, d) => select(side.lessThan(0.5), a, select(side.lessThan(1.5), b2,
        select(side.lessThan(2.5), c, d)));
      const cube = vec3(
        pick4(f, float(1), f.negate(), float(-1)).mul(0.95), y.mul(0.95),
        pick4(float(-1), f, float(1), f.negate()).mul(0.95),
      );
      const ha = u0.mul(TAU * 4).add(par.mul(Math.PI));
      const hr = q.y.sub(0.5).mul(0.1).add(0.6);
      const helixPos = vec3(cos(ha).mul(hr), y.mul(1.7), sin(ha).mul(hr));
      const sr = S.sqrt(u0).mul(1.8);
      const sa = u0.mul(TAU * 7).add(S.floor(rn.mul(3)).mul(TAU / 3)).add(sr.mul(0.6));
      const spiral = vec3(
        cos(sa).mul(sr), rn.sub(0.5).mul(0.1).mul(float(1.9).sub(sr)), sin(sa).mul(sr),
      );
      const out = vec3(0).toVar();
      let chain = S.If(k.lessThan(4.5), () => {
        out.assign(select(k.lessThan(0.5), sphere, select(k.lessThan(1.5), torus,
          select(k.lessThan(2.5), cube, select(k.lessThan(3.5), helixPos, spiral)))));
      });
      // the five later shapes, each in its own branch of the chain (the passes run only
      // while a form shows; a skipped branch still costs per particle)
      chain = chain.ElseIf(k.lessThan(5.5), () => {
        const d = vec3(cos(ang).mul(rr), y, sin(ang).mul(rr));
        out.assign(d.mul(float(1.5).div(S.abs(d.x).add(S.abs(d.y)).add(S.abs(d.z)))));
      }).ElseIf(k.lessThan(6.5), () => {
        const ring = vec3(
          cos(ang).mul(rn.mul(0.75).add(1)), S.fract(u0.mul(37)).sub(0.5).mul(0.05),
          sin(ang).mul(rn.mul(0.75).add(1)),
        );
        out.assign(select(par.lessThan(0.5), sphere.mul(0.4), ring));
      }).ElseIf(k.lessThan(7.5), () => {
        const r = S.abs(y).mul(0.95).add(0.1);
        out.assign(vec3(cos(ang).mul(r), y.mul(1.4), sin(ang).mul(r)));
      }).ElseIf(k.lessThan(8.5), () => {
        const x = rn.mul(2).sub(1).mul(1.6);
        const z = S.fract(u0.mul(97)).mul(2).sub(1).mul(1.6);
        out.assign(vec3(x, sin(x.mul(2.6)).mul(cos(z.mul(2.6))).mul(0.3), z));
      }).Else(() => {
        const b = u0.mul(TAU);
        const c = vec3(
          sin(b).add(sin(b.mul(2)).mul(2)), cos(b).sub(cos(b.mul(2)).mul(2)),
          sin(b.mul(3)).negate(),
        ).mul(0.36);
        out.assign(c.add(vec3(cos(ang).mul(0.12), sin(ang).mul(0.12), rn.mul(2).sub(1).mul(0.12))));
      });
      return out;
    };
    const pick = shapeOf;
    const t0 = sclamp(h.pqT.mul(1.7).sub(q.y.mul(0.7)), 0, 1);
    const t = t0.mul(t0).mul(float(3).sub(t0.mul(2)));
    let p = mix(pick(h.pqA), pick(h.pqB), t);
    const w = sin(t.mul(Math.PI));
    const time = u.time;
    const flow = (a, b, c, s) => vec3(
      lib.vn(p.mul(s).add(a)), lib.vn(p.mul(s).add(b)), lib.vn(p.mul(s).add(c)),
    ).sub(0.5);
    p = p.add(flow(time.mul(0.4), 7.1, float(13.7).sub(time.mul(0.3)), 2.5)
      .mul(w.mul(1.1).add(0.05).add(u.mid.mul(0.15)).add(u.flat.mul(u.high).mul(0.25))));
    const s = spec(q.x);
    const L = length(p);
    p = p.add(p.div(S.max(L, 0.05)).mul(s.mul(0.6).add(h.peak.mul(0.2))));
    p = p.mul(h.sn.mul(0.45).mul(S.step(0.72, lib.h11(q.y.mul(31).add(h.hsd)))).add(1)
      .add(sin(time.mul(41).add(q.y.mul(90))).mul(h.ht).mul(0.03)).sub(h.kk.mul(0.06)));
    p = p.add(flow(time.mul(0.6), 5.3, float(9.9).sub(time.mul(0.5)), 1.7)
      .mul(u.mid.mul(0.5).add(0.25).add(u.flat.mul(u.high).mul(0.6))))
      .add(p.div(S.max(L, 0.05)).mul(s).mul(0.45));
    p = p.mul(h.sn.mul(0.6).mul(S.step(0.8, lib.h11(q.y.mul(17).add(h.hsd.mul(1.3))))).add(1));
    return vec4(deform(scatter(p, q.y)), q.x);
  };
  const scTarget = (i) => {
    const P = scBufs.keys.element(i);
    const r = sculpt(P, u.time);
    // the width spreads the form along the camera's right
    const dx = S.dot(r.xyz, h.camR);
    const widened = r.xyz.add(h.camR.mul(dx).mul(u.width.mul(0.25).sub(0.12)));
    const flowed = widened.add(nz3(widened.mul(2.3).add(vec3(u.time.mul(0.5), 0, P.w.mul(3))))
      .mul(u.mid.mul(0.35).add(0.12).add(h.kk.mul(0.3))));
    return vec4(deform(scatter(flowed, P.z)), r.w);
  };

  /** One compute pass: the target of particle `i`, a damped spring on the offset, the burst's
   * impulse, written to `bufs.pos` (the hero's local place and the colour parameter). */
  const spring = (target, bufs, count, which) => S.Fn(() => {
    const i = S.instanceIndex;
    S.If(i.toFloat().lessThan(h.active[which]), () => {
      const tgt = target(i);
      const off = bufs.off.element(i);
      const vel = bufs.vel.element(i);
      const id = i.toFloat();
      const dt = h.dt;
      const accel = off.xyz.mul(-HERO.omega * HERO.omega).sub(vel.xyz.mul(2 * HERO.omega));
      const rd = normalize(
        vec3(lib.h11(id.mul(13.1)), lib.h11(id.mul(7.7)), lib.h11(id.mul(3.3))).sub(0.5)
          .add(tgt.xyz.mul(0.25)).add(1e-3),
      );
      const speed = h.burst.mul(HERO.burstSpeed).mul(lib.h11(id.mul(5.3)).mul(1.8).add(1));
      const swirl = vec3(tgt.z.negate(), 0, tgt.x).mul(h.burst).mul(HERO.burstSwirl)
        .mul(lib.h11(id.mul(2.9)).sub(0.5));
      const v1 = vel.xyz.add(accel.mul(dt)).add(rd.mul(speed)).add(swirl).toVar();
      const o1 = off.xyz.add(v1.mul(dt)).toVar();
      S.If(h.snap.greaterThan(0.5), () => {
        off.assign(vec4(0));
        vel.assign(vec4(0));
      }).Else(() => {
        off.assign(vec4(o1, 0));
        vel.assign(vec4(v1, 0));
      });
      const o = S.select(h.snap.greaterThan(0.5), vec3(0), o1);
      bufs.pos.element(i).assign(vec4(tgt.xyz.add(o), tgt.w));
    });
  })().compute(count);
  const eqPass = spring(eqTarget, eqBufs, NEQ, 0);
  const scPass = spring(scTarget, scBufs, NSC, 1);
  // compiled ahead of the first form that runs one
  const springs = computeAhead(ctx.gpu, [eqPass, scPass]);

  // ---- the drawing of the particles: one sprite per particle, in pixels
  /** The world place of a particle's local place: the hero's rotation, size and position (and the
   * heat haze of a changed path, for the sculpture). */
  const worldOf = (buffer, hazed = false) => ({
    element: (i) => {
      const at = h.hero.add(h.rot.mul(buffer.element(i).xyz.mul(h.hs)));
      return vec4(hazed ? lib.haze(at, 0.08, u.haze, u.time) : at, 0);
    },
  });
  const viewZ = (place, i) => S.varying(
    S.cameraViewMatrix.mul(vec4(place.element(i).xyz, 1)).z.negate(),
  );

  const glyph = (p, g) => {
    const a = S.abs(p);
    const plus = S.min(S.max(a.x.sub(0.12), a.y.sub(0.75)), S.max(a.y.sub(0.12), a.x.sub(0.75)));
    const ring = S.abs(length(p).sub(0.55)).sub(0.12);
    const diamond = S.abs(a.x.add(a.y).sub(0.62)).sub(0.12);
    const dash = S.max(a.x.sub(0.8), a.y.sub(0.12));
    const b = S.abs(vec2(p.x.add(p.y), p.x.sub(p.y))).mul(0.7071);
    const cross = S.min(S.max(b.x.sub(0.12), b.y.sub(0.75)), S.max(b.y.sub(0.12), b.x.sub(0.75)));
    return select(g.lessThan(0.5), plus, select(g.lessThan(1.5), ring,
      select(g.lessThan(2.5), diamond, select(g.lessThan(3.5), dash, cross))));
  };

  const eqPlace = worldOf(eqBufs.pos);
  const eqSprite = (() => {
    const i = S.instanceIndex;
    const q = eqBufs.q.element(i);
    const z = viewZ(eqPlace, i);
    const s = S.varying(spec(q.x));
    const isGlyph = S.varying(select(
      h.gly.greaterThan(0.5).and(S.fract(q.y.mul(7)).lessThan(0.35)),
      S.floor(S.fract(q.y.mul(13)).mul(5)).add(1), float(0),
    ));
    const speck = S.step(0.93, lib.h11(q.y.mul(977).add(S.floor(u.time.mul(14)))));
    const sk = u.flat.mul(2).mul(speck).mul(u.high).add(1);
    const colour = S.varying(
      bandC(q.x).mul(h.w[2]).mul(s.mul(1.3).add(0.25))
        .mul(select(isGlyph.greaterThan(0), float(0.4), float(1))).mul(sk).mul(fog(z)),
    );
    const size = {
      element: () => sclamp(
        select(isGlyph.greaterThan(0), float(0.07), float(0.024)).mul(h.hs)
          .mul(s.mul(0.8).add(1)).mul(h.foc).div(S.max(z, 0.5)),
        1, select(isGlyph.greaterThan(0), float(26), float(9)),
      ),
    };
    const p = S.uv().sub(0.5).mul(2);
    const disc = S.max(float(1).sub(S.dot(p, p)), 0);
    const m = select(isGlyph.greaterThan(0.5),
      float(1).sub(S.smoothstep(0, 0.2, glyph(p.mul(1.1), isGlyph.sub(1)))), disc.mul(disc));
    return sprites.make({
      count: 1, position: eqPlace, size, mode: 'px', colour: lib.finish(colour, u), opacity: m,
    });
  })();

  const scPlace = worldOf(scBufs.pos, true);
  const scSprite = (() => {
    const i = S.instanceIndex;
    const P = scBufs.keys.element(i);
    const z = viewZ(scPlace, i);
    const view = { maxC: h.px.mul(5), aper: float(0.4), focusD: h.focusD, px: h.px };
    const base = lib.psz(float(5), z, h.px, u.grain);
    const c = lib.coc(z, view);
    const total = S.varying(base.add(c));
    const blur = S.varying(sclamp(c.div(total).mul(1.4), 0, 1));
    const alpha = S.varying(S.pow(base.div(total), 1.1).mul(S.smoothstep(0.25, 1.2, z)));
    const col = S.varying(
      palette(scBufs.pos.element(i).w.add(P.w.mul(0.08)).add(u.time.mul(0.01)))
        .mul(u.mid.mul(0.3).add(0.14).add(h.peak.mul(0.4))).mul(h.w[3]).mul(h.bright),
    );
    const d = S.uv().sub(0.5);
    const r = S.dot(d, d).mul(4);
    const soft = S.max(float(1).sub(r), 0).mul(S.exp(r.mul(-6)).mul(0.75).add(0.25));
    const ring = S.smoothstep(1, 0.82, r).mul(S.smoothstep(0.35, 0.95, r).mul(0.55).add(0.45));
    const m = mix(soft, ring, blur);
    return sprites.make({
      count: 1, position: scPlace, size: { element: () => total }, mode: 'px',
      colour: lib.finish(col, u), opacity: alpha.mul(m),
    });
  })();

  // ---- the wireframes: the lattice planet, the noise icosphere, the halo
  const rimOf = (n, mv, fr2) => {
    const view = S.modelViewMatrix.mul(vec4(n, 0)).xyz;
    const f = float(1).sub(S.abs(S.dot(normalize(view), normalize(mv.xyz.negate()))));
    return mix(float(1), S.pow(f, h.lev.mul(2).add(1.4)).mul(1.7).add(0.07), fr2);
  };
  // the palette's two hues, the warmer first
  const warmer = u.colA.x.sub(u.colA.z).greaterThan(u.colB.x.sub(u.colB.z));
  const warmC = select(warmer, u.colA, u.colB);
  const coolC = select(warmer, u.colB, u.colA);
  /** The hue (the strongest channel at 1) of a wire vertex with local direction `n`: a gradient
   * across the sphere on the screen's diagonal, the bass leaning it warm and the highs cool, the
   * rim toward the cool hue. `inner` is the other hue there: the inside of the shell. */
  const wireHue = (n, inner = false) => {
    const nv = normalize(S.modelViewMatrix.mul(vec4(n, 0)).xyz);
    const across = nv.x.mul(0.3).sub(nv.y.mul(0.4)).add(0.5);
    const lean = across.sub(u.bass.mul(0.45)).add(u.high.mul(0.4));
    const t = S.smoothstep(0.2, 0.8, sclamp(lean, 0, 1));
    const edge = S.smoothstep(0.62, 0.98, length(nv.xy)).mul(HERO.rimCool);
    if (inner) return clearHue(S, select(t.lessThan(0.5), coolC, warmC));
    const g0 = mix(mix(warmC, coolC, t), coolC, edge);
    return clearHue(S, g0);
  };
  /** A point of the shut shell, by its direction `n`: its deformed place, its two hues, its wire's
   * colour and its band's level. `fr2` is 1 for the lattice, 0 for the icosphere, `weight` its
   * drawing weight. */
  const skin = (fr2, weight) => (n) => {
    const la = n.y.mul(0.5).add(0.5);
    const bd = mix(mix(u.bass, u.mid, S.smoothstep(0.28, 0.45, la)), u.high,
      S.smoothstep(0.55, 0.72, la));
    const time = u.time;
    const nzv = lib.vn(n.mul(float(2.4).sub(fr2.mul(1.1)))
      .add(vec3(time.mul(0.5), time.mul(0.31), time.mul(-0.2)))).mul(2).sub(1);
    const sp = spec(la.mul(0.9).add(0.05));
    const fo = lib.vn(n.mul(4.1).add(vec3(3, h.hsd.mul(7.31), h.hsd.mul(3.7)))).mul(2).sub(1);
    const shimmer = sin(time.mul(47).add(S.dot(n, vec3(91, 57, 33))));
    let r = nzv.mul(bd.mul(0.45).add(0.08)).mul(float(1).sub(fr2.mul(0.35)))
      .add(sp.mul(0.3).mul(float(1).sub(fr2.mul(0.5)))).add(1).add(h.peak.mul(0.25));
    r = r.add(S.pow(S.max(fo, 0), 1.5).mul(h.sn).mul(0.8)).sub(h.kk.mul(0.07))
      .add(shimmer.mul(h.ht).mul(0.035))
      .add(lib.vn(n.mul(11).add(time.mul(0.7))).sub(0.5).mul(u.flat).mul(0.16));
    r = r.add(nzv.mul(bd.mul(0.36).add(0.07)).mul(float(1).sub(fr2.mul(0.3))))
      .add(S.pow(S.max(fo, 0), 1.3).mul(h.sn).mul(0.85)).add(S.pow(sp, 2).mul(0.4))
      .add(shimmer.mul(h.ht).mul(0.03));
    // (open, the plates are nearer to a true globe's: what bulges and spikes is the shut shell's)
    r = r.sub(1).mul(float(1).sub(U.loose.mul(0.6))).add(1);
    const place = deform(n.mul(r));
    const mv = S.modelViewMatrix.mul(vec4(place, 1));
    const rim = rimOf(n, mv, fr2);
    const lit = bd.mul(1.2).add(0.35).add(sp.mul(0.6)).mul(rim).mul(fr2.mul(0.8).add(1))
      .mul(h.sn.mul(0.3).add(h.ht.mul(0.2)).add(1)).mul(h.sn.mul(0.3).add(h.ex.mul(0.5)).add(1));
    const fogF = fog(mv.z.negate());
    return {
      place, hue: wireHue(n), other: wireHue(n, true), tone: sp,
      wire: wireColour(n, lit, weight, fogF), show: S.varying(weight.mul(fogF)),
    };
  };
  /** A wire's colour (rgb) and its opacity (a), over the dark body, never added up: the palette's
   * hue by the view direction `n` of the wire's vertex, the strength from `lit` (the light the
   * music and the rim give it). Dim wires melt into the body, the lit ones are crisp. */
  function wireColour(n, lit, weight, fogF) {
    const hue = wireHue(n);
    const b = sclamp(lit.mul(0.8), 0, 1);
    const cap = float(HERO.wireCap);
    const strength = S.min(b.mul(0.7).add(0.3).add(h.peak.mul(1.2)), cap.add(h.peak.mul(1.6)));
    const alpha = S.smoothstep(0.04, 0.3, b).mul(weight).mul(fogF);
    return vec4(hue.mul(strength), sclamp(alpha, 0, 1));
  }
  const dance = createShellDance(0);
  const light = shading(ctx);
  // the plates' glass, their edges the wires, blended over the dark body
  const wireMaterial = (fr2, weight) => shellMaterial({
    T, S, lib, u, U, light, px: h.px, skin: skin(float(fr2), weight), thick: fr2 ? 0.075 : 0.03,
  });
  const latticeMat = wireMaterial(1, h.w[0]);
  const icoMat = wireMaterial(0, h.w[1]);
  /** The shell as a mesh: an icosphere cut into plates, with rims where they are large. */
  const shellMesh = (detail, rims, material) => {
    const data = shellData(T, detail, rims);
    const g = geometryOf(T, { position: data.position, aC: [data.aC, 4], aB: [data.aB, 4] });
    return new T.Mesh(g, material);
  };
  const lattice = shellMesh(4, true, latticeMat);
  const ico = shellMesh(11, false, icoMat);
  const core = new T.Mesh(new T.IcosahedronGeometry(1, 5), coreMaterial({
    T, S, lib, u, U, hue: clearHue(S, coolC), show: S.min(h.w[0].add(h.w[1]), 1),
  }));
  const haloMat = new T.MeshBasicNodeMaterial();
  {
    const n = S.positionGeometry;
    const scale = h.lev.mul(0.22).add(1.06).add(u.bass.mul(0.1));
    const place = deform(n.mul(scale)).mul(h.ex.mul(0.25).add(1));
    const mv = S.modelViewMatrix.mul(vec4(place, 1));
    const face = S.abs(S.dot(normalize(S.modelViewMatrix.mul(vec4(S.normalGeometry, 0)).xyz),
      normalize(mv.xyz.negate())));
    const glow = S.pow(float(1).sub(face), 2.2).mul(0.7)
      .add(S.pow(face, 3).mul(h.lev.mul(0.14).add(0.05)));
    // (it is the body of the shut shell only)
    const weight = S.min(h.w[0].add(h.w[1]), 1).mul(float(1).sub(U.loose));
    const base = bandC(u.cent).mul(0.45).mul(fog(mv.z.negate()))
      .mul(float(1).sub(h.ex.mul(0.75)));
    // the dark body: it hides part of what is behind the sphere (the wires are drawn over it),
    // with only a dim tint of the palette; nothing is added to the light
    // the disc ends at the wires' own radius (1.05 of it), fogged with the scene: no dark ring
    const reach = scale.mul(S.sqrt(S.max(float(1).sub(face.mul(face)), 0)));
    const dark = S.smoothstep(0, 0.1, face).mul(weight).mul(HERO.bodyDark)
      .mul(float(1).sub(S.smoothstep(0.95, 1.05, reach))).mul(fog(mv.z.negate()));
    haloMat.positionNode = place;
    haloMat.colorNode = vec4(lib.finish(S.varying(base.mul(glow)), u), dark.mul(u.fade));
    haloMat.transparent = true;
    haloMat.depthWrite = false;
    haloMat.blending = T.NormalBlending;
  }
  const halo = new T.Mesh(new T.SphereGeometry(1, 48, 32), haloMat);

  // ---- the life's children: KID_MAX small lattice spheres in ONE draw (one geometry of copies,
  // each vertex carrying its child's number; the places come from the uniforms), so a split costs
  // a draw and a pipeline however many there are
  const kidGeometry = (() => {
    const src = new T.WireframeGeometry(new T.IcosahedronGeometry(1, HERO.kidDetail))
      .getAttribute('position');
    const per = src.count;
    const pos = new Float32Array(per * KID_MAX * 3);
    const ids = new Float32Array(per * KID_MAX);
    for (let k = 0; k < KID_MAX; k++) {
      pos.set(src.array, k * per * 3);
      ids.fill(k, k * per, (k + 1) * per);
    }
    const g = geometryOf(T, { position: pos, aK: ids });
    g.userData.per = per;
    return g;
  })();
  const kidMaterial = new T.LineBasicNodeMaterial();
  {
    const id = S.attribute('aK', 'float');
    const at = h.kid.reduceRight((rest, node, k) => (rest === null ? node
      : select(id.lessThan(k + 0.5), node, rest)), null);
    const n = S.positionGeometry;
    const centre = at.xyz;
    const place = deform(centre.add(n.mul(at.w)));
    const mv = S.modelViewMatrix.mul(vec4(place, 1));
    const sp = spec(n.y.mul(0.45).add(0.5).mul(0.9).add(0.05));
    const lit = u.mid.mul(1.2).add(0.35).add(sp.mul(0.6)).mul(rimOf(n, mv, float(1))).mul(1.8);
    const c = S.varying(wireColour(
      normalize(centre.add(n.mul(at.w)).add(vec3(0, 0.001, 0))), lit, h.kw, fog(mv.z.negate()),
    ));
    kidMaterial.positionNode = place;
    kidMaterial.colorNode = vec4(lib.finish(c.rgb, u), c.a.mul(u.fade));
    kidMaterial.transparent = true;
    kidMaterial.depthWrite = false;
    kidMaterial.blending = T.NormalBlending;
  }
  const kids = new T.LineSegments(kidGeometry, kidMaterial);
  for (const o of [lattice, ico, halo, kids, core]) {
    o.frustumCulled = false;
    object.add(o);
  }
  for (const s of [eqSprite, scSprite]) object.add(s);
  const instrument = heroInstrument({
    T, S, lib, u, h, bandC, spec, fog,
  });
  object.add(instrument.ring, instrument.scope);
  // the hero blends over the river (drawn at order 1, writing no depth): it comes after it, or the
  // water paints over its lower half; the scope's trace is on top of all
  for (const o of object.children) o.renderOrder = 2;
  // the wires over the dark body (and the children with them), the scope's trace on top of all
  for (const o of [lattice, ico, kids]) o.renderOrder = 3;
  core.renderOrder = 3.5;
  instrument.scope.renderOrder = 4;

  const euler = new T.Euler();
  const matrix = new T.Matrix4();
  const right = new T.Vector3();
  const up = new T.Vector3();
  const forward = new T.Vector3();
  const turned = new T.Vector3(1, 0, 1.6);
  const level = new T.Vector3();
  // the pose's frame in the sphere's own: where it opens to, and the two axes across
  const pole = new T.Vector3();
  const across = new T.Vector3();
  const along = new T.Vector3();
  const turnBack = new T.Matrix3();
  const sizeOf = new T.Vector2();
  // the scope's inputs, reused each frame
  const offset = [0, 0, 0];
  const basis = {
    right: [0, 0, 0], up: [0, 0, 0], forward: [0, 0, 0], fov: 55, aspect: 1, size: 1,
  };
  const screen = { x: 0, y: 0, on: 0, r: 0 };
  // the scope's placement as shown (it fades out and the next fades in), and nothing to draw for a
  // frame that carries no scope
  const placed = { shown: null, mix: 1 };
  const none = { traces: new Scope().traces(), gain: 1, shown: 0, level: 0 };
  const lay = {
    cx: 0, cy: 0, r: 0, aspect: 1, height: 1, px: 1, t: 0, level: 0, gain: 1, shown: 0, mix: 1,
  };
  const ribbonP = instrument.scope.geometry.getAttribute('aP');
  const ribbonC = instrument.scope.geometry.getAttribute('aC');
  /** Turns the shell's opening toward the camera, as the pose wants it. */
  const aimShell = (cam, pos) => {
    const [near, lift, side] = POLES[dance.pose];
    level.set(cam.x - pos[0], cam.y - pos[1], cam.z - pos[2]).normalize();
    pole.copy(level).multiplyScalar(near).addScaledVector(right, side);
    pole.y += lift;
    pole.normalize().applyMatrix3(turnBack.setFromMatrix4(matrix).transpose());
    across.set(0.31, 0.17, 0.93).cross(pole).normalize();
    along.copy(across).cross(pole);
    U.aim.value.set(
      across.x, across.y, across.z, pole.x, pole.y, pole.z, along.x, along.y, along.z,
    );
    U.back.value.copy(U.aim.value).transpose();
  };
  let dropNo = -1;
  /** Whether a drop falls in this frame: the score's, and with no score a section that is one. */
  const dropFalls = ({ events }, snap) => {
    const score = ctx.score ?? null;
    const falls = score !== null ? score.drop.no !== dropNo
      : (events ?? []).some((e) => e.type === 'section' && e.section === 'drop');
    dropNo = score?.drop.no ?? 0;
    return falls && !snap;
  };
  /** The shell's dance by a step of `sdt`: the bars, the drop, then what it is drawn with. */
  const danceShell = (frame, live, sdt, snap, hit) => {
    const score = ctx.score ?? null;
    const calm = frame.u.calm > 0.5 || (frame.u.light ?? 1) < 1;
    const { events } = frame;
    if (snap && !frame.looping) shellRest(dance);
    else {
      for (let i = 0; events && i < events.length; i++) {
        const { type, beat } = events[i];
        if (type === 'beat' && beat % 4 === 0) shellBar(dance, score);
      }
      if (hit && !calm) shellDrop(dance, score);
      shellStep(dance, sdt, score, calm ? CALM : 1, !calm);
    }
    // a new section shakes the shell loose too
    wearShell(U, dance, live.ex * 0.35);
  };
  let state = null;
  let seeded = null;
  let made = null; // what `ahead` made
  let counts0 = null;
  let first = true;
  let lastTime = null;
  const info = {
    form: 0, weights: [1, 0, 0, 0], morphs: 0, bursts: 0, counts: { eq: 0, sculpt: 0 },
    stage: 'seed', kids: 0,
  };
  // what `record` writes: the last frame's numbers (`pos` is the placement's own array)
  const pub = {
    t: 0, sdt: 0, size: 0, pos: [0, 0, 0], hs: 0, form: 0, swarm: 0, kick: 0, lift: 0,
    px: 1, foc: 1,
  };

  return {
    name: 'sphere',
    group: 'base',
    object,
    /** What a test reads: the live state and the buffers. */
    probe: () => ({
      h, eqBufs, scBufs, eqPass, scPass, NEQ, NSC, dance, U, lattice, ico, core,
      get state() { return state; },
    }),
    /** What `build(seed)` will need of the processor, one piece a call, so it can be spread over
     * the frames before. */
    ahead(seed) {
      made = { seed, q: null, keys: null };
      const own = made;
      return [
        () => { own.q = eqTables(NEQ, seed).q; },
        () => { own.keys = sculptKeys(NSC, seed); },
      ];
    },
    build(_ctx, seed) {
      seeded = seed;
      state = createHeroState(seed);
      Object.assign(dance, createShellDance(seed), { ask: ctx.sphereAsk ?? ASKED?.sphere ?? null });
      const early = made?.seed === seed ? made : null;
      made = null;
      lib.upload(eqBufs.q, early?.q ?? eqTables(NEQ, seed).q);
      lib.upload(scBufs.keys, early?.keys ?? sculptKeys(NSC, seed));
      first = true;
      lastTime = null;
      counts0 = null;
      placed.shown = null;
    },
    update(_ctx, frame) {
      const { cam, camera } = frame;
      const uu = frame.u;
      const dt = Math.max(0, frame.dt || 0);
      const time = Number.isFinite(uu.time) ? uu.time : 0;
      const sdt = lastTime === null ? 0 : clamp(time - lastTime, 0, 0.25);
      lastTime = time;
      // a reset is the first frame after a build or the probe's frame (dt exactly 0); a long step
      // (Still draws a second apart) is clamped, never a reset
      const snap = first || frame.dt === 0;
      first = false;
      camera.matrixWorld.extractBasis(right, up, forward);
      forward.negate();
      const { x: tc, y: ts } = turnedOf(camera, turned);
      const drop = dropFalls(frame, snap);
      // (the shell's reach counts while the shell is the form on show)
      const shell = Math.max(state.plan.state.w[0], state.plan.state.w[1]);
      const reach = shell > 0.02 ? reachOf(dance, state.out.ex * 0.35) * smooth(0, 0.3, shell) : 0;
      const live = state.step({
        dt: Math.min(dt, HERO.stepMax * 5), sdt, u: uu, drop, reach,
        beside: ctx.liquid?.shown === true,
        wheel: ctx.calls?.wheel === true,
        close: ctx.liquid?.age >= 0 && ctx.liquid.close === true,
        cam: {
          x: cam.x, y: cam.y, z: cam.z, fov: cam.fov, aspect: cam.aspect ?? camera.aspect ?? 1.6,
          anchorY: cam.anchorY, anchorZ: cam.anchorZ,
          right: [right.x, right.y, right.z], up: [up.x, up.y, up.z],
          forward: [forward.x, forward.y, forward.z],
          turned: ts,
          levelRight: level.copy(right).multiplyScalar(tc).addScaledVector(up, -ts).toArray(),
          levelUp: level.copy(right).multiplyScalar(ts).addScaledVector(up, tc).toArray(),
        },
        terrain: ctx.terrain ?? undefined,
        director: frame.director ?? null,
        events: frame.events ?? null,
        snap,
        rest: !frame.looping && frame.dt === 0,
      });
      const plan = state.plan.state;
      const lf = state.life.s;
      const q = frame.budget?.hero ?? 1;
      const n = heroCounts({ q, caps: frame.caps ?? caps });
      const w = plan.w;

      // the uniforms
      for (let k = 0; k < 4; k++) h.w[k].value = w[k];
      h.hs.value = live.hs * lf.body;
      // the life: the children's places, how much of them is out, the dissolve's scatter
      for (let k = 0; k < KID_MAX; k++) {
        const o = k * 4;
        h.kid[k].value.set(lf.kids[o], lf.kids[o + 1], lf.kids[o + 2], lf.kids[o + 3]);
      }
      h.kw.value = lf.kidMix;
      h.dis.value = lf.mote;
      // the budget's hero rung sheds the children (the last ones first), not the split
      const shown = q >= 0.99 ? KID_MAX : q >= 0.5 ? 3 : 2;
      kids.geometry.setDrawRange(0, kids.geometry.userData.per * Math.min(lf.n, shown));
      // the presence and the frame's edge: a sphere that is away (or out of frame) draws nothing
      // (the page's first compile sees it all the same: it may have come by the first draw)
      const seen = live.show > 0.02 || ctx.drawn === false;
      kids.visible = seen && lf.kidMix > 0.01 && lf.n > 0;
      h.lev.value = clamp((uu.loud ?? 0) * 0.8 + (uu.bass ?? 0) * 0.5);
      h.gly.value = plan.gly;
      h.pqA.value = plan.pqA;
      h.pqB.value = plan.pqB;
      h.pqT.value = plan.pqT;
      h.tw.value = live.tw;
      h.bd.value = live.bd;
      h.ex.value = live.ex;
      h.sn.value = live.sn;
      h.ht.value = live.ht;
      h.kk.value = live.kk;
      h.hsd.value = live.hsd;
      h.shA.value = plan.shA;
      h.shB.value = plan.shB;
      h.mt.value = plan.mt;
      h.kA.value.fromArray(plan.kA);
      h.kB.value.fromArray(plan.kB);
      h.camR.value.copy(right);
      h.hero.value.set(live.pos[0], live.pos[1], live.pos[2]);
      euler.set(live.rotX, live.rotY, 0);
      matrix.makeRotationFromEuler(euler);
      h.rot.value.setFromMatrix4(matrix);
      danceShell(frame, live, sdt, snap, drop);
      if (dance.shut) aimShell(cam, live.pos);
      ctx.gpu?.renderer?.getDrawingBufferSize?.(sizeOf);
      // the size the sprites are drawn for: the frame's, else the canvas's
      const height = Number.isFinite(frame.viewH) && frame.viewH > 1 ? frame.viewH
        : sizeOf.y > 1 ? sizeOf.y : 800;
      h.px.value = Math.max(0.7, height / 800);
      h.foc.value = height / (2 * Math.tan((cam.fov * Math.PI) / 360));
      h.focusD.value = Math.hypot(live.pos[0] - cam.x, live.pos[1] - cam.y, live.pos[2] - cam.z);
      h.dt.value = Math.min(sdt, HERO.stepMax);
      h.peak.value = live.pulse;
      h.snap.value = snap ? 1 : 0;
      h.burst.value = live.burst;
      // the land's fog density when the land layer has set it (a number or a uniform), else ours
      const env = ctx.env?.fogD;
      const shared = typeof env === 'number' ? env : env?.value;
      h.fogD.value = Number.isFinite(shared) ? shared : HERO.fogD;
      const drawn = crossfadeCounts(n, w, (frame.caps ?? caps)?.maxParticles);
      h.active[0].value = drawn.eq;
      h.active[1].value = drawn.sculpt;

      // the objects
      for (const o of [lattice, ico, halo, kids, core]) {
        o.position.set(live.pos[0], live.pos[1], live.pos[2]);
        o.scale.setScalar(o === kids ? live.hs : live.hs * lf.body * (o === halo ? 1 : dance.size));
        o.rotation.set(live.rotX, live.rotY, 0);
      }
      const { ring, scope } = instrument;
      ring.position.set(live.pos[0], live.pos[1], live.pos[2]);
      ring.quaternion.setFromRotationMatrix(camera.matrixWorld);
      ring.scale.setScalar(live.hs * 0.7 * (0.6 + 0.4 * Math.max(lf.body, lf.kidMix)));
      offset[0] = live.pos[0] - cam.x;
      offset[1] = live.pos[1] - cam.y;
      offset[2] = live.pos[2] - cam.z;
      right.toArray(basis.right);
      up.toArray(basis.up);
      forward.toArray(basis.forward);
      basis.fov = cam.fov;
      basis.aspect = cam.aspect;
      basis.size = live.hs * 2.25;
      const view = heroScreen(offset, basis, screen);
      h.scope.value.set(view.x, view.y, view.on);
      h.rw.value = plan.rw;
      h.rcw.value = plan.rcw;
      // the seed is the disc alone, so it is brighter there than behind a whole body
      h.disc.value = 0.8 + 0.6 * (1 - clamp(Math.max(lf.body, lf.kidMix), 0, 1));
      h.sw.value = plan.sw;
      ring.visible = seen && plan.rw + plan.rcw > 0.01;
      const sc = frame.scope ?? none;
      scope.visible = seen && plan.sw > 0.01 && sc.shown > 0.004;
      h.res.value.set(height * cam.aspect, height);
      {
        const want = frame.placement ?? frame.director?.scope ?? 'above';
        // a reset frame (a still, a probe) shows the placement at once, not mid-fade
        if (snap) placed.shown = null;
        fadePlacement(placed, want, sdt);
        // hidden (the section has it off): nothing to lay out
        if (scope.visible) {
          lay.cx = view.x;
          lay.cy = view.y;
          lay.r = view.r;
          lay.aspect = cam.aspect;
          lay.height = height;
          lay.px = h.px.value;
          lay.t = frame.t ?? 0;
          lay.level = sc.level ?? 0;
          lay.gain = sc.gain ?? 1;
          lay.shown = sc.shown;
          lay.mix = placed.mix;
          layout(placed.shown, sc.traces, lay, instrument.ribbon);
          ribbonP.needsUpdate = true;
          ribbonC.needsUpdate = true;
        }
      }
      lattice.visible = seen && w[0] > 0.01;
      halo.visible = seen && w[0] + w[1] > 0.01;
      // (shut, the core draws nothing, but its pipeline is made with the others')
      core.visible = halo.visible;
      ico.visible = seen && w[1] > 0.01;
      eqSprite.visible = seen && w[2] > 0.01;
      scSprite.visible = seen && w[3] > 0.01;
      eqSprite.count = drawn.eq;
      scSprite.count = drawn.sculpt;
      const r = ctx.gpu?.renderer;
      springs.tick(frame.looping === true);
      if (r && w[2] > 0.01 && !springs.making) r.compute(eqPass);
      if (r && w[3] > 0.01 && !springs.making) r.compute(scPass);
      counts0 = n;
      info.form = plan.form;
      info.weights = w.slice();
      info.morphs = plan.morphs;
      info.bursts = live.bursts;
      info.stage = lf.stage;
      info.kids = lf.kidMix > 0.01 ? Math.min(lf.n, shown) : 0;
      info.counts = { eq: drawn.eq, sculpt: drawn.sculpt };
      pub.t = frame.t;
      pub.sdt = sdt;
      pub.size = live.hs;
      pub.pos[0] = live.pos[0];
      pub.pos[1] = live.pos[1];
      pub.pos[2] = live.pos[2];
      pub.hs = live.hs * lf.body;
      pub.form = plan.form;
      pub.swarm = plan.gly;
      pub.kick = live.swarmKick;
      pub.lift = live.lift;
      pub.px = h.px.value;
      pub.foc = h.foc.value;
    },
    record(out) {
      out.t = pub.t;
      out.sdt = pub.sdt;
      out.at.x = pub.pos[0];
      out.at.y = pub.pos[1];
      out.at.z = pub.pos[2];
      out.at.size = pub.size;
      out.pos[0] = pub.pos[0];
      out.pos[1] = pub.pos[1];
      out.pos[2] = pub.pos[2];
      out.hs = pub.hs;
      out.form = pub.form;
      out.swarm = pub.swarm;
      out.kick = pub.kick;
      out.lift = pub.lift;
      out.px = pub.px;
      out.foc = pub.foc;
    },
    state: () => ({ ...info, seed: seeded, counts: counts0 ? info.counts : null }),
    dispose(_ctx) {
      const { ring, scope } = instrument;
      for (const o of [lattice, ico, halo, kids, core, eqSprite, scSprite, ring, scope]) {
        o.material.dispose();
      }
      for (const o of [lattice, ico, halo, kids, core, ring, scope]) o.geometry.dispose();
    },
  };
};
