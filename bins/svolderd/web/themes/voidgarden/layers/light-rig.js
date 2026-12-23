/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The light rig: on a downbeat the whole world's light changes, like a club's rig switching scenes.
// One of eight cues: the sky jumps to another hue, the sun swings to a new angle (the shadows and
// highlights of the land move), the fog turns another colour, the whole palette shifts a step; and four
// that play and end: a laser fan (the sun fans to and fro and `cue` tells the water to run thin fast
// fronts), a blackout pop (the light drops and pops back brighter), a colour chase (the palette runs one
// turn in steps on the beats), a spotlight sweep (the sun swings wide and back). The first four are a
// quick move (a few hundred ms) that then holds; the next starts from where the last left off, and
// the palette's own drift and the land's variation go on under it. The gentle intro takes neither the
// laser nor the blackout. About every 8 bars in a build, every
// 2 in a drop, never in a break; the gap and the action are the song's (its seed, the cue's number and
// the loudness then), never a bar clock. Pure: no DOM, no clock of its own, no randomness (the seeded
// rng.js); the same events at any step rate give the same cues, and a step with no beat events (a still
// of a seed) changes nothing. The uniforms are written by sky.js: nothing here allocates per step.
//
//   ACTIONS, GAP_BARS         the eight cues, and the mean gap in bars of each section
//   gapOf(input)              the bars before the next cue: `seed`, `index`, `section`, `loud`, `tension`
//   rankActions(input)        the actions in the seeded order of a cue, today's first
//   createLightRig({ seed, force })
//                             `L` (the live numbers), `T` (the targets), `step(sdt, input)` returns
//                             the cue it fired or null; `input`: `section`, `events` (the conductor's),
//                             `loud`, `level` (1 Full, 0.5 Calm, 0 Still or reduced motion), `vj` (the
//                             live VJ's state: a build's tension quickens the cues, its fresh-first
//                             choice picks the action and a `vj-swap` of `light` fires a cue at once)
//   litSpec(spec, L), sunOf(az, el, L, out), levelOf(motion, reduced)   how the sky and the wire
//                             read `L` (`L.pal` goes to `u.palShift`; tsl/lib.js turns u.colA, u.colB)
//
// `L`: `sky` (hue turns added to the sky's colours), `az` and `el` (radians added to the sun's side and
// height), `fog` (the fog's hue) and `fogK` (how far the fog is turned to it, 0 to 1), `pal` (hue turns
// added to both palette colours); and the playing cues' own: `exp` (a multiplier on the exposure, 1 at
// rest), `chase` (hue turns added to the palette, 0 to 1), `sweep` (radians added to the sun's side).
// `rig.cue` is `{ kind, amp }`, the cue that is playing (kind a name of ACTIONS or null, amp 0 to 1), one
// object kept for good: the river reads it through `ctx.lightRig().cue` for the water.

import { hashStr, mulberry } from '../rng.js';

export const ACTIONS = Object.freeze([
  'sky', 'sun', 'fog', 'palette', 'laser', 'blackout', 'chase', 'sweep',
]);

/** The cues a gentle intro leaves out. */
const HARD = Object.freeze(['laser', 'blackout']);

/** The cues that play and end, their length in seconds (the chase runs on its beats). */
const PLAY = Object.freeze({
  laser: 3.2, blackout: 2.2, sweep: 3.6,
});
/** The blackout: how dark (the share of the light taken at Full), how bright the pop, how fast it settles. */
const BLACKOUT = Object.freeze({ dark: 0.92, pop: 0.7, hold: 0.5, tau: 0.35 });
/** A still of the held blackout word (`light:blackout`, which has no music to cue it): the cue starts over this often, seconds
 * (a clip of stills shows several, each played out: the cue is 2.2 s long). */
export const STILL_BLACKOUT_S = 2.5;
/** The chase's beats for one turn at Full and at Calm. */
const CHASE_BEATS = Object.freeze({ full: 5, calm: 8 });
/** The sweep's swing (radians, at Full), and the laser fan's swing and its swings a second. */
const SWEEP_ARC = 1.25;
const FAN = Object.freeze({ arc: 0.55, rate: 1.1 });

/** The mean gap in bars, per section: none in a break. The quiet intro waits long. */
export const GAP_BARS = Object.freeze({ drop: 2, build: 8, intro: 16, break: 0 });

/** The gap a forced word runs at (a drop's). */
const FORCED_GAP = GAP_BARS.drop;

/** The sun's side stays within this (radians) of the mood's. */
const AZ_MAX = 1.4;
/** The time constant of a move (seconds): a few hundred ms to settle on Full, slower on Calm, and the
 * slow ease back to neutral when the light is turned off. */
