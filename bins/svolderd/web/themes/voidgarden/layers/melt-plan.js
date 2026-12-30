/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ground that turns liquid on a drop: when, where, how much, and the height it stands at. Pure: no GPU, no clock of its
// own (the layer hands in the beat and the events); everything is a function of the seed and of what the music gave.
//
// A melt runs in bars: a front runs out from a centre ahead of the camera, behind it the ground slumps and rolls in heavy
// waves, and at the end of the phrase a crust spreads from the same centre and the ground sets again into its own shape.
// A big drop melts everything, a small one a patch. The height is one function `M(x, z, h)` of the place and the land's own
// height, so whatever stands on the land rides it by `M(x, z, foot) - foot`; low ground at the water stays.
//
//   MELT                        the numbers
//   meltWord(search)            the address's `melt:<on|small|0..1>`, or null
//   isMeltWord(word)
//   meltLook(seed, n)           the form, finish, wave numbers and place of the n-th melt of a seed
//   meltGround(ctx)             whether the ground on show can melt
//   meltRoll(seed, n, was)      whether the n-th drop (0 based) of a track melts: a share, never after one that did (`was`)
//   frontOf(s) / crustOf(s)     the two radii at a state's time
//   meltUniforms(s, cx, cz, out) the numbers of a state centred at (cx, cz), what the shader and the twin below read
//   meltWeight(u, x, z, h)      0 (solid) to 1 (liquid), the CPU's twin of the shader
//   meltHeight(u, x, z, h)      the height there
//   meltInput(frame, forced, out) the clock's input read from a layer's frame
//   createMelt(forced)          -> `{ step(input), cut(), reset(), state }`

import { hashStr, mulberry } from '../rng.js';
import { clamp, mod, sst } from '../num.js';
import { askedWords } from '../address.js';

export const MELT = Object.freeze({
  share: 0.6, // the chance a drop melts when the drop before it did not: about 3 drops in 8
  bigEnergy: 0.75, // the drop's own threshold for a big one (vj/surprise.js TUNING.drop.bigEnergy)
  big: Object.freeze({ bars: 8, inBars: 2, outBars: 2.5, radius: 560 }),
  small: Object.freeze({ bars: 4, inBars: 1, outBars: 1.5, radius: 95 }),
  frontSoft: 16, // the front's edge, units
  crustSoft: 12,
  slump: Object.freeze({ base: 0.7, keep: 0.4, soft: 12 }), // a height h slumps to base + keep * h / (1 + h / soft)
  floor: 0.35, // the liquid never goes under this (the water is at 0)
  wet: Object.freeze([0.1, 1.0]), // the heights over which the shore stays solid, then melts
  wait: 6, // the bars a drop's melt waits for a transition, the variants or a scene with room
  rush: 1, // the bars a melt takes to set when a transition starts over it
  longest: 16,
  fit: Object.freeze({ big: Object.freeze({ line: 8, least: 6 }), small: Object.freeze({ line: 4, least: 3 }) }),
  pulses: 4,
  pulse: Object.freeze({ speed: 24, width: 5, decay: 0.55, amp: 1.5 }), // a kick's ring: units a beat, its width, its fade a beat
});

export const FORMS = Object.freeze(['rings', 'swells', 'spiral']);
export const FINISHES = Object.freeze(['chrome', 'ink', 'magma']);

export const isMeltWord = (w) => w === 'melt:on' || w === 'melt:small' || /^melt:(0(\.\d+)?|1(\.0+)?)$/.test(w);

/** The address's melt word: `on` (every phrase, everything), `small` (every phrase, a patch), or a share of the melt held still. */
export function meltWord(search) {
  const w = askedWords(search).find(isMeltWord);
  return w ? w.slice(5) : null;
}

/** Whether the ground on show can melt: the ground world's, and not in a visit with a city (`ctx.city`: its towers stand
 * on solid ground). */
export const meltGround = (ctx) => (ctx.world?.kind ?? 'ground') === 'ground' && ctx.city !== true
  && ctx.coverLand?.picked !== true; // the cover's landscape has the ground to itself

export const meltRoll = (seed, n, was = false) => !was && mulberry(hashStr(`melt:${seed}:${n}`))() < MELT.share;

