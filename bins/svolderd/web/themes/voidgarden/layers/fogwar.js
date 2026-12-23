/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The fog of war's reveals (the pure half; tsl/fogwar.js draws them). While the `blackout` moment runs, the picture is a
// dim, blurred, desaturated copy of the scene and the music opens windows in it: a kick event blooms a spot that fades,
// a hat event sparkles a small short one, the bass widens the open ones, and a drop (a `section` event) lifts the fog for
// a bar. Spots roll on beat EVENTS only: with no events (silence, a pause, a mute) none starts and the open ones fade out.
// Still gives none; Calm gives the kicks only, smaller.
//
//   FOG                     the look's numbers (tunable)
//   SPOTS                   the fixed count of slots (the shader's uniform array)
//   placeOf(seed, n, out)   the n-th kick spot's centre `[x, y]` for the moment seed `seed`: x to the right, y DOWN
//                           (0 the top of the screen, like `screenUV`), both inside the frame's margin
//   hatPlaceOf(seed, n, out)   the n-th hat spot's centre, the same space
//   LOOK                    the per-appearance look's ranges (seeded by the moment, see `lookOf`)
//   lookOf(seed, out)       the moment's look into `out`: `dim` (the fog's light), `tint` (how far the palette colours it), `halo`
//                           (the halo's hue, 0 the accent, 1 the palette's light), `blur` (the blur's size factor), `beats` (a kick
//                           spot's life), `phase` (where its slow breathing starts)
//   rasterize(out, hat, packed, w, h, aspect)   the openings into the texture the shader reads (the fragment stage has no
//                           uniform buffer to spare, so the spots travel as a coarse screen texture): `packed` Uint8Array(4 * w * h),
//                           per texel `reveal`, `halo`, `glint` (a hat sparkle's bright core), 0 to 255, the top row first, like
//                           `screenUV`'s y down; from `out`'s spots, `hat` marking the hat sparkles
//   createFog()             `{ out, hat, state, step(dt, input) }`:
//                             `out`    Float32Array(SPOTS * 4): per slot `x, y, r, a` (screen heights for r; a 0 to 1, 0 = empty)
//                             `hat`    Uint8Array(SPOTS): 1 where the slot is a hat sparkle
//                             `state`  `{ lift, open, kicks, hats, dim, tint, halo, blur }` (the fog's lift 0 to 1, spots open now,
//                                      spawned so far; the look's values of now: the moment's, breathing slowly while it shows)
//                             `step(dt, input)`  `input`: `on` (the moment shows), `level` (Motion 1 / 0.5 / 0), `still` (paused
//                                      or muted), `events` (the director's), `bpm`, `bass` (0 to 1), `age` (the moment's age, s),
//                                      `seed` (the moment's); returns `out`
// Nothing here allocates per step.

export const SPOTS = 14;
export const FOG = Object.freeze({
  kickR: 0.17, // a kick spot's radius at full amplitude, in screen heights
  kickRise: 0.22, // seconds a kick spot takes to bloom
  kickLife: [0.8, 2.6], // a kick spot's life in seconds, whatever the tempo (LOOK.beats gives it in beats)
  hatR: 0.12, // a hat sparkle's radius
  hatLife: 0.3, // its life, seconds
  hatCore: 0.35, // the bright glint at its middle, a share of its radius
  bassWiden: 0.55, // the open kick spots' extra radius share at full bass
  bassAttack: 14, // the bass level's follow rates (per second): up, down
  bassRelease: 5,
  calmScale: 0.7, // Calm's radius share
  liftRise: 0.12, // the drop's lift: up over this, held to the end of the bar, down over liftFall
  liftFall: 0.5,
  liftSkipBeats: 1, // a drop in the moment's first beat does not lift the fog that began with it
  margin: [0.08, 0.1], // the places' margin: x, y (shares of the frame)
  edge: 0.45, // a spot's solid core, a share of its radius (the edge is soft from there out)
  haloSpan: [0.9, 1.7], // the halo's reach, shares of a spot's radius
});

export const LOOK = Object.freeze({
  dim: [0.35, 0.45], // the fog's light, a share of the scene's
  tint: [0.55, 1], // how far the palette's colour washes the dark copy (1 all the way)
  halo: [0, 1], // the halo's hue: the accent to the palette's light colour
  blur: [0.8, 1.4], // the blur's size factor
  beats: [3, 4], // a kick spot's life in beats
  breathe: 0.08, // the dim's slow swing, a share of itself
  breatheS: 7, // its period, seconds
});

const GOLD_X = 0.7548776662466927;
const GOLD_Y = 0.5698402909980532;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x) => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const easeOut = (x) => { const t = 1 - clamp01(x); return 1 - t * t * t; };
const frac = (x) => x - Math.floor(x);

