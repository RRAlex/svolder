/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The frame budget: smooth first, the least perceptible loss. The scene aims at 60 a second where
// the display and the GPU allow it (a desktop), else at 30 paced evenly (a phone, or a screen
// that cannot do 60); it never aims lower, it gives picture up instead. The ladder is a hierarchy
// of small steps, the live VJ's first (the motion image drift at half size, then off, then the heavy frame
// moments off, then the abstract worlds' own effects off: a rung given up applies at the next start, never mid-effect; a phone starts at the half
// drift), the backdrop next and the central sphere and the effects last: the backdrop's
// detail in two rounds (the sky's, the water's, the land's detail normals and rings, the trees'
// density, then the backdrop's share of the resolution: the sky, the land, the river and the trees
// drawn smaller and laid under the rest), then the particles, then the post chain's cost (its bloom
// drawn smaller), then the effects (the bloom's second octave, a phone's grit layers, the end of the chain's edge smoothing), then the hero's
// particles, and only then the whole frame's resolution (to what the reference build's budget
// reached), the one step that softens the sphere. No step of a desktop's takes an effect away: a slow card shows the same scenes,
// lenses and moments, smaller. While the target is 60 only the backdrop's steps
// are spent chasing it; when the last of them has not held 60, the target becomes 30 and the
// budget goes back to the least step that holds 30 (the costs it read on the way down name it).
// The draws a second are the verdict as much as the times are (the GPU time leaves out the
// compositor), and a hitch is not one: giving 60 up or taking the effects waits for the slowness to last.
// Draws that come late while the frame's own cost does not explain it are the rate's to judge (others have
// the card or the processors; or the browser tells no GPU time): the rate goes down by stops big enough to be
// seen in it (the end of the quiet steps, all but the frame's own size, two steps of that size), keeps a stop
// that raised the draws and goes back up from one that did not, so nothing is given up for nothing; where
// nothing raised them it rests, longer each time. Once the draws hold their floor, what was taken so comes
// back on trial, a stop or a few steps at a time, then 60 is tried: a load that ends gives the picture back
// in seconds, and one that comes and goes makes each way back wait longer. A step the frame's own cost gave
// up comes back after a calm spell and is on trial; one that is too much is undone and the way up shuts for a
// while (longer each time); it is not tried again for five minutes. A live VJ's rung costs nothing while its
// feature rests, so a step back up into one counts only the draws in which that feature drew (`drew`: a drift
// held, a heavy moment or a frame warp, a world's own effects, the lenses at once): with none the trial
// waits, the way up stays shut, and a kept tier names the step below it. 30 is never for good: 60 is tried
// again, on trial at the end of the backdrop's steps (or where it stands, when the GPU's own time says that
// is cheap at 60 too; or where 60 has held before, and then within a minute), whenever its wait is over (a
// few minutes, seeded jitter, for as long as the page holds 30), the draws hold 30 and the picture has been
// calm for a spell, and a failed trial goes back to 30 at once; once it holds, what was given up for it comes
// back as after a load. A GPU that is clearly idle climbs back on a shorter calm spell. At 30,
// while the GPU's own time says that it is not what is slow, the steps end with the backdrop's. The
// draws-a-second floors follow the display's own rate (what the offered frames measure): a 50 Hz
// screen paces the 30 cap as 25 and is not slow for it. A saved tier is keyed by the tier, the GPU
// and the size class (a step number means one thing on one ladder), and a resize maps the levels by
// their meaning. A phone's backdrop share stops at 0.6 and its frame's last resort is 0.75.
// Pure and time-based: the draw time, the GPU time (where the browser gives one) and the clock
// (seconds) are handed in, so the same draws give the same steps at 30, 60 or 144 a second;
// `forceDrawMs(ms)` hands in a fixed draw time for the checks. The `Detail` pref: 'auto' is all of
// the above, 'high' keeps the top at whatever draws a second the card gives from 30 up, and under 30 steps down
// as 'auto' does at 30 (60 is never tried for); 'low' pins the whole ladder (30).
//
//   createBudget({ coarse, start, detail, device, seed })   `seed` (the retry of 60's jitter),
//                                     `size(w, h, density)`, `device(id)` (the GPU,
//                                     once known), `allowSmaa(on)` (false on a tier with no SMAA), `offer(frameMs)` (a frame the display offered),
//                                     `sample({ ms, gpuMs, seconds, full, drew })` (true when the
//                                     render scale changed; `drew` `{ drift, vjfx, wfx, lenses }`: what
//                                     of the VJ's rungs the draw drew, null: every rung), `probe()`,
//                                     `pause()`, `forceDrawMs(ms)`,
//                                     `setDetail(detail)`, `hold(step, fps)` (the checks and the
//                                     measure: a step held); reads the levels (`sky`, `water`,
//                                     `det`, `rings`, `flora`, `back`, `q`, `post`, `bloom2`,
//                                     `grit`, `fxaa`, `smaa`, `hero`, `scale`, `drift`, `vjfx`, `wfx`, `lenses`), `capped`, `target`, `step`,
//                                     `steps`, `tier`, `held`, `levels`
//   baseScale(w, h, density)          the backing pixels per CSS pixel before any step
//   paceUnder({ asked, capped })      the least ms between draws once the cap is counted
//   ladderOf(base, coarse, megapixels)  the steps for a base scale and the frame's megapixels there: `[{ what, value }]`
//   GROUPS, groupOf(what), groupOfStep(step)   the ladder's groups in order, a `what`'s, a step's
//   tierKey(device, base, cuts)       the key a saved tier carries
//   rateFloors(hz)                    the draws a second under which 60 and 30 are not held on a display

import { mulberry } from './rng.js';

/** The `Detail` pref's values: the budget (auto), the top tier held, the lowest tier held. */
export const DETAILS = ['auto', 'high', 'low'];

/** The seed of the retry of 60's jitter when none is handed in. */
const JITTER_SEED = 0x60f0;

