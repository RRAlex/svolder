/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The full-page hits stage: white flash, black frame, pulled plug (the picture collapses to a line
// then a dot and snaps back on the downbeat), negative flip, strobe burst, tear and glitch burst and
// the freeze burst (the picture held in 3 to 6 quick irregular holds over about a beat, so it reads
// as a shake and never as a hung GPU; a jolt frame on each release). Also the moment kinds `inverse`
// (the negative for a bar, eased edges) and `blackout` (a bar of darkness where only the brightest
// lights stay, back on the downbeat). A stage of the post chain (tsl/post.js), made once with it.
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
//   plugBox(k, out)         the picture's half width and half height (0 to 0.5) at the plug's `k`
//   beaconMask(members, cam, out, w, h)   the beacons' region on the screen, 0 to 255, into `out`
//   FRAME_KINDS             the kinds that set the whole frame's colour (white, black, plug, strobe, blackout): the
//                           stage's `full` uniform is their strength (0 to 1), by which the post chain lays the
//                           plain composite over a world's post hook (the hit stays the last word on the frame)
//
// `V.hit`'s `k` scales the kind's envelope (1: as written; 0.5 at Calm: k owns the halving). With a
// neutral `V` every strength is 0, `uv` and `color` return their input after two uniform tests (the
// graph holds copies of the input), and `holdOf` is false. Nothing
// here allocates per frame: the pattern of the burst in force is made once, when its seed arrives.
// `held.swap()` changes `held[0]`: a texture node that reads it sets its `.value` each update.

import { HITS } from '../vj/state.js';
import { mulberry } from '../rng.js';

/** The stage's strengths, by name: the hits and the two frame moments drawn here. */
export const HIT_STRENGTHS = Object.freeze([...HITS, 'inverse', 'blackout']);
/** The kinds that set the whole frame's colour (a world's post hook would tint it). */
export const FRAME_KINDS = Object.freeze(['white', 'black', 'plug', 'strobe', 'blackout']);

const soft = Object.freeze({ calm: 1 });
const jerky = Object.freeze({ calm: 0 });
/** Per kind: `beats` (length in beats) and `calm` (1: shown at Calm; 0: the jerky kinds, never shown). */
export const HIT_SPEC = Object.freeze({
  white: Object.freeze({ beats: 0.5, ...soft }),
  black: Object.freeze({ beats: 0.25, ...soft }),
  plug: Object.freeze({ beats: 2, ...soft }),
  negative: Object.freeze({ beats: 1, ...soft }),
  strobe: Object.freeze({ beats: 1, ...jerky }),
  tear: Object.freeze({ beats: 0.75, ...jerky }),
  freeze: Object.freeze({ beats: 1, ...jerky }),
  inverse: Object.freeze({ beats: 4, ...soft }),
  blackout: Object.freeze({ beats: 4, ...soft }),
  // 0.44.0 5.1 hook: the effects' hits (vj/state.js): a length, a Calm gate and where the conductor may pick it (`when`)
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

/** The hits with no body yet (0.44.0 5.1 hook), one name a line: they pick, cost their slot and draw nothing. A body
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
  if (age < fullAt) return ease(age / fullAt);
  const fadeAt = switchAt + FLASH.holdS;
  if (age <= fadeAt) return 1;
  return 1 - ease((age - fadeAt) / Math.max(dur - fadeAt, 1e-3));
}
export const STROBE_HZ = 16;
const TEAR_ROWS = 28;
const TEAR_HZ = 20;
export const PATTERN_SIZE = 1 + 2 * FREEZE.holdsMax;

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x) => { const t = clamp01(x); return t * t * (3 - 2 * t); };
/** 0 to 1 over the first `rise` of `p`, 1 until `1 - fall`, then back to 0 at 1. */
const trapezoid = (p, rise, fall) => Math.min(ease(p / rise), ease((1 - p) / fall));

/** A kind's strength before the level: its envelope over `p`, 0 to 1 of its length. */
function shape(kind, p) {
  switch (kind) {
    case 'white': return p < 0.06 ? p / 0.06 : (1 - (p - 0.06) / 0.94) ** 2.2;
    case 'black': return trapezoid(p, 0.08, 0.3);
    case 'plug': return Math.min(1, p / 0.8);
    case 'negative': return trapezoid(p, 0.05, 0.1);
    case 'strobe': return 0.9 * trapezoid(p, 0.1, 0.15);
    case 'tear': return trapezoid(p, 0.1, 0.3);
    case 'freeze': return 1;
    case 'inverse': return trapezoid(p, 0.12, 0.12);
    case 'blackout': return ease(p / 0.05);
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

/** The plug's picture box at its `k` (0 to 1), into `out` `[halfWidth, halfHeight]` (0 to 0.5): it
 * collapses to a line (the first 60 %), then the line to a dot. */
export function plugBox(k, out) {
  const line = ease(k / 0.6);
  const dot = ease((k - 0.6) / 0.4);
  out[0] = 0.5 + (0.004 - 0.5) * dot;
  out[1] = 0.5 + (0.004 - 0.5) * line;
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

/** The size of the beacons' mask, in texels (the screen, coarse: it is sampled with a linear filter). */
export const MASK_W = 96;
export const MASK_H = 60;
const BEACON_R = 1.4; // a lit beacon's world radius, m
const BEACON_FAR = 260; // beyond this a beacon is a dot the mask leaves out

// the projection's scratch: the camera's basis for one mask, and the two ends of the capsule being drawn
const PROJ = {
  cam: null, fx: 0, fy: 0, fz: 0, rx: 0, rz: 0, ux: 0, uy: 0, uz: 0, tan: 1, aspect: 1, w: 1, h: 1,
};
const CAPSULE_A = { x: 0, y: 0, r: 0 };
const CAPSULE_B = { x: 0, y: 0, r: 0 };

/** The member `m` at height `y` on the screen of the basis `p`, into `o` (`x`, `y`, `r` in texels);
 * false when it is behind the camera or beyond the far limit. */
function project(p, m, y, o) {
  const { cam } = p;
  const dx = m.x - cam.x;
  const dy = y - cam.y;
  const dz = m.z - cam.z;
  const depth = dx * p.fx + dy * p.fy + dz * p.fz;
  if (!(depth > 0.5) || depth > BEACON_FAR) return false;
  o.x = (0.5 + (0.5 * (dx * p.rx + dz * p.rz)) / (depth * p.tan * p.aspect)) * p.w;
  o.y = (0.5 - (0.5 * (dx * p.ux + dy * p.uy + dz * p.uz)) / (depth * p.tan)) * p.h;
  o.r = Math.max(1.5, (0.5 * BEACON_R * p.h) / (depth * p.tan));
  return true;
}

/** The beacons' region on the screen, 0 to 255 per texel (`w` x `h`, the top row first), into `out`:
 * each member of `members` (`x, y, z, h`: its base and its height, world metres) is a soft capsule
 * from its foot to its top, projected with the camera `cam` (`x y z lookX lookY lookZ fov aspect`; the
 * roll is within the capsule's margin). A member behind the camera or beyond the far limit is left out.
 * Returns `out`. */
export function beaconMask(members, cam, out, w, h) {
  out.fill(0);
  if (!members?.length || !cam) return out;
  const p = PROJ;
  let fx = cam.lookX - cam.x;
  let fy = cam.lookY - cam.y;
  let fz = cam.lookZ - cam.z;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  // right = forward x up(0,1,0); up = right x forward
  let rx = -fz;
  let rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl; rz /= rl;
  p.cam = cam;
  p.fx = fx; p.fy = fy; p.fz = fz;
  p.rx = rx; p.rz = rz;
  p.ux = -rz * fy;
  p.uy = rz * fx - rx * fz;
  p.uz = rx * fy;
  p.tan = Math.tan((cam.fov * Math.PI) / 360);
  p.aspect = cam.aspect || 1;
  p.w = w;
  p.h = h;
  const a = CAPSULE_A;
  const b = CAPSULE_B;
  for (const m of members) {
    if (!project(p, m, m.y, a) || !project(p, m, m.y + Math.max(m.h, 1), b)) continue;
    const reach = Math.max(a.r, b.r) + 1.5;
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - reach));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x) + reach));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - reach));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y) + reach));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = Math.min(1, Math.max(0, ((x + 0.5 - a.x) * dx + (y + 0.5 - a.y) * dy) / len2));
        const r = a.r + (b.r - a.r) * t;
        const d = Math.hypot(x + 0.5 - a.x - dx * t, y + 0.5 - a.y - dy * t);
        const v = 1 - Math.min(1, Math.max(0, (d - r) / 1.5));
        const at = y * w + x;
        const lit = Math.round(255 * v);
        if (lit > out[at]) out[at] = lit;
      }
    }
  }
  return out;
}