const hash01 = (a, b) => {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 1, 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};
const fit = (u, v, out) => {
  const mx = FOG.margin[0];
  const my = FOG.margin[1];
  out[0] = mx + u * (1 - 2 * mx);
  out[1] = my + v * (1 - 2 * my);
  return out;
};

/** The n-th kick spot's centre for the moment seed `seed`, into `out` (a low-discrepancy walk with a seeded start and jitter). */
export function placeOf(seed, n, out) {
  const s = seed | 0;
  const u = frac(hash01(s, 1) + n * GOLD_X + (hash01(s, 2 * n + 3) - 0.5) * 0.08);
  const v = frac(hash01(s, 2) + n * GOLD_Y + (hash01(s, 2 * n + 4) - 0.5) * 0.08);
  return fit(u, v, out);
}

/** The n-th hat spot's centre, anywhere in the frame's margin. */
export function hatPlaceOf(seed, n, out) {
  const s = (seed | 0) ^ 0x5bd1e995;
  return fit(hash01(s, 2 * n + 1), hash01(s, 2 * n + 2), out);
}

const smooth = (a, b, x) => ease((x - a) / (b - a));
const span = (range, t) => range[0] + (range[1] - range[0]) * t;

/** The moment's look for the seed `seed`, into `out` (see the header). */
export function lookOf(seed, out) {
  const s = (seed | 0) ^ 0x2c1b3c6d;
  out.dim = span(LOOK.dim, hash01(s, 1));
  out.tint = span(LOOK.tint, hash01(s, 2));
  out.halo = span(LOOK.halo, hash01(s, 3));
  out.blur = span(LOOK.blur, hash01(s, 4));
  out.beats = span(LOOK.beats, hash01(s, 5));
  out.phase = hash01(s, 6) * 6.2831853;
  return out;
}

/** The openings of `out`'s spots into `packed` (`w` x `h`; see the header); `aspect` is the screen's width over its height. */
export function rasterize(out, hat, packed, w, h, aspect) {
  packed.fill(0);
  const reach = FOG.haloSpan[1];
  for (let k = 0; k < SPOTS; k++) {
    const a = out[4 * k + 3];
    if (!(a > 0)) continue;
    const sx = out[4 * k];
    const sy = out[4 * k + 1];
    const r = out[4 * k + 2];
    const glint = hat[k] === 1;
    const ry = r * reach; // screen heights
    const y0 = Math.max(0, Math.floor((sy - ry) * h - 1));
    const y1 = Math.min(h - 1, Math.ceil((sy + ry) * h + 1));
    const rx = ry / aspect; // the same in shares of the width
    const x0 = Math.max(0, Math.floor((sx - rx) * w - 1));
    const x1 = Math.min(w - 1, Math.ceil((sx + rx) * w + 1));
    for (let y = y0; y <= y1; y++) {
      const dy = (y + 0.5) / h - sy;
      for (let x = x0; x <= x1; x++) {
        const dx = ((x + 0.5) / w - sx) * aspect;
        const d = Math.sqrt(dx * dx + dy * dy);
        const open = (1 - smooth(r * FOG.edge, r, d)) * a;
        const halo = (1 - smooth(r * FOG.haloSpan[0], r * reach, d)) * a;
        const at = 4 * (y * w + x);
        const ro = Math.round(255 * open);
        const ho = Math.round(255 * halo);
        if (ro > packed[at]) packed[at] = ro;
        if (ho > packed[at + 1]) packed[at + 1] = ho;
        if (glint) {
          const go = Math.round(255 * (1 - smooth(0, r * FOG.hatCore, d)) * a);
          if (go > packed[at + 2]) packed[at + 2] = go;
        }
      }
    }
  }
  return packed;
}