/** The budget's numbers. */
export const BUDGET = Object.freeze({
  /** The most backing pixels per CSS pixel, and the most backing megapixels. */
  density: 1.75,
  megapixels: 3.7,
  /** The backdrop's detail in two rounds (each a value per part: the sky's, the water's, the land's
   * detail normals, the land's rings, the trees' density), and the backdrop's share of the
   * resolution after each round, down to its floor (a phone's is higher). */
  rounds: Object.freeze([
    Object.freeze({
      sky: 0.5, water: 0.5, det: 0.5, rings: 0.75, flora: 0.7,
      back: Object.freeze([0.9, 0.82, 0.75]),
    }),
    Object.freeze({
      sky: 0, water: 0, det: 0, rings: 0.55, flora: 0.5,
      back: Object.freeze([0.67, 0.6, 0.55, 0.5]),
    }),
  ]),
  /** The least of the sky's detail on a desktop: the clouds at their fewest octaves, and what stands in the sky stays (an aurora, a
   * nebula, a second sun; a phone's 0 drops them). */
  skyLeast: 0.25,
  /** The least of the river's detail on a desktop: its finer ripples gone, the music's light on it stays (a phone's 0 drops that too). */
  waterLeast: 0.25,
  /** The land's last ring step, after the second round's backdrop share (the least density the
   * land keeps). */
  ringsLast: 0.4,
  phoneBackFloor: 0.6,
  /** The least backing pixels per CSS pixel the backdrop is drawn at (the reference build's floor):
   * the frame's last resort raises the backdrop's share to keep it. */
  backLeast: 0.3,
  /** The particles' shares, the post chain's bloom share, the hero's particle shares. */
  q: Object.freeze([0.7, 0.5, 0.3]),
  post: Object.freeze([0.5]),
  hero: Object.freeze([0.6, 0.35]),
  /** The whole frame's resolution, the last resort: down from the base by `scaleStep` to the
   * reference build's 0.3 (a phone: 0.75 only). */
  scaleStep: 0.82,
  scaleLast: 0.3,
  phoneScaleLast: Object.freeze([0.75]),
  /** A large frame gives its size up before its details, by `scaleStep` down to no fewer megapixels than these: there the size is what costs
   * (at 2560x1440 all the details together save less than two of these steps), and the details stay. */
  cutLeast: 1.6,
  /** The GPU (or CPU) ms a frame may cost to hold 60 and to hold 30; a frame under `calm` of its
   * limit is comfortable. */
  limit60Ms: 15,
  limit30Ms: 27,
  calm: 0.6,
  /** A cost over this many times its limit takes two steps down at once. */
  farOver: 2,
  /** The share of the draws a second the display can give (at 60, or at the cap's pace) under
   * which the rate alone says the target is not held. */
  floorShare: 0.92,
  /** How long the draws are read before a verdict, seconds (a probe reads half of it), and the
   * least time between two verdicts. */
  windowS: 1,
  evalS: 0.03,
  /** A chase of the rate goes down from stop to stop (`stopsOf`), each big enough to be seen in the draws a second, and keeps a
   * stop when it raised them by this factor (`chaseGain` for the quiet steps together, `chaseGainLook` for each stop past
   * them): from the full picture to the end of the quiet steps, to all but the frame's own size, then by two steps of that size. */
  chaseGain: 1.1,
  chaseGainLook: 1.2,
  /** Two rates this near to each other are the same: what lies between them helped nothing. */
  chaseSame: 1.05,
  /** How long after a move its draws are still the ones asked for before it, seconds, and what a rate is read from at least: so
   * many draws, or so many seconds of them. */
  chaseSettleS: 0.4,
  chaseDraws: 16,
  chaseReadS: 2.5,
  /** How long no chase of 60 begins after one that gave nothing, seconds: 60 is given up at once then. After a chase from 60 that
   * gave everything back, the whole way down for 60 is not walked again for as long either: 60 is only on trial. */
  vain60S: 600,
  /** The rate rule decides, not the cost's, when the draws come further apart than this many times their own cost and one of the
   * display's frames explain (others have the card); once a chase is on, further than their cost and that frame. */
  chaseApart: 1.25,
  /** The GPU's time at one step moved by this share of itself: another place is drawn. */
  otherPlace: 0.3,
  /** What a chase took comes back once the draws have held their floor for `backS`, a stop at a time, each on trial for
   * `backTrialS`. A stop that was too much is halved while more than `backFine` steps are left between; then a step is tried,
   * and the wait before the next doubles to `backMaxS`; each that holds is followed at once by twice as many, `backMost` at
   * most. A load that comes again within `againS` of what came back (it comes and goes) doubles the wait to `againMaxS`, and a
   * trial then lasts an eighth of it, so that the load is met by the first of them. Over `nearShare` of the floor it takes
   * `backFine` steps, not a stop. */
  backS: 4,
  backMaxS: 32,
  backTrialS: 2.5,
  backFine: 5,
  backMost: 8,
  nearShare: 0.9,
  againS: 60,
  againMaxS: 240,
  /** What came back held its rate and then lost a quarter of it (`restShare`): the load is back, whatever the step. Nothing
   * comes back for `cameBackS` then, four times as long at each such time within `againS` of the one before, up to
   * `againMaxS`: a load that comes and goes finds the picture mostly where it left it. */
  cameBackS: 8,
  /** The rate where the rule rests, or where what was taken did not reach the floor, is read again every `easeS` seconds: a rise by
   * `chaseGainLook` (the load is less) tries a stop back though the floor is not held, for as long as the draws come nearly as often
   * without it; a fall under `restShare` of it (a load came) ends the rest. */
  easeS: 4,
  restShare: 0.75,
  /** A step back up on the GPU's time must keep the draws a second it had, but for so many. */
  paceSlack: 4,
  /** How long the draws a second must stay at or over the floor before the way back to 60 is tried, seconds. */
  chaseKeepS: 3,
  /** How long a rate must stay low before it counts, seconds. */
  lowForS: 1,
  /** How long comfortable it stays before a step back up, seconds; and, while the GPU's own time is
   * under `idle` of the limit and the draws hold their floor (the GPU is clearly idle), the shorter
   * spell that is enough. */
  upAfterS: 12,
  upIdleS: 2,
  idle: 0.4,
  /** How long a step that was given up is not tried again, seconds, and how long a cost read at a
   * step is evidence of what it costs now. */
  retryStepS: 300,
  costKeepS: 120,
  /** The most the rate rule stays off after a chase of 30 raised nothing, seconds: `retryStepS` the
   * first time, doubling each time the next chase finds nothing again (a page the display or the CPU
   * starves below 30 does not shed the quiet steps every five minutes for nothing); the rate held for
   * `held60S` starts it again. What is kept for a rate that stays under its floor is weighed against the step the chase began at
   * as often. */
  rateOffMaxS: 1200,
  /** How long it stays off the first time, seconds: the others' share of the card wanders, so one chase that raised nothing is looked
   * at again (not one of the frame's own size, which is seen), and only the next that finds the same is worth `retryStepS`. */
  lookAgainS: 15,
  /** How long a step back up is on trial, seconds, how long the way up then shuts, and the most
   * that doubles to. */
  trialS: 5,
  heldS: 60,
  heldMaxS: 480,
  /** How long a rate (or a time) must stay over before a step of the effects or the hero (the
   * bloom's second octave, the grit, the hero's particles, the frame's resolution) or 60 itself is
   * given up, seconds: one hitch (a seek's tile fill) is not the screen's limit. */
  lowBottomS: 6,
  lowLookS: 4,
  /** How long 60 stays given up after the quiet steps did not hold it (or a trial of it failed),
   * seconds, doubling each time to the most, each wait moved by up to `retry60Jitter` of itself
   * (seeded): 60 is tried again every 3 to 5 minutes for as long as the page holds 30, on trial, so
   * a load that ends gives 60 back without a reload. Where 60 has held before, with no less picture than now, it is tried after
   * `backS`, doubling to `againS`. */
  retry60S: 60,
  retry60MaxS: 240,
  retry60Jitter: 0.25,
  /** A bottom that read over this many times the 60 limit, lately (seconds), is not tried again:
   * the trial would be a blip for nothing. */
  retryOverX: 2,
  retryCostS: 600,
  /** How long 60 must hold for the next give-up to wait the first time again, seconds. */
  held60S: 30,
  /** The cap's draws a second (the 30 target's pace). */
  capFps: 30,
  /** How long a probe reads fast, seconds. */
  probeS: 2,
  /** The kept tier's format version, and the most steps it may name. */
  version: 12,
  maxStep: 44,
});

/** The slack a comparison of two clock readings gets: a clock that is a sum of steps is not
 * exact. */
const EPS = 1e-9;
/** The most draws (and offered frames) a window keeps: a second at 240 Hz fits. */
const CAP = 512;
/** The refresh rates under 60 a display may have (the rest is read as 60 or more). */
const SLOW_DISPLAYS = Object.freeze([24, 25, 48, 50]);

/** The least ms between draws: `asked`, held to the cap's pace while `capped`. */
export function paceUnder({ asked, capped }) {
  return capped ? Math.max(asked, 1000 / BUDGET.capFps) : asked;
}

/** The backing pixels per CSS pixel of a canvas `width` by `height` CSS px on a screen of density
 * `density`, before any step: at most `BUDGET.density` and `BUDGET.megapixels`. */
export function baseScale(width, height, density) {
  const area = Math.max(1, width * height);
  return Math.min(BUDGET.density, density, Math.sqrt((BUDGET.megapixels * 1e6) / area));
}

/** The draws a second the 30 cap gives on a display of `hz`: the loop keeps a frame once half a
 * frame's time before the cap's, so 60 gives 30, 50 gives 25 and 144 gives about 29. Where it
 * could fall either way (75, 165) the slower is taken. */
function capRate(hz) {
  const per = 1000 / hz;
  const x = 1000 / BUDGET.capFps / per - 0.5;
  let m = Math.max(1, Math.ceil(x - 1e-6));
  if (x > 0.5 && Math.abs(x - Math.round(x)) < 0.15) m += 1;
  return hz / m;
}

/** The draws a second under which 60 and 30 are not held on a display of `hz`. */
export function rateFloors(hz) {
  return {
    f60: BUDGET.floorShare * Math.min(hz, 60),
    f30: BUDGET.floorShare * capRate(hz),
  };
}

/** The key a saved tier carries: the tier and GPU (`device`) and the size class (the base scale in
 * 0.05 steps, and how many size steps a large frame's ladder begins with), the things a step number depends on. */
export function tierKey(device, base, cuts = 0) {
  return `${device ?? ''}|${Math.round(base * 20)}${cuts ? `+${cuts}` : ''}`;
}

/** The live VJ's rung on a desktop: the drift's image at half size. No step of a desktop's ladder switches an effect off: which transitions,
 * moments, lenses and scene effects can come is the same on every card, and what a slow one gives up is size and detail. */
const DESK_LADDER = Object.freeze([Object.freeze({ what: 'drift', value: 0.5 })]);
/** A phone's, all shed from its start: the drift at half size, off, the heavy frame moments off, the abstract worlds' own effects off. */
const VJ_LADDER = Object.freeze([
  Object.freeze({ what: 'drift', value: 0.5 }), Object.freeze({ what: 'drift', value: 0 }), Object.freeze({ what: 'vjfx', value: 0 }),
  Object.freeze({ what: 'wfx', value: 0 }),
]);
/** The lenses at once (3, 2, 1) the post chain's slots draw, after the VJ's other rungs; a phone's too. */
const LENS_LADDER = Object.freeze([Object.freeze({ what: 'lenses', value: 2 }), Object.freeze({ what: 'lenses', value: 1 })]);
/** The SMAA pass, the first rung of all (shed first: it is the one that costs most): on and off, grouped with the VJ's rungs
 * (it comes first and is no part of the chase's backdrop steps). */
const SMAA_LADDER = Object.freeze([Object.freeze({ what: 'smaa', value: 0 })]);
const VJ_RUNGS = SMAA_LADDER.length + VJ_LADDER.length + LENS_LADDER.length;

/** The ladder's groups, in the order they are given up: the live VJ's (the motion image drift's size,
 * then the heavy frame moments), the backdrop, the particles, the post chain's cost, the effects, the
 * hero (its particles, then the frame's resolution). */
export const GROUPS = Object.freeze(['vj', 'backdrop', 'particles', 'post', 'effects', 'hero']);

const GROUP_OF = Object.freeze({
  lenses: 'vj', smaa: 'vj',
  drift: 'vj', vjfx: 'vj', wfx: 'vj', sky: 'backdrop', water: 'backdrop', det: 'backdrop', rings: 'backdrop', flora: 'backdrop',
  back: 'backdrop', q: 'particles', post: 'post', bloom2: 'effects', grit: 'effects', fxaa: 'effects', hero: 'hero',
  scale: 'hero',
});

/** The group of a step's `what`. */
export const groupOf = (what) => GROUP_OF[what];

/** The group of a step: its own (the frame's density above 1.0 CSS px is the backdrop's), else its
 * `what`'s. */
export const groupOfStep = (step) => step?.group ?? groupOf(step?.what);