export function meltLook(seed, n) {
  const r = mulberry(hashStr(`melt-look:${seed}:${n}`));
  const pick = (list) => list[Math.min(list.length - 1, Math.floor(r() * list.length))];
  const form = pick(FORMS);
  const finish = pick(FINISHES);
  const angle = r() * Math.PI * 2;
  return {
    form,
    finish,
    wave: 20 + r() * 14, // wavelength, units
    amp: 1.6 + r() * 0.9, // wave height, units
    arms: 2 + Math.floor(r() * 3), // the spiral's
    dx: Math.cos(angle),
    dz: Math.sin(angle),
    side: (r() - 0.5) * 36, // the centre's place off the flight line
    ahead: 28 + r() * 26, // and ahead of the camera
    flow: 1.4 + r() * 1.4, // the flow lines' spacing in height units
    hue: r(), // where between the pair the liquid's tint starts
  };
}

/** The front's radius: it leaves the centre slowly and then runs. */
export function frontOf(s) {
  const k = clamp(s.t / s.size.inBars);
  return k <= 0 ? 0 : (s.size.radius + MELT.frontSoft) * k ** 2.2;
}

/** How far the setting is, 0 to 1: the last `out` bars of a melt (`size.outBars` unless it was hurried). */
const settingOf = (s) => {
  const out = s.out ?? s.size.outBars;
  return clamp((s.t - (s.len - out)) / out);
};

/** The crust's radius: under zero (nothing set) until the setting begins, then out to past the front. */
export function crustOf(s) {
  const k = settingOf(s);
  return k <= 0 ? -40 : (s.size.radius + 30) * k ** 1.7 - 6 * (1 - k);
}

export function meltUniforms(s, cx, cz, out = {}) {
  const rise = Math.min(1, s.t / 0.6);
  out.cx = cx;
  out.cz = cz;
  out.front = frontOf(s);
  out.crust = crustOf(s);
  out.form = s.look.form;
  out.wave = s.look.wave;
  out.amp = s.look.amp * rise * rise;
  out.phase = s.phase;
  out.dx = s.look.dx;
  out.dz = s.look.dz;
  out.arms = s.look.arms;
  out.pulses = s.pulses;
  return out;
}

/** The melt weight at (x, z) of ground at height `h`, on the numbers `u` (`meltUniforms`). */
export function meltWeight(u, x, z, h) {
  if (!(u.front > 0)) return 0;
  const d = Math.hypot(x - u.cx, z - u.cz);
  let m = (1 - sst(u.front - MELT.frontSoft, u.front, d)) * sst(u.crust - MELT.crustSoft, u.crust, d);
  return m * sst(MELT.wet[0], MELT.wet[1], h);
}

/** The waves' height at (x, z): the form's two swells and the kicks' rings. */
export function meltWave(u, x, z) {
  const rx = x - u.cx;
  const rz = z - u.cz;
  const d = Math.hypot(rx, rz);
  const k = (Math.PI * 2) / u.wave;
  let q = d;
  if (u.form === 'swells') q = rx * u.dx + rz * u.dz;
  else if (u.form === 'spiral') q = d + (Math.atan2(rz, rx) * u.arms) / k;
  const q2 = rx * u.dz - rz * u.dx;
  let w = u.amp * (0.65 * Math.sin(k * q - u.phase) + 0.35 * Math.sin(k * 0.8 * q2 + u.phase * 0.7 + Math.sin(k * 0.45 * q) * 2));
  for (const p of u.pulses ?? []) {
    const e = (d - p.radius) / MELT.pulse.width;
    w += p.amp * Math.exp(-e * e);
  }
  return w;
}

export function meltHeight(u, x, z, h) {
  const m = meltWeight(u, x, z, h);
  if (m <= 0) return h;
  const low = (MELT.slump.keep * h) / (1 + Math.max(h, 0) / MELT.slump.soft);
  const to = Math.max(MELT.floor, MELT.slump.base + low + meltWave(u, x, z));
  return h + (to - h) * m;
}

export function meltInput(frame, forced, out) {
  const d = frame.director;
  out.seed = frame.seed ?? 0;
  out.dt = frame.dt ?? 0;
  out.beat = d?.beat ?? 0;
  out.energy = d?.groove?.energy ?? 0.5;
  out.events = frame.events ?? [];
  out.pendingDrop = d?.pending === 'drop';
  out.inDrop = d?.section === 'drop';
  // a change of world under way: nothing new starts, and a melt that runs sets quickly
  out.busy = Boolean(frame.vj?.warp?.kind || frame.vj?.journey?.kind);
  out.left = frame.vj?.sceneLeft ?? null;
  out.grid = frame.vj?.sceneGrid ?? null;
  // nothing moves while paused, muted, silent (a forced word looks on anyway) or at Still
  out.hold = Boolean(d?.still || frame.cues?.pause || frame.cues?.mute || (frame.u?.light ?? 1) < 1
    || (forced === null && frame.live?.silent === true));
  return out;
}

