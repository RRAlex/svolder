/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The river's own light, as plain numbers (the drawing is layers/river.js): pulses that travel along
// the water on the beat, each in the colour of a frequency band (the kick's bass, the snare's mids,
// the hat's highs), laid out by a pattern the song picks for each of its sections:
//
//   chase    a front runs off down the river, one a beat
//   strobe   bars of light flash in place ahead of the flight and die (a noisy, dense drop)
//   spread   a ring opens from the river's centre ahead of the camera
//   ripples  rings open from where the sphere stands over the water (its reflection), as many rings
//            as the music's flux asks
//
// The pick is a function of the seed, the section's number and the music, never a bar clock: a
// section's entry (an event) is what asks again. Pure: a function of the seed, the time, the
// events and the feed's numbers handed to `step`; no clock, no randomness but the seeded hashes, and
// nothing allocates in a step (the pool is made once). Without a director's events (a still, the
// readback frame of a seed) the beats are the scene's 120 a minute, replayed from the time, so a seed
// and a time give the same pulses.
//
//   PATTERNS                    the names; a pattern's number is its place (`kind` of a pulse is 0
//                               for a front along the river, 1 for a ring)
//   BANDS                       'bass', 'mid', 'high': a pulse's band is its place here
//   MAX_PULSES                  the pool's size
//   pickPattern(input)          the pattern of a seed, a section's number and the music
//   bandOf(input)               the band a beat is drawn in
//   createRiverPulses()         `{ pulses, pattern, forced, reset(seed), force(name), step(input) }`

import { hashStr, mulberry } from '../rng.js';

export const PATTERNS = Object.freeze(['chase', 'strobe', 'spread', 'ripples']);
export const BANDS = Object.freeze(['bass', 'mid', 'high']);

/** The pool's size: the shader reads this many, the budget's water steps use fewer of them. */
export const MAX_PULSES = 8;

/** How many beats a step with no events looks back (a still starts from nothing). */
const REPLAY_BEATS = 12;

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/**
 * The pattern for a section of a seed's track: weighted by the section and by how the music reads
 * (`energy`, 0 to 1, and `noisy`, 0 to 1: the spectral flatness with the flux's share). A noisy,
 * dense drop strobes; a quiet break ripples; a build spreads; a steady groove chases. `index` is the
 * number of the section the track has had, so the same section type twice need not give the same.
 */
export function pickPattern({
  seed = 1, index = 0, section = 'build', energy = 0.5, noisy = 0.2,
}) {
  const drop = section === 'drop' ? 1 : 0;
  const quiet = section === 'break' || section === 'intro' ? 1 : 0;
  const build = section === 'build' ? 1 : 0;
  const w = [
    0.8 + 0.8 * energy + 0.3 * build,
    0.1 + 5 * noisy * noisy * (0.4 + energy) * (0.5 + drop),
    0.5 + 1.2 * build + 0.4 * (1 - noisy),
    0.5 + 1.8 * quiet + 0.8 * (1 - energy),
  ];
  const total = w[0] + w[1] + w[2] + w[3];
  let r = mulberry(hashStr(`river:${seed}:${index}:${section}`))() * total;
  for (let i = 0; i < w.length; i++) {
    r -= w[i];
    if (r < 0) return PATTERNS[i];
  }
  return PATTERNS[0];
}

/**
 * The band a beat is drawn in, 0 (bass), 1 (mid) or 2 (high): the strongest of the groove's kick,
 * snare and hat (the hat a little less, it is the quiet one), and with none above 0.15 the beat's own
 * place in the bar (the kick on the one and three, the snare on the two and four, a high now and then).
 */
export function bandOf({
  kick = 0, snare = 0, hat = 0, beat = 0, seed = 1,
}) {
  return bandIndex(kick, snare, hat, beat, seed);
}

/** `bandOf` with the numbers as arguments (the step's own: no object made a beat). */
function bandIndex(kick, snare, hat, beat, seed) {
  const k = kick;
  const s = snare;
  const h = hat * 0.9;
  if (Math.max(k, s, h) > 0.15) return k >= s && k >= h ? 0 : s >= h ? 1 : 2;
  const n = ((Math.floor(beat) % 4) + 4) % 4;
  if (n === 0 || n === 2) return mulberry(hashStr(`rb:${seed}:${Math.floor(beat)}`))() < 0.2 ? 2 : 0;
  return 1;
}