/** The steps of the ladder for a base scale `base`, in order: `{ what, value }`, `what` one of
 * `drift` (the motion image drift's size), `vjfx` (the heavy frame moments), `wfx` (the abstract worlds' own effects), `sky`, `water`, `det`, `rings`, `flora`, `back` (the backdrop's share of the resolution), `q`
 * (the particles), `post` (the bloom's share), `bloom2`, `grit` (a phone's: the lenses, the glitches, the marks), `fxaa` (the chain's edge smoothing), `hero` (the hero's particles),
 * `scale` (the whole frame's backing pixels per CSS pixel). The backdrop's two rounds come first (each the
 * sky, the water, the land, the trees, then the backdrop's share), then the particles, the post
 * chain's cost, the effects, the hero's particles, and the frame's resolution last of all. A phone
 * (`coarse`) keeps a backdrop share of 0.6 at least and has 0.75 for its frame's last resort. A large frame (`megapixels` at
 * the base scale) gives some of its size up before any detail of the backdrop: those steps carry `cut`, their number. They come after
 * the live VJ's, whose way back up waits until their features draw: a hitch does not leave the picture soft for so long. */
export function ladderOf(base, coarse = false, megapixels = 0) {
  // the live VJ first: the drift at half size, the drift off, the heavy frame moments off
  const cuts = [];
  let full = base;
  for (let left = megapixels * BUDGET.scaleStep ** 2; !coarse && left >= BUDGET.cutLeast; left *= BUDGET.scaleStep ** 2) {
    full *= BUDGET.scaleStep;
    cuts.push({ what: 'scale', value: full, group: 'backdrop', cut: cuts.length + 1 });
  }
  const out = [...SMAA_LADDER, ...(coarse ? [...VJ_LADDER, ...LENS_LADDER] : DESK_LADDER), ...cuts].map((step) => ({ ...step }));
  // a phone starts with the edge smoothing shed (its rung comes with the head's, before the backdrop's)
  if (coarse) out.push({ what: 'fxaa', value: 0, group: 'vj' });
  const backFloor = coarse ? BUDGET.phoneBackFloor : 0;
  // a frame denser than 1.0 CSS px (a hi-DPI screen) gives the density above 1.0 up with the
  // backdrop's first round (hardly seen on such a screen), by `scaleStep` to 1.0
  const dense = [];
  for (let scale = full; !coarse && scale > 1 + EPS;) {
    scale = Math.max(1, scale * BUDGET.scaleStep);
    if (scale < 1.05) scale = 1;
    dense.push({ what: 'scale', value: scale, group: 'backdrop' });
  }
  const least = coarse ? {} : { sky: BUDGET.skyLeast, water: BUDGET.waterLeast };
  BUDGET.rounds.forEach((round, i) => {
    for (const what of ['sky', 'water', 'det', 'rings', 'flora']) out.push({ what, value: Math.max(round[what], least[what] ?? 0) });
    if (i === 0) out.push(...dense);
    for (const value of round.back) if (value >= backFloor - EPS) out.push({ what: 'back', value });
  });
  out.push({ what: 'rings', value: BUDGET.ringsLast });
  if (coarse && !out.some((s) => s.what === 'back' && Math.abs(s.value - backFloor) < EPS)) {
    out.push({ what: 'back', value: backFloor });
  }
  for (const value of BUDGET.q) out.push({ what: 'q', value });
  for (const value of BUDGET.post) out.push({ what: 'post', value });
  out.push({ what: 'bloom2', value: 0 }, { what: coarse ? 'grit' : 'fxaa', value: 0 });
  for (const value of BUDGET.hero) out.push({ what: 'hero', value });
  if (coarse) {
    for (const value of BUDGET.phoneScaleLast) out.push({ what: 'scale', value });
  } else {
    // down by `scaleStep` to the last resort, which ends it (a step that would land within 5 % of
    // it is the last resort itself)
    let scale = Math.min(full, 1);
    while (scale > BUDGET.scaleLast + EPS) {
      scale *= BUDGET.scaleStep;
      if (scale < BUDGET.scaleLast * 1.05) scale = BUDGET.scaleLast;
      out.push({ what: 'scale', value: scale });
    }
  }
  return out;
}

/** Where a chase of the rate stops on ladder `lad` to read what the steps gave (step counts): the end of the backdrop's first round,
 * of the quiet steps, all but the frame's own size, then every second step of that size, and the end. */
export function stopsOf(lad) {
  const quiet = lad.findIndex((s) => groupOfStep(s) !== 'backdrop' && groupOfStep(s) !== 'vj');
  const frame = lad.findIndex((s) => s.what === 'scale' && groupOfStep(s) === 'hero');
  const out = [lad.findLastIndex((s) => s.what === 'sky'), quiet, frame];
  for (let i = frame + 2; frame > 0 && i < lad.length; i += 2) out.push(i);
  return [...new Set([...out.filter((i) => i > 0), lad.length])].sort((a, b) => a - b);
}

/** The levels at the top of the ladder for a base scale `base`. */
const topLevels = (base) => ({
  sky: 1, water: 1, det: 1, rings: 1, flora: 1, back: 1, q: 1, post: 1, bloom2: true, grit: true, fxaa: true, smaa: true,
  hero: 1, scale: base, drift: 1, vjfx: true, wfx: true, lenses: 3,
});

/** The steps that are a switch (their level is on or off). */
const OFF_ONLY = new Set(['bloom2', 'grit', 'fxaa', 'smaa', 'vjfx', 'wfx']);

/** Fold step `s` into the levels `lv`. */
function apply(lv, s) {
  if (OFF_ONLY.has(s.what)) lv[s.what] = false;
  else lv[s.what] = Math.min(lv[s.what], s.value);
}

/** Whether the levels `lv` have given step `s` up already. */
function taken(lv, s) {
  if (OFF_ONLY.has(s.what)) return !lv[s.what];
  return lv[s.what] <= s.value + EPS;
}

/** Whether the draw drew the feature of the VJ's step `s` (`drew` from the caller; null: every feature): a drift
 * held, a heavy moment or a frame warp, the world's own effects, more lenses at once than the step leaves. */
function drewRung(s, drew) {
  if (!drew) return true;
  if (s.what === 'lenses') return (drew.lenses ?? 0) > s.value;
  if (s.what === 'smaa' || s.what === 'fxaa') return true; // a pass that draws whenever it is on
  return drew[s.what] === true;
}

/** The step count of ladder `lad` that leaves what the levels `lvl` leave: every step from the top that they have given up already
 * (a size step before one of those is given up with it: `lvl.cuts` says how many of a large frame's were), or, when the frame's
 * resolution was given up as the last resort (`lvl.last`), the nearest of those steps. */
function stepOfLevel(lad, lvl) {
  if (lvl.last) {
    let best = -1;
    lad.forEach((s, i) => {
      if (s.what === 'scale' && groupOfStep(s) === 'hero'
        && (best < 0 || Math.abs(s.value - lvl.scale) < Math.abs(lad[best].value - lvl.scale))) {
        best = i;
      }
    });
    if (best >= 0) return best + 1;
  }
  let n = 0;
  for (let i = 0; i < lad.length && (lad[i].what !== 'scale' || groupOfStep(lad[i]) !== 'hero'); i++) {
    const s = lad[i];
    const size = s.what === 'scale';
    if (size ? (s.cut ? lvl.cuts >= s.cut : lvl.scale <= s.value + EPS) : taken(lvl, s)) n = i + 1;
    else if (!size) break;
  }
  return n;
}

/**
 * The step-down for a scene. `coarse` (a finger for a pointer: a phone) aims at 30 and starts one
 * backdrop step down with the live VJ's rungs shed; `start` (`{ v, key, step, fps }`, the kept tier) is where a viewer's next visit
 * begins when its key is the one of this tier, GPU (`device`: an id, or null until `device(id)`
 * says it) and size class; otherwise the visit starts at the top with a probe. `detail` 'high' starts
 * at the top whatever was kept and gives up only what 30 a second needs; 'low' pins the whole ladder:
 * the start and the draw times then change nothing.
 */
