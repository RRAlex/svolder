/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The full-page hits stage: white flash, black frame, pulled plug (on a bar's last beat the picture falls in to a
// broad band, its own dimmed reflection and the scene's light round it, and snaps back on the downbeat), the negative, strobe burst, tear and glitch burst and
// the freeze burst (the picture held in 3 to 6 quick irregular holds over about a beat, so it reads
// as a shake and never as a hung GPU; a jolt frame on each release). Also the moment kinds `inverse`
// (the negative for a bar, eased edges) and `blackout` (the fog of war for a bar: the scene dimmed, blurred
// and drained of colour, opened by the music's spots, tsl/fogwar.js; back on the downbeat). A stage of the post chain (tsl/post.js), made once with it.
//
//   createHitStage(parts)   `parts` and the returned stage are those of tsl/drift.js; `strengths`
//                           has one uniform per name of `HITS` (vj/state.js) and `inverse` and
//                           `blackout` (the moments this stage draws), 0 at rest
//   holdOf(V)               whether the picture is held now: the scene skips the draw (at most 4 draws
//                           and 100 ms in a row, guarded in scene-wire.js); this only asks
//   HIT_SPEC                per kind: `beats` (its length in beats, for the VJ's pick) and `calm` (a gate:
//                           1 shown at Calm, 0 never shown; the halving at Calm is `V.hit.k`'s)
//   hitEnvelope(kind, age, dur, level)   a kind's strength 0 to 1 at `age` of `dur` seconds under the
//                           Motion `level`; 0 outside (0, dur) (a blackout holds from its ramp on, the
//                           conductor clears it), at Still, and for a jerky kind at Calm
//   FREEZE                  the freeze burst's numbers (tunable)
//   freezePattern(seed, beatS, out)      the hold windows of one burst, in seconds, into `out` (a
//                           Float64Array(PATTERN_SIZE): the count, then start and end of each)
//   holdAt(pattern, age)    whether `age` falls in a hold window
//   jolted(pattern, from, to)   the index of the last window that ended in (from, to], or -1
//   joltOf(pattern, from, to)   the window whose release the draw at `to` shows: one that ended in
//                           (from, to], else the one the draw lands in (the guard forced it), or -1
//   PLUG                    the pulled plug's numbers (tunable)
//   plugLead(beatS)         how long before the downbeat a plug begins, seconds: a beat, half a second at the most
//   plugBox(k, out)         the picture's half width and half height (0 to 0.5) at the plug's `k`
//   TURNED                  the negative's numbers (tunable)
//   turnedOver(parts, c)    the negative of the display-referred picture `c`, a node: every hue turned half a circle, and light and dark trading
//                           places only from the mid-tones up. The dark of a scene stays dark in its other colour, its mid-tones are the brightest, its
//                           lights are dark figures, and what has no colour of its own takes the scene's two. No pixel of it is over `TURNED.peak` of
//                           light, so none is near white, whatever it was
//   flashLight(parts, q)    the light of the flash between two scenes at the place `q` of the screen: a white middle, beams of the scene's one colour out of it over the other
//   journeyCover(parts, c, { strength, colour, lit, q, time, tones, play })
//                           the picture `c` under the cover of a journey's switch: a flat colour, or the cloud a flight goes through or the lamps of a bore, lit in the two
//                           colours `tones` (the scene's, when none are given). `parts.sheet` reads the sheet of cloud (tsl/cloud-sheet.js)
//   coverPlay()             how a flight's cloud looks and moves with the music: numbers for `play`
//   coverTones(tones, goals, covered, dt)
//                           moves `tones` to the scene's two colours `goals`: at once, or gliding while a cover is on, under which the scene changes
//   OPEN_W, OPEN_H          the fog's openings texture, in texels (layers/fogwar.js `rasterize`)
//   FRAME_KINDS             the kinds that take the whole frame (white, black, plug, strobe). The
//                           stage's `full` uniform is the strength (0 to 1) of those that set its colour (all but the plug, which
//                           is a picture of the scene and keeps the world's look), by which the post chain lays the
//                           plain composite over a world's post hook (the hit stays the last word on the frame);
//                           `turned` is the negative's, over black and white alone
//
// `V.hit`'s `k` scales the kind's envelope (1: as written; 0.5 at Calm: k owns the halving). With a
// neutral `V` every strength is 0, `uv` and `color` return their input after two uniform tests (the
// graph holds copies of the input), and `holdOf` is false. Nothing
// here allocates per frame: the pattern of the burst in force is made once, when its seed arrives.
// `held.swap()` changes `held[0]`: a texture node that reads it sets its `.value` each update.

import { HITS } from '../vj/state.js';
import { clamp, smooth } from '../num.js';
import { mulberry } from '../rng.js';
import { createFog, hash01, rasterize } from '../layers/fogwar.js';
import { SHEET } from './cloud-sheet.js';
import { createFogShader } from './fogwar.js';

/** The stage's strengths, by name: the hits and the two frame moments drawn here. */
export const HIT_STRENGTHS = Object.freeze([...HITS, 'inverse', 'blackout']);
/** The kinds that take the whole frame, and those of them that set its colour (a world's post hook would tint it). */
export const FRAME_KINDS = Object.freeze(['white', 'black', 'plug', 'strobe']);
const FULL_KINDS = FRAME_KINDS.filter((kind) => kind !== 'plug');

const soft = Object.freeze({ calm: 1 });
const jerky = Object.freeze({ calm: 0 });
/** Per kind: `beats` (length in beats) and `calm` (1: shown at Calm; 0: the jerky kinds, never shown). */
export const HIT_SPEC = Object.freeze({
  white: Object.freeze({ beats: 0.5, ...soft }),
  black: Object.freeze({ beats: 0.25, ...soft }),
  plug: Object.freeze({ beats: 1, ...soft }),
  negative: Object.freeze({ beats: 1, ...soft }),
  strobe: Object.freeze({ beats: 1, ...jerky }),
  tear: Object.freeze({ beats: 0.75, ...jerky }),
  freeze: Object.freeze({ beats: 1, ...jerky }),
  inverse: Object.freeze({ beats: 4, ...soft }),
  blackout: Object.freeze({ beats: 4, ...soft }),
  // the effects' hits (vj/state.js): a length, a Calm gate and where the conductor may pick it (`when`)
  blinders: Object.freeze({ beats: 4, ...soft, when: 'any' }),
  'strobe-run': Object.freeze({ beats: 4, ...jerky, when: 'pre-drop' }),
  'ring-burst': Object.freeze({ beats: 1, ...soft, when: 'any' }),
  sweep: Object.freeze({ beats: 4, ...soft, when: 'any' }),
  camflash: Object.freeze({ beats: 2, ...soft, when: 'drop' }),
  crash: Object.freeze({ beats: 1, ...soft, when: 'drop' }),
  roll: Object.freeze({ beats: 4, ...jerky, when: 'drop' }),
});

/** Where the conductor may pick a hit (`HIT_SPEC[kind].when`, `any` for a kind without one): `any` at a drop and at
 * another section change, `drop` at a drop's entry only, `pre-drop` about a bar before a drop (the director's pending
 * drop). */
export const WHEN = Object.freeze(['any', 'drop', 'pre-drop']);

/** The flash patterns: drawn by their own pass (layers/flash.js, tsl/flash.js) over the post chain's picture, never in
 * the composite, so this stage gives them no strength. */
export const FLASH_HITS = Object.freeze([
  'blinders',
  'strobe-run',
  'ring-burst',
  'sweep',
  'camflash',
]);

/** The camera's hits: the camera reads `V.hit` itself (vj/timewarp.js, motion.js); this stage gives them no strength, so
 * the composite's hit branches do not run for a camera move. */
export const CAMERA_HITS = Object.freeze([
  'crash',
  'roll',
]);

/** The hits with no body yet, one name a line: they pick, cost their slot and draw nothing. A body
 * removes its own line. */
export const NO_BODY = Object.freeze([
]);

/** The look's numbers, tunable at the look run. */
export const FREEZE = Object.freeze({
  holdsMin: 3, holdsMax: 6, // holds in a burst
  drawsMin: 2, drawsMax: 4, fps: 60, // a hold lasts 2 to 4 draws at 60 a second
  capS: 0.1, // and never over 100 ms
  gapMinS: 0.035, // the least between two holds: a draw at 30 a second or more shows between them
  spanOf: 0.9, spanMinS: 0.4, spanMaxS: 1.2, // a burst runs about a beat, inside the hit
  fillOf: 0.6, // the holds take at most this share of the span
  joltMin: 0.01, joltMax: 0.02, // the release's offset, a share of the frame
});
/** The pulled plug: `mostS` the longest it runs, seconds; `least` the share of the screen's width and height the picture has at its smallest, which it has reached by
 * `by` of the plug's length; `dim` how much of the reflection round it is seen, `reach` over how many screen heights it fades; `edge` how much more of it right at the picture,
 * whose light spills over there; `glow` how bright the scene's own light is, and `deep` how much deeper its colours are than on the screen. */
export const PLUG = Object.freeze({
  mostS: 0.5, least: Object.freeze([0.74, 0.46]), by: 0.72, dim: 0.46, reach: 0.36, edge: 0.48, glow: 0.15, deep: 1.7,
});
export const plugLead = (beatS) => Math.min(HIT_SPEC.plug.beats * beatS, PLUG.mostS);
/** The flash warp's white (seconds): it runs `inS` (a range) to the world's switch, is full from `leadS` before the
 * switch until `holdS` after it, then fades over `fadeS`. */
export const FLASH = Object.freeze({
  inS: [0.3, 0.45], leadS: 0.08, holdS: 0.12, fadeS: 0.25,
});
/** The length of a flash whose world changes at `switchAt`. */
export const flashLength = (switchAt) => switchAt + FLASH.holdS + FLASH.fadeS;
/** The flash's strength (0 to 1) at `age` for a switch at `switchAt` and a length `dur`: a quick ease up to full
 * `leadS` before the switch, full to `holdS` after it, then a quick fade to `dur`. */
export function flashEnvelope(age, switchAt, dur) {
  if (!(age > 0) || age >= dur) return 0;
  const fullAt = Math.max(switchAt - FLASH.leadS, 1e-3);
  if (age < fullAt) return smooth(age / fullAt);
  const fadeAt = switchAt + FLASH.holdS;
  if (age <= fadeAt) return 1;
  return 1 - smooth((age - fadeAt) / Math.max(dur - fadeAt, 1e-3));
}
export const STROBE_HZ = 16;
const TEAR_ROWS = 28;
const TEAR_HZ = 20;
export const PATTERN_SIZE = 1 + 2 * FREEZE.holdsMax;

/** The negative: the light (display luma) of the mid-tone that turns out the brightest and how bright that is; what black and white turn into; how round the
 * peak is; how much of the scene's colours goes to what has none (all of it under `pale` of saturation, none over `full`); how much deeper the colours get. */
export const TURNED = Object.freeze({
  at: 0.4, peak: 0.66, black: 0.04, white: 0.05, round: 0.09, tint: 0.65, pale: 0.08, full: 0.45, deep: 1.4,
});

/** 0 to 1 over the first `rise` of `p`, 1 until `1 - fall`, then back to 0 at 1. */
const trapezoid = (p, rise, fall) => Math.min(smooth(p / rise), smooth((1 - p) / fall));

/** A kind's strength before the level: its envelope over `p`, 0 to 1 of its length. */
function shape(kind, p) {
  switch (kind) {
    case 'white': return p < 0.06 ? p / 0.06 : (1 - (p - 0.06) / 0.94) ** 2.2;
    case 'black': return trapezoid(p, 0.08, 0.3);
    case 'plug': return Math.min(1, p / PLUG.by);
    case 'negative': return trapezoid(p, 0.05, 0.1);
    case 'strobe': return 0.9 * trapezoid(p, 0.1, 0.15);
    case 'tear': return trapezoid(p, 0.1, 0.3);
    case 'freeze': return 1;
    case 'inverse': return trapezoid(p, 0.015, 0.04);
    case 'blackout': return smooth(p / 0.05);
    default: return 0;
  }
}

/** The strength of `kind` at `age` of `dur` seconds under the Motion `level` (1 / 0.5 / 0): 0 outside
 * (0, dur) (a plug ends with a cut: the downbeat), at Still, and for a jerky kind at Calm. A blackout
 * stays at full strength past `dur`: the conductor clears it on the downbeat. The soft kinds are not
 * halved here at Calm: `V.hit.k` is. */
export function hitEnvelope(kind, age, dur, level) {
  const spec = HIT_SPEC[kind];
  if (!spec || !(level > 0) || !(dur > 0) || !(age > 0)) return 0;
  if (level < 1 && spec.calm === 0) return 0;
  if (age >= dur) return kind === 'blackout' ? 1 : 0;
  return shape(kind, age / dur);
}

/** The hold windows of the burst of `seed` over about `beatS` seconds, into `out`: `out[0]` the
 * count (3 to 6, fewer when the span cannot fit them), then `out[1 + 2i]` and `out[2 + 2i]`, the start and end of hold `i` in seconds.
 * Each hold is 2 to 4 draws at 60 and never over 100 ms; the gaps are uneven. */
export function freezePattern(seed, beatS, out) {
  const r = mulberry((Number(seed) ^ 0x7f4a7c15) | 0);
  const span = Math.min(FREEZE.spanMaxS, Math.max(FREEZE.spanMinS, beatS * FREEZE.spanOf));
  const picked = FREEZE.holdsMin + Math.floor(r() * (FREEZE.holdsMax - FREEZE.holdsMin + 1));
  // as many holds as the span fits with the shortest hold and the least gap each
  const n = Math.min(picked, Math.max(1, Math.floor(span / (FREEZE.gapMinS + FREEZE.drawsMin / FREEZE.fps))));
  const draws = [];
  for (let i = 0; i < n; i++) {
    draws.push(FREEZE.drawsMin + Math.floor(r() * (FREEZE.drawsMax - FREEZE.drawsMin + 1)));
  }
  const len = (d) => Math.min(FREEZE.capS, d / FREEZE.fps);
  let total = draws.reduce((s, d) => s + len(d), 0);
  const room = Math.min(span * FREEZE.fillOf, span - n * FREEZE.gapMinS);
  for (let i = 0; i < n && total > room; i++) {
    total -= len(draws[i]) - len(FREEZE.drawsMin);
    draws[i] = FREEZE.drawsMin;
  }
  const gaps = Array.from({ length: n }, () => 0.5 + r());
  const weight = gaps.reduce((s, g) => s + g, 0);
  const free = Math.max(0, span - total - n * FREEZE.gapMinS);
  let at = 0;
  out[0] = n;
  for (let i = 0; i < n; i++) {
    at += FREEZE.gapMinS + (free * gaps[i]) / weight;
    out[1 + 2 * i] = at;
    at += len(draws[i]);
    out[2 + 2 * i] = at;
  }
  return out;
}

/** Whether `age` (seconds) is inside a hold window of `pattern`. */
export function holdAt(pattern, age) {
  for (let i = 0; i < pattern[0]; i++) {
    if (age >= pattern[1 + 2 * i] && age < pattern[2 + 2 * i]) return true;
  }
  return false;
}

/** The index of the last hold window that ended in (`from`, `to`], or -1: the release a draw shows. */
export function jolted(pattern, from, to) {
  let found = -1;
  for (let i = 0; i < pattern[0]; i++) {
    const end = pattern[2 + 2 * i];
    if (end > from && end <= to) found = i;
  }
  return found;
}

/** The index of the hold window the draw at `to` (after one at `from`) shows the release of: the last
 * that ended in (`from`, `to`], else the one `to` falls in (a draw the guard forced inside a hold
 * ends that hold early), else -1. */
export function joltOf(pattern, from, to) {
  const ended = jolted(pattern, from, to);
  if (ended >= 0) return ended;
  for (let i = 0; i < pattern[0]; i++) {
    if (to >= pattern[1 + 2 * i] && to < pattern[2 + 2 * i]) return i;
  }
  return -1;
}

/** The plug's picture box at its `k` (0 to 1), into `out` `[halfWidth, halfHeight]` (0 to 0.5): it falls in to a band first, and
 * closes in from the sides as it gets there. */
export function plugBox(k, out) {
  out[0] = 0.5 * (1 + (PLUG.least[0] - 1) * smooth((k - 0.35) / 0.65));
  out[1] = 0.5 * (1 + (PLUG.least[1] - 1) * smooth(k / 0.8));
  return out;
}

// the burst in force: made once when its seed or length changes (a pick, not a frame)
const live = { seed: null, beatS: null, pattern: new Float64Array(PATTERN_SIZE) };
function patternFor(seed, beatS) {
  if (live.seed !== seed || live.beatS !== beatS) {
    live.seed = seed;
    live.beatS = beatS;
    freezePattern(seed, beatS, live.pattern);
  }
  return live.pattern;
}

/** Whether the picture is held for `V`: the draw is skipped. */
export function holdOf(V) {
  if (!V || !((V.level ?? 1) > 0)) return false;
  if (V.hold) return true;
  const hit = V.hit;
  if (!hit || hit.kind !== 'freeze' || V.level < 1 || !(hit.dur > hit.age)) return false;
  return holdAt(patternFor(hit.seed, hit.dur), hit.age);
}

/** The size of the fog's openings texture, in texels (the screen, coarse: it is sampled with a linear filter). */
export const OPEN_W = 160;
export const OPEN_H = 90;

/** A colour of the scene (linear) as the screen shows it, at its brightest. */
const screenOf = ({ max, pow, vec3 }, c) => {
  const v = pow(max(vec3(c), 0), vec3(0.4545));
  return v.div(max(max(v.x, max(v.y, v.z)), 0.001));
};

/** What is round the picture of a pulled plug, at the place `q` of the screen: `c` is the picture's own reflection there (the stage's `uv` folds it at the edges of the box of
 * half size `half`), dimmed and fading outward into the scene's two colours; the light of the picture spills over its edges by `k`. Inside the box it is `c`. */
export function roundPlug({ S, u }, c, q, half, k) {
  const {
    vec2, vec3, float, mix, max, abs, exp, dot, smoothstep, length,
  } = S;
  const away = length(max(abs(q.sub(0.5)).sub(half), 0).mul(vec2(16 / 9, 1))).toVar();
  const fade = exp(away.div(-PLUG.reach)).toVar();
  // the first colour next to the picture, the second at the corners
  const tone = mix(screenOf(S, u.colB), screenOf(S, u.colA), fade).toVar();
  const light = max(mix(vec3(dot(tone, vec3(0.2126, 0.7152, 0.0722))), tone, PLUG.deep), 0).mul(float(1).sub(fade.mul(0.65))).mul(PLUG.glow);
  const seen = fade.mul(PLUG.dim).add(exp(away.mul(-26)).mul(PLUG.edge).mul(k));
  return mix(c, c.mul(seen).add(light), smoothstep(float(0), float(0.004), away));
}

export function turnedOver({ S, u }, c) {
  const {
    vec3, float, mix, max, min, dot, smoothstep, clamp,
  } = S;
  const Y = vec3(0.2126, 0.7152, 0.0722);
  const hi = max(c.x, max(c.y, c.z)).toVar();
  const lo = min(c.x, min(c.y, c.z)).toVar();
  const l = clamp(dot(c, Y), 0, 1).toVar();
  // the hue half a circle on; a grey's is the scene's
  const own = vec3(hi.add(lo)).sub(c).div(max(hi, 0.001));
  const full = hi.sub(lo).div(max(hi, 0.02));
  const scene = mix(screenOf(S, u.colB), screenOf(S, u.colA), smoothstep(0.15, 0.5, l));
  const hue = mix(own, scene, float(1).sub(smoothstep(TURNED.pale, TURNED.full, full)).mul(TURNED.tint)).toVar();
  hue.assign(max(mix(vec3(dot(hue, Y)), hue, TURNED.deep), 0));
  // up from black to the peak, down from it to white: the lower of the two slopes, rounded where they meet
  const up = l.mul((TURNED.peak - TURNED.black) / TURNED.at).add(TURNED.black).toVar();
  const down = float(1).sub(l).mul((TURNED.peak - TURNED.white) / (1 - TURNED.at)).add(TURNED.white).toVar();
  const k = clamp(down.sub(up).div(2 * TURNED.round).add(0.5), 0, 1).toVar();
  const light = mix(down, up, k).sub(k.mul(float(1).sub(k)).mul(TURNED.round)).toVar();
  // that hue at that light: what no screen can show so bright goes toward white, no brighter
  const lit = hue.mul(light.div(max(dot(hue, Y), 0.001))).toVar();
  const most = max(1, max(lit.x, max(lit.y, lit.z)));
  const shown = lit.div(most).toVar();
  const left = light.sub(dot(shown, Y)).toVar();
  return mix(shown, vec3(1), clamp(left.div(max(float(1).sub(dot(shown, Y)), 0.001)), 0, 1));
}

/** How wide the white middle of the flash between two scenes is and the first colour's glow round it (screen heights); how bright the second colour is round them and at the
 * corners; how bright a colour stands, a grey one the darker: at the light of a colour it would be a white. */
export const FLASH_LIGHT = Object.freeze({ white: 0.24, glow: 0.42, round: [0.92, 0.5], light: [0.62, 0.94] });
export function flashLight({ S, u }, q) {
  const {
    vec2, vec3, float, mix, max, min, sin, exp, smoothstep, length, atan,
  } = S;
  const p = q.sub(0.5).mul(vec2(16 / 9, 1)).toVar();
  const d = length(p).toVar();
  const lamp = (of) => {
    const c = screenOf(S, of).toVar();
    const top = max(c.x, max(c.y, c.z)).add(0.001).toVar();
    const full = float(1).sub(min(c.x, min(c.y, c.z)).div(top));
    return c.div(top).mul(mix(float(FLASH_LIGHT.light[0]), float(FLASH_LIGHT.light[1]), smoothstep(0.1, 0.5, full))).toVar();
  };
  // beams of the first colour, each its own width and light, out of the middle and over the second, which falls off to the corners
  const turn = atan(p.y, p.x).toVar();
  const wave = (n, speed) => sin(turn.mul(n).add(u.time.mul(speed)));
  const beam = smoothstep(-0.05, 0.85, wave(11, 0.9).mul(wave(17, -1.7)).mul(0.62).add(wave(31, 0.6).mul(wave(7, -1.1)).mul(0.38)));
  const beams = beam.mul(wave(53, -2.3).mul(wave(29, 1)).mul(0.22).add(0.78)).mul(exp(d.mul(-1.25))).mul(smoothstep(0.04, 0.3, d)).mul(1.7);
  const bell = (wide) => { const x = d.div(wide).toVar(); return exp(x.mul(x).negate()); };
  const first = min(bell(FLASH_LIGHT.glow).mul(0.9).add(beams), 1).toVar();
  const round = lamp(u.colB).mul(mix(float(FLASH_LIGHT.round[0]), float(FLASH_LIGHT.round[1]), smoothstep(0.2, 1.05, d))).mul(first.mul(-0.55).add(1));
  return mix(min(round.add(lamp(u.colA).mul(first)), vec3(1)), vec3(1), bell(FLASH_LIGHT.white));
}

/** How long the colours of a cover take to those of the scene that came under it (seconds, to two thirds of the way). */
const TONES_TO = 0.3;
export function coverTones(tones, goals, covered, dt) {
  const k = covered && dt > 0 ? 1 - Math.exp(-dt / TONES_TO) : 1;
  for (let i = 0; i < tones.length; i++) tones[i].lerp(goals[i], k);
}

/** The cloud a flight goes through: `layers` banks one behind the other, each coming nearer from `far` to `near` (heaps to a screen's height) and thinning out as it passes,
 * `rate` of a bank's whole way in a second of the flight's clock. */
const BANKS = Object.freeze({
  layers: 3, rate: 0.27, near: 0.55, far: 3.4,
});
/** At the place `q` of the screen: the colour, and in w how much of it the near cloud is. The light stands behind the cloud in the second of `tones`, the shade is
 * the first's. `way`: 1 flying up, -1 down; `play` as in `journeyCover`. */
function litBanks({ S, u, sheet }, q, tones, way, { clock, beat, shape }) {
  const {
    vec2, vec3, vec4, float, mix, dot, max, smoothstep, fract, floor, length, exp,
  } = S;
  const p = q.sub(0.5).mul(vec2(16 / 9, 1)).toVar();
  const [a, b] = tones.map((c) => screenOf(S, c).toVar());
  const left = float(1).toVar();
  // what is seen of all banks together, each by its share: how far it leans to the light, how open to it, how thick, how far off
  const seen = vec4(0, 0, 0, 0).toVar();
  const key = vec2(...SHEET.key);
  // (the finer sheet's own lean, turned back, on the same light; and what both come to where the cloud lies level)
  const [kx, ky] = SHEET.key;
  const turned = vec2((2 * kx + ky) * 0.2, (2 * ky - kx) * 0.2);
  const level = 0.5 * (kx + ky) + 0.1 * kx + 0.3 * ky;
  // the sheet lies turned by the flight's own angle, and the light with it
  const onSheet = (v) => vec2(dot(v, shape.xy), v.y.mul(shape.x).sub(v.x.mul(shape.y)));
  const sun = vec2(shape.x.mul(key.x).sub(shape.y.mul(key.y)), shape.y.mul(key.x).add(shape.x.mul(key.y)));
  const glow = exp(length(p.sub(sun.mul(0.62))).mul(-1.7)).mul(beat.mul(0.45).add(0.85)).toVar();
  const back = mix(a.mul(0.34), b.mul(0.95), glow).toVar();
  const turn = clock.mul(BANKS.rate * BANKS.layers).toVar();
  const whole = floor(turn).toVar();
  const part = fract(turn).toVar();
  const from = onSheet(p.sub(vec2(0.08, way.mul(-0.3)))).mul(vec2(shape.z, 1)).mul(shape.w).toVar();
  for (let i = 0; i < BANKS.layers; i++) {
    S.If(left.greaterThan(0.05), () => {
      const z = float(i + 1).sub(part).div(BANKS.layers).toVar(); // 0 at the eye, 1 far off
      const own = whole.sub(i);
      const at = from.mul(mix(float(BANKS.near), float(BANKS.far), z)).add(vec2(own.mul(2.63), own.mul(5.19))).toVar();
      const big = sheet(at, 0).toVar();
      const edge = float(0.7).sub(smoothstep(0, 0.3, z).mul(0.32)).sub(z.mul(0.08)).toVar();
      // (nothing is seen of a gap, whatever the finer sheet says)
      S.If(big.x.greaterThan(edge.sub(0.15)), () => {
        // the same sheet once more, turned and over four times as fine
        const fine = sheet(vec2(at.x.mul(4).add(at.y.mul(2)), at.y.mul(4).sub(at.x.mul(2))), 0).toVar();
        const thick = big.x.add(fine.x.mul(0.3)).sub(0.15).toVar();
        const see = smoothstep(edge, edge.add(0.11), thick).mul(smoothstep(0, 0.06, z)).mul(left).toVar(); // (gone as it passes the eye)
        seen.addAssign(vec4(dot(big.yz, key).add(dot(fine.yz, turned)), big.w, thick, z).mul(see));
        left.subAssign(see);
      });
    });
  }
  const whole1 = float(1).sub(left).toVar();
  const [side, open, thick, off] = ['x', 'y', 'z', 'w'].map((k) => seen[k].div(max(whole1, 0.01)));
  const lean = side.sub(level).mul(2).toVar();
  const lit = smoothstep(-0.55, 0.9, lean).mul(open.mul(0.8).add(0.2)).toVar();
  const under = smoothstep(-0.3, 0.9, lean.negate());
  const deep = smoothstep(0.36, 0.72, thick).toVar();
  const body = b.mul(lit.mul(lit).mul(1.35)).add(a.mul(under.mul(0.5).add(0.08))).mul(deep.mul(0.6).add(0.5)).toVar();
  // thin cloud lets the light behind it through, the best lit is nearly white, and far off all is the air's own colour
  body.addAssign(b.mul(glow.mul(float(1).sub(deep)).mul(0.5)));
  body.assign(mix(body, vec3(1), smoothstep(0.55, 1, lit).mul(0.45)));
  body.assign(mix(body, back, smoothstep(0.35, 1, off).mul(0.85)));
  return vec4(mix(back, body, whole1), smoothstep(0.2, 0.75, whole1.sub(seen.w)));
}

/** The lamps along a bore that the flight is in, streaming past out of the dark ahead in the scene's two colours, and their light on its wall: rows of `n` round it, `rate` of them
 * along a unit of its depth, `thin` how narrow. */
const LAMPS = Object.freeze([{ n: 9, rate: 0.42, thin: 16, light: 1 }, { n: 26, rate: 0.75, thin: 14, light: 0.75 }]);
function litBore({ S }, q, time, tones) {
  const {
    vec2, vec3, float, mix, sin, exp, smoothstep, step, max, length, atan, floor, fract,
  } = S;
  const TAU = Math.PI * 2;
  const any = (v) => fract(sin(v).mul(4375.85453));
  const p = q.sub(0.5).mul(vec2(16 / 9 / 1.25, 1)).toVar();
  const d = max(length(p), 0.012).toVar();
  const turn = atan(p.y, p.x).div(TAU).add(0.5).toVar();
  const depth = float(0.3).div(d).add(time.mul(2.6)).toVar();
  const near = smoothstep(0.03, 0.42, d).toVar();
  const [a, b] = tones.map((c) => screenOf(S, c).toVar());
  const wound = sin(depth.mul(1.1).add(turn.mul(TAU * 2))).mul(0.5).add(0.5);
  const rough = sin(depth.mul(5).add(sin(turn.mul(TAU * 5).add(depth)).mul(1.4))).mul(0.38).add(0.62);
  const out = mix(a, b, wound).mul(rough).mul(near).mul(0.24).toVar();
  for (const { n, rate, thin, light } of LAMPS) {
    const row = turn.mul(n).add(0.5 * (n % 2)).toVar();
    const i = floor(row).sub(floor(floor(row).div(n)).mul(n)).toVar();
    const f = fract(row).sub(0.5).toVar();
    const own = any(i.mul(12.9898).add(n)).toVar();
    const z = depth.mul(rate).mul(own.mul(0.4).add(0.8)).add(own.mul(7)).toVar();
    const lamp = any(i.mul(7.23).add(floor(z).mul(3.77)).add(n)).toVar();
    const along = fract(z).toVar();
    const lit = exp(f.mul(f).mul(-thin)).mul(smoothstep(0, 0.1, along)).mul(float(1).sub(smoothstep(0.1, 0.75, along))).mul(step(0.42, lamp)).mul(near).mul(light);
    const hue = mix(a, b, step(0.5, fract(lamp.mul(7.3))));
    out.addAssign(mix(hue, vec3(1), exp(f.mul(f).mul(-thin * 7)).mul(0.45)).mul(lit));
  }
  return out;
}

/** The picture `c` under a journey's cover (vj/journey.js `coverOf`) of `strength`: the flat colour `colour`, or, by `lit`, 1 or 3 the cloud the flight goes through, up or down,
 * 2 the lamps of a bore, both in the scene's own light (`q` the place on the screen, `time` seconds, `tones` its two colours). The cloud comes in and goes in tatters, the
 * nearest first. `play`: how this flight's cloud looks and moves (`coverPlay`). */
export function journeyCover(parts, c, {
  strength, colour, lit, q, time, tones = [parts.u.colA, parts.u.colB], play = null,
}) {
  const { S } = parts;
  const over = S.vec3(colour).toVar();
  const k = S.float(strength).toVar();
  S.If(lit.greaterThan(1.5).and(lit.lessThan(2.5)), () => { over.assign(litBore(parts, q, time, tones)); })
    .ElseIf(lit.greaterThan(0.5), () => {
      const cloud = litBanks(parts, q, tones, S.mix(S.float(1), S.float(-1), S.step(2.5, lit)), play ?? { clock: time, beat: S.float(0), shape: S.vec4(1, 0, 1, 1) }).toVar();
      over.assign(cloud.xyz);
      k.assign(S.smoothstep(0, 1, strength.mul(2.2).sub(S.float(1).sub(cloud.w).mul(1.2))));
    });
  return S.mix(c, over, k);
}

/** What a flight's cloud is like, from what is heard as it begins, and how it moves then. `step(on, kind, dt, heard)`: `on` whether the cover is there, `kind` the journey's
 * place among its kinds, `heard` `{ loud, bass, high, kick, seed }`. `clock` runs with the music, faster on a kick; `beat` is the light behind the cloud, 0 to 1;
 * `shape` how the sheet lies: the cosine and sine of its turn, how drawn out it is, how small its heaps are. Loud and low: great towers; quiet or high: small heaps drawn into streaks. */
export function coverPlay() {
  let was = false;
  const play = { clock: 0, beat: 0, shape: [1, 0, 1, 1] };
  return Object.assign(play, {
    step(on, kind, dt, {
      loud = 0.35, bass = 0.3, high = 0.3, kick = 0, seed = 0,
    } = {}) {
      if (on && !was) {
        const thin = clamp(0.5 + (high - bass) * 1.1 - (loud - 0.35) * 0.8);
        const turn = ((kind * 0.37 + thin * 0.6 + hash01(seed, 5) * 0.15) % 1) * 1.7 - 1.05;
        play.shape = [Math.cos(turn), Math.sin(turn), 1 - 0.4 * thin * (kind % 2 ? 1 : 0.6), 0.72 + 0.45 * thin];
        play.clock = ((kind * 5.3 + (loud + 2 * bass + 3 * high) * 9.7 + hash01(seed, 9)) % 16) + 16;
      }
      was = on;
      if (!on) return;
      play.clock += dt * (0.7 + 0.5 * loud + 1.3 * kick);
      play.beat = Math.max(kick, play.beat * Math.exp(-dt * 7));
    },
  });
}

export function createHitStage(parts) {
  const { S, T, lib } = parts;
  const {
    vec2, vec3, float, uniform, mix, select, If, abs, floor, smoothstep, step, max, min,
  } = S;
  const strengths = Object.fromEntries(HIT_STRENGTHS.map((name) => [name, uniform(0)]));
  // `on`: any of them (one test at rest); `full`: the strength of the kinds that set the frame's colour
  // (FULL_KINDS, 0 to 1), `turned`: the negative's; `phase`: the strobe's light or dark draw; `jolt`, `jx`, `jy`: the release frame's
  // strength and offset; `plugW`, `plugH`: the plug's box; `between`: the white is the flash between two scenes, in their colours
  const own = Object.fromEntries(
    ['on', 'full', 'turned', 'age', 'seed', 'phase', 'jolt', 'jx', 'jy', 'plugW', 'plugH', 'between'].map((name) => [name, uniform(0)]),
  );
  // the fog's openings (`packed`, the texture: red reveal, green halo, blue glint): a coarse screen mask filled on the frames the
  // blackout runs
  const mask = { packed: new Uint8Array(4 * OPEN_W * OPEN_H), tex: null };
  if (T?.DataTexture) {
    mask.tex = new T.DataTexture(mask.packed, OPEN_W, OPEN_H, T.RGBAFormat, T.UnsignedByteType);
    mask.tex.minFilter = T.LinearFilter;
    mask.tex.magFilter = T.LinearFilter;
    mask.tex.generateMipmaps = false;
    mask.tex.needsUpdate = true;
  }
  // the fog of war (the blackout moment): the spots the music opens (layers/fogwar.js) and the shader half that draws them
  const fog = createFog();
  const fogShader = createFogShader(parts);
  const fogPasses = fogShader ? fogShader.passes : [];
  let fogShown = false;
  let fogWarm = false;
  for (const pass of fogPasses) pass.autoUpdate = false;
  const fogIn = { on: false, level: 1, still: false, events: null, bpm: 120, bass: 0, age: 0, seed: 0 };
  const box = [0.5, 0.5];
  let lastAge = 0;
  let lastKind = null;

  const setFogShown = (on) => {
    fogShown = on;
    for (const pass of fogPasses) pass.autoUpdate = on || fogWarm;
  };
  const rest = () => {
    for (const name of HIT_STRENGTHS) strengths[name].value = 0;
    own.on.value = 0;
    own.full.value = 0;
    own.turned.value = 0;
    own.jolt.value = 0;
  };

  return {
    strengths,
    uniforms: own,
    mask,
    fog,
    uv(node) {
      const p = node.toVar();
      If(own.on.greaterThan(0), () => {
        If(strengths.plug.greaterThan(0), () => {
          // past the edges of its box the picture is folded back: its reflection lies round it (`roundPlug`)
          const wide = p.sub(0.5).mul(vec2(float(0.5).div(own.plugW), float(0.5).div(own.plugH))).add(0.5);
          p.assign(vec2(1).sub(abs(vec2(1).sub(abs(wide)))));
        });
        If(strengths.tear.greaterThan(0), () => {
          // bands of rows, each shifted sideways or not, redrawn at a fixed rate
          const row = floor(p.y.mul(TEAR_ROWS));
          const slot = floor(own.age.mul(TEAR_HZ));
          const h = lib.h13(vec3(row, slot, own.seed));
          const h2 = lib.h13(vec3(row.add(17), slot, own.seed));
          const shift = select(h.greaterThan(0.62), h2.sub(0.5).mul(0.3).mul(strengths.tear), float(0));
          p.assign(vec2(p.x.add(shift), p.y));
        });
        If(own.jolt.greaterThan(0), () => {
          p.addAssign(vec2(own.jx, own.jy).mul(own.jolt));
        });
      });
      return p;
    },
    color(node) {
      const c = node.toVar();
      If(own.on.greaterThan(0), () => {
        const q = S.screenUV;
        If(strengths.negative.add(strengths.inverse).greaterThan(0), () => {
          c.assign(mix(c, turnedOver(parts, c), min(strengths.negative.add(strengths.inverse), 1)));
        });
        If(strengths.blackout.greaterThan(0), () => {
          // the dim, blurred, desaturated scene, opened by the music's spots and a drop's lift
          if (fogShader) c.assign(fogShader.color(c, q, strengths.blackout, mask.tex));
        });
        // a colour fringe from the picture's own gradient (a torn row and the jolt frame split the
        // channels): the derivatives are taken where every pixel of the draw is, then used per pixel
        const dr = S.dFdx(c.r);
        const db = S.dFdx(c.b);
        const torn = step(0.62, lib.h13(vec3(floor(q.y.mul(TEAR_ROWS)), floor(own.age.mul(TEAR_HZ)), own.seed)));
        const split = strengths.tear.mul(3).mul(torn).add(own.jolt.mul(5));
        c.assign(vec3(c.r.sub(dr.mul(split)), c.g, c.b.add(db.mul(split))));
        If(strengths.plug.greaterThan(0), () => {
          c.assign(roundPlug(parts, c, q, vec2(own.plugW, own.plugH), strengths.plug));
        });
        If(strengths.strobe.greaterThan(0), () => {
          c.assign(mix(c, vec3(own.phase), strengths.strobe));
        });
        If(strengths.white.greaterThan(0), () => {
          c.assign(mix(c, mix(vec3(1), flashLight(parts, q), own.between), strengths.white));
        });
        If(strengths.black.greaterThan(0), () => {
          c.assign(mix(c, vec3(0), strengths.black));
        });
      });
      return c;
    },
    update(V, frame) {
      rest();
      const level = V?.level ?? 1;
      if (!(level > 0) || !V.hit?.kind) lastKind = null;
      if (!(level > 0)) { fogIn.on = false; fog.step(0, fogIn); setFogShown(false); return; }
      const hit = V.hit;
      let on = 0;
      if (hit?.kind && hit.kind in HIT_SPEC && !FLASH_HITS.includes(hit.kind) && !CAMERA_HITS.includes(hit.kind)) {
        const flash = (hit.kind === 'white' && V.warp?.kind === 'flash') || (hit.kind === 'black' && V.warp?.kind === 'dip');
        const k = (flash ? flashEnvelope(hit.age, V.warp.switchAt, hit.dur) : hitEnvelope(hit.kind, hit.age, hit.dur, level)) * (hit.k ?? 1);
        strengths[hit.kind].value = k;
        own.between.value = flash ? 1 : 0;
        own.age.value = hit.age;
        own.seed.value = hit.seed % 1024;
        on += k;
        if (hit.kind === 'strobe') own.phase.value = Math.floor(hit.age * STROBE_HZ) % 2 === 0 ? 1 : 0;
        if (hit.kind === 'plug') {
          plugBox(k, box);
          own.plugW.value = box[0];
          own.plugH.value = box[1];
        }
        if (hit.kind === 'freeze' && k > 0) {
          const pattern = patternFor(hit.seed, hit.dur);
          const was = lastKind === 'freeze' && hit.age >= lastAge ? lastAge : hit.age;
          const idx = joltOf(pattern, was, hit.age);
          if (idx >= 0) {
            const a = hash01(hit.seed, idx) * Math.PI * 2;
            const m = FREEZE.joltMin + (FREEZE.joltMax - FREEZE.joltMin) * hash01(idx, hit.seed);
            own.jolt.value = k;
            own.jx.value = Math.cos(a) * m;
            own.jy.value = Math.sin(a) * m;
            on += k;
          }
        }
        lastKind = hit.kind;
        lastAge = hit.age;
      }
      const moment = V.moment;
      if (moment?.kind === 'inverse' || moment?.kind === 'blackout') {
        const k = hitEnvelope(moment.kind, moment.age, moment.dur, level) * (moment.k ?? 1);
        strengths[moment.kind].value = k;
        on += k;
        if (moment.kind === 'blackout') {
          fogIn.on = k > 0;
          fogIn.level = level;
          fogIn.age = moment.age;
          fogIn.seed = moment.seed;
          fogIn.events = frame?.glass?.events ?? (Array.isArray(frame?.events) ? frame.events : null);
          fogIn.bpm = frame?.director?.bpm ?? frame?.bpm ?? 120;
          fogIn.bass = frame?.u?.bass ?? 0;
          fogIn.still = frame?.director?.still === true;
          fog.step(frame?.dt ?? 0, fogIn);
          if (k > 0) {
            rasterize(fog.out, fog.hat, mask.packed, OPEN_W, OPEN_H, frame?.cam?.aspect || 16 / 9);
            if (mask.tex) mask.tex.needsUpdate = true;
            if (fogShader) {
              fogShader.look.value.set(fog.state.dim, fog.state.tint, fog.state.halo, fog.state.lift);
              fogShader.blurK.value = fog.state.blur;
            }
          }
        }
      }
      if (moment?.kind !== 'blackout') { fogIn.on = false; fog.step(0, fogIn); }
      setFogShown(fogIn.on);
      own.on.value = on;
      let full = 0;
      for (let i = 0; i < FULL_KINDS.length; i++) full += strengths[FULL_KINDS[i]].value;
      own.full.value = full > 1 ? 1 : full;
      own.turned.value = Math.min(strengths.negative.value + strengths.inverse.value, 1);
    },
    /** The blur passes draw while the fog shows, and for the chain's first render (`on`: that render), so they compile with the rest. */
    warm(on) {
      fogWarm = on;
      for (const pass of fogPasses) pass.autoUpdate = on || fogShown;
    },
    resize() {},
    render() {},
    dispose() {
      mask.tex?.dispose();
      for (const pass of fogPasses) pass.dispose?.();
    },
  };
}