/**
 * The melt's clock. `step(input)`: `meltInput`'s fields, and `ok` (the ground is on show: without it a melt ends at
 * once), `ready` (the variants are compiled) and `pays` (the budget can pay: without it nothing starts and a melt
 * hurries to set). `cut()`: the world was built again, the melt on the old ground is gone; a drop that waits still waits.
 * `forced`: `meltWord`'s. `state`: `{ on, t (bars), len, out (bars it takes to set), size, big, look, n (drops of the
 * track), phase, pulses: [{ radius, amp }], starts (melts begun), waiting (a drop's melt is owed), was (the drop before
 * melted) }`.
 */
export function createMelt(forced = null) {
  const state = {
    on: false, t: 0, len: 0, out: 0, size: MELT.big, big: true, look: null, n: 0, phase: 0, starts: 0, waiting: false, was: false,
    pulses: Array.from({ length: MELT.pulses }, () => ({ radius: -99, amp: 0, age: 99, power: 0 })),
  };
  let lastBeat = null;
  let bar = null;
  let pending = null; // `{ big, bars }`: a drop's melt not yet begun
  let drop = null; // `{ beat, coming, was }`: the drop counted, until its section is over
  let next = 0;
  let grid = null;

  const off = () => {
    state.on = false;
    state.t = 0;
    for (const p of state.pulses) { p.age = 99; p.amp = 0; p.radius = -99; }
  };

  const owe = (value) => {
    pending = value;
    state.waiting = value !== null;
  };

  /** The bars from the bar `at` on to the first line of the section's grid that leaves `least`. */
  const toLine = (line, least, at) => {
    let k = least;
    while (mod(at + k, line) !== 0) k++;
    return k;
  };

  /** Set sooner: the crust goes on from where it is and is done in `MELT.rush` bars. */
  function hurry() {
    if (state.len - state.t <= MELT.rush) return;
    const k = settingOf(state);
    state.out = MELT.rush;
    state.len = state.t + (1 - k) * MELT.rush;
  }

  /** The end moves with the scene's grid and its change, while the setting has not begun. */
  function fit(input) {
    if (settingOf(state) > 0) return;
    const { line, least } = state.big ? MELT.fit.big : MELT.fit.small;
    const at = Math.round(state.t);
    let len = state.len;
    if (input.grid !== null) len = at + toLine(line, Math.max(1, least - at), input.grid);
    if (input.left !== null) len = Math.min(len, at + Math.max(1, input.left));
    state.len = Math.max(Math.min(len, MELT.longest), state.t + 0.25);
    state.out = Math.min(state.size.outBars, state.len - state.t);
  }

  function start(input, big) {
    const b = Math.floor(input.beat / 4);
    const size = big ? MELT.big : MELT.small;
    const { line, least } = big ? MELT.fit.big : MELT.fit.small;
    const left = input.left ?? MELT.longest;
    if (left < least) return false; // the scene is about to change: the next one takes it
    state.on = true;
    state.big = big;
    state.size = size;
    state.len = Math.min(toLine(line, big ? least : size.bars, input.grid ?? b), left);
    state.out = size.outBars;
    state.t = Math.max(0, input.beat / 4 - b);
    state.look = meltLook(input.seed, state.starts);
    state.starts++;
    state.phase = 0;
    grid = input.grid;
    return true;
  }

  /** A drop, once: counted, and owed a melt when its roll passes. `late`: its own event, not the director's warning. */
  function notice(input, late) {
    drop = { beat: input.beat, coming: !late, was: state.was };
    const melts = forced !== null || meltRoll(input.seed, state.n, state.was);
    state.n++;
    state.was = melts;
    if (melts && !state.on) owe({ big: input.energy >= MELT.bigEnergy, bars: 0 });
    return melts;
  }

  function reset() {
    off();
    lastBeat = null;
    bar = null;
    owe(null);
    drop = null;
    state.was = false;
    next = 0;
    grid = null;
    state.n = 0;
    state.starts = 0;
  }

  return {
    state,
    reset,
    cut() {
      off();
    },
    step({
      seed = 0, dt = 0, beat = 0, hold = false, events = [], ok = true, ready = true, pays = true, energy = 0.5,
      pendingDrop = false, inDrop = false, busy = false, left = null, grid: line = null,
    }) {
      let part = null;
      let section = null;
      let kick = 0;
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type === 'reseed' && !e.jump) reset(); // another track
        else if (e.type === 'vj-part') part = e.part;
        else if (e.type === 'section') section = e.section;
        else if (e.type === 'kick') kick = Math.max(kick, e.amp ?? 0.5);
      }
      const input = {
        seed, beat, energy, left, grid: line,
      };
      const moved = lastBeat === null ? 0 : clamp(beat - lastBeat, 0, 1);
      lastBeat = beat;
      const b = Math.floor(beat / 4);
      const down = bar !== null && b !== bar;
      bar = b;
      if (!ok) off();
      if (hold) return state;

      // the drop: from the director's warning, as the scene clock takes it, else from its late event
      let now = false;
      const dropped = part === 'drop' || section === 'drop';
      if (drop !== null) {
        if (pendingDrop || inDrop) {
          if (inDrop) drop.coming = false;
        } else if (drop.coming && !dropped) { // the warning passed and no drop came
          state.n--;
          state.was = drop.was;
          drop = null;
          owe(null);
          if (state.on) hurry();
        } else if (!drop.coming && !dropped) drop = null;
      }
      if (dropped && drop !== null && !drop.coming && beat - drop.beat >= 16) drop = null; // another lift
      if (drop === null) {
        if (pendingDrop && !inDrop) notice(input, false);
        else if (dropped) now = notice(input, true);
      } else if (dropped) drop.coming = false;
      // a forced word melts at every other downbeat it finds the ground solid
      if (forced !== null && !state.on && pending === null && down && b >= next) owe({ big: forced !== 'small', bars: 0 });

      if (state.on) {
        state.t += moved / 4;
        const slow = 1 - settingOf(state);
        state.phase += dt * 2.1 * slow; // the waves freeze as the crust comes
        for (const p of state.pulses) {
          p.age += moved;
          p.radius = p.age * MELT.pulse.speed;
          p.amp = p.power * Math.exp(-p.age * MELT.pulse.decay) * slow;
        }
        if (kick > 0 && slow > 0.4) {
          let old = state.pulses[0];
          for (const p of state.pulses) if (p.age > old.age) old = p;
          old.age = 0;
          old.radius = 0;
          old.power = MELT.pulse.amp * kick;
          old.amp = old.power;
        }
        if (line !== grid) {
          grid = line;
          fit(input);
        }
        // a breakdown sets it early, on the next bar line; a transition or a spent budget sets it at once
        if (part === 'break') state.len = Math.min(state.len, Math.ceil(state.t) + state.out);
        if (busy || !pays) hurry();
        if (state.t >= state.len) {
          off();
          next = b + 2;
        }
      } else if (pending !== null) {
        if (down) pending.bars++;
        if (pending.bars > MELT.wait) owe(null);
        else if ((down || now) && ok && ready && pays && !busy && start(input, pending.big)) owe(null);
      }
      return state;
    },
  };
}

/** A still's melt at share `p` (0 just begun, 1 set again) of a big one at 120 a minute: a function of the seed and `p`
 * alone. Its kicks come every second beat. */
export function heldMelt(seed, p) {
  const size = MELT.big;
  const beats = p * size.bars * 4;
  const slow = 1 - clamp((p * size.bars - (size.bars - size.outBars)) / size.outBars);
  const pulses = Array.from({ length: MELT.pulses }, (_, j) => {
    const born = (Math.floor(beats / 2) - j) * 2;
    const age = beats - born;
    return born < 1 ? { radius: -99, amp: 0 }
      : { radius: age * MELT.pulse.speed, amp: MELT.pulse.amp * 0.8 * Math.exp(-age * MELT.pulse.decay) * slow };
  });
  return {
    on: true, t: p * size.bars, len: size.bars, size, big: true, look: meltLook(seed, 0),
    phase: 2.1 * 0.5 * size.bars * 4 * (p - (p > 0.7 ? (p - 0.7) ** 2 / 0.6 : 0)), pulses, starts: 1, n: 1,
  };
}
