/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The post chain, written in TSL on a `RenderPipeline`: the scene pass, a bright pass and two
// blur levels (the second is the halation), an anamorphic streak, and one composite with the
// chromatic split, barrel, heat haze, VHS bleed, datamosh, pixel sort, the 1-bit grade, the
// lens (a style inside a shape, tsl/lens.js; the barcode strips are its Ikeda style at the sides),
// the film grade (a highlight roll-off, a split tone, a touch of saturation), film grain weighted to the
// mid-tones, a shallow depth of field on calm passages (its own half-size pass, drawn only while it is in
// force) and the anti-banding dither. Each effect has its own strength
// uniform, so the budget and the bisect switches drop one at a time. The picture is then drawn to a target
// and one more pass writes it to the canvas (`setAa`): an edge-directed pass in the manner of FXAA, the same on both
// tiers, that adds the grain after its smoothing (grain is no edge to smooth). The composites always draw into that
// pass's target, so the edge smoothing in force or shed changes no pipeline; shed, the pass skips its search and keeps the pixel (the grain still follows).
//
// The pure half (no GPU, imported by the node checks): which effects there are, which ones the
// budget turns off first, the director's mix of a section, and the strengths a frame asks of each
// effect. The GPU half, `createPost`, is handed the vendored namespaces by the post layer.
//
//   EFFECTS, GRIT, BLOOM2       the effect names; the grit ones; the bloom's second octave's
//   mixOf(section)              the director's mix of a section: `{ bg, exposure, lift, dof }`
//   eventsOf(ctx, frame, state)  the frame's events, a peak carrying whether it flashes
//   createSurge()               the beacons' surge on a peak that flashes
//   grooveOf(frame)             the groove a frame carries (the director's), or the one its numbers
//                               give: `{ kick, snare, hat, energy, bar, down, beat, bpm, kn, sn,
//                               section }`
//   createMix()                 `step(dt, section)` -> the mix, eased by time constants
//   levelsOf(input)             the strength of each effect for a frame (see there)
//   createPost(parts)           `{ pipeline, strengths, update(), render(), setBloom2(on),
//                               setHistory(on), setBack(share), setPost(share), setDof(on, focus), setAa(level),
//                               setWorld(hook), variant,
//                               forceVariant(name), prepareLens(styles), lensReady(styles), contrast,
//                               setContrast(how), dispose() }`
//   createRestLatch(renders)    `step(resting)` -> whether the lean composite is drawn (see below)
//   REST_EPS, REST_RENDERS      a strength that is no effect; the renders at rest before the lean one
//   PRIME_LAYER                 the camera layer of the quad that lays the backdrop under the rest
//
// The live VJ's seams: three stages (tsl/drift.js, tsl/hits.js, tsl/moments.js) the chain
// is built with. The composite samples through `vuv = moments.uv(hits.uv(screenUV))`; the scene's
// colour goes through `drift.color`; the display-referred colour goes through `moments.color` and
// then (after the vignette) `hits.color` after the lens and the barcode strips, before the grain and
// the dither; the lens and the barcode strips read the picture through `vuv` too; `drain` (a uniform, 0 to 1) pulls the saturation toward the luma. `held` is the stages'
// shared pair of half-float targets (sized by the first `held.capture()`, which copies the scene
// pass into `held[0]`; `held.swap()` ping-pongs them). `uniforms.prevViewProj` and `viewProjInv`
// follow the camera each render. `setVj(V, frame)` moves the stages' uniforms; with a neutral `V`
// (or none) every strength is 0 and every stage's branch is skipped, as the datamosh's is.
//
// Two composites, both built and compiled at the first render: the full one above, and a lean one with
// only what a picture at rest draws (the barrel, the chromatic split, the light, the tone, the drain and
// the cover (one mix each), the vignette, the grain and the dither). A big graph costs even where its
// branches are skipped, so while no moment, hit, drift, lens, accent, haze, tear, 1-bit grade or black hole
// has a strength over
// `REST_EPS` for `REST_RENDERS` renders in a row the lean one is drawn; the first render with one draws
// the full one (the latch reads the uniforms as they stand when the chain renders). At rest the two are
// the same arithmetic: the swap shows nothing. On WebGPU a third kind draws while lenses are the only effect in
// force: the lean composite with the lenses of the moment, built for their styles (tsl/lens-plans.js; the
// full composite draws the lens until that is compiled, and the lean one as soon as no lens is drawn).
//
// The worlds' seams (worlds/index.js): a journey's cover (vj/journey.js `coverOf`) is a mix toward its
// colour, or toward cloud in the scene's own light, on the finished picture (tsl/hits.js `journeyCover`), strength 0 at rest (a branch, skipped). A world's own post hook
// (`setWorld(hook)`) is not in the composite at all: while a hook other than the identity is set the composite of the
// moment (full, lean or a lens one) draws into the world's target, and the hook's output, a small pipeline of its own
// that reads it (`hook(texture)`), into the edge pass's: a world alone does not force the full composite. With the
// identity the composite draws into the edge pass's target itself. Each composite is made once for either target and
// kept as long as the chain: the full one is a program of 300000 characters, and a browser shows no new picture for a
// tenth of a second and more while one of that size is made. A change of hook makes its own small output, nothing else.

import { BACK_LAYER } from '../backdrop.js';
import { clamp, near } from '../num.js';
import { createDriftStage } from './drift.js';
import { sheetOf, sheetReader } from './cloud-sheet.js';
import {
  coverPlay, coverTones, createHitStage, journeyCover,
} from './hits.js';
import { createLens, createLensUniforms, LENS_SLOTS } from './lens.js';
import { acesOf } from './lib.js';
import { writeBands } from './bands.js';
import { createMomentStage } from './moments.js';
import { afterCompiles, inLine } from '../gpu.js';
import { IDENTITY } from '../worlds/index.js';
import { createLensPlans, lensPlanDraw } from './lens-plans.js';
import { createV } from '../vj/state.js';
import { COVERS, coverOf } from '../vj/journey.js';
import { createDissolve } from './cover.js';
import { createInk } from './ink.js';
import { createWindows } from './windows.js';
import { createWayOut } from './way-out.js';
import { createZoom } from './zoom.js';
import { holeRemap } from './blackhole.js';
import { createAir } from './shafts.js';
import { createContrast } from './contrast.js';

/** The `V` of a frame that carries none: neutral. */
const NEUTRAL_V = createV();

/** The post effects, each with a strength uniform of its own. */
export const EFFECTS = Object.freeze([
  'bloom', 'halation', 'anamorphic', 'chroma', 'grain', 'vhs', 'mosh', 'sort', 'barcode', 'dither',
  'barrel', 'haze', 'lens', 'grade', 'dof',
]);

/** What the budget turns off first (its `grit` step), and the bloom's second octave (its next). */
export const GRIT = Object.freeze(['vhs', 'mosh', 'sort', 'barcode', 'lens']);
export const BLOOM2 = Object.freeze(['halation']);

/** The director's mix by section: the beacons' gain (the gain a section lets the lights run at),
 * the exposure, the bloom's lift and the share of the depth of field a section allows (calm passages only). */
const MIX = Object.freeze({
  intro: { bg: 0.55, exposure: 0.92, lift: 0, dof: 0.7 },
  build: { bg: 0.8, exposure: 1, lift: 0.04, dof: 0 },
  drop: { bg: 1, exposure: 1.1, lift: 0.1, dof: 0 },
  break: { bg: 0.6, exposure: 0.9, lift: 0, dof: 1 },
});

/** The film grade and the depth of field: the depth of field's strongest blur (px at 800 px of height) and
 * the groove energy at which it is gone (a calm passage is under it: a break, an intro). */
export const FINISH = Object.freeze({ dofPx: 3, dofEnergy: 0.55 });

/** The AA levels (none, the edge pass, SMAA) and the distances (px along the edge) the edge pass's search reads at: FXAA
 * 3.11's quality preset 12, the same on both tiers. SMAA is three's SMAANode as it ships (SMAA 1x, colour edges): the
 * edge threshold and the search steps are its own, 0.1 and 8. */
export const AA = Object.freeze({
  off: 0, fxaa: 1, smaa: 2, reach: Object.freeze([1, 2.5, 4.5, 8.5, 20.5]), smaaThreshold: 0.1, smaaSteps: 8,
});

/** The AA level a frame asks for: the budget's `fxaa` level (a frame with no budget draws none) and `smaa` level (the
 * pass in place of the edge pass), and the bisect's `fxaa` and `smaa` switches. */
export function aaLevelOf(budget, off = null) {
  if (!budget || budget.fxaa !== true || off?.has?.('fxaa')) return AA.off;
  return budget.smaa === true && !off?.has?.('smaa') ? AA.smaa : AA.fxaa;
}

/** The light rig's blackout cue as the post's exposure takes it: `value` (the rig's multiplier) only while the debug word
 * `light:blackout` (`asked`) holds the cue on, else 1 (the cue shows in the sky and the lights, not in the exposure). */
export const cueOf = (value, asked = null) => (asked === 'blackout' ? value : 1);

/** The lens when the frame hands none in: at rest (layers/lens.js `createLens().state` has the rest). */
const IDLE_LENS = Object.freeze({
  style: 1, shape: 8, amt: 0, pure: 0, r: 0.2, cx: 0.5, cy: 0.5, rot: 0, ph: 0, pulse: 0,
});

/** The mix of `section` (an unknown one reads as a build). */
export const mixOf = (section) => MIX[section] ?? MIX.build;

/** The groove of a frame: the director's (`frame.director`) when the wire hands it in, else one
 * derived from the rig's numbers (the bass for the kick, the mids for the snare, the highs for the
 * hat, 120 beats a minute from the scene's clock). */
export function grooveOf(frame) {
  const d = frame.director;
  if (d?.groove) {
    const { groove } = d;
    // (each part a number whatever the caller left out: they go into uniforms, which have no type without a value)
    return {
      kick: groove.kick ?? 0, snare: groove.snare ?? 0, hat: groove.hat ?? 0, energy: groove.energy ?? 0.3,
      bar: groove.bar ?? 0, down: groove.down ?? 0, beat: d.beat ?? 0, bpm: d.bpm ?? 120,
      kn: d.hits?.[0] ?? 0, sn: d.hits?.[1] ?? 0, section: frame.section ?? d.section ?? 'build',
    };
  }
  const { u } = frame;
  const beat = ((u.time ?? 0) * 120) / 60;
  const bar = (beat / 4) % 1;
  return {
    kick: clamp((u.bass ?? 0) * 1.2 - 0.3),
    snare: clamp((u.mid ?? 0) * 1.2 - 0.3),
    hat: clamp((u.high ?? 0) * 1.2 - 0.3),
    energy: clamp((u.loud ?? 0.35) * 1.6),
    bar,
    down: Math.exp(-bar * 14),
    beat,
    bpm: 120,
    kn: Math.floor(beat),
    sn: Math.floor(beat / 2),
    section: frame.section ?? 'build',
  };
}