export function createFog() {
  const out = new Float32Array(SPOTS * 4);
  const x = new Float32Array(SPOTS);
  const y = new Float32Array(SPOTS);
  const age = new Float32Array(SPOTS);
  const life = new Float32Array(SPOTS); // 0: the slot is free
  const rmax = new Float32Array(SPOTS);
  const kind = new Uint8Array(SPOTS); // 0 kick, 1 hat
  const spot = [0, 0];
  const look = { dim: 0.4, tint: 0.8, halo: 0.5, blur: 1, beats: 3.5, phase: 0 };
  const state = {
    lift: 0, open: 0, kicks: 0, hats: 0, dim: look.dim, tint: look.tint, halo: look.halo, blur: look.blur,
  };
  let seed = null;
  // the running scalars live in a typed array: a closure variable holding a double boxes a new number at each assignment
  const run = new Float64Array(4);
  const LAST_AGE = 0;
  const BASS = 1;
  const LIFT_LEFT = 2;
  const LIFT_LEN = 3;
  run[LIFT_LEN] = 1;

  const clear = () => {
    out.fill(0);
    life.fill(0);
    state.lift = 0;
    state.open = 0;
    run[LIFT_LEFT] = 0;
    run[BASS] = 0;
  };

  const slotFor = (steal) => {
    let worst = -1;
    let worstK = -1;
    for (let i = 0; i < SPOTS; i++) {
      if (!(life[i] > 0)) return i;
      const k = kind[i] === 0 ? age[i] / life[i] : 2; // when full a kick takes the oldest kick spot
      if (steal && kind[i] === 0 && k > worstK) { worst = i; worstK = k; }
    }
    return steal ? worst : -1;
  };

  const spawn = (isHat, amp, scale, beatS) => {
    const i = slotFor(!isHat);
    if (i < 0) return;
    if (isHat) hatPlaceOf(seed, state.hats++, spot);
    else placeOf(seed, state.kicks++, spot);
    x[i] = spot[0];
    y[i] = spot[1];
    age[i] = 0;
    kind[i] = isHat ? 1 : 0;
    const a = amp > 0 ? (amp > 1 ? 1 : amp) : 0.6;
    if (isHat) {
      life[i] = FOG.hatLife;
      rmax[i] = FOG.hatR * (0.8 + 0.4 * a);
    } else {
      const l = beatS * look.beats;
      life[i] = l < FOG.kickLife[0] ? FOG.kickLife[0] : l > FOG.kickLife[1] ? FOG.kickLife[1] : l;
      rmax[i] = FOG.kickR * (0.7 + 0.5 * a) * scale;
    }
  };

  return {
    out,
    hat: kind,
    state,
    step(dt, input) {
      const { on, level = 1, events, bpm = 120 } = input;
      if (!on) {
        if (seed !== null) { seed = null; clear(); }
        return out;
      }
      const moment = input.seed | 0;
      if (seed !== moment || input.age < run[LAST_AGE]) {
        // a new moment: the places start over, nothing of the last one stays
        clear();
        seed = moment;
        state.kicks = 0;
        state.hats = 0;
        lookOf(moment, look);
      }
      run[LAST_AGE] = input.age;
      const live = level > 0;
      const beatS = 60 / (bpm > 30 ? bpm : 30);
      const barS = beatS * 4;
      const still = Boolean(input.still);
      const calm = level < 1;
      if (live && !still && events) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          const type = e.type;
          if (type === 'kick') spawn(false, e.amp, calm ? FOG.calmScale : 1, beatS);
          else if (type === 'hat' && !calm) spawn(true, e.amp, 1, beatS);
          else if (type === 'section' && e.section === 'drop' && input.age > FOG.liftSkipBeats * beatS) {
            run[LIFT_LEFT] = barS;
            run[LIFT_LEN] = barS;
          }
        }
      }
      const want = live && !still ? clamp01(input.bass ?? 0) : 0;
      run[BASS] += (want - run[BASS]) * (1 - Math.exp(-dt * (want > run[BASS] ? FOG.bassAttack : FOG.bassRelease)));
      const widen = 1 + FOG.bassWiden * run[BASS];
      let open = 0;
      for (let i = 0; i < SPOTS; i++) {
        const o = i * 4;
        if (!(life[i] > 0)) { out[o + 3] = 0; continue; }
        age[i] += dt;
        if (age[i] >= life[i]) { life[i] = 0; out[o + 3] = 0; continue; }
        const t = age[i] / life[i];
        out[o] = x[i];
        out[o + 1] = y[i];
        if (kind[i] === 0) {
          out[o + 2] = rmax[i] * (0.35 + 0.65 * easeOut(age[i] / FOG.kickRise)) * widen;
          out[o + 3] = ease(age[i] / 0.04) * (1 - ease((t - 0.25) / 0.75));
        } else {
          out[o + 2] = rmax[i] * (1 - 0.4 * t);
          out[o + 3] = (1 - t) * (1 - t);
        }
        open++;
      }
      state.open = open;
      // the look's values of now: the moment's own, breathing while it shows
      const sway = Math.sin((input.age * 6.2831853) / LOOK.breatheS + look.phase);
      state.dim = look.dim * (1 + LOOK.breathe * sway);
      state.tint = look.tint;
      state.halo = clamp01(look.halo + 0.25 * Math.sin((input.age * 6.2831853) / (LOOK.breatheS * 1.7) + look.phase));
      state.blur = look.blur;
      if (run[LIFT_LEFT] > 0) {
        run[LIFT_LEFT] -= dt;
        const gone = run[LIFT_LEN] - run[LIFT_LEFT];
        state.lift = run[LIFT_LEFT] > 0 ? Math.min(ease(gone / FOG.liftRise), ease(run[LIFT_LEFT] / FOG.liftFall)) : 0;
      } else {
        state.lift = 0;
      }
      return out;
    },
  };
}