export function createBudget({
  coarse = false, start = null, detail = 'auto', device = '', seed = JITTER_SEED,
} = {}) {
  const jitter = mulberry(seed);
  let base = coarse ? 1 : BUDGET.density;
  let dev = device;
  let sized = false;
  let pending = start?.v === BUDGET.version && typeof start.key === 'string'
    && Number.isInteger(start.step) && start.step >= 0 && start.step <= BUDGET.maxStep ? start : null;
  // a phone starts one backdrop step down, with the live VJ's rungs all shed (the SMAA's among them) and the edge smoothing
  // shed (its rung is the one after the lenses')
  let n = coarse ? VJ_RUNGS + 2 : 0;
  // whether the SMAA pass can run (a WebGPU tier, not a phone): where it cannot, its rung is shed from the start and never tried
  let smaaOk = !coarse;
  const floorStep = () => (smaaOk ? 0 : 1);
  let target = coarse ? 30 : 60;
  let forced = null;
  let mode = DETAILS.includes(detail) ? detail : 'auto';
  // the draws of the last window: when, CPU ms, GPU ms (NaN: none), a ring each
  const winAt = new Float64Array(CAP);
  const winCpu = new Float64Array(CAP);
  const winGpu = new Float64Array(CAP);
  let winHead = 0;
  let winLen = 0;
  // the clock of the draws of the last second (the rate), and the frames the display offered
  const stampAt = new Float64Array(CAP);
  let stampHead = 0;
  let stampLen = 0;
  const offered = new Float64Array(128);
  let offeredHead = 0;
  let offeredLen = 0;
  const scratch = new Float64Array(CAP);
  let hz = 60;
  let hzAt = null;
  let evalAt = null;
  let freshAt = null;
  let calmSince = null;
  /** Since when the draw's own script is over the limit past the quiet steps, beside a GPU that holds. */
  let slowDrawFrom = null;
  let lowSince = null;
  let overSince = null;
  /** Since when the draws come too late at 30 beside a GPU and a processor that have time to spare, past the quiet steps. */
  let vainSince = null;
  /** Since when High, whole and not held to 30, comes at under 30. */
  let tooSlowSince = null;
  /** Since when the draws a second have held their floor (or were not read), the clock; null while
   * they are under it. */
  let rateOkSince = null;
  let blockedUntil = -Infinity;
  let blockFor = BUDGET.heldS;
  let giveUp60Until = -Infinity;
  let giveUpFor = BUDGET.retry60S;
  let rateOffUntil = -Infinity;
  let rateOffFor = BUDGET.retryStepS;
  /** Whether a chase has raised nothing already, since the rate last held or fell. */
  let vainOnce = false;
  /** The draws a second when the rule began its rest. */
  let restRate = 0;
  /** The least rate read since `leastFrom`. */
  let leastRate = Infinity;
  let leastFrom = -Infinity;
  /** When a stop was last tried back because the load was less, and how long the next such try waits. */
  let easedAt = -Infinity;
  let easeWait = BUDGET.backS;
  /** A step up on trial, or the retry of 60: `{ from, fps, until, rung, drawn, at }`; `rung` is the VJ's step it
   * gives back (null for another), `drawn` the seconds of draws in which its feature drew, `at` the last draw's
   * clock. */
  let trial = null;
  /** The chase of the rate, while it has steps out: `{ from, fps, at, kept, rate, rates, deep, bad, wait, stride, eased }`: the step, the
   * target and the time it began at; the last stop that is known to have helped and the draws a second there; those read at each step; the step
   * the load was met at (`deep`, 0: none yet), the one known to be too much on the way back (`bad`, null: none), how long the floor
   * must be held before the next, and how many steps that takes (0: as `giveBack` finds). */
  let chase = null;
  let stops = [];
  /** The first wait of the next chase's way back, and when the last one ended. */
  let backWait = BUDGET.backS;
  let backAt = -Infinity;
  /** The floor of 30 on this display, draws a second. */
  let floor30 = rateFloors(60).f30;
  /** Until when nothing comes back because the load does, how long the next time, and when it last did. */
  let holdUntil = -Infinity;
  let cameFor = BUDGET.cameBackS;
  let cameAt = -Infinity;
  /** When something last came back and held. */
  let heldAt = -Infinity;
  /** Until when the frame's own size is not given up for the rate: it gave nothing. */
  let sizeUntil = -Infinity;
  /** Until when 60 is given up without a chase. */
  let vainUntil = -Infinity;
  /** Until when 60, tried where a chase from it has given all back, is only a trial there, not the whole way down the quiet steps. */
  let walkedUntil = -Infinity;
  /** The step 60 last held its floor at for `upAfterS` (null: none): 60 is tried again there too, and that does not wait for `giveUp60Until`. */
  let home = null;
  /** The draws since the last move settled, or since the rate fell: from when, and how many. */
  let paceFrom = null;
  let paceN = 0;
  let probing = start !== null;
  let probeEnd = null;
  /** When each step was last given up (the clock), so a step up is not tried again soon. */
  let failedAt = [];
  /** The ms a frame cost at each step the budget has stood on, and when it was read. */
  let costs = [];
  let costAt = [];
  /** The GPU's own ms at each step, where it tells them, and when. */
  let ownGpu = [];
  let ownGpuAt = [];
  /** The frame's megapixels at the base scale, once its size is known, and how many size steps a ladder for so many begins with. */
  let area = 0;
  const cutsOf = (mp) => ladderOf(base, coarse, mp).filter((s) => s.cut).length;
  const key = () => tierKey(dev, base, ladder.filter((s) => s.cut).length);
  let ladder = ladderOf(base, coarse);
  stops = stopsOf(ladder);
  let lv = null;
  /** The GPU's own time as last read, and when: a page of a few draws a second has seconds without a reading. */
  let gpuLast = null;
  let gpuLastAt = -Infinity;
  /** One GPU reading alone over the limit decides nothing, the next one does: a reading is `sure` when the one before it, or
   * another in the window, was over the limit too. The last reading and when it came, and the last draws with one over the
   * limit and with a sure one. */
  let reading = null;
  let readingAt = null;
  let sure = false;
  let overAt = -Infinity;
  let sureAt = -Infinity;

  const total = () => ladder.length;
  /** Whether the next step down takes the effects or the hero (the steps that wait for a lasting
   * slowness). */
  const lookNext = () => {
    const group = groupOfStep(ladder[n]);
    return group === 'effects' || group === 'hero';
  };
  /** The steps spent chasing 60: the live VJ's and the backdrop's. */
  const quiet = () => {
    const at = ladder.findIndex((s) => groupOfStep(s) !== 'backdrop' && groupOfStep(s) !== 'vj');
    return at < 0 ? ladder.length : at;
  };

  /** What the first `n` steps give up, by themselves. */
  function given() {
    const out = topLevels(base);
    const upto = Math.min(n, total());
    for (let i = 0; i < upto; i++) apply(out, ladder[i]);
    if (!smaaOk) out.smaa = false;
    return out;
  }

  /** What the first `n` steps leave (kept until the step changes). */
  function level() {
    if (lv) return lv;
    lv = given();
    // the backdrop never draws under `backLeast` px per CSS px: as the frame's last resort goes
    // under 1.0, the backdrop's share of it rises back
    if (lv.scale < 1 - EPS) lv.back = Math.max(lv.back, Math.min(1, BUDGET.backLeast / lv.scale));
    return lv;
  }

  /** A pinned level's step: the top is 0 at 60, the lowest is the last at 30. */
  function pin() {
    if (mode === 'high') {
      n = floorStep();
      target = 60;
    } else if (mode === 'low') {
      n = total();
      target = 30;
    }
    lv = null;
  }
  pin();

  /** The kept tier applies once the size class and the GPU are both known. */
  function tryStart() {
    if (!pending || !sized || dev === null) return;
    const kept = pending;
    pending = null;
    if (kept.key !== key()) return;
    n = Math.max(floorStep(), Math.min(kept.step, total()));
    target = coarse || kept.fps === 30 ? 30 : 60;
    pin();
  }

  const popWindow = () => {
    winHead = (winHead + 1) % CAP;
    winLen--;
  };
  const popStamp = () => {
    stampHead = (stampHead + 1) % CAP;
    stampLen--;
  };

  /** The middle of `len` values of ring `from` (NaN is no value): one hitch (a shader compiling,
   * a seek's fill) is not a slow second. Null when none. */
  function middleOf(from, head, len) {
    let count = 0;
    for (let i = 0; i < len; i++) {
      const v = from[(head + i) % from.length];
      if (v === v) {
        let j = count++;
        while (j > 0 && scratch[j - 1] > v) {
          scratch[j] = scratch[j - 1];
          j--;
        }
        scratch[j] = v;
      }
    }
    return count ? scratch[count >> 1] : null;
  }

  /** The display's refresh rate, from the frames it offered (once a second): 24, 25, 48 or 50
   * where they come steadily at that rate, 60 or more otherwise. */
  function displayHz(seconds) {
    if (hzAt !== null && seconds - hzAt < 1) return hz;
    hzAt = seconds;
    hz = 60;
    if (offeredLen < 24) return hz;
    const med = middleOf(offered, offeredHead, offeredLen);
    let steady = 0;
    for (let i = 0; i < offeredLen; i++) {
      if (Math.abs(offered[(offeredHead + i) % offered.length] - med) <= 0.1 * med) steady++;
    }
    if (steady < 0.7 * offeredLen) return hz;
    const rate = 1000 / med;
    if (rate > 62) hz = Math.round(rate);
    for (let i = 0; i < SLOW_DISPLAYS.length; i++) {
      if (Math.abs(rate - SLOW_DISPLAYS[i]) <= 0.04 * SLOW_DISPLAYS[i]) hz = SLOW_DISPLAYS[i];
    }
    return hz;
  }

  /** (High asks for 30 at the least, however many more it shows.) */
  const limit = () => (target === 60 && mode !== 'high' ? BUDGET.limit60Ms : BUDGET.limit30Ms);

  /** How long a verdict to give up 60 or the look must last: none for another step. */
  function holdFor() {
    if (target === 60 && n >= quiet()) return trial && trial.fps === 30 ? BUDGET.lowForS : BUDGET.lowBottomS;
    return lookNext() ? BUDGET.lowLookS : BUDGET.lowForS;
  }

  /** How long a low rate must last: as `holdFor`, but no longer once it is under 30's floor at the end of the quiet steps, or once the
   * chase has seen it last. */
  function lateFor(f30) {
    if (chase !== null && !trial && (stampLen < f30 || target === 30)) return BUDGET.lowForS;
    return holdFor();
  }

  function reset(seconds) {
    winHead = 0;
    winLen = 0;
    stampHead = 0;
    stampLen = 0;
    evalAt = null;
    calmSince = null;
    lowSince = null;
    overSince = null;
    vainSince = null;
    tooSlowSince = null;
    rateOkSince = null;
    paceFrom = null;
    freshAt = seconds;
  }

  /** Move to step `to` and/or target `fps`; whether the render scale changed. */
  function move(seconds, to, fps = target) {
    const was = api.scale;
    reset(seconds);
    if (probing) probeEnd = seconds + BUDGET.probeS;
    n = Math.max(floorStep(), Math.min(total(), to));
    target = fps;
    lv = null;
    return api.scale !== was;
  }

  /** The least step whose cost, read lately, holds 30 with room, or `from` when none was. */
  function stepFor30(from, seconds) {
    const at = costs.findIndex((c, i) => i <= from && c !== null && c !== undefined
      && seconds - costAt[i] <= BUDGET.costKeepS && c <= 0.8 * BUDGET.limit30Ms);
    return at < 0 ? from : at;
  }

  /** 60 is given up: the target is 30 from the least step that holds it, and 60 is tried again
   * after a while (longer each time). */
  function giveUp60(seconds, to = stepFor30(n, seconds)) {
    comesAgain(seconds);
    giveUp60Until = seconds + giveUpFor * (1 + BUDGET.retry60Jitter * (2 * jitter() - 1));
    giveUpFor = Math.min(BUDGET.retry60MaxS, giveUpFor * 2);
    return move(seconds, to, 30);
  }

  /** The target is not held at `cost` (`byRate`: the draws a second say so, not the times): one step
   * down (two when far over), or, at the end of the quiet steps while chasing 60, the target 30. A
   * live VJ's rung given up on the rate alone is not shut for `retryStepS`: it gives no rate while
   * its feature rests, and its way back is a trial of the draws in which the feature drew.
   * `toQuiet`: two at once do not pass the quiet steps. */
  function lower(seconds, cost, byRate = false, toQuiet = false) {
    costs[n] = cost;
    costAt[n] = seconds;
    // (a draw that is slow for a moment is no cost of the step's: only the GPU's own time is)
    if (trial?.back) return takeBack(seconds, gpuLastAt === seconds && gpuLast > limit());
    if (trial && (trial.rung || seconds <= trial.until)) {
      const { from, fps } = trial;
      trial = null;
      // the retry of 60 was too much: back to 30 at once, and the next waits longer
      // (from past the quiet steps, whose end the GPU's own time says holds 30 with room: there, not as low as it was)
      if (fps !== target) {
        backAt = -Infinity;
        backWait = Math.max(backWait, Math.min(BUDGET.againS, backWait * 2));
        return giveUp60(seconds, n < from && gpuLastAt === seconds && cost <= 0.8 * BUDGET.limit30Ms ? n : from);
      }
      // the step up on trial was too much: back, and the way up shuts for longer
      blockedUntil = seconds + blockFor;
      blockFor = Math.min(BUDGET.heldMaxS, blockFor * 2);
      return move(seconds, from, fps);
    }
    trial = null;
    if (!byRate || groupOfStep(ladder[n]) !== 'vj') failedAt[n] = seconds;
    if (target === 60 && n >= quiet()) return giveUp60(seconds);
    const far = cost > BUDGET.farOver * limit() && n + 1 < (target === 60 || toQuiet ? quiet() : total());
    const to = n + (far ? 2 : 1);
    // (what the way back must not pass, also where the step went before its time was read at leisure)
    if (!byRate && gpuLastAt === seconds && gpuLast > limit()) {
      ownGpu[n] = gpuLast;
      ownGpuAt[n] = seconds;
    }
    // the cost took it, whatever the rate says: the chase goes on from there
    if (chase?.kept === n) chase.kept = to;
    return move(seconds, to);
  }

  /** The draws a second since the last move settled, or since the rate fell. */
  const pace = (seconds) => (paceFrom === null || seconds <= paceFrom ? stampLen : paceN / (seconds - paceFrom));

  /** The draws come late whatever they cost: down to the next stop, for as long as the stops raise the rate. What gave nothing goes
   * back up, what helped is kept. `more`: whether the steps past the quiet ones may help (not beside a GPU that is idle). */
  function late(seconds, cost, f30, more) {
    const rate = pace(seconds);
    costs[n] = cost;
    costAt[n] = seconds;
    if (target === 30 && seconds - heldAt < BUDGET.againS && rate < BUDGET.restShare * f30) cameBack(seconds);
    if (chase === null) {
      if (target === 60 && seconds < vainUntil) return giveUp60(seconds, n);
      comesAgain(seconds);
      // a rest that ended early, by a fall of the rate: another load
      if (seconds < rateOffUntil) vainOnce = false;
      chase = {
        from: n, fps: target, kept: n, before: n, tried: null, rate, rates: [], deep: 0, bad: null, wait: backWait, stride: 0, eased: null, at: seconds,
      };
    }
    // the load is back before all of it was given back: to where it was held, at once
    if (n < chase.deep) {
      if (chase.rate < Math.min(f30, BUDGET.chaseSame * rate)) return without(seconds, rate, chase.rate);
      if (chase.deep - n > BUDGET.backFine) comesAgain(seconds);
      Object.assign(chase, {
        kept: chase.deep, bad: n, wait: backWait, stride: 0, eased: null, rate: Infinity,
      });
      return move(seconds, chase.deep);
    }
    chase.rates[n] = rate;
    const end = quiet();
    let vain = false;
    if (n === chase.kept) chase.rate = Math.min(chase.rate, rate);
    else if (n >= Math.min(end, total())) {
      // (against the better reading, where the stop before this one gave nothing either: the others' share wanders)
      const was = Math.max(chase.rate, untold(seconds) ? chase.rates[chase.bad] : 0);
      vain = rate < (n > end ? BUDGET.chaseGainLook : BUDGET.chaseGain) * was;
      // (under 30 what the details give is no verdict on the frame's own size, where that is whole: it is tried before all comes back)
      if (vain && !(rate < f30 && sizeNext(seconds) > n)) return giveUpChase(seconds, f30);
      if (!vain) {
        chase.kept = n;
        chase.rate = rate;
      }
    }
    if (target === 60 && n >= end && rate >= f30) return settle30(seconds);
    let to = n < end || (more && n < total()) ? stops.find((x) => x > n) : n;
    if (vain) {
      to = sizeNext(seconds);
      Object.assign(chase, { before: chase.kept, tried: to });
    }
    // on the way back, just under the floor: a few steps are enough
    if (chase.deep && rate > BUDGET.nearShare * f30) to = Math.min(to, n + BUDGET.backFine);
    // the frame's own size gave nothing lately: it is not tried again, whoever has the card
    if (seconds < sizeUntil && ladder[to - 1]?.what === 'scale' && groupOfStep(ladder[to - 1]) === 'hero') to = n;
    if (to === n && target === 30) return rest(seconds, rate);
    // the look goes only where the quiet steps have had their time (one reading said that they gave nothing: no waiting for one by chance that differs)
    if (!vain && n >= end && seconds - freshAt < BUDGET.lowLookS) return false;
    chase.bad = n;
    return n >= end && target === 60 ? giveUp60(seconds, to) : move(seconds, to);
  }

  /** Whether this stop is the frame's own size, tried after details that gave nothing, in a browser that tells no GPU time (see `late`). */
  function untold(seconds) {
    return seconds - gpuLastAt > BUDGET.costKeepS && chase.bad !== null && chase.bad >= quiet() && chase.bad > chase.kept;
  }

  /** Whether the first stop of the frame's own size seemed to help in such a try and the next gave nothing: a size that costs goes on helping,
   * so it was the others' share that wandered. */
  function byChance(seconds, f30) {
    return seconds - gpuLastAt > BUDGET.costKeepS && chase.tried !== null && chase.kept === chase.tried && chase.bad === chase.tried && chase.rate < f30;
  }

  /** The first stop of the frame's own size, where the browser tells no GPU time (which would say whether the size is what costs), none
   * of the size is given up yet and it has not lately given nothing (0: none). */
  function sizeNext(seconds) {
    if (seconds - gpuLastAt <= BUDGET.costKeepS || level().scale < base - EPS || seconds < sizeUntil) return 0;
    return stops.find((x) => ladder[x - 1].what === 'scale' && groupOfStep(ladder[x - 1]) === 'hero') ?? 0;
  }

  /** The load is back after it let go (see `cameBackS`). */
  function cameBack(seconds) {
    if (seconds - cameAt >= BUDGET.againS + cameFor) cameFor = BUDGET.cameBackS;
    cameAt = seconds;
    heldAt = -Infinity;
    holdUntil = seconds + cameFor;
    cameFor = Math.min(BUDGET.againMaxS, cameFor * 4);
  }

  /** The draws come late again: soon after something came back, the load comes and goes, and the next way back waits longer. */
  function comesAgain(seconds) {
    if (seconds - backAt >= BUDGET.againS) return;
    backAt = -Infinity;
    backWait = Math.max(backWait, Math.min(BUDGET.againMaxS, backWait * 2));
  }

  /** The rate rule rests at 30 with `rate` draws a second: what is left to give up does not help. `sure`: no second look at it. */
  function rest(seconds, rate, sure = true) {
    restRate = rate;
    if (!sure && !vainOnce) {
      vainOnce = true;
      rateOffUntil = seconds + BUDGET.lookAgainS;
      return false;
    }
    rateOffUntil = seconds + rateOffFor;
    rateOffFor = Math.min(BUDGET.rateOffMaxS, rateOffFor * 2);
    return false;
  }

  /** The steps since the last stop that helped gave nothing: back to it, or as far as the frame's own cost allows. */
  function giveUpChase(seconds, f30) {
    const { from, fps, rate } = chase;
    const blind = untold(seconds) || byChance(seconds, f30);
    const kept = blind ? chase.before : chase.kept;
    // (the frame's own size is seen: it is not given up a second time to make sure, but where one long wait may have spoiled the only reading)
    const sure = level().scale < base - EPS && (!blind || vainOnce);
    if (sure) sizeUntil = seconds + BUDGET.retryStepS;
    // (what a draw's own script takes says nothing of a size that gave nothing)
    const back = blind ? kept : Math.min(n, Math.max(kept, stepFor30(n, seconds)));
    if (back <= from) chase = null;
    else Object.assign(chase, { kept: back, bad: null });
    if (rate < f30) rest(seconds, rate, sure);
    if ((target === 60 || (blind && fps === 60)) && chase === null) vainUntil = seconds + BUDGET.vain60S;
    return target === 60 ? giveUp60(seconds, back) : move(seconds, back);
  }

  /** The quiet steps raised the rate, not to 60: the target is 30 from the least stop that gave it. */
  function settle30(seconds) {
    const at = chase.rates.findIndex((r) => r > BUDGET.capFps);
    const to = Math.max(at < 0 ? n : at, stepFor30(at < 0 ? n : at, seconds));
    if (to <= chase.from) chase = null;
    else Object.assign(chase, { kept: to, rate: chase.rates[to] ?? chase.rate });
    return giveUp60(seconds, to);
  }

  /** The last step before this one whose GPU time, read lately, is over the limit (-1: none). */
  function ownOver(seconds) {
    let i = n - 1;
    while (i >= 0 && !(ownGpu[i] > limit() && seconds - ownGpuAt[i] <= BUDGET.costKeepS)) i--;
    return i;
  }

  /** The draws hold their floor: some of what the chase took comes back, on trial: a stop, or, where a step is known to be too much, half
   * of the steps down to it, and one step where few are left; each that holds is followed by twice as many. */
  function giveBack(seconds) {
    const over = ownOver(seconds);
    if (over >= chase.from) chase.bad = Math.max(chase.bad ?? 0, over);
    const { from, bad, stride } = chase;
    let to = stops.findLast((x) => x < n && x > from) ?? from;
    if (stride) to = n - stride;
    else if (bad !== null) to = n - bad > BUDGET.backFine ? (n + bad) >> 1 : n - 1;
    chase.kept = n;
    chase.rate = Infinity;
    // (a size that held its floor has shown that it is what costs)
    chase.tried = null;
    // held for so long, this step is where the load is met
    chase.deep = chase.wait > BUDGET.backS ? n : Math.max(chase.deep, n);
    return tryBack(seconds, Math.max(from, to));
  }

  /** Step `to` on trial for what a chase took (`rate`: the draws a second here, where they are under the floor). */
  function tryBack(seconds, to, rate = null) {
    const long = backWait > BUDGET.backMaxS ? backWait / 8 : BUDGET.backTrialS;
    trial = {
      from: n, fps: target, until: seconds + long, rung: null, drawn: 0, at: seconds, pace: null, back: true, rate,
    };
    return move(seconds, to);
  }

  /** The draws come nearly as often (`now` a second, `rate` with what was kept) without what came back, the floor held or not: it stays, and
   * the next follows. */
  function without(seconds, now, rate) {
    easeWait = BUDGET.backS;
    // (while some of it is still given up, the stops past it are looked at again soon: the load may be there as before)
    const restS = n <= chase.from ? rateOffFor : BUDGET.lookAgainS;
    if (n <= chase.from) chase = null;
    else {
      Object.assign(chase, {
        kept: n, rate: now, deep: n, bad: null, stride: 0, wait: BUDGET.backS / 2, eased: rate,
      });
    }
    restRate = now;
    rateOffUntil = seconds + restS;
    return false;
  }

  /** What came back was too much (`own`: by the frame's own cost, so the chase gives back no more than the steps after it). */
  function takeBack(seconds, own) {
    const { from, fps, rate, ok } = trial;
    const now = pace(seconds);
    trial = null;
    if (!own && rate !== null && rate < BUDGET.chaseSame * now) return without(seconds, now, rate);
    if (!own && (rate !== null || ok) && now < BUDGET.restShare * (rate ?? floor30)) cameBack(seconds);
    if (rate !== null) easeWait = Math.min(BUDGET.againMaxS, easeWait * 2);
    chase.eased = null;
    // halfway to the step known to be too much is a search and goes on; a step, or a stop, is a try, and the next waits longer
    const search = own || (chase.bad !== null && from - chase.bad > BUDGET.backFine);
    if (!search) backWait = Math.max(backWait, Math.min(BUDGET.backMaxS, backWait * 2));
    chase.wait = search ? BUDGET.backS / 2 : backWait;
    chase.bad = n;
    chase.deep = from;
    chase.stride = 0;
    // the frame's own cost keeps this step given up, whoever else has the card
    if (own) chase.from = n + 1;
    if (chase.from >= from) chase = null;
    return move(seconds, from, fps);
  }

  /** What came back held: the next follows at once, after a search's step in a moment. At the step the chase began at it is over, and
   * where it began at 60 that is the target again: once in `vain60S` as on a first visit, else on trial. */
  function heldBack(seconds) {
    const search = chase.bad !== null && !chase.stride && trial.from - chase.bad > BUDGET.backFine;
    chase.stride = search || (chase.bad === null && !chase.stride) ? 0 : Math.min(BUDGET.backMost, 2 * (trial.from - n));
    trial = null;
    chase.kept = n;
    if (n <= chase.bad) chase.bad = null;
    chase.wait = search ? BUDGET.backS / 2 : 0;
    chase.eased = null;
    backAt = seconds;
    heldAt = seconds;
    if (n > chase.from) return false;
    const { fps } = chase;
    chase = null;
    if (fps === target) return false;
    // (not where the quiet steps would not make it cheap enough)
    if (seconds >= walkedUntil && BUDGET.calm * costs[n] <= BUDGET.limit60Ms) {
      walkedUntil = seconds + BUDGET.vain60S;
      return move(seconds, n, fps);
    }
    if (costs[n] > BUDGET.limit60Ms) return false;
    trial = { from: n, fps: target, until: seconds + BUDGET.trialS + BUDGET.lowForS };
    return move(seconds, n, fps);
  }

  /** One step up, on trial; whether the render scale changed. `pace` is the draws a second it must keep (null: any). */
  function raise(seconds, pace = null) {
    const back = ladder[n - 1];
    trial = {
      from: n, fps: target, until: seconds + BUDGET.trialS, rung: groupOfStep(back) === 'vj' ? back : null,
      drawn: 0, at: seconds, pace,
    };
    return move(seconds, n - 1);
  }

  /** Whether the trial is over and held: a VJ rung's after `trialS` of draws in which its feature drew, any
   * other's after `trialS` on the clock. */
  const trialHeld = (seconds) => (trial.rung ? trial.drawn >= BUDGET.trialS - EPS : seconds > trial.until);

  const api = {
    /** The canvas's CSS size and the screen's density, once known and at each resize: the levels
     * stay what they mean on the ladder of the new base. */
    size(width, height, density) {
      const next = coarse ? 1 : baseScale(width, height, density);
      const mp = (width * height * next ** 2) / 1e6;
      if (sized && Math.abs(next - base) < 1e-9 && cutsOf(mp) === cutsOf(area)) return;
      // a VJ rung on trial is not this screen's yet: its step goes back first
      if (trial?.rung) {
        n = trial.from;
        lv = null;
      }
      const spent = ladder.slice(0, n).filter((s) => s.what === 'scale');
      const was = sized ? { ...given(), cuts: spent.filter((s) => s.cut).length, last: spent.some((s) => groupOfStep(s) === 'hero') } : null;
      const lad = ladderOf(next, coarse, mp);
      if (was) n = stepOfLevel(lad, was);
      base = next;
      area = mp;
      ladder = lad;
      stops = stopsOf(ladder);
      costs = [];
      costAt = [];
      ownGpu = [];
      ownGpuAt = [];
      failedAt = [];
      trial = null;
      chase = null;
      home = null;
      lv = null;
      sized = true;
      if (was) reset(null);
      tryStart();
      n = Math.min(n, total());
      pin();
    },

    /** Whether the SMAA pass can run on this tier (false: the rung is shed and stays so). */
    allowSmaa(on) {
      smaaOk = on !== false && !coarse;
      if (!smaaOk && n < 1) n = 1;
      lv = null;
    },

    /** The GPU's id (the tier and the adapter or renderer), once the renderer says it. */
    device(id) {
      dev = String(id ?? '');
      tryStart();
    },

    /** A frame the display offered, `frameMs` after the one before (drawn or not): the display's
     * refresh rate is read from them. */
    offer(frameMs) {
      offered[(offeredHead + offeredLen) % offered.length] = frameMs;
      if (offeredLen < offered.length) offeredLen++;
      else offeredHead = (offeredHead + 1) % offered.length;
    },

    /** The `Detail` pref's value; true when the render scale changed. */
    setDetail(next) {
      const was = api.scale;
      const want = DETAILS.includes(next) ? next : 'auto';
      // the pref is read again and again: only a change of it ends a held step
      if (want === mode || (mode === 'hold' && want === 'auto')) return false;
      // from High the budget starts afresh: what High gave up for 30 says nothing of 60
      if (mode === 'high' && want === 'auto') {
        n = floorStep();
        target = coarse ? 30 : 60;
      }
      mode = want;
      trial = null;
      chase = null;
      reset(null);
      pin();
      return api.scale !== was;
    },
    get detail() { return mode === 'hold' ? 'auto' : mode; },
    /** Whether a step is held for the checks (what is held is not what this screen settled on). */
    get held() { return mode === 'hold'; },

    /** The sky's, the water's and the land's detail (1, 0.5, then a desktop's sky and water 0.25 and all else 0), the share of the
     * land's ring cells and of the trees that is drawn. */
    get sky() { return level().sky; },
    get water() { return level().water; },
    get det() { return level().det; },
    get rings() { return level().rings; },
    get flora() { return level().flora; },
    /** The backdrop's share of the frame's resolution. */
    get back() { return level().back; },
    /** The share of the particle count that is drawn. */
    get q() { return level().q; },
    /** The post chain's bloom share of its resolution. */
    get post() { return level().post; },
    get grit() { return level().grit; },
    get fxaa() { return level().fxaa; },
    /** Whether the tier may use the SMAA pass at all (a WebGPU tier, not a phone): the post loads and compiles it then. */
    get smaaable() { return smaaOk; },
    /** Whether the SMAA pass is on (it replaces the edge pass; the top rung). */
    get smaa() { return level().smaa; },
    get bloom2() { return level().bloom2; },
    /** The share of the hero's particles that is drawn. */
    get hero() { return level().hero; },
    get drift() { return level().drift; },
    get vjfx() { return level().vjfx; },
    /** Whether the abstract worlds' own effects (sky, space, underwater... passes of their own) may run. */
    get wfx() { return level().wfx; },
    /** The lenses the post chain draws at once (3, 2, 1). */
    get lenses() { return level().lenses; },
    /** The backing pixels per CSS pixel of the frame now. */
    get scale() { return level().scale; },
    /** Every level, as one object (the budget's own: read it, do not keep or change it). */
    get levels() { return level(); },
    /** Whether the draws are paced to 30 a second (the target is 30). */
    get capped() { return target === 30; },
    get target() { return target; },
    get step() { return n; },
    /** How many steps the ladder has at this size. */
    get steps() { return total(); },
    /** What a viewer's next visit starts from. */
    get tier() {
      return {
        v: BUDGET.version, key: key(), step: trial?.rung ? trial.from : n, fps: target,
      };
    },

    /** The scene is about to draw every frame (Full is chosen): read fast. */
    probe() {
      probing = true;
      probeEnd = null;
      reset(null);
    },

    /** For the checks and the measure: step `step` held, at `fps` (30 or 60), until the Detail pref
     * changes. */
    hold(step, fps = 60) {
      const was = api.scale;
      mode = 'hold';
      trial = null;
      chase = null;
      n = Math.max(floorStep(), Math.min(total(), step));
      target = fps === 30 ? 30 : 60;
      lv = null;
      reset(null);
      return api.scale !== was;
    },

    /** The draws are `ms` of CPU (`gpuMs` of GPU time, read at `gpuAt`, or null where none is read) at `seconds` on
     * the clock handed in; `full` is whether the scene asks for every frame. Returns true when the
     * render scale changed (the caller sizes its targets again). A forced draw time stands in for
     * both. */
    sample({
      ms, gpuMs = null, seconds, gpuAt = seconds, full = false, drew = null,
    }) {
      if (mode !== 'auto' && mode !== 'high') {
        const was = api.scale;
        pin();
        return api.scale !== was;
      }
      const cpu = forced ?? ms;
      const gpu = forced ?? gpuMs;
      freshAt ??= seconds;
      // a VJ rung on trial counts the time of the draws in which its feature drew
      if (trial?.rung) {
        if (drewRung(trial.rung, drew)) trial.drawn += Math.min(Math.max(0, seconds - trial.at), BUDGET.windowS);
        trial.at = seconds;
      }
      stampAt[(stampHead + stampLen) % CAP] = seconds;
      if (stampLen < CAP) stampLen++;
      else popStamp();
      if (paceFrom !== null) paceN++;
      else if (seconds - freshAt >= BUDGET.chaseSettleS) {
        paceFrom = seconds;
        paceN = 0;
      }
      while (stampLen && stampAt[stampHead] < seconds - 1) popStamp();
      const slot = (winHead + winLen) % CAP;
      winAt[slot] = seconds;
      winCpu[slot] = cpu;
      winGpu[slot] = gpu === null || gpu === undefined ? NaN : gpu;
      if (winLen < CAP) winLen++;
      else popWindow();
      const windowS = probing ? BUDGET.windowS / 2 : BUDGET.windowS;
      while (winLen && winAt[winHead] < seconds - windowS) popWindow();
      if (gpu !== null && gpuAt !== readingAt) {
        sure = reading > limit() || overAt >= winAt[winHead];
        reading = gpu;
        readingAt = gpuAt;
      }
      if (gpu > limit()) {
        overAt = seconds;
        if (sure) sureAt = seconds;
      }
      if (probing) {
        if (probeEnd === null) probeEnd = seconds + BUDGET.probeS;
        if (seconds > probeEnd) probing = false;
      }
      // nothing is decided before a window has been read, and the first draw after it is weighed at
      // once (a verdict is not late by the throttle, so a long ladder keeps the same times at any
      // rate); then the verdicts are worked out at most every `evalS`: the medians are not worth a
      // pass a draw
      if (seconds - freshAt < windowS - EPS) return false;
      if (evalAt !== null && seconds - evalAt < BUDGET.evalS - EPS) return false;
      evalAt = seconds;
      const cpuMid = middleOf(winCpu, winHead, winLen);
      const gpuMid = middleOf(winGpu, winHead, winLen);
      if (forced === null && gpuMid > limit() && sureAt < winAt[winHead]) return false;
      const cost = Math.max(cpuMid ?? 0, gpuMid ?? 0);
      if (gpuMid !== null) {
        gpuLast = gpuMid;
        if (seconds - freshAt >= windowS + BUDGET.chaseSettleS) {
          // the same step costs something else now: another place is drawn, and what was read at the others is of the old one
          if (Math.abs(gpuMid - ownGpu[n]) > BUDGET.otherPlace * ownGpu[n]) ownGpu = [];
          ownGpu[n] = gpuMid;
          ownGpuAt[n] = seconds;
        }
        gpuLastAt = seconds;
      }
      const gpuNow = target === 30 && seconds - gpuLastAt <= BUDGET.costKeepS ? gpuLast : null;
      // at 30, a GPU whose own time holds: a slower draw is the processor's, and it takes the quiet steps (they halve
      // its time a draw), not the later ones, which save it little; nor does the rate, where the GPU's time leaves
      // room for the compositor's (the browser's other processes wait for the same processor)
      const gpuHolds = gpuNow !== null && gpuNow <= limit();
      const stay = gpuHolds && n >= quiet() && (cpuMid > limit() || gpuNow < BUDGET.calm * limit());
      // the rate alone: a read of the draws a second, while the scene asks for every frame and
      // a draw time is not forced (it is the real clock's, not the forced one's); the floor is
      // what the display can give
      const floors = rateFloors(displayHz(seconds));
      const minFps = target === 60 && mode !== 'high' ? floors.f60 : floors.f30;
      floor30 = floors.f30;
      // the rate is read whenever it means something (the real clock, every frame asked); while the
      // rule rests (`rateOffUntil`) it takes no step but still says whether the rate holds
      const rateRead = forced === null && full;
      const readable = seconds - freshAt >= 1 - EPS;
      const slowRead = rateRead && readable && stampLen < minFps;
      // past the quiet steps with a GPU and a processor that have time to spare, and still too few draws: what was given up
      // there does not help, and it can be what holds the rate down (an integrated card with little to do clocks down, and
      // each frame misses its turn). It comes back at once, and the rate rule rests
      if (slowRead && stay && !(cpuMid > limit()) && target === 30 && n > quiet() && !coarse && chase === null && !trial) vainSince ??= seconds;
      else vainSince = null;
      if (vainSince !== null && seconds - vainSince >= BUDGET.lowLookS - EPS) {
        const to = quiet();
        for (let i = to; i < n; i++) failedAt[i] = undefined;
        restRate = stampLen;
        rateOffUntil = seconds + rateOffFor;
        rateOffFor = Math.min(BUDGET.rateOffMaxS, rateOffFor * 2);
        return move(seconds, to, 30);
      }
      if (trial?.back && rateRead && readable && !slowRead) trial.ok = true;
      // a rest of the rule is for the chase of 30; a trial of 60 is judged by the rate whatever the rest, and so is what a chase
      // took or gave back last
      const open = trial?.back || (chase !== null && n > chase.kept);
      const resting = seconds < rateOffUntil && stampLen >= BUDGET.restShare * restRate;
      const slowRate = slowRead && (open || n < chase?.deep || (!stay && (target === 60 || !resting)));
      if (!slowRate) lowSince = null;
      else if (lowSince === null) {
        lowSince = seconds;
        // the rate fell some time after the move: its draws are counted from here
        if (seconds - freshAt > BUDGET.windowS + BUDGET.chaseSettleS) {
          paceFrom = seconds;
          paceN = 0;
        }
      }
      // the rate held: at or over its floor (or not read) since `rateOkSince`; the first second
      // after a move is no reading either way
      if (slowRead) rateOkSince = null;
      else if (readable || !rateRead) rateOkSince ??= seconds;
      const okFor = rateOkSince === null ? -1 : seconds - rateOkSince + EPS;
      // High shows the whole picture at whatever the card gives from 30 up; under that, for a spell, it steps down at 30 as Auto does
      if (mode === 'high' && target === 60) {
        if (cost <= limit() && !slowRead) tooSlowSince = null;
        else tooSlowSince ??= seconds;
        const wait = cost > BUDGET.farOver * limit() ? BUDGET.lowForS : BUDGET.lowLookS;
        return tooSlowSince !== null && seconds - tooSlowSince >= wait - EPS ? move(seconds, n, 30) : false;
      }
      // the 60 retry's gate: the rate at its floor for `chaseKeepS`
      const rateHeld = okFor >= BUDGET.chaseKeepS;
      if (rateRead && okFor >= BUDGET.held60S) {
        rateOffFor = BUDGET.retryStepS;
        vainOnce = false;
      }
      if (rateRead && target === 60 && okFor >= BUDGET.upAfterS) home = n;
      if (rateRead && chase === null && okFor >= BUDGET.againS && (target === 60 || home === null || home > n)) backWait = BUDGET.backS;
      if (rateRead && !trial && lowSince === null && paceFrom !== null && seconds - paceFrom >= (chase?.eased ? BUDGET.chaseReadS : BUDGET.easeS)) {
        const rate = pace(seconds);
        paceFrom = seconds;
        paceN = 0;
        // a rest is ended by a fall from the rate that lasted, not from a peak
        leastRate = Math.min(leastRate, rate);
        if (seconds - leastFrom >= BUDGET.held60S) {
          restRate = Math.max(restRate, leastRate);
          leastRate = Infinity;
          leastFrom = seconds;
        }
        // what is kept for a rate that stays under its floor: seen again where the load is less than it was, and now and then at the
        // step the chase began at (it may give nothing now)
        if (chase !== null && slowRead) {
          // (a page that starts draws late too, and gets quicker by itself: in the chase's first seconds the rate is only read)
          const young = seconds - chase.at < BUDGET.lookAgainS;
          const eased = chase.eased !== null || (!young && rate >= BUDGET.chaseGainLook * chase.rate && seconds - easedAt >= easeWait
            && seconds >= holdUntil);
          if (!eased) chase.rate = young ? rate : Math.min(chase.rate, rate);
          const stop = eased ? stops.findLast((x) => x < n && x > chase.from) ?? chase.from : chase.from;
          // (not to a step whose own GPU time is over the limit, nor from one that is near it: the cost would only take it again)
          const to = gpuNow > BUDGET.nearShare * limit() ? n : Math.max(stop, ownOver(seconds) + 1);
          if (to < n && (eased || seconds - freshAt >= rateOffFor)) {
            chase.deep = n;
            if (eased) easedAt = seconds;
            chase.rate = chase.eased ?? rate;
            return tryBack(seconds, to, chase.rate);
          }
          // nothing more comes back this way
          if (to >= n) chase.eased = null;
        }
      }
      const lowFor = lateFor(floors.f30);
      // a frame whose own cost is over the limit and explains how far apart the draws are is the cost's to judge
      const byCost = cost > limit() && !stay && !(slowRate && 1000 / stampLen > (chase ? 1 : BUDGET.chaseApart) * cost + 1000 / 60);
      if (!byCost && lowSince !== null && seconds - lowSince >= lowFor - EPS
          && (paceN >= BUDGET.chaseDraws || seconds - paceFrom >= BUDGET.chaseReadS)) {
        lowSince = null;
        if (trial?.back) return takeBack(seconds, false);
        // a step back up on trial, or the retry of 60, is judged by the rate as by the times
        if (trial && (trial.rung || seconds <= trial.until)) return lower(seconds, cost, true);
        trial = null;
        return late(seconds, cost, floors.f30, !(gpuHolds && gpuNow < BUDGET.calm * BUDGET.limit30Ms));
      }
      if (seconds - freshAt < windowS - EPS) return false;
      if (cost > limit() && !stay) {
        if (!byCost) return false;
        // a second over is a hitch where the step would give up 60 or take the look: that waits
        // for it to last, unless it is far over
        const wait = holdFor();
        if (cost <= BUDGET.farOver * limit() && wait > BUDGET.lowForS) {
          overSince ??= seconds;
          if (seconds - overSince < wait - EPS) return false;
        }
        return lower(seconds, cost, false, gpuHolds);
      }
      overSince = null;
      costs[n] = cost;
      costAt[n] = seconds;
      if (trial?.back) {
        if (seconds > trial.until && rateOkSince !== null) return heldBack(seconds);
        return false;
      }
      if (trial && trialHeld(seconds)) {
        if (stampLen < trial.pace - BUDGET.paceSlack) {
          trial.until = seconds;
          return lower(seconds, cost);
        }
        // 60 holds again: what was given up comes back as a chase's does, but for a step its own cost gave up lately
        if (trial.fps !== target && rateRead) {
          let from = n;
          while (from > floorStep() && seconds - (failedAt[from - 1] ?? -Infinity) >= BUDGET.retryStepS) from--;
          if (from < n) {
            chase = {
              from, fps: target, kept: n, rate: stampLen, rates: [], deep: 0, bad: null, wait: 0, stride: 0, eased: null,
            };
          }
        }
        trial = null;
        blockFor = BUDGET.heldS;
      }
      if (target === 60 && rateOkSince !== null && seconds - rateOkSince >= BUDGET.held60S) giveUpFor = BUDGET.retry60S;
      // what a chase took comes back first; where the draw itself is what is slow now, it is not the chase's any more
      if (stay && n > quiet() && cpuMid > limit()) slowDrawFrom ??= seconds;
      else slowDrawFrom = null;
      if (slowDrawFrom !== null && seconds - slowDrawFrom >= BUDGET.upAfterS) chase = null;
      if (chase !== null) return okFor >= chase.wait && seconds >= holdUntil ? giveBack(seconds) : false;
      // High, whole again and with room at 30: as many draws as the card gives
      if (mode === 'high' && !trial && n <= floorStep() && cost <= 0.8 * limit() && rateHeld && seconds - freshAt >= BUDGET.upAfterS - EPS) {
        return move(seconds, n, 60);
      }
      // 30 is not for good: once its wait is over and the picture has been calm for a spell, 60 is
      // tried at the end of the quiet steps, on trial (a failed one goes back to 30 at once); not
      // while the draws do not even hold 30 (the page is starved, not the GPU: the trial would fail
      // for nothing), nor while the draw is over 30's limit
      if (mode !== 'high' && target === 30 && cost <= limit() && !coarse && !trial && seconds - freshAt >= BUDGET.upAfterS - EPS && rateHeld
          && seconds >= holdUntil) {
        const bottom = quiet();
        const over = (step, x) => costs[step] > x * BUDGET.limit60Ms && seconds - costAt[step] <= BUDGET.retryCostS;
        // where 60 has held before, with no less picture than now, it is tried again soon: what took it may be over
        const atHome = home !== null && home <= n && okFor >= backWait && !over(home, 1);
        if (atHome || (seconds >= giveUp60Until && !over(bottom, BUDGET.retryOverX))) {
          trial = { from: n, fps: 30, until: seconds + BUDGET.trialS + BUDGET.lowForS };
          backAt = seconds;
          // where the GPU's own time says this step is cheap at 60 too, the backdrop's steps would
          // add nothing the trial can measure: it is tried here, not at their end
          const cheap = gpuMid !== null && cost <= BUDGET.calm * BUDGET.limit60Ms;
          return move(seconds, atHome ? home : cheap ? Math.min(n, bottom) : bottom, 60);
        }
      }
      // a step past the quiet ones comes back on the GPU's time alone while the draw's own is not calm; it must keep
      // the draws a second
      const onGpu = gpuHolds && n > quiet() && cpuMid >= BUDGET.calm * limit();
      const read = onGpu ? gpuNow : cost;
      if (read >= BUDGET.calm * limit()) {
        calmSince = null;
        return false;
      }
      calmSince ??= seconds;
      // the step above was given up not long ago: it is not tried again yet
      const failed = n > floorStep() && seconds - (failedAt[n - 1] ?? -Infinity) < BUDGET.retryStepS;
      // a GPU that is clearly idle (its own time, read and not forced, far under the limit, the draws
      // at their floor since the step) climbs on a shorter calm spell; each step is still on trial, so
      // one too many comes straight back. A phone keeps the long spell (its heat builds slowly)
      const idle = !coarse && forced === null && gpuMid !== null && read <= BUDGET.idle * limit()
        && (rateOkSince !== null || onGpu);
      // (a VJ rung on trial that has not drawn enough yet keeps the way up shut)
      if (seconds - calmSince < (idle ? BUDGET.upIdleS : BUDGET.upAfterS) - EPS || seconds < blockedUntil - EPS || n <= floorStep()
          || failed || trial?.rung || trial?.pace) {
        if (n <= floorStep()) calmSince = null;
        return false;
      }
      return raise(seconds, onGpu ? stampLen : null);
    },

    /** The scene stopped drawing (the page is hidden): what was read is no evidence of what
     * comes. A slow draw is not a pause: draws far apart in a row are the evidence of a slow
     * scene. */
    pause() {
      reset(null);
    },

    /** For the checks: every draw counts as `ms` (null: the real times again). A forced time is
     * the only reading while it stands: the draws-a-second rule is off, and a 60 or a step given
     * up is open to try again. */
    forceDrawMs(ms) {
      forced = Number.isFinite(ms) ? ms : null;
      gpuLastAt = -Infinity;
      reset(null);
      giveUp60Until = -Infinity;
      rateOffUntil = -Infinity;
      rateOffFor = BUDGET.retryStepS;
      vainOnce = false;
      failedAt = [];
    },
  };
  return api;
}