const TAU = Object.freeze({ full: 0.11, calm: 0.4, off: 0.8 });
/** How far the fog is turned toward its colour. */
const FOG_K = 0.7;

const fr = (x) => x - Math.floor(x);
const hx = (seed, index, salt) => mulberry(hashStr(`light:${seed}:${index}:${salt}`))();

/**
 * The bars to the next cue, a whole number from 1 (`Infinity` in a break): the section's mean, times
 * the song's own pace (0.75 to 1.35 of it, from the seed), a spread (0.35 to 1.65) per cue, and the
 * music (a loud passage cues sooner: 0.8 to 1.2).
 */
export function gapOf({
  seed = 0, index = 0, section = 'build', loud = 0.5, forced = false, tension = 0,
}) {
  const raw = gapRaw({
    seed, index, section, loud, forced,
  });
  return raw === Infinity ? raw : Math.max(1, Math.round(raw * tensionGap(tension)));
}

/** The gap before it is rounded to bars (`Infinity` in a break). */
function gapRaw({
  seed, index, section, loud, forced,
}) {
  const mean = forced ? FORCED_GAP : GAP_BARS[section] ?? GAP_BARS.build;
  if (mean <= 0) return Infinity;
  const pace = 0.75 + 0.6 * hx(seed, 0, 'pace');
  const spread = 0.35 + 1.3 * hx(seed, index, 'gap');
  const music = 1.2 - 0.4 * Math.min(1, Math.max(0, loud));
  return mean * pace * spread * music;
}

/** A build's tension (0 to 1) shortens the gap by up to this share. */
const TENSION_QUICKEN = 0.6;
const tensionGap = (tension) => 1 - TENSION_QUICKEN * Math.min(1, Math.max(0, tension));

/** The actions in the seeded order of the `index`-th cue, for the fresh-first choice: the first is
 * today's pick (`pick` of the rig: not `last`, by the loudness's quarter), the others follow in an
 * order of their own. */
export function rankActions({
  seed = 0, index = 0, loud = 0.5, last = null, section = null,
}) {
  const pool = allowed(section);
  const choices = last === null ? pool : pool.filter((x) => x !== last);
  const r = hx(seed, index, `act${Math.floor(Math.min(1, Math.max(0, loud)) * 4)}`);
  const first = choices[Math.min(choices.length - 1, Math.floor(r * choices.length))];
  const rest = pool.filter((x) => x !== first)
    .map((x) => [hx(seed, index, `rank-${x}`), x]).sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  return [first, ...rest];
}

/** The cues a section may pick (the intro leaves out the hard ones). */
const allowed = (section) => (section === 'intro' ? ACTIONS.filter((x) => !HARD.includes(x)) : ACTIONS);

const ZERO = () => ({ sky: 0, az: 0, el: 0, fog: 0, fogK: 0, pal: 0 });
const KEYS = Object.keys(ZERO());

/** The hue channels: whole turns change no colour, so one that grows past a turn has it taken off both
 * the target and the live number. */
const TURNS = Object.freeze(['sky', 'fog', 'pal']);