/** The numbers of each pattern: how long a pulse lives (s), how fast its front runs (units a second),
 * and how wide it is (units). */
const SHAPE = Object.freeze({
  chase: { life: 3.6, speed: 46, width: 5.5 },
  strobe: { life: 0.55, speed: 0, width: 13 },
  spread: { life: 2.8, speed: 34, width: 3.4 },
  // the rings' reach is speed x life (about 114 units, twice the first look); the squared fall fades them out
  ripples: { life: 3.8, speed: 30, width: 1.6 },
});

/** The ripples' speed over the first look's (15): a train is this much longer, so the rings stay as close
 * together on the water as before (one pulse a beat, twice as far apart, each twice as long). */
export const TRAIN_STRETCH = 2;

/** How long a pulse's train of rings is (units): the width with the flux's share, times the stretch. */
export const trainOf = (width, flux) => width * (flux * 6 + 1.5) * TRAIN_STRETCH;

/** The pulse the pool holds before one is started: `amp` 0 draws nothing. */
const blank = () => ({
  ox: 0, oz: 0, born: 0, amp: 0, kind: 0, band: 0, speed: 0, width: 1, life: 1, solid: 0,
});

/** Make the pulses. `pulses` is the pool (each: `ox, oz` its origin in the world, `born` its time, `amp`
 * its strength when born, `kind` 0 or 1, `band`, `speed`, `width`, `life`,
 * `solid` 1 for one solid ring, 0 for a train). */