const COVER_KINDS = Object.keys(COVERS);
/** What the cloud of a flight is made of and moved by (tsl/hits.js `coverPlay`). */
const heardBy = (frame) => ({
  loud: frame?.u?.loud, bass: frame?.u?.bass, high: frame?.u?.high, kick: frame?.u ? grooveOf(frame).kick : 0, seed: frame?.director?.seed ?? 0,
});

/** The director's events of a frame, each peak carrying whether it flashes (`flash`). With
 * the director's events (`frame.events`) the field is the director's own (false only for an explore
 * effect asked for outside Full); without them a peak is made from a rise of the rig's peak number
 * and flashes (kept for the other layers of the same frame). */
export function eventsOf(ctx, frame, state) {
  if (Array.isArray(frame.events)) return frame.events;
  const peak = frame.u?.peak ?? 0;
  const rose = peak > 0.6 && peak > state.peak + 0.2;
  state.peak = peak;
  if (!rose) return [];
  ctx.fx ??= {};
  const memo = ctx.fx.peaks;
  if (memo && memo.t === frame.t && memo.peak === peak) return memo.events;
  const events = [{ type: 'peak', flash: true }];
  ctx.fx.peaks = { t: frame.t, peak, events };
  return events;
}

/** The surge of every beacon on a peak that flashes: 0.8 at the
 * peak, decaying 1.3 a second, never in Calm. `step(dt, events, calm)` returns its level. */
export function createSurge() {
  const state = { level: 0 };
  return {
    state,
    reset() {
      state.level = 0;
    },
    step(dt, events, calm) {
      state.level *= Math.exp(-dt * 1.3);
      if (calm) state.level = 0;
      else if (events.some((e) => e.type === 'peak' && e.flash === true)) state.level = 0.8;
      return state.level;
    },
  };
}

/** How fast the mix eases toward a section's, per second. */
const MIX_RATE = 0.8;

/** The mix, eased: a section's change moves it over a second or two, never at once. */
export function createMix() {
  const state = { ...MIX.intro };
  return {
    state,
    /** Back to the first section's mix (a seed's start: a frame reads nothing carried over). */
    reset() {
      Object.assign(state, MIX.intro);
    },
    step(dt, section) {
      const to = mixOf(section);
      const k = near(dt, MIX_RATE);
      for (const key of Object.keys(state)) state[key] += (to[key] - state[key]) * k;
      return state;
    },
  };
}

/**
 * The strength of each effect for a frame. `input`: `u` (the rig's numbers), `groove` (`kick`,
 * `energy`), `mix` (the director's, eased), `accents` (`barcode`, `mosh`, `vhs`, `sort`, `flare`,
 * `ca`: the accents' levels), `signal` (`vhs`, `block`, `sort`: the weak link's and the link drop's
 * slow levels), `budget` (`grit`, `bloom2`), `calm` (a level below Full) and `off` (the bisect set
 * of effect names) and `lens` (the lens director's state: its `amt` is the lens's strength, the rest the
 * shader's) and `cue` (a multiplier on the exposure: 1 at rest; `cueOf`). Returns `{ strengths, exposure, lens }`. Every strength is 0 for an effect that is
 * off, and the accents' are 0 in Calm.
 */
export function levelsOf({
  u, groove, mix, accents, signal, budget, calm = false, off = new Set(), lens = IDLE_LENS, lenses = null, lensRung = null, cue = 1,
}) {
  const g = mix.bg * (0.45 + 0.75 * groove.energy);
  const loud = u.loud ?? 0.35;
  const bass = u.bass ?? 0.3;
  const quiet = calm ? 0.4 : 1;
  // a click's light (the rig's `flood`, 0 to 1): the bloom, the streaks and the exposure lift
  const flood = clamp(u.flood ?? 0);
  const accent = calm ? 0 : 1;
  const strengths = {
    bloom: 0.8 + mix.lift + 0.22 * groove.kick * groove.energy * quiet + FLOOD_BLOOM * flood,
    halation: budget.bloom2 ? (0.25 + 0.5 * g * bass) : 0,
    anamorphic: 0.25 + 0.45 * g + accents.flare * accent + FLOOD_STREAK * flood,
    chroma: (0.2 + 0.25 * g + 1.1 * accents.ca * accent) * quiet,
    grain: 1,
    vhs: Math.max(signal.vhs, accents.vhs) * accent,
    mosh: Math.max(signal.block, accents.mosh) * accent,
    sort: Math.max(signal.sort, accents.sort) * accent,
    // beside the pure black-and-white Ikeda the barcode gives way, so the two never cover over half together
    barcode: accents.barcode * accent * (lens.pure > 0.5 ? 1 - clamp(lens.amt) : 1),
    dither: clamp((u.frost ?? 0) * 0.6, 0, 0.72),
    barrel: 0.07 * g * bass * quiet,
    haze: clamp(u.haze ?? 0),
    lens: clamp(lens.amt) * accent,
    grade: 1,
    // a calm passage (the mix's share per section, eased) with the music quiet, while the budget keeps the bloom's second octave
    dof: budget.bloom2 ? mix.dof * clamp(1 - groove.energy / FINISH.dofEnergy) : 0,
  };
  for (const name of GRIT) if (!budget.grit) strengths[name] = 0;
  for (const name of off) if (name in strengths) strengths[name] = 0;
  const exposure = mix.exposure * (0.9 + 0.25 * loud) * (1 + FLOOD_EXPOSURE * flood)
    * (1 + (0.05 * (groove.down ?? 0) + 0.04 * groove.kick) * groove.energy * quiet)
    * clamp(cue, 0.02, 3);
  return { strengths, exposure, lens, lenses: slotsOf(lenses, budget, accent, off, lensRung) };
}

/** The lens slots after the first for a frame: `lenses` (the lens director's states for slots 2 and 3, each
 * like `lens`, or null) cut to the budget's `lenses` rung (3, 2, 1: the slots drawn at once) and to nothing in
 * Calm (`accent` 0) or with the lens switched off. A slot's Ikeda is never the pure black and white, so the
 * Ikeda and the barcodes stay at most half opaque together: only slot 1 gives the barcode way. */
const NO_SLOTS = Object.freeze([]);
const slotRecord = () => ({
  style: 1, shape: 8, amt: 0, pure: 0, r: 0.2, cx: 0.5, cy: 0.5, rot: 0, ph: 0, pulse: 0, sd: 0,
});
/** The records `slotsOf` hands out, made once and written in place each frame: one list per count. */
const SLOT_RECORDS = Array.from({ length: LENS_SLOTS - 1 }, slotRecord);
const SLOT_LISTS = Array.from({ length: LENS_SLOTS }, (_, n) => Object.freeze(SLOT_RECORDS.slice(0, n)));
function slotsOf(lenses, budget, accent, off, held) {
  // `held`: the rung the lens director keeps while an extra lens runs on (lens.js `drawRung`), else the budget's
  const rung = held ?? budget.lenses;
  if (!lenses || lenses.length === 0) return NO_SLOTS;
  const n = Math.min(Math.max(1, Math.min(LENS_SLOTS, rung ?? LENS_SLOTS)) - 1, lenses.length, SLOT_RECORDS.length);
  const dark = off.has('lens') || !budget.grit;
  for (let i = 0; i < n; i++) {
    const l = lenses[i];
    const o = SLOT_RECORDS[i];
    o.style = l.style;
    o.shape = l.shape;
    o.amt = dark ? 0 : clamp(l.amt) * accent;
    o.pure = 0;
    o.r = l.r;
    o.cx = l.cx;
    o.cy = l.cy;
    o.rot = l.rot;
    o.ph = l.ph;
    o.pulse = l.pulse;
    o.sd = l.sd;
  }
  return SLOT_LISTS[n];
}

/** A strength (or a black hole's radius) at or under this is no effect: the lean composite drops it. */
export const REST_EPS = 1e-3;
/** How many renders in a row the picture must be at rest before the lean composite is drawn again, so
 * an effect that flickers about zero (a lens's fade, an accent's tail) does not swap it each frame. */
export const REST_RENDERS = 30;

/** The latch between the composites: `step(resting)` (whether nothing has a strength this render) returns
 * whether the lean one is drawn. It starts lean; any render not at rest draws the full one at once, and
 * `renders` renders at rest in a row go back to the lean one. Pure. */
export function createRestLatch(renders = REST_RENDERS) {
  let calm = renders;
  return {
    step(resting) {
      calm = resting ? Math.min(renders, calm + 1) : 0;
      return calm >= renders;
    },
    get lean() { return calm >= renders; },
  };
}

/** What a full flood adds: to the bloom and the anamorphic streaks, and the exposure's share. */
const FLOOD_BLOOM = 0.7;
const FLOOD_STREAK = 0.35;
const FLOOD_EXPOSURE = 0.3;

/** The camera layer of the quad that lays the backdrop (its colour and its depth: `BACK_LAYER`, the sky, the land, the river, the
 * trees, drawn at the budget's share of the canvas's resolution) under the rest, which is drawn at the canvas's own (layer 0). */
export const PRIME_LAYER = 2;

/** The chain's output under a world's post hook: the hook's picture of the composite `pass`. The hook is
 * handed `full` (the hits stage's strength of the kinds that set the frame's colour) so a black, white, plug,
 * or strobe is the last word on the frame: a world that colours the picture (the underwater haze) scales
 * its own colouring by `1 - full`, a world that moves it (the mirror) ignores it. `turned` is the negative's
 * strength: black and white (tsl/atmosphere.js) lets it through in its own colours. */
export function worldOutput(S, hook, pass, full, turned) {
  return hook(pass, full, turned);
}

/** The film grade, all of it luma-preserving (it never lights or darkens a picture): the shadows lean toward the
 * palette's second colour and the highlights toward a warm white (shares of the tint), and the colour is pushed a
 * touch past grey. The grain's weight at black and in the mid-tones, and the depth of field's taps and its focus
 * range (the least and the most relative distance from the focus at which it blurs). */
const GRADE = Object.freeze({
  shadow: 0.1, light: 0.35, warm: [1.05, 1, 0.92], sat: 1.07, grainBase: 0.5, grainMid: 1, dofTaps: 10, dofRange: [0.25, 1.5],
});
/** The focus distance when nothing is in focus, world units. */
export const FOCUS_DEFAULT = 28;

/** The most light a pixel of the scene hands the chain (linear, a channel): the brightest the scenes draw is about 25 and the tone is
 * white from about 10, so no look reaches it, and one stray pixel at it is a small glow and not a white screen. */
export const SCENE_MAX = 64;

/** The bits of a float, as a whole number. */
const bitsOf = (v) => new Uint32Array(new Float32Array([v]).buffer)[0];

/** The colour `c` of a scene pixel as the chain may spread it: each channel 0 to `SCENE_MAX`, and 0 where it is not a number (a blur
 * spreads one such pixel over the whole of its reach, and a kept frame keeps it). On the bits, read as whole numbers: there the
 * positive numbers stand in their own order, infinity over them, then the NaNs and all that is negative, so one min and one
 * comparison settle it on every driver (what a min or a max of floats returns for a NaN is each driver's own). No branch: the
 * full composite reads the scene about 30 times, and three branches a read made a software renderer build it many times slower. */