const unit = (a, b) => {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 1, 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};

export function createHitStage({ S, T, lib }) {
  const {
    vec2, vec3, float, uniform, mix, select, If, abs, floor, smoothstep, step, max, min,
  } = S;
  const strengths = Object.fromEntries(HIT_STRENGTHS.map((name) => [name, uniform(0)]));
  // `on`: any of them (one test at rest); `full`: the strength of the kinds that set the frame's colour
  // (FRAME_KINDS, 0 to 1); `phase`: the strobe's light or dark draw; `jolt`, `jx`, `jy`: the release frame's
  // strength and offset; `plugW`, `plugH`: the plug's box
  const own = Object.fromEntries(
    ['on', 'full', 'age', 'seed', 'phase', 'jolt', 'jx', 'jy', 'plugW', 'plugH'].map((name) => [name, uniform(0)]),
  );
  // the beacons' region, a coarse screen mask the blackout keeps lit (filled on the frames it runs)
  const mask = { data: new Uint8Array(MASK_W * MASK_H), w: MASK_W, h: MASK_H, tex: null };
  if (T?.DataTexture) {
    mask.tex = new T.DataTexture(mask.data, MASK_W, MASK_H, T.RedFormat, T.UnsignedByteType);
    mask.tex.minFilter = T.LinearFilter;
    mask.tex.magFilter = T.LinearFilter;
    mask.tex.generateMipmaps = false;
    mask.tex.needsUpdate = true;
  }
  const box = [0.5, 0.5];
  let lastAge = 0;
  let lastKind = null;

  const rest = () => {
    for (const name of HIT_STRENGTHS) strengths[name].value = 0;
    own.on.value = 0;
    own.full.value = 0;
    own.jolt.value = 0;
  };

  return {
    strengths,
    uniforms: own,
    mask,
    uv(node) {
      const p = node.toVar();
      If(own.on.greaterThan(0), () => {
        If(strengths.plug.greaterThan(0), () => {
          p.assign(vec2(0.5).add(p.sub(0.5).mul(vec2(float(0.5).div(own.plugW), float(0.5).div(own.plugH)))));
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
          c.assign(mix(c, vec3(1).sub(c), min(strengths.negative.add(strengths.inverse), 1)));
        });
        If(strengths.blackout.greaterThan(0), () => {
          // only the beacons' region keeps its light (the mask is where they are on the screen)
          const keep = max(S.texture(mask.tex, q).r, 0.02);
          c.mulAssign(mix(float(1), keep, strengths.blackout));
        });
        // a colour fringe from the picture's own gradient (a torn row and the jolt frame split the
        // channels): the derivatives are taken where every pixel of the draw is, then used per pixel
        const dr = S.dFdx(c.r);
        const db = S.dFdx(c.b);
        const torn = step(0.62, lib.h13(vec3(floor(q.y.mul(TEAR_ROWS)), floor(own.age.mul(TEAR_HZ)), own.seed)));
        const split = strengths.tear.mul(3).mul(torn).add(own.jolt.mul(5));
        c.assign(vec3(c.r.sub(dr.mul(split)), c.g, c.b.add(db.mul(split))));
        If(strengths.plug.greaterThan(0), () => {
          const d = abs(q.sub(0.5));
          const inside = step(d.x, own.plugW).mul(step(d.y, own.plugH));
          const core = float(1).sub(smoothstep(0, own.plugH.mul(1.5).add(0.012), d.y))
            .mul(float(1).sub(smoothstep(0, own.plugW.add(0.006), d.x)))
            .mul(smoothstep(0.35, 1, strengths.plug));
          c.assign(c.mul(inside).add(vec3(0.9, 0.95, 1).mul(core)));
        });
        If(strengths.strobe.greaterThan(0), () => {
          c.assign(mix(c, vec3(own.phase), strengths.strobe));
        });
        If(strengths.white.greaterThan(0), () => {
          c.assign(mix(c, vec3(1), strengths.white));
        });
        If(strengths.black.greaterThan(0), () => {
          c.assign(mix(c, vec3(0), strengths.black));
        });
      });
      return c;
    },
    update(V, frame, world) {
      rest();
      const level = V?.level ?? 1;
      if (!(level > 0) || !V.hit?.kind) lastKind = null;
      if (!(level > 0)) return;
      const hit = V.hit;
      let on = 0;
      if (hit?.kind && hit.kind in HIT_SPEC && !FLASH_HITS.includes(hit.kind) && !CAMERA_HITS.includes(hit.kind)) { // 0.44.0 5.1 hook
        const flash = hit.kind === 'white' && V.warp?.kind === 'flash';
        const k = (flash ? flashEnvelope(hit.age, V.warp.switchAt, hit.dur) : hitEnvelope(hit.kind, hit.age, hit.dur, level)) * (hit.k ?? 1);
        strengths[hit.kind].value = k;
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
            const a = unit(hit.seed, idx) * Math.PI * 2;
            const m = FREEZE.joltMin + (FREEZE.joltMax - FREEZE.joltMin) * unit(idx, hit.seed);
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
        if (moment.kind === 'blackout' && k > 0) {
          beaconMask(world?.members, frame?.cam, mask.data, MASK_W, MASK_H);
          if (mask.tex) mask.tex.needsUpdate = true;
        }
      }
      own.on.value = on;
      let full = 0;
      for (let i = 0; i < FRAME_KINDS.length; i++) full += strengths[FRAME_KINDS[i]].value;
      own.full.value = full > 1 ? 1 : full;
    },
    resize() {},
    render() {},
    dispose() {
      mask.tex?.dispose();
    },
  };
}