export function createLightRig({ seed = 0, force = null } = {}) {
  const L = { ...ZERO(), exp: 1, chase: 0, sweep: 0 };
  const T = { ...ZERO(), chase: 0 };
  // the cue that is playing: one object, kept
  const cueNow = { kind: null, amp: 0 };
  const fx = {
    kind: null, age: 0, level: 1, dir: 1, beats: 0, total: 0, beat: -1, cur: -1, base: 0,
  };
  const forcedOff = force === 'off';
  const forcedAction = ACTIONS.includes(force) ? force : null;
  // the song's direction round the hue circle, one for the sky and one for the palette
  const skyDir = hx(seed, 0, 'sky-dir') < 0.5 ? -1 : 1;
  const palDir = hx(seed, 0, 'pal-dir') < 0.5 ? -1 : 1;
  const st = {
    index: 0, bars: 0, gap: Infinity, raw: Infinity, least: 1, section: null, last: null, cues: 0,
  };
  const regap = (loud) => {
    st.raw = gapRaw({
      seed, index: st.index, section: st.section, loud, forced: forcedAction !== null,
    });
    st.least = 1;
    st.gap = st.raw === Infinity ? st.raw : Math.max(1, Math.round(st.raw));
  };

  /** The cue's targets: each starts from where the last left the light. */
  function cue(action, level) {
    const i = st.index;
    const a = hx(seed, i, 'a');
    const b = hx(seed, i, 'b');
    const c = hx(seed, i, 'c');
    if (action === 'sky') {
      T.sky += skyDir * (0.12 + 0.28 * a) * level;
    } else if (action === 'sun') {
      const sign = T.az > 0.2 ? -1 : T.az < -0.2 ? 1 : (a < 0.5 ? -1 : 1);
      T.az = Math.max(-AZ_MAX, Math.min(AZ_MAX, T.az + sign * (0.6 + 0.6 * b) * level));
      T.el = (c * 0.2 - 0.04) * level;
    } else if (action === 'fog') {
      // the first turn starts at its colour: a fog not yet shown does not sweep through the hues
      const hue = fr(a + 0.37 * (i % 3));
      if (L.fogK < 0.02) L.fog = hue + Math.round(L.fog - hue);
      T.fog = hue + Math.round(T.fog - hue);
      T.fogK = FOG_K * level;
    } else if (action === 'palette') {
      T.pal += palDir * (0.06 + 0.1 * a) * level;
    } else {
      // a cue that plays: it runs from here on, and a new one replaces the one before it; a chase cut
      // short finishes its turn forward (to the next whole one), so the palette is never left off its pair
      if (fx.kind === 'chase') T.chase = Math.ceil(T.chase - 1e-9);
      fx.kind = action;
      fx.age = 0;
      fx.level = level;
      fx.dir = action === 'sweep' ? (L.az > 0 ? -1 : 1) : a < 0.5 ? -1 : 1;
      if (action === 'chase') {
        fx.total = level >= 1 ? CHASE_BEATS.full : CHASE_BEATS.calm;
        fx.beats = 1;
        fx.beat = fx.cur;
        fx.base = Math.ceil(T.chase - 1e-9);
        T.chase = fx.base + 1 / fx.total;
      }
    }
  }

  /** The playing cue's numbers after `sdt` seconds: the exposure, the sun's swing, the shared cue. */
  function play(sdt) {
    if (fx.kind === null) {
      L.exp = 1;
      L.sweep = 0;
      cueNow.kind = null;
      cueNow.amp = 0;
      return;
    }
    fx.age += sdt;
    const age = fx.age;
    const level = fx.level;
    let amp = 0;
    L.exp = 1;
    L.sweep = 0;
    if (fx.kind === 'blackout') {
      const dark = 1 - BLACKOUT.dark * level;
      const popAt = BLACKOUT.hold;
      if (age < 0.06) L.exp = 1 + (dark - 1) * (age / 0.06);
      else if (age < popAt) L.exp = dark;
      else L.exp = 1 + BLACKOUT.pop * level * Math.exp(-(age - popAt) / BLACKOUT.tau);
      amp = age < popAt ? 1 : Math.exp(-(age - popAt) / BLACKOUT.tau);
    } else if (fx.kind === 'sweep') {
      amp = Math.sin(Math.PI * Math.min(1, age / PLAY.sweep));
      L.sweep = fx.dir * SWEEP_ARC * level * amp;
    } else if (fx.kind === 'laser') {
      amp = Math.max(0, Math.min(1, age / 0.1, (PLAY.laser - age) / 0.4)) * level;
      L.sweep = fx.dir * FAN.arc * amp * Math.sin(2 * Math.PI * FAN.rate * age);
    } else {
      amp = fx.beats / fx.total;
    }
    const done = fx.kind === 'chase' ? fx.beats >= fx.total && age > 1 : age >= PLAY[fx.kind];
    if (done) {
      fx.kind = null;
      L.exp = 1;
      L.sweep = 0;
      amp = 0;
    }
    cueNow.kind = fx.kind;
    cueNow.amp = amp;
  }

  /** Run one cue and re-arm the gap; returns the action. */
  function fire(action, level, loud, vj = null) {
    // the VJ's own blackout moment keeps its region lit: the rig's blackout waits it out
    if (!(action === 'blackout' && vj?.moment?.kind === 'blackout')) cue(action, level);
    st.last = action;
    st.index++;
    st.cues++;
    st.bars = 0;
    regap(loud);
    return action;
  }

  function pick(loud, vj) {
    if (forcedAction) return forcedAction;
    if (vj) {
      const action = vj.fresh('light', rankActions({
        seed, index: st.index, loud, last: st.last, section: st.section,
      }));
      vj.seen('light', action);
      return action;
    }
    const pool = allowed(st.section);
    const choices = st.last === null ? pool : pool.filter((x) => x !== st.last);
    const r = hx(seed, st.index, `act${Math.floor(Math.min(1, Math.max(0, loud)) * 4)}`);
    return choices[Math.min(choices.length - 1, Math.floor(r * choices.length))];
  }

  return {
    L,
    T,
    cue: cueNow,
    state: st,
    /** A still at scene second `t` with the blackout held by the debug word: the cue is where its repeating schedule has it
     * (it begins every `STILL_BLACKOUT_S`), whatever came before. Any other word, or none: nothing changes. */
    hold(t) {
      if (forcedAction !== 'blackout') return;
      fx.kind = 'blackout';
      fx.level = 1;
      fx.age = t % STILL_BLACKOUT_S;
    },
    /**
     * Move `sdt` scene seconds. A downbeat (a `beat` event whose number is a multiple of 4) ends a
     * bar; the cue is due when the gap's bars have passed since the last one (or the section's
     * entry), and never in a break. Returns the action fired, or null.
     */
    step(sdt, {
      section = 'build', events = null, loud = 0.5, level = 1, vj = null,
    } = {}) {
      const live = level > 0 && !forcedOff;
      if (section !== st.section) {
        const was = st.section;
        st.section = section;
        if (section === 'break' && !forcedAction) st.bars = 0;
        regap(loud);
        // the first cue after a break waits at least two bars
        if (was === 'break' && st.gap < 2) {
          st.gap = 2;
          st.least = 2;
        }
      }
      let fired = null;
      // a build's tension (times the VJ's level: Calm halves it) quickens the cues: the gap is read at each downbeat
      const quick = vj && vj.part === 'build' ? tensionGap(vj.tension * Math.min(1, Math.max(0, vj.level ?? 1))) : 1;
      if (live && events) {
        for (const e of events) {
          if (e.type === 'vj-swap') {
            // a break is soft light with no cues: a swap there is ignored
            if (vj && e.cat === 'light' && allowed(st.section).includes(e.item) && !forcedAction && st.gap !== Infinity) {
              fired = fire(e.item, level, loud, vj);
            }
            continue;
          }
          if (e.type !== 'beat') continue;
          fx.cur = e.beat;
          // a colour chase steps once on each beat after the one that started it
          if (fx.kind === 'chase' && fx.beats < fx.total && e.beat !== fx.beat) {
            fx.beats++;
            T.chase = fx.base + fx.beats / fx.total;
          }
          if (e.beat % 4 !== 0) continue;
          if (st.gap === Infinity) continue;
          st.bars++;
          if (st.bars < (quick === 1 ? st.gap : Math.max(st.least, Math.round(st.raw * quick)))) continue;
          fired = fire(pick(loud, vj), level, loud, vj);
        }
      }
      if (!live) {
        // back to neutral by the shortest way: the sky and the palette to the nearest whole turn (the
        // colour of neutral), the fog's colour kept while its share fades, so no hue sweeps round
        T.sky = Math.round(L.sky);
        T.pal = Math.round(L.pal);
        T.fog = L.fog;
        T.fogK = 0;
        T.az = 0;
        T.el = 0;
        T.chase = Math.round(L.chase);
        fx.kind = null;
        st.bars = 0;
      }
      play(live ? sdt : 0);
      // the chase's turns are done when they have run whole ones: the same colour, so the number goes back
      if (fx.kind !== 'chase') {
        const whole = Math.floor(T.chase + 1e-9);
        if (whole >= 1 && L.chase > whole - 0.03) {
          T.chase -= whole;
          L.chase -= whole;
        }
      }
      const tau = !live ? TAU.off : level >= 1 ? TAU.full : TAU.calm;
      const k = sdt > 0 ? 1 - Math.exp(-sdt / tau) : 0;
      for (const key of KEYS) L[key] += (T[key] - L[key]) * k;
      L.chase += (T.chase - L.chase) * k;
      for (const key of TURNS) {
        const w = live ? Math.trunc(T[key]) : 0;
        if (w !== 0) {
          T[key] -= w;
          L[key] -= w;
        }
      }
      return fired;
    },
  };
}

/** Turn the sky's four hues of `spec` (colourSpec's) by the sky cue, in place. The sun and the light
 * keep theirs: a sky of another hue behind the same sun is the cue. */
export function litSpec(spec, L) {
  if (L.sky === 0) return spec;
  spec.hor[0] += L.sky;
  spec.mid[0] += L.sky;
  spec.zen[0] += L.sky;
  spec.skyB[0] += L.sky;
  return spec;
}

/** The sun's side and height of the mood's `az` and `el` with the sun cue's swing; never under the
 * horizon. Written into `out` (a pair kept by the caller) so nothing is allocated per frame. */
export function sunOf(az, el, L, out = [0, 0]) {
  out[0] = az + Math.max(-AZ_MAX, Math.min(AZ_MAX, L.az + (L.sweep ?? 0)));
  out[1] = Math.max(0.005, el + L.el);
  return out;
}

/** The light's level for the Motion level `motion` (full, calm, still): Full 1, Calm 0.5, Still 0;
 * prefers-reduced-motion (`reduced`) turns it off at any level. */
export const levelOf = (motion, reduced = false) => (reduced || motion === 'still' ? 0 : motion === 'calm' ? 0.5 : 1);