export function soundColour(S, c) {
  const bits = S.floatBitsToUint(c);
  return S.uintBitsToFloat(S.min(bits, S.uvec3(bitsOf(SCENE_MAX)))).mul(S.vec3(bits.lessThanEqual(S.uvec3(bitsOf(Infinity)))));
}

/** The scene's bright pass threshold (linear), the blur's spread and the anamorphic taps. */
const THRESHOLD = 0.9;
const SPREAD = 1.5;
const STREAK = [2.5, 6, 14];

/**
 * The chain on `renderer` (`gpu.renderer`), for `scene` seen by `camera`, reading the uniform
 * block `u`. `T` and `S` are the vendored namespaces and `lib` the shared shading functions; `atlas` is the marks
 * layer's glyph atlas (the text lens reads it; none: the text lens draws no letters).
 */
export function createPost({
  T, S, lib, u, scene, camera, renderer, atlas = null,
}) {
  const {
    vec2, vec3, vec4, float, uniform, mix, clamp: sclamp, max, min, abs, floor, fract, step, smoothstep,
    sin, dot, mod, select, If, Loop, uv, screenUV, screenCoordinate,
  } = S;
  const strengths = Object.fromEntries(EFFECTS.map((name) => [name, uniform(0)]));
  const exposure = uniform(1);
  const dofFocus = uniform(FOCUS_DEFAULT);
  const edgeOn = uniform(1); // 1: the edge pass searches and smooths; 0: it keeps the pixel (the grain follows either way)
  const px = uniform(1);
  const barSeed = uniform(0);
  const lensU = createLensUniforms(T, S, atlas);
  // the black hole's lens: its centre in `screenUV`, its radius in screen
  // heights (0: none); the picture is pulled in around it, apart from the one lens
  const hole = { c: uniform(new T.Vector2(0.5, 0.5)), r: uniform(0) };
  // a journey's cover of the switch: its strength (0: none) and colour (display colour)
  const cover = uniform(0);
  const coverC = uniform(new T.Vector3(0, 0, 0));
  const coverLit = uniform(0); // (1: the cover is drawn in the scene's own light)
  const coverIn = [uniform(new T.Color()), uniform(new T.Color())]; // (its two colours: they glide when the scene changes under it)
  const [coverNows, coverGoals] = [coverIn.map((c) => c.value), [null, null]];
  // the cloud of the flights: its sheet, and how this one's lies, moves and is lit
  const cloudPlay = coverPlay();
  const cloud = { clock: uniform(0), beat: uniform(0), shape: uniform(new T.Vector4(1, 0, 1, 1)) };
  const cloudSheet = sheetOf(T);
  const coverParts = { S, u, sheet: sheetReader(T, S) };
  const coverNow = {
    strength: 0, r: 0, g: 0, b: 0, lit: 0,
  };
  const res = uniform(new T.Vector2(1, 1));
  // the VJ's: the colour drained toward grey, and the camera's matrices (this render's, the last
  // render's) for the stages that read the depth
  const drain = uniform(0);
  const prevViewProj = uniform(new T.Matrix4());
  const viewProjInv = uniform(new T.Matrix4());
  const viewProj = new T.Matrix4();
  const lastViewProj = new T.Matrix4();
  const texel = [0, 1, 2].map(() => uniform(new T.Vector2(1, 1)));
  const [t0, t1, t2] = texel;

  // the backdrop at its share of the resolution, then the rest at the canvas's over a quad that lays
  // the backdrop's colour and depth under it (the hero, the beacons and the particles crisp, hidden
  // by the land where it is in front); at a share of 1 one pass draws everything
  const backLayers = new T.Layers();
  backLayers.set(BACK_LAYER);
  const frontLayers = new T.Layers();
  frontLayers.set(0);
  frontLayers.enable(PRIME_LAYER);
  const allLayers = new T.Layers();
  allLayers.set(0);
  allLayers.enable(BACK_LAYER);
  // drawn before the chain (a pass a material of the scene reads would be drawn inside the scene's
  // own render)
  const backTarget = new T.RenderTarget(1, 1, { type: T.HalfFloatType });
  backTarget.depthTexture = new T.DepthTexture(1, 1);
  let backShare = 1;
  let lateRuns = false; // whether the late compile (`warmLate`) is under way
  const scenePass = S.pass(scene, camera);
  scenePass.setLayers(allLayers);
  const sceneTex = scenePass.getTextureNode();
  // a function of the shader, called at each read
  const sound = S.Fn(([c]) => soundColour(S, c)).setLayout({ name: 'soundColour', type: 'vec3', inputs: [{ name: 'c', type: 'vec3' }] });
  const primeMaterial = new T.MeshBasicNodeMaterial();
  primeMaterial.vertexNode = vec4(S.positionGeometry.xy, 0, 1);
  primeMaterial.colorNode = vec4(sound(S.texture(backTarget.texture, screenUV).level(0).rgb), 1);
  primeMaterial.depthNode = S.texture(backTarget.depthTexture, screenUV).level(0).x;
  primeMaterial.depthTest = true;
  primeMaterial.depthWrite = true;
  primeMaterial.depthFunc = T.AlwaysDepth;
  const prime = new T.Mesh(new T.PlaneGeometry(2, 2), primeMaterial);
  prime.layers.set(PRIME_LAYER);
  prime.frustumCulled = false;
  prime.renderOrder = -1000;
  prime.visible = false;
  scene.add(prime);
  let split = false;
  // a read of the scene is a sound colour whoever asks (the bright pass, the depth of field, the lenses, the kept frames)
  const at = (tex, p) => {
    const read = tex.sample(p).level(0);
    return tex === sceneTex ? vec4(sound(read.rgb), 1) : read;
  };

  const rtt = (node, scale) => S.rtt(node, null, null, { resolutionScale: scale });
  // The bloom's passes are shared by every composite (the live one, the spares made ahead, the lens plans). three's
  // RTTNode.setup gives its quad material a new context and a new version on every build of a graph that holds it,
  // and a new version disposes the pass's render object and makes it again at the next draw. The quad is wired once,
  // by the first build; later builds only run the texture node's own setup.
  const shared = (node, scale) => {
    const pass = rtt(node, scale);
    const first = pass.setup;
    pass.setup = function setup(builder) {
      this.setup = S.TextureNode.prototype.setup;
      return first.call(this, builder);
    };
    return pass;
  };
  const blur = (tex, dir) => {
    const p = uv();
    const side = (k) => at(tex, p.add(dir.mul(k))).rgb.add(at(tex, p.sub(dir.mul(k))).rgb);
    const c = at(tex, p).rgb.mul(0.227027027)
      .add(side(1.3846153846).mul(0.3162162162))
      .add(side(3.2307692308).mul(0.0702702703));
    return vec4(c, 1);
  };
  const bright = shared(S.Fn(() => {
    const p = uv();
    const c = at(sceneTex, p.sub(t0)).rgb
      .add(at(sceneTex, p.add(t0.mul(vec2(1, -1)))).rgb)
      .add(at(sceneTex, p.add(t0.mul(vec2(-1, 1)))).rgb)
      .add(at(sceneTex, p.add(t0)).rgb).mul(0.25);
    const l = max(c.r, max(c.g, c.b));
    return vec4(c.mul(max(l.sub(THRESHOLD), 0).div(max(l, 1e-4))), 1);
  })(), 0.5);
  const dirX = (t, k = SPREAD) => vec2(t.x.mul(k), 0);
  const dirY = (t, k = SPREAD) => vec2(0, t.y.mul(k));
  const b1h = shared(blur(bright, dirX(t1)), 0.5);
  const b1 = shared(blur(b1h, dirY(t1)), 0.5);
  const copy = shared(vec4(at(b1, uv()).rgb, 1), 0.25);
  const b2h = shared(blur(copy, dirX(t2)), 0.25);
  const b2 = shared(blur(b2h, dirY(t2)), 0.25);
  const a1 = shared(blur(bright, dirX(t2, STREAK[0])), 0.25);
  const a2 = shared(blur(a1, dirX(t2, STREAK[1])), 0.25);
  const an = shared(blur(a2, dirX(t2, STREAK[2])), 0.25);
  const second = [copy, b2h, b2];
  // the depth of field: the scene blurred by each pixel's circle of confusion (its depth against the focus), at half size, with
  // the circle in the alpha; drawn only while the depth of field is in force
  const depthTex = scenePass.getTextureNode('depth');
  const air = createAir({ T, S, depthTex, near: camera.near, far: camera.far, sound }); // the depth haze and the shafts' light, in the composite
  const dof = shared(S.Fn(() => {
    const p = uv();
    const { near, far } = camera;
    const z = float(near * far).div(float(far).sub(at(depthTex, p).x.mul(far - near)));
    const coc = smoothstep(GRADE.dofRange[0], GRADE.dofRange[1], abs(dofFocus.div(z).sub(1)));
    const r = vec2(px.mul(FINISH.dofPx).div(res.x), px.mul(FINISH.dofPx).div(res.y)).mul(coc);
    const sum = at(sceneTex, p).rgb.toVar();
    for (let i = 0; i < GRADE.dofTaps; i++) {
      const a = i * 2.39996323;
      const k = Math.sqrt((i + 0.5) / GRADE.dofTaps);
      sum.addAssign(at(sceneTex, p.add(r.mul(vec2(Math.cos(a) * k, Math.sin(a) * k)))).rgb);
    }
    return vec4(sum.div(GRADE.dofTaps + 1), coc);
  })(), 0.5);
  // Each pass runs once per render of the chain. three runs a RENDER-kind node once per render id,
  // and every pass is itself a render (a new id), so left alone each pass would run again inside the
  // ones after it. A pass is let through once until `render()` clears the set: one draw of the chain
  // shows the scene once, and two draws in one task (a probe, a resize) each show it as it then stands.
  const ran = new Set();
  /** Run `node` (a pass) once per render of the chain; `node` returned. */
  const once = (node) => {
    node.updateBeforeType = T.NodeUpdateType.RENDER;
    const run = node.updateBefore.bind(node);
    node.updateBefore = (frame) => {
      if (ran.has(node)) return undefined;
      ran.add(node);
      return run(frame);
    };
    return node;
  };
  for (const node of [scenePass, bright, b1h, b1, ...second, a1, a2, an, dof]) once(node);
  dof.autoUpdate = false;
  const sceneFrame = { renderer }; // the frame `render()` hands the scene pass when it draws it itself

  // the previous scene, for the datamosh: a copy of the scene pass kept one frame back, at half size
  const prev = new T.RenderTarget(1, 1, { type: T.HalfFloatType });
  // the bloom's share of its resolution (the budget's post step: 1, or 0.5 for its levels drawn at
  // a quarter and an eighth of the frame)
  const half = [bright, b1h, b1];
  const quarter = [copy, b2h, b2, a1, a2, an];
  let bloomShare = 1;
  const prevTex = S.texture(prev.texture);
  const copyMaterial = new T.NodeMaterial();
  copyMaterial.fragmentNode = vec4(at(sceneTex, screenUV).rgb, 1);
  const copyQuad = new T.QuadMesh(copyMaterial);

  // the stages' pair of targets, at the drawing buffer's size x the drift level; they take their size
  // (and so their memory) at the first capture
  const held = [
    new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false }),
    new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false }),
  ];
  held.share = 1;
  held.want = false; // a copy is asked for; `got` is the answer
  held.got = false;
  const heldMaterial = new T.NodeMaterial();
  heldMaterial.fragmentNode = vec4(at(sceneTex, screenUV).rgb, 1);
  const heldQuad = new T.QuadMesh(heldMaterial);
  let drawn = false;
  // copies the scene pass as the last draw left it; returns false (copying nothing) before the first draw
  held.capture = () => {
    if (!drawn) return false;
    renderer.getDrawingBufferSize(size);
    const hw = Math.max(1, Math.floor(size.x * held.share));
    const hh = Math.max(1, Math.floor(size.y * held.share));
    for (const target of held) if (target.width !== hw || target.height !== hh) target.setSize(hw, hh);
    renderer.setRenderTarget(held[0]);
    heldQuad.render(renderer);
    renderer.setRenderTarget(null);
    return true;
  };
  held.swap = () => {
    const first = held[0];
    held[0] = held[1];
    held[1] = first;
  };
  const stageParts = {
    T, S, lib, u, renderer, held, uniforms: { prevViewProj, viewProjInv, res, px, exposure },
    sceneAt: (p) => at(sceneTex, p), depthTex: scenePass.getTextureNode('depth'), camera,
    pass: { shared, once }, // the fog's blur passes
  };
  const drift = createDriftStage(stageParts);
  const hits = createHitStage(stageParts);
  const moments = createMomentStage(stageParts);
  const stages = [drift, hits, moments];

  const lum = (c) => dot(c, vec3(0.2126, 0.7152, 0.0722));
  const aces = acesOf(S);
  // the scene's tone: the ACES-fitted curve, then a highlight roll-off (bright colour loses its saturation toward white)
  const tone = (c, ex = exposure) => {
    const t = aces(c.mul(ex));
    const l = lum(t);
    return mix(t, vec3(l), smoothstep(0.55, 1, l).mul(0.35));
  };
  // the grade of the display-referred picture (luma kept as it was)
  const gradeOf = (c) => {
    const l = lum(c);
    const tint = S.clamp(u.colB.div(max(lum(u.colB), 0.05)), 0, 2.5);
    const shadow = float(1).sub(smoothstep(0, 0.5, l)).mul(GRADE.shadow);
    const light = smoothstep(0.5, 1, l).mul(GRADE.light);
    const g = c.mul(mix(vec3(1), tint, shadow)).mul(mix(vec3(1), vec3(...GRADE.warm), light));
    const kept = g.mul(l.div(max(lum(g), 1e-4)));
    return max(mix(vec3(l), kept, GRADE.sat), 0);
  };
  const encode = (c) => S.pow(c, vec3(0.4545));
  // a scene colour as the composite shows it (tone with the roll-off, encode, the S-curve, the grade), at the exposure `ex`:
  // the frame a moment holds is shown through this, so a held frame looks like the picture it was taken from
  const display = (c, ex) => {
    const e = encode(tone(c, ex));
    const curved = mix(e, e.mul(e).mul(float(3).sub(e.mul(2))), 0.3);
    return mix(curved, gradeOf(curved), strengths.grade);
  };
  stageParts.display = display;
  const bay2 = (p) => mod(p.x.mul(2).add(p.y.mul(3)), 4);
  const bayer4 = (p0) => {
    const p = mod(floor(p0), 4);
    return bay2(mod(p, 2)).mul(4).add(bay2(floor(p.div(2)))).div(16).add(1 / 32);
  };
  const st = strengths;
  // the picture at any point of it, as a lens reads it: the scene in its air with the bloom over it, toned and encoded (`now`), the same
  // without the air (`bare`: for a look-up that reads many times and shows one), and the kept one before it (`was`; its bloom only where
  // `lit` is 1). Functions of the shader, for the lenses read at more than thirty places; and made anew for each program: the renderer keeps
  // the text of a named function, and a uniform's place differs between two programs
  const readsOf = () => {
    const glow = (p) => at(b1, p).rgb.mul(st.bloom);
    const read = (name, inputs, body) => S.Fn(body).setLayout({ name, type: 'vec3', inputs: [{ name: 'p', type: 'vec2' }, ...inputs] });
    return {
      now: read('shownAt', [], ([p]) => encode(tone(air.over(at(sceneTex, p).rgb, p).add(glow(p))))),
      bare: read('bareAt', [], ([p]) => encode(tone(at(sceneTex, p).rgb.add(glow(p))))),
      was: read('keptAt', [{ name: 'lit', type: 'float' }], ([p, lit]) => {
        const c = air.over(at(prevTex, p).rgb, p).toVar();
        If(lit.greaterThan(0), () => { c.addAssign(glow(p)); });
        return encode(tone(c));
      }),
    };
  };
  const lens = createLens({
    S, lib, u, L: lensU, st, sceneTex, prevTex, res, px, encode, lum, bayer4, at, barSeed,
  });

  const drawPlan = lensPlanDraw({ S, lens, st, lensU });
  // the composite, full or `lean` (only what a picture at rest draws: see the header)
  // the grain at a pixel of the display-referred picture `c`: strongest in the mid-tones, least in deep shadow and in the whites
  const grainOf = (c, frag) => {
    const gl = sclamp(lum(c), 0, 1);
    const weight = gl.mul(float(1).sub(gl)).mul(4 * GRADE.grainMid).add(GRADE.grainBase);
    return lib.h13(vec3(frag, fract(u.gt).mul(61))).sub(0.5)
      .mul(mix(float(0.026), float(0.018), u.grain)).mul(u.flat.mul(0.8).add(0.6)).mul(st.grain).mul(weight);
  };
  const compositeOf = (lean, plan = null) => S.Fn(() => {
    const reads = readsOf();
    const asp = vec2(res.x.div(res.y), 1);
    const cc0 = screenUV.sub(0.5).mul(asp);
    const r2 = dot(cc0, cc0);
    const frag = screenCoordinate.xy;
    const gt = u.gt;
    // the coordinates the picture is read at, through the VJ's hits and moments (the screen's own
    // while they rest)
    const vuv = lean ? screenUV : moments.uv(hits.uv(screenUV));
    // the warps of the picture's coordinates, one after the other; an effect at rest draws nothing
    // (each is a no-op at a strength of 0, so its taps and noise are not drawn then)
    const p = vuv.sub(0.5).mul(float(1).sub(st.barrel.mul(r2))).add(0.5).toVar();
    // the datamosh's block hash (the full composite only)
    const bh = lean ? null : lib.h13(vec3(floor(frag.div(px.mul(16))), floor(gt.mul(12))));
    if (!lean) {
      If(hole.r.greaterThan(0), () => {
        // the picture at a radius shows the sky the point-mass lens gives (tsl/blackhole.js)
        p.assign(holeRemap(S, p, hole.c, hole.r, asp));
      });
      If(st.haze.greaterThan(0), () => {
        const hz = vec2(
          lib.vn(vec3(p.mul(vec2(9, 22)), u.time.mul(1.4))),
          lib.vn(vec3(p.mul(vec2(9, 22)).add(5), u.time.mul(1.4))),
        );
        p.addAssign(hz.sub(0.5).mul(0.012).mul(st.haze));
      });
      If(st.vhs.greaterThan(0), () => {
        const wobble = lib.vn(vec3(p.y.mul(40), gt.mul(3), 1)).sub(0.5).mul(0.006).mul(st.vhs)
          .add(step(0.985, lib.h11(floor(p.y.mul(res.y).div(3)).add(floor(gt.mul(20)))))
            .mul(0.01).mul(st.vhs).mul(sin(p.y.mul(3).add(u.time.mul(1.3))).mul(0.5).add(0.5)));
        p.assign(vec2(p.x.add(wobble), p.y));
      });
      If(u.tear.greaterThan(0), () => {
        const band = float(1).sub(step(
          lib.h11(floor(gt.mul(9)).add(2)).mul(0.03).add(0.035),
          abs(p.y.sub(u.tearY.mul(0.5).add(0.5))),
        ));
        const shift = band.mul(u.tear).mul(lib.h11(floor(gt.mul(14))).sub(0.35)).mul(0.11);
        p.assign(vec2(p.x.add(shift), p.y));
      });
      If(st.mosh.greaterThan(0), () => {
        const blockPx = px.mul(8);
        const snapped = floor(p.mul(res).div(blockPx)).add(0.5).mul(blockPx).div(res);
        p.assign(mix(p, snapped, st.mosh.mul(step(0.6, bh))));
      });
    }
    const uvw = p;
    /** The scene as the screen shows it, before any lens. */
    const painted = () => {
      // the chromatic split
      const dir = cc0.div(r2.sqrt().add(1e-4)).div(asp);
      const ca = st.chroma.mul(r2.mul(1.6).add(0.15)).mul(0.006);
      const c = vec3(
        at(sceneTex, uvw.add(dir.mul(ca))).r,
        at(sceneTex, uvw).g,
        at(sceneTex, uvw.sub(dir.mul(ca))).b,
      ).toVar();
      if (!lean) {
        // the drift: the scene's colour through the motion image drift
        const drifted = drift.color(c, uvw);
        if (drifted !== c) c.assign(drifted);
        // the pixel sort: bright pixels smear along a column
        If(st.sort.greaterThan(0.005), () => {
          const cx = floor(frag.x.div(px.mul(3)));
          const gx = floor(frag.x.div(px.mul(27)));
          const sd = floor(barSeed.mul(7));
          const y0 = lib.h11(gx.mul(1.37).add(sd).add(3));
          const act = step(float(1).sub(st.sort.mul(0.6)), lib.h11(gx.mul(0.731).add(sd)))
            .mul(step(0.25, lib.h11(cx.mul(0.37).add(sd).add(0.5))))
            .mul(step(y0, vuv.y))
            .mul(step(vuv.y, y0.add(0.25).add(lib.h11(gx.mul(2.1).add(sd)).mul(0.5))));
          If(act.greaterThan(0), () => {
            const best = c.toVar();
            const bestL = lum(c).toVar();
            const reach = st.sort.mul(0.22).mul(lib.h11(cx.add(sd)).mul(0.6).add(0.4));
            Loop(19, ({ i }) => {
              const f = float(i).add(1).div(19);
              const s = at(sceneTex, vec2(uvw.x, uvw.y.add(f.mul(reach)))).rgb;
              const sl = lum(s).mul(float(1).sub(f.mul(0.5)));
              If(sl.greaterThan(bestL), () => {
                bestL.assign(sl);
                best.assign(s.mul(float(1).sub(f.mul(0.4))));
              });
            });
            c.assign(mix(c, best, smoothstep(0.05, 0.25, bestL)));
          });
        });
      }
      // the depth of field's blur of the scene, by the circle of confusion each pixel carries
      If(st.dof.greaterThan(0), () => {
        const blurred = at(dof, uvw);
        c.assign(mix(c, blurred.rgb, blurred.a.mul(st.dof)));
      });
      c.assign(air.apply(c, uvw)); // the air: the haze by the scene's depth, and the shafts' light, in linear before bloom and tone
      // the light: bloom, halation tinted toward warm, the anamorphic streak in the palette's light
      const anaC = mix(u.colA, vec3(1, 1, 1), 0.55);
      c.addAssign(at(b1, uvw).rgb.mul(st.bloom));
      If(st.halation.greaterThan(0), () => {
        c.addAssign(at(b2, uvw).rgb.mul(st.halation).mul(vec3(1, 0.5, 0.35)));
      });
      c.addAssign(at(an, uvw).rgb.mul(st.anamorphic).mul(anaC));
      // from here on the picture is display-referred: the tone's output is encoded, and the steps
      // that follow (the S-curve, scanlines, the grade, the grain and the dither) work on the
      // encoded values, one 8-bit step being what they are sized in
      const toned = encode(tone(c)).toVar();
      toned.assign(mix(toned, toned.mul(toned).mul(float(3).sub(toned.mul(2))), 0.3));
      toned.assign(mix(toned, gradeOf(toned), st.grade));
      // the colour drained toward grey (the build's tension: long spells, one mix, so the lean one has it too)
      If(drain.notEqual(0), () => {
        toned.assign(mix(toned, vec3(lum(toned)), drain).max(0));
      });
      return toned;
    };
    // a lens that covers it all leaves nothing of it to see: it is not worked out then
    const hidden = plan && plan[0] >= 0 ? lens.hides(plan[0]) : null;
    const toned = hidden === null ? painted() : vec3(0, 0, 0).toVar();
    if (hidden !== null) If(hidden.not(), () => { toned.assign(painted()); });
    if (plan) drawPlan(plan, toned, reads, vuv);
    if (!lean) {
      // VHS: the colour bleeds sideways and the scanlines darken
      If(st.vhs.greaterThan(0), () => {
        const bleed = encode(tone(at(sceneTex, uvw.sub(vec2(st.vhs.mul(0.006), 0))).rgb));
        toned.assign(mix(
          toned, vec3(lum(toned)).add(bleed.sub(lum(bleed))), st.vhs.mul(0.7),
        ));
        toned.mulAssign(float(1).sub(st.vhs.mul(0.2).mul(step(0.5, fract(frag.y.div(px.mul(2)))))));
      });
      // the datamosh: blocks hold the previous picture, shifted
      If(st.mosh.greaterThan(0), () => {
        const mv = vec2(lib.h11(bh.mul(7.1)), lib.h11(bh.mul(13.3))).sub(0.5).mul(0.05);
        const held = reads.was(vuv.add(mv), float(0));
        toned.assign(mix(toned, held, st.mosh.mul(step(0.55, bh)).mul(0.85)));
        toned.assign(mix(
          toned,
          floor(toned.mul(5).add(0.5)).div(5),
          st.mosh.mul(step(0.6, bh)).mul(0.5),
        ));
      });
      // the 1-bit grade of a muted scene: ink and paper through a Bayer matrix
      If(st.dither.greaterThan(0), () => {
        const ink = u.colB.mul(0.06);
        const paper = mix(u.colA, vec3(1, 1, 1), 0.7);
        toned.assign(mix(
          toned,
          mix(ink, paper, step(bayer4(frag.div(px)), lum(toned).mul(1.1).add(0.02))),
          st.dither,
        ));
      });
      // the lenses: a style in a shape each, up to LENS_SLOTS at once (slot 1 is the director's lens; the others
      // draw only while their strength is above 0, so nothing but the first slot's test costs at rest)
      If(st.lens.greaterThan(0.002).or(lensU.more.greaterThan(0.002)), () => {
        Loop({ start: 0, end: LENS_SLOTS, name: 'slot' }, ({ slot }) => {
          const amount = select(slot.equal(0), st.lens, lensU.slots.amt.element(slot));
          If(amount.greaterThan(0.002), () => {
            lens.apply(toned, amount, reads, vuv, slot);
          });
        });
      });
      // the barcode accent: the Ikeda field in the side strips, beside any lens
      If(st.barcode.greaterThan(0.002), () => {
        lens.strips(toned, st.barcode, vuv);
      });
      // the VJ's frame moments on the finished picture, then the vignette, then its hits (a white flash
      // is white to the corners), then the film grain and the anti-banding dither of about one 8-bit step
      const momentC = moments.color(toned, vuv);
      if (momentC !== toned) toned.assign(momentC);
    }
    const q2 = screenUV.sub(0.5);
    toned.mulAssign(float(1).sub(dot(q2, q2).mul(0.5)));
    if (!lean) {
      const hitC = hits.color(toned, vuv);
      if (hitC !== toned) toned.assign(hitC);
    }
    // the cover of a journey's switch (the world changes under it; the lean one has it too)
    If(cover.greaterThan(0), () => {
      toned.assign(journeyCover(coverParts, toned, {
        strength: cover, colour: coverC, lit: coverLit, q: vuv, time: u.time, tones: coverIn, play: cloud,
      }));
    });
    // the anti-banding dither (the grain is the edge pass's, after the smoothing)
    const dq = frag.add(fract(gt.mul(7.31)).mul(vec2(47, 17)));
    const band8 = fract(fract(dot(dq, vec2(0.06711056, 0.00583715))).mul(52.9829189))
      .add(fract(fract(dot(dq.yx.add(5), vec2(0.06711056, 0.00583715))).mul(52.9829189)))
      .sub(1).mul(1.3 / 255);
    return vec4(sclamp(toned.add(band8), 0, 1), 1);
  });

  // the edge pass: the chain draws into `aaTarget` and `aaPipeline` writes it to the canvas, with the grain on it. With
  // `aaLevel` over 0 it smooths: for each pixel whose neighbourhood has contrast: the direction of the edge from second differences of the
  // luma, a search along it on both sides for where the edge ends (at the distances of `AA.reach`), and the pixel
  // read again, moved across the edge by how far it sits from the nearer end (or by the sub-pixel share, if larger)
  const aaTarget = new T.RenderTarget(1, 1, { depthBuffer: false });
  const aaTex = S.texture(aaTarget.texture);
  // the contrast: its maps of the finished picture, and the last step of both last passes (tsl/contrast.js)
  const contrast = createContrast({
    T, S, renderer, picture: aaTex, depth: depthTex, camera, colours: [u.colAccent, u.colA, u.colB],
    full: hits.uniforms.full,
  });
  const edgeNode = S.Fn(() => {
    const p = screenUV;
    const tx = vec2(1, 1).div(res);
    const at8 = (x, y) => at(aaTex, p.add(vec2(x, y).mul(tx))).rgb;
    const luma = (x, y) => lum(at8(x, y));
    const rgbM = at(aaTex, p).rgb;
    const lM = lum(rgbM);
    const out = rgbM.toVar();
    const lN = luma(0, -1);
    const lS = luma(0, 1);
    const lW = luma(-1, 0);
    const lE = luma(1, 0);
    const hi = max(lM, max(max(lN, lS), max(lW, lE)));
    const lo = min(lM, min(min(lN, lS), min(lW, lE)));
    const range = hi.sub(lo);
    // the contrast limits are FXAA 3.11's "visible limit" (0.0312, absolute) and "high quality" (0.125 of the local maximum);
    // `edgeOn` is part of the same test (a branch of its own around the search would nest it one level deeper)
    If(range.greaterThanEqual(max(0.0312, hi.mul(0.125))).and(edgeOn.greaterThan(0.5)), () => {
      const lNW = luma(-1, -1);
      const lNE = luma(1, -1);
      const lSW = luma(-1, 1);
      const lSE = luma(1, 1);
      const around = lN.add(lS).add(lW).add(lE).mul(2).add(lNW).add(lNE).add(lSW).add(lSE).div(12);
      const sub = smoothstep(0, 1, sclamp(abs(around.sub(lM)).div(range), 0, 1));
      const subShare = sub.mul(sub).mul(0.75);
      // second differences across each axis: a horizontal edge has them along y
      const horz = abs(lNW.sub(lW.mul(2)).add(lSW)).add(abs(lN.sub(lM.mul(2)).add(lS)).mul(2)).add(abs(lNE.sub(lE.mul(2)).add(lSE)));
      const vert = abs(lNW.sub(lN.mul(2)).add(lNE)).add(abs(lW.sub(lM.mul(2)).add(lE)).mul(2)).add(abs(lSW.sub(lS.mul(2)).add(lSE)));
      const isH = horz.greaterThanEqual(vert);
      const L1 = select(isH, lN, lW);
      const L2 = select(isH, lS, lE);
      const g1 = abs(L1.sub(lM));
      const g2 = abs(L2.sub(lM));
      const towardFirst = g1.greaterThanEqual(g2);
      const grad = max(g1, g2).mul(0.25);
      const avg = select(towardFirst, L1, L2).add(lM).mul(0.5);
      const dir = select(towardFirst, float(-1), float(1));
      const perp = select(isH, vec2(0, dir), vec2(dir, 0)).mul(tx);
      const along = select(isH, vec2(1, 0), vec2(0, 1)).mul(tx);
      const base = p.add(perp.mul(0.5));
      const distP = float(0).toVar();
      const distN = float(0).toVar();
      const doneP = float(0).toVar();
      const doneN = float(0).toVar();
      const endP = float(0).toVar();
      const endN = float(0).toVar();
      for (const reach of AA.reach) {
        If(doneP.lessThan(0.5), () => {
          endP.assign(lum(at(aaTex, base.add(along.mul(reach))).rgb).sub(avg));
          distP.assign(reach);
          If(abs(endP).greaterThanEqual(grad), () => { doneP.assign(1); });
        });
        If(doneN.lessThan(0.5), () => {
          endN.assign(lum(at(aaTex, base.sub(along.mul(reach))).rgb).sub(avg));
          distN.assign(reach);
          If(abs(endN).greaterThanEqual(grad), () => { doneN.assign(1); });
        });
      }
      const nearIsN = distN.lessThan(distP);
      const end = select(nearIsN, endN, endP);
      const toEnd = min(distP, distN).div(distP.add(distN));
      const centreLow = select(lM.sub(avg).lessThan(0), float(1), float(0));
      const endLow = select(end.lessThan(0), float(1), float(0));
      const along1 = select(centreLow.notEqual(endLow), float(0.5).sub(toEnd), float(0));
      out.assign(at(aaTex, p.add(perp.mul(max(along1, subShare)))).rgb);
    });
    out.assign(contrast.finish(out, screenUV));
    return vec4(sclamp(out.add(grainOf(out, screenCoordinate.xy)), 0, 1), 1);
  });

  // the SMAA pass's output: its blend, with the contrast and the grain on it, as the edge pass writes the canvas
  const smaaOut = (tex) => S.Fn(() => {
    const out = contrast.finish(at(tex, screenUV).rgb, screenUV).toVar();
    return vec4(sclamp(out.add(grainOf(out, screenCoordinate.xy)), 0, 1), 1);
  });

  const pipeline = new T.RenderPipeline(renderer, compositeOf(false)());
  const leanPipeline = new T.RenderPipeline(renderer, compositeOf(true)());
  // the chain encodes its own output (see the tone), so the pipelines add no transform
  pipeline.outputColorTransform = false;
  leanPipeline.outputColorTransform = false;
  // Where the composites draw: into the edge pass's target (`plain`), or, while the world has a post hook, into the
  // world's (`under`), which the hook's output reads. three keeps what it made of a material for each kind of target:
  // both composites are made once for either (`made`) and never again, whatever hooks come and go. `making`: their
  // compile runs (a draw would leave the target empty).
  const worldTarget = new T.RenderTarget(1, 1, { type: T.HalfFloatType });
  const plain = { target: aaTarget, made: false, making: false, done: null };
  const under = { target: worldTarget, made: false, making: false, done: null };
  const aaPipeline = new T.RenderPipeline(renderer, edgeNode());
  aaPipeline.outputColorTransform = false;
  let aaLevel = AA.off;
  // what the lean composite leaves out, read each render: a strength over REST_EPS of any of them is an
  // effect in force (the stages' strengths are uniforms of their own)
  const watched = [
    st.haze, st.vhs, st.mosh, st.sort, st.barcode, st.dither, st.lens, lensU.more, hole.r, u.tear,
    ...[drift, hits, moments].flatMap((stage) => Object.values(stage.strengths)),
  ];
  const latch = createRestLatch();
  // the lens composites (tsl/lens-plans.js): the lean composite with the lenses in force
  const apartFromLens = watched.filter((w) => w !== st.lens && w !== lensU.more && w !== st.barcode);
  const lensPlans = createLensPlans({
    slots: LENS_SLOTS,
    amt: (i) => (i === 0 ? st.lens.value : lensU.slots.amt.array[i]),
    style: (i) => (i === 0 ? lensU.style.value : lensU.slots.style.array[i]),
    on: () => renderer.backend?.isWebGPUBackend === true,
    target: aaTarget,
    build: (styles) => {
      const pipe = new T.RenderPipeline(renderer, compositeOf(true, styles)());
      pipe.outputColorTransform = false;
      return { pipe, dispose() { pipe.dispose?.(); } };
    },
    compile: (entry, done) => { // as the draw renders it, in line with the renderer's other compiles
      const draw = () => { renderer.setRenderTarget(entry.target); entry.pipe.render(); };
      compileNow(draw, () => !entry.disposed).then(done, done);
    },
  });
  const apartRest = () => {
    for (let i = 0; i < apartFromLens.length; i++) if (apartFromLens[i].value > REST_EPS) return false;
    return true;
  };
  let dofWarm = false;
  let warmDof = false;
  let dofOn = false;
  let forcedVariant = null;
  let variant = 'lean';
  /** Whether no effect the lean composite leaves out has a strength now. */
  const resting = () => {
    for (let i = 0; i < watched.length; i++) if (watched[i].value > REST_EPS) return false;
    return true;
  };
  // the world's post hook in force and its output, `{ pipe, making }` (`making`: its compile runs); null without one
  let worldHook = null;
  let worldOut = null;
  let ahead = null; // the next world's `{ hook, out }`, compiled while the world on show draws
  let asItIs = null; // an output that shows the composite as it lies in the world's target (see `outNow`)
  let drewUnder = false; // whether the last render drew into the world's target
  // the world hooks taken without an output made ahead for them (the cold path of `setWorld`)
  let coldTakes = 0;
  /** Lets go of a pass or a pipeline (or null), once no compile holds it. */
  const letGo = (gone) => { if (gone) afterCompiles(renderer, () => gone.dispose?.()); };
  /** The output of a world's post hook: it reads the composite from the world's target. */
  const outputOf = (hook) => {
    const shown = S.texture(worldTarget.texture, uv());
    const pipe = new T.RenderPipeline(renderer, worldOutput(S, hook, shown, hits.uniforms.full, hits.uniforms.turned));
    pipe.outputColorTransform = false;
    return { pipe, making: false };
  };
  /** Free what `warmWorld` made and `setWorld` did not take. */
  const releaseAhead = () => {
    letGo(ahead?.out?.pipe);
    ahead = null;
  };
  /** The output this render draws (null: the composite goes straight to the edge pass's target): the hook's. While a
   * compile makes it, or the composites it reads, the picture is the plain composite's; and the one in the world's
   * target as it is, while the plain ones are being made. */
  const outNow = () => {
    if (worldOut && !worldOut.making && !under.making) return worldOut;
    return plain.making && !under.making ? (asItIs ??= outputOf((shown) => shown)) : null;
  };
  /** Both composites made for a target (`plain`, `under`) ahead of the first draw into it, once as long as the chain
   * lives: a promise. A draw that comes before their compile began makes them itself. */
  const makeAhead = (to) => {
    if (to.made) return Promise.resolve();
    const wanted = () => {
      if (disposed || to.made) return false;
      to.making = true;
      return true;
    };
    to.done ??= Promise.allSettled([leanPipeline, pipeline].map((pipe) => compileNow(() => {
      renderer.setRenderTarget(to.target);
      pipe.render();
    }, wanted))).then(() => {
      to.made ||= to.making;
      to.making = false;
    });
    return to.done;
  };
  /** Compiles a pass step by step, as long as it is `wanted`. */
  const warm = (steps, wanted) => {
    let chain = Promise.resolve();
    for (const step of steps) chain = chain.then(() => compileNow(step, wanted));
    return chain;
  };
  /** In line with the renderer's compiles, run `draw` (unless `wanted()` says no by then), whose renderer calls compile
   * what they would draw (`compileAsync`): a promise of the last one's. */
  const compileNow = (draw, wanted = null) => inLine(renderer, () => {
    if (wanted && !wanted()) return null;
    let done = null;
    const own = Object.getOwnPropertyDescriptor(renderer, 'render');
    // a compile keys its depth from the renderer, a draw from its target: the compile takes the target's
    renderer.render = (target, camera) => {
      const depth = renderer.depth;
      const to = renderer.getRenderTarget();
      if (to) renderer.depth = to.depthBuffer;
      try {
        // a draw that renders several things (SMAA's edge, weight and blend passes) compiles each: all of them are waited for
        const one = renderer.compileAsync(target, camera);
        done = done ? Promise.all([done, one]) : one;
      } finally {
        renderer.depth = depth;
      }
    };
    // the composites draw into the edge pass's target; a compile before this one may have left its own target on the renderer
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(aaTarget);
    try {
      draw();
    } finally {
      renderer.setRenderTarget(was);
      if (own) Object.defineProperty(renderer, 'render', own);
      else delete renderer.render;
    }
    if (!done) return null;
    air.hold(true);
    const free = () => air.hold(false);
    done.then(free, free);
    return done;
  });
  air.compile = (draw, wanted = null) => compileNow(draw, wanted); // the shafts' pass compiled as its own draw builds it
  // The SMAA pass (WebGPU only; three's SMAANode, vendor/SMAANode.js): loaded when the tier may use it, its four pipelines
  // (the edge, weight and blend passes into their own targets, then the output to the canvas) compiled ahead, drawn in place
  // of the edge pass only while the level asks for it and both of its lookup textures have decoded.
  const smaa = {
    started: false, node: null, pipeline: null, compiled: false, drawn: false,
  };
  let disposed = false;
  // the edge pass where SMAA drew the first picture: null (never drawn), 'making' (its compile runs: a draw of it would reach
  // the canvas with nothing, so SMAA draws on), 'made'
  let edge = null;
  const smaaReady = () => smaa.compiled && smaa.node._areaTexture.version > 0 && smaa.node._searchTexture.version > 0;
  const startSmaa = () => {
    if (smaa.started || renderer.backend?.isWebGPUBackend !== true) return;
    smaa.started = true;
    import('../vendor/SMAANode.js').then(({ default: SMAANode }) => {
      if (disposed) return;
      const node = once(new SMAANode(S.texture(aaTarget.texture)));
      smaa.node = node;
      smaa.pipeline = new T.RenderPipeline(renderer, smaaOut(node.getTextureNode())());
      smaa.pipeline.outputColorTransform = false;
      const quad = new T.QuadMesh();
      const live = () => !disposed;
      // the output first (building it sets the three passes' materials up), then each pass into the target it draws to
      let chain = Promise.resolve(compileNow(() => { renderer.setRenderTarget(null); smaa.pipeline.render(); }, live));
      for (const [material, target] of [
        [node._materialEdges, node._renderTargetEdges], [node._materialWeights, node._renderTargetWeights],
        [node._materialBlend, node._renderTargetBlend],
      ]) {
        chain = chain.then(() => compileNow(() => { renderer.setRenderTarget(target); quad.material = material; quad.render(renderer); }, live));
      }
      return chain.then(() => { smaa.compiled = true; }, () => { smaa.compiled = true; });
    }, () => {});
  };
  // the dissolve journey's pass over the finished picture (tsl/cover.js): made, and its materials compiled, when the journey
  // starts; freed when it ends
  let dissolve = null;
  // the windows warp's pass (tsl/windows.js), the same way
  let panes = null;
  let way = null; // the way out of the tunnel's pass, tsl/way-out.js: made when that journey starts, freed when it ends
  let nest = null; // the endless zoom's pass, tsl/zoom.js: made while a fall is coming, freed after it
  let ink = null; // the ink's passes, tsl/ink.js: made when one is planned, freed when it has gone
  const size = new T.Vector2();
  let history = true;
  // the lenses the last update gave a strength (slot 1 and the extra slots)
  let drawnLenses = 0;

  /** The sizes the chain reads (the drawing buffer's), and the previous scene's target. */
  function resize() {
    renderer.getDrawingBufferSize(size);
    const w = Math.max(2, size.x);
    const h = Math.max(2, size.y);
    res.value.set(w, h);
    t0.value.set(1 / w, 1 / h);
    t1.value.set(2 / (w * bloomShare), 2 / (h * bloomShare));
    t2.value.set(4 / (w * bloomShare), 4 / (h * bloomShare));
    px.value = Math.max(0.7, h / 800);
    // the previous scene at half the size: the datamosh holds blocks of 8 px of it, shifted
    const pw = Math.ceil(w / 2);
    const ph = Math.ceil(h / 2);
    if (prev.width !== pw || prev.height !== ph) prev.setSize(pw, ph);
    for (const stage of stages) stage.resize(w, h);
    if (aaTarget.width !== w || aaTarget.height !== h) aaTarget.setSize(w, h);
  }

  return {
    get pipeline() { return pipeline; },
    /** The contrast of the finished picture (tsl/contrast.js). */
    contrast,
    /** What the next draw's contrast follows: `{ on, one, dt, fresh }` (tsl/contrast.js `follow`). */
    setContrast: (how) => contrast.follow(how),
    /** How many world hooks were taken with no output made ahead for them. */
    get coldTakes() { return coldTakes; },
    /** For the checks: the material ids of the nine shared bloom quads (a pipeline of one is labelled `renderPipeline_RTT_<id>`). */
    get bloomIds() { return [bright, b1h, b1, copy, b2h, b2, a1, a2, an].map((n) => n._quadMesh.material.id); },
    /** The targets the scene is drawn into in the chain: the scene pass's with every layer, and the backdrop's with its own where its formats differ (what a compile of the scene runs against). */
    get sceneTargets() {
      const scene = { target: scenePass.renderTarget, mask: allLayers.mask };
      // the backdrop's target has the scene pass's colour type and depth, so its pipelines are the scene pass's: it is compiled
      // on its own only where they differ
      return backTarget.texture.type === scene.target.texture.type && backTarget.depthTexture.type === scene.target.depthTexture?.type
        ? [scene] : [scene, { target: backTarget, mask: backLayers.mask }];
    },
    strengths,
    uniforms: {
      exposure, barSeed, px, res, lens: lensU, hole, drain, prevViewProj, viewProjInv, dofFocus,
    },
    held,
    /** The bloom's first level as a texture (the overlay passes read it; null before it exists). */
    get bloomTexture() { return b1.renderTarget?.texture ?? null; },
    air, // the layers/shafts.js writes its uniforms and draws its pass
    get depthTexture() { return scenePass.renderTarget.depthTexture ?? null; }, // the air pass reads the scene's depth
    get sceneTexture() { return scenePass.renderTarget.texture ?? null; }, // what the cover's light falls on
    get prevTexture() { return prev.texture; }, // the blur pass reads the scene pass's copy
    get historyOn() { return history; },
    camera, // the checks move it
    stages: { drift, hits, moments },
    /** The lenses the last update gave a strength, slot 1 included (the budget's lens rungs read it). */
    get lensesDrawn() { return drawnLenses; },
    /** The composite the last render drew: 'lean' (at rest), 'lens' (a lens composite) or 'full'. */
    get variant() { return variant; },
    /** For the measure: the two composites' pipelines (`render()` of one after a chain render draws that
     * composite alone: the passes it reads ran in the chain's render) and the edge pass's. */
    get pipelines() { return { full: pipeline, lean: leanPipeline, edge: aaPipeline }; },
    /** For the checks: the pipeline of the world's post hook (null: none in force). */
    get worldPipeline() { return worldOut?.pipe ?? null; },
    /** The target the composites draw into (a composite drawn alone is drawn into it, as the chain does). */
    get aaTarget() { return aaTarget; },
    /** For the checks: the bloom's shared passes. */
    get bloom() { return [bright, b1h, b1, copy, b2h, b2, a1, a2, an]; },
    /** For the checks and the measure: 'lean' or 'full' drawn whatever the latch says (null: the latch). */
    forceVariant(name) {
      forcedVariant = name === 'lean' || name === 'full' || name === 'lens' ? name : null;
    },
    /** The lens composite for `styles` (a style per slot, -1: none) built and compiled ahead (WebGPU only). */
    prepareLens: (styles) => lensPlans.prepare(styles),
    /** Whether the lens composite for `styles` can draw. */
    lensReady: (styles) => lensPlans.ready(styles),
    /** Move the uniforms to a frame's: `levels` from `levelsOf`, the barcode's seed. */
    update(levels, seed) {
      resize();
      for (const name of EFFECTS) strengths[name].value = levels.strengths[name];
      const l = levels.lens;
      if (l) {
        lensU.style.value = l.style;
        lensU.shape.value = l.shape;
        lensU.pure.value = l.pure;
        lensU.r.value = l.r;
        lensU.c.value.set(l.cx, l.cy);
        lensU.rot.value = l.rot;
        lensU.ph.value = l.ph;
        lensU.pulse.value = l.pulse;
        lensU.seed.value = l.sd ?? (seed * 7.31) % 1;
      }
      // slots 2 and 3 (a slot not handed in is off)
      const A = lensU.slots;
      let more = 0;
      for (let i = 1; i < LENS_SLOTS; i++) {
        const o = levels.lenses?.[i - 1];
        A.amt.array[i] = o ? o.amt : 0;
        if (!o) continue;
        more = Math.max(more, o.amt);
        A.style.array[i] = o.style;
        A.shape.array[i] = o.shape;
        A.r.array[i] = o.r;
        A.c.array[i].set(o.cx, o.cy);
        A.rot.array[i] = o.rot;
        A.ph.array[i] = o.ph;
        A.pulse.array[i] = o.pulse;
        A.seed.array[i] = o.sd ?? (seed * 7.31 + i * 0.37) % 1;
      }
      lensU.more.value = more;
      drawnLenses = (levels.strengths.lens > 0 ? 1 : 0);
      for (let i = 1; i < LENS_SLOTS; i++) if (A.amt.array[i] > 0) drawnLenses++;
      exposure.value = levels.exposure;
      barSeed.value = seed;
      if (levels.bands) writeBands(lensU.bands, levels.bands);
    },
    /** The VJ's state for the next render: the stages' strengths, the drain. `V` is the feed's (null
     * or neutral: everything at rest); `frame` is the layers' frame. */
    setVj(V, frame) {
      const v = V ?? NEUTRAL_V;
      drain.value = v.drain - (frame?.colour ?? 0) * (1 - v.drain); // under 0 the colours deepen
      coverOf(v.journey, coverNow, 'post'); // an own cover draws in layers/journey-cover.js
      coverGoals[0] = u.colA.value;
      coverGoals[1] = u.colB.value;
      coverTones(coverNows, coverGoals, cover.value > 0 && coverNow.strength > 0, frame?.dt ?? 0);
      cover.value = coverNow.strength;
      coverLit.value = coverNow.lit;
      if (coverNow.strength > 0) coverC.value.set(coverNow.r, coverNow.g, coverNow.b);
      const flying = coverNow.strength > 0 && coverNow.lit !== 2;
      if (flying) cloudSheet.whole(); else cloudSheet.grow();
      cloudPlay.step(flying, COVER_KINDS.indexOf(v.journey.kind), frame?.dt ?? 0, flying ? heardBy(frame) : undefined);
      cloud.clock.value = cloudPlay.clock;
      cloud.beat.value = cloudPlay.beat;
      cloud.shape.value.set(...cloudPlay.shape);
      // a stage with passes of its own rests in a live frame until the late compile has made them (the page's first seconds)
      const early = lateRuns && frame?.looping === true;
      for (const stage of stages) stage.update(early && stage.warmSteps ? NEUTRAL_V : v, frame);
    },
    /** The world's post hook (worlds/index.js `ctx.world.post`: `(texture) => node`): with a function other than
     * the identity (or none: `null`) the composites draw into the world's target and the hook's output, which reads it,
     * into the edge pass's. Only the output is made for a hook (`warmWorld` made it ahead, or the next render makes
     * it), and freed when another takes its place; the composites stay as they are. */
    setWorld(hook) {
      const next = hook === IDENTITY ? null : hook ?? null;
      if (next === worldHook) return;
      worldHook = next;
      lensPlans.setTarget(next ? worldTarget : aaTarget);
      letGo(worldOut?.pipe);
      if (ahead?.hook === next) {
        worldOut = ahead.out;
        ahead = null;
        return;
      }
      releaseAhead();
      if (next) coldTakes++;
      worldOut = next ? outputOf(next) : null;
    },
    /** Make what `setWorld(hook)` will want (the hook's output, and the composites for the target they then draw into
     * where they were never made for it) and compile it without drawing: a promise that settles when it is ready. */
    warmWorld(hook) {
      releaseAhead();
      const next = hook === IDENTITY ? null : hook ?? null;
      if (next === worldHook) return Promise.resolve();
      const out = next ? outputOf(next) : null;
      const made = { hook: next, out };
      ahead = made;
      const wanted = () => {
        if (ahead !== made) return false;
        out.making = true;
        return true;
      };
      const done = Promise.all([
        makeAhead(next ? under : plain),
        out && compileNow(() => out.pipe.render(), wanted).finally(() => { out.making = false; }),
      ]);
      // the lens plan for the new hook queues its compile behind the world's own composites (a take before those end compiles at once)
      done.then(() => { if (ahead === made) lensPlans.warm(next ? worldTarget : aaTarget); }, () => {});
      return done;
    },
    /** Free the output made ahead and not taken. */
    releaseWorld() { releaseAhead(); },
    /** What the dissolve journey draws this frame (`{ s, take, t, angle, phase }`, tsl/cover.js), or null: none runs. */
    setDissolve(next) {
      if (!next) {
        if (dissolve) {
          const gone = dissolve;
          dissolve = null;
          afterCompiles(renderer, () => gone.dispose());
        }
        return;
      }
      if (!dissolve) {
        const made = createDissolve(T, S);
        dissolve = made;
        const live = () => dissolve === made;
        let chain = Promise.resolve();
        for (const step of made.warmSteps(renderer, aaTarget)) chain = chain.then(() => compileNow(step, live));
        // the pass draws from the compiles' end on: a draw of a pipeline still compiling is skipped, which leaves its target
        // unwritten (a black frame). Until then the plain picture shows, where the lines are barely out yet
        const ready = () => { made.ready = true; };
        chain.then(ready, ready);
      }
      Object.assign(dissolve.state, next);
      dissolve.state.on = true;
    },
    /** What the windows warp draws this frame (tsl/windows.js `state`), or null: none runs. */
    setWindows(next) {
      if (!next) {
        letGo(panes);
        panes = null;
        return;
      }
      if (!panes) {
        const made = createWindows(T, S);
        panes = made;
        warm(made.warmSteps(renderer, aaTarget), () => panes === made).then(() => made.warmed(), () => made.warmed());
      }
      Object.assign(panes.state, next);
      panes.state.on = true;
    },
    get windowsReady() { return panes?.ready() === true; },
    /** What the way out of the tunnel draws this frame (tsl/way-out.js `state`), or null: none runs. */
    setWayOut(next) {
      if (!next) {
        letGo(way);
        way = null;
        return;
      }
      if (!way) {
        const made = createWayOut(T, S);
        way = made;
        // a compile that fails (a lost device) leaves it not ready: the change is then covered
        warm(made.warmSteps(renderer, aaTarget), () => way === made).then(() => { made.ready = true; }, () => {});
      }
      Object.assign(way.state, next);
      way.state.on = true;
    },
    get wayOut() { return way; },
    /** What the endless zoom draws this frame (tsl/zoom.js `state`, and `lite` its form when it is made), or null: none is coming. */
    setZoom(next) {
      if (!next) {
        letGo(nest);
        nest = null;
        return;
      }
      if (!nest) {
        const made = createZoom(T, S, { camera, lite: next.lite === true });
        nest = made;
        warm(made.warmSteps(renderer, aaTarget, scenePass.renderTarget.depthTexture), () => nest === made).then(() => made.warmed(), () => made.warmed());
      }
      Object.assign(nest.state, next);
    },
    get zoomReady() { return nest?.ready() === true; },
    get zoomProbe() { return nest?.probe() ?? null; },
    /** The ink between two scenes (tsl/ink.js): `state` is what its layer writes, the passes are made and compiled at the first
     * one; null lets go of them. */
    setInk(state, quality) {
      if (!state) {
        letGo(ink);
        ink = null;
        return;
      }
      if (!ink) {
        const made = createInk(T, S, { quality, camera, depth: () => scenePass.renderTarget.depthTexture ?? null });
        ink = made;
        // a compile that fails (a lost device) leaves it not ready: the conductor then never takes it
        warm(made.warmSteps(renderer, aaTarget), () => ink === made).then(() => { made.ready = true; }, () => {});
      }
      Object.assign(ink.state, state);
    },
    get inkPass() { return ink; },
    /** The drift level of the budget (1, 0.5, 0): the size the held targets take. At 0 (the drift is
     * shed) the targets keep the last non-zero share, 0.5 if there was none, never a bigger one. */
    setDrift(level) {
      held.share = level > 0 ? level : Math.min(held.share, 0.5);
      drift.setLevel(level);
    },
    /** Draw the chain to the canvas and keep the scene for the datamosh when it is on. */
    render() {
      // a compile that began under a pass's target leaves that target set when it ends: the frame starts on the canvas
      renderer.setRenderTarget(null);
      ran.clear();
      // the camera's matrices: this render's and the last one's
      camera.updateMatrixWorld();
      prevViewProj.value.copy(lastViewProj);
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      viewProjInv.value.copy(viewProj).invert();
      lastViewProj.copy(viewProj);
      // the stages read the scene as the last draw left it: a pass of theirs does not draw this frame's
      // early (it draws once, in the chain; `ran` lets a pass through once)
      ran.add(scenePass);
      for (const stage of stages) stage.render(renderer);
      if (held.want) { held.want = false; held.got = held.capture(); } // the objects' TV sets ask for a copy
      ran.delete(scenePass);
      if (split) {
        // the backdrop at its share of the drawing buffer, into the target the quad reads
        const bw = Math.max(1, Math.floor(size.x * backShare));
        const bh = Math.max(1, Math.floor(size.y * backShare));
        if (backTarget.width !== bw || backTarget.height !== bh) backTarget.setSize(bw, bh);
        const mask = camera.layers.mask;
        camera.layers.mask = backLayers.mask;
        renderer.setRenderTarget(backTarget);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        camera.layers.mask = mask;
      }
      // the scene is drawn here, at the depth of the chain's own render, and `ran` lets no composite draw it again:
      // three keeps an object's render objects per render depth, so a scene drawn at one depth here and one deeper
      // there would be in other render objects, and the nodes of a mesh whose key moved meanwhile (the flora's, by its
      // count) would be built again
      scenePass.updateBefore(sceneFrame);
      if (air.keep) { air.keep(); renderer.setRenderTarget(null); }
      if (air.draw) { air.draw(); renderer.setRenderTarget(null); } // the shafts' pass: into its own target, after the scene's depth exists
      if (air.light) { air.light(split ? backTarget : null); renderer.setRenderTarget(null); } // the light of the cover in the air, into the same target after the shafts
      const out = outNow();
      const to = out ? under : plain;
      const lean = latch.step(resting());
      variant = forcedVariant ?? (lean ? 'lean' : 'full');
      let drawing = variant === 'lean' ? leanPipeline : pipeline;
      // (a lens composite is made for the target the hook in force asks for: none while the picture goes the other way)
      const asked = out === worldOut;
      const chosen = asked ? lensPlans.choose(forcedVariant, apartRest(), st.barcode.value > REST_EPS) : null;
      if (chosen === 'lean') {
        variant = 'lean';
        drawing = leanPipeline;
      } else if (chosen) {
        variant = 'lens';
        drawing = chosen.pipe;
      } else if (variant === 'lens') { // a forced lens with none to draw is the full composite
        variant = 'full';
        drawing = pipeline;
      }
      if (out && (worldTarget.width !== aaTarget.width || worldTarget.height !== aaTarget.height)) {
        worldTarget.setSize(aaTarget.width, aaTarget.height);
      }
      if (!to.made) {
        // both composites are compiled at the first render into a target (the one not drawn first, then the one
        // drawn over it), so neither swap hitches
        to.made = true;
        // the depth of field's pass is drawn with the first render (so compiled with the rest), whether or not it is in force
        warmDof = !dofWarm;
        dofWarm = true;
        if (warmDof) dof.autoUpdate = true;
        hits.warm(true); // the fog's blur passes compile with the rest
        renderer.setRenderTarget(to.target);
        // a lens composite drawing leaves both the lean and the full composite to compile
        if (variant === 'lens') { leanPipeline.render(); pipeline.render(); } else (variant === 'lean' ? pipeline : leanPipeline).render();
        renderer.setRenderTarget(null);
      }
      // the chain into the edge pass's target, and the SMAA pass or the edge pass to the canvas
      if (dissolve?.ready) dissolve.before(renderer); // the picture of the last draw, held at its switch
      panes?.before(renderer);
      if (way?.ready) way.before(renderer, aaTarget);
      nest?.before(renderer);
      ink?.before(renderer);
      renderer.setRenderTarget(to.target);
      drawing.render();
      if (out) { renderer.setRenderTarget(aaTarget); out.pipe.render(); }
      renderer.setRenderTarget(null);
      // the world's target has the picture's size only while a world draws into it (a compile may still run against it)
      const left = drewUnder && !out;
      drewUnder = out !== null;
      if (left) afterCompiles(renderer, () => { if (!drewUnder) worldTarget.setSize(1, 1); });
      if (dissolve?.ready) dissolve.draw(renderer, aaTarget);
      panes?.draw(renderer, aaTarget);
      if (way?.ready) way.draw(renderer, aaTarget);
      nest?.draw(renderer, aaTarget);
      ink?.draw(renderer, aaTarget);
      contrast.draw(aaTarget.width, aaTarget.height);
      const useSmaa = (aaLevel === AA.smaa || edge === 'making') && smaaReady();
      if (useSmaa) {
        smaa.pipeline.render();
        // the edge pass has not drawn yet, and a budget may give SMAA up on any frame from here
        if (edge === null) {
          edge = 'making';
          const made = () => { edge = 'made'; };
          Promise.resolve(compileNow(() => { renderer.setRenderTarget(null); aaPipeline.render(); }, () => !disposed)).then(made, made);
        }
      } else {
        aaPipeline.render();
        edge ??= 'made';
      }
      // the SMAA targets are held at full size only while it draws
      if (smaa.drawn && !useSmaa) smaa.node.setSize(1, 1);
      smaa.drawn = useSmaa;
      if (warmDof) dof.autoUpdate = dofOn;
      hits.warm(false);
      warmDof = false;
      drawn = true;
      if (history) {
        renderer.setRenderTarget(prev);
        copyQuad.render(renderer);
        renderer.setRenderTarget(null);
      }
    },
    /** Whether the previous picture is kept each frame (the datamosh may start on any frame; off
     * when the effect is off). */
    setHistory(on) {
      history = on;
    },
    /** The bloom's share of its resolution (1, or 0.5: its passes drawn at half their size). */
    setPost(share) {
      if (share === bloomShare) return;
      bloomShare = share;
      for (const node of half) node.setResolutionScale(0.5 * share);
      for (const node of quarter) node.setResolutionScale(0.25 * share);
    },
    /** Compile what no frame has drawn yet and an effect draws later: the copy of the scene the stages hold, and the
     * stages' own passes (the promise is theirs); behind them both composites for the target the first picture did not
     * draw them into (with `hooks` false not for the world's: the first hook that comes has them made, `warmWorld`).
     * Each is compiled as its own draw makes it. Called right after the page asked for its late compile of the scene,
     * which has the split backdrop's quad: the backdrop is not split before both have settled. */
    warmLate(hooks = true) {
      lateRuns = true;
      const live = () => !disposed;
      const steps = [
        () => { renderer.setRenderTarget(held[0]); heldQuad.render(renderer); },
        // the copy of the last picture, for a budget that keeps none at the start
        () => { renderer.setRenderTarget(prev); copyQuad.render(renderer); },
      ];
      for (const stage of stages) steps.push(...(stage.warmSteps?.(renderer) ?? []));
      // all in line at once, before what the first seconds ask for (the next world, the next centre)
      const late = Promise.allSettled(steps.map((step) => compileNow(step, live))).then((ends) => {
        lateRuns = false;
        const failed = ends.find((end) => end.status === 'rejected');
        if (failed && !disposed) console.info(`a late compile failed: ${failed.reason}`);
        return ends;
      });
      // (so no change of world has to make one)
      makeAhead(plain);
      if (hooks) makeAhead(under);
      return late;
    },
    /** The backdrop's share of the canvas's resolution (1: one pass draws everything). */
    setBack(share) {
      const next = share < 0.999 && !lateRuns;
      if (next) backShare = share;
      if (next === split) return;
      split = next;
      prime.visible = split;
      scenePass.setLayers(split ? frontLayers : allLayers);
    },
    /** The depth of field: its pass draws only while `on`, focused `focus` world units from the camera. */
    setDof(on, focus = FOCUS_DEFAULT) {
      dofOn = on;
      dof.autoUpdate = on;
      dofFocus.value = focus;
    },
    /** The edge smoothing's level (`AA`: 0 none, 1 the edge pass, 2 SMAA while it can draw, else the edge pass); `canSmaa`: the
     * tier may use the SMAA pass, so it is loaded and compiled now even when the level is under it. */
    setAa(level, canSmaa = false) {
      aaLevel = level;
      edgeOn.value = level > AA.off ? 1 : 0;
      if (canSmaa || level === AA.smaa) startSmaa();
    },
    get aaLevel() { return aaLevel; },
    /** The SMAA pass: `{ started, compiled, ready, drawn, pass }` (drawn: the last render's output was its; `pass`: what the level
     * asks for now, `pending` while SMAA is asked, started and not ready, so the edge pass draws; `fxaa` where SMAA cannot start: that is the
     * pass drawn, and a still waits for nothing). */
    get smaa() {
      const ready = smaa.node ? smaaReady() : false;
      const pass = aaLevel === AA.smaa ? (ready ? 'smaa' : smaa.started ? 'pending' : 'fxaa') : aaLevel === AA.fxaa ? 'fxaa' : 'none';
      return { started: smaa.started, compiled: smaa.compiled, ready, drawn: smaa.drawn, pass };
    },
    /** The bloom's second octave: its passes stop drawing when it is off. */
    setBloom2(on) {
      for (const node of second) node.autoUpdate = on;
    },
    dispose() {
      releaseAhead();
      for (const pipe of [worldOut?.pipe, asItIs?.pipe, pipeline, leanPipeline]) letGo(pipe);
      this.setDissolve(null);
      this.setWindows(null);
      this.setZoom(null);
      this.setInk(null);
      this.setWayOut(null);
      lensPlans.dispose();
      for (const stage of stages) stage.dispose();
      for (const target of held) target.dispose();
      heldMaterial.dispose();
      prev.dispose();
      copyMaterial.dispose();
      for (const node of [bright, b1h, b1, ...second, a1, a2, an, dof]) node.dispose?.();
      disposed = true;
      aaPipeline.dispose?.();
      // the targets a compile in flight draws into (the edge pass's, the SMAA passes', the shafts') and the scene pass's and the
      // backdrop's wait for the compiles queued: WebGPU makes a compile's pipelines after it began, from the formats of these targets
      afterCompiles(renderer, () => {
        smaa.pipeline?.dispose?.();
        smaa.node?.dispose?.();
        aaTarget.dispose();
        contrast.dispose();
        worldTarget.dispose();
        air.target.dispose();
        scenePass.dispose?.();
        backTarget.depthTexture.dispose();
        backTarget.dispose();
      });
      scene.remove(prime);
      prime.geometry.dispose();
      primeMaterial.dispose();
    },
  };
}