export function createRiverPulses() {
  const pulses = Array.from({ length: MAX_PULSES }, blank);
  const state = {
    seed: 1, section: 'build', index: 0, pattern: 'chase', slot: 0, last: null, beat: -1, forced: null,
  };

  function place(p, input, name, k) {
    const { cam, hero = null, riverX = null } = input;
    const z = cam.z;
    switch (name) {
      case 'strobe':
        p.oz = z - 22 - k * 38;
        p.ox = riverX ? riverX(p.oz) : cam.x;
        break;
      case 'spread':
        p.oz = z - 40;
        p.ox = riverX ? riverX(p.oz) : cam.x;
        break;
      case 'ripples':
        if (hero) {
          // the sphere's reflection: from the camera toward the sphere's foot by camY / (camY + heroY)
          const f = clamp((cam.y ?? 6) / Math.max((cam.y ?? 6) + Math.max(hero.y ?? 0, 0), 1e-6), 0, 1);
          p.ox = cam.x + (hero.x - cam.x) * f;
          p.oz = z + (hero.z - z) * f;
        } else {
          p.ox = cam.x;
          p.oz = z - 80;
        }
        break;
      default:
        p.oz = z - 4;
        p.ox = riverX ? riverX(p.oz) : cam.x;
    }
  }

  /** Start the pulses of one beat, born at `born` (a replayed beat is older than the step). */
  function fire(input, band, beat, born, amp) {
    const { calm = false, cap = MAX_PULSES } = input;
    if (cap < 1) return;
    let name = state.pattern;
    // a Calm level has no strobe: the same beats run as a slow front
    if (calm && name === 'strobe') name = 'chase';
    const shape = SHAPE[name];
    const count = name === 'strobe' ? 3 : 1;
    for (let k = 0; k < count; k++) {
      const p = pulses[state.slot % cap];
      state.slot = (state.slot + 1) % MAX_PULSES;
      place(p, input, name, k);
      p.born = born;
      p.kind = name === 'spread' || name === 'ripples' ? 1 : 0;
      p.solid = name === 'spread' ? 1 : 0;
      p.band = (band + k) % 3;
      const bass = p.band === 0 ? 1.15 : 1;
      p.amp = clamp(amp * bass * (calm ? 0.5 : 1), 0, 1.4);
      p.speed = shape.speed * (calm ? 0.5 : 1);
      p.width = shape.width * (p.band === 0 ? 1.3 : p.band === 2 ? 0.8 : 1);
      // a ripple's slot is reused after cap beats: a smaller pool's rings live shorter, so they fade, not cut
      p.life = shape.life * (calm ? 1.3 : 1) * (name === 'ripples' ? clamp(cap / MAX_PULSES, 0.1, 1) : 1);
    }
    state.beat = beat;
  }

  return {
    pulses,
    state,
    /** The pattern in force: the forced one, else the section's pick. */
    get pattern() { return state.forced ?? state.pattern; },
    /** Keep one pattern (a name of PATTERNS) on, or `null` for the music's choice. */
    force(name) {
      state.forced = PATTERNS.includes(name) ? name : null;
      if (state.forced) state.pattern = state.forced;
    },
    /** A seed's start: nothing carried over from the frames before it. */
    reset(seed = 1) {
      for (const p of pulses) Object.assign(p, blank());
      Object.assign(state, {
        seed, section: 'build', index: 0, slot: 0, last: null, beat: -1,
      });
      state.pattern = state.forced ?? pickPattern({ seed, index: 0, section: 'build' });
    },
    /**
     * One step. `input`: `t`, `cam` (`x, z`), `events` (the conductor's, or none), `groove` (`kick`,
     * `snare`, `hat`, `energy`, `beat`, `bpm`), `section`, `noisy` (0 to 1), `flux`, `hero` (`x, z` of
     * the sphere over the water, or none), `riverX(z)`, `calm`, `cap` (how many of the pool the
     * budget allows). Returns the pool.
     */
    step(input) {
      const {
        t, events = null, groove = {}, section = 'build', noisy = 0.2, calm = false,
      } = input;
      const energy = groove.energy ?? 0.5;
      // a section's entry asks the pick again
      let entered = false;
      if (state.last === null) {
        // the first step of a seed reads the music (the reset had none): the pick of its own number
        state.section = section;
        state.pattern = pickPattern({
          seed: state.seed, index: state.index, section, energy, noisy,
        });
      }
      if (events) {
        for (const e of events) {
          if (e.type === 'section') { entered = true; state.section = e.section ?? section; }
          else if (e.type === 'reseed') { entered = true; state.section = 'intro'; }
        }
      } else if (state.section !== section) {
        entered = true;
        state.section = section;
      }
      if (entered) {
        state.index++;
        state.pattern = pickPattern({
          seed: state.seed, index: state.index, section: state.section, energy, noisy,
        });
      }
      if (state.forced) state.pattern = state.forced;
      // the beats
      if (events) {
        for (const e of events) {
          if (e.type === 'beat') {
            fire(input, bandIndex(groove.kick ?? 0, groove.snare ?? 0, groove.hat ?? 0, e.beat, state.seed),
              e.beat, t, 0.7 + 0.3 * clamp(energy));
          } else if (e.type === 'peak' && !calm) {
            fire(input, 0, state.beat, t, 1);
          }
        }
        state.last = t;
      } else {
        // no events: the scene's 120 a minute, replayed from the time (a still starts from nothing)
        const bps = 2;
        const now = Math.floor(t * bps);
        const from = Math.max(
          state.last === null ? now - REPLAY_BEATS : Math.floor(state.last * bps),
          now - REPLAY_BEATS,
        );
        for (let n = from + 1; n <= now; n++) {
          const born = n / bps;
          // the groove of a replayed beat: the kick, snare and hat the feed's numbers would give
          fire(input, bandIndex(0, 0, 0, n, state.seed), n, born, 0.8);
        }
        state.last = t;
      }
      return pulses;
    },
  };
}

/**
 * A pulse's numbers for the shader at time `t`: `out` is `[ox, oz, r, amp, kind, band, width, solid]`
 * written in place. `r` is how far the front has run, `amp` the strength now (a fast rise, a long
 * fall), `solid` 1 for one solid ring and 0 for the train. A pulse past its life reads amp 0.
 */
export function pulseNow(p, t, out) {
  const age = t - p.born;
  const life01 = age / p.life;
  const live = p.amp > 0 && age >= 0 && life01 < 1;
  const rise = clamp(age / 0.06);
  const fall = (1 - life01) * (1 - life01);
  out[0] = p.ox;
  out[1] = p.oz;
  out[2] = Math.max(age, 0) * p.speed;
  out[3] = live ? p.amp * rise * fall : 0;
  out[4] = p.kind;
  out[5] = p.band;
  out[6] = p.width;
  out[7] = p.solid;
  return out;
}
